// Rigid bodies: the convex hull, and where the rest is. rigidsettings.js says what a body and a joint are set to, rigidbake.js makes them of a scene,
// rigidsolver.js moves them.
import { v3 } from './mesh.js';

export { simulateRigid } from './rigidbake.js';
export { RIGID_CONSTRAINT_PROPS, RIGID_CONSTRAINT_TYPES, RIGID_SHAPES, defaultRigidBody, defaultRigidConstraint, defaultRigidWorld, upgradeRigidConstraint } from './rigidsettings.js';

const { add, sub, mul, dot, cross } = v3;
const length = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = length(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };

// ─────────────── convex hull

/** The hull of a point cloud: { verts, faces } with coplanar triangles merged into one polygon per plane, outward normals on `n`. */
export function convexHull(points) {
  const scale = Math.max(1e-9, ...points.flat().map(Math.abs));
  const eps = scale * 1e-7;
  const seen = new Map();
  const pts = [];
  for (const p of points) { const key = p.map((x) => Math.round(x / (eps * 100))).join(); if (!seen.has(key)) { seen.set(key, true); pts.push(p); } }
  if (pts.length < 4) return null;
  // A first tetrahedron from points far apart.
  const i0 = 0;
  let i1 = 1;
  for (let i = 1; i < pts.length; i++) if (length(sub(pts[i], pts[i0])) > length(sub(pts[i1], pts[i0]))) i1 = i;
  let i2 = -1;
  let best = eps;
  for (let i = 0; i < pts.length; i++) { const a = length(cross(sub(pts[i1], pts[i0]), sub(pts[i], pts[i0]))); if (a > best) { best = a; i2 = i; } }
  if (i2 < 0) return null;
  const base = cross(sub(pts[i1], pts[i0]), sub(pts[i2], pts[i0]));
  let i3 = -1;
  best = eps * scale;
  for (let i = 0; i < pts.length; i++) { const a = Math.abs(dot(base, sub(pts[i], pts[i0]))); if (a > best) { best = a; i3 = i; } }
  if (i3 < 0) return null;
  const middle = mul(add(add(pts[i0], pts[i1]), add(pts[i2], pts[i3])), 0.25);
  const makeFace = (a, b, c) => {
    let n = unit(cross(sub(pts[b], pts[a]), sub(pts[c], pts[a])));
    let tri = [a, b, c];
    if (dot(n, sub(pts[a], middle)) < 0) { tri = [a, c, b]; n = mul(n, -1); }
    return { tri, n, d: dot(n, pts[tri[0]]) };
  };
  let faces = [makeFace(i0, i1, i2), makeFace(i0, i1, i3), makeFace(i0, i2, i3), makeFace(i1, i2, i3)];
  for (let i = 0; i < pts.length; i++) {
    if (i === i0 || i === i1 || i === i2 || i === i3) continue;
    const seenFaces = faces.filter((f) => dot(f.n, pts[i]) - f.d > eps);
    if (!seenFaces.length) continue;
    const count = new Map();
    for (const f of seenFaces) for (let k = 0; k < 3; k++) {
      const [a, b] = [f.tri[k], f.tri[(k + 1) % 3]];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    const kept = faces.filter((f) => !seenFaces.includes(f));
    for (const f of seenFaces) for (let k = 0; k < 3; k++) {
      const [a, b] = [f.tri[k], f.tri[(k + 1) % 3]];
      if (count.get(a < b ? `${a}_${b}` : `${b}_${a}`) === 1) kept.push(makeFace(a, b, i));
    }
    faces = kept;
  }
  // One polygon per plane, its corners in order around the normal.
  const planes = [];
  for (const f of faces) {
    const plane = planes.find((p) => dot(p.n, f.n) > 1 - 1e-6 && Math.abs(p.d - f.d) < eps * 100);
    if (plane) f.tri.forEach((v) => plane.ids.add(v));
    else planes.push({ n: f.n, d: f.d, ids: new Set(f.tri) });
  }
  const used = new Map();
  const verts = [];
  const idOf = (v) => { if (!used.has(v)) { used.set(v, verts.length); verts.push(pts[v]); } return used.get(v); };
  const polys = planes.map((plane) => {
    const ids = [...plane.ids];
    const centre = mul(ids.reduce((c, v) => add(c, pts[v]), [0, 0, 0]), 1 / ids.length);
    const u = unit(sub(pts[ids[0]], centre));
    const w = cross(plane.n, u);
    const angle = (v) => { const r = sub(pts[v], centre); return Math.atan2(dot(r, w), dot(r, u)); };
    // Corners that sit in a straight line along a side add nothing.
    const sorted = ids.sort((a, b) => angle(a) - angle(b));
    const corners = sorted.filter((v, i) => {
      const before = pts[sorted[(i + sorted.length - 1) % sorted.length]];
      const after = pts[sorted[(i + 1) % sorted.length]];
      return length(cross(sub(pts[v], before), sub(after, pts[v]))) > eps;
    });
    return { v: corners.map(idOf), n: plane.n };
  });
  return { verts, faces: polys };
}
