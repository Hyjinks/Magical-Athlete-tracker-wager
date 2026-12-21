// Unit tests for the app's pure game logic (payouts and the like).
//   node --test tests/logic.test.mjs   (part of npm test)
//
// The app is one JSX file, so it's bundled with esbuild first and its named
// exports are imported from the bundle. Nothing renders here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = await build({
  entryPoints: [join(root, "magical-athlete-tracker.jsx")],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  logLevel: "silent",
  jsx: "transform",
});
const dir = mkdtempSync(join(tmpdir(), "ma-logic-"));
const file = join(dir, "app.mjs");
writeFileSync(file, out.outputFiles[0].text);
const app = await import(pathToFileURL(file).href);
rmSync(dir, { recursive: true, force: true });

const { betPayout, placeOddsFor, nameKey, spectatorBetProblem, betValue, MAX_BET, planRestore, BACKUP_FORMAT } = app;
const { RACERS, RACER_SETS, normalizeOwnedSets, racerPool, suggestRacers } = app;
const { uid, setAsideSession, KEYS } = app;

test("place odds sit between 1x and the win odds", () => {
  assert.equal(placeOddsFor(0), 0);
  assert.equal(placeOddsFor(undefined), 0);
  assert.equal(placeOddsFor(1), 1);
  assert.equal(placeOddsFor(3), 1.8);
  assert.equal(placeOddsFor(6), 3);
  for (const w of [1.5, 2, 4.25, 9]) {
    const p = placeOddsFor(w);
    assert.ok(p >= 1 && p <= w, `place ${p} for win ${w}`);
  }
});

test("bet payouts", () => {
  const odds = { hare: 3, egg: 6, banana: 2 };
  const win = (racerId, amount = 10) => ({ racerId, amount, betType: "win" });
  const place = (racerId, amount = 10) => ({ racerId, amount, betType: "place" });

  // Win bets pay only on the winner, stake included.
  assert.equal(betPayout(win("hare"), odds, "hare", "egg"), 30);
  assert.equal(betPayout(win("egg"), odds, "hare", "egg"), 0);
  // Place bets pay on 1st or 2nd, at the place odds.
  assert.equal(betPayout(place("hare"), odds, "hare", "egg"), 18);
  assert.equal(betPayout(place("egg"), odds, "hare", "egg"), 30);
  assert.equal(betPayout(place("banana"), odds, "hare", "egg"), 0);
  // Old saved bets have no betType: they're win bets.
  assert.equal(betPayout({ racerId: "hare", amount: 5 }, odds, "hare", "egg"), 15);
  // No result yet, no second place yet, or no odds for that racer: nothing.
  assert.equal(betPayout(win("hare"), odds, undefined, undefined), 0);
  assert.equal(betPayout(place("egg"), odds, "hare", undefined), 0);
  assert.equal(betPayout(win("mystery"), odds, "mystery", "egg"), 0);
  assert.equal(betPayout(null, odds, "hare", "egg"), 0);
});

test("names match ignoring case and spaces", () => {
  assert.equal(nameKey("  Mary  "), "mary");
  assert.equal(nameKey("Mary   B"), "mary b");
  assert.equal(nameKey(undefined), "");
});

test("a spectator's bet under another phone's name is turned down", () => {
  const names = { mary: "phone1" };
  const b = (bettorName, bettorId) => ({ bettorName, bettorId, racerId: "hare", amount: 10, betType: "win" });
  assert.equal(spectatorBetProblem(b("mary", "phone1"), names), null);
  assert.equal(spectatorBetProblem(b("MARY ", "phone2"), names), "name");
  assert.equal(spectatorBetProblem(b("Mary B", "phone2"), names), null);
  // A bet with no phone id didn't come from a spectator's app: turned down,
  // even under a free name. (Host-typed bets never go through this check.)
  assert.equal(spectatorBetProblem(b("Mary", undefined), names), "name");
  assert.equal(spectatorBetProblem(b("Nobody yet", undefined), names), "name");
  assert.equal(spectatorBetProblem(b("Nobody yet", ""), names), "name");
});

test("a bet is always stored the same way, so a retry is an exact overwrite", () => {
  const b = { id: "b1", raceId: "r1", bettorName: "Mary", bettorId: "p1", racerId: "hare", amount: 10, betType: "win", state: "sending" };
  assert.equal(betValue(b), betValue({ ...b, state: "placed" }));
  assert.deepEqual(JSON.parse(betValue(b)), { id: "b1", bettorName: "Mary", bettorId: "p1", racerId: "hare", amount: 10, betType: "win" });
});

test("the host turns down late or nonsensical bets", () => {
  const ok = { bettorName: "Gran", bettorId: "p1", racerId: "hare", amount: 10, betType: "win" };
  const odds = { hare: 3 };
  assert.equal(spectatorBetProblem(ok, {}, { open: true, odds }), null);
  assert.equal(spectatorBetProblem(ok, {}, { open: false, odds }), "closed");
  assert.equal(spectatorBetProblem({ ...ok, racerId: "egg" }, {}, { odds }), "invalid");
  for (const amount of [0, -5, NaN, Infinity, "10", MAX_BET + 1]) {
    assert.equal(spectatorBetProblem({ ...ok, amount }, {}, { odds }), "invalid", `amount ${amount}`);
  }
  assert.equal(spectatorBetProblem({ ...ok, amount: MAX_BET }, {}, { odds }), null);
  assert.equal(spectatorBetProblem({ ...ok, betType: "each-way" }, {}, { odds }), "invalid");
  assert.equal(spectatorBetProblem({ ...ok, betType: undefined }, {}, { odds }), null); // older app: a win bet
});

test("restoring a backup merges races in, newest first, without losing any", () => {
  const backup = (races, settings = {}) => ({ format: BACKUP_FORMAT, version: 1, races, settings });
  const race = (id, date) => ({ id, date, winner: "Hare" });
  const here = [
    { id: "b", date: "2026-10-03T10:00:00Z" },
    { id: "a", date: "2026-10-01T10:00:00Z" },
  ];
  const plan = planRestore(backup([race("c", "2026-10-02T10:00:00Z"), race("a", "2026-10-01T10:00:00Z")]), here);
  assert.deepEqual(plan.index, ["b", "c", "a"]);
  assert.deepEqual(plan.writes.map((r) => r.id), ["c"]);
  assert.equal(plan.added, 1);
  assert.equal(plan.alreadyHere, 1);
  assert.deepEqual(plan.deletes, []);

  // Restoring the same file again adds nothing
  const again = planRestore(backup([race("c", "2026-10-02T10:00:00Z")]), [...here, { id: "c", date: "2026-10-02T10:00:00Z" }]);
  assert.equal(again.added, 0);
  assert.equal(again.alreadyHere, 1);

  // Settings only fill gaps
  const s = planRestore(backup([], { roster: "[1]", "house-rules": "{}" }), [], { roster: true });
  assert.deepEqual(s.settings, { "house-rules": "{}" });

  // Bad records are skipped; the newest 100 are kept
  const many = Array.from({ length: 105 }, (_, i) => race(`r${i}`, `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`));
  const capped = planRestore(backup([...many, { id: "bad id!", date: "x" }, null]), []);
  assert.equal(capped.index.length, 100);

  for (const notBackup of [null, {}, { format: "something-else", version: 1, races: [] }, { format: BACKUP_FORMAT, version: 2, races: [] }]) {
    assert.throws(() => planRestore(notBackup, []), /not-a-backup/);
  }
});

// ---- Versioned saved data (src/app/services/storage.js) ----
// Fixtures are copies of what the app saved before versions existed, so an
// upgrade step that loses or changes old data fails here first.
const {
  SCHEMA_VERSIONS,
  upgrade,
  loadRace,
  saveRace,
  loadSession,
  serializeSession,
  loadHouseRules,
  saveHouseRules,
} = app;

const OLD_RACE = Object.freeze({
  id: "k3j9x2",
  date: "2026-11-28T19:42:10.000Z",
  trackLength: 30,
  sessionId: "s8f2",
  racers: [
    { name: "Romantic", player: "Adam", color: "#E5402A" },
    { name: "Hare", player: "Gran", color: "#2A6FE5" },
  ],
  finishOrder: ["Hare", "Romantic"],
  winner: "Hare",
  placements: { Hare: 1, Romantic: 2 },
  bonuses: [],
  totalPool: 40,
  results: [{ name: "Gran", staked: 20, payout: 38.5, net: 18.5 }],
});
// An older, sparser record (no session, no placements).
const OLDER_RACE = Object.freeze({ id: "a1", date: "2026-08-02T18:00:00Z", racers: [{ name: "Hare" }], winner: "Hare" });

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: async (k) => (data.has(k) ? { key: k, value: data.get(k) } : null),
    set: async (k, v) => {
      data.set(k, v);
      return { key: k, value: v };
    },
    delete: async (k) => data.delete(k),
    list: async (p) => ({ keys: [...data.keys()].filter((k) => k.startsWith(p)) }),
  };
}

test("upgrading an old saved race keeps every field and adds the version", () => {
  for (const old of [OLD_RACE, OLDER_RACE]) {
    const up = upgrade("race", old);
    for (const [k, v] of Object.entries(old)) assert.deepEqual(up[k], v, `${k} kept`);
    assert.equal(up.v, SCHEMA_VERSIONS.race);
    assert.equal(up.board, null); // old races didn't record the board
  }
  assert.ok(!("v" in OLD_RACE), "the original isn't changed");
});

test("upgrading is safe to repeat and leaves new data alone", () => {
  const once = upgrade("race", OLD_RACE);
  assert.deepEqual(upgrade("race", once), once);
  const fresh = upgrade("race", { ...OLD_RACE, board: "wild" });
  assert.equal(fresh.board, "wild");
  // From a newer build: returned as it is, never downgraded
  const future = { ...OLD_RACE, v: SCHEMA_VERSIONS.race + 1, somethingNew: [1] };
  assert.equal(upgrade("race", future), future);
  // Damaged or missing data comes back unchanged
  for (const junk of [null, undefined, "x", 3, [1]]) assert.deepEqual(upgrade("race", junk), junk);
  assert.throws(() => upgrade("nope", {}), /unknown document kind/);
});

test("saved races, the game in progress and house rules round-trip through storage", async () => {
  const store = fakeStorage({
    "race:k3j9x2": JSON.stringify(OLD_RACE),
    "race:broken": "{not json",
    "app-session": JSON.stringify({ mode: "host", status: "racing", trackName: "wild" }),
    "house-rules": JSON.stringify({ bettingEnabled: false }),
  });
  globalThis.window = { storage: store };
  try {
    // Reading upgrades in memory but doesn't rewrite storage
    const race = await loadRace("k3j9x2");
    assert.equal(race.winner, "Hare");
    assert.equal(race.v, SCHEMA_VERSIONS.race);
    assert.equal(store.data.get("race:k3j9x2"), JSON.stringify(OLD_RACE));
    assert.equal(await loadRace("broken"), null);
    assert.equal(await loadRace("missing"), null);

    // Saving writes the current version
    await saveRace({ ...OLD_RACE, id: "new1", board: "mild" });
    const saved = JSON.parse(store.data.get("race:new1"));
    assert.equal(saved.v, SCHEMA_VERSIONS.race);
    assert.equal(saved.board, "mild");

    // Session and house rules come back without the version field, so it
    // never ends up in React state; saving adds it back.
    const session = await loadSession();
    assert.deepEqual(session, { mode: "host", status: "racing", trackName: "wild" });
    assert.equal(JSON.parse(serializeSession(session)).v, SCHEMA_VERSIONS.session);
    assert.deepEqual(await loadHouseRules(), { bettingEnabled: false });
    await saveHouseRules({ bettingEnabled: true });
    assert.deepEqual(JSON.parse(store.data.get("house-rules")), { bettingEnabled: true, v: SCHEMA_VERSIONS.houseRules });
    assert.deepEqual(await loadHouseRules(), { bettingEnabled: true });

    // Nothing saved yet, or storage failing: defaults
    globalThis.window = { storage: fakeStorage() };
    assert.equal(await loadSession(), null);
    assert.equal(await loadHouseRules(), null);
    globalThis.window = { storage: { get: async () => { throw new Error("offline"); } } };
    assert.equal(await loadRace("k3j9x2"), null);
    assert.equal(await loadSession(), null);
  } finally {
    delete globalThis.window;
  }
});

// ---- Race history views (src/app/lib/history.js) ----
const { filterRaces, racerProfile, bettorProfile, racesWithoutBoard } = app;

// Newest first, as the History tab loads them.
const HISTORY = [
  { id: "r4", date: "2026-12-20T20:00:00Z", board: "wild", sessionId: "s2", racers: [{ name: "Hare", player: "Adam" }, { name: "Egg", player: "Ann" }], finishOrder: ["Hare", "Egg"], winner: "Hare", results: [{ name: "Gran", staked: 10, payout: 25, net: 15 }] },
  { id: "r3", date: "2026-12-20T19:00:00Z", board: "mild", sessionId: "s2", racers: [{ name: "Hare", player: "Ann" }, { name: "Egg", player: "Adam" }], finishOrder: ["Hare", "Egg"], winner: "Hare", results: [{ name: "Gran", staked: 10, payout: 0, net: -10 }, { name: "Bob", staked: 5, payout: 12.5, net: 7.5 }] },
  { id: "r2", date: "2026-12-01T19:00:00Z", board: "wild", sessionId: "s1", racers: [{ name: "Hare", player: "Adam" }, { name: "Egg" }, { name: "Banana" }], finishOrder: ["Egg", "Banana"], winner: "Egg", results: [] },
  // Saved before boards were recorded, and sparse
  { id: "r1", date: "2026-11-01T19:00:00Z", board: null, racers: [{ name: "Hare" }], winner: "Hare" },
];

test("history filters: all, this game night, each board", () => {
  assert.deepEqual(filterRaces(HISTORY, "all", "s2").map((r) => r.id), ["r4", "r3", "r2", "r1"]);
  assert.deepEqual(filterRaces(HISTORY, "session", "s2").map((r) => r.id), ["r4", "r3"]);
  assert.equal(filterRaces(HISTORY, "session", null).length, 4); // no game on: everything
  assert.deepEqual(filterRaces(HISTORY, "wild").map((r) => r.id), ["r4", "r2"]);
  assert.deepEqual(filterRaces(HISTORY, "mild").map((r) => r.id), ["r3"]);
  assert.equal(racesWithoutBoard(HISTORY), 1);
});

test("a racer's page: wins, seconds, best run, who raced them", () => {
  const hare = racerProfile(HISTORY, "Hare");
  assert.equal(hare.entered, 4);
  assert.equal(hare.wins, 3);
  assert.equal(hare.seconds, 0);
  assert.equal(hare.bestStreak, 2); // r3, r4 (r2 broke the run after r1)
  assert.deepEqual(hare.players, ["Adam", "Ann"]);
  assert.deepEqual(hare.recent.map((r) => [r.id, r.place]), [["r4", 1], ["r3", 1], ["r2", null], ["r1", 1]]);
  const egg = racerProfile(HISTORY, "Egg");
  assert.deepEqual([egg.entered, egg.wins, egg.seconds], [3, 1, 2]);
  assert.equal(racerProfile(HISTORY, "Nobody").entered, 0);
  assert.equal(racerProfile(HISTORY, "Nobody").winRate, 0);
});

test("a bettor's page: totals, net and biggest win", () => {
  const gran = bettorProfile(HISTORY, "Gran");
  assert.deepEqual([gran.races, gran.staked, gran.payout, gran.net], [2, 20, 25, 5]);
  assert.deepEqual(gran.best, { payout: 25, date: "2026-12-20T20:00:00Z", winner: "Hare" });
  assert.deepEqual(gran.recent.map((r) => r.net), [15, -10]);
  const bob = bettorProfile(HISTORY, "Bob");
  assert.equal(bob.net, 7.5);
  assert.equal(bettorProfile(HISTORY, "Nobody").best, null);
});

test("every racer belongs to a known set; the base game has 36", () => {
  const ids = new Set(RACER_SETS.map((s) => s.id));
  for (const r of RACERS) assert.ok(ids.has(r.set), `${r.name} is in ${r.set}`);
  assert.equal(RACERS.filter((r) => r.set === "base").length, 36);
  assert.equal(new Set(RACERS.map((r) => r.name)).size, RACERS.length, "no duplicate names");
});

test("owned sets: unknown ids dropped, never empty, base by default", () => {
  assert.deepEqual(normalizeOwnedSets(undefined), ["base"]);
  assert.deepEqual(normalizeOwnedSets([]), ["base"]);
  assert.deepEqual(normalizeOwnedSets(["nope"]), ["base"]);
  assert.deepEqual(normalizeOwnedSets(["second-wind", "second-wind"]), ["second-wind"]);
});

test("the racer pool only offers owned sets' racers", () => {
  // A made-up expansion racer, only to test the structure.
  const racers = [{ name: "Alchemist", set: "base" }, { name: "Test Placeholder", set: "second-wind" }];
  assert.deepEqual(racerPool(["base"], racers).map((r) => r.name), ["Alchemist"]);
  assert.deepEqual(racerPool(["second-wind"], racers).map((r) => r.name), ["Test Placeholder"]);
  assert.deepEqual(racerPool(["second-wind", "base"], racers).map((r) => r.name), ["Alchemist", "Test Placeholder"]);
  const names = racerPool(["base"], racers).map((r) => r.name);
  assert.deepEqual(suggestRacers("test", undefined, 4, names).matches, []);
  assert.deepEqual(suggestRacers("alc", undefined, 4, names).matches, ["Alchemist"]);
});

// ---- Audit fixes (Dec 2026) -------------------------------------------------

test("ids are 12 random letters/digits, as the Firestore rules expect", () => {
  const seen = new Set();
  for (let i = 0; i < 5000; i++) {
    const id = uid();
    assert.match(id, /^[a-z0-9]{12}$/);
    seen.add(id);
  }
  assert.equal(seen.size, 5000);
});

test("setting a game aside keeps a copy and clears the game in progress", async () => {
  const store = new Map([[KEYS.session, '{"mode":"host","racers":[null]}']]);
  globalThis.window = {
    storage: {
      get: async (k) => (store.has(k) ? { key: k, value: store.get(k) } : null),
      set: async (k, v) => void store.set(k, v),
      delete: async (k) => void store.delete(k),
    },
  };
  await setAsideSession();
  assert.equal(store.has(KEYS.session), false);
  assert.equal(store.get(KEYS.sessionSetAside), '{"mode":"host","racers":[null]}');
  delete globalThis.window;
});

test("ending a race early: who places", () => {
  const { earlyPodium } = app;
  const r = (id, position) => ({ id, position });

  // Nobody has left Start: no places at all (not roster order).
  assert.deepEqual(earlyPodium([r("a", 0), r("b", 0), r("c", 0)], []), { order: [], tie: null });

  // Furthest along takes 1st and 2nd; racers on Start never place.
  assert.deepEqual(earlyPodium([r("a", 3), r("b", 9), r("c", 0)], []).order, ["b", "a"]);
  assert.deepEqual(earlyPodium([r("a", 0), r("b", 4), r("c", 0)], []).order, ["b"]);

  // Someone who crossed keeps 1st; 2nd comes from the rest.
  assert.deepEqual(earlyPodium([r("a", 30), r("b", 12), r("c", 20)], ["a"]).order, ["a", "c"]);
  // A crossed racer who's no longer in the race is dropped.
  assert.deepEqual(earlyPodium([r("b", 12), r("c", 20)], ["gone"]).order, ["c", "b"]);

  // Level for 2nd: the host decides.
  const tie2 = earlyPodium([r("a", 30), r("b", 12), r("c", 12)], ["a"]);
  assert.deepEqual(tie2, { order: ["a"], tie: { place: 2, position: 12, ids: ["b", "c"] } });
  assert.deepEqual(earlyPodium([r("a", 30), r("b", 12), r("c", 12)], ["a"], ["c"]).order, ["a", "c"]);

  // Level for 1st: decides gold vs silver, so it's asked too, then 2nd follows.
  const tie1 = earlyPodium([r("a", 15), r("b", 15), r("c", 2)], []);
  assert.equal(tie1.tie.place, 1);
  assert.deepEqual(tie1.tie.ids, ["a", "b"]);
  assert.deepEqual(earlyPodium([r("a", 15), r("b", 15), r("c", 2)], [], ["b"]), { order: ["b", "a"], tie: null });

  // Three level for 1st: two picks in turn.
  const three = [r("a", 8), r("b", 8), r("c", 8)];
  assert.equal(earlyPodium(three, [], ["c"]).tie.place, 2);
  assert.deepEqual(earlyPodium(three, [], ["c"]).tie.ids, ["a", "b"]);
  assert.deepEqual(earlyPodium(three, [], ["c", "a"]).order, ["c", "a"]);

  // A tie below the podium doesn't matter.
  assert.deepEqual(earlyPodium([r("a", 20), r("b", 10), r("c", 5), r("d", 5)], []), { order: ["a", "b"], tie: null });
});

test("bet amounts typed into the forms", () => {
  const { parseStake } = app;
  assert.equal(parseStake("10", MAX_BET), 10);
  assert.equal(parseStake(" 2.5 ", MAX_BET), 2.5);
  assert.equal(parseStake(".5", MAX_BET), 0.5);
  assert.equal(parseStake("3.", MAX_BET), 3);
  assert.equal(parseStake("1.256", MAX_BET), 1.26); // rounded to cents
  assert.equal(parseStake(String(MAX_BET), MAX_BET), MAX_BET);
  for (const bad of ["", "  ", "0", "0.00", "-5", "12abc", "1e400", "1e3", "Infinity", "NaN", "abc", String(MAX_BET + 1), null, undefined]) {
    assert.equal(parseStake(bad, MAX_BET), null, `rejects ${JSON.stringify(bad)}`);
  }
});
