import { syntaxTree } from '@codemirror/language';
import { markdownTable } from 'markdown-table';

const TABLE_NODE = 'Table';
const HEADER_NODE = 'TableHeader';
const ROW_NODE = 'TableRow';
const CELL_NODE = 'TableCell';
const DELIMITER_NODE = 'TableDelimiter';

// A row's direct children alternate: delimiter, cell?, delimiter, cell?, ..., delimiter.
// A blank/whitespace-only cell produces NO TableCell node at all -- just two adjacent
// TableDelimiter siblings with nothing between them. So cells must be read out of the
// N+1 delimiter-bounded gaps (N = number of cells), defaulting an empty gap to ''.
function readRowCells(rowNode, doc) {
  const children = [];
  const cursor = rowNode.cursor();
  cursor.firstChild();
  do {
    children.push({ name: cursor.name, from: cursor.from, to: cursor.to });
  } while (cursor.nextSibling());

  const delimiterIndexes = [];
  children.forEach((child, i) => {
    if (child.name === DELIMITER_NODE) delimiterIndexes.push(i);
  });

  const cells = [];
  for (let i = 0; i < delimiterIndexes.length - 1; i++) {
    const start = delimiterIndexes[i];
    const end = delimiterIndexes[i + 1];
    let text = '';
    for (let j = start + 1; j < end; j++) {
      if (children[j].name === CELL_NODE) {
        text = unescapePipe(doc.sliceString(children[j].from, children[j].to).trim());
        break;
      }
    }
    cells.push(text);
  }
  return cells;
}

// resolveInner(pos, 0) finds the innermost node containing pos for interior positions,
// but at a node's exact start/end boundary neither side is strictly "inside", so it can
// resolve to an outer node instead of the table. Retry with a side bias (-1 looks at what
// precedes pos, +1 at what follows) to catch pos === table.from or pos === table.to.
function resolveTableNode(tree, pos) {
  for (const side of [0, -1, 1]) {
    let node = tree.resolveInner(pos, side);
    while (node && node.name !== TABLE_NODE) node = node.parent;
    if (node && pos >= node.from && pos <= node.to) return node;
  }
  return null;
}

export function readTableAtCursor(view, pos) {
  const tree = syntaxTree(view.state);
  const node = resolveTableNode(tree, pos);
  if (!node) return null;

  const doc = view.state.doc;
  const rowsOut = [];
  const cursor = node.cursor();
  cursor.firstChild();
  do {
    if (cursor.name !== HEADER_NODE && cursor.name !== ROW_NODE) continue;
    rowsOut.push(readRowCells(cursor.node, doc));
  } while (cursor.nextSibling());

  const [columns, ...rows] = rowsOut;
  return { from: node.from, to: node.to, columns, rows };
}

// Escape backslash FIRST, then pipe -- so unescape can reverse in the opposite order
// (pipe-escape first, then backslash-escape) and round-trip cleanly. Escaping pipe
// before backslash would let a pre-existing backslash immediately before a pipe (e.g.
// the 4-char value a\|b) come out as a\\|b, which CommonMark reads back as an escaped
// backslash (\\  -> literal \) followed by a live, unescaped | delimiter -- a phantom
// column. Backslash-first avoids that: \ -> \\ then | -> \| makes a\|b into a\\\|b,
// which CommonMark's left-to-right escape pairing reconstructs as a\|b exactly.
function escapePipe(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

function unescapePipe(value) {
  return value.replace(/\\\|/g, '|').replace(/\\\\/g, '\\');
}

export function serializeMarkdownTable(rows, columns) {
  const columnCount = columns.length;
  const paddedRows = rows.map((row) => {
    const padded = row.slice(0, columnCount);
    while (padded.length < columnCount) padded.push('');
    return padded;
  });
  const escapedColumns = columns.map(escapePipe);
  const escapedRows = paddedRows.map((row) => row.map(escapePipe));
  return markdownTable([escapedColumns, ...escapedRows]) + '\n';
}
