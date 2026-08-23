import fs from 'node:fs/promises';
import path from 'node:path';

const DATA_DIR = path.join(process.cwd(), 'data');
const STORE_FILE = path.join(DATA_DIR, 'tokens.json');

async function readAll() {
  try {
    const raw = await fs.readFile(STORE_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
}

async function writeAll(data) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(STORE_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

export async function saveTokens(userId, tokens) {
  const all = await readAll();
  all[userId] = { ...(all[userId] || {}), ...tokens };
  await writeAll(all);
}

export async function loadTokens(userId) {
  const all = await readAll();
  return all[userId] || null;
}
