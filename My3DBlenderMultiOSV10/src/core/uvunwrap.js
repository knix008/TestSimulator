// Unwrapping along seams with everything that can be set about it: how the surface is laid flat, pins, holes, weights, the picture's shape and the gaps
// between the parts. The flattening itself is in flatten.js and uvslim.js, the packing in uvpack.js.
import { unfold } from './flatten.js';
import { edgeKey, edgeMap } from './mesh.js';
import { catmullClark, toLimitSurface } from './modifiers.js';
import { cutClosedIsland, findIslands, isOpen } from './unwrap.js';
import { bestTurn, packInto } from './uvpack.js';
import { areaUVOf, uvFaces, uvIslandsOf } from './uvsel.js';
import { cutFace } from './uvstretch.js';
import { leastStretch } from './uvslim.js';

/** The corners of a mesh by number, as `unfold` wants them. */
function cornerTable(mesh) {
  const nf = mesh.faces.length;
  const faceStart = new Int32Array(nf + 1);
  mesh.faces.forEach((face, f) => { faceStart[f + 1] = faceStart[f] + face.length; });
  const nc = faceStart[nf];
  const [cornerVert, cornerEdge, cornerFace] = [new Int32Array(nc), new Int32Array(nc), new Int32Array(nc)];
  const ids = new Map();
  const keys = [];
  mesh.faces.forEach((face, f) => face.forEach((v, i) => {
    const c = faceStart[f] + i;
    const key = edgeKey(v, face[(i + 1) % face.length]);
    if (!ids.has(key)) { ids.set(key, keys.length); keys.push(key); }
    cornerVert[c] = v; cornerFace[c] = f; cornerEdge[c] = ids.get(key);
  }));
  return { nf, nc, faceStart, cornerVert, cornerEdge, cornerFace, keys };
}

/** The mesh as Subdivision Surface shows it, and which of its corners stand for the ones there were. */
function subdivided(mesh, levels) {
  let now = { verts: mesh.verts, faces: mesh.faces, marks: mesh.marks?.crease || mesh.marks?.seam ? { ...(mesh.marks.crease && { crease: mesh.marks.crease }), ...(mesh.marks.seam && { seam: mesh.marks.seam }) } : undefined, loose: [] };
  let from = mesh.faces.map((_, f) => f);
  let corner = mesh.faces.map((face, f) => face.map((_, i) => [f, i]));
  for (let k = 0; k < levels; k++) {
    const next = catmullClark(now);
    // Every corner of a face gives a quad of its own that starts at it.
    const start = [];
    let n = 0;
    for (const face of now.faces) { start.push(n); n += face.length; }
    corner = corner.map((list) => list.map(([f, i]) => [start[f] + i, 0]));
    from = now.faces.flatMap((face, f) => face.map(() => from[f]));
    now = next;
  }
  return { mesh: { ...now, verts: toLimitSurface(now).verts }, from, corner };
}

/** The edges that open what closes up on itself: those between its sides, by where they look. Nothing where every part has a rim already. */
function opened(mesh, list) {
  const edges = edgeMap(mesh);
  const cuts = {};
  let parts = 0;
  for (const island of findIslands(mesh, list)) {
    if (isOpen(mesh, island, edges)) continue;
    parts++;
    const side = new Map(cutClosedIsland(mesh, island).flatMap((piece, n) => piece.map((f) => [f, n])));
    for (const f of island) mesh.faces[f].forEach((v, i, face) => { const key = edgeKey(v, face[(i + 1) % face.length]); if (edges.get(key).faces.some((g) => side.get(g) !== side.get(f))) cuts[key] = true; });
  }
  return { cuts, parts };
}
const areaOf = (uvs, faces) => faces.reduce((s, f) => s + Math.abs(areaUVOf(uvs[f])), 0);
/** What hangs on one pin stands upright in its smallest box, as large as it was, the pin in its place. */
function hangOn(mesh, faces, was) {
  let angle = bestTurn(faces.flatMap((f) => mesh.uvs[f]), 'Y');
  if (angle > Math.PI / 4 + 1e-9) angle -= Math.PI;
  const [now, before] = [areaOf(mesh.uvs, faces), areaOf(was, faces)];
  const k = now && before ? Math.sqrt(before / now) : 1;
  const [c, s] = [Math.cos(angle) * k, Math.sin(angle) * k];
  const f = faces.find((g) => mesh.faces[g].some((_, i) => mesh.uvPins[`${g}:${i}`]));
  const i = mesh.faces[f].findIndex((_, j) => mesh.uvPins[`${f}:${j}`]);
  const [[x0, y0], to] = [mesh.uvs[f][i], was[f][i]];
  for (const g of faces) mesh.uvs[g] = mesh.uvs[g].map(([x, y]) => [c * (x - x0) - s * (y - y0) + to[0], s * (x - x0) + c * (y - y0) + to[1]]);
}

/**
 * Lays `faces` (all when left out) of a mesh flat along its seams and packs them. method: ANGLE_BASED, CONFORMAL or MINIMUM_STRETCH; pins hold UVs where they
 * are, and a part held by two or more lies between them and is not packed. aspect: how much wider than high the picture is. subdivision: levels of
 * subdivision surface to follow the shape of. weights: { of(vertex), factor }, minimum stretch only, for what matters more.
 * closed: parts that close up on themselves are cut where they turn another way; without that they have nothing to open them and keep the UVs they have.
 * Returns { islands, failed, autoCut }.
 */
export function unwrapUVs(mesh, { faces = null, method = 'ANGLE_BASED', fill = true, aspect = 1, marginMethod = 'SCALED', margin = 0.001, iterations = 10, noFlip = false, weights = null, subdivision = 0, pack = true, closed = false } = {}) {
  const list = faces ?? mesh.faces.map((_, f) => f);
  mesh.uvs ??= mesh.faces.map((face) => face.map(() => [0, 0]));
  const { cuts, parts: autoCut } = closed ? opened(mesh, list) : { cuts: null, parts: 0 };
  const base = autoCut ? { ...mesh, marks: { ...mesh.marks, seam: { ...mesh.marks?.seam, ...cuts } } } : mesh;
  const fine = subdivision > 0 ? subdivided(base, subdivision) : null;
  const shape = fine?.mesh ?? base;
  const t = cornerTable(shape);
  const wanted = new Set(list);
  const own = fine ? shape.faces.flatMap((_, f) => (wanted.has(fine.from[f]) ? [f] : [])) : list;
  const pins = new Map();
  for (const f of list) mesh.faces[f].forEach((_, i) => {
    if (!mesh.uvPins?.[`${f}:${i}`] || !mesh.uvs[f]) return;
    const [g, k] = fine ? fine.corner[f][i] : [f, i];
    pins.set(t.faceStart[g] + k, [mesh.uvs[f][i][0] * aspect, mesh.uvs[f][i][1]]);
  });
  const slim = method === 'MINIMUM_STRETCH';
  const weigh = weights && !fine ? (v) => weights.of(v) : null;
  const parts = unfold(t, own, (e) => Boolean(shape.marks?.seam?.[t.keys[e]]), (v) => shape.verts[v], {
    angle: method === 'ANGLE_BASED', clip: (f) => cutFace(shape, f), pinned: (c) => pins.get(c) ?? null, fill,
    better: slim ? (flat, part) => leastStretch(flat, part, { iterations, noFlip, weigh: weigh && ((i) => weigh(part.verts[i])), factor: weights?.factor ?? 1 }) : null,
  });
  const done = new Set();
  const free = [];
  for (const part of parts) {
    for (const f of part.faces) done.add(fine ? fine.from[f] : f);
    if (!part.held) free.push(part);
  }
  const was = mesh.uvs.slice().map((uv) => uv?.map(([u, v]) => [u * aspect, v]));
  const at = new Map(parts.flatMap((p) => [...p.uv]));
  for (const f of list) {
    if (!done.has(f)) continue;
    mesh.uvs[f] = mesh.faces[f].map((_, i) => { const [g, k] = fine ? fine.corner[f][i] : [f, i]; return at.get(t.faceStart[g] + k); });
  }
  const facesOf = (p) => [...new Set(p.faces.map((f) => (fine ? fine.from[f] : f)))];
  for (const part of parts) if (part.held === 1) hangOn(mesh, facesOf(part), was);
  const islands = free.map(facesOf);
  const rest = list.filter((f) => !done.has(f));
  if (pack) { if (rest.length) { for (const f of rest) mesh.uvs[f] = mesh.uvs[f]?.map(([u, v]) => [u * aspect, v]) ?? mesh.faces[f].map(() => [0, 0]); islands.push(...uvIslandsOf(mesh, rest)); } packInto(mesh, islands, { x: 0, y: 0, w: aspect, h: 1 }, { marginMethod, margin, shape: 'CONVEX' }); }
  if (aspect !== 1) for (const f of list) mesh.uvs[f] = mesh.uvs[f].map(([u, v]) => [u / aspect, v]);
  return { islands: parts.length, failed: rest.length ? findIslands(mesh, rest).length : 0, autoCut };
}

/**
 * Lays the parts that have pins flat anew, the rest round where the pins are now: for pins that are being moved. settings: those of the unwrapping it goes by.
 * Returns the number of parts.
 */
export function liveUnwrap(doc, mesh, { aspect = 1, settings = null } = {}) {
  if (!mesh.uvs || !mesh.uvPins) return 0;
  const parts = findIslands(mesh, uvFaces(doc, mesh)).filter((part) => part.some((f) => mesh.faces[f].some((_, i) => mesh.uvPins[`${f}:${i}`])));
  if (parts.length) unwrapUVs(mesh, { faces: parts.flat(), method: settings?.method ?? 'ANGLE_BASED', fill: settings?.fill_holes ?? true, iterations: settings?.iterations ?? 10, noFlip: settings?.no_flip ?? false, aspect, pack: false });
  return parts.length;
}
