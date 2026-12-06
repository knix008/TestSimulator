// Structural members and thin walls in one model (no kernel, no DOM): 3D Euler–Bernoulli beam elements on polylines
// and flat three-node facet shells (CST membrane + DKT bending, shell.js) share 6 degrees of freedom per node
// (u v w θx θy θz, global axes) in one sparse symmetric system. Nodes are merged by position, so a beam whose points
// lie on shell nodes is welded to the shell there (a beam piece is also split at every shell node on its line).
//
// Sections (beamSection): rectangle, circle, pipe and I shape by closed formulas — area, second moments about the
// section's y (width, along the orientation vector u) and z = x × y axes, the torsion constant (exact for round
// shapes, the series value for a rectangle, Σ b t³ / 3 for the open I shape) and the outline for the fibre stress.
//
// Studies (structureStudy):
//   static    K u = f. Loads: forces / moments at points or shared along polylines (by tributary length), uniform
//             member loads q (consistent fixed-end loads), shell pressure, gravity (beams ρ A g, shells ρ t A g).
//   modal     K φ = ω² M φ with a lumped mass (translations m/2 or m/3 per node, rotary inertia ρ I L / 2 for beam
//             rotations and ρ t³ A / 36 for shell rotations, a small floor so no rotation is massless), LOBPCG with
//             the envelope LDLᵀ inverse of K.
//   buckling  the static state's axial forces P give each beam the consistent geometric stiffness K_G (bending in both
//             planes, P/L on the axial and P·I_p/(A L) on the torsional dofs); K φ = λ (−K_G) φ, the smallest positive
//             λ first. Shells add theirs from the membrane forces N of the static state (shell.js
//             shellGeometricStiffness): a plate pressed in its plane buckles out of it.
// Stresses: beams |N/A − M_z y/I_z + M_y z/I_y| largest over the section outline at both element ends; shells the
// larger von Mises of the top and bottom surfaces (shell.js); averaged at the nodes, the larger of the two kinds.
// Units: mm, N, MPa (N/mm²), kg/m³ (mass t/mm³ = 1e-12 × kg/m³), m/s², s, Hz.

import { localStiffness, elementAxes } from './beam.js';
import { facetFrame, facetStiffness, toGlobal, shellStresses, shellGeometricStiffness, facetMembraneForces } from './shell.js';
import { nodeGraph, csrFromGraph, assemble, applyDirichlet, multiply, solveSystem, cloneMatrix, lobpcg, rcmOrder, envelopeSize, envelopeFactor, diagonal, inexactInverse, preconditioner } from './sparse.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);

// ───────────────────────── sections

/** Torsion constant of a solid rectangle a × b (a ≥ b). */
const rectJ = (w, h) => { const a = Math.max(w, h), b = Math.min(w, h); return a * b ** 3 * (1 / 3 - 0.21 * (b / a) * (1 - b ** 4 / (12 * a ** 4))); };
const circlePts = (r, n = 24) => Array.from({ length: n }, (_, k) => [r * Math.cos((2 * Math.PI * k) / n), r * Math.sin((2 * Math.PI * k) / n)]);

/**
 * Beam section properties. kind 'Rectangle' { width, height } | 'Circle' { diameter } | 'Pipe' { diameter, thickness }
 * | 'I' { width, height, webThickness, flangeThickness } → { kind, A, Iy (∫ z² dA), Iz (∫ y² dA), J, cy, cz, pts }.
 * y runs along the width (the orientation vector u), z along the height.
 */
export function beamSection(kind, dims = {}) {
  const pos = (v, d) => (Number(v) > 0 ? Number(v) : d);
  switch (kind) {
    case 'Circle': {
      const d = pos(dims.diameter, 10), r = d / 2, I = (Math.PI * d ** 4) / 64;
      return { kind, A: (Math.PI * d * d) / 4, Iy: I, Iz: I, J: 2 * I, cy: r, cz: r, pts: circlePts(r) };
    }
    case 'Pipe': {
      const d = pos(dims.diameter, 20), t = Math.min(pos(dims.thickness, 2), d / 2), di = d - 2 * t, I = (Math.PI * (d ** 4 - di ** 4)) / 64;
      return { kind, A: (Math.PI * (d * d - di * di)) / 4, Iy: I, Iz: I, J: 2 * I, cy: d / 2, cz: d / 2, pts: circlePts(d / 2) };
    }
    case 'I': {
      const b = pos(dims.width, 50), h = pos(dims.height, 100), tf = Math.min(pos(dims.flangeThickness, 6), h / 2 - 1e-6), tw = Math.min(pos(dims.webThickness, 4), b);
      const hw = h - 2 * tf;
      const A = 2 * b * tf + hw * tw;
      const Iy = (b * h ** 3 - (b - tw) * hw ** 3) / 12;
      const Iz = (2 * tf * b ** 3 + hw * tw ** 3) / 12;
      const J = (2 * b * tf ** 3 + hw * tw ** 3) / 3;
      return { kind, A, Iy, Iz, J, cy: b / 2, cz: h / 2, pts: [[-b / 2, -h / 2], [b / 2, -h / 2], [b / 2, h / 2], [-b / 2, h / 2], [tw / 2, hw / 2], [-tw / 2, -hw / 2]] };
    }
    case 'Rectangle': default: {
      const w = pos(dims.width, 10), h = pos(dims.height, 10);
      return { kind: 'Rectangle', A: w * h, Iy: (w * h ** 3) / 12, Iz: (h * w ** 3) / 12, J: rectJ(w, h), cy: w / 2, cz: h / 2, pts: [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] };
    }
  }
}

// ───────────────────────── element matrices

/** Consistent geometric stiffness (12 × 12, local dofs as localStiffness) of an axial force P (tension > 0). */
export function beamGeometricStiffness(P, L, A, Ip) {
  const K = Array.from({ length: 12 }, () => new Float64Array(12));
  const s = (i, j, v) => { K[i][j] += v; if (i !== j) K[j][i] += v; };
  const c = P / (30 * L);
  // x–y plane (v, θz): same signs as the bending stiffness.
  s(1, 1, 36 * c); s(7, 7, 36 * c); s(1, 7, -36 * c);
  s(1, 5, 3 * L * c); s(1, 11, 3 * L * c); s(5, 7, -3 * L * c); s(7, 11, -3 * L * c);
  s(5, 5, 4 * L * L * c); s(11, 11, 4 * L * L * c); s(5, 11, -L * L * c);
  // x–z plane (w, θy = −dw/dx): the couplings change sign.
  s(2, 2, 36 * c); s(8, 8, 36 * c); s(2, 8, -36 * c);
  s(2, 4, -3 * L * c); s(2, 10, -3 * L * c); s(4, 8, 3 * L * c); s(8, 10, 3 * L * c);
  s(4, 4, 4 * L * L * c); s(10, 10, 4 * L * L * c); s(4, 10, -L * L * c);
  // Axial and torsional terms.
  const ka = P / L, kt = (P * Ip) / (A * L);
  s(0, 0, ka); s(6, 6, ka); s(0, 6, -ka);
  s(3, 3, kt); s(9, 9, kt); s(3, 9, -kt);
  return K;
}

/** Global 12 × 12 (flat) of a local one: Tᵀ K T with T = diag(R, R, R, R), R rows the local axes. */
function beamToGlobal(Kl, R) {
  const out = new Float64Array(144);
  for (let I = 0; I < 4; I++) for (let J = 0; J < 4; J++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
    let v = 0;
    for (let p = 0; p < 3; p++) { const rp = R[p][a]; if (!rp) continue; for (let q = 0; q < 3; q++) v += rp * Kl[3 * I + p][3 * J + q] * R[q][b]; }
    out[(3 * I + a) * 12 + 3 * J + b] = v;
  }
  return out;
}

/** Fixed-end forces (local) of a uniform load q (local components, N/mm) over an element of length L. */
function fixedEnd(q, L) {
  const f = new Float64Array(12);
  f[0] = f[6] = (q[0] * L) / 2;
  f[1] = f[7] = (q[1] * L) / 2; f[5] = (q[1] * L * L) / 12; f[11] = -(q[1] * L * L) / 12;
  f[2] = f[8] = (q[2] * L) / 2; f[4] = -(q[2] * L * L) / 12; f[10] = (q[2] * L * L) / 12;
  return f;
}

const DOF_SETS = {
  fixed: [0, 1, 2, 3, 4, 5], clamped: [0, 1, 2, 3, 4, 5], pinned: [0, 1, 2], translations: [0, 1, 2], rotations: [3, 4, 5],
  'roller-x': [0], 'roller-y': [1], 'roller-z': [2], x: [0], y: [1], z: [2],
};
const dofsOf = (d) => (Array.isArray(d) ? d.filter((k) => k >= 0 && k < 6) : DOF_SETS[d] ?? DOF_SETS.fixed);

/** Distance from p to a polyline and the arc length of the nearest point. */
function polylineDistance(p, pts) {
  let best = Infinity, s = 0, acc = 0;
  if (pts.length === 1) return { d: norm(sub(p, pts[0])), s: 0, total: 0 };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], ab = sub(pts[i], a), L2 = dot(ab, ab), L = Math.sqrt(L2);
    const t = L2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2)) : 0;
    const d = norm(sub(add(a, mul(ab, t)), p));
    if (d < best) { best = d; s = acc + t * L; }
    acc += L;
  }
  return { d: best, s, total: acc };
}

const fail = (error, extra = {}) => ({ ok: false, error, nn: 0, nodes: new Float64Array(0), displacement: new Float64Array(0), maxDisplacement: 0, maxStress: 0, nodeStress: new Float64Array(0), reactions: [], frequencies: [], modeShapes: [], loadFactors: [], bucklingShapes: [], ...extra });

/** K⁻¹ (masked) for the eigen solvers: the envelope factor when it fits, else an inexact IC-CG inverse. */
function inverseOf(K, mask) {
  const perm = rcmOrder(K.g), est = envelopeSize(K, perm);
  if (est.size < 4e7) {
    const F = envelopeFactor(K, perm);
    if (F) return (r, z) => { F.solve(r, z); for (let d = 0; d < z.length; d++) if (mask[d]) z[d] = 0; return z; };
  }
  return inexactInverse(K, preconditioner(K), { mask });
}

// ───────────────────────── the study

/**
 * Beams and shells together: static, modal or buckling. See the file header for the input; returns { ok, error, nn,
 * nodes, displacement (6 per node), maxDisplacement, maxDisplacementAt, nodeStress, maxStress, maxStressAt,
 * minFactorOfSafety, reactions [{ force, moment }], appliedForce, beamElements, shellTriangles, beamForces,
 * frequencies, modeShapes, loadFactors, bucklingShapes }.
 */
export function structureStudy(input = {}) {
  const { kind = 'static', beams = [], shells = [], fixtures = [], loads = [], gravity = null, modes = 4, onProgress = null } = input;
  const report = (f, st) => onProgress?.(Math.min(1, Math.max(0, f)), st);
  if (!beams.length && !shells.length) return fail('no-elements');

  // Model size (bounding box diagonal) for the tolerances.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const grow = (p) => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); } };
  for (const b of beams) for (const p of b.points ?? []) grow(p);
  for (const s of shells) for (let i = 0; i < s.nodes.length; i += 3) grow([s.nodes[i], s.nodes[i + 1], s.nodes[i + 2]]);
  const size = Math.max(1e-9, norm(sub(hi, lo)));
  const mergeTol = 1e-6 * size, tol = input.tol > 0 ? input.tol : 1e-3 * size;

  // Nodes merged by position (a hash on cells of the merge tolerance).
  const coords = [], cell = new Map(), h = Math.max(mergeTol * 4, 1e-12);
  const key = (i, j, k) => `${i},${j},${k}`;
  const nodeAt = (p) => {
    const c = p.map((x) => Math.floor(x / h));
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const list = cell.get(key(c[0] + i, c[1] + j, c[2] + k));
      if (list) for (const n of list) if (Math.hypot(coords[3 * n] - p[0], coords[3 * n + 1] - p[1], coords[3 * n + 2] - p[2]) <= mergeTol) return n;
    }
    const n = coords.length / 3;
    coords.push(p[0], p[1], p[2]);
    const k0 = key(...c);
    if (!cell.has(k0)) cell.set(k0, []);
    cell.get(k0).push(n);
    return n;
  };

  // Shells first, so beams can split at their nodes.
  const shellTri = [], shellOf = [], shellMap = [];
  shells.forEach((s, si) => {
    const map = new Int32Array(s.nodes.length / 3);
    for (let i = 0; i < map.length; i++) map[i] = nodeAt([s.nodes[3 * i], s.nodes[3 * i + 1], s.nodes[3 * i + 2]]);
    shellMap.push(map);
    for (let t = 0; t < s.triangles.length; t += 3) { shellTri.push(map[s.triangles[t]], map[s.triangles[t + 1]], map[s.triangles[t + 2]]); shellOf.push(si); }
  });
  const shellNodeCount = coords.length / 3;

  // Beam elements along each polyline piece: split at shell nodes on it, then to the element size.
  const beamEl = [];   // { beam, i, j }
  beams.forEach((b, bi) => {
    const pts = b.points ?? [];
    const esize = b.size > 0 ? b.size : size / 40;
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], c = pts[k], d = sub(c, a), L = norm(d);
      if (!(L > mergeTol)) continue;
      const dir = mul(d, 1 / L);
      const stops = [0, L];
      for (let n = 0; n < shellNodeCount; n++) {
        const p = [coords[3 * n], coords[3 * n + 1], coords[3 * n + 2]], s = dot(sub(p, a), dir);
        if (s > mergeTol && s < L - mergeTol && norm(sub(p, add(a, mul(dir, s)))) <= mergeTol) stops.push(s);
      }
      stops.sort((x, y) => x - y);
      let prev = nodeAt(a);
      for (let q = 1; q < stops.length; q++) {
        const s0 = stops[q - 1], s1 = stops[q], parts = Math.max(1, Math.ceil((s1 - s0) / esize - 1e-9), q === 1 && stops.length === 2 ? 4 : 1);
        for (let m = 1; m <= parts; m++) {
          const s = s0 + ((s1 - s0) * m) / parts;
          const n = m === parts && q === stops.length - 1 ? nodeAt(c) : nodeAt(add(a, mul(dir, s)));
          if (n !== prev) beamEl.push({ beam: bi, i: prev, j: n });
          prev = n;
        }
      }
    }
  });

  const nn = coords.length / 3, ndof = 6 * nn;
  if (!nn) return fail('no-elements');
  const X = Float64Array.from(coords);
  const P = (n) => [X[3 * n], X[3 * n + 1], X[3 * n + 2]];
  const pairs = []; for (const e of beamEl) pairs.push(e.i, e.j);
  const g = nodeGraph(nn, Int32Array.from(shellTri), 3, pairs.length ? Int32Array.from(pairs) : null);
  const K = csrFromGraph(g, 6);
  const f = new Float64Array(ndof);
  const mass = new Float64Array(ndof);
  report(0.1, 'assemble');

  // Beams: stiffness, mass, distributed loads.
  const beamData = beamEl.map((e) => {
    const b = beams[e.beam], sec = b.section ?? beamSection('Rectangle', {}), mat = b.material ?? {};
    const E = Number(mat.E) || 210000, nu = mat.nu ?? 0.3, G = E / (2 * (1 + nu)), rho = (Number(mat.density) || 7850) * 1e-12;
    const xa = P(e.i), xb = P(e.j), L = norm(sub(xb, xa)), ex = mul(sub(xb, xa), 1 / L);
    let u = b.u ?? null;
    if (!u || norm(cross(u, ex)) < 1e-6 * norm(u)) u = Math.abs(ex[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    // The default u for a non-vertical member: the section's height upward (y horizontal, z up).
    if (!b.u && Math.abs(ex[2]) < 0.9) u = cross([0, 0, 1], ex);
    const ax = elementAxes(xa, xb, u), R = [ax.ex, ax.ey, ax.ez];
    const Kl = localStiffness(E, G, sec.A, sec.Iy, sec.Iz, sec.J, L);
    assemble(K, [e.i, e.j], 2, beamToGlobal(Kl, R));
    // Lumped mass with rotary inertia.
    const m = rho * sec.A * L / 2, floor = m * L * L * 1e-4;
    for (const n of [e.i, e.j]) {
      for (let k = 0; k < 3; k++) mass[6 * n + k] += m;
      // Rotary inertia about the local axes, turned to global (diagonal approximation).
      const Jl = [rho * (sec.Iy + sec.Iz) * L / 2, rho * sec.Iy * L / 2, rho * sec.Iz * L / 2];
      for (let k = 0; k < 3; k++) { let v = 0; for (let p = 0; p < 3; p++) v += R[p][k] * R[p][k] * Jl[p]; mass[6 * n + 3 + k] += v + floor; }
    }
    // Distributed loads in global N/mm: gravity ρ A g and member loads.
    let q = [0, 0, 0];
    if (gravity && gravity.some((v) => v)) q = add(q, mul(gravity, (Number(mat.density) || 7850) * 1e-9 * sec.A));
    for (const l of loads) if (l.q && (!l.beams || l.beams.includes(e.beam))) q = add(q, l.q);
    const ql = R.map((r) => dot(r, q)), fe = fixedEnd(ql, L);
    const dofs = [...[0, 1, 2, 3, 4, 5].map((k) => 6 * e.i + k), ...[0, 1, 2, 3, 4, 5].map((k) => 6 * e.j + k)];
    for (let I = 0; I < 4; I++) for (let a = 0; a < 3; a++) { let v = 0; for (let p = 0; p < 3; p++) v += R[p][a] * fe[3 * I + p]; f[dofs[3 * I + a]] += v; }
    return { ...e, sec, mat: { ...mat, E }, L, R, Kl, ql, fe, dofs };
  });

  // Shells: stiffness, mass, pressure and weight.
  const shellData = [];
  for (let t = 0; t < shellTri.length / 3; t++) {
    const s = shells[shellOf[t]], mat = s.material ?? {}, ids = [shellTri[3 * t], shellTri[3 * t + 1], shellTri[3 * t + 2]];
    const fr = facetFrame(ids.map(P));
    if (!(fr.area > 0)) { shellData.push(null); continue; }
    const th = typeof s.thickness === 'number' ? s.thickness : (s.thickness?.[t] ?? 1);
    const E = Number(mat.E) || 210000, nu = mat.nu ?? 0.3;
    const m = facetStiffness(fr.xy, fr.area, th, E, nu);
    assemble(K, ids, 3, toGlobal(m.K, fr.R));
    const rho = (Number(mat.density) || 7850) * 1e-12, mt = (rho * th * fr.area) / 3, mr = (rho * th ** 3 * fr.area) / 36;
    for (const n of ids) { for (let k = 0; k < 3; k++) { mass[6 * n + k] += mt; mass[6 * n + 3 + k] += mr + mt * fr.area * 1e-4; } }
    shellData.push({ fr, th, ids, m });
    if (gravity && gravity.some((v) => v)) { const w = (Number(mat.density) || 7850) * 1e-9 * th * fr.area / 3; for (const n of ids) for (let k = 0; k < 3; k++) f[6 * n + k] += w * gravity[k]; }
  }
  for (const l of loads) {
    if (l.pressure == null) continue;
    for (let t = 0; t < shellData.length; t++) {
      const d = shellData[t]; if (!d || (l.shells && !l.shells.includes(shellOf[t]))) continue;
      for (const n of d.ids) for (let k = 0; k < 3; k++) f[6 * n + k] -= (l.pressure * d.fr.area * d.fr.R[2][k]) / 3;
    }
  }

  // Node picks for fixtures and point / line loads.
  const pick = (spec) => {
    if (spec.all) return Array.from({ length: nn }, (_, n) => ({ n, s: 0 }));
    const out = new Map();
    for (const p of spec.points ?? []) {
      let best = -1, bd = Infinity;
      for (let n = 0; n < nn; n++) { const d = Math.hypot(X[3 * n] - p[0], X[3 * n + 1] - p[1], X[3 * n + 2] - p[2]); if (d < bd) { bd = d; best = n; } }
      if (best >= 0 && bd <= tol) out.set(best, { n: best, s: 0 });
    }
    let base = 0;
    for (const seg of spec.segments ?? []) {
      let total = 0;
      for (let n = 0; n < nn; n++) { const r = polylineDistance(P(n), seg); total = r.total; if (r.d <= tol && !out.has(n)) out.set(n, { n, s: base + r.s, seg: base, total }); }
      base += total + 1e9;
    }
    return [...out.values()];
  };
  // Point and line loads.
  const applied = [0, 0, 0];
  for (const l of loads) {
    if (!l.force && !l.moment) continue;
    if (l.pressure != null || l.q) continue;
    const picks = pick(l);
    if (!picks.length) continue;
    let w = picks.map(() => 1 / picks.length);
    if (l.segments?.length && picks.length > 1) {
      // Tributary length along each polyline.
      const sorted = picks.map((p, i) => ({ ...p, i })).sort((a, b) => a.s - b.s);
      const tw = new Float64Array(picks.length);
      sorted.forEach((x, k) => {
        const loS = k === 0 || sorted[k - 1].seg !== x.seg ? x.seg : (x.s + sorted[k - 1].s) / 2;
        const hiS = k === sorted.length - 1 || sorted[k + 1].seg !== x.seg ? x.seg + x.total : (x.s + sorted[k + 1].s) / 2;
        tw[x.i] = Math.max(0, hiS - loS);
      });
      const W = tw.reduce((a, b) => a + b, 0);
      if (W > 0) w = Array.from(tw, (v) => v / W);
    }
    picks.forEach((p, i) => { for (let k = 0; k < 3; k++) { f[6 * p.n + k] += (l.force?.[k] ?? 0) * w[i]; f[6 * p.n + 3 + k] += (l.moment?.[k] ?? 0) * w[i]; } });
  }
  for (let n = 0; n < nn; n++) for (let k = 0; k < 3; k++) applied[k] += f[6 * n + k];

  // Fixtures.
  const fixed = new Uint8Array(ndof), owner = new Int32Array(nn).fill(-1);
  let anyFixed = false;
  fixtures.forEach((fx, i) => {
    const ds = dofsOf(fx.dofs);
    for (const { n } of pick(fx)) { for (const k of ds) fixed[6 * n + k] = 1; owner[n] = i; anyFixed = true; }
  });
  if (!anyFixed) return fail('no-fixtures', { nn, nodes: X });
  // Dofs no element stiffens (e.g. a node only on a shell's free drilling): held, so the system stays regular.
  const dg = diagonal(K);
  let dmax = 0; for (let d = 0; d < ndof; d++) dmax = Math.max(dmax, Math.abs(dg[d]));
  for (let d = 0; d < ndof; d++) if (!(Math.abs(dg[d]) > 1e-12 * dmax)) fixed[d] = 1;
  const K0 = cloneMatrix(K);
  report(0.3, 'solve');

  const beamElements = Int32Array.from(pairs), shellTriangles = Int32Array.from(shellTri);
  const common = { nn, nodes: X, beamElements, shellTriangles, elements: beamEl.length + shellTri.length / 3 };

  // Static solve (static, and the prestate of buckling).
  const staticSolve = () => {
    const A = cloneMatrix(K0), b = Float64Array.from(f);
    applyDirichlet(A, fixed, null, b);
    const r = solveSystem(A, b, new Float64Array(ndof), { prefer: 'direct', tol: 1e-12, maxIter: 50000 });
    return r.x.every(Number.isFinite) ? r.x : null;
  };

  if (kind === 'modal') {
    const A = cloneMatrix(K0);
    applyDirichlet(A, fixed);
    const applyK = (x, out) => { multiply(A, x, out); for (let d = 0; d < ndof; d++) if (fixed[d]) out[d] = 0; return out; };
    const applyM = (x, out) => { for (let d = 0; d < ndof; d++) out[d] = fixed[d] ? 0 : mass[d] * x[d]; return out; };
    const T = inverseOf(A, fixed);
    const p = Math.max(1, Math.min(20, Math.round(modes)));
    const res = lobpcg(ndof, applyK, applyM, T, p, { mask: fixed, tol: 1e-7, maxIter: 300, onIter: (it) => report(0.3 + 0.6 * Math.min(1, it / 100), 'solve') });
    const frequencies = res.values.map((l) => Math.sqrt(Math.max(0, l)) / (2 * Math.PI));
    report(1, 'done');
    return { ok: res.converged, error: res.converged ? null : 'not-converged', kind, ...common, frequencies, modeShapes: res.vectors.map((v) => translations(v, nn)), displacement: new Float64Array(ndof), reactions: [], appliedForce: applied };
  }

  const u = staticSolve();
  if (!u) return fail('singular', common);
  const st = stresses(u);
  report(kind === 'buckling' ? 0.5 : 1, 'stress');
  const Ku = multiply(K0, u, new Float64Array(ndof));
  const reactions = fixtures.map(() => ({ force: [0, 0, 0], moment: [0, 0, 0] }));
  for (let n = 0; n < nn; n++) if (owner[n] >= 0) for (let k = 0; k < 6; k++) if (fixed[6 * n + k]) { const r = Ku[6 * n + k] - f[6 * n + k]; if (k < 3) reactions[owner[n]].force[k] += r; else reactions[owner[n]].moment[k - 3] += r; }
  let maxD = 0, maxDAt = [0, 0, 0];
  for (let n = 0; n < nn; n++) { const d = Math.hypot(u[6 * n], u[6 * n + 1], u[6 * n + 2]); if (d > maxD) { maxD = d; maxDAt = P(n); } }
  const out = { ok: true, error: null, kind, ...common, displacement: u, maxDisplacement: maxD, maxDisplacementAt: maxDAt, ...st, reactions, appliedForce: applied, frequencies: [], modeShapes: [], loadFactors: [], bucklingShapes: [] };
  if (kind !== 'buckling') return out;

  // Buckling: the geometric stiffness of the beams' axial forces.
  const KG = csrFromGraph(g, 6);
  for (const d of beamData) {
    const N = 0.5 * (st.beamForces[d.index].N[0] + st.beamForces[d.index].N[1]);
    if (!N) continue;
    assemble(KG, [d.i, d.j], 2, beamToGlobal(beamGeometricStiffness(N, d.L, d.sec.A, d.sec.Iy + d.sec.Iz), d.R));
  }
  // … and of the shells' membrane forces.
  const u6 = new Float64Array(18);
  for (const d of shellData) {
    if (!d) continue;
    for (let a = 0; a < 3; a++) for (let k = 0; k < 6; k++) u6[6 * a + k] = u[6 * d.ids[a] + k];
    const N = facetMembraneForces(d.fr, d.m, u6);
    if (!N.some((x) => Math.abs(x) > 0)) continue;
    assemble(KG, d.ids, 3, shellGeometricStiffness(d.fr.xy, d.fr.area, N));
  }
  const A = cloneMatrix(K0);
  applyDirichlet(A, fixed); applyDirichlet(KG, fixed);
  for (let r = 0; r < ndof; r++) if (fixed[r]) for (let p = KG.ptr[r]; p < KG.ptr[r + 1]; p++) KG.val[p] = 0;
  const applyK = (x, o) => { multiply(A, x, o); for (let dd = 0; dd < ndof; dd++) if (fixed[dd]) o[dd] = 0; return o; };
  const applyG = (x, o) => { multiply(KG, x, o); for (let dd = 0; dd < ndof; dd++) if (fixed[dd]) o[dd] = 0; return o; };
  const T = inverseOf(A, fixed);
  const p = Math.max(1, Math.min(12, Math.round(modes)));
  // K_G φ = ν K φ: the most negative ν give the smallest positive factors λ = −1/ν.
  let res = lobpcg(ndof, applyG, applyK, T, p, { mask: fixed, tol: 1e-8, maxIter: 300, onIter: (it) => report(0.5 + 0.45 * Math.min(1, it / 100), 'solve') });
  let factors = res.values.map((nu) => -1 / nu), vectors = res.vectors;
  if (!factors.some((x) => x > 0 && Number.isFinite(x))) {
    const neg = (x, o) => { applyG(x, o); for (let dd = 0; dd < ndof; dd++) o[dd] = -o[dd]; return o; };
    res = lobpcg(ndof, neg, applyK, T, p, { mask: fixed, tol: 1e-8, maxIter: 300 });
    factors = res.values.map((nu) => 1 / nu); vectors = res.vectors;
  }
  const order = factors.map((x, i) => i).filter((i) => Number.isFinite(factors[i])).sort((a, b) => {
    const fa = factors[a], fb = factors[b];
    if ((fa > 0) !== (fb > 0)) return fa > 0 ? -1 : 1;
    return Math.abs(fa) - Math.abs(fb);
  });
  report(1, 'done');
  return { ...out, ok: res.converged, error: res.converged ? null : 'not-converged', loadFactors: order.map((i) => factors[i]), bucklingShapes: order.map((i) => translations(vectors[i], nn)) };

  /** Beam end forces and fibre stresses, shell stresses, nodal averages. */
  function stresses(uu) {
    const beamNode = new Float64Array(nn);
    let maxS = 0, maxSAt = [0, 0, 0], minFos = Infinity;
    const beamForces = beamData.map((d, index) => {
      d.index = index;
      const ug = d.dofs.map((k) => uu[k]), ul = new Float64Array(12);
      for (let I = 0; I < 4; I++) for (let p = 0; p < 3; p++) ul[3 * I + p] = d.R[p][0] * ug[3 * I] + d.R[p][1] * ug[3 * I + 1] + d.R[p][2] * ug[3 * I + 2];
      const fl = new Float64Array(12);
      for (let p = 0; p < 12; p++) { let v = -d.fe[p]; for (let q = 0; q < 12; q++) v += d.Kl[p][q] * ul[q]; fl[p] = v; }
      const at = (s) => ({ N: -fl[0] - d.ql[0] * s, Vy: fl[1] + d.ql[1] * s, Vz: fl[2] + d.ql[2] * s, T: -fl[3], Mz: -fl[5] + fl[1] * s + (d.ql[1] * s * s) / 2, My: -fl[4] - fl[2] * s - (d.ql[2] * s * s) / 2 });
      const e0 = at(0), e1 = at(d.L);
      const fibre = (r) => { let m = 0; for (const [y, z] of d.sec.pts) m = Math.max(m, Math.abs(r.N / d.sec.A - (r.Mz * y) / d.sec.Iz + (r.My * z) / d.sec.Iy)); return m; };
      const s0 = fibre(e0), s1 = fibre(e1);
      [[d.i, s0], [d.j, s1]].forEach(([n, s]) => { beamNode[n] = Math.max(beamNode[n], s); });
      const y = Number(d.mat.yield) || 0;
      if (y > 0) minFos = Math.min(minFos, y / Math.max(1e-12, s0, s1));
      return { element: index, beam: d.beam, N: [e0.N, e1.N], Vy: [e0.Vy, e1.Vy], Vz: [e0.Vz, e1.Vz], T: [e0.T, e1.T], My: [e0.My, e1.My], Mz: [e0.Mz, e1.Mz], stress: [s0, s1] };
    });
    // Shells: per shell part through shell.js (its own node numbering).
    const shellNode = new Float64Array(nn);
    shells.forEach((s, si) => {
      const map = shellMap[si], ul = new Float64Array(6 * map.length);
      for (let i = 0; i < map.length; i++) for (let k = 0; k < 6; k++) ul[6 * i + k] = uu[6 * map[i] + k];
      const mat = s.material ?? {};
      const r = shellStresses({ nodes: s.nodes, triangles: s.triangles, thickness: s.thickness, material: { E: Number(mat.E) || 210000, nu: mat.nu ?? 0.3 } }, ul);
      for (let i = 0; i < map.length; i++) shellNode[map[i]] = Math.max(shellNode[map[i]], r.nodeStress[i]);
      const y = Number(mat.yield) || 0;
      if (y > 0 && r.maxStress > 0) minFos = Math.min(minFos, y / r.maxStress);
    });
    const nodeStress = new Float64Array(nn);
    for (let n = 0; n < nn; n++) {
      nodeStress[n] = Math.max(beamNode[n], shellNode[n]);
      if (nodeStress[n] > maxS) { maxS = nodeStress[n]; maxSAt = P(n); }
    }
    return { nodeStress, maxStress: maxS, maxStressAt: maxSAt, minFactorOfSafety: minFos, beamForces };
  }
}

/** The translations of a 6-dof vector, normalised to max |u| = 1 (largest component positive). */
function translations(v, nn) {
  const out = new Float64Array(3 * nn);
  let big = 0, comp = 0;
  for (let n = 0; n < nn; n++) { for (let k = 0; k < 3; k++) { out[3 * n + k] = v[6 * n + k]; if (Math.abs(v[6 * n + k]) > Math.abs(comp)) comp = v[6 * n + k]; } big = Math.max(big, Math.hypot(v[6 * n], v[6 * n + 1], v[6 * n + 2])); }
  const s = big > 0 ? Math.sign(comp || 1) / big : 0;
  for (let i = 0; i < out.length; i++) out[i] *= s;
  return out;
}
