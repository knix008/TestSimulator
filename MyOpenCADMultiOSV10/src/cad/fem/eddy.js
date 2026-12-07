// 3D time-harmonic eddy currents (no kernel, no DOM), the A formulation with lowest-order edge (Whitney) elements on
// the corner tetrahedra of the model:
//
//   ∇×(ν ∇×A) + jωσ A = Js,   B = ∇×A,   E = −jωA,   J = σE + Js
//
// A is the complex amplitude (peak values; time factor e^{jωt}). Unknowns are the line integrals of A along the mesh
// edges (oriented from the lower to the higher node id), with basis W_ij = λ_i∇λ_j − λ_j∇λ_i and curl 2∇λ_i×∇λ_j.
// Non-conducting elements get a tiny conductivity (1e-9 of the largest one, or a small mass term if none conducts):
// this fixes the gauge of A in the air without changing B.
// Boundary: on the boundary edges n×A is given. That is n×A0 for an applied uniform field B0 (A0 = ½ B0×r), or any
// given A(p) (option boundaryA), or 0 (the flux stays parallel to the boundary).
// Sources: a uniform applied field, and coil regions carrying a current density (uniform along a direction, or
// around an axis for ring coils; it must close on itself inside the mesh).
// The complex symmetric system is factored once with an envelope LDLᵀ in complex arithmetic (reverse Cuthill–McKee
// on the edge graph); without pivoting, which suits matrices whose real part is the semi-definite curl–curl plus a
// positive mass.
//
// Units in: mm, Hz, S/m, T, A/mm². Internally SI (m). Out: B (T, amplitude), eddy current density (A/mm², amplitude),
// loss (W, time average ½∫σ|E|²), the B field per node.

import { rcmOrder } from './sparse.js';

const MU0 = 4e-7 * Math.PI;

/** Region test of an element centre: { shape: 'box' | 'sphere' | 'cylinder', min, max, center, radius, axis, rIn, rOut, length }. */
export function regionHas(g, c) {
  const shape = g.shape ?? 'box';
  if (shape === 'body') return true;
  if (shape === 'sphere') return Math.hypot(c[0] - g.center[0], c[1] - g.center[1], c[2] - g.center[2]) <= g.radius;
  if (shape === 'cylinder') {
    const ax = unit(g.axis ?? [0, 0, 1]), d = [c[0] - g.center[0], c[1] - g.center[1], c[2] - g.center[2]];
    const h = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2];
    const r = Math.hypot(d[0] - h * ax[0], d[1] - h * ax[1], d[2] - h * ax[2]);
    return Math.abs(h) <= (g.length ?? 1) / 2 && r <= (g.rOut ?? g.radius ?? 1) && r >= (g.rIn ?? 0);
  }
  return c.every((x, k) => x >= Math.min(g.min[k], g.max[k]) && x <= Math.max(g.min[k], g.max[k]));
}
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/**
 * input: { model, frequency (Hz), materials: per body { mur, sigma }, regions: [{ ...shape, sigma?, mur?, J?: [x, y, z]
 * A/mm² | current?: A/mm² around axis (ring coil) }], appliedField: [Bx, By, Bz] T | null, boundaryA: (p in m) →
 * [[re, im] × 3] | null, maxEnvelope }.
 * Returns { ok, error, edges, a (complex: re, im), B (3·nn, T amplitude at nodes), Bmag, maxB, maxBAt, eddy (nn, A/mm²),
 * loss (W), conductorVolume (mm³), skinDepth (mm, the most conductive material), elementB (re, im per element) }.
 */
export function eddy3d(input) {
  const { model, frequency = 50, materials = [], regions = [], appliedField = null, boundaryA = null, maxEnvelope = 6e7 } = input;
  if (!model?.ok) return { ok: false, error: model?.error ?? 'no-mesh' };
  const omega = 2 * Math.PI * Math.max(0, Number(frequency) || 0);
  const ne = model.ne, npe = model.npe, nn = model.nn;
  const X = (id, k) => model.nodes[3 * id + k] * 1e-3;
  // Element materials (regions override the body's) and sources.
  const mats = model.bodies.map((_, b) => ({ nu: 1 / (MU0 * (Number(materials[b]?.mur) > 0 ? Number(materials[b].mur) : 1)), sigma: Math.max(0, Number(materials[b]?.sigma) || 0), J: null }));
  const elem = new Array(ne);
  let sigmaMax = 0;
  for (let e = 0; e < ne; e++) {
    const c = [0, 0, 0];
    for (let a = 0; a < 4; a++) for (let k = 0; k < 3; k++) c[k] += model.nodes[3 * model.elements[npe * e + a] + k] / 4;
    let m = mats[model.elemBody?.[e] ?? 0];
    for (const g of regions) {
      if ((g.body ?? model.elemBody?.[e] ?? 0) !== (model.elemBody?.[e] ?? 0) || !regionHas(g, c)) continue;
      let J = null;
      if (g.J) J = g.J.map((x) => (Number(x) || 0) * 1e6);
      else if (Number(g.current)) {
        // Around the axis: J = current · (axis × r̂).
        const ax = unit(g.axis ?? [0, 0, 1]), d = [c[0] - g.center[0], c[1] - g.center[1], c[2] - g.center[2]];
        const h = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2], rv = unit([d[0] - h * ax[0], d[1] - h * ax[1], d[2] - h * ax[2]]);
        const t = [ax[1] * rv[2] - ax[2] * rv[1], ax[2] * rv[0] - ax[0] * rv[2], ax[0] * rv[1] - ax[1] * rv[0]];
        J = t.map((x) => x * Number(g.current) * 1e6);
      }
      m = { nu: g.mur != null && Number(g.mur) > 0 ? 1 / (MU0 * Number(g.mur)) : m.nu, sigma: g.sigma != null ? Math.max(0, Number(g.sigma) || 0) : m.sigma, J: J ?? m.J };
    }
    elem[e] = m;
    sigmaMax = Math.max(sigmaMax, m.sigma);
  }
  // Edges of the corner tetrahedra.
  const LOCAL = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  const edgeId = new Map(), ends = [];
  const eOf = new Int32Array(6 * ne), sOf = new Int8Array(6 * ne);
  for (let e = 0; e < ne; e++) LOCAL.forEach(([i, j], k) => {
    const a = model.elements[npe * e + i], b = model.elements[npe * e + j], lo = Math.min(a, b), hi = Math.max(a, b), key = lo * 4294967296 + hi;
    let id = edgeId.get(key);
    if (id == null) { id = ends.length / 2; edgeId.set(key, id); ends.push(lo, hi); }
    eOf[6 * e + k] = id; sOf[6 * e + k] = a < b ? 1 : -1;
  });
  const nE = ends.length / 2;
  // Edge graph (edges of one element are neighbours) and the envelope ordering.
  const adj = Array.from({ length: nE }, () => new Set());
  for (let e = 0; e < ne; e++) for (let p = 0; p < 6; p++) for (let q = 0; q < 6; q++) adj[eOf[6 * e + p]].add(eOf[6 * e + q]);
  const gptr = new Int32Array(nE + 1); for (let i = 0; i < nE; i++) gptr[i + 1] = gptr[i] + adj[i].size;
  const gidx = new Int32Array(gptr[nE]); for (let i = 0; i < nE; i++) { let p = gptr[i]; for (const j of [...adj[i]].sort((x, y) => x - y)) gidx[p++] = j; }
  const perm = rcmOrder({ nn: nE, ptr: gptr, idx: gidx }), inv = new Int32Array(nE);
  for (let i = 0; i < nE; i++) inv[perm[i]] = i;
  const first = new Int32Array(nE);
  for (let i = 0; i < nE; i++) { let lo = i; for (let p = gptr[perm[i]]; p < gptr[perm[i] + 1]; p++) lo = Math.min(lo, inv[gidx[p]]); first[i] = lo; }
  const start = new Float64Array(nE + 1); for (let i = 0; i < nE; i++) start[i + 1] = start[i] + (i - first[i] + 1);
  if (start[nE] > maxEnvelope) return { ok: false, error: 'too-large', envelope: start[nE] };
  // Lower envelope storage, row i (new order) holds columns first[i]..i.
  const Lr = new Float64Array(start[nE]), Li = new Float64Array(start[nE]);
  const at = (r, c) => start[r] + (c - first[r]);   // c ≤ r
  const add = (gi, gj, vr, vi) => { let r = inv[gi], c = inv[gj]; if (c > r) return; const p = at(r, c); Lr[p] += vr; Li[p] += vi; };
  const bR = new Float64Array(nE), bI = new Float64Array(nE);
  // Element matrices.
  const grads = new Float64Array(12), P = new Float64Array(12);
  const sigmaAir = sigmaMax > 0 ? 1e-9 * sigmaMax : 0;
  const elemV = new Float64Array(ne), elemCurl = new Float64Array(18 * ne), elemW0 = new Float64Array(18 * ne);
  for (let e = 0; e < ne; e++) {
    for (let a = 0; a < 4; a++) for (let k = 0; k < 3; k++) P[3 * a + k] = X(model.elements[npe * e + a], k);
    const V = barycentricGradients(P, grads);
    elemV[e] = V;
    const m = elem[e];
    const curl = [], W0 = [];
    for (let k = 0; k < 6; k++) {
      const [i, j] = LOCAL[k], s = sOf[6 * e + k];
      const gi = [grads[3 * i], grads[3 * i + 1], grads[3 * i + 2]], gj = [grads[3 * j], grads[3 * j + 1], grads[3 * j + 2]];
      const cr = [2 * (gi[1] * gj[2] - gi[2] * gj[1]), 2 * (gi[2] * gj[0] - gi[0] * gj[2]), 2 * (gi[0] * gj[1] - gi[1] * gj[0])].map((x) => s * x);
      curl.push(cr); W0.push([0, 1, 2].map((c) => (s * (gj[c] - gi[c])) / 4));
      for (let c = 0; c < 3; c++) { elemCurl[18 * e + 3 * k + c] = cr[c]; elemW0[18 * e + 3 * k + c] = W0[k][c]; }
    }
    const sig = m.sigma > 0 ? m.sigma : sigmaAir;
    // Without any conductor the gauge comes from a small real mass term instead.
    const reg = sigmaMax > 0 ? 0 : 1e-9 * m.nu / Math.cbrt(V) ** 2;
    for (let p = 0; p < 6; p++) for (let q = 0; q < 6; q++) {
      const S = m.nu * V * (curl[p][0] * curl[q][0] + curl[p][1] * curl[q][1] + curl[p][2] * curl[q][2]);
      const M = sOf[6 * e + p] * sOf[6 * e + q] * whitneyMass(LOCAL[p], LOCAL[q], grads, V);
      add(eOf[6 * e + p], eOf[6 * e + q], S + reg * M, omega * sig * M);
    }
    if (m.J) for (let p = 0; p < 6; p++) {
      // ∫ Js·W = Js·(∫W) = V · Js·W(centroid) for a uniform Js.
      bR[eOf[6 * e + p]] += V * (m.J[0] * W0[p][0] + m.J[1] * W0[p][1] + m.J[2] * W0[p][2]);
    }
  }
  // Dirichlet edges: every boundary edge (on a boundary face of the model).
  const fixed = new Uint8Array(nE), vR = new Float64Array(nE), vI = new Float64Array(nE);
  const npf = model.faces.npf;
  const B0 = appliedField ? appliedField.map((x) => Number(x) || 0) : null;
  const Aat = (p) => {
    if (boundaryA) return boundaryA(p);
    if (B0) return [[0.5 * (B0[1] * p[2] - B0[2] * p[1]), 0], [0.5 * (B0[2] * p[0] - B0[0] * p[2]), 0], [0.5 * (B0[0] * p[1] - B0[1] * p[0]), 0]];
    return [[0, 0], [0, 0], [0, 0]];
  };
  const GL = [[0.1127016653792583, 5 / 18], [0.5, 8 / 18], [0.8872983346207417, 5 / 18]];
  for (let f = 0; f < model.faces.nf; f++) {
    const c = [0, 1, 2].map((k) => model.faces.nodes[npf * f + k]);
    for (const [a, b] of [[c[0], c[1]], [c[1], c[2]], [c[2], c[0]]]) {
      const lo = Math.min(a, b), hi = Math.max(a, b), id = edgeId.get(lo * 4294967296 + hi);
      if (id == null || fixed[id]) continue;
      fixed[id] = 1;
      const pa = [X(lo, 0), X(lo, 1), X(lo, 2)], pb = [X(hi, 0), X(hi, 1), X(hi, 2)], t = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
      let re = 0, im = 0;
      for (const [s, w] of GL) { const A = Aat([pa[0] + s * t[0], pa[1] + s * t[1], pa[2] + s * t[2]]); for (let k = 0; k < 3; k++) { re += w * A[k][0] * t[k]; im += w * A[k][1] * t[k]; } }
      vR[id] = re; vI[id] = im;
    }
  }
  // Move the known columns to the right-hand side, then make the fixed rows the identity.
  for (let r = 0; r < nE; r++) {
    const gr = perm[r];
    for (let cc = first[r]; cc <= r; cc++) {
      const gc = perm[cc], p = at(r, cc), ar = Lr[p], ai = Li[p];
      if (!ar && !ai) continue;
      if (fixed[gc] && !fixed[gr]) { bR[gr] -= ar * vR[gc] - ai * vI[gc]; bI[gr] -= ar * vI[gc] + ai * vR[gc]; }
      if (fixed[gr] && !fixed[gc] && gr !== gc) { bR[gc] -= ar * vR[gr] - ai * vI[gr]; bI[gc] -= ar * vI[gr] + ai * vR[gr]; }
    }
  }
  for (let r = 0; r < nE; r++) {
    const gr = perm[r];
    for (let cc = first[r]; cc <= r; cc++) {
      const gc = perm[cc], p = at(r, cc);
      if (fixed[gr] || fixed[gc]) { Lr[p] = gr === gc ? 1 : 0; Li[p] = 0; }
    }
    if (fixed[gr]) { bR[gr] = vR[gr]; bI[gr] = vI[gr]; }
  }
  // Complex envelope LDLᵀ (in place: L below the diagonal, D on it).
  const Dr = new Float64Array(nE), Di = new Float64Array(nE);
  for (let r = 0; r < nE; r++) {
    const fr = first[r];
    for (let j = fr; j < r; j++) {
      const fj = first[j], lo = Math.max(fr, fj);
      let sr = Lr[at(r, j)], si = Li[at(r, j)];
      for (let k = lo; k < j; k++) {
        // s −= L[r,k] · D[k] · L[j,k]
        const ar = Lr[at(r, k)], ai = Li[at(r, k)], br = Lr[at(j, k)], bi = Li[at(j, k)];
        const tr = ar * Dr[k] - ai * Di[k], ti = ar * Di[k] + ai * Dr[k];
        sr -= tr * br - ti * bi; si -= tr * bi + ti * br;
      }
      // L[r,j] = s / D[j]
      const dd = Dr[j] * Dr[j] + Di[j] * Di[j];
      Lr[at(r, j)] = (sr * Dr[j] + si * Di[j]) / dd; Li[at(r, j)] = (si * Dr[j] - sr * Di[j]) / dd;
    }
    let dr = Lr[at(r, r)], di = Li[at(r, r)];
    for (let k = fr; k < r; k++) {
      const ar = Lr[at(r, k)], ai = Li[at(r, k)];
      const sqr = ar * ar - ai * ai, sqi = 2 * ar * ai;
      dr -= sqr * Dr[k] - sqi * Di[k]; di -= sqr * Di[k] + sqi * Dr[k];
    }
    if (!(Math.hypot(dr, di) > 0)) return { ok: false, error: 'singular' };
    Dr[r] = dr; Di[r] = di;
  }
  // Solve: L y = b, D z = y, Lᵀ x = z (new order).
  const yr = new Float64Array(nE), yi = new Float64Array(nE);
  for (let r = 0; r < nE; r++) { yr[r] = bR[perm[r]]; yi[r] = bI[perm[r]]; }
  for (let r = 0; r < nE; r++) for (let k = first[r]; k < r; k++) { const ar = Lr[at(r, k)], ai = Li[at(r, k)]; yr[r] -= ar * yr[k] - ai * yi[k]; yi[r] -= ar * yi[k] + ai * yr[k]; }
  for (let r = 0; r < nE; r++) { const dd = Dr[r] * Dr[r] + Di[r] * Di[r], a = yr[r], b = yi[r]; yr[r] = (a * Dr[r] + b * Di[r]) / dd; yi[r] = (b * Dr[r] - a * Di[r]) / dd; }
  for (let r = nE - 1; r >= 0; r--) for (let k = first[r]; k < r; k++) { const ar = Lr[at(r, k)], ai = Li[at(r, k)]; yr[k] -= ar * yr[r] - ai * yi[r]; yi[k] -= ar * yi[r] + ai * yr[r]; }
  const aR = new Float64Array(nE), aI = new Float64Array(nE);
  for (let r = 0; r < nE; r++) { aR[perm[r]] = yr[r]; aI[perm[r]] = yi[r]; }
  // Fields: B (constant per element), eddy current at the element centre, loss ½∫σω²|A|².
  const elementB = { re: new Float64Array(3 * ne), im: new Float64Array(3 * ne) };
  const Bn = new Float64Array(3 * nn), wsum = new Float64Array(nn), Jn = new Float64Array(nn);
  let loss = 0, condVol = 0;
  for (let e = 0; e < ne; e++) {
    const br = [0, 0, 0], bi = [0, 0, 0], Ar = [0, 0, 0], Ai = [0, 0, 0];
    for (let k = 0; k < 6; k++) {
      const id = eOf[6 * e + k];
      for (let c = 0; c < 3; c++) {
        br[c] += aR[id] * elemCurl[18 * e + 3 * k + c]; bi[c] += aI[id] * elemCurl[18 * e + 3 * k + c];
        Ar[c] += aR[id] * elemW0[18 * e + 3 * k + c]; Ai[c] += aI[id] * elemW0[18 * e + 3 * k + c];
      }
    }
    for (let c = 0; c < 3; c++) { elementB.re[3 * e + c] = br[c]; elementB.im[3 * e + c] = bi[c]; }
    const m = elem[e], V = elemV[e];
    let jAmp = 0;
    if (m.sigma > 0) {
      // ∫|A|² over the element = āᵀ M a with the element mass matrix.
      let a2 = 0;
      gradsOf(model, e, P, grads);
      for (let p = 0; p < 6; p++) for (let q = 0; q < 6; q++) {
        const M = sOf[6 * e + p] * sOf[6 * e + q] * whitneyMass(LOCAL[p], LOCAL[q], grads, V);
        const ip = eOf[6 * e + p], iq = eOf[6 * e + q];
        a2 += M * (aR[ip] * aR[iq] + aI[ip] * aI[iq]);
      }
      loss += 0.5 * m.sigma * omega * omega * a2;
      condVol += V;
      jAmp = (m.sigma * omega * Math.hypot(Ar[0], Ar[1], Ar[2], Ai[0], Ai[1], Ai[2])) * 1e-6;
    }
    const bAmp = [0, 1, 2].map((c) => Math.hypot(br[c], bi[c]));
    for (let a = 0; a < 4; a++) {
      const n = model.elements[npe * e + a];
      for (let c = 0; c < 3; c++) Bn[3 * n + c] += V * bAmp[c];
      Jn[n] += V * jAmp; wsum[n] += V;
    }
  }
  // Mid-edge nodes: the mean of their corners.
  if (npe === 10) {
    const EDGES = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]];
    for (let e = 0; e < ne; e++) EDGES.forEach(([i, j], k) => {
      const m = model.elements[npe * e + 4 + k], a = model.elements[npe * e + i], c = model.elements[npe * e + j];
      if (wsum[m] !== 0) return;
      for (let q = 0; q < 3; q++) Bn[3 * m + q] = (Bn[3 * a + q] / (wsum[a] || 1) + Bn[3 * c + q] / (wsum[c] || 1)) / 2;
      Jn[m] = (Jn[a] / (wsum[a] || 1) + Jn[c] / (wsum[c] || 1)) / 2;
      wsum[m] = -1;
    });
  }
  const Bmag = new Float64Array(nn);
  let maxB = 0, maxAt = 0;
  for (let n = 0; n < nn; n++) {
    if (wsum[n] > 0) { for (let c = 0; c < 3; c++) Bn[3 * n + c] /= wsum[n]; Jn[n] /= wsum[n]; }
    Bmag[n] = Math.hypot(Bn[3 * n], Bn[3 * n + 1], Bn[3 * n + 2]);
    if (Bmag[n] > maxB) { maxB = Bmag[n]; maxAt = n; }
  }
  let mostConductive = null;
  for (const m of elem) if (m.sigma > 0 && (!mostConductive || m.sigma > mostConductive.sigma)) mostConductive = m;
  const skinDepth = mostConductive && omega > 0 ? Math.sqrt(2 / (omega * mostConductive.sigma / mostConductive.nu)) * 1e3 : Infinity;
  return {
    ok: true, error: null, edges: nE, a: { re: aR, im: aI }, B: Bn, Bmag, maxB, maxBAt: [model.nodes[3 * maxAt], model.nodes[3 * maxAt + 1], model.nodes[3 * maxAt + 2]],
    eddy: Jn, loss, conductorVolume: condVol * 1e9, skinDepth, elementB, envelope: start[nE],
  };
}

/** Barycentric gradients of a linear tetrahedron P (12 coordinates) into g (12); returns the volume. */
function barycentricGradients(P, g) {
  const x = (a, k) => P[3 * a + k];
  const e1 = [x(1, 0) - x(0, 0), x(1, 1) - x(0, 1), x(1, 2) - x(0, 2)], e2 = [x(2, 0) - x(0, 0), x(2, 1) - x(0, 1), x(2, 2) - x(0, 2)], e3 = [x(3, 0) - x(0, 0), x(3, 1) - x(0, 1), x(3, 2) - x(0, 2)];
  const cr = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const det = e1[0] * (e2[1] * e3[2] - e2[2] * e3[1]) - e1[1] * (e2[0] * e3[2] - e2[2] * e3[0]) + e1[2] * (e2[0] * e3[1] - e2[1] * e3[0]);
  const g1 = cr(e2, e3), g2 = cr(e3, e1), g3 = cr(e1, e2);
  for (let k = 0; k < 3; k++) { g[3 + k] = g1[k] / det; g[6 + k] = g2[k] / det; g[9 + k] = g3[k] / det; g[k] = -(g[3 + k] + g[6 + k] + g[9 + k]); }
  return Math.abs(det) / 6;
}

function gradsOf(model, e, P, g) {
  const npe = model.npe;
  for (let a = 0; a < 4; a++) for (let k = 0; k < 3; k++) P[3 * a + k] = model.nodes[3 * model.elements[npe * e + a] + k] * 1e-3;
  barycentricGradients(P, g);
  return g;
}

/** ∫ W_(i,j) · W_(k,l) over a tetrahedron of volume V (∫λaλb = V(1 + δab)/20). */
function whitneyMass([i, j], [k, l], g, V) {
  const d = (a, b) => g[3 * a] * g[3 * b] + g[3 * a + 1] * g[3 * b + 1] + g[3 * a + 2] * g[3 * b + 2];
  const m = (a, b) => (V * (a === b ? 2 : 1)) / 20;
  return d(j, l) * m(i, k) - d(j, k) * m(i, l) - d(i, l) * m(j, k) + d(i, k) * m(j, l);
}
