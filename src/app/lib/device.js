import { useEffect } from "react";

export function prefersReducedMotion() {
  try {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (e) {
    return false;
  }
}

// Keeps the phone screen awake while `active` (the host's phone sits on the
// table for the whole race). Fails soft where the Wake Lock API is missing or
// blocked (older iOS, a frame without permission, battery saver). Browsers drop
// the lock whenever the page is hidden, so it's re-requested on return.
export function useWakeLock(active) {
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return undefined;
    let lock = null;
    let cancelled = false;
    const request = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (cancelled) next.release().catch(() => {});
        else lock = next;
      } catch (e) {
        lock = null; // not allowed here — the screen just sleeps as normal
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible" && (!lock || lock.released)) request();
    };
    request();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (lock && !lock.released) lock.release().catch(() => {});
    };
  }, [active]);
}

// Tiny haptic tick on phones that support it (Android Chrome; iOS Safari ignores it).
export function buzz(ms = 12) {
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch (e) {
    // no haptics — fine
  }
}

// Clipboard write with a fallback for sandboxed frames / non-secure contexts
// where navigator.clipboard is unavailable or blocked.
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {
    // fall through to the legacy path
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}

// A join link is this page's own address plus ?join=<pin>. Only offered when the
// page is served over http(s) — a file:// or blob: address can't be shared.
export function canBuildJoinLink() {
  try {
    return /^https?:$/.test(window.location.protocol);
  } catch (e) {
    return false;
  }
}
export function buildJoinLink(pin) {
  const base = window.location.href.split("#")[0].split("?")[0];
  return `${base}?join=${pin}`;
}
// Reads ?join=1234 (or #join=1234) so a shared link lands straight on the
// spectator screen with the code already filled in.
export function readJoinParam() {
  try {
    const m = (window.location.search + window.location.hash).match(/[?#&]join=(\d{4})(?!\d)/);
    return m ? m[1] : "";
  } catch (e) {
    return "";
  }
}
