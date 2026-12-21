// The one place the app reads and writes this phone's own saved data
// (window.storage with shared = false). Shared keys — join codes, race
// snapshots and spectator bets — are not here: their JSON format is checked
// by firestore.rules, so they stay exactly as they are.
//
// Versioned documents. Saved races, the in-progress game ("app-session") and
// house rules carry a schema version `v`. A document saved before versions
// existed has none and counts as version 0. Reading always upgrades a
// document to the current version in memory, one step at a time; nothing is
// rewritten in storage just because it was read. The upgraded copy is only
// written the next time the app saves that document anyway.
//
// To change a document's shape (e.g. for an expansion):
//   1. add a step to the end of its list in UPGRADES — a pure function from
//      version N to N+1 that only adds or fills in fields, never drops data,
//      and is safe to run on a document that already has the new fields;
//   2. add a fixture of the old shape to tests/logic.test.mjs.
// The current version of each kind is the length of its list.
//
// A document from a newer build (e.g. restored from a backup made by an
// expansion build) is returned as it is, never downgraded.

export const KEYS = {
  session: "app-session",
  roster: "roster",
  bettorRoster: "bettor-roster",
  historyIndex: "history-index",
  houseRules: "house-rules",
  theme: "theme-preference",
  onboarding: "onboarding-seen",
  spectatorId: "spectator-id",
  spectatorName: "spectator-name",
  // Where "Set this game aside" (the crash screen) moves the game in
  // progress, so a game that keeps crashing the app can't trap it on reload.
  sessionSetAside: "app-session-set-aside",
};

export const raceKey = (id) => `race:${id}`;

const UPGRADES = {
  race: [
    // 0 → 1: races saved before December 2026 didn't record the board, and
    // both boards are 30 spaces, so it can't be worked out. null = unknown.
    (r) => ({ ...r, board: r.board ?? null }),
  ],
  session: [
    // 0 → 1: no change; the version is now recorded.
    (s) => ({ ...s }),
  ],
  houseRules: [
    // 0 → 1: no change; the version is now recorded.
    (h) => ({ ...h }),
  ],
};

export const SCHEMA_VERSIONS = Object.fromEntries(
  Object.entries(UPGRADES).map(([kind, steps]) => [kind, steps.length])
);

// Brings a document of the given kind up to the current version. Anything
// that isn't a plain object (missing, damaged) comes back unchanged.
export function upgrade(kind, doc) {
  const steps = UPGRADES[kind];
  if (!steps) throw new Error(`unknown document kind: ${kind}`);
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return doc;
  const from = Number.isInteger(doc.v) && doc.v >= 0 ? doc.v : 0;
  if (from >= steps.length) return doc;
  let out = doc;
  for (let i = from; i < steps.length; i++) out = steps[i](out);
  return { ...out, v: steps.length };
}

// For documents spread into React state: upgraded, without the version field.
export function upgradeWithoutVersion(kind, doc) {
  const up = upgrade(kind, doc);
  if (!up || typeof up !== "object" || Array.isArray(up)) return up;
  const { v, ...rest } = up; // eslint-disable-line no-unused-vars
  return rest;
}

// ---- Plain reads and writes ----------------------------------------------
// Reads that fail (no storage, damaged JSON) give the fallback. Writes return
// the storage promise, so callers decide whether a failure matters.

export async function loadText(key, fallback = null) {
  try {
    const r = await window.storage.get(key, false);
    return r ? r.value : fallback;
  } catch (e) {
    return fallback;
  }
}

export async function loadJSON(key, fallback = null) {
  const text = await loadText(key, null);
  if (text == null) return fallback;
  try {
    return JSON.parse(text);
  } catch (e) {
    return fallback;
  }
}

// True if the key holds anything. Unlike loadText, a storage error throws.
export async function hasKey(key) {
  return !!(await window.storage.get(key, false));
}

export const saveText = (key, text) => window.storage.set(key, text, false);
export const saveJSON = (key, value) => window.storage.set(key, JSON.stringify(value), false);
export const removeKey = (key) => window.storage.delete(key, false);

// ---- Saved races -----------------------------------------------------------

export async function loadHistoryIndex() {
  const ids = await loadJSON(KEYS.historyIndex, []);
  return Array.isArray(ids) ? ids : [];
}

export const saveHistoryIndex = (ids) => saveJSON(KEYS.historyIndex, ids);

// One saved race, upgraded; null if it's missing or damaged.
export async function loadRace(id) {
  const r = await loadJSON(raceKey(id), null);
  return r && typeof r === "object" ? upgrade("race", r) : null;
}

// Races in the order given, skipping missing or damaged ones.
export async function loadRaces(ids) {
  const out = [];
  for (const id of ids) {
    const r = await loadRace(id);
    if (r) out.push(r);
  }
  return out;
}

// Saved as written, upgraded first so it always carries the current version.
export const saveRace = (record) => saveJSON(raceKey(record.id), upgrade("race", record));
export const deleteRace = (id) => removeKey(raceKey(id));

// ---- The in-progress game and house rules ---------------------------------

export async function loadSession() {
  const s = await loadJSON(KEYS.session, null);
  return s && typeof s === "object" ? upgradeWithoutVersion("session", s) : null;
}

// `snapshot` is the plain state object; the version is added here.
export const serializeSession = (snapshot) =>
  JSON.stringify({ ...snapshot, v: SCHEMA_VERSIONS.session });
export const saveSessionText = (serialized) => saveText(KEYS.session, serialized);

// Crash recovery: keep a copy of the game in progress under another key, then
// remove it, so the app opens fresh. Nothing is deleted for good.
export async function setAsideSession() {
  const text = await loadText(KEYS.session, null);
  if (text != null) await saveText(KEYS.sessionSetAside, text);
  await removeKey(KEYS.session);
}

export async function loadHouseRules() {
  const h = await loadJSON(KEYS.houseRules, null);
  return h && typeof h === "object" ? upgradeWithoutVersion("houseRules", h) : null;
}

export const saveHouseRules = (rules) =>
  saveJSON(KEYS.houseRules, { ...rules, v: SCHEMA_VERSIONS.houseRules });
