console.info("[MovePlanner][BOOT] Content script bundle executing", {"version":"1.0.1","buildId":"1.0.1+diag.89e6eec5a28c","builtAt":"2026-10-05T23:01:10.936Z","mode":"unpacked-diagnostic","diagnostics":true});
"use strict";
(() => {
  // <define:__MP_BUILD__>
  var define_MP_BUILD_default = { version: "1.0.1", buildId: "1.0.1+diag.89e6eec5a28c", builtAt: "2026-10-05T23:01:10.936Z", mode: "unpacked-diagnostic", diagnostics: true };

  // modules/move-planner/src/diagnostics.ts
  var BUILD = typeof define_MP_BUILD_default === "undefined" ? {
    version: "source-test",
    buildId: "source-test",
    builtAt: "unbundled",
    mode: "test",
    diagnostics: true
  } : define_MP_BUILD_default;
  function redact(value) {
    return value.replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/g, "$1[query-redacted]").replace(
      /\/([a-zA-Z0-9]{8})[a-zA-Z0-9]{4}(?=[/\s?#:"'\[]|$)/g,
      "/$1[private-suffix-redacted]"
    );
  }
  function describeElement(element) {
    try {
      const el = element;
      if (!el || el.nodeType !== 1) return null;
      const data = {};
      for (const attr of [...el.attributes])
        if (/^data-(?:state|ply|orientation|color|board|game-id)$/.test(attr.name))
          data[attr.name] = redact(attr.value);
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id,
        classes: el.getAttribute("class") ?? "",
        connected: el.isConnected,
        data
      };
    } catch {
      return { unavailable: true };
    }
  }
  function serializable(value, maxDepth = 7) {
    const seen = /* @__PURE__ */ new WeakSet();
    let nodes = 0;
    const visit = (v, depth) => {
      try {
        if (++nodes > 2500) return "[node budget]";
        if (v === void 0) return "[undefined]";
        if (v === null || typeof v === "boolean") return v;
        if (typeof v === "string") return redact(v).slice(0, 6e3);
        if (typeof v === "number") return Number.isFinite(v) ? v : String(v);
        if (typeof v === "bigint" || typeof v === "symbol") return String(v);
        if (typeof v === "function") return "[function]";
        if (v instanceof Error || typeof v.message === "string" && typeof v.stack === "string")
          return {
            name: v.name,
            message: redact(v.message),
            stack: redact(v.stack ?? "").slice(0, 1e4)
          };
        if (v.nodeType === 1) return describeElement(v);
        if (depth >= maxDepth) return "[depth limit]";
        if (seen.has(v)) return "[circular]";
        seen.add(v);
        if (Array.isArray(v))
          return v.slice(0, 200).map((item) => visit(item, depth + 1));
        const result = {};
        for (const key of Object.keys(v).slice(0, 80)) {
          if (/^(?:token|authorization|cookie|password|playerToken)$/i.test(key)) {
            result[key] = "[redacted]";
            continue;
          }
          try {
            result[key] = visit(v[key], depth + 1);
          } catch {
            result[key] = "[unreadable]";
          }
        }
        return result;
      } catch {
        return "[unavailable]";
      }
    };
    return visit(value, 0);
  }
  function checklist(state) {
    const check = (name, ok, reason) => ({
      name,
      result: ok ? "PASS" : "FAIL",
      reason: ok ? "Verified" : reason
    });
    return [
      check(
        "diagnostics source loaded",
        state.diagnosticsLoaded,
        "Diagnostic entry did not run"
      ),
      check(
        "planner source loaded",
        state.plannerSourceLoaded,
        "MAIN planner bundle has not executed; check content-script registration/errors"
      ),
      check(
        "settings loaded",
        state.settings?.loaded && !state.settings?.error,
        state.settings?.error?.message ?? "No successful isolated-world settings result received"
      ),
      check(
        "module enabled",
        state.enabled === true,
        "Setting disabled, unavailable, or not relayed"
      ),
      check(
        "supported live game route",
        state.route?.supported,
        state.route?.reason ?? "No route result"
      ),
      check(
        "board found",
        state.board?.board?.matches > 0,
        "No .round__app .main-board cg-board"
      ),
      check(
        "Chessground found",
        state.capabilities?.instanceReference,
        "No round.chessground reference captured"
      ),
      check(
        "arrow input hook installed",
        state.listeners?.arrowInput === true,
        "Drawable callback missing, replaced, or not installed"
      ),
      check(
        "planner tab target found",
        state.board?.chatTabs?.matches > 0,
        "Native Chat/Notes tab strip unavailable"
      ),
      check(
        "planner tab and pane mounted",
        state.ui?.panel?.connected && state.ui?.tab?.connected && (state.ui?.intentionallyHidden || state.ui?.panel?.visible),
        "Planner tab/pane disconnected, or selected pane not visible"
      ),
      check(
        "planner CSS loaded",
        state.ui?.cssLoaded,
        "Expected --la-planner-css marker absent"
      ),
      check(
        "move observer installed",
        state.listeners?.moveObserver === true,
        "Round redraw wrapper or DOM observer not attached"
      ),
      check(
        "scheduler initialized",
        state.scheduler?.initialized,
        "No active PlannerSession"
      ),
      check(
        "single active instance",
        state.activeInstances?.length === 1,
        `Active instances: ${state.activeInstances?.join(", ") || "none"}`
      )
    ];
  }
  var Diagnostics = class {
    constructor(world = "MAIN", build = BUILD, limit = 1200, sink = (event) => {
      const method = event.level === "ERROR" ? "error" : event.level === "WARN" ? "warn" : event.level === "DEBUG" ? "debug" : "info";
      console[method](
        `[MovePlanner][${event.category}][${event.level}] ${event.message}`,
        { world: event.world, ...event.data }
      );
    }) {
      this.world = world;
      this.build = build;
      this.limit = limit;
      this.sink = sink;
    }
    events = [];
    errors = [];
    sequence = 0;
    boot = Date.now();
    dedup = /* @__PURE__ */ new Map();
    counters = /* @__PURE__ */ new Map();
    active = /* @__PURE__ */ new Set();
    provider;
    state = {
      diagnosticsLoaded: true,
      lifecycleState: "BOOTING",
      enabled: null
    };
    verbose = true;
    onEvent;
    onState;
    log(level, category, message, data = {}) {
      try {
        const clean = serializable(data);
        const event = {
          sequence: ++this.sequence,
          timestamp: (/* @__PURE__ */ new Date()).toISOString(),
          elapsedMs: Date.now() - this.boot,
          level,
          category,
          message: redact(message),
          data: serializable({
            instanceId: this.state.instanceId ?? null,
            boardBinding: this.state.boardBinding ?? null,
            ...clean && typeof clean === "object" ? clean : { value: clean }
          }),
          world: this.world
        };
        const encoded = JSON.stringify(event.data);
        if (encoded.length > 48e3)
          event.data = { truncated: true, summary: encoded.slice(0, 47e3) };
        this.events.push(event);
        if (this.events.length > this.limit) this.events.shift();
        if (level === "ERROR") {
          this.errors.push(event);
          if (this.errors.length > 100) this.errors.shift();
        }
        if (this.verbose || level !== "DEBUG") {
          try {
            this.sink(event);
          } catch {
          }
        }
        try {
          this.onEvent?.(event);
        } catch {
        }
      } catch {
      }
    }
    change(key, level, category, message, data, repeatMs = Infinity) {
      try {
        const value = JSON.stringify(serializable(data)), last = this.dedup.get(key), now = Date.now();
        if (last?.value === value && now - last.last < repeatMs) {
          last.suppressed++;
          return;
        }
        this.log(level, category, message, {
          ...serializable(data),
          suppressedRepeats: last?.suppressed ?? 0
        });
        if (this.dedup.size >= 256 && !this.dedup.has(key))
          this.dedup.delete(this.dedup.keys().next().value);
        this.dedup.set(key, { value, last: now, suppressed: 0 });
      } catch {
        this.log("WARN", "ERROR", "Diagnostic deduplication unavailable");
      }
    }
    error(subsystem, operation, error, data = {}) {
      this.log("ERROR", "ERROR", `${subsystem}: ${operation}`, {
        subsystem,
        operation,
        error: serializable(error),
        context: serializable(data),
        snapshot: this.status()
      });
    }
    patch(values) {
      Object.assign(this.state, serializable(values));
      try {
        this.onState?.();
      } catch {
      }
    }
    setLifecycle(state, reason) {
      this.change("lifecycle", "INFO", "LIFECYCLE", `state: ${state}`, {
        state,
        reason
      });
      this.patch({ lifecycleState: state, lifecycleReason: reason });
    }
    bind(provider) {
      this.provider = provider;
    }
    next(prefix) {
      const n = (this.counters.get(prefix) ?? 0) + 1;
      this.counters.set(prefix, n);
      return `${prefix}${n}`;
    }
    activate(id) {
      if (this.active.size && !this.active.has(id) || this.active.has(id)) {
        this.log("ERROR", "LIFECYCLE", "Duplicate module instance detected", {
          requested: id,
          activeInstances: [...this.active]
        });
        this.setLifecycle("ERROR", "Duplicate module instances");
      }
      this.active.add(id);
    }
    deactivate(id) {
      this.active.delete(id);
    }
    status() {
      let live = {};
      try {
        live = this.provider?.() ?? {};
      } catch (error) {
        live = { snapshotError: serializable(error) };
        this.change(
          "snapshot-error",
          "ERROR",
          "ERROR",
          "Diagnostic snapshot provider failed",
          { error }
        );
      }
      return serializable({
        ...this.state,
        ...live,
        activeInstances: [...this.active],
        world: this.world,
        build: this.build
      });
    }
    dump() {
      const state = this.status();
      return {
        schemaVersion: 1,
        extensionVersion: this.build.version,
        buildIdentifier: this.build.buildId,
        build: this.build,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        ...state,
        buffer: {
          capacity: this.limit,
          retained: this.events.length,
          totalEvents: this.sequence
        },
        // Events are already bounded and sanitized. Do not truncate this array to
        // the generic per-field array limit or lose all but the first 200 events.
        events: JSON.parse(JSON.stringify(this.events)),
        errors: JSON.parse(JSON.stringify(this.errors))
      };
    }
    selfTest() {
      const checks = checklist(this.status());
      this.log("INFO", "SELFTEST", "Read-only integration checklist", { checks });
      return checks;
    }
    clear() {
      this.events = [];
      this.errors = [];
      this.dedup.clear();
    }
    controlsEnabled() {
      return this.build.diagnostics || this.verbose;
    }
    setVerbose(enabled) {
      this.verbose = enabled;
      this.onState?.();
      this.log("INFO", "BOOT", "Console DEBUG verbosity changed", {
        enabled,
        bufferAlwaysRecordsDebug: true
      });
    }
  };

  // modules/move-planner/src/debug-ui.ts
  function mountIndicator(diag2) {
    let badge;
    const update = () => {
      try {
        const existing = document.getElementById("la-mp-diagnostics");
        if (diag2.world === "ISOLATED" && existing?.dataset.world === "MAIN")
          return;
        const host = document.querySelector(
          ".la-plans [data-planner-diagnostics]"
        );
        if (!host || !diag2.controlsEnabled()) {
          badge?.remove();
          return;
        }
        if (!badge?.isConnected) {
          existing?.remove();
          badge = document.createElement("details");
          badge.id = "la-mp-diagnostics";
          badge.dataset.world = diag2.world;
          badge.setAttribute("aria-label", "Move Planner diagnostics");
          badge.className = "la-planner-diagnostics";
          const label2 = document.createElement("summary");
          label2.dataset.role = "status";
          badge.append(label2);
          for (const [text2, action] of [
            [
              "Self-test",
              () => {
                diag2.selfTest();
              }
            ],
            [
              "Copy diagnostics",
              async (button) => {
                try {
                  if (!navigator.clipboard?.writeText)
                    throw new Error("Clipboard API unavailable");
                  const payload = JSON.stringify(diag2.dump(), null, 2);
                  await navigator.clipboard.writeText(payload);
                  button.textContent = "Diagnostics copied";
                  diag2.log("INFO", "UI", "Diagnostic dump copied", {
                    bytes: payload.length
                  });
                } catch (error) {
                  diag2.error("UI", "copy diagnostics", error);
                  button.textContent = "Use console copy command";
                  button.title = (diag2.world === "ISOLATED" ? "Select the Lichess Auto extension execution context in DevTools, then: " : "") + "copy(JSON.stringify(window.__lichessMovePlannerDebug.dump(), null, 2))";
                }
              }
            ]
          ]) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = text2;
            button.addEventListener("click", (event) => {
              event.preventDefault();
              event.stopPropagation();
              try {
                void action(button);
              } catch (error) {
                diag2.error("UI", "diagnostic action", error);
              }
            });
            badge.append(button);
          }
          const binding2 = document.createElement("p");
          binding2.dataset.role = "binding";
          badge.append(binding2);
          host.append(badge);
          diag2.log("INFO", "UI", "Planner diagnostics mounted", {
            world: diag2.world,
            placement: "inside Move Planner tab"
          });
        }
        const state = diag2.status();
        const label = badge.querySelector('[data-role="status"]');
        const text = `Diagnostics \xB7 ${diag2.world === "ISOLATED" ? "ERROR \xB7 MAIN diagnostics unavailable" : state.lifecycleState}`;
        if (label.textContent !== text) label.textContent = text;
        const binding = badge.querySelector('[data-role="binding"]');
        const details = `Board binding: ${state.boardBinding ?? "unavailable"}. ${state.lifecycleReason ?? ""}`;
        if (binding.textContent !== details) binding.textContent = details;
        badge.title = state.lifecycleReason ?? "Debug build. Use Self-test and Copy diagnostics.";
      } catch (error) {
        diag2.change(
          "badge-error",
          "ERROR",
          "ERROR",
          "Diagnostic indicator mount failed",
          { error }
        );
      }
    };
    diag2.onState = update;
    document.addEventListener("DOMContentLoaded", update, { once: true });
    document.addEventListener("lichess-auto:planner-diagnostics-mount", update);
    update();
    return update;
  }

  // modules/move-planner/src/panel.ts
  var CHAT_SELECTOR = "main.round .mchat, .round__app .mchat";

  // modules/move-planner/src/inspection.ts
  var SELECTORS = {
    main: ".round__app",
    mainBoard: ".round__app .main-board",
    board: ".round__app .main-board cg-board",
    anyBoard: "cg-board",
    root: ".round__app .cg-wrap",
    clocks: ".round__app .rclock",
    controls: ".round__app .rcontrols",
    history: '.round__app rmoves, .round__app i5d, .round__app [role="log"]',
    chatTabs: "main.round .mchat > .mchat__tabs, .round__app .mchat > .mchat__tabs",
    panel: ".la-plans",
    overlay: ".la-plan-arrows"
  };
  function inspectDOM() {
    const results = {};
    for (const [name, selector] of Object.entries(SELECTORS)) {
      const nodes = document.querySelectorAll(selector);
      results[name] = {
        selector,
        matches: nodes.length,
        selected: describeElement(nodes[0]),
        success: nodes.length > 0
      };
    }
    return results;
  }
  function routeReport(ctrl, path = location.pathname) {
    const match = /^\/([a-zA-Z0-9]{8})(?:[a-zA-Z0-9]{4})?(?:\/(white|black))?\/?$/.exec(path);
    const data = ctrl?.data;
    const supportedPath = !!match;
    const reason = !match ? "Path does not match an 8-character game ID or 12-character player URL" : !ctrl ? "Round controller not captured" : !data ? "Round controller has no data" : data.player?.spectator ? "Spectator board" : data.local ? "Local/analysis board" : data.game?.variant?.key !== "standard" ? `Unsupported variant: ${String(data.game?.variant?.key)}` : !["white", "black"].includes(data.player?.color) ? "Player color could not be resolved" : ![
      data.game?.id,
      data.game?.id + (data.player?.id ?? "")
    ].includes(path.split("/")[1]) ? "Route does not match captured game/player" : typeof ctrl.isPlaying !== "function" ? "round.isPlaying is unavailable" : !ctrl.isPlaying() ? "Round controller reports game not playable" : !(data.game?.status?.id < 30) ? "Game status is finished or unavailable" : ctrl.redirecting ? "Round controller is redirecting" : null;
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
      playerIdAvailable: !!data?.player?.id
    };
  }
  function elementMetrics(el) {
    if (!el)
      return { connected: false, visible: false, reason: "Element absent" };
    const style = el.ownerDocument.defaultView.getComputedStyle(el), box = el.getBoundingClientRect();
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
      visible: el.isConnected && box.width > 0 && box.height > 0 && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0
    };
  }
  function inspectUI() {
    const pane = document.querySelector(".la-plans");
    const tab = document.querySelector(".la-planner-tab");
    return {
      tab: elementMetrics(tab),
      intentionallyHidden: !!pane?.hidden && tab?.getAttribute("aria-selected") === "false",
      nativePanelFound: !!document.querySelector(CHAT_SELECTOR),
      panel: elementMetrics(document.querySelector(".la-plans")),
      overlay: elementMetrics(document.querySelector(".la-plan-arrows")),
      scenarioCount: document.querySelectorAll(".la-line").length,
      cssLoaded: !!document.body && document.defaultView.getComputedStyle(document.body).getPropertyValue("--la-planner-css").trim() === "1",
      stylesheetStrategy: "Manifest CSS; --la-planner-css computed marker (extension sheets may not be enumerable)",
      stylesheetLinks: [
        ...document.querySelectorAll('link[rel="stylesheet"]')
      ].filter((e) => /move-planner/.test(e.href)).map((e) => e.href)
    };
  }

  // modules/move-planner/src/settings-entry.ts
  var diag = new Diagnostics("ISOLATED");
  globalThis.__lichessMovePlannerDiagnosticsInternal = diag;
  globalThis.__lichessMovePlannerDebug = Object.freeze({
    status: () => diag.status(),
    dump: () => diag.dump(),
    clear: () => diag.clear(),
    scenarios: () => [],
    board: () => ({ lookup: inspectDOM(), capabilities: null }),
    selfTest: () => diag.selfTest(),
    setVerbose: (enabled = true) => diag.setVerbose(!!enabled)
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
      reason: "Private page objects are unavailable in isolated world; use MAIN dump when available"
    },
    listeners: { arrowInput: false, moveObserver: false },
    scheduler: { initialized: false },
    scenarios: [],
    lastKnownFen: null,
    lastKnownMove: null
  }));
  var publish = (events = diag.dump().events) => {
    try {
      document.dispatchEvent(
        new CustomEvent("lichess-auto:planner-diagnostics", {
          detail: JSON.stringify({
            world: "ISOLATED",
            events,
            state: diag.status()
          })
        })
      );
    } catch (error) {
      console.error(
        "[MovePlanner][ERROR] Isolated diagnostic transport failed",
        error
      );
    }
  };
  diag.onEvent = (event) => publish([event]);
  diag.log("INFO", "BOOT", "ISOLATED settings content script loaded", {
    build: BUILD,
    url: location.href,
    readyState: document.readyState
  });
  var mainDiagnosticsReady = false;
  document.addEventListener("lichess-auto:planner-diagnostics-ready", () => {
    mainDiagnosticsReady = true;
  });
  document.dispatchEvent(new Event("lichess-auto:planner-diagnostics-request"));
  var revision = 0;
  async function sync(reason) {
    const current = ++revision;
    let storageError;
    diag.log("INFO", "SETTINGS", "Settings resolution requested", {
      reason,
      revision: current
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
          { revision: current, latest: revision }
        );
        return;
      }
      const enabled = settings?.modules?.move_planner?.enabled;
      const waitForFirstMove = settings?.modules?.move_planner?.waitForFirstMove !== false;
      if (typeof enabled !== "boolean")
        throw new Error("Resolved move_planner.enabled is not boolean");
      diag.patch({
        settings: {
          loaded: !storageError,
          error: storageError ?? null,
          resolvedEnabled: enabled,
          waitForFirstMove,
          revision: current
        },
        enabled
      });
      diag.log(
        "INFO",
        "SETTINGS",
        enabled ? "Module enabled; initialization requested" : "Module disabled; planner initialization skipped",
        { resolvedEnabled: enabled, storageReadSucceeded: !storageError }
      );
      publish();
      document.dispatchEvent(
        new CustomEvent("lichess-auto:planner-setting", {
          detail: JSON.stringify({ enabled, waitForFirstMove })
        })
      );
      diag.log("DEBUG", "SETTINGS", "Enable state dispatched to MAIN world", {
        enabled,
        revision: current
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
            error
          }
        );
        return;
      }
      diag.error("SETTINGS", "resolve and relay settings", error, {
        revision: current
      });
      diag.patch({
        settings: { loaded: false, error, resolvedEnabled: false },
        enabled: false
      });
      publish();
      document.dispatchEvent(
        new CustomEvent("lichess-auto:planner-setting", { detail: false })
      );
    }
  }
  try {
    const manifest = chrome.runtime.getManifest();
    const registrations = manifest.content_scripts?.filter(
      (entry) => entry.js?.some((file) => file.includes("move-planner"))
    );
    diag.patch({
      registration: {
        extensionVersion: manifest.version,
        moduleId: "move_planner",
        contentScripts: registrations,
        sharedSettingsHelper: typeof getSettings === "function",
        moduleHelpers: typeof globalThis.isModuleEnabled === "function",
        globalModuleManager: "none; individual scripts use shared eligibility helpers"
      }
    });
    diag.log(
      "INFO",
      "BOOT",
      "Manifest registration and shared helpers inspected",
      diag.status().registration
    );
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && (changes.settings || changes.prefs)) {
        diag.log("INFO", "SETTINGS", "Relevant Chrome storage change", {
          area,
          keys: Object.keys(changes).filter(
            (key) => ["settings", "prefs"].includes(key)
          )
        });
        void sync("storage.onChanged");
      }
    });
    document.addEventListener("lichess-auto:planner-ready", () => {
      diag.log("INFO", "BOOT", "MAIN readiness handshake received");
      void sync("MAIN ready handshake");
    });
    document.addEventListener(
      "lichess-auto:planner-diagnostics-request",
      () => publish()
    );
    diag.log("INFO", "LIFECYCLE", "Settings/diagnostics listeners installed", {
      listeners: [
        "chrome.storage.onChanged",
        "planner-ready",
        "planner-diagnostics-request"
      ]
    });
    void sync("isolated startup");
  } catch (error) {
    diag.error("BOOT", "isolated startup", error);
    diag.patch({ settings: { loaded: false, error } });
  }
  var fallback = setTimeout(() => {
    if (!mainDiagnosticsReady) {
      diag.error(
        "BOOT",
        "MAIN diagnostics handshake",
        new Error("No MAIN diagnostic handshake after 2 seconds")
      );
      diag.setLifecycle("ERROR", "MAIN diagnostics unavailable");
      mountIndicator(diag);
    }
  }, 2e3);
  window.addEventListener("pagehide", () => clearTimeout(fallback), {
    once: true
  });
})();
