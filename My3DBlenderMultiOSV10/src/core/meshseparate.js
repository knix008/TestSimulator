// Taking a mesh apart into objects: what is selected, a part for each material, or a part for each piece that hangs together.
import { addObject } from './doc.js';
import { cloneMesh, edgeMap, selectAll } from './mesh.js';
import { deleteSelection } from './meshops.js';

/** Keeps the vertices `keep` says yes to, and what lies wholly on them. */
function keepVerts(mesh, keep) {
  selectAll(mesh, false);
  mesh.selMode = 'vert';
  mesh.selV = mesh.verts.flatMap((_, v) => (keep(v) ? [] : [v]));
  if (mesh.selV.length) deleteSelection(mesh, 'VERT');
  mesh.selV = [];
}
function keepFaces(mesh, keep) {
  selectAll(mesh, false);
  mesh.selMode = 'face';
  mesh.selF = mesh.faces.flatMap((_, f) => (keep(f) ? [] : [f]));
  if (mesh.selF.length) deleteSelection(mesh, 'FACE');
  const used = new Set([...mesh.faces, ...(mesh.loose ?? [])].flat());
  if (used.size < mesh.verts.length) keepVerts(mesh, (v) => used.has(v));
  selectAll(mesh, false);
}

/** For each vertex, the number of the piece it belongs to. */
export function pieces(mesh) {
  const up = mesh.verts.map((_, v) => v);
  const root = (v) => { while (up[v] !== v) { up[v] = up[up[v]]; v = up[v]; } return v; };
  for (const { a, b } of edgeMap(mesh).values()) up[Math.max(root(a), root(b))] = Math.min(root(a), root(b));
  const numbers = new Map();
  return up.map((_, v) => { const r = root(v); if (!numbers.has(r)) numbers.set(r, numbers.size); return numbers.get(r); });
}

/** Splits `obj` by material or by loose pieces; the first part stays with it. Returns the new objects. */
export function separateBy(doc, obj, type) {
  const mesh = obj.data;
  const of = type === 'LOOSE' ? pieces(mesh) : mesh.faces.map((_, f) => mesh.faceMat?.[f] ?? 0);
  const groups = [...new Set(of)].sort((a, b) => a - b);
  if (groups.length < 2) return [];
  const cut = (data, group) => { if (type === 'LOOSE') keepVerts(data, (v) => of[v] === group); else keepFaces(data, (f) => of[f] === group); };
  const own = (o, group) => { if (type === 'MATERIAL') { o.materials = o.materials?.[group] == null ? [] : [o.materials[group]]; o.data.faceMat = null; } };
  const { id, name, ...rest } = obj;
  const made = groups.slice(1).map((group) => {
    const data = cloneMesh(mesh);
    cut(data, group);
    const added = addObject(doc, { ...structuredClone({ ...rest, data: null }), data, name });
    own(added, group);
    return added;
  });
  cut(mesh, groups[0]);
  own(obj, groups[0]);
  return made;
}
