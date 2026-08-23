# md-drive-editor

Версія: 1 (2026-08-23)

Self-hosted Google Workspace Drive UI integration for viewing and editing `.md`
files without conversion to Google Docs. Open source frontend (CodeMirror 6,
markdown-it), Node/Express backend, no third-party cloud dependency besides
Google Workspace itself.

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

- `server/` — Express app: OAuth login/callback, `/open` (Drive UI entry
  point), `/api/file/:id` (GET/PUT raw content).
- `public/` — CodeMirror 6 markdown editor + live preview, bundled locally
  with esbuild (no CDN at runtime).
- `data/tokens.json` — simple file-based store for OAuth tokens per user.
  Fine for small/internal deployments; swap for a real DB if you need
  multi-instance or high concurrency.
- `Dockerfile` / `docker-compose.yml` — packaging for self-hosting.

Not built (out of scope of the original ask, flag if you want them):
creating new files from the app, multi-file batch open, real-time
collaborative editing, offline/conflict handling on concurrent edits.

## What still needs your hands (Google Cloud Console, browser-only)

These steps can't be automated from here, Google requires interactive
consent in a browser tied to your account:

1. **Google Cloud project**: create one (or reuse an existing internal one)
   at https://console.cloud.google.com/.
2. **Enable the Google Drive API** for that project (APIs & Services →
   Library → Google Drive API → Enable).
3. **OAuth consent screen**: configure as **Internal** (restricts install to
   your Workspace domain, no Google review/verification needed). Add scope
   `.../auth/drive.file`.
4. **OAuth client ID**: APIs & Services → Credentials → Create Credentials →
   OAuth client ID → Web application. Add an authorized redirect URI matching
   `GOOGLE_REDIRECT_URI` in `.env` (e.g. `https://md.your-domain/auth/callback`).
   Copy the client ID/secret into `.env`.
5. **Workspace Marketplace SDK → App Configuration → Drive UI Integration**:
   enable it, add a MIME type entry for `text/markdown` (and `text/plain` if
   you want plain `.txt` too), set the **Open URL** to
   `https://md.your-domain/open`, add an icon. Keep the app **unlisted/private**
   to the organization, no public Marketplace listing needed.
6. Decide where the app is reachable from (a domain + TLS, e.g. behind Caddy
   on nexus) — Google's OAuth redirect requires `https://` for anything other
   than `localhost`.

## Running locally

```bash
cp .env.example .env   # fill in GOOGLE_CLIENT_ID/SECRET, SESSION_SECRET
npm install
npm run build
npm start
```

## Deploying (self-hosted, e.g. nexus)

```bash
docker compose up -d --build
```

Put it behind your reverse proxy (Caddy) with a real TLS domain, and point
`APP_BASE_URL` / `GOOGLE_REDIRECT_URI` at that domain.

Note: `docker compose` was not build-tested here, this machine has no Docker
installed. Test the image on the actual deployment host before relying on it.
