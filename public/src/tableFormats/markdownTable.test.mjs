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

test('regression: a blank middle cell does not shift later cells left', () => {
  const doc = '| A | B | C |\n| --- | --- | --- |\n| 1 |  | 3 |\n';
  const state = stateFor(doc);
  const result = readTableAtCursor({ state }, 40);
  assert.ok(result);
  assert.deepEqual(result.columns, ['A', 'B', 'C']);
  assert.deepEqual(result.rows, [['1', '', '3']]);
});

test('regression: a literal pipe in a cell round-trips through serialize and read', () => {
  const text = serializeMarkdownTable([['a|b', 'c']], ['X', 'Y']);
  const state = stateFor(text);
  const result = readTableAtCursor({ state }, 2);
  assert.ok(result);
  assert.deepEqual(result.columns, ['X', 'Y']);
  assert.deepEqual(result.rows, [['a|b', 'c']]);
});

test('regression: readTableAtCursor succeeds at the exact table start and end offsets', () => {
  const doc = '| A | B |\n| --- | --- |\n| 1 | 2 |\n';
  const state = stateFor(doc);
  const interior = readTableAtCursor({ state }, 2);
  assert.ok(interior);
  const atStart = readTableAtCursor({ state }, interior.from);
  const atEnd = readTableAtCursor({ state }, interior.to);
  assert.ok(atStart, 'expected a result at the table start offset');
  assert.ok(atEnd, 'expected a result at the table end offset');
  assert.deepEqual(atStart.columns, ['A', 'B']);
  assert.deepEqual(atEnd.columns, ['A', 'B']);
});

test('regression: a cell with a backslash immediately before a pipe round-trips exactly', () => {
  const value = 'a\\|b'; // 4 literal chars: a, backslash, pipe, b
  const text = serializeMarkdownTable([[value, 'other']], ['X', 'Y']);
  const state = stateFor(text);
  const result = readTableAtCursor({ state }, 2);
  assert.ok(result);
  assert.deepEqual(result.columns, ['X', 'Y']);
  assert.deepEqual(result.rows, [[value, 'other']]);
});

test('regression: a cell ending in a bare backslash (no pipe) round-trips exactly', () => {
  const value = 'abc\\'; // 4 literal chars: a, b, c, backslash
  const text = serializeMarkdownTable([[value, 'other']], ['X', 'Y']);
  const state = stateFor(text);
  const result = readTableAtCursor({ state }, 2);
  assert.ok(result);
  assert.deepEqual(result.rows, [[value, 'other']]);
});

test('readTableAtCursor parses mixed GFM alignment markers from the delimiter row', () => {
  const doc = '| Left | Center | Right | None |\n| :--- | :---: | ---: | --- |\n| a | b | c | d |\n';
  const state = stateFor(doc);
  const result = readTableAtCursor({ state }, 2);
  assert.ok(result);
  assert.deepEqual(result.align, ['l', 'c', 'r', '']);
});

test('serializeMarkdownTable renders alignment markers from the align option', () => {
  const text = serializeMarkdownTable([['a', 'b', 'c']], ['Left', 'Center', 'Right'], ['l', 'c', 'r']);
  const lines = text.trim().split('\n');
  assert.equal(lines[1], '| :--- | :----: | ----: |');
});

test('serializeMarkdownTable defaults to no alignment markers when align is omitted', () => {
  const text = serializeMarkdownTable([['a', 'b']], ['X', 'Y']);
  const lines = text.trim().split('\n');
  assert.equal(lines[1], '| - | - |');
});

test('regression: GFM alignment round-trips through read then serialize unchanged', () => {
  const original = '| Left | Center | Right |\n| :--- | :---: | ---: |\n| a | b | c |\n';
  const state = stateFor(original);
  const result = readTableAtCursor({ state }, 2);
  assert.ok(result);
  const reserialized = serializeMarkdownTable(result.rows, result.columns, result.align);
  const reState = stateFor(reserialized);
  const reResult = readTableAtCursor({ state: reState }, 2);
  assert.deepEqual(reResult.align, result.align);
  assert.deepEqual(reResult.align, ['l', 'c', 'r']);
});
