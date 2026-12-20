// Line art: the feature lines of a scene as one camera sees them, as strokes for a drawing. Every line is an edge of the scene in space: where it is
// hidden, lit or in shadow is worked out exactly. Seen from a point, a triangle hides what lies inside the cone over it and beyond its plane; along a
// straight edge each of those bounds is crossed once, so that the hidden part of an edge is a span between two shares of its length.
import { Matrix3, Vector3 } from 'three';
import { bonePoseMatrices, restBoneMatrix } from './armature.js';
import { cameraData, evaluatedArmature, getObject, worldMatrix } from './doc.js';
import { materialStyle, slotMaterial } from './gpencildata.js';
import { cameraDescription } from './lens.js';
import { edgeKey, edgeMap, triangulateFace, v3 } from './mesh.js';
import { objectCollections, parentIds } from './viewlayers.js';
import { lineObjects } from './viewmap.js';

export const LINE_TYPES = ['CONTOUR', 'CREASE', 'MATERIAL', 'EDGE_MARK', 'INTERSECTION', 'LOOSE', 'LIGHT_CONTOUR', 'SHADOW'];
const BIT = Object.fromEntries(LINE_TYPES.map((k, i) => [k, 1 << i]));
const SETTING = { CONTOUR: 'contour', CREASE: 'crease', MATERIAL: 'material', EDGE_MARK: 'edgeMark', INTERSECTION: 'intersection', LOOSE: 'loose', LIGHT_CONTOUR: 'lightContour', SHADOW: 'shadow' };
const bits = (list) => (list ?? []).reduce((n, on, i) => n | (on ? 1 << i : 0), 0);

// ─────────────── seen from a point

/** Where things are seen from: a place, or a direction to look along (`flat`). */
const eyeAt = (position) => ({ flat: false, position, from: (p) => v3.sub(p, position) });
const eyeAlong = (way) => ({ flat: true, way, from: (p) => p });

/**
 * The share of the edge from p to q (as seen: `eye.from` applied) that lies over triangle t and beyond its plane, or before it when `side` is −1:
 * [from, to], or null. On a side two triangles share, a point belongs to one of them only.
 */
function spanOver(eye, t, p, q, eps, side = 1) {
  let [a, b] = [0, 1];
  const cut = (f0, f1, inclusive) => {
    if (f0 === 0 && f1 === 0) return inclusive;
    if (f0 <= 0 && f1 <= 0) return false;
    if (f0 < 0) a = Math.max(a, f0 / (f0 - f1)); else if (f1 < 0) b = Math.min(b, f0 / (f0 - f1));
    return a < b;
  };
  for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
    // The bound through a side is worked out from the same end for both triangles on it: they get the same number.
    const swap = t.order[i] > t.order[j];
    const [u, w] = swap ? [t.e[j], t.e[i]] : [t.e[i], t.e[j]];
    const n = eye.flat ? v3.cross(eye.way, v3.sub(w, u)) : v3.cross(u, w);
    const s = (swap ? -1 : 1) * t.turn;
    const base = eye.flat ? v3.dot(n, u) : 0;
    if (!cut(s * (v3.dot(n, p) - base), s * (v3.dot(n, q) - base), s > 0)) return null;
  }
  const [d0, d1] = [side * (beyond(eye, t, p)), side * (beyond(eye, t, q))];
  if (!cut(d0 - eps, d1 - eps, false)) return null;
  return b - a > 1e-9 ? [a, b] : null;
}
/** How far past the triangle's plane a point is, seen from the eye: below zero before it. */
const beyond = (eye, t, p) => (eye.flat ? Math.sign(v3.dot(t.n, eye.way)) * (v3.dot(t.n, p) - t.d) : Math.sign(t.d) * (v3.dot(t.n, p) - t.d));
/** How far along the line of sight through p the triangle's plane lies, as a share of p's own distance (or a distance, seen flat). */
const reach = (eye, t, p) => (eye.flat ? (t.d - v3.dot(t.n, p)) / v3.dot(t.n, eye.way) : t.d / v3.dot(t.n, p));

/** The triangles as this eye sees them, ready to be asked for along an edge. */
class Sight {
  constructor(eye, tris, scale) {
    this.eye = eye;
    this.eps = 1e-6 * scale;
    this.stamp = 0;
    this.list = [];
    for (const tri of tris) {
      const e = tri.v.map(eye.from);
      const det = eye.flat ? v3.dot(v3.cross(v3.sub(e[1], e[0]), v3.sub(e[2], e[0])), eye.way) : v3.dot(v3.cross(e[0], e[1]), e[2]);
      const d = v3.dot(tri.n, e[0]);
      // Seen edge on it hides nothing.
      if (Math.abs(eye.flat ? v3.dot(tri.n, eye.way) : d) < (eye.flat ? 1e-9 : this.eps)) continue;
      this.list.push({ tri, e, n: tri.n, d, turn: Math.sign(det) || 1, order: tri.order, seen: 0, front: eye.flat ? v3.dot(tri.n, eye.way) < 0 : d < 0 });
    }
    // Six faces of a box about the eye, each with a grid; seen flat, one grid across the view. Axes of the box: across, up, ahead.
    const way = eye.way ?? [0, 0, -1];
    const right = v3.norm(v3.cross(Math.abs(way[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], way));
    this.axes = [right, v3.cross(way, right), way];
    this.faces = eye.flat ? [[0, 1, 2, 1]] : [[0, 1, 2, 1], [0, 1, 2, -1], [1, 2, 0, 1], [1, 2, 0, -1], [0, 2, 1, 1], [0, 2, 1, -1]];
    const boxed = this.list.map((t) => t.e.map((p) => this.boxed(p)));
    this.extent = 1;
    if (eye.flat) { let m = 1e-9; for (const l of boxed) for (const p of l) m = Math.max(m, Math.abs(p[0]), Math.abs(p[1])); this.extent = m * 1.0001; }
    this.cells = Math.max(4, Math.min(256, Math.ceil(Math.sqrt(this.list.length))));
    this.grids = this.faces.map(() => new Map());
    this.list.forEach((t, i) => {
      for (let k = 0; k < this.faces.length; k++) {
        const at = this.flatten(boxed[i], this.faces[k]);
        if (!at.length) continue;
        let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
        for (const [x, y] of at) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (x1 < -this.extent || y1 < -this.extent || x0 > this.extent || y0 > this.extent) continue;
        const grid = this.grids[k];
        for (let y = this.cell(y0); y <= this.cell(y1); y++) for (let x = this.cell(x0); x <= this.cell(x1); x++) { const key = y * this.cells + x; const g = grid.get(key); if (g) g.push(t); else grid.set(key, [t]); }
      }
    });
  }

  cell(x) { return Math.max(0, Math.min(this.cells - 1, Math.floor(((x / this.extent + 1) / 2) * this.cells))); }

  boxed(p) { return [v3.dot(p, this.axes[0]), v3.dot(p, this.axes[1]), v3.dot(p, this.axes[2])]; }

  /** Points (along the box's axes) as they fall on one of its faces; what lies behind the face is cut off. */
  flatten(points, [r, u, w, sign]) {
    if (this.eye.flat) return points;
    const near = this.eps * 10;
    const out = [];
    if (!points.some((p) => p[w] * sign > near)) return out;
    for (let i = 0; i < points.length; i++) {
      const [a, b] = [points[i], points[(i + 1) % points.length]];
      const [az, bz] = [a[w] * sign, b[w] * sign];
      if (az > near) out.push([a[r] / az, a[u] / az]);
      if ((az > near) !== (bz > near)) { const t = (near - az) / (bz - az); out.push([(a[r] + (b[r] - a[r]) * t) / near, (a[u] + (b[u] - a[u]) * t) / near]); }
    }
    return out;
  }

  /** Each triangle that might lie on the way to the edge p–q (already seen from the eye), once. */
  each(p, q, visit) {
    const stamp = ++this.stamp;
    const ends = [this.boxed(p), this.boxed(q)];
    const E = this.extent;
    const size = (2 * E) / this.cells;
    for (let k = 0; k < this.faces.length; k++) {
      const grid = this.grids[k];
      if (!grid.size) continue;
      const [a, b] = this.flatten(ends, this.faces[k]);
      if (!b || Math.max(a[0], b[0]) < -E || Math.max(a[1], b[1]) < -E || Math.min(a[0], b[0]) > E || Math.min(a[1], b[1]) > E) continue;
      const dy = b[1] - a[1];
      // Row by row: the part of the line in a row, and the cells it goes through there.
      for (let y = this.cell(Math.min(a[1], b[1])); y <= this.cell(Math.max(a[1], b[1])); y++) {
        let [s, e] = [0, 1];
        if (Math.abs(dy) > 1e-15) {
          const [l, h] = [(-E + y * size - a[1]) / dy, (-E + (y + 1) * size - a[1]) / dy];
          s = Math.max(0, Math.min(l, h) - 1e-9);
          e = Math.min(1, Math.max(l, h) + 1e-9);
        }
        if (s > e) continue;
        const [xs, xe] = [a[0] + (b[0] - a[0]) * s, a[0] + (b[0] - a[0]) * e];
        for (let x = this.cell(Math.min(xs, xe) - size * 1e-6); x <= this.cell(Math.max(xs, xe) + size * 1e-6); x++) {
          for (const t of grid.get(y * this.cells + x) ?? []) { if (t.seen === stamp) continue; t.seen = stamp; visit(t); }
        }
      }
    }
  }

  /** What lies before the edge, as spans of its length: [{ a, b, t }]. `skip(tri)` leaves out the edge's own. */
  before(p, q, skip) {
    const [P, Q] = [this.eye.from(p), this.eye.from(q)];
    const out = [];
    this.each(P, Q, (t) => { if (skip(t.tri)) return; const s = spanOver(this.eye, t, P, Q, this.eps); if (s) out.push({ a: s[0], b: s[1], t }); });
    return out;
  }

  /** The nearest surface behind the edge, piece by piece: [{ a, b, t }] with t null where there is none. */
  behind(p, q, skip, from = 0, to = 1) {
    const [P, Q] = [this.eye.from(p), this.eye.from(q)];
    const spans = [];
    this.each(P, Q, (t) => { if (skip(t.tri)) return; const s = spanOver(this.eye, t, P, Q, this.eps, -1); if (s) spans.push({ a: Math.max(from, s[0]), b: Math.min(to, s[1]), t }); });
    const cuts = [...new Set([from, to, ...spans.flatMap((s) => [s.a, s.b])])].filter((x) => x >= from && x <= to).sort((a, b) => a - b);
    const out = [];
    const add = (a, b, t) => { const last = out.at(-1); if (last && last.t === t && Math.abs(last.b - a) < 1e-9) last.b = b; else out.push({ a, b, t }); };
    const nearest = (x, list) => { const at = v3.lerp(P, Q, x); let best = null; let far = Infinity; for (const s of list) { const r = reach(this.eye, s.t, at); if (r < far) { far = r; best = s.t; } } return best; };
    const settle = (a, b, list, depth) => {
      const e = (b - a) * 1e-4;
      const [l, r] = [nearest(a + e, list), nearest(b - e, list)];
      if (l === r || depth > 12) { add(a, b, l); return; }
      // Two surfaces that pass through one another: where one takes over from the other.
      const gap = (x) => { const at = v3.lerp(P, Q, x); return reach(this.eye, l, at) - reach(this.eye, r, at); };
      let [lo, hi] = [a + e, b - e];
      for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (gap(mid) <= 0) lo = mid; else hi = mid; }
      settle(a, lo, list, depth + 1);
      settle(lo, b, list, depth + 1);
    };
    for (let i = 0; i + 1 < cuts.length; i++) {
      const [a, b] = [cuts[i], cuts[i + 1]];
      if (b - a < 1e-9) continue;
      const mid = (a + b) / 2;
      const list = spans.filter((s) => s.a <= mid && s.b >= mid);
      if (!list.length) add(a, b, null); else settle(a, b, list, 0);
    }
    return out;
  }
}

// ─────────────── the scene

/** What an object is for: its own word, or the nearest collection above it that has one. */
function usageOf(doc, obj) {
  const own = obj.lineArt?.usage ?? 'INHERIT';
  if (own !== 'INHERIT') return own;
  return collectionsOf(doc, obj).find((c) => c.lineArt?.usage && !['INHERIT', 'INCLUDE'].includes(c.lineArt.usage))?.lineArt.usage ?? 'INCLUDE';
}
/** The collections an object is in, nearest first, each followed by what it is inside. */
const collectionsOf = (doc, obj) => {
  const out = new Set();
  const climb = (id) => { const c = doc.collections?.find((x) => x.id === id); if (c && !out.has(c)) { out.add(c); parentIds(c).forEach(climb); } };
  objectCollections(obj).forEach(climb);
  return [...out];
};
/** A setting the nearest of object, then collection gives. */
const priorityOf = (doc, obj) => obj.lineArt?.intersectionPriority ?? collectionsOf(doc, obj).find((c) => c.lineArt?.intersectionPriority != null)?.lineArt.intersectionPriority ?? 0;
const maskOf = (doc, obj) => bits(collectionsOf(doc, obj).find((c) => c.lineArt?.intersectionMask?.some(Boolean))?.lineArt.intersectionMask);

/** A polygon cut to the side of a plane where n·p ≤ d, and the new side, if any. */
function cutBy(poly, n, d) {
  const h = poly.map((p) => v3.dot(n, p) - d);
  if (h.every((x) => x <= 0)) return { poly, side: null };
  const out = [];
  const made = [];
  poly.forEach((p, i) => {
    const j = (i + 1) % poly.length;
    if (h[i] <= 0) out.push(p);
    if ((h[i] <= 0) !== (h[j] <= 0)) { const x = v3.lerp(p, poly[j], h[i] / (h[i] - h[j])); out.push(x); made.push(x); }
  });
  return { poly: out, side: made.length === 2 ? made : null };
}
const spanWithin = (p, q, planes) => {
  let [a, b] = [0, 1];
  for (const [n, d] of planes) {
    const [f0, f1] = [d - v3.dot(n, p), d - v3.dot(n, q)];
    if (f0 < 0 && f1 < 0) return null;
    if (f0 < 0) a = Math.max(a, f0 / (f0 - f1)); else if (f1 < 0) b = Math.min(b, f0 / (f0 - f1));
  }
  return a < b ? [a, b] : null;
};

/** The line along which two triangles meet: [from, to], or null. */
export function meeting(s, t, eps) {
  const side = (tri, o) => o.v.map((p) => { const x = v3.dot(tri.n, p) - tri.d; return Math.abs(x) < eps ? 0 : x; });
  const [a, b] = [side(t, s), side(s, t)];
  const apart = (h) => h.every((x) => x > 0) || h.every((x) => x < 0) || h.every((x) => x === 0);
  if (apart(a) || apart(b)) return null;
  const along = v3.cross(s.n, t.n);
  if (v3.len(along) < 1e-9) return null;
  const dir = v3.norm(along);
  const part = (tri, h) => {
    const at = [];
    tri.v.forEach((p, i) => {
      const j = (i + 1) % 3;
      if (h[i] === 0) at.push(p);
      if (h[i] * h[j] < 0) at.push(v3.lerp(p, tri.v[j], h[i] / (h[i] - h[j])));
    });
    if (at.length < 2) return null;
    const x = at.map((p) => v3.dot(p, dir));
    const [lo, hi] = [x.indexOf(Math.min(...x)), x.indexOf(Math.max(...x))];
    return { lo: x[lo], hi: x[hi], at: (k) => v3.add(at[lo], v3.mul(dir, k - x[lo])) };
  };
  const [m, n] = [part(s, a), part(t, b)];
  if (!m || !n) return null;
  const [lo, hi] = [Math.max(m.lo, n.lo), Math.min(m.hi, n.hi)];
  return hi - lo > eps * 4 ? [m.at(lo), m.at(hi)] : null;
}

/** Pairs of triangles of two shapes whose boxes meet: near ones share a cell of a grid, and the few that span many cells are tried with all. */
function pairsOf(tris, eps, visit) {
  const boxes = new Map();
  const list = tris.map((t) => {
    const box = new Float64Array(6);
    for (let k = 0; k < 3; k++) { box[k] = Math.min(t.v[0][k], t.v[1][k], t.v[2][k]) - eps; box[k + 3] = Math.max(t.v[0][k], t.v[1][k], t.v[2][k]) + eps; }
    const all = boxes.get(t.shape);
    if (!all) boxes.set(t.shape, box.slice()); else for (let k = 0; k < 3; k++) { if (box[k] < all[k]) all[k] = box[k]; if (box[k + 3] > all[k + 3]) all[k + 3] = box[k + 3]; }
    return { t, box };
  });
  const meet = (p, q) => p[0] <= q[3] && q[0] <= p[3] && p[1] <= q[4] && q[1] <= p[4] && p[2] <= q[5] && q[2] <= p[5];
  // Only what reaches into another shape's box can meet it.
  const others = new Map([...boxes].map(([shape, box]) => [shape, [...boxes].filter(([o, b]) => o !== shape && meet(box, b)).map(([, b]) => b)]));
  const near = list.filter((x) => others.get(x.t.shape).some((b) => meet(x.box, b)));
  if (near.length < 2) return;
  const size = Math.max(1e-9, (near.reduce((s, { box }) => s + box[3] - box[0] + box[4] - box[1] + box[5] - box[2], 0) / near.length / 3) * 2);
  const cell = (x) => Math.floor(x / size);
  const pair = (o, x) => { if (o.t.shape !== x.t.shape && meet(o.box, x.box)) visit(o.t, x.t); };
  const cells = new Map();
  const wide = [];
  for (const x of near) {
    const r = Array.from(x.box, cell);
    for (const w of wide) pair(w, x);
    if ((r[3] - r[0] + 1) * (r[4] - r[1] + 1) * (r[5] - r[2] + 1) > 64) { for (const o of near) { if (o === x) break; if (!o.wide) pair(o, x); } x.wide = true; wide.push(x); continue; }
    for (let i = r[0]; i <= r[3]; i++) for (let j = r[1]; j <= r[4]; j++) for (let k = r[2]; k <= r[5]; k++) {
      const key = (i * 73856093) ^ (j * 19349663) ^ (k * 83492791);
      const held = cells.get(key);
      if (!held) { cells.set(key, [x]); continue; }
      // Two that share several cells are taken up in the first of them only.
      for (const o of held) if (o !== x && i === Math.max(r[0], cell(o.box[0])) && j === Math.max(r[1], cell(o.box[1])) && k === Math.max(r[2], cell(o.box[2]))) pair(o, x);
      held.push(x);
    }
  }
}

// ─────────────── the lines

/**
 * Line art of the scene as a modifier asks for it: chains in world space, [{ type, level, points, weights, shape }]. `exclude`: an object whose own
 * drawing it goes to. `seen(camera)`: what the camera is, for a test; else the modifier's or the scene's.
 */
export function lineArtChains(doc, m, { frame = doc.frame, width = doc.render.width, height = doc.render.height } = {}) {
  const holder = getObject(doc, m.customCamera && m.camera ? m.camera : doc.activeCamera) ?? doc.objects.find((o) => o.type === 'CAMERA');
  if (!holder || holder.type !== 'CAMERA') return { chains: [], camera: null };
  const cam = cameraData(doc, holder);
  const camera = cameraDescription(cam, worldMatrix(doc, holder), width, height);
  if (camera.pano) return { chains: [], camera };
  const ortho = camera.kind === 'ORTHO';
  const eye = ortho ? eyeAlong(camera.forward) : eyeAt(camera.position);
  const depth = (p) => v3.dot(v3.sub(p, camera.position), camera.forward);
  const [near, far] = [cam.clipStart ?? 0.1, cam.clipEnd ?? 1000];
  const toward = (p) => (ortho ? v3.mul(camera.forward, -1) : v3.norm(v3.sub(camera.position, p)));
  // The picture: x from −1 to 1 across its width, y in the same measure.
  const flat = (p) => { const d = v3.sub(p, camera.position); const k = (ortho ? camera.orthoScale / 2 : Math.max(near * 0.5, depth(p)) * camera.tanHalf); const z = ortho ? 1 : Math.max(near * 0.5, depth(p)); return [(v3.dot(d, camera.right) - (camera.shift?.[0] ?? 0) * z) / k, (v3.dot(d, camera.up) - (camera.shift?.[1] ?? 0) * z) / k]; };
  const aspect = height / width;
  const clip = [[v3.mul(camera.forward, -1), -near - v3.dot(camera.position, camera.forward)], [camera.forward, far + v3.dot(camera.position, camera.forward)]];
  /** The four sides of the picture widened by a share, as planes. */
  const sides = (wider) => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) => {
    const half = (ortho ? camera.orthoScale / 2 : camera.tanHalf) * (1 + wider) * (x ? 1 : aspect);
    const axis = x ? v3.mul(camera.right, x) : v3.mul(camera.up, y);
    const bound = half + (x ? x * (camera.shift?.[0] ?? 0) : y * (camera.shift?.[1] ?? 0));
    if (ortho) return [axis, bound + v3.dot(axis, camera.position)];
    const n = v3.sub(axis, v3.mul(camera.forward, bound));
    return [n, v3.dot(n, camera.position)];
  });
  const frameSides = sides(m.overscan ?? 0);

  // Everything in the world, as triangles and edges.
  const shapes = [];
  const tris = [];
  const edges = []; // { a, b, types, shape, left, right, ends: keys, verts }
  const q = new Vector3();
  const nm = new Matrix3();
  let total = 1e-6;
  const asked = LINE_TYPES.reduce((n, k) => n | (m[SETTING[k]] ? BIT[k] : 0), 0);
  for (const item of lineObjects(doc, { frame, instances: m.instances !== false })) {
    const usage = usageOf(doc, item.owner ?? item.object);
    if (usage === 'EXCLUDE') continue;
    const { mesh, matrix } = item;
    const shape = { index: shapes.length, name: item.name, object: item.object, owner: item.owner, usage, vgroups: mesh.vgroups ?? [], priority: priorityOf(doc, item.owner ?? item.object), mask: maskOf(doc, item.owner ?? item.object), source: false };
    const of = item.owner ?? item.object;
    shape.source = m.sourceType === 'SCENE' || (m.sourceType === 'OBJECT' ? of.id === m.sourceObject || item.object.id === m.sourceObject
      : !m.sourceCollection || [of, item.object].some((o) => collectionsOf(doc, o).some((c) => c.id === m.sourceCollection)) !== Boolean(m.invertCollection));
    shapes.push(shape);
    const points = mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(matrix); total = Math.max(total, Math.abs(q.x), Math.abs(q.y), Math.abs(q.z)); return [q.x, q.y, q.z]; });
    nm.getNormalMatrix(matrix);
    const flipped = matrix.determinant() < 0;
    const look = (f) => { const id = item.materials[mesh.faceMat?.[f] ?? 0] ?? item.materials[0]; return doc.materials?.find((x) => x.id === id) ?? null; };
    const onEdge = new Map();
    mesh.faces.forEach((face, f) => {
      const mat = look(f);
      for (const t of triangulateFace(mesh, face)) {
        const verts = t.map((c) => face[c]);
        const v = verts.map((i) => points[i]);
        const c = v3.cross(v3.sub(v[1], v[0]), v3.sub(v[2], v[0]));
        if (v3.len(c) < 1e-14) continue;
        const n = v3.mul(v3.norm(c), flipped ? -1 : 1);
        const tri = { v, verts, order: verts.map((i) => i + 1), shape, face: f, n, d: v3.dot(n, v[0]), mat, mark: Boolean(item.marks?.[f]), weight: usage === 'INTERSECTION_ONLY' ? 0 : mat?.lineArt?.occlusion ?? 1, mask: mat?.lineArt?.maskOn ? bits(mat.lineArt.mask) : 0 };
        tris.push(tri);
        for (let i = 0; i < 3; i++) { const k = edgeKey(verts[i], verts[(i + 1) % 3]); const on = onEdge.get(k); if (on) on.push(tri); else onEdge.set(k, [tri]); }
      }
    });
    const limit = -Math.cos(((shape.object.lineArt?.creaseOn ? shape.object.lineArt.crease ?? 140 : m.creaseAngle ?? 140) * Math.PI) / 180);
    const smooth = Boolean(mesh.smooth);
    if (usage === 'OCCLUSION_ONLY' || usage === 'INTERSECTION_ONLY') continue;
    for (const [key, edge] of edgeMap(mesh)) {
      const on = onEdge.get(key);
      const verts = [edge.a, edge.b];
      const [a, b] = verts.map((i) => points[i]);
      const put = (types, left = null, right = null) => edges.push({ a, b, types, shape, left, right, ends: verts.map((i) => `${shape.index}:${i}`), verts });
      if (!on) { if (!edge.faces.length) put(m.looseAsContour ? BIT.CONTOUR : BIT.LOOSE); continue; }
      const front = on.map((t) => v3.dot(t.n, toward(v3.lerp(a, b, 0.5))) > 0);
      let types = 0;
      if (on.length !== 2 || front[0] !== front[1]) types |= BIT.CONTOUR;
      if (on.length === 2) {
        if (v3.dot(on[0].n, on[1].n) < limit && (!smooth || m.creaseOnSmooth || (m.creaseOnSharp && mesh.marks?.sharp?.[key]))) types |= BIT.CREASE;
        if (on[0].mat !== on[1].mat) types |= BIT.MATERIAL;
      } else if (on.length > 2) types |= BIT.CREASE;
      if (mesh.marks?.freestyle?.[key]) types |= BIT.EDGE_MARK;
      if (types && m.faceMark) {
        const marked = on.map((t) => t.mark);
        const [some, all] = [marked.some(Boolean), marked.every(Boolean)];
        const pass = m.faceMarkBoundaries ? (m.faceMarkInvert ? !all : some && !all) : m.faceMarkInvert ? !some : all;
        if (!pass) types = m.faceMarkKeepContour ? types & BIT.CONTOUR : 0;
      }
      if (types) put(types, on[0], on[1] ?? null);
      // The line parting light from shade is looked for on every edge.
      else if (m.lightObject) put(0, on[0], on[1] ?? null);
    }
  }
  const eps = 1e-6 * total;

  // What lies before the near and beyond the far limit of the camera is cut away, and the cut shows as an outline.
  const kept = [];
  for (const tri of tris) {
    const z = tri.v.map(depth);
    if (z.every((x) => x >= near && x <= far)) { kept.push(tri); continue; }
    if (z.every((x) => x < near) || z.every((x) => x > far)) continue;
    let poly = tri.v;
    for (const [n, d] of clip) {
      const r = cutBy(poly, n, d);
      poly = r.poly;
      if (r.side && m.clipBoundaries !== false && tri.shape.usage !== 'OCCLUSION_ONLY') edges.push({ a: r.side[0], b: r.side[1], types: BIT.CONTOUR, shape: tri.shape, left: tri, right: null, ends: null, verts: null, cutOut: true });
    }
    for (let i = 1; i + 1 < poly.length; i++) kept.push({ ...tri, v: [poly[0], poly[i], poly[i + 1]], order: [1, i + 1, i + 2], whole: tri });
  }
  const solid = kept.filter((t) => !m.backFaceCulling || v3.dot(t.n, toward(t.v[0])) > 0);

  if (asked & BIT.INTERSECTION) {
    const may = solid.filter((t) => t.shape.usage !== 'OCCLUSION_ONLY');
    const found = new Set();
    pairsOf(may, eps, (s, t) => {
      const [u, w] = [s.shape.usage, t.shape.usage];
      if ((u === 'NO_INTERSECTION' || w === 'NO_INTERSECTION') && u !== 'FORCE_INTERSECTION' && w !== 'FORCE_INTERSECTION') return;
      const line = meeting(s, t, eps);
      if (!line) return;
      const name = line.map((p) => p.map((x) => Math.round(x / (eps * 50))).join()).sort().join('|');
      if (found.has(name)) return;
      found.add(name);
      const rank = (x) => x.mat?.lineArt?.intersectionPriority ?? x.shape.priority;
      const shape = rank(t) > rank(s) ? t.shape : s.shape;
      const mask = s.shape.mask | t.shape.mask;
      const want = bits(m.intersectionMaskBits);
      if (want && !(m.intersectionMaskMatch ? mask === want : mask & want)) return;
      edges.push({ a: line[0], b: line[1], types: BIT.INTERSECTION, shape, also: s.shape === shape ? t.shape : s.shape, left: s, right: t, ends: null, verts: null });
    });
  }

  // ── The light: which way it shines, what it parts, and the shadows that fall.
  const light = m.lightObject ? getObject(doc, m.lightObject) : null;
  let shone = null;
  let lit = () => false;
  if (light) {
    const e = worldMatrix(doc, light).elements;
    const at = [e[12], e[13], e[14]];
    const way = v3.norm([-e[8], -e[9], -e[10]]);
    const sun = light.type !== 'LIGHT' || light.data.kind === 'SUN';
    const source = sun ? eyeAlong(way) : eyeAt(at);
    const [lr, lu] = [v3.norm([e[0], e[1], e[2]]), v3.norm([e[4], e[5], e[6]])];
    // What its camera covers: a box for a sun, a shell about a lamp.
    const half = (m.shadowSize ?? 200) / 2;
    const planes = sun ? [[lr, half + v3.dot(lr, at)], [v3.mul(lr, -1), half - v3.dot(lr, at)], [lu, half + v3.dot(lu, at)], [v3.mul(lu, -1), half - v3.dot(lu, at)], [way, (m.shadowFar ?? 200) + v3.dot(way, at)]] : [];
    const within = (a, b) => {
      const s = spanWithin(a, b, planes);
      if (!s || sun) return s;
      const ok = (p) => { const d = v3.dist(p, at); return d >= (m.shadowNear ?? 0.1) && d <= (m.shadowFar ?? 200); };
      return ok(a) && ok(b) ? s : null;
    };
    shone = new Sight(source, tris.filter((t) => t.weight > 0), total);
    lit = (t, p) => v3.dot(t.n, sun ? v3.mul(way, -1) : v3.sub(at, p)) > 0;
    const border = [];
    for (const e1 of edges) {
      if (e1.types === BIT.INTERSECTION || e1.cutOut || !e1.left) { if (e1.types & BIT.LOOSE) border.push(e1); continue; }
      const mid = v3.lerp(e1.a, e1.b, 0.5);
      const parts = !e1.right || lit(e1.left, mid) !== lit(e1.right, mid);
      if (!parts) continue;
      border.push(e1);
      if (asked & BIT.LIGHT_CONTOUR) e1.types |= BIT.LIGHT_CONTOUR;
    }
    if (asked & BIT.SHADOW) for (const e1 of border) {
      const own = (t) => holds(t, e1);
      const span = within(e1.a, e1.b);
      if (!span) continue;
      const hidden = merged(shone.before(e1.a, e1.b, own));
      let from = span[0];
      for (const h of [...hidden, { a: span[1], b: span[1] }]) {
        const to = Math.min(h.a, span[1]);
        if (to - from > 1e-6) {
          for (const part of shone.behind(e1.a, e1.b, own, from, to)) {
            if (!part.t || part.b - part.a < 1e-7) continue;
            const land = (x) => { const p = v3.lerp(e1.a, e1.b, x); const P = source.from(p); const r = reach(source, part.t, P); return sun ? v3.add(p, v3.mul(way, r)) : v3.add(at, v3.mul(P, r)); };
            const [a, b] = [land(part.a), land(part.b)];
            if (v3.dist(a, b) < eps * 10) continue;
            // On a face turned away from the light nothing can fall: it is dark already.
            if (!lit(part.t.tri, v3.lerp(a, b, 0.5))) continue;
            edges.push({ a, b, types: BIT.SHADOW, shape: e1.shape, left: part.t.tri, right: null, ends: null, verts: null, cast: true });
          }
        }
        from = Math.max(from, h.b);
      }
    }
  }

  // ── What hides each line, and the pieces of it that are wanted.
  const sight = new Sight(eye, solid.filter((t) => t.weight > 0), total);
  const enclosed = shone && m.shadowRegion === 'ILLUMINATED_ENCLOSED';
  const behindAll = ((m.silhouette && m.silhouette !== 'NONE') || enclosed) && asked & BIT.CONTOUR ? (m.backFaceCulling ? new Sight(eye, kept, total) : sight) : null;
  const pieces = [];
  const [lo, hi] = [m.levelStart ?? 0, m.occlusionRange ? Math.max(m.levelStart ?? 0, m.levelEnd ?? 0) : m.levelStart ?? 0];
  const wanted = bits(m.materialMaskBits);
  for (const edge of edges) {
    let types = edge.types & asked;
    if (!types) continue;
    if (!edge.shape.source && !edge.also?.source) continue;
    // One edge is one line, of the first type it has, unless each type is to have its own.
    if (!m.overlapTypes) types &= -types;
    // A cut lies right on the limit it was cut at.
    const limits = edge.cutOut ? [] : clip;
    const inside = spanWithin(edge.a, edge.b, limits);
    if (!inside) continue;
    // Outside the picture altogether it is left out; what reaches into it is kept whole unless trimmed.
    const frameSpan = spanWithin(edge.a, edge.b, [...limits, ...frameSides]);
    if (!frameSpan) continue;
    const span = m.trimToImage ? frameSpan : inside;
    const own = (t) => holds(t, edge);
    const cover = sight.before(edge.a, edge.b, own);
    const cuts = new Set([span[0], span[1]]);
    for (const c of cover) for (const x of [c.a, c.b]) if (x > span[0] && x < span[1]) cuts.add(x);
    const split = (list) => { for (const s of list) for (const x of [s.a, s.b]) if (x > span[0] && x < span[1]) cuts.add(x); };
    // Light and shade part only where the light gets to.
    const parting = edge.types & asked & BIT.LIGHT_CONTOUR;
    const shade = shone && (parting || (m.shadowRegion !== 'NONE' && !(edge.types & BIT.SHADOW))) ? merged(shone.before(edge.a, edge.b, own)) : null;
    if (shade) split(shade);
    const back = types & BIT.CONTOUR && behindAll ? behindAll.behind(edge.a, edge.b, own, span[0], span[1]) : null;
    if (back) split(back);
    const beyondLit = enclosed && back ? litBehind(back, shone, lit, edge, eye) : null;
    if (beyondLit) split(beyondLit);
    const list = tidy([...cuts].sort((a, b) => a - b), v3.dist(edge.a, edge.b), eps);
    for (let i = 0; i + 1 < list.length; i++) {
      const mid = (list[i] + list[i + 1]) / 2;
      let [level, mask] = [0, 0];
      for (const c of cover) if (c.a <= mid && c.b > mid) { level += c.t.tri.weight; mask |= c.t.tri.mask; }
      if (level < lo || level > hi) continue;
      if (m.materialMask && (m.materialMaskMatch ? mask !== wanted : !(mask & wanted))) continue;
      let kinds = types;
      if (back && m.silhouette !== 'NONE' && kinds & BIT.CONTOUR) {
        const on = back.find((x) => x.a <= mid && x.b >= mid)?.t?.tri.shape ?? null;
        const inner = m.silhouette === 'INDIVIDUAL' ? on === edge.shape : Boolean(on?.source);
        if (inner !== Boolean(m.invertSilhouette)) kinds &= ~BIT.CONTOUR;
      }
      if (parting && shade.some((s) => s.a <= mid && s.b >= mid)) kinds &= ~BIT.LIGHT_CONTOUR;
      if (shone && m.shadowRegion !== 'NONE' && !(edge.types & BIT.SHADOW)) {
        const p = v3.lerp(edge.a, edge.b, mid);
        const bright = !shade.some((s) => s.a <= mid && s.b >= mid) && [edge.left, edge.right].some((t) => !t || (lit(t, p) && (v3.dot(t.n, toward(p)) > 0 || !edge.right)));
        let pass = m.shadowRegion === 'SHADED' ? !bright : bright;
        // Lit shapes are closed where light ends: an outline counts when just one side of it is lit, the surface or what is seen behind it.
        if (beyondLit) pass = bright !== beyondLit.some((s) => s.a <= mid && s.b >= mid);
        // The line between light and shade stays, whatever lies about it.
        if (!pass) { if (!parting || beyondLit || shade.some((s) => s.a <= mid && s.b >= mid)) continue; kinds = BIT.LIGHT_CONTOUR; }
      }
      if (!kinds) continue;
      const [s, t] = [list[i], list[i + 1]];
      const [a, b] = [v3.lerp(edge.a, edge.b, s), v3.lerp(edge.a, edge.b, t)];
      const end = (x, p) => (edge.ends && x === 0 ? edge.ends[0] : edge.ends && x === 1 ? edge.ends[1] : p.map((y) => Math.round(y / (eps * 100))).join());
      for (const k of LINE_TYPES) if (kinds & BIT[k]) pieces.push({ type: k, a, b, level, mask, shape: edge.shape, ends: [end(s, a), end(t, b)], weights: weightsAt(m, edge, s, t) });
    }
  }
  return { chains: finish(m, chained(m, pieces), flat, eps), camera, ortho, toward };
}

/** Whether a triangle is one of an edge's own: beside it, or cut from one that is. */
function holds(t, edge) {
  const real = t.whole ?? t;
  if (real === edge.left || real === edge.right || t === edge.left || t === edge.right) return true;
  return Boolean(edge.verts) && real.shape === edge.shape && real.verts.includes(edge.verts[0]) && real.verts.includes(edge.verts[1]);
}
/** Spans that touch, as one. */
function merged(spans) {
  const out = [];
  for (const s of spans.map(({ a, b }) => ({ a, b })).sort((x, y) => x.a - y.a)) { const last = out.at(-1); if (last && s.a <= last.b + 1e-7) last.b = Math.max(last.b, s.b); else out.push(s); }
  return out;
}
/** Cuts too close to tell apart are one. */
function tidy(cuts, length, eps) {
  const least = Math.max(1e-7, (eps * 20) / Math.max(length, 1e-12));
  const out = [cuts[0]];
  for (const x of cuts.slice(1, -1)) if (x - out.at(-1) > least && cuts.at(-1) - x > least) out.push(x);
  if (cuts.length > 1) out.push(cuts.at(-1));
  return out;
}
/** Where light falls on what is seen right behind an outline: spans of the outline's length. */
function litBehind(back, shone, lit, edge, eye) {
  const out = [];
  const [P, Q] = [eye.from(edge.a), eye.from(edge.b)];
  for (const { a, b, t } of back) {
    if (!t) continue;
    const [pa, pb] = [v3.lerp(P, Q, a), v3.lerp(P, Q, b)];
    const land = (p) => { const r = reach(eye, t, p); return eye.flat ? v3.add(p, v3.mul(eye.way, r)) : v3.add(eye.position, v3.mul(p, r)); };
    const [qa, qb] = [land(pa), land(pb)];
    const tri = t.tri.whole ?? t.tri;
    if (!lit(tri, v3.lerp(qa, qb, 0.5))) continue;
    // A share of the way along the surface, as one of the way along the outline before it.
    const [ha, hb] = eye.flat ? [1, 1] : [v3.dot(t.n, pa), v3.dot(t.n, pb)];
    const share = (y) => a + ((b - a) * y * ha) / ((1 - y) * hb + y * ha);
    let from = 0;
    for (const h of [...merged(shone.before(qa, qb, (x) => x === tri)), { a: 1, b: 1 }]) { if (h.a > from + 1e-7) out.push({ a: share(from), b: share(h.a) }); from = Math.max(from, h.b); }
  }
  return merged(out);
}
function weightsAt(m, edge, s, t) {
  if (!m.sourceGroup || !edge.verts) return null;
  const out = {};
  for (const g of edge.shape.vgroups) {
    if (!g.name.startsWith(m.sourceGroup)) continue;
    const [a, b] = edge.verts.map((i) => { const w = g.w[i] ?? 0; return m.invertSourceGroup ? 1 - w : w; });
    const name = m.matchGroupNames ? g.name : m.outputGroup || 'Group';
    const at = [a + (b - a) * s, a + (b - a) * t];
    out[name] = out[name] ? out[name].map((x, i) => Math.max(x, at[i])) : at;
  }
  return Object.keys(out).length ? out : null;
}

// ─────────────── chains

/** Pieces joined end to end: those of one type, level and object; at a fork the line goes on as straight as it can. */
function chained(m, pieces) {
  const kindOf = (p) => (m.chainAll ? 'ALL' : m.chainIntersections && p.type === 'INTERSECTION' ? 'CONTOUR' : p.type);
  const groups = new Map();
  for (const p of pieces) { const key = `${kindOf(p)}|${p.level}|${p.mask}|${m.chainAll || p.type === 'INTERSECTION' || p.type === 'SHADOW' || m.chainIntersections ? '' : p.shape.index}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(p); }
  const out = [];
  for (const list of groups.values()) {
    // Two pieces at the same place are one, unless overlapping edges are to be told apart.
    const at = new Map();
    const seen = new Set();
    const own = m.overlappingEdges ? list : list.filter((p) => { const k = [...p.ends].sort().join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
    own.forEach((p) => p.ends.forEach((k, side) => { const l = at.get(k); if (l) l.push({ p, side }); else at.set(k, [{ p, side }]); }));
    const used = new Set();
    const onward = (piece, side) => {
      const p = piece.ends[side];
      const from = side ? piece.a : piece.b;
      const here = side ? piece.b : piece.a;
      const dir = v3.norm(v3.sub(here, from));
      let best = null;
      let most = -Infinity;
      for (const x of at.get(p)) { if (used.has(x.p)) continue; const next = x.side ? x.p.a : x.p.b; const k = v3.dot(dir, v3.norm(v3.sub(next, here))); if (k > most) { most = k; best = x; } }
      return best;
    };
    const walk = (start) => {
      used.add(start);
      const points = [start.a, start.b];
      const weights = [start.weights && [0], start.weights && [1]].map((x, i) => (x ? Object.fromEntries(Object.entries(start.weights).map(([k, w]) => [k, w[i]])) : null));
      const ends = [...start.ends];
      for (const forward of [true, false]) {
        let [piece, side] = [start, forward ? 1 : 0];
        for (let x = onward(piece, side); x; x = onward(piece, side)) {
          used.add(x.p);
          [piece, side] = [x.p, x.side ? 0 : 1];
          const w = piece.weights ? Object.fromEntries(Object.entries(piece.weights).map(([k, v]) => [k, v[side]])) : null;
          if (forward) { points.push(side ? piece.b : piece.a); weights.push(w); ends[1] = piece.ends[side]; } else { points.unshift(side ? piece.b : piece.a); weights.unshift(w); ends[0] = piece.ends[side]; }
        }
      }
      out.push({ type: start.type, kind: kindOf(start), level: start.level, mask: start.mask, shape: start.shape, points, weights: weights.some(Boolean) ? weights : null, closed: ends[0] === ends[1] && points.length > 2 });
    };
    // From loose ends first, so that a line is not started in its middle.
    for (const p of own) if (!used.has(p) && p.ends.some((k) => at.get(k).length === 1)) walk(p);
    for (const p of own) if (!used.has(p)) walk(p);
  }
  return out;
}

const turned = (c) => ({ ...c, points: [...c.points].reverse(), weights: c.weights ? [...c.weights].reverse() : null });
/** Chains joined over small gaps, smoothed, split at sharp turns. */
function finish(m, chains, flat, eps) {
  // In tenths of half the picture's width, or of a scene unit.
  const threshold = (m.chainThreshold ?? 0.001) / 10;
  const apart = (p, q) => { if (m.chainGeometry) return v3.dist(p, q); const [a, b] = [flat(p), flat(q)]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  let list = chains;
  if (threshold > 0) {
    // The nearest end of another line of its kind, as long as there is one near enough.
    const open = new Set(list);
    const out = [];
    const size = threshold;
    const cells = new Map();
    const place = (p) => (m.chainGeometry ? p : flat(p)).map((x) => Math.floor(x / size));
    const file = (c) => { for (const end of [0, 1]) { const k = place(end ? c.points.at(-1) : c.points[0]).join(); const l = cells.get(k); if (l) l.push({ c, end }); else cells.set(k, [{ c, end }]); } };
    for (const c of list) if (!c.closed) file(c);
    for (const first of list) {
      if (!open.has(first)) continue;
      open.delete(first);
      let c = first;
      if (!c.closed && (c.type !== 'LOOSE' || m.chainLoose)) for (const back of [false, true]) {
        if (back) c = turned(c);
        for (;;) {
          const p = c.points.at(-1);
          const at = place(p);
          let best = null;
          let near = threshold;
          const look = (key) => { for (const x of cells.get(key) ?? []) { if (!open.has(x.c) || x.c.kind !== c.kind || x.c.level !== c.level || x.c.mask !== c.mask || (x.c.shape !== c.shape && !['INTERSECTION', 'SHADOW'].includes(c.type) && !m.chainAll)) continue; const d = apart(p, x.end ? x.c.points.at(-1) : x.c.points[0]); if (d <= near) { near = d; best = x; } } };
          const around = (k, done) => { if (k === at.length) { look(done.join()); return; } for (const d of [-1, 0, 1]) around(k + 1, [...done, at[k] + d]); };
          around(0, []);
          if (!best) break;
          open.delete(best.c);
          const o = best.end ? turned(best.c) : best.c;
          const skip = v3.dist(p, o.points[0]) < eps * 200 ? 1 : 0;
          c = { ...c, points: [...c.points, ...o.points.slice(skip)], weights: c.weights || o.weights ? [...(c.weights ?? c.points.map(() => null)), ...(o.weights ?? o.points.map(() => null)).slice(skip)] : null };
        }
      }
      if (c !== first && c.points.length > first.points.length && v3.dist(c.points[0], c.points.at(-1)) < eps * 200) c = { ...c, closed: true };
      out.push(c);
    }
    list = out;
  }
  const keep = (c, on) => ({ ...c, points: c.points.filter((_, i) => on[i]), weights: c.weights?.filter((_, i) => on[i]) ?? null });
  if (m.smoothTolerance > 0) {
    // A point is let go when the line past it runs within the tolerance (in five hundredths of half the picture) of it.
    const limit = m.smoothTolerance / 500;
    list = list.map((c) => {
      const at = c.points.map(flat);
      const on = at.map(() => true);
      let from = 0;
      for (let i = 1; i + 1 < at.length; i++) {
        const [a, b] = [at[from], at[i + 1]];
        const d = [b[0] - a[0], b[1] - a[1]];
        const l = Math.hypot(...d) || 1e-12;
        const close = (p) => { const [x, y] = [p[0] - a[0], p[1] - a[1]]; const k = (x * d[0] + y * d[1]) / l; return Math.abs(x * d[1] - y * d[0]) / l < limit && k > -limit && k < l + limit; };
        if (at.slice(from + 1, i + 1).every(close)) on[i] = false; else from = i;
      }
      return keep(c, on);
    });
  }
  if (m.splitAngle > 0) {
    list = list.flatMap((c) => {
      const at = c.points.map(flat);
      const out = [];
      let from = 0;
      const cut = (to) => { out.push({ ...c, closed: false, points: c.points.slice(from, to + 1), weights: c.weights?.slice(from, to + 1) ?? null }); from = to; };
      for (let i = 1; i + 1 < at.length; i++) {
        const [u, w] = [[at[i - 1][0] - at[i][0], at[i - 1][1] - at[i][1]], [at[i + 1][0] - at[i][0], at[i + 1][1] - at[i][1]]];
        const angle = (Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1]) / (Math.hypot(...u) * Math.hypot(...w) || 1)))) * 180) / Math.PI;
        if (angle < m.splitAngle) cut(i);
      }
      cut(at.length - 1);
      return out;
    });
  }
  return list.filter((c) => c.points.length > 1);
}

// ─────────────── the modifier

/**
 * The strokes a line art modifier adds to its drawing, in the drawing's own space. Each turns its flat side to the camera it was made for (`eye`,
 * or `way` when that camera looks along parallel lines).
 */
export function lineArtStrokes(doc, obj, m, frame = doc.frame) {
  const { chains, camera, toward } = lineArtChains(doc, m, { frame });
  if (!camera || camera.pano) return [];
  const inverse = worldMatrix(doc, obj).clone().invert();
  const p = new Vector3();
  const local = (x) => { p.set(x[0], x[1], x[2]).applyMatrix4(inverse); return [p.x, p.y, p.z]; };
  const active = getObject(doc, doc.activeCamera);
  let pull = toward;
  if (m.customCamera && m.camera && !m.offsetToCustomCamera && active && active.id !== m.camera) { const e = worldMatrix(doc, active).elements; pull = active.data.kind === 'ORTHO' ? () => v3.norm([e[8], e[9], e[10]]) : (x) => v3.norm(v3.sub([e[12], e[13], e[14]], x)); }
  const origin = local([0, 0, 0]);
  const facing = camera.kind === 'ORTHO' ? { way: v3.norm(v3.sub(local(v3.mul(camera.forward, -1)), origin)) } : { eye: local(camera.position) };
  return chains.map((c) => {
    const s = { points: c.points.map((x) => local(m.depthOffset ? v3.add(x, v3.mul(pull(x), m.depthOffset)) : x)), width: m.width ?? 2, frame, facing, lineType: c.type };
    if ((m.strength ?? 1) !== 1) s.strength = c.points.map(() => m.strength);
    if (c.weights) { const names = [...new Set(c.weights.flatMap((w) => Object.keys(w ?? {})))]; s.weights = Object.fromEntries(names.map((n) => [n, c.weights.map((w) => w?.[n] ?? 0)])); }
    return s;
  });
}

const kept = new WeakMap();
/** The same, kept as long as the document stays as it is: a picture drawn again and again does not work it out again. */
export function lineArtFor(doc, obj, m, frame = doc.frame) {
  if (m.baked) return m.baked[frame] ?? m.baked[Math.max(...Object.keys(m.baked).map(Number).filter((f) => f <= frame), Math.min(...Object.keys(m.baked).map(Number)))] ?? [];
  if (doc._rev == null) return lineArtStrokes(doc, obj, m, frame);
  let held = kept.get(doc);
  if (!held || held.rev !== doc._rev) kept.set(doc, (held = { rev: doc._rev, made: new Map() }));
  const { baked, enabled, layer, name, ...settings } = m;
  void baked; void enabled; void layer; void name;
  const key = `${obj.id}|${frame}|${JSON.stringify(settings)}`;
  let strokes = held.made.get(key);
  if (!strokes) {
    if (held.made.size > 300) held.made.clear();
    held.made.set(key, (strokes = lineArtStrokes(doc, obj, m, frame)));
  }
  return strokes;
}

/**
 * What a drawing knows of the scene, hung on the function that moves its points: `viewer`, the active camera in the drawing's own space ({ eye } or
 * { way }, with right and up), `toWorld(point)`, `origin(id)` of another object in the world, and `lineArt(modifier)`.
 */
export function drawnInScene(doc, obj, frame, deform) {
  const world = worldMatrix(doc, obj);
  const p = new Vector3();
  const through = (m, x) => { p.set(x[0], x[1], x[2]).applyMatrix4(m); return [p.x, p.y, p.z]; };
  let viewer;
  Object.defineProperty(deform, 'viewer', { get: () => {
    if (viewer !== undefined) return viewer;
    const cam = getObject(doc, doc.activeCamera) ?? doc.objects.find((o) => o.type === 'CAMERA');
    if (cam?.type !== 'CAMERA') return (viewer = null);
    const inverse = world.clone().invert();
    const e = worldMatrix(doc, cam).elements;
    const zero = through(inverse, [0, 0, 0]);
    const way = (x) => v3.norm(v3.sub(through(inverse, x), zero));
    const [right, up, back] = [way([e[0], e[1], e[2]]), way([e[4], e[5], e[6]]), way([e[8], e[9], e[10]])];
    viewer = { right, up, back, ...(cam.data.kind === 'ORTHO' ? { way: back } : { eye: through(inverse, [e[12], e[13], e[14]]) }) };
    return viewer;
  } });
  deform.toWorld = (x) => through(world, x);
  deform.origin = (id) => { const o = getObject(doc, id); if (!o) return null; const e = worldMatrix(doc, o).elements; return [e[12], e[13], e[14]]; };
  const relative = (o) => world.clone().invert().multiply(worldMatrix(doc, o));
  deform.space = (id) => { const o = getObject(doc, id); return o ? relative(o).elements.slice() : null; };
  deform.range = [doc.frameStart ?? 1, doc.frameEnd ?? 250];
  deform.fps = doc.fps ?? 24;
  // What the strokes are drawn with: the object's material slots.
  const styles = new Map();
  deform.style = (slot) => { if (!styles.has(slot)) styles.set(slot, materialStyle(slotMaterial(doc, obj, slot))); return styles.get(slot); };
  deform.slots = () => obj.materials?.length ?? 0;
  deform.slot = (id) => (obj.materials ?? []).indexOf(id);
  /** The bones of a rig as they pull at this drawing. */
  deform.rig = (id) => {
    const rig = getObject(doc, id);
    if (rig?.type !== 'ARMATURE') return null;
    const arm = evaluatedArmature(doc, rig);
    const poses = bonePoseMatrices(arm);
    const at = relative(rig);
    const toRig = at.clone().invert();
    return arm.bones.map((b, i) => { const rest = restBoneMatrix(b); return { name: b.name, matrix: at.clone().multiply(poses[i]).multiply(rest.clone().invert()).multiply(toRig), rest: at.clone().multiply(rest), toRig, head: b.head, tail: b.tail, envelope: b.envelope }; });
  };
  deform.lineArt = (m) => lineArtFor(doc, obj, m, frame);
  return deform;
}
