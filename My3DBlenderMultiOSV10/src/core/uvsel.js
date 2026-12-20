// What is selected in the UV editor. Without sync the selection belongs to face corners: mesh.uvSel and mesh.uvSelE hold 'face:corner' of the selected
// points and of the edges that start there, and only faces selected in the mesh show up. With sync (doc.uvSync) it is the mesh's own.
// doc.uvSelectMode: VERTEX, EDGE, FACE or ISLAND. doc.uvSticky: which corners go together: SHARED_LOCATION, SHARED_VERTEX or DISABLED.
import { edgeKey, edgeMap, faceArea, selectedEdges, selectedFaces, setEdgeSelection, setFaceSelection, v3 } from './mesh.js';
import { activeElement, edgeLoopKeys, boundaryKeys, edgeRingOf, faceKeys, keyEnds, selectElements, selectPath, selectionOf } from './meshsel.js';

export const UV_MODES = ['VERTEX', 'EDGE', 'FACE', 'ISLAND'];
export const STICKY = ['SHARED_LOCATION', 'SHARED_VERTEX', 'DISABLED'];
const KIND = { VERTEX: 'vert', EDGE: 'edge', FACE: 'face', ISLAND: 'face' };
const NEAR = 1e-4;
export const uvModeOf = (doc, mesh) => (doc.uvSync ? { vert: 'VERTEX', edge: 'EDGE', face: 'FACE' }[mesh.selMode ?? 'vert'] : doc.uvSelectMode ?? 'VERTEX');

/** The faces the UV editor shows: with sync all that are not hidden, else those selected in the mesh (every one while nothing is). */
export function uvFaces(doc, mesh) {
  if (!mesh.uvs) return [];
  const hidden = new Set(mesh.hideF ?? []);
  const chosen = doc.uvSync || doc.mode !== 'EDIT' ? [] : selectedFaces(mesh);
  return (chosen.length ? chosen : mesh.faces.map((_, f) => f)).filter((f) => mesh.uvs[f] && !hidden.has(f));
}

/**
 * The UV map as a flat mesh of its own: one vertex for each point. `join`: which corners are one point: 'SHARED_LOCATION' (one vertex, one place),
 * 'SHARED_VERTEX' (one vertex) or 'DISABLED' (none).
 * Returns { mesh, faces (numbers in the real mesh), points (per face), corners (per point [f, i]) }.
 */
export function flatUVs(mesh, faces, join = 'SHARED_LOCATION') {
  const verts = [];
  const corners = [];
  const at = new Map();
  const points = faces.map((f) => mesh.faces[f].map((v, i) => {
    const uv = mesh.uvs[f][i];
    if (!at.has(v)) at.set(v, []);
    const list = at.get(v);
    const same = join === 'DISABLED' ? undefined : list.find((p) => join === 'SHARED_VERTEX' || (Math.abs(verts[p][0] - uv[0]) <= NEAR && Math.abs(verts[p][1] - uv[1]) <= NEAR));
    if (same !== undefined) { corners[same].push([f, i]); return same; }
    verts.push([uv[0], uv[1], 0]);
    corners.push([[f, i]]);
    list.push(verts.length - 1);
    return verts.length - 1;
  }));
  return { mesh: { verts, faces: points, loose: [], uvs: null, vgroups: [], shapeKeys: [], selV: [], selF: [], selMode: 'vert' }, faces, points, corners };
}

/** The flat mesh with the selection in it. `save()` writes that back; `kind` is the element the mode works on. */
export function openUVs(doc, mesh, join = doc.uvSync ? 'SHARED_VERTEX' : doc.uvSticky ?? 'SHARED_LOCATION') {
  const flat = flatUVs(mesh, uvFaces(doc, mesh), join);
  const mode = uvModeOf(doc, mesh);
  const kind = KIND[mode];
  const m = flat.mesh;
  m.selMode = kind;
  if (doc.uvSync) {
    const verts = new Set(mesh.selV);
    if (kind === 'vert') selectElements(m, { verts: flat.corners.flatMap((list, p) => (list.some(([f, i]) => verts.has(mesh.faces[f][i])) ? [p] : [])) });
    else if (kind === 'edge') { const keys = new Set(selectedEdges(mesh).map((e) => edgeKey(e.a, e.b))); selectElements(m, { edges: flat.faces.flatMap((f, k) => faceKeys(mesh.faces[f]).flatMap((key, i) => (keys.has(key) ? [faceKeys(m.faces[k])[i]] : []))) }); } else { const set = new Set(mesh.selF); selectElements(m, { faces: flat.faces.flatMap((f, k) => (set.has(f) ? [k] : [])) }); }
  } else {
    const on = mesh.uvSel ?? {};
    const onE = mesh.uvSelE;
    const edgeOn = (f, i, n) => (onE ? Boolean(onE[`${f}:${i}`]) : Boolean(on[`${f}:${i}`] && on[`${f}:${(i + 1) % n}`]));
    if (kind === 'vert') selectElements(m, { verts: flat.corners.flatMap((list, p) => (list.some(([f, i]) => on[`${f}:${i}`]) ? [p] : [])) });
    else if (kind === 'edge') selectElements(m, { edges: flat.faces.flatMap((f, k) => faceKeys(m.faces[k]).filter((_, i, all) => edgeOn(f, i, all.length))) });
    else selectElements(m, { faces: flat.faces.flatMap((f, k) => (mesh.faces[f].every((_, i, all) => edgeOn(f, i, all.length)) ? [k] : [])) });
  }
  return { ...flat, kind, mode, save: () => saveUVs(doc, mesh, flat, kind) };
}

function saveUVs(doc, mesh, flat, kind) {
  const m = flat.mesh;
  if (doc.uvSync) {
    if (kind === 'vert') selectElements(mesh, { verts: [...new Set(m.selV.flatMap((p) => flat.corners[p].map(([f, i]) => mesh.faces[f][i])))] });
    else if (kind === 'edge') { const keys = new Set(selectionOf(m)); setEdgeSelection(mesh, new Set(flat.faces.flatMap((f, k) => faceKeys(m.faces[k]).flatMap((key, i) => (keys.has(key) ? [faceKeys(mesh.faces[f])[i]] : []))))); } else selectElements(mesh, { faces: m.selF.map((k) => flat.faces[k]) });
    return;
  }
  const verts = new Set(m.selV);
  const faces = new Set(m.selF);
  const keys = kind === 'edge' ? new Set(selectionOf(m)) : null;
  const on = {};
  const onE = {};
  // The face mode marks the corners next to it too, as they move along, but no edges of other faces.
  if (kind === 'face') for (const k of faces) for (const p of m.faces[k]) verts.add(p);
  if (keys) for (const key of keys) for (const p of keyEnds(key)) verts.add(p);
  flat.faces.forEach((f, k) => {
    const ring = m.faces[k];
    ring.forEach((p, i) => {
      if (!verts.has(p)) return;
      on[`${f}:${i}`] = true;
      const q = ring[(i + 1) % ring.length];
      if (keys ? keys.has(edgeKey(p, q)) : kind === 'face' ? faces.has(k) : verts.has(q)) onE[`${f}:${i}`] = true;
    });
  });
  mesh.uvSel = on;
  mesh.uvSelE = onE;
  for (const name of ['uvSel', 'uvSelE']) if (!Object.keys(mesh[name]).length) delete mesh[name];
}

/** The corners the tools work on, [f, i]: what is selected among the faces shown. */
export function selectedCorners(doc, mesh) {
  const faces = uvFaces(doc, mesh);
  if (!doc.uvSync) return mesh.uvSel ? faces.flatMap((f) => mesh.faces[f].flatMap((_, i) => (mesh.uvSel[`${f}:${i}`] ? [[f, i]] : []))) : [];
  if (mesh.selMode === 'face') { const set = new Set(mesh.selF); return faces.filter((f) => set.has(f)).flatMap((f) => mesh.faces[f].map((_, i) => [f, i])); }
  const set = new Set(mesh.selMode === 'edge' ? selectedEdges(mesh).flatMap((e) => [e.a, e.b]) : mesh.selV);
  return faces.flatMap((f) => mesh.faces[f].flatMap((v, i) => (set.has(v) ? [[f, i]] : [])));
}
/** The faces all of whose corners are selected. */
export function selectedUVFaces(doc, mesh) {
  const count = new Map();
  for (const [f] of selectedCorners(doc, mesh)) count.set(f, (count.get(f) ?? 0) + 1);
  return [...count].filter(([f, n]) => n === mesh.faces[f].length).map(([f]) => f);
}
/** Selects exactly these corners, [f, i], on their own (edges go with both their ends). */
export function setCorners(mesh, corners) {
  const keys = new Set(corners.map(([f, i]) => `${f}:${i}`));
  mesh.uvSel = Object.fromEntries([...keys].map((key) => [key, true]));
  mesh.uvSelE = Object.fromEntries(corners.filter(([f, i]) => keys.has(`${f}:${(i + 1) % mesh.faces[f].length}`)).map(([f, i]) => [`${f}:${i}`, true]));
  for (const name of ['uvSel', 'uvSelE']) if (!Object.keys(mesh[name]).length) delete mesh[name];
}

// ─────────────── islands

/** Faces that hang together in the map: lists of numbers into `flat.faces`. Faces hang together across an edge with both ends in common. */
export function flatIslands(flat) {
  const { faces } = flat.mesh;
  const parent = faces.map((_, k) => k);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (const e of edgeMap(flat.mesh).values()) for (let i = 1; i < e.faces.length; i++) parent[find(e.faces[i])] = find(e.faces[0]);
  const out = new Map();
  faces.forEach((_, k) => { const r = find(k); if (!out.has(r)) out.set(r, []); out.get(r).push(k); });
  return [...out.values()];
}
/** The islands among these faces, as lists of face numbers. */
export function uvIslandsOf(mesh, faces) {
  const flat = flatUVs(mesh, faces);
  return flatIslands(flat).map((list) => list.map((k) => flat.faces[k]));
}
/** Selected faces grow to their whole islands in island mode. */
const whole = (view, every = false) => { if (view.mode !== 'ISLAND') return view; const on = new Set(view.mesh.selF); if (on.size) selectElements(view.mesh, { faces: flatIslands(view).filter((list) => list[every ? 'every' : 'some']((k) => on.has(k))).flat() }); return view; };

// ─────────────── what is under the pointer

const distTo = (p, a, b) => { const [dx, dy] = [b[0] - a[0], b[1] - a[1]]; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]); };
export const insideUV = (ring, p) => { let on = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = [ring[i], ring[j]]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) on = !on; } return on; };
const middle = (ring) => [0, 1].map((k) => ring.reduce((s, p) => s + p[k], 0) / ring.length);

/** The corner nearest to a place, as { f, i, dist }. Corners that are not selected come first among equals. */
export function nearestCorner(mesh, faces, at, limit = Infinity) {
  let best = null;
  for (const f of faces) mesh.uvs[f].forEach((uv, i) => {
    let dist = Math.hypot(uv[0] - at[0], uv[1] - at[1]);
    // Of several at one place the one whose face reaches towards the pointer.
    const ring = mesh.uvs[f];
    const [p, q] = [ring[(i + ring.length - 1) % ring.length], ring[(i + 1) % ring.length]];
    const c = [(p[0] + q[0]) / 2 - uv[0], (p[1] + q[1]) / 2 - uv[1]];
    const lean = dist ? (c[0] * (at[0] - uv[0]) + c[1] * (at[1] - uv[1])) / (Math.hypot(...c) * dist || 1) : 0;
    if (dist > limit) return;
    if (!best || dist < best.dist - 1e-9 || (dist < best.dist + 1e-9 && lean > best.lean)) best = { f, i, dist, lean };
  });
  return best;
}
export function nearestEdge(mesh, faces, at, limit = Infinity) {
  let best = null;
  for (const f of faces) mesh.uvs[f].forEach((uv, i, ring) => { const dist = distTo(at, uv, ring[(i + 1) % ring.length]); if (dist <= limit && (!best || dist < best.dist - 1e-12)) best = { f, i, dist }; });
  return best;
}
/** The face under a place, else the one whose middle is nearest. */
export function nearestFace(mesh, faces, at, limit = Infinity) {
  let best = null;
  for (const f of faces) {
    const c = middle(mesh.uvs[f]);
    const inside = insideUV(mesh.uvs[f], at);
    const dist = inside ? 0 : Math.min(...mesh.uvs[f].map((uv, i, ring) => distTo(at, uv, ring[(i + 1) % ring.length])));
    const far = Math.hypot(c[0] - at[0], c[1] - at[1]);
    if (dist <= limit && (!best || dist < best.dist || (dist === best.dist && far < best.far))) best = { f, dist, far };
  }
  return best;
}

/** Elements as the mode has them, from corners, edges ([f, i] of their start) or faces of the real mesh. */
function elements(view, { corners = [], edges = [], faces = [] }) {
  const row = new Map(view.faces.map((f, k) => [f, k]));
  const m = view.mesh;
  if (view.kind === 'vert') return { verts: [...new Set([...corners, ...edges.flatMap(([f, i]) => [[f, i], [f, (i + 1) % m.faces[row.get(f)].length]])].map(([f, i]) => m.faces[row.get(f)][i]))] };
  if (view.kind === 'edge') return { edges: [...new Set(edges.map(([f, i]) => faceKeys(m.faces[row.get(f)])[i]))] };
  return { faces: faces.map((f) => row.get(f)) };
}
const listOf = (what) => what.verts ?? what.edges ?? what.faces;
function change(view, what, how) {
  const m = view.mesh;
  if (view.mode === 'ISLAND' && what.faces?.length) { const on = new Set(what.faces); what = { faces: flatIslands(view).filter((l) => l.some((k) => on.has(k))).flat() }; }
  const list = listOf(what);
  const now = new Set(selectionOf(m));
  const off = how === 'sub' || (how === 'toggle' && list.length && list.every((x) => now.has(x)));
  if (!off) selectElements(m, what, how !== 'set');
  else { const gone = new Set(list); const rest = [...now].filter((x) => !gone.has(x)); selectElements(m, { [Object.keys(what)[0]]: rest }); }
}

/** Selects what lies at a place. `how`: set, add, sub or toggle. Returns whether something was hit. */
export function pickUV(doc, mesh, at, { how = 'set', limit = Infinity, emptyClears = false, pass = false } = {}) {
  const view = openUVs(doc, mesh);
  const hit = view.kind === 'vert' ? nearestCorner(mesh, view.faces, at, limit) : view.kind === 'edge' ? nearestEdge(mesh, view.faces, at, limit) : nearestFace(mesh, view.faces, at, limit);
  if (!hit) { if (!emptyClears || how !== 'set' || !selectionOf(view.mesh).length) return false; selectElements(view.mesh, {}); view.save(); return true; }
  const what = elements(view, view.kind === 'face' ? { faces: [hit.f] } : { corners: [[hit.f, hit.i]], edges: view.kind === 'edge' ? [[hit.f, hit.i]] : [] });
  // A press on something selected leaves the rest selected, so that it can be dragged.
  if (pass && how === 'set') { const now = new Set(selectionOf(view.mesh)); if (listOf(what).every((x) => now.has(x))) return true; }
  change(view, what, how);
  view.save();
  return true;
}

/** Selects what lies in an area: `inside(uv)`, with edges counting when `crosses(a, b)`. */
export function areaUV(doc, mesh, inside, { how = 'set', crosses = null, pinned = false } = {}) {
  const view = openUVs(doc, mesh);
  const pin = (f, i) => !pinned || mesh.uvPins?.[`${f}:${i}`];
  const what = { corners: [], edges: [], faces: [] };
  for (const f of view.faces) {
    const ring = mesh.uvs[f];
    if (view.kind === 'vert') ring.forEach((uv, i) => { if (pin(f, i) && inside(uv)) what.corners.push([f, i]); });
    else if (view.kind === 'edge') {
      // Edges wholly inside; where there are none, those the area touches.
      ring.forEach((uv, i) => { const b = ring[(i + 1) % ring.length]; if (inside(uv) && inside(b)) what.edges.push([f, i]); });
    } else if (inside(middle(ring))) what.faces.push(f);
  }
  if (view.kind === 'edge' && !what.edges.length && crosses) for (const f of view.faces) mesh.uvs[f].forEach((uv, i, ring) => { if (crosses(uv, ring[(i + 1) % ring.length])) what.edges.push([f, i]); });
  change(view, elements(view, what), how);
  view.save();
  return true;
}
export const crossesBox = (x0, y0, x1, y1) => (a, b) => { let [s, t] = [0, 1]; for (const [p, q, lo, hi] of [[a[0], b[0], x0, x1], [a[1], b[1], y0, y1]]) { const d = q - p; if (Math.abs(d) < 1e-12) { if (p < lo || p > hi) return false; continue; } const [u, v] = [(lo - p) / d, (hi - p) / d].sort((x, y) => x - y); s = Math.max(s, u); t = Math.min(t, v); } return s <= t; };
export const crossesCircle = (c, r) => (a, b) => distTo(c, a, b) <= r;

// ─────────────── all, more, less, linked

export function selectAllUVs(doc, mesh, action = 'TOGGLE') {
  const view = openUVs(doc, mesh);
  const m = view.mesh;
  const all = view.kind === 'vert' ? m.verts.map((_, p) => p) : view.kind === 'edge' ? [...edgeMap(m).keys()] : m.faces.map((_, k) => k);
  const now = new Set(selectionOf(m));
  const name = { vert: 'verts', edge: 'edges', face: 'faces' }[view.kind];
  const how = action === 'TOGGLE' ? (now.size ? 'DESELECT' : 'SELECT') : action;
  selectElements(m, { [name]: how === 'SELECT' ? all : how === 'INVERT' ? all.filter((x) => !now.has(x)) : [] });
  view.save();
  return true;
}

/** One ring of elements more or less. */
export function growUVs(doc, mesh, less = false) {
  const view = openUVs(doc, mesh, doc.uvSync ? 'SHARED_VERTEX' : 'SHARED_LOCATION');
  const m = view.mesh;
  const on = new Set(view.kind === 'face' ? m.selF : view.kind === 'edge' ? selectionOf(m).flatMap(keyEnds) : m.selV);
  if (!on.size) return false;
  if (view.kind === 'face') {
    const verts = new Set();
    m.faces.forEach((face, k) => { if (on.has(k) !== less) for (const p of face) verts.add(p); });
    selectElements(m, { faces: m.faces.flatMap((face, k) => { const near = face.some((p) => verts.has(p)); return (less ? on.has(k) && !near : on.has(k) || near) ? [k] : []; }) });
  } else if (!less) {
    const verts = new Set(on);
    if (doc.uvSync) { for (const face of m.faces) if (face.some((p) => on.has(p))) for (const p of face) verts.add(p); } else for (const face of m.faces) face.forEach((p, i) => { const q = face[(i + 1) % face.length]; if (on.has(p) !== on.has(q)) { verts.add(p); verts.add(q); } });
    selectElements(m, { verts: [...verts] });
  } else {
    const gone = new Set();
    for (const face of m.faces) if (face.some((p) => !on.has(p))) for (const p of face) gone.add(p);
    selectElements(m, { verts: [...on].filter((p) => !gone.has(p)) });
  }
  view.save();
  return true;
}

/** Whole islands: those with something selected, or the one at a place. */
export function linkedUVs(doc, mesh, { at = null, how = 'add' } = {}) {
  const view = openUVs(doc, mesh, doc.uvSync ? 'SHARED_VERTEX' : 'SHARED_LOCATION');
  const own = flatUVs(mesh, view.faces);
  const m = view.mesh;
  const row = new Map(view.faces.map((f, k) => [f, k]));
  let start;
  if (at) { const hit = nearestFace(mesh, view.faces, at); if (!hit) return false; start = new Set([row.get(hit.f)]); } else { const on = new Set(view.kind === 'edge' ? selectionOf(m).flatMap(keyEnds) : m.selV); const keys = view.kind === 'edge' ? new Set(selectionOf(m)) : null; start = new Set(view.kind === 'face' ? m.selF : keys ? m.faces.flatMap((face, k) => (faceKeys(face).some((key) => keys.has(key)) ? [k] : [])) : m.faces.flatMap((face, k) => (face.some((p) => on.has(p)) ? [k] : []))); }
  if (!start.size) return false;
  const faces = flatIslands(own).filter((list) => list.some((k) => start.has(k))).flat();
  const what = view.kind === 'vert' ? { verts: [...new Set(faces.flatMap((k) => m.faces[k]))] } : view.kind === 'edge' ? { edges: [...new Set(faces.flatMap((k) => faceKeys(m.faces[k])))] } : { faces };
  change(view, what, how);
  view.save();
  return true;
}

// ─────────────── loops, rings and ways

/** The loop or the ring through the edge at a place. */
export function loopUVs(doc, mesh, at, { ring = false, extend = false, limit = Infinity } = {}) {
  const view = openUVs(doc, mesh);
  const near = nearestEdge(mesh, view.faces, at, limit);
  if (!near) return false;
  const own = view.mesh.faces.length ? flatUVs(mesh, view.faces) : view;
  const k = view.faces.indexOf(near.f);
  const start = faceKeys(own.mesh.faces[k])[near.i];
  const edges = edgeMap(own.mesh);
  const sides = (keys) => keys.flatMap((key) => edges.get(key).faces.flatMap((g) => faceKeys(own.mesh.faces[g]).flatMap((x, i) => (x === key ? [[own.faces[g], i]] : []))));
  let what;
  if (view.kind === 'face') { const { quads } = edgeRingOf(own.mesh, start, edges); if (!quads.length) return false; what = { faces: quads }; } else {
    const keys = ring ? edgeRingOf(own.mesh, start, edges).keys : edges.get(start).faces.length === 1 ? straightRim(own.mesh, start) : edgeLoopKeys(own.mesh, start);
    what = elements(view, { edges: sides(keys) });
  }
  change(view, what, extend ? 'add' : 'set');
  view.save();
  return true;
}
/** Along the border of an island as far as it goes. */
function straightRim(m, start) { const run = edgeLoopKeys(m, start); return run.length > 1 ? run : boundaryKeys(m, start); }

/** The shortest way between the two elements selected, or from the active one to the one at a place. */
export function pathUVs(doc, mesh, { at = null, from = null, ...opts } = {}) {
  const view = openUVs(doc, mesh, doc.uvSync ? 'SHARED_VERTEX' : 'SHARED_LOCATION');
  const m = view.mesh;
  const now = selectionOf(m);
  let [a, b] = now;
  if (at) {
    const hit = view.kind === 'vert' ? nearestCorner(mesh, view.faces, at) : view.kind === 'edge' ? nearestEdge(mesh, view.faces, at) : nearestFace(mesh, view.faces, at);
    if (!hit) return false;
    [b] = listOf(elements(view, view.kind === 'face' ? { faces: [hit.f] } : { corners: [[hit.f, hit.i]], edges: view.kind === 'edge' ? [[hit.f, hit.i]] : [] }));
    a = from ? listOf(elements(view, view.kind === 'face' ? { faces: [from[0]] } : { corners: [from], edges: view.kind === 'edge' ? [from] : [] }))[0] : activeElement(m) ?? now.at(-1);
    if (a === undefined || a === null) { change(view, { [{ vert: 'verts', edge: 'edges', face: 'faces' }[view.kind]]: [b] }, 'set'); view.save(); return true; }
  } else if (now.length !== 2) return null;
  if (!selectPath(m, a, b, opts)) return false;
  whole(view).save();
  return true;
}

// ─────────────── by kind

export function selectPinned(doc, mesh) {
  const pins = mesh.uvPins ?? {};
  if (!Object.keys(pins).length) return false;
  const view = openUVs(doc, mesh);
  const on = view.faces.flatMap((f) => mesh.faces[f].flatMap((_, i) => (pins[`${f}:${i}`] ? [[f, i]] : [])));
  if (!on.length) return false;
  const row = new Map(view.faces.map((f, k) => [f, k]));
  selectElements(view.mesh, { verts: [...new Set(on.map(([f, i]) => view.mesh.faces[row.get(f)][i]))] }, true);
  view.save();
  return true;
}

const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** The area of a ring, with its sign. */
export const areaUVOf = (ring) => { let s = 0; for (let i = 0; i < ring.length; i++) { const [a, b] = [ring[i], ring[(i + 1) % ring.length]]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
/** A ring cut into triangles, by its ears. */
export function earsOf(ring) {
  const turn = areaUVOf(ring) < 0 ? -1 : 1;
  const left = ring.map((_, i) => i);
  const out = [];
  while (left.length > 3) {
    const n = left.length;
    let at = left.findIndex((_, i) => {
      const [a, b, c] = [ring[left[(i + n - 1) % n]], ring[left[i]], ring[left[(i + 1) % n]]];
      if (cross2(a, b, c) * turn <= 1e-14) return false;
      return !left.some((j) => { const p = ring[j]; return p !== a && p !== b && p !== c && cross2(a, b, p) * turn >= 0 && cross2(b, c, p) * turn >= 0 && cross2(c, a, p) * turn >= 0; });
    });
    if (at < 0) at = 0;
    out.push([left[(at + n - 1) % n], left[at], left[(at + 1) % n]]);
    left.splice(at, 1);
  }
  out.push([...left]);
  return out;
}
/** Whether two triangles share more than their rims. */
function trianglesMeet(p, q, slack) {
  for (const [s, t] of [[p, q], [q, p]]) {
    const turn = cross2(...s) < 0 ? -1 : 1;
    for (let i = 0; i < 3; i++) { const [a, b] = [s[i], s[(i + 1) % 3]]; const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; if (t.every((x) => (cross2(a, b, x) * turn) / len <= slack)) return false; }
  }
  return true;
}
/** Pairs of faces (numbers of the real mesh) that lie over each other. */
export function overlapPairs(mesh, faces, slack = 1e-5) {
  const tris = faces.flatMap((f) => earsOf(mesh.uvs[f]).map((t) => t.map((i) => mesh.uvs[f][i])).filter((t) => Math.abs(cross2(...t)) > 1e-12).map((t) => ({ f, t, x0: Math.min(...t.map((p) => p[0])), x1: Math.max(...t.map((p) => p[0])), y0: Math.min(...t.map((p) => p[1])), y1: Math.max(...t.map((p) => p[1])) })));
  tris.sort((a, b) => a.x0 - b.x0);
  const out = new Map();
  const live = [];
  for (const b of tris) {
    for (let i = live.length - 1; i >= 0; i--) if (live[i].x1 <= b.x0) live.splice(i, 1);
    for (const a of live) {
      if (a.f === b.f || a.y1 <= b.y0 || b.y1 <= a.y0) continue;
      const key = a.f < b.f ? `${a.f}_${b.f}` : `${b.f}_${a.f}`;
      if (!out.has(key) && trianglesMeet(a.t, b.t, slack)) out.set(key, [a.f, b.f]);
    }
    live.push(b);
  }
  return [...out.values()];
}
export function selectOverlap(doc, mesh, extend = false) {
  const found = [...new Set(overlapPairs(mesh, uvFaces(doc, mesh)).flat())];
  // Just the faces' own corners, so that they come off what they hang on.
  if (!doc.uvSync) {
    const held = mesh.uvSelE ?? {};
    const own = new Set(found);
    setCorners(mesh, [...(extend ? selectedCorners(doc, mesh) : []), ...found.flatMap((f) => mesh.faces[f].map((_, i) => [f, i]))]);
    if (extend && KIND[uvModeOf(doc, mesh)] === 'face' && mesh.uvSelE) for (const key of Object.keys(mesh.uvSelE)) if (!held[key] && !own.has(parseInt(key, 10))) delete mesh.uvSelE[key];
    return true;
  }
  selectElements(mesh, { faces: found }, extend);
  return true;
}

/** Keeps only faces all of whose corners are selected, so that they come off what they hang on. */
export function splitSelection(doc, mesh) {
  if (doc.uvSync || !mesh.uvSel) return false;
  const faces = new Set(selectedUVFaces(doc, mesh));
  const before = Object.keys(mesh.uvSel).length;
  const left = [...faces].flatMap((f) => mesh.faces[f].map((_, i) => [f, i]));
  setCorners(mesh, left);
  return left.length !== before;
}

/** What a kind of likeness can measure, by select mode. */
export const UV_SIMILAR = { VERTEX: ['PIN'], EDGE: ['LENGTH', 'LENGTH_3D', 'PIN'], FACE: ['AREA', 'AREA_3D', 'MATERIAL', 'OBJECT', 'SIDES', 'WINDING', 'PIN'], ISLAND: ['AREA', 'AREA_3D', 'FACE'] };
/** Selects what is like the selected elements. `scale`: what the model is scaled by, for lengths and areas on it. */
export function similarUVs(doc, mesh, { type = null, compare = 'EQUAL', threshold = 0, scale = [1, 1, 1] } = {}) {
  const view = openUVs(doc, mesh, doc.uvSync ? 'SHARED_VERTEX' : 'SHARED_LOCATION');
  const m = view.mesh;
  const now = selectionOf(m);
  if (!now.length) return false;
  const kinds = UV_SIMILAR[view.mode];
  const want = kinds.includes(type) ? type : kinds[0];
  const pins = mesh.uvPins ?? {};
  const sized = { verts: mesh.verts.map((v) => v.map((x, k) => x * scale[k])), faces: mesh.faces };
  const pinned = (p) => view.corners[p].some(([f, i]) => pins[`${f}:${i}`]);
  const uvArea = (k) => Math.abs(areaUVOf(mesh.uvs[view.faces[k]]));
  const area3 = (k) => faceArea(sized, mesh.faces[view.faces[k]]);
  let all;
  let value;
  if (view.kind === 'vert') { all = m.verts.map((_, p) => p); value = (p) => Number(pinned(p)); } else if (view.kind === 'edge') {
    all = [...edgeMap(m).keys()];
    const real = new Map(); view.faces.forEach((f, k) => faceKeys(m.faces[k]).forEach((key, i) => { if (!real.has(key)) real.set(key, [f, i]); }));
    value = (key) => { const [f, i] = real.get(key); const j = (i + 1) % mesh.faces[f].length; if (want === 'PIN') return Number(Boolean(pins[`${f}:${i}`])) + Number(Boolean(pins[`${f}:${j}`])); if (want === 'LENGTH') return Math.hypot(mesh.uvs[f][i][0] - mesh.uvs[f][j][0], mesh.uvs[f][i][1] - mesh.uvs[f][j][1]); return v3.dist(sized.verts[mesh.faces[f][i]], sized.verts[mesh.faces[f][j]]); };
  } else if (view.mode === 'ISLAND') {
    const islands = flatIslands(view);
    const of = new Map(islands.flatMap((list) => list.map((k) => [k, list])));
    const held = new Map();
    all = m.faces.map((_, k) => k);
    value = (k) => { const list = of.get(k); if (!held.has(list)) held.set(list, want === 'FACE' ? list.length : list.reduce((s, x) => s + (want === 'AREA' ? uvArea(x) : area3(x)), 0)); return held.get(list); };
  } else {
    all = m.faces.map((_, k) => k);
    value = (k) => { const f = view.faces[k]; if (want === 'AREA') return uvArea(k); if (want === 'AREA_3D') return area3(k); if (want === 'MATERIAL') return mesh.faceMat?.[f] ?? 0; if (want === 'SIDES') return mesh.faces[f].length; if (want === 'WINDING') return Math.sign(areaUVOf(mesh.uvs[f])) || 1; if (want === 'PIN') return mesh.faces[f].filter((_, i) => pins[`${f}:${i}`]).length; return 0; };
  }
  const wanted = [...new Set(now.map(value))];
  const slack = threshold + 1e-5;
  const [lowest, highest] = [Math.min(...wanted), Math.max(...wanted)];
  const fits = (x) => (compare === 'GREATER' ? x >= lowest - slack : compare === 'LESS' ? x <= highest + slack : wanted.some((w) => Math.abs(w - x) <= slack));
  const found = all.filter((x) => fits(value(x)));
  selectElements(m, { [{ vert: 'verts', edge: 'edges', face: 'faces' }[view.kind]]: found }, true);
  view.save();
  return true;
}

// ─────────────── modes, hiding

/** Switches the kind of element, keeping of the selection what the new kind can show. */
export function setUVMode(doc, mesh, mode) {
  if (doc.uvSync && mode !== 'ISLAND') { const kind = KIND[mode]; return kind; }
  const was = doc.uvSelectMode ?? 'VERTEX';
  doc.uvSelectMode = mode;
  if (!mesh?.uvs || !mesh.uvSel || was === mode) return null;
  const view = openUVs(doc, mesh);
  whole(view, true).save();
  return null;
}

/** Without sync, hiding takes what is selected (or the rest) out of the mesh's selection, so that its faces no longer show. */
export function hideUVs(doc, mesh, unselected = false) {
  const shown = uvFaces(doc, mesh);
  const corners = selectedCorners(doc, mesh);
  const on = new Set(corners.map(([f, i]) => `${f}:${i}`));
  const whole = new Set(selectedUVFaces(doc, mesh));
  const kind = mesh.selMode ?? 'vert';
  if (unselected) {
    const keep = ['VERTEX', 'EDGE'].includes(uvModeOf(doc, mesh)) ? shown.filter((f) => mesh.faces[f].some((_, i) => on.has(`${f}:${i}`))) : [...whole];
    if (!keep.length || keep.length === shown.length) return false;
    selectElements(mesh, { faces: keep });
  } else {
    if (!corners.length) return false;
    const faces = new Set(shown.filter((f) => mesh.faces[f].some((_, i) => on.has(`${f}:${i}`))));
    const touched = uvModeOf(doc, mesh) === 'FACE' || uvModeOf(doc, mesh) === 'ISLAND' ? whole : faces;
    if (kind === 'face') setFaceSelection(mesh, mesh.selF.filter((f) => !touched.has(f)));
    else if (kind === 'edge') { const gone = new Set([...touched].flatMap((f) => faceKeys(mesh.faces[f]).filter((_, i, all) => on.has(`${f}:${i}`) && on.has(`${f}:${(i + 1) % all.length}`)))); setEdgeSelection(mesh, new Set(selectedEdges(mesh).map((e) => edgeKey(e.a, e.b)).filter((key) => !gone.has(key)))); } else { const gone = new Set(corners.filter(([f]) => touched.has(f)).map(([f, i]) => mesh.faces[f][i])); selectElements(mesh, { verts: mesh.selV.filter((v) => !gone.has(v)) }); }
  }
  const left = new Set(selectedFaces(mesh));
  setCorners(mesh, unselected ? corners.filter(([f]) => left.has(f)) : []);
  return true;
}
