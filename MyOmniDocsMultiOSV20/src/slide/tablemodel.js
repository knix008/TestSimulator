// A slide's table as data: rows, columns, merged and split cells. A merged cell keeps its spans at its top
// left; the cells it covers carry hMerge (beside it) or vMerge (below it).
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export const rowsOf = (t) => t.rows.length;
export const colsOf = (t) => t.rows[0]?.length ?? 0;
export const widthsOf = (el) => { const n = colsOf(el.table); const w = el.table.colWidths; return w?.length === n ? w : (el.table.colWidths = Array.from({ length: n }, () => el.w / Math.max(1, n))); };
export const heightsOf = (el) => { const n = rowsOf(el.table); const h = el.table.rowHeights; return h?.length === n ? h : (el.table.rowHeights = Array.from({ length: n }, () => el.h / Math.max(1, n))); };
const sum = (list) => list.reduce((a, b) => a + b, 0);

/** A new empty cell with the look of `like` (its text's format, margins and alignment, its fill when `fill`). */
export function newCell(like = null, fill = false) {
  const p = like?.text?.paragraphs?.[0];
  const run = { size: 14, ...(p?.runs?.[0] ?? {}), text: '' };
  delete run.field; delete run.link;
  const { paragraphs: _p, ...body } = clone(like?.text ?? {});
  void _p;
  return { text: { ...body, vAlign: like?.text?.vAlign ?? 'middle', paragraphs: [{ ...(p?.align ? { align: p.align } : {}), runs: [run] }] }, ...(fill && like?.fill ? { fill: clone(like.fill) } : {}) };
}

/** The top left cell of whatever covers (r, c). */
export function ownerOf(t, r, c) {
  let [i, j] = [r, c];
  while (j > 0 && t.rows[i]?.[j]?.hMerge) j -= 1;
  while (i > 0 && t.rows[i]?.[j]?.vMerge) i -= 1;
  while (j > 0 && t.rows[i]?.[j]?.hMerge) j -= 1;
  return [i, j];
}
const spanOf = (cell) => [Math.max(1, cell?.rowSpan ?? 1), Math.max(1, cell?.gridSpan ?? 1)];
/** A block of cells grown until no merged cell sticks out: { r0, c0, r1, c1 } (all inside). */
export function wholeBlock(t, { r0, c0, r1, c1 }) {
  let b = { r0: Math.min(r0, r1), c0: Math.min(c0, c1), r1: Math.max(r0, r1), c1: Math.max(c0, c1) };
  for (;;) {
    const was = JSON.stringify(b);
    for (let r = b.r0; r <= b.r1; r += 1) for (let c = b.c0; c <= b.c1; c += 1) {
      const [i, j] = ownerOf(t, r, c); const [h, w] = spanOf(t.rows[i][j]);
      b = { r0: Math.min(b.r0, i), c0: Math.min(b.c0, j), r1: Math.max(b.r1, i + h - 1), c1: Math.max(b.c1, j + w - 1) };
    }
    if (JSON.stringify(b) === was) return b;
  }
}
/** The cells of a block that show (not covered by others): [[r, c, cell]]. */
export function cellsIn(t, b) {
  const out = [];
  for (let r = b.r0; r <= b.r1; r += 1) for (let c = b.c0; c <= b.c1; c += 1) { const cell = t.rows[r]?.[c]; if (cell && !cell.hMerge && !cell.vMerge) out.push([r, c, cell]); }
  return out;
}
/** Marks what a spanning cell covers. */
function cover(t, r, c, h, w) {
  for (let i = r; i < r + h; i += 1) for (let j = c; j < c + w; j += 1) {
    const cell = t.rows[i]?.[j];
    if (!cell) continue;
    delete cell.hMerge; delete cell.vMerge; delete cell.gridSpan; delete cell.rowSpan;
    if (i === r && j === c) { if (w > 1) cell.gridSpan = w; if (h > 1) cell.rowSpan = h; } else { if (j > c) cell.hMerge = true; if (i > r) cell.vMerge = true; }
  }
}

export function insertRow(el, at) {
  const t = el.table; const n = colsOf(t); const hs = heightsOf(el);
  const like = t.rows[at > 0 ? at - 1 : 0] ?? [];
  const row = Array.from({ length: n }, (_, c) => newCell(like[c]?.hMerge || like[c]?.vMerge ? null : like[c]));
  // A merged cell the new row goes through grows.
  if (at > 0 && at < t.rows.length) for (let c = 0; c < n; c += 1) {
    if (!t.rows[at][c].vMerge) continue;
    const [i, j] = ownerOf(t, at, c);
    if (j === c) t.rows[i][j].rowSpan = (t.rows[i][j].rowSpan ?? 1) + 1;
    row[c] = { ...newCell(), vMerge: true, ...(j < c ? { hMerge: true } : {}) };
  }
  const h = hs[Math.max(0, at - 1)] ?? 30;
  t.rows.splice(at, 0, row); hs.splice(at, 0, h);
  el.h += h;
}
export function insertCol(el, at) {
  const t = el.table; const ws = widthsOf(el); const old = colsOf(t);
  t.rows.forEach((row, r) => {
    const like = row[at > 0 ? at - 1 : 0];
    let cell = newCell(like?.hMerge || like?.vMerge ? null : like, true);
    if (at > 0 && at < old && row[at].hMerge) {
      const [i, j] = ownerOf(t, r, at);
      if (i === r) t.rows[i][j].gridSpan = (t.rows[i][j].gridSpan ?? 1) + 1;
      cell = { ...newCell(), hMerge: true, ...(i < r ? { vMerge: true } : {}) };
    }
    row.splice(at, 0, cell);
  });
  // The table keeps its width: the columns make room.
  const w = ws[Math.max(0, at - 1)] ?? el.w / Math.max(1, old);
  ws.splice(at, 0, w);
  const k = el.w / sum(ws);
  t.colWidths = ws.map((x) => x * k);
}
export function removeRow(el, at) {
  const t = el.table;
  if (t.rows.length <= 1) return false;
  const hs = heightsOf(el);
  for (let c = 0; c < colsOf(t); c += 1) {
    const cell = t.rows[at][c];
    if (cell.vMerge) { const [i, j] = ownerOf(t, at, c); if (j === c) t.rows[i][j].rowSpan -= 1; } else if ((cell.rowSpan ?? 1) > 1) {
      // The cell moves down to the next row.
      const [h, w] = spanOf(cell);
      t.rows[at + 1][c] = { ...cell, rowSpan: h - 1 };
      const keep = t.rows[at + 1][c];
      cover(t, at + 1, c, h - 1, w); if (w > 1) keep.gridSpan = w; if (h > 2) keep.rowSpan = h - 1;
    }
  }
  el.h = Math.max(10, el.h - (hs[at] ?? 0));
  t.rows.splice(at, 1); hs.splice(at, 1);
  return true;
}
export function removeCol(el, at) {
  const t = el.table;
  if (colsOf(t) <= 1) return false;
  const ws = widthsOf(el);
  for (let r = 0; r < t.rows.length; r += 1) {
    const cell = t.rows[r][at];
    if (cell.hMerge) { const [i, j] = ownerOf(t, r, at); if (i === r) t.rows[i][j].gridSpan -= 1; } else if ((cell.gridSpan ?? 1) > 1) { const [h, w] = spanOf(cell); t.rows[r][at + 1] = { ...cell }; cover(t, r, at + 1, h, w - 1); }
  }
  t.rows.forEach((row) => row.splice(at, 1));
  ws.splice(at, 1);
  const k = el.w / sum(ws);
  t.colWidths = ws.map((x) => x * k);
  return true;
}

const hasText = (cell) => (cell.text?.paragraphs ?? []).some((p) => (p.runs ?? []).some((r) => r.text || r.field));
export function mergeCells(t, block) {
  const b = wholeBlock(t, block);
  const list = cellsIn(t, b);
  if (list.length < 2) return false;
  const [, , first] = list[0];
  const texts = list.filter(([, , x]) => hasText(x)).flatMap(([, , x]) => x.text.paragraphs);
  if (texts.length) first.text.paragraphs = clone(texts);
  for (const [, , x] of list.slice(1)) x.text = newCell(first).text;
  cover(t, b.r0, b.c0, b.r1 - b.r0 + 1, b.c1 - b.c0 + 1);
  return true;
}
/** One cell into `rows` × `cols`: a merged cell comes apart first; then rows and columns of the grid are added. */
export function splitCell(el, r, c, rows, cols) {
  const t = el.table; const [i, j] = ownerOf(t, r, c); const cell = t.rows[i][j];
  const [h, w] = spanOf(cell);
  const ws = widthsOf(el); const hs = heightsOf(el);
  let [gridCols, gridRows] = [w, h];
  cover(t, i, j, h, w);
  // Columns the grid lacks: the cell's own columns are cut finer; other rows' cells there span the new ones.
  while (gridCols < cols || gridCols % cols) {
    let at = j; for (let k = j; k < j + gridCols; k += 1) if (ws[k] > ws[at]) at = k;
    const half = ws[at] / 2;
    t.rows.forEach((row, ri) => {
      const inside = ri >= i && ri < i + h;
      const add = newCell(row[at], true);
      if (!inside) { add.hMerge = true; const [oi, oj] = ownerOf(t, ri, at); if (oi === ri) t.rows[oi][oj].gridSpan = (t.rows[oi][oj].gridSpan ?? 1) + 1; else add.vMerge = true; }
      row.splice(at + 1, 0, add);
    });
    ws[at] = half; ws.splice(at + 1, 0, half);
    gridCols += 1;
  }
  while (gridRows < rows || gridRows % rows) {
    let at = i; for (let k = i; k < i + gridRows; k += 1) if (hs[k] > hs[at]) at = k;
    const half = hs[at] / 2;
    const add = t.rows[at].map((x, cj) => {
      const y = newCell(x, true);
      if (cj < j || cj >= j + gridCols) { y.vMerge = true; const [oi, oj] = ownerOf(t, at, cj); if (oj === cj) t.rows[oi][oj].rowSpan = (t.rows[oi][oj].rowSpan ?? 1) + 1; else y.hMerge = true; }
      return y;
    });
    t.rows.splice(at + 1, 0, add);
    hs[at] = half; hs.splice(at + 1, 0, half);
    gridRows += 1;
  }
  const [sw, sh] = [gridCols / cols, gridRows / rows];
  for (let a = 0; a < rows; a += 1) for (let b = 0; b < cols; b += 1) cover(t, i + a * sh, j + b * sw, sh, sw);
  const even = (list, from, n) => { const v = sum(list.slice(from, from + n)) / n; for (let k = from; k < from + n; k += 1) list[k] = v; };
  if (w === 1 && cols > 1) even(ws, j, gridCols);
  if (h === 1 && rows > 1) even(hs, i, gridRows);
}
export function evenRows(el, b) { const h = heightsOf(el); const v = sum(h.slice(b.r0, b.r1 + 1)) / (b.r1 - b.r0 + 1); for (let i = b.r0; i <= b.r1; i += 1) h[i] = v; }
export function evenCols(el, b) { const w = widthsOf(el); const v = sum(w.slice(b.c0, b.c1 + 1)) / (b.c1 - b.c0 + 1); for (let i = b.c0; i <= b.c1; i += 1) w[i] = v; }

/** Lines of a block: `which` all, none, outside, inside, insideH, insideV, top, bottom, left, right. Both sides of a line get it. */
export function setBorders(t, b, which, line) {
  const put = (r, c, k) => {
    const cell = t.rows[r]?.[c];
    if (!cell) return;
    cell.borders = { ...(cell.borders ?? {}) };
    cell.borders[k] = clone(line);
  };
  for (const [r, c, cell] of cellsIn(t, b)) {
    const [h, w] = spanOf(cell); const [r2, c2] = [r + h - 1, c + w - 1];
    for (const k of ['down', 'up']) if (which === k || which === 'cross' || (which === 'none' && cell.borders?.[k])) put(r, c, k);
    const edges = { t: r === b.r0, b: r2 === b.r1, l: c === b.c0, r: c2 === b.c1 };
    for (const [k, outer] of Object.entries(edges)) {
      const flat = k === 't' || k === 'b';
      const on = which === 'all' || which === 'none' || (which === 'outside' && outer) || (which === 'inside' && !outer) || (which === 'insideH' && !outer && flat) || (which === 'insideV' && !outer && !flat) || (outer && { top: 't', bottom: 'b', left: 'l', right: 'r' }[which] === k);
      if (!on) continue;
      put(r, c, k);
      if (k === 't') for (let j = c; j <= c2; j += 1) { const [i2, j2] = r ? ownerOf(t, r - 1, j) : []; if (r) put(i2, j2, 'b'); }
      if (k === 'b' && r2 + 1 < t.rows.length) for (let j = c; j <= c2; j += 1) { const [i2, j2] = ownerOf(t, r2 + 1, j); put(i2, j2, 't'); }
      if (k === 'l') for (let i = r; i <= r2; i += 1) { const [i2, j2] = c ? ownerOf(t, i, c - 1) : []; if (c) put(i2, j2, 'r'); }
      if (k === 'r' && c2 + 1 < colsOf(t)) for (let i = r; i <= r2; i += 1) { const [i2, j2] = ownerOf(t, i, c2 + 1); put(i2, j2, 'l'); }
    }
  }
}
/** The block as text (tabs and new lines), for the clipboard. */
export const blockText = (t, b) => t.rows.slice(b.r0, b.r1 + 1).map((row) => row.slice(b.c0, b.c1 + 1).map((x) => (x.text?.paragraphs ?? []).map((p) => (p.runs ?? []).map((r) => r.text ?? '').join('')).join(' ')).join('\t')).join('\n');
