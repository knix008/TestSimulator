// Draw table: a table drawn with the pointer (a rectangle on the page makes one; a line across a cell
// splits it; a line along a border draws that border in the pen's style), and the eraser, which takes a
// border away: the two cells become one where they can, else the line alone is gone (always so with
// Shift, and at the table's own edge).
//
// The table is worked on as a plan: its column widths and row heights (px) and each cell's place and
// spans; applyPlan writes the plan back to the DOM.
import { gridOf } from './tables.js';
import { cellX, setCellX, redrawKinds } from './tablelook.js';

const NEAR = 6;
const SIDES = { top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left' };

/** A cell's own border on one side: CSS ("0.5pt solid #000000"), 'hidden' (no line), or '' (the table's). */
export function setCellBorder(cell, side, css, kind = '') {
  cell.style[`border${SIDES[side]}`] = css || '';
  const n = SIDES[side] ? ['top', 'right', 'bottom', 'left'].indexOf(side) : -1;
  const { kinds } = cellX(cell);
  if (kinds) setCellX(cell, { kinds: kinds.map((k, i) => (i === n ? kind : k)) }); else if (kind) setCellX(cell, { kinds: ['', '', '', '', ''].map((k, i) => (i === n ? kind : k)) });
  if (kinds) redrawKinds(cell);
  if (['Top', 'Right', 'Bottom', 'Left'].some((s) => cell.style[`border${s}Style`])) cell.dataset.cellBorders = '1'; else delete cell.dataset.cellBorders;
}

/** The plan of a table as it is drawn now. zoom: screen px a page px. */
export function planOf(table, zoom = 1) {
  const grid = gridOf(table);
  const rows = [...table.rows];
  const cells = new Map();
  grid.forEach((line, r) => line.forEach((el, c) => { if (el && !cells.has(el)) cells.set(el, { el, r, c, rs: el.rowSpan, cs: el.colSpan }); }));
  const list = [...cells.values()];
  const box = table.getBoundingClientRect();
  const cols = Math.max(1, ...grid.map((l) => l.length));
  // The borders' places, from the cells that begin or end there.
  const xs = Array(cols + 1).fill(null);
  const ys = Array(rows.length + 1).fill(null);
  for (const cell of list) {
    const b = cell.el.getBoundingClientRect();
    xs[cell.c] ??= (b.left - box.left) / zoom;
    xs[cell.c + cell.cs] ??= (b.right - box.left) / zoom;
    ys[cell.r] ??= (b.top - box.top) / zoom;
    ys[cell.r + cell.rs] ??= (b.bottom - box.top) / zoom;
  }
  const fill = (list2, end) => { list2[0] ??= 0; list2[list2.length - 1] ??= end; for (let i = 1; i < list2.length - 1; i += 1) if (list2[i] === null) { let j = i; while (list2[j] === null) j += 1; list2[i] = list2[i - 1] + (list2[j] - list2[i - 1]) / (j - i + 1); } };
  fill(xs, box.width / zoom);
  fill(ys, box.height / zoom);
  return { table, xs, ys, cells: list };
}

const at = (edges, v) => { const i = edges.findIndex((e, k) => k > 0 && v < e); return i < 0 ? edges.length - 2 : i - 1; };
const nearest = (edges, v) => { let best = 0; edges.forEach((e, i) => { if (Math.abs(e - v) < Math.abs(edges[best] - v)) best = i; }); return Math.abs(edges[best] - v) <= NEAR ? best : -1; };
const blank = (like) => { const cell = document.createElement(like.tagName); cell.innerHTML = '<p><br></p>'; for (const name of ['backgroundColor', 'verticalAlign']) if (like.style[name]) cell.style[name] = like.style[name]; return cell; };

/** Splits the cells a line from (x0, y0) to (x1, y1) crosses (px from the table's corner). → the number split. */
export function splitAlong(plan, { x0, y0, x1, y1 }) {
  const across = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
  const key = across ? 'ys' : 'xs';
  const [pos, span] = across ? ['r', 'rs'] : ['c', 'cs'];
  const v = across ? (y0 + y1) / 2 : (x0 + x1) / 2;
  const [from, to] = across ? [Math.min(x0, x1), Math.max(x0, x1)] : [Math.min(y0, y1), Math.max(y0, y1)];
  const other = across ? plan.xs : plan.ys;
  const [op, os] = across ? ['c', 'cs'] : ['r', 'rs'];
  // The cells under the line: half of one is enough.
  const hit = plan.cells.filter((cell) => {
    const [a, b] = [other[cell[op]], other[cell[op] + cell[os]]];
    const inside = v > plan[key][cell[pos]] + 2 && v < plan[key][cell[pos] + cell[span]] - 2;
    return inside && Math.min(b, to) - Math.max(a, from) >= Math.min(24, (b - a) / 2);
  });
  if (!hit.length) return 0;
  let line = nearest(plan[key], v);
  if (line <= 0 || line >= plan[key].length - 1 || !hit.every((cell) => cell[pos] < line && line < cell[pos] + cell[span])) {
    // A new row (column) line: whatever spans it gets one more.
    const i = at(plan[key], v);
    line = i + 1;
    plan[key].splice(line, 0, v);
    for (const cell of plan.cells) { if (cell[pos] > i) cell[pos] += 1; else if (cell[pos] + cell[span] > i) cell[span] += 1; }
  }
  for (const cell of hit) {
    const rest = cell[pos] + cell[span] - line;
    cell[span] = line - cell[pos];
    plan.cells.push({ ...cell, el: blank(cell.el), [pos]: line, [span]: rest });
  }
  return hit.length;
}

/** The border near a point: { kind: 'v' | 'h', line, a, b } (the cells left / above and right / below; null outside the table), or null. */
export function borderAt(plan, x, y) {
  const inCell = (cx, cy) => plan.cells.find((c) => cx >= plan.xs[c.c] && cx < plan.xs[c.c + c.cs] && cy >= plan.ys[c.r] && cy < plan.ys[c.r + c.rs]) ?? null;
  let best = null;
  for (const [kind, edges, v] of [['v', plan.xs, x], ['h', plan.ys, y]]) {
    const line = nearest(edges, v);
    if (line < 0) continue;
    const d = Math.abs(edges[line] - v);
    if (best && best.d <= d) continue;
    const [a, b] = kind === 'v' ? [inCell(edges[line] - 1, y), inCell(edges[line] + 1, y)] : [inCell(x, edges[line] - 1), inCell(x, edges[line] + 1)];
    if (a !== b && (a || b)) best = { kind, line, a, b, d };
  }
  return best;
}

/** Draws (css) or hides ('hidden') the border between two cells. */
export function styleBorder({ kind, a, b }, css) {
  if (a) setCellBorder(a.el, kind === 'v' ? 'right' : 'bottom', css);
  if (b) setCellBorder(b.el, kind === 'v' ? 'left' : 'top', css);
}

const emptyCell = (el) => !el.textContent.trim() && !el.querySelector('img, table, .shape, .math, .field');

/** Takes a border away: the two cells become one when they line up (and not hideOnly). → 'merged' | 'hidden'. */
export function eraseBorder(plan, border, hideOnly = false) {
  const { kind, a, b } = border;
  const fits = a && b && (kind === 'v' ? a.r === b.r && a.rs === b.rs : a.c === b.c && a.cs === b.cs);
  if (hideOnly || !fits) { styleBorder(border, 'hidden'); return 'hidden'; }
  if (emptyCell(a.el)) { if (!emptyCell(b.el)) a.el.replaceChildren(...b.el.childNodes); } else if (!emptyCell(b.el)) a.el.append(...b.el.childNodes);
  if (kind === 'v') a.cs += b.cs; else a.rs += b.rs;
  b.el.remove();
  plan.cells.splice(plan.cells.indexOf(b), 1);
  return 'merged';
}

/** Row and column lines no cell begins at any more go away. */
function tidy(plan) {
  for (const [key, pos, span] of [['xs', 'c', 'cs'], ['ys', 'r', 'rs']]) {
    for (let i = plan[key].length - 2; i > 0; i -= 1) {
      if (plan.cells.some((c) => c[pos] === i)) continue;
      plan[key].splice(i, 1);
      for (const c of plan.cells) { if (c[pos] > i) c[pos] -= 1; else if (c[pos] + c[span] > i) c[span] -= 1; }
    }
  }
}

/** Writes the plan back: rows, cells in order, spans, column widths and row heights (pt). */
export function applyPlan(plan) {
  tidy(plan);
  const { table, cells, xs, ys } = plan;
  const pt = (v) => Math.round(v * 7.5) / 10;
  const rows = [...table.rows];
  const count = ys.length - 1;
  while (rows.length < count) { const tr = document.createElement('tr'); (rows[rows.length - 1] ?? table.tBodies[0]).after(tr); rows.push(tr); }
  for (const c of cells) { if (c.cs > 1) c.el.colSpan = c.cs; else c.el.removeAttribute('colspan'); if (c.rs > 1) c.el.rowSpan = c.rs; else c.el.removeAttribute('rowspan'); }
  rows.forEach((tr, r) => {
    if (r >= count) { tr.remove(); return; }
    tr.replaceChildren(...cells.filter((c) => c.r === r).sort((p, q) => p.c - q.c).map((c) => c.el));
    tr.style.height = `${pt(ys[r + 1] - ys[r])}pt`;
  });
  let group = table.querySelector(':scope > colgroup');
  if (!group) { group = document.createElement('colgroup'); table.insertBefore(group, table.querySelector(':scope > caption')?.nextSibling ?? table.firstChild); }
  const widths = xs.slice(1).map((x, i) => pt(x - xs[i]));
  group.innerHTML = widths.map((w) => `<col style="width:${w}pt">`).join('');
  table.style.width = `${widths.reduce((p, q) => p + q, 0).toFixed(1)}pt`;
  table.style.tableLayout = 'fixed';
}

/** A drawn rectangle as a new one-cell table of that size (px). */
export function drawnTable(width, height) {
  const pt = (v) => Math.round(v * 7.5) / 10;
  return `<table class="grid" data-borders="grid" style="width:${pt(width)}pt;table-layout:fixed;"><colgroup><col style="width:${pt(width)}pt"></colgroup><tbody><tr style="height:${pt(height)}pt"><td><p><br></p></td></tr></tbody></table>`;
}
