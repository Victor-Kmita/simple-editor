# FlyHub Simple Editor

Версія: 5 (2026-08-27)

Simple Editor for MD, JSON, YAML, CSV, TXT files directly on Google Drive
without conversion into a document. Could be used well when you need to sync
your Workspace and Google Drive content. Let's call it business-as-a-code.

Google Workspace Drive UI integration for viewing and editing plain-text
files without conversion to Google Docs. Open source frontend (CodeMirror 6,
markdown-it), Node/Express backend. Hosted entirely on Google Cloud (Cloud
Run) rather than third-party infrastructure, so data and hosting stay inside
one provider's perimeter instead of adding another company with access to it.

## How it works

- A `.md` file stays in Drive as-is (`mimeType: text/markdown` or `text/plain`).
- Drive's "Open with" menu launches this app for that file (Drive UI
  integration, see [docs](https://developers.google.com/workspace/drive/api/guides/about-apps)).
- The app reads/writes the file's raw content via the Drive API
  (`files.get?alt=media` / `files.update` with a `media` body). Drive API v3
  never auto-converts format on `files.update`, conversion only happens
  through the Drive UI's own "Open with Google Docs" action, so round-tripping
  through this app never turns the file into a Google Doc.
- OAuth scope is `drive.file`: per-file access granted only for files the user
  explicitly opens through this app, not blanket Drive access.

## What's built

- `server/` — Express app: OAuth login/callback, `/open` and `/new` (Drive UI
  entry points), `/api/file/:id` (GET/PUT raw content), revisions and
  permissions endpoints (version history, sharing), `/api/contacts/search`
  (People API autocomplete for the share dialog).
- `public/` — CodeMirror 6 editor with a live-preview markdown mode
  (`public/src/livemd.js`), 4-way view mode (Plain/Markdown/Split/View),
  format-styles menu, table insertion, word wrap, per-file-type language
  highlighting (json/yaml via `@codemirror/language-data`), bundled locally
  with esbuild (no CDN at runtime).
- Supported file types: `.md`/`.markdown` (full markdown experience), plus
  `.txt`/`.csv`/`.json`/`.yaml`/`.yml` (plain editor, no preview pane, format
  validated by mimeType with an extension fallback since Drive doesn't always
  set a correct mimeType for these).
- `server/tokenStore.js` — OAuth tokens in Firestore (`oauth_tokens`
  collection), not a local file: Cloud Run containers are stateless and can
  run multiple instances, so a local JSON file would not survive a restart or
  be shared across instances.
- `Dockerfile` — used by Cloud Run's `--source` deploy (Cloud Build builds it
  automatically, no manual image push needed).

Not built yet: multi-file batch open, real-time collaborative editing,
offline/conflict handling on concurrent edits, WYSIWYG editing (current
"Markdown" mode dims syntax markers but keeps them visible; true WYSIWYG
would need `Decoration.replace()` with cursor-aware hide/reveal), mobile
browser support, renaming a file from the toolbar, recovering `.md`-named
files that were accidentally converted to native Google Docs.

## Where things live (Google Cloud)

Project `md-editor-506510`, org `flyhub.ltd`, region `europe-west1`. Console
links need `&authuser=2` for this account.

- **Cloud Run** service `md-drive-editor`: `https://md-drive-editor-930225923455.europe-west1.run.app`,
  mapped to `https://md.flyhub.ltd` via a Cloud Run domain mapping (CNAME
  `md` → `ghs.googlehosted.com.` at the DNS host, CityHost.ua). Runs under a
  dedicated service account `md-drive-editor-run@md-editor-506510.iam.gserviceaccount.com`
  with only `roles/datastore.user` and Secret Manager accessor on the two
  secrets below, not the broad default compute service account.
- **Firestore** (Native mode, `europe-west1`): OAuth token storage.
- **Secret Manager**: `google-client-secret`, `session-secret`. Referenced by
  the Cloud Run service via `--set-secrets`, never stored as plain env vars.
- **OAuth consent screen**: Internal, scope `.../auth/drive.file`.
- **OAuth client** `FlyHub-MD-editor` (Web application). Authorised redirect
  URI: `https://md.flyhub.ltd/auth/callback`. Client ID/secret also in
  `data/oauth-client.json` locally (gitignored).
- **Marketplace SDK → App configuration**: saved as draft, **App visibility
  is Private + Unlisted, locked in permanently** (Google does not allow
  changing this after the first save). Drive UI integration: Open URL
  `https://md.flyhub.ltd/open`, MIME types `text/markdown`/`text/plain`,
  extensions `md`/`txt`. Application icon is a flat placeholder PNG
  (`data/assets/icon-*.png`), replace with real branding whenever convenient.
  Marketplace *Store listing* (category, card banner, screenshots) was
  skipped on purpose, that's only needed for browsing/installing from the
  Marketplace catalog UI; a Private+Unlisted app installs via direct URL
  without it.

### Org policy override (read before touching IAM here)

`flyhub.ltd`'s default Google Workspace org policy
(`constraints/iam.allowedPolicyMemberDomains`, Domain Restricted Sharing)
blocks granting `allUsers`/`allAuthenticatedUsers` IAM access anywhere in the
organisation. Cloud Run's `run.invoker` needs `allUsers` for the Drive "Open
with" flow and OAuth callback to work (real users hit these URLs straight
from their browser, with no Cloud Run IAM identity token). This override is
scoped to **this project only**:

```
gcloud org-policies set-policy <policy-yaml with allowAll:true> --project=md-editor-506510
```

The rest of the organisation keeps the default protection. Inside this
project, though, the guardrail is gone: if another resource gets added here
later, nothing stops it from being made public by accident the same way.
Keep this project scoped to just this app.

## Running locally

```bash
cp .env.example .env   # fill in GOOGLE_CLIENT_ID/SECRET, SESSION_SECRET
npm install
npm run build
npm start
```

Firestore access locally needs Application Default Credentials:
`gcloud auth application-default login`.

## Deploying / redeploying

```bash
gcloud run deploy md-drive-editor \
  --project=md-editor-506510 \
  --region=europe-west1 \
  --source=. \
  --service-account=md-drive-editor-run@md-editor-506510.iam.gserviceaccount.com \
  --set-env-vars="GOOGLE_CLIENT_ID=930225923455-bvn0bk8pbhdtn8dljqcan3tkq129g5ad.apps.googleusercontent.com,GOOGLE_REDIRECT_URI=https://md.flyhub.ltd/auth/callback,APP_BASE_URL=https://md.flyhub.ltd" \
  --set-secrets="GOOGLE_CLIENT_SECRET=google-client-secret:latest,SESSION_SECRET=session-secret:latest" \
  --allow-unauthenticated
```

Cloud Build needs the default compute service account
(`930225923455-compute@developer.gserviceaccount.com`) to have
`roles/storage.objectViewer`, `roles/logging.logWriter` and
`roles/artifactregistry.writer` on the project, newly created GCP projects
don't grant these by default any more. Already set up here; only relevant if
recreating the project from scratch.

## Deployment docs

Full walkthrough of standing this up on Google Cloud, plus the auth-loop and
Shared Drive bugs found after the first deploy and how they were diagnosed:
[github.com/Victor-Kmita/simple-editor/wiki](https://github.com/Victor-Kmita/simple-editor/wiki).

## What's left

First real end-to-end test once DNS/TLS for `md.flyhub.ltd` finish
propagating: open a `.md` file in Drive with "Open with → MD-editor",
confirm the consent screen, confirm save round-trips without changing the
file's mimeType.
