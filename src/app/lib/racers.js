import React from "react";

export const PALETTE = [
  "#C1301B", // poster red
  "#F4B93B", // poster yellow
  "#4C9A4C", // poster green
  "#4F8FD1", // poster blue
  "#8F72C4", // poster purple
  "#E8639A", // poster pink
  "#E8823D", // poster orange
  "#3F8F8F", // poster teal
  "#8FA83E", // poster olive
  "#9B6B4A", // poster brown
];

// Racer sets. Each box adds its own racers; Settings → "Racer sets" picks the
// ones this table owns, and only those are offered in name search and the
// draft's "Browse all racers" list. Any name can still be typed in as a
// custom racer, so an unlisted card never blocks a game.
export const RACER_SETS = [
  { id: "base", name: "Base game", hint: "The 36 racers in the original box." },
  {
    id: "second-wind",
    name: "Second Wind",
    hint: "Expansion with 36 more racers. Their names go in once the cards are checked — until then, type them in as custom racers.",
  },
];
export const DEFAULT_OWNED_SETS = ["base"];

// The 36 official racers from the Magical Athlete rulebook, for quick selection.
// Ability text isn't included here — check your racer card for the exact power.
export const BASE_RACER_NAMES = [
  "Alchemist", "Baba Yaga", "Banana", "Blimp", "Centaur", "Cheerleader",
  "Coach", "Copycat", "Dicemonger", "Duelist", "Egg", "Flip Flop",
  "Genius", "Gunk", "Hare", "Heckler", "Huge Baby", "Hypnotist",
  "Inchworm", "Lackey", "Leaptoad", "Legs", "Lovable Loser", "Magician",
  "Mastermind", "M.O.U.T.H.", "Party Animal", "Rocket Scientist", "Romantic",
  "Scoocher", "Sisyphus", "Skipper", "Stickler", "Suckerfish", "Third Wheel", "Twin",
];

// Second Wind racers: deliberately empty until the real cards are in hand.
// Add names exactly as printed on the cards; don't guess from previews.
const SECOND_WIND_RACER_NAMES = [];

// Every known racer, tagged with the set it comes in.
export const RACERS = [
  ...BASE_RACER_NAMES.map((name) => ({ name, set: "base" })),
  ...SECOND_WIND_RACER_NAMES.map((name) => ({ name, set: "second-wind" })),
];

// Tidy a saved owned-sets list: known set ids only, never empty.
export function normalizeOwnedSets(owned) {
  const known = new Set(RACER_SETS.map((s) => s.id));
  const list = Array.isArray(owned) ? owned.filter((id) => known.has(id)) : [];
  return list.length ? [...new Set(list)] : [...DEFAULT_OWNED_SETS];
}

// The racers a table can pick from, given the sets it owns. Order follows
// RACER_SETS, then the list order within each set.
export function racerPool(owned, racers = RACERS) {
  const sets = normalizeOwnedSets(owned);
  const order = RACER_SETS.map((s) => s.id).filter((id) => sets.includes(id));
  return order.flatMap((id) => racers.filter((r) => r.set === id));
}

// What the racer pickers read: the owned set ids and their racers.
export const rosterFor = (owned) => ({ owned: normalizeOwnedSets(owned), pool: racerPool(owned) });
export const RosterContext = React.createContext(rosterFor(DEFAULT_OWNED_SETS));
export const useRoster = () => React.useContext(RosterContext);

// Ids for racers, bets, races and the spectator session token. Random from the
// phone's secure generator where there is one (every browser the app runs in):
// the session token is what keeps one game's bets apart from another's.
const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
export const uid = (length = 12) => {
  const out = [];
  const c = typeof crypto !== "undefined" && crypto.getRandomValues ? crypto : null;
  const bytes = c ? c.getRandomValues(new Uint8Array(length)) : null;
  for (let i = 0; i < length; i++) {
    // 252 = 7 × 36, so taking bytes below it keeps every character equally likely.
    let b = bytes ? bytes[i] : Math.floor(Math.random() * 252);
    while (b >= 252) b = c.getRandomValues(new Uint8Array(1))[0];
    out.push(ID_CHARS[b % 36]);
  }
  return out.join("");
};
