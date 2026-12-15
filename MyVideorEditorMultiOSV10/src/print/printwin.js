// The print window's page setup (popup kind "print", popup-print.js): paper, orientation, margins, scale,
// header and footer, grey printing, copies and the pages to print. Pure: no DOM, testable under Node.
//
// Printing the user's guide or the tutorial document:
//   viewer.js printDoc ──print-doc──▶ main window (print/printhost.js) opens the print window, owned by the
//   document window ──print-content (html, printers)──▶ print window lays the pages out (print/paginate.js)
//   ──print-run (job)──▶ main window prints through a render window (print/render.js, lib.rs) ──print-done──▶

/** Paper sizes in millimetres (portrait). */
export const PAPERS = {
  A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [250, 353], B5: [176, 250],
  Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8],
};
/** Margin presets: [top/bottom, left/right] in millimetres ("custom" uses marginTop … marginRight). */
export const MARGINS = { normal: [18, 16], narrow: [10, 10], wide: [25, 25] };
export const HEADERS = ['none', 'title', 'titleDate'];
export const FOOTERS = ['none', 'page', 'pageTotal'];
export const ALIGNS = ['left', 'center', 'right'];
export const DEFAULT_PRINT = {
  printer: '', copies: 1, paper: 'A4', orientation: 'portrait', margins: 'normal', range: 'all', rangeText: '', color: 'color',
  customWidth: 210, customHeight: 297, marginTop: 18, marginBottom: 18, marginLeft: 16, marginRight: 16,
  scale: 100, header: 'title', footer: 'pageTotal', hfAlign: 'center', firstPagePlain: false,
};
/** The page setup is kept between prints (every window of the app shares localStorage). */
export const PRINT_KEY = 'myvideoeditor.print';

const clampNum = (v, min, max, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n * 10) / 10)) : fallback;
};

export function normalizePrint(raw) {
  const p = { ...DEFAULT_PRINT, ...(raw && typeof raw === 'object' ? raw : {}) };
  p.copies = Math.max(1, Math.min(99, Math.round(Number(p.copies) || 1)));
  if (!PAPERS[p.paper] && p.paper !== 'custom') p.paper = 'A4';
  p.customWidth = clampNum(p.customWidth, 50, 1000, 210);
  p.customHeight = clampNum(p.customHeight, 50, 1000, 297);
  if (!['portrait', 'landscape'].includes(p.orientation)) p.orientation = 'portrait';
  if (!MARGINS[p.margins] && p.margins !== 'custom') p.margins = 'normal';
  if (MARGINS[p.margins]) {
    const [v, h] = MARGINS[p.margins];
    Object.assign(p, { marginTop: v, marginBottom: v, marginLeft: h, marginRight: h });
  }
  for (const k of ['marginTop', 'marginBottom', 'marginLeft', 'marginRight']) p[k] = clampNum(p[k], 0, 60, DEFAULT_PRINT[k]);
  p.scale = Math.round(clampNum(p.scale, 25, 200, 100));
  if (!HEADERS.includes(p.header)) p.header = DEFAULT_PRINT.header;
  if (!FOOTERS.includes(p.footer)) p.footer = DEFAULT_PRINT.footer;
  if (!ALIGNS.includes(p.hfAlign)) p.hfAlign = 'center';
  p.firstPagePlain = p.firstPagePlain === true || p.firstPagePlain === 'true';
  if (!['all', 'range'].includes(p.range)) p.range = 'all';
  if (!['color', 'gray'].includes(p.color)) p.color = 'color';
  p.printer = typeof p.printer === 'string' ? p.printer : '';
  p.rangeText = typeof p.rangeText === 'string' ? p.rangeText.slice(0, 80) : '';
  return p;
}

export function loadPrint(storage) {
  try { return normalizePrint(JSON.parse(storage?.getItem(PRINT_KEY) ?? 'null')); } catch { return normalizePrint(null); }
}

export function storePrint(storage, p) {
  try { storage?.setItem(PRINT_KEY, JSON.stringify(normalizePrint(p))); } catch { /* not kept */ }
}

/** The sheet in millimetres, oriented: [width, height]. */
export function sheetOf(p) {
  const [w, h] = p.paper === 'custom' ? [p.customWidth, p.customHeight] : PAPERS[p.paper] ?? PAPERS.A4;
  return p.orientation === 'landscape' ? [h, w] : [w, h];
}

/** "1-3, 5" → sorted page numbers within 1…total (null: not valid). */
export function parseRanges(text, total) {
  const pages = new Set();
  const parts = String(text ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  for (const part of parts) {
    const m = /^(\d+)\s*(?:-\s*(\d*))?$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : m[2] === '' ? total : Number(m[2]);
    if (!from || !to || from > to) return null;
    for (let n = from; n <= Math.min(to, total); n++) pages.add(n);
  }
  return pages.size ? [...pages].sort((a, b) => a - b) : null;
}

/** The pages as the printer takes them ("1-3,5"). */
export function rangesText(pages) {
  const out = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(i === j ? `${pages[i]}` : `${pages[i]}-${pages[j]}`);
    i = j;
  }
  return out.join(',');
}

/** The document's title (its <title>), for the header. */
export function titleOf(html) {
  const m = /<title>([^<]*)<\/title>/i.exec(String(html ?? ''));
  return m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim() : '';
}

/**
 * The CSS the printed pages need beside the layout: each sheet is one page of the paper's size with no
 * margin of its own (the margins are inside the sheets), and grey printing.
 */
export function pageCss(p) {
  const [w, h] = sheetOf(p);
  return `@page { size: ${w}mm ${h}mm; margin: 0; }${p.color === 'gray' ? ' .pv-sheet { filter: grayscale(1); }' : ''}`;
}

/** The header and footer text of page `n` of `total` (empty: none). */
export function headerFooter(p, meta, n, total) {
  if (p.firstPagePlain && n === 1) return { head: '', foot: '' };
  const title = String(meta?.title ?? '');
  const head = p.header === 'title' ? title : p.header === 'titleDate' ? [title, meta?.date ?? ''].filter(Boolean).join('  ·  ') : '';
  const foot = p.footer === 'page' ? `${n}` : p.footer === 'pageTotal' ? `${n} / ${total}` : '';
  return { head, foot };
}

/**
 * Where the pages end, from the document laid out in one column:
 *  - `total`: its height; `capacity`: the height one page holds;
 *  - `candidates`: heights where a page may end (the tops of blocks and of lines);
 *  - `atoms`: [top, bottom] spans a page must not end inside (a line, a picture, a table row, a heading
 *    with the start of what follows it). A span taller than a page cannot be kept whole and is ignored.
 * A page ends at the lowest candidate it holds that cuts no span, but not in its first third (a nearly
 * empty page); with none, at its full height. Returns the end of every page, the last one `total`.
 */
export function chooseBreaks(total, capacity, candidates, atoms = []) {
  const ends = [];
  if (!(capacity > 0) || !(total > 0)) return [Math.max(0, total || 0)];
  const spans = atoms.filter(([a, b]) => b - a > 0.5 && b - a <= capacity).sort((x, y) => x[0] - y[0]);
  const cuts = (y) => {
    for (const [a, b] of spans) {
      if (a >= y - 0.5) break;
      if (b > y + 0.5) return true;
    }
    return false;
  };
  const valid = [...new Set(candidates.map((y) => Math.round(y * 2) / 2))].filter((y) => y > 0 && y < total && !cuts(y)).sort((a, b) => a - b);
  let start = 0;
  let guard = 0;
  while (total - start > capacity + 0.5 && guard++ < 10000) {
    const limit = start + capacity;
    const lowest = start + capacity * 0.33;
    let end = null;
    for (const y of valid) {
      if (y > limit) break;
      if (y > lowest) end = y;
    }
    end ??= limit;
    ends.push(end);
    start = end;
  }
  ends.push(total);
  return ends;
}
