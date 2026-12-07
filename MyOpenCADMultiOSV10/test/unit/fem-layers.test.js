// Prism boundary layers (src/cad/fem/layers.js through tetMesh's layers option): the layer nodes at the cumulative
// thicknesses, a valid conforming mesh with the same volume and face tags, conduction through the layers exact,
// and square-duct flow with wall layers (no slip, the speed rising layer by layer, the flow rate near the series).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tetMesh } from '../../src/cad/fem/mesh.js';
import { tetVolume, FACES } from '../../src/cad/fem/elements.js';
import { heatStudy } from '../../src/cad/fem/thermal.js';
import { stokes3d } from '../../src/cad/fem/flow.js';

const within = (value, expected, rel, what) => assert.ok(Math.abs(value - expected) <= rel * Math.abs(expected), `${what}: ${value} vs ${expected} (±${rel * 100}%)`);

/** A box surface [0,a]×[0,b]×[0,c] with faces 0: x=0, 1: x=a, 2: y=0, 3: y=b, 4: z=0, 5: z=c (outward triangles). */
function boxSurface(a, b, c) {
  const V = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]];
  const quads = [[0, 3, 7, 4], [1, 5, 6, 2], [0, 4, 5, 1], [3, 2, 6, 7], [0, 1, 2, 3], [4, 7, 6, 5]];
  const vertices = V.flat(), triangles = [], faceGroups = [];
  quads.forEach((q, id) => { faceGroups.push({ start: triangles.length, count: 6, faceId: id }); triangles.push(q[0], q[2], q[1], q[0], q[3], q[2]); });
  return { vertices, triangles, faceGroups };
}
const TH = [0.1, 0.15, 0.225, 0.3375];

test('layers on one face: nodes at the cumulative thicknesses, every element positive, the volume and the face tags kept, faces conform', () => {
  const s = boxSurface(20, 10, 10);
  const plain = tetMesh(s, { size: 2, order: 1 });
  const m = tetMesh(s, { size: 2, order: 1, layers: [{ faceIds: [0], thicknesses: TH }] });
  assert.ok(m.ok, m.error);
  const bl = m.boundaryLayers[0];
  assert.equal(bl.layers, 4); within(bl.total, 0.8125, 1e-12, 'total');
  assert.equal(bl.prisms, 4 * bl.wallTriangles);
  assert.equal(m.ne, plain.ne + 3 * bl.prisms, 'three tetrahedra per prism');
  // Node planes next to x = 0: exactly the wall and the four layer tops, nothing else closer than the bulk.
  const xs = new Set(); for (let i = 0; i < m.nn; i++) if (m.nodes[3 * i] < 0.9) xs.add(Number(m.nodes[3 * i].toFixed(9)));
  assert.deepEqual([...xs].sort((a, b) => a - b), [0, 0.1, 0.25, 0.475, 0.8125]);
  within(m.volume, 2000, 1e-9, 'volume');
  const X = new Float64Array(12);
  for (let t = 0; t < m.ne; t++) { for (let a = 0; a < 4; a++) for (let k = 0; k < 3; k++) X[3 * a + k] = m.nodes[3 * m.elements[4 * t + a] + k]; assert.ok(tetVolume(X) > 0, `element ${t} positive`); }
  // Conforming: every interior triangle is shared by exactly two elements, the boundary ones by one; the boundary
  // area per CAD face equals the box's.
  const count = new Map();
  for (let t = 0; t < m.ne; t++) for (const f of FACES) { const k = f.map((a) => m.elements[4 * t + a]).sort((p, q) => p - q).join(); count.set(k, (count.get(k) ?? 0) + 1); }
  let boundary = 0; for (const c of count.values()) { assert.ok(c <= 2); if (c === 1) boundary++; }
  assert.equal(boundary, m.faces.nf);
  const area = new Float64Array(6);
  for (let f = 0; f < m.faces.nf; f++) {
    const [a, b, c] = [0, 1, 2].map((k) => m.faces.nodes[3 * f + k]);
    const u = [0, 1, 2].map((k) => m.nodes[3 * b + k] - m.nodes[3 * a + k]), v = [0, 1, 2].map((k) => m.nodes[3 * c + k] - m.nodes[3 * a + k]);
    area[m.faces.faceId[f]] += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  [100, 100, 200, 200, 200, 200].forEach((A, i) => within(area[i], A, 1e-9, `face ${i} area`));
});

test('layers on four faces meeting at edges, second order: the rim slides along the end faces; a layer thicker than the elements is refused', () => {
  const s = boxSurface(20, 10, 10);
  const m = tetMesh(s, { size: 2, order: 2, layers: [{ faceIds: [2, 3, 4, 5], thicknesses: TH }] });
  assert.ok(m.ok, m.error);
  within(m.volume, 2000, 1e-9, 'volume');
  // On the end face x = 0 the layer nodes lie in the face (they slid along it): nodes at y = 0.1, 0.25, … on x = 0.
  const ys = new Set(); for (let i = 0; i < m.nn; i++) if (Math.abs(m.nodes[3 * i]) < 1e-12 && m.nodes[3 * i + 1] < 0.9 && Math.abs(m.nodes[3 * i + 2] - 5) < 3) ys.add(Number(m.nodes[3 * i + 1].toFixed(9)));
  for (const y of [0, 0.1, 0.25, 0.475, 0.8125]) assert.ok(ys.has(y), `y = ${y} on the end face (${[...ys].sort().join(' ')})`);
  const bad = tetMesh(s, { size: 2, order: 1, layers: [{ faceIds: [0], thicknesses: [2, 3, 4] }] });
  assert.equal(bad.ok, false); assert.equal(bad.error, 'layer-too-thick');
});

test('conduction through a wall with layers: the temperature is exactly linear (100 °C → 0 °C over 20 mm)', () => {
  const bodies = [{ mesh: boxSurface(20, 10, 10), material: { k: 50 } }];
  const r = heatStudy({ bodies, mesh: { size: 2.5, layers: [{ faceIds: [0, 1], thicknesses: TH }] }, temperatures: [{ faceId: 0, value: 100 }, { faceId: 1, value: 0 }] });
  assert.ok(r.ok, r.error);
  let worst = 0;
  for (let i = 0; i < r.model.nn; i++) worst = Math.max(worst, Math.abs(r.nodeTemperature[i] - 100 * (1 - r.model.nodes[3 * i] / 20)));
  assert.ok(worst < 1e-6, `largest error ${worst} °C`);
  // Heat flow k·A·ΔT/L = 50 W/(m·K) · 1e-4 m² · 100 K / 0.02 m = 25 W.
  within(r.heatFlowIn, 25, 1e-4, 'heat flow');
});

test('square duct flow with wall layers: no slip on the wall nodes, the speed rising through the layers, mass kept, the flow rate near the series solution', () => {
  const Lx = 30, a = 6, mu = 1, dp = 100;
  // Q = (4 b c³ / 3μ)(Δp/L)[1 − (192 c / π⁵ b) Σ tanh(iπb/2c)/i⁵], i odd, b = c = a/2 (mm, N/mm² · 1e-6 cancel).
  const b = a / 2; let sum = 0; for (let i = 1; i < 60; i += 2) sum += Math.tanh((i * Math.PI) / 2) / i ** 5;
  const exact = ((4 * b * b ** 3) / (3 * mu)) * (dp / Lx) * (1 - (192 / Math.PI ** 5) * sum);
  const bodies = [{ mesh: boxSurface(Lx, a, a), material: {}, name: 'Duct' }];
  const r = stokes3d({ bodies, mesh: { size: 2, layers: [{ faceIds: [2, 3, 4, 5], thicknesses: [0.1, 0.15, 0.225] }] }, viscosity: mu, density: 1000, walls: [{ faceId: 2 }, { faceId: 3 }, { faceId: 4 }, { faceId: 5 }], pressures: [{ faceId: 0, value: dp }, { faceId: 1, value: 0 }] });
  assert.ok(r.ok, r.error);
  const m = r.model;
  assert.equal(m.bodies[0].mesh.boundaryLayers[0].layers, 3);
  // Along the line x = 15, z ≈ 3 from the wall y = 0: zero at the wall, then rising at each layer.
  const line = [];
  for (let n = 0; n < m.nn; n++) if (Math.abs(m.nodes[3 * n] - 15) < 1.1 && Math.abs(m.nodes[3 * n + 2] - 3) < 1.1 && m.nodes[3 * n + 1] < 0.48) line.push([m.nodes[3 * n + 1], r.velocity[3 * n]]);
  const at = (y) => line.filter(([yy]) => Math.abs(yy - y) < 1e-9).map(([, v]) => v);
  for (const v of at(0)) assert.ok(Math.abs(v) < 1e-12, 'no slip on the wall');
  let last = 0;
  for (const y of [0.1, 0.25, 0.475]) { const vs = at(y); assert.ok(vs.length, `nodes at y = ${y}`); const v = Math.min(...vs); assert.ok(v > last, `speed rises at y = ${y}: ${v}`); last = v; }
  within(-r.flowRates[0].rate, r.flowRates[1].rate, 0.01, 'mass balance');
  within(r.flowRates[1].rate, exact, 0.1, 'flow rate (quadratic velocity, constant pressure per element, coarse core)');
});
