// Draft snapping (no DOM): while points are picked in the 3D view the pointer's place on the working plane is
// pulled to something nearby — an end point, a middle, a circle's centre, a point at a round angle on a circle, a
// crossing of two edges, the foot of a perpendicular from the last point, the extension of an edge, a direction
// parallel to an edge, an object's special point, the nearest point on an edge, the grid — and can be held to the
// working plane's axes (ortho). The toggles live in SNAP (the snap toolbar turns them on and off); `lock` turns all
// object snaps off at once. The geometry comes from the document's built results (snapGeometry).
import { shapePolylines, circumcenter, dist, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, edgesOf } from './draft-geom.js';

/** Every snap toggle in toolbar order. */
export const SNAP_KINDS = ['lock', 'endpoint', 'midpoint', 'center', 'angle', 'intersection', 'perpendicular', 'extension', 'parallel', 'special', 'near', 'ortho', 'grid', 'workingPlane', 'dimensions'];

/** Which snaps are on (the toolbar toggles these); gridSize is the grid spacing in mm. */
export const SNAP = {
  lock: true, endpoint: true, midpoint: true, center: true, angle: true, intersection: true, perpendicular: true, extension: true,
  parallel: true, special: true, near: true, ortho: false, grid: true, workingPlane: true, dimensions: true, gridSize: 1, showGrid: true,
};
export const SNAP_DEFAULTS = { ...SNAP };
export function resetSnaps() { Object.assign(SNAP, SNAP_DEFAULTS); }

/** Snap names in both languages (the hint under the pointer shows them). */
export const SNAP_NAMES = {
  endpoint: ['끝점', 'Endpoint'], midpoint: ['중점', 'Midpoint'], center: ['중심', 'Center'], angle: ['각도', 'Angle'],
  intersection: ['교차점', 'Intersection'], perpendicular: ['수직', 'Perpendicular'], extension: ['연장', 'Extension'],
  parallel: ['평행', 'Parallel'], special: ['특수점', 'Special'], near: ['가까운 점', 'Near'], ortho: ['직교', 'Ortho'],
  grid: ['격자', 'Grid'], free: ['자유', 'Free'],
};
export const snapName = (kind, lang = 'en') => (SNAP_NAMES[kind] ?? SNAP_NAMES.free)[lang === 'ko' ? 0 : 1];

// ───────────────────────── geometry of the document

const cache = new WeakMap();

/** Edge pieces of one built result: [{ points, circle: { center, r, normal } | null }]. */
function edgePieces(r) {
  if (cache.has(r)) return cache.get(r);
  const out = [];
  if (r.shape) {
    try {
      for (const e of edgesOf(r.shape)) {
        const pts = shapePolylines(e)[0];
        if (!pts || pts.length < 2) continue;
        let circle = null;
        if (e.geomType === 'CIRCLE' && pts.length >= 5) {
          const a = pts[0]; const b = pts[Math.floor(pts.length / 3)]; const c = pts[Math.floor((2 * pts.length) / 3)];
          const center = circumcenter(a, b, c);
          if (center) circle = { center, r: dist(a, center), normal: vnorm(vcross(vsub(a, center), vsub(b, center))) };
        }
        out.push({ points: pts, circle });
      }
    } catch { /* a shape without edges */ }
  } else if (Array.isArray(r.lines)) {
    for (const l of r.lines) if (l?.points?.length >= 2) out.push({ points: l.points, circle: null });
  }
  cache.set(r, out);
  return out;
}

/**
 * The snap targets of a document's visible results: { pieces: [{ points, circle, obj }], specials: [[p, obj]] }.
 * `skip` names objects to leave out (the one being drawn).
 */
export function snapGeometry(doc, { skip = [] } = {}) {
  const pieces = []; const specials = [];
  if (!doc) return { pieces, specials };
  for (const o of doc.list()) {
    if (skip.includes(o.name) || o.view?.Visibility === false) continue;
    const r = doc.results?.get(o.name);
    if (!r || r.error) continue;
    for (const p of edgePieces(r)) pieces.push({ ...p, obj: o.name });
    if (Array.isArray(r.points)) for (const q of r.points.slice(0, 2000)) if (Array.isArray(q)) specials.push([q, o.name]);
    const base = o.props?.Placement?.base;
    if (Array.isArray(base) && (o.type ?? '').startsWith('draft.')) specials.push([base, o.name]);
  }
  return { pieces, specials };
}

// ───────────────────────── plane helpers

const yDirOf = (wp) => vnorm(vcross(wp.normal, wp.xDir));
/** World → working-plane coordinates [u, v, w]. */
export function toPlane(wp, p) { const d = vsub(p, wp.origin); return [vdot(d, wp.xDir), vdot(d, yDirOf(wp)), vdot(d, wp.normal)]; }
/** Working-plane coordinates → world. */
export function fromPlane(wp, [u, v, w = 0]) { return vadd(vadd(vadd(wp.origin, vscale(wp.xDir, u)), vscale(yDirOf(wp), v)), vscale(wp.normal, w)); }
/** A point dropped onto the working plane. */
export const ontoPlane = (wp, p) => { const q = toPlane(wp, p); return fromPlane(wp, [q[0], q[1], 0]); };
/** Distance seen along the plane's normal (the in-plane distance). */
const planeDist = (wp, a, b) => { const d = vsub(a, b); const n = vdot(d, wp.normal); return Math.sqrt(Math.max(0, vdot(d, d) - n * n)); };

/** Closest point of segment ab to p, and the segment parameter. */
function closestOnSegment(a, b, p) {
  const ab = vsub(b, a); const l2 = vdot(ab, ab);
  const t = l2 > 1e-24 ? Math.max(0, Math.min(1, vdot(vsub(p, a), ab) / l2)) : 0;
  return { point: vadd(a, vscale(ab, t)), t };
}
/** Foot of p on the infinite line through a, b. */
function footOnLine(a, b, p) {
  const ab = vsub(b, a); const l2 = vdot(ab, ab);
  const t = l2 > 1e-24 ? vdot(vsub(p, a), ab) / l2 : 0;
  return { point: vadd(a, vscale(ab, t)), t };
}

/** Crossing of segments ab and cd seen on the working plane (null when parallel or apart). */
export function segmentCrossing(wp, a, b, c, d) {
  const A = toPlane(wp, a); const B = toPlane(wp, b); const C = toPlane(wp, c); const D = toPlane(wp, d);
  const r = [B[0] - A[0], B[1] - A[1]]; const s = [D[0] - C[0], D[1] - C[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-14) return null;
  const qp = [C[0] - A[0], C[1] - A[1]];
  const t = (qp[0] * s[1] - qp[1] * s[0]) / den; const u = (qp[0] * r[1] - qp[1] * r[0]) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return vadd(a, vscale(vsub(b, a), t));
}

const ANGLES = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330];

/** The middle of a polyline by length. */
function middleOf(points) {
  let total = 0; for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const l = dist(points[i - 1], points[i]);
    if (acc + l >= total / 2) { const t = l > 0 ? (total / 2 - acc) / l : 0; return vadd(points[i - 1], vscale(vsub(points[i], points[i - 1]), t)); }
    acc += l;
  }
  return points[0];
}

// ───────────────────────── the snap

/**
 * Snaps a raw point (the pointer on the working plane, world coordinates).
 * options: { geometry (snapGeometry), wp (working plane), tol (world distance), last (previous picked point or
 * null), state (toggles, default SNAP) }. Returns { point, kind, obj }.
 */
export function snapPoint(raw, { geometry = { pieces: [], specials: [] }, wp, tol = 1, last = null, state = SNAP } = {}) {
  const onWp = (p) => (state.workingPlane ? ontoPlane(wp, p) : p);
  const finish = (point, kind, obj = null) => ({ point: onWp(point), kind, obj });
  if (state.lock) {
    const near = [];
    const consider = (kind, p, obj, limit = tol) => { const d = planeDist(wp, p, raw); if (d <= limit) near.push({ kind, p, obj, d }); };
    const pieces = geometry.pieces ?? [];
    // Pieces close to the pointer (any of their segments within a few tolerances) are looked at closely.
    const close = [];
    for (const pc of pieces) {
      const pts = pc.points; let best = Infinity; let seg = -1;
      for (let i = 1; i < pts.length; i++) { const d = planeDist(wp, closestOnSegment(pts[i - 1], pts[i], raw).point, raw); if (d < best) { best = d; seg = i; } }
      if (pc.circle && Math.abs(planeDist(wp, pc.circle.center, raw) - pc.circle.r) < tol * 2) best = Math.min(best, tol);
      if (best <= tol * 4) close.push({ pc, best, seg });
    }
    for (const pc of pieces) {
      if (state.endpoint) { consider('endpoint', pc.points[0], pc.obj); consider('endpoint', pc.points[pc.points.length - 1], pc.obj); }
      if (state.midpoint && !(pc.circle && dist(pc.points[0], pc.points[pc.points.length - 1]) < 1e-9)) consider('midpoint', middleOf(pc.points), pc.obj);
      if (pc.circle) {
        if (state.center) { consider('center', pc.circle.center, pc.obj); if (Math.abs(planeDist(wp, pc.circle.center, raw) - pc.circle.r) < tol) near.push({ kind: 'center', p: pc.circle.center, obj: pc.obj, d: tol * 0.999 }); }
        if (state.angle) {
          const c = pc.circle;
          for (const a of ANGLES) {
            const t = (a * Math.PI) / 180;
            const p = fromPlane(wp, vadd(toPlane(wp, c.center), [c.r * Math.cos(t), c.r * Math.sin(t), 0]));
            // Only points on the drawn piece (an arc keeps its own angles).
            if (pc.points.some((q, i) => i && planeDist(wp, closestOnSegment(pc.points[i - 1], q, p).point, p) < c.r * 1e-3 + 1e-9)) consider('angle', p, pc.obj);
          }
        }
      }
    }
    if (state.special) for (const [p, obj] of geometry.specials ?? []) consider('special', p, obj);
    if (state.intersection && close.length) {
      const segs = [];
      for (const { pc } of close) for (let i = 1; i < pc.points.length; i++) segs.push([pc.points[i - 1], pc.points[i], pc.obj, pc]);
      const nearSegs = segs.filter(([a, b]) => planeDist(wp, closestOnSegment(a, b, raw).point, raw) <= tol * 2).slice(0, 400);
      for (let i = 0; i < nearSegs.length; i++) for (let j = i + 1; j < nearSegs.length; j++) {
        if (nearSegs[i][3] === nearSegs[j][3]) continue;
        const x = segmentCrossing(wp, nearSegs[i][0], nearSegs[i][1], nearSegs[j][0], nearSegs[j][1]);
        if (x) consider('intersection', x, nearSegs[i][2]);
      }
    }
    if (last && state.perpendicular) {
      for (const { pc } of close) for (let i = 1; i < pc.points.length; i++) {
        const f = footOnLine(pc.points[i - 1], pc.points[i], last);
        if (f.t >= -1e-9 && f.t <= 1 + 1e-9 && dist(f.point, last) > 1e-9) consider('perpendicular', f.point, pc.obj);
      }
    }
    if (state.extension) {
      for (const pc of pieces) {
        const n = pc.points.length; if (pc.circle) continue;
        for (const [a, b] of [[pc.points[1], pc.points[0]], [pc.points[n - 2], pc.points[n - 1]]]) {
          const f = footOnLine(a, b, raw);
          if (f.t > 1 + 1e-6) consider('extension', f.point, pc.obj, tol * 0.8);
        }
      }
    }
    if (last && state.parallel) {
      for (const { pc } of close) {
        if (pc.circle || pc.points.length !== 2) continue;
        const d = vsub(pc.points[1], pc.points[0]);
        const f = footOnLine(last, vadd(last, d), raw);
        if (Math.abs(f.t) > 1e-9) consider('parallel', f.point, pc.obj, tol * 0.8);
      }
    }
    const order = ['endpoint', 'intersection', 'midpoint', 'center', 'angle', 'special', 'perpendicular', 'extension', 'parallel'];
    for (const kind of order) {
      const hits = near.filter((h) => h.kind === kind);
      if (hits.length) { const h = hits.reduce((a, b) => (b.d < a.d ? b : a)); return finish(h.p, kind, h.obj); }
    }
    if (state.near && close.length) {
      let best = null;
      for (const { pc } of close) for (let i = 1; i < pc.points.length; i++) {
        const c = closestOnSegment(pc.points[i - 1], pc.points[i], raw).point; const d = planeDist(wp, c, raw);
        if (d <= tol && (!best || d < best.d)) best = { p: c, d, obj: pc.obj };
      }
      if (best) return finish(best.p, 'near', best.obj);
    }
  }
  // No object nearby: the grid, then the axes through the last point.
  let p = ontoPlane(wp, raw); let kind = 'free';
  if (state.grid && state.gridSize > 0) {
    const q = toPlane(wp, p); const g = state.gridSize;
    const s = [Math.round(q[0] / g) * g, Math.round(q[1] / g) * g];
    if (Math.hypot(s[0] - q[0], s[1] - q[1]) <= Math.max(tol, g * 0.25)) { p = fromPlane(wp, [s[0], s[1], 0]); kind = 'grid'; }
  }
  if (state.ortho && last) {
    const q = toPlane(wp, p); const l = toPlane(wp, last);
    p = Math.abs(q[0] - l[0]) >= Math.abs(q[1] - l[1]) ? fromPlane(wp, [q[0], l[1], l[2]]) : fromPlane(wp, [l[0], q[1], l[2]]);
    kind = 'ortho';
  }
  return { point: p, kind, obj: null };
}

/** The length and angle (on the working plane, degrees from its X axis) from `a` to `b`. */
export function measureStep(wp, a, b) {
  const p = toPlane(wp, a); const q = toPlane(wp, b);
  const length = vlen(vsub(b, a));
  const angle = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
  return { length, angle: Math.abs(angle) < 1e-9 ? 0 : angle, dx: q[0] - p[0], dy: q[1] - p[1] };
}

/** The hint shown next to the pointer: the snap's name and, with the dimensions display on, length and angle. */
export function snapHint(snap, { wp, last = null, lang = 'en', state = SNAP, unit = 'mm' } = {}) {
  const parts = [snapName(snap.kind, lang)];
  if (state.dimensions && last) {
    const m = measureStep(wp, last, snap.point);
    parts.push(`${lang === 'ko' ? '길이' : 'Length'} ${m.length.toFixed(2)} ${unit}`, `${lang === 'ko' ? '각도' : 'Angle'} ${m.angle.toFixed(1)}°`);
  }
  return parts.join(' · ');
}
