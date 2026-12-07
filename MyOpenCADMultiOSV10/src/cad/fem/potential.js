// Scalar potential fields on the tetrahedral model (no kernel, no DOM): electrostatics and steady current flow.
//
// Both solve −∇·(c ∇φ) = q with fixed potentials on faces (Dirichlet), a given total flux through faces
// (Neumann: a surface charge or a current fed in) and insulated faces elsewhere:
//   electrostatic  c = ε0·εr (F/mm), φ the electric potential (V), E = −∇φ (V/mm), D = εE; the charge on an electrode
//                  is its reaction (K φ − b over its nodes, C); the stored energy W = ½ φᵀKφ (J); with two potential
//                  levels the capacitance C = 2W / ΔV² (and |Q| / ΔV as a check)
//   current        c = σ (S/mm), J = σE (A/mm²), the current through an electrode its reaction (A), the Joule power
//                  P = φᵀKφ (W) and, between two levels, the resistance R = ΔV² / P (Ω); the Joule heat density σ|E|²
// Element matrices are the conduction matrices of elements.js (T4 / T10); the field is recovered at the nodes from
// the Gauss gradients. Units: mm, V, F, S, A, W, J.

import { buildModel, elementX, selectFaces, onFaceNodes, integrateFaces, recoverNodal, fieldMax, modelGraph } from './model.js';
import { conductionMatrix, ruleOf, ruleDerivatives, gradients } from './elements.js';
import { csrFromGraph, assemble, applyDirichlet, multiply, solveSystem, cloneMatrix } from './sparse.js';

export const EPS0 = 8.8541878128e-15;   // F/mm

const failed = (error, extra = {}) => ({ ok: false, error, potential: new Float64Array(0), field: new Float64Array(0), fieldMagnitude: new Float64Array(0), electrodes: [], ...extra });

/**
 * input: { physics: 'electrostatic' | 'current', bodies: [{ mesh, material: { eps (relative permittivity), sigma (S/m) } }],
 * mesh, model?, potentials: [{ faceId, body?, value (V), name? }], fluxes: [{ faceId, body?, value }] (a total charge in C,
 * or a current in A, fed in through the faces), volumeCharge: C/mm³ (electrostatic, uniform), tol, maxIter, onProgress, cancel }.
 * Returns { ok, error, model, potential (nn), field (3·nn, V/mm), fieldMagnitude (nn), flux (3·nn: D in C/mm² or J in A/mm²),
 * fluxMagnitude (nn), jouleHeat (nn, W/mm³, current only), electrodes: [{ name, value, charge | current }], energy (J) or power (W),
 * capacitance (F) | resistance (Ω) when two potential levels are set, maxField, maxFieldAt, min, max }.
 */
export function potentialStudy(input) {
  const { physics = 'electrostatic', bodies, mesh = {}, potentials = [], fluxes = [], volumeCharge = 0, tol = 1e-10, maxIter = 20000, onProgress = null, cancel = null, model: given = null } = input;
  if (!potentials.length) return failed('no-potential');
  const report = (f, st) => onProgress?.(Math.min(1, Math.max(0, f)), st);
  const model = given ?? buildModel(bodies, mesh, (f) => report(0.3 * f, 'mesh'));
  if (!model.ok) return failed(model.error);
  const current = physics === 'current';
  const coef = model.bodies.map((p, b) => {
    const m = bodies?.[b]?.material ?? p.material ?? {};
    // A vacuum permittivity of the analysis (F/m) replaces the constant (F/mm).
    const eps0 = Number(input.eps0) > 0 ? Number(input.eps0) * 1e-3 : EPS0;
    return current ? Math.max(1e-30, Number(m.sigma ?? 5.96e7)) * 1e-3 : eps0 * Math.max(1e-6, Number(m.eps ?? 1));
  });
  const nn = model.nn, npe = model.npe, graph = modelGraph(model), K = csrFromGraph(graph, 1), b = new Float64Array(nn);
  const rule = ruleOf(model.order), dNs = ruleDerivatives(model.order, rule), X = new Float64Array(3 * npe), G = new Float64Array(3 * npe);
  const Ke = new Float64Array(npe * npe), ids = new Int32Array(npe);
  for (let e = 0; e < model.ne; e++) {
    elementX(model, e, X);
    conductionMatrix(model.order, X, coef[model.elemBody[e]], Ke, dNs, G);
    for (let a = 0; a < npe; a++) ids[a] = model.elements[npe * e + a];
    assemble(K, ids, npe, Ke);
    if (!current && volumeCharge) {
      // ∫ ρ N_a dV (lumped by volume share: exact for the constant density with the shape integrals).
      let V = 0; for (let g = 0; g < rule.weights.length; g++) V += rule.weights[g] * gradients(npe, X, dNs[g], G);
      const share = model.order === 2 ? [-1, -1, -1, -1, 4, 4, 4, 4, 4, 4].map((x) => x / 20) : [0.25, 0.25, 0.25, 0.25];
      for (let a = 0; a < npe; a++) b[ids[a]] += volumeCharge * V * share[a];
    }
  }
  report(0.35, 'assemble');
  // Fluxes through faces: a total charge / current spread by area.
  const npf = model.faces.npf;
  for (const fl of fluxes) {
    const faces = selectFaces(model, fl.body != null ? { body: fl.body, faceId: fl.faceId } : fl.faceId);
    let A = 0; integrateFaces(model, faces, (nid, N, Av) => { A += Math.hypot(Av[0], Av[1], Av[2]); });
    if (!(A > 0)) continue;
    const q = Number(fl.value) / A;
    integrateFaces(model, faces, (nid, N, Av) => { const a = Math.hypot(Av[0], Av[1], Av[2]); for (let p = 0; p < npf; p++) b[nid[p]] += q * N[p] * a; });
  }
  const fixed = new Uint8Array(nn), value = new Float64Array(nn), owner = new Int32Array(nn).fill(-1);
  potentials.forEach((bc, i) => {
    for (const n of onFaceNodes(model, selectFaces(model, bc.body != null ? { body: bc.body, faceId: bc.faceId } : bc.faceId))) { fixed[n] = 1; value[n] = Number(bc.value) || 0; owner[n] = i; }
  });
  let nFixed = 0; for (let n = 0; n < nn; n++) nFixed += fixed[n];
  if (!nFixed) return failed('no-potential', { model });
  const Kref = cloneMatrix(K), A = cloneMatrix(K), rhs = Float64Array.from(b);
  applyDirichlet(A, fixed, value, rhs);
  const phi = new Float64Array(nn);
  let guess = 0; for (const p of potentials) guess += Number(p.value) || 0;
  phi.fill(guess / potentials.length);
  for (let n = 0; n < nn; n++) if (fixed[n]) phi[n] = value[n];
  const r = solveSystem(A, rhs, phi, { tol, maxIter, cancel, mask: fixed, onIter: (i, rel) => report(0.35 + 0.5 * Math.min(1, Math.log(1 / Math.max(rel, tol)) / Math.log(1 / tol)), 'solve') });
  if (cancel?.()) return failed('cancelled', { model });
  phi.set(r.x);
  // Electrode charges / currents: the reactions K φ − b at the fixed nodes.
  const Kp = multiply(Kref, phi, new Float64Array(nn));
  const electrodes = potentials.map((p, i) => ({ name: p.name ?? `${i + 1}`, value: Number(p.value) || 0, [current ? 'current' : 'charge']: 0 }));
  for (let n = 0; n < nn; n++) if (owner[n] >= 0) electrodes[owner[n]][current ? 'current' : 'charge'] += Kp[n] - b[n];
  let energy = 0; for (let n = 0; n < nn; n++) energy += phi[n] * Kp[n];
  energy *= current ? 1 : 0.5;             // current: the Joule power φᵀKφ; electrostatic: the energy ½ φᵀKφ
  // The field at the Gauss points, recovered at the nodes.
  const ng = rule.weights.length, gauss = new Float64Array(3 * ng * model.ne);
  for (let e = 0; e < model.ne; e++) {
    elementX(model, e, X);
    for (let g = 0; g < ng; g++) {
      gradients(npe, X, dNs[g], G);
      let gx = 0, gy = 0, gz = 0;
      for (let a = 0; a < npe; a++) { const v = phi[model.elements[npe * e + a]]; gx += G[3 * a] * v; gy += G[3 * a + 1] * v; gz += G[3 * a + 2] * v; }
      const o = 3 * (ng * e + g);
      gauss[o] = -gx; gauss[o + 1] = -gy; gauss[o + 2] = -gz;
    }
  }
  const field = recoverNodal(model, gauss, 3);
  const fieldMagnitude = new Float64Array(nn), flux = new Float64Array(3 * nn), fluxMagnitude = new Float64Array(nn), jouleHeat = current ? new Float64Array(nn) : null;
  for (let n = 0; n < nn; n++) {
    const c = coef[model.nodeBody[n]], ex = field[3 * n], ey = field[3 * n + 1], ez = field[3 * n + 2], m = Math.hypot(ex, ey, ez);
    fieldMagnitude[n] = m;
    flux[3 * n] = c * ex; flux[3 * n + 1] = c * ey; flux[3 * n + 2] = c * ez; fluxMagnitude[n] = c * m;
    if (jouleHeat) jouleHeat[n] = c * m * m;
  }
  const levels = [...new Set(potentials.map((p) => Number(p.value) || 0))];
  const dV = levels.length >= 2 ? Math.max(...levels) - Math.min(...levels) : 0;
  const out = {
    ok: r.converged !== false, error: r.converged === false ? 'not-converged' : null, physics, model, potential: phi, field, fieldMagnitude, flux, fluxMagnitude, jouleHeat,
    electrodes, iterations: r.it ?? 0, nodeCount: nn, elements: model.ne, elementSize: model.size, quality: model.quality,
  };
  let lo = Infinity, hi = -Infinity; for (let n = 0; n < nn; n++) { lo = Math.min(lo, phi[n]); hi = Math.max(hi, phi[n]); }
  out.min = lo; out.max = hi;
  const fm = fieldMax(model, fieldMagnitude, 1);
  out.maxField = fm.value; out.maxFieldAt = fm.at;
  if (current) { out.power = energy; if (dV > 0) out.resistance = (dV * dV) / Math.max(1e-300, energy); }
  else { out.energy = energy; if (dV > 0) out.capacitance = (2 * energy) / (dV * dV); }
  report(1, 'done');
  return out;
}
