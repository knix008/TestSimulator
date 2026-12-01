// package dnd: what a dropped / inserted file is (by content first, then by name), drop positions,
// CSV / TSV / XLSX → table rows, web drag payloads (text/html, text/uri-list). DOM-free (unit tests).

export const extOf = (name) => { const m = /\.([^./\\]+)$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };
export const stemOf = (name) => String(name || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
export const baseOf = (name) => String(name || '').split(/[\\/]/).pop();

export const PRESENTATION_EXTS = ['spch', 'myspeech', 'pptx', 'ppsx', 'potx', 'pptm', 'ppsm', 'potm', 'odp', 'otp', 'ppt', 'pps', 'pot'];
export const VIDEO_EXTS = ['mp4', 'm4v', 'mov', 'webm', 'ogv', 'mkv', 'avi', 'wmv', 'mpg', 'mpeg', '3gp'];
export const AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'wma', 'mid', 'midi', 'aif', 'aiff'];
export const MODEL_EXTS = ['glb', 'gltf', 'obj', 'stl', 'fbx'];
export const FONT_EXTS = ['ttf', 'otf', 'woff', 'woff2', 'ttc'];
export const RAW_EXTS = ['dng', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'orf', 'rw2', 'raf', 'pef', 'srw', 'x3f', 'erf', 'kdc', 'mrw', '3fr', 'iiq', 'rwl'];

/** Every picture format we take, with the extensions (Insert › Picture filter, drop, paste). */
export const IMAGE_FORMATS = {
  png: ['png', 'apng'], jpeg: ['jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp'], gif: ['gif'], webp: ['webp'], avif: ['avif'],
  bmp: ['bmp', 'dib'], ico: ['ico'], cur: ['cur'], svg: ['svg'], svgz: ['svgz'], tiff: ['tif', 'tiff'],
  heic: ['heic', 'heif', 'hif'], jxl: ['jxl'], tga: ['tga', 'icb', 'vda', 'vst'], psd: ['psd', 'psb'], emf: ['emf', 'emz'], wmf: ['wmf', 'wmz'],
  dds: ['dds'], raw: RAW_EXTS, pcx: ['pcx'], pnm: ['pnm', 'pbm', 'pgm', 'ppm', 'pam'],
};
export const IMAGE_EXTS = Object.values(IMAGE_FORMATS).flat();
/** Formats the webview draws itself (no conversion; the bytes are kept as they are). */
export const NATIVE_IMAGE = new Set(['png', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
export const IMAGE_MIME = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', cur: 'image/x-icon',
  svg: 'image/svg+xml', svgz: 'image/svg+xml', tiff: 'image/tiff', heic: 'image/heic', jxl: 'image/jxl', tga: 'image/x-tga', psd: 'image/vnd.adobe.photoshop', emf: 'image/x-emf',
  wmf: 'image/x-wmf', dds: 'image/vnd-ms.dds', raw: 'image/x-raw', pcx: 'image/x-pcx', pnm: 'image/x-portable-anymap' };
export const FORMAT_NAMES = { png: 'PNG', jpeg: 'JPEG', gif: 'GIF', webp: 'WebP', avif: 'AVIF', bmp: 'BMP', ico: 'ICO', cur: 'CUR', svg: 'SVG', svgz: 'SVGZ', tiff: 'TIFF',
  heic: 'HEIC/HEIF', jxl: 'JPEG XL', tga: 'TGA', psd: 'Photoshop PSD', emf: 'EMF', wmf: 'WMF', dds: 'DDS', raw: 'Camera RAW', pcx: 'PCX', pnm: 'PNM' };

const asc = (u8, at, n) => { let s = ''; for (let i = 0; i < n && at + i < u8.length; i++) s += String.fromCharCode(u8[at + i]); return s; };
const u32le = (u8, at) => (u8[at] | (u8[at + 1] << 8) | (u8[at + 2] << 16) | (u8[at + 3] << 24)) >>> 0;

/** Picture / container format by the first bytes ('' = unknown). `name` breaks ties (TIFF vs RAW, zip vs Office). */
export function sniff(bytes, name = '') {
  const u8 = bytes || new Uint8Array(0);
  const ext = extOf(name);
  if (u8.length < 4) return '';
  if (u8[0] === 0x89 && asc(u8, 1, 3) === 'PNG') return 'png';
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'jpeg';
  if (asc(u8, 0, 4) === 'GIF8') return 'gif';
  if (asc(u8, 0, 4) === 'RIFF' && asc(u8, 8, 4) === 'WEBP') return 'webp';
  if (asc(u8, 4, 4) === 'ftyp') {
    const box = Math.min(u8.length, (u8[0] << 24 | u8[1] << 16 | u8[2] << 8 | u8[3]) >>> 0 || 32);
    const brands = [];
    for (let i = 8; i + 4 <= box; i += 4) if (i !== 12) brands.push(asc(u8, i, 4));
    if (brands[0] === 'avif' || brands[0] === 'avis') return 'avif';
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs'].includes(brands[0])) return 'heic';
    if (brands[0] === 'mif1' || brands[0] === 'msf1') return brands.includes('avif') || brands.includes('avis') ? 'avif' : 'heic';
    if (brands[0] === 'crx ') return 'raw';   // Canon CR3
    return ext === 'heic' || ext === 'heif' || ext === 'hif' ? 'heic' : ext === 'avif' ? 'avif' : '';   // mp4 / mov / m4a: not a picture
  }
  // TGA has no signature: trust a TGA name with a valid header first (its bytes can look like ICO / CUR)
  if (IMAGE_FORMATS.tga.includes(ext) && u8.length > 18 && [1, 2, 3, 9, 10, 11].includes(u8[2]) && [8, 15, 16, 24, 32].includes(u8[16])) return 'tga';
  if (u8[0] === 0x42 && u8[1] === 0x4d && ext !== 'pcx') return 'bmp';
  if (u8[0] === 0 && u8[1] === 0 && u8[2] === 1 && u8[3] === 0) return 'ico';
  if (u8[0] === 0 && u8[1] === 0 && u8[2] === 2 && u8[3] === 0) return 'cur';
  if ((asc(u8, 0, 4) === 'II*\0' || asc(u8, 0, 4) === 'MM\0*' || asc(u8, 0, 4) === 'IIRO' || asc(u8, 0, 4) === 'IIU\0')) return RAW_EXTS.includes(ext) ? 'raw' : 'tiff';
  if (asc(u8, 0, 4) === '8BPS') return 'psd';
  if ((u8[0] === 0xff && u8[1] === 0x0a) || (u32le(u8, 0) === 0x0c000000 && asc(u8, 4, 4) === 'JXL ')) return 'jxl';
  if (u32le(u8, 0) === 1 && asc(u8, 40, 4) === ' EMF') return 'emf';
  if (u32le(u8, 0) === 0x9ac6cdd7 || ((u8[0] === 1 || u8[0] === 2) && u8[1] === 0 && u8[2] === 9 && u8[3] === 0)) return 'wmf';
  if (asc(u8, 0, 4) === 'DDS ') return 'dds';
  if (asc(u8, 0, 4) === 'FUJI') return 'raw';
  if (u8[0] === 0x1f && u8[1] === 0x8b) return ext === 'svgz' ? 'svgz' : ext === 'emz' ? 'emf' : ext === 'wmz' ? 'wmf' : '';
  if (u8[0] === 0x0a && u8[1] <= 5 && u8[2] <= 1 && ext === 'pcx') return 'pcx';
  if (u8[0] === 0x50 && u8[1] >= 0x31 && u8[1] <= 0x37 && IMAGE_FORMATS.pnm.includes(ext)) return 'pnm';
  if (looksLikeSvg(u8)) return 'svg';
  return '';
}

export function looksLikeSvg(u8) {
  const head = asc(u8, 0, Math.min(u8.length, 1024)).replace(/^﻿|^\xEF\xBB\xBF/, '').trimStart();
  return head.startsWith('<') && /<svg[\s>]/i.test(head);
}

/**
 * What to do with a file: { kind, fmt }.
 * kind: presentation | image | video | audio | model3d | pdf | docx | sheet | csv | tsv | outline | html | font | file
 */
export function classify(name, bytes = null, mime = '') {
  const ext = extOf(name);
  const u8 = bytes || new Uint8Array(0);
  const fmt = sniff(u8, name);
  if (PRESENTATION_EXTS.includes(ext)) return { kind: 'presentation', fmt: ext };
  if (fmt && fmt !== 'svg') return { kind: 'image', fmt };
  if (asc(u8, 0, 5) === '%PDF-' || ext === 'pdf') return { kind: 'pdf', fmt: 'pdf' };
  if (ext === 'docx' || ext === 'docm' || ext === 'dotx') return { kind: 'docx', fmt: ext };
  if (ext === 'xlsx' || ext === 'xlsm' || ext === 'xltx') return { kind: 'sheet', fmt: ext };
  if (ext === 'csv') return { kind: 'csv', fmt: 'csv' };
  if (ext === 'tsv' || ext === 'tab') return { kind: 'tsv', fmt: 'tsv' };
  if (ext === 'txt' || ext === 'md' || ext === 'markdown') return { kind: 'outline', fmt: ext };
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return { kind: 'html', fmt: 'html' };
  if (fmt === 'svg' || ext === 'svg') return { kind: 'image', fmt: 'svg' };
  if (IMAGE_EXTS.includes(ext) && !fmt) {
    // a picture name without a known signature: trust the name when the bytes are not known yet, and
    // for headerless formats
    const by = Object.entries(IMAGE_FORMATS).find(([, list]) => list.includes(ext))?.[0];
    if (!u8.length || by === 'tga' || by === 'raw') return { kind: 'image', fmt: by };
  }
  if (MODEL_EXTS.includes(ext)) return { kind: 'model3d', fmt: ext };
  if (FONT_EXTS.includes(ext)) return { kind: 'font', fmt: ext };
  const m = String(mime || '');
  if (VIDEO_EXTS.includes(ext) || m.startsWith('video/')) return { kind: 'video', fmt: ext };
  if (AUDIO_EXTS.includes(ext) || m.startsWith('audio/')) return { kind: 'audio', fmt: ext };
  if (m.startsWith('image/')) return { kind: 'image', fmt: m === 'image/svg+xml' ? 'svg' : '' };
  return { kind: 'file', fmt: ext };
}

// ── attached files: icon colour / label per file type ──
const TYPE_STYLE = [
  [['pdf'], 'PDF', '#d93025'], [['doc', 'docx', 'docm', 'dotx', 'rtf', 'odt'], 'DOC', '#2b579a'],
  [['xls', 'xlsx', 'xlsm', 'xltx', 'ods', 'csv', 'tsv'], 'XLS', '#217346'], [['ppt', 'pptx', 'pps', 'ppsx', 'pot', 'potx', 'odp', 'spch', 'myspeech'], 'PPT', '#c43e1c'],
  [['zip', '7z', 'rar', 'gz', 'tar', 'bz2', 'xz', 'tgz'], 'ZIP', '#8e6b23'], [['txt', 'md', 'log', 'ini', 'cfg', 'json', 'xml', 'yaml', 'yml', 'toml'], 'TXT', '#5f6b7a'],
  [['js', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'rs', 'c', 'h', 'cpp', 'hpp', 'cs', 'java', 'kt', 'go', 'rb', 'php', 'swift', 'sh', 'ps1', 'bat', 'sql', 'css', 'html', 'htm', 'vue'], 'CODE', '#6f42c1'],
  [VIDEO_EXTS, 'VIDEO', '#e8710a'], [AUDIO_EXTS, 'AUDIO', '#0b8043'], [FONT_EXTS, 'FONT', '#37474f'], [MODEL_EXTS, '3D', '#00838f'],
  [IMAGE_EXTS, 'IMG', '#1a73e8'], [['exe', 'msi', 'dmg', 'app', 'deb', 'rpm', 'apk'], 'APP', '#455a64'],
];
/** { label, color } of a file's icon badge. */
export function fileTypeStyle(name) {
  const ext = extOf(name);
  for (const [list, label, color] of TYPE_STYLE) if (list.includes(ext)) return { label, color, ext };
  return { label: (ext || 'FILE').toUpperCase().slice(0, 4), color: '#607d8b', ext };
}
/** Text files whose first lines make the preview. */
export const TEXT_PREVIEW_EXTS = ['txt', 'md', 'log', 'ini', 'cfg', 'json', 'xml', 'yaml', 'yml', 'toml', 'csv', 'tsv', 'js', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'rs', 'c', 'h', 'cpp', 'hpp', 'cs', 'java', 'kt', 'go', 'rb', 'php', 'swift', 'sh', 'ps1', 'bat', 'sql', 'css', 'html', 'htm', 'vue', 'rtf'];

export function formatSize(n) {
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

// ── positions ──
/**
 * Boxes for `sizes` [{w,h}] dropped at `at` (slide px; null = slide centre): the first one is centred on
 * the drop point, each next one `step` px lower-right (PowerPoint cascade); every box stays on the slide.
 */
export function cascade(at, sizes, slide = { w: 1280, h: 720 }, step = 30) {
  const c = at || { x: slide.w / 2, y: slide.h / 2 };
  return sizes.map((s, i) => {
    const w = s.w, h = s.h;
    let x = c.x - w / 2 + i * step, y = c.y - h / 2 + i * step;
    x = Math.max(0, Math.min(slide.w - w, x)); y = Math.max(0, Math.min(slide.h - h, y));
    if (w > slide.w) x = (slide.w - w) / 2;
    if (h > slide.h) y = (slide.h - h) / 2;
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  });
}
/** A picture's size on the slide: natural size, made smaller (never larger) to fit `frac` of the slide. */
export function fitSize(natW, natH, slide = { w: 1280, h: 720 }, frac = 0.8) {
  let w = natW || 640, h = natH || 480;
  const k = Math.min(1, (slide.w * frac) / w, (slide.h * frac) / h);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}
/** Crop fractions that make a picture of natW × natH fill a box of w × h (centre crop). */
export function fillCrop(natW, natH, w, h) {
  const ar = natW / natH, br = w / h;
  if (!isFinite(ar) || !isFinite(br)) return { l: 0, t: 0, r: 0, b: 0 };
  if (ar > br) { const keep = br / ar; return { l: (1 - keep) / 2, r: (1 - keep) / 2, t: 0, b: 0 }; }
  const keep = ar / br; return { t: (1 - keep) / 2, b: (1 - keep) / 2, l: 0, r: 0 };
}

// ── tables ──
/** CSV / TSV text → rows of strings (RFC 4180 quotes, CRLF, a BOM; `sep` null = guess , ; or tab). */
export function parseDelimited(text, sep = null) {
  const s = String(text || '').replace(/^﻿/, '');
  if (!sep) {
    const first = s.split(/\r?\n/, 1)[0] || '';
    const count = (ch) => first.split(ch).length - 1;
    sep = count('\t') > Math.max(count(','), count(';')) ? '\t' : count(';') > count(',') ? ';' : ',';
  }
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') { q = true; continue; }
    if (ch === sep) { row.push(cell); cell = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return squareRows(rows.filter((r) => r.some((c) => c.trim() !== '')));
}
export function squareRows(rows) {
  const n = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => { const c = r.map((x) => String(x ?? '')); while (c.length < n) c.push(''); return c; });
}

const unxml = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, '&');
/** Column letters → 0-based index ('A' → 0, 'AB' → 27). */
export const colIndex = (letters) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** The sheets of an .xlsx: [{ name, path }] in workbook order. `files`: Map(name → Uint8Array). */
export function xlsxSheets(files) {
  const dec = new TextDecoder();
  const wb = files.get('xl/workbook.xml') ? dec.decode(files.get('xl/workbook.xml')) : '';
  const rels = files.get('xl/_rels/workbook.xml.rels') ? dec.decode(files.get('xl/_rels/workbook.xml.rels')) : '';
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/Id="([^"]+)"/.exec(m[0])?.[1], /Target="([^"]+)"/.exec(m[0])?.[1]]));
  const out = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unxml(/name="([^"]*)"/.exec(m[0])?.[1] || `Sheet${out.length + 1}`);
    const rid = /r:id="([^"]+)"/.exec(m[0])?.[1] || /\bid="([^"]+)"/.exec(m[0])?.[1];
    let p = target.get(rid) || `worksheets/sheet${out.length + 1}.xml`;
    p = p.startsWith('/') ? p.slice(1) : `xl/${p}`;
    out.push({ name, path: p.replace(/\/\.\//g, '/') });
  }
  if (!out.length) for (const k of files.keys()) if (/^xl\/worksheets\/sheet\d+\.xml$/.test(k)) out.push({ name: k.replace(/^.*\/|\.xml$/g, ''), path: k });
  return out;
}

/** One sheet of an .xlsx → rows of display strings (shared / inline strings, numbers, booleans; at most `maxRows` × `maxCols`). */
export function xlsxRows(files, sheetPath, { maxRows = 60, maxCols = 20 } = {}) {
  const dec = new TextDecoder();
  const sst = [];
  if (files.get('xl/sharedStrings.xml')) {
    for (const si of dec.decode(files.get('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      sst.push([...si[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => unxml(x[1])).join(''));
    }
  }
  const xml = files.get(sheetPath) ? dec.decode(files.get(sheetPath)) : '';
  const grid = [];
  let maxC = -1;
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = (+(/\br="(\d+)"/.exec(rm[1])?.[1]) || grid.length + 1) - 1;
    if (r >= maxRows) break;
    const cells = [];
    let ci = 0;
    for (const cm of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+)\d+"/.exec(cm[1])?.[1];
      const c = ref ? colIndex(ref) : ci;
      ci = c + 1;
      if (c >= maxCols) continue;
      const type = /\bt="([^"]+)"/.exec(cm[1])?.[1] || 'n';
      const body = cm[2] || '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text = '';
      if (type === 's') text = sst[+v] ?? '';
      else if (type === 'inlineStr') text = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => unxml(x[1])).join('');
      else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
      else if (v != null) { const n = Number(v); text = type === 'n' && isFinite(n) ? String(Math.round(n * 1e10) / 1e10) : unxml(v); }
      cells[c] = text;
      if (text !== '') maxC = Math.max(maxC, c);
    }
    grid[r] = cells;
  }
  const rows = [];
  for (let r = 0; r < grid.length; r++) rows.push(Array.from({ length: maxC + 1 }, (_, c) => (grid[r] || [])[c] ?? ''));
  // trim empty rows at both ends
  while (rows.length && rows[0].every((x) => x === '')) rows.shift();
  while (rows.length && rows.at(-1).every((x) => x === '')) rows.pop();
  return rows;
}

const isNum = (s) => /^\s*[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?%?\s*$/.test(String(s)) && /\d/.test(String(s));
export const toNum = (s) => Number(String(s).replace(/[,%\s]/g, ''));
/** Rows that can become a chart: header row + first column categories + numeric columns. null when not. */
export function chartFromRows(rows, kind = 'column') {
  if (rows.length < 2 || rows[0].length < 2) return null;
  const head = rows[0], body = rows.slice(1);
  const numCols = [];
  for (let c = 1; c < head.length; c++) if (body.every((r) => r[c] === '' || isNum(r[c])) && body.some((r) => isNum(r[c]))) numCols.push(c);
  if (!numCols.length) return null;
  return {
    kind, title: '', legend: numCols.length > 1 ? 'bottom' : 'none', labels: false, stacked: false, gridlines: true,
    categories: body.map((r) => r[0]),
    series: numCols.map((c) => ({ name: head[c] || `Series ${c}`, values: body.map((r) => (isNum(r[c]) ? toNum(r[c]) : 0)) })),
  };
}

// ── web drags ──
/** text/uri-list → URLs (comments and blank lines dropped). */
export function parseUriList(text) {
  return String(text || '').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
}
export const IMAGE_URL_RE = /\.(png|apng|jpe?g|jfif|gif|webp|avif|bmp|ico|svg|tiff?|heic|heif|jxl)(?:[?#]|$)/i;
/**
 * A text/html drag from a web page → { images: [url], links: [{ href, text }], text }.
 * Relative URLs are resolved against `base` (the page's URL when known).
 */
export function parseHtmlDrop(html, base = '') {
  const s = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  const abs = (u) => { u = unxml(u).trim(); try { return base ? new URL(u, base).href : u; } catch { return u; } };
  const attr = (tag, name) => { const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? (m[2] ?? m[3] ?? m[4]) : null; };
  const images = [];
  for (const m of s.matchAll(/<img\b[^>]*>/gi)) {
    let src = attr(m[0], 'src');
    const srcset = attr(m[0], 'srcset');
    if (srcset) { const best = srcset.split(',').map((x) => x.trim().split(/\s+/)).sort((a, b) => parseFloat(b[1] || '1') - parseFloat(a[1] || '1'))[0]; if (best?.[0]) src = best[0]; }
    if (src) images.push(abs(src));
  }
  const links = [];
  for (const m of s.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attr(m[1], 'href');
    const text = unxml(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (href && !/^javascript:/i.test(href)) links.push({ href: abs(href), text: text || abs(href) });
  }
  const text = unxml(s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|tr)>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t\f\v ]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  return { images: [...new Set(images)], links, text };
}

/** data: URL → { mime, bytes } (null for anything else). */
export function dataUrlBytes(url) {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(String(url || ''));
  if (!m) return null;
  const mime = m[1] || 'text/plain';
  if (/;base64/i.test(m[2])) {
    const bin = typeof atob === 'function' ? atob(m[3]) : Buffer.from(m[3], 'base64').toString('binary');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return { mime, bytes: out };
  }
  return { mime, bytes: new TextEncoder().encode(decodeURIComponent(m[3])) };
}
/** A file name for bytes fetched from `url` with content type `mime`. */
export function nameFromUrl(url, mime = '') {
  let n = '';
  try { n = decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch { /* */ }
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/tiff': 'tif', 'image/x-icon': 'ico', 'image/heic': 'heic' }[String(mime).split(';')[0]];
  if (!n || !/\.[a-z0-9]{2,5}$/i.test(n)) n = `${n || 'image'}${ext ? `.${ext}` : ''}`;
  return n.replace(/[\\/:*?"<>|]+/g, '_');
}
