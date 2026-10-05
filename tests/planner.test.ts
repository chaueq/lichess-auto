import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess, DEFAULT_POSITION, type Square } from "chess.js";
import {
  appendArrow,
  createScenario,
  decompose,
  play,
  reconcile,
  remainingArrows,
  type Scenario,
  PromotionRequired,
} from "../modules/move-planner/src/model";
import {
  PlannerSession,
  type Clock,
  type Snapshot,
} from "../modules/move-planner/src/session";

function plan(
  arrows: string[],
  fen = DEFAULT_POSITION,
  player: "w" | "b" = "w",
) {
  return arrows.reduce(
    (s, a) => appendArrow(s, a.slice(0, 2) as Square, a.slice(2, 4) as Square),
    createScenario(1, fen, 0, player),
  );
}
function observe(s: Scenario, move: string) {
  const board = new Chess(s.actualFen);
  play(board, move);
  return reconcile(s, move, board.fen());
}
const explicit = (s: Scenario) =>
  s.plies.flatMap((p) => (p.kind === "move" ? [p.uci] : ["*"]));

test("own moves insert explicit wildcard plies and use future locations", () => {
  const s = plan(["g1f3", "f3g5", "g5f7"]);
  assert.deepEqual(explicit(s), ["g1f3", "*", "f3g5", "*", "g5f7"]);
  assert.equal(new Chess(s.projection!.fen).get("f7")?.type, "n");
  assert.equal(s.projection!.uncertain, true);
  assert.equal(s.actualFen, DEFAULT_POSITION);
});
test("reported knight destinations reject friendly blockers before path search", (t) => {
  const moves = t.mock.method(Chess.prototype, "moves");
  for (const fen of [
    "rn1qkbnr/p2bpppp/3p4/1B6/3PPP1P/2P5/P1PN2P1/R1BQK1NR w KQkq - 1 8",
    "rn1qkbnr/p2bpppp/3p4/1B6/3PPP1P/2P5/P1PN2P1/1RBQK1NR b Kkq - 2 8",
  ]) {
    const scenario = createScenario(1, fen, 0, "b");
    const before = structuredClone(scenario);
    moves.mock.resetCalls();
    assert.throws(
      () => appendArrow(scenario, "b8", "d7"),
      /same color occupies d7/,
    );
    // Only the wildcard's reply check is needed on the opponent's turn.
    assert.equal(moves.mock.callCount(), new Chess(fen).turn() === "w" ? 1 : 0);
    assert.deepEqual(scenario, before);
  }
});
test("direct and long knight arrows work for both colors and either turn", () => {
  for (const turn of ["w", "b"]) {
    const whiteFen = `7k/8/8/8/8/8/8/KN6 ${turn} - - 0 1`;
    const blackFen = `kn6/8/8/8/8/8/8/7K ${turn} - - 0 1`;
    for (const [fen, player, from, direct, target] of [
      [whiteFen, "w", "b1", "c3", "f3"],
      [blackFen, "b", "b8", "c6", "f6"],
    ] as const) {
      const s = createScenario(1, fen, 0, player);
      const immediate = appendArrow(s, from, direct);
      assert.deepEqual(explicit(immediate), [
        ...(turn === player ? [] : ["*"]),
        from + direct,
      ]);
      const long = appendArrow(s, from, target);
      assert.equal(long.plies.filter((p) => p.kind === "move").length, 2);
      assert.equal(new Chess(long.projection!.fen).get(target)?.type, "n");
      assert.deepEqual(long, appendArrow(s, from, target));
    }
  }
});
test("knight planning uses a destination vacated by an earlier planned move", () => {
  const fen =
    "rn1qkbnr/p2bpppp/3p4/1B6/3PPP1P/2P5/P1PN2P1/1RBQK1NR b Kkq - 2 8";
  const s = plan(["d7b5", "b8d7"], fen, "b");
  assert.deepEqual(explicit(s), ["d7b5", "*", "b8d7"]);
});
test("explicit opponent move replaces omission; matching reply survives", () => {
  let s: Scenario | null = plan(["e2e4", "e7e5", "g1f3"]);
  assert.deepEqual(explicit(s), ["e2e4", "e7e5", "g1f3"]);
  s = observe(s, "e2e4");
  s = observe(s!, "e7e5");
  assert.ok(s);
  assert.equal(s.cursor, 2);
  assert.deepEqual(remainingArrows(s), [{ orig: "g1", dest: "f3" }]);
});
test("different explicit opponent move prunes that scenario", () => {
  const s = observe(plan(["e2e4", "e7e5", "g1f3"]), "e2e4")!;
  assert.equal(observe(s, "c7c5"), null);
});
test("arbitrary legal wildcard reply rebases onto real FEN", () => {
  const s = observe(plan(["e2e4", "g1f3"]), "e2e4")!;
  const next = observe(s, "c7c5")!;
  assert.ok(next);
  assert.equal(new Chess(next.actualFen).get("c5")?.type, "p");
  assert.equal(new Chess(next.projection!.fen).get("c5")?.type, "p");
  assert.equal(next.projection!.uncertain, false);
});
test("wildcard capture of a piece required much later invalidates immediately", () => {
  const fen = "4k3/8/8/8/8/8/r6P/1N2K3 b - - 0 1";
  const s = plan(["h2h3", "b1c3"], fen);
  assert.equal(observe(s, "a2b2") !== null, true);
  assert.equal(observe(s, "a2b2")?.cursor, 1);
  const captureFen = "4k3/8/8/8/8/8/1r5P/1N2K3 b - - 0 1";
  assert.equal(observe(plan(["h2h3", "b1c3"], captureFen), "b2b1"), null);
});
test("a future blocker beyond a wildcard is retained until the reply resolves it", () => {
  const fen = "4k3/8/8/8/8/7r/6P1/R3K3 b Q - 0 1";
  const s = plan(["g2g3", "a1a4"], fen);
  const blocked = observe(s, "h3a3");
  assert.ok(blocked);
  assert.equal(blocked.projection, null); // unknown future reply can remove blocker
  const moved = observe(blocked, "g2g3")!;
  const cleared = observe(moved, "a3b3")!;
  assert.ok(cleared.projection);
  assert.equal(cleared.plies[cleared.cursor].kind, "move");
});
test("long pawn arrow has minimum three moves", () => {
  const s = plan(["e2e6"]);
  assert.deepEqual(explicit(s), ["e2e4", "*", "e4e5", "*", "e5e6"]);
  assert.equal(remainingArrows(s).length, 3);
});
test("long king arrow follows minimum geometric path deterministically", () => {
  const fen = "7k/8/8/8/8/8/8/K7 w - - 0 1";
  assert.deepEqual(decompose(fen, "a1", "d4", "w"), ["a1b2", "b2c3", "c3d4"]);
  assert.deepEqual(
    decompose(fen, "a1", "d3", "w"),
    decompose(fen, "a1", "d3", "w"),
  );
  assert.equal(decompose(fen, "a1", "d3", "w").length, 3);
});
test("illegal arrow is atomic; pinned pieces cannot move off the pin", () => {
  const s = plan(["e2e4"]);
  const before = structuredClone(s);
  assert.throws(() => appendArrow(s, "a1", "a4"));
  assert.deepEqual(s, before);
  const pinned = createScenario(1, "k3r3/8/8/8/8/8/4N3/4K3 w - - 0 1", 0, "w");
  assert.throws(() => appendArrow(pinned, "e2", "f4"));
});
test("castling updates rights and rook identity, and subsequent arrows find rook", () => {
  const s = plan(["e1g1", "f1f3"], "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  assert.deepEqual(explicit(s), ["e1g1", "*", "f1f3"]);
  const next = observe(s, "e1g1")!;
  assert.equal(next.actualIds.f1, "w:r:h1");
  assert.equal(next.actualFen.split(" ")[2], "kq");
});
test("long king arrows may reach a rook's square after castling vacates it", () => {
  assert.deepEqual(
    decompose("k7/8/8/8/8/8/8/4K2R w K - 0 1", "e1", "h1", "w"),
    ["e1g1", "g1h1"],
  );
});
test("en passant is based on real state and removes captured identity", () => {
  const fen = "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2";
  const s = plan(["e5d6", "d6d7"], fen);
  const next = observe(s, "e5d6")!;
  assert.equal(new Chess(next.actualFen).get("d5"), undefined);
  assert.equal(next.actualIds.d5, undefined);
  assert.equal(next.actualFen.split(" ")[3], "-");
});
test("promotion requests a choice atomically; actual wildcard underpromotion is preserved", () => {
  const s = createScenario(1, "7k/P7/8/8/8/8/8/7K w - - 0 1", 0, "w");
  const before = structuredClone(s);
  assert.throws(() => appendArrow(s, "a7", "a8"), PromotionRequired);
  assert.deepEqual(s, before);
  const next = observe(
    plan(["h1h2"], "7k/8/8/8/8/8/p7/7K b - - 0 1"),
    "a2a1n",
  )!;
  assert.ok(next);
  assert.equal(new Chess(next.actualFen).get("a1")?.type, "n");
});
test("live position mismatch or illegal observed move fails closed", () => {
  const s = plan(["e2e4"]);
  assert.equal(reconcile(s, "e2e4", DEFAULT_POSITION), null);
  assert.equal(reconcile(s, "e2e5", DEFAULT_POSITION), null);
});
test("all four promotion roles support both colors, captures and long pawn arrows", () => {
  for (const role of ["q", "r", "b", "n"] as const) {
    for (const [fen, player, from, to] of [
      ["7k/P7/8/8/8/8/8/7K w - - 0 1", "w", "a7", "a8"],
      ["r6k/1P6/8/8/8/8/8/7K w - - 0 1", "w", "b7", "a8"],
      ["7k/8/8/8/8/8/p7/7K b - - 0 1", "b", "a2", "a1"],
      ["7k/8/8/8/8/8/1p6/R6K b - - 0 1", "b", "b2", "a1"],
    ] as const) {
      const s = appendArrow(createScenario(1, fen, 0, player), from, to, role);
      assert.deepEqual(explicit(s), [from + to + role]);
      assert.equal(new Chess(s.projection!.fen).get(to)?.type, role);
      const statuses: string[] = [];
      assert.equal(
        reconcile(s, from + to + role, s.projection!.fen, (status) =>
          statuses.push(status),
        ),
        null,
      );
      assert.ok(statuses.includes("completed"));
      assert.equal(s.projection!.ids[to], `${player}:p:${from}`);
    }
    const long = appendArrow(
      createScenario(1, "7k/8/P7/8/8/8/8/7K w - - 0 1", 0, "w"),
      "a6",
      "a8",
      role,
    );
    assert.deepEqual(explicit(long), ["a6a7", "*", "a7a8" + role]);
    const black = appendArrow(
      createScenario(1, "7k/8/8/8/8/p7/8/7K b - - 0 1", 0, "b"),
      "a3",
      "a1",
      role,
    );
    assert.deepEqual(explicit(black), ["a3a2", "*", "a2a1" + role]);
  }
});
test("promoted pieces retain identity and can be used by later arrows", () => {
  const fen = "7k/P7/8/8/8/8/8/7K w - - 0 1";
  const promoted = appendArrow(createScenario(1, fen, 0, "w"), "a7", "a8", "n");
  const s = appendArrow(promoted, "a8", "c7");
  assert.deepEqual(explicit(s), ["a7a8n", "*", "a8c7"]);
  const confirmed = observe(observe(s, "a7a8n")!, "h8g8")!;
  assert.equal(new Chess(confirmed.projection!.fen).get("c7")?.type, "n");
  assert.equal(confirmed.projection!.ids.c7, "w:p:a7");
  assert.equal(observe(s, "a7a8q"), null);
  const opponent = appendArrow(createScenario(2, fen, 0, "b"), "a7", "a8", "r");
  assert.deepEqual(explicit(opponent), ["a7a8r"]);
});

class FakeClock implements Clock {
  now = 1_000_000;
  jobs = new Map<number, { fn: () => void; ms: number }>();
  serial = 0;
  delays: number[] = [];
  set(fn: () => void, ms: number) {
    const id = ++this.serial;
    this.jobs.set(id, { fn, ms });
    this.delays.push(ms);
    return id;
  }
  clear(id: unknown) {
    this.jobs.delete(id as number);
  }
  fire() {
    const jobs = [...this.jobs.values()];
    this.jobs.clear();
    for (const job of jobs) {
      this.now += job.ms;
      job.fn();
    }
  }
}
function harness(
  fen = DEFAULT_POSITION,
  player: "w" | "b" = "w",
  rng?: () => number,
) {
  const board = new Chess(fen),
    clock = new FakeClock(),
    sent: string[] = [],
    messages: string[] = [];
  let current: Snapshot = {
    gameId: "abcdefgh",
    player,
    initialFen: fen,
    initialPly: 0,
    moves: [],
    fen,
    ply: 0,
    active: true,
    live: true,
    ready: true,
  };
  const random = [0, 1 - Number.EPSILON, 0.5];
  let index = 0;
  const session = new PlannerSession(
    () => current,
    (move) => sent.push(move),
    (m) => messages.push(m),
    () => {},
    clock,
    rng ?? (() => random[index++ % 3]),
    () => clock.now,
  );
  session.update();
  const move = (value: string, update = true) => {
    play(board, value);
    current = {
      ...current,
      fen: board.fen(),
      ply: current.ply + 1,
      moves: [
        ...current.moves,
        { uci: value, fen: board.fen(), ply: current.ply + 1 },
      ],
    };
    if (update) session.update();
  };
  return {
    session,
    clock,
    sent,
    messages,
    move,
    get current() {
      return current;
    },
    set current(v: Snapshot) {
      current = v;
    },
  };
}
const add = (h: ReturnType<typeof harness>, value: string) =>
  h.session.addArrow(value.slice(0, 2) as Square, value.slice(2, 4) as Square);

test("first planned move waits until expiry minus one second with bounded jitter for either color", () => {
  for (const player of ["w", "b"] as const)
    for (const [random, delay] of [
      [0, 8900],
      [0.5, 9000],
      [1 - Number.EPSILON, 9100],
    ]) {
      const h = harness(DEFAULT_POSITION, player, () => random);
      if (player === "b") h.move("e2e4");
      h.current = { ...h.current, firstMoveDeadline: h.clock.now + 10000 };
      add(h, player === "w" ? "g1f3" : "g8f6");
      assert.equal(h.clock.delays.at(-1), delay);
      const pending = h.session.diagnosticState().scheduler.pending;
      assert.equal(pending?.dueAt, h.clock.now + delay);
      for (let i = 0; i < 20; i++) h.session.update();
      assert.equal(h.clock.delays.length, 1);
      assert.deepEqual(h.sent, []);
      h.clock.fire();
      assert.deepEqual(h.sent, [player === "w" ? "g1f3" : "g8f6"]);
      h.session.update();
      assert.equal(h.clock.jobs.size, 0);
    }
});

test("first-move timing keeps its target across gestures and updates corrected deadlines", () => {
  const h = harness();
  h.current = { ...h.current, firstMoveDeadline: h.clock.now + 10000 };
  add(h, "e2e4");
  const due = h.session.diagnosticState().scheduler.pending!.dueAt;
  h.current.ready = false;
  h.session.update();
  h.clock.now += 3000;
  h.current.ready = true;
  h.session.update();
  assert.equal(h.session.diagnosticState().scheduler.pending!.dueAt, due);
  h.current.firstMoveDeadline! += 5000;
  // Correction discovered only by the firing timer must still prevent its send.
  h.clock.fire();
  assert.deepEqual(h.sent, []);
  assert.equal(h.clock.jobs.size, 1);
  assert.equal(
    h.session.diagnosticState().scheduler.pending!.dueAt,
    h.current.firstMoveDeadline! - 900,
  );
  h.clock.fire();
  assert.deepEqual(h.sent, ["e2e4"]);
});

test("late first-move planning sends immediately inside the margin, but never after expiry", () => {
  const h = harness();
  h.current.firstMoveDeadline = h.clock.now + 500;
  add(h, "e2e4");
  assert.equal(h.clock.delays.at(-1), 0);
  h.clock.fire();
  assert.deepEqual(h.sent, ["e2e4"]);
  const late = harness();
  late.current.firstMoveDeadline = late.clock.now + 10000;
  add(late, "e2e4");
  late.clock.now += 10000; // Simulate a throttled/suspended background tab.
  late.clock.fire();
  assert.deepEqual(late.sent, []);
  late.session.update();
  assert.equal(late.clock.jobs.size, 0);
});

test("first-move setting changes reschedule pending moves and later moves retain normal delays", () => {
  const h = harness();
  h.current.firstMoveDeadline = h.clock.now + 10000;
  add(h, "e2e4");
  h.session.setWaitForFirstMove(false);
  assert.equal(h.clock.jobs.size, 1);
  assert.equal(h.clock.delays.at(-1), 600);
  h.session.setWaitForFirstMove(true);
  assert.equal(h.clock.delays.at(-1), 9000);
  h.clock.fire();
  h.move("e2e4");
  h.move("e7e5");
  add(h, "g1f3");
  assert.equal(h.clock.delays.at(-1), 400);
  h.clock.fire();
  assert.deepEqual(h.sent, ["e2e4", "g1f3"]);
  for (const deadline of [undefined, null, NaN, Infinity]) {
    const fallback = harness();
    fallback.current.firstMoveDeadline = deadline;
    add(fallback, "e2e4");
    assert.equal(fallback.clock.delays.at(-1), 400);
  }
});

test("pending first moves are cancelled by manual moves, removal, conflict, navigation and disposal", () => {
  for (const action of [
    "manual",
    "remove",
    "conflict",
    "navigate",
    "dispose",
    "inactive",
    "offline",
  ] as const) {
    const h = harness();
    h.current.firstMoveDeadline = h.clock.now + 10000;
    add(h, "e2e4");
    const stale = [...h.clock.jobs.values()][0].fn;
    if (action === "manual") h.move("d2d4");
    if (action === "remove") h.session.remove(h.session.workingId);
    if (action === "conflict") {
      h.session.save();
      add(h, "d2d4");
    }
    if (action === "navigate") {
      h.current = { ...h.current, gameId: "other123" };
      h.session.update();
    }
    if (action === "dispose") h.session.dispose();
    if (action === "inactive") {
      h.current.active = false;
      h.session.update();
    }
    if (action === "offline") {
      h.current.ready = false;
      h.session.update();
    }
    assert.equal(h.clock.jobs.size, 0, action);
    stale();
    assert.deepEqual(h.sent, [], action);
  }
});

test("promotion is scheduled only after choice, confirmed by full UCI and rejects stale choices", () => {
  const h = harness("7k/P7/8/8/8/8/8/7K w - - 0 1");
  const original = h.session.scenarios[0];
  assert.throws(() => h.session.addArrow("a7", "a8"), PromotionRequired);
  assert.equal(h.clock.jobs.size, 0);
  h.session.addArrow("a7", "a8", "n", original);
  h.clock.fire();
  assert.deepEqual(h.sent, ["a7a8n"]);
  h.session.update();
  h.clock.fire();
  assert.deepEqual(h.sent, ["a7a8n"]);
  h.move("a7a8n");
  assert.throws(
    () => h.session.addArrow("a7", "a8", "q", original),
    /line changed/,
  );
});
test("alternative promotion roles disagree even when their squares match", () => {
  const h = harness("7k/P7/8/8/8/8/8/7K w - - 0 1");
  h.session.addArrow("a7", "a8", "q");
  h.session.save();
  h.session.addArrow("a7", "a8", "n");
  assert.equal(h.clock.jobs.size, 0);
  h.clock.fire();
  assert.deepEqual(h.sent, []);
});

test("saved plans independent; working reset and deletion only remove selected plan", () => {
  const h = harness();
  add(h, "e2e4");
  h.session.save();
  add(h, "d2d4");
  assert.deepEqual(h.session.scenarios.map(explicit), [["e2e4"], ["d2d4"]]);
  h.session.remove(1);
  assert.deepEqual(h.session.scenarios.map(explicit), [["d2d4"]]);
  h.session.remove(h.session.workingId);
  assert.deepEqual(h.session.scenarios.map(explicit), [[]]);
});
test("several scenarios survive same reply; explicit branches prune independently", () => {
  const h = harness();
  for (const reply of ["e7e5", "c7c5"]) {
    add(h, "e2e4");
    add(h, reply);
    add(h, "g1f3");
    h.session.save();
  }
  add(h, "e2e4");
  add(h, "g1f3");
  h.move("e2e4");
  assert.equal(h.session.scenarios.filter((s) => s.plies.length).length, 3);
  h.move("c7c5");
  assert.equal(h.session.scenarios.filter((s) => s.plies.length).length, 2);
});
test("same next move executes once, repeated events never duplicate send or advance", () => {
  const h = harness();
  add(h, "e2e4");
  h.session.save();
  add(h, "e2e4");
  for (let i = 0; i < 10; i++) h.session.update();
  assert.equal(h.clock.jobs.size, 1);
  h.clock.fire();
  assert.deepEqual(h.sent, ["e2e4"]);
  for (let i = 0; i < 10; i++) h.session.update();
  h.clock.fire();
  assert.deepEqual(h.sent, ["e2e4"]);
  assert.equal(h.session.scenarios[0].cursor, 0);
});
test("conflicting scenarios retain alternatives and send nothing until resolved", () => {
  const h = harness();
  add(h, "e2e4");
  h.session.save();
  add(h, "d2d4");
  h.clock.fire();
  assert.deepEqual(h.sent, []);
  assert.equal(h.clock.jobs.size, 0);
  h.session.update();
  assert.equal(h.messages.length, 1);
  assert.equal(h.session.scenarios.length, 2);
  h.session.remove(h.session.workingId);
  h.clock.fire();
  assert.deepEqual(h.sent, ["e2e4"]);
});
test("fresh independent 400–600ms delay starts at eligibility on every ply", () => {
  const h = harness();
  add(h, "e2e4");
  add(h, "g1f3");
  assert.equal(h.clock.delays[0], 400);
  h.clock.fire();
  h.move("e2e4");
  assert.equal(h.clock.jobs.size, 0);
  h.move("e7e5");
  assert.equal(h.clock.delays.at(-1), 600);
  h.clock.fire();
  assert.deepEqual(h.sent, ["e2e4", "g1f3"]);
});
test("manual expected move during delay advances normally, stale timer cancelled", () => {
  const h = harness();
  add(h, "e2e4");
  add(h, "g1f3");
  h.move("e2e4", false);
  h.clock.fire();
  assert.deepEqual(h.sent, []);
  assert.equal(h.session.scenarios[0].cursor, 1);
});
test("manual different move invalidates the plan during delayed revalidation", () => {
  const h = harness();
  add(h, "e2e4");
  h.move("d2d4", false);
  h.clock.fire();
  assert.deepEqual(h.sent, []);
  assert.equal(h.session.scenarios[0].plies.length, 0);
});
test("unconfirmed live-board change cancels delayed execution", () => {
  const h = harness();
  add(h, "e2e4");
  h.current = { ...h.current, ready: false };
  h.clock.fire();
  assert.deepEqual(h.sent, []);
});
test("game termination, navigation and disable cancel timers and clear scenarios", () => {
  for (const kind of ["end", "navigation", "disable"]) {
    const h = harness();
    add(h, "e2e4");
    if (kind === "end") {
      h.current = { ...h.current, active: false };
      h.session.update();
    } else if (kind === "navigation") {
      h.current = { ...h.current, gameId: "othergame" };
      h.session.update();
    } else h.session.dispose();
    h.clock.fire();
    assert.deepEqual(h.sent, []);
    assert.ok(h.session.scenarios.every((s) => !s.plies.length));
  }
});
test("takeback resets scenarios; no reusing a plan at the earlier position", () => {
  const h = harness();
  const start = h.current;
  add(h, "e2e4");
  add(h, "g1f3");
  h.move("e2e4");
  h.current = start;
  h.session.update();
  assert.ok(h.session.scenarios.every((s) => !s.plies.length));
});
test("preview returns remaining submoves without mutating the scenario", () => {
  const s = observe(plan(["e2e6"]), "e2e4")!;
  const before = structuredClone(s);
  assert.deepEqual(remainingArrows(s), [
    { orig: "e4", dest: "e5" },
    { orig: "e5", dest: "e6" },
  ]);
  assert.deepEqual(s, before);
});

test("black plans start with an unknown white reply and become eligible on black turn", () => {
  const h = harness(DEFAULT_POSITION, "b");
  add(h, "e7e5");
  add(h, "g8f6");
  assert.deepEqual(explicit(h.session.scenarios[0]), [
    "*",
    "e7e5",
    "*",
    "g8f6",
  ]);
  assert.equal(h.clock.jobs.size, 0);
  h.move("e2e4");
  h.clock.fire();
  assert.deepEqual(h.sent, ["e7e5"]);
});
test("historic board cannot accept arrows; temporary remount suspends timer but retains plan", () => {
  const h = harness();
  add(h, "e2e4");
  h.session.suspend();
  assert.equal(h.clock.jobs.size, 0);
  assert.equal(h.session.scenarios[0].plies.length, 1);
  h.current = { ...h.current, live: false, ready: false };
  assert.throws(() => add(h, "g1f3"), /live board/);
  h.clock.fire();
  assert.deepEqual(h.sent, []);
  h.current = { ...h.current, live: true, ready: true };
  h.session.update();
  h.clock.fire();
  assert.deepEqual(h.sent, ["e2e4"]);
});
