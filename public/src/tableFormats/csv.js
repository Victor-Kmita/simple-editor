import Papa from 'papaparse';

export function parseCsv(text, delimiter) {
  const result = Papa.parse(text, { delimiter, skipEmptyLines: true });
  const [header = [], ...body] = result.data;
  const columnCount = header.length;
  const rows = body.map((row) => {
    const padded = row.slice(0, columnCount);
    while (padded.length < columnCount) padded.push('');
    return padded;
  });
  const errors = result.errors.map((e) => ({ row: e.row, message: e.message }));
  return { columns: header, rows, errors };
}

export function serializeCsv(rows, columns, delimiter) {
  return Papa.unparse({ fields: columns, data: rows }, { delimiter, newline: '\n' });
}
