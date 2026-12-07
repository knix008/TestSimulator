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
// Inertia (Navier–Stokes, option convection): ρ(u·∇)u is added by Picard (Oseen) iterations. Each one assembles the
// convection matrix C(w) = ρ∫N_a (w·∇N_b) with the last velocity w, and repeats the augmented-Lagrangian loop on the
// nonsymmetric μK + λBBᵀ + C. That loop uses BiCGSTAB, preconditioned by the symmetric factor of μK + λBBᵀ, until the
// velocity stops changing. A transient run linearizes once per time step with the last step's velocity. This is
// plain Galerkin with no upwinding, so it is meant for laminar flow at moderate cell Reynolds numbers.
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
function augmentedSolve({ K, bRows, f, fixed, value, mu, scale, maxOuter = 40, tolDiv = 1e-7, mass = null, steps = 1, u0 = null, p0 = null, onStep = null, convect = null, maxPicard = 60, tolPicard = 1e-7 }) {
  const n = K.n;
  // λ relative to μ: large with a direct factor, moderate with CG.
  const perm = rcmOrder(K.g), est = envelopeSize(K, perm);
  const direct = est.size < 6e7;
  const lambda = (direct ? 1e4 : 1e2) * mu;
  const A = cloneMatrix(K);
  // Transient (backward Euler): the lumped mass ρ/Δt on the diagonal, the last velocity on the right-hand side.
  if (mass) for (let d = 0; d < n; d++) addTo(A, d, d, mass[d]);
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
  const p = new Float64Array(bRows.length), u = new Float64Array(n), rhs = new Float64Array(n), prev = new Float64Array(n);
  if (p0) p.set(p0);
  if (u0) { u.set(u0); prev.set(u0); }
  for (let d = 0; d < n; d++) if (fixed[d]) u[d] = value[d];
  let it = 0, div = Infinity, total = 0;
  // Inertia: the matrix with C(w) added, its Dirichlet lift, and BiCGSTAB preconditioned by the symmetric factor.
  const precond = F ? (r, z) => F.solve(r, z) : M;
  let B = null, liftB = null;
  const oseen = (w) => {
    const C = convect(w);
    B = cloneMatrix(Afull);
    for (let k = 0; k < B.val.length; k++) B.val[k] += C.val[k];
    liftB = new Float64Array(n);
    applyDirichlet(B, fixed, value, liftB);
    for (let d = 0; d < n; d++) if (fixed[d]) liftB[d] = 0;
  };
  let krylov = 0;
  const uzawa = (maxIt) => {
    let k = 0;
    for (; k < maxIt; k++) {
      for (let d = 0; d < n; d++) rhs[d] = fixed[d] ? value[d] : f[d] + liftB[d] + (mass ? mass[d] * prev[d] : 0);
      bRows.forEach((row, e) => { if (!p[e]) return; for (let i = 0; i < row.ids.length; i++) { const d = row.ids[i]; if (!fixed[d]) rhs[d] += p[e] * row.vals[i]; } });
      // The tolerance against the free rows: fixed rows hold velocities, many orders above the forces.
      let ref = 0; for (let d = 0; d < n; d++) if (!fixed[d]) ref += rhs[d] * rhs[d];
      const r = bicgstab((v, out) => multiply(B, v, out), precond, rhs, u, { tol: 1e-10, maxIter: 4000, ref: Math.sqrt(ref) || 1e-300 });
      krylov += r.it;
      if (!r.converged && !(r.rel < 1e-6)) return { k, failed: true };
      div = 0;
      bRows.forEach((row, e) => {
        let s = 0; for (let i = 0; i < row.ids.length; i++) s += row.vals[i] * u[row.ids[i]];
        const dv = s / row.V;
        p[e] -= lambda * dv;
        div = Math.max(div, Math.abs(dv));
      });
      let um = 0; for (let d = 0; d < n; d++) um = Math.max(um, Math.abs(u[d]));
      if (um > 0 && (div * scale) / um < tolDiv) { k++; break; }
    }
    return { k, failed: false };
  };
  if (convect && mass) {
    // Transient: one Oseen linearization per step around the last step's velocity.
    let failed = false;
    for (let step = 0; step < Math.max(1, steps); step++) {
      oseen(prev);
      const r = uzawa(F ? maxOuter : 3 * maxOuter);
      total += r.k;
      if (r.failed) { failed = true; break; }
      prev.set(u); onStep?.(u, p, step);
    }
    return { u, p, iterations: total, div, method: F ? 'direct' : 'pcg', picard: 0, krylov, picardConverged: !failed };
  }
  for (let step = 0; step < (mass ? Math.max(1, steps) : 1); step++) {
  for (it = 0; it < (F ? maxOuter : 3 * maxOuter); it++) {
    for (let d = 0; d < n; d++) rhs[d] = fixed[d] ? value[d] : f[d] + lift[d] + (mass ? mass[d] * prev[d] : 0);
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
  total += it;
  if (mass) { prev.set(u); onStep?.(u, p, step); }
  }
  if (convect) {
    // Steady: Picard iterations from the creeping-flow answer, under-relaxed when the change grows.
    const old = new Float64Array(n);
    let picard = 0, change = Infinity, last = Infinity, omega = 1, converged = false;
    for (; picard < maxPicard; picard++) {
      old.set(u);
      oseen(u);
      const r = uzawa(F ? maxOuter : 3 * maxOuter);
      total += r.k;
      if (r.failed) break;
      let du = 0, un = 0;
      for (let d = 0; d < n; d++) { const x = omega * u[d] + (1 - omega) * old[d]; du += (x - old[d]) ** 2; un += x * x; u[d] = x; }
      change = Math.sqrt(du / Math.max(1e-300, un)) / omega;
      if (change < tolPicard) { picard++; converged = true; break; }
      if (change > last && omega > 0.2) omega *= 0.5;
      last = change;
    }
    return { u, p, iterations: it + total, div, method: F ? 'direct' : 'pcg', picard, picardChange: change, krylov, picardConverged: converged };
  }
  void Afull;
  return { u, p, iterations: mass ? total : it, div, method: F ? 'direct' : 'pcg' };
}

/** Adds v at (r, c) of a CSR built from a node graph (the pair must be in the pattern). */
function addTo(A, r, c, v) {
  const d = A.d, i = (r / d) | 0, j = (c / d) | 0, g = A.g;
  let lo = g.ptr[i], hi = g.ptr[i + 1] - 1, pos = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1, x = g.idx[m]; if (x === j) { pos = m - g.ptr[i]; break; } if (x < j) lo = m + 1; else hi = m - 1; }
  if (pos < 0) return;
  A.val[A.ptr[r] + d * pos + (c % d)] += v;
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/**
 * Right-preconditioned BiCGSTAB for a nonsymmetric A x = b (x is the start and the result). apply(v, out) = A v,
 * M(r, z) = z ≈ A⁻¹ r. Stops at ‖r‖ ≤ tol·‖b‖ (or ref: the size of the rows that matter). Returns { it, rel, converged }.
 */
export function bicgstab(apply, M, b, x, { tol = 1e-10, maxIter = 2000, ref = 0 } = {}) {
  const n = b.length, r = new Float64Array(n), rh = new Float64Array(n), p = new Float64Array(n), v = new Float64Array(n);
  const ph = new Float64Array(n), sv = new Float64Array(n), sh = new Float64Array(n), t = new Float64Array(n);
  apply(x, t);
  for (let i = 0; i < n; i++) r[i] = b[i] - t[i];
  rh.set(r);
  const bn = ref || Math.sqrt(dot(b, b)) || 1;
  let rn = Math.sqrt(dot(r, r));
  if (rn <= tol * bn) return { it: 0, rel: rn / bn, converged: true };
  let rho = 1, alpha = 1, omega = 1, it = 0;
  for (; it < maxIter; it++) {
    const rho1 = dot(rh, r);
    if (!rho1) break;
    const beta = (rho1 / rho) * (alpha / omega);
    for (let i = 0; i < n; i++) p[i] = r[i] + beta * (p[i] - omega * v[i]);
    M(p, ph); apply(ph, v);
    const rv = dot(rh, v);
    if (!rv) break;
    alpha = rho1 / rv;
    for (let i = 0; i < n; i++) sv[i] = r[i] - alpha * v[i];
    const sn = Math.sqrt(dot(sv, sv));
    if (sn <= tol * bn) { for (let i = 0; i < n; i++) x[i] += alpha * ph[i]; rn = sn; it++; break; }
    M(sv, sh); apply(sh, t);
    const tt = dot(t, t);
    omega = tt > 0 ? dot(t, sv) / tt : 0;
    for (let i = 0; i < n; i++) { x[i] += alpha * ph[i] + omega * sh[i]; r[i] = sv[i] - omega * t[i]; }
    rn = Math.sqrt(dot(r, r));
    if (rn <= tol * bn) { it++; break; }
    if (!omega) break;
    rho = rho1;
  }
  return { it, rel: rn / bn, converged: rn <= tol * bn * 1.0001 };
}

/**
 * The convection matrix C(w) = ρ∫N_a (w·∇N_b) dV on every velocity component (CSR with K's pattern). quad(e, cb)
 * calls cb(N, G, weight) at each quadrature point of element e (G: shape gradients, d per node).
 */
function convectionMatrix(K, nE, npe, d, nodesOf, quad, rho, w) {
  const C = cloneMatrix(K); C.val.fill(0);
  const m = d * npe, Ce = new Float64Array(m * m), ids = new Int32Array(npe), wq = new Float64Array(d);
  for (let e = 0; e < nE; e++) {
    nodesOf(e, ids);
    Ce.fill(0);
    quad(e, (N, G, wt) => {
      wq.fill(0);
      for (let a = 0; a < npe; a++) for (let c = 0; c < d; c++) wq[c] += N[a] * w[d * ids[a] + c];
      for (let b = 0; b < npe; b++) {
        let adv = 0; for (let c = 0; c < d; c++) adv += wq[c] * G[d * b + c];
        adv *= rho * wt;
        if (!adv) continue;
        for (let a = 0; a < npe; a++) { const k = N[a] * adv; for (let c = 0; c < d; c++) Ce[(d * a + c) * m + d * b + c] += k; }
      }
    });
    assemble(C, ids, npe, Ce);
  }
  return C;
}

// ───────────────────────── 2D

/**
 * 2D Stokes flow. input: { mesh (order 2), viscosity (Pa·s), density, velocities [{ tags, value: [vx|null, vy|null] }],
 * walls [{ tags }], pressures [{ tags, value (Pa) }], bodyForce [fx, fy] N/m³ }.
 */
export function stokes2d(input) {
  const { mesh, velocities = [], walls = [], pressures = [], bodyForce = null, transient = null, convection = false } = input;
  if (!mesh?.ok) return failFlow(mesh?.error ?? 'no-mesh');
  if (mesh.npe !== 6) return failFlow('needs-second-order', { mesh });
  const mu = (Number(input.viscosity) > 0 ? Number(input.viscosity) : 1e-3) * 1e-6;
  const { nn, ne, npe } = mesh, m = 2 * npe;
  const g = nodeGraph(nn, mesh.elements, npe), K = csrFromGraph(g, 2);
  const rule = TRI_RULE6, X = new Float64Array(2 * npe), N = new Float64Array(npe), dN = new Float64Array(2 * npe), G = new Float64Array(2 * npe);
  const Ke = new Float64Array(m * m), ids = new Int32Array(npe), f = new Float64Array(2 * nn), bRows = [], area = new Float64Array(ne);
  const mass = transient ? new Float64Array(2 * nn) : null, rhoT = transient ? ((Number(input.density) || 1000) * 1e-12) / Math.max(1e-12, Number(transient.dt) || 1) : 0;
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
    if (mass) lumpMass(mass, 2, ids, npe, rule, (q) => { triShape(npe, rule.points[q], N, dN); return rule.weights[q] * triGradients(npe, X, dN, G); }, N, V, rhoT);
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
  const init = transient ? initialState(transient, nn, 2, area, ne) : {};
  const history = [];
  const rho = (Number(input.density) || 1000) * 1e-12;
  const convect = convection ? (w) => convectionMatrix(K, ne, npe, 2, (e, out) => { for (let a = 0; a < npe; a++) out[a] = mesh.elements[npe * e + a]; }, (e, cb) => {
    for (let a = 0; a < npe; a++) { const id = mesh.elements[npe * e + a]; X[2 * a] = mesh.nodes[2 * id]; X[2 * a + 1] = mesh.nodes[2 * id + 1]; }
    for (let q = 0; q < rule.weights.length; q++) { triShape(npe, rule.points[q], N, dN); const wt = rule.weights[q] * triGradients(npe, X, dN, G); cb(N, G, wt); }
  }, rho, w) : null;
  const sol = augmentedSolve({ K, bRows, f, fixed, value, mu, scale: Lc, tolDiv: 1e-9, mass, steps: transient?.steps, ...init, convect, onStep: transient ? (uu, pp, k) => { let v = 0; for (let n = 0; n < nn; n++) v = Math.max(v, Math.hypot(uu[2 * n], uu[2 * n + 1])); history.push({ time: (k + 1) * transient.dt, maxVelocity: v }); } : null });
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
  const good = divRel < 1e-3 && (!convection || sol.picardConverged);
  return {
    ok: good, error: good ? null : 'not-converged', convection: Boolean(convection), picard: sol.picard ?? 0, mesh, velocity: u, pressure, speed, maxVelocity: vmax, maxVelocityAt: [mesh.nodes[2 * at], mesh.nodes[2 * at + 1]],
    flowRates, reynolds, divergence: divRel, iterations: sol.iterations, method: sol.method, history,
  };
}

// ───────────────────────── 3D

/**
 * 3D Stokes flow on the tetrahedral model. input: { bodies, mesh, viscosity, density, velocities [{ faceId, body?,
 * value }], walls [{ faceId, body? }], pressures [{ faceId, body?, value }], model? }.
 */
export function stokes3d(input) {
  const { bodies, velocities = [], walls = [], pressures = [], onProgress = null, transient = null, convection = false } = input;
  const model = input.model ?? buildModel(bodies, { ...(input.mesh ?? {}), order: 2 }, onProgress && ((x) => onProgress(0.3 * x, 'mesh')));
  if (!model.ok) return failFlow(model.error);
  if (model.order !== 2) return failFlow('needs-second-order', { model });
  const mu = (Number(input.viscosity) > 0 ? Number(input.viscosity) : 1e-3) * 1e-6;
  const { nn, ne, npe } = model, m = 3 * npe;
  const g = nodeGraph(nn, model.elements, npe), K = csrFromGraph(g, 3);
  const rule = GAUSS4, dNs = ruleDerivatives(2, rule), X = new Float64Array(3 * npe), G = new Float64Array(3 * npe), N = new Float64Array(npe);
  const Ke = new Float64Array(m * m), ids = new Int32Array(npe), f = new Float64Array(3 * nn), bRows = [], vol = new Float64Array(ne);
  const mass = transient ? new Float64Array(3 * nn) : null, rhoT = transient ? ((Number(input.density) || 1000) * 1e-12) / Math.max(1e-12, Number(transient.dt) || 1) : 0;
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
    if (mass) lumpMass(mass, 3, ids, npe, rule, (q) => { shapeValues(2, rule.points[q], N); return rule.weights[q] * gradients(npe, X, dNs[q], G); }, N, V, rhoT);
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
  const init = transient ? initialState(transient, nn, 3, vol, ne) : {};
  const history = [];
  const rho = (Number(input.density) || 1000) * 1e-12;
  const convect = convection ? (w) => convectionMatrix(K, ne, npe, 3, (e, out) => { for (let a = 0; a < npe; a++) out[a] = model.elements[npe * e + a]; }, (e, cb) => {
    elementX(model, e, X);
    for (let q = 0; q < rule.weights.length; q++) { shapeValues(2, rule.points[q], N); const wt = rule.weights[q] * gradients(npe, X, dNs[q], G); cb(N, G, wt); }
  }, rho, w) : null;
  const sol = augmentedSolve({ K, bRows, f, fixed, value, mu, scale: Lc, tolDiv: 1e-8, maxOuter: 30, mass, steps: transient?.steps, ...init, convect, onStep: transient ? (uu, pp, k) => { let v = 0; for (let n = 0; n < nn; n++) v = Math.max(v, Math.hypot(uu[3 * n], uu[3 * n + 1], uu[3 * n + 2])); history.push({ time: (k + 1) * transient.dt, maxVelocity: v }); onProgress?.(0.4 + (0.55 * (k + 1)) / transient.steps, 'solve'); } : null });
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
  const good = divRel < 1e-2 && (!convection || sol.picardConverged);
  return {
    ok: good, error: good ? null : 'not-converged', convection: Boolean(convection), picard: sol.picard ?? 0, model, nodes: model.nodes, velocity: u, pressure, speed, maxVelocity: vmax,
    maxVelocityAt: [model.nodes[3 * at], model.nodes[3 * at + 1], model.nodes[3 * at + 2]], flowRates, reynolds, divergence: divRel,
    iterations: sol.iterations, method: sol.method, elements: ne, nodeCount: nn, elementSize: model.size, history,
  };
}

/**
 * Adds an element's lumped mass (ρ/Δt · V shared like the consistent diagonal ∫N², which stays positive for
 * quadratic elements) to every component of its nodes.
 */
function lumpMass(mass, d, ids, npe, rule, weightAt, N, V, rhoT) {
  const diag = new Float64Array(npe);
  for (let q = 0; q < rule.weights.length; q++) { const w = weightAt(q); for (let a = 0; a < npe; a++) diag[a] += w * N[a] * N[a]; }
  let s = 0; for (let a = 0; a < npe; a++) s += diag[a];
  if (!(s > 0)) return;
  for (let a = 0; a < npe; a++) for (let c = 0; c < d; c++) mass[d * ids[a] + c] += (rhoT * V * diag[a]) / s;
}

/** The start of a transient flow: { u0 (uniform initial velocity, mm/s), p0 (per element, N/mm² from Pa) }. */
function initialState(transient, nn, d, size, ne) {
  const v = transient.initialVelocity ?? null, u0 = new Float64Array(d * nn);
  if (v) for (let n = 0; n < nn; n++) for (let c = 0; c < d; c++) u0[d * n + c] = Number(v[c]) || 0;
  const p0 = new Float64Array(ne);
  if (transient.initialPressure) p0.fill((Number(transient.initialPressure) || 0) * 1e-6);
  void size;
  return { u0, p0 };
}
