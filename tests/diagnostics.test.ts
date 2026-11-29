import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  Diagnostics,
  BUILD,
  serializable,
  summarizeScenario,
} from "../modules/move-planner/src/diagnostics";
import { createScenario, appendArrow } from "../modules/move-planner/src/model";
import { DEFAULT_POSITION } from "chess.js";

const logger = (limit = 1200) =>
  new Diagnostics("MAIN", BUILD, limit, () => {});
test("console diagnostics are opt-in, while history and real errors remain available", () => {
  const output: string[] = [];
  const d = new Diagnostics("MAIN", BUILD, 50, (event) =>
    output.push(event.level),
  );
  for (const level of ["DEBUG", "INFO", "WARN"] as const)
    d.log(level, "TEST", "routine event");
  assert.deepEqual(output, []);
  assert.equal(d.dump().events.length, 3);
  d.error("TEST", "real failure", new Error("failed"));
  assert.deepEqual(output, ["ERROR"]);
  assert.equal(d.dump().errors.length, 1);
  d.setVerbose(true);
  output.length = 0;
  for (const level of ["DEBUG", "INFO", "WARN"] as const)
    d.log(level, "TEST", "verbose event");
  assert.deepEqual(output, ["DEBUG", "INFO", "WARN"]);
  d.setVerbose(false);
  output.length = 0;
  d.log("WARN", "TEST", "retained silently");
  assert.deepEqual(output, []);
  assert.equal(d.dump().events.at(-1).message, "retained silently");
});
test("diagnostic event buffer and retained errors are bounded independently", () => {
  const d = logger(10);
  for (let i = 0; i < 150; i++) d.log("ERROR", "TEST", "event", { i });
  const dump = d.dump();
  assert.equal(dump.events.length, 10);
  assert.equal(dump.errors.length, 100);
  assert.equal(dump.events[0].data.i, 140);
  assert.equal(dump.buffer.totalEvents, 150);
  assert.equal(dump.events[9].sequence, 150);
});
test("dump preserves more than 200 retained events, is JSON serializable, and does not expose mutable buffer references", () => {
  const d = logger();
  for (let i = 0; i < 500; i++) d.log("DEBUG", "TEST", "entry", { i });
  const dump = d.dump();
  assert.equal(JSON.parse(JSON.stringify(dump)).events.length, 500);
  dump.events[0].data.i = "changed";
  assert.equal(d.dump().events[0].data.i, 0);
});
test("exceptions include subsystem, stack, operation and failure snapshot", () => {
  const d = logger();
  d.patch({ enabled: true, route: { gameId: "abcdefgh" } });
  d.error("UI", "mount", new Error("target missing"), { scenarioId: "S2" });
  const error = d.dump().errors[0];
  assert.equal(error.level, "ERROR");
  assert.equal(error.data.subsystem, "UI");
  assert.match(error.data.error.stack, /target missing/);
  assert.equal(error.data.snapshot.route.gameId, "abcdefgh");
});
test("status represents disabled, unsupported, ready and error transitions", () => {
  const d = logger();
  for (const state of [
    "DISABLED",
    "UNSUPPORTED PAGE",
    "READY",
    "ERROR",
  ] as const) {
    d.setLifecycle(state, "test reason");
    assert.equal(d.status().lifecycleState, state);
  }
});
test("optional, cyclic, DOM and throwing-getter values cannot break logging", () => {
  const page = new JSDOM('<div id="board" class="cg-wrap"></div>');
  const value: any = {
    missing: undefined,
    node: page.window.document.querySelector("div"),
  };
  value.self = value;
  Object.defineProperty(value, "broken", {
    enumerable: true,
    get() {
      throw new Error("getter");
    },
  });
  const d = logger();
  assert.doesNotThrow(() => d.log("INFO", "TEST", "values", value));
  const data = d.dump().events[0].data;
  assert.equal(data.self, "[circular]");
  assert.equal(data.broken, "[unreadable]");
  assert.equal(data.node.tag, "div");
  assert.doesNotThrow(() => JSON.stringify(d.dump()));
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  assert.doesNotThrow(() => d.log("INFO", "TEST", "revoked proxy", proxy));
});
test("broken console and snapshot provider cannot throw into the planner", () => {
  const d = new Diagnostics("MAIN", BUILD, 50, () => {
    throw new Error("console blocked");
  });
  d.bind(() => {
    throw new Error("snapshot failed");
  });
  d.setVerbose(true);
  assert.doesNotThrow(() => d.log("DEBUG", "TEST", "test"));
  assert.equal(d.status().snapshotError.message, "snapshot failed");
  assert.ok(d.dump().errors.length > 0);
});
test("scenario summaries only include selected chess data, not internal/circular extras", () => {
  const scenario = appendArrow(
    createScenario(1, DEFAULT_POSITION, 0, "w"),
    "e2",
    "e6",
  );
  (scenario as any).privateDOM = { self: scenario };
  const summary = summarizeScenario(scenario, "abcdefgh");
  assert.equal(summary.id, "S1");
  assert.equal(summary.totalPlies, 5);
  assert.equal(summary.nextExpected, "e2e4");
  assert.equal((summary as any).privateDOM, undefined);
  assert.doesNotThrow(() => JSON.stringify(summary));
});
test("self-test requires observed capabilities and reports concrete failure reasons", () => {
  const d = logger();
  d.patch({
    plannerSourceLoaded: true,
    settings: { loaded: true },
    enabled: true,
    route: { supported: true },
    board: { board: { matches: 1 }, controls: { matches: 1 } },
    capabilities: { instanceReference: false },
    ui: { panel: { connected: false, visible: false } },
    listeners: { arrowInput: false },
    scheduler: { initialized: false },
  });
  const checks = d.selfTest();
  assert.equal(checks.find((c) => c.name === "module enabled")?.result, "PASS");
  assert.equal(
    checks.find((c) => c.name === "Chessground found")?.result,
    "FAIL",
  );
  assert.match(
    checks.find((c) => c.name === "arrow input hook installed")!.reason,
    /not installed/,
  );
  assert.equal(
    checks.find((c) => c.name === "planner tab and pane mounted")?.result,
    "FAIL",
  );
});
test("duplicate instances are detected and retained in status until explicitly cleaned", () => {
  const d = logger();
  d.activate("MP-1");
  d.activate("MP-2");
  assert.equal(d.status().lifecycleState, "ERROR");
  assert.equal(d.dump().errors.length, 1);
  assert.equal(
    d.selfTest().find((c) => c.name === "single active instance")?.result,
    "FAIL",
  );
  d.deactivate("MP-1");
  assert.deepEqual(d.status().activeInstances, ["MP-2"]);
});
test("deduplication suppresses repeated waiting messages and reports suppression on transition", () => {
  const d = logger();
  for (let i = 0; i < 50; i++)
    d.change("board", "WARN", "BOARD", "waiting", { found: false });
  assert.equal(d.dump().events.length, 1);
  d.change("board", "INFO", "BOARD", "found", { found: true });
  assert.equal(d.dump().events[1].data.suppressedRepeats, 49);
});
test("private player URL suffix, query strings and credential fields are redacted", () => {
  const data = serializable({
    url: "https://lichess.org/abcdefgh1234?token=secret",
    path: "/abcdefgh1234/",
    gameUrl: "https://lichess.org/game/abcdefgh1234?token=secret",
    gamePath: "/game/abcdefgh1234/",
    token: "secret",
  });
  assert.ok(!JSON.stringify(data).includes("1234"));
  assert.ok(!JSON.stringify(data).includes("secret"));
});
test("clear resets buffers, not current state or active instances", () => {
  const d = logger();
  d.patch({ enabled: false });
  d.activate("MP-1");
  d.error("TEST", "failure", new Error("x"));
  d.clear();
  assert.equal(d.dump().events.length, 0);
  assert.equal(d.dump().errors.length, 0);
  assert.equal(d.status().enabled, false);
  assert.deepEqual(d.status().activeInstances, ["MP-1"]);
});
