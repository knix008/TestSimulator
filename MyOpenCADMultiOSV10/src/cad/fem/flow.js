// Steady incompressible creeping flow (Stokes, low Reynolds number) in 2D (a face meshed by mesh2d.js) and 3D (the
// tetrahedral model of model.js). No kernel, no DOM.
//
//   −μ ∇²u + ∇p = f,  ∇·u = 0
//
// Elements: quadratic velocity (6-node triangles / 10-node tetrahedra) with an element-wise constant pressure (the
// P2–P0 pair, inf-sup stable). The viscous term in its gradient (Laplacian) form μ∫∇u:∇v, so the natural boundary
// condition is the "do-nothing" outflow μ ∂u/∂n − p n = −p₀ n: a given pressure p₀ on inlets and outlets, and a fully
// developed profile leaves through it undisturbed.
//
// Solution: the augmented Lagrangian (iterated penalty, Uzawa) method. With b_e = ∫_e ∇·N dV (one row per element)
// the system is (μK + λ Σ b_e b_eᵀ / V_e) u = f + Σ p_e b_e, then p_e ← p_e − λ (b_e·u) / V_e, repeated until the
// element divergence is negligible. The matrix stays the same, so it is factored once (envelope LDLᵀ after reverse
// Cuthill–McKee) and every update is two triangular solves; large 3D systems use preconditioned CG with a smaller λ.
// The pressure p = −λ ∇·u is accumulated per element and averaged to the nodes by area / volume.
//
// Units: mm, s; viscosity Pa·s (→ N·s/mm² × 1e-6), pressure Pa (→ N/mm² × 1e-6), velocity mm/s, body force N/m³
// (→ N/mm³ × 1e-9), density kg/m³ (only for the Reynolds number), flow rates mm²/s per mm of depth (2D) or mm³/s (3D).

import { nodeGraph, csrFromGraph, assemble, applyDirichlet, multiply, cloneMatrix, envelopeFactor, rcmOrder, envelopeSize, preconditioner, pcg } from './sparse.js';
import { edgesWithTags } from './mesh2d.js';
import { triShape, triGradients, integrateEdges, TRI_RULE6 } from './plane.js';
import { buildModel, selectFaces, onFaceNodes, integrateFaces, elementX } from './model.js';
import { GAUSS4, ruleDerivatives, gradients, shapeValues } from './elements.js';

const failFlow = (error, extra = {}) => ({ ok: false, error, velocity: new Float64Array(0), pressure: new Float64Array(0), speed: new Float64Array(0), maxVelocity: 0, maxVelocityAt: [0, 0, 0], flowRates: [], reynolds: 0, divergence: 0, ...extra });

/**
 * The augmented-Lagrangian loop on an assembled system. K: viscous matrix (CSR, d dofs per node); bRows: per element
 * { ids (dofs), vals, V }; f: loads; fixed / value: Dirichlet. Returns { u, p (per element, N/mm²), iterations, div }.
 */
function augmentedSolve({ K, bRows, f, fixed, value, mu, scale, maxOuter = 40, tolDiv = 1e-7 }) {
  const n = K.n;
  // λ relative to μ: large with a direct factor, moderate with CG.
  const perm = rcmOrder(K.g), est = envelopeSize(K, perm);
  const direct = est.size < 6e7;
  const lambda = (direct ? 1e4 : 1e2) * mu;
  const A = cloneMatrix(K);
  const ndofE = bRows[0]?.ids.length ?? 0, Ke = new Float64Array(0);
  void Ke; void ndofE;
  for (const row of bRows) {
    const c = lambda / row.V;
    for (let i = 0; i < row.ids.length; i++) for (let j = 0; j < row.ids.length; j++) addTo(A, row.ids[i], row.ids[j], c * row.vals[i] * row.vals[j]);
  }
  const Afull = cloneMatrix(A);
  const lift = new Float64Array(n);
  applyDirichlet(A, fixed, value, lift);     // lift: −A_fc·u_c for the free rows
  // applyDirichlet left lift[fixed] = value and lift[free] = −Σ A·value: keep the free part only.
  for (let d = 0; d < n; d++) if (fixed[d]) lift[d] = 0;
  const F = direct ? envelopeFactor(A, perm) : null;
  const M = F ? null : preconditioner(A);
  const p = new Float64Array(bRows.length), u = new Float64Array(n), rhs = new Float64Array(n);
  for (let d = 0; d < n; d++) if (fixed[d]) u[d] = value[d];
  let it = 0, div = Infinity;
  for (; it < (F ? maxOuter : 3 * maxOuter); it++) {
    for (let d = 0; d < n; d++) rhs[d] = fixed[d] ? value[d] : f[d] + lift[d];
    bRows.forEach((row, e) => { if (!p[e]) return; for (let i = 0; i < row.ids.length; i++) { const d = row.ids[i]; if (!fixed[d]) rhs[d] += p[e] * row.vals[i]; } });
    if (F) F.solve(rhs, u);
    else pcg((v, out) => multiply(A, v, out), M, rhs, u, { tol: 1e-10, maxIter: 5000 });
    div = 0;
    bRows.forEach((row, e) => {
      let s = 0; for (let i = 0; i < row.ids.length; i++) s += row.vals[i] * u[row.ids[i]];
      const dv = s / row.V;
      p[e] -= lambda * dv;
      div = Math.max(div, Math.abs(dv));
    });
    let um = 0; for (let d = 0; d < n; d++) um = Math.max(um, Math.abs(u[d]));
    if (um > 0 && (div * scale) / um < tolDiv) { it++; break; }
  }
  void Afull;
  return { u, p, iterations: it, div, method: F ? 'direct' : 'pcg' };
}

/** Adds v at (r, c) of a CSR built from a node graph (the pair must be in the pattern). */
function addTo(A, r, c, v) {
  const d = A.d, i = (r / d) | 0, j = (c / d) | 0, g = A.g;
  let lo = g.ptr[i], hi = g.ptr[i + 1] - 1, pos = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1, x = g.idx[m]; if (x === j) { pos = m - g.ptr[i]; break; } if (x < j) lo = m + 1; else hi = m - 1; }
  if (pos < 0) return;
  A.val[A.ptr[r] + d * pos + (c % d)] += v;
}

// ───────────────────────── 2D

/**
 * 2D Stokes flow. input: { mesh (order 2), viscosity (Pa·s), density, velocities [{ tags, value: [vx|null, vy|null] }],
 * walls [{ tags }], pressures [{ tags, value (Pa) }], bodyForce [fx, fy] N/m³ }.
 */
export function stokes2d(input) {
  const { mesh, velocities = [], walls = [], pressures = [], bodyForce = null } = input;
  if (!mesh?.ok) return failFlow(mesh?.error ?? 'no-mesh');
  if (mesh.npe !== 6) return failFlow('needs-second-order', { mesh });
  const mu = (Number(input.viscosity) > 0 ? Number(input.viscosity) : 1e-3) * 1e-6;
  const { nn, ne, npe } = mesh, m = 2 * npe;
  const g = nodeGraph(nn, mesh.elements, npe), K = csrFromGraph(g, 2);
  const rule = TRI_RULE6, X = new Float64Array(2 * npe), N = new Float64Array(npe), dN = new Float64Array(2 * npe), G = new Float64Array(2 * npe);
  const Ke = new Float64Array(m * m), ids = new Int32Array(npe), f = new Float64Array(2 * nn), bRows = [], area = new Float64Array(ne);
  const bf = bodyForce ? [Number(bodyForce[0]) * 1e-9 || 0, Number(bodyForce[1]) * 1e-9 || 0] : [0, 0];
  for (let e = 0; e < ne; e++) {
    for (let a = 0; a < npe; a++) { ids[a] = mesh.elements[npe * e + a]; X[2 * a] = mesh.nodes[2 * ids[a]]; X[2 * a + 1] = mesh.nodes[2 * ids[a] + 1]; }
    Ke.fill(0);
    const bv = new Float64Array(m);
    let V = 0;
    for (let q = 0; q < rule.weights.length; q++) {
      triShape(npe, rule.points[q], N, dN);
      const w = rule.weights[q] * triGradients(npe, X, dN, G);
      V += w;
      for (let a = 0; a < npe; a++) {
        bv[2 * a] += G[2 * a] * w; bv[2 * a + 1] += G[2 * a + 1] * w;
        f[2 * ids[a]] += bf[0] * N[a] * w; f[2 * ids[a] + 1] += bf[1] * N[a] * w;
        for (let b = 0; b < npe; b++) {
          const k = mu * w * (G[2 * a] * G[2 * b] + G[2 * a + 1] * G[2 * b + 1]);
          Ke[(2 * a) * m + 2 * b] += k; Ke[(2 * a + 1) * m + 2 * b + 1] += k;
        }
      }
    }
    assemble(K, ids, npe, Ke);
    area[e] = V;
    bRows.push({ ids: Int32Array.from({ length: m }, (_, i) => 2 * ids[i >> 1] + (i & 1)), vals: bv, V });
  }
  // Boundary conditions: velocities, then walls (no slip wins at shared corners).
  const fixed = new Uint8Array(2 * nn), value = new Float64Array(2 * nn);
  const setEdges = (tags, val) => { for (const e of edgesWithTags(mesh, tags)) for (let a = 0; a < 3; a++) { const n = mesh.boundary.edges[3 * e + a]; for (let c = 0; c < 2; c++) if (val[c] != null && Number.isFinite(Number(val[c]))) { fixed[2 * n + c] = 1; value[2 * n + c] = Number(val[c]); } } };
  for (const v of velocities) setEdges(v.tags, v.value ?? [0, 0]);
  for (const w of walls) setEdges(w.tags, [0, 0]);
  for (const pr of pressures) {
    const p0 = (Number(pr.value) || 0) * 1e-6;
    integrateEdges(mesh, edgesWithTags(mesh, pr.tags), (eids, Nn, ds, x, y, nrm) => { for (let a = 0; a < eids.length; a++) { f[2 * eids[a]] -= p0 * nrm[0] * Nn[a] * ds; f[2 * eids[a] + 1] -= p0 * nrm[1] * Nn[a] * ds; } });
  }
  if (!fixed.some(Boolean)) return failFlow('no-fixtures', { mesh });
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
  for (let n = 0; n < nn; n++) { lx = Math.min(lx, mesh.nodes[2 * n]); hx = Math.max(hx, mesh.nodes[2 * n]); ly = Math.min(ly, mesh.nodes[2 * n + 1]); hy = Math.max(hy, mesh.nodes[2 * n + 1]); }
  const Lc = Math.min(hx - lx, hy - ly) || 1;
  const sol = augmentedSolve({ K, bRows, f, fixed, value, mu, scale: Lc, tolDiv: 1e-9 });
  const u = sol.u;
  const speed = new Float64Array(nn); let vmax = 0, at = 0;
  for (let n = 0; n < nn; n++) { speed[n] = Math.hypot(u[2 * n], u[2 * n + 1]); if (speed[n] > vmax) { vmax = speed[n]; at = n; } }
  const pressure = new Float64Array(nn), ws = new Float64Array(nn);
  for (let e = 0; e < ne; e++) for (let a = 0; a < npe; a++) { const n = mesh.elements[npe * e + a]; pressure[n] += area[e] * sol.p[e] * 1e6; ws[n] += area[e]; }
  for (let n = 0; n < nn; n++) if (ws[n] > 0) pressure[n] /= ws[n];
  const rate = (tags) => { let q = 0; integrateEdges(mesh, edgesWithTags(mesh, tags), (eids, Nn, ds, x, y, nrm) => { let ux = 0, uy = 0; for (let a = 0; a < eids.length; a++) { ux += Nn[a] * u[2 * eids[a]]; uy += Nn[a] * u[2 * eids[a] + 1]; } q += (ux * nrm[0] + uy * nrm[1]) * ds; }); return q; };
  const flowRates = [...velocities.map((v) => ({ tags: v.tags, kind: 'velocity', rate: rate(v.tags) })), ...pressures.map((p) => ({ tags: p.tags, kind: 'pressure', rate: rate(p.tags) }))];
  const divRel = sol.div / Math.max(1e-300, vmax / Lc);
  const reynolds = ((Number(input.density) || 1000) * vmax * 1e-3 * Lc * 1e-3) / (mu * 1e6);
  return {
    ok: divRel < 1e-3, error: divRel < 1e-3 ? null : 'not-converged', mesh, velocity: u, pressure, speed, maxVelocity: vmax, maxVelocityAt: [mesh.nodes[2 * at], mesh.nodes[2 * at + 1]],
    flowRates, reynolds, divergence: divRel, iterations: sol.iterations, method: sol.method,
  };
}

// ───────────────────────── 3D

/**
 * 3D Stokes flow on the tetrahedral model. input: { bodies, mesh, viscosity, density, velocities [{ faceId, body?,
 * value }], walls [{ faceId, body? }], pressures [{ faceId, body?, value }], model? }.
 */
export function stokes3d(input) {
  const { bodies, velocities = [], walls = [], pressures = [], onProgress = null } = input;
  const model = input.model ?? buildModel(bodies, { ...(input.mesh ?? {}), order: 2 }, onProgress && ((x) => onProgress(0.3 * x, 'mesh')));
  if (!model.ok) return failFlow(model.error);
  if (model.order !== 2) return failFlow('needs-second-order', { model });
  const mu = (Number(input.viscosity) > 0 ? Number(input.viscosity) : 1e-3) * 1e-6;
  const { nn, ne, npe } = model, m = 3 * npe;
  const g = nodeGraph(nn, model.elements, npe), K = csrFromGraph(g, 3);
  const rule = GAUSS4, dNs = ruleDerivatives(2, rule), X = new Float64Array(3 * npe), G = new Float64Array(3 * npe), N = new Float64Array(npe);
  const Ke = new Float64Array(m * m), ids = new Int32Array(npe), f = new Float64Array(3 * nn), bRows = [], vol = new Float64Array(ne);
  const bf = input.bodyForce ? input.bodyForce.map((x) => (Number(x) || 0) * 1e-9) : null;
  for (let e = 0; e < ne; e++) {
    elementX(model, e, X);
    for (let a = 0; a < npe; a++) ids[a] = model.elements[npe * e + a];
    Ke.fill(0);
    const bv = new Float64Array(m);
    let V = 0;
    for (let q = 0; q < rule.weights.length; q++) {
      const w = rule.weights[q] * gradients(npe, X, dNs[q], G);
      V += w;
      if (bf) shapeValues(2, rule.points[q], N);
      for (let a = 0; a < npe; a++) {
        for (let c = 0; c < 3; c++) { bv[3 * a + c] += G[3 * a + c] * w; if (bf) f[3 * ids[a] + c] += bf[c] * N[a] * w; }
        for (let b = 0; b < npe; b++) {
          const k = mu * w * (G[3 * a] * G[3 * b] + G[3 * a + 1] * G[3 * b + 1] + G[3 * a + 2] * G[3 * b + 2]);
          for (let c = 0; c < 3; c++) Ke[(3 * a + c) * m + 3 * b + c] += k;
        }
      }
    }
    assemble(K, ids, npe, Ke);
    vol[e] = V;
    bRows.push({ ids: Int32Array.from({ length: m }, (_, i) => 3 * ids[(i / 3) | 0] + (i % 3)), vals: bv, V });
  }
  onProgress?.(0.4, 'assemble');
  const facesOf = (r) => selectFaces(model, r.body != null ? { body: r.body, faceId: r.faceId } : r.faceId);
  const fixed = new Uint8Array(3 * nn), value = new Float64Array(3 * nn);
  const setFaces = (r, val) => { for (const n of onFaceNodes(model, facesOf(r))) for (let c = 0; c < 3; c++) if (val[c] != null && Number.isFinite(Number(val[c]))) { fixed[3 * n + c] = 1; value[3 * n + c] = Number(val[c]); } };
  for (const v of velocities) setFaces(v, v.value ?? [0, 0, 0]);
  for (const w of walls) setFaces(w, [0, 0, 0]);
  for (const pr of pressures) {
    const p0 = (Number(pr.value) || 0) * 1e-6;
    integrateFaces(model, facesOf(pr), (fids, Nf, A) => { for (let a = 0; a < fids.length; a++) for (let c = 0; c < 3; c++) f[3 * fids[a] + c] -= p0 * Nf[a] * A[c]; });
  }
  if (!fixed.some(Boolean)) return failFlow('no-fixtures', { model });
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let n = 0; n < nn; n++) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], model.nodes[3 * n + c]); hi[c] = Math.max(hi[c], model.nodes[3 * n + c]); }
  const Lc = Math.min(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
  const sol = augmentedSolve({ K, bRows, f, fixed, value, mu, scale: Lc, tolDiv: 1e-8, maxOuter: 30 });
  onProgress?.(0.95, 'solve');
  const u = sol.u;
  const speed = new Float64Array(nn); let vmax = 0, at = 0;
  for (let n = 0; n < nn; n++) { speed[n] = Math.hypot(u[3 * n], u[3 * n + 1], u[3 * n + 2]); if (speed[n] > vmax) { vmax = speed[n]; at = n; } }
  const pressure = new Float64Array(nn), ws = new Float64Array(nn);
  for (let e = 0; e < ne; e++) for (let a = 0; a < npe; a++) { const n = model.elements[npe * e + a]; pressure[n] += vol[e] * sol.p[e] * 1e6; ws[n] += vol[e]; }
  for (let n = 0; n < nn; n++) if (ws[n] > 0) pressure[n] /= ws[n];
  const rate = (r) => { let q = 0; integrateFaces(model, facesOf(r), (fids, Nf, A) => { for (let a = 0; a < fids.length; a++) q += Nf[a] * (u[3 * fids[a]] * A[0] + u[3 * fids[a] + 1] * A[1] + u[3 * fids[a] + 2] * A[2]); }); return q; };
  const flowRates = [...velocities.map((v) => ({ faceId: v.faceId, name: v.name ?? null, kind: 'velocity', rate: rate(v) })), ...pressures.map((p) => ({ faceId: p.faceId, name: p.name ?? null, kind: 'pressure', rate: rate(p) }))];
  const divRel = sol.div / Math.max(1e-300, vmax / Lc);
  const reynolds = ((Number(input.density) || 1000) * vmax * 1e-3 * Lc * 1e-3) / (mu * 1e6);
  onProgress?.(1, 'done');
  return {
    ok: divRel < 1e-2, error: divRel < 1e-2 ? null : 'not-converged', model, nodes: model.nodes, velocity: u, pressure, speed, maxVelocity: vmax,
    maxVelocityAt: [model.nodes[3 * at], model.nodes[3 * at + 1], model.nodes[3 * at + 2]], flowRates, reynolds, divergence: divRel,
    iterations: sol.iterations, method: sol.method, elements: ne, nodeCount: nn, elementSize: model.size,
  };
}
