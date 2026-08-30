# CSV/TSV Table Editor + Inline Markdown Table Editing — Design

Version: 1 (2026-08-30)

## Problem

FlyHub Simple Editor currently shows every non-markdown, non-schema-card file
as raw text. CSV and TSV files are tabular data and are painful to read or
edit as raw text: no column alignment, no search/filter, no safe way to add
or remove a row or column, no bulk paste from a spreadsheet.

Separately, the existing markdown editor already supports inserting GFM
tables (`Table` extension from `@lezer/markdown`, `insertTable()` in
`main.js`), but editing an existing table means hand-editing pipe-delimited
text and manually keeping columns aligned.

This feature adds a shared, reusable table-grid component that:

1. Renders whole CSV/TSV files as an editable, searchable, filterable table.
2. Lets a user edit an existing (or newly inserted) table inside a markdown
   document as the same kind of grid, splicing the result back into the
   document as GFM markdown-table text.

## Scope (v1)

In scope:

- File formats: `.csv`, `.tsv` (delimiter is the only difference).
- Row operations: add, delete, copy (single row and multi-row via block
  copy/paste).
- Column operations: add, delete, rename, reorder.
- Cell operations: edit, copy/paste a single cell.
- Block paste from clipboard (tab/newline-separated data, e.g. pasted from
  Google Sheets or Excel) into a selected range of cells/rows.
- Search and filter across the grid.
- Comfortable performance up to 1000 rows (virtualized rendering). This
  number is a deliberately simple, adjustable starting point, not a
  measured limit — it can move once real files are tried against it. Above
  it, the file falls back to text-only view with a notice — no table-grid
  mode.
- Inline editing of a markdown table via an explicit "Edit as grid" action,
  and grid-first authoring when inserting a new table via the existing
  "Insert table" button.

Out of scope (deferred, no design work done here):

- JSON-array-of-objects and YAML-list-of-objects as table-editable formats.
- A dedicated "New CSV file" creation button (standalone CSV files are
  assumed to already exist in Drive or be created externally; only the
  markdown "insert new table" path needs first-class creation).
- Always-live WYSIWYG table rendering in the markdown editor (tables always
  shown as an interactive grid, no raw/grid toggle). This is a plausible v2
  evolution once the core grid + adapters exist, not attempted now.
- Simultaneous editing of a markdown table's raw text and its grid view at
  the same time — v1 blocks raw-text edits to the table's text range while
  a grid session for that table is open.

## New dependencies

Three new npm packages, all MIT-licensed, all actively maintained (checked
2026-08-30):

- `tabulator-tables` (v6.5.2, released ~2 months prior to this writing) —
  the interactive grid engine: virtualized rendering, in-place cell editing,
  column management (add/remove/reorder via API), filtering, and a built-in
  clipboard module that parses tab/newline-delimited paste blocks (the exact
  shape produced by copying a range out of Excel or Google Sheets).
- `papaparse` — CSV/TSV parsing and serialization, handling quoting,
  embedded commas/newlines, and escaped quotes correctly. Used with a
  configurable delimiter so the same functions serve both `.csv` and `.tsv`.
- `markdown-table` — tiny, from the unified/remark ecosystem, turns an array
  of row arrays into aligned GFM pipe-table text. Used only for writing;
  reading an existing table reuses the `@lezer/markdown` `Table` syntax tree
  already loaded by the markdown editor, so no new parsing dependency is
  needed for the read side.

Unlike the YAML contact-card editor, none of these formats carry comments or
free-form formatting worth preserving across an edit. There is no
diff/apply round-trip machinery here (no equivalent of `cardDiff.js` /
`cardDocument.js`): every edit fully re-serializes the table to text. This
is a deliberate simplification, not an oversight.

## Components

- `public/src/tableGrid.js` — thin wrapper around Tabulator.
  `mountTableGrid(container, initialRows, initialColumns, onDataChanged)`
  returns `{ grid, loadData(rows, columns), getData() }`. Knows nothing
  about CSV or markdown; operates purely on `columns: string[]` (display
  names, in order) and `rows: string[][]` (each row is an array of cell
  strings, index-aligned with `columns`). Rows are positional rather than
  keyed by column name specifically so that renaming a column cannot
  silently disconnect existing cell data from its column — Tabulator's own
  data model is field-keyed, so the wrapper assigns stable internal field
  ids (`col0`, `col1`, ...) at mount time, independent of `columns`'
  display order or text, and translates to/from the positional
  `string[][]` shape at the public boundary.
- `public/src/tableFormats/csv.js` — `parseCsv(text, delimiter)` returns
  `{ columns: string[], rows: string[][] }` (first row becomes `columns`,
  the rest become `rows`, both parsed via `papaparse` in array mode, not
  its object/`header: true` mode, precisely to keep the positional shape
  above). `serializeCsv(rows, columns, delimiter)` does the reverse. The
  same module serves `.csv` (delimiter `,`) and `.tsv` (delimiter `\t`).
- `public/src/tableFormats/markdownTable.js` —
  `readTableAtCursor(view, pos)`: walks the CodeMirror syntax tree
  (`@lezer/markdown`'s GFM table node types — the exact node names are
  confirmed empirically in Task 3 of the implementation plan rather than
  assumed) around a document position and returns `{ from, to, rows:
  string[][], columns: string[] }` for the enclosing table, or `null` if
  `pos` is not inside a table. `serializeMarkdownTable(rows, columns)`:
  renders aligned GFM table text via `markdown-table`, which natively
  consumes a `string[][]` (header row followed by body rows).
- `public/editor.html` — new `#table-pane` (sibling of `#preview-pane` and
  `#card-pane`), a toolbar button/menu item "Edit as grid" alongside the
  existing "Insert table" button.
- `public/style.css` — `#table-pane` styling, reusing the Material-leaning
  visual language already established for `#card-pane` (flat inputs, left
  alignment, icon actions), with minimal overrides on top of Tabulator's own
  theme.
- `public/src/main.js` — extends `fileKind` with a `'table'` value for
  `.csv`/`.tsv` files (detected by extension/mimeType, mirroring the
  existing `isMarkdownFile` check), plus new logic for the markdown-inline
  grid session (does not change `fileKind`; it is a transient overlay, not a
  new persistent mode).

## Data flow: standalone CSV/TSV file

1. **Open**: `loadFile()` classifies `fileKind = 'table'` for `.csv`/`.tsv`.
   `#table-pane` replaces `#preview-pane` in the layout (same pattern as
   `schema-card`). `parseCsv(rawText, delimiter)` produces `{ columns, rows
   }` (first row is headers); `mountTableGrid` renders it.
2. **Edit**: any Tabulator change (cell, row, column, block paste) fires
   `onDataChanged(rows, columns)`, which calls `serializeCsv(rows, columns,
   delimiter)` and writes the result into the (hidden, in this mode) source
   CodeMirror document via the same `view.dispatch({ changes: {...} })`
   mechanism the contact-card editor uses. The CodeMirror document remains
   the single source of truth that autosave watches — no separate autosave
   path is needed.
3. **Raw-toggle**: reuses the existing raw/grid toggle pattern from the
   card editor. Switching to raw shows the CSV text; switching back to grid
   re-parses from scratch and calls `loadData()` — no diffing, since there
   is nothing format-specific to lose.
4. **History restore**: a restored revision's text is re-parsed and the grid
   reloaded, same pattern as the card editor's history integration.
5. **Row-count guard**: if `parseCsv` yields more than 1000 rows,
   `#table-pane` is not mounted; the file stays in plain text view with a
   notice explaining why.

## Data flow: inline markdown table

1. **New table**: the existing "Insert table" flow (size picker) inserts
   the raw skeleton as today, then immediately opens `#table-pane` seeded
   with that table's (empty) rows/columns for grid-first data entry.
2. **Existing table**: a new "Edit as grid" action is enabled only when the
   cursor is inside a GFM table. A CodeMirror `updateListener` extension
   re-runs `readTableAtCursor(view, selection.main.head)` on every selection
   change and toggles the button's `disabled` state based on whether it
   returns non-null. Clicking it calls `readTableAtCursor(view, pos)` to
   get `{ from, to, rows, columns }`, stores `from`/`to`, and mounts
   `#table-pane` with that data.
3. **While the grid session is open**: the CodeMirror editor pane stays
   visible (split view, as today), but the `[from, to]` text range is made
   read-only to prevent the raw text and the grid from being edited out of
   sync at the same time. This is a deliberate simplicity choice over
   bidirectional sync.
4. **On each grid change**: `serializeMarkdownTable(rows, columns)`
   produces new table text; a single CodeMirror transaction replaces the
   current `[from, to]` range, and `to` is updated to the end of the newly
   inserted text (the table's text length changes as rows/columns change).
5. **Closing the session** (explicit "Done" action) lifts the read-only
   range restriction; the raw editor becomes fully editable again.

## Error handling and edge cases

- **Malformed CSV/TSV** (unbalanced quotes, ragged rows): `papaparse`
  reports errors alongside partial data. The file still opens in grid mode
  with a warning banner (same visual treatment as an invalid-YAML warning
  in the card editor), rather than refusing to open.
- **Uneven column counts** across rows (CSV or markdown): padded to the
  file's maximum column count with empty cells.
- **Oversized files**: see the row-count guard above — falls back to
  text-only, no partial/degraded grid.
- **Cursor moves after opening a markdown grid session**: irrelevant to the
  session, which is anchored to the `from`/`to` captured at open time, not
  to the live cursor position.
- **Autosave**: no new logic needed; every grid edit already produces a
  CodeMirror document change, which the existing autosave watcher picks up
  the same way it does for hand-typed edits.

## Testing

- Unit tests (`node --test`, matching the project's existing convention):
  - `csv.js`: round-trip parse/serialize, quoting, embedded commas and
    newlines, delimiter switching for TSV.
  - `markdownTable.js`: `serializeMarkdownTable` alignment/padding
    behavior; `readTableAtCursor` position resolution, including edge cases
    (cursor at a table boundary, multiple tables in one document, cursor
    outside any table returning `null`).
- `tableGrid.js` is a thin wrapper and is exercised indirectly through
  `main.js` integration and live browser verification, not unit-tested
  against Tabulator internals directly (matching how `cardForm.js` was
  treated for the contact-card editor).
- Live verification (Playwright or the claudecodebrowser MCP tooling,
  matching the pattern used throughout the contact-card work): open a real
  CSV, edit a cell/row/column, paste a clipboard block, confirm
  serialization; separately, open a markdown file with a table, use "Edit
  as grid", change data, confirm the text range is replaced correctly.
