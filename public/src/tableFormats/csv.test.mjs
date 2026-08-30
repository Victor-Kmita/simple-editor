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

test('pads a narrower row to the header column count with empty cells', () => {
  const result = parseCsv('A,B,C\n1,2\n', ',');
  assert.deepEqual(result.columns, ['A', 'B', 'C']);
  assert.deepEqual(result.rows, [['1', '2', '']]);
});

test('widens columns to the widest row instead of truncating a row wider than the header', () => {
  const result = parseCsv('A,B,C\n1,2\n3,4,5,6\n', ',');
  assert.deepEqual(result.columns, ['A', 'B', 'C', 'Column 4']);
  assert.deepEqual(result.rows, [
    ['1', '2', '', ''],
    ['3', '4', '5', '6'],
  ]);
  assert.deepEqual(result.errors, []);
});

test('widens even when the header itself is the narrowest row', () => {
  const result = parseCsv('A\n1,2,3\n', ',');
  assert.deepEqual(result.columns, ['A', 'Column 2', 'Column 3']);
  assert.deepEqual(result.rows, [['1', '2', '3']]);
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

test('handles large CSV files (200k rows) without stack overflow', () => {
  // Regression test: the previous spread-based columnCount computation
  // would throw RangeError at ~100k-130k rows due to argument spread.
  // This test verifies that parseCsv completes without throwing on large files.
  const header = 'A,B,C\n';
  const rows = Array(200000).fill('1,2,3').join('\n');
  const csv = header + rows + '\n';

  const result = parseCsv(csv, ',');
  assert.equal(result.columns.length, 3);
  assert.equal(result.rows.length, 200000);
  assert.ok(result.rows.every(row => row.length === 3));
});
