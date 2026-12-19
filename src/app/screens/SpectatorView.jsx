import React, { useEffect, useRef, useState } from "react";
import { Check, Clock, Coins, Flag, Plus, Trophy, WifiOff } from "lucide-react";
import { useWakeLock } from "../lib/device.js";
import { betPayout, placeOddsFor } from "../lib/game.js";
import { uid } from "../lib/racers.js";
import { MAX_BET, SPECTATOR_BETS_KEY, SPECTATOR_SESSION_KEY, SYNC_TROUBLE_MS, betValue, loadSpectatorSession, nameKey, spectatorPhoneId } from "../lib/spectator.js";
import { OnboardingBanner, useOnboarding } from "../ui/chrome.jsx";
import { Card, SectionTitle } from "../ui/layout.jsx";

// A numbered heading for one step of placing a bet.
function SpecStep({ n, children }) {
  return (
    <div className="flex items-center gap-3 mb-2 mt-6 first:mt-0">
      <span
        aria-hidden="true"
        className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-2xl shrink-0"
        style={{ background: "var(--ink)", color: "var(--paper2)" }}
      >
        {n}
      </span>
      <h3 className="font-display font-bold text-2xl" style={{ color: "var(--ink)" }}>
        {children}
      </h3>
    </div>
  );
}

export function SpectatorView({ onLeave, initialPin = "" }) {
  const { seen: onboardingSeen, dismiss: dismissOnboarding } = useOnboarding();
  const [joined, setJoined] = useState(false);
  const [pinInput, setPinInput] = useState(initialPin);
  const [nameInput, setNameInput] = useState("");
  const [joinError, setJoinError] = useState("");
  // Arrived by link or QR with a code: ask only for a name, until the code turns out wrong.
  const [codeFromLink, setCodeFromLink] = useState(() => /^\d{4}$/.test(initialPin));
  const [token, setToken] = useState(null);
  const [joinedPin, setJoinedPin] = useState(null);
  const [spectatorName, setSpectatorName] = useState("");
  const [snapshot, setSnapshot] = useState(null);
  const [sessionActive, setSessionActive] = useState(true);
  // This phone's bets on the current race. Each is { id, raceId, bettorName,
  // racerId, amount, betType, state }, state being "sending" (not confirmed
  // stored yet), "placed" or "rejected". Kept on the phone too, so a reload
  // doesn't lose them.
  const [myBets, setMyBets] = useState([]);
  const myBetsRef = useRef(myBets);
  myBetsRef.current = myBets;
  const lastRaceIdRef = useRef(null);
  const snapshotRef = useRef(null);
  const restoredBetsRef = useRef(null); // { token, raceId, bets } saved on this phone
  const sendingRef = useRef(new Set()); // ids of bets with a save in flight
  const [rejoining, setRejoining] = useState(true); // checking for a game to go back to
  const phoneIdRef = useRef(null);
  const missingRef = useRef(new Map()); // placed bet id -> checks in a row it was missing
  const sessionActiveRef = useRef(true);
  sessionActiveRef.current = sessionActive;

  const [betRacer, setBetRacer] = useState("");
  const [betAmount, setBetAmount] = useState("");
  const [betType, setBetType] = useState("win"); // "win" | "place"
  const [betError, setBetError] = useState("");
  const [betNote, setBetNote] = useState("");
  const [betSending, setBetSending] = useState("");
  const [offline, setOffline] = useState(false);
  const lastOkRef = useRef(Date.now());
  useWakeLock(joined); // a phone that falls asleep mid-race goes quiet

  // Checks the code and enters the game. `quiet` is for going back to a saved
  // game: if it has ended, the join form just shows, with no error.
  const enterGame = async (pin, name, { quiet = false } = {}) => {
    const fail = (msg) => {
      if (!quiet) setJoinError(msg);
      return false;
    };
    try {
      const res = await window.storage.get(`join:${pin}`, true);
      if (!res) {
        setCodeFromLink(false); // show the code field so it can be corrected
        return fail("There's no game with that code. Double-check it with the host.");
      }
      const s = JSON.parse(res.value);
      if (!s.active || !s.token) {
        return fail("That game isn't taking spectators right now. Ask the host to turn spectator betting on.");
      }
      if (!phoneIdRef.current) phoneIdRef.current = await spectatorPhoneId();
      // Is this name already another phone's in this game?
      try {
        const r = await window.storage.get(`race:${s.token}`, true);
        const taken = r ? (JSON.parse(r.value) || {}).takenNames : null;
        const owner = taken && taken[nameKey(name)];
        if (owner && owner !== phoneIdRef.current) {
          return fail(
            `Someone called ${name} has already joined this game. Add your surname or an initial, like "${name} B".`
          );
        }
      } catch (e) {
        // can't tell yet — the host checks again when a bet arrives
      }
      let restored = null;
      try {
        const r = await window.storage.get(SPECTATOR_BETS_KEY, false);
        const saved = r ? JSON.parse(r.value) : null;
        if (saved && saved.token === s.token && Array.isArray(saved.bets)) restored = saved;
      } catch (e) {
        // nothing saved, or unreadable — start with no bets
      }
      restoredBetsRef.current = restored;
      setToken(s.token);
      setJoinedPin(pin);
      setSpectatorName(name);
      window.storage.set("spectator-name", name, false).catch(() => {});
      window.storage
        .set(SPECTATOR_SESSION_KEY, JSON.stringify({ pin, token: s.token, name, savedAt: Date.now() }), false)
        .catch(() => {});
      setJoined(true);
      return true;
    } catch (e) {
      return fail("Couldn't reach the game. Check your internet connection and try again.");
    }
  };

  // On opening: go straight back into a game this phone was watching (a
  // reload, or the app closed and reopened), as long as it's still running.
  // Otherwise remember the name from last time, so it needn't be typed again.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = await loadSpectatorSession();
      if (cancelled) return;
      if (saved && (!initialPin || initialPin === saved.pin)) {
        setPinInput(saved.pin);
        setNameInput(saved.name);
        await enterGame(saved.pin, saved.name, { quiet: true });
      } else {
        try {
          const res = await window.storage.get("spectator-name", false);
          if (!cancelled && res && res.value) setNameInput((cur) => cur || String(res.value).slice(0, 40));
        } catch (e) {
          // type it again
        }
      }
      if (!cancelled) setRejoining(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const join = async () => {
    setJoinError("");
    const pin = pinInput.trim();
    const name = nameInput.trim();
    if (!/^\d{4}$/.test(pin)) {
      setJoinError("Enter the 4-digit code.");
      return;
    }
    if (!name) {
      setJoinError("Enter your name.");
      return;
    }
    await enterGame(pin, name);
  };

  // Leaving on purpose forgets the game, so the next visit starts fresh.
  const leave = () => {
    window.storage.delete(SPECTATOR_SESSION_KEY, false).catch(() => {});
    window.storage.delete(SPECTATOR_BETS_KEY, false).catch(() => {});
    onLeave();
  };

  useEffect(() => {
    if (!joined || !token) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await window.storage.get(`race:${token}`, true);
        if (!cancelled && res) {
          const snap = JSON.parse(res.value);
          if (lastRaceIdRef.current && snap.raceId !== lastRaceIdRef.current) {
            setMyBets([]);
            setBetRacer("");
            setBetAmount("");
            setBetNote("");
            setBetSending("");
          } else if (!lastRaceIdRef.current) {
            const restored = restoredBetsRef.current;
            if (restored && restored.raceId === snap.raceId) setMyBets(restored.bets);
            restoredBetsRef.current = null;
          }
          lastRaceIdRef.current = snap.raceId;
          snapshotRef.current = snap;
          setSnapshot(snap);
        }
        // A value from the cache, or a phone that knows it's offline, isn't
        // fresh: count it as a miss, so "Reconnecting…" shows.
        if (res && res.stale) throw new Error("stale");
        lastOkRef.current = Date.now();
        if (!cancelled) setOffline(false);
      } catch (e) {
        // try again next tick; after a while, tell the person we're reconnecting
        if (!cancelled && Date.now() - lastOkRef.current > SYNC_TROUBLE_MS) setOffline(true);
      }
      try {
        const s = await window.storage.get(`join:${joinedPin}`, true);
        if (!cancelled) {
          const parsed = s ? JSON.parse(s.value) : null;
          setSessionActive(!!parsed && !!parsed.active && parsed.token === token);
        }
      } catch (e) {
        // try again next tick
      }
    };
    poll();
    const interval = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [joined, token, joinedPin]);

  // Keep this race's bets on the phone, so a reload brings them back.
  useEffect(() => {
    if (!joined || !token || !lastRaceIdRef.current) return;
    window.storage
      .set(SPECTATOR_BETS_KEY, JSON.stringify({ token, raceId: lastRaceIdRef.current, bets: myBets }), false)
      .catch(() => {});
  }, [joined, token, myBets]);

  const betKey = (b) => `bet:${token}:${b.raceId}:${b.id}`;
  const markBet = (id, patch) => setMyBets((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));

  // Saves a bet under its own id. Sending the same bet again overwrites it,
  // never adds a second one, so a retry can't double a bet. Returns "placed",
  // "rejected" or "retry".
  const sendBet = async (b) => {
    if (sendingRef.current.has(b.id)) return "retry";
    sendingRef.current.add(b.id);
    try {
      await window.storage.set(betKey(b), betValue(b), true);
      markBet(b.id, { state: "placed" });
      return "placed";
    } catch (e) {
      // The server said no (Firestore rules: betting had closed). That's
      // final; anything else (no signal, slow) is retried.
      if (e && e.code === "permission-denied") {
        markBet(b.id, { state: "rejected", reason: "closed" });
        return "rejected";
      }
      return "retry";
    } finally {
      sendingRef.current.delete(b.id);
    }
  };

  // Bets still sending (a slow save, or one restored after a reload) are
  // retried every few seconds with the same id until they're confirmed.
  const hasSending = myBets.some((b) => b.state === "sending");
  useEffect(() => {
    if (!joined || !token || !hasSending) return;
    const retry = async () => {
      const sending = myBetsRef.current.filter((b) => b.state === "sending");
      for (const b of sending) {
        if (sendingRef.current.has(b.id)) continue;
        // The slow save may have landed after all. `pending` means it's only
        // queued on this phone, not stored yet.
        try {
          const r = await window.storage.get(betKey(b), true);
          if (r && !r.pending) {
            markBet(b.id, { state: "placed" });
            continue;
          }
          if (r) continue;
        } catch (e) {
          continue; // can't tell yet
        }
        const snap = snapshotRef.current;
        if (!snap || snap.raceId !== b.raceId || snap.status !== "setup") {
          markBet(b.id, { state: "rejected", reason: "closed" });
          continue;
        }
        await sendBet(b);
      }
    };
    const interval = setInterval(retry, 5000);
    return () => clearInterval(interval);
  }, [joined, token, hasSending]); // eslint-disable-line react-hooks/exhaustive-deps

  // A placed bet that later disappears from storage was turned down or removed
  // by the host. It has to be missing twice in a row, with a fresh race
  // snapshot, before the spectator is told (a new race clears old bets too).
  useEffect(() => {
    if (!joined || !token) return;
    const check = async () => {
      const snap = snapshotRef.current;
      if (!snap || !sessionActiveRef.current || Date.now() - lastOkRef.current > 6000) return;
      for (const b of myBetsRef.current) {
        if (b.state !== "placed" || b.raceId !== snap.raceId) continue;
        let r;
        try {
          r = await window.storage.get(betKey(b), true);
        } catch (e) {
          continue;
        }
        if (r) {
          missingRef.current.delete(b.id);
          continue;
        }
        const misses = (missingRef.current.get(b.id) || 0) + 1;
        missingRef.current.set(b.id, misses);
        if (misses < 2) continue;
        const owner = snap.takenNames && snap.takenNames[nameKey(b.bettorName)];
        const reason = owner && owner !== b.bettorId ? "name" : snap.status !== "setup" ? "closed" : "removed";
        markBet(b.id, { state: "rejected", reason });
      }
    };
    const interval = setInterval(check, 5000);
    return () => clearInterval(interval);
  }, [joined, token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back to the join form, code kept, to pick a name nobody else has.
  const changeName = () => {
    window.storage.delete(SPECTATOR_SESSION_KEY, false).catch(() => {});
    window.storage.delete(SPECTATOR_BETS_KEY, false).catch(() => {});
    lastRaceIdRef.current = null;
    snapshotRef.current = null;
    restoredBetsRef.current = null;
    missingRef.current = new Map();
    setMyBets([]);
    setSnapshot(null);
    setBetNote("");
    setBetSending("");
    setNameInput("");
    setPinInput(joinedPin || pinInput);
    setToken(null);
    setJoined(false);
  };
  const nameClash = myBets.some((b) => b.state === "rejected" && b.reason === "name");

  // Once nothing is still sending, the "still sending" message goes.
  useEffect(() => {
    if (!hasSending) setBetSending("");
  }, [hasSending]);

  const placeBet = async () => {
    const amt = parseFloat(betAmount);
    if (!betRacer || !amt || amt <= 0 || !snapshot || !snapshot.odds[betRacer]) return;
    if (amt > MAX_BET) {
      setBetError(`Bets go up to ${MAX_BET.toLocaleString()}.`);
      return;
    }
    const bet = {
      id: uid(),
      raceId: snapshot.raceId,
      bettorName: spectatorName,
      bettorId: phoneIdRef.current,
      racerId: betRacer,
      amount: amt,
      betType,
      state: "sending",
    };
    setMyBets((prev) => [...prev, bet]);
    setBetAmount("");
    setBetError("");
    setBetNote("");
    setBetSending("");
    const racerName = (snapshot.racers || []).find((r) => r.id === betRacer)?.name || "your racer";
    const what = `${amt} on ${racerName} to ${betType === "win" ? "win" : "place (finish 1st or 2nd)"}`;
    const outcome = await sendBet(bet);
    if (outcome === "placed") {
      setBetNote(`Bet placed: ${what}.`);
    } else if (outcome === "rejected") {
      setBetError("That bet wasn't accepted: betting has closed.");
    } else {
      // Not confirmed, but it may still get there (a slow signal). It stays in
      // the list as "Sending…" and is retried with the same id.
      setBetSending(`Still sending your bet (${what}). It'll go through when your signal's back. No need to place it again.`);
    }
  };

  if (!joined && rejoining) {
    return (
      <Card>
        <p className="text-2xl font-bold text-center py-8" style={{ color: "var(--muted)" }}>
          Rejoining the race…
        </p>
      </Card>
    );
  }

  if (!joined) {
    return (
      <Card>
        <SectionTitle icon={Coins}>Join as a spectator</SectionTitle>
        {codeFromLink ? (
          <>
            <p className="text-2xl font-bold mb-4" style={{ color: "var(--ink)" }}>
              You're joining game {pinInput}
            </p>
            <label htmlFor="ma-spectator-name" className="block text-xl mb-2" style={{ color: "var(--muted)" }}>
              What's your name?
            </label>
            <input
              id="ma-spectator-name"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && join()}
              placeholder="Your name"
              maxLength={40}
              autoComplete="given-name"
              className="w-full mb-4 px-4 py-3 rounded-xl border-4 text-2xl"
              style={{ borderColor: "var(--ink)", background: "var(--paper)", minHeight: 64 }}
            />
          </>
        ) : (
          <>
            <p className="text-xl mb-4" style={{ color: "var(--muted)" }}>
              Get the 4-digit code from whoever's hosting.
            </p>
            <input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Your name"
              maxLength={40}
              aria-label="Your name"
              className="w-full mb-3 px-4 py-3 rounded-xl border-4 text-2xl"
              style={{ borderColor: "var(--ink)", background: "var(--paper)", minHeight: 64 }}
            />
            <input
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
              onKeyDown={(e) => e.key === "Enter" && join()}
              placeholder="4-digit code"
              aria-label="4-digit code"
              inputMode="numeric"
              className="w-full mb-3 px-4 py-3 rounded-xl border-4 font-mono text-center text-3xl tracking-widest"
              style={{ borderColor: "var(--ink)", background: "var(--paper)", minHeight: 64 }}
            />
          </>
        )}
        {joinError && (
          <p role="alert" className="text-xl font-semibold mb-3" style={{ color: "var(--red)" }}>
            {joinError}
          </p>
        )}
        <button
          onClick={join}
          className="w-full py-4 rounded-xl text-2xl font-bold mb-2"
          style={{ background: "var(--red)", color: "var(--paper2)", border: "3px solid var(--ink)", minHeight: 64 }}
        >
          Join
        </button>
        <button onClick={onLeave} className="w-full py-3 text-xl" style={{ color: "var(--muted)" }}>
          ← Back
        </button>
      </Card>
    );
  }

  if (!snapshot) {
    return (
      <Card>
        <p className="text-2xl font-bold text-center py-8" style={{ color: "var(--muted)" }}>
          Connecting to the race…
        </p>
      </Card>
    );
  }

  const snapRacers = Array.isArray(snapshot.racers) ? snapshot.racers : [];
  const snapOdds = snapshot.odds || {};
  const snapBank = snapshot.bankrolls && typeof snapshot.bankrolls === "object" ? snapshot.bankrolls : {};
  const snapBankList = Object.entries(snapBank)
    .filter(([, t]) => typeof t === "number")
    .sort((a, b) => b[1] - a[1]);
  const sortedRacers = [...snapRacers].sort((a, b) => b.position - a.position);
  const bettingOpen = snapshot.status === "setup" && sessionActive;
  const winnerId = snapshot.finishOrder && snapshot.finishOrder[0];
  const runnerUpId = snapshot.finishOrder && snapshot.finishOrder[1];
  // Only bets confirmed stored count towards "You won" — the host's tally is
  // the real one, and it never saw the rest.
  const placedBets = myBets.filter((b) => (b.state || "placed") === "placed");
  const myStaked = placedBets.reduce((s, b) => s + b.amount, 0);
  const myPayout =
    snapshot.status === "finished"
      ? placedBets.reduce((s, b) => s + betPayout(b, snapOdds, winnerId, runnerUpId), 0)
      : 0;
  const myNet = myPayout - myStaked;

  // The big coloured banner at the top says, in one plain sentence, what is
  // happening now. Colour is a bonus: the words carry the meaning.
  const banner = !sessionActive
    ? { bg: "var(--ink)", fg: "var(--paper2)", title: "Host closed betting.", detail: "Ask the host if there's another game." }
    : snapshot.status === "setup"
    ? { bg: "var(--green)", fg: "var(--paper2)", title: "Betting open", detail: "Pick a racer and an amount below." }
    : snapshot.status === "racing"
    ? { bg: "var(--purple)", fg: "var(--paper2)", title: "The race is on!", detail: "Positions update by themselves." }
    : {
        bg: "var(--yellow)",
        fg: "var(--ink)",
        title: "The race is finished.",
        detail:
          placedBets.length === 0
            ? "Thanks for watching!"
            : myNet > 0
            ? `You won ${myNet.toFixed(2)}!`
            : myNet < 0
            ? `You lost ${(-myNet).toFixed(2)}.`
            : "You broke even.",
      };

  // What the bet being built would be, in words.
  const chosen = snapRacers.find((r) => r.id === betRacer);
  const chosenWinOdds = chosen && snapOdds[chosen.id] ? snapOdds[chosen.id] : 0;
  const chosenOdds = chosenWinOdds ? (betType === "win" ? chosenWinOdds : placeOddsFor(chosenWinOdds)) : 0;
  const amtNum = parseFloat(betAmount);
  const canBet = !!chosen && chosenOdds > 0 && amtNum > 0;
  const money = (n) => n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  return (
    <div>
      <OnboardingBanner id="spectatorJoin" seen={onboardingSeen} dismiss={dismissOnboarding} large>
        You're in! Odds and standings update automatically every few seconds — no need to refresh.
        Place bets below whenever they're open.
      </OnboardingBanner>

      <Card>
        <div className="flex items-center justify-between gap-3 mb-3">
          <p className="font-display font-bold text-3xl truncate" style={{ color: "var(--ink)" }}>
            Hey, {spectatorName}
          </p>
          <button
            onClick={leave}
            className="px-4 rounded-xl text-lg font-semibold shrink-0"
            style={{ color: "var(--ink)", border: "2.5px solid var(--ink)", background: "var(--paper)", minHeight: 48 }}
          >
            Leave
          </button>
        </div>
        <div
          role="status"
          className="rounded-xl p-4"
          style={{ background: banner.bg, color: banner.fg, border: "3px solid var(--ink)" }}
        >
          <p className="font-display font-bold text-3xl leading-tight">{banner.title}</p>
          <p className="text-xl font-semibold mt-1">{banner.detail}</p>
        </div>
        {offline && (
          <div
            role="status"
            className="flex items-center gap-3 rounded-xl p-3 mt-3"
            style={{ background: "var(--red)", color: "var(--paper2)", border: "3px solid var(--ink)" }}
          >
            <WifiOff size={28} aria-hidden="true" className="shrink-0" />
            <p className="text-xl font-bold">Reconnecting… what you see may be a little out of date.</p>
          </div>
        )}
        {nameClash && (
          <div className="mt-3">
            <p role="alert" className="text-xl font-semibold" style={{ color: "var(--red)" }}>
              Someone else is already betting as {spectatorName}, so your bet wasn't accepted. Pick a different
              name, like "{spectatorName} B".
            </p>
            <button
              onClick={changeName}
              className="mt-3 w-full py-3 rounded-xl text-xl font-bold"
              style={{ background: "var(--purple)", color: "var(--paper2)", border: "3px solid var(--ink)", minHeight: 60 }}
            >
              Change my name
            </button>
          </div>
        )}
      </Card>

      {bettingOpen && Object.keys(snapOdds).length > 0 && (
        <Card>
          <SectionTitle icon={Plus} large>
            Place a bet
          </SectionTitle>

          <SpecStep n={1}>Pick a racer</SpecStep>
          <div className="space-y-2" role="group" aria-label="Pick a racer">
            {snapRacers.map((r) => {
              const hasOdds = !!snapOdds[r.id];
              const shownOdds = hasOdds ? (betType === "win" ? snapOdds[r.id] : placeOddsFor(snapOdds[r.id])) : null;
              const selected = betRacer === r.id;
              return (
                <button
                  key={r.id}
                  onClick={() => hasOdds && setBetRacer(r.id)}
                  disabled={!hasOdds}
                  aria-pressed={selected}
                  className="w-full flex items-center gap-3 px-4 rounded-xl text-left disabled:opacity-40"
                  style={{
                    minHeight: 68,
                    background: selected ? "var(--green)" : "var(--paper)",
                    color: selected ? "var(--paper2)" : "var(--ink)",
                    border: "3px solid var(--ink)",
                    boxShadow: selected ? "inset 0 0 0 3px var(--paper2)" : "none",
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="w-7 h-7 rounded-full shrink-0"
                    style={{ background: r.color, border: "3px solid var(--ink)" }}
                  />
                  <span className="flex-1 min-w-0 truncate text-2xl font-bold">{r.name}</span>
                  <span className="font-mono text-2xl font-bold shrink-0">
                    {shownOdds ? `×${shownOdds.toFixed(2)}` : "posting…"}
                  </span>
                  {selected && <Check size={28} strokeWidth={3} aria-hidden="true" className="shrink-0" />}
                </button>
              );
            })}
          </div>

          <SpecStep n={2}>Win or place?</SpecStep>
          <div className="grid grid-cols-2 gap-2">
            {[
              ["win", "Win (1st only)"],
              ["place", "Place (top 2)"],
            ].map(([id, label]) => {
              const on = betType === id;
              return (
                <button
                  key={id}
                  onClick={() => setBetType(id)}
                  aria-pressed={on}
                  className="px-2 rounded-xl text-xl font-bold"
                  style={{
                    minHeight: 68,
                    background: on ? "var(--purple)" : "var(--paper)",
                    color: on ? "var(--paper2)" : "var(--ink)",
                    border: "3px solid var(--ink)",
                    boxShadow: on ? "inset 0 0 0 3px var(--paper2)" : "none",
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="text-lg mt-2" style={{ color: "var(--muted)" }}>
            {betType === "win"
              ? "Win pays only if your racer finishes 1st, and pays the most."
              : "Place pays if your racer finishes 1st or 2nd, but pays less."}
          </p>

          <SpecStep n={3}>How much?</SpecStep>
          <div className="grid grid-cols-4 gap-2">
            {[5, 10, 20, 50].map((n) => {
              const on = betAmount === String(n);
              return (
                <button
                  key={n}
                  onClick={() => setBetAmount(String(n))}
                  aria-pressed={on}
                  className="rounded-xl text-2xl font-mono font-bold"
                  style={{
                    minHeight: 64,
                    background: on ? "var(--yellow)" : "var(--paper)",
                    color: "var(--ink)",
                    border: "3px solid var(--ink)",
                    boxShadow: on ? "inset 0 0 0 3px var(--paper2)" : "none",
                  }}
                >
                  {n}
                </button>
              );
            })}
          </div>
          <input
            type="number"
            min="0"
            step="0.5"
            inputMode="decimal"
            value={betAmount}
            onChange={(e) => setBetAmount(e.target.value)}
            placeholder="custom"
            aria-label="Or type your own amount"
            className="w-full mt-2 px-4 rounded-xl border-4 text-2xl font-mono"
            style={{ borderColor: "var(--ink)", background: "var(--paper)", minHeight: 64 }}
          />

          <div
            aria-live="polite"
            className="rounded-xl p-4 mt-5"
            style={{ background: canBet ? "var(--highlight)" : "var(--paper)", border: "3px dashed var(--ink)" }}
          >
            {canBet ? (
              <>
                <p className="text-2xl font-bold leading-snug" style={{ color: "var(--ink)" }}>
                  You're betting {money(amtNum)} on {chosen.name} to {betType === "win" ? "win" : "place"}.
                </p>
                <p className="text-xl mt-1" style={{ color: "var(--ink)" }}>
                  If {chosen.name} finishes {betType === "win" ? "1st" : "1st or 2nd"}, you get{" "}
                  <strong>{(amtNum * chosenOdds).toFixed(2)}</strong> back.
                </p>
              </>
            ) : (
              <p className="text-xl" style={{ color: "var(--muted)" }}>
                {!chosen ? "Pick a racer to start." : "Now pick how much to bet."}
              </p>
            )}
          </div>

          <button
            onClick={placeBet}
            disabled={!canBet}
            className="w-full mt-3 rounded-xl text-2xl font-bold disabled:opacity-40"
            style={{ background: "var(--red)", color: "var(--paper2)", border: "3px solid var(--ink)", minHeight: 68 }}
          >
            Place bet
          </button>
          {betError && (
            <p role="alert" className="text-xl font-semibold mt-3" style={{ color: "var(--red)" }}>
              {betError}
            </p>
          )}
          {betNote && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl p-4 mt-3"
              style={{ background: "var(--green)", color: "var(--paper2)", border: "3px solid var(--ink)" }}
            >
              <Check size={30} strokeWidth={3} aria-hidden="true" className="shrink-0 mt-0.5" />
              <div>
                <p className="text-xl font-bold">{betNote}</p>
                <p className="text-lg mt-1">You'll find it under Your bets.</p>
              </div>
            </div>
          )}
          {betSending && (
            <p role="status" className="text-xl font-semibold mt-3" style={{ color: "var(--ink)" }}>
              {betSending}
            </p>
          )}
        </Card>
      )}

      {myBets.length > 0 && (
        <Card>
          <SectionTitle icon={Clock} large>
            Your bets
          </SectionTitle>
          <div className="space-y-2">
            {myBets.map((b) => {
              const racer = snapRacers.find((r) => r.id === b.racerId);
              const isWin = (b.betType || "win") === "win";
              const racerWinOdds = snapOdds[b.racerId] || 0;
              const applicableOdds = isWin ? racerWinOdds : placeOddsFor(racerWinOdds);
              return (
                <div
                  key={b.id}
                  className="rounded-xl p-3"
                  style={{ background: "var(--paper)", border: "2.5px solid var(--ink)" }}
                >
                  <div style={b.state === "rejected" ? { opacity: 0.55, textDecoration: "line-through" } : undefined}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-2xl font-bold truncate">{racer?.name}</span>
                      <span
                        className="font-mono text-base font-bold px-2 py-0.5 rounded shrink-0"
                        style={{
                          background: isWin ? "var(--highlight)" : "var(--paper2)",
                          border: "2px solid var(--ink)",
                        }}
                      >
                        {isWin ? "WIN" : "PLACE"}
                      </span>
                    </div>
                    <p className="font-mono text-xl mt-0.5">
                      {b.amount.toFixed(2)} @ ×{applicableOdds.toFixed(2)}
                    </p>
                  </div>
                  {b.state === "sending" && (
                    <p className="text-lg font-semibold mt-1" style={{ color: "var(--muted)" }}>
                      Sending…
                    </p>
                  )}
                  {b.state === "rejected" && (
                    <p className="text-lg font-bold mt-1" style={{ color: "var(--red)" }}>
                      {b.reason === "removed"
                        ? "Removed by the host."
                        : b.reason === "name"
                        ? "Not accepted: someone else is already betting under this name."
                        : "Not accepted: betting had closed before it got through."}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          {snapshot.status === "finished" && (
            <div className="mt-3 pt-3" style={{ borderTop: "2px solid var(--ink)" }}>
              <p
                className="font-mono text-2xl font-bold"
                style={{ color: myNet >= 0 ? "var(--green)" : "var(--red)" }}
              >
                {myNet >= 0 ? "+" : ""}
                {myNet.toFixed(2)} net
              </p>
            </div>
          )}
        </Card>
      )}

      <Card>
        <SectionTitle icon={Flag} large>
          Who's winning
        </SectionTitle>
        {snapshot.trackName && (
          <p className="font-mono text-lg mb-3" style={{ color: "var(--muted)" }}>
            Track: {snapshot.trackName === "wild" ? "Wild Wilds" : "Mild Mile"}
          </p>
        )}
        <div className="space-y-3">
          {sortedRacers.map((r, i) => {
            const pct = snapshot.trackLength > 0 ? Math.max(0, Math.min(100, (r.position / snapshot.trackLength) * 100)) : 0;
            return (
              <div key={r.id}>
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="w-9 h-9 rounded-full flex items-center justify-center font-bold text-xl shrink-0"
                    style={{ background: "var(--ink)", color: "var(--paper2)" }}
                  >
                    {i + 1}
                  </span>
                  <span
                    aria-hidden="true"
                    className="w-5 h-5 rounded-full shrink-0"
                    style={{ background: r.color, border: "2.5px solid var(--ink)" }}
                  />
                  <span className="flex-1 min-w-0 truncate text-2xl font-bold">{r.name}</span>
                  {r.tripped && !r.finished && snapshot.status === "racing" && (
                    <span
                      className="font-mono text-base font-bold px-2 py-0.5 rounded shrink-0"
                      style={{ background: "var(--ink)", color: "var(--paper2)" }}
                    >
                      Tripped
                    </span>
                  )}
                  {r.finished && (
                    <span
                      className="font-mono text-lg font-bold px-2 py-0.5 rounded shrink-0"
                      style={{ background: "var(--yellow)", color: "var(--ink)", border: "2px solid var(--ink)" }}
                    >
                      {winnerId === r.id ? "1st" : "2nd"}
                    </span>
                  )}
                  <span className="font-mono text-xl font-semibold shrink-0" style={{ color: "var(--muted)" }}>
                    {r.position}/{snapshot.trackLength}
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="mt-1.5 h-3 rounded-full overflow-hidden"
                  style={{ background: "var(--paper)", border: "2px solid var(--ink)" }}
                >
                  <div
                    className="h-full"
                    style={{ width: `${pct}%`, background: r.color, transition: "width 600ms ease-out" }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {Object.keys(snapBank).length > 0 && (
        <Card>
          <SectionTitle icon={Trophy} large>
            Leaderboard
          </SectionTitle>
          <p className="text-lg mb-3" style={{ color: "var(--muted)" }}>
            Everyone's winnings so far, after each saved race.
          </p>
          <div className="space-y-2">
            {snapBankList.map(([name, total], i) => {
              const me = name === spectatorName;
              return (
                <div
                  key={name}
                  className="flex items-center justify-between gap-2 text-xl px-3 rounded-xl"
                  style={{
                    background: me ? "var(--yellow)" : "var(--paper)",
                    color: "var(--ink)",
                    minHeight: 56,
                    border: "2px solid var(--ink)",
                  }}
                >
                  <span className="truncate font-semibold">
                    {i + 1}. {name}
                    {me ? " (you)" : ""}
                  </span>
                  <span
                    className="font-mono font-bold shrink-0"
                    style={{ color: total >= 0 ? "var(--green)" : "var(--red)" }}
                  >
                    {total >= 0 ? "+" : ""}
                    {total.toFixed(2)}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {!bettingOpen && snapRacers.length > 0 && (
        <Card>
          <SectionTitle icon={Coins} large>
            Odds
          </SectionTitle>
          <div className="flex items-center justify-between px-3 mb-1">
            <span className="font-mono text-lg" style={{ color: "var(--muted)" }}>
              Racer
            </span>
            <div className="flex gap-3">
              <span className="font-mono text-lg w-24 text-right" style={{ color: "var(--muted)" }}>
                Win
              </span>
              <span className="font-mono text-lg w-24 text-right" style={{ color: "var(--muted)" }}>
                Place
              </span>
            </div>
          </div>
          <div className="space-y-2">
            {snapRacers.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between text-xl px-3 rounded-xl"
                style={{ background: "var(--paper)", minHeight: 56 }}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-5 h-5 rounded-full shrink-0"
                    style={{ background: r.color, border: "2.5px solid var(--ink)" }}
                  />
                  <span className="truncate font-semibold">{r.name}</span>
                </span>
                <div className="flex gap-3 shrink-0">
                  <span className="font-mono text-xl font-bold w-24 text-right" style={{ color: "var(--red)" }}>
                    {snapOdds[r.id] ? `×${snapOdds[r.id].toFixed(2)}` : "—"}
                  </span>
                  <span className="font-mono text-xl w-24 text-right" style={{ color: "var(--muted)" }}>
                    {snapOdds[r.id] ? `×${placeOddsFor(snapOdds[r.id]).toFixed(2)}` : "—"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
