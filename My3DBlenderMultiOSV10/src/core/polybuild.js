// Building a mesh by hand, polygon by polygon: each step works on what the pointer is over. `spot`: { vert, edge (its key), face, at (a point) }.
import { addVert, edgeKey, edgeMap, filterFaces, removeVerts, v3 } from './mesh.js';
import { dissolveTwoSided, joinFaces, splitEdge } from './meshedit.js';
import { faceKit, tidyEdges } from './meshkit.js';
import { edgesAt, keyEnds, selectElements } from './meshsel.js';

const pickVert = (mesh, v) => { if (mesh.selMode === 'face') mesh.selMode = 'vert'; selectElements(mesh, { verts: [v] }); };
const pickEdge = (mesh, key) => { if (mesh.selMode === 'face') mesh.selMode = 'edge'; selectElements(mesh, { verts: keyEnds(key), edges: [key] }); };

/** Selects what is under the pointer. */
export function take(mesh, { vert, edge, face }) {
  if (vert >= 0) pickVert(mesh, vert);
  else if (edge) pickEdge(mesh, edge);
  else if (face >= 0) selectElements(mesh, { verts: mesh.faces[face], edges: mesh.faces[face].map((v, i, f) => edgeKey(v, f[(i + 1) % f.length])), faces: mesh.selMode === 'face' ? [face] : [] });
  else return false;
  return true;
}

/** The corner ring of a new face that agrees with the neighbour across one of its edges. */
function turned(mesh, ring) {
  const edges = edgeMap(mesh);
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    const f = edges.get(edgeKey(a, b))?.faces[0];
    if (f === undefined) continue;
    const face = mesh.faces[f];
    return { ring: face[(face.indexOf(a) + 1) % face.length] === b ? [...ring].reverse() : ring, like: f };
  }
  return { ring, like: null };
}

/**
 * Over an edge: a triangle from it to the point (with `quads` joined with the triangle behind, when that is one made before). Over a vertex on a
 * border: a quad over the corner it makes. Elsewhere: a vertex on its own. The new vertex is selected.
 */
export function faceAt(mesh, { vert, edge, at }, quads = true) {
  if (edge && !(vert >= 0)) {
    if (!at) return false;
    const [a, b] = keyEnds(edge);
    const behind = edgeMap(mesh).get(edge)?.faces ?? [];
    const v = addVert(mesh, [...at], a);
    const { ring, like } = turned(mesh, [a, b, v]);
    const f = faceKit(mesh).add(ring, like);
    tidyEdges(mesh);
    if (quads && behind.length === 1 && mesh.faces[behind[0]].length === 3) joinFaces(mesh, [[behind[0], f]]);
    pickVert(mesh, v);
    return true;
  }
  if (vert >= 0) {
    const edges = edgeMap(mesh);
    const open = edgesAt(mesh, edges)[vert].filter((key) => edges.get(key).faces.length < 2);
    if (open.length !== 2 || !at) { pickVert(mesh, vert); return true; }
    const [p, q] = open.map((key) => keyEnds(key).find((x) => x !== vert));
    const v = addVert(mesh, [...at], vert);
    const { ring, like } = turned(mesh, [p, vert, q, v]);
    faceKit(mesh).add(ring, like);
    tidyEdges(mesh);
    pickVert(mesh, v);
    return true;
  }
  if (!at) return false;
  pickVert(mesh, addVert(mesh, [...at]));
  return true;
}

/** A vertex on the edge where the pointer is. */
export function splitAt(mesh, { vert, edge, at }) {
  if (vert >= 0) { pickVert(mesh, vert); return true; }
  if (!edge) return false;
  const [a, b] = keyEnds(edge);
  const d = v3.sub(mesh.verts[b], mesh.verts[a]);
  const t = at ? Math.max(0.001, Math.min(0.999, v3.dot(v3.sub(at, mesh.verts[a]), d) / (v3.dot(d, d) || 1))) : 0.5;
  pickVert(mesh, splitEdge(mesh, a, b, t));
  return true;
}

/** Takes an edge or a vertex out and joins what it parted. */
export function dissolveAt(mesh, { vert, edge }) {
  const edges = edgeMap(mesh);
  if (vert >= 0) {
    const around = edgesAt(mesh, edges)[vert];
    if (around.length === 2) { dissolveTwoSided(mesh, new Set([vert])); selectElements(mesh, {}); return true; }
    const faces = [...new Set(around.flatMap((key) => edges.get(key).faces))];
    if (!faces.length || around.some((key) => edges.get(key).faces.length !== 2)) return false;
    joinFaces(mesh, [faces]);
    removeVerts(mesh, (v) => v === vert && !mesh.faces.some((face) => face.includes(v)));
    selectElements(mesh, {});
    return true;
  }
  if (!edge || edges.get(edge)?.faces.length !== 2) return false;
  joinFaces(mesh, [edges.get(edge).faces]);
  selectElements(mesh, {});
  return true;
}

/** Removes the vertex with its faces, the faces on the edge, or the face under the pointer. */
export function deleteAt(mesh, { vert, edge, face }) {
  const gone = vert >= 0 ? mesh.faces.flatMap((ring, f) => (ring.includes(vert) ? [f] : [])) : edge ? edgeMap(mesh).get(edge)?.faces ?? [] : face >= 0 ? [face] : null;
  if (!gone) return false;
  const was = new Set(gone.flatMap((f) => mesh.faces[f]));
  const set = new Set(gone);
  filterFaces(mesh, (f) => !set.has(f));
  if (vert >= 0) mesh.loose = (mesh.loose ?? []).filter(([a, b]) => a !== vert && b !== vert);
  if (edge) mesh.loose = (mesh.loose ?? []).filter(([a, b]) => edgeKey(a, b) !== edge);
  const left = new Set([...mesh.faces.flat(), ...(mesh.loose ?? []).flat()]);
  removeVerts(mesh, (v) => v === vert || (was.has(v) && !left.has(v)));
  tidyEdges(mesh);
  selectElements(mesh, {});
  return true;
}
