// Beam and shell structures (src/cad/fem/structure.js) against closed-form answers: Euler buckling of pinned and
// clamped-free columns, a beam cantilever's tip deflection in both bending planes and its first natural frequency,
// section properties, a simply supported plate under pressure (Kirchhoff) and pressed in its plane (plate buckling,
// k = 4), and a mixed beam + shell model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beamSection, structureStudy } from '../../src/cad/fem/structure.js';
import { sectionProperties } from '../../src/cad/fem/beam.js';

const within = (value, expected, rel, what) => assert.ok(Math.abs(value - expected) <= rel * Math.abs(expected), `${what}: ${value} vs ${expected} (±${rel * 100}%)`);
const pct = (v, e) => `${(((v - e) / e) * 100).toFixed(3)} %`;
const steel = { E: 200000, nu: 0.3, density: 7850, yield: 250 };

test('buckling: pinned–pinned and clamped–free columns vs Euler', () => {
  const L = 1000, sec = beamSection('Rectangle', { width: 20, height: 30 });
  const I = Math.min(sec.Iy, sec.Iz);
  const t0 = Date.now();
  const pinned = structureStudy({
    kind: 'buckling', beams: [{ points: [[0, 0, 0], [0, 0, L]], section: sec, material: steel, size: L / 40 }],
    fixtures: [{ points: [[0, 0, 0]], dofs: [0, 1, 2, 5] }, { points: [[0, 0, L]], dofs: [0, 1] }],
    loads: [{ points: [[0, 0, L]], force: [0, 0, -1] }], modes: 3,
  });
  assert.ok(pinned.ok, pinned.error);
  const euler = (Math.PI ** 2 * steel.E * I) / L ** 2;
  within(pinned.loadFactors[0], euler, 0.03, 'pinned column');
  assert.ok(pinned.loadFactors[0] < pinned.loadFactors[1] + 1e-9);
  assert.equal(pinned.bucklingShapes[0].length, 3 * pinned.nn);
  const free = structureStudy({
    kind: 'buckling', beams: [{ points: [[0, 0, 0], [0, 0, L]], section: sec, material: steel, size: L / 40 }],
    fixtures: [{ points: [[0, 0, 0]], dofs: 'fixed' }], loads: [{ points: [[0, 0, L]], force: [0, 0, -1] }], modes: 2,
  });
  const eulerFree = (Math.PI ** 2 * steel.E * I) / (4 * L ** 2);
  within(free.loadFactors[0], eulerFree, 0.03, 'clamped-free column');
  console.log(`  pinned column: ${pinned.loadFactors[0].toFixed(2)} N vs ${euler.toFixed(2)} N (${pct(pinned.loadFactors[0], euler)}); clamped-free: ${free.loadFactors[0].toFixed(2)} N vs ${eulerFree.toFixed(2)} N (${pct(free.loadFactors[0], eulerFree)}); ${Date.now() - t0} ms`);
});

test('beam cantilever: tip deflection PL³/3EI in both bending planes, reactions and fibre stress', () => {
  const L = 500, P = 100, sec = beamSection('Rectangle', { width: 10, height: 25 });
  const run = (force) => structureStudy({
    kind: 'static', beams: [{ points: [[0, 0, 0], [L, 0, 0]], section: sec, material: steel, size: 25 }],
    fixtures: [{ points: [[0, 0, 0]], dofs: 'fixed' }], loads: [{ points: [[L, 0, 0]], force }],
  });
  const down = run([0, 0, -P]), side = run([0, P, 0]);
  // Default orientation of a horizontal member: width horizontal (y), height up (z).
  const wz = (P * L ** 3) / (3 * steel.E * sec.Iy), wy = (P * L ** 3) / (3 * steel.E * sec.Iz);
  within(down.maxDisplacement, wz, 0.01, 'tip deflection (vertical)');
  within(side.maxDisplacement, wy, 0.01, 'tip deflection (sideways)');
  within(down.reactions[0].force[2], P, 1e-6, 'reaction');
  within(Math.abs(down.reactions[0].moment[1]), P * L, 1e-6, 'root moment');
  within(down.maxStress, (P * L * sec.cz) / sec.Iy, 0.01, 'root fibre stress');
  console.log(`  cantilever: ${down.maxDisplacement.toFixed(5)} vs ${wz.toFixed(5)} mm (${pct(down.maxDisplacement, wz)}), sideways ${side.maxDisplacement.toFixed(5)} vs ${wy.toFixed(5)} mm (${pct(side.maxDisplacement, wy)}), stress ${down.maxStress.toFixed(2)} MPa`);
});

test('section properties of a pipe and an I shape', () => {
  const pipe = beamSection('Pipe', { diameter: 60, thickness: 5 });
  within(pipe.A, (Math.PI / 4) * (60 ** 2 - 50 ** 2), 1e-12, 'pipe area');
  within(pipe.Iy, (Math.PI / 64) * (60 ** 4 - 50 ** 4), 1e-12, 'pipe I');
  within(pipe.J, (Math.PI / 32) * (60 ** 4 - 50 ** 4), 1e-12, 'pipe J');
  const I = beamSection('I', { width: 100, height: 200, webThickness: 6, flangeThickness: 10 });
  // The same outline integrated as a polygon.
  const W = 100, H = 200, tw = 6, tf = 10;
  const poly = sectionProperties([{ pts: [[-W / 2, -H / 2], [W / 2, -H / 2], [W / 2, -H / 2 + tf], [tw / 2, -H / 2 + tf], [tw / 2, H / 2 - tf], [W / 2, H / 2 - tf], [W / 2, H / 2], [-W / 2, H / 2], [-W / 2, H / 2 - tf], [-tw / 2, H / 2 - tf], [-tw / 2, -H / 2 + tf], [-W / 2, -H / 2 + tf]] }]);
  within(I.A, poly.A, 1e-9, 'I area');
  within(I.Iy, poly.Iu, 1e-9, 'I strong-axis I');
  within(I.Iz, poly.Iv, 1e-9, 'I weak-axis I');
  within(I.J, (2 * W * tf ** 3 + (H - 2 * tf) * tw ** 3) / 3, 1e-12, 'I torsion constant');
  const rect = beamSection('Rectangle', { width: 10, height: 10 });
  within(rect.J, 0.1406 * 10 ** 4, 0.005, 'square torsion constant');
  console.log(`  pipe A ${pipe.A.toFixed(2)} I ${pipe.Iy.toFixed(0)}; I shape A ${I.A} Iy ${I.Iy.toFixed(0)} Iz ${I.Iz.toFixed(0)} J ${I.J.toFixed(0)}`);
});

/** A structured triangle mesh of an a × a square in the XY plane (alternating diagonals). */
function plate(a, n) {
  const nodes = [], tris = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) nodes.push((a * i) / n, (a * j) / n, 0);
  const id = (i, j) => j * (n + 1) + i;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const p = id(i, j), q = id(i + 1, j), r = id(i + 1, j + 1), s = id(i, j + 1);
    if ((i + j) % 2) tris.push(p, q, r, p, r, s); else tris.push(p, q, s, q, r, s);
  }
  return { nodes: Float64Array.from(nodes), triangles: Int32Array.from(tris) };
}

test('shell plate: simply supported square under pressure vs the Kirchhoff solution', () => {
  const a = 1000, t = 10, q = 0.01, mat = { E: 200000, nu: 0.3, density: 7850 };
  const m = plate(a, 20);
  const edges = [[[0, 0, 0], [a, 0, 0]], [[a, 0, 0], [a, a, 0]], [[a, a, 0], [0, a, 0]], [[0, a, 0], [0, 0, 0]]];
  const t0 = Date.now();
  const r = structureStudy({ kind: 'static', shells: [{ ...m, thickness: t, material: mat }], fixtures: [{ segments: edges, dofs: 'pinned' }], loads: [{ pressure: q }] });
  assert.ok(r.ok, r.error);
  const D = (mat.E * t ** 3) / (12 * (1 - mat.nu ** 2));
  const exact = (0.00406 * q * a ** 4) / D;
  const centre = r.nodes.findIndex((_, i) => i % 3 === 0 && Math.abs(r.nodes[i] - a / 2) < 1e-6 && Math.abs(r.nodes[i + 1] - a / 2) < 1e-6) / 3;
  const w = -r.displacement[6 * centre + 2];
  within(w, exact, 0.05, 'plate centre deflection');
  within(-r.appliedForce[2], q * a * a, 1e-9, 'total pressure load');
  console.log(`  plate: ${w.toFixed(4)} mm vs ${exact.toFixed(4)} mm (${pct(w, exact)}), ${r.nn} nodes, ${Date.now() - t0} ms`);
});

test('shell buckling: a simply supported square plate pressed along x vs σcr = kπ²E/(12(1−ν²))(t/b)², k = 4', () => {
  const b = 100, t = 1, F = 1000, mat = { E: 200000, nu: 0.3, density: 7850 };
  const m = plate(b, 16);
  const edge = (p, q, dofs) => ({ segments: [[p, q]], dofs });
  const t0 = Date.now();
  // w = 0 on every edge (simply supported); u = 0 on x = 0 and v = 0 at a corner (no rigid motion in the plane).
  const r = structureStudy({
    kind: 'buckling', modes: 2, shells: [{ ...m, thickness: t, material: mat }],
    fixtures: [edge([0, 0, 0], [b, 0, 0], [2]), edge([0, b, 0], [b, b, 0], [2]), edge([0, 0, 0], [0, b, 0], [0, 2]), edge([b, 0, 0], [b, b, 0], [2]), { points: [[0, 0, 0]], dofs: [1] }],
    loads: [{ segments: [[[b, 0, 0], [b, b, 0]]], force: [-F, 0, 0] }],
  });
  assert.ok(r.ok, r.error);
  const scr = (4 * Math.PI ** 2 * mat.E) / (12 * (1 - mat.nu ** 2)) * (t / b) ** 2;
  const exact = (scr * t * b) / F;
  within(r.loadFactors[0], exact, 0.05, 'first buckling load factor');
  // The second mode has two half waves along x: k = (2 + 1/2)² = 6.25.
  within(r.loadFactors[1], exact * 6.25 / 4, 0.05, 'second buckling load factor');
  // The mode is out of the plane, largest in the middle.
  const shape = r.bucklingShapes[0];
  let wz = 0, wxy = 0; for (let n = 0; n < r.nn; n++) { wz = Math.max(wz, Math.abs(shape[3 * n + 2])); wxy = Math.max(wxy, Math.hypot(shape[3 * n], shape[3 * n + 1])); }
  assert.ok(wz > 100 * wxy, `out-of-plane mode (w ${wz}, in-plane ${wxy})`);
  console.log(`  plate buckling: λ ${r.loadFactors[0].toFixed(4)} vs ${exact.toFixed(4)} (${pct(r.loadFactors[0], exact)}), σcr ${(r.loadFactors[0] * F / (b * t)).toFixed(3)} MPa vs ${scr.toFixed(3)} MPa, ${r.nn} nodes, ${Date.now() - t0} ms`);
});

test('modal: beam cantilever first natural frequency', () => {
  const L = 800, sec = beamSection('Circle', { diameter: 20 });
  const r = structureStudy({ kind: 'modal', beams: [{ points: [[0, 0, 0], [L, 0, 0]], section: sec, material: steel, size: L / 30 }], fixtures: [{ points: [[0, 0, 0]], dofs: 'fixed' }], modes: 3 });
  assert.ok(r.ok, r.error);
  const rho = steel.density * 1e-12;
  const exact = (1.875 ** 2 / (2 * Math.PI)) * Math.sqrt((steel.E * sec.Iy) / (rho * sec.A * L ** 4));
  within(r.frequencies[0], exact, 0.02, 'first frequency');
  // A round section: the first two modes are the same bending in two planes.
  within(r.frequencies[1], exact, 0.02, 'second (other plane)');
  assert.equal(r.modeShapes[0].length, 3 * r.nn);
  console.log(`  cantilever frequency: ${r.frequencies[0].toFixed(3)} Hz vs ${exact.toFixed(3)} Hz (${pct(r.frequencies[0], exact)}); modes ${r.frequencies.map((f) => f.toFixed(1)).join(', ')}`);
});

test('mixed: a beam welded under a plate edge shares the plate nodes', () => {
  const a = 400, m = plate(a, 8), mat = { E: 70000, nu: 0.33, density: 2700, yield: 200 };
  const sec = beamSection('I', { width: 40, height: 60, webThickness: 4, flangeThickness: 5 });
  const r = structureStudy({
    kind: 'static', shells: [{ ...m, thickness: 4, material: mat }],
    beams: [{ points: [[0, a, 0], [a, a, 0]], section: sec, material: mat, size: 50 }],
    fixtures: [{ segments: [[[0, 0, 0], [0, a, 0]]], dofs: 'fixed' }],
    loads: [{ pressure: 0.002 }], gravity: [0, 0, -9.81],
  });
  assert.ok(r.ok, r.error);
  // The beam's nodes are the plate's edge nodes: no extra nodes.
  assert.equal(r.nn, m.nodes.length / 3);
  assert.equal(r.beamElements.length / 2, 8);
  // The stiffened edge deflects less than the free opposite edge.
  const at = (x, y) => r.nodes.findIndex((_, i) => i % 3 === 0 && Math.abs(r.nodes[i] - x) < 1e-6 && Math.abs(r.nodes[i + 1] - y) < 1e-6) / 3;
  const wBeam = -r.displacement[6 * at(a, a) + 2], wFree = -r.displacement[6 * at(a, 0) + 2];
  assert.ok(wBeam > 0 && wFree > wBeam, `beam edge ${wBeam}, free edge ${wFree}`);
  const total = r.reactions[0].force[2];
  within(total, -r.appliedForce[2], 1e-6, 'reaction balances the loads');
  assert.ok(r.beamForces.length === 8 && r.maxStress > 0 && Number.isFinite(r.minFactorOfSafety));
  console.log(`  mixed: ${r.nn} nodes, beam edge ${wBeam.toFixed(4)} mm, free edge ${wFree.toFixed(4)} mm, max stress ${r.maxStress.toFixed(2)} MPa`);
});
