import React, { useEffect, useRef, useState } from "react";
import { ChevronRight, Play, Sparkles, Trophy } from "lucide-react";
import { buzz, prefersReducedMotion } from "../lib/device.js";
import { loadSpectatorSession } from "../lib/spectator.js";
import { BounceText, LogoSparkles } from "../ui/chrome.jsx";
import { pressHandlers, tiltHandlers, useRipples } from "../ui/common.jsx";

// First thing anyone sees. Replaces <Header> while no role is picked yet.
// A first-time visitor gets the finish-line flag wipe on the title once per
// page load; anyone with a saved game or race history, and anyone who prefers
// reduced motion, sees the title straight away. Tapping the title replays it.
let maFlagPlayed = false;

export function LandingHero({ ready = true, skipFlag = false }) {
  // "wait" keeps the title hidden until we know whether to play the wipe, so
  // returning players never see it flash and then disappear.
  const [phase, setPhase] = useState("wait");
  // Tapping the title replays the wipe (changing the key restarts every
  // animation inside it), so it can be shown again on demand.
  const [replayN, setReplayN] = useState(0);
  const replay = () => {
    if (prefersReducedMotion()) return;
    maFlagPlayed = true;
    setPhase("play");
    setReplayN((n) => n + 1);
  };
  useEffect(() => {
    if (phase !== "wait") return undefined;
    const decide = () => {
      if (skipFlag || maFlagPlayed || prefersReducedMotion()) {
        setPhase("skip");
      } else {
        maFlagPlayed = true;
        setPhase("play");
      }
    };
    if (ready) {
      decide();
      return undefined;
    }
    const t = setTimeout(decide, 900);
    return () => clearTimeout(t);
  }, [ready, skipFlag, phase]);
  const play = phase === "play";
  const base = play ? 1.6 : 0;
  // The flag ends parked off to the right of the title (invisible). Left in
  // the page, it made the page wider than the phone, and Chrome on Android
  // zoomed out to fit. So the hero clips sideways, and the flag is removed
  // once its sweep has finished.
  const [flagDone, setFlagDone] = useState(-1); // replayN whose flag has finished
  return (
    <div className="pt-2 pb-4 text-center" style={{ overflowX: "clip" }}>
      <div className="flex items-center justify-center gap-2 mb-2">
        <Sparkles size={16} color="var(--yellow)" />
        <span className="font-mono text-xs tracking-widest uppercase" style={{ color: "var(--yellow)" }}>
          Track &amp; Wager
        </span>
        <Sparkles size={16} color="var(--yellow)" />
      </div>
      <LogoSparkles base={base}>
        <h1
          className="relative font-display comic-title lp-title text-5xl sm:text-6xl inline-block cursor-pointer"
          style={{ color: "#FFFCF5", letterSpacing: "0.01em", transform: "rotate(-2deg)" }}
          onClick={replay}
        >
          <span
            key={`t${replayN}`}
            className={play ? "ma-reveal" : undefined}
            style={{ display: "inline-block", opacity: phase === "wait" ? 0 : 1 }}
          >
            <BounceText text="Magical Athlete" base={base} />
          </span>
          {play && flagDone !== replayN && (
            <span
              key={`f${replayN}`}
              className="ma-flag"
              aria-hidden="true"
              onAnimationEnd={() => setFlagDone(replayN)}
            />
          )}
        </h1>
      </LogoSparkles>
      <p className="font-mono text-xs mt-3 lp-rise" style={{ color: "var(--onBg)", animationDelay: "0.35s" }}>
        The race book for game night
      </p>
    </div>
  );
}

// One-time welcome: three swipeable cards (draft → race → bet). Native
// scroll-snap does the swiping; the dots and Next button just follow it.
// Dismissal is stored once under "intro-tour" via useOnboarding, so it never
// returns on that device. Skipped for anyone with an in-progress saved game.
const INTRO_SLIDES = [
  {
    emoji: "🎲",
    title: "Draft your racers",
    body: "Run the official pre-game draft, or just add racers by hand. Each player gets a team.",
  },
  {
    emoji: "🏁",
    title: "Run the race",
    body: "Tap to move racers as you roll. The race ends when two cross the line, then chips are awarded.",
  },
  {
    emoji: "🎟️",
    title: "Bet from any phone",
    body: "Share the 4-digit code. Friends join on their own phones and wager on the winner.",
  },
];

export function IntroTour({ onDone }) {
  const scroller = useRef(null);
  const [index, setIndex] = useState(0);
  const last = index === INTRO_SLIDES.length - 1;

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    setIndex(Math.round(el.scrollLeft / el.clientWidth));
  };
  const next = () => {
    const el = scroller.current;
    if (!el) return;
    if (last) {
      onDone();
      return;
    }
    el.scrollTo({ left: (index + 1) * el.clientWidth, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Magical Athlete"
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(10,6,0,0.72)" }}
    >
      <div
        className="lp-rise w-full rounded-2xl overflow-hidden"
        style={{
          maxWidth: 360,
          background: "var(--paper2)",
          border: "4px solid var(--ink)",
          boxShadow: "6px 6px 0px var(--ink)",
        }}
      >
        <div
          className="px-4 py-1.5 flex items-center justify-between"
          style={{ background: "var(--yellow)", borderBottom: "4px solid var(--ink)" }}
        >
          <span className="font-mono text-xs font-semibold tracking-widest uppercase" style={{ color: "var(--ink)" }}>
            Welcome · {index + 1} of {INTRO_SLIDES.length}
          </span>
          <button
            type="button"
            onClick={onDone}
            className="font-mono text-xs font-semibold underline px-2"
            style={{ color: "var(--ink)" }}
          >
            Skip
          </button>
        </div>

        <div
          ref={scroller}
          onScroll={onScroll}
          className="flex overflow-x-auto"
          style={{ scrollSnapType: "x mandatory", scrollbarWidth: "none" }}
        >
          {INTRO_SLIDES.map((s) => (
            <div
              key={s.title}
              className="shrink-0 w-full px-6 pt-7 pb-5 text-center"
              style={{ scrollSnapAlign: "center" }}
            >
              <span
                className="mx-auto flex items-center justify-center rounded-full text-5xl"
                style={{ width: 88, height: 88, background: "var(--highlight)", border: "3px solid var(--ink)" }}
              >
                {s.emoji}
              </span>
              <p className="font-display text-2xl mt-4" style={{ color: "var(--ink)" }}>
                {s.title}
              </p>
              <p className="text-sm mt-2" style={{ color: "var(--muted)", minHeight: 60 }}>
                {s.body}
              </p>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between px-4 pb-4">
          <div className="flex items-center gap-2" aria-hidden="true">
            {INTRO_SLIDES.map((_, i) => (
              <span
                key={i}
                className="rounded-full"
                style={{
                  width: i === index ? 22 : 10,
                  height: 10,
                  background: i === index ? "var(--red)" : "var(--highlight)",
                  border: "2px solid var(--ink)",
                  transition: "width 0.2s ease",
                }}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={next}
            className="lp-press inline-flex items-center justify-center gap-1 rounded-lg font-display text-base px-5"
            style={{
              minHeight: 48,
              background: "var(--red)",
              color: "var(--paper2)",
              border: "3px solid var(--ink)",
              boxShadow: "3px 3px 0px var(--ink)",
            }}
          >
            {last ? "Let's go" : "Next"} <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

// Perforated-ticket card. The two "bites" sit on the dashed tear line; they
// are filled with the page background so they read as cut-outs, with only the
// inward-facing half of the outline drawn.
function TicketNotches({ top }) {
  const base = {
    position: "absolute",
    top,
    width: 22,
    height: 22,
    borderRadius: "50%",
    background: "var(--bg)",
    border: "4px solid transparent",
    transform: "translateY(-50%)",
    pointerEvents: "none",
  };
  return (
    <>
      <span style={{ ...base, left: -13, borderRightColor: "var(--ink)" }} />
      <span style={{ ...base, right: -13, borderLeftColor: "var(--ink)" }} />
    </>
  );
}

export function ModeChooser({ onHost, onJoin, historyIndex = [], resume = null, leaving = false }) {
  const [pin, setPin] = useState("");
  const [lastRace, setLastRace] = useState(null);

  // A game this phone was watching as a spectator: its code is filled in, so
  // one tap on Join goes back to it.
  const [specResume, setSpecResume] = useState(null);
  useEffect(() => {
    let cancelled = false;
    loadSpectatorSession().then((s) => {
      if (cancelled || !s) return;
      setSpecResume(s);
      setPin((cur) => cur || s.pin);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // One cheap read for the "last race" line. Failure just hides the line.
  const newestId = historyIndex[0] || null;
  useEffect(() => {
    if (!newestId) {
      setLastRace(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const r = await window.storage.get(`race:${newestId}`, false);
        if (!cancelled && r) {
          const rec = JSON.parse(r.value);
          setLastRace({ winner: rec.winner, date: rec.date });
        }
      } catch (e) {
        // no line shown
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [newestId]);

  const lastRaceDate = lastRace?.date
    ? new Date(lastRace.date).toLocaleDateString(undefined, { month: "short", day: "numeric" })
    : "";

  // Tap feedback, in order: haptic tick + squash; on the host ticket a stamp
  // slams on; then the stub starts tearing along the perforation (about 60%
  // of the way, sagging on its untorn hinge); then the page transition runs
  // and the flag wipe covers the half-torn ticket. Reduced motion skips
  // straight to the transition. A second tap mid-animation is ignored.
  const [stamp, setStamp] = useState(null); // null | "host" | "join"
  const [shake, setShake] = useState(false);
  const stampTimer = useRef(null);
  const shakeTimer = useRef(null);
  useEffect(
    () => () => {
      clearTimeout(stampTimer.current);
      clearTimeout(shakeTimer.current);
    },
    []
  );
  // Host: stamp lands (0–180ms), then the stub tears. Join: tear only.
  const TEAR_DELAY = { host: 180, join: 0 };
  const [tearing, setTearing] = useState(null);
  const tearTimer = useRef(null);
  useEffect(() => () => clearTimeout(tearTimer.current), []);
  const fire = (kind, go) => {
    if (stamp) return;
    buzz(15);
    if (prefersReducedMotion()) {
      go();
      return;
    }
    setStamp(kind);
    tearTimer.current = setTimeout(() => {
      setTearing(kind);
      if (TEAR_DELAY[kind] > 0) buzz(8); // softer second tick as it rips
    }, TEAR_DELAY[kind]);
    // Hand off once the tear has mostly opened.
    stampTimer.current = setTimeout(go, TEAR_DELAY[kind] + 260);
  };

  const submitJoin = (e) => {
    e.preventDefault();
    if (pin.length < 4) {
      // Incomplete code: the slip shakes instead of tearing.
      buzz([10, 40, 10]);
      setShake(false);
      requestAnimationFrame(() => setShake(true));
      clearTimeout(shakeTimer.current);
      shakeTimer.current = setTimeout(() => setShake(false), 400);
      return;
    }
    fire("join", () => onJoin(pin));
  };

  const [hostRipples, hostPointerDown] = useRipples();
  const [joinRipples, joinPointerDown] = useRipples();

  const stampStyle = (color) => ({
    position: "absolute",
    left: "58%",
    top: "40%",
    padding: "0px 12px",
    borderRadius: 10,
    border: `4px solid ${color}`,
    color,
    background: "rgba(255,252,245,0.88)",
    pointerEvents: "none",
    whiteSpace: "nowrap",
    zIndex: 5,
  });

  return (
    // onTouchStart no-op: makes iOS Safari apply :active styles to taps.
    <div className={`max-w-md mx-auto ${leaving ? "lp-leave" : ""}`} onTouchStart={() => {}}>
      {historyIndex.length > 0 && lastRace?.winner && (
        <div
          className="lp-rise flex items-center justify-center gap-2 mb-4 mx-auto rounded-2xl px-4 py-2"
          style={{
            animationDelay: "0.6s",
            background: "var(--highlight)",
            border: "2.5px solid var(--ink)",
            boxShadow: "3px 3px 0px var(--ink)",
            width: "fit-content",
            maxWidth: "100%",
          }}
        >
          <Trophy size={16} color="var(--red)" className="shrink-0" />
          <span className="text-xs font-mono font-semibold text-center" style={{ color: "var(--ink)" }}>
            Last race: {lastRace.winner} won{lastRaceDate ? ` · ${lastRaceDate}` : ""}
            <br />
            {historyIndex.length} {historyIndex.length === 1 ? "race" : "races"} on the books
          </span>
        </div>
      )}

      {/* HOST — the main event: one person at the table runs this */}
      <button
        type="button"
        onClick={() => fire("host", onHost)}
        onPointerDown={(e) => {
          pressHandlers.onPointerDown(e);
          hostPointerDown(e);
        }}
        onPointerUp={pressHandlers.onPointerUp}
        onPointerCancel={pressHandlers.onPointerCancel}
        onPointerMove={tiltHandlers.onPointerMove}
        onPointerLeave={tiltHandlers.onPointerLeave}
        className={`lp-rise lp-ticket lp-host-ticket relative block w-full text-left rounded-2xl mb-5 ${
          stamp === "host" ? "lp-squash" : ""
        } ${tearing === "host" ? "lp-tearing" : ""}`}
        style={{ animationDelay: "0.7s", background: "transparent", border: "none", padding: 0 }}
      >
        {/* Clip layer for the shine sweep and click ripples */}
        <span
          aria-hidden="true"
          className="absolute inset-0 overflow-hidden rounded-2xl pointer-events-none"
          style={{ zIndex: 3 }}
        >
          <span className="lp-shine" />
          {hostRipples}
        </span>
        {stamp === "host" && (
          <span className="lp-stamp font-display text-2xl" style={stampStyle("var(--red)")} aria-hidden="true">
            {resume ? "Welcome back!" : "Let's race!"}
          </span>
        )}
        <div
          className="lp-piece rounded-t-2xl"
          style={{ background: "var(--paper2)", border: "4px solid var(--ink)", borderBottom: "none" }}
        >
        <div
          className="rounded-t-xl px-4 py-1.5 flex items-center justify-between"
          style={{ background: "var(--yellow)", borderBottom: "4px solid var(--ink)" }}
        >
          <span className="font-mono text-xs font-semibold tracking-widest uppercase" style={{ color: "var(--ink)" }}>
            {resume ? "Welcome back · Host" : "Admit one · Host"}
          </span>
          <span className="font-mono text-xs font-semibold" style={{ color: "var(--ink)" }}>
            No. 001
          </span>
        </div>
        <div className="flex items-center gap-3 px-4 pt-4 pb-5">
          <span
            className="lp-emoji flex items-center justify-center shrink-0 rounded-full text-3xl"
            style={{ width: 56, height: 56, background: "var(--highlight)", border: "3px solid var(--ink)" }}
          >
            🎪
          </span>
          <div className="min-w-0">
            <p className="font-display text-2xl leading-tight" style={{ color: "var(--ink)" }}>
              {resume ? "Continue your game" : "Host a game"}
            </p>
            <p className="text-xs mt-0.5" style={{ color: "var(--muted)" }}>
              {resume
                ? `${[resume.race, resume.status].filter(Boolean).join(" · ")} — pick up where you left off.`
                : "Set up racers, run the track, and open the book for betting."}
            </p>
          </div>
        </div>
        </div>
        <div
          className={`lp-piece relative rounded-b-2xl flex items-center justify-between px-4 py-3 ${
            tearing === "host" ? "lp-stub-tear" : ""
          }`}
          style={{
            background: "var(--paper2)",
            border: "4px solid var(--ink)",
            borderTop: "3px dashed var(--ink)",
          }}
        >
          <TicketNotches top={-2} />
          <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
            {resume ? "Your game is saved" : "You run the race"}
          </span>
          <span
            className="lp-cta inline-flex items-center justify-center gap-1.5 rounded-lg font-display text-base px-4"
            style={{
              minHeight: 48,
              background: "var(--red)",
              color: "var(--paper2)",
              border: "3px solid var(--ink)",
              boxShadow: "3px 3px 0px var(--ink)",
            }}
          >
            <Play size={16} /> {resume ? "Resume" : "Let's race"}
          </span>
        </div>
      </button>

      {/* JOIN — betting slip with the code field right on it */}
      <form
        onSubmit={submitJoin}
        className={`lp-rise lp-slip relative rounded-2xl ${stamp === "join" ? "lp-squash" : ""} ${
          shake ? "lp-shake" : ""
        } ${tearing === "join" ? "lp-tearing" : ""}`}
        style={{ animationDelay: "0.85s" }}
      >
        <div
          className="lp-piece rounded-t-2xl"
          style={{ background: "var(--paper2)", border: "4px solid var(--ink)", borderBottom: "none" }}
        >
        <div
          className="rounded-t-xl px-4 py-1.5 flex items-center justify-between"
          style={{ background: "var(--purple)", borderBottom: "4px solid var(--ink)" }}
        >
          <span className="font-mono text-xs font-semibold tracking-widest uppercase" style={{ color: "#FFFCF5" }}>
            Betting slip · Spectator
          </span>
        </div>
        <div className="flex items-center gap-3 px-4 pt-4 pb-4">
          <span
            className="lp-emoji flex items-center justify-center shrink-0 rounded-full text-3xl"
            style={{ width: 56, height: 56, background: "var(--highlight)", border: "3px solid var(--ink)" }}
          >
            🎟️
          </span>
          <div className="min-w-0">
            <p className="font-display text-2xl leading-tight" style={{ color: "var(--ink)" }}>
              Join with a code
            </p>
            <p className="text-xs mt-0.5" style={{ color: "var(--muted)" }}>
              Enter the host's 4-digit code to bet from your own phone.
            </p>
          </div>
        </div>
        </div>
        <div
          className={`lp-piece relative rounded-b-2xl flex items-stretch gap-2 px-4 py-3 ${
            tearing === "join" ? "lp-stub-tear" : ""
          }`}
          style={{
            background: "var(--paper2)",
            border: "4px solid var(--ink)",
            borderTop: "3px dashed var(--ink)",
          }}
        >
          <TicketNotches top={-2} />
          <input
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="off"
            aria-label="4-digit join code"
            placeholder="0000"
            className="lp-code-input flex-1 min-w-0 text-center font-mono text-2xl font-semibold rounded-lg"
            style={{
              minHeight: 48,
              letterSpacing: "0.3em",
              color: "var(--ink)",
              background: "var(--paper)",
              border: "3px solid var(--ink)",
            }}
          />
          <button
            type="submit"
            onPointerDown={joinPointerDown}
            className="lp-press relative overflow-hidden shrink-0 inline-flex items-center justify-center gap-1 rounded-lg font-display text-base px-5"
            style={{
              minHeight: 48,
              background: "var(--purple)",
              color: "#FFFCF5",
              border: "3px solid var(--ink)",
              boxShadow: "3px 3px 0px var(--ink)",
            }}
          >
            <span aria-hidden="true" className="absolute inset-0 overflow-hidden pointer-events-none">
              {joinRipples}
            </span>
            Join <ChevronRight size={16} className="lp-chev" />
          </button>
        </div>
      </form>

      {specResume && pin === specResume.pin && (
        <p className="text-center text-base font-semibold mt-3" style={{ color: "var(--onBg)" }}>
          Watching game {specResume.pin} as {specResume.name}? Tap Join to go back.
        </p>
      )}

      <p
        className="lp-rise text-center text-xs mt-5"
        style={{ color: "var(--onBg)", animationDelay: "1s" }}
      >
        Everyone opens this same link — one person hosts, everyone else joins.
      </p>
    </div>
  );
}
