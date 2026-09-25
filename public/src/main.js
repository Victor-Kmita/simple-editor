import { EditorView, keymap } from '@codemirror/view';
import { EditorState, EditorSelection, Compartment } from '@codemirror/state';
import { basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { Table } from '@lezer/markdown';
import { languages } from '@codemirror/language-data';
import { LanguageDescription } from '@codemirror/language';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import MarkdownIt from 'markdown-it';
import { liveMarkdown } from './livemd.js';
import { parseCardFile } from './cardDocument.js';
import { mountCardForm } from './cardForm.js';
import { parseCsv, serializeCsv } from './tableFormats/csv.js';
import { mountTableGrid } from './tableGrid.js';
import { readTableAtCursor, serializeMarkdownTable } from './tableFormats/markdownTable.js';
import { tableHoverPlugin } from './tableHoverPlugin.js';

const md = new MarkdownIt({ html: false, linkify: true });

const params = new URLSearchParams(location.search);
const fileId = params.get('fileId');

const filenameEl = document.getElementById('filename');
const docIconFallbackEl = document.getElementById('doc-icon-fallback');
const docIconImgEl = document.getElementById('doc-icon-img');
const statusEl = document.getElementById('status');
const saveBtn = document.getElementById('save-btn');
const previewEl = document.getElementById('preview-pane');
const panesEl = document.getElementById('panes');
const editorPaneEl = document.getElementById('editor-pane');
const mdFormatBarEl = document.getElementById('md-format-bar');
const dividerEl = document.getElementById('divider');
const cardPaneEl = document.getElementById('card-pane');
const newCardBtn = document.getElementById('new-card-btn');
const rawToggleBtn = document.getElementById('raw-toggle-btn');
const tablePaneEl = document.getElementById('table-pane');
const tableGridMountEl = document.getElementById('table-grid-mount');
const tableOversizedNoticeEl = document.getElementById('table-oversized-notice');
const tableMalformedNoticeEl = document.getElementById('table-malformed-notice');
const tableSearchInput = document.getElementById('table-search');
const tableAddRowBtn = document.getElementById('table-add-row-btn');
const tableAddColBtn = document.getElementById('table-add-col-btn');
const editTableBtn = document.getElementById('edit-table-btn');
const tableModalEl = document.getElementById('table-modal');
const tableModalGridMountEl = document.getElementById('table-modal-grid-mount');
const tableModalSearchInput = document.getElementById('table-modal-search');
const tableModalAddRowBtn = document.getElementById('table-modal-add-row-btn');
const tableModalAddColBtn = document.getElementById('table-modal-add-col-btn');
const tableModalDoneBtn = document.getElementById('table-modal-done-btn');
const conflictDialogEl = document.getElementById('conflict-dialog');
const conflictReloadBtn = document.getElementById('conflict-reload-btn');
const conflictForceSaveBtn = document.getElementById('conflict-force-save-btn');

const TABLE_ROW_LIMIT = 1000;

let originalContent = '';
let currentFileName = '';
let view;
let autosaveTimer = null;
let parentFolderId = null;
let fileKind = 'markdown';
let cardEditor = null;
let rawViewActive = false;
let tableEditor = null;
let currentTableDelimiter = null;
let tableTrailingNewline = false;
let markdownTableSession = null; // { from, to } of the text range currently being grid-edited
let lastKnownModifiedTime = null;
let saveInFlight = false;
let saveQueued = false;
let queuedForce = false;
let currentSavePromise = null; // resolves once runSave's whole queue (including any
                                // queued follow-up) has fully drained; see renameCurrentFile
let conflictPaused = false; // true while the conflict dialog is open or pending resolution

const AUTOSAVE_DELAY = 2000;

const NEW_CONTACT_TEMPLATE = [
  'kind: contact', 'name: ""', 'org: ""', 'title: ""', 'emails: []',
  'phones: []', 'address: ""', 'birthday: ""', 'notes: ""', 'urls: []',
  'socialProfiles: []', 'photo: ""', 'lastContactDate: ""', 'nextFollowUp: ""',
].join('\n') + '\n';

const SPLIT_KEY = 'md-editor:pane-split';
let splitRatio = parseFloat(localStorage.getItem(SPLIT_KEY));
if (!(splitRatio >= 0.1 && splitRatio <= 0.9)) splitRatio = 0.5;

const MODE_KEY = 'md-editor:mode';
const EDIT_MODES = ['plain', 'markdown', 'split'];
const MODE_LABELS = { plain: 'Plain', markdown: 'Markdown', split: 'Split', view: 'View' };
let savedMode = localStorage.getItem(MODE_KEY);
if (!EDIT_MODES.includes(savedMode)) savedMode = 'split';
let viewActive = false;

const modeBtn = document.getElementById('mode-btn');
const modeMenu = document.getElementById('mode-menu');
const modeLabelEl = document.getElementById('mode-label');

const fullDecorations = liveMarkdown(true);
const markerDecorations = liveMarkdown(false);
const liveMarkdownCompartment = new Compartment();

function currentMode() {
  return viewActive ? 'view' : savedMode;
}

// Below this width there isn't room for two side-by-side panes (see the
// `@media (max-width: 768px)` block in style.css, which this constant must
// stay in sync with). 'split' mode falls back to single-pane (editor only,
// same as 'plain'/'markdown') rather than a real vertical stack: on a
// ~375-430px phone each half of a stacked split would be too short to be
// useful, and the existing #mode-btn menu already lets a mobile user flip
// to 'view' to read the rendered preview instead.
const MOBILE_BREAKPOINT = window.matchMedia('(max-width: 768px)');

function applyLayout() {
  // The mobile formatting bar (shown by a max-width:768px rule in style.css)
  // only makes sense for markdown; #editor-pane is also shown for the raw
  // view of CSV/schema-card files. In 'view' mode the whole pane is hidden.
  // Also hidden while there is no editor (no fileId, loading, failed load).
  mdFormatBarEl.hidden = fileKind !== 'markdown' || !view;
  if (fileKind === 'schema-card') {
    cardPaneEl.style.display = rawViewActive ? 'none' : 'block';
    editorPaneEl.style.display = rawViewActive ? '' : 'none';
    previewEl.style.display = 'none';
    dividerEl.style.display = 'none';
    editorPaneEl.style.flexBasis = '100%';
    return;
  }
  if (fileKind === 'table') {
    tablePaneEl.style.display = rawViewActive ? 'none' : 'block';
    editorPaneEl.style.display = rawViewActive ? '' : 'none';
    previewEl.style.display = 'none';
    dividerEl.style.display = 'none';
    editorPaneEl.style.flexBasis = '100%';
    return;
  }
  if (fileKind !== 'markdown') {
    editorPaneEl.style.display = '';
    previewEl.style.display = 'none';
    dividerEl.style.display = 'none';
    editorPaneEl.style.flexBasis = '100%';
    return;
  }
  const mode = currentMode();
  const showSplit = mode === 'split' && !MOBILE_BREAKPOINT.matches;
  editorPaneEl.style.display = mode === 'view' ? 'none' : '';
  previewEl.style.display = mode === 'view' || showSplit ? '' : 'none';
  dividerEl.style.display = showSplit ? '' : 'none';
  editorPaneEl.style.flexBasis = showSplit ? `${splitRatio * 100}%` : '100%';
  modeLabelEl.textContent = MODE_LABELS[mode];
  modeMenu.querySelectorAll('[data-mode]').forEach((item) => {
    item.classList.toggle('active', item.dataset.mode === mode);
  });
}
applyLayout();
// Re-run layout when crossing the mobile breakpoint (window resize, phone
// rotation, or a desktop window dragged narrow) so 'split' mode's fallback
// above engages/disengages without needing a mode change or reload.
MOBILE_BREAKPOINT.addEventListener('change', applyLayout);

function setMode(mode) {
  if (mode === 'view') {
    viewActive = true;
  } else {
    savedMode = mode;
    viewActive = false;
    localStorage.setItem(MODE_KEY, mode);
    if (view) {
      view.dispatch({
        effects: liveMarkdownCompartment.reconfigure(
          mode === 'plain' ? markerDecorations : fullDecorations
        ),
      });
    }
  }
  applyLayout();
}

modeBtn.addEventListener('click', () => toggleMenu(modeMenu));
modeMenu.querySelectorAll('[data-mode]').forEach((item) => {
  item.addEventListener('click', () => {
    setMode(item.dataset.mode);
    closeMenus();
  });
});

const FONT_KEY = 'md-editor:editor-font';
const fontBtn = document.getElementById('font-btn');

function applyEditorFont(prose) {
  editorPaneEl.classList.toggle('prose-font', prose);
  const label = prose ? 'Monospace font' : 'Proportional font';
  fontBtn.title = label;
  fontBtn.setAttribute('aria-label', label);
  fontBtn.classList.toggle('active', prose);
}
applyEditorFont(localStorage.getItem(FONT_KEY) === 'prose');

fontBtn.addEventListener('click', () => {
  const prose = !editorPaneEl.classList.contains('prose-font');
  applyEditorFont(prose);
  localStorage.setItem(FONT_KEY, prose ? 'prose' : 'mono');
});

dividerEl.addEventListener('mousedown', (e) => {
  e.preventDefault();
  document.body.classList.add('dragging');
  const rect = panesEl.getBoundingClientRect();
  const onMove = (ev) => {
    splitRatio = Math.min(0.9, Math.max(0.1, (ev.clientX - rect.left) / rect.width));
    applyLayout();
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.body.classList.remove('dragging');
    localStorage.setItem(SPLIT_KEY, String(splitRatio));
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
});

function renderPreview(text) {
  previewEl.innerHTML = md.render(text);
}

function syncFilenameSize() {
  filenameEl.size = Math.max(filenameEl.value.length, 1);
}

async function renameCurrentFile() {
  const name = filenameEl.value.trim();
  if (!name || name === currentFileName) {
    filenameEl.value = currentFileName;
    syncFilenameSize();
    return;
  }
  // Wait for any in-flight save to finish before issuing the rename PATCH:
  // the PATCH and a concurrent save's PUT response can otherwise arrive out
  // of order, and if the PATCH lands after the PUT, lastKnownModifiedTime
  // below ends up set to the PATCH's (now-stale) timestamp -- causing the
  // next legitimate save to spuriously 409. This does not close the mirror
  // race (a save starting after this await, using the pre-rename
  // lastKnownModifiedTime, racing this PATCH) -- left open deliberately, see
  // progress.md's final-review-fixes entry.
  if (saveInFlight && currentSavePromise) {
    // Only waiting for the save to no longer be in flight, not for it to
    // succeed -- a rejected save (network error, etc.) must not skip the
    // PATCH below or its own error-handling path.
    await currentSavePromise.catch(() => {});
  }
  const res = await fetch(`/api/file/${encodeURIComponent(fileId)}/name`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    statusEl.textContent = `Rename failed: ${err.error || res.status}`;
    filenameEl.value = currentFileName;
    syncFilenameSize();
    return;
  }
  const data = await res.json();
  currentFileName = data.name;
  lastKnownModifiedTime = data.modifiedTime;
  filenameEl.value = data.name;
  syncFilenameSize();
}

filenameEl.addEventListener('input', syncFilenameSize);
filenameEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    filenameEl.blur();
  }
});
filenameEl.addEventListener('blur', renameCurrentFile);

function setDirty(dirty) {
  saveBtn.disabled = !dirty;
  statusEl.textContent = dirty ? 'Unsaved changes' : 'Saved';
}

function hideTablePane() {
  // tableOversizedNoticeEl is a child of tablePaneEl (Task 6's markup). Relocate it
  // to a full-width banner directly above #panes before hiding tablePaneEl below,
  // so the "Showing plain text instead" message survives instead of disappearing
  // along with the pane it lives in (verified empirically: hiding tablePaneEl
  // without this left the notice with a real DOM presence but a getBoundingClientRect
  // squeezed to 0 width, off past the right edge of the viewport, because the
  // sibling editorPaneEl's flexBasis is forced to 100% below). This downgrade to
  // 'other' is permanent for the rest of this document's session (mirroring the
  // schema-card fallback, which also never reverts), so the notice never needs to
  // move back.
  if (tableOversizedNoticeEl.parentElement !== document.body) {
    tableOversizedNoticeEl.style.padding = '16px 24px';
    document.body.insertBefore(tableOversizedNoticeEl, panesEl);
  }
  // applyLayout()'s fallback branch (fileKind !== 'markdown', once fileKind has been
  // downgraded to 'other') never touches tablePaneEl itself, only editorPaneEl — so
  // without this, a table pane left visible from before the downgrade (display:
  // 'block') stays visible and stale, with its search/add-row/add-col listeners
  // still wired to the old tableEditor. Verified live: on a restore-to-oversized,
  // the old grid stayed on screen next to the newly-restored raw text, and clicking
  // its still-live "Add row" button re-serialized the stale grid and overwrote the
  // just-restored document. Called from both oversized fallback branches below.
  tablePaneEl.style.display = 'none';
  rawToggleBtn.style.display = 'none';
}

// Spec requirement: "malformed CSV/TSV ... still opens in grid mode with a warning
// banner (same visual treatment as an invalid-YAML warning in the card editor)".
// The card editor has no such document-level banner to mirror (parseCardFile just
// returns null on a parse failure and the file falls back to fileKind 'other' with
// no notice at all) -- verified by reading cardDocument.js/cardForm.js rather than
// assuming the spec's cross-reference still matches the shipped code. Reusing
// #table-oversized-notice's structural pattern (a banner directly above the
// toolbar, toggled by a 'hidden' class) is the closest actual precedent in this
// codebase. Called from every parseCsv() call site that can leave the grid mounted
// (loadFile's non-oversized branch, reloadFromDrive's non-oversized branch, and
// rawToggleBtn's grid-remount branch) so a clean re-parse also clears a stale
// warning left over from a previous malformed load.
function showCsvErrors(parsed) {
  const hasErrors = parsed.errors && parsed.errors.length > 0;
  tableMalformedNoticeEl.textContent = hasErrors
    ? `This file has ${parsed.errors.length} formatting ${parsed.errors.length === 1 ? 'issue' : 'issues'} (unbalanced quotes or similar), showing the best-effort parse.`
    : '';
  tableMalformedNoticeEl.classList.toggle('hidden', !hasErrors);
}

function pushTableToDoc(columns, rows) {
  let text = serializeCsv(rows, columns, currentTableDelimiter);
  // Papa.unparse never adds a trailing newline for non-empty data (verified
  // empirically), so a file that originally ended in \n would otherwise lose
  // it on the first grid edit, showing as a spurious unsaved-changes diff.
  if (tableTrailingNewline && !text.endsWith('\n')) text += '\n';
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
}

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

// Shared with the updateListener below: recomputes "Edit as grid"'s disabled state
// from the current cursor position. Needed here too because closing a session
// (Done) never dispatches a CM transaction on its own (markdownTableSession = null
// plus view.focus() triggers no ViewUpdate), so without an explicit call the
// button was left showing whatever disabled state the session forced at open time
// until the next unrelated keystroke or click moved the cursor. Verified live:
// clicking Done while the cursor's mapped position was still inside the
// just-edited table left the button disabled until a further click.
function updateEditTableButtonState() {
  if (fileKind !== 'markdown' || markdownTableSession) return;
  const table = readTableAtCursor(view, view.state.selection.main.head);
  editTableBtn.disabled = !table;
}

function openTableSessionFor(table) {
  openMarkdownTableSession(table.from, table.to, table.columns, table.rows, table.align);
}

editTableBtn.addEventListener('click', () => {
  const table = readTableAtCursor(view, view.state.selection.main.head);
  if (table) openTableSessionFor(table);
});

// #table-toolbar (search, Add row, Add column) is shared by both grid modes:
// a standalone CSV/TSV file (loadFile's fileKind === 'table' branch) and an inline
// markdown-table session (openMarkdownTableSession, which reuses #table-pane without
// ever entering that branch). Registered once here, at module scope, operating on
// whichever grid `tableEditor` currently points to via its public grid/loadData/getData
// API -- rather than inside loadFile()'s table-specific block, which left these dead
// during a markdown session (visible, since #table-toolbar is a child of the now-shown
// #table-pane, but never wired to anything).
tableSearchInput.addEventListener('input', () => {
  if (!tableEditor) return;
  const query = tableSearchInput.value.trim().toLowerCase();
  if (!query) {
    tableEditor.grid.clearFilter();
    return;
  }
  tableEditor.grid.setFilter(
    (data) => Object.values(data).some((v) => String(v ?? '').toLowerCase().includes(query))
  );
});

tableAddRowBtn.addEventListener('click', () => {
  if (!tableEditor) return;
  // Safe as a pure hoist: grid.addRow() fires Tabulator's own "dataChanged" event,
  // which tableGrid.js already routes to whichever onDataChanged callback was bound
  // at mount time (pushTableToDoc for a CSV file, syncMarkdownTableSession for a
  // session) -- so this doesn't need to know which mode is currently active.
  tableEditor.grid.addRow({});
});

tableAddColBtn.addEventListener('click', () => {
  if (!tableEditor) return;
  const title = window.prompt('New column name');
  if (!title) return;
  const { columns, rows } = tableEditor.getData();
  const newColumns = [...columns, title];
  const newRows = rows.map((r) => [...r, '']);
  // loadData() (unlike addColumn()) doesn't emit a dataChanged event on its own, so
  // this handler must push the change to the document itself -- and, unlike Add row,
  // must pick the right destination explicitly: pushTableToDoc() always serializes as
  // CSV and replaces the whole document, which is correct for a standalone CSV/TSV
  // file but would silently clobber an open markdown session's document with CSV text
  // (and get dropped entirely by tableSessionGuard besides, since it carries no
  // TABLE_SESSION_SYNC annotation).
  tableEditor.loadData(newColumns, newRows);
  if (markdownTableSession) {
    syncMarkdownTableSession(newColumns, newRows);
  } else {
    pushTableToDoc(newColumns, newRows);
  }
});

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
//
// A `click` event's target is the two events' common ancestor when `mousedown`
// and `mouseup` land on different elements -- so a cell-range drag-select
// started inside the grid (mousedown on a cell) and released outside the
// dialog's box bubbles up to a `click` whose target is tableModalEl itself,
// which would close the dialog mid-drag. Recording the mousedown target and
// requiring both events to have hit the backdrop rules that out.
let tableModalMousedownOnBackdrop = false;
tableModalEl.addEventListener('mousedown', (e) => {
  tableModalMousedownOnBackdrop = e.target === tableModalEl;
});
tableModalEl.addEventListener('click', (e) => {
  if (e.target === tableModalEl && tableModalMousedownOnBackdrop) tableModalEl.close();
  tableModalMousedownOnBackdrop = false;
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

async function loadFile() {
  const res = await fetch(`/api/file/${encodeURIComponent(fileId)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    filenameEl.value = 'Error';
    syncFilenameSize();
    statusEl.textContent = err.error || `HTTP ${res.status}`;
    return;
  }
  const file = await res.json();
  const isMarkdownFile =
    /\.(md|markdown)$/i.test(file.name || '') ||
    ['text/markdown', 'text/x-markdown'].includes(file.mimeType);
  fileKind = isMarkdownFile ? 'markdown' : 'other';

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

  let parsedCard = null;
  if (fileKind === 'other') {
    parsedCard = parseCardFile(file.name, file.mimeType, file.content);
    if (parsedCard) fileKind = 'schema-card';
  }

  if (fileKind !== 'markdown') {
    for (const btn of [formatBtn, tableBtn, modeBtn, editTableBtn]) {
      (btn.closest('.dropdown') || btn).style.display = 'none';
    }
  }
  if (fileKind === 'schema-card') {
    newCardBtn.style.display = '';
  }
  if (fileKind === 'schema-card' || fileKind === 'table') {
    rawToggleBtn.style.display = '';
  }
  if (fileKind !== 'markdown') applyLayout();
  currentFileName = file.name;
  filenameEl.value = file.name;
  filenameEl.disabled = false;
  syncFilenameSize();
  if (file.iconLink) {
    docIconImgEl.onerror = () => {
      docIconImgEl.hidden = true;
      docIconFallbackEl.hidden = false;
    };
    docIconImgEl.src = file.iconLink;
    docIconImgEl.hidden = false;
    docIconFallbackEl.hidden = true;
  }
  parentFolderId = file.parentId || null;
  folderBtn.disabled = !parentFolderId;
  const folderLabel = parentFolderId ? 'Open folder in Drive' : 'Location unavailable';
  folderBtn.title = folderLabel;
  folderBtn.setAttribute('aria-label', folderLabel);
  originalContent = file.content;
  lastKnownModifiedTime = file.modifiedTime;
  if (fileKind === 'markdown') renderPreview(originalContent);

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

  const langExtensions = [];
  if (fileKind === 'markdown') {
    langExtensions.push(
      markdown({ codeLanguages: languages, extensions: [Table] }),
      liveMarkdownCompartment.of(savedMode === 'plain' ? markerDecorations : fullDecorations),
      tableHoverPlugin(openTableSessionFor)
    );
  } else {
    const desc = LanguageDescription.matchFilename(languages, file.name);
    if (desc) {
      try {
        langExtensions.push(await desc.load());
      } catch {
        /* fall back to plain text */
      }
    }
  }

  view = new EditorView({
    state: EditorState.create({
      doc: originalContent,
      extensions: [
        basicSetup,
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        ...langExtensions,
        EditorView.lineWrapping,
        updateListener,
      ],
    }),
    parent: document.getElementById('editor-pane'),
  });
  // Reveal the mobile formatting bar now that an editor exists (idempotent).
  applyLayout();

  if (fileKind === 'schema-card') {
    cardEditor = mountCardForm(cardPaneEl, parsedCard.schema, parsedCard.doc, (doc) => {
      const text = doc.toString();
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    });
  }

  if (fileKind === 'table') {
    const parsed = parseCsv(originalContent, currentTableDelimiter);
    tableTrailingNewline = /\n$/.test(originalContent);
    if (parsed.rows.length > TABLE_ROW_LIMIT) {
      tableOversizedNoticeEl.textContent =
        `This file has ${parsed.rows.length} rows, over the ${TABLE_ROW_LIMIT}-row table-view limit. Showing plain text instead.`;
      tableOversizedNoticeEl.classList.remove('hidden');
      fileKind = 'other';
      hideTablePane();
      applyLayout();
    } else {
      showCsvErrors(parsed);
      // Search/Add row/Add column listeners are registered once at module scope
      // (see the top-level `tableSearchInput`/`tableAddRowBtn`/`tableAddColBtn`
      // listeners above), shared with the markdown-table-session grid.
      tableEditor = mountTableGrid(tableGridMountEl, parsed.columns, parsed.rows, pushTableToDoc);
    }
  }

  setDirty(false);
}

async function save() {
  if (!view || conflictPaused) return;
  clearTimeout(autosaveTimer);
  await runSave(false);
}

// Single-flight queue shared by save() and forceSave() -- see the note above
// this step for why they cannot have independent guards. At most one PUT is
// ever in flight; a call that arrives while one is already running only sets
// a flag, consumed once by the in-flight call's `finally` block (any further
// calls that arrive during THAT window just re-set the same flag, so many
// rapid calls still coalesce into a single follow-up, not one per call).
async function runSave(force) {
  if (saveInFlight) {
    saveQueued = true;
    queuedForce = queuedForce || force;
    return currentSavePromise;
  }
  saveInFlight = true;
  currentSavePromise = (async () => {
    try {
      await performSave(force);
    } finally {
      saveInFlight = false;
      if (saveQueued) {
        const nextForce = queuedForce;
        saveQueued = false;
        queuedForce = false;
        // Awaited (not fire-and-forget) so currentSavePromise only resolves once
        // the whole queue has drained -- see renameCurrentFile, which awaits this
        // promise to avoid racing its PATCH against an in-flight save's PUT.
        await runSave(nextForce);
      } else {
        currentSavePromise = null;
      }
    }
  })();
  return currentSavePromise;
}

async function performSave(force) {
  // Guards against a normal save that was queued (via runSave's single-flight
  // drain) behind an in-flight PUT that itself came back 409: without this,
  // the drain in runSave's `finally` fires unconditionally once the in-flight
  // call finishes, so a queued non-force save would fire a second PUT right
  // after the first one just set conflictPaused = true and opened the dialog,
  // contradicting "no further PUT until the dialog is resolved". Force-save is
  // exempt because conflictForceSaveBtn's handler clears conflictPaused before
  // calling forceSave(), so a genuine force-save is never blocked by this.
  if (!force && conflictPaused) return;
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

function openConflictDialog() {
  if (conflictDialogEl.open) return;
  conflictDialogEl.showModal();
}

// Native <dialog> fires a cancelable "cancel" event on Escape before "close".
// Without suppressing it, Escape would dismiss this dialog while leaving
// conflictPaused stuck true forever (save() returns immediately at its first
// line for the rest of the session, with no further sign to the user) --
// this dialog is deliberately not dismissible except via its own two buttons.
//
// preventDefault()'ing "cancel" is NOT sufficient on its own. Per the HTML
// close-watcher spec, a dialog's "cancel" event is only cancelable while the
// window still holds "history-action user activation", and each
// preventDefault()'d cancel consumes that activation -- verified live: after
// one printable keypress (which grants activation), Escape #1 fires a
// cancelable "cancel" (successfully prevented here), but Escape #2 fires
// "cancel" with cancelable=false, which closes the dialog anyway via the
// native "close" event, regardless of this listener.
//
// The real fix is the capture-phase keydown listener below, which stops
// Escape from ever reaching the point of firing "cancel" at all (verified
// live: with it in place, four consecutive Escapes produce no "cancel" event
// whatsoever). This "cancel" listener and the "close" listener below are both
// kept as defense in depth, not as the primary defense.
conflictDialogEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') e.preventDefault();
}, { capture: true });

conflictDialogEl.addEventListener('cancel', (e) => e.preventDefault());

// Belt-and-suspenders safety net: if "close" ever fires while conflictPaused
// is still true (e.g. the keydown/cancel guards above are ever bypassed by a
// future browser behavior change), re-open the dialog rather than silently
// leaving saving dead for the rest of the session. Deferred via setTimeout
// because "close" fires while the dialog is mid-teardown; showModal() called
// synchronously from inside its own "close" handler is unreliable.
conflictDialogEl.addEventListener('close', () => {
  if (conflictPaused) setTimeout(() => openConflictDialog(), 0);
});

conflictReloadBtn.addEventListener('click', async () => {
  // Error-handling rule from the design spec: close any open table session
  // before the reload proceeds, so a session isn't left pointing at a text
  // range the incoming full-document replace may not even contain anymore.
  // Calls closeMarkdownTableSession() directly (not just tableModalEl.close())
  // because dialog.close() is asynchronous -- see the comment on the table
  // modal's own "close" listener -- and this ordering must happen before
  // reloadFromDrive() proceeds, not at some later point after this handler
  // has already moved on.
  if (tableModalEl.open) {
    closeMarkdownTableSession();
    tableModalEl.close(); // closes the visible dialog; its own later "close"
                           // event re-runs closeMarkdownTableSession(), which
                           // is idempotent
  }
  // Spec's error-handling rule: if the reload itself fails, the conflict
  // dialog stays up rather than silently closing, so the user isn't left
  // thinking the conflict was resolved when it wasn't. Only close the dialog
  // (conflictPaused is cleared inside reloadFromDrive() itself, on success)
  // once the reload has actually succeeded.
  const ok = await reloadFromDrive();
  if (ok) {
    conflictDialogEl.close();
    // If the table modal was open above, its own "close" call above already
    // ran view.focus() while the conflict dialog was still modal -- a no-op,
    // since the editor was inert at that point -- and by the time this
    // dialog's own focus-restore runs, the element it would restore focus to
    // may already have been removed from the DOM (the table grid mount was
    // cleared). Re-focus the editor explicitly so the user isn't left with
    // focus stranded on document.body. Verified live: without this, focus
    // landed on document.body after Reload closed both dialogs.
    view.focus();
  } else {
    statusEl.textContent = 'Reload failed, try again';
  }
});

conflictForceSaveBtn.addEventListener('click', async () => {
  // Clear conflictPaused before close(): the dialog's own "close" listener
  // (below) re-opens the dialog if conflictPaused is still true when "close"
  // fires, so this ordering matters, not just style.
  conflictPaused = false;
  conflictDialogEl.close();
  await forceSave();
});

async function forceSave() {
  if (!view) return;
  await runSave(true);
}

function applyFormat(mark) {
  if (!view) return;
  const { from, to } = view.state.selection.main;
  if (from === to) {
    view.dispatch({
      changes: { from, insert: mark + mark },
      selection: { anchor: from + mark.length },
    });
  } else {
    view.dispatch({
      changes: [
        { from, insert: mark },
        { from: to, insert: mark },
      ],
      selection: EditorSelection.range(from + mark.length, to + mark.length),
    });
  }
  view.focus();
}

function applyLinePrefix(prefix) {
  if (!view) return;
  const line = view.state.doc.lineAt(view.state.selection.main.from);
  if (line.text.startsWith(prefix)) {
    view.dispatch({
      changes: { from: line.from, to: line.from + prefix.length },
      selection: { anchor: line.from },
    });
  } else {
    view.dispatch({
      changes: { from: line.from, insert: prefix },
      selection: { anchor: line.from + prefix.length },
    });
  }
  view.focus();
}

// Heading buttons of the mobile bar: replace any existing `#{1,6} ` prefix
// with the requested level; the same level again removes it. (The desktop
// menu's applyLinePrefix only toggles an exact prefix, and is left as is.)
function applyHeading(level) {
  if (!view) return;
  const sel = view.state.selection.main;
  const line = view.state.doc.lineAt(sel.from);
  // CommonMark ATX heading: up to 3 leading spaces, 1-6 hashes, then spaces or EOL.
  const existing = /^ {0,3}(#{1,6})(?: +|$)/.exec(line.text);
  const oldLen = existing ? existing[0].length : 0;
  const newPrefix = existing && existing[1].length === level ? '' : '#'.repeat(level) + ' ';
  const delta = newPrefix.length - oldLen;
  const remap = (pos) =>
    pos <= line.from + oldLen ? line.from + newPrefix.length : pos + delta;
  view.dispatch({
    changes: { from: line.from, to: line.from + oldLen, insert: newPrefix },
    selection: EditorSelection.range(remap(sel.anchor), remap(sel.head)),
  });
  view.focus();
}

// Keep the editor focused (and the iOS keyboard open) when a bar button is
// pressed: preventing default on pointerdown/mousedown stops the button from
// taking focus, so CodeMirror keeps its selection. The action runs on click.
mdFormatBarEl.addEventListener('pointerdown', (e) => e.preventDefault());
mdFormatBarEl.addEventListener('mousedown', (e) => e.preventDefault());
mdFormatBarEl.querySelectorAll('button').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.inline) applyFormat(btn.dataset.inline);
    else if (btn.dataset.heading) applyHeading(Number(btn.dataset.heading));
    else if (btn.dataset.prefix) applyLinePrefix(btn.dataset.prefix);
  });
});

const formatBtn = document.getElementById('format-btn');
const formatMenu = document.getElementById('format-menu');

function closeMenus() {
  document.querySelectorAll('.menu').forEach((m) => m.classList.add('hidden'));
}

function toggleMenu(menu) {
  const isOpen = !menu.classList.contains('hidden');
  closeMenus();
  if (!isOpen) menu.classList.remove('hidden');
}

formatBtn.addEventListener('click', () => toggleMenu(formatMenu));

formatMenu.querySelectorAll('[data-inline]').forEach((btn) => {
  btn.addEventListener('click', () => {
    applyFormat(btn.dataset.inline);
    closeMenus();
  });
});
formatMenu.querySelectorAll('[data-prefix]').forEach((btn) => {
  btn.addEventListener('click', () => {
    applyLinePrefix(btn.dataset.prefix);
    closeMenus();
  });
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.dropdown')) closeMenus();
});

const GRID_SIZE = 6;
const tableBtn = document.getElementById('table-btn');
const tableMenu = document.getElementById('table-menu');
const tableGrid = document.getElementById('table-grid');
const tableGridLabel = document.getElementById('table-grid-label');

function insertTable(cols, rows) {
  // A session already open (via #edit-table-btn, or a prior insert) has its own
  // guarded [from, to) range and mounted grid. Inserting more text here could land
  // inside that range (silently dropped by tableSessionGuard while this function
  // still computed a now-bogus tableFrom/tableTo and opened a second session on it),
  // or just outside it (still clobbering the open session's grid/state with no
  // warning when openMarkdownTableSession overwrites markdownTableSession and
  // re-mounts the DOM). Bailing out here keeps "Insert table" a no-op while a
  // session is open, exactly like it already is a no-op with no view attached.
  if (!view || markdownTableSession) return;
  const headerCells = Array.from({ length: cols }, (_, i) => `Header ${i + 1}`);
  const lines = [
    `| ${headerCells.join(' | ')} |`,
    `|${' --- |'.repeat(cols)}`,
    ...Array.from({ length: rows }, () => `|${'   |'.repeat(cols)}`),
  ];
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const prefix = line.length ? '\n\n' : '';
  const insertFrom = line.to;
  view.dispatch({
    changes: { from: insertFrom, insert: `${prefix}${lines.join('\n')}\n` },
    selection: { anchor: insertFrom + prefix.length + 2 },
  });
  view.focus();

  // Range of the table text just inserted, in the post-insertion document: starts
  // right after the prefix (skipped blank lines), ends right after the last row's
  // last character -- i.e. excluding the trailing '\n' appended above, matching
  // readTableAtCursor's node.to convention (serializeMarkdownTable appends its own
  // trailing '\n', so the guarded range must not already include one or the sync
  // dispatch would leave a duplicate/missing blank line).
  const tableFrom = insertFrom + prefix.length;
  const tableTo = tableFrom + lines.join('\n').length;
  const emptyRows = Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''));
  // A freshly grid-authored table has no pre-existing alignment to preserve.
  openMarkdownTableSession(tableFrom, tableTo, headerCells, emptyRows, []);
}

for (let r = 1; r <= GRID_SIZE; r++) {
  for (let c = 1; c <= GRID_SIZE; c++) {
    const cell = document.createElement('button');
    cell.className = 'grid-cell';
    cell.dataset.cols = c;
    cell.dataset.rows = r;
    cell.setAttribute('aria-label', `${c} x ${r} table`);
    cell.addEventListener('mouseenter', () => {
      tableGrid.querySelectorAll('.grid-cell').forEach((el) => {
        el.classList.toggle('on', el.dataset.cols <= c && el.dataset.rows <= r);
      });
      tableGridLabel.textContent = `${c} × ${r}`;
    });
    cell.addEventListener('click', () => {
      insertTable(c, r);
      closeMenus();
    });
    tableGrid.appendChild(cell);
  }
}
tableGrid.addEventListener('mouseleave', () => {
  tableGrid.querySelectorAll('.grid-cell').forEach((el) => el.classList.remove('on'));
  tableGridLabel.textContent = 'Insert table';
});

tableBtn.addEventListener('click', () => toggleMenu(tableMenu));

const historyBtn = document.getElementById('history-btn');
const historyModal = document.getElementById('history-modal');
const revisionListEl = document.getElementById('revision-list');
const revisionPreviewEl = document.getElementById('revision-preview');

function openModal(el) {
  el.classList.remove('hidden');
}
function closeModal(el) {
  el.classList.add('hidden');
}
document.querySelectorAll('.modal-close').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(document.getElementById(btn.dataset.close)));
});
document.querySelectorAll('.modal').forEach((m) => {
  m.addEventListener('click', (e) => {
    if (e.target === m) closeModal(m);
  });
});

async function reloadFromDrive() {
  // A version-history restore is a full-document replace with no annotation and no
  // `filter: false`: tableSessionGuard would silently drop it while a markdown table
  // session is open (it overlaps the guarded range by definition), leaving the rest
  // of this function to proceed as if the restore had applied -- originalContent
  // reassigned, preview repainted, setDirty(false) -- while the CodeMirror document
  // still held the pre-restore text, which the next autosave would then silently
  // push back to Drive, undoing the restore. Closing the session first (rather than
  // bypassing the filter for this one dispatch) is correct because the restored
  // revision may not even contain the table the session was editing.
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

  if (fileKind === 'table') {
    const reparsed = parseCsv(file.content, currentTableDelimiter);
    if (reparsed.rows.length <= TABLE_ROW_LIMIT) {
      tableTrailingNewline = /\n$/.test(file.content);
      showCsvErrors(reparsed);
      tableEditor.loadData(reparsed.columns, reparsed.rows);
    } else {
      // The restored revision is larger than the row-view limit — fall back
      // to raw text rather than show a silently-truncated grid. The brief's
      // sketch for this branch never set the notice text/visibility at all
      // (only loadFile()'s equivalent branch did) - fixed to match, so a
      // restore-triggered fallback explains itself the same way a load-time
      // one does, instead of silently dumping the user into raw text.
      tableOversizedNoticeEl.textContent =
        `This file has ${reparsed.rows.length} rows, over the ${TABLE_ROW_LIMIT}-row table-view limit. Showing plain text instead.`;
      tableOversizedNoticeEl.classList.remove('hidden');
      fileKind = 'other';
      rawViewActive = true;
      hideTablePane();
      applyLayout();
    }
  }

  setDirty(false);
  return true;
}

const AVATAR_COLORS = ['#1a73e8', '#d93025', '#f9ab00', '#34a853', '#a142f4'];

function avatarFor(text) {
  const el = document.createElement('span');
  el.className = 'avatar';
  const s = (text || '').trim();
  el.textContent = s ? s[0].toUpperCase() : '?';
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  el.style.background = AVATAR_COLORS[h % AVATAR_COLORS.length];
  return el;
}

function emptyItem(text) {
  const li = document.createElement('li');
  li.className = 'modal-empty';
  li.textContent = text;
  return li;
}

async function showRevision(revisionId, li) {
  revisionListEl.querySelectorAll('li').forEach((el) => el.classList.remove('selected'));
  li.classList.add('selected');
  revisionPreviewEl.textContent = 'Loading...';
  const res = await fetch(
    `/api/file/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}`
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    revisionPreviewEl.textContent = err.error || `HTTP ${res.status}`;
    return;
  }
  const { content } = await res.json();
  revisionPreviewEl.innerHTML = md.render(content);
}

async function restoreRevision(revisionId) {
  statusEl.textContent = 'Restoring...';
  const res = await fetch(
    `/api/file/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}/restore`,
    { method: 'POST' }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    statusEl.textContent = `Restore failed: ${err.error || res.status}`;
    return;
  }
  closeModal(historyModal);
  await reloadFromDrive();
}

async function openHistory() {
  openModal(historyModal);
  revisionListEl.innerHTML = '';
  revisionPreviewEl.innerHTML = '';
  revisionListEl.appendChild(emptyItem('Loading...'));

  const res = await fetch(`/api/file/${encodeURIComponent(fileId)}/revisions`);
  revisionListEl.innerHTML = '';
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    revisionListEl.appendChild(emptyItem(err.error || `HTTP ${res.status}`));
    return;
  }
  const { revisions } = await res.json();
  if (!revisions.length) {
    revisionListEl.appendChild(emptyItem('No revisions'));
    return;
  }

  for (const rev of revisions.slice().reverse()) {
    const li = document.createElement('li');
    const title = document.createElement('div');
    title.className = 'revision-title';
    title.textContent = new Date(rev.modifiedTime).toLocaleString();
    const meta = document.createElement('div');
    meta.className = 'revision-meta';
    const who = rev.lastModifyingUser
      ? rev.lastModifyingUser.displayName || rev.lastModifyingUser.emailAddress
      : '';
    const size = rev.size ? `${rev.size} B` : '';
    meta.textContent = [who, size].filter(Boolean).join(' · ');
    const restoreBtn = document.createElement('button');
    restoreBtn.className = 'text-btn revision-restore';
    restoreBtn.textContent = 'Restore';
    restoreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      restoreRevision(rev.id);
    });
    const info = document.createElement('div');
    info.className = 'revision-info';
    info.append(title, meta, restoreBtn);
    li.append(avatarFor(who), info);
    li.addEventListener('click', () => showRevision(rev.id, li));
    revisionListEl.appendChild(li);
  }
}

historyBtn.addEventListener('click', openHistory);

const shareBtn = document.getElementById('share-btn');
const shareModal = document.getElementById('share-modal');
const permissionListEl = document.getElementById('permission-list');
const shareForm = document.getElementById('share-add');
const shareEmailInput = document.getElementById('share-email');
const shareAddRole = document.getElementById('share-add-role');
const linkToggle = document.getElementById('link-toggle');
const linkRole = document.getElementById('link-role');
const copyLinkBtn = document.getElementById('copy-link-btn');
const shareStatusEl = document.getElementById('share-status');

let anyonePermission = null;

const shareSuggestionsEl = document.getElementById('share-email-suggestions');
let suggestTimer = null;
let suggestSeq = 0;

function hideSuggestions() {
  shareSuggestionsEl.classList.add('hidden');
  shareSuggestionsEl.innerHTML = '';
}

function renderSuggestions(results) {
  shareSuggestionsEl.innerHTML = '';
  if (!results.length) {
    hideSuggestions();
    return;
  }
  for (const { name, email } of results) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-item suggestion-item';
    const who = document.createElement('span');
    who.className = 'suggestion-who';
    const nameEl = document.createElement('span');
    nameEl.className = 'suggestion-name';
    nameEl.textContent = name;
    const emailEl = document.createElement('span');
    emailEl.className = 'suggestion-email';
    emailEl.textContent = email;
    who.append(nameEl, emailEl);
    btn.append(avatarFor(name), who);
    btn.addEventListener('click', () => {
      shareEmailInput.value = email;
      hideSuggestions();
      shareEmailInput.focus();
    });
    shareSuggestionsEl.appendChild(btn);
  }
  shareSuggestionsEl.classList.remove('hidden');
}

async function fetchSuggestions(query) {
  const seq = ++suggestSeq;
  try {
    const res = await fetch(`/api/contacts/search?q=${encodeURIComponent(query)}`);
    if (!res.ok) return;
    const { results } = await res.json();
    if (seq !== suggestSeq || shareEmailInput.value.trim().length < 2) return;
    renderSuggestions(results || []);
  } catch {
    /* suggestions are best-effort */
  }
}

shareEmailInput.addEventListener('input', () => {
  clearTimeout(suggestTimer);
  const q = shareEmailInput.value.trim();
  if (q.length < 2) {
    hideSuggestions();
    return;
  }
  suggestTimer = setTimeout(() => fetchSuggestions(q), 250);
});

function setShareStatus(text) {
  shareStatusEl.textContent = text;
}

async function shareRequest(path, options) {
  const res = await fetch(path, options);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

function renderPermissionRow(perm) {
  const li = document.createElement('li');
  li.appendChild(avatarFor(perm.displayName || perm.emailAddress || perm.type));
  const who = document.createElement('div');
  who.className = 'permission-who';
  const name = document.createElement('div');
  name.className = 'permission-name';
  name.textContent = perm.displayName || perm.emailAddress || perm.type;
  who.appendChild(name);
  if (perm.emailAddress && perm.displayName) {
    const email = document.createElement('div');
    email.className = 'permission-email';
    email.textContent = perm.emailAddress;
    who.appendChild(email);
  }
  li.appendChild(who);

  if (perm.role === 'owner') {
    const owner = document.createElement('span');
    owner.className = 'permission-email permission-owner';
    owner.textContent = 'Owner';
    li.appendChild(owner);
  } else {
    const roleSelect = document.createElement('select');
    roleSelect.className = 'role-select';
    for (const [value, label] of [
      ['reader', 'Viewer'],
      ['commenter', 'Commenter'],
      ['writer', 'Editor'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      roleSelect.appendChild(opt);
    }
    roleSelect.value = perm.role;
    roleSelect.addEventListener('change', async () => {
      try {
        await shareRequest(
          `/api/file/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(perm.id)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role: roleSelect.value }),
          }
        );
        setShareStatus('Role updated');
      } catch (err) {
        setShareStatus(`Failed to update role: ${err.message}`);
        refreshPermissions();
      }
    });
    li.appendChild(roleSelect);

    const removeBtn = document.createElement('button');
    removeBtn.className = 'icon-btn permission-remove';
    removeBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    removeBtn.title = 'Remove access';
    removeBtn.setAttribute('aria-label', 'Remove access');
    removeBtn.addEventListener('click', async () => {
      try {
        await shareRequest(
          `/api/file/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(perm.id)}`,
          { method: 'DELETE' }
        );
        setShareStatus('Access removed');
        refreshPermissions();
      } catch (err) {
        setShareStatus(`Failed to remove access: ${err.message}`);
      }
    });
    li.appendChild(removeBtn);
  }
  return li;
}

async function refreshPermissions() {
  permissionListEl.innerHTML = '';
  permissionListEl.appendChild(emptyItem('Loading...'));
  try {
    const { permissions } = await shareRequest(
      `/api/file/${encodeURIComponent(fileId)}/permissions`
    );
    permissionListEl.innerHTML = '';
    anyonePermission = permissions.find((p) => p.type === 'anyone') || null;
    linkToggle.checked = !!anyonePermission;
    linkRole.disabled = !anyonePermission;
    if (anyonePermission) linkRole.value = anyonePermission.role;

    const people = permissions.filter((p) => p.type !== 'anyone');
    if (!people.length) {
      permissionListEl.appendChild(emptyItem('No one has direct access'));
    }
    for (const perm of people) {
      permissionListEl.appendChild(renderPermissionRow(perm));
    }
  } catch (err) {
    permissionListEl.innerHTML = '';
    permissionListEl.appendChild(emptyItem(`Failed to load: ${err.message}`));
  }
}

shareForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearTimeout(suggestTimer);
  hideSuggestions();
  const email = shareEmailInput.value.trim();
  if (!email) return;
  try {
    await shareRequest(`/api/file/${encodeURIComponent(fileId)}/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, role: shareAddRole.value }),
    });
    shareEmailInput.value = '';
    setShareStatus(`Shared with ${email}`);
    refreshPermissions();
  } catch (err) {
    setShareStatus(`Failed to share: ${err.message}`);
  }
});

linkToggle.addEventListener('change', async () => {
  try {
    if (linkToggle.checked) {
      await shareRequest(`/api/file/${encodeURIComponent(fileId)}/permissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'anyone', role: linkRole.value }),
      });
      setShareStatus('Link access enabled');
    } else if (anyonePermission) {
      await shareRequest(
        `/api/file/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(anyonePermission.id)}`,
        { method: 'DELETE' }
      );
      setShareStatus('Link access disabled');
    }
  } catch (err) {
    setShareStatus(`Failed to change link access: ${err.message}`);
  }
  refreshPermissions();
});

linkRole.addEventListener('change', async () => {
  if (!anyonePermission) return;
  try {
    await shareRequest(
      `/api/file/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(anyonePermission.id)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: linkRole.value }),
      }
    );
    setShareStatus('Link role updated');
  } catch (err) {
    setShareStatus(`Failed to update link role: ${err.message}`);
    refreshPermissions();
  }
});

copyLinkBtn.addEventListener('click', async () => {
  const link = `https://drive.google.com/file/d/${fileId}/view`;
  try {
    await navigator.clipboard.writeText(link);
    setShareStatus('Link copied');
  } catch {
    setShareStatus(link);
  }
});

shareBtn.addEventListener('click', () => {
  setShareStatus('');
  openModal(shareModal);
  refreshPermissions();
});

const folderBtn = document.getElementById('folder-btn');
folderBtn.addEventListener('click', () => {
  if (!parentFolderId) return;
  window.open(`https://drive.google.com/drive/folders/${parentFolderId}`, '_blank');
});

rawToggleBtn.addEventListener('click', () => {
  if (rawViewActive) {
    const text = view.state.doc.toString();
    if (fileKind === 'schema-card') {
      const reparsed = parseCardFile(currentFileName, undefined, text);
      if (reparsed) cardEditor.loadDocument(reparsed.doc);
    } else if (fileKind === 'table') {
      const reparsed = parseCsv(text, currentTableDelimiter);
      tableTrailingNewline = /\n$/.test(text);
      showCsvErrors(reparsed);
      tableEditor.loadData(reparsed.columns, reparsed.rows);
    }
  }
  rawViewActive = !rawViewActive;
  rawToggleBtn.classList.toggle('active', rawViewActive);
  applyLayout();
});

newCardBtn.addEventListener('click', () => {
  if (!parentFolderId) return;
  const url = `/new?folderId=${encodeURIComponent(parentFolderId)}` +
    `&name=${encodeURIComponent('New Contact.yaml')}` +
    `&mimeType=${encodeURIComponent('text/yaml')}` +
    `&content=${encodeURIComponent(NEW_CONTACT_TEMPLATE)}`;
  window.open(url, '_blank');
});

saveBtn.addEventListener('click', save);
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') {
    e.preventDefault();
    save();
  }
  if (e.key === 'Escape') closeMenus();
});
window.addEventListener('beforeunload', (e) => {
  if (!saveBtn.disabled) e.preventDefault();
});

if (!fileId) {
  filenameEl.value = 'No file selected';
  syncFilenameSize();
} else {
  loadFile();
}
