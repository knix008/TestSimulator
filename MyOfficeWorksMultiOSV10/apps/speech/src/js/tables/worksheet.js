// package tables: Insert › Table › Spreadsheet (XLSX) — an embedded worksheet object.
// Element `worksheet`: { cells: string[][] (typed input, '=…' formulas), colW: [px], rowH: [px],
//   fmt: { 'B2': NumFmt }, look: { 'A1': { b, i, color, fill, align } }, fontSize: 11 (pt),
//   showGrid: true, showHeaders: false }. Shown as a picture of the used range (scaled to the box);
// PPTX: an embedded workbook (oleObj with the spreadsheet progId + xlsx package) with a picture fallback.
import { evaluateGrid, formatValue, colName } from './formula.js';
import { escapeHtml } from '../core/util.js';
import { resolveColor } from '../core/model.js';

export const SHEET_DEFAULTS = { cells: [], colW: [], rowH: [], fmt: {}, look: {}, fontSize: 11, showGrid: true, showHeaders: false };
const DEF_W = 72, DEF_H = 22;

export function normalizeWorksheet(e) {
  for (const [k, v] of Object.entries(SHEET_DEFAULTS)) if (e[k] === undefined) e[k] = JSON.parse(JSON.stringify(v));
  if (!e.cells.length) e.cells = [['']];
  const nc = Math.max(1, ...e.cells.map((r) => r.length));
  for (const r of e.cells) while (r.length < nc) r.push('');
  while (e.colW.length < nc) e.colW.push(DEF_W);
  while (e.rowH.length < e.cells.length) e.rowH.push(DEF_H);
  return e;
}
export function sampleSheet() {
  return normalizeWorksheet({ cells: [['', 'Q1', 'Q2', 'Q3', 'Total'], ['North', '120', '135', '150', '=SUM(B2:D2)'], ['South', '90', '110', '95', '=SUM(B3:D3)'], ['Total', '=SUM(B2:B3)', '=SUM(C2:C3)', '=SUM(D2:D3)', '=SUM(E2:E3)']], look: { A1: { b: true }, B1: { b: true, align: 'right' }, C1: { b: true, align: 'right' }, D1: { b: true, align: 'right' }, E1: { b: true, align: 'right' }, A4: { b: true } } });
}
export function sheetValues(e) {
  const n = e.cells.length, m = Math.max(1, ...e.cells.map((r) => r.length));
  return evaluateGrid((r, c) => e.cells[r]?.[c] ?? '', n, m);
}
/** Displayed text of every cell. */
export function sheetDisplay(e, lang = 'en') {
  const vals = sheetValues(e);
  return vals.map((row, r) => row.map((v, c) => formatValue(v, e.fmt?.[`${colName(c)}${r + 1}`], lang)));
}
export const sheetSize = (e) => ({ w: e.colW.reduce((s, x) => s + x, 0) + (e.showHeaders ? 32 : 0), h: e.rowH.reduce((s, x) => s + x, 0) + (e.showHeaders ? DEF_H : 0) });

export function worksheetHtml(e, ctx) {
  normalizeWorksheet(e);
  const vals = sheetValues(e);
  const disp = vals.map((row, r) => row.map((v, c) => formatValue(v, e.fmt?.[`${colName(c)}${r + 1}`], ctx.lang || 'en')));
  const { w, h } = sheetSize(e);
  const sx = (e.w || w) / w, sy = (e.h || h) / h;
  const grid = e.showGrid ? '#d4d4d4' : 'transparent';
  const fs = (e.fontSize || 11) * 96 / 72;
  let html = `<table class="el-sheet" style="border-collapse:collapse;table-layout:fixed;width:${w}px;font:${fs}px Calibri,'Segoe UI',sans-serif;color:#000;background:#fff">`;
  html += `<colgroup>${e.showHeaders ? '<col style="width:32px">' : ''}${e.colW.map((cw) => `<col style="width:${cw}px">`).join('')}</colgroup>`;
  const head = 'background:#f3f3f3;color:#555;text-align:center;border:1px solid #c8c8c8;font-size:0.85em';
  if (e.showHeaders) html += `<tr style="height:${DEF_H}px"><td style="${head}"></td>${e.colW.map((_, c) => `<td style="${head}">${colName(c)}</td>`).join('')}</tr>`;
  e.cells.forEach((row, r) => {
    html += `<tr style="height:${e.rowH[r] || DEF_H}px">${e.showHeaders ? `<td style="${head}">${r + 1}</td>` : ''}`;
    row.forEach((_, c) => {
      const ref = `${colName(c)}${r + 1}`;
      const lk = e.look?.[ref] || {};
      const v = vals[r][c];
      const align = lk.align || (typeof v === 'number' ? 'right' : typeof v === 'boolean' || (typeof v === 'string' && v.startsWith('#')) ? 'center' : 'left');
      const st = `border:1px solid ${grid};padding:0 4px;white-space:nowrap;overflow:hidden;text-align:${align};${lk.b ? 'font-weight:700;' : ''}${lk.i ? 'font-style:italic;' : ''}${lk.color ? `color:${resolveColor(lk.color, ctx.theme)};` : ''}${lk.fill ? `background:${resolveColor(lk.fill, ctx.theme)};` : ''}`;
      html += `<td data-ref="${ref}" style="${st}">${escapeHtml(disp[r][c])}</td>`;
    });
    html += '</tr>';
  });
  html += '</table>';
  return `<div class="el-sheet-box" style="position:absolute;left:0;top:0;width:${w}px;height:${h}px;transform-origin:0 0;transform:scale(${sx},${sy});overflow:hidden;background:#fff">${html}</div>`;
}

/** SVG picture of the sheet (PPTX picture fallback, rasterised by io/formats.forExport). */
export function worksheetSvg(e, theme, lang = 'en') {
  normalizeWorksheet(e);
  const disp = sheetDisplay(e, lang);
  const vals = sheetValues(e);
  const { w, h } = sheetSize(e);
  const fs = (e.fontSize || 11) * 96 / 72;
  const hx = e.showHeaders ? 32 : 0, hy = e.showHeaders ? DEF_H : 0;
  const xs = [hx]; for (const cw of e.colW) xs.push(xs.at(-1) + cw);
  const ys = [hy]; for (const rh of e.rowH) ys.push(ys.at(-1) + rh);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#ffffff"/>`;
  e.cells.forEach((row, r) => row.forEach((_, c) => {
    const lk = e.look?.[`${colName(c)}${r + 1}`] || {};
    if (lk.fill) s += `<rect x="${xs[c]}" y="${ys[r]}" width="${xs[c + 1] - xs[c]}" height="${ys[r + 1] - ys[r]}" fill="${resolveColor(lk.fill, theme)}"/>`;
  }));
  if (e.showGrid) {
    for (const x of xs) s += `<line x1="${x}" y1="${hy}" x2="${x}" y2="${ys.at(-1)}" stroke="#d4d4d4"/>`;
    for (const y of ys) s += `<line x1="${hx}" y1="${y}" x2="${xs.at(-1)}" y2="${y}" stroke="#d4d4d4"/>`;
  }
  if (e.showHeaders) {
    s += `<rect x="0" y="0" width="${w}" height="${hy}" fill="#f3f3f3"/><rect x="0" y="0" width="${hx}" height="${h}" fill="#f3f3f3"/>`;
    e.colW.forEach((_, c) => { s += `<text x="${(xs[c] + xs[c + 1]) / 2}" y="${hy / 2}" font-family="Calibri,Segoe UI,sans-serif" font-size="${fs * 0.85}" fill="#555" text-anchor="middle" dominant-baseline="central">${colName(c)}</text>`; });
    e.rowH.forEach((_, r) => { s += `<text x="${hx / 2}" y="${(ys[r] + ys[r + 1]) / 2}" font-family="Calibri,Segoe UI,sans-serif" font-size="${fs * 0.85}" fill="#555" text-anchor="middle" dominant-baseline="central">${r + 1}</text>`; });
  }
  disp.forEach((row, r) => row.forEach((txt, c) => {
    if (!txt) return;
    const lk = e.look?.[`${colName(c)}${r + 1}`] || {};
    const v = vals[r][c];
    const align = lk.align || (typeof v === 'number' ? 'right' : 'left');
    const x = align === 'right' ? xs[c + 1] - 4 : align === 'center' ? (xs[c] + xs[c + 1]) / 2 : xs[c] + 4;
    const anchor = align === 'right' ? 'end' : align === 'center' ? 'middle' : 'start';
    s += `<text x="${x}" y="${(ys[r] + ys[r + 1]) / 2}" font-family="Calibri,Segoe UI,sans-serif" font-size="${fs}" fill="${lk.color ? resolveColor(lk.color, theme) : '#000'}" font-weight="${lk.b ? 700 : 400}"${lk.i ? ' font-style="italic"' : ''} text-anchor="${anchor}" dominant-baseline="central">${escapeHtml(txt)}</text>`;
  }));
  return `${s}</svg>`;
}

/** Cached values for the PPTX workbook: [[{ v: number|string|bool, f: formula|null }]] */
export function sheetForExport(e) {
  const vals = sheetValues(e);
  return e.cells.map((row, r) => row.map((raw, c) => ({ v: vals[r][c], f: typeof raw === 'string' && raw.startsWith('=') && raw.length > 1 ? raw.slice(1) : null })));
}
