# md-drive-editor

Версія: 2 (2026-08-24)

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

## Google Cloud Console setup: done

Project `md-editor-506510` under the flyhub.ltd Workspace (`victor.kmita@flyhub.ltd`).
Console links there need `&authuser=2`.

- Google Drive API: enabled.
- Google Workspace Marketplace SDK API: enabled.
- OAuth consent screen: Internal, scope `.../auth/drive.file` added.
- OAuth client `FlyHub-MD-editor` (Web application), client ID/secret in `.env`
  and in `data/oauth-client.json` (gitignored). Authorised redirect URI:
  `https://md.flyhub.ltd/auth/callback`.
- Marketplace SDK → App configuration: saved as draft. **App visibility is
  Private + Unlisted, locked in permanently** (Google does not allow changing
  this after the first save). Individual + admin install. Developer info:
  Victor Kmita / https://flyhub.ltd / victor.kmita@flyhub.ltd.
- Drive UI integration (Google Drive API → Drive UI integration tab):
  Open URL `https://md.flyhub.ltd/open`, default MIME type `text/markdown`
  (`.md`), secondary `text/plain` (`.txt`), auto-consent redirect wired to the
  OAuth client above. Application icon is a **flat placeholder PNG**
  (`data/assets/icon-*.png`), replace with real branding whenever convenient,
  it's a cosmetic-only field.
- **Not done, skipped on purpose**: Marketplace *Store listing* (category,
  card banner, screenshots). That's for browsing/installing from the public
  or org-wide Marketplace catalog; a Private+Unlisted app installs via direct
  URL without it. Only worth doing later if you want the app discoverable in
  the org's Marketplace UI instead of a bookmarked link.

## What's left

1. Deploy the app so `https://md.flyhub.ltd` actually resolves and serves it
   (Docker on nexus + Caddy vhost + DNS record + TLS). Nothing above works
   end-to-end until this exists, Google's redirect URI and Open URL both
   point at it already.
2. First real OAuth login end-to-end test: open a `.md` file in Drive with
   "Open with → MD-editor", confirm the consent screen, confirm save
   round-trips without changing the file's mimeType.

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
