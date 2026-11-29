# Move planner

This unpacked build retains diagnostics in memory, with routine console output
disabled by default and genuine errors still reported. See
[the diagnostic capture guide](DIAGNOSTICS.md) for the in-tab diagnostics, self-test,
and exact JSON export command for real-browser failures.

Game routes support both `/game/<id>` and the legacy `/<id>` form, including
12-character player URLs and optional `/white` or `/black` suffixes. The captured
controller must still match the game and, when present, the private player ID.

Draw normal right-drag Lichess arrows to enter a plan. Later arrows use the pieces'
**planned** locations. Consecutive own-color moves imply any legal opponent reply
between them. Draw an opponent arrow to require that particular reply.

Draw a pawn arrow to the promotion rank and choose **Queen, Rook, Bishop, or
Knight**. Long pawn arrows can include promotion. Later arrows use the selected
piece at its promoted square. Cancel or Escape leaves the plan unchanged; if the
position or working plan changes while choosing, draw the arrow again. The chosen
promotion follows the normal execution delay and move-confirmation preference.

The existing left-side **Chat room | Notes** panel gains a **Move Planner** tab.
Lichess keeps its normal initial tab. A valid planning arrow, middle-click, or
**+ New line** opens Move Planner; background moves and line updates never switch
tabs. Chat/Notes retain their native DOM and handlers. If the native panel is
unavailable, no substitute sidebar is created; diagnostics report the missing target.

**Current line** shows the ordered remaining moves, explicit opponent moves,
**any reply**, and promotion choices. **Saved lines** are numbered for display
independently of stable internal IDs, and default to collapsed previews. Expand a
line to inspect it; use its explicit **×** button to remove it. Hover or keyboard
focus previews its arrows; leaving restores the current line's arrows.

Middle-click or **+ New line** saves meaningful current moves and begins a fresh
line. Native circles and pre-existing annotations remain native annotations. New
arrows on an active game board belong to planning while this module is enabled.
Disable it in the popup or options to resume ordinary arrow annotation. Settings
changes apply immediately. The small **How it works** and **Diagnostics** sections
are expandable inside the tab; no permanent floating diagnostic controls remain.

A ready move receives a fresh, uniform integer delay of 400–600 ms. Agreeing plans
send one move. Disagreeing plans pause with a notification; remove alternatives or
play manually to resolve them. A failed/unacknowledged attempt is not retried at
that position. Lichess's move-confirmation preference is respected.

## Architecture and integration findings

The original extension consists of individual scripts under `modules/`, registered
in `manifest.json`, with `lib/modules.js` and `lib/settings.js` for eligibility.
There was no shared observer/lifecycle framework, chess parser, board integration,
notification component, or automated test/build system. Existing modules interact
with DOM controls and run independent timers. Existing popup/options forms expose
`data-module` toggles. This feature follows that registration/settings structure;
its more involved lifecycle is contained entirely inside its module.

- `src/model.ts`: immutable scenarios, FEN transitions, piece identity tracking,
  arrow validation, bounded shortest-path search, and observed-move reconciliation.
- `src/session.ts`: game-scoped alternatives, working plan, ambiguity resolution,
  single execution timer, and once-per-confirmed-position attempt guard.
- `src/adapter.ts`: runtime-checked round-controller access; reconstructs complete
  standard-chess FEN from confirmed steps and verifies every resulting placement.
  Verified history is cached, but eligibility and the rendered live position are
  always reread. No game state is inferred from piece CSS or square coordinates.
- `src/bootstrap.ts`: document-start MAIN-world hook for `site.asset.loadEsmPage`
  and `loadEsm`. Captures the controller returned by the normal round initializer,
  without initializing it twice. A persistent `site.asset` assignment hook handles
  Lichess's provisional manifest loader followed by the full site namespace.
  Relative module URLs resolve against the page.
- `src/ui.ts` and `src/panel.ts`: line cards in the native `.mchat` panel, one
  additional `.mchat__tab`, and a separate noninteractive SVG arrow overlay. Native
  tab handlers/content remain owned by Lichess. Panel replacement remounts the
  same pane and line state with old listeners detached.
- `src/main.ts`: coalesced DOM observation and round redraw notifications. Board
  remounts retain scenarios and cancel timers; another game, takeback, termination,
  disable, or page exit resets them. All per-board handlers/UI are disposable.
- `src/settings-entry.ts` → generated `settings.js`: isolated-world storage relay; no extension APIs are exposed to
  page-world code. The tiny bootstrap/setting listeners remain available while
  disabled so enabling the module later does not require a second round bootstrap.
- `src/diagnostics-entry.ts` → generated `diagnostics.js`: independent early boot
  reporting, bounded structured logs, safe debug API, and in-tab diagnostic controls. If the pane cannot mount, the
  diagnostic API remains available from DevTools without a floating fallback.
- `main.js`: generated, self-contained browser bundle, including chess.js 1.4.0.
  No CDN chess library is fetched; the bootstrap preserves Lichess's normal page-module
  import. `CHESS-LICENSE` accompanies the bundled library. Chessground is a development-only browser-test dependency.

Settings now consistently use `settings.modules[name].enabled`, with a read fallback
for the old popup's `prefs` key. URL regular expressions come from code rather than
Chrome's JSON storage. This fixes the existing mismatched popup/options/content
storage readers; unrelated module implementations are unchanged.

Integration references checked during implementation:
[Lichess asset loader](https://github.com/lichess-org/lila/blob/master/ui/site/src/asset.ts),
[round initialization](https://github.com/lichess-org/lila/blob/master/ui/round/src/round.ts),
[round controller](https://github.com/lichess-org/lila/blob/master/ui/round/src/ctrl.ts),
[board configuration](https://github.com/lichess-org/lila/blob/master/ui/round/src/ground.ts),
[native Chat/Notes rendering](https://github.com/lichess-org/lila/blob/master/ui/lib/src/chat/renderChat.ts),
[Chessground drawing](https://github.com/lichess-org/chessground/blob/master/src/draw.ts),
and [chess.js](https://github.com/jhlywa/chess.js).

## State and correctness

Each scenario records its origin FEN/ply, explicit move plies with piece identity
and originating arrow group, opponent wildcard plies, completed cursor, latest
actual FEN/identities, and an optional uncertain planning projection. Adding an
arrow creates a new scenario value; failure cannot partially modify a plan.

An omitted opponent move is an unknown transition, **not an actual pass**. For UI
projection only, the planner retains piece placement, changes the side being
projected, clears uncertain en-passant rights, and flags uncertainty. Real moves
are applied with chess.js, including king safety, captures, castling rights,
promotions and en passant. The projection is never used to execute a move.

Every observed move advances each matching scenario independently. Wildcards
accept the actual legal reply and rebase onto its real FEN. Captured identities
needed by later steps invalidate a scenario. An illegal deterministic prefix also
invalidates it. If a projected suffix fails *after an unresolved wildcard*, it is
unknown rather than proven impossible: retain it, suspend projection-based editing,
and reevaluate after later real moves. This avoids prematurely dropping plans
whose temporary blockers can still move. It does not exhaustively solve whether
an arbitrarily long wildcard continuation has any legal realization.

Long own-color arrows use breadth-first search over legal moves of the same piece,
with unknown opponent plies between steps. Search prefers minimum moves, then
minimum total deviation from the arrow's line, then lexical UCI order. Full
position keys preserve captures and castling changes. The cap is 12 piece moves /
4096 expanded states; exceeding it rejects the whole arrow and asks for shorter
arrows. Paths only cross pieces where chess rules permit it.

Destinations occupied by another friendly piece in the planning projection are
rejected before searching, with a message naming the square. Move that blocker
in the plan first. For example, a knight on b8 cannot reach d7 while its own
bishop remains there. Castling paths can still vacate a rook's square for the king.

Chessground's native gesture-associated `drawable.onChange` supplies input. Its
pre-gesture annotation layer is restored immediately, including marks a duplicate
arrow would otherwise toggle. Module arrows are rendered only in a separate SVG.
Hover replaces that SVG's contents and restores the working display on exit;
it never changes Chessground shapes or scenario state.

Execution uses the round controller's `pluginMove`, the integration used by
Lichess keyboard/voice controls. Eligibility requires an active standard player
game, a verified confirmed position, live board view, player's turn, and no local
pending move, drag, native premove, promotion, loading state, or reported connection loss. The scheduler
rereads/reconciles at timeout, and the adapter revalidates again immediately before
calling the controller. Only confirmed history advances a scenario.

## Development and verification

Use Node 24 or newer (the Chessground test fixture dependency requires it):

```sh
npm ci
npm run format:check
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
npm run package
```

`npm run format` applies formatting. `npm run build` updates the checked-in browser
bundle. `npm run package` produces `dist/lichess-auto`, loadable with Chrome's
**Load unpacked** command. Reload existing Lichess tabs after installing/updating
the extension, because its controller hook must run before page initialization.

Logic and DOM tests are in `tests/planner.test.ts` and
`tests/integration.test.ts` and `tests/panel.test.ts`. `scripts/browser-test.mjs` loads the actual packaged
extension in Chromium and uses real Chessground right/middle mouse gestures on a
controlled round-controller fixture. It covers long arrows, future piece sources,
illegal-arrow removal/toasts, alternatives, preview restoration, ambiguity,
confirmed-move reconciliation, delayed execution, popup/options settings, board
orientation/remounts, and navigation cleanup. Fake-clock tests check timer bounds,
fresh randomness, duplicate notifications, cancellation, and one execution attempt.

No supplied screencast was available. Tests do not play an authenticated live
Lichess game, and the controlled fixture cannot guarantee future compatibility
with Lichess's private controller API. Unsupported or unverifiable state stops
automation. A live-game smoke test remains appropriate after upstream changes.

## First-move timing

In extension Settings, **Wait before the first planned move** is enabled by
default. When Lichess supplies a first-move countdown and the main clock is
stopped, your first planned move is sent one second before that deadline, with
±100 ms of random variation (0.9–1.1 seconds remaining). This applies to either
color's first turn. Later moves retain the normal 400–600 ms delay.

The target is fixed while waiting: redraws and additional arrows do not restart
the countdown. Disabling the option reschedules a pending opening move using
normal timing. Games without a valid countdown also use normal timing. A plan
entered inside the final margin is sent immediately if still eligible; an
expired countdown does not trigger a late automatic send. Move confirmation
preferences still apply. Browser suspension and network delay can prevent a move
from reaching Lichess before its deadline.

The adapter follows Lichess's [expiration view](https://github.com/lichess-org/lila/blob/master/ui/round/src/view/expiration.ts):
`expiration.movedAt + expiration.millisToMove`. The scheduler rechecks that
deadline, live position, eligibility and line agreement before sending.

## Deliberate limits

- Standard chess only. Unsupported variants, spectators, analysis boards, and
  unknown initial positions without enough confirmed state remain inactive.
- A pawn arrow ends at promotion. Choose its new piece, then draw another arrow
  to plan movement after promotion. No promotion piece is silently chosen.
- Long **opponent** arrows cannot invent intervening moves for the player. Enter
  those opponent steps separately with your own explicit moves between them.
- Wildcard projections are optimistic. A legal real opponent reply may invalidate
  a plan or make its projection unavailable; nothing executes from assumptions.
- Plans are transient and are not restored after a full page reload.
