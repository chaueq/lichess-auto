import { BUILD, Diagnostics } from "./diagnostics";
import { mountIndicator } from "./debug-ui";
import { inspectDOM, inspectUI, routeReport } from "./inspection";
declare const chrome: any;
declare function getSettings(
  report?: (event: string, data: any) => void,
): Promise<any>;

const diag = new Diagnostics("ISOLATED");
(globalThis as any).__lichessMovePlannerDiagnosticsInternal = diag;
// Also available from DevTools' extension execution context if MAIN never runs.
(globalThis as any).__lichessMovePlannerDebug = Object.freeze({
  status: () => diag.status(),
  dump: () => diag.dump(),
  clear: () => diag.clear(),
  scenarios: () => [],
  board: () => ({ lookup: inspectDOM(), capabilities: null }),
  selfTest: () => diag.selfTest(),
  setVerbose: (enabled = true) => diag.setVerbose(!!enabled),
});
diag.bind(() => ({
  url: location.href,
  readyState: document.readyState,
  route: routeReport(),
  board: inspectDOM(),
  ui: inspectUI(),
  plannerSourceLoaded: false,
  capabilities: {
    instanceReference: false,
    reason:
      "Private page objects are unavailable in isolated world; use MAIN dump when available",
  },
  listeners: { arrowInput: false, moveObserver: false },
  scheduler: { initialized: false },
  scenarios: [],
  lastKnownFen: null,
  lastKnownMove: null,
}));
const publish = (events = diag.dump().events) => {
  try {
    document.dispatchEvent(
      new CustomEvent("lichess-auto:planner-diagnostics", {
        detail: JSON.stringify({
          world: "ISOLATED",
          events,
          state: diag.status(),
        }),
      }),
    );
  } catch (error) {
    console.error(
      "[MovePlanner][ERROR] Isolated diagnostic transport failed",
      error,
    );
  }
};
diag.onEvent = (event) => publish([event]);
diag.log("INFO", "BOOT", "ISOLATED settings content script loaded", {
  build: BUILD,
  url: location.href,
  readyState: document.readyState,
});
let mainDiagnosticsReady = false;
document.addEventListener("lichess-auto:planner-diagnostics-ready", () => {
  mainDiagnosticsReady = true;
});
document.dispatchEvent(new Event("lichess-auto:planner-diagnostics-request"));
let revision = 0;
async function sync(reason: string) {
  const current = ++revision;
  let storageError: unknown;
  diag.log("INFO", "SETTINGS", "Settings resolution requested", {
    reason,
    revision: current,
  });
  try {
    if (typeof getSettings !== "function")
      throw new Error("Shared getSettings helper is unavailable");
    const settings = await getSettings((event, data) => {
      if (event === "error") {
        storageError = data.error;
        diag.error("SETTINGS", "shared settings read", data.error);
      } else
        diag.log(data?.malformed ? "WARN" : "DEBUG", "SETTINGS", event, data);
    });
    if (current !== revision) {
      diag.log(
        "DEBUG",
        "SETTINGS",
        "Superseded async settings result ignored",
        { revision: current, latest: revision },
      );
      return;
    }
    const enabled = settings?.modules?.move_planner?.enabled;
    const waitForFirstMove =
      settings?.modules?.move_planner?.waitForFirstMove !== false;
    if (typeof enabled !== "boolean")
      throw new Error("Resolved move_planner.enabled is not boolean");
    diag.patch({
      settings: {
        loaded: !storageError,
        error: storageError ?? null,
        resolvedEnabled: enabled,
        waitForFirstMove,
        revision: current,
      },
      enabled,
    });
    diag.log(
      "INFO",
      "SETTINGS",
      enabled
        ? "Module enabled; initialization requested"
        : "Module disabled; planner initialization skipped",
      { resolvedEnabled: enabled, storageReadSucceeded: !storageError },
    );
    publish();
    document.dispatchEvent(
      new CustomEvent("lichess-auto:planner-setting", {
        detail: JSON.stringify({ enabled, waitForFirstMove }),
      }),
    );
    diag.log("DEBUG", "SETTINGS", "Enable state dispatched to MAIN world", {
      enabled,
      revision: current,
    });
  } catch (error) {
    if (current !== revision) {
      diag.log(
        "WARN",
        "SETTINGS",
        "Superseded async settings failure ignored",
        {
          revision: current,
          latest: revision,
          error,
        },
      );
      return;
    }
    diag.error("SETTINGS", "resolve and relay settings", error, {
      revision: current,
    });
    diag.patch({
      settings: { loaded: false, error, resolvedEnabled: false },
      enabled: false,
    });
    publish();
    document.dispatchEvent(
      new CustomEvent("lichess-auto:planner-setting", { detail: false }),
    );
  }
}
try {
  const manifest = chrome.runtime.getManifest();
  const registrations = manifest.content_scripts?.filter((entry: any) =>
    entry.js?.some((file: string) => file.includes("move-planner")),
  );
  diag.patch({
    registration: {
      extensionVersion: manifest.version,
      moduleId: "move_planner",
      contentScripts: registrations,
      sharedSettingsHelper: typeof getSettings === "function",
      moduleHelpers: typeof (globalThis as any).isModuleEnabled === "function",
      globalModuleManager:
        "none; individual scripts use shared eligibility helpers",
    },
  });
  diag.log(
    "INFO",
    "BOOT",
    "Manifest registration and shared helpers inspected",
    diag.status().registration,
  );
  chrome.storage.onChanged.addListener((changes: any, area: string) => {
    if (area === "local" && (changes.settings || changes.prefs)) {
      diag.log("INFO", "SETTINGS", "Relevant Chrome storage change", {
        area,
        keys: Object.keys(changes).filter((key) =>
          ["settings", "prefs"].includes(key),
        ),
      });
      void sync("storage.onChanged");
    }
  });
  document.addEventListener("lichess-auto:planner-ready", () => {
    diag.log("INFO", "BOOT", "MAIN readiness handshake received");
    void sync("MAIN ready handshake");
  });
  document.addEventListener("lichess-auto:planner-diagnostics-request", () =>
    publish(),
  );
  diag.log("INFO", "LIFECYCLE", "Settings/diagnostics listeners installed", {
    listeners: [
      "chrome.storage.onChanged",
      "planner-ready",
      "planner-diagnostics-request",
    ],
  });
  void sync("isolated startup");
} catch (error) {
  diag.error("BOOT", "isolated startup", error);
  diag.patch({ settings: { loaded: false, error } });
}
// A broken MAIN script retains the isolated-world diagnostic API; no floating UI.
const fallback = setTimeout(() => {
  if (!mainDiagnosticsReady) {
    diag.error(
      "BOOT",
      "MAIN diagnostics handshake",
      new Error("No MAIN diagnostic handshake after 2 seconds"),
    );
    diag.setLifecycle("ERROR", "MAIN diagnostics unavailable");
    mountIndicator(diag);
  }
}, 2000);
window.addEventListener("pagehide", () => clearTimeout(fallback), {
  once: true,
});
