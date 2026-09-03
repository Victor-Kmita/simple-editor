import 'dotenv/config';
import express from 'express';
import cookieSession from 'cookie-session';
import path from 'node:path';
import {
  createOAuthClient,
  buildAuthUrl,
  exchangeCodeForTokens,
  getAuthorizedClient,
} from './auth.js';
import {
  getFileMeta,
  assertEditableFile,
  createFile,
  getFileContent,
  updateFileContent,
  renameFile,
  listRevisions,
  getRevisionContent,
  listPermissions,
  addPermission,
  removePermission,
  updatePermissionRole,
} from './drive.js';
import { searchPeople } from './people.js';

const app = express();
const PORT = process.env.PORT || 8787;

// Cloud Run terminates TLS at its own proxy and forwards plain HTTP to the
// container, so without this Express sees every request as insecure and the
// secure cookie below is silently never set, breaking the OAuth session.
app.set('trust proxy', 1);

app.use(express.json({ limit: '10mb' }));
// Cloud Run has no guaranteed single instance and can scale to zero between
// requests, so session state must live in the signed cookie itself rather
// than in an in-memory server-side store (which would silently disappear
// mid-OAuth-flow and loop the user back to the consent screen).
app.use(
  cookieSession({
    name: 'session',
    keys: [process.env.SESSION_SECRET],
    maxAge: 30 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.APP_BASE_URL?.startsWith('https'),
  })
);

function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.redirect(`/auth/login?next=${encodeURIComponent(req.originalUrl)}`);
  }
  next();
}

// --- Auth ---

app.get('/auth/login', (req, res) => {
  const oauth2Client = createOAuthClient();
  const next = typeof req.query.next === 'string' ? req.query.next : '/';
  const url = buildAuthUrl(oauth2Client, next);
  res.redirect(url);
});

app.get('/auth/callback', async (req, res) => {
  const { code, state } = req.query;
  if (!code) return res.status(400).send('Missing authorization code');

  try {
    const oauth2Client = createOAuthClient();
    const userinfo = await exchangeCodeForTokens(oauth2Client, code);
    req.session.userId = userinfo.id;
    res.redirect(typeof state === 'string' && state ? state : '/');
  } catch (err) {
    console.error('OAuth callback failed', err);
    res.status(500).send('Authorization failed, see server logs.');
  }
});

app.get('/auth/logout', (req, res) => {
  req.session = null;
  res.redirect('/');
});

// --- Drive "Open with" entry point ---
// Google redirects here with ?state={"ids":["<fileId>"],"action":"open","userId":"..."}
// https://developers.google.com/workspace/drive/api/guides/open

app.get('/open', requireAuth, async (req, res) => {
  let fileId;
  try {
    const state = JSON.parse(req.query.state);
    fileId = state.ids && state.ids[0];
  } catch {
    fileId = req.query.fileId;
  }

  if (!fileId) return res.status(400).send('No file id provided');
  res.redirect(`/editor.html?fileId=${encodeURIComponent(fileId)}`);
});

// --- Drive "New" entry point ---
// Google redirects here with ?state={"action":"create","folderId":"...","userId":"..."}
// https://developers.google.com/workspace/drive/api/guides/integrate-create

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

// --- File API used by the editor frontend ---

app.get('/api/file/:id', requireAuth, async (req, res) => {
  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const meta = await getFileMeta(oauth2Client, req.params.id);
    await assertEditableFile(meta);
    const content = await getFileContent(oauth2Client, req.params.id);
    res.json({
      id: meta.id,
      name: meta.name,
      mimeType: meta.mimeType,
      modifiedTime: meta.modifiedTime,
      parentId: (meta.parents && meta.parents[0]) || null,
      iconLink: meta.iconLink || null,
      content,
    });
  } catch (err) {
    console.error('failed to load file', err);
    res.status(err.code === 404 ? 404 : 400).json({ error: err.message });
  }
});

app.put('/api/file/:id', requireAuth, async (req, res) => {
  const { content, expectedModifiedTime, force } = req.body;
  if (typeof content !== 'string') return res.status(400).json({ error: 'content must be a string' });

  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const meta = await getFileMeta(oauth2Client, req.params.id);
    await assertEditableFile(meta);
    if (!force && typeof expectedModifiedTime === 'string' && meta.modifiedTime !== expectedModifiedTime) {
      return res.status(409).json({ error: 'conflict', modifiedTime: meta.modifiedTime });
    }
    const updated = await updateFileContent(oauth2Client, req.params.id, content, meta.mimeType);
    res.json({ ok: true, modifiedTime: updated.modifiedTime });
  } catch (err) {
    console.error('failed to save file', err);
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/file/:id/name', requireAuth, async (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (!name) return res.status(400).json({ error: 'name must be a non-empty string' });

  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const updated = await renameFile(oauth2Client, req.params.id, name);
    res.json({ name: updated.name, modifiedTime: updated.modifiedTime });
  } catch (err) {
    console.error('failed to rename file', err);
    res.status(err.code === 404 ? 404 : 400).json({ error: err.message });
  }
});

app.get('/api/file/:id/revisions', requireAuth, async (req, res) => {
  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const revisions = await listRevisions(oauth2Client, req.params.id);
    res.json({ revisions });
  } catch (err) {
    console.error('failed to list revisions', err);
    res.status(err.code === 404 ? 404 : 400).json({ error: err.message });
  }
});

app.get('/api/file/:id/revisions/:revisionId', requireAuth, async (req, res) => {
  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const content = await getRevisionContent(oauth2Client, req.params.id, req.params.revisionId);
    res.json({ content });
  } catch (err) {
    console.error('failed to load revision', err);
    res.status(err.code === 404 ? 404 : 400).json({ error: err.message });
  }
});

app.post('/api/file/:id/revisions/:revisionId/restore', requireAuth, async (req, res) => {
  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const [meta, content] = await Promise.all([
      getFileMeta(oauth2Client, req.params.id),
      getRevisionContent(oauth2Client, req.params.id, req.params.revisionId),
    ]);
    await updateFileContent(oauth2Client, req.params.id, content, meta.mimeType);
    res.json({ ok: true });
  } catch (err) {
    console.error('failed to restore revision', err);
    res.status(err.code === 404 ? 404 : 400).json({ error: err.message });
  }
});

const PERMISSION_ROLES = new Set(['reader', 'commenter', 'writer']);

app.get('/api/file/:id/permissions', requireAuth, async (req, res) => {
  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const permissions = await listPermissions(oauth2Client, req.params.id);
    res.json({ permissions });
  } catch (err) {
    console.error('failed to list permissions', err);
    res.status(err.code === 404 ? 404 : 400).json({ error: err.message });
  }
});

app.post('/api/file/:id/permissions', requireAuth, async (req, res) => {
  const { email, role, type } = req.body;
  if (!PERMISSION_ROLES.has(role)) {
    return res.status(400).json({ error: 'role must be reader, commenter or writer' });
  }
  if (type !== 'anyone' && (typeof email !== 'string' || !email.includes('@'))) {
    return res.status(400).json({ error: 'email is required' });
  }

  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const permission = await addPermission(oauth2Client, req.params.id, { type, role, email });
    res.json({ permission });
  } catch (err) {
    console.error('failed to add permission', err);
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/file/:id/permissions/:permissionId', requireAuth, async (req, res) => {
  const { role } = req.body;
  if (!PERMISSION_ROLES.has(role)) {
    return res.status(400).json({ error: 'role must be reader, commenter or writer' });
  }

  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const permission = await updatePermissionRole(
      oauth2Client,
      req.params.id,
      req.params.permissionId,
      role
    );
    res.json({ permission });
  } catch (err) {
    console.error('failed to update permission', err);
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/file/:id/permissions/:permissionId', requireAuth, async (req, res) => {
  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    await removePermission(oauth2Client, req.params.id, req.params.permissionId);
    res.json({ ok: true });
  } catch (err) {
    console.error('failed to remove permission', err);
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/contacts/search', requireAuth, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) return res.json({ results: [] });

  try {
    const oauth2Client = await getAuthorizedClient(req.session.userId);
    const results = await searchPeople(oauth2Client, q);
    res.json({ results });
  } catch (err) {
    console.error('failed to search contacts', err);
    res.status(400).json({ error: err.message });
  }
});

// --- Static frontend ---
app.use(express.static(path.join(process.cwd(), 'public'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

app.get('/', (req, res) => {
  res.send('FlyHub MD Editor is running. Open a .md file from Google Drive with this app to use it.');
});

app.listen(PORT, () => {
  console.log(`md-drive-editor listening on :${PORT}`);
});
