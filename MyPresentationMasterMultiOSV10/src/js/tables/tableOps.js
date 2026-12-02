// package tables: commands on the selected table / cells (Table Design + Table Layout + Keynote table).
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { findElement, makeElement } from '../core/model.js';
import * as G from './grid.js';
import { evaluateGrid, formatValue, literal, refName } from './formula.js';
import { canvas } from '../editor/canvas.js';

// ── cell selection (Keynote: table cells; PowerPoint: cell range) ──
// tsel = { id, a: { r, c } anchor, f: { r, c } focus } — null when the whole table is selected
export const tsel = { id: null, a: null, f: null };
export function setCellSel(id, a, f = a) { tsel.id = id; tsel.a = a ? { ...a } : null; tsel.f = f ? { ...f } : null; canvas.drawOverlay?.(); store.emit('tableSel'); }
export function clearCellSel() { if (!tsel.id) return; tsel.id = null; tsel.a = tsel.f = null; canvas.drawOverlay?.(); store.emit('tableSel'); }

/** The selected table (one table selected, or the table whose cell is being edited). */
export function curTable() {
  if (!store.doc || !store.slide) return null;
  const id = canvas.editing?.cell ? canvas.editing.id : store.selection.length === 1 ? store.selection[0] : null;
  const f = id && findElement(store.slide, id);
  return f && f.el.type === 'table' ? f.el : null;
}
/** Cells the commands work on: the cell being edited, the cell selection, else the whole table. */
export function curRect(el = curTable()) {
  if (!el) return null;
  const n = (r) => ({ r0: Math.max(0, Math.min(r.r0, el.rows.length - 1)), c0: Math.max(0, Math.min(r.c0, el.cols.length - 1)), r1: Math.max(0, Math.min(r.r1, el.rows.length - 1)), c1: Math.max(0, Math.min(r.c1, el.cols.length - 1)) });
  if (canvas.editing?.cell && canvas.editing.id === el.id) return G.expandRect(el, n(G.rectOf(canvas.editing.cell)));
  if (tsel.id === el.id && tsel.a) return G.expandRect(el, n(G.rectOf(tsel.a, tsel.f || tsel.a)));
  return G.fullRect(el);
}
export const hasCellSel = (el = curTable()) => !!el && ((canvas.editing?.cell && canvas.editing.id === el.id) || (tsel.id === el.id && !!tsel.a));
export const isTable = () => !!curTable();

/** One undoable step on the current table: fn(el, rect). */
export function T(label, fn) {
  const el0 = curTable();
  if (!el0) return false;
  const rect = curRect(el0);
  const editing = canvas.editing?.cell ? { ...canvas.editing.cell } : null;
  if (canvas.editing) canvas.endEdit();
  let out;
  store.change(label, () => {
    const f = findElement(store.slide, el0.id);
    if (!f) return;
    out = fn(f.el, rect);
    G.fixSpans(f.el);
    G.syncSize(f.el);
    recalc(f.el);
  });
  if (editing && tsel.id !== el0.id) setCellSel(el0.id, editing);
  return out;
}
/** A change that belongs to the step before it (no undo step of its own). */
export function silentFix(fn) {
  fn();
  const h = store.history;
  if (h?.last) h.last = h.snapshot(store.doc, h.last.extra ? JSON.parse(h.last.extra) : null);
  canvas.render();
}

// ── formulas / number formats (Keynote) ──
export const needsRecalc = (el) => el.rows.some((r) => r.cells.some((c) => c.raw != null || c.numFmt));
/** Re-evaluates formula cells and number formats; the cell text shows the result. */
export function recalc(el, lang = getLang()) {
  if (!needsRecalc(el)) return false;
  const own = G.ownerMap(el);
  const vals = evaluateGrid((r, c) => {
    const [ar, ac] = own[r][c];
    if (ar !== r || ac !== c) return '';
    const cell = el.rows[r].cells[c];
    return cell.raw ?? G.cellText(cell);
  }, el.rows.length, el.cols.length);
  let changed = false;
  for (const it of G.anchorsIn(el)) {
    const cell = it.cell;
    if (cell.raw == null && !cell.numFmt) { if (cell.value !== undefined) delete cell.value; continue; }
    const v = vals[it.r][it.c];
    const txt = cell.raw != null || typeof v === 'number' ? formatValue(v, cell.numFmt, lang) : G.cellText(cell);
    if (G.cellText(cell) !== txt) { G.setCellText(cell, txt); changed = true; }
    cell.value = v;
  }
  return changed;
}
/** After typing into a cell: '=…' becomes a formula; a number in a formatted cell keeps its typed value. */
export function cellTyped(el, r, c) {
  const cell = el.rows[r]?.cells[c];
  if (!cell) return false;
  const text = G.cellText(cell).trim();
  if (text.startsWith('=') && text.length > 1) { cell.raw = text; return true; }
  if (cell.numFmt && cell.numFmt.kind !== 'text' && typeof literal(text) === 'number') { cell.raw = text; return true; }
  if (cell.raw != null) { delete cell.raw; delete cell.value; return true; }
  return false;
}

// ── borders pen (Draw Borders) ──
export const pen = { color: '#000000', width: 1.33, dash: 'solid' };   // 1 pt
export const PEN_WEIGHTS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6];   // pt
export const PEN_DASHES = ['solid', 'dash', 'dot', 'dashDot', 'longDash'];
export const tool = { kind: null };   // 'draw' | 'erase' | null
export function setTableTool(kind) { tool.kind = tool.kind === kind ? null : kind; if (tool.kind && canvas.tool) canvas.setTool(null); document.body.classList.toggle('tbl-drawing', tool.kind === 'draw'); document.body.classList.toggle('tbl-erasing', tool.kind === 'erase'); store.emit('tableSel'); }

// ── Table Design ──
export const setStyle = (id) => T(t('tbl.styles'), (el) => { el.style.styleId = id; });
export const setOption = (key, v) => T(t(`tbl.opt.${key}`), (el) => { el.style[key] = v; });
export function clearTable() {
  return T(t('cmd.tblClear'), (el) => {
    el.style.styleId = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';   // No Style, No Grid
    for (const r of el.rows) for (const c of r.cells) { c.fill = null; delete c.borders; delete c.bevel; for (const p of c.text?.paragraphs || []) for (const run of p.runs) { delete run.color; delete run.b; } }
  });
}
export const applyBorders = (kind) => T(t(`cmd.tblBorder_${kind}`), (el, rect) => G.applyBorders(el, rect, kind, { ...pen }));
export const setShading = (color) => T(t('tbl.shading'), (el, rect) => G.forCells(el, rect, (c) => { c.fill = color ? { type: 'solid', color } : { type: 'none' }; }));
export const resetShading = () => T(t('tbl.shading'), (el, rect) => G.forCells(el, rect, (c) => { c.fill = null; }));
export const setBevel = (kind) => T(t('tbl.bevel'), (el, rect) => G.forCells(el, rect, (c) => { if (!kind || kind === 'none') delete c.bevel; else c.bevel = { kind, w: 4, h: 4 }; }));
export const TABLE_SHADOWS = { none: null, outer: { kind: 'outer', color: '#00000066', blur: 8, dx: 4, dy: 4 }, bottom: { kind: 'outer', color: '#00000055', blur: 10, dx: 0, dy: 6 }, inner: { kind: 'inner', color: '#00000055', blur: 8, dx: 3, dy: 3 } };
export const TABLE_REFLECTIONS = { none: null, tight: { opacity: 0.5, gap: 0, size: 0.3 }, half: { opacity: 0.45, gap: 2, size: 0.5 }, full: { opacity: 0.4, gap: 4, size: 1 } };
export const setTableShadow = (k) => T(t('tbl.tableShadow'), (el) => { if (TABLE_SHADOWS[k]) el.shadow = { ...TABLE_SHADOWS[k] }; else delete el.shadow; });
export const setTableReflection = (k) => T(t('tbl.tableReflection'), (el) => { if (TABLE_REFLECTIONS[k]) el.reflection = { ...TABLE_REFLECTIONS[k] }; else delete el.reflection; });

// ── Table Layout ──
export function insertRows(where) {
  return T(t(where === 'above' ? 'i.addRowAbove' : 'i.addRowBelow'), (el, rect) => {
    const n = rect.r1 - rect.r0 + 1;
    if (where === 'above') { G.insertRows(el, rect.r0, n, rect.r0); if (tsel.id === el.id) shiftSel(n, 0); }
    else G.insertRows(el, rect.r1 + 1, n, rect.r1);
  });
}
export function insertCols(where) {
  return T(t(where === 'left' ? 'i.addColLeft' : 'i.addColRight'), (el, rect) => {
    const n = rect.c1 - rect.c0 + 1;
    const w0 = el.w;
    if (where === 'left') { G.insertCols(el, rect.c0, n, rect.c0); if (tsel.id === el.id) shiftSel(0, n); }
    else G.insertCols(el, rect.c1 + 1, n, rect.c1);
    // PowerPoint keeps the table on the slide: shrink every column when it would run past the right edge
    const room = store.doc.size.w - el.x;
    const tot = el.cols.reduce((s, w) => s + w, 0);
    if (tot > room && tot > w0) { const k = Math.max(room, w0) / tot; el.cols = el.cols.map((w) => w * k); }
  });
}
function shiftSel(dr, dc) { if (tsel.a) { tsel.a.r += dr; tsel.a.c += dc; } if (tsel.f) { tsel.f.r += dr; tsel.f.c += dc; } }
export function deleteRows() {
  const el = curTable();
  if (!el) return;
  const rect = curRect(el);
  if (rect.r1 - rect.r0 + 1 >= el.rows.length) return deleteTable();
  T(t('i.delRow'), (x) => G.deleteRows(x, rect.r0, rect.r1));
  clampSel();
}
export function deleteCols() {
  const el = curTable();
  if (!el) return;
  const rect = curRect(el);
  if (rect.c1 - rect.c0 + 1 >= el.cols.length) return deleteTable();
  T(t('i.delCol'), (x) => G.deleteCols(x, rect.c0, rect.c1));
  clampSel();
}
export function deleteTable() {
  const el = curTable();
  if (!el) return;
  if (canvas.editing) canvas.endEdit();
  clearCellSel();
  store.change(t('cmd.tblDeleteTable'), () => { const f = findElement(store.slide, el.id); if (f) f.list.splice(f.list.indexOf(f.el), 1); });
  store.select([]);
}
function clampSel() {
  const el = curTable();
  if (!el || tsel.id !== el.id || !tsel.a) return;
  const cl = (p) => ({ r: Math.min(p.r, el.rows.length - 1), c: Math.min(p.c, el.cols.length - 1) });
  tsel.a = cl(tsel.a); tsel.f = cl(tsel.f || tsel.a);
  canvas.drawOverlay();
}
export function merge() {
  const el = curTable();
  if (!el) return false;
  const rect = curRect(el);
  if (!G.canMerge(el, rect)) return false;
  let x;
  T(t('i.merge'), (e) => { x = G.mergeCells(e, rect); });
  if (x) setCellSel(el.id, { r: x.r0, c: x.c0 });
  return true;
}
export const canMerge = () => { const el = curTable(); return !!el && G.canMerge(el, curRect(el)); };
export function split(rows, cols) {
  const el = curTable();
  if (!el) return;
  const rect = curRect(el);
  T(t('i.split'), (e) => G.splitCells(e, rect, rows, cols));
  setCellSel(el.id, { r: rect.r0, c: rect.c0 });
}
export const distributeRows = () => T(t('cmd.tblDistributeRows'), (el, rect) => { if (rect.r0 === rect.r1) G.distributeRows(el); else G.distributeRows(el, rect.r0, rect.r1); });
export const distributeCols = () => T(t('cmd.tblDistributeCols'), (el, rect) => { if (rect.c0 === rect.c1) G.distributeCols(el); else G.distributeCols(el, rect.c0, rect.c1); });
export const setRowHeight = (v) => T(t('tbl.rowHeight'), (el, rect) => { for (let r = rect.r0; r <= rect.r1; r++) el.rows[r].h = v; });
export const setColWidth = (v) => T(t('tbl.colWidth'), (el, rect) => { for (let c = rect.c0; c <= rect.c1; c++) el.cols[c] = v; });
export const setMargins = (ins) => T(t('tbl.margins'), (el, rect) => G.forCells(el, rect, (c) => { c.text.inset = { ...ins }; }));
export const setTextDir = (dir) => T(t('tbl.textDir'), (el, rect) => G.forCells(el, rect, (c) => { if (dir === 'horz') delete c.text.dir; else c.text.dir = dir; }));
export const setVAlign = (v) => T(t('i.vAlign'), (el, rect) => G.forCells(el, rect, (c) => { c.text.vAlign = v; }));
export const setHAlign = (v) => T(t('cmd.textAlign'), (el, rect) => G.forCells(el, rect, (c) => { for (const p of c.text.paragraphs) p.align = v; }));
export function selectRow() { const el = curTable(); if (!el) return; const r = curRect(el); if (canvas.editing) canvas.endEdit(); store.select([el.id]); setCellSel(el.id, { r: r.r0, c: 0 }, { r: r.r1, c: el.cols.length - 1 }); }
export function selectCol() { const el = curTable(); if (!el) return; const r = curRect(el); if (canvas.editing) canvas.endEdit(); store.select([el.id]); setCellSel(el.id, { r: 0, c: r.c0 }, { r: el.rows.length - 1, c: r.c1 }); }
export function selectTable() { const el = curTable(); if (!el) return; if (canvas.editing) canvas.endEdit(); store.select([el.id]); setCellSel(el.id, { r: 0, c: 0 }, { r: el.rows.length - 1, c: el.cols.length - 1 }); }

// ── Keynote ──
export const sortBy = (asc) => T(t(asc ? 'cmd.tblSortAsc' : 'cmd.tblSortDesc'), (el, rect) => { G.sortRows(el, rect.c0, asc); });
export const setNumFmt = (fmt) => T(t('tbl.numFmt'), (el, rect) => G.forCells(el, rect, (c) => {
  if (!fmt || fmt.kind === 'auto') { delete c.numFmt; if (c.raw != null && !String(c.raw).startsWith('=')) { G.setCellText(c, c.raw); delete c.raw; } return; }
  if (c.raw == null) { const txt = G.cellText(c).trim(); if (typeof literal(txt) === 'number') c.raw = txt; }
  c.numFmt = { ...fmt };
}));
export function quickFormula(fn) {
  // Keynote: the formula goes in the cell below a column of numbers (or right of a row)
  const el = curTable();
  if (!el) return;
  const rect = curRect(el);
  T(t('tbl.formula'), (e) => {
    let tr = rect.r1, tc = rect.c0, range;
    if (rect.r0 === rect.r1 && rect.c0 === rect.c1) {
      // one cell: the numbers above it
      const r = rect.r0, c = rect.c0;
      let top = r - 1;
      while (top >= 0 && typeof literal(G.cellText(e.rows[top].cells[c])) === 'number') top--;
      range = top + 1 <= r - 1 ? `${refName(top + 1, c)}:${refName(r - 1, c)}` : r > 0 ? `${refName(0, c)}:${refName(r - 1, c)}` : refName(r, c);
      tr = r; tc = c;
    } else if (rect.c0 === rect.c1 || rect.r1 - rect.r0 >= rect.c1 - rect.c0) {
      range = `${refName(rect.r0, rect.c0)}:${refName(rect.r1, rect.c0)}`;
      if (rect.r1 + 1 >= e.rows.length) G.insertRows(e, e.rows.length, 1, e.rows.length - 1);
      tr = rect.r1 + 1;
    } else {
      range = `${refName(rect.r0, rect.c0)}:${refName(rect.r0, rect.c1)}`;
      if (rect.c1 + 1 >= e.cols.length) G.insertCols(e, e.cols.length, 1, e.cols.length - 1);
      tr = rect.r0; tc = rect.c1 + 1;
    }
    const cell = e.rows[tr].cells[tc];
    cell.raw = `=${fn}(${range})`;
    G.setCellText(cell, cell.raw);
  });
}
export const setRules = (rules) => T(t('cmd.tblConditional'), (el) => { el.style.rules = rules; });
export const setCount = (key, v) => T(t(`tbl.opt.${key}`), (el) => { el.style[key] = Math.max(0, Math.min(5, Math.round(v))); if (key === 'headerRows') el.style.header = v > 0; if (key === 'headerCols') el.style.firstCol = v > 0; if (key === 'footerRows') el.style.totalRow = v > 0; });
export const setBandColor = (c) => T(t('tbl.bandColor'), (el) => { el.style.bandColor = c || null; if (c) el.style.banded = true; });

// ── insert ──
export function insertWorksheet(sheet) {
  const { normalizeWorksheet, sampleSheet, sheetSize } = sheet;
  const e = normalizeWorksheet(sampleSheet());
  const sz = sheetSize(e);
  const k = Math.min(1.6, 560 / sz.w);
  const el = makeElement('worksheet', { ...e, w: Math.round(sz.w * k), h: Math.round(sz.h * k), x: Math.round((store.doc.size.w - sz.w * k) / 2), y: Math.round((store.doc.size.h - sz.h * k) / 2), name: t('tbl.worksheet') });
  store.change(t('cmd.tblSheet'), () => { store.slide.elements.push(el); });
  store.select([el.id]);
  return el;
}
export function insertMatrixAsTable(matrix, at = null) {
  const w = Math.min(store.doc.size.w - 120, Math.max(240, Math.max(...matrix.map((r) => r.length)) * 150));
  const fields = G.tableFromMatrix(matrix, { w, rowH: 36 });
  const x = at ? at.x : Math.round((store.doc.size.w - fields.w) / 2), y = at ? at.y : Math.round((store.doc.size.h - fields.h) / 2);
  const el = makeElement('table', { ...fields, x, y, name: t('i.table') });
  recalcSilent(el);
  store.change(t('cmd.paste'), () => { store.slide.elements.push(el); });
  store.select([el.id]);
  return el;
}
function recalcSilent(el) { for (const it of G.anchorsIn(el)) if (/^=/.test(G.cellText(it.cell))) it.cell.raw = G.cellText(it.cell); recalc(el); }
export function pasteIntoCells(matrix) {
  const el = curTable();
  if (!el) return false;
  const rect = curRect(el);
  let out;
  T(t('cmd.paste'), (e) => { out = G.fillCells(e, rect.r0, rect.c0, matrix); for (const it of G.anchorsIn(e, out)) if (/^=/.test(G.cellText(it.cell))) it.cell.raw = G.cellText(it.cell); });
  if (out) setCellSel(el.id, { r: out.r0, c: out.c0 }, { r: out.r1, c: out.c1 });
  return true;
}
export function clearCells() { return T(t('cmd.delete'), (el, rect) => G.forCells(el, rect, (c) => { G.setCellText(c, ''); delete c.raw; delete c.value; })); }
