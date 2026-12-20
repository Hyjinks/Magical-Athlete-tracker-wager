// Race history views, worked out from saved race records (no UI, no storage).
// Records come newest first, as the History tab loads them.
//
// A record (see saveToHistory in App): { id, date, board ("mild" | "wild" |
// null for races saved before December 2026), sessionId, racers: [{ name,
// player }], finishOrder: [names], winner, placements: [{ name, player,
// place, points }], results: [{ name, staked, payout, net }] }. Older records
// can be missing any of the optional parts, so everything here copes.

export const BOARD_NAMES = { mild: "Mild Mile", wild: "Wild Wilds" };

// Which races a History filter shows: "all", "session" (this game night),
// "mild" or "wild". Races that didn't record a board never match a board.
export function filterRaces(records, filter, sessionId) {
  if (filter === "session") return sessionId ? records.filter((r) => r.sessionId === sessionId) : records;
  if (filter === "mild" || filter === "wild") return records.filter((r) => r.board === filter);
  return records;
}

// How many races didn't record their board (shown next to a board filter).
export const racesWithoutBoard = (records) => records.filter((r) => !r.board).length;

const round2 = (n) => Math.round(n * 100) / 100;

// One racer across the given races: { name, entered, wins, seconds, winRate,
// bestStreak, players, recent }. `recent` is newest first: { id, date,
// board, place (1, 2 or null), player }.
export function racerProfile(records, name) {
  const recent = [];
  const players = [];
  let wins = 0;
  let seconds = 0;
  for (const r of records) {
    const entry = (r.racers || []).find((x) => x.name === name);
    if (!entry) continue;
    const order = r.finishOrder || [];
    const place = r.winner === name || order[0] === name ? 1 : order[1] === name ? 2 : null;
    if (place === 1) wins += 1;
    if (place === 2) seconds += 1;
    const player = (entry.player || "").trim();
    if (player && !players.includes(player)) players.push(player);
    recent.push({ id: r.id, date: r.date, board: r.board || null, place, player });
  }
  // Longest run of wins, oldest race first.
  let bestStreak = 0;
  let run = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    run = recent[i].place === 1 ? run + 1 : 0;
    if (run > bestStreak) bestStreak = run;
  }
  const entered = recent.length;
  return { name, entered, wins, seconds, winRate: entered ? wins / entered : 0, bestStreak, players, recent };
}

// One bettor across the given races: { name, races, staked, payout, net,
// best, recent }. `best` is their biggest single payout ({ payout, date,
// winner }) or null; `recent` is newest first: { id, date, winner, staked,
// payout, net }.
export function bettorProfile(records, name) {
  const recent = [];
  let staked = 0;
  let payout = 0;
  let net = 0;
  let best = null;
  for (const r of records) {
    const res = (r.results || []).find((x) => x.name === name);
    if (!res) continue;
    const row = {
      id: r.id,
      date: r.date,
      winner: r.winner || "",
      staked: res.staked || 0,
      payout: res.payout || 0,
      net: res.net || 0,
    };
    staked += row.staked;
    payout += row.payout;
    net += row.net;
    if (row.payout > 0 && (!best || row.payout > best.payout)) {
      best = { payout: row.payout, date: r.date, winner: row.winner };
    }
    recent.push(row);
  }
  return { name, races: recent.length, staked: round2(staked), payout: round2(payout), net: round2(net), best, recent };
}
