// Plain geometry behind the last parity commands (src/wb/leftover-gaps.js): raising the tolerances written in a
// BREP text, what kind of shape a result is, one facet's facts and the facet nearest a point, an isotropic remesh
// to a target edge length (split, collapse, flip, relax, project back), a facet region grown to fit a plane,
// cylinder or sphere, a polynomial height surface z = f(u, v) fitted over the points' best plane, a structured
// (grid) cloud triangulated, the facets inside a polygon, and programs in the robot controller language (KRL).
import { weldMesh, makeMesh, meshBounds, subMesh, boundaryLoops } from '../wb/mesh-kit.js';
import { refineMesh, insidePolygon } from '../wb/mesh-tools.js';
import { triangleTree } from '../wb/inspection-geom.js';
import { fitShape, eig3, solve } from '../wb/reverse-fit.js';
import { jointsAt, mul, invert, position, eulerOf } from '../wb/robot-kin.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-30 ? scale(a, 1 / l) : [0, 0, 1]; };
const vtx = (V, i) => [V[3 * i], V[3 * i + 1], V[3 * i + 2]];

// ───────────────────────── tolerances in a BREP text

/**
 * The tolerances of a BREP text's vertices, edges and faces raised to at least the given values (0: unchanged).
 * The order OCCT expects is kept: a vertex is never tighter than its edges, an edge never tighter than its faces.
 * Returns { text, changed (how many entries), max: { vertex, edge, face } }.
 */
export function raiseBrepTolerance(text, { vertex = 0, edge = 0, face = 0 } = {}) {
  const lines = String(text).split('\n');
  const start = lines.findIndex((l) => l.startsWith('TShapes'));
  const faceTol = Math.max(0, Number(face) || 0);
  const edgeTol = Math.max(faceTol, Number(edge) || 0);
  const vertexTol = Math.max(edgeTol, Number(vertex) || 0);
  const max = { vertex: 0, edge: 0, face: 0 };
  let changed = 0;
  const fmt = (v) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(15))));
  for (let i = Math.max(0, start); i < lines.length - 1; i++) {
    const tag = lines[i].trim();
    if (tag === 've' || tag === 'Ve') {
      const old = Number(lines[i + 1].trim());
      if (!Number.isFinite(old)) continue;
      const v = Math.max(old, vertexTol);
      if (v !== old) { lines[i + 1] = fmt(v); changed++; }
      max.vertex = Math.max(max.vertex, v);
    } else if (tag === 'Ed') {
      const parts = lines[i + 1].trim().split(/\s+/);
      const old = Number(parts[0]);
      if (!Number.isFinite(old)) continue;
      const v = Math.max(old, edgeTol);
      if (v !== old) { parts[0] = fmt(v); lines[i + 1] = ` ${parts.join(' ')}`; changed++; }
      max.edge = Math.max(max.edge, v);
    } else if (tag === 'Fa') {
      const parts = lines[i + 1].trim().split(/\s+/);
      const old = Number(parts[1]);
      if (!Number.isFinite(old)) continue;
      const v = Math.max(old, faceTol);
      if (v !== old) { parts[1] = fmt(v); lines[i + 1] = `${parts[0]}  ${parts.slice(1).join(' ')}`; changed++; }
      max.face = Math.max(max.face, v);
    }
  }
  return { text: lines.join('\n'), changed, max };
}

/** The largest vertex, edge and face tolerances written in a BREP text. */
export const brepTolerances = (text) => raiseBrepTolerance(text).max;

// ───────────────────────── shape kinds (colour code)

export const SHAPE_KINDS = ['invalid', 'empty', 'solid', 'solids', 'shell', 'face', 'wire', 'vertex'];
/** The colour of each kind: invalid red, solids green / teal, open shells yellow, faces blue, wires violet. */
export const KIND_COLORS = { invalid: '#e03131', empty: '#868e96', solid: '#40c057', solids: '#12b886', shell: '#fab005', face: '#4dabf7', wire: '#be4bdb', vertex: '#495057' };
export const KIND_NAMES = {
  invalid: { ko: '잘못된 모양', en: 'Invalid shape' }, empty: { ko: '빈 모양', en: 'Empty shape' }, solid: { ko: '솔리드', en: 'Solid' }, solids: { ko: '솔리드 여럿', en: 'Several solids' },
  shell: { ko: '열린 셸', en: 'Open shell' }, face: { ko: '면', en: 'Faces' }, wire: { ko: '선·와이어', en: 'Wires and edges' }, vertex: { ko: '점', en: 'Vertices' },
};

/** How many sub-shapes of an OCCT kind a shape holds. */
function countOf(oc, shape, kind) {
  const ex = new oc.TopExp_Explorer(shape.wrapped, kind, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  let n = 0;
  try { for (; ex.More(); ex.Next()) n++; } finally { ex.delete(); }
  return n;
}

/** What a shape is, for the colour code: one of SHAPE_KINDS. */
export function shapeKind(R, shape) {
  if (!shape?.wrapped || shape.wrapped.IsNull?.()) return 'empty';
  const oc = R.getOC();
  const E = oc.TopAbs_ShapeEnum;
  const vertices = countOf(oc, shape, E.TopAbs_VERTEX);
  if (!vertices) return 'empty';
  const check = new oc.BRepCheck_Analyzer(shape.wrapped, true, false);
  const valid = check.IsValid(); check.delete();
  if (!valid) return 'invalid';
  const solids = countOf(oc, shape, E.TopAbs_SOLID);
  if (solids) return solids > 1 ? 'solids' : 'solid';
  if (countOf(oc, shape, E.TopAbs_SHELL)) return 'shell';
  if (countOf(oc, shape, E.TopAbs_FACE)) return 'face';
  if (countOf(oc, shape, E.TopAbs_EDGE)) return 'wire';
  return 'vertex';
}

// ───────────────────────── facets

/** The facet whose surface is nearest a point: { facet, point, distance } (null for an empty mesh). */
export function nearestFacet(mesh, point) {
  const tree = triangleTree(mesh);
  const hit = tree.nearest(point);
  return hit ? { facet: hit.triangle, point: hit.point, distance: hit.unsigned } : null;
}

/** One facet's facts: { index, points (its corner indices and places), normal, area, centre, neighbours (facets sharing an edge), edges (lengths) }. */
export function facetInfo(mesh, t) {
  const V = mesh.vertices; const T = mesh.triangles; const nt = T.length / 3;
  if (!(t >= 0 && t < nt)) return null;
  const ids = [T[3 * t], T[3 * t + 1], T[3 * t + 2]];
  const P = ids.map((i) => vtx(V, i));
  const n = cross(sub(P[1], P[0]), sub(P[2], P[0]));
  const key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  // Neighbours: other facets on the same edges (by index, or by place when the mesh repeats points per facet).
  const at = (i) => vtx(V, i).map((x) => Math.round(x * 1e6)).join(',');
  const mine = new Set([0, 1, 2].map((k) => key(at(ids[k]), at(ids[(k + 1) % 3]))));
  const neighbours = [];
  for (let u = 0; u < nt; u++) {
    if (u === t) continue;
    for (let k = 0; k < 3; k++) if (mine.has(key(at(T[3 * u + k]), at(T[3 * u + (k + 1) % 3])))) { neighbours.push(u); break; }
  }
  return {
    index: t, points: ids.map((i, k) => ({ index: i, point: P[k] })), normal: unit(n), area: len(n) / 2,
    centre: scale(add(add(P[0], P[1]), P[2]), 1 / 3), neighbours, edges: [0, 1, 2].map((k) => len(sub(P[(k + 1) % 3], P[k]))),
  };
}

// ───────────────────────── isotropic remesh

/** Mean, shortest and longest edge of a mesh. */
export function edgeStats(mesh) {
  const V = mesh.vertices; const T = mesh.triangles; const seen = new Set(); const nv = V.length / 3;
  let sum = 0; let n = 0; let lo = Infinity; let hi = 0;
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = T[i + k]; const b = T[i + (k + 1) % 3]; const key = a < b ? a * nv + b : b * nv + a;
    if (seen.has(key)) continue; seen.add(key);
    const l = len(sub(vtx(V, a), vtx(V, b))); sum += l; n++; lo = Math.min(lo, l); hi = Math.max(hi, l);
  }
  return { mean: n ? sum / n : 0, min: n ? lo : 0, max: hi, count: n };
}

/** Facets around every undirected edge of nested triangles: Map(key → [facets]). */
function edgeMap(T, nv) {
  const map = new Map();
  T.forEach((t, f) => { if (!t) return; for (let k = 0; k < 3; k++) { const a = t[k]; const b = t[(k + 1) % 3]; const key = a < b ? a * nv + b : b * nv + a; const l = map.get(key); if (l) l.push(f); else map.set(key, [f]); } });
  return map;
}
const triNormal = (P, t) => cross(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]]));

/**
 * Remeshes a surface so its edges are near `target` long (0: the mean edge of the input): long edges split, short
 * ones collapsed, edges flipped towards six neighbours a point, points relaxed along the surface and pulled back
 * onto the input. Open borders and sharp edges (dihedral above `featureAngle` degrees) stay where they are.
 * Returns { mesh, info: { target, facetsBefore, facets, mean, min, max } }.
 */
export function remeshIsotropic(mesh, { target = 0, iterations = 5, featureAngle = 40, project = true } = {}) {
  const welded = weldMesh(mesh, Math.max(1e-9, meshBounds(mesh).diagonal * 1e-7));
  if (!welded.triangles.length) throw new Error('remesh: the mesh is empty');
  const L = target > 0 ? target : edgeStats(welded).mean;
  const tree = project ? triangleTree(welded) : null;
  const hi = (4 / 3) * L; const lo = (4 / 5) * L;
  const cosFeature = Math.cos((featureAngle * Math.PI) / 180);
  let cur = welded;
  for (let it = 0; it < Math.max(1, iterations); it++) {
    // 1. Split every edge longer than 4/3 L (in passes: a long edge is halved until it is short enough).
    cur = refineMesh(cur, hi, 6);
    let P = []; for (let i = 0; i < cur.vertices.length / 3; i++) P.push(vtx(cur.vertices, i));
    let T = []; for (let i = 0; i < cur.triangles.length; i += 3) T.push([cur.triangles[i], cur.triangles[i + 1], cur.triangles[i + 2]]);
    /** Points on a border or a sharp edge (they are not moved, and edges between them are kept). */
    const fixedOf = () => {
      const fixed = new Uint8Array(P.length); const sharp = new Set();
      const nv = P.length; const em = edgeMap(T, nv);
      for (const [key, fs] of em) {
        const a = Math.floor(key / nv); const b = key % nv;
        let hard = fs.length !== 2;
        if (!hard) { const n1 = unit(triNormal(P, T[fs[0]])); const n2 = unit(triNormal(P, T[fs[1]])); hard = dot(n1, n2) < cosFeature; }
        if (hard) { fixed[a] = 1; fixed[b] = 1; sharp.add(key); }
      }
      return { fixed, sharp, em };
    };
    // 2. Collapse edges shorter than 4/5 L into their middle when that keeps the surface sound.
    {
      const { fixed } = fixedOf();
      const facetsOf = Array.from({ length: P.length }, () => []);
      T.forEach((t, f) => t.forEach((v) => facetsOf[v].push(f)));
      const nbrs = (v) => { const s = new Set(); for (const f of facetsOf[v]) if (T[f]) for (const u of T[f]) if (u !== v) s.add(u); return s; };
      const edges = [];
      const nv = P.length; const seen = new Set();
      T.forEach((t) => { for (let k = 0; k < 3; k++) { const a = t[k]; const b = t[(k + 1) % 3]; const key = a < b ? a * nv + b : b * nv + a; if (seen.has(key)) continue; seen.add(key); const l = len(sub(P[a], P[b])); if (l < lo) edges.push([l, a, b]); } });
      edges.sort((x, y) => x[0] - y[0]);
      const locked = new Uint8Array(P.length);
      for (const [, a, b] of edges) {
        if (locked[a] || locked[b] || fixed[a] || fixed[b]) continue;
        const na = nbrs(a); const nb = nbrs(b);
        const common = [...na].filter((u) => nb.has(u));
        if (common.length !== 2) continue;
        const m = scale(add(P[a], P[b]), 0.5);
        let ok = true;
        for (const u of new Set([...na, ...nb])) if (u !== a && u !== b && len(sub(P[u], m)) > hi) { ok = false; break; }
        if (!ok) continue;
        // No facet may turn over.
        for (const f of [...facetsOf[a], ...facetsOf[b]]) {
          const t = T[f]; if (!t || (t.includes(a) && t.includes(b))) continue;
          const before = triNormal(P, t); const moved = t.map((v) => (v === a || v === b ? m : P[v]));
          const after = cross(sub(moved[1], moved[0]), sub(moved[2], moved[0]));
          if (dot(unit(before), unit(after)) < 0.3 || len(after) < 1e-14) { ok = false; break; }
        }
        if (!ok) continue;
        P[a] = m;
        for (const f of facetsOf[b]) { const t = T[f]; if (!t) continue; if (t.includes(a)) { T[f] = null; continue; } T[f] = t.map((v) => (v === b ? a : v)); facetsOf[a].push(f); }
        facetsOf[b] = [];
        locked[a] = 1; locked[b] = 1; for (const u of na) locked[u] = 1; for (const u of nb) locked[u] = 1;
      }
      T = T.filter(Boolean);
    }
    // 3. Flip edges when that brings the corners' neighbour counts nearer six (four on a border).
    for (let pass = 0; pass < 2; pass++) {
      const { fixed, sharp, em } = fixedOf();
      const valence = new Int32Array(P.length);
      for (const key of em.keys()) { valence[Math.floor(key / P.length)]++; valence[key % P.length]++; }
      const goal = (v) => (fixed[v] ? 4 : 6);
      const locked = new Uint8Array(P.length);
      const nv = P.length;
      let flips = 0;
      for (const [key, fs] of em) {
        if (fs.length !== 2 || sharp.has(key)) continue;
        const a = Math.floor(key / nv); const b = key % nv;
        const f1 = T[fs[0]]; const f2 = T[fs[1]];
        const c = f1.find((v) => v !== a && v !== b); const d = f2.find((v) => v !== a && v !== b);
        if (c === undefined || d === undefined || c === d || locked[a] || locked[b] || locked[c] || locked[d]) continue;
        const cdKey = c < d ? c * nv + d : d * nv + c;
        if (em.has(cdKey)) continue;
        const before = [a, b, c, d].reduce((s, v) => s + Math.abs(valence[v] - goal(v)), 0);
        const after = Math.abs(valence[a] - 1 - goal(a)) + Math.abs(valence[b] - 1 - goal(b)) + Math.abs(valence[c] + 1 - goal(c)) + Math.abs(valence[d] + 1 - goal(d));
        if (after >= before) continue;
        // f1 runs a→b→c (some rotation), so the flipped pair is (a, d, c) and (d, b, c) in that sense.
        const i = f1.indexOf(a); const forward = f1[(i + 1) % 3] === b;
        const [x, y] = forward ? [a, b] : [b, a];
        const n1 = [x, d, c]; const n2 = [d, y, c];
        const old = unit(add(unit(triNormal(P, f1)), unit(triNormal(P, f2))));
        const m1 = triNormal(P, n1); const m2 = triNormal(P, n2);
        if (len(m1) < 1e-14 || len(m2) < 1e-14 || dot(unit(m1), old) < 0.3 || dot(unit(m2), old) < 0.3) continue;
        T[fs[0]] = n1; T[fs[1]] = n2;
        valence[a]--; valence[b]--; valence[c]++; valence[d]++;
        locked[a] = locked[b] = locked[c] = locked[d] = 1;
        flips++;
      }
      if (!flips) break;
    }
    // 4. Relax: each free point moves to its neighbours' centre along the surface, 5. then back onto the input.
    {
      const { fixed } = fixedOf();
      const N = P.map(() => [0, 0, 0]); const C = P.map(() => [0, 0, 0]); const cnt = new Int32Array(P.length);
      for (const t of T) {
        const n = triNormal(P, t);
        for (let k = 0; k < 3; k++) { const v = t[k]; N[v] = add(N[v], n); for (const u of [t[(k + 1) % 3], t[(k + 2) % 3]]) { C[v] = add(C[v], P[u]); cnt[v]++; } }
      }
      // Every point goes back onto the input (a point on a sharp edge or border stays where it is on it).
      P = P.map((p, v) => {
        let q = p;
        if (!fixed[v] && cnt[v]) { const n = unit(N[v]); const d = sub(scale(C[v], 1 / cnt[v]), p); q = add(p, sub(d, scale(n, dot(d, n)))); }
        if (tree) q = tree.nearest(q).point;
        return q;
      });
    }
    // Drop unused points.
    const used = new Int32Array(P.length).fill(-1); const outP = [];
    for (const t of T) for (const v of t) if (used[v] < 0) { used[v] = outP.length; outP.push(P[v]); }
    cur = makeMesh(outP, T.map((t) => t.map((v) => used[v])));
  }
  const s = edgeStats(cur);
  return { mesh: cur, info: { target: L, facetsBefore: welded.triangles.length / 3, facets: cur.triangles.length / 3, mean: s.mean, min: s.min, max: s.max } };
}

// ───────────────────────── a facet region fitting a primitive

/** Distance from a point to a fitted plane, cylinder or sphere (unsigned). */
export function primitiveDistance(fit, p) {
  if (fit.kind === 'plane') return Math.abs(dot(sub(p, fit.origin), fit.normal));
  if (fit.kind === 'sphere') return Math.abs(len(sub(p, fit.center)) - fit.radius);
  if (fit.kind === 'cylinder') { const w = sub(p, fit.base); return Math.abs(len(sub(w, scale(fit.axis, dot(w, fit.axis)))) - fit.radius); }
  if (fit.kind === 'cone') { const w = sub(p, fit.apex); const t = dot(w, fit.axis); const r = len(sub(w, scale(fit.axis, t))); const a = (fit.angle * Math.PI) / 180; return Math.abs(r * Math.cos(a) - t * Math.sin(a)); }
  return Infinity;
}

/**
 * The region of facets around a seed facet that lies on one plane, cylinder or sphere: grown first over smooth
 * neighbours, fitted, then grown again over every facet whose corners are within `tolerance` of the fit (0: three
 * times its RMS, at least a thousandth of the mesh size) and refitted until it settles.
 * Returns { facets (indices into the welded mesh), mesh (the segment), fit, tolerance, welded }.
 */
export function growPrimitiveSegment(mesh, seed, { kind = 'Plane', tolerance = 0, smoothAngle = 30 } = {}) {
  const W = weldMesh(mesh, Math.max(1e-9, meshBounds(mesh).diagonal * 1e-9));
  const V = W.vertices; const T = W.triangles; const nt = T.length / 3; const nv = V.length / 3;
  const seedFacet = Array.isArray(seed) ? nearestFacet(W, seed)?.facet ?? -1 : seed;
  if (!(seedFacet >= 0 && seedFacet < nt)) throw new Error('segment: no facet at the seed');
  const em = new Map();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const a = T[3 * t + k]; const b = T[3 * t + (k + 1) % 3]; const key = a < b ? a * nv + b : b * nv + a; const l = em.get(key); if (l) l.push(t); else em.set(key, [t]); }
  const nbr = Array.from({ length: nt }, () => []);
  for (const l of em.values()) for (const x of l) for (const y of l) if (x !== y) nbr[x].push(y);
  const normal = (t) => unit(cross(sub(vtx(V, T[3 * t + 1]), vtx(V, T[3 * t])), sub(vtx(V, T[3 * t + 2]), vtx(V, T[3 * t]))));
  const cosSmooth = Math.cos((smoothAngle * Math.PI) / 180);
  // First guess: smooth neighbours (each within smoothAngle of the facet it was reached from).
  const need = { plane: 3, sphere: 12, cylinder: 24, cone: 30 }[String(kind).toLowerCase()] ?? 12;
  let region = new Set([seedFacet]);
  {
    const queue = [seedFacet];
    while (queue.length && region.size < need * 4) {
      const t = queue.shift(); const n = normal(t);
      for (const u of nbr[t]) if (!region.has(u) && dot(normal(u), n) >= cosSmooth) { region.add(u); queue.push(u); }
    }
  }
  const pointsOf = (set) => { const ids = new Set(); for (const t of set) for (let k = 0; k < 3; k++) ids.add(T[3 * t + k]); return [...ids].map((i) => vtx(V, i)); };
  const diag = meshBounds(W).diagonal;
  let fit = null; let tol = 0;
  for (let round = 0; round < 8; round++) {
    const pts = pointsOf(region);
    fit = fitShape(kind, pts);
    tol = tolerance > 0 ? tolerance : Math.max(3 * fit.rms, diag * 1e-3);
    const on = (t) => [0, 1, 2].every((k) => primitiveDistance(fit, vtx(V, T[3 * t + k])) <= tol);
    const next = new Set();
    if (on(seedFacet)) {
      next.add(seedFacet);
      const queue = [seedFacet];
      while (queue.length) { const t = queue.pop(); for (const u of nbr[t]) if (!next.has(u) && on(u)) { next.add(u); queue.push(u); } }
    } else for (const t of region) next.add(t);
    const same = next.size === region.size && [...next].every((t) => region.has(t));
    region = next;
    if (same) break;
  }
  const facets = [...region].sort((a, b) => a - b);
  const keep = new Uint8Array(nt); for (const t of facets) keep[t] = 1;
  return { facets, mesh: subMesh(W, (t) => keep[t] === 1), fit, tolerance: tol, welded: W, seed: seedFacet };
}

// ───────────────────────── polynomial height surface

/** The exponents (i, j) with i + j ≤ degree. */
export const polyTerms = (degree) => { const out = []; for (let d = 0; d <= degree; d++) for (let i = d; i >= 0; i--) out.push([i, d - i]); return out; };

/**
 * A polynomial surface z = Σ c·u^i·v^j (i + j ≤ degree) fitted by least squares over the points' best plane.
 * Returns { kind: 'polynomial', degree, origin, axes: [u, v, normal], range: { u: [lo, hi], v: [lo, hi] },
 * coefficients, rms, max, count, evaluate(s, t) (s, t in 0…1 over the range → a 3D point), height(u, v) }.
 */
export function fitPolynomialSurface(points, degree = 2) {
  const deg = Math.max(1, Math.min(8, Math.round(degree)));
  const terms = polyTerms(deg);
  if (points.length < terms.length) throw new Error(`fit: ${terms.length} points needed`);
  const c = scale(points.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / points.length);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) { const d = sub(p, c); for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) C[r][s] += d[r] * d[s]; }
  const e = eig3(C).vectors;
  const n = unit(e[0]); const u = unit(e[2]); const v = unit(cross(n, u));
  const local = points.map((p) => { const d = sub(p, c); return [dot(d, u), dot(d, v), dot(d, n)]; });
  const ur = [Math.min(...local.map((q) => q[0])), Math.max(...local.map((q) => q[0]))];
  const vr = [Math.min(...local.map((q) => q[1])), Math.max(...local.map((q) => q[1]))];
  // Normalised coordinates (−1…1) keep the normal equations well conditioned.
  const su = Math.max(1e-12, (ur[1] - ur[0]) / 2); const sv = Math.max(1e-12, (vr[1] - vr[0]) / 2);
  const mu = (ur[0] + ur[1]) / 2; const mv = (vr[0] + vr[1]) / 2;
  const row = (x, y) => { const a = (x - mu) / su; const b = (y - mv) / sv; return terms.map(([i, j]) => a ** i * b ** j); };
  const k = terms.length;
  const A = Array.from({ length: k }, () => new Array(k).fill(0)); const rhs = new Array(k).fill(0);
  for (const q of local) { const r = row(q[0], q[1]); for (let i = 0; i < k; i++) { rhs[i] += r[i] * q[2]; for (let j = 0; j < k; j++) A[i][j] += r[i] * r[j]; } }
  for (let i = 0; i < k; i++) A[i][i] += 1e-12;
  const coef = solve(A, rhs);
  if (!coef) throw new Error('fit: degenerate points');
  const height = (x, y) => row(x, y).reduce((s, r, i) => s + r * coef[i], 0);
  const res = local.map((q) => q[2] - height(q[0], q[1]));
  let sq = 0; let mx = 0; for (const r of res) { sq += r * r; mx = Math.max(mx, Math.abs(r)); }
  const toWorld = (x, y, z) => add(c, add(add(scale(u, x), scale(v, y)), scale(n, z)));
  return {
    kind: 'polynomial', degree: deg, origin: c, axes: [u, v, n], range: { u: ur, v: vr }, coefficients: coef, terms,
    rms: Math.sqrt(sq / res.length), max: mx, count: points.length,
    height, evaluate: (s, t) => { const x = ur[0] + s * (ur[1] - ur[0]); const y = vr[0] + t * (vr[1] - vr[0]); return toWorld(x, y, height(x, y)); },
  };
}

// ───────────────────────── structured (grid) clouds

/**
 * Triangles of a grid cloud (`width` points a row, rows one after another): two per cell whose four corners are
 * real points (not NaN) and whose edges are at most `maxEdge` (0: four times the median spacing).
 * Returns { mesh, cells, skipped }.
 */
export function gridTriangulation(flat, width, height, { maxEdge = 0 } = {}) {
  const n = width * height;
  if (!(width >= 2 && height >= 2) || flat.length / 3 < n) throw new Error(`grid: ${width} × ${height} needs ${n} points`);
  const ok = (i) => Number.isFinite(flat[3 * i]) && Number.isFinite(flat[3 * i + 1]) && Number.isFinite(flat[3 * i + 2]);
  const d = (i, j) => Math.hypot(flat[3 * i] - flat[3 * j], flat[3 * i + 1] - flat[3 * j + 1], flat[3 * i + 2] - flat[3 * j + 2]);
  let limit = maxEdge;
  if (!(limit > 0)) {
    const sample = [];
    const step = Math.max(1, Math.floor(n / 4000));
    for (let i = 0; i < n; i += step) { const x = i % width; if (x + 1 < width && ok(i) && ok(i + 1)) sample.push(d(i, i + 1)); if (i + width < n && ok(i) && ok(i + width)) sample.push(d(i, i + width)); }
    sample.sort((a, b) => a - b);
    limit = 4 * (sample[Math.floor(sample.length / 2)] ?? 1);
  }
  const map = new Int32Array(n).fill(-1); const P = []; const T = [];
  const id = (i) => { if (map[i] < 0) { map[i] = P.length / 3; P.push(flat[3 * i], flat[3 * i + 1], flat[3 * i + 2]); } return map[i]; };
  let cells = 0; let skipped = 0;
  for (let y = 0; y + 1 < height; y++) for (let x = 0; x + 1 < width; x++) {
    const a = y * width + x; const b = a + 1; const c = a + width + 1; const e = a + width;
    if (![a, b, c, e].every(ok) || d(a, b) > limit || d(b, c) > limit || d(c, e) > limit || d(e, a) > limit) { skipped++; continue; }
    // The shorter diagonal splits the cell.
    if (d(a, c) <= d(b, e)) T.push(id(a), id(b), id(c), id(a), id(c), id(e)); else T.push(id(a), id(b), id(e), id(b), id(c), id(e));
    cells++;
  }
  return { mesh: makeMesh(Float32Array.from(P), Uint32Array.from(T)), cells, skipped, maxEdge: limit };
}

// ───────────────────────── mesh borders, polygon segments

/** The open border loops of a mesh as closed point lists (world points), longest first. */
export function boundaryPolylines(mesh) {
  const W = weldMesh(mesh, Math.max(1e-9, meshBounds(mesh).diagonal * 1e-9));
  return boundaryLoops(W).map((loop) => loop.map((i) => vtx(W.vertices, i))).sort((a, b) => b.length - a.length);
}

/** The facets whose centre, seen along `frame` (planeFrame: { origin, x, y, normal }), falls inside a polygon. */
export function facetsInPolygon(mesh, polygon3, frame) {
  const to2 = (p) => { const d = sub(p, frame.origin); return [dot(d, frame.x ?? frame.xDir), dot(d, frame.y ?? frame.yDir)]; };
  const poly = polygon3.map(to2);
  const V = mesh.vertices; const T = mesh.triangles; const out = [];
  for (let t = 0; t < T.length / 3; t++) {
    const c = scale(add(add(vtx(V, T[3 * t]), vtx(V, T[3 * t + 1])), vtx(V, T[3 * t + 2])), 1 / 3);
    if (insidePolygon(to2(c), poly)) out.push(t);
  }
  return out;
}

/** A mesh with one colour per facet (points repeated per facet): `colorOf(t)` → [r, g, b]. */
export function paintFacets(mesh, colorOf) {
  const V = mesh.vertices; const T = mesh.triangles; const nt = T.length / 3;
  const P = new Float32Array(nt * 9); const C = new Float32Array(nt * 9); const I = new Uint32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const col = colorOf(t);
    for (let k = 0; k < 3; k++) { const v = T[3 * t + k]; P.set([V[3 * v], V[3 * v + 1], V[3 * v + 2]], 9 * t + 3 * k); C.set(col, 9 * t + 3 * k); I[3 * t + k] = 3 * t + k; }
  }
  return { vertices: P, triangles: I, colors: C };
}

// ───────────────────────── robot controller language (KRL)

const f3 = (v) => (Math.round((Number(v) || 0) * 1000) / 1000).toFixed(3);
const krlName = (s) => (String(s ?? '').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^(\d)/, '_$1').slice(0, 24) || 'MAIN');
/** A pose as a KRL frame aggregate {X, Y, Z, A, B, C} (A about Z, B about Y, C about X; mm and degrees). */
export function krlFrame(m) {
  const [x, y, z] = position(m); const [rx, ry, rz] = eulerOf(m);
  return `{X ${f3(x)}, Y ${f3(y)}, Z ${f3(z)}, A ${f3(rz)}, B ${f3(ry)}, C ${f3(rx)}}`;
}
/** Joint values as a KRL axis aggregate: A1 … A6, then E1 … for more joints. */
export function krlAxes(q, { external = false } = {}) {
  const names = q.map((_, i) => (i < 6 ? `A${i + 1}` : `E${i - 5}`));
  const list = q.map((v, i) => `${names[i]} ${f3(v)}`);
  if (external) for (let i = q.length; i < 6; i++) list.push(`A${i + 1} 0.000`);
  return `{${list.join(', ')}}`;
}

/**
 * A trajectory as a program in the robot controller language (KRL): `full` false writes the compact subroutine
 * (motions with inline positions), true the full one (declared joint and pose points, tool, base, speeds and
 * accelerations set up, start and end at the home position). Positions are relative to the robot's base.
 */
export function krlProgram(name, waypoints, plan, { base, tcp = 0, full = false, home = null, maxJointSpeed = 180 } = {}) {
  const prog = krlName(name);
  const at = [plan.samples[0]?.q ?? []];
  let t = 0;
  for (const s of plan.segments) { t += s.time; at.push(jointsAt(plan, t)); }
  const invBase = invert(base);
  const pts = waypoints.map((wp, i) => ({
    label: krlName(wp.name ?? `P${i + 1}`), type: i === 0 ? 'joint' : wp.type, speed: Number(wp.speed) || (wp.type === 'linear' ? 100 : 60),
    q: at[i] ?? at.at(-1), frame: krlFrame(mul(invBase, wp.pose)),
  }));
  const pct = (deg) => Math.max(1, Math.min(100, Math.round((100 * deg) / maxJointSpeed)));
  const out = [];
  if (!full) {
    out.push(`DEF ${prog}( )`, `; ${String(name)} - compact subroutine (mm, degrees)`, ';FOLD INI', '  BAS (#INITMOV, 0)', ';ENDFOLD (INI)', `$TOOL = {X 0.000, Y 0.000, Z ${f3(tcp)}, A 0.000, B 0.000, C 0.000}`, '');
    for (const p of pts) {
      if (p.type === 'linear') out.push(`$VEL.CP = ${(p.speed / 1000).toFixed(4)}`, `LIN ${p.frame} C_DIS ; ${p.label}`);
      else out.push(`PTP ${krlAxes(p.q)} ; ${p.label}`);
    }
    out.push('END');
    return `${out.join('\r\n')}\r\n`;
  }
  const homeQ = home ?? pts[0]?.q ?? [];
  out.push('&ACCESS RVP', '&REL 1', `DEF ${prog}( )`, `; ${String(name)} - full subroutine (mm, degrees, m/s)`, `; ${pts.length} points, cycle time ${plan.duration.toFixed(2)} s`, '', ';FOLD DECLARATIONS');
  out.push(`  DECL E6AXIS XHOME_${prog.slice(0, 18)} = ${krlAxes(homeQ, { external: homeQ.length < 6 })}`);
  pts.forEach((p, i) => {
    out.push(`  DECL E6AXIS XJ${i + 1} = ${krlAxes(p.q, { external: p.q.length < 6 })}`);
    out.push(`  DECL E6POS XP${i + 1} = ${p.frame.slice(0, -1)}, S 'B010', T 'B000010'}`);
  });
  out.push(';ENDFOLD (DECLARATIONS)', '', ';FOLD INI', '  BAS (#INITMOV, 0)', ';ENDFOLD (INI)', '', ';FOLD SETUP');
  out.push(`  $TOOL = {X 0.000, Y 0.000, Z ${f3(tcp)}, A 0.000, B 0.000, C 0.000}`, '  $BASE = {X 0.000, Y 0.000, Z 0.000, A 0.000, B 0.000, C 0.000}');
  out.push('  $ADVANCE = 3', '  $APO.CDIS = 1.0', '  $ACC.CP = 2.0', '  $ACC.ORI1 = 100.0', '  $ACC.ORI2 = 100.0', '  $VEL.ORI1 = 200.0', '  $VEL.ORI2 = 200.0');
  out.push('  FOR I = 1 TO 6', '    $VEL_AXIS[I] = 30', '    $ACC_AXIS[I] = 30', '  ENDFOR', ';ENDFOLD (SETUP)', '');
  out.push(`PTP XHOME_${prog.slice(0, 18)} ; home`);
  pts.forEach((p, i) => {
    if (p.type === 'linear') out.push(`$VEL.CP = ${(p.speed / 1000).toFixed(4)}`, `LIN XP${i + 1} C_DIS ; ${p.label}`);
    else out.push(`FOR I = 1 TO 6`, `  $VEL_AXIS[I] = ${pct(p.speed)}`, 'ENDFOR', `PTP XJ${i + 1} C_PTP ; ${p.label}`);
  });
  out.push(`PTP XHOME_${prog.slice(0, 18)} ; home`, 'END');
  // The loop counter needs a declaration at the top of the declarations.
  const decl = out.indexOf(';FOLD DECLARATIONS');
  out.splice(decl + 1, 0, '  DECL INT I');
  return `${out.join('\r\n')}\r\n`;
}

/** Reads the motions of a KRL program back: [{ type: 'joint' | 'linear', axes?, frame?, label }] (for checks). */
export function parseKrl(text) {
  const lines = String(text).split(/\r?\n/);
  const decl = new Map();
  for (const l of lines) { const m = /^\s*DECL\s+(E6AXIS|E6POS|AXIS|POS|FRAME)\s+(\w+)\s*=\s*\{([^}]*)\}/.exec(l); if (m) decl.set(m[2], m[3]); }
  const agg = (body) => Object.fromEntries([...String(body).matchAll(/([A-Z]+\d*)\s+(-?[\d.]+(?:e-?\d+)?)/g)].map((x) => [x[1], Number(x[2])]));
  const out = [];
  for (const l of lines) {
    const m = /^\s*(PTP|LIN)\s+(\{[^}]*\}|\w+)/.exec(l);
    if (!m) continue;
    const body = m[2].startsWith('{') ? m[2].slice(1, -1) : decl.get(m[2]);
    if (body == null) continue;
    const v = agg(body);
    const label = (/;\s*(.*)$/.exec(l)?.[1] ?? '').trim();
    if ('A1' in v && !('X' in v)) out.push({ type: 'joint', axes: Object.keys(v).filter((k) => /^A\d$/.test(k)).sort().map((k) => v[k]), label });
    else out.push({ type: m[1] === 'LIN' ? 'linear' : 'joint', frame: [v.X, v.Y, v.Z, v.A, v.B, v.C], label });
  }
  return out;
}
