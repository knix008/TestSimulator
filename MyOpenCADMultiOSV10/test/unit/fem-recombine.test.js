// Quad and hex recombination (src/cad/fem/recombine.js through tetMesh / mesh2d's recombine option): every cell
// positive and the volume, the face areas and the boundary tags kept; the solvers' split conforms; second-order
// cells take the mid-edge nodes; a cantilever solved on the split matches beam theory; and hex / quad cells survive
// every exchange format.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tetMesh } from '../../src/cad/fem/mesh.js';
import { mesh2d } from '../../src/cad/fem/mesh2d.js';
import { FACES } from '../../src/cad/fem/elements.js';
import { hexQuality, HEX_EDGES, QUAD_EDGES } from '../../src/cad/fem/recombine.js';
import { linearStatic } from '../../src/cad/fem/static.js';
import { buildModel } from '../../src/cad/fem/model.js';
import { writeInp, readInp, writeVtk, readVtk, writeVtu, readVtu, writeUnv, readUnv } from '../../src/cad/fem/meshio.js';

const within = (value, expected, rel, what) => assert.ok(Math.abs(value - expected) <= rel * Math.abs(expected), `${what}: ${value} vs ${expected} (±${rel * 100}%)`);

/** A box surface [0,a]×[0,b]×[0,c] with faces 0: x=0, 1: x=a, 2: y=0, 3: y=b, 4: z=0, 5: z=c (outward triangles). */
function boxSurface(a, b, c) {
  const V = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]];
  const quads = [[0, 3, 7, 4], [1, 5, 6, 2], [0, 4, 5, 1], [3, 2, 6, 7], [0, 1, 2, 3], [4, 7, 6, 5]];
  const vertices = V.flat(), triangles = [], faceGroups = [];
  quads.forEach((q, id) => { faceGroups.push({ start: triangles.length, count: 6, faceId: id }); triangles.push(q[0], q[2], q[1], q[0], q[3], q[2]); });
  return { vertices, triangles, faceGroups };
}
const P = (m, id) => [m.nodes[3 * id], m.nodes[3 * id + 1], m.nodes[3 * id + 2]];

test('hexahedra: every cell positive, the volume and each face area kept, the split conforms, hex20 mid-edge nodes in the middle', () => {
  const m = tetMesh(boxSurface(20, 10, 10), { size: 2, order: 2, recombine: true });
  assert.ok(m.ok, m.error);
  const r = m.recombined;
  assert.equal(r.type, 'hex20'); assert.equal(r.quadType, 'quad8');
  assert.equal(m.ne, 12 * r.count, '12 tetrahedra per hexahedron');
  assert.ok(r.quality > 0.2, `smallest scaled Jacobian ${r.quality}`);
  // Hex volume by the corner tetrahedra of its 12-split is the box volume; check through the split.
  within(m.volume, 2000, 1e-9, 'volume');
  for (let h = 0; h < r.count; h++) {
    assert.ok(hexQuality(r.cells.subarray(20 * h, 20 * h + 8), m.nodes) > 0, `hex ${h} positive`);
    HEX_EDGES.forEach(([i, j], k) => {
      const a = P(m, r.cells[20 * h + i]), b = P(m, r.cells[20 * h + j]), c = P(m, r.cells[20 * h + 8 + k]);
      for (let q = 0; q < 3; q++) assert.ok(Math.abs(c[q] - (a[q] + b[q]) / 2) < 1e-9, `hex ${h} edge ${k} mid-edge node`);
    });
  }
  // Boundary quads cover each face exactly.
  const area = new Float64Array(6);
  for (let q = 0; q < r.quadFace.length; q++) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => P(m, r.quads[8 * q + k]));
    const u = [0, 1, 2].map((k) => c[k] - a[k]), v = [0, 1, 2].map((k) => d[k] - b[k]);
    area[r.quadFace[q]] += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  [100, 100, 200, 200, 200, 200].forEach((A, i) => within(area[i], A, 1e-9, `face ${i}`));
  // The split conforms: every triangle of the tetrahedra is shared by two of them or lies on the boundary.
  const count = new Map();
  for (let t = 0; t < m.ne; t++) for (const f of FACES) { const k = f.map((a) => m.elements[10 * t + a]).sort((x, y) => x - y).join(); count.set(k, (count.get(k) ?? 0) + 1); }
  let boundary = 0; for (const c of count.values()) { assert.ok(c <= 2); if (c === 1) boundary++; }
  assert.equal(boundary, m.faces.nf);
  assert.equal(m.faces.nf, 2 * r.quadFace.length, 'two triangles per boundary quad');
});

test('quadrilaterals: positive, the area and the boundary tags kept, quad8 mid-edge nodes in the middle', () => {
  const hole = []; for (let i = 0; i < 32; i++) { const a = (-2 * Math.PI * i) / 32; hole.push([5 + 1.5 * Math.cos(a), 2.5 + 1.5 * Math.sin(a)]); }
  const plain = mesh2d([{ points: [[0, 0], [12, 0], [12, 5], [0, 5]], tags: [0, 1, 2, 3] }, { points: hole, tags: hole.map(() => 4) }], { size: 0.5, order: 2 });
  const m = mesh2d([{ points: [[0, 0], [12, 0], [12, 5], [0, 5]], tags: [0, 1, 2, 3] }, { points: hole, tags: hole.map(() => 4) }], { size: 0.5, order: 2, recombine: true });
  assert.ok(m.ok, m.error);
  const r = m.recombined;
  assert.equal(r.type, 'quad8'); assert.equal(m.ne, 2 * r.count);
  let A = 0;
  for (let q = 0; q < r.count; q++) {
    const c = [0, 1, 2, 3].map((k) => r.cells[8 * q + k]);
    let s = 0; for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4]; s += m.nodes[2 * a] * m.nodes[2 * b + 1] - m.nodes[2 * b] * m.nodes[2 * a + 1]; }
    assert.ok(s > 0, `quad ${q} counter-clockwise`);
    A += s / 2;
    QUAD_EDGES.forEach(([i, j], k) => { const a = c[i], b = c[j], mm = r.cells[8 * q + 4 + k]; for (let d = 0; d < 2; d++) assert.ok(Math.abs(m.nodes[2 * mm + d] - (m.nodes[2 * a + d] + m.nodes[2 * b + d]) / 2) < 1e-12); });
  }
  within(A, m.area, 1e-12, 'area of the quads'); within(m.area, plain.area, 1e-9, 'same area as the triangle mesh');
  const tags = new Set(m.boundary.tag); for (const t of [0, 1, 2, 3, 4]) assert.ok(tags.has(t), `tag ${t}`);
  assert.ok(!tags.has(-1), 'every boundary edge tagged');
});

test('a cantilever on the recombined mesh (solved on its split) matches beam theory', () => {
  const L = 100, b = 10, h = 10, F = 100, E = 200000;
  const bodies = [{ mesh: boxSurface(L, b, h), material: { E, nu: 0.3 } }];
  const r = linearStatic({ bodies, mesh: { size: 2.5, recombine: true }, fixtures: [{ faceId: 0 }], loads: [{ faceId: 1, force: [0, 0, -F] }] });
  assert.ok(r.ok, r.error);
  assert.ok(r.model.recombined && r.model.recombined.type === 'hex20');
  const I = (b * h ** 3) / 12, G = E / 2.6, k = 5 / 6;
  const exact = (F * L ** 3) / (3 * E * I) + (F * L) / (k * G * b * h);
  within(r.maxDisplacement, exact, 0.03, 'tip deflection');
});

test('hex20, hex8, quad8 and quad4 cells survive INP, VTK, VTU and UNV', () => {
  const m = buildModel([{ mesh: boxSurface(4, 3, 2), material: {} }], { size: 1, order: 2, recombine: true });
  const plane = mesh2d([{ points: [[0, 0], [3, 0], [3, 2], [0, 2]], tags: [0, 1, 2, 3] }], { size: 0.5, order: 2, recombine: true });
  const lin = mesh2d([{ points: [[0, 0], [3, 0], [3, 2], [0, 2]], tags: [0, 1, 2, 3] }], { size: 0.5, order: 1, recombine: true });
  const hex8 = tetMesh(boxSurface(4, 3, 2), { size: 1, order: 1, recombine: true });
  const to3 = (nodes2) => Float64Array.from({ length: (nodes2.length / 2) * 3 }, (_, i) => (i % 3 === 2 ? 0 : nodes2[(2 * Math.floor(i / 3)) + (i % 3)]));
  const cases = [
    { nodes: m.nodes, cells: [{ type: 'hex20', conn: m.recombined.cells }] },
    { nodes: hex8.nodes, cells: [{ type: 'hex8', conn: hex8.recombined.cells }] },
    { nodes: to3(plane.nodes), cells: [{ type: 'quad8', conn: plane.recombined.cells }] },
    { nodes: to3(lin.nodes), cells: [{ type: 'quad4', conn: lin.recombined.cells }] },
  ];
  for (const mesh of cases) {
    const full = { ...mesh, groups: [], pointData: {} };
    for (const [name, write, read] of [['INP', writeInp, readInp], ['VTK', writeVtk, readVtk], ['VTU', writeVtu, readVtu], ['UNV', writeUnv, readUnv]]) {
      const back = read(write(full));
      const c = back.cells.find((x) => x.type === mesh.cells[0].type);
      assert.ok(c, `${name} keeps ${mesh.cells[0].type} (got ${back.cells.map((x) => x.type).join(', ')})`);
      assert.deepEqual(Array.from(c.conn), Array.from(mesh.cells[0].conn), `${name} ${mesh.cells[0].type} node order`);
    }
  }
});
