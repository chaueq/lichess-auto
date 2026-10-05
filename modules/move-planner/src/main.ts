import { captureRound, bootstrapReport } from "./bootstrap";
import {
  captureArrows,
  arrowHookInstalled,
  readRound,
  sendRoundMove,
  type Round,
} from "./adapter";
import { PlannerSession } from "./session";
import {
  PlanningError,
  PromotionRequired,
  type Promotion,
  type Scenario,
} from "./model";
import { PlannerUI } from "./ui";
import {
  diagnostics,
  log,
  change,
  reportError,
  patch,
  lifecycle,
  guard,
} from "./log";
import {
  inspectDOM,
  inspectUI,
  routeReport,
  capabilities,
  SELECTORS,
} from "./inspection";
import type { Square } from "chess.js";

log("INFO", "BOOT", "Move-planner module source loaded", {
  url: location.href,
  readyState: document.readyState,
});
const root = window as any;
if (root.__lichessMovePlannerModuleStarted) {
  reportError(
    "BOOT",
    "duplicate module initialization",
    new Error("Move planner source executed twice"),
  );
  lifecycle("ERROR", "Duplicate module source; second initialization blocked");
} else {
  root.__lichessMovePlannerModuleStarted = true;
  start();
}
function start() {
  patch({ plannerSourceLoaded: true });
  log("INFO", "BOOT", "Module registered", {
    moduleId: "move_planner",
    manager:
      "Per-module script; shared lib/modules.js eligibility helpers, no global manager",
  });
  let enabled = false,
    waitForFirstMove = true,
    settingsReceived = false,
    ctrl: Round,
    planner: PlannerSession | undefined;
  let attached:
    | {
        board: HTMLElement;
        cg: Round;
        ui: PlannerUI;
        instanceId: string;
        bindingId: string;
        redraw: () => void;
        dispose: () => void;
      }
    | undefined;
  let queued = false,
    observing = false,
    lastPath = location.pathname,
    attempts = 0;
  let mutationCount = 0,
    lastMutationReport = 0,
    lastStructure = "",
    localSerial = 0;
  let failure: string | null = null;
  const reasons = new Set<string>();
  let restoreHistory: (() => void) | undefined;
  const boot = performance.now();
  const observer = new MutationObserver(
    guard("LIFECYCLE", "mutation observer", (records) => {
      // Diagnostic indicator changes are not planner initialization triggers.
      const relevant = records.filter(
        (record: MutationRecord) =>
          !(
            record.target instanceof Element &&
            record.target.closest("#la-mp-diagnostics")
          ) &&
          !(
            record.addedNodes.length + record.removedNodes.length > 0 &&
            [...record.addedNodes, ...record.removedNodes].every(
              (node) =>
                node instanceof Element && node.id === "la-mp-diagnostics",
            )
          ),
      );
      if (relevant.length) {
        mutationCount += relevant.length;
        queue("DOM mutation batch");
      }
    }),
  );
  log("DEBUG", "LIFECYCLE", "MutationObserver created", {
    purpose: "Board discovery, replacements, controls remount, offline class",
  });
  diagnostics()?.bind(() => ({
    url: location.href,
    readyState: document.readyState,
    enabled,
    route: routeReport(ctrl),
    board: inspectDOM(),
    capabilities: capabilities(ctrl),
    ui: inspectUI(),
    bootstrap: bootstrapReport(),
    instanceId: attached?.instanceId ?? null,
    boardBinding: attached?.bindingId ?? null,
    listeners: {
      domObserver: observing,
      moveObserver: !!attached && observing && ctrl?.redraw === attached.redraw,
      arrowInput: !!attached && arrowHookInstalled(attached.cg),
      middleMouse: !!attached && attached.ui.listenersActive(),
      navigation: observing,
    },
    scenarios: planner?.diagnosticState().scenarios ?? [],
    scheduler: planner?.diagnosticState().scheduler ?? { initialized: false },
    lastKnownFen: planner?.diagnosticState().lastKnownFen ?? null,
    lastKnownMove: planner?.diagnosticState().lastKnownMove ?? null,
    discovery: { attempts, elapsedMs: Math.round(performance.now() - boot) },
    failure,
  }));
  function queue(reason: string) {
    reasons.add(reason);
    if (queued) return;
    queued = true;
    queueMicrotask(
      guard("LIFECYCLE", "queued refresh", () => {
        queued = false;
        const sources = [...reasons];
        reasons.clear();
        refresh(sources);
      }),
    );
  }
  function stop(reason: string, preserve = false) {
    const old = attached;
    attached = undefined;
    if (old || planner)
      log("INFO", "LIFECYCLE", "Cleanup old module instance", {
        instanceId: old?.instanceId,
        bindingId: old?.bindingId,
        reason,
        preserveScenarios: preserve,
      });
    planner?.suspend(reason);
    try {
      old?.dispose();
    } catch (error) {
      reportError("LIFECYCLE", "dispose board binding", error, {
        instanceId: old?.instanceId,
        reason,
      });
    }
    if (old) diagnostics()?.deactivate(old.instanceId);
    patch({ instanceId: null, boardBinding: null });
    if (!preserve) {
      planner?.dispose();
      planner = undefined;
    }
  }
  function refresh(sources: string[]) {
    attempts++;
    try {
      if (lastPath !== location.pathname) {
        log("INFO", "ROUTE", "SPA route changed", {
          from: lastPath,
          to: location.pathname,
          sources,
        });
        stop("route left");
        lastPath = location.pathname;
        failure = null;
      }
      const board = document.querySelector<HTMLElement>(SELECTORS.board),
        dom = inspectDOM(),
        caps = capabilities(ctrl),
        route = routeReport(ctrl);
      change(
        "dom-discovery",
        board ? "DEBUG" : "WARN",
        "BOARD",
        "Board and UI target discovery",
        { lookups: dom },
      );
      change(
        "capabilities",
        "INFO",
        "CHESSGROUND",
        "Private API capability report",
        caps,
      );
      change(
        "route",
        route.supported ? "INFO" : "WARN",
        "ROUTE",
        "Route/playability evaluation",
        route,
      );
      const structure = JSON.stringify([dom.board, dom.chatTabs, dom.panel]);
      if (
        mutationCount &&
        (structure !== lastStructure ||
          performance.now() - lastMutationReport > 5000)
      ) {
        log("DEBUG", "LIFECYCLE", "Aggregated DOM mutations", {
          count: mutationCount,
          structuralChange: structure !== lastStructure,
          boardReplaced: !!attached && attached.board !== board,
          nativePanelAvailable: dom.chatTabs.success,
          panelConnected: !!document.querySelector(".la-plans")?.isConnected,
          action:
            attached && attached.board !== board
              ? "rebind board"
              : "reevaluate discovery/mount",
        });
        mutationCount = 0;
        lastMutationReport = performance.now();
      }
      lastStructure = structure;
      if (!enabled) {
        stop("disabled or settings pending");
        const settingsFailed = !!diagnostics()?.status().settings?.error;
        lifecycle(
          settingsFailed ? "ERROR" : settingsReceived ? "DISABLED" : "BOOTING",
          settingsFailed
            ? "Settings storage/resolution failed; automation disabled"
            : settingsReceived
              ? "Module setting disabled"
              : "Waiting for isolated-world settings",
        );
        return;
      }
      if (!route.supportedPath) {
        stop("unsupported route");
        lifecycle("UNSUPPORTED PAGE", route.reason!);
        return;
      }
      if (!ctrl) {
        lifecycle(
          board ? "WAITING FOR CONTROLLER" : "WAITING FOR BOARD",
          "Round controller not captured; inspect BOOT/CHESSGROUND logs",
        );
        return;
      }
      if (
        attached &&
        (!board || attached.board !== board || attached.cg !== ctrl.chessground)
      ) {
        log("INFO", "BOARD", "Board replaced or removed", {
          bindingId: attached.bindingId,
          newBoardFound: !!board,
        });
        stop("board replaced", true);
      }
      if (!board) {
        lifecycle(
          "WAITING FOR BOARD",
          "Expected cg-board selector has no match",
        );
        return;
      }
      if (!route.supported) {
        stop(route.reason!);
        lifecycle("UNSUPPORTED PAGE", route.reason!);
        return;
      }
      const snapshot = readRound(ctrl);
      if (!snapshot?.active) {
        stop("Live history could not be verified");
        lifecycle(
          "ERROR",
          "Live game history unavailable or inconsistent; inspect RECONCILE",
        );
        return;
      }
      if (!attached) attach(board);
      if (attached) {
        planner!.update(snapshot);
        attached.ui.render(
          planner!.scenarios,
          planner!.workingId,
          planner!.diagnosticState().scheduler,
        );
        const ui = inspectUI();
        const usable =
          arrowHookInstalled(attached.cg) &&
          ui.panel.connected &&
          ui.tab.connected &&
          (ui.intentionallyHidden || ui.panel.visible) &&
          ui.cssLoaded;
        lifecycle(
          usable ? "READY" : "ERROR",
          usable
            ? "Board, input hook, planner tab and CSS verified"
            : ui.nativePanelFound
              ? "Binding incomplete: check planner tab/CSS and arrow hook"
              : "Native Chat/Notes panel unavailable; planner pane not mounted",
        );
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      reportError("LIFECYCLE", "initialize/refresh", error, {
        attempt: attempts,
        sources,
      });
      stop("initialization exception");
      lifecycle("ERROR", failure);
    }
  }
  function attach(board: HTMLElement) {
    const wrap = board.closest<HTMLElement>(".cg-wrap"),
      round = ctrl,
      cg = ctrl.chessground;
    lifecycle("INITIALIZING", "Board binding requested");
    log("INFO", "BOOT", "Move-planner initialization entered", {
      attempt: attempts,
      elapsedMs: Math.round(performance.now() - boot),
    });
    if (
      !wrap ||
      cg?.state?.dom?.elements?.board !== board ||
      typeof round.redraw !== "function" ||
      typeof cg.setShapes !== "function" ||
      !Array.isArray(cg.state.drawable?.shapes)
    ) {
      reportError(
        "CHESSGROUND",
        "attach private hooks",
        new Error("Required board identity/drawable/redraw API unavailable"),
        { capabilities: capabilities(ctrl) },
      );
      lifecycle(
        "ERROR",
        "Required Chessground hook unavailable; no unsafe fallback selected",
      );
      return;
    }
    const instanceId = diagnostics()?.next("MP-") ?? `MP-${++localSerial}`,
      bindingId = diagnostics()?.next("B") ?? `B${localSerial}`;
    diagnostics()?.activate(instanceId);
    patch({ instanceId, boardBinding: bindingId });
    planner ??= new PlannerSession(
      () => (enabled && attached?.board.isConnected ? readRound(ctrl) : null),
      (move, snapshot) => sendRoundMove(ctrl, move, snapshot),
      (message) => attached?.ui.notify(message),
      () => {
        if (attached && planner)
          attached.ui.render(
            planner.scenarios,
            planner.workingId,
            planner.diagnosticState().scheduler,
          );
      },
    );
    let ui: PlannerUI | undefined, releaseArrows: (() => void) | undefined;
    planner.setWaitForFirstMove(waitForFirstMove);
    const original = round.redraw;
    const redraw = function (this: unknown, ...args: unknown[]) {
      try {
        const result = original.apply(this, args);
        queue("round.redraw / confirmed-history observation");
        return result;
      } catch (error) {
        reportError("RECONCILE", "round.redraw callback", error, {
          instanceId,
          bindingId,
        });
        throw error;
      }
    };
    try {
      ui = new PlannerUI(
        board,
        wrap,
        () => cg.state.orientation,
        (id) => planner?.remove(id),
        () => planner?.save(),
      );
      const addArrow = (
        from: string,
        to: string,
        promotion?: Promotion,
        expected?: Scenario,
      ) => {
        log("DEBUG", "ARROW", "Arrow routed to working scenario", {
          from,
          to,
          scenarioId: `S${planner?.workingId}`,
          instanceId,
          bindingId,
        });
        try {
          planner!.addArrow(from as Square, to as Square, promotion, expected);
          ui!.activate();
        } catch (error) {
          if (error instanceof PromotionRequired) {
            const scenario = planner!.scenarios.find(
              (s) => s.id === planner!.workingId,
            )!;
            ui!.choosePromotion(scenario, (piece) =>
              addArrow(from, to, piece, scenario),
            );
            queue("promotion choice requested");
            return;
          }
          if (!(error instanceof PlanningError))
            reportError("ARROW", "process native arrow callback", error, {
              from,
              to,
              instanceId,
              bindingId,
              scenarioId: planner?.workingId,
            });
          log("WARN", "ARROW", "Arrow rejected", {
            from,
            to,
            reason: error instanceof Error ? error.message : String(error),
            instanceId,
            bindingId,
          });
          ui!.notify(
            error instanceof Error ? error.message : "Invalid planned move.",
          );
        }
        queue("arrow input completed");
      };
      releaseArrows = captureArrows(cg, addArrow);
      round.redraw = redraw;
      attached = {
        board,
        cg,
        ui,
        instanceId,
        bindingId,
        redraw,
        dispose: () => {
          releaseArrows?.();
          ui?.dispose();
          if (round.redraw === redraw) round.redraw = original;
        },
      };
      log("INFO", "LIFECYCLE", "Planner initialized / board rebound", {
        instanceId,
        bindingId,
        gameId: round.data.game.id,
        historyObserver: "round.redraw + coalesced DOM observer",
        arrowInputInstalled: arrowHookInstalled(cg),
      });
    } catch (error) {
      releaseArrows?.();
      ui?.dispose();
      diagnostics()?.deactivate(instanceId);
      throw error;
    }
  }
  function configure(value: boolean, reason: string) {
    enabled = value;
    log("INFO", "BOOT", "Move-planner initialization requested", {
      enabled,
      reason,
      controllerCaptured: !!ctrl,
    });
    if (value && !observing) {
      observer.observe(document, { childList: true, subtree: true });
      if (document.body)
        observer.observe(document.body, {
          attributes: true,
          attributeFilter: ["class"],
        });
      observing = true;
      for (const type of [
        "popstate",
        "hashchange",
        "mouseup",
        "online",
        "offline",
      ])
        window.addEventListener(type, onNavigation);
      const push = history.pushState,
        replace = history.replaceState;
      const wrap =
        (fn: typeof push) =>
        (...args: Parameters<typeof push>) => {
          const old = location.href;
          const result = fn.apply(history, args);
          log("INFO", "ROUTE", "History navigation requested", {
            from: old,
            to: location.href,
          });
          queue("history API");
          return result;
        };
      const newPush = wrap(push),
        newReplace = wrap(replace);
      history.pushState = newPush;
      history.replaceState = newReplace;
      restoreHistory = () => {
        if (history.pushState === newPush) history.pushState = push;
        if (history.replaceState === newReplace) history.replaceState = replace;
      };
      log("INFO", "LIFECYCLE", "Observers and navigation listeners installed", {
        root: "document",
        options: { childList: true, subtree: true },
        bodyAttributes: ["class"],
        events: ["popstate", "hashchange", "mouseup", "online", "offline"],
        history: ["pushState", "replaceState"],
        controllerRequired: false,
      });
    } else if (!value) {
      observer.disconnect();
      observing = false;
      restoreHistory?.();
      restoreHistory = undefined;
      for (const type of [
        "popstate",
        "hashchange",
        "mouseup",
        "online",
        "offline",
      ])
        window.removeEventListener(type, onNavigation);
      log(
        "INFO",
        "LIFECYCLE",
        "Planner observers/navigation listeners removed",
        { reason },
      );
    }
    refresh([reason]);
  }
  function onNavigation(event: Event) {
    queue(event.type);
  }
  document.addEventListener(
    "lichess-auto:planner-setting",
    guard("SETTINGS", "MAIN enable callback", (event: Event) => {
      const detail = (event as CustomEvent).detail;
      const settings =
        typeof detail === "string" ? JSON.parse(detail) : { enabled: detail };
      settingsReceived = true;
      waitForFirstMove = settings.waitForFirstMove !== false;
      log("INFO", "SETTINGS", "MAIN received resolved enable state", {
        enabled: settings.enabled,
        waitForFirstMove,
      });
      configure(settings.enabled === true, "settings relay");
      planner?.setWaitForFirstMove(waitForFirstMove);
    }),
  );
  window.addEventListener(
    "pagehide",
    guard("LIFECYCLE", "pagehide", () => configure(false, "pagehide")),
  );
  window.addEventListener(
    "pageshow",
    guard("LIFECYCLE", "pageshow", () =>
      document.dispatchEvent(new Event("lichess-auto:planner-ready")),
    ),
  );
  log(
    "INFO",
    "LIFECYCLE",
    "Permanent handshake/page lifecycle listeners installed",
    { events: ["planner-setting", "pagehide", "pageshow"] },
  );
  try {
    captureRound((value) => {
      log("INFO", "CHESSGROUND", "Round controller received", {
        capabilities: capabilities(value),
      });
      stop("new round controller", true);
      ctrl = value;
      configure(enabled, "round controller captured");
    });
  } catch (error) {
    reportError("BOOT", "install round capture", error);
    lifecycle("ERROR", "Round loader hook installation failed");
  }
  document.dispatchEvent(new Event("lichess-auto:planner-ready"));
  log("INFO", "BOOT", "MAIN readiness handshake emitted");
  queue("initial startup discovery");
}
