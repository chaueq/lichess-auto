import {
  BUILD,
  Diagnostics,
  serializable,
  type DiagnosticEvent,
} from "./diagnostics";
import { mountIndicator } from "./debug-ui";
import { inspectDOM, inspectUI, routeReport } from "./inspection";

const root = window as any;
if (root.__lichessMovePlannerDiagnosticsInternal) {
  root.__lichessMovePlannerDiagnosticsInternal.error(
    "BOOT",
    "duplicate diagnostic entry",
    new Error("MAIN diagnostics loaded twice"),
  );
} else {
  const diag = new Diagnostics("MAIN");
  root.__lichessMovePlannerDiagnosticsInternal = diag;
  diag.log("INFO", "BOOT", "MAIN diagnostics content script loaded", {
    build: BUILD,
    url: location.href,
    readyState: document.readyState,
    registration: "manifest MAIN document_start; diagnostics precede planner",
  });
  diag.patch({
    url: location.href,
    readyState: document.readyState,
    mainLoaded: true,
    plannerSourceLoaded: false,
    settings: { loaded: false },
  });
  diag.bind(() => ({
    url: location.href,
    readyState: document.readyState,
    route: routeReport(),
    board: inspectDOM(),
    ui: inspectUI(),
  }));
  root.__lichessMovePlannerDebug = Object.freeze({
    status: () => diag.status(),
    dump: () => diag.dump(),
    clear: () => diag.clear(),
    scenarios: () => diag.status().scenarios ?? [],
    board: () => ({
      lookup: inspectDOM(),
      capabilities: diag.status().capabilities ?? null,
    }),
    selfTest: () => diag.selfTest(),
    setVerbose: (enabled = true) => diag.setVerbose(!!enabled),
  });
  const renderIndicator = mountIndicator(diag);
  document.addEventListener("lichess-auto:planner-diagnostics-request", () =>
    document.dispatchEvent(new Event("lichess-auto:planner-diagnostics-ready")),
  );
  document.dispatchEvent(new Event("lichess-auto:planner-diagnostics-ready"));
  let isolatedSequence = 0;
  document.addEventListener("lichess-auto:planner-diagnostics", (event) => {
    try {
      const packet = JSON.parse((event as CustomEvent).detail);
      if (packet.world !== "ISOLATED") return;
      for (const event of (packet.events ?? []).slice(
        -1200,
      ) as DiagnosticEvent[]) {
        if (
          !Number.isInteger(event.sequence) ||
          event.sequence <= isolatedSequence
        )
          continue;
        isolatedSequence = event.sequence;
        diag.log(
          ["DEBUG", "INFO", "WARN", "ERROR"].includes(event.level)
            ? event.level
            : "WARN",
          event.category,
          event.message,
          {
            ...serializable(event.data),
            sourceWorld: "ISOLATED",
            sourceTimestamp: event.timestamp,
            sourceSequence: event.sequence,
          },
        );
      }
      if (packet.state)
        diag.patch({
          isolatedLoaded: true,
          settings: packet.state.settings,
          registration: packet.state.registration,
          isolatedBuild: packet.state.build,
        });
    } catch (error) {
      diag.error("BOOT", "receive isolated diagnostic packet", error);
    }
  });
  const pageError = (event: ErrorEvent) => {
    if (
      /move-planner|__lichessMovePlanner/.test(
        `${event.filename} ${event.error?.stack ?? ""}`,
      )
    ) {
      diag.error(
        "GLOBAL",
        "uncaught move-planner exception",
        event.error ?? new Error(event.message),
        { filename: event.filename, line: event.lineno, column: event.colno },
      );
      diag.setLifecycle("ERROR", "Uncaught module exception");
    }
  };
  window.addEventListener("error", pageError);
  window.addEventListener("unhandledrejection", (event) => {
    const error = event.reason;
    // Record unknown-origin rejections separately as context, never misattribute
    // arbitrary Lichess/site errors as planner failures.
    if (/move-planner/.test(error?.stack ?? "")) {
      diag.error("GLOBAL", "unhandled planner promise rejection", error);
      diag.setLifecycle("ERROR", "Unhandled module promise rejection");
    } else
      diag.change(
        "page-rejection",
        "WARN",
        "ERROR",
        "Page promise rejection (origin unconfirmed)",
        { error },
        5000,
      );
  });
  // Passive raw gestures remain visible even if Chessground/controller binding fails.
  for (const type of [
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "auxclick",
  ])
    document.addEventListener(
      type,
      (event) => {
        const target =
          event.target instanceof Element
            ? event.target.closest("cg-board,.cg-wrap")
            : null;
        if (!target) return;
        const e = event as MouseEvent,
          board = target.matches("cg-board")
            ? target
            : target.querySelector("cg-board");
        const box = board?.getBoundingClientRect(),
          orientation = diag.status().capabilities?.orientation;
        let square: string | null = null;
        if (
          box?.width &&
          box.height &&
          ["white", "black"].includes(orientation)
        ) {
          let file = Math.floor(((e.clientX - box.x) * 8) / box.width),
            rank = 7 - Math.floor(((e.clientY - box.y) * 8) / box.height);
          if (orientation === "black") {
            file = 7 - file;
            rank = 7 - rank;
          }
          if (file >= 0 && file < 8 && rank >= 0 && rank < 8)
            square = String.fromCharCode(97 + file) + (rank + 1);
        }
        diag.log("DEBUG", "INPUT", `raw ${type}`, {
          button: e.button,
          buttons: e.buttons,
          square,
          isTrusted: e.isTrusted,
          defaultPrevented: e.defaultPrevented,
          plannerBound: diag.status().listeners?.arrowInput ?? false,
        });
      },
      { capture: true, passive: true },
    );
  diag.log("INFO", "INPUT", "Diagnostic raw gesture listeners installed", {
    target: "document",
    capture: true,
    passive: true,
    types: ["pointerdown", "pointerup", "mousedown", "mouseup", "auxclick"],
    pointermove: false,
  });
  diag.log("INFO", "BOOT", "Debug API exposed", {
    namespace: "window.__lichessMovePlannerDebug",
    consoleDebugDefault: true,
    bufferCapacity: 1200,
  });
  document.dispatchEvent(new Event("lichess-auto:planner-diagnostics-request"));
  // Bounded startup probes, not a polling/initialization dependency. They also
  // expose total failure of the planner bundle and refresh the fallback badge.
  const timers = [2000, 5000, 15000].map((delay) =>
    setTimeout(() => {
      try {
        const s = diag.status();
        renderIndicator();
        diag.log(
          s.lifecycleState === "READY" ? "INFO" : "WARN",
          "BOOT",
          "Startup diagnostics",
          {
            probeAfterMs: delay,
            enabled: s.enabled,
            routeSupported: s.route?.supported,
            gameId: s.route?.gameId,
            boardFound: s.board?.board?.success,
            chessgroundFound: s.capabilities?.instanceReference ?? false,
            arrowInputInstalled: s.listeners?.arrowInput ?? false,
            uiMounted: s.ui?.panel?.connected ?? false,
            lifecycleState: s.lifecycleState,
            reason: s.lifecycleReason,
            errors: diag.dump().errors.length,
            plannerSourceLoaded: s.plannerSourceLoaded,
            settingsLoaded: s.settings?.loaded ?? false,
          },
        );
        if (!s.plannerSourceLoaded) {
          diag.setLifecycle(
            "ERROR",
            "Planner source never executed; inspect bundle/manifest",
          );
        } else if (
          !s.capabilities?.controllerReference &&
          s.route?.supportedPath
        )
          diag.change(
            "missing-controller",
            "WARN",
            "CHESSGROUND",
            "Round controller unavailable after startup probe",
            {
              elapsedMs: delay,
              expected: "site.asset round initializer return",
              bootstrap: s.bootstrap,
            },
          );
      } catch (error) {
        diag.error("BOOT", "startup summary", error);
      }
    }, delay),
  );
  window.addEventListener("pagehide", () => timers.forEach(clearTimeout), {
    once: true,
  });
}
