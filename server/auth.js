import { OAuth2Client } from 'google-auth-library';
import { google } from 'googleapis';
import { saveTokens, loadTokens } from './tokenStore.js';

const SCOPES = [
  'openid',
  'email',
  // per-file access only: granted just for files the user opens with this app
  // via the Drive "Open with" integration, no broad Drive access needed.
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
];

export function createOAuthClient() {
  return new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

export function buildAuthUrl(oauth2Client, state) {
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPES,
    state,
  });
}

export async function exchangeCodeForTokens(oauth2Client, code) {
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const oauth2 = google.oauth2({ auth: oauth2Client, version: 'v2' });
  const { data: userinfo } = await oauth2.userinfo.get();

  await saveTokens(userinfo.id, {
    ...tokens,
    email: userinfo.email,
  });

  return userinfo;
}

export async function getAuthorizedClient(userId) {
  const stored = await loadTokens(userId);
  if (!stored) return null;

  const oauth2Client = createOAuthClient();
  oauth2Client.setCredentials(stored);

  oauth2Client.on('tokens', (tokens) => {
    saveTokens(userId, tokens).catch((err) =>
      console.error('failed to persist refreshed tokens', err)
    );
  });

  return oauth2Client;
}
