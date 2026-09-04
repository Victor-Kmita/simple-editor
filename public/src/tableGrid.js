import { TabulatorFull as Tabulator } from 'tabulator-tables';
import 'tabulator-tables/dist/css/tabulator.css';

const DELETE_FIELD = '__delete';

function makeDeleteColumnDef() {
  return {
    field: DELETE_FIELD,
    title: '',
    formatter: 'buttonCross',
    width: 40,
    hozAlign: 'center',
    headerSort: false,
    frozen: true,
    // Excluded from clipboard export (Tabulator's Export module otherwise falls
    // back to `column.visible && column.field` for any column without an explicit
    // `clipboard` flag, and this column has both) -- verified live: without this,
    // Ctrl/Cmd+C copy prefixed every row with a spurious empty tab-delimited field
    // for this UI-only button column, which isn't part of the document's data.
    clipboard: false,
    cellClick: (e, cell) => cell.getRow().delete(),
  };
}

function toRowObjects(fields, rows) {
  return rows.map((row) => {
    const obj = {};
    fields.forEach((field, i) => {
      obj[field] = row[i] ?? '';
    });
    return obj;
  });
}

function fromRowObjects(fields, data) {
  return data.map((obj) => fields.map((field) => obj[field] ?? ''));
}

export function mountTableGrid(container, initialColumns, initialRows, onDataChanged) {
  let columns = initialColumns.slice();
  let fields = columns.map((_, i) => `col${i}`);

  // `container` holds exactly one child: the actual Tabulator mount point.
  // The app's own toolbar (search input, add-row/add-column buttons) lives
  // in editor.html and is wired directly to this module's public API
  // (`grid`, `loadData`, `getData`) by main.js; this module renders no UI
  // chrome of its own. The mount is a separate element nested inside
  // `container` (not `container` itself) so that `container` is a genuine
  // DOM ancestor of Tabulator's root - required for the paste-event guard
  // below, which relies on `container`'s listeners running strictly before
  // (capture) and after (bubble) anything Tabulator attaches to its own
  // root, regardless of when Tabulator itself gets around to registering
  // its paste listener (verified empirically to be deferred past this
  // function's return, not synchronous during construction, which broke an
  // earlier version of this guard that used `container` as the Tabulator
  // root directly: same-element bubble-phase ordering depends on
  // registration order, and Tabulator's own listener could end up
  // registered after the wrapper's, running the guard's "clear + emit"
  // step before any row mutation happened instead of after).
  const gridEl = document.createElement('div');
  container.appendChild(gridEl);

  // Tabulator's default header rendering does `el.innerHTML = title` unsanitized
  // (verified against the installed v6.5.2 source: Column.js's
  // _formatColumnHeaderTitle falls through to `el.innerHTML = contents` whenever
  // no titleFormatter is set). A CSV/TSV header row or a markdown table's header
  // row is untrusted document content, so without this a title like
  // `<img src=x onerror=...>` executes script in the app's own origin just from
  // opening a file. Returning a real DOM Text node here (rather than a string,
  // even an escaped one) is handled by Column.js's own formatHeader switch
  // (`contents instanceof Node` -> `el.appendChild(contents)`), which sidesteps
  // HTML entirely -- no escaping logic to get wrong.
  //
  // Deliberately reads `cell.getColumn().getDefinition().title` instead of
  // `cell.getValue()`: the mock cell's getValue() returns whatever title string
  // Column.js's _buildColumnHeaderTitle passed down, which for a genuinely empty
  // title is the literal sentinel string "&nbsp;" (its `def.title || "&nbsp;"`
  // fallback) -- indistinguishable from a real column literally titled "&nbsp;".
  // Reading the column's own definition directly returns the real title (including
  // a real empty string) with no sentinel involved, so an empty-titled column
  // renders as a blank header instead of the literal visible text "&nbsp;".
  function renderHeaderTitle(cell) {
    const title = cell.getColumn().getDefinition().title;
    return document.createTextNode(title == null ? '' : String(title));
  }

  function buildColumnDef(field, title) {
    return {
      title,
      field,
      editor: 'input',
      titleFormatter: renderHeaderTitle,
      headerContextMenu: () => [
        {
          label: 'Rename column',
          action: (e, column) => {
            const currentField = column.getField();
            const idx = fields.indexOf(currentField);
            if (idx === -1) return;
            const newTitle = window.prompt('New column name', columns[idx]);
            if (newTitle === null || newTitle === '') return;
            columns[idx] = newTitle;
            column.updateDefinition({ title: newTitle }).then(() => emitChange());
          },
        },
        {
          label: 'Delete column',
          action: (e, column) => {
            const currentField = column.getField();
            const idx = fields.indexOf(currentField);
            if (idx === -1) return;
            fields.splice(idx, 1);
            columns.splice(idx, 1);
            grid.deleteColumn(currentField).then(() => emitChange());
          },
        },
      ],
    };
  }

  function buildAllColumnDefs() {
    return [makeDeleteColumnDef(), ...fields.map((field, i) => buildColumnDef(field, columns[i]))];
  }

  const grid = new Tabulator(gridEl, {
    data: toRowObjects(fields, initialRows),
    columns: buildAllColumnDefs(),
    layout: 'fitDataFill',
    movableColumns: true,
    addRowPos: 'bottom',
    clipboard: true,
    // The spec calls for paste to land "into a selected range of cells/rows"
    // (Excel/Sheets semantics), not always append new rows at the bottom --
    // 'insert' (the default, used up through Task 9) always appended, which
    // is now more visibly wrong since selectableRange's Excel-like range-
    // selection UI implies range-paste semantics. 'range' is a real built-in
    // pair, not a guess: verified against the installed v6.5.2 source
    // (SelectRange module's extensions/clipboard/{pasteActions,pasteParsers}.js,
    // registered into Clipboard.pasteActions/pasteParsers via SelectRange's
    // moduleExtensions) -- there is no generic "range" concept in Clipboard.js
    // itself. Both anchor on `selectRange.activeRange`'s actual start CELL
    // object (via indexOf into the same visible-columns list on both the
    // parser and action sides), not a raw guessed position, so unlike
    // Tabulator's default "table" parser this doesn't need the previous
    // custom pasteParser's workaround for the frozen delete-button column
    // silently absorbing position 0 -- the anchor is the real clicked column,
    // wherever it is in that list.
    clipboardPasteAction: 'range',
    clipboardPasteParser: 'range',
    // Default is 'focus', which enters edit mode on the very first click and
    // never lets a cell sit in the plain "selected" state. Tabulator's
    // Keybindings module no-ops the copy shortcut while an editor is active,
    // and every way out of edit mode moves focus outside `.tabulator`
    // entirely, which also blocks the shortcut (it requires focus inside the
    // table) - so with 'focus', Ctrl/Cmd+C is unreachable in normal use.
    // 'dblclick' leaves a single click in the plain selected state Tabulator
    // copies from, matching the Excel/Sheets model this feature already
    // assumes for paste.
    editTriggerEvent: 'dblclick',
    // Default clipboardCopyRowRange is 'active', which copies every visible
    // row regardless of what's selected - verified empirically that with
    // only editTriggerEvent changed, Ctrl/Cmd+C on a single selected cell
    // copied the entire table. 'range' copies from the active cell/row
    // range instead, which requires selectableRange (Tabulator's Excel-like
    // click-to-select-a-cell, drag/shift-click-to-extend range selection).
    // clipboardCopyConfig disables the column-header row Tabulator's export
    // otherwise prepends even to a single-cell selection, so a one-cell copy
    // yields just that cell's value, not "Header\nValue".
    selectableRange: true,
    clipboardCopyRowRange: 'range',
    clipboardCopyConfig: { columnHeaders: false },
    // SelectRange auto-selects cell [0,0] on load (and after every data reload,
    // selectableRangeInitializeDefault, default true) so keyboard range-navigation
    // works before any click. Verified empirically that with the frozen
    // delete-button column occupying visible column index 0, that default range
    // anchored range-paste (clipboardPasteAction/clipboardPasteParser: 'range'
    // above) on the delete column instead of a real data column: pasting with
    // nothing manually selected silently shifted every value one column to the
    // right, dumping the first pasted column into the invisible delete-button
    // field.
    //
    // Tried disabling selectableRangeInitializeDefault outright first, but that
    // leaves `activeRange` permanently `false` until a cell is clicked, and
    // SelectRange's own selectedRows()/selectedColumns() (used by Ctrl/Cmd+C's
    // export path, `clipboardCopyRowRange: 'range'` above) call
    // `this.activeRange.getRows()`/`getColumns()` with no falsy guard --
    // confirmed live that this throws an uncaught TypeError on Ctrl/Cmd+C with
    // nothing ever clicked, a real regression in the exact copy path Task 10
    // fixed. Tabulator already warns about this general situation (a frozen
    // column that isn't the range header, in combination with selectRange) via
    // its own console.warn in SelectRange.js -- the officially-supported fix is
    // `selectableRangeRows`, which marks the first visible column as a
    // dedicated "range row header": excluded from cell-range selection/paste
    // math (createDefaultRange() picks visibleCells[1] instead of [0], and
    // every range-bounds calculation in Range.js/SelectRange.js special-cases
    // it), while leaving `activeRange` always truthy so Ctrl/Cmd+C's export
    // path never sees a falsy activeRange. Verified live after switching: the
    // one-time console warning is gone, the default range now anchors on the
    // first real data column, Ctrl/Cmd+C with nothing clicked no longer throws,
    // and the delete-button column's own cellClick (row delete) still works
    // unaffected (a separate Tabulator hook, cell-mousedown, not cellClick).
    selectableRangeRows: true,
    // Verified live (Task 7) against the installed v6.5.2 source: Tabulator's own
    // Keybindings module (Keybindings.js) binds Tab/Shift+Tab to the "navNext"/
    // "navPrev" actions by default, and Edit.js's initialize() only skips
    // subscribing to them when `this.confirm("edit-nav-disabled")` returns true --
    // a hook SelectRange.js *does* register (unconditionally, once selectableRange
    // is on) specifically to suppress this. In the shipped build the two modules'
    // initialize() order leaves that hook not yet registered at the point Edit.js
    // checks it, so Edit's own Tab handler (keybindingNavigateNext ->
    // navigateRight() -> nextCell.getComponent().edit()) still runs. Its listener
    // sits on `table.element` (inside `container`), a bubble-phase ancestor closer
    // to the event target than this file's own `container`-level onGridKeydown
    // listener below -- so it fires FIRST, committing the current cell via its own
    // path and opening an editor on the destination cell PRE-FILLED with that
    // cell's existing value (cursor at the end). onGridKeydown's own Tab branch
    // then runs on top of that: typing to "replace" the destination cell actually
    // appends after its old value, since `isEditingNow()` is already true by then
    // (confirmed empirically: Tab from a "Name" cell onto a "Role" cell containing
    // "Engineer", then typing "X", left the cell reading "EngineerX" instead of
    // "X"). Explicitly disabling both default bindings here hands Tab/Shift+Tab
    // entirely to this file's own onGridKeydown (which commits via `e.target.blur()`
    // then calls moveActiveRange without opening an editor, matching Enter's
    // already-correct behavior) -- confirmed live after this fix that Tab/Shift+Tab
    // no longer auto-opens the destination cell, and that `e.target.blur()` alone
    // (with Tabulator's own committer now out of the way) still reliably commits
    // the typed value, so no separate explicit-commit code path is needed. No
    // behavior change for a SELECTED-but-not-editing cell: Edit.js's
    // `keybindingNavigateNext`/`navigatePrev` already no-op there (both default
    // to `cell = this.currentCell`, which is only truthy while editing), and
    // SelectRange.js's own `_handleKeyDown` doesn't handle Tab at all (only
    // Enter/Backspace/Delete) -- so Tab on a merely-selected cell was already
    // falling through to the browser's native focus movement before this
    // change (trapped inside the dialog by the focus-trap check below), and
    // still does after it.
    keybindings: { navNext: false, navPrev: false },
  });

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

  let pasting = false;

  function emitChange() {
    if (pasting) return;
    onDataChanged(columns.slice(), fromRowObjects(fields, grid.getData()));
  }

  // A multi-row clipboard paste otherwise fires onDataChanged once per pasted
  // row: Tabulator's "insert" paste action (table.addData -> rowManager.addRows)
  // runs its Promise executor synchronously, dispatching "rowAdded"+"dataChanged"
  // per row *before* the paste() method goes on to dispatch "clipboardPasted"
  // (verified empirically: with listeners on both, the observed order for a
  // 2-row paste was ["dataChanged", "dataChanged", "clipboardPasted"], not the
  // reverse). So a guard set inside a "clipboardPasted" handler is too late to
  // suppress those row-level events. Instead, bracket the native DOM "paste"
  // event itself on `container`, a genuine ancestor of `gridEl` (Tabulator's
  // root): a capture-phase listener on `container` necessarily runs before
  // any listener Tabulator attaches to `gridEl` or its descendants
  // (capturing always proceeds from the outermost ancestor inward, before
  // the event even reaches the target), and a bubble-phase listener on
  // `container` necessarily runs after them (bubbling proceeds from the
  // target outward, so it reaches a farther ancestor last). This holds
  // regardless of when Tabulator gets around to registering its own paste
  // listener - verified empirically that this differs from a same-element
  // setup, where Tabulator's clipboard listener turned out to be attached
  // asynchronously (after this function returns), which broke a same-element
  // version of this guard: a bubble-phase listener registered on the same
  // element as Tabulator's own fires in registration order, so ours would
  // run its "clear + emit" step before Tabulator had even attached its own
  // listener, let alone processed the paste.
  // Named (not inline) so destroy() below can remove exactly these two listeners.
  function onPasteCapture() {
    pasting = true;
  }
  function onPasteBubble() {
    pasting = false;
    emitChange();
  }
  container.addEventListener('paste', onPasteCapture, true);
  container.addEventListener('paste', onPasteBubble);

  // Tabulator's setColumns/setData throw if called before the table has
  // finished its own async build (verified empirically: calling loadData
  // synchronously right after mountTableGrid returns threw inside Tabulator
  // and left the table in a mixed state). Queue a load requested before
  // that point and apply it once "tableBuilt" fires.
  let tableReady = false;
  let pendingLoad = null;

  function applyLoad(newColumns, newRows) {
    columns = newColumns.slice();
    fields = columns.map((_, i) => `col${i}`);
    grid.setColumns(buildAllColumnDefs());
    grid.setData(toRowObjects(fields, newRows));
  }

  grid.on('tableBuilt', () => {
    tableReady = true;
    if (pendingLoad) {
      const { newColumns, newRows } = pendingLoad;
      pendingLoad = null;
      applyLoad(newColumns, newRows);
    }
  });

  // Tabulator fires "dataChanged" for cell edits, row adds, row deletes and
  // row updates alike (verified against the installed source: each of those
  // code paths dispatches "dataChanged" right after its specific event), so
  // subscribing to it alone covers all row-level mutations without the
  // double-firing that subscribing to cellEdited/rowAdded/rowDeleted as well
  // would cause.
  grid.on('dataChanged', emitChange);

  grid.on('columnMoved', () => {
    const displayedFields = grid.getColumns()
      .map((column) => column.getField())
      .filter((field) => field !== DELETE_FIELD);
    const newColumns = displayedFields.map((field) => columns[fields.indexOf(field)]);
    fields = displayedFields;
    columns = newColumns;
    emitChange();
  });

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
    // Removes this instance's own paste listeners (registered on `container`, the
    // persistent mount point passed in, not the `gridEl` that a caller might already
    // be about to clear) and destroys the underlying Tabulator instance. Without
    // this, repeatedly opening/closing markdown-table sessions (each call re-mounts
    // a fresh grid into the same #table-grid-mount) left every previous instance and
    // its listener pair alive indefinitely.
    destroy() {
      container.removeEventListener('paste', onPasteCapture, true);
      container.removeEventListener('paste', onPasteBubble);
      container.removeEventListener('keydown', onGridKeydownCapture, true);
      container.removeEventListener('keydown', onGridKeydown);
      grid.destroy();
    },
  };
}
