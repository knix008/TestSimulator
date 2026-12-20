// What the Edit Mode operators share: building faces that keep their UVs and other corner values, carrying named attributes through a change of
// topology, and taking the numbers of vertices and faces apart and together again.
import { addFace, addVert, compact, edgeKey, edgeMap, faceArea, faceNormal, filterFaces, removeVerts, v3 } from './mesh.js';

/** How much each corner of a polygon counts at a point: mean value coordinates, exact on corners and edges. */
export function polygonWeights(points, p) {
  const n = points.length;
  const out = new Array(n).fill(0);
  const d = points.map((q) => v3.sub(q, p));
  const l = d.map(v3.len);
  const size = Math.max(...l) || 1;
  for (let i = 0; i < n; i++) if (l[i] < size * 1e-7) { out[i] = 1; return out; }
  const half = new Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const sin = v3.len(v3.cross(d[i], d[j]));
    const dot = v3.dot(d[i], d[j]);
    if (sin < size * size * 1e-9 && dot < 0) { out[i] = l[j] / (l[i] + l[j]); out[j] = 1 - out[i]; return out; }
    half[i] = sin / (l[i] * l[j] + dot || 1e-20);
  }
  let sum = 0;
  for (let i = 0; i < n; i++) { out[i] = (half[(i + n - 1) % n] + half[i]) / l[i]; sum += out[i]; }
  for (let i = 0; i < n; i++) out[i] /= sum || 1;
  return out;
}

/**
 * Makes and replaces faces from a snapshot of the mesh as it was: each corner of a new face takes the UVs (of every map) of the source face's
 * corner at the same vertex, of the corner at the vertex it was copied from (`alias`), or what the source face has at its place.
 */
export function faceKit(mesh) {
  const old = { faces: mesh.faces.slice(), uvs: mesh.uvs?.slice() ?? null, layers: (mesh.uvLayers ?? []).map((l) => l.uvs?.slice() ?? null), verts: mesh.verts.slice() };
  const alias = new Map();
  const place = new Map();
  const sourceOf = (v, f) => {
    const face = old.faces[f];
    for (let w = v, guard = 0; w !== undefined && guard < 8; w = alias.get(w), guard++) { const i = face.indexOf(w); if (i >= 0) return i; }
    const at = place.get(v) ?? mesh.verts[v];
    return polygonWeights(face.map((i) => old.verts[i]), at);
  };
  const pickFrom = (list, f, source) => {
    const values = list?.[f];
    if (!values) return null;
    if (typeof source === 'number') return [...values[source]];
    if (source.length === 2 && Number.isInteger(source[0]) && source.pair) return [...(list[source[0]]?.[source[1]] ?? values[0])];
    const out = new Array(values[0].length).fill(0);
    source.forEach((w, i) => { for (let k = 0; k < out.length; k++) out[k] += values[i][k] * w; });
    return out;
  };
  const write = (f, verts, src, corners) => {
    if (src == null) return f;
    const sources = verts.map((v, i) => corners?.[i] ?? sourceOf(v, src));
    const fill = (list, from) => { if (list && from?.[src]) list[f] = sources.map((s) => pickFrom(from, src, s)); };
    fill(mesh.uvs, old.uvs);
    (mesh.uvLayers ?? []).forEach((l, i) => fill(l.uvs, old.layers[i]));
    if (mesh.cornerNormals) mesh.cornerNormals[f] = null;
    return f;
  };
  return {
    old, alias, place,
    /** A new face like `src` (its material, smoothness and corner values). `corners`: per corner a [face, corner] to copy instead, marked `pair`. */
    add(verts, src = null, corners = null) { return write(addFace(mesh, verts, src), verts, src, corners); },
    /** Gives face `f` other corners, with values from `src` (itself). */
    set(f, verts, src = f, corners = null) {
      mesh.faces[f] = verts;
      if (mesh.uvs && !old.uvs?.[src]) mesh.uvs[f] = null;
      return write(f, verts, src, corners);
    },
    /** A vertex that stands for another one: faces made of it look there for their corner values. */
    copy(v, position = null) { const i = addVert(mesh, position ?? [...mesh.verts[v]], v); alias.set(i, v); return i; },
    /** A vertex between two others, with their weights and colours mixed. */
    between(a, b, t) { return mixVert(mesh, a, b, t); },
  };
}
export const cornerRef = (f, i) => { const r = [f, i]; r.pair = true; return r; };

/** A new vertex between two others. Weights, colours, shape keys and point attributes are mixed. */
export function mixVert(mesh, a, b, t, position = null) {
  const i = addVert(mesh, position ?? v3.lerp(mesh.verts[a], mesh.verts[b], t), a);
  if (mesh.colors) mesh.colors[i] = v3.lerp(mesh.colors[a] ?? [1, 1, 1], mesh.colors[b] ?? [1, 1, 1], t);
  for (const key of mesh.shapeKeys ?? []) key.verts[i] = v3.lerp(key.verts[a], key.verts[b], t);
  for (const g of mesh.vgroups ?? []) { const w = (g.w[a] ?? 0) * (1 - t) + (g.w[b] ?? 0) * t; if (g.w[a] != null || g.w[b] != null) g.w[i] = w; else delete g.w[i]; }
  return i;
}

/** Normals of vertices with every face counted by its angle there. */
export function angleNormals(mesh, faces = mesh.faces) {
  const out = mesh.verts.map(() => [0, 0, 0]);
  for (const face of faces) {
    const n = faceNormal(mesh, face);
    face.forEach((v, i) => {
      const [p, q] = [face[(i + face.length - 1) % face.length], face[(i + 1) % face.length]].map((w) => v3.norm(v3.sub(mesh.verts[w], mesh.verts[v])));
      const angle = Math.acos(Math.max(-1, Math.min(1, v3.dot(p, q))));
      out[v] = v3.add(out[v], v3.mul(n, angle));
    });
  }
  return out.map((n, v) => (v3.len(n) ? v3.norm(n) : v3.norm(mesh.verts[v])));
}

/** How much further a vertex has to go along its normal so that its faces move by one. */
export function shellFactors(mesh, faces, normals) {
  const sum = mesh.verts.map(() => [0, 0]);
  for (const face of faces) {
    const n = faceNormal(mesh, face);
    face.forEach((v, i) => {
      const [p, q] = [face[(i + face.length - 1) % face.length], face[(i + 1) % face.length]].map((w) => v3.norm(v3.sub(mesh.verts[w], mesh.verts[v])));
      const angle = Math.acos(Math.max(-1, Math.min(1, v3.dot(p, q))));
      const cos = Math.abs(v3.dot(n, normals[v]));
      sum[v][0] += angle / Math.max(cos, 1e-6); sum[v][1] += angle;
    });
  }
  return sum.map(([a, b]) => (b ? a / b : 1));
}

/** Marks of an edge go to the edges that replace it. */
export function copyMarks(mesh, from, ...to) {
  for (const kind of Object.keys(mesh.marks ?? {})) { const value = mesh.marks[kind][from]; if (value !== undefined) for (const key of to) mesh.marks[kind][key] = value; }
}

/** Edges that no longer exist lose their marks; loose edges that a face uses, or that are there twice, go. */
export function tidyEdges(mesh) {
  const edges = new Set();
  for (const face of mesh.faces) for (let i = 0; i < face.length; i++) edges.add(edgeKey(face[i], face[(i + 1) % face.length]));
  const loose = new Set();
  mesh.loose = (mesh.loose ?? []).filter(([a, b]) => { const key = edgeKey(a, b); if (a === b || edges.has(key) || loose.has(key)) return false; loose.add(key); return true; });
  for (const kind of Object.keys(mesh.marks ?? {})) for (const key of Object.keys(mesh.marks[kind])) if (!edges.has(key) && !loose.has(key)) delete mesh.marks[kind][key];
  return mesh;
}

/** Faces by number go, and with them (unless `keepVerts`) vertices and edges only they used. Edges kept by `keepEdges` become loose. */
export function removeFaces(mesh, faces, { keepEdges = false } = {}) {
  const gone = new Set(faces);
  if (!gone.size) return mesh;
  const before = edgeMap(mesh);
  const used = new Set([...gone].flatMap((f) => mesh.faces[f]));
  filterFaces(mesh, (f) => !gone.has(f));
  if (keepEdges) { for (const [, e] of before) if (e.faces.length && e.faces.every((f) => gone.has(f))) (mesh.loose ??= []).push([e.a, e.b]); } else {
    const left = new Set(mesh.faces.flat());
    for (const [a, b] of mesh.loose ?? []) { left.add(a); left.add(b); }
    removeVerts(mesh, (v) => used.has(v) && !left.has(v));
  }
  return tidyEdges(mesh);
}

/** Every corner goes to `target(v)`. Faces that lose corners below three disappear, or stay as an edge when `keepEdges`. */
export function weld(mesh, target, { keepEdges = true } = {}) {
  const gone = new Set();
  const seen = new Map();
  const kit = faceKit(mesh);
  const marks = mesh.marks ? Object.fromEntries(Object.keys(mesh.marks).map((kind) => [kind, {}])) : null;
  for (const kind of Object.keys(mesh.marks ?? {})) for (const [key, value] of Object.entries(mesh.marks[kind])) { const [a, b] = key.split('_').map((v) => target(Number(v))); if (a !== b) marks[kind][edgeKey(a, b)] = value; }
  mesh.faces.forEach((face, f) => {
    if (face.every((v) => target(v) === v)) { seen.set([...face].sort((a, b) => a - b).join(), f); return; }
    const corners = [];
    face.forEach((v, i) => { if (!corners.length || corners.at(-1)[0] !== target(v)) corners.push([target(v), i]); });
    while (corners.length > 1 && corners[0][0] === corners.at(-1)[0]) corners.pop();
    const ring = corners.map((c) => c[0]);
    const id = [...ring].sort((a, b) => a - b).join();
    if (ring.length < 3 || new Set(ring).size < ring.length || seen.has(id)) { gone.add(f); if (keepEdges && ring.length === 2) (mesh.loose ??= []).push(ring); return; }
    seen.set(id, f);
    kit.set(f, ring, f, corners.map((c) => c[1]));
  });
  if (marks) mesh.marks = marks;
  mesh.loose = (mesh.loose ?? []).map(([a, b]) => [target(a), target(b)]);
  filterFaces(mesh, (f) => !gone.has(f));
  mesh.selV = [...new Set((mesh.selV ?? []).map(target))];
  delete mesh.selE;
  removeVerts(mesh, (v) => target(v) !== v);
  return tidyEdges(mesh);
}

/** New edges on a face cut it up: `faces[f]` becomes the given rings. */
export function splitFace(mesh, kit, f, rings) {
  const made = [kit.set(f, rings[0], f)];
  for (const ring of rings.slice(1)) made.push(kit.add(ring, f));
  return made;
}

// ─────────────── values by name

/** Put before the names of layers that carry attributes through a change. */
export const ATTR = '@';
/**
 * Runs a change of the mesh with its named attributes in tow: values on edges travel as marks, those on corners as another UV map, and those on
 * vertices and faces in step with them. Faces that lost their custom normals get the ones their shape has.
 */
export function withAttributes(mesh, change) {
  const own = Object.entries(mesh.attributes ?? {});
  const back = [];
  const point = [];
  const face = [];
  const vertCount = mesh.verts.length;
  if (own.length) {
    let keys = null;
    for (const [name, a] of own) {
      const values = Array.isArray(a) || ArrayBuffer.isView(a) ? a : a.values;
      const domain = a.domain ?? 'POINT';
      const wrap = (list) => (a.values ? { ...a, values: list } : list);
      const zero = Array.isArray(values?.[0]) ? () => values[0].map(() => 0) : typeof values?.[0] === 'boolean' ? () => false : () => 0;
      if (domain === 'EDGE') {
        keys ??= [...edgeMap(mesh).keys()];
        (mesh.marks ??= {})[ATTR + name] = Object.fromEntries(keys.map((key, i) => [key, { value: values[i] }]));
        back.push(() => { const marks = mesh.marks[ATTR + name]; delete mesh.marks[ATTR + name]; mesh.attributes[name] = wrap([...edgeMap(mesh).keys()].map((key) => marks[key]?.value ?? zero())); });
      } else if (domain === 'CORNER') {
        let at = 0;
        const one = !Array.isArray(values[0]);
        const bool = typeof values[0] === 'boolean';
        const layer = { name: ATTR + name, uvs: mesh.faces.map((f) => f.map(() => { const value = values[at++]; return one ? [Number(value)] : [...value]; })) };
        const had = Boolean(mesh.uvLayers);
        (mesh.uvLayers ??= []).push(layer);
        back.push(() => {
          mesh.uvLayers = mesh.uvLayers.filter((l) => l !== layer);
          if (!had && !mesh.uvLayers.length) delete mesh.uvLayers;
          mesh.attributes[name] = wrap(mesh.faces.flatMap((f, i) => f.map((_, k) => { const value = layer.uvs[i]?.[k]; return one ? (bool ? (value?.[0] ?? 0) >= 0.5 : value?.[0] ?? 0) : value ?? zero(); })));
        });
      } else if (domain === 'FACE') face.push([name, values, wrap, zero]);
      else if (domain === 'POINT') point.push([name, values, wrap, zero]);
    }
    // Values on vertices travel as weights of vertex groups, one for each number in them, so that a vertex between two others gets a mix.
    for (const [name, values] of point) {
      const size = Array.isArray(values[0]) ? values[0].length : 1;
      for (let k = 0; k < size; k++) (mesh.vgroups ??= []).push({ name: `${ATTR}${name}:${k}`, w: Object.fromEntries(Array.from({ length: vertCount }, (_, i) => [i, Number(size > 1 || Array.isArray(values[0]) ? values[i]?.[k] ?? 0 : values[i] ?? 0)])) });
    }
    if (face.length) { const layer = { name: `${ATTR}f`, uvs: mesh.faces.map((f, i) => f.map(() => [i])) }; layer.had = Boolean(mesh.uvLayers); (mesh.uvLayers ??= []).push(layer); back.unshift(() => {
      mesh.uvLayers = mesh.uvLayers.filter((l) => l !== layer);
      if (!layer.had && !mesh.uvLayers.length) delete mesh.uvLayers;
      for (const [name, values, wrap, zero] of face) mesh.attributes[name] = wrap(mesh.faces.map((_, f) => values[Math.round(layer.uvs[f]?.[0]?.[0] ?? -1)] ?? zero()));
    }); }
  }
  try { return change(); } finally {
    for (const fn of back) fn();
    if (point.length) {
      const held = new Map(mesh.vgroups.map((g) => [g.name, g.w]));
      for (const [name, values, wrap] of point) {
        const first = values[0];
        const at = (i, k) => held.get(`${ATTR}${name}:${k}`)?.[i] ?? 0;
        mesh.attributes[name] = wrap(mesh.verts.map((_, i) => (Array.isArray(first) ? first.map((__, k) => at(i, k)) : typeof first === 'boolean' ? at(i, 0) >= 0.5 : at(i, 0))));
      }
      mesh.vgroups = mesh.vgroups.filter((g) => !g.name.startsWith(ATTR));
    }
    fillNormals(mesh);
  }
}

/** The normals the mesh has by itself, per corner: smooth (faces count by the angle of their corner), flat, or split at sharp edges. */
export function plainNormals(mesh) {
  const own = mesh.faces.map((face) => faceNormal(mesh, face));
  const smooth = (f) => Boolean(mesh.faceSmooth?.[f] ?? mesh.smooth);
  if (!mesh.faces.some((_, f) => smooth(f))) return mesh.faces.map((face, f) => face.map(() => [...own[f]]));
  const start = [];
  let count = 0;
  for (const face of mesh.faces) { start.push(count); count += face.length; }
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (const [key, e] of edgeMap(mesh)) {
    if (mesh.marks?.sharp?.[key]) continue;
    for (let i = 1; i < e.faces.length; i++) { const [f, g] = [e.faces[0], e.faces[i]]; if (f !== g && smooth(f) && smooth(g)) for (const v of [e.a, e.b]) parent[find(start[f] + mesh.faces[f].indexOf(v))] = find(start[g] + mesh.faces[g].indexOf(v)); }
  }
  const sum = new Map();
  mesh.faces.forEach((face, f) => face.forEach((v, k) => {
    const way = (d) => v3.norm(v3.sub(mesh.verts[face[(k + d + face.length) % face.length]], mesh.verts[v]));
    const root = find(start[f] + k);
    sum.set(root, v3.add(sum.get(root) ?? [0, 0, 0], v3.mul(own[f], Math.acos(Math.max(-1, Math.min(1, v3.dot(way(1), way(-1))))))));
  }));
  return mesh.faces.map((face, f) => face.map((_, k) => { const n = v3.norm(sum.get(find(start[f] + k))); return v3.len(n) ? n : [...own[f]]; }));
}

export function fillNormals(mesh) {
  if (!mesh.cornerNormals) return mesh;
  if (!mesh.faces.length) { delete mesh.cornerNormals; return mesh; }
  let plain = null;
  mesh.faces.forEach((face, f) => { if (mesh.cornerNormals[f]?.length !== face.length) { plain ??= plainNormals(mesh); mesh.cornerNormals[f] = plain[f]; } });
  return mesh;
}

/** Puts vertices and faces into another order: `verts[new] = old`, `faces[new] = old`. Everything that names them follows. */
export function reorder(mesh, verts, faces) {
  if (faces) {
    const to = new Int32Array(faces.length);
    faces.forEach((old, now) => { to[old] = now; });
    const order = (list) => (list ? faces.map((f) => list[f]) : list);
    for (const name of ['faces', 'uvs', 'faceMat', 'faceSets', 'cornerNormals', 'faceMarks', 'faceSmooth', 'faceStrength']) if (mesh[name]) mesh[name] = order(mesh[name]);
    for (const layer of mesh.uvLayers ?? []) if (layer.uvs) layer.uvs = order(layer.uvs);
    mesh.selF = (mesh.selF ?? []).map((f) => to[f]);
    if (mesh.hideF) mesh.hideF = mesh.hideF.map((f) => to[f]).sort((a, b) => a - b);
    for (const name of ['uvPins', 'uvSel', 'uvSelE']) if (mesh[name]) mesh[name] = Object.fromEntries(Object.entries(mesh[name]).map(([key, on]) => { const [f, i] = key.split(':'); return [`${to[f]}:${i}`, on]; }));
  }
  if (verts) {
    const to = new Int32Array(verts.length);
    verts.forEach((old, now) => { to[old] = now; });
    const order = (list) => verts.map((v) => list[v]);
    const keyed = (map) => Object.fromEntries(Object.entries(map).map(([v, value]) => [to[v], value]));
    const edge = (key) => { const [a, b] = key.split('_'); return edgeKey(to[a], to[b]); };
    mesh.verts = order(mesh.verts);
    mesh.faces = mesh.faces.map((face) => face.map((v) => to[v]));
    mesh.loose = (mesh.loose ?? []).map(([a, b]) => [to[a], to[b]]);
    for (const name of ['colors', 'mask']) if (mesh[name]) mesh[name] = order(mesh[name]);
    for (const key of mesh.shapeKeys ?? []) key.verts = order(key.verts);
    for (const g of mesh.vgroups ?? []) g.w = keyed(g.w);
    for (const name of ['skin', 'skinRoot', 'skinLoose']) if (mesh[name]) mesh[name] = keyed(mesh[name]);
    for (const kind of Object.keys(mesh.marks ?? {})) mesh.marks[kind] = Object.fromEntries(Object.entries(mesh.marks[kind]).map(([key, value]) => [edge(key), value]));
    mesh.selV = (mesh.selV ?? []).map((v) => to[v]);
    if (mesh.hideV) mesh.hideV = mesh.hideV.map((v) => to[v]).sort((a, b) => a - b);
    for (const name of ['selE', 'hideE']) if (mesh[name]) mesh[name] = mesh[name].map(edge);
  }
  return mesh;
}

/** New vertices on edges, all at once: `onEdge` has per edge [share of the way from its lower end, vertex]. */
/** Edges in the order other programs number them in: loose ones first, then face by face from the side that closes it. */
export function inOrder(mesh, edges) {
  const left = new Map(edges.map((e) => [edgeKey(e.a, e.b), e]));
  const out = [];
  const take = (a, b) => { const key = edgeKey(a, b); const e = left.get(key); if (e) { out.push(e); left.delete(key); } };
  for (const [a, b] of mesh.loose ?? []) take(a, b);
  for (const face of mesh.faces) face.forEach((v, i) => take(face[(i + face.length - 1) % face.length], v));
  return out;
}
export function insertAll(mesh, onEdge) {
  if (!onEdge.size) return;
  const kit = faceKit(mesh);
  for (const list of onEdge.values()) list.sort((p, q) => p[0] - q[0]);
  mesh.faces.forEach((face, f) => {
    if (!face.some((a, i) => onEdge.has(edgeKey(a, face[(i + 1) % face.length])))) return;
    const ring = [];
    const corners = [];
    face.forEach((a, i) => {
      const j = (i + 1) % face.length;
      ring.push(a); corners.push(i);
      const list = onEdge.get(edgeKey(a, face[j]));
      for (const [t, v] of list ? (a < face[j] ? list : [...list].reverse()) : []) { const k = a < face[j] ? t : 1 - t; ring.push(v); corners.push(face.map((_, n) => (n === i ? 1 - k : n === j ? k : 0))); }
    });
    kit.set(f, ring, f, corners);
  });
  for (const [key, list] of onEdge) {
    const [a, b] = key.split('_').map(Number);
    const run = [a, ...list.map((x) => x[1]), b];
    const parts = run.slice(1).map((v, i) => [run[i], v]);
    const at = (mesh.loose ?? []).findIndex(([p, q]) => edgeKey(p, q) === key);
    if (at >= 0) mesh.loose.splice(at, 1, ...parts);
    copyMarks(mesh, key, ...parts.map(([p, q]) => edgeKey(p, q)));
    for (const kind of Object.keys(mesh.marks ?? {})) delete mesh.marks[kind][key];
  }
}

export { compact, faceArea };
