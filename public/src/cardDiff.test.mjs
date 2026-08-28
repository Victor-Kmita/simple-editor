import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffCard } from './cardDiff.js';

test('no-op when nothing changed', () => {
  const value = { name: 'Ada', emails: [{ type: 'work', value: 'a@b.com' }] };
  assert.deepEqual(diffCard(value, structuredClone(value)), []);
});

test('detects a top-level scalar change', () => {
  const ops = diffCard({ name: 'Ada' }, { name: 'Ada L.' });
  assert.deepEqual(ops, [{ type: 'set', path: ['name'], value: 'Ada L.' }]);
});

test('detects a scalar change inside an array item', () => {
  const oldValue = { emails: [{ type: 'work', value: 'a@b.com' }] };
  const newValue = { emails: [{ type: 'work', value: 'new@b.com' }] };
  const ops = diffCard(oldValue, newValue);
  assert.deepEqual(ops, [{ type: 'set', path: ['emails', 0, 'value'], value: 'new@b.com' }]);
});

test('detects an appended array item', () => {
  const oldValue = { emails: [{ type: 'work', value: 'a@b.com' }] };
  const newValue = {
    emails: [
      { type: 'work', value: 'a@b.com' },
      { type: 'home', value: 'c@d.com' },
    ],
  };
  const ops = diffCard(oldValue, newValue);
  assert.deepEqual(ops, [
    { type: 'insert', path: ['emails'], value: { type: 'home', value: 'c@d.com' } },
  ]);
});

test('detects a removed array item by position', () => {
  const oldValue = {
    emails: [
      { type: 'work', value: 'a@b.com' },
      { type: 'home', value: 'c@d.com' },
    ],
  };
  const newValue = { emails: [{ type: 'home', value: 'c@d.com' }] };
  const ops = diffCard(oldValue, newValue);
  assert.deepEqual(ops, [{ type: 'remove', path: ['emails'], index: 0 }]);
});
