import { PALETTE, uid } from "./racers.js";

export const emptyRacer = (i) => ({
  id: uid(),
  name: "",
  player: "",
  notes: "",
  color: PALETTE[i % PALETTE.length],
  position: 0,
  finished: false,
  place: null,
  tripped: false,
});

// Both boards run Start (space 0) to the finish line (space 30): 29 numbered
// spaces in between. Mild Mile prints distance markers at 5/10/15/20/25.
export const STANDARD_TRACK_LENGTH = 30;

// Wild Wilds effect spaces, numbered in the direction of travel (Start = 0).
// Arrows move the racer that many spaces in the arrow's direction: positive is
// toward the finish, negative is back toward Start. A racer that stops on one
// gets a prompt (SpaceEffectPrompt) so nothing on the physical board is missed.
//   star  — take a bronze 1 point chip
//   trip  — skip the next main move
//   arrow — a separate move, never part of the main move
const WILD_WILDS_SPACES = {
  1: { type: "star", chips: 1 },
  5: { type: "trip" },
  7: { type: "arrow", delta: 3 },
  11: { type: "arrow", delta: 1 },
  13: { type: "star", chips: 1 },
  16: { type: "arrow", delta: -4 },
  17: { type: "trip" },
  23: { type: "arrow", delta: 2 },
  24: { type: "arrow", delta: -2 },
  26: { type: "trip" },
};

// The effect on a space for the chosen track, or null. Mild Mile has none.
export const spaceEffectFor = (trackName, position) =>
  trackName === "wild" ? WILD_WILDS_SPACES[position] || null : null;

// ---- small browser helpers (all fail soft: a missing API never breaks a tap) ----
