# YAML Contact Card Editor: Design

Версія: 1 (2026-08-28)

## Purpose

FlyHub Simple Editor currently edits `.md`/`.txt`/`.csv`/`.json`/`.yaml` files as
plain text with syntax highlighting. The owner wants to store contact cards as
individual YAML files on Drive and edit them as a form instead of raw text,
without breaking the YAML's format (comments, key order) on save.

Claude (via this session and future Claude Code sessions with Drive access)
and Gemini for Workspace are expected to be the source of most reads/writes to
these files, not the human via the form. The form exists mainly for human
review and occasional manual edits; the YAML itself must stay plain and
readable enough for an LLM to edit directly as text when it isn't going
through the form.

This is subsystem 1 of a two-part initiative. Subsystem 2, a contacts browser
app (search/filter/dashboard, possibly Gemini Q&A) over a folder of these
files, is a separate project deferred until this format has been used in
practice and its real shape is confirmed.

## Scope

In scope:
- A schema registry mechanism: a `kind:` field inside the YAML file selects
  which JSON Schema/form to apply.
- One schema to start: `contact`.
- A form UI inside FlyHub Simple Editor for files recognized as schema cards.
- Round-trip editing (form → YAML) that preserves comments and untouched
  fields.
- A "New Contact" creation path from inside an already-open contact card.

Out of scope (explicitly deferred, not to be built now):
- The contacts browser app (subsystem 2).
- Any schema type beyond `contact`.
- Adding a picker to the generic Drive "New" → empty `.yaml` flow. Manual
  creation is expected to be rare; when it happens, it goes through the
  in-app "New Contact" button (only available while viewing an existing
  card) or, later, through the contacts browser.
- Any change to Google Cloud Console / Marketplace SDK configuration. This
  design deliberately reuses the existing `.yaml`/`.yml` registration so no
  new extension, no new Console trip, no redeploy-and-wait cycle is needed to
  add future schema types.
- .vcf import/export interop (vcards-js / ical.js) — noted as a possible
  future addition, not part of this design.

## File format and schema registry

A contact card is a normal `.yaml` file. Its first field, `kind: contact`,
selects the schema. The schema registry is a plain JS map of
`kind -> JSON Schema`, bundled with the frontend build (a static asset via the
existing esbuild pipeline) — not a Drive document, not served by the backend.

Example contact file:

```yaml
kind: contact
name: John Smith
org: Acme Inc
title: CTO
emails:
  - type: work
    value: john@acme.com
phones:
  - type: mobile
    value: "+1 555 1234"
address: ""
birthday: ""
notes: ""
urls: []
socialProfiles:
  - type: linkedin
    value: ""
photo: ""
lastContactDate: ""
nextFollowUp: ""
```

Field list for `contact` (based on khard/jCard field naming for future .vcf
compatibility):
- `name` (string, **required**)
- `org` (string, optional)
- `title` (string, optional)
- `emails` (array of `{type, value}`, optional)
- `phones` (array of `{type, value}`, optional)
- `address` (string, optional)
- `birthday` (string, optional)
- `notes` (string, optional)
- `urls` (array of strings, optional)
- `socialProfiles` (array of `{type, value}`, optional)
- `photo` (string — a URL/reference to an image, not an embedded file, optional)
- `lastContactDate` (string, optional)
- `nextFollowUp` (string, optional)

A file with a `kind:` value the app doesn't recognize (a future schema type
not yet supported by the running version) opens as plain YAML text, no form,
no error.

## Frontend integration

- `fileKind` (existing mechanism in `public/src/main.js`, currently
  `'markdown' | 'other'`) gains a third value, `'schema-card'`. Detection
  happens after content load, not from extension/mimeType: the loaded YAML is
  parsed and its `kind:` checked against the schema registry.
- For `fileKind === 'schema-card'`, the toolbar hides all markdown-specific
  controls (format menu, table insert, the Plain/Markdown/Split/View mode
  switcher) and keeps Save/Share/History/rename/font-toggle. The editor pane
  is replaced by the form, filling the available space. A toggle button
  ("Show raw YAML") swaps the form out for the underlying CodeMirror text
  view (not a split, one or the other fills the pane); toggling back returns
  to the form.
- The form is rendered by `@json-editor/json-editor` (vanilla JS, no React
  runtime, MIT-compatible) driven directly by the contact JSON Schema — no
  hand-built markup per field.
- Round-trip: on load, `yaml` (eemeli, MIT) parses the file into a `Document`
  object kept in memory for the session. Each form field change calls
  `doc.setIn(path, value)` — never a full re-serialization of the whole
  object — so untouched nodes and their attached comments survive.
  `doc.toString()` produces the text handed to the existing autosave
  mechanism.
- A "New Contact" button in the toolbar (parallel to the existing "Open
  folder" button), visible only while viewing an existing schema card: calls
  the existing `/new` route with the same `parentFolderId`, pre-filled with
  the `kind: contact` template above. This is the only manual-creation path;
  the generic Drive "New" menu and `/new` route for a brand-new empty file
  are untouched.

New dependencies: `yaml` (~50KB), `@json-editor/json-editor` (~200KB), both
bundled locally via the existing esbuild config, no CDN.

## Backend

No changes. `GET /api/file/:id` and `PUT /api/file/:id` stay generic text
I/O — they don't know about `kind` or schemas. All parsing, form rendering,
and round-trip logic live entirely in the frontend bundle. JSON Schema files
are static assets in `public/`, not served through a new API route.

## Testing

- Round-trip: 5-10 real-world-shaped `.yaml` contact files with comments and
  edge-case values, edit several fields through the form, confirm comments
  and untouched fields are unchanged in the saved output.
- Unknown/missing `kind:` opens as plain YAML text, no form, no crash.
- Playwright screenshot of the form (fields, "Show raw YAML" toggle, "New
  Contact" button), following the same verification pattern used for prior
  UI work in this session.
- Local boot test plus a check that existing non-YAML types (md/txt/csv/json)
  and plain (non-`kind`) `.yaml` files are unaffected.

## Open questions carried into implementation

None blocking. The schema registry is intentionally a one-entry map for now;
adding a second `kind` later is expected to require only a new JSON Schema
file, no architectural change.
