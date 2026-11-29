import { describeElement } from "./diagnostics";
import { CHAT_SELECTOR } from "./panel";
import type { Round } from "./adapter";
export const SELECTORS = {
  main: ".round__app",
  mainBoard: ".round__app .main-board",
  board: ".round__app .main-board cg-board",
  anyBoard: "cg-board",
  root: ".round__app .cg-wrap",
  clocks: ".round__app .rclock",
  controls: ".round__app .rcontrols",
  history: '.round__app rmoves, .round__app i5d, .round__app [role="log"]',
  chatTabs:
    "main.round .mchat > .mchat__tabs, .round__app .mchat > .mchat__tabs",
  panel: ".la-plans",
  overlay: ".la-plan-arrows",
};
export function inspectDOM() {
  const results: Record<string, any> = {};
  for (const [name, selector] of Object.entries(SELECTORS)) {
    const nodes = document.querySelectorAll(selector);
    results[name] = {
      selector,
      matches: nodes.length,
      selected: describeElement(nodes[0]),
      success: nodes.length > 0,
    };
  }
  return results;
}
export function routeReport(ctrl?: Round, path = location.pathname) {
  const match = /^\/analysis\/?$/.test(path)
    ? null
    : /^\/(?:game\/)?([a-zA-Z0-9]{8})([a-zA-Z0-9]{4})?(?:\/(white|black))?\/?$/.exec(
        path,
      );
  const data = ctrl?.data;
  const supportedPath = !!match;
  const reason = !match
    ? "Path is not a supported game URL (/<id> or /game/<id>)"
    : !ctrl
      ? "Round controller not captured"
      : !data
        ? "Round controller has no data"
        : data.player?.spectator
          ? "Spectator board"
          : data.local
            ? "Local/analysis board"
            : data.game?.variant?.key !== "standard"
              ? `Unsupported variant: ${String(data.game?.variant?.key)}`
              : !["white", "black"].includes(data.player?.color)
                ? "Player color could not be resolved"
                : ![
                      data.game?.id,
                      data.game?.id + (data.player?.id ?? ""),
                    ].includes(match[1] + (match[2] ?? ""))
                  ? "Route does not match captured game/player"
                  : typeof ctrl.isPlaying !== "function"
                    ? "round.isPlaying is unavailable"
                    : !ctrl.isPlaying()
                      ? "Round controller reports game not playable"
                      : !(data.game?.status?.id < 30)
                        ? "Game status is finished or unavailable"
                        : ctrl.redirecting
                          ? "Round controller is redirecting"
                          : null;
  return {
    url: location.href,
    path,
    detectedType: match ? "game" : "other",
    supportedPath,
    supported: !reason,
    reason,
    gameId: data?.game?.id ?? match?.[1] ?? null,
    playerColor: data?.player?.color ?? null,
    orientation: ctrl?.chessground?.state?.orientation ?? null,
    playable: !reason,
    variant: data?.game?.variant?.key ?? null,
    gameStatus: data?.game?.status ?? null,
    playerIdAvailable: !!data?.player?.id,
  };
}
export function capabilities(ctrl?: Round) {
  const cg = ctrl?.chessground,
    d = cg?.state?.drawable;
  return {
    strategy:
      "round controller returned by site.asset module initializer (private API)",
    controllerReference: !!ctrl,
    instanceReference: !!cg,
    orientation: cg?.state?.orientation ?? null,
    boardElement: !!cg?.state?.dom?.elements?.board,
    boardConnected: !!cg?.state?.dom?.elements?.board?.isConnected,
    boardMatchesSelector:
      cg?.state?.dom?.elements?.board ===
      document.querySelector(SELECTORS.board),
    drawableState: !!d,
    drawableEnabled: d?.enabled ?? null,
    existingShapesReadable: Array.isArray(d?.shapes),
    shapeCount: d?.shapes?.length ?? null,
    shapeChangeHook: typeof d?.onChange === "function",
    shapeChangeHookAssignable: !!d && !Object.isFrozen(d),
    getFen: typeof cg?.getFen === "function",
    setShapes: typeof cg?.setShapes === "function",
    redraw: typeof ctrl?.redraw === "function",
    pluginMove: typeof ctrl?.pluginMove === "function",
    isPlaying: typeof ctrl?.isPlaying === "function",
    canMove: typeof ctrl?.canMove === "function",
    confirmedHistory: Array.isArray(ctrl?.data?.steps),
    historyLength: ctrl?.data?.steps?.length ?? null,
    fallback:
      "No speculative Chessground lookup or synthetic-move fallback; diagnostics observe raw board gestures independently",
  };
}
export function elementMetrics(el: Element | null) {
  if (!el)
    return { connected: false, visible: false, reason: "Element absent" };
  const style = el.ownerDocument.defaultView!.getComputedStyle(el),
    box = el.getBoundingClientRect();
  return {
    element: describeElement(el),
    connected: el.isConnected,
    width: box.width,
    height: box.height,
    x: box.x,
    y: box.y,
    display: style.display,
    visibility: style.visibility,
    opacity: style.opacity,
    position: style.position,
    zIndex: style.zIndex,
    visible:
      el.isConnected &&
      box.width > 0 &&
      box.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) > 0,
  };
}
export function inspectUI() {
  const pane = document.querySelector<HTMLElement>(".la-plans");
  const tab = document.querySelector<HTMLElement>(".la-planner-tab");
  return {
    tab: elementMetrics(tab),
    intentionallyHidden:
      !!pane?.hidden && tab?.getAttribute("aria-selected") === "false",
    nativePanelFound: !!document.querySelector(CHAT_SELECTOR),
    panel: elementMetrics(document.querySelector(".la-plans")),
    overlay: elementMetrics(document.querySelector(".la-plan-arrows")),
    scenarioCount: document.querySelectorAll(".la-line").length,
    cssLoaded:
      !!document.body &&
      document
        .defaultView!.getComputedStyle(document.body)
        .getPropertyValue("--la-planner-css")
        .trim() === "1",
    stylesheetStrategy:
      "Manifest CSS; --la-planner-css computed marker (extension sheets may not be enumerable)",
    stylesheetLinks: [
      ...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
    ]
      .filter((e) => /move-planner/.test(e.href))
      .map((e) => e.href),
  };
}
