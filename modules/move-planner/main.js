console.info("[MovePlanner][BOOT] Content script bundle executing", {"version":"1.0.1","buildId":"1.0.1+diag.89e6eec5a28c","builtAt":"2026-10-05T23:01:10.936Z","mode":"unpacked-diagnostic","diagnostics":true});
"use strict";
(() => {
  // modules/move-planner/src/log.ts
  function diagnostics() {
    try {
      return globalThis.__lichessMovePlannerDiagnosticsInternal;
    } catch {
      return void 0;
    }
  }
  var log = (level, category, message, data = {}) => diagnostics()?.log(level, category, message, data);
  var change = (key, level, category, message, data, repeatMs) => diagnostics()?.change(key, level, category, message, data, repeatMs);
  var reportError = (subsystem, operation, error, data = {}) => diagnostics()?.error(subsystem, operation, error, data);
  var patch = (data) => diagnostics()?.patch(data);
  var lifecycle = (state, reason) => diagnostics()?.setLifecycle(state, reason);
  function guard(subsystem, operation, fn) {
    return ((...args) => {
      try {
        return fn(...args);
      } catch (error) {
        reportError(subsystem, operation, error);
        lifecycle("ERROR", `${subsystem}: ${operation}`);
      }
    });
  }

  // modules/move-planner/src/bootstrap.ts
  var watchedSite;
  var wrappedAssets;
  var captureCount = 0;
  var assetAssignments = 0;
  var assetSetter;
  var pageHook;
  var esmHook;
  function bootstrapReport() {
    const site = window.site;
    return {
      sitePresent: !!site,
      siteReferenceStillCurrent: site === watchedSite,
      assetPresent: !!site?.asset,
      pageLoaderAvailable: typeof site?.asset?.loadEsmPage === "function",
      esmLoaderAvailable: typeof site?.asset?.loadEsm === "function",
      assetAssignmentHookInstalled: !!assetSetter && Object.getOwnPropertyDescriptor(site ?? {}, "asset")?.set === assetSetter,
      assetAssignments,
      pageLoaderHookInstalled: !!pageHook && site?.asset?.loadEsmPage === pageHook,
      esmLoaderHookInstalled: !!esmHook && site?.asset?.loadEsm === esmHook,
      captureCount,
      initDataPresent: !!document.getElementById("page-init-data")
    };
  }
  function captureRound(onRound) {
    const win = window;
    const siteAlreadyPresent = !!win.site;
    const site = win.site ?? (win.site = {});
    watchedSite = site;
    captureCount = assetAssignments = 0;
    assetSetter = pageHook = esmHook = void 0;
    wrappedAssets = void 0;
    const cache = /* @__PURE__ */ new WeakMap();
    log("INFO", "BOOT", "Round loader hook installation requested", {
      siteAlreadyPresent,
      assetAlreadyPresent: !!site.asset,
      readyState: document.readyState,
      privateProperties: [
        "window.site",
        "site.asset.loadEsmPage",
        "site.asset.loadEsm"
      ]
    });
    const captured = (ctrl, method) => {
      captureCount++;
      patch({ bootstrap: bootstrapReport() });
      log(ctrl ? "INFO" : "ERROR", "CHESSGROUND", "Round initializer returned", {
        method,
        returnedController: !!ctrl,
        chessgroundReference: !!ctrl?.chessground,
        captureCount
      });
      if (!ctrl)
        reportError(
          "CHESSGROUND",
          "capture round return value",
          new Error("Round initializer returned no controller"),
          { method }
        );
      try {
        onRound(ctrl);
      } catch (error) {
        reportError("BOOT", "captured-controller callback", error, { method });
      }
    };
    const wrap = (assets) => {
      pageHook = esmHook = void 0;
      wrappedAssets = void 0;
      if (!assets || typeof assets !== "object" && typeof assets !== "function") {
        log("DEBUG", "BOOT", "Asset namespace not yet available", {
          type: typeof assets
        });
        return assets;
      }
      const cached = cache.get(assets);
      if (cached) {
        pageHook = cached.pageHook;
        esmHook = cached.esmHook;
        return wrappedAssets = cached.value;
      }
      const pageSupported = typeof assets.loadEsmPage === "function" && typeof assets.url === "function" && typeof assets.jsModule === "function";
      const esmSupported = typeof assets.loadEsm === "function";
      log("INFO", "BOOT", "Asset-loader capabilities inspected", {
        loadEsmPage: typeof assets.loadEsmPage,
        loadEsm: typeof assets.loadEsm,
        url: typeof assets.url,
        jsModule: typeof assets.jsModule,
        phase: pageSupported ? "full" : esmSupported ? "provisional" : "unavailable",
        pageSupported,
        esmSupported,
        strategy: "Keep watching site.asset replacements; install available hooks independently"
      });
      if (!pageSupported && !esmSupported) return assets;
      wrappedAssets = { ...assets };
      if (pageSupported) {
        pageHook = async function(name, ...args) {
          log("DEBUG", "BOOT", "Page module loader called", {
            name,
            intercepted: name === "round"
          });
          if (name !== "round")
            return assets.loadEsmPage.apply(this, [name, ...args]);
          try {
            const data = document.getElementById("page-init-data");
            log("INFO", "BOOT", "Round page initialization requested", {
              initDataPresent: !!data,
              readyState: document.readyState
            });
            const opts = data && JSON.parse(data.innerHTML);
            log("DEBUG", "BOOT", "Round initialization data decoded", {
              gameId: opts?.data?.game?.id,
              variant: opts?.data?.game?.variant?.key,
              playerColor: opts?.data?.player?.color,
              spectator: opts?.data?.player?.spectator,
              stepCount: opts?.data?.steps?.length
            });
            const moduleUrl = new URL(
              assets.url(assets.jsModule(name)),
              document.baseURI
            ).href;
            log("INFO", "BOOT", "Importing normal Lichess round module", {
              moduleUrl
            });
            const promise = import(
              /* @vite-ignore */
              moduleUrl
            );
            data?.remove();
            const module = await promise;
            log("INFO", "BOOT", "Round module import resolved", {
              initModule: typeof module.initModule,
              defaultInitializer: typeof module.default
            });
            const ctrl = await (module.initModule ?? module.default)(opts);
            captured(ctrl, "loadEsmPage");
          } catch (error) {
            reportError("BOOT", "round page import/initialization", error, {
              name,
              bootstrap: bootstrapReport()
            });
            throw error;
          }
        };
        wrappedAssets.loadEsmPage = pageHook;
      }
      if (esmSupported) {
        esmHook = function(name, ...args) {
          if (name !== "round")
            return assets.loadEsm.apply(this, [name, ...args]);
          return captureEsm(this, name, args);
        };
        wrappedAssets.loadEsm = esmHook;
      }
      async function captureEsm(receiver, name, args) {
        if (name === "round")
          log("INFO", "BOOT", "Round ESM initialization requested", {
            method: "loadEsm"
          });
        try {
          const result = await assets.loadEsm.apply(receiver, [name, ...args]);
          if (name === "round") captured(result, "loadEsm");
          return result;
        } catch (error) {
          if (name === "round")
            reportError("BOOT", "round ESM initialization", error);
          throw error;
        }
      }
      const record = { value: wrappedAssets, pageHook, esmHook };
      cache.set(assets, record);
      cache.set(wrappedAssets, record);
      log("INFO", "BOOT", "Round loader wrappers prepared", {
        strategy: "capture normal initializer return; no second initialization"
      });
      return wrappedAssets;
    };
    const descriptor = Object.getOwnPropertyDescriptor(site, "asset");
    if (descriptor && (!descriptor.configurable || descriptor.get || descriptor.set)) {
      reportError(
        "BOOT",
        "install persistent asset assignment hook",
        new Error("site.asset has a protected or externally owned accessor"),
        {
          configurable: descriptor.configurable,
          accessor: !!(descriptor.get || descriptor.set)
        }
      );
      return;
    }
    let current = descriptor?.value;
    assetSetter = (value) => {
      assetAssignments++;
      log("INFO", "BOOT", "site.asset assignment observed", { assetAssignments });
      try {
        current = wrap(value);
      } catch (error) {
        current = value;
        pageHook = esmHook = void 0;
        reportError("BOOT", "wrap assigned asset namespace", error, {
          assetAssignments
        });
      }
      change(
        "loader-hook",
        "INFO",
        "BOOT",
        "Round loader hook state updated",
        bootstrapReport()
      );
    };
    Object.defineProperty(site, "asset", {
      configurable: true,
      enumerable: descriptor?.enumerable ?? true,
      get: () => current,
      set: assetSetter
    });
    if (current !== void 0) assetSetter(current);
    patch({ bootstrap: bootstrapReport() });
    log("INFO", "BOOT", "Round capture armed", bootstrapReport());
  }

  // modules/move-planner/src/diagnostics.ts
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
  function summarizeScenario(s, gameId) {
    const next = s.plies[s.cursor];
    return {
      id: `S${s.id}`,
      originGameId: gameId ?? null,
      originPly: s.originPly,
      originFen: s.originFen,
      cursor: s.cursor,
      totalPlies: s.plies.length,
      status: !s.plies.length ? "empty" : !next ? "completed" : next.color !== s.player ? "waiting-for-opponent" : "waiting-for-player",
      nextExpected: next?.kind === "wildcard" ? "*" : next?.uci ?? null,
      currentFen: s.actualFen,
      projectionFen: s.projection?.fen ?? null,
      uncertain: s.projection?.uncertain ?? true,
      remaining: s.plies.slice(s.cursor).map(
        (p) => p.kind === "wildcard" ? { kind: p.kind, color: p.color } : {
          kind: p.kind,
          uci: p.uci,
          color: p.color,
          pieceId: p.pieceId,
          group: p.group
        }
      )
    };
  }

  // modules/move-planner/src/panel.ts
  var CHAT_SELECTOR = "main.round .mchat, .round__app .mchat";
  var PlannerPanel = class {
    constructor(pane, onHide) {
      this.pane = pane;
      this.onHide = onHide;
      this.tab.type = "button";
      this.tab.className = "mchat__tab la-planner-tab";
      this.tab.textContent = "Move Planner";
      this.tab.id = "la-planner-tab";
      this.tab.setAttribute("role", "tab");
      this.tab.setAttribute("aria-controls", "la-planner-pane");
      pane.id = "la-planner-pane";
      pane.className = "mchat__content la-plans";
      pane.setAttribute("role", "tabpanel");
      pane.setAttribute("aria-labelledby", this.tab.id);
      pane.hidden = true;
      this.tab.setAttribute("aria-selected", "false");
    }
    tab = document.createElement("button");
    host = null;
    tabs = null;
    abort = null;
    selected = false;
    mounted = false;
    mount() {
      const host = document.querySelector(CHAT_SELECTOR);
      const tabs = host?.querySelector(":scope > .mchat__tabs") ?? null;
      const found = !!(tabs?.querySelector(".mchat__tab:not(.la-planner-tab)") && host?.querySelector(":scope > .mchat__content:not(.la-plans)"));
      change(
        "native-panel",
        found ? "DEBUG" : "WARN",
        "UI",
        "Native Chat/Notes panel lookup",
        { found, selector: CHAT_SELECTOR }
      );
      if (!found) {
        this.detach();
        return false;
      }
      if (host !== this.host || tabs !== this.tabs) {
        if (this.host) log("INFO", "UI", "Native panel replaced");
        this.detach();
        this.host = host;
        this.tabs = tabs;
        this.abort = new AbortController();
        tabs.addEventListener(
          "click",
          (event) => {
            const target = event.target;
            if (target.closest("input,label")) return;
            const tab = target.closest(".mchat__tab");
            if (tab === this.tab) this.activate();
            else if (tab) this.select(false);
          },
          { capture: true, signal: this.abort.signal }
        );
        log("INFO", "UI", "Native panel found");
      }
      if (this.tab.parentElement !== tabs) {
        tabs.append(this.tab);
        log("INFO", "UI", "Move Planner tab injected");
      }
      if (this.pane.parentElement !== host) {
        host.append(this.pane);
        log(
          "INFO",
          "UI",
          this.mounted ? "Planner remounted" : "Planner pane mounted"
        );
        this.mounted = true;
      }
      this.select(this.selected);
      return true;
    }
    activate() {
      if (this.mount()) this.select(true);
    }
    select(selected) {
      const changed = this.selected !== selected;
      this.selected = selected;
      this.host?.classList.toggle("la-planner-selected", selected);
      this.tab.classList.toggle("mchat__tab-active", selected);
      const value = String(selected);
      if (this.tab.getAttribute("aria-selected") !== value)
        this.tab.setAttribute("aria-selected", value);
      if (this.pane.hidden === selected) this.pane.hidden = !selected;
      if (changed && !selected) this.onHide();
    }
    detach() {
      if (this.host) this.onHide();
      this.abort?.abort();
      this.abort = null;
      this.host?.classList.remove("la-planner-selected");
      this.tab.remove();
      this.pane.remove();
      this.host = this.tabs = null;
    }
    dispose() {
      this.detach();
    }
  };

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
  function capabilities(ctrl) {
    const cg = ctrl?.chessground, d = cg?.state?.drawable;
    return {
      strategy: "round controller returned by site.asset module initializer (private API)",
      controllerReference: !!ctrl,
      instanceReference: !!cg,
      orientation: cg?.state?.orientation ?? null,
      boardElement: !!cg?.state?.dom?.elements?.board,
      boardConnected: !!cg?.state?.dom?.elements?.board?.isConnected,
      boardMatchesSelector: cg?.state?.dom?.elements?.board === document.querySelector(SELECTORS.board),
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
      fallback: "No speculative Chessground lookup or synthetic-move fallback; diagnostics observe raw board gestures independently"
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

  // node_modules/chess.js/dist/esm/chess.js
  function rootNode(comment) {
    return comment !== null ? { comment, variations: [] } : { variations: [] };
  }
  function node(move, suffix, nag, comment, variations) {
    const node2 = { move, variations };
    if (suffix) {
      node2.suffix = suffix;
    }
    if (nag) {
      node2.nag = nag;
    }
    if (comment !== null) {
      node2.comment = comment;
    }
    return node2;
  }
  function lineToTree(...nodes) {
    const [root2, ...rest] = nodes;
    let parent = root2;
    for (const child of rest) {
      if (child !== null) {
        parent.variations = [child, ...child.variations];
        child.variations = [];
        parent = child;
      }
    }
    return root2;
  }
  function pgn(headers, game) {
    if (game.marker && game.marker.comment) {
      let node2 = game.root;
      while (true) {
        const next = node2.variations[0];
        if (!next) {
          node2.comment = game.marker.comment;
          break;
        }
        node2 = next;
      }
    }
    return {
      headers,
      root: game.root,
      result: (game.marker && game.marker.result) ?? void 0
    };
  }
  function peg$subclass(child, parent) {
    function C() {
      this.constructor = child;
    }
    C.prototype = parent.prototype;
    child.prototype = new C();
  }
  function peg$SyntaxError(message, expected, found, location2) {
    var self = Error.call(this, message);
    if (Object.setPrototypeOf) {
      Object.setPrototypeOf(self, peg$SyntaxError.prototype);
    }
    self.expected = expected;
    self.found = found;
    self.location = location2;
    self.name = "SyntaxError";
    return self;
  }
  peg$subclass(peg$SyntaxError, Error);
  function peg$padEnd(str, targetLength, padString) {
    padString = padString || " ";
    if (str.length > targetLength) {
      return str;
    }
    targetLength -= str.length;
    padString += padString.repeat(targetLength);
    return str + padString.slice(0, targetLength);
  }
  peg$SyntaxError.prototype.format = function(sources) {
    var str = "Error: " + this.message;
    if (this.location) {
      var src = null;
      var k;
      for (k = 0; k < sources.length; k++) {
        if (sources[k].source === this.location.source) {
          src = sources[k].text.split(/\r\n|\n|\r/g);
          break;
        }
      }
      var s = this.location.start;
      var offset_s = this.location.source && typeof this.location.source.offset === "function" ? this.location.source.offset(s) : s;
      var loc = this.location.source + ":" + offset_s.line + ":" + offset_s.column;
      if (src) {
        var e = this.location.end;
        var filler = peg$padEnd("", offset_s.line.toString().length, " ");
        var line = src[s.line - 1];
        var last = s.line === e.line ? e.column : line.length + 1;
        var hatLen = last - s.column || 1;
        str += "\n --> " + loc + "\n" + filler + " |\n" + offset_s.line + " | " + line + "\n" + filler + " | " + peg$padEnd("", s.column - 1, " ") + peg$padEnd("", hatLen, "^");
      } else {
        str += "\n at " + loc;
      }
    }
    return str;
  };
  peg$SyntaxError.buildMessage = function(expected, found) {
    var DESCRIBE_EXPECTATION_FNS = {
      literal: function(expectation) {
        return '"' + literalEscape(expectation.text) + '"';
      },
      class: function(expectation) {
        var escapedParts = expectation.parts.map(function(part) {
          return Array.isArray(part) ? classEscape(part[0]) + "-" + classEscape(part[1]) : classEscape(part);
        });
        return "[" + (expectation.inverted ? "^" : "") + escapedParts.join("") + "]";
      },
      any: function() {
        return "any character";
      },
      end: function() {
        return "end of input";
      },
      other: function(expectation) {
        return expectation.description;
      }
    };
    function hex(ch) {
      return ch.charCodeAt(0).toString(16).toUpperCase();
    }
    function literalEscape(s) {
      return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\0/g, "\\0").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/[\x00-\x0F]/g, function(ch) {
        return "\\x0" + hex(ch);
      }).replace(/[\x10-\x1F\x7F-\x9F]/g, function(ch) {
        return "\\x" + hex(ch);
      });
    }
    function classEscape(s) {
      return s.replace(/\\/g, "\\\\").replace(/\]/g, "\\]").replace(/\^/g, "\\^").replace(/-/g, "\\-").replace(/\0/g, "\\0").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/[\x00-\x0F]/g, function(ch) {
        return "\\x0" + hex(ch);
      }).replace(/[\x10-\x1F\x7F-\x9F]/g, function(ch) {
        return "\\x" + hex(ch);
      });
    }
    function describeExpectation(expectation) {
      return DESCRIBE_EXPECTATION_FNS[expectation.type](expectation);
    }
    function describeExpected(expected2) {
      var descriptions = expected2.map(describeExpectation);
      var i, j;
      descriptions.sort();
      if (descriptions.length > 0) {
        for (i = 1, j = 1; i < descriptions.length; i++) {
          if (descriptions[i - 1] !== descriptions[i]) {
            descriptions[j] = descriptions[i];
            j++;
          }
        }
        descriptions.length = j;
      }
      switch (descriptions.length) {
        case 1:
          return descriptions[0];
        case 2:
          return descriptions[0] + " or " + descriptions[1];
        default:
          return descriptions.slice(0, -1).join(", ") + ", or " + descriptions[descriptions.length - 1];
      }
    }
    function describeFound(found2) {
      return found2 ? '"' + literalEscape(found2) + '"' : "end of input";
    }
    return "Expected " + describeExpected(expected) + " but " + describeFound(found) + " found.";
  };
  function peg$parse(input, options) {
    options = options !== void 0 ? options : {};
    var peg$FAILED = {};
    var peg$source = options.grammarSource;
    var peg$startRuleFunctions = { pgn: peg$parsepgn };
    var peg$startRuleFunction = peg$parsepgn;
    var peg$c0 = "[";
    var peg$c1 = '"';
    var peg$c2 = "]";
    var peg$c3 = ".";
    var peg$c4 = "O-O-O";
    var peg$c5 = "O-O";
    var peg$c6 = "0-0-0";
    var peg$c7 = "0-0";
    var peg$c8 = "$";
    var peg$c9 = "{";
    var peg$c10 = "}";
    var peg$c11 = ";";
    var peg$c12 = "(";
    var peg$c13 = ")";
    var peg$c14 = "1-0";
    var peg$c15 = "0-1";
    var peg$c16 = "1/2-1/2";
    var peg$c17 = "*";
    var peg$r0 = /^[a-zA-Z]/;
    var peg$r1 = /^[^"]/;
    var peg$r2 = /^[0-9]/;
    var peg$r3 = /^[.]/;
    var peg$r4 = /^[a-zA-Z1-8\-=]/;
    var peg$r5 = /^[+#]/;
    var peg$r6 = /^[!?]/;
    var peg$r7 = /^[^}]/;
    var peg$r8 = /^[^\r\n]/;
    var peg$r9 = /^[ \t\r\n]/;
    var peg$e0 = peg$otherExpectation("tag pair");
    var peg$e1 = peg$literalExpectation("[", false);
    var peg$e2 = peg$literalExpectation('"', false);
    var peg$e3 = peg$literalExpectation("]", false);
    var peg$e4 = peg$otherExpectation("tag name");
    var peg$e5 = peg$classExpectation([["a", "z"], ["A", "Z"]], false, false);
    var peg$e6 = peg$otherExpectation("tag value");
    var peg$e7 = peg$classExpectation(['"'], true, false);
    var peg$e8 = peg$otherExpectation("move number");
    var peg$e9 = peg$classExpectation([["0", "9"]], false, false);
    var peg$e10 = peg$literalExpectation(".", false);
    var peg$e11 = peg$classExpectation(["."], false, false);
    var peg$e12 = peg$otherExpectation("standard algebraic notation");
    var peg$e13 = peg$literalExpectation("O-O-O", false);
    var peg$e14 = peg$literalExpectation("O-O", false);
    var peg$e15 = peg$literalExpectation("0-0-0", false);
    var peg$e16 = peg$literalExpectation("0-0", false);
    var peg$e17 = peg$classExpectation([["a", "z"], ["A", "Z"], ["1", "8"], "-", "="], false, false);
    var peg$e18 = peg$classExpectation(["+", "#"], false, false);
    var peg$e19 = peg$otherExpectation("suffix annotation");
    var peg$e20 = peg$classExpectation(["!", "?"], false, false);
    var peg$e21 = peg$otherExpectation("NAG");
    var peg$e22 = peg$literalExpectation("$", false);
    var peg$e23 = peg$otherExpectation("brace comment");
    var peg$e24 = peg$literalExpectation("{", false);
    var peg$e25 = peg$classExpectation(["}"], true, false);
    var peg$e26 = peg$literalExpectation("}", false);
    var peg$e27 = peg$otherExpectation("rest of line comment");
    var peg$e28 = peg$literalExpectation(";", false);
    var peg$e29 = peg$classExpectation(["\r", "\n"], true, false);
    var peg$e30 = peg$otherExpectation("variation");
    var peg$e31 = peg$literalExpectation("(", false);
    var peg$e32 = peg$literalExpectation(")", false);
    var peg$e33 = peg$otherExpectation("game termination marker");
    var peg$e34 = peg$literalExpectation("1-0", false);
    var peg$e35 = peg$literalExpectation("0-1", false);
    var peg$e36 = peg$literalExpectation("1/2-1/2", false);
    var peg$e37 = peg$literalExpectation("*", false);
    var peg$e38 = peg$otherExpectation("whitespace");
    var peg$e39 = peg$classExpectation([" ", "	", "\r", "\n"], false, false);
    var peg$f0 = function(headers, game) {
      return pgn(headers, game);
    };
    var peg$f1 = function(tagPairs) {
      return Object.fromEntries(tagPairs);
    };
    var peg$f2 = function(tagName, tagValue) {
      return [tagName, tagValue];
    };
    var peg$f3 = function(root2, marker) {
      return { root: root2, marker };
    };
    var peg$f4 = function(comment, moves) {
      return lineToTree(rootNode(comment), ...moves.flat());
    };
    var peg$f5 = function(san, suffix, nag, comment, variations) {
      return node(san, suffix, nag, comment, variations);
    };
    var peg$f6 = function(nag) {
      return nag;
    };
    var peg$f7 = function(comment) {
      return comment.replace(/[\r\n]+/g, " ");
    };
    var peg$f8 = function(comment) {
      return comment.trim();
    };
    var peg$f9 = function(line) {
      return line;
    };
    var peg$f10 = function(result, comment) {
      return { result, comment };
    };
    var peg$currPos = options.peg$currPos | 0;
    var peg$posDetailsCache = [{ line: 1, column: 1 }];
    var peg$maxFailPos = peg$currPos;
    var peg$maxFailExpected = options.peg$maxFailExpected || [];
    var peg$silentFails = options.peg$silentFails | 0;
    var peg$result;
    if (options.startRule) {
      if (!(options.startRule in peg$startRuleFunctions)) {
        throw new Error(`Can't start parsing from rule "` + options.startRule + '".');
      }
      peg$startRuleFunction = peg$startRuleFunctions[options.startRule];
    }
    function peg$literalExpectation(text, ignoreCase) {
      return { type: "literal", text, ignoreCase };
    }
    function peg$classExpectation(parts, inverted, ignoreCase) {
      return { type: "class", parts, inverted, ignoreCase };
    }
    function peg$endExpectation() {
      return { type: "end" };
    }
    function peg$otherExpectation(description) {
      return { type: "other", description };
    }
    function peg$computePosDetails(pos) {
      var details = peg$posDetailsCache[pos];
      var p;
      if (details) {
        return details;
      } else {
        if (pos >= peg$posDetailsCache.length) {
          p = peg$posDetailsCache.length - 1;
        } else {
          p = pos;
          while (!peg$posDetailsCache[--p]) {
          }
        }
        details = peg$posDetailsCache[p];
        details = {
          line: details.line,
          column: details.column
        };
        while (p < pos) {
          if (input.charCodeAt(p) === 10) {
            details.line++;
            details.column = 1;
          } else {
            details.column++;
          }
          p++;
        }
        peg$posDetailsCache[pos] = details;
        return details;
      }
    }
    function peg$computeLocation(startPos, endPos, offset) {
      var startPosDetails = peg$computePosDetails(startPos);
      var endPosDetails = peg$computePosDetails(endPos);
      var res = {
        source: peg$source,
        start: {
          offset: startPos,
          line: startPosDetails.line,
          column: startPosDetails.column
        },
        end: {
          offset: endPos,
          line: endPosDetails.line,
          column: endPosDetails.column
        }
      };
      return res;
    }
    function peg$fail(expected) {
      if (peg$currPos < peg$maxFailPos) {
        return;
      }
      if (peg$currPos > peg$maxFailPos) {
        peg$maxFailPos = peg$currPos;
        peg$maxFailExpected = [];
      }
      peg$maxFailExpected.push(expected);
    }
    function peg$buildStructuredError(expected, found, location2) {
      return new peg$SyntaxError(
        peg$SyntaxError.buildMessage(expected, found),
        expected,
        found,
        location2
      );
    }
    function peg$parsepgn() {
      var s0, s1, s2;
      s0 = peg$currPos;
      s1 = peg$parsetagPairSection();
      s2 = peg$parsemoveTextSection();
      s0 = peg$f0(s1, s2);
      return s0;
    }
    function peg$parsetagPairSection() {
      var s0, s1, s2;
      s0 = peg$currPos;
      s1 = [];
      s2 = peg$parsetagPair();
      while (s2 !== peg$FAILED) {
        s1.push(s2);
        s2 = peg$parsetagPair();
      }
      s2 = peg$parse_();
      s0 = peg$f1(s1);
      return s0;
    }
    function peg$parsetagPair() {
      var s0, s2, s4, s6, s7, s8, s10;
      peg$silentFails++;
      s0 = peg$currPos;
      peg$parse_();
      if (input.charCodeAt(peg$currPos) === 91) {
        s2 = peg$c0;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e1);
        }
      }
      if (s2 !== peg$FAILED) {
        peg$parse_();
        s4 = peg$parsetagName();
        if (s4 !== peg$FAILED) {
          peg$parse_();
          if (input.charCodeAt(peg$currPos) === 34) {
            s6 = peg$c1;
            peg$currPos++;
          } else {
            s6 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e2);
            }
          }
          if (s6 !== peg$FAILED) {
            s7 = peg$parsetagValue();
            if (input.charCodeAt(peg$currPos) === 34) {
              s8 = peg$c1;
              peg$currPos++;
            } else {
              s8 = peg$FAILED;
              if (peg$silentFails === 0) {
                peg$fail(peg$e2);
              }
            }
            if (s8 !== peg$FAILED) {
              peg$parse_();
              if (input.charCodeAt(peg$currPos) === 93) {
                s10 = peg$c2;
                peg$currPos++;
              } else {
                s10 = peg$FAILED;
                if (peg$silentFails === 0) {
                  peg$fail(peg$e3);
                }
              }
              if (s10 !== peg$FAILED) {
                s0 = peg$f2(s4, s7);
              } else {
                peg$currPos = s0;
                s0 = peg$FAILED;
              }
            } else {
              peg$currPos = s0;
              s0 = peg$FAILED;
            }
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        if (peg$silentFails === 0) {
          peg$fail(peg$e0);
        }
      }
      return s0;
    }
    function peg$parsetagName() {
      var s0, s1, s2;
      peg$silentFails++;
      s0 = peg$currPos;
      s1 = [];
      s2 = input.charAt(peg$currPos);
      if (peg$r0.test(s2)) {
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e5);
        }
      }
      if (s2 !== peg$FAILED) {
        while (s2 !== peg$FAILED) {
          s1.push(s2);
          s2 = input.charAt(peg$currPos);
          if (peg$r0.test(s2)) {
            peg$currPos++;
          } else {
            s2 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e5);
            }
          }
        }
      } else {
        s1 = peg$FAILED;
      }
      if (s1 !== peg$FAILED) {
        s0 = input.substring(s0, peg$currPos);
      } else {
        s0 = s1;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e4);
        }
      }
      return s0;
    }
    function peg$parsetagValue() {
      var s0, s1, s2;
      peg$silentFails++;
      s0 = peg$currPos;
      s1 = [];
      s2 = input.charAt(peg$currPos);
      if (peg$r1.test(s2)) {
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e7);
        }
      }
      while (s2 !== peg$FAILED) {
        s1.push(s2);
        s2 = input.charAt(peg$currPos);
        if (peg$r1.test(s2)) {
          peg$currPos++;
        } else {
          s2 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e7);
          }
        }
      }
      s0 = input.substring(s0, peg$currPos);
      peg$silentFails--;
      s1 = peg$FAILED;
      if (peg$silentFails === 0) {
        peg$fail(peg$e6);
      }
      return s0;
    }
    function peg$parsemoveTextSection() {
      var s0, s1, s3;
      s0 = peg$currPos;
      s1 = peg$parseline();
      peg$parse_();
      s3 = peg$parsegameTerminationMarker();
      if (s3 === peg$FAILED) {
        s3 = null;
      }
      peg$parse_();
      s0 = peg$f3(s1, s3);
      return s0;
    }
    function peg$parseline() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      s1 = peg$parsecomment();
      if (s1 === peg$FAILED) {
        s1 = null;
      }
      s2 = [];
      s3 = peg$parsemove();
      while (s3 !== peg$FAILED) {
        s2.push(s3);
        s3 = peg$parsemove();
      }
      s0 = peg$f4(s1, s2);
      return s0;
    }
    function peg$parsemove() {
      var s0, s4, s5, s6, s7, s8, s9, s10;
      s0 = peg$currPos;
      peg$parse_();
      peg$parsemoveNumber();
      peg$parse_();
      s4 = peg$parsesan();
      if (s4 !== peg$FAILED) {
        s5 = peg$parsesuffixAnnotation();
        if (s5 === peg$FAILED) {
          s5 = null;
        }
        s6 = [];
        s7 = peg$parsenag();
        while (s7 !== peg$FAILED) {
          s6.push(s7);
          s7 = peg$parsenag();
        }
        s7 = peg$parse_();
        s8 = peg$parsecomment();
        if (s8 === peg$FAILED) {
          s8 = null;
        }
        s9 = [];
        s10 = peg$parsevariation();
        while (s10 !== peg$FAILED) {
          s9.push(s10);
          s10 = peg$parsevariation();
        }
        s0 = peg$f5(s4, s5, s6, s8, s9);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsemoveNumber() {
      var s0, s1, s2, s3, s4, s5;
      peg$silentFails++;
      s0 = peg$currPos;
      s1 = [];
      s2 = input.charAt(peg$currPos);
      if (peg$r2.test(s2)) {
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e9);
        }
      }
      while (s2 !== peg$FAILED) {
        s1.push(s2);
        s2 = input.charAt(peg$currPos);
        if (peg$r2.test(s2)) {
          peg$currPos++;
        } else {
          s2 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e9);
          }
        }
      }
      if (input.charCodeAt(peg$currPos) === 46) {
        s2 = peg$c3;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e10);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parse_();
        s4 = [];
        s5 = input.charAt(peg$currPos);
        if (peg$r3.test(s5)) {
          peg$currPos++;
        } else {
          s5 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e11);
          }
        }
        while (s5 !== peg$FAILED) {
          s4.push(s5);
          s5 = input.charAt(peg$currPos);
          if (peg$r3.test(s5)) {
            peg$currPos++;
          } else {
            s5 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e11);
            }
          }
        }
        s1 = [s1, s2, s3, s4];
        s0 = s1;
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e8);
        }
      }
      return s0;
    }
    function peg$parsesan() {
      var s0, s1, s2, s3, s4, s5;
      peg$silentFails++;
      s0 = peg$currPos;
      s1 = peg$currPos;
      if (input.substr(peg$currPos, 5) === peg$c4) {
        s2 = peg$c4;
        peg$currPos += 5;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e13);
        }
      }
      if (s2 === peg$FAILED) {
        if (input.substr(peg$currPos, 3) === peg$c5) {
          s2 = peg$c5;
          peg$currPos += 3;
        } else {
          s2 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e14);
          }
        }
        if (s2 === peg$FAILED) {
          if (input.substr(peg$currPos, 5) === peg$c6) {
            s2 = peg$c6;
            peg$currPos += 5;
          } else {
            s2 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e15);
            }
          }
          if (s2 === peg$FAILED) {
            if (input.substr(peg$currPos, 3) === peg$c7) {
              s2 = peg$c7;
              peg$currPos += 3;
            } else {
              s2 = peg$FAILED;
              if (peg$silentFails === 0) {
                peg$fail(peg$e16);
              }
            }
            if (s2 === peg$FAILED) {
              s2 = peg$currPos;
              s3 = input.charAt(peg$currPos);
              if (peg$r0.test(s3)) {
                peg$currPos++;
              } else {
                s3 = peg$FAILED;
                if (peg$silentFails === 0) {
                  peg$fail(peg$e5);
                }
              }
              if (s3 !== peg$FAILED) {
                s4 = [];
                s5 = input.charAt(peg$currPos);
                if (peg$r4.test(s5)) {
                  peg$currPos++;
                } else {
                  s5 = peg$FAILED;
                  if (peg$silentFails === 0) {
                    peg$fail(peg$e17);
                  }
                }
                if (s5 !== peg$FAILED) {
                  while (s5 !== peg$FAILED) {
                    s4.push(s5);
                    s5 = input.charAt(peg$currPos);
                    if (peg$r4.test(s5)) {
                      peg$currPos++;
                    } else {
                      s5 = peg$FAILED;
                      if (peg$silentFails === 0) {
                        peg$fail(peg$e17);
                      }
                    }
                  }
                } else {
                  s4 = peg$FAILED;
                }
                if (s4 !== peg$FAILED) {
                  s3 = [s3, s4];
                  s2 = s3;
                } else {
                  peg$currPos = s2;
                  s2 = peg$FAILED;
                }
              } else {
                peg$currPos = s2;
                s2 = peg$FAILED;
              }
            }
          }
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = input.charAt(peg$currPos);
        if (peg$r5.test(s3)) {
          peg$currPos++;
        } else {
          s3 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e18);
          }
        }
        if (s3 === peg$FAILED) {
          s3 = null;
        }
        s2 = [s2, s3];
        s1 = s2;
      } else {
        peg$currPos = s1;
        s1 = peg$FAILED;
      }
      if (s1 !== peg$FAILED) {
        s0 = input.substring(s0, peg$currPos);
      } else {
        s0 = s1;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e12);
        }
      }
      return s0;
    }
    function peg$parsesuffixAnnotation() {
      var s0, s1, s2;
      peg$silentFails++;
      s0 = peg$currPos;
      s1 = [];
      s2 = input.charAt(peg$currPos);
      if (peg$r6.test(s2)) {
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e20);
        }
      }
      while (s2 !== peg$FAILED) {
        s1.push(s2);
        if (s1.length >= 2) {
          s2 = peg$FAILED;
        } else {
          s2 = input.charAt(peg$currPos);
          if (peg$r6.test(s2)) {
            peg$currPos++;
          } else {
            s2 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e20);
            }
          }
        }
      }
      if (s1.length < 1) {
        peg$currPos = s0;
        s0 = peg$FAILED;
      } else {
        s0 = s1;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e19);
        }
      }
      return s0;
    }
    function peg$parsenag() {
      var s0, s2, s3, s4, s5;
      peg$silentFails++;
      s0 = peg$currPos;
      peg$parse_();
      if (input.charCodeAt(peg$currPos) === 36) {
        s2 = peg$c8;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e22);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$currPos;
        s4 = [];
        s5 = input.charAt(peg$currPos);
        if (peg$r2.test(s5)) {
          peg$currPos++;
        } else {
          s5 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e9);
          }
        }
        if (s5 !== peg$FAILED) {
          while (s5 !== peg$FAILED) {
            s4.push(s5);
            s5 = input.charAt(peg$currPos);
            if (peg$r2.test(s5)) {
              peg$currPos++;
            } else {
              s5 = peg$FAILED;
              if (peg$silentFails === 0) {
                peg$fail(peg$e9);
              }
            }
          }
        } else {
          s4 = peg$FAILED;
        }
        if (s4 !== peg$FAILED) {
          s3 = input.substring(s3, peg$currPos);
        } else {
          s3 = s4;
        }
        if (s3 !== peg$FAILED) {
          s0 = peg$f6(s3);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        if (peg$silentFails === 0) {
          peg$fail(peg$e21);
        }
      }
      return s0;
    }
    function peg$parsecomment() {
      var s0;
      s0 = peg$parsebraceComment();
      if (s0 === peg$FAILED) {
        s0 = peg$parserestOfLineComment();
      }
      return s0;
    }
    function peg$parsebraceComment() {
      var s0, s1, s2, s3, s4;
      peg$silentFails++;
      s0 = peg$currPos;
      if (input.charCodeAt(peg$currPos) === 123) {
        s1 = peg$c9;
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e24);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$currPos;
        s3 = [];
        s4 = input.charAt(peg$currPos);
        if (peg$r7.test(s4)) {
          peg$currPos++;
        } else {
          s4 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e25);
          }
        }
        while (s4 !== peg$FAILED) {
          s3.push(s4);
          s4 = input.charAt(peg$currPos);
          if (peg$r7.test(s4)) {
            peg$currPos++;
          } else {
            s4 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e25);
            }
          }
        }
        s2 = input.substring(s2, peg$currPos);
        if (input.charCodeAt(peg$currPos) === 125) {
          s3 = peg$c10;
          peg$currPos++;
        } else {
          s3 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e26);
          }
        }
        if (s3 !== peg$FAILED) {
          s0 = peg$f7(s2);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e23);
        }
      }
      return s0;
    }
    function peg$parserestOfLineComment() {
      var s0, s1, s2, s3, s4;
      peg$silentFails++;
      s0 = peg$currPos;
      if (input.charCodeAt(peg$currPos) === 59) {
        s1 = peg$c11;
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e28);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$currPos;
        s3 = [];
        s4 = input.charAt(peg$currPos);
        if (peg$r8.test(s4)) {
          peg$currPos++;
        } else {
          s4 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e29);
          }
        }
        while (s4 !== peg$FAILED) {
          s3.push(s4);
          s4 = input.charAt(peg$currPos);
          if (peg$r8.test(s4)) {
            peg$currPos++;
          } else {
            s4 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e29);
            }
          }
        }
        s2 = input.substring(s2, peg$currPos);
        s0 = peg$f8(s2);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e27);
        }
      }
      return s0;
    }
    function peg$parsevariation() {
      var s0, s2, s3, s5;
      peg$silentFails++;
      s0 = peg$currPos;
      peg$parse_();
      if (input.charCodeAt(peg$currPos) === 40) {
        s2 = peg$c12;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e31);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parseline();
        if (s3 !== peg$FAILED) {
          peg$parse_();
          if (input.charCodeAt(peg$currPos) === 41) {
            s5 = peg$c13;
            peg$currPos++;
          } else {
            s5 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e32);
            }
          }
          if (s5 !== peg$FAILED) {
            s0 = peg$f9(s3);
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        if (peg$silentFails === 0) {
          peg$fail(peg$e30);
        }
      }
      return s0;
    }
    function peg$parsegameTerminationMarker() {
      var s0, s1, s3;
      peg$silentFails++;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 3) === peg$c14) {
        s1 = peg$c14;
        peg$currPos += 3;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e34);
        }
      }
      if (s1 === peg$FAILED) {
        if (input.substr(peg$currPos, 3) === peg$c15) {
          s1 = peg$c15;
          peg$currPos += 3;
        } else {
          s1 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e35);
          }
        }
        if (s1 === peg$FAILED) {
          if (input.substr(peg$currPos, 7) === peg$c16) {
            s1 = peg$c16;
            peg$currPos += 7;
          } else {
            s1 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e36);
            }
          }
          if (s1 === peg$FAILED) {
            if (input.charCodeAt(peg$currPos) === 42) {
              s1 = peg$c17;
              peg$currPos++;
            } else {
              s1 = peg$FAILED;
              if (peg$silentFails === 0) {
                peg$fail(peg$e37);
              }
            }
          }
        }
      }
      if (s1 !== peg$FAILED) {
        peg$parse_();
        s3 = peg$parsecomment();
        if (s3 === peg$FAILED) {
          s3 = null;
        }
        s0 = peg$f10(s1, s3);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e33);
        }
      }
      return s0;
    }
    function peg$parse_() {
      var s0, s1;
      peg$silentFails++;
      s0 = [];
      s1 = input.charAt(peg$currPos);
      if (peg$r9.test(s1)) {
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e39);
        }
      }
      while (s1 !== peg$FAILED) {
        s0.push(s1);
        s1 = input.charAt(peg$currPos);
        if (peg$r9.test(s1)) {
          peg$currPos++;
        } else {
          s1 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e39);
          }
        }
      }
      peg$silentFails--;
      s1 = peg$FAILED;
      if (peg$silentFails === 0) {
        peg$fail(peg$e38);
      }
      return s0;
    }
    peg$result = peg$startRuleFunction();
    if (options.peg$library) {
      return (
        /** @type {any} */
        {
          peg$result,
          peg$currPos,
          peg$FAILED,
          peg$maxFailExpected,
          peg$maxFailPos
        }
      );
    }
    if (peg$result !== peg$FAILED && peg$currPos === input.length) {
      return peg$result;
    } else {
      if (peg$result !== peg$FAILED && peg$currPos < input.length) {
        peg$fail(peg$endExpectation());
      }
      throw peg$buildStructuredError(
        peg$maxFailExpected,
        peg$maxFailPos < input.length ? input.charAt(peg$maxFailPos) : null,
        peg$maxFailPos < input.length ? peg$computeLocation(peg$maxFailPos, peg$maxFailPos + 1) : peg$computeLocation(peg$maxFailPos, peg$maxFailPos)
      );
    }
  }
  var MASK64 = 0xffffffffffffffffn;
  function rotl(x, k) {
    return (x << k | x >> 64n - k) & 0xffffffffffffffffn;
  }
  function wrappingMul(x, y) {
    return x * y & MASK64;
  }
  function xoroshiro128(state) {
    return function() {
      let s0 = BigInt(state & MASK64);
      let s1 = BigInt(state >> 64n & MASK64);
      const result = wrappingMul(rotl(wrappingMul(s0, 5n), 7n), 9n);
      s1 ^= s0;
      s0 = (rotl(s0, 24n) ^ s1 ^ s1 << 16n) & MASK64;
      s1 = rotl(s1, 37n);
      state = s1 << 64n | s0;
      return result;
    };
  }
  var rand = xoroshiro128(0xa187eb39cdcaed8f31c4b365b102e01en);
  var PIECE_KEYS = Array.from({ length: 2 }, () => Array.from({ length: 6 }, () => Array.from({ length: 128 }, () => rand())));
  var EP_KEYS = Array.from({ length: 8 }, () => rand());
  var CASTLING_KEYS = Array.from({ length: 16 }, () => rand());
  var SIDE_KEY = rand();
  var WHITE = "w";
  var BLACK = "b";
  var PAWN = "p";
  var KNIGHT = "n";
  var BISHOP = "b";
  var ROOK = "r";
  var QUEEN = "q";
  var KING = "k";
  var DEFAULT_POSITION = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  var Move = class {
    color;
    from;
    to;
    piece;
    captured;
    promotion;
    /**
     * @deprecated This field is deprecated and will be removed in version 2.0.0.
     * Please use move descriptor functions instead: `isCapture`, `isPromotion`,
     * `isEnPassant`, `isKingsideCastle`, `isQueensideCastle`, `isCastle`, and
     * `isBigPawn`
     */
    flags;
    san;
    lan;
    before;
    after;
    constructor(chess, internal) {
      const { color, piece, from, to, flags, captured, promotion } = internal;
      const fromAlgebraic = algebraic(from);
      const toAlgebraic = algebraic(to);
      this.color = color;
      this.piece = piece;
      this.from = fromAlgebraic;
      this.to = toAlgebraic;
      this.san = chess["_moveToSan"](internal, chess["_moves"]({ legal: true }));
      this.lan = fromAlgebraic + toAlgebraic;
      this.before = chess.fen();
      chess["_makeMove"](internal);
      this.after = chess.fen();
      chess["_undoMove"]();
      this.flags = "";
      for (const flag in BITS) {
        if (BITS[flag] & flags) {
          this.flags += FLAGS[flag];
        }
      }
      if (captured) {
        this.captured = captured;
      }
      if (promotion) {
        this.promotion = promotion;
        this.lan += promotion;
      }
    }
    isCapture() {
      return this.flags.indexOf(FLAGS["CAPTURE"]) > -1;
    }
    isPromotion() {
      return this.flags.indexOf(FLAGS["PROMOTION"]) > -1;
    }
    isEnPassant() {
      return this.flags.indexOf(FLAGS["EP_CAPTURE"]) > -1;
    }
    isKingsideCastle() {
      return this.flags.indexOf(FLAGS["KSIDE_CASTLE"]) > -1;
    }
    isQueensideCastle() {
      return this.flags.indexOf(FLAGS["QSIDE_CASTLE"]) > -1;
    }
    isBigPawn() {
      return this.flags.indexOf(FLAGS["BIG_PAWN"]) > -1;
    }
  };
  var EMPTY = -1;
  var FLAGS = {
    NORMAL: "n",
    CAPTURE: "c",
    BIG_PAWN: "b",
    EP_CAPTURE: "e",
    PROMOTION: "p",
    KSIDE_CASTLE: "k",
    QSIDE_CASTLE: "q",
    NULL_MOVE: "-"
  };
  var BITS = {
    NORMAL: 1,
    CAPTURE: 2,
    BIG_PAWN: 4,
    EP_CAPTURE: 8,
    PROMOTION: 16,
    KSIDE_CASTLE: 32,
    QSIDE_CASTLE: 64,
    NULL_MOVE: 128
  };
  var SEVEN_TAG_ROSTER = {
    Event: "?",
    Site: "?",
    Date: "????.??.??",
    Round: "?",
    White: "?",
    Black: "?",
    Result: "*"
  };
  var SUPLEMENTAL_TAGS = {
    WhiteTitle: null,
    BlackTitle: null,
    WhiteElo: null,
    BlackElo: null,
    WhiteUSCF: null,
    BlackUSCF: null,
    WhiteNA: null,
    BlackNA: null,
    WhiteType: null,
    BlackType: null,
    EventDate: null,
    EventSponsor: null,
    Section: null,
    Stage: null,
    Board: null,
    Opening: null,
    Variation: null,
    SubVariation: null,
    ECO: null,
    NIC: null,
    Time: null,
    UTCTime: null,
    UTCDate: null,
    TimeControl: null,
    SetUp: null,
    FEN: null,
    Termination: null,
    Annotator: null,
    Mode: null,
    PlyCount: null
  };
  var HEADER_TEMPLATE = {
    ...SEVEN_TAG_ROSTER,
    ...SUPLEMENTAL_TAGS
  };
  var Ox88 = {
    a8: 0,
    b8: 1,
    c8: 2,
    d8: 3,
    e8: 4,
    f8: 5,
    g8: 6,
    h8: 7,
    a7: 16,
    b7: 17,
    c7: 18,
    d7: 19,
    e7: 20,
    f7: 21,
    g7: 22,
    h7: 23,
    a6: 32,
    b6: 33,
    c6: 34,
    d6: 35,
    e6: 36,
    f6: 37,
    g6: 38,
    h6: 39,
    a5: 48,
    b5: 49,
    c5: 50,
    d5: 51,
    e5: 52,
    f5: 53,
    g5: 54,
    h5: 55,
    a4: 64,
    b4: 65,
    c4: 66,
    d4: 67,
    e4: 68,
    f4: 69,
    g4: 70,
    h4: 71,
    a3: 80,
    b3: 81,
    c3: 82,
    d3: 83,
    e3: 84,
    f3: 85,
    g3: 86,
    h3: 87,
    a2: 96,
    b2: 97,
    c2: 98,
    d2: 99,
    e2: 100,
    f2: 101,
    g2: 102,
    h2: 103,
    a1: 112,
    b1: 113,
    c1: 114,
    d1: 115,
    e1: 116,
    f1: 117,
    g1: 118,
    h1: 119
  };
  var PAWN_OFFSETS = {
    b: [16, 32, 17, 15],
    w: [-16, -32, -17, -15]
  };
  var PIECE_OFFSETS = {
    n: [-18, -33, -31, -14, 18, 33, 31, 14],
    b: [-17, -15, 17, 15],
    r: [-16, 1, 16, -1],
    q: [-17, -16, -15, 1, 17, 16, 15, -1],
    k: [-17, -16, -15, 1, 17, 16, 15, -1]
  };
  var ATTACKS = [
    20,
    0,
    0,
    0,
    0,
    0,
    0,
    24,
    0,
    0,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    0,
    24,
    0,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    24,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    24,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    24,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    20,
    2,
    24,
    2,
    20,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    2,
    53,
    56,
    53,
    2,
    0,
    0,
    0,
    0,
    0,
    0,
    24,
    24,
    24,
    24,
    24,
    24,
    56,
    0,
    56,
    24,
    24,
    24,
    24,
    24,
    24,
    0,
    0,
    0,
    0,
    0,
    0,
    2,
    53,
    56,
    53,
    2,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    20,
    2,
    24,
    2,
    20,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    24,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    24,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    24,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    0,
    24,
    0,
    0,
    0,
    0,
    0,
    20,
    0,
    0,
    20,
    0,
    0,
    0,
    0,
    0,
    0,
    24,
    0,
    0,
    0,
    0,
    0,
    0,
    20
  ];
  var RAYS = [
    17,
    0,
    0,
    0,
    0,
    0,
    0,
    16,
    0,
    0,
    0,
    0,
    0,
    0,
    15,
    0,
    0,
    17,
    0,
    0,
    0,
    0,
    0,
    16,
    0,
    0,
    0,
    0,
    0,
    15,
    0,
    0,
    0,
    0,
    17,
    0,
    0,
    0,
    0,
    16,
    0,
    0,
    0,
    0,
    15,
    0,
    0,
    0,
    0,
    0,
    0,
    17,
    0,
    0,
    0,
    16,
    0,
    0,
    0,
    15,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    17,
    0,
    0,
    16,
    0,
    0,
    15,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    17,
    0,
    16,
    0,
    15,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    17,
    16,
    15,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    0,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    -15,
    -16,
    -17,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    -15,
    0,
    -16,
    0,
    -17,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    -15,
    0,
    0,
    -16,
    0,
    0,
    -17,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    -15,
    0,
    0,
    0,
    -16,
    0,
    0,
    0,
    -17,
    0,
    0,
    0,
    0,
    0,
    0,
    -15,
    0,
    0,
    0,
    0,
    -16,
    0,
    0,
    0,
    0,
    -17,
    0,
    0,
    0,
    0,
    -15,
    0,
    0,
    0,
    0,
    0,
    -16,
    0,
    0,
    0,
    0,
    0,
    -17,
    0,
    0,
    -15,
    0,
    0,
    0,
    0,
    0,
    0,
    -16,
    0,
    0,
    0,
    0,
    0,
    0,
    -17
  ];
  var PIECE_MASKS = { p: 1, n: 2, b: 4, r: 8, q: 16, k: 32 };
  var SYMBOLS = "pnbrqkPNBRQK";
  var PROMOTIONS = [KNIGHT, BISHOP, ROOK, QUEEN];
  var RANK_1 = 7;
  var RANK_2 = 6;
  var RANK_7 = 1;
  var RANK_8 = 0;
  var SIDES = {
    [KING]: BITS.KSIDE_CASTLE,
    [QUEEN]: BITS.QSIDE_CASTLE
  };
  var ROOKS = {
    w: [
      { square: Ox88.a1, flag: BITS.QSIDE_CASTLE },
      { square: Ox88.h1, flag: BITS.KSIDE_CASTLE }
    ],
    b: [
      { square: Ox88.a8, flag: BITS.QSIDE_CASTLE },
      { square: Ox88.h8, flag: BITS.KSIDE_CASTLE }
    ]
  };
  var SECOND_RANK = { b: RANK_7, w: RANK_2 };
  var SAN_NULLMOVE = "--";
  function rank(square) {
    return square >> 4;
  }
  function file(square) {
    return square & 15;
  }
  function isDigit(c) {
    return "0123456789".indexOf(c) !== -1;
  }
  function algebraic(square) {
    const f = file(square);
    const r = rank(square);
    return "abcdefgh".substring(f, f + 1) + "87654321".substring(r, r + 1);
  }
  function swapColor(color) {
    return color === WHITE ? BLACK : WHITE;
  }
  function validateFen(fen) {
    const tokens = fen.split(/\s+/);
    if (tokens.length !== 6) {
      return {
        ok: false,
        error: "Invalid FEN: must contain six space-delimited fields"
      };
    }
    const moveNumber = parseInt(tokens[5], 10);
    if (isNaN(moveNumber) || moveNumber <= 0) {
      return {
        ok: false,
        error: "Invalid FEN: move number must be a positive integer"
      };
    }
    const halfMoves = parseInt(tokens[4], 10);
    if (isNaN(halfMoves) || halfMoves < 0) {
      return {
        ok: false,
        error: "Invalid FEN: half move counter number must be a non-negative integer"
      };
    }
    if (!/^(-|[abcdefgh][36])$/.test(tokens[3])) {
      return { ok: false, error: "Invalid FEN: en-passant square is invalid" };
    }
    if (/[^kKqQ-]/.test(tokens[2])) {
      return { ok: false, error: "Invalid FEN: castling availability is invalid" };
    }
    if (!/^(w|b)$/.test(tokens[1])) {
      return { ok: false, error: "Invalid FEN: side-to-move is invalid" };
    }
    const rows = tokens[0].split("/");
    if (rows.length !== 8) {
      return {
        ok: false,
        error: "Invalid FEN: piece data does not contain 8 '/'-delimited rows"
      };
    }
    for (let i = 0; i < rows.length; i++) {
      let sumFields = 0;
      let previousWasNumber = false;
      for (let k = 0; k < rows[i].length; k++) {
        if (isDigit(rows[i][k])) {
          if (previousWasNumber) {
            return {
              ok: false,
              error: "Invalid FEN: piece data is invalid (consecutive number)"
            };
          }
          sumFields += parseInt(rows[i][k], 10);
          previousWasNumber = true;
        } else {
          if (!/^[prnbqkPRNBQK]$/.test(rows[i][k])) {
            return {
              ok: false,
              error: "Invalid FEN: piece data is invalid (invalid piece)"
            };
          }
          sumFields += 1;
          previousWasNumber = false;
        }
      }
      if (sumFields !== 8) {
        return {
          ok: false,
          error: "Invalid FEN: piece data is invalid (too many squares in rank)"
        };
      }
    }
    if (tokens[3][1] == "3" && tokens[1] == "w" || tokens[3][1] == "6" && tokens[1] == "b") {
      return { ok: false, error: "Invalid FEN: illegal en-passant square" };
    }
    const kings = [
      { color: "white", regex: /K/g },
      { color: "black", regex: /k/g }
    ];
    for (const { color, regex } of kings) {
      if (!regex.test(tokens[0])) {
        return { ok: false, error: `Invalid FEN: missing ${color} king` };
      }
      if ((tokens[0].match(regex) || []).length > 1) {
        return { ok: false, error: `Invalid FEN: too many ${color} kings` };
      }
    }
    if (Array.from(rows[0] + rows[7]).some((char) => char.toUpperCase() === "P")) {
      return {
        ok: false,
        error: "Invalid FEN: some pawns are on the edge rows"
      };
    }
    return { ok: true };
  }
  function getDisambiguator(move, moves) {
    const from = move.from;
    const to = move.to;
    const piece = move.piece;
    let ambiguities = 0;
    let sameRank = 0;
    let sameFile = 0;
    for (let i = 0, len = moves.length; i < len; i++) {
      const ambigFrom = moves[i].from;
      const ambigTo = moves[i].to;
      const ambigPiece = moves[i].piece;
      if (piece === ambigPiece && from !== ambigFrom && to === ambigTo) {
        ambiguities++;
        if (rank(from) === rank(ambigFrom)) {
          sameRank++;
        }
        if (file(from) === file(ambigFrom)) {
          sameFile++;
        }
      }
    }
    if (ambiguities > 0) {
      if (sameRank > 0 && sameFile > 0) {
        return algebraic(from);
      } else if (sameFile > 0) {
        return algebraic(from).charAt(1);
      } else {
        return algebraic(from).charAt(0);
      }
    }
    return "";
  }
  function addMove(moves, color, from, to, piece, captured = void 0, flags = BITS.NORMAL) {
    const r = rank(to);
    if (piece === PAWN && (r === RANK_1 || r === RANK_8)) {
      for (let i = 0; i < PROMOTIONS.length; i++) {
        const promotion = PROMOTIONS[i];
        moves.push({
          color,
          from,
          to,
          piece,
          captured,
          promotion,
          flags: flags | BITS.PROMOTION
        });
      }
    } else {
      moves.push({
        color,
        from,
        to,
        piece,
        captured,
        flags
      });
    }
  }
  function inferPieceType(san) {
    let pieceType = san.charAt(0);
    if (pieceType >= "a" && pieceType <= "h") {
      const matches = san.match(/[a-h]\d.*[a-h]\d/);
      if (matches) {
        return void 0;
      }
      return PAWN;
    }
    pieceType = pieceType.toLowerCase();
    if (pieceType === "o") {
      return KING;
    }
    return pieceType;
  }
  function strippedSan(move) {
    return move.replace(/=/, "").replace(/[+#]?[?!]*$/, "");
  }
  var Chess = class {
    _board = new Array(128);
    _turn = WHITE;
    _header = {};
    _kings = { w: EMPTY, b: EMPTY };
    _epSquare = -1;
    _halfMoves = 0;
    _moveNumber = 0;
    _history = [];
    _comments = {};
    _castling = { w: 0, b: 0 };
    _hash = 0n;
    // tracks number of times a position has been seen for repetition checking
    _positionCount = /* @__PURE__ */ new Map();
    constructor(fen = DEFAULT_POSITION, { skipValidation = false } = {}) {
      this.load(fen, { skipValidation });
    }
    clear({ preserveHeaders = false } = {}) {
      this._board = new Array(128);
      this._kings = { w: EMPTY, b: EMPTY };
      this._turn = WHITE;
      this._castling = { w: 0, b: 0 };
      this._epSquare = EMPTY;
      this._halfMoves = 0;
      this._moveNumber = 1;
      this._history = [];
      this._comments = {};
      this._header = preserveHeaders ? this._header : { ...HEADER_TEMPLATE };
      this._hash = this._computeHash();
      this._positionCount = /* @__PURE__ */ new Map();
      this._header["SetUp"] = null;
      this._header["FEN"] = null;
    }
    load(fen, { skipValidation = false, preserveHeaders = false } = {}) {
      let tokens = fen.split(/\s+/);
      if (tokens.length >= 2 && tokens.length < 6) {
        const adjustments = ["-", "-", "0", "1"];
        fen = tokens.concat(adjustments.slice(-(6 - tokens.length))).join(" ");
      }
      tokens = fen.split(/\s+/);
      if (!skipValidation) {
        const { ok, error } = validateFen(fen);
        if (!ok) {
          throw new Error(error);
        }
      }
      const position = tokens[0];
      let square = 0;
      this.clear({ preserveHeaders });
      for (let i = 0; i < position.length; i++) {
        const piece = position.charAt(i);
        if (piece === "/") {
          square += 8;
        } else if (isDigit(piece)) {
          square += parseInt(piece, 10);
        } else {
          const color = piece < "a" ? WHITE : BLACK;
          this._put({ type: piece.toLowerCase(), color }, algebraic(square));
          square++;
        }
      }
      this._turn = tokens[1];
      if (tokens[2].indexOf("K") > -1) {
        this._castling.w |= BITS.KSIDE_CASTLE;
      }
      if (tokens[2].indexOf("Q") > -1) {
        this._castling.w |= BITS.QSIDE_CASTLE;
      }
      if (tokens[2].indexOf("k") > -1) {
        this._castling.b |= BITS.KSIDE_CASTLE;
      }
      if (tokens[2].indexOf("q") > -1) {
        this._castling.b |= BITS.QSIDE_CASTLE;
      }
      this._epSquare = tokens[3] === "-" ? EMPTY : Ox88[tokens[3]];
      this._halfMoves = parseInt(tokens[4], 10);
      this._moveNumber = parseInt(tokens[5], 10);
      this._hash = this._computeHash();
      this._updateSetup(fen);
      this._incPositionCount();
    }
    fen({ forceEnpassantSquare = false } = {}) {
      let empty = 0;
      let fen = "";
      for (let i = Ox88.a8; i <= Ox88.h1; i++) {
        if (this._board[i]) {
          if (empty > 0) {
            fen += empty;
            empty = 0;
          }
          const { color, type: piece } = this._board[i];
          fen += color === WHITE ? piece.toUpperCase() : piece.toLowerCase();
        } else {
          empty++;
        }
        if (i + 1 & 136) {
          if (empty > 0) {
            fen += empty;
          }
          if (i !== Ox88.h1) {
            fen += "/";
          }
          empty = 0;
          i += 8;
        }
      }
      let castling = "";
      if (this._castling[WHITE] & BITS.KSIDE_CASTLE) {
        castling += "K";
      }
      if (this._castling[WHITE] & BITS.QSIDE_CASTLE) {
        castling += "Q";
      }
      if (this._castling[BLACK] & BITS.KSIDE_CASTLE) {
        castling += "k";
      }
      if (this._castling[BLACK] & BITS.QSIDE_CASTLE) {
        castling += "q";
      }
      castling = castling || "-";
      let epSquare = "-";
      if (this._epSquare !== EMPTY) {
        if (forceEnpassantSquare) {
          epSquare = algebraic(this._epSquare);
        } else {
          const bigPawnSquare = this._epSquare + (this._turn === WHITE ? 16 : -16);
          const squares = [bigPawnSquare + 1, bigPawnSquare - 1];
          for (const square of squares) {
            if (square & 136) {
              continue;
            }
            const color = this._turn;
            if (this._board[square]?.color === color && this._board[square]?.type === PAWN) {
              this._makeMove({
                color,
                from: square,
                to: this._epSquare,
                piece: PAWN,
                captured: PAWN,
                flags: BITS.EP_CAPTURE
              });
              const isLegal = !this._isKingAttacked(color);
              this._undoMove();
              if (isLegal) {
                epSquare = algebraic(this._epSquare);
                break;
              }
            }
          }
        }
      }
      return [
        fen,
        this._turn,
        castling,
        epSquare,
        this._halfMoves,
        this._moveNumber
      ].join(" ");
    }
    _pieceKey(i) {
      if (!this._board[i]) {
        return 0n;
      }
      const { color, type } = this._board[i];
      const colorIndex = {
        w: 0,
        b: 1
      }[color];
      const typeIndex = {
        p: 0,
        n: 1,
        b: 2,
        r: 3,
        q: 4,
        k: 5
      }[type];
      return PIECE_KEYS[colorIndex][typeIndex][i];
    }
    _epKey() {
      return this._epSquare === EMPTY ? 0n : EP_KEYS[this._epSquare & 7];
    }
    _castlingKey() {
      const index = this._castling.w >> 5 | this._castling.b >> 3;
      return CASTLING_KEYS[index];
    }
    _computeHash() {
      let hash = 0n;
      for (let i = Ox88.a8; i <= Ox88.h1; i++) {
        if (i & 136) {
          i += 7;
          continue;
        }
        if (this._board[i]) {
          hash ^= this._pieceKey(i);
        }
      }
      hash ^= this._epKey();
      hash ^= this._castlingKey();
      if (this._turn === "b") {
        hash ^= SIDE_KEY;
      }
      return hash;
    }
    /*
     * Called when the initial board setup is changed with put() or remove().
     * modifies the SetUp and FEN properties of the header object. If the FEN
     * is equal to the default position, the SetUp and FEN are deleted the setup
     * is only updated if history.length is zero, ie moves haven't been made.
     */
    _updateSetup(fen) {
      if (this._history.length > 0)
        return;
      if (fen !== DEFAULT_POSITION) {
        this._header["SetUp"] = "1";
        this._header["FEN"] = fen;
      } else {
        this._header["SetUp"] = null;
        this._header["FEN"] = null;
      }
    }
    reset() {
      this.load(DEFAULT_POSITION);
    }
    get(square) {
      return this._board[Ox88[square]];
    }
    findPiece(piece) {
      const squares = [];
      for (let i = Ox88.a8; i <= Ox88.h1; i++) {
        if (i & 136) {
          i += 7;
          continue;
        }
        if (!this._board[i] || this._board[i]?.color !== piece.color) {
          continue;
        }
        if (this._board[i].color === piece.color && this._board[i].type === piece.type) {
          squares.push(algebraic(i));
        }
      }
      return squares;
    }
    put({ type, color }, square) {
      if (this._put({ type, color }, square)) {
        this._updateCastlingRights();
        this._updateEnPassantSquare();
        this._updateSetup(this.fen());
        return true;
      }
      return false;
    }
    _set(sq, piece) {
      this._hash ^= this._pieceKey(sq);
      this._board[sq] = piece;
      this._hash ^= this._pieceKey(sq);
    }
    _put({ type, color }, square) {
      if (SYMBOLS.indexOf(type.toLowerCase()) === -1) {
        return false;
      }
      if (!(square in Ox88)) {
        return false;
      }
      const sq = Ox88[square];
      if (type == KING && !(this._kings[color] == EMPTY || this._kings[color] == sq)) {
        return false;
      }
      const currentPieceOnSquare = this._board[sq];
      if (currentPieceOnSquare && currentPieceOnSquare.type === KING) {
        this._kings[currentPieceOnSquare.color] = EMPTY;
      }
      this._set(sq, { type, color });
      if (type === KING) {
        this._kings[color] = sq;
      }
      return true;
    }
    _clear(sq) {
      this._hash ^= this._pieceKey(sq);
      delete this._board[sq];
    }
    remove(square) {
      const piece = this.get(square);
      this._clear(Ox88[square]);
      if (piece && piece.type === KING) {
        this._kings[piece.color] = EMPTY;
      }
      this._updateCastlingRights();
      this._updateEnPassantSquare();
      this._updateSetup(this.fen());
      return piece;
    }
    _updateCastlingRights() {
      this._hash ^= this._castlingKey();
      const whiteKingInPlace = this._board[Ox88.e1]?.type === KING && this._board[Ox88.e1]?.color === WHITE;
      const blackKingInPlace = this._board[Ox88.e8]?.type === KING && this._board[Ox88.e8]?.color === BLACK;
      if (!whiteKingInPlace || this._board[Ox88.a1]?.type !== ROOK || this._board[Ox88.a1]?.color !== WHITE) {
        this._castling.w &= -65;
      }
      if (!whiteKingInPlace || this._board[Ox88.h1]?.type !== ROOK || this._board[Ox88.h1]?.color !== WHITE) {
        this._castling.w &= -33;
      }
      if (!blackKingInPlace || this._board[Ox88.a8]?.type !== ROOK || this._board[Ox88.a8]?.color !== BLACK) {
        this._castling.b &= -65;
      }
      if (!blackKingInPlace || this._board[Ox88.h8]?.type !== ROOK || this._board[Ox88.h8]?.color !== BLACK) {
        this._castling.b &= -33;
      }
      this._hash ^= this._castlingKey();
    }
    _updateEnPassantSquare() {
      if (this._epSquare === EMPTY) {
        return;
      }
      const startSquare = this._epSquare + (this._turn === WHITE ? -16 : 16);
      const currentSquare = this._epSquare + (this._turn === WHITE ? 16 : -16);
      const attackers = [currentSquare + 1, currentSquare - 1];
      if (this._board[startSquare] !== null || this._board[this._epSquare] !== null || this._board[currentSquare]?.color !== swapColor(this._turn) || this._board[currentSquare]?.type !== PAWN) {
        this._hash ^= this._epKey();
        this._epSquare = EMPTY;
        return;
      }
      const canCapture = (square) => !(square & 136) && this._board[square]?.color === this._turn && this._board[square]?.type === PAWN;
      if (!attackers.some(canCapture)) {
        this._hash ^= this._epKey();
        this._epSquare = EMPTY;
      }
    }
    _attacked(color, square, verbose) {
      const attackers = [];
      for (let i = Ox88.a8; i <= Ox88.h1; i++) {
        if (i & 136) {
          i += 7;
          continue;
        }
        if (this._board[i] === void 0 || this._board[i].color !== color) {
          continue;
        }
        const piece = this._board[i];
        const difference = i - square;
        if (difference === 0) {
          continue;
        }
        const index = difference + 119;
        if (ATTACKS[index] & PIECE_MASKS[piece.type]) {
          if (piece.type === PAWN) {
            if (difference > 0 && piece.color === WHITE || difference <= 0 && piece.color === BLACK) {
              if (!verbose) {
                return true;
              } else {
                attackers.push(algebraic(i));
              }
            }
            continue;
          }
          if (piece.type === "n" || piece.type === "k") {
            if (!verbose) {
              return true;
            } else {
              attackers.push(algebraic(i));
              continue;
            }
          }
          const offset = RAYS[index];
          let j = i + offset;
          let blocked = false;
          while (j !== square) {
            if (this._board[j] != null) {
              blocked = true;
              break;
            }
            j += offset;
          }
          if (!blocked) {
            if (!verbose) {
              return true;
            } else {
              attackers.push(algebraic(i));
              continue;
            }
          }
        }
      }
      if (verbose) {
        return attackers;
      } else {
        return false;
      }
    }
    attackers(square, attackedBy) {
      if (!attackedBy) {
        return this._attacked(this._turn, Ox88[square], true);
      } else {
        return this._attacked(attackedBy, Ox88[square], true);
      }
    }
    _isKingAttacked(color) {
      const square = this._kings[color];
      return square === -1 ? false : this._attacked(swapColor(color), square);
    }
    hash() {
      return this._hash.toString(16);
    }
    isAttacked(square, attackedBy) {
      return this._attacked(attackedBy, Ox88[square]);
    }
    isCheck() {
      return this._isKingAttacked(this._turn);
    }
    inCheck() {
      return this.isCheck();
    }
    isCheckmate() {
      return this.isCheck() && this._moves().length === 0;
    }
    isStalemate() {
      return !this.isCheck() && this._moves().length === 0;
    }
    isInsufficientMaterial() {
      const pieces = {
        b: 0,
        n: 0,
        r: 0,
        q: 0,
        k: 0,
        p: 0
      };
      const bishops = [];
      let numPieces = 0;
      let squareColor = 0;
      for (let i = Ox88.a8; i <= Ox88.h1; i++) {
        squareColor = (squareColor + 1) % 2;
        if (i & 136) {
          i += 7;
          continue;
        }
        const piece = this._board[i];
        if (piece) {
          pieces[piece.type] = piece.type in pieces ? pieces[piece.type] + 1 : 1;
          if (piece.type === BISHOP) {
            bishops.push(squareColor);
          }
          numPieces++;
        }
      }
      if (numPieces === 2) {
        return true;
      } else if (
        // k vs. kn .... or .... k vs. kb
        numPieces === 3 && (pieces[BISHOP] === 1 || pieces[KNIGHT] === 1)
      ) {
        return true;
      } else if (numPieces === pieces[BISHOP] + 2) {
        let sum = 0;
        const len = bishops.length;
        for (let i = 0; i < len; i++) {
          sum += bishops[i];
        }
        if (sum === 0 || sum === len) {
          return true;
        }
      }
      return false;
    }
    isThreefoldRepetition() {
      return this._getPositionCount(this._hash) >= 3;
    }
    isDrawByFiftyMoves() {
      return this._halfMoves >= 100;
    }
    isDraw() {
      return this.isDrawByFiftyMoves() || this.isStalemate() || this.isInsufficientMaterial() || this.isThreefoldRepetition();
    }
    isGameOver() {
      return this.isCheckmate() || this.isDraw();
    }
    moves({ verbose = false, square = void 0, piece = void 0 } = {}) {
      const moves = this._moves({ square, piece });
      if (verbose) {
        return moves.map((move) => new Move(this, move));
      } else {
        return moves.map((move) => this._moveToSan(move, moves));
      }
    }
    _moves({ legal = true, piece = void 0, square = void 0 } = {}) {
      const forSquare = square ? square.toLowerCase() : void 0;
      const forPiece = piece?.toLowerCase();
      const moves = [];
      const us = this._turn;
      const them = swapColor(us);
      let firstSquare = Ox88.a8;
      let lastSquare = Ox88.h1;
      let singleSquare = false;
      if (forSquare) {
        if (!(forSquare in Ox88)) {
          return [];
        } else {
          firstSquare = lastSquare = Ox88[forSquare];
          singleSquare = true;
        }
      }
      for (let from = firstSquare; from <= lastSquare; from++) {
        if (from & 136) {
          from += 7;
          continue;
        }
        if (!this._board[from] || this._board[from].color === them) {
          continue;
        }
        const { type } = this._board[from];
        let to;
        if (type === PAWN) {
          if (forPiece && forPiece !== type)
            continue;
          to = from + PAWN_OFFSETS[us][0];
          if (!this._board[to]) {
            addMove(moves, us, from, to, PAWN);
            to = from + PAWN_OFFSETS[us][1];
            if (SECOND_RANK[us] === rank(from) && !this._board[to]) {
              addMove(moves, us, from, to, PAWN, void 0, BITS.BIG_PAWN);
            }
          }
          for (let j = 2; j < 4; j++) {
            to = from + PAWN_OFFSETS[us][j];
            if (to & 136)
              continue;
            if (this._board[to]?.color === them) {
              addMove(moves, us, from, to, PAWN, this._board[to].type, BITS.CAPTURE);
            } else if (to === this._epSquare) {
              addMove(moves, us, from, to, PAWN, PAWN, BITS.EP_CAPTURE);
            }
          }
        } else {
          if (forPiece && forPiece !== type)
            continue;
          for (let j = 0, len = PIECE_OFFSETS[type].length; j < len; j++) {
            const offset = PIECE_OFFSETS[type][j];
            to = from;
            while (true) {
              to += offset;
              if (to & 136)
                break;
              if (!this._board[to]) {
                addMove(moves, us, from, to, type);
              } else {
                if (this._board[to].color === us)
                  break;
                addMove(moves, us, from, to, type, this._board[to].type, BITS.CAPTURE);
                break;
              }
              if (type === KNIGHT || type === KING)
                break;
            }
          }
        }
      }
      if (forPiece === void 0 || forPiece === KING) {
        if (!singleSquare || lastSquare === this._kings[us]) {
          if (this._castling[us] & BITS.KSIDE_CASTLE) {
            const castlingFrom = this._kings[us];
            const castlingTo = castlingFrom + 2;
            if (!this._board[castlingFrom + 1] && !this._board[castlingTo] && !this._attacked(them, this._kings[us]) && !this._attacked(them, castlingFrom + 1) && !this._attacked(them, castlingTo)) {
              addMove(moves, us, this._kings[us], castlingTo, KING, void 0, BITS.KSIDE_CASTLE);
            }
          }
          if (this._castling[us] & BITS.QSIDE_CASTLE) {
            const castlingFrom = this._kings[us];
            const castlingTo = castlingFrom - 2;
            if (!this._board[castlingFrom - 1] && !this._board[castlingFrom - 2] && !this._board[castlingFrom - 3] && !this._attacked(them, this._kings[us]) && !this._attacked(them, castlingFrom - 1) && !this._attacked(them, castlingTo)) {
              addMove(moves, us, this._kings[us], castlingTo, KING, void 0, BITS.QSIDE_CASTLE);
            }
          }
        }
      }
      if (!legal || this._kings[us] === -1) {
        return moves;
      }
      const legalMoves = [];
      for (let i = 0, len = moves.length; i < len; i++) {
        this._makeMove(moves[i]);
        if (!this._isKingAttacked(us)) {
          legalMoves.push(moves[i]);
        }
        this._undoMove();
      }
      return legalMoves;
    }
    move(move, { strict = false } = {}) {
      let moveObj = null;
      if (typeof move === "string") {
        moveObj = this._moveFromSan(move, strict);
      } else if (move === null) {
        moveObj = this._moveFromSan(SAN_NULLMOVE, strict);
      } else if (typeof move === "object") {
        const moves = this._moves();
        for (let i = 0, len = moves.length; i < len; i++) {
          if (move.from === algebraic(moves[i].from) && move.to === algebraic(moves[i].to) && (!("promotion" in moves[i]) || move.promotion === moves[i].promotion)) {
            moveObj = moves[i];
            break;
          }
        }
      }
      if (!moveObj) {
        if (typeof move === "string") {
          throw new Error(`Invalid move: ${move}`);
        } else {
          throw new Error(`Invalid move: ${JSON.stringify(move)}`);
        }
      }
      if (this.isCheck() && moveObj.flags & BITS.NULL_MOVE) {
        throw new Error("Null move not allowed when in check");
      }
      const prettyMove = new Move(this, moveObj);
      this._makeMove(moveObj);
      this._incPositionCount();
      return prettyMove;
    }
    _push(move) {
      this._history.push({
        move,
        kings: { b: this._kings.b, w: this._kings.w },
        turn: this._turn,
        castling: { b: this._castling.b, w: this._castling.w },
        epSquare: this._epSquare,
        halfMoves: this._halfMoves,
        moveNumber: this._moveNumber
      });
    }
    _movePiece(from, to) {
      this._hash ^= this._pieceKey(from);
      this._board[to] = this._board[from];
      delete this._board[from];
      this._hash ^= this._pieceKey(to);
    }
    _makeMove(move) {
      const us = this._turn;
      const them = swapColor(us);
      this._push(move);
      if (move.flags & BITS.NULL_MOVE) {
        if (us === BLACK) {
          this._moveNumber++;
        }
        this._halfMoves++;
        this._turn = them;
        this._epSquare = EMPTY;
        return;
      }
      this._hash ^= this._epKey();
      this._hash ^= this._castlingKey();
      if (move.captured) {
        this._hash ^= this._pieceKey(move.to);
      }
      this._movePiece(move.from, move.to);
      if (move.flags & BITS.EP_CAPTURE) {
        if (this._turn === BLACK) {
          this._clear(move.to - 16);
        } else {
          this._clear(move.to + 16);
        }
      }
      if (move.promotion) {
        this._clear(move.to);
        this._set(move.to, { type: move.promotion, color: us });
      }
      if (this._board[move.to].type === KING) {
        this._kings[us] = move.to;
        if (move.flags & BITS.KSIDE_CASTLE) {
          const castlingTo = move.to - 1;
          const castlingFrom = move.to + 1;
          this._movePiece(castlingFrom, castlingTo);
        } else if (move.flags & BITS.QSIDE_CASTLE) {
          const castlingTo = move.to + 1;
          const castlingFrom = move.to - 2;
          this._movePiece(castlingFrom, castlingTo);
        }
        this._castling[us] = 0;
      }
      if (this._castling[us]) {
        for (let i = 0, len = ROOKS[us].length; i < len; i++) {
          if (move.from === ROOKS[us][i].square && this._castling[us] & ROOKS[us][i].flag) {
            this._castling[us] ^= ROOKS[us][i].flag;
            break;
          }
        }
      }
      if (this._castling[them]) {
        for (let i = 0, len = ROOKS[them].length; i < len; i++) {
          if (move.to === ROOKS[them][i].square && this._castling[them] & ROOKS[them][i].flag) {
            this._castling[them] ^= ROOKS[them][i].flag;
            break;
          }
        }
      }
      this._hash ^= this._castlingKey();
      if (move.flags & BITS.BIG_PAWN) {
        let epSquare;
        if (us === BLACK) {
          epSquare = move.to - 16;
        } else {
          epSquare = move.to + 16;
        }
        if (!(move.to - 1 & 136) && this._board[move.to - 1]?.type === PAWN && this._board[move.to - 1]?.color === them || !(move.to + 1 & 136) && this._board[move.to + 1]?.type === PAWN && this._board[move.to + 1]?.color === them) {
          this._epSquare = epSquare;
          this._hash ^= this._epKey();
        } else {
          this._epSquare = EMPTY;
        }
      } else {
        this._epSquare = EMPTY;
      }
      if (move.piece === PAWN) {
        this._halfMoves = 0;
      } else if (move.flags & (BITS.CAPTURE | BITS.EP_CAPTURE)) {
        this._halfMoves = 0;
      } else {
        this._halfMoves++;
      }
      if (us === BLACK) {
        this._moveNumber++;
      }
      this._turn = them;
      this._hash ^= SIDE_KEY;
    }
    undo() {
      const hash = this._hash;
      const move = this._undoMove();
      if (move) {
        const prettyMove = new Move(this, move);
        this._decPositionCount(hash);
        return prettyMove;
      }
      return null;
    }
    _undoMove() {
      const old = this._history.pop();
      if (old === void 0) {
        return null;
      }
      this._hash ^= this._epKey();
      this._hash ^= this._castlingKey();
      const move = old.move;
      this._kings = old.kings;
      this._turn = old.turn;
      this._castling = old.castling;
      this._epSquare = old.epSquare;
      this._halfMoves = old.halfMoves;
      this._moveNumber = old.moveNumber;
      this._hash ^= this._epKey();
      this._hash ^= this._castlingKey();
      this._hash ^= SIDE_KEY;
      const us = this._turn;
      const them = swapColor(us);
      if (move.flags & BITS.NULL_MOVE) {
        return move;
      }
      this._movePiece(move.to, move.from);
      if (move.piece) {
        this._clear(move.from);
        this._set(move.from, { type: move.piece, color: us });
      }
      if (move.captured) {
        if (move.flags & BITS.EP_CAPTURE) {
          let index;
          if (us === BLACK) {
            index = move.to - 16;
          } else {
            index = move.to + 16;
          }
          this._set(index, { type: PAWN, color: them });
        } else {
          this._set(move.to, { type: move.captured, color: them });
        }
      }
      if (move.flags & (BITS.KSIDE_CASTLE | BITS.QSIDE_CASTLE)) {
        let castlingTo, castlingFrom;
        if (move.flags & BITS.KSIDE_CASTLE) {
          castlingTo = move.to + 1;
          castlingFrom = move.to - 1;
        } else {
          castlingTo = move.to - 2;
          castlingFrom = move.to + 1;
        }
        this._movePiece(castlingFrom, castlingTo);
      }
      return move;
    }
    pgn({ newline = "\n", maxWidth = 0 } = {}) {
      const result = [];
      let headerExists = false;
      for (const i in this._header) {
        const headerTag = this._header[i];
        if (headerTag)
          result.push(`[${i} "${this._header[i]}"]` + newline);
        headerExists = true;
      }
      if (headerExists && this._history.length) {
        result.push(newline);
      }
      const appendComment = (moveString2) => {
        const comment = this._comments[this.fen()];
        if (typeof comment !== "undefined") {
          const delimiter = moveString2.length > 0 ? " " : "";
          moveString2 = `${moveString2}${delimiter}{${comment}}`;
        }
        return moveString2;
      };
      const reversedHistory = [];
      while (this._history.length > 0) {
        reversedHistory.push(this._undoMove());
      }
      const moves = [];
      let moveString = "";
      if (reversedHistory.length === 0) {
        moves.push(appendComment(""));
      }
      while (reversedHistory.length > 0) {
        moveString = appendComment(moveString);
        const move = reversedHistory.pop();
        if (!move) {
          break;
        }
        if (!this._history.length && move.color === "b") {
          const prefix = `${this._moveNumber}. ...`;
          moveString = moveString ? `${moveString} ${prefix}` : prefix;
        } else if (move.color === "w") {
          if (moveString.length) {
            moves.push(moveString);
          }
          moveString = this._moveNumber + ".";
        }
        moveString = moveString + " " + this._moveToSan(move, this._moves({ legal: true }));
        this._makeMove(move);
      }
      if (moveString.length) {
        moves.push(appendComment(moveString));
      }
      moves.push(this._header.Result || "*");
      if (maxWidth === 0) {
        return result.join("") + moves.join(" ");
      }
      const strip = function() {
        if (result.length > 0 && result[result.length - 1] === " ") {
          result.pop();
          return true;
        }
        return false;
      };
      const wrapComment = function(width, move) {
        for (const token of move.split(" ")) {
          if (!token) {
            continue;
          }
          if (width + token.length > maxWidth) {
            while (strip()) {
              width--;
            }
            result.push(newline);
            width = 0;
          }
          result.push(token);
          width += token.length;
          result.push(" ");
          width++;
        }
        if (strip()) {
          width--;
        }
        return width;
      };
      let currentWidth = 0;
      for (let i = 0; i < moves.length; i++) {
        if (currentWidth + moves[i].length > maxWidth) {
          if (moves[i].includes("{")) {
            currentWidth = wrapComment(currentWidth, moves[i]);
            continue;
          }
        }
        if (currentWidth + moves[i].length > maxWidth && i !== 0) {
          if (result[result.length - 1] === " ") {
            result.pop();
          }
          result.push(newline);
          currentWidth = 0;
        } else if (i !== 0) {
          result.push(" ");
          currentWidth++;
        }
        result.push(moves[i]);
        currentWidth += moves[i].length;
      }
      return result.join("");
    }
    /**
     * @deprecated Use `setHeader` and `getHeaders` instead. This method will return null header tags (which is not what you want)
     */
    header(...args) {
      for (let i = 0; i < args.length; i += 2) {
        if (typeof args[i] === "string" && typeof args[i + 1] === "string") {
          this._header[args[i]] = args[i + 1];
        }
      }
      return this._header;
    }
    // TODO: value validation per spec
    setHeader(key, value) {
      this._header[key] = value ?? SEVEN_TAG_ROSTER[key] ?? null;
      return this.getHeaders();
    }
    removeHeader(key) {
      if (key in this._header) {
        this._header[key] = SEVEN_TAG_ROSTER[key] || null;
        return true;
      }
      return false;
    }
    // return only non-null headers (omit placemarker nulls)
    getHeaders() {
      const nonNullHeaders = {};
      for (const [key, value] of Object.entries(this._header)) {
        if (value !== null) {
          nonNullHeaders[key] = value;
        }
      }
      return nonNullHeaders;
    }
    loadPgn(pgn2, { strict = false, newlineChar = "\r?\n" } = {}) {
      if (newlineChar !== "\r?\n") {
        pgn2 = pgn2.replace(new RegExp(newlineChar, "g"), "\n");
      }
      const parsedPgn = peg$parse(pgn2);
      this.reset();
      const headers = parsedPgn.headers;
      let fen = "";
      for (const key in headers) {
        if (key.toLowerCase() === "fen") {
          fen = headers[key];
        }
        this.header(key, headers[key]);
      }
      if (!strict) {
        if (fen) {
          this.load(fen, { preserveHeaders: true });
        }
      } else {
        if (headers["SetUp"] === "1") {
          if (!("FEN" in headers)) {
            throw new Error("Invalid PGN: FEN tag must be supplied with SetUp tag");
          }
          this.load(headers["FEN"], { preserveHeaders: true });
        }
      }
      let node2 = parsedPgn.root;
      while (node2) {
        if (node2.move) {
          const move = this._moveFromSan(node2.move, strict);
          if (move == null) {
            throw new Error(`Invalid move in PGN: ${node2.move}`);
          } else {
            this._makeMove(move);
            this._incPositionCount();
          }
        }
        if (node2.comment !== void 0) {
          this._comments[this.fen()] = node2.comment;
        }
        node2 = node2.variations[0];
      }
      const result = parsedPgn.result;
      if (result && Object.keys(this._header).length && this._header["Result"] !== result) {
        this.setHeader("Result", result);
      }
    }
    /*
     * Convert a move from 0x88 coordinates to Standard Algebraic Notation
     * (SAN)
     *
     * @param {boolean} strict Use the strict SAN parser. It will throw errors
     * on overly disambiguated moves (see below):
     *
     * r1bqkbnr/ppp2ppp/2n5/1B1pP3/4P3/8/PPPP2PP/RNBQK1NR b KQkq - 2 4
     * 4. ... Nge7 is overly disambiguated because the knight on c6 is pinned
     * 4. ... Ne7 is technically the valid SAN
     */
    _moveToSan(move, moves) {
      let output = "";
      if (move.flags & BITS.KSIDE_CASTLE) {
        output = "O-O";
      } else if (move.flags & BITS.QSIDE_CASTLE) {
        output = "O-O-O";
      } else if (move.flags & BITS.NULL_MOVE) {
        return SAN_NULLMOVE;
      } else {
        if (move.piece !== PAWN) {
          const disambiguator = getDisambiguator(move, moves);
          output += move.piece.toUpperCase() + disambiguator;
        }
        if (move.flags & (BITS.CAPTURE | BITS.EP_CAPTURE)) {
          if (move.piece === PAWN) {
            output += algebraic(move.from)[0];
          }
          output += "x";
        }
        output += algebraic(move.to);
        if (move.promotion) {
          output += "=" + move.promotion.toUpperCase();
        }
      }
      this._makeMove(move);
      if (this.isCheck()) {
        if (this.isCheckmate()) {
          output += "#";
        } else {
          output += "+";
        }
      }
      this._undoMove();
      return output;
    }
    // convert a move from Standard Algebraic Notation (SAN) to 0x88 coordinates
    _moveFromSan(move, strict = false) {
      let cleanMove = strippedSan(move);
      if (!strict) {
        if (cleanMove === "0-0") {
          cleanMove = "O-O";
        } else if (cleanMove === "0-0-0") {
          cleanMove = "O-O-O";
        }
      }
      if (cleanMove == SAN_NULLMOVE) {
        const res = {
          color: this._turn,
          from: 0,
          to: 0,
          piece: "k",
          flags: BITS.NULL_MOVE
        };
        return res;
      }
      let pieceType = inferPieceType(cleanMove);
      let moves = this._moves({ legal: true, piece: pieceType });
      for (let i = 0, len = moves.length; i < len; i++) {
        if (cleanMove === strippedSan(this._moveToSan(moves[i], moves))) {
          return moves[i];
        }
      }
      if (strict) {
        return null;
      }
      let piece = void 0;
      let matches = void 0;
      let from = void 0;
      let to = void 0;
      let promotion = void 0;
      let overlyDisambiguated = false;
      matches = cleanMove.match(/([pnbrqkPNBRQK])?([a-h][1-8])x?-?([a-h][1-8])([qrbnQRBN])?/);
      if (matches) {
        piece = matches[1];
        from = matches[2];
        to = matches[3];
        promotion = matches[4];
        if (from.length == 1) {
          overlyDisambiguated = true;
        }
      } else {
        matches = cleanMove.match(/([pnbrqkPNBRQK])?([a-h]?[1-8]?)x?-?([a-h][1-8])([qrbnQRBN])?/);
        if (matches) {
          piece = matches[1];
          from = matches[2];
          to = matches[3];
          promotion = matches[4];
          if (from.length == 1) {
            overlyDisambiguated = true;
          }
        }
      }
      pieceType = inferPieceType(cleanMove);
      moves = this._moves({
        legal: true,
        piece: piece ? piece : pieceType
      });
      if (!to) {
        return null;
      }
      for (let i = 0, len = moves.length; i < len; i++) {
        if (!from) {
          if (cleanMove === strippedSan(this._moveToSan(moves[i], moves)).replace("x", "")) {
            return moves[i];
          }
        } else if ((!piece || piece.toLowerCase() == moves[i].piece) && Ox88[from] == moves[i].from && Ox88[to] == moves[i].to && (!promotion || promotion.toLowerCase() == moves[i].promotion)) {
          return moves[i];
        } else if (overlyDisambiguated) {
          const square = algebraic(moves[i].from);
          if ((!piece || piece.toLowerCase() == moves[i].piece) && Ox88[to] == moves[i].to && (from == square[0] || from == square[1]) && (!promotion || promotion.toLowerCase() == moves[i].promotion)) {
            return moves[i];
          }
        }
      }
      return null;
    }
    ascii() {
      let s = "   +------------------------+\n";
      for (let i = Ox88.a8; i <= Ox88.h1; i++) {
        if (file(i) === 0) {
          s += " " + "87654321"[rank(i)] + " |";
        }
        if (this._board[i]) {
          const piece = this._board[i].type;
          const color = this._board[i].color;
          const symbol = color === WHITE ? piece.toUpperCase() : piece.toLowerCase();
          s += " " + symbol + " ";
        } else {
          s += " . ";
        }
        if (i + 1 & 136) {
          s += "|\n";
          i += 8;
        }
      }
      s += "   +------------------------+\n";
      s += "     a  b  c  d  e  f  g  h";
      return s;
    }
    perft(depth) {
      const moves = this._moves({ legal: false });
      let nodes = 0;
      const color = this._turn;
      for (let i = 0, len = moves.length; i < len; i++) {
        this._makeMove(moves[i]);
        if (!this._isKingAttacked(color)) {
          if (depth - 1 > 0) {
            nodes += this.perft(depth - 1);
          } else {
            nodes++;
          }
        }
        this._undoMove();
      }
      return nodes;
    }
    setTurn(color) {
      if (this._turn == color) {
        return false;
      }
      this.move("--");
      return true;
    }
    turn() {
      return this._turn;
    }
    board() {
      const output = [];
      let row = [];
      for (let i = Ox88.a8; i <= Ox88.h1; i++) {
        if (this._board[i] == null) {
          row.push(null);
        } else {
          row.push({
            square: algebraic(i),
            type: this._board[i].type,
            color: this._board[i].color
          });
        }
        if (i + 1 & 136) {
          output.push(row);
          row = [];
          i += 8;
        }
      }
      return output;
    }
    squareColor(square) {
      if (square in Ox88) {
        const sq = Ox88[square];
        return (rank(sq) + file(sq)) % 2 === 0 ? "light" : "dark";
      }
      return null;
    }
    history({ verbose = false } = {}) {
      const reversedHistory = [];
      const moveHistory = [];
      while (this._history.length > 0) {
        reversedHistory.push(this._undoMove());
      }
      while (true) {
        const move = reversedHistory.pop();
        if (!move) {
          break;
        }
        if (verbose) {
          moveHistory.push(new Move(this, move));
        } else {
          moveHistory.push(this._moveToSan(move, this._moves()));
        }
        this._makeMove(move);
      }
      return moveHistory;
    }
    /*
     * Keeps track of position occurrence counts for the purpose of repetition
     * checking. Old positions are removed from the map if their counts are reduced to 0.
     */
    _getPositionCount(hash) {
      return this._positionCount.get(hash) ?? 0;
    }
    _incPositionCount() {
      this._positionCount.set(this._hash, (this._positionCount.get(this._hash) ?? 0) + 1);
    }
    _decPositionCount(hash) {
      const currentCount = this._positionCount.get(hash) ?? 0;
      if (currentCount === 1) {
        this._positionCount.delete(hash);
      } else {
        this._positionCount.set(hash, currentCount - 1);
      }
    }
    _pruneComments() {
      const reversedHistory = [];
      const currentComments = {};
      const copyComment = (fen) => {
        if (fen in this._comments) {
          currentComments[fen] = this._comments[fen];
        }
      };
      while (this._history.length > 0) {
        reversedHistory.push(this._undoMove());
      }
      copyComment(this.fen());
      while (true) {
        const move = reversedHistory.pop();
        if (!move) {
          break;
        }
        this._makeMove(move);
        copyComment(this.fen());
      }
      this._comments = currentComments;
    }
    getComment() {
      return this._comments[this.fen()];
    }
    setComment(comment) {
      this._comments[this.fen()] = comment.replace("{", "[").replace("}", "]");
    }
    /**
     * @deprecated Renamed to `removeComment` for consistency
     */
    deleteComment() {
      return this.removeComment();
    }
    removeComment() {
      const comment = this._comments[this.fen()];
      delete this._comments[this.fen()];
      return comment;
    }
    getComments() {
      this._pruneComments();
      return Object.keys(this._comments).map((fen) => {
        return { fen, comment: this._comments[fen] };
      });
    }
    /**
     * @deprecated Renamed to `removeComments` for consistency
     */
    deleteComments() {
      return this.removeComments();
    }
    removeComments() {
      this._pruneComments();
      return Object.keys(this._comments).map((fen) => {
        const comment = this._comments[fen];
        delete this._comments[fen];
        return { fen, comment };
      });
    }
    setCastlingRights(color, rights) {
      for (const side of [KING, QUEEN]) {
        if (rights[side] !== void 0) {
          if (rights[side]) {
            this._castling[color] |= SIDES[side];
          } else {
            this._castling[color] &= ~SIDES[side];
          }
        }
      }
      this._updateCastlingRights();
      const result = this.getCastlingRights(color);
      return (rights[KING] === void 0 || rights[KING] === result[KING]) && (rights[QUEEN] === void 0 || rights[QUEEN] === result[QUEEN]);
    }
    getCastlingRights(color) {
      return {
        [KING]: (this._castling[color] & SIDES[KING]) !== 0,
        [QUEEN]: (this._castling[color] & SIDES[QUEEN]) !== 0
      };
    }
    moveNumber() {
      return this._moveNumber;
    }
  };

  // modules/move-planner/src/model.ts
  var PlanningError = class extends Error {
  };
  var PromotionRequired = class extends PlanningError {
    constructor() {
      super("Choose a piece for the planned promotion.");
    }
  };
  var uci = (m) => m.from + m.to + (m.promotion ?? "");
  function play(chess, value) {
    return chess.move({
      from: value.slice(0, 2),
      to: value.slice(2, 4),
      promotion: value[4]
    });
  }
  function createScenario(id, fen, ply, player) {
    const chess = new Chess(fen);
    const ids = {};
    for (const row of chess.board())
      for (const piece of row)
        if (piece)
          ids[piece.square] = `${piece.color}:${piece.type}:${piece.square}`;
    return {
      id,
      originFen: fen,
      originPly: ply,
      player,
      plies: [],
      cursor: 0,
      actualFen: fen,
      actualIds: ids,
      projection: { fen, ids: { ...ids }, uncertain: false },
      nextGroup: 0
    };
  }
  function movedIds(ids, move) {
    const next = { ...ids };
    next[move.to] = next[move.from];
    delete next[move.from];
    if (move.isEnPassant()) delete next[move.to[0] + move.from[1]];
    if (move.isKingsideCastle() || move.isQueensideCastle()) {
      const rank2 = move.from[1];
      const from = (move.isKingsideCastle() ? "h" : "a") + rank2;
      const to = (move.isKingsideCastle() ? "f" : "d") + rank2;
      next[to] = next[from];
      delete next[from];
    }
    return next;
  }
  function projectUnknownReply(fen) {
    const fields = fen.split(" ");
    fields[1] = fields[1] === "w" ? "b" : "w";
    fields[3] = "-";
    return fields.join(" ");
  }
  var xy = (sq) => [sq.charCodeAt(0) - 97, Number(sq[1]) - 1];
  function deviation(from, to, square) {
    const [x, y] = xy(from), [tx, ty] = xy(to), [sx, sy] = xy(square);
    return Math.abs((tx - x) * (sy - y) - (ty - y) * (sx - x));
  }
  function decompose(fen, from, to, player, promotionChoice) {
    if (from === to) throw new PlanningError("Draw an arrow to another square.");
    const first = new Chess(fen);
    const piece = first.get(from);
    if (!piece || piece.color !== first.turn())
      throw new PlanningError("No planned piece on that square.");
    const destination = first.get(to);
    const rank2 = piece.color === "w" ? "1" : "8";
    const canVacateRook = piece.type === "k" && destination?.type === "r" && (to === `h${rank2}` && first.getCastlingRights(piece.color).k || to === `a${rank2}` && first.getCastlingRights(piece.color).q);
    if (destination?.color === piece.color && !canVacateRook)
      throw new PlanningError(
        `Another piece of the same color occupies ${to} in this plan. Move it first.`
      );
    if (destination?.type === "k")
      throw new PlanningError("A planned move cannot capture a king.");
    let layer = [{ fen, square: from, path: [], score: 0 }];
    const visited = /* @__PURE__ */ new Set();
    let expanded = 0;
    for (let depth = 0; depth < 12 && layer.length; depth++) {
      const next = [], found = [];
      for (const node2 of layer) {
        if (++expanded > 4096)
          throw new PlanningError("Arrow is too complex; use shorter arrows.");
        const board = new Chess(node2.fen);
        for (const move of board.moves({ square: node2.square, verbose: true })) {
          if (move.captured === "k") continue;
          if (move.promotion) {
            if (move.to !== to || move.promotion !== (promotionChoice ?? "q"))
              continue;
          }
          const path = [...node2.path, uci(move)];
          const candidate = {
            fen: move.after,
            square: move.to,
            path,
            score: node2.score + deviation(from, to, move.to)
          };
          if (move.to === to) found.push(candidate);
          else if (piece.color === player) {
            const replies = new Chess(move.after);
            if (replies.moves().length)
              next.push({ ...candidate, fen: projectUnknownReply(move.after) });
          }
        }
      }
      const order = (a, b) => a.score - b.score || a.path.join(",").localeCompare(b.path.join(","));
      if (found.length) {
        const chosen = found.sort(order)[0];
        if (!promotionChoice && chosen.path.at(-1).length === 5)
          throw new PromotionRequired();
        log("DEBUG", "ARROW", "Legal minimum-move decomposition found", {
          from,
          to,
          interpretation: chosen.path.length === 1 ? "direct" : "long-arrow decomposition",
          generatedMoves: chosen.path,
          expandedStates: expanded,
          depth: depth + 1,
          geometricScore: chosen.score
        });
        return chosen.path;
      }
      layer = next.sort(order).filter((node2) => {
        const key = node2.fen.split(" ").slice(0, 4).join(" ") + ":" + node2.square;
        if (visited.has(key)) return false;
        visited.add(key);
        return true;
      });
    }
    throw new PlanningError(
      piece.color !== player ? "Add your intervening move before another opponent step." : "Invalid planned move."
    );
  }
  function appendArrow(scenario, from, to, promotionChoice) {
    if (!scenario.projection)
      throw new PlanningError(
        "Wait for the opponent reply before extending this plan."
      );
    const result = structuredClone(scenario);
    let { fen, ids, uncertain } = result.projection;
    let board = new Chess(fen);
    const piece = board.get(from);
    if (!piece) throw new PlanningError("No planned piece on that square.");
    const addWildcard = () => {
      if (board.turn() === scenario.player || !board.moves().length)
        throw new PlanningError("Add your intervening move first.");
      result.plies.push({ kind: "wildcard", color: board.turn() });
      fen = projectUnknownReply(fen);
      board = new Chess(fen);
      uncertain = true;
    };
    if (piece.color !== board.turn()) addWildcard();
    const path = decompose(fen, from, to, scenario.player, promotionChoice);
    for (let index = 0; index < path.length; index++) {
      if (index) addWildcard();
      const value = path[index];
      const pieceId = ids[value.slice(0, 2)];
      const move = play(board, value);
      result.plies.push({
        kind: "move",
        uci: value,
        color: move.color,
        pieceId,
        group: result.nextGroup
      });
      ids = movedIds(ids, move);
      fen = board.fen();
    }
    result.nextGroup++;
    result.projection = { fen, ids, uncertain };
    log("DEBUG", "SCENARIO", "Planning projection updated", {
      scenarioId: `S${scenario.id}`,
      fenBefore: scenario.projection.fen,
      fenAfter: fen,
      uncertain,
      addedPlies: result.plies.slice(scenario.plies.length)
    });
    return result;
  }
  function rebase(s, trace) {
    const remaining = s.plies.slice(s.cursor);
    const alive = new Set(Object.values(s.actualIds));
    const missing = remaining.filter(
      (p) => p.kind === "move" && !alive.has(p.pieceId)
    );
    if (missing.length) {
      trace("invalidated", "planned piece captured", { missing });
      return null;
    }
    let board = new Chess(s.actualFen), ids = { ...s.actualIds }, uncertain = false;
    for (const p of remaining) {
      if (p.kind === "wildcard") {
        if (board.turn() !== p.color || !board.moves().length) {
          if (!uncertain) {
            trace(
              "invalidated",
              "wildcard side mismatch or no legal opponent reply"
            );
            return null;
          }
          trace(
            "retained",
            "future wildcard remains uncertain; projection suspended"
          );
          return { ...s, projection: null };
        }
        board = new Chess(projectUnknownReply(board.fen()));
        uncertain = true;
      } else {
        try {
          if (ids[p.uci.slice(0, 2)] !== p.pieceId || board.turn() !== p.color)
            throw new Error("Piece mismatch");
          ids = movedIds(ids, play(board, p.uci));
        } catch (error) {
          trace(
            uncertain ? "retained" : "invalidated",
            uncertain ? "future move temporarily illegal beyond unresolved wildcard" : "planned move now illegal or required source piece changed",
            { uci: p.uci, fen: board.fen(), error }
          );
          return uncertain ? { ...s, projection: null } : null;
        }
      }
    }
    trace("retained", "rebased onto observed real position", {
      actualFen: s.actualFen,
      projectionFen: board.fen(),
      uncertain
    });
    return { ...s, projection: { fen: board.fen(), ids, uncertain } };
  }
  function reconcile(s, value, actualFen, trace = () => {
  }) {
    const board = new Chess(s.actualFen);
    let move;
    try {
      move = play(board, value);
    } catch (error) {
      trace("invalidated", "observed move illegal from stored actual position", {
        value,
        actualFen: s.actualFen,
        error
      });
      return null;
    }
    if (positionKey(board.fen()) !== positionKey(actualFen)) {
      trace("invalidated", "planning state divergence", {
        expected: board.fen(),
        observed: actualFen
      });
      return null;
    }
    const expected = s.plies[s.cursor];
    if (!expected || expected.color !== move.color || expected.kind === "move" && expected.uci !== uci(move)) {
      trace("invalidated", "expected explicit move or color differed", {
        expected,
        observed: value
      });
      return null;
    }
    trace(
      "advanced",
      expected.kind === "wildcard" ? "wildcard resolved with real opponent move" : "expected explicit move matched",
      { cursorBefore: s.cursor, cursorAfter: s.cursor + 1, observed: value }
    );
    const next = {
      ...s,
      cursor: s.cursor + 1,
      actualFen: board.fen(),
      actualIds: movedIds(s.actualIds, move)
    };
    if (next.cursor === next.plies.length) {
      trace("completed", "all planned plies observed");
      return null;
    }
    return rebase(next, trace);
  }
  var positionKey = (fen) => new Chess(fen).fen().split(" ").slice(0, 4).join(" ");
  function nextMove(s) {
    const p = s.plies[s.cursor];
    if (!p || p.kind !== "move" || p.color !== s.player) return null;
    try {
      play(new Chess(s.actualFen), p.uci);
      return p.uci;
    } catch (error) {
      change(
        `next-move-${s.id}`,
        "WARN",
        "EXEC",
        "Next planned move is not legal in actual position",
        { scenarioId: `S${s.id}`, uci: p.uci, fen: s.actualFen, error }
      );
      return null;
    }
  }
  function remainingArrows(s) {
    return s.plies.slice(s.cursor).flatMap(
      (p) => p.kind === "move" ? [{ orig: p.uci.slice(0, 2), dest: p.uci.slice(2, 4) }] : []
    );
  }

  // modules/move-planner/src/adapter.ts
  var histories = /* @__PURE__ */ new WeakMap();
  var invalidReported = /* @__PURE__ */ new WeakMap();
  var arrowHooks = /* @__PURE__ */ new WeakMap();
  function arrowHookInstalled(cg) {
    return !!cg && arrowHooks.has(cg) && cg.state?.drawable?.onChange === arrowHooks.get(cg);
  }
  function reject(reason, details = {}) {
    change("adapter-rejection", "WARN", "RECONCILE", "Live state rejected", {
      reason,
      details
    });
    return null;
  }
  function readRound(ctrl, path = location.pathname) {
    try {
      const snapshot = readRoundChecked(ctrl, path);
      if (snapshot && ctrl && typeof ctrl === "object")
        invalidReported.delete(ctrl);
      return snapshot;
    } catch (error) {
      const fingerprint = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      const objectController = ctrl && typeof ctrl === "object";
      if (!objectController || invalidReported.get(ctrl) !== fingerprint) {
        if (objectController) invalidReported.set(ctrl, fingerprint);
        reportError("RECONCILE", "verify confirmed game history", error, {
          gameId: ctrl?.data?.game?.id,
          route: location.pathname,
          historyLength: ctrl?.data?.steps?.length
        });
      }
      return null;
    }
  }
  function readRoundChecked(ctrl, path) {
    const data = ctrl?.data, cg = ctrl?.chessground;
    if (!data || !cg || typeof ctrl.pluginMove !== "function" || typeof ctrl.isPlaying !== "function" || typeof ctrl.canMove !== "function" || typeof cg.getFen !== "function")
      return reject("Required round/Chessground API missing", {
        data: !!data,
        chessground: !!cg,
        pluginMove: typeof ctrl?.pluginMove,
        isPlaying: typeof ctrl?.isPlaying,
        canMove: typeof ctrl?.canMove,
        getFen: typeof cg?.getFen
      });
    const route = routeReport(ctrl, path);
    if (!route.supported && ![
      "Round controller reports game not playable",
      "Game status is finished or unavailable",
      "Round controller is redirecting"
    ].includes(route.reason))
      return reject(route.reason, route);
    const steps = data.steps;
    if (!Array.isArray(steps) || !steps.length || steps.length > 2e3)
      throw new Error("Missing or oversized confirmed history");
    const key = JSON.stringify(
      steps.map((step) => [step.ply, step.fen, step.san, step.uci])
    );
    let history2 = histories.get(ctrl);
    if (!history2 || history2.key !== key) {
      const first = steps[0];
      let initialFen2 = first.fen;
      if (typeof initialFen2 !== "string" || !Number.isInteger(first.ply))
        return reject("First history step lacks valid FEN/ply", {
          firstFen: initialFen2,
          firstPly: first.ply
        });
      if (!initialFen2.includes(" ")) {
        if (first.ply !== 0 || initialFen2 !== DEFAULT_POSITION.split(" ")[0])
          return reject(
            "Cannot reconstruct full initial FEN from nonstandard placement",
            { initialFen: initialFen2, initialPly: first.ply }
          );
        initialFen2 = DEFAULT_POSITION;
      }
      const board = new Chess(initialFen2);
      const fenPly = (board.moveNumber() - 1) * 2 + (board.turn() === "b" ? 1 : 0);
      if (fenPly !== first.ply)
        return reject("Initial FEN ply disagrees with history", {
          fenPly,
          historyPly: first.ply
        });
      const moves2 = [];
      for (let i = 1; i < steps.length; i++) {
        const step = steps[i];
        if (step.ply !== first.ply + i || typeof step.fen !== "string")
          throw new Error("Non-contiguous confirmed history");
        const move = step.san ? board.move(step.san) : play(board, step.uci);
        const observed = step.fen.split(" ");
        if (board.fen().split(" ")[0] !== observed[0])
          throw new Error("Confirmed move and position disagree");
        if (observed.length >= 4) {
          const expected = new Chess(step.fen).fen().split(" ").slice(0, 4).join(" ");
          if (board.fen().split(" ").slice(0, 4).join(" ") !== expected)
            throw new Error("Confirmed FEN state disagrees with move history");
        }
        moves2.push({
          uci: uci(move),
          san: step.san ?? null,
          fen: board.fen(),
          ply: step.ply
        });
      }
      history2 = {
        key,
        initialFen: initialFen2,
        initialPly: first.ply,
        fen: board.fen(),
        moves: moves2
      };
      histories.set(ctrl, history2);
      log("DEBUG", "RECONCILE", "Confirmed history verified", {
        source: "round.data.steps",
        initialFen: initialFen2,
        initialPly: first.ply,
        pliesVerified: moves2.length,
        lastMove: moves2.at(-1) ?? null
      });
    }
    const { initialFen, initialPly, fen, moves } = history2;
    const ply = steps.at(-1).ply;
    const active = !!ctrl.isPlaying() && data.game.status?.id < 30 && !ctrl.redirecting;
    const piecesMatch = cg.getFen() === fen.split(" ")[0];
    const live = ctrl.ply === ply && piecesMatch && !ctrl.toSubmit;
    const ready = active && live && !!ctrl.canMove() && piecesMatch && !ctrl.toSubmit && !ctrl.loading && window.navigator.onLine !== false && !document.body.classList.contains("offline") && !cg.state?.premovable?.current && !cg.state?.draggable?.current && !cg.state?.drawable?.current && !ctrl.promotion?.current && !ctrl.promotion?.promoting;
    const expiration = data.expiration;
    const firstMoveDeadline = initialPly === 0 && initialFen === DEFAULT_POSITION && ply === (data.player.color === "white" ? 0 : 1) && data.clock?.running === false && !ctrl.clock?.times?.activeColor && Number.isFinite(expiration?.movedAt) && expiration.movedAt > 0 && Number.isFinite(expiration?.millisToMove) && expiration.millisToMove > 0 && expiration.millisToMove <= 2147483647 && Number.isSafeInteger(expiration.movedAt + expiration.millisToMove) ? expiration.movedAt + expiration.millisToMove : null;
    change(
      "live-state",
      "DEBUG",
      "RECONCILE",
      "Confirmed position and execution eligibility",
      {
        gameId: data.game.id,
        fen,
        ply,
        active,
        live,
        ready,
        firstMoveDeadline,
        playerColor: data.player.color,
        orientation: cg.state?.orientation,
        blockedBy: [
          !active && "game not active",
          !live && "historical/unconfirmed board or pending submit",
          !ctrl.canMove() && "not player's turn",
          ctrl.loading && "round loading",
          window.navigator.onLine === false && "browser offline",
          document.body.classList.contains("offline") && "Lichess offline",
          cg.state?.premovable?.current && "native premove",
          cg.state?.draggable?.current && "drag in progress",
          cg.state?.drawable?.current && "arrow gesture in progress",
          (ctrl.promotion?.current || ctrl.promotion?.promoting) && "promotion chooser"
        ].filter(Boolean)
      }
    );
    return {
      gameId: data.game.id + ":" + path,
      player: data.player.color === "white" ? "w" : "b",
      initialFen,
      initialPly,
      moves,
      fen,
      ply,
      active,
      live,
      ready,
      firstMoveDeadline
    };
  }
  function sendRoundMove(ctrl, value, expected) {
    log("DEBUG", "EXEC", "Execution adapter rereading real position", {
      uci: value,
      expectedGameId: expected.gameId,
      expectedPly: expected.ply,
      expectedFen: expected.fen
    });
    const current = readRound(ctrl);
    if (!current?.ready || current.gameId !== expected.gameId || current.ply !== expected.ply || current.fen !== expected.fen)
      throw new Error("Live position changed");
    const move = play(new Chess(current.fen), value);
    if (move.color !== current.player) throw new Error("Move is not eligible");
    log("INFO", "EXEC", "Calling round.pluginMove", {
      uci: value,
      ply: current.ply,
      fen: current.fen,
      confirmationPreferenceRespected: true
    });
    const promotionRoles = { q: "queen", r: "rook", b: "bishop", n: "knight" };
    if (move.promotion)
      ctrl.pluginMove(
        move.from,
        move.to,
        promotionRoles[move.promotion]
      );
    else ctrl.pluginMove(move.from, move.to);
    log("INFO", "EXEC", "Move adapter returned; awaiting observed history", {
      uci: value,
      confirmed: false
    });
  }
  function captureArrows(cg, onArrow) {
    const drawable = cg.state.drawable;
    const board = cg.state.dom.elements.board;
    const old = drawable.onChange;
    const snap = drawable.defaultSnapToValidMove;
    let before = drawable.shapes.slice();
    let writing = false;
    const handler = (shapes) => {
      if (writing) {
        log("DEBUG", "ARROW", "Programmatic shape callback ignored", {
          ownership: "module render"
        });
        return;
      }
      const current = drawable.current;
      log("DEBUG", "ARROW", "Chessground drawable.onChange", {
        shapeCount: shapes.length,
        current: current ? { orig: current.orig, dest: current.dest, mouseSq: current.mouseSq } : null,
        ownership: current?.dest && current?.mouseSq ? "planner gesture" : "native annotation / programmatic shapes"
      });
      if (current?.dest && current?.mouseSq) {
        writing = true;
        cg.setShapes(before);
        writing = false;
        log(
          "DEBUG",
          "ARROW",
          "Native annotation layer restored before planning",
          {
            from: current.orig,
            to: current.dest,
            preservedShapes: before.length
          }
        );
        onArrow(current.orig, current.dest);
      } else {
        before = shapes.slice();
        try {
          old?.(shapes);
        } catch (error) {
          reportError("ARROW", "previous drawable callback", error);
          throw error;
        }
      }
    };
    drawable.onChange = handler;
    arrowHooks.set(cg, handler);
    log("INFO", "CHESSGROUND", "Arrow input hook installed", {
      property: "round.chessground.state.drawable.onChange",
      previousCallback: typeof old,
      installed: arrowHookInstalled(cg),
      boardConnected: board.isConnected
    });
    drawable.defaultSnapToValidMove = false;
    const remember = () => {
      before = drawable.shapes.slice();
    };
    board.addEventListener("mousedown", remember, true);
    log("DEBUG", "INPUT", "Pre-gesture snapshot listener installed", {
      event: "mousedown",
      target: "bound cg-board",
      capture: true
    });
    return () => {
      log("INFO", "CHESSGROUND", "Arrow input hook cleanup", {
        stillOwned: drawable.onChange === handler,
        boardConnected: board.isConnected
      });
      arrowHooks.delete(cg);
      if (drawable.onChange === handler) drawable.onChange = old;
      if (drawable.defaultSnapToValidMove === false)
        drawable.defaultSnapToValidMove = snap;
      board.removeEventListener("mousedown", remember, true);
    };
  }

  // modules/move-planner/src/session.ts
  var clock = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (id) => clearTimeout(id)
  };
  var PlannerSession = class {
    constructor(read, execute, notify, changed, time = clock, random = Math.random, now = Date.now) {
      this.read = read;
      this.execute = execute;
      this.notify = notify;
      this.changed = changed;
      this.time = time;
      this.random = random;
      this.now = now;
      log("INFO", "EXEC", "Scheduler initialized", {
        sessionId: this.sessionId,
        oneTimer: true,
        delayRange: [400, 600],
        advanceSource: "observed history only"
      });
    }
    scenarios = [];
    workingId = 0;
    serial = 0;
    latest = null;
    pending = null;
    waitForFirstMove = true;
    firstMoveTiming = null;
    sessionId = diagnostics()?.next("P") ?? "P-test";
    attemptedAt = null;
    attemptedMove = null;
    attempted = null;
    ambiguity = null;
    disposed = false;
    setWaitForFirstMove(enabled) {
      if (this.waitForFirstMove === enabled) return;
      this.waitForFirstMove = enabled;
      this.firstMoveTiming = null;
      this.cancel("first-move timing setting changed");
      this.update();
    }
    diagnosticState() {
      return {
        scenarios: this.scenarios.map(
          (s) => summarizeScenario(s, this.latest?.gameId)
        ),
        lastKnownFen: this.latest?.fen ?? null,
        lastKnownMove: this.latest?.moves.at(-1) ?? null,
        scheduler: {
          initialized: !this.disposed,
          sessionId: this.sessionId,
          workingScenarioId: `S${this.workingId}`,
          waitForFirstMove: this.waitForFirstMove,
          waitingForFirstMove: this.pending?.firstMoveDeadline != null,
          pending: this.pending ? {
            executionId: this.pending.id,
            move: this.pending.move,
            delayMs: this.pending.delay,
            scheduledAt: this.pending.scheduledAt,
            firstMoveDeadline: this.pending.firstMoveDeadline,
            dueAt: this.pending.scheduledAt + this.pending.delay,
            elapsedMs: Date.now() - this.pending.scheduledAt
          } : null,
          waitingForConfirmation: this.attempted !== null,
          attemptedMove: this.attemptedMove,
          waitingForConfirmationMs: this.attemptedAt ? Date.now() - this.attemptedAt : null,
          ambiguity: this.ambiguity !== null,
          active: this.latest?.active ?? false,
          ready: this.latest?.ready ?? false
        }
      };
    }
    fresh(s) {
      const plan = createScenario(++this.serial, s.fen, s.ply, s.player);
      this.workingId = plan.id;
      this.scenarios.push(plan);
      log("INFO", "SCENARIO", "Scenario created and selected as working", {
        sessionId: this.sessionId,
        ...summarizeScenario(plan, s.gameId)
      });
    }
    cancel(reason = "eligibility changed") {
      if (this.pending) {
        log("INFO", "EXEC", "Execution timer cancelled", {
          executionId: this.pending.id,
          move: this.pending.move,
          reason,
          elapsedMs: Date.now() - this.pending.scheduledAt,
          sessionId: this.sessionId
        });
        this.time.clear(this.pending.timer);
      }
      this.pending = null;
    }
    reset(s) {
      log("INFO", "SCENARIO", "Game-scoped scenarios reset", {
        sessionId: this.sessionId,
        oldGameId: this.latest?.gameId,
        newGameId: s?.gameId,
        oldPly: this.latest?.ply,
        newPly: s?.ply,
        discarded: this.scenarios.map((p) => `S${p.id}`),
        active: s?.active
      });
      this.cancel("session reset: game/history/active state changed");
      this.scenarios = [];
      this.latest = s;
      this.attempted = null;
      this.attemptedAt = null;
      this.attemptedMove = null;
      this.ambiguity = null;
      this.firstMoveTiming = null;
      if (s?.active) this.fresh(s);
      this.changed();
    }
    update(snapshot = this.read()) {
      if (this.disposed) return;
      if (!snapshot?.active) {
        this.reset(snapshot);
        return;
      }
      const old = this.latest;
      if (!old || old.gameId !== snapshot.gameId || old.player !== snapshot.player || !old.active)
        this.reset(snapshot);
      else {
        const prefix = snapshot.moves.slice(0, old.moves.length);
        const historyChanged = snapshot.initialFen !== old.initialFen || snapshot.initialPly !== old.initialPly || prefix.length !== old.moves.length || prefix.some(
          (m, i) => m.uci !== old.moves[i].uci || m.fen !== old.moves[i].fen
        );
        if (historyChanged || snapshot.ply < old.ply || snapshot.ply === old.ply && snapshot.fen !== old.fen)
          this.reset(snapshot);
        else if (snapshot.ply !== old.ply) {
          this.cancel("new confirmed ply, including manual move");
          if (this.attempted)
            log(
              "INFO",
              "EXEC",
              "Confirmed history advanced after execution attempt",
              {
                attemptedMove: this.attemptedMove,
                observed: snapshot.moves.filter((m) => m.ply > old.ply).map((m) => m.uci),
                elapsedMs: this.attemptedAt ? Date.now() - this.attemptedAt : null
              }
            );
          this.attempted = null;
          this.attemptedAt = null;
          this.attemptedMove = null;
          let beforeFen = old.fen;
          for (const move of snapshot.moves.filter((m) => m.ply > old.ply)) {
            log("INFO", "RECONCILE", "Observed confirmed Lichess move", {
              source: "verified round.data.steps snapshot",
              sessionId: this.sessionId,
              gameId: snapshot.gameId,
              ply: move.ply,
              uci: move.uci,
              san: move.san ?? null,
              fenBefore: beforeFen,
              fenAfter: move.fen,
              scenariosBefore: this.scenarios.length
            });
            this.scenarios = this.scenarios.flatMap((s) => {
              if (!s.plies.length) return [];
              const next = reconcile(
                s,
                move.uci,
                move.fen,
                (status, reason, details) => log(
                  status === "invalidated" ? "WARN" : "INFO",
                  "RECONCILE",
                  `S${s.id}: ${status}`,
                  {
                    sessionId: this.sessionId,
                    gameId: snapshot.gameId,
                    scenarioId: `S${s.id}`,
                    status,
                    reason,
                    details
                  }
                )
              );
              return next ? [next] : [];
            });
            beforeFen = move.fen;
          }
          this.latest = snapshot;
          if (!this.scenarios.some((s) => s.id === this.workingId))
            this.fresh(snapshot);
          this.changed();
        }
      }
      this.latest = snapshot;
      this.schedule();
    }
    addArrow(from, to, promotion, expected) {
      this.update();
      if (!this.latest?.active)
        throw new Error("Move planning is unavailable here.");
      if (!this.latest.live)
        throw new Error("Return to the live board to plan moves.");
      const index = this.scenarios.findIndex((s) => s.id === this.workingId);
      const current = this.scenarios[index];
      if (expected && current !== expected)
        throw new PlanningError(
          "The line changed. Draw the promotion arrow again."
        );
      const piece = current.projection ? new Chess(current.projection.fen).get(from) : null;
      log("DEBUG", "ARROW", "Processing arrow in current planning state", {
        sessionId: this.sessionId,
        scenarioId: `S${current.id}`,
        from,
        to,
        fenBefore: current.projection?.fen ?? null,
        piece,
        color: piece?.color,
        side: piece?.color === current.player ? "player move" : "explicit opponent move",
        uncertain: current.projection?.uncertain
      });
      try {
        this.scenarios[index] = appendArrow(current, from, to, promotion);
        const added = this.scenarios[index].plies.slice(current.plies.length);
        log("INFO", "ARROW", "Arrow accepted", {
          scenarioId: `S${current.id}`,
          from,
          to,
          generatedMoves: added.filter((p) => p.kind === "move").map((p) => p.uci),
          fenAfter: this.scenarios[index].projection?.fen,
          accepted: true
        });
        for (const p of added)
          if (p.kind === "wildcard")
            log("INFO", "SCENARIO", "Opponent wildcard created", {
              scenarioId: `S${current.id}`,
              color: p.color
            });
      } catch (error) {
        if (error instanceof PromotionRequired) {
          log("INFO", "ARROW", "Promotion choice requested", { from, to });
          throw error;
        }
        log("WARN", "ARROW", "Arrow rejected without mutating plan", {
          scenarioId: `S${current.id}`,
          from,
          to,
          fenBefore: current.projection?.fen,
          error,
          accepted: false
        });
        if (!(error instanceof PlanningError))
          reportError("SCENARIO", "append arrow", error, {
            scenarioId: `S${current.id}`,
            from,
            to
          });
        throw error;
      }
      this.changed();
      this.schedule();
    }
    save() {
      log("INFO", "SCENARIO", "Middle-click finalization / save requested", {
        scenarioId: `S${this.workingId}`,
        sessionId: this.sessionId
      });
      this.update();
      if (!this.latest?.active) return;
      this.scenarios = this.scenarios.filter(
        (s) => s.id !== this.workingId || s.plies.length > s.cursor
      );
      log("INFO", "SCENARIO", "Working scenario finalized", {
        scenarioId: `S${this.workingId}`,
        retained: this.scenarios.some((s) => s.id === this.workingId)
      });
      this.fresh(this.latest);
      this.changed();
      this.schedule();
    }
    remove(id) {
      log("INFO", "SCENARIO", "Scenario removed by user", {
        scenarioId: `S${id}`,
        wasWorking: id === this.workingId,
        sessionId: this.sessionId
      });
      this.scenarios = this.scenarios.filter((s) => s.id !== id);
      if (id === this.workingId && this.latest?.active) this.fresh(this.latest);
      this.changed();
      this.schedule();
    }
    candidate() {
      const s = this.latest;
      if (!s?.active || !s.ready || new Chess(s.fen).turn() !== s.player)
        return null;
      const moves = new Set(
        this.scenarios.filter((p) => positionKey(p.actualFen) === positionKey(s.fen)).map(nextMove).filter((m) => !!m)
      );
      if (moves.size > 1) {
        const key = s.gameId + ":" + s.ply + ":" + [...moves].sort().join(",");
        if (this.ambiguity !== key) {
          this.ambiguity = key;
          log("WARN", "EXEC", "Viable plans disagree; no automatic move", {
            gameId: s.gameId,
            ply: s.ply,
            moves: [...moves],
            scenarios: this.scenarios.map((p) => ({
              id: `S${p.id}`,
              move: nextMove(p)
            }))
          });
          this.notify(
            "Automation paused: lines require different moves. Remove a line or play manually."
          );
        }
        return null;
      }
      this.ambiguity = null;
      return moves.values().next().value ?? null;
    }
    schedule() {
      const move = this.candidate(), snapshot = this.latest;
      const position = snapshot ? `${snapshot.gameId}:${snapshot.ply}:${snapshot.fen}` : "";
      const deadline = this.waitForFirstMove && snapshot && snapshot.ply === (snapshot.player === "w" ? 0 : 1) && Number.isFinite(snapshot.firstMoveDeadline) ? snapshot.firstMoveDeadline : null;
      const key = position + ":" + move + ":" + deadline;
      if (!move || !snapshot || this.attempted === position) {
        change("ineligible", "DEBUG", "EXEC", "No execution scheduled", {
          move,
          active: snapshot?.active,
          ready: snapshot?.ready,
          alreadyAttempted: this.attempted === position,
          ambiguity: !!this.ambiguity
        });
        this.cancel(
          this.attempted === position ? "already attempted; waiting for observed confirmation" : "no eligible unambiguous move"
        );
        return;
      }
      if (deadline !== null && deadline <= this.now()) {
        this.cancel("first-move deadline already expired");
        return;
      }
      if (this.pending?.key === key) {
        change(
          "timer-dedup",
          "DEBUG",
          "EXEC",
          "Duplicate eligibility event; existing timer retained",
          { executionId: this.pending.id, move }
        );
        return;
      }
      this.cancel("eligible move changed");
      let delay;
      if (deadline !== null) {
        const timingKey = position + ":" + deadline;
        if (this.firstMoveTiming?.key !== timingKey)
          this.firstMoveTiming = {
            key: timingKey,
            dueAt: deadline - 1e3 + Math.floor(this.random() * 201) - 100
          };
        delay = Math.max(0, this.firstMoveTiming.dueAt - this.now());
      } else delay = 400 + Math.floor(this.random() * 201);
      const token = {
        key,
        timer: void 0,
        id: diagnostics()?.next("E") ?? "E-test",
        scheduledAt: this.now(),
        delay,
        move,
        firstMoveDeadline: deadline
      };
      log("INFO", "EXEC", "Eligible move deduplicated; timer scheduled", {
        executionId: token.id,
        move,
        delayMs: delay,
        firstMoveDeadline: deadline,
        gameId: snapshot.gameId,
        ply: snapshot.ply,
        scenarios: this.scenarios.filter((s) => nextMove(s) === move).map((s) => `S${s.id}`)
      });
      this.pending = token;
      token.timer = this.time.set(() => {
        if (this.pending !== token || this.disposed) return;
        try {
          log("DEBUG", "EXEC", "Timer fired; pre-execution revalidation", {
            executionId: token.id,
            move,
            elapsedMs: Date.now() - token.scheduledAt
          });
          this.update(this.read());
          if (this.pending !== token || this.candidate() !== move) {
            log("INFO", "EXEC", "Stale execution token rejected", {
              executionId: token.id,
              move
            });
            return;
          }
          this.pending = null;
          this.attempted = position;
          this.attemptedAt = Date.now();
          this.attemptedMove = move;
          log("INFO", "EXEC", "Execution attempt", {
            executionId: token.id,
            move,
            gameId: this.latest.gameId,
            ply: this.latest.ply,
            fen: this.latest.fen
          });
          this.execute(move, this.latest);
          log(
            "INFO",
            "EXEC",
            "Awaiting observed confirmation; no automatic retry",
            { executionId: token.id, move, scenarioAdvanced: false }
          );
        } catch (error) {
          this.cancel("scheduler callback failed");
          reportError("EXEC", "timer revalidation/execution", error, {
            executionId: token.id,
            move,
            sessionId: this.sessionId
          });
          this.notify("Planned move was not sent. Play manually.");
        }
      }, delay);
    }
    suspend(reason = "board binding suspended") {
      this.cancel(reason);
    }
    dispose() {
      this.disposed = true;
      this.cancel("session disposed");
      log("INFO", "LIFECYCLE", "Planner session disposed", {
        sessionId: this.sessionId
      });
      this.scenarios = [];
      this.latest = null;
      this.changed();
    }
  };

  // modules/move-planner/src/ui.ts
  var svgNS = "http://www.w3.org/2000/svg";
  var PlannerUI = class {
    constructor(board, wrap, orientation, remove, save) {
      this.board = board;
      this.wrap = wrap;
      this.remove = remove;
      this.save = save;
      log("INFO", "UI", "UI mount requested / elements created", {
        board: describeElement(board),
        root: describeElement(wrap),
        targetSelector: "main.round .mchat > .mchat__tabs"
      });
      this.orientation = orientation;
      this.conflict.className = "la-line-conflict";
      this.conflict.setAttribute("role", "status");
      this.conflict.hidden = true;
      this.current.className = "la-current-line";
      this.saved.className = "la-saved-lines";
      this.savedTitle.textContent = "Saved lines";
      const newLine = document.createElement("button");
      newLine.type = "button";
      newLine.className = "la-new-line";
      newLine.textContent = "+ New line";
      newLine.title = "Save the current line and start a new line";
      newLine.addEventListener("click", () => this.startLine());
      const help = document.createElement("details");
      help.className = "la-planner-help";
      const heading = document.createElement("summary");
      heading.textContent = "How it works";
      const instructions = document.createElement("p");
      instructions.textContent = "Draw arrows to plan moves. Skip opponent moves = any reply. Middle-click or use New line to start another variation. Hover a saved line to preview it.";
      help.append(heading, instructions);
      const diagnostics2 = document.createElement("div");
      diagnostics2.dataset.plannerDiagnostics = "";
      this.panel.append(
        this.conflict,
        this.current,
        this.savedTitle,
        this.saved,
        newLine,
        help,
        diagnostics2
      );
      this.overlay.classList.add("la-plan-arrows");
      this.overlay.setAttribute("viewBox", "0 0 8 8");
      this.overlay.setAttribute("aria-hidden", "true");
      this.toast.className = "la-plan-toast";
      this.toast.setAttribute("role", "status");
      this.toast.setAttribute("aria-live", "polite");
      this.toast.hidden = true;
      document.body.append(this.toast);
      const options = { capture: true, signal: this.abort.signal };
      for (const type of [
        "pointerdown",
        "mousedown",
        "pointerup",
        "mouseup",
        "auxclick",
        "click",
        "contextmenu"
      ]) {
        wrap.addEventListener(type, guard("INPUT", type, this.middle), options);
      }
      for (const type of ["pointerup", "pointercancel"])
        window.addEventListener(
          type,
          () => {
            queueMicrotask(() => {
              this.middleDown = false;
            });
          },
          { capture: true, signal: this.abort.signal }
        );
      window.addEventListener(
        "blur",
        () => {
          this.middleDown = false;
        },
        { signal: this.abort.signal }
      );
      for (const type of [
        "pointerdown",
        "mousedown",
        "mouseup",
        "auxclick",
        "click",
        "contextmenu"
      ])
        this.panel.addEventListener(type, (e) => e.stopPropagation(), {
          signal: this.abort.signal
        });
      this.panel.addEventListener(
        "mouseleave",
        () => {
          this.preview = null;
          this.draw();
        },
        { signal: this.abort.signal }
      );
      log("INFO", "INPUT", "Middle-button and preview listeners installed", {
        target: describeElement(wrap),
        events: [
          "pointerdown",
          "mousedown",
          "pointerup",
          "mouseup",
          "auxclick",
          "click",
          "contextmenu"
        ],
        capture: true,
        nativePrevention: "board-wrapper only",
        previewEvents: ["mouseenter", "mouseleave", "focus", "blur", "click"]
      });
      this.mount();
    }
    panel = document.createElement("div");
    overlay = document.createElementNS(svgNS, "svg");
    toast = document.createElement("div");
    toastTimer;
    tabs = new PlannerPanel(this.panel, () => {
      this.preview = null;
      this.draw();
    });
    current = document.createElement("div");
    saved = document.createElement("div");
    savedTitle = document.createElement("h3");
    conflict = document.createElement("p");
    cards = /* @__PURE__ */ new Map();
    preview = null;
    plans = [];
    working = 0;
    middleDown = false;
    promotionDialog = null;
    promotionScenario = null;
    abort = new AbortController();
    orientation;
    listenersActive() {
      return !this.abort.signal.aborted && this.wrap.isConnected;
    }
    middle = (event) => {
      const e = event;
      if (e.button !== 1 && !(this.middleDown && e.type === "contextmenu"))
        return;
      log("DEBUG", "INPUT", `${e.type} intercepted`, {
        button: e.button,
        buttons: e.buttons,
        middleDown: this.middleDown,
        preventDefault: true,
        scope: "board wrapper"
      });
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "pointerdown" || e.type === "mousedown") {
        if (!this.middleDown) {
          this.middleDown = true;
          this.preview = null;
          log("INFO", "INPUT", "Save scenario requested by middle button");
          this.startLine();
        }
      } else if (e.type === "pointerup" || e.type === "mouseup")
        this.middleDown = false;
    };
    activate() {
      this.tabs.activate();
    }
    startLine() {
      this.preview = null;
      this.save();
      this.activate();
      this.draw();
    }
    mount() {
      this.tabs.mount();
      if (this.overlay.parentElement !== this.wrap)
        this.wrap.append(this.overlay);
      document.dispatchEvent(new Event("lichess-auto:planner-diagnostics-mount"));
    }
    render(plans, working, state = {}) {
      this.plans = plans;
      this.working = working;
      if (this.promotionScenario && (this.promotionScenario.id !== working || !plans.includes(this.promotionScenario))) {
        this.cancelPromotion();
        this.notify("The line changed. Draw the promotion arrow again.");
      }
      if (!plans.some((p) => p.id === this.preview)) this.preview = null;
      const setText = (el, text) => {
        if (el.textContent !== text) el.textContent = text;
      };
      const alternatives = plans.filter((p) => p.id !== working);
      if (this.savedTitle.hidden !== !alternatives.length)
        this.savedTitle.hidden = !alternatives.length;
      if (this.conflict.hidden !== !state.ambiguity)
        this.conflict.hidden = !state.ambiguity;
      setText(
        this.conflict,
        state.ambiguity ? "Automation paused \u2014 lines require different moves." : ""
      );
      for (const [id, item] of this.cards) {
        if (!plans.some((p) => p.id === id)) {
          item.card.remove();
          this.cards.delete(id);
        }
      }
      for (const p of plans) {
        const isWorking = p.id === working;
        const name = isWorking ? "Current line" : `Line ${alternatives.indexOf(p) + 1}`;
        let item = this.cards.get(p.id);
        if (!item) {
          const card = document.createElement("details");
          card.className = "la-line";
          card.dataset.id = String(p.id);
          const header = document.createElement("summary");
          const label2 = document.createElement("strong");
          const count2 = document.createElement("span");
          count2.className = "la-line-count";
          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = "la-remove-line";
          remove.textContent = "\xD7";
          remove.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.preview = null;
            this.remove(p.id);
          });
          header.append(label2, count2, remove);
          const status = document.createElement("small");
          status.className = "la-line-status";
          const compact = document.createElement("p");
          compact.className = "la-line-preview";
          const moves = document.createElement("ol");
          moves.className = "la-line-moves";
          header.append(compact);
          card.append(header, status, moves);
          card.addEventListener("mouseenter", () => {
            if (p.id !== this.working) {
              this.preview = p.id;
              this.draw();
            }
          });
          card.addEventListener("mouseleave", () => {
            this.preview = null;
            this.draw();
          });
          card.addEventListener("focusin", () => {
            if (p.id !== this.working) {
              this.preview = p.id;
              this.draw();
            }
          });
          card.addEventListener("focusout", (event) => {
            if (!card.contains(event.relatedTarget)) {
              this.preview = null;
              this.draw();
            }
          });
          item = {
            card,
            label: label2,
            count: count2,
            status,
            compact,
            moves,
            remove,
            signature: "",
            working: !isWorking
          };
          this.cards.set(p.id, item);
        }
        if (item.working !== isWorking) {
          item.working = isWorking;
          item.card.open = isWorking;
          item.card.classList.toggle("la-line-current", isWorking);
        }
        setText(item.label, name);
        const label = `Remove ${isWorking ? "current line" : name.toLowerCase()}`;
        if (item.remove.getAttribute("aria-label") !== label) {
          item.remove.setAttribute("aria-label", label);
          item.remove.title = label;
        }
        const remaining = p.plies.slice(p.cursor);
        const count = remaining.filter((m) => m.kind === "move").length;
        setText(
          item.count,
          `${count} ${count === 1 ? "move" : "moves"} remaining`
        );
        const first = remaining[0];
        setText(
          item.status,
          !count ? "Editing" : !first || first.color !== p.player ? "Waiting for reply" : state.waitingForFirstMove ? "Waiting for first-move timer" : state.ambiguity || state.ready === false || !p.projection ? "Paused" : "Ready"
        );
        const rows = remaining.map(
          (m) => m.kind === "wildcard" ? "any reply" : `${m.uci.slice(0, 2)} \u2192 ${m.uci.slice(2, 4)}${m.uci[4] ? ` = ${{ q: "Queen", r: "Rook", b: "Bishop", n: "Knight" }[m.uci[4]]}` : ""}${m.color !== p.player ? " (opponent)" : ""}`
        );
        const signature = JSON.stringify(rows);
        if (item.signature !== signature) {
          item.signature = signature;
          item.moves.replaceChildren(
            ...rows.map((text, i) => {
              const row = document.createElement("li");
              row.textContent = text;
              if (remaining[i].kind === "wildcard")
                row.className = "la-any-reply";
              return row;
            })
          );
          if (!count) {
            const empty = document.createElement("li");
            empty.className = "la-line-empty";
            empty.textContent = "No moves yet. Draw arrows on the board to plan future moves.";
            item.moves.append(empty);
          }
          setText(
            item.compact,
            rows.slice(0, 5).join(" \xB7 ") + (rows.length > 5 ? " \xB7 \u2026" : "")
          );
        }
        const container = isWorking ? this.current : this.saved;
        const index = isWorking ? 0 : alternatives.indexOf(p);
        if (container.children[index] !== item.card)
          container.insertBefore(item.card, container.children[index] ?? null);
      }
      this.mount();
      this.draw();
    }
    draw() {
      const plan = this.plans.find(
        (p) => p.id === (this.preview ?? this.working)
      );
      const arrows = plan ? remainingArrows(plan) : [];
      const black = this.orientation() === "black";
      const coord = (square) => {
        const x = square.charCodeAt(0) - 97, y = Number(square[1]) - 1;
        return black ? [7.5 - x, y + 0.5] : [x + 0.5, 7.5 - y];
      };
      const signature = JSON.stringify([black, this.preview, arrows]);
      if (this.overlay.dataset.signature === signature) return;
      log("DEBUG", "UI", "Rendering module-only SVG arrows", {
        scenarioId: plan ? `S${plan.id}` : null,
        preview: this.preview !== null,
        arrows,
        orientation: black ? "black" : "white",
        nativeShapesModified: false
      });
      this.overlay.dataset.signature = signature;
      this.overlay.replaceChildren();
      for (const arrow of arrows) {
        const [x, y] = coord(arrow.orig), [tx, ty] = coord(arrow.dest);
        const dx = tx - x, dy = ty - y, length = Math.hypot(dx, dy), ux = dx / length, uy = dy / length;
        const path = document.createElementNS(svgNS, "path");
        path.setAttribute(
          "d",
          `M ${x} ${y} L ${tx - ux * 0.24} ${ty - uy * 0.24} M ${tx - ux * 0.5 - uy * 0.23} ${ty - uy * 0.5 + ux * 0.23} L ${tx} ${ty} L ${tx - ux * 0.5 + uy * 0.23} ${ty - uy * 0.5 - ux * 0.23}`
        );
        this.overlay.append(path);
      }
      this.overlay.classList.toggle("la-preview", this.preview !== null);
    }
    notify(message) {
      log("INFO", "UI", "Toast displayed", { message });
      this.toast.textContent = message;
      this.toast.hidden = false;
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(
        guard("UI", "toast timeout", () => {
          this.toast.hidden = true;
        }),
        3e3
      );
    }
    choosePromotion(scenario, choose) {
      this.cancelPromotion();
      const dialog = document.createElement("dialog");
      dialog.className = "la-plan-promotion";
      dialog.setAttribute("aria-label", "Choose planned promotion");
      const label = document.createElement("p");
      label.textContent = "Promote to";
      dialog.append(label);
      for (const [piece, name] of [
        ["q", "Queen"],
        ["r", "Rook"],
        ["b", "Bishop"],
        ["n", "Knight"]
      ]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = name;
        button.addEventListener("click", () => {
          if (this.promotionDialog !== dialog) return;
          this.cancelPromotion();
          choose(piece);
        });
        dialog.append(button);
      }
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => this.cancelPromotion());
      dialog.append(cancel);
      dialog.addEventListener("cancel", (event) => {
        event.preventDefault();
        this.cancelPromotion();
      });
      this.promotionScenario = scenario;
      this.promotionDialog = dialog;
      document.body.append(dialog);
      dialog.showModal();
    }
    cancelPromotion() {
      this.promotionDialog?.close();
      this.promotionDialog?.remove();
      this.promotionDialog = null;
      this.promotionScenario = null;
    }
    dispose() {
      log(
        "INFO",
        "UI",
        "Removing scenario UI, previews, listeners and toast timer",
        {
          panelConnected: this.panel.isConnected,
          overlayConnected: this.overlay.isConnected
        }
      );
      this.abort.abort();
      this.cancelPromotion();
      clearTimeout(this.toastTimer);
      this.tabs.dispose();
      this.panel.remove();
      this.overlay.remove();
      this.toast.remove();
    }
  };

  // modules/move-planner/src/main.ts
  log("INFO", "BOOT", "Move-planner module source loaded", {
    url: location.href,
    readyState: document.readyState
  });
  var root = window;
  if (root.__lichessMovePlannerModuleStarted) {
    reportError(
      "BOOT",
      "duplicate module initialization",
      new Error("Move planner source executed twice")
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
      manager: "Per-module script; shared lib/modules.js eligibility helpers, no global manager"
    });
    let enabled = false, waitForFirstMove = true, settingsReceived = false, ctrl, planner;
    let attached;
    let queued = false, observing = false, lastPath = location.pathname, attempts = 0;
    let mutationCount = 0, lastMutationReport = 0, lastStructure = "", localSerial = 0;
    let failure = null;
    const reasons = /* @__PURE__ */ new Set();
    let restoreHistory;
    const boot = performance.now();
    const observer = new MutationObserver(
      guard("LIFECYCLE", "mutation observer", (records) => {
        const relevant = records.filter(
          (record) => !(record.target instanceof Element && record.target.closest("#la-mp-diagnostics")) && !(record.addedNodes.length + record.removedNodes.length > 0 && [...record.addedNodes, ...record.removedNodes].every(
            (node2) => node2 instanceof Element && node2.id === "la-mp-diagnostics"
          ))
        );
        if (relevant.length) {
          mutationCount += relevant.length;
          queue("DOM mutation batch");
        }
      })
    );
    log("DEBUG", "LIFECYCLE", "MutationObserver created", {
      purpose: "Board discovery, replacements, controls remount, offline class"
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
        navigation: observing
      },
      scenarios: planner?.diagnosticState().scenarios ?? [],
      scheduler: planner?.diagnosticState().scheduler ?? { initialized: false },
      lastKnownFen: planner?.diagnosticState().lastKnownFen ?? null,
      lastKnownMove: planner?.diagnosticState().lastKnownMove ?? null,
      discovery: { attempts, elapsedMs: Math.round(performance.now() - boot) },
      failure
    }));
    function queue(reason) {
      reasons.add(reason);
      if (queued) return;
      queued = true;
      queueMicrotask(
        guard("LIFECYCLE", "queued refresh", () => {
          queued = false;
          const sources = [...reasons];
          reasons.clear();
          refresh(sources);
        })
      );
    }
    function stop(reason, preserve = false) {
      const old = attached;
      attached = void 0;
      if (old || planner)
        log("INFO", "LIFECYCLE", "Cleanup old module instance", {
          instanceId: old?.instanceId,
          bindingId: old?.bindingId,
          reason,
          preserveScenarios: preserve
        });
      planner?.suspend(reason);
      try {
        old?.dispose();
      } catch (error) {
        reportError("LIFECYCLE", "dispose board binding", error, {
          instanceId: old?.instanceId,
          reason
        });
      }
      if (old) diagnostics()?.deactivate(old.instanceId);
      patch({ instanceId: null, boardBinding: null });
      if (!preserve) {
        planner?.dispose();
        planner = void 0;
      }
    }
    function refresh(sources) {
      attempts++;
      try {
        if (lastPath !== location.pathname) {
          log("INFO", "ROUTE", "SPA route changed", {
            from: lastPath,
            to: location.pathname,
            sources
          });
          stop("route left");
          lastPath = location.pathname;
          failure = null;
        }
        const board = document.querySelector(SELECTORS.board), dom = inspectDOM(), caps = capabilities(ctrl), route = routeReport(ctrl);
        change(
          "dom-discovery",
          board ? "DEBUG" : "WARN",
          "BOARD",
          "Board and UI target discovery",
          { lookups: dom }
        );
        change(
          "capabilities",
          "INFO",
          "CHESSGROUND",
          "Private API capability report",
          caps
        );
        change(
          "route",
          route.supported ? "INFO" : "WARN",
          "ROUTE",
          "Route/playability evaluation",
          route
        );
        const structure = JSON.stringify([dom.board, dom.chatTabs, dom.panel]);
        if (mutationCount && (structure !== lastStructure || performance.now() - lastMutationReport > 5e3)) {
          log("DEBUG", "LIFECYCLE", "Aggregated DOM mutations", {
            count: mutationCount,
            structuralChange: structure !== lastStructure,
            boardReplaced: !!attached && attached.board !== board,
            nativePanelAvailable: dom.chatTabs.success,
            panelConnected: !!document.querySelector(".la-plans")?.isConnected,
            action: attached && attached.board !== board ? "rebind board" : "reevaluate discovery/mount"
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
            settingsFailed ? "Settings storage/resolution failed; automation disabled" : settingsReceived ? "Module setting disabled" : "Waiting for isolated-world settings"
          );
          return;
        }
        if (!route.supportedPath) {
          stop("unsupported route");
          lifecycle("UNSUPPORTED PAGE", route.reason);
          return;
        }
        if (!ctrl) {
          lifecycle(
            board ? "WAITING FOR CONTROLLER" : "WAITING FOR BOARD",
            "Round controller not captured; inspect BOOT/CHESSGROUND logs"
          );
          return;
        }
        if (attached && (!board || attached.board !== board || attached.cg !== ctrl.chessground)) {
          log("INFO", "BOARD", "Board replaced or removed", {
            bindingId: attached.bindingId,
            newBoardFound: !!board
          });
          stop("board replaced", true);
        }
        if (!board) {
          lifecycle(
            "WAITING FOR BOARD",
            "Expected cg-board selector has no match"
          );
          return;
        }
        if (!route.supported) {
          stop(route.reason);
          lifecycle("UNSUPPORTED PAGE", route.reason);
          return;
        }
        const snapshot = readRound(ctrl);
        if (!snapshot?.active) {
          stop("Live history could not be verified");
          lifecycle(
            "ERROR",
            "Live game history unavailable or inconsistent; inspect RECONCILE"
          );
          return;
        }
        if (!attached) attach(board);
        if (attached) {
          planner.update(snapshot);
          attached.ui.render(
            planner.scenarios,
            planner.workingId,
            planner.diagnosticState().scheduler
          );
          const ui = inspectUI();
          const usable = arrowHookInstalled(attached.cg) && ui.panel.connected && ui.tab.connected && (ui.intentionallyHidden || ui.panel.visible) && ui.cssLoaded;
          lifecycle(
            usable ? "READY" : "ERROR",
            usable ? "Board, input hook, planner tab and CSS verified" : ui.nativePanelFound ? "Binding incomplete: check planner tab/CSS and arrow hook" : "Native Chat/Notes panel unavailable; planner pane not mounted"
          );
        }
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        reportError("LIFECYCLE", "initialize/refresh", error, {
          attempt: attempts,
          sources
        });
        stop("initialization exception");
        lifecycle("ERROR", failure);
      }
    }
    function attach(board) {
      const wrap = board.closest(".cg-wrap"), round = ctrl, cg = ctrl.chessground;
      lifecycle("INITIALIZING", "Board binding requested");
      log("INFO", "BOOT", "Move-planner initialization entered", {
        attempt: attempts,
        elapsedMs: Math.round(performance.now() - boot)
      });
      if (!wrap || cg?.state?.dom?.elements?.board !== board || typeof round.redraw !== "function" || typeof cg.setShapes !== "function" || !Array.isArray(cg.state.drawable?.shapes)) {
        reportError(
          "CHESSGROUND",
          "attach private hooks",
          new Error("Required board identity/drawable/redraw API unavailable"),
          { capabilities: capabilities(ctrl) }
        );
        lifecycle(
          "ERROR",
          "Required Chessground hook unavailable; no unsafe fallback selected"
        );
        return;
      }
      const instanceId = diagnostics()?.next("MP-") ?? `MP-${++localSerial}`, bindingId = diagnostics()?.next("B") ?? `B${localSerial}`;
      diagnostics()?.activate(instanceId);
      patch({ instanceId, boardBinding: bindingId });
      planner ??= new PlannerSession(
        () => enabled && attached?.board.isConnected ? readRound(ctrl) : null,
        (move, snapshot) => sendRoundMove(ctrl, move, snapshot),
        (message) => attached?.ui.notify(message),
        () => {
          if (attached && planner)
            attached.ui.render(
              planner.scenarios,
              planner.workingId,
              planner.diagnosticState().scheduler
            );
        }
      );
      let ui, releaseArrows;
      planner.setWaitForFirstMove(waitForFirstMove);
      const original = round.redraw;
      const redraw = function(...args) {
        try {
          const result = original.apply(this, args);
          queue("round.redraw / confirmed-history observation");
          return result;
        } catch (error) {
          reportError("RECONCILE", "round.redraw callback", error, {
            instanceId,
            bindingId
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
          () => planner?.save()
        );
        const addArrow = (from, to, promotion, expected) => {
          log("DEBUG", "ARROW", "Arrow routed to working scenario", {
            from,
            to,
            scenarioId: `S${planner?.workingId}`,
            instanceId,
            bindingId
          });
          try {
            planner.addArrow(from, to, promotion, expected);
            ui.activate();
          } catch (error) {
            if (error instanceof PromotionRequired) {
              const scenario = planner.scenarios.find(
                (s) => s.id === planner.workingId
              );
              ui.choosePromotion(
                scenario,
                (piece) => addArrow(from, to, piece, scenario)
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
                scenarioId: planner?.workingId
              });
            log("WARN", "ARROW", "Arrow rejected", {
              from,
              to,
              reason: error instanceof Error ? error.message : String(error),
              instanceId,
              bindingId
            });
            ui.notify(
              error instanceof Error ? error.message : "Invalid planned move."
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
          }
        };
        log("INFO", "LIFECYCLE", "Planner initialized / board rebound", {
          instanceId,
          bindingId,
          gameId: round.data.game.id,
          historyObserver: "round.redraw + coalesced DOM observer",
          arrowInputInstalled: arrowHookInstalled(cg)
        });
      } catch (error) {
        releaseArrows?.();
        ui?.dispose();
        diagnostics()?.deactivate(instanceId);
        throw error;
      }
    }
    function configure(value, reason) {
      enabled = value;
      log("INFO", "BOOT", "Move-planner initialization requested", {
        enabled,
        reason,
        controllerCaptured: !!ctrl
      });
      if (value && !observing) {
        observer.observe(document, { childList: true, subtree: true });
        if (document.body)
          observer.observe(document.body, {
            attributes: true,
            attributeFilter: ["class"]
          });
        observing = true;
        for (const type of [
          "popstate",
          "hashchange",
          "mouseup",
          "online",
          "offline"
        ])
          window.addEventListener(type, onNavigation);
        const push = history.pushState, replace = history.replaceState;
        const wrap = (fn) => (...args) => {
          const old = location.href;
          const result = fn.apply(history, args);
          log("INFO", "ROUTE", "History navigation requested", {
            from: old,
            to: location.href
          });
          queue("history API");
          return result;
        };
        const newPush = wrap(push), newReplace = wrap(replace);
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
          controllerRequired: false
        });
      } else if (!value) {
        observer.disconnect();
        observing = false;
        restoreHistory?.();
        restoreHistory = void 0;
        for (const type of [
          "popstate",
          "hashchange",
          "mouseup",
          "online",
          "offline"
        ])
          window.removeEventListener(type, onNavigation);
        log(
          "INFO",
          "LIFECYCLE",
          "Planner observers/navigation listeners removed",
          { reason }
        );
      }
      refresh([reason]);
    }
    function onNavigation(event) {
      queue(event.type);
    }
    document.addEventListener(
      "lichess-auto:planner-setting",
      guard("SETTINGS", "MAIN enable callback", (event) => {
        const detail = event.detail;
        const settings = typeof detail === "string" ? JSON.parse(detail) : { enabled: detail };
        settingsReceived = true;
        waitForFirstMove = settings.waitForFirstMove !== false;
        log("INFO", "SETTINGS", "MAIN received resolved enable state", {
          enabled: settings.enabled,
          waitForFirstMove
        });
        configure(settings.enabled === true, "settings relay");
        planner?.setWaitForFirstMove(waitForFirstMove);
      })
    );
    window.addEventListener(
      "pagehide",
      guard("LIFECYCLE", "pagehide", () => configure(false, "pagehide"))
    );
    window.addEventListener(
      "pageshow",
      guard(
        "LIFECYCLE",
        "pageshow",
        () => document.dispatchEvent(new Event("lichess-auto:planner-ready"))
      )
    );
    log(
      "INFO",
      "LIFECYCLE",
      "Permanent handshake/page lifecycle listeners installed",
      { events: ["planner-setting", "pagehide", "pageshow"] }
    );
    try {
      captureRound((value) => {
        log("INFO", "CHESSGROUND", "Round controller received", {
          capabilities: capabilities(value)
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
})();
/*! Bundled license information:

chess.js/dist/esm/chess.js:
  (**
   * @license
   * Copyright (c) 2025, Jeff Hlywa (jhlywa@gmail.com)
   * All rights reserved.
   *
   * Redistribution and use in source and binary forms, with or without
   * modification, are permitted provided that the following conditions are met:
   *
   * 1. Redistributions of source code must retain the above copyright notice,
   *    this list of conditions and the following disclaimer.
   * 2. Redistributions in binary form must reproduce the above copyright notice,
   *    this list of conditions and the following disclaimer in the documentation
   *    and/or other materials provided with the distribution.
   *
   * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
   * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
   * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
   * ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
   * LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
   * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
   * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
   * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
   * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
   * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
   * POSSIBILITY OF SUCH DAMAGE.
   *)
*/
