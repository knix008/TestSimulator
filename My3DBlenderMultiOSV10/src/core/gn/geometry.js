// A geometry as nodes see it: a set of parts { name, mesh, curves, points, instances, volume, gp }, none of them changed once made.
// Each part carries named columns, one per domain element: attrs.get(name) = { domain, type, data, as }. `as` keeps how the
// value is stored when that differs from its type (FLOAT2, BYTE_COLOR, INT8). Names that begin with "." belong to the tree and
// do not leave it.
import { add, axisAngleOfQuat, column, cross, dist, dot, fromByte, gather, len, matMul, quatOfAxis, scale, sub, toByte, unit, WIDTH } from './types.js';
import { createMesh, edgeKey } from '../mesh.js';

export const PARTS = ['mesh', 'curves', 'points', 'instances', 'volume', 'gp'];
export const emptySet = () => ({ name: '' });
export const setOf = (part, name = '') => ({ name, ...(part ? { [part.kind]: part } : {}) });
export const isEmptySet = (g) => !g || !PARTS.some((k) => g[k]);

const sizes = {
  mesh: (c) => ({ POINT: c.topo.nv, EDGE: c.topo.ne, FACE: c.topo.nf, CORNER: c.topo.nc }),
  curves: (c) => ({ POINT: c.start[c.start.length - 1], CURVE: c.start.length - 1 }),
  points: (c) => ({ POINT: c.n }),
  instances: (c) => ({ INSTANCE: c.n }),
  gp: (c) => ({ LAYER: c.layers.length }),
  volume: () => ({}),
};
export const domainSize = (part, domain) => sizes[part.kind](part)[domain];
export const hasDomain = (part, domain) => domainSize(part, domain) !== undefined;

// ─────────────── parts
/** Which edges, corners and faces meet where. Shared by every mesh that differs in values only. */
export class Topo {
  constructor(nv, edges, faceStart, cornerVert, cornerEdge) {
    this.nv = nv; this.edges = edges; this.faceStart = faceStart; this.cornerVert = cornerVert; this.cornerEdge = cornerEdge;
    this.ne = edges.length / 2; this.nf = faceStart.length - 1; this.nc = cornerVert.length;
  }
  get cornerFace() { return this.keep('_cf', () => { const out = new Int32Array(this.nc); for (let f = 0; f < this.nf; f++) out.fill(f, this.faceStart[f], this.faceStart[f + 1]); return out; }); }
  /** Lists by vertex or edge: { start, items }. */
  get vertCorners() { return this.keep('_vc', () => groups(this.cornerVert, this.nv)); }
  get edgeCorners() { return this.keep('_ec', () => groups(this.cornerEdge, this.ne)); }
  get vertEdges() {
    return this.keep('_ve', () => {
      const start = new Int32Array(this.nv + 1);
      for (const v of this.edges) start[v + 1]++;
      for (let i = 0; i < this.nv; i++) start[i + 1] += start[i];
      const at = start.slice(); const items = new Int32Array(this.edges.length);
      for (let e = 0; e < this.ne; e++) { items[at[this.edges[e * 2]]++] = e; items[at[this.edges[e * 2 + 1]]++] = e; }
      return { start, items };
    });
  }
  keep(key, make) { return this[key] ?? (this[key] = make()); }
}
export function groups(index, n) {
  const start = new Int32Array(n + 1);
  for (const v of index) start[v + 1]++;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const at = start.slice(); const items = new Int32Array(index.length);
  for (let i = 0; i < index.length; i++) items[at[index[i]]++] = i;
  return { start, items };
}

/** Edges of faces given as corner lists, in the order the corners name them; `known` edges come first and keep their numbers. */
export function edgesOfFaces(nv, faceStart, cornerVert, known = new Int32Array(0)) {
  const map = new Map();
  const list = Array.from(known);
  const key = (a, b) => (a < b ? a * nv + b : b * nv + a);
  for (let e = 0; e < known.length / 2; e++) map.set(key(known[e * 2], known[e * 2 + 1]), e);
  const cornerEdge = new Int32Array(cornerVert.length);
  for (let f = 0; f < faceStart.length - 1; f++) {
    for (let c = faceStart[f]; c < faceStart[f + 1]; c++) {
      const a = cornerVert[c]; const b = cornerVert[c + 1 === faceStart[f + 1] ? faceStart[f] : c + 1];
      const k = key(a, b);
      let e = map.get(k);
      if (e === undefined) { e = list.length / 2; map.set(k, e); list.push(Math.min(a, b), Math.max(a, b)); }
      cornerEdge[c] = e;
    }
  }
  return { edges: Int32Array.from(list), cornerEdge };
}

export function startsOf(counts) { const out = new Int32Array(counts.length + 1); for (let i = 0; i < counts.length; i++) out[i + 1] = out[i] + counts[i]; return out; }
export const attrOf = (domain, type, data, as) => ({ domain, type, data, ...(as ? { as } : {}) });

export const meshPart = (topo, position, { attrs = new Map(), materials = [], extra = null } = {}) => {
  const all = new Map([['position', attrOf('POINT', 'VECTOR', position)], ...attrs]);
  all.set('position', attrOf('POINT', 'VECTOR', position));
  return { kind: 'mesh', topo, attrs: all, materials, extra };
};
/** A mesh from lists: points flat, faces as lists of vertices, edges flat (those faces need beyond them are added). */
export function meshFromLists(position, faces, edges = [], options) {
  const faceStart = startsOf(faces.map((f) => f.length));
  const cornerVert = Int32Array.from(faces.flat());
  const nv = position.length / 3;
  const e = edgesOfFaces(nv, faceStart, cornerVert, Int32Array.from(edges));
  return meshPart(new Topo(nv, e.edges, faceStart, cornerVert, e.cornerEdge), Float64Array.from(position), options);
}
/** The edges of faces as a file's reader finds them: the loose ones, then those of each face from the one that closes it. */
export function readEdges(faces, loose = []) {
  const seen = new Set(); const out = []; const put = (a, b) => { const [x, y] = a < b ? [a, b] : [b, a]; const k = `${x}_${y}`; if (x !== y && !seen.has(k)) { seen.add(k); out.push(x, y); } };
  for (const [a, b] of loose) put(a, b);
  for (const f of faces) for (let i = 0; i < f.length; i++) put(f[(i + f.length - 1) % f.length], f[i]);
  return out;
}
export const curvesPart = (start, position, { attrs = new Map(), materials = [] } = {}) => { const all = new Map(attrs); all.set('position', attrOf('POINT', 'VECTOR', position)); return { kind: 'curves', start, attrs: all, materials }; };
export const pointsPart = (n, attrs = new Map(), materials = []) => ({ kind: 'points', n, attrs, materials });
/** Things placed many times: refs are { set } or { object } or { collection }, handles say which each one is, transforms are 16 numbers each. */
export const instancesPart = (refs, handles, transforms, attrs = new Map()) => { const all = new Map(attrs); all.set('instance_transform', attrOf('INSTANCE', 'MATRIX', transforms)); return { kind: 'instances', n: handles.length, refs, handles, attrs: all }; };
/** Drawn lines in layers: { name, opacity, blend, tint…, matrix, curves } each, with columns of their own on the layers. */
export const gpPart = (layers, attrs = new Map(), materials = [], depth = '2D') => ({ kind: 'gp', layers, attrs, materials, depth });
/** A layer's lines where they stand. */
export const linesOfLayer = (l) => (l.matrix ? movePart(l.curves, l.matrix) : l.curves);
export const volumePart = (grids) => ({ kind: 'volume', grids, attrs: new Map(), materials: [] });

/** The same part with a column put in (or, with null, taken out). */
export function withAttr(part, name, attr) {
  const attrs = new Map(part.attrs);
  if (attr) attrs.set(name, attr); else attrs.delete(name);
  const out = { ...part, attrs };
  for (const k of Object.keys(out)) if (k.startsWith('$')) delete out[k];
  return out;
}
export const withAttrs = (part, list) => { let out = part; for (const [name, attr] of list) out = withAttr(out, name, attr); return out; };
export const positions = (part) => part.attrs.get(part.kind === 'instances' ? 'instance_transform' : 'position')?.data;
export const cached = (part, key, make) => part[`$${key}`] ?? (part[`$${key}`] = make());
export const pointAt = (p, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];

export const dataOf = (part, name, domain, type) => { const a = part.attrs.get(name); return a && a.domain === domain && a.type === type ? a.data : null; };

// ─────────────── shape of a mesh
export function faceNormals(mesh) {
  return cached(mesh, 'fn', () => {
    const { nf, faceStart, cornerVert } = mesh.topo; const p = positions(mesh);
    const out = new Float64Array(nf * 3);
    for (let f = 0; f < nf; f++) {
      const n = polyNormal(p, cornerVert, faceStart[f], faceStart[f + 1]);
      out.set(n, f * 3);
    }
    return out;
  });
}
/** Twice the area of a polygon, as a vector along its normal. */
export function polyArea(p, cv, a, b) {
  let [x, y, z] = [0, 0, 0];
  // Measured from the first corner, so that a face far from the middle keeps its digits.
  const o = cv[a] * 3; const [ox, oy, oz] = [p[o], p[o + 1], p[o + 2]];
  let i = cv[b - 1] * 3;
  for (let c = a; c < b; c++) {
    const j = cv[c] * 3;
    const [ax, ay, az, bx, by, bz] = [p[i] - ox, p[i + 1] - oy, p[i + 2] - oz, p[j] - ox, p[j + 1] - oy, p[j + 2] - oz];
    x += (ay - by) * (az + bz); y += (az - bz) * (ax + bx); z += (ax - bx) * (ay + by);
    i = j;
  }
  return [x, y, z];
}
export const polyNormal = (p, cv, a, b) => { const n = polyArea(p, cv, a, b); const l = len(n); return l > 0 ? scale(n, 1 / l) : [0, 0, 1]; };
/** At each corner, the angle between its two edges. */
export function cornerAngles(mesh) {
  return cached(mesh, 'ca', () => {
    const { nf, faceStart, cornerVert, nc } = mesh.topo; const p = positions(mesh);
    const out = new Float64Array(nc);
    for (let f = 0; f < nf; f++) for (let c = faceStart[f]; c < faceStart[f + 1]; c++) {
      const prev = c === faceStart[f] ? faceStart[f + 1] - 1 : c - 1; const next = c + 1 === faceStart[f + 1] ? faceStart[f] : c + 1;
      const o = pointAt(p, cornerVert[c]);
      out[c] = Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(pointAt(p, cornerVert[prev]), o)), unit(sub(pointAt(p, cornerVert[next]), o))))));
    }
    return out;
  });
}
export function vertNormals(mesh) {
  return cached(mesh, 'vn', () => {
    const { nv, nc, cornerVert, cornerFace } = mesh.topo; const p = positions(mesh);
    const fn = faceNormals(mesh); const angle = cornerAngles(mesh);
    const out = new Float64Array(nv * 3); const used = new Uint8Array(nv);
    for (let c = 0; c < nc; c++) { const v = cornerVert[c]; const f = cornerFace[c]; used[v] = 1; for (let k = 0; k < 3; k++) out[v * 3 + k] += fn[f * 3 + k] * angle[c]; }
    for (let v = 0; v < nv; v++) {
      // A vertex without a face points away from the middle of the object.
      const n = used[v] ? pointAt(out, v) : pointAt(p, v);
      const l = len(n); if (l > 0) for (let k = 0; k < 3; k++) out[v * 3 + k] = n[k] / l; else out[v * 3 + 2] = 1;
    }
    return out;
  });
}
export const sharpEdges = (mesh) => dataOf(mesh, 'sharp_edge', 'EDGE', 'BOOLEAN');
export const sharpFaces = (mesh) => dataOf(mesh, 'sharp_face', 'FACE', 'BOOLEAN');
/** Where a mesh's shading normals live: POINT when all is smooth, FACE when all is flat, CORNER otherwise. */
export function normalDomain(mesh) {
  if (mesh.attrs.get('custom_normal')) return mesh.attrs.get('custom_normal').domain === 'POINT' ? 'POINT' : mesh.attrs.get('custom_normal').domain === 'FACE' ? 'FACE' : 'CORNER';
  const f = sharpFaces(mesh); const e = sharpEdges(mesh);
  if (f && mesh.topo.nf && f.every((x) => x)) return 'FACE';
  if ((f && f.some((x) => x)) || (e && e.some((x) => x))) return 'CORNER';
  return 'POINT';
}
/** Corners that shade as one: those round a vertex with no sharp edge or flat face between them. */
export function cornerFans(mesh) {
  return cached(mesh, 'fans', () => {
    const t = mesh.topo; const sharpE = sharpEdges(mesh); const sharpF = sharpFaces(mesh);
    const up = Int32Array.from({ length: t.nc }, (_, i) => i);
    const find = (x) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
    const { start, items } = t.edgeCorners; const cf = t.cornerFace;
    const next = (c) => (c + 1 === t.faceStart[cf[c] + 1] ? t.faceStart[cf[c]] : c + 1);
    for (let e = 0; e < t.ne; e++) {
      if (start[e + 1] - start[e] !== 2 || sharpE?.[e]) continue;
      const [a, b] = [items[start[e]], items[start[e] + 1]];
      if (sharpF && (sharpF[cf[a]] || sharpF[cf[b]])) continue;
      const [an, bn] = [next(a), next(b)];
      // Faces that turn opposite ways do not shade into each other.
      if (t.cornerVert[a] === t.cornerVert[b]) continue;
      up[find(a)] = find(bn); up[find(an)] = find(b);
    }
    return Int32Array.from(up, (_, i) => find(i));
  });
}
export function cornerNormals(mesh) {
  return cached(mesh, 'cn', () => {
    const t = mesh.topo; const custom = mesh.attrs.get('custom_normal');
    if (custom?.type === 'VECTOR') return adapt(mesh, custom.data, 'VECTOR', custom.domain, 'CORNER'); // as long as they were given
    const fn = faceNormals(mesh); const out = new Float64Array(t.nc * 3);
    const how = normalDomain(mesh);
    if (how === 'POINT') { const vn = vertNormals(mesh); for (let c = 0; c < t.nc; c++) for (let k = 0; k < 3; k++) out[c * 3 + k] = vn[t.cornerVert[c] * 3 + k]; return out; }
    if (how === 'FACE') { for (let c = 0; c < t.nc; c++) for (let k = 0; k < 3; k++) out[c * 3 + k] = fn[t.cornerFace[c] * 3 + k]; return out; }
    const fan = cornerFans(mesh); const angle = cornerAngles(mesh);
    const sum = new Float64Array(t.nc * 3);
    for (let c = 0; c < t.nc; c++) for (let k = 0; k < 3; k++) sum[fan[c] * 3 + k] += fn[t.cornerFace[c] * 3 + k] * angle[c];
    for (let c = 0; c < t.nc; c++) { const n = unit(pointAt(sum, fan[c])); out.set(len(n) ? n : pointAt(fn, t.cornerFace[c]), c * 3); }
    return out;
  });
}
/** The shading normals seen from a domain. */
export function meshNormals(mesh, domain) {
  if (domain === 'CORNER') return cornerNormals(mesh);
  if (domain === 'EDGE') return turnedUnit(adapt(mesh, meshNormals(mesh, 'POINT'), 'VECTOR', 'POINT', 'EDGE'));
  const custom = mesh.attrs.get('custom_normal'); if (!custom) return domain === 'FACE' ? faceNormals(mesh) : vertNormals(mesh);
  if (custom.type === 'VECTOR' && custom.domain === domain) return custom.data;
  if (domain === 'FACE') return turnedUnit(adapt(mesh, cornerNormals(mesh), 'VECTOR', 'CORNER', 'FACE'));
  return cached(mesh, 'cvn', () => {
    // What no face uses has no corner to ask; faces count by their angle at the vertex.
    const t = mesh.topo; const plain = vertNormals(mesh); const out = new Float64Array(t.nv * 3); const cn = cornerNormals(mesh); const angle = custom.domain === 'FACE' ? cornerAngles(mesh) : null;
    for (let c = 0; c < t.nc; c++) for (let k = 0; k < 3; k++) out[t.cornerVert[c] * 3 + k] += cn[c * 3 + k] * (angle ? angle[c] : 1);
    for (let v = 0; v < t.nv; v++) { const n = pointAt(out, v); out.set(len(n) ? unit(n) : pointAt(plain, v), v * 3); }
    return out;
  });
}
const turnedUnit = (data) => { const out = data.slice(); for (let i = 0; i < out.length / 3; i++) out.set(unit(pointAt(out, i)), i * 3); return out; };

// ─────────────── one domain seen from another
const ROUND = (x) => (x < 0 ? -Math.round(1e-6 - x) : Math.round(x + 1e-6));
/** Rotations as axis times angle, which is how they are averaged. */
const turnsOfQuats = (data) => { const out = new Float64Array(data.length / 4 * 3); for (let i = 0; i < data.length / 4; i++) { const [axis, angle] = axisAngleOfQuat([data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]]); out.set(scale(axis, angle), i * 3); } return out; };
const quatsOfTurns = (data) => { const out = new Float64Array(data.length / 3 * 4); for (let i = 0; i < data.length / 3; i++) { const v = pointAt(data, i); out.set(quatOfAxis(v, len(v)), i * 4); } return out; };
/** Means of rows: `lists` gives for each new element its old ones. */
function mean(data, type, n, lists) {
  if (type === 'ROTATION') return quatsOfTurns(mean(turnsOfQuats(data), 'VECTOR', n, lists));
  const w = WIDTH[type]; const out = column(type, n);
  const sum = new Float64Array(w);
  for (let i = 0; i < n; i++) {
    sum.fill(0); let total = 0;
    lists(i, (j, k = 1) => { total += k; for (let q = 0; q < w; q++) sum[q] += data[j * w + q] * k; });
    if (!total) { if (type === 'MATRIX') { out[i * 16] = out[i * 16 + 5] = out[i * 16 + 10] = out[i * 16 + 15] = 1; } continue; }
    for (let q = 0; q < w; q++) out[i * w + q] = type === 'INT' ? ROUND(sum[q] / total) : sum[q] / total;
  }
  return out;
}
/** The numbers a column is mixed as (bytes for byte colours, axis times angle for turns), and the way back to the column's own. */
export function mixing(a, cut = false) {
  if (a.type === 'ROTATION') return { w: 3, snap: (v) => { const l = len(v); return l > Math.PI ? scale(v, 1 - (2 * Math.PI) / l) : v; }, data: turnsOfQuats(a.data), back: quatsOfTurns };
  const whole = cut ? (x) => Math.trunc(x + 1e-6) : ROUND;
  if (a.as === 'BYTE_COLOR') return { w: 4, snap: (v) => v.map(whole), data: Float64Array.from(a.data, (x, i) => (i % 4 === 3 ? Math.round(x * 255) : toByte(x))), back: (d) => d.map((x, i) => (i % 4 === 3 ? whole(x) / 255 : fromByte(whole(x)))) };
  const w = WIDTH[a.type];
  return { w, snap: a.type === 'INT' ? (v) => v.map(ROUND) : null, data: a.data, back: (d) => { const out = column(a.type, d.length / w); for (let i = 0; i < d.length; i++) out[i] = a.type === 'INT' ? ROUND(d[i]) : a.type === 'BOOLEAN' ? (d[i] > 0 ? 1 : 0) : d[i]; return out; } };
}
const any = (data, n, lists) => { const out = new Uint8Array(n); for (let i = 0; i < n; i++) lists(i, (j) => { if (data[j]) out[i] = 1; }); return out; };
const all = (data, n, lists, empty = 0) => { const out = new Uint8Array(n); for (let i = 0; i < n; i++) { let seen = false; let ok = 1; lists(i, (j) => { seen = true; if (!data[j]) ok = 0; }); out[i] = seen ? ok : empty; } return out; };

/** A column as another domain of the same part sees it; null when that domain has no way to. */
export function adapt(part, data, type, from, to, as = null) {
  if (from === to) return data;
  // Colours kept in bytes are averaged as those bytes.
  if (as === 'BYTE_COLOR' && from !== 'FACE' && !(from === 'POINT' && to === 'CORNER')) { const mid = adapt(part, data.map((x, i) => (i % 4 === 3 ? Math.round(x * 255) : toByte(x))), type, from, to); return mid && mid.map((x, i) => (i % 4 === 3 ? (x ? Math.trunc(x + 1e-6) / 255 : 1) : fromByte(Math.trunc(x + 1e-6)))); }
  const bool = type === 'BOOLEAN'; const w = WIDTH[type];
  if (part.kind === 'curves') {
    if (from === 'CURVE' && to === 'POINT') { const n = part.start.length - 1; const map = new Int32Array(part.start[n]); for (let c = 0; c < n; c++) map.fill(c, part.start[c], part.start[c + 1]); return gather(data, w, map); }
    if (from === 'POINT' && to === 'CURVE') { const lists = (c, put) => { for (let i = part.start[c]; i < part.start[c + 1]; i++) put(i); }; const n = part.start.length - 1; return bool ? all(data, n, lists) : mean(data, type, n, lists); }
    return null;
  }
  if (part.kind !== 'mesh') return null;
  const t = part.topo;
  const csr = (g) => (i, put) => { for (let k = g.start[i]; k < g.start[i + 1]; k++) put(g.items[k]); };
  const span = (f, put) => { for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) put(c); };
  const go = (n, lists, how) => (bool ? (how === 'any' ? any(data, n, lists) : all(data, n, lists)) : mean(data, type, n, lists));
  if (from === 'POINT') {
    if (to === 'CORNER') return gather(data, w, t.cornerVert);
    if (to === 'EDGE') return go(t.ne, (e, put) => { put(t.edges[e * 2]); put(t.edges[e * 2 + 1]); }, 'all');
    if (to === 'FACE') return go(t.nf, (f, put) => span(f, (c) => put(t.cornerVert[c])), 'all');
  }
  if (from === 'CORNER') {
    if (to === 'POINT') return go(t.nv, csr(t.vertCorners), 'all');
    if (to === 'FACE') return go(t.nf, span, 'all');
    if (to === 'EDGE') {
      const g = t.edgeCorners; const cf = t.cornerFace;
      return go(t.ne, (e, put) => { for (let k = g.start[e]; k < g.start[e + 1]; k++) { const c = g.items[k]; put(c); put(c + 1 === t.faceStart[cf[c] + 1] ? t.faceStart[cf[c]] : c + 1); } }, 'all');
    }
  }
  if (from === 'EDGE') {
    if (to === 'POINT') return go(t.nv, csr(t.vertEdges), 'any');
    if (to === 'FACE') return go(t.nf, (f, put) => span(f, (c) => put(t.cornerEdge[c])), 'all');
    if (to === 'CORNER') { const cf = t.cornerFace; return go(t.nc, (c, put) => { put(t.cornerEdge[c === t.faceStart[cf[c]] ? t.faceStart[cf[c] + 1] - 1 : c - 1]); put(t.cornerEdge[c]); }, 'all'); }
  }
  if (from === 'FACE') {
    if (to === 'CORNER') return gather(data, w, t.cornerFace);
    const cf = t.cornerFace;
    if (to === 'POINT') { const g = t.vertCorners; return go(t.nv, (v, put) => { for (let k = g.start[v]; k < g.start[v + 1]; k++) put(cf[g.items[k]]); }, 'any'); }
    if (to === 'EDGE') { const g = t.edgeCorners; return go(t.ne, (e, put) => { for (let k = g.start[e]; k < g.start[e + 1]; k++) put(cf[g.items[k]]); }, 'any'); }
  }
  return null;
}

// ─────────────── rebuilding
/** The columns of a part carried along maps { DOMAIN: old index per new element }; names in `skip` stay behind. */
export function carry(attrs, maps, skip = null) {
  const out = new Map();
  for (const [name, a] of attrs) {
    if (skip?.has(name) || !maps[a.domain]) continue;
    out.set(name, { ...a, data: gather(a.data, WIDTH[a.type], maps[a.domain], a.type) });
  }
  return out;
}
/** A mesh made of some of another's elements. `faces`: new faces as corner lists of old corners; maps as for carry. */
export function remakeMesh(mesh, topo, maps, extra = {}) {
  const attrs = carry(mesh.attrs, maps);
  return { kind: 'mesh', topo, attrs, materials: mesh.materials, extra: null, ...extra };
}
export const range = (n) => Int32Array.from({ length: n }, (_, i) => i);
export const pickIndex = (keep) => { let n = 0; for (const k of keep) if (k) n++; const out = new Int32Array(n); n = 0; for (let i = 0; i < keep.length; i++) if (keep[i]) out[n++] = i; return out; };

/** Several parts of one kind as one, in order. Columns some lack are filled with nothing. */
export function joinParts(parts) {
  if (parts.length === 1) return parts[0];
  const kind = parts[0].kind;
  const materials = [];
  const remaps = parts.map((p) => (p.materials ?? []).map((m) => { let i = materials.indexOf(m); if (i < 0) { i = materials.length; materials.push(m); } return i; }));
  if (kind === 'volume') return volumePart(parts.flatMap((p) => p.grids));
  const names = new Map();
  for (const p of parts) for (const [name, a] of p.attrs) {
    const had = names.get(name);
    if (!had) names.set(name, { domain: a.domain, type: a.type, as: a.as, vg: a.vg });
    else { if (had.type !== a.type) had.type = wider(had.type, a.type); if (had.domain !== a.domain) had.domain = finer(had.domain, a.domain); if (had.as !== a.as) had.as = undefined; }
  }
  const out = new Map();
  const size = (p, domain) => domainSize(p, domain);
  for (const [name, info] of names) {
    const total = parts.reduce((s, p) => s + size(p, info.domain), 0);
    const w = WIDTH[info.type]; const data = column(info.type, total);
    if (info.type === 'ROTATION') for (let i = 0; i < total; i++) data[i * 4] = 1;
    let at = 0;
    parts.forEach((p, k) => {
      const n = size(p, info.domain);
      const a = p.attrs.get(name);
      if (a && (a.type === info.type || joinConvert(a.type, info.type))) {
        let src = a.domain === info.domain ? a.data : adapt(p, a.data, a.type, a.domain, info.domain);
        if (src && a.type !== info.type) src = joinConvert(a.type, info.type)(src);
        if (src) data.set(name === 'material_index' ? src.map((i) => remaps[k][i] ?? (remaps[k].length ? remaps[k][0] : i)) : src, at * w);
      } else if (name === 'material_index' && remaps[k].length) data.fill(remaps[k][0], at, at + n);
      else if (DEFAULTS[name] !== undefined) data.fill(DEFAULTS[name], at, at + n);
      else if (name === 'radius' && kind === 'curves') data.fill(1, at, at + n);
      else if (name === 'custom_normal' && p.kind === 'mesh') data.set(cornerNormals(p), at * w);
      at += n;
    });
    out.set(name, { ...info, data });
  }
  // Pieces whose first material is not the first of all of them, with nothing that says so yet.
  if (!names.has('material_index') && remaps.some((m) => (m[0] ?? 0) > 0)) {
    const domain = kind === 'mesh' ? 'FACE' : kind === 'curves' ? 'CURVE' : 'POINT';
    if (kind !== 'instances') { const data = new Int32Array(parts.reduce((s, p) => s + size(p, domain), 0)); let at = 0; parts.forEach((p, k) => { const n = size(p, domain); data.fill(remaps[k][0] ?? 0, at, at + n); at += n; }); out.set('material_index', attrOf(domain, 'INT', data)); }
  }
  if (kind === 'mesh') {
    const shift = (pick, by) => { const total = parts.reduce((s, p) => s + pick(p).length, 0); const data = new Int32Array(total); let at = 0; let add0 = 0; for (const p of parts) { const a = pick(p); for (let i = 0; i < a.length; i++) data[at + i] = a[i] + add0; at += a.length; add0 += by(p); } return data; };
    const starts = new Int32Array(parts.reduce((s, p) => s + p.topo.nf, 0) + 1); let [f, c] = [0, 0];
    for (const p of parts) { for (let i = 0; i < p.topo.nf; i++) starts[f + i + 1] = c + p.topo.faceStart[i + 1]; f += p.topo.nf; c += p.topo.nc; }
    const topo = new Topo(parts.reduce((s, p) => s + p.topo.nv, 0), shift((p) => p.topo.edges, (p) => p.topo.nv), starts, shift((p) => p.topo.cornerVert, (p) => p.topo.nv), shift((p) => p.topo.cornerEdge, (p) => p.topo.ne));
    return { kind, topo, attrs: out, materials, extra: null };
  }
  if (kind === 'curves') { const starts = [0]; let at = 0; for (const p of parts) { for (let i = 1; i < p.start.length; i++) starts.push(at + p.start[i]); at += p.start[p.start.length - 1]; } return { kind, start: Int32Array.from(starts), attrs: out, materials }; }
  if (kind === 'points') return { kind, n: parts.reduce((s, p) => s + p.n, 0), attrs: out, materials };
  if (kind === 'instances') {
    const refs = []; const handles = [];
    for (const p of parts) { const map = p.refs.map((r) => { let i = refs.findIndex((x) => sameRef(x, r)); if (i < 0) { i = refs.length; refs.push(r); } return i; }); for (const h of p.handles) handles.push(h < 0 ? -1 : map[h]); }
    return { kind, n: handles.length, refs, handles: Int32Array.from(handles), attrs: out };
  }
  return { kind: 'gp', layers: parts.flatMap((p, k) => p.layers.map((l) => ({ ...l, curves: remapped(l.curves, remaps[k], 'CURVE') }))), attrs: out, materials, depth: parts[0].depth };
}
const DEFAULTS = { resolution: 12, nurbs_order: 4, nurbs_weight: 1, opacity: 1 };
export const sameRef = (a, b) => a === b || (a && b && ((a.set && a.set === b.set) || (a.object && a.object === b.object) || (a.collection && a.collection === b.collection)));
const remapped = (part, map, domain) => { const a = part.attrs.get('material_index'); if (!a && !(map[0] > 0)) return part; const n = domainSize(part, domain); return withAttr(part, 'material_index', attrOf(domain, 'INT', a ? a.data.map((i) => map[i] ?? i) : new Int32Array(n).fill(map[0]))); };
const ORDER = { POINT: 1, CURVE: 2, EDGE: 2, FACE: 3, CORNER: 4, INSTANCE: 0, LAYER: 0 };
const finer = (a, b) => (a === 'CURVE' || b === 'CURVE' ? 'POINT' : ORDER[a] > ORDER[b] ? (a === 'FACE' && b === 'POINT' ? 'CORNER' : a) : b === 'FACE' && a === 'POINT' ? 'CORNER' : b);
const RANK = ['BOOLEAN', 'INT', 'VALUE', 'VECTOR', 'COLOR', 'ROTATION', 'MATRIX'];
const wider = (a, b) => (RANK.indexOf(a) > RANK.indexOf(b) ? a : b);
const joinConvert = (from, to) => {
  const [a, b] = [WIDTH[from], WIDTH[to]];
  if (to === 'ROTATION' || to === 'MATRIX' || from === 'ROTATION' || from === 'MATRIX') return null;
  return (src) => { const n = src.length / a; const out = column(to, n); for (let i = 0; i < n; i++) for (let k = 0; k < b; k++) out[i * b + k] = k === 3 ? 1 : a === 1 ? src[i] : src[i * a + Math.min(k, a - 1)]; return out; };
};

/** Every geometry as one, part by part, in the order given. */
export function joinSets(sets) {
  const used = sets.filter(Boolean);
  const out = { name: used[0]?.name ?? '' };
  for (const kind of PARTS) { const parts = used.map((g) => g[kind]).filter(Boolean); if (parts.length) out[kind] = joinParts(parts); }
  // Gizmos fastened to a geometry go with it.
  const gizmos = used.flatMap((g) => g.gizmos ?? []); if (gizmos.length) out.gizmos = gizmos;
  return out;
}

// ─────────────── to and from the meshes of the rest of the program
/** A mesh of the document as a part. Materials are ids. */
export function fromAppMesh(mesh, materials = []) {
  const nv = mesh.verts.length;
  const position = new Float64Array(nv * 3);
  for (let i = 0; i < nv; i++) { const v = mesh.verts[i]; position[i * 3] = v[0]; position[i * 3 + 1] = v[1]; position[i * 3 + 2] = v[2]; }
  const faceStart = startsOf(mesh.faces.map((f) => f.length));
  const cornerVert = new Int32Array(faceStart[mesh.faces.length]);
  mesh.faces.forEach((f, i) => { for (let k = 0; k < f.length; k++) cornerVert[faceStart[i] + k] = f[k]; });
  const e = edgesOfFaces(nv, faceStart, cornerVert);
  let edges = e.edges;
  if (mesh.loose?.length) {
    const seen = new Set(); for (let i = 0; i < edges.length / 2; i++) seen.add(edges[i * 2] * nv + edges[i * 2 + 1]);
    const more = [];
    for (const [a, b] of mesh.loose) { const [x, y] = [Math.min(a, b), Math.max(a, b)]; if (x === y || seen.has(x * nv + y)) continue; seen.add(x * nv + y); more.push(x, y); }
    const list = new Int32Array(edges.length + more.length); list.set(edges); list.set(more, edges.length); edges = list;
  }
  const topo = new Topo(nv, edges, faceStart, cornerVert, e.cornerEdge);
  const attrs = new Map();
  const { ne, nf, nc } = topo;
  const marks = (name, kind, type) => {
    const list = mesh.marks?.[kind]; if (!list || !Object.keys(list).length) return;
    const data = column(type, ne); for (let i = 0; i < ne; i++) { const v = list[`${edges[i * 2]}_${edges[i * 2 + 1]}`]; if (v) data[i] = type === 'BOOLEAN' ? 1 : Number(v); }
    attrs.set(name, attrOf('EDGE', type, data));
  };
  marks('sharp_edge', 'sharp', 'BOOLEAN'); marks('uv_seam', 'seam', 'BOOLEAN'); marks('crease_edge', 'crease', 'VALUE');
  if (!mesh.smooth && nf) attrs.set('sharp_face', attrOf('FACE', 'BOOLEAN', new Uint8Array(nf).fill(1)));
  if (mesh.faceMat) attrs.set('material_index', attrOf('FACE', 'INT', Int32Array.from({ length: nf }, (_, i) => mesh.faceMat[i] ?? 0)));
  const corners = (lists, w) => { const data = new Float64Array(nc * w); lists.forEach((f, i) => f?.forEach((c, k) => { if (c && faceStart[i] + k < faceStart[i + 1]) for (let q = 0; q < w; q++) data[(faceStart[i] + k) * w + q] = c[q] ?? 0; })); return data; };
  if (mesh.uvs) attrs.set('UVMap', attrOf('CORNER', 'VECTOR', corners(mesh.uvs, 3), 'FLOAT2'));
  if (mesh.cornerNormals) attrs.set('custom_normal', attrOf('CORNER', 'VECTOR', corners(mesh.cornerNormals, 3)));
  if (mesh.colors) { const data = new Float64Array(nv * 4); mesh.colors.forEach((c, i) => { data[i * 4] = c?.[0] ?? 1; data[i * 4 + 1] = c?.[1] ?? 1; data[i * 4 + 2] = c?.[2] ?? 1; data[i * 4 + 3] = c?.[3] ?? 1; }); attrs.set(mesh.colorName ?? 'Color', attrOf('POINT', 'COLOR', data, mesh.colorType ?? 'FLOAT_COLOR')); }
  for (const g of mesh.vgroups ?? []) { const data = new Float64Array(nv); for (const [i, x] of Object.entries(g.w)) data[i] = x; attrs.set(g.name, { ...attrOf('POINT', 'VALUE', data), vg: true, held: Object.keys(g.w).length }); }
  for (const [name, a] of Object.entries(mesh.attributes ?? {})) { const made = appAttr(a, topo); if (made) attrs.set(name, made); }
  const { verts, faces, loose, uvs, faceMat, colors, vgroups, marks: gone, smooth, cornerNormals: custom, attributes, materials: own, ...rest } = mesh;
  return meshPart(topo, position, { attrs, materials: mesh.materials ?? materials, extra: { topo, rest, smooth: Boolean(smooth) } });
}
const APP_TYPES = { FLOAT: 'VALUE', INT: 'INT', BOOLEAN: 'BOOLEAN', FLOAT_VECTOR: 'VECTOR', VECTOR: 'VECTOR', FLOAT2: 'VECTOR', FLOAT_COLOR: 'COLOR', BYTE_COLOR: 'COLOR', COLOR: 'COLOR', INT8: 'INT', INT32_2D: 'VECTOR', INT16_2D: 'VECTOR', QUATERNION: 'ROTATION', FLOAT4X4: 'MATRIX', VALUE: 'VALUE', ROTATION: 'ROTATION', MATRIX: 'MATRIX' };
function appAttr(a, topo) {
  const values = Array.isArray(a) || ArrayBuffer.isView(a) ? a : a?.values;
  if (!values) return null;
  const domain = a.domain ?? 'POINT';
  const n = { POINT: topo.nv, EDGE: topo.ne, FACE: topo.nf, CORNER: topo.nc }[domain];
  const first = values[0];
  const type = APP_TYPES[a.type] ?? (Array.isArray(first) ? (first.length === 4 ? 'COLOR' : first.length === 16 ? 'MATRIX' : 'VECTOR') : typeof first === 'boolean' ? 'BOOLEAN' : 'VALUE');
  if (n === undefined || typeof first === 'string') return null;
  const w = WIDTH[type]; const data = column(type, n);
  for (let i = 0; i < n; i++) { const v = values[i]; if (v == null) continue; if (w === 1) data[i] = Number(v); else for (let k = 0; k < w; k++) data[i * w + k] = Number(v[k] ?? (k === 3 ? 1 : 0)); }
  return attrOf(domain, type, data, ['FLOAT2', 'BYTE_COLOR', 'INT8'].includes(a.type) ? a.type : undefined);
}
const APP_NAMES = { VALUE: 'FLOAT', INT: 'INT', BOOLEAN: 'BOOLEAN', VECTOR: 'FLOAT_VECTOR', COLOR: 'FLOAT_COLOR', ROTATION: 'QUATERNION', MATRIX: 'FLOAT4X4' };
export const listOf = (a) => { const w = WIDTH[a.type]; const n = a.data.length / w; if (w === 1) return a.type === 'BOOLEAN' ? Array.from(a.data, Boolean) : Array.from(a.data); const take = a.as === 'FLOAT2' ? 2 : w; return Array.from({ length: n }, (_, i) => Array.from(a.data.subarray(i * w, i * w + take))); };
const BUILT_IN = new Set(['position', 'sharp_edge', 'sharp_face', 'uv_seam', 'crease_edge', 'material_index', 'custom_normal']);
/** A part as a mesh of the document, with the materials it names in `materials`. */
export function toAppMesh(part) {
  const t = part.topo; const p = positions(part);
  const faces = Array.from({ length: t.nf }, (_, f) => Array.from(t.cornerVert.subarray(t.faceStart[f], t.faceStart[f + 1])));
  const same = part.extra?.topo === t;
  const out = createMesh(Array.from({ length: t.nv }, (_, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]), faces, same ? structuredClone(part.extra.rest) : {});
  for (const k of ['colorName', 'colorType']) if (part.extra?.rest?.[k] !== undefined) out[k] = part.extra.rest[k];
  const used = new Uint8Array(t.ne); for (const e of t.cornerEdge) used[e] = 1;
  const edgeVerts = (e) => [t.edges[e * 2], t.edges[e * 2 + 1]];
  for (let e = 0; e < t.ne; e++) if (!used[e]) out.loose.push(edgeVerts(e));
  const marks = {};
  const mark = (name, kind) => { const a = part.attrs.get(name); if (!a) return; const data = adapt(part, a.data, a.type, a.domain, 'EDGE'); for (let e = 0; e < t.ne; e++) if (data[e] > 0) (marks[kind] ??= {})[edgeKey(...edgeVerts(e))] = a.type === 'BOOLEAN' || kind !== 'crease' ? true : data[e]; };
  mark('sharp_edge', 'sharp'); mark('uv_seam', 'seam'); mark('crease_edge', 'crease');
  const flat = sharpFaces(part);
  const flats = flat ? flat.reduce((s, x) => s + x, 0) : 0;
  out.smooth = t.nf ? flats < t.nf : part.extra?.smooth ?? false;
  // A face shaded flat among smooth ones: its edges stop the shading.
  if (flats && flats < t.nf) for (let f = 0; f < t.nf; f++) if (flat[f]) for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) (marks.sharp ??= {})[edgeKey(...edgeVerts(t.cornerEdge[c]))] = true;
  if (Object.keys(marks).length) out.marks = marks;
  const mat = part.attrs.get('material_index');
  if (mat) { const data = adapt(part, mat.data, mat.type, mat.domain, 'FACE'); out.faceMat = Array.from(data, (x) => Math.max(0, x)); }
  const perCorner = (data, w, take) => faces.map((f, i) => f.map((_, k) => Array.from(data.subarray((t.faceStart[i] + k) * w, (t.faceStart[i] + k) * w + take))));
  if (part.attrs.has('custom_normal')) out.cornerNormals = perCorner(turnedUnit(cornerNormals(part)), 3, 3);
  const attributes = {};
  for (const [name, a] of part.attrs) {
    if (BUILT_IN.has(name) || name.startsWith('.') || a.anon) continue;
    if (a.as === 'FLOAT2' && a.domain === 'CORNER' && !out.uvs && (name === 'UVMap' || !part.attrs.has('UVMap'))) { out.uvs = perCorner(a.data, 3, 2); if (name === 'UVMap') continue; }
    if (name === (out.colorName ?? 'Color') && a.type === 'COLOR' && (a.domain === 'POINT' || name === 'Color')) { const data = adapt(part, a.data, 'COLOR', a.domain, 'POINT'); out.colors = Array.from({ length: t.nv }, (_, i) => (data[i * 4 + 3] === 1 ? Array.from(data.subarray(i * 4, i * 4 + 3)) : Array.from(data.subarray(i * 4, i * 4 + 4)))); if (a.domain === 'POINT') continue; }
    if (a.vg && a.domain === 'POINT' && a.type === 'VALUE') { const g = { name, w: {} }; for (let i = 0; i < t.nv; i++) if (a.data[i]) g.w[i] = a.data[i]; out.vgroups.push(g); continue; }
    let { data, domain } = a;
    if (domain === 'EDGE') data = toEdgeOrder(part, a);
    attributes[name] = { domain, type: a.as ?? APP_NAMES[a.type], values: listOf({ ...a, data }) };
  }
  if (Object.keys(attributes).length) out.attributes = attributes;
  return out;
}
/** Edge values in the order the document's meshes count their edges. */
function toEdgeOrder(part, a) {
  const t = part.topo; const seen = new Uint8Array(t.ne); const order = [];
  for (const e of t.cornerEdge) if (!seen[e]) { seen[e] = 1; order.push(e); }
  for (let e = 0; e < t.ne; e++) if (!seen[e]) order.push(e);
  return gather(a.data, WIDTH[a.type], Int32Array.from(order));
}

// ─────────────── moving
export function movePoints(data, m) {
  const out = new Float64Array(data.length);
  for (let i = 0; i < data.length; i += 3) { const [x, y, z] = [data[i], data[i + 1], data[i + 2]]; out[i] = m[0] * x + m[4] * y + m[8] * z + m[12]; out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]; }
  return out;
}
/** A part through a matrix. */
export function movePart(part, m) {
  if (part.kind === 'instances') { const t = positions(part); const out = new Float64Array(t.length); for (let i = 0; i < part.n; i++) out.set(matMul(m, t.subarray(i * 16, i * 16 + 16)), i * 16); return withAttr(part, 'instance_transform', attrOf('INSTANCE', 'MATRIX', out)); }
  if (part.kind === 'volume') return volumePart(part.grids.map((g) => ({ ...g, grid: g.grid.moved(m) })));
  if (part.kind === 'gp') return { ...withAttr(part, '.none', null), layers: part.layers.map((l) => ({ ...l, matrix: l.matrix ? matMul(m, l.matrix) : Array.from(m) })) };
  let out = part;
  for (const name of ['position', 'handle_left', 'handle_right']) { const a = part.attrs.get(name); if (a?.type === 'VECTOR') out = withAttr(out, name, { ...a, data: movePoints(a.data, m) }); }
  const custom = part.attrs.get('custom_normal');
  if (custom) { const inv = normalMatrix(m); const data = new Float64Array(custom.data.length); for (let i = 0; i < data.length / 3; i++) { const n = pointAt(custom.data, i); data.set(unit([inv[0] * n[0] + inv[3] * n[1] + inv[6] * n[2], inv[1] * n[0] + inv[4] * n[1] + inv[7] * n[2], inv[2] * n[0] + inv[5] * n[1] + inv[8] * n[2]]), i * 3); } out = withAttr(out, 'custom_normal', { ...custom, data }); }
  if (part.extra) out.extra = part.extra;
  return out;
}
/** Takes normals along with a matrix: its inverse turned over. */
export function normalMatrix(m) { const [a, b, c] = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]]; const s = dot(a, cross(b, c)) < 0 ? -1 : 1; return [...scale(cross(b, c), s), ...scale(cross(c, a), s), ...scale(cross(a, b), s)]; }
export const moveSet = (set, m) => { const out = { name: set.name }; if (set.gizmos) out.gizmos = set.gizmos.map((g) => ({ ...g, m: matMul(m, g.m) })); for (const k of PARTS) if (set[k]) out[k] = movePart(set[k], m); return out; };

/** Lowest and highest corner of points, or null. */
export function boundsOf(data) {
  if (!data?.length) return null;
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < data.length; i += 3) for (let k = 0; k < 3; k++) { const x = data[i + k]; if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; }
  return { min, max };
}
export { add, dist };
