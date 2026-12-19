// The app's root component. Everything else lives in src/app/ (see CLAUDE.md, Layout).
import React, { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion, readJoinParam, useWakeLock } from "./src/app/lib/device.js";
import { betPayout } from "./src/app/lib/game.js";
import { DEFAULT_OWNED_SETS, PALETTE, RosterContext, normalizeOwnedSets, rosterFor, uid } from "./src/app/lib/racers.js";
import { LATE_BET_GRACE_MS, SYNC_TROUBLE_MS, nameKey, spectatorBetProblem } from "./src/app/lib/spectator.js";
import { THEMES, themeVars } from "./src/app/lib/themes.js";
import { STANDARD_TRACK_LENGTH, emptyRacer, spaceEffectFor } from "./src/app/lib/tracks.js";
import { GameCompleteScreen } from "./src/app/screens/GameComplete.jsx";
import { IntroTour, LandingHero, ModeChooser } from "./src/app/screens/Landing.jsx";
import { SpectatorView } from "./src/app/screens/SpectatorView.jsx";
import { BettingTab } from "./src/app/tabs/BettingTab.jsx";
import { DiceTab } from "./src/app/tabs/DiceTab.jsx";
import { DraftAssistant } from "./src/app/tabs/DraftAssistant.jsx";
import { HistoryTab } from "./src/app/tabs/HistoryTab.jsx";
import { SetupTab } from "./src/app/tabs/SetupTab.jsx";
import { SpaceEffectPrompt, TrackTab } from "./src/app/tabs/TrackTab.jsx";
import { ArriveOnce, ChromeButton, Header, HelpPanel, SettingsPanel, useOnboarding } from "./src/app/ui/chrome.jsx";
import { useStorage } from "./src/app/ui/common.jsx";
import { TAB_BAR_SPACE, TabBar } from "./src/app/ui/layout.jsx";

// Kept public from this file: tests/logic.test.mjs imports these from here.
export { RACER_SETS, DEFAULT_OWNED_SETS, RACERS, normalizeOwnedSets, racerPool } from "./src/app/lib/racers.js";
export { placeOddsFor, betPayout } from "./src/app/lib/game.js";
export { betValue, nameKey, MAX_BET, spectatorBetProblem, LATE_BET_GRACE_MS } from "./src/app/lib/spectator.js";
export { suggestRacers } from "./src/app/ui/RacerPicker.jsx";
export { BACKUP_FORMAT, planRestore } from "./src/app/tabs/HistoryTab.jsx";

export default function App() {
  const { ready, roster, bettorRoster, historyIndex, setHistoryIndex, savedSession } = useStorage();
  const { seen: onboardingSeen, dismiss: dismissOnboarding, loaded: onboardingLoaded } = useOnboarding();
  const [showHelp, setShowHelp] = useState(false);

  // null (chooser) | "host" | "spectator". A shared ?join=1234 link starts in
  // spectator mode; a saved host session still takes over once it hydrates.
  const [mode, setMode] = useState(() => (readJoinParam() ? "spectator" : null));
  const [joinPin, setJoinPin] = useState(readJoinParam); // code from the landing field or a shared link
  const [leaving, setLeaving] = useState(false); // landing cards easing out before a role screen
  const leaveTimer = useRef(null);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);

  // A saved host game, if any, summarised for the landing screen's
  // "Continue your game" ticket.
  const resumeInfo =
    savedSession && savedSession.mode === "host"
      ? {
          race: savedSession.gameSession
            ? `Race ${Math.min(savedSession.gameSession.raceNumber, savedSession.gameSession.totalRaces)} of ${savedSession.gameSession.totalRaces}`
            : null,
          status: savedSession.showChampion
            ? "Game complete"
            : savedSession.status === "racing"
            ? "Race in progress"
            : savedSession.status === "finished"
            ? "Race finished"
            : "Setting up",
        }
      : null;

  // Soft hand-off: the landing cards ease up and fade, then the role screen
  // swaps in and its sections rise in one by one (ArriveOnce). No full-screen
  // cover, so nothing flashes. Reduced motion: swap immediately.
  const transitionTo = (swap) => {
    if (prefersReducedMotion()) {
      swap();
      return;
    }
    setLeaving(true);
    clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => {
      swap();
      setLeaving(false);
      window.scrollTo(0, 0);
    }, 300);
  };
  const [showDraft, setShowDraft] = useState(false);
  // After a draft: each player's remaining un-raced racers, keyed by player label.
  const [draftedTeams, setDraftedTeams] = useState(null);
  // Player labels who drafted a team — used to enforce "each racer can only
  // be used once," even after a player's bench is empty.
  const [draftPlayers, setDraftPlayers] = useState([]);
  // Racers each drafted player has already raced, as { [player]: [{ name, race }] }.
  // Drives the "Who's holding what" card; the roster itself forgets a racer
  // the moment its race ends, so this is the only record of spent racers.
  const [usedRacers, setUsedRacers] = useState({});
  // Which draft variant is active — determines the between-races turn-order
  // rule: standard/3-player-double use board position, 2-player uses points.
  const [draftVariantId, setDraftVariantId] = useState(null);
  // A 4-race game, started only by a standard-variant draft (the 2-player and
  // 3-player-double variants use a different racers-per-race structure that
  // isn't confirmed race-by-race, so they don't get session tracking).
  const [gameSession, setGameSession] = useState(null); // { id, raceNumber, totalRaces } | null
  const [showChampion, setShowChampion] = useState(false);
  // Suggested next turn order: worst board position from the last race goes
  // first. Captured at race-end, since positions get wiped on reset.
  const [lastRaceOrder, setLastRaceOrder] = useState(null);
  // 2-player variant only: each player's points earned in the last race,
  // ascending (lower goes first per the rulebook). Ties need a roll-off.
  const [lastRacePoints, setLastRacePoints] = useState(null);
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

  const [tab, setTab] = useState("setup");
  const [themeId, setThemeId] = useState("poster");
  const theme = THEMES[themeId] || THEMES.poster;
  // The safe-area padding around the app (notch, home bar) and iOS overscroll
  // show the page behind it — keep that the theme colour too.
  useEffect(() => {
    try {
      document.documentElement.style.background = theme.bg;
      document.body.style.background = theme.bg;
      // Phone status bar / address bar colour (hosted web app).
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", theme.bg);
    } catch (e) {
      // no document (tests) — fine
    }
  }, [theme.bg]);

  // --- spectator-betting session (host side) ---
  const [specEnabled, setSpecEnabled] = useState(false);
  const [sessionPin, setSessionPin] = useState(null);
  const [sessionToken, setSessionToken] = useState(null);
  const [raceId, setRaceId] = useState(() => uid());
  const knownBetKeysRef = useRef(new Set());
  // Is the host still reaching shared storage? A read counts only if it's
  // fresh (not from a cache); a race update counts once it's confirmed saved.
  // If neither has happened for a while, spectators are seeing an old race
  // and the host is told.
  // When betting closed for this race (the race started), for LATE_BET_GRACE_MS.
  const bettingClosedAtRef = useRef(null);
  const betsRef = useRef([]);
  const oddsRef = useRef({});
  const syncOkAtRef = useRef(Date.now());
  const syncWriteSinceRef = useRef(null); // when the oldest unconfirmed race update was sent
  const resendSnapshotRef = useRef(null); // the latest race update, if it didn't get through
  const [syncTrouble, setSyncTrouble] = useState(false);

  // Deletes every shared key under a prefix — best effort, fire-and-forget.
  // Used to sweep spectator bet records and stale snapshots that would
  // otherwise sit in shared storage forever with nothing left to read them.
  const clearSharedUnder = useCallback(async (prefix) => {
    try {
      const listRes = await window.storage.list(prefix, true);
      const keys = (listRes && listRes.keys) || [];
      await Promise.all(keys.map((k) => window.storage.delete(k, true).catch(() => {})));
    } catch (e) {
      // best effort
    }
  }, []);

  // Spectators find a game by its 4-digit code: each game has its own shared
  // record `join:<code>` pointing at its session token, so two hosts (two
  // tables, or last week's game) never fight over one code.
  const [specBusy, setSpecBusy] = useState(false);
  const [specError, setSpecError] = useState("");

  // Sweep a finished session's shared data. Bets go first and the snapshot
  // last: in the web app, the rules let the host delete spectators' bets
  // only while the host still owns that session's snapshot.
  const endSharedSession = useCallback(
    async (token, pin) => {
      if (pin) {
        await window.storage
          .set(`join:${pin}`, JSON.stringify({ pin, token, active: false }), true)
          .catch(() => {});
      }
      if (!token) return;
      await clearSharedUnder(`bet:${token}:`);
      await window.storage.delete(`race:${token}`, true).catch(() => {});
    },
    [clearSharedUnder]
  );

  // Picks a code nobody else is using right now and claims it. Returns the
  // code, or null if shared storage can't be reached.
  const claimJoinCode = async (token) => {
    for (let i = 0; i < 6; i++) {
      const pin = String(Math.floor(1000 + Math.random() * 9000));
      try {
        const existing = await window.storage.get(`join:${pin}`, true);
        if (existing) {
          const s = JSON.parse(existing.value);
          if (s.active && s.token !== token) continue; // someone else's live game
        }
        await window.storage.set(`join:${pin}`, JSON.stringify({ pin, token, active: true }), true);
        return pin;
      } catch (e) {
        // taken a moment ago, or no connection — try another code
      }
    }
    return null;
  };

  const enableSpectatorBetting = async () => {
    if (specBusy) return;
    setSpecError("");
    setSpecBusy(true);
    // Starting a fresh session — sweep the previous one's leftovers (its code,
    // snapshot and any bets) rather than abandoning them.
    if (sessionToken) endSharedSession(sessionToken, sessionPin);
    const token = uid();
    const pin = await claimJoinCode(token);
    setSpecBusy(false);
    if (!pin) {
      setSpecError("Couldn't start spectator betting — check this phone's internet connection and try again.");
      return;
    }
    setSessionToken(token);
    setSessionPin(pin);
    setSpecEnabled(true);
  };

  const disableSpectatorBetting = async () => {
    setSpecEnabled(false);
    setSpecError("");
    // Nothing will read this session again — mark the code free and clear
    // its bets and snapshot.
    endSharedSession(sessionToken, sessionPin);
  };

  useEffect(() => {
    (async () => {
      try {
        const saved = await window.storage.get("theme-preference", false);
        if (saved && THEMES[saved.value]) setThemeId(saved.value);
      } catch (e) {
        // best effort — default theme stands
      }
    })();
  }, []);

  const changeTheme = async (id) => {
    setThemeId(id);
    try {
      await window.storage.set("theme-preference", id, false);
    } catch (e) {
      // best effort
    }
  };

  // House rules: table-level toggles for groups that don't play every part
  // of the official ruleset. Persisted like the theme, one device's choice.
  const [houseRules, setHouseRules] = useState({ bettingEnabled: true, bronzeEnabled: true, ownedSets: DEFAULT_OWNED_SETS });
  const ownedSetsKey = normalizeOwnedSets(houseRules.ownedSets).join(",");
  const racerRoster = React.useMemo(() => rosterFor(ownedSetsKey.split(",")), [ownedSetsKey]);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const saved = await window.storage.get("house-rules", false);
        if (saved) {
          const parsed = JSON.parse(saved.value);
          setHouseRules((prev) => ({ ...prev, ...parsed }));
        }
      } catch (e) {
        // best effort — defaults stand
      }
    })();
  }, []);

  const updateHouseRule = async (key, value) => {
    setHouseRules((prev) => {
      const next = { ...prev, [key]: value };
      window.storage.set("house-rules", JSON.stringify(next), false).catch(() => {});
      return next;
    });
  };

  const [status, setStatus] = useState("setup"); // setup | racing | finished
  // The host's phone stays awake for the whole race.
  useWakeLock(mode === "host" && status === "racing");
  const trackLength = STANDARD_TRACK_LENGTH; // both boards are 30 spaces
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
  const [bettors, setBettors] = useState([]);
  const [bets, setBets] = useState([]); // {id, bettorName, racerId, amount}
  const [finishOrder, setFinishOrder] = useState([]); // racer ids in finish order
  const [turnLog, setTurnLog] = useState([]);
  const [moveHistory, setMoveHistory] = useState([]); // undo stack for moves in the current race
  const [savedThisRace, setSavedThisRace] = useState(false);
  const [savingResult, setSavingResult] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [goldPoints, setGoldPoints] = useState("");
  const [silverPoints, setSilverPoints] = useState("");
  // Bronze chips (star spaces on the Wild Wilds track): bonus points earned
  // mid-race, per player label. Entered at race end alongside gold/silver.
  const [bronzePoints, setBronzePoints] = useState({});
  // Running spectator bankrolls: each bettor's cumulative net across races,
  // applied once per race when the result is saved.
  const [bankrolls, setBankrolls] = useState({});
  // Which spectator phone has which name, for the whole game: the first phone
  // to bet as "Mary" keeps it, so two Marys can't share one bankroll.
  // { [nameKey]: spectator phone id }. Names typed on the host phone aren't in it.
  const [spectatorNames, setSpectatorNames] = useState({});
  const spectatorNamesRef = useRef(spectatorNames);
  spectatorNamesRef.current = spectatorNames;
  const [odds, setOdds] = useState({}); // racerId -> fixed decimal odds, set by the "bookie"
  betsRef.current = bets;
  oddsRef.current = odds;
  // Betting closes when the race leaves setup.
  if (status === "setup") bettingClosedAtRef.current = null;
  else if (bettingClosedAtRef.current == null) bettingClosedAtRef.current = Date.now();

  // bet form
  const [betBettor, setBetBettor] = useState("");
  const [betRacer, setBetRacer] = useState("");
  const [betAmount, setBetAmount] = useState("");
  const [betType, setBetType] = useState("win"); // "win" | "place"
  const [newBettorName, setNewBettorName] = useState("");

  // Whether we've finished the initial load/restore. The write-back effect
  // stays silent until then, so a fresh page can never clobber a saved
  // session with initial empty state.
  const hydratedRef = useRef(false);

  // Restore a saved in-progress session (refresh recovery). Takes precedence
  // over the plain roster auto-load below — the snapshot knows about retired
  // drafted racers, the race counter, benches, scores, and bankrolls, while
  // the roster key alone could resurrect already-used racers.
  useEffect(() => {
    if (!ready) return;
    const s = savedSession;
    if (s && s.mode === "host") {
      try {
        if (Array.isArray(s.racers) && s.racers.length) setRacers(s.racers);
        if (Array.isArray(s.bettors)) setBettors(s.bettors);
        if (Array.isArray(s.bets)) setBets(s.bets);
        if (Array.isArray(s.finishOrder)) setFinishOrder(s.finishOrder);
        if (Array.isArray(s.turnLog)) setTurnLog(s.turnLog);
        if (Array.isArray(s.moveHistory)) setMoveHistory(s.moveHistory);
        if (s.odds && typeof s.odds === "object") setOdds(s.odds);
        if (typeof s.status === "string") setStatus(s.status);
        // Old saves with a custom length fall back to Mild Mile.
        setTrackName(s.trackName === "wild" ? "wild" : "mild");
        if (typeof s.savedThisRace === "boolean") setSavedThisRace(s.savedThisRace);
        if (typeof s.goldPoints === "string") setGoldPoints(s.goldPoints);
        if (typeof s.silverPoints === "string") setSilverPoints(s.silverPoints);
        if (s.bronzePoints && typeof s.bronzePoints === "object") setBronzePoints(s.bronzePoints);
        if (s.bankrolls && typeof s.bankrolls === "object") setBankrolls(s.bankrolls);
        if (s.gameSession) setGameSession(s.gameSession);
        if (typeof s.showChampion === "boolean") setShowChampion(s.showChampion);
        if (Array.isArray(s.draftedTeams)) setDraftedTeams(s.draftedTeams);
        else if (s.draftedTeams === null) setDraftedTeams(null);
        if (Array.isArray(s.draftPlayers)) setDraftPlayers(s.draftPlayers);
        if (s.usedRacers && typeof s.usedRacers === "object") setUsedRacers(s.usedRacers);
        if (s.draftVariantId != null) setDraftVariantId(s.draftVariantId);
        if (Array.isArray(s.lastRaceOrder)) setLastRaceOrder(s.lastRaceOrder);
        if (Array.isArray(s.lastRacePoints)) setLastRacePoints(s.lastRacePoints);
        if (typeof s.raceId === "string") setRaceId(s.raceId);
        if (typeof s.activeRacerId === "string" || s.activeRacerId === null) {
          setActiveRacerId(s.activeRacerId);
        }
        if (typeof s.turnHasMoved === "boolean") setTurnHasMoved(s.turnHasMoved);
        if (typeof s.specEnabled === "boolean") setSpecEnabled(s.specEnabled);
        if (typeof s.sessionToken === "string" || s.sessionToken === null) {
          setSessionToken(s.sessionToken);
        }
        if (typeof s.sessionPin === "string" || s.sessionPin === null) {
          setSessionPin(s.sessionPin);
        }
        if (s.spectatorNames && typeof s.spectatorNames === "object") setSpectatorNames(s.spectatorNames);
        // Deliberately NOT switching to host mode here. The saved game is loaded
        // into state, but the landing screen waits for a tap and offers
        // "Continue your game" — jumping straight in made the first screen
        // flash and vanish without the player choosing anything.
      } catch (e) {
        // corrupt snapshot — fall through to fresh state
      }
    }
    hydratedRef.current = true;
  }, [ready]); // eslint-disable-line

  // Write the session snapshot whenever game-critical state changes (host
  // mode only). Skips redundant writes via a serialized-string comparison,
  // and debounces the actual network call so rapid changes (typing into the
  // points fields, a burst of moves) coalesce into one write instead of
  // hammering the storage API on every keystroke — which can eat into its
  // rate limit and cause *other* concurrent writes (like Save result) to
  // fail silently.
  const lastSnapshotRef = useRef("");
  const sessionWriteTimerRef = useRef(null);
  useEffect(() => {
    if (!hydratedRef.current || mode !== "host") return;
    const snapshot = {
      mode: "host",
      status,
      trackLength,
      trackName,
      racers,
      bettors,
      bets,
      finishOrder,
      turnLog,
      moveHistory,
      odds,
      savedThisRace,
      goldPoints,
      silverPoints,
      bronzePoints,
      bankrolls,
      gameSession,
      showChampion,
      draftedTeams,
      draftPlayers,
      usedRacers,
      draftVariantId,
      lastRaceOrder,
      lastRacePoints,
      raceId,
      activeRacerId,
      turnHasMoved,
      specEnabled,
      sessionToken,
      sessionPin,
      spectatorNames,
    };
    const serialized = JSON.stringify(snapshot);
    if (serialized === lastSnapshotRef.current) return;
    lastSnapshotRef.current = serialized;
    clearTimeout(sessionWriteTimerRef.current);
    sessionWriteTimerRef.current = setTimeout(() => {
      window.storage.set("app-session", serialized, false).catch(() => {});
    }, 700);
  });

  // load saved roster once on ready — only when no session snapshot is
  // being restored (the snapshot's racers are authoritative).
  useEffect(() => {
    if (savedSession && savedSession.mode === "host") return;
    if (ready && roster && roster.length >= 2) {
      setRacers(
        roster.map((r, i) => ({
          id: uid(),
          name: r.name,
          player: r.player || "",
          notes: r.notes || "",
          color: r.color || PALETTE[i % PALETTE.length],
          position: 0,
          finished: false,
          place: null,
        }))
      );
    }
  }, [ready]); // eslint-disable-line

  // load saved spectators once on ready — snapshot takes precedence
  useEffect(() => {
    if (savedSession && savedSession.mode === "host") return;
    if (ready && bettorRoster && bettorRoster.length > 0) {
      setBettors(bettorRoster.map((name) => ({ id: uid(), name })));
    }
  }, [ready]); // eslint-disable-line

  const persistBettors = useCallback(async (list) => {
    try {
      const payload = list.map((b) => b.name).filter((n) => n.trim());
      await window.storage.set("bettor-roster", JSON.stringify(payload), false);
    } catch (e) {
      // best effort
    }
  }, []);

  const persistRoster = useCallback(
    async (list) => {
      try {
        const payload = list
          .filter((r) => r.name.trim())
          .map((r) => ({ name: r.name, player: r.player, notes: r.notes, color: r.color }));
        await window.storage.set("roster", JSON.stringify(payload), false);
      } catch (e) {
        // best effort
      }
    },
    []
  );

  const addRacer = () => {
    const fresh = emptyRacer(racers.length);
    const free = PALETTE.find((c) => !racers.some((r) => r.color === c));
    if (free) fresh.color = free;
    setRacers([...racers, fresh]);
  };

  // Receives the finished draft: teams = [{ player, racers: [name, ...] }].
  // Each player fields their first drafted racer now; the rest are held for
  // the game's later races (fielded one-per-race via "next race" prompts).
  const applyDraft = (teams, variantId, raceCount) => {
    const fielded = teams
      .filter((t) => t.racers.length > 0)
      .map((t, i) => ({
        id: uid(),
        name: t.racers[0],
        player: t.player,
        notes: "",
        color: PALETTE[i % PALETTE.length],
        position: 0,
        finished: false,
        place: null,
      }));
    if (fielded.length >= 2) {
      setRacers(fielded);
      persistRoster(fielded);
    }
    const remaining = teams
      .map((t) => ({ player: t.player, racers: t.racers.slice(1) }))
      .filter((t) => t.racers.length > 0);
    setDraftedTeams(remaining.length ? remaining : null);
    setDraftPlayers(teams.map((t) => t.player));
    setUsedRacers({});
    setDraftVariantId(variantId);
    setGameSession(
      variantId === "standard" ? { id: uid(), raceNumber: 1, totalRaces: raceCount || 4 } : null
    );
    setShowChampion(false);
    setLastRaceOrder(null);
    setLastRacePoints(null);
    setShowDraft(false);
    setTab("setup");
  };

  const updateRacer = (id, patch) => {
    const next = racers.map((r) => (r.id === id ? { ...r, ...patch } : r));
    setRacers(next);
    persistRoster(next);
  };

  const removeRacer = (id) => {
    const next = racers.filter((r) => r.id !== id);
    setRacers(next);
    persistRoster(next);
    setBets(bets.filter((b) => b.racerId !== id));
    setOdds((prev) => {
      if (!(id in prev)) return prev;
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    if (betRacer === id) setBetRacer("");
  };

  const addBettor = () => {
    const name = newBettorName.trim();
    if (!name) return;
    const next = [...bettors, { id: uid(), name }];
    setBettors(next);
    persistBettors(next);
    setNewBettorName("");
  };

  const removeBettor = (id) => {
    const removed = bettors.find((b) => b.id === id);
    const next = bettors.filter((b) => b.id !== id);
    setBettors(next);
    persistBettors(next);
    if (removed) {
      // Drop their bets (and shared copies) so they don't linger in the pool.
      const theirBets = bets.filter((b) => b.bettorName === removed.name);
      setBets(bets.filter((b) => b.bettorName !== removed.name));
      if (specEnabled && sessionToken) {
        theirBets.forEach((b) => {
          window.storage.delete(`bet:${sessionToken}:${raceId}:${b.id}`, true).catch(() => {});
        });
      }
      if (betBettor === removed.name) setBetBettor("");
    }
  };

  const placeBet = () => {
    const amt = parseFloat(betAmount);
    if (!betBettor || !betRacer || !amt || amt <= 0 || !odds[betRacer]) return;
    const bet = { id: uid(), bettorName: betBettor, racerId: betRacer, amount: amt, betType };
    setBets([...bets, bet]);
    setBetAmount("");
    if (specEnabled && sessionToken) {
      window.storage
        .set(`bet:${sessionToken}:${raceId}:${bet.id}`, JSON.stringify(bet), true)
        .catch(() => {});
    }
  };

  const removeBet = (id) => {
    setBets(bets.filter((b) => b.id !== id));
    if (specEnabled && sessionToken) {
      window.storage.delete(`bet:${sessionToken}:${raceId}:${id}`, true).catch(() => {});
    }
  };

  const validRacers = racers.filter((r) => r.name.trim());

  // Odds lock once money is down — or while spectators can bet from their own
  // devices, since one of their bets may be in flight between polls.
  const oddsLocked = bets.length > 0 || (specEnabled && Object.keys(odds).length > 0);

  const rollOdds = () => {
    if (oddsLocked) return;
    const map = {};
    validRacers.forEach((r) => {
      // Skewed random spread (1.5x–9x) so every racer gets a plausible but
      // unpredictable line — a new "bookie" every race.
      map[r.id] = Math.round((1.5 + Math.random() * Math.random() * 7.5) * 20) / 20;
    });
    setOdds(map);
  };


  const startRace = () => {
    if (validRacers.length < 2) return;
    setRacers(racers.map((r) => ({ ...r, position: 0, finished: false, place: null, tripped: false })));
    setPendingEffect(null);
    setFinishOrder([]);
    setTurnLog([]);
    setMoveHistory([]);
    setStatus("racing");
    setTab("track");
    setSavedThisRace(false);
    setSaveError(null);
    setGoldPoints("");
    setSilverPoints("");
    setBronzePoints({});

    // Seed whose turn it is. Prefer the already-computed turn-order winner
    // from the race that just ended (points-based for 2-player, position-
    // based otherwise); fall back to the first racer for race 1, where
    // there's no prior race to base it on.
    let starter = validRacers[0]?.id ?? null;
    if (lastRacePoints && lastRacePoints.length > 0) {
      const match = validRacers.find((r) => r.player === lastRacePoints[0].player);
      if (match) starter = match.id;
    } else if (lastRaceOrder && lastRaceOrder.length > 0) {
      const match = validRacers.find((r) => r.name === lastRaceOrder[0].name);
      if (match) starter = match.id;
    }
    setActiveRacerId(starter);
    setTurnHasMoved(false);
  };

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
      if (racesJustEnded) {
        setTimeout(() => setStatus("finished"), 0);
      }
    }

    // Stopping on a different space with an effect (Wild Wilds) raises a
    // prompt. Moving 0 isn't moving, and the finish line has no effect. Star
    // prompts are skipped when the table has turned bronze chips off.
    if (!willFinish && newPos !== prevPosition) {
      const landed = spaceEffectFor(trackName, newPos);
      if (landed && !(landed.type === "star" && houseRules.bronzeEnabled === false)) {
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
      setSavedThisRace(false);
      setSaveError(null);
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

  const endRaceNow = () => {
    setPendingEffect(null);
    // Racers who genuinely crossed keep their places; any remaining podium
    // slot is filled by whoever is furthest along, so ending a race early
    // still awards 2nd place (and its silver chip).
    const crossed = finishOrder.filter((id) => validRacers.some((r) => r.id === id));
    const rest = [...validRacers]
      .filter((r) => !crossed.includes(r.id))
      .sort((a, b) => b.position - a.position)
      .map((r) => r.id);
    const finalOrder = [...crossed, ...rest].slice(0, 2);
    setFinishOrder(finalOrder);
    // Mark the podium as finished so the Track tab shows 1st/2nd badges.
    setRacers((prev) =>
      prev.map((r) => (finalOrder.includes(r.id) ? { ...r, finished: true } : r))
    );
    setStatus("finished");
    setTab("betting");
  };

  // Suggested next turn order: worst board position from the race that just
  // ended goes first (per the rulebook). Must run before positions reset.
  const captureLastRaceOrder = () => {
    if (validRacers.length === 0) {
      setLastRaceOrder(null);
      return;
    }
    const ordered = [...validRacers]
      .sort((a, b) => a.position - b.position)
      .map((r) => ({ name: r.name, player: r.player || "" }));
    setLastRaceOrder(ordered);
  };

  // 2-player variant only: "the player who received the lower number of
  // points in the last race goes first." Points come from this race's gold/
  // silver placements — a player can earn both if their two racers took
  // 1st AND 2nd. Must run before goldPoints/silverPoints are cleared.
  const captureLastRacePoints = () => {
    if (draftVariantId !== "two_player" || draftPlayers.length !== 2) {
      setLastRacePoints(null);
      return;
    }
    const gold = parseFloat(goldPoints) || 0;
    const silver = parseFloat(silverPoints) || 0;
    const totals = {};
    draftPlayers.forEach((p) => {
      totals[p] = 0;
    });
    if (winner?.player) totals[winner.player] = (totals[winner.player] || 0) + gold;
    if (runnerUp?.player) totals[runnerUp.player] = (totals[runnerUp.player] || 0) + silver;
    // Bronze chips are also points received in the race.
    Object.entries(bronzePoints).forEach(([p, v]) => {
      const pts = parseFloat(v) || 0;
      if (pts > 0 && p in totals) totals[p] += pts;
    });
    const list = draftPlayers
      .map((p) => ({ player: p, points: totals[p] || 0 }))
      .sort((a, b) => a.points - b.points);
    setLastRacePoints(list);
  };

  // Advance the active session's race counter; once past the last race,
  // hand off to the champion screen instead of another race setup.
  const advanceSession = () => {
    if (!gameSession) return;
    const nextNum = gameSession.raceNumber + 1;
    setGameSession((s) => (s ? { ...s, raceNumber: nextNum } : s));
    if (nextNum > gameSession.totalRaces) {
      setShowChampion(true);
      return;
    }
    // Rulebook: the board is flipped after each race (Mild, Wild, Mild, Wild).
    const next = trackName === "wild" ? "mild" : "wild";
    setTrackName(next);
    updateHouseRule("bronzeEnabled", next === "wild");
  };

  // Before a race is retired, note which drafted racers each player just used
  // (so the holdings card can show them as spent). Idempotent per race+racer.
  const recordUsedRacers = () => {
    if (!gameSession || draftPlayers.length === 0) return;
    const raceNo = gameSession.raceNumber;
    setUsedRacers((prev) => {
      const next = { ...prev };
      racers.forEach((r) => {
        if (!r.name.trim() || !draftPlayers.includes(r.player)) return;
        const list = next[r.player] ? [...next[r.player]] : [];
        if (!list.some((u) => u.race === raceNo && u.name === r.name)) {
          list.push({ name: r.name, race: raceNo });
        }
        next[r.player] = list;
      });
      return next;
    });
  };

  const resetRace = () => {
    recordUsedRacers();
    captureLastRaceOrder();
    captureLastRacePoints();
    advanceSession();
    setRacers((prev) =>
      prev.map((r) => ({
        ...r,
        position: 0,
        finished: false,
        place: null,
        // A drafted racer can only be used once — retire the one that just
        // raced so the host has to field a different one from the bench.
        name: draftPlayers.includes(r.player) ? "" : r.name,
      }))
    );
    setFinishOrder([]);
    setTurnLog([]);
    setMoveHistory([]);
    setBets([]);
    setOdds({});
    setStatus("setup");
    setSavedThisRace(false);
    setSaveError(null);
    setGoldPoints("");
    setSilverPoints("");
    setBronzePoints({});
    // Nothing will poll the just-finished race's bets again — sweep them
    // before the raceId moves on, so they don't sit in shared storage forever.
    if (specEnabled && sessionToken) clearSharedUnder(`bet:${sessionToken}:${raceId}:`);
    setRaceId(uid());
    knownBetKeysRef.current = new Set();
  };

  const newRaceKeepPeople = () => {
    recordUsedRacers();
    captureLastRaceOrder();
    captureLastRacePoints();
    advanceSession();
    setRacers((prev) =>
      prev.map((r) => ({
        ...r,
        position: 0,
        finished: false,
        place: null,
        name: draftPlayers.includes(r.player) ? "" : r.name,
      }))
    );
    setFinishOrder([]);
    setTurnLog([]);
    setMoveHistory([]);
    setBets([]);
    setOdds({});
    setStatus("setup");
    setSavedThisRace(false);
    setSaveError(null);
    setGoldPoints("");
    setSilverPoints("");
    setBronzePoints({});
    // Nothing will poll the just-finished race's bets again — sweep them
    // before the raceId moves on, so they don't sit in shared storage forever.
    if (specEnabled && sessionToken) clearSharedUnder(`bet:${sessionToken}:${raceId}:`);
    setRaceId(uid());
    knownBetKeysRef.current = new Set();
    setTab("setup");
  };

  // Field a benched drafted racer for the given player, replacing whatever
  // racer they currently have on the roster and returning the old one to the
  // bench. Keeps "one racer per race" intact across the game's races.
  const fieldDraftedRacer = (playerLabel, racerName) => {
    const existing = racers.find((r) => r.player === playerLabel);
    const replaced = existing ? existing.name : null;

    let next;
    if (existing) {
      next = racers.map((r) =>
        r.player === playerLabel
          ? { ...r, name: racerName, position: 0, finished: false, place: null }
          : r
      );
    } else {
      next = [
        ...racers,
        {
          id: uid(),
          name: racerName,
          player: playerLabel,
          notes: "",
          color: PALETTE[racers.length % PALETTE.length],
          position: 0,
          finished: false,
          place: null,
        },
      ];
    }
    setRacers(next);
    persistRoster(next);

    setDraftedTeams((prev) => {
      if (!prev) return prev;
      return prev
        .map((t) => {
          if (t.player !== playerLabel) return t;
          const bench = t.racers.filter((n) => n !== racerName);
          if (replaced) bench.push(replaced); // returned racer goes back to the bench
          return { ...t, racers: bench };
        })
        .filter((t) => t.racers.length > 0);
    });
  };

  // Champion screen exits
  const startNewGame = () => {
    setShowChampion(false);
    setGameSession(null);
    setDraftedTeams(null);
    setDraftPlayers([]);
    setUsedRacers({});
    setDraftVariantId(null);
    setLastRaceOrder(null);
    setLastRacePoints(null);
    setBronzePoints({});
    setBankrolls({});
    setSpectatorNames({});
    setRacers([emptyRacer(0), emptyRacer(1)]);
    setTab("setup");
  };

  const keepRacingCasually = () => {
    setShowChampion(false);
    setGameSession(null);
    setDraftPlayers([]); // casual play drops the "one racer per race" enforcement
    setUsedRacers({});
    setDraftVariantId(null);
    setLastRacePoints(null);
    setTab("setup");
  };

  const winnerId = finishOrder[0];
  const winner = validRacers.find((r) => r.id === winnerId);
  const runnerUpId = finishOrder[1];
  const runnerUp = validRacers.find((r) => r.id === runnerUpId);

  const totalPool = bets.reduce((s, b) => s + b.amount, 0);

  const winnerOdds = winnerId ? odds[winnerId] || 0 : 0;

  const results =
    status === "finished" && winnerId
      ? [...new Set(bets.map((b) => b.bettorName))].map((name) => {
          const theirBets = bets.filter((b) => b.bettorName === name);
          const staked = theirBets.reduce((s, b) => s + b.amount, 0);
          const won = theirBets.reduce((s, b) => s + betPayout(b, odds, winnerId, runnerUpId), 0);
          return { name, staked, payout: won, net: won - staked };
        })
      : [];

  // Sends the race snapshot. If it doesn't get through, it's sent again on the
  // next bet check (every 4s), so spectators catch up once the signal's back
  // even if nothing else changes.
  const snapshotSeqRef = useRef(0);
  const sendSnapshot = (token, json) => {
    const seq = ++snapshotSeqRef.current;
    if (syncWriteSinceRef.current == null) syncWriteSinceRef.current = Date.now();
    resendSnapshotRef.current = null;
    window.storage
      .set(`race:${token}`, json, true)
      .then(() => {
        if (seq !== snapshotSeqRef.current) return; // a newer one is on its way
        syncWriteSinceRef.current = null;
        syncOkAtRef.current = Date.now();
      })
      .catch(() => {
        // Only the latest is worth sending again.
        if (seq === snapshotSeqRef.current) resendSnapshotRef.current = { token, json };
      });
  };

  // Broadcast a read-only race snapshot for spectators, whenever their
  // betting session is on and anything relevant changes.
  useEffect(() => {
    if (!specEnabled || !sessionToken) return;
    const snapshot = {
      raceId,
      status,
      trackLength,
      trackName,
      racers: validRacers.map((r) => ({
        id: r.id,
        name: r.name,
        color: r.color,
        position: r.position,
        finished: r.finished,
        tripped: !!r.tripped,
        player: r.player,
      })),
      odds,
      finishOrder,
      bankrolls,
      takenNames: spectatorNames,
      winnerName: winner ? winner.name : null,
      runnerUpName: runnerUp ? runnerUp.name : null,
      updatedAt: Date.now(),
    };
    sendSnapshot(sessionToken, JSON.stringify(snapshot));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specEnabled, sessionToken, raceId, status, trackLength, trackName, racers, odds, finishOrder, bankrolls, spectatorNames]);

  // Poll for bets spectators placed on their own devices and merge them in.
  useEffect(() => {
    if (!specEnabled || !sessionToken) return;
    let cancelled = false;
    const checkSync = () => {
      const now = Date.now();
      const since = syncWriteSinceRef.current;
      setSyncTrouble(now - syncOkAtRef.current > SYNC_TROUBLE_MS || (since != null && now - since > SYNC_TROUBLE_MS));
    };
    const poll = async () => {
      const resend = resendSnapshotRef.current;
      if (resend && resend.token === sessionToken) sendSnapshot(resend.token, resend.json);
      try {
        const listRes = await window.storage.list(`bet:${sessionToken}:${raceId}:`, true);
        if (listRes && !listRes.stale) syncOkAtRef.current = Date.now();
        const keys = (listRes && listRes.keys) || [];
        const newKeys = keys.filter((k) => !knownBetKeysRef.current.has(k));
        if (newKeys.length === 0) return;
        const fetched = [];
        const names = { ...spectatorNamesRef.current };
        let namesChanged = false;
        for (const k of newKeys) {
          let bet;
          try {
            const res = await window.storage.get(k, true);
            if (res) bet = JSON.parse(res.value);
          } catch (e) {
            // skip a bad record
          }
          if (!bet) continue;
          // Already in this race's pool (the host reloaded): keep it.
          if (betsRef.current.some((b) => b.id === bet.id)) {
            fetched.push(bet);
            continue;
          }
          const closedAt = bettingClosedAtRef.current;
          const open = closedAt == null || Date.now() - closedAt <= LATE_BET_GRACE_MS;
          const reason = spectatorBetProblem(bet, names, { open, odds: oddsRef.current });
          if (reason) {
            // Turned down: removed from shared storage, and the spectator's
            // phone notices it's gone and says why.
            window.storage.delete(k, true).catch(() => {});
            continue;
          }
          if (bet.bettorId && !names[nameKey(bet.bettorName)]) {
            names[nameKey(bet.bettorName)] = bet.bettorId;
            namesChanged = true;
          }
          fetched.push(bet);
        }
        newKeys.forEach((k) => knownBetKeysRef.current.add(k));
        if (namesChanged && !cancelled) {
          spectatorNamesRef.current = names;
          setSpectatorNames(names);
        }
        if (cancelled || fetched.length === 0) return;
        setBets((prev) => {
          const existingIds = new Set(prev.map((b) => b.id));
          const additions = fetched.filter((b) => !existingIds.has(b.id));
          return additions.length ? [...prev, ...additions] : prev;
        });
      } catch (e) {
        // best effort — try again next tick
      } finally {
        if (!cancelled) checkSync();
      }
    };
    syncOkAtRef.current = Date.now();
    poll();
    const interval = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
      setSyncTrouble(false);
    };
  }, [specEnabled, sessionToken, raceId]);

  const saveToHistory = async () => {
    if (!winner || savedThisRace || savingResult) return;
    setSaveError(null);
    setSavingResult(true);
    const placements = [
      winner && { name: winner.name, player: winner.player || "", place: 1, points: parseFloat(goldPoints) || 0 },
      runnerUp && { name: runnerUp.name, player: runnerUp.player || "", place: 2, points: parseFloat(silverPoints) || 0 },
    ].filter(Boolean);
    // Bronze chips picked up on star spaces — extra points, any player.
    const bonuses = Object.entries(bronzePoints)
      .map(([player, v]) => ({ player, points: parseFloat(v) || 0 }))
      .filter((b) => b.player && b.points > 0);
    const record = {
      id: uid(),
      date: new Date().toISOString(),
      trackLength,
      sessionId: gameSession?.id ?? null,
      racers: validRacers.map((r) => ({ name: r.name, player: r.player || "", color: r.color })),
      finishOrder: finishOrder
        .map((id) => validRacers.find((r) => r.id === id)?.name)
        .filter(Boolean),
      winner: winner.name,
      placements,
      bonuses,
      totalPool,
      results: results.map((r) => ({
        name: r.name,
        staked: r.staked,
        payout: Math.round(r.payout * 100) / 100,
        net: Math.round(r.net * 100) / 100,
      })),
    };
    try {
      await window.storage.set(`race:${record.id}`, JSON.stringify(record), false);
      const combined = [record.id, ...historyIndex];
      const idx = combined.slice(0, 100);
      const droppedIds = combined.slice(100); // fell off the cap — clean up their storage
      await window.storage.set("history-index", JSON.stringify(idx), false);
      setHistoryIndex(idx);
      setSavedThisRace(true);
      droppedIds.forEach((droppedId) => {
        window.storage.delete(`race:${droppedId}`, false).catch(() => {});
      });
      // Apply each bettor's net to their running bankroll — once per race,
      // guarded by the savedThisRace check at the top.
      if (results.length > 0) {
        setBankrolls((prev) => {
          const next = { ...prev };
          results.forEach((r) => {
            next[r.name] = Math.round(((next[r.name] || 0) + r.net) * 100) / 100;
          });
          return next;
        });
      }
    } catch (e) {
      setSaveError("Couldn't save — check your connection and try again.");
    } finally {
      setSavingResult(false);
    }
  };

  // Host screens get the fixed bottom tab bar.
  const hasTabBar = mode === "host" && !showChampion;

  return (
    <RosterContext.Provider value={racerRoster}>
    <div
      className="min-h-screen"
      style={{ ...themeVars(theme), background: "var(--bg)", fontFamily: "'Nunito', sans-serif" }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Luckiest+Guy&family=Nunito:wght@400;600;700;800&family=IBM+Plex+Mono:wght@500;600&display=swap');
        .font-display { font-family: 'Luckiest Guy', cursive; font-weight: 400; letter-spacing: 0.02em; }
        .font-mono { font-family: 'IBM Plex Mono', monospace; }
        .comic-title {
          -webkit-text-stroke: 2.5px #1A1408;
          paint-order: stroke fill;
          text-shadow: 4px 4px 0px #1A1408;
        }
        input[type=range] { accent-color: var(--yellow); }
        /* Touch targets: every tappable control is at least 48x48px. Applied
           globally so new buttons and inputs can't regress it. Controls that
           are visually smaller than 48px (switches, colour swatches) keep
           their look by drawing it on an inner element; the button itself is
           the 48px hit area. */
        button, [role="button"] { min-height: 48px; min-width: 48px; }
        input:not([type="checkbox"]):not([type="radio"]), select, textarea { min-height: 48px; }
        /* iOS zooms the whole page when a text field under 16px is focused.
           Fields default to 16px here; never put text-sm / text-xs on an
           input, select or textarea (a class beats this rule). */
        input, select, textarea { font-size: 16px; }
        /* Keep content clear of the notch / status bar when the page runs
           edge to edge (viewport-fit=cover). */
        :root { padding-top: env(safe-area-inset-top, 0px); }
        /* Sticky action buttons sit just above the bottom tab bar. --ma-tabbar
           is the bar's height (0 when there's no bar). */
        .ma-above-tabbar { bottom: calc(var(--ma-tabbar, 0px) + 12px); }
        .ma-on-tabbar { bottom: var(--ma-tabbar, 0px); }
        @keyframes trophyGlow {
          0%, 100% { filter: drop-shadow(0 0 2px var(--yellow)) brightness(1); transform: scale(1); }
          50% { filter: drop-shadow(0 0 14px var(--yellow)) brightness(1.15); transform: scale(1.08); }
        }
        .trophy-glow { animation: trophyGlow 1.8s ease-in-out infinite; }
        @keyframes nextTurnPulse {
          0%, 100% { box-shadow: 5px 5px 0px var(--ink), 0 0 0px var(--yellow); transform: scale(1); }
          50% { box-shadow: 5px 5px 0px var(--ink), 0 0 16px 2px var(--yellow); transform: scale(1.015); }
        }
        .next-turn-ready { animation: nextTurnPulse 1.4s ease-in-out infinite; }
        @keyframes winnerPop {
          0% { opacity: 0; transform: scale(0.85) translateY(6px); }
          100% { opacity: 1; transform: scale(1) translateY(0); }
        }
        .winner-pop { animation: winnerPop 0.4s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
        @keyframes confettiFall {
          0% { transform: translateY(-10px) rotate(0deg); opacity: 1; }
          100% { transform: translateY(140px) rotate(360deg); opacity: 0; }
        }
        .confetti-piece { animation: confettiFall 1.6s ease-in forwards; }
        @keyframes diceTumble {
          0%   { transform: rotate(0deg) scale(1); }
          25%  { transform: rotate(-18deg) scale(1.12); }
          50%  { transform: rotate(14deg) scale(0.95); }
          75%  { transform: rotate(-8deg) scale(1.06); }
          100% { transform: rotate(0deg) scale(1); }
        }
        .dice-tumble { animation: diceTumble 0.5s ease-in-out; }

        /* Draft roll-off: a hard cup-shake while faces flicker, then a
           squash-and-bounce landing when the real result is revealed. */
        @keyframes diceShake {
          0%   { transform: translate(0, 0) rotate(0deg) scale(1); }
          8%   { transform: translate(-6px, -10px) rotate(-22deg) scale(1.12); }
          18%  { transform: translate(7px, 2px) rotate(20deg) scale(1.04); }
          30%  { transform: translate(-5px, -8px) rotate(-16deg) scale(1.08); }
          42%  { transform: translate(5px, 1px) rotate(12deg) scale(1.02); }
          55%  { transform: translate(-3px, -5px) rotate(-9deg) scale(1.04); }
          68%  { transform: translate(2px, 0) rotate(6deg) scale(1); }
          80%  { transform: translate(-1px, -2px) rotate(-3deg) scale(1.01); }
          90%  { transform: translate(0, 0) rotate(1deg) scale(1); }
          100% { transform: translate(0, 0) rotate(0deg) scale(1); }
        }
        /* One shake that decays to a dead stop (ends a little before the face
           is revealed), so the reveal never cuts in mid-shake. */
        .dice-shake { animation: diceShake 1s ease-in-out both; }
        @keyframes diceLand {
          0%   { transform: scale(1) rotate(0deg); }
          35%  { transform: scale(1.14) rotate(-3deg); }
          65%  { transform: scale(0.97) rotate(1deg); }
          100% { transform: scale(1) rotate(0deg); }
        }
        .dice-land { animation: diceLand 0.4s cubic-bezier(0.2, 0.8, 0.3, 1) both; }

        /* Landing screen */
        @keyframes lpTitleDrop {
          0%   { opacity: 0; transform: translateY(-28px) rotate(-7deg) scale(0.88); }
          60%  { opacity: 1; transform: translateY(4px) rotate(-1deg) scale(1.03); }
          100% { opacity: 1; transform: translateY(0) rotate(-2deg) scale(1); }
        }
        .lp-title { animation: lpTitleDrop 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
        @keyframes lpRise {
          0%   { opacity: 0; transform: translateY(22px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        /* "backwards", not "both": a held end-state transform would override every
           hover/press transform on these elements (animations beat normal rules). */
        .lp-rise { animation: lpRise 0.55s cubic-bezier(0.2, 0.8, 0.2, 1) backwards; }
        /* Idle glow on the Host ticket. Uses filter (not box-shadow) so the
           hover/press shadow changes below stay free to animate. */
        @keyframes lpTicketGlow {
          0%, 100% { filter: drop-shadow(0 0 0 rgba(244, 185, 59, 0)); }
          50% { filter: drop-shadow(0 0 12px rgba(244, 185, 59, 0.85)); }
        }
        /* Same element also uses .lp-rise, so both animations are listed here —
           a second "animation:" rule would otherwise replace the rise-in. */
        .lp-host-ticket {
          animation: lpRise 0.55s cubic-bezier(0.2, 0.8, 0.2, 1) backwards,
                     lpTicketGlow 2.6s ease-in-out 1.4s infinite;
        }
        @keyframes lpStamp {
          0%   { opacity: 0; transform: translate(-50%, -50%) scale(2.4) rotate(-20deg); }
          55%  { opacity: 1; transform: translate(-50%, -50%) scale(0.9) rotate(-9deg); }
          100% { opacity: 1; transform: translate(-50%, -50%) scale(1) rotate(-11deg); }
        }
        .lp-stamp { animation: lpStamp 0.2s cubic-bezier(0.2, 0.9, 0.3, 1) both; }
        /* Ticket tear: the stub is its own piece of card. It swings down on
           its right-hand corner, so the perforation opens into a wedge from the
           left notch: a partial tear, still hanging on. Both pieces get their
           own offset shadow while apart. */
        @keyframes lpTear {
          0%   { transform: none; }
          70%  { transform: translateY(3px) rotate(-3.4deg); }
          100% { transform: translateY(2px) rotate(-3deg); }
        }
        .lp-tearing { box-shadow: none !important; transition: none !important; }
        .lp-tearing .lp-piece { box-shadow: 5px 5px 0px var(--ink); }
        .lp-stub-tear { transform-origin: 100% 0; animation: lpTear 0.34s cubic-bezier(0.3, 0.8, 0.3, 1) forwards; }
        @keyframes lpLeave {
          to { opacity: 0; transform: translateY(-10px) scale(0.98); }
        }
        .lp-leave { animation: lpLeave 0.3s cubic-bezier(0.4, 0, 1, 1) forwards; pointer-events: none; }
        @keyframes lpShake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-7px); }
          40% { transform: translateX(6px); }
          60% { transform: translateX(-4px); }
          80% { transform: translateX(2px); }
        }
        .lp-shake { animation: lpShake 0.35s ease-in-out; }
        @keyframes lpSquash {
          0%   { transform: scale(1); }
          40%  { transform: scale(0.965, 0.94) translateY(3px); }
          100% { transform: scale(1); }
        }
        .lp-squash { animation: lpSquash 0.3s ease-out; }
        /* Arrival after picking a role: direct children rise in one by one.
           "backwards" fill so nothing keeps a lingering transform afterwards. */
        @keyframes lpArrive {
          0%   { opacity: 0; transform: translateY(16px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        .lp-arrive > * { animation: lpArrive 0.45s cubic-bezier(0.2, 0.8, 0.2, 1) backwards; }
        .lp-arrive > *:nth-child(2) { animation-delay: 0.07s; }
        .lp-arrive > *:nth-child(3) { animation-delay: 0.14s; }
        .lp-arrive > *:nth-child(4) { animation-delay: 0.21s; }
        .lp-arrive > *:nth-child(n+5) { animation-delay: 0.28s; }
        @keyframes lpSettle {
          0%   { opacity: 0.5; transform: scale(1.22) rotate(-2deg); }
          100% { opacity: 1; transform: scale(1) rotate(-2deg); }
        }
        .lp-settle { animation: lpSettle 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) backwards; }
        /* Idle sparkle on the wordmark: four small stars around the title
           twinkle one at a time. Each star is invisible for most of its cycle
           and the cycles are offset, so the logo is mostly still. */
        @keyframes maSparkle {
          0%, 68%, 100% { opacity: 0; transform: scale(0) rotate(0deg); }
          78%           { opacity: 1; transform: scale(1.15) rotate(40deg); }
          90%           { opacity: 0.9; transform: scale(0.7) rotate(80deg); }
        }
        .ma-sparkle { position: absolute; pointer-events: none; opacity: 0; animation: maSparkle 5s ease-in-out infinite; }
        /* Letter bounce on the wordmark: each letter hops a few pixels in turn,
           left to right, then the title rests before the next pass. */
        @keyframes maLetter {
          0%, 40%, 100% { transform: translateY(0); }
          12%           { transform: translateY(-5px); }
          24%           { transform: translateY(1px); }
          32%           { transform: translateY(-1px); }
        }
        .ma-letter { display: inline-block; animation: maLetter 3.6s ease-in-out infinite; }
        /* Finish-line wipe, once on a first visit: a checkered flag carries the
           reveal edge across the title, then swooshes off to the right. The
           flag's left edge and the clip edge move together (both are percent
           of the title's width plus the flag's width), so no measuring is
           needed. */
        @keyframes maReveal {
          from { clip-path: inset(-20px calc(100% + 2.9em) -20px -12px); }
          to   { clip-path: inset(-20px -12px -20px -12px); }
        }
        .ma-reveal { animation: maReveal 1.1s cubic-bezier(0.45, 0, 0.35, 1) 0.35s both; }
        @keyframes maSweep {
          0%     { left: -2.9em; opacity: 1; transform: skewX(-8deg) scaleX(1); filter: blur(0); animation-timing-function: cubic-bezier(0.45, 0, 0.35, 1); }
          75.86% { left: 100%; opacity: 1; transform: skewX(-8deg) scaleX(1); filter: blur(0); animation-timing-function: cubic-bezier(0.55, 0, 1, 0.6); }
          100%   { left: calc(100% + 5.4em); opacity: 0; transform: skewX(-8deg) scaleX(1.7); filter: blur(3px); }
        }
        .ma-flag {
          position: absolute; box-sizing: border-box; z-index: 2; pointer-events: none; opacity: 0;
          top: 50%; height: 1.25em; margin-top: -0.625em; left: -2.9em; width: 2.9em;
          border: 3px solid #1A1408; box-shadow: 3px 3px 0 #1A1408;
          background: repeating-conic-gradient(#1A1408 0% 25%, #FFFCF5 0% 50%) 0 0 / 0.4167em 0.4167em;
          background-origin: border-box; transform: skewX(-8deg); transform-origin: 0 50%;
          animation: maSweep 1.45s linear 0.35s forwards;
        }
        .lp-press { transition: transform 0.12s ease, box-shadow 0.12s ease; }
        .lp-press:active { transform: translate(3px, 3px) scale(0.99); box-shadow: 2px 2px 0px var(--ink) !important; }
        /* ---- Interactive landing cards ----
           Every device: pressing squashes the card and sends a ripple from the
           touch/click point. Mouse (hover + fine pointer) only: the card lifts,
           tilts toward the cursor, a shine sweeps across and the emoji wiggles.
           Touch devices never get the hover rules, so nothing "sticks" after a tap. */
        .lp-ticket, .lp-slip { box-shadow: 5px 5px 0px var(--ink); -webkit-tap-highlight-color: transparent; }
        .lp-ticket {
          cursor: pointer;
          transform: perspective(800px) rotateX(var(--tx, 0deg)) rotateY(var(--ty, 0deg))
                     translateY(var(--lift, 0px)) scale(var(--sc, 1));
          transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.18s ease;
        }
        .lp-slip { transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.18s ease; }
        .lp-ticket:active, .lp-ticket[data-pressed] { --sc: 0.97; --lift: 3px; box-shadow: 2px 2px 0px var(--ink); transition-duration: 0.07s; }
        .lp-cta { transition: transform 0.18s ease, box-shadow 0.18s ease; }
        .lp-chev { transition: transform 0.18s ease; }
        .lp-shine {
          position: absolute; top: 0; bottom: 0; left: -45%; width: 35%; opacity: 0; pointer-events: none;
          background: linear-gradient(100deg, transparent, rgba(255, 255, 255, 0.6), transparent);
          transform: skewX(-18deg);
        }
        @keyframes lpShine {
          0%   { left: -45%; opacity: 0; }
          15%  { opacity: 1; }
          100% { left: 125%; opacity: 0; }
        }
        @keyframes lpWiggle {
          0%, 100% { transform: rotate(0deg) scale(1); }
          25% { transform: rotate(-14deg) scale(1.12); }
          50% { transform: rotate(10deg) scale(1.06); }
          75% { transform: rotate(-6deg) scale(1.03); }
        }
        @keyframes lpRipple {
          0%   { transform: translate(-50%, -50%) scale(0); opacity: 0.4; }
          100% { transform: translate(-50%, -50%) scale(1); opacity: 0; }
        }
        .lp-ripple {
          position: absolute; border-radius: 50%; background: var(--ink); pointer-events: none;
          animation: lpRipple 0.55s ease-out forwards;
        }
        .lp-code-input { transition: border-color 0.15s ease, box-shadow 0.15s ease; }
        .lp-code-input:focus { outline: none; border-color: var(--purple) !important; box-shadow: 0 0 0 4px rgba(143, 114, 196, 0.35); }
        .lp-ticket:focus-visible, .lp-slip button:focus-visible { outline: 4px solid var(--yellow); outline-offset: 4px; }
        @media (hover: none) {
          .lp-ticket:active .lp-shine, .lp-ticket[data-pressed] .lp-shine { animation: lpShine 0.5s ease-out; }
        }
        @media (hover: hover) and (pointer: fine) {
          .lp-ticket:hover { --lift: -5px; box-shadow: 9px 11px 0px var(--ink); }
          .lp-ticket:hover:active, .lp-ticket:hover[data-pressed] { --lift: 2px; --sc: 0.97; box-shadow: 2px 2px 0px var(--ink); }
          .lp-ticket:hover .lp-shine { animation: lpShine 0.75s ease-out; }
          .lp-ticket:hover .lp-emoji, .lp-slip:hover .lp-emoji { animation: lpWiggle 0.6s ease-in-out; }
          .lp-ticket:hover .lp-cta { transform: translateX(4px); box-shadow: 5px 5px 0px var(--ink) !important; }
          .lp-slip:hover { transform: translateY(-3px); box-shadow: 8px 9px 0px var(--ink); }
          .lp-code-input:hover { border-color: var(--purple) !important; }
          .lp-press:hover { filter: brightness(1.08); }
          .lp-press:hover .lp-chev { transform: translateX(3px); }
        }
        @keyframes rankPop {
          0%   { opacity: 0; transform: scale(0.4); }
          60%  { opacity: 1; transform: scale(1.3); }
          100% { opacity: 1; transform: scale(1); }
        }
        .rank-pop { animation: rankPop 0.3s ease-out both; }
        @media (prefers-reduced-motion: reduce) {
          /* Reduce Motion (macOS / Windows / iOS / Android accessibility setting):
             everything changes instantly instead of animating. This catch-all
             also beats inline transition styles and covers anything added
             later; the rules below it tidy up the cases that need more than
             "instant" (a looping pulse that is also a cue, decorations). JS-driven
             motion checks prefersReducedMotion() separately. */
          *, *::before, *::after {
            animation-duration: 0.01ms !important;
            animation-delay: 0s !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
            transition-delay: 0s !important;
            scroll-behavior: auto !important;
          }
          .trophy-glow, .winner-pop, .dice-tumble { animation: none !important; }
          .confetti-piece { display: none; }
          /* The Next turn pulse tells the host the move is done, so keep that
             cue as a steady glow rather than losing it. */
          .next-turn-ready { animation: none !important; box-shadow: 5px 5px 0px var(--ink), 0 0 16px 2px var(--yellow) !important; }
          .rank-pop, .lp-stamp, .lp-squash, .lp-stub-tear, .lp-leave, .lp-shake, .lp-settle, .lp-arrive > * { animation: none !important; }
          .dice-shake, .dice-land { animation: none !important; }
          .lp-title, .lp-rise, .lp-host-ticket { animation: none !important; }
          .ma-letter, .ma-reveal { animation: none !important; }
          .ma-flag { display: none; }
          .ma-sparkle { display: none; }
          .lp-press { transition: none; }
          /* Motion off: keep colour/shadow feedback, drop movement and effects. */
          .lp-ticket, .lp-ticket:hover, .lp-ticket:active, .lp-ticket[data-pressed], .lp-slip:hover { transform: none !important; }
          .lp-emoji, .lp-shine { animation: none !important; }
          .lp-ripple, .lp-shine { display: none; }
        }
      `}</style>

      <div
        className="max-w-3xl mx-auto px-4"
        style={{
          "--ma-tabbar": hasTabBar ? TAB_BAR_SPACE : "0px",
          paddingBottom: hasTabBar ? `calc(${TAB_BAR_SPACE} + 24px)` : 96,
        }}
      >
        {/* Slim top bar: settings + help in the upper right. Lives above the hero
            (not below it) so the start options sit higher on phones, and the
            panels open directly under the buttons that opened them. */}
        <div className="flex items-center justify-end pt-2">
          <ChromeButton onClick={() => setShowSettings((v) => !v)} label="Settings">
            ⚙
          </ChromeButton>
          <ChromeButton onClick={() => setShowHelp((v) => !v)} label="How this app works">
            ?
          </ChromeButton>
        </div>
        {showSettings && (
          <SettingsPanel
            houseRules={houseRules}
            ownedSets={racerRoster.owned}
            updateHouseRule={updateHouseRule}
            themeId={themeId}
            changeTheme={changeTheme}
            onClose={() => setShowSettings(false)}
          />
        )}
        {showHelp && <HelpPanel onClose={() => setShowHelp(false)} />}

        {mode === null ? (
          <LandingHero
            ready={ready && onboardingLoaded}
            skipFlag={!!resumeInfo || historyIndex.length > 0}
          />
        ) : <Header status={mode === "host" ? status : null} />}

        {mode === null && onboardingLoaded && ready && !onboardingSeen["intro-tour"] && !savedSession && historyIndex.length === 0 && (
          <IntroTour onDone={() => dismissOnboarding("intro-tour")} />
        )}

        {mode === null && !(ready && onboardingLoaded) && (
          <p className="text-center font-mono text-xs lp-rise" style={{ color: "var(--onBg)", animationDelay: "0.4s" }}>
            Warming up the track…
          </p>
        )}

        {mode === null && ready && onboardingLoaded && (
          <ModeChooser
            historyIndex={historyIndex}
            resume={resumeInfo}
            leaving={leaving}
            onHost={() => transitionTo(() => setMode("host"))}
            onJoin={(pin) =>
              transitionTo(() => {
                setJoinPin(pin || "");
                setMode("spectator");
              })
            }
          />
        )}

        {/* key={mode}: re-runs the staggered arrival each time a role is entered */}
        {mode !== null && (
        <ArriveOnce key={mode}>
        {mode === "spectator" && (
          <SpectatorView
            initialPin={joinPin}
            onLeave={() => {
              setJoinPin("");
              setMode(null);
            }}
          />
        )}

        {mode === "host" && showChampion && gameSession && (
          <GameCompleteScreen
            historyIndex={historyIndex}
            sessionId={gameSession.id}
            onNewGame={startNewGame}
            onKeepRacing={keepRacingCasually}
          />
        )}

        {mode === "host" && !showChampion && (
          <>
            <TabBar tab={tab} setTab={setTab} status={status} />

            {specEnabled && syncTrouble && (
              <div
                role="status"
                className="mb-3 px-3 py-2 rounded-lg text-sm font-semibold"
                style={{ background: "var(--yellow)", color: "var(--ink)", border: "2px solid var(--ink)" }}
              >
                Spectators can't see updates right now. Check this phone's internet — they'll catch up by
                themselves once it's back.
              </div>
            )}

            {status === "racing" && pendingEffect && racers.some((r) => r.id === pendingEffect.racerId) && (
              <SpaceEffectPrompt
                key={pendingEffect.id}
                racer={racers.find((r) => r.id === pendingEffect.racerId)}
                pos={pendingEffect.pos}
                effect={pendingEffect.effect}
                trackLength={trackLength}
                onConfirm={confirmEffect}
                onDismiss={dismissEffect}
              />
            )}

            {tab === "setup" && showDraft && (
              <DraftAssistant
                onApply={applyDraft}
                onCancel={() => setShowDraft(false)}
                onboardingSeen={onboardingSeen}
                dismissOnboarding={dismissOnboarding}
                usedRacers={usedRacers}
              />
            )}

            {tab === "setup" && !showDraft && (
              <SetupTab
                racers={racers}
                addRacer={addRacer}
                updateRacer={updateRacer}
                removeRacer={removeRacer}
                trackLength={trackLength}
                trackName={trackName}
                setTrackName={setTrackName}
                updateHouseRule={updateHouseRule}
                status={status}
                startRace={startRace}
                validCount={validRacers.length}
                onStartDraft={() => setShowDraft(true)}
                draftedTeams={draftedTeams}
                fieldDraftedRacer={fieldDraftedRacer}
                gameSession={gameSession}
                draftVariantId={draftVariantId}
                lastRaceOrder={lastRaceOrder}
                lastRacePoints={lastRacePoints}
                draftPlayers={draftPlayers}
                usedRacers={usedRacers}
                onboardingSeen={onboardingSeen}
                dismissOnboarding={dismissOnboarding}
              />
            )}

            {tab === "betting" && (
              <BettingTab
                status={status}
                bettors={bettors}
                newBettorName={newBettorName}
                setNewBettorName={setNewBettorName}
                addBettor={addBettor}
                removeBettor={removeBettor}
                racers={validRacers}
                betBettor={betBettor}
                setBetBettor={setBetBettor}
                betRacer={betRacer}
                setBetRacer={setBetRacer}
                betAmount={betAmount}
                setBetAmount={setBetAmount}
                betType={betType}
                setBetType={setBetType}
                placeBet={placeBet}
                bets={bets}
                removeBet={removeBet}
                totalPool={totalPool}
                winner={winner}
                runnerUp={runnerUp}
                results={results}
                winnerOdds={winnerOdds}
                odds={odds}
                rollOdds={rollOdds}
                oddsLocked={oddsLocked}
                saveToHistory={saveToHistory}
                savedThisRace={savedThisRace}
                savingResult={savingResult}
                saveError={saveError}
                newRaceKeepPeople={newRaceKeepPeople}
                goldPoints={goldPoints}
                setGoldPoints={setGoldPoints}
                silverPoints={silverPoints}
                setSilverPoints={setSilverPoints}
                specEnabled={specEnabled}
                sessionPin={sessionPin}
                enableSpectatorBetting={enableSpectatorBetting}
                disableSpectatorBetting={disableSpectatorBetting}
                specBusy={specBusy}
                specError={specError}
                gameSession={gameSession}
                bronzePoints={bronzePoints}
                setBronzePoints={setBronzePoints}
                bankrolls={bankrolls}
                turnLog={turnLog}
                trackLength={trackLength}
                onboardingSeen={onboardingSeen}
                dismissOnboarding={dismissOnboarding}
                houseRules={houseRules}
              />
            )}

            {tab === "track" && (
              <TrackTab
                racers={racers.filter((r) => r.name.trim())}
                trackLength={trackLength}
                status={status}
                moveRacer={moveRacer}
                setPositionDirect={setPositionDirect}
                turnLog={turnLog}
                endRaceNow={endRaceNow}
                finishOrder={finishOrder}
                resetRace={resetRace}
                savedThisRace={savedThisRace}
                moveHistory={moveHistory}
                undoLastMove={undoLastMove}
                gameSession={gameSession}
                activeRacerId={activeRacerId}
                setActiveRacer={setActiveTurn}
                advanceTurn={nextTurn}
                turnHasMoved={turnHasMoved}
                onboardingSeen={onboardingSeen}
                dismissOnboarding={dismissOnboarding}
              />
            )}

            {tab === "dice" && <DiceTab />}

            {tab === "history" && (
              <HistoryTab
                historyIndex={historyIndex}
                setHistoryIndex={setHistoryIndex}
                activeSessionId={gameSession?.id ?? null}
              />
            )}
          </>
        )}
        </ArriveOnce>
        )}
      </div>
    </div>
    </RosterContext.Provider>
  );
}
