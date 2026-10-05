import type { Diagnostics } from "./diagnostics";

/** Diagnostic controls live only inside the planner pane; the API is independent. */
export function mountIndicator(diag: Diagnostics) {
  let badge: HTMLElement | undefined;
  const update = () => {
    try {
      const existing = document.getElementById("la-mp-diagnostics");
      if (diag.world === "ISOLATED" && existing?.dataset.world === "MAIN")
        return;
      const host = document.querySelector<HTMLElement>(
        ".la-plans [data-planner-diagnostics]",
      );
      if (!host || !diag.controlsEnabled()) {
        badge?.remove();
        return;
      }
      if (!badge?.isConnected) {
        existing?.remove();
        badge = document.createElement("details");
        badge.id = "la-mp-diagnostics";
        badge.dataset.world = diag.world;
        badge.setAttribute("aria-label", "Move Planner diagnostics");
        badge.className = "la-planner-diagnostics";
        const label = document.createElement("summary");
        label.dataset.role = "status";
        badge.append(label);
        for (const [text, action] of [
          [
            "Self-test",
            () => {
              diag.selfTest();
            },
          ],
          [
            "Copy diagnostics",
            async (button: HTMLButtonElement) => {
              try {
                if (!navigator.clipboard?.writeText)
                  throw new Error("Clipboard API unavailable");
                const payload = JSON.stringify(diag.dump(), null, 2);
                await navigator.clipboard.writeText(payload);
                button.textContent = "Diagnostics copied";
                diag.log("INFO", "UI", "Diagnostic dump copied", {
                  bytes: payload.length,
                });
              } catch (error) {
                diag.error("UI", "copy diagnostics", error);
                button.textContent = "Use console copy command";
                button.title =
                  (diag.world === "ISOLATED"
                    ? "Select the Lichess Auto extension execution context in DevTools, then: "
                    : "") +
                  "copy(JSON.stringify(window.__lichessMovePlannerDebug.dump(), null, 2))";
              }
            },
          ],
        ] as const) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = text;

          button.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            try {
              void action(button);
            } catch (error) {
              diag.error("UI", "diagnostic action", error);
            }
          });
          badge.append(button);
        }
        const binding = document.createElement("p");
        binding.dataset.role = "binding";
        badge.append(binding);
        host.append(badge);
        diag.log("INFO", "UI", "Planner diagnostics mounted", {
          world: diag.world,
          placement: "inside Move Planner tab",
        });
      }
      const state = diag.status();
      const label = badge.querySelector('[data-role="status"]')!;
      const text = `Diagnostics · ${diag.world === "ISOLATED" ? "ERROR · MAIN diagnostics unavailable" : state.lifecycleState}`;
      if (label.textContent !== text) label.textContent = text;
      const binding = badge.querySelector('[data-role="binding"]')!;
      const details = `Board binding: ${state.boardBinding ?? "unavailable"}. ${state.lifecycleReason ?? ""}`;
      if (binding.textContent !== details) binding.textContent = details;
      badge.title =
        state.lifecycleReason ??
        "Debug build. Use Self-test and Copy diagnostics.";
    } catch (error) {
      diag.change(
        "badge-error",
        "ERROR",
        "ERROR",
        "Diagnostic indicator mount failed",
        { error },
      );
    }
  };
  // Status provider can query live DOM; never call patch() from this renderer.
  diag.onState = update;
  document.addEventListener("DOMContentLoaded", update, { once: true });
  document.addEventListener("lichess-auto:planner-diagnostics-mount", update);
  update();
  return update;
}
