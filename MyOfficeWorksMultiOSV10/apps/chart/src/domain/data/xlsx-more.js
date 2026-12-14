// The parts of an .xlsx file beyond cells for the data editor's sheets, both ways: outline levels of rows and
// columns, the sheet tab colour, sparklines (the x14 extension), pictures and shapes (a drawing part with its
// media), print area and print titles (defined names). Pure: no DOM (data URLs decoded with atob / btoa).
import { columnLetter } from './table.js';
import { attr, childrenNamed, findAll, findFirst, parseXml, textOf } from './xml.js';

const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const EMU = 9525; // per pixel
export const quoteSheet = (name) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${String(name).replace(/'/g, "''")}'`);

// ───────────────────────── outline

/** Each line's outline level from groups [[a, b], …] (0: none). */
export function outlineLevels(groups = []) {
  const out = new Map();
  for (const [a, b] of groups) for (let i = a; i <= b; i++) out.set(i, Math.min(7, (out.get(i) ?? 0) + 1));
  return out;
}
/** Groups [[a, b], …] back from levels (index → level): the runs at each level. */
export function groupsFromLevels(levels) {
  const max = Math.max(0, ...levels.values());
  const keys = [...levels.keys()].sort((x, y) => x - y);
  const out = [];
  for (let L = 1; L <= max; L++) {
    let start = null;
    let prev = null;
    for (const k of keys) {
      if ((levels.get(k) ?? 0) < L) { if (start != null) out.push([start, prev]); start = null; continue; }
      if (start != null && k === prev + 1) { prev = k; continue; }
      if (start != null) out.push([start, prev]);
      start = k;
      prev = k;
    }
    if (start != null) out.push([start, prev]);
  }
  return out;
}

// ───────────────────────── tab colour

const argb = (hex) => (/^#[0-9a-f]{6}$/i.test(hex ?? '') ? `FF${hex.slice(1).toUpperCase()}` : null);
/** The sheet's properties: tab colour, fit to page, and the code name macros know it by. */
export const sheetPrXml = (color, extra = '', codeName = null) => (argb(color) || extra || codeName ? `<sheetPr${codeName ? ` codeName="${codeName}"` : ''}>${argb(color) ? `<tabColor rgb="${argb(color)}"/>` : ''}${extra}</sheetPr>` : '');
export function readTabColor(xml) {
  const tc = findFirst(findFirst(xml, 'sheetPr') ?? {}, 'tabColor');
  const rgb = String(attr(tc, 'rgb') ?? '');
  return /^[0-9a-f]{8}$/i.test(rgb) ? `#${rgb.slice(2).toLowerCase()}` : null;
}

// ───────────────────────── sparklines

const SPARK_XLSX = { line: null, column: 'column', winloss: 'stacked' };
/** The worksheet's extLst with its sparkline groups (one group per type and colour), or ''. */
export function sparklineExt(sparks, sheetName) {
  const groups = new Map();
  for (const [key, sp] of Object.entries(sparks ?? {})) {
    const [r, c] = key.split(',').map(Number);
    const g = `${sp.type}|${sp.color ?? ''}`;
    if (!groups.has(g)) groups.set(g, { type: sp.type, color: sp.color, items: [] });
    const src = String(sp.src).includes('!') ? sp.src : `${quoteSheet(sheetName)}!${sp.src}`;
    groups.get(g).items.push(`<x14:sparkline><xm:f>${xmlEsc(src)}</xm:f><xm:sqref>${columnLetter(c)}${r + 1}</xm:sqref></x14:sparkline>`);
  }
  if (!groups.size) return '';
  const body = [...groups.values()].map((g) => `<x14:sparklineGroup displayEmptyCellsAs="gap"${SPARK_XLSX[g.type] ? ` type="${SPARK_XLSX[g.type]}"` : ''}${g.type === 'line' ? ' high="1" low="1"' : ' negative="1"'}><x14:colorSeries rgb="${argb(g.color) ?? 'FF4472C4'}"/><x14:colorNegative rgb="FFD23B3B"/><x14:colorHigh rgb="${argb(g.color) ?? 'FF4472C4'}"/><x14:colorLow rgb="FFD23B3B"/><x14:sparklines>${g.items.join('')}</x14:sparklines></x14:sparklineGroup>`).join('');
  return `<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:sparklineGroups xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">${body}</x14:sparklineGroups></ext></extLst>`;
}
/** Sparklines of a worksheet at the file's positions: [{ r, c, src, type, color }]. */
export function readSparklines(xml) {
  const out = [];
  for (const g of findAll(xml, 'sparklineGroup')) {
    const t = attr(g, 'type');
    const type = t === 'column' ? 'column' : t === 'stacked' ? 'winloss' : 'line';
    const rgb = String(attr(findFirst(g, 'colorSeries'), 'rgb') ?? '');
    const color = /^[0-9a-f]{8}$/i.test(rgb) && rgb.toUpperCase() !== 'FF4472C4' ? `#${rgb.slice(2).toLowerCase()}` : null;
    for (const sp of findAll(g, 'sparkline')) {
      const src = textOf(findFirst(sp, 'f') ?? {}).trim();
      const m = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(textOf(findFirst(sp, 'sqref') ?? {}).trim());
      if (src && m) out.push({ r: Number(m[2]) - 1, c: colIndex(m[1]), src, type, color });
    }
  }
  return out;
}
const colIndex = (letters) => { let n = 0; for (const ch of String(letters).toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

// ───────────────────────── print area and titles

/** The defined names for a sheet's print area and titles (index i in the workbook). */
export function printNames(sheet, name, i) {
  const q = quoteSheet(name);
  const out = [];
  const a = sheet?.printArea;
  if (a) out.push(`<definedName name="_xlnm.Print_Area" localSheetId="${i}">${xmlEsc(`${q}!$${columnLetter(a.c0)}$${a.r0 + 1}:$${columnLetter(a.c1)}$${a.r1 + 1}`)}</definedName>`);
  const pt = sheet?.printTitles;
  if (pt?.rows || pt?.cols) {
    const parts = [];
    if (pt.cols) parts.push(`${q}!$${columnLetter(pt.cols[0])}:$${columnLetter(pt.cols[1])}`);
    if (pt.rows) parts.push(`${q}!$${pt.rows[0] + 1}:$${pt.rows[1] + 1}`);
    out.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xmlEsc(parts.join(','))}</definedName>`);
  }
  return out;
}
/** Print area (a box) and titles ({ rows, cols }) of sheet i from the workbook's defined names, file positions. */
export function readPrintNames(definedNames, i) {
  const out = { printArea: null, printTitles: null };
  for (const d of definedNames) {
    const name = String(attr(d, 'name') ?? '');
    if (Number(attr(d, 'localSheetId')) !== i) continue;
    const body = textOf(d).trim();
    const refs = body.split(',').map((x) => x.slice(x.lastIndexOf('!') + 1).replace(/\$/g, ''));
    if (name === '_xlnm.Print_Area') {
      const m = /^([A-Z]{1,3})(\d+):([A-Z]{1,3})(\d+)$/i.exec(refs[0] ?? '');
      if (m) out.printArea = { r0: Number(m[2]) - 1, c0: colIndex(m[1]), r1: Number(m[4]) - 1, c1: colIndex(m[3]) };
    } else if (name === '_xlnm.Print_Titles') {
      const t = { rows: null, cols: null };
      for (const ref of refs) {
        let m = /^(\d+):(\d+)$/.exec(ref);
        if (m) { t.rows = [Number(m[1]) - 1, Number(m[2]) - 1]; continue; }
        m = /^([A-Z]{1,3}):([A-Z]{1,3})$/i.exec(ref);
        if (m) t.cols = [colIndex(m[1]), colIndex(m[2])];
      }
      if (t.rows || t.cols) out.printTitles = t;
    }
  }
  return out;
}

// ───────────────────────── pictures and shapes

const IMAGE_TYPES = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };
const PRESET = { rect: 'rect', roundRect: 'roundRect', ellipse: 'ellipse', arrow: 'line', line: 'line', text: 'rect' };
function dataUrlBytes(src) {
  const m = /^data:image\/(png|jpe?g|gif|bmp);base64,(.*)$/i.exec(String(src ?? ''));
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { ext: m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase(), bytes };
}
const hex6 = (c, fallback) => (/^#[0-9a-f]{6}$/i.test(c ?? '') ? c.slice(1).toUpperCase() : fallback);

/**
 * The drawing part of a sheet's pictures and shapes: { xml, rels: [target], media: [{ name, data, ext }] }, or null.
 * `n` numbers the media files across the workbook (first free number).
 */
export function drawingPart(objects, n = 1) {
  if (!objects?.length) return null;
  const rels = [];
  const media = [];
  let id = 2;
  const anchors = objects.map((o) => {
    const from = `<xdr:from><xdr:col>${o.c}</xdr:col><xdr:colOff>${Math.round((o.dx ?? 0) * EMU)}</xdr:colOff><xdr:row>${o.r}</xdr:row><xdr:rowOff>${Math.round((o.dy ?? 0) * EMU)}</xdr:rowOff></xdr:from>`;
    const cx = Math.round(o.w * EMU);
    const cy = Math.round(o.h * EMU);
    const xfrm = (flip = '') => `<a:xfrm${flip}><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
    let body;
    if (o.kind === 'image') {
      const img = dataUrlBytes(o.src);
      if (!img) return '';
      const name = `image${n + media.length}.${img.ext}`;
      media.push({ name: `xl/media/${name}`, data: img.bytes, ext: img.ext });
      rels.push({ type: 'image', target: `../media/${name}` });
      body = `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id++}" name="Picture ${id}" descr="${xmlEsc(o.alt ?? '')}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${rels.length}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr>${xfrm()}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;
    } else {
      const lineLike = o.kind === 'line' || o.kind === 'arrow';
      const fill = lineLike ? '<a:noFill/>' : `<a:solidFill><a:srgbClr val="${hex6(o.fill, o.kind === 'text' ? 'FFFFFF' : 'DAE3F3')}"/></a:solidFill>`;
      const ln = `<a:ln w="${o.kind === 'text' ? 9525 : 19050}"><a:solidFill><a:srgbClr val="${hex6(o.stroke, o.kind === 'text' ? 'A6A6A6' : '2F5597')}"/></a:solidFill>${o.kind === 'arrow' ? '<a:tailEnd type="triangle"/>' : ''}</a:ln>`;
      const text = o.text ? `<xdr:txBody><a:bodyPr anchor="ctr" rtlCol="0"/><a:lstStyle/>${String(o.text).split('\n').map((line) => `<a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="1100"><a:solidFill><a:srgbClr val="1F2328"/></a:solidFill></a:rPr><a:t>${xmlEsc(line)}</a:t></a:r></a:p>`).join('')}</xdr:txBody>` : '';
      body = `<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${id++}" name="${o.kind === 'text' ? 'TextBox' : 'Shape'} ${id}"/><xdr:cNvSpPr${o.kind === 'text' ? ' txBox="1"' : ''}/></xdr:nvSpPr><xdr:spPr>${xfrm(o.kind === 'line' ? ' flipV="1"' : '')}<a:prstGeom prst="${PRESET[o.kind]}"><a:avLst/></a:prstGeom>${fill}${ln}</xdr:spPr>${text}</xdr:sp>`;
    }
    return `<xdr:oneCellAnchor>${from}<xdr:ext cx="${cx}" cy="${cy}"/>${body}<xdr:clientData/></xdr:oneCellAnchor>`;
  }).filter(Boolean);
  if (!anchors.length) return null;
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors.join('')}</xdr:wsDr>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map((x, k) => `<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${x.target}"/>`).join('')}</Relationships>`;
  return { xml, relsXml: rels.length ? relsXml : null, media };
}
export const IMAGE_CONTENT_TYPES = IMAGE_TYPES;

const relsOf = (files, path, zipText) => {
  const relPath = path.replace(/([^/]+)$/, '_rels/$1.rels');
  return Object.fromEntries(findAll(parseXml(zipText(files, relPath) ?? ''), 'Relationship').map((r) => [attr(r, 'Id'), { target: attr(r, 'Target'), type: String(attr(r, 'Type') ?? '') }]));
};
const resolve = (base, target) => {
  if (String(target).startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const p of String(target).split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p); }
  return parts.join('/');
};
function bytesToDataUrl(bytes, ext) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${IMAGE_TYPES[ext] ?? 'image/png'};base64,${btoa(bin)}`;
}

/** Pictures and shapes of a worksheet (file positions): [{ kind, r, c, dx, dy, w, h, src?, alt?, text?, fill? }]. */
export function readDrawing(files, sheetPath, zipText) {
  const rels = relsOf(files, sheetPath, zipText);
  const drawing = Object.values(rels).find((x) => x.type.endsWith('/drawing'));
  if (!drawing) return [];
  const path = resolve(sheetPath, drawing.target);
  const xml = parseXml(zipText(files, path) ?? '');
  const media = relsOf(files, path, zipText);
  const out = [];
  const num = (node, name) => Number(textOf(findFirst(node, name) ?? {})) || 0;
  for (const anchor of [...findAll(xml, 'oneCellAnchor'), ...findAll(xml, 'twoCellAnchor'), ...findAll(xml, 'absoluteAnchor')]) {
    const from = findFirst(anchor, 'from');
    const ext = childrenNamed(anchor, 'ext')[0] ?? findFirst(findFirst(anchor, 'xfrm') ?? {}, 'ext');
    const w = Math.max(8, Math.round(Number(attr(ext, 'cx') ?? 0) / EMU) || 120);
    const h = Math.max(8, Math.round(Number(attr(ext, 'cy') ?? 0) / EMU) || 72);
    const base = { r: from ? num(from, 'row') : 0, c: from ? num(from, 'col') : 0, dx: from ? Math.round(num(from, 'colOff') / EMU) : 0, dy: from ? Math.round(num(from, 'rowOff') / EMU) : 0, w, h };
    const pic = findFirst(anchor, 'pic');
    if (pic) {
      const rel = media[attr(findFirst(pic, 'blip'), 'embed')];
      const file = rel ? resolve(path, rel.target) : null;
      const ext2 = String(file ?? '').split('.').pop().toLowerCase().replace('jpg', 'jpeg');
      if (file && files.has(file) && IMAGE_TYPES[ext2]) out.push({ kind: 'image', ...base, src: bytesToDataUrl(files.get(file), ext2), ...(attr(findFirst(pic, 'cNvPr'), 'descr') ? { alt: String(attr(findFirst(pic, 'cNvPr'), 'descr')) } : {}) });
      continue;
    }
    const sp = findFirst(anchor, 'sp') ?? findFirst(anchor, 'cxnSp');
    if (!sp) continue;
    const prst = attr(findFirst(sp, 'prstGeom'), 'prst') ?? 'rect';
    const textBox = ['1', 'true'].includes(String(attr(findFirst(sp, 'cNvSpPr'), 'txBox') ?? ''));
    const arrowEnd = findFirst(findFirst(sp, 'ln') ?? {}, 'tailEnd') ?? findFirst(findFirst(sp, 'ln') ?? {}, 'headEnd');
    const kind = textBox ? 'text' : prst === 'roundRect' ? 'roundRect' : prst === 'ellipse' ? 'ellipse' : prst === 'rightArrow' ? 'arrow'
      : ['line', 'straightConnector1'].includes(prst) ? (arrowEnd && attr(arrowEnd, 'type') && attr(arrowEnd, 'type') !== 'none' ? 'arrow' : 'line') : 'rect';
    const text = findAll(sp, 'p').map((p) => findAll(p, 't').map(textOf).join('')).join('\n').trim();
    const spPr = findFirst(sp, 'spPr');
    const solid = spPr ? childrenNamed(spPr, 'solidFill')[0] : null;
    const fill = solid ? attr(findFirst(solid, 'srgbClr'), 'val') : null;
    out.push({ kind, ...base, ...(text ? { text } : {}), ...(fill && kind !== 'line' && kind !== 'arrow' ? { fill: `#${String(fill).toLowerCase()}` } : {}) });
  }
  return out;
}

// ───────────────────────── page setup, manual page breaks, comments

const PAPER_CODES = { Letter: 1, Tabloid: 3, Legal: 5, A3: 8, A4: 9, A5: 11, B5: 13 };
const PAPER_NAMES = Object.fromEntries(Object.entries(PAPER_CODES).map(([k, v]) => [v, k]));
const MM_PER_INCH = 25.4;
const round = (x, k = 1000) => Math.round(x * k) / k;
/** A header or footer's three parts in the file's code form (&L…&C…&R…). */
export const hfCode = (part) => ['left', 'center', 'right'].map((k, i) => (part?.[k] ? `&${'LCR'[i]}${String(part[k])}` : '')).join('');
/** The three parts of a header or footer code (&L / &C / &R sections; text before any section is centred). */
export function hfParts(code) {
  const out = { left: '', center: '', right: '' };
  let at = 'center';
  let buf = '';
  const s = String(code ?? '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '&' && 'LCR'.includes(s[i + 1] ?? '')) { out[at] += buf; buf = ''; at = { L: 'left', C: 'center', R: 'right' }[s[i + 1]]; i++; continue; }
    buf += s[i];
  }
  out[at] += buf;
  return out;
}
/** printOptions, pageMargins, pageSetup, headerFooter, rowBreaks and colBreaks of a sheet ('' when it has none). */
export function pageSetupXml(sheet) {
  const p = sheet?.pageSetup;
  const b = sheet?.pageBreaks;
  let out = '';
  if (p) {
    const m = p.margins ?? {};
    const inch = (k, d) => round((Number.isFinite(Number(m[k])) ? Number(m[k]) : d) / MM_PER_INCH, 10000);
    if (p.gridlines || p.headings || p.centerH || p.centerV) out += `<printOptions${p.centerH ? ' horizontalCentered="1"' : ''}${p.centerV ? ' verticalCentered="1"' : ''}${p.headings ? ' headings="1"' : ''}${p.gridlines ? ' gridLines="1"' : ''}/>`;
    out += `<pageMargins left="${inch('left', 17.8)}" right="${inch('right', 17.8)}" top="${inch('top', 19.1)}" bottom="${inch('bottom', 19.1)}" header="${inch('header', 7.6)}" footer="${inch('footer', 7.6)}"/>`;
    const fit = p.fitW != null || p.fitH != null;
    out += `<pageSetup paperSize="${PAPER_CODES[p.paper] ?? 9}"${!fit && p.scale ? ` scale="${Math.round(p.scale)}"` : ''}${p.firstNumber && p.firstNumber !== 1 ? ` firstPageNumber="${Math.round(p.firstNumber)}" useFirstPageNumber="1"` : ''}${fit ? ` fitToWidth="${Math.round(p.fitW ?? 1)}" fitToHeight="${Math.round(p.fitH ?? 0)}"` : ''}${p.order === 'over' ? ' pageOrder="overThenDown"' : ''} orientation="${p.orientation === 'landscape' ? 'landscape' : 'portrait'}"/>`;
    if (p.header || p.footer) out += `<headerFooter>${p.header ? `<oddHeader>${xmlEsc(hfCode(p.header))}</oddHeader>` : ''}${p.footer ? `<oddFooter>${xmlEsc(hfCode(p.footer))}</oddFooter>` : ''}</headerFooter>`;
  }
  const brk = (tag, list, max) => (list?.length ? `<${tag} count="${list.length}" manualBreakCount="${list.length}">${[...list].sort((x, y) => x - y).map((n) => `<brk id="${n}" max="${max}" man="1"/>`).join('')}</${tag}>` : '');
  out += brk('rowBreaks', b?.rows, 16383) + brk('colBreaks', b?.cols, 1048575);
  return out;
}
/** Fit-to-pages is on in the file only when the sheet's properties say so. */
export function readPageSetup(xml) {
  const out = {};
  const po = findFirst(xml, 'printOptions');
  const pm = findFirst(xml, 'pageMargins');
  const ps = findFirst(xml, 'pageSetup');
  const hf = findFirst(xml, 'headerFooter');
  const on = (n, k) => ['1', 'true'].includes(attr(n, k));
  if (pm || ps || hf || po) {
    const p = {};
    if (pm) p.margins = Object.fromEntries(['left', 'right', 'top', 'bottom', 'header', 'footer'].filter((k) => attr(pm, k) != null).map((k) => [k, round(Number(attr(pm, k)) * MM_PER_INCH, 10)]));
    if (ps) {
      if (PAPER_NAMES[Number(attr(ps, 'paperSize'))]) p.paper = PAPER_NAMES[Number(attr(ps, 'paperSize'))];
      if (attr(ps, 'orientation') === 'landscape') p.orientation = 'landscape';
      if (attr(ps, 'scale')) p.scale = Number(attr(ps, 'scale'));
      if (on(ps, 'useFirstPageNumber') && attr(ps, 'firstPageNumber')) p.firstNumber = Number(attr(ps, 'firstPageNumber'));
      if (attr(ps, 'pageOrder') === 'overThenDown') p.order = 'over';
      const fitOn = findAll(xml, 'pageSetUpPr').some((n) => on(n, 'fitToPage'));
      if (fitOn) { p.fitW = attr(ps, 'fitToWidth') != null ? Number(attr(ps, 'fitToWidth')) : 1; p.fitH = attr(ps, 'fitToHeight') != null ? Number(attr(ps, 'fitToHeight')) : 1; }
    }
    if (po) { if (on(po, 'gridLines')) p.gridlines = true; if (on(po, 'headings')) p.headings = true; if (on(po, 'horizontalCentered')) p.centerH = true; if (on(po, 'verticalCentered')) p.centerV = true; }
    if (hf) {
      const h = findFirst(hf, 'oddHeader'); const f = findFirst(hf, 'oddFooter');
      if (h) p.header = hfParts(textOf(h)); if (f) p.footer = hfParts(textOf(f));
    }
    out.pageSetup = p;
  }
  const ids = (tag) => { const n = findFirst(xml, tag); return n ? findAll(n, 'brk').map((x) => Number(attr(x, 'id'))).filter((x) => Number.isInteger(x) && x > 0) : []; };
  const rows = ids('rowBreaks'); const cols = ids('colBreaks');
  if (rows.length || cols.length) out.pageBreaks = { rows, cols };
  return out;
}
/** The sheet properties element that turns fit-to-pages on ('' when not needed). */
export const fitToPageXml = (sheet) => (sheet?.pageSetup && (sheet.pageSetup.fitW != null || sheet.pageSetup.fitH != null) ? '<pageSetUpPr fitToPage="1"/>' : '');

/** The author name that marks a comment holding a conversation (one "author: text" line per message). */
export const THREAD_AUTHOR = '#thread';
/** Notes and comment threads as a comments part and its legacy drawing; null when the sheet has none. */
export function commentsPart(sheet, n = 1) {
  const items = [];
  for (const [key, text] of Object.entries(sheet?.notes ?? {})) { const [r, c] = key.split(',').map(Number); if (Number.isInteger(r) && Number.isInteger(c) && String(text ?? '').trim()) items.push({ r, c, author: '', text: String(text) }); }
  for (const [key, list] of Object.entries(sheet?.threads ?? {})) {
    const [r, c] = key.split(',').map(Number);
    if (!Number.isInteger(r) || !Number.isInteger(c) || !list?.length || items.some((x) => x.r === r && x.c === c)) continue;
    items.push({ r, c, author: THREAD_AUTHOR, text: `${list[0]?.resolved ? '[resolved]\n' : ''}${list.map((m) => `${String(m.author || '?').replace(/[:\n]/g, ' ')}: ${String(m.text).replace(/\n/g, ' ')}`).join('\n')}` });
  }
  if (!items.length) return null;
  items.sort((a, b) => a.r - b.r || a.c - b.c);
  const authors = [...new Set(items.map((x) => x.author))];
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors>${authors.map((a) => `<author>${xmlEsc(a)}</author>`).join('')}</authors><commentList>${items.map((x) => `<comment ref="${columnLetter(x.c)}${x.r + 1}" authorId="${authors.indexOf(x.author)}"><text><t xml:space="preserve">${xmlEsc(x.text)}</t></text></comment>`).join('')}</commentList></comments>`;
  const shape = (x, k) => `<v:shape id="_x0000_s${1024 * n + k + 1}" type="#_x0000_t202" style="position:absolute;margin-left:59.25pt;margin-top:1.5pt;width:144pt;height:72pt;z-index:${k + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${x.c + 1}, 15, ${x.r}, 2, ${x.c + 3}, 15, ${x.r + 4}, 16</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${x.r}</x:Row><x:Column>${x.c}</x:Column></x:ClientData></v:shape>`;
  const vml = `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${n}"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>${items.map(shape).join('')}</xml>`;
  return { xml, vml, count: items.length };
}
/** The notes and comment threads of a sheet's comments part (through the sheet's relationships). */
export function readComments(files, sheetPath, zipText) {
  const relPath = sheetPath.replace(/([^/]+)$/, '_rels/$1.rels');
  const rel = findAll(parseXml(zipText(files, relPath) ?? ''), 'Relationship').find((r) => /\/comments$/.test(String(attr(r, 'Type') ?? '')));
  if (!rel) return { notes: {}, threads: {} };
  const dir = sheetPath.replace(/[^/]+$/, '');
  const target = String(attr(rel, 'Target'));
  const path = target.startsWith('/') ? target.slice(1) : (() => { const parts = (dir + target).split('/'); const out = []; for (const p of parts) { if (p === '..') out.pop(); else if (p !== '.') out.push(p); } return out.join('/'); })();
  const doc = parseXml(zipText(files, path) ?? '');
  const authors = findAll(doc, 'author').map((a) => textOf(a));
  const notes = {}; const threads = {};
  let id = 0;
  for (const cm of findAll(doc, 'comment')) {
    const m = /^([A-Z]{1,3})(\d+)$/i.exec(String(attr(cm, 'ref') ?? ''));
    if (!m) continue;
    let c = 0; for (const ch of m[1].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
    const key = `${Number(m[2]) - 1},${c - 1}`;
    // Line breaks and spaces of a comment are its own: the raw text, not the tidied one.
    const raw = (n) => (n?.text != null ? n.text : (n?.children ?? []).map(raw).join(''));
    const text = findAll(cm, 't').map(raw).join('').replace(/\r\n?/g, '\n');
    if (authors[Number(attr(cm, 'authorId'))] === THREAD_AUTHOR) {
      const lines = text.split('\n');
      const resolved = lines[0] === '[resolved]';
      threads[key] = lines.slice(resolved ? 1 : 0).filter(Boolean).map((line, k) => { const i = line.indexOf(': '); id += 1; return { id: `m${id}`, author: i > 0 ? line.slice(0, i) : '', text: i > 0 ? line.slice(i + 2) : line, at: new Date(0).toISOString(), ...(resolved && k === 0 ? { resolved: true } : {}) }; });
    } else notes[key] = text;
  }
  return { notes, threads };
}
