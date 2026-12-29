// The old Excel workbook (.xls, BIFF8 of Excel 97–2003), read without a library: the file
// system inside the file, then the records of the cells. No DOM.
import { dateText, isDateFormat } from './table.js';

const FREE = 0xfffffffa;
/** One stream of the compound file, by its possible names; null when there is none. */
function stream(bytes, names) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); const u32 = (at) => v.getUint32(at, true);
  const size = 1 << v.getUint16(30, true); const small = 1 << v.getUint16(32, true);
  if (size < 512 || size > 4096 || small > size) throw new Error('xls');
  const sector = (n) => (n + 1) * size; const many = bytes.length / size + 1;
  const chain = (first, next) => { const out = []; for (let n = first; n < FREE; n = next(n)) { out.push(n); if (out.length > many * (size / small)) throw new Error('xls'); } return out; };
  const join = (list, at, step) => { const out = new Uint8Array(list.length * step); list.forEach((n, i) => out.set(at(n), i * step)); return out; };
  const table = (data) => { const w = new DataView(data.buffer); return (n) => (n * 4 + 4 <= data.length ? w.getUint32(n * 4, true) : 0xffffffff); };
  const part = (n) => bytes.subarray(sector(n), sector(n) + size);
  // The table of sectors: its first 109 places are in the header, the rest in a chain of their own.
  const places = Array.from({ length: 109 }, (_, i) => u32(76 + i * 4));
  for (let n = u32(68), k = 0; n < FREE && k < many; k++) { for (let i = 0; i < size / 4 - 1; i++) places.push(u32(sector(n) + i * 4)); n = u32(sector(n) + size - 4); }
  const next = table(join(places.filter((n) => n < FREE), part, size));
  const read = (first) => join(chain(first, next), part, size);
  const dir = read(u32(48)); const d = new DataView(dir.buffer); let root = null; const found = new Map();
  for (let at = 0; at + 128 <= dir.length; at += 128) {
    const name = new TextDecoder('utf-16le').decode(dir.subarray(at, at + Math.max(0, Math.min(64, d.getUint16(at + 64, true)) - 2)));
    const entry = { first: d.getUint32(at + 116, true), size: d.getUint32(at + 120, true) };
    if (dir[at + 66] === 5) root = entry; else if (dir[at + 66] === 2 && !found.has(name)) found.set(name, entry);
  }
  const file = names.map((n) => found.get(n)).find(Boolean);
  if (!file) return null;
  if (file.size >= u32(56)) return read(file.first).subarray(0, file.size);
  // Small files share the sectors of the root.
  const pool = read(root.first); const nextSmall = table(read(u32(60)));
  return join(chain(file.first, nextSmall), (n) => pool.subarray(n * small, (n + 1) * small), small).subarray(0, file.size);
}

/** Records from a place on, up to the end of that part: { type, at, size, more } — `more` are the pieces a long record goes on in. */
function* records(data, from) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength); let depth = 0;
  for (let at = from; at + 4 <= data.length;) {
    const type = v.getUint16(at, true); const size = v.getUint16(at + 2, true); const record = { type, at: at + 4, size, more: [] }; at += 4 + size;
    while (at + 4 <= data.length && v.getUint16(at, true) === 0x3c) { record.more.push([at + 4, v.getUint16(at + 2, true)]); at += 4 + v.getUint16(at + 2, true); }
    if (type === 0x809) { depth += 1; if (depth > 1) continue; }
    if (type === 0x0a) { depth -= 1; if (depth <= 0) return; continue; }
    // A chart inside the sheet has records of its own.
    if (depth === 1) yield record;
  }
}

/** Reads through a record and the pieces it goes on in. */
class Pieces {
  constructor(data, record) { this.data = data; this.list = [[record.at, record.size], ...record.more].map(([at, size]) => [at, at + size]); [this.at, this.end] = this.list.shift(); }
  u8() { while (this.at >= this.end) { if (!this.list.length) throw new Error('xls'); [this.at, this.end] = this.list.shift(); } return this.data[this.at++]; }
  u16() { return this.u8() | (this.u8() << 8); }
  u32() { return (this.u16() | (this.u16() << 16)) >>> 0; }
  skip(n) { for (let i = 0; i < n; i++) this.u8(); }
  /** Text with its length in 1 or 2 bytes. Where it goes on in the next piece, that piece says again how wide its letters are. */
  text(wide = true) {
    const n = wide ? this.u16() : this.u8(); let flags = this.u8(); const runs = flags & 8 ? this.u16() : 0; const extra = flags & 4 ? this.u32() : 0; let out = '';
    for (let i = 0; i < n; i++) {
      if (this.at >= this.end && this.list.length) { [this.at, this.end] = this.list.shift(); flags = this.u8(); }
      out += String.fromCharCode(flags & 1 ? this.u16() : this.u8());
    }
    this.skip(runs * 4 + extra); return out;
  }
}

const ERRORS = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A' };
/** The first worksheet that has any cells, as rows of strings and numbers. Throws 'xls' for a file with a password or from before Excel 97. */
export function readXls(bytes) {
  let data; try { data = stream(bytes, ['Workbook', 'WORKBOOK']); } catch { throw new Error('xls'); }
  if (!data) throw new Error('xls');
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength); const u16 = (at) => v.getUint16(at, true); const u32 = (at) => v.getUint32(at, true);
  if (u16(0) !== 0x809 || u16(4) !== 0x600) throw new Error('xls');
  const sheets = []; const shared = []; const formats = new Map(); const styles = []; let day1904 = false;
  for (const r of records(data, 0)) {
    if (r.type === 0x2f) throw new Error('xls');
    if (r.type === 0x22) day1904 = u16(r.at) === 1;
    else if (r.type === 0x85) { if (data[r.at + 5] === 0) sheets.push(u32(r.at)); } else if (r.type === 0x41e) { const p = new Pieces(data, r); formats.set(p.u16(), p.text()); } else if (r.type === 0xe0) styles.push(u16(r.at + 2));
    else if (r.type === 0xfc) { const p = new Pieces(data, r); p.u32(); for (let n = p.u32(); n > 0; n--) shared.push(p.text()); }
  }
  const dates = styles.map((id) => isDateFormat(id, formats.get(id)));
  const number = (n, style) => (dates[style] ? dateText(n, day1904) : n);
  // A short number: 30 bits of a whole or the upper half of a fraction, either of them perhaps in hundredths.
  const half = new DataView(new ArrayBuffer(8));
  const short = (at) => { const k = u32(at); let n; if (k & 2) n = v.getInt32(at, true) >> 2; else { half.setUint32(4, (k & 0xfffffffc) >>> 0, true); n = half.getFloat64(0, true); } return k & 1 ? n / 100 : n; };
  for (const start of sheets) {
    const rows = []; let formula = null;
    const put = (row, col, value) => { const list = rows[row] ??= []; while (list.length < col) list.push(''); list[col] = value; };
    for (const r of records(data, start)) {
      const { at } = r; const row = u16(at); const col = r.size >= 6 ? u16(at + 2) : 0; const style = r.size >= 6 ? u16(at + 4) : 0;
      if (r.type === 0x203) put(row, col, number(v.getFloat64(at + 6, true), style));
      else if (r.type === 0x27e) put(row, col, number(short(at + 6), style));
      else if (r.type === 0xbd) for (let i = 0; i < (r.size - 6) / 6; i++) put(row, col + i, number(short(at + 4 + i * 6 + 2), u16(at + 4 + i * 6)));
      else if (r.type === 0xfd) put(row, col, (shared[u32(at + 6)] ?? '').trim());
      else if (r.type === 0x204) { const p = new Pieces(data, r); p.skip(6); put(row, col, p.text().trim()); } else if (r.type === 0x205) put(row, col, data[at + 7] ? ERRORS[data[at + 6]] ?? '#N/A' : data[at + 6]);
      else if (r.type === 0x06) {
        const kind = u16(at + 12) === 0xffff ? data[at + 6] : -1;
        if (kind < 0) put(row, col, number(v.getFloat64(at + 6, true), style)); else if (kind === 0) formula = [row, col]; else put(row, col, kind === 1 ? data[at + 8] : kind === 2 ? ERRORS[data[at + 8]] ?? '#N/A' : '');
      } else if (r.type === 0x207 && formula) { put(...formula, new Pieces(data, r).text().trim()); formula = null; }
    }
    const list = rows.filter((x) => x?.some((c) => c !== ''));
    if (list.length) return list;
  }
  return [];
}
