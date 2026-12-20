// The view map: every feature line of the scene as the camera sees it. Feature edges (sharp ones on mesh edges, smooth ones across faces) are cut
// where they cross in the picture, and each piece knows its natures, what hides it (its quantitative invisibility) and what lies behind it.
// Coordinates are the camera's: x right, y up, z towards the viewer. In the picture they are pixels from the lower left corner.
import { Matrix3, Vector3 } from 'three';
import { GEOMETRY_TYPES, evaluatedMesh, isVisible, worldMatrix } from './doc.js';
import { buildBVH } from './bvh.js';
import { edgeKey, edgeMap, faceNormal, triangulateFace, v3 } from './mesh.js';
import { isInstanceSource, sceneInstances } from './scenes.js';

export const NATURE = {
  POINT: 0, S_VERTEX: 1, VIEW_VERTEX: 2, NON_T_VERTEX: 4, T_VERTEX: 8, CUSP: 16,
  NO_FEATURE: 0, SILHOUETTE: 1, BORDER: 2, CREASE: 4, RIDGE: 8, VALLEY: 16, SUGGESTIVE_CONTOUR: 32, MATERIAL_BOUNDARY: 64, EDGE_MARK: 128,
};
const OUTLINE = NATURE.SILHOUETTE | NATURE.BORDER;
const MARKED = 100000;

/** The mesh of an object as it renders, and which of its faces are marked for line drawing. */
function markedMesh(doc, obj, frame) {
  const marks = obj.data?.faceMarks;
  if (!marks?.some(Boolean)) { const mesh = evaluatedMesh(doc, obj, { frame, render: true }); return mesh && { mesh, marks: null }; }
  // Modifiers carry material slots along with the faces they make: a mark travels as a slot out of the way of the real ones.
  const faceMat = obj.data.faces.map((_, f) => (obj.data.faceMat?.[f] ?? 0) + (marks[f] ? MARKED : 0));
  const mesh = evaluatedMesh(doc, { ...obj, data: { ...obj.data, faceMat } }, { frame, render: true });
  if (!mesh) return null;
  return { mesh: { ...mesh, faceMat: mesh.faces.map((_, f) => (mesh.faceMat?.[f] ?? 0) % MARKED) }, marks: mesh.faces.map((_, f) => (mesh.faceMat?.[f] ?? 0) >= MARKED) };
}

/** What lines are drawn of: [{ object, owner, name, matrix, mesh, marks, materials }], instances included. `keep(object)` leaves some out. */
export function lineObjects(doc, { frame = doc.frame, keep = () => true, instances = true } = {}) {
  const out = [];
  const add = (object, matrix, owner) => {
    if (!GEOMETRY_TYPES.has(object.type) || !keep(object, owner)) return;
    const got = markedMesh(doc, object, frame);
    if (!got?.mesh.faces.length && !got?.mesh.loose?.length) return;
    out.push({ object, owner, name: object.name, matrix, ...got, materials: got.mesh.materials ?? object.materials ?? [] });
  };
  if (instances) for (const inst of sceneInstances(doc, { frame })) if (isVisible(doc, inst.owner) && !inst.owner.hideRender) add(inst.object, inst.matrix, inst.owner);
  for (const obj of doc.objects) {
    if (!isVisible(doc, obj) || obj.hideRender || (instances && isInstanceSource(doc, obj)) || obj.smoke || obj.smokeFlow || obj.fluidFlow) continue;
    add(obj, worldMatrix(doc, obj), obj);
  }
  return out;
}

/** The camera as the view map needs it: to the camera's space, and from there to pixels with y up. */
export function viewOf(camera, width, height) {
  const ortho = camera.kind === 'ORTHO';
  const k = width / 2 / (ortho ? camera.orthoScale / 2 : camera.tanHalf);
  const scale = (z) => (ortho ? k : k / Math.max(1e-6, -z));
  // The middle of the film, moved aside by the lens's shift.
  const [mx, my] = [width / 2 - (camera.shift?.[0] ?? 0) * k, height / 2 - (camera.shift?.[1] ?? 0) * k];
  return {
    camera, width, height, ortho, scale,
    toCamera: (p) => { const d = v3.sub(p, camera.position); return [v3.dot(d, camera.right), v3.dot(d, camera.up), -v3.dot(d, camera.forward)]; },
    toWorld: (p) => [0, 1, 2].map((i) => camera.position[i] + camera.right[i] * p[0] + camera.up[i] * p[1] - camera.forward[i] * p[2]),
    turn: (n) => [v3.dot(n, camera.right), v3.dot(n, camera.up), -v3.dot(n, camera.forward)],
    project: (p) => { const s = scale(p[2]); return [mx + p[0] * s, my + p[1] * s]; },
    /** A pixel with a depth back to the camera's space. */
    unproject: (x, y, z) => { const s = scale(z); return [(x - mx) / s, (y - my) / s, z]; },
  };
}

let serial = 0;
export class SVertex {
  constructor(p3, p2, shape) { this.p3 = p3; this.p2 = p2; this.shape = shape; this.id = serial++; this.fedges = []; this.normals = []; this.viewvertex = null; this.curv = null; }
  get nature() { return NATURE.S_VERTEX | (this.viewvertex?.nature ?? 0); }
}
export class FEdge {
  constructor(a, b, nature, smooth, shape) { this.a = a; this.b = b; this.nature = nature; this.smooth = smooth; this.shape = shape; this.id = serial++; this.next = null; this.previous = null; this.viewedge = null; this.left = -1; this.right = -1; this.normalLeft = null; this.normalRight = null; this.behind = null; }
  /** Two pieces of it, parted at a vertex. */
  split(v) {
    const half = (a, b) => Object.assign(new FEdge(a, b, this.nature, this.smooth, this.shape), { left: this.left, right: this.right, normalLeft: this.normalLeft, normalRight: this.normalRight });
    const parts = [half(this.a, v), half(v, this.b)];
    this.a.fedges = this.a.fedges.map((x) => (x === this ? parts[0] : x));
    this.b.fedges = this.b.fedges.map((x) => (x === this ? parts[1] : x));
    v.fedges.push(...parts);
    return parts;
  }
}
/** Where view edges meet: 'N' a real vertex, 'T' a crossing in the picture, with the front line's vertex and the back line's. */
export class ViewVertex {
  constructor(kind, svertex, back = null) { this.kind = kind; this.svertex = svertex; this.back = back; this.edges = []; this.id = serial++; }
  get nature() { return NATURE.VIEW_VERTEX | (this.kind === 'T' ? NATURE.T_VERTEX : NATURE.NON_T_VERTEX); }
  /** At a crossing, the other half of the same line. */
  mate(edge) {
    if (this.kind !== 'T') return null;
    const side = this.edges.find((x) => x.edge === edge)?.front;
    return this.edges.find((x) => x.edge !== edge && x.front === side)?.edge ?? null;
  }
}
export class ViewEdge {
  constructor(nature, shape) { this.nature = nature; this.shape = shape; this.fedges = []; this.id = serial++; this.qi = 0; this.occluders = []; this.occludee = null; this.first = null; this.last = null; this.selected = false; this.chained = 0; this.stamp = 0; }
  get svertices() { return this.fedges.length ? [this.fedges[0].a, ...this.fedges.map((e) => e.b)] : []; }
  get closed() { return this.first === this.last; }
  get length() { let l = 0; for (const e of this.fedges) l += Math.hypot(e.b.p2[0] - e.a.p2[0], e.b.p2[1] - e.a.p2[1]); return l; }
  /** Bordered by a different shape on each side: an outline not over the shape itself. */
  get contour() { return (this.nature & OUTLINE) !== 0 && this.occludee !== this.shape; }
  get externalContour() { return (this.nature & OUTLINE) !== 0 && !this.occludee; }
}

const CURVES = ['K1', 'K2', 'Kr', 'dKr'];
const mixCurv = (a, b, t) => { if (!a || !b) return a ?? b; const out = { ...a }; for (const f of CURVES) out[f] = (a[f] ?? 0) + ((b[f] ?? 0) - (a[f] ?? 0)) * t; return out; };

/**
 * Principal curvatures and their directions at each vertex: how the normals turn over each triangle, averaged over those about the vertex
 * (within a distance of `radius` mean edges). Bulges count as positive.
 */
export function vertexCurvatures(points, tris, normals, radius) {
  const facesAt = points.map(() => []);
  let [total, count] = [0, 0];
  const bend = tris.map((t, f) => {
    const p = t.map((i) => points[i]);
    const c = v3.cross(v3.sub(p[1], p[0]), v3.sub(p[2], p[0]));
    const area = v3.len(c) / 2;
    for (const i of t) facesAt[i].push(f);
    if (area < 1e-14) return null;
    const n = v3.mul(c, 0.5 / area);
    const u = v3.norm(v3.sub(p[1], p[0]));
    const w = v3.cross(n, u);
    // The turning is a symmetric 2×2 table in the triangle's plane: the one that fits its three sides best.
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const r = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const e = v3.sub(p[(k + 1) % 3], p[k]);
      const d = v3.sub(normals[t[(k + 1) % 3]], normals[t[k]]);
      const [x, y, dx, dy] = [v3.dot(e, u), v3.dot(e, w), v3.dot(d, u), v3.dot(d, w)];
      total += v3.len(e);
      count++;
      A[0][0] += x * x; A[0][1] += x * y; A[1][1] += x * x + y * y; A[1][2] += x * y; A[2][2] += y * y;
      r[0] += x * dx; r[1] += y * dx + x * dy; r[2] += y * dy;
    }
    A[1][0] = A[0][1]; A[2][1] = A[1][2];
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) { const m = A[j][i] / (A[i][i] || 1e-20); for (let k = i; k < 3; k++) A[j][k] -= m * A[i][k]; r[j] -= m * r[i]; }
    const g = r[2] / (A[2][2] || 1e-20);
    const h = (r[1] - A[1][2] * g) / (A[1][1] || 1e-20);
    const e = (r[0] - A[0][1] * h - A[0][2] * g) / (A[0][0] || 1e-20);
    const T = [];
    for (const [i, j] of [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]]) T.push(e * u[i] * u[j] + h * (u[i] * w[j] + w[i] * u[j]) + g * w[i] * w[j]);
    return { T, area, at: v3.mul(v3.add(v3.add(p[0], p[1]), p[2]), 1 / 3) };
  });
  const reach = (radius * total) / Math.max(1, count);
  return points.map((p, i) => {
    const T = [0, 0, 0, 0, 0, 0];
    let weight = 0;
    const seen = new Set(facesAt[i]);
    for (const f of seen) {
      const b = bend[f];
      if (!b) continue;
      weight += b.area;
      for (let k = 0; k < 6; k++) T[k] += b.T[k] * b.area;
      if (radius > 1) for (const v of tris[f]) if (v !== i) for (const g of facesAt[v]) if (!seen.has(g) && bend[g] && v3.dist(bend[g].at, p) < reach) seen.add(g);
    }
    for (let k = 0; k < 6; k++) T[k] /= weight || 1;
    const nrm = normals[i];
    const u = v3.norm(v3.cross(Math.abs(nrm[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], nrm));
    const w = v3.cross(nrm, u);
    const q = (a, b) => a[0] * (T[0] * b[0] + T[1] * b[1] + T[2] * b[2]) + a[1] * (T[1] * b[0] + T[3] * b[1] + T[4] * b[2]) + a[2] * (T[2] * b[0] + T[4] * b[1] + T[5] * b[2]);
    const [aa, ab, bb] = [q(u, u), q(u, w), q(w, w)];
    const mid = (aa + bb) / 2;
    const r = Math.hypot((aa - bb) / 2, ab);
    const angle = Math.atan2(2 * ab, aa - bb) / 2;
    const d1 = v3.add(v3.mul(u, Math.cos(angle)), v3.mul(w, Math.sin(angle)));
    return { K1: mid + r, e1: d1, K2: mid - r, e2: v3.cross(nrm, d1) };
  });
}

/** Vertex normals with each face counting by its angle there: a long thin face does not pull the line its way. */
function angleNormals(mesh) {
  const out = mesh.verts.map(() => [0, 0, 0]);
  for (const face of mesh.faces) {
    const n = faceNormal(mesh, face);
    face.forEach((i, k) => {
      const [p, a, b] = [mesh.verts[i], mesh.verts[face[(k + face.length - 1) % face.length]], mesh.verts[face[(k + 1) % face.length]]];
      const w = Math.acos(Math.max(-1, Math.min(1, v3.dot(v3.norm(v3.sub(a, p)), v3.norm(v3.sub(b, p))))));
      for (let c = 0; c < 3; c++) out[i][c] += n[c] * w;
    });
  }
  return out.map(v3.norm);
}

/** The slope of a value over a surface, averaged to its vertices. */
function slopes(points, tris, value) {
  const sum = points.map(() => [0, 0, 0, 0]);
  for (const t of tris) {
    const [p0, p1, p2] = t.map((i) => points[i]);
    const [e1, e2] = [v3.sub(p1, p0), v3.sub(p2, p0)];
    const c = v3.cross(e1, e2);
    const A = v3.len(c);
    if (A < 1e-14) continue;
    const n = v3.mul(c, 1 / A);
    const g = v3.add(v3.mul(v3.cross(e2, n), value[t[1]] - value[t[0]]), v3.mul(v3.cross(n, e1), value[t[2]] - value[t[0]]));
    for (const i of t) { const s = sum[i]; s[0] += g[0]; s[1] += g[1]; s[2] += g[2]; s[3] += A; }
  }
  return sum.map((s) => v3.mul(s, 1 / (s[3] || 1)));
}

/** Where a value over a triangle's corners crosses zero: two points as [corner, corner, t], with the positive side on the left; or null. */
function crossing(v) {
  const s = v.map((x) => x > 0);
  if (s[0] === s[1] && s[1] === s[2]) return null;
  const lone = s[0] !== s[1] && s[0] !== s[2] ? 0 : s[1] !== s[0] && s[1] !== s[2] ? 1 : 2;
  const cut = (b) => [lone, b, v[lone] / (v[lone] - v[b])];
  const [x, y] = [cut((lone + 1) % 3), cut((lone + 2) % 3)];
  // Seen from the front the corners go round anticlockwise.
  return s[lone] ? [x, y] : [y, x];
}

/** The lines that run across the faces of a smooth surface: [{ nature, tri, ends: [SVertex, SVertex] }]. */
function smoothLines({ points, tris, vertN, shape, eyeTo, suggestive, ridges, curvatures, sphereRadius, krEpsilon, flipped }) {
  const faces = tris.map((t) => t.verts);
  const dots = points.map((p, i) => v3.dot(vertN[i], v3.norm(eyeTo(p))) || 1e-9);
  const curv = suggestive || ridges || curvatures ? vertexCurvatures(points, faces, vertN, sphereRadius) : null;
  const fields = [{ nature: NATURE.SILHOUETTE, at: (t) => t.verts.map((i) => dots[i]) }];
  if (curv) {
    const kr = points.map((p, i) => {
      const c = curv[i];
      const e = v3.norm(eyeTo(p));
      const w = v3.sub(e, v3.mul(vertN[i], v3.dot(e, vertN[i])));
      const l = v3.len(w);
      c.er = l > 1e-9 ? v3.mul(w, 1 / l) : c.e1;
      const [x, y] = [v3.dot(c.er, c.e1), v3.dot(c.er, c.e2)];
      c.Kr = c.K1 * x * x + c.K2 * y * y;
      return c.Kr;
    });
    const slope = slopes(points, faces, kr);
    curv.forEach((c, i) => { c.dKr = v3.dot(slope[i], c.er); });
    // Where the surface would turn away if the eye went a little to the side: the radial curvature leaves zero upwards.
    if (suggestive) fields.push({ nature: NATURE.SUGGESTIVE_CONTOUR, at: (t) => t.verts.map((i) => kr[i]), keep: (t, cut) => {
      // Seen from behind, an open surface bends the other way.
      const side = Math.sign(dots[t.verts[0]]);
      return t.verts.every((i) => dots[i] * side > 0) && cut.every(([i, j, x]) => (curv[i].dKr + (curv[j].dKr - curv[i].dKr) * x) * side > krEpsilon);
    } });
    if (ridges) for (const [nature, K, other, dir, sign] of [[NATURE.RIDGE, 'K1', 'K2', 'e1', 1], [NATURE.VALLEY, 'K2', 'K1', 'e2', -1]]) {
      const g = slopes(points, faces, curv.map((c) => c[K]));
      const strong = curv.map((c) => c[K] * sign > 1e-3 && Math.abs(c[K]) > Math.abs(c[other]) * 1.05);
      fields.push({ nature, keep: (t) => t.verts.every((i) => strong[i]), at: (t) => {
        // The direction has no sign of its own: it is made to agree over the triangle.
        const d = t.verts.map((i) => curv[i][dir]);
        for (const k of [1, 2]) if (v3.dot(d[k], d[0]) < 0) d[k] = v3.mul(d[k], -1);
        const s = t.verts.map((i, k) => v3.dot(g[i], d[k]) || 1e-12);
        const far = t.v.map((p) => v3.dot(p, d[0]));
        // A greatest value along the way, not a least one.
        const [lo, hi] = [far.indexOf(Math.min(...far)), far.indexOf(Math.max(...far))];
        // How sharply the curvature falls off to the sides, against its own size: on an even tube it does not.
        const k = Math.max(...t.verts.map((i) => Math.abs(curv[i][K])));
        const h = far[hi] - far[lo] || 1;
        return ((s[lo] - s[hi]) * sign) / h > Math.min(k * k * k, (0.25 * k) / (h * h)) ? s : null;
      } });
    }
  }
  const out = [];
  for (const { nature, at, keep } of fields) {
    const made = new Map();
    tris.forEach((t) => {
      const values = at(t);
      const cut = values && crossing(values)?.map(([a, b, x]) => [t.verts[a], t.verts[b], x]);
      if (!cut || (keep && !keep(t, cut))) return;
      const ends = cut.map(([a, b, x]) => {
        const id = edgeKey(a, b);
        let s = made.get(id);
        if (!s) {
          s = new SVertex(v3.lerp(points[a], points[b], x), null, shape);
          if (curv) s.curv = mixCurv(curv[a], curv[b], x);
          s.normals.push(v3.norm(v3.lerp(vertN[a], vertN[b], x)));
          made.set(id, s);
          shape.vertices.push(s);
        }
        return s;
      });
      if (flipped) ends.reverse();
      if (v3.dist(ends[0].p3, ends[1].p3) > 1e-9) out.push({ nature, tri: t.index, ends });
    });
  }
  return { lines: out, curv };
}

/**
 * Builds the view map. The first argument's scene gives the camera and the size (buildRenderScene makes one). Settings: crease (degrees between
 * face normals past which an edge is a crease), smoothness, suggestive, ridges, curvatures (kept at the vertices of
 * smooth surfaces), materialBoundaries, sphereRadius, krEpsilon, culling.
 */
export function buildViewMap(doc, { camera, width, height }, { frame = doc.frame, crease = 45.57, smoothness = false, suggestive = false, ridges = false, curvatures = false, materialBoundaries = true, sphereRadius = 1, krEpsilon = 0, culling = false, objects = null, instances = true } = {}) {
  serial = 0;
  const view = viewOf(camera, width, height);
  const shapes = [];
  const found = [];
  const tris = []; // { index, v: three points, verts, shape, n, mat, mark }
  const limit = Math.cos((crease * Math.PI) / 180);
  const eyeTo = (p) => (view.ortho ? [0, 0, 1] : v3.mul(p, -1));
  const q = new Vector3();
  const nm = new Matrix3();
  for (const item of objects ?? lineObjects(doc, { frame, instances })) {
    const { mesh, matrix } = item;
    const shape = { index: shapes.length, id: shapes.length + 1, name: item.name, object: item.object, owner: item.owner, materials: item.materials, vertices: [], edges: [], viewEdges: [] };
    shapes.push(shape);
    const points = mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(matrix); return view.toCamera([q.x, q.y, q.z]); });
    nm.getNormalMatrix(matrix);
    const turnN = (n) => { q.set(n[0], n[1], n[2]).applyMatrix3(nm).normalize(); return view.turn([q.x, q.y, q.z]); };
    const flipped = matrix.determinant() < 0;
    const smooth = Boolean(mesh.smooth) && smoothness;
    const own = [];
    const onEdge = new Map(); // edge key → the triangles on it
    mesh.faces.forEach((face, f) => {
      for (const t of triangulateFace(mesh, face)) {
        const verts = t.map((c) => face[c]);
        const v = verts.map((i) => points[i]);
        const n = v3.mul(v3.norm(v3.cross(v3.sub(v[1], v[0]), v3.sub(v[2], v[0]))), flipped ? -1 : 1);
        const tri = { index: tris.length, face: f, v, verts, shape, n: v3.len(n) ? n : turnN(faceNormal(mesh, face)), mat: mesh.faceMat?.[f] ?? 0, mark: Boolean(item.marks?.[f]) };
        tris.push(tri);
        own.push(tri);
        for (let i = 0; i < 3; i++) { const k = edgeKey(verts[i], verts[(i + 1) % 3]); const e = onEdge.get(k); if (e) e.push(tri); else onEdge.set(k, [tri]); }
      }
    });
    const push = (a, b, nature, isSmooth, left, right) => { const e = new FEdge(a, b, nature, isSmooth, shape); e.left = left; e.right = right; found.push(e); shape.edges.push(e); return e; };
    const across = smooth ? smoothLines({ points, tris: own, vertN: angleNormals(mesh).map(turnN), shape, eyeTo, suggestive, ridges, curvatures, sphereRadius, krEpsilon, flipped }) : null;
    const corners = new Map();
    const vertex = (i) => { let s = corners.get(i); if (!s) { s = new SVertex(points[i], null, shape); s.curv = across?.curv?.[i] ?? null; corners.set(i, s); shape.vertices.push(s); } return s; };
    const slotOf = (tri) => item.materials[tri.mat] ?? item.materials[0] ?? null;
    const real = edgeMap(mesh);
    for (const key of [...real.keys(), ...[...onEdge.keys()].filter((k) => !real.has(k))]) {
      const on = onEdge.get(key);
      if (!on) continue; // a wire has no face to see or hide
      const [i, j] = key.split('_').map(Number);
      const eye = eyeTo(v3.lerp(points[i], points[j], 0.5));
      const front = on.map((t) => v3.dot(t.n, eye) > 0);
      let nature = 0;
      if (on.length === 1) nature = NATURE.BORDER;
      else if (on.length === 2) {
        if (front[0] !== front[1] && !smooth) nature |= NATURE.SILHOUETTE;
        if (!smooth && v3.dot(on[0].n, on[1].n) < limit) nature |= NATURE.CREASE;
        if (materialBoundaries && slotOf(on[0]) !== slotOf(on[1])) nature |= NATURE.MATERIAL_BOUNDARY;
      } else nature = NATURE.CREASE;
      if (mesh.marks?.freestyle?.[key]) nature |= NATURE.EDGE_MARK;
      if (!nature) continue;
      // Seen from the front, a face lies on the left of the edges it goes round: the visible one is to be there.
      let [left, right] = [on[0], on[1] ?? null];
      if (right && !front[0] && front[1]) [left, right] = [right, left];
      const at = left.verts.indexOf(i);
      let ends = left.verts[(at + 1) % 3] === j ? [i, j] : [j, i];
      if ((v3.dot(left.n, eye) > 0) === flipped) ends = ends.reverse();
      const e = push(vertex(ends[0]), vertex(ends[1]), nature, false, left.index, right?.index ?? -1);
      e.normalLeft = left.n;
      e.normalRight = right?.n ?? null;
    }
    for (const { nature, tri, ends } of across?.lines ?? []) {
      const e = push(ends[0], ends[1], nature, true, tri, tri);
      e.normalLeft = v3.norm(v3.add(ends[0].normals[0], ends[1].normals[0]));
      e.normalRight = e.normalLeft;
    }
  }

  // Into the picture. What is behind the camera is cut off at a near plane.
  const near = -1e-3;
  const kept = [];
  for (const e of found) {
    if (!view.ortho) {
      const [za, zb] = [e.a.p3[2], e.b.p3[2]];
      if (za > near && zb > near) continue;
      const cut = (s, o) => { const c = new SVertex(v3.lerp(s.p3, o.p3, (near - s.p3[2]) / (o.p3[2] - s.p3[2])), null, s.shape); c.normals = s.normals; c.curv = s.curv; return c; };
      if (za > near) e.a = cut(e.a, e.b); else if (zb > near) e.b = cut(e.b, e.a);
    }
    e.a.p2 ??= view.project(e.a.p3);
    e.b.p2 ??= view.project(e.b.p3);
    const [p, r] = [e.a.p2, e.b.p2];
    if (culling && (Math.max(p[0], r[0]) < 0 || Math.max(p[1], r[1]) < 0 || Math.min(p[0], r[0]) > width || Math.min(p[1], r[1]) > height)) continue;
    kept.push(e);
    e.a.fedges.push(e);
    e.b.fedges.push(e);
    if (!e.smooth) for (const s of [e.a, e.b]) for (const n of [e.normalLeft, e.normalRight]) if (n && !s.normals.some((x) => v3.dist(x, n) < 1e-6)) s.normals.push(n);
  }

  // View edges: a sharp one for each mesh edge, a smooth one as long as the line runs on.
  let viewEdges = [];
  const done = new Set();
  for (const e of kept) {
    if (done.has(e)) continue;
    done.add(e);
    const ve = new ViewEdge(e.nature, e.shape);
    ve.fedges = [e];
    viewEdges.push(ve);
    if (!e.smooth) continue;
    const step = (from, s) => { const on = s.fedges.filter((x) => x.smooth && x.nature === from.nature && x !== from); return on.length === 1 && !done.has(on[0]) ? on[0] : null; };
    // Ridges and valleys have no side of their own: their pieces are turned to point one way.
    for (let x = step(e, e.b); x; x = step(x, ve.fedges.at(-1).b)) { done.add(x); if (x.a !== ve.fedges.at(-1).b) [x.a, x.b] = [x.b, x.a]; ve.fedges.push(x); }
    for (let x = step(e, e.a); x; x = step(x, ve.fedges[0].a)) { done.add(x); if (x.b !== ve.fedges[0].a) [x.a, x.b] = [x.b, x.a]; ve.fedges.unshift(x); }
  }
  // A ridge no longer than a few triangles is noise of the mesh.
  viewEdges = viewEdges.filter((ve) => !(ve.nature & (NATURE.RIDGE | NATURE.VALLEY)) || !ve.fedges[0].smooth || ve.fedges.length > 5);
  const viewVertices = [];
  viewEdges = cutCrossings(viewEdges, viewVertices, view);
  const corner = (s) => { if (!s.viewvertex) { s.viewvertex = new ViewVertex('N', s); viewVertices.push(s.viewvertex); } return s.viewvertex; };
  for (const ve of viewEdges) {
    const list = ve.fedges;
    list.forEach((e, i) => { e.viewedge = ve; e.previous = list[i - 1] ?? null; e.next = list[i + 1] ?? null; });
    ve.first ??= corner(list[0].a);
    ve.last ??= corner(list.at(-1).b);
    ve.first.edges.push({ edge: ve, incoming: false, front: list[0].a === ve.first.svertex });
    if (!ve.closed) ve.last.edges.push({ edge: ve, incoming: true, front: list.at(-1).b === ve.last.svertex });
    ve.shape.viewEdges.push(ve);
  }
  findHidden(viewEdges, tris, view);
  return { shapes, viewEdges, viewVertices, tris, view, width, height, materialOf: (tri) => (tri < 0 ? null : doc.materials?.find((m) => m.id === (tris[tri].shape.materials[tris[tri].mat] ?? tris[tri].shape.materials[0])) ?? null) };
}

/** The depth of a line at a share of its length in the picture, and that place as a share of its length in space. */
export function depthAt(e, u, view) {
  const [a, b] = [e.a.p3[2], e.b.p3[2]];
  const t = view.ortho ? u : (u * a) / (b + u * (a - b));
  return { t, z: a + (b - a) * t };
}

function clipLine(p, q, x0, y0, x1, y1) {
  let [a, b] = [0, 1];
  const d = [q[0] - p[0], q[1] - p[1]];
  for (const [k, lo, hi] of [[0, x0, x1], [1, y0, y1]]) {
    if (Math.abs(d[k]) < 1e-12) { if (p[k] < lo || p[k] > hi) return null; continue; }
    let [s, t] = [(lo - p[k]) / d[k], (hi - p[k]) / d[k]];
    if (s > t) [s, t] = [t, s];
    a = Math.max(a, s);
    b = Math.min(b, t);
    if (a > b) return null;
  }
  return [[p[0] + d[0] * a, p[1] + d[1] * a], [p[0] + d[0] * b, p[1] + d[1] * b]];
}

/** The cells of a grid that a line from p to q goes through. */
function eachCell(p, q, size, visit) {
  let [x, y] = [Math.floor(p[0] / size), Math.floor(p[1] / size)];
  const [ex, ey] = [Math.floor(q[0] / size), Math.floor(q[1] / size)];
  const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
  const [sx, sy] = [Math.sign(dx), Math.sign(dy)];
  let tx = sx ? ((x + (sx > 0 ? 1 : 0)) * size - p[0]) / dx : Infinity;
  let ty = sy ? ((y + (sy > 0 ? 1 : 0)) * size - p[1]) / dy : Infinity;
  for (let left = Math.abs(ex - x) + Math.abs(ey - y); ; left--) {
    visit(x, y);
    if (left <= 0) return;
    if (tx < ty) { tx += (size * sx) / dx; x += sx; } else { ty += (size * sy) / dy; y += sy; }
  }
}

/** Cuts view edges where one passes before another in the picture: both get a vertex there. Returns the pieces. */
function cutCrossings(viewEdges, viewVertices, view) {
  const all = [];
  for (const ve of viewEdges) for (const e of ve.fedges) all.push({ e, cuts: [], i: all.length });
  if (!all.length) return viewEdges;
  const total = all.reduce((s, { e }) => s + Math.hypot(e.b.p2[0] - e.a.p2[0], e.b.p2[1] - e.a.p2[1]), 0);
  // Far outside the picture a crossing matters to no one.
  const pad = Math.max(view.width, view.height);
  const size = Math.max(2, (total / all.length) * 1.5, pad / 512);
  const tested = new Set();
  const pair = (s, o) => {
    if (!((s.e.nature | o.e.nature) & OUTLINE)) return;
    if (s.e.a === o.e.a || s.e.a === o.e.b || s.e.b === o.e.a || s.e.b === o.e.b) return;
    const [p, q, r, t] = [s.e.a.p2, s.e.b.p2, o.e.a.p2, o.e.b.p2];
    if (Math.max(p[0], q[0]) < Math.min(r[0], t[0]) || Math.max(r[0], t[0]) < Math.min(p[0], q[0]) || Math.max(p[1], q[1]) < Math.min(r[1], t[1]) || Math.max(r[1], t[1]) < Math.min(p[1], q[1])) return;
    const key = Math.min(s.i, o.i) * all.length + Math.max(s.i, o.i);
    if (tested.has(key)) return;
    tested.add(key);
    const [dx, dy, ex, ey] = [q[0] - p[0], q[1] - p[1], t[0] - r[0], t[1] - r[1]];
    const det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-9) return;
    const u = ((r[0] - p[0]) * ey - (r[1] - p[1]) * ex) / det;
    const w = ((r[0] - p[0]) * dy - (r[1] - p[1]) * dx) / det;
    if (u <= 1e-6 || u >= 1 - 1e-6 || w <= 1e-6 || w >= 1 - 1e-6) return;
    const [A, B] = [depthAt(s.e, u, view), depthAt(o.e, w, view)];
    const at = [p[0] + dx * u, p[1] + dy * u];
    const point = (e, k) => { const v = new SVertex(v3.lerp(e.a.p3, e.b.p3, k), at, e.shape); v.normals = [...new Set([...e.a.normals, ...e.b.normals])]; v.curv = mixCurv(e.a.curv, e.b.curv, k); e.shape.vertices.push(v); return v; };
    const [sa, sb] = [point(s.e, A.t), point(o.e, B.t)];
    const vv = new ViewVertex('T', A.z > B.z ? sa : sb, A.z > B.z ? sb : sa);
    sa.viewvertex = vv;
    sb.viewvertex = vv;
    viewVertices.push(vv);
    s.cuts.push({ t: u, sv: sa, vv });
    o.cuts.push({ t: w, sv: sb, vv });
  };
  const cells = new Map();
  for (const seg of all) {
    const line = clipLine(seg.e.a.p2, seg.e.b.p2, -pad, -pad, view.width + pad, view.height + pad);
    if (!line) continue;
    eachCell(line[0], line[1], size, (x, y) => {
      const key = x * 1048576 + y;
      const list = cells.get(key);
      if (!list) { cells.set(key, [seg]); return; }
      for (const o of list) pair(seg, o);
      list.push(seg);
    });
  }
  const out = [];
  let index = 0;
  for (const ve of viewEdges) {
    const parts = [[]];
    const joints = [];
    for (const e of ve.fedges) {
      let rest = e;
      for (const c of all[index++].cuts.sort((a, b) => a.t - b.t)) {
        const [head, tail] = rest.split(c.sv);
        parts.at(-1).push(head);
        parts.push([]);
        joints.push(c.vv);
        rest = tail;
      }
      parts.at(-1).push(rest);
    }
    if (!joints.length) { out.push(ve); continue; }
    // A ring starts at its first crossing, not where it happened to be found.
    const ring = ve.fedges.length > 2 && ve.fedges[0].a === ve.fedges.at(-1).b;
    const list = ring ? [...parts.slice(1, -1), [...parts.at(-1), ...parts[0]]] : parts;
    const ends = ring ? [...joints, joints[0]] : [null, ...joints, null];
    list.forEach((fedges, i) => out.push(Object.assign(new ViewEdge(ve.nature, ve.shape), { fedges, first: ends[i], last: ends[i + 1] })));
  }
  return out;
}

/** Every triangle a ray meets between two distances: visit(triangle, distance). */
export function rayHits(positions, bvh, o, d, tMin, tMax, visit) {
  const { nodes, order } = bvh;
  if (!nodes.length) return;
  const inv = [1 / d[0], 1 / d[1], 1 / d[2]];
  const stack = [0];
  while (stack.length) {
    const node = nodes[stack.pop()];
    const b = node.box;
    let [tn, tf] = [tMin, tMax];
    for (let k = 0; k < 3; k++) {
      const t0 = (b[k] - o[k]) * inv[k];
      const t1 = (b[k + 3] - o[k]) * inv[k];
      tn = Math.max(tn, Math.min(t0, t1));
      tf = Math.min(tf, Math.max(t0, t1));
    }
    // A flat box is as thin as its numbers allow: a little more room.
    if (tn > tf + 1e-6 * Math.abs(tn)) continue;
    if (node.left >= 0) { stack.push(node.left, node.right); continue; }
    for (let i = node.start; i < node.end; i++) {
      const tri = order[i];
      const k = tri * 9;
      const [ax, ay, az] = [positions[k], positions[k + 1], positions[k + 2]];
      const [e1x, e1y, e1z] = [positions[k + 3] - ax, positions[k + 4] - ay, positions[k + 5] - az];
      const [e2x, e2y, e2z] = [positions[k + 6] - ax, positions[k + 7] - ay, positions[k + 8] - az];
      const [px, py, pz] = [d[1] * e2z - d[2] * e2y, d[2] * e2x - d[0] * e2z, d[0] * e2y - d[1] * e2x];
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-14) continue;
      const iv = 1 / det;
      const [sx, sy, sz] = [o[0] - ax, o[1] - ay, o[2] - az];
      const u = (sx * px + sy * py + sz * pz) * iv;
      if (u < 0 || u > 1) continue;
      const [qx, qy, qz] = [sy * e1z - sz * e1y, sz * e1x - sx * e1z, sx * e1y - sy * e1x];
      const v = (d[0] * qx + d[1] * qy + d[2] * qz) * iv;
      if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * iv;
      if (t > tMin && t < tMax) visit(tri, t);
    }
  }
}

/** A structure to ask what lies along a line of sight: the triangles' corners and the tree over them. */
export function sightOf(tris) {
  const positions = new Float64Array(tris.length * 9);
  tris.forEach((t, i) => t.v.forEach((p, c) => { for (let k = 0; k < 3; k++) positions[i * 9 + c * 3 + k] = p[k]; }));
  return { positions, bvh: buildBVH(positions) };
}

/** How many surfaces lie before each view edge, whose they are, and the first shape behind it. */
function findHidden(viewEdges, tris, view) {
  const { positions, bvh } = sightOf(tris);
  const touches = (a, b) => a.shape === b.shape && a.verts.some((v) => b.verts.includes(v));
  const most = (map) => [...map.entries()].sort((a, b) => b[1].n - a[1].n)[0]?.[1];
  for (const ve of viewEdges) {
    const n = ve.fedges.length;
    const picks = n <= 9 ? ve.fedges : Array.from({ length: 9 }, (_, i) => ve.fedges[Math.floor(((i + 0.5) * n) / 9)]);
    const votes = new Map();
    const beyond = new Map();
    const outline = (ve.nature & OUTLINE) !== 0;
    for (const e of picks) {
      const p = v3.lerp(e.a.p3, e.b.p3, 0.5);
      const far = view.ortho ? -p[2] : v3.len(p);
      const [from, dir] = view.ortho ? [[p[0], p[1], 0], [0, 0, -1]] : [[0, 0, 0], v3.mul(p, 1 / far)];
      const own = [tris[e.left], tris[e.right]].filter(Boolean);
      const eps = 1e-5 * Math.max(1, Math.abs(far));
      // A line across a round surface lies a little off its flat faces: those about it neither hide it nor lie behind.
      const about = e.smooth ? Math.max(...own.flatMap((t) => [v3.dist(t.v[0], t.v[1]), v3.dist(t.v[1], t.v[2])])) * 2 : 0;
      const hits = [];
      rayHits(positions, bvh, from, dir, view.ortho ? -1e6 : 1e-3, outline ? Infinity : far + eps, (k, t) => {
        if (k === e.left || k === e.right || Math.abs(t - far) < eps) return;
        if (about && Math.abs(t - far) < about && own.some((o) => touches(o, tris[k]))) return;
        hits.push({ t, k, shape: tris[k].shape });
      });
      hits.sort((a, b) => a.t - b.t);
      // On the edge between two triangles of one surface both are hit: that counts once.
      const clear = hits.filter((h, i) => !hits.slice(Math.max(0, i - 3), i).some((o) => o.shape === h.shape && h.t - o.t < eps));
      const before = clear.filter((h) => h.t < far);
      const next = clear.find((h) => h.t > far) ?? null;
      e.behind = next && { shape: next.shape, tri: next.k, gap: next.t - far };
      const vote = votes.get(before.length) ?? { n: 0, qi: before.length, who: new Set() };
      vote.n++;
      before.forEach((h) => vote.who.add(h.shape));
      votes.set(before.length, vote);
      const b = beyond.get(next?.shape) ?? { n: 0, shape: next?.shape ?? null };
      b.n++;
      beyond.set(next?.shape, b);
    }
    const best = most(votes);
    ve.qi = best?.qi ?? 0;
    ve.occluders = [...(best?.who ?? [])];
    if (outline) ve.occludee = most(beyond)?.shape ?? null;
  }
}
