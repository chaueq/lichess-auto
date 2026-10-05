// Structural fixture matching ui/lib/src/chat/renderChat.ts. Native nodes are
// owned by this fixture, never by the planner. Switching tabs replaces content.
export const chatMarkup = `<section class="mchat"><div class="mchat__tabs nb_2" role="tablist"><button class="mchat__tab discussion mchat__tab-active" role="tab">Chat room</button><button class="mchat__tab note" role="tab">Notes</button></div><div class="mchat__content discussion"><ol class="mchat__messages"><li>Chat room</li></ol><input class="mchat__say" aria-label="Chat message" placeholder="Chat message"></div></section>`;
export function wireChat(host: Element) {
  const doc = host.ownerDocument;
  let note = "",
    draft = "";
  host.querySelector("input")?.addEventListener("input", (e) => {
    draft = (e.target as HTMLInputElement).value;
  });
  for (const button of host.querySelectorAll<HTMLButtonElement>(
    ".mchat__tab",
  )) {
    button.addEventListener("click", () => {
      const isNote = button.classList.contains("note");
      for (const tab of host.querySelectorAll(
        ".mchat__tab:not(.la-planner-tab)",
      ))
        tab.classList.toggle("mchat__tab-active", tab === button);
      const content = doc.createElement("div");
      content.className = "mchat__content " + (isNote ? "note" : "discussion");
      const input = doc.createElement(isNote ? "textarea" : "input");
      input.setAttribute("aria-label", isNote ? "Game notes" : "Chat message");
      input.value = isNote ? note : draft;
      input.addEventListener("input", () => {
        if (isNote) note = input.value;
        else draft = input.value;
      });
      content.append(input);
      host
        .querySelector(":scope > .mchat__content:not(.la-plans)")!
        .replaceWith(content);
    });
  }
}
