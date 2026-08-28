# YAML Contact Card Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let FlyHub Simple Editor open a `.yaml` file tagged `kind: contact` as a form (via `@json-editor/json-editor`) instead of raw text, editing values through a `yaml` `Document` so comments and untouched fields survive the round trip.

**Architecture:** All new logic is frontend-only (bundled by the existing esbuild pipeline) except one small, additive change to the `/new` backend route. Detection is a two-step gate: file must already be classified `'other'` (non-markdown) by the existing extension check, then its parsed YAML must carry a `kind` matching a static schema registry — only then does `fileKind` become `'schema-card'`. The card form never mutates its own object tree directly; every change is diffed against the previous snapshot and replayed onto the `yaml.Document` via `setIn`/`addIn`/`deleteIn`, then the document's serialized text replaces the (hidden) CodeMirror content through the existing `view.dispatch` path, so autosave/save/history keep working unmodified.

**Tech Stack:** `yaml` 2.9.0 (eemeli, MIT), `@json-editor/json-editor` 2.17.2 (MIT), both already installed and bundled via the existing esbuild config — no CDN, no new backend dependency. No frontend test framework exists in this project; new pure-logic modules are tested with Node's built-in `node:test` + `node:assert/strict` (zero new dependencies), run directly with `node`, no bundler needed for tests.

**Spec:** `docs/superpowers/specs/2026-08-28-yaml-contact-card-editor-design.md`

## Global Constraints

- Frontend is vanilla JS, ES modules, bundled by `esbuild.config.js` into `public/dist/bundle.js` (iife, target es2020) — every new frontend file must be importable from `public/src/main.js` via a relative ES import, no CommonJS `require`.
- No CDN scripts anywhere; both new dependencies are already in `package.json`/`node_modules` (`yaml@2.9.0`, `@json-editor/json-editor@2.17.2`, verified compatible with the esbuild bundle by hand before this plan was written).
- No new test framework. Pure-logic modules (`cardDiff.js`, `cardDocument.js`) get `node:test` files run with plain `node --test`; DOM/JSONEditor integration is verified manually (local boot test + curl + Playwright screenshot), matching how every prior feature in this codebase was verified — there is no browser test runner here and this plan does not introduce one.
- Backend (`server/index.js`, `server/drive.js`) stays generic text I/O for `GET/PUT /api/file/:id`. The only backend change is additive optional query params on `GET /new`.
- Detection must gate on file extension/mimetype **before** parsing for `kind:` — a `.json` file is also valid YAML, so without the gate a JSON config containing a `kind` key would be wrongly treated as a card.
- The `kind` field is never shown as an editable form field (hidden via JSON Schema `options: { hidden: true }`).
- Validation (e.g. empty required `name`) highlights the field but never blocks autosave.
- Comments outside a changed node survive `setIn`; comments **inside** an array element that was itself added or removed are not guaranteed to survive — this is an accepted, documented limitation, not a bug to fix in this plan.
- No comments in code unless they explain a non-obvious WHY (project convention).

---

## File Structure

New files:
- `public/src/schemas/contact.js` — the `contact` JSON Schema (static data).
- `public/src/schemas/index.js` — `SCHEMA_REGISTRY`, a `kind -> schema` map.
- `public/src/cardDiff.js` — pure function: diff two plain JS values, produce a list of ops.
- `public/src/cardDiff.test.mjs` — `node:test` coverage for the diff logic.
- `public/src/cardDocument.js` — `parseCardFile()` (gate + parse + kind lookup) and `applyDiffOps()` (replay ops onto a `yaml.Document`).
- `public/src/cardDocument.test.mjs` — `node:test` coverage, including the comment-preservation guarantee.
- `public/src/cardForm.js` — mounts a `JSONEditor` instance, wires its `change` event through `cardDiff`/`cardDocument`, calls back with the updated `yaml.Document`.

Modified files:
- `public/src/main.js` — detection upgrade (`'other'` → `'schema-card'`), form mount/unmount, raw-YAML toggle, "New Contact" button, history-restore integration.
- `public/editor.html` — `#card-pane` container, "Show raw YAML" and "New Contact" toolbar buttons (hidden by default).
- `public/style.css` — styling for the card form using `@json-editor/json-editor`'s actual default-theme class names (verified by hand, not guessed).
- `server/index.js` — `GET /new` gains optional `name`/`content`/`mimeType` query params.
- `package.json` — `yaml` and `@json-editor/json-editor` dependencies (already installed), plus a `"test": "node --test public/src/*.test.mjs"` script.

---

### Task 1: Contact JSON Schema and registry

**Files:**
- Create: `public/src/schemas/contact.js`
- Create: `public/src/schemas/index.js`
- Test: `public/src/schemas/contact.test.mjs`

**Interfaces:**
- Produces: `contactSchema` (named export from `contact.js`), `SCHEMA_REGISTRY` (named export from `index.js`, shape `{ [kind: string]: JSONSchema }`).

- [ ] **Step 1: Write the failing test**

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test public/src/schemas/contact.test.mjs`
Expected: FAIL — `Cannot find module './contact.js'`

- [ ] **Step 3: Write the schema**

```js
// public/src/schemas/contact.js
export const contactSchema = {
  type: 'object',
  title: 'Contact',
  properties: {
    kind: { type: 'string', const: 'contact', options: { hidden: true } },
    name: { type: 'string', title: 'Name' },
    org: { type: 'string', title: 'Organization' },
    title: { type: 'string', title: 'Job title' },
    emails: {
      type: 'array',
      title: 'Emails',
      items: {
        type: 'object',
        title: 'Email',
        properties: {
          type: { type: 'string', title: 'Type', enum: ['work', 'personal', 'other'] },
          value: { type: 'string', title: 'Email', format: 'email' },
        },
      },
    },
    phones: {
      type: 'array',
      title: 'Phones',
      items: {
        type: 'object',
        title: 'Phone',
        properties: {
          type: { type: 'string', title: 'Type', enum: ['mobile', 'work', 'home', 'other'] },
          value: { type: 'string', title: 'Number' },
        },
      },
    },
    address: { type: 'string', title: 'Address', format: 'textarea' },
    birthday: { type: 'string', title: 'Birthday' },
    notes: { type: 'string', title: 'Notes', format: 'textarea' },
    urls: {
      type: 'array',
      title: 'URLs',
      items: { type: 'string', format: 'url' },
    },
    socialProfiles: {
      type: 'array',
      title: 'Social profiles',
      items: {
        type: 'object',
        title: 'Profile',
        properties: {
          type: { type: 'string', title: 'Network', enum: ['linkedin', 'telegram', 'twitter', 'other'] },
          value: { type: 'string', title: 'Handle / URL' },
        },
      },
    },
    photo: { type: 'string', title: 'Photo URL' },
    lastContactDate: { type: 'string', title: 'Last contact' },
    nextFollowUp: { type: 'string', title: 'Next follow-up' },
  },
  required: ['name'],
};
```

```js
// public/src/schemas/index.js
import { contactSchema } from './contact.js';

export const SCHEMA_REGISTRY = {
  contact: contactSchema,
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test public/src/schemas/contact.test.mjs`
Expected: PASS (2 tests)

- [ ] **Step 5: Add the npm test script and commit**

Edit `package.json` `"scripts"` to add:
```json
"test": "node --test"
```
Verified by hand: `node --test` with no path argument, run from the project root, recursively auto-discovers every `*.test.mjs` file (including nested ones like `public/src/schemas/contact.test.mjs`) and skips `node_modules` by default — passing an explicit glob like `public/src/**/*.test.mjs` does NOT work here, since without bash's `globstar` option `**` only matches one path segment, silently missing top-level files in `public/src/`.

```bash
git add public/src/schemas package.json
git commit -m "Add contact JSON Schema and schema registry"
```

---

### Task 2: `cardDiff` — pure diff of two plain values

**Files:**
- Create: `public/src/cardDiff.js`
- Test: `public/src/cardDiff.test.mjs`

**Interfaces:**
- Consumes: nothing (pure, no imports beyond the language).
- Produces: `diffCard(oldValue, newValue) -> Op[]`, where `Op` is one of
  `{ type: 'set', path: (string|number)[], value }`,
  `{ type: 'insert', path: (string|number)[], value }` (append to the array at `path`),
  `{ type: 'remove', path: (string|number)[], index: number }` (remove that index from the array at `path`).
  Later tasks (`cardDocument.js`) consume this exact shape.

- [ ] **Step 1: Write the failing tests**

```js
// public/src/cardDiff.test.mjs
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test public/src/cardDiff.test.mjs`
Expected: FAIL — `Cannot find module './cardDiff.js'`

- [ ] **Step 3: Implement `cardDiff.js`**

```js
// public/src/cardDiff.js
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function diffValue(oldValue, newValue, path, ops) {
  if (Array.isArray(newValue)) {
    diffArray(Array.isArray(oldValue) ? oldValue : [], newValue, path, ops);
    return;
  }
  if (isPlainObject(newValue)) {
    const oldObj = isPlainObject(oldValue) ? oldValue : {};
    for (const key of Object.keys(newValue)) {
      diffValue(oldObj[key], newValue[key], [...path, key], ops);
    }
    return;
  }
  if (oldValue !== newValue) {
    ops.push({ type: 'set', path, value: newValue });
  }
}

function diffArray(oldArr, newArr, path, ops) {
  if (newArr.length === oldArr.length) {
    newArr.forEach((item, i) => diffValue(oldArr[i], item, [...path, i], ops));
    return;
  }
  if (newArr.length > oldArr.length) {
    oldArr.forEach((item, i) => diffValue(item, newArr[i], [...path, i], ops));
    for (let i = oldArr.length; i < newArr.length; i++) {
      ops.push({ type: 'insert', path, value: newArr[i] });
    }
    return;
  }
  // newArr is shorter: match remaining new items against old ones in
  // order; unmatched old items are the ones that were removed.
  let ni = 0;
  const removedIndices = [];
  for (let oi = 0; oi < oldArr.length; oi++) {
    if (ni < newArr.length && JSON.stringify(oldArr[oi]) === JSON.stringify(newArr[ni])) {
      ni++;
    } else {
      removedIndices.push(oi);
    }
  }
  // Emit removals highest-index-first so earlier indices in this same
  // batch stay valid as they're applied.
  for (const oi of removedIndices.slice().reverse()) {
    ops.push({ type: 'remove', path, index: oi });
  }
}

export function diffCard(oldValue, newValue) {
  const ops = [];
  diffValue(oldValue, newValue, [], ops);
  return ops;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test public/src/cardDiff.test.mjs`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add public/src/cardDiff.js public/src/cardDiff.test.mjs
git commit -m "Add cardDiff: pure diff of two contact-card values"
```

---

### Task 3: `cardDocument` — file gating, parsing, and round-trip writes

**Files:**
- Create: `public/src/cardDocument.js`
- Test: `public/src/cardDocument.test.mjs`

**Interfaces:**
- Consumes: `SCHEMA_REGISTRY` from `./schemas/index.js` (Task 1), `Op[]` shape from `./cardDiff.js` (Task 2), `parseDocument` from the `yaml` package.
- Produces: `parseCardFile(name, mimeType, text) -> { kind, schema, doc } | null` and `applyDiffOps(doc, ops) -> void` (mutates `doc` in place). `main.js` (Task 5) consumes both.

- [ ] **Step 1: Write the failing tests**

```js
// public/src/cardDocument.test.mjs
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test public/src/cardDocument.test.mjs`
Expected: FAIL — `Cannot find module './cardDocument.js'`

- [ ] **Step 3: Implement `cardDocument.js`**

```js
// public/src/cardDocument.js
import { parseDocument } from 'yaml';
import { SCHEMA_REGISTRY } from './schemas/index.js';

const CARD_EXTENSIONS = ['.yaml', '.yml'];
const CARD_MIME_TYPES = new Set([
  'text/yaml', 'text/x-yaml', 'application/x-yaml', 'application/yaml',
]);

function hasCardExtension(name) {
  const lower = String(name || '').toLowerCase();
  return CARD_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function parseCardFile(name, mimeType, text) {
  if (!hasCardExtension(name) && !CARD_MIME_TYPES.has(mimeType)) return null;

  let doc;
  try {
    doc = parseDocument(text);
  } catch {
    return null;
  }
  if (doc.errors && doc.errors.length) return null;

  const kind = doc.getIn(['kind']);
  const schema = SCHEMA_REGISTRY[kind];
  if (!schema) return null;

  return { kind, schema, doc };
}

export function applyDiffOps(doc, ops) {
  for (const op of ops) {
    if (op.type === 'set') {
      doc.setIn(op.path, op.value);
    } else if (op.type === 'insert') {
      doc.addIn(op.path, op.value);
    } else if (op.type === 'remove') {
      doc.deleteIn([...op.path, op.index]);
    }
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test public/src/cardDocument.test.mjs`
Expected: PASS (6 tests)

- [ ] **Step 5: Run the full test suite and commit**

Run: `npm test`
Expected: PASS (all tests across Tasks 1-3)

```bash
git add public/src/cardDocument.js public/src/cardDocument.test.mjs
git commit -m "Add cardDocument: gated parsing and comment-preserving writes"
```

---

### Task 4: `cardForm` — mount JSONEditor and wire changes

**Files:**
- Create: `public/src/cardForm.js`

**Interfaces:**
- Consumes: `diffCard` (Task 2), `applyDiffOps` (Task 3), `JSONEditor` from `@json-editor/json-editor`.
- Produces: `mountCardForm(container, schema, doc, onDocChanged) -> JSONEditor instance`. `onDocChanged` is called with the same `doc` object (already mutated) every time a real change is applied. `main.js` (Task 5) consumes this signature directly.

No automated test for this file: it only does DOM/library wiring with no independently meaningful pure logic (the logic it calls, `diffCard`/`applyDiffOps`, is already tested). Verified manually in Task 7's smoke test.

- [ ] **Step 1: Implement `cardForm.js`**

```js
// public/src/cardForm.js
import { JSONEditor } from '@json-editor/json-editor';
import { diffCard } from './cardDiff.js';
import { applyDiffOps } from './cardDocument.js';

export function mountCardForm(container, schema, doc, onDocChanged) {
  const editor = new JSONEditor(container, {
    schema,
    theme: 'html',
    disable_edit_json: true,
    disable_properties: true,
    disable_collapse: true,
    show_errors: 'change',
  });

  let lastValue = null;

  editor.on('ready', () => {
    editor.setValue(doc.toJS());
    lastValue = editor.getValue();
  });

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

  return editor;
}
```

- [ ] **Step 2: Verify the module loads without a syntax error**

Run: `node --check public/src/cardForm.js`
Expected: no output (success)

- [ ] **Step 3: Commit**

```bash
git add public/src/cardForm.js
git commit -m "Add cardForm: mount JSONEditor and replay changes onto the yaml Document"
```

---

### Task 5: Toolbar and pane markup in `editor.html`

**Files:**
- Modify: `public/editor.html`

**Interfaces:** none (markup only; ids referenced by Task 6).

- [ ] **Step 1: Add the `#card-pane` container inside `#panes`**

In `public/editor.html`, change:
```html
  <main id="panes">
    <div id="editor-pane"></div>
    <div id="divider"></div>
    <div id="preview-pane"></div>
  </main>
```
to:
```html
  <main id="panes">
    <div id="editor-pane"></div>
    <div id="divider"></div>
    <div id="preview-pane"></div>
    <div id="card-pane"></div>
  </main>
```

- [ ] **Step 2: Add the "New Contact" and "Show raw YAML" toolbar buttons**

Immediately after the existing `#folder-btn` button block (before `#share-btn`), add:
```html
    <button id="new-card-btn" class="icon-btn" title="New card in this folder" aria-label="New card in this folder" style="display: none;">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="9" cy="8" r="4"/>
        <path d="M2 21v-1a7 7 0 0 1 11-5.6"/>
        <line x1="18" y1="10" x2="18" y2="18"/>
        <line x1="14" y1="14" x2="22" y2="14"/>
      </svg>
    </button>
    <button id="raw-toggle-btn" class="icon-btn" title="Show raw YAML" aria-label="Show raw YAML" style="display: none;">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="8 6 3 12 8 18"/>
        <polyline points="16 6 21 12 16 18"/>
      </svg>
    </button>
```

- [ ] **Step 3: Verify the HTML is well-formed**

Run: `node --check` doesn't apply to HTML; instead start the local server (see Task 8 for the exact boot command) and `curl -s http://127.0.0.1:<port>/editor.html | grep -c "card-pane\|new-card-btn\|raw-toggle-btn"`.
Expected: `3`

- [ ] **Step 4: Commit**

```bash
git add public/editor.html
git commit -m "Add card-pane container and New Contact / raw-YAML toolbar buttons"
```

---

### Task 6: Styling for the card form

**Files:**
- Modify: `public/style.css`

The class names below were confirmed by hand by mounting a real `JSONEditor` instance with the `'html'` theme and inspecting its rendered DOM — they are not guessed.

- [ ] **Step 1: Add the `#card-pane` styles**

Append to `public/style.css`:

```css
#card-pane {
  display: none; overflow: auto; padding: 24px 32px;
  max-width: 640px; margin: 0 auto;
}
#card-pane .je-header.je-object__title { display: none; }
#card-pane .je-header {
  font-size: 0.9375rem; font-weight: 500; color: var(--text-1);
  margin: 20px 0 8px; padding-bottom: 4px; border-bottom: 1px solid var(--border-2);
}
#card-pane .je-indented-panel { padding-left: 0; }
#card-pane .row { margin-bottom: 14px; }
#card-pane .je-form-input-label {
  display: block; font-size: 0.8125rem; color: var(--text-2); margin-bottom: 4px;
}
#card-pane input[type="text"],
#card-pane textarea {
  width: 100%; box-sizing: border-box; font: inherit; color: var(--text-1);
  border: 1px solid var(--border-1); border-radius: 4px; padding: 8px 10px;
  background: var(--surface);
}
#card-pane input[type="text"]:focus,
#card-pane textarea:focus {
  outline: none; border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent);
}
#card-pane .errmsg { color: var(--error); font-size: 0.8125rem; margin-top: 4px; }
#card-pane button[class^="json-editor-btn-"] {
  font: inherit; font-size: 0.8125rem; color: var(--accent);
  background: transparent; border: 1px solid var(--border-1); border-radius: 4px;
  padding: 4px 10px; cursor: pointer; margin: 4px 4px 4px 0;
}
#card-pane button[class^="json-editor-btn-"]:hover { background: var(--hover-1); }
```

- [ ] **Step 2: Commit**

```bash
git add public/style.css
git commit -m "Style the contact card form to match the toolbar's Drive-like look"
```

---

### Task 7: Wire detection and form mounting into `main.js`

**Files:**
- Modify: `public/src/main.js`

**Interfaces:**
- Consumes: `parseCardFile` (Task 3), `mountCardForm` (Task 4).

- [ ] **Step 1: Import the new modules and grab the new DOM elements**

Near the top of `public/src/main.js`, after the existing `liveMarkdown` import, add:
```js
import { parseCardFile } from './cardDocument.js';
import { mountCardForm } from './cardForm.js';
```

After the line `const dividerEl = document.getElementById('divider');`, add:
```js
const cardPaneEl = document.getElementById('card-pane');
const newCardBtn = document.getElementById('new-card-btn');
const rawToggleBtn = document.getElementById('raw-toggle-btn');
```

After `let fileKind = 'markdown';`, add:
```js
let cardDoc = null;
let cardEditor = null;
let rawViewActive = false;
```

- [ ] **Step 2: Add the `schema-card` branch to `applyLayout()`**

Replace:
```js
function applyLayout() {
  if (fileKind !== 'markdown') {
    editorPaneEl.style.display = '';
    previewEl.style.display = 'none';
    dividerEl.style.display = 'none';
    editorPaneEl.style.flexBasis = '100%';
    return;
  }
```
with:
```js
function applyLayout() {
  if (fileKind === 'schema-card') {
    cardPaneEl.style.display = rawViewActive ? 'none' : '';
    editorPaneEl.style.display = rawViewActive ? '' : 'none';
    previewEl.style.display = 'none';
    dividerEl.style.display = 'none';
    editorPaneEl.style.flexBasis = '100%';
    return;
  }
  if (fileKind !== 'markdown') {
    editorPaneEl.style.display = '';
    previewEl.style.display = 'none';
    dividerEl.style.display = 'none';
    editorPaneEl.style.flexBasis = '100%';
    return;
  }
```

- [ ] **Step 3: Upgrade detection from `'other'` to `'schema-card'` in `loadFile()`**

Replace:
```js
  const isMarkdownFile =
    /\.(md|markdown)$/i.test(file.name || '') ||
    ['text/markdown', 'text/x-markdown'].includes(file.mimeType);
  fileKind = isMarkdownFile ? 'markdown' : 'other';
  if (fileKind === 'other') {
    for (const btn of [formatBtn, tableBtn, modeBtn]) {
      (btn.closest('.dropdown') || btn).style.display = 'none';
    }
    applyLayout();
  }
```
with:
```js
  const isMarkdownFile =
    /\.(md|markdown)$/i.test(file.name || '') ||
    ['text/markdown', 'text/x-markdown'].includes(file.mimeType);
  fileKind = isMarkdownFile ? 'markdown' : 'other';

  let parsedCard = null;
  if (fileKind === 'other') {
    parsedCard = parseCardFile(file.name, file.mimeType, file.content);
    if (parsedCard) fileKind = 'schema-card';
  }

  if (fileKind !== 'markdown') {
    for (const btn of [formatBtn, tableBtn, modeBtn]) {
      (btn.closest('.dropdown') || btn).style.display = 'none';
    }
  }
  if (fileKind === 'schema-card') {
    newCardBtn.style.display = '';
    rawToggleBtn.style.display = '';
  }
  if (fileKind !== 'markdown') applyLayout();
```

- [ ] **Step 4: Mount the form once the CodeMirror `view` exists**

At the very end of `loadFile()`, immediately before the final `setDirty(false);`, add:
```js
  if (fileKind === 'schema-card') {
    cardDoc = parsedCard.doc;
    cardEditor = mountCardForm(cardPaneEl, parsedCard.schema, cardDoc, (doc) => {
      const text = doc.toString();
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    });
  }
```

- [ ] **Step 5: Wire the raw-YAML toggle**

Near the end of the file, alongside the other `addEventListener` wiring (before `saveBtn.addEventListener('click', save);`), add:
```js
rawToggleBtn.addEventListener('click', () => {
  if (rawViewActive) {
    const text = view.state.doc.toString();
    const reparsed = parseCardFile(currentFileName, undefined, text);
    if (reparsed) {
      cardDoc = reparsed.doc;
      cardEditor.setValue(cardDoc.toJS());
    }
  }
  rawViewActive = !rawViewActive;
  rawToggleBtn.classList.toggle('active', rawViewActive);
  applyLayout();
});
```

- [ ] **Step 6: Verify with a local boot test**

Run (pick a free port — not 8799, see Global Constraints in the spec for why):
```bash
PORT=8940 node server/index.js
```
In another shell:
```bash
npm run build
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8940/dist/bundle.js
```
Expected: `200`, and no build errors from `npm run build`.

Stop the server afterward.

- [ ] **Step 7: Commit**

```bash
git add public/src/main.js
git commit -m "Wire schema-card detection, form mounting, and raw-YAML toggle into main.js"
```

---

### Task 8: History-restore integration

**Files:**
- Modify: `public/src/main.js`

**Interfaces:** none beyond what Task 7 already introduced.

- [ ] **Step 1: Re-detect and remount after a revision restore**

Replace:
```js
async function reloadFromDrive() {
  const res = await fetch(`/api/file/${encodeURIComponent(fileId)}`);
  if (!res.ok) return;
  const file = await res.json();
  originalContent = file.content;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: file.content } });
  if (fileKind === 'markdown') renderPreview(file.content);
  setDirty(false);
}
```
with:
```js
async function reloadFromDrive() {
  const res = await fetch(`/api/file/${encodeURIComponent(fileId)}`);
  if (!res.ok) return;
  const file = await res.json();
  originalContent = file.content;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: file.content } });
  if (fileKind === 'markdown') renderPreview(file.content);

  if (fileKind === 'schema-card') {
    const parsedCard = parseCardFile(file.name, file.mimeType, file.content);
    if (parsedCard) {
      cardDoc = parsedCard.doc;
      cardEditor.setValue(cardDoc.toJS());
    } else {
      // The restored revision predates the kind: field or lost its shape —
      // fall back to raw text so the user isn't shown a stale/empty form.
      fileKind = 'other';
      rawViewActive = true;
      applyLayout();
    }
  }

  setDirty(false);
}
```

- [ ] **Step 2: Verify with `node --check`**

Run: `node --check public/src/main.js`

This only catches syntax errors — `main.js` is a browser module using `import`, so this is a syntax sanity check, not a full type/logic check.

Expected: no output (success)

- [ ] **Step 3: Commit**

```bash
git add public/src/main.js
git commit -m "Re-detect card kind and remount the form after a history restore"
```

---

### Task 9: Extend `/new` for pre-filled creation

**Files:**
- Modify: `server/index.js`

**Interfaces:** none new — `createFile` (already in `server/drive.js`) is called with the same signature as before, just with caller-supplied values instead of hardcoded ones.

- [ ] **Step 1: Extend the route**

Replace:
```js
app.get('/new', requireAuth, async (req, res) => {
  let folderId;
  try {
    const state = JSON.parse(req.query.state);
    folderId = state.folderId;
  } catch {
    folderId = undefined;
  }

  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const newFile = await createFile(oauth2Client, {
      name: 'Untitled.md',
      parentId: folderId,
      mimeType: 'text/markdown',
      content: '',
    });
    res.redirect(`/editor.html?fileId=${encodeURIComponent(newFile.id)}`);
  } catch (err) {
    console.error('failed to create file', err);
    res.status(400).send(err.message);
  }
});
```
with:
```js
app.get('/new', requireAuth, async (req, res) => {
  let folderId;
  try {
    const state = JSON.parse(req.query.state);
    folderId = state.folderId;
  } catch {
    folderId = undefined;
  }
  folderId = folderId || (typeof req.query.folderId === 'string' ? req.query.folderId : undefined);

  const name = typeof req.query.name === 'string' ? req.query.name : 'Untitled.md';
  const mimeType = typeof req.query.mimeType === 'string' ? req.query.mimeType : 'text/markdown';
  const content = typeof req.query.content === 'string' ? req.query.content : '';

  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const newFile = await createFile(oauth2Client, {
      name,
      parentId: folderId,
      mimeType,
      content,
    });
    res.redirect(`/editor.html?fileId=${encodeURIComponent(newFile.id)}`);
  } catch (err) {
    console.error('failed to create file', err);
    res.status(400).send(err.message);
  }
});
```

- [ ] **Step 2: Verify with `node --check` and a local route check**

Run: `node --check server/index.js`
Expected: no output

Run (free port):
```bash
PORT=8941 node server/index.js
```
```bash
curl -s -o /dev/null -w "%{http_code}\n" "http://127.0.0.1:8941/new?folderId=x&name=Test.yaml&mimeType=text/yaml&content=kind:%20contact"
```
Expected: `302` (redirect to `/auth/login`, since the request is unauthenticated — this confirms the route parses the new params without crashing before hitting the auth gate).

Stop the server afterward.

- [ ] **Step 3: Commit**

```bash
git add server/index.js
git commit -m "Let /new accept optional name/content/mimeType for pre-filled creation"
```

---

### Task 10: "New Contact" button

**Files:**
- Modify: `public/src/main.js`

**Interfaces:** consumes the `/new` route extended in Task 9.

- [ ] **Step 1: Add the template constant and click handler**

Near the top of `public/src/main.js`, after the `AUTOSAVE_DELAY` constant, add:
```js
const NEW_CONTACT_TEMPLATE = [
  'kind: contact', 'name: ""', 'org: ""', 'title: ""', 'emails: []',
  'phones: []', 'address: ""', 'birthday: ""', 'notes: ""', 'urls: []',
  'socialProfiles: []', 'photo: ""', 'lastContactDate: ""', 'nextFollowUp: ""',
].join('\n') + '\n';
```

Alongside the other button wiring near the end of the file, add:
```js
newCardBtn.addEventListener('click', () => {
  if (!parentFolderId) return;
  const url = `/new?folderId=${encodeURIComponent(parentFolderId)}` +
    `&name=${encodeURIComponent('New Contact.yaml')}` +
    `&mimeType=${encodeURIComponent('text/yaml')}` +
    `&content=${encodeURIComponent(NEW_CONTACT_TEMPLATE)}`;
  window.open(url, '_blank');
});
```

- [ ] **Step 2: Verify with `node --check`**

Run: `node --check public/src/main.js`
Expected: no output

- [ ] **Step 3: Commit**

```bash
git add public/src/main.js
git commit -m "Add New Contact toolbar button"
```

---

### Task 11: End-to-end manual verification

**Files:** none (verification only).

- [ ] **Step 1: Run the full automated test suite**

Run: `npm test`
Expected: PASS, all tests from Tasks 1-3.

- [ ] **Step 2: Build and boot**

```bash
npm run build
```
Expected: `esbuild build complete`, no errors.

```bash
PORT=8942 node server/index.js
```

- [ ] **Step 3: Check the routes that don't require a real Drive session**

```bash
curl -s -o /dev/null -w "editor.html: %{http_code}\n" http://127.0.0.1:8942/editor.html
curl -s -o /dev/null -w "dist/bundle.js: %{http_code}\n" http://127.0.0.1:8942/dist/bundle.js
curl -s -o /dev/null -w "api/file redirect: %{http_code}\n" http://127.0.0.1:8942/api/file/xyz
curl -s http://127.0.0.1:8942/editor.html | grep -c "card-pane\|new-card-btn\|raw-toggle-btn"
```
Expected: `200`, `200`, `302`, `3`. This confirms the build is served and the new markup is present; it cannot exercise the form itself, since that needs a real Drive OAuth session and a real file — that part is Task 12.

- [ ] **Step 4: Stop the local server**

```bash
pkill -f "PORT=8942 node server/index.js"
```

---

### Task 12: Deploy and verify against a real Drive file

**Files:** none (deployment only).

- [ ] **Step 1: Push to GitHub**

```bash
git push origin worktree-md-editor-session-fix:main
```

- [ ] **Step 2: Deploy to Cloud Run**

```bash
gcloud run deploy md-drive-editor \
  --project=md-editor-506510 --region=europe-west1 --source=. \
  --service-account=md-drive-editor-run@md-editor-506510.iam.gserviceaccount.com \
  --set-env-vars="GOOGLE_CLIENT_ID=930225923455-bvn0bk8pbhdtn8dljqcan3tkq129g5ad.apps.googleusercontent.com,GOOGLE_REDIRECT_URI=https://md.flyhub.ltd/auth/callback,APP_BASE_URL=https://md.flyhub.ltd" \
  --set-secrets="GOOGLE_CLIENT_SECRET=google-client-secret:latest,SESSION_SECRET=session-secret:latest" \
  --allow-unauthenticated --quiet
```

- [ ] **Step 3: Create a real test contact file in Drive and open it**

In Google Drive, create a `.yaml` file (any name) with this content:
```yaml
kind: contact
name: Test Person
# work email, not personal
emails:
  - type: work
    value: test@example.com
```
Open it with FlyHub Simple Editor ("Open with"). Confirm:
- The form appears (not raw text) with "Test Person" in the Name field.
- Editing the Name field and waiting ~2s (autosave) reflects "Saved" in the status bar.
- Clicking "Show raw YAML" shows the underlying text with the `# work email, not personal` comment still present.
- Reopening the file (fresh load) shows the edited name.
- The "New Contact" button (visible only on this card) creates a new, empty contact card in the same Drive folder.

- [ ] **Step 4: Report results**

If any check in Step 3 fails, do not mark this task done — capture the exact failure (screenshot + console/network logs) and treat it as a bug against the specific task above whose code is responsible, rather than patching ad hoc.
