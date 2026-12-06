// Reverse engineering math: least-squares fits of planes, spheres, cylinders and cones to points (an algebraic
// start refined by Levenberg–Marquardt on the true distances), B-spline height surfaces approximating points over
// their best plane, and a small 2D Delaunay triangulation for surface reconstruction of scan patches.
// Plain numbers only (no kernel): the workbench turns the fits into shapes.

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export { sub, add, mul, dot, cross, len, unit };

/** Two unit vectors square to a and to each other. */
export const basis = (a) => { const u = unit(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0])); return [u, cross(a, u)]; };

/** Solves A x = b (small dense, partial pivoting); null when singular. */
export function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[piv][i])) piv = k;
    if (Math.abs(M[piv][i]) < 1e-300) return null;
    [M[i], M[piv]] = [M[piv], M[i]];
    for (let k = i + 1; k < n; k++) { const f = M[k][i] / M[i][i]; if (f) for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j]; }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
  return x.every(Number.isFinite) ? x : null;
}

/** Linear least squares: rows of a design matrix and their targets → coefficients. */
function leastSquares(rows, targets, ridge = 0) {
  const n = rows[0].length;
  const A = Array.from({ length: n }, () => new Array(n).fill(0)); const b = new Array(n).fill(0);
  rows.forEach((r, k) => { for (let i = 0; i < n; i++) { b[i] += r[i] * targets[k]; for (let j = 0; j < n; j++) A[i][j] += r[i] * r[j]; } });
  if (ridge) for (let i = 0; i < n; i++) A[i][i] += ridge;
  return solve(A, b);
}

/** Eigen decomposition of a symmetric 3×3 (Jacobi): values ascending, vectors as arrays. */
export function eig3(A) {
  const a = [A[0].slice(), A[1].slice(), A[2].slice()]; const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let s = 0; s < 60; s++) {
    const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
    if (off < 1e-30) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]); const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)); const c = 1 / Math.sqrt(t * t + 1); const sn = t * c;
      for (let k = 0; k < 3; k++) { const kp = a[k][p]; const kq = a[k][q]; a[k][p] = c * kp - sn * kq; a[k][q] = sn * kp + c * kq; }
      for (let k = 0; k < 3; k++) { const pk = a[p][k]; const qk = a[q][k]; a[p][k] = c * pk - sn * qk; a[q][k] = sn * pk + c * qk; }
      for (let k = 0; k < 3; k++) { const kp = v[k][p]; const kq = v[k][q]; v[k][p] = c * kp - sn * kq; v[k][q] = sn * kp + c * kq; }
    }
  }
  const idx = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return { values: idx.map((i) => a[i][i]), vectors: idx.map((i) => [v[0][i], v[1][i], v[2][i]]) };
}

const centroid = (pts) => mul(pts.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / Math.max(1, pts.length));
function covariance(pts, c) {
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) { const d = sub(p, c); for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) C[r][s] += d[r] * d[s]; }
  return C;
}

/** Residual statistics: rms, largest absolute, mean absolute. */
export function stats(res) {
  let sq = 0; let mx = 0; let ab = 0;
  for (const r of res) { sq += r * r; mx = Math.max(mx, Math.abs(r)); ab += Math.abs(r); }
  return { rms: Math.sqrt(sq / Math.max(1, res.length)), max: mx, mean: ab / Math.max(1, res.length) };
}

/** Levenberg–Marquardt on residuals(params) → array (numeric Jacobian). */
export function levenberg(residuals, x0, { iterations = 60, tol = 1e-12 } = {}) {
  let x = x0.slice(); let r = residuals(x); let cost = r.reduce((s, v) => s + v * v, 0);
  let lambda = 1e-3;
  const n = x.length;
  for (let it = 0; it < iterations; it++) {
    const J = [];
    for (let j = 0; j < n; j++) {
      const h = 1e-6 * Math.max(1, Math.abs(x[j]));
      const xp = x.slice(); xp[j] += h;
      const rp = residuals(xp);
      J.push(rp.map((v, k) => (v - r[k]) / h));
    }
    const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => { let s = 0; for (let k = 0; k < r.length; k++) s += J[i][k] * J[j][k]; return s; }));
    const g = Array.from({ length: n }, (_, i) => { let s = 0; for (let k = 0; k < r.length; k++) s += J[i][k] * r[k]; return -s; });
    let improved = false;
    for (let tries = 0; tries < 10; tries++) {
      const Ad = A.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lambda) + 1e-12 : v)));
      const d = solve(Ad, g);
      if (!d) { lambda *= 10; continue; }
      const xn = x.map((v, i) => v + d[i]);
      const rn = residuals(xn);
      const cn = rn.reduce((s, v) => s + v * v, 0);
      if (Number.isFinite(cn) && cn < cost) {
        const rel = (cost - cn) / Math.max(cost, 1e-300);
        x = xn; r = rn; cost = cn; lambda = Math.max(1e-9, lambda / 3); improved = true;
        if (rel < tol) return { x, cost };
        break;
      }
      lambda *= 10;
    }
    if (!improved) break;
  }
  return { x, cost };
}

/** At most `max` points, evenly picked. */
export function thin(pts, max = 4000) {
  if (pts.length <= max) return pts;
  const out = []; const step = pts.length / max;
  for (let i = 0; i < max; i++) out.push(pts[Math.floor(i * step)]);
  return out;
}

const dirOf = (th, ph) => [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
const anglesOf = (d) => { const u = unit(d); return [Math.acos(Math.max(-1, Math.min(1, u[2]))), Math.atan2(u[1], u[0])]; };

/** Directions spread over a half sphere (plus the given ones). */
function candidateAxes(extra = [], n = 160) {
  const out = extra.map(unit);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) { const z = 1 - i / (n - 1); const r = Math.sqrt(Math.max(0, 1 - z * z)); const t = golden * i; out.push([r * Math.cos(t), r * Math.sin(t), z]); }
  return out;
}

// ───────────────────────── fits

/** Plane: { kind, origin (the centroid), normal, rms, max, residuals }. */
export function fitPlane(points) {
  if (points.length < 3) throw new Error('fit: 3 points needed');
  const c = centroid(points);
  const n = unit(eig3(covariance(points, c)).vectors[0]);
  const res = points.map((p) => dot(sub(p, c), n));
  return { kind: 'plane', origin: c, normal: n, ...stats(res), count: points.length };
}

/** Kåsa circle of 2D points: { cx, cy, r }. */
export function fitCircle2(q) {
  const x = leastSquares(q.map(([u, v]) => [2 * u, 2 * v, 1]), q.map(([u, v]) => u * u + v * v));
  if (!x) return null;
  const r2 = x[2] + x[0] * x[0] + x[1] * x[1];
  return r2 > 0 ? { cx: x[0], cy: x[1], r: Math.sqrt(r2) } : null;
}

/** Sphere: { kind, center, radius, rms, max }. */
export function fitSphere(points) {
  if (points.length < 4) throw new Error('fit: 4 points needed');
  const s = thin(points);
  const a = leastSquares(s.map((p) => [2 * p[0], 2 * p[1], 2 * p[2], 1]), s.map((p) => dot(p, p)));
  if (!a) throw new Error('fit: degenerate points');
  const c0 = [a[0], a[1], a[2]];
  const r0 = Math.sqrt(Math.max(1e-12, a[3] + dot(c0, c0)));
  const { x } = levenberg((v) => s.map((p) => len(sub(p, [v[0], v[1], v[2]])) - v[3]), [...c0, r0]);
  const center = [x[0], x[1], x[2]]; const radius = Math.abs(x[3]);
  return { kind: 'sphere', center, radius, ...stats(points.map((p) => len(sub(p, center)) - radius)), count: points.length };
}

const lineDistance = (p, base, d) => { const w = sub(p, base); return len(sub(w, mul(d, dot(w, d)))); };

/** Cylinder: { kind, base (on the axis, at the points' first end), axis, radius, length, rms, max }. */
export function fitCylinder(points) {
  if (points.length < 6) throw new Error('fit: 6 points needed');
  const s = thin(points, 2500);
  const c = centroid(s);
  const pca = eig3(covariance(s, c)).vectors;
  // The best axis among many directions: the one whose cross-section is most nearly a circle.
  let best = null;
  const quick = thin(s, 600);
  for (const d of candidateAxes(pca)) {
    const [u, v] = basis(d);
    const circ = fitCircle2(quick.map((p) => [dot(p, u), dot(p, v)]));
    if (!circ) continue;
    const base = add(mul(u, circ.cx), mul(v, circ.cy));
    let sq = 0; for (const p of quick) { const e = lineDistance(p, base, d) - circ.r; sq += e * e; }
    if (!best || sq < best.sq) best = { sq, d, base, r: circ.r };
  }
  if (!best) throw new Error('fit: no cylinder');
  const [th0, ph0] = anglesOf(best.d);
  const res = (v) => { const d = dirOf(v[3], v[4]); return s.map((p) => lineDistance(p, [v[0], v[1], v[2]], d) - v[5]); };
  const { x } = levenberg(res, [...best.base, th0, ph0, best.r]);
  const axis = unit(dirOf(x[3], x[4]));
  let base = [x[0], x[1], x[2]];
  const ts = points.map((p) => dot(sub(p, base), axis));
  const t0 = Math.min(...ts); const t1 = Math.max(...ts);
  base = add(base, mul(axis, t0));
  const radius = Math.abs(x[5]);
  return { kind: 'cylinder', base, axis, radius, length: t1 - t0, ...stats(points.map((p) => lineDistance(p, base, axis) - radius)), count: points.length };
}

/** Signed distance from a cone (apex, unit axis, half angle in radians) — exact for points on the near side. */
function coneDistance(p, apex, d, alpha) {
  const w = sub(p, apex); const t = dot(w, d); const rho = len(sub(w, mul(d, t)));
  return rho * Math.cos(alpha) - t * Math.sin(alpha);
}

/** Cone: { kind, apex, axis (from the apex into the points), angle (half angle, degrees), radius1/2 at the ends, base, length, rms, max }. */
export function fitCone(points) {
  if (points.length < 8) throw new Error('fit: 8 points needed');
  const s = thin(points, 2500);
  const c = centroid(s);
  const pca = eig3(covariance(s, c)).vectors;
  const quick = thin(s, 600);
  let best = null;
  for (const d0 of candidateAxes(pca)) {
    const [u, v] = basis(d0);
    // u² + v² = 2a·u + 2b·v + c0 + c1·t + c2·t²  (radius r0 + k·t along the axis).
    const rows = quick.map((p) => { const t = dot(p, d0) - dot(c, d0); return [2 * dot(p, u), 2 * dot(p, v), 1, t, t * t]; });
    const sol = leastSquares(rows, quick.map((p) => dot(p, u) ** 2 + dot(p, v) ** 2));
    if (!sol || sol[4] <= 1e-12) continue;
    const k = Math.sqrt(sol[4]); const r0 = sol[3] / (2 * k);
    if (!Number.isFinite(r0)) continue;
    // Apex where the radius is zero: t = -r0 / k.
    const axisPoint = add(add(mul(u, sol[0]), mul(v, sol[1])), mul(d0, dot(c, d0)));
    const apex = add(axisPoint, mul(d0, -r0 / k));
    let d = d0;
    if (dot(sub(c, apex), d) < 0) d = mul(d0, -1);
    const alpha = Math.atan(k);
    let sq = 0; for (const p of quick) { const e = coneDistance(p, apex, d, alpha); sq += e * e; }
    if (!best || sq < best.sq) best = { sq, apex, d, alpha };
  }
  if (!best) throw new Error('fit: no cone');
  const [th0, ph0] = anglesOf(best.d);
  const res = (v) => { const d = dirOf(v[3], v[4]); return s.map((p) => coneDistance(p, [v[0], v[1], v[2]], d, v[5])); };
  const { x } = levenberg(res, [...best.apex, th0, ph0, best.alpha]);
  const apex = [x[0], x[1], x[2]]; let axis = unit(dirOf(x[3], x[4])); let alpha = x[5];
  if (alpha < 0) { alpha = -alpha; axis = mul(axis, -1); }
  const ts = points.map((p) => dot(sub(p, apex), axis));
  const t0 = Math.max(0, Math.min(...ts)); const t1 = Math.max(...ts);
  return {
    kind: 'cone', apex, axis, angle: (alpha * 180) / Math.PI, base: add(apex, mul(axis, t0)), length: t1 - t0,
    radius1: t0 * Math.tan(alpha), radius2: t1 * Math.tan(alpha), ...stats(points.map((p) => coneDistance(p, apex, axis, alpha))), count: points.length,
  };
}

/** A fit of a kind ('Plane' | 'Cylinder' | 'Sphere' | 'Cone'). */
export function fitShape(kind, points) {
  switch (String(kind).toLowerCase()) {
    case 'plane': return fitPlane(points);
    case 'sphere': return fitSphere(points);
    case 'cylinder': return fitCylinder(points);
    case 'cone': return fitCone(points);
    default: throw new Error(`fit: unknown kind ${kind}`);
  }
}

// ───────────────────────── B-spline surfaces

/** Clamped uniform knots for n control points of degree p. */
export function clampedKnots(n, p) {
  const k = [];
  for (let i = 0; i <= p; i++) k.push(0);
  for (let i = 1; i < n - p; i++) k.push(i / (n - p));
  for (let i = 0; i <= p; i++) k.push(1);
  return k;
}

/** The n basis values at t (Cox–de Boor). */
export function basisFuns(n, p, knots, t) {
  const N = new Array(n).fill(0);
  if (t >= 1) { N[n - 1] = 1; return N; }
  let span = p;
  while (span < n - 1 && t >= knots[span + 1]) span++;
  const left = []; const right = []; const Nl = [1];
  for (let j = 1; j <= p; j++) {
    left[j] = t - knots[span + 1 - j]; right[j] = knots[span + j] - t;
    let saved = 0;
    for (let r = 0; r < j; r++) { const tmp = Nl[r] / (right[r + 1] + left[j - r]); Nl[r] = saved + right[r + 1] * tmp; saved = left[j - r] * tmp; }
    Nl[j] = saved;
  }
  for (let j = 0; j <= p; j++) N[span - p + j] = Nl[j];
  return N;
}

/**
 * A B-spline height surface over the points' best plane: nu × nv control points of degree p (≤ n − 1), fitted by
 * least squares with a light smoothing (`smooth`, relative) so empty patches stay calm. Returns { origin, normal,
 * xDir, yDir, u0, u1, v0, v1, heights[i][j], evaluate(u, v) → point, poles[i][j] (3D), rms, max }.
 */
export function fitBSplineSurface(points, { nu = 6, nv = 6, degree = 3, smooth = 1e-4 } = {}) {
  if (points.length < 9) throw new Error('fit: 9 points needed');
  const pl = fitPlane(points);
  const n = pl.normal; const [ex, ey] = basis(n);
  const loc = points.map((p) => { const d = sub(p, pl.origin); return [dot(d, ex), dot(d, ey), dot(d, n)]; });
  let u0 = Infinity; let u1 = -Infinity; let v0 = Infinity; let v1 = -Infinity;
  for (const [x, y] of loc) { u0 = Math.min(u0, x); u1 = Math.max(u1, x); v0 = Math.min(v0, y); v1 = Math.max(v1, y); }
  const pu = Math.min(degree, nu - 1); const pv = Math.min(degree, nv - 1);
  const ku = clampedKnots(nu, pu); const kv = clampedKnots(nv, pv);
  const su = (x) => (u1 > u0 ? (x - u0) / (u1 - u0) : 0); const sv = (y) => (v1 > v0 ? (y - v0) / (v1 - v0) : 0);
  const m = nu * nv;
  const A = Array.from({ length: m }, () => new Float64Array(m)); const b = new Float64Array(m);
  const rowsOf = (x, y) => { const Bu = basisFuns(nu, pu, ku, su(x)); const Bv = basisFuns(nv, pv, kv, sv(y)); const out = []; for (let i = 0; i < nu; i++) if (Bu[i]) for (let j = 0; j < nv; j++) if (Bv[j]) out.push([i * nv + j, Bu[i] * Bv[j]]); return out; };
  for (const [x, y, z] of loc) {
    const r = rowsOf(x, y);
    for (const [a, va] of r) { b[a] += va * z; for (const [c, vc] of r) A[a][c] += va * vc; }
  }
  // Smoothing: neighbouring control heights pulled together (a membrane), scaled to the data.
  let trace = 0; for (let i = 0; i < m; i++) trace += A[i][i];
  const w = smooth * (trace / m || 1);
  const link = (a, c) => { A[a][a] += w; A[c][c] += w; A[a][c] -= w; A[c][a] -= w; };
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { if (i + 1 < nu) link(i * nv + j, (i + 1) * nv + j); if (j + 1 < nv) link(i * nv + j, i * nv + j + 1); }
  const x = solve(A.map((row) => Array.from(row)), Array.from(b));
  if (!x) throw new Error('fit: singular surface');
  const heights = Array.from({ length: nu }, (_, i) => Array.from({ length: nv }, (_, j) => x[i * nv + j]));
  const height = (uu, vv) => { const Bu = basisFuns(nu, pu, ku, uu); const Bv = basisFuns(nv, pv, kv, vv); let s = 0; for (let i = 0; i < nu; i++) if (Bu[i]) for (let j = 0; j < nv; j++) s += Bu[i] * Bv[j] * heights[i][j]; return s; };
  const at = (uu, vv, h) => add(pl.origin, add(add(mul(ex, u0 + uu * (u1 - u0)), mul(ey, v0 + vv * (v1 - v0))), mul(n, h)));
  /** The surface point at parameters (0…1, 0…1). */
  const evaluate = (uu, vv) => at(uu, vv, height(uu, vv));
  // Greville abscissae: the control points of the graph surface.
  const greville = (knots, i, p) => { let s = 0; for (let k = 1; k <= p; k++) s += knots[i + k]; return p ? s / p : i / Math.max(1, knots.length - 2); };
  const poles = heights.map((row, i) => row.map((h, j) => at(greville(ku, i, pu), greville(kv, j, pv), h)));
  const res = loc.map(([px, py, pz]) => pz - height(su(px), sv(py)));
  return { kind: 'bspline', origin: pl.origin, normal: n, xDir: ex, yDir: ey, u0, u1, v0, v1, nu, nv, degree: [pu, pv], knots: [ku, kv], heights, poles, evaluate, ...stats(res), count: points.length };
}

// ───────────────────────── reconstruction

/**
 * Delaunay triangles of 2D points (Bowyer–Watson): [[i, j, k], …] counter-clockwise. Points beyond a few
 * thousand should be thinned first.
 */
export function delaunay2(P) {
  const n = P.length;
  if (n < 3) return [];
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const [x, y] of P) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const d = Math.max(maxX - minX, maxY - minY) || 1; const mx = (minX + maxX) / 2; const my = (minY + maxY) / 2;
  const pts = [...P, [mx - 20 * d, my - d], [mx, my + 20 * d], [mx + 20 * d, my - d]];
  const circ = (a, b, c) => {
    const [ax, ay] = pts[a]; const [bx, by] = pts[b]; const [cx, cy] = pts[c];
    const D = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(D) < 1e-300) return { x: 0, y: 0, r2: Infinity };
    const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / D;
    const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / D;
    return { x: ux, y: uy, r2: (ax - ux) ** 2 + (ay - uy) ** 2 };
  };
  let tris = [{ v: [n, n + 1, n + 2], c: circ(n, n + 1, n + 2) }];
  for (let i = 0; i < n; i++) {
    const [px, py] = pts[i];
    const bad = []; const keep = [];
    for (const t of tris) ((px - t.c.x) ** 2 + (py - t.c.y) ** 2 < t.c.r2 * (1 + 1e-12) ? bad : keep).push(t);
    const edges = new Map();
    for (const t of bad) for (let k = 0; k < 3; k++) { const a = t.v[k]; const b = t.v[(k + 1) % 3]; const key = a < b ? `${a},${b}` : `${b},${a}`; edges.set(key, edges.has(key) ? null : [a, b]); }
    tris = keep;
    for (const e of edges.values()) if (e) tris.push({ v: [e[0], e[1], i], c: circ(e[0], e[1], i) });
  }
  const out = [];
  for (const t of tris) {
    if (t.v.some((k) => k >= n)) continue;
    const [a, b, c] = t.v;
    const cr = (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);
    out.push(cr >= 0 ? [a, b, c] : [a, c, b]);
  }
  return out;
}

/**
 * A surface mesh through scan points seen from their best plane (a height field): Delaunay in the plane,
 * triangles with an edge longer than maxEdge dropped (0: four times the median edge). → { vertices, triangles }.
 */
export function reconstructSurface(points, { maxEdge = 0, maxPoints = 4000 } = {}) {
  const pts = thin(points, maxPoints);
  const pl = fitPlane(pts);
  const [ex, ey] = basis(pl.normal);
  const flat = pts.map((p) => { const d = sub(p, pl.origin); return [dot(d, ex), dot(d, ey)]; });
  let tris = delaunay2(flat);
  const edge = (a, b) => len(sub(pts[a], pts[b]));
  const longest = (t) => Math.max(edge(t[0], t[1]), edge(t[1], t[2]), edge(t[2], t[0]));
  let limit = maxEdge;
  if (!(limit > 0) && tris.length) { const e = tris.map(longest).sort((a, b) => a - b); limit = 4 * e[Math.floor(e.length / 2)]; }
  tris = tris.filter((t) => longest(t) <= limit);
  // Facing the plane normal's side.
  return { vertices: Float32Array.from(pts.flat()), triangles: Uint32Array.from(tris.flat()), plane: pl };
}
