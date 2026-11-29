import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { Chess, DEFAULT_POSITION } from "chess.js";
import {
  captureArrows,
  readRound,
  sendRoundMove,
} from "../modules/move-planner/src/adapter";
import { PlannerUI } from "../modules/move-planner/src/ui";
import { routeReport } from "../modules/move-planner/src/inspection";
import { appendArrow, createScenario } from "../modules/move-planner/src/model";
import {
  captureRound,
  bootstrapReport,
} from "../modules/move-planner/src/bootstrap";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { chatMarkup, wireChat } from "./chat-fixture";

function dom() {
  const page = new JSDOM(
    `<body><main class="round">${chatMarkup}<div class="round__app"><div class="main-board"><div class="cg-wrap"><cg-board></cg-board><svg class="cg-shapes"><path/></svg></div></div><div class="rcontrols"><button class="native">Resign</button></div></div></main></body>`,
    { url: "https://lichess.org/abcdefgh1234" },
  );
  for (const key of [
    "window",
    "document",
    "location",
    "AbortController",
    "CustomEvent",
    "Event",
    "MouseEvent",
  ] as const)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: page.window[key],
    });
  wireChat(document.querySelector(".mchat")!);
  return page;
}
function round() {
  const chess = new Chess();
  const sent: unknown[] = [];
  const ctrl: any = {
    data: {
      game: {
        id: "abcdefgh",
        variant: { key: "standard" },
        status: { id: 20 },
      },
      player: { color: "white", id: "1234" },
      steps: [{ ply: 0, fen: chess.fen().split(" ")[0] }],
    },
    ply: 0,
    isPlaying: () => true,
    canMove: () => true,
    chessground: {
      getFen: () => chess.fen().split(" ")[0],
      state: {
        turnColor: "white",
        movable: { dests: new Map() },
        drawable: {},
      },
    },
    pluginMove: (...args: unknown[]) => sent.push(args),
  };
  const move = (san: string) => {
    const m = chess.move(san);
    ctrl.ply++;
    ctrl.data.steps.push({
      ply: ctrl.ply,
      fen: chess.fen().split(" ")[0],
      san,
      uci: m.lan,
    });
  };
  return { ctrl, chess, sent, move };
}

test("legacy and /game routes preserve game/player identity checks and execution", () => {
  const page = dom();
  const h = round();
  for (const prefix of ["/", "/game/"]) {
    for (const token of ["abcdefgh", "abcdefgh1234"]) {
      for (const suffix of ["", "/", "/white", "/black/"]) {
        const path = prefix + token + suffix;
        page.reconfigure({ url: "https://lichess.org" + path });
        assert.equal(routeReport(h.ctrl).supported, true, path);
        assert.equal(routeReport().gameId, "abcdefgh", path);
        const state = readRound(h.ctrl)!;
        assert.equal(state.ready, true, path);
        sendRoundMove(h.ctrl, "e2e4", state);
        assert.deepEqual(h.sent.at(-1), ["e2", "e4"]);
      }
    }
    for (const token of [
      "ijklmnop1234",
      "abcdefgh9999",
      "abcdefghi",
      "abcdefgh12345",
    ]) {
      const path = prefix + token;
      assert.equal(routeReport(h.ctrl, path).supported, false, path);
      assert.equal(readRound(h.ctrl, path), null, path);
    }
  }
  for (const path of [
    "/analysis",
    "/@/chaueq",
    "/game/",
    "/game/abcdefgh1234/analysis",
  ]) {
    assert.equal(routeReport(h.ctrl, path).supported, false, path);
  }
  page.reconfigure({ url: "https://lichess.org/game/abcdefgh1234" });
  const valid = readRound(h.ctrl)!;
  page.reconfigure({ url: "https://lichess.org/game/abcdefgh9999" });
  assert.throws(
    () => sendRoundMove(h.ctrl, "e2e4", valid),
    /Live position changed/,
  );
  page.reconfigure({ url: "https://lichess.org/game/abcdefgh1234" });
  h.ctrl.data.player.spectator = true;
  assert.equal(readRound(h.ctrl), null);
  h.ctrl.data.player.spectator = false;
  h.ctrl.data.game.variant.key = "atomic";
  assert.equal(readRound(h.ctrl), null);
});

test("round adapter reconstructs full FEN from confirmed history, not piece DOM", () => {
  dom();
  const h = round();
  h.move("e4");
  h.move("d5");
  h.move("exd5");
  h.move("e5");
  const state = readRound(h.ctrl)!;
  assert.equal(state.fen, h.chess.fen());
  assert.equal(state.fen.split(" ")[3], "e6");
  assert.equal(state.ply, 4);
  assert.equal(state.ready, true);
  h.ctrl.chessground.getFen = () => DEFAULT_POSITION.split(" ")[0];
  assert.equal(readRound(h.ctrl)?.ready, false);
});
test("first-move deadline uses Lichess expiry only for the player's opening turn with a stopped clock", () => {
  dom();
  const h = round();
  const expiry = { movedAt: Date.now() - 5000, millisToMove: 30000 };
  h.ctrl.data.expiration = expiry;
  assert.equal(readRound(h.ctrl)?.firstMoveDeadline, null); // Unlimited game.
  h.ctrl.data.clock = { running: false };
  assert.equal(readRound(h.ctrl)?.firstMoveDeadline, expiry.movedAt + 30000);
  h.ctrl.data.clock.running = true;
  assert.equal(readRound(h.ctrl)?.firstMoveDeadline, null);
  h.ctrl.data.clock.running = false;
  h.ctrl.clock = { times: { activeColor: "white" } };
  assert.equal(readRound(h.ctrl)?.firstMoveDeadline, null);
  delete h.ctrl.clock;
  for (const value of [
    undefined,
    {},
    { movedAt: "100", millisToMove: 30000 },
    { movedAt: Date.now(), millisToMove: NaN },
    { movedAt: Date.now(), millisToMove: -1 },
  ]) {
    h.ctrl.data.expiration = value;
    assert.equal(readRound(h.ctrl)?.firstMoveDeadline, null);
  }
  h.ctrl.data.expiration = expiry;
  h.move("e4");
  assert.equal(readRound(h.ctrl)?.firstMoveDeadline, null); // White already moved.
  h.ctrl.data.player.color = "black";
  h.ctrl.chessground.state.orientation = "white"; // Orientation is irrelevant.
  assert.equal(readRound(h.ctrl)?.firstMoveDeadline, expiry.movedAt + 30000);
  h.move("e5");
  assert.equal(readRound(h.ctrl)?.firstMoveDeadline, null);
});
test("adapter rejects malformed history, unsupported variant, spectator and wrong page", () => {
  dom();
  const h = round();
  assert.equal(readRound(h.ctrl, "/analysis"), null);
  h.ctrl.data.game.variant.key = "atomic";
  assert.equal(readRound(h.ctrl), null);
  h.ctrl.data.game.variant.key = "standard";
  h.ctrl.data.player.spectator = true;
  assert.equal(readRound(h.ctrl), null);
  delete h.ctrl.data.player.spectator;
  h.ctrl.data.steps.push({ ply: 1, fen: "bad", san: "e4" });
  assert.equal(readRound(h.ctrl), null);
});
test("execution uses plugin API and revalidates immediately; native confirmation is respected", () => {
  dom();
  const h = round(),
    state = readRound(h.ctrl)!;
  sendRoundMove(h.ctrl, "e2e4", state);
  assert.deepEqual(h.sent, [["e2", "e4"]]);
  h.ctrl.toSubmit = { u: "e2e4" };
  assert.throws(() => sendRoundMove(h.ctrl, "e2e4", state));
  delete h.ctrl.toSubmit;
  h.move("d4");
  assert.throws(() => sendRoundMove(h.ctrl, "e2e4", state));
});
test("execution sends each chosen promotion role through pluginMove and respects confirmation", () => {
  dom();
  for (const [piece, role] of [
    ["q", "queen"],
    ["r", "rook"],
    ["b", "bishop"],
    ["n", "knight"],
  ]) {
    const h = round();
    const fen = "7k/P7/8/8/8/8/8/7K w - - 0 1";
    h.chess.load(fen);
    h.ctrl.data.steps = [{ ply: 0, fen }];
    const state = readRound(h.ctrl)!;
    sendRoundMove(h.ctrl, "a7a8" + piece, state);
    assert.deepEqual(h.sent, [["a7", "a8", role]]);
    h.ctrl.toSubmit = { u: "a7a8" + piece };
    assert.throws(() => sendRoundMove(h.ctrl, "a7a8" + piece, state));
  }
});
test("no execution on historical board, native premove, or finished game", () => {
  dom();
  const h = round();
  h.move("e4");
  h.move("e5");
  h.ctrl.ply = 0;
  assert.equal(readRound(h.ctrl)?.ready, false);
  h.ctrl.ply = 2;
  h.ctrl.chessground.state.premovable = { current: ["d2", "d4"] };
  assert.equal(readRound(h.ctrl)?.ready, false);
  h.ctrl.data.game.status.id = 30;
  assert.equal(readRound(h.ctrl)?.active, false);
});
test("arrow hook preserves unrelated marks, rejects without residue, ignores programmatic shapes", () => {
  const page = dom();
  const board = document.querySelector("cg-board")!;
  const native = { orig: "a1", dest: "a4", brush: "red" },
    circle = { orig: "h8", brush: "blue" };
  const inputs: string[] = [];
  const originalChanges: unknown[] = [];
  const drawable: any = {
    shapes: [native, circle],
    defaultSnapToValidMove: true,
    onChange: (s: unknown) => originalChanges.push(s),
  };
  const old = drawable.onChange;
  const cg = {
    state: { drawable, dom: { elements: { board } } },
    setShapes: (shapes: unknown[]) => {
      drawable.shapes = shapes;
    },
  };
  const release = captureArrows(cg, (a, b) => inputs.push(a + b));
  board.dispatchEvent(
    new page.window.MouseEvent("mousedown", { button: 2, bubbles: true }),
  );
  drawable.current = { orig: "a1", dest: "a4", mouseSq: "a4" };
  drawable.shapes = [circle];
  drawable.onChange(drawable.shapes);
  delete drawable.current;
  assert.deepEqual(inputs, ["a1a4"]);
  assert.deepEqual(drawable.shapes, [native, circle]);
  drawable.onChange([{ orig: "e2", dest: "e4" }]);
  assert.deepEqual(inputs, ["a1a4"]);
  assert.equal(originalChanges.length, 1);
  assert.equal(drawable.defaultSnapToValidMove, false);
  release();
  assert.equal(drawable.onChange, old);
  assert.equal(drawable.defaultSnapToValidMove, true);
});
test("middle pointer/mouse/aux events save once, stay board-scoped, and are removed on teardown", () => {
  const page = dom(),
    board = document.querySelector<HTMLElement>("cg-board")!,
    wrap = board.parentElement!;
  let saves = 0;
  const ui = new PlannerUI(
    board,
    wrap,
    () => "white",
    () => {},
    () => saves++,
  );
  for (const type of [
    "pointerdown",
    "mousedown",
    "pointerup",
    "mouseup",
    "auxclick",
    "click",
  ]) {
    const e = new page.window.MouseEvent(type, {
      button: 1,
      bubbles: true,
      cancelable: true,
    });
    board.dispatchEvent(e);
    assert.equal(e.defaultPrevented, true);
  }
  assert.equal(saves, 1);
  const elsewhere = new page.window.MouseEvent("mousedown", {
    button: 1,
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(elsewhere);
  assert.equal(elsewhere.defaultPrevented, false);
  ui.dispose();
  const after = new page.window.MouseEvent("mousedown", {
    button: 1,
    bubbles: true,
    cancelable: true,
  });
  board.dispatchEvent(after);
  assert.equal(after.defaultPrevented, false);
  assert.equal(document.querySelector(".la-plans"), null);
});
test("middle pointer releases without compatibility mouseup allow subsequent saves", async () => {
  const page = dom(),
    board = document.querySelector<HTMLElement>("cg-board")!;
  let saves = 0;
  const ui = new PlannerUI(
    board,
    board.parentElement!,
    () => "white",
    () => {},
    () => saves++,
  );
  const dispatch = (target: EventTarget, type: string, button = 1) => {
    const event = new page.window.MouseEvent(type, {
      button,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event;
  };
  for (let count = 1; count <= 2; count++) {
    dispatch(board, "pointerdown");
    dispatch(board, "pointerup");
    dispatch(board, "auxclick");
    await Promise.resolve();
    assert.equal(saves, count);
    assert.equal(dispatch(board, "contextmenu", 2).defaultPrevented, false);
  }
  // A release outside the board must also survive stopped propagation.
  document.body.addEventListener("pointerup", (e) => e.stopPropagation());
  dispatch(board, "pointerdown");
  dispatch(document.body, "pointerup");
  await Promise.resolve();
  dispatch(board, "pointerdown");
  assert.equal(saves, 4);
  dispatch(board, "pointercancel");
  await Promise.resolve();
  dispatch(board, "pointerdown");
  assert.equal(saves, 5);
  ui.dispose();
});
test("hover swaps only preview overlay, restores working arrows exactly, and click removes one ID", () => {
  const page = dom(),
    board = document.querySelector<HTMLElement>("cg-board")!,
    wrap = board.parentElement!;
  const removed: number[] = [];
  let orientation = "white";
  const ui = new PlannerUI(
    board,
    wrap,
    () => orientation,
    (id) => removed.push(id),
    () => {},
  );
  const saved = appendArrow(
    createScenario(1, DEFAULT_POSITION, 0, "w"),
    "e2",
    "e6",
  );
  const working = appendArrow(
    createScenario(2, DEFAULT_POSITION, 0, "w"),
    "g1",
    "f3",
  );
  const before = structuredClone([saved, working]);
  const native = document.querySelector(".cg-shapes")!.outerHTML;
  ui.render([saved, working], 2);
  const overlay = document.querySelector(".la-plan-arrows")!;
  const original = overlay.innerHTML;
  document
    .querySelector('[data-id="1"]')!
    .dispatchEvent(new page.window.MouseEvent("mouseenter"));
  assert.equal(overlay.querySelectorAll("path").length, 3);
  document
    .querySelector(".la-plans")!
    .dispatchEvent(new page.window.MouseEvent("mouseleave"));
  assert.equal(overlay.innerHTML, original);
  assert.equal(document.querySelector(".cg-shapes")!.outerHTML, native);
  assert.deepEqual([saved, working], before);
  orientation = "black";
  ui.render([saved, working], 2);
  assert.notEqual(overlay.innerHTML, original);
  document.querySelector<HTMLElement>('[data-id="1"] summary')!.click();
  assert.deepEqual(removed, []);
  document.querySelector<HTMLElement>('[data-id="1"] .la-remove-line')!.click();
  assert.deepEqual(removed, [1]);
  // Lichess may replace its chat panel during a redraw.
  const controls = document.querySelector(".mchat")!;
  const replacement = document.createElement("div");
  replacement.className = "mchat";
  replacement.innerHTML = new page.window.DOMParser()
    .parseFromString(chatMarkup, "text/html")
    .querySelector(".mchat")!.innerHTML;
  wireChat(replacement);
  controls.replaceWith(replacement);
  ui.mount();
  assert.equal(document.querySelector(".la-plans")?.parentElement, replacement);
  ui.dispose();
  assert.equal(document.querySelector(".la-plan-arrows"), null);
});
test("bootstrap captures round exactly once, leaving other module initialization untouched", async () => {
  dom();
  const seen: unknown[] = [];
  captureRound((ctrl) => seen.push(ctrl));
  const site = (window as any).site;
  let unrelated = 0;
  site.asset = {
    url: (value: string) => value,
    jsModule: () =>
      "data:text/javascript,export function initModule(opts){return {token:opts.token}}",
    loadEsmPage: () => {
      unrelated++;
    },
    loadEsm: async () => ({ legacy: true }),
  };
  const data = document.createElement("script");
  data.id = "page-init-data";
  data.textContent = '{"token":42}';
  document.body.append(data);
  await site.asset.loadEsmPage("round");
  assert.deepEqual(seen, [{ token: 42 }]);
  assert.equal(document.getElementById("page-init-data"), null);
  await site.asset.loadEsmPage("other");
  assert.equal(unrelated, 1);
  await site.asset.loadEsm("round");
  assert.deepEqual(seen.at(-1), { legacy: true });
});
test("round capture survives manifest stub followed by full immutable asset namespace", async () => {
  dom();
  const seen: unknown[] = [];
  captureRound((ctrl) => seen.push(ctrl));
  const site = (window as any).site;
  // Lichess manifest installs only loadEsm; site.ts later replaces site.asset.
  site.asset = { loadEsm: async () => ({ provisional: true }) };
  let unrelated = 0;
  const full = Object.freeze({
    url: (path: string) => path,
    jsModule: () =>
      "data:text/javascript,export function initModule(opts){return {phase:opts.phase}}",
    loadEsmPage: () => {
      unrelated++;
    },
    loadEsm: async () => ({ full: true }),
  });
  site.asset = full;
  assert.equal(bootstrapReport().pageLoaderHookInstalled, true);
  const data = document.createElement("script");
  data.id = "page-init-data";
  data.textContent = '{"phase":"full"}';
  document.body.append(data);
  await site.asset.loadEsmPage("round");
  assert.deepEqual(seen, [{ phase: "full" }]);
  assert.equal(document.getElementById("page-init-data"), null);
  assert.equal(unrelated, 0);
  await site.asset.loadEsmPage("other");
  assert.equal(unrelated, 1);
  assert.equal(full.loadEsmPage(), undefined);
});

test("provisional loadEsm round capture works without page-loader helpers and preserves arguments", async () => {
  dom();
  const seen: unknown[] = [];
  captureRound((ctrl) => seen.push(ctrl));
  const site = (window as any).site;
  const calls: unknown[] = [];
  const controller = { chessground: {} };
  const assets = {
    loadEsm(name: string, opts: unknown) {
      calls.push([name, opts]);
      return Promise.resolve(controller);
    },
  };
  site.asset = assets;
  assert.equal(bootstrapReport().esmLoaderHookInstalled, true);
  assert.equal(bootstrapReport().pageLoaderHookInstalled, false);
  const opts = { init: { marker: 23 } };
  assert.equal(await site.asset.loadEsm("round", opts), controller);
  assert.deepEqual(calls, [["round", opts]]);
  assert.deepEqual(seen, [controller]);
  site.asset = assets;
  site.asset = site.asset;
  await site.asset.loadEsm("round", opts);
  assert.deepEqual(seen, [controller, controller]);
});

test("settings use canonical storage, migrate popup prefs, preserve URL regex and disable on read failure", async () => {
  const source = readFileSync("lib/settings.js", "utf8");
  const context = vm.createContext({
    chrome: {
      storage: {
        local: {
          get: async () => ({
            prefs: { modules: { move_planner: { enabled: false } } },
            settings: { modules: { rating_stakes: { enabled: false } } },
          }),
        },
      },
    },
    console,
  });
  vm.runInContext(source, context);
  const settings = await vm.runInContext("getSettings()", context);
  assert.equal(settings.modules.move_planner.enabled, false);
  assert.equal(settings.modules.move_planner.waitForFirstMove, true);
  assert.equal(settings.modules.rating_stakes.enabled, false);
  assert.equal(
    settings.modules.move_planner.url_match.test(
      "https://lichess.org/abcdefgh1234",
    ),
    true,
  );
  for (const path of [
    "/game/abcdefgh1234",
    "/game/abcdefgh",
    "/game/abcdefgh/black/",
    "/abcdefgh/white",
  ])
    assert.equal(
      settings.modules.move_planner.url_match.test(
        "https://lichess.org" + path,
      ),
      true,
      path,
    );
  for (const path of [
    "/analysis",
    "/@/chaueq",
    "/game/abcdefghi",
    "/game/abcdefgh12345",
    "/game/abcdefgh/analysis",
  ])
    assert.equal(
      settings.modules.move_planner.url_match.test(
        "https://lichess.org" + path,
      ),
      false,
      path,
    );
  vm.runInContext(
    'chrome.storage.local.get = async () => { throw new Error("offline") }; console = { warn() {} };',
    context,
  );
  const failed = await vm.runInContext("getSettings()", context);
  assert.equal(failed.modules.move_planner.enabled, false);
  assert.equal(failed.modules.claim_victory.enabled, false);
});

test("first-move preference preserves explicit false and defaults missing or malformed values to true", async () => {
  const source = readFileSync("lib/settings.js", "utf8");
  for (const storageKey of ["settings", "prefs"])
    for (const value of [undefined, false, true, "false", null]) {
      const context = vm.createContext({
        chrome: {
          storage: {
            local: {
              get: async () => ({
                [storageKey]: {
                  modules: {
                    move_planner: { enabled: true, waitForFirstMove: value },
                  },
                },
              }),
            },
          },
        },
        console,
      });
      vm.runInContext(source, context);
      const settings = await vm.runInContext("getSettings()", context);
      assert.equal(
        settings.modules.move_planner.waitForFirstMove,
        value !== false,
      );
    }
});

test("offline connection and active promotion chooser suppress execution", () => {
  dom();
  const h = round();
  document.body.classList.add("offline");
  assert.equal(readRound(h.ctrl)?.ready, false);
  document.body.classList.remove("offline");
  h.ctrl.promotion = { promoting: { orig: "a7", dest: "a8" } };
  assert.equal(readRound(h.ctrl)?.ready, false);
  delete h.ctrl.promotion.promoting;
  assert.equal(readRound(h.ctrl)?.ready, true);
});
