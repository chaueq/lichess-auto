# Capturing a real Chrome/Lichess failure

## `/game/` route compatibility fix (2026-11-29)

A user report showed a successfully captured controller, enabled settings and a
present board/native chat panel, but `UNSUPPORTED PAGE` at `/game/<player-id>`.
The route matcher accepted only legacy `/<id>` URLs; its identity check also
assumed the first segment was the ID. Both now support the `/game/` prefix while
preserving game/player identity validation, spectator/variant exclusions and
private-suffix redaction. The settings eligibility expression was aligned too.

Regression tests reproduced the route and settings failures before the fix.
The packaged browser flow now starts on `/game/<player-id>` and exercises
planning/execution there, rejects navigation to another game's prefixed route,
and returns to the legacy route without duplicate UI. Opening-deadline tests
also use the prefixed route. Live-site verification remains network-blocked;
the original failure is established by the supplied status report.

That report identified an older loaded `1.0.0` build. After installing the fixed
`1.0.1` package, reload the extension and then the game tab. Verify `status().build`
matches the package's `modules/move-planner/build-info.json`.

## Capturing diagnostics

Load **`dist/lichess-auto`**, not its parent `dist` directory. This is an unpacked
diagnostic build. History is retained in memory; routine console logging is off by default.
Actual planner errors still reach the console. Diagnostic controls appear inside the Move Planner
tab when its native Chat/Notes panel is available. No source edits are needed.

1. Open `chrome://extensions`, enable Developer mode, and reload Lichess Auto
   (or use **Load unpacked** and select the directory above).
2. Open an active standard Lichess game in which you are a player.
3. Open DevTools → Console. Select the **top** page execution context, enable
   **Preserve log**, and enable all log levels, including **Verbose**.
4. Reload the Lichess tab. Reloading the extension alone does not reattach its
   document-start loader hook to an already initialized game.
5. Run `window.__lichessMovePlannerDebug.status()` to check the build identifier
   and lifecycle state. There are no unconditional console startup banners.
   The diagnostic dump retains startup events from MAIN and ISOLATED execution.
6. Run this read-only check; it never sends a move:

   ```js
   window.__lichessMovePlannerDebug.selfTest()
   ```

7. Draw one arrow using the normal right-button gesture. Middle-click the board.
   If the feature initializes successfully, a legal eligible plan can execute
   normally; the diagnostic functions themselves never execute moves.
8. Open **Move Planner → Diagnostics**. The compact footer shows the lifecycle
   state, with expandable **Self-test**, **Copy diagnostics**, and board binding
   details. This section does not open automatically during passive updates.
9. After at least two seconds, run the self-test again, then copy the dump:

   ```js
   copy(JSON.stringify(window.__lichessMovePlannerDebug.dump(), null, 2))
   ```

   Alternatively click **Copy diagnostics** in the Diagnostics section. Successful copying
   changes its label to **Diagnostics copied**. Clipboard failure is recorded
   and the button directs you to the console command.
10. Send the resulting **JSON**, the lifecycle state (or a screenshot), and a brief
    description of which arrow you drew and what middle-click did. The dump
    includes self-test events, so a separate console transcript is unnecessary
    unless the API is absent or there are errors outside the planner.

If MAIN diagnostics are unavailable, select **Lichess Auto** in DevTools'
execution-context dropdown and run the same dump command there. The independent
ISOLATED startup/settings report remains available. This context can inspect the
DOM but cannot inspect Lichess's private page objects. For the normal complete
report use **top**. No floating toolbar is created when the planner pane is absent,
the module is disabled, or controller capture fails.

If there is **no API** after reloading the tab, send
the errors shown for this extension on `chrome://extensions`, the unpacked path
you loaded, and Console startup errors. Code that Chrome never loads cannot
export its own diagnostic report. Do not send the private player URL suffix;
the automatic dump redacts it.

## Controls and contents

For a temporary console trace, enable routine output in the current page:

```js
window.__lichessMovePlannerDebug.setVerbose(true)
```

`setVerbose(false)` restores quiet mode: DEBUG, INFO and WARN stay in the buffer,
and actual ERROR events still reach the console. Reloading also restores quiet mode.
`status()`, `board()`, and `scenarios()` provide smaller read-only views.
`clear()` clears buffered events/errors without changing plans. Do not clear
before capturing a failure, since startup events are useful.

Categories are `BOOT`, `LIFECYCLE`, `SETTINGS`, `ROUTE`, `BOARD`, `CHESSGROUND`,
`INPUT`, `ARROW`, `SCENARIO`, `RECONCILE`, `UI`, `EXEC`, `ERROR`, and `SELFTEST`.
Levels are DEBUG, INFO, WARN, and ERROR. Events include wall time, elapsed time,
sequence number, execution world, module instance/board binding when available,
and structured details. Scenario, session, and execution IDs correlate operations.

The dump contains build metadata, settings resolution, route rejection reasons,
selector match counts, compact DOM descriptions, private API capabilities and
hook identity, UI connection/dimensions/computed styles, active listeners,
scenario summaries, scheduler tokens/delays, latest FEN/move, events, and errors
with stacks and failure snapshots. Self-test verifies live conditions rather than
assuming a function call succeeded. Startup summaries run at 2, 5, and 15 seconds.

Buffers retain the latest **1,200 events** and **100 errors** per execution world.
The MAIN report merges ISOLATED events. Payload sizes/depth are bounded, cycles
and DOM objects are sanitized, and repeated state reports are deduplicated.
Mutation records are aggregated; pointer movement is not logged. Raw board
gesture start/end events remain observable even without a captured controller.
Logs stay in memory/DevTools and are not uploaded or persisted. Game positions
and planned moves are included; private player URL suffixes and URL queries are
redacted. These reports are debugging aids, not a trusted security/audit channel.

## Implementation and findings

The extension has individual manifest scripts and shared settings/eligibility
helpers; it has no global module manager, logger, or central error reporter.
Diagnostics therefore remain module-local, while shared settings exposes an
optional reporting callback for the existing storage/default-resolution path.

The previous initialization path could remain silent when controller capture
failed, because observer startup depended on that capture. Discovery now starts
when enabled even without a controller. Settings/diagnostic startup is registered
at `document_start`, independently of unrelated modules. Async settings results
and failures are revision-checked. Unexpected callback failures report stacks;
different history-verification failures are no longer hidden after the first.
These are corrected integration/observability gaps, **not proof of the cause of
the reported live-game failure**. The private Lichess loader/controller dependency
remains; missing capabilities stop automation and are explicitly reported.

The subsequent real-browser report identified a concrete bootstrap defect:
Lichess's manifest first assigns a provisional `site.asset` exposing only
`loadEsm`. `site.ts` later replaces it with the full asset namespace. The old
one-shot setter removed itself after the provisional assignment, so neither full
loader hook was installed and the controller was never captured. Board discovery,
settings and CSS had succeeded; missing planner UI and input were downstream
consequences. This is now covered by failing-before/passing-after regression tests.

The assignment hook now persists across replacements, installs available loader
hooks independently, and accepts immutable namespaces without modifying them.
Reassigning the same namespace does not nest wrappers. Diagnostics expose
`bootstrap.assetAssignments`, `assetAssignmentHookInstalled`, both loader hook
identities, and `captureCount`. A normal two-stage startup should show provisional
then full capabilities, installed hooks, and one controller capture. Reload the
extension **and** the game tab to test the new bundle; already completed page
initialization cannot be retroactively captured. If the board is present but the
controller is absent, the lifecycle state is `WAITING FOR CONTROLLER`.

Source references: [manifest stub](https://github.com/lichess-org/lila/blob/master/ui/.build/src/manifest.ts),
[full namespace assignment](https://github.com/lichess-org/lila/blob/master/ui/site/src/site.ts),
and [loader implementation](https://github.com/lichess-org/lila/blob/master/ui/site/src/asset.ts).

Files added: `src/diagnostics.ts`, `src/diagnostics-entry.ts`, `src/settings-entry.ts`,
`src/debug-ui.ts`, `src/inspection.ts`, `src/log.ts`, this guide,
`tests/diagnostics.test.ts`, `tests/package.test.mjs`, and
`scripts/verify-package.mjs`. Instrumented source: `main.ts`, `bootstrap.ts`,
`adapter.ts`, `model.ts`, `session.ts`, `ui.ts`. Registration/build changes:
`manifest.json`, `lib/settings.js`, `styles.css`, `scripts/build.mjs`,
`scripts/package.mjs`, `scripts/browser-test.mjs`, `package.json`, and
`eslint.config.mjs`. Generated outputs are `main.js`, `diagnostics.js`,
`settings.js`, and `build-info.json`; the packaged copies are in `dist/lichess-auto`.

## Verification

Use Node 24 or newer. Run `npm run format:check`, `npm run lint`,
`npm run typecheck`, `npm test`, and `npm run test:browser`.
`npm run build` generates bundles. `npm run package` rebuilds and verifies the
unpacked extension; `node scripts/verify-package.mjs` rechecks an existing package.
Packaging fails for missing registration/artifacts, wrong startup order, leftover
unconditional BOOT banners, stale build identifiers, missing CSS/settings metadata, or icons.

Unit tests cover bounded buffers, JSON/cycle/DOM handling, errors, state reporting,
truthful self-tests, duplicate instances, deduplication, redaction, and broken
optional reporting facilities. Package-verifier tests inject missing/stale files
and manifest defects. Chromium tests load the actual unpacked extension with real
Chessground and a controlled round fixture, exercise planner gestures/settings/
execution, and deliberately break controller capture, panel visibility, duplicate
initialization, clipboard access, and MAIN registration. The normal fixture now
performs the provisional-to-full namespace replacement observed in the report,
and verifies exactly one game initialization and capture. Tests also verify the
isolated-world debug API when MAIN is missing. They do **not** authenticate to or play a
real Lichess game; live compatibility checks remain separate from the controlled fixture.

## Native panel UI verification (2026-09-25)

The panel integration was checked against Lichess's current `renderChat.ts` and
chat/tab SCSS. The packaged Chromium tests exercise the native-shaped tab/content
lifecycle, typing, explicit-only activation, line cards, hover, removal, replacement,
navigation, and diagnostics placement. Unit tests also cover missing-panel recovery.

A first real Chromium visit to the public game page was attempted. The page HTML loaded,
but the sandbox proxy returned `403 ERR_AGENT_POLICY` for **lichess1.org**, preventing
Lichess scripts/styles and the real chat panel from loading. Consequently the live
A–L interaction flow could not initially be verified. The access restriction was
later lifted, allowing the live follow-up below.

### Live follow-up after asset access was enabled

The live check subsequently succeeded with build `1.0.0+diag.94a38be67846` in
headed Chromium under Xvfb. Headless Chromium received Lichess's static game page;
the regular browser loaded the real round controller, Chessground, CSS and chat.
An anonymous computer game had no native chat panel, and the planner correctly
reported the missing mount without creating a substitute. The interactive tests
therefore used a private game between two anonymous browser sessions controlled
by the tester, with no mocked server responses or third-party opponent.

Verified on the live site:

- Chat stays selected initially and after invalid arrows; accepted planning
  arrows, middle-click and New line activate the planner.
- Current/saved lines, remaining counts, any-reply steps, sequential display
  numbering, expansion, explicit removal, and hover/restore work.
- Two actual opponent replies and two server-confirmed automatic moves preserve
  the manually selected Chat tab and its unsent input draft.
- Diagnostics/self-test/copy are inside the pane; no floating diagnostics or
  clock-side planner remains. All 14 self-test checks pass with no planner errors.
- The native panel works at 1100×800 and 1500×1000; board flipping and returning
  to the same game leave exactly one planner tab and pane.
- A long pawn arrow from a4 to a8 opens the promotion chooser. Selecting Knight
  survives intervening real opponent replies and confirms `a7a8n`; a subsequent
  arrow from the promoted knight is accepted.

Evidence is saved in `dist/live-verification.json`, `dist/live-planner-lines.png`,
`dist/live-planner-diagnostics.png`, `dist/live-planner-responsive.png`,
`dist/live-promotion-choice.png`, and `dist/live-promotion-completed.png`.
Native Notes requires authentication and was absent from these anonymous games;
its live behavior remains unverified. The Chat/Notes/Move Planner three-tab case
and forced panel replacement remain covered by the packaged browser fixture tests.

## First-move timing verification (2026-09-26)

The default-on `modules.move_planner.waitForFirstMove` setting is available under
Move planner in extension Settings. Diagnostics expose the resolved setting and
`scheduler.waitingForFirstMove`; a pending timer includes `firstMoveDeadline` and
`dueAt`. These are Unix milliseconds, using the same deadline as Lichess's native
first-move countdown. A null deadline means normal 400–600 ms scheduling applies.

The 81-test suite covers both colors, the 0.9–1.1 second margin, stable targets
across repeated updates/gestures, corrected deadlines, late and expired timers,
settings changes, normal later moves, cancellation and malformed metadata.
Packaged Chromium tests exercise the real storage/isolated/MAIN settings relay,
waiting through the normal delay, execution at the target, no tab focus stealing,
live opt-out, persistence, popup preservation and restoring defaults.

A live private 5+3 game between two controlled anonymous sessions did not expose
a first-move expiration. The extension correctly used normal timing for both
colors (561 ms and 571 ms scheduled), with confirmed moves and no planner errors.
This verifies the live fallback, not countdown execution in a matchmaking game.
Evidence: `dist/first-move-live-verification.json` and
`dist/first-move-settings.png`. Countdown execution is verified by the controlled
browser and fake-clock tests; no unrelated player was involved in live testing.
