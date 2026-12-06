// Texture coordinates for the renderers (pure: no DOM, no three.js). Both the path tracer and the quick preview
// map flat patterns and pictures by them; a triangle without coordinates falls back to the three-sided
// (triplanar) projection of its world position.
//
// Projections (a render material's "Projection"):
//   uv           the faces' own coordinates where the kernel knows the surface: planes (two axes in the plane)
//                and cylinders (arc length around the axis, height along it); other faces fall back to triplanar
//   triplanar    no coordinates: three sides blended by the normal (in the shader)
//   box          each triangle projected along the axis its normal is closest to (sharp change at 45°)
//   cylindrical  around the body's vertical axis (Z through its box centre): arc length × height; caps (normals
//                within 25° of Z) are projected from above
//   spherical    around the body's box centre: longitude × latitude, both as arc lengths on its bounding sphere
//   planar       from above: X and Y
// Coordinates are in millimetres (the shaders divide by the texture size: one tile ≈ 100 mm × scale). A triangle's
// three corners are unwrapped together, so seams of the angular projections do not smear the picture.

export const PROJECTIONS = ['uv', 'triplanar', 'box', 'cylindrical', 'spherical', 'planar'];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : null; };
const xyzOf = (p) => (Array.isArray(p) ? p : [p.x, p.y, p.z]);

/** The circle through three points: { centre, radius } or null when they are (nearly) on a line. */
function circleThrough(a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), n = cross(ab, ac), n2 = dot(n, n);
  if (!(n2 > 1e-18 * dot(ab, ab) * dot(ac, ac))) return null;
  const t = cross(n, ab).map((x) => x * dot(ac, ac)), u = cross(ac, n).map((x) => x * dot(ab, ab));
  const o = [(t[0] + u[0]) / (2 * n2), (t[1] + u[1]) / (2 * n2), (t[2] + u[2]) / (2 * n2)];
  return { centre: [a[0] + o[0], a[1] + o[1], a[2] + o[2]], radius: Math.hypot(...o) };
}

const frameCache = new WeakMap();

/**
 * The coordinate frame of each face of a kernel shape (by face index, as the tessellation's faceGroups number
 * them): { kind: 'plane', ex, ey } · { kind: 'cylinder', centre, axis, ex, ey, radius } · null (no frame).
 * A plane's frame does not depend on where the face is, so coplanar faces continue each other's pattern.
 */
export function faceFrames(shape) {
  if (!shape) return [];
  if (frameCache.has(shape)) return frameCache.get(shape);
  let faces = [];
  try { faces = shape.faces ?? []; } catch { faces = []; }
  const out = faces.map((f) => {
    try {
      const type = f.geomType;
      if (type === 'PLANE') {
        const n = norm(xyzOf(f.normalAt(f.center)));
        const p0 = xyzOf(f.pointOnSurface(0, 0)), p1 = xyzOf(f.pointOnSurface(1, 0));
        let ex = norm(sub(p1, p0));
        if (!n) return null;
        if (!ex || Math.abs(dot(ex, n)) > 1e-6) ex = norm(cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n));
        return { kind: 'plane', ex, ey: cross(n, ex) };
      }
      if (type === 'CYLINDER' || type === 'CYLINDRE') { // (the kernel library spells it the French way)
        const a = xyzOf(f.pointOnSurface(0, 0)), b = xyzOf(f.pointOnSurface(0.37, 0)), c = xyzOf(f.pointOnSurface(0.71, 0));
        const circ = circleThrough(a, b, c);
        const axis = norm(sub(xyzOf(f.pointOnSurface(0, 1)), a));
        if (!circ || !axis || !(circ.radius > 0)) return null;
        const ex = norm(sub(a, circ.centre));
        if (!ex) return null;
        return { kind: 'cylinder', centre: circ.centre, axis, ex, ey: cross(axis, ex), radius: circ.radius };
      }
    } catch { /* a face the kernel can not describe: no frame */ }
    return null;
  });
  frameCache.set(shape, out);
  return out;
}

/** The angle b turned by whole turns to within π of a. */
const unwrap = (a, b) => b + 2 * Math.PI * Math.round((a - b) / (2 * Math.PI));

/**
 * The longitudes of a triangle's corners about a vertical axis through (cx, cy), unwrapped together; a corner on
 * the axis (a pole) takes the mean of the other two, so a fan around the pole is not smeared over every angle.
 */
function longitudes(p, cx, cy, tiny) {
  const onAxis = p.map((q) => Math.hypot(q[0] - cx, q[1] - cy) < tiny);
  const ang = p.map((q) => Math.atan2(q[1] - cy, q[0] - cx));
  const ref = onAxis.indexOf(false);
  if (ref < 0) return [0, 0, 0];
  for (let k = 0; k < 3; k++) if (!onAxis[k]) ang[k] = unwrap(ang[ref], ang[k]);
  const off = [0, 1, 2].filter((k) => !onAxis[k]), mean = off.reduce((s, k) => s + ang[k], 0) / off.length;
  for (let k = 0; k < 3; k++) if (onAxis[k]) ang[k] = mean;
  return ang;
}

/**
 * Per-triangle coordinates of a mesh ({ vertices, triangles, faceGroups? }) for a projection: { tri (6 floats a
 * triangle: u0 v0 u1 v1 u2 v2, mm), ok (1 a triangle that has them), any, key }. options: frames (faceFrames of
 * the shape, for 'uv'), faceIndex (Map: a face group's faceId → face index, the view tessellation's; default the
 * faceId itself), box ({ min, max } of the body; default the mesh's own).
 */
export function projectionUvs(mesh, projection = 'uv', { frames = [], faceIndex = null, box = null } = {}) {
  const V = mesh?.vertices ?? [], T = mesh?.triangles ?? [];
  const n = Math.floor(T.length / 3);
  const tri = new Float32Array(n * 6), ok = new Uint8Array(n);
  const res = { tri, ok, any: false, key: projection };
  if (!n || projection === 'triplanar' || !PROJECTIONS.includes(projection)) return res;
  let lo = box?.min, hi = box?.max;
  if (!lo || !hi) {
    lo = [Infinity, Infinity, Infinity]; hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < V.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], V[i + k]); hi[k] = Math.max(hi[k], V[i + k]); }
  }
  const centre = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const Rcyl = Math.max(1e-9, Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2);
  const Rsph = Math.max(1e-9, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
  const P = (i) => [V[3 * i], V[3 * i + 1], V[3 * i + 2]];
  // The face of each triangle (for 'uv').
  let faceOf = null;
  if (projection === 'uv') {
    faceOf = new Int32Array(n).fill(-1);
    for (const g of mesh.faceGroups ?? []) for (let t = g.start / 3; t < (g.start + g.count) / 3 && t < n; t++) faceOf[t] = faceIndex?.get(g.faceId) ?? g.faceId;
  }
  const put = (t, uv) => { for (let k = 0; k < 6; k++) tri[6 * t + k] = uv[k]; ok[t] = 1; res.any = true; };
  for (let t = 0; t < n; t++) {
    const p = [P(T[3 * t]), P(T[3 * t + 1]), P(T[3 * t + 2])];
    const fn = norm(cross(sub(p[1], p[0]), sub(p[2], p[0]))) ?? [0, 0, 1];
    if (projection === 'uv') {
      const fr = frames[faceOf[t]];
      if (!fr) continue;
      if (fr.kind === 'plane') { put(t, p.flatMap((q) => [dot(q, fr.ex), dot(q, fr.ey)])); continue; }
      const ang = p.map((q) => { const d = sub(q, fr.centre); return Math.atan2(dot(d, fr.ey), dot(d, fr.ex)); });
      ang[1] = unwrap(ang[0], ang[1]); ang[2] = unwrap(ang[0], ang[2]);
      put(t, p.flatMap((q, k) => [ang[k] * fr.radius, dot(sub(q, fr.centre), fr.axis)]));
      continue;
    }
    if (projection === 'planar' || (projection === 'cylindrical' && Math.abs(fn[2]) > Math.cos((25 * Math.PI) / 180))) { put(t, p.flatMap((q) => [q[0], q[1]])); continue; }
    if (projection === 'box') {
      const ax = Math.abs(fn[0]), ay = Math.abs(fn[1]), az = Math.abs(fn[2]);
      put(t, p.flatMap((q) => (ax >= ay && ax >= az ? [q[1], q[2]] : ay >= az ? [q[0], q[2]] : [q[0], q[1]])));
      continue;
    }
    if (projection === 'cylindrical') {
      const ang = longitudes(p, centre[0], centre[1], 1e-6 * Rcyl);
      put(t, p.flatMap((q, k) => [ang[k] * Rcyl, q[2] - lo[2]]));
      continue;
    }
    // spherical
    const ang = longitudes(p, centre[0], centre[1], 1e-6 * Rsph);
    put(t, p.flatMap((q, k) => { const d = sub(q, centre), r = Math.hypot(...d) || 1; return [ang[k] * Rsph, Math.acos(Math.max(-1, Math.min(1, d[2] / r))) * Rsph]; }));
  }
  return res;
}
