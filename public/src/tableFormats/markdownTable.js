import { syntaxTree } from '@codemirror/language';
import { markdownTable } from 'markdown-table';

const TABLE_NODE = 'Table';
const HEADER_NODE = 'TableHeader';
const ROW_NODE = 'TableRow';
const CELL_NODE = 'TableCell';

export function readTableAtCursor(view, pos) {
  const tree = syntaxTree(view.state);
  let node = tree.resolveInner(pos, 0);
  while (node && node.name !== TABLE_NODE) node = node.parent;
  if (!node) return null;

  const doc = view.state.doc;
  const rowsOut = [];
  const cursor = node.cursor();
  cursor.firstChild();
  do {
    if (cursor.name !== HEADER_NODE && cursor.name !== ROW_NODE) continue;
    const cells = [];
    const cellCursor = cursor.node.cursor();
    cellCursor.firstChild();
    do {
      if (cellCursor.name === CELL_NODE) {
        cells.push(doc.sliceString(cellCursor.from, cellCursor.to).trim());
      }
    } while (cellCursor.nextSibling());
    rowsOut.push(cells);
  } while (cursor.nextSibling());

  const [columns, ...rows] = rowsOut;
  return { from: node.from, to: node.to, columns, rows };
}

export function serializeMarkdownTable(rows, columns) {
  const columnCount = columns.length;
  const paddedRows = rows.map((row) => {
    const padded = row.slice(0, columnCount);
    while (padded.length < columnCount) padded.push('');
    return padded;
  });
  return markdownTable([columns, ...paddedRows]) + '\n';
}
