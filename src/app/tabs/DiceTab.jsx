import React, { useEffect, useRef, useState } from "react";
import { Clock, Dices } from "lucide-react";
import { prefersReducedMotion } from "../lib/device.js";
import { rollDice } from "../lib/game.js";
import { uid } from "../lib/racers.js";
import { SwitchButton } from "../ui/chrome.jsx";
import { Card, SectionTitle } from "../ui/layout.jsx";

// Pip layouts for each die face (3x3 grid, 1 = pip present).
const PIP_LAYOUTS = {
  1: [0, 0, 0, 0, 1, 0, 0, 0, 0],
  2: [1, 0, 0, 0, 0, 0, 0, 0, 1],
  3: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  4: [1, 0, 1, 0, 0, 0, 1, 0, 1],
  5: [1, 0, 1, 0, 1, 0, 1, 0, 1],
  6: [1, 0, 1, 1, 0, 1, 1, 0, 1],
};

// `size` defaults to the Dice tab's 96px; the draft roll-off uses a smaller die.
// `className` lets a caller add an animation class (dice-shake / dice-land).
export function DieFace({ value, rolling, color, size = 96, className = "" }) {
  const small = size < 64;
  return (
    <div
      className={`${small ? "rounded-xl" : "rounded-2xl"} grid grid-cols-3 grid-rows-3 gap-0.5 ${
        rolling ? "dice-tumble" : ""
      } ${className}`}
      style={{
        width: size,
        height: size,
        padding: Math.round(size * 0.125),
        background: "var(--paper2)",
        border: small ? "2.5px solid var(--ink)" : "3px solid var(--ink)",
        boxShadow: small ? "3px 3px 0px var(--ink)" : "4px 4px 0px var(--ink)",
      }}
    >
      {(PIP_LAYOUTS[value] || PIP_LAYOUTS[1]).map((on, i) => (
        <div key={i} className="flex items-center justify-center">
          {on ? (
            <span
              className="rounded-full"
              style={{
                width: Math.round(size / 6),
                height: Math.round(size / 6),
                background: color || "var(--ink)",
              }}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function DiceTab() {
  const [dice, setDice] = useState([1, 1]);
  const [displayDice, setDisplayDice] = useState([1, 1]);
  const [rolled, setRolled] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [excludeDoubles, setExcludeDoubles] = useState(false);
  const [history, setHistory] = useState([]);
  const timeoutRef = useRef(null);
  const tumbleRef = useRef(null);

  useEffect(
    () => () => {
      clearTimeout(timeoutRef.current);
      clearInterval(tumbleRef.current);
    },
    []
  );

  const doRoll = () => {
    setRolled(true);
    clearTimeout(timeoutRef.current);
    clearInterval(tumbleRef.current);
    // The real, fairness-critical result comes from rollDice(), once.
    const settle = () => {
      const result = rollDice(excludeDoubles);
      setDice(result);
      setDisplayDice(result);
      setRolling(false);
      setHistory((h) => [{ id: uid(), dice: result }, ...h].slice(0, 12));
    };
    // Reduce Motion: no tumble and no flickering faces, just the result.
    if (prefersReducedMotion()) {
      settle();
      return;
    }
    setRolling(true);
    // Cosmetic-only: cycle random faces while it "tumbles".
    tumbleRef.current = setInterval(() => {
      setDisplayDice([1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)]);
    }, 80);
    timeoutRef.current = setTimeout(() => {
      clearInterval(tumbleRef.current);
      settle();
    }, 450);
  };

  const isDouble = rolled && !rolling && dice[0] === dice[1];
  const total = dice[0] + dice[1];
  const shown = rolling ? displayDice : dice;

  return (
    <div>
      <Card>
        <div className="flex items-center justify-center gap-4 py-4">
          <DieFace value={shown[0]} rolling={rolling} color="var(--red)" />
          <DieFace value={shown[1]} rolling={rolling} color="var(--purple)" />
        </div>
        <div className="text-center" style={{ minHeight: 24 }}>
          {rolled && !rolling && (
            <p className="font-mono text-sm" style={{ color: "var(--muted)" }}>
              Total {total}
              {isDouble && (
                <span className="font-bold" style={{ color: "var(--red)" }}>
                  {"  ·  DOUBLES!"}
                </span>
              )}
            </p>
          )}
        </div>
        <button
          onClick={doRoll}
          disabled={rolling}
          className="w-full flex items-center justify-center gap-2 py-3.5 rounded-lg font-display font-bold text-base mt-2 disabled:opacity-60"
          style={{ background: "var(--red)", color: "var(--paper2)", border: "3px solid var(--ink)", boxShadow: "5px 5px 0px var(--ink)" }}
        >
          <Dices size={20} /> {rolled ? "Roll again" : "Roll dice"}
        </button>
      </Card>

      <Card>
        <label className="flex items-center gap-3 cursor-pointer">
          <SwitchButton
            checked={excludeDoubles}
            onChange={(v) => setExcludeDoubles(v)}
            label="Exclude doubles"
          />
          <div>
            <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>
              Exclude doubles
            </p>
            <p className="text-xs" style={{ color: "var(--muted)" }}>
              Re-rolls until the two dice differ — the "match start" rule for opening moves.
            </p>
          </div>
        </label>
      </Card>

      {history.length > 0 && (
        <Card>
          <SectionTitle icon={Clock}>Recent rolls</SectionTitle>
          <div className="flex flex-wrap gap-1.5">
            {history.map((h) => (
              <span
                key={h.id}
                className="font-mono text-sm px-2 py-1 rounded"
                style={{ background: "var(--paper)", border: "1.5px solid var(--ink)" }}
              >
                {h.dice[0]}-{h.dice[1]}
                {h.dice[0] === h.dice[1] ? " ✦" : ""}
              </span>
            ))}
          </div>
          <p className="font-mono text-xs mt-2" style={{ color: "var(--muted)" }}>
            Cryptographically fair rolls (unbiased 1–6).
          </p>
        </Card>
      )}
    </div>
  );
}
