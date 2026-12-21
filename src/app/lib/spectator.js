import { uid } from "./racers.js";
import { KEYS, loadJSON, loadText, saveText } from "../services/storage.js";

// A spectator's phone remembers which game it joined (so a reload or reopening
// goes straight back in) and its bets on the current race (so they aren't
// lost). Personal keys, on this phone only.
export const SPECTATOR_SESSION_KEY = "spectator-session"; // { pin, token, name, savedAt }
export const SPECTATOR_BETS_KEY = "spectator-bets"; // { token, raceId, bets }
const SPECTATOR_RESUME_MS = 12 * 60 * 60 * 1000; // same as a join code's lifetime
// How long shared storage can go unreachable before anyone is told: a spectator
// sees "Reconnecting…", the host a warning that spectators can't see updates.
export const SYNC_TROUBLE_MS = 12000;

// A random id for this phone, kept for good, so the host can tell two
// spectators with the same name apart. (The smoke test sets
// window.__MA_SPECTATOR_ID__ to play two phones in one browser.)
export async function spectatorPhoneId() {
  if (typeof window !== "undefined" && window.__MA_SPECTATOR_ID__) return String(window.__MA_SPECTATOR_ID__);
  const saved = await loadText(KEYS.spectatorId, null);
  if (saved && /^[A-Za-z0-9]{1,40}$/.test(saved)) return saved;
  const id = uid();
  saveText(KEYS.spectatorId, id).catch(() => {});
  return id;
}

export async function loadSpectatorSession() {
  const s = await loadJSON(SPECTATOR_SESSION_KEY, null);
  if (!s || !/^\d{4}$/.test(s.pin) || typeof s.token !== "string" || typeof s.name !== "string") return null;
  if (!(Date.now() - (s.savedAt || 0) < SPECTATOR_RESUME_MS)) return null;
  return s;
}

// What's stored for a bet. Always the same for the same bet, so sending it
// again is an exact overwrite (firestore.rules relies on that).
export function betValue(b) {
  return JSON.stringify({
    id: b.id,
    bettorName: b.bettorName,
    bettorId: b.bettorId,
    racerId: b.racerId,
    amount: b.amount,
    betType: b.betType,
  });
}

// Names are compared ignoring case and extra spaces: "mary " is "Mary".
export function nameKey(name) {
  return String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
}

// Why the host turns down a bet from a spectator's phone, or null if it's
// fine. `names` maps name keys to the phone that has that name; `open` is
// whether betting is still open (or only just closed); `odds` the posted odds.
export const MAX_BET = 10000;
export function spectatorBetProblem(bet, names, { open = true, odds = null } = {}) {
  if (!open) return "closed";
  const amount = bet.amount;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > MAX_BET) return "invalid";
  if (bet.betType != null && bet.betType !== "win" && bet.betType !== "place") return "invalid";
  if (odds && !odds[bet.racerId]) return "invalid";
  // Every spectator's phone sends its id. A bet without one didn't come from
  // the app (host-typed bets never pass through here), so it can't claim a
  // name — otherwise anyone could bet as someone else (#5).
  if (typeof bet.bettorId !== "string" || !bet.bettorId) return "name";
  const owner = names[nameKey(bet.bettorName)];
  if (owner && owner !== bet.bettorId) return "name";
  return null;
}

// A bet that was on its way when the race started still counts if it reaches
// the host within this long. (With Firestore, the rules close betting exactly;
// this is the backstop for other storage.)
export const LATE_BET_GRACE_MS = 8000;
