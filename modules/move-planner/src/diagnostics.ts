import type { Scenario } from "./model";

export type Level = "DEBUG" | "INFO" | "WARN" | "ERROR";
export type Lifecycle =
  | "BOOTING"
  | "DISABLED"
  | "UNSUPPORTED PAGE"
  | "WAITING FOR BOARD"
  | "WAITING FOR CONTROLLER"
  | "INITIALIZING"
  | "READY"
  | "ERROR";
export interface BuildInfo {
  version: string;
  buildId: string;
  builtAt: string;
  mode: string;
  diagnostics: boolean;
}
declare const __MP_BUILD__: BuildInfo;
export const BUILD: BuildInfo =
  typeof __MP_BUILD__ === "undefined"
    ? {
        version: "source-test",
        buildId: "source-test",
        builtAt: "unbundled",
        mode: "test",
        diagnostics: true,
      }
    : __MP_BUILD__;
export interface DiagnosticEvent {
  sequence: number;
  timestamp: string;
  elapsedMs: number;
  level: Level;
  category: string;
  message: string;
  data: any;
  world: string;
}

// Dumps may be shared. Do not include the private four-character Lichess player
// URL suffix, query parameters, storage contents, credentials, or DOM trees.
export function redact(value: string): string {
  return value
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/g, "$1[query-redacted]")
    .replace(
      /\/([a-zA-Z0-9]{8})[a-zA-Z0-9]{4}(?=[/\s?#:"'\[]|$)/g,
      "/$1[private-suffix-redacted]",
    );
}
export function describeElement(element: unknown): unknown {
  try {
    const el = element as Element;
    if (!el || el.nodeType !== 1) return null;
    const data: Record<string, string> = {};
    for (const attr of [...el.attributes])
      if (
        /^data-(?:state|ply|orientation|color|board|game-id)$/.test(attr.name)
      )
        data[attr.name] = redact(attr.value);
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id,
      classes: el.getAttribute("class") ?? "",
      connected: el.isConnected,
      data,
    };
  } catch {
    return { unavailable: true };
  }
}
export function serializable(value: unknown, maxDepth = 7): any {
  const seen = new WeakSet<object>();
  let nodes = 0;
  const visit = (v: any, depth: number): any => {
    try {
      if (++nodes > 2500) return "[node budget]";
      if (v === undefined) return "[undefined]";
      if (v === null || typeof v === "boolean") return v;
      if (typeof v === "string") return redact(v).slice(0, 6000);
      if (typeof v === "number") return Number.isFinite(v) ? v : String(v);
      if (typeof v === "bigint" || typeof v === "symbol") return String(v);
      if (typeof v === "function") return "[function]";
      if (
        v instanceof Error ||
        (typeof v.message === "string" && typeof v.stack === "string")
      )
        return {
          name: v.name,
          message: redact(v.message),
          stack: redact(v.stack ?? "").slice(0, 10000),
        };
      if (v.nodeType === 1) return describeElement(v);
      if (depth >= maxDepth) return "[depth limit]";
      if (seen.has(v)) return "[circular]";
      seen.add(v);
      if (Array.isArray(v))
        return v.slice(0, 200).map((item) => visit(item, depth + 1));
      const result: Record<string, unknown> = {};
      for (const key of Object.keys(v).slice(0, 80)) {
        if (
          /^(?:token|authorization|cookie|password|playerToken)$/i.test(key)
        ) {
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
export function summarizeScenario(s: Scenario, gameId?: string) {
  const next = s.plies[s.cursor];
  return {
    id: `S${s.id}`,
    originGameId: gameId ?? null,
    originPly: s.originPly,
    originFen: s.originFen,
    cursor: s.cursor,
    totalPlies: s.plies.length,
    status: !s.plies.length
      ? "empty"
      : !next
        ? "completed"
        : next.color !== s.player
          ? "waiting-for-opponent"
          : "waiting-for-player",
    nextExpected: next?.kind === "wildcard" ? "*" : (next?.uci ?? null),
    currentFen: s.actualFen,
    projectionFen: s.projection?.fen ?? null,
    uncertain: s.projection?.uncertain ?? true,
    remaining: s.plies.slice(s.cursor).map((p) =>
      p.kind === "wildcard"
        ? { kind: p.kind, color: p.color }
        : {
            kind: p.kind,
            uci: p.uci,
            color: p.color,
            pieceId: p.pieceId,
            group: p.group,
          },
    ),
  };
}
export function checklist(state: any) {
  const check = (name: string, ok: unknown, reason: string) => ({
    name,
    result: ok ? "PASS" : "FAIL",
    reason: ok ? "Verified" : reason,
  });
  return [
    check(
      "diagnostics source loaded",
      state.diagnosticsLoaded,
      "Diagnostic entry did not run",
    ),
    check(
      "planner source loaded",
      state.plannerSourceLoaded,
      "MAIN planner bundle has not executed; check content-script registration/errors",
    ),
    check(
      "settings loaded",
      state.settings?.loaded && !state.settings?.error,
      state.settings?.error?.message ??
        "No successful isolated-world settings result received",
    ),
    check(
      "module enabled",
      state.enabled === true,
      "Setting disabled, unavailable, or not relayed",
    ),
    check(
      "supported live game route",
      state.route?.supported,
      state.route?.reason ?? "No route result",
    ),
    check(
      "board found",
      state.board?.board?.matches > 0,
      "No .round__app .main-board cg-board",
    ),
    check(
      "Chessground found",
      state.capabilities?.instanceReference,
      "No round.chessground reference captured",
    ),
    check(
      "arrow input hook installed",
      state.listeners?.arrowInput === true,
      "Drawable callback missing, replaced, or not installed",
    ),
    check(
      "planner tab target found",
      state.board?.chatTabs?.matches > 0,
      "Native Chat/Notes tab strip unavailable",
    ),
    check(
      "planner tab and pane mounted",
      state.ui?.panel?.connected &&
        state.ui?.tab?.connected &&
        (state.ui?.intentionallyHidden || state.ui?.panel?.visible),
      "Planner tab/pane disconnected, or selected pane not visible",
    ),
    check(
      "planner CSS loaded",
      state.ui?.cssLoaded,
      "Expected --la-planner-css marker absent",
    ),
    check(
      "move observer installed",
      state.listeners?.moveObserver === true,
      "Round redraw wrapper or DOM observer not attached",
    ),
    check(
      "scheduler initialized",
      state.scheduler?.initialized,
      "No active PlannerSession",
    ),
    check(
      "single active instance",
      state.activeInstances?.length === 1,
      `Active instances: ${state.activeInstances?.join(", ") || "none"}`,
    ),
  ];
}

/** Bounded, immutable-at-capture events. Logger failures never interrupt play. */
export class Diagnostics {
  private events: DiagnosticEvent[] = [];
  private errors: DiagnosticEvent[] = [];
  private sequence = 0;
  private boot = Date.now();
  private dedup = new Map<
    string,
    { value: string; last: number; suppressed: number }
  >();
  private counters = new Map<string, number>();
  private active = new Set<string>();
  private provider: (() => Record<string, unknown>) | undefined;
  private state: Record<string, any> = {
    diagnosticsLoaded: true,
    lifecycleState: "BOOTING",
    enabled: null,
  };
  private verbose = false;
  onEvent: ((event: DiagnosticEvent) => void) | undefined;
  onState: (() => void) | undefined;
  constructor(
    readonly world = "MAIN",
    readonly build: BuildInfo = BUILD,
    readonly limit = 1200,
    private sink: (event: DiagnosticEvent) => void = (event) => {
      const method =
        event.level === "ERROR"
          ? "error"
          : event.level === "WARN"
            ? "warn"
            : event.level === "DEBUG"
              ? "debug"
              : "info";
      console[method](
        `[MovePlanner][${event.category}][${event.level}] ${event.message}`,
        { world: event.world, ...event.data },
      );
    },
  ) {}
  log(level: Level, category: string, message: string, data: unknown = {}) {
    try {
      const clean = serializable(data);
      const event = {
        sequence: ++this.sequence,
        timestamp: new Date().toISOString(),
        elapsedMs: Date.now() - this.boot,
        level,
        category,
        message: redact(message),
        data: serializable({
          instanceId: this.state.instanceId ?? null,
          boardBinding: this.state.boardBinding ?? null,
          ...(clean && typeof clean === "object" ? clean : { value: clean }),
        }),
        world: this.world,
      };
      const encoded = JSON.stringify(event.data);
      if (encoded.length > 48000)
        event.data = { truncated: true, summary: encoded.slice(0, 47000) };
      this.events.push(event);
      if (this.events.length > this.limit) this.events.shift();
      if (level === "ERROR") {
        this.errors.push(event);
        if (this.errors.length > 100) this.errors.shift();
      }
      // Expected lifecycle/input warnings belong in the diagnostic history,
      // not Chrome's extension Errors page. Actual failures remain visible.
      if (this.verbose || level === "ERROR") {
        try {
          this.sink(event);
        } catch {
          /* console may be unavailable */
        }
      }
      try {
        this.onEvent?.(event);
      } catch {
        /* transport must not break logging */
      }
    } catch {
      /* Diagnostics must remain non-fatal, including revoked proxies. */
    }
  }
  change(
    key: string,
    level: Level,
    category: string,
    message: string,
    data: unknown,
    repeatMs = Infinity,
  ) {
    try {
      const value = JSON.stringify(serializable(data)),
        last = this.dedup.get(key),
        now = Date.now();
      if (last?.value === value && now - last.last < repeatMs) {
        last.suppressed++;
        return;
      }
      this.log(level, category, message, {
        ...serializable(data),
        suppressedRepeats: last?.suppressed ?? 0,
      });
      if (this.dedup.size >= 256 && !this.dedup.has(key))
        this.dedup.delete(this.dedup.keys().next().value!);
      this.dedup.set(key, { value, last: now, suppressed: 0 });
    } catch {
      this.log("WARN", "ERROR", "Diagnostic deduplication unavailable");
    }
  }
  error(
    subsystem: string,
    operation: string,
    error: unknown,
    data: unknown = {},
  ) {
    this.log("ERROR", "ERROR", `${subsystem}: ${operation}`, {
      subsystem,
      operation,
      error: serializable(error),
      context: serializable(data),
      snapshot: this.status(),
    });
  }
  patch(values: Record<string, unknown>) {
    Object.assign(this.state, serializable(values));
    try {
      this.onState?.();
    } catch {
      /* badge is optional */
    }
  }
  setLifecycle(state: Lifecycle, reason: string) {
    this.change("lifecycle", "INFO", "LIFECYCLE", `state: ${state}`, {
      state,
      reason,
    });
    this.patch({ lifecycleState: state, lifecycleReason: reason });
  }
  bind(provider: () => Record<string, unknown>) {
    this.provider = provider;
  }
  next(prefix: string) {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return `${prefix}${n}`;
  }
  activate(id: string) {
    if ((this.active.size && !this.active.has(id)) || this.active.has(id)) {
      this.log("ERROR", "LIFECYCLE", "Duplicate module instance detected", {
        requested: id,
        activeInstances: [...this.active],
      });
      this.setLifecycle("ERROR", "Duplicate module instances");
    }
    this.active.add(id);
  }
  deactivate(id: string) {
    this.active.delete(id);
  }
  status(): any {
    let live: Record<string, unknown> = {};
    try {
      live = this.provider?.() ?? {};
    } catch (error) {
      live = { snapshotError: serializable(error) };
      this.change(
        "snapshot-error",
        "ERROR",
        "ERROR",
        "Diagnostic snapshot provider failed",
        { error },
      );
    }
    // Live capability reads may override historical registration state.
    return serializable({
      ...this.state,
      ...live,
      activeInstances: [...this.active],
      world: this.world,
      build: this.build,
    });
  }
  dump(): any {
    const state = this.status();
    return {
      schemaVersion: 1,
      extensionVersion: this.build.version,
      buildIdentifier: this.build.buildId,
      build: this.build,
      timestamp: new Date().toISOString(),
      ...state,
      buffer: {
        capacity: this.limit,
        retained: this.events.length,
        totalEvents: this.sequence,
      },
      // Events are already bounded and sanitized. Do not truncate this array to
      // the generic per-field array limit or lose all but the first 200 events.
      events: JSON.parse(JSON.stringify(this.events)),
      errors: JSON.parse(JSON.stringify(this.errors)),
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
  setVerbose(enabled: boolean) {
    this.verbose = enabled;
    this.onState?.();
    this.log("INFO", "BOOT", "Console diagnostics verbosity changed", {
      enabled,
      bufferAlwaysRecordsDebug: true,
    });
  }
}
