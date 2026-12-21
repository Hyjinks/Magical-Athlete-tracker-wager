import { useEffect, useState } from "react";
import { PALETTE, uid } from "../lib/racers.js";
import { STANDARD_TRACK_LENGTH, emptyRacer, spaceEffectFor } from "../lib/tracks.js";

// The race itself, out of App(): the racers' positions, whose turn it is,
// the undo history and track-space prompts, and the handlers that change
// them. Moved here unchanged from App() so that expansion rules (eliminated
// racers, cancelled races) land in one place.
//
// Undo: every handler that changes the race adds an entry to `moveHistory`
// or attaches to one (see CLAUDE.md, "Undo").
//
// What App() keeps: setting up and resetting races (it owns the tabs,
// scoring and betting), saving the game, and spectator sync. It uses the
// setters returned here for those.
//
//   bronzeEnabled   house rule: star spaces give bronze chips
//   setBronzePoints App's per-player bronze tally (stars add, Undo takes back)
//   onRaceReopened  called when Undo takes back the move that ended the race
export function useRace({ bronzeEnabled, setBronzePoints, onRaceReopened }) {
  const trackLength = STANDARD_TRACK_LENGTH; // both boards are 30 spaces
  const [status, setStatus] = useState("setup"); // setup | racing | finished
  const [trackName, setTrackName] = useState("mild"); // "mild" | "wild"
  const [racers, setRacers] = useState([emptyRacer(0), emptyRacer(1)]);

  // Two racers should never share a colour while the roster is being set up
  // (drafts, race-2 loads and older saves can produce duplicates). Recolour the
  // later one with the first unused palette colour.
  useEffect(() => {
    if (status !== "setup") return;
    const seen = new Set();
    let changed = false;
    const next = racers.map((r) => {
      if (!seen.has(r.color)) {
        seen.add(r.color);
        return r;
      }
      const free = PALETTE.find((c) => !seen.has(c) && !racers.some((o) => o.color === c));
      if (!free) return r;
      seen.add(free);
      changed = true;
      return { ...r, color: free };
    });
    if (changed) setRacers(next);
  }, [racers, status]);

  const [finishOrder, setFinishOrder] = useState([]); // racer ids in finish order
  const [turnLog, setTurnLog] = useState([]);
  const [moveHistory, setMoveHistory] = useState([]); // undo stack for moves in the current race

  // Whose turn it is during a live race. Seeded from the previous race's
  // turn-order winner (already computed elsewhere); manually correctable by
  // tapping any racer, since the app can't know real table seating.
  const [activeRacerId, setActiveRacerId] = useState(null);
  // Whether the active racer has had at least one move applied since their
  // turn began — drives the "Next turn" button's emphasis, so it's obvious
  // once you've moved that tapping it is what makes the game proceed.
  const [turnHasMoved, setTurnHasMoved] = useState(false);
  // The track-space effect waiting for the table to resolve it:
  // { id, racerId, pos, effect } | null. Never persisted — a refresh just drops it.
  const [pendingEffect, setPendingEffect] = useState(null);

  // Manual override (tapping a racer row) — sets who's active AND treats it
  // as a fresh turn, same as advanceTurn.
  const setActiveTurn = (id) => {
    setActiveRacerId(id);
    setTurnHasMoved(false);
  };


  const validRacers = racers.filter((r) => r.name.trim());

  // Advances to the next eligible (unfinished) racer, cycling through in
  // roster order. Used both by the explicit "Next turn" action and
  // automatically when the active racer's own move finishes the race.
  // `clearedId` is a racer whose trip was only just resolved, so the stale
  // `racers` snapshot here doesn't prompt for it a second time.
  const advanceTurnFrom = (clearedId) => {
    setTurnHasMoved(false);
    const eligible = validRacers.filter((r) => !r.finished);
    if (eligible.length === 0) {
      setActiveRacerId(null);
      return;
    }
    const currentIdx = eligible.findIndex((r) => r.id === activeRacerId);
    const nextIdx = currentIdx === -1 ? 0 : (currentIdx + 1) % eligible.length;
    const next = eligible[nextIdx];
    setActiveRacerId(next.id);
    // A tripped racer skips their next main move — prompt so the table
    // remembers, and stands the token back up.
    if (next.tripped && next.id !== clearedId) {
      setPendingEffect({ id: uid(), racerId: next.id, pos: next.position, effect: { type: "tripSkip" } });
    }
  };
  const advanceTurn = () => advanceTurnFrom(null);

  // The "Next turn" button. Unlike the automatic hand-off when a racer
  // finishes, this goes in the undo history, so Undo can step back across
  // turns. If the racer whose turn is ending is still tripped and hasn't
  // moved, their turn passing *is* their skip, so they stand back up (this is
  // what happens after an undone skip is played again via Next turn).
  const nextTurn = () => {
    const current = racers.find((r) => r.id === activeRacerId);
    const clearsTrip = !!(current && current.tripped && !turnHasMoved);
    if (clearsTrip) {
      setRacers((prev) => prev.map((r) => (r.id === current.id ? { ...r, tripped: false } : r)));
    }
    const eligible = validRacers.filter((r) => !r.finished);
    const currentIdx = eligible.findIndex((r) => r.id === activeRacerId);
    const next = eligible.length ? eligible[currentIdx === -1 ? 0 : (currentIdx + 1) % eligible.length] : null;
    setMoveHistory((h) => [
      {
        kind: "turn",
        toName: next ? next.name : "",
        prevActiveRacerId: activeRacerId,
        prevTurnHasMoved: turnHasMoved,
        clearedTripId: clearsTrip ? current.id : null,
      },
      ...h,
    ]);
    advanceTurnFrom(clearsTrip ? current.id : null);
  };

  const moveRacer = (id, delta) => {
    if (status !== "racing") return;
    const racer = racers.find((r) => r.id === id);
    if (!racer || racer.finished) return; // no-op: nothing to move, log, or undo

    setTurnHasMoved(true);
    const prevPosition = racer.position;
    const prevFinishOrder = finishOrder;
    const newPos = Math.max(0, Math.min(trackLength, prevPosition + delta));
    const willFinish = newPos >= trackLength;
    const newFinishOrder =
      willFinish && !prevFinishOrder.includes(id) ? [...prevFinishOrder, id] : prevFinishOrder;
    // A race ends the instant the 2nd racer crosses the line — the rest
    // never finish and don't score.
    const racesJustEnded = willFinish && newFinishOrder.length >= 2 && newFinishOrder !== prevFinishOrder;

    setRacers((prev) =>
      prev.map((r) => (r.id === id ? { ...r, position: newPos, finished: willFinish } : r))
    );
    if (willFinish) {
      setFinishOrder(newFinishOrder);
      // Same update as the finish itself (React batches them), so there's no
      // moment where the 2nd racer is across but the race still takes moves.
      if (racesJustEnded) setStatus("finished");
    }

    // Stopping on a different space with an effect (Wild Wilds) raises a
    // prompt. Moving 0 isn't moving, and the finish line has no effect. Star
    // prompts are skipped when the table has turned bronze chips off.
    if (!willFinish && newPos !== prevPosition) {
      const landed = spaceEffectFor(trackName, newPos);
      if (landed && !(landed.type === "star" && !bronzeEnabled)) {
        setPendingEffect({ id: uid(), racerId: id, pos: newPos, effect: landed });
      }
    }

    // The active racer just finished and can't take another turn — hand the
    // turn to whoever's next, rather than leaving a finished racer marked
    // active. Skipped if the race just ended outright (nothing to hand off to).
    // Safe to call with the pre-update racers snapshot: advanceTurn only
    // needs `id`'s position among the not-yet-finished racers to find its
    // successor, which is unaffected by whether `id` itself is flagged yet.
    if (willFinish && id === activeRacerId && !racesJustEnded) {
      advanceTurn();
    }

    const logId = uid();
    setTurnLog((log) => [
      { id: logId, racerName: racer.name, color: racer.color, delta, time: Date.now() },
      ...log,
    ]);
    setMoveHistory((h) => [
      {
        kind: "move",
        logId,
        racerId: id,
        racerName: racer.name,
        delta,
        prevPosition,
        prevFinishOrder,
        racesJustEnded,
        prevActiveRacerId: activeRacerId,
        prevTurnHasMoved: turnHasMoved,
      },
      ...h,
    ]);
  };

  // Undo steps back through one history, newest first: moves, "Next turn"
  // hand-offs and trip skips, in the order they happened. Each entry remembers
  // whose turn it was before it, so the turn is put back exactly.
  // (Entries saved before October 2026 have no `kind` and no turn record; they
  // are moves and fall back to the old best-guess turn handling.)
  const undoLastMove = () => {
    if (moveHistory.length === 0) return;
    const last = moveHistory[0];
    const kind = last.kind || "move";
    setPendingEffect(null);
    setMoveHistory((h) => h.slice(1));

    const restoreTurn = () => {
      setActiveRacerId(last.prevActiveRacerId);
      setTurnHasMoved(!!last.prevTurnHasMoved);
    };

    if (kind === "turn") {
      // Hand the turn back; if passing it stood a tripped racer up, trip them again.
      if (last.clearedTripId) {
        setRacers((prev) => prev.map((r) => (r.id === last.clearedTripId ? { ...r, tripped: true } : r)));
      }
      restoreTurn();
      return;
    }

    if (kind === "skip") {
      // Back to the tripped racer's turn, lying down again. No prompt: Next
      // turn (or Undo again) carries on from here.
      setRacers((prev) => prev.map((r) => (r.id === last.racerId ? { ...r, tripped: true } : r)));
      restoreTurn();
      return;
    }

    setRacers((prev) =>
      prev.map((r) =>
        r.id === last.racerId
          ? {
              ...r,
              position: last.prevPosition,
              finished: false,
              // Undoing the move that tripped them also undoes the trip.
              tripped: last.trippedSet ? false : r.tripped,
            }
          : r
      )
    );
    // ...and a star chip that was tallied for that move.
    if (last.chipPlayer) {
      setBronzePoints((prev) => {
        const left = Math.max(0, (parseFloat(prev[last.chipPlayer]) || 0) - last.chipCount);
        return { ...prev, [last.chipPlayer]: left > 0 ? String(left) : "" };
      });
    }
    setFinishOrder(last.prevFinishOrder);
    if (last.racesJustEnded) {
      setStatus("racing");
      onRaceReopened();
    }
    if ("prevActiveRacerId" in last) {
      restoreTurn();
    } else if (last.racesJustEnded) {
      setActiveRacerId(last.racerId);
      setTurnHasMoved(false);
    } else if (last.racerId === activeRacerId) {
      setTurnHasMoved(false);
    }
    setTurnLog((log) => log.filter((t) => t.id !== last.logId));
  };

  const setPositionDirect = (id, val) => {
    if (Number.isNaN(val)) return;
    const pos = Math.max(0, Math.min(trackLength, val));
    const racer = racers.find((r) => r.id === id);
    if (!racer) return;
    moveRacer(id, pos - racer.position);
  };

  // The table has dealt with the track-space prompt on the physical board.
  const confirmEffect = () => {
    const pending = pendingEffect;
    if (!pending) return;
    setPendingEffect(null);
    const racer = racers.find((r) => r.id === pending.racerId);
    if (!racer) return;
    const { effect } = pending;
    // Remember on the racer's latest move what this prompt changed, so Undo can reverse it.
    const noteOnLastMove = (patch) =>
      setMoveHistory((h) =>
        h.length && (h[0].kind || "move") === "move" && h[0].racerId === racer.id
          ? [{ ...h[0], ...patch }, ...h.slice(1)]
          : h
      );

    if (effect.type === "arrow") {
      // A separate move; if it lands on another effect space, moveRacer prompts again.
      moveRacer(racer.id, effect.delta);
    } else if (effect.type === "trip") {
      setRacers((prev) => prev.map((r) => (r.id === racer.id ? { ...r, tripped: true } : r)));
      noteOnLastMove({ trippedSet: true });
    } else if (effect.type === "tripSkip") {
      setRacers((prev) => prev.map((r) => (r.id === racer.id ? { ...r, tripped: false } : r)));
      setMoveHistory((h) => [
        {
          kind: "skip",
          racerId: racer.id,
          racerName: racer.name,
          prevActiveRacerId: activeRacerId,
          prevTurnHasMoved: turnHasMoved,
        },
        ...h,
      ]);
      advanceTurnFrom(racer.id);
    } else if (effect.type === "star") {
      // The chip is also tallied for the racer's player, so the end-of-race
      // bronze field is already filled in.
      const player = (racer.player || "").trim();
      if (player) {
        setBronzePoints((prev) => ({ ...prev, [player]: String((parseFloat(prev[player]) || 0) + effect.chips) }));
        noteOnLastMove({ chipPlayer: player, chipCount: effect.chips });
      }
    }
  };

  // Dismiss without applying: a mis-tapped space, or something already sorted out.
  const dismissEffect = () => setPendingEffect(null);

  return {
    status,
    setStatus,
    trackName,
    setTrackName,
    racers,
    setRacers,
    validRacers,
    finishOrder,
    setFinishOrder,
    turnLog,
    setTurnLog,
    moveHistory,
    setMoveHistory,
    activeRacerId,
    setActiveRacerId,
    turnHasMoved,
    setTurnHasMoved,
    pendingEffect,
    setPendingEffect,
    setActiveTurn,
    nextTurn,
    moveRacer,
    undoLastMove,
    setPositionDirect,
    confirmEffect,
    dismissEffect,
  };
}
