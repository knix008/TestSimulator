// CSV / TSV as a table of cells and back (RFC 4180): quoted fields, doubled quotes, line breaks
// inside quotes. The delimiter is guessed from the file (tab for .tsv, else comma, semicolon or
// pipe — whichever splits the first lines most evenly). Rows that were not changed are written back
// exactly as they were in the file; changed rows quote only the fields that need it.

export const DELIMITERS = [',', '\t', ';', '|'];

/** Is this file a delimited table (the grid view opens it)? */
export const isTableName = (name) => /\.(csv|tsv|tab)$/i.test(String(name ?? ''));

/** The delimiter of a text: tab for .tsv, otherwise the one that gives the same field count on most of the first lines. */
export function detectDelimiter(text, name = '') {
  if (/\.(tsv|tab)$/i.test(String(name))) return '\t';
  const lines = String(text ?? '').split('\n', 20).filter((line) => line.trim());
  if (!lines.length) return ',';
  let best = ',';
  let bestScore = -1;
  for (const d of DELIMITERS) {
    const counts = lines.map((line) => parseRows(line, d)[0]?.length ?? 1);
    if (counts[0] < 2) continue;
    const same = counts.filter((n) => n === counts[0]).length;
    const score = same * 100 + counts[0];
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

/** Rows of fields. A last empty line (the file's final newline) is not a row. `raws` receives each row's source line. */
export function parseRows(text, delimiter = ',', raws = null) {
  const s = String(text ?? '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;
  let start = 0;
  const endRow = (end) => {
    row.push(field);
    rows.push(row);
    if (raws) raws.push(s.slice(start, end).replace(/\r$/, ''));
    row = [];
    field = '';
  };
  while (i < s.length) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') { quoted = true; i += 1; continue; }
    if (ch === delimiter) { row.push(field); field = ''; i += 1; continue; }
    if (ch === '\r' && s[i + 1] === '\n') { i += 1; continue; }
    if (ch === '\n') { endRow(i); i += 1; start = i; continue; }
    field += ch;
    i += 1;
  }
  if (field !== '' || row.length) endRow(s.length);
  return rows;
}

const needsQuotes = (value, delimiter) => value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r');

export const quoteField = (value, delimiter = ',') => {
  const v = String(value ?? '');
  return needsQuotes(v, delimiter) ? `"${v.replace(/"/g, '""')}"` : v;
};

/** Rows to text, one line per row, ending with a newline. */
export function serializeRows(rows, delimiter = ',', { finalNewline = true } = {}) {
  const text = rows.map((row) => row.map((value) => quoteField(value, delimiter)).join(delimiter)).join('\n');
  return rows.length && finalNewline ? `${text}\n` : text;
}

/**
 * The table of a text: its rows (as they are, not padded), the width of the widest, the delimiter,
 * whether it ended with a newline, and each row's source line.
 */
export function parseTable(text, name = '') {
  const source = String(text ?? '');
  const delimiter = detectDelimiter(source, name);
  const raws = [];
  const rows = parseRows(source, delimiter, raws);
  const width = Math.max(1, ...rows.map((row) => row.length));
  return { rows, raws, width, delimiter, finalNewline: source === '' || source.endsWith('\n') };
}

/**
 * Rows back to text. Empty rows at the end are dropped; `rawOf(row)` gives the source line of a row
 * that was not changed, which is written back as it was.
 */
export function tableText(rows, delimiter, finalNewline = true, rawOf = () => null) {
  let last = rows.length;
  while (last > 0 && rows[last - 1].every((value) => value === '')) last -= 1;
  // Changed rows are as wide as the used part of the table: no stray delimiters after a cleared last
  // cell, and a row typed into a new column gets the empty fields before it.
  let used = 0;
  for (let r = 0; r < last; r += 1) {
    const row = rows[r];
    let end = row.length;
    while (end > 0 && row[end - 1] === '') end -= 1;
    used = Math.max(used, end);
  }
  // A row with no values at all is an empty line (a value typed far down does not fill the rows above with delimiters).
  const fit = (row) => (row.every((value) => value === '') ? [''] : Array.from({ length: Math.max(used, 1) }, (_, i) => row[i] ?? ''));
  const lines = rows.slice(0, last).map((row) => rawOf(row) ?? fit(row).map((value) => quoteField(value, delimiter)).join(delimiter));
  const text = lines.join('\n');
  return lines.length && finalNewline ? `${text}\n` : text;
}

/** Column letters: 0 → A, 25 → Z, 26 → AA. */
export function columnName(index) {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** A → 0, AA → 26; -1 when it is not a column name. */
export function columnIndex(name) {
  const s = String(name).toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(s)) return -1;
  let n = 0;
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export const cellName = (row, col) => `${columnName(col)}${row + 1}`;

/** Clipboard text (Excel and other sheets copy tab-separated rows) to rows. */
export function clipboardRows(text) {
  const s = String(text ?? '').replace(/\r\n/g, '\n').replace(/\n$/, '');
  const delimiter = s.includes('\t') ? '\t' : s.includes('\n') ? detectDelimiter(s) : '\t';
  const rows = parseRows(s, delimiter);
  return rows.length ? rows : [['']];
}

/** Rows as clipboard text (tab-separated, quoted where needed — what Excel reads back). */
export const rowsToClipboard = (rows) => rows.map((row) => row.map((value) => quoteField(value, '\t')).join('\t')).join('\r\n');
