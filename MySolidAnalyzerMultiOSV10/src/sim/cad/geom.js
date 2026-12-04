// Curves and surfaces of a boundary representation (STEP and IGES share them): evaluation, the parameter
// of a point (inversion), periods and singular points. Points are [x, y, z] arrays.
//   curve:   { type: 'line' | 'circle' | 'ellipse' | 'bspline' | 'polyline', … }   param t
//   surface: { type: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'bspline' | 'revolution' | 'extrusion', … }   params (u, v)

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => { const l = norm(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1]; };
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const TAU = 2 * Math.PI;

/** A right-handed frame from an axis and a reference direction: { o, x, y, z }. */
export function frame(o, z = [0, 0, 1], x = null) {
  const zz = unit(z);
  let xx = x ? sub(x, scale(zz, dot(x, zz))) : null;
  if (!xx || norm(xx) < 1e-12) xx = Math.abs(zz[0]) < 0.9 ? cross([1, 0, 0], zz) : cross([0, 1, 0], zz);
  xx = unit(xx);
  return { o, x: xx, y: cross(zz, xx), z: zz };
}
const at = (f, a, b, c) => [f.o[0] + f.x[0] * a + f.y[0] * b + f.z[0] * c, f.o[1] + f.x[1] * a + f.y[1] * b + f.z[1] * c, f.o[2] + f.x[2] * a + f.y[2] * b + f.z[2] * c];
const local = (f, p) => { const d = sub(p, f.o); return [dot(d, f.x), dot(d, f.y), dot(d, f.z)]; };

// ───────────────────────── B-splines

/** Knot vector from distinct knots and multiplicities. */
export function expandKnots(knots, mults) { const out = []; knots.forEach((k, i) => { for (let m = 0; m < (mults?.[i] ?? 1); m++) out.push(k); }); return out; }

function span(knots, deg, n, t) {
  // n = number of control points; valid range [knots[deg], knots[n]].
  if (t >= knots[n]) { let s = n - 1; while (s > deg && knots[s] >= knots[n]) s--; return s; }
  if (t <= knots[deg]) { let s = deg; while (s < n - 1 && knots[s + 1] <= knots[deg]) s++; return s; }
  let lo = deg; let hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t < knots[m]) hi = m; else lo = m; }
  return lo;
}

function basis(knots, deg, s, t) {
  const N = new Array(deg + 1).fill(0);
  const left = new Array(deg + 1).fill(0); const right = new Array(deg + 1).fill(0);
  N[0] = 1;
  for (let j = 1; j <= deg; j++) {
    left[j] = t - knots[s + 1 - j];
    right[j] = knots[s + j] - t;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const den = right[r + 1] + left[j - r];
      const tmp = den !== 0 ? N[r] / den : 0;
      N[r] = saved + right[r + 1] * tmp;
      saved = left[j - r] * tmp;
    }
    N[j] = saved;
  }
  return N;
}

function bsplineCurve(c, t) {
  const n = c.pts.length;
  const s = span(c.knots, c.deg, n, t);
  const N = basis(c.knots, c.deg, s, t);
  let x = 0; let y = 0; let z = 0; let w = 0;
  for (let j = 0; j <= c.deg; j++) {
    const k = s - c.deg + j;
    const wk = (c.w ? c.w[k] : 1) * N[j];
    const p = c.pts[k];
    x += p[0] * wk; y += p[1] * wk; z += p[2] * wk; w += wk;
  }
  return [x / w, y / w, z / w];
}

function bsplineSurface(sf, u, v) {
  const nu = sf.pts.length; const nv = sf.pts[0].length;
  const su = span(sf.uKnots, sf.uDeg, nu, u); const sv = span(sf.vKnots, sf.vDeg, nv, v);
  const Nu = basis(sf.uKnots, sf.uDeg, su, u); const Nv = basis(sf.vKnots, sf.vDeg, sv, v);
  let x = 0; let y = 0; let z = 0; let w = 0;
  for (let a = 0; a <= sf.uDeg; a++) {
    const i = su - sf.uDeg + a;
    for (let b = 0; b <= sf.vDeg; b++) {
      const j = sv - sf.vDeg + b;
      const wk = (sf.w ? sf.w[i][j] : 1) * Nu[a] * Nv[b];
      const p = sf.pts[i][j];
      x += p[0] * wk; y += p[1] * wk; z += p[2] * wk; w += wk;
    }
  }
  return [x / w, y / w, z / w];
}

// ───────────────────────── curves

/** The parameter range of a curve ([t0, t1]); periodic curves: [0, 2π]. */
export function curveRange(c) {
  switch (c.type) {
    case 'circle': case 'ellipse': return [0, TAU];
    case 'bspline': return [c.knots[c.deg], c.knots[c.pts.length]];
    case 'polyline': return [0, c.pts.length - 1];
    case 'line': return [-1e9, 1e9];
    case 'pcurve': case 'offset': return curveRange(c.c);
    default: return [0, 1];
  }
}
export const curvePeriod = (c) => {
  if (c.type === 'circle' || c.type === 'ellipse') return TAU;
  if (c.type === 'pcurve' || c.type === 'offset') return curvePeriod(c.c);
  if (c.type === 'bspline') {
    // A closed B-spline (its ends meet): periodic over its parameter range.
    if (c.closed === undefined) { const [t0, t1] = [c.knots[c.deg], c.knots[c.pts.length]]; const a = bsplineCurve(c, t0); const b = bsplineCurve(c, t1); c.closed = dist(a, b) < 1e-9 * (1 + Math.hypot(...a)); }
    return c.closed ? c.knots[c.pts.length] - c.knots[c.deg] : null;
  }
  return null;
};
const wrapInto = (t, t0, t1) => (t < t0 || t > t1 ? t0 + ((((t - t0) % (t1 - t0)) + (t1 - t0)) % (t1 - t0)) : t);

export function evalCurve(c, t) {
  switch (c.type) {
    case 'line': return add(c.p, scale(c.d, t));
    case 'circle': return at(c.f, c.r * Math.cos(t), c.r * Math.sin(t), 0);
    case 'ellipse': return at(c.f, c.r1 * Math.cos(t), c.r2 * Math.sin(t), 0);
    case 'bspline': return bsplineCurve(c, curvePeriod(c) ? wrapInto(t, c.knots[c.deg], c.knots[c.pts.length]) : t);
    case 'polyline': {
      const k = Math.max(0, Math.min(c.pts.length - 2, Math.floor(t)));
      const s = t - k;
      return add(scale(c.pts[k], 1 - s), scale(c.pts[k + 1], s));
    }
    // A curve in a surface's parameters (u, v scaled to the surface's units by fu, fv).
    case 'pcurve': { const q = evalCurve(c.c, t); return evalSurface(c.s, q[0] * c.fu, q[1] * c.fv); }
    // A curve offset by d along T × V (T its tangent, V the reference direction), as Open CASCADE does.
    case 'offset': {
      const [t0, t1] = curveRange(c.c);
      const h = 1e-6 * (Number.isFinite(t1 - t0) && t1 - t0 < 1e8 ? t1 - t0 : 1);
      const tg = sub(evalCurve(c.c, t + h), evalCurve(c.c, t - h));
      const n = cross(tg, c.v);
      const l = norm(n);
      return add(evalCurve(c.c, t), l > 0 ? scale(n, c.d / l) : [0, 0, 0]);
    }
    default: throw new Error(`cad.curve:${c.type}`);
  }
}

/** The parameter of the curve point nearest p (seed: a hint parameter). */
export function invertCurve(c, p) {
  switch (c.type) {
    case 'line': return dot(sub(p, c.p), c.d) / dot(c.d, c.d);
    case 'circle': { const q = local(c.f, p); return wrap(Math.atan2(q[1], q[0])); }
    case 'ellipse': { const q = local(c.f, p); return refineCurve(c, p, wrap(Math.atan2(q[1] / c.r2, q[0] / c.r1))); }
    case 'polyline': {
      let best = [Infinity, 0];
      for (let k = 0; k + 1 < c.pts.length; k++) {
        const a = c.pts[k]; const d = sub(c.pts[k + 1], a); const l2 = dot(d, d) || 1;
        const s = Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
        const e = dist(add(a, scale(d, s)), p);
        if (e < best[0]) best = [e, k + s];
      }
      return best[1];
    }
    default: {
      const [t0, t1] = curveRange(c);
      const m = Math.max(16, 8 * (c.pts?.length ?? 4));
      let best = [Infinity, t0];
      for (let k = 0; k <= m; k++) { const t = t0 + ((t1 - t0) * k) / m; const e = dist(evalCurve(c, t), p); if (e < best[0]) best = [e, t]; }
      return refineCurve(c, p, best[1]);
    }
  }
}

function refineCurve(c, p, t) {
  const [t0, t1] = curveRange(c);
  const h = 1e-6 * (t1 - t0 || 1);
  for (let it = 0; it < 30; it++) {
    const q = evalCurve(c, t);
    const d1 = scale(sub(evalCurve(c, Math.min(t1, t + h)), evalCurve(c, Math.max(t0, t - h))), 1 / (Math.min(t1, t + h) - Math.max(t0, t - h)));
    const f = dot(sub(q, p), d1);
    const g = dot(d1, d1);
    if (g <= 0) break;
    const step = f / g;
    const tn = curvePeriod(c) ? t - step : Math.max(t0, Math.min(t1, t - step));
    if (Math.abs(tn - t) < 1e-12 * (1 + Math.abs(t))) { t = tn; break; }
    t = tn;
  }
  return t;
}

const wrap = (a) => (a < 0 ? a + TAU : a);

// ───────────────────────── surfaces

/** Periods of the surface parameters [uPeriod | null, vPeriod | null]. */
export function surfacePeriods(s) {
  switch (s.type) {
    case 'cylinder': case 'cone': case 'sphere': return [TAU, null];
    case 'revolution': {
      // A closed profile turned round (a torus-like surface) is periodic in v too.
      const p = curvePeriod(s.curve);
      const r = s.range;
      return [TAU, p && (!r || Math.abs(r[1] - r[0] - p) < 1e-9 * p) ? p : null];
    }
    case 'torus': return [TAU, TAU];
    case 'bspline': return [s.uClosed ? s.uKnots[s.pts.length] - s.uKnots[s.uDeg] : null, s.vClosed ? s.vKnots[s.pts[0].length] - s.vKnots[s.vDeg] : null];
    case 'extrusion': return [curvePeriod(s.curve), null];
    default: return [null, null];
  }
}

export function evalSurface(s, u, v) {
  switch (s.type) {
    case 'plane': return at(s.f, u, v, 0);
    case 'cylinder': return at(s.f, s.r * Math.cos(u), s.r * Math.sin(u), v);
    case 'cone': { const r = s.r + v * Math.tan(s.a); return at(s.f, r * Math.cos(u), r * Math.sin(u), v); }
    case 'sphere': return at(s.f, s.r * Math.cos(v) * Math.cos(u), s.r * Math.cos(v) * Math.sin(u), s.r * Math.sin(v));
    case 'torus': { const r = s.R + s.r * Math.cos(v); return at(s.f, r * Math.cos(u), r * Math.sin(u), s.r * Math.sin(v)); }
    case 'bspline': return bsplineSurface(s, s.uClosed ? wrapInto(u, s.uKnots[s.uDeg], s.uKnots[s.pts.length]) : u, s.vClosed ? wrapInto(v, s.vKnots[s.vDeg], s.vKnots[s.pts[0].length]) : v);
    case 'revolution': {
      // The curve point turned by u about the axis.
      const q = local(s.f, evalCurve(s.curve, v));
      const c = Math.cos(u); const sn = Math.sin(u);
      return at(s.f, q[0] * c - q[1] * sn, q[0] * sn + q[1] * c, q[2]);
    }
    case 'extrusion': return add(evalCurve(s.curve, u), scale(s.d, v));
    default: throw new Error(`cad.surface:${s.type}`);
  }
}

/** Unit normal σu × σv (numerical derivatives; null where it vanishes). */
export function surfaceNormal(s, u, v, hu = 1e-5, hv = 1e-5) {
  const du = sub(evalSurface(s, u + hu, v), evalSurface(s, u - hu, v));
  const dv = sub(evalSurface(s, u, v + hv), evalSurface(s, u, v - hv));
  const n = cross(du, dv);
  const l = norm(n);
  return l > 1e-300 ? scale(n, 1 / l) : null;
}

/** The parameters of the surface point nearest p ([u, v]; u in [0, 2π) for periodic u). */
export function invertSurface(s, p) {
  switch (s.type) {
    case 'plane': { const q = local(s.f, p); return [q[0], q[1]]; }
    case 'cylinder': { const q = local(s.f, p); return [wrap(Math.atan2(q[1], q[0])), q[2]]; }
    case 'cone': {
      const q = local(s.f, p);
      // Nearest point on the generatrix through p's angle: v along the axis of the line r = R + v tan a.
      const rho = Math.hypot(q[0], q[1]);
      const ta = Math.tan(s.a); const ca = Math.cos(s.a);
      const v = (q[2] + (rho - s.r) * ta) * ca * ca;
      return [rho > 1e-12 ? wrap(Math.atan2(q[1], q[0])) : 0, v];
    }
    case 'sphere': { const q = local(s.f, p); const l = Math.hypot(q[0], q[1], q[2]) || 1; return [Math.hypot(q[0], q[1]) > 1e-12 * l ? wrap(Math.atan2(q[1], q[0])) : 0, Math.asin(Math.max(-1, Math.min(1, q[2] / l)))]; }
    case 'torus': {
      const q = local(s.f, p);
      const u = wrap(Math.atan2(q[1], q[0]));
      const rho = Math.hypot(q[0], q[1]);
      return [u, wrap(Math.atan2(q[2], rho - s.R))];
    }
    case 'revolution': {
      const q = local(s.f, p);
      const rho = Math.hypot(q[0], q[1]);
      // The profile point at the same distance from the axis and height (in the curve's own plane).
      const flat = { type: 'flat', c: s.curve, f: s.f, range: s.range };
      const v = invertProfile(flat, [rho, q[2]]);
      const cq = local(s.f, evalCurve(s.curve, v));
      return [wrap(Math.atan2(q[1], q[0]) - Math.atan2(cq[1], cq[0])), v];
    }
    case 'extrusion': {
      // u: the curve point whose line along d passes nearest p; v along d.
      const d = s.d; const dd = dot(d, d);
      const off = (t) => { const r = sub(p, evalCurve(s.curve, t)); return norm(sub(r, scale(d, dot(r, d) / dd))); };
      const u = minimize1(off, s.curve);
      return [u, dot(sub(p, evalCurve(s.curve, u)), d) / dd];
    }
    default: return invertNumeric(s, p);
  }
}

/** Is (u, v) where the surface's u parameter loses meaning (sphere poles, cone apex)? */
export function singularAt(s, u, v, tol) {
  switch (s.type) {
    case 'sphere': return Math.abs(Math.abs(v) - Math.PI / 2) < 1e-7 || s.r * Math.cos(v) < tol;
    case 'cone': return Math.abs(s.r + v * Math.tan(s.a)) < tol;
    case 'revolution': { const q = local(s.f, evalCurve(s.curve, v)); return Math.hypot(q[0], q[1]) < tol; }
    case 'bspline': {
      // A degenerate edge of the control net: moving in u does not move the point.
      const [u0, u1] = [s.uKnots[s.uDeg], s.uKnots[s.pts.length]];
      const a = evalSurface(s, u0 + 0.25 * (u1 - u0), v); const b = evalSurface(s, u0 + 0.75 * (u1 - u0), v);
      return dist(a, b) < tol;
    }
    default: return false;
  }
}

/** Rough sizes of a unit step in u and in v (for a well-shaped triangulation of the parameter plane). */
export function metricScale(s) {
  switch (s.type) {
    case 'plane': return [1, 1];
    case 'cylinder': return [s.r, 1];
    case 'cone': return [Math.max(s.r, 1e-6), 1 / Math.cos(s.a)];
    case 'sphere': return [s.r, s.r];
    case 'torus': return [s.R + s.r, s.r];
    default: {
      const [[u0, u1], [v0, v1]] = surfaceDomain(s);
      let su = 0; let sv = 0; let k = 0;
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
        const u = u0 + ((u1 - u0) * i) / 4; const v = v0 + ((v1 - v0) * j) / 4;
        const hu = 1e-4 * (u1 - u0 || 1); const hv = 1e-4 * (v1 - v0 || 1);
        su += dist(evalSurface(s, u + hu, v), evalSurface(s, u - hu, v)) / (2 * hu);
        sv += dist(evalSurface(s, u, v + hv), evalSurface(s, u, v - hv)) / (2 * hv);
        k++;
      }
      return [su / k || 1, sv / k || 1];
    }
  }
}

/** The parameter box of a bounded parametrisation (B-spline, revolution, extrusion's u). */
export function surfaceDomain(s) {
  switch (s.type) {
    case 'bspline': return [[s.uKnots[s.uDeg], s.uKnots[s.pts.length]], [s.vKnots[s.vDeg], s.vKnots[s.pts[0].length]]];
    case 'revolution': return [[0, TAU], s.range ?? curveRange(s.curve)];
    case 'extrusion': { const r = curveRange(s.curve); return [r[0] < -1e8 ? [0, 1] : r, [0, 1]]; }
    default: return [[0, TAU], [0, 1]];
  }
}

function invertProfile(flat, target) {
  const c = flat.c;
  const [t0, t1] = flat.range ?? curveRange(c);
  const p2 = (t) => { const q = local(flat.f, evalCurve(c, t)); return [Math.hypot(q[0], q[1]), q[2]]; };
  const e = (t) => { const q = p2(t); return Math.hypot(q[0] - target[0], q[1] - target[1]); };
  const m = 64;
  let best = [Infinity, t0];
  for (let k = 0; k <= m; k++) { const t = t0 + ((t1 - t0) * k) / m; const v = e(t); if (v < best[0]) best = [v, t]; }
  return golden(e, Math.max(t0, best[1] - (t1 - t0) / m), Math.min(t1, best[1] + (t1 - t0) / m));
}

function minimize1(f, c) {
  const [t0, t1] = curveRange(c);
  const lo = t0 < -1e8 ? -1e3 : t0; const hi = t1 > 1e8 ? 1e3 : t1;
  const m = 96;
  let best = [Infinity, lo];
  for (let k = 0; k <= m; k++) { const t = lo + ((hi - lo) * k) / m; const v = f(t); if (v < best[0]) best = [v, t]; }
  return golden(f, Math.max(lo, best[1] - (hi - lo) / m), Math.min(hi, best[1] + (hi - lo) / m));
}

function golden(f, a, b) {
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a); let d = a + g * (b - a);
  let fc = f(c); let fd = f(d);
  for (let k = 0; k < 80 && Math.abs(b - a) > 1e-13 * (1 + Math.abs(a)); k++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = f(c); } else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = f(d); }
  }
  return (a + b) / 2;
}

/** Nearest parameters by a seed grid and Gauss–Newton (B-spline surfaces). */
function invertNumeric(s, p) {
  const [[u0, u1], [v0, v1]] = surfaceDomain(s);
  if (!s.seeds) {
    const m = Math.min(64, 8 + 4 * Math.max(s.pts?.length ?? 4, s.pts?.[0]?.length ?? 4));
    s.seeds = [];
    for (let i = 0; i <= m; i++) for (let j = 0; j <= m; j++) { const u = u0 + ((u1 - u0) * i) / m; const v = v0 + ((v1 - v0) * j) / m; s.seeds.push([u, v, evalSurface(s, u, v)]); }
    s.seedStep = [(u1 - u0) / m, (v1 - v0) / m];
  }
  let best = null; let be = Infinity;
  for (const q of s.seeds) { const e = dist(q[2], p); if (e < be) { be = e; best = q; } }
  let [u, v] = best;
  const hu = 1e-6 * (u1 - u0 || 1); const hv = 1e-6 * (v1 - v0 || 1);
  const [pu, pv] = surfacePeriods(s);
  const clampU = (x) => (pu ? x : Math.max(u0, Math.min(u1, x)));
  const clampV = (x) => (pv ? x : Math.max(v0, Math.min(v1, x)));
  for (let it = 0; it < 40; it++) {
    const q = evalSurface(s, u, v);
    const r = sub(q, p);
    const su = scale(sub(evalSurface(s, u + hu, v), evalSurface(s, u - hu, v)), 0.5 / hu);
    const sv = scale(sub(evalSurface(s, u, v + hv), evalSurface(s, u, v - hv)), 0.5 / hv);
    const a = dot(su, su); const b = dot(su, sv); const c = dot(sv, sv);
    const g1 = dot(su, r); const g2 = dot(sv, r);
    const det = a * c - b * b;
    if (Math.abs(det) < 1e-300) break;
    let du = (c * g1 - b * g2) / det; let dv = (a * g2 - b * g1) / det;
    // Keep steps within a few seed cells.
    const lim = 2;
    du = Math.max(-lim * s.seedStep[0], Math.min(lim * s.seedStep[0], du));
    dv = Math.max(-lim * s.seedStep[1], Math.min(lim * s.seedStep[1], dv));
    const un = clampU(u - du); const vn = clampV(v - dv);
    if (Math.abs(un - u) < 1e-13 * (1 + Math.abs(u1 - u0)) && Math.abs(vn - v) < 1e-13 * (1 + Math.abs(v1 - v0))) { u = un; v = vn; break; }
    u = un; v = vn;
  }
  return [u, v];
}
