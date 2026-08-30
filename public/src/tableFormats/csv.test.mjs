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

test('pads ragged rows to the header column count with empty cells', () => {
  const result = parseCsv('A,B,C\n1,2\n3,4,5,6\n', ',');
  assert.deepEqual(result.columns, ['A', 'B', 'C']);
  assert.deepEqual(result.rows, [
    ['1', '2', ''],
    ['3', '4', '5'],
  ]);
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
