// Smoke test for both builds of the app:
//   artifact — dist/magical-athlete.html (the claude.ai artifact), opened from disk
//   web      — dist-web/ (the hosted web app), served locally over http
//
//   npm run build && npm test          # both
//   npm test -- --only=web             # just one
//
// Opens each in headless Chromium at phone size and plays through the main
// flows. Fails on any failed check or any JavaScript error / console error.
// Phone-screen screenshots of every tab land in test-results/<target>/ —
// compare them with the previous run before publishing a layout change.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname } from "node:path";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT_PAGE = join(root, "dist", "magical-athlete.html");
const WEB_DIR = join(root, "dist-web");
const SHOTS_ROOT = join(root, "test-results");
const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7);
const TARGETS = ["artifact", "web"].filter((t) => !only || t === only);
// Set per target before each run of the suite.
let PAGE_URL = "";
let SHOTS = SHOTS_ROOT;

// iPhones zoom the page when a text field under 16px is tapped. Fixed in
// October 2026 — kept strict so it can't come back.
const STRICT_INPUT_FONT = true;

for (const [target, path] of [["artifact", ARTIFACT_PAGE], ["web", join(WEB_DIR, "index.html")]]) {
  if (TARGETS.includes(target) && !existsSync(path)) {
    console.error(`${path} not found — run \`npm run build\` first.`);
    process.exit(1);
  }
}

// Minimal static server for dist-web (unknown paths fall back to index.html,
// like Firebase Hosting's rewrite).
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json", ".svg": "image/svg+xml" };
function serveWeb() {
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = join(WEB_DIR, urlPath === "/" ? "index.html" : urlPath);
    if (!file.startsWith(WEB_DIR) || !existsSync(file) || statSync(file).isDirectory()) file = join(WEB_DIR, "index.html");
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

let failures = 0;
const warnings = [];
const pass = (msg) => console.log(`  ✓ ${msg}`);
const check = (ok, msg) => {
  if (ok) pass(msg);
  else {
    failures++;
    console.log(`  ✖ ${msg}`);
  }
};

rmSync(SHOTS_ROOT, { recursive: true, force: true });

const browser = await chromium.launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});

// A fresh phone-sized page with no saved data. Google Fonts are stubbed so the
// test runs offline without a network error in the console.
// Service workers are off by default: once installed, the web app's service
// worker fetches Google Fonts itself, past the offline stub below. The
// installable-app checks turn it on deliberately.
// The web app keeps shared keys (join codes, race, bets) in Firestore. The test
// has no internet, so by default it keeps them on the device instead
// (sharedBackend "local"), and two pages in one context play host and
// spectator. "firebase" runs the real Firestore code with Google's servers
// unreachable, to check the app copes.
async function openApp({ serviceWorkers = "block", sharedBackend = "local", reducedMotion = "no-preference" } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, serviceWorkers, reducedMotion });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" })
  );
  // Firebase's servers (sign-in and Firestore) are unreachable in the test.
  await ctx.route(/(firestore|identitytoolkit|securetoken|firebaseinstallations)\.googleapis\.com|firebaseapp\.com/, (route) =>
    route.abort()
  );
  await ctx.addInitScript((backend) => {
    window.__MA_SHARED_BACKEND__ = backend;
  }, sharedBackend);
  // Stand-in Wake Lock API that records what the app asks for.
  await ctx.addInitScript(() => {
    window.__wakeLog = [];
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async (type) => {
          window.__wakeLog.push(`request:${type}`);
          const lock = { released: false, release: async () => { lock.released = true; window.__wakeLog.push("release"); } };
          return lock;
        },
      },
    });
  });
  const errors = [];
  const page = await openPage(ctx, PAGE_URL, errors);
  return { ctx, page, errors };
}

// Another page in the same context (shares the device's storage).
// `phone` gives the page its own spectator phone id, and starts it without
// the previous page's saved spectator game — a second phone in the same browser.
async function openPage(ctx, url, errors, { phone } = {}) {
  const page = await ctx.newPage();
  if (phone) {
    await page.addInitScript((id) => {
      window.__MA_SPECTATOR_ID__ = id;
      if (!sessionStorage.getItem("ma-test-started")) {
        sessionStorage.setItem("ma-test-started", "1");
        localStorage.removeItem("ma:spectator-session");
        localStorage.removeItem("ma:spectator-bets");
      }
    }, phone);
  }
  page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console error: ${m.text()}`);
  });
  await page.goto(url);
  await page.waitForSelector("#root *", { timeout: 10000 });
  await page.waitForTimeout(400);
  return page;
}

// Click the first button/label whose visible text matches `re`. Clicks are
// forced so a still-running animation never blocks the test.
async function tap(page, re, wait = 250) {
  const all = page.locator("button, [role=button], label");
  const texts = await all.evaluateAll((els) => els.map((el) => (el.innerText || "").replace(/\s+/g, " ").trim()));
  const i = texts.findIndex((t) => re.test(t));
  if (i < 0) throw new Error(`No button matching ${re}. Buttons: ${texts.filter(Boolean).slice(0, 40).join(" | ")}`);
  // Scrolled to the middle first, so the fixed tab bar can't be on top of it.
  await all.nth(i).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await all.nth(i).click({ force: true });
  await page.waitForTimeout(wait);
}
const hasButton = async (page, re) =>
  (await page.locator("button").evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, " ").trim()))).some((t) => re.test(t));
const bodyText = async (page) => (await page.innerText("body")).replace(/\s+/g, " ");

// Racer rows on the Track tab read like "1 HareAdamTheir turn 5/30lead".
async function positions(page) {
  const rows = await page.locator("button").evaluateAll((els) =>
    els.map((el) => el.innerText.replace(/\s+/g, " ").trim()).filter((t) => /\d+\/30/.test(t))
  );
  const out = {};
  for (const r of rows) {
    const m = r.match(/(Hare|Banana|Egg).*?(\d+)\/30/);
    if (m) out[m[1]] = Number(m[2]);
  }
  return out;
}

// Open every tab that isn't locked (most are locked mid-race), check it fits the
// phone width and nothing hides behind the tab bar, and save phone-screen
// screenshots as test-results/<stage>-<tab>-top.png / -bottom.png.
async function visitTabs(page, stage) {
  for (const tab of ["Racers", "Betting", "Track", "Dice", "History"]) {
    const button = page.locator("button", { hasText: new RegExp(`^${tab}$`) }).first();
    if (await button.isDisabled()) continue;
    await button.click({ force: true });
    await page.waitForTimeout(500);
    // Phone-screen shots (not full-page, which draws the fixed tab bar mid-page):
    // one at the top of the tab and one scrolled to the bottom.
    await page.screenshot({ path: join(SHOTS, `${stage}-${tab.toLowerCase()}-top.png`) });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(150);
    await page.screenshot({ path: join(SHOTS, `${stage}-${tab.toLowerCase()}-bottom.png`) });
    await page.evaluate(() => window.scrollTo(0, 0));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 0, `${stage}: ${tab} tab fits the phone width${overflow > 0 ? ` (${overflow}px too wide)` : ""}`);
    // Scrolled to the very bottom, the last card must end above the tab bar.
    const hidden = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const nav = document.querySelector('nav[aria-label="Sections"]');
      const main = nav && nav.previousElementSibling ? nav.parentElement : null;
      if (!nav || !main) return 0;
      const navTop = nav.getBoundingClientRect().top;
      const lastBottom = Math.max(...[...main.children].filter((el) => el !== nav).map((el) => el.getBoundingClientRect().bottom));
      return Math.max(0, Math.round(lastBottom - navTop));
    });
    check(hidden === 0, `${stage}: bottom of ${tab} isn't hidden behind the tab bar${hidden ? ` (${hidden}px covered)` : ""}`);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
}

// With Reduce Motion on, the ticket doesn't flip, so one tap goes straight in.
async function startHosting(page, { reducedMotion = false } = {}) {
  await tap(page, /^Skip$/).catch(() => {}); // first-run tips, if shown
  await tap(page, /Let's race/, 600); // the ticket flips
  if (!reducedMotion) await tap(page, /Let's race/, 1200);
}

// Host with three racers, odds posted and spectator betting on. Returns the join code.
async function hostWithSpectators(host) {
  await startHosting(host);
  await tap(host, /^Add racer$/);
  const players = host.locator('input[placeholder="Who is racing?"]');
  const names = host.locator('input[placeholder^="Racer"]');
  for (const [i, [p, r]] of [["Adam", "Hare"], ["Ann", "Banana"], ["Ari", "Egg"]].entries()) {
    await players.nth(i).fill(p);
    await names.nth(i).fill(r);
    await host.keyboard.press("Escape");
  }
  await tap(host, /^Betting$/, 400);
  await tap(host, /Post odds/, 400);
  await tap(host, /Enable spectator betting/, 800);
  return host.evaluate(() => {
    const b = [...document.querySelectorAll("button[aria-label^='Join code']")][0];
    return b ? b.innerText.replace(/\D/g, "").slice(0, 4) : null;
  });
}

async function setUpRace(page, track, opts) {
  await startHosting(page, opts);
  await tap(page, track === "wild" ? /^Wild Wilds/ : /^Mild Mile/);
  await tap(page, /^Add racer$/);
  const players = page.locator('input[placeholder="Who is racing?"]');
  const names = page.locator('input[placeholder^="Racer"]');
  const field = [
    ["Adam", "Hare"],
    ["Ann", "Banana"],
    ["Ari", "Egg"],
  ];
  for (let i = 0; i < field.length; i++) {
    await players.nth(i).fill(field[i][0]);
    await names.nth(i).fill(field[i][1]);
    await page.keyboard.press("Escape");
  }
  await tap(page, /^Lock roster/, 800);
  await tap(page, /^Got it$/).catch(() => {}); // race tip, if shown
}

async function suite(target) {
  // ---------------------------------------------------------------------------
  console.log("\nLanding");
  {
    const { ctx, page, errors } = await openApp();
    const text = await bodyText(page);
    check(/Host a game/.test(text), "landing shows Host a game");
    check(await hasButton(page, /^Join$/), "landing shows Join");
    // The first-visit flag wipe must not leave the page wider than the phone
    // (Chrome on Android then zooms the whole page out).
    await page.waitForTimeout(2500);
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    check(widths[0] <= widths[1], `after the flag wipe the page is no wider than the phone (${widths[0]} vs ${widths[1]}px)`);
    check(errors.length === 0, `no errors on load${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nEnding a race early: no guessed winners, ties asked, calling off");
  {
    const { ctx, page, errors } = await openApp();
    await setUpRace(page, "mild");
    const rowFor = async (name) =>
      (await page.locator("button").evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, " ").trim()))).find(
        (t) => new RegExp(name).test(t) && /\d+\/30/.test(t)
      ) || "";
    check(!(await hasButton(page, /End race/)), "before anyone moves there's no End race (nothing to settle)");
    check(await hasButton(page, /Call off this race/), "Call off this race is offered");

    // Hare and Banana both reach 4; Egg stays on Start.
    await tap(page, /^\+4$/);
    await tap(page, /^(✓ )?Next turn →/);
    await tap(page, /^\+4$/);
    await tap(page, /^(✓ )?Next turn →/);
    await tap(page, /End race/, 300);
    await tap(page, /End race|Tap again to end/, 500);
    let text = await bodyText(page);
    check(/Who takes 1st\?/.test(text), "a tie for 1st asks the host");
    check(/Hare and Banana are level on space 4/.test(text), "the picker names the two level racers");
    check(!(await hasButton(page, /^Egg$/)), "Egg (still on Start) isn't offered a place");
    await tap(page, /^Back to the race$/, 300);
    check(!/Who takes 1st/.test(await bodyText(page)), "Back to the race closes the picker, race still on");
    check(await hasButton(page, /^(✓ )?Next turn →/), "…and the race carries on");
    // A move while the question is open makes it stale: it closes.
    await tap(page, /End race/, 300);
    await tap(page, /End race|Tap again to end/, 500);
    await tap(page, /^Undo:/, 500); // the hand-off to Egg: board unchanged, question stands
    check(/Who takes 1st/.test(await bodyText(page)), "undoing a hand-off leaves the tie question open");
    await tap(page, /^Undo:/, 500); // Banana's +4: the board changed
    check(!/Who takes 1st/.test(await bodyText(page)), "undoing a move closes the now-stale tie question");
    await tap(page, /^\+4$/);
    await tap(page, /^(✓ )?Next turn →/);

    await tap(page, /End race/, 300);
    await tap(page, /End race|Tap again to end/, 500);
    await tap(page, /^Banana$/, 600);
    await tap(page, /^Track$/, 500);
    check(/1st/.test(await rowFor("Banana")) && /2nd/.test(await rowFor("Hare")), "host's pick takes 1st, the other level racer 2nd");
    check(!/1st|2nd/.test(await rowFor("Egg")), "Egg doesn't place");
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await openApp();
    await setUpRace(page, "mild");
    await tap(page, /^\+3$/);
    // Storage breaks mid-race: the host is told, and the save is retried.
    await page.evaluate(() => {
      const real = window.storage.set;
      window.__restoreSet = () => (window.storage.set = real);
      window.storage.set = (k, v, shared) => (shared ? real(k, v, shared) : Promise.reject(new Error("full")));
    });
    await tap(page, /^\+1$/, 1500);
    check(/couldn't save the game just now/.test(await bodyText(page)), "a failed save warns the host");
    await page.evaluate(() => window.__restoreSet());
    await page.waitForTimeout(6000);
    check(!/couldn't save the game just now/.test(await bodyText(page)), "the warning goes once a retry saves");
    await tap(page, /Call off this race/, 300);
    await tap(page, /Call off this race|Tap again: no result/, 600);
    check(await hasButton(page, /^Lock roster/), "calling off goes back to setup (Lock roster shows again)");
    await tap(page, /^Lock roster/, 800);
    await tap(page, /^Got it$/).catch(() => {});
    const pos = await positions(page);
    check(pos.Hare === 0 && pos.Banana === 0 && pos.Egg === 0, "racing again after calling off starts everyone on Start");
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  console.log("\nWild Wilds race: track spaces, trip skip, undo");
  {
    const { ctx, page, errors } = await openApp();
    await setUpRace(page, "wild");
    let pos = await positions(page);
    check(pos.Hare === 0 && pos.Banana === 0 && pos.Egg === 0, "race starts with everyone on Start");
    check((await page.evaluate(() => window.__wakeLog)).includes("request:screen"), "screen wake lock requested when the race starts");

    // Bottom tab bar: pinned to the bottom, big tabs, and never covering the race buttons
    const bar = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Sections"]');
      if (!nav) return null;
      const r = nav.getBoundingClientRect();
      const tabs = [...nav.querySelectorAll("button")].map((b) => b.getBoundingClientRect().height);
      const next = [...document.querySelectorAll("button")].find((b) => /Next turn/.test(b.innerText));
      return { bottom: r.bottom, top: r.top, vh: window.innerHeight, tabs, nextBottom: next ? next.getBoundingClientRect().bottom : null };
    });
    check(bar && Math.abs(bar.bottom - bar.vh) <= 1, "tab bar is pinned to the bottom of the screen");
    check(bar && bar.tabs.length === 5 && bar.tabs.every((h) => h >= 56), `tabs are at least 56px tall (${bar ? bar.tabs.map(Math.round).join(", ") : "no bar"})`);
    check(bar && bar.nextBottom !== null && bar.nextBottom <= bar.top, "Next turn button sits above the tab bar");

    // Hare → space 5 (trip)
    await tap(page, /^\+5$/);
    check(/Trip space · 5/i.test(await bodyText(page)), "landing on 5 prompts a trip");
    await tap(page, /mark as tripped/);
    check(/Tripped/.test(await bodyText(page)), "Hare is marked tripped");

    // Banana → space 1 (star)
    await tap(page, /^(✓ )?Next turn →/);
    await tap(page, /^\+1$/);
    check(/Star space · 1/i.test(await bodyText(page)), "landing on 1 prompts a star chip");
    await tap(page, /Got the chip/);

    // Egg → 6, then → 7 (arrow forward 3 → 10)
    await tap(page, /^(✓ )?Next turn →/);
    await tap(page, /^\+6$/);
    check(!/space · 6/i.test(await bodyText(page)), "plain space 6 has no prompt");
    await tap(page, /^\+1$/);
    check(/Arrow space · 7/i.test(await bodyText(page)), "landing on 7 prompts an arrow");
    await tap(page, /^Move forward 3/);
    pos = await positions(page);
    check(pos.Egg === 10, `arrow moves Egg to 10 (got ${pos.Egg})`);

    // Back to Hare, who is tripped and must skip
    await tap(page, /^(✓ )?Next turn →/, 400);
    check(/Tripped: skip main move/i.test(await bodyText(page)), "tripped Hare is prompted to skip");
    await tap(page, /Done — next turn/, 400);
    check(!/Tripped/.test((await positions(page), await bodyText(page))), "Hare stands back up after skipping");

    // Undo steps back across turns: the skip, then each hand-off, then moves.
    const undoLabel = async () =>
      (await page.locator("button").evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, " ").trim()))).find((t) =>
        /^Undo:/.test(t)
      ) || "";
    const turnOf = async () => {
      const rows = await page.locator("button").evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, " ").trim()));
      const row = rows.find((t) => /\d+\/30/.test(t) && /Their turn/.test(t));
      return row ? (row.match(/(Hare|Banana|Egg)/) || [])[1] : null;
    };
    const hareTripped = async () => {
      const rows = await page.locator("button").evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, " ").trim()));
      return rows.some((t) => /Hare/.test(t) && /\d+\/30/.test(t) && /Tripped/i.test(t));
    };

    check(/Hare's skip/.test(await undoLabel()), `Undo offers Hare's skip first ("${await undoLabel()}")`);
    await tap(page, /^Undo:/, 400);
    check((await turnOf()) === "Hare" && (await hareTripped()), "undoing the skip: Hare's turn again, tripped");
    check(!/Tripped: skip main move/i.test(await bodyText(page)), "undoing the skip doesn't re-open the prompt");

    // Passing the turn from a tripped Hare who hasn't moved counts as the skip.
    await tap(page, /^(✓ )?Next turn →/, 400);
    check((await turnOf()) === "Banana" && !(await hareTripped()), "Next turn from tripped Hare: Banana's turn, Hare stands up");

    check(/Next turn \(Banana\)/.test(await undoLabel()), `Undo offers that hand-off ("${await undoLabel()}")`);
    await tap(page, /^Undo:/, 400);
    check((await turnOf()) === "Hare" && (await hareTripped()), "undoing it: Hare's turn, tripped again");

    check(/Next turn \(Hare\)/.test(await undoLabel()), `then the hand-off to Hare ("${await undoLabel()}")`);
    await tap(page, /^Undo:/, 400);
    pos = await positions(page);
    check((await turnOf()) === "Egg" && pos.Egg === 10, `back to Egg's turn, Egg still on 10 (turn: ${await turnOf()}, Egg ${pos.Egg})`);

    check(/Egg \+3/.test(await undoLabel()), `then Egg's arrow move ("${await undoLabel()}")`);
    await tap(page, /^Undo:/, 400);
    pos = await positions(page);
    check(pos.Egg === 7 && (await turnOf()) === "Egg", `undo puts Egg back on 7, still Egg's turn (got ${pos.Egg})`);

    // Tabs open mid-race fit the phone and render without errors
    await visitTabs(page, "race");
    await tap(page, /^Track$/, 400);

    // Finish: Hare and Banana cross, which ends the race
    for (const name of ["Hare", "Banana"]) {
      // Tapping a row toggles it open/closed; the active racer's row is already open.
      const row = new RegExp(`^\\d+ (🎲 )?${name}`);
      await tap(page, row, 300);
      if ((await page.locator('input[placeholder="0–30"]').count()) === 0) await tap(page, row, 300);
      await page.locator('input[placeholder="0–30"]').first().fill("30");
      await tap(page, /^Go$/, 500);
    }
    await page.waitForTimeout(400);
    const text = await bodyText(page);
    check(/Race finished/i.test(text), "race ends when the 2nd racer crosses");
    check((await page.evaluate(() => window.__wakeLog)).includes("release"), "wake lock released when the race ends");
    check(/1st/.test(text) && /2nd/.test(text), "1st and 2nd places shown");

    // Saved game survives a reload
    await page.reload();
    await page.waitForSelector("#root *");
    await page.waitForTimeout(600);
    check(/Continue/i.test(await bodyText(page)), "after reload, landing offers to continue the saved game");

    check(errors.length === 0, `no errors during the race${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nMild Mile race");
  {
    const { ctx, page, errors } = await openApp();
    await setUpRace(page, "mild");
    await tap(page, /^\+5$/);
    check(!/space · 5/i.test(await bodyText(page)), "Mild Mile has no space prompts");
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nReduce Motion (macOS / Windows accessibility setting)");
  {
    // Anything still looping or lasting longer than a blink, from CSS animations
    // and transitions alike.
    const motion = (page) =>
      page.evaluate(() =>
        document
          .getAnimations()
          .map((a) => ({ name: a.animationName || a.transitionProperty || "?", ms: a.effect.getComputedTiming().endTime }))
          .filter((x) => x.ms > 1)
          .map((x) => `${x.name}${x.ms === Infinity ? " (loops)" : ` (${Math.round(x.ms)}ms)`}`)
      );

    // Control: with the setting off the landing screen does loop (otherwise the
    // checks below would pass for the wrong reason).
    {
      const { ctx, page } = await openApp();
      const found = await motion(page);
      check(found.some((x) => x.includes("(loops)")), "control: without Reduce Motion the landing screen animates");
      await ctx.close();
    }

    const { ctx, page, errors } = await openApp({ reducedMotion: "reduce" });
    let found = await motion(page);
    check(found.length === 0, `landing: nothing animates${found.length ? ` — ${[...new Set(found)].join(", ")}` : ""}`);

    await setUpRace(page, "wild", { reducedMotion: true });
    await tap(page, /^\+5$/);
    check(/Trip space · 5/i.test(await bodyText(page)), "race still works: landing on 5 prompts a trip");
    await tap(page, /mark as tripped/);
    await tap(page, /^(✓ )?Next turn →/);
    await tap(page, /^\+1$/);
    await page.waitForTimeout(300);
    found = await motion(page);
    check(found.length === 0, `race: nothing animates, even the Next turn cue${found.length ? ` — ${[...new Set(found)].join(", ")}` : ""}`);
    // The pulse is the cue that a move is done; with motion off it stays lit
    // (a second, glow-coloured shadow) instead of pulsing.
    const cue = await page.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((el) => /^✓ Next turn/.test(el.innerText.trim()));
      if (!b) return null;
      const s = getComputedStyle(b);
      return { animation: s.animationName, shadows: (s.boxShadow.match(/rgb/g) || []).length };
    });
    check(cue && cue.animation === "none" && cue.shadows >= 2, `Next turn keeps a steady glow as its cue${cue ? "" : " (button not found)"}`);

    // Dice: the result appears at once, with no flickering faces. (A pending
    // space prompt blocks the tabs, so dismiss the star prompt first.)
    await tap(page, /Got the chip/);
    await tap(page, /^Dice$/, 300);
    await tap(page, /^Roll dice$/, 60);
    const total = await bodyText(page);
    check(/Total \d+/.test(total), "dice: the result shows immediately, no tumble");
    check((await motion(page)).length === 0, "dice: nothing animates");

    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nDraft roll-off");
  {
    const { ctx, page, errors } = await openApp();
    await startHosting(page);
    await tap(page, /^Run a draft$/, 600);
    await tap(page, /^Got it$/).catch(() => {});
    check(!(await hasButton(page, /^Roll off/)) || (await page.locator("button", { hasText: /^Roll off/ }).isDisabled()),
      "roll-off waits until players and races are chosen");
    await tap(page, /^3 ?✓?$/); // players
    const labels = await page.locator("button").evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, "")));
    await page.locator("button").nth(labels.lastIndexOf("2✓")).click({ force: true }); // races
    await page.waitForTimeout(200);
    await tap(page, /^Roll off/, 600);
    for (let i = 0; i < 3; i++) await tap(page, /^Roll$/, 50);
    check(await page.locator("button", { hasText: /^Confirm order$/ }).isDisabled(), "Confirm order is disabled while dice are rolling");
    await page.waitForTimeout(3000);
    const rolls = await page.locator('[role="status"]').evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    const values = rolls.map((l) => Number((l || "").match(/rolled (\d)/)?.[1])).filter(Boolean);
    check(values.length === 3 && values.every((v) => v >= 1 && v <= 6), `all three dice land on 1–6 (${values.join(", ")})`);
    await page.screenshot({ path: join(SHOTS, "draft-rolloff.png") });
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nDraft line 2: picked racers line up");
  {
    // The pills under each player (racers banked from line 1, and this line's
    // tappable picks) once came out misaligned — text stuck to the top of
    // stretched pills. Drive a 2-player draft into line 2 and measure them.
    const { ctx, page, errors } = await openApp();
    await startHosting(page);
    await tap(page, /^Run a draft$/, 600);
    await tap(page, /^Got it$/).catch(() => {});
    await tap(page, /^2-player variant/);
    await tap(page, /^Roll off/, 600);
    // Two dice tie often: confirming a tie asks the tied players to roll
    // again, so roll and confirm until the card entry appears.
    for (let attempt = 0; attempt < 8; attempt++) {
      while (await hasButton(page, /^Roll$/)) await tap(page, /^Roll$/, 50);
      await page.waitForTimeout(3200);
      await tap(page, /^(Confirm order|Resolve tie)$/, 600);
      if (await page.locator('input[placeholder="Card 1"]').count()) break;
    }
    const lines = [
      ["Alchemist", "Baba Yaga", "Blimp", "Coach", "Cheerleader", "Banana", "Centaur", "Copycat"],
      ["Duelist", "Heckler", "Genius", "Legs", "Lovable Loser", "Huge Baby", "Gunk", "Flip Flop"],
    ];
    for (const [li, names] of lines.entries()) {
      await tap(page, /^Got it$/).catch(() => {});
      for (let i = 0; i < 8; i++) {
        await page.locator(`input[placeholder="Card ${i + 1}"]`).fill(names[i]);
        await page.keyboard.press("Escape");
      }
      await tap(page, /^Start picking$/, 500);
      await tap(page, /^Got it$/).catch(() => {});
      for (let k = 0; k < (li === 0 ? 8 : 3); k++) {
        const texts = await page.locator("button").evaluateAll((els) => els.map((el) => el.innerText.trim()));
        const pick = texts.find((t) => names.includes(t));
        await tap(page, new RegExp(`^${pick}$`), 300);
      }
    }
    check(/Line 2\/2/.test(await bodyText(page)), "draft reaches line 2");
    const pills = await page.evaluate(() =>
      // The pills are the items in each player's row, under the "redo the
      // draft" hint (for a button, the pill drawn inside it if there is one).
      [...document.querySelectorAll("p")]
        .filter((p) => /redo the draft from that pick/.test(p.innerText))
        .flatMap((p) => [...p.nextElementSibling.querySelectorAll(":scope > div > div > *")])
        .map((item) => (item.tagName === "BUTTON" && item.firstElementChild?.tagName === "SPAN" ? item.firstElementChild : item))
        .map((el) => {
        const r = el.getBoundingClientRect();
        // Where the text actually sits inside the pill.
        const range = document.createRange();
        range.selectNodeContents(el);
        const t = range.getBoundingClientRect();
        return { name: el.innerText.trim(), h: r.height, mid: r.top + r.height / 2, textMid: t.top + t.height / 2 };
      })
    );
    check(pills.length === 11, `8 banked and 3 current picks all shown (${pills.length})`);
    const tall = pills.filter((p) => p.h > 32);
    check(tall.length === 0, `pills keep their size${tall.length ? ` — stretched: ${tall.map((p) => `${p.name} ${p.h}px`).join(", ")}` : ""}`);
    const offCentre = pills.filter((p) => Math.abs(p.textMid - p.mid) > 3);
    check(offCentre.length === 0, `names are centred in their pills${offCentre.length ? ` — off: ${offCentre.map((p) => p.name).join(", ")}` : ""}`);
    // Pills on the same line share a centre line (banked next to tappable).
    const rows = new Map();
    for (const p of pills) {
      const key = [...rows.keys()].find((k) => Math.abs(k - p.mid) < 10) ?? p.mid;
      rows.set(key, [...(rows.get(key) || []), p]);
    }
    const ragged = [...rows.values()].filter((row) => Math.max(...row.map((p) => p.mid)) - Math.min(...row.map((p) => p.mid)) > 2);
    check(ragged.length === 0, "pills on the same line are level with each other");
    await page.screenshot({ path: join(SHOTS, "draft-line2.png") });
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nRacer sets (Settings) and the draft's racer list");
  {
    // Base is owned by default; Second Wind (expansion) is off. At least one
    // set stays on. Turning Second Wind on, before its names are listed, says
    // so in the draft's "Browse all racers" sheet.
    const { ctx, page, errors } = await openApp();
    await tap(page, /^Skip$/).catch(() => {});
    await page.locator('button[aria-label="Settings"]').click({ force: true });
    await page.waitForTimeout(200);
    const sw = (name) => page.locator(`button[role="switch"][aria-label="${name}"]`);
    check((await sw("Base game").getAttribute("aria-checked")) === "true", "Base game is on by default");
    check((await sw("Second Wind").getAttribute("aria-checked")) === "false", "Second Wind is off by default");
    await sw("Base game").click({ force: true });
    await page.waitForTimeout(150);
    check((await sw("Base game").getAttribute("aria-checked")) === "true", "the last set on can't be turned off");
    await sw("Second Wind").click({ force: true });
    await page.waitForTimeout(150);
    check((await sw("Second Wind").getAttribute("aria-checked")) === "true", "Second Wind turns on");
    await page.screenshot({ path: join(SHOTS, "settings-racer-sets.png"), fullPage: true });
    await page.reload();
    await page.waitForSelector("#root *", { timeout: 10000 });
    await page.waitForTimeout(500);
    await tap(page, /^Skip$/).catch(() => {});
    await page.locator('button[aria-label="Settings"]').click({ force: true });
    await page.waitForTimeout(200);
    check((await sw("Second Wind").getAttribute("aria-checked")) === "true", "owned sets are remembered after a reload");
    await page.locator('button[aria-label="Settings"]').click({ force: true });
    await startHosting(page);
    await tap(page, /^Run a draft$/, 600);
    await tap(page, /^Got it$/).catch(() => {});
    await tap(page, /^2-player variant/);
    await tap(page, /^Roll off/, 600);
    for (let attempt = 0; attempt < 8; attempt++) {
      while (await hasButton(page, /^Roll$/)) await tap(page, /^Roll$/, 50);
      await page.waitForTimeout(3200);
      await tap(page, /^(Confirm order|Resolve tie)$/, 600);
      if (await page.locator('input[placeholder="Card 1"]').count()) break;
    }
    await tap(page, /^Got it$/).catch(() => {});
    await tap(page, /^Browse all racers/, 300);
    const sheet = page.locator('[aria-label="Pick racers from the full list"]');
    const racerButtons = await sheet.locator("button[aria-pressed]").count();
    check(racerButtons === 36, `the list shows the 36 listed racers (${racerButtons})`);
    check(/Second Wind racers aren’t listed yet/.test(await sheet.innerText()), "the list says Second Wind names aren't in yet");
    await page.screenshot({ path: join(SHOTS, "draft-browse-sets.png") });
    await sheet.locator('input[aria-label="Search racers"]').fill("mouth");
    await page.waitForTimeout(150);
    check((await sheet.locator("button[aria-pressed]").count()) === 1, "search narrows the list");
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nSpectator joins with a code and bets from their own phone");
  {
    const { ctx, page: host, errors } = await openApp();
    await startHosting(host);
    await tap(host, /^Add racer$/);
    const players = host.locator('input[placeholder="Who is racing?"]');
    const names = host.locator('input[placeholder^="Racer"]');
    for (const [i, [p, r]] of [["Adam", "Hare"], ["Ann", "Banana"], ["Ari", "Egg"]].entries()) {
      await players.nth(i).fill(p);
      await names.nth(i).fill(r);
      await host.keyboard.press("Escape");
    }
    await tap(host, /^Betting$/, 400);
    await tap(host, /Post odds/, 400);
    await tap(host, /Enable spectator betting/, 800);
    const pin = await host.evaluate(() => {
      const b = [...document.querySelectorAll("button[aria-label^='Join code']")][0];
      return b ? b.innerText.replace(/\D/g, "").slice(0, 4) : null;
    });
    check(/^\d{4}$/.test(pin || ""), `host gets a 4-digit join code (${pin})`);
    const qrOk = await host.evaluate(() => {
      const el = document.querySelector('[role="img"][aria-label^="QR code"]');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return !!el.querySelector("svg") && r.width >= 180 && r.right <= window.innerWidth;
    });
    await host.screenshot({ path: join(SHOTS, "host-join-qr.png") });
    // The artifact test page is a file:// address, which can't be shared, so no QR there.
    if (target === "web") check(qrOk, "host sees a QR code for joining, sized to scan and inside the screen");
    else check(!qrOk, "no QR code when the page has no shareable address");
    const joinRecord = await host.evaluate((p) => localStorage.getItem(`ma-s:join:${p}`), pin);
    check(!!joinRecord && JSON.parse(joinRecord).active === true, "the code is claimed in shared storage for this game only");

    // A wrong code is turned away with a plain message
    const spec = await openPage(ctx, `${PAGE_URL}${PAGE_URL.includes("?") ? "&" : "?"}join=${pin === "1234" ? "4321" : "1234"}`, errors);
    await tap(spec, /^Skip$/).catch(() => {});
    check(
      (await spec.locator('input[placeholder="4-digit code"]').count()) === 0 && /joining game/i.test(await bodyText(spec)),
      "a link with a code asks only for a name",
    );
    const nameFont = await spec.locator('input[placeholder="Your name"]').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    check(nameFont >= 24, "the name field on a joining link is large");
    await spec.locator('input[placeholder="Your name"]').fill("Gran");
    await tap(spec, /^Join$/, 600);
    check(/no game with that code/i.test(await bodyText(spec)), "a wrong code says there's no game with that code");

    await spec.locator('input[placeholder="4-digit code"]').fill(pin);
    await tap(spec, /^Join$/, 1500);
    check(/Betting open/i.test(await bodyText(spec)), "spectator joins and sees betting open");
    await tap(spec, /^Got it$/).catch(() => {});
    await tap(spec, /^Banana/, 150);
    await tap(spec, /^10$/, 150);
    check(
      /You're betting 10 on Banana to win\. If Banana finishes 1st, you get [\d.,]+ back\./.test(await bodyText(spec)),
      "before betting, the spectator is told in plain words what they're betting and what it pays",
    );
    // Large, easy screen for older eyes: no text under 16px, nothing small to tap
    const small = await spec.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll("div.rounded-2xl.border-4 *")) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(el).visibility === "hidden") continue;
        const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (hasText && parseFloat(getComputedStyle(el).fontSize) < 16) bad.push(el.textContent.trim().slice(0, 30));
      }
      return bad;
    });
    check(small.length === 0, `spectator screen has no text under 16px${small.length ? ": " + small.slice(0, 5).join(" | ") : ""}`);
    const tiny = await spec.evaluate(() =>
      [...document.querySelectorAll("button")]
        .filter((b) => b.getBoundingClientRect().width && !b.disabled)
        .filter((b) => b.getBoundingClientRect().height < 48 || b.getBoundingClientRect().width < 48)
        .map((b) => (b.innerText || b.getAttribute("aria-label") || "").trim().slice(0, 20)),
    );
    check(tiny.length === 0, `spectator buttons are all at least 48px${tiny.length ? ": " + tiny.join(" | ") : ""}`);
    await spec.screenshot({ path: join(SHOTS, "spectator-bet-form.png"), fullPage: true });
    await tap(spec, /^Place bet$/, 600);
    check(/Your bets/i.test(await bodyText(spec)), "spectator's bet shows on their phone");
    await spec.screenshot({ path: join(SHOTS, "spectator-bet.png") });

    await host.waitForTimeout(4800); // the host checks for new bets every 4s
    check(/Gran/.test(await bodyText(host)), "the spectator's bet reaches the host");

    await tap(host, /Stop hosting spectator betting/, 800);
    await spec.waitForTimeout(4500);
    check(/Host closed betting/i.test(await bodyText(spec)), "spectator sees when the host stops spectator betting");
    const after = await host.evaluate((p) => localStorage.getItem(`ma-s:join:${p}`), pin);
    check(!!after && JSON.parse(after).active === false, "stopping frees the code for another game");

    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nSpectator sees the track and who is tripped");
  {
    const { ctx, page: host, errors } = await openApp();
    await startHosting(host);
    await tap(host, /^Wild Wilds/);
    await tap(host, /^Add racer$/);
    const players = host.locator('input[placeholder="Who is racing?"]');
    const names = host.locator('input[placeholder^="Racer"]');
    for (const [i, [p, r]] of [["Adam", "Hare"], ["Ann", "Banana"], ["Ari", "Egg"]].entries()) {
      await players.nth(i).fill(p);
      await names.nth(i).fill(r);
      await host.keyboard.press("Escape");
    }
    await tap(host, /^Betting$/, 400);
    await tap(host, /Post odds/, 400);
    await tap(host, /Enable spectator betting/, 800);
    const pin = await host.evaluate(() => {
      const b = [...document.querySelectorAll("button[aria-label^='Join code']")][0];
      return b ? b.innerText.replace(/\D/g, "").slice(0, 4) : null;
    });
    const spec = await openPage(ctx, `${PAGE_URL}${PAGE_URL.includes("?") ? "&" : "?"}join=${pin}`, errors);
    await tap(spec, /^Skip$/).catch(() => {});
    await spec.locator('input[placeholder="Your name"]').fill("Gran");
    await tap(spec, /^Join$/, 1500);
    await tap(spec, /^Got it$/).catch(() => {});
    check(/Track: Wild Wilds/.test(await bodyText(spec)), "spectator sees which track is being raced");

    // Gran bets 10 on Hare to place, before the race
    await tap(spec, /^Place \(top 2\)/, 150);
    await tap(spec, /^Hare/, 150);
    await tap(spec, /^10$/, 150);
    await tap(spec, /^Place bet$/, 600);
    check(/Bet placed: 10 on Hare/.test(await bodyText(spec)), "spectator gets a plain confirmation when a bet goes through");
    await host.waitForTimeout(4800);

    await tap(host, /^Racers$/, 400);
    await tap(host, /^Lock roster/, 800);
    await tap(host, /^Got it$/).catch(() => {});
    await tap(host, /^\+5$/); // Hare lands on a trip space
    await tap(host, /mark as tripped/);
    await spec.waitForTimeout(4800);
    check(/Tripped/.test(await bodyText(spec)), "spectator sees the racer who tripped");

    await spec.screenshot({ path: join(SHOTS, "spectator-tripped.png") });

    // Finish the race, save it, and the spectator sees their running total
    for (const name of ["Hare", "Banana"]) {
      const row = new RegExp(`^\\d+ (🎲 )?${name}`);
      await tap(host, row, 300);
      if ((await host.locator('input[placeholder="0–30"]').count()) === 0) await tap(host, row, 300);
      await host.locator('input[placeholder="0–30"]').first().fill("30");
      await tap(host, /^Go$/, 500);
    }
    await tap(host, /^Betting$/, 400);
    await tap(host, /^Got it$/).catch(() => {});
    await tap(host, /^Save result$/, 800);
    await spec.waitForTimeout(4800);
    const after = await bodyText(spec);
    check(/The race is finished\. You won/.test(after), "spectator is told plainly how their bet went");
    check(/Leaderboard/.test(after) && /Gran \(you\)/.test(after), "spectator sees the leaderboard with themselves marked");
    await spec.screenshot({ path: join(SHOTS, "spectator-finished.png") });
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nBack up and restore saved games");
  {
    const { ctx, page, errors } = await openApp();
    await setUpRace(page, "mild");
    for (const name of ["Banana", "Hare"]) {
      const row = new RegExp(`^\\d+ (🎲 )?${name}`);
      await tap(page, row, 300);
      if ((await page.locator('input[placeholder="0–30"]').count()) === 0) await tap(page, row, 300);
      await page.locator('input[placeholder="0–30"]').first().fill("30");
      await tap(page, /^Go$/, 500);
    }
    await tap(page, /^Betting$/, 400);
    await tap(page, /^Got it$/).catch(() => {});
    await tap(page, /^Save result$/, 800);
    await tap(page, /^History$/, 800);
    const [download] = await Promise.all([page.waitForEvent("download"), tap(page, /^Back up$/, 600)]);
    const file = join(SHOTS, "backup.json");
    await download.saveAs(file);
    const backup = JSON.parse(readFileSync(file, "utf8"));
    check(backup.format === "magical-athlete-backup" && backup.races.length === 1 && backup.races[0].winner === "Banana", "Back up saves a file with the saved race in it");
    check(/Backup of 1 saved race made/.test(await bodyText(page)), "and says so");
    check(backup.races[0].v === 1 && backup.races[0].board === "mild", "a saved race records its board and its schema version");

    // The phone forgets its history; the backup brings it back
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith("ma:race:") || k === "ma:history-index") localStorage.removeItem(k);
    });
    await page.reload();
    await page.waitForTimeout(800);
    await tap(page, /Continue your game|Let's race/, 1200);
    await tap(page, /Let's race/, 1200).catch(() => {});
    await tap(page, /^History$/, 800);
    check(/No saved races yet/.test(await bodyText(page)), "(history is gone)");
    await page.locator('input[type="file"]').setInputFiles(file);
    await page.waitForTimeout(1200);
    let text = await bodyText(page);
    check(/Added 1 race\./.test(text), "Restore says how many races it added");
    check(/Banana/.test(text) && !/No saved races yet/.test(text), "the restored race is back in the history");
    await page.locator('input[type="file"]').setInputFiles(file);
    await page.waitForTimeout(1200);
    check(/Added 0 races \(1 was already here\)/.test(await bodyText(page)), "restoring the same file twice adds nothing");
    await page.locator('input[type="file"]').setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from('{"hello":1}') });
    await page.waitForTimeout(800);
    check(/isn't a Magical Athlete backup/.test(await bodyText(page)), "a file that isn't a backup is refused, plainly");
    // A race saved before records had versions (no `v`, no `board`) still shows
    await page.evaluate(() => {
      const old = { id: "oldrace1", date: "2026-11-01T19:00:00.000Z", trackLength: 30, racers: [{ name: "Egg", player: "", color: "#E5402A" }, { name: "Hare", player: "", color: "#2A6FE5" }], finishOrder: ["Egg", "Hare"], winner: "Egg", totalPool: 0, results: [] };
      localStorage.setItem("ma:race:oldrace1", JSON.stringify(old));
      const idx = JSON.parse(localStorage.getItem("ma:history-index") || "[]");
      localStorage.setItem("ma:history-index", JSON.stringify([...idx, "oldrace1"]));
    });
    await page.reload();
    await page.waitForTimeout(800);
    await tap(page, /Continue your game|Let's race/, 1200);
    await tap(page, /Let's race/, 1200).catch(() => {});
    await tap(page, /^History$/, 800);
    text = await bodyText(page);
    check(/Egg/.test(text) && /Banana/.test(text), "a race saved before versions existed still shows in the history");
    check(!("v" in JSON.parse(await page.evaluate(() => localStorage.getItem("ma:race:oldrace1")))), "and opening it doesn't rewrite it");

    // Race history: board filters, and a racer's own page
    await tap(page, /^Mild Mile$/, 400);
    text = await bodyText(page);
    check(/Banana/.test(text) && !/Egg → Hare/.test(text) && /1 older race didn't record the board/.test(text), "the Mild Mile filter shows only Mild Mile races and says one older race has no board");
    await tap(page, /^Wild Wilds$/, 400);
    check(/No saved races match this filter/.test(await bodyText(page)), "a filter with no races says so");
    await tap(page, /^All$/, 400);
    await tap(page, /^Career stats/, 400);
    await page.screenshot({ path: join(SHOTS, "history-filter.png") });
    await tap(page, /^Banana/, 400);
    text = await bodyText(page);
    check(/Race by race/i.test(text) && /All races/.test(text) && /Won/.test(text), "tapping a racer in Career stats opens their page");
    await page.screenshot({ path: join(SHOTS, "history-racer.png") });
    await tap(page, /All races/, 400);
    check(/Race history/.test(await bodyText(page)) && !/Race by race/i.test(await bodyText(page)), "and back goes to all races");
    await page.screenshot({ path: join(SHOTS, "history-backup.png"), fullPage: true });
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nA spectator's phone keeps its place and its bets");
  {
    const { ctx, page: host, errors } = await openApp();
    const pin = await hostWithSpectators(host);
    const spec = await openPage(ctx, `${PAGE_URL}${PAGE_URL.includes("?") ? "&" : "?"}join=${pin}`, errors);
    await tap(spec, /^Skip$/).catch(() => {});
    await spec.locator('input[placeholder="Your name"]').fill("Gran");
    await tap(spec, /^Join$/, 1500);
    await tap(spec, /^Got it$/).catch(() => {});
    await tap(spec, /^Banana/, 150);
    await tap(spec, /^10$/, 150);
    await tap(spec, /^Place bet$/, 600);

    // Reload: straight back in, bet still listed
    await spec.reload();
    await spec.waitForTimeout(2500);
    let text = await bodyText(spec);
    check(/Hey, Gran/.test(text) && (await spec.locator('input[placeholder="Your name"]').count()) === 0, "after a reload the spectator is back in the game without retyping");
    check(/Your bets/.test(text) && /Banana/.test(text), "after a reload the spectator's bets are still listed");

    // Opened again from the start screen: the code is waiting, one tap goes back
    const fresh = await openPage(ctx, PAGE_URL, errors);
    await tap(fresh, /^Skip$/).catch(() => {});
    check(new RegExp(`Watching game ${pin} as Gran`).test(await bodyText(fresh)), "the start screen offers to go back to the game");
    await tap(fresh, /^Join$/, 2500);
    check(/Hey, Gran/.test(await bodyText(fresh)), "one tap on Join goes back in");
    await fresh.close();

    // Too big a bet is stopped on the phone
    await tap(spec, /^Egg/, 150);
    await spec.locator('input[placeholder="custom"]').fill("20000");
    await tap(spec, /^Place bet$/, 400);
    check(/Bets go up to 10,000/.test(await bodyText(spec)), "a bet over 10,000 is stopped with a plain message");

    // A bet the server refuses outright is shown as not accepted, not retried
    await spec.evaluate(() => {
      const orig = window.storage.set;
      window.__restoreSet = () => (window.storage.set = orig);
      window.storage.set = (k, v, sh) =>
        sh && k.startsWith("bet:") ? Promise.reject(Object.assign(new Error("denied"), { code: "permission-denied" })) : orig(k, v, sh);
    });
    await tap(spec, /^Egg/, 150);
    await tap(spec, /^5$/, 150);
    await tap(spec, /^Place bet$/, 600);
    text = await bodyText(spec);
    check(/That bet wasn't accepted: betting has closed/.test(text) && !/Sending…/.test(text), "a bet the server refuses says so, and isn't retried");
    await spec.evaluate(() => window.__restoreSet());

    // A slow save: the first attempt times out but lands later anyway
    await spec.evaluate(() => {
      const orig = window.storage.set.bind(window.storage);
      let first = true;
      window.storage.set = (k, v, sh) => {
        if (sh && k.startsWith("bet:") && first) {
          first = false;
          setTimeout(() => orig(k, v, sh), 7000); // lands after the first retry
          return Promise.reject(new Error("Timed out saving shared data"));
        }
        return orig(k, v, sh);
      };
    });
    await tap(spec, /^Egg/, 150);
    await tap(spec, /^5$/, 150);
    await tap(spec, /^Place bet$/, 600);
    text = await bodyText(spec);
    check(/Still sending your bet/.test(text) && /No need to place it again/.test(text), "a slow bet says it's still sending, not that it failed");
    check(/Sending…/.test(text), "the slow bet is listed as sending");
    await spec.waitForTimeout(9500);
    text = await bodyText(spec);
    check(!/Sending…/.test(text) && !/Still sending/.test(text), "once it gets through, the bet shows as placed");
    const betKeys = await host.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("ma-s:bet:")).length);
    check(betKeys === 2, `retrying never doubles a bet (${betKeys} bets stored, expected 2)`);

    // Finish the race; the result survives a reload too
    await host.waitForTimeout(4500);
    await tap(host, /^Racers$/, 400);
    await tap(host, /^Lock roster/, 800);
    await tap(host, /^Got it$/).catch(() => {});
    for (const name of ["Banana", "Hare"]) {
      const row = new RegExp(`^\\d+ (🎲 )?${name}`);
      await tap(host, row, 300);
      if ((await host.locator('input[placeholder="0–30"]').count()) === 0) await tap(host, row, 300);
      await host.locator('input[placeholder="0–30"]').first().fill("30");
      await tap(host, /^Go$/, 500);
    }
    await tap(host, /^Betting$/, 400);
    await tap(host, /^Got it$/).catch(() => {});
    await tap(host, /^Save result$/, 800);
    await spec.waitForTimeout(4800);
    await spec.reload();
    await spec.waitForTimeout(3000);
    check(/The race is finished\. You won/.test(await bodyText(spec)), "after a reload at the end, the spectator is still told they won");
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nLosing the signal: spectator and host are both told");
  {
    const { ctx, page: host, errors } = await openApp();
    const pin = await hostWithSpectators(host);
    const spec = await openPage(ctx, `${PAGE_URL}${PAGE_URL.includes("?") ? "&" : "?"}join=${pin}`, errors);
    await tap(spec, /^Skip$/).catch(() => {});
    await spec.locator('input[placeholder="Your name"]').fill("Gran");
    await tap(spec, /^Join$/, 1500);
    await tap(spec, /^Got it$/).catch(() => {});

    // Shared reads that only come from a cache (what Firestore does offline):
    // the old value keeps coming back, marked stale.
    const goOffline = (page) =>
      page.evaluate(() => {
        const s = window.storage;
        window.__online = { get: s.get, list: s.list, set: s.set };
        s.get = async (k, sh) => {
          const r = await window.__online.get(k, sh);
          return sh && r ? { ...r, stale: true } : r;
        };
        s.list = async (p, sh) => {
          const r = await window.__online.list(p, sh);
          return sh ? { ...r, stale: true } : r;
        };
        s.set = (k, v, sh) => (sh ? Promise.reject(new Error("Timed out saving shared data")) : window.__online.set(k, v, sh));
      });
    const goOnline = (page) => page.evaluate(() => Object.assign(window.storage, window.__online));

    await goOffline(spec);
    await spec.waitForTimeout(17000);
    check(/Reconnecting/.test(await bodyText(spec)), "a spectator whose signal drops sees Reconnecting…");
    await goOnline(spec);
    await spec.waitForTimeout(5000);
    check(!/Reconnecting/.test(await bodyText(spec)), "and it clears when the signal's back");

    // The host loses signal and starts the race meanwhile
    await goOffline(host);
    await tap(host, /^Racers$/, 400);
    await tap(host, /^Lock roster/, 800);
    await tap(host, /^Got it$/).catch(() => {});
    await host.waitForTimeout(17000);
    check(/Spectators can't see updates/.test(await bodyText(host)), "a host whose signal drops is told spectators can't see updates");
    await host.screenshot({ path: join(SHOTS, "host-sync-warning.png") });
    check(/Betting open/.test(await bodyText(spec)), "(the spectator still has the old race)");
    await goOnline(host);
    await host.waitForTimeout(5000);
    check(!/Spectators can't see updates/.test(await bodyText(host)), "the host's warning clears when the signal's back");
    await spec.waitForTimeout(4500);
    check(/The race is on/.test(await bodyText(spec)), "and the spectator catches up without the host doing anything");
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nTwo spectators can't share a name");
  {
    const { ctx, page: host, errors } = await openApp();
    const pin = await hostWithSpectators(host);
    const joinUrl = `${PAGE_URL}${PAGE_URL.includes("?") ? "&" : "?"}join=${pin}`;
    const joinAs = async (page, name) => {
      await tap(page, /^Skip$/).catch(() => {});
      await page.locator('input[placeholder="Your name"]').fill(name);
      await tap(page, /^Join$/, 1500);
      await tap(page, /^Got it$/).catch(() => {});
    };
    const bet = async (page, racer, amount) => {
      await tap(page, new RegExp(`^${racer}`), 150);
      await tap(page, new RegExp(`^${amount}$`), 150);
      await tap(page, /^Place bet$/, 600);
    };
    // Two Marys join before either has bet: both get in
    const mary1 = await openPage(ctx, joinUrl, errors, { phone: "phone1" });
    await joinAs(mary1, "Mary");
    const mary2 = await openPage(ctx, joinUrl, errors, { phone: "phone2" });
    await joinAs(mary2, "mary ");
    check(/Hey, mary/i.test(await bodyText(mary2)), "a second Mary can join before anyone has bet");

    // The first to bet keeps the name; the second's bet is turned down
    await bet(mary1, "Banana", 10);
    await host.waitForTimeout(4800);
    await bet(mary2, "Egg", 20);
    await mary2.waitForTimeout(20000);
    let text = await bodyText(mary2);
    check(/Someone else is already betting as mary/i.test(text), "the second Mary is told her bet wasn't accepted, and why");
    const hostBets = await host.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith("ma-s:bet:")).map((k) => JSON.parse(localStorage.getItem(k)).bettorId)
    );
    check(hostBets.length === 1 && hostBets[0] === "phone1", `only the first Mary's bet is kept (${hostBets.join(", ")})`);

    // She picks another name and bets again
    await tap(mary2, /^Change my name$/, 600);
    check((await mary2.locator('input[placeholder="Your name"]').count()) === 1, "Change my name goes back to the join form");
    await joinAs(mary2, "Mary");
    check(/already joined this game/.test(await bodyText(mary2)), "joining as a name another phone has is stopped at the door");
    await joinAs(mary2, "Mary B");
    await bet(mary2, "Egg", 20);
    await host.waitForTimeout(4800);
    const names = await host.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith("ma-s:bet:")).map((k) => JSON.parse(localStorage.getItem(k)).bettorName).sort()
    );
    check(names.join("|") === "Mary|Mary B", `both bets are in, under different names (${names.join(", ")})`);

    // The same phone joining again as Mary is welcome
    const again = await openPage(ctx, joinUrl, errors, { phone: "phone1" });
    await joinAs(again, "Mary");
    check(/Hey, Mary/.test(await bodyText(again)), "the first Mary's own phone can join as Mary again");
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nNo bets after the race starts");
  {
    const { ctx, page: host, errors } = await openApp();
    const pin = await hostWithSpectators(host);
    const spec = await openPage(ctx, `${PAGE_URL}${PAGE_URL.includes("?") ? "&" : "?"}join=${pin}`, errors);
    await tap(spec, /^Skip$/).catch(() => {});
    await spec.locator('input[placeholder="Your name"]').fill("Gran");
    await tap(spec, /^Join$/, 1500);
    await tap(spec, /^Got it$/).catch(() => {});
    // The spectator's screen is stuck on the race before it started
    await spec.evaluate(async () => {
      const orig = window.storage.get;
      const raceKey = (await window.storage.list("race:", true)).keys[0];
      const frozen = await orig(raceKey, true);
      window.__unfreeze = () => (window.storage.get = orig);
      window.storage.get = async (k, sh) => (sh && k.startsWith("race:") ? frozen : orig(k, sh));
    });
    await tap(host, /^Racers$/, 400);
    await tap(host, /^Lock roster/, 800);
    await tap(host, /^Got it$/).catch(() => {});
    await host.waitForTimeout(9000); // past the grace period
    await tap(spec, /^Banana/, 150);
    await tap(spec, /^10$/, 150);
    await tap(spec, /^Place bet$/, 600);
    await spec.evaluate(() => window.__unfreeze());
    await spec.waitForTimeout(20000);
    check(/Not accepted: betting had closed/.test(await bodyText(spec)), "a bet sent after the start is shown as not accepted");
    const left = await host.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("ma-s:bet:")).length);
    check(left === 0, `the late bet is removed and not in the host's pool (${left} stored)`);
    await tap(host, /^Betting$/, 400);
    check(!/Gran/.test(await bodyText(host)), "the host never counts it");
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }

  if (target === "web") {
    console.log("\nSpectator betting with no internet (real Firestore code)");
    const { ctx, page, errors } = await openApp({ sharedBackend: "firebase" });
    await startHosting(page);
    await tap(page, /^Add racer$/);
    await page.locator('input[placeholder^="Racer"]').nth(0).fill("Hare");
    await page.locator('input[placeholder^="Racer"]').nth(1).fill("Egg");
    await page.keyboard.press("Escape");
    await tap(page, /^Betting$/, 400);
    await tap(page, /Enable spectator betting/, 200);
    await page.waitForFunction(() => /internet connection/.test(document.body.innerText), null, { timeout: 40000 }).catch(() => {});
    check(/Couldn't start spectator betting/.test(await bodyText(page)), "with no connection, the host is told spectator betting couldn't start");
    check(await hasButton(page, /Enable spectator betting/), "and can try again");
    // Firebase logs its own network failures to the console; only app crashes count here.
    const crashes = errors.filter((e) => e.startsWith("page error"));
    check(crashes.length === 0, `no crashes${crashes.length ? `: ${crashes.join(" / ")}` : ""}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------
  console.log("\nMobile checks");
  {
    const { ctx, page } = await openApp();
    // iOS zooms the page when an input with a font under 16px is focused.
    const smallInputs = () =>
      page.locator("input:not([type=checkbox]):not([type=radio]):not([type=range]), select, textarea").evaluateAll((els) =>
        els
          .filter((el) => el.offsetParent !== null)
          .map((el) => ({ name: el.placeholder || el.getAttribute("aria-label") || el.type, size: parseFloat(getComputedStyle(el).fontSize) }))
          .filter((x) => x.size < 16)
      );
    const found = new Map();
    const collect = async () => (await smallInputs()).forEach((x) => found.set(x.name, x));
    await collect(); // landing (PIN entry)
    await startHosting(page);
    await collect(); // race setup
    await tap(page, /^Betting$/, 400);
    await collect();
    await visitTabs(page, "setup"); // every tab is open before the race starts
    await tap(page, /^Racers$/, 400);
    await tap(page, /^Run a draft$/, 600);
    await tap(page, /^Got it$/).catch(() => {});
    await collect(); // draft
    const small = [...found.values()];
    const msg = `inputs at 16px or larger (iOS zoom)${small.length ? ` — ${small.length} too small: ${small.map((x) => `${x.name} ${x.size}px`).join(", ")}` : ""}`;
    if (STRICT_INPUT_FONT) check(small.length === 0, msg);
    else if (small.length) warnings.push(msg);
    else pass(msg);
    await ctx.close();
  }

  if (target === "web") {
    console.log("\nInstallable web app");
    const { ctx, page, errors } = await openApp({ serviceWorkers: "allow" });
    const manifestHref = await page.getAttribute('link[rel="manifest"]', "href");
    check(!!manifestHref, "page links a web app manifest");
    if (manifestHref) {
      const m = await (await page.request.get(new URL(manifestHref, PAGE_URL).href)).json();
      check(m.display === "standalone" && m.icons?.length >= 3 && m.start_url === "/", `manifest: standalone, ${m.icons?.length} icons, starts at /`);
    }
    const icon = await page.request.get(new URL("/icons/apple-touch-icon.png", PAGE_URL).href);
    check(icon.ok() && (icon.headers()["content-type"] || "").includes("png"), "iPhone home-screen icon is served");
    const swReady = await page.evaluate(() =>
      Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))])
    );
    check(swReady, "service worker installs (app works offline once opened)");
    check((await page.getAttribute('meta[name="theme-color"]', "content")) === "#E5402A", "status-bar colour follows the theme");
    check(errors.length === 0, `no errors${errors.length ? `: ${errors.join(" / ")}` : ""}`);
    await ctx.close();
  }
}

for (const target of TARGETS) {
  SHOTS = join(SHOTS_ROOT, target);
  mkdirSync(SHOTS, { recursive: true });
  let server = null;
  if (target === "web") {
    server = await serveWeb();
    PAGE_URL = `http://127.0.0.1:${server.address().port}/`;
  } else {
    PAGE_URL = pathToFileURL(ARTIFACT_PAGE).href;
  }
  console.log(`\n━━ ${target === "web" ? "Hosted web app (dist-web/)" : "claude.ai artifact (dist/magical-athlete.html)"} ━━`);
  await suite(target);
  if (server) server.close();
}

await browser.close();

for (const w of warnings) console.log(`\n  ⚠ known issue: ${w}`);
console.log(`\nScreenshots: test-results/<target>/`);
if (failures) {
  console.log(`\n✖ ${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\n✓ All checks passed.");
