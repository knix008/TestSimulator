// Pen strokes for the checks of handwriting to text: lists of [x, y].
const ring = (cx, cy, rx, ry) => Array.from({ length: 25 }, (_, k) => [cx - rx * Math.sin((k * Math.PI) / 12), cy - ry * Math.cos((k * Math.PI) / 12)]);
const BAR = [[0.8, 0.05], [0.81, 0.95]];
const R = [[0.1, 0.18], [0.48, 0.16], [0.48, 0.42], [0.12, 0.45], [0.11, 0.76], [0.55, 0.7]];
const A = [[[0.76, 0.05], [0.77, 0.95]], [[0.77, 0.46], [0.98, 0.45]]];

/** "우리 나라" as a hand writes it, `size` high, its corner at (x, y). */
export function written(x, y, size) {
  const at = (strokes, dx) => strokes.map((s) => s.map(([u, v]) => [x + (dx + u) * size, y + v * size]));
  return [
    ...at([ring(0.5, 0.2, 0.2, 0.19), [[0.08, 0.56], [0.93, 0.54]], [[0.5, 0.56], [0.49, 0.95]]], 0),
    ...at([R, BAR], 1.05),
    ...at([[[0.14, 0.14], [0.15, 0.7], [0.6, 0.62]], ...A], 2.7),
    ...at([R, ...A], 3.8),
  ];
}
