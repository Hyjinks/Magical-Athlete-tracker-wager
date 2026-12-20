// Shared storage: the data the host's phone and spectators' phones see
// together (window.storage with shared = true). In the web app this is Cloud
// Firestore; on claude.ai the artifact host provides it.
//
// Three kinds of shared key, and firestore.rules accepts no others:
//   join:<4-digit code>          which game a code belongs to
//   race:<token>                 the host's race snapshot (JSON from App)
//   bet:<token>:<raceId>:<id>    one spectator bet (JSON from betValue())
// The rules check the snapshot's first two keys and a bet's exact format, so
// this file only moves values around; it never builds or changes them.
//
// Reads return the storage result as it is ({ value, stale, pending } or
// null), because callers need `stale` and `pending` (see CLAUDE.md,
// "Spectator betting"). Writes return the storage promise.

export const joinKey = (pin) => `join:${pin}`;
export const raceSnapshotKey = (token) => `race:${token}`;
export const betKey = (token, raceId, id) => `bet:${token}:${raceId}:${id}`;
export const betsPrefix = (token, raceId) => (raceId == null ? `bet:${token}:` : `bet:${token}:${raceId}:`);

export const getShared = (key) => window.storage.get(key, true);
export const setShared = (key, value) => window.storage.set(key, value, true);
export const deleteShared = (key) => window.storage.delete(key, true);
export const listShared = (prefix) => window.storage.list(prefix, true);

// Deletes every shared key under a prefix — best effort, fire-and-forget.
// Used to sweep spectator bet records and stale snapshots that would
// otherwise sit in shared storage forever with nothing left to read them.
export async function clearSharedUnder(prefix) {
  try {
    const listRes = await listShared(prefix);
    const keys = (listRes && listRes.keys) || [];
    await Promise.all(keys.map((k) => deleteShared(k).catch(() => {})));
  } catch (e) {
    // best effort
  }
}

// Sweep a finished session's shared data. Bets go first and the snapshot
// last: in the web app, the rules let the host delete spectators' bets
// only while the host still owns that session's snapshot.
export async function endSharedSession(token, pin) {
  if (pin) {
    await setShared(joinKey(pin), JSON.stringify({ pin, token, active: false })).catch(() => {});
  }
  if (!token) return;
  await clearSharedUnder(betsPrefix(token));
  await deleteShared(raceSnapshotKey(token)).catch(() => {});
}

// Spectators find a game by its 4-digit code: each game has its own shared
// record `join:<code>` pointing at its session token, so two hosts (two
// tables, or last week's game) never fight over one code.
// Picks a code nobody else is using right now and claims it. Returns the
// code, or null if shared storage can't be reached.
export async function claimJoinCode(token) {
  for (let i = 0; i < 6; i++) {
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    try {
      const existing = await getShared(joinKey(pin));
      if (existing) {
        const s = JSON.parse(existing.value);
        if (s.active && s.token !== token) continue; // someone else's live game
      }
      await setShared(joinKey(pin), JSON.stringify({ pin, token, active: true }));
      return pin;
    } catch (e) {
      // taken a moment ago, or no connection — try another code
    }
  }
  return null;
}
