# Move Planner cleanup review

Reviewed the source entry points, controller adapter/bootstrap, planning model,
scheduler, panel/UI, settings relay, diagnostics, generated-bundle build and tests.
This is a source review, not a performance benchmark or a fresh live-site audit.

## Applied in this update

- `diagnostics.ts`: DEBUG/INFO/WARN remain in the bounded history but no longer
  write to the console by default. ERROR events remain visible. `setVerbose(true)`
  enables a temporary trace without changing planning behavior.
- `main.ts`: missing boards and unsupported routes are ordinary discovery events,
  not warnings. One diagnostic state snapshot replaces four repeated snapshots.
- `inspection.ts`: the reserved `/analysis` route is excluded from the game-ID
  pattern, even though its name happens to contain eight letters.
- `diagnostics-entry.ts`: unsupported/disabled pages do not produce startup
  warnings; unrelated page promise rejections are no longer collected. Raw gesture
  reporting reads the diagnostic snapshot once rather than twice.
- Build/package checks: removed the three unconditional console BOOT banners;
  build IDs, startup events, debug APIs and package-integrity checks remain.

Chrome retains older extension warnings until they are cleared. Reload the
extension and Lichess tabs, then clear the old entries on the extension Errors page.

## Proposed follow-ups, in priority order

1. **Separate lightweight UI state from diagnostic serialization.**
   `main.ts` calls `session.diagnosticState().scheduler` when rendering the UI;
   that also summarizes all lines. Expose a small typed view-state method and
   reserve complete line snapshots for diagnostics. Test unchanged status text,
   first-move waiting state, ambiguity and passive tab behavior.

2. **Make detailed gesture tracing opt-in.**
   `diagnostics-entry.ts` has five permanent document capture listeners and calls
   full `status()` for board gestures. They helped diagnose failed controller
   capture but are unnecessary for normal input, which uses `captureArrows`.
   Attach them only during an explicit diagnostic session, with teardown on exit.
   Keep independent controller-failure diagnosis available when tracing is enabled.

3. **Reduce diagnostic DOM/layout reads.**
   `inspection.ts` scans all selectors and reads computed styles/bounds;
   `debug-ui.ts` reads the full status whenever diagnostic state is patched.
   Coalesce diagnostic rendering and collect detailed geometry on demand or
   meaningful lifecycle transitions. Measure first; keep board identity and
   execution eligibility checks current rather than caching safety decisions.

4. **Reduce work on unsupported pages without breaking navigation.**
   `main.ts` currently observes the document while enabled even on profiles and
   analysis pages. Gate detailed discovery on route eligibility and keep the
   navigation/loader hooks needed to recover when entering a game. Test profile
   → game → profile transitions, late board insertion and panel replacement.

5. **Clarify build and diagnostics boundaries.**
   `scripts/build.mjs` currently always produces a diagnostic build. Consider an
   explicit development build switch and a small normal-build error buffer; keep
   the public debug API stable. Rename `mountIndicator`/`badge` to reflect in-tab
   controls and remove historical floating-toolbar vocabulary from test summaries.
   Verify both build modes, missing-MAIN fallback and settings relay before shipping.

## Keep

- The staged asset-assignment and loader hooks: provisional/full namespace
  replacement was a reproduced initialization failure, not speculative fallback.
- Confirmed-history reconstruction, piece identities, legality checks, final
  position revalidation, cancellation and no-retry guards: these prevent wrong or
  duplicate automatic moves. Similar-looking checks protect different boundaries.
- Independent isolated settings/bootstrap diagnostics: these expose a missing MAIN
  script and preserve enable/disable recovery.
- Redaction, bounded logs, error serialization and self-test: support reports need
  these even when routine console output is disabled.
- Native panel remount handling, separate SVG previews and explicit cleanup:
  removing them would risk duplicate UI, lost Chat/Notes behavior or annotation damage.

No further subsystem is demonstrably dead from this review. The proposals above
are targeted reductions in diagnostic overhead and coupling, not a planner rewrite.
