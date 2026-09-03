import { google } from 'googleapis';

const EDITABLE_MIME_TYPES = new Set([
  'text/markdown',
  'text/x-markdown',
  'text/plain',
  'text/csv',
  'application/json',
  'application/x-yaml',
  'application/yaml',
  'text/yaml',
  'text/x-yaml',
]);

const EDITABLE_EXTENSIONS = ['.md', '.markdown', '.txt', '.csv', '.json', '.yaml', '.yml'];

function hasEditableExtension(name) {
  const lower = String(name || '').toLowerCase();
  return EDITABLE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export async function getFileMeta(oauth2Client, fileId) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.files.get({
    fileId,
    fields: 'id, name, mimeType, modifiedTime, parents, iconLink',
    supportsAllDrives: true,
  });
  return data;
}

export async function assertEditableFile(meta) {
  if (!EDITABLE_MIME_TYPES.has(meta.mimeType) && !hasEditableExtension(meta.name)) {
    throw new Error(
      `Unsupported file type "${meta.mimeType}" for ${meta.name}. This app only handles plain-text files (md, txt, csv, json, yaml).`
    );
  }
}

export async function getFileContent(oauth2Client, fileId) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.files.get(
    { fileId, alt: 'media', supportsAllDrives: true },
    { responseType: 'text' }
  );
  return data;
}

export async function renameFile(oauth2Client, fileId, name) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.files.update({
    fileId,
    requestBody: { name },
    fields: 'id, name, modifiedTime',
    supportsAllDrives: true,
  });
  return data;
}

export async function listRevisions(oauth2Client, fileId) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.revisions.list({
    fileId,
    fields: 'revisions(id, modifiedTime, size, lastModifyingUser(displayName, emailAddress))',
  });
  return data.revisions || [];
}

export async function getRevisionContent(oauth2Client, fileId, revisionId) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.revisions.get(
    { fileId, revisionId, alt: 'media' },
    { responseType: 'text' }
  );
  return data;
}

export async function listPermissions(oauth2Client, fileId) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.permissions.list({
    fileId,
    fields: 'permissions(id, type, role, emailAddress, displayName)',
    supportsAllDrives: true,
  });
  return data.permissions || [];
}

export async function addPermission(oauth2Client, fileId, { type, role, email }) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const requestBody =
    type === 'anyone' ? { type: 'anyone', role } : { type: 'user', role, emailAddress: email };
  const { data } = await drive.permissions.create({
    fileId,
    sendNotificationEmail: type !== 'anyone',
    requestBody,
    fields: 'id, type, role, emailAddress, displayName',
    supportsAllDrives: true,
  });
  return data;
}

export async function createFile(oauth2Client, { name, parentId, mimeType, content }) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.files.create({
    requestBody: { name, parents: parentId ? [parentId] : undefined, mimeType },
    media: { mimeType, body: content },
    fields: 'id',
    supportsAllDrives: true,
  });
  return data;
}

export async function removePermission(oauth2Client, fileId, permissionId) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  await drive.permissions.delete({ fileId, permissionId, supportsAllDrives: true });
}

export async function updatePermissionRole(oauth2Client, fileId, permissionId, role) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.permissions.update({
    fileId,
    permissionId,
    requestBody: { role },
    fields: 'id, type, role, emailAddress, displayName',
    supportsAllDrives: true,
  });
  return data;
}

// Drive API v3 files.update never converts format on its own (that only
// happens through the Drive UI's explicit "Open with Google Docs" action),
// so writing raw text back here keeps the file's original mimeType intact.
// media.mimeType still has to match the file's real type: it is the one
// piece of the update Drive actually uses to interpret the uploaded bytes.
export async function updateFileContent(oauth2Client, fileId, content, mimeType) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.files.update({
    fileId,
    media: {
      mimeType: mimeType || 'text/plain',
      body: content,
    },
    fields: 'id, modifiedTime',
    supportsAllDrives: true,
  });
  return data;
}
