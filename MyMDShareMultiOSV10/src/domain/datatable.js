// Data in notes: Markdown tables and plain lists of values. Sorting a table by a column or
// lines by their text or number, and turning a table or a selection into chart data
// ({ title, labelName, labels, series: [{ name, values }] }) for the chart windows.
//
// Sorting moves whole source lines: a row keeps its own spacing, escapes and links exactly.
import { splitRow, TABLE_SEP_RE } from './markdown.js';

const LIST_MARK_RE = /^(\s*)(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/;
const ORDERED_RE = /^(\s*)(\d+)([.)])(\s+)/;

/** Text of a cell without Markdown emphasis, code marks, links' targets and HTML tags. */
export function plainCell(text) {
  return String(text ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|==|\*|_|`)/g, '')
    .trim();
}

/**
 * A number in a cell or a line: "1,234.5", "12%", "₩1,000", "$3", "−5", "1.2e3", "3 kg".
 * null when the text is not a number (words, dates, empty).
 */
export function parseNumber(text) {
  let s = plainCell(text).replace(/[−–]/g, '-').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(s) || /^\d{1,2}:\d{2}/.test(s)) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1).trim(); }
  s = s.replace(/^[+]/, '');
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1).trim(); }
  s = s.replace(/^[$€£¥₩]\s*/, '');
  const m = /^(\d{1,3}(?:,\d{3})+|\d*\.?\d+(?:[eE][+-]?\d+)?|\d+\.)(?:\s*(%|[A-Za-z가-힣°µ/²³]{1,6}))?$/.exec(s);
  if (!m) return null;
  const value = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

// ───────────────────────── tables

const isRowLine = (line) => typeof line === 'string' && line.trim() !== '' && line.includes('|');

/**
 * The Markdown table that contains source line `line`, or null:
 * { start (header line), sep (separator line), end (last row line), header: [cells], rows: [{ line, cells }] }.
 */
export function findTable(lines, line) {
  if (!isRowLine(lines[line])) return null;
  let i = line;
  while (i > 0 && isRowLine(lines[i - 1])) i--;
  // The block of row lines i…j; the table starts where a header line is followed by its separator.
  let j = line;
  while (j + 1 < lines.length && isRowLine(lines[j + 1])) j++;
  let start = -1;
  for (let k = i; k < j && k <= line; k++) {
    if (TABLE_SEP_RE.test(lines[k + 1]) && lines[k + 1].includes('-')) start = k;
  }
  if (start < 0 || line < start) return null;
  const header = splitRow(lines[start]);
  const rows = [];
  for (let k = start + 2; k <= j; k++) rows.push({ line: k, cells: splitRow(lines[k]) });
  return { start, sep: start + 1, end: rows.length ? rows[rows.length - 1].line : start + 1, header, rows };
}

/** Whether most filled cells of a column are numbers. */
export function isNumericColumn(values) {
  const filled = values.map(plainCell).filter((v) => v !== '');
  if (!filled.length) return false;
  return filled.filter((v) => parseNumber(v) != null).length >= Math.ceil(filled.length * 0.6);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Compares two cell texts: numbers by value, the rest as text (with numbers inside text in order); empty last. */
export function compareCells(a, b, numeric) {
  const x = plainCell(a);
  const y = plainCell(b);
  if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
  if (numeric) {
    const p = parseNumber(x);
    const q = parseNumber(y);
    if (p != null && q != null) return p - q;
    if (p != null || q != null) return p != null ? -1 : 1;
  }
  return collator.compare(x, y);
}

/**
 * The table's rows sorted by column `col` ('asc' | 'desc'): the new text of the lines
 * table.start+2 … table.end, in order. Empty cells stay last both ways; equal rows keep their order.
 */
export function sortTableRows(lines, table, col, dir = 'asc') {
  const numeric = isNumericColumn(table.rows.map((r) => r.cells[col] ?? ''));
  const sign = dir === 'desc' ? -1 : 1;
  const order = table.rows.map((row, index) => ({ row, index }));
  order.sort((a, b) => {
    const x = plainCell(a.row.cells[col]);
    const y = plainCell(b.row.cells[col]);
    if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1) || a.index - b.index;
    return sign * compareCells(x, y, numeric) || a.index - b.index;
  });
  return order.map(({ row }) => lines[row.line]);
}

// ───────────────────────── lines

export const LINE_SORTS = ['asc', 'desc', 'numAsc', 'numDesc', 'length', 'reverse', 'unique'];

/** A line's text without its list mark or task box (what sorting compares). */
export const lineKey = (line) => String(line).replace(LIST_MARK_RE, '').trim();

/** The first number in a line, or null. */
function lineNumber(line) {
  const key = lineKey(line);
  const whole = parseNumber(key);
  if (whole != null) return whole;
  const m = /[-−]?\d[\d,]*(?:\.\d+)?/.exec(key);
  return m ? parseNumber(m[0]) : null;
}

/**
 * Lines sorted: 'asc' / 'desc' (text, numbers inside text in order), 'numAsc' / 'numDesc' (by the first
 * number; lines without one last), 'length', 'reverse', 'unique' (drops repeated lines, keeps the first).
 * A numbered list is numbered again from its first number.
 */
export function sortLines(lines, mode) {
  const items = lines.map((line, index) => ({ line, index, key: lineKey(line) }));
  let out;
  switch (mode) {
    case 'desc': out = items.sort((a, b) => collator.compare(b.key, a.key) || a.index - b.index); break;
    case 'numAsc':
    case 'numDesc': {
      const sign = mode === 'numDesc' ? -1 : 1;
      out = items.map((x) => ({ ...x, n: lineNumber(x.line) })).sort((a, b) => {
        if (a.n == null || b.n == null) return (a.n == null ? 1 : 0) - (b.n == null ? 1 : 0) || a.index - b.index;
        return sign * (a.n - b.n) || a.index - b.index;
      });
      break;
    }
    case 'length': out = items.sort((a, b) => a.key.length - b.key.length || a.index - b.index); break;
    case 'reverse': out = items.reverse(); break;
    case 'unique': {
      const seen = new Set();
      out = items.filter((x) => { const k = x.line.trim(); if (seen.has(k)) return false; seen.add(k); return true; });
      break;
    }
    default: out = items.sort((a, b) => collator.compare(a.key, b.key) || a.index - b.index); break;
  }
  const result = out.map((x) => x.line);
  return renumber(result, lines);
}

/** Numbers an ordered list again (1. 2. 3. …) when every line of it is a numbered item. */
function renumber(sorted, original) {
  const filled = original.filter((l) => l.trim());
  if (!filled.length || !filled.every((l) => ORDERED_RE.test(l))) return sorted;
  const first = Math.min(...filled.map((l) => Number(ORDERED_RE.exec(l)[2])));
  let n = first;
  return sorted.map((l) => (ORDERED_RE.test(l) ? l.replace(ORDERED_RE, (_, indent, _num, mark, space) => `${indent}${n++}${mark}${space}`) : l));
}

/** The block of non-empty lines around `line` (a paragraph or a list): { from, to }. */
export function blockAround(lines, line) {
  if (!String(lines[line] ?? '').trim()) return { from: line, to: line };
  let from = line;
  let to = line;
  while (from > 0 && String(lines[from - 1]).trim()) from--;
  while (to + 1 < lines.length && String(lines[to + 1]).trim()) to++;
  return { from, to };
}

// ───────────────────────── chart data

/** Rows (arrays of cell texts) → chart data. The first text column gives the labels; number columns are the series. */
export function chartDataFromRows(rows, { header = null, title = '' } = {}) {
  rows = rows.filter((r) => r.some((c) => plainCell(c) !== ''));
  if (!rows.length) return null;
  let head = header;
  if (!head) {
    // A first row of words above columns of numbers is a header.
    const first = rows[0];
    const rest = rows.slice(1);
    const width = Math.max(...rows.map((r) => r.length));
    const looksHeader = rest.length > 0 && Array.from({ length: width }, (_, c) => c).some((c) => parseNumber(first[c]) == null && plainCell(first[c]) !== '' && isNumericColumn(rest.map((r) => r[c] ?? '')));
    if (looksHeader) { head = first; rows = rest; }
  }
  const width = Math.max(head?.length ?? 0, ...rows.map((r) => r.length));
  const columns = Array.from({ length: width }, (_, c) => rows.map((r) => r[c] ?? ''));
  const numeric = columns.map((values) => isNumericColumn(values));
  let labelCol = numeric.findIndex((n) => !n);
  // Unnamed columns stay '' (the chart window names them in the user's language).
  const names = Array.from({ length: width }, (_, c) => plainCell(head?.[c] ?? ''));
  let series = [];
  for (let c = 0; c < width; c++) {
    if (c === labelCol || !numeric[c]) continue;
    series.push({ name: names[c], values: columns[c].map((v) => parseNumber(v)) });
  }
  // All columns numbers: the first one names the rows when there are others (years, x values).
  if (labelCol < 0 && series.length > 1 && /^(year|연도|년|x|date|날짜|month|월|#|no\.?|번호)$/i.test(names[0])) {
    labelCol = 0;
    series = series.slice(1);
  }
  if (!series.length) return null;
  const labels = labelCol >= 0 ? columns[labelCol].map(plainCell) : rows.map((_, i) => String(i + 1));
  return { title, labelName: labelCol >= 0 ? names[labelCol] : '', labels, series };
}

/** Chart data of a table: all rows, or only those on source lines from…to. */
export function chartDataFromTable(table, { from = -Infinity, to = Infinity, title = '' } = {}) {
  let rows = table.rows.filter((r) => r.line >= from && r.line <= to);
  if (!rows.length) rows = table.rows;
  return chartDataFromRows(rows.map((r) => r.cells), { header: table.header, title });
}

/**
 * Chart data of a piece of text: a Markdown table (with or without its header), tab- or comma-separated
 * values, "label: value" lines or "label value" lines, a list of numbers. null when nothing is a number.
 */
export function chartDataFromText(text, { title = '' } = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() && !/^\s*(```|~~~)/.test(l));
  if (!lines.length) return null;
  const tableLines = lines.filter((l) => l.includes('|'));
  if (tableLines.length >= Math.ceil(lines.length * 0.8)) {
    const sep = tableLines.findIndex((l) => TABLE_SEP_RE.test(l) && l.includes('-'));
    if (sep > 0) return chartDataFromRows(tableLines.slice(sep + 1).map(splitRow), { header: splitRow(tableLines[sep - 1]), title });
    return chartDataFromRows(tableLines.filter((l) => !(TABLE_SEP_RE.test(l) && l.includes('-'))).map(splitRow), { title });
  }
  const bare = lines.map((l) => l.replace(LIST_MARK_RE, '').trim());
  const split = (sep) => bare.map((l) => l.split(sep).map((c) => c.trim()));
  const consistent = (rows) => rows.length && rows.every((r) => r.length === rows[0].length) && rows[0].length > 1;
  for (const sep of ['\t', ';']) {
    const rows = split(sep);
    if (consistent(rows)) return chartDataFromRows(rows, { title });
  }
  const csv = bare.map(splitCsv);
  if (consistent(csv)) return chartDataFromRows(csv, { title });
  const pairs = bare.map((l) => {
    const colon = /^(.+?)\s*[:=：]\s*(.+)$/.exec(l);
    if (colon && parseNumber(colon[2]) != null) return [colon[1], colon[2]];
    const tail = /^(.*\S)\s+(\S+)$/.exec(l);
    if (tail && parseNumber(tail[2]) != null) return [tail[1], tail[2]];
    return [l];
  });
  if (pairs.filter((p) => p.length === 2).length >= Math.ceil(pairs.length * 0.6)) {
    return chartDataFromRows(pairs.filter((p) => p.length === 2), { title, header: null });
  }
  const numbers = bare.map(parseNumber);
  if (numbers.filter((n) => n != null).length >= Math.ceil(numbers.length * 0.6)) {
    return { title, labelName: '', labels: numbers.map((_, i) => String(i + 1)), series: [{ name: '', values: numbers }] };
  }
  return null;
}

/** One line of comma-separated values ("a","b, c",3). */
function splitCsv(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && !cell.trim()) quoted = true;
    else if (c === ',') { cells.push(cell.trim()); cell = ''; } else cell += c;
  }
  cells.push(cell.trim());
  // "1,234" alone is a number, not two cells.
  return cells.length === 2 && /^\d{3}$/.test(cells[1]) && /^\d{1,3}$/.test(cells[0]) ? [line.trim()] : cells;
}

/** Chart data as tab-separated text (the chart window's data box; also what copy gives). */
export function dataToTsv(data) {
  const fmt = (v) => (v == null ? '' : String(v));
  const head = [data.labelName || '#', ...data.series.map((s, i) => s.name || `${i + 1}`)].join('\t');
  return [head, ...data.labels.map((label, i) => [label, ...data.series.map((s) => fmt(s.values[i]))].join('\t'))].join('\n');
}

/** Chart data as a Markdown table. */
export function dataToMarkdown(data) {
  const esc = (v) => String(v ?? '').replace(/\|/g, '\\|');
  const head = [data.labelName || '#', ...data.series.map((s, i) => s.name || `${i + 1}`)];
  const rows = data.labels.map((label, i) => [label, ...data.series.map((s) => (s.values[i] == null ? '' : String(s.values[i])))]);
  return [`| ${head.map(esc).join(' | ')} |`, `| ${head.map((_, c) => (c ? '---:' : '---')).join(' | ')} |`, ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`)].join('\n');
}

/** Chart data in another order: 'source', 'labelAsc', 'labelDesc', 'valueAsc', 'valueDesc' (by series `by`). */
export function sortChartData(data, mode, by = 0) {
  const index = data.labels.map((_, i) => i);
  const values = data.series[by]?.values ?? [];
  if (mode === 'labelAsc' || mode === 'labelDesc') {
    const sign = mode === 'labelDesc' ? -1 : 1;
    index.sort((a, b) => sign * collator.compare(data.labels[a], data.labels[b]) || a - b);
  } else if (mode === 'valueAsc' || mode === 'valueDesc') {
    const sign = mode === 'valueDesc' ? -1 : 1;
    index.sort((a, b) => {
      const x = values[a];
      const y = values[b];
      if (x == null || y == null) return (x == null ? 1 : 0) - (y == null ? 1 : 0) || a - b;
      return sign * (x - y) || a - b;
    });
  }
  return { ...data, labels: index.map((i) => data.labels[i]), series: data.series.map((s) => ({ ...s, values: index.map((i) => s.values[i]) })) };
}
