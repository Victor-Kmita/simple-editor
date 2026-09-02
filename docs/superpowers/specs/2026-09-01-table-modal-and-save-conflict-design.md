# Inline Markdown Table Editing: Modal Redesign + Save-Conflict Detection — Design

Version: 2 (2026-09-01)

Revised after an independent technical review (see repository history
for the v1 diff) that checked every factual claim against the actual
code and the installed Tabulator v6.5.2 source. That review found: the
"Tabulator has built-in Tab/Enter navigation during edit" claim was
false (disabled by `selectableRange`, which this grid depends on for
copy); the hinted `editTriggerEvent: 'focus'` contradicted an
already-documented finding that it breaks Ctrl/Cmd+C; the modal's
focus-trap mechanism was left as vague prose while the app's existing
modal pattern (a plain hidden `div`) does not provide the structural
guarantee the whole guard-removal argument depends on; the conflict
banner's stacking would be dead-clickable under a real focus trap; and
several gaps (rename invalidating the stored revision marker,
overlapping `save()` calls conflicting with themselves, no toolbar
placement for the modal) were unaddressed. This version fixes all of
that.

## Problem

The inline-markdown-table editing feature shipped in
`2026-08-30-csv-table-editor-design.md` opens a split view when a user
edits an existing GFM table via "Edit as grid": the CodeMirror source
pane stays visible on one side, the Tabulator grid opens on the other,
and the table's source text range is made read-only
(`changeFilter` + `mapPos`-based range tracking) while the session is
open.

Live testing surfaced three problems:

1. A CSS/layout bug in the split view: `applyLayout()` never resized
   `#editor-pane`/`#preview-pane`/`#divider` when a table session
   opened, so a stale `splitRatio` from an unrelated editor/preview
   drag could squeeze the source pane to ~90px. This has already been
   found and fixed in isolation (commit `041728e`, not yet merged) but
   is superseded by this redesign, which removes the split entirely
   for markdown table sessions.
2. Editing a cell requires a double-click, which users find
   non-obvious; they expect a single click plus Tab/Enter navigation,
   like a spreadsheet.
3. The split view is awkward for editing tables and, per the user's
   own assessment, "заодно і зникає декілька протиріч при одночасному
   редагуванні" — replacing it with a modal removes several
   simultaneous-editing contradictions, because a modal that traps
   focus and blocks the background makes concurrent local edits to the
   tracked range structurally impossible, eliminating the need for the
   guard/range-tracking machinery entirely.

Separately, investigating problem 3 surfaced a pre-existing, app-wide
gap: `save()` (`public/src/main.js:670`) does a blind `PUT` of the
full document with no revision check, so a concurrent edit from
another window or another person is silently overwritten by whoever
saves last. This is not new or made worse by the table-modal redesign
(splicing works purely on the local in-memory buffer, exactly like
normal typing), but the user asked to close the gap now via
optimistic-concurrency checking, with real-time auto-merge and
periodic polling explicitly deferred to a later iteration.

This spec covers two related but independently shippable changes:

- **Part A**: replace the split-view inline-markdown-table session
  with a modal, add a hover-triggered entry point in the editor pane,
  and change cell editing from double-click to click-to-select/
  type-to-edit with Tab/Enter navigation.
- **Part B**: add optimistic-concurrency conflict detection to
  `save()`, using the file metadata fetch the server already performs
  on every `PUT`.

## Scope

In scope:

- Part A: modal-based inline markdown table editing (open, edit,
  close), a hover entry point in the CodeMirror source pane, the
  existing toolbar "Edit as grid" button (kept), click-to-select +
  type-to-edit + Tab/Enter cell editing with copy/paste preserved,
  removal of the changeFilter/mapPos guard machinery.
- Part B: `expectedModifiedTime` round-trip between client and server,
  a `409` conflict response, a conflict dialog with reload/force-save
  actions, pausing autosave on conflict.

Out of scope (deferred, no design work done here):

- Standalone CSV/TSV full-file table editing — unaffected. There is
  no split with a separate source view in that mode, so none of the
  problems this spec addresses apply to it.
- Real-time collaborative auto-merge and periodic (every-minute)
  change polling — explicitly deferred by the user to a later
  iteration once basic conflict detection is in place.
- A diff view of what changed when a conflict is detected — the
  conflict dialog offers reload-or-overwrite only, no merge UI.
- File locking (Drive `contentRestrictions`) — considered during
  brainstorming as an alternative to optimistic concurrency, rejected
  as heavier than this app's usage pattern warrants.

## Part A: Modal-based table editing

### Components

- `public/src/main.js`: `openMarkdownTableSession(from, to, columns,
  rows)` now creates/shows a **native `<dialog>` element** and calls
  its `.showModal()` method, and mounts the grid inside it via the
  existing `mountTableGrid`. This is a hard requirement, not a style
  choice: the entire justification for deleting the guard/tracker
  machinery below rests on the background document being genuinely
  impossible to edit while the session is open, and only
  `<dialog>.showModal()` (or an explicit `inert` attribute on the rest
  of the app) actually provides that — the app's existing modal
  pattern (`openModal`/`closeModal`, a plain `div` toggled with a
  `.hidden` class, `main.js:845`) does **not** trap focus or block
  Tab from reaching the background editor, and must not be reused
  here. `closeMarkdownTableSession()` calls `grid.destroy()` and the
  dialog's `.close()`. The `applyLayout()` branch added for the
  split-session fix (commit `041728e`) is removed entirely, along with
  `tableSessionGuard` (the `changeFilter` extension),
  `tableSessionRangeTracker` (the `mapPos`-based extension), and the
  `TABLE_SESSION_SYNC` transaction annotation they relied on — none of
  it is needed once `<dialog>.showModal()` makes editing the
  background structurally impossible. The `#mode-btn` disable/enable
  pair tied to session state is also removed: disabling it was only
  needed to prevent switching away from split view mid-session, and
  the modal makes that moot (the mode button sits behind the dialog's
  native top-layer/inert background like every other toolbar control).
  The Search / Add row / Add column / Done controls move into the
  dialog's own markup (a small toolbar row above the grid, inside
  `<dialog>`) with their own element ids, separate from
  `#table-toolbar`'s copies used by standalone CSV/TSV files — two
  independently-wired toolbar instances, not a shared one, since they
  now live in genuinely different DOM contexts and are never visible
  at the same time.
- A new CodeMirror `ViewPlugin` (in `main.js` or a small new module,
  implementer's choice) tracks mouse position over the editor's
  content DOM (`mousemove`), resolves the position to the syntax tree
  via the same `@lezer/markdown` `Table` node lookup `readTableAtCursor`
  already uses, and shows/hides a floating "Edit as grid" button
  positioned via `view.coordsAtPos(tableFrom)` when the mouse is over
  a table's line range. Clicking it behaves identically to the
  toolbar button: calls `readTableAtCursor` at that position and opens
  the session.
- `public/editor.html`: a native `<dialog id="table-modal">` element
  (fixed width with a `max-width` percentage, per the earlier design
  decision) that the grid and its toolbar row mount into. A second
  `<dialog id="conflict-dialog">` (Part B) with its reload/force-save
  content. Both replace the `#table-pane` markup used for the
  inline-markdown case; `#table-pane` itself is kept for standalone
  CSV/TSV files, which are out of scope here.
- `public/style.css`: `<dialog>` styling for both new dialogs (the
  `::backdrop` pseudo-element, centered layout, max-width), plus
  styling for the new hover button in the editor pane.
- `public/src/tableGrid.js`: **this is custom code, not a Tabulator
  config change.** `editTriggerEvent` stays `'dblclick'` exactly as
  shipped (switching it to `'focus'` or `'click'` is confirmed to
  break Ctrl/Cmd+C, per the comment already in this file, and
  `selectableRange` — required for range copy — disables Tabulator's
  own edit-time nav keybindings entirely, so there is no built-in
  Tab/Enter-during-edit to opt into). A new keydown layer on the grid
  container implements the click-select/type-replace/Tab-Enter model
  on top of the untouched Tabulator config:
  - A cell is "selected" via Tabulator's existing `selectableRange`
    click behavior (unchanged — this is what keeps click+drag range
    selection and Ctrl/Cmd+C working).
  - A keydown listener on the grid checks whether a printable
    character was typed while a single cell (not a multi-cell range)
    is selected and not already editing; if so, it programmatically
    starts that cell's edit (Tabulator's own `cell.edit()`), clears
    the existing value, and lets the keystroke's character land in
    the now-empty input — the type-to-replace behavior.
  - Enter on a selected, non-editing cell opens its editor with the
    existing content intact (Tabulator's own default for this case,
    confirmed present).
  - A keydown listener on the active cell editor's input intercepts
    Tab/Shift+Tab/Enter/Shift+Enter: commits the edit (blurs or calls
    the editor's own commit path), then moves Tabulator's selection to
    the adjacent cell (right/left/down/up) via its range-selection
    API, landing back in the "selected, not editing" state — so the
    next keystroke goes through the same type-to-replace path above.
  - Typing while a multi-cell range is selected edits only the anchor
    cell (no bulk-fill semantics) — deliberately out of scope, YAGNI.
  Every piece of this must be verified empirically against the
  installed Tabulator v6.5.2 source and a real browser session before
  being assumed correct, exactly as the original
  dblclick-for-copy-reachability tuning was — in particular, that the
  programmatic `cell.edit()` call in the printable-keydown handler
  doesn't itself interfere with `selectableRange`'s own click/drag
  handling, and that Ctrl/Cmd+C still copies the correct range after
  navigating with Tab/Enter.

### Data flow

1. **New table** ("Insert table" button): unchanged insertion of the
   raw skeleton at the cursor, immediately followed by
   `openMarkdownTableSession` with that table's (empty) `from`/`to`
   and columns/rows, for grid-first data entry.
2. **Existing table, toolbar entry**: unchanged — the button is
   enabled only when `readTableAtCursor(view, selection.main.head)`
   returns non-null (existing `updateListener`-driven check), click
   opens the session with that result.
3. **Existing table, hover entry**: the new `ViewPlugin` computes
   table membership on mouse move (not cursor position) and shows the
   floating button; clicking it opens the session the same way.
4. **Modal open**: `dialog.showModal()` on a centered `<dialog>` (fixed
   width, `max-width` percentage, per the earlier design decision).
   This is the browser's native top-layer modal mechanism: the rest of
   the document, including the toolbar, becomes genuinely `inert` (not
   merely visually covered) — unreachable by Tab, click, or any
   keyboard shortcut bound to it. The grid's first focusable element
   receives focus automatically as part of `showModal()`.
5. **Editing**: every grid change (cell edit, row/column add/delete,
   paste) calls `serializeMarkdownTable(rows, columns)` and dispatches
   one CodeMirror transaction replacing `[from, to)` with the new
   text; `to` is then set to `from + newText.length` (plain arithmetic
   on JS string length — CodeMirror positions are UTF-16 code-unit
   offsets, the same unit `.length` uses, so this is correct for
   Unicode content including surrogate-pair characters). This
   arithmetic's correctness depends on an explicit invariant:
   `serializeMarkdownTable`'s output uses `\n` exclusively as a line
   separator and no cell value can itself contain a literal newline
   (true today — GFM table cells cannot contain raw newlines, and
   `markdown-table` never emits `\r\n`) — nothing enforces this at the
   type level, so a future change to either module must preserve it.
   No `mapPos` is needed because this is the only writer touching that
   range for the duration of the session.
6. **Closing**: triggered by the Done button, a click on the
   `::backdrop` pseudo-element (native to `<dialog>`), or Escape — but
   only when no Tabulator cell is currently in an active edit state.
   Getting this ordering right is subtle: Tabulator's own editor
   cancels an in-progress edit synchronously inside its own keydown
   listener on the input element, before the event bubbles further, so
   a listener that checks "is a cell editing" at the dialog level
   (bubble phase, after Tabulator's handler already ran) always sees
   "no" and would incorrectly close the dialog on the very keystroke
   meant to just cancel the cell edit. The fix is to register the
   dialog's Escape check as a **capture-phase** listener (`{capture:
   true}`), which runs before Tabulator's bubble-phase input listener
   fires, so it reliably observes the true "still editing" state.
   Native `<dialog>` also fires a cancelable `close` event on Escape
   by default — the capture-phase check calls `preventDefault()` on
   the `keydown` (not the dialog's `close` event) when a cell is
   editing, so Tabulator's own handler still runs normally and the
   dialog does not close on that keystroke. Closing calls
   `grid.destroy()`, `dialog.close()`, and returns focus to the
   CodeMirror editor immediately after the table's new end position.

### Resolved side effects

Because `<dialog>.showModal()` makes the background document genuinely
`inert`, not merely visually covered, two limitations noted as
deliberately deferred in the original feature are resolved as a side
effect, not through new code:

- Ctrl/Cmd+Z bypassing the read-only guard: moot, since CodeMirror's
  content DOM never has focus while the dialog is open, so its keymap
  (including undo) never receives the keystroke.
- Bold/heading toolbar buttons being silent no-ops during a session:
  moot, since `inert` makes those buttons unclickable and
  unfocusable while a session is open.

### Error handling

- If a save-conflict "Reload" action (Part B) is triggered while a
  table modal session is open, the session is closed first
  (`closeMarkdownTableSession()`), then the reload proceeds — the same
  ordering fix applied to `reloadFromDrive()` in the original
  feature's final review (closing before replacing avoids the guard
  swallowing the replace, and now avoids splicing into a range that's
  about to be replaced wholesale).
- Standalone CSV/TSV files are unaffected by any of the above; they
  keep using `#table-pane` exactly as shipped.

## Part B: Save-conflict detection (optimistic concurrency)

### Components

- `server/index.js`: the `PUT /api/file/:id` handler already calls
  `getFileMeta` before writing (for `assertEditableFile`) — this
  fetch is reused for the conflict check, no new Drive API call is
  added. The handler accepts an optional `expectedModifiedTime` field
  in the request body. If present and it does not match
  `meta.modifiedTime`, the handler returns `409` with
  `{ error: 'conflict', modifiedTime: meta.modifiedTime }` and does
  not call `updateFileContent`. An optional `force: true` field
  bypasses the check entirely (used by the client's "force save"
  action). On a successful write, the response includes the new
  `modifiedTime` (`updateFileContent`'s Drive call already requests
  `fields: 'id, modifiedTime'` — it just needs to be threaded into the
  JSON response instead of discarded).
- `public/src/main.js`: `loadFile()`/`reloadFromDrive()` store the
  `modifiedTime` from the GET response (already present in the
  response shape) as `lastKnownModifiedTime`. `save()` sends it as
  `expectedModifiedTime` in the PUT body. On a `200`, it updates
  `lastKnownModifiedTime` from the response. On a `409`, it stops the
  autosave timer (so autosave doesn't immediately retry into the same
  conflict) and opens the conflict dialog (below).
- `save()` gets a **single-flight guard**: autosave, the manual Save
  button, and Ctrl/Cmd+S all call the same `save()`, and today two
  overlapping calls are harmless because the request bodies are
  independent full-content PUTs. With `expectedModifiedTime` in the
  mix this changes — two in-flight saves both read the same
  `lastKnownModifiedTime` before either resolves, so the second one to
  land conflicts against the first's own successful write and throws
  a false conflict at the user for their own edits. `save()` must
  track whether a save is already in flight and, if so, queue at most
  one follow-up call (coalescing any further requests that arrive
  while waiting) rather than firing a second PUT concurrently.
- **Conflict dialog**: also a native `<dialog>` (`.showModal()`), for
  the same structural reason the table editor is one — if a table
  session's dialog happens to be open when a conflict is detected, an
  ordinary z-indexed banner would be visually on top but not
  interactive, because the table dialog's own top-layer/inert
  semantics take precedence over CSS stacking. Opening a second
  `<dialog>` while the first is still open is well-defined browser
  behavior: the new one becomes the interactive top-layer element, the
  previous one (if any) becomes inert underneath it, and closing the
  conflict dialog returns interactivity to whatever is left open below
  it. If no table session is open, the conflict dialog is simply the
  only dialog open. Content: "Файл змінили в іншому місці." with two
  actions: **Перезавантажити** (discards local unsaved changes, closes
  any open table session first per the error-handling rule below, then
  reloads) and **Зберегти поверх** (retries the PUT with `force: true`,
  then resumes normal autosave once it succeeds and clears the
  conflict-paused state).
- **Rename invalidates the stored revision marker.** `renameCurrentFile`
  (`main.js:216`) PATCHes the file's name, which bumps Drive's
  `modifiedTime` — the next autosave would otherwise false-conflict
  against the user's own rename. The rename response must also return
  the new `modifiedTime` (the server's rename handler needs to request
  it from Drive alongside `name`), and the client updates
  `lastKnownModifiedTime` from it on a successful rename.

### Data flow

1. Open: GET returns `content` and `modifiedTime`; client stores both.
2. Edit: unchanged: any document change schedules `save()` via the
   existing autosave timer.
3. Save: PUT includes `expectedModifiedTime`. Server compares against
   the metadata it already fetches. Match → write proceeds, response
   includes new `modifiedTime`, client updates its stored value.
   Mismatch → `409`, no write, autosave paused, conflict dialog opens.
4. Conflict resolution: user picks reload (destructive to local
   changes, explicit trade-off stated in the dialog copy) or force
   save (destructive to the *other* writer's changes — this is
   accepted as correct behavior for this iteration; real merging is
   the deferred future work).

### Error handling

- A `force: true` save still updates `lastKnownModifiedTime` from the
  response on success, so a subsequent normal save doesn't immediately
  re-trigger a conflict against its own just-written state.
- If the reload itself fails (network error), the conflict dialog
  stays up rather than silently closing, so the user isn't left
  thinking the conflict was resolved when it wasn't.
- A successful reload clears the conflict-paused state and
  re-establishes a clean `lastKnownModifiedTime` baseline from the
  fresh GET, so autosave resumes normally — this must be explicit in
  the implementation, since "resume autosave" is only stated above for
  the force-save path and would otherwise silently stay dead after a
  reload until a page refresh.
- **The server-side check is not atomic.** `getFileMeta` and
  `updateFileContent` are two separate Drive calls; two saves that
  interleave between them can both pass the check, and the later
  write still silently wins. Drive API v3 has no `If-Match`/ETag
  precondition on file content, so this window can be narrowed (by
  keeping the gap between the two calls as small as possible) but not
  closed. Acceptable for this iteration — it only matters for two
  saves racing within roughly one Drive round-trip of each other,
  narrower than the pre-existing blind-overwrite window this feature
  replaces — but it means the two-concurrent-PUTs test below is
  deterministic only if the requests are sent in strict sequence, not
  fired truly simultaneously.
- A document with no local unsaved changes never calls `save()` (it
  early-returns when `content === originalContent`), so a remote
  change is never detected until the next local edit triggers a save
  attempt. This is a deliberate consequence of deferring periodic
  polling, not an oversight.

## Testing

- Live verification (Playwright), Part A: open via toolbar button,
  open via hover button in the editor pane (mouse over a table's line
  range shows the button; moving away hides it), click-to-select +
  type-to-edit a cell, Tab/Enter/Shift+Enter navigation moving and
  committing across cells including at the grid's edges, Ctrl/Cmd+C
  range copy after a click+drag selection (both before and after
  navigating with Tab/Enter), Escape canceling a cell's edit without
  closing the dialog vs. closing the dialog when no cell is editing,
  confirming Tab cannot leave the dialog while it is open (focus-trap
  check), `::backdrop` click and Done both closing correctly, "Insert
  table" opening the dialog immediately for a new table.
- Live verification, Part B: two PUTs sent in strict sequence to the
  same file with different `expectedModifiedTime` values, confirming
  the first succeeds and the second returns `409` (per the
  non-atomicity note above, this is not meaningful as a truly
  simultaneous test); confirming a subsequent `force: true` PUT
  succeeds and updates `lastKnownModifiedTime` correctly; confirming
  autosave does not fire again until the conflict is resolved;
  confirming a rename does not cause the next autosave to
  false-conflict; confirming two rapid overlapping `save()` triggers
  (e.g. typing then immediately hitting Ctrl+S) do not conflict
  against each other; confirming a conflict detected while a table
  modal session is open opens the conflict dialog on top and correctly
  returns control afterward.
- Regression check: `#card-pane` (schema-card) and standalone CSV/TSV
  `#table-pane` layouts and save behavior unaffected — both already
  bypass the modal/session code paths entirely by construction.
