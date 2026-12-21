// The app's root component. Everything else lives in src/app/ (see CLAUDE.md, Layout).
import React, { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion, readJoinParam, useWakeLock } from "./src/app/lib/device.js";
import { betPayout, earlyPodium, parseStake } from "./src/app/lib/game.js";
import { DEFAULT_OWNED_SETS, PALETTE, RosterContext, normalizeOwnedSets, rosterFor, uid } from "./src/app/lib/racers.js";
import { LATE_BET_GRACE_MS, MAX_BET, SYNC_TROUBLE_MS, nameKey, spectatorBetProblem } from "./src/app/lib/spectator.js";
import { THEMES, themeVars } from "./src/app/lib/themes.js";
import { STANDARD_TRACK_LENGTH, emptyRacer } from "./src/app/lib/tracks.js";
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
import { useRace } from "./src/app/services/useRace.js";
import {
  KEYS,
  deleteRace,
  loadHouseRules,
  loadText,
  saveHistoryIndex,
  saveHouseRules,
  saveJSON,
  saveRace,
  saveSessionText,
  saveText,
  serializeSession,
} from "./src/app/services/storage.js";
import {
  betKey,
  betsPrefix,
  claimJoinCode,
  clearSharedUnder,
  deleteShared,
  endSharedSession,
  getShared,
  listShared,
  raceSnapshotKey,
  setShared,
} from "./src/app/services/sync.js";
import { ErrorBoundary } from "./src/app/ui/ErrorBoundary.jsx";
import { TAB_BAR_SPACE, TabBar } from "./src/app/ui/layout.jsx";

// Kept public from this file: tests/logic.test.mjs imports these from here.
export { RACER_SETS, DEFAULT_OWNED_SETS, RACERS, normalizeOwnedSets, racerPool, uid } from "./src/app/lib/racers.js";
export { placeOddsFor, betPayout, earlyPodium, parseStake } from "./src/app/lib/game.js";
export { betValue, nameKey, MAX_BET, spectatorBetProblem, LATE_BET_GRACE_MS } from "./src/app/lib/spectator.js";
export { suggestRacers } from "./src/app/ui/RacerPicker.jsx";
export { BACKUP_FORMAT, planRestore } from "./src/app/tabs/HistoryTab.jsx";
export { filterRaces, racerProfile, bettorProfile, racesWithoutBoard } from "./src/app/lib/history.js";
export { SCHEMA_VERSIONS, upgrade, loadRace, saveRace, loadSession, serializeSession, loadHouseRules, saveHouseRules, setAsideSession, KEYS } from "./src/app/services/storage.js";

// A crash anywhere shows a recovery screen instead of a blank page (#1).
export default function App() {
  return (
    <ErrorBoundary>
      <MagicalAthlete />
    </ErrorBoundary>
  );
}

function MagicalAthlete() {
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

  const [specBusy, setSpecBusy] = useState(false);
  const [specError, setSpecError] = useState("");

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
      const saved = await loadText(KEYS.theme, null); // null: default theme stands
      if (saved && THEMES[saved]) setThemeId(saved);
    })();
  }, []);

  const changeTheme = async (id) => {
    setThemeId(id);
    try {
      await saveText(KEYS.theme, id);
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
      const saved = await loadHouseRules(); // null: defaults stand
      if (saved) setHouseRules((prev) => ({ ...prev, ...saved }));
    })();
  }, []);

  const updateHouseRule = async (key, value) => {
    setHouseRules((prev) => {
      const next = { ...prev, [key]: value };
      saveHouseRules(next).catch(() => {});
      return next;
    });
  };

  const [bettors, setBettors] = useState([]);
  const [bets, setBets] = useState([]); // {id, bettorName, racerId, amount}
  const [savedThisRace, setSavedThisRace] = useState(false);
  const [savingResult, setSavingResult] = useState(false);
  const [saveError, setSaveError] = useState(null);
  // The last automatic save of this game on this phone failed.
  const [sessionSaveFailed, setSessionSaveFailed] = useState(false);
  // Bets placed on this phone on their way to shared storage, so spectators
  // can't see them yet: { [betId]: { token, raceId, bet, failed } }. Failed ones
  // are retried on each bet poll while that race's betting is open.
  const unsentHostBetsRef = useRef({});
  const [hostBetsUnsent, setHostBetsUnsent] = useState(false);
  // Ending a race early with racers level on a deciding space: the host picks
  // who takes the place. { place, position, ids, picks }
  const [podiumTie, setPodiumTie] = useState(null);
  const [goldPoints, setGoldPoints] = useState("");
  const [silverPoints, setSilverPoints] = useState("");
  // Bronze chips (star spaces on the Wild Wilds track): bonus points earned
  // mid-race, per player label. Entered at race end alongside gold/silver.
  const [bronzePoints, setBronzePoints] = useState({});

  // The race itself: positions, turns, Undo and track-space prompts.
  const {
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
  } = useRace({
    bronzeEnabled: houseRules.bronzeEnabled !== false,
    setBronzePoints,
    onRaceReopened: () => {
      setSavedThisRace(false);
      setSaveError(null);
    },
  });
  // The host's phone stays awake for the whole race.
  useWakeLock(mode === "host" && status === "racing");
  const trackLength = STANDARD_TRACK_LENGTH; // both boards are 30 spaces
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
  const pendingSessionRef = useRef(null); // snapshot waiting for its debounced write (or a retry)
  const appMountedRef = useRef(false);
  // A failed save is tried again every few seconds until it works or a newer
  // snapshot replaces it, and the host is told meanwhile: a refresh would lose
  // the race. While it waits it's "pending", so hiding the page retries it too.
  const writeSession = useCallback((text) => {
    pendingSessionRef.current = null;
    saveSessionText(text).then(
      () => setSessionSaveFailed(false),
      () => {
        if (!appMountedRef.current) return;
        setSessionSaveFailed(true);
        if (lastSnapshotRef.current !== text) return;
        pendingSessionRef.current = text;
        clearTimeout(sessionWriteTimerRef.current);
        sessionWriteTimerRef.current = setTimeout(() => writeSession(text), 5000);
      }
    );
  }, []);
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
    const serialized = serializeSession(snapshot);
    if (serialized === lastSnapshotRef.current) return;
    lastSnapshotRef.current = serialized;
    clearTimeout(sessionWriteTimerRef.current);
    pendingSessionRef.current = serialized;
    sessionWriteTimerRef.current = setTimeout(() => writeSession(serialized), 700);
  });

  // A phone can lock, switch apps or close the tab inside that 700ms. Save
  // the waiting snapshot straight away when the page is hidden, so the last
  // move or bet isn't lost (#6).
  useEffect(() => {
    appMountedRef.current = true;
    const flush = () => {
      const text = pendingSessionRef.current;
      if (text == null) return;
      clearTimeout(sessionWriteTimerRef.current);
      writeSession(text);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      appMountedRef.current = false;
      flush();
    };
  }, [writeSession]);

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
      await saveJSON(KEYS.bettorRoster, payload);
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
        await saveJSON(KEYS.roster, payload);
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

  const updateHostBetsUnsent = () =>
    setHostBetsUnsent(Object.values(unsentHostBetsRef.current).some((u) => u.failed));

  const forgetUnsentBet = (id) => {
    delete unsentHostBetsRef.current[id];
    updateHostBetsUnsent();
  };

  // Shares a bet placed on this phone. The race it belongs to is kept with it,
  // so a retry can never land in a later race.
  const sendHostBet = (entry) => {
    const { token, raceId: betRaceId, bet } = entry;
    entry.failed = false;
    unsentHostBetsRef.current[bet.id] = entry;
    setShared(betKey(token, betRaceId, bet.id), JSON.stringify(bet)).then(
      () => forgetUnsentBet(bet.id),
      () => {
        // Removed while it was being sent: nothing left to retry.
        if (unsentHostBetsRef.current[bet.id] !== entry) return;
        entry.failed = true;
        updateHostBetsUnsent();
      }
    );
  };

  // Shared storage takes bets only while that race's betting is open, so
  // retries stop once it starts (the bet still counts here), and bets from
  // another race or session are dropped.
  const retryHostBetsRef = useRef(null);
  retryHostBetsRef.current = () => {
    Object.values(unsentHostBetsRef.current).forEach((entry) => {
      if (entry.token !== sessionToken || entry.raceId !== raceId) forgetUnsentBet(entry.bet.id);
      else if (entry.failed && status === "setup") sendHostBet(entry);
    });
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
          forgetUnsentBet(b.id);
          deleteShared(betKey(sessionToken, raceId, b.id)).catch(() => {});
        });
      }
      if (betBettor === removed.name) setBetBettor("");
    }
  };

  const placeBet = () => {
    // Same limits as a spectator's bet: a real, positive number up to MAX_BET.
    const amt = parseStake(betAmount, MAX_BET);
    if (!betBettor || !betRacer || amt == null || !odds[betRacer]) return;
    const bet = { id: uid(), bettorName: betBettor, racerId: betRacer, amount: amt, betType };
    setBets([...bets, bet]);
    setBetAmount("");
    if (specEnabled && sessionToken) sendHostBet({ token: sessionToken, raceId, bet, failed: false });
  };

  const removeBet = (id) => {
    forgetUnsentBet(id);
    setBets(bets.filter((b) => b.id !== id));
    if (specEnabled && sessionToken) {
      deleteShared(betKey(sessionToken, raceId, id)).catch(() => {});
    }
  };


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


  // Ending a race early (see earlyPodium in lib/game.js for the rules).
  // Racers who crossed keep their places; open places go to whoever is
  // furthest along, never to racers still on Start, and a tie on a deciding
  // space is the host's call, not the roster order's. `picks` are the host's
  // answers so far.
  const endRaceNow = (picks = []) => {
    const { order: finalOrder, tie } = earlyPodium(validRacers, finishOrder, picks);
    if (tie) {
      setPodiumTie({ ...tie, picks });
      return;
    }
    setPodiumTie(null);
    setPendingEffect(null);
    setFinishOrder(finalOrder);
    // Mark the podium as finished so the Track tab shows 1st/2nd badges.
    setRacers((prev) =>
      prev.map((r) => (finalOrder.includes(r.id) ? { ...r, finished: true } : r))
    );
    setStatus("finished");
    setTab("betting");
  };

  // The tie question is about the board as it was: any move, Undo or change
  // of status while it's open makes it stale, so it closes.
  useEffect(() => {
    setPodiumTie(null);
  }, [racers, status]);

  // Call the race off: nobody places, no chips, bets aren't settled. Back to
  // setup with the same racers, race number and bets (betting reopens), as if
  // the race hadn't started.
  const cancelRace = () => {
    setPodiumTie(null);
    setPendingEffect(null);
    setRacers((prev) => prev.map((r) => ({ ...r, position: 0, finished: false, place: null, tripped: false })));
    setFinishOrder([]);
    setTurnLog([]);
    setMoveHistory([]);
    setActiveRacerId(null);
    setTurnHasMoved(false);
    setBronzePoints({});
    setStatus("setup");
    setTab("setup");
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
    if (specEnabled && sessionToken) clearSharedUnder(betsPrefix(sessionToken, raceId));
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
    if (specEnabled && sessionToken) clearSharedUnder(betsPrefix(sessionToken, raceId));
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
    setShared(raceSnapshotKey(token), json)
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
      retryHostBetsRef.current();
      try {
        const listRes = await listShared(betsPrefix(sessionToken, raceId));
        if (listRes && !listRes.stale) syncOkAtRef.current = Date.now();
        const keys = (listRes && listRes.keys) || [];
        const newKeys = keys.filter((k) => !knownBetKeysRef.current.has(k));
        if (newKeys.length === 0) return;
        const fetched = [];
        const names = { ...spectatorNamesRef.current };
        let namesChanged = false;
        // Keys dealt with this round. A bet that couldn't be fetched (patchy
        // signal) stays unknown and is tried again on the next check, instead
        // of being skipped for good while the spectator's phone says "placed"
        // (#4). A bet that's gone or unreadable is done with.
        const handled = [];
        for (const k of newKeys) {
          let res;
          try {
            res = await getShared(k);
          } catch (e) {
            continue; // couldn't reach it — retry next tick
          }
          // "Not there" while offline may just mean not downloaded yet: retry.
          if (!res && (listRes.stale || navigator.onLine === false)) continue;
          handled.push(k);
          let bet = null;
          try {
            if (res) bet = JSON.parse(res.value);
          } catch (e) {
            // a damaged record — nothing to count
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
            deleteShared(k).catch(() => {});
            continue;
          }
          if (bet.bettorId && !names[nameKey(bet.bettorName)]) {
            names[nameKey(bet.bettorName)] = bet.bettorId;
            namesChanged = true;
          }
          fetched.push(bet);
        }
        handled.forEach((k) => knownBetKeysRef.current.add(k));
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
      board: trackName,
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
      await saveRace(record);
      const combined = [record.id, ...historyIndex];
      const idx = combined.slice(0, 100);
      const droppedIds = combined.slice(100); // fell off the cap — clean up their storage
      await saveHistoryIndex(idx);
      setHistoryIndex(idx);
      setSavedThisRace(true);
      droppedIds.forEach((droppedId) => {
        deleteRace(droppedId).catch(() => {});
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

            {sessionSaveFailed && (
              <div
                role="alert"
                className="mb-3 px-3 py-2 rounded-lg text-sm font-semibold"
                style={{ background: "var(--red)", color: "var(--paper2)", border: "2px solid var(--ink)" }}
              >
                This phone couldn't save the game just now. Don't refresh or close the app until this goes —
                it'll keep trying.
              </div>
            )}

            {specEnabled && hostBetsUnsent && status === "setup" && !syncTrouble && (
              <div
                role="status"
                className="mb-3 px-3 py-2 rounded-lg text-sm font-semibold"
                style={{ background: "var(--yellow)", color: "var(--ink)", border: "2px solid var(--ink)" }}
              >
                A bet placed on this phone hasn't reached spectators yet. It counts here, and it'll keep trying.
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
                endRaceNow={() => endRaceNow()}
                cancelRace={cancelRace}
                podiumTie={podiumTie}
                pickPodium={(id) => podiumTie && endRaceNow([...podiumTie.picks, id])}
                clearPodiumTie={() => setPodiumTie(null)}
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
