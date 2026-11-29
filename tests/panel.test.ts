import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { DEFAULT_POSITION } from "chess.js";
import { PlannerUI } from "../modules/move-planner/src/ui";
import { appendArrow, createScenario } from "../modules/move-planner/src/model";
import { Diagnostics } from "../modules/move-planner/src/diagnostics";
import { mountIndicator } from "../modules/move-planner/src/debug-ui";
import { chatMarkup, wireChat } from "./chat-fixture";

function setup(withChat = true) {
  const page = new JSDOM(
    `<main class="round">${withChat ? chatMarkup : ""}<div class="round__app"><div class="main-board"><div class="cg-wrap"><cg-board></cg-board></div></div><div class="rcontrols">Native controls</div></div></main>`,
    { url: "https://lichess.org/abcdefgh1234" },
  );
  for (const key of [
    "window",
    "document",
    "location",
    "AbortController",
    "Event",
    "CustomEvent",
    "MouseEvent",
  ] as const)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: page.window[key],
    });
  if (withChat) wireChat(document.querySelector(".mchat")!);
  const removed: number[] = [];
  let saves = 0;
  const board = document.querySelector<HTMLElement>("cg-board")!;
  const ui = new PlannerUI(
    board,
    board.parentElement!,
    () => "white",
    (id) => removed.push(id),
    () => saves++,
  );
  const working = createScenario(15, DEFAULT_POSITION, 0, "w");
  ui.render([working], working.id);
  const tab = (key: string) =>
    document.querySelector<HTMLButtonElement>(`.mchat__tab.${key}`)!;
  const pane = () => document.querySelector<HTMLElement>(".la-plans")!;
  return {
    page,
    ui,
    working,
    removed,
    tab,
    pane,
    get saves() {
      return saves;
    },
  };
}
test("planner augments native tabs, preserves default and native content identity/typing", () => {
  const h = setup();
  assert.equal(document.querySelectorAll(".mchat__tab").length, 3);
  assert.equal(h.tab("discussion").textContent, "Chat room");
  assert.equal(h.tab("note").textContent, "Notes");
  assert.ok(h.tab("discussion").classList.contains("mchat__tab-active"));
  assert.equal(h.pane().hidden, true);
  const input = document.querySelector<HTMLInputElement>(".mchat__say")!;
  input.value = "Unsent message";
  input.dispatchEvent(new Event("input"));
  h.ui.activate();
  assert.equal(h.pane().hidden, false);
  assert.equal(document.querySelector(".mchat__say"), input);
  h.tab("discussion").click();
  h.ui.render([appendArrow(h.working, "e2", "e4")], h.working.id, {
    ready: true,
  });
  assert.equal(h.pane().hidden, true);
  assert.equal(
    document.querySelector<HTMLInputElement>('[aria-label="Chat message"]')!
      .value,
    "Unsent message",
  );
  h.tab("note").click();
  const notes = document.querySelector<HTMLTextAreaElement>("textarea")!;
  notes.value = "My note";
  notes.dispatchEvent(new Event("input"));
  h.ui.activate();
  assert.equal(document.querySelector("textarea"), notes);
  h.tab("note").click();
  assert.equal(
    document.querySelector<HTMLTextAreaElement>("textarea")!.value,
    "My note",
  );
  h.ui.render([h.working], h.working.id, { ambiguity: true });
  assert.equal(h.pane().hidden, true);
  assert.match(h.pane().textContent!, /Automation paused/);
  h.ui.dispose();
});
test("middle-click and New line activate planner; passive updates never activate it", () => {
  const h = setup();
  document.querySelector("cg-board")!.dispatchEvent(
    new MouseEvent("pointerdown", {
      button: 1,
      bubbles: true,
      cancelable: true,
    }),
  );
  assert.equal(h.saves, 1);
  assert.equal(h.pane().hidden, false);
  h.tab("note").click();
  h.ui.render([h.working], h.working.id, { ready: false });
  assert.equal(h.pane().hidden, true);
  document.querySelector<HTMLButtonElement>(".la-new-line")!.click();
  assert.equal(h.saves, 2);
  assert.equal(h.pane().hidden, false);
  h.ui.dispose();
});
test("current/saved lines use presentation numbering, full moves and explicit removal", () => {
  const h = setup();
  const one = appendArrow(
    createScenario(70, DEFAULT_POSITION, 0, "w"),
    "e2",
    "e6",
  );
  const two = appendArrow(
    createScenario(94, DEFAULT_POSITION, 0, "w"),
    "d2",
    "d4",
  );
  h.ui.render([one, two, h.working], h.working.id);
  assert.equal(
    document.querySelector(".la-current-line strong")!.textContent,
    "Current line",
  );
  assert.deepEqual(
    [...document.querySelectorAll(".la-saved-lines strong")].map(
      (e) => e.textContent,
    ),
    ["Line 1", "Line 2"],
  );
  assert.doesNotMatch(h.pane().textContent!, /Scenario|\bS\d+/i);
  assert.match(h.pane().textContent!, /3 moves remaining/);
  assert.match(h.pane().textContent!, /any reply/);
  assert.equal(
    document.querySelector<HTMLDetailsElement>(".la-current-line details")!
      .open,
    true,
  );
  const saved = document.querySelector<HTMLDetailsElement>(
    ".la-saved-lines details",
  )!;
  assert.equal(saved.open, false);
  saved.querySelector<HTMLElement>("summary")!.click();
  assert.equal(saved.open, true);
  assert.deepEqual(h.removed, []);
  saved.querySelector<HTMLButtonElement>(".la-remove-line")!.click();
  assert.deepEqual(h.removed, [70]);
  h.ui.render([two, h.working], h.working.id);
  assert.equal(
    document.querySelector(".la-saved-lines strong")!.textContent,
    "Line 1",
  );
  assert.equal(document.querySelector(".rcontrols .la-line"), null);
  h.ui.dispose();
});
test("native panel replacement remounts exactly once and detaches old handlers", () => {
  const h = setup();
  h.ui.activate();
  const old = document.querySelector(".mchat")!;
  const oldChat = h.tab("discussion");
  const parent = old.parentElement!;
  old.remove();
  parent.insertAdjacentHTML("afterbegin", chatMarkup);
  wireChat(document.querySelector(".mchat")!);
  h.ui.mount();
  h.ui.mount();
  assert.equal(document.querySelectorAll(".la-planner-tab").length, 1);
  assert.equal(document.querySelectorAll(".la-plans").length, 1);
  assert.equal(old.querySelector(".la-plans"), null);
  assert.equal(h.pane().hidden, false);
  oldChat.click();
  assert.equal(h.pane().hidden, false);
  h.tab("note").click();
  assert.equal(h.pane().hidden, true);
  h.ui.dispose();
  assert.equal(document.querySelector(".la-planner-tab"), null);
  assert.equal(document.querySelector(".la-plans"), null);
  assert.equal(document.querySelector(".la-planner-selected"), null);
  const board = document.querySelector<HTMLElement>("cg-board")!;
  const next = new PlannerUI(
    board,
    board.parentElement!,
    () => "white",
    () => {},
    () => {},
  );
  assert.equal(document.querySelectorAll(".la-planner-tab").length, 1);
  assert.equal(document.querySelectorAll(".mchat__tab").length, 3);
  next.dispose();
});
test("missing native tab panel fails gracefully and recovers when it appears", () => {
  const h = setup(false);
  h.ui.activate();
  assert.equal(document.querySelector(".la-plans"), null);
  assert.equal(
    document.querySelector(".rcontrols")!.textContent,
    "Native controls",
  );
  document.querySelector("main")!.insertAdjacentHTML("afterbegin", chatMarkup);
  h.ui.mount();
  assert.equal(document.querySelectorAll(".la-planner-tab").length, 1);
  assert.equal(h.pane().hidden, true);
  h.ui.dispose();
});
test("diagnostics mount inside the pane, can be hidden, and never float without a pane", () => {
  const h = setup();
  const diag = new Diagnostics(
    "MAIN",
    {
      version: "test",
      buildId: "test",
      builtAt: "test",
      mode: "test",
      diagnostics: false,
    },
    1200,
    () => {},
  );
  const render = mountIndicator(diag);
  assert.equal(document.querySelector("#la-mp-diagnostics"), null);
  diag.setVerbose(true);
  const box = document.querySelector("#la-mp-diagnostics")!;
  assert.equal(box.closest(".la-plans"), h.pane());
  assert.equal((box as HTMLElement).style.position, "");
  assert.equal(box.tagName, "DETAILS");
  assert.match(box.textContent!, /Self-test/);
  assert.match(box.textContent!, /Copy diagnostics/);
  diag.setVerbose(false);
  assert.equal(document.querySelector("#la-mp-diagnostics"), null);
  diag.setVerbose(true);
  assert.ok(document.querySelector(".la-plans #la-mp-diagnostics"));
  h.ui.dispose();
  render();
  assert.equal(document.querySelector("#la-mp-diagnostics"), null);
});
