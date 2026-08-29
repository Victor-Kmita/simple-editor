import { JSONEditor } from '@json-editor/json-editor';
import { diffCard } from './cardDiff.js';
import { applyDiffOps } from './cardDocument.js';

export function mountCardForm(container, schema, initialDoc, onDocChanged) {
  let doc = initialDoc;
  let lastValue = null;

  const editor = new JSONEditor(container, {
    schema,
    theme: 'html',
    disable_edit_json: true,
    disable_properties: true,
    disable_collapse: true,
    show_errors: 'change',
  });

  function labelIconButtons() {
    container.querySelectorAll('button[class^="json-editor-btn-"]').forEach((btn) => {
      if (btn.getAttribute('aria-label')) return;
      const label = btn.textContent.trim();
      if (label) {
        btn.setAttribute('aria-label', label);
        btn.title = label;
      }
    });
  }

  function syncFromDoc() {
    editor.setValue(doc.toJS());
    lastValue = editor.getValue();
    labelIconButtons();
  }

  editor.on('ready', syncFromDoc);

  editor.on('change', () => {
    if (lastValue === null) return;
    const newValue = editor.getValue();
    const ops = diffCard(lastValue, newValue);
    if (ops.length) {
      applyDiffOps(doc, ops);
      onDocChanged(doc);
    }
    lastValue = newValue;
    labelIconButtons();
  });

  return {
    editor,
    loadDocument(newDoc) {
      doc = newDoc;
      syncFromDoc();
    },
  };
}
