// Cells dragged by the edge of their selection, as spreadsheets do: moved (formulas that read them follow; cells
// written over are gone, a reference to one becomes #REF!), copied with Ctrl (formulas copied like a paste), and
// with Shift put in between the cells at the place (the cells there make room, down or to the right; the place
// they left closes). Values, formulas, formats, notes and links go with their cells. Pure, no DOM.
import { remapFormula } from './formula.js';
import { cellKey, cloneSheet, copyBlock, emptySheet, pasteBlock, recalcSheet } from './sheet.js';

const sizeOf = (b) => ({ h: b.r1 - b.r0 + 1, w: b.c1 - b.c0 + 1 });
const inBox = (b, r, c) => r >= b.r0 && r <= b.r1 && c >= b.c0 && c <= b.c1;
const KEYED = ['formulas', 'formats', 'notes', 'links'];

/**
 * The cells a drag would write over that hold something (values or formulas), the block's own cells left out when
 * it is moved: the program asks before replacing them.
 */
export function dropOverwrites(cells, sheet, src, at, { copy = false } = {}) {
  const { h, w } = sizeOf(src);
  for (let r = at.r; r < at.r + h; r++) {
    for (let c = at.c; c < at.c + w; c++) {
      if (!copy && inBox(src, r, c)) continue;
      const v = cells[r]?.[c];
      if ((v != null && v !== '') || sheet?.formulas?.[cellKey(r, c)]) return true;
    }
  }
  return false;
}

/**
 * Every cell put where `place(r, c)` says (null: gone), the formulas' references following their cells. Cells
 * `place` leaves alone stay; `touched(r, c)` says which cells `place` may move or remove (the rest are copied as they
 * are). Returns { cells, sheet }.
 */
export function placeCells(cells, sheet, place, touched) {
  const s = cloneSheet(sheet) ?? emptySheet();
  // References first (every formula of the sheet, the moving ones too: a block reading itself keeps doing so).
  for (const [key, f] of Object.entries(s.formulas ?? {})) s.formulas[key] = remapFormula(f, place);
  const out = cells.map((row, r) => row.map((v, c) => (touched(r, c) ? null : v)));
  const moves = [];
  for (let r = 0; r < cells.length; r++) {
    for (let c = 0; c < (cells[r]?.length ?? 0); c++) {
      if (!touched(r, c)) continue;
      const to = place(r, c);
      if (to) moves.push([to, cells[r][c]]);
    }
  }
  for (const [to, v] of moves) { while (out.length <= to.r) out.push([]); out[to.r][to.c] = v; }
  for (const k of KEYED) {
    if (!s[k]) continue;
    const next = {};
    for (const [key, v] of Object.entries(s[k])) {
      const [r, c] = key.split(',').map(Number);
      if (!touched(r, c)) { next[key] = v; continue; }
      const to = place(r, c);
      if (to) next[cellKey(to.r, to.c)] = v;
    }
    // A cell moved onto one that stays keeps the moved cell's parts.
    s[k] = next;
  }
  return { cells: recalcSheet(out, s), sheet: s };
}

/** Cells of `box` moved to start at `at`: what was there is gone; formulas that read the block follow it. */
export function moveCells(cells, sheet, box, at) {
  const dr = at.r - box.r0;
  const dc = at.c - box.c0;
  const dst = { r0: at.r, c0: at.c, r1: box.r1 + dr, c1: box.c1 + dc };
  const place = (r, c) => (inBox(box, r, c) ? { r: r + dr, c: c + dc } : inBox(dst, r, c) ? null : { r, c });
  const out = placeCells(cells, sheet, place, (r, c) => inBox(box, r, c) || inBox(dst, r, c));
  return { ...out, box: dst };
}

/**
 * A dragged block dropped with its corner at `at` ({ r, c }). `copy`: Ctrl held. `insert`: Shift held — 'down' (the
 * cells at the place move down) or 'right'. Returns { cells, sheet, box } (box: where the block is now).
 */
export function dropBlock(cells, sheet, src, at, { copy = false, insert = null } = {}) {
  const { h, w } = sizeOf(src);
  const box = { r0: at.r, c0: at.c, r1: at.r + h - 1, c1: at.c + w - 1 };
  if (!insert) {
    if (!copy) return moveCells(cells, sheet, src, at);
    return { ...pasteBlock(cells, sheet, copyBlock(cells, sheet, src), { r0: at.r, c0: at.c }), box };
  }
  const down = insert === 'down';
  // Along the lines the cells move on: rows for 'down', columns for 'right' (i = the moving index, j = the other).
  const I = (r, c) => (down ? r : c);
  const J = (r, c) => (down ? c : r);
  const P = (i, j) => (down ? { r: i, c: j } : { r: j, c: i });
  const n = down ? h : w;
  const lineIn = (j, b) => (down ? j >= b.c0 && j <= b.c1 : j >= b.r0 && j <= b.r1);
  const atI = I(at.r, at.c);
  const atJ = J(at.r, at.c);
  const srcI0 = I(src.r0, src.c0);
  const srcI1 = I(src.r1, src.c1);
  const srcJ0 = J(src.r0, src.c0);
  // Room made at the place: on the target lines, cells from atI on move on by n.
  const targetLines = down ? { c0: at.c, c1: at.c + w - 1 } : { r0: at.r, r1: at.r + h - 1 };
  if (copy) {
    const block = copyBlock(cells, sheet, src);
    const place = (r, c) => (lineIn(J(r, c), targetLines) && I(r, c) >= atI ? P(I(r, c) + n, J(r, c)) : { r, c });
    const room = placeCells(cells, sheet, place, (r, c) => lineIn(J(r, c), targetLines) && I(r, c) >= atI);
    return { ...pasteBlock(room.cells, room.sheet, block, { r0: at.r, c0: at.c }), box };
  }
  // Moved in between: the block leaves its place (the cells after it on its lines close the gap), the cells at the
  // new place make room, the block goes in. The place, once the gap closed: past the block on its lines, n back.
  const srcLines = down ? { c0: src.c0, c1: src.c1 } : { r0: src.r0, r1: src.r1 };
  const sameLines = down ? src.c0 === at.c && src.c1 === at.c + w - 1 : src.r0 === at.r && src.r1 === at.r + h - 1;
  const t = sameLines && atI > srcI1 ? atI - n : atI;
  const placeBox = down ? { r0: t, c0: at.c, r1: t + h - 1, c1: at.c + w - 1 } : { r0: at.r, c0: t, r1: at.r + h - 1, c1: t + w - 1 };
  const place = (r, c) => {
    const i = I(r, c);
    const j = J(r, c);
    if (inBox(src, r, c)) return P(t + (i - srcI0), atJ + (j - srcJ0));
    let i2 = lineIn(j, srcLines) && i > srcI1 ? i - n : i;
    if (lineIn(j, targetLines) && i2 >= t) i2 += n;
    return P(i2, j);
  };
  const touched = (r, c) => lineIn(J(r, c), srcLines) || lineIn(J(r, c), targetLines);
  return { ...placeCells(cells, sheet, place, touched), box: placeBox };
}
