// public/src/schemas/contact.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contactSchema } from './contact.js';

test('contact schema requires name and hides kind', () => {
  assert.deepEqual(contactSchema.required, ['name']);
  assert.equal(contactSchema.properties.kind.const, 'contact');
  assert.equal(contactSchema.properties.kind.options.hidden, true);
});

test('contact schema declares the agreed field list', () => {
  const fields = Object.keys(contactSchema.properties).sort();
  assert.deepEqual(fields, [
    'address', 'birthday', 'emails', 'kind', 'lastContactDate', 'name',
    'nextFollowUp', 'notes', 'org', 'phones', 'photo', 'socialProfiles',
    'title', 'urls',
  ]);
});
