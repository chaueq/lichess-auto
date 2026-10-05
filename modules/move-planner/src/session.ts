import { diagnostics, log, change, reportError } from "./log";
import { summarizeScenario } from "./diagnostics";
import { Chess, type Color, type Square } from "chess.js";
import {
  appendArrow,
  createScenario,
  nextMove,
  positionKey,
  reconcile,
  type Scenario,
  PlanningError,
  PromotionRequired,
  type Promotion,
} from "./model";

export interface ObservedMove {
  uci: string;
  san?: string | null;
  fen: string;
  ply: number;
}
export interface Snapshot {
  gameId: string;
  player: Color;
  initialFen: string;
  initialPly: number;
  moves: ObservedMove[];
  fen: string;
  ply: number;
  active: boolean;
  live: boolean;
  ready: boolean;
  firstMoveDeadline?: number | null;
}
export interface Clock {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
}
const clock: Clock = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export class PlannerSession {
  scenarios: Scenario[] = [];
  workingId = 0;
  private serial = 0;
  private latest: Snapshot | null = null;
  private pending: {
    key: string;
    timer: unknown;
    id: string;
    scheduledAt: number;
    delay: number;
    move: string;
    firstMoveDeadline: number | null;
  } | null = null;
  private waitForFirstMove = true;
  private firstMoveTiming: { key: string; dueAt: number } | null = null;
  private sessionId = diagnostics()?.next("P") ?? "P-test";
  private attemptedAt: number | null = null;
  private attemptedMove: string | null = null;
  private attempted: string | null = null;
  private ambiguity: string | null = null;
  private disposed = false;
  constructor(
    private read: () => Snapshot | null,
    private execute: (move: string, snapshot: Snapshot) => void,
    private notify: (message: string) => void,
    private changed: () => void,
    private time: Clock = clock,
    private random: () => number = Math.random,
    private now: () => number = Date.now,
  ) {
    log("INFO", "EXEC", "Scheduler initialized", {
      sessionId: this.sessionId,
      oneTimer: true,
      delayRange: [400, 600],
      advanceSource: "observed history only",
    });
  }
  setWaitForFirstMove(enabled: boolean) {
    if (this.waitForFirstMove === enabled) return;
    this.waitForFirstMove = enabled;
    this.firstMoveTiming = null;
    this.cancel("first-move timing setting changed");
    this.update();
  }
  diagnosticState() {
    return {
      scenarios: this.scenarios.map((s) =>
        summarizeScenario(s, this.latest?.gameId),
      ),
      lastKnownFen: this.latest?.fen ?? null,
      lastKnownMove: this.latest?.moves.at(-1) ?? null,
      scheduler: {
        initialized: !this.disposed,
        sessionId: this.sessionId,
        workingScenarioId: `S${this.workingId}`,
        waitForFirstMove: this.waitForFirstMove,
        waitingForFirstMove: this.pending?.firstMoveDeadline != null,
        pending: this.pending
          ? {
              executionId: this.pending.id,
              move: this.pending.move,
              delayMs: this.pending.delay,
              scheduledAt: this.pending.scheduledAt,
              firstMoveDeadline: this.pending.firstMoveDeadline,
              dueAt: this.pending.scheduledAt + this.pending.delay,
              elapsedMs: Date.now() - this.pending.scheduledAt,
            }
          : null,
        waitingForConfirmation: this.attempted !== null,
        attemptedMove: this.attemptedMove,
        waitingForConfirmationMs: this.attemptedAt
          ? Date.now() - this.attemptedAt
          : null,
        ambiguity: this.ambiguity !== null,
        active: this.latest?.active ?? false,
        ready: this.latest?.ready ?? false,
      },
    };
  }
  private fresh(s: Snapshot) {
    const plan = createScenario(++this.serial, s.fen, s.ply, s.player);
    this.workingId = plan.id;
    this.scenarios.push(plan);
    log("INFO", "SCENARIO", "Scenario created and selected as working", {
      sessionId: this.sessionId,
      ...summarizeScenario(plan, s.gameId),
    });
  }
  private cancel(reason = "eligibility changed") {
    if (this.pending) {
      log("INFO", "EXEC", "Execution timer cancelled", {
        executionId: this.pending.id,
        move: this.pending.move,
        reason,
        elapsedMs: Date.now() - this.pending.scheduledAt,
        sessionId: this.sessionId,
      });
      this.time.clear(this.pending.timer);
    }
    this.pending = null;
  }
  private reset(s: Snapshot | null) {
    log("INFO", "SCENARIO", "Game-scoped scenarios reset", {
      sessionId: this.sessionId,
      oldGameId: this.latest?.gameId,
      newGameId: s?.gameId,
      oldPly: this.latest?.ply,
      newPly: s?.ply,
      discarded: this.scenarios.map((p) => `S${p.id}`),
      active: s?.active,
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
  update(snapshot: Snapshot | null = this.read()) {
    if (this.disposed) return;
    if (!snapshot?.active) {
      this.reset(snapshot);
      return;
    }
    const old = this.latest;
    if (
      !old ||
      old.gameId !== snapshot.gameId ||
      old.player !== snapshot.player ||
      !old.active
    )
      this.reset(snapshot);
    else {
      const prefix = snapshot.moves.slice(0, old.moves.length);
      const historyChanged =
        snapshot.initialFen !== old.initialFen ||
        snapshot.initialPly !== old.initialPly ||
        prefix.length !== old.moves.length ||
        prefix.some(
          (m, i) => m.uci !== old.moves[i].uci || m.fen !== old.moves[i].fen,
        );
      if (
        historyChanged ||
        snapshot.ply < old.ply ||
        (snapshot.ply === old.ply && snapshot.fen !== old.fen)
      )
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
              observed: snapshot.moves
                .filter((m) => m.ply > old.ply)
                .map((m) => m.uci),
              elapsedMs: this.attemptedAt
                ? Date.now() - this.attemptedAt
                : null,
            },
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
            scenariosBefore: this.scenarios.length,
          });
          this.scenarios = this.scenarios.flatMap((s) => {
            if (!s.plies.length) return [];
            const next = reconcile(
              s,
              move.uci,
              move.fen,
              (status, reason, details) =>
                log(
                  status === "invalidated" ? "WARN" : "INFO",
                  "RECONCILE",
                  `S${s.id}: ${status}`,
                  {
                    sessionId: this.sessionId,
                    gameId: snapshot.gameId,
                    scenarioId: `S${s.id}`,
                    status,
                    reason,
                    details,
                  },
                ),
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
  addArrow(
    from: Square,
    to: Square,
    promotion?: Promotion,
    expected?: Scenario,
  ) {
    this.update();
    if (!this.latest?.active)
      throw new Error("Move planning is unavailable here.");
    if (!this.latest.live)
      throw new Error("Return to the live board to plan moves.");
    const index = this.scenarios.findIndex((s) => s.id === this.workingId);
    const current = this.scenarios[index];
    if (expected && current !== expected)
      throw new PlanningError(
        "The line changed. Draw the promotion arrow again.",
      );
    const piece = current.projection
      ? new Chess(current.projection.fen).get(from)
      : null;
    log("DEBUG", "ARROW", "Processing arrow in current planning state", {
      sessionId: this.sessionId,
      scenarioId: `S${current.id}`,
      from,
      to,
      fenBefore: current.projection?.fen ?? null,
      piece,
      color: piece?.color,
      side:
        piece?.color === current.player
          ? "player move"
          : "explicit opponent move",
      uncertain: current.projection?.uncertain,
    });
    try {
      this.scenarios[index] = appendArrow(current, from, to, promotion);
      const added = this.scenarios[index].plies.slice(current.plies.length);
      log("INFO", "ARROW", "Arrow accepted", {
        scenarioId: `S${current.id}`,
        from,
        to,
        generatedMoves: added
          .filter((p) => p.kind === "move")
          .map((p) => p.uci),
        fenAfter: this.scenarios[index].projection?.fen,
        accepted: true,
      });
      for (const p of added)
        if (p.kind === "wildcard")
          log("INFO", "SCENARIO", "Opponent wildcard created", {
            scenarioId: `S${current.id}`,
            color: p.color,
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
        accepted: false,
      });
      if (!(error instanceof PlanningError))
        reportError("SCENARIO", "append arrow", error, {
          scenarioId: `S${current.id}`,
          from,
          to,
        });
      throw error;
    }
    this.changed();
    this.schedule();
  }
  save() {
    log("INFO", "SCENARIO", "Middle-click finalization / save requested", {
      scenarioId: `S${this.workingId}`,
      sessionId: this.sessionId,
    });
    this.update();
    if (!this.latest?.active) return;
    this.scenarios = this.scenarios.filter(
      (s) => s.id !== this.workingId || s.plies.length > s.cursor,
    );
    log("INFO", "SCENARIO", "Working scenario finalized", {
      scenarioId: `S${this.workingId}`,
      retained: this.scenarios.some((s) => s.id === this.workingId),
    });
    this.fresh(this.latest);
    this.changed();
    this.schedule();
  }
  remove(id: number) {
    log("INFO", "SCENARIO", "Scenario removed by user", {
      scenarioId: `S${id}`,
      wasWorking: id === this.workingId,
      sessionId: this.sessionId,
    });
    this.scenarios = this.scenarios.filter((s) => s.id !== id);
    if (id === this.workingId && this.latest?.active) this.fresh(this.latest);
    this.changed();
    this.schedule();
  }
  private candidate(): string | null {
    const s = this.latest;
    if (!s?.active || !s.ready || new Chess(s.fen).turn() !== s.player)
      return null;
    const moves = new Set(
      this.scenarios
        .filter((p) => positionKey(p.actualFen) === positionKey(s.fen))
        .map(nextMove)
        .filter((m): m is string => !!m),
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
            move: nextMove(p),
          })),
        });
        this.notify(
          "Automation paused: lines require different moves. Remove a line or play manually.",
        );
      }
      return null;
    }
    this.ambiguity = null;
    return moves.values().next().value ?? null;
  }
  private schedule() {
    const move = this.candidate(),
      snapshot = this.latest;
    const position = snapshot
      ? `${snapshot.gameId}:${snapshot.ply}:${snapshot.fen}`
      : "";
    const deadline =
      this.waitForFirstMove &&
      snapshot &&
      snapshot.ply === (snapshot.player === "w" ? 0 : 1) &&
      Number.isFinite(snapshot.firstMoveDeadline)
        ? snapshot.firstMoveDeadline!
        : null;
    const key = position + ":" + move + ":" + deadline;
    if (!move || !snapshot || this.attempted === position) {
      change("ineligible", "DEBUG", "EXEC", "No execution scheduled", {
        move,
        active: snapshot?.active,
        ready: snapshot?.ready,
        alreadyAttempted: this.attempted === position,
        ambiguity: !!this.ambiguity,
      });
      this.cancel(
        this.attempted === position
          ? "already attempted; waiting for observed confirmation"
          : "no eligible unambiguous move",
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
        { executionId: this.pending.id, move },
      );
      return;
    }
    this.cancel("eligible move changed");
    let delay: number;
    if (deadline !== null) {
      const timingKey = position + ":" + deadline;
      // Repeated redraws, gestures and line changes must not reroll the target.
      if (this.firstMoveTiming?.key !== timingKey)
        this.firstMoveTiming = {
          key: timingKey,
          dueAt: deadline - 1000 + Math.floor(this.random() * 201) - 100,
        };
      // An arrow entered in the final safety window should be sent immediately.
      delay = Math.max(0, this.firstMoveTiming.dueAt - this.now());
    } else delay = 400 + Math.floor(this.random() * 201);
    const token = {
      key,
      timer: undefined as unknown,
      id: diagnostics()?.next("E") ?? "E-test",
      scheduledAt: this.now(),
      delay,
      move,
      firstMoveDeadline: deadline,
    };
    log("INFO", "EXEC", "Eligible move deduplicated; timer scheduled", {
      executionId: token.id,
      move,
      delayMs: delay,
      firstMoveDeadline: deadline,
      gameId: snapshot.gameId,
      ply: snapshot.ply,
      scenarios: this.scenarios
        .filter((s) => nextMove(s) === move)
        .map((s) => `S${s.id}`),
    });
    this.pending = token;
    token.timer = this.time.set(() => {
      if (this.pending !== token || this.disposed) return;
      try {
        log("DEBUG", "EXEC", "Timer fired; pre-execution revalidation", {
          executionId: token.id,
          move,
          elapsedMs: Date.now() - token.scheduledAt,
        });
        this.update(this.read());
        if (this.pending !== token || this.candidate() !== move) {
          log("INFO", "EXEC", "Stale execution token rejected", {
            executionId: token.id,
            move,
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
          gameId: this.latest!.gameId,
          ply: this.latest!.ply,
          fen: this.latest!.fen,
        });
        this.execute(move, this.latest!);
        log(
          "INFO",
          "EXEC",
          "Awaiting observed confirmation; no automatic retry",
          { executionId: token.id, move, scenarioAdvanced: false },
        );
      } catch (error) {
        this.cancel("scheduler callback failed");
        reportError("EXEC", "timer revalidation/execution", error, {
          executionId: token.id,
          move,
          sessionId: this.sessionId,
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
      sessionId: this.sessionId,
    });
    this.scenarios = [];
    this.latest = null;
    this.changed();
  }
}
