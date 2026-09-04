# Table Modal Redesign + Save-Conflict Detection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the split-view inline-markdown-table editing session with a native `<dialog>` modal (with a hover entry point and click-to-select/type-to-replace/Tab-Enter cell editing), and add optimistic-concurrency save-conflict detection so a concurrent edit from another window or person is never silently overwritten.

**Architecture:** Part A converts `openMarkdownTableSession`/`closeMarkdownTableSession` in `public/src/main.js` from a split-pane show/hide into `<dialog>.showModal()`/`.close()`, which deletes the `changeFilter`/`mapPos` guard machinery entirely (a genuinely inert background makes it structurally unneeded) and adds a new `tableHoverPlugin.js` CodeMirror `ViewPlugin` plus a custom keydown layer in `tableGrid.js` on top of the unchanged Tabulator config. Part B reuses the file-metadata fetch the server's `PUT` handler already performs, threading `modifiedTime` through the client/server round trip and adding a second native `<dialog>` for conflict resolution.

**Tech Stack:** Vanilla JS, CodeMirror 6, Tabulator v6.5.2 (already installed, no config changes — new behavior is a keydown layer on top), native `<dialog>` element, Express + `googleapis` (server).

**Spec:** `docs/superpowers/specs/2026-09-01-table-modal-and-save-conflict-design.md` (v2)

## Global Constraints

- No new npm dependencies — `<dialog>` is a native HTML element, no new Tabulator config.
- `<dialog>.showModal()` is mandatory for both new dialogs. Do not reuse the existing `openModal`/`closeModal` plain-`div` pattern (`main.js:845`) — it does not trap focus or block `Tab`, and the guard/tracker removal below depends on the background being genuinely `inert`.
- `editTriggerEvent` in `tableGrid.js` stays `'dblclick'` — do not change it (confirmed to break Ctrl/Cmd+C via `'focus'`/`'click'`, see the existing comment at `tableGrid.js:150-159`).
- `selectableRange: true` disables Tabulator's own built-in Tab/Enter-during-edit navigation entirely — confirmed by reading `node_modules/tabulator-tables/src/js/modules/Edit/Edit.js:72-79`, where `SelectRange`'s `edit-nav-disabled` hook (`SelectRange.js:73-75`) suppresses Edit's own `nav-prev`/`nav-next`/`nav-up`/`nav-down` subscriptions whenever `selectableRange` is active. There is nothing to opt into — the keydown layer in Task 4 is genuinely new code, not a config flag.
- A dialog's Escape-cancels-cell-edit-without-closing check must be a **capture-phase** listener (`{capture: true}`) that calls `preventDefault()` on the `keydown` event (not the dialog's `close` event) — Tabulator's own input editor cancels an in-progress edit synchronously inside its own (target-phase) keydown listener (`node_modules/tabulator-tables/src/js/modules/Edit/defaults/editors/input.js`, the `case "Escape": cancel();` branch) before a dialog-level bubble-phase listener would ever see it.
- Drive API v3 has no `If-Match`/ETag precondition on file content writes — the server-side conflict check in Part B is a narrowed, not closed, TOCTOU window. This is accepted for this iteration (see the spec's Part B Error-handling section).
- `#table-pane` (standalone CSV/TSV files) is unaffected by this whole plan and keeps its current markup, wiring, and toolbar ids (`#table-search`, `#table-add-row-btn`, `#table-add-col-btn`). The new dialog gets its own, separately-wired toolbar ids.

**Amendment (commit `501345d`, Task 7):** the "no new Tabulator config" constraint above and the `selectableRange: true` constraint's claim that it "disables Tabulator's own built-in Tab/Enter-during-edit navigation entirely" no longer hold. Task 7 found that in the installed Tabulator v6.5.2 build, a module-init-order bug leaves `SelectRange.js`'s `edit-nav-disabled` hook not yet registered at the point `Edit.js` checks it, so Tabulator's own Tab/Shift+Tab handler still fires (via `table.element`) ahead of this file's own `onGridKeydown`, committing and pre-filling the destination cell's editor before the custom keydown layer runs. The fix adds `keybindings: { navNext: false, navPrev: false }` to the Tabulator config in `tableGrid.js`, handing Tab/Shift+Tab entirely to the existing commit-via-blur/`moveActiveRange` path. See `progress.md`'s Task 7 entry for the full trace.

---

### Task 1: `editor.html` + `style.css` — dialog markup and styling

**Files:**
- Modify: `public/editor.html`
- Modify: `public/style.css`

**Interfaces:**
- Produces: DOM elements `#table-modal` (dialog), `#table-modal-toolbar`, `#table-modal-search`, `#table-modal-add-row-btn`, `#table-modal-add-col-btn`, `#table-modal-done-btn`, `#table-modal-grid-mount`, `#conflict-dialog` (dialog), `#conflict-dialog-actions`, `#conflict-reload-btn`, `#conflict-force-save-btn` — all consumed by Task 3 (table modal) and Task 6 (conflict dialog). CSS class `.table-hover-btn`, consumed by Task 2.

- [ ] **Step 1: Add the two `<dialog>` elements to `editor.html`**

Insert right after `</main>` (before the existing `<div id="history-modal" class="modal hidden">` block, `editor.html:156-157`):

```html
  <dialog id="table-modal">
    <div id="table-modal-toolbar">
      <input id="table-modal-search" type="search" placeholder="Search" />
      <button id="table-modal-add-row-btn" class="icon-btn" title="Add row" aria-label="Add row">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="12" y1="5" x2="12" y2="19"/>
          <line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
      </button>
      <button id="table-modal-add-col-btn" class="icon-btn" title="Add column" aria-label="Add column">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="12" y1="5" x2="12" y2="19"/>
          <line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
      </button>
      <button id="table-modal-done-btn" class="filled-btn">Done</button>
    </div>
    <div id="table-modal-grid-mount"></div>
  </dialog>
  <dialog id="conflict-dialog">
    <p>Файл змінили в іншому місці. Перезавантаження відкине ваші незбережені зміни; «Зберегти поверх» перезапише чужі.</p>
    <div id="conflict-dialog-actions">
      <button id="conflict-reload-btn" class="text-btn">Перезавантажити</button>
      <button id="conflict-force-save-btn" class="filled-btn">Зберегти поверх</button>
    </div>
  </dialog>
```

- [ ] **Step 2: Add styling in `style.css`**

Add near the existing `.modal`/`.modal-box` rules (after `style.css:278`, the `.modal-empty` rule):

```css
dialog#table-modal, dialog#conflict-dialog {
  border: none; border-radius: 8px; padding: 0;
  background: var(--surface); color: var(--text-1);
  box-shadow: 0 4px 8px rgba(60, 64, 67, 0.3), 0 1px 3px rgba(60, 64, 67, 0.15);
}
dialog#table-modal::backdrop, dialog#conflict-dialog::backdrop {
  background: rgba(32, 33, 36, 0.5);
}
dialog#table-modal {
  width: min(1100px, 90vw); max-width: 90vw; height: min(720px, 85vh);
  flex-direction: column; padding: 16px 24px 24px;
}
/* `display: flex` MUST live only in the [open] rule. An author rule of
   `display: flex` on the bare `dialog#table-modal` selector (no [open]) would
   override the UA stylesheet's `dialog:not([open]) { display: none }` and
   render the closed dialog in-flow instead of hidden -- verified against the
   CSS cascade (an author rule always beats a UA rule of equal specificity). */
dialog#table-modal[open] { display: flex; }
#table-modal-toolbar {
  display: flex; align-items: center; gap: 8px; margin-bottom: 16px;
}
#table-modal-search {
  flex: 0 1 240px; box-sizing: border-box; font: inherit; font-size: 0.9375rem;
  color: var(--text-1); background: transparent; border: none;
  border-bottom: 1px solid var(--border-1); padding: 6px 2px;
}
#table-modal-search:focus { outline: none; border-bottom: 2px solid var(--accent); padding-bottom: 5px; }
#table-modal-grid-mount { flex: 1 1 auto; overflow: auto; }
dialog#conflict-dialog {
  width: min(420px, 90vw); padding: 24px;
}
dialog#conflict-dialog[open] { display: block; }
#conflict-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; }
.table-hover-btn {
  position: absolute; z-index: 10; border: none; border-radius: 4px;
  background: var(--accent); color: #fff; font: inherit; font-size: 0.8125rem;
  line-height: 16px; padding: 4px 10px; cursor: pointer;
  box-shadow: 0 1px 3px rgba(60, 64, 67, 0.3);
}
.table-hover-btn.hidden { display: none; }
/* Fixed rendered height (line-height 16px + 4px top/bottom padding = 24px) so
   Task 2's positioning code can use a constant vertical offset instead of
   reading `offsetHeight`, which would read 0 while the button still has
   `display: none` on its very first show. */
```

`dialog#table-modal .tabulator` and its descendant rules must mirror the existing `#table-pane .tabulator*` block (`style.css:410` onward) exactly, since the same Tabulator grid mounts into both — copy that whole block, replacing the `#table-pane` prefix with `#table-modal-grid-mount` on each selector (do not delete the original `#table-pane` versions, standalone CSV/TSV still uses them).

Also add `position: relative;` to the existing `#editor-pane` rule (`style.css:111`, `#editor-pane { flex: 0 0 50%; min-width: 0; }`) — the hover button in Task 2 is positioned absolutely within it.

- [ ] **Step 3: Verify no regression**

Run: `npm run build && npm start`, open the app on an existing markdown file with a table.

Expected: page loads with no console errors; the two new dialogs are invisible (native `<dialog>` default is closed/not rendered until `.showModal()`/`.show()` is called — nothing wires them yet, that's Tasks 3 and 6); existing toolbar and table editing (dblclick, still split-view at this point) work exactly as before.

- [ ] **Step 4: Commit**

```bash
git add public/editor.html public/style.css
git commit -m "Add table-modal and conflict-dialog markup and styling

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_011suRv6LV68Sgp5fD6j8WBs"
```

---

### Task 2: `tableHoverPlugin.js` — hover entry point

**Files:**
- Create: `public/src/tableHoverPlugin.js`

**Interfaces:**
- Consumes: `readTableAtCursor(view, pos)` from `./tableFormats/markdownTable.js` (existing, returns `{ from, to, columns, rows, align } | null`).
- Produces: `tableHoverPlugin(onOpenTable)` returning a CodeMirror `ViewPlugin` extension. `onOpenTable` is called with the `readTableAtCursor` result when the floating button is clicked. Consumed by Task 3's `langExtensions` array in `main.js`.

- [ ] **Step 1: Implement the plugin**

```js
// public/src/tableHoverPlugin.js
import { ViewPlugin } from '@codemirror/view';
import { readTableAtCursor } from './tableFormats/markdownTable.js';

// Floating "Edit as grid" button shown over a table's first line when the mouse
// hovers it, as an alternative entry point to the toolbar's "Edit as grid" button.
// Positioned via view.coordsAtPos (viewport coordinates) offset by the editor
// pane's own bounding rect, since the button is appended to view.dom.parentElement
// (#editor-pane, which main.js gives `position: relative`), not to the document body.
//
// BUTTON_OFFSET must match .table-hover-btn's fixed CSS height (24px) plus a 4px
// gap above the table's first line -- a constant, not `button.offsetHeight`,
// because the button still has `display: none` (offsetHeight === 0) the very
// first time it needs to be positioned and shown.
const BUTTON_OFFSET = 28;

export function tableHoverPlugin(onOpenTable) {
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.view = view;
        this.currentTable = null;
        // Listeners go on `parent` (#editor-pane), NOT view.dom: the button is
        // a child of `parent` but a sibling of view.dom, so moving the mouse
        // from the editor onto the button would fire `mouseleave` on view.dom
        // (hiding the button out from under the pointer, then immediately
        // re-showing it on the next mousemove) if these were bound to view.dom
        // itself. Binding to the shared ancestor avoids that flicker entirely
        // -- CodeMirror's posAtCoords still resolves correctly for coordinates
        // that are visually under the button, since it computes from line
        // geometry, not from whatever DOM element currently paints on top.
        this.parent = view.dom.parentElement;

        this.button = document.createElement('button');
        this.button.type = 'button';
        this.button.className = 'table-hover-btn hidden';
        this.button.textContent = 'Edit as grid';
        // mousedown (not click), with preventDefault: fires before the editor
        // would otherwise process the mousedown itself (moving the cursor /
        // clearing the hover state this handler depends on), and doesn't steal
        // focus from the editor.
        this.button.addEventListener('mousedown', (e) => {
          e.preventDefault();
          if (this.currentTable) onOpenTable(this.currentTable);
        });
        this.parent.appendChild(this.button);

        this.onMouseMove = (event) => {
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (pos == null) return this.hide();
          const table = readTableAtCursor(view, pos);
          if (!table) return this.hide();
          this.currentTable = table;
          const coords = view.coordsAtPos(table.from);
          if (!coords) return this.hide();
          const parentRect = this.parent.getBoundingClientRect();
          this.button.style.left = `${coords.left - parentRect.left}px`;
          this.button.style.top = `${coords.top - parentRect.top - BUTTON_OFFSET}px`;
          this.button.classList.remove('hidden');
        };
        this.onMouseLeave = () => this.hide();
        this.parent.addEventListener('mousemove', this.onMouseMove);
        this.parent.addEventListener('mouseleave', this.onMouseLeave);
      }
      hide() {
        this.currentTable = null;
        this.button.classList.add('hidden');
      }
      destroy() {
        this.parent.removeEventListener('mousemove', this.onMouseMove);
        this.parent.removeEventListener('mouseleave', this.onMouseLeave);
        this.button.remove();
      }
    }
  );
}
```

- [ ] **Step 2: Live-verify the button appears and disappears correctly**

Follow the project's throwaway-harness pattern (see `docs/superpowers/plans/2026-08-30-csv-table-editor.md` Task 4 for the template: an esbuild-bundled entry point serving a real page over a local HTTP server, driven by Playwright). Build a tiny harness that creates an `EditorView` with a markdown document containing a GFM table, wraps it in a `position: relative` div matching `#editor-pane`'s CSS, and includes `tableHoverPlugin((table) => console.log('open', table))` in its extensions.

Verify via Playwright:
- Moving the mouse over the table's rendered lines shows the button positioned just above the table's first line.
- Moving the mouse from the table directly onto the button itself does NOT hide it (this is the flicker bug the parent-vs-view.dom listener placement fixes — confirm the button stays visible and stable while the mouse crosses onto it).
- Moving the mouse away from the table (to plain text, or outside the editor pane entirely) hides it.
- Clicking the button logs the table's `{ from, to, columns, rows, align }` (confirms `readTableAtCursor` resolved correctly from `posAtCoords`, and that the click actually lands on the button rather than missing it).

Delete the harness before committing.

- [ ] **Step 3: Commit**

```bash
git add public/src/tableHoverPlugin.js
git commit -m "Add CodeMirror hover plugin for table-edit entry point

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_011suRv6LV68Sgp5fD6j8WBs"
```

---

### Task 3: `main.js` — dialog-based session lifecycle

**Files:**
- Modify: `public/src/main.js`

**Interfaces:**
- Consumes: `tableHoverPlugin` from `./tableHoverPlugin.js` (Task 2); `tableEditor.isEditing()` from `tableGrid.js`, added in Task 4. Task 4 runs immediately after this task and before any live UI testing (Task 4 Step 4, Task 7), so the reference here to a not-yet-existing method is safe: `npm run build` (Step 7 below) only checks module resolution and syntax, and the Escape-while-editing code path this method feeds is never exercised until Task 4's own verification step.
- Produces: `markdownTableSession` keeps its existing shape `{ from, to, align }`. `openMarkdownTableSession(from, to, columns, rows, align)` and `closeMarkdownTableSession()` keep their existing names and signatures, referenced elsewhere (`insertTable`, `reloadFromDrive`, Task 6's conflict-reload handler).

- [ ] **Step 1: Remove the guard/tracker machinery**

Delete from `main.js`:
- The `TABLE_SESSION_SYNC` constant (line 59).
- The entire `tableSessionGuard` block (lines 311-335, including its leading comment).
- The entire `tableSessionRangeTracker` block (lines 337-370, including its leading comment).
- `tableSessionGuard, tableSessionRangeTracker` from the `langExtensions.push(...)` call inside `loadFile()` (line 612-613).
- The `markdownTableSession` branch inside `applyLayout()` (lines 116-133, the whole `if (markdownTableSession) { ... }` block and its leading comment) — the dialog is a top-layer overlay, not part of the `#panes` layout `applyLayout()` manages.
- The `annotations: Transaction.userEvent.of(TABLE_SESSION_SYNC)` line inside `syncMarkdownTableSession` (part of its `view.dispatch({...})` call) — no annotation is needed once nothing filters on it.
- The `Transaction` import (`main.js:2`, `import { EditorView, keymap } from '@codemirror/view'; import { EditorState, EditorSelection, Compartment, Transaction } from '@codemirror/state';` — remove just the `Transaction` name from that second import) — it becomes unused once the annotation above is gone; check for any other use before removing (there is none — it was only ever used by the deleted guard and this annotation).
- `#table-done-btn` from `editor.html` (`editor.html:152`, `<button id="table-done-btn" class="filled-btn" style="display: none;">Done</button>`) and the `tableDoneBtn` reference from `main.js` (`main.js:42`) — this button only ever served the old split-view markdown session (standalone CSV/TSV has no "Done" concept, `#table-pane` is always just shown or hidden as a whole), so once the markdown session stops using `#table-pane`, it is permanently dead. The new dialog gets its own `#table-modal-done-btn` instead (Step 2 below).

- [ ] **Step 1b: Rewrite `syncMarkdownTableSession` to update `to` itself**

`tableSessionRangeTracker` (just deleted) was the only thing keeping `markdownTableSession.to` correct after each grid edit, by re-mapping it through every document change. Once it's gone, nothing else updates `to` — and it must still change on every edit, because `serializeMarkdownTable`'s output length changes with the data (a row added, a cell's text growing or shrinking). Without this, the *second* grid edit in a session would splice its replacement into the *first* edit's old, now-wrong `[from, to)` span, corrupting the document (duplicated or truncated rows) — this is the exact failure the original tracker's comment (`main.js:337-346`, already deleted above) documents from before the tracker existed.

Since nothing else can touch the document while the dialog is open (`from` can never move either — see the comment already in the spec's data-flow section), the fix is simple: recompute `to` directly from the dispatch's own known replacement length, no mapping needed.

Replace `syncMarkdownTableSession` (`main.js:372-391`, including its leading comment) with:

```js
// Serializes newColumns/newRows as GFM and syncs it into the open session's
// [from, to) range. Nothing else can edit the document while the dialog is
// open (the background is inert), so this dispatch is the only thing that can
// ever move `to` -- recomputed directly from the new text's length rather than
// mapped through the transaction, since there is no tableSessionRangeTracker
// anymore. `from` never moves for the life of a session.
function syncMarkdownTableSession(newColumns, newRows) {
  // Guards against a data-changed callback firing after "Done" already closed
  // the session (e.g. a blur-triggered Tabulator edit landing just after
  // markdownTableSession was set to null): without this check, the destructure
  // below throws on a null session instead of silently no-oping.
  if (!markdownTableSession) return;
  const text = serializeMarkdownTable(newRows, newColumns, markdownTableSession.align);
  const { from: sessionFrom, to: sessionTo } = markdownTableSession;
  view.dispatch({
    changes: { from: sessionFrom, to: sessionTo, insert: text },
  });
  markdownTableSession = { ...markdownTableSession, to: sessionFrom + text.length };
}
```

- [ ] **Step 2: Add DOM references**

Where the now-removed `tableDoneBtn` reference used to be (`main.js:42`), add:

```js
const tableModalEl = document.getElementById('table-modal');
const tableModalGridMountEl = document.getElementById('table-modal-grid-mount');
const tableModalSearchInput = document.getElementById('table-modal-search');
const tableModalAddRowBtn = document.getElementById('table-modal-add-row-btn');
const tableModalAddColBtn = document.getElementById('table-modal-add-col-btn');
const tableModalDoneBtn = document.getElementById('table-modal-done-btn');
```

- [ ] **Step 3: Rewrite `openMarkdownTableSession` and `closeMarkdownTableSession`**

Replace the existing `openMarkdownTableSession` (`main.js:393-420`) with:

```js
function openMarkdownTableSession(from, to, columns, rows, align) {
  // `align` is positional (index N === the Nth column at session-open time): it
  // doesn't track column deletes/moves made through the grid during the session
  // (a known limitation -- see markdownTable.js), so it's captured once here and
  // left untouched by the rest of the session's lifecycle.
  markdownTableSession = { from, to, align };
  if (tableEditor) tableEditor.destroy();
  tableModalGridMountEl.innerHTML = '';
  tableEditor = mountTableGrid(tableModalGridMountEl, columns, rows, syncMarkdownTableSession);
  // showModal() makes the rest of the document -- editor, toolbar, everything --
  // genuinely inert (unreachable by Tab, click, or keyboard shortcut), which is
  // what makes deleting tableSessionGuard/tableSessionRangeTracker above safe:
  // nothing else can touch the document while this dialog is open.
  tableModalEl.showModal();
}
```

Replace `closeMarkdownTableSession` (`main.js:498-523`) with:

```js
// Pure cleanup: destroys the session's grid and clears session state. Does NOT
// call tableModalEl.close() itself -- it is the handler for the dialog's own
// native "close" event (wired in Step 4), which fires whether the dialog
// closed via Done, a backdrop click, or Escape. Idempotent by design (every
// step below already no-ops on a null/already-cleared session or a
// null/already-destroyed tableEditor), because Task 6's conflict-reload
// handler must call this directly for synchronous ordering (see Step 4's
// comment on why `.close()` alone is not synchronous) -- when the dialog's own
// "close" event fires moments later for that same close() call, this function
// runs again and does nothing the second time.
function closeMarkdownTableSession() {
  markdownTableSession = null;
  if (tableEditor) {
    tableEditor.destroy();
    tableEditor = null;
  }
  tableModalGridMountEl.innerHTML = '';
  tableModalSearchInput.value = '';
}
```

- [ ] **Step 4: Wire the dialog's close paths**

Replace the existing `tableDoneBtn.addEventListener('click', ...)` block (`main.js:525-529`) with:

```js
// `dialog.close()` is asynchronous per the HTML spec (it queues a task that
// fires "close" later, it does not fire it inline) -- confirmed against the
// spec's "close the dialog" steps ("Queue an element task ... to fire an event
// named close"). That means this handler is NOT guaranteed to have already run
// by the time code immediately after a `.close()` call executes (Task 6's
// conflict-reload handler depends on this: it calls closeMarkdownTableSession()
// directly for that reason, rather than relying on this event).
tableModalEl.addEventListener('close', () => {
  // Capture the table's current end position before clearing session state --
  // closing returns focus to right after the table's (possibly just-edited)
  // new end, per the design spec, not wherever the cursor happened to be
  // before the session opened.
  const cursorPos = markdownTableSession ? markdownTableSession.to : null;
  closeMarkdownTableSession();
  view.focus();
  if (cursorPos != null) view.dispatch({ selection: { anchor: cursorPos } });
  updateEditTableButtonState();
});

tableModalDoneBtn.addEventListener('click', () => tableModalEl.close());

// Native <dialog> has no built-in "click outside closes it" behavior. A click
// whose target is the dialog element itself (not a descendant) means it landed
// on the ::backdrop area or the dialog's own padding, not on any of its content.
tableModalEl.addEventListener('click', (e) => {
  if (e.target === tableModalEl) tableModalEl.close();
});

// Escape must be checked at capture phase: Tabulator's own input editor cancels
// an in-progress cell edit synchronously inside its own (target-phase) keydown
// listener before this event would otherwise bubble to the dialog. A capture
// listener runs first, so it reliably observes "still editing" and can suppress
// the dialog's native close-on-Escape for that keystroke, leaving Tabulator's
// own handler to cancel just the cell edit.
tableModalEl.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape') return;
    if (tableEditor && tableEditor.isEditing()) {
      e.preventDefault();
    }
  },
  { capture: true }
);
```

- [ ] **Step 5: Wire the modal's own toolbar (Search / Add row / Add column)**

Add near the existing `tableAddColBtn.addEventListener(...)` block (after `main.js:491`):

```js
tableModalSearchInput.addEventListener('input', () => {
  if (!tableEditor) return;
  const query = tableModalSearchInput.value.trim().toLowerCase();
  if (!query) {
    tableEditor.grid.clearFilter();
    return;
  }
  tableEditor.grid.setFilter(
    (data) => Object.values(data).some((v) => String(v ?? '').toLowerCase().includes(query))
  );
});

tableModalAddRowBtn.addEventListener('click', () => {
  if (!tableEditor) return;
  tableEditor.grid.addRow({});
});

tableModalAddColBtn.addEventListener('click', () => {
  if (!tableEditor) return;
  const title = window.prompt('New column name');
  if (!title) return;
  const { columns, rows } = tableEditor.getData();
  const newColumns = [...columns, title];
  const newRows = rows.map((r) => [...r, '']);
  tableEditor.loadData(newColumns, newRows);
  syncMarkdownTableSession(newColumns, newRows);
});
```

(The original `#table-toolbar`-bound `tableSearchInput`/`tableAddRowBtn`/`tableAddColBtn` listeners, `main.js:450-491`, are unchanged and keep serving standalone CSV/TSV files exclusively — they no longer run during a markdown session, since `openMarkdownTableSession` no longer touches `#table-pane` at all.)

- [ ] **Step 6: Wire the hover entry point**

Add the import at the top of the file, next to the other local imports:

```js
import { tableHoverPlugin } from './tableHoverPlugin.js';
```

Factor a small helper next to `editTableBtn`'s click handler (`main.js:436-440`) so the toolbar button and the hover plugin share one code path:

```js
function openTableSessionFor(table) {
  openMarkdownTableSession(table.from, table.to, table.columns, table.rows, table.align);
}

editTableBtn.addEventListener('click', () => {
  const table = readTableAtCursor(view, view.state.selection.main.head);
  if (table) openTableSessionFor(table);
});
```

In `loadFile()`'s markdown `langExtensions.push(...)` call (`main.js:608-614`), add the plugin:

```js
langExtensions.push(
  markdown({ codeLanguages: languages, extensions: [Table] }),
  liveMarkdownCompartment.of(savedMode === 'plain' ? markerDecorations : fullDecorations),
  tableHoverPlugin(openTableSessionFor)
);
```

(`tableSessionGuard, tableSessionRangeTracker` are already removed per Step 1.)

- [ ] **Step 7: Build check**

Run: `npm run build`

Expected: `esbuild build complete`, no errors (confirms no leftover reference to the deleted `tableSessionGuard`/`tableSessionRangeTracker`/`TABLE_SESSION_SYNC` identifiers).

- [ ] **Step 8: Commit**

```bash
git add public/src/main.js
git commit -m "Convert inline-markdown table editing to a native dialog session

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_011suRv6LV68Sgp5fD6j8WBs"
```

---

### Task 4: `tableGrid.js` — click-select / type-to-replace / Tab-Enter navigation

**Files:**
- Modify: `public/src/tableGrid.js`

**Interfaces:**
- Produces: `mountTableGrid(...)`'s returned object gains `isEditing()` (returns `boolean`), consumed by Task 3's capture-phase Escape handler. `grid`/`loadData`/`getData`/`destroy` keep their existing signatures.
- Facts this task's implementation relies on, verified directly against the installed `tabulator-tables` v6.5.2 source (`node_modules/tabulator-tables/src/js/modules/`), not assumed from docs:
  - `table.modules.edit.currentCell` (`modules/Edit/Edit.js:16`) is truthy exactly while a cell is being edited, and is set to `false` synchronously inside `clearEditor()` (`Edit.js:471-478`) before that function does anything else — so it can be read immediately after a commit/cancel with no async wait.
  - `cell.edit(forceEdit)` is a registered cell-component function (`Edit.js:50`) that calls `editCell(cell, forceEdit)` → `this.edit(cell, false, forceEdit)`. It does **not** clear the cell's existing value — the built-in input editor (`modules/Edit/defaults/editors/input.js:26`, `input.value = typeof cellValue !== "undefined" ? cellValue : ""`) always seeds the input with the current value, and the input DOM node exists synchronously by the time `cell.edit()` returns (`Edit.js`'s `edit()` method appends it to the cell element before returning).
  - The built-in input editor's keydown handling (`input.js:51-64`): `Enter` calls `onChange(e)` synchronously (commits via `success()`, which calls `clearEditor()`), `Escape` calls `cancel()` synchronously (also clears via `cancelEdit()` → `clearEditor(true)`), and `Tab` has no handler at all (`// case "Tab":` is commented out) — so Tab falls through to the browser's native default (shifting DOM focus out of the input) unless intercepted.
  - `SelectRange`'s own keydown handler (`modules/SelectRange/SelectRange.js:220-243`) already calls `editCell(activeCell)` when Enter is pressed on a selected, non-editing cell — "Enter opens the editor with existing content intact" is native behavior, nothing to add.
  - `RangeComponent` (`modules/SelectRange/RangeComponent.js`) exposes `getTopEdge()`/`getBottomEdge()`/`getLeftEdge()`/`getRightEdge()` (0-indexed positions in the same visible-column list as `selectableRangeRows`'s frozen header-column convention already used in this file — index 0 is always the frozen delete-button column) and `setBounds(startCellComponent, endCellComponent?)` to move/resize the range.
  - The public `rangeChanged` event (`modules/SelectRange/Range.js:141`, `dispatchExternal`) fires on a bounds change **only when a `Range` was already initialized** (`Range.js`'s `_updateMinMax`, gated on `this.initialized`) — the *first* bounds-set on a freshly created `Range` (which happens on every plain click: `newSelection` → `resetRanges()` → a brand-new default `Range`) fires `rangeAdded` instead. `Range.js` also no-ops `setStart`/`setEnd` when the new position equals the current one, so clicking a cell that happens to match the range's just-created default position (`[0, 1]`, `SelectRange.js`'s `createDefaultRange`) fires *neither* event. Tracking `rangeChanged` alone is therefore not reliable — and there is no public "get the active range right now" table function either. The approach below reads the range fresh at the moment it's needed, via the internal `grid.modules.selectRange.activeRange.getComponent()`, avoiding the staleness problem entirely instead of trying to track it through events.

- [ ] **Step 1: Add a live range-lookup and a cell-lookup helper**

Add near the top of `mountTableGrid`, after the `grid = new Tabulator(...)` call (`tableGrid.js:203`):

```js
// Reads the currently active range fresh at call time rather than caching it
// from an event. Tabulator's own `rangeChanged` event is NOT a reliable proxy
// for "the active range right now": it fires only on a bounds change to an
// already-initialized Range, while the FIRST bounds-set on a freshly created
// Range (which happens on every plain click, since SelectRange starts a brand
// new Range each time) fires `rangeAdded` instead -- and Range.js also no-ops
// a bounds-set that doesn't actually change position, which can fire neither
// event. There is no public "get the active range" table function, so this
// reaches into the module directly the same way the SelectRange module itself
// does internally (`this.activeRange`).
function getActiveRangeComponent() {
  const selectRange = grid.modules && grid.modules.selectRange;
  return selectRange && selectRange.activeRange ? selectRange.activeRange.getComponent() : null;
}

// row is a DISPLAY position (matches range.getTopEdge()/getBottomEdge(), which
// are cell.row.position - 1 -- a display-order index) -- grid.getRows() with no
// argument returns rows in DATA order instead, which only coincides with
// display order when no filter or sort is active. Must pass 'display'
// explicitly or Tab/Enter/type-to-replace target the wrong row as soon as the
// modal's search filter (Step 5 in Task 3) or a header sort is in effect.
// col is a 0-indexed position in the same visible-column list selectableRangeRows
// already uses elsewhere in this file -- index 0 is always the frozen
// delete-button column (makeDeleteColumnDef), never a real data column.
function getCellAt(row, col) {
  const rows = grid.getRows('display');
  if (row < 0 || row >= rows.length) return null;
  const cells = rows[row].getCells();
  if (col < 0 || col >= cells.length) return null;
  return cells[col];
}
```

- [ ] **Step 2: Add the keydown layer**

Add after Step 1's code, still inside `mountTableGrid`:

```js
function isEditingNow() {
  return !!(grid.modules && grid.modules.edit && grid.modules.edit.currentCell);
}

function moveActiveRange(dir) {
  const active = getActiveRangeComponent();
  if (!active) return;
  let row = active.getTopEdge();
  let col = active.getLeftEdge();
  if (dir === 'right') col += 1;
  if (dir === 'left') col -= 1;
  if (dir === 'down') row += 1;
  if (dir === 'up') row -= 1;
  const rowCount = grid.getRows('display').length;
  const colCount = fields.length + 1; // +1 for the frozen delete-button column at index 0
  row = Math.max(0, Math.min(row, rowCount - 1));
  col = Math.max(1, Math.min(col, colCount - 1)); // never land on column 0 (delete button)
  const target = getCellAt(row, col);
  if (target) active.setBounds(target);
}

// Enter is the one key where a bubble-phase check of `e.target` on `container`
// cannot tell what happened: the built-in input editor's own listener (attached
// directly to the input, so it runs at the TARGET phase -- before this
// bubble-phase listener on the ancestor `container` sees the event at all) both
// commits the value AND detaches the input from the DOM synchronously as part
// of that commit (Tabulator's clearEditor() removes it before the event
// continues propagating). By the time a bubble-phase listener runs, `e.target`
// is a detached node and `e.target.closest('.tabulator-cell')` returns null --
// so this capture-phase listener records "an Enter just happened on a grid
// cell" WHILE the input is still attached and reliable to inspect, for the
// bubble-phase listener below to consume once Tabulator's own commit has run.
// It does not call preventDefault or act itself -- Tabulator's own listener
// must still run normally to actually commit the edit.
let pendingEnterDir = null;
function onGridKeydownCapture(e) {
  if (e.key !== 'Enter') return;
  const isGridInput = e.target.tagName === 'INPUT' && !!e.target.closest('.tabulator-cell');
  if (isGridInput) pendingEnterDir = e.shiftKey ? 'up' : 'down';
}

// Single bubble-phase keydown listener on `container` (not per-input): every
// cell editor's input is a descendant of `container`, so this catches all of
// them via bubbling without needing to attach a fresh listener each time a
// cell starts editing.
function onGridKeydown(e) {
  const isGridInput = e.target.tagName === 'INPUT' && !!e.target.closest('.tabulator-cell');

  if (isGridInput && e.key === 'Tab') {
    // The built-in input editor has no Tab handling of its own (case commented
    // out in input.js) -- without preventDefault, the browser's native Tab would
    // just shift DOM focus instead of committing and moving the grid selection.
    // input.blur() commits via the editor's own existing blur->onChange path.
    e.preventDefault();
    e.target.blur();
    moveActiveRange(e.shiftKey ? 'left' : 'right');
    return;
  }
  if (e.key === 'Enter' && pendingEnterDir) {
    const dir = pendingEnterDir;
    pendingEnterDir = null;
    moveActiveRange(dir);
    return;
  }
  if (!isGridInput && !isEditingNow() && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
    const active = getActiveRangeComponent();
    if (!active) return;
    // "Anchor" for typing purposes is approximated as the range's top-left cell
    // (not necessarily the true drag-anchor for a range dragged up/left) -- typing
    // over a multi-cell range editing only one cell is already the spec'd behavior
    // (no bulk-fill), and top-left is indistinguishable from the true anchor for
    // the common single-cell-click case this app's UI mostly produces.
    const target = getCellAt(active.getTopEdge(), active.getLeftEdge());
    // moveActiveRange already clamps col to >= 1, but the active range can in
    // principle still be sitting on the delete-button column in some state this
    // clamp never touched (e.g. before any click) -- cell.edit() throws on a
    // column with no editor, and the delete column has none, so guard it too.
    if (!target || target.getColumn().getField() === DELETE_FIELD) return;
    e.preventDefault();
    target.edit(true);
    const input = target.getElement().querySelector('input');
    if (input) {
      input.value = e.key;
      input.setSelectionRange(1, 1);
    }
  }
}
container.addEventListener('keydown', onGridKeydownCapture, true);
container.addEventListener('keydown', onGridKeydown);
```

- [ ] **Step 3: Expose `isEditing()` and clean up the listeners on destroy**

In the returned object (`tableGrid.js:288-311`), add `isEditing` and remove the new listeners in `destroy()`:

```js
return {
  grid,
  loadData(newColumns, newRows) {
    if (!tableReady) {
      pendingLoad = { newColumns, newRows };
      return;
    }
    applyLoad(newColumns, newRows);
  },
  getData() {
    return { columns: columns.slice(), rows: fromRowObjects(fields, grid.getData()) };
  },
  isEditing: isEditingNow,
  destroy() {
    container.removeEventListener('paste', onPasteCapture, true);
    container.removeEventListener('paste', onPasteBubble);
    container.removeEventListener('keydown', onGridKeydownCapture, true);
    container.removeEventListener('keydown', onGridKeydown);
    grid.destroy();
  },
};
```

- [ ] **Step 4: Live-verify against the real grid**

Run: `npm run build && npm start`, open the app on a markdown file with an existing GFM table, click "Edit as grid" (or hover-open, once Task 3 has landed).

Verify in the browser:
- Clicking a cell selects it without opening the editor (unchanged Tabulator behavior).
- Typing a printable character while a cell is selected (not editing) opens that cell's editor with only the typed character in it, cursor positioned right after it (type-to-replace).
- Pressing Enter on a selected, non-editing cell opens the editor with the existing value intact and the input focused (native Tabulator behavior — `Edit.js`'s `focusCellNoEvent`/`rendered()` path — confirm it is unaffected by anything added in this task).
- Tab commits the current edit and moves to the cell one column right (Shift+Tab: one column left, clamped at column 1, never landing on the delete-button column); Enter commits and moves one row down (Shift+Enter: one row up) — confirm Enter's move actually happens (this is the specific bug the capture-phase `pendingEnterDir` handling in Step 2 fixes: without it, Enter commits but the selection never moves, because `e.target` is already detached by the time a plain bubble-phase check would run). Confirm clamping at the grid's edges does not throw and does not wrap around, for both Tab and Enter.
- With a search filter active in the modal's search box (Task 3 Step 5) or after clicking a column header to sort, confirm Tab/Enter/type-to-replace still act on the visually-correct row (this is what `grid.getRows('display')` in Step 1 is for).
- Click a cell once (creating a fresh, just-initialized range) and, without touching any other cell first, immediately type a character: confirm it starts editing the correct (just-clicked) cell — this exercises `getActiveRangeComponent()` reading `grid.modules.selectRange.activeRange` directly rather than a value that might not have been populated yet by a `rangeChanged`/`rangeAdded` event.
- Escape while editing cancels just the cell edit (value reverts, cell stays selected, dialog does not close — depends on Task 3 also being done; if run before Task 3, confirm at least that Tabulator's own cancel behavior is unaffected).
- Click+drag to select a multi-cell range, Ctrl/Cmd+C copies the full range (`console.log` or paste into a scratch text field to confirm) — both before and after having used Tab/Enter navigation earlier in the same session (confirms the new keydown layer doesn't break `selectableRange`'s own click/drag handling).
- `console.log(grid.modules.edit.currentCell)` and `console.log(grid.modules.selectRange.activeRange)` from the browser console confirm `.modules` and its `edit`/`selectRange` sub-objects are reachable on the public `Tabulator` instance exactly as assumed in Step 1/2.

Fix any discrepancy found against the assumptions in Steps 1-2 before proceeding — this is exactly the kind of empirical check the design spec calls out as mandatory for this file.

- [ ] **Step 5: Commit**

```bash
git add public/src/tableGrid.js
git commit -m "Add click-select/type-to-replace/Tab-Enter keydown layer to the table grid

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_011suRv6LV68Sgp5fD6j8WBs"
```

---

### Task 5: `server/drive.js` + `server/index.js` — conflict check and `modifiedTime` threading

**Files:**
- Modify: `server/drive.js`
- Modify: `server/index.js`

**Interfaces:**
- Produces: `updateFileContent(oauth2Client, fileId, content, mimeType)` now returns `{ id, modifiedTime }` (was: returned nothing). `renameFile(oauth2Client, fileId, name)` now returns `{ id, name, modifiedTime }` (was: `{ id, name }`). `PUT /api/file/:id` accepts optional `expectedModifiedTime` (string) and `force` (boolean) in its JSON body; responds `409 { error: 'conflict', modifiedTime }` on a mismatch, or `200 { ok: true, modifiedTime }` on success. `PATCH /api/file/:id/name` responds `{ name, modifiedTime }` (was: `{ name }`). Consumed by Task 6.

- [ ] **Step 1: Thread `modifiedTime` through `drive.js`**

In `updateFileContent` (`drive.js:135-146`), capture and return the response:

```js
export async function updateFileContent(oauth2Client, fileId, content, mimeType) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.files.update({
    fileId,
    media: {
      mimeType: mimeType || 'text/plain',
      body: content,
    },
    fields: 'id, modifiedTime',
    supportsAllDrives: true,
  });
  return data;
}
```

In `renameFile` (`drive.js:49-58`), add `modifiedTime` to the requested fields:

```js
export async function renameFile(oauth2Client, fileId, name) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.files.update({
    fileId,
    requestBody: { name },
    fields: 'id, name, modifiedTime',
    supportsAllDrives: true,
  });
  return data;
}
```

- [ ] **Step 2: Add the conflict check to the `PUT` handler**

Replace the `PUT /api/file/:id` handler (`server/index.js:160-174`):

```js
app.put('/api/file/:id', requireAuth, async (req, res) => {
  const { content, expectedModifiedTime, force } = req.body;
  if (typeof content !== 'string') return res.status(400).json({ error: 'content must be a string' });

  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const meta = await getFileMeta(oauth2Client, req.params.id);
    await assertEditableFile(meta);
    if (!force && typeof expectedModifiedTime === 'string' && meta.modifiedTime !== expectedModifiedTime) {
      return res.status(409).json({ error: 'conflict', modifiedTime: meta.modifiedTime });
    }
    const updated = await updateFileContent(oauth2Client, req.params.id, content, meta.mimeType);
    res.json({ ok: true, modifiedTime: updated.modifiedTime });
  } catch (err) {
    console.error('failed to save file', err);
    res.status(400).json({ error: err.message });
  }
});
```

(No `expectedModifiedTime` in the body — an old client, or a save before the client has ever loaded a `modifiedTime` — skips the check entirely, matching current behavior. This is also why the check is deliberately not "not present → 409": absence means "nothing to compare against," not "conflict.")

- [ ] **Step 3: Return `modifiedTime` from the rename endpoint**

Update `PATCH /api/file/:id/name` (`server/index.js:176-188`):

```js
app.patch('/api/file/:id/name', requireAuth, async (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (!name) return res.status(400).json({ error: 'name must be a non-empty string' });

  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const updated = await renameFile(oauth2Client, req.params.id, name);
    res.json({ name: updated.name, modifiedTime: updated.modifiedTime });
  } catch (err) {
    console.error('failed to rename file', err);
    res.status(err.code === 404 ? 404 : 400).json({ error: err.message });
  }
});
```

- [ ] **Step 4: Live-verify against the running server**

Run: `npm run build && npm start`, open the app in a browser tab already authenticated against a real Drive file (this project has no server-side mocking of the Drive API — verification is against the real API, same as every other server route in this app).

From the browser's own devtools console (so `fetch` carries the page's session cookie automatically), on the loaded file's page:

```js
// 1. Baseline: confirm modifiedTime comes back on GET.
const before = await (await fetch(`/api/file/${new URLSearchParams(location.search).get('fileId')}`)).json();
console.log(before.modifiedTime);

// 2. A save with the correct expectedModifiedTime succeeds and returns a new one.
const ok = await fetch(`/api/file/${before.id}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ content: 'conflict-test ' + Date.now(), expectedModifiedTime: before.modifiedTime }),
});
console.log(ok.status, await ok.json()); // expect 200, { ok: true, modifiedTime: <new value, different from before.modifiedTime> }

// 3. A save with a stale expectedModifiedTime (the OLD value from step 1) now conflicts.
const conflict = await fetch(`/api/file/${before.id}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ content: 'should not land', expectedModifiedTime: before.modifiedTime }),
});
console.log(conflict.status, await conflict.json()); // expect 409, { error: 'conflict', modifiedTime: <current value> }

// 4. force: true bypasses the check even with a stale expectedModifiedTime.
const forced = await fetch(`/api/file/${before.id}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ content: 'forced write ' + Date.now(), expectedModifiedTime: before.modifiedTime, force: true }),
});
console.log(forced.status, await forced.json()); // expect 200
```

Expected: exactly the status codes and shapes annotated above. Restore the file's real content afterward (or accept the test writes as throwaway on a scratch test file — do not run this against a document with content worth keeping).

Then confirm the rename response shape: rename the file via the UI (or `fetch('/api/file/<id>/name', { method: 'PATCH', ... })`) and confirm the JSON response includes both `name` and a `modifiedTime` that differs from the pre-rename value.

- [ ] **Step 5: Commit**

```bash
git add server/drive.js server/index.js
git commit -m "Add optimistic-concurrency conflict check to file save and rename

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_011suRv6LV68Sgp5fD6j8WBs"
```

---

### Task 6: `main.js` — client-side conflict handling

**Files:**
- Modify: `public/src/main.js`

**Interfaces:**
- Consumes: the `PUT`/`PATCH .../name` response shapes from Task 5 (`modifiedTime` field, `409` status).
- Produces: `save()` keeps its existing external callers (`saveBtn` click, Ctrl/Cmd+S, autosave timer) and signature (`async function save()`, no args).

- [ ] **Step 1: Add DOM references and state**

Near the other dialog refs added in Task 3 Step 2:

```js
const conflictDialogEl = document.getElementById('conflict-dialog');
const conflictReloadBtn = document.getElementById('conflict-reload-btn');
const conflictForceSaveBtn = document.getElementById('conflict-force-save-btn');
```

Near the existing `let markdownTableSession = null;` (`main.js:57`):

```js
let lastKnownModifiedTime = null;
let saveInFlight = false;
let saveQueued = false;
let queuedForce = false;
let conflictPaused = false; // true while the conflict dialog is open or pending resolution
```

- [ ] **Step 2: Track `lastKnownModifiedTime` on load and rename**

In `loadFile()`, right after `originalContent = file.content;` (`main.js:593`):

```js
lastKnownModifiedTime = file.modifiedTime;
```

In `renameCurrentFile()`, right after `currentFileName = data.name;` (`main.js:236`):

```js
lastKnownModifiedTime = data.modifiedTime;
```

`reloadFromDrive()` needs a larger change than a plain insertion — see Step 2b below.

- [ ] **Step 2b: Make `reloadFromDrive()` report success or failure**

The spec's error-handling rule requires that "if the reload itself fails, the conflict dialog stays up" — the conflict-reload button (Step 5 below) needs to know whether the reload actually succeeded before it decides to close the dialog and clear `conflictPaused`. Today `reloadFromDrive()` returns nothing and silently no-ops on a non-`ok` response (`main.js:872`, `if (!res.ok) return;`), and has no `try`/`catch` around the `fetch` at all (a network failure would throw, uncaught).

Replace the start and end of `reloadFromDrive()` (`main.js:860-915`) — only the fetch line, the success-tracking insertion, and the final `return` are new; everything in between (the schema-card/table reparsing branches) is unchanged:

```js
async function reloadFromDrive() {
  if (markdownTableSession) closeMarkdownTableSession();
  let res;
  try {
    res = await fetch(`/api/file/${encodeURIComponent(fileId)}`);
  } catch {
    return false;
  }
  if (!res.ok) return false;
  const file = await res.json();
  originalContent = file.content;
  lastKnownModifiedTime = file.modifiedTime;
  conflictPaused = false;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: file.content } });
  if (fileKind === 'markdown') renderPreview(file.content);

  // ...unchanged schema-card and table reparsing branches (main.js:878-912)...

  setDirty(false);
  return true;
}
```

- [ ] **Step 3: Gate the autosave-scheduling in `loadFile()`'s `updateListener`**

In the `updateListener` (`main.js:596-605`), change the autosave-scheduling line so a conflict pause actually stops autosave from immediately re-firing into the same conflict:

```js
const updateListener = EditorView.updateListener.of((update) => {
  if (update.docChanged) {
    const text = update.state.doc.toString();
    if (fileKind === 'markdown') renderPreview(text);
    setDirty(text !== originalContent);
    clearTimeout(autosaveTimer);
    if (text !== originalContent && !conflictPaused) autosaveTimer = setTimeout(save, AUTOSAVE_DELAY);
  }
  updateEditTableButtonState();
});
```

- [ ] **Step 4: Rewrite `save()` with a single-flight guard, `expectedModifiedTime`, and 409 handling**

`save()` and `forceSave()` (Step 5) must share ONE single-flight queue, not two independent ones — otherwise an autosave/Ctrl+S normal save can race a force-save that was just triggered from the conflict dialog: the force-save clears `conflictPaused` before its own PUT resolves, so a normal save that slips in during that window would fire concurrently with `expectedModifiedTime` still equal to the stale, pre-conflict value, either false-conflicting against the force-save's own imminent write or having the force-save silently overwrite it right after. Both are funneled through `runSave(force)` below so only one PUT is ever in flight at a time regardless of which path triggered it.

Replace the existing `save()` (`main.js:670-698`) with:

```js
async function save() {
  if (!view || conflictPaused) return;
  clearTimeout(autosaveTimer);
  await runSave(false);
}

// Single-flight queue shared by save() and forceSave() (Step 5) -- see the note
// above this step for why they cannot have independent guards. At most one
// PUT is ever in flight; a call that arrives while one is already running only
// sets a flag, consumed once by the in-flight call's `finally` block (any
// further calls that arrive during THAT window just re-set the same flag, so
// many rapid calls still coalesce into a single follow-up, not one per call).
async function runSave(force) {
  if (saveInFlight) {
    saveQueued = true;
    queuedForce = queuedForce || force;
    return;
  }
  saveInFlight = true;
  try {
    await performSave(force);
  } finally {
    saveInFlight = false;
    if (saveQueued) {
      const nextForce = queuedForce;
      saveQueued = false;
      queuedForce = false;
      runSave(nextForce);
    }
  }
}

async function performSave(force) {
  const content = view.state.doc.toString();
  if (!force && content === originalContent) {
    setDirty(false);
    return;
  }
  saveBtn.disabled = true;
  statusEl.textContent = 'Saving...';

  const body = force
    ? { content, force: true }
    : { content, expectedModifiedTime: lastKnownModifiedTime };
  const res = await fetch(`/api/file/${encodeURIComponent(fileId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!force && res.status === 409) {
    // Deliberately does NOT adopt `modifiedTime` from the 409 body as the new
    // `lastKnownModifiedTime` -- the spec doesn't ask for it, and doing so
    // would make the next normal save silently overwrite the other writer's
    // change if `conflictPaused` were ever cleared without going through an
    // actual reload (the only two ways out are Reload, which re-establishes
    // `lastKnownModifiedTime` from a fresh GET, and force-save, which sends
    // `force: true` unconditionally and doesn't depend on this value at all).
    conflictPaused = true;
    clearTimeout(autosaveTimer);
    saveBtn.disabled = false;
    statusEl.textContent = 'Conflict';
    openConflictDialog();
    return;
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    statusEl.textContent = `Save failed: ${err.error || res.status}`;
    saveBtn.disabled = false;
    return;
  }

  const data = await res.json();
  lastKnownModifiedTime = data.modifiedTime;
  originalContent = content;
  const current = view.state.doc.toString();
  setDirty(current !== originalContent);
  if (current !== originalContent && !conflictPaused) autosaveTimer = setTimeout(save, AUTOSAVE_DELAY);
}
```

- [ ] **Step 5: Add the conflict dialog's open/resolve logic**

Add near `save()`:

```js
function openConflictDialog() {
  if (conflictDialogEl.open) return;
  conflictDialogEl.showModal();
}

// Native <dialog> fires a cancelable "cancel" event on Escape before "close".
// Without suppressing it, Escape would dismiss this dialog while leaving
// conflictPaused stuck true forever (save() returns immediately at its first
// line for the rest of the session, with no further sign to the user) --
// this dialog is deliberately not dismissible except via its own two buttons.
conflictDialogEl.addEventListener('cancel', (e) => e.preventDefault());

conflictReloadBtn.addEventListener('click', async () => {
  // Error-handling rule from the design spec: close any open table session
  // before the reload proceeds, so a session isn't left pointing at a text
  // range the incoming full-document replace may not even contain anymore.
  // Calls closeMarkdownTableSession() directly (not just tableModalEl.close())
  // because dialog.close() is asynchronous -- see Task 3 Step 4's comment --
  // and this ordering must happen before reloadFromDrive() proceeds, not at
  // some later point after this handler has already moved on.
  if (tableModalEl.open) {
    closeMarkdownTableSession();
    tableModalEl.close(); // closes the visible dialog; its own later "close"
                           // event re-runs closeMarkdownTableSession(), which
                           // is idempotent (see Task 3 Step 3's comment)
  }
  // Spec's error-handling rule: if the reload itself fails, the conflict
  // dialog stays up rather than silently closing, so the user isn't left
  // thinking the conflict was resolved when it wasn't. Only close the dialog
  // (conflictPaused is cleared inside reloadFromDrive() itself, on success)
  // once the reload has actually succeeded.
  const ok = await reloadFromDrive();
  if (ok) {
    conflictDialogEl.close();
  } else {
    statusEl.textContent = 'Reload failed, try again';
  }
});

conflictForceSaveBtn.addEventListener('click', async () => {
  conflictDialogEl.close();
  conflictPaused = false;
  await forceSave();
});

async function forceSave() {
  if (!view) return;
  await runSave(true);
}
```

- [ ] **Step 6: Build check**

Run: `npm run build`

Expected: `esbuild build complete`, no errors.

- [ ] **Step 7: Commit**

```bash
git add public/src/main.js
git commit -m "Add client-side save-conflict handling with single-flight save guard

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_011suRv6LV68Sgp5fD6j8WBs"
```

---

### Task 7: Local end-to-end verification

**Files:** none (verification only).

- [ ] **Step 1: Part A live verification (Playwright)**

Run: `npm run build && npm start`, open the app on a markdown file with an existing GFM table. Verify each item from the spec's Testing section:

- Toolbar "Edit as grid" button opens the dialog.
- Hovering the mouse over a table's line range in the editor pane shows the floating button; moving away hides it; clicking it opens the dialog with that table's data.
- Click-to-select + type-to-edit a cell (type-to-replace) works.
- Tab/Enter/Shift+Enter navigate and commit across cells, including at the grid's edges (first/last row/column) without throwing or wrapping unexpectedly.
- Ctrl/Cmd+C range copy after a click+drag selection works both before and after navigating with Tab/Enter.
- Escape cancels a cell's edit without closing the dialog; Escape with no cell editing closes the dialog.
- With the dialog open, pressing Tab repeatedly never moves focus outside the dialog (confirms the native focus trap).
- Clicking the `::backdrop` area and clicking "Done" both close the dialog correctly, running the same cleanup (grid destroyed, `markdownTableSession` cleared, focus returned to the editor).
- "Insert table" (grid-size picker in the toolbar) opens the dialog immediately for a newly-inserted, empty table.

- [ ] **Step 2: Part B live verification**

Using the same devtools-`fetch` approach as Task 5 Step 4 (a real authenticated session, not a mock):

- Two `PUT`s sent in **strict sequence** (the second only after the first's response arrives) to the same file with different `expectedModifiedTime` values: the first succeeds, the second returns `409`. (Per the design spec's non-atomicity note, this is not meaningful as a truly simultaneous test — the server-side check has an unavoidable TOCTOU window between `getFileMeta` and `updateFileContent`.)
- A subsequent `force: true` `PUT` succeeds and its returned `modifiedTime` becomes the new baseline (confirm via a following normal save, with no `expectedModifiedTime` staleness, succeeding).
- In the actual editor UI: trigger a conflict (e.g. edit the same file in two tabs, save in one, then edit-and-wait-for-autosave in the other), confirm the conflict dialog appears and autosave does not fire again (no further network `PUT` requests, checked via the Network tab) until "Reload" or "Save over" is clicked.
- Rename the file via the filename field, then make an edit and let autosave fire: confirm it does **not** false-conflict (the rename's returned `modifiedTime` was correctly adopted as the new baseline).
- Type continuously so autosave is about to fire, then immediately press Ctrl/Cmd+S: confirm only one `PUT` request is sent (check the Network tab), not two overlapping ones.
- Trigger a conflict while the table-edit dialog is open (e.g. save from another tab first, then let autosave fire while the dialog is open in this tab): confirm the conflict dialog opens on top and is interactive (its buttons are clickable), and that clicking "Reload" correctly closes the table dialog first, then reloads.

- [ ] **Step 3: Regression check**

Open a standalone `.csv` or `.tsv` file: confirm `#table-pane` still renders and behaves exactly as before (dblclick-to-edit unchanged, `#table-toolbar`'s search/add-row/add-column still wired to it, no dialog involved). Open a YAML contact card file: confirm `#card-pane` is unaffected. Confirm neither of these file kinds' save behavior regressed (still autosaves, `Save` button still works) — Part B's changes touch `save()` itself, which is shared by every file kind.

- [ ] **Step 4: Report findings**

If any live-verification step in Tasks 4 or 7 surfaced a discrepancy from this plan's assumptions (e.g. `grid.modules` not reachable as written, `RowComponent.getCells()` ordering not matching the range's column-index space, `<dialog>` backdrop-click behavior differing across the tested browser), fix it in the relevant task's file and note the fix in that task's commit message — do not silently work around it without recording why, matching this codebase's existing convention of "verified live" comments explaining non-obvious behavior.
