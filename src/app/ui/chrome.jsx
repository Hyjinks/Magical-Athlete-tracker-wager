import React, { useEffect, useState } from "react";
import { Flag, Sparkles } from "lucide-react";
import { DEFAULT_OWNED_SETS, RACER_SETS } from "../lib/racers.js";
import { THEMES } from "../lib/themes.js";
import { Card, SectionTitle } from "./layout.jsx";

// Staggered arrival for the screen shown right after picking a role. The class
// is dropped after the animation so tab switches later on never re-animate.
export function ArriveOnce({ children }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDone(true), 1100);
    return () => clearTimeout(t);
  }, []);
  return <div className={done ? "" : "lp-arrive"}>{children}</div>;
}

// First-time contextual help. One storage key holds every dismissal as a
// single object — not one write per tip — so it stays cheap and never
// re-nags once "Got it" is tapped. Personal (non-shared) storage means host
// and spectator devices track their own dismissals independently for free.
export function useOnboarding() {
  const [seen, setSeen] = useState(null); // null until storage has answered

  useEffect(() => {
    (async () => {
      try {
        const r = await window.storage.get("onboarding-seen", false);
        setSeen(r ? JSON.parse(r.value) : {});
      } catch (e) {
        setSeen({});
      }
    })();
  }, []);

  const dismiss = (id) => {
    setSeen((prev) => {
      const next = { ...(prev || {}), [id]: true };
      window.storage.set("onboarding-seen", JSON.stringify(next), false).catch(() => {});
      return next;
    });
  };

  // `loaded` lets callers avoid flashing a first-visit UI before storage replies.
  return { seen: seen || {}, dismiss, loaded: seen !== null };
}

export function OnboardingBanner({ id, seen, dismiss, children, large = false }) {
  if (seen[id]) return null;
  return (
    <div
      className="rounded-lg p-3 mb-3 flex items-start gap-2"
      style={{ background: "var(--highlight)", border: "2px solid var(--ink)" }}
    >
      <span style={{ fontSize: large ? 26 : 16, lineHeight: 1 }}>💡</span>
      <div className="flex-1">
        <p className={large ? "text-xl" : "text-xs"} style={{ color: "var(--ink)" }}>
          {children}
        </p>
        <button
          onClick={() => dismiss(id)}
          className={`mt-1.5 font-mono font-semibold underline ${large ? "text-xl" : "text-xs"}`}
          style={{ color: "var(--red)" }}
        >
          Got it
        </button>
      </div>
    </div>
  );
}

// Wraps the "Magical Athlete" wordmark and adds a few twinkling stars around
// it. The stars are absolutely positioned, so they take no layout space, and
// they are decorative: hidden from assistive tech and switched off under
// prefers-reduced-motion (see .ma-sparkle in the stylesheet).
const LOGO_STARS = [
  { left: "-3%", top: "-10%", size: 20, delay: "0s" },
  { right: "1%", top: "-18%", size: 13, delay: "1.6s" },
  { right: "-4%", bottom: "-2%", size: 17, delay: "3.1s" },
  { left: "24%", bottom: "-16%", size: 11, delay: "2.3s" },
];

// Splits a title into per-letter spans so each letter can bounce on its own
// delay. Words stay together (no break inside a word); the letters are
// hidden from assistive tech and the full text is read once instead.
export function BounceText({ text, base = 0 }) {
  let n = 0;
  const words = text.split(" ");
  return (
    <>
      <span
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          overflow: "hidden",
          clip: "rect(0 0 0 0)",
          whiteSpace: "nowrap",
        }}
      >
        {text}
      </span>
      <span aria-hidden="true">
        {words.map((word, wi) => (
          <React.Fragment key={wi}>
            {wi > 0 ? " " : null}
            <span style={{ display: "inline-block", whiteSpace: "nowrap" }}>
              {word.split("").map((ch) => {
                const delay = `${(base + n++ * 0.07).toFixed(2)}s`;
                return (
                  <span key={n} className="ma-letter" style={{ animationDelay: delay }}>
                    {ch}
                  </span>
                );
              })}
            </span>
          </React.Fragment>
        ))}
      </span>
    </>
  );
}

export function LogoSparkles({ children, base = 0 }) {
  return (
    <span className="relative inline-block">
      {children}
      {LOGO_STARS.map((s, i) => (
        <svg
          key={i}
          aria-hidden="true"
          className="ma-sparkle"
          viewBox="0 0 24 24"
          width={s.size}
          height={s.size}
          style={{
            left: s.left,
            right: s.right,
            top: s.top,
            bottom: s.bottom,
            animationDelay: `${(base + parseFloat(s.delay)).toFixed(2)}s`,
            animationDuration: `${4.8 + i * 0.3}s`,
          }}
        >
          <path
            d="M12 0 C12.8 7 17 11.2 24 12 C17 12.8 12.8 17 12 24 C11.2 17 7 12.8 0 12 C7 11.2 11.2 7 12 0 Z"
            fill="var(--yellow)"
            stroke="#1A1408"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      ))}
    </span>
  );
}

export function Header({ status }) {
  const statusLabel =
    status === "setup"
      ? "Setting up"
      : status === "racing"
      ? "Race in progress"
      : status === "finished"
      ? "Race finished"
      : "Racing game companion";
  return (
    <div className="pt-2 pb-5 text-center">
      <div className="flex items-center justify-center gap-2 mb-2">
        <Sparkles size={16} color="var(--yellow)" />
        <span className="font-mono text-xs tracking-widest uppercase" style={{ color: "var(--yellow)" }}>
          Track &amp; Wager
        </span>
        <Sparkles size={16} color="var(--yellow)" />
      </div>
      <LogoSparkles>
        <h1
          className="font-display comic-title lp-settle text-5xl sm:text-6xl inline-block"
          style={{ color: "#FFFCF5", letterSpacing: "0.01em", transform: "rotate(-2deg)" }}
        >
          <BounceText text="Magical Athlete" />
        </h1>
      </LogoSparkles>
      <p className="font-mono text-xs mt-2" style={{ color: "var(--onBg)" }}>
        {statusLabel}
      </p>
    </div>
  );
}

// Segmented Poster/Calm control for the settings panel. Each segment is a
// 48px-tall hit area; the visible pill is drawn by the inner span, with an
// even 3px inset inside a 36px track so it never sits flush to an edge.
function ThemeSwitcher({ themeId, changeTheme }) {
  return (
    <div role="group" aria-label="Theme" className="relative inline-flex items-center px-1">
      <div
        aria-hidden="true"
        className="absolute inset-x-0 rounded-full"
        style={{
          top: "50%",
          height: 36,
          transform: "translateY(-50%)",
          background: "var(--highlight)",
          border: "1.5px solid var(--ink)",
        }}
      />
      {Object.entries(THEMES).map(([id, t]) => {
        const active = themeId === id;
        return (
          <button
            key={id}
            onClick={() => changeTheme(id)}
            aria-pressed={active}
            className="relative flex items-center justify-center"
            style={{ background: "transparent", border: "none" }}
          >
            <span
              className="flex items-center justify-center rounded-full px-4 text-xs font-mono font-semibold"
              style={{
                height: 30,
                background: active ? "var(--ink)" : "transparent",
                color: active ? "var(--paper)" : "var(--ink)",
              }}
            >
              {t.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// Round icon button for the top bar: 36px circle inside a 48px hit area.
export function ChromeButton({ onClick, label, children }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className="shrink-0 flex items-center justify-center"
      style={{ background: "transparent", border: "none" }}
    >
      <span
        className="flex items-center justify-center rounded-full text-sm font-mono font-bold"
        style={{
          width: 36,
          height: 36,
          background: "var(--paper)",
          color: "var(--ink)",
          border: "1.5px solid var(--onBgMuted)",
        }}
      >
        {children}
      </span>
    </button>
  );
}

// On/off switch. The button is the 48px-high hit area; the visible 44x26
// track is drawn by the inner span so the switch looks the same as before.
export function SwitchButton({ checked, onChange, label }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="shrink-0 flex items-center justify-center"
      style={{ minWidth: 56, minHeight: 48, background: "transparent", border: "none" }}
    >
      <span
        className="block rounded-full transition-colors"
        style={{
          width: 44,
          height: 26,
          background: checked ? "var(--green)" : "var(--highlight)",
          border: "2px solid var(--ink)",
          position: "relative",
        }}
      >
        <span
          className="rounded-full block"
          style={{
            width: 18,
            height: 18,
            background: "var(--paper2)",
            border: "1.5px solid var(--ink)",
            position: "absolute",
            top: 2,
            left: checked ? 22 : 2,
            transition: "left 0.15s",
          }}
        />
      </span>
    </button>
  );
}

function SettingsToggle({ label, hint, checked, onChange }) {
  return (
    <label className="flex items-center gap-3 cursor-pointer mb-3">
      <SwitchButton checked={checked} onChange={onChange} label={label} />
      <div>
        <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>
          {label}
        </p>
        <p className="text-xs" style={{ color: "var(--muted)" }}>
          {hint}
        </p>
      </div>
    </label>
  );
}

export function SettingsPanel({ houseRules, ownedSets = DEFAULT_OWNED_SETS, updateHouseRule, themeId, changeTheme, onClose }) {
  const toggleSet = (id, on) => {
    const next = on ? [...ownedSets, id] : ownedSets.filter((x) => x !== id);
    if (!next.length) return; // keep at least one set
    updateHouseRule("ownedSets", RACER_SETS.map((s) => s.id).filter((x) => next.includes(x)));
  };
  return (
    <Card>
      <div className="flex items-center justify-between mb-2">
        <SectionTitle icon={Flag}>Settings</SectionTitle>
        <button onClick={onClose} className="text-xs" style={{ color: "var(--muted)" }}>
          Close
        </button>
      </div>
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>
            Look
          </p>
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            Poster is bold and bright; Calm is quieter.
          </p>
        </div>
        <ThemeSwitcher themeId={themeId} changeTheme={changeTheme} />
      </div>
      <p className="text-sm font-medium mb-1" style={{ color: "var(--ink)" }}>
        House rules
      </p>
      <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>
        Table-level preferences for tonight — saved on this device, applied on the Betting tab.
      </p>
      <SettingsToggle
        label="Betting"
        hint="Turn off for groups that just want to race — hides odds, bets, and payouts."
        checked={houseRules.bettingEnabled}
        onChange={(v) => updateHouseRule("bettingEnabled", v)}
      />
      <SettingsToggle
        label="Bronze chips"
        hint="Star-space bonus points from the Wild Wilds track. Turn off if you're not using that side."
        checked={houseRules.bronzeEnabled}
        onChange={(v) => updateHouseRule("bronzeEnabled", v)}
      />
      <p className="text-sm font-medium mb-1" style={{ color: "var(--ink)" }}>
        Racer sets
      </p>
      <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>
        Which boxes you own. Racer search and the draft only offer racers from these.
      </p>
      {RACER_SETS.map((set) => {
        const on = ownedSets.includes(set.id);
        const last = on && ownedSets.length === 1;
        return (
          <SettingsToggle
            key={set.id}
            label={set.name}
            hint={last ? `${set.hint} At least one set stays on.` : set.hint}
            checked={on}
            onChange={(v) => toggleSet(set.id, v)}
          />
        );
      })}
      <p className="text-xs" style={{ color: "var(--muted)" }}>
        Want a shorter game? The race count is set per-draft — look for it when you run a draft.
      </p>
    </Card>
  );
}

export function HelpPanel({ onClose }) {
  return (
    <Card>
      <div className="flex items-center justify-between mb-2">
        <SectionTitle icon={Flag}>How this app works</SectionTitle>
        <button onClick={onClose} className="text-xs" style={{ color: "var(--muted)" }}>
          Close
        </button>
      </div>
      <p className="text-sm font-medium mb-1" style={{ color: "var(--ink)" }}>
        Game flow
      </p>
      <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>
        Draft or add racers → start the race → move racers as you roll → race ends when 2 cross
        the line → award chips → save → next race → standings.
      </p>
      <p className="text-sm font-medium mb-1" style={{ color: "var(--ink)" }}>
        What's from the rulebook vs. this app
      </p>
      <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>
        Drafting, racing, and chip scoring follow the physical rulebook. Betting, spectator join
        codes, session tracking, and instant replay are extras this app adds — nothing you need a
        physical component for.
      </p>
      <p className="text-sm font-medium mb-1" style={{ color: "var(--ink)" }}>
        Hosting vs. spectating
      </p>
      <p className="text-xs" style={{ color: "var(--muted)" }}>
        One device hosts and runs the race. Anyone else can open this same link, tap "Join with a
        code," and bet from their own phone using the code the host shows them.
      </p>
    </Card>
  );
}
