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
  // Bets with no phone id (typed on the host, or an older app) aren't checked.
  assert.equal(spectatorBetProblem(b("Mary", undefined), names), null);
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
