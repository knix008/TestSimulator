// package tables: mouse and keyboard on tables in the editing canvas —
//   cell selection (drag across cells, Shift+click, Shift+arrows), live resizing of column / row
//   borders, Draw Table / Draw Borders and Eraser tools, typing into cells, formulas while editing,
//   copy / paste of cell ranges (TSV + HTML: spreadsheets, word processors, web pages).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { findElement, makeElement } from '../core/model.js';
import { textHtml, parseTextDom } from '../render/text.js';
import { canvas } from '../editor/canvas.js';
import * as G from './grid.js';
import * as O from './tableOps.js';

const { tsel, tool, pen } = O;
const TOL = 5;   // px on screen

/** Geometry of a rendered table in slide px: X[0..nC], Y[0..nR] (relative to the element), origin. */
export function measure(el) {
  const node = canvas.elNode(el.id);
  const table = node?.querySelector('table.el-table');
  if (!table) return null;
  const z = canvas.zoom || 1;
  const tr0 = table.getBoundingClientRect();
  const X = [0];
  for (const w of el.cols) X.push(X.at(-1) + w);
  const Y = [0];
  for (const tr of table.querySelectorAll(':scope > tbody > tr')) Y.push((tr.getBoundingClientRect().bottom - tr0.top) / z);
  while (Y.length < el.rows.length + 1) Y.push(Y.at(-1) + (el.rows[Y.length - 1]?.h || 20));
  return { X, Y, node, table, tr0, z };
}
const cellAtPoint = (el, g, x, y) => {
  if (x < 0 || y < 0 || x > g.X.at(-1) || y > g.Y.at(-1)) return null;
  let c = 0; while (c < el.cols.length - 1 && x > g.X[c + 1]) c++;
  let r = 0; while (r < el.rows.length - 1 && y > g.Y[r + 1]) r++;
  const [ar, ac] = G.ownerMap(el)[r][c];
  return { r: ar, c: ac, gr: r, gc: c };
};
/** Nearest grid line under a slide point: { kind: 'v', b, r } | { kind: 'h', b, c } | null. */
function edgeAt(el, g, x, y, tol) {
  let best = null;
  for (let b = 0; b < g.X.length; b++) {
    const d = Math.abs(x - g.X[b]);
    if (d <= tol && y >= -tol && y <= g.Y.at(-1) + tol && (!best || d < best.d)) { let r = 0; while (r < el.rows.length - 1 && y > g.Y[r + 1]) r++; best = { kind: 'v', b, r, d }; }
  }
  for (let b = 0; b < g.Y.length; b++) {
    const d = Math.abs(y - g.Y[b]);
    if (d <= tol && x >= -tol && x <= g.X.at(-1) + tol && (!best || d < best.d)) { let c = 0; while (c < el.cols.length - 1 && x > g.X[c + 1]) c++; best = { kind: 'h', b, c, d }; }
  }
  return best;
}
/** Is the grid line inside a merged area (no border there)? */
function edgeCells(el, e) {
  const own = G.ownerMap(el);
  if (e.kind === 'v') return { a: e.b > 0 ? own[e.r][e.b - 1] : null, b: e.b < el.cols.length ? own[e.r][e.b] : null, sa: 'r', sb: 'l' };
  return { a: e.b > 0 ? own[e.b - 1][e.c] : null, b: e.b < el.rows.length ? own[e.b][e.c] : null, sa: 'b', sb: 't' };
}
export function setEdge(el, e, p) {
  const { a, b, sa, sb } = edgeCells(el, e);
  if (a && b && a[0] === b[0] && a[1] === b[1]) return false;
  const own = G.ownerMap(el);
  if (a) G.setSide(el, a[0], a[1], sa, p, own);
  else if (b) G.setSide(el, b[0], b[1], sb, p, own);
  return true;
}
/** Eraser on an inner line: merges the two cells when they form a rectangle, else removes the line. */
export function eraseEdge(el, e) {
  const { a, b } = edgeCells(el, e);
  if (a && b && !(a[0] === b[0] && a[1] === b[1])) {
    const A = el.rows[a[0]].cells[a[1]], B = el.rows[b[0]].cells[b[1]];
    const ra = { r0: a[0], c0: a[1], r1: a[0] + A.rowSpan - 1, c1: a[1] + A.colSpan - 1 }, rb = { r0: b[0], c0: b[1], r1: b[0] + B.rowSpan - 1, c1: b[1] + B.colSpan - 1 };
    const rect = e.kind === 'v' ? ra.r0 === rb.r0 && ra.r1 === rb.r1 : ra.c0 === rb.c0 && ra.c1 === rb.c1;
    if (rect) { G.mergeCells(el, { r0: Math.min(ra.r0, rb.r0), c0: Math.min(ra.c0, rb.c0), r1: Math.max(ra.r1, rb.r1), c1: Math.max(ra.c1, rb.c1) }); return 'merge'; }
  }
  setEdge(el, e, null);
  return 'none';
}

// ── overlay: selected cells ──
function drawCellSel(ov) {
  const el = O.curTable();
  if (!el || canvas.editing) return;
  if (tsel.id !== el.id || !tsel.a) return;
  const node = canvas.elNode(el.id);
  if (!node) return;
  const rect = O.curRect(el);
  const ovr = ov.getBoundingClientRect();
  let L = Infinity, T = Infinity, R = -Infinity, B = -Infinity;
  for (const it of G.anchorsIn(el, rect)) {
    const td = node.querySelector(`td[data-r="${it.r}"][data-c="${it.c}"]`);
    if (!td) continue;
    const r = td.getBoundingClientRect();
    L = Math.min(L, r.left); T = Math.min(T, r.top); R = Math.max(R, r.right); B = Math.max(B, r.bottom);
  }
  if (!Number.isFinite(L)) return;
  const d = document.createElement('div');
  d.className = 'tbl-cellsel';
  d.dataset.rect = `${rect.r0},${rect.c0},${rect.r1},${rect.c1}`;
  d.style.cssText = `position:absolute;left:${L - ovr.left}px;top:${T - ovr.top}px;width:${R - L}px;height:${B - T}px;`;
  ov.appendChild(d);
}

// ── pointer ──
function hook(e, hit, p) {
  if (tool.kind) return toolDown(e, hit, p);
  if (!hit || hit.type !== 'table') { if (tsel.id) O.clearCellSel(); return false; }
  const selected = store.selection.length === 1 && store.selection[0] === hit.id;
  if (!selected || hit.locked) { if (tsel.id && tsel.id !== hit.id) O.clearCellSel(); return false; }
  const g = measure(hit);
  if (!g) return false;
  const x = p.x - hit.x, y = p.y - hit.y;
  const tol = TOL / g.z;
  // the frame: a few px inside the outer edge still moves the table
  if (x < -tol || y < -tol || x > g.X.at(-1) + tol || y > g.Y.at(-1) + tol) return false;
  const edge = edgeAt(hit, g, x, y, tol);
  if (edge && edge.b > 0 && ((edge.kind === 'v' && edge.b <= hit.cols.length) || (edge.kind === 'h' && edge.b <= hit.rows.length))) { startResize(e, hit, g, edge); return true; }
  const cell = cellAtPoint(hit, g, x, y);
  if (!cell) return false;
  if (e.shiftKey && tsel.id === hit.id && tsel.a) { O.setCellSel(hit.id, tsel.a, { r: cell.r, c: cell.c }); return true; }
  startCellDrag(e, hit, g, cell);
  return true;
}

function track(e, move, up) {
  const mv = (ev) => move(ev);
  const end = (ev) => { window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', end, true); window.removeEventListener('pointercancel', end, true); up(ev); };
  window.addEventListener('pointermove', mv, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
}

function startCellDrag(e, el, g, cell) {
  const start = { r: cell.r, c: cell.c };
  const x0 = e.clientX, y0 = e.clientY;
  let moved = false;
  O.setCellSel(el.id, start);
  track(e, (ev) => {
    if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 4) moved = true;
    const sp = canvas.toSlide(ev);
    const c = cellAtPoint(el, g, Math.max(0, Math.min(g.X.at(-1) - 0.5, sp.x - el.x)), Math.max(0, Math.min(g.Y.at(-1) - 0.5, sp.y - el.y)));
    if (c && (c.gr !== tsel.f?.r || c.gc !== tsel.f?.c)) { tsel.f = { r: c.gr, c: c.gc }; canvas.drawOverlay(); store.emit('tableSel'); }
  }, () => {
    const rect = O.curRect(el);
    const one = G.anchorsIn(el, rect).length === 1;
    if (!moved || one) { O.clearCellSel(); canvas.beginEdit(el.id, start, e); }
  });
}

function startResize(e, el, g, edge) {
  const v = edge.kind === 'v';
  const cols0 = [...el.cols], rows0 = el.rows.map((r) => r.h);
  const p0 = canvas.toSlide(e);
  const cols = [...cols0], rowsH = [...rows0];
  const colEls = [...g.table.querySelectorAll('col')];
  const trs = [...g.table.querySelectorAll(':scope > tbody > tr')];
  const guide = document.createElement('div');
  guide.className = `tbl-guide ${v ? 'v' : 'h'}`;
  canvas.overlay.appendChild(guide);
  const ovr = canvas.overlay.getBoundingClientRect();
  const place = () => {
    const tr = g.table.getBoundingClientRect();
    if (v) { const x = tr.left + cols.slice(0, edge.b).reduce((s, w) => s + w, 0) * g.z; guide.style.cssText = `left:${x - ovr.left}px;top:${tr.top - ovr.top}px;height:${tr.height}px`; }
    else { const y = trs[edge.b - 1].getBoundingClientRect().bottom; guide.style.cssText = `top:${y - ovr.top}px;left:${tr.left - ovr.left}px;width:${tr.width}px`; }
  };
  place();
  document.body.classList.add(v ? 'tbl-col-resizing' : 'tbl-row-resizing');
  track(e, (ev) => {
    const p = canvas.toSlide(ev);
    if (v) {
      const tmp = { cols: [...cols0] };
      G.moveColBoundary(tmp, edge.b, p.x - p0.x);
      cols.splice(0, cols.length, ...tmp.cols);
      colEls.forEach((c, i) => { c.style.width = `${cols[i]}px`; });
      g.table.style.width = `${cols.reduce((s, w) => s + w, 0)}px`;
    } else {
      const tmp = { rows: rows0.map((h) => ({ h })) };
      G.moveRowBoundary(tmp, edge.b, p.y - p0.y);
      tmp.rows.forEach((r, i) => { rowsH[i] = r.h; if (trs[i]) trs[i].style.height = `${r.h}px`; });
    }
    place();
  }, () => {
    guide.remove();
    document.body.classList.remove('tbl-col-resizing', 'tbl-row-resizing');
    const changed = v ? cols.some((w, i) => Math.abs(w - cols0[i]) > 0.2) : rowsH.some((h, i) => Math.abs(h - rows0[i]) > 0.2);
    if (!changed) return;
    store.change(t(v ? 'tbl.colWidth' : 'tbl.rowHeight'), () => {
      const f = findElement(store.slide, el.id);
      if (!f) return;
      if (v) f.el.cols = cols; else f.el.rows.forEach((r, i) => { r.h = rowsH[i]; });
      G.syncSize(f.el);
    });
  });
}

// ── Draw Table / Draw Borders / Eraser ──
function toolDown(e, hit, p) {
  if (tool.kind === 'draw' && (!hit || hit.type !== 'table')) { drawNewTable(e, p); return true; }
  if (!hit || hit.type !== 'table') return false;
  store.select([hit.id]);
  const g = measure(hit);
  if (!g) return true;
  const tol = (TOL + 1) / g.z;
  const pts = [{ x: p.x - hit.x, y: p.y - hit.y }];
  const ln = document.createElement('div');
  ln.className = `tbl-pen-trail ${tool.kind}`;
  canvas.overlay.appendChild(ln);
  const ovr = canvas.overlay.getBoundingClientRect();
  const x0 = e.clientX, y0 = e.clientY;
  track(e, (ev) => {
    const sp = canvas.toSlide(ev);
    pts.push({ x: sp.x - hit.x, y: sp.y - hit.y });
    const x1 = ev.clientX, y1 = ev.clientY;
    const len = Math.hypot(x1 - x0, y1 - y0), ang = Math.atan2(y1 - y0, x1 - x0);
    ln.style.cssText = `left:${x0 - ovr.left}px;top:${y0 - ovr.top}px;width:${len}px;transform:rotate(${ang}rad)`;
  }, () => {
    ln.remove();
    const a = pts[0], b = pts.at(-1);
    store.change(t(tool.kind === 'draw' ? 'cmd.tblDrawTable' : 'cmd.tblEraser'), () => {
      const f = findElement(store.slide, hit.id);
      if (!f) return;
      const el = f.el;
      const startEdge = edgeAt(el, g, a.x, a.y, tol);
      const dx = b.x - a.x, dy = b.y - a.y;
      if (tool.kind === 'erase') {
        // diagonal lines under the path
        const seen = new Set();
        for (const q of pts) {
          const e2 = edgeAt(el, g, q.x, q.y, tol);
          if (e2) { const k = `${e2.kind}${e2.b},${e2.r ?? e2.c}`; if (!seen.has(k)) { seen.add(k); eraseEdge(el, e2); } continue; }
          const c = cellAtPoint(el, g, q.x, q.y);
          if (!c) continue;
          const cell = el.rows[c.r].cells[c.c];
          const cx0 = g.X[c.c], cy0 = g.Y[c.r], cw = g.X[c.c + cell.colSpan] - cx0, ch = g.Y[c.r + cell.rowSpan] - cy0;
          const u = (q.x - cx0) / cw, w = (q.y - cy0) / ch;
          const near = (d) => d * Math.min(cw, ch) <= tol * 1.5;
          if (near(Math.abs(u - w))) G.setSide(el, c.r, c.c, 'd1', null);
          if (near(Math.abs(u + w - 1))) G.setSide(el, c.r, c.c, 'd2', null);
        }
      } else if (startEdge || Math.hypot(dx, dy) < 6 / g.z) {
        // along grid lines: the pen's border on every segment the path touched
        const seen = new Set();
        for (const q of pts) {
          const e2 = edgeAt(el, g, q.x, q.y, tol);
          if (!e2) continue;
          const k = `${e2.kind}${e2.b},${e2.r ?? e2.c}`;
          if (!seen.has(k)) { seen.add(k); setEdge(el, e2, { ...pen }); }
        }
      } else {
        const c = cellAtPoint(el, g, a.x, a.y);
        if (!c) return;
        const cell = el.rows[c.r].cells[c.c];
        if (Math.abs(dx) > 2.5 * Math.abs(dy)) {
          // a horizontal line through a cell splits it into two rows at that height
          const y = (a.y + b.y) / 2;
          if (cell.rowSpan === 1) { const top = g.Y[c.r], hh = g.Y[c.r + 1] - top; const f1 = Math.min(0.85, Math.max(0.15, (y - top) / hh)); G.subdivideRow(el, c.r, 2, [f1, 1 - f1]); restrictSplit(el, c, 'row'); }
          else G.splitCells(el, { r0: c.r, c0: c.c, r1: c.r, c1: c.c }, 2, 1);
        } else if (Math.abs(dy) > 2.5 * Math.abs(dx)) {
          const x = (a.x + b.x) / 2;
          if (cell.colSpan === 1) { const left = g.X[c.c], ww = g.X[c.c + 1] - left; const f1 = Math.min(0.85, Math.max(0.15, (x - left) / ww)); G.subdivideCol(el, c.c, 2, [f1, 1 - f1]); restrictSplit(el, c, 'col'); }
          else G.splitCells(el, { r0: c.r, c0: c.c, r1: c.r, c1: c.c }, 1, 2);
        } else G.setSide(el, c.r, c.c, dx * dy > 0 ? 'd1' : 'd2', { ...pen });
      }
      G.syncSize(el);
    });
  });
  return true;
}
/** After subdividing a grid row / column for one cell: only that cell is split, the others span the new line. */
function restrictSplit(el, c, kind) {
  const cell = el.rows[c.r].cells[c.c];
  if (kind === 'row') {
    // subdivideRow made every cell of the row span 2 rows: the drawn cell becomes two cells
    cell.rowSpan = 1;
    for (let x = c.c; x < c.c + cell.colSpan; x++) { const n = el.rows[c.r + 1].cells[x]; n.merged = x !== c.c; n.rowSpan = 1; n.colSpan = x === c.c ? cell.colSpan : 1; }
  } else {
    cell.colSpan = 1;
    for (let y = c.r; y < c.r + cell.rowSpan; y++) { const n = el.rows[y].cells[c.c + 1]; n.merged = y !== c.r; n.colSpan = 1; n.rowSpan = y === c.r ? cell.rowSpan : 1; }
  }
  G.fixSpans(el);
}

function drawNewTable(e, p0) {
  const box = document.createElement('div');
  box.className = 'tbl-draw-box';
  canvas.overlay.appendChild(box);
  const ovr = canvas.overlay.getBoundingClientRect();
  const x0 = e.clientX, y0 = e.clientY;
  let p1 = p0;
  track(e, (ev) => {
    p1 = canvas.toSlide(ev);
    box.style.cssText = `left:${Math.min(x0, ev.clientX) - ovr.left}px;top:${Math.min(y0, ev.clientY) - ovr.top}px;width:${Math.abs(ev.clientX - x0)}px;height:${Math.abs(ev.clientY - y0)}px`;
  }, () => {
    box.remove();
    const w = Math.abs(p1.x - p0.x), h = Math.abs(p1.y - p0.y);
    if (w < 16 || h < 12) return;
    const el = makeElement('table', { x: Math.min(p0.x, p1.x), y: Math.min(p0.y, p1.y), w, h, name: t('i.table'), cols: [w], rows: [{ h, cells: [G.blankCell()] }] });
    el.style.styleId = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';   // drawn tables start without a style
    el.style.header = false; el.style.banded = false;
    G.applyBorders(el, G.fullRect(el), 'all', { ...pen });
    store.change(t('cmd.tblDrawTable'), () => { store.slide.elements.push(el); });
    store.select([el.id]);
  });
}

// ── keyboard ──
const dialogOpen = () => !!document.querySelector('.dialog-overlay.visible, .msm-popover');
function onKey(e) {
  // Tab while editing a cell: the next / previous cell that is not covered by a merge
  if (canvas.editing?.cell && e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
    const ed = canvas.editing;
    const f = findElement(store.slide, ed.id);
    if (!f || f.el.type !== 'table') return;
    const el = f.el, nR = el.rows.length, nC = el.cols.length;
    const own = G.ownerMap(el);
    const dir = e.shiftKey ? -1 : 1;
    let i = ed.cell.r * nC + ed.cell.c;
    for (;;) {
      i += dir;
      if (i < 0) { i = 0; break; }
      if (i >= nR * nC) return;   // past the last cell: the canvas adds a row
      const r = Math.floor(i / nC), c = i % nC;
      if (own[r][c][0] === r && own[r][c][1] === c) break;
    }
    e.preventDefault(); e.stopImmediatePropagation();
    const id = ed.id;
    canvas.endEdit();
    canvas.beginEdit(id, { r: Math.floor(i / nC), c: i % nC });
    return;
  }
  if (!store.doc || canvas.editing || dialogOpen()) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if (tool.kind && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); O.setTableTool(tool.kind); return; }
  const el = O.curTable();
  if (!el || tsel.id !== el.id || !tsel.a) return;
  const nR = el.rows.length, nC = el.cols.length;
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  const mod = e.ctrlKey || e.metaKey;
  const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  if (arrows[e.key] && !mod && !e.altKey) {
    stop();
    const [dr, dc] = arrows[e.key];
    const base = e.shiftKey ? tsel.f || tsel.a : tsel.a;
    const cell = el.rows[base.r]?.cells[base.c];
    const step = (v, d, span, n) => Math.max(0, Math.min(n - 1, d > 0 ? v + (span || 1) : v + d));
    const nxt = { r: step(base.r, dr, dr > 0 && !e.shiftKey ? cell?.rowSpan : 1, nR), c: step(base.c, dc, dc > 0 && !e.shiftKey ? cell?.colSpan : 1, nC) };
    if (e.shiftKey) O.setCellSel(el.id, tsel.a, nxt);
    else { const [ar, ac] = G.ownerMap(el)[nxt.r][nxt.c]; O.setCellSel(el.id, { r: ar, c: ac }); }
    return;
  }
  if (e.key === 'Tab') {
    stop();
    const own = G.ownerMap(el);
    let i = tsel.a.r * nC + tsel.a.c;
    const dir = e.shiftKey ? -1 : 1;
    for (let k = 0; k < nR * nC; k++) { i = (i + dir + nR * nC) % (nR * nC); const r = Math.floor(i / nC), c = i % nC; if (own[r][c][0] === r && own[r][c][1] === c) { O.setCellSel(el.id, { r, c }); break; } }
    return;
  }
  if (e.key === 'Escape') { stop(); O.clearCellSel(); return; }
  if (e.key === 'Enter' || e.key === 'F2') { stop(); const a = { ...tsel.a }; O.clearCellSel(); canvas.beginEdit(el.id, a); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { stop(); O.clearCells(); return; }
  if (mod && !e.shiftKey && !e.altKey && (e.key === 'c' || e.key === 'C' || e.key === 'x' || e.key === 'X')) {
    stop();
    const rect = O.curRect(el);
    pendingCopy = { tsv: G.toTSV(el, rect), html: G.toHtml(el, rect) };
    cellClip = { tsv: pendingCopy.tsv, matrix: matrixOf(el, rect) };
    try { document.execCommand('copy'); } catch { /* */ }
    pendingCopy = null;
    if (/[xX]/.test(e.key)) O.clearCells();
    return;
  }
  if (mod && !e.shiftKey && !e.altKey && (e.key === 'v' || e.key === 'V')) {
    // let the browser raise the paste event (system clipboard: spreadsheets, web pages …)
    e.stopImmediatePropagation();
    pasteArmed = Date.now();
    return;
  }
  if (e.key.length === 1 && !mod && !e.altKey) {
    stop();
    const a = { ...tsel.a };
    O.clearCellSel();
    canvas.beginEdit(el.id, a);
    if (canvas.editing) {
      const r = document.createRange(); r.selectNodeContents(canvas.editing.el);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      document.execCommand('insertText', false, e.key);
    }
  }
}
let pendingCopy = null, cellClip = null, pasteArmed = 0;
function matrixOf(el, rect) {
  const own = G.ownerMap(el);
  const out = [];
  for (let r = rect.r0; r <= rect.r1; r++) { const row = []; for (let c = rect.c0; c <= rect.c1; c++) { const [ar, ac] = own[r][c]; row.push(ar === r && ac === c ? { text: el.rows[r].cells[c].raw ?? G.cellText(el.rows[r].cells[c]) } : { text: '', merged: true }); } out.push(row); }
  return out;
}
function onCopy(e) {
  if (!pendingCopy) return;
  e.preventDefault();
  e.clipboardData.setData('text/plain', pendingCopy.tsv);
  e.clipboardData.setData('text/html', pendingCopy.html);
}
/** Paste: an HTML table or tab-separated text → into the selected cells, else a new table. */
export function handlePasteData({ html, text }, { forceNew = false } = {}) {
  let matrix = html ? G.parseHtmlTable(html) : null;
  if (!matrix && text && cellClip && text === cellClip.tsv) matrix = cellClip.matrix;
  if (!matrix && text && G.looksTabular(text)) matrix = G.parseTSV(text);
  const el = O.curTable();
  const inCells = !forceNew && el && O.hasCellSel(el);
  if (!matrix) {
    if (inCells && text != null && text !== '') { O.pasteIntoCells([[{ text: text.replace(/\r?\n$/, '') }]]); return true; }
    return false;
  }
  if (inCells) return O.pasteIntoCells(matrix);
  O.insertMatrixAsTable(matrix);
  return true;
}
/** Paste Table (menu): the system clipboard's HTML table / TSV → the selected cells or a new table. */
export async function pasteFromClipboard() {
  let html = '', text = '';
  try {
    const items = await navigator.clipboard.read();
    for (const it of items) {
      if (it.types.includes('text/html')) html = await (await it.getType('text/html')).text();
      if (it.types.includes('text/plain')) text = await (await it.getType('text/plain')).text();
    }
  } catch { try { text = await navigator.clipboard.readText(); } catch { /* no permission */ } }
  if (!text && !html && cellClip) text = cellClip.tsv;
  if (handlePasteData({ html: /<table/i.test(html) ? html : '', text })) return true;
  if (text.trim()) { O.insertMatrixAsTable(text.replace(/\r?\n$/, '').split(/\r?\n/).map((l) => [{ text: l }])); return true; }   // lines → a one-column table
  const { toast } = await import('../editor/dialogs.js');
  toast(t('msg.nothingToPaste'));
  return false;
}
function onPaste(e) {
  if (!store.doc || canvas.editing && !canvas.editing.cell) return;
  if (dialogOpen() || e.target.closest?.('input, textarea, #inspector')) return;
  const html = e.clipboardData?.getData('text/html') || '';
  const text = e.clipboardData?.getData('text/plain') || '';
  if (e.clipboardData?.files?.length && !html && !text) return;
  // editing a cell: one value types in place, a range of cells fills the table from this cell
  if (canvas.editing?.cell) {
    const multi = (html && /<table/i.test(html)) || G.looksTabular(text);
    if (!multi) return;
    const { id, cell } = canvas.editing;
    canvas.endEdit();
    store.select([id]);
    O.setCellSel(id, cell);
  }
  const tabular = (html && /<table/i.test(html)) || G.looksTabular(text);
  const el = O.curTable();
  if (!tabular && !(el && O.hasCellSel(el) && Date.now() - pasteArmed < 2000)) return;
  if (handlePasteData({ html: /<table/i.test(html) ? html : '', text })) { e.preventDefault(); e.stopImmediatePropagation(); }
}

// ── formulas while editing: the cell shows what was typed ──
let editCell = null;
function onEditStart(ed) {
  editCell = null;
  if (!ed?.cell) return;
  const f = findElement(store.slide, ed.id);
  if (!f || f.el.type !== 'table') return;
  editCell = { id: ed.id, ...ed.cell, shown: null };
  const cell = f.el.rows[ed.cell.r]?.cells[ed.cell.c];
  editCell.shown = cell ? G.cellText(cell) : null;
  if (cell?.raw == null) return;
  const tb = JSON.parse(JSON.stringify(cell.text));
  G.setCellText({ text: tb }, cell.raw);
  ed.el.innerHTML = textHtml(tb, store.doc.theme);
  ed.before = JSON.stringify(parseTextDom(ed.el, cell.text));
  const r = document.createRange(); r.selectNodeContents(ed.el); r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
function onEditEnd() {
  const ec = editCell;
  editCell = null;
  if (!ec) return;
  const f = findElement(store.slide, ec.id);
  if (!f || f.el.type !== 'table') return;
  const el = f.el;
  const cell = el.rows[ec.r]?.cells[ec.c];
  const typed = cell && G.cellText(cell) !== ec.shown ? O.cellTyped(el, ec.r, ec.c) : false;   // unchanged: the formula stays
  if (typed || O.needsRecalc(el)) O.silentFix(() => { O.recalc(el); });
}

// ── rows grow with their text: row heights follow the rendered table ──
function fitTables() {
  if (!canvas.slideEl || !store.slide || canvas.editing) return;
  const fixes = [];
  for (const e of store.slide.elements) {
    if (e.type !== 'table') continue;
    const node = canvas.elNode(e.id);
    const table = node?.querySelector('table.el-table');
    if (!table || !table.offsetParent) continue;
    const z = canvas.zoom || 1;
    const trs = [...table.querySelectorAll(':scope > tbody > tr')];
    const hs = trs.map((tr) => tr.getBoundingClientRect().height / z);
    const tw = e.cols.reduce((s, w) => s + w, 0);
    const th = hs.reduce((s, h) => s + h, 0);
    const grow = hs.some((h, i) => e.rows[i] && h > e.rows[i].h + 0.75);
    if (grow || Math.abs(tw - e.w) > 0.5 || (th > 0 && Math.abs(th - e.h) > 0.75)) fixes.push(() => { hs.forEach((h, i) => { if (e.rows[i] && h > e.rows[i].h + 0.75) e.rows[i].h = Math.round(h * 100) / 100; }); e.w = tw; e.h = e.rows.reduce((s, r) => s + r.h, 0); });
  }
  if (fixes.length) O.silentFix(() => fixes.forEach((f) => f()));
}

function onHover(e) {
  if (e.buttons || tool.kind) return;
  const el = O.curTable();
  const scroll = canvas.scroll;
  let cur = '';
  if (el && !el.locked && !canvas.editing) {
    const g = measure(el);
    if (g) {
      const p = canvas.toSlide(e);
      const edge = edgeAt(el, g, p.x - el.x, p.y - el.y, TOL / g.z);
      if (edge && edge.b > 0) cur = edge.kind === 'v' ? 'col-resize' : 'row-resize';
    }
  }
  if (scroll.dataset.tblCursor !== cur) { scroll.dataset.tblCursor = cur; scroll.style.cursor = cur; }
}

let inited = false;
export function initTableCanvas() {
  if (inited || !canvas.scroll) return;
  inited = true;
  canvas.tableHook = hook;
  canvas.on('overlayDone', (ov) => drawCellSel(ov));
  canvas.on('editStart', onEditStart);
  canvas.on('editEnd', onEditEnd);
  const refit = canvas.refit.bind(canvas);
  canvas.refit = () => { refit(); fitTables(); };
  store.on('selection', () => { const el = O.curTable(); if (tsel.id && (!el || el.id !== tsel.id)) O.clearCellSel(); });
  store.on('slide', () => { if (tsel.id) O.clearCellSel(); });
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('copy', onCopy, true);
  document.addEventListener('paste', onPaste, true);
  canvas.scroll.addEventListener('pointermove', onHover);
}
