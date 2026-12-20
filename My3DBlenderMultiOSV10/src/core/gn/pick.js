// Parts with some of their elements left out, repeated or put in another order.
import { attrOf, carry, curvesPart, domainSize, groups, instancesPart, pickIndex, pointsPart, positions, range, startsOf, Topo } from './geometry.js';
import { gather } from './types.js';

/** A mesh of the vertices, edges and faces listed (old numbers, in their new order). What they need has to be among them. */
export function pickMesh(mesh, verts, edges, faces) {
  const t = mesh.topo;
  const newV = new Int32Array(t.nv).fill(-1); for (let i = 0; i < verts.length; i++) newV[verts[i]] = i;
  const newE = new Int32Array(t.ne).fill(-1); for (let i = 0; i < edges.length; i++) newE[edges[i]] = i;
  const faceStart = startsOf(Array.from(faces, (f) => t.faceStart[f + 1] - t.faceStart[f]));
  const corners = new Int32Array(faceStart[faces.length]);
  for (let i = 0; i < faces.length; i++) for (let c = t.faceStart[faces[i]], k = faceStart[i]; c < t.faceStart[faces[i] + 1]; c++, k++) corners[k] = c;
  const ends = new Int32Array(edges.length * 2); for (let i = 0; i < edges.length; i++) { ends[i * 2] = newV[t.edges[edges[i] * 2]]; ends[i * 2 + 1] = newV[t.edges[edges[i] * 2 + 1]]; }
  const topo = new Topo(verts.length, ends, faceStart, corners.map((c) => newV[t.cornerVert[c]]), corners.map((c) => newE[t.cornerEdge[c]]));
  return { kind: 'mesh', topo, attrs: carry(mesh.attrs, { POINT: verts, EDGE: edges, FACE: faces, CORNER: corners }), materials: mesh.materials, extra: null };
}
/** A mesh without what a flag per element of `domain` does not keep. mode: ALL, EDGE_FACE (vertices stay), ONLY_FACE (edges too). */
export function keepMesh(mesh, keep, domain, mode = 'ALL') {
  const t = mesh.topo; const cf = t.cornerFace;
  const [v, e, f] = [new Uint8Array(t.nv), new Uint8Array(t.ne), new Uint8Array(t.nf)];
  const facesBy = (index, flags) => { f.fill(1); for (let c = 0; c < t.nc; c++) if (!flags[index[c]]) f[cf[c]] = 0; };
  if (domain === 'POINT') { v.set(keep); for (let i = 0; i < t.ne; i++) e[i] = keep[t.edges[i * 2]] && keep[t.edges[i * 2 + 1]] ? 1 : 0; facesBy(t.cornerVert, keep); } else if (domain === 'EDGE') { e.set(keep); for (let i = 0; i < t.ne; i++) if (keep[i]) { v[t.edges[i * 2]] = 1; v[t.edges[i * 2 + 1]] = 1; } facesBy(t.cornerEdge, keep); } else { f.set(keep); for (let c = 0; c < t.nc; c++) if (keep[cf[c]]) { v[t.cornerVert[c]] = 1; e[t.cornerEdge[c]] = 1; } }
  if (mode !== 'ALL') v.fill(1);
  if (mode === 'ONLY_FACE') e.fill(1);
  return pickMesh(mesh, pickIndex(v), pickIndex(e), pickIndex(f));
}
/** Curves listed, whole. */
export function pickCurves(part, list) {
  const start = startsOf(Array.from(list, (c) => part.start[c + 1] - part.start[c])); const points = new Int32Array(start[list.length]);
  for (let i = 0; i < list.length; i++) for (let p = part.start[list[i]], k = start[i]; p < part.start[list[i] + 1]; p++, k++) points[k] = p;
  return withPoints(part, start, carry(part.attrs, { POINT: points, CURVE: Int32Array.from(list) }));
}
const withPoints = (part, start, attrs) => curvesPart(start, attrs.get('position').data, { attrs, materials: part.materials });
/** Points kept by a flag each; a curve left with none goes. */
export function keepCurvePoints(part, keep) {
  const counts = []; const curves = []; const points = pickIndex(keep);
  for (let c = 0; c < part.start.length - 1; c++) { let n = 0; for (let i = part.start[c]; i < part.start[c + 1]; i++) if (keep[i]) n++; if (n) { counts.push(n); curves.push(c); } }
  return withPoints(part, startsOf(counts), carry(part.attrs, { POINT: points, CURVE: Int32Array.from(curves) }));
}
export const pickPoints = (part, list) => pointsPart(list.length, carry(part.attrs, { POINT: list }), part.materials);
export const pickInstances = (part, list) => { const attrs = carry(part.attrs, { INSTANCE: list }); return instancesPart(part.refs, gather(part.handles, 1, list), attrs.get('instance_transform').data, attrs); };
export const pickLayers = (part, list) => ({ kind: 'gp', layers: Array.from(list, (i) => part.layers[i]), attrs: carry(part.attrs, { LAYER: list }), materials: part.materials, depth: part.depth });

/** A part without what the flags of `domain` do not keep, or null when that domain is not one of its. Nothing left: undefined. */
export function keepPart(part, keep, domain, mode) {
  const some = keep.some((x) => x);
  if (part.kind === 'mesh') { if (!['POINT', 'EDGE', 'FACE'].includes(domain)) return null; return some || mode !== 'ALL' ? keepMesh(part, keep, domain, mode) : undefined; }
  if (part.kind === 'curves') { if (domain !== 'POINT' && domain !== 'CURVE') return null; return !some ? undefined : domain === 'CURVE' ? pickCurves(part, pickIndex(keep)) : keepCurvePoints(part, keep); }
  if (part.kind === 'points') return domain !== 'POINT' ? null : some ? pickPoints(part, pickIndex(keep)) : undefined;
  if (part.kind === 'instances') return domain !== 'INSTANCE' ? null : some ? pickInstances(part, pickIndex(keep)) : undefined;
  if (part.kind === 'gp') return domain !== 'LAYER' ? null : some ? pickLayers(part, pickIndex(keep)) : undefined;
  return null;
}
/** One element by itself: a face with its corners in order, an edge with its ends, a point, a curve, an instance or a layer. */
export function elementOf(part, domain, i) {
  const one = Int32Array.of(i);
  if (part.kind === 'curves') { if (domain === 'CURVE') return pickCurves(part, one); let c = 0; while (part.start[c + 1] <= i) c++; return withPoints(part, Int32Array.of(0, 1), carry(part.attrs, { POINT: one, CURVE: Int32Array.of(c) })); }
  if (part.kind === 'points') return pickPoints(part, one);
  if (part.kind === 'instances') return pickInstances(part, one);
  if (part.kind === 'gp') return pickLayers(part, one);
  const t = part.topo; const none = new Int32Array(0); const a = domain === 'FACE' ? t.faceStart[i] : 0; const n = domain === 'FACE' ? t.faceStart[i + 1] - a : 0; const corners = range(n).map((k) => a + k);
  const verts = domain === 'POINT' ? one : domain === 'EDGE' ? t.edges.slice(i * 2, i * 2 + 2) : t.cornerVert.slice(a, a + n); const edges = domain === 'POINT' ? none : domain === 'EDGE' ? one : t.cornerEdge.slice(a, a + n);
  const ends = domain === 'POINT' ? none : domain === 'EDGE' ? Int32Array.of(0, 1) : Int32Array.from({ length: n * 2 }, (_, k) => (k & 1 ? ((k >> 1) + 1) % n : k >> 1));
  const topo = new Topo(verts.length, ends, domain === 'FACE' ? Int32Array.of(0, n) : new Int32Array(1), range(n), range(n));
  return { kind: 'mesh', topo, attrs: carry(part.attrs, { POINT: verts, EDGE: edges, FACE: domain === 'FACE' ? one : none, CORNER: corners }), materials: part.materials, extra: null };
}
export { attrOf, domainSize, groups, positions, range };
