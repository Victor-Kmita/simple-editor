import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument } from 'yaml';
import { parseCardFile, applyDiffOps } from './cardDocument.js';

test('recognizes a .yaml file with a known kind', () => {
  const result = parseCardFile('john.yaml', 'text/yaml', 'kind: contact\nname: John\n');
  assert.ok(result);
  assert.equal(result.kind, 'contact');
  assert.equal(result.doc.getIn(['name']), 'John');
});

test('rejects an unknown kind', () => {
  const result = parseCardFile('x.yaml', 'text/yaml', 'kind: widget\nname: X\n');
  assert.equal(result, null);
});

test('rejects a prototype-chain kind instead of false-accepting it', () => {
  const result = parseCardFile('x.yaml', 'text/yaml', 'kind: __proto__\nname: X\n');
  assert.equal(result, null);
});

test('rejects a .json file even if it has a matching kind field', () => {
  const result = parseCardFile('x.json', 'application/json', '{"kind":"contact","name":"X"}');
  assert.equal(result, null);
});

test('rejects invalid YAML instead of throwing', () => {
  const result = parseCardFile('x.yaml', 'text/yaml', 'kind: [contact\n');
  assert.equal(result, null);
});

test('applyDiffOps preserves comments outside the changed node', () => {
  const src = [
    'kind: contact',
    'name: Ada Lovelace',
    '# work email, not personal',
    'emails:',
    '  - type: work',
    '    value: ada@example.com',
  ].join('\n') + '\n';
  const doc = parseDocument(src);
  applyDiffOps(doc, [
    { type: 'set', path: ['name'], value: 'Ada L.' },
    { type: 'set', path: ['emails', 0, 'value'], value: 'ada@new.example' },
  ]);
  const out = doc.toString();
  assert.match(out, /# work email, not personal/);
  assert.match(out, /name: Ada L\./);
  assert.match(out, /value: ada@new\.example/);
});

test('applyDiffOps appends and removes array items', () => {
  const doc = parseDocument('kind: contact\nname: Ada\nemails:\n  - type: work\n    value: a@b.com\n');
  applyDiffOps(doc, [{ type: 'insert', path: ['emails'], value: { type: 'home', value: 'c@d.com' } }]);
  assert.equal(doc.toString().includes('home'), true);
  applyDiffOps(doc, [{ type: 'remove', path: ['emails'], index: 0 }]);
  const out = doc.toString();
  assert.equal(out.includes('a@b.com'), false);
  assert.equal(out.includes('c@d.com'), true);
});
