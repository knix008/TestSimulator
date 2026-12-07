// Inertia in the flow engine (src/cad/fem/flow.js, option convection): the lid-driven cavity at Re = 100 against the
// published centre-line extremes (Ghia, Ghia & Shin 1982), a developing channel flow against the entrance-length
// correlation, a transient start-up that settles on the steady answer, and the 3D duct.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mesh2d } from '../../src/cad/fem/mesh2d.js';
import { stokes2d, stokes3d, bicgstab } from '../../src/cad/fem/flow.js';

const within = (value, expected, rel, what) => assert.ok(Math.abs(value - expected) <= rel * Math.abs(expected), `${what}: ${value} vs ${expected} (±${rel * 100}%)`);
const rect = (w, h, x0 = 0, y0 = 0) => ({ points: [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]], tags: [0, 1, 2, 3] });

/** Extremes of velocity component c along the line where coordinate `along` is near `at` (nodes within tol). */
function lineExtremes(mesh, u, along, at, c, tol) {
  let min = Infinity, max = -Infinity, minAt = 0, maxAt = 0;
  for (let n = 0; n < mesh.nn; n++) {
    if (Math.abs(mesh.nodes[2 * n + along] - at) > tol) continue;
    const v = u[2 * n + c], s = mesh.nodes[2 * n + 1 - along];
    if (v < min) { min = v; minAt = s; }
    if (v > max) { max = v; maxAt = s; }
  }
  return { min, max, minAt, maxAt };
}

test('BiCGSTAB solves a small nonsymmetric system (the convection-diffusion matrix of a 1D grid)', () => {
  const n = 60, h = 1 / (n + 1), pe = 40;
  const apply = (x, y) => { for (let i = 0; i < n; i++) y[i] = (2 * x[i] - (i > 0 ? x[i - 1] : 0) - (i < n - 1 ? x[i + 1] : 0)) / (h * h) + (pe * ((i < n - 1 ? x[i + 1] : 0) - (i > 0 ? x[i - 1] : 0))) / (2 * h); };
  const b = new Float64Array(n).fill(1), x = new Float64Array(n), y = new Float64Array(n);
  const r = bicgstab(apply, (v, z) => z.set(v), b, x, { tol: 1e-12, maxIter: 500 });
  assert.ok(r.converged, `rel ${r.rel}`);
  apply(x, y);
  for (let i = 0; i < n; i++) assert.ok(Math.abs(y[i] - 1) < 1e-6, `row ${i}: ${y[i]}`);
});

test('Navier–Stokes 2D: lid-driven cavity at Re = 100 — centre-line extremes match the published reference; creeping flow does not', () => {
  // 10 mm square, lid 10 mm/s, water-like density 1000 kg/m³ and 0.001 Pa·s: Re = ρUL/μ = 100.
  const L = 10, U = 10, mu = 1e-3, rho = 1000;
  const mesh = mesh2d([rect(L, L)], { size: 0.25 });
  const input = { mesh, viscosity: mu, density: rho, velocities: [{ tags: [2], value: [U, 0] }], walls: [{ tags: [0, 1, 3] }] };
  const t0 = Date.now();
  const ns = stokes2d({ ...input, convection: true });
  assert.ok(ns.ok, `${ns.error} picard ${ns.picard} div ${ns.divergence}`);
  assert.equal(ns.convection, true);
  assert.ok(ns.picard >= 3, `Picard iterations ${ns.picard}`);
  within(ns.reynolds, 100, 0.01, 'Reynolds number');
  const tol = 0.07;
  const vx = lineExtremes(mesh, ns.velocity, 1, L / 2, 1, tol);   // v along y = L/2 (horizontal centre line)
  const uy = lineExtremes(mesh, ns.velocity, 0, L / 2, 0, tol);   // u along x = L/2 (vertical centre line)
  // Ghia et al. (1982), Re = 100: v max 0.17527 at x = 0.2344, v min −0.24533 at x = 0.8047, u min −0.21090 at y = 0.4531.
  within(vx.max / U, 0.17527, 0.04, 'v max');
  within(vx.min / U, -0.24533, 0.04, 'v min');
  within(uy.min / U, -0.21090, 0.04, 'u min');
  assert.ok(Math.abs(vx.maxAt / L - 0.2344) < 0.03 && Math.abs(vx.minAt / L - 0.8047) < 0.03 && Math.abs(uy.minAt / L - 0.4531) < 0.04, `extreme positions ${vx.maxAt} ${vx.minAt} ${uy.minAt}`);
  // Without inertia the flow is symmetric: |v min| ≈ v max, far from the Re = 100 value.
  const st = stokes2d(input);
  const sx = lineExtremes(mesh, st.velocity, 1, L / 2, 1, tol);
  assert.ok(Math.abs(Math.abs(sx.min) - sx.max) / sx.max < 0.03, `creeping flow symmetric: ${sx.min} ${sx.max}`);
  assert.ok(Math.abs(sx.min / U) < 0.2, `creeping flow v min ${sx.min / U} is not the inertial −0.245`);
  console.log(`  cavity Re 100: v max ${(vx.max / U).toFixed(4)} (0.1753), v min ${(vx.min / U).toFixed(4)} (−0.2453), u min ${(uy.min / U).toFixed(4)} (−0.2109); ${ns.picard} Picard, ${mesh.nn} nodes, ${Date.now() - t0} ms`);
});

test('Navier–Stokes 2D: a uniform inflow develops into the parabola; the entrance length follows the correlation and grows with inertia', () => {
  // Channel H = 10 mm, 80 mm long; mean speed 2 mm/s; water: Re = ρUH/μ = 20.
  const L = 80, H = 10, mu = 1e-3, U = 2;
  const mesh = mesh2d([rect(L, H)], { size: 0.5 });
  const input = { mesh, viscosity: mu, density: 1000, velocities: [{ tags: [3], value: [U, 0] }], walls: [{ tags: [0, 2] }], pressures: [{ tags: [1], value: 0 }] };
  const centre = (r) => { const pts = []; for (let n = 0; n < mesh.nn; n++) if (Math.abs(mesh.nodes[2 * n + 1] - H / 2) < 0.05) pts.push([mesh.nodes[2 * n], r.velocity[2 * n]]); return pts.sort((p, q) => p[0] - q[0]); };
  /** Where the centre-line speed first reaches 99 % of its developed value (the mean over 50 < x < 70). */
  const entrance = (r) => { const c = centre(r), far = c.filter(([x]) => x > 50 && x < 70), v0 = far.reduce((t, [, v]) => t + v, 0) / far.length; return c.find(([, v]) => v >= 0.99 * v0)?.[0] ?? Infinity; };
  const st = stokes2d(input), ns = stokes2d({ ...input, convection: true });
  assert.ok(st.ok && ns.ok, `${st.error} ${ns.error}`);
  // Far downstream both are the parabola: centre speed 1.5 U.
  for (const r of [st, ns]) { const far = centre(r).filter(([x]) => x > 50 && x < 70); for (const [x, v] of far) within(v, 1.5 * U, 0.02, `developed centre speed at x = ${x}`); }
  // Entrance length L/H ≈ 0.6/(1 + 0.035 Re) + 0.056 Re (Durst et al. 2005): 1.47 H at Re 20, 0.6 H without inertia.
  const Le = entrance(ns) / H, Ls = entrance(st) / H;
  within(Le, 0.6 / (1 + 0.035 * 20) + 0.056 * 20, 0.3, 'inertial entrance length / H');
  assert.ok(Le > 1.5 * Ls, `inertia lengthens the entrance: ${Le} vs ${Ls}`);
  within(-ns.flowRates[0].rate, ns.flowRates[1].rate, 0.01, 'mass balance');
  console.log(`  channel Re 20: entrance ${Le.toFixed(2)} H (correlation 1.47 H), creeping ${Ls.toFixed(2)} H; ${ns.picard} Picard`);
});

test('Navier–Stokes 2D: a transient start of the cavity settles on the steady inertial answer', () => {
  const L = 10, U = 10, mu = 1e-2, rho = 1000;   // Re = 10
  const mesh = mesh2d([rect(L, L)], { size: 0.5 });
  const input = { mesh, viscosity: mu, density: rho, velocities: [{ tags: [2], value: [U, 0] }], walls: [{ tags: [0, 1, 3] }], convection: true };
  const steady = stokes2d(input);
  assert.ok(steady.ok, steady.error);
  // Diffusion time ρL²/μ = 10 s; run 15 s in 30 steps.
  const tr = stokes2d({ ...input, transient: { dt: 0.5, steps: 30 } });
  assert.ok(tr.ok, `${tr.error} div ${tr.divergence}`);
  assert.equal(tr.history.length, 30);
  for (let k = 1; k < tr.history.length; k++) assert.ok(tr.history[k].maxVelocity >= tr.history[k - 1].maxVelocity - 1e-9 || k > 5, 'speeds up from rest');
  let du = 0, un = 0;
  for (let i = 0; i < steady.velocity.length; i++) { du += (tr.velocity[i] - steady.velocity[i]) ** 2; un += steady.velocity[i] ** 2; }
  assert.ok(Math.sqrt(du / un) < 0.02, `transient end vs steady: ${Math.sqrt(du / un)}`);
});

/** A box surface [0,a]×[0,b]×[0,c] with faces 0: x=0, 1: x=a, 2: y=0, 3: y=b, 4: z=0, 5: z=c (outward triangles). */
function boxSurface(a, b, c) {
  const V = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]];
  const quads = [[0, 3, 7, 4], [1, 5, 6, 2], [0, 4, 5, 1], [3, 2, 6, 7], [0, 1, 2, 3], [4, 7, 6, 5]];
  const vertices = V.flat(), triangles = [], faceGroups = [];
  quads.forEach((q, id) => { faceGroups.push({ start: triangles.length, count: 6, faceId: id }); triangles.push(q[0], q[2], q[1], q[0], q[3], q[2]); });
  return { vertices, triangles, faceGroups };
}

test('Navier–Stokes 3D: a uniform inflow into a square duct develops; inertia lengthens the entrance and keeps the flow rate', () => {
  const Lx = 30, a = 6, mu = 1e-3, U = 5;   // Re = ρUa/μ = 30
  const bodies = [{ mesh: boxSurface(Lx, a, a), material: {}, name: 'Duct' }];
  const input = { bodies, mesh: { size: 1.5 }, viscosity: mu, density: 1000, velocities: [{ faceId: 0, value: [U, 0, 0] }], walls: [{ faceId: 2 }, { faceId: 3 }, { faceId: 4 }, { faceId: 5 }], pressures: [{ faceId: 1, value: 0 }] };
  const st = stokes3d(input);
  const ns = stokes3d({ ...input, model: st.model, convection: true });
  assert.ok(st.ok, st.error);
  assert.ok(ns.ok, `${ns.error} picard ${ns.picard} div ${ns.divergence}`);
  assert.ok(ns.picard >= 2, `Picard ${ns.picard}`);
  within(-ns.flowRates[0].rate, ns.flowRates[1].rate, 0.03, 'mass balance');
  // The centre-line speed a short way in: inertia carries the flat inflow further, so it is still lower there.
  const centre = (r, x) => { let best = Infinity, v = 0; const m = r.model; for (let n = 0; n < m.nn; n++) { const d = Math.hypot(m.nodes[3 * n] - x, m.nodes[3 * n + 1] - a / 2, m.nodes[3 * n + 2] - a / 2); if (d < best) { best = d; v = r.velocity[3 * n]; } } return v; };
  assert.ok(centre(ns, 4) < centre(st, 4) - 0.01 * U, `entrance: inertial ${centre(ns, 4)} below creeping ${centre(st, 4)}`);
});
