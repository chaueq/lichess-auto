import { log, guard } from "./log";
import { PlannerPanel } from "./panel";
import { describeElement } from "./diagnostics";
import { remainingArrows, type Scenario, type Promotion } from "./model";

const svgNS = "http://www.w3.org/2000/svg";
export class PlannerUI {
  private panel = document.createElement("div");
  private overlay = document.createElementNS(svgNS, "svg");
  private toast = document.createElement("div");
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private tabs = new PlannerPanel(this.panel, () => {
    this.preview = null;
    this.draw();
  });
  private current = document.createElement("div");
  private saved = document.createElement("div");
  private savedTitle = document.createElement("h3");
  private conflict = document.createElement("p");
  private cards = new Map<
    number,
    {
      card: HTMLDetailsElement;
      label: HTMLElement;
      count: HTMLElement;
      status: HTMLElement;
      compact: HTMLElement;
      moves: HTMLElement;
      remove: HTMLButtonElement;
      signature: string;
      working: boolean;
    }
  >();
  private preview: number | null = null;
  private plans: Scenario[] = [];
  private working = 0;
  private middleDown = false;
  private promotionDialog: HTMLDialogElement | null = null;
  private promotionScenario: Scenario | null = null;
  private abort = new AbortController();
  private orientation: () => string;

  listenersActive() {
    return !this.abort.signal.aborted && this.wrap.isConnected;
  }
  constructor(
    private board: HTMLElement,
    private wrap: HTMLElement,
    orientation: () => string,
    private remove: (id: number) => void,
    private save: () => void,
  ) {
    log("INFO", "UI", "UI mount requested / elements created", {
      board: describeElement(board),
      root: describeElement(wrap),
      targetSelector: "main.round .mchat > .mchat__tabs",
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
    instructions.textContent =
      "Draw arrows to plan moves. Skip opponent moves = any reply. Middle-click or use New line to start another variation. Hover a saved line to preview it.";
    help.append(heading, instructions);
    const diagnostics = document.createElement("div");
    diagnostics.dataset.plannerDiagnostics = "";
    this.panel.append(
      this.conflict,
      this.current,
      this.savedTitle,
      this.saved,
      newLine,
      help,
      diagnostics,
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
      "contextmenu",
    ]) {
      // Ancestor capture runs before Chessground's board handlers.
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
        { capture: true, signal: this.abort.signal },
      );
    window.addEventListener(
      "blur",
      () => {
        this.middleDown = false;
      },
      { signal: this.abort.signal },
    );
    for (const type of [
      "pointerdown",
      "mousedown",
      "mouseup",
      "auxclick",
      "click",
      "contextmenu",
    ])
      this.panel.addEventListener(type, (e) => e.stopPropagation(), {
        signal: this.abort.signal,
      });
    this.panel.addEventListener(
      "mouseleave",
      () => {
        this.preview = null;
        this.draw();
      },
      { signal: this.abort.signal },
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
        "contextmenu",
      ],
      capture: true,
      nativePrevention: "board-wrapper only",
      previewEvents: ["mouseenter", "mouseleave", "focus", "blur", "click"],
    });
    this.mount();
  }
  private middle = (event: Event) => {
    const e = event as MouseEvent;
    if (e.button !== 1 && !(this.middleDown && e.type === "contextmenu"))
      return;
    log("DEBUG", "INPUT", `${e.type} intercepted`, {
      button: e.button,
      buttons: e.buttons,
      middleDown: this.middleDown,
      preventDefault: true,
      scope: "board wrapper",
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
  private startLine() {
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
  render(
    plans: Scenario[],
    working: number,
    state: {
      ready?: boolean;
      active?: boolean;
      ambiguity?: boolean;
      waitingForFirstMove?: boolean;
    } = {},
  ) {
    this.plans = plans;
    this.working = working;
    if (
      this.promotionScenario &&
      (this.promotionScenario.id !== working ||
        !plans.includes(this.promotionScenario))
    ) {
      this.cancelPromotion();
      this.notify("The line changed. Draw the promotion arrow again.");
    }
    if (!plans.some((p) => p.id === this.preview)) this.preview = null;
    const setText = (el: HTMLElement, text: string) => {
      if (el.textContent !== text) el.textContent = text;
    };
    const alternatives = plans.filter((p) => p.id !== working);
    if (this.savedTitle.hidden !== !alternatives.length)
      this.savedTitle.hidden = !alternatives.length;
    if (this.conflict.hidden !== !state.ambiguity)
      this.conflict.hidden = !state.ambiguity;
    setText(
      this.conflict,
      state.ambiguity
        ? "Automation paused — lines require different moves."
        : "",
    );
    for (const [id, item] of this.cards) {
      if (!plans.some((p) => p.id === id)) {
        item.card.remove();
        this.cards.delete(id);
      }
    }
    for (const p of plans) {
      const isWorking = p.id === working;
      const name = isWorking
        ? "Current line"
        : `Line ${alternatives.indexOf(p) + 1}`;
      let item = this.cards.get(p.id);
      if (!item) {
        const card = document.createElement("details");
        card.className = "la-line";
        card.dataset.id = String(p.id);
        const header = document.createElement("summary");
        const label = document.createElement("strong");
        const count = document.createElement("span");
        count.className = "la-line-count";
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "la-remove-line";
        remove.textContent = "×";
        remove.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.preview = null;
          this.remove(p.id);
        });
        header.append(label, count, remove);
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
          if (!card.contains(event.relatedTarget as Node | null)) {
            this.preview = null;
            this.draw();
          }
        });
        item = {
          card,
          label,
          count,
          status,
          compact,
          moves,
          remove,
          signature: "",
          working: !isWorking,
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
        `${count} ${count === 1 ? "move" : "moves"} remaining`,
      );
      const first = remaining[0];
      setText(
        item.status,
        !count
          ? "Editing"
          : !first || first.color !== p.player
            ? "Waiting for reply"
            : state.waitingForFirstMove
              ? "Waiting for first-move timer"
              : state.ambiguity || state.ready === false || !p.projection
                ? "Paused"
                : "Ready",
      );
      const rows = remaining.map((m) =>
        m.kind === "wildcard"
          ? "any reply"
          : `${m.uci.slice(0, 2)} → ${m.uci.slice(2, 4)}${m.uci[4] ? ` = ${{ q: "Queen", r: "Rook", b: "Bishop", n: "Knight" }[m.uci[4] as Promotion]}` : ""}${m.color !== p.player ? " (opponent)" : ""}`,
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
          }),
        );
        if (!count) {
          const empty = document.createElement("li");
          empty.className = "la-line-empty";
          empty.textContent =
            "No moves yet. Draw arrows on the board to plan future moves.";
          item.moves.append(empty);
        }
        setText(
          item.compact,
          rows.slice(0, 5).join(" · ") + (rows.length > 5 ? " · …" : ""),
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
  private draw() {
    const plan = this.plans.find(
      (p) => p.id === (this.preview ?? this.working),
    );
    const arrows = plan ? remainingArrows(plan) : [];
    const black = this.orientation() === "black";
    const coord = (square: string) => {
      const x = square.charCodeAt(0) - 97,
        y = Number(square[1]) - 1;
      return black ? [7.5 - x, y + 0.5] : [x + 0.5, 7.5 - y];
    };
    const signature = JSON.stringify([black, this.preview, arrows]);
    if (this.overlay.dataset.signature === signature) return;
    log("DEBUG", "UI", "Rendering module-only SVG arrows", {
      scenarioId: plan ? `S${plan.id}` : null,
      preview: this.preview !== null,
      arrows,
      orientation: black ? "black" : "white",
      nativeShapesModified: false,
    });
    this.overlay.dataset.signature = signature;
    this.overlay.replaceChildren();
    for (const arrow of arrows) {
      const [x, y] = coord(arrow.orig),
        [tx, ty] = coord(arrow.dest);
      const dx = tx - x,
        dy = ty - y,
        length = Math.hypot(dx, dy),
        ux = dx / length,
        uy = dy / length;
      const path = document.createElementNS(svgNS, "path");
      // Polygon arrowheads need no global SVG marker IDs and stay proportional.
      path.setAttribute(
        "d",
        `M ${x} ${y} L ${tx - ux * 0.24} ${ty - uy * 0.24} M ${tx - ux * 0.5 - uy * 0.23} ${ty - uy * 0.5 + ux * 0.23} L ${tx} ${ty} L ${tx - ux * 0.5 + uy * 0.23} ${ty - uy * 0.5 - ux * 0.23}`,
      );
      this.overlay.append(path);
    }
    this.overlay.classList.toggle("la-preview", this.preview !== null);
  }
  notify(message: string) {
    log("INFO", "UI", "Toast displayed", { message });
    this.toast.textContent = message;
    this.toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(
      guard("UI", "toast timeout", () => {
        this.toast.hidden = true;
      }),
      3000,
    );
  }
  choosePromotion(scenario: Scenario, choose: (piece: Promotion) => void) {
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
      ["n", "Knight"],
    ] as const) {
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
  private cancelPromotion() {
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
        overlayConnected: this.overlay.isConnected,
      },
    );
    this.abort.abort();
    this.cancelPromotion();
    clearTimeout(this.toastTimer);
    this.tabs.dispose();
    this.panel.remove();
    this.overlay.remove();
    this.toast.remove();
  }
}
