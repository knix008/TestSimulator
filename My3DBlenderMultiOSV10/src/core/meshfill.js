// Filling and faceting in Edit Mode: triangles and quads into each other, better diagonals, holes, grids, hulls, and the joins that thin a mesh out.
import { edgeKey, edgeMap, faceArea, faceNormal, filterFaces, removeVerts, selVSet, selectedEdges, selectedFaces, setFaceSelection, v3 } from './mesh.js';
import { collapse } from './decimate.js';
import { connectInFace, dissolveTwoSided, joinFaces, splitAlong } from './meshedit.js';
import { ATTR, copyMarks, faceKit, splitFace, tidyEdges, weld } from './meshkit.js';
import { angleOf, edgesAt, faceKeys, keyEnds, selectElements } from './meshsel.js';
import { convexHull } from './rigid.js';

const RAD = Math.PI / 180;
const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
const triNormal = (a, b, c) => v3.cross(v3.sub(b, a), v3.sub(c, a));
const planeAxes = (n) => { const ref = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]; const u = v3.norm(v3.cross(ref, n)); return [u, v3.cross(n, u)]; };

/**
 * Whether the quad a b c d reads better with its diagonal a–c than with b–d: the sum over both triangles of area to outline, b–d less a–c.
 * Negative: a–c is better. Infinity: a–c cannot be, -Infinity: b–d cannot. `locked`: a quad that lies wrong already is left alone.
 */
export function diagonalGain(a, b, c, d, locked = false) {
  const n = v3.add(triNormal(b, c, d), triNormal(b, d, a));
  const size = v3.len(n);
  if (!size) return Infinity;
  const [u, w] = planeAxes(v3.mul(n, 1 / size));
  const [A, B, C, D] = [a, b, c, d].map((p) => [v3.dot(p, u), v3.dot(p, w)]);
  const sign = (x) => (x / size > 1e-5 ? 1 : x / size < -1e-5 ? -1 : 0);
  if (!(sign(cross2(B, C, D)) + sign(cross2(B, D, A)))) return Infinity;
  const [bcd, bda, abc, acd] = [cross2(B, C, D), cross2(B, D, A), cross2(A, B, C), cross2(A, C, D)];
  const tiny = 1e-12;
  if (abc >= 0 !== acd >= 0 || Math.abs(abc) <= tiny || Math.abs(acd) <= tiny) return Infinity;
  if (bcd >= 0 !== bda >= 0) return locked ? Infinity : -Infinity;
  if (Math.abs(bcd) <= tiny || Math.abs(bda) <= tiny) return -Infinity;
  const len = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const [ab, bc, cd, da, ac, bd] = [len(A, B), len(B, C), len(C, D), len(D, A), len(A, C), len(B, D)];
  return Math.abs(bcd) / (bc + cd + bd) + Math.abs(bda) / (da + ab + bd) - Math.abs(abc) / (ab + bc + ac) - Math.abs(acd) / (cd + da + ac);
}

/** Two triangles on an edge, as the quad round them: [a, b, c, d] with the edge between b and d. */
function quadRound(mesh, e) {
  const [f, g] = e.faces;
  const [A, B] = [mesh.faces[f], mesh.faces[g]];
  if (A.length !== 3 || B.length !== 3) return null;
  const i = A.findIndex((v, k) => edgeKey(v, A[(k + 1) % 3]) === edgeKey(e.a, e.b));
  const [d, b] = [A[i], A[(i + 1) % 3]];
  const a = B.find((v) => v !== b && v !== d);
  const c = A[(i + 2) % 3];
  return a === c ? null : [c, d, a, b];
}

/** Turns diagonals between the given pairs of triangles for as long as that makes them better shaped. `keys`: the edges that may turn. */
export function beautify(mesh, keys, { limit = Math.PI, locked = true } = {}) {
  const free = new Set(keys);
  const kit = faceKit(mesh);
  const faceOf = new Map();
  const put = (f) => { for (const key of faceKeys(mesh.faces[f])) { if (!faceOf.has(key)) faceOf.set(key, new Set()); faceOf.get(key).add(f); } };
  mesh.faces.forEach((_, f) => put(f));
  const normals = new Map();
  const normalOf = (f) => { if (!normals.has(f)) normals.set(f, faceNormal(mesh, mesh.faces[f])); return normals.get(f); };
  const cost = (key) => {
    const faces = [...(faceOf.get(key) ?? [])];
    if (faces.length !== 2) return null;
    if (limit < Math.PI && angleOf(normalOf(faces[0]), normalOf(faces[1])) > limit) return null;
    const [a, b] = keyEnds(key);
    const q = quadRound(mesh, { a, b, faces });
    if (!q || faceOf.get(edgeKey(q[0], q[2]))?.size) return null;
    const gain = diagonalGain(...q.map((v) => mesh.verts[v]), locked);
    return gain < 0 ? { gain, q, faces } : null;
  };
  const queue = new Map();
  for (const key of free) { const c = cost(key); if (c) queue.set(key, c); }
  const seen = new Map();
  let turned = 0;
  while (queue.size) {
    let best = null;
    for (const [key, c] of queue) if (!best || c.gain < best[1].gain) best = [key, c];
    const [key, { q, faces }] = best;
    queue.delete(key);
    const [a, b, c, d] = q;
    // A pair of triangles does not go back to how it was.
    const now = edgeKey(a, c);
    const state = `${now}:${[b, d].sort((x, y) => x - y)}`;
    if (seen.has(state)) continue;
    seen.set(state, true); seen.set(`${key}:${[a, c].sort((x, y) => x - y)}`, true);
    for (const f of faces) for (const k of faceKeys(mesh.faces[f])) faceOf.get(k).delete(f);
    const refs = new Map();
    for (const v of q) { const f = faces.find((g) => kit.old.faces[g].includes(v)); if (f !== undefined) { const r = [f, kit.old.faces[f].indexOf(v)]; r.pair = true; refs.set(v, r); } }
    const [f, g] = faces;
    const uv = (list) => list.map((v) => refs.get(v));
    kit.set(f, [a, b, c], f, refs.size === 4 ? uv([a, b, c]) : null);
    kit.set(g, [c, d, a], g, refs.size === 4 ? uv([c, d, a]) : null);
    Object.assign(kit.old, faceKit(mesh).old);
    normals.delete(f); normals.delete(g);
    copyMarks(mesh, key, now);
    for (const kind of Object.keys(mesh.marks ?? {})) delete mesh.marks[kind][key];
    put(f); put(g);
    free.delete(key); free.add(now);
    turned++;
    for (const k of [edgeKey(a, b), edgeKey(b, c), edgeKey(c, d), edgeKey(d, a), now]) if (free.has(k)) { const next = cost(k); if (next) queue.set(k, next); else queue.delete(k); }
  }
  return { turned, keys: free };
}

/** Beautify Faces on the selection. */
export function beautifySelected(mesh, limit = Math.PI) {
  const faces = new Set(selectedFaces(mesh));
  const keys = [...edgeMap(mesh)].filter(([, e]) => e.faces.length === 2 && e.faces.every((f) => faces.has(f) && mesh.faces[f].length === 3)).map(([key]) => key);
  if (!keys.length) return false;
  beautify(mesh, keys, { limit });
  selectElements(mesh, { faces: [...faces], edges: [...faces].flatMap((f) => faceKeys(mesh.faces[f])), verts: [...faces].flatMap((f) => mesh.faces[f]) });
  return true;
}

/** Cuts ears off a polygon going round it, leaving out one corner after each. */
function clipEars(mesh, face) {
  const [u, w] = planeAxes(faceNormal(mesh, face));
  const p = face.map((v) => [v3.dot(mesh.verts[v], u), v3.dot(mesh.verts[v], w)]);
  const left = face.map((_, i) => i);
  const out = [];
  let at = 0;
  while (left.length > 3) {
    const n = left.length;
    let ear = -1;
    for (const least of [1e-12, -1e-12]) {
      for (let k = 0; k < n && ear < 0; k++) {
        const i = (at + k) % n;
        const [a, b, c] = [left[(i + n - 1) % n], left[i], left[(i + 1) % n]];
        if (cross2(p[a], p[b], p[c]) < least) continue;
        if (left.some((q) => q !== a && q !== b && q !== c && cross2(p[a], p[b], p[q]) >= 0 && cross2(p[b], p[c], p[q]) >= 0 && cross2(p[c], p[a], p[q]) >= 0)) continue;
        ear = i;
      }
      if (ear >= 0) break;
    }
    if (ear < 0) ear = at % n;
    out.push([left[(ear + n - 1) % n], left[ear], left[(ear + 1) % n]]);
    left.splice(ear, 1);
    at = (ear + 1) % (n - 1);
  }
  out.push([...left]);
  return out;
}

/** Triangles of one face as corner numbers, by the ways a quad and a larger polygon can be cut. */
export function cutFace(mesh, face, quads = 'BEAUTY', ngons = 'BEAUTY') {
  const p = face.map((v) => mesh.verts[v]);
  if (face.length === 3) return [[0, 1, 2]];
  if (face.length === 4) {
    const first = [[0, 1, 2], [0, 2, 3]];
    const other = [[0, 1, 3], [1, 2, 3]];
    const bend = (a, b, c, d) => { const n = faceNormal(mesh, face); return v3.dot(triNormal(p[a], p[b], p[c]), n) > 0 && v3.dot(triNormal(p[a], p[c], p[d]), n) > 0; };
    const ways = { FIXED: () => first, FIXED_ALTERNATE: () => other, SHORTEST_DIAGONAL: () => (v3.dist(p[1], p[3]) < v3.dist(p[0], p[2]) ? other : first), LONGEST_DIAGONAL: () => (v3.dist(p[1], p[3]) > v3.dist(p[0], p[2]) ? other : first), BEAUTY: () => (diagonalGain(p[0], p[1], p[2], p[3]) > -1e-7 ? other : first) };
    const cut = ways[quads]();
    // A quad with a dent has only one way.
    if (quads !== 'FIXED' && quads !== 'FIXED_ALTERNATE') { if (!bend(0, 1, 2, 3)) return bend(1, 2, 3, 0) ? other : cut; if (!bend(1, 2, 3, 0)) return first; }
    return cut;
  }
  const tris = clipEars(mesh, face);
  if (ngons === 'CLIP') return tris;
  const flat = { verts: p, faces: tris.map((t) => [...t]), loose: [], uvs: null, faceMat: null, vgroups: [], shapeKeys: [], selV: [], selF: [] };
  const inner = [...edgeMap(flat)].filter(([, e]) => e.faces.length === 2).map(([key]) => key);
  beautify(flat, inner, { locked: false });
  return flat.faces;
}

/** Cuts the selected faces into triangles. */
export function toTrianglesOf(mesh, quads = 'BEAUTY', ngons = 'BEAUTY') {
  const faces = selectedFaces(mesh).filter((f) => mesh.faces[f].length > 3);
  const all = selectedFaces(mesh);
  if (!all.length) return false;
  const kit = faceKit(mesh);
  const made = new Set(all);
  for (const f of faces) {
    const face = mesh.faces[f];
    for (const g of splitFace(mesh, kit, f, cutFace(mesh, face, quads, ngons).map((t) => t.map((i) => face[i])))) made.add(g);
  }
  selectElements(mesh, { faces: [...made], edges: [...made].flatMap((f) => faceKeys(mesh.faces[f])), verts: [...made].flatMap((f) => mesh.faces[f]) });
  return true;
}

/** Quads whose first corner moves on by one, so that they are cut along the other diagonal when they are drawn. */
export function flipQuads(mesh) {
  const quads = selectedFaces(mesh).filter((f) => mesh.faces[f].length === 4);
  const kit = faceKit(mesh);
  for (const f of quads) {
    const [a, b, c, d] = mesh.faces[f];
    const normals = mesh.cornerNormals?.[f];
    kit.set(f, [b, c, d, a], f, [1, 2, 3, 0]);
    if (normals) mesh.cornerNormals[f] = [normals[1], normals[2], normals[3], normals[0]];
  }
  return quads.length;
}

// ─────────────── triangles into quads

const corners = (q) => q.map((p, i) => { const [a, b] = [q[(i + 3) % 4], q[(i + 1) % 4]]; return angleOf(v3.norm(v3.sub(a, p)), v3.norm(v3.sub(b, p))); });
/** How bad a quad two triangles would make: bent, far from square, dented. */
export function quadError([a, b, c, d]) {
  const n = (p, q, r) => v3.norm(triNormal(p, q, r));
  const bend = (angleOf(n(a, b, c), n(a, c, d)) + angleOf(n(b, c, d), n(d, a, b))) / (Math.PI * 2);
  const e = [v3.sub(a, b), v3.sub(b, c), v3.sub(c, d), v3.sub(d, a)].map(v3.norm);
  const square = e.reduce((s, x, i) => s + Math.abs(angleOf(x, e[(i + 1) % 4]) - Math.PI / 2), 0) / (Math.PI * 2);
  const area = (p, q, r) => v3.len(triNormal(p, q, r)) / 2;
  const [s, t] = [area(a, b, c) + area(a, c, d), area(b, c, d) + area(d, a, b)];
  const high = Math.max(s, t);
  return bend + square + (high ? 1 - Math.min(s, t) / high : 1);
}

/**
 * Joins pairs of selected triangles, best pair first. `faceLimit`, `shapeLimit`: the bend and the distance from a right angle allowed, in radians.
 * `influence`: how much pairs that go on the run of finished quads are favoured. `delimit`: 'uvs', 'vcols', 'seam', 'sharp', 'materials'.
 */
export function toQuads(mesh, { faceLimit = 40 * RAD, shapeLimit = 40 * RAD, influence = 0, delimit = [], deselect = false, faces = selectedFaces(mesh) } = {}) {
  const chosen = new Set(faces.filter((f) => mesh.faces[f].length === 3));
  const edges = edgeMap(mesh);
  const stop = new Set(delimit);
  const carried = (l) => l.name?.startsWith(ATTR);
  const layers = [mesh.uvs, ...(mesh.uvLayers ?? []).filter((l) => !carried(l)).map((l) => l.uvs)].filter(Boolean);
  // Colours stored on face corners.
  const tints = (mesh.uvLayers ?? []).filter((l) => carried(l) && l.uvs?.[0]?.[0]?.length === 4).map((l) => l.uvs);
  const parts = (list, e, f, g) => list.some((uvs) => [e.a, e.b].some((v) => { const [p, q] = [uvs[f]?.[mesh.faces[f].indexOf(v)], uvs[g]?.[mesh.faces[g].indexOf(v)]]; return p && q && p.some((x, k) => Math.abs(x - q[k]) > 1e-4); }));
  const pairs = new Map();
  for (const [key, e] of edges) {
    if (e.faces.length !== 2 || !e.faces.every((f) => chosen.has(f))) continue;
    const [f, g] = e.faces;
    if (stop.has('seam') && mesh.marks?.seam?.[key]) continue;
    if (stop.has('sharp') && mesh.marks?.sharp?.[key]) continue;
    if (stop.has('materials') && (mesh.faceMat?.[f] ?? 0) !== (mesh.faceMat?.[g] ?? 0)) continue;
    if ((stop.has('uvs') && parts(layers, e, f, g)) || (stop.has('vcols') && parts(tints, e, f, g))) continue;
    if (angleOf(faceNormal(mesh, mesh.faces[f]), faceNormal(mesh, mesh.faces[g])) > faceLimit) continue;
    const q = quadRound(mesh, e);
    if (!q) continue;
    const p = q.map((v) => mesh.verts[v]);
    if (corners(p).some((x) => Math.abs(x - Math.PI / 2) > shapeLimit)) continue;
    pairs.set(key, { key, f, g, q, error: quadError(p) });
  }
  const sides = new Map();
  for (const pair of pairs.values()) for (const f of [pair.f, pair.g]) { if (!sides.has(f)) sides.set(f, []); sides.get(f).push(pair); }
  const taken = new Set();
  const joined = [];
  const quadAt = new Map();
  while (pairs.size) {
    let best = null;
    for (const pair of pairs.values()) if (!best || pair.error < best.error) best = pair;
    pairs.delete(best.key);
    if (taken.has(best.f) || taken.has(best.g)) continue;
    taken.add(best.f); taken.add(best.g);
    joined.push(best);
    quadAt.set(best.f, best); quadAt.set(best.g, best);
    if (!influence) continue;
    // Neighbours whose sides run on from this quad's get a lower error.
    for (let i = 0; i < 4; i++) {
      const side = edges.get(edgeKey(best.q[i], best.q[(i + 1) % 4]));
      for (const f of side.faces) for (const other of sides.get(f) ?? []) {
        if (!pairs.has(other.key) || taken.has(other.f) || taken.has(other.g)) continue;
        const line = (q, a, b) => { const k = q.indexOf(a); const far = q[(k + 1) % 4] === b ? q[(k + 3) % 4] : q[(k + 1) % 4]; return v3.norm(v3.sub(mesh.verts[far], mesh.verts[a])); };
        const [a, b] = [side.a, side.b];
        if (!other.q.includes(a) || !other.q.includes(b) || Math.abs(other.q.indexOf(a) - other.q.indexOf(b)) === 2) continue;
        const off = (angleOf(v3.mul(line(best.q, a, b), -1), line(other.q, a, b)) + angleOf(v3.mul(line(best.q, b, a), -1), line(other.q, b, a))) / 2;
        const fits = Math.max(0, 1 - off / (Math.PI / 4));
        other.error *= 1 - Math.min(0.99, (influence / 2) * fits);
      }
    }
  }
  if (!joined.length) return 0;
  const kit = faceKit(mesh);
  const gone = new Set();
  const made = new Set();
  for (const { f, g, q } of joined) {
    const keep = Math.min(f, g);
    const ref = (v) => { const own = mesh.faces[f].includes(v) ? f : g; const r = [own, mesh.faces[own].indexOf(v)]; r.pair = true; return r; };
    const refs = q.map(ref);
    kit.set(keep, [...q], keep, refs);
    gone.add(Math.max(f, g));
    made.add(keep);
  }
  const before = new Set(selectedFacesOr(mesh, faces));
  const rings = mesh.faces.filter((_, f) => before.has(f) && !gone.has(f) && !(deselect && made.has(f)));
  filterFaces(mesh, (f) => !gone.has(f));
  tidyEdges(mesh);
  const set = new Set(rings);
  const left = mesh.faces.flatMap((face, f) => (set.has(face) ? [f] : []));
  selectElements(mesh, { faces: left, edges: left.flatMap((f) => faceKeys(mesh.faces[f])), verts: left.flatMap((f) => mesh.faces[f]) });
  return joined.length;
}
const selectedFacesOr = (mesh, faces) => faces;

// ─────────────── polygons

/** Cuts selected polygons that have dents into pieces that have none. */
export function splitConcave(mesh) {
  const faces = selectedFaces(mesh);
  const made = new Set(faces);
  let cut = 0;
  for (const f of faces) {
    const face = mesh.faces[f];
    if (face.length < 4) continue;
    const n = faceNormal(mesh, face);
    const [u, w] = planeAxes(n);
    const flat = (v) => [v3.dot(mesh.verts[v], u), v3.dot(mesh.verts[v], w)];
    const dented = (ring) => ring.some((v, i) => cross2(flat(ring[(i + ring.length - 1) % ring.length]), flat(v), flat(ring[(i + 1) % ring.length])) < -1e-8);
    if (!dented(face)) continue;
    const kit = faceKit(mesh);
    // Triangles first, then joined again wherever the piece stays without a dent.
    const rings = cutFace(mesh, face, 'BEAUTY', 'BEAUTY').map((t) => t.map((i) => face[i]));
    const inner = new Map();
    rings.forEach((r, i) => r.forEach((v, k) => { const key = edgeKey(v, r[(k + 1) % r.length]); if (!inner.has(key)) inner.set(key, []); inner.get(key).push(i); }));
    const owner = rings.map((_, i) => i);
    const root = (i) => { while (owner[i] !== i) i = owner[i]; return i; };
    const shared = [...inner].filter(([, l]) => l.length === 2).map(([key, l]) => { const [a, b] = keyEnds(key); return { a, b, l, d: v3.dist(mesh.verts[a], mesh.verts[b]) }; }).sort((p, q) => q.d - p.d);
    for (const { a, b, l } of shared) {
      const [i, j] = [root(l[0]), root(l[1])];
      const turn = (r, v) => { const k = r.indexOf(v); return [...r.slice(k), ...r.slice(0, k)]; };
      const [A, B] = [rings[i], rings[j]];
      const [p, q] = A[(A.indexOf(a) + 1) % A.length] === b ? [a, b] : [b, a];
      const ring = [...turn(A, q), ...turn(B, p).slice(1, -1)];
      if (dented(ring)) continue;
      rings[i] = ring; owner[j] = i;
    }
    for (const g of splitFace(mesh, kit, f, rings.filter((_, i) => owner[i] === i))) made.add(g);
    cut++;
  }
  if (cut) selectElements(mesh, { faces: [...made], edges: [...made].flatMap((f) => faceKeys(mesh.faces[f])), verts: [...made].flatMap((f) => mesh.faces[f]) });
  return cut;
}

// In single precision: for most polygons several lines leave both halves flat, and what is left over decides.
const one = Math.fround;
function halfNormal(points) {
  let [x, y, z] = [0, 0, 0];
  let p = points.at(-1);
  for (const c of points) { x = one(x + one(one(p[1] - c[1]) * one(p[2] + c[2]))); y = one(y + one(one(p[2] - c[2]) * one(p[0] + c[0]))); z = one(z + one(one(p[0] - c[0]) * one(p[1] + c[1]))); p = c; }
  const size = one(one(one(x * x) + one(y * y)) + one(z * z));
  if (!(size > 1e-35)) return null;
  const k = one(1 / one(Math.sqrt(size)));
  return [one(x * k), one(y * k), one(z * k)];
}
/** How far the outline of a part goes up and down off the plane of its normal. */
function offPlane(points, n) {
  const height = (a) => one(one(one(n[0] * a[0]) + one(n[1] * a[1])) + one(n[2] * a[2]));
  let [sum, last] = [0, height(points.at(-1))];
  for (const c of points) { const h = height(c); sum = one(sum + Math.abs(one(h - last))); last = h; }
  return sum;
}

/** Cuts selected polygons that bend more than `limit` (radians) along the line that leaves both halves flattest. */
export function splitBent(mesh, limit) {
  const todo = selectedFaces(mesh);
  const made = new Set(todo);
  let cut = 0;
  while (todo.length) {
    const f = todo.pop();
    const face = mesh.faces[f];
    if (face.length < 4) continue;
    let best = null;
    for (let i = 0; i < face.length; i++) for (let j = i + 2; j < face.length; j++) {
      if (i === 0 && j === face.length - 1) continue;
      const parts = [face.slice(i, j + 1), [...face.slice(j), ...face.slice(0, i + 1)]].map((r) => r.map((v) => mesh.verts[v].map(one)));
      // How much each part goes up and down off its own plane.
      const normals = parts.map(halfNormal);
      if (!normals[0] || !normals[1]) continue;
      const score = one(offPlane(parts[0], normals[0]) + offPlane(parts[1], normals[1]));
      if (!best || score < best.score) best = { score, fold: angleOf(...normals), i, j };
    }
    if (!best || best.fold <= limit) continue;
    const g = connectInFace(mesh, f, face[best.i], face[best.j]);
    if (g == null) continue;
    made.add(g); todo.push(f, g); cut++;
  }
  if (cut) selectElements(mesh, { faces: [...made], edges: [...made].flatMap((f) => faceKeys(mesh.faces[f])), verts: [...made].flatMap((f) => mesh.faces[f]) });
  return cut;
}

/** Pulls the corners of selected polygons towards the plane of each, the share each face asks for averaged. */
export function makePlanar(mesh, factor = 1, repeat = 1) {
  const faces = selectedFaces(mesh).filter((f) => mesh.faces[f].length > 3);
  if (!faces.length) return false;
  const middle = new Map(faces.map((f) => [f, { n: faceNormal(mesh, mesh.faces[f]), c: v3.mul(mesh.faces[f].reduce((s, v) => v3.add(s, mesh.verts[v]), [0, 0, 0]), 1 / mesh.faces[f].length) }]));
  for (let i = 0; i < repeat; i++) {
    const sum = new Map();
    let moved = false;
    for (const f of faces) {
      const face = mesh.faces[f];
      const { n, c } = middle.get(f);
      for (const v of face) {
        const d = v3.dot(v3.sub(mesh.verts[v], c), n);
        const s = sum.get(v) ?? [[0, 0, 0], 0];
        sum.set(v, [v3.add(s[0], v3.sub(mesh.verts[v], v3.mul(n, d))), s[1] + 1]);
      }
    }
    for (const [v, [s, count]] of sum) { const to = v3.mul(s, 1 / count); if (v3.dist(to, mesh.verts[v]) > 1e-9) moved = true; mesh.verts[v] = v3.lerp(mesh.verts[v], to, factor); }
    if (!moved) break;
  }
  return true;
}

/** Selected loose edges that lie across a selected face cut it up; their free ends are joined to its outline. */
export function weldEdgesIntoFaces(mesh) {
  const chosen = new Set(selectedFaces(mesh));
  const lone = selectedEdges(mesh).filter((e) => !e.faces.length);
  const had = [...selVSet(mesh)];
  let cut = 0;
  // Edges on loose vertices between corners of a face, run by run.
  const next = new Map();
  for (const e of lone) for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) { if (!next.has(a)) next.set(a, []); next.get(a).push(b); }
  const made = new Set(chosen);
  const todo = [...chosen];
  while (todo.length) {
    const f = todo.pop();
    const face = mesh.faces[f];
    const on = new Set(face);
    let done = false;
    for (const start of face) {
      // The shortest run of loose edges from one corner to another through the inside.
      const before = new Map([[start, null]]);
      const queue = [start];
      let end = null;
      while (queue.length && end === null) {
        const v = queue.shift();
        for (const w of next.get(v) ?? []) {
          if (before.has(w)) continue;
          const i = face.indexOf(start);
          if (on.has(w) && v === start && (face[(i + 1) % face.length] === w || face[(i + face.length - 1) % face.length] === w)) continue;
          before.set(w, v);
          if (on.has(w)) { end = w; break; }
          queue.push(w);
        }
      }
      if (end === null) continue;
      const run = [end];
      while (before.get(run[0]) !== null) run.unshift(before.get(run[0]));
      const [i, j] = [face.indexOf(start), face.indexOf(end)];
      const span = (a, b) => { const out = []; for (let k = a; ; k = (k + 1) % face.length) { out.push(face[k]); if (k === b) return out; } };
      const inner = run.slice(1, -1);
      const kit = faceKit(mesh);
      const parts = splitFace(mesh, kit, f, [[...span(i, j), ...[...inner].reverse()], [...span(j, i), ...inner]]);
      for (let k = 1; k < run.length; k++) for (const [a, b] of [[run[k - 1], run[k]], [run[k], run[k - 1]]]) next.set(a, next.get(a).filter((x) => x !== b));
      for (const g of parts) { made.add(g); todo.push(g); }
      cut++; done = true;
      break;
    }
    if (done) continue;
  }
  tidyEdges(mesh);
  if (cut) selectElements(mesh, { faces: [...made], edges: [...made].flatMap((f) => faceKeys(mesh.faces[f])), verts: [...had, ...[...made].flatMap((f) => mesh.faces[f])] });
  return cut;
}

// ─────────────── holes and grids

/** Walks edges into runs: { verts, closed }. Every vertex with two of them goes on; elsewhere a run ends. */
export function runsOf(edges) {
  const at = new Map();
  for (const e of edges) for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) { if (!at.has(a)) at.set(a, []); at.get(a).push(b); }
  const used = new Set();
  const out = [];
  const walk = (start, first) => {
    const verts = [start];
    let [p, v] = [start, first];
    used.add(edgeKey(p, v));
    while (v !== start && at.get(v).length === 2) { verts.push(v); const w = at.get(v).find((x) => x !== p) ?? p; [p, v] = [v, w]; used.add(edgeKey(p, v)); }
    if (v === start) return { verts, closed: true };
    verts.push(v);
    return { verts, closed: false };
  };
  for (const [v, list] of at) if (list.length !== 2) for (const w of list) if (!used.has(edgeKey(v, w))) out.push(walk(v, w));
  for (const [v, list] of at) for (const w of list) if (!used.has(edgeKey(v, w))) out.push(walk(v, w));
  return out;
}

/** Whether a ring runs against the faces already on its edges, as a new face there should. */
function agrees(mesh, ring) {
  let clash = 0;
  const directed = new Set();
  const set = new Set(ring);
  for (const face of mesh.faces) if (face.some((v) => set.has(v))) for (let i = 0; i < face.length; i++) directed.add(`${face[i]}>${face[(i + 1) % face.length]}`);
  ring.forEach((v, i) => { const w = ring[(i + 1) % ring.length]; if (directed.has(`${v}>${w}`)) clash++; else if (directed.has(`${w}>${v}`)) clash--; });
  return clash <= 0;
}

/** Fills selected openings of up to `sides` edges (0: any) with one face each. Returns how many. */
export function fillHoles(mesh, sides = 4) {
  const edges = edgeMap(mesh);
  const open = new Set(selectedEdges(mesh).filter((e) => e.faces.length === 1).map((e) => edgeKey(e.a, e.b)));
  const next = new Map();
  for (const key of open) {
    const e = edges.get(key);
    const face = mesh.faces[e.faces[0]];
    const [a, b] = face[(face.indexOf(e.a) + 1) % face.length] === e.b ? [e.b, e.a] : [e.a, e.b];
    if (!next.has(a)) next.set(a, []);
    next.get(a).push(b);
  }
  const kit = faceKit(mesh);
  const made = [];
  const had = [...selVSet(mesh)];
  const hadEdges = selectedEdges(mesh).map((e) => edgeKey(e.a, e.b));
  const hadFaces = selectedFaces(mesh);
  // Where openings touch in a vertex, the way on is the one that leaves the faces it came along.
  const facesAt = new Map();
  mesh.faces.forEach((face, f) => { for (const v of face) if (next.get(v)?.length > 1) { if (!facesAt.has(v)) facesAt.set(v, []); facesAt.get(v).push(f); } });
  const onward = (u, v) => {
    const list = next.get(v) ?? [];
    if (list.length < 2) return list[0];
    const fan = new Set(edges.get(edgeKey(u, v)).faces);
    for (let grown = true; grown;) { grown = false; for (const f of fan) for (const key of faceKeys(mesh.faces[f])) if (keyEnds(key).includes(v)) for (const g of edges.get(key).faces) if (!fan.has(g) && facesAt.get(v).includes(g)) { fan.add(g); grown = true; } }
    return list.find((w) => !edges.get(edgeKey(v, w)).faces.some((f) => fan.has(f))) ?? list[0];
  };
  for (const start of [...next.keys()]) while (next.get(start)?.length) {
    const ring = [start];
    const steps = [];
    const first = next.get(start)[0];
    let [u, v] = [start, first];
    steps.push([u, v]);
    while (v !== start) {
      const w = onward(u, v);
      if (w === undefined || ring.includes(v)) break;
      ring.push(v); steps.push([v, w]);
      [u, v] = [v, w];
    }
    for (const [a, b] of steps) next.set(a, next.get(a).filter((x) => x !== b));
    if (v !== start) continue;
    if (ring.length < 3 || (sides && ring.length > sides)) continue;
    const beside = edges.get(edgeKey(ring[0], ring[1])).faces[0];
    made.push(kit.add(ring, beside));
    fitUVs(mesh, made.at(-1), beside);
  }
  if (!made.length) return 0;
  selectElements(mesh, { faces: [...hadFaces, ...made], edges: [...hadEdges, ...made.flatMap((x) => faceKeys(mesh.faces[x]))], verts: [...had, ...made.flatMap((x) => mesh.faces[x])] });
  // Points on their own stay selected whatever the mode.
  const used = new Set([...edgeMap(mesh).values()].flatMap((e) => [e.a, e.b]));
  const now = selVSet(mesh);
  for (const v of had) if (!used.has(v) && !now.has(v)) mesh.selV.push(v);
  return made.length;
}
/** Corner values of a new face: at each corner those of a face that is there. */
function fitUVs(mesh, f, like) {
  for (const uvs of [mesh.uvs, ...(mesh.uvLayers ?? []).map((l) => l.uvs)]) {
    if (!uvs) continue;
    uvs[f] = mesh.faces[f].map((v) => { for (const [g, face] of mesh.faces.entries()) { if (g === f || !uvs[g]) continue; const i = face.indexOf(v); if (i >= 0) return [...uvs[g][i]]; } return [...(uvs[like]?.[0] ?? [0, 0])]; });
  }
}

/** A frame on a line a–b with the way the surface goes on from it: a point in one, at the same place in another. */
function carry(p, [a, b, n], [a2, b2, n2]) {
  const frame = (s, t, m) => { const x = v3.sub(t, s); const size = v3.len(x) || 1e-20; const y = v3.mul(m, size); const c = v3.cross(x, y); return { x, y, z: v3.norm(c), size: Math.sqrt(v3.len(c)) || 1e-20 }; };
  const [from, to] = [frame(a, b, n), frame(a2, b2, n2)];
  const r = v3.sub(p, a);
  const off = v3.dot(r, from.z);
  const [xx, xy, yy] = [v3.dot(from.x, from.x), v3.dot(from.x, from.y), v3.dot(from.y, from.y)];
  const [rx, ry] = [v3.dot(r, from.x), v3.dot(r, from.y)];
  const det = xx * yy - xy * xy || 1e-20;
  const [s, t] = [(rx * yy - ry * xy) / det, (ry * xx - rx * xy) / det];
  return v3.add(a2, v3.add(v3.mul(to.x, s), v3.add(v3.mul(to.y, t), v3.mul(to.z, (off * to.size) / from.size))));
}

/**
 * Fills a closed loop, or the space between two open ones of the same length, with a grid of quads. `span`: how many of the loop's edges
 * one side of the grid has; `offset` turns where its corners are. `simple`: rows run straight across, else they carry the shape of the sides.
 */
export function fillGrid(mesh, { span = null, offset = 0, simple = false, start = null } = {}) {
  const runs = runsOf(selectedEdges(mesh).filter((e) => e.faces.length < 2));
  let [rowA, rowB, left, right] = [];
  if (runs.length === 1 && runs[0].closed) {
    let ring = runs[0].verts;
    const n = ring.length;
    // Round the loop against the direction of its first edge, from the lower to the higher number.
    const first = selectedEdges(mesh).find((e) => e.faces.length < 2);
    const [low, high] = [Math.min(first.a, first.b), Math.max(first.a, first.b)];
    if (ring[(ring.indexOf(low) + 1) % n] === high) ring = [...ring].reverse();
    if (n % 2 || n < 4) return 0;
    const half = n / 2;
    const turns = ring.map((v, i) => turnAt(mesh, ring, i));
    let at = ring.indexOf(start);
    if (at < 0) at = turns.reduce((best, x, i) => (x >= turns[best] - 1e-5 ? i : best), 0);
    at = (((at + offset) % n) + n) % n;
    const v = (i) => ring[(((at + i) % n) + n) % n];
    let s = span;
    if (s === null) {
      // From this corner to the next of the four sharpest, or a quarter of the way round when there are no corners.
      const order = turns.map((x, i) => i).sort((a, b) => turns[b] - turns[a]);
      s = Math.floor(n / 4);
      if (turns[order[2]] - turns[order.at(-1)] > 1e-3) { const sharp = new Set(order.slice(0, 4)); s = 1; while (s < n && !sharp.has((at + s) % n)) s++; }
    }
    s = Math.max(1, Math.min(half - 1, s));
    left = Array.from({ length: s + 1 }, (_, i) => v(s - i));
    rowA = Array.from({ length: half - s + 1 }, (_, i) => v(s + i));
    rowB = Array.from({ length: half - s + 1 }, (_, i) => v(-i));
    right = Array.from({ length: s + 1 }, (_, i) => v(half + i));
  } else if (runs.length >= 2) {
    const open = runs.filter((r) => !r.closed);
    if (open.length < 2) return 0;
    [rowA, rowB] = [open[0].verts, [...open[1].verts]];
    if (rowA.length !== rowB.length) return 0;
    const d = (p, q) => v3.dist(mesh.verts[p], mesh.verts[q]);
    if (d(rowA[0], rowB[0]) + d(rowA.at(-1), rowB.at(-1)) > d(rowA[0], rowB.at(-1)) + d(rowA.at(-1), rowB[0])) rowB.reverse();
    const links = open.slice(2);
    const link = (a, b) => { const r = links.find((x) => (x.verts[0] === a && x.verts.at(-1) === b) || (x.verts[0] === b && x.verts.at(-1) === a)); return r ? (r.verts[0] === a ? r.verts : [...r.verts].reverse()) : null; };
    left = link(rowA[0], rowB[0]); right = link(rowA.at(-1), rowB.at(-1));
    if (!left || !right || left.length !== right.length) return 0;
  } else return 0;
  const [w, h] = [rowA.length, left.length];
  const grid = Array.from({ length: h }, () => new Array(w));
  for (let x = 0; x < w; x++) { grid[0][x] = rowA[x]; grid[h - 1][x] = rowB[x]; }
  for (let y = 0; y < h; y++) { grid[y][0] = left[y]; grid[y][w - 1] = right[y]; }
  const P = (y, x) => mesh.verts[grid[y][x]];
  const kit = faceKit(mesh);
  // Each row with the way its two ends go on to the next one.
  const on = (y) => v3.norm(v3.add(v3.norm(v3.sub(P(y + 1, 0), P(y, 0))), v3.norm(v3.sub(P(y + 1, w - 1), P(y, w - 1)))));
  const rows = Array.from({ length: h }, (_, y) => [P(y, 0), P(y, w - 1), v3.norm(v3.add(y > 0 ? on(y - 1) : [0, 0, 0], y < h - 1 ? on(y) : [0, 0, 0]))]);
  const places = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const [s, t] = [x / (w - 1), y / (h - 1)];
    if (!simple) { places.push([y, x, v3.lerp(carry(P(0, x), rows[0], rows[y]), carry(P(h - 1, x), rows[h - 1], rows[y]), t)]); continue; }
    // Both ways across count, the one whose ends are nearer more.
    const [a, b] = [s * (1 - s), t * (1 - t)];
    places.push([y, x, v3.lerp(v3.lerp(P(y, 0), P(y, w - 1), s), v3.lerp(P(0, x), P(h - 1, x), t), a / (a + b))]);
  }
  for (const [y, x, p] of places) grid[y][x] = kit.copy(grid[0][x], p);
  const made = [];
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) made.push([grid[y][x], grid[y][x + 1], grid[y + 1][x + 1], grid[y + 1][x]]);
  const border = [...grid[0], ...right.slice(1), ...[...rowB].reverse().slice(1), ...[...left].reverse().slice(1, -1)];
  const flip = !agrees(mesh, border);
  const beside = edgeMap(mesh).get(edgeKey(rowA[0], rowA[1]))?.faces[0] ?? null;
  const first = mesh.faces.length;
  for (const ring of made) { const f = kit.add(flip ? [...ring].reverse() : ring, null); if (beside !== null) { if (mesh.faceMat) mesh.faceMat[f] = mesh.faceMat[beside] ?? 0; if (mesh.faceSmooth) mesh.faceSmooth[f] = mesh.faceSmooth[beside]; } }
  for (const uvs of [mesh.uvs, ...(mesh.uvLayers ?? []).map((l) => l.uvs)]) if (uvs) made.forEach((ring, i) => { const x = i % (w - 1); const y = Math.floor(i / (w - 1)); const uv = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(([a, b]) => [a / (w - 1), b / (h - 1)]); uvs[first + i] = flip ? uv.reverse() : uv; });
  tidyEdges(mesh);
  const faces = made.map((_, i) => first + i);
  selectElements(mesh, { faces, edges: faces.flatMap((f) => faceKeys(mesh.faces[f])), verts: faces.flatMap((f) => mesh.faces[f]) });
  return faces.length;
}
/** How far a ring turns at one of its vertices. */
function turnAt(mesh, ring, i) {
  const [p, v, n] = [ring[(i + ring.length - 1) % ring.length], ring[i], ring[(i + 1) % ring.length]].map((w) => mesh.verts[w]);
  return angleOf(v3.norm(v3.sub(v, p)), v3.norm(v3.sub(n, v)));
}

// ─────────────── hull

/**
 * The convex hull of the selected vertices, with `unused` ones deleted. `existing`: faces already on the hull are kept; `holes`: selected faces on
 * it are taken away instead; `join`: flat or nearly flat triangles joined to quads by the same limits as Triangles to Quads.
 */
export function hullOf(mesh, { unused = true, existing = true, holes = false, join = null } = {}) {
  const sel = [...selVSet(mesh)];
  const hull = sel.length >= 4 ? convexHull(sel.map((v) => mesh.verts[v])) : null;
  if (!hull) return false;
  const at = new Map();
  const keyOf = (p) => p.map((x) => Math.round(x * 1e5)).join();
  for (const v of sel) if (!at.has(keyOf(mesh.verts[v]))) at.set(keyOf(mesh.verts[v]), v);
  const id = hull.verts.map((p) => at.get(keyOf(p)));
  const rings = hull.faces.map((f) => f.v.map((i) => id[i]));
  const before = new Map(mesh.faces.map((face, f) => [[...face].sort((a, b) => a - b).join(), f]));
  const inSel = new Set(sel);
  const old = selectedFaces(mesh);
  const on = new Set(rings.flat());
  const kit = faceKit(mesh);
  const made = [];
  const keep = new Set();
  const take = new Set();
  // A face that is there covers the triangles between its corners.
  const facesAt = new Map();
  for (const f of old) for (const v of mesh.faces[f]) { if (!facesAt.has(v)) facesAt.set(v, []); facesAt.get(v).push(f); }
  for (const ring of rings) {
    const tris = cutFace(mesh, ring, 'BEAUTY', 'BEAUTY').map((t) => t.map((i) => ring[i]));
    const same = before.get([...ring].sort((a, b) => a - b).join());
    if (same !== undefined && (existing || holes)) { if (holes) take.add(same); else { keep.add(same); } continue; }
    for (const t of tris) {
      const have = (facesAt.get(t[0]) ?? []).find((f) => mesh.faces[f].includes(t[1]) && mesh.faces[f].includes(t[2]) && mesh.faces[f].every((v) => on.has(v)));
      if (have !== undefined && (existing || holes)) { if (holes) take.add(have); else keep.add(have); } else made.push(kit.add(t, null));
    }
  }
  const outer = new Set(mesh.faces.flatMap((_, f) => (!old.includes(f) && f < kit.old.faces.length ? mesh.faces[f] : [])));
  // Faces of the selection that are not on the hull go with their vertices.
  const gone = new Set(unused ? old.filter((f) => !keep.has(f)) : []);
  for (const f of take) gone.add(f);
  const rest = [...made, ...keep].map((f) => mesh.faces[f]);
  if (unused) mesh.loose = (mesh.loose ?? []).filter(([a, b]) => !(inSel.has(a) && inSel.has(b)));
  filterFaces(mesh, (f) => !gone.has(f));
  const refs = new Set(rest);
  let now = mesh.faces.flatMap((face, f) => (refs.has(face) ? [f] : []));
  if (unused) { const used = new Set(mesh.faces.flat()); for (const [a, b] of mesh.loose ?? []) { used.add(a); used.add(b); } removeVerts(mesh, (v) => inSel.has(v) && !on.has(v) && !outer.has(v) && !used.has(v)); }
  tidyEdges(mesh);
  const places = unused ? null : new Set(sel.map((v) => mesh.verts[v]));
  if (join && !holes) { setFaceSelection(mesh, now); toQuads(mesh, { ...join, faces: now }); now = selectedFaces(mesh); if (join.deselect) return true; }
  if (holes) now = [];
  const more = places ? mesh.verts.flatMap((p, v) => (places.has(p) ? [v] : [])) : holes ? [...on].filter((v) => v < mesh.verts.length) : [];
  selectElements(mesh, { faces: now, edges: [...edgesWithin(mesh, more), ...now.flatMap((f) => faceKeys(mesh.faces[f]))], verts: [...more, ...now.flatMap((f) => mesh.faces[f])] });
  return true;
}

// ─────────────── thinning out

/** Joins selected faces that meet flatter than `limit` (radians), flattest first, and takes out vertices the outline runs straight through. */
export function dissolveLimited(mesh, { limit = 5 * RAD, boundaries = false, delimit = [] } = {}) {
  const faces = new Set(selectedFaces(mesh));
  const sel = selVSet(mesh);
  const stop = new Set(delimit);
  const edges = edgeMap(mesh);
  const uvs = mesh.uvs;
  const blocked = (key, e) => {
    const [f, g] = e.faces;
    if (stop.has('SEAM') && mesh.marks?.seam?.[key]) return true;
    if (stop.has('SHARP') && mesh.marks?.sharp?.[key]) return true;
    if (stop.has('MATERIAL') && (mesh.faceMat?.[f] ?? 0) !== (mesh.faceMat?.[g] ?? 0)) return true;
    if (stop.has('NORMAL')) { const [A, B] = [mesh.faces[f], mesh.faces[g]]; const runs = (face) => face[(face.indexOf(e.a) + 1) % face.length] === e.b; if (runs(A) === runs(B)) return true; }
    if (stop.has('UV') && uvs) for (const v of [e.a, e.b]) { const [p, q] = [uvs[f]?.[mesh.faces[f].indexOf(v)], uvs[g]?.[mesh.faces[g].indexOf(v)]]; if (p && q && (Math.abs(p[0] - q[0]) > 1e-5 || Math.abs(p[1] - q[1]) > 1e-5)) return true; }
    return false;
  };
  // Groups of faces grow by the flattest edge; the normal of a group is that of its whole outline.
  const owner = new Map([...faces].map((f) => [f, f]));
  const root = (f) => { while (owner.get(f) !== f) f = owner.get(f); return f; };
  const groups = new Map([...faces].map((f) => [f, { faces: [f], ring: [...mesh.faces[f]], n: faceNormal(mesh, mesh.faces[f]) }]));
  const open = new Map();
  const between = new Map();
  for (const [key, e] of edges) {
    if (e.faces.length !== 2 || !faces.has(e.faces[0]) || !faces.has(e.faces[1]) || blocked(key, e)) continue;
    open.set(key, e);
    for (const f of e.faces) { if (!between.has(f)) between.set(f, new Set()); between.get(f).add(key); }
  }
  const costs = new Map();
  const costOf = (key) => { const e = open.get(key); const [p, q] = e.faces.map(root); return p === q ? null : angleOf(groups.get(p).n, groups.get(q).n); };
  for (const key of open.keys()) { const c = costOf(key); if (c !== null && c < limit) costs.set(key, c); }
  while (costs.size) {
    let best = null;
    for (const [key, c] of costs) if (!best || c < best[1]) best = [key, c];
    const [key] = best;
    costs.delete(key);
    const e = open.get(key);
    const [p, q] = e.faces.map(root);
    if (p === q) continue;
    const ring = joinRings(groups.get(p).ring, groups.get(q).ring, e.a, e.b);
    if (!ring) continue;
    const into = groups.get(p);
    into.faces.push(...groups.get(q).faces);
    into.ring = ring;
    into.n = faceNormal(mesh, ring);
    groups.delete(q);
    owner.set(q, p);
    for (const k of between.get(q) ?? []) between.get(p).add(k);
    for (const k of between.get(p)) { const c = costOf(k); if (c !== null && c < limit) costs.set(k, c); else costs.delete(k); }
  }
  const list = [...groups.values()].filter((g) => g.faces.length > 1).map((g) => g.faces.sort((a, b) => a - b));
  const before = mesh.verts.length;
  const places = new Map([...sel].map((v) => [mesh.verts[v], v]));
  const { inner } = joinFaces(mesh, list);
  removeVerts(mesh, (v) => inner.has(v));
  tidyEdges(mesh);
  const now = () => mesh.verts.flatMap((p, v) => (places.has(p) ? [v] : []));
  const spots = now();
  if (boundaries) dissolveTwoSided(mesh, spots);
  straighten(mesh, now(), limit, stop);
  const rest = now();
  selectElements(mesh, { verts: rest, edges: edgesWithin(mesh, rest), faces: mesh.faces.flatMap((face, f) => (face.every((v) => places.has(mesh.verts[v])) ? [f] : [])) });
  return before - mesh.verts.length + list.length;
}
const edgesWithin = (mesh, verts) => { const set = new Set(verts); return [...edgeMap(mesh)].flatMap(([key, e]) => (set.has(e.a) && set.has(e.b) ? [key] : [])); };

/** Two rings that share the edge a–b become one; everything else they share next to it goes too. */
function joinRings(A, B, a, b) {
  const [p, q] = A[(A.indexOf(a) + 1) % A.length] === b ? [a, b] : [b, a];
  const turn = (r, v) => { const i = r.indexOf(v); return [...r.slice(i), ...r.slice(0, i)]; };
  const ring = [...turn(A, q), ...turn(B, p).slice(1, -1)];
  if (B[(B.indexOf(q) + 1) % B.length] !== p) return null;
  // Spikes left by further shared edges.
  for (let i = 0; i < ring.length && ring.length > 3;) { const n = ring.length; if (ring[(i + n - 1) % n] === ring[(i + 1) % n]) { ring.splice(i, 1); ring.splice(i % ring.length, 1); i = 0; } else i++; }
  return new Set(ring).size === ring.length && ring.length >= 3 ? ring : null;
}

/** Takes out vertices between two edges whose bend is below `limit`, the straightest first. */
function straighten(mesh, verts, limit, stop) {
  const places = new Set(verts.map((v) => mesh.verts[v]));
  for (;;) {
    const edges = edgeMap(mesh);
    const around = edgesAt(mesh, edges);
    let best = null;
    const bends = [];
    mesh.verts.forEach((p, v) => {
      if (!places.has(p) || around[v].length !== 2) return;
      const [a, b] = around[v].map((key) => { const e = edges.get(key); return e.a === v ? e.b : e.a; });
      if (stop.has('SEAM') && Boolean(mesh.marks?.seam?.[around[v][0]]) !== Boolean(mesh.marks?.seam?.[around[v][1]])) return;
      const bend = angleOf(v3.norm(v3.sub(p, mesh.verts[a])), v3.norm(v3.sub(mesh.verts[b], p)));
      if (bend < limit) bends.push([bend, v, a, b]);
    });
    if (!bends.length) return;
    bends.sort((x, y) => x[0] - y[0]);
    // Those that do not touch can go together.
    const taken = new Set();
    const go = [];
    for (const [, v, a, b] of bends) { if (taken.has(v) || taken.has(a) || taken.has(b)) continue; go.push(v); taken.add(v); taken.add(a); taken.add(b); }
    const tried = go.map((v) => mesh.verts[v]);
    best = dissolveTwoSided(mesh, go);
    const left = new Set(mesh.verts);
    for (const p of tried) if (left.has(p)) places.delete(p);
    if (!best && !places.size) return;
  }
}

/** Undoes a subdivision: every other vertex of the selection's grid goes, twice for one step of it. */
export function unsubdivide(mesh, iterations = 2) {
  const places = new Set([...selVSet(mesh)].map((v) => mesh.verts[v]));
  let any = 0;
  for (let n = 0; n < iterations; n++) {
    const edges = edgeMap(mesh);
    const around = edgesAt(mesh, edges);
    const faceCount = new Array(mesh.verts.length).fill(0);
    for (const face of mesh.faces) for (const v of face) faceCount[v]++;
    // A vertex may go when its faces close round it, or when it lies on a border between two or three edges.
    const may = (v) => {
      if (!places.has(mesh.verts[v])) return false;
      const list = around[v];
      const border = list.filter((key) => edges.get(key).faces.length === 1).length;
      if (list.some((key) => edges.get(key).faces.length > 2)) return false;
      if (!border ? !((list.length === 4 && faceCount[v] === 4) || (list.length === 3 && faceCount[v] === 3)) : !(border === 2 && list.length === 3 && faceCount[v] === 2)) return false;
      return !rings.has(list.map((key) => { const e = edges.get(key); return e.a === v ? e.b : e.a; }).sort((a, b) => a - b).join());
    };
    const rings = new Set(mesh.faces.map((face) => [...face].sort((a, b) => a - b).join()));
    const state = new Int8Array(mesh.verts.length);
    const order = mesh.verts.map((_, v) => v).filter(may);
    const able = new Set(order);
    for (const first of order) {
      if (state[first]) continue;
      // The first that could go stays and decides for all it is joined to by others that could.
      state[first] = 1;
      const queue = [first];
      while (queue.length) {
        const v = queue.shift();
        for (const key of around[v]) { const e = edges.get(key); const w = e.a === v ? e.b : e.a; if (state[w] || !able.has(w)) continue; state[w] = state[v] === 1 ? 2 : 1; queue.push(w); }
      }
    }
    const gone = order.filter((v) => state[v] === 2).map((v) => mesh.verts[v]);
    if (!gone.length) break;
    for (const p of gone) any += dropFan(mesh, mesh.verts.indexOf(p)) ? 1 : 0;
  }
  tidyEdges(mesh);
  const left = mesh.verts.flatMap((p, v) => (places.has(p) ? [v] : []));
  selectElements(mesh, { verts: left, edges: edgesWithin(mesh, left), faces: mesh.faces.flatMap((face, f) => (face.every((v) => places.has(mesh.verts[v])) ? [f] : [])) });
  return any;
}
/** One vertex goes and the ring of its neighbours closes: quads round it meet over new edges from corner to corner. */
function dropFan(mesh, v) {
  const faces = mesh.faces.flatMap((face, f) => (face.includes(v) ? [f] : []));
  // Its neighbours may have gone since it was chosen.
  const spokes = new Map();
  for (const f of faces) { const face = mesh.faces[f]; const i = face.indexOf(v); for (const w of [face[(i + 1) % face.length], face[(i + face.length - 1) % face.length]]) spokes.set(w, (spokes.get(w) ?? 0) + 1); }
  const border = [...spokes.values()].filter((n) => n === 1).length;
  if ([...spokes.values()].some((n) => n > 2) || !((!border && (spokes.size === 4 || spokes.size === 3)) || (border === 2 && spokes.size === 3))) return false;
  const kit = faceKit(mesh);
  const near = new Set();
  for (const f of faces) { const face = mesh.faces[f]; const i = face.indexOf(v); near.add(face[(i + 1) % face.length]); near.add(face[(i + face.length - 1) % face.length]); }
  // Each face gives up its corner; what is left over in the middle becomes a face of its neighbours.
  const step = new Map();
  for (const f of faces) { const face = mesh.faces[f]; const i = face.indexOf(v); step.set(face[(i + face.length - 1) % face.length], [face[(i + 1) % face.length], f]); }
  const starts = [...step.keys()].filter((a) => ![...step.values()].some(([b]) => b === a));
  let ring = [];
  let a = starts[0] ?? step.keys().next().value;
  for (let guard = 0; guard <= step.size && a !== undefined && !ring.includes(a); guard++) { ring.push(a); a = step.get(a)?.[0]; }
  ring = ring.reverse();
  const gone = new Set();
  for (const f of faces) { const left = mesh.faces[f].filter((w) => w !== v); if (left.length >= 3) kit.set(f, left, f); else gone.add(f); }
  if (ring.length >= 3) { const like = faces[0]; kit.add(ring, like, ring.map((w) => { const f = faces.find((g) => kit.old.faces[g].includes(w)); const r = [f, kit.old.faces[f].indexOf(w)]; r.pair = true; return r; })); }
  filterFaces(mesh, (f) => !gone.has(f));
  mesh.loose = (mesh.loose ?? []).filter(([p, q]) => p !== v && q !== v);
  removeVerts(mesh, (w) => w === v);
  return true;
}

// ─────────────── fewer faces

const CHOSEN = '.chosen';
/**
 * Closes edges of the selection, the ones that change its shape least first, until it has `ratio` of its triangles. `weights`: per vertex how ready
 * it is to go, 0 to 1; `symmetry`: 'X', 'Y' or 'Z' to keep both sides of that axis alike. UVs, materials and edge marks stay with what is left.
 */
export function decimateSelected(mesh, ratio, { weights = null, weightFactor = 1, symmetry = null } = {}) {
  const sel = selVSet(mesh);
  if (!selectedFaces(mesh).length) return false;
  const share = (list) => list.reduce((s, face) => s + Math.max(1, face.length - 3), 0);
  const own = share(mesh.faces.filter((face) => face.some((v) => sel.has(v)))) / share(mesh.faces);
  const ready = mesh.verts.map((_, v) => (sel.has(v) ? weights?.[v] ?? 1 : 0));
  const marked = { ...mesh, attributes: { ...mesh.attributes, [CHOSEN]: { domain: 'POINT', type: 'FLOAT', values: ready.map((_, v) => (sel.has(v) ? 1 : 0)) } } };
  const made = collapse(marked, { ratio: 1 - (1 - ratio) * own, groupFactor: weightFactor, symmetry: Boolean(symmetry), symmetryAxis: symmetry ?? 'X' }, ready);
  if (made === marked) return true;
  const chosen = made.attributes[CHOSEN].values.flatMap((x, v) => (x > 0.5 ? [v] : []));
  const mode = mesh.selMode;
  for (const key of Object.keys(mesh)) delete mesh[key];
  Object.assign(mesh, made, { attributes: { ...made.attributes }, selV: [], selF: [] });
  delete mesh.attributes[CHOSEN];
  if (!Object.keys(mesh.attributes).length) delete mesh.attributes;
  if (mode) mesh.selMode = mode;
  selectElements(mesh, { verts: chosen });
  return true;
}

export { splitAlong, weld };
