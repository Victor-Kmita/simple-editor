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
  let nextFieldId = fields.length;

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.placeholder = 'Search...';
  searchInput.setAttribute('aria-label', 'Search table');
  container.appendChild(searchInput);

  const gridEl = document.createElement('div');
  container.appendChild(gridEl);

  const toolbar = document.createElement('div');
  const addRowBtn = document.createElement('button');
  addRowBtn.type = 'button';
  addRowBtn.textContent = 'Add row';
  addRowBtn.setAttribute('aria-label', 'Add row');
  const addColBtn = document.createElement('button');
  addColBtn.type = 'button';
  addColBtn.textContent = 'Add column';
  addColBtn.setAttribute('aria-label', 'Add column');
  toolbar.appendChild(addRowBtn);
  toolbar.appendChild(addColBtn);
  container.appendChild(toolbar);

  function buildColumnDef(field, title) {
    return {
      title,
      field,
      editor: 'input',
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

  // Tabulator's built-in "table" paste parser falls back to matching pasted
  // columns by position (columnManager.columnsByIndex) when it can't match
  // a header row by title or field name. Verified empirically that this
  // positional list includes our frozen delete-button column at index 0,
  // which silently absorbs the first pasted value and shifts every other
  // value one column to the left, dropping the last real column's data.
  // This custom parser mirrors the built-in one's title/field/positional
  // priority but matches only against our own `columns`/`fields`, which
  // never include the delete column.
  function pasteParser(clipboard) {
    const lines = clipboard.split('\n');
    if (!lines.length || (lines.length === 1 && lines[0].split('\t').length < 2)) {
      return false;
    }
    const grid2d = lines.map((line) => line.split('\t'));

    let headerFields = grid2d[0].map((value) => {
      const idx = columns.findIndex((title) => value && title && value.trim() === title.trim());
      return idx === -1 ? null : fields[idx];
    });
    let hasHeader = headerFields.every((f) => f !== null);

    if (!hasHeader) {
      headerFields = grid2d[0].map((value) => (value && fields.includes(value.trim()) ? value.trim() : null));
      hasHeader = headerFields.every((f) => f !== null);
    }

    const dataRows = hasHeader ? grid2d.slice(1) : grid2d;
    const fieldMap = hasHeader ? headerFields : fields;

    return dataRows.map((line) => {
      const obj = {};
      line.forEach((value, i) => {
        if (fieldMap[i]) obj[fieldMap[i]] = value;
      });
      return obj;
    });
  }

  const grid = new Tabulator(gridEl, {
    data: toRowObjects(fields, initialRows),
    columns: buildAllColumnDefs(),
    layout: 'fitDataFill',
    movableColumns: true,
    addRowPos: 'bottom',
    clipboard: true,
    clipboardPasteAction: 'insert',
    clipboardPasteParser: pasteParser,
  });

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
  // event itself: a capture-phase listener on `container` (an ancestor of
  // Tabulator's root element) necessarily runs before Tabulator's own
  // bubble-phase paste listener, and a bubble-phase listener on the same
  // `container` necessarily runs after it (bubbling reaches the closer
  // ancestor, Tabulator's root element, before the farther one) - verified
  // empirically with a synthetic "paste" event dispatched on a cell element.
  container.addEventListener('paste', () => {
    pasting = true;
  }, true);

  container.addEventListener('paste', () => {
    pasting = false;
    emitChange();
  });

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
    nextFieldId = fields.length;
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

  addRowBtn.addEventListener('click', () => {
    const emptyRow = {};
    fields.forEach((field) => {
      emptyRow[field] = '';
    });
    grid.addRow(emptyRow);
  });

  addColBtn.addEventListener('click', () => {
    const title = window.prompt('New column name');
    if (!title) return;
    const field = `col${nextFieldId}`;
    nextFieldId += 1;
    columns.push(title);
    fields.push(field);
    grid.addColumn(buildColumnDef(field, title)).then(() => emitChange());
  });

  searchInput.addEventListener('input', () => {
    const query = searchInput.value.trim().toLowerCase();
    if (!query) {
      grid.clearFilter();
      return;
    }
    grid.setFilter((data) => fields.some((field) => String(data[field] ?? '').toLowerCase().includes(query)));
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
  };
}
