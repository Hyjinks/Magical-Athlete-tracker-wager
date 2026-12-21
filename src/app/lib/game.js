// ---------------------------------------------------------------------------
// Dice roller — a faithful JS port of the Backgammon Galaxy `DiceRoller`
// Elixir library (DiceRoller.CryptoRandom). MIT licensed.
//
// It uses the Web Crypto API (crypto.getRandomValues), the browser equivalent
// of Erlang's :crypto.strong_rand_bytes/1, and reproduces the same unbiased
// rejection-sampling: a random byte 0–255 is rejected when >= 252 (since
// 252 = 42*6, keeping the modulo perfectly uniform) and otherwise mapped to
// 1–6 via (byte % 6) + 1. roll(true) re-rolls until the two dice differ, the
// library's "exclude doubles" mode used for Backgammon match starts.
// ---------------------------------------------------------------------------
export function rollSingleDie() {
  const buf = new Uint8Array(1);
  // Loop rather than recurse (same logic, no stack growth on the rare reject).
  for (;;) {
    crypto.getRandomValues(buf);
    const randByte = buf[0];
    if (randByte < 252) {
      return (randByte % 6) + 1;
    }
    // randByte >= 252 would bias the distribution — draw again.
  }
}

export function rollDice(excludeDoubles = false) {
  if (!excludeDoubles) {
    return [rollSingleDie(), rollSingleDie()];
  }
  for (;;) {
    const a = rollSingleDie();
    const b = rollSingleDie();
    if (a !== b) return [a, b];
  }
}

// Place ("finishes in the top 2") odds, derived from the posted win odds —
// no second roll needed. Compresses the win multiplier toward 1x, since
// placing is always an easier bet to win than winning outright, so it always
// pays out less than the win odds for the same racer.
export function placeOddsFor(winOdds) {
  if (!winOdds) return 0;
  return Math.round((1 + (winOdds - 1) * 0.4) * 20) / 20;
}

// What one bet pays back, stake included, once the race is decided: a win bet
// on the winner pays the win odds, a place bet on either of the top two pays
// the place odds, anything else pays 0. The host's settlement and the
// spectator's own "You won" line both use this, so they can't disagree.
export function betPayout(bet, odds, winnerId, runnerUpId) {
  if (!bet || !winnerId) return 0;
  const isWin = (bet.betType || "win") === "win";
  const hit = isWin
    ? bet.racerId === winnerId
    : bet.racerId === winnerId || (runnerUpId != null && bet.racerId === runnerUpId);
  if (!hit) return 0;
  const winOdds = (odds && odds[bet.racerId]) || 0;
  return bet.amount * (isWin ? winOdds : placeOddsFor(winOdds));
}

// Aggregates career stats from every saved race record — win rates, streaks,
// and betting performance across the app's whole lifetime, not just one
// session. Pure function of the records array so it's easy to reason about
// and test in isolation.
export function computeCareerStats(records) {
  // historyIndex (and so `records`) is newest-first; reverse for streaks,
  // which need to walk each racer's appearances in the order they happened.
  const chronological = [...records].reverse();

  const racerStats = {}; // name -> { entered, wins }
  const bettorNet = {}; // bettor name -> cumulative net across all history
  let biggestPayout = null; // { name, payout, date }
  const streakCounters = {}; // racer name -> current running streak
  let longestStreak = null; // { name, length }

  chronological.forEach((r) => {
    (r.racers || []).forEach((racer) => {
      const name = racer.name;
      if (!racerStats[name]) racerStats[name] = { entered: 0, wins: 0 };
      racerStats[name].entered += 1;
      const won = r.winner === name;
      if (won) racerStats[name].wins += 1;
      streakCounters[name] = won ? (streakCounters[name] || 0) + 1 : 0;
      if (won && (!longestStreak || streakCounters[name] > longestStreak.length)) {
        longestStreak = { name, length: streakCounters[name] };
      }
    });
    (r.results || []).forEach((res) => {
      bettorNet[res.name] = (bettorNet[res.name] || 0) + (res.net || 0);
      if (res.payout > 0 && (!biggestPayout || res.payout > biggestPayout.payout)) {
        biggestPayout = { name: res.name, payout: res.payout, date: r.date };
      }
    });
  });

  const racerList = Object.entries(racerStats)
    .map(([name, s]) => ({
      name,
      entered: s.entered,
      wins: s.wins,
      winRate: s.entered > 0 ? s.wins / s.entered : 0,
    }))
    .sort((a, b) => b.winRate - a.winRate || b.wins - a.wins);

  const bettorList = Object.entries(bettorNet)
    .map(([name, net]) => ({ name, net: Math.round(net * 100) / 100 }))
    .sort((a, b) => b.net - a.net);

  return { totalRaces: records.length, racerList, bettorList, biggestPayout, longestStreak };
}

// The podium when the host ends a race early ("End race & settle bets").
// Racers who crossed the line keep their places. Any slot still open goes to
// the furthest-along racer who has actually moved off Start; racers still on
// Start never get a place, so ending before anyone moves awards nothing.
// When racers are level on a space that decides a place (who's 1st and who's
// 2nd, or who gets the last slot), nothing is guessed: `tie` names them and
// the host picks. Each pick is passed back in `picks`, in order, and the rest
// is worked out again.
// Returns { order: [racerId…] (at most `slots`), tie: null | { place, position, ids } }.
export function earlyPodium(racers, finishOrder = [], picks = [], slots = 2) {
  const known = new Set(racers.map((r) => r.id));
  const order = finishOrder.filter((id) => known.has(id)).slice(0, slots);
  for (const id of picks) {
    if (order.length < slots && known.has(id) && !order.includes(id)) order.push(id);
  }
  const rest = racers
    .filter((r) => !order.includes(r.id) && r.position > 0)
    .sort((a, b) => b.position - a.position);
  let i = 0;
  while (order.length < slots && i < rest.length) {
    const position = rest[i].position;
    const level = rest.filter((r) => r.position === position);
    if (level.length > 1) {
      return { order, tie: { place: order.length + 1, position, ids: level.map((r) => r.id) } };
    }
    order.push(rest[i].id);
    i += 1;
  }
  return { order, tie: null };
}

// A bet amount someone typed, as a number, or null if it isn't a real stake:
// blank, not a plain number ("12abc", "1e400"), zero or less, or over `max`.
// Rounded to cents.
export function parseStake(text, max) {
  const s = String(text ?? "").trim();
  if (!/^\d*\.?\d+$/.test(s) && !/^\d+\.$/.test(s)) return null;
  const n = Math.round(Number(s) * 100) / 100;
  if (!Number.isFinite(n) || n <= 0 || n > max) return null;
  return n;
}
