// FEM 2D and flow engines: the triangle mesher, plane stress / strain and axisymmetric elasticity against beam
// theory and the thick cylinder, 2D magnetostatics against Ampère's law, and Stokes flow against Poiseuille's
// channel and the rectangular-duct series.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mesh2d } from '../../src/cad/fem/mesh2d.js';
import { planeStudy, magnetostatic2d, MU0 } from '../../src/cad/fem/plane.js';
import { stokes2d, stokes3d } from '../../src/cad/fem/flow.js';

const within = (value, expected, rel, what) => assert.ok(Math.abs(value - expected) <= rel * Math.abs(expected), `${what}: ${value} vs ${expected} (±${rel * 100}%)`);
const pct = (v, e) => `${(((v - e) / e) * 100).toFixed(2)} %`;

/** A rectangle [x0, x0 + w] × [y0, y0 + h], segments tagged 0 bottom, 1 right, 2 top, 3 left. */
const rect = (w, h, x0 = 0, y0 = 0) => ({ points: [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]], tags: [0, 1, 2, 3] });

test('mesh2d: a square with a hole — area, every boundary tag, element quality', () => {
  const hole = []; for (let i = 0; i < 64; i++) { const a = (-2 * Math.PI * i) / 64; hole.push([5 + 2 * Math.cos(a), 5 + 2 * Math.sin(a)]); }
  let ha = 0; for (let i = 0; i < 64; i++) { const [x0, y0] = hole[i], [x1, y1] = hole[(i + 1) % 64]; ha += x0 * y1 - x1 * y0; }
  const exact = 100 - Math.abs(ha) / 2;
  const m = mesh2d([rect(10, 10), { points: hole, tags: hole.map(() => 4) }], { size: 0.5 });
  assert.ok(m.ok, m.error);
  within(m.area, exact, 0.005, 'meshed area');
  const tags = new Set(m.boundary.tag);
  for (const t of [0, 1, 2, 3, 4]) assert.ok(tags.has(t), `tag ${t} on the boundary`);
  assert.ok(!tags.has(-1), 'no untagged boundary edge');
  assert.ok(m.quality.min > 0.3, `quality ${m.quality.min}`);
  assert.equal(m.npe, 6); assert.equal(m.elements.length, 6 * m.ne); assert.equal(m.nodes.length, 2 * m.nn);
  // Boundary length per tag: 10 for each side.
  for (const t of [0, 1, 2, 3]) {
    let len = 0;
    for (let e = 0; e < m.boundary.nb; e++) if (m.boundary.tag[e] === t) { const a = m.boundary.edges[3 * e], b = m.boundary.edges[3 * e + 1]; len += Math.hypot(m.nodes[2 * a] - m.nodes[2 * b], m.nodes[2 * a + 1] - m.nodes[2 * b + 1]); }
    within(len, 10, 1e-9, `side ${t} length`);
  }
  console.log(`  mesh2d: ${m.nn} nodes, ${m.ne} triangles, area ${m.area.toFixed(4)} vs ${exact.toFixed(4)}, quality min ${m.quality.min.toFixed(3)} mean ${m.quality.mean.toFixed(3)}`);
});

const E = 200000, nu = 0.3;

test('plane stress: cantilever tip deflection vs beam theory (and plane strain is stiffer)', () => {
  const L = 100, H = 10, t = 2, P = 100;
  const mesh = mesh2d([rect(L, H)], { size: 1.25 });
  const base = { mesh, thickness: t, material: { E, nu }, fixtures: [{ tags: [3], ux: 0, uy: 0 }], loads: [{ tags: [1], force: [0, -P] }] };
  const r = planeStudy({ ...base, mode: 'stress' });
  assert.ok(r.ok, r.error);
  const I = (t * H ** 3) / 12, G = E / (2 * (1 + nu));
  const exact = (P * L ** 3) / (3 * E * I) + (6 / 5) * (P * L) / (G * t * H);
  within(r.maxDisplacement, exact, 0.05, 'tip deflection');
  within(r.appliedForce[1], -P, 1e-9, 'applied force');
  within(r.reactions[0].force[1], P, 1e-6, 'reaction');
  const s = planeStudy({ ...base, mode: 'strain' });
  assert.ok(s.maxDisplacement < r.maxDisplacement, 'plane strain deflects less');
  within(s.maxDisplacement / r.maxDisplacement, 1 - nu * nu, 0.03, 'plane strain / plane stress ratio');
  console.log(`  plane stress tip: ${r.maxDisplacement.toFixed(5)} vs ${exact.toFixed(5)} mm (${pct(r.maxDisplacement, exact)}); plane strain ${s.maxDisplacement.toFixed(5)} mm; ${mesh.nn} nodes`);
});

test('axisymmetric: thick cylinder under internal pressure vs Lamé', () => {
  const a = 10, b = 20, p = 10, Lz = 10;
  const mesh = mesh2d([rect(b - a, Lz, a, 0)], { size: 0.8 });
  // Plane strain ends: no axial motion on the bottom (0) and top (2); pressure on the inner face (3).
  const r = planeStudy({ mesh, mode: 'axisymmetric', material: { E, nu }, fixtures: [{ tags: [0, 2], ux: null, uy: 0 }], loads: [{ tags: [3], pressure: p }] });
  assert.ok(r.ok, r.error);
  const u = (rr) => ((1 + nu) / E) * ((p * a * a) / (b * b - a * a)) * ((1 - 2 * nu) * rr + (b * b) / rr);
  let inner = 0; for (let n = 0; n < mesh.nn; n++) if (Math.abs(mesh.nodes[2 * n] - a) < 1e-9) inner = Math.max(inner, r.displacement[2 * n]);
  within(inner, u(a), 0.03, 'inner radial displacement');
  // Hoop stress at the bore: p (a² + b²) / (b² − a²).
  let hoop = 0; for (let n = 0; n < mesh.nn; n++) if (Math.abs(mesh.nodes[2 * n] - a) < 1e-9) hoop = Math.max(hoop, r.stress[4 * n + 2]);
  within(hoop, (p * (a * a + b * b)) / (b * b - a * a), 0.05, 'bore hoop stress');
  console.log(`  thick cylinder: u(a) ${inner.toExponential(5)} vs ${u(a).toExponential(5)} mm (${pct(inner, u(a))}); hoop ${hoop.toFixed(3)} vs ${((p * (a * a + b * b)) / (b * b - a * a)).toFixed(3)} MPa`);
});

test('plane strain: a constrained block heated by ΔT carries σ = −E α ΔT / (1 − 2ν) in-plane', () => {
  const mesh = mesh2d([rect(10, 10)], { size: 2 });
  const alpha = 12, dT = 50;
  const r = planeStudy({ mesh, mode: 'strain', material: { E, nu, alpha }, deltaT: dT, fixtures: [{ tags: [0, 2], ux: null, uy: 0 }, { tags: [1, 3], ux: 0, uy: null }] });
  assert.ok(r.ok, r.error);
  const exact = (-E * alpha * 1e-6 * dT) / (1 - 2 * nu);
  within(r.stress[0], exact, 0.01, 'σxx');
  within(r.stress[2], exact, 0.01, 'σzz');
  console.log(`  thermal plane strain: σxx ${r.stress[0].toFixed(3)} vs ${exact.toFixed(3)} MPa`);
});

test('magnetostatics 2D: a current-carrying strip — B at its surface μ0·J·w/2', () => {
  const w = 10, J = 2;     // A/mm²
  const mesh = mesh2d([rect(w, 40, -w / 2, 0)], { size: 1 });
  const r = magnetostatic2d({ mesh, mur: 1, currentDensity: J, fixtures: [{ tags: [1, 3], value: 0 }] });
  assert.ok(r.ok, r.error);
  const exact = MU0 * J * 1e6 * (w * 1e-3) / 2;
  within(r.maxB, exact, 0.03, 'max B');
  console.log(`  strip: B max ${r.maxB.toExponential(5)} T vs ${exact.toExponential(5)} T (${pct(r.maxB, exact)}), energy ${r.energy.toExponential(4)} J/m`);
});

test('magnetostatics 2D regions: a long straight conductor B = μ0·I/(2πr) and a magnetised cylinder B = Br/2', () => {
  const circ = (r, n) => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);
  const t0 = Date.now();
  // A conductor of radius 5 mm in air of radius 100 mm, A_z = 0 outside (no fixtures: the whole boundary).
  const mesh = mesh2d([{ points: circ(100, 128) }], { size: 4, regions: [{ points: circ(5, 32) }] });
  assert.ok(mesh.ok, mesh.error);
  let inside = 0, polyArea = 0;
  for (let e = 0; e < mesh.ne; e++) if (mesh.region[e] === 0) inside++;
  const P = circ(5, 32); for (let i = 0; i < 32; i++) { const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % 32]; polyArea += (x0 * y1 - x1 * y0) / 2; }
  assert.ok(inside > 10, `elements in the conductor: ${inside}`);
  const J = 10, I = J * polyArea;   // A/mm² over the polygon's area → A
  const r = magnetostatic2d({ mesh, regions: [{ currentDensity: J }] });
  assert.ok(r.ok, r.error);
  const ring = (R, tol) => { let s = 0, c = 0; for (let n = 0; n < mesh.nn; n++) if (Math.abs(Math.hypot(mesh.nodes[2 * n], mesh.nodes[2 * n + 1]) - R) < tol) { s += r.Bmag[n]; c++; } return s / c; };
  const worst = [];
  for (const R of [10, 20, 40, 70]) {
    const exact = (MU0 * I) / (2 * Math.PI * R * 1e-3), got = ring(R, 2);
    within(got, exact, 0.03, `B at r = ${R} mm`);
    worst.push(pct(got, exact));
  }
  // A transversely magnetised cylinder (μr 1, Hc 800 kA/m along x): inside B = Br/2 = μ0·Hc/2 (the outer
  // boundary at 10 radii adds about (a/R)² = 1 %).
  const m2 = mesh2d([{ points: circ(100, 128) }], { size: 4, regions: [{ points: circ(10, 48) }] });
  const r2 = magnetostatic2d({ mesh: m2, regions: [{ coercivity: 800, direction: [1, 0] }] });
  let s = 0, c = 0; for (let n = 0; n < m2.nn; n++) if (Math.hypot(m2.nodes[2 * n], m2.nodes[2 * n + 1]) < 6) { s += r2.B[2 * n]; c++; }
  const Bx = s / c, exactM = (MU0 * 800e3) / 2;
  within(Bx, exactM, 0.03, 'magnet B inside');
  console.log(`  conductor: B errors at r = 10, 20, 40, 70 mm: ${worst.join(', ')}; magnet B ${Bx.toFixed(4)} T vs ${exactM.toFixed(4)} T (${pct(Bx, exactM)}), ${Date.now() - t0} ms`);
});

test('Stokes 2D: Poiseuille channel — max velocity Δp·H²/(8μL)', () => {
  const L = 100, H = 10, mu = 1, dp = 100;   // Pa·s, Pa (a viscous oil: Re ≈ 0.1)
  const mesh = mesh2d([rect(L, H)], { size: 1 });
  const t0 = Date.now();
  const r = stokes2d({ mesh, viscosity: mu, density: 1000, walls: [{ tags: [0, 2] }], pressures: [{ tags: [3], value: dp }, { tags: [1], value: 0 }] });
  assert.ok(r.ok, `${r.error} div ${r.divergence}`);
  const exact = (dp * 1e-6 * H * H) / (8 * mu * 1e-6 * L);   // mm/s
  within(r.maxVelocity, exact, 0.05, 'max velocity');
  // Flow along +x: in through the inlet (negative outward rate), out of the outlet; per depth Q = 2/3 umax H.
  const qin = r.flowRates.find((q) => q.tags[0] === 3).rate, qout = r.flowRates.find((q) => q.tags[0] === 1).rate;
  within(qout, (2 / 3) * exact * H, 0.05, 'flow rate');
  within(-qin, qout, 0.01, 'mass balance');
  assert.ok(r.reynolds < 1, `Re ${r.reynolds}`);
  console.log(`  Poiseuille: u max ${r.maxVelocity.toFixed(4)} vs ${exact.toFixed(4)} mm/s (${pct(r.maxVelocity, exact)}), Q ${qout.toFixed(3)} mm²/s, div ${r.divergence.toExponential(2)}, ${r.iterations} updates, ${mesh.nn} nodes, ${Date.now() - t0} ms`);
});

/** A box surface [0,a]×[0,b]×[0,c] with faces 0: x=0, 1: x=a, 2: y=0, 3: y=b, 4: z=0, 5: z=c (outward triangles). */
function boxSurface(a, b, c) {
  const V = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]];
  const quads = [[0, 3, 7, 4], [1, 5, 6, 2], [0, 4, 5, 1], [3, 2, 6, 7], [0, 1, 2, 3], [4, 7, 6, 5]];
  const vertices = V.flat(), triangles = [], faceGroups = [];
  quads.forEach((q, id) => { faceGroups.push({ start: triangles.length, count: 6, faceId: id }); triangles.push(q[0], q[2], q[1], q[0], q[3], q[2]); });
  return { vertices, triangles, faceGroups };
}

test('Stokes 3D: square duct — centre velocity vs the series solution', () => {
  const Lx = 40, a = 8, mu = 1, dp = 100;
  const t0 = Date.now();
  const r = stokes3d({ bodies: [{ mesh: boxSurface(Lx, a, a), material: {}, name: 'Duct' }], mesh: { size: 2 }, viscosity: mu, density: 1000,
    walls: [{ faceId: 2 }, { faceId: 3 }, { faceId: 4 }, { faceId: 5 }], pressures: [{ faceId: 0, value: dp }, { faceId: 1, value: 0 }] });
  assert.ok(r.ok, `${r.error} div ${r.divergence}`);
  // Centre velocity of a square duct: G a²/(8μ) − (4 G a²/(μπ³)) Σ_odd (−1)^((n−1)/2) / (n³ cosh(nπ/2)), G = Δp/L.
  const G = (dp * 1e-6) / Lx, m = mu * 1e-6;
  let s = 0; for (let n = 1; n < 40; n += 2) s += ((-1) ** ((n - 1) / 2)) / (n ** 3 * Math.cosh((n * Math.PI) / 2));
  const exact = (G * a * a) / (8 * m) - ((4 * G * a * a) / (m * Math.PI ** 3)) * s;
  within(r.maxVelocity, exact, 0.15, 'centre velocity');
  // The flow runs along +x.
  let ux = 0, n0 = 0; for (let n = 0; n < r.nodeCount; n++) if (r.speed[n] > 0.5 * r.maxVelocity) { ux += r.velocity[3 * n]; n0++; }
  assert.ok(ux / n0 > 0.9 * 0.5 * r.maxVelocity, 'flow along the pressure drop');
  assert.ok(r.divergence < 1e-2, `divergence ${r.divergence}`);
  const qin = r.flowRates[0].rate, qout = r.flowRates[1].rate;
  within(-qin, qout, 0.05, 'mass balance');
  console.log(`  duct: u max ${r.maxVelocity.toFixed(4)} vs ${exact.toFixed(4)} mm/s (${pct(r.maxVelocity, exact)}), Q ${qout.toFixed(3)} mm³/s, ${r.nodeCount} nodes, ${r.method}, ${r.iterations} updates, ${Date.now() - t0} ms`);
});
