// Selecting in Edit Mode beyond one click: loops, rings, shortest paths, what is like the selection, regions and their borders.
// The last thing in selV, selE or selF is the active one, and their order is the order of picking.
import {
  edgeKey, edgeMap, faceArea, faceCenter, faceNormal, selectedEdges, selectedFaces, setEdgeSelection, setFaceSelection, v3, vertexNormals,
} from './mesh.js';
import { deselectHidden, hiddenEdges, hiddenFaces, hiddenVerts } from './meshhide.js';
import { inOrder } from './meshkit.js';

const clamp1 = (x) => Math.max(-1, Math.min(1, x));
export const angleOf = (a, b) => Math.acos(clamp1(v3.dot(a, b)));
export const keyEnds = (key) => { const at = key.indexOf('_'); return [Number(key.slice(0, at)), Number(key.slice(at + 1))]; };
export const faceKeys = (face) => face.map((v, i) => edgeKey(v, face[(i + 1) % face.length]));
const modeOf = (mesh) => mesh.selMode ?? 'vert';
const compare = { EQUAL: (a, b) => a === b, LESS: (a, b) => a < b, GREATER: (a, b) => a > b, NOTEQUAL: (a, b) => a !== b };

/** The edges at every vertex, as lists of keys. */
export function edgesAt(mesh, edges = edgeMap(mesh)) {
  const out = mesh.verts.map(() => []);
  for (const [key, e] of edges) { out[e.a].push(key); out[e.b].push(key); }
  return out;
}

/** What is selected, in the terms of the mode: vertex numbers, edge keys or face numbers. */
export const selectionOf = (mesh) => (modeOf(mesh) === 'face' ? [...(mesh.selF ?? [])] : modeOf(mesh) === 'edge' ? selectedEdges(mesh).map((e) => edgeKey(e.a, e.b)) : [...(mesh.selV ?? [])]);

/** The same in the order it was picked, as far as that is known. */
export function pickedOrder(mesh) {
  const now = selectionOf(mesh);
  if (modeOf(mesh) !== 'edge' || !mesh.selE) return now;
  const on = new Set(now);
  return mesh.selE.filter((key) => on.delete(key)).concat([...on]);
}

/** The active element: the one picked last. */
export function activeElement(mesh) {
  const mode = modeOf(mesh);
  if (mode === 'face') return mesh.selF?.at(-1) ?? null;
  if (mode === 'vert') return mesh.selV?.at(-1) ?? null;
  const edges = selectedEdges(mesh).map((e) => edgeKey(e.a, e.b));
  const own = mesh.selE?.at(-1);
  return own && edges.includes(own) ? own : edges.at(-1) ?? null;
}

/** Selects vertices, edges (keys) and faces together, the way the mode can show them. `extend` keeps what is selected. */
export function selectElements(mesh, { verts = [], edges = [], faces = [] }, extend = false) {
  const mode = modeOf(mesh);
  if (mode === 'vert') {
    const out = new Set(extend ? mesh.selV : []);
    for (const i of verts) out.add(i);
    for (const key of edges) for (const i of keyEnds(key)) out.add(i);
    for (const f of faces) for (const i of mesh.faces[f]) out.add(i);
    delete mesh.selE;
    delete mesh.selOwn;
    mesh.selV = [...out];
    mesh.selF = selectedFaces(mesh);
  } else if (mode === 'edge') {
    const out = new Set(extend ? selectionOf(mesh) : []);
    if (verts.length) { const set = new Set(verts); for (const [key, e] of edgeMap(mesh)) if (set.has(e.a) && set.has(e.b)) out.add(key); }
    for (const key of edges) out.add(key);
    for (const f of faces) for (const key of faceKeys(mesh.faces[f])) out.add(key);
    setEdgeSelection(mesh, out);
  } else {
    const out = new Set(extend ? mesh.selF : []);
    if (verts.length) { const set = new Set(verts); mesh.faces.forEach((face, f) => { if (face.every((i) => set.has(i))) out.add(f); }); }
    if (edges.length) { const set = new Set(edges); mesh.faces.forEach((face, f) => { if (faceKeys(face).every((key) => set.has(key))) out.add(f); }); }
    for (const f of faces) out.add(f);
    setFaceSelection(mesh, out);
  }
  return deselectHidden(mesh);
}

/** Takes elements of the mode out of the selection. */
export function deselectElements(mesh, list) {
  const gone = new Set(list);
  const mode = modeOf(mesh);
  const rest = selectionOf(mesh).filter((x) => !gone.has(x));
  return selectElements(mesh, mode === 'face' ? { faces: rest } : mode === 'edge' ? { edges: rest } : { verts: rest });
}

/** Switches the kind of element: going up keeps only whole edges or faces, going down keeps their corners. */
export function switchMode(mesh, mode) {
  if (modeOf(mesh) === mode) return mesh;
  const [edges, faces] = [selectedEdges(mesh).map((e) => edgeKey(e.a, e.b)), selectedFaces(mesh)];
  mesh.selMode = mode;
  if (mode === 'edge') setEdgeSelection(mesh, edges);
  else if (mode === 'face') setFaceSelection(mesh, faces);
  else { delete mesh.selE; delete mesh.selOwn; mesh.selF = selectedFaces(mesh); }
  return mesh;
}

// ─────────────── loops and rings

/** Faces next to an edge across its ends: for walking along a loop. */
function walker(mesh, edges = edgeMap(mesh)) {
  const around = edgesAt(mesh, edges);
  const other = (key, v) => { const e = edges.get(key); return e.a === v ? e.b : e.a; };
  const shown = hiddenEdges(mesh, edges);
  return { edges, around, other, shown: (key) => !shown.has(key) };
}

/** The edge loop through an edge: straight on through crossings of four, along a border, along a wire, or round a large face. */
export function edgeLoopKeys(mesh, start, walk = walker(mesh)) {
  const { edges, around, other, shown } = walk;
  const first = edges.get(start);
  if (!first) return [];
  const kind = first.faces.length;
  if (kind === 0) {
    // Wires: everything that hangs together.
    const seen = new Set([start]);
    const stack = keyEnds(start);
    while (stack.length) { const v = stack.pop(); for (const k of around[v]) if (!seen.has(k) && shown(k) && !edges.get(k).faces.length) { seen.add(k); stack.push(other(k, v)); } }
    return [...seen];
  }
  // Round a face with many sides whose rim has only three edges at each corner: the cap of a cylinder.
  const hub = kind === 2 ? first.faces.filter((f) => mesh.faces[f].length > 4 && [first.a, first.b].every((v) => around[v].length === 3)).sort((p, q) => mesh.faces[q].length - mesh.faces[p].length)[0] : undefined;
  const next = (key, v) => {
    const here = around[v].filter((k) => k !== key && shown(k));
    if (kind === 1) {
      const rim = here.filter((k) => edges.get(k).faces.length === 1);
      // The border goes straight on only where as many faces meet as at its other vertices; a corner of one face ends it.
      return rim.length === 1 && around[v].length === 3 ? rim[0] : null;
    }
    if (hub !== undefined && around[v].length === 3) return here.find((k) => edges.get(k).faces.includes(hub)) ?? null;
    if (around[v].length !== 4) return null;
    const near = new Set(edges.get(key).faces);
    const across = here.filter((k) => !edges.get(k).faces.some((f) => near.has(f)));
    return across.length === 1 && edges.get(across[0]).faces.length === kind ? across[0] : null;
  };
  const out = [start];
  const seen = new Set(out);
  for (const side of [first.b, first.a]) {
    let [key, v] = [start, side];
    for (;;) {
      const on = next(key, v);
      if (on == null || seen.has(on)) break;
      seen.add(on);
      if (side === first.b) out.push(on); else out.unshift(on);
      v = other(on, v);
      key = on;
    }
  }
  return out;
}

/** The whole border an open edge lies on. */
export function boundaryKeys(mesh, start) {
  const { edges, around, other } = walker(mesh);
  if (edges.get(start)?.faces.length !== 1) return [];
  const seen = new Set([start]);
  const stack = [...keyEnds(start).map((v) => [start, v])];
  while (stack.length) {
    const [, v] = stack.pop();
    for (const k of around[v]) if (!seen.has(k) && edges.get(k).faces.length === 1) { seen.add(k); stack.push([k, other(k, v)]); }
  }
  return [...seen];
}

/** The edges across a strip of quads, and the quads, in order from one end to the other. */
export function edgeRingOf(mesh, start, edges = edgeMap(mesh)) {
  const keys = [start];
  const seen = new Set(keys);
  const quads = [];
  const used = new Set();
  for (const side of [1, 0]) {
    let key = start;
    for (;;) {
      const f = edges.get(key)?.faces.find((g) => !used.has(g) && mesh.faces[g].length === 4);
      if (f === undefined) break;
      used.add(f);
      const loop = faceKeys(mesh.faces[f]);
      const opposite = loop[(loop.indexOf(key) + 2) % 4];
      if (side) quads.push(f); else quads.unshift(f);
      if (seen.has(opposite)) break;
      seen.add(opposite);
      if (side) keys.push(opposite); else keys.unshift(opposite);
      key = opposite;
    }
  }
  return { keys, quads };
}

/** Selects the loop (or ring) through an edge. Face mode takes the strip of faces. `how`: set, add, sub or toggle. */
export function selectLoop(mesh, start, { ring = false, how = 'set' } = {}) {
  const edges = edgeMap(mesh);
  if (!edges.has(start)) return false;
  const face = modeOf(mesh) === 'face';
  let picked = face ? edgeRingOf(mesh, start, edges).quads : ring ? edgeRingOf(mesh, start, edges).keys : edgeLoopKeys(mesh, start);
  if (face && !picked.length) return false;
  // A second click on the loop of a border takes the whole border.
  if (!face && !ring && how === 'set' && edges.get(start).faces.length === 1) {
    const now = new Set(selectionOf(mesh));
    const same = modeOf(mesh) === 'edge' ? now.size === picked.length && picked.every((k) => now.has(k)) : (() => { const ends = new Set(picked.flatMap(keyEnds)); return ends.size === now.size && [...ends].every((v) => now.has(v)); })();
    if (same) picked = boundaryKeys(mesh, start);
  }
  const what = face ? { faces: picked } : { edges: picked };
  const list = modeOf(mesh) === 'vert' ? [...new Set(picked.flatMap(keyEnds))] : picked;
  const now = new Set(selectionOf(mesh));
  if (how === 'sub' || (how === 'toggle' && list.every((x) => now.has(x)))) deselectElements(mesh, list);
  else selectElements(mesh, what, how !== 'set');
  return true;
}

/** Every loop (or ring) through the selected edges. */
export function selectMultiLoops(mesh, ring = false) {
  const edges = edgeMap(mesh);
  const walk = walker(mesh, edges);
  const out = new Set();
  if (modeOf(mesh) === 'face') {
    // Faces: the strips they lie on.
    for (const f of selectedFaces(mesh)) if (mesh.faces[f].length === 4) for (const key of faceKeys(mesh.faces[f]).slice(0, 2)) for (const g of edgeRingOf(mesh, key, edges).quads) out.add(g);
    if (!out.size) return false;
    selectElements(mesh, { faces: [...out] });
    return true;
  }
  for (const e of selectedEdges(mesh)) {
    const key = edgeKey(e.a, e.b);
    for (const k of ring ? edgeRingOf(mesh, key, edges).keys : edgeLoopKeys(mesh, key, walk)) out.add(k);
  }
  if (!out.size) return false;
  selectElements(mesh, { edges: [...out] });
  return true;
}

// ─────────────── connected parts

export const DELIMITS = ['NORMAL', 'MATERIAL', 'SEAM', 'SHARP', 'UV'];
const uvAt = (mesh, f, v) => mesh.uvs?.[f]?.[mesh.faces[f].indexOf(v)] ?? null;
const near2 = (p, q, e = 1e-5) => (!p || !q ? p === q : Math.abs(p[0] - q[0]) <= e && Math.abs(p[1] - q[1]) <= e);

/** A test of whether an edge ends a connected part. `delimit`: any of DELIMITS. */
export function delimiter(mesh, delimit, normals = null) {
  const set = new Set(delimit);
  return (key, e) => {
    if (set.has('SEAM') && mesh.marks?.seam?.[key]) return true;
    if (set.has('SHARP') && mesh.marks?.sharp?.[key]) return true;
    if (e.faces.length !== 2) return false;
    const [f, g] = e.faces;
    if (set.has('MATERIAL') && (mesh.faceMat?.[f] ?? 0) !== (mesh.faceMat?.[g] ?? 0)) return true;
    if (set.has('NORMAL')) {
      // Faces wound against each other.
      const run = (face) => mesh.faces[face][(mesh.faces[face].indexOf(e.a) + 1) % mesh.faces[face].length] === e.b;
      if (run(f) === run(g)) return true;
    }
    void normals;
    return set.has('UV') && Boolean(mesh.uvs) && !(near2(uvAt(mesh, f, e.a), uvAt(mesh, g, e.a)) && near2(uvAt(mesh, f, e.b), uvAt(mesh, g, e.b)));
  };
}

/** Everything connected to the given elements; with a delimiter only across faces, and not past the edges it names. */
export function linkedTo(mesh, { verts = [], faces = [] }, delimit = []) {
  const edges = edgeMap(mesh);
  if (!delimit.length) {
    const around = edgesAt(mesh, edges);
    const seen = new Set([...verts, ...faces.flatMap((f) => mesh.faces[f])]);
    const stack = [...seen];
    while (stack.length) { const v = stack.pop(); for (const key of around[v]) { const e = edges.get(key); const w = e.a === v ? e.b : e.a; if (!seen.has(w)) { seen.add(w); stack.push(w); } } }
    return { verts: [...seen], faces: mesh.faces.flatMap((face, f) => (seen.has(face[0]) ? [f] : [])) };
  }
  const stops = delimiter(mesh, delimit);
  const start = faces.length ? faces : mesh.faces.flatMap((face, f) => (face.some((v) => verts.includes(v)) ? [f] : []));
  const seen = new Set(start);
  const stack = [...seen];
  while (stack.length) for (const key of faceKeys(mesh.faces[stack.pop()])) {
    const e = edges.get(key);
    if (stops(key, e)) continue;
    for (const g of e.faces) if (!seen.has(g)) { seen.add(g); stack.push(g); }
  }
  return { verts: [...new Set([...seen].flatMap((f) => mesh.faces[f]))], faces: [...seen] };
}

/** Grows the selected faces over neighbours that lie nearly flat with them. */
export function selectLinkedFlat(mesh, sharpness) {
  const edges = edgeMap(mesh);
  const normals = mesh.faces.map((face) => faceNormal(mesh, face));
  const seen = new Set(selectedFaces(mesh));
  if (!seen.size) return false;
  const stack = [...seen];
  while (stack.length) {
    const f = stack.pop();
    for (const key of faceKeys(mesh.faces[f])) {
      const e = edges.get(key);
      if (e.faces.length !== 2) continue;
      const g = e.faces[0] === f ? e.faces[1] : e.faces[0];
      if (!seen.has(g) && signedCrease(mesh, e, normals) < sharpness) { seen.add(g); stack.push(g); }
    }
  }
  selectElements(mesh, { faces: [...seen] }, true);
  return true;
}

/** The angle between the two faces at an edge. */
export const signedCrease = (mesh, e, normals) => angleOf(normals[e.faces[0]], normals[e.faces[1]]);

// ─────────────── by kind

export function selectSharpEdges(mesh, sharpness) {
  const normals = mesh.faces.map((face) => faceNormal(mesh, face));
  const keys = [];
  for (const [key, e] of edgeMap(mesh)) if (e.faces.length === 2 && signedCrease(mesh, e, normals) > sharpness) keys.push(key);
  selectElements(mesh, { edges: keys }, true);
  return keys.length;
}

/** Vertices with a certain number of edges. */
export function selectPoles(mesh, count, type, { extend = false, excludeNonManifold = true } = {}) {
  const edges = edgeMap(mesh);
  const verts = edgesAt(mesh, edges).flatMap((list, v) => {
    if (!compare[type](list.length, count)) return [];
    if (excludeNonManifold && (!list.length || list.some((key) => edges.get(key).faces.length !== 2) || !oneFan(mesh, edges, list, v))) return [];
    return [v];
  });
  if (modeOf(mesh) === 'vert') selectElements(mesh, { verts }, extend);
  else {
    const set = new Set(verts);
    if (modeOf(mesh) === 'edge') selectElements(mesh, { edges: [...edges].flatMap(([key, e]) => (set.has(e.a) || set.has(e.b) ? [key] : [])) }, extend);
    else selectElements(mesh, { faces: mesh.faces.flatMap((face, f) => (face.some((v) => set.has(v)) ? [f] : [])) }, extend);
  }
  return verts.length;
}

/** Whether the faces at a vertex all hang together across its edges. */
export function oneFan(mesh, edges, list, v) {
  const faces = new Set(list.flatMap((key) => edges.get(key).faces));
  if (!faces.size) return false;
  const stack = [faces.values().next().value];
  const seen = new Set(stack);
  while (stack.length) {
    const face = mesh.faces[stack.pop()];
    const i = face.indexOf(v);
    for (const key of [edgeKey(v, face[(i + 1) % face.length]), edgeKey(v, face[(i + face.length - 1) % face.length])]) for (const g of edges.get(key).faces) if (!seen.has(g)) { seen.add(g); stack.push(g); }
  }
  return seen.size === faces.size;
}

export function selectFacesBySides(mesh, number, type, extend = true) {
  const faces = mesh.faces.flatMap((face, f) => (compare[type](face.length, number) ? [f] : []));
  selectElements(mesh, { faces }, extend);
  return faces.length;
}

/** Faces whose every edge has more than two faces: walls inside a volume. */
export function selectInteriorFaces(mesh) {
  const edges = edgeMap(mesh);
  const faces = mesh.faces.flatMap((face, f) => (faceKeys(face).every((key) => edges.get(key).faces.length > 2) ? [f] : []));
  selectElements(mesh, { faces });
  return faces.length;
}

/** Vertices without edges, edges without faces, or faces without neighbours: whichever the mode is about. */
export function selectLoose(mesh, extend = false) {
  const edges = edgeMap(mesh);
  const mode = modeOf(mesh);
  if (mode === 'vert') selectElements(mesh, { verts: edgesAt(mesh, edges).flatMap((list, v) => (list.length ? [] : [v])) }, extend);
  else if (mode === 'edge') selectElements(mesh, { edges: [...edges].flatMap(([key, e]) => (e.faces.length ? [] : [key])) }, extend);
  else selectElements(mesh, { faces: mesh.faces.flatMap((face, f) => (faceKeys(face).every((key) => edges.get(key).faces.length === 1) ? [f] : [])) }, extend);
}

export function selectUngrouped(mesh, extend = false) {
  const grouped = new Set((mesh.vgroups ?? []).flatMap((g) => Object.keys(g.w).map(Number)));
  selectElements(mesh, { verts: mesh.verts.flatMap((_, v) => (grouped.has(v) ? [] : [v])) }, extend);
}

/** Elements on the other side: at the mirrored place. `axes`: a set of 0, 1, 2; mirrored on each in turn. */
export function selectMirrored(mesh, axes, extend = false) {
  const step = 1e-5 * 4;
  const cells = new Map();
  const cell = (p) => p.map((x) => Math.round(x / step));
  mesh.verts.forEach((p, i) => cells.set(cell(p).join(), i));
  const find = (p) => { const [x, y, z] = cell(p); for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) { const i = cells.get(`${x + a},${y + b},${z + c}`); if (i !== undefined) return i; } return null; };
  const mode = modeOf(mesh);
  let failed = 0;
  let what = {};
  const was = extend ? selectionOf(mesh) : [];
  let current = selectionOf(mesh);
  for (const axis of axes) {
    const over = (v) => find(mesh.verts[v].map((x, k) => (k === axis ? -x : x)));
    const made = [];
    const edges = mode === 'edge' ? edgeMap(mesh) : null;
    const faces = mode === 'face' ? new Map(mesh.faces.map((face, f) => [[...face].sort((a, b) => a - b).join(), f])) : null;
    for (const x of current) {
      if (mode === 'vert') { const v = over(x); if (v == null) failed++; else made.push(v); } else if (mode === 'edge') {
        const [a, b] = keyEnds(x).map(over);
        const key = a == null || b == null ? null : edgeKey(a, b);
        if (key && edges.has(key)) made.push(key); else failed++;
      } else {
        const f = faces.get(mesh.faces[x].map(over).sort((a, b) => a - b).join());
        if (f === undefined) failed++; else made.push(f);
      }
    }
    current = made;
  }
  const all = [...new Set([...was, ...current])];
  what = mode === 'vert' ? { verts: all } : mode === 'edge' ? { edges: all } : { faces: all };
  selectElements(mesh, what);
  return { found: current.length, failed };
}

/** Vertices at, beyond or before the active one along a direction (in object space). */
export function selectByAxis(mesh, direction, sign = 'POS', threshold = 0.0001) {
  const active = modeOf(mesh) === 'vert' ? mesh.selV?.at(-1) : null;
  if (active == null) return false;
  const at = v3.dot(mesh.verts[active], direction);
  const test = { POS: (d) => d >= at - threshold, NEG: (d) => d <= at + threshold, ALIGN: (d) => Math.abs(d - at) < threshold }[sign];
  selectElements(mesh, { verts: [...mesh.verts.keys()].filter((v) => test(v3.dot(mesh.verts[v], direction))) }, true);
  return true;
}

// ─────────────── regions and their borders

/** The border of the selected faces, as edges. */
export function regionToLoop(mesh) {
  const faces = new Set(selectedFaces(mesh));
  const keys = [];
  for (const [key, e] of edgeMap(mesh)) { const n = e.faces.filter((f) => faces.has(f)).length; if (n && (n < e.faces.length || e.faces.length === 1)) keys.push(key); }
  // A closed surface has no border: nothing stays selected.
  if (modeOf(mesh) === 'face') switchMode(mesh, 'edge');
  selectElements(mesh, { edges: keys });
  return true;
}

/** The faces inside the selected loops: of the parts a loop cuts a surface into, all but the largest (or only that). */
export function loopToRegion(mesh, bigger = false) {
  const edges = edgeMap(mesh);
  const cut = new Set(selectedEdges(mesh).map((e) => edgeKey(e.a, e.b)));
  if (!cut.size) return false;
  const hidden = hiddenFaces(mesh);
  const region = new Int32Array(mesh.faces.length).fill(-1);
  const groups = [];
  mesh.faces.forEach((_, start) => {
    if (region[start] >= 0 || hidden.has(start)) return;
    const list = [start];
    region[start] = groups.length;
    for (let i = 0; i < list.length; i++) for (const key of faceKeys(mesh.faces[list[i]])) if (!cut.has(key)) for (const g of edges.get(key).faces) if (region[g] < 0 && !hidden.has(g)) { region[g] = groups.length; list.push(g); }
    groups.push(list);
  });
  // Parts of one surface are weighed against each other: those joined across the cut.
  const parent = groups.map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) x = parent[x]; return x; };
  for (const key of cut) { const list = edges.get(key).faces.filter((f) => region[f] >= 0); for (const f of list) parent[find(region[f])] = find(region[list[0]]); }
  const chosen = [];
  const islands = new Map();
  groups.forEach((list, i) => { const r = find(i); if (!islands.has(r)) islands.set(r, []); islands.get(r).push(list); });
  for (const parts of islands.values()) {
    if (parts.length < 2) continue;
    const most = parts.reduce((best, p) => (p.length > best.length ? p : best));
    for (const part of parts) if ((part === most) === bigger) chosen.push(...part);
  }
  if (!chosen.length) return false;
  selectElements(mesh, { faces: chosen });
  return true;
}

/** Other places where faces hang together the same way as each selected region; places may overlap. Returns how many were found. */
export function selectSimilarRegions(mesh) {
  const edges = edgeMap(mesh);
  const chosen = new Set(selectedFaces(mesh));
  if (!chosen.size) return 0;
  const all = new Set(chosen);
  const left = new Set(chosen);
  const regions = [];
  while (left.size) {
    const list = [left.values().next().value];
    left.delete(list[0]);
    for (let i = 0; i < list.length; i++) for (const key of faceKeys(mesh.faces[list[i]])) for (const g of edges.get(key).faces) if (left.delete(g)) list.push(g);
    regions.push(list);
  }
  const hidden = hiddenFaces(mesh);
  const open = mesh.faces.length - hidden.size;
  let found = 0;
  for (const region of regions) {
    const inside = new Set(region);
    const nameOf = (list) => [...list].sort((a, b) => a - b).join();
    const known = new Set(regions.map(nameOf));
    const seed = region[0];
    const size = mesh.faces[seed].length;
    for (let start = 0; start < mesh.faces.length && all.size < open; start++) {
      if (hidden.has(start) || mesh.faces[start].length !== size) continue;
      for (let turn = 0; turn < size * 2; turn++) {
        const place = matchRegion(mesh, edges, inside, seed, start, turn % size, turn < size ? 1 : -1, hidden);
        if (!place || known.has(nameOf(place))) continue;
        known.add(nameOf(place));
        for (const f of place) all.add(f);
        found++;
      }
    }
  }
  if (found) selectElements(mesh, { faces: [...all] }, true);
  return found;
}

/** Follows a region from one face onto another, corner by corner. Returns the faces it lands on, or null when the two differ. */
function matchRegion(mesh, edges, inside, seed, start, turn, way, taken) {
  const map = new Map([[seed, start]]);
  const verts = new Map();
  const back = new Map();
  const used = new Set([start]);
  const tie = (f, g, i, j, step) => {
    const [A, B] = [mesh.faces[f], mesh.faces[g]];
    if (A.length !== B.length) return false;
    for (let k = 0; k < A.length; k++) {
      const a = A[(i + k) % A.length];
      const b = B[(j + step * k + B.length * A.length) % B.length];
      if (verts.has(a) ? verts.get(a) !== b : back.has(b)) return false;
      verts.set(a, b); back.set(b, a);
    }
    return true;
  };
  if (!tie(seed, start, 0, turn, way)) return null;
  const queue = [seed];
  while (queue.length) {
    const f = queue.pop();
    for (const key of faceKeys(mesh.faces[f])) {
      const e = edges.get(key);
      const there = edges.get(edgeKey(verts.get(e.a), verts.get(e.b)));
      if (!there) return null;
      for (const g of e.faces) {
        if (g === f || !inside.has(g)) continue;
        if (map.has(g)) { if (!there.faces.includes(map.get(g))) return null; continue; }
        const over = there.faces.find((x) => x !== map.get(f) && !used.has(x) && !taken.has(x));
        if (over === undefined) return null;
        const [A, B] = [mesh.faces[g], mesh.faces[over]];
        const [i, j] = [A.indexOf(e.a), B.indexOf(verts.get(e.a))];
        const forward = A[(i + 1) % A.length] === e.b;
        const ahead = B[(j + 1) % B.length] === verts.get(e.b);
        if (!tie(g, over, i, j, forward === ahead ? 1 : -1)) return null;
        map.set(g, over);
        used.add(over);
        queue.push(g);
      }
    }
  }
  return map.size === inside.size ? [...map.values()] : null;
}

// ─────────────── what is like the selection

export const SIMILAR = {
  vert: ['VERT_NORMAL', 'VERT_FACES', 'VERT_GROUPS', 'VERT_EDGES', 'VERT_CREASE'],
  edge: ['EDGE_LENGTH', 'EDGE_DIR', 'EDGE_FACES', 'EDGE_FACE_ANGLE', 'EDGE_CREASE', 'EDGE_BEVEL', 'EDGE_SEAM', 'EDGE_SHARP', 'EDGE_FREESTYLE'],
  face: ['FACE_MATERIAL', 'FACE_AREA', 'FACE_SIDES', 'FACE_PERIMETER', 'FACE_NORMAL', 'FACE_COPLANAR', 'FACE_SMOOTH', 'FACE_FREESTYLE'],
};

/** Adds everything that has the same trait as something selected. `matrix(p)`: to world space, where lengths and areas are measured. */
export function selectSimilar(mesh, type, cmp = 'EQUAL', threshold = 0, matrix = null) {
  const kind = type.split('_')[0].toLowerCase();
  const world = matrix ? { ...mesh, verts: mesh.verts.map(matrix) } : mesh;
  const edges = edgeMap(mesh);
  const eps = 1e-5;
  const fits = (a, b) => (cmp === 'GREATER' ? a >= b - threshold - eps : cmp === 'LESS' ? a <= b + threshold + eps : Math.abs(a - b) <= threshold + eps);
  const turn = (a, b, both) => { const d = v3.dot(a, b); return Math.acos(clamp1(both ? Math.abs(d) : d)) <= threshold * Math.PI + 1e-4; };
  const count = (a, b) => (cmp === 'GREATER' ? a > b : cmp === 'LESS' ? a < b : a === b);
  const all = kind === 'vert' ? mesh.verts.map((_, i) => i) : kind === 'edge' ? [...edges.keys()] : mesh.faces.map((_, i) => i);
  const around = kind === 'vert' ? edgesAt(mesh, edges) : null;
  const faceCount = () => { const n = new Int32Array(mesh.verts.length); for (const face of mesh.faces) for (const v of face) n[v]++; return n; };
  let traitOf = null;
  let same = fits;
  const normals = () => world.faces.map((face) => faceNormal(world, face));
  switch (type) {
    case 'VERT_NORMAL': { const n = vertexNormals(world); traitOf = (v) => n[v]; same = turn; break; }
    case 'VERT_FACES': { const n = faceCount(); traitOf = (v) => n[v]; same = count; break; }
    case 'VERT_EDGES': traitOf = (v) => around[v].length; same = count; break;
    case 'VERT_CREASE': traitOf = (v) => mesh.attributes?.crease_vert?.values[v] ?? 0; break;
    case 'VERT_GROUPS': traitOf = (v) => (mesh.vgroups ?? []).flatMap((g, i) => (g.w[v] > 0 ? [i] : [])); same = (a, b) => a.some((g) => b.includes(g)); break;
    case 'EDGE_LENGTH': traitOf = (k) => { const e = edges.get(k); return v3.dist(world.verts[e.a], world.verts[e.b]); }; break;
    case 'EDGE_DIR': traitOf = (k) => { const e = edges.get(k); return v3.norm(v3.sub(world.verts[e.b], world.verts[e.a])); }; same = (a, b) => turn(a, b, true); break;
    case 'EDGE_FACES': traitOf = (k) => edges.get(k).faces.length; same = count; break;
    case 'EDGE_FACE_ANGLE': { const n = normals(); traitOf = (k) => { const e = edges.get(k); return e.faces.length === 2 ? signedCrease(mesh, e, n) : Math.PI / 2; }; break; }
    case 'EDGE_CREASE': traitOf = (k) => mesh.marks?.crease?.[k] ?? 0; break;
    case 'EDGE_BEVEL': traitOf = (k) => mesh.marks?.bevel?.[k] ?? 0; break;
    case 'EDGE_SEAM': case 'EDGE_SHARP': case 'EDGE_FREESTYLE': { const mark = type.slice(5).toLowerCase(); traitOf = (k) => Number(Boolean(mesh.marks?.[mark]?.[k])); same = (a, b) => a === b; break; }
    case 'FACE_MATERIAL': traitOf = (f) => mesh.faceMat?.[f] ?? 0; same = (a, b) => a === b; break;
    case 'FACE_AREA': traitOf = (f) => faceArea(world, world.faces[f]); break;
    case 'FACE_SIDES': traitOf = (f) => mesh.faces[f].length; same = count; break;
    case 'FACE_PERIMETER': traitOf = (f) => perimeter(world, f); break;
    case 'FACE_NORMAL': { const n = normals(); traitOf = (f) => n[f]; same = turn; break; }
    case 'FACE_COPLANAR': { const n = normals(); traitOf = (f) => [n[f], v3.dot(n[f], faceCenter(world, world.faces[f]))]; same = (a, b) => v3.dist(a[0], b[0]) <= threshold + 1e-4 && Math.abs(a[1] - b[1]) <= threshold + 1e-4; break; }
    case 'FACE_SMOOTH': traitOf = (f) => Number(mesh.faceSmooth?.[f] ?? mesh.smooth); same = (a, b) => a === b; break;
    case 'FACE_FREESTYLE': traitOf = (f) => Number(Boolean(mesh.faceMarks?.[f])); same = (a, b) => a === b; break;
    default: return 0;
  }
  const mode = modeOf(mesh);
  const picked = kind === 'vert' ? [...(mesh.selV ?? [])] : kind === 'edge' ? selectedEdges(mesh).map((e) => edgeKey(e.a, e.b)) : selectedFaces(mesh);
  if (!picked.length) return 0;
  const wanted = new Map();
  for (const x of picked) { const value = traitOf(x); wanted.set(JSON.stringify(value), value); }
  const list = [...wanted.values()];
  const hidden = kind === 'vert' ? hiddenVerts(mesh) : kind === 'edge' ? hiddenEdges(mesh, edges) : hiddenFaces(mesh);
  const more = all.filter((x) => !hidden.has(x) && list.some((w) => same(traitOf(x), w)));
  if (mode !== kind) mesh.selMode = kind;
  selectElements(mesh, kind === 'vert' ? { verts: [...more, ...picked] } : kind === 'edge' ? { edges: [...more, ...picked] } : { faces: [...more, ...picked] });
  return picked.length;
}

export const perimeter = (mesh, f) => mesh.faces[f].reduce((sum, v, i, face) => sum + v3.dist(mesh.verts[v], mesh.verts[face[(i + 1) % face.length]]), 0);

// ─────────────── shortest paths, every other one, and stepping on

/** The elements next to an element, with how to price the step. Which of two ways of one price is found hangs on the order: edges as faces bring them in. */
function graph(mesh, kind, { faceStep = false, topology = false, ends = [] }) {
  const edges = edgeMap(mesh);
  const around = edgesAt(mesh, new Map(inOrder(mesh, [...edges.values()]).map((e) => [edgeKey(e.a, e.b), e])));
  const [hv, hf, he] = [hiddenVerts(mesh), hiddenFaces(mesh), hiddenEdges(mesh, edges)];
  const co = mesh.verts;
  // In single precision, so that ways of one length count as such.
  const one = Math.fround;
  const dot = (a, b) => one(one(one(a[0] * b[0]) + one(a[1] * b[1])) + one(a[2] * b[2]));
  const from = (a, b) => [one(one(b[0]) - one(a[0])), one(one(b[1]) - one(a[1])), one(one(b[2]) - one(a[2]))];
  const far = (a, b) => { const d = from(a, b); return one(Math.sqrt(dot(d, d))); };
  // Longer, and dearer still when it turns.
  const bend = (a, b, c, first = 1, last = 1) => {
    const [l1, l2] = [far(a, b), far(b, c)];
    const along = l1 && l2 ? dot(from(a, b).map((x) => one(x * one(1 / l1))), from(b, c).map((x) => one(x * one(1 / l2)))) : 0;
    return one(one(l1 * first + l2 * last) * one(1 + one(0.5 * one(2 - one(Math.sqrt(Math.abs(along)))))));
  };
  const facesAt = faceStep ? mesh.verts.map(() => []) : null;
  if (faceStep) around.forEach((keys, v) => { for (const key of keys) for (const f of edges.get(key).faces) { const face = mesh.faces[f]; if (!hf.has(f) && edgeKey(v, face[(face.indexOf(v) + 1) % face.length]) === key) facesAt[v].push(f); } });
  if (kind === 'vert') {
    return (v) => {
      const out = new Map();
      for (const key of around[v]) { const e = edges.get(key); const w = e.a === v ? e.b : e.a; if (!hv.has(w) && !he.has(key)) out.set(w, topology ? 1 : far(co[v], co[w])); }
      if (faceStep) for (const f of facesAt[v]) {
        const face = mesh.faces[f];
        const at = face.indexOf(v);
        for (let i = 2; i < face.length - 1; i++) { const w = face[(at + i) % face.length]; if (!out.has(w) && !hv.has(w)) out.set(w, topology ? 1 : far(co[v], co[w])); }
      }
      return out;
    };
  }
  // The middle of a face's outline, by length; a step goes through the point of the shared edge nearest the line between two middles.
  const centers = mesh.faces.map((face) => {
    const c = [0, 0, 0];
    let total = 0;
    let before = far(co[face.at(-1)], co[face[0]]);
    face.forEach((v, i) => {
      const after = far(co[v], co[face[(i + 1) % face.length]]);
      const weight = one(after + before);
      for (let k = 0; k < 3; k++) c[k] = one(c[k] + one(one(co[v][k]) * weight));
      total = one(total + weight);
      before = after;
    });
    return total ? c.map((x) => one(x * one(1 / total))) : faceCenter(mesh, face);
  });
  if (kind === 'edge') {
    return (key) => {
      const out = new Map();
      const e = edges.get(key);
      // Across faces only, when it may: the price goes by the first points of the two edges and the middle of the face.
      if (faceStep) {
        for (const f of [...e.faces].reverse()) if (!hf.has(f)) {
          const keys = faceKeys(mesh.faces[f]);
          const at = keys.indexOf(key);
          for (let i = 1; i < keys.length; i++) { const k = keys[(at + i) % keys.length]; if (!out.has(k) && !he.has(k)) out.set(k, topology ? 1 : bend(co[e.a], co[edges.get(k).a], centers[f])); }
        }
        return out;
      }
      for (const [v, from] of [[e.a, e.b], [e.b, e.a]]) for (const k of around[v]) {
        if (k === key || he.has(k)) continue;
        const o = edges.get(k);
        out.set(k, topology ? 1 : bend(co[from], co[v], co[o.a === v ? o.b : o.a]));
      }
      return out;
    };
  }
  const through = (f, g, e) => {
    const [p, d, q, r] = [co[e.a], v3.sub(co[e.b], co[e.a]), centers[f], v3.sub(centers[g], centers[f])];
    const [a, b, c, w] = [v3.dot(d, d), v3.dot(d, r), v3.dot(r, r), v3.sub(p, q)];
    const den = a * c - b * b;
    const t = den > 1e-14 ? (b * v3.dot(r, w) - c * v3.dot(d, w)) / den : 0.5;
    return v3.add(p, v3.mul(d, Math.max(0, Math.min(1, t)))).map(one);
  };
  // Inside the two end faces the way costs nothing.
  const half = (f) => (ends.includes(f) ? 0 : 1);
  return (f) => {
    const out = new Map();
    for (const key of faceKeys(mesh.faces[f])) {
      const e = edges.get(key);
      for (const g of e.faces) if (g !== f && !hf.has(g) && !out.has(g)) out.set(g, topology ? 1 : bend(centers[f], through(f, g, e), centers[g], half(f), half(g)));
    }
    if (faceStep) for (const v of mesh.faces[f]) for (const g of facesAt[v]) if (g !== f && !out.has(g)) out.set(g, topology ? 1 : bend(centers[f], co[v], centers[g], half(f), half(g)));
    return out;
  };
}

/** The way from one element to another over the surface, both ends included; null when there is none. `fill`: everything on any shortest way. */
export function shortestPath(mesh, kind, from, to, { faceStep = false, topology = false, fill = false } = {}) {
  const next = graph(mesh, kind, { faceStep, topology, ends: [from, to] });
  const run = (start, end) => {
    const dist = new Map([[start, 0]]);
    const before = new Map();
    const done = new Set();
    const heap = [];
    const push = (cost, x) => {
      let i = heap.length;
      for (; i > 0; i = (i - 1) >> 1) { const up = heap[(i - 1) >> 1]; if (cost >= up[0]) break; heap[i] = up; }
      heap[i] = [cost, x];
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (!heap.length) return top;
      for (let i = 0; ;) {
        let best = i;
        let low = last[0];
        for (const j of [i * 2 + 1, i * 2 + 2]) if (j < heap.length && heap[j][0] < low) { best = j; low = heap[j][0]; }
        if (best === i) { heap[i] = last; return top; }
        heap[i] = heap[best];
        i = best;
      }
    };
    push(0, start);
    while (heap.length) {
      const [, x] = pop();
      if (x === end) break;
      if (done.has(x)) continue;
      done.add(x);
      for (const [y, cost] of next(x)) {
        if (done.has(y)) continue;
        const total = Math.fround(dist.get(x) + cost);
        if (total < (dist.get(y) ?? Infinity)) { dist.set(y, total); before.set(y, x); push(total, y); }
      }
    }
    return { dist, before };
  };
  if (fill) {
    // What lies between: steps from both ends that add up to the least.
    if (kind === 'edge') {
      // The vertices between any end of one and any end of the other, and the edges among them.
      const verts = new Set();
      for (const a of keyEnds(from)) for (const b of keyEnds(to)) for (const v of shortestPath(mesh, 'vert', a, b, { fill: true }) ?? []) verts.add(v);
      return verts.size ? [from, ...[...edgeMap(mesh).keys()].filter((key) => key !== from && key !== to && keyEnds(key).every((v) => verts.has(v))), to] : null;
    }
    const count = graph(mesh, kind, { topology: true });
    const steps = (start) => { const d = new Map([[start, 0]]); const queue = [start]; for (let i = 0; i < queue.length; i++) for (const y of count(queue[i]).keys()) if (!d.has(y)) { d.set(y, d.get(queue[i]) + 1); queue.push(y); } return d; };
    const [a, b] = [steps(from), steps(to)];
    if (!a.has(to)) return null;
    return [...a.keys()].filter((x) => b.has(x) && a.get(x) + b.get(x) <= a.get(to)).sort((x, y) => a.get(x) - a.get(y));
  }
  const { before } = run(from, to);
  if (from !== to && !before.has(to)) return null;
  const path = [to];
  while (path[0] !== from) path.unshift(before.get(path[0]));
  return path;
}

/** `skip` left out, `nth` kept, and so on: whether the one at this depth stays. */
export const intervalTest = (depth, { skip = 0, nth = 1, offset = 0 }) => { const all = skip + nth; return skip === 0 || ((offset + depth) % all + all) % all >= skip; };

/**
 * Selects the shortest way from one element to another. `tag`: what happens to the edges on it: SELECT, SEAM, SHARP, CREASE, BEVEL, FREESTYLE.
 * Returns the path, or null.
 */
export function selectPath(mesh, from, to, opts = {}) {
  const { tag = 'SELECT' } = opts;
  const kind = modeOf(mesh);
  const path = shortestPath(mesh, kind, from, to, opts);
  if (!path) return null;
  if (kind === 'edge' && tag !== 'SELECT') {
    const name = tag.toLowerCase();
    mesh.marks ??= {};
    const marks = mesh.marks[name] ??= {};
    const on = path.every((key) => marks[key]);
    for (const key of path) if (on) delete marks[key]; else marks[key] = name === 'crease' || name === 'bevel' ? 1 : true;
    return path;
  }
  // A way that is selected already comes off.
  const now = new Set(selectionOf(mesh));
  if (path.every((x) => now.has(x))) { deselectElements(mesh, path); return path; }
  const kept = path.filter((x, i) => x === from || x === to || intervalTest(i + (opts.skip ?? 0), opts));
  const ends = kept.filter((x) => x !== to);
  const keep = selectionOf(mesh).filter((x) => x !== to);
  const list = [...new Set([...keep, ...ends, to])];
  selectElements(mesh, kind === 'vert' ? { verts: list } : kind === 'edge' ? { edges: list } : { faces: list });
  return path;
}

/** Deselects every other selected element, counted from the active one outward. */
export function selectNth(mesh, opts) {
  const kind = modeOf(mesh);
  const chosen = new Set(selectionOf(mesh));
  const start = activeElement(mesh);
  if (start == null) return false;
  const next = graph(mesh, kind, { topology: true, faceStep: false });
  const depth = new Map([[start, 0]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) for (const x of next(queue[i]).keys()) if (chosen.has(x) && !depth.has(x)) { depth.set(x, depth.get(queue[i]) + 1); queue.push(x); }
  deselectElements(mesh, [...depth].filter(([, d]) => !intervalTest(d, opts)).map(([x]) => x));
  return true;
}

/** Steps on from the last two picked: the element that lies as far and the same way again. `back` drops the last one. */
export function selectNextItem(mesh, back = false) {
  const kind = modeOf(mesh);
  const picked = kind === 'edge' ? (mesh.selE ?? selectionOf(mesh)) : selectionOf(mesh);
  if (back) {
    if (picked.length < 2) return false;
    const rest = picked.slice(0, -1);
    selectElements(mesh, kind === 'vert' ? { verts: rest } : kind === 'edge' ? { edges: rest } : { faces: rest });
    return true;
  }
  if (picked.length < 2) return false;
  const [a, b] = picked.slice(-2);
  const steps = shortestPath(mesh, kind, a, b, { topology: true });
  if (!steps) return false;
  const far = steps.length - 1;
  const at = (x) => (kind === 'vert' ? mesh.verts[x] : kind === 'edge' ? v3.lerp(...keyEnds(x).map((v) => mesh.verts[v]), 0.5) : faceCenter(mesh, mesh.faces[x]));
  const next = graph(mesh, kind, { topology: true });
  const depth = new Map([[b, 0]]);
  const queue = [b];
  for (let i = 0; i < queue.length; i++) { const d = depth.get(queue[i]); if (d === far) continue; for (const x of next(queue[i]).keys()) if (!depth.has(x)) { depth.set(x, d + 1); queue.push(x); } }
  const size = (x) => (kind === 'vert' ? 0 : kind === 'edge' ? v3.dist(...keyEnds(x).map((v) => mesh.verts[v])) : mesh.faces[x].length);
  const had = new Set(picked);
  // Where it would be going straight on; the surface may bend away from there.
  const goal = v3.add(at(b), v3.sub(at(b), at(a)));
  const found = [...depth].filter(([x, d]) => d === far && !had.has(x) && (kind !== 'face' || size(x) === size(b))).map(([x]) => [x, v3.dist(at(x), goal)]).sort((p, q) => p[1] - q[1])[0];
  if (!found) return false;
  const list = [...picked, found[0]];
  selectElements(mesh, kind === 'vert' ? { verts: list } : kind === 'edge' ? { edges: list } : { faces: list });
  return true;
}

/** Elements where a boolean attribute is on. `values`: one per element of `domain` (POINT, EDGE in edge order, FACE, CORNER). */
export function selectByValues(mesh, domain, values) {
  if (domain === 'POINT') selectElements(mesh, { verts: mesh.verts.flatMap((_, i) => (values[i] ? [i] : [])) }, true);
  else if (domain === 'EDGE') selectElements(mesh, { edges: [...edgeMap(mesh).keys()].filter((_, i) => values[i]) }, true);
  else if (domain === 'FACE') selectElements(mesh, { faces: mesh.faces.flatMap((_, f) => (values[f] ? [f] : [])) }, true);
  else return false;
  return true;
}
