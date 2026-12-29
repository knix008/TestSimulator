// Tables from files people already have: CSV / TSV text (UTF-8, or the Korean code
// page Excel writes) and Excel workbooks (.xlsx here, .xls in xls.js; no library).
// A table is an array of rows; a cell is a string or a number. No DOM.

const SEPARATORS = [',', ';', '\t'];

/** Text of a file: UTF-8 (with or without a mark), UTF-16, or else the Korean code page. */
export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}

export function parseCsv(text) {
  const src = String(text).replace(/^\ufeff/, '');
  const first = src.slice(0, src.search(/\r|\n|$/)).replace(/"[^"]*"/g, '');
  const sep = SEPARATORS.reduce((best, s) => (first.split(s).length > first.split(best).length ? s : best), ',');
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) { if (ch !== '"') cell += ch; else if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (ch === sep) { row.push(cell.trim()); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}

/** Files of a zip archive: name → bytes (stored or deflated). */
async function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not a zip archive');
  const files = new Map(); let at = view.getUint32(end + 16, true); let total = 0;
  for (let n = view.getUint16(end + 10, true); n > 0 && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; n--) {
    const method = view.getUint16(at + 10, true); const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true); const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (!/\.(xml|rels)$/.test(name)) continue;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    const plain = method === 0 ? data : await inflate(data, 200e6 - total);
    total += plain.length;
    files.set(name, new TextDecoder().decode(plain));
  }
  return files;
}
async function inflate(data, limit) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); size += value.length;
    if (size > limit) { reader.cancel().catch(() => {}); throw new Error('the workbook is too large'); }
  }
  const out = new Uint8Array(size); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const unescapeXml = (s) => s.replace(/&(#x?[0-9a-f]+|lt|gt|quot|apos|amp);/gi, (m, c) => (c[0] === '#' ? String.fromCodePoint(/^#x/i.test(c) ? parseInt(c.slice(2), 16) : Number(c.slice(1))) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[c.toLowerCase()]));
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const textOf = (xml) => [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => unescapeXml(m[1])).join('');
const column = (ref) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Does this number format show a date or a time? `code` is the text of a format the workbook defines itself. */
export const isDateFormat = (id, code) => (code != null ? /[ymdhs]/i.test(code.replace(/"[^"]*"|\[(?!h|m|s)[^\]]*\]|\\./gi, '')) : (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58));
/** Which cell styles show dates or times. */
function dateStyles(xml) {
  const custom = new Map([...xml.matchAll(/<numFmt\s[^>]*>/g)].map((m) => [Number(attr(m[0], 'numFmtId')), unescapeXml(attr(m[0], 'formatCode') ?? '')]));
  const cells = /<cellXfs[\s\S]*?<\/cellXfs>/.exec(xml)?.[0] ?? '';
  return [...cells.matchAll(/<xf\s[^>]*>/g)].map((m) => { const id = Number(attr(m[0], 'numFmtId')); return isDateFormat(id, custom.get(id)); });
}
/** An Excel day number as text: "2026-03-02 08:30:00", or "08:30:00" when it has no day. */
export function dateText(serial, day1904) {
  const seconds = Math.round(serial * 86400); const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(Math.floor((seconds % 86400) / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`;
  if (serial < 1) return time;
  const d = new Date(Date.UTC(day1904 ? 1904 : 1899, day1904 ? 0 : 11, day1904 ? 1 : 30) + Math.floor(seconds / 86400) * 86400000);
  return `${d.toISOString().slice(0, 10)} ${time}`;
}

/** The first worksheet of an .xlsx workbook that has any cells. */
export async function readXlsx(bytes) {
  const files = await unzip(bytes);
  const book = files.get('xl/workbook.xml') ?? '';
  const day1904 = /date1904="(1|true)"/.test(book);
  const shared = [...(files.get('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => textOf(m[1]));
  const dates = dateStyles(files.get('xl/styles.xml') ?? '');
  const targets = new Map([...(files.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const order = [...book.matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)].map((m) => targets.get(attr(m[0], 'r:id'))).filter(Boolean).map((p) => (p.startsWith('/') ? p.slice(1) : `xl/${p}`));
  for (const name of order.length ? order : [...files.keys()].filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)).sort()) {
    const rows = [];
    for (const r of (files.get(name) ?? '').matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const row = [];
      for (const c of r[1].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const tag = ` ${c[1]}`; const at = attr(tag, 'r') ? column(attr(tag, 'r')) : row.length; const type = attr(tag, 't');
        const v = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(c[2] ?? '')?.[1];
        while (row.length < at) row.push('');
        if (type === 'inlineStr') row[at] = textOf(c[2] ?? '').trim();
        else if (v == null) row[at] = '';
        else if (type === 's') row[at] = (shared[Number(v)] ?? '').trim();
        else if (type === 'str' || type === 'e' || type === 'd') row[at] = unescapeXml(v).trim();
        else row[at] = dates[Number(attr(tag, 's') ?? 0)] ? dateText(Number(v), day1904) : Number(v);
      }
      if (row.some((x) => x !== '')) rows.push(row);
    }
    if (rows.length) return rows;
  }
  return [];
}

/** A table from a file's bytes, whatever its kind. */
export async function readTable(bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return (await import('./xls.js')).readXls(bytes);
  return parseCsv(decodeText(bytes));
}

/** A number written as text ("1,234.5", "12 min"), else NaN. */
export function toNumber(cell) {
  if (typeof cell === 'number') return cell;
  const text = String(cell ?? '').trim();
  const m = /^([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[-+]?\d+)?)\s*[^\d:./-]*$/i.exec(text);
  return m && /\d/.test(m[1]) ? Number(m[1].replace(/,/g, '')) : NaN;
}
