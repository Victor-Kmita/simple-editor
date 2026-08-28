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

  function syncFromDoc() {
    editor.setValue(doc.toJS());
    lastValue = editor.getValue();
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
  });

  return {
    editor,
    loadDocument(newDoc) {
      doc = newDoc;
      syncFromDoc();
    },
  };
}
