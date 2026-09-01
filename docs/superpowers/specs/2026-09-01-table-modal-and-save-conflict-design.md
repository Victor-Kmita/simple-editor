# Inline Markdown Table Editing: Modal Redesign + Save-Conflict Detection — Design

Version: 1 (2026-09-01)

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
  a `409` conflict response, a global conflict banner with
  reload/force-save actions, pausing autosave on conflict.

Out of scope (deferred, no design work done here):

- Standalone CSV/TSV full-file table editing — unaffected. There is
  no split with a separate source view in that mode, so none of the
  problems this spec addresses apply to it.
- Real-time collaborative auto-merge and periodic (every-minute)
  change polling — explicitly deferred by the user to a later
  iteration once basic conflict detection is in place.
- A diff view of what changed when a conflict is detected — the
  conflict banner offers reload-or-overwrite only, no merge UI.
- File locking (Drive `contentRestrictions`) — considered during
  brainstorming as an alternative to optimistic concurrency, rejected
  as heavier than this app's usage pattern warrants.

## Part A: Modal-based table editing

### Components

- `public/src/main.js`: `openMarkdownTableSession(from, to, columns,
  rows)` now creates/shows a modal overlay (new DOM structure, not
  `#table-pane`/split layout) and mounts the grid inside it via the
  existing `mountTableGrid`. `closeMarkdownTableSession()` calls
  `grid.destroy()` and hides the modal. The `applyLayout()` branch
  added for the split-session fix (commit `041728e`) is removed
  entirely, along with `tableSessionGuard` (the `changeFilter`
  extension) and `tableSessionRangeTracker` (the `mapPos`-based
  extension) — both become unnecessary once the modal structurally
  prevents any edit to the background document while a session is
  open. The `#mode-btn` disable/enable pair tied to session state is
  also removed: disabling it was only needed to prevent switching away
  from split view mid-session, and the modal makes that moot (the mode
  button sits behind the backdrop like every other toolbar control).
- A new CodeMirror `ViewPlugin` (in `main.js` or a small new module,
  implementer's choice) tracks mouse position over the editor's
  content DOM (`mousemove`), resolves the position to the syntax tree
  via the same `@lezer/markdown` `Table` node lookup `readTableAtCursor`
  already uses, and shows/hides a floating "Edit as grid" button
  positioned via `view.coordsAtPos(tableFrom)` when the mouse is over
  a table's line range. Clicking it behaves identically to the
  toolbar button: calls `readTableAtCursor` at that position and opens
  the session.
- `public/editor.html`: new modal markup — an overlay/backdrop element
  and a centered dialog container (fixed width with a `max-width`
  percentage, per the earlier design decision) that the grid mounts
  into. Replaces the `#table-pane` markup used for the inline-markdown
  case; `#table-pane` itself is kept for standalone CSV/TSV files,
  which are out of scope here.
- `public/style.css`: modal overlay/dialog styling (backdrop, centered
  dialog, max-width), plus styling for the new hover button in the
  editor pane.
- `public/src/tableGrid.js`: `editTriggerEvent` changes from
  `'dblclick'` to a click-selects/type-replaces model (Google
  Sheets-style): a single click selects a cell without opening a text
  input; typing any character starts editing and replaces the cell's
  content; `Tab`/`Shift+Tab`/`Enter`/`Shift+Enter` (Tabulator's
  built-in navigation keybindings during edit) move the active cell
  and commit the edit. The exact Tabulator configuration to achieve
  "click selects, typing replaces" (likely `editTriggerEvent: 'focus'`
  combined with an editor that itself clears/replaces on the first
  keystroke, or a custom minimal wrapper around Tabulator's built-in
  editors) must be verified empirically against the installed
  Tabulator v6.5.2 source before being assumed, exactly as the
  original dblclick-for-copy-reachability tuning was. Ctrl/Cmd+C
  range-copy must be re-verified after the change (click+drag for a
  multi-cell range must still produce a selectable range, not
  immediately edit the first cell touched).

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
4. **Modal open**: full-viewport backdrop, centered dialog, focus
   trapped inside (first focusable element in the grid receives focus;
   Tab cannot leave the dialog). Background content, including the
   toolbar, is behind the backdrop and not interactive.
5. **Editing**: every grid change (cell edit, row/column add/delete,
   paste) calls `serializeMarkdownTable(rows, columns)` and dispatches
   one CodeMirror transaction replacing `[from, to)` with the new
   text; `to` is then set to `from + newText.length` (plain arithmetic
   on JS string length — CodeMirror positions are UTF-16 code-unit
   offsets, the same unit `.length` uses, so this is correct for
   Unicode content including surrogate-pair characters without special
   handling). No `mapPos` is needed because this is the only writer
   touching that range for the duration of the session.
6. **Closing**: triggered by the Done button, a click on the backdrop,
   or Escape — but only when no Tabulator cell is currently in an
   active edit state (checked before treating Escape as "close"; if a
   cell is being edited, Escape is left to Tabulator's own default
   behavior of canceling that cell's edit). Closing calls
   `grid.destroy()`, hides the modal, and returns focus to the
   CodeMirror editor immediately after the table's new end position.

### Resolved side effects

Because the modal blocks all interaction with the background document
structurally (focus trap + backdrop), two limitations noted as
deliberately deferred in the original feature are resolved as a side
effect, not through new code:

- Ctrl/Cmd+Z bypassing the read-only guard: moot, since CodeMirror's
  content DOM never has focus while the modal is open, so its keymap
  (including undo) never receives the keystroke.
- Bold/heading toolbar buttons being silent no-ops during a session:
  moot, since those buttons sit behind the backdrop and are not
  clickable while a session is open.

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
  conflict) and shows a global conflict banner, rendered with a
  z-index above the table modal so it remains visible even during an
  open session.
- Conflict banner UI: "Файл змінили в іншому місці." with two actions:
  **Перезавантажити** (discards local unsaved changes, calls
  `reloadFromDrive()`-equivalent logic, closing any open table session
  first per the error-handling rule above) and **Зберегти поверх**
  (retries the PUT with `force: true`, then resumes normal autosave
  once it succeeds).

### Data flow

1. Open: GET returns `content` and `modifiedTime`; client stores both.
2. Edit: unchanged: any document change schedules `save()` via the
   existing autosave timer.
3. Save: PUT includes `expectedModifiedTime`. Server compares against
   the metadata it already fetches. Match → write proceeds, response
   includes new `modifiedTime`, client updates its stored value.
   Mismatch → `409`, no write, autosave paused, banner shown.
4. Conflict resolution: user picks reload (destructive to local
   changes, explicit trade-off stated in the banner copy) or force
   save (destructive to the *other* writer's changes — this is
   accepted as correct behavior for this iteration; real merging is
   the deferred future work).

### Error handling

- A `force: true` save still updates `lastKnownModifiedTime` from the
  response on success, so a subsequent normal save doesn't immediately
  re-trigger a conflict against its own just-written state.
- If the reload itself fails (network error), the banner stays up
  rather than silently clearing, so the user isn't left thinking the
  conflict was resolved when it wasn't.

## Testing

- Live verification (Playwright), Part A: open via toolbar button,
  open via hover button in the editor pane (mouse over a table's line
  range shows the button; moving away hides it), click-to-select +
  type-to-edit a cell, Tab/Enter navigation moving and committing
  across cells, Ctrl/Cmd+C range copy after a click+drag selection,
  Escape exiting a cell's edit vs. closing the modal when no cell is
  editing, backdrop click and Done both closing correctly, "Insert
  table" opening the modal immediately for a new table.
- Live verification, Part B: two concurrent PUTs to the same file with
  different `expectedModifiedTime` values, confirming the first
  succeeds and the second returns `409`; confirming a subsequent
  `force: true` PUT succeeds and updates `lastKnownModifiedTime`
  correctly; confirming autosave does not fire again until the
  conflict is resolved.
- Regression check: `#card-pane` (schema-card) and standalone CSV/TSV
  `#table-pane` layouts and save behavior unaffected — both already
  bypass the modal/session code paths entirely by construction.
