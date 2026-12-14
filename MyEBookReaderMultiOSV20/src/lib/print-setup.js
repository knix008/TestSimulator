// Page setup for printing: paper, margins, scale, pages per sheet, colour,
// two-sided printing and order. Pure — no pdf.js — so the settings and tests
// can use it. The app composes every finished sheet from this (print.js), so
// the print window's preview is exactly what reaches the printer.

// Sheets are composed at this resolution: sharp enough for text, light enough
// to send a long book.
export const SHEET_DPI = 150;
export const MM_PER_PT = 25.4 / 72;

// Portrait width × height in mm. 'default' is the printer's own paper.
export const PAPER_SIZES = {
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  B5: [182, 257],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
};
export const PRINT_PAPERS = ['default', ...Object.keys(PAPER_SIZES)];
// What 'default' means when the printer cannot say (the web, no printer yet).
export const FALLBACK_PAPER = PAPER_SIZES.A4;

export const PRINT_SCALE_MODES = ['fit', 'actual', 'custom'];
export const PRINT_PER_SHEET = [1, 2, 4];
export const PRINT_COLORS = ['color', 'gray'];
export const PRINT_DUPLEX = ['off', 'long', 'short'];
export const MARGIN_MIN = 0;
export const MARGIN_MAX = 50;
export const SCALE_MIN = 10;
export const SCALE_MAX = 400;
// The gutter between pages when several share a sheet.
export const CELL_GAP_MM = 4;

export const DEFAULT_PRINT_SETUP = {
  paper: 'default',
  margin: 10,        // mm, every side
  scaleMode: 'fit',  // fit | actual | custom
  scale: 100,        // %, for custom
  perSheet: 1,       // 1 | 2 | 4
  color: 'color',    // color | gray
  duplex: 'off',     // off | long | short
  reverse: false,    // last sheet first
};

const clampNum = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};
const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);

export function normalizePrintSetup(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_PRINT_SETUP;
  return {
    paper: oneOf(r.paper, PRINT_PAPERS, d.paper),
    margin: Math.round(clampNum(r.margin, MARGIN_MIN, MARGIN_MAX, d.margin)),
    scaleMode: oneOf(r.scaleMode, PRINT_SCALE_MODES, d.scaleMode),
    scale: Math.round(clampNum(r.scale, SCALE_MIN, SCALE_MAX, d.scale)),
    perSheet: oneOf(Number(r.perSheet), PRINT_PER_SHEET, d.perSheet),
    color: oneOf(r.color, PRINT_COLORS, d.color),
    duplex: oneOf(r.duplex, PRINT_DUPLEX, d.duplex),
    reverse: r.reverse === true,
  };
}

// The setup as the settings keep it (printPaper, printMargin, …).
export function printSetupOf(settings = {}) {
  return normalizePrintSetup({
    paper: settings.printPaper,
    margin: settings.printMargin,
    scaleMode: settings.printScaleMode,
    scale: settings.printScale,
    perSheet: settings.printPerSheet,
    color: settings.printColor,
    duplex: settings.printDuplex,
    reverse: settings.printReverse,
  });
}

export function settingsForPrintSetup(setup) {
  const s = normalizePrintSetup(setup);
  return {
    printPaper: s.paper,
    printMargin: s.margin,
    printScaleMode: s.scaleMode,
    printScale: s.scale,
    printPerSheet: s.perSheet,
    printColor: s.color,
    printDuplex: s.duplex,
    printReverse: s.reverse,
  };
}

// The paper in mm, portrait: the chosen size, or the printer's default
// (`printerPaper`, [w, h] or { width, height }), or A4.
export function paperMm(setup, printerPaper = null) {
  const own = PAPER_SIZES[setup?.paper];
  let p = own;
  if (!p && printerPaper) {
    p = Array.isArray(printerPaper) ? printerPaper : [printerPaper.width, printerPaper.height];
  }
  if (!p || !(p[0] > 0) || !(p[1] > 0)) p = FALLBACK_PAPER;
  return [Math.min(p[0], p[1]), Math.max(p[0], p[1])];
}

export const sheetMm = (paper, landscape) => (landscape ? [paper[1], paper[0]] : [paper[0], paper[1]]);

// How the pages of one sheet are arranged.
export function gridFor(perSheet, landscapeSheet) {
  if (perSheet === 2) return landscapeSheet ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
  if (perSheet === 4) return { cols: 2, rows: 2 };
  return { cols: 1, rows: 1 };
}

// Sheet orientation. "auto" follows the pages — landscape when most are wider
// than tall — except two to a sheet, where two portrait pages sit side by side
// on a landscape sheet (and two landscape pages one above the other).
export function sheetLandscape(orientation, pagesPt = [], perSheet = 1) {
  if (orientation === 'landscape') return true;
  if (orientation === 'portrait') return false;
  const list = Array.isArray(pagesPt) ? pagesPt : [];
  const wide = list.filter(([w, h]) => w > h).length;
  const pagesWide = list.length > 0 && wide * 2 > list.length;
  return perSheet === 2 ? !pagesWide : pagesWide;
}

// The page numbers of each sheet, in printing order.
export function chunkSheets(pages, perSheet = 1, reverse = false) {
  const n = PRINT_PER_SHEET.includes(perSheet) ? perSheet : 1;
  const out = [];
  for (let i = 0; i < pages.length; i += n) out.push(pages.slice(i, i + n));
  return reverse ? out.reverse() : out;
}

// Where each page of a sheet goes, in mm from the paper's top-left corner.
// `sheet` is [width, height] mm, `pagesPt` the pages' [width, height] in
// points (after rotation). Returns [{ x, y, w, h, cell, scale }]: `cell` is
// the page's share of the area inside the margins (pages bigger than it, at
// actual or custom size, are cut at its edge), `scale` 1 = actual size.
export function layoutSheet({ sheet, setup, pagesPt }) {
  const s = normalizePrintSetup(setup);
  const [W, H] = sheet;
  const m = Math.min(s.margin, Math.max(0, Math.min(W, H) / 2 - 10));
  const { cols, rows } = gridFor(s.perSheet, W > H);
  const gap = cols * rows > 1 ? CELL_GAP_MM : 0;
  const cw = (W - 2 * m - gap * (cols - 1)) / cols;
  const ch = (H - 2 * m - gap * (rows - 1)) / rows;
  return pagesPt.slice(0, cols * rows).map(([pw, ph], i) => {
    const cell = { x: m + (i % cols) * (cw + gap), y: m + Math.floor(i / cols) * (ch + gap), w: cw, h: ch };
    const natW = Math.max(1, pw) * MM_PER_PT;
    const natH = Math.max(1, ph) * MM_PER_PT;
    let scale;
    if (s.perSheet > 1 || s.scaleMode === 'fit') scale = Math.min(cw / natW, ch / natH);
    else if (s.scaleMode === 'actual') scale = 1;
    else scale = s.scale / 100;
    const w = natW * scale;
    const h = natH * scale;
    return { x: cell.x + (cw - w) / 2, y: cell.y + (ch - h) / 2, w, h, cell, scale };
  });
}
