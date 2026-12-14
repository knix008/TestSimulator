// Print settings and page-setup math (package print). DOM-free, so the unit tests import it directly.
//
// Every length is in millimetres. A *sheet* is one side of paper that comes out of the printer; a
// *page* is one logical page (a slide page, a notes page, a handout page, an outline page). With
// pages per sheet (n-up) 1, page = sheet; otherwise n pages are shrunk onto every sheet.

export const MM_PER_IN = 25.4;
export const PX_PER_MM = 96 / MM_PER_IN;

/** Paper sizes, portrait (w ≤ h), mm. 'slide' (the slide's own size) and 'custom' are computed. */
export const PAPERS = {
  a3: { w: 297, h: 420, label: 'A3' },
  a4: { w: 210, h: 297, label: 'A4' },
  a5: { w: 148, h: 210, label: 'A5' },
  b4: { w: 250, h: 353, label: 'B4 (ISO)' },
  b5: { w: 176, h: 250, label: 'B5 (ISO)' },
  jisB4: { w: 257, h: 364, label: 'B4 (JIS)' },
  jisB5: { w: 182, h: 257, label: 'B5 (JIS)' },
  letter: { w: 215.9, h: 279.4, label: 'Letter' },
  legal: { w: 215.9, h: 355.6, label: 'Legal' },
  tabloid: { w: 279.4, h: 431.8, label: 'Tabloid' },
  executive: { w: 184.15, h: 266.7, label: 'Executive' },
};
export const PAPER_IDS = [...Object.keys(PAPERS), 'slide', 'custom'];

/** Margin presets (mm, all four sides). */
export const MARGIN_PRESETS = { normal: 12.7, narrow: 6.35, wide: 25.4, none: 0 };
export const HANDOUTS = [1, 2, 3, 4, 6, 9];
export const NUP = [1, 2, 4, 6, 9, 16];
export const PAGE_NUM_POS = ['br', 'bc', 'bl', 'tr', 'tc', 'tl'];
export const DATE_FORMATS = ['short', 'long', 'iso', 'ymd', 'mdy', 'dmy', 'datetime'];
export const WHAT = ['slides', 'notes', 'handouts', 'outline'];
/** Space taken by a header or footer line inside the margins (mm). */
export const HF_BAND = 7;

export const DEFAULT_SETUP = Object.freeze({
  // printer
  printer: '', copies: 1, collate: true, duplex: 'none',
  // pages
  range: 'all', rangeText: '', show: '', hidden: false, reverse: false,
  // layout
  what: 'slides', perPage: 6, handoutOrder: 'horizontal', placement: 'center', notesFont: 12, outlineLevel: 'all',
  nup: 1, nupOrder: 'horizontal', frame: false, highQuality: true, comments: false, ink: true,
  color: 'color', background: true,
  // page setup
  paper: 'a4', customW: 210, customH: 297, unit: 'mm', orient: 'landscape',
  margin: 'normal', mTop: 12.7, mBottom: 12.7, mLeft: 12.7, mRight: 12.7, center: true, scaleMode: 'fit', scale: 100,
  // header & footer
  hfDate: true, dateMode: 'auto', dateFormat: 'short', dateFixed: '', pageNum: true, pageNumPos: 'br',
  header: '', footer: '', hfScope: 'handouts', watermark: '',
});

/** Fields that only make sense for the job at hand (never saved). */
const TRANSIENT = ['range', 'rangeText', 'show'];
/** Fields that belong to this computer, not to a document. */
const MACHINE = ['printer', 'duplex'];

const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const oneOf = (v, list, d) => (list.includes(v) ? v : d);

/** A complete, valid setup from anything (missing / bad values → defaults). */
export function normalizeSetup(s = {}) {
  const D = DEFAULT_SETUP;
  const o = { ...D, ...(s && typeof s === 'object' ? s : {}) };
  o.printer = String(o.printer || '');
  o.copies = Math.round(num(o.copies, 1, 999, 1));
  o.collate = !!o.collate;
  o.duplex = oneOf(o.duplex, ['none', 'long', 'short'], 'none');
  o.range = oneOf(o.range, ['all', 'current', 'selection', 'custom', 'show'], 'all');
  o.rangeText = String(o.rangeText || '');
  o.show = String(o.show || '');
  o.hidden = !!o.hidden; o.reverse = !!o.reverse;
  o.what = oneOf(o.what, WHAT, 'slides');
  o.perPage = oneOf(Number(o.perPage), HANDOUTS, 6);
  o.handoutOrder = oneOf(o.handoutOrder, ['horizontal', 'vertical'], 'horizontal');
  o.placement = oneOf(o.placement, ['center', 'top'], 'center');
  o.notesFont = Math.round(num(o.notesFont, 6, 48, 12));
  o.outlineLevel = oneOf(o.outlineLevel, ['all', 'titles'], 'all');
  o.nup = oneOf(Number(o.nup), NUP, 1);
  o.nupOrder = oneOf(o.nupOrder, ['horizontal', 'vertical'], 'horizontal');
  for (const k of ['frame', 'highQuality', 'comments', 'ink', 'background', 'center', 'hfDate', 'pageNum']) o[k] = !!o[k];
  o.color = oneOf(o.color, ['color', 'gray', 'bw'], 'color');
  o.paper = oneOf(o.paper, PAPER_IDS, 'a4');
  o.customW = num(o.customW, 20, 1500, 210);
  o.customH = num(o.customH, 20, 1500, 297);
  o.unit = oneOf(o.unit, ['mm', 'in'], 'mm');
  o.orient = oneOf(o.orient, ['portrait', 'landscape'], 'landscape');
  o.margin = oneOf(o.margin, [...Object.keys(MARGIN_PRESETS), 'custom'], 'normal');
  for (const k of ['mTop', 'mBottom', 'mLeft', 'mRight']) o[k] = num(o[k], 0, 200, 12.7);
  o.scaleMode = oneOf(o.scaleMode, ['fit', 'percent'], 'fit');
  o.scale = Math.round(num(o.scale, 10, 400, 100));
  o.dateMode = oneOf(o.dateMode, ['auto', 'fixed'], 'auto');
  o.dateFormat = oneOf(o.dateFormat, DATE_FORMATS, 'short');
  o.dateFixed = String(o.dateFixed || '');
  o.pageNumPos = oneOf(o.pageNumPos, PAGE_NUM_POS, 'br');
  o.header = String(o.header || ''); o.footer = String(o.footer || ''); o.watermark = String(o.watermark || '');
  o.hfScope = oneOf(o.hfScope, ['handouts', 'all'], 'handouts');
  for (const k of Object.keys(o)) if (!(k in D)) delete o[k];
  return o;
}

/** What "Save as default" keeps in the app settings (everything but the job's own range). */
export function appDefaultOf(s) {
  const o = normalizeSetup(s);
  for (const k of TRANSIENT) delete o[k];
  return o;
}
/** What the document keeps (doc.print): no range, no printer of this computer. */
export function docSetupOf(s) {
  const o = appDefaultOf(s);
  for (const k of MACHINE) delete o[k];
  return o;
}

/**
 * The setup the print window opens with: defaults ← app default ← the document's last used.
 * Without saved settings the paper is turned like the slides.
 */
export function resolveSetup({ appDefault = null, docSaved = null, docPortrait = false } = {}) {
  const base = { ...DEFAULT_SETUP, orient: docPortrait ? 'portrait' : 'landscape' };
  const strip = (o) => { if (!o || typeof o !== 'object') return {}; const c = { ...o }; for (const k of TRANSIENT) delete c[k]; return c; };
  return normalizeSetup({ ...base, ...strip(appDefault), ...strip(docSaved) });
}

/** The same settings? (to save the document's copy only when it changed) */
export function sameSetup(a, b) {
  if (!a || !b) return false;
  const x = docSetupOf(a), y = docSetupOf(b);
  return Object.keys(x).every((k) => x[k] === y[k]);
}

export const toUnit = (mm, unit) => (unit === 'in' ? mm / MM_PER_IN : mm);
export const fromUnit = (v, unit) => (unit === 'in' ? v * MM_PER_IN : v);
/** Rounded for a field: mm to 0.1, inches to 0.01. */
export const showUnit = (mm, unit) => (unit === 'in' ? Math.round((mm / MM_PER_IN) * 100) / 100 : Math.round(mm * 10) / 10);

/** The sheet of paper (mm), orientation applied. docSize: the slide size in px (for 'slide'). */
export function paperMm(setup, docSize = { w: 1280, h: 720 }) {
  let w, h;
  if (setup.paper === 'custom') { w = setup.customW; h = setup.customH; }
  else if (setup.paper === 'slide') { w = docSize.w / PX_PER_MM; h = docSize.h / PX_PER_MM; }
  else ({ w, h } = PAPERS[setup.paper] || PAPERS.a4);
  const land = setup.orient === 'landscape';
  if ((land && w < h) || (!land && w > h)) [w, h] = [h, w];
  return { w, h };
}

/** Margins (mm), never so wide that less than a quarter of the paper is left. */
export function marginsMm(setup, paper) {
  const m = setup.margin === 'custom'
    ? { top: setup.mTop, bottom: setup.mBottom, left: setup.mLeft, right: setup.mRight }
    : (() => { const v = MARGIN_PRESETS[setup.margin] ?? 12.7; return { top: v, bottom: v, left: v, right: v }; })();
  if (paper) {
    const fx = Math.min(1, (paper.w * 0.75) / Math.max(1e-6, m.left + m.right));
    const fy = Math.min(1, (paper.h * 0.75) / Math.max(1e-6, m.top + m.bottom));
    if (fx < 1) { m.left *= fx; m.right *= fx; }
    if (fy < 1) { m.top *= fy; m.bottom *= fy; }
  }
  return m;
}

/** The printable box of a page: paper minus margins minus header / footer bands. */
export function contentBox(paper, margins, { headerBand = 0, footerBand = 0 } = {}) {
  const x = margins.left, y = margins.top + headerBand;
  return { x, y, w: Math.max(1, paper.w - margins.left - margins.right), h: Math.max(1, paper.h - margins.top - margins.bottom - headerBand - footerBand) };
}

/**
 * A slide of natural size nat (mm) inside box: 'fit' = as big as fits, 'percent' = that share of
 * the slide's actual size (96 px = 1 in). center: in the middle of the box, else at its top left.
 * Returns the slide's rectangle (mm, page coordinates) and k = drawn size / natural size.
 */
export function placeSlide(box, nat, { scaleMode = 'fit', scale = 100, center = true } = {}) {
  const k = scaleMode === 'percent' ? scale / 100 : Math.min(box.w / nat.w, box.h / nat.h);
  const w = nat.w * k, h = nat.h * k;
  const x = box.x + (center ? (box.w - w) / 2 : 0);
  const y = box.y + (center ? (box.h - h) / 2 : 0);
  return { x, y, w, h, k };
}

/**
 * Pages typed as "1-3, 5, 8-" (1-based, in the order typed, each once). "8-" runs to the end,
 * "-3" from the start, "5-3" backwards. Numbers past the end and words are errors.
 */
export function parseRange(text, max) {
  const pages = [], errors = [], seen = new Set();
  const add = (n) => { if (!seen.has(n)) { seen.add(n); pages.push(n); } };
  for (const raw of String(text || '').split(/[,;]+/)) {
    const tok = raw.replace(/\s+/g, '');
    if (!tok) continue;
    const m = /^(\d*)[-–~](\d*)$/.exec(tok);
    if (m && (m[1] || m[2])) {
      const a = m[1] ? Number(m[1]) : 1, b = m[2] ? Number(m[2]) : max;
      if (a < 1 || b < 1 || a > max || b > max) { errors.push(raw.trim()); continue; }
      const step = a <= b ? 1 : -1;
      for (let i = a; step > 0 ? i <= b : i >= b; i += step) add(i);
    } else if (/^\d+$/.test(tok)) {
      const n = Number(tok);
      if (n < 1 || n > max) errors.push(raw.trim()); else add(n);
    } else errors.push(raw.trim());
  }
  return { pages, errors };
}

/** Columns × rows of n pages on a sheet (2 and 6 follow the sheet's long side). */
export function nUpGrid(n, sheet) {
  const wide = sheet.w >= sheet.h;
  switch (n) {
    case 2: return wide ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
    case 4: return { cols: 2, rows: 2 };
    case 6: return wide ? { cols: 3, rows: 2 } : { cols: 2, rows: 3 };
    case 9: return { cols: 3, rows: 3 };
    case 16: return { cols: 4, rows: 4 };
    default: return { cols: 1, rows: 1 };
  }
}

/** With 2 or 6 per sheet the pages are turned (a portrait sheet holds landscape pages). */
export function logicalPaper(sheet, n) {
  return n === 2 || n === 6 ? { w: sheet.h, h: sheet.w } : { ...sheet };
}

/** Cells of a cols × rows grid inside box, in reading order: 'horizontal' = by rows, 'vertical' = by columns. */
export function gridCells(box, { cols, rows }, order = 'horizontal', gap = 0) {
  const cw = (box.w - gap * (cols - 1)) / cols, ch = (box.h - gap * (rows - 1)) / rows;
  const out = [];
  for (let i = 0; i < cols * rows; i++) {
    const c = order === 'vertical' ? Math.floor(i / rows) : i % cols;
    const r = order === 'vertical' ? i % rows : Math.floor(i / cols);
    out.push({ x: box.x + c * (cw + gap), y: box.y + r * (ch + gap), w: cw, h: ch });
  }
  return out;
}

/** Where each page goes on an n-up sheet: cell + the page's scale, centred in the cell. */
export function nUpLayout(n, sheet, order = 'horizontal', gap = 4) {
  const page = logicalPaper(sheet, n);
  if (n === 1) return { page, cells: [{ x: 0, y: 0, w: sheet.w, h: sheet.h, k: 1, px: 0, py: 0 }] };
  const box = { x: gap, y: gap, w: sheet.w - 2 * gap, h: sheet.h - 2 * gap };
  const cells = gridCells(box, nUpGrid(n, sheet), order, gap).map((c) => {
    const k = Math.min(c.w / page.w, c.h / page.h);
    return { ...c, k, px: c.x + (c.w - page.w * k) / 2, py: c.y + (c.h - page.h * k) / 2 };
  });
  return { page, cells };
}

/** Handout grid: slides per page → columns × rows (3 per page: one column, lines beside). */
export function handoutGrid(per, box) {
  const wide = box.w > box.h;
  switch (per) {
    case 1: return { cols: 1, rows: 1, lines: false };
    case 2: return wide ? { cols: 2, rows: 1, lines: false } : { cols: 1, rows: 2, lines: false };
    case 3: return { cols: 1, rows: 3, lines: true };
    case 4: return { cols: 2, rows: 2, lines: false };
    case 6: return wide ? { cols: 3, rows: 2, lines: false } : { cols: 2, rows: 3, lines: false };
    default: return { cols: 3, rows: 3, lines: false };
  }
}

/** How many sheets: pages → sheets with n per sheet. */
export const sheetCount = (pages, n) => Math.ceil(pages / Math.max(1, n));

const pad = (n) => String(n).padStart(2, '0');
/** A date as the header / footer shows it. */
export function formatDate(date, fmt = 'short', lang = 'en') {
  const loc = lang === 'ko' ? 'ko-KR' : 'en-US';
  const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
  switch (fmt) {
    case 'long': return date.toLocaleDateString(loc, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
    case 'iso': return `${y}-${pad(m)}-${pad(d)}`;
    case 'ymd': return `${y}. ${m}. ${d}.`;
    case 'mdy': return `${pad(m)}/${pad(d)}/${y}`;
    case 'dmy': return `${pad(d)}/${pad(m)}/${y}`;
    case 'datetime': return `${date.toLocaleDateString(loc)} ${date.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' })}`;
    default: return date.toLocaleDateString(loc);
  }
}

/** Header / footer text with its fields: {title} {page} {pages} {date}. */
export function fillFields(text, { title = '', page = 1, pages = 1, date = '' } = {}) {
  return String(text || '').replace(/\{(title|page|pages|date)\}/g, (_, k) => String({ title, page, pages, date }[k]));
}

/** Whether a kind of page gets the header and footer. */
export const hfApplies = (setup, what) => setup.hfScope === 'all' || what !== 'slides';

/** The slides a job prints (objects from doc.slides), in print order. */
export function pickSlides(doc, setup, { currentId = null, selection = [] } = {}) {
  const all = doc.slides;
  let list;
  switch (setup.range) {
    case 'current': return all.filter((s) => s.id === currentId).slice(0, 1);
    case 'selection': { const set = new Set(selection); list = all.filter((s) => set.has(s.id)); break; }
    case 'custom': list = parseRange(setup.rangeText, all.length).pages.map((n) => all[n - 1]); break;
    case 'show': { const cs = (doc.customShows || []).find((c) => c.id === setup.show); list = cs ? cs.slides.map((id) => all.find((s) => s.id === id)).filter(Boolean) : []; break; }
    default: list = all;
  }
  return setup.hidden ? list : list.filter((s) => !s.hidden);
}

/** CSS filter of the colour mode. */
export const colorFilter = (mode) => (mode === 'gray' ? 'grayscale(1)' : mode === 'bw' ? 'grayscale(1) contrast(12) brightness(1.08)' : '');

/**
 * Text cut into pieces that each fit their page: fits(text, i) says whether text fits on piece i
 * (the first piece usually has less room). Cuts after a space or line break where one is near.
 */
export function splitToFit(text, fits) {
  const out = [];
  let rest = String(text || '');
  for (let i = 0; rest.length && i < 1000; i++) {
    if (fits(rest, i)) { out.push(rest); rest = ''; break; }
    let lo = 0, hi = rest.length;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (fits(rest.slice(0, mid), i)) lo = mid; else hi = mid - 1; }
    let n = Math.max(1, lo);
    if (lo > 0) { const ws = Math.max(rest.lastIndexOf('\n', n - 1), rest.lastIndexOf(' ', n - 1)); if (ws >= n * 0.5) n = ws + 1; }
    out.push(rest.slice(0, n).replace(/\s+$/, ''));
    rest = rest.slice(n).replace(/^\n/, '');
  }
  if (rest) out.push(rest);
  return out.length ? out : [''];
}

/**
 * Where a flowing document breaks into pages. blocks: [{ top, bottom, keepNext }] (px from the top,
 * in document order); a page holds pageH. Breaks go at block edges — never right after a block that
 * keeps with the next (headings) — and cut through a block only when it is taller than a page.
 * → [{ start, end }]
 */
export function flowBreaks(blocks, total, pageH) {
  const bad = new Set();
  blocks.forEach((b, i) => { if (b.keepNext) { bad.add(Math.round(b.bottom)); if (blocks[i + 1]) bad.add(Math.round(blocks[i + 1].top)); } });
  const cands = [...new Set(blocks.flatMap((b) => [b.top, b.bottom]).map(Math.round))].filter((y) => !bad.has(y)).sort((a, b) => a - b);
  const pages = [];
  let s = 0;
  while (s < total - 0.5 && pages.length < 2000) {
    const limit = s + pageH;
    if (limit >= total) { pages.push({ start: s, end: total }); break; }
    let e = s;
    for (const y of cands) if (y > s + 1 && y <= limit) e = y;
    if (e <= s + pageH * 0.25) {   // nothing good (or only a sliver): cut at the page edge
      e = limit;
    }
    pages.push({ start: s, end: e });
    s = e;
  }
  return pages.length ? pages : [{ start: 0, end: Math.max(0, total) }];
}
