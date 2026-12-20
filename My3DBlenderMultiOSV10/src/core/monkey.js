// A monkey's head to try materials, lights and modifiers on: something with eyes, ears and a chin shows more than a sphere does.
// Shaped here from rounded volumes that flow into each other; it looks along −Y, as the front view does.
import { polygonizeField } from './metaball.js';

// [centre, radii, how softly it joins]; every part off the middle has its mirror image.
const PARTS = [
  [[0, 0.1, 0.2], [0.78, 0.76, 0.72], 0], [[0, -0.28, -0.36], [0.46, 0.46, 0.42], 0.22], [[0, -0.5, -0.42], [0.34, 0.3, 0.24], 0.1],
  [[0.3, -0.5, 0.36], [0.34, 0.2, 0.17], 0.12], [[0, -0.56, 0.02], [0.13, 0.16, 0.2], 0.1], [[1.02, 0.12, 0.2], [0.34, 0.1, 0.4], 0.08], [[0.72, 0.1, 0.18], [0.2, 0.14, 0.2], 0.1],
];
const HOLLOWS = [[[0.31, -0.72, 0.2], [0.2, 0.2, 0.17], 0.06], [[1.02, 0, 0.2], [0.22, 0.09, 0.28], 0.06], [[0, -0.84, -0.46], [0.26, 0.12, 0.035], 0.04]];
const EYES = [[[0.31, -0.55, 0.2], [0.15, 0.15, 0.15], 0.015]];

// How deep a point is in a rounded volume (negative outside), near enough to a distance for blending.
const depth = (p, [c, r]) => { const x = [Math.abs(p[0]) - c[0], p[1] - c[1], p[2] - c[2]].map((v, k) => v / r[k]); const l = Math.hypot(...x); const g = Math.hypot(...x.map((v, k) => v / r[k])); return g > 1e-9 ? (l * (1 - l)) / g : Math.min(...r); };
const join = (a, b, k) => { if (k <= 0) return Math.max(a, b); const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.max(a, b) + (h * h * k) / 4; };

const field = (x, y, z) => {
  const p = [x, y, z];
  let v = -Infinity;
  for (const part of PARTS) v = v === -Infinity ? depth(p, part) : join(v, depth(p, part), part[2]);
  for (const part of HOLLOWS) v = -join(-v, depth(p, part), part[2]);
  for (const part of EYES) v = join(v, depth(p, part), part[2]);
  return v;
};

export function monkeyMesh(size = 2, detail = 4) {
  const half = size / 2;
  const mesh = polygonizeField(field, [-1.4, -1, -1], [1.4, 1, 1], 0.32 / Math.max(1, Math.min(10, detail)), 0);
  mesh.verts = mesh.verts.map((v) => v.map((x) => x * half));
  mesh.smooth = true;
  return mesh;
}
