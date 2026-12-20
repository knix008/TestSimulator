// Edit Mode operations on topology: extruding in every way, splitting and tearing, dissolving, collapsing, turning and connecting edges.
// Each works on the selection, changes the mesh in place, keeps UVs and edge marks, and leaves selected what it made.
import { edgeKey, edgeMap, faceNormal, filterFaces, removeVerts, selVSet, selectExactly, selectNone, selectedEdges, selectedFaces, setEdgeSelection, setFaceSelection, v3 } from './mesh.js';
import { angleNormals, copyMarks, faceKit, mixVert, splitFace, tidyEdges, weld } from './meshkit.js';
import { angleOf, edgesAt, faceKeys, keyEnds, selectElements } from './meshsel.js';

const pick = (mesh, what) => selectElements(mesh, what);
const runs = (face, a, b) => { const i = face.indexOf(a); return i >= 0 && face[(i + 1) % face.length] === b; };
/** An edge as a new wall on it runs: against the face that is there, so that the two agree. */
const against = (mesh, e) => (e.faces.length && runs(mesh.faces[e.faces.at(-1)], e.a, e.b) ? [e.b, e.a] : [e.a, e.b]);

// ─────────────── extrude

/**
 * Extrudes the selection in place: regions of faces as one piece, then edges without a face of the region, then lone vertices. A region that is a
 * whole piece by itself keeps its old faces, turned round, so that it closes. `dissolveOrtho`: where a wall would lie flat with the face next
 * to it, that face grows instead. Returns the new vertices.
 */
export function extrudeSelection(mesh, { flip = false, dissolveOrtho = false } = {}) {
  const faces = selectedFaces(mesh);
  const region = new Set(faces);
  const edges = edgeMap(mesh);
  const picked = selectedEdges(mesh);
  const sel = selVSet(mesh);
  const kit = faceKit(mesh);
  const dup = new Map();
  const dupOf = (v) => { if (!dup.has(v)) dup.set(v, kit.copy(v)); return dup.get(v); };
  const inside = (e) => e.faces.filter((f) => region.has(f)).length;
  const whole = faces.length > 0 && faces.every((f) => faceKeys(mesh.faces[f]).every((key) => inside(edges.get(key)) === edges.get(key).faces.length));
  const normals = dissolveOrtho ? new Map(faces.map((f) => [f, faceNormal(mesh, mesh.faces[f])])) : null;
  const walls = [];
  const grown = [];
  for (const f of faces) {
    const face = mesh.faces[f];
    for (let i = 0; i < face.length; i++) {
      const [a, b] = [face[i], face[(i + 1) % face.length]];
      const e = edges.get(edgeKey(a, b));
      if (inside(e) !== 1) continue;
      const beside = e.faces.find((g) => g !== f);
      if (dissolveOrtho && beside !== undefined && e.faces.length === 2 && Math.abs(v3.dot(normals.get(f), faceNormal(mesh, mesh.faces[beside]))) < 1e-4) grown.push([a, b, beside]);
      else walls.push([a, b, beside ?? f]);
    }
  }
  for (const v of new Set(faces.flatMap((f) => mesh.faces[f]))) dupOf(v);
  const tops = [];
  const old = faces.map((f) => [...mesh.faces[f]]);
  faces.forEach((f, n) => {
    if (whole) { tops.push(kit.add(old[n].map(dupOf), f)); kit.set(f, [...old[n]].reverse()); } else { kit.set(f, old[n].map(dupOf)); tops.push(f); }
  });
  const wall = (a, b, f) => kit.add(flip ? [dupOf(a), dupOf(b), b, a] : [a, b, dupOf(b), dupOf(a)], f);
  for (const [a, b, f] of walls) wall(a, b, f);
  const lone = picked.filter((e) => !e.faces.some((f) => region.has(f)));
  const marked = [];
  for (const e of lone) {
    const [a, b] = against(mesh, e);
    wall(a, b, e.faces[0] ?? null);
  }
  for (const v of sel) if (!dup.has(v)) (mesh.loose ??= []).push([v, dupOf(v)]);
  for (const [key, e] of edges) if (dup.has(e.a) && dup.has(e.b) && (inside(e) || lone.includes(e))) marked.push([key, edgeKey(dup.get(e.a), dup.get(e.b))]);
  for (const [from, to] of marked) copyMarks(mesh, from, to);
  if (grown.length) growFaces(mesh, kit, grown, dup);
  const made = [...dup.values()];
  const extra = lone.map((e) => edgeKey(dup.get(e.a), dup.get(e.b)));
  selectNone(mesh);
  const used = new Set(mesh.faces.flat());
  for (const [a, b] of mesh.loose ?? []) { used.add(a); used.add(b); }
  tidyEdges(mesh);
  if ((mesh.selMode ?? 'vert') === 'vert') mesh.selV = made;
  else if (mesh.selMode === 'edge') setEdgeSelection(mesh, [...tops.flatMap((f) => faceKeys(mesh.faces[f])), ...extra]);
  else if (tops.length) setFaceSelection(mesh, tops);
  else { mesh.selMode = 'vert'; mesh.selV = made; }
  removeVerts(mesh, (v) => dup.has(v) && !used.has(v));
  return mesh.selV;
}

/** Faces that take the place of a flat wall: they reach to the copies, and a corner left between two edges in line goes. */
function growFaces(mesh, kit, grown, dup) {
  const byFace = new Map();
  for (const [a, b, g] of grown) { if (!byFace.has(g)) byFace.set(g, []); byFace.get(g).push([a, b]); }
  for (const [g, list] of byFace) {
    const ring = [];
    const face = mesh.faces[g];
    face.forEach((v, i) => {
      const next = face[(i + 1) % face.length];
      ring.push(v);
      if (list.some(([a, b]) => a === next && b === v)) ring.push(dup.get(v), dup.get(next));
    });
    kit.set(g, ring);
  }
  dissolveTwoSided(mesh, [...new Set(grown.flatMap(([a, b]) => [a, b]))], null);
}

/** Every selected edge extruded on its own account, neighbours joined. */
export function extrudeEdges(mesh, { flip = false } = {}) {
  const picked = selectedEdges(mesh);
  if (!picked.length) return false;
  const kit = faceKit(mesh);
  const dup = new Map();
  const dupOf = (v) => { if (!dup.has(v)) dup.set(v, kit.copy(v)); return dup.get(v); };
  for (const e of picked) {
    const [a, b] = against(mesh, e);
    kit.add(flip ? [dupOf(a), dupOf(b), b, a] : [a, b, dupOf(b), dupOf(a)], e.faces[0] ?? null);
    copyMarks(mesh, edgeKey(a, b), edgeKey(dupOf(a), dupOf(b)));
  }
  tidyEdges(mesh);
  const made = picked.map((e) => edgeKey(dup.get(e.a), dup.get(e.b)));
  if (mesh.selMode === 'face') selectExactly(mesh, { edges: made }); else pick(mesh, { edges: made });
  return true;
}

/** Every selected vertex grows an edge. */
export function extrudeVerts(mesh) {
  const sel = [...selVSet(mesh)];
  if (!sel.length) return false;
  const kit = faceKit(mesh);
  const [edges, faces] = [selectedEdges(mesh).map((e) => edgeKey(e.a, e.b)), selectedFaces(mesh)];
  const made = sel.map((v) => { const w = kit.copy(v); (mesh.loose ??= []).push([v, w]); return w; });
  if (mesh.selMode === 'vert') { pick(mesh, { verts: made }); return true; }
  // The faces or edges they grew from stay chosen beside the new vertices, which are what moves.
  selectExactly(mesh, { verts: made, edges, faces, ends: false });
  return true;
  return true;
}

/** Every selected face extruded by itself. */
export function extrudeFacesAlone(mesh) {
  const faces = selectedFaces(mesh);
  if (!faces.length) return false;
  const kit = faceKit(mesh);
  for (const f of faces) {
    const face = mesh.faces[f];
    const ring = face.map((v) => kit.copy(v));
    kit.set(f, ring);
    face.forEach((v, i) => { const k = (i + 1) % face.length; kit.add([v, face[k], ring[k], ring[i]], f); copyMarks(mesh, edgeKey(v, face[k]), edgeKey(ring[i], ring[k])); });
  }
  pick(mesh, { faces });
  dropUnused(mesh, new Set(faces.flatMap((f) => kit.old.faces[f])));
  return true;
}

/** Of these vertices, those nothing uses any more go. */
export function dropUnused(mesh, verts) {
  const used = new Set(mesh.faces.flat());
  for (const [a, b] of mesh.loose ?? []) { used.add(a); used.add(b); }
  removeVerts(mesh, (v) => verts.has(v) && !used.has(v));
  return tidyEdges(mesh);
}

/** Moves the selected vertices. */
export const moveSelected = (mesh, d) => { for (const v of selVSet(mesh)) mesh.verts[v] = v3.add(mesh.verts[v], d); return mesh; };

/** Extrudes again and again, each copy moved on by `offset` times `scale`. */
export function extrudeRepeat(mesh, steps, offset, scale = 1) {
  if (!selVSet(mesh).size) return false;
  for (let i = 0; i < steps; i++) { extrudeSelection(mesh); moveSelected(mesh, v3.mul(offset, scale)); }
  return true;
}

/** Turns the selected open line round an axis while it climbs by the distance between its ends. */
export function screw(mesh, { steps = 9, turns = 1, center = [0, 0, 0], axis = [0, 0, 1], up = [0, 0, 1] }) {
  const edges = selectedEdges(mesh);
  const count = new Map();
  for (const e of edges) for (const v of [e.a, e.b]) count.set(v, (count.get(v) ?? 0) + 1);
  const ends = [...count].filter(([, n]) => n === 1).map(([v]) => v);
  if (ends.length !== 2) return false;
  const k = v3.norm(axis);
  if (!v3.len(k)) return false;
  let rise = v3.mul(v3.sub(mesh.verts[ends[0]], mesh.verts[ends[1]]), 1 / steps);
  if (v3.dot(rise, up) > 0) rise = v3.mul(rise, -1);
  const total = steps * turns;
  const kit = faceKit(mesh);
  const line = [...count.keys()];
  let ring = new Map(line.map((v) => [v, v]));
  const half = (Math.PI * 2 * turns) / total;
  for (let s = 1; s <= total; s++) {
    const [cos, sin] = [Math.cos(half * s), Math.sin(half * s)];
    const next = new Map(line.map((v) => {
      const r = v3.add(v3.sub(mesh.verts[v], center), v3.mul(rise, s));
      return [v, kit.copy(v, v3.add(center, v3.add(v3.add(v3.mul(r, cos), v3.mul(v3.cross(k, r), sin)), v3.mul(k, v3.dot(k, r) * (1 - cos)))))];
    }));
    for (const e of edges) {
      const f = e.faces.at(-1);
      const [a, b] = f !== undefined && runs(mesh.faces[f], e.a, e.b) ? [e.b, e.a] : [e.a, e.b];
      kit.add([ring.get(a), ring.get(b), next.get(b), next.get(a)], f ?? null);
    }
    ring = next;
  }
  tidyEdges(mesh);
  pick(mesh, { edges: edges.map((e) => edgeKey(ring.get(e.a), ring.get(e.b))), verts: mesh.selMode === 'vert' ? [...ring.values()] : [] });
  return true;
}

// ─────────────── taking apart

/** Cuts the selection loose: its faces, edges and vertices get corners of their own, the rest keeps the old ones. */
export function splitSelection(mesh) {
  const faces = selectedFaces(mesh);
  const region = new Set(faces);
  const sel = selVSet(mesh);
  const edges = edgeMap(mesh);
  if (!sel.size) return false;
  const kit = faceKit(mesh);
  const dup = new Map();
  const dupOf = (v) => { if (!dup.has(v)) dup.set(v, kit.copy(v)); return dup.get(v); };
  // Vertices used only by what is selected need no copy: nothing would be left of them.
  const outside = new Set();
  mesh.faces.forEach((face, f) => { if (!region.has(f)) for (const v of face) outside.add(v); });
  const picked = selectedEdges(mesh).filter((e) => !e.faces.some((f) => region.has(f)));
  const gone = new Set(picked.filter((e) => !e.faces.length).map((e) => edgeKey(e.a, e.b)));
  for (const [a, b] of mesh.loose ?? []) if (!gone.has(edgeKey(a, b))) { outside.add(a); outside.add(b); }
  const of = (v) => (outside.has(v) ? dupOf(v) : v);
  for (const f of faces) {
    const ring = mesh.faces[f].map(of);
    for (const key of faceKeys(mesh.faces[f])) { const [a, b] = keyEnds(key); copyMarks(mesh, key, edgeKey(of(a), of(b))); }
    kit.set(f, ring);
  }
  mesh.loose = (mesh.loose ?? []).filter(([a, b]) => !gone.has(edgeKey(a, b)));
  for (const e of picked) { mesh.loose.push([of(e.a), of(e.b)]); copyMarks(mesh, edgeKey(e.a, e.b), edgeKey(of(e.a), of(e.b))); }
  const covered = new Set([...faces.flatMap((f) => kit.old.faces[f]), ...picked.flatMap((e) => [e.a, e.b])]);
  const lone = [...sel].filter((v) => !covered.has(v));
  const all = [...covered, ...lone].map(of);
  void edges;
  tidyEdges(mesh);
  const what = mesh.selMode === 'face' ? { faces } : mesh.selMode === 'edge' ? { edges: [...faces.flatMap((f) => faceKeys(mesh.faces[f])), ...picked.map((e) => edgeKey(of(e.a), of(e.b)))] } : { verts: all };
  pick(mesh, what);
  return true;
}

/**
 * Opens the mesh along edges: every fan of faces that no longer hangs together at a vertex gets a vertex of its own. `keys`: the edges to
 * open; `corners`: vertices where every edge opens. Returns a map from new vertices to the ones they were copied from.
 */
export function splitAlong(mesh, keys, corners = new Set()) {
  const edges = edgeMap(mesh);
  const open = (key, v) => keys.has(key) || corners.has(v);
  const touched = new Set([...keys].flatMap(keyEnds));
  for (const v of corners) touched.add(v);
  const kit = faceKit(mesh);
  const around = new Map([...touched].map((v) => [v, []]));
  mesh.faces.forEach((face, f) => { for (const v of face) around.get(v)?.push(f); });
  const replace = new Map();
  const loose = edgesAt(mesh, edges);
  for (const v of touched) {
    const list = around.get(v);
    const parent = new Map(list.map((f) => [f, f]));
    const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
    for (const f of list) for (const key of faceKeys(mesh.faces[f])) {
      const e = edges.get(key);
      if ((e.a !== v && e.b !== v) || open(key, v)) continue;
      for (const g of e.faces) if (g !== f && parent.has(g)) parent.set(find(g), find(f));
    }
    const groups = new Map();
    for (const f of list) { const r = find(f); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(f); }
    const wires = loose[v].filter((key) => !edges.get(key).faces.length);
    const parts = [...groups.values(), ...(corners.has(v) ? wires.map((key) => ({ wire: key })) : [])];
    for (const part of parts.slice(1)) {
      const copy = kit.copy(v);
      if (part.wire) { const w = mesh.loose.find(([a, b]) => edgeKey(a, b) === part.wire); w[w.indexOf(v)] = copy; continue; }
      for (const f of part) { if (!replace.has(f)) replace.set(f, new Map()); replace.get(f).set(v, copy); }
    }
  }
  for (const [f, map] of replace) {
    const face = mesh.faces[f];
    const ring = face.map((v) => map.get(v) ?? v);
    face.forEach((v, i) => { const k = (i + 1) % face.length; copyMarks(mesh, edgeKey(v, face[k]), edgeKey(ring[i], ring[k])); });
    kit.set(f, ring);
  }
  tidyEdges(mesh);
  return kit.alias;
}

/** Splits the mesh at the selected edges, or around the selected vertices. */
export function edgeSplitSelected(mesh, type = 'EDGE') {
  const keys = selectedEdges(mesh).map((e) => edgeKey(e.a, e.b));
  const verts = [...selVSet(mesh)];
  const faces = selectedFaces(mesh);
  if (type === 'VERT' ? !verts.length : !keys.length) return false;
  const alias = splitAlong(mesh, new Set(type === 'VERT' ? [] : keys), new Set(type === 'VERT' ? verts : []));
  const from = (v) => { while (alias.has(v)) v = alias.get(v); return v; };
  const set = new Set(type === 'VERT' ? verts : keys.flatMap(keyEnds));
  const copies = mesh.verts.flatMap((_, v) => (set.has(from(v)) ? [v] : []));
  if (mesh.selMode === 'vert') pick(mesh, { verts: copies });
  else {
    const was = new Set(keys);
    const edges = [...edgeMap(mesh)].flatMap(([key, e]) => (was.has(edgeKey(from(e.a), from(e.b))) ? [key] : []));
    selectExactly(mesh, { verts: copies, edges, faces });
  }
  return true;
}

/**
 * Extends vertices: each selected vertex moves out along the edge nearest to `toward` (per vertex a direction, object space), leaving one behind
 * at its old place, and neighbours that went along the same face are joined. Returns the new vertices.
 */
export function extendVerts(mesh, toward) {
  const sel = [...selVSet(mesh)];
  if (!sel.length) return [];
  const edges = edgeMap(mesh);
  const around = edgesAt(mesh, edges);
  const chosen = new Set(sel);
  const made = new Map();
  for (const v of sel) {
    const d = v3.norm(toward(v));
    const list = around[v].map((key) => { const e = edges.get(key); return e.a === v ? e.b : e.a; }).filter((w) => !chosen.has(w));
    const best = list.map((w) => [w, v3.dot(v3.norm(v3.sub(mesh.verts[w], mesh.verts[v])), d)]).sort((p, q) => q[1] - p[1])[0];
    if (!best) continue;
    made.set(v, splitEdge(mesh, v, best[0], 0));
  }
  if (!made.size) return [];
  // Two that went over the same face get an edge between them.
  for (const e of edges.values()) {
    const [a, b] = [made.get(e.a), made.get(e.b)];
    if (a === undefined || b === undefined) continue;
    const f = mesh.faces.findIndex((face) => face.includes(a) && face.includes(b));
    if (f >= 0) connectInFace(mesh, f, a, b);
  }
  if (mesh.selMode === 'face') mesh.selMode = 'vert';
  pick(mesh, { verts: [...made.values()] });
  return [...made.values()];
}

// ─────────────── cutting edges and faces

/** A vertex on edge (a, b), `t` of the way from a to b, taken up by every face on it. */
export function splitEdge(mesh, a, b, t, position = null) {
  const v = mixVert(mesh, a, b, t, position);
  insertOnEdge(mesh, a, b, v, t);
  return v;
}
export function insertOnEdge(mesh, a, b, v, t) {
  const key = edgeKey(a, b);
  const kit = faceKit(mesh);
  mesh.faces.forEach((face, f) => {
    const i = face.findIndex((w, k) => edgeKey(w, face[(k + 1) % face.length]) === key);
    if (i < 0) return;
    const ring = [...face.slice(0, i + 1), v, ...face.slice(i + 1)];
    const k = face[i] === a ? t : 1 - t;
    const next = (i + 1) % face.length;
    const mix = face.map((_, j) => (j === i ? 1 - k : j === next ? k : 0));
    kit.set(f, ring, f, ring.map((_, j) => (j === i + 1 ? mix : j <= i ? j : j - 1)));
  });
  const at = (mesh.loose ?? []).findIndex(([p, q]) => edgeKey(p, q) === key);
  if (at >= 0) mesh.loose.splice(at, 1, [a, v], [v, b]);
  copyMarks(mesh, key, edgeKey(a, v), edgeKey(v, b));
  for (const kind of Object.keys(mesh.marks ?? {})) delete mesh.marks[kind][key];
}

/** Puts an edge between two corners of a face. Returns the new face, or null when they are neighbours already. */
export function connectInFace(mesh, f, a, b, kit = faceKit(mesh)) {
  const face = mesh.faces[f];
  const [i, j] = [face.indexOf(a), face.indexOf(b)].sort((p, q) => p - q);
  if (i < 0 || j - i < 2 || (i === 0 && j === face.length - 1)) return null;
  return splitFace(mesh, kit, f, [face.slice(i, j + 1), [...face.slice(j), ...face.slice(0, i + 1)]])[1];
}

/** Joins selected vertices that share a face. */
export function connectSelected(mesh) {
  const sel = selVSet(mesh);
  const keys = [];
  const count = mesh.faces.length;
  for (let f = 0; f < count; f++) {
    const on = mesh.faces[f].filter((v) => sel.has(v));
    if (on.length < 2) continue;
    const pairs = on.map((v, i) => [v, on[(i + 1) % on.length]]).slice(0, on.length > 2 ? on.length : 1);
    const pieces = [f];
    for (const [a, b] of pairs) {
      const at = pieces.find((g) => mesh.faces[g].includes(a) && mesh.faces[g].includes(b));
      const made = at === undefined ? null : connectInFace(mesh, at, a, b);
      if (made != null) { pieces.push(made); keys.push(edgeKey(a, b)); }
    }
  }
  if (!keys.length) return false;
  if ((mesh.selMode ?? 'vert') === 'vert') mesh.selF = []; else pick(mesh, { edges: keys });
  tidyEdges(mesh);
  return true;
}

/**
 * Joins the selected vertices in the order they were picked, cutting through the faces between: the cut lies in the plane through both vertices
 * and their mean normal. Returns whether anything was joined.
 */
export function connectPath(mesh) {
  const order = [...(mesh.selV ?? [])];
  if (order.length < 2) return false;
  let pairs = order.slice(1).map((v, i) => [order[i], v]);
  const joined = () => { const edges = edgeMap(mesh); return pairs.every(([a, b]) => edges.has(edgeKey(a, b))); };
  if (order.length > 2 && joined()) pairs = [[order.at(-1), order[0]]];
  const keys = [];
  for (const [a, b] of pairs) { const line = connectPair(mesh, a, b); if (line) for (let i = 1; i < line.length; i++) keys.push(edgeKey(line[i - 1], line[i])); }
  if (!keys.length) return false;
  tidyEdges(mesh);
  pick(mesh, mesh.selMode === 'vert' ? { verts: [...new Set([...keys.flatMap(keyEnds).filter((v) => !order.includes(v)), ...order])] } : { edges: keys });
  return true;
}

/** Cuts from one vertex to another over the surface. Returns the vertices along the cut, or null. */
export function connectPair(mesh, a, b) {
  const edges = edgeMap(mesh);
  if (edges.has(edgeKey(a, b))) return [a, b];
  const shared = mesh.faces.findIndex((face) => face.includes(a) && face.includes(b));
  if (shared >= 0) { connectInFace(mesh, shared, a, b); return [a, b]; }
  const normals = angleNormals(mesh);
  const along = v3.norm(v3.sub(mesh.verts[b], mesh.verts[a]));
  const [pa, pb] = [normals[a], normals[b]].map((n) => v3.norm(v3.cross(along, n)));
  const plane = v3.norm(v3.add(pa, v3.dot(pa, pb) < 0 ? v3.mul(pb, -1) : pb));
  if (!v3.len(plane)) return null;
  const side = mesh.verts.map((p) => { const d = v3.dot(v3.sub(p, mesh.verts[a]), plane); return Math.abs(d) < 1e-6 ? 0 : d; });
  side[a] = 0; side[b] = 0;
  const facesAt = new Map();
  mesh.faces.forEach((face, f) => { for (const v of face) { if (!facesAt.has(v)) facesAt.set(v, []); facesAt.get(v).push(f); } });
  // Places on the cut: a vertex in the plane, or a point where an edge crosses it. Neighbours share a face.
  const at = (id) => { if (typeof id === 'number') return mesh.verts[id]; const e = edges.get(id); return v3.lerp(mesh.verts[e.a], mesh.verts[e.b], side[e.a] / (side[e.a] - side[e.b])); };
  const facesOf = (id) => (typeof id === 'number' ? facesAt.get(id) ?? [] : edges.get(id).faces);
  const onFace = (f) => [...mesh.faces[f].filter((v) => side[v] === 0), ...faceKeys(mesh.faces[f]).filter((key) => { const e = edges.get(key); return side[e.a] * side[e.b] < 0; })];
  const dist = new Map([[a, 0]]);
  const before = new Map();
  const done = new Set();
  for (;;) {
    let x = null;
    for (const [id, d] of dist) if (!done.has(id) && (x === null || d < dist.get(x))) x = id;
    if (x === null) return null;
    if (x === b) break;
    done.add(x);
    for (const f of facesOf(x)) for (const y of onFace(f)) {
      if (y === x) continue;
      const d = dist.get(x) + v3.dist(at(x), at(y));
      if (d < (dist.get(y) ?? Infinity)) { dist.set(y, d); before.set(y, [x, f]); }
    }
  }
  const path = [b];
  while (path[0] !== a) path.unshift(before.get(path[0])[0]);
  const spots = path.map((id) => (typeof id === 'number' ? { v: id } : { e: edges.get(id), p: at(id), t: side[edges.get(id).a] / (side[edges.get(id).a] - side[edges.get(id).b]) }));
  const line = spots.map((s) => s.v ?? splitEdge(mesh, s.e.a, s.e.b, s.t, s.p));
  for (let i = 1; i < line.length; i++) {
    const f = mesh.faces.findIndex((face) => face.includes(line[i - 1]) && face.includes(line[i]));
    if (f >= 0) connectInFace(mesh, f, line[i - 1], line[i]);
  }
  return line;
}

// ─────────────── dissolving

/** Outline of a group of faces as one ring of [vertex, face, corner], or null when it has holes, or touches itself. */
function outlineOf(mesh, group, edges) {
  const inside = new Set(group);
  const next = new Map();
  for (const f of group) {
    const face = mesh.faces[f];
    for (let i = 0; i < face.length; i++) {
      const [a, b] = [face[i], face[(i + 1) % face.length]];
      if (edges.get(edgeKey(a, b)).faces.filter((g) => inside.has(g)).length !== 1) continue;
      if (next.has(a)) return null;
      next.set(a, [b, f, i]);
    }
  }
  if (next.size < 3) return null;
  const first = next.keys().next().value;
  const ring = [];
  for (let v = first, guard = 0; guard <= next.size; guard++) {
    const step = next.get(v);
    if (!step) return null;
    ring.push([v, step[1], step[2]]);
    [v] = step;
    if (v === first) break;
  }
  return ring.length === next.size ? ring : null;
}

/** Joins each group of faces into one. Returns { made, left, inner }: the joined faces, those that could not be joined, and the vertices inside. */
export function joinFaces(mesh, groups) {
  const edges = edgeMap(mesh);
  const kit = faceKit(mesh);
  const gone = new Set();
  const made = [];
  const inner = new Set();
  const left = [];
  for (const group of groups) {
    if (group.length < 2) continue;
    const ring = outlineOf(mesh, group, edges);
    if (!ring) { left.push(...group); continue; }
    const refs = ring.map(([, f, i]) => { const r = [f, i]; r.pair = true; return r; });
    const keep = new Set(ring.map(([v]) => v));
    for (const f of group) for (const v of mesh.faces[f]) if (!keep.has(v)) inner.add(v);
    kit.set(group[0], ring.map(([v]) => v), group[0], refs);
    for (const f of group.slice(1)) gone.add(f);
    made.push(group[0]);
  }
  const shift = [];
  let n = 0;
  mesh.faces.forEach((_, f) => { shift.push(n); if (!gone.has(f)) n++; });
  filterFaces(mesh, (f) => !gone.has(f));
  return { made: made.map((f) => shift[f]), inner, left: left.map((f) => shift[f]) };
}

const groupBy = (mesh, joins) => {
  const parent = new Map();
  const find = (x) => { let r = x; while (parent.get(r) !== r) r = parent.get(r); while (parent.get(x) !== r) { const n = parent.get(x); parent.set(x, r); x = n; } return r; };
  for (const [f, g] of joins) { if (!parent.has(f)) parent.set(f, f); if (!parent.has(g)) parent.set(g, g); parent.set(find(g), find(f)); }
  const out = new Map();
  for (const f of parent.keys()) { const r = find(f); if (!out.has(r)) out.set(r, []); out.get(r).push(f); }
  return [...out.values()].map((g) => g.sort((a, b) => a - b));
};

/** Vertices between exactly two edges leave their edges as one. `angle`: only where the two run on within it (null: always). Returns how many went. */
export function dissolveTwoSided(mesh, verts, angle = null) {
  const edges = edgeMap(mesh);
  const around = edgesAt(mesh, edges);
  const gone = new Set();
  for (const v of verts) {
    if (around[v].length !== 2) continue;
    const ends = around[v].map((key) => { const e = edges.get(key); return e.a === v ? e.b : e.a; });
    if (angle != null && angleOf(v3.norm(v3.sub(mesh.verts[v], mesh.verts[ends[0]])), v3.norm(v3.sub(mesh.verts[ends[1]], mesh.verts[v]))) > angle) continue;
    // A triangle would fall flat.
    if (around[v].some((key) => edges.get(key).faces.some((f) => mesh.faces[f].filter((w) => !gone.has(w)).length <= 3))) continue;
    gone.add(v);
  }
  return dropCorners(mesh, gone, around, edges);
}

function dropCorners(mesh, gone, around, edges) {
  if (!gone.size) return 0;
  const kit = faceKit(mesh);
  const bridges = [];
  // A chain of such vertices becomes one edge, with the marks they all had.
  const seen = new Set();
  for (const v of gone) {
    if (seen.has(v)) continue;
    const walk = (from) => { let [p, key] = [v, from]; for (;;) { const e = edges.get(key); p = e.a === p ? e.b : e.a; if (!gone.has(p) || p === v) return p; seen.add(p); key = around[p].find((k) => k !== key); } };
    seen.add(v);
    const [a, b] = around[v].map(walk);
    if (a !== v && b !== v && a !== b) bridges.push([a, b, around[v]]);
  }
  mesh.faces.forEach((face, f) => { if (face.some((v) => gone.has(v))) kit.set(f, face.filter((v) => !gone.has(v)), f); });
  for (const [a, b, keys] of bridges) {
    const key = edgeKey(a, b);
    if (keys.some((k) => !edges.get(k).faces.length)) (mesh.loose ??= []).push([a, b]);
    for (const kind of Object.keys(mesh.marks ?? {})) { const value = keys.map((k) => mesh.marks[kind][k]); if (value.every((x) => x !== undefined)) mesh.marks[kind][key] = value[0]; }
  }
  mesh.loose = (mesh.loose ?? []).filter(([a, b]) => !gone.has(a) && !gone.has(b));
  removeVerts(mesh, (v) => gone.has(v));
  tidyEdges(mesh);
  return gone.size;
}

/** Cuts off the corner of every face with more than three sides at these vertices, where neither neighbour is one, so that dissolving there keeps the rest. */
function splitCorners(mesh, verts) {
  const count = mesh.faces.length;
  for (let f = 0; f < count; f++) {
    for (const v of [...mesh.faces[f]]) {
      if (!verts.has(v)) continue;
      const face = mesh.faces[f];
      if (face.length <= 3) continue;
      const i = face.indexOf(v);
      const [p, n] = [face[(i + face.length - 1) % face.length], face[(i + 1) % face.length]];
      if (verts.has(p) || verts.has(n)) continue;
      // The face itself keeps the rest; the triangle at the corner is new.
      connectInFace(mesh, f, p, n);
      if (mesh.faces[f].includes(v)) { const g = mesh.faces.length - 1; if (g >= count) swapFaces(mesh, f, g); }
    }
  }
}
function swapFaces(mesh, f, g) {
  for (const name of ['faces', 'uvs', 'cornerNormals']) if (mesh[name]) [mesh[name][f], mesh[name][g]] = [mesh[name][g], mesh[name][f]];
  for (const layer of mesh.uvLayers ?? []) if (layer.uvs) [layer.uvs[f], layer.uvs[g]] = [layer.uvs[g], layer.uvs[f]];
}

/** Takes the selected vertices out and leaves one face where they were. `faceSplit`: only the triangles at them go into it. */
export function dissolveVertices(mesh, { faceSplit = false, tear = false } = {}) {
  const sel = selVSet(mesh);
  if (!sel.size) return false;
  let edges = edgeMap(mesh);
  const around = edgesAt(mesh, edges);
  const border = new Set(tear ? [...sel].filter((v) => around[v].some((key) => edges.get(key).faces.length === 1)) : []);
  if (faceSplit || tear) {
    splitCorners(mesh, new Set([...sel].filter((v) => (faceSplit || border.has(v)) && around[v].length > 2)));
    edges = edgeMap(mesh);
  }
  const at = edgesAt(mesh, edges);
  const joins = [];
  for (const v of sel) if (at[v].length > 2 && !border.has(v)) for (const key of at[v]) { const e = edges.get(key); if (e.faces.length === 2) joins.push(e.faces); }
  // With a border vertex torn out, its triangles simply go.
  const { inner } = joinFaces(mesh, groupBy(mesh, joins));
  const left = edgeMap(mesh);
  const now = edgesAt(mesh, left);
  const two = new Set([...sel].filter((v) => now[v].length === 2 && now[v].every((key) => left.get(key).faces.every((f) => mesh.faces[f].length > 3))));
  const rest = [...sel].filter((v) => !two.has(v) && !inner.has(v));
  // What is left of a triangle, or of a fan that could not be joined, goes with its vertex; the far edge stays.
  const gone = new Set(rest);
  if (gone.size) {
    const broken = mesh.faces.flatMap((face, f) => (face.some((v) => gone.has(v)) ? [f] : []));
    for (const f of broken) { if (mesh.faces[f].some((v) => border.has(v))) continue; const ring = mesh.faces[f].filter((v) => !sel.has(v)); for (let i = 0; i < ring.length - (ring.length === 2 ? 1 : 0); i++) (mesh.loose ??= []).push([ring[i], ring[(i + 1) % ring.length]]); }
    const set = new Set(broken);
    filterFaces(mesh, (f) => !set.has(f));
    mesh.loose = (mesh.loose ?? []).filter(([a, b]) => !gone.has(a) && !gone.has(b));
  }
  if (two.size) {
    const stay = mesh.verts.length;
    const marks = new Set([...gone, ...inner]);
    dropCorners(mesh, two, edgesAt(mesh, edgeMap(mesh)), edgeMap(mesh));
    if (mesh.verts.length === stay - two.size && marks.size) { const shift = (v) => v - [...two].filter((w) => w < v).length; removeVerts(mesh, (v) => [...marks].some((w) => shift(w) === v)); }
  } else removeVerts(mesh, (v) => gone.has(v) || inner.has(v));
  selectNone(mesh);
  tidyEdges(mesh);
  return true;
}

/** Joins the faces on either side of the selected edges. `useVerts`: vertices left between two edges go as well. `selectNear`: what lies next to it is selected then. */
export function dissolveEdgesOf(mesh, { useVerts = true, faceSplit = false, angle = null, selectNear = false } = {}) {
  const picked = selectedEdges(mesh).filter((e) => e.faces.length === 2 && e.faces[0] !== e.faces[1]);
  if (!picked.length) return false;
  const others = selectedEdges(mesh).filter((e) => e.faces.length !== 2).flatMap((e) => [e.a, e.b]);
  const mine = selectedEdges(mesh).map((e) => [mesh.verts[e.a], mesh.verts[e.b]]);
  const touching = new Set(picked.flatMap((e) => e.faces.flatMap((f) => mesh.faces[f])));
  const ends = new Set(picked.flatMap((e) => [e.a, e.b]));
  const chosen = new Set(picked.map((e) => edgeKey(e.a, e.b)));
  const was = edgeMap(mesh);
  const old = mesh.faces.slice();
  const around = edgesAt(mesh, was);
  const times = new Map();
  for (const e of picked) for (const v of [e.a, e.b]) times.set(v, (times.get(v) ?? 0) + 1);
  const through = new Set([...ends].filter((v) => around[v].length - times.get(v) === 2));
  if (faceSplit) splitCorners(mesh, through);
  const edges = edgeMap(mesh);
  const { inner } = joinFaces(mesh, groupBy(mesh, [...chosen].map((key) => edges.get(key).faces)));
  // A vertex that is still the corner of a face none of its edges left stays: the outline turns there.
  const corner = (v) => times.get(v) > 1 && [...new Set(around[v].flatMap((key) => was.get(key).faces))].some((f) => { const face = old[f]; const i = face.indexOf(v); return !chosen.has(edgeKey(v, face[(i + 1) % face.length])) && !chosen.has(edgeKey(v, face[(i + face.length - 1) % face.length])); });
  // Vertices go by their place in memory while numbers shift.
  const at = (list) => { const order = new Map(mesh.verts.map((p, v) => [p, v])); return list.map((p) => order.get(p)).filter((v) => v !== undefined); };
  const tag = [...ends].filter((v) => !inner.has(v) && around[v].length !== 2 && useVerts && !corner(v)).map((v) => mesh.verts[v]);
  const stay = [...ends, ...others].filter((v) => !inner.has(v)).map((v) => mesh.verts[v]);
  const near = [...touching].map((v) => mesh.verts[v]);
  removeVerts(mesh, (v) => inner.has(v));
  tidyEdges(mesh);
  dissolveTwoSided(mesh, at(tag), angle);
  selectNone(mesh);
  if (selectNear) { const set = new Set(at(near)); pick(mesh, mesh.selMode === 'edge' ? { edges: [...edgeMap(mesh)].flatMap(([key, e]) => (set.has(e.a) && set.has(e.b) ? [key] : [])) } : { verts: [...set] }); } else {
    const order = new Map(mesh.verts.map((p, v) => [p, v]));
    const left = edgeMap(mesh);
    const edges = mine.map(([p, q]) => edgeKey(order.get(p), order.get(q))).filter((key) => left.has(key));
    if (mesh.selMode === 'edge') selectExactly(mesh, { verts: at(stay), edges }); else mesh.selV = [...new Set(at(stay))];
  }
  return true;
}

/** Joins each connected piece of the selected faces. `useVerts`: its corners between two edges go as well. */
export function dissolveFacesOf(mesh, { useVerts = false } = {}) {
  const faces = new Set(selectedFaces(mesh));
  const joins = [];
  for (const e of edgeMap(mesh).values()) { const list = e.faces.filter((f) => faces.has(f)); if (list.length === 2 && e.faces.length === 2) joins.push(list); }
  if (!joins.length) return false;
  const alone = [...faces].filter((f) => !joins.some((j) => j.includes(f))).map((f) => mesh.faces[f]);
  const { made, inner, left } = joinFaces(mesh, groupBy(mesh, joins));
  const rings = [...made, ...left].map((f) => mesh.faces[f]);
  const refs = new Set([...rings, ...alone]);
  let keep = mesh.faces.flatMap((face, f) => (refs.has(face) ? [f] : []));
  removeVerts(mesh, (v) => inner.has(v));
  if (useVerts) dissolveTwoSided(mesh, [...new Set(keep.flatMap((f) => mesh.faces[f]))]);
  tidyEdges(mesh);
  keep = keep.filter((f) => mesh.faces[f]);
  pick(mesh, { faces: keep });
  return true;
}

/** Edges thinner than `distance` collapse, and corners that make a spike or lie on the far side go. */
export function dissolveDegenerate(mesh, distance = 1e-4) {
  const sel = selVSet(mesh);
  const before = [mesh.verts.length, mesh.faces.length];
  // A vertex that comes closer to a far edge of its face than that splits it there.
  for (let f = 0; f < mesh.faces.length; f++) {
    const face = mesh.faces[f];
    if (face.length < 3 || !face.every((v) => sel.has(v))) continue;
    let done = false;
    for (let i = 0; i < face.length && !done; i++) for (let k = 1; k < face.length - 1 && !done; k++) {
      const [p, a, b] = [mesh.verts[face[i]], face[(i + k) % face.length], face[(i + k + 1) % face.length]];
      const [A, B] = [mesh.verts[a], mesh.verts[b]];
      const d = v3.sub(B, A);
      const t = v3.dot(v3.sub(p, A), d) / (v3.dot(d, d) || 1);
      if (t <= 0 || t >= 1) continue;
      const at = v3.add(A, v3.mul(d, t));
      if (v3.dist(at, p) >= distance || v3.dist(at, A) < distance || v3.dist(at, B) < distance) continue;
      const v = splitEdge(mesh, a, b, t);
      connectInFace(mesh, f, face[i], v);
      sel.add(v);
      (mesh.selV ??= []).push(v);
      done = true;
    }
  }
  const parent = new Int32Array(mesh.verts.length).map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) x = parent[x]; return x; };
  for (const e of edgeMap(mesh).values()) if (sel.has(e.a) && sel.has(e.b) && v3.dist(mesh.verts[e.a], mesh.verts[e.b]) < distance) { const [a, b] = [find(e.a), find(e.b)]; if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); }
  const groups = new Map();
  parent.forEach((_, v) => { const r = find(v); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(v); });
  for (const [r, list] of groups) if (list.length > 1) { mesh.verts[r] = v3.mul(list.reduce((s, v) => v3.add(s, mesh.verts[v]), [0, 0, 0]), 1 / list.length); meanUVs(mesh, list); }
  weld(mesh, find);
  return before[0] !== mesh.verts.length || before[1] !== mesh.faces.length;
}

/** Edges without faces, vertices without edges and, on request, faces that touch no other, where selected. Returns the counts. */
export function deleteLoose(mesh, { verts = true, edges = true, faces = false } = {}) {
  const sel = selVSet(mesh);
  const out = { verts: 0, edges: 0, faces: 0 };
  const keep = new Set(mesh.verts.keys());
  if (faces) {
    const map = edgeMap(mesh);
    const chosen = new Set(selectedFaces(mesh));
    const gone = new Set(mesh.faces.flatMap((face, f) => (chosen.has(f) && faceKeys(face).every((key) => map.get(key).faces.length === 1) ? [f] : [])));
    out.faces = gone.size;
    if (gone.size) { for (const f of gone) for (const key of faceKeys(mesh.faces[f])) (mesh.loose ??= []).push(keyEnds(key)); filterFaces(mesh, (f) => !gone.has(f)); }
  }
  const freed = new Set();
  if (edges) { const left = (mesh.loose ?? []).filter(([a, b]) => { const go = sel.has(a) && sel.has(b); if (go) { freed.add(a); freed.add(b); } return !go; }); out.edges = (mesh.loose ?? []).length - left.length; mesh.loose = left; }
  // The ends of an edge that goes do so with it.
  if (verts || freed.size) {
    const used = new Set(mesh.faces.flat());
    for (const [a, b] of mesh.loose ?? []) { used.add(a); used.add(b); }
    for (const v of verts ? sel : freed) if (!used.has(v)) keep.delete(v);
    out.verts = mesh.verts.length - keep.size;
    removeVerts(mesh, (v) => !keep.has(v));
  }
  selectNone(mesh);
  tidyEdges(mesh);
  return out;
}

// ─────────────── edges

/** Every connected run of selected edges shrinks to the middle of its edges. */
export function collapseEdges(mesh) {
  const picked = selectedEdges(mesh);
  if (!picked.length) return false;
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  for (const e of picked) { for (const v of [e.a, e.b]) if (!parent.has(v)) parent.set(v, v); const [a, b] = [find(e.a), find(e.b)]; if (a !== b) parent.set(Math.max(a, b), Math.min(a, b)); }
  const groups = new Map();
  const middle = new Map();
  const uses = new Map();
  for (const e of picked) for (const v of [e.a, e.b]) uses.set(v, (uses.get(v) ?? 0) + 1);
  for (const v of parent.keys()) { const r = find(v); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(v); }
  for (const [r, list] of groups) {
    middle.set(r, list.reduce((s, v) => [v3.add(s[0], v3.mul(mesh.verts[v], uses.get(v))), s[1] + uses.get(v)], [[0, 0, 0], 0]));
    meanUVs(mesh, list);
  }
  for (const [r, [sum, n]] of middle) mesh.verts[r] = v3.mul(sum, 1 / n);
  const keep = [...groups.keys()].map((v) => mesh.verts[v]);
  weld(mesh, (v) => (parent.has(v) ? find(v) : v), { keepEdges: true });
  const at = new Map(mesh.verts.map((p, v) => [p, v]));
  selectNone(mesh);
  mesh.selV = keep.map((p) => at.get(p)).filter((v) => v !== undefined);
  return true;
}

/** Corners of these vertices that lie in one UV island meet in the middle of their box. */
function meanUVs(mesh, verts) {
  const set = new Set(verts);
  for (const uvs of [mesh.uvs, ...(mesh.uvLayers ?? []).map((l) => l.uvs)]) {
    if (!uvs) continue;
    const corners = [];
    mesh.faces.forEach((face, f) => { if (uvs[f]) face.forEach((v, i) => { if (set.has(v)) corners.push({ f, i, v, uv: uvs[f][i] }); }); });
    const parent = corners.map((_, i) => i);
    const find = (x) => { while (parent[x] !== x) x = parent[x]; return x; };
    for (let i = 0; i < corners.length; i++) for (let j = i + 1; j < corners.length; j++) {
      const [p, q] = [corners[i], corners[j]];
      if ((p.f === q.f && runsBeside(mesh.faces[p.f], p.i, q.i)) || (p.v === q.v && Math.abs(p.uv[0] - q.uv[0]) + Math.abs(p.uv[1] - q.uv[1]) < 1e-5)) parent[find(j)] = find(i);
    }
    const sums = new Map();
    corners.forEach((c, i) => { const r = find(i); const s = sums.get(r) ?? [[...c.uv], [...c.uv]]; c.uv.forEach((x, k) => { s[0][k] = Math.min(s[0][k], x); s[1][k] = Math.max(s[1][k], x); }); sums.set(r, s); });
    corners.forEach((c, i) => { const [low, high] = sums.get(find(i)); uvs[c.f] = uvs[c.f].map((uv, k) => (k === c.i ? low.map((x, j) => (x + high[j]) / 2) : uv)); });
  }
}
const runsBeside = (face, i, j) => (i + 1) % face.length === j || (j + 1) % face.length === i;

/** Turns each selected edge between two faces on by one corner. Faces: the edge between two selected ones. Returns how many turned. */
export function rotateEdges(mesh, ccw = false) {
  let list = selectedEdges(mesh).filter((e) => e.faces.length === 2);
  if (mesh.selMode === 'face') { const faces = new Set(mesh.selF); list = list.filter((e) => e.faces.every((f) => faces.has(f))); }
  const made = [];
  const kept = [];
  const used = new Set();
  const facesMade = [];
  for (const { a, b, faces: [f0, g0] } of list) {
    if (used.has(f0) || used.has(g0)) { kept.push(edgeKey(a, b)); continue; }
    const [f, g] = runs(mesh.faces[f0], a, b) ? [f0, g0] : [g0, f0];
    const [A, B] = [mesh.faces[f], mesh.faces[g]];
    if (!runs(A, a, b) || !runs(B, b, a)) continue;
    const from = (face, v) => { const i = face.indexOf(v); return [...face.slice(i), ...face.slice(0, i)]; };
    // The ring of both faces without the edge: from b round A to a, then round B back to b.
    const [p, q] = [from(A, b), from(B, a)];
    const ring = [...p, ...q.slice(1, -1)];
    const n = ring.length;
    const [ia, ib] = [p.length - 1, 0];
    const step = ccw ? 1 : n - 1;
    const [i, j] = [(ia + step) % n, (ib + step) % n];
    const key = edgeKey(ring[i], ring[j]);
    if (edgeMap(mesh).has(key)) { kept.push(edgeKey(a, b)); continue; }
    const refs = new Map(ring.map((v) => { const at = B.indexOf(v); const r = at >= 0 ? [g, at] : [f, A.indexOf(v)]; r.pair = true; return [v, r]; }));
    const turn = (s, e) => { const out = [ring[s]]; for (let k = s; k !== e;) { k = (k + 1) % n; out.push(ring[k]); } return out; };
    const kit = faceKit(mesh);
    const rings = [turn(i, j), turn(j, i)];
    // The face that has more of the old one stays it.
    const own = (r, face) => r.filter((v) => face.includes(v)).length;
    if (own(rings[0], A) + own(rings[1], B) < own(rings[1], A) + own(rings[0], B)) rings.reverse();
    kit.set(f, rings[0], f, rings[0].map((v) => refs.get(v)));
    kit.set(g, rings[1], g, rings[1].map((v) => refs.get(v)));
    copyMarks(mesh, edgeKey(a, b), key);
    used.add(f); used.add(g);
    facesMade.push(f, g);
    made.push(key);
  }
  if (!made.length) return 0;
  tidyEdges(mesh);
  if (mesh.selMode === 'face') setFaceSelection(mesh, facesMade);
  else pick(mesh, { edges: [...made, ...kept] });
  return made.length;
}

