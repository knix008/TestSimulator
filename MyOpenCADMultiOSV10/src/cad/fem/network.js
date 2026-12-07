// One-dimensional fluid networks (pipes, bends, orifices, valves, nozzles between junctions) with given pressures or
// flow rates at their ends: the steady incompressible flow of each section and the pressure at each junction.
//
// A section between junctions a and b loses Δp = p_a − p_b = (f L/D + ΣK) · ρ v|v| / 2 with v = Q / A (Darcy–
// Weisbach; f = 64/Re in laminar flow, Re < 2300, else the Haaland formula with the wall roughness; minor losses K:
// bend, orifice, valve, nozzle, entrance, exit by their geometry). Junctions conserve mass. Solved by successive
// linearisation: each section's conductance Q/Δp from the last flow, the junction pressures from the linear system,
// with under-relaxation, until the flows settle.
//
// Units: lengths mm (converted to m), pressures Pa, flow rates m³/s (also reported in L/min), density kg/m³,
// viscosity Pa·s.

const g = 9.81;

/** Minor-loss coefficient of a section kind (the pipe itself has none). */
export function lossCoefficient(s) {
  const D = Math.max(1e-9, Number(s.diameter) || 1);
  switch (s.kind) {
    case 'Bend': { const R = Math.max(D / 2, Number(s.bendRadius) || D), ang = (Number(s.bendAngle) || 90) / 90; return ang * (0.131 + 1.847 * (D / (2 * R)) ** 3.5); }
    case 'Orifice': { const d = Math.min(D * 0.999, Math.max(1e-9, Number(s.orificeDiameter) || D / 2)), beta = d / D, Cd = Number(s.dischargeCoefficient) || 0.61; return ((1 - beta ** 4) / (Cd * Cd)) / beta ** 4; }
    case 'Valve': { const open = Math.min(1, Math.max(0.01, Number(s.opening) ?? 1)); return (Number(s.valveK) || 0.2) / (open * open); }
    case 'Nozzle': { const d = Math.min(D, Math.max(1e-9, Number(s.orificeDiameter) || D / 2)); return (D / d) ** 4 - 1; }
    case 'Entrance': return 0.5;
    case 'Exit': return 1;
    default: return Number(s.extraK) || 0;
  }
}

/** Darcy friction factor at a Reynolds number (relative roughness e/D). */
export function frictionFactor(Re, rel = 0) {
  if (!(Re > 0)) return 0;
  if (Re < 2300) return 64 / Re;
  const x = -1.8 * Math.log10((rel / 3.7) ** 1.11 + 6.9 / Re);
  return 1 / (x * x);
}

/**
 * input: { junctions: [[x, y, z] (mm)], sections: [{ a, b, kind: 'Pipe' | 'Bend' | 'Orifice' | 'Valve' | 'Nozzle' |
 * 'Entrance' | 'Exit', diameter (mm), length (mm, default the distance between the junctions), roughness (mm),
 * bendRadius, bendAngle, orificeDiameter, dischargeCoefficient, opening (0–1), valveK, extraK, name }],
 * boundaries: [{ junction, pressure (Pa) } | { junction, flow (m³/s, into the network) }], fluid: { density,
 * viscosity }, gravity: [gx, gy, gz] (m/s², optional: hydrostatic head along the sections) }.
 * Returns { ok, error, pressures (Pa per junction), flows (m³/s per section, a → b), velocities (m/s), reynolds,
 * losses (Pa), iterations, residual }.
 */
export function solveNetwork(input) {
  const J = input.junctions ?? [], S = input.sections ?? [], B = input.boundaries ?? [];
  const rho = Number(input.fluid?.density) > 0 ? Number(input.fluid.density) : 1000;
  const mu = Number(input.fluid?.viscosity) > 0 ? Number(input.fluid.viscosity) : 1e-3;
  const nj = J.length;
  const fail = (error) => ({ ok: false, error, pressures: new Array(nj).fill(0), flows: S.map(() => 0), velocities: S.map(() => 0), reynolds: S.map(() => 0), losses: S.map(() => 0), iterations: 0 });
  if (!nj || !S.length) return fail('empty');
  if (!B.some((b) => b.pressure != null && Number.isFinite(Number(b.pressure)))) return fail('no-pressure');
  const grav = input.gravity ?? null;
  const sec = S.map((s) => {
    const pa = J[s.a], pb = J[s.b];
    const dist = Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
    const D = Math.max(1e-6, Number(s.diameter) || 10) * 1e-3, L = (Number(s.length) > 0 ? Number(s.length) : dist) * 1e-3;
    const head = grav ? rho * ((pb[0] - pa[0]) * grav[0] + (pb[1] - pa[1]) * grav[1] + (pb[2] - pa[2]) * grav[2]) * 1e-3 : 0;   // p_b − p_a from gravity alone
    return { ...s, D, L, A: (Math.PI * D * D) / 4, K: lossCoefficient(s), rel: (Number(s.roughness) || 0.0015) * 1e-3 / D, head };
  });
  const fixedP = new Map(), inflow = new Float64Array(nj);
  for (const b of B) {
    if (b.junction == null || b.junction < 0 || b.junction >= nj) continue;
    if (b.pressure != null && Number.isFinite(Number(b.pressure))) fixedP.set(b.junction, Number(b.pressure));
    else if (b.flow != null) inflow[b.junction] += Number(b.flow) || 0;
  }
  // Loss Δp_loss(Q) and its secant conductance.
  const lossOf = (s, Q) => {
    const v = Q / s.A, Re = (rho * Math.abs(v) * s.D) / mu;
    const f = s.kind === 'Pipe' || s.kind === 'Bend' || !s.kind ? frictionFactor(Re, s.rel) : 0;
    const laminarK = Re > 0 && Re < 2300 ? 0 : 0;
    void laminarK;
    return { dp: (f * (s.L / s.D) + s.K) * 0.5 * rho * v * Math.abs(v), v, Re, f };
  };
  // Start from laminar (Hagen–Poiseuille) conductances: Q = π D⁴ Δp / (128 μ L).
  const cond = sec.map((s) => (Math.PI * s.D ** 4) / (128 * mu * Math.max(s.L, s.D)));
  let Q = sec.map(() => 0), p = new Float64Array(nj), it = 0, change = Infinity;
  for (; it < 300 && change > 1e-9; it++) {
    // Linear system for the free junction pressures: Σ_sections c (p_a − p_b + head) = inflow.
    const free = [...Array(nj).keys()].filter((j) => !fixedP.has(j)), idx = new Map(free.map((j, i) => [j, i])), n = free.length;
    const A = Array.from({ length: n }, () => new Float64Array(n)), rhs = new Float64Array(n);
    for (let i = 0; i < n; i++) rhs[i] = inflow[free[i]];
    sec.forEach((s, k) => {
      const c = cond[k];
      // Flow a → b: c (p_a − p_b − head)
      for (const [j, sg] of [[s.a, 1], [s.b, -1]]) {
        if (!idx.has(j)) continue;
        const r = idx.get(j);
        // Outflow from j through this section: sg·c(p_a − p_b − head)
        if (idx.has(s.a)) A[r][idx.get(s.a)] += sg * c; else rhs[r] -= sg * c * fixedP.get(s.a);
        if (idx.has(s.b)) A[r][idx.get(s.b)] -= sg * c; else rhs[r] += sg * c * fixedP.get(s.b);
        rhs[r] += sg * c * s.head;
      }
    });
    const x = solveDense(A, rhs);
    if (!x) return fail('singular');
    for (const [j, v] of fixedP) p[j] = v;
    free.forEach((j, i) => { p[j] = x[i]; });
    change = 0;
    let scale = 0;
    const next = sec.map((s, k) => {
      const dp = p[s.a] - p[s.b] - s.head;
      // The flow whose loss matches dp (bisection-free: Newton on Q from the last value).
      let q = Q[k] || cond[k] * dp;
      for (let n2 = 0; n2 < 30; n2++) {
        const L1 = lossOf(s, q), h = Math.max(1e-12, Math.abs(q) * 1e-6 + 1e-15);
        const d = (lossOf(s, q + h).dp - L1.dp) / h || 1e-30;
        const step = (L1.dp - dp) / d;
        q -= step;
        if (Math.abs(step) < 1e-14 + 1e-10 * Math.abs(q)) break;
      }
      return q;
    });
    next.forEach((q, k) => { change = Math.max(change, Math.abs(q - Q[k])); scale = Math.max(scale, Math.abs(q)); });
    change /= Math.max(1e-30, scale);
    Q = next.map((q, k) => (it ? 0.6 * q + 0.4 * Q[k] : q));
    sec.forEach((s, k) => { const dp = p[s.a] - p[s.b] - s.head; cond[k] = Math.abs(dp) > 1e-12 ? Math.max(1e-30, Q[k] / dp) : cond[k]; });
  }
  const res = sec.map((s, k) => lossOf(s, Q[k]));
  // Mass balance residual at the free junctions.
  const bal = new Float64Array(nj);
  sec.forEach((s, k) => { bal[s.a] -= Q[k]; bal[s.b] += Q[k]; });
  let residual = 0, qmax = 0;
  for (let j = 0; j < nj; j++) if (!fixedP.has(j)) residual = Math.max(residual, Math.abs(bal[j] + inflow[j]));
  for (const q of Q) qmax = Math.max(qmax, Math.abs(q));
  const ok = residual <= 1e-6 * Math.max(qmax, 1e-12) + 1e-14;
  return { ok, error: ok ? null : 'not-converged', pressures: Array.from(p), flows: Q, velocities: res.map((r) => r.v), reynolds: res.map((r) => r.Re), friction: res.map((r) => r.f), losses: res.map((r) => r.dp), iterations: it, residual, gravity: g };
}

/** Gaussian elimination with partial pivoting (small dense systems); null when singular. */
export function solveDense(A, b) {
  const n = b.length, M = A.map((r) => Float64Array.from(r)), x = Float64Array.from(b);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-300) return null;
    if (piv !== c) { [M[piv], M[c]] = [M[c], M[piv]]; [x[piv], x[c]] = [x[c], x[piv]]; }
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; if (!f) continue; for (let k = c; k < n; k++) M[r][k] -= f * M[c][k]; x[r] -= f * x[c]; }
  }
  for (let r = n - 1; r >= 0; r--) { let s = x[r]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}
