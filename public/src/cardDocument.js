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
  const schema = Object.prototype.hasOwnProperty.call(SCHEMA_REGISTRY, kind) ? SCHEMA_REGISTRY[kind] : undefined;
  if (!schema) return null;

  return { kind, schema, doc };
}

export function applyDiffOps(doc, ops) {
  for (const op of ops) {
    if (op.type === 'set') {
      doc.setIn(op.path, op.value);
    } else if (op.type === 'insert') {
      doc.addIn(op.path, doc.createNode(op.value));
    } else if (op.type === 'remove') {
      doc.deleteIn([...op.path, op.index]);
    }
  }
}
