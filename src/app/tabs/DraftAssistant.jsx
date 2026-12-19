import React, { useEffect, useRef, useState } from "react";
import { Dices, RotateCcw } from "lucide-react";
import { prefersReducedMotion } from "../lib/device.js";
import { DRAFT_VARIANTS } from "../lib/draft.js";
import { rollSingleDie } from "../lib/game.js";
import { DieFace } from "./DiceTab.jsx";
import { OnboardingBanner } from "../ui/chrome.jsx";
import { NumberPick } from "../ui/common.jsx";
import { Card, SectionTitle } from "../ui/layout.jsx";
import { RacerBrowseSheet, RacerNameField, normName } from "../ui/RacerPicker.jsx";

export function DraftAssistant({ onApply, onCancel, onboardingSeen, dismissOnboarding, usedRacers = {} }) {
  const [phase, setPhase] = useState("config"); // config | rolloff | enter_cards | picking | done
  const [variantId, setVariantId] = useState("standard");
  const [playerCount, setPlayerCount] = useState(4);
  // The player and race counts start unchosen; the host taps one to choose it
  // (tap again to clear). Variants with a fixed player count need no choice.
  const [playerChosen, setPlayerChosen] = useState(false);
  const [playerNames, setPlayerNames] = useState(["", "", "", ""]);
  // Race count is a house-rule shortening of the official 4-race game —
  // only meaningful for the standard variant, the only one with session
  // tracking (the champion screen, the race counter).
  const [raceCount, setRaceCount] = useState(4);
  const [raceChosen, setRaceChosen] = useState(false);

  const variant = DRAFT_VARIANTS[variantId];

  // roll-off
  const [rolls, setRolls] = useState({}); // seatIndex -> die value
  const [rollingFaces, setRollingFaces] = useState({}); // seatIndex -> cosmetic face shown mid-shake
  const rollTimers = useRef({}); // seatIndex -> pending animation timeout
  const [rollMode, setRollMode] = useState("app"); // "app" (in-app dice) | "physical" (enter real rolls)
  const [seatOrder, setSeatOrder] = useState([]); // resolved order: array of seat indices, best first
  const [tieGroup, setTieGroup] = useState(null); // seat indices still tied

  // card line
  const [cardInputs, setCardInputs] = useState([]);

  // picking
  const [picks, setPicks] = useState([]); // parallel to current wave's order: racer name or null
  const [pickIndex, setPickIndex] = useState(0);

  // waves: which card-line we're on, and racers banked from completed waves
  const [waveIndex, setWaveIndex] = useState(0);
  const [bankedTeams, setBankedTeams] = useState(null); // seat -> [racer names] from finished waves

  const setCount = (n) => {
    setPlayerCount(n);
    setPlayerNames((prev) => {
      const next = [...prev];
      next.length = n;
      for (let i = 0; i < n; i++) if (!next[i]) next[i] = "";
      return next;
    });
  };

  const chooseVariant = (id) => {
    setVariantId(id);
    const v = DRAFT_VARIANTS[id];
    setCount(v.minPlayers === v.maxPlayers ? v.minPlayers : Math.max(v.minPlayers, 3));
    setPlayerChosen(v.minPlayers === v.maxPlayers);
  };

  const labelFor = (seatIdx) => playerNames[seatIdx]?.trim() || `Player ${seatIdx + 1}`;

  const resolvedLabels = Array.from({ length: playerCount }, (_, i) => labelFor(i).toLowerCase());
  const hasDuplicateLabels = new Set(resolvedLabels).size !== resolvedLabels.length;
  const configReady = playerChosen && (variantId !== "standard" || raceChosen);

  // ---- roll-off ----
  const clearRollTimers = () => {
    Object.values(rollTimers.current).forEach(clearTimeout);
    rollTimers.current = {};
    setRollingFaces({});
  };

  // Stop any in-flight shake if the assistant closes mid-roll.
  useEffect(
    () => () => {
      Object.values(rollTimers.current).forEach(clearTimeout);
    },
    []
  );

  const startRolloff = () => {
    clearRollTimers();
    setRolls({});
    setSeatOrder([]);
    setTieGroup(null);
    setPhase("rolloff");
  };

  const switchRollMode = (m) => {
    if (m === rollMode) return;
    clearRollTimers();
    setRollMode(m);
    setRolls({});
    setTieGroup(null);
  };

  const ROLL_ANIM_MS = 1100; // CSS shake is 1000ms, so the die is at rest before the reveal

  const rollFor = (seatIdx) => {
    if (rolls[seatIdx] != null || rollTimers.current[seatIdx]) return;
    // The fair result is drawn once, up front, from the same unbiased
    // rollSingleDie() as before. Everything shown during the shake is
    // cosmetic; the real value is only revealed (and counted) on landing.
    const result = rollSingleDie();
    if (prefersReducedMotion()) {
      setRolls((prev) => ({ ...prev, [seatIdx]: result }));
      return;
    }
    const start = Date.now();
    let delay = 55;
    let lastFace = 0;
    const step = () => {
      if (Date.now() - start >= ROLL_ANIM_MS) {
        delete rollTimers.current[seatIdx];
        setRollingFaces((prev) => {
          const next = { ...prev };
          delete next[seatIdx];
          return next;
        });
        setRolls((prev) => ({ ...prev, [seatIdx]: result }));
        return;
      }
      let face;
      do {
        face = 1 + Math.floor(Math.random() * 6);
      } while (face === lastFace);
      lastFace = face;
      setRollingFaces((prev) => ({ ...prev, [seatIdx]: face }));
      // Faces flicker fast, then slow down as the die "settles".
      delay = Math.min(delay * 1.12, 170);
      rollTimers.current[seatIdx] = setTimeout(step, delay);
    };
    step();
  };

  const setManualRoll = (seatIdx, raw) => {
    if (raw === "") {
      setRolls((prev) => {
        const next = { ...prev };
        delete next[seatIdx];
        return next;
      });
      return;
    }
    const v = parseInt(raw, 10);
    if (Number.isNaN(v) || v < 1 || v > 6) return;
    setRolls((prev) => ({ ...prev, [seatIdx]: v }));
  };

  const contenders = tieGroup || Array.from({ length: playerCount }, (_, i) => i);
  const allRolled = contenders.every((s) => rolls[s] != null);
  // Highest roll once everyone has landed — highlighted so the winner is obvious.
  const topRoll = allRolled ? Math.max(...contenders.map((s) => rolls[s])) : null;
  const topCount = topRoll != null ? contenders.filter((s) => rolls[s] === topRoll).length : 0;

  const waves = variant.waves(playerCount);
  const totalWaves = waves.length;
  const currentWave = waves[waveIndex] || waves[0];
  const snakeSeq = currentWave.order;

  const resolveRolloff = () => {
    // Sort all seats by roll desc; detect ties at the top that need a reroll.
    const sorted = [...Array(playerCount).keys()].sort((a, b) => (rolls[b] || 0) - (rolls[a] || 0));
    const values = contenders.map((s) => rolls[s]);
    const maxVal = Math.max(...values);
    const topTied = contenders.filter((s) => rolls[s] === maxVal);
    if (topTied.length > 1) {
      // Re-roll just the tied group; keep everyone else's positions implied by their rolls.
      setTieGroup(topTied);
      setRolls((prev) => {
        const next = { ...prev };
        topTied.forEach((s) => delete next[s]);
        return next;
      });
      return;
    }
    setSeatOrder(sorted);
    setBankedTeams(Array.from({ length: playerCount }, () => []));
    setWaveIndex(0);
    setPhase("enter_cards");
  };

  // ---- card line (per wave) ----
  const cardCount = currentWave.cards;
  useEffect(() => {
    setCardInputs((prev) => {
      const next = [...prev];
      next.length = cardCount;
      for (let i = 0; i < cardCount; i++) if (next[i] == null) next[i] = "";
      return next;
    });
  }, [cardCount, waveIndex]);

  // Racers already banked from earlier waves can't be flipped/drafted again.
  const bankedNames = new Set(
    (bankedTeams || []).flat().map((n) => n.toLowerCase())
  );
  const cardsValid =
    cardInputs.filter((c) => c.trim()).length === cardCount &&
    new Set(cardInputs.map((c) => c.trim().toLowerCase())).size === cardCount &&
    !cardInputs.some((c) => bankedNames.has(c.trim().toLowerCase()));

  const cardRefs = useRef([]);
  const [browseOpen, setBrowseOpen] = useState(false);
  const bankedNorm = new Set([...bankedNames].map(normName));
  // Earlier races' racers, shown as a small tag in the full list.
  const usedTag = (name) => {
    const hits = [];
    Object.values(usedRacers || {}).forEach((list) =>
      (list || []).forEach((u) => {
        if (normName(u.name) === normName(name)) hits.push(u.race);
      })
    );
    return hits.length ? `used in race ${[...new Set(hits)].join(", ")}` : null;
  };
  // After a name is accepted, jump to the next empty card (or close the keyboard).
  const focusNextCard = (i) => {
    const order = [...cardInputs.keys()].filter((j) => j !== i);
    const next = order.find((j) => j > i && !(cardInputs[j] || "").trim()) ?? order.find((j) => !(cardInputs[j] || "").trim());
    setTimeout(() => {
      if (next != null && cardRefs.current[next]) cardRefs.current[next].focus();
      else if (cardRefs.current[i]) cardRefs.current[i].blur();
    }, 0);
  };
  const setCard = (i, v) =>
    setCardInputs((prev) => {
      const next = [...prev];
      next[i] = v;
      return next;
    });
  const toggleBrowse = (name) => {
    const at = cardInputs.findIndex((c) => normName(c) === normName(name));
    if (at >= 0) return setCard(at, "");
    const free = cardInputs.findIndex((c, j) => j < cardCount && !(c || "").trim());
    if (free >= 0) setCard(free, name);
  };

  const beginPicking = () => {
    setPicks(new Array(snakeSeq.length).fill(null));
    setPickIndex(0);
    setPhase("picking");
  };

  // ---- picking ----
  const pickedNames = new Set(picks.filter(Boolean).map((n) => n.toLowerCase()));
  const availableCards = cardInputs
    .map((c) => c.trim())
    .filter((c) => c && !pickedNames.has(c.toLowerCase()));

  // Bank a completed wave's picks into per-seat teams. Takes the picks array
  // explicitly — the final pick of a wave isn't in `picks` state yet when this
  // runs (setState is async), so the caller passes the up-to-date array.
  const bankWave = (wavePicks) => {
    setBankedTeams((prev) => {
      const base = prev || Array.from({ length: playerCount }, () => []);
      const next = base.map((arr) => [...arr]);
      snakeSeq.forEach((seat, i) => {
        if (wavePicks[i]) next[seat].push(wavePicks[i]);
      });
      return next;
    });
  };

  const makePick = (name) => {
    const updated = [...picks];
    updated[pickIndex] = name;
    setPicks(updated);
    const nextIdx = pickIndex + 1;
    if (nextIdx >= snakeSeq.length) {
      // Wave complete — bank it (from `updated`, which includes this final
      // pick), then move to the next wave or finish.
      bankWave(updated);
      if (waveIndex + 1 < totalWaves) {
        setWaveIndex((w) => w + 1);
        setCardInputs([]);
        setPicks([]);
        setPickIndex(0);
        setTimeout(() => setPhase("enter_cards"), 0);
      } else {
        setTimeout(() => setPhase("done"), 0);
      }
    } else {
      setPickIndex(nextIdx);
    }
  };

  const undoPick = () => {
    if (pickIndex === 0) return;
    const prevIdx = pickIndex - 1;
    setPicks((prev) => {
      const next = [...prev];
      next[prevIdx] = null;
      return next;
    });
    setPickIndex(prevIdx);
  };

  // Rewind to a specific earlier pick within the current wave: clear that slot
  // and every pick after it, then hand the turn back to that slot.
  const undoPickAt = (slotIndex) => {
    setPicks((prev) => prev.map((p, i) => (i >= slotIndex ? null : p)));
    setPickIndex(slotIndex);
  };

  // Final teams = everything banked from completed waves (the current wave is
  // already banked by the time we reach "done").
  const buildTeams = () => {
    const banked = bankedTeams || Array.from({ length: playerCount }, () => []);
    return Array.from({ length: playerCount }, (_, seat) => ({
      player: labelFor(seat),
      racers: banked[seat] || [],
    }));
  };

  // ===================== RENDER =====================
  // Plain helper (NOT a component) — defining a component inside this render
  // would give it a new identity every keystroke and remount its inputs,
  // dropping focus after one character. Calling it as a function avoids that.
  const wrap = (children) => (
    <div>
      <Card>
        <div className="flex items-center justify-between">
          <SectionTitle icon={Dices}>Draft</SectionTitle>
          <button onClick={onCancel} className="text-xs" style={{ color: "var(--muted)" }}>
            Cancel
          </button>
        </div>
        {children}
      </Card>
    </div>
  );

  if (phase === "config") {
    return (
      wrap(
        <>
        <OnboardingBanner id="draft" seen={onboardingSeen} dismiss={dismissOnboarding}>
          Have your physical racer cards nearby — you'll flip them face-up as you go. This
          assistant runs the picks and roll-off; the cards themselves stay on the table.
        </OnboardingBanner>
        <p className="font-mono text-xs mb-1.5" style={{ color: "var(--muted)" }}>
          Variant
        </p>
        <div className="space-y-1.5 mb-3">
          {Object.entries(DRAFT_VARIANTS).map(([id, v]) => (
            <button
              key={id}
              onClick={() => chooseVariant(id)}
              className="w-full text-left px-3 py-2 rounded-lg text-sm border-2"
              style={{
                background: variantId === id ? "var(--green)" : "var(--paper)",
                color: variantId === id ? "var(--paper2)" : "var(--ink)",
                borderColor: variantId === id ? "var(--green)" : "var(--ink)",
              }}
            >
              {v.label}
            </button>
          ))}
        </div>

        {variant.minPlayers !== variant.maxPlayers && (
          <>
            <p className="font-mono text-xs mb-1.5" style={{ color: "var(--muted)" }}>
              Players
            </p>
            <div className="flex flex-wrap gap-2.5 pt-2 pr-2 mb-3">
              {Array.from({ length: variant.maxPlayers - variant.minPlayers + 1 }, (_, k) => variant.minPlayers + k).map(
                (n) => (
                  <NumberPick key={n} value={n} selected={playerChosen && playerCount === n}
                    onSelect={() => {
                      if (playerChosen && playerCount === n) setPlayerChosen(false);
                      else {
                        setCount(n);
                        setPlayerChosen(true);
                      }
                    }}
                  />
                )
              )}
            </div>
          </>
        )}

        {variantId === "standard" && (
          <>
            <p className="font-mono text-xs mb-1.5" style={{ color: "var(--muted)" }}>
              Races in this game
            </p>
            <div className="flex flex-wrap gap-2.5 pt-2 pr-2 mb-3">
              {[2, 3, 4].map((n) => (
                <NumberPick key={n} value={n} selected={raceChosen && raceCount === n}
                  onSelect={() => {
                    if (raceChosen && raceCount === n) setRaceChosen(false);
                    else {
                      setRaceCount(n);
                      setRaceChosen(true);
                    }
                  }}
                />
              ))}
            </div>
            {raceChosen && raceCount !== 4 && (
              <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>
                House rule — the official game is 4 races. Draft team sizes stay the same either
                way, so everyone will have unraced benched racers left over at {raceCount}.
              </p>
            )}
          </>
        )}

        {playerChosen && (
        <>
        <p className="font-mono text-xs mb-1.5" style={{ color: "var(--muted)" }}>
          Player names (optional)
        </p>
        <div className="space-y-1.5 mb-3">
          {Array.from({ length: playerCount }, (_, i) => (
            <input
              key={i}
              value={playerNames[i] || ""}
              onChange={(e) =>
                setPlayerNames((prev) => {
                  const next = [...prev];
                  next[i] = e.target.value;
                  return next;
                })
              }
              placeholder={`Player ${i + 1}`}
              className="w-full px-3 py-2 rounded-lg border"
              style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
            />
          ))}
        </div>

        <div
          className="rounded-lg p-2.5 mb-3 text-xs"
          style={{ background: "var(--highlight)", color: "var(--ink)" }}
        >
          Flip <strong>{cardCount}</strong> racer cards face-up in a line. Each player will end with{" "}
          <strong>{variant.teamSize}</strong> racers.
        </div>
        </>
        )}

        {hasDuplicateLabels && (
          <p className="text-xs mb-2" style={{ color: "var(--red)" }}>
            Two players share the same name — give them different names so their teams don't get mixed up.
          </p>
        )}

        <button
          onClick={startRolloff}
          disabled={hasDuplicateLabels || !configReady}
          className="w-full py-3 rounded-lg text-sm font-bold disabled:opacity-40"
          style={{ background: "var(--red)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
        >
          Roll off for draft order
        </button>
        {!configReady && (
          <p className="text-xs mt-2" style={{ color: "var(--muted)" }}>
            Choose {[!playerChosen && "players", variantId === "standard" && !raceChosen && "races"]
              .filter(Boolean)
              .join(" and ")}{" "}
            to continue
          </p>
        )}
        </>
      )
    );
  }

  if (phase === "rolloff") {
    return (
      wrap(
        <>
        {/* Roll mode toggle */}
        <div
          className="inline-flex rounded-full p-1 gap-1 mb-3"
          style={{ background: "var(--paper)", border: "1.5px solid var(--ink)" }}
        >
          {[
            ["app", "App dice"],
            ["physical", "Physical dice"],
          ].map(([id, lbl]) => (
            <button
              key={id}
              onClick={() => switchRollMode(id)}
              className="px-3 py-1 rounded-full text-xs font-mono font-semibold"
              style={{
                background: rollMode === id ? "var(--red)" : "transparent",
                color: rollMode === id ? "var(--paper2)" : "var(--muted)",
              }}
            >
              {lbl}
            </button>
          ))}
        </div>

        <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>
          {tieGroup
            ? rollMode === "app"
              ? "Tie for the top roll — just the tied players roll again."
              : "Tie for the top roll — enter the tied players' re-rolls."
            : rollMode === "app"
            ? "Everyone rolls one die in the app. Highest drafts first."
            : "Roll your own dice, then enter each player's result (1–6). Highest drafts first."}
        </p>
        <div className="space-y-1.5 mb-3">
          {contenders.map((seat) => {
            const isRolling = rollingFaces[seat] != null;
            const isTop = rollMode === "app" && topRoll != null && rolls[seat] === topRoll;
            return (
            <div
              key={seat}
              className="flex items-center justify-between px-3 py-2 rounded-lg"
              style={{
                transition: "background-color 300ms ease-out",
                background: isTop ? "var(--highlight)" : "var(--paper)",
                minHeight: rollMode === "app" ? 64 : undefined,
              }}
            >
              <span className="text-sm font-medium">{labelFor(seat)}</span>
              {rollMode === "physical" ? (
                <input
                  type="number"
                  min="1"
                  max="6"
                  inputMode="numeric"
                  value={rolls[seat] ?? ""}
                  onChange={(e) => setManualRoll(seat, e.target.value)}
                  placeholder="1–6"
                  className="w-16 px-2 py-1.5 rounded border font-mono text-center"
                  style={{ borderColor: "var(--ink)", background: "var(--paper2)" }}
                  aria-label={`${labelFor(seat)} die roll`}
                />
              ) : isRolling || rolls[seat] != null ? (
                <span
                  className="flex items-center gap-3"
                  role="status"
                  aria-label={isRolling ? `${labelFor(seat)} is rolling` : `${labelFor(seat)} rolled ${rolls[seat]}`}
                >
                  <span
                    className="text-xs font-mono font-bold text-right"
                    style={{
                      color: "var(--red)",
                      minWidth: 34,
                      opacity: isTop && !isRolling ? 1 : 0,
                      transition: "opacity 250ms ease-out",
                    }}
                  >
                    {topCount > 1 ? "TIE" : "FIRST"}
                  </span>
                  <span
                    className="font-mono font-bold text-lg text-center"
                    style={{
                      color: "var(--red)",
                      minWidth: 14,
                      opacity: isRolling ? 0 : 1,
                      transition: "opacity 250ms ease-out 120ms",
                    }}
                  >
                    {rolls[seat]}
                  </span>
                  <DieFace
                    value={isRolling ? rollingFaces[seat] : rolls[seat]}
                    size={48}
                    color="var(--red)"
                    className={isRolling ? "dice-shake" : "dice-land"}
                  />
                </span>
              ) : (
                <button
                  onClick={() => rollFor(seat)}
                  className="px-3 py-1.5 rounded-lg text-sm font-bold"
                  style={{ background: "var(--purple)", color: "var(--paper2)", border: "2px solid var(--ink)" }}
                >
                  Roll
                </button>
              )}
            </div>
            );
          })}
        </div>
        <button
          onClick={resolveRolloff}
          disabled={!allRolled}
          className="w-full py-3 rounded-lg text-sm font-bold disabled:opacity-40"
          style={{ background: "var(--red)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
        >
          {tieGroup ? "Resolve tie" : "Confirm order"}
        </button>
        </>
      )
    );
  }

  if (phase === "enter_cards") {
    return (
      wrap(
        <>
        <div
          className="rounded-lg p-2.5 mb-3 text-xs"
          style={{ background: "var(--highlight)", color: "var(--ink)" }}
        >
          Draft order:{" "}
          <strong>{seatOrder.map((s) => labelFor(s)).join(" → ")}</strong>
          {totalWaves > 1 && (
            <div className="mt-1">
              Card line <strong>{waveIndex + 1}</strong> of {totalWaves}
              {waveIndex > 0 && " — flip a fresh line of racers"}
            </div>
          )}
        </div>
        <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
          Type a few letters of each of the {cardCount} face-up racers and tap the match, or browse
          the full list.
        </p>
        <button
          type="button"
          onClick={() => setBrowseOpen(true)}
          className="w-full py-2.5 rounded-lg text-sm font-bold mb-2"
          style={{ background: "var(--purple)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
        >
          Browse all racers · {cardInputs.filter((c) => (c || "").trim()).length}/{cardCount}
        </button>
        <div className="space-y-1.5 mb-3">
          {Array.from({ length: cardCount }, (_, i) => {
            // Leave out racers already drafted in earlier lines, and ones typed in other cards.
            const ex = new Set(bankedNorm);
            cardInputs.forEach((c, j) => {
              if (j !== i && (c || "").trim()) ex.add(normName(c));
            });
            return (
              <RacerNameField
                key={i}
                value={cardInputs[i] || ""}
                onChange={(v) => setCard(i, v)}
                onAccept={() => focusNextCard(i)}
                exclude={ex}
                inputRef={(el) => (cardRefs.current[i] = el)}
                placeholder={`Card ${i + 1}`}
                enterKeyHint={i === cardCount - 1 ? "done" : "next"}
                className="w-full px-3 py-2 rounded-lg border"
                style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
              />
            );
          })}
        </div>
        <RacerBrowseSheet
          open={browseOpen}
          onClose={() => setBrowseOpen(false)}
          values={cardInputs.slice(0, cardCount)}
          count={cardCount}
          onToggle={toggleBrowse}
          blocked={bankedNorm}
          tagFor={usedTag}
        />
        {!cardsValid && cardInputs.some((c) => c.trim()) && (
          <p className="text-xs mb-2" style={{ color: "var(--red)" }}>
            {cardInputs.some((c) => bankedNames.has(c.trim().toLowerCase()))
              ? "One of these racers was already drafted in an earlier line — use different racers."
              : `Fill all ${cardCount} cards with different racers.`}
          </p>
        )}
        <div
          className="sticky ma-on-tabbar pt-2 pb-1"
          style={{ background: "linear-gradient(to top, var(--paper2) 70%, transparent)" }}
        >
          <button
            onClick={beginPicking}
            disabled={!cardsValid}
            className="w-full py-3 rounded-lg text-sm font-bold disabled:opacity-40"
            style={{ background: "var(--red)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
          >
            Start picking
          </button>
        </div>
        </>
      )
    );
  }

  if (phase === "picking") {
    const currentSeat = snakeSeq[pickIndex];
    const roundInfo = `Pick ${pickIndex + 1} of ${snakeSeq.length}`;
    return (
      wrap(
        <>
        <OnboardingBanner id="draftSnake" seen={onboardingSeen} dismiss={dismissOnboarding}>
          Snake draft: the pick order reverses each round, so whoever picks last in a round picks
          first in the next. Everyone drafts in plain sight — keep an eye on what rivals take, and
          on combos between your own racers.
        </OnboardingBanner>
        <div
          className="rounded-lg p-3 mb-3 text-center"
          style={{ background: "var(--green)", color: "var(--paper2)" }}
        >
          <p className="font-mono text-xs opacity-90">
            {totalWaves > 1 ? `Line ${waveIndex + 1}/${totalWaves} · ${roundInfo}` : roundInfo}
          </p>
          <p className="font-display font-bold text-xl">{labelFor(currentSeat)} picks</p>
        </div>
        <div className="flex flex-wrap gap-1.5 mb-3">
          {availableCards.map((c) => (
            <button
              key={c}
              onClick={() => makePick(c)}
              className="px-3 py-2 rounded-full text-sm font-medium border-2"
              style={{ background: "var(--paper)", borderColor: "var(--ink)", color: "var(--ink)" }}
            >
              {c}
            </button>
          ))}
        </div>
        {pickIndex > 0 && (
          <button
            onClick={undoPick}
            className="w-full py-2 rounded-lg text-xs font-medium mb-2"
            style={{ background: "var(--paper)", color: "var(--ink)", border: "1.5px solid var(--ink)" }}
          >
            <RotateCcw size={13} className="inline" /> Undo last pick
          </button>
        )}
        <p className="text-xs mb-1" style={{ color: "var(--muted)" }}>
          Tap a racer from this line to redo the draft from that pick.
        </p>
        <div className="mt-1 space-y-1.5">
          {Array.from({ length: playerCount }, (_, seat) => {
            const banked = (bankedTeams && bankedTeams[seat]) || [];
            const theirPicks = snakeSeq
              .map((s, i) => (s === seat ? { name: picks[i], slot: i } : null))
              .filter((x) => x && x.name);
            return (
              <div key={seat} className="flex items-start gap-2 text-xs">
                {/* Every pill is 28px tall and centred on its line, so banked and
                    tappable racers line up with each other and with the label. The
                    tappable ones keep a 48px hit area via negative margins, without
                    making their rows taller. */}
                <span className="font-medium shrink-0 h-7 flex items-center" style={{ color: "var(--muted)" }}>
                  {labelFor(seat)}:
                </span>
                {banked.length === 0 && theirPicks.length === 0 ? (
                  <span className="h-7 flex items-center">—</span>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
                    {/* Banked racers from earlier lines — locked, not rewindable */}
                    {banked.map((name, k) => (
                      <span
                        key={`b${k}`}
                        data-pick-chip
                        className="h-7 px-2 inline-flex items-center rounded-full border"
                        style={{ background: "var(--highlight)", borderColor: "transparent", color: "var(--ink)" }}
                      >
                        {name}
                      </span>
                    ))}
                    {/* Current line's picks — tappable to rewind */}
                    {theirPicks.map((p) => (
                      <button
                        key={p.slot}
                        onClick={() => undoPickAt(p.slot)}
                        className="flex items-center -my-2.5"
                        style={{ background: "transparent" }}
                        aria-label={`Redo draft from ${p.name}`}
                      >
                        <span
                          data-pick-chip
                          className="h-7 px-2 inline-flex items-center rounded-full border"
                          style={{ background: "var(--paper)", borderColor: "var(--ink)", color: "var(--ink)" }}
                        >
                        {p.name} ✕
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        </>
      )
    );
  }

  // phase === "done"
  const teams = buildTeams();
  return (
    wrap(
      <>
      <p className="text-sm font-medium mb-1" style={{ color: "var(--ink)" }}>
        Draft complete!
      </p>
      <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>
        Each player's first racer will be fielded for race 1. The rest are saved for later races.
        {variantId === "standard" && ` This game is set for ${raceCount} race${raceCount === 1 ? "" : "s"}.`}
        {variantId !== "standard" &&
          " This variant's race count isn't tracked automatically — use the benches below to field racers as you go."}
      </p>
      <div className="space-y-2 mb-3">
        {teams.map((t, i) => (
          <div key={i} className="rounded-lg p-2.5" style={{ background: "var(--paper)" }}>
            <p className="font-display font-bold text-sm">{t.player}</p>
            <p className="text-xs" style={{ color: "var(--muted)" }}>
              {t.racers.map((name, idx) => (idx === 0 ? `${name} (race 1)` : name)).join(" · ")}
            </p>
          </div>
        ))}
      </div>
      <button
        onClick={() => onApply(teams, variantId, raceCount)}
        className="w-full py-3 rounded-lg text-sm font-bold"
        style={{ background: "var(--red)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
      >
        Load race 1 roster
      </button>
      </>
    )
  );
}
