import { EditorView, keymap } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import MarkdownIt from 'markdown-it';
import { liveMarkdown } from './livemd.js';

const md = new MarkdownIt({ html: false, linkify: true });

const params = new URLSearchParams(location.search);
const fileId = params.get('fileId');

const filenameEl = document.getElementById('filename');
const statusEl = document.getElementById('status');
const saveBtn = document.getElementById('save-btn');
const previewEl = document.getElementById('preview-pane');
const panesEl = document.getElementById('panes');
const editorPaneEl = document.getElementById('editor-pane');
const dividerEl = document.getElementById('divider');

let originalContent = '';
let view;

const SPLIT_KEY = 'md-editor:pane-split';
let splitRatio = parseFloat(localStorage.getItem(SPLIT_KEY));
if (!(splitRatio >= 0.1 && splitRatio <= 0.9)) splitRatio = 0.5;

let collapsed = null;
const toggleEditorBtn = document.getElementById('toggle-editor-btn');
const togglePreviewBtn = document.getElementById('toggle-preview-btn');

function applySplit() {
  editorPaneEl.style.display = collapsed === 'editor' ? 'none' : '';
  previewEl.style.display = collapsed === 'preview' ? 'none' : '';
  dividerEl.style.display = collapsed ? 'none' : '';
  editorPaneEl.style.flexBasis = collapsed === 'preview' ? '100%' : `${splitRatio * 100}%`;
  toggleEditorBtn.textContent = collapsed === 'editor' ? 'Show editor' : 'Hide editor';
  togglePreviewBtn.textContent = collapsed === 'preview' ? 'Show preview' : 'Hide preview';
  toggleEditorBtn.classList.toggle('active', collapsed === 'editor');
  togglePreviewBtn.classList.toggle('active', collapsed === 'preview');
}
applySplit();

function toggleCollapse(which) {
  collapsed = collapsed === which ? null : which;
  applySplit();
}

toggleEditorBtn.addEventListener('click', () => toggleCollapse('editor'));
togglePreviewBtn.addEventListener('click', () => toggleCollapse('preview'));

dividerEl.addEventListener('mousedown', (e) => {
  e.preventDefault();
  document.body.classList.add('dragging');
  const rect = panesEl.getBoundingClientRect();
  const onMove = (ev) => {
    splitRatio = Math.min(0.9, Math.max(0.1, (ev.clientX - rect.left) / rect.width));
    applySplit();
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

function setDirty(dirty) {
  saveBtn.disabled = !dirty;
  statusEl.textContent = dirty ? 'Unsaved changes' : 'Saved';
}

async function loadFile() {
  const res = await fetch(`/api/file/${encodeURIComponent(fileId)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    filenameEl.textContent = 'Error';
    statusEl.textContent = err.error || `HTTP ${res.status}`;
    return;
  }
  const file = await res.json();
  filenameEl.textContent = file.name;
  originalContent = file.content;
  renderPreview(originalContent);

  const updateListener = EditorView.updateListener.of((update) => {
    if (update.docChanged) {
      const text = update.state.doc.toString();
      renderPreview(text);
      setDirty(text !== originalContent);
    }
  });

  view = new EditorView({
    state: EditorState.create({
      doc: originalContent,
      extensions: [
        basicSetup,
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        markdown({ codeLanguages: languages }),
        liveMarkdown,
        updateListener,
      ],
    }),
    parent: document.getElementById('editor-pane'),
  });

  setDirty(false);
}

async function save() {
  if (!view) return;
  const content = view.state.doc.toString();
  saveBtn.disabled = true;
  statusEl.textContent = 'Saving...';

  const res = await fetch(`/api/file/${encodeURIComponent(fileId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    statusEl.textContent = `Save failed: ${err.error || res.status}`;
    saveBtn.disabled = false;
    return;
  }

  originalContent = content;
  setDirty(false);
}

saveBtn.addEventListener('click', save);
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') {
    e.preventDefault();
    save();
  }
});
window.addEventListener('beforeunload', (e) => {
  if (!saveBtn.disabled) e.preventDefault();
});

if (!fileId) {
  filenameEl.textContent = 'No file selected';
} else {
  loadFile();
}
