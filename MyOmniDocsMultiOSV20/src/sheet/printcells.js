// The cells of the printed pages, drawn as the screen draws them: conditional formats, table styles, data bars, icons,
// sparklines, rich text and text that runs into empty cells. What the page setup says differently for paper (grid
// lines, black and white, draft quality, errors, zeros) is told to the painter here.

import { VectorContext } from './vectorctx.js';
import { cellImageState, paintCellImage } from './cellimage.js';
import { turnedOver } from './mirror.js';

const ERRORS = { blank: '', dash: '--', NA: '#N/A' };

/** The editor as a painter of another sheet at 100 %, with the page setup's wishes for paper. */
function painter(e, si, setup) {
  const sheet = e.book.sheets[si];
  const plain = setup.blackWhite || setup.draft;
  const bare = (s) => {
    if (!s) return s;
    const { fill, pattern, gradient, ...rest } = s;
    void fill; void pattern; void gradient;
    if (!setup.blackWhite) return rest;
    const { color, border, ...more } = rest;
    void color;
    return { ...more, color: '#000000', ...(border ? { border: Object.fromEntries(Object.entries(border).map(([k, b]) => [k, b && { ...b, color: '#000000' }])) } : {}) };
  };
  const book = plain ? { ...e.book, styles: e.book.styles.map(bare) } : e.book;
  const shown = {
    ...sheet,
    gridlines: Boolean(setup.gridlines),
    ...(plain ? { tables: (sheet.tables ?? []).map((t) => ({ ...t, look: {} })) } : {}),
    ...(setup.draft ? { sparklines: [] } : {}),
  };
  const p = Object.create(e, {
    printing: { value: true }, sheetIndex: { value: si }, sheet: { value: shown }, book: { value: book }, zoom: { value: 1 }, mode: { value: 'ready' },
    geo: { value: new e.geo.constructor(sheet, 1) },
  });
  if (plain || setup.errors) {
    p.cell = (r, c, at = si) => {
      const cell = e.cell(r, c, at);
      if (!cell) return cell;
      const out = { ...cell };
      if (plain) for (const k of ['cfFill', 'bar']) delete out[k];
      if (setup.blackWhite) for (const k of ['dColor', 'color']) delete out[k];
      if (setup.blackWhite && out.link) out.color = '#000000';
      if (setup.errors && out.k === 'e') out.d = ERRORS[setup.errors] ?? out.d;
      if (setup.draft) delete out.img;
      return out;
    };
  }
  return p;
}

/** Pictures in the cells that print must be there before they are drawn. */
async function picturesLoaded(e, si) {
  const ctx = new VectorContext();
  const wanted = [...(e.cells[si]?.values() ?? [])].filter((c) => c.img?.src).map((c) => c.img);
  for (const img of wanted) paintCellImage(ctx, img, 0, 0, 20, 20, 1, () => {});
  for (let i = 0; i < 100 && wanted.some((img) => cellImageState(img.src) === 'loading'); i += 1) await new Promise((done) => { setTimeout(done, 30); });
}

/** The cells of each page: [{ sheet, page, html }]. */
export async function printedCells(e, sheets, selection, at) {
  const out = [];
  for (const si of sheets) {
    const sheet = e.book.sheets[si];
    if (!sheet || sheet.view?.chart) continue;
    const layout = await e.ctx.core('sheet.pageLayout', { id: e.id, sheet: si, ...(selection && si === at ? { selection } : {}) });
    if (!layout.setup.draft) await picturesLoaded(e, si);
    const p = painter(e, si, layout.setup);
    const g = p.geo;
    layout.pages.forEach((page, i) => {
      const html = (page.blocks ?? []).map((b) => {
        const ctx = new VectorContext();
        const w = g.x(b.c2 + 1) - g.x(b.c1); const h = g.y(b.r2 + 1) - g.y(b.r1);
        if (w <= 0 || h <= 0) return '';
        const left = g.x(b.c1); const top = g.y(b.r1);
        const cells = () => p.paintCells(ctx, { grid: '#c8c8c8', paper: '#ffffff', accent: '#2563eb' }, { r: b.r1, c: b.c1 }, { r: b.r2, c: b.c2 }, (x, y) => ({ x: x - left, y: y - top }));
        if (p.rtl) turnedOver(ctx, w, cells); else cells();
        return ctx.svg(w, h, `position:absolute;left:${b.x}px;top:${b.y}px;overflow:hidden`);
      }).join('');
      out.push({ sheet: si, page: i, html });
    });
  }
  return out;
}

/** Notes printed beside their cells: boxes over the sheet, as the objects are. */
export function printedNotes(e, sheets, escape) {
  const out = [];
  for (const si of sheets) {
    const sheet = e.book.sheets[si];
    if (sheet?.page?.notes !== 'asDisplayed') continue;
    const g = new e.geo.constructor(sheet, 1);
    for (const cell of e.cells[si]?.values() ?? []) {
      if (!cell.note || !g.h(cell.r) || !g.w(cell.c)) continue;
      const text = cell.note.text ?? '';
      const lines = text.split('\n').reduce((sum, l) => sum + Math.max(1, Math.ceil(l.length / 24)), 0);
      out.push({ sheet: si, x: g.x(cell.c + 1) + 10, y: Math.max(0, g.y(cell.r) - 8), w: 180, h: lines * 15 + 12, html: `<div class="sp-note">${escape(text)}</div>` });
    }
  }
  return out;
}
