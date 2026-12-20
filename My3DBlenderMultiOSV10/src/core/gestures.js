// Boxes, loops and lines drawn on the screen over a mesh, and what lies inside them. Screen points here count from the top left,
// downward, in the pixels of a `localView` (brushview.js); operators take them from the bottom left, upward, as scripts give them.
import { faceNormal, vertexNormals } from './mesh.js';

/** The shape of a gesture from an operator's numbers: { kind, inside(x, y), points }, or null when it has no size. */
export function gestureArea(kind, p, height) {
  if (kind === 'BOX') {
    const [x0, x1] = [Math.min(p.xmin, p.xmax), Math.max(p.xmin, p.xmax)];
    const [y0, y1] = [height - Math.max(p.ymin, p.ymax), height - Math.min(p.ymin, p.ymax)];
    if (x1 <= x0 || y1 <= y0) return null;
    return { kind, inside: (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1, points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] };
  }
  if (kind === 'LINE') {
    // What lies to the right of the line, going from its start to its end; `flip` takes the other side.
    const [a, b] = [[p.xstart, height - p.ystart], [p.xend, height - p.yend]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const long = Math.hypot(...d);
    if (!long) return null;
    const side = p.flip ? -1 : 1;
    const far = (x, y) => (side * (d[0] * (y - a[1]) - d[1] * (x - a[0]))) / long; // above 0 on the side that is taken
    const along = (x, y) => ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (long * long);
    return { kind, inside: (x, y) => far(x, y) > 0 && (!p.limit || (along(x, y) >= 0 && along(x, y) <= 1)), points: [a, b], line: true, flip: Boolean(p.flip), limit: Boolean(p.limit), far };
  }
  const points = (p.path ?? []).map((q) => { const [x, y] = Array.isArray(q) ? q : q.loc ?? [q.x, q.y]; return [x, height - y]; });
  if (points.length < 3) return null;
  return { kind, inside: (x, y) => insideLoop(points, x, y), points };
}

export function insideLoop(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = [points[i], points[j]];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** The mirrored copies a gesture works on too, as signs per axis. */
export function gestureMirrors(mode = {}) {
  const out = [];
  for (let bits = 0; bits < 8; bits++) if (![mode.symmetryX, mode.symmetryY, mode.symmetryZ].some((on, k) => (bits >> k) & 1 && !on)) out.push([0, 1, 2].map((k) => ((bits >> k) & 1 ? -1 : 1)));
  return out;
}

/** The vertices inside an area: 1 per vertex. `front`: only those that face the viewer. */
export function vertsInArea(mesh, view, area, { front = false, mirrors = [[1, 1, 1]] } = {}) {
  const out = new Uint8Array(mesh.verts.length);
  const normals = front ? vertexNormals(mesh) : null;
  mesh.verts.forEach((v, i) => {
    for (const s of mirrors) {
      if (front && normals[i][0] * s[0] * view.toward[0] + normals[i][1] * s[1] * view.toward[1] + normals[i][2] * s[2] * view.toward[2] <= 0) continue;
      const [x, y, w] = view.project([v[0] * s[0], v[1] * s[1], v[2] * s[2]]);
      if (w > 0 && area.inside(x, y)) { out[i] = 1; break; }
    }
  });
  return out;
}

/** The faces whose middle lies inside an area. */
export function facesInArea(mesh, view, area, { front = false, mirrors = [[1, 1, 1]] } = {}) {
  const out = new Uint8Array(mesh.faces.length);
  mesh.faces.forEach((face, f) => {
    const mid = [0, 1, 2].map((k) => face.reduce((s, v) => s + mesh.verts[v][k], 0) / face.length);
    const n = front ? faceNormal(mesh, face) : null;
    for (const s of mirrors) {
      if (front && n[0] * s[0] * view.toward[0] + n[1] * s[1] * view.toward[1] + n[2] * s[2] * view.toward[2] <= 0) continue;
      const [x, y, w] = view.project(mid.map((c, k) => c * s[k]));
      if (w > 0 && area.inside(x, y)) { out[f] = 1; break; }
    }
  });
  return out;
}

/** Lays what is on one side of a line on the screen flat onto the plane that line makes with the eye. Returns v → [x, y, z]. */
export function projectToLine(mesh, view, area, { front = false } = {}) {
  const [a, b] = area.points;
  const [near, far, other] = [view.ray(a[0], a[1]), view.ray(a[0], a[1]), view.ray(b[0], b[1])];
  const p = near.origin;
  const q = far.direction;
  const s = other.origin.map((c, k) => c + other.direction[k] - p[k]);
  let n = [q[1] * s[2] - q[2] * s[1], q[2] * s[0] - q[0] * s[2], q[0] * s[1] - q[1] * s[0]];
  const l = Math.hypot(...n) || 1;
  n = n.map((c) => c / l);
  const out = new Map();
  vertsInArea(mesh, view, area, { front }).forEach((inside, v) => {
    if (!inside) return;
    const c = mesh.verts[v];
    const h = (c[0] - p[0]) * n[0] + (c[1] - p[1]) * n[1] + (c[2] - p[2]) * n[2];
    out.set(v, [c[0] - n[0] * h, c[1] - n[1] * h, c[2] - n[2] * h]);
  });
  return out;
}

// ─────────────── the closed shape a gesture cuts with

/** Cuts a simple polygon into triangles, all turning the way of rising area. */
function ears(points) {
  const area = points.reduce((s, p, i) => { const q = points[(i + 1) % points.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  const ring = points.map((_, i) => i);
  if (area < 0) ring.reverse();
  const turn = (a, b, c) => (points[b][0] - points[a][0]) * (points[c][1] - points[a][1]) - (points[b][1] - points[a][1]) * (points[c][0] - points[a][0]);
  const out = [];
  while (ring.length > 3) {
    const at = ring.findIndex((b, i) => {
      const [a, c] = [ring[(i + ring.length - 1) % ring.length], ring[(i + 1) % ring.length]];
      return turn(a, b, c) > 1e-12 && !ring.some((v) => v !== a && v !== b && v !== c && turn(a, b, v) >= 0 && turn(b, c, v) >= 0 && turn(c, a, v) >= 0);
    });
    const i = at < 0 ? 0 : at; // only straight corners are left: drop one
    out.push([ring[(i + ring.length - 1) % ring.length], ring[i], ring[(i + 1) % ring.length]]);
    ring.splice(i, 1);
  }
  out.push([...ring]);
  return { triangles: out, reversed: area < 0 };
}

/** Takes out points that lie on one another, and what a loop encloses where it runs over itself. */
function tidyLoop(points, least = 0.5) {
  const out = [];
  for (const p of points) if (!out.length || Math.hypot(p[0] - out.at(-1)[0], p[1] - out.at(-1)[1]) >= least) out.push(p);
  while (out.length > 1 && Math.hypot(out[0][0] - out.at(-1)[0], out[0][1] - out.at(-1)[1]) < least) out.pop();
  const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const cross = (a, b, c, d) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
  for (let i = 0; i < out.length; i++) for (let j = i + 2; j < out.length; j++) {
    if (i === 0 && j === out.length - 1) continue;
    if (cross(out[i], out[i + 1], out[j], out[(j + 1) % out.length])) { out.splice(i + 1, j - i); i = -1; break; }
  }
  return out;
}

/**
 * A gesture as a solid: { verts, faces } in the object's space. `how`: { extrude 'FIXED' | 'PROJECT', orientation 'VIEW' | 'SURFACE', normal (of the
 * surface, for SURFACE), location (where the gesture began on the surface), cursorDepth, radius }.
 */
export function gestureSolid(mesh, view, area, how = {}) {
  let { points } = area;
  if (area.line) {
    // A line takes everything to one side of it: a box from the line outward, longer than the screen.
    const [a, b] = points;
    const d = [b[0] - a[0], b[1] - a[1]];
    const l = Math.hypot(...d);
    const far = (view.width + view.height) * 2;
    const side = area.flip ? -1 : 1;
    const n = [(-d[1] / l) * side * far, (d[0] / l) * side * far];
    const more = area.limit ? 0 : far / l;
    const [p, q] = [[a[0] - d[0] * more, a[1] - d[1] * more], [b[0] + d[0] * more, b[1] + d[1] * more]];
    points = [p, q, [q[0] + n[0], q[1] + n[1]], [p[0] + n[0], p[1] + n[1]]];
  }
  points = tidyLoop(points);
  if (points.length < 3 || !mesh.verts.length) return null;
  const surface = how.orientation === 'SURFACE' && how.normal;
  const axis = surface ? how.normal : view.toward;
  const l = Math.hypot(...axis) || 1;
  const n = axis.map((c) => c / l);
  const deep = (p) => p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let [near, far] = [-Infinity, Infinity];
  for (const v of mesh.verts) { for (let k = 0; k < 3; k++) { if (v[k] < lo[k]) lo[k] = v[k]; if (v[k] > hi[k]) hi[k] = v[k]; } const d = deep(v); if (d > near) near = d; if (d < far) far = d; }
  const origin = (surface || how.cursorDepth) && how.location ? how.location : lo.map((c, k) => (c + hi[k]) / 2);
  const pad = (near - far) * 0.0108 + 1e-5;
  near += pad; far -= pad;
  if (how.cursorDepth && how.location) { const at = deep(how.location); const r = how.radius || (near - far) / 2; near = at + r; far = at - r; }
  // Each corner on the plane through the middle, then along the axis, or along the line of sight when the shape is projected.
  const place = (x, y, d) => {
    const { origin: from, direction } = view.ray(x, y);
    const slope = direction[0] * n[0] + direction[1] * n[1] + direction[2] * n[2];
    if (Math.abs(slope) < 1e-6) return null;
    const t = (d - deep(from)) / slope;
    return from.map((c, k) => c + direction[k] * t);
  };
  const flat = points.map(([x, y]) => place(x, y, deep(origin)));
  const at = how.extrude === 'PROJECT' ? (i, d) => place(points[i][0], points[i][1], d) : (i, d) => flat[i] && flat[i].map((c, k) => c + n[k] * (d - deep(flat[i])));
  const verts = [...points.map((_, i) => at(i, near)), ...points.map((_, i) => at(i, far))];
  if (verts.some((p) => !p)) return null;
  const count = points.length;
  const { triangles, reversed } = ears(points);
  const faces = [];
  for (const [a, b, c] of triangles) faces.push([c, b, a], [a + count, b + count, c + count]);
  for (let i = 0; i < count; i++) { const j = (i + 1) % count; faces.push(...(reversed ? [[i, j + count, j], [i, i + count, j + count]] : [[i, j, j + count], [i, j + count, i + count]])); }
  // Facing outward whatever way the view is mirrored.
  let volume = 0;
  for (const [a, b, c] of faces) { const [p, q, r] = [verts[a], verts[b], verts[c]]; volume += p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0]); }
  if (volume < 0) for (const f of faces) f.reverse();
  return { verts, faces };
}
