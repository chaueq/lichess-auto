import { log, change } from "./log";
import { Chess, type Color, type Square, type Move } from "chess.js";

export type PlannedMove = {
  kind: "move";
  uci: string;
  color: Color;
  pieceId: string;
  group: number;
};
export type Ply = PlannedMove | { kind: "wildcard"; color: Color };
export type Ids = Record<string, string>;
export interface Scenario {
  id: number;
  originFen: string;
  originPly: number;
  player: Color;
  plies: Ply[];
  cursor: number;
  actualFen: string;
  actualIds: Ids;
  projection: { fen: string; ids: Ids; uncertain: boolean } | null;
  nextGroup: number;
}
export class PlanningError extends Error {}
export type Promotion = "q" | "r" | "b" | "n";
export class PromotionRequired extends PlanningError {
  constructor() {
    super("Choose a piece for the planned promotion.");
  }
}
export const opposite = (color: Color): Color => (color === "w" ? "b" : "w");
export const uci = (m: Move) => m.from + m.to + (m.promotion ?? "");
export function play(chess: Chess, value: string): Move {
  return chess.move({
    from: value.slice(0, 2),
    to: value.slice(2, 4),
    promotion: value[4],
  });
}
export function createScenario(
  id: number,
  fen: string,
  ply: number,
  player: Color,
): Scenario {
  const chess = new Chess(fen);
  const ids: Ids = {};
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
    nextGroup: 0,
  };
}
export function movedIds(ids: Ids, move: Move): Ids {
  const next = { ...ids };
  next[move.to] = next[move.from];
  delete next[move.from];
  if (move.isEnPassant()) delete next[move.to[0] + move.from[1]];
  if (move.isKingsideCastle() || move.isQueensideCastle()) {
    const rank = move.from[1];
    const from = (move.isKingsideCastle() ? "h" : "a") + rank;
    const to = (move.isKingsideCastle() ? "f" : "d") + rank;
    next[to] = next[from];
    delete next[from];
  }
  return next;
}

// This is an optimistic UI projection, NEVER a game transition or execution state.
// A wildcard has no FEN successor until a real legal opponent move is observed.
// The projection holds piece locations fixed, drops unknown EP rights, and marks
// all subsequent positions uncertain. Actual moves always use unmodified real FEN.
function projectUnknownReply(fen: string): string {
  const fields = fen.split(" ");
  fields[1] = fields[1] === "w" ? "b" : "w";
  fields[3] = "-";
  return fields.join(" ");
}

const xy = (sq: string) => [sq.charCodeAt(0) - 97, Number(sq[1]) - 1];
function deviation(from: string, to: string, square: string): number {
  const [x, y] = xy(from),
    [tx, ty] = xy(to),
    [sx, sy] = xy(square);
  return Math.abs((tx - x) * (sy - y) - (ty - y) * (sx - x));
}

/** Breadth-first search: shortest legal piece path, then least line deviation,
 * then lexical UCI order. Full position keys preserve captures/castling rights.
 * Search exhaustion rejects atomically; it never returns a non-minimal path. */
export function decompose(
  fen: string,
  from: Square,
  to: Square,
  player: Color,
  promotionChoice?: Promotion,
): string[] {
  if (from === to) throw new PlanningError("Draw an arrow to another square.");
  const first = new Chess(fen);
  const piece = first.get(from);
  if (!piece || piece.color !== first.turn())
    throw new PlanningError("No planned piece on that square.");
  const destination = first.get(to);
  // Unknown replies do not relocate friendly blockers in the projection. A
  // search moving only this piece can never reach one, except when a king
  // castles its rook off the target square along the way.
  const rank = piece.color === "w" ? "1" : "8";
  const canVacateRook =
    piece.type === "k" &&
    destination?.type === "r" &&
    ((to === `h${rank}` && first.getCastlingRights(piece.color).k) ||
      (to === `a${rank}` && first.getCastlingRights(piece.color).q));
  if (destination?.color === piece.color && !canVacateRook)
    throw new PlanningError(
      `Another piece of the same color occupies ${to} in this plan. Move it first.`,
    );
  if (destination?.type === "k")
    throw new PlanningError("A planned move cannot capture a king.");
  type Node = { fen: string; square: Square; path: string[]; score: number };
  let layer: Node[] = [{ fen, square: from, path: [], score: 0 }];
  const visited = new Set<string>();
  let expanded = 0;
  for (let depth = 0; depth < 12 && layer.length; depth++) {
    const next: Node[] = [],
      found: Node[] = [];
    for (const node of layer) {
      if (++expanded > 4096)
        throw new PlanningError("Arrow is too complex; use shorter arrows.");
      const board = new Chess(node.fen);
      for (const move of board.moves({ square: node.square, verbose: true })) {
        if (move.captured === "k") continue;
        if (move.promotion) {
          // Promotion ends this arrow. Later arrows can move the new piece.
          // Queen is only a search placeholder until the user chooses a role.
          if (move.to !== to || move.promotion !== (promotionChoice ?? "q"))
            continue;
        }
        const path = [...node.path, uci(move)];
        const candidate = {
          fen: move.after,
          square: move.to,
          path,
          score: node.score + deviation(from, to, move.to),
        };
        if (move.to === to) found.push(candidate);
        else if (piece.color === player) {
          // No invented own-color replies between repeated opponent moves.
          const replies = new Chess(move.after);
          if (replies.moves().length)
            next.push({ ...candidate, fen: projectUnknownReply(move.after) });
        }
      }
    }
    const order = (a: Node, b: Node) =>
      a.score - b.score || a.path.join(",").localeCompare(b.path.join(","));
    if (found.length) {
      const chosen = found.sort(order)[0];
      if (!promotionChoice && chosen.path.at(-1)!.length === 5)
        throw new PromotionRequired();
      log("DEBUG", "ARROW", "Legal minimum-move decomposition found", {
        from,
        to,
        interpretation:
          chosen.path.length === 1 ? "direct" : "long-arrow decomposition",
        generatedMoves: chosen.path,
        expandedStates: expanded,
        depth: depth + 1,
        geometricScore: chosen.score,
      });
      return chosen.path;
    }
    layer = next.sort(order).filter((node) => {
      const key = node.fen.split(" ").slice(0, 4).join(" ") + ":" + node.square;
      if (visited.has(key)) return false;
      visited.add(key);
      return true;
    });
  }
  throw new PlanningError(
    piece.color !== player
      ? "Add your intervening move before another opponent step."
      : "Invalid planned move.",
  );
}

export function appendArrow(
  scenario: Scenario,
  from: Square,
  to: Square,
  promotionChoice?: Promotion,
): Scenario {
  if (!scenario.projection)
    throw new PlanningError(
      "Wait for the opponent reply before extending this plan.",
    );
  const result = structuredClone(scenario);
  let { fen, ids, uncertain } = result.projection!;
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
      group: result.nextGroup,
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
    addedPlies: result.plies.slice(scenario.plies.length),
  });
  return result;
}

/** Validate the deterministic prefix; beyond a wildcard, failed projections are
 * unknown, not proof of impossibility. Required captured piece identities ARE
 * proof, even when their planned move is many plies away. */
type ReconcileTrace = (status: string, reason: string, data?: unknown) => void;
function rebase(s: Scenario, trace: ReconcileTrace): Scenario | null {
  const remaining = s.plies.slice(s.cursor);
  const alive = new Set(Object.values(s.actualIds));
  const missing = remaining.filter(
    (p) => p.kind === "move" && !alive.has(p.pieceId),
  );
  if (missing.length) {
    trace("invalidated", "planned piece captured", { missing });
    return null;
  }
  let board = new Chess(s.actualFen),
    ids = { ...s.actualIds },
    uncertain = false;
  for (const p of remaining) {
    if (p.kind === "wildcard") {
      if (board.turn() !== p.color || !board.moves().length) {
        if (!uncertain) {
          trace(
            "invalidated",
            "wildcard side mismatch or no legal opponent reply",
          );
          return null;
        }
        trace(
          "retained",
          "future wildcard remains uncertain; projection suspended",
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
          uncertain
            ? "future move temporarily illegal beyond unresolved wildcard"
            : "planned move now illegal or required source piece changed",
          { uci: p.uci, fen: board.fen(), error },
        );
        return uncertain ? { ...s, projection: null } : null;
      }
    }
  }
  trace("retained", "rebased onto observed real position", {
    actualFen: s.actualFen,
    projectionFen: board.fen(),
    uncertain,
  });
  return { ...s, projection: { fen: board.fen(), ids, uncertain } };
}

export function reconcile(
  s: Scenario,
  value: string,
  actualFen: string,
  trace: ReconcileTrace = () => {},
): Scenario | null {
  const board = new Chess(s.actualFen);
  let move: Move;
  try {
    move = play(board, value);
  } catch (error) {
    trace("invalidated", "observed move illegal from stored actual position", {
      value,
      actualFen: s.actualFen,
      error,
    });
    return null;
  }
  if (positionKey(board.fen()) !== positionKey(actualFen)) {
    trace("invalidated", "planning state divergence", {
      expected: board.fen(),
      observed: actualFen,
    });
    return null;
  }
  const expected = s.plies[s.cursor];
  if (
    !expected ||
    expected.color !== move.color ||
    (expected.kind === "move" && expected.uci !== uci(move))
  ) {
    trace("invalidated", "expected explicit move or color differed", {
      expected,
      observed: value,
    });
    return null;
  }
  trace(
    "advanced",
    expected.kind === "wildcard"
      ? "wildcard resolved with real opponent move"
      : "expected explicit move matched",
    { cursorBefore: s.cursor, cursorAfter: s.cursor + 1, observed: value },
  );
  const next = {
    ...s,
    cursor: s.cursor + 1,
    actualFen: board.fen(),
    actualIds: movedIds(s.actualIds, move),
  };
  if (next.cursor === next.plies.length) {
    trace("completed", "all planned plies observed");
    return null;
  }
  return rebase(next, trace);
}
export const positionKey = (fen: string) =>
  new Chess(fen).fen().split(" ").slice(0, 4).join(" ");
export function nextMove(s: Scenario): string | null {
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
      { scenarioId: `S${s.id}`, uci: p.uci, fen: s.actualFen, error },
    );
    return null;
  }
}
export function remainingArrows(s: Scenario): { orig: string; dest: string }[] {
  return s.plies
    .slice(s.cursor)
    .flatMap((p) =>
      p.kind === "move"
        ? [{ orig: p.uci.slice(0, 2), dest: p.uci.slice(2, 4) }]
        : [],
    );
}
