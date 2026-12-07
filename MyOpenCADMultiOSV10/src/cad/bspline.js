// B-splines by control points for the sketcher: evaluation (de Boor), knot insertion (Boehm), Bézier pieces
// (what is drawn and built), degree change and knot multiplicity change (exact where the shape allows it,
// least squares otherwise). Plain numbers: points are [x, y]; a spline is { ctrl, knots, degree }. Every tool here
// works in any dimension, so a weighted (rational) spline goes through them in homogeneous form [x·w, y·w, w]
// (homogeneousOf / fromHomogeneous): knot insertion and Bézier extraction stay exact for it.
//
// A sketch B-spline entity: { type: 'spline', pts: [ids], bspline: { degree, knots?, periodic?, weights? } }; weights
// (one per control point, the closing id of a periodic spline not counted) are left out while all are 1. A clamped
// open spline has knots with the ends repeated degree + 1 times (the curve starts and ends on its first and last
// control point). A periodic spline keeps pts closed (the first id again at the end) and uniform knots.

const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** Uniform clamped knots for n control points of degree p: [0 ×(p+1), 1, 2, …, n−p ×(p+1)]. */
export function clampedKnots(n, p) {
  const inner = n - p - 1;
  return [...Array(p + 1).fill(0), ...Array.from({ length: Math.max(0, inner) }, (_, i) => i + 1), ...Array(p + 1).fill(inner + 1)];
}

/** The open (unwrapped) form of a periodic spline: control points with the first p appended, uniform knots. */
export function unwrapPeriodic(ctrl, p) {
  const ext = [...ctrl, ...ctrl.slice(0, p)];
  const knots = Array.from({ length: ext.length + p + 1 }, (_, i) => i);
  return { ctrl: ext, knots, degree: p };
}

/** A sketch B-spline's spline { ctrl, knots, degree } from its control points (pts as [x, y]; dim 3 keeps [x, y, w]). */
export function splineOf(points, def, dim = 2) {
  const p = Math.max(1, Math.round(Number(def?.degree) || 3));
  if (def?.periodic) {
    // pts of a periodic spline end with the first id again: the control points are all but the last.
    const ctrl = points.slice(0, -1);
    return unwrapPeriodic(ctrl, Math.min(p, Math.max(1, ctrl.length - 1)));
  }
  const deg = Math.min(p, points.length - 1);
  const knots = Array.isArray(def?.knots) && def.knots.length === points.length + deg + 1 ? def.knots.slice() : clampedKnots(points.length, deg);
  return { ctrl: points.map((q) => q.slice(0, dim)), knots, degree: deg };
}

/** The weights of a sketch B-spline's control points (n of them; 1 where none is stored). */
export function weightsOf(def, n) {
  const w = Array.isArray(def?.weights) ? def.weights : [];
  return Array.from({ length: n }, (_, i) => (Number.isFinite(Number(w[i])) && Number(w[i]) > 0 ? Number(w[i]) : 1));
}

/** Whether a sketch B-spline has a weight other than 1 (a rational curve). */
export const isRational = (def) => Array.isArray(def?.weights) && def.weights.some((w) => Number.isFinite(Number(w)) && Math.abs(Number(w) - 1) > 1e-12);

/** A sketch B-spline in homogeneous form: the spline of splineOf with control points [x·w, y·w, w]. */
export function homogeneousOf(points, def) {
  const n = def?.periodic ? points.length - 1 : points.length;
  const w = weightsOf(def, n);
  const lifted = points.map((q, i) => { const k = def?.periodic && i === points.length - 1 ? 0 : i; return [q[0] * w[k], q[1] * w[k], w[k]]; });
  return splineOf(lifted, def, 3);
}

/** A homogeneous spline back to points and weights: { spline: { ctrl: [[x, y]], knots, degree }, weights }. */
export function fromHomogeneous(s) {
  return { spline: { ctrl: s.ctrl.map((q) => [q[0] / q[2], q[1] / q[2]]), knots: s.knots.slice(), degree: s.degree }, weights: s.ctrl.map((q) => q[2]) };
}

/** The exact rational Bézier pieces of a sketch B-spline: [{ P: [[x, y]], w: [w] }] (all w 1 when it is polynomial). */
export function rationalPieces(points, def) {
  return toBeziers(homogeneousOf(points, def)).map((b) => ({ P: b.map((q) => [q[0] / q[2], q[1] / q[2]]), w: b.map((q) => q[2]) }));
}

/** A point of a homogeneous spline at u (projected back to [x, y]). */
export function evaluateRational(s, u) {
  const q = evaluate(s, u);
  return [q[0] / q[2], q[1] / q[2]];
}

/** The domain [a, b] of a spline. */
export const domainOf = ({ knots, degree }) => [knots[degree], knots[knots.length - 1 - degree]];

/** The span index k with knots[k] <= u < knots[k+1] (the last non-empty span at the domain's end). */
export function findSpan({ knots, degree, ctrl }, u) {
  const n = ctrl.length - 1;
  if (u >= knots[n + 1]) { let k = n; while (k > degree && knots[k] >= knots[n + 1]) k--; return k; }
  let k = degree;
  while (k < n && knots[k + 1] <= u) k++;
  return k;
}

/** A point of the spline at parameter u (de Boor). */
export function evaluate(s, u) {
  const { ctrl, knots, degree: p } = s;
  const k = findSpan(s, u);
  const d = [];
  for (let j = 0; j <= p; j++) d.push(ctrl[j + k - p].slice());
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const i = j + k - p;
      const den = knots[i + p - r + 1] - knots[i];
      const a = den ? (u - knots[i]) / den : 0;
      d[j] = lerp(d[j - 1], d[j], a);
    }
  }
  return d[p];
}

/** The spline with knot u inserted once (Boehm): the same curve, one more control point. */
export function insertKnot(s, u) {
  const { ctrl, knots, degree: p } = s;
  const k = findSpan(s, u);
  const out = [];
  for (let i = 0; i <= k - p; i++) out.push(ctrl[i].slice());
  for (let i = k - p + 1; i <= k; i++) {
    const den = knots[i + p] - knots[i];
    const a = den ? (u - knots[i]) / den : 0;
    out.push(lerp(ctrl[i - 1], ctrl[i], a));
  }
  for (let i = k; i < ctrl.length; i++) out.push(ctrl[i].slice());
  const nk = [...knots.slice(0, k + 1), u, ...knots.slice(k + 1)];
  return { ctrl: out, knots: nk, degree: p };
}

/** How many times the value u is in the knot vector. */
export const multiplicity = (knots, u, tol = 1e-12) => knots.filter((k) => Math.abs(k - u) <= tol).length;

/** The distinct knots with their multiplicities: [{ u, m }]. */
export function knotList(knots, tol = 1e-12) {
  const out = [];
  for (const k of knots) { const last = out.at(-1); if (last && Math.abs(last.u - k) <= tol) last.m++; else out.push({ u: k, m: 1 }); }
  return out;
}

/** The exact Bézier pieces of the spline (control polygons of degree p), in order. */
export function toBeziers(spline) {
  let s = { ctrl: spline.ctrl.map((q) => q.slice()), knots: spline.knots.slice(), degree: spline.degree };
  const p = s.degree;
  const [a, b] = domainOf(s);
  const values = [...new Set(s.knots.filter((u) => u >= a - 1e-12 && u <= b + 1e-12))];
  for (const u of values) {
    let guard = 0;
    while (multiplicity(s.knots, u) < p && guard++ < p + 2) s = insertKnot(s, u);
  }
  const out = [];
  for (let k = p; k < s.ctrl.length; k++) {
    if (!(s.knots[k + 1] > s.knots[k] + 1e-12)) continue;
    if (s.knots[k] < a - 1e-12 || s.knots[k + 1] > b + 1e-12) continue;
    out.push(s.ctrl.slice(k - p, k + 1));
  }
  return out;
}

/** The B-spline basis functions N(i, p)(u) for every control point (Cox–de Boor, right-closed at the domain end). */
export function basis(s, u) {
  const { knots, degree: p, ctrl } = s;
  const n = ctrl.length;
  const [, b] = domainOf(s);
  let N = Array.from({ length: knots.length - 1 }, (_, i) => {
    if (u >= b) return knots[i] < b && knots[i + 1] >= b ? 1 : 0;
    return knots[i] <= u && u < knots[i + 1] ? 1 : 0;
  });
  // At the end only the last non-empty span counts.
  if (u >= b) { const last = N.lastIndexOf(1); N = N.map((v, i) => (i === last ? 1 : 0)); }
  for (let q = 1; q <= p; q++) {
    const next = [];
    for (let i = 0; i < knots.length - 1 - q; i++) {
      const d1 = knots[i + q] - knots[i]; const d2 = knots[i + q + 1] - knots[i + 1];
      next.push((d1 ? ((u - knots[i]) / d1) * N[i] : 0) + (d2 ? ((knots[i + q + 1] - u) / d2) * N[i + 1] : 0));
    }
    N = next;
  }
  return N.slice(0, n);
}

/** Greville abscissae (where collocation is well posed). */
export const greville = ({ knots, degree: p, ctrl }) => ctrl.map((_, i) => { let s = 0; for (let j = 1; j <= p; j++) s += knots[i + j]; return s / p; });

/** Solves A x = b (small dense, partial pivoting); b is a list of points (any dimension). */
function solve(A, B) {
  const n = A.length;
  const dim = B[0]?.length ?? 2;
  const M = A.map((row, i) => [...row, ...B[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c];
    if (Math.abs(d) < 1e-14) throw new Error('singular');
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      if (f) for (let k = c; k < n + dim; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row.slice(n).map((v) => v / M[i][i]));
}

/**
 * The spline in another space (knots, degree) closest to `source`: collocation at the target's Greville points,
 * least squares over extra samples when asked. Exact when the source lies in the target space (degree elevation).
 */
export function refit(source, knots, degree, { samples = 0 } = {}) {
  const n = knots.length - degree - 1;
  const target = { ctrl: Array(n).fill(source.ctrl[0].map(() => 0)), knots, degree };
  const [a0, b0] = domainOf(source);
  const [a1, b1] = domainOf(target);
  const map = (u) => a0 + ((u - a1) / ((b1 - a1) || 1)) * (b0 - a0);
  let us = greville(target);
  if (samples > n) us = Array.from({ length: samples }, (_, i) => a1 + ((b1 - a1) * i) / (samples - 1));
  const rows = us.map((u) => basis(target, u));
  const rhs = us.map((u) => evaluate(source, map(u)));
  let A = rows; let B = rhs;
  if (us.length > n) {
    // Normal equations, the ends held exactly by weighting them heavily.
    const w = us.map((_, i) => (i === 0 || i === us.length - 1 ? 1e6 : 1));
    A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => rows.reduce((s, r, k) => s + w[k] * r[i] * r[j], 0)));
    B = Array.from({ length: n }, (_, i) => rhs[0].map((_, d) => rows.reduce((s, r, k) => s + w[k] * r[i] * rhs[k][d], 0)));
  }
  return { ctrl: solve(A, B), knots, degree };
}

/** The same curve one degree higher (every knot's multiplicity + 1, so the smoothness is kept): exact. */
export function elevateDegree(s) {
  const knots = knotList(s.knots).flatMap(({ u, m }) => Array(m + 1).fill(u));
  return refit(s, knots, s.degree + 1);
}

/** A curve one degree lower (approximation; the ends stay). */
export function reduceDegree(s) {
  if (s.degree <= 1) return s;
  const list = knotList(s.knots);
  const knots = list.flatMap(({ u, m }, i) => Array(Math.max(1, i === 0 || i === list.length - 1 ? s.degree : Math.min(m, s.degree - 1))).fill(u));
  return refit(s, knots, s.degree - 1, { samples: Math.max(24, s.ctrl.length * 6) });
}

/** The knot u's multiplicity raised by one (exact: knot insertion) or lowered by one (least squares). */
export function changeMultiplicity(s, u, delta) {
  const m = multiplicity(s.knots, u, 1e-9);
  const [a, b] = domainOf(s);
  if (u <= a + 1e-9 || u >= b - 1e-9) return s;
  if (delta > 0) return m >= s.degree ? s : insertKnot(s, u);
  if (m <= 0) return s;
  const i = s.knots.findIndex((k) => Math.abs(k - u) <= 1e-9);
  const knots = [...s.knots.slice(0, i), ...s.knots.slice(i + 1)];
  return refit(s, knots, s.degree, { samples: Math.max(24, s.ctrl.length * 6) });
}

/** Points along the spline (for drawing and tests). */
export function sample(s, n = 64) {
  const [a, b] = domainOf(s);
  return Array.from({ length: n + 1 }, (_, i) => evaluate(s, a + ((b - a) * i) / n));
}

/** The largest distance between two splines over their domains (mapped onto each other). */
export function deviation(s1, s2, n = 64) {
  const [a1, b1] = domainOf(s1); const [a2, b2] = domainOf(s2);
  let worst = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = evaluate(s1, a1 + (b1 - a1) * t); const q = evaluate(s2, a2 + (b2 - a2) * t);
    worst = Math.max(worst, Math.hypot(p[0] - q[0], p[1] - q[1]));
  }
  return worst;
}

/** Interpolating cubic Bézier pieces of a Catmull-Rom spline converted to a clamped cubic B-spline (C1, exact). */
export function fromBeziers(pieces) {
  if (!pieces.length) return null;
  const p = pieces[0].length - 1;
  const ctrl = [pieces[0][0].slice()];
  for (const b of pieces) for (let i = 1; i <= p; i++) ctrl.push(b[i].slice());
  const knots = [...Array(p + 1).fill(0)];
  for (let i = 1; i < pieces.length; i++) knots.push(...Array(p).fill(i));
  knots.push(...Array(p + 1).fill(pieces.length));
  return { ctrl, knots, degree: p };
}
