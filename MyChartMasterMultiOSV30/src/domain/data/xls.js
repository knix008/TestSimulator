// Old (97–2003) .xls workbooks: the compound file (CFB) container, then the BIFF8 records of its "Workbook" stream
// (BIFF5 "Book" streams too, with 8-bit strings). Reads every worksheet's cell values: shared and inline strings,
// numbers (RK, MULRK, NUMBER), booleans, errors and the cached results of formulas; date formats make date text.
// Pure, no DOM.

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END = 0xfffffffe;
const FREE = 0xffffffff;

/** True for a compound file (.xls, .doc …): its first eight bytes. */
export const isCompoundFile = (bytes) => Boolean(bytes && bytes.length >= 512 && SIGNATURE.every((b, i) => bytes[i] === b));

/** The streams of a compound file by name (only the ones asked for are read). */
function compoundStreams(bytes, wanted) {
  if (!isCompoundFile(bytes)) throw new Error('import.notXls');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o) => view.getUint16(o, true);
  const u32 = (o) => view.getUint32(o, true);
  const sectorSize = 1 << u16(0x1e);
  const miniSize = 1 << u16(0x20);
  const cutoff = u32(0x38);
  const at = (sector) => (sector + 1) * sectorSize;
  const sectors = Math.floor((bytes.length - sectorSize) / sectorSize) + 1;
  // The FAT: its sectors are listed in the header (109) and then in a chain of DIFAT sectors.
  const fatSectors = [];
  for (let i = 0; i < 109; i++) { const s = u32(0x4c + i * 4); if (s !== FREE && s !== END) fatSectors.push(s); }
  let difat = u32(0x44);
  for (let guard = 0; difat !== END && difat !== FREE && difat < sectors && guard < sectors; guard++) {
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per; i++) { const s = u32(at(difat) + i * 4); if (s !== FREE && s !== END) fatSectors.push(s); }
    difat = u32(at(difat) + per * 4);
  }
  const fat = new Uint32Array(fatSectors.length * (sectorSize / 4));
  fatSectors.forEach((s, k) => { for (let i = 0; i < sectorSize / 4; i++) fat[k * (sectorSize / 4) + i] = at(s) + i * 4 + 4 <= bytes.length ? u32(at(s) + i * 4) : FREE; });
  const chain = (start, table) => {
    const out = [];
    const seen = new Set();
    for (let s = start; s !== END && s !== FREE && s < table.length && !seen.has(s); s = table[s]) { seen.add(s); out.push(s); }
    return out;
  };
  const read = (start, size) => {
    const out = new Uint8Array(size);
    let pos = 0;
    for (const s of chain(start, fat)) {
      if (pos >= size) break;
      const from = at(s);
      const part = bytes.subarray(from, Math.min(from + sectorSize, bytes.length, from + size - pos));
      out.set(part, pos);
      pos += part.length;
    }
    return out.subarray(0, pos);
  };
  // The directory: 128-byte entries (name, type, first sector, size).
  const dir = read(u32(0x30), chain(u32(0x30), fat).length * sectorSize);
  const dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const length = dv.getUint16(o + 0x40, true);
    let name = '';
    for (let i = 0; i + 2 < length && i < 64; i += 2) name += String.fromCharCode(dv.getUint16(o + i, true));
    entries.push({ name, type: dir[o + 0x42], start: dv.getUint32(o + 0x74, true), size: dv.getUint32(o + 0x78, true) });
  }
  const root = entries.find((e) => e.type === 5);
  // The mini stream (small streams live in 64-byte sectors inside the root entry's stream).
  let mini = null;
  let miniFat = null;
  const readMini = (start, size) => {
    if (!mini) {
      mini = read(root.start, root.size);
      const fatBytes = read(u32(0x3c), u32(0x40) * sectorSize);
      const fv = new DataView(fatBytes.buffer, fatBytes.byteOffset, fatBytes.byteLength);
      miniFat = new Uint32Array(fatBytes.length / 4);
      for (let i = 0; i < miniFat.length; i++) miniFat[i] = fv.getUint32(i * 4, true);
    }
    const out = new Uint8Array(size);
    let pos = 0;
    for (const s of chain(start, miniFat)) {
      if (pos >= size) break;
      const part = mini.subarray(s * miniSize, Math.min(s * miniSize + miniSize, mini.length, s * miniSize + size - pos));
      out.set(part, pos);
      pos += part.length;
    }
    return out.subarray(0, pos);
  };
  const found = {};
  for (const name of wanted) {
    const entry = entries.find((e) => e.type === 2 && e.name.toLowerCase() === name.toLowerCase());
    if (entry) found[name] = entry.size < cutoff && root ? readMini(entry.start, entry.size) : read(entry.start, entry.size);
  }
  return found;
}

/** Format ids spreadsheet programs have built in that show dates or times. */
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const isDateCode = (code) => /[ymdhs]/i.test(String(code).replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/0\.0|#|General/i.test(code);
const ERRORS = { 0x00: '#NULL!', 0x07: '#DIV/0!', 0x0f: '#VALUE!', 0x17: '#REF!', 0x1d: '#NAME?', 0x24: '#NUM!', 0x2a: '#N/A' };

/** An RK number: a 30-bit integer or the top of a double, maybe divided by 100. */
function rkValue(rk) {
  let value;
  if (rk & 2) value = rk >> 2;
  else {
    const buffer = new DataView(new ArrayBuffer(8));
    buffer.setUint32(4, rk & 0xfffffffc, true);
    value = buffer.getFloat64(0, true);
  }
  return rk & 1 ? value / 100 : value;
}

/**
 * Reads an .xls workbook: { sheets: [{ name, rows }] } with rows as arrays of values (strings, numbers, or what
 * `toDate(serial, date1904)` makes of a date cell). Charts, macros and hidden sheets' contents are kept out.
 */
export function readXls(bytes, { toDate = (n) => n } = {}) {
  const streams = compoundStreams(bytes, ['Workbook', 'Book']);
  const data = streams.Workbook ?? streams.Book;
  if (!data) throw new Error('import.notXls');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (o) => view.getUint16(o, true);
  const u32 = (o) => view.getUint32(o, true);
  let biff8 = true;

  // A record's body with its CONTINUE records joined; `breaks` are where each continuation began (a string
  // split there starts again with a flags byte).
  const recordAt = (pos) => {
    const type = u16(pos);
    const length = u16(pos + 2);
    const parts = [data.subarray(pos + 4, pos + 4 + length)];
    const breaks = [];
    let next = pos + 4 + length;
    let total = length;
    while (next + 4 <= data.length && u16(next) === 0x003c) {
      const l = u16(next + 2);
      breaks.push(total);
      parts.push(data.subarray(next + 4, next + 4 + l));
      total += l;
      next += 4 + l;
    }
    const body = parts.length === 1 ? parts[0] : (() => { const b = new Uint8Array(total); let o = 0; for (const p of parts) { b.set(p, o); o += p.length; } return b; })();
    return { type, body, breaks, next };
  };

  /** A string at `o` of `body`: count (8 or 16 bits), flags, characters (continued over CONTINUE breaks). */
  const readString = (body, o, breaks, { wide = true } = {}) => {
    const bv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const count = wide ? bv.getUint16(o, true) : body[o];
    o += wide ? 2 : 1;
    if (!biff8) { let s = ''; for (let i = 0; i < count && o < body.length; i++) s += String.fromCharCode(body[o++]); return { text: s, end: o }; }
    let flags = body[o++];
    let runs = 0;
    let ext = 0;
    if (flags & 0x08) { runs = bv.getUint16(o, true); o += 2; }
    if (flags & 0x04) { ext = bv.getUint32(o, true); o += 4; }
    let text = '';
    let left = count;
    while (left > 0 && o < body.length) {
      const stop = breaks.find((b) => b > o) ?? body.length;
      const high = flags & 0x01;
      const fit = Math.min(left, Math.floor((stop - o) / (high ? 2 : 1)));
      for (let i = 0; i < fit; i++) { text += String.fromCharCode(high ? bv.getUint16(o, true) : body[o]); o += high ? 2 : 1; }
      left -= fit;
      if (left > 0) { if (o !== stop) break; flags = body[o++]; }
    }
    return { text, end: o + runs * 4 + ext };
  };

  // ── the workbook globals: sheets, shared strings, formats, cell styles, the date system.
  const sheets = [];
  const shared = [];
  const formats = new Map();
  const xfFormats = [];
  let date1904 = false;
  let pos = 0;
  while (pos + 4 <= data.length) {
    const r = recordAt(pos);
    pos = r.next;
    const bv = new DataView(r.body.buffer, r.body.byteOffset, r.body.byteLength);
    if (r.type === 0x0809 && r.body.length >= 4) biff8 = bv.getUint16(0, true) === 0x0600;
    else if (r.type === 0x0085 && r.body.length >= 8) {
      const name = readString(r.body, 6, r.breaks, { wide: false }).text;
      sheets.push({ name, offset: bv.getUint32(0, true), hidden: r.body[4] !== 0, kind: r.body[5] });
    } else if (r.type === 0x00fc && r.body.length >= 8) {
      const unique = bv.getUint32(4, true);
      let o = 8;
      for (let i = 0; i < unique && o < r.body.length; i++) { const s = readString(r.body, o, r.breaks); shared.push(s.text); o = s.end; }
    } else if (r.type === 0x041e && r.body.length >= 3) {
      formats.set(bv.getUint16(0, true), readString(r.body, 2, r.breaks, { wide: biff8 }).text);
    } else if (r.type === 0x00e0 && r.body.length >= 4) xfFormats.push(bv.getUint16(2, true));
    else if (r.type === 0x0022 && r.body.length >= 2) date1904 = bv.getUint16(0, true) === 1;
    else if (r.type === 0x000a) break;
  }
  const dateXf = xfFormats.map((id) => DATE_FORMAT_IDS.has(id) || (formats.has(id) && isDateCode(formats.get(id))));
  const number = (value, xf) => (dateXf[xf] ? toDate(value, date1904) : value);

  // ── each worksheet: its cells, from its BOF to its EOF.
  const out = [];
  for (const sheet of sheets) {
    if (sheet.kind !== 0 || sheet.offset >= data.length) continue;
    const rows = [];
    const put = (r, c, v) => { (rows[r] ??= [])[c] = v; };
    let p = sheet.offset;
    let pending = null;
    while (p + 4 <= data.length) {
      const r = recordAt(p);
      p = r.next;
      const b = r.body;
      const bv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      if (r.type === 0x000a) break;
      if (b.length < 6 && r.type !== 0x0207) continue;
      const row = b.length >= 2 ? bv.getUint16(0, true) : 0;
      const col = b.length >= 4 ? bv.getUint16(2, true) : 0;
      const xf = b.length >= 6 ? bv.getUint16(4, true) : 0;
      switch (r.type) {
        case 0x00fd: put(row, col, shared[bv.getUint32(6, true)] ?? ''); break;
        case 0x0203: put(row, col, number(bv.getFloat64(6, true), xf)); break;
        case 0x027e: put(row, col, number(rkValue(bv.getUint32(6, true)), xf)); break;
        case 0x00bd: {
          const last = bv.getUint16(b.length - 2, true);
          for (let c = col, o = 4; c <= last && o + 6 <= b.length - 2; c++, o += 6) put(row, c, number(rkValue(bv.getUint32(o + 2, true)), bv.getUint16(o, true)));
          break;
        }
        case 0x0204: case 0x00d6: put(row, col, readString(b, 6, r.breaks, { wide: true }).text); break;
        case 0x0205: put(row, col, b[7] ? ERRORS[b[6]] ?? '#N/A' : b[6] ? 'TRUE' : 'FALSE'); break;
        case 0x0006: {
          if (bv.getUint16(12, true) === 0xffff) {
            const kind = b[6];
            if (kind === 0) pending = { row, col };
            else if (kind === 1) put(row, col, b[8] ? 'TRUE' : 'FALSE');
            else if (kind === 2) put(row, col, ERRORS[b[8]] ?? '#N/A');
            else put(row, col, '');
          } else put(row, col, number(bv.getFloat64(6, true), xf));
          break;
        }
        case 0x0207: if (pending) { put(pending.row, pending.col, readString(b, 0, r.breaks, { wide: biff8 }).text); pending = null; } break;
        default: break;
      }
    }
    out.push({ name: sheet.name, hidden: sheet.hidden, rows: Array.from({ length: rows.length }, (_, i) => rows[i] ?? []) });
  }
  if (!out.length) throw new Error('import.noSheets');
  return { sheets: out, date1904 };
}
