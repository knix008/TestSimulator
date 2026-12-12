// Page layout of the data editor (src/sheet.js), as pure functions: page setup (paper, orientation, margins, scale or
// fit, centring, headers and footers with their codes), manual page breaks, where the automatic breaks fall (page
// break preview, page layout view, printing), and custom views. No DOM.
//   pageSetup: { paper, orientation, margins: { top, bottom, left, right, header, footer } (mm), scale, fitW, fitH,
//                centerH, centerV, gridlines, headings, order: 'down' | 'over', header: { left, center, right }, footer }
//   pageBreaks: { rows: [r…], cols: [c…] }   a manual break before row r / column c
//   views: [{ name, zoom, hiddenRows, hiddenCols, filter, freeze, active, printArea, pageSetup, gridlines }]
import { cloneSheet, emptySheet } from './sheet.js';

export const PAPERS = { A4: [210, 297], A3: [297, 420], A5: [148, 210], B5: [176, 250], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8] };
export const MARGIN_PRESETS = {
  normal: { top: 19.1, bottom: 19.1, left: 17.8, right: 17.8, header: 7.6, footer: 7.6 },
  wide: { top: 25.4, bottom: 25.4, left: 25.4, right: 25.4, header: 12.7, footer: 12.7 },
  narrow: { top: 19.1, bottom: 19.1, left: 6.4, right: 6.4, header: 7.6, footer: 7.6 },
};
export const HEADER_CODES = ['&P', '&N', '&D', '&T', '&F', '&A'];
const PX_PER_MM = 96 / 25.4;

/** A page setup with every field filled in (defaults where missing or out of range). */
export function pageSetupOf(sheet) {
  const p = sheet?.pageSetup ?? {};
  const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : d);
  const m = { ...MARGIN_PRESETS.normal, ...(p.margins ?? {}) };
  const part = (x) => ({ left: String(x?.left ?? ''), center: String(x?.center ?? ''), right: String(x?.right ?? '') });
  return {
    paper: PAPERS[p.paper] ? p.paper : 'A4',
    orientation: p.orientation === 'landscape' ? 'landscape' : 'portrait',
    margins: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, num(v, 0, 100, MARGIN_PRESETS.normal[k])])),
    scale: num(p.scale, 10, 400, 100),
    fitW: p.fitW == null ? null : num(p.fitW, 0, 99, 1),
    fitH: p.fitH == null ? null : num(p.fitH, 0, 99, 0),
    centerH: Boolean(p.centerH), centerV: Boolean(p.centerV),
    gridlines: Boolean(p.gridlines), headings: Boolean(p.headings),
    order: p.order === 'over' ? 'over' : 'down',
    header: part(p.header ?? { center: '&A' }), footer: part(p.footer ?? { center: '&P / &N' }),
    firstNumber: num(p.firstNumber, 1, 9999, 1),
  };
}
export function setPageSetup(sheet, patch) {
  const s = cloneSheet(sheet) ?? emptySheet();
  s.pageSetup = { ...(s.pageSetup ?? {}), ...JSON.parse(JSON.stringify(patch)) };
  return s;
}
/** The printable size of a page in screen pixels at 100 % (inside the margins). */
export function printableSize(setup) {
  const [a, b] = PAPERS[setup.paper] ?? PAPERS.A4;
  const [W, H] = setup.orientation === 'landscape' ? [Math.max(a, b), Math.min(a, b)] : [Math.min(a, b), Math.max(a, b)];
  const m = setup.margins;
  return { w: (W - m.left - m.right) * PX_PER_MM, h: (H - m.top - m.bottom) * PX_PER_MM, paperW: W, paperH: H };
}

/**
 * Where pages break over an area of the sheet. `widths(c)` / `heights(r)` give sizes in pixels at 100 % (0 = hidden);
 * `titleRows` / `titleCols` repeat on every page and take room. Manual breaks start a page; fit-to-pages scales
 * everything down. Returns { rows: [first row of each page], cols: [first column of each page], scale }.
 */
export function pageBreaks(sheet, area, { widths, heights, titleRows = [], titleCols = [] }) {
  const setup = pageSetupOf(sheet);
  const room = printableSize(setup);
  const manual = sheet?.pageBreaks ?? { rows: [], cols: [] };
  const colW = []; for (let c = area.c0; c <= area.c1; c++) colW.push(widths(c));
  const rowH = []; for (let r = area.r0; r <= area.r1; r++) rowH.push(heights(r));
  const tW = titleCols.reduce((s, c) => s + widths(c), 0);
  const tH = titleRows.reduce((s, r) => s + heights(r), 0);
  let scale = setup.scale / 100;
  if (setup.fitW != null || setup.fitH != null) {
    const totalW = colW.reduce((a, b) => a + b, 0);
    const totalH = rowH.reduce((a, b) => a + b, 0);
    const sw = setup.fitW ? (room.w * setup.fitW) / (totalW + tW * setup.fitW) : Infinity;
    const sh = setup.fitH ? (room.h * setup.fitH) / (totalH + tH * setup.fitH) : Infinity;
    scale = Math.min(1, sw, sh);
    if (!Number.isFinite(scale)) scale = 1;
  }
  const cut = (sizes, start, limit, manualList, fixed) => {
    const out = [start];
    let used = fixed;
    sizes.forEach((s, i) => {
      const idx = start + i;
      if (i > 0 && (manualList.includes(idx) || (used + s > limit && s > 0))) { out.push(idx); used = fixed; }
      used += s;
    });
    return out;
  };
  const fitWhole = (n) => n != null && n > 0;
  const rows = fitWhole(setup.fitH) && setup.fitH === 1 ? [area.r0, ...manual.rows.filter((r) => r > area.r0 && r <= area.r1)] : cut(rowH, area.r0, room.h / scale, manual.rows ?? [], tH);
  const cols = fitWhole(setup.fitW) && setup.fitW === 1 ? [area.c0, ...manual.cols.filter((c) => c > area.c0 && c <= area.c1)] : cut(colW, area.c0, room.w / scale, manual.cols ?? [], tW);
  return { rows: [...new Set(rows)], cols: [...new Set(cols)], scale };
}
/** The pages in print order: [{ n, r0, r1, c0, c1 }] (down, then over — or over, then down). */
export function pageList(area, breaks, order = 'down') {
  const rs = breaks.rows.map((r, i) => [r, (breaks.rows[i + 1] ?? area.r1 + 1) - 1]);
  const cs = breaks.cols.map((c, i) => [c, (breaks.cols[i + 1] ?? area.c1 + 1) - 1]);
  const out = [];
  if (order === 'over') { for (const [r0, r1] of rs) for (const [c0, c1] of cs) out.push({ r0, r1, c0, c1 }); }
  else { for (const [c0, c1] of cs) for (const [r0, r1] of rs) out.push({ r0, r1, c0, c1 }); }
  return out.map((p, i) => ({ n: i + 1, ...p }));
}

/** Page › Breaks › Insert: a break before the active row and / or column (not on row / column 1). */
export function insertPageBreak(sheet, { r, c }, which = 'both') {
  const s = cloneSheet(sheet) ?? emptySheet();
  const pb = { rows: [...(s.pageBreaks?.rows ?? [])], cols: [...(s.pageBreaks?.cols ?? [])] };
  if ((which === 'both' || which === 'row') && r > 0 && !pb.rows.includes(r)) pb.rows.push(r);
  if ((which === 'both' || which === 'col') && c > 0 && !pb.cols.includes(c)) pb.cols.push(c);
  pb.rows.sort((a, b) => a - b); pb.cols.sort((a, b) => a - b);
  s.pageBreaks = pb;
  return s;
}
export function removePageBreak(sheet, { r, c }) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const pb = { rows: (s.pageBreaks?.rows ?? []).filter((x) => x !== r), cols: (s.pageBreaks?.cols ?? []).filter((x) => x !== c) };
  if (pb.rows.length || pb.cols.length) s.pageBreaks = pb; else delete s.pageBreaks;
  return s;
}
export function resetPageBreaks(sheet) { const s = cloneSheet(sheet) ?? emptySheet(); delete s.pageBreaks; return s; }

/** Header / footer text with its codes filled in: &P page, &N pages, &D date, &T time, &F file, &A sheet, && an ampersand. */
export function headerText(code, { page = 1, pages = 1, file = '', sheet = '', now = new Date(), language = 'ko' } = {}) {
  const locale = language === 'en' ? 'en-US' : 'ko-KR';
  return String(code ?? '').replace(/&&|&[PNDTFA]/g, (m) => ({ '&&': '&', '&P': String(page), '&N': String(pages), '&D': now.toLocaleDateString(locale), '&T': now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }), '&F': file, '&A': sheet })[m]);
}

// ───────────────────────── custom views

/** View › Custom Views › Add: the view settings under a name (an existing name is replaced). */
export function saveView(sheet, view) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const name = String(view.name ?? '').trim();
  if (!name) return null;
  const list = (s.views ?? []).filter((v) => v.name.toLowerCase() !== name.toLowerCase());
  list.push(JSON.parse(JSON.stringify({ ...view, name })));
  s.views = list;
  return s;
}
export function deleteView(sheet, name) {
  const s = cloneSheet(sheet) ?? emptySheet();
  s.views = (s.views ?? []).filter((v) => v.name !== name);
  if (!s.views.length) delete s.views;
  return s;
}
/** The sheet with a view's hidden rows / columns, freeze, print area and page setup put back. */
export function showView(sheet, name) {
  const v = (sheet?.views ?? []).find((x) => x.name === name);
  if (!v) return null;
  const s = cloneSheet(sheet) ?? emptySheet();
  const set = (key, val) => { if (val && Object.keys(val).length) s[key] = JSON.parse(JSON.stringify(val)); else delete s[key]; };
  set('hiddenRows', v.hiddenRows); set('hiddenCols', v.hiddenCols); set('freeze', v.freeze);
  if (v.printArea !== undefined) set('printArea', v.printArea);
  if (v.pageSetup !== undefined) set('pageSetup', v.pageSetup);
  return { sheet: s, view: v };
}
