// Draft variant definitions. Each variant is drafted in one or more "waves":
// a wave is a fresh face-up card line plus the snake pick-order for that line.
// `waves(n)` returns an array of waves: { cards, order } where order is an
// array of 0-based player indices (the pick sequence for that line).
export const DRAFT_VARIANTS = {
  standard: {
    label: "Standard (3–6 players)",
    minPlayers: 3,
    maxPlayers: 6,
    teamSize: 4,
    // Two snake drafts, each from its own line of 2× players cards. The second
    // draft starts one seat to the left (rulebook: "repeat, starting with the
    // player to the left of the start player").
    waves: (n) => {
      const fwd = Array.from({ length: n }, (_, i) => i);
      const rev = [...fwd].reverse();
      const snake1 = [...fwd, ...rev];
      const snake2 = snake1.map((i) => (i + 1) % n);
      return [
        { cards: n * 2, order: snake1 },
        { cards: n * 2, order: snake2 },
      ];
    },
  },
  two_player: {
    label: "2-player variant",
    minPlayers: 2,
    maxPlayers: 2,
    teamSize: 8,
    // Two lines of 8, each drafted ABBAABBA (4 each per line) → 8 each.
    waves: () => {
      const abbaabba = [0, 1, 1, 0, 0, 1, 1, 0];
      return [
        { cards: 8, order: abbaabba },
        { cards: 8, order: abbaabba },
      ];
    },
  },
  three_double: {
    label: "3-player double-racer",
    minPlayers: 3,
    maxPlayers: 3,
    teamSize: 8,
    // Four lines of 6, each drafted as a single snake (ABC CBA = 2 each),
    // rotating who drafts first each round → 8 each.
    waves: () => {
      const n = 3;
      return Array.from({ length: 4 }, (_, round) => {
        const fwd = Array.from({ length: n }, (_, i) => (i + round) % n);
        const rev = [...fwd].reverse();
        return { cards: 6, order: [...fwd, ...rev] };
      });
    },
  },
};
