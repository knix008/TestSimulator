// Pages for the print window: paper, orientation, margins and scale in millimetres, and how measured
// blocks are packed onto pages. Pure, so the preview and the printed paper are the same pages and the
// rules can be tested without a window. The print window measures each block of the document in a
// hidden box as wide as the page's text area, then hands the heights to `packBlocks`.

export const PAPERS = {
  A4: { width: 210, height: 297 },
  A3: { width: 297, height: 420 },
  A5: { width: 148, height: 210 },
  B5: { width: 176, height: 250 },
  Letter: { width: 215.9, height: 279.4 },
  Legal: { width: 215.9, height: 355.6 },
};
export const MARGIN_PRESETS = { narrow: 8, normal: 15, wide: 25 };
export const SCALE = { min: 50, max: 200, step: 5 };
export const MARGIN = { min: 0, max: 50, step: 1 };
// The header and footer bands, in millimetres (print CSS uses the same heights).
export const BANDS = { head: 9, foot: 8 };

export function defaultSetup() {
  return {
    printer: '', copies: 1, paper: 'A4', orientation: 'portrait',
    marginPreset: 'normal', margins: { top: 15, right: 15, bottom: 15, left: 15 },
    scale: 100, headerFooter: true, pageNumbers: true, color: 'color', backgrounds: true,
    range: 'all', from: 1, to: 1,
  };
}

const clamp = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** The setup with every value inside its range: what a stored or typed setup becomes. */
export function cleanSetup(raw = {}) {
  const d = defaultSetup();
  const s = { ...d, ...raw };
  const preset = s.marginPreset in MARGIN_PRESETS || s.marginPreset === 'custom' ? s.marginPreset : d.marginPreset;
  const m = preset === 'custom' ? s.margins ?? d.margins : null;
  const each = (k) => (m ? clamp(m[k], MARGIN.min, MARGIN.max, d.margins[k]) : MARGIN_PRESETS[preset]);
  return {
    ...s,
    paper: PAPERS[s.paper] ? s.paper : d.paper,
    orientation: s.orientation === 'landscape' ? 'landscape' : 'portrait',
    marginPreset: preset,
    margins: { top: each('top'), right: each('right'), bottom: each('bottom'), left: each('left') },
    scale: clamp(s.scale, SCALE.min, SCALE.max, 100),
    copies: Math.round(clamp(s.copies, 1, 999, 1)),
    range: s.range === 'custom' ? 'custom' : 'all',
    from: Math.round(clamp(s.from, 1, 9999, 1)),
    to: Math.round(clamp(s.to, 1, 9999, 1)),
    color: s.color === 'grey' ? 'grey' : 'color',
    headerFooter: s.headerFooter !== false,
    pageNumbers: s.pageNumbers !== false,
    backgrounds: s.backgrounds !== false,
  };
}

/** The sheet and the room for text on it, in millimetres; `inner` is before scaling (what the content sees). */
export function geometryOf(rawSetup) {
  const setup = cleanSetup(rawSetup);
  const paper = PAPERS[setup.paper];
  const landscape = setup.orientation === 'landscape';
  const width = landscape ? paper.height : paper.width;
  const height = landscape ? paper.width : paper.height;
  const { top, right, bottom, left } = setup.margins;
  const scale = setup.scale / 100;
  const bands = setup.headerFooter ? BANDS.head + BANDS.foot : setup.pageNumbers ? BANDS.foot : 0;
  const textW = Math.max(20, width - left - right);
  const textH = Math.max(20, height - top - bottom - bands);
  return { width, height, margins: { top, right, bottom, left }, scale, text: { width: textW, height: textH }, inner: { width: textW / scale, height: textH / scale } };
}

/**
 * Packs measured blocks onto pages `room` tall (in the same unit as the heights).
 * blocks: [{ h, keepWithNext?, rows?: [h…], head?: h }] — `rows` marks a table that may be split
 * between pages, its header (`head`) repeated on each. Returns pages as lists of pieces:
 * { block: i } or { block: i, rows: [from, to] }.
 */
export function packBlocks(blocks, room) {
  const pages = [];
  let page = [];
  let left = room;
  const flush = () => {
    if (page.length) pages.push(page);
    page = [];
    left = room;
  };
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    // A table taller than what is left: its rows continue on the next pages, under its header again.
    if (b.rows?.length && b.h > left && b.h > room * 0.5) {
      let r = 0;
      while (r < b.rows.length) {
        const head = b.head ?? 0;
        if (left < head + (b.rows[r] ?? 0) && page.length) flush();
        let used = head;
        let end = r;
        while (end < b.rows.length && (used + b.rows[end] <= left || end === r)) {
          used += b.rows[end];
          end += 1;
        }
        page.push({ block: i, rows: [r, end] });
        left -= used;
        r = end;
        if (r < b.rows.length) flush();
      }
      continue;
    }
    // A heading stays with what follows it.
    const next = blocks[i + 1];
    const need = b.keepWithNext && next ? b.h + Math.min(next.h, room * 0.25) : b.h;
    if (need > left && page.length) flush();
    page.push({ block: i });
    left -= b.h;
  }
  flush();
  return pages;
}

/** The page numbers (1-based) that will print. */
export function pagesToPrint(rawSetup, total) {
  const s = cleanSetup(rawSetup);
  if (total <= 0) return [];
  if (s.range !== 'custom') return Array.from({ length: total }, (_, i) => i + 1);
  const from = Math.min(total, s.from);
  const to = Math.min(total, Math.max(from, s.to));
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** What the native printer is told: the sheet size (WebView2 prints every sheet edge to edge). */
export function printJob(rawSetup, printers) {
  const s = cleanSetup(rawSetup);
  const g = geometryOf(s);
  return { printer: printers?.includes(s.printer) ? s.printer : '', copies: s.copies, widthMm: g.width, heightMm: g.height };
}
