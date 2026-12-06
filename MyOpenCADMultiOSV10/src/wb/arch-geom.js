// BIM workbench geometry: polygons in plan (offsets with mitred corners, areas), wall bodies from axis lines,
// member profiles (rectangular, I / H, C, L, round), roofs from slope planes, stair profiles, window and door
// parts, furniture boxes. Everything is in millimetres; plans lie in planes parallel to XY (height along +Z).
import { codeError } from '../core/document.js';
import { polygonFace, prism, polyhedron } from '../core/geom.js';
import { vadd, vsub, vscale, vdot, vcross, vlen, vnorm } from '../core/placement.js';
import { shapePolylines, chainPolylines, dist } from './draft-geom.js';

export const D2R = Math.PI / 180;

// ───────────────────────── plan polygons

/** Twice the signed area of a polygon in XY (positive: counter-clockwise). */
export function signedArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i]; const b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
}

export const polygonArea = (pts) => Math.abs(signedArea(pts));
export const ccw = (pts) => (signedArea(pts) < 0 ? pts.slice().reverse() : pts.slice());
export function perimeter(pts, closed = true) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  if (closed && pts.length > 2) s += dist(pts[pts.length - 1], pts[0]);
  return s;
}
export function centroid2(pts) {
  const A = signedArea(pts);
  if (Math.abs(A) < 1e-12) return vscale(pts.reduce((s, p) => vadd(s, p), [0, 0, 0]), 1 / Math.max(1, pts.length));
  let cx = 0; let cy = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i]; const b = pts[(i + 1) % pts.length]; const k = a[0] * b[1] - b[0] * a[1]; cx += (a[0] + b[0]) * k; cy += (a[1] + b[1]) * k; }
  return [cx / (6 * A), cy / (6 * A), pts[0][2] ?? 0];
}

/** Points without repeats (and without the first repeated at the end of a closed one). */
export function dedupe(points, closed) {
  const out = [];
  for (const p of points) if (!out.length || dist(out[out.length - 1], p) > 1e-7) out.push([p[0], p[1], p[2] ?? 0]);
  if (closed && out.length > 2 && dist(out[0], out[out.length - 1]) < 1e-7) out.pop();
  return out;
}

const leftNormal = (a, b) => { const d = [b[0] - a[0], b[1] - a[1]]; const l = Math.hypot(d[0], d[1]); if (l < 1e-12) return [0, 0]; return [-d[1] / l, d[0] / l]; };

/**
 * A polyline moved sideways by `d` (positive: to the left of its direction) with mitred corners (the mitre is
 * limited to 8 × d at very sharp turns). z stays.
 */
export function offsetPolyline(pts, d, closed = false) {
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? pts[i - 1] : closed ? pts[n - 1] : null;
    const next = i < n - 1 ? pts[i + 1] : closed ? pts[0] : null;
    const n1 = prev ? leftNormal(prev, pts[i]) : null;
    const n2 = next ? leftNormal(pts[i], next) : null;
    let m;
    if (n1 && n2) {
      const k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
      m = k < 1e-6 ? n2 : [(n1[0] + n2[0]) / k, (n1[1] + n2[1]) / k];
      const ml = Math.hypot(m[0], m[1]);
      if (ml > 8) m = [(m[0] / ml) * 8, (m[1] / ml) * 8];
    } else m = n1 ?? n2;
    out.push([pts[i][0] + m[0] * d, pts[i][1] + m[1] * d, pts[i][2]]);
  }
  return out;
}

/** Point in polygon (XY, even-odd). */
export function insidePolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]; const b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Polylines [{ points, closed }] of a built shape's edges, chained where their ends meet. */
export function shapeChains(shape) {
  const chains = chainPolylines(shapePolylines(shape).map((pl) => dedupe(pl, false)).filter((pl) => pl.length >= 2), 1e-5);
  return chains.map((pts) => {
    const closed = pts.length > 3 && dist(pts[0], pts[pts.length - 1]) < 1e-5;
    return { points: dedupe(pts, closed), closed };
  });
}

/** A solid from a plan polygon extruded by a vector (holes are cut out). */
export function extrudePolygon(R, outer, height, holes = [], dir = [0, 0, 1]) {
  if (outer.length < 3) throw codeError('badValue', 'polygon');
  let s = prism(R, polygonFace(R, outer), vscale(vnorm(dir), height));
  for (const h of holes) if (h.length >= 3) s = s.cut(prism(R, polygonFace(R, h.map((p) => vsub(p, vscale(vnorm(dir), 1)))), vscale(vnorm(dir), height + 2)));
  return s;
}

// ───────────────────────── walls

/** Offsets of the two faces of a wall from its axis (left, right; left is positive) for an alignment. */
export function wallSides(width, align) {
  if (align === 'Left') return [width, 0];
  if (align === 'Right') return [0, -width];
  return [width / 2, -width / 2];
}

/**
 * The plan outline of a wall along an axis polyline: { outer, inner } (inner: the hole of a closed loop).
 * Corners are mitred, so walls of one axis join cleanly. `ends` ({ start, end }, each { left, right } plan
 * points or null) replaces the square end caps of an open axis where it joins another wall (wallJoinEnds).
 */
export function wallOutline(points, closed, width, align, ends = null) {
  const pts = dedupe(points, closed);
  if (pts.length < 2) throw codeError('badValue', 'wall axis');
  const [l, r] = wallSides(width, align);
  const left = offsetPolyline(pts, l, closed); const right = offsetPolyline(pts, r, closed);
  if (!closed && ends) {
    const at = (list, i, q) => { if (q) list[i] = [q[0], q[1], pts[i][2]]; };
    const n = pts.length - 1;
    at(left, 0, ends.start?.left); at(right, 0, ends.start?.right);
    at(left, n, ends.end?.left); at(right, n, ends.end?.right);
  }
  if (!closed) return { outer: ccw([...left, ...right.reverse()]), inner: null };
  const [a, b] = polygonArea(left) >= polygonArea(right) ? [left, right] : [right, left];
  return { outer: ccw(a), inner: polygonArea(b) > 1e-9 ? ccw(b) : null };
}

/** The body of a wall: each axis chain's outline extruded by the height, fused. */
export function wallBody(R, chains, { width, height, align }) {
  const outlines = chains.map((c) => wallOutline(c.points, c.closed, width, align, c.ends ?? null));
  let body = null;
  for (const o of outlines) {
    const s = extrudePolygon(R, o.outer, height, o.inner ? [o.inner] : []);
    body = body ? body.fuse(s) : s;
  }
  if (!body) throw codeError('noShape', 'wall');
  return { body, outlines };
}

// ───────────────────────── joins between separate walls

const unit2 = (a, b) => { const d = [b[0] - a[0], b[1] - a[1]]; const l = Math.hypot(d[0], d[1]); return l < 1e-9 ? null : [d[0] / l, d[1] / l]; };
const left2 = (u) => [-u[1], u[0]];
const cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];
const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
const plan = (p) => [p[0], p[1]];
/** The line parallel to direction u through p, moved sideways by o (positive: left). */
const sideLine = (p, u, o) => ({ p: [p[0] - u[1] * o, p[1] + u[0] * o], d: u });
/** Where two plan lines cross (null when parallel). */
function crossing(a, b) {
  const den = cross2(a.d, b.d);
  if (Math.abs(den) < 1e-9) return null;
  const w = [b.p[0] - a.p[0], b.p[1] - a.p[1]];
  const t = cross2(w, b.d) / den;
  return [a.p[0] + t * a.d[0], a.p[1] + t * a.d[1]];
}

/** Within how far (mm, in plan) two axis ends count as meeting. */
export const JOIN_TOLERANCE = 1;

/**
 * The end caps of an open wall axis where it meets other walls, so that the walls fill the corner exactly once:
 * where its end meets another wall's axis end (an L) both are cut along the mitre through the crossings of their
 * faces; where its end stops on (or inside) another wall's axis away from its ends (a T), it is trimmed to that
 * wall's near face. `others`: [{ chains: [{ points, closed }], width, align }] in the same plan coordinates.
 * Returns { start, end } with { left, right } plan points (of this axis' own direction) or null.
 */
export function wallJoinEnds(points, { width, align }, others, tol = JOIN_TOLERANCE) {
  const pts = dedupe(points, false);
  const out = { start: null, end: null };
  if (pts.length < 2) return out;
  const [l, r] = wallSides(width, align);
  for (const which of ['start', 'end']) {
    // The last segment, pointing into the junction, and its face offsets seen that way.
    const Q = plan(which === 'end' ? pts[pts.length - 1] : pts[0]);
    const P = plan(which === 'end' ? pts[pts.length - 2] : pts[1]);
    const u = unit2(P, Q);
    if (!u) continue;
    const [aL, aR] = which === 'end' ? [l, r] : [-r, -l];
    const limit = (q, w2) => q && Math.hypot(q[0] - Q[0], q[1] - Q[1]) <= 10 * Math.max(width, w2);
    let caps = null;
    // L: another axis starts or ends here.
    for (const o of others) {
      if (caps) break;
      const [bl, br] = wallSides(o.width, o.align);
      for (const c of o.chains) {
        if (caps || c.closed || c.points.length < 2) continue;
        const cp = c.points.map(plan);
        for (const [J, N, sides] of [[cp[0], cp[1], [bl, br]], [cp[cp.length - 1], cp[cp.length - 2], [-br, -bl]]]) {
          if (Math.hypot(J[0] - Q[0], J[1] - Q[1]) > tol) continue;
          const v = unit2(J, N);
          if (!v || Math.abs(cross2(u, v)) < 0.02) continue;
          const cl = crossing(sideLine(Q, u, aL), sideLine(J, v, sides[0]));
          const cr = crossing(sideLine(Q, u, aR), sideLine(J, v, sides[1]));
          if (limit(cl, o.width) && limit(cr, o.width)) { caps = [cl, cr]; break; }
        }
      }
    }
    // T: the end stops on another wall, between its ends.
    for (const o of others) {
      if (caps) break;
      const [bl, br] = wallSides(o.width, o.align);
      for (const c of o.chains) {
        if (caps) break;
        const cp = c.points.map(plan);
        const n = c.closed ? cp.length : cp.length - 1;
        for (let i = 0; i < n && !caps; i++) {
          const S = cp[i]; const E = cp[(i + 1) % cp.length];
          const e = unit2(S, E);
          if (!e || Math.abs(cross2(u, e)) < 0.02) continue;
          const len = Math.hypot(E[0] - S[0], E[1] - S[1]);
          const rel = [Q[0] - S[0], Q[1] - S[1]];
          const t = dot2(rel, e);
          if (t < -tol || t > len + tol) continue;
          const s = dot2(rel, left2(e));
          if (s < br - tol || s > bl + tol) continue;
          // The face toward the rest of this wall.
          const far = dot2([P[0] - S[0], P[1] - S[1]], left2(e));
          const face = sideLine(S, e, far >= (bl + br) / 2 ? bl : br);
          const cl = crossing(sideLine(Q, u, aL), face);
          const cr = crossing(sideLine(Q, u, aR), face);
          if (limit(cl, o.width) && limit(cr, o.width)) caps = [cl, cr];
        }
      }
    }
    if (caps) out[which] = which === 'end' ? { left: caps[0], right: caps[1] } : { left: caps[1], right: caps[0] };
  }
  return out;
}

// ───────────────────────── member profiles

export const PROFILES = ['Rectangular', 'I', 'H', 'C', 'L', 'T', 'Round', 'Tube'];

/** The profile outline (centred on the origin, x across, y up) or a circle: { points } | { radius, inner }. */
export function profileShape(kind, w, h, tw, tf) {
  const a = w / 2; const b = h / 2;
  tw = Math.min(tw, w * 0.9); tf = Math.min(tf, h * 0.45);
  switch (kind) {
    case 'I': case 'H':
      return { points: [[-a, -b], [a, -b], [a, -b + tf], [tw / 2, -b + tf], [tw / 2, b - tf], [a, b - tf], [a, b], [-a, b], [-a, b - tf], [-tw / 2, b - tf], [-tw / 2, -b + tf], [-a, -b + tf]] };
    case 'C':
      return { points: [[-a, -b], [a, -b], [a, -b + tf], [-a + tw, -b + tf], [-a + tw, b - tf], [a, b - tf], [a, b], [-a, b]] };
    case 'L':
      return { points: [[-a, -b], [a, -b], [a, -b + tf], [-a + tw, -b + tf], [-a + tw, b], [-a, b]] };
    case 'T':
      return { points: [[-tw / 2, -b], [tw / 2, -b], [tw / 2, b - tf], [a, b - tf], [a, b], [-a, b], [-a, b - tf], [-tw / 2, b - tf]] };
    case 'Round': return { radius: a };
    case 'Tube': return { radius: a, inner: Math.max(0, a - tw) };
    default: return { points: [[-a, -b], [a, -b], [a, b], [-a, b]] };
  }
}

/** Area of a profile (mm²). */
export function profileArea(kind, w, h, tw, tf) {
  const p = profileShape(kind, w, h, tw, tf);
  if (p.radius != null) return Math.PI * (p.radius ** 2 - (p.inner ?? 0) ** 2);
  return polygonArea(p.points);
}

/** Axes across a direction: x horizontal (or world X for a vertical member), y = d × x. */
export function memberFrame(d) {
  const u = vnorm(d);
  let x = Math.abs(u[2]) > 0.999 ? [1, 0, 0] : vnorm(vcross([0, 0, 1], u));
  if (vlen(x) < 1e-9) x = [1, 0, 0];
  const y = vcross(u, x);
  return { x, y, d: u };
}

/** A straight member from a to b with a profile { kind, width, depth, web, flange } (rotation in degrees about its axis). */
export function memberSolid(R, a, b, { kind, width, depth, web, flange, rotation = 0 }) {
  const L = dist(a, b);
  if (L < 1e-6) throw codeError('badValue', 'zero length');
  const f = memberFrame(vsub(b, a));
  const c = Math.cos(rotation * D2R); const s = Math.sin(rotation * D2R);
  const ax = vadd(vscale(f.x, c), vscale(f.y, s)); const ay = vadd(vscale(f.y, c), vscale(f.x, -s));
  const p = profileShape(kind, width, depth, web, flange);
  if (p.radius != null) {
    let body = R.makeCylinder(p.radius, L, a, f.d);
    if (p.inner > 1e-6) body = body.cut(R.makeCylinder(p.inner, L + 2, vsub(a, f.d), f.d));
    return body;
  }
  const pts = p.points.map(([u, v]) => vadd(a, vadd(vscale(ax, u), vscale(ay, v))));
  return prism(R, polygonFace(R, pts), vscale(f.d, L));
}

// ───────────────────────── roofs

/**
 * A roof over a closed plan polygon: each edge rises inwards at its angle (90 or more: a gable, no slope),
 * the eaves stand out by the overhang, the slab is `thickness` thick (0: a solid roof mass down to the plan).
 * Returns { body, eaveZ, ridgeZ }.
 */
export function roofBody(R, plan, { angles, angle = 30, overhang = 0, thickness = 0 }) {
  const poly = ccw(dedupe(plan, true));
  if (poly.length < 3) throw codeError('badValue', 'roof outline');
  const z0 = poly[0][2] ?? 0;
  const flat = poly.map((p) => [p[0], p[1], z0]);
  const n = flat.length;
  const slope = (i) => { const a = Number(angles?.[i]); return Number.isFinite(a) && a > 0 ? a : angle; };
  const eave = overhang > 0 ? offsetPolyline(flat, -overhang, true) : flat;
  let span = 0;
  for (const p of flat) for (const q of flat) span = Math.max(span, dist(p, q));
  const sloped = flat.map((_, i) => slope(i)).filter((a) => a < 89.9);
  const tmax = sloped.length ? Math.tan(Math.max(...sloped) * D2R) : 0;
  const top = z0 + tmax * span + thickness + 10;
  const low = thickness > 0 ? z0 - tmax * overhang - 3 * thickness - 10 : z0;
  const big = 4 * span + 1000;
  /** Everything above the slope plane of edge i (moved down by `drop`). */
  const cutter = (i, drop) => {
    const a = flat[i]; const b = flat[(i + 1) % n];
    const u = vnorm(vsub(b, a)); const w = [-u[1], u[0], 0];
    const t = Math.tan(slope(i) * D2R);
    const on = (s, r) => vadd(vadd(a, vadd(vscale(u, s), vscale(w, r))), [0, 0, t * r - drop]);
    const lo = [on(-big, -big), on(big, -big), on(big, big), on(-big, big)];
    const zt = z0 + t * big + 2 * big + top;
    const hi = lo.map((p) => [p[0], p[1], zt]);
    return polyhedron(R, [...lo, ...hi], [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]]);
  };
  const mass = (outline, zLow, drop) => {
    let s = prism(R, polygonFace(R, outline.map((p) => [p[0], p[1], zLow])), [0, 0, top - zLow]);
    for (let i = 0; i < n; i++) if (slope(i) < 89.9) s = s.cut(cutter(i, drop(i)));
    return s;
  };
  let body = mass(eave, low, () => 0);
  if (thickness > 0) {
    const wider = offsetPolyline(eave, -10, true);
    const inner = mass(wider, low - 10, (i) => thickness / Math.cos(slope(i) * D2R));
    body = body.cut(inner);
  }
  let ridge = z0;
  try { ridge = body.boundingBox.bounds[1][2]; } catch { /* plan height */ }
  return { body, eaveZ: z0 - tmax * overhang, ridgeZ: ridge };
}

// ───────────────────────── stairs

/**
 * A straight flight: risers and treads from the total rise and run (`steps` 0: as many as keep each riser at
 * most 180 mm), a landing in the middle optional. Returns the side profile in XZ ([[x, z]]) and the facts.
 */
export function stairProfile({ length, height, steps = 0, landing = 'None', landingDepth = 1000, waist = 150 }) {
  const n = Math.max(2, Math.round(steps) || Math.ceil(height / 180));
  const R = height / n;
  const hasLanding = landing !== 'None' && n >= 4;
  const k = hasLanding ? Math.floor(n / 2) : -1;
  const T = hasLanding ? (length - landingDepth) / (n - 1) : length / n;
  if (!(T > 1)) throw codeError('badValue', 'stairs too short');
  const top = [];
  const corners = [];
  let x = 0; let z = 0;
  top.push([0, 0]);
  for (let i = 0; i < n; i++) {
    corners.push([x, z]);
    z += R; top.push([x, z]);
    x += i === k - 1 ? landingDepth : T;
    if (i < n - 1) top.push([x, z]);
  }
  top.push([length, z]);
  // The underside: the inner corners lowered by the waist (measured square to the pitch).
  const slopeK = Math.sqrt(1 + (R / T) ** 2);
  const under = [[length, height - waist * slopeK], ...corners.slice(1).reverse().map(([cx, cz]) => [cx, cz - waist * slopeK]), [0, -waist * slopeK]];
  const profile = [...top, ...under].filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-6);
  return { profile, risers: n, riser: R, tread: T, landingAt: hasLanding ? k : null, blondel: 2 * R + T };
}

/** The stair body: the profile extruded across its width, cut flush with the floor. */
export function stairBody(R, spec, width) {
  const info = stairProfile(spec);
  let body = prism(R, polygonFace(R, info.profile.map(([x, z]) => [x, 0, z])), [0, width, 0]);
  const size = spec.length + spec.height + 1000;
  body = body.cut(R.makeBox([-size, -size, -size], [2 * size, 2 * size, 0]));
  return { body, info };
}

// ───────────────────────── windows and doors

export const WINDOW_PRESETS = ['Fixed', 'Casement', 'Sliding'];
export const DOOR_PRESETS = ['Single', 'Double'];

const box = (R, x0, y0, z0, x1, y1, z1) => R.makeBox([Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)]);

/**
 * The parts of a window or door in its own frame: x along the wall (centred), y across, z up from the sill.
 * Returns a compound of the frame, sashes / leaves and glass.
 */
export function openingParts(R, { door, preset, width: W, height: H, frame: fw, depth: fd }) {
  const a = W / 2; const t = fd / 2;
  fw = Math.min(fw, W / 4, H / 4);
  const parts = [];
  const ring = (x0, z0, x1, z1, th, y = 0, bottom = true) => {
    const outer = box(R, x0, y - th, z0, x1, y + th, z1);
    return outer.cut(box(R, x0 + fw, y - th - 1, bottom ? z0 + fw : z0 - 1, x1 - fw, y + th + 1, z1 - fw));
  };
  parts.push(ring(-a, 0, a, H, t, 0, !door));
  const g = Math.max(2, fd / 8);
  const zi0 = door ? 0 : fw; const zi1 = H - fw;
  if (door) {
    const leaf = Math.max(20, fd * 0.5);
    if (preset === 'Double') {
      parts.push(box(R, -a + fw, -leaf / 2, 0, -1, leaf / 2, zi1 - 2));
      parts.push(box(R, 1, -leaf / 2, 0, a - fw, leaf / 2, zi1 - 2));
    } else parts.push(box(R, -a + fw, -leaf / 2, 0, a - fw, leaf / 2, zi1 - 2));
  } else if (preset === 'Casement') {
    parts.push(box(R, -fw / 2, -t, zi0, fw / 2, t, zi1));
    parts.push(box(R, -a + fw, -g / 2, zi0, -fw / 2, g / 2, zi1));
    parts.push(box(R, fw / 2, -g / 2, zi0, a - fw, g / 2, zi1));
  } else if (preset === 'Sliding') {
    const overlap = fw / 2;
    parts.push(box(R, -a + fw, -t / 2 - g / 2, zi0, overlap, -t / 2 + g / 2, zi1));
    parts.push(box(R, -overlap, t / 2 - g / 2, zi0, a - fw, t / 2 + g / 2, zi1));
  } else parts.push(box(R, -a + fw, -g / 2, zi0, a - fw, g / 2, zi1));
  return R.makeCompound(parts);
}

/** The box an opening cuts from its host wall (in the opening's own frame). */
export const openingCutter = (R, W, H, depth) => box(R, -W / 2, -depth, 0, W / 2, depth, H);

// ───────────────────────── furniture and equipment

export const EQUIPMENT_PRESETS = ['Box', 'Table', 'Chair', 'Bed', 'Cabinet', 'Desk'];

/** Simple furniture of boxes in a L × W × H block (origin at a bottom corner). */
export function equipmentParts(R, preset, L, W, H) {
  const parts = [];
  const leg = Math.max(20, Math.min(L, W) * 0.06);
  const legs = (h) => { for (const [x, y] of [[0, 0], [L - leg, 0], [L - leg, W - leg], [0, W - leg]]) parts.push(box(R, x, y, 0, x + leg, y + leg, h)); };
  switch (preset) {
    case 'Table': { const top = Math.max(20, H * 0.05); legs(H - top); parts.push(box(R, 0, 0, H - top, L, W, H)); break; }
    case 'Desk': { const top = Math.max(20, H * 0.05); parts.push(box(R, 0, 0, 0, L * 0.35, W, H - top), box(R, L - leg, 0, 0, L, W, H - top), box(R, 0, 0, H - top, L, W, H)); break; }
    case 'Chair': { const seat = H * 0.5; const th = Math.max(20, H * 0.05); legs(seat - th); parts.push(box(R, 0, 0, seat - th, L, W, seat), box(R, 0, W - th, seat, L, W, H)); break; }
    case 'Bed': { const base = H * 0.45; parts.push(box(R, 0, 0, 0, L, W, base), box(R, 0, 0, base, L, W, base + H * 0.2), box(R, 0, 0, 0, Math.max(40, L * 0.04), W, H)); break; }
    case 'Cabinet': { const th = Math.max(15, Math.min(L, W) * 0.04); parts.push(box(R, 0, 0, 0, L, W, H).cut(box(R, th, th, th, L - th, W + 1, H - th)), box(R, th, th, H / 2 - th / 2, L - th, W - th, H / 2 + th / 2)); break; }
    default: parts.push(box(R, 0, 0, 0, L, W, H));
  }
  return parts.length === 1 ? parts[0] : R.makeCompound(parts);
}

/** Posts and a top rail along a polyline. */
export function railingParts(R, points, { height, spacing, post, rail }) {
  const parts = [];
  const pts = dedupe(points, false);
  const postAt = (p) => parts.push(box(R, p[0] - post / 2, p[1] - post / 2, p[2], p[0] + post / 2, p[1] + post / 2, p[2] + height - rail));
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]; const b = pts[i + 1]; const L = dist(a, b);
    const k = Math.max(1, Math.ceil(L / Math.max(1, spacing)));
    for (let j = 0; j < k; j++) postAt(vadd(a, vscale(vsub(b, a), j / k)));
    const lift = [0, 0, height - rail / 2];
    parts.push(memberSolid(R, vadd(a, lift), vadd(b, lift), { kind: 'Rectangular', width: rail, depth: rail, web: rail, flange: rail }));
  }
  postAt(pts[pts.length - 1]);
  return R.makeCompound(parts);
}

// ───────────────────────── reinforcing bars

export const REBAR_SHAPES = ['Straight', 'LHook', 'U', 'ClosedStirrup'];
export const REBAR_SIDES = ['Bottom', 'Top', 'Front', 'Back', 'Left', 'Right'];
export const REBAR_DIRECTIONS = ['X', 'Y', 'Z'];
/** The axis (0 x, 1 y, 2 z) across a side of the host's box and which way it faces. */
export const SIDE_AXIS = { Left: [0, -1], Right: [0, 1], Front: [1, -1], Back: [1, 1], Bottom: [2, -1], Top: [2, 1] };
/** Steel bar mass per metre for a diameter in mm (kg/m). */
export const rebarMassPerMetre = (d) => 0.00617 * d * d;

/** Positions from lo to hi: `count` evenly (ends included), or as many as fit at `spacing`, centred. */
export function barPositions(lo, hi, { distribution = 'Spacing', spacing = 200, count = 2 } = {}) {
  const span = hi - lo;
  if (!(span >= -1e-9)) return [];
  if (distribution === 'Count') {
    const n = Math.max(1, Math.round(count));
    return n === 1 ? [(lo + hi) / 2] : Array.from({ length: n }, (_, i) => lo + (i * span) / (n - 1));
  }
  const step = Math.max(1, spacing);
  const n = Math.floor(span / step + 1e-9) + 1;
  const start = lo + (span - (n - 1) * step) / 2;
  return Array.from({ length: n }, (_, i) => start + i * step);
}

/**
 * The centre lines of a set of bars inside a box ({ min, max }, the host in its own frame): bars along
 * `direction` lying at `side` (Straight, LHook with a leg at the far end, U with legs at both ends, bent toward
 * the opposite face) spread across the third axis, or closed stirrups around the section square to `direction`
 * spread along it. Every bar keeps `cover` (to its surface) from the faces. Returns [{ points, closed }].
 */
export function rebarLayout(box, { shape = 'Straight', diameter = 12, cover = 30, direction = 'X', side = 'Bottom', distribution = 'Spacing', spacing = 200, count = 2, hook = 0 }) {
  const a = Math.max(0, REBAR_DIRECTIONS.indexOf(direction));
  const c = cover + diameter / 2;
  const lo = box.min; const hi = box.max;
  const at = (axes) => { const p = [0, 0, 0]; for (const [i, v] of axes) p[i] = v; return p; };
  if (shape === 'ClosedStirrup') {
    const [b, k] = [0, 1, 2].filter((i) => i !== a);
    const b0 = lo[b] + c; const b1 = hi[b] - c; const k0 = lo[k] + c; const k1 = hi[k] - c;
    if (!(b1 - b0 > diameter && k1 - k0 > diameter)) throw codeError('badValue', 'the host is too small for stirrups with this cover');
    return barPositions(lo[a] + c, hi[a] - c, { distribution, spacing, count }).map((t) => ({
      // Starting half way along the first side, so that the sweep starts on a straight piece.
      points: [at([[a, t], [b, (b0 + b1) / 2], [k, k0]]), at([[a, t], [b, b1], [k, k0]]), at([[a, t], [b, b1], [k, k1]]), at([[a, t], [b, b0], [k, k1]]), at([[a, t], [b, b0], [k, k0]])],
      closed: true,
    }));
  }
  const [s, sign] = SIDE_AXIS[side] ?? SIDE_AXIS.Bottom;
  if (s === a) throw codeError('badValue', 'the side must not face along the bars');
  const k = 3 - a - s;
  const sAt = sign < 0 ? lo[s] + c : hi[s] - c;
  const room = hi[s] - lo[s] - 2 * c;
  const leg = Math.min(hook > 0 ? hook : 12 * diameter, room) * -sign;
  const a0 = lo[a] + c; const a1 = hi[a] - c;
  if (!(a1 - a0 > diameter)) throw codeError('badValue', 'the host is too short for bars with this cover');
  return barPositions(lo[k] + c, hi[k] - c, { distribution, spacing, count }).map((t) => {
    const p = (x, y) => at([[a, x], [s, y], [k, t]]);
    let points = [p(a0, sAt), p(a1, sAt)];
    if (shape === 'LHook' && Math.abs(leg) > 1e-6) points = [...points, p(a1, sAt + leg)];
    if (shape === 'U' && Math.abs(leg) > 1e-6) points = [p(a0, sAt + leg), ...points, p(a1, sAt + leg)];
    return { points, closed: false };
  });
}

/**
 * A bar's centre line as straight pieces and bends of radius `bend` (kept small enough to fit the legs):
 * { pieces: [{ type: 'line', a, b } | { type: 'arc', a, mid, b }], length, polyline (the bends as short chords) }.
 */
export function barPieces(points, closed, bend) {
  const pts = dedupe(points, closed);
  const n = pts.length;
  if (n < 2) throw codeError('badValue', 'bar');
  const corners = new Map();
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue;
    const P = pts[(i - 1 + n) % n]; const V = pts[i]; const N = pts[(i + 1) % n];
    const u1 = vnorm(vsub(V, P)); const u2 = vnorm(vsub(N, V));
    const turn = Math.acos(Math.max(-1, Math.min(1, vdot(u1, u2))));
    if (turn < 1e-6 || turn > Math.PI - 1e-6) continue;
    const half = Math.tan(turn / 2);
    const tl = Math.min(bend * half, dist(P, V) / 2, dist(V, N) / 2);
    if (tl < 1e-6) continue;
    const radius = tl / half;
    const w = vnorm(vsub(u2, u1));
    const centre = vadd(V, vscale(w, radius / Math.cos(turn / 2)));
    corners.set(i, { a: vsub(V, vscale(u1, tl)), b: vadd(V, vscale(u2, tl)), mid: vsub(centre, vscale(w, radius)), centre, radius, turn });
  }
  const pieces = []; const polyline = [];
  let length = 0;
  const line = (a, b) => { if (dist(a, b) > 1e-7) { pieces.push({ type: 'line', a, b }); length += dist(a, b); } };
  const startOf = (i) => corners.get(i)?.b ?? pts[i];
  const endOf = (i) => corners.get(i)?.a ?? pts[i];
  const last = closed ? n : n - 1;
  polyline.push(startOf(0));
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % n;
    line(startOf(i), endOf(j));
    polyline.push(endOf(j));
    const k = corners.get(j);
    if (k && (closed || j !== 0)) {
      pieces.push({ type: 'arc', a: k.a, mid: k.mid, b: k.b });
      length += k.radius * k.turn;
      // The bend as chords (for files that only know polylines).
      const ra = vsub(k.a, k.centre); const rb = vsub(k.b, k.centre);
      for (let s = 1; s <= 6; s++) {
        const t = (s / 6) * k.turn;
        const q = vadd(k.centre, vadd(vscale(ra, Math.sin(k.turn - t) / Math.sin(k.turn)), vscale(rb, Math.sin(t) / Math.sin(k.turn))));
        polyline.push(q);
      }
    }
  }
  return { pieces, length, polyline };
}

/** A round bar (diameter d) swept along its pieces: a pipe along the wire. */
export function sweepBar(R, pieces, d) {
  const edgeOf = (p) => (p.type === 'line' ? R.makeLine(p.a, p.b) : R.makeThreePointArc(p.a, p.mid, p.b));
  const first = pieces[0];
  const tg = edgeOf(first).tangentAt(0);
  const spine = R.assembleWire(pieces.map(edgeOf));
  const profile = R.assembleWire([R.makeCircle(d / 2, first.a, [tg.x, tg.y, tg.z])]);
  return R.genericSweep(profile, spine, { frenet: true }, false);
}

/** Polyline length. */
export const lengthOf = (pts, closed = false) => perimeter(pts, closed);
export { vadd, vsub, vscale, vdot, vcross, vlen, vnorm, dist };
