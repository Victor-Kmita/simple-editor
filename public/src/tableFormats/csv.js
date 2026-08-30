import Papa from 'papaparse';

export function parseCsv(text, delimiter) {
  const result = Papa.parse(text, { delimiter, skipEmptyLines: true });
  const [header = [], ...body] = result.data;
  // A row wider than the header used to be truncated with `row.slice(0, columnCount)`,
  // silently dropping any fields past the header's column count on the very first
  // edit's re-serialization -- with nothing recorded in `errors` to explain the loss.
  // Instead, widen the column set to the widest row in the file (auto-naming the
  // extra columns) so every row's field count is <= the new column count and no data
  // is ever dropped; only padding (never truncation) is needed below.
  const columnCount = body.reduce((max, row) => Math.max(max, row.length), Math.max(header.length, 0));
  const columns = header.slice();
  while (columns.length < columnCount) columns.push(`Column ${columns.length + 1}`);
  const rows = body.map((row) => {
    const padded = row.slice();
    while (padded.length < columnCount) padded.push('');
    return padded;
  });
  const errors = result.errors.map((e) => ({ row: e.row, message: e.message }));
  return { columns, rows, errors };
}

export function serializeCsv(rows, columns, delimiter) {
  return Papa.unparse({ fields: columns, data: rows }, { delimiter, newline: '\n' });
}
