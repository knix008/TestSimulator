// Values a mesh carries under a name. `mesh.attributes[name]` is either a list with one value per vertex, or
// { domain: 'POINT' | 'EDGE' | 'FACE' | 'CORNER' | …, type, values }. UV map, colours and vertex groups answer to their names too.
import { edgeMap, v3, vertexNormals } from './mesh.js';

/** Where each face's corners start in a list of all corners. */
export function cornerOffsets(mesh) {
  const out = new Int32Array(mesh.faces.length + 1);
  mesh.faces.forEach((f, i) => { out[i + 1] = out[i] + f.length; });
  return out;
}

/** A reader for a name: (face, corner, vertex) → number, or list of numbers; null when the mesh has no such name. */
export function attributeReader(mesh, name) {
  const a = mesh.attributes?.[name];
  if (a) {
    const values = Array.isArray(a) || ArrayBuffer.isView(a) ? a : a.values;
    const domain = a.domain ?? 'POINT';
    if (domain === 'FACE') return (f) => values[f];
    if (domain === 'CORNER') { const start = cornerOffsets(mesh); return (f, c) => values[start[f] + c]; }
    if (domain === 'EDGE') {
      // Seen at a corner: the mean of the two edges of this face that meet there.
      const index = new Map([...edgeMap(mesh).keys()].map((k, i) => [k, i]));
      const of = (x, y) => values[index.get(x < y ? `${x}_${y}` : `${y}_${x}`)] ?? 0;
      return (f, c) => { const face = mesh.faces[f]; const n = face.length; const [p, q] = [of(face[c], face[(c + 1) % n]), of(face[(c + n - 1) % n], face[c])]; return Array.isArray(p) ? p.map((x, k) => (x + (q[k] ?? 0)) / 2) : (Number(p) + Number(q)) / 2; };
    }
    return (f, c, v) => values[v];
  }
  if (name === 'UVMap' && mesh.uvs) return (f, c) => mesh.uvs[f]?.[c];
  if ((name === 'Color' || name === 'Col') && mesh.colors) return (f, c, v) => mesh.colors[v];
  if (name === 'position') return (f, c, v) => mesh.verts[v];
  if (name === 'material_index') return (f) => mesh.faceMat?.[f] ?? 0;
  const group = mesh.vgroups?.find((g) => g.name === name);
  if (group) return (f, c, v) => group.w[v] ?? 0;
  return null;
}

/** How far each vertex stands out: above a half on ridges, below in dents, spread over its neighbours. */
export function pointiness(mesh) {
  const normals = vertexNormals(mesh);
  const n = mesh.verts.length;
  const sum = Array.from({ length: n }, () => [0, 0, 0]);
  const count = new Uint32Array(n);
  const edges = [...edgeMap(mesh).values()];
  for (const { a, b } of edges) {
    const d = v3.norm(v3.sub(mesh.verts[b], mesh.verts[a]));
    for (let k = 0; k < 3; k++) { sum[a][k] += d[k]; sum[b][k] -= d[k]; }
    count[a]++; count[b]++;
  }
  const raw = Float32Array.from({ length: n }, (_, i) => (count[i] ? Math.acos(Math.max(-1, Math.min(1, v3.dot(normals[i], v3.mul(sum[i], 1 / count[i]))))) / Math.PI : 0));
  const out = Float32Array.from(raw);
  for (const { a, b } of edges) { out[a] += raw[b]; out[b] += raw[a]; }
  return out.map((x, i) => x / (count[i] + 1));
}

/** The connected piece each vertex belongs to: numbers from 0. */
export function islandOf(mesh) {
  const up = Int32Array.from({ length: mesh.verts.length }, (_, i) => i);
  const find = (x) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
  for (const face of mesh.faces) for (let i = 1; i < face.length; i++) up[find(face[i])] = find(face[0]);
  for (const [a, b] of mesh.loose ?? []) up[find(a)] = find(b);
  const ids = new Map();
  return Int32Array.from(up, (_, i) => { const r = find(i); if (!ids.has(r)) ids.set(r, ids.size); return ids.get(r); });
}
