// Hidden parts of a mesh, shared by Edit Mode and the paint and sculpt modes. They are left out of selecting, editing and drawing there, and
// still render. All three lists are absent when nothing is hidden:
//   mesh.hideV  hidden vertex numbers, ascending
//   mesh.hideF  hidden face numbers, ascending
//   mesh.hideE  keys ('a_b', a < b) of edges hidden on their own, while both their ends show
// removeVerts and filterFaces in mesh.js renumber them.
import { edgeKey, edgeMap, filterFaces } from './mesh.js';

export const hasHidden = (mesh) => Boolean(mesh.hideV?.length || mesh.hideF?.length || mesh.hideE?.length);
export const hiddenVerts = (mesh) => new Set(mesh.hideV ?? []);
export const hiddenFaces = (mesh) => new Set(mesh.hideF ?? []);

/** Keys of every edge that does not show: hidden on its own, or at a hidden vertex. */
export function hiddenEdges(mesh, edges = null) {
  const out = new Set(mesh.hideE ?? []);
  if (!mesh.hideV?.length) return out;
  const verts = hiddenVerts(mesh);
  for (const [key, e] of edges ?? edgeMap(mesh)) if (verts.has(e.a) || verts.has(e.b)) out.add(key);
  return out;
}

/** Stores the three lists (any iterables); an empty one is removed. Edges at a hidden vertex are implied and not stored. */
export function setHidden(mesh, { verts = mesh.hideV ?? [], faces = mesh.hideF ?? [], edges = mesh.hideE ?? [] }) {
  const gone = new Set(verts);
  const put = (key, list) => { if (list.length) mesh[key] = list; else delete mesh[key]; };
  put('hideV', [...gone].sort((a, b) => a - b));
  put('hideF', [...new Set(faces)].sort((a, b) => a - b));
  put('hideE', [...new Set(edges)].filter((key) => !key.split('_').some((i) => gone.has(Number(i)))).sort());
  return mesh;
}

/** Takes what is hidden out of the selection. */
export function deselectHidden(mesh) {
  if (!hasHidden(mesh)) return mesh;
  const [verts, faces, edges] = [hiddenVerts(mesh), hiddenFaces(mesh), hiddenEdges(mesh)];
  mesh.selV = (mesh.selV ?? []).filter((i) => !verts.has(i));
  mesh.selF = (mesh.selF ?? []).filter((f) => !faces.has(f));
  if (mesh.selE) mesh.selE = mesh.selE.filter((key) => !edges.has(key));
  return mesh;
}

/**
 * Hides vertices, edges (keys) and faces on top of what is hidden already. A hidden vertex or edge takes the edges and faces on it along; an edge goes
 * once all its faces are hidden, and a vertex once all its edges are. What was hidden leaves the selection.
 */
export function hideElements(mesh, { verts = [], edges = [], faces = [] }) {
  const map = edgeMap(mesh);
  const [V, F, E] = [hiddenVerts(mesh), hiddenFaces(mesh), hiddenEdges(mesh, map)];
  const around = mesh.verts.map(() => []);
  for (const [key, e] of map) { around[e.a].push(key); around[e.b].push(key); }
  const closeVert = (i) => { if (around[i].length && around[i].every((key) => E.has(key))) V.add(i); };
  for (const i of verts) {
    V.add(i);
    for (const key of around[i]) { E.add(key); for (const f of map.get(key).faces) F.add(f); }
  }
  for (const key of edges) {
    const e = map.get(key);
    if (!e) continue;
    E.add(key);
    for (const f of e.faces) F.add(f);
  }
  for (const key of edges) { const e = map.get(key); if (e) { closeVert(e.a); closeVert(e.b); } }
  for (const f of faces) F.add(f);
  const loop = (f) => mesh.faces[f].map((v, i) => edgeKey(v, mesh.faces[f][(i + 1) % mesh.faces[f].length]));
  for (const f of faces) for (const key of loop(f)) if (map.get(key).faces.every((g) => F.has(g))) E.add(key);
  for (const f of faces) mesh.faces[f].forEach(closeVert);
  setHidden(mesh, { verts: V, faces: F, edges: E });
  return deselectHidden(mesh);
}

/** Everything shows again. Returns what had been hidden: { verts, edges, faces } (edges as keys). */
export function revealElements(mesh) {
  const was = { verts: [...hiddenVerts(mesh)], edges: [...hiddenEdges(mesh)], faces: [...hiddenFaces(mesh)] };
  setHidden(mesh, { verts: [], faces: [], edges: [] });
  return was;
}

const AWAY = 1 << 20;
/**
 * What Edit Mode shows of an object: `evaluate(object)` with the faces left out that came from hidden ones. Every modifier hands a face's material
 * on to what it makes of it, so a number far beyond the materials tells which faces were hidden.
 */
export function evaluateShown(obj, evaluate) {
  const { data } = obj;
  if (!data?.hideF?.length) return evaluate(obj);
  const gone = hiddenFaces(data);
  const mesh = evaluate({ ...obj, data: { ...data, faceMat: data.faces.map((_, f) => (data.faceMat?.[f] ?? 0) + (gone.has(f) ? AWAY : 0)) } });
  const marks = mesh?.faceMat;
  return marks?.length ? filterFaces({ ...mesh, uvLayers: mesh.uvLayers?.map((l) => ({ ...l })) }, (f) => !(marks[f] >= AWAY)) : mesh;
}
