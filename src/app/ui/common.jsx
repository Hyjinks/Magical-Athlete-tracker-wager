import React, { useEffect, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { buildJoinLink, buzz, canBuildJoinLink, copyText, prefersReducedMotion } from "../lib/device.js";

// Click/touch ripple: returns [elements, onPointerDown]. Render `elements`
// inside an overflow-hidden, position:absolute layer; each ripple removes
// itself after its animation. Skipped under reduced motion.
export function useRipples() {
  const [ripples, setRipples] = useState([]);
  const onPointerDown = (e) => {
    if (prefersReducedMotion()) return;
    const r = e.currentTarget.getBoundingClientRect();
    const id = Math.random().toString(36).slice(2);
    const size = Math.max(r.width, r.height) * 1.6;
    setRipples((list) => [...list, { id, x: e.clientX - r.left, y: e.clientY - r.top, size }]);
    setTimeout(() => setRipples((list) => list.filter((x) => x.id !== id)), 600);
  };
  const elements = ripples.map((rp) => (
    <span key={rp.id} className="lp-ripple" style={{ left: rp.x, top: rp.y, width: rp.size, height: rp.size }} />
  ));
  return [elements, onPointerDown];
}

// Mouse-only 3D tilt toward the cursor, written to CSS variables the card's
// transform already reads. Touch/pen input and reduced motion are ignored.
// Immediate press state for touch: browsers delay :active slightly (to avoid
// firing while a finger starts a scroll), so pointer events set data-pressed
// instead, which the CSS treats exactly like :active.
export const pressHandlers = {
  onPointerDown: (e) => {
    e.currentTarget.dataset.pressed = "1";
  },
  onPointerUp: (e) => {
    delete e.currentTarget.dataset.pressed;
  },
  onPointerCancel: (e) => {
    delete e.currentTarget.dataset.pressed;
  },
};

export const tiltHandlers = {
  onPointerMove: (e) => {
    if (e.pointerType !== "mouse" || prefersReducedMotion()) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--ty", `${(px * 7).toFixed(2)}deg`);
    el.style.setProperty("--tx", `${(-py * 7).toFixed(2)}deg`);
  },
  onPointerLeave: (e) => {
    e.currentTarget.style.setProperty("--tx", "0deg");
    e.currentTarget.style.setProperty("--ty", "0deg");
    delete e.currentTarget.dataset.pressed; // dragged off the card while pressed
  },
};

// A boolean UI preference remembered on this device (personal storage).
export function usePersistentFlag(key, initial) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const r = await window.storage.get(key, false);
        if (!off && r) setValue(JSON.parse(r.value));
      } catch (e) {
        // keep the default
      }
    })();
    return () => {
      off = true;
    };
  }, [key]);
  const set = (v) => {
    setValue(v);
    window.storage.set(key, JSON.stringify(v), false).catch(() => {});
  };
  return [value, set];
}

// "idle" | "copied" | "failed", reverting to idle after ~2s.
function useCopy() {
  const [state, setState] = useState("idle");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (text) => {
    const ok = await copyText(text);
    buzz(10);
    setState(ok ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  };
  return [state, copy];
}

// A QR code for the join link, drawn as an SVG on a white square with a quiet
// zone so phone cameras read it in any theme. Returns nothing if it can't be made.
function JoinQr({ link }) {
  let svg = "";
  try {
    const qr = qrcode(0, "M");
    qr.addData(link);
    qr.make();
    svg = qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
  } catch (e) {
    return null;
  }
  return (
    <div
      role="img"
      aria-label={`QR code for joining: ${link}`}
      className="mx-auto rounded-lg overflow-hidden"
      style={{ width: 208, height: 208, background: "#fff", border: "2.5px solid var(--ink)" }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

// The host's share block: the big code is itself tap-to-copy, with explicit
// "Copy code" and "Copy join link" buttons under it. The link button only
// appears when the page has a shareable http(s) address.
export function JoinShare({ pin }) {
  const [pinState, copyPin] = useCopy();
  const hasLink = canBuildJoinLink();
  const link = hasLink ? buildJoinLink(pin) : "";
  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => copyPin(pin)}
        aria-label={`Join code ${pin.split("").join(" ")}. Tap to copy.`}
        className="lp-press w-full text-center rounded-xl py-1 mb-2"
        style={{ background: "transparent" }}
      >
        <span
          className="block font-mono font-bold text-4xl"
          style={{ color: "var(--red)", letterSpacing: "0.3em", paddingLeft: "0.3em" }}
        >
          {pin}
        </span>
        <span className="block font-mono text-xs" style={{ color: pinState === "copied" ? "var(--mutedGreen)" : "var(--muted)" }}>
          {pinState === "copied" ? "✓ Code copied" : pinState === "failed" ? "Couldn't copy — read it out instead" : "tap to copy"}
        </span>
      </button>
      {hasLink && (
        <div className="mb-3">
          <JoinQr link={link} />
          <p className="text-sm text-center mt-1" style={{ color: "var(--muted)" }}>
            Scan with a phone camera to join
          </p>
        </div>
      )}
      <div className={`grid gap-2 ${hasLink ? "grid-cols-2" : "grid-cols-1"}`}>
        <CopyButton text={pin} label="Copy code" icon="🔢" />
        {hasLink && <CopyButton text={link} label="Copy join link" icon="🔗" />}
      </div>
      {hasLink && (
        <p className="font-mono text-xs mt-2 break-all select-all" style={{ color: "var(--muted)" }}>
          {link}
        </p>
      )}
    </div>
  );
}

function CopyButton({ text, label, icon }) {
  const [state, copy] = useCopy();
  return (
    <button
      type="button"
      onClick={() => copy(text)}
      aria-live="polite"
      className="lp-press w-full flex items-center justify-center gap-1.5 rounded-lg text-sm font-bold px-2"
      style={{
        background: state === "copied" ? "var(--green)" : "var(--paper)",
        color: state === "copied" ? "var(--paper2)" : "var(--ink)",
        border: "2.5px solid var(--ink)",
        boxShadow: "3px 3px 0px var(--ink)",
        transition: "background 0.15s, color 0.15s",
      }}
    >
      {state === "copied" ? "✓ Copied!" : state === "failed" ? "Couldn't copy" : <>{icon} {label}</>}
    </button>
  );
}

export function useStorage() {
  const [ready, setReady] = useState(false);
  const [roster, setRoster] = useState(null);
  const [bettorRoster, setBettorRoster] = useState(null);
  const [historyIndex, setHistoryIndex] = useState([]);
  const [savedSession, setSavedSession] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const s = await window.storage.get("app-session", false);
        setSavedSession(s ? JSON.parse(s.value) : null);
      } catch (e) {
        setSavedSession(null);
      }
      try {
        const r = await window.storage.get("roster", false);
        setRoster(r ? JSON.parse(r.value) : null);
      } catch (e) {
        setRoster(null);
      }
      try {
        const b = await window.storage.get("bettor-roster", false);
        setBettorRoster(b ? JSON.parse(b.value) : null);
      } catch (e) {
        setBettorRoster(null);
      }
      try {
        const h = await window.storage.get("history-index", false);
        setHistoryIndex(h ? JSON.parse(h.value) : []);
      } catch (e) {
        setHistoryIndex([]);
      }
      setReady(true);
    })();
  }, []);

  return { ready, roster, setRoster, bettorRoster, historyIndex, setHistoryIndex, savedSession };
}

// Pick-one number tile: raised sticker when idle, pressed flat + yellow with a
// red tick badge when selected.
export function NumberPick({ value, selected, onSelect }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className="relative w-12 h-12 rounded-lg text-sm font-mono font-bold"
      style={{
        background: selected ? "var(--yellow)" : "var(--paper)",
        color: "var(--ink)",
        border: "2.5px solid var(--ink)",
        boxShadow: selected ? "0 0 0 var(--ink)" : "3px 3px 0 var(--ink)",
        transform: selected ? "translate(3px, 3px)" : "none",
        transition: "transform 80ms, box-shadow 80ms",
      }}
    >
      {value}
      <span
        aria-hidden="true"
        className="absolute flex items-center justify-center rounded-full"
        style={{
          top: -9,
          right: -9,
          width: 20,
          height: 20,
          background: "var(--red)",
          color: "var(--paper2)",
          border: "2px solid var(--ink)",
          fontSize: 11,
          lineHeight: 1,
          transform: selected ? "scale(1)" : "scale(0)",
          transition: "transform 150ms cubic-bezier(0.34, 1.8, 0.5, 1)",
        }}
      >
        ✓
      </span>
    </button>
  );
}
