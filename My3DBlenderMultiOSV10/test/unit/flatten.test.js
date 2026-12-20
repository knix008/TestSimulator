// Laying faces flat: the angles the parts get, parts without a rim, holes, and packing. Whole maps are compared with the reference in gnnodes.test.js.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flatCorners, unfold } from '../../src/core/flatten.js';
import { meshFromLists, pointAt, positions } from '../../src/core/gn/geometry.js';
import { packed } from '../../src/core/gn/nodes-topology.js';
import { cubeMesh } from '../../src/core/mesh.js';

const solid = (verts, faces) => { const m = meshFromLists(verts.flat(), faces, [], {}); const p = positions(m); return { t: m.topo, at: (v) => pointAt(p, v) }; };
const flat = ({ t, at }, how = {}) => unfold(t, Array.from({ length: t.nf }, (_, f) => f), how.seam ?? (() => false), at, { angle: how.angle ?? true, clip: how.clip });
const areaOf = (points) => Math.abs(points.reduce((s, p, i) => { const q = points[(i + 1) % points.length]; return s + p[0] * q[1] - p[1] * q[0]; }, 0)) / 2;
const anglesOf = (points) => points.map((p, i) => { const [a, b] = [points.at(i - 1), points[(i + 1) % points.length]]; const [u, v] = [[a[0] - p[0], a[1] - p[1]], [b[0] - p[0], b[1] - p[1]]]; return Math.acos((u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v))); });

test('a bent strip is laid out without stretching, as large as it is', () => {
  const s = solid([[0, 0, 0], [0, 2, 0], [1, 0, 0], [1, 2, 0], [1, 0, 1.5], [1, 2, 1.5]], [[0, 2, 3, 1], [2, 4, 5, 3]]);
  for (const angle of [true, false]) {
    const [part] = flat(s, { angle }); const points = [...part.uv.values()];
    const [a, b] = [points.slice(0, 4), points.slice(4, 8)]; assert.ok(Math.abs(areaOf(a) - 2) < 1e-6 && Math.abs(areaOf(b) - 3) < 1e-6, `${areaOf(a)} ${areaOf(b)}`);
    for (const x of [...anglesOf(a), ...anglesOf(b)]) assert.ok(Math.abs(x - Math.PI / 2) < 1e-6);
  }
});
test('a closed shape without seams has no map; with seams round one face it falls into two parts', () => {
  const c = cubeMesh(1); const s = solid(c.verts, c.faces); assert.ok(flat(s).every((p) => [...p.uv.values()].flat().every((x) => x === 0)));
  const top = new Set(Array.from(s.t.cornerEdge.subarray(0, 4))); const parts = flat(s, { seam: (e) => top.has(e) }); assert.deepEqual(parts.map((p) => p.uv.size).sort((a, b) => a - b), [4, 20]);
  for (const p of parts) assert.ok([...p.uv.values()].flat().some((x) => x !== 0) && [...p.uv.values()].flat().every(Number.isFinite));
});
test('angle based flattening closes every triangle and every inner point', () => {
  const points = [[0, 0, 1]]; const n = 6; for (let i = 0; i < n; i++) points.push([Math.cos((i * 2 * Math.PI) / n) * (1 + i * 0.1), Math.sin((i * 2 * Math.PI) / n), 0]);
  const tris = Array.from({ length: n }, (_, i) => [0, i + 1, ((i + 1) % n) + 1]); const x = flatCorners(tris, points, new Set([1, 2, 3, 4, 5, 6])); assert.ok(x);
  tris.forEach((_, t) => assert.ok(Math.abs(x[t * 3] + x[t * 3 + 1] + x[t * 3 + 2] - Math.PI) < 1e-2)); assert.ok(Math.abs(tris.reduce((s, _, t) => s + x[t * 3], 0) - 2 * Math.PI) < 1e-2);
});
test('packing fills the square without overlaps, and no looser than columns of boxes', () => {
  const box = (w, h) => [[[0, 0], [w, 0], [w, h], [0, h]]]; const sizes = [[3, 1], [1, 2], [2, 2], [0.5, 0.7], [1.2, 0.4], [0.9, 0.9], [2.5, 0.3]]; const parts = sizes.map(([w, h]) => box(w, h)); packed(parts, 0.01, true);
  const bounds = parts.map(([p]) => [0, 1].flatMap((k) => [Math.min(...p.map((q) => q[k])), Math.max(...p.map((q) => q[k]))]));
  for (const [i, a] of bounds.entries()) { assert.ok(a.every((x) => x >= -1e-9 && x <= 1 + 1e-9)); for (const b of bounds.slice(i + 1)) assert.ok(a[1] <= b[0] + 1e-9 || b[1] <= a[0] + 1e-9 || a[3] <= b[2] + 1e-9 || b[3] <= a[2] + 1e-9, `${a} over ${b}`); }
  const used = parts.reduce((s, [p]) => s + areaOf(p), 0); assert.ok(used > 0.7, `${used}`);
  // One scale for all of them.
  const scale = parts.map(([p], i) => Math.sqrt(areaOf(p) / (sizes[i][0] * sizes[i][1]))); for (const x of scale) assert.ok(Math.abs(x - scale[0]) < 1e-6);
});
