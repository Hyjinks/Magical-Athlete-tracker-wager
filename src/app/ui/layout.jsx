import React, { useEffect, useRef, useState } from "react";
import { Clock, Coins, Dices, Flag, Users } from "lucide-react";

export function ConfirmButton({ onConfirm, armedLabel, className, style, children }) {
  const [armed, setArmed] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const handleClick = () => {
    if (armed) {
      clearTimeout(timerRef.current);
      setArmed(false);
      onConfirm();
    } else {
      setArmed(true);
      timerRef.current = setTimeout(() => setArmed(false), 3000);
    }
  };

  return (
    <button onClick={handleClick} className={className} style={style}>
      {armed ? armedLabel : children}
    </button>
  );
}

// Height the fixed bottom tab bar takes up, including the iPhone home-bar
// inset: 8px padding + 4px border + 56px tabs + 4px border + 8px padding.
export const TAB_BAR_SPACE = "calc(80px + env(safe-area-inset-bottom, 0px))";

// Fixed to the bottom of the screen so it's in thumb reach on a phone. Tabs are
// 56px tall; mid-race only Track and Dice can be opened.
export function TabBar({ tab, setTab, status }) {
  const tabs = [
    { id: "setup", label: "Racers", icon: Users },
    { id: "betting", label: "Betting", icon: Coins },
    { id: "track", label: "Track", icon: Flag },
    { id: "dice", label: "Dice", icon: Dices },
    { id: "history", label: "History", icon: Clock },
  ];
  const racing = status === "racing";
  return (
    <nav
      aria-label="Sections"
      className="fixed inset-x-0 bottom-0 z-40"
      style={{
        background: "var(--bg)",
        padding: "8px 16px",
        paddingBottom: "calc(8px + env(safe-area-inset-bottom, 0px))",
        boxShadow: "0 -6px 16px rgba(0,0,0,0.18)",
      }}
    >
      <div
        className="max-w-3xl mx-auto flex rounded-lg overflow-hidden border-4"
        style={{ borderColor: "var(--ink)" }}
      >
        {tabs.map((t) => {
          const active = tab === t.id;
          const lockedOut = racing && t.id !== "track" && t.id !== "dice";
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => {
                if (lockedOut || active) return;
                setTab(t.id);
                // A new tab starts at its top, not wherever the last one was scrolled to.
                try {
                  window.scrollTo({ top: 0 });
                } catch (e) {
                  // fine
                }
              }}
              disabled={lockedOut}
              aria-current={active ? "page" : undefined}
              className="flex-1 flex flex-col items-center justify-center gap-1 text-xs font-medium transition-colors disabled:opacity-30"
              style={{
                minHeight: 56,
                background: active ? "var(--yellow)" : "transparent",
                color: active ? "var(--ink)" : "var(--onBgMuted)",
              }}
            >
              <Icon size={18} />
              {t.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export function Card({ children, className = "" }) {
  return (
    <div
      className={`rounded-2xl border-4 p-4 mb-4 ${className}`}
      style={{
        background: "var(--paper2)",
        borderColor: "var(--ink)",
        boxShadow: "5px 5px 0px var(--ink)",
      }}
    >
      {children}
    </div>
  );
}

export function SectionTitle({ children, icon: Icon, large = false }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      {Icon && <Icon size={large ? 26 : 16} color="var(--red)" aria-hidden="true" />}
      <h2 className={`font-display font-bold ${large ? "text-3xl" : "text-lg"}`} style={{ color: "var(--ink)" }}>
        {children}
      </h2>
    </div>
  );
}

const CONFETTI_COLORS = [
  "var(--yellow)",
  "var(--red)",
  "var(--green)",
  "var(--purple)",
  "#4F8FD1",
  "#E8639A",
];

export function Confetti() {
  const [pieces] = useState(() =>
    Array.from({ length: 24 }, (_, i) => ({
      id: i,
      left: Math.random() * 100,
      delay: Math.random() * 0.4,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      size: 5 + Math.random() * 5,
    }))
  );
  return (
    <div className="relative h-0 overflow-visible pointer-events-none" aria-hidden="true">
      {pieces.map((p) => (
        <span
          key={p.id}
          className="confetti-piece absolute top-0 rounded-sm"
          style={{
            left: `${p.left}%`,
            width: p.size,
            height: p.size * 0.6,
            background: p.color,
            animationDelay: `${p.delay}s`,
          }}
        />
      ))}
    </div>
  );
}
