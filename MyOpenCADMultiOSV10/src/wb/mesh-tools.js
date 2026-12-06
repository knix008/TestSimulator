// More mesh tools (no DOM, no kernel): evaluating a mesh for every kind of defect and repairing each kind on its
// own (duplicated points and facets, non-manifold edges, orientation, degenerate facets, bad indices,
// self-intersections, folds), closing one hole, adding a facet, cutting and trimming with a polygon, trimming
// and sectioning with a plane, refining, segmenting (by curvature and by best-fit planes, cylinders and spheres),
// unwrapping, merging, removing the piece under a point and the facts of a solid.
import { weldMesh, subMesh, harmonizeMesh, boundaryLoops, meshBounds, meshVolume, meshComponents, makeMesh, concatMeshes, curvatures } from './mesh-kit.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a); return l > 1e-15 ? scale(a, 1 / l) : [0, 0, 1]; };
const vtx = (V, i) => [V[3 * i], V[3 * i + 1], V[3 * i + 2]];

/** Facet normal (unit) and area. */
function facet(V, T, t) {
  const a = vtx(V, T[3 * t]); const b = vtx(V, T[3 * t + 1]); const c = vtx(V, T[3 * t + 2]);
  const n = cross(sub(b, a), sub(c, a)); const l = len(n);
  return { a, b, c, normal: l > 1e-20 ? scale(n, 1 / l) : [0, 0, 0], area: l / 2 };
}

/** Facets around each undirected edge: Map(key → [facets]). */
function edgeFacets(T, nv) {
  const map = new Map();
  for (let t = 0; t < T.length / 3; t++) for (let k = 0; k < 3; k++) {
    const a = T[3 * t + k]; const b = T[3 * t + (k + 1) % 3];
    const key = a < b ? a * nv + b : b * nv + a;
    const l = map.get(key); if (l) l.push(t); else map.set(key, [t]);
  }
  return map;
}

// ───────────────────────── self-intersections

/** Does segment pq cross triangle abc (strictly inside)? */
function segmentHitsTriangle(p, q, a, b, c) {
  const e1 = sub(b, a); const e2 = sub(c, a); const d = sub(q, p);
  const h = cross(d, e2); const det = dot(e1, h);
  if (Math.abs(det) < 1e-14) return false;
  const f = 1 / det; const s = sub(p, a);
  const u = f * dot(s, h); if (u < 1e-9 || u > 1 - 1e-9) return false;
  const qv = cross(s, e1); const v = f * dot(d, qv); if (v < 1e-9 || u + v > 1 - 1e-9) return false;
  const t = f * dot(e2, qv);
  return t > 1e-9 && t < 1 - 1e-9;
}

/** Pairs of facets [i, j] that cut through each other (facets that share a point are not tested). */
export function selfIntersections(mesh, limit = 5000) {
  const V = mesh.vertices; const T = mesh.triangles; const nt = T.length / 3;
  const b = meshBounds(mesh); const cell = Math.max(1e-9, b.diagonal / Math.max(4, Math.cbrt(nt) * 1.5));
  const grid = new Map(); const boxes = [];
  for (let t = 0; t < nt; t++) {
    const f = facet(V, T, t); const lo = [0, 1, 2].map((k) => Math.min(f.a[k], f.b[k], f.c[k])); const hi = [0, 1, 2].map((k) => Math.max(f.a[k], f.b[k], f.c[k]));
    boxes.push([lo, hi, f]);
    const i0 = lo.map((v, k) => Math.floor((v - b.min[k]) / cell)); const i1 = hi.map((v, k) => Math.floor((v - b.min[k]) / cell));
    for (let x = i0[0]; x <= i1[0]; x++) for (let y = i0[1]; y <= i1[1]; y++) for (let z = i0[2]; z <= i1[2]; z++) {
      const key = `${x},${y},${z}`; const l = grid.get(key); if (l) l.push(t); else grid.set(key, [t]);
    }
  }
  const seen = new Set(); const out = [];
  for (const list of grid.values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const s = list[i]; const u = list[j]; const key = s < u ? s * nt + u : u * nt + s;
      if (seen.has(key)) continue; seen.add(key);
      if ([0, 1, 2].some((k) => [0, 1, 2].some((m) => T[3 * s + k] === T[3 * u + m]))) continue;
      const [lo1, hi1, f1] = boxes[s]; const [lo2, hi2, f2] = boxes[u];
      if ([0, 1, 2].some((k) => lo1[k] > hi2[k] || lo2[k] > hi1[k])) continue;
      const hit = [[f1.a, f1.b], [f1.b, f1.c], [f1.c, f1.a]].some(([p, q]) => segmentHitsTriangle(p, q, f2.a, f2.b, f2.c))
        || [[f2.a, f2.b], [f2.b, f2.c], [f2.c, f2.a]].some(([p, q]) => segmentHitsTriangle(p, q, f1.a, f1.b, f1.c));
      if (hit) { out.push([Math.min(s, u), Math.max(s, u)]); if (out.length >= limit) return out; }
    }
  }
  return out;
}

// ───────────────────────── evaluate

/** Facets folded back over a neighbour (normals more than `angle` degrees apart across a shared edge). */
export function foldedFacets(mesh, angle = 170) {
  const V = mesh.vertices; const T = mesh.triangles; const nv = V.length / 3;
  const cos = Math.cos((angle * Math.PI) / 180); const out = new Set();
  for (const l of edgeFacets(T, nv).values()) {
    if (l.length !== 2) continue;
    const n1 = facet(V, T, l[0]).normal; const n2 = facet(V, T, l[1]).normal;
    if (len(n1) && len(n2) && dot(n1, n2) < cos) { out.add(l[0]); out.add(l[1]); }
  }
  return [...out];
}

/**
 * Every defect a mesh can have: { duplicatedPoints, duplicatedFacets, nonManifoldEdges, nonManifoldPoints,
 * orientationErrors, degenerateFacets, invalidIndices, invalidPoints, selfIntersections, folds, openEdges }.
 */
export function evaluateMesh(mesh) {
  const V = mesh.vertices; const T = mesh.triangles; const nv = V.length / 3; const nt = T.length / 3;
  let invalidIndices = 0; let invalidPoints = 0;
  for (let i = 0; i < T.length; i++) if (!(T[i] < nv)) invalidIndices++;
  for (let i = 0; i < V.length; i++) if (!Number.isFinite(V[i])) invalidPoints++;
  const ok = invalidIndices === 0 && invalidPoints === 0;
  const clean = ok ? mesh : fixIndices(mesh);
  const welded = weldMesh(clean, 0);
  const duplicatedPoints = clean.vertices.length / 3 - welded.vertices.length / 3;
  const W = welded.triangles; const wn = welded.vertices.length / 3;
  const keys = new Set(); let duplicatedFacets = 0;
  for (let i = 0; i < W.length; i += 3) { const k = [W[i], W[i + 1], W[i + 2]].sort((a, b) => a - b).join(','); if (keys.has(k)) duplicatedFacets++; else keys.add(k); }
  let degenerateFacets = 0;
  for (let t = 0; t < clean.triangles.length / 3; t++) if (facet(clean.vertices, clean.triangles, t).area < 1e-14) degenerateFacets++;
  const edges = edgeFacets(W, wn);
  let nonManifoldEdges = 0; let openEdges = 0; let orientationErrors = 0;
  for (const [key, l] of edges) {
    if (l.length === 1) openEdges++;
    else if (l.length > 2) nonManifoldEdges++;
    else {
      const a = Math.floor(key / wn); const b = key % wn;
      const dir = (t) => { for (let k = 0; k < 3; k++) if (W[3 * t + k] === a && W[3 * t + (k + 1) % 3] === b) return 1; return -1; };
      if (dir(l[0]) === dir(l[1])) orientationErrors++;
    }
  }
  const nonManifoldPoints = nonManifoldPointList(welded).length;
  return {
    points: nv, facets: nt, duplicatedPoints, duplicatedFacets, nonManifoldEdges, nonManifoldPoints, orientationErrors, degenerateFacets,
    invalidIndices, invalidPoints, selfIntersections: selfIntersections(clean).length, folds: foldedFacets(welded).length, openEdges,
  };
}

/** Points where facet fans touch only at the point (a point whose facets form more than one fan). */
function nonManifoldPointList(mesh) {
  const T = mesh.triangles; const nv = mesh.vertices.length / 3;
  const around = Array.from({ length: nv }, () => []);
  for (let t = 0; t < T.length / 3; t++) for (let k = 0; k < 3; k++) around[T[3 * t + k]].push(t);
  const out = [];
  for (let v = 0; v < nv; v++) {
    const fs = around[v]; if (fs.length < 2) continue;
    // Facets around v joined when they share an edge through v.
    const parent = new Map(fs.map((t) => [t, t]));
    const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
    const otherOf = (t) => [0, 1, 2].map((k) => T[3 * t + k]).filter((x) => x !== v);
    const byOther = new Map();
    for (const t of fs) for (const o of otherOf(t)) { const l = byOther.get(o); if (l) l.push(t); else byOther.set(o, [t]); }
    for (const l of byOther.values()) for (let i = 1; i < l.length; i++) parent.set(find(l[i]), find(l[0]));
    if (new Set(fs.map(find)).size > 1) out.push(v);
  }
  return out;
}

// ───────────────────────── repairs (each one kind)

/** Facets whose indices are not points and points that are not numbers dropped. */
export function fixIndices(mesh) {
  const V = mesh.vertices; const nv = V.length / 3;
  const bad = (v) => !(v < nv) || !Number.isFinite(V[3 * v]) || !Number.isFinite(V[3 * v + 1]) || !Number.isFinite(V[3 * v + 2]);
  const T = mesh.triangles;
  return subMesh(mesh, (t) => !bad(T[3 * t]) && !bad(T[3 * t + 1]) && !bad(T[3 * t + 2]));
}
export const removeDuplicatedPoints = (mesh) => weldMesh(mesh, 0);
export function removeDuplicatedFacets(mesh) {
  const T = mesh.triangles; const keys = new Set();
  return subMesh(mesh, (t) => { const k = [T[3 * t], T[3 * t + 1], T[3 * t + 2]].sort((a, b) => a - b).join(','); if (keys.has(k)) return false; keys.add(k); return true; });
}
export function removeDegenerated(mesh) { return subMesh(mesh, (t) => facet(mesh.vertices, mesh.triangles, t).area >= 1e-14); }
/** Facets beyond the first two on an edge dropped. */
export function removeNonManifolds(mesh) {
  const T = mesh.triangles; const drop = new Set();
  for (const l of edgeFacets(T, mesh.vertices.length / 3).values()) if (l.length > 2) for (const t of l.slice(2)) drop.add(t);
  return subMesh(mesh, (t) => !drop.has(t));
}
export const fixOrientation = (mesh) => harmonizeMesh(mesh);
export function removeSelfIntersections(mesh) { const drop = new Set(selfIntersections(mesh).flat()); return subMesh(mesh, (t) => !drop.has(t)); }
export function removeFolds(mesh) { const welded = weldMesh(mesh, 0); const drop = new Set(foldedFacets(welded)); return subMesh(welded, (t) => !drop.has(t)); }

export const REPAIRS = ['indices', 'duplicatedPoints', 'duplicatedFacets', 'degenerations', 'nonManifolds', 'selfIntersections', 'folds', 'orientation'];
const REPAIR_FN = { indices: fixIndices, duplicatedPoints: removeDuplicatedPoints, duplicatedFacets: removeDuplicatedFacets, degenerations: removeDegenerated, nonManifolds: removeNonManifolds, selfIntersections: removeSelfIntersections, folds: removeFolds, orientation: fixOrientation };
/** The chosen repairs (names of REPAIRS, in that order). */
export function repairWith(mesh, chosen) {
  let m = mesh;
  for (const k of REPAIRS) if (chosen.includes(k)) m = REPAIR_FN[k](m);
  return m;
}

// ───────────────────────── holes and facets

/** Holes sorted by size (open-edge loops), each [points]. */
export const holesOf = (mesh) => boundaryLoops(weldMesh(mesh, 0)).sort((a, b) => a.length - b.length);

/** Closes one hole (index into holesOf) with a fan around its middle. */
export function closeHole(mesh, index = 0) {
  const m = weldMesh(mesh, 0);
  const loops = boundaryLoops(m).sort((a, b) => a.length - b.length);
  const loop = loops[index];
  if (!loop) throw new Error('no such hole');
  const V = Array.from(m.vertices); const T = Array.from(m.triangles);
  if (loop.length === 3) T.push(loop[0], loop[2], loop[1]);
  else {
    let c = [0, 0, 0]; for (const v of loop) c = add(c, vtx(m.vertices, v));
    const ci = V.length / 3; V.push(...scale(c, 1 / loop.length));
    for (let i = 0; i < loop.length; i++) T.push(ci, loop[(i + 1) % loop.length], loop[i]);
  }
  return makeMesh(Float32Array.from(V), Uint32Array.from(T));
}

/** Adds a facet through three points (world; existing points within `tol` are reused). */
export function addTriangle(mesh, a, b, c, tol = 1e-6) {
  const V = Array.from(mesh.vertices); const T = Array.from(mesh.triangles);
  const index = (p) => { for (let i = 0; i < V.length; i += 3) if (Math.hypot(V[i] - p[0], V[i + 1] - p[1], V[i + 2] - p[2]) <= tol) return i / 3; V.push(p[0], p[1], p[2]); return V.length / 3 - 1; };
  T.push(index(a), index(b), index(c));
  return makeMesh(Float32Array.from(V), Uint32Array.from(T));
}

/** The connected piece holding the facet nearest `point` removed. */
export function removeComponentAt(mesh, point) {
  const welded = weldMesh(mesh, 0); const { of } = meshComponents(welded);
  const V = welded.vertices; const T = welded.triangles; let best = -1; let bd = Infinity;
  for (let t = 0; t < T.length / 3; t++) { const f = facet(V, T, t); const c = scale(add(add(f.a, f.b), f.c), 1 / 3); const d = len(sub(c, point)); if (d < bd) { bd = d; best = t; } }
  if (best < 0) return welded;
  return subMesh(welded, (t) => of[t] !== of[best]);
}

// ───────────────────────── planes and polygons

/** A frame { origin, x, y, normal } of a plane. */
export function planeFrame(origin, normal) {
  const n = norm(normal); let x = cross([0, 0, 1], n); if (len(x) < 1e-9) x = [1, 0, 0]; x = norm(x);
  return { origin, x, y: cross(n, x), normal: n };
}
const to2 = (f, p) => { const d = sub(p, f.origin); return [dot(d, f.x), dot(d, f.y)]; };

/** Convex polygon pieces of a polygon split by the line a·p = d (keeps both sides). */
function splitPoly(poly, sd) {
  const s = poly.map(sd); const front = []; const back = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]; const q = poly[(i + 1) % poly.length]; const sp = s[i]; const sq = s[(i + 1) % poly.length];
    if (sp >= 0) front.push(p); if (sp <= 0) back.push(p);
    if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) { const t = sp / (sp - sq); const x = p.map((v, k) => v + (q[k] - v) * t); front.push(x); back.push(x); }
  }
  return [front, back].filter((pl) => pl.length >= 3);
}

/** Facets of (3D) polygons fanned from their first point, appended to V and T. */
function emitPolys(polys, V, T, tol) {
  const key = new Map();
  const index = (p) => { const k = `${Math.round(p[0] / tol)},${Math.round(p[1] / tol)},${Math.round(p[2] / tol)}`; let i = key.get(k); if (i === undefined) { i = V.length / 3; V.push(p[0], p[1], p[2]); key.set(k, i); } return i; };
  for (const poly of polys) { const ids = poly.map(index); for (let k = 1; k + 1 < ids.length; k++) if (ids[0] !== ids[k] && ids[k] !== ids[k + 1] && ids[0] !== ids[k + 1]) T.push(ids[0], ids[k], ids[k + 1]); }
}

/** The mesh trimmed by a plane: the side the normal points to is kept (`keep` 'front'), or the other ('back'). */
export function trimByPlane(mesh, origin, normal, keep = 'front') {
  const n = norm(normal); const sd = (p) => dot(sub(p, origin), n) * (keep === 'front' ? 1 : -1);
  const V = mesh.vertices; const T = mesh.triangles; const polys = [];
  for (let t = 0; t < T.length / 3; t++) {
    const f = facet(V, T, t); const tri = [f.a, f.b, f.c];
    const s = tri.map(sd);
    if (s.every((x) => x >= -1e-12)) { polys.push(tri); continue; }
    if (s.every((x) => x <= 1e-12)) continue;
    const [front] = splitPoly(tri, sd).filter((pl) => pl.every((p) => sd(p) >= -1e-9));
    if (front) polys.push(front);
  }
  const out = { V: [], T: [] };
  emitPolys(polys, out.V, out.T, Math.max(1e-9, meshBounds(mesh).diagonal * 1e-9));
  return makeMesh(Float32Array.from(out.V), Uint32Array.from(out.T));
}

/** Section polylines of a mesh by a plane: [{ points, closed }]. */
export function sectionByPlane(mesh, origin, normal) {
  const n = norm(normal); const V = mesh.vertices; const T = mesh.triangles; const nv = V.length / 3;
  const sd = new Float64Array(nv); for (let i = 0; i < nv; i++) sd[i] = dot(sub(vtx(V, i), origin), n);
  const pointOf = new Map(); const segs = [];
  const ep = (a, b) => { const key = a < b ? a * nv + b : b * nv + a; if (!pointOf.has(key)) { const t = sd[a] / (sd[a] - sd[b]); pointOf.set(key, add(vtx(V, a), scale(sub(vtx(V, b), vtx(V, a)), t))); } return key; };
  for (let i = 0; i < T.length; i += 3) {
    const ids = [T[i], T[i + 1], T[i + 2]]; const up = ids.map((v) => sd[v] >= 0);
    if (up[0] === up[1] && up[1] === up[2]) continue;
    const cut = []; for (let k = 0; k < 3; k++) if (up[k] !== up[(k + 1) % 3]) cut.push(ep(ids[k], ids[(k + 1) % 3]));
    if (cut.length === 2 && cut[0] !== cut[1]) segs.push(cut);
  }
  const at = new Map(); segs.forEach((s, i) => { for (const p of s) { const l = at.get(p); if (l) l.push(i); else at.set(p, [i]); } });
  const used = new Uint8Array(segs.length); const out = [];
  const walk = (seg, from) => { const chain = [from]; let cur = seg; let p = from; while (cur !== undefined) { used[cur] = 1; const q = segs[cur][0] === p ? segs[cur][1] : segs[cur][0]; chain.push(q); p = q; cur = (at.get(q) ?? []).find((j) => !used[j]); } return chain; };
  for (const [p, l] of at) if (l.length === 1 && !used[l[0]]) out.push({ points: walk(l[0], p).map((k) => pointOf.get(k)), closed: false });
  for (let i = 0; i < segs.length; i++) if (!used[i]) { const c = walk(i, segs[i][0]); out.push({ points: c.map((k) => pointOf.get(k)), closed: c[0] === c.at(-1) }); }
  return out;
}

/** Is a 2D point inside a polygon (even-odd)? */
export function insidePolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]; const b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/**
 * Cuts (whole facets) or trims (facets split along the outline) a mesh with a polygon seen along the plane of
 * `frame` (from planeFrame): mode 'cut' | 'trim', keep 'outside' (default: what the polygon covers goes) or 'inside'.
 */
export function polygonCut(mesh, polygon3, frame, { mode = 'cut', keep = 'outside' } = {}) {
  const poly = polygon3.map((p) => to2(frame, p));
  const V = mesh.vertices; const T = mesh.triangles;
  const keepIt = (p2) => insidePolygon(p2, poly) === (keep === 'inside');
  if (mode !== 'trim') return subMesh(mesh, (t) => { const f = facet(V, T, t); return keepIt(to2(frame, scale(add(add(f.a, f.b), f.c), 1 / 3))); });
  const edges = poly.map((a, i) => [a, poly[(i + 1) % poly.length]]);
  const polys = [];
  for (let t = 0; t < T.length / 3; t++) {
    const f = facet(V, T, t); let pieces = [[f.a, f.b, f.c]];
    const p2 = pieces[0].map((p) => to2(frame, p));
    const lo = [Math.min(...p2.map((q) => q[0])), Math.min(...p2.map((q) => q[1]))]; const hi = [Math.max(...p2.map((q) => q[0])), Math.max(...p2.map((q) => q[1]))];
    for (const [a, b] of edges) {
      if (Math.max(a[0], b[0]) < lo[0] || Math.min(a[0], b[0]) > hi[0] || Math.max(a[1], b[1]) < lo[1] || Math.min(a[1], b[1]) > hi[1]) continue;
      const nrm = [b[1] - a[1], a[0] - b[0]];
      const sd = (p) => { const q = to2(frame, p); return (q[0] - a[0]) * nrm[0] + (q[1] - a[1]) * nrm[1]; };
      pieces = pieces.flatMap((pc) => splitPoly(pc, sd));
    }
    for (const pc of pieces) { const c = scale(pc.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / pc.length); if (keepIt(to2(frame, c))) polys.push(pc); }
  }
  const out = { V: [], T: [] };
  emitPolys(polys, out.V, out.T, Math.max(1e-9, meshBounds(mesh).diagonal * 1e-9));
  return makeMesh(Float32Array.from(out.V), Uint32Array.from(out.T));
}

// ───────────────────────── refine

/** Edges longer than `maxLength` split (repeatedly, at most `passes` times) without T-junctions. */
export function refineMesh(mesh, maxLength, passes = 8) {
  let V = Array.from(mesh.vertices); let T = Array.from(mesh.triangles);
  for (let pass = 0; pass < passes; pass++) {
    const mid = new Map(); const nv = V.length / 3;
    const long = (a, b) => Math.hypot(V[3 * a] - V[3 * b], V[3 * a + 1] - V[3 * b + 1], V[3 * a + 2] - V[3 * b + 2]) > maxLength;
    const midOf = (a, b) => { const key = a < b ? a * nv + b : b * nv + a; let m = mid.get(key); if (m === undefined) { m = V.length / 3; V.push((V[3 * a] + V[3 * b]) / 2, (V[3 * a + 1] + V[3 * b + 1]) / 2, (V[3 * a + 2] + V[3 * b + 2]) / 2); mid.set(key, m); } return m; };
    // Mark long edges first so both facets of an edge split it.
    const marked = new Set();
    for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) { const a = T[i + k]; const b = T[i + (k + 1) % 3]; if (long(a, b)) marked.add(a < b ? a * nv + b : b * nv + a); }
    if (!marked.size) break;
    const isM = (a, b) => marked.has(a < b ? a * nv + b : b * nv + a);
    const out = [];
    for (let i = 0; i < T.length; i += 3) {
      const t = [T[i], T[i + 1], T[i + 2]];
      const m = [0, 1, 2].map((k) => isM(t[k], t[(k + 1) % 3]));
      const count = m.filter(Boolean).length;
      if (!count) { out.push(...t); continue; }
      if (count === 3) {
        const [ab, bc, ca] = [midOf(t[0], t[1]), midOf(t[1], t[2]), midOf(t[2], t[0])];
        out.push(t[0], ab, ca, ab, t[1], bc, ca, bc, t[2], ab, bc, ca);
        continue;
      }
      // Rotate so the first marked edge starts at index 0.
      const r = m.indexOf(true); const a = t[r]; const b = t[(r + 1) % 3]; const c = t[(r + 2) % 3];
      const mab = midOf(a, b);
      if (count === 1) { out.push(a, mab, c, mab, b, c); continue; }
      if (m[(r + 1) % 3]) { const mbc = midOf(b, c); out.push(a, mab, c, mab, b, mbc, mab, mbc, c); } else { const mca = midOf(c, a); out.push(a, mab, mca, mab, b, c, mab, c, mca); }
    }
    T = out;
  }
  return makeMesh(Float32Array.from(V), Uint32Array.from(T));
}

// ───────────────────────── segmentation

const PALETTE = [[0.9, 0.3, 0.3], [0.3, 0.7, 0.3], [0.3, 0.45, 0.9], [0.95, 0.75, 0.2], [0.7, 0.35, 0.8], [0.2, 0.75, 0.8], [0.95, 0.5, 0.15], [0.55, 0.55, 0.55]];

/** Facets grown into regions: neighbours (sharing an edge) join when `same(t, u)`. Returns { of, regions: [[facets]] }. */
function growRegions(mesh, same) {
  const T = mesh.triangles; const nt = T.length / 3;
  const edges = edgeFacets(T, mesh.vertices.length / 3);
  const nbr = Array.from({ length: nt }, () => []);
  for (const l of edges.values()) if (l.length === 2) { nbr[l[0]].push(l[1]); nbr[l[1]].push(l[0]); }
  const of = new Int32Array(nt).fill(-1); const regions = [];
  for (let s = 0; s < nt; s++) {
    if (of[s] >= 0) continue;
    const r = regions.length; const list = [s]; of[s] = r; const stack = [s];
    while (stack.length) { const t = stack.pop(); for (const u of nbr[t]) if (of[u] < 0 && same(s, t, u)) { of[u] = r; list.push(u); stack.push(u); } }
    regions.push(list);
  }
  return { of, regions };
}

/** A mesh coloured by region (points repeated per facet so each facet takes its region's colour). */
export function colourRegions(mesh, of, colorOf) {
  const V = mesh.vertices; const T = mesh.triangles; const nt = T.length / 3;
  const P = new Float32Array(nt * 9); const C = new Float32Array(nt * 9); const I = new Uint32Array(nt * 3);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const v = T[3 * t + k]; P.set([V[3 * v], V[3 * v + 1], V[3 * v + 2]], 9 * t + 3 * k); C.set(colorOf(of[t]), 9 * t + 3 * k); I[3 * t + k] = 3 * t + k;
  }
  return { vertices: P, triangles: I, colors: C };
}

/** Segments by curvature: facets flat (|mean curvature| below `tolerance` 1/mm), convex or concave grow into regions. */
export function segmentByCurvature(mesh, { tolerance = 0.01, minFacets = 1 } = {}) {
  const m = weldMesh(mesh, 0); const T = m.triangles; const c = curvatures(m);
  const kind = new Int8Array(T.length / 3);
  for (let t = 0; t < kind.length; t++) { const h = (c.mean[T[3 * t]] + c.mean[T[3 * t + 1]] + c.mean[T[3 * t + 2]]) / 3; kind[t] = Math.abs(h) < tolerance ? 0 : h > 0 ? 1 : 2; }
  const { of, regions } = growRegions(m, (s, t, u) => kind[u] === kind[s]);
  const segments = regions.map((f) => ({ facets: f.length, kind: ['flat', 'convex', 'concave'][kind[f[0]]] })).filter((s) => s.facets >= minFacets);
  return { mesh: colourRegions(m, of, (r) => PALETTE[r % PALETTE.length]), segments, of: Array.from(of) };
}

/** Eigenvalues and vectors of a symmetric 3×3 matrix (Jacobi): { values (ascending), vectors (columns) }. */
export function eigenSym3(A) {
  const a = A.map((r) => [...r]); const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 50; it++) {
    let p = 0; let q = 1; for (const [i, j] of [[0, 2], [1, 2]]) if (Math.abs(a[i][j]) > Math.abs(a[p][q])) { p = i; q = j; }
    if (Math.abs(a[p][q]) < 1e-15) break;
    const th = (a[q][q] - a[p][p]) / (2 * a[p][q]); const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
    const c = 1 / Math.sqrt(t * t + 1); const s = t * c;
    for (let k = 0; k < 3; k++) { const akp = a[k][p]; const akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
    for (let k = 0; k < 3; k++) { const apk = a[p][k]; const aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
    for (let k = 0; k < 3; k++) { const vkp = v[k][p]; const vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
  }
  const order = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return { values: order.map((i) => a[i][i]), vectors: order.map((i) => [v[0][i], v[1][i], v[2][i]]) };
}

/** Solves a small linear system (Gauss with pivoting); null when singular. */
function solve(M, b) {
  const n = b.length; const A = M.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-14) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
  }
  return A.map((r, i) => r[n] / A[i][i]);
}

/** Best-fit plane, sphere and cylinder of points (with facet normals): [{ kind, rms, … }] best first. */
export function fitSurfaces(points, normals) {
  const n = points.length; const c = scale(points.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / n);
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) { const d = sub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += d[i] * d[j]; }
  const pe = eigenSym3(cov); const pn = pe.vectors[0];
  const rmsOf = (f) => Math.sqrt(points.reduce((s, p) => s + f(p) ** 2, 0) / n);
  const fits = [{ kind: 'Plane', rms: rmsOf((p) => dot(sub(p, c), pn)), origin: c, normal: pn }];
  // Sphere: x² + y² + z² = 2a·x + 2b·y + 2c·z + d.
  const M = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; const B = [0, 0, 0, 0];
  for (const p of points) { const row = [2 * p[0], 2 * p[1], 2 * p[2], 1]; const r = dot(p, p); for (let i = 0; i < 4; i++) { B[i] += row[i] * r; for (let j = 0; j < 4; j++) M[i][j] += row[i] * row[j]; } }
  const s = solve(M, B);
  if (s) { const center = s.slice(0, 3); const radius = Math.sqrt(Math.max(0, s[3] + dot(center, center))); if (radius > 0 && radius < 1e6) fits.push({ kind: 'Sphere', rms: rmsOf((p) => len(sub(p, center)) - radius), center, radius }); }
  // Cylinder: the axis is across all normals (smallest spread), then a circle in the plane across the axis.
  if (normals?.length) {
    const nc = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const q of normals) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) nc[i][j] += q[i] * q[j];
    const axis = eigenSym3(nc).vectors[0]; const f = planeFrame(c, axis);
    const P2 = points.map((p) => to2(f, p));
    const M2 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; const B2 = [0, 0, 0];
    for (const [x, y] of P2) { const row = [2 * x, 2 * y, 1]; const r = x * x + y * y; for (let i = 0; i < 3; i++) { B2[i] += row[i] * r; for (let j = 0; j < 3; j++) M2[i][j] += row[i] * row[j]; } }
    const s2 = solve(M2, B2);
    if (s2) { const radius = Math.sqrt(Math.max(0, s2[2] + s2[0] ** 2 + s2[1] ** 2)); if (radius > 0 && radius < 1e6) fits.push({ kind: 'Cylinder', rms: Math.sqrt(P2.reduce((a, [x, y]) => a + (Math.hypot(x - s2[0], y - s2[1]) - radius) ** 2, 0) / n), axis, radius, center: add(add(f.origin, scale(f.x, s2[0])), scale(f.y, s2[1])) }); }
  }
  return fits.sort((a, b) => a.rms - b.rms || ['Plane', 'Cylinder', 'Sphere'].indexOf(a.kind) - ['Plane', 'Cylinder', 'Sphere'].indexOf(b.kind));
}

/**
 * Segments by best-fit surfaces: smooth regions (neighbour normals within `angle` degrees) each fitted with a
 * plane, a cylinder or a sphere (the one with the smallest error; 'Freeform' when even that is above `tolerance`).
 */
export function segmentBestFit(mesh, { angle = 20, tolerance = 0.05, minFacets = 1 } = {}) {
  const m = weldMesh(mesh, 0); const V = m.vertices; const T = m.triangles;
  const normals = Array.from({ length: T.length / 3 }, (_, t) => facet(V, T, t).normal);
  const cos = Math.cos((angle * Math.PI) / 180);
  const { of, regions } = growRegions(m, (s, t, u) => dot(normals[t], normals[u]) >= cos);
  const segments = regions.map((facets) => {
    const ids = new Set(); for (const t of facets) for (let k = 0; k < 3; k++) ids.add(T[3 * t + k]);
    const pts = [...ids].map((v) => vtx(V, v));
    if (pts.length < 4) return { facets: facets.length, kind: 'Plane', rms: 0 };
    const [best] = fitSurfaces(pts, facets.map((t) => normals[t]));
    const size = meshBounds({ vertices: Float32Array.from(pts.flat()) }).diagonal || 1;
    return { facets: facets.length, ...best, kind: best.rms <= tolerance * size ? best.kind : 'Freeform' };
  });
  const KIND_COLOR = { Plane: [0.3, 0.55, 0.95], Cylinder: [0.95, 0.6, 0.2], Sphere: [0.35, 0.8, 0.4], Freeform: [0.6, 0.6, 0.6] };
  const shade = (r) => { const base = KIND_COLOR[segments[r].kind]; const k = 0.75 + 0.25 * ((r * 7) % 4) / 3; return base.map((v) => Math.min(1, v * k)); };
  return { mesh: colourRegions(m, of, shade), segments: segments.filter((s) => s.facets >= minFacets), of: Array.from(of) };
}

// ───────────────────────── unwrap

/**
 * Flattens a mesh onto the XY plane by unfolding facet after facet across shared edges (lengths kept within each
 * facet; exact for developable surfaces). Returns { mesh (flat, z = 0), distortion (largest relative change of an
 * edge length after welding) }.
 */
export function unwrapMesh(mesh) {
  const m = weldMesh(mesh, 0); const V = m.vertices; const T = m.triangles; const nt = T.length / 3;
  if (!nt) return { mesh: m, distortion: 0 };
  const edges = edgeFacets(T, V.length / 3); const nv = V.length / 3;
  const P = new Float64Array(nt * 6); const placed = new Uint8Array(nt);
  const local = (t, k) => vtx(V, T[3 * t + k]);
  const put = (t, k, x, y) => { P[6 * t + 2 * k] = x; P[6 * t + 2 * k + 1] = y; };
  const get = (t, v) => { for (let k = 0; k < 3; k++) if (T[3 * t + k] === v) return [P[6 * t + 2 * k], P[6 * t + 2 * k + 1]]; return null; };
  const third = (pa, pb, a, b, c, side) => {
    const ab = len(sub(b, a)); const ac = len(sub(c, a));
    const along = (ab * ab + ac * ac - len(sub(c, b)) ** 2) / (2 * ab); const h = Math.sqrt(Math.max(0, ac * ac - along * along));
    const ux = (pb[0] - pa[0]) / ab; const uy = (pb[1] - pa[1]) / ab;
    return [pa[0] + ux * along - uy * h * side, pa[1] + uy * along + ux * h * side];
  };
  let offsetX = 0;
  for (let seed = 0; seed < nt; seed++) {
    if (placed[seed]) continue;
    // A new piece: its first facet laid flat next to the pieces before.
    const a = local(seed, 0); const b = local(seed, 1); const c = local(seed, 2);
    put(seed, 0, offsetX, 0); put(seed, 1, offsetX + len(sub(b, a)), 0);
    const pc = third([offsetX, 0], [offsetX + len(sub(b, a)), 0], a, b, c, 1); put(seed, 2, pc[0], pc[1]);
    placed[seed] = 1; const queue = [seed]; let maxX = offsetX;
    while (queue.length) {
      const t = queue.shift();
      for (let k = 0; k < 3; k++) {
        const va = T[3 * t + k]; const vb = T[3 * t + (k + 1) % 3];
        const l = edges.get(va < vb ? va * nv + vb : vb * nv + va);
        if (!l || l.length !== 2) continue;
        const u = l[0] === t ? l[1] : l[0];
        if (placed[u]) continue;
        const pa = get(t, va); const pb = get(t, vb);
        const vc = [0, 1, 2].map((j) => T[3 * u + j]).find((v) => v !== va && v !== vb);
        const pt = get(t, [0, 1, 2].map((j) => T[3 * t + j]).find((v) => v !== va && v !== vb));
        // The new point goes on the other side of the shared edge from t's third point.
        const sideOfT = Math.sign((pb[0] - pa[0]) * (pt[1] - pa[1]) - (pb[1] - pa[1]) * (pt[0] - pa[0])) || 1;
        const q = third(pa, pb, vtx(V, va), vtx(V, vb), vtx(V, vc), -sideOfT);
        for (let j = 0; j < 3; j++) { const v = T[3 * u + j]; const p = v === va ? pa : v === vb ? pb : q; put(u, j, p[0], p[1]); }
        placed[u] = 1; queue.push(u);
        maxX = Math.max(maxX, pa[0], pb[0], q[0]);
      }
    }
    offsetX = maxX + 1;
  }
  const flat = new Float32Array(nt * 9); const tris = new Uint32Array(nt * 3);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { flat.set([P[6 * t + 2 * k], P[6 * t + 2 * k + 1], 0], 9 * t + 3 * k); tris[3 * t + k] = 3 * t + k; }
  const out = weldMesh({ vertices: flat, triangles: tris }, Math.max(1e-7, meshBounds(m).diagonal * 1e-6));
  let distortion = 0;
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const l3 = len(sub(local(t, k), local(t, (k + 1) % 3))); const l2 = Math.hypot(P[6 * t + 2 * k] - P[6 * t + 2 * ((k + 1) % 3)], P[6 * t + 2 * k + 1] - P[6 * t + 2 * ((k + 1) % 3) + 1]);
    if (l3 > 1e-12) distortion = Math.max(distortion, Math.abs(l2 - l3) / l3);
  }
  return { mesh: out, distortion };
}

// ───────────────────────── merge and facts

export const mergeMeshes = (list) => concatMeshes(list.map((m) => ({ vertices: m.vertices, triangles: m.triangles })));

/** Is the mesh a proper solid? { closed, manifold, oriented, outward, selfIntersecting, solid, volume }. */
export function evaluateSolid(mesh) {
  const e = evaluateMesh(mesh); const v = meshVolume(weldMesh(mesh, 0));
  const out = { closed: e.openEdges === 0, manifold: e.nonManifoldEdges === 0 && e.nonManifoldPoints === 0, oriented: e.orientationErrors === 0, outward: v > 0, selfIntersecting: e.selfIntersections > 0, volume: Math.abs(v) };
  out.solid = out.closed && out.manifold && out.oriented && out.outward && !out.selfIntersecting && mesh.triangles.length > 0;
  return out;
}

/** Curvatures at the point nearest `point`: { index, point, mean, gaussian, max, min }. */
export function curvatureAt(mesh, point) {
  const m = weldMesh(mesh, 0); const V = m.vertices; let best = 0; let bd = Infinity;
  for (let i = 0; i < V.length / 3; i++) { const d = len(sub(vtx(V, i), point)); if (d < bd) { bd = d; best = i; } }
  const c = curvatures(m);
  return { index: best, point: vtx(V, best), mean: c.mean[best], gaussian: c.gaussian[best], max: c.max[best], min: c.min[best] };
}
