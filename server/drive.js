import { google } from 'googleapis';

const MD_MIME_TYPES = new Set(['text/markdown', 'text/x-markdown', 'text/plain']);

export async function getFileMeta(oauth2Client, fileId) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.files.get({
    fileId,
    fields: 'id, name, mimeType, modifiedTime',
  });
  return data;
}

export async function assertEditableMarkdown(meta) {
  if (!MD_MIME_TYPES.has(meta.mimeType)) {
    throw new Error(
      `Unsupported file type "${meta.mimeType}" for ${meta.name}. This app only handles plain-text/Markdown files.`
    );
  }
}

export async function getFileContent(oauth2Client, fileId) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { data } = await drive.files.get(
    { fileId, alt: 'media' },
    { responseType: 'text' }
  );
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

// Drive API v3 files.update never converts format on its own (that only
// happens through the Drive UI's explicit "Open with Google Docs" action),
// so writing raw text back here keeps the file's original mimeType intact.
export async function updateFileContent(oauth2Client, fileId, content) {
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  await drive.files.update({
    fileId,
    media: {
      mimeType: 'text/markdown',
      body: content,
    },
    fields: 'id, modifiedTime',
  });
}
