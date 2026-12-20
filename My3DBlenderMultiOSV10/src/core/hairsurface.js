// Hair and the mesh it grows on: where each root stands (kept as a place on the UV map, `surface_uv_coordinate`), putting roots back on the surface,
// and hair out of the strands of a particle system and back.
import { Matrix4, Vector3 } from 'three';
import { worldMatrix } from './doc.js';
import { BEZIER, CATMULL, curveCount, newCurves } from './gn/curves.js';
import { attrOf, positions, withAttr, withAttrs } from './gn/geometry.js';
import { liveStrands, localStrands, makeEditable, storeStrands } from './hairedit.js';
import { hairData, partOf, pointData } from './haircurves.js';
import { cornerOffsets } from './attributes.js';
import { triTree } from './trimesh.js';

export const ROOT = 'surface_uv_coordinate';
export const uvNameOf = (mesh) => mesh?.uvLayers?.[mesh.uvActive ?? 0]?.name ?? 'UVMap';
/** The corners of a UV map by name: one list per face, or null. */
export const uvsNamed = (mesh, name) => (!name || name === uvNameOf(mesh) ? mesh.uvs : mesh.uvLayers?.find((l) => l.name === name)?.uvs) ?? null;

/** What a hair object grows on: { host, mesh, uvs, toHost, toHair }, or null. Roots stand on the mesh itself, before its modifiers. */
export function surfaceOf(doc, obj) {
  const host = doc.objects.find((o) => o.id === obj.data.surface && o.type === 'MESH'); if (!host?.data.faces.length) return null;
  const toHost = worldMatrix(doc, host).clone().invert().multiply(worldMatrix(doc, obj)); const mesh = host.data; const uvs = uvsNamed(mesh, obj.data.surfaceUVMap);
  return { host, mesh, uvs: uvs?.some((f) => f?.some(Boolean)) ? uvs : null, toHost, toHair: toHost.clone().invert() };
}
const moved = (m, p) => { const v = new Vector3(p[0], p[1], p[2]).applyMatrix4(m); return [v.x, v.y, v.z]; };
/** Faces as lists of corners, so that what is found there can be read from values of corners. */
const cornerFaces = (mesh) => { const start = cornerOffsets(mesh); return mesh.faces.map((f, i) => f.map((_, k) => start[i] + k)); };
const cornerValues = (mesh, uvs) => mesh.faces.flatMap((f, i) => f.map((_, k) => uvs[i]?.[k] ?? [0, 0]));
/** A finder of the nearest place of the surface: p (hair space) → { point, normal (hair space), uv }. */
export function surfaceFinder(s) {
  const corners = s.mesh.faces.flat(); const verts = corners.map((v) => moved(s.toHair, s.mesh.verts[v])); const tree = triTree(verts, cornerFaces(s.mesh)); if (!tree) return null;
  const flip = s.toHair.determinant() < 0 ? -1 : 1; const uv = s.uvs && cornerValues(s.mesh, s.uvs); const dress = (hit) => hit && ({ ...hit, normal: hit.normal.map((x) => x * flip), uv: uv && hit.weights ? [0, 1].map((k) => hit.verts.reduce((sum, c, i) => sum + uv[c][k] * hit.weights[i], 0)) : null });
  return { tree, closest: (p, reach) => dress(tree.closest(p, reach)), ray: (o, d, far) => { const hit = tree.ray(o, d, far); return hit && dress(tree.closest(hit.point)); } };
}
const shifted = (part, by) => {
  const cols = ['position', 'handle_left', 'handle_right'].filter((k) => part.attrs.has(k)).map((k) => { const a = part.attrs.get(k); const data = a.data.slice(); for (let c = 0; c < curveCount(part); c++) if (by[c]) for (let i = part.start[c]; i < part.start[c + 1]; i++) for (let q = 0; q < 3; q++) data[i * 3 + q] += by[c][q]; return [k, { ...a, data }]; });
  return withAttrs(part, cols);
};
const rootOf = (part, c) => Array.from(positions(part).subarray(part.start[c] * 3, part.start[c] * 3 + 3));
/** Moves every curve so that its root stands on the surface, at the nearest place. */
export function attachNearest(part, s) {
  const find = surfaceFinder(s); if (!find) return null; const n = curveCount(part); const uv = s.uvs ? new Float64Array(n * 3) : null; const by = [];
  for (let c = 0; c < n; c++) { if (part.start[c] === part.start[c + 1]) continue; const root = rootOf(part, c); const hit = find.closest(root); by[c] = hit.point.map((x, k) => x - root[k]); if (uv) uv.set(hit.uv, c * 3); }
  const out = shifted(part, by); return uv ? withAttr(out, ROOT, attrOf('CURVE', 'VECTOR', uv, 'FLOAT2')) : out;
}
/** Puts the roots back where their UV places are now. Returns { part, lost: curves whose place is no longer there }. */
export function attachAgain(part, s) {
  const spot = part.attrs.get(ROOT); if (!spot || !s.uvs) return null; const uv = cornerValues(s.mesh, s.uvs); const tree = triTree(uv.map((c) => [c[0], c[1], 0]), cornerFaces(s.mesh)); const corners = s.mesh.faces.flat(); const by = []; let lost = 0;
  for (let c = 0; c < curveCount(part); c++) {
    if (part.start[c] === part.start[c + 1]) continue; const hit = tree?.closest([spot.data[c * 3], spot.data[c * 3 + 1], 0], 1e-4); if (!hit) { lost++; continue; }
    const p = [0, 1, 2].map((k) => hit.verts.reduce((sum, q, i) => sum + s.mesh.verts[corners[q]][k] * hit.weights[i], 0)); const root = rootOf(part, c); by[c] = moved(s.toHair, p).map((x, k) => x - root[k]);
  }
  return { part: shifted(part, by), lost };
}

// ─────────────── particle hair
/** The data of a hair object out of a particle system: its strands in the space of the mesh it grows on. */
export function hairOfParticles(doc, obj, system) {
  const copy = { ...system, hair: system.hair ? structuredClone(system.hair) : null }; if (!copy.hair) makeEditable(doc, obj, copy); const list = localStrands(doc, obj, copy).filter(Boolean); if (!list.length) return null;
  const full = Math.max(0.0005, (system.size ?? 0.05) * 0.15); const [root, tip, shape] = [system.rootRadius ?? 1, system.tipRadius ?? 1, system.strandShape ?? 0]; // as strands are rendered
  const thick = (t) => full * (tip + (root - tip) * (1 - t) ** (shape < 0 ? 1 / (1 - shape) : 1 + shape * 2)); const data = hairData(list.map((points) => ({ points, radius: points.map((_, i) => thick(i / Math.max(1, points.length - 1))) })), { type: CATMULL, extra: { surface: obj.id } });
  const uvs = obj.data.uvs; if (uvs?.some((f) => f?.some(Boolean))) {
    data.surfaceUVMap = uvNameOf(obj.data);
    data.attributes[ROOT] = { domain: 'CURVE', type: 'FLOAT2', values: liveStrands(doc, obj, copy).map((s) => { const f = uvs[s.f]; return [0, 1].map((k) => [0, s.t + 1, s.t + 2].reduce((sum, c, i) => sum + (f?.[c]?.[k] ?? 0) * s.b[i], 0)); }) };
  }
  return data;
}
/** Strands for a particle system on `host` out of a hair object. */
export function strandsOfHair(doc, obj, host) {
  const part = partOf(obj); const m = worldMatrix(doc, host).clone().invert().multiply(worldMatrix(doc, obj)); const p = positions(part); const list = [];
  for (let c = 0; c < curveCount(part); c++) { const pts = []; for (let i = part.start[c]; i < part.start[c + 1]; i++) pts.push(moved(m, p.subarray(i * 3, i * 3 + 3))); if (pts.length > 1) list.push({ pts, w: Array(pts.length).fill(1) }); }
  return storeStrands(host.data, list);
}

// ─────────────── drawn strokes
/** A drawn spline of curveedit.js as hair. */
export function partOfSpline(s) {
  const n = s.points.length; const flat = (l) => attrOf('POINT', 'VECTOR', Float64Array.from(l.flatMap((p) => p.slice(0, 3)))); const radius = ['radius', attrOf('POINT', 'VALUE', Float64Array.from(s.radius ?? Array(n).fill(1)))]; const bez = s.kind === 'BEZIER' && s.handles;
  const kinds = ['FREE', 'AUTO', 'VECTOR', 'ALIGNED']; const kindOf = (k) => attrOf('POINT', 'INT', Int32Array.from({ length: n }, (_, i) => Math.max(0, kinds.indexOf(s.handleTypes?.[i]?.[k] ?? 'ALIGNED'))), 'INT8');
  return newCurves([n], s.points.flatMap((p) => p.slice(0, 3)), bez ? BEZIER : 1, { cyclic: [s.cyclic ? 1 : 0], attrs: [radius, ...(bez ? [['handle_left', flat(s.handles.map((h) => h[0]))], ['handle_right', flat(s.handles.map((h) => h[1]))], ['handle_type_left', kindOf(0)], ['handle_type_right', kindOf(1)]] : [])] });
}
export const turnPart = (part, m) => { const e = m instanceof Matrix4 ? m.elements : m; const cols = ['position', 'handle_left', 'handle_right'].filter((k) => part.attrs.has(k)).map((k) => { const a = part.attrs.get(k); const data = a.data.slice(); for (let i = 0; i < data.length; i += 3) { const [x, y, z] = [data[i], data[i + 1], data[i + 2]]; for (let q = 0; q < 3; q++) data[i + q] = e[q] * x + e[4 + q] * y + e[8 + q] * z + e[12 + q]; } return [k, { ...a, data }]; }); return withAttrs(part, cols); };

// ─────────────── to start from (quickops.js)
/** A ball of hair: `count` strands that leave a sphere of radius 1 and thin out. `next` gives random numbers. */
export function randomHair(next, count = 500, points = 8) {
  const list = [];
  for (let c = 0; c < count; c++) {
    const z = next() * 2 - 1; const a = next() * Math.PI * 2; const r = Math.sqrt(1 - z * z); const n = [r * Math.cos(a), r * Math.sin(a), z]; const bend = [0, 0, 0].map(() => (next() - 0.5) * 0.5);
    list.push({ points: Array.from({ length: points }, (_, i) => { const t = i / (points - 1); return n.map((x, k) => x * (1 + t) + bend[k] * t * t); }), radius: Array.from({ length: points }, (_, i) => 0.02 * (1 - i / (points - 1))) });
  }
  return hairData(list);
}
export const randomPoints = (next, count = 400) => pointData(Array.from({ length: count }, () => [0, 0, 0].map(() => next() * 2 - 1)), Array.from({ length: count }, () => next() * 0.05));
