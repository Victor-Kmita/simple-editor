# CSV/TSV Table Editor + Inline Markdown Table Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users view and edit CSV/TSV files as an interactive, searchable, filterable grid instead of raw text, and edit GFM tables inside markdown files the same way, splicing edits back into the document as text.

**Architecture:** One reusable Tabulator-based grid module (`tableGrid.js`) operates on a format-neutral `{ columns: string[], rows: string[][] }` shape. Two small format adapters convert to/from that shape: `tableFormats/csv.js` (papaparse, used for both `.csv` and `.tsv`) and `tableFormats/markdownTable.js` (reads via the already-loaded `@lezer/markdown` GFM table syntax tree, writes via the `markdown-table` package). `main.js` wires the grid into a new `#table-pane` for standalone CSV/TSV files (mirroring the existing `#card-pane` schema-card integration) and into a transient "edit this table as a grid" session for markdown tables, anchored to a text range that gets replaced on each grid change.

**Tech Stack:** Vanilla JS, CodeMirror 6 (already in the project), Tabulator (`tabulator-tables`, new), `papaparse` (new), `markdown-table` (new), Node's built-in `node:test` for unit tests.

**Spec:** `docs/superpowers/specs/2026-08-30-csv-table-editor-design.md`

## Global Constraints

- Row limit: a CSV/TSV file with more than 1000 data rows does not mount the grid; it stays in plain text view with a notice. This number is a simple, adjustable starting point, not a measured limit.
- No diff/apply round-trip machinery for this feature. CSV/TSV and markdown tables carry no comments or free-form formatting worth preserving — every edit fully re-serializes to text, unlike the YAML contact-card editor's `cardDiff.js`/`cardDocument.js`.
- The canonical data shape crossing every module boundary in this feature is `{ columns: string[], rows: string[][] }` — rows are arrays of cell strings, index-aligned with `columns`, never objects keyed by column name. This is deliberate: it keeps a column rename from disconnecting existing cell data from its column.
- New npm dependencies: `tabulator-tables`, `papaparse`, `markdown-table` — all MIT-licensed. Do not substitute other libraries without checking with the owner first.
- Follow the project's existing file/module conventions: ES modules, `node --test` for unit tests (bare invocation — relies on Node's own recursive `*.test.mjs` discovery from the CWD, not a glob pattern), CSS custom properties already defined in `public/style.css`'s `:root` (`--accent`, `--text-1`, `--text-2`, `--text-3`, `--border-1`, `--border-2`, `--surface`, `--error`, `--hover-1`, `--accent-soft`) rather than new hardcoded colors.
- Match the visual language already established for `#card-pane` in the contact-card feature: left-aligned, flat Material-leaning inputs, icon-only action buttons with `aria-label`/`title`, no heavy nested borders.

---

### Task 1: Add new dependencies

**Files:**
- Modify: `package.json`

**Interfaces:**
- Produces: `tabulator-tables`, `papaparse`, `markdown-table` importable from any `public/src/**` module (bundled by esbuild, same as `@json-editor/json-editor` and `yaml` already are).

- [ ] **Step 1: Install the packages**

Run: `npm install tabulator-tables papaparse markdown-table`

Expected: `package.json`'s `dependencies` gains three new entries (exact installed versions, caret-ranged, matching the style of existing entries like `"@json-editor/json-editor": "^2.17.2"`), and `package-lock.json` updates.

- [ ] **Step 2: Verify the build still succeeds**

Run: `npm run build`

Expected: `esbuild build complete`, no errors. This only proves the bundler can resolve the new packages — nothing imports them yet.

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "Add tabulator-tables, papaparse, markdown-table dependencies"
```

---

### Task 2: CSV/TSV parse and serialize

**Files:**
- Create: `public/src/tableFormats/csv.js`
- Test: `public/src/tableFormats/csv.test.mjs`

**Interfaces:**
- Consumes: `Papa` default export from `papaparse` (installed in Task 1).
- Produces: `parseCsv(text, delimiter)` returning `{ columns: string[], rows: string[][], errors: Array<{ row: number, message: string }> }`. `serializeCsv(rows, columns, delimiter)` returning a `string`. Both are used by `main.js` in Task 8 and tested standalone here.

- [ ] **Step 1: Write the failing tests**

```js
// public/src/tableFormats/csv.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, serializeCsv } from './csv.js';

test('parses a simple CSV into columns and positional rows', () => {
  const result = parseCsv('Name,Email\nAda,ada@example.com\nGrace,grace@example.com\n', ',');
  assert.deepEqual(result.columns, ['Name', 'Email']);
  assert.deepEqual(result.rows, [
    ['Ada', 'ada@example.com'],
    ['Grace', 'grace@example.com'],
  ]);
  assert.deepEqual(result.errors, []);
});

test('parses TSV using a tab delimiter', () => {
  const result = parseCsv('Name\tEmail\nAda\tada@example.com\n', '\t');
  assert.deepEqual(result.columns, ['Name', 'Email']);
  assert.deepEqual(result.rows, [['Ada', 'ada@example.com']]);
});

test('handles quoted fields with embedded commas and newlines', () => {
  const text = 'Name,Note\n"Ada, Countess","Line one\nLine two"\n';
  const result = parseCsv(text, ',');
  assert.deepEqual(result.rows, [['Ada, Countess', 'Line one\nLine two']]);
});

test('pads ragged rows to the header column count with empty cells', () => {
  const result = parseCsv('A,B,C\n1,2\n3,4,5,6\n', ',');
  assert.deepEqual(result.columns, ['A', 'B', 'C']);
  assert.deepEqual(result.rows, [
    ['1', '2', ''],
    ['3', '4', '5'],
  ]);
});

test('treats a header-only (zero data rows) file as valid with no rows', () => {
  const result = parseCsv('A,B\n', ',');
  assert.deepEqual(result.columns, ['A', 'B']);
  assert.deepEqual(result.rows, []);
});

test('reports parse errors without throwing, still returning best-effort data', () => {
  const result = parseCsv('A,B\n"unterminated,x\n', ',');
  assert.ok(result.errors.length > 0);
});

test('serializeCsv round-trips a simple table', () => {
  const csv = serializeCsv([['Ada', 'ada@example.com']], ['Name', 'Email'], ',');
  const reparsed = parseCsv(csv, ',');
  assert.deepEqual(reparsed.columns, ['Name', 'Email']);
  assert.deepEqual(reparsed.rows, [['Ada', 'ada@example.com']]);
});

test('serializeCsv quotes a value containing the delimiter', () => {
  const csv = serializeCsv([['Ada, Countess', 'x']], ['Name', 'Note'], ',');
  assert.match(csv, /"Ada, Countess"/);
});

test('serializeCsv uses a tab delimiter for TSV', () => {
  const tsv = serializeCsv([['Ada', 'a@b.com']], ['Name', 'Email'], '\t');
  assert.equal(tsv.split('\n')[0], 'Name\tEmail');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test public/src/tableFormats/csv.test.mjs`
Expected: FAIL — `csv.js` does not exist yet.

- [ ] **Step 3: Implement `csv.js`**

```js
// public/src/tableFormats/csv.js
import Papa from 'papaparse';

export function parseCsv(text, delimiter) {
  const result = Papa.parse(text, { delimiter, skipEmptyLines: true });
  const [header = [], ...body] = result.data;
  const columnCount = header.length;
  const rows = body.map((row) => {
    const padded = row.slice(0, columnCount);
    while (padded.length < columnCount) padded.push('');
    return padded;
  });
  const errors = result.errors.map((e) => ({ row: e.row, message: e.message }));
  return { columns: header, rows, errors };
}

export function serializeCsv(rows, columns, delimiter) {
  return Papa.unparse({ fields: columns, data: rows }, { delimiter });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test public/src/tableFormats/csv.test.mjs`
Expected: PASS, all 9 tests.

- [ ] **Step 5: Commit**

```bash
git add public/src/tableFormats/csv.js public/src/tableFormats/csv.test.mjs
git commit -m "Add CSV/TSV parse and serialize with positional row shape"
```

---

### Task 3: Markdown GFM table read and serialize

**Files:**
- Create: `public/src/tableFormats/markdownTable.js`
- Test: `public/src/tableFormats/markdownTable.test.mjs`

**Interfaces:**
- Consumes: `EditorView`/`EditorState` from `@codemirror/view`/`@codemirror/state` (already a project dependency), `syntaxTree` from `@codemirror/language` (already a transitive dependency of `@codemirror/lang-markdown`; add an explicit `import` — check it resolves via `npm run build` in Step 2 below, it does not need a new `package.json` entry since `@codemirror/language` is already installed as a dependency of `@codemirror/lang-markdown`), `markdown` from `@codemirror/lang-markdown` with the `Table` extension from `@lezer/markdown` (both already used in `main.js`).
- Produces: `readTableAtCursor(view, pos)` returning `{ from: number, to: number, columns: string[], rows: string[][] } | null`. `serializeMarkdownTable(rows, columns)` returning a `string`. Used by `main.js` in Tasks 9 and 10.

- [ ] **Step 1: Discover the real GFM table syntax tree node names**

Before writing the parser, confirm the exact node type names the `Table` extension from `@lezer/markdown` actually produces — do not assume names from memory. Write a throwaway Node script (not committed) that builds a minimal `EditorState` with the markdown/Table extensions over a sample table string, walks `syntaxTree(state).cursor()` from position 0, and logs each node's `.name` and `.from`/`.to` as it descends. Example sample text:

```
| Name | Email |
| --- | --- |
| Ada | ada@example.com |
```

Run this script with `node --experimental-vm-modules` or via a tiny esbuild-bundled entry point (the project's existing `esbuild.config.js` / `harness-build.mjs` pattern used in earlier CSS work is a reasonable template — check recent git history under `public/src/` for how prior throwaway harnesses in this repo bundled CodeMirror for a standalone Node/Playwright run). Record the observed node names (expected to include something table-, table-row-, and table-cell-shaped) — use exactly those names in Step 3's implementation, and delete the throwaway script before committing.

- [ ] **Step 2: Write the failing tests**

Use the real node names discovered in Step 1 in place of `<TABLE_NODE>` etc. below — do not commit the placeholder angle-bracket names, they exist only to mark "fill in from Step 1's discovery" for whoever writes this task.

```js
// public/src/tableFormats/markdownTable.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
import { Table } from '@lezer/markdown';
import { readTableAtCursor, serializeMarkdownTable } from './markdownTable.js';

function stateFor(doc) {
  return EditorState.create({ doc, extensions: [markdown({ extensions: [Table] })] });
}

test('reads a table when the cursor is inside it', () => {
  const doc = '| Name | Email |\n| --- | --- |\n| Ada | ada@example.com |\n';
  const state = stateFor(doc);
  const result = readTableAtCursor({ state }, 20); // a position inside the table
  assert.ok(result);
  assert.deepEqual(result.columns, ['Name', 'Email']);
  assert.deepEqual(result.rows, [['Ada', 'ada@example.com']]);
  assert.equal(doc.slice(result.from, result.to).includes('Ada'), true);
});

test('returns null when the cursor is outside any table', () => {
  const doc = 'Some paragraph text.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n';
  const state = stateFor(doc);
  const result = readTableAtCursor({ state }, 5);
  assert.equal(result, null);
});

test('resolves the correct table when a document has more than one', () => {
  const doc = '| A | B |\n| --- | --- |\n| 1 | 2 |\n\n| C | D |\n| --- | --- |\n| 3 | 4 |\n';
  const state = stateFor(doc);
  const secondTableStart = doc.indexOf('| C | D |');
  const result = readTableAtCursor({ state }, secondTableStart + 2);
  assert.deepEqual(result.columns, ['C', 'D']);
});

test('serializeMarkdownTable renders an aligned GFM table', () => {
  const text = serializeMarkdownTable([['Ada', 'ada@example.com']], ['Name', 'Email']);
  const lines = text.trim().split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /Name/);
  assert.match(lines[1], /---/);
  assert.match(lines[2], /Ada/);
});

test('serializeMarkdownTable pads uneven rows to the column count', () => {
  const text = serializeMarkdownTable([['A']], ['Col1', 'Col2']);
  const lines = text.trim().split('\n');
  assert.equal((lines[2].match(/\|/g) || []).length, 3);
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `node --test public/src/tableFormats/markdownTable.test.mjs`
Expected: FAIL — `markdownTable.js` does not exist yet.

- [ ] **Step 4: Implement `markdownTable.js`**

Use `syntaxTree(state)` (import from `@codemirror/language`) with the real node names from Step 1. Sketch (fill in the real node name constants from Step 1's discovery in place of the placeholders shown):

```js
// public/src/tableFormats/markdownTable.js
import { syntaxTree } from '@codemirror/language';
import { markdownTable } from 'markdown-table';

const TABLE_NODE = /* real node name from Step 1, e.g. 'Table' */ 'Table';
const ROW_NODE = /* real node name from Step 1 */ 'TableRow';
const CELL_NODE = /* real node name from Step 1 */ 'TableCell';

export function readTableAtCursor(view, pos) {
  const tree = syntaxTree(view.state);
  let node = tree.resolveInner(pos, 0);
  while (node && node.name !== TABLE_NODE) node = node.parent;
  if (!node) return null;

  const doc = view.state.doc;
  const rowsOut = [];
  let cursor = node.cursor();
  cursor.firstChild();
  do {
    if (cursor.name !== ROW_NODE) continue;
    const cells = [];
    let cellCursor = cursor.node.cursor();
    cellCursor.firstChild();
    do {
      if (cellCursor.name === CELL_NODE) {
        cells.push(doc.sliceString(cellCursor.from, cellCursor.to).trim());
      }
    } while (cellCursor.nextSibling());
    rowsOut.push(cells);
  } while (cursor.nextSibling());

  const [columns, ...rows] = rowsOut;
  return { from: node.from, to: node.to, columns, rows };
}

export function serializeMarkdownTable(rows, columns) {
  return markdownTable([columns, ...rows]) + '\n';
}
```

Adjust the traversal once the real tree shape from Step 1 is known — in particular, confirm whether the delimiter row (`| --- | --- |`) appears as its own row that must be skipped, or is represented differently, and skip/handle it so `rowsOut` contains only the header row and real data rows.

- [ ] **Step 5: Run tests to verify they pass**

Run: `node --test public/src/tableFormats/markdownTable.test.mjs`
Expected: PASS, all 5 tests.

- [ ] **Step 6: Commit**

```bash
git add public/src/tableFormats/markdownTable.js public/src/tableFormats/markdownTable.test.mjs
git commit -m "Add markdown GFM table read (syntax tree) and serialize (markdown-table)"
```

---

### Task 4: Tabulator grid wrapper

**Files:**
- Create: `public/src/tableGrid.js`

**Interfaces:**
- Consumes: `TabulatorFull as Tabulator` from `tabulator-tables` (the `Full` build bundles the clipboard/filter/edit modules needed here — verify this import path against the installed version's docs/`node_modules/tabulator-tables/package.json` `exports` field, since Tabulator has shipped both a `Tabulator` core-only export and a `TabulatorFull` all-modules export across versions).
- Produces: `mountTableGrid(container, initialColumns, initialRows, onDataChanged)` returning `{ grid, loadData(columns, rows), getData(): { columns: string[], rows: string[][] } }`. `onDataChanged(columns, rows)` fires after any edit (cell, row add/delete, column add/delete/rename/reorder, clipboard paste). Consumed by `main.js` in Tasks 8, 9, 10.

This task has no automated tests (matching how `cardForm.js` was treated: a thin wrapper around a third-party UI library, verified live rather than unit-tested against the library's internals). Verification is a live harness, described in the steps below.

- [ ] **Step 1: Set up a live verification harness**

Follow the same throwaway-harness pattern used for the contact-card form's live verification earlier in this project (an esbuild-bundled entry point serving a real page over a local HTTP server, driven by Playwright or the claudecodebrowser MCP tooling) — mount `mountTableGrid` in a real browser with sample data (`columns: ['Name', 'Email']`, `rows: [['Ada', 'ada@example.com'], ['Grace', 'grace@example.com']]`) and confirm it renders a table before writing the real implementation. Delete the harness before committing this task.

- [ ] **Step 2: Implement the core mount with editable cells and row add/delete**

```js
// public/src/tableGrid.js
import { TabulatorFull as Tabulator } from 'tabulator-tables';

function toTabulatorColumns(columnTitles) {
  return columnTitles.map((title, i) => ({
    title,
    field: `col${i}`,
    editor: 'input',
  }));
}

function toTabulatorData(rows) {
  return rows.map((row) => {
    const obj = {};
    row.forEach((value, i) => { obj[`col${i}`] = value; });
    return obj;
  });
}

function fromTabulatorData(data, columnCount) {
  return data.map((obj) => Array.from({ length: columnCount }, (_, i) => obj[`col${i}`] ?? ''));
}

export function mountTableGrid(container, initialColumns, initialRows, onDataChanged) {
  let columns = initialColumns;

  const grid = new Tabulator(container, {
    data: toTabulatorData(initialRows),
    columns: toTabulatorColumns(columns),
    layout: 'fitDataFill',
    movableColumns: true,
    addRowPos: 'bottom',
    clipboard: true,
    clipboardPasteAction: 'insert',
  });

  function emitChange() {
    onDataChanged(columns, fromTabulatorData(grid.getData(), columns.length));
  }

  grid.on('cellEdited', emitChange);
  grid.on('rowAdded', emitChange);
  grid.on('rowDeleted', emitChange);
  grid.on('dataChanged', emitChange);

  return {
    grid,
    loadData(newColumns, newRows) {
      columns = newColumns;
      grid.setColumns(toTabulatorColumns(columns));
      grid.setData(toTabulatorData(newRows));
    },
    getData() {
      return { columns, rows: fromTabulatorData(grid.getData(), columns.length) };
    },
  };
}
```

Verify against the harness from Step 1: mount, edit a cell, confirm `onDataChanged` fires with the updated value in the right position.

- [ ] **Step 3: Add row add/delete UI**

Add a bottom toolbar row inside `container` (a sibling element below the Tabulator instance, not part of Tabulator itself) with two icon buttons: "Add row" (calls `grid.addRow({})`) and, for deleting, a per-row delete icon column — add a first `columns` entry of `{ formatter: 'buttonCross', width: 40, hozAlign: 'center', cellClick: (e, cell) => cell.getRow().delete() }` (Tabulator's built-in cross-button formatter; confirm this formatter name against the installed version's docs during the harness check, adjust if the installed version names it differently, e.g. a custom `formatter: () => '<svg ...>'` using the same inline-SVG icon-button approach already used in `cardForm.js`/`editor.html` if `buttonCross` is not available or does not match the app's icon style closely enough).

Verify against the harness: click "Add row", confirm a new empty row appears and `onDataChanged` fires; click a row's delete icon, confirm the row disappears and `onDataChanged` fires with one fewer row.

- [ ] **Step 4: Add column add/delete/rename/reorder**

- Reorder: already enabled by `movableColumns: true` from Step 2 — verify dragging a column header changes order in `getData()`'s returned `columns`/`rows`.
- Rename: add a `headerContextMenu` (or `headerMenu`, per the installed version's API — confirm the exact option name against the harness) item "Rename column" that prompts for a new title (`window.prompt`) and calls `column.updateDefinition({ title: newTitle })`, then updates the wrapper's `columns` array at that column's index and calls `emitChange()`.
- Add: a toolbar "Add column" icon button that prompts for a title, appends a new `col{N}` field to every row's data (empty string) and to `columns`, and calls `grid.setColumns(toTabulatorColumns(columns))` followed by `grid.setData(...)` with the updated data, then `emitChange()`.
- Delete: extend the rename context menu with a "Delete column" item that removes that column's index from `columns`, removes that field from every row via `fromTabulatorData`/`toTabulatorData` round-trip, and re-applies via `setColumns`/`setData`, then `emitChange()`.

Verify each of the four operations against the harness individually before moving on.

- [ ] **Step 5: Add search and filter**

Add a plain `<input type="search">` above the grid (inside `container`, a sibling of the Tabulator mount point) wired to `grid.setFilter([{ field: someField, type: 'like', value }])` across all current fields on every keystroke (build the filter array from `columns.map((_, i) => ({ field: `col${i}`, type: 'like', value: query }))`, and use `grid.setFilter(filterArray, ...)` with `type: 'or'` semantics if the installed Tabulator version's filter API supports combining fields with OR — confirm against the harness; if the installed version only supports AND-across-array by default, use `grid.setFilter((data) => columns.some((_, i) => String(data[`col${i}`] ?? '').toLowerCase().includes(query.toLowerCase())))`, a custom filter function, which Tabulator supports in every recent version).

Verify against the harness: typing a query that matches only one row's cell hides the other rows; clearing the query shows all rows again.

- [ ] **Step 6: Commit**

```bash
git add public/src/tableGrid.js
git commit -m "Add Tabulator-based table grid wrapper: edit, row/column ops, search/filter, clipboard paste"
```

---

### Task 5: `editor.html` markup for the table pane

**Files:**
- Modify: `public/editor.html`

**Interfaces:**
- Produces: `#table-pane` element (sibling of `#preview-pane` and `#card-pane` inside `#panes`), `#table-oversized-notice` element inside it for the row-limit fallback message, `#edit-table-btn` icon button in the toolbar (disabled by default) for the inline-markdown "Edit as grid" action. Consumed by `main.js` in Tasks 8–10.

- [ ] **Step 1: Add the toolbar button**

In the `table-btn` dropdown block (around the existing `#table-menu`), add a new standalone icon button right after that dropdown's closing `</div>`, matching the style of `#raw-toggle-btn`:

```html
<button id="edit-table-btn" class="icon-btn" title="Edit table as grid" aria-label="Edit table as grid" disabled>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2"/>
    <line x1="3" y1="10" x2="21" y2="10"/>
    <line x1="9" y1="10" x2="9" y2="20"/>
    <path d="M14 14l2 2 4-4" stroke-width="2.2"/>
  </svg>
</button>
```

This button starts `disabled` (not `style="display: none"` like `#new-card-btn`/`#raw-toggle-btn`) because, unlike those, it is relevant throughout normal markdown editing and just toggles enabled/disabled based on cursor position (wired in Task 9) — it should not disappear and reappear.

- [ ] **Step 2: Add the table pane**

Inside `#panes`, after the existing `<div id="card-pane"></div>`:

```html
<div id="table-pane">
  <div id="table-oversized-notice" class="hidden"></div>
  <div id="table-toolbar">
    <input id="table-search" type="search" placeholder="Search" />
    <button id="table-add-row-btn" class="icon-btn" title="Add row" aria-label="Add row">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <line x1="12" y1="5" x2="12" y2="19"/>
        <line x1="5" y1="12" x2="19" y2="12"/>
      </svg>
    </button>
    <button id="table-add-col-btn" class="icon-btn" title="Add column" aria-label="Add column">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <line x1="12" y1="5" x2="12" y2="19"/>
        <line x1="5" y1="12" x2="19" y2="12"/>
      </svg>
    </button>
    <button id="table-done-btn" class="filled-btn" style="display: none;">Done</button>
  </div>
  <div id="table-grid-mount"></div>
</div>
```

`#table-done-btn` is hidden by default and only shown during an inline-markdown grid session (Task 9) — for a standalone CSV/TSV file there is nothing to "finish", the grid IS the file. `#table-add-row-btn`/`#table-add-col-btn` are here (not inside `tableGrid.js`'s own DOM) so they share the app's existing `.icon-btn` styling automatically; `tableGrid.js`'s `mountTableGrid` in Task 4 mounts into `#table-grid-mount` specifically, one level down, so these toolbar controls are siblings of the grid, not children of it.

- [ ] **Step 3: Verify the file is still valid HTML and the app still loads**

Run: `npm run build && npm start` (or `npm run dev`), then open the app in a browser on an existing markdown file and confirm no console errors and the page renders as before (the new elements are inert until Tasks 8–10 wire them up).

- [ ] **Step 4: Commit**

```bash
git add public/editor.html
git commit -m "Add table-pane markup and Edit-as-grid toolbar button"
```

---

### Task 6: `style.css` for the table pane

**Files:**
- Modify: `public/style.css`

**Interfaces:**
- Consumes: existing `:root` custom properties (`--accent`, `--text-1`, `--text-2`, `--text-3`, `--border-1`, `--border-2`, `--surface`, `--error`, `--hover-1`, `--accent-soft`), the existing `.icon-btn`/`.filled-btn` classes.
- Produces: visual styling for `#table-pane`, `#table-toolbar`, `#table-oversized-notice`, and override rules for Tabulator's own generated markup (class names prefixed `tabulator-`) so the grid matches the app's flat, left-aligned, Material-leaning look already established for `#card-pane`.

- [ ] **Step 1: Add base layout rules**

```css
#table-pane {
  display: none; overflow: auto; padding: 24px 32px 24px 24px;
  flex: 1 1 auto; min-width: 0;
}
#table-toolbar {
  display: flex; align-items: center; gap: 8px; margin-bottom: 16px;
}
#table-search {
  flex: 0 1 240px; box-sizing: border-box; font: inherit; font-size: 0.9375rem;
  color: var(--text-1); background: transparent; border: none;
  border-bottom: 1px solid var(--border-1); padding: 6px 2px;
}
#table-search:focus { outline: none; border-bottom: 2px solid var(--accent); padding-bottom: 5px; }
#table-oversized-notice {
  color: var(--text-2); font-size: 0.875rem; padding: 16px 0;
}
#table-oversized-notice.hidden { display: none; }
```

- [ ] **Step 2: Override Tabulator's default theme**

Load the harness from Task 4 (or a fresh one) with real sample data, inspect the actual rendered class names Tabulator produces (`.tabulator`, `.tabulator-header`, `.tabulator-row`, `.tabulator-cell`, `.tabulator-col`, etc. — Tabulator's class naming has been stable across recent major versions, but confirm against the installed version rather than assuming), and add override rules removing Tabulator's default heavy borders/shadows in favor of the same flat/thin-divider look used for `#card-pane`:

```css
#table-pane .tabulator {
  border: none; background: transparent; font: inherit; font-size: 0.9375rem;
}
#table-pane .tabulator-header {
  background: transparent; border-bottom: 1px solid var(--border-1);
  color: var(--text-2); font-weight: 500;
}
#table-pane .tabulator-row {
  background: transparent; border-bottom: 1px solid var(--border-2);
}
#table-pane .tabulator-row:hover { background: var(--hover-1); }
#table-pane .tabulator-cell { border: none; }
#table-pane .tabulator-cell.tabulator-editing input {
  border: none; outline: none; font: inherit; color: var(--text-1);
}
```

Adjust selectors to match whatever the harness actually shows, the same way the card-form CSS work in this project iterated against real rendered output rather than assumed class names.

- [ ] **Step 3: Commit**

```bash
git add public/style.css
git commit -m "Style table-pane and override Tabulator's default theme to match the app"
```

---

### Task 7: Standalone CSV/TSV file wiring in `main.js`

**Files:**
- Modify: `public/src/main.js`

**Interfaces:**
- Consumes: `parseCsv`, `serializeCsv` from `./tableFormats/csv.js` (Task 2); `mountTableGrid` from `./tableGrid.js` (Task 4).
- Produces: `fileKind = 'table'` for `.csv`/`.tsv` files; extends `applyLayout()` and `loadFile()`.

- [ ] **Step 1: Add element references and a row-limit constant**

Near the top of `main.js`, alongside the existing `cardPaneEl`/`newCardBtn`/`rawToggleBtn` lookups:

```js
const tablePaneEl = document.getElementById('table-pane');
const tableGridMountEl = document.getElementById('table-grid-mount');
const tableOversizedNoticeEl = document.getElementById('table-oversized-notice');
const tableSearchInput = document.getElementById('table-search');
const tableAddRowBtn = document.getElementById('table-add-row-btn');
const tableAddColBtn = document.getElementById('table-add-col-btn');

const TABLE_ROW_LIMIT = 1000;
```

And add `import { parseCsv, serializeCsv } from './tableFormats/csv.js';` and `import { mountTableGrid } from './tableGrid.js';` to the top imports, next to the existing `parseCardFile`/`mountCardForm` imports.

Add `let tableEditor = null;` and `let currentTableDelimiter = null;` next to the existing `let cardEditor = null;`.

- [ ] **Step 2: Detect `.csv`/`.tsv` files in `loadFile()`**

In `loadFile()`, after the existing `fileKind = isMarkdownFile ? 'markdown' : 'other';` line and before the `schema-card` detection block, add:

```js
if (fileKind === 'other') {
  const lowerName = (file.name || '').toLowerCase();
  if (lowerName.endsWith('.csv') || file.mimeType === 'text/csv') {
    fileKind = 'table';
    currentTableDelimiter = ',';
  } else if (lowerName.endsWith('.tsv') || file.mimeType === 'text/tab-separated-values') {
    fileKind = 'table';
    currentTableDelimiter = '\t';
  }
}
```

(Keep the existing `parsedCard`/`schema-card` block as an `else if (fileKind === 'other')` after this, so a `.csv` file is never also probed as a schema card.)

- [ ] **Step 3: Mount the grid for `table` files**

After the existing `if (fileKind === 'schema-card') { cardEditor = mountCardForm(...) }` block near the end of `loadFile()` (right before `setDirty(false);`), add:

```js
if (fileKind === 'table') {
  const parsed = parseCsv(originalContent, currentTableDelimiter);
  if (parsed.rows.length > TABLE_ROW_LIMIT) {
    tableOversizedNoticeEl.textContent =
      `This file has ${parsed.rows.length} rows, over the ${TABLE_ROW_LIMIT}-row table-view limit. Showing plain text instead.`;
    tableOversizedNoticeEl.classList.remove('hidden');
    fileKind = 'other';
  } else {
    tableEditor = mountTableGrid(tableGridMountEl, parsed.columns, parsed.rows, (columns, rows) => {
      const text = serializeCsv(rows, columns, currentTableDelimiter);
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    });
    tableSearchInput.addEventListener('input', () => {
      tableEditor.grid.setFilter(
        (data) => Object.values(data).some((v) => String(v ?? '').toLowerCase().includes(tableSearchInput.value.toLowerCase()))
      );
    });
    tableAddRowBtn.addEventListener('click', () => tableEditor.grid.addRow({}));
    tableAddColBtn.addEventListener('click', () => {
      const title = window.prompt('New column name');
      if (!title) return;
      const { columns, rows } = tableEditor.getData();
      tableEditor.loadData([...columns, title], rows.map((r) => [...r, '']));
    });
  }
}
```

- [ ] **Step 4: Wire `applyLayout()` for `table` files, including the raw/grid toggle**

The design spec requires the CSV/TSV table view to support the same raw-text/grid toggle the contact-card editor already has, reusing the existing `#raw-toggle-btn` (not a second, table-specific button). In `applyLayout()`, add a branch before the existing `if (fileKind !== 'markdown')` fallback, mirroring the existing `schema-card` branch immediately above it:

```js
if (fileKind === 'table') {
  tablePaneEl.style.display = rawViewActive ? 'none' : 'block';
  editorPaneEl.style.display = rawViewActive ? '' : 'none';
  previewEl.style.display = 'none';
  dividerEl.style.display = 'none';
  editorPaneEl.style.flexBasis = '100%';
  return;
}
```

(`'block'`, not `''`, for the shown case — matching the fix the contact-card feature needed, since `#table-pane`'s own default CSS from Task 6 is `display: none`.)

Also update `loadFile()`'s existing block:

```js
if (fileKind === 'schema-card') {
  newCardBtn.style.display = '';
  rawToggleBtn.style.display = '';
}
```

to:

```js
if (fileKind === 'schema-card') {
  newCardBtn.style.display = '';
}
if (fileKind === 'schema-card' || fileKind === 'table') {
  rawToggleBtn.style.display = '';
}
```

`loadFile()`'s existing `if (fileKind !== 'markdown') applyLayout();` call already covers `'table'` since `'table' !== 'markdown'` — no change needed there.

- [ ] **Step 5: Generalize the raw-toggle click handler for `table` files**

The existing handler only knows about `schema-card`:

```js
rawToggleBtn.addEventListener('click', () => {
  if (rawViewActive) {
    const text = view.state.doc.toString();
    const reparsed = parseCardFile(currentFileName, undefined, text);
    if (reparsed) cardEditor.loadDocument(reparsed.doc);
  }
  rawViewActive = !rawViewActive;
  rawToggleBtn.classList.toggle('active', rawViewActive);
  applyLayout();
});
```

Change the inner branch to dispatch on `fileKind`:

```js
rawToggleBtn.addEventListener('click', () => {
  if (rawViewActive) {
    const text = view.state.doc.toString();
    if (fileKind === 'schema-card') {
      const reparsed = parseCardFile(currentFileName, undefined, text);
      if (reparsed) cardEditor.loadDocument(reparsed.doc);
    } else if (fileKind === 'table') {
      const reparsed = parseCsv(text, currentTableDelimiter);
      tableEditor.loadData(reparsed.columns, reparsed.rows);
    }
  }
  rawViewActive = !rawViewActive;
  rawToggleBtn.classList.toggle('active', rawViewActive);
  applyLayout();
});
```

This is "switching back to grid" per the spec — full re-parse from scratch via `loadData()`, no diffing, matching the CSV format's lack of anything format-specific to lose.

- [ ] **Step 6: Wire history-restore for `table` files**

`reloadFromDrive()` currently has a `schema-card`-only branch:

```js
if (fileKind === 'schema-card') {
  const parsedCard = parseCardFile(file.name, file.mimeType, file.content);
  if (parsedCard) {
    cardEditor.loadDocument(parsedCard.doc);
  } else {
    // The restored revision predates the kind: field or lost its shape —
    // fall back to raw text so the user isn't shown a stale/empty form.
    fileKind = 'other';
    rawViewActive = true;
    applyLayout();
  }
}
```

Add an analogous `table` branch after it:

```js
if (fileKind === 'table') {
  const reparsed = parseCsv(file.content, currentTableDelimiter);
  if (reparsed.rows.length <= TABLE_ROW_LIMIT) {
    tableEditor.loadData(reparsed.columns, reparsed.rows);
  } else {
    // The restored revision is larger than the row-view limit — fall back
    // to raw text rather than show a silently-truncated grid.
    fileKind = 'other';
    rawViewActive = true;
    applyLayout();
  }
}
```

- [ ] **Step 7: Manual verification**

Run: `npm run build && npm run dev`. Create a small `.csv` test file in a reachable Drive folder (e.g. `Name,Email\nAda,ada@example.com\nGrace,grace@example.com\n`), open it in the editor, and confirm: the grid renders with two rows; editing a cell updates the underlying document (check via the existing raw-text mechanisms, e.g. temporarily inspect `view.state.doc.toString()` in devtools); adding a row via the toolbar button works; the search box filters rows; save persists correctly to Drive; clicking the raw-toggle button shows the raw CSV text and toggling back re-renders the grid with current data; opening Version History and restoring an older revision reloads the grid with that revision's data.

- [ ] **Step 8: Commit**

```bash
git add public/src/main.js
git commit -m "Wire CSV/TSV file detection, table-grid mounting, raw-toggle, and history-restore into main.js"
```

---

### Task 8: Inline markdown table editing session

**Files:**
- Modify: `public/src/main.js`

**Interfaces:**
- Consumes: `readTableAtCursor`, `serializeMarkdownTable` from `./tableFormats/markdownTable.js` (Task 3); `mountTableGrid` from `./tableGrid.js` (Task 4); `#edit-table-btn`, `#table-done-btn` from Task 5.
- Produces: a working "Edit as grid" session for an existing markdown table.

- [ ] **Step 1: Add imports and session state**

Add `import { readTableAtCursor, serializeMarkdownTable } from './tableFormats/markdownTable.js';` to the top imports.

Add near the other `let` declarations:

```js
const editTableBtn = document.getElementById('edit-table-btn');
const tableDoneBtn = document.getElementById('table-done-btn');

let markdownTableSession = null; // { from, to } of the text range currently being grid-edited
let readOnlyRangeEffect = null; // set in Step 3
```

- [ ] **Step 2: Enable/disable `#edit-table-btn` based on cursor position**

In `loadFile()`, inside the `updateListener` (the existing `EditorView.updateListener.of((update) => { ... })` block), after the existing `if (update.docChanged) { ... }` body, add a cursor-position check that runs on every update (not gated by `docChanged`, since moving the cursor without typing must also update button state):

```js
if (fileKind === 'markdown' && !markdownTableSession) {
  const table = readTableAtCursor(view, update.state.selection.main.head);
  editTableBtn.disabled = !table;
}
```

(Guard on `fileKind === 'markdown'` since this button is irrelevant for `table`/`schema-card` files; guard on `!markdownTableSession` so the check does not fight with the read-only range set up in Step 3 while a session is already open.)

- [ ] **Step 3: Implement session open**

Add a function and wire the button:

```js
function openMarkdownTableSession(from, to, columns, rows) {
  markdownTableSession = { from, to };
  editTableBtn.disabled = true;
  modeBtn.disabled = true; // switching Plain/Markdown/Split/View mid-session would
                            // fight applyLayout()'s markdown branch, which knows
                            // nothing about the table pane it did not open
  tableDoneBtn.style.display = '';
  tablePaneEl.style.display = 'block';
  tableGridMountEl.innerHTML = '';

  tableEditor = mountTableGrid(tableGridMountEl, columns, rows, (newColumns, newRows) => {
    const text = serializeMarkdownTable(newRows, newColumns);
    const { from: sessionFrom, to: sessionTo } = markdownTableSession;
    view.dispatch({ changes: { from: sessionFrom, to: sessionTo, insert: text } });
    markdownTableSession = { from: sessionFrom, to: sessionFrom + text.length };
  });
}

editTableBtn.addEventListener('click', () => {
  const table = readTableAtCursor(view, view.state.selection.main.head);
  if (!table) return;
  openMarkdownTableSession(table.from, table.to, table.columns, table.rows);
});
```

- [ ] **Step 4: Make the session's text range read-only**

CodeMirror 6 has no single built-in "read-only range" primitive as simple as a boolean flag — use an `EditorState.transactionFilter` (or `EditorState.changeFilter`) extension that rejects any change overlapping `[markdownTableSession.from, markdownTableSession.to)` while a session is open. Add this as one of the extensions passed to `EditorState.create` in `loadFile()`'s markdown branch (`langExtensions.push(...)` alongside the existing `markdown(...)` and `liveMarkdownCompartment.of(...)` entries):

```js
const tableSessionGuard = EditorState.changeFilter.of((tr) => {
  if (!markdownTableSession) return true;
  const { from, to } = markdownTableSession;
  let allowed = true;
  tr.changes.iterChangedRanges((chFrom, chTo) => {
    if (chFrom < to && chTo > from) allowed = false;
  });
  return allowed;
});
```

and add `tableSessionGuard` to `langExtensions` only when `fileKind === 'markdown'` (it is a no-op — always returns `true` — until a session is open, so this is safe to always include for markdown files).

Note: the change made by `openMarkdownTableSession`'s own `onDataChanged` callback (Step 3) targets exactly this same range and must still be allowed to go through — confirm during manual verification (Step 6) that a grid edit isn't itself blocked by this filter. If it is (because the filter can't distinguish "the session's own replacement" from "a manual edit to the same range"), change the filter to compare `tr.annotation` — dispatch the session's own replacement with a distinguishing annotation (e.g. `Transaction.userEvent.of('table-session-sync')`) and have the filter allow changes carrying that annotation through unconditionally.

- [ ] **Step 5: Implement session close**

```js
tableDoneBtn.addEventListener('click', () => {
  markdownTableSession = null;
  modeBtn.disabled = false;
  tableDoneBtn.style.display = 'none';
  tablePaneEl.style.display = 'none';
  applyLayout();
  view.focus();
});
```

(`applyLayout()` restores the normal markdown split/plain/view layout since `fileKind` is still `'markdown'` and was never changed by this session.)

- [ ] **Step 6: Manual verification**

Run: `npm run build && npm run dev`. Open a markdown file, use "Insert table" to add a 2×2 table (this will start working end-to-end once Task 9 also lands, but the "Edit as grid" path on an *already-typed* table can be verified now by hand-typing a GFM table into the raw editor first). Place the cursor inside it, confirm `#edit-table-btn` becomes enabled; click it, confirm the grid pane opens with the table's data and the mode-menu button (`#mode-btn`) is now disabled; edit a cell, click "Done", confirm the raw markdown text was correctly replaced, the mode-menu button is enabled again, and `#edit-table-btn` re-enables when the cursor re-enters the table.

- [ ] **Step 7: Commit**

```bash
git add public/src/main.js
git commit -m "Add inline markdown table 'Edit as grid' session with a read-only source range"
```

---

### Task 9: Grid-first authoring for newly inserted tables

**Files:**
- Modify: `public/src/main.js`

**Interfaces:**
- Consumes: `openMarkdownTableSession` (Task 8, same file).
- Produces: the existing "Insert table" flow immediately opens a grid session for the new table.

- [ ] **Step 1: Extend `insertTable()`**

The existing `insertTable(cols, rows)` function (already in `main.js`) inserts raw text and moves the cursor. After its existing `view.dispatch(...)` call, add a call that computes the freshly-inserted table's range and opens a session on it:

```js
function insertTable(cols, rows) {
  if (!view) return;
  const headerCells = Array.from({ length: cols }, (_, i) => `Header ${i + 1}`);
  const lines = [
    `| ${headerCells.join(' | ')} |`,
    `|${' --- |'.repeat(cols)}`,
    ...Array.from({ length: rows }, () => `|${'   |'.repeat(cols)}`),
  ];
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const prefix = line.length ? '\n\n' : '';
  const insertText = `${prefix}${lines.join('\n')}\n`;
  const insertFrom = line.to;
  view.dispatch({
    changes: { from: insertFrom, insert: insertText },
    selection: { anchor: insertFrom + prefix.length + 2 },
  });
  view.focus();

  const tableFrom = insertFrom + prefix.length;
  const tableTo = tableFrom + lines.join('\n').length;
  const emptyRows = Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''));
  openMarkdownTableSession(tableFrom, tableTo, headerCells, emptyRows);
}
```

- [ ] **Step 2: Manual verification**

Run: `npm run build && npm run dev`. Open a markdown file, use "Insert table" with a chosen size, confirm the grid pane opens immediately (instead of leaving the user to hand-edit the inserted skeleton), fill in a couple of cells, click "Done", confirm the raw markdown now shows the filled-in data correctly formatted.

- [ ] **Step 3: Commit**

```bash
git add public/src/main.js
git commit -m "Open a grid session immediately after inserting a new markdown table"
```

---

### Task 10: Local end-to-end verification

**Files:** none (verification only; fix forward in the relevant task's files if something is broken, then re-verify).

- [ ] **Step 1: Run the full automated test suite**

Run: `npm test`
Expected: all tests pass (existing contact-card tests plus the new `csv.test.mjs` and `markdownTable.test.mjs` suites).

- [ ] **Step 2: CSV file checklist**

Using a real local dev server and a real `.csv` test file:
- Open it: grid renders with correct columns/rows.
- Edit a cell: value persists after save and reload.
- Add a row, delete a row: row count and content correct after save and reload.
- Add a column, rename a column, delete a column, reorder a column (drag): each persists correctly through CSV serialization.
- Paste a multi-cell block copied from a spreadsheet: lands correctly across the target cells.
- Select a cell or a row and copy it (Ctrl/Cmd+C): pasting the result into a text editor or a spreadsheet shows the expected tab/newline-delimited content — confirms Tabulator's `clipboard: true` copy path (not just paste) actually works with the app's configuration.
- Search box: typing a query filters to matching rows only; clearing restores all rows.
- A `.tsv` file with the same operations: confirm tab-delimited output.
- A file with over 1000 rows: confirms fallback to plain text with the notice shown, not a partially-broken grid.

- [ ] **Step 3: Inline markdown table checklist**

- "Insert table" opens a grid session immediately; filling it in and clicking "Done" produces correctly formatted GFM text in the raw editor.
- Placing the cursor inside a pre-existing table enables "Edit as grid"; placing it outside any table disables the button.
- Editing via the grid updates the raw text live; attempting to manually type inside the table's raw text range while a session is open is blocked.
- Clicking "Done" restores normal editing of that range.
- A document with two separate tables: opening a session on one does not affect the other; "Edit as grid" correctly resolves whichever table the cursor is actually in.

- [ ] **Step 4: Fix forward**

If any checklist item fails, identify which task's file is responsible and fix it there, then re-run the relevant checklist subset and `npm test` before proceeding.

- [ ] **Step 5: Update the SDD ledger** (if using subagent-driven-development for this plan)

Note completion of local verification and any deferred/known-limitation items (e.g. any Tabulator API name that had to be adjusted from the plan's sketch during implementation) in `.superpowers/sdd/2026-08-30-csv-table-editor/progress.md`.
