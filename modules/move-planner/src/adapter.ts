import { log, change, reportError } from "./log";
import { routeReport } from "./inspection";
import { Chess, DEFAULT_POSITION } from "chess.js";
import { play, uci } from "./model";
import type { Snapshot, ObservedMove } from "./session";

// Only this adapter touches private Lichess internals. Runtime shape checks and
// position comparisons are intentional: upstream changes must stop automation.
export type Round = any;
const histories = new WeakMap<
  object,
  {
    key: string;
    initialFen: string;
    initialPly: number;
    fen: string;
    moves: ObservedMove[];
  }
>();
const invalidReported = new WeakMap<object, string>();
const arrowHooks = new WeakMap<object, (...args: any[]) => void>();
export function arrowHookInstalled(cg: Round) {
  return (
    !!cg &&
    arrowHooks.has(cg) &&
    cg.state?.drawable?.onChange === arrowHooks.get(cg)
  );
}
function reject(reason: string, details: unknown = {}) {
  change("adapter-rejection", "WARN", "RECONCILE", "Live state rejected", {
    reason,
    details,
  });
  return null;
}
export type Shape = { orig: string; dest?: string; brush?: string };
export function readRound(
  ctrl: Round,
  path = location.pathname,
): Snapshot | null {
  try {
    const snapshot = readRoundChecked(ctrl, path);
    if (snapshot && ctrl && typeof ctrl === "object")
      invalidReported.delete(ctrl);
    return snapshot;
  } catch (error) {
    const fingerprint =
      error instanceof Error
        ? `${error.name}: ${error.message}`
        : String(error);
    const objectController = ctrl && typeof ctrl === "object";
    if (!objectController || invalidReported.get(ctrl) !== fingerprint) {
      if (objectController) invalidReported.set(ctrl, fingerprint);
      reportError("RECONCILE", "verify confirmed game history", error, {
        gameId: ctrl?.data?.game?.id,
        route: location.pathname,
        historyLength: ctrl?.data?.steps?.length,
      });
    }
    return null;
  }
}
function readRoundChecked(ctrl: Round, path: string): Snapshot | null {
  const data = ctrl?.data,
    cg = ctrl?.chessground;
  if (
    !data ||
    !cg ||
    typeof ctrl.pluginMove !== "function" ||
    typeof ctrl.isPlaying !== "function" ||
    typeof ctrl.canMove !== "function" ||
    typeof cg.getFen !== "function"
  )
    return reject("Required round/Chessground API missing", {
      data: !!data,
      chessground: !!cg,
      pluginMove: typeof ctrl?.pluginMove,
      isPlaying: typeof ctrl?.isPlaying,
      canMove: typeof ctrl?.canMove,
      getFen: typeof cg?.getFen,
    });
  const route = routeReport(ctrl, path);
  if (
    !route.supported &&
    ![
      "Round controller reports game not playable",
      "Game status is finished or unavailable",
      "Round controller is redirecting",
    ].includes(route.reason!)
  )
    return reject(route.reason!, route);
  const steps = data.steps;
  if (!Array.isArray(steps) || !steps.length || steps.length > 2000)
    throw new Error("Missing or oversized confirmed history");
  // Cache only a fully verified history. Clock/redraw/annotation mutations still
  // re-read eligibility and the live Chessground position on every snapshot.
  const key = JSON.stringify(
    steps.map((step) => [step.ply, step.fen, step.san, step.uci]),
  );
  let history = histories.get(ctrl);
  if (!history || history.key !== key) {
    const first = steps[0];
    let initialFen = first.fen;
    if (typeof initialFen !== "string" || !Number.isInteger(first.ply))
      return reject("First history step lacks valid FEN/ply", {
        firstFen: initialFen,
        firstPly: first.ply,
      });
    if (!initialFen.includes(" ")) {
      if (first.ply !== 0 || initialFen !== DEFAULT_POSITION.split(" ")[0])
        return reject(
          "Cannot reconstruct full initial FEN from nonstandard placement",
          { initialFen, initialPly: first.ply },
        );
      initialFen = DEFAULT_POSITION;
    }
    const board = new Chess(initialFen);
    const fenPly =
      (board.moveNumber() - 1) * 2 + (board.turn() === "b" ? 1 : 0);
    if (fenPly !== first.ply)
      return reject("Initial FEN ply disagrees with history", {
        fenPly,
        historyPly: first.ply,
      });
    const moves: ObservedMove[] = [];
    for (let i = 1; i < steps.length; i++) {
      const step = steps[i];
      if (step.ply !== first.ply + i || typeof step.fen !== "string")
        throw new Error("Non-contiguous confirmed history");
      // SAN handles Lichess's king-to-rook castling UCI encoding as well.
      const move = step.san ? board.move(step.san) : play(board, step.uci);
      const observed = step.fen.split(" ");
      if (board.fen().split(" ")[0] !== observed[0])
        throw new Error("Confirmed move and position disagree");
      if (observed.length >= 4) {
        const expected = new Chess(step.fen)
          .fen()
          .split(" ")
          .slice(0, 4)
          .join(" ");
        if (board.fen().split(" ").slice(0, 4).join(" ") !== expected)
          throw new Error("Confirmed FEN state disagrees with move history");
      }
      moves.push({
        uci: uci(move),
        san: step.san ?? null,
        fen: board.fen(),
        ply: step.ply,
      });
    }
    history = {
      key,
      initialFen,
      initialPly: first.ply,
      fen: board.fen(),
      moves,
    };
    histories.set(ctrl, history);
    log("DEBUG", "RECONCILE", "Confirmed history verified", {
      source: "round.data.steps",
      initialFen,
      initialPly: first.ply,
      pliesVerified: moves.length,
      lastMove: moves.at(-1) ?? null,
    });
  }
  const { initialFen, initialPly, fen, moves } = history;
  const ply = steps.at(-1).ply;
  const active =
    !!ctrl.isPlaying() && data.game.status?.id < 30 && !ctrl.redirecting;
  const piecesMatch = cg.getFen() === fen.split(" ")[0];
  const live = ctrl.ply === ply && piecesMatch && !ctrl.toSubmit;
  const ready =
    active &&
    live &&
    !!ctrl.canMove() &&
    piecesMatch &&
    !ctrl.toSubmit &&
    !ctrl.loading &&
    window.navigator.onLine !== false &&
    !document.body.classList.contains("offline") &&
    !cg.state?.premovable?.current &&
    !cg.state?.draggable?.current &&
    !cg.state?.drawable?.current &&
    !ctrl.promotion?.current &&
    !ctrl.promotion?.promoting;
  // Use the same absolute deadline as Lichess's native expiration view.
  // Expiration belongs to the side to move, not to the board orientation.
  const expiration = data.expiration;
  const firstMoveDeadline =
    initialPly === 0 &&
    initialFen === DEFAULT_POSITION &&
    ply === (data.player.color === "white" ? 0 : 1) &&
    data.clock?.running === false &&
    !ctrl.clock?.times?.activeColor &&
    Number.isFinite(expiration?.movedAt) &&
    expiration.movedAt > 0 &&
    Number.isFinite(expiration?.millisToMove) &&
    expiration.millisToMove > 0 &&
    expiration.millisToMove <= 2147483647 &&
    Number.isSafeInteger(expiration.movedAt + expiration.millisToMove)
      ? expiration.movedAt + expiration.millisToMove
      : null;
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
        (ctrl.promotion?.current || ctrl.promotion?.promoting) &&
          "promotion chooser",
      ].filter(Boolean),
    },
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
    firstMoveDeadline,
  };
}
export function sendRoundMove(ctrl: Round, value: string, expected: Snapshot) {
  log("DEBUG", "EXEC", "Execution adapter rereading real position", {
    uci: value,
    expectedGameId: expected.gameId,
    expectedPly: expected.ply,
    expectedFen: expected.fen,
  });
  const current = readRound(ctrl);
  if (
    !current?.ready ||
    current.gameId !== expected.gameId ||
    current.ply !== expected.ply ||
    current.fen !== expected.fen
  )
    throw new Error("Live position changed");
  const move = play(new Chess(current.fen), value);
  if (move.color !== current.player) throw new Error("Move is not eligible");
  // Same integration as Lichess keyboard/voice; respects move confirmation.
  log("INFO", "EXEC", "Calling round.pluginMove", {
    uci: value,
    ply: current.ply,
    fen: current.fen,
    confirmationPreferenceRespected: true,
  });
  const promotionRoles = { q: "queen", r: "rook", b: "bishop", n: "knight" };
  if (move.promotion)
    ctrl.pluginMove(
      move.from,
      move.to,
      promotionRoles[move.promotion as keyof typeof promotionRoles],
    );
  else ctrl.pluginMove(move.from, move.to);
  log("INFO", "EXEC", "Move adapter returned; awaiting observed history", {
    uci: value,
    confirmed: false,
  });
}

/** Capture only native, gesture-associated drawable.onChange calls. Rendering
 * uses a separate SVG, so programmatic previews never feed back into this hook. */
export function captureArrows(
  cg: Round,
  onArrow: (orig: string, dest: string) => void,
): () => void {
  const drawable = cg.state.drawable;
  const board = cg.state.dom.elements.board;
  const old = drawable.onChange;
  const snap = drawable.defaultSnapToValidMove;
  let before: Shape[] = drawable.shapes.slice();
  let writing = false;
  const handler = (shapes: Shape[]) => {
    if (writing) {
      log("DEBUG", "ARROW", "Programmatic shape callback ignored", {
        ownership: "module render",
      });
      return;
    }
    const current = drawable.current;
    log("DEBUG", "ARROW", "Chessground drawable.onChange", {
      shapeCount: shapes.length,
      current: current
        ? { orig: current.orig, dest: current.dest, mouseSq: current.mouseSq }
        : null,
      ownership:
        current?.dest && current?.mouseSq
          ? "planner gesture"
          : "native annotation / programmatic shapes",
    });
    if (current?.dest && current?.mouseSq) {
      // Restore the exact native layer, including a mark with identical
      // endpoints that Chessground may have toggled/recolored during the draw.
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
          preservedShapes: before.length,
        },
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
    boardConnected: board.isConnected,
  });
  drawable.defaultSnapToValidMove = false; // long/non-geometric arrows need exact target squares
  const remember = () => {
    before = drawable.shapes.slice();
  };
  board.addEventListener("mousedown", remember, true);
  log("DEBUG", "INPUT", "Pre-gesture snapshot listener installed", {
    event: "mousedown",
    target: "bound cg-board",
    capture: true,
  });
  return () => {
    log("INFO", "CHESSGROUND", "Arrow input hook cleanup", {
      stillOwned: drawable.onChange === handler,
      boardConnected: board.isConnected,
    });
    arrowHooks.delete(cg);
    if (drawable.onChange === handler) drawable.onChange = old;
    if (drawable.defaultSnapToValidMove === false)
      drawable.defaultSnapToValidMove = snap;
    board.removeEventListener("mousedown", remember, true);
  };
}
