// Curves with everything a curve object can state: NURBS splines, a tilt and a radius at each point, extrusion, round bevels of any fineness, another
// curve as the bevel's shape or as its taper, and 2D curves filled on either side. Plain curves keep the simpler path in doc.js.
// spline: { points: [x, y, z, w?], kind: 'POLY' | 'BEZIER' | 'NURBS', handles, cyclic, radius: [], tilt: [] (radians), tiltMode, radiusMode, resolution,
//   order, endpoint, bezierKnots }
// curve: { splines, resolution, dimensions: '3D' | '2D', extrude, bevelDepth, bevelResolution, offset, fillMode: 'FULL' | 'HALF' | 'FRONT' | 'BACK'
//   ('FULL' is no caps at all in 2D, 'HALF' both), fillCaps, twist: 'MINIMUM' | 'Z_UP' | 'TANGENT', bevelObject, taperObject, taperRadius, bevelStart, bevelEnd }
// Checked against Blender 4.5: points, faces and areas of some fifty curves.
import { Matrix4, Quaternion, ShapeUtils, Vector2, Vector3 } from 'three';
import { profilePoints } from './bevelprofile.js';
import { createMesh, v3 } from './mesh.js';

export const CURVE_FILLS = ['FULL', 'HALF', 'FRONT', 'BACK'];
export const CURVE_TWISTS = ['MINIMUM', 'Z_UP', 'TANGENT'];
const CURVE_FIELDS = ['dimensions', 'extrude', 'bevelResolution', 'offset', 'fillMode', 'fillCaps', 'bevelObject', 'taperObject', 'bevelStart', 'bevelEnd', 'twist', 'twistSmooth', 'bevelMode'];

/** Whether a curve says anything the plain path does not know. */
export const isFullCurve = (curve) => CURVE_FIELDS.some((k) => curve[k] != null) || (curve.splines ?? []).some((s) => s.kind === 'NURBS' || s.radius || s.tilt || s.material || s.smooth === false);

// ─────────────── points along a spline

/** Knots of a NURBS curve: even ones; `endpoint` reaches the end points; `bezier` groups them so that every few points are Bézier handles. */
export function curveKnots(count, order, cyclic, endpoint = false, bezier = false) {
  // A closed curve that reaches its end points is an open one that comes back to its first.
  if (cyclic && endpoint) { const open = curveKnots(count + 1, order, false, true, bezier); return Float64Array.from({ length: count + order * 2 - 1 }, (_, i) => open[Math.min(i, open.length - 1)]); }
  const total = count + order;
  const tail = endpoint ? order : 0;
  const inner = bezier ? order - 1 : 1;
  const knots = new Float64Array(total);
  let left = endpoint ? order : bezier ? Math.min(2, inner) : 1;
  let value = 0;
  for (let i = 0; i < total - tail; i++) {
    knots[i] = value;
    if (--left === 0) { value++; left = inner; }
  }
  for (let i = 0; i < tail; i++) knots[total - tail + i] = value + knots[i] - knots[0];
  if (!cyclic) return knots;
  // Round it goes on with the steps it began with.
  const round = new Float64Array(count + order * 2 - 1);
  round.set(knots);
  for (let a = count + order - 1, b = order; b > 0; a++, b--) round[a] = round[a - 1] + knots[b] - knots[b - 1];
  return round;
}

/** The weights of the control points at a place along a NURBS curve: [first point, weights]. */
function basis(knots, order, u, last) {
  let span = last - 1;
  while (span > order - 1 && (knots[span] > u || knots[span] === knots[span + 1])) span--;
  const N = new Float64Array(order);
  N[0] = 1;
  for (let p = 1; p < order; p++) {
    let saved = 0;
    for (let r = 0; r < p; r++) {
      const [right, left] = [knots[span + r + 1] - u, u - knots[span + 1 - p + r]];
      const t = right + left ? N[r] / (right + left) : 0;
      N[r] = saved + right * t;
      saved = left * t;
    }
    N[p] = saved;
  }
  return [span - order + 1, N];
}

const BLEND = {
  LINEAR: (t) => [0, 1 - t, t, 0],
  EASE: (t) => { const e = t * t * (3 - 2 * t); return [0, 1 - e, e, 0]; },
  CARDINAL: (t) => { const [c, t2, t3] = [0.71, t * t, t * t * t]; return [-c * t3 + 2 * c * t2 - c * t, (2 - c) * t3 + (c - 3) * t2 + 1, (c - 2) * t3 + (3 - 2 * c) * t2 + c * t, c * t3 - c * t2]; },
  BSPLINE: (t) => { const [t2, t3] = [t * t, t * t * t]; return [(1 - t) ** 3 / 6, (3 * t3 - 6 * t2 + 4) / 6, (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6]; },
};
/** A value kept at each point, between two of them. */
function between(values, i, t, n, cyclic, mode) {
  const at = (k) => values[cyclic ? (k + n) % n : Math.max(0, Math.min(n - 1, k))];
  const w = (BLEND[mode] ?? BLEND.LINEAR)(t);
  return w[0] * at(i - 1) + w[1] * at(i) + w[2] * at(i + 1) + w[3] * at(i + 2);
}

/** A NURBS curve has this many points at least, or it is drawn as its control polygon. */
const nurbsWorks = (s, n, order) => n >= order && (!s.cyclic || !s.bezierKnots || n % (order - 1) === 0);

/** Where a spline goes: { points, radius, tilt, cyclic }, each point once. `plain` gives the points of the kinds doc.js knows. */
export function walkSpline(spline, resolution, plain) {
  const n = spline.points.length;
  const cyclic = Boolean(spline.cyclic);
  const steps = Math.max(1, spline.resolution || resolution || 12);
  const radii = spline.radius ?? null;
  const tilts = spline.tilt ?? null;
  const out = { points: [], radius: [], tilt: [], cyclic, steps, at: [], segments: Math.max(1, cyclic ? n : n - 1) };
  const add = (p, i, t) => {
    out.points.push([p[0], p[1], p[2] ?? 0]);
    out.radius.push(radii ? between(radii, i, t, n, cyclic, spline.radiusMode) : 1);
    out.tilt.push(tilts ? between(tilts, i, t, n, cyclic, spline.tiltMode) : 0);
    out.at.push((i + t) / Math.max(1, cyclic ? n : n - 1));
  };
  const order = Math.max(2, Math.min(spline.order ?? 4, 6));
  if (spline.kind === 'NURBS' && nurbsWorks(spline, n, order)) {
    const knots = curveKnots(n, order, cyclic, spline.endpoint, spline.bezierKnots);
    const [from, to] = [knots[order - 1], knots[cyclic ? n + order - 1 : n]];
    const total = steps * (cyclic ? n : n - 1);
    for (let k = 0; k < total; k++) {
      const u = from + ((to - from) * k) / (cyclic ? total : total - 1);
      const [first, N] = basis(knots, order, u, cyclic ? n + order - 1 : n);
      let [x, y, z, w, r, a] = [0, 0, 0, 0, 0, 0];
      for (let j = 0; j < order; j++) {
        const i = (first + j) % n;
        const p = spline.points[i];
        const f = N[j] * (p[3] ?? 1);
        x += f * p[0]; y += f * p[1]; z += f * (p[2] ?? 0); w += f; r += f * (radii?.[i] ?? 1); a += f * (tilts?.[i] ?? 0);
      }
      out.points.push([x / w, y / w, z / w]);
      out.radius.push(r / w);
      out.tilt.push(a / w);
      out.at.push(k / total);
    }
  } else if (spline.kind === 'NURBS' || (spline.kind !== 'BEZIER' && !spline.handles)) spline.points.forEach((p, i) => add(p, i, 0));
  else {
    const pts = plain(spline, steps);
    pts.forEach((p, k) => { const i = Math.floor(k / steps); if (pts.length === n) add(p, k, 0); else if (!cyclic && i >= n - 1) { add(p, n - 1, 0); out.radius.splice(-1, 1, radii?.[n - 1] ?? 1); out.tilt.splice(-1, 1, tilts?.[n - 1] ?? 0); } else add(p, i, (k % steps) / steps); });
  }
  // A closed Bézier starts where its last point is, and an open one's ends look along their handles.
  if (cyclic && spline.kind === 'BEZIER') out.first = (n - 1) * steps;
  if (spline.kind === 'BEZIER' && spline.handles?.length === n && n > 1) {
    if (!cyclic) { const away = (a, b) => { const d = v3.sub(b, a); return v3.len(d) > 1e-6 ? v3.norm(d) : null; }; const ends = [away(spline.points[0], spline.handles[0][1]), away(spline.handles[n - 1][0], spline.points[n - 1])]; if (ends[0] && ends[1]) out.ends = ends; }
  }
  if (spline.kind === 'NURBS' && !cyclic && n > 1 && nurbsWorks(spline, n, order)) { const away = (a, b) => v3.norm(v3.sub([b[0], b[1], b[2] ?? 0], [a[0], a[1], a[2] ?? 0])); out.ends = [away(spline.points[0], spline.points[1]), away(spline.points[n - 2], spline.points[n - 1])]; }
  if (spline.kind === 'BEZIER' && spline.handles?.length === n && out.points.length === (cyclic ? n * steps : (n - 1) * steps + 1)) {
    out.bends = out.points.map((_, k) => {
      const i = Math.min(Math.floor(k / steps), cyclic ? n - 1 : Math.max(0, n - 2));
      const t = (k - i * steps) / steps;
      const j = (i + 1) % n;
      const [a, b, c, d] = [spline.points[i], spline.handles[i][1], spline.handles[j][0], spline.points[j]];
      return [0, 1, 2].map((q) => { const [A, B, C, D] = [a, b, c, d].map((v) => v[q] ?? 0); return (1 - t) * (A - 2 * B + C) + t * (B - 2 * C + D); });
    });
  }
  // A point on top of the one before says nothing about direction.
  const keep = out.points.map((p, i) => { const q = i ? out.points[i - 1] : cyclic ? out.points.at(-1) : null; return !q || out.points.length < 2 || v3.len(v3.sub(p, q)) > 1e-6 || (i === 0 && out.points.length < 3); });
  if (!keep.every(Boolean)) for (const key of ['points', 'radius', 'tilt', 'at', ...(out.bends ? ['bends'] : [])]) out[key] = out[key].filter((_, i) => keep[i]);
  return out;
}

// ─────────────── the shape drawn along it

/** The bevel's outline in the plane across the curve, up being +y: { ring: [[x, y]], closed }. */
export function bevelOutline({ extrude = 0, bevelDepth = 0, bevelResolution = 4, fillMode = 'FULL', bevelMode, bevelProfile }) {
  if (bevelDepth <= 0) return extrude > 0 ? { ring: [[0, extrude], [0, -extrude]], closed: false } : null;
  const steps = Math.max(0, Math.round(bevelResolution)) + 1;
  const drawn = bevelMode === 'PROFILE' ? profilePoints(bevelProfile, steps) : null;
  const quarter = (from, up) => {
    const out = [];
    const q = Math.round(from / (Math.PI / 2));
    for (let k = 0; k <= steps; k++) {
      // A drawn corner goes one way and the other by turns, so that its ends always meet.
      if (drawn) { const [x, y] = drawn[q % 2 ? k : steps - k]; out.push([(q < 2 ? -x : x) * bevelDepth, (q === 0 || q === 3 ? y : -y) * bevelDepth + up]); continue; }
       const a = from + ((Math.PI / 2) * k) / steps;
      out.push([-Math.sin(a) * bevelDepth, Math.cos(a) * bevelDepth + up]);
    }
    return out;
  };
  if (fillMode === 'FULL' && !(extrude > 0) && !drawn) {
    const n = steps * 2 + 2;
    return { ring: Array.from({ length: n }, (_, k) => { const a = Math.PI * (1 + (2 * (k + 1)) / n); return [Math.cos(a) * bevelDepth, Math.sin(a) * bevelDepth]; }), closed: true };
  }
  // A quarter turn at a time from the top over the left side; without extrusion the quarters share their ends.
  const e = extrude > 0 ? extrude : 0;
  const shared = e > 0 ? 0 : 1;
  const [back, front] = [quarter(0, e), quarter(Math.PI / 2, -e)];
  const ring = [];
  if (fillMode === 'BACK') { ring.push(...back); if (e) ring.push([-bevelDepth, -e]); return { ring, closed: false }; }
  if (fillMode === 'FRONT') { if (e) ring.push([-bevelDepth, e]); ring.push(...front); return { ring, closed: false }; }
  ring.push(...back, ...front.slice(shared));
  if (fillMode === 'HALF') return { ring, closed: false };
  return { ring: [...ring, ...quarter(Math.PI, -e).slice(1), ...quarter(Math.PI * 1.5, e).slice(shared, -1)], closed: true };
}

// ─────────────── which way it faces along the curve

const perpendicular = (t) => {
  // Across the curve and as far down as it goes; a curve going straight up has its own y as the world's.
  const flat = Math.hypot(t[0], t[1]);
  if (flat < 1e-6) return t[2] >= 0 ? [0, 1, 0] : [0, -1, 0];
  return v3.norm(v3.sub(v3.mul(t, t[2]), [0, 0, 1]));
};
const turn = (v, axis, angle) => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return v3.add(v3.add(v3.mul(v, c), v3.mul(v3.cross(axis, v), s)), v3.mul(axis, v3.dot(axis, v) * (1 - c)));
};

/** The frame part of the way from one to the next, turned the short way round. */
function between2(a, b, f) {
  const turned = ({ up, side }) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(...side), new Vector3(...up), new Vector3(...side).cross(new Vector3(...up))));
  const q = turned(a).slerp(turned(b), f);
  return { up: new Vector3(0, 1, 0).applyQuaternion(q).toArray(), side: new Vector3(1, 0, 0).applyQuaternion(q).toArray() };
}

/** Twist spread out: each round a frame goes half the way to the middle one of those beside it, turned back to look along the curve. */
function evened(dir, up, side, rounds, cyclic) {
  const n = dir.length;
  const q = dir.map((t, i) => { const y = new Vector3(...up[i]); const x = side ? new Vector3(...(Array.isArray(side[0]) ? side[i] : side)) : y.clone().cross(new Vector3(...t)); return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y))); });
  const look = new Vector3();
  for (let round = 0; round < rounds; round++) {
    let [one, two, left] = cyclic ? [n - 1, 0, n] : [1, 2, n - 2];
    let before = q[(one + n - 1) % n].clone();
    while (left--) {
      const mid = before.clone().slerp(q[two], 0.5).normalize();
      look.set(0, 0, 1).applyQuaternion(mid).normalize();
      const turned = new Quaternion().setFromUnitVectors(look, new Vector3(...dir[one])).multiply(mid).slerp(q[one], 0.5).normalize();
      before = q[one];
      q[one] = turned;
      one = two;
      two = (two + 1) % n;
    }
  }
  return [q.map((x) => new Vector3(0, 1, 0).applyQuaternion(x).toArray()), q.map((x) => new Vector3(1, 0, 0).applyQuaternion(x).toArray())];
}
/** Direction and up at each point. */
function frames(walk, twist, smooth = 0) {
  const { points, cyclic } = walk;
  const n = points.length;
  const dir = points.map((p, i) => {
    if (walk.ends && !cyclic && (i === 0 || i === n - 1)) return walk.ends[i ? 1 : 0];
    const before = i > 0 || cyclic ? v3.norm(v3.sub(p, points[(i + n - 1) % n])) : null;
    const after = i < n - 1 || cyclic ? v3.norm(v3.sub(points[(i + 1) % n], p)) : null;
    if (!before || !after) return before ?? after;
    const sum = v3.add(before, after);
    return v3.len(sum) > 1e-6 ? v3.norm(sum) : before;
  });
  let up = dir.map(perpendicular);
  let side = null;
  if (twist === 'TANGENT' && (n > 2 || cyclic)) {
    if (walk.bends) {
      // Up is away from where the curve bends to; where it runs straight the one before is kept.
      let held = null;
      up = dir.map((t, i) => {
        const b = walk.bends[i];
        const across = v3.sub(b, v3.mul(t, v3.dot(b, t)));
        if (v3.len(across) > 1e-6 * (1 + v3.len(b))) held = v3.mul(v3.norm(across), -1);
        return held ?? up[i];
      });
    } else {
      // Only Bézier curves know a direction of their own: the others stand still.
      up = dir.map(() => [0, 0, 1]);
      side = [-1, 0, 0];
    }
  } else if (twist !== 'Z_UP') {
    // Carried along with the least turning; a closed curve spreads what is left over evenly.
    const carry = (u, a, b) => { const axis = v3.cross(a, b); const s = v3.len(axis); if (s < 1e-9) return u; return turn(u, v3.mul(axis, 1 / s), Math.atan2(s, v3.dot(a, b))); };
    // A closed curve sets out from the point before its first.
    const at = (i) => (i + (walk.first ?? 0) + (cyclic ? n - 1 : 0)) % n;
    for (let i = 1; i < n; i++) up[at(i)] = carry(up[at(i - 1)], dir[at(i - 1)], dir[at(i)]);
    if (cyclic && n > 2) {
      const [a, b] = [at(n - 1), at(0)];
      const back = carry(up[a], dir[a], dir[b]);
      const angle = Math.atan2(v3.dot(v3.cross(back, up[b]), dir[b]), v3.dot(back, up[b]));
      for (let i = 0; i < n; i++) up[at(i)] = turn(up[at(i)], dir[at(i)], (angle * (i + 1)) / n);
    }
  }
  // Only the carried frames take the points' own turn after they are evened out.
  let turned = false;
  if (smooth > 0 && n > 2 && (twist === 'TANGENT' || twist === 'Z_UP')) { side = up.map((u, i) => turn(side ?? v3.cross(u, dir[i]), dir[i], walk.tilt[i] || 0)); up = up.map((u, i) => turn(u, dir[i], walk.tilt[i] || 0)); turned = true; }
  if (smooth > 0 && n > 2) [up, side] = evened(dir, up, side, Math.floor((walk.steps ?? 12) * smooth), cyclic);
  return dir.map((t, i) => {
    const a = turned ? 0 : walk.tilt[i];
    const own = Array.isArray(side?.[0]) ? side[i] : side;
    return { t, up: a ? turn(up[i], t, a) : up[i], side: own ? (a ? turn(own, t, a) : own) : v3.cross(a ? turn(up[i], t, a) : up[i], t) };
  });
}

/**
 * A curve's first spline as a path to go along: { length, at(share) → { point, way, up, radius } } with the share along its length, or null.
 * `plain` gives the points of the kinds doc.js knows.
 */
export function curvePath(curve, plain) {
  const spline = (curve?.splines ?? []).find((s) => s.points.length > 1);
  if (!spline) return null;
  const walk = walkSpline(spline, curve.resolution, plain);
  const n = walk.points.length;
  if (n < 2) return null;
  // Y along it and Z away from the way the frames look, turned evenly from one point to the next.
  let turns = frames(walk, curve.twist, curve.twistSmooth).map(({ t, up }) => { const z = new Vector3(...up).negate(); const y = new Vector3(...t); return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(y.clone().cross(z), y, z)); });
  // A closed Bézier's path sets out from its last point.
  if (spline.kind === 'BEZIER' && walk.first) { const from = (list) => [...list.slice(walk.first), ...list.slice(0, walk.first)]; turns = from(turns); walk.points = from(walk.points); walk.radius = from(walk.radius); }
  const last = walk.cyclic ? n : n - 1;
  const reach = [0];
  for (let i = 0; i < last; i++) reach.push(reach[i] + v3.dist(walk.points[i], walk.points[(i + 1) % n]));
  const length = reach.at(-1);
  return {
    length, points: walk.points, cyclic: walk.cyclic,
    /** The way it runs at a share of its length, rounded over the corners of its pieces. */
    runs(share) {
      const wanted = Math.max(0, Math.min(1, share)) * length;
      let i = 0;
      while (i < reach.length - 2 && reach[i + 1] <= wanted) i++;
      const t = (wanted - reach[i]) / (reach[i + 1] - reach[i] || 1);
      const p = (k) => walk.points[walk.cyclic ? (k + n) % n : Math.max(0, Math.min(n - 1, k))];
      const w = [-((1 - t) ** 2) / 2, (3 * t * t - 4 * t) / 2, (1 + 2 * t - 3 * t * t) / 2, (t * t) / 2];
      return [0, 1, 2].map((k) => w[0] * p(i - 1)[k] + w[1] * p(i)[k] + w[2] * p(i + 1)[k] + w[3] * p(i + 2)[k]);
    },
    at(share) {
      const wanted = Math.max(0, Math.min(1, share)) * length;
      let [lo, hi] = [0, reach.length - 1];
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (reach[mid] <= wanted) lo = mid; else hi = mid; }
      const [i, j] = [lo, (lo + 1) % n];
      const t = (wanted - reach[lo]) / (reach[lo + 1] - reach[lo] || 1);
      const face = turns[i].clone().slerp(turns[j], t);
      return { point: v3.lerp(walk.points[i], walk.points[j], t), way: new Vector3(0, 1, 0).applyQuaternion(face).toArray(), up: new Vector3(0, 0, 1).applyQuaternion(face).toArray(), radius: walk.radius[i] + (walk.radius[j] - walk.radius[i]) * t };
    },
  };
}

// ─────────────── filling flat curves

const area2 = (ring) => { let s = 0; for (let i = 0; i < ring.length; i++) { const [a, b] = [ring[i], ring[(i + 1) % ring.length]]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
function insideRing(pt, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i], ring[j]];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}
/** How deep each ring lies within the others: even is an outline, odd a hole. */
const depths = (rings) => { const size = rings.map((r) => Math.abs(area2(r))); return rings.map((r, i) => rings.reduce((s, o, j) => s + (j !== i && size[j] > size[i] && insideRing(r[0], o) ? 1 : 0), 0)); };

/** Triangles between outlines and their holes: [[ring, point] × 3]. */
function fillRings(rings) {
  const depth = depths(rings);
  const out = [];
  rings.forEach((ring, i) => {
    if (depth[i] % 2) return;
    const holes = rings.map((_, j) => j).filter((j) => depth[j] === depth[i] + 1 && insideRing(rings[j][0], ring));
    const wanted = Math.abs(area2(ring)) - holes.reduce((s, j) => s + Math.abs(area2(rings[j])), 0);
    // The quick way to fill now and then stumbles over where an outline starts: the best of a few starts.
    let best = null;
    for (let k = 0; k < 8 && !(best?.off <= 1e-6 * Math.abs(wanted)); k++) {
      const order = [i, ...holes].map((j) => rings[j].map((_, q) => [j, (q + Math.floor((rings[j].length * k) / 8)) % rings[j].length]));
      const flat = order.map((list) => list.map(([j, q]) => new Vector2(rings[j][q][0], rings[j][q][1])));
      const names = order.flat();
      const tris = ShapeUtils.triangulateShape(flat[0], flat.slice(1)).map((t) => t.map((q) => names[q]));
      const off = Math.abs(tris.reduce((s, t) => s + Math.abs(area2(t.map(([j, q]) => rings[j][q]))), 0) - wanted);
      if (!best || off < best.off) best = { off, tris };
    }
    out.push(...best.tris);
  });
  return out;
}

// ─────────────── the whole surface

/**
 * The rings of a walk between two places, 0…1 along it: numbers of points, whole and parts. RESOLUTION counts points, SPLINE measures length, SEGMENTS
 * finds the piece by length and counts points in it. Null when nothing is left. A closed curve is never cut.
 */
function cut(walk, start, end, startBy, endBy) {
  if (walk.cyclic || ((start <= 0 && end >= 1))) return walk;
  const n = walk.points.length;
  if (n < 2) return walk;
  const reach = [0];
  for (let i = 1; i < n; i++) reach.push(reach[i - 1] + v3.dist(walk.points[i], walk.points[i - 1]));
  const length = reach[n - 1];
  const place = (f, by) => {
    if (by === 'SPLINE') { for (let i = 0; i < n - 1; i++) if (reach[i + 1] / length > f) return i + (f * length - reach[i]) / (reach[i + 1] - reach[i]); return f * (n - 1); }
    if (by === 'SEGMENTS') {
      const each = Math.max(1, Math.round((n - 1) / walk.segments));
      for (let i = 0; i < n - 1; i += each) { const j = Math.min(n - 1, i + each); if (reach[j] / length > f) return i + ((f - reach[i] / length) / ((reach[j] - reach[i]) / length)) * (j - i); }
    }
    return f * (n - 1);
  };
  const [a, b] = [Math.max(0, place(start, startBy)), Math.min(n - 1, place(end, endBy))];
  const [first, last] = [Math.floor(a), Math.floor(b)];
  if (last < first) return null;
  const stops = [a];
  for (let i = first + 1; i <= last; i++) stops.push(i);
  if (b > last || stops.length < 2) stops.push(b);
  const mix = (list, f) => { const i = Math.min(n - 2, Math.floor(f)); const t = f - i; const [p, q] = [list[i], list[i + 1]]; return Array.isArray(p) ? v3.lerp(p, q, t) : p + (q - p) * t; };
  return { points: stops.map((f) => mix(walk.points, f)), radius: stops.map((f) => mix(walk.radius, f)), tilt: stops.map((f) => mix(walk.tilt, f)), at: stops.map((f) => f / (n - 1)), cyclic: false, stops };
}

/** A taper curve's height over its length from left to right, as a factor. */
function taperAt(taper, plain) {
  const walk = taper && walkSpline(taper.splines[0], taper.resolution, plain);
  if (!walk?.points.length) return () => 1;
  const pts = walk.points;
  const [x0, x1] = [pts[0][0], pts.at(-1)[0]];
  return (f) => {
    const x = x0 + (x1 - x0) * f;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      if ((a[0] <= x && x <= b[0]) || (b[0] <= x && x <= a[0])) return b[0] === a[0] ? a[1] : a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
    }
    return f < 0.5 ? pts[0][1] : pts.at(-1)[1];
  };
}

/** The mesh of a curve. `plain` is doc.js's sampleSpline; `bevel` and `taper` are the data of the curves it names. */
export function fullCurveMesh(curve, plain, { bevel = null, taper = null } = {}) {
  const mesh = createMesh();
  const flat = curve.dimensions === '2D';
  const fill = curve.fillMode ?? (curve.fill ? 'HALF' : 'FULL');
  const offset = curve.offset ?? 0;
  const walks = (curve.splines ?? []).filter((s) => s.points.length).map((s) => { const w = walkSpline(s, curve.resolution, plain); w.look = [s.material ?? 0, s.smooth !== false, s.group ?? 0]; return w; }).filter((w) => w.points.length);
  const outlines = bevel ? bevel.splines.map((s) => { const w = walkSpline(s, bevel.resolution, plain); return { ring: w.points.map((p) => [flat ? -p[0] : p[0], -p[1]]), closed: w.cyclic }; }).filter((o) => o.ring.length > 1) : [bevelOutline({ ...curve, fillMode: fill })].filter(Boolean);
  const filled = flat && fill !== 'FULL';
  if (!outlines.length && !filled) {
    // Nothing to sweep: the line itself.
    for (const w of walks) {
      const base = mesh.verts.length;
      const n = w.points.length;
      mesh.verts.push(...w.points.map((p) => (flat ? [p[0], p[1], 0] : p)));
      for (let i = 0; i + 1 < n; i++) mesh.loose.push([base + i, base + i + 1]);
      if (w.cyclic && n > 2) mesh.loose.push([base + n - 1, base]);
    }
    return mesh;
  }
  const taperOf = taperAt(taper, plain);
  const closed = filled ? walks.filter((w) => w.cyclic && w.points.length > 2) : [];
  const depth = new Map();
  // Splines of different groups, the letters of a text, do not cut holes into each other.
  const groups = new Map();
  for (const w of closed) { if (!groups.has(w.look[2])) groups.set(w.look[2], []); groups.get(w.look[2]).push(w); }
  for (const list of groups.values()) depths(list.map((w) => w.points)).forEach((d, i) => depth.set(list[i], d));
  const rims = [];
  const rimLooks = [];
  // What each face is made of and how it shades, spline by spline.
  const looks = [];
  const marked = (look) => { while (looks.length < mesh.faces.length) looks.push(look); };

  for (const whole of walks) {
    const w = cut(whole, curve.bevelStart ?? 0, curve.bevelEnd ?? 1, curve.bevelStartBy, curve.bevelEndBy);
    if (!w) continue;
    const n = w.points.length;
    const size = w.radius.map((r, i) => { const f = taper ? taperOf(curve.taperRange === 'PART' || !w.stops ? i / Math.max(1, w.cyclic ? n : n - 1) : w.stops[i] / Math.max(1, whole.points.length - 1)) : 1; return taper && curve.taperRadius === 'OVERRIDE' ? f : taper && curve.taperRadius === 'ADD' ? r + f : r * f; });
    let place;
    if (flat) {
      // Outwards in the plane, longer at a corner so that the sides keep their distance. An outline goes one way round, a hole the other.
      const around = depth.has(whole) ? (area2(whole.points) > 0 ? 1 : -1) * (depth.get(whole) % 2 ? -1 : 1) : 1;
      const side = w.points.map((p, i) => {
        const step = (a, b) => { const d = [b[0] - a[0], b[1] - a[1]]; const l = Math.hypot(...d) || 1; return [d[1] / l, -d[0] / l]; };
        const before = i > 0 || w.cyclic ? step(w.points[(i + n - 1) % n], p) : null;
        const after = i < n - 1 || w.cyclic ? step(p, w.points[(i + 1) % n]) : null;
        if (!before || !after) return before ?? after ?? [0, 0];
        const m = [before[0] + after[0], before[1] + after[1]];
        const l2 = m[0] * m[0] + m[1] * m[1];
        // The far end of a very sharp corner is held back.
        return l2 < 1e-4 ? before : [(m[0] * 2) / l2, (m[1] * 2) / l2];
      });
      place = (i, [x, y]) => { const d = (-x + offset) * size[i] * around; return [w.points[i][0] + side[i][0] * d, w.points[i][1] + side[i][1] * d, -y * size[i]]; };
      if (depth.has(whole)) { rims.push(w.points.map((_, i) => place(i, [0, 0]))); rimLooks.push(whole.look); }
    } else {
      const all = frames(whole, curve.twist, curve.twistSmooth);
      // A ring at a cut lies straight between the two beside it.
      const at = w.stops ? w.stops.map((f) => { const i = Math.min(whole.points.length - 2, Math.floor(f)); const [a, b] = [all[i], all[i + 1]]; return between2(a, b, f - i); }) : all;
      place = (i, [x, y]) => { const { up, side } = at[i]; return v3.add(w.points[i], v3.add(v3.mul(side, (x - offset) * size[i]), v3.mul(up, y * size[i]))); };
    }
    for (const { ring, closed: round } of outlines) {
      const m = ring.length;
      const base = mesh.verts.length;
      for (let i = 0; i < n; i++) for (const q of ring) mesh.verts.push(place(i, q));
      // A flat curve's sides look away from what it encloses.
      const mirrored = flat && Boolean(bevel) === (depth.has(whole) && area2(whole.points) * (depth.get(whole) % 2 ? -1 : 1) < 0);
      const quad = (a, b, c, d) => mesh.faces.push(mirrored ? [d, c, b, a] : [a, b, c, d]);
      for (let i = 0; i < (w.cyclic ? n : n - 1); i++) {
        const j = (i + 1) % n;
        if (j === i) continue;
        for (let k = 0; k < (round ? m : m - 1); k++) { const l = (k + 1) % m; quad(base + i * m + k, base + i * m + l, base + j * m + l, base + j * m + k); }
      }
      if (curve.fillCaps && !w.cyclic && n > 1 && m > 2) {
        const tris = ShapeUtils.triangulateShape(ring.map((q) => new Vector2(q[0], q[1])), []);
        for (const [row, back] of [[0, false], [n - 1, true]]) {
          const cap = mesh.verts.length;
          for (const q of ring) mesh.verts.push(place(row, q));
          for (const t of tris) mesh.faces.push((back ? [t[0], t[1], t[2]] : [t[2], t[1], t[0]]).map((k) => cap + k));
        }
      }
    }
    marked(whole.look);
  }
  if (rims.length) {
    const families = new Map();
    rimLooks.forEach((look, i) => { if (!families.has(look[2])) families.set(look[2], []); families.get(look[2]).push(i); });
    const tris = [...families.values()].flatMap((list) => fillRings(list.map((i) => rims[i])).map((t) => t.map(([r, k]) => [list[r], k])));
    const high = (bevel ? 0 : (curve.extrude ?? 0) + (curve.bevelDepth ?? 0));
    const both = fill === 'HALF' && high > 0;
    for (const [z, down, on] of [[high, false, fill !== 'BACK'], [-high, true, both || fill === 'BACK']]) {
      if (!on) continue;
      const base = [];
      for (const r of rims) { base.push(mesh.verts.length); mesh.verts.push(...r.map((p) => [p[0], p[1], z])); }
      for (const t of tris) { mesh.faces.push((down ? [t[2], t[1], t[0]] : t).map(([r, k]) => base[r] + k)); marked(rimLooks[t[0][0]]); }
    }
  }
  mesh.smooth = Boolean(curve.smooth);
  if (looks.some((l) => l[0])) mesh.faceMat = looks.map((l) => l[0]);
  if (mesh.smooth && looks.some((l) => !l[1])) mesh.faceSmooth = looks.map((l) => l[1]);
  return mesh;
}
