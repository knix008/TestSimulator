// 3D eddy currents on edge elements (src/cad/fem/eddy.js) against exact answers: the skin effect in a slab (the
// field and the loss of the 1D solution), the classical low-frequency loss of a sphere in an alternating field,
// and the field at the centre of a ring coil (thick finite solenoid formula).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../src/cad/fem/model.js';
import { eddy3d, regionHas } from '../../src/cad/fem/eddy.js';

const within = (value, expected, rel, what) => assert.ok(Math.abs(value - expected) <= rel * Math.abs(expected), `${what}: ${value} vs ${expected} (±${rel * 100}%)`);
const MU0 = 4e-7 * Math.PI;

function boxSurface(a, b, c, o = [0, 0, 0]) {
  const V = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]].map((p) => p.map((x, k) => x + o[k]));
  const quads = [[0, 3, 7, 4], [1, 5, 6, 2], [0, 4, 5, 1], [3, 2, 6, 7], [0, 1, 2, 3], [4, 7, 6, 5]];
  const vertices = V.flat(), triangles = [], faceGroups = [];
  quads.forEach((q, id) => { faceGroups.push({ start: triangles.length, count: 6, faceId: id }); triangles.push(q[0], q[2], q[1], q[0], q[3], q[2]); });
  return { vertices, triangles, faceGroups };
}

// Complex numbers for the slab's exact solution.
const C = (re, im = 0) => ({ re, im });
const mul = (p, q) => C(p.re * q.re - p.im * q.im, p.re * q.im + p.im * q.re);
const div = (p, q) => { const d = q.re * q.re + q.im * q.im; return C((p.re * q.re + p.im * q.im) / d, (p.im * q.re - p.re * q.im) / d); };
const cexp = (z) => C(Math.exp(z.re) * Math.cos(z.im), Math.exp(z.re) * Math.sin(z.im));
const sinh = (z) => { const p = cexp(z), m = cexp(C(-z.re, -z.im)); return C((p.re - m.re) / 2, (p.im - m.im) / 2); };
const cosh = (z) => { const p = cexp(z), m = cexp(C(-z.re, -z.im)); return C((p.re + m.re) / 2, (p.im + m.im) / 2); };

test('region shapes: box, sphere, hollow cylinder, whole body', () => {
  assert.ok(regionHas({ shape: 'box', min: [0, 0, 0], max: [1, 1, 1] }, [0.5, 0.5, 0.5]));
  assert.ok(!regionHas({ shape: 'sphere', center: [0, 0, 0], radius: 1 }, [1, 1, 0]));
  const ring = { shape: 'cylinder', center: [0, 0, 0], axis: [0, 0, 1], rIn: 2, rOut: 3, length: 2 };
  assert.ok(regionHas(ring, [2.5, 0, 0.5]) && !regionHas(ring, [1, 0, 0]) && !regionHas(ring, [2.5, 0, 1.5]));
  assert.ok(regionHas({ shape: 'body' }, [1e9, 0, 0]));
});

test('a conducting slab in an alternating field: B and the loss follow the 1D skin-effect solution', () => {
  // Slab |x| ≤ a, the field B0 along z outside; A_y = B0 sinh(kx) / (k cosh(ka)), k = (1 + j)/δ.
  const a = 5, sigma = 1e6, f = 2000, B0 = 0.01;
  const delta = Math.sqrt(2 / (2 * Math.PI * f * MU0 * sigma));
  const model = buildModel([{ mesh: boxSurface(2 * a, 4, 4, [-a, 0, 0]), material: {} }], { size: 0.5, order: 1 });
  const k = C(1 / delta, 1 / delta), am = a * 1e-3;
  const Ay = (x) => div(mul(C(B0), sinh(mul(k, C(x)))), mul(k, cosh(mul(k, C(am)))));
  const Bz = (x) => div(mul(C(B0), cosh(mul(k, C(x)))), cosh(mul(k, C(am))));
  const r = eddy3d({ model, frequency: f, materials: [{ mur: 1, sigma }], boundaryA: (p) => { const v = Ay(p[0]); return [[0, 0], [v.re, v.im], [0, 0]]; } });
  assert.ok(r.ok, r.error);
  let worst = 0, ref = 0;
  for (let e = 0; e < model.ne; e++) {
    let cx = 0; for (let q = 0; q < 4; q++) cx += model.nodes[3 * model.elements[model.npe * e + q]] / 4;
    const ex = Bz(cx * 1e-3);
    worst = Math.max(worst, Math.hypot(r.elementB.re[3 * e + 2] - ex.re, r.elementB.im[3 * e + 2] - ex.im));
    ref = Math.max(ref, Math.hypot(ex.re, ex.im));
  }
  assert.ok(worst / ref < 0.02, `largest B_z error ${(100 * worst / ref).toFixed(2)} %`);
  let I = 0; const N = 2000;
  for (let i = 0; i < N; i++) { const v = Ay(-am + ((i + 0.5) * 2 * am) / N); I += ((v.re * v.re + v.im * v.im) * 2 * am) / N; }
  within(r.loss, 0.5 * sigma * (2 * Math.PI * f) ** 2 * I * 16e-6, 0.02, 'loss');
  within(r.skinDepth, delta * 1e3, 1e-9, 'skin depth');
});

test('a sphere in a low-frequency applied field through the air: P = πσω²B₀²a⁵/15', () => {
  const L = 40, R = 8, sigma = 1e6, f = 50, B0 = 0.1;
  const model = buildModel([{ mesh: boxSurface(L, L, L, [-L / 2, -L / 2, -L / 2]), material: {} }], { size: 4, order: 1 });
  const r = eddy3d({ model, frequency: f, materials: [{ mur: 1, sigma: 0 }], regions: [{ shape: 'sphere', center: [0, 0, 0], radius: R, sigma }], appliedField: [0, 0, B0] });
  assert.ok(r.ok, r.error);
  const w = 2 * Math.PI * f, aEff = Math.cbrt((3 * r.conductorVolume * 1e-9) / (4 * Math.PI));
  within(r.loss, (Math.PI * sigma * w * w * B0 * B0 * aEff ** 5) / 15, 0.03, 'loss (the meshed sphere’s radius)');
  within(r.maxB, B0, 1e-3, 'the field passes through');
});

test('a ring coil in air: B at the centre is the thick finite solenoid’s', () => {
  // B = μ0 J ℓ/2 · ln[(R2 + √(R2² + (ℓ/2)²)) / (R1 + √(R1² + (ℓ/2)²))] on the axis at the centre (SI units).
  // The air box is only about 2 coil diameters wide (the direct solve's size), which lowers B by a few per cent.
  const L = 30, R1 = 4, R2 = 8, len = 8, J = 5;
  const model = buildModel([{ mesh: boxSurface(L, L, L, [-L / 2, -L / 2, -L / 2]), material: {} }], { size: 2.5, order: 1 });
  const r = eddy3d({ model, frequency: 50, materials: [{ mur: 1, sigma: 0 }], regions: [{ shape: 'cylinder', center: [0, 0, 0], axis: [0, 0, 1], rIn: R1, rOut: R2, length: len, current: J }] });
  assert.ok(r.ok, r.error);
  const h = (len / 2) * 1e-3, r1 = R1 * 1e-3, r2 = R2 * 1e-3;
  const exact = MU0 * J * 1e6 * h * Math.log((r2 + Math.hypot(r2, h)) / (r1 + Math.hypot(r1, h)));
  let best = Infinity, Bc = null;
  for (let n = 0; n < model.nn; n++) { const d = Math.hypot(model.nodes[3 * n], model.nodes[3 * n + 1], model.nodes[3 * n + 2]); if (d < best) { best = d; Bc = [r.B[3 * n], r.B[3 * n + 1], r.B[3 * n + 2]]; } }
  within(Math.abs(Bc[2]), exact, 0.06, 'B_z at the centre');
  assert.ok(Math.hypot(Bc[0], Bc[1]) < 0.05 * Math.abs(Bc[2]), 'along the axis');
  assert.equal(r.conductorVolume, 0, 'nothing conducts');
});
