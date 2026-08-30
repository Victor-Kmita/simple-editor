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
