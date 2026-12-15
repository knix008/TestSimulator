// Collage layouts: where each picture goes, as fractions of the sheet. Pure.

const grid = (columns, rows) => Array.from({ length: columns * rows }, (x, i) => [(i % columns) / columns, Math.floor(i / columns) / rows, 1 / columns, 1 / rows]);
/** Rows with a number of equal cells each: [2, 3] = two above, three below. */
const rows = (...counts) => counts.flatMap((n, y) => Array.from({ length: n }, (x, i) => [i / n, y / counts.length, 1 / n, 1 / counts.length]));
const columns = (...counts) => rows(...counts).map(([x, y, w, h]) => [y, x, h, w]);
/** One large picture at the left with the rest in a column, and its turned copies. */
const large = (n, share = 0.64) => [[0, 0, share, 1], ...Array.from({ length: n - 1 }, (x, i) => [share, i / (n - 1), 1 - share, 1 / (n - 1)])];
const turn = (cells) => cells.map(([x, y, w, h]) => [y, x, h, w]);
const mirror = (cells) => cells.map(([x, y, w, h]) => [1 - x - w, y, w, h]);

export const LAYOUTS = {
  1: [grid(1, 1)],
  2: [grid(2, 1), grid(1, 2), [[0, 0, 0.62, 1], [0.62, 0, 0.38, 1]], [[0, 0, 1, 0.62], [0, 0.62, 1, 0.38]]],
  3: [grid(3, 1), grid(1, 3), large(3), mirror(large(3)), turn(large(3)), rows(1, 2), rows(2, 1)],
  4: [grid(2, 2), large(4), mirror(large(4)), turn(large(4)), rows(1, 3), rows(3, 1), grid(4, 1)],
  5: [rows(2, 3), rows(3, 2), columns(2, 3), large(5), turn(large(5)), [[0.25, 0.25, 0.5, 0.5], [0, 0, 0.75, 0.25], [0.75, 0, 0.25, 0.75], [0.25, 0.75, 0.75, 0.25], [0, 0.25, 0.25, 0.75]]],
  6: [grid(3, 2), grid(2, 3), rows(1, 2, 3), rows(3, 2, 1), [[0, 0, 2 / 3, 2 / 3], [2 / 3, 0, 1 / 3, 1 / 3], [2 / 3, 1 / 3, 1 / 3, 1 / 3], [0, 2 / 3, 1 / 3, 1 / 3], [1 / 3, 2 / 3, 1 / 3, 1 / 3], [2 / 3, 2 / 3, 1 / 3, 1 / 3]]],
  7: [rows(2, 3, 2), rows(3, 1, 3), columns(2, 3, 2), rows(3, 4)],
  8: [grid(4, 2), grid(2, 4), rows(3, 2, 3), columns(3, 2, 3)],
  9: [grid(3, 3), rows(2, 3, 4), rows(4, 3, 2), [[0, 0, 0.5, 0.5], [0.5, 0, 0.25, 0.25], [0.75, 0, 0.25, 0.25], [0.5, 0.25, 0.25, 0.25], [0.75, 0.25, 0.25, 0.25], [0, 0.5, 0.25, 0.5], [0.25, 0.5, 0.25, 0.5], [0.5, 0.5, 0.5, 0.25], [0.5, 0.75, 0.5, 0.25]]],
};
export const MOST = 9;
export const layoutsFor = (count) => LAYOUTS[Math.min(MOST, Math.max(1, count))];

/** Cells in pixels, `gap` (a fraction of the short side) between them and at the edge. */
export function placeCells(cells, width, height, gap = 0.02) {
  const g = gap * Math.min(width, height);
  return cells.map(([x, y, w, h]) => ({ x: x * (width - g) + g, y: y * (height - g) + g, w: w * (width - g) - g, h: h * (height - g) - g }));
}

/** The part of a picture that fills a cell; `zoom` ≥ 1 and the offsets (−1 … 1) move it inside. */
export function coverPart(picture, cell, { zoom = 1, dx = 0, dy = 0 } = {}) {
  const k = Math.max(cell.w / picture.width, cell.h / picture.height) * Math.max(1, zoom);
  const [w, h] = [cell.w / k, cell.h / k];
  return { x: ((picture.width - w) / 2) * (1 + Math.min(1, Math.max(-1, dx))), y: ((picture.height - h) / 2) * (1 + Math.min(1, Math.max(-1, dy))), w, h };
}
