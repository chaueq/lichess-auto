import { chromium } from "playwright";
import { build } from "esbuild";
import { readFile, mkdtemp, rm, cp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const built = await build({
  entryPoints: ["tests/browser-fixture.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const fixtureJs = built.outputFiles[0].text;
const { chatMarkup } = await import(
  "data:text/javascript," +
    encodeURIComponent(
      (
        await build({
          entryPoints: ["tests/chat-fixture.ts"],
          bundle: true,
          format: "esm",
          write: false,
        })
      ).outputFiles[0].text,
    )
);
const css = await readFile(
  "node_modules/@lichess-org/chessground/assets/chessground.base.css",
  "utf8",
);
const boardCss = await readFile(
  "node_modules/@lichess-org/chessground/assets/chessground.brown.css",
  "utf8",
);
const profile = await mkdtemp(join(tmpdir(), "lichess-planner-browser-"));
const extension = resolve("dist/lichess-auto");
const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: true,
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
    "--no-sandbox",
  ],
  viewport: { width: 1100, height: 800 },
});
const errors = [];
const ratingRequests = [];
const html = `<!doctype html><html><head><style>${css}\n${boardCss}\n
body{margin:16px;background:#262421;color:white;font-family:sans-serif}.round{display:grid;grid-template-columns:280px 1fr;gap:20px}.round__app{display:grid;grid-template-columns:480px 220px;gap:16px}.mchat{display:flex;flex-direction:column;height:600px;min-height:0;background:#302e2c}.mchat__tabs{display:flex}.mchat__tab{flex:1;padding:0.5em 0.4em;border:0;color:inherit;background:transparent;cursor:pointer}.mchat__tab-active{background:#403e3c}.mchat__content{display:flex;flex-direction:column;flex:1;min-height:0;background:#403e3c;overflow:hidden}.mchat__content textarea{flex:1}.mchat input,.mchat textarea{font:inherit;color:inherit;background:transparent;border:1px solid #8885}.mchat__messages{flex:1}.cg-wrap{width:480px;height:480px}.rcontrols{align-self:center}.native{height:40px}.rclock{font-size:30px}.la-plans{z-index:10}</style></head>
<body><main class="round">${chatMarkup}<div class="round__app"><div class="main-board"><div class="cg-wrap"></div></div><div class="rcontrols"><div class="rclock">05:00</div><button class="native">Controls</button></div></div></main>
<aside class="game__meta"><div class="setup"><span>Blitz</span></div><div class="player white"><a class="user-link" href="/@/WhiteFixture">WhiteFixture</a></div><div class="player black"><a class="user-link" href="/@/BlackFixture">BlackFixture</a></div></aside>
<script id="page-init-data" type="application/json">{}</script>
<script>window.site=window.site||{};site.asset={loadEsm:async(name,opts)=>{const mod=await import('/assets/test-round.js');return mod.initModule(opts.init)}};</script>
<script type="module">site.asset=Object.freeze({url:x=>x,jsModule:()=>'/assets/test-round.js',loadEsm:async(name,opts)=>{const mod=await import('/assets/test-round.js');return mod.initModule(opts.init)},loadEsmPage:async name=>{const mod=await import('/assets/test-round.js');return mod.initModule()}});site.asset.loadEsmPage('round');</script></body></html>`;
try {
  await context.route("https://lichess.org/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/api/user/")) {
      ratingRequests.push(path);
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          perf: { glicko: { rating: 1500, deviation: 60 } },
        }),
      });
    } else if (path.startsWith("/@/") || path === "/analysis")
      await route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><html><body><main>Non-game page</main></body></html>",
      });
    else if (route.request().url().endsWith("/assets/test-round.js"))
      await route.fulfill({ contentType: "text/javascript", body: fixtureJs });
    else
      await route.fulfill({
        contentType: "text/html",
        body:
          new URL(route.request().url()).pathname === "/broken00/"
            ? html.replace(
                "site.asset.loadEsmPage('round');",
                "import('/assets/test-round.js').then(mod=>mod.initModule());",
              )
            : html,
      });
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  const consoleLines = [];
  page.on("console", (message) => consoleLines.push(message.text()));
  // Regression: current player URLs use /game/<id>; legacy URLs remain valid.
  await page.goto("https://lichess.org/game/abcdefgh1234/");
  await page.locator(".player.black .estimates").waitFor();
  assert.deepEqual(ratingRequests, [
    "/api/user/WhiteFixture/perf/blitz",
    "/api/user/BlackFixture/perf/blitz",
  ]);
  for (const color of ["white", "black"]) {
    const estimates = page.locator(`.player.${color} .estimates`);
    assert.equal(await estimates.count(), 1);
    assert.match(
      await estimates.innerText(),
      /^\s*\+\d+ \/ [±+\-]?\d+ \/ -\d+$/,
    );
  }
  await page.locator(".la-planner-tab").waitFor();
  await page.waitForFunction(
    () => window.__lichessMovePlannerDebug.status().lifecycleState === "READY",
  );
  assert.equal(
    await page.getByRole("tab", { name: "Chat room", exact: true }).count(),
    1,
  );
  assert.equal(
    await page.getByRole("tab", { name: "Notes", exact: true }).count(),
    1,
  );
  assert.equal(
    await page.getByRole("tab", { name: "Move Planner", exact: true }).count(),
    1,
  );
  assert.equal(await page.locator(".la-plans").isVisible(), false);
  assert.equal(
    await page.locator(".mchat__content.discussion").isVisible(),
    true,
  );
  assert.equal(
    await page
      .locator(".rcontrols .la-plans, .rcontrols .la-line, .la-has-plans")
      .count(),
    0,
  );
  await page
    .getByRole("textbox", { name: "Chat message" })
    .fill("Unsent chat draft");
  const startup = await page.evaluate(() =>
    window.__lichessMovePlannerDebug.dump(),
  );
  assert.equal(startup.bootstrap.assetAssignmentHookInstalled, true);
  assert.equal(startup.bootstrap.assetAssignments, 2);
  assert.equal(startup.bootstrap.pageLoaderHookInstalled, true);
  assert.equal(startup.bootstrap.esmLoaderHookInstalled, true);
  assert.equal(startup.bootstrap.captureCount, 1);
  assert.equal(await page.evaluate(() => window.fixtureInitCount), 1);
  assert.deepEqual(
    startup.events
      .filter(
        (event) => event.message === "Asset-loader capabilities inspected",
      )
      .map((event) => event.data.phase),
    ["provisional", "full"],
  );
  const checks = await page.evaluate(() =>
    window.__lichessMovePlannerDebug.selfTest(),
  );
  assert.deepEqual(
    checks.filter((check) => check.result !== "PASS"),
    [],
  );
  assert.deepEqual(
    consoleLines.filter((line) => line.startsWith("[MovePlanner]")),
    [],
    "normal startup and self-test must not write routine diagnostics to console",
  );
  const nonGame = await context.newPage();
  const nonGameOutput = [];
  nonGame.on("console", (message) => {
    if (message.text().startsWith("[MovePlanner]"))
      nonGameOutput.push({ type: message.type(), text: message.text() });
  });
  for (const path of ["/@/chaueq", "/analysis"]) {
    nonGameOutput.length = 0;
    await nonGame.goto(`https://lichess.org${path}`);
    await nonGame.waitForFunction(
      () =>
        window.__lichessMovePlannerDebug?.status().lifecycleState ===
        "UNSUPPORTED PAGE",
    );
    assert.deepEqual(nonGameOutput, []);
    await nonGame.evaluate(() => {
      window.__lichessMovePlannerDebug.setVerbose(true);
      window.dispatchEvent(
        new PromiseRejectionEvent("unhandledrejection", {
          promise: Promise.resolve(),
          reason: new Error("unrelated site failure"),
        }),
      );
    });
    // Exercise all three startup probes on the exact profile-page regression.
    await nonGame.waitForTimeout(path.startsWith("/@/") ? 15200 : 2200);
    const dump = await nonGame.evaluate(() =>
      window.__lichessMovePlannerDebug.dump(),
    );
    assert.deepEqual(
      dump.events.filter((event) => ["WARN", "ERROR"].includes(event.level)),
      [],
    );
    assert.deepEqual(
      nonGameOutput.filter((event) =>
        ["warning", "error"].includes(event.type),
      ),
      [],
    );
    assert.equal(await nonGame.locator(".la-planner-tab").count(), 0);
    assert.ok(
      dump.events.some((event) => event.message === "Startup diagnostics"),
    );
    await nonGame.evaluate(() =>
      window.__lichessMovePlannerDebug.setVerbose(false),
    );
  }
  await nonGame.close();
  assert.match(
    await page.locator("#la-mp-diagnostics").textContent(),
    /Diagnostics · READY/,
  );
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.copiedDiagnostics = text;
        },
      },
    });
  });
  await page.locator(".la-planner-tab").click();
  await page.locator("#la-mp-diagnostics summary").click();
  await page
    .getByRole("button", { name: "Copy diagnostics", exact: true })
    .click();
  assert.equal(
    await page
      .getByRole("button", { name: "Diagnostics copied", exact: true })
      .count(),
    1,
  );
  // Verify actual CSS visibility, not just whether a mount function ran.
  await page.evaluate(() => {
    document.querySelector(".la-plans").style.display = "none";
    document.body.append(document.createElement("span"));
  });
  await page.waitForFunction(
    () => window.__lichessMovePlannerDebug.status().lifecycleState === "ERROR",
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.__lichessMovePlannerDebug
          .selfTest()
          .find((check) => check.name === "planner tab and pane mounted")
          .result,
    ),
    "FAIL",
  );
  await page.evaluate(() => {
    document.querySelector(".la-plans").style.removeProperty("display");
    document.body.append(document.createElement("span"));
  });
  await page.waitForFunction(
    () => window.__lichessMovePlannerDebug.status().lifecycleState === "READY",
  );
  const copied = await page.evaluate(() =>
    JSON.parse(window.copiedDiagnostics),
  );
  assert.equal(copied.lifecycleState, "READY");
  assert.ok(copied.events.length > 0);
  assert.ok(!JSON.stringify(copied).includes("abcdefgh1234"));
  await page.getByRole("tab", { name: "Chat room", exact: true }).click();
  const square = async (name, target = page) => {
    const box = await target.locator("cg-board").boundingBox();
    return {
      x: box.x + ((name.charCodeAt(0) - 97 + 0.5) * box.width) / 8,
      y: box.y + ((8 - Number(name[1]) + 0.5) * box.height) / 8,
    };
  };
  const draw = async (from, to, target = page) => {
    const a = await square(from, target),
      b = await square(to, target);
    await target.mouse.move(a.x, a.y);
    await target.mouse.down({ button: "right" });
    await target.mouse.move(b.x, b.y, { steps: 8 });
    // Wait for Chessground's own animation-frame drawing loop to process target.
    await target.waitForFunction(
      (to) => window.fixture.cg.state.drawable.current?.dest === to,
      to,
    );
    await target.mouse.up({ button: "right" });
  };
  await draw("g1", "e2");
  assert.match(
    await page.locator(".la-plan-toast").textContent(),
    /same color occupies e2/,
  );
  assert.equal(await page.locator(".la-plan-arrows path").count(), 0);
  assert.equal(
    await page.locator(".la-planner-tab").getAttribute("aria-selected"),
    "false",
  );
  assert.equal(
    await page.locator(".mchat__content.discussion").isVisible(),
    true,
  );
  await draw("e2", "e6");
  assert.equal(
    await page.locator(".la-planner-tab").getAttribute("aria-selected"),
    "true",
  );
  assert.equal(
    await page.locator(".mchat__content.discussion").isVisible(),
    false,
  );
  assert.equal(
    await page
      .getByRole("textbox", { name: "Chat message", includeHidden: true })
      .inputValue(),
    "Unsent chat draft",
  );
  assert.equal(
    await page.locator(".la-current-line strong").textContent(),
    "Current line",
  );
  assert.match(
    await page.locator(".la-current-line").textContent(),
    /any reply/,
  );

  assert.equal(await page.locator(".la-plan-arrows path").count(), 3);
  assert.equal(
    await page.evaluate(() => window.fixture.cg.state.drawable.shapes.length),
    0,
  );
  await draw("g1", "f3");
  await draw("f3", "g5");
  assert.equal(await page.locator(".la-plan-arrows path").count(), 5);
  const a = await square("d4");
  await page.mouse.click(a.x, a.y, { button: "middle" });
  assert.equal(await page.locator(".la-line").count(), 2);
  assert.equal(await page.locator(".la-plan-arrows path").count(), 0);
  assert.equal(
    await page.locator(".la-saved-lines strong").first().textContent(),
    "Line 1",
  );
  assert.doesNotMatch(
    await page.locator(".la-plans").textContent(),
    /Scenario|\bS\d+/i,
  );
  assert.equal(
    await page.locator(".la-saved-lines .la-line-preview").first().isVisible(),
    true,
  );
  assert.equal(
    await page.locator(".la-saved-lines .la-line-moves").first().isVisible(),
    false,
  );
  const savedCount = await page.locator(".la-line").count();
  await page.locator(".la-saved-lines summary").first().click();
  assert.equal(
    await page.locator(".la-saved-lines .la-line-moves").first().isVisible(),
    true,
  );
  assert.equal(
    await page.locator(".la-saved-lines .la-line-preview").first().isVisible(),
    false,
  );

  assert.equal(await page.locator(".la-line").count(), savedCount);
  await page.getByRole("tab", { name: "Notes", exact: true }).click();
  await page.getByRole("textbox", { name: "Game notes" }).fill("Keep my notes");
  await page.mouse.click(a.x, a.y, { button: "middle" });
  assert.equal(
    await page.locator(".la-planner-tab").getAttribute("aria-selected"),
    "true",
  );
  await page.getByRole("button", { name: "+ New line", exact: true }).click();
  assert.equal(
    await page.locator(".la-planner-tab").getAttribute("aria-selected"),
    "true",
  );
  assert.equal(await page.locator(".la-line").count(), savedCount);
  await page.locator(".la-saved-lines .la-line").first().hover();
  assert.equal(await page.locator(".la-plan-arrows path").count(), 5);
  await page.mouse.move(900, 700);
  assert.equal(await page.locator(".la-plan-arrows path").count(), 0);
  // Repeated real middle clicks must save even when Chromium suppresses mouseup.
  await draw("b1", "c3");
  await page.mouse.click(a.x, a.y, { button: "middle" });
  assert.equal(await page.locator(".la-line").count(), 3);
  await page.locator(".la-saved-lines .la-remove-line").nth(1).click();
  assert.equal(await page.locator(".la-line").count(), 2);
  await page.mouse.move(900, 700);
  await draw("a1", "a4");
  assert.match(await page.locator(".la-plan-toast").textContent(), /Invalid/);
  assert.equal(await page.locator(".la-plan-arrows path").count(), 0);
  await draw("d2", "d4");
  await page.screenshot({ path: "dist/planner-lines.png", timeout: 5000 });
  await page.evaluate(() => window.fixture.ready());
  await page.waitForFunction(() =>
    document
      .querySelector(".la-plan-toast")
      ?.textContent.includes("different moves"),
  );
  assert.equal(await page.evaluate(() => window.fixture.attempts.length), 0);
  assert.equal(await page.locator(".la-line-conflict").isVisible(), true);
  assert.match(
    await page.locator(".la-line-conflict").textContent(),
    /Automation paused/,
  );
  await page.locator(".la-current-line .la-remove-line").click();
  await page.getByRole("tab", { name: "Chat room", exact: true }).click();

  await page.waitForFunction(() => window.fixture.attempts.length === 1);
  assert.equal(
    await page.locator(".la-planner-tab").getAttribute("aria-selected"),
    "false",
  );
  assert.equal(
    await page.locator(".mchat__content.discussion").isVisible(),
    true,
  );

  assert.equal(
    await page.evaluate(() => window.fixture.attempts[0].uci),
    "e2e4",
  );
  await page.evaluate(() => {
    window.fixture.observe("e4");
    window.fixture.ctrl.loading = true;
    window.fixture.observe("c5");
  });
  assert.equal(
    await page.locator(".la-planner-tab").getAttribute("aria-selected"),
    "false",
  );
  await page.locator(".la-planner-tab").click();
  await page.locator(".la-saved-lines .la-line").first().hover();
  assert.equal(await page.locator(".la-plan-arrows path").count(), 4);
  await page.mouse.move(900, 700);
  await page.getByRole("tab", { name: "Notes", exact: true }).click();
  assert.equal(
    await page.getByRole("textbox", { name: "Game notes" }).inputValue(),
    "Keep my notes",
  );
  const eligible = await page.evaluate(() => window.fixture.ready());
  await page.waitForFunction(() => window.fixture.attempts.length === 2);
  assert.equal(
    await page.locator(".la-planner-tab").getAttribute("aria-selected"),
    "false",
  );
  assert.equal(await page.locator(".mchat__content.note").isVisible(), true);

  const attempt = await page.evaluate(() => window.fixture.attempts[1]);
  assert.equal(attempt.uci, "e4e5");
  assert.ok(
    attempt.time - eligible >= 399 && attempt.time - eligible < 850,
    `delay was ${attempt.time - eligible}`,
  );
  const extensionId = createHash("sha256")
    .update(extension)
    .digest("hex")
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
  const popup = await context.newPage();
  popup.on("pageerror", (e) => errors.push(e.message));
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await popup.locator('label[aria-label="Toggle Move planner"]').click();
  await page.locator(".la-plans").waitFor({ state: "detached" });
  assert.equal(await page.locator(".la-plan-arrows").count(), 0);
  assert.equal(
    await page.evaluate(
      () => window.__lichessMovePlannerDebug.status().lifecycleState,
    ),
    "DISABLED",
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.__lichessMovePlannerDebug
          .selfTest()
          .find((c) => c.name === "module enabled").result,
    ),
    "FAIL",
  );
  const options = await context.newPage();
  options.on("pageerror", (e) => errors.push(e.message));
  await options.goto(
    `chrome-extension://${extensionId}/settings/settings.html`,
  );
  await options.waitForFunction(
    () => !document.querySelector("#move_planner").disabled,
  );
  assert.equal(await options.locator("#move_planner").isChecked(), false);
  await options.locator('label[aria-label="Toggle Move planner"]').click();
  await options.locator("#save-button").click();
  await page.locator(".la-planner-tab").waitFor();
  assert.equal(await page.locator(".la-line").count(), 1);
  await page.evaluate(() => {
    window.fixture.observe("e5");
    window.fixture.ctrl.loading = true;
    window.fixture.observe("b6");
  });
  await page.bringToFront();
  await draw("g1", "f3");
  // Chessground rebuilds its board DOM when orientation changes.
  await page.evaluate(() => window.fixture.cg.toggleOrientation());
  await page.waitForFunction(
    () => document.querySelectorAll(".la-plan-arrows path").length === 1,
  );
  assert.equal(await page.locator(".la-line").count(), 1);
  await page.locator(".la-planner-tab").click();
  await page.evaluate(() => window.fixture.replaceChat());
  await page.locator(".la-planner-tab").waitFor();
  assert.equal(await page.locator(".la-planner-tab").count(), 1);
  assert.equal(await page.locator(".la-plans").count(), 1);
  assert.equal(await page.locator(".la-line").count(), 1);
  assert.equal(
    await page.locator(".la-planner-tab").getAttribute("aria-selected"),
    "true",
  );
  await page.screenshot({ path: "dist/planner-browser.png", timeout: 5000 });
  await page.setViewportSize({ width: 900, height: 700 });
  await page.evaluate(
    () => (document.querySelector("main.round").style.zoom = "0.8"),
  );
  assert.equal(await page.locator(".la-planner-tab").isVisible(), true);
  assert.equal(await page.locator(".la-plans").isVisible(), true);
  assert.equal(await page.locator(".la-planner-tab").count(), 1);
  await page.getByRole("tab", { name: "Notes", exact: true }).click();
  assert.equal(await page.locator(".mchat__content.note").isVisible(), true);
  await page.evaluate(() =>
    document.querySelector("main.round").style.removeProperty("zoom"),
  );
  await page.setViewportSize({ width: 1100, height: 800 });

  await page.evaluate(() => {
    history.pushState({}, "", "/game/ijklmnop1234/");
    document.body.append(document.createElement("span"));
  });
  await page.locator(".la-plans").waitFor({ state: "detached" });
  assert.equal(await page.locator(".la-plan-arrows").count(), 0);
  await page.waitForFunction(
    () =>
      window.__lichessMovePlannerDebug.status().lifecycleState ===
      "UNSUPPORTED PAGE",
  );
  const dump = await page.evaluate(() =>
    window.__lichessMovePlannerDebug.dump(),
  );
  assert.equal(dump.errors.length, 0, JSON.stringify(dump.errors));
  for (const category of [
    "BOOT",
    "SETTINGS",
    "ROUTE",
    "BOARD",
    "CHESSGROUND",
    "INPUT",
    "ARROW",
    "SCENARIO",
    "RECONCILE",
    "UI",
    "EXEC",
    "LIFECYCLE",
    "SELFTEST",
  ])
    assert.ok(
      dump.events.some((event) => event.category === category),
      `Missing ${category} events`,
    );
  assert.ok(dump.events.some((event) => /raw pointerdown/.test(event.message)));
  assert.ok(!JSON.stringify(dump).includes("abcdefgh1234"));
  await page.evaluate(() => history.pushState({}, "", "/abcdefgh1234/"));
  await page.locator(".la-planner-tab").waitFor();
  assert.equal(await page.locator(".la-planner-tab").count(), 1);
  assert.equal(await page.locator(".la-plans").count(), 1);

  const promotionPage = await context.newPage();
  promotionPage.on("pageerror", (e) => errors.push(e.message));
  await promotionPage.goto("https://lichess.org/abcdefgh1234/?promotion=1");
  await promotionPage.locator(".la-planner-tab").waitFor();
  const chooser = promotionPage.getByRole("dialog", {
    name: "Choose planned promotion",
  });
  await draw("a6", "a8", promotionPage);
  await chooser.waitFor();
  assert.equal(await promotionPage.locator(".la-plan-arrows path").count(), 0);
  assert.equal(
    await promotionPage.evaluate(() => window.fixture.attempts.length),
    0,
  );
  await chooser.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await chooser.count(), 0);
  await draw("a6", "a8", promotionPage);
  await chooser.waitFor();
  await promotionPage.keyboard.press("Escape");
  assert.equal(await chooser.count(), 0);
  await draw("a6", "a8", promotionPage);
  await chooser.getByRole("button", { name: "Knight", exact: true }).click();
  assert.equal(await promotionPage.locator(".la-plan-arrows path").count(), 2);
  await draw("a8", "c7", promotionPage);
  assert.equal(await promotionPage.locator(".la-plan-arrows path").count(), 3);
  await promotionPage.evaluate(() => window.fixture.ready());
  await promotionPage.waitForFunction(
    () => window.fixture.attempts.length === 1,
  );
  await promotionPage.evaluate(() => {
    window.fixture.observe("a7");
    window.fixture.observe("Kg8");
  });
  await promotionPage.waitForFunction(
    () => window.fixture.attempts.length === 2,
  );
  assert.equal(
    await promotionPage.evaluate(() => window.fixture.attempts[1].uci),
    "a7a8n",
  );
  await promotionPage.evaluate(() => {
    window.fixture.observe("a8=N");
    window.fixture.observe("Kf8");
  });
  await promotionPage.waitForFunction(
    () => window.fixture.attempts.length === 3,
  );
  assert.equal(
    await promotionPage.evaluate(() => window.fixture.attempts[2].uci),
    "a8c7",
  );
  // Confirmed position changes invalidate an unanswered promotion choice.
  await promotionPage.reload();
  await promotionPage.locator(".la-planner-tab").waitFor();
  await draw("a6", "a8", promotionPage);
  await chooser.waitFor();
  await promotionPage.evaluate(() => window.fixture.observe("a7"));
  await chooser.waitFor({ state: "detached" });
  assert.equal(
    await promotionPage.evaluate(() => window.fixture.attempts.length),
    0,
  );
  await draw("a7", "a8", promotionPage);
  await chooser.waitFor();
  await promotionPage.evaluate(() =>
    document.dispatchEvent(
      new CustomEvent("lichess-auto:planner-setting", { detail: false }),
    ),
  );
  await chooser.waitFor({ state: "detached" });
  await promotionPage.close();

  // Reopen this page after the navigation-cleanup assertions to test copy failure.
  await page.goto("https://lichess.org/abcdefgh1234/");
  await page.locator(".player.black .estimates").waitFor();
  assert.equal(await page.locator(".player .estimates").count(), 2);
  await page.locator(".la-planner-tab").click();
  await page.locator("#la-mp-diagnostics summary").click();
  // Clipboard failure remains visible and captured without breaking diagnostics.
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    }),
  );
  await page
    .getByRole("button", { name: "Copy diagnostics", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Use console copy command" })
    .waitFor();
  assert.ok(
    await page.evaluate(() =>
      window.__lichessMovePlannerDebug
        .dump()
        .errors.some((event) => event.message === "UI: copy diagnostics"),
    ),
  );
  // Reproduce the reported symptom: board works, but loader was bypassed and
  // no private round controller was captured. Diagnostics must explain this.
  await page.goto("https://lichess.org/broken00/");
  await page.waitForFunction(
    () =>
      window.fixture &&
      window.__lichessMovePlannerDebug.status().lifecycleState ===
        "WAITING FOR CONTROLLER",
  );
  assert.equal(await page.locator(".la-plans").count(), 0);
  assert.equal(await page.locator("#la-mp-diagnostics").count(), 0);
  const brokenChecks = await page.evaluate(() =>
    window.__lichessMovePlannerDebug.selfTest(),
  );
  for (const name of [
    "planner source loaded",
    "settings loaded",
    "module enabled",
    "board found",
  ])
    assert.equal(
      brokenChecks.find((check) => check.name === name)?.result,
      "PASS",
      name,
    );
  for (const name of [
    "Chessground found",
    "arrow input hook installed",
    "planner tab and pane mounted",
    "move observer installed",
    "scheduler initialized",
  ])
    assert.equal(
      brokenChecks.find((check) => check.name === name)?.result,
      "FAIL",
      name,
    );
  await draw("e2", "e4");
  const middle = await square("d4");
  await page.mouse.click(middle.x, middle.y, { button: "middle" });
  await page.waitForFunction(() =>
    window.__lichessMovePlannerDebug
      .dump()
      .events.some((event) => event.message === "Startup diagnostics"),
  );
  const broken = await page.evaluate(() =>
    window.__lichessMovePlannerDebug.dump(),
  );
  assert.equal(broken.capabilities.controllerReference, false);
  assert.equal(broken.board.board.matches, 1);
  assert.equal(broken.listeners.domObserver, true);
  assert.ok(
    broken.events.some(
      (event) =>
        event.category === "CHESSGROUND" &&
        /unavailable after startup/.test(event.message),
    ),
  );
  assert.ok(
    broken.events.some(
      (event) =>
        event.category === "INPUT" &&
        event.data.button === 2 &&
        event.data.plannerBound === false,
    ),
  );
  assert.ok(
    broken.events.some(
      (event) => event.category === "INPUT" && event.data.button === 1,
    ),
  );
  assert.equal(await page.evaluate(() => window.fixture.attempts.length), 0);
  // Re-executing the planner must report and prevent duplicate initialization.
  await page.addScriptTag({
    content: await readFile(
      join(extension, "modules/move-planner/main.js"),
      "utf8",
    ),
  });
  assert.ok(
    await page.evaluate(() =>
      window.__lichessMovePlannerDebug
        .dump()
        .events.some(
          (event) =>
            event.category === "LIFECYCLE" && event.data.state === "ERROR",
        ),
    ),
  );
  assert.ok(
    await page.evaluate(() =>
      window.__lichessMovePlannerDebug
        .dump()
        .errors.some((event) =>
          /duplicate module initialization/.test(event.message),
        ),
    ),
  );
  // Exercise the actual settings -> isolated relay -> MAIN scheduler path.
  await options.reload();
  await options.waitForFunction(
    () => !document.querySelector("#wait_first_move").disabled,
  );
  assert.equal(await options.locator("#wait_first_move").isChecked(), true);
  const openingPage = await context.newPage();
  openingPage.on("pageerror", (e) => errors.push(e.message));
  const setupOpening = async () => {
    await openingPage.goto("https://lichess.org/game/abcdefgh1234/");
    await openingPage.locator(".la-planner-tab").waitFor();
    return openingPage.evaluate(() => {
      const ctrl = window.fixture.ctrl;
      ctrl.data.clock = { running: false };
      ctrl.data.expiration = { movedAt: Date.now(), millisToMove: 5000 };
      window.fixture.ready();
      return ctrl.data.expiration.movedAt + ctrl.data.expiration.millisToMove;
    });
  };
  const firstDeadline = await setupOpening();
  await draw("e2", "e4", openingPage);
  await openingPage.waitForFunction(
    () => window.__lichessMovePlannerDebug.dump().scheduler.waitingForFirstMove,
  );
  const openingTimer = await openingPage.evaluate(
    () => window.__lichessMovePlannerDebug.dump().scheduler.pending,
  );
  assert.ok(
    firstDeadline - openingTimer.dueAt >= 900 &&
      firstDeadline - openingTimer.dueAt <= 1100,
  );
  assert.match(
    await openingPage.locator(".la-line-status").innerText(),
    /first-move timer/,
  );
  await openingPage
    .getByRole("tab", { name: "Chat room", exact: true })
    .click();
  await openingPage.waitForTimeout(650);
  assert.equal(
    await openingPage.evaluate(() => window.fixture.attempts.length),
    0,
  );
  await openingPage.waitForFunction(() => window.fixture.attempts.length === 1);
  const firstAttempt = await openingPage.evaluate(
    () => window.fixture.attempts[0],
  );
  assert.ok(
    Math.abs(firstAttempt.wallTime - openingTimer.dueAt) < 250,
    "first move follows its stable deadline target",
  );
  assert.equal(
    await openingPage.locator(".la-planner-tab").getAttribute("aria-selected"),
    "false",
  );
  await setupOpening();
  await draw("e2", "e4", openingPage);
  await options.locator("#wait_first_move").uncheck();
  await options.locator("#save-button").click();
  await openingPage.waitForFunction(
    () => !window.__lichessMovePlannerDebug.dump().scheduler.waitForFirstMove,
  );
  const normalTimer = await openingPage.evaluate(
    () => window.__lichessMovePlannerDebug.dump().scheduler.pending,
  );
  assert.equal(normalTimer.firstMoveDeadline, null);
  assert.ok(normalTimer.delayMs >= 400 && normalTimer.delayMs <= 600);
  await openingPage.waitForFunction(() => window.fixture.attempts.length === 1);
  await options.reload();
  await options.waitForFunction(
    () => !document.querySelector("#wait_first_move").disabled,
  );
  assert.equal(await options.locator("#wait_first_move").isChecked(), false);
  // Saving/toggling the module through the popup must preserve its subsetting.
  await popup.reload();
  await popup.locator('label[aria-label="Toggle Move planner"]').click();
  await openingPage.locator(".la-plans").waitFor({ state: "detached" });
  await popup.locator('label[aria-label="Toggle Move planner"]').click();
  await openingPage.locator(".la-planner-tab").waitFor();
  assert.equal(
    await openingPage.evaluate(
      () => window.__lichessMovePlannerDebug.dump().scheduler.waitForFirstMove,
    ),
    false,
  );
  await options.locator("#restore-button").click();
  assert.equal(await options.locator("#wait_first_move").isChecked(), true);
  await options.locator("#save-button").click();
  await openingPage.waitForFunction(
    () => window.__lichessMovePlannerDebug.dump().scheduler.waitForFirstMove,
  );
  await openingPage.close();
  assert.deepEqual(errors, []);

  // Entire MAIN-world registration absent: isolated boot reporting and the
  // isolated debug API must still let the user capture evidence without a floating toolbar.
  const fallbackRoot = await mkdtemp(join(tmpdir(), "mp-missing-main-"));
  let fallbackContext;
  try {
    const fallbackExtension = join(fallbackRoot, "extension");
    await cp(extension, fallbackExtension, { recursive: true });
    const fallbackManifest = JSON.parse(
      await readFile(join(fallbackExtension, "manifest.json"), "utf8"),
    );
    fallbackManifest.content_scripts = fallbackManifest.content_scripts.filter(
      (entry) => entry.world !== "MAIN",
    );
    await writeFile(
      join(fallbackExtension, "manifest.json"),
      JSON.stringify(fallbackManifest),
    );
    fallbackContext = await chromium.launchPersistentContext(
      join(fallbackRoot, "profile"),
      {
        channel: "chromium",
        headless: true,
        args: [
          `--disable-extensions-except=${fallbackExtension}`,
          `--load-extension=${fallbackExtension}`,
          "--no-sandbox",
        ],
      },
    );
    await fallbackContext.grantPermissions(
      ["clipboard-read", "clipboard-write"],
      { origin: "https://lichess.org" },
    );
    await fallbackContext.route("https://lichess.org/**", (route) =>
      route.fulfill({
        contentType: route.request().url().endsWith("/assets/test-round.js")
          ? "text/javascript"
          : "text/html",
        body: route.request().url().endsWith("/assets/test-round.js")
          ? fixtureJs
          : html,
      }),
    );
    const fallbackPage = await fallbackContext.newPage();
    await fallbackPage.goto("https://lichess.org/abcdefgh1234/");
    await fallbackPage.waitForTimeout(2200);
    assert.equal(await fallbackPage.locator("#la-mp-diagnostics").count(), 0);
    assert.equal(await fallbackPage.locator(".la-planner-tab").count(), 0);
    assert.equal(
      await fallbackPage.evaluate(
        () => typeof window.__lichessMovePlannerDebug,
      ),
      "undefined",
    );
    // The isolated debug API remains usable from its DevTools execution context.
    const cdp = await fallbackContext.newCDPSession(fallbackPage);
    const worlds = [];
    cdp.on("Runtime.executionContextCreated", ({ context }) =>
      worlds.push(context),
    );
    await cdp.send("Runtime.enable");
    let fallbackDump;
    for (const world of worlds.filter((w) => !w.auxData?.isDefault)) {
      const value = await cdp.send("Runtime.evaluate", {
        contextId: world.id,
        expression: "globalThis.__lichessMovePlannerDebug?.dump()",
        returnByValue: true,
      });
      if (value.result.value?.world === "ISOLATED")
        fallbackDump = value.result.value;
    }
    assert.ok(fallbackDump);
    assert.equal(fallbackDump.world, "ISOLATED");
    assert.ok(
      fallbackDump.errors.some(
        (event) => event.message === "BOOT: MAIN diagnostics handshake",
      ),
    );
    assert.ok(
      fallbackDump.events.some(
        (event) => event.message === "ISOLATED settings content script loaded",
      ),
    );
  } finally {
    await fallbackContext?.close();
    await rm(fallbackRoot, { recursive: true, force: true });
  }
  console.log(
    "Chromium extension + real Chessground: staged manifest/full-loader replacement, single round initialization, arrows, future sources, long arrows, middle-click, hover, invalid toast, ambiguity, reconciliation, delay, popup/options toggles, orientation remount, navigation cleanup, diagnostic API/indicator/copy, truthful self-test, inert controller failure, raw gestures without binding, duplicate detection, CSS visibility failure, and missing-MAIN isolated API fallback, native Chat/Notes preservation, explicit-only activation, line controls, panel replacement and returning-to-game deduplication, first-move deadline timing and persistent settings passed.",
  );
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}
