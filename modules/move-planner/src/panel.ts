import { change, log } from "./log";

export const CHAT_SELECTOR = "main.round .mchat, .round__app .mchat";

/** Augments the native tab strip. Lichess retains ownership of its tabs/content. */
export class PlannerPanel {
  readonly tab = document.createElement("button");
  private host: HTMLElement | null = null;
  private tabs: HTMLElement | null = null;
  private abort: AbortController | null = null;
  private selected = false;
  private mounted = false;
  constructor(
    readonly pane: HTMLElement,
    private onHide: () => void,
  ) {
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
  mount() {
    const host = document.querySelector<HTMLElement>(CHAT_SELECTOR);
    const tabs =
      host?.querySelector<HTMLElement>(":scope > .mchat__tabs") ?? null;
    const found = !!(
      tabs?.querySelector(".mchat__tab:not(.la-planner-tab)") &&
      host?.querySelector(":scope > .mchat__content:not(.la-plans)")
    );
    change(
      "native-panel",
      found ? "DEBUG" : "WARN",
      "UI",
      "Native Chat/Notes panel lookup",
      { found, selector: CHAT_SELECTOR },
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
      tabs!.addEventListener(
        "click",
        (event) => {
          const target = event.target as Element;
          if (target.closest("input,label")) return;
          const tab = target.closest(".mchat__tab");
          if (tab === this.tab) this.activate();
          else if (tab) this.select(false);
        },
        { capture: true, signal: this.abort.signal },
      );
      log("INFO", "UI", "Native panel found");
    }
    if (this.tab.parentElement !== tabs) {
      tabs!.append(this.tab);
      log("INFO", "UI", "Move Planner tab injected");
    }
    if (this.pane.parentElement !== host) {
      host!.append(this.pane);
      log(
        "INFO",
        "UI",
        this.mounted ? "Planner remounted" : "Planner pane mounted",
      );
      this.mounted = true;
    }
    this.select(this.selected);
    return true;
  }
  activate() {
    if (this.mount()) this.select(true);
  }
  private select(selected: boolean) {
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
  private detach() {
    if (this.host) this.onHide();
    this.abort?.abort();
    this.abort = null;
    this.host?.classList.remove("la-planner-selected");
    this.tab.remove();
    this.pane.remove();
    this.host = this.tabs = null;
    // Keep the user's tab choice across DOM replacements in the same binding.
  }
  dispose() {
    this.detach();
  }
}
