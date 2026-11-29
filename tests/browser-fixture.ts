import { wireChat, chatMarkup } from "./chat-fixture";
import { Chess } from "chess.js";
import { Chessground } from "@lichess-org/chessground";

export function initModule() {
  wireChat(document.querySelector(".mchat")!);
  (window as any).fixtureInitCount =
    ((window as any).fixtureInitCount ?? 0) + 1;
  const promotionTest = new URLSearchParams(location.search).has("promotion");
  const chess = promotionTest
    ? new Chess("7k/8/P7/8/8/8/8/7K w - - 0 1")
    : new Chess();
  const steps = [{ ply: 0, fen: chess.fen(), san: "", uci: "" }];
  const cg = Chessground(document.querySelector<HTMLElement>(".cg-wrap")!, {
    fen: chess.fen(),
    orientation: "white",
    turnColor: "white",
    movable: { color: "white", free: false },
    drawable: { enabled: true },
  });
  const ctrl: any = {
    data: {
      game: {
        id: "abcdefgh",
        variant: { key: "standard" },
        status: { id: 20 },
      },
      player: { color: "white", id: "1234" },
      steps,
    },
    ply: 0,
    chessground: cg,
    loading: true,
    isPlaying: () => ctrl.data.game.status.id < 30,
    canMove: () => cg.state.turnColor === "white",
    redraw() {},
    pluginMove(from: string, to: string, role?: string) {
      const promotion = role === "knight" ? "n" : (role?.[0] ?? "");
      fixture.attempts.push({
        uci: from + to + promotion,
        time: performance.now(),
        wallTime: Date.now(),
      });
      // Deliberately no immediate history update: initiating a move is not an ACK.
      if (!role) {
        cg.move(from as any, to as any);
        cg.set({ turnColor: "black" });
      }
    },
  };
  const fixture = {
    ctrl,
    cg,
    replaceChat() {
      const container = document.createElement("div");
      container.innerHTML = chatMarkup;
      const chat = container.firstElementChild!;
      wireChat(chat);
      document.querySelector(".mchat")!.replaceWith(chat);
    },
    attempts: [] as { uci: string; time: number; wallTime: number }[],
    observe(san: string) {
      const move = chess.move(san);
      ctrl.ply++;
      steps.push({
        ply: ctrl.ply,
        fen: chess.fen().split(" ")[0],
        san,
        uci: move.lan,
      });
      cg.set({
        fen: chess.fen(),
        turnColor: chess.turn() === "w" ? "white" : "black",
      });
      ctrl.redraw();
    },
    ready() {
      ctrl.loading = false;
      ctrl.redraw();
      return performance.now();
    },
  };
  (window as any).fixture = fixture;
  return ctrl;
}
