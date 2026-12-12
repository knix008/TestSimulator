// Macro projects of macro-enabled workbooks (.xlsm): the xl/vbaProject.bin part. It is a compound file (CFB) holding
// a PROJECT stream (the module list as text), a VBA storage with the "dir" stream (project and module records) and
// one stream per module whose source text is compressed (the run-length/copy-token compression of the macro project
// format). Reading gives the modules' source; writing makes a project from this program's macro module, with no
// compiled code (the _VBA_PROJECT version 0xFFFF tells the spreadsheet program to compile the source when it opens).
// Pure, no DOM.

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END = 0xfffffffe;
const FREE = 0xffffffff;
const FATSECT = 0xfffffffd;
const NOSTREAM = 0xffffffff;
const SHEET_BASE = '0{00020820-0000-0000-C000-000000000046}';
const BOOK_BASE = '0{00020819-0000-0000-C000-000000000046}';

// ───────────────────────── compound files

/** Every stream of a compound file by its path ("VBA/dir", "PROJECT"). */
export function readCompound(bytes) {
  if (!(bytes?.length >= 512 && SIGNATURE.every((b, i) => bytes[i] === b))) throw new Error('vba.notCompound');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o) => view.getUint16(o, true);
  const u32 = (o) => view.getUint32(o, true);
  const sectorSize = 1 << u16(0x1e);
  const miniSize = 1 << u16(0x20);
  const cutoff = u32(0x38);
  const at = (s) => (s + 1) * sectorSize;
  const sectors = Math.floor((bytes.length - sectorSize) / sectorSize) + 1;
  const fatSectors = [];
  for (let i = 0; i < 109; i++) { const s = u32(0x4c + i * 4); if (s < sectors) fatSectors.push(s); }
  let difat = u32(0x44);
  for (let guard = 0; difat < sectors && guard < sectors; guard++) {
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per; i++) { const s = u32(at(difat) + i * 4); if (s < sectors) fatSectors.push(s); }
    difat = u32(at(difat) + per * 4);
  }
  const fat = new Uint32Array(fatSectors.length * (sectorSize / 4));
  fatSectors.forEach((s, k) => { for (let i = 0; i < sectorSize / 4; i++) fat[k * (sectorSize / 4) + i] = at(s) + i * 4 + 4 <= bytes.length ? u32(at(s) + i * 4) : FREE; });
  const chain = (start, table) => { const out = []; const seen = new Set(); for (let s = start; s < table.length && !seen.has(s); s = table[s]) { seen.add(s); out.push(s); } return out; };
  const read = (start, size) => {
    const out = new Uint8Array(size); let pos = 0;
    for (const s of chain(start, fat)) { if (pos >= size) break; const part = bytes.subarray(at(s), Math.min(at(s) + sectorSize, bytes.length, at(s) + size - pos)); out.set(part, pos); pos += part.length; }
    return out.subarray(0, pos);
  };
  const dirChain = chain(u32(0x30), fat);
  const dir = read(u32(0x30), dirChain.length * sectorSize);
  const dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const length = dv.getUint16(o + 0x40, true);
    let name = '';
    for (let i = 0; i + 2 < length && i < 64; i += 2) name += String.fromCharCode(dv.getUint16(o + i, true));
    entries.push({ name, type: dir[o + 0x42], left: dv.getUint32(o + 0x44, true), right: dv.getUint32(o + 0x48, true), child: dv.getUint32(o + 0x4c, true), start: dv.getUint32(o + 0x74, true), size: dv.getUint32(o + 0x78, true) });
  }
  const root = entries[0];
  let mini = null; let miniFat = null;
  const readMini = (start, size) => {
    if (!mini) {
      mini = read(root.start, root.size);
      const fb = read(u32(0x3c), u32(0x40) * sectorSize);
      const fv = new DataView(fb.buffer, fb.byteOffset, fb.byteLength);
      miniFat = new Uint32Array(fb.length / 4);
      for (let i = 0; i < miniFat.length; i++) miniFat[i] = fv.getUint32(i * 4, true);
    }
    const out = new Uint8Array(size); let pos = 0;
    for (const s of chain(start, miniFat)) { if (pos >= size) break; const part = mini.subarray(s * miniSize, Math.min(s * miniSize + miniSize, mini.length, s * miniSize + size - pos)); out.set(part, pos); pos += part.length; }
    return out.subarray(0, pos);
  };
  const out = new Map();
  const seen = new Set();
  const walk = (id, prefix) => {
    if (id === NOSTREAM || id >= entries.length || seen.has(id)) return;
    seen.add(id);
    const e = entries[id];
    walk(e.left, prefix);
    const path = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.type === 2) out.set(path, e.size < cutoff ? readMini(e.start, e.size) : read(e.start, e.size));
    else if (e.type === 1) walk(e.child, path);
    walk(e.right, prefix);
  };
  if (root) walk(root.child, '');
  return out;
}

/** A compound file (version 3, 512-byte sectors) of streams by path ("VBA/dir"); storages come from the paths. */
export function writeCompound(streams) {
  const SECTOR = 512; const MINI = 64; const CUTOFF = 4096;
  // The tree: storages and streams under the root.
  const root = { name: 'Root Entry', type: 5, children: new Map() };
  for (const [path, data] of streams) {
    const parts = path.split('/');
    let node = root;
    parts.forEach((part, i) => {
      if (i === parts.length - 1) node.children.set(part, { name: part, type: 2, data });
      else { if (!node.children.has(part)) node.children.set(part, { name: part, type: 1, children: new Map() }); node = node.children.get(part); }
    });
  }
  const entries = [];
  const order = (a, b) => (a.name.length - b.name.length) || (a.name.toUpperCase() < b.name.toUpperCase() ? -1 : a.name.toUpperCase() > b.name.toUpperCase() ? 1 : 0);
  const add = (node) => { node.id = entries.length; entries.push(node); if (node.children) for (const c of node.children.values()) add(c); };
  add(root);
  // Each storage's children as a balanced binary tree (all black: readers walk it, they do not check colours).
  const tree = (list) => {
    if (!list.length) return NOSTREAM;
    const mid = list.length >> 1;
    const node = list[mid];
    node.left = tree(list.slice(0, mid));
    node.right = tree(list.slice(mid + 1));
    return node.id;
  };
  for (const e of entries) if (e.children) e.child = tree([...e.children.values()].sort(order));
  // Small streams go into the mini stream, the rest into sectors of their own.
  const small = entries.filter((e) => e.type === 2 && e.data.length < CUTOFF);
  const large = entries.filter((e) => e.type === 2 && e.data.length >= CUTOFF);
  const miniFat = [];
  let miniData = [];
  for (const e of small) {
    const n = Math.ceil(e.data.length / MINI);
    e.start = n ? miniFat.length : END;
    for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : miniFat.length + 1);
    const padded = new Uint8Array(n * MINI); padded.set(e.data); miniData.push(padded);
  }
  const miniStream = concat(miniData);
  miniData = null;
  const sectorsOf = (len) => Math.ceil(len / SECTOR);
  const plan = [];
  let next = 0;
  const place = (len) => { const n = sectorsOf(len); const start = n ? next : END; next += n; plan.push({ start, n }); return start; };
  for (const e of large) e.start = place(e.data.length);
  root.start = miniStream.length ? place(miniStream.length) : END;
  root.size = miniStream.length;
  const miniFatBytes = new Uint8Array(sectorsOf(miniFat.length * 4) * SECTOR).fill(0xff);
  new Uint32Array(miniFatBytes.buffer, 0, miniFat.length).set(miniFat);
  const miniFatStart = miniFat.length ? place(miniFatBytes.length) : END;
  const dirBytes = new Uint8Array(sectorsOf(entries.length * 128) * SECTOR);
  const dirStart = place(dirBytes.length);
  // The FAT, sized for every sector (itself included).
  let fatCount = 1;
  while (fatCount * (SECTOR / 4) < next + fatCount) fatCount++;
  if (fatCount > 109) throw new Error('vba.tooLarge');
  const fatStart = next;
  const total = next + fatCount;
  const fat = new Uint32Array(fatCount * (SECTOR / 4)).fill(FREE);
  for (const p of plan) for (let i = 0; i < p.n; i++) fat[p.start + i] = i === p.n - 1 ? END : p.start + i + 1;
  for (let i = 0; i < fatCount; i++) fat[fatStart + i] = FATSECT;
  // Directory entries.
  const dv = new DataView(dirBytes.buffer);
  for (let k = 0; k < dirBytes.length / 128; k++) {
    const o = k * 128;
    const e = entries[k];
    if (!e) { dv.setUint32(o + 0x44, NOSTREAM, true); dv.setUint32(o + 0x48, NOSTREAM, true); dv.setUint32(o + 0x4c, NOSTREAM, true); continue; }
    const name = e.name.slice(0, 31);
    for (let i = 0; i < name.length; i++) dv.setUint16(o + i * 2, name.charCodeAt(i), true);
    dv.setUint16(o + 0x40, (name.length + 1) * 2, true);
    dirBytes[o + 0x42] = e.type;
    dirBytes[o + 0x43] = 1;
    dv.setUint32(o + 0x44, e.left ?? NOSTREAM, true);
    dv.setUint32(o + 0x48, e.right ?? NOSTREAM, true);
    dv.setUint32(o + 0x4c, e.children ? e.child : NOSTREAM, true);
    if (e.type === 2 || e.type === 5) { dv.setUint32(o + 0x74, e.start ?? END, true); dv.setUint32(o + 0x78, e.type === 5 ? e.size : e.data.length, true); }
  }
  const out = new Uint8Array((total + 1) * SECTOR);
  const hv = new DataView(out.buffer);
  out.set(SIGNATURE, 0);
  hv.setUint16(0x18, 0x3e, true); hv.setUint16(0x1a, 3, true); hv.setUint16(0x1c, 0xfffe, true);
  hv.setUint16(0x1e, 9, true); hv.setUint16(0x20, 6, true);
  hv.setUint32(0x2c, fatCount, true); hv.setUint32(0x30, dirStart, true); hv.setUint32(0x38, CUTOFF, true);
  hv.setUint32(0x3c, miniFatStart, true); hv.setUint32(0x40, miniFat.length ? miniFatBytes.length / SECTOR : 0, true);
  hv.setUint32(0x44, END, true); hv.setUint32(0x48, 0, true);
  for (let i = 0; i < 109; i++) hv.setUint32(0x4c + i * 4, i < fatCount ? fatStart + i : FREE, true);
  const put = (sector, data) => out.set(data, (sector + 1) * SECTOR);
  for (const e of large) put(e.start, e.data);
  if (miniStream.length) put(root.start, miniStream);
  if (miniFat.length) put(miniFatStart, miniFatBytes);
  put(dirStart, dirBytes);
  put(fatStart, new Uint8Array(fat.buffer));
  return out;
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ───────────────────────── the compression of macro projects

/** Decompresses a compressed container (signature byte 1, then chunks of up to 4096 bytes). */
export function decompress(bytes, from = 0) {
  if (bytes[from] !== 1) throw new Error('vba.badContainer');
  const out = [];
  let pos = from + 1;
  while (pos + 2 <= bytes.length) {
    const header = bytes[pos] | (bytes[pos + 1] << 8);
    const size = (header & 0x0fff) + 3;
    const compressed = (header >> 15) & 1;
    const end = Math.min(bytes.length, pos + size);
    pos += 2;
    const start = out.length;
    if (!compressed) { for (let i = 0; i < 4096 && pos < bytes.length; i++) out.push(bytes[pos++]); continue; }
    while (pos < end) {
      const flags = bytes[pos++];
      for (let bit = 0; bit < 8 && pos < end; bit++) {
        if (!((flags >> bit) & 1)) { out.push(bytes[pos++]); continue; }
        const token = bytes[pos] | (bytes[pos + 1] << 8);
        pos += 2;
        const { lengthMask, offsetMask, bitCount } = tokenHelp(out.length - start);
        const length = (token & lengthMask) + 3;
        const offset = ((token & offsetMask) >> (16 - bitCount)) + 1;
        const src = out.length - offset;
        for (let i = 0; i < length; i++) out.push(out[src + i]);
      }
    }
    pos = end;
  }
  return Uint8Array.from(out);
}
function tokenHelp(difference) {
  let bitCount = 4;
  while ((1 << bitCount) < difference) bitCount++;
  bitCount = Math.max(4, Math.min(12, bitCount));
  const lengthMask = 0xffff >> bitCount;
  return { bitCount, lengthMask, offsetMask: ~lengthMask & 0xffff, maxLength: lengthMask + 3 };
}

/** Compresses into a container: chunks of 4096 bytes with copy tokens; a chunk that does not shrink is stored raw. */
export function compress(data) {
  if (!data.length) return Uint8Array.of(1);
  const out = [1];
  for (let start = 0; start < data.length; start += 4096) {
    const end = Math.min(data.length, start + 4096);
    const chunk = [];
    let pos = start;
    while (pos < end) {
      const flagAt = chunk.length;
      chunk.push(0);
      let flags = 0;
      for (let bit = 0; bit < 8 && pos < end; bit++) {
        const { lengthMask, maxLength, bitCount } = tokenHelp(pos - start);
        let best = 0; let bestOffset = 0;
        for (let cand = pos - 1; cand >= start && pos - cand <= (1 << bitCount); cand--) {
          let len = 0;
          while (len < maxLength && pos + len < end && data[cand + len] === data[pos + len]) len++;
          if (len > best) { best = len; bestOffset = pos - cand; if (len === maxLength) break; }
        }
        if (best >= 3) {
          const token = (((bestOffset - 1) << (16 - bitCount)) | ((best - 3) & lengthMask)) & 0xffff;
          chunk.push(token & 0xff, token >> 8);
          flags |= 1 << bit;
          pos += best;
        } else chunk.push(data[pos++]);
      }
      chunk[flagAt] = flags;
    }
    if (chunk.length > 4096 && end - start === 4096) {
      out.push(0xff, 0x3f); // raw chunk: size 4095 + 3, flag 0, signature 0b011
      for (let i = start; i < end; i++) out.push(data[i]);
    } else {
      const header = 0xb000 | (chunk.length + 2 - 3);
      out.push(header & 0xff, header >> 8);
      for (const b of chunk) out.push(b);
    }
  }
  return Uint8Array.from(out);
}

// ───────────────────────── code pages

const CODEPAGES = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258', 65001: 'utf-8', 10000: 'macintosh' };
const decoderOf = (cp) => { try { return new TextDecoder(CODEPAGES[cp] ?? 'windows-1252'); } catch { return new TextDecoder('windows-1252'); } };
const encoders = new Map();
/** A character → bytes table of a code page (made once from its decoder). */
function encoderOf(cp) {
  if (encoders.has(cp)) return encoders.get(cp);
  const map = new Map();
  const dec = decoderOf(cp);
  for (let b = 0; b < 256; b++) { const ch = dec.decode(Uint8Array.of(b)); if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch)) map.set(ch, [b]); }
  if (cp === 949 || cp === 932 || cp === 936 || cp === 950) {
    for (let lead = 0x81; lead <= 0xfe; lead++) for (let trail = 0x40; trail <= 0xfe; trail++) {
      const ch = dec.decode(Uint8Array.of(lead, trail));
      if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch)) map.set(ch, [lead, trail]);
    }
  }
  encoders.set(cp, map);
  return map;
}
/** The code page that can hold a text: 1252 for Western text, 949 for Korean, else UTF-8. */
export function codepageFor(text) {
  if (/^[\x00-\x7f]*$/.test(text)) return 1252;
  const west = encoderOf(1252);
  if ([...text].every((ch) => ch.charCodeAt(0) < 0x80 || west.has(ch))) return 1252;
  const ko = encoderOf(949);
  if ([...text].every((ch) => ch.charCodeAt(0) < 0x80 || ko.has(ch))) return 949;
  return 65001;
}
function encodeText(text, cp) {
  if (cp === 65001) return new TextEncoder().encode(text);
  const map = encoderOf(cp);
  const out = [];
  for (const ch of text) { const b = ch.charCodeAt(0) < 0x80 ? [ch.charCodeAt(0)] : map.get(ch) ?? [0x3f]; out.push(...b); }
  return Uint8Array.from(out);
}
const utf16 = (text) => { const out = new Uint8Array(text.length * 2); for (let i = 0; i < text.length; i++) { out[i * 2] = text.charCodeAt(i) & 0xff; out[i * 2 + 1] = text.charCodeAt(i) >> 8; } return out; };

// ───────────────────────── reading a project

/**
 * The modules of a vbaProject.bin: [{ name, kind: 'module' | 'class' | 'document', code }] (Attribute lines taken
 * off), and the project's name and code page.
 */
export function readVbaProject(bytes) {
  const streams = readCompound(bytes);
  const find = (name) => { for (const [path, data] of streams) if (path.toUpperCase() === name.toUpperCase()) return data; return null; };
  const dirStream = find('VBA/dir');
  if (!dirStream) throw new Error('vba.noDir');
  const dir = decompress(dirStream);
  const dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  let codepage = 1252;
  let projectName = 'VBAProject';
  const modules = [];
  let current = null;
  for (let pos = 0; pos + 6 <= dir.length;) {
    const id = dv.getUint16(pos, true);
    let size = dv.getUint32(pos + 2, true);
    const data = dir.subarray(pos + 6, pos + 6 + size);
    if (id === 0x0009) size += 2; // PROJECTVERSION: its size field leaves out the minor version
    pos += 6 + size;
    switch (id) {
      case 0x0003: codepage = data[0] | (data[1] << 8); break;
      case 0x0004: projectName = decoderOf(codepage).decode(data); break;
      case 0x0019: current = { name: decoderOf(codepage).decode(data), stream: null, offset: 0, type: 'module' }; modules.push(current); break;
      case 0x0047: if (current) current.name = new TextDecoder('utf-16le').decode(data); break;
      case 0x001a: if (current) current.stream = decoderOf(codepage).decode(data); break;
      case 0x0032: if (current) current.stream = new TextDecoder('utf-16le').decode(data); break;
      case 0x0031: if (current) current.offset = data[0] | (data[1] << 8) | (data[2] << 16) | (data[3] << 24); break;
      case 0x0021: if (current) current.type = 'module'; break;
      case 0x0022: if (current) current.type = 'class'; break;
      case 0x0010: pos = dir.length; break;
      default: break;
    }
  }
  // The PROJECT stream tells document modules (workbook, sheets) from classes.
  const project = find('PROJECT');
  const documents = new Set();
  if (project) for (const line of decoderOf(codepage).decode(project).split(/\r?\n/)) { const m = /^Document=([^/]+)\//i.exec(line); if (m) documents.add(m[1].toUpperCase()); }
  const out = [];
  for (const m of modules) {
    const raw = find(`VBA/${m.stream ?? m.name}`);
    if (!raw) continue;
    let text;
    try { text = decoderOf(codepage).decode(decompress(raw, m.offset)); } catch { continue; }
    const code = text.replace(/\r\n?/g, '\n').split('\n').filter((line) => !/^Attribute\s+VB_/i.test(line)).join('\n').replace(/^\n+|\n+$/g, '');
    out.push({ name: m.name, kind: documents.has(m.name.toUpperCase()) ? 'document' : m.type, code });
  }
  return { name: projectName, codepage, modules: out };
}

/**
 * The project's modules as this program's one module: standard modules as they are, the workbook's document module
 * at the top level (its Workbook_… events), classes as Class … End Class, sheet modules as Sheet "name" … End Sheet.
 * `sheetOf(codeName)` gives the sheet a document module belongs to (null: the workbook).
 */
export function modulesToSource(modules, sheetOf = () => null) {
  const parts = [];
  for (const m of modules) {
    const code = m.code.trim();
    if (!code) continue;
    if (m.kind === 'class') parts.push(`Class ${m.name}\n${indent(code)}\nEnd Class`);
    else if (m.kind === 'document') {
      const sheet = sheetOf(m.name);
      parts.push(sheet ? `Sheet "${sheet.replace(/"/g, '""')}"\n${indent(code)}\nEnd Sheet` : code);
    } else parts.push(code);
  }
  // Each module may say Option Explicit / Option Base: once at the top is enough.
  const options = new Set();
  const body = parts.join('\n\n').split('\n').filter((line) => { const m = /^\s*Option\s+(Explicit|Base\s+\d|Compare\s+\w+)\s*$/i.exec(line); if (!m) return true; options.add(`Option ${m[1]}`); return false; }).join('\n');
  return `${[...options].join('\n')}${options.size ? '\n' : ''}${body}\n`;
}
const indent = (code) => code.split('\n').map((l) => (l ? `    ${l}` : l)).join('\n');
const outdent = (lines) => { const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => /^ */.exec(l)[0].length), 4); return lines.map((l) => l.slice(Math.min(pad, /^ */.exec(l)[0].length))); };

// ───────────────────────── writing a project

/**
 * This program's module split into the project's modules: Class blocks → class modules, Sheet blocks → the sheets'
 * document modules (code name from `codeNameOf(sheet)`), Workbook_… procedures → ThisWorkbook, the rest → Module1.
 */
export function sourceToModules(source, codeNameOf = () => null) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const standard = []; const workbook = []; const classes = []; const sheets = [];
  let block = null; let proc = null;
  for (const line of lines) {
    if (block) {
      if (new RegExp(`^\\s*End\\s+${block.kind === 'class' ? 'Class' : 'Sheet'}\\s*$`, 'i').test(line)) { (block.kind === 'class' ? classes : sheets).push(block); block = null; } else block.lines.push(line);
      continue;
    }
    const cls = /^\s*Class\s+([\wÀ-￿]+)\s*$/i.exec(line);
    if (cls && !proc) { block = { kind: 'class', name: cls[1], lines: [] }; continue; }
    const sh = /^\s*Sheet\s+"((?:[^"]|"")*)"\s*$/i.exec(line);
    if (sh && !proc) { block = { kind: 'sheet', name: sh[1].replace(/""/g, '"'), lines: [] }; continue; }
    const start = /^\s*(?:(?:Public|Private|Friend|Static)\s+)*(?:Sub|Function|Property\s+(?:Get|Let|Set))\s+([\wÀ-￿]+)/i.exec(line);
    if (start && !proc) proc = { target: /^Workbook_/i.test(start[1]) ? workbook : standard };
    (proc ? proc.target : standard).push(line);
    if (proc && /^\s*End\s+(Sub|Function|Property)\s*$/i.test(line)) proc = null;
  }
  const options = standard.filter((l) => /^\s*Option\s+/i.test(l));
  const out = [{ name: 'ThisWorkbook', kind: 'document', code: [...options, ...workbook].join('\n').trim() }];
  for (const s of sheets) out.push({ name: codeNameOf(s.name) ?? s.name.replace(/[^\wÀ-￿]/g, '_'), kind: 'document', sheet: s.name, code: [...options, ...outdent(s.lines)].join('\n').trim() });
  if (standard.join('').trim()) out.push({ name: 'Module1', kind: 'module', code: standard.join('\n').trim() });
  for (const c of classes) out.push({ name: c.name, kind: 'class', code: [...options, ...outdent(c.lines)].join('\n').trim() });
  return out;
}

// The document modules' base classes: the workbook's and a worksheet's.
const DOC_ATTRS = (name) => [`Attribute VB_Name = "${name}"`, `Attribute VB_Base = "${name === 'ThisWorkbook' ? BOOK_BASE : SHEET_BASE}"`, 'Attribute VB_GlobalNameSpace = False', 'Attribute VB_Creatable = False', 'Attribute VB_PredeclaredId = True', 'Attribute VB_Exposed = True', 'Attribute VB_TemplateDerived = False', 'Attribute VB_Customizable = True'];
const CLASS_BASE = '0{FCFB3D2A-A0FA-1068-A738-08002B3371B5}';
const CLASS_ATTRS = (name) => [`Attribute VB_Name = "${name}"`, `Attribute VB_Base = "${CLASS_BASE}"`, 'Attribute VB_GlobalNameSpace = False', 'Attribute VB_Creatable = False', 'Attribute VB_PredeclaredId = False', 'Attribute VB_Exposed = False', 'Attribute VB_TemplateDerived = False', 'Attribute VB_Customizable = False'];

/** The project's protection fields (no password, visible), in the macro project format's data encryption. */
function encrypt(projectId, data, seed) {
  let projKey = 0;
  for (const ch of projectId) projKey = (projKey + ch.charCodeAt(0)) & 0xff;
  const version = 2;
  const out = [seed, seed ^ version, seed ^ projKey];
  let unencrypted1 = projKey; let encrypted1 = seed ^ projKey; let encrypted2 = seed ^ version;
  const push = (b) => { const enc = b ^ ((encrypted2 + unencrypted1) & 0xff); out.push(enc); encrypted2 = encrypted1; encrypted1 = enc; unencrypted1 = b; };
  const ignored = (seed & 6) / 2;
  for (let i = 0; i < ignored; i++) push(0);
  const len = data.length;
  [len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, (len >>> 24) & 0xff].forEach(push);
  data.forEach(push);
  return out.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
}

/** A vbaProject.bin from modules [{ name, kind: 'module' | 'class' | 'document', code }]. */
export function writeVbaProject(modules, { name = 'VBAProject' } = {}) {
  const all = modules.map((m) => m.code).join('\n');
  const cp = codepageFor(all + modules.map((m) => m.name).join(''));
  const enc = (text) => encodeText(text, cp);
  const rec = (id, data) => { const head = new Uint8Array(6); const v = new DataView(head.buffer); v.setUint16(0, id, true); v.setUint32(2, data.length, true); return concat([head, data]); };
  const u16 = (n) => Uint8Array.of(n & 0xff, (n >> 8) & 0xff);
  const u32 = (n) => Uint8Array.of(n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff);
  const libid = '*\\G{00020430-0000-0000-C000-000000000046}#2.0#0#C:\\Windows\\System32\\stdole2.tlb#OLE Automation';
  const dir = [
    rec(0x0001, u32(1)), rec(0x0002, u32(0x409)), rec(0x0014, u32(0x409)), rec(0x0003, u16(cp)),
    rec(0x0004, enc(name)), rec(0x0005, new Uint8Array(0)), rec(0x0040, new Uint8Array(0)), rec(0x0006, new Uint8Array(0)), rec(0x003d, new Uint8Array(0)),
    rec(0x0007, u32(0)), rec(0x0008, u32(0)), concat([u16(0x0009), u32(4), u32(1), u16(0)]), rec(0x000c, new Uint8Array(0)), rec(0x003c, new Uint8Array(0)),
    rec(0x0016, enc('stdole')), rec(0x003e, utf16('stdole')), rec(0x000d, concat([u32(libid.length), enc(libid), u32(0), u16(0)])),
    rec(0x000f, u16(modules.length)), rec(0x0013, u16(0xffff)),
  ];
  const streams = new Map();
  for (const m of modules) {
    dir.push(rec(0x0019, enc(m.name)), rec(0x0047, utf16(m.name)), rec(0x001a, enc(m.name)), rec(0x0032, utf16(m.name)), rec(0x001c, new Uint8Array(0)), rec(0x0048, new Uint8Array(0)),
      rec(0x0031, u32(0)), rec(0x001e, u32(0)), rec(0x002c, u16(0xffff)), rec(m.kind === 'module' ? 0x0021 : 0x0022, new Uint8Array(0)), rec(0x002b, new Uint8Array(0)));
    const attrs = m.kind === 'document' ? DOC_ATTRS(m.name) : m.kind === 'class' ? CLASS_ATTRS(m.name) : [`Attribute VB_Name = "${m.name}"`];
    streams.set(`VBA/${m.name}`, compress(enc(`${[...attrs, ...String(m.code ?? '').split('\n')].join('\r\n')}\r\n`)));
  }
  dir.push(rec(0x0010, new Uint8Array(0)));
  streams.set('VBA/dir', compress(concat(dir)));
  streams.set('VBA/_VBA_PROJECT', Uint8Array.of(0xcc, 0x61, 0xff, 0xff, 0x00, 0x00, 0x00));
  const id = '{00000000-0000-0000-0000-000000000000}';
  const items = modules.map((m) => (m.kind === 'document' ? `Document=${m.name}/&H00000000` : m.kind === 'class' ? `Class=${m.name}` : `Module=${m.name}`));
  const project = [`ID="${id}"`, ...items, `Name="${name}"`, 'HelpContextID="0"', 'VersionCompatible32="393222000"',
    `CMG="${encrypt(id, [0, 0, 0, 0], 0x15)}"`, `DPB="${encrypt(id, [0], 0x17)}"`, `GC="${encrypt(id, [0xff], 0x19)}"`, '',
    '[Host Extender Info]', '&H00000001={3832D640-CF90-11CF-8E43-00A0C911005A};VBE;&H00000000', '', '[Workspace]', ...modules.map((m) => `${m.name}=0, 0, 0, 0, C`), ''].join('\r\n');
  streams.set('PROJECT', enc(project));
  streams.set('PROJECTwm', concat([...modules.flatMap((m) => [enc(m.name), Uint8Array.of(0), utf16(m.name), Uint8Array.of(0, 0)]), Uint8Array.of(0, 0)]));
  return writeCompound(streams);
}

