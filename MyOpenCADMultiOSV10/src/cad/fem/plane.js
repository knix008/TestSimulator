// Two-dimensional studies on a triangle mesh of a planar face (mesh2d.js): plane stress, plane strain and
// axisymmetric elasticity, and 2D magnetostatics (the out-of-plane vector potential A_z). No kernel, no DOM.
//
// Elements: isoparametric triangles, linear (3 nodes) or quadratic (6 nodes: corners, then mid-sides (0,1) (1,2)
// (2,0)); area coordinates L1 L2 L3. Integration: 6-point (degree 4) rule on quadratic triangles, 3 points on linear
// ones (axisymmetric terms in 1/r need more than the exact polynomial degree). Edge loads: 3-point Gauss along the
// edge with the edge's own linear / quadratic functions.
//
// Elasticity — strains (Voigt):
//   plane      [εxx, εyy, γxy], weight t·dA (t the thickness)
//   axisym     [εrr, εzz, εθθ = u_r / r, γrz] with x = r ≥ 0 and y = z (the axis), weight 2π r dA — forces are
//              totals over the full revolution
// Materials: isotropic (E, ν); plane strain and axisymmetric from the 3D law. Thermal strain α ΔT (uniform ΔT):
// plane stress [α, α, 0]·ΔT, plane strain (1 + ν)[α, α, 0]·ΔT (the restrained out-of-plane expansion), axisymmetric
// [α, α, α, 0]·ΔT. Body forces: gravity ρg, a spin ω about the y axis (axisymmetric) or the z axis through the origin
// (plane): ρ ω² r. Stresses at every node of every element, averaged by element area; the reported out-of-plane
// component is σzz (plane strain: ν(σxx + σyy) − E α ΔT; plane stress: 0) or the hoop stress σθθ (axisymmetric).
//
// Magnetostatics: −∇·(ν ∇A) = J with ν = 1 / (μ0 μr), A_z = given value on chosen edges (or 0 on every boundary
// edge when none is given); B = (∂A/∂y, −∂A/∂x). In 2D the Laplacian's stiffness does not depend on the length unit,
// so with J in A/mm² and areas in mm² the load ∫ J N dA is in A — A_z comes out in Wb/m, B in T (gradients ×1e3).
//
// Units: mm, N, MPa, kg/m³ (ρ → N/mm³ with g in m/s²: ρ·g·1e-9), 1e-6/K, rad/s, A/mm², T.

import { nodeGraph, csrFromGraph, assemble, applyDirichlet, multiply, cloneMatrix, solveSystem } from './sparse.js';
import { edgesWithTags } from './mesh2d.js';

export const MU0 = 4 * Math.PI * 1e-7;

// ───────────────────────── shape functions and rules

const A1 = 0.445948490915965, B1 = 0.091576213509771, W1 = 0.223381589678011 / 2, W2 = 0.109951743655322 / 2;
/** 6-point rule (degree 4): area coordinates, weights summing to 1/2 (the reference triangle's area). */
export const TRI_RULE6 = {
  points: [[1 - 2 * A1, A1, A1], [A1, 1 - 2 * A1, A1], [A1, A1, 1 - 2 * A1], [1 - 2 * B1, B1, B1], [B1, 1 - 2 * B1, B1], [B1, B1, 1 - 2 * B1]],
  weights: [W1, W1, W1, W2, W2, W2],
};
export const TRI_RULE3 = { points: [[2 / 3, 1 / 6, 1 / 6], [1 / 6, 2 / 3, 1 / 6], [1 / 6, 1 / 6, 2 / 3]], weights: [1 / 6, 1 / 6, 1 / 6] };
const LINE3 = { s: [0.5 - Math.sqrt(0.15), 0.5, 0.5 + Math.sqrt(0.15)], w: [5 / 18, 8 / 18, 5 / 18] };

/** Area coordinates of the element's nodes (for nodal stresses). */
const NODE_L = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]];

/** Shape values N and derivatives dN/dξ, dN/dη (ξ = L2, η = L3) at area coordinates L. */
export function triShape(npe, L, N, dN) {
  const [l1, l2, l3] = L;
  if (npe === 3) {
    N[0] = l1; N[1] = l2; N[2] = l3;
    dN[0] = -1; dN[1] = -1; dN[2] = 1; dN[3] = 0; dN[4] = 0; dN[5] = 1;
    return;
  }
  N[0] = l1 * (2 * l1 - 1); N[1] = l2 * (2 * l2 - 1); N[2] = l3 * (2 * l3 - 1);
  N[3] = 4 * l1 * l2; N[4] = 4 * l2 * l3; N[5] = 4 * l3 * l1;
  // d/dξ (l2 up, l1 down), d/dη (l3 up, l1 down)
  const d1 = -(4 * l1 - 1);
  dN[0] = d1; dN[1] = d1;
  dN[2] = 4 * l2 - 1; dN[3] = 0;
  dN[4] = 0; dN[5] = 4 * l3 - 1;
  dN[6] = 4 * (l1 - l2); dN[7] = -4 * l2;
  dN[8] = 4 * l3; dN[9] = 4 * l2;
  dN[10] = -4 * l3; dN[11] = 4 * (l1 - l3);
}

/** Physical gradients G (2 per node) at a point; returns det J (2 × area for a straight linear triangle). */
export function triGradients(npe, X, dN, G) {
  let j00 = 0, j01 = 0, j10 = 0, j11 = 0;
  for (let a = 0; a < npe; a++) { const x = X[2 * a], y = X[2 * a + 1]; j00 += x * dN[2 * a]; j01 += x * dN[2 * a + 1]; j10 += y * dN[2 * a]; j11 += y * dN[2 * a + 1]; }
  const det = j00 * j11 - j01 * j10, id = 1 / det;
  for (let a = 0; a < npe; a++) {
    const dx = dN[2 * a], de = dN[2 * a + 1];
    G[2 * a] = (dx * j11 - de * j10) * id;
    G[2 * a + 1] = (-dx * j01 + de * j00) * id;
  }
  return det;
}

const elemX = (mesh, e, X) => { const npe = mesh.npe; for (let a = 0; a < npe; a++) { const n = mesh.elements[npe * e + a]; X[2 * a] = mesh.nodes[2 * n]; X[2 * a + 1] = mesh.nodes[2 * n + 1]; } return X; };
export const ruleFor = (npe) => (npe === 6 ? TRI_RULE6 : TRI_RULE3);

/**
 * Integrates along boundary edges: visit(nodeIds, N, length weight ds, x, y, normal [nx, ny] outward) at Gauss points.
 */
export function integrateEdges(mesh, edges, visit) {
  const k = mesh.boundary.npe, ids = new Int32Array(k), N = new Float64Array(k);
  for (const e of edges) {
    for (let a = 0; a < k; a++) ids[a] = mesh.boundary.edges[k * e + a];
    const P = Array.from(ids, (n) => [mesh.nodes[2 * n], mesh.nodes[2 * n + 1]]);
    for (let g = 0; g < 3; g++) {
      const s = LINE3.s[g];
      let dx, dy;
      if (k === 2) { N[0] = 1 - s; N[1] = s; dx = P[1][0] - P[0][0]; dy = P[1][1] - P[0][1]; }
      else {
        N[0] = (1 - s) * (1 - 2 * s); N[1] = s * (2 * s - 1); N[2] = 4 * s * (1 - s);
        const d0 = 4 * s - 3, d1 = 4 * s - 1, d2 = 4 - 8 * s;
        dx = d0 * P[0][0] + d1 * P[1][0] + d2 * P[2][0]; dy = d0 * P[0][1] + d1 * P[1][1] + d2 * P[2][1];
      }
      let x = 0, y = 0; for (let a = 0; a < k; a++) { x += N[a] * P[a][0]; y += N[a] * P[a][1]; }
      const len = Math.hypot(dx, dy) || 1e-300;
      visit(ids, N, LINE3.w[g] * len, x, y, [dy / len, -dx / len]);
    }
  }
}

// ───────────────────────── elasticity

function elasticMatrix(mode, E, nu) {
  if (mode === 'stress') { const c = E / (1 - nu * nu); return [[c, c * nu, 0], [c * nu, c, 0], [0, 0, (c * (1 - nu)) / 2]]; }
  const c = E / ((1 + nu) * (1 - 2 * nu));
  if (mode === 'strain') return [[c * (1 - nu), c * nu, 0], [c * nu, c * (1 - nu), 0], [0, 0, (c * (1 - 2 * nu)) / 2]];
  return [[c * (1 - nu), c * nu, c * nu, 0], [c * nu, c * (1 - nu), c * nu, 0], [c * nu, c * nu, c * (1 - nu), 0], [0, 0, 0, (c * (1 - 2 * nu)) / 2]];
}

/** Strain-displacement rows B (ns × 2npe) at a point. */
function strainB(mode, npe, N, G, r, B) {
  const m = 2 * npe;
  B.fill(0);
  if (mode === 'axisymmetric') {
    for (let a = 0; a < npe; a++) {
      B[0 * m + 2 * a] = G[2 * a];
      B[1 * m + 2 * a + 1] = G[2 * a + 1];
      B[2 * m + 2 * a] = r > 1e-12 ? N[a] / r : G[2 * a];
      B[3 * m + 2 * a] = G[2 * a + 1]; B[3 * m + 2 * a + 1] = G[2 * a];
    }
  } else {
    for (let a = 0; a < npe; a++) {
      B[2 * a] = G[2 * a];
      B[m + 2 * a + 1] = G[2 * a + 1];
      B[2 * m + 2 * a] = G[2 * a + 1]; B[2 * m + 2 * a + 1] = G[2 * a];
    }
  }
}

const failPlane = (error, extra = {}) => ({ ok: false, error, displacement: new Float64Array(0), stress: new Float64Array(0), vonMises: new Float64Array(0), maxDisplacement: 0, maxDisplacementAt: [0, 0], maxStress: 0, maxStressAt: [0, 0], reactions: [], appliedForce: [0, 0], ...extra });

/**
 * Plane stress / plane strain / axisymmetric elasticity. input: { mesh, mode, thickness, material { E, nu, density,
 * alpha }, fixtures [{ tags, ux, uy }], loads [{ tags, force | pressure | traction }], gravity [gx, gy], deltaT, omega }.
 */
export function planeStudy(input) {
  const { mesh, mode = 'stress', fixtures = [], loads = [], gravity = null, deltaT = null, omega = 0, tol = 1e-10 } = input;
  if (!mesh?.ok) return failPlane(mesh?.error ?? 'no-mesh');
  const axi = mode === 'axisymmetric', t = axi ? 1 : Number(input.thickness) > 0 ? Number(input.thickness) : 1;
  const mat = input.material ?? {}, E = Number(mat.E) > 0 ? Number(mat.E) : 210000, nu = Math.min(0.499, Math.max(0, Number(mat.nu ?? 0.3)));
  const alpha = (Number(mat.alpha) || 0) * 1e-6, rho = Number(mat.density) || 0;
  const D = elasticMatrix(mode, E, nu), ns = D.length;
  const { nn, ne, npe } = mesh, m = 2 * npe;
  const weightAt = (x) => (axi ? 2 * Math.PI * Math.max(0, x) : t);
  // Fixtures.
  const fixed = new Uint8Array(2 * nn), value = new Float64Array(2 * nn), owner = new Int32Array(nn).fill(-1);
  let nFixed = 0;
  fixtures.forEach((fx, i) => {
    const comps = [fx.ux, fx.uy];
    for (const e of edgesWithTags(mesh, fx.tags)) for (let a = 0; a < mesh.boundary.npe; a++) {
      const n = mesh.boundary.edges[mesh.boundary.npe * e + a];
      for (let c = 0; c < 2; c++) if (comps[c] != null && Number.isFinite(Number(comps[c]))) { if (!fixed[2 * n + c]) nFixed++; fixed[2 * n + c] = 1; value[2 * n + c] = Number(comps[c]); owner[n] = i; }
    }
  });
  if (!nFixed) return failPlane('no-fixtures', { mesh });
  // Loads.
  const f = new Float64Array(2 * nn);
  for (const ld of loads) {
    const edges = edgesWithTags(mesh, ld.tags);
    if (!edges.length) continue;
    if (ld.force) {
      let W = 0; integrateEdges(mesh, edges, (ids, N, ds, x) => { W += ds * weightAt(x); });
      if (!(W > 0)) continue;
      const tr = [ld.force[0] / W, ld.force[1] / W];
      integrateEdges(mesh, edges, (ids, N, ds, x) => { const w = ds * weightAt(x); for (let a = 0; a < ids.length; a++) { f[2 * ids[a]] += tr[0] * N[a] * w; f[2 * ids[a] + 1] += tr[1] * N[a] * w; } });
    } else if (ld.pressure != null) {
      const p = Number(ld.pressure) || 0;
      integrateEdges(mesh, edges, (ids, N, ds, x, y, n) => { const w = ds * weightAt(x); for (let a = 0; a < ids.length; a++) { f[2 * ids[a]] -= p * n[0] * N[a] * w; f[2 * ids[a] + 1] -= p * n[1] * N[a] * w; } });
    } else if (ld.traction) {
      const tr = ld.traction;
      integrateEdges(mesh, edges, (ids, N, ds, x) => { const w = ds * weightAt(x); for (let a = 0; a < ids.length; a++) { f[2 * ids[a]] += tr[0] * N[a] * w; f[2 * ids[a] + 1] += tr[1] * N[a] * w; } });
    }
  }
  // Stiffness and body / thermal loads.
  const g = nodeGraph(nn, mesh.elements, npe), K = csrFromGraph(g, 2);
  const rule = ruleFor(npe), X = new Float64Array(2 * npe), N = new Float64Array(npe), dN = new Float64Array(2 * npe), G = new Float64Array(2 * npe);
  const B = new Float64Array(ns * m), DB = new Float64Array(ns * m), Ke = new Float64Array(m * m), ids = new Int32Array(npe);
  const eps0 = new Float64Array(ns);
  if (deltaT) {
    const a = alpha * deltaT;
    if (mode === 'stress') { eps0[0] = a; eps0[1] = a; }
    else if (mode === 'strain') { eps0[0] = (1 + nu) * a; eps0[1] = (1 + nu) * a; }
    else { eps0[0] = a; eps0[1] = a; eps0[2] = a; }
  }
  const sig0 = D.map((row) => row.reduce((s, v, j) => s + v * eps0[j], 0));
  const grav = gravity ? [Number(gravity[0]) || 0, Number(gravity[1]) || 0] : [0, 0];
  const w2 = (Number(omega) || 0) ** 2;
  for (let e = 0; e < ne; e++) {
    elemX(mesh, e, X);
    for (let a = 0; a < npe; a++) ids[a] = mesh.elements[npe * e + a];
    Ke.fill(0);
    for (let q = 0; q < rule.weights.length; q++) {
      triShape(npe, rule.points[q], N, dN);
      const det = triGradients(npe, X, dN, G);
      let x = 0, y = 0; for (let a = 0; a < npe; a++) { x += N[a] * X[2 * a]; y += N[a] * X[2 * a + 1]; }
      const w = rule.weights[q] * det * weightAt(x);
      strainB(mode, npe, N, G, x, B);
      for (let i = 0; i < ns; i++) for (let c = 0; c < m; c++) { let s = 0; for (let j = 0; j < ns; j++) s += D[i][j] * B[j * m + c]; DB[i * m + c] = s; }
      for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) { let s = 0; for (let i = 0; i < ns; i++) s += B[i * m + r] * DB[i * m + c]; Ke[r * m + c] += w * s; }
      if (deltaT) for (let r = 0; r < m; r++) { let s = 0; for (let i = 0; i < ns; i++) s += B[i * m + r] * sig0[i]; f[2 * ids[r >> 1] + (r & 1)] += w * s; }
      // Body forces N/mm³.
      const bx = rho * 1e-9 * grav[0] + rho * 1e-12 * w2 * x, by = rho * 1e-9 * grav[1] + (axi ? 0 : rho * 1e-12 * w2 * y);
      if (bx || by) for (let a = 0; a < npe; a++) { f[2 * ids[a]] += bx * N[a] * w; f[2 * ids[a] + 1] += by * N[a] * w; }
    }
    assemble(K, ids, npe, Ke);
  }
  let fn = 0; for (let d = 0; d < f.length; d++) fn += f[d] * f[d];
  let anyValue = false; for (let d = 0; d < f.length; d++) if (fixed[d] && value[d]) { anyValue = true; break; }
  if (!(fn > 0) && !anyValue) return failPlane('no-loads', { mesh });
  const applied = [0, 0]; for (let n = 0; n < nn; n++) { applied[0] += f[2 * n]; applied[1] += f[2 * n + 1]; }
  const Kref = cloneMatrix(K), b = Float64Array.from(f);
  applyDirichlet(K, fixed, value, b);
  const u = new Float64Array(2 * nn); for (let d = 0; d < u.length; d++) if (fixed[d]) u[d] = value[d];
  const r = solveSystem(K, b, u, { prefer: 'auto', tol });
  // Reactions.
  const Ku = multiply(Kref, u, new Float64Array(2 * nn));
  const reactions = fixtures.map(() => ({ force: [0, 0] }));
  for (let n = 0; n < nn; n++) { const o = owner[n]; if (o < 0) continue; for (let c = 0; c < 2; c++) if (fixed[2 * n + c]) reactions[o].force[c] += Ku[2 * n + c] - f[2 * n + c]; }
  // Nodal stresses (area-weighted average of each element's value at its nodes).
  const S = new Float64Array(4 * nn), wsum = new Float64Array(nn), eps = new Float64Array(ns), ue = new Float64Array(m);
  for (let e = 0; e < ne; e++) {
    elemX(mesh, e, X);
    for (let a = 0; a < npe; a++) { ids[a] = mesh.elements[npe * e + a]; ue[2 * a] = u[2 * ids[a]]; ue[2 * a + 1] = u[2 * ids[a] + 1]; }
    triShape(npe, [1 / 3, 1 / 3, 1 / 3], N, dN);
    const area = Math.abs(triGradients(npe, X, dN, G)) / 2;
    for (let a = 0; a < npe; a++) {
      triShape(npe, NODE_L[a], N, dN);
      triGradients(npe, X, dN, G);
      const x = X[2 * a];
      strainB(mode, npe, N, G, x, B);
      for (let i = 0; i < ns; i++) { let s = 0; for (let c = 0; c < m; c++) s += B[i * m + c] * ue[c]; eps[i] = s - eps0[i]; }
      const sg = D.map((row) => row.reduce((s, v, j) => s + v * eps[j], 0));
      let sxx, syy, szz, sxy;
      if (axi) { sxx = sg[0]; syy = sg[1]; szz = sg[2]; sxy = sg[3]; }
      else { sxx = sg[0]; syy = sg[1]; sxy = sg[2]; szz = mode === 'strain' ? nu * (sxx + syy) - E * alpha * (deltaT || 0) : 0; }
      const n = ids[a];
      S[4 * n] += area * sxx; S[4 * n + 1] += area * syy; S[4 * n + 2] += area * szz; S[4 * n + 3] += area * sxy; wsum[n] += area;
    }
  }
  const vm = new Float64Array(nn);
  let dmax = 0, dAt = 0, smax = 0, sAt = 0;
  for (let n = 0; n < nn; n++) {
    if (wsum[n] > 0) for (let c = 0; c < 4; c++) S[4 * n + c] /= wsum[n];
    const a = S[4 * n], bb = S[4 * n + 1], c = S[4 * n + 2], d = S[4 * n + 3];
    vm[n] = Math.sqrt(0.5 * ((a - bb) ** 2 + (bb - c) ** 2 + (c - a) ** 2) + 3 * d * d);
    const um = Math.hypot(u[2 * n], u[2 * n + 1]);
    if (um > dmax) { dmax = um; dAt = n; }
    if (vm[n] > smax) { smax = vm[n]; sAt = n; }
  }
  const at = (n) => [mesh.nodes[2 * n], mesh.nodes[2 * n + 1]];
  return {
    ok: r.converged, error: r.converged ? null : 'not-converged', mode, mesh, displacement: u, stress: S, vonMises: vm,
    maxDisplacement: dmax, maxDisplacementAt: at(dAt), maxStress: smax, maxStressAt: at(sAt), reactions, appliedForce: applied,
    nodes: nn, elements: ne, method: r.method,
  };
}

// ───────────────────────── magnetostatics

/**
 * 2D magnetostatics. input: { mesh, mur (default 1), currentDensity (A/mm², out of plane), fixtures [{ tags, value }]
 * (A_z in Wb/m; none: A_z = 0 on the whole boundary), regions [{ mur, currentDensity, coercivity (kA/m),
 * direction [x, y] }] (by mesh.region: the elements of a region take its permeability, current density and
 * magnetisation instead) }.
 *
 * A permanent magnet: B = μ0·μr·(H + M) with M = Hc·m, so −∇·(ν∇A) = J + curl M; its load on node a is
 * ∫ Hc (mx ∂Na/∂y − my ∂Na/∂x) dA. With Hc in kA/m and lengths in mm the factors 1e3 · 1e−3 cancel.
 */
export function magnetostatic2d(input) {
  const { mesh, fixtures = [], tol = 1e-12 } = input;
  const failM = (error) => ({ ok: false, error, mesh, potential: new Float64Array(0), B: new Float64Array(0), Bmag: new Float64Array(0), maxB: 0, maxBAt: [0, 0], energy: 0 });
  if (!mesh?.ok) return failM(mesh?.error ?? 'no-mesh');
  const mur = Number(input.mur) > 0 ? Number(input.mur) : 1, J0 = Number(input.currentDensity) || 0, nu0 = 1 / (MU0 * mur);
  const regs = (input.regions ?? []).map((r) => {
    const m = Number(r?.mur) > 0 ? Number(r.mur) : mur, d = r?.direction ?? [1, 0], dl = Math.hypot(Number(d[0]) || 0, Number(d[1]) || 0);
    const hc = Number(r?.coercivity) || 0;
    return { nu: 1 / (MU0 * m), J: Number(r?.currentDensity) || 0, mx: dl > 0 ? (hc * d[0]) / dl : 0, my: dl > 0 ? (hc * d[1]) / dl : 0 };
  });
  const nuE = new Float64Array(mesh.ne);
  const { nn, ne, npe } = mesh;
  const g = nodeGraph(nn, mesh.elements, npe), K = csrFromGraph(g, 1), f = new Float64Array(nn);
  const rule = ruleFor(npe), X = new Float64Array(2 * npe), N = new Float64Array(npe), dN = new Float64Array(2 * npe), G = new Float64Array(2 * npe), Ke = new Float64Array(npe * npe), ids = new Int32Array(npe);
  for (let e = 0; e < ne; e++) {
    elemX(mesh, e, X);
    for (let a = 0; a < npe; a++) ids[a] = mesh.elements[npe * e + a];
    const rg = regs[mesh.region?.[e] ?? -1];
    const nuR = rg ? rg.nu : nu0, J = rg ? rg.J : J0, mx = rg ? rg.mx : 0, my = rg ? rg.my : 0;
    nuE[e] = nuR;
    Ke.fill(0);
    for (let q = 0; q < rule.weights.length; q++) {
      triShape(npe, rule.points[q], N, dN);
      const w = rule.weights[q] * triGradients(npe, X, dN, G);
      for (let a = 0; a < npe; a++) {
        f[ids[a]] += (J * N[a] + mx * G[2 * a + 1] - my * G[2 * a]) * w;
        for (let b = 0; b < npe; b++) Ke[a * npe + b] += nuR * w * (G[2 * a] * G[2 * b] + G[2 * a + 1] * G[2 * b + 1]);
      }
    }
    assemble(K, ids, npe, Ke);
  }
  const fixed = new Uint8Array(nn), value = new Float64Array(nn);
  const list = fixtures.length ? fixtures : [{ all: true, value: 0 }];
  for (const fx of list) {
    const edges = fx.all ? Array.from({ length: mesh.boundary.nb }, (_, i) => i) : edgesWithTags(mesh, fx.tags);
    for (const e of edges) for (let a = 0; a < mesh.boundary.npe; a++) { const n = mesh.boundary.edges[mesh.boundary.npe * e + a]; fixed[n] = 1; value[n] = Number(fx.value) || 0; }
  }
  if (!fixed.some(Boolean)) return failM('no-fixtures');
  const b = Float64Array.from(f);
  applyDirichlet(K, fixed, value, b);
  const A = new Float64Array(nn); for (let n = 0; n < nn; n++) if (fixed[n]) A[n] = value[n];
  const r = solveSystem(K, b, A, { prefer: 'auto', tol });
  // B = curl A at each element's nodes, averaged by area; energy ½∫B²/μ.
  const Bf = new Float64Array(2 * nn), wsum = new Float64Array(nn);
  let energy = 0;
  for (let e = 0; e < ne; e++) {
    elemX(mesh, e, X);
    for (let a = 0; a < npe; a++) ids[a] = mesh.elements[npe * e + a];
    for (let q = 0; q < rule.weights.length; q++) {
      triShape(npe, rule.points[q], N, dN);
      const w = rule.weights[q] * triGradients(npe, X, dN, G);
      let bx = 0, by = 0; for (let a = 0; a < npe; a++) { bx += G[2 * a + 1] * A[ids[a]]; by -= G[2 * a] * A[ids[a]]; }
      bx *= 1e3; by *= 1e3;
      energy += (0.5 * (bx * bx + by * by) * nuE[e] * w) * 1e-6;
    }
    triShape(npe, [1 / 3, 1 / 3, 1 / 3], N, dN);
    const area = Math.abs(triGradients(npe, X, dN, G)) / 2;
    for (let a = 0; a < npe; a++) {
      triShape(npe, NODE_L[a], N, dN);
      triGradients(npe, X, dN, G);
      let bx = 0, by = 0; for (let c = 0; c < npe; c++) { bx += G[2 * c + 1] * A[ids[c]]; by -= G[2 * c] * A[ids[c]]; }
      const n = ids[a];
      Bf[2 * n] += area * bx * 1e3; Bf[2 * n + 1] += area * by * 1e3; wsum[n] += area;
    }
  }
  const Bmag = new Float64Array(nn);
  let maxB = 0, at = 0;
  for (let n = 0; n < nn; n++) {
    if (wsum[n] > 0) { Bf[2 * n] /= wsum[n]; Bf[2 * n + 1] /= wsum[n]; }
    Bmag[n] = Math.hypot(Bf[2 * n], Bf[2 * n + 1]);
    if (Bmag[n] > maxB) { maxB = Bmag[n]; at = n; }
  }
  return { ok: r.converged, error: r.converged ? null : 'not-converged', mesh, potential: A, B: Bf, Bmag, maxB, maxBAt: [mesh.nodes[2 * at], mesh.nodes[2 * at + 1]], energy };
}
