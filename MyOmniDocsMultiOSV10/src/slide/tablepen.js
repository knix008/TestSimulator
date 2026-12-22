// Drawing a table by hand on a slide, and its eraser (as the word processor's table pen):
//   draw   a rectangle dragged beside the tables becomes a table of one cell; a line dragged across a table
//          (mostly across or mostly down) cuts the cells it crosses — a new row or column boundary there.
//   erase  dragging over (or clicking on) the lines between cells merges the cells on both sides of each.
// tablePen(editor, 'draw' | 'erase') starts it (again: stops it); a bar has the two pens and Done; Escape ends.
import { colsOf, heightsOf, mergeCells, newCell, ownerOf, rowsOf, widthsOf } from './tablemodel.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const MIN = 4;
const spanOf = (cell) => [Math.max(1, cell?.rowSpan ?? 1), Math.max(1, cell?.gridSpan ?? 1)];
const edges = (list) => list.reduce((out, v) => [...out, out[out.length - 1] + v], [0]);

/** A column boundary at `x` (pt from the table's left), drawn through rows r0..r1: cells there are cut; elsewhere the new column joins the cell beside it. */
export function penSplitCol(el, x, r0, r1) {
  const t = el.table; const ws = widthsOf(el);
  const at = edges(ws);
  const k = at.findIndex((v, i) => i < ws.length && x > v && x < at[i + 1]);
  if (k < 0) return false;
  const a = x - at[k];
  if (a < MIN || ws[k] - a < MIN) return false;
  const adds = t.rows.map((row, ri) => {
    const [oi, oj] = ownerOf(t, ri, k);
    const owner = t.rows[oi][oj];
    const [h, w] = spanOf(owner);
    if (ri >= r0 && ri <= r1 && oi === ri && oj === k && h === 1 && w === 1) return newCell(owner, true);
    const add = { ...newCell(), hMerge: true };
    if (oi === ri) owner.gridSpan = w + 1; else add.vMerge = true;
    return add;
  });
  t.rows.forEach((row, ri) => row.splice(k + 1, 0, adds[ri]));
  ws.splice(k, 1, a, ws[k] - a);
  return true;
}

/** A row boundary at `y` (pt from the table's top), drawn through columns c0..c1. */
export function penSplitRow(el, y, c0, c1) {
  const t = el.table; const hs = heightsOf(el);
  const at = edges(hs);
  const k = at.findIndex((v, i) => i < hs.length && y > v && y < at[i + 1]);
  if (k < 0) return false;
  const a = y - at[k];
  if (a < MIN || hs[k] - a < MIN) return false;
  const row = t.rows[k].map((_, cj) => {
    const [oi, oj] = ownerOf(t, k, cj);
    const owner = t.rows[oi][oj];
    const [h, w] = spanOf(owner);
    if (cj >= c0 && cj <= c1 && oi === k && oj === cj && h === 1 && w === 1) return newCell(owner, true);
    const add = { ...newCell(), vMerge: true };
    if (oj === cj) owner.rowSpan = h + 1; else add.hMerge = true;
    return add;
  });
  t.rows.splice(k + 1, 0, row);
  hs.splice(k, 1, a, hs[k] - a);
  return true;
}

/** Merges the cells on both sides of every inner line the box { x0, y0, x1, y1 } (pt in the table) touches. → how many lines went. */
export function penErase(el, box) {
  const t = el.table;
  const xs = edges(widthsOf(el)); const ys = edges(heightsOf(el));
  const [R, K] = [rowsOf(t), colsOf(t)];
  const across = (a0, a1, b0, b1) => a0 <= b1 && a1 >= b0;
  const pairs = [];
  // Lines between columns k and k + 1, in row r.
  for (let k = 0; k < K - 1; k += 1) {
    if (xs[k + 1] < box.x0 - MIN || xs[k + 1] > box.x1 + MIN) continue;
    for (let r = 0; r < R; r += 1) if (across(ys[r], ys[r + 1], box.y0, box.y1)) pairs.push({ r0: r, c0: k, r1: r, c1: k + 1 });
  }
  // Lines between rows r and r + 1, in column c.
  for (let r = 0; r < R - 1; r += 1) {
    if (ys[r + 1] < box.y0 - MIN || ys[r + 1] > box.y1 + MIN) continue;
    for (let c = 0; c < K; c += 1) if (across(xs[c], xs[c + 1], box.x0, box.x1)) pairs.push({ r0: r, c0: c, r1: r + 1, c1: c });
  }
  let n = 0;
  for (const p of pairs) {
    // Already one cell: nothing between them any more.
    const [a, b] = [ownerOf(t, p.r0, p.c0), ownerOf(t, p.r1, p.c1)];
    if (a[0] === b[0] && a[1] === b[1]) continue;
    if (mergeCells(t, p)) n += 1;
  }
  return n;
}

/** Starts (or stops) the table pen on an editor. */
export function tablePen(editor, kind = 'draw') {
  const was = editor.tablePen;
  if (was) { was.stop(); if (was.kind === kind) return null; }
  if (editor.ink) editor.setInk(false);
  if (editor.editing) editor.finishEditing();
  editor.setTool?.(null);
  const host = document.createElement('div');
  host.className = `sl-tablepen ${kind === 'erase' ? 'erase' : ''}`;
  host.setAttribute('aria-label', t(kind === 'erase' ? 'tbgap.eraser' : 'tbgap.drawTable'));
  const guide = document.createElement('div');
  guide.className = 'sl-tablepen-guide';
  guide.hidden = true;
  host.append(guide);
  const bar = document.createElement('div');
  bar.className = 'mode-bar tablepen-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('tbgap.drawTable'));
  const state = { kind };
  const drawBar = () => {
    const choice = (id, glyph, label) => `<button type="button" class="mode-choice ${state.kind === id ? 'active' : ''}" data-pen="${id}" aria-pressed="${state.kind === id}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`;
    bar.innerHTML = `${choice('draw', 'tbDrawTable', t('tbgap.drawTable'))}${choice('erase', 'tbTableEraser', t('tbgap.eraser'))}<span class="mode-sep"></span><button type="button" class="mode-choice primary" data-pen="done" title="${escapeHtml(t('ink.done'))}">${icon('check')}<span>${escapeHtml(t('ink.done'))}</span></button>`;
    host.classList.toggle('erase', state.kind === 'erase');
  };
  const tableAt = (p, pad = 6) => [...(editor.slide?.elements ?? [])].reverse().find((el) => el.type === 'table' && !el.locked && p.x >= el.x - pad && p.x <= el.x + el.w + pad && p.y >= el.y - pad && p.y <= el.y + el.h + pad) ?? null;
  const showGuide = (a, b, line) => {
    const s = editor.scale;
    guide.hidden = false;
    guide.className = `sl-tablepen-guide ${state.kind === 'erase' ? 'erase' : line ? 'line' : ''}`;
    let [x0, y0, x1, y1] = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
    if (line === 'h') { y0 = a.y; y1 = a.y; }
    if (line === 'v') { x0 = a.x; x1 = a.x; }
    Object.assign(guide.style, { left: `${x0 * s}px`, top: `${y0 * s}px`, width: `${(x1 - x0) * s}px`, height: `${(y1 - y0) * s}px` });
  };
  /** What a drag did: a new table, a cut, or merged cells. */
  function apply(a, b) {
    const el = tableAt(a);
    if (state.kind === 'erase') {
      const target = el ?? tableAt(b);
      if (!target) return;
      const box = { x0: Math.min(a.x, b.x) - target.x, y0: Math.min(a.y, b.y) - target.y, x1: Math.max(a.x, b.x) - target.x, y1: Math.max(a.y, b.y) - target.y };
      // Tried on a copy first: nothing touched, no step to undo.
      if (penErase(JSON.parse(JSON.stringify(target)), box)) editor.change('tableErase', () => { penErase(editor.find(target.id), box); });
      editor.select(target.id);
      return;
    }
    const [dx, dy] = [Math.abs(b.x - a.x), Math.abs(b.y - a.y)];
    if (!el) {
      if (dx < 24 || dy < 12) return;
      const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
      editor.insert({ type: 'table', x, y, w: dx, h: dy, table: { rows: [[newCell()]], colWidths: [dx], rowHeights: [dy], firstRow: false, bandRows: false, style: 'grid' } }, { label: 'drawTable' });
      return;
    }
    if (Math.max(dx, dy) < 8) return;
    const local = (p) => ({ x: p.x - el.x, y: p.y - el.y });
    const [la, lb] = [local(a), local(b)];
    const cut = (x) => {
      if (dy > dx) {
        // A line down: the rows whose middles it passes.
        const ys = edges(heightsOf(x)); const [y0, y1] = [Math.min(la.y, lb.y), Math.max(la.y, lb.y)];
        const rows = ys.slice(0, -1).map((v, i) => i).filter((i) => (ys[i] + ys[i + 1]) / 2 >= y0 && (ys[i] + ys[i + 1]) / 2 <= y1);
        const mid = ys.findIndex((v, i) => i < ys.length - 1 && (y0 + y1) / 2 >= v && (y0 + y1) / 2 <= ys[i + 1]);
        const [r0, r1] = rows.length ? [rows[0], rows[rows.length - 1]] : [mid, mid];
        return r0 >= 0 && penSplitCol(x, (la.x + lb.x) / 2, r0, r1);
      } else {
        const xs = edges(widthsOf(x)); const [x0, x1] = [Math.min(la.x, lb.x), Math.max(la.x, lb.x)];
        const cols = xs.slice(0, -1).map((v, i) => i).filter((i) => (xs[i] + xs[i + 1]) / 2 >= x0 && (xs[i] + xs[i + 1]) / 2 <= x1);
        const mid = xs.findIndex((v, i) => i < xs.length - 1 && (x0 + x1) / 2 >= v && (x0 + x1) / 2 <= xs[i + 1]);
        const [c0, c1] = cols.length ? [cols[0], cols[cols.length - 1]] : [mid, mid];
        return c0 >= 0 && penSplitRow(x, (la.y + lb.y) / 2, c0, c1);
      }
    };
    if (cut(JSON.parse(JSON.stringify(el)))) editor.change('tablePen', () => { cut(editor.find(el.id)); });
    editor.select(el.id);
  }
  let from = null;
  host.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    try { host.setPointerCapture(event.pointerId); } catch { /* a test's pointer */ }
    from = editor.point(event);
  });
  host.addEventListener('pointermove', (event) => {
    if (!from) return;
    const p = editor.point(event);
    const inTable = state.kind === 'draw' && tableAt(from);
    showGuide(from, p, inTable ? (Math.abs(p.y - from.y) > Math.abs(p.x - from.x) ? 'v' : 'h') : '');
  });
  const end = (event) => {
    if (!from) return;
    const a = from; from = null;
    guide.hidden = true;
    if (event.type === 'pointerup') apply(a, editor.point(event));
    editor.ctx.refresh?.(editor, 'selection');
  };
  host.addEventListener('pointerup', end);
  host.addEventListener('pointercancel', end);
  bar.addEventListener('mousedown', (event) => event.preventDefault());
  bar.addEventListener('click', (event) => {
    const b = event.target.closest('[data-pen]');
    if (!b) return;
    event.stopPropagation();
    if (b.dataset.pen === 'done') { stop(); return; }
    state.kind = b.dataset.pen; editor.tablePen.kind = state.kind; drawBar();
  });
  const keys = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stop(); } };
  function stop() {
    host.remove(); bar.remove();
    document.removeEventListener('keydown', keys, true);
    editor.tablePen = null;
    editor.el.classList.remove('table-pen');
    editor.ctx.refresh?.(editor, 'mode');
    editor.focus?.();
  }
  editor.frame.append(host);
  editor.inkBarHost().append(bar);
  drawBar();
  editor.tablePen = { kind, stop, host, bar };
  editor.el.classList.add('table-pen');
  document.addEventListener('keydown', keys, true);
  editor.ctx.refresh?.(editor, 'mode');
  return editor.tablePen;
}
