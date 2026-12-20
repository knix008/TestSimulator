// The transform engine: what is selected, where it turns about, along which axes, and what follows by proportional editing. The
// tools under the pointer (ui/viewtransform.js) and the operators of menus and scripts (transformops.js) both move things with it,
// so that a drag and the same numbers given later end in the same place.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { activeObject, evaluatedArmature, getObject, isVisible, localMatrix, parentMatrix, rotationFromQuat, rotationQuat, selectedObjects, worldMatrix } from './doc.js';
import { edgeKey, edgeMap, faceCenter, faceNormal, selectedEdges, selectedFaces } from './mesh.js';
import { hiddenVerts } from './meshhide.js';
import { placeStrokes } from './gpenciledit.js';
import { editPoints, hasPoints, patchList, pointMover } from './pointedit.js';
import { readPoints, writePoints } from './curveedit.js';
import { hasBezier, partOf, storePart } from './haircurves.js';
import { withAttrs } from './gn/geometry.js';
import { autoChains, pullChains, standing } from './autoik.js';
import { editJoints, moveJoints, poseTargets, setPoseMatrix } from './bonekit.js';

const DEG = Math.PI / 180;
const unit = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
export const ORIENTATIONS = ['GLOBAL', 'LOCAL', 'NORMAL', 'GIMBAL', 'VIEW', 'CURSOR', 'PARENT'];
export const PIVOTS = ['BOUNDING_BOX_CENTER', 'CURSOR', 'INDIVIDUAL_ORIGINS', 'MEDIAN_POINT', 'ACTIVE_ELEMENT'];
export const FALLOFFS = ['SMOOTH', 'SPHERE', 'ROOT', 'INVERSE_SQUARE', 'SHARP', 'LINEAR', 'CONSTANT', 'RANDOM'];

const len = (a) => Math.hypot(a[0], a[1], a[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const mean = (list) => { const s = [0, 0, 0]; for (const p of list) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; } return s.map((x) => x / Math.max(1, list.length)); };
const mid = (list) => [0, 1, 2].map((k) => { let [lo, hi] = [Infinity, -Infinity]; for (const p of list) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); } return (lo + hi) / 2; });
/** The axes of a matrix: unit length, whatever its scale. */
export const axesOf = (m) => { const e = m.elements; return [norm([e[0], e[1], e[2]]), norm([e[4], e[5], e[6]]), norm([e[8], e[9], e[10]])]; };
/** Three axes as a rotation matrix. */
export const basis = (axes) => new Matrix4().makeBasis(...axes.map((a) => new Vector3(a[0], a[1], a[2])));
export const quatOf = (axes) => new Quaternion().setFromRotationMatrix(basis(axes));
const pointMatrix = (m, p) => { const e = m.elements; return [e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12], e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13], e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]]; };
const wayMatrix = (m, p) => { const e = m.elements; return [e[0] * p[0] + e[4] * p[1] + e[8] * p[2], e[1] * p[0] + e[5] * p[1] + e[9] * p[2], e[2] * p[0] + e[6] * p[1] + e[10] * p[2]]; };

// ─────────────── normals, weighted by the angle each face has at the vertex

/** Object-space vertex normals. `only`: the faces that count (their numbers), or null for all. */
export function cornerNormals(mesh, only = null) {
  const out = mesh.verts.map(() => [0, 0, 0]);
  mesh.faces.forEach((face, f) => {
    if (only && !only.has(f)) return;
    const n = faceNormal(mesh, face);
    for (let i = 0; i < face.length; i++) {
      const v = mesh.verts[face[i]];
      const a = norm(sub(mesh.verts[face[(i + face.length - 1) % face.length]], v));
      const b = norm(sub(mesh.verts[face[(i + 1) % face.length]], v));
      const w = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
      const o = out[face[i]];
      o[0] += n[0] * w; o[1] += n[1] * w; o[2] += n[2] * w;
    }
  });
  return out.map(norm);
}
/** How much further a vertex has to go along its normal for its faces to move by one: 1 on a flat place. */
function shellFactors(mesh, normals, faces) {
  const [sum, weight] = [new Float64Array(mesh.verts.length), new Float64Array(mesh.verts.length)];
  mesh.faces.forEach((face, f) => {
    if (!faces.has(f)) return;
    const n = faceNormal(mesh, face);
    face.forEach((v, i) => {
      const a = norm(sub(mesh.verts[face[(i + face.length - 1) % face.length]], mesh.verts[v]));
      const b = norm(sub(mesh.verts[face[(i + 1) % face.length]], mesh.verts[v]));
      const w = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
      const c = Math.abs(dot(n, normals[v]));
      sum[v] += w * (c < 1e-8 ? 1 : 1 / c);
      weight[v] += w;
    });
  });
  return sum.map((s, i) => (weight[i] ? s / weight[i] : 1));
}

// ─────────────── orientations

/** A frame from a normal and a way along the surface: Z is the normal, Y the way. */
function fromNormal(normal, way) {
  const z = norm(normal);
  if (!len(z)) return null;
  let x = way && len(way) > 1e-9 ? norm(cross(way, z)) : [0, 0, 0];
  if (!len(x)) x = Math.hypot(z[0], z[1]) > 1e-6 ? norm(cross(z, [0, 0, 1])) : [1, 0, 0];
  return [x, norm(cross(z, x)), z];
}
/** Y along an edge, Z as near the normal as that allows. */
const edgeFrame = (normal, way) => { const y = norm(way); const z = norm(add(normal, y, -dot(normal, y))); return len(z) ? [norm(cross(y, z)), y, z] : fromNormal(y, null); };
const fromSide = (normal, side) => { const z = norm(normal); const x = norm(side); return [x, norm(cross(z, x)), z]; };
/** Of three vertices: along the edge that joins two of them, or else the longest side. */
function edges3(mesh, [a, b, c]) {
  const edges = edgeMap(mesh);
  const pairs = [[a, b], [b, c], [c, a]].map(([p, q]) => ({ way: sub(mesh.verts[q], mesh.verts[p]), joined: edges.has(edgeKey(p, q)) }));
  return pairs.sort((p, q) => q.joined - p.joined || len(q.way) - len(p.way))[0].way;
}
/** The way that stands for a face: along its longest edge, where two opposite sides of a quad point together, the odd side of a triangle. */
function faceWay(mesh, face, many) {
  if (face.length === 4) {
    const [a, b, c, d] = face.map((i) => mesh.verts[i]);
    const sides = [add(sub(b, a), sub(c, d)), add(sub(c, b), sub(d, a))];
    return (len(sides[0]) >= len(sides[1])) !== many ? sides[0] : sides[1];
  }
  if (face.length === 3) {
    const edge = face.map((v, i) => sub(mesh.verts[face[(i + 1) % 3]], mesh.verts[v]));
    const l = edge.map(len);
    const odd = [0, 1, 2].sort((a, b) => Math.abs(l[(a + 1) % 3] - l[(a + 2) % 3]) - Math.abs(l[(b + 1) % 3] - l[(b + 2) % 3]))[0];
    return edge[odd];
  }
  let best = null;
  face.forEach((v, i) => { const e = sub(mesh.verts[face[(i + 1) % face.length]], mesh.verts[v]); if (!best || len(e) > len(best)) best = e; });
  return best;
}
/** The frame of what is selected on a mesh, in the world, or null. */
export function meshNormalAxes(mesh, world, part = null) {
  const back = new Matrix4().copy(world).invert().transpose();
  const turn = (n) => wayMatrix(back, n);
  const chosen = part?.faces ?? selectedFaces(mesh);
  const normals = cornerNormals(mesh);
  if (chosen.length) {
    let [n, way] = [[0, 0, 0], [0, 0, 0]];
    for (const f of chosen) { n = add(n, faceNormal(mesh, mesh.faces[f])); way = add(way, faceWay(mesh, mesh.faces[f], chosen.length > 1)); }
    return fromSide(turn(n), wayMatrix(world, cross(way, norm(n))));
  }
  const verts = part?.verts ?? mesh.selV ?? [];
  const edges = part ? part.edges ?? [] : selectedEdges(mesh);
  if (verts.length === 3 && (part || mesh.selMode !== 'edge')) {
    const [a, b, c] = verts.map((i) => mesh.verts[i]);
    let n = cross(sub(b, a), sub(c, b));
    if (dot(n, add(add(normals[verts[0]], normals[verts[1]]), normals[verts[2]])) < 0) n = n.map((x) => -x);
    const hit = edges3(mesh, verts);
    return fromSide(turn(n), wayMatrix(world, cross(hit, norm(n))));
  }
  if (edges.length) {
    let [n, way] = [[0, 0, 0], [0, 0, 0]];
    for (const e of edges) { const w = norm(sub(mesh.verts[e.a], mesh.verts[e.b])); n = add(n, add(normals[e.a], normals[e.b])); way = add(way, w, dot(w, way) < 0 ? -1 : 1); }
    return edgeFrame(wayMatrix(world, n), wayMatrix(world, way));
  }
  if (!verts.length) return null;
  if (verts.length === 2) { const way = sub(mesh.verts[verts[0]], mesh.verts[verts[1]]); const n = add(normals[verts[0]], normals[verts[1]]); return edgeFrame(wayMatrix(world, n), wayMatrix(world, way)); }
  return fromNormal(turn(verts.reduce((n, i) => add(n, normals[i]), [0, 0, 0])), null);
}

/** Where each turn of an object's Euler angles is made about, in the world. */
function gimbalAxes(doc, obj) {
  const mode = obj.rotationMode;
  const parent = obj.parent && getObject(doc, obj.parent);
  const under = parent ? quatOf(axesOf(parentMatrix(doc, obj, parent))) : new Quaternion();
  if (!mode || mode.length !== 3) return axesOf(worldMatrix(doc, obj));
  const out = [];
  for (const [k, axis] of ['X', 'Y', 'Z'].entries()) {
    const q = new Quaternion();
    for (const later of mode.slice(mode.indexOf(axis) + 1)) { const j = 'XYZ'.indexOf(later); q.premultiply(new Quaternion().setFromAxisAngle(new Vector3(+(j === 0), +(j === 1), +(j === 2)), obj.rotation[j] * DEG)); }
    out[k] = new Vector3(+(k === 0), +(k === 1), +(k === 2)).applyQuaternion(q).applyQuaternion(under).toArray();
  }
  return out;
}

export const viewAxes = (view) => (view ? (view.length === 9 ? [view.slice(0, 3), view.slice(3, 6), view.slice(6, 9)] : view) : unit());
export const cursorAxes = (doc) => axesOf(new Matrix4().makeRotationFromQuaternion(rotationQuat(doc.cursorRotation ?? [0, 0, 0])));
/** The active bone's frame in the world, in Pose and armature Edit Mode. */
function boneAxes(doc, obj) {
  const arm = doc.mode === 'POSE' ? evaluatedArmature(doc, obj) : obj.data;
  const list = doc.mode === 'POSE' ? poseTargets(obj.data) : [];
  const world = worldMatrix(doc, obj);
  const index = obj.data.active ?? list[0]?.index;
  const held = list.find((t) => t.index === index) ?? list[0];
  if (held) return axesOf(world.clone().multiply(held.matrix));
  const bone = arm.bones?.[index];
  if (!bone) return axesOf(world);
  return fromNormal(wayMatrix(world, [0, 0, 1]), wayMatrix(world, sub(bone.tail, bone.head))) ?? axesOf(world);
}
/** The three axes of an orientation, by its name or one of the user's own. `view`: the turned view's axes. */
export function orientationAxes(doc, name, { view = null } = {}) {
  const obj = activeObject(doc);
  const own = (doc.orientations ?? []).find((o) => o.name === name || o.id === name);
  if (own) return own.axes.map((a) => [...a]);
  if (name === 'VIEW') return viewAxes(view);
  if (name === 'CURSOR') return cursorAxes(doc);
  if (!obj || name === 'GLOBAL') return unit();
  const bones = obj.type === 'ARMATURE' && (doc.mode === 'POSE' || doc.mode === 'EDIT');
  if (name === 'PARENT') { const parent = obj.parent && getObject(doc, obj.parent); return parent ? axesOf(parentMatrix(doc, obj, parent)) : unit(); }
  if (name === 'GIMBAL' && doc.mode === 'OBJECT') return gimbalAxes(doc, obj);
  if (name === 'NORMAL' || name === 'GIMBAL') {
    if (bones) return boneAxes(doc, obj);
    if (doc.mode === 'EDIT' && obj.type === 'MESH' && name === 'NORMAL') return meshNormalAxes(obj.data, worldMatrix(doc, obj)) ?? axesOf(worldMatrix(doc, obj));
    if (doc.mode === 'EDIT' && hasPoints(obj) && name === 'NORMAL') return pointNormalAxes(obj, worldMatrix(doc, obj)) ?? axesOf(worldMatrix(doc, obj));
  }
  if (name === 'LOCAL' && doc.mode === 'POSE' && bones) return boneAxes(doc, obj);
  return axesOf(worldMatrix(doc, obj));
}
/** Along a curve at the selected points: Z runs on with it. */
function pointNormalAxes(obj, world) {
  if (obj.type !== 'CURVE') return null;
  let way = [0, 0, 0];
  for (const s of obj.data.splines) { const pts = readPoints(s); pts.forEach((p, i) => { if (!p.sel) return; const [a, b] = p.h ? p.h : [(pts[i - 1] ?? p).co, (pts[i + 1] ?? p).co]; way = add(way, norm(sub(b, a))); }); }
  return len(way) > 1e-9 ? fromNormal(wayMatrix(world, way), null) : null;
}

// ─────────────── proportional editing

let seeded = 0;
const chance = () => { seeded = (seeded * 1103515245 + 12345) & 0x7fffffff; return seeded / 0x7fffffff; };
/** The share of something `d` away, when the reach is `size`. */
export function falloffAt(kind, d, size) {
  if (d > size) return 0;
  if (d <= 0 && kind !== 'RANDOM') return 1;
  const t = Math.max(0, (size - d) / size);
  switch (kind) {
    case 'SHARP': return t * t;
    case 'ROOT': return Math.sqrt(t);
    case 'LINEAR': return t;
    case 'CONSTANT': return 1;
    case 'SPHERE': return Math.sqrt(2 * t - t * t);
    case 'INVERSE_SQUARE': return t * (2 - t);
    case 'RANDOM': return chance() * t;
    default: return 3 * t * t - 2 * t * t * t;
  }
}
/** How far it is to a triangle's corner over the triangle, when the two other corners are `d1` and `d2` from where the way began. */
function acrossTriangle(p0, p1, p2, d1, d2) {
  const [v10, v12] = [sub(p0, p1), sub(p2, p1)];
  const side = len(v12);
  const round = Math.min(d1 + len(v10), d2 + len(sub(p0, p2)));
  if (!(side > 1e-12) || !d1 || !d2) return round;
  const x = dot(v10, v12) / side;
  const y = Math.sqrt(Math.max(0, dot(v10, v10) - x * x));
  const a = 0.5 * side * (1 + (d1 * d1 - d2 * d2) / (side * side));
  const hh = d1 * d1 - a * a;
  if (!(hh > 0)) return round;
  const h = Math.sqrt(hh);
  const cut = a + (h * (x - a)) / (y + h);
  return cut >= -0.1 * side && cut <= side * 1.1 ? Math.hypot(x - a, y + h) : round;
}
/** Distances over the surface from the selected vertices. */
function surfaceDistances(mesh, world, sel, hidden) {
  const dist = new Float64Array(mesh.verts.length).fill(Infinity);
  const tris = mesh.verts.map(() => []);
  const edges = mesh.verts.map(() => []);
  for (const face of mesh.faces) {
    if (face.some((i) => hidden.has(i))) continue;
    for (let i = 1; i < face.length - 1; i++) { const t = [face[0], face[i], face[i + 1]]; for (const v of t) tris[v].push(t); }
    if (face.length === 4) { const t = [[face[1], face[2], face[3]], [face[1], face[3], face[0]]]; for (const x of t) for (const v of x) tris[v].push(x); }
  }
  for (const e of edgeMap(mesh).values()) if (!hidden.has(e.a) && !hidden.has(e.b)) { edges[e.a].push(e.b); edges[e.b].push(e.a); }
  let front = new Set(sel);
  for (const i of sel) dist[i] = 0;
  while (front.size) {
    const next = new Set();
    for (const i of front) {
      for (const j of edges[i]) { const d = dist[i] + len(sub(world[i], world[j])); if (d < dist[j] - 1e-9) { dist[j] = d; next.add(j); } }
    }
    for (const i of [...front, ...next]) for (const t of tris[i]) for (let k = 0; k < 3; k++) {
      const [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]];
      if (dist[b] === Infinity || dist[c] === Infinity) continue;
      const d = acrossTriangle(world[a], world[b], world[c], dist[b], dist[c]);
      if (d < dist[a] - 1e-9) { dist[a] = d; next.add(a); }
    }
    front = next;
  }
  return dist;
}

// ─────────────── what is transformed

/**
 * Everything a transform takes hold of, with world places: { kind, obj, count, from: [[x, y, z]...], dist, weight, group, axes, put(i → place), cancel() }.
 * Things with a size and a turn of their own (objects, bones) have `turn` and `size` too. Only `count` of them are selected; the rest follow.
 */
export function gather(doc, settings = {}) {
  const obj = activeObject(doc);
  const prop = settings.proportional ?? null;
  if (doc.mode === 'POSE') return obj?.type === 'ARMATURE' ? gatherPose(doc, obj) : null;
  if (doc.mode === 'EDIT' && obj) {
    if (obj.type === 'MESH') return gatherVerts(doc, obj, prop);
    if (obj.type === 'ARMATURE') return gatherJoints(doc, obj);
    return hasPoints(obj) ? gatherPoints(doc, obj, prop) : null;
  }
  return doc.mode === 'OBJECT' ? gatherObjects(doc, prop, settings) : null;
}

/** Orders what follows by distance to the nearest selected one, flat on the screen when asked. */
function nearestTo(chosen, others, flat) {
  if (!flat) return others.map((p) => { let d = Infinity; for (const c of chosen) d = Math.min(d, (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2); return Math.sqrt(d); });
  const on = (p) => [dot(p, flat[0]), dot(p, flat[1]), 0];
  return nearestTo(chosen.map(on), others.map(on), null);
}

function gatherVerts(doc, obj, prop) {
  const mesh = obj.data;
  const world = worldMatrix(doc, obj);
  const inv = world.clone().invert();
  const hidden = new Set(hiddenVerts(mesh));
  const sel = (mesh.selV ?? []).filter((i) => mesh.verts[i]);
  if (!sel.length) return null;
  const x = { kind: 'verts', obj, world, inv, ids: [...sel], count: sel.length };
  const at = (i) => pointMatrix(world, mesh.verts[i]);
  x.from = sel.map(at);
  x.start = mesh.verts.map((v) => v);
  x.dist = sel.map(() => 0);
  if (prop?.enabled) {
    const set = new Set(sel);
    const rest = mesh.verts.map((_, i) => i).filter((i) => !set.has(i) && !hidden.has(i));
    const places = rest.map(at);
    const far = prop.connected ? ((all) => rest.map((i) => all[i]))(surfaceDistances(mesh, mesh.verts.map((_, i) => at(i)), sel, hidden)) : nearestTo(x.from, places, prop.projected ? prop.view : null);
    x.ids.push(...rest); x.from.push(...places); x.dist.push(...far);
  }
  x.active = activeVertPlace(mesh, world);
  x.islands = () => meshIslands(mesh, world, x.ids, x.count);
  x.put = (place) => { for (let n = 0; n < x.ids.length; n++) { const p = place(n); mesh.verts[x.ids[n]] = p ? pointMatrix(inv, p) : x.start[x.ids[n]]; } };
  x.cancel = () => { for (const i of x.ids) mesh.verts[i] = x.start[i]; };
  return x;
}
function activeVertPlace(mesh, world) {
  const p = mesh.selMode === 'face' && mesh.selF?.length ? faceCenter(mesh, mesh.faces[mesh.selF.at(-1)]) : mesh.selMode === 'edge' && mesh.selE?.length ? mean(mesh.selE.at(-1).split('_').map((i) => mesh.verts[i])) : mesh.selV?.length ? mesh.verts[mesh.selV.at(-1)] : null;
  return p && pointMatrix(world, p);
}
/** The separate pieces of the selection: { of: [piece of each], middle, axes }. */
function meshIslands(mesh, world, ids, count) {
  const root = new Map(ids.slice(0, count).map((i) => [i, i]));
  const find = (i) => { while (root.get(i) !== i) i = root.get(i); return i; };
  const join = (a, b) => { const [p, q] = [find(a), find(b)]; if (p !== q) root.set(q, p); };
  const edges = selectedEdges(mesh);
  const faces = selectedFaces(mesh);
  for (const e of edges) if (root.has(e.a) && root.has(e.b)) join(e.a, e.b);
  for (const f of faces) for (const i of mesh.faces[f]) if (root.has(i)) join(mesh.faces[f][0], i);
  const list = new Map();
  for (const i of root.keys()) { const r = find(i); if (!list.has(r)) list.set(r, { verts: [], edges: [], faces: [] }); list.get(r).verts.push(i); }
  for (const e of edges) list.get(find(e.a))?.edges.push(e);
  for (const f of faces) list.get(find(mesh.faces[f][0]))?.faces.push(f);
  const pieces = [...list.values()];
  const number = new Map(pieces.flatMap((p, n) => p.verts.map((i) => [i, n])));
  for (const p of pieces) {
    p.middle = pointMatrix(world, mean(p.faces.length ? p.faces.map((f) => faceCenter(mesh, mesh.faces[f])) : p.edges.length ? p.edges.map((e) => mean([mesh.verts[e.a], mesh.verts[e.b]])) : p.verts.map((i) => mesh.verts[i])));
    p.axes = p.faces.length || p.edges.length ? meshNormalAxes(mesh, world, p.faces.length ? p : { edges: p.edges, faces: [], verts: p.verts }) : null;
  }
  return { of: ids.map((i) => number.get(i) ?? 0), list: pieces };
}

function gatherPoints(doc, obj, prop) {
  const world = worldMatrix(doc, obj);
  const inv = world.clone().invert();
  const all = editPoints(obj);
  const sel = all.filter((p) => p.sel);
  if (!sel.length) return null;
  const places = sel.map((p) => pointMatrix(world, p.at));
  const knots = sel.filter((p) => p.kind === 'knot');
  // The core mover takes the handles and the neighbours along for every change that a matrix can say.
  const mover = pointMover(obj, prop);
  const x = { kind: 'points', obj, world, inv, count: sel.length, from: places, dist: places.map(() => 0), mover };
  x.middles = (knots.length ? knots : sel).map((p) => pointMatrix(world, p.at));
  x.active = x.middles.at(-1);
  if (prop?.enabled) { const rest = all.filter((p) => !p.sel && p.kind === 'knot'); const out = rest.map((p) => pointMatrix(world, p.at)); x.from = [...places, ...out]; x.dist = [...x.dist, ...nearestTo(places, out, prop.projected ? prop.view : null)]; x.keys = [...sel, ...rest].map((p) => p.key); } else x.keys = sel.map((p) => p.key);
  x.island = [...sel, ...(prop?.enabled ? all.filter((p) => !p.sel && p.kind === 'knot') : [])].map((p) => p.curve);
  x.islands = () => { const ids = [...new Set(x.island.slice(0, x.count))]; return { of: x.island.map((c) => Math.max(0, ids.indexOf(c))), list: ids.map((c) => ({ middle: mean(x.from.filter((_, i) => i < x.count && x.island[i] === c)), axes: null })) }; };
  x.put = (place) => { mover.cancel(); setPlaces(obj, new Map(x.keys.map((k, n) => [k, place(n)]).filter(([, p]) => p).map(([k, p]) => [k, pointMatrix(inv, p)]))); };
  x.cancel = () => mover.cancel();
  return x;
}
/** Writes single points of anything made of points: Map of key → place in the object's space. */
export function setPlaces(obj, places) {
  const d = obj.data;
  const at = (c, p, side = 0) => places.get(`${c}:${p}:${side}`);
  const keep = (to, from) => { to[0] = from[0]; to[1] = from[1]; to[2] = from[2]; return to; };
  const handles = all(obj);
  if (obj.type === 'CURVE') d.splines.forEach((s, c) => { const pts = readPoints(s); pts.forEach((p, i) => { const q = at(c, i); if (p.h) for (const k of [0, 1]) { const own = places.get(handles.get(`${c}:${i}:${k ? 'right' : 'left'}`)); if (own) p.h[k] = [...own]; else if (q) p.h[k] = add(p.h[k], sub(q, p.co)); } if (q) keep(p.co, q); }); writePoints(s, pts); });
  else if (obj.type === 'SURFACE') patchList(d).forEach((g, c) => g.points.forEach((p, i) => { const q = at(c, i); if (q) keep(p, q); }));
  else if (obj.type === 'LATTICE') d.points.forEach((p, i) => { const q = at(0, i); if (q) d.points[i] = keep([...p], q); });
  else if (obj.type === 'META') d.elements.forEach((e, i) => { const q = at(0, i); if (q) e.co = [...q]; });
  else if (obj.type === 'GPENCIL') placeStrokes(obj, places);
  else {
    let part = partOf(obj);
    const names = ['position', ...(hasBezier(part) ? ['handle_left', 'handle_right'].filter((k) => part.attrs.has(k)) : [])];
    const cols = names.map((k) => [k, { ...part.attrs.get(k), data: Float32Array.from(part.attrs.get(k).data) }]);
    for (const e of editPoints(obj)) { if (e.kind !== 'knot') continue; const q = places.get(e.key); if (!q) continue; const by = sub(q, e.at); for (const [, a] of cols) for (let k = 0; k < 3; k++) a.data[e.point * 3 + k] += by[k]; }
    part = withAttrs(part, cols);
    storePart(obj, part);
  }
}
const all = (obj) => new Map(editPoints(obj).map((p) => [`${p.curve}:${p.point}:${p.kind}`, p.key]));

function gatherObjects(doc, prop, { pivot = 'MEDIAN_POINT', alignOnly = false } = {}) {
  const chosen = new Set(doc.selected);
  const under = (o) => { for (let p = o.parent && getObject(doc, o.parent), n = 0; p && n < 100; p = p.parent && getObject(doc, p.parent), n++) if (chosen.has(p.id)) return true; return false; };
  const top = selectedObjects(doc).filter((o) => !under(o));
  if (!top.length) return null;
  const entry = (o) => {
    const parent = o.parent && getObject(doc, o.parent);
    const up = parent ? parentMatrix(doc, o, parent).multiply(o.parentInverse ? new Matrix4().fromArray(o.parentInverse) : new Matrix4()) : null;
    const world = up ? up.clone().multiply(localMatrix(o)) : localMatrix(o);
    return { o, up, back: up?.clone().invert() ?? null, world, loc: [...o.location], rot: [...o.rotation], scale: [...o.scale], quat: o.quaternion ? [...o.quaternion] : null };
  };
  const list = top.map(entry);
  const x = { kind: 'objects', list, count: list.length, pivot, alignOnly, quaternions: true };
  const place = (e) => { const m = e.world.elements; return [m[12], m[13], m[14]]; };
  x.from = list.map(place);
  x.dist = list.map(() => 0);
  x.active = chosen.has(doc.activeId) ? place(entry(activeObject(doc))) : null;
  if (prop?.enabled) {
    const rest = doc.objects.filter((o) => !chosen.has(o.id) && isVisible(doc, o) && !o.hideSelect && !under(o)).map(entry);
    const out = rest.map(place);
    list.push(...rest); x.from.push(...out); x.dist.push(...nearestTo(x.from.slice(0, x.count), out, prop.projected ? prop.view : null));
    // What hangs on a follower goes with it already.
    const gone = new Set(rest.filter((e) => { let p = e.o.parent; while (p) { if (rest.some((r) => r.o.id === p && x.dist[list.indexOf(r)] < prop.size)) return true; p = getObject(doc, p)?.parent; } return false; }).map((e) => e.o.id));
    for (const [i, e] of list.entries()) if (gone.has(e.o.id)) x.dist[i] = Infinity;
  }
  x.islands = () => ({ of: list.map((_, i) => i), list: list.map((e, i) => ({ middle: x.from[i], axes: axesOf(e.world) })) });
  const locks = (o, key, now, was) => (o.locks?.[key] ? now.map((v, k) => (o.locks[key][k] ? was[k] : v)) : now);
  x.put = (where, ext = null) => list.forEach((e, i) => {
    const p = where(i);
    if (!p) { Object.assign(e.o, { location: [...e.loc], rotation: [...e.rot], scale: [...e.scale] }); if (e.quat) e.o.quaternion = [...e.quat]; return; }
    const local = e.back ? pointMatrix(e.back, p) : p;
    const delta = e.o.deltaLocation ?? [0, 0, 0];
    e.o.location = locks(e.o, 'location', [0, 1, 2].map((k) => local[k] - delta[k]), e.loc);
    const turn = ext?.turn?.(i);
    if (turn) {
      // The turn as the parent sees it: where that one is stretched unevenly, the turn becomes a lean, and the nearest angles are taken.
      const seen = e.up ? flatPart(e.back).multiply(new Matrix4().makeRotationFromQuaternion(turn)).multiply(flatPart(e.up)) : null;
      const own = seen ? quatOf(axesOf(seen)) : turn;
      const order = e.o.rotationMode === 'QUATERNION' ? 'XYZ' : e.o.rotationMode ?? 'XYZ';
      if (e.o.rotationMode === 'QUATERNION' && e.quat) { const q = own.clone().multiply(new Quaternion(e.quat[1], e.quat[2], e.quat[3], e.quat[0])); e.o.quaternion = [q.w, q.x, q.y, q.z]; }
      e.o.rotation = locks(e.o, 'rotation', ext.keepTurns?.(e) ?? nearAngles(seen ? anglesOf(axesOf(seen.multiply(new Matrix4().makeRotationFromQuaternion(rotationQuat(e.rot, order)))), order) : rotationFromQuat(own.clone().multiply(rotationQuat(e.rot, order)), order), e.rot), e.rot);
    } else e.o.rotation = [...e.rot];
    const size = ext?.size?.(i);
    e.o.scale = size ? locks(e.o, 'scale', grown(size[0], e).map((s, k) => e.scale[k] * (1 + (s - 1) * size[1])), e.scale) : [...e.scale];
  });
  x.cancel = () => x.put(() => null);
  return x;
}
/** The same turn written with the angles nearest to the ones there were. */
export function nearAngles(now, was) {
  const wrap = (a, b) => a + Math.round((b - a) / 360) * 360;
  const one = now.map((a, k) => wrap(a, was[k]));
  const two = [now[0] + 180, 180 - now[1], now[2] + 180].map((a, k) => wrap(a, was[k]));
  const far = (l) => l.reduce((s, a, k) => s + Math.abs(a - was[k]), 0);
  return far(two) < far(one) - 1e-9 ? two : one;
}
const flatPart = (m) => m.clone().setPosition(0, 0, 0);
/** Euler angles in degrees of three axes that need not stand square. */
function anglesOf(axes, order) {
  const [i, j, k] = [...order].map((a) => 'XYZ'.indexOf(a));
  const odd = (j - i + 3) % 3 !== 1;
  const cy = Math.hypot(axes[i][i], axes[i][j]);
  const a = cy > 1e-6 ? [Math.atan2(axes[j][k], axes[k][k]), Math.atan2(-axes[i][k], cy), Math.atan2(axes[i][j], axes[i][i])] : [Math.atan2(-axes[k][j], axes[j][j]), Math.atan2(-axes[i][k], cy), 0];
  const out = [0, 0, 0];
  [i, j, k].forEach((at, n) => { out[at] = (odd ? -a[n] : a[n]) / DEG; });
  return out;
}
/** A world-space stretch seen along an object's own axes. */
function grown(m, e) {
  return axesOf(e.world).map((was) => { const now = wayMatrix(m, was); return len(now) * (dot(now, was) < 0 ? -1 : 1); });
}

function gatherJoints(doc, obj) {
  const world = worldMatrix(doc, obj);
  const inv = world.clone().invert();
  const joints = editJoints(obj.data);
  if (!joints.length) return null;
  const start = structuredClone(obj.data);
  const x = { kind: 'joints', obj, world, inv, count: joints.length, from: joints.map((j) => pointMatrix(world, j.point)), dist: joints.map(() => 0) };
  x.active = x.from.at(-1);
  x.cancel = () => { for (const k of Object.keys(obj.data)) delete obj.data[k]; Object.assign(obj.data, structuredClone(start)); };
  x.islands = () => ({ of: joints.map((_, i) => i), list: x.from.map((middle) => ({ middle, axes: null })) });
  x.put = (place, ext = null) => {
    x.cancel();
    const q = ext?.turn?.(0);
    const own = quatOf(axesOf(world));
    moveJoints(obj.data, new Map(joints.map((j, i) => [j.key, pointMatrix(inv, place(i) ?? x.from[i])])), q ? { turn: own.clone().invert().multiply(q).multiply(own) } : undefined);
  };
  return x;
}

function gatherPose(doc, obj) {
  const chain = doc.autoIKLength || null;
  const world = worldMatrix(doc, obj);
  const inv = world.clone().invert();
  const list = poseTargets(obj.data);
  if (!list.length) return null;
  const start = structuredClone(obj.data);
  const full = list.map((t) => world.clone().multiply(t.matrix));
  const x = { kind: 'pose', obj, world, inv, list, count: list.length, from: full.map((m) => m.elements.slice(12, 15)), dist: list.map(() => 0) };
  const at = list.findIndex((t) => t.index === obj.data.active);
  x.active = x.from[Math.max(0, at)];
  x.cancel = () => { for (const k of Object.keys(obj.data)) delete obj.data[k]; Object.assign(obj.data, structuredClone(start)); };
  x.islands = () => ({ of: list.map((_, i) => i), list: full.map((m, i) => ({ middle: x.from[i], axes: axesOf(m) })) });
  x.put = (place, ext = null) => {
    x.cancel();
    const pulled = obj.data.autoIK && !ext?.turn && !ext?.size ? autoChains(obj.data, list.map((t) => t.index), chain) : [];
    x.chainLength = pulled.length ? Math.max(...pulled.map((c) => c.chain.length)) : 0;
    const stood = pulled.length ? standing(doc, obj) : null;
    const by = new Map();
    const held = new Set(pulled.map((c) => c.goes));
    list.forEach((t, i) => {
      const p = place(i);
      if (!p) return;
      if (held.has(t.index)) { by.set(t.index, new Vector3(...p).applyMatrix4(inv).sub(new Vector3(...x.from[i]).applyMatrix4(inv))); return; }
      const m = full[i].clone();
      const turn = ext?.turn?.(i);
      const size = ext?.size?.(i);
      if (size) m.premultiply(size[0]);
      if (turn) m.premultiply(new Matrix4().makeRotationFromQuaternion(turn));
      m.setPosition(p[0], p[1], p[2]);
      setPoseMatrix(obj.data, t.index, inv.clone().multiply(m), { location: !ext?.keep?.includes('location'), rotation: Boolean(turn), scale: Boolean(size) });
    });
    pullChains(doc, obj, pulled, (index) => by.get(index) ?? new Vector3(), stood);
  };
  return x;
}

// ─────────────── where it turns about

/** The pivot in the world for a way of choosing it. */
export function pivotOf(doc, x, mode = 'MEDIAN_POINT') {
  if (mode === 'CURSOR') return [...doc.cursor];
  const places = x.middles ?? x.from.slice(0, x.count);
  if (mode === 'ACTIVE_ELEMENT' && x.active) return [...x.active];
  return mode === 'BOUNDING_BOX_CENTER' ? mid(places) : mean(places);
}

/**
 * A transform that is under way: call `apply(name, values, opts)` as often as wanted, each from the same start. Settings: pivot, orientation (a
 * name) or axes, proportional { enabled, size, falloff, connected, projected }, view (the turned view's axes), center (a pivot of one's own).
 */
export function startTransform(doc, settings = {}) {
  const view = settings.view ? viewAxes(settings.view) : null;
  const mode = settings.pivot ?? doc.pivot ?? 'MEDIAN_POINT';
  const prop = settings.proportional?.enabled ? { falloff: 'SMOOTH', size: 1, ...settings.proportional, view } : null;
  const x = gather(doc, { proportional: prop, pivot: mode, alignOnly: settings.alignOnly ?? Boolean(doc.transformLocationsOnly) });
  if (!x) return null;
  x.doc = doc;
  x.view = view;
  x.orientation = settings.orientation ?? doc.orientation ?? 'GLOBAL';
  x.axes = settings.axes ?? orientationAxes(doc, x.orientation, { view });
  x.pivotMode = mode;
  x.pivot = settings.center ?? pivotOf(doc, x, mode);
  const apart = mode === 'INDIVIDUAL_ORIGINS' && !settings.center ? x.islands() : null;
  x.apart = apart;
  // Axes of its own for each thing, where the orientation says so.
  x.ownAxes = x.orientation === 'GIMBAL' && x.kind === 'objects' ? { of: x.list.map((_, i) => i), list: x.list.map((e) => ({ axes: gimbalAxes(doc, e.o) })) } : (x.orientation === 'LOCAL' && (x.kind === 'objects' || x.kind === 'pose')) || (apart && x.orientation === 'NORMAL') ? apart ?? x.islands() : null;
  x.reweigh = (next = {}) => {
    Object.assign(prop ?? {}, next);
    seeded = 7;
    x.weight = x.dist.map((d, i) => (i < x.count ? 1 : prop ? falloffAt(prop.falloff, d, prop.size) : 0));
  };
  x.reweigh();
  x.prop = prop;
  x.centerOf = (i) => (apart ? apart.list[apart.of[i]].middle : x.pivot);
  x.axesOf = (i, own = true) => (own && x.ownAxes ? x.ownAxes.list[x.ownAxes.of[i]].axes ?? x.axes : x.axes);
  x.apply = (name, values, opts = {}) => MODES[name](x, values, opts);
  return x;
}

// ─────────────── the ways to transform

/** Distances along a normal or to a middle are counted in the mesh's own units. */
const ownSpace = (x) => (x.kind === 'verts' ? { own: (p) => pointMatrix(x.inv, p), back: (p) => pointMatrix(x.world, p) } : { own: (p) => p, back: (p) => p });
const diagonal = (axes, s) => { const b = basis(axes); return b.clone().multiply(new Matrix4().makeScale(s[0], s[1], s[2])).multiply(b.clone().invert()); };
/** A move that a matrix can say, for things the point mover handles. `of(w)`: the world matrix for weight w. */
const asMatrix = (x, of) => { x.mover.apply((w) => x.inv.clone().multiply(of(w)).multiply(x.world)); };

export const MODES = {
  /** values: the way along the orientation's axes. */
  TRANSLATION(x, v) {
    const by = (axes) => [0, 1, 2].map((k) => v[0] * axes[0][k] + v[1] * axes[1][k] + v[2] * axes[2][k]);
    if (x.kind === 'points') { const d = by(x.axes); asMatrix(x, (w) => new Matrix4().makeTranslation(d[0] * w, d[1] * w, d[2] * w)); return; }
    const one = by(x.axes);
    x.put((i) => (x.weight[i] ? add(x.from[i], x.ownAxes ? by(x.axesOf(i)) : one, x.weight[i]) : null));
  },
  /** values: [radians] counter-clockwise seen from the axis's tip. opts.axis: which, or a direction. */
  ROTATION(x, [angle], { axis = 'Z', own = false } = {}) {
    const dir = (i) => (Array.isArray(axis) ? norm(axis) : x.axesOf(i, own)['XYZ'.indexOf(axis)]);
    const turn = (i, w = 1) => { const d = dir(i); return new Quaternion().setFromAxisAngle(new Vector3(d[0], d[1], d[2]), angle * w); };
    if (x.kind === 'points') { turnPoints(x, (w) => turn(0, w)); return; }
    // Turned about world Z in XYZ order the last angle simply adds up, so a full turn stays one, for animation.
    const flat = dir(0);
    const keepTurns = Math.abs(Math.abs(flat[2]) - 1) < 1e-9 ? (e) => { const i = x.list.indexOf(e); return !e.up && (e.o.rotationMode ?? 'XYZ') === 'XYZ' && Math.abs(Math.abs(dir(i)[2]) - 1) < 1e-9 ? [e.rot[0], e.rot[1], e.rot[2] + (angle * x.weight[i] * Math.sign(dir(i)[2])) / DEG] : null; } : null;
    spin(x, turn, keepTurns);
  },
  /** values: radians about the view's upright and across axes. */
  TRACKBALL(x, [a, b]) {
    const view = x.view ?? unit();
    const v = [0, 1, 2].map((k) => view[0][k] * a + view[1][k] * b);
    const d = norm(v);
    const turn = (i, w = 1) => new Quaternion().setFromAxisAngle(new Vector3(d[0], d[1], d[2]), len(v) * w);
    if (x.kind === 'points') turnPoints(x, (w) => turn(0, w)); else spin(x, turn);
  },
  /** values: a factor along each axis. */
  RESIZE(x, v, { constraint = null } = {}) {
    const s = v.map((k, i) => (constraint && !constraint[i] ? 1 : k));
    if (x.kind === 'points') { const c = x.pivot; asMatrix(x, (w) => about(c, diagonal(x.axes, s.map((k) => 1 + (k - 1) * w)))); return; }
    const m = (i) => diagonal(x.axesOf(i), s);
    const one = x.ownAxes ? null : m(0);
    x.put((i) => { const w = x.weight[i]; if (!w) return null; const c = x.centerOf(i); const r = sub(x.from[i], c); const p = wayMatrix(one ?? m(i), r); return add(x.from[i], sub(p, r), w); },
      { size: (i) => [one ?? m(i), x.weight[i]], keep: x.apart ? ['location'] : [] });
  },
  /** values: [slope]. opts.axis: what stays, opts.ortho: what leans. */
  SHEAR(x, [value], { axis = 'Z', ortho = 'X' } = {}) {
    const m = (axes, w) => {
      const [a, c] = [axes['XYZ'.indexOf(ortho)], axes['XYZ'.indexOf(axis)]];
      const b = basis([a, cross(a, c), c]);
      return b.clone().multiply(new Matrix4().set(1, value * w, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)).multiply(b.clone().invert());
    };
    if (x.kind === 'points') { asMatrix(x, (w) => about(x.pivot, m(x.axes, w))); return; }
    const one = m(x.axes, 1);
    x.put((i) => { const w = x.weight[i]; if (!w) return null; const r = sub(x.from[i], x.centerOf(i)); return add(x.from[i], sub(wayMatrix(one, r), r), w); });
  },
  /** values: [0..1]. */
  TOSPHERE(x, [value]) {
    const { own, back } = ownSpace(x);
    const centers = (x.apart?.list ?? [{ middle: x.pivot }]).map((p) => own(p.middle));
    const of = (i) => centers[x.apart ? x.apart.of[i] : 0];
    let radius = 0;
    // With proportional editing everything in reach has its share in the radius, by its weight.
    for (let i = 0; i < x.from.length; i++) if (x.weight[i]) radius += len(sub(own(x.from[i]), of(i))) * x.weight[i];
    radius /= x.count;
    x.put((i) => { const w = x.weight[i]; if (!w) return null; const c = of(i); const r = sub(own(x.from[i]), c); const d = len(r); return back(add(c, norm(r), d * (1 - value * w) + radius * value * w)); });
  },
  /** values: [distance] towards the middle. */
  PUSHPULL(x, [value], { constraint = null } = {}) {
    const { own, back } = ownSpace(x);
    x.put((i) => {
      const w = x.weight[i];
      if (!w) return null;
      let way = sub(x.centerOf(i), x.from[i]);
      if (constraint) { const axes = x.axesOf(i); way = axes.reduce((s, a, k) => (constraint[k] ? add(s, a, dot(way, a)) : s), [0, 0, 0]); }
      const p = own(x.from[i]);
      return back(add(p, norm(sub(own(add(x.from[i], way)), p)), value * w));
    });
  },
  /** values: [distance] along each vertex's normal. */
  SHRINKFATTEN(x, [value], { even = false } = {}) {
    if (x.kind === 'points') { const c = x.pivot; x.put((i) => (x.weight[i] ? add(x.from[i], norm(sub(x.from[i], c)), value * x.weight[i]) : null)); return; }
    if (x.kind !== 'verts') return;
    x.normals ??= (() => {
      const mesh = { ...x.obj.data, verts: x.start };
      const faces = new Set(selectedFaces(mesh));
      const own = mesh.selMode === 'face' && faces.size ? cornerNormals(mesh, faces) : null;
      const normals = cornerNormals(mesh).map((n, i) => (own && len(own[i]) ? own[i] : n));
      return { ways: x.ids.map((i) => normals[i]), shell: faces.size ? ((f) => x.ids.map((i) => f[i]))(shellFactors(mesh, normals, faces)) : x.ids.map(() => 1) };
    })();
    const { own, back } = ownSpace(x);
    x.put((i) => (x.weight[i] ? back(add(own(x.from[i]), x.normals.ways[i], value * x.weight[i] * (even ? x.normals.shell[i] : 1))) : null));
  },
  /** values: [radians, stretch]. From the 3D cursor (`from`) to `to`, about `normal`: what lies on the way bends with it. */
  BEND(x, [angle, stretch = 1], { from = x.doc.cursor, to = null, normal = null, clamp = true } = {}) {
    const n = norm(normal ?? (x.view ?? unit())[2]);
    const end = to ?? add(from, (x.view ?? unit())[0], bendReach(x, from, (x.view ?? unit())[0]));
    const along = sub(end, from);
    const size = len(along);
    if (size < 1e-9 || Math.abs(angle) < 1e-9) { x.cancel(); return; }
    const radius = (size * stretch) / angle;
    const tangent = norm(cross(n, along));
    const pivot = add(from, tangent, radius);
    x.put((i) => {
      const w = x.weight[i];
      if (!w) return null;
      const p = x.from[i];
      let k = dot(sub(p, from), along) / (size * size);
      if (clamp) k = Math.max(0, Math.min(1, k));
      k *= w;
      // Slid back to the start, then swung about the middle of the arc.
      const flat = add(p, along, -k);
      const q = new Quaternion().setFromAxisAngle(new Vector3(n[0], n[1], n[2]), angle * k);
      const r = new Vector3(...sub(flat, pivot)).applyQuaternion(q);
      return add(pivot, [r.x, r.y, r.z]);
    });
  },
};
/** How far the selection reaches from the cursor along a direction: where a bend ends when no pointer says it. */
const bendReach = (x, from, way) => Math.max(1e-6, ...x.from.slice(0, x.count).map((p) => dot(sub(p, from), way)));
const about = (c, m) => new Matrix4().makeTranslation(c[0], c[1], c[2]).multiply(m).multiply(new Matrix4().makeTranslation(-c[0], -c[1], -c[2]));
const turnPoints = (x, q) => {
  if (!x.apart) { asMatrix(x, (w) => about(x.pivot, new Matrix4().makeRotationFromQuaternion(q(w)))); return; }
  x.put((i) => { const c = x.centerOf(i); const r = new Vector3(...sub(x.from[i], c)).applyQuaternion(q(x.weight[i])); return x.weight[i] ? add(c, [r.x, r.y, r.z]) : null; });
};
/** Turns places and the things at them. */
function spin(x, turn, keepTurns = null) {
  const v = new Vector3();
  x.put((i) => { const w = x.weight[i]; if (!w) return null; const c = x.centerOf(i); const p = x.from[i]; v.set(p[0] - c[0], p[1] - c[1], p[2] - c[2]).applyQuaternion(turn(i, w)); return [c[0] + v.x, c[1] + v.y, c[2] + v.z]; },
    x.alignOnly ? null : { turn: (i) => turn(i, x.weight[i]), keepTurns, keep: x.apart ? ['location'] : [] });
}
