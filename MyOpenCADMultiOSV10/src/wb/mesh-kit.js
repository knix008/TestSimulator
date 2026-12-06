// Triangle-mesh toolkit shared by the CSG script, Mesh and Points workbenches and the mesh file formats.
// Meshes are { vertices: Float32Array (x, y, z …), triangles: Uint32Array (a, b, c …), colors?: Float32Array (r, g, b
// per vertex, 0…1) }, counterclockwise seen from outside, millimetres, Z up. Everything here works on typed arrays
// (meshes from the kernel and from files can hold hundreds of thousands of triangles).
//
// Contents: compact base64 storage · building and transforming · measures and analysis (open edges, non-manifold
// edges, orientation, components) · repair (weld, degenerate facets, orientation) · the boolean engine (Manifold)
// · kernel shapes to meshes and back · primitives · decimate, smooth, fill holes, cross-sections, curvature.
import { placementMatrix, isIdentity, normalizePlacement } from '../core/placement.js';
import { codeError } from '../core/document.js';
import { loadManifold } from '../cad/scadlang/index.js';
import { meshSolid } from '../cad/scad-feature.js';

// ───────────────────────── base64 storage

const hasBuffer = typeof globalThis.Buffer === 'function';

/** Bytes → base64 text. */
export function bytesToB64(u8) {
  if (!u8 || !u8.length) return '';
  if (hasBuffer) return globalThis.Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Base64 text → fresh bytes (offset 0, so typed views of any element size fit). */
export function b64ToBytes(text) {
  if (!text) return new Uint8Array(0);
  if (hasBuffer) { const b = globalThis.Buffer.from(String(text), 'base64'); const out = new Uint8Array(b.length); out.set(b); return out; }
  const s = atob(String(text)); const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const viewBytes = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
export const f32ToB64 = (a) => bytesToB64(viewBytes(a instanceof Float32Array ? a : Float32Array.from(a)));
export const u32ToB64 = (a) => bytesToB64(viewBytes(a instanceof Uint32Array ? a : Uint32Array.from(a)));
export const b64ToF32 = (s) => { const b = b64ToBytes(s); return new Float32Array(b.buffer, 0, b.length >> 2); };
export const b64ToU32 = (s) => { const b = b64ToBytes(s); return new Uint32Array(b.buffer, 0, b.length >> 2); };

/** A mesh as the data a mesh.feature keeps: { v, t } (and c for vertex colours). */
export function packMesh(mesh) {
  const out = { v: f32ToB64(mesh.vertices), t: u32ToB64(mesh.triangles) };
  if (mesh.colors?.length) out.c = f32ToB64(mesh.colors);
  return out;
}

/** The mesh of stored data ({ v, t }); an empty mesh for none. */
export function unpackMesh(data) {
  if (!data || typeof data !== 'object') return emptyMesh();
  const mesh = { vertices: b64ToF32(data.v ?? ''), triangles: b64ToU32(data.t ?? '') };
  if (data.c) mesh.colors = b64ToF32(data.c);
  return mesh;
}

export const emptyMesh = () => ({ vertices: new Float32Array(0), triangles: new Uint32Array(0) });

// ───────────────────────── building and converting

/** A mesh from any arrays (flat numbers or [[x, y, z]] / [[a, b, c]]). */
export function makeMesh(vertices, triangles, colors = null) {
  const flat = (a) => (a.length && Array.isArray(a[0]) ? a.flat() : a);
  const mesh = { vertices: vertices instanceof Float32Array ? vertices : Float32Array.from(flat(vertices)), triangles: triangles instanceof Uint32Array ? triangles : Uint32Array.from(flat(triangles)) };
  if (colors) mesh.colors = colors instanceof Float32Array ? colors : Float32Array.from(flat(colors));
  return mesh;
}

/** [[x, y, z]] and [[a, b, c]] lists of a mesh (for writers and the kernel that want nested arrays). */
export function toNested(mesh) {
  const V = mesh.vertices; const T = mesh.triangles;
  const verts = new Array(V.length / 3); for (let i = 0; i < verts.length; i++) verts[i] = [V[3 * i], V[3 * i + 1], V[3 * i + 2]];
  const tris = new Array(T.length / 3); for (let i = 0; i < tris.length; i++) tris[i] = [T[3 * i], T[3 * i + 1], T[3 * i + 2]];
  return { verts, tris };
}

export const countPoints = (mesh) => (mesh?.vertices?.length ?? 0) / 3;
export const countFacets = (mesh) => (mesh?.triangles?.length ?? 0) / 3;

/** Several meshes as one (indices moved on). */
export function concatMeshes(list) {
  const nv = list.reduce((s, m) => s + m.vertices.length, 0); const nt = list.reduce((s, m) => s + m.triangles.length, 0);
  const V = new Float32Array(nv); const T = new Uint32Array(nt);
  const withColors = list.length > 0 && list.every((m) => m.colors?.length === m.vertices.length);
  const C = withColors ? new Float32Array(nv) : null;
  let ov = 0; let ot = 0;
  for (const m of list) {
    V.set(m.vertices, ov); if (C) C.set(m.colors, ov);
    const base = ov / 3;
    for (let i = 0; i < m.triangles.length; i++) T[ot + i] = m.triangles[i] + base;
    ov += m.vertices.length; ot += m.triangles.length;
  }
  return C ? { vertices: V, triangles: T, colors: C } : { vertices: V, triangles: T };
}

/** Triangles turned over (each a, b, c → a, c, b). */
export function flipTriangles(T) {
  const out = new Uint32Array(T);
  for (let i = 0; i < out.length; i += 3) { const t = out[i + 1]; out[i + 1] = out[i + 2]; out[i + 2] = t; }
  return out;
}

/** The mesh moved by a row-major 4×4 matrix (rotation, scale, translation); turned over when it mirrors. */
export function transformMesh(mesh, m) {
  const V = mesh.vertices; const out = new Float32Array(V.length);
  for (let i = 0; i < V.length; i += 3) {
    const x = V[i]; const y = V[i + 1]; const z = V[i + 2];
    out[i] = m[0] * x + m[1] * y + m[2] * z + m[3];
    out[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    out[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
  const res = { ...mesh, vertices: out, triangles: det < 0 ? flipTriangles(mesh.triangles) : mesh.triangles };
  return res;
}

/** The mesh scaled (about the origin) and then placed by a placement. */
export function placeMesh(mesh, placement, scale = [1, 1, 1]) {
  const [sx, sy, sz] = scale;
  if (isIdentity(placement) && sx === 1 && sy === 1 && sz === 1) return mesh;
  const p = placementMatrix(normalizePlacement(placement));
  const m = [p[0] * sx, p[1] * sy, p[2] * sz, p[3], p[4] * sx, p[5] * sy, p[6] * sz, p[7], p[8] * sx, p[9] * sy, p[10] * sz, p[11]];
  return transformMesh(mesh, m);
}

/** Mirror of a mesh in the plane through `base` with normal `normal`. */
export function mirrorMesh(mesh, base, normal) {
  const l = Math.hypot(normal[0], normal[1], normal[2]) || 1; const [a, b, c] = normal.map((v) => v / l);
  const R = [1 - 2 * a * a, -2 * a * b, -2 * a * c, -2 * b * a, 1 - 2 * b * b, -2 * b * c, -2 * c * a, -2 * c * b, 1 - 2 * c * c];
  const d = base[0] * a + base[1] * b + base[2] * c;
  return transformMesh(mesh, [R[0], R[1], R[2], 2 * d * a, R[3], R[4], R[5], 2 * d * b, R[6], R[7], R[8], 2 * d * c]);
}

/** Scaled about a centre by factors [sx, sy, sz]. */
export function scaleMesh(mesh, factors, center = [0, 0, 0]) {
  const [sx, sy, sz] = factors;
  return transformMesh(mesh, [sx, 0, 0, center[0] * (1 - sx), 0, sy, 0, center[1] * (1 - sy), 0, 0, sz, center[2] * (1 - sz)]);
}

// ───────────────────────── measures

export function meshBounds(mesh) {
  const V = mesh.vertices;
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < V.length; i += 3) for (let k = 0; k < 3; k++) { const v = V[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  if (!V.length) return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0], diagonal: 0 };
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return { min, max, size, diagonal: Math.hypot(...size) };
}

/** Signed volume (positive for a closed, outward mesh). */
export function meshVolume(mesh) {
  const V = mesh.vertices; const T = mesh.triangles; let s = 0;
  for (let i = 0; i < T.length; i += 3) {
    const a = 3 * T[i]; const b = 3 * T[i + 1]; const c = 3 * T[i + 2];
    const ax = V[a], ay = V[a + 1], az = V[a + 2], bx = V[b], by = V[b + 1], bz = V[b + 2], cx = V[c], cy = V[c + 1], cz = V[c + 2];
    s += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return s / 6;
}

function triArea(V, a, b, c) {
  const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
  const vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

export function meshArea(mesh) {
  const V = mesh.vertices; const T = mesh.triangles; let s = 0;
  for (let i = 0; i < T.length; i += 3) s += triArea(V, 3 * T[i], 3 * T[i + 1], 3 * T[i + 2]);
  return s;
}

// ───────────────────────── topology

/** Equal points (rounded to `tolerance`) merged into one, collapsed triangles dropped. Returns a new mesh. */
export function weldMesh(mesh, tolerance = 1e-6) {
  const V = mesh.vertices; const T = mesh.triangles; const n = V.length / 3;
  const map = new Uint32Array(n); const index = new Map(); const out = []; const colors = mesh.colors?.length === V.length ? [] : null;
  const inv = tolerance > 0 ? 1 / tolerance : 0;
  for (let i = 0; i < n; i++) {
    const x = V[3 * i], y = V[3 * i + 1], z = V[3 * i + 2];
    const key = inv ? `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}` : `${x},${y},${z}`;
    let j = index.get(key);
    if (j === undefined) { j = out.length / 3; out.push(x, y, z); if (colors) colors.push(mesh.colors[3 * i], mesh.colors[3 * i + 1], mesh.colors[3 * i + 2]); index.set(key, j); }
    map[i] = j;
  }
  const tris = new Uint32Array(T.length); let k = 0;
  for (let i = 0; i < T.length; i += 3) {
    const a = map[T[i]], b = map[T[i + 1]], c = map[T[i + 2]];
    if (a === b || b === c || c === a) continue;
    tris[k++] = a; tris[k++] = b; tris[k++] = c;
  }
  const res = { vertices: Float32Array.from(out), triangles: tris.slice(0, k) };
  if (colors) res.colors = Float32Array.from(colors);
  return res;
}

/** Undirected edges of a mesh: counts and how many run a < b (orientation check). */
function edgeTable(mesh) {
  const T = mesh.triangles; const nv = mesh.vertices.length / 3;
  const ids = new Map(); const cnt = []; const fwd = [];
  for (let i = 0; i < T.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = T[i + k]; const b = T[i + (k + 1) % 3];
      const key = a < b ? a * nv + b : b * nv + a;
      let id = ids.get(key);
      if (id === undefined) { id = cnt.length; ids.set(key, id); cnt.push(0); fwd.push(0); }
      cnt[id]++; if (a < b) fwd[id]++;
    }
  }
  return { ids, cnt, fwd, nv };
}

/** Connected pieces over shared points: { count, of: Int32Array (piece of each triangle), sizes }. */
export function meshComponents(mesh) {
  const T = mesh.triangles; const nv = mesh.vertices.length / 3;
  const parent = new Int32Array(nv); for (let i = 0; i < nv; i++) parent[i] = i;
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < T.length; i += 3) { const r = find(T[i]); parent[find(T[i + 1])] = r; parent[find(T[i + 2])] = r; }
  const label = new Map(); const of = new Int32Array(T.length / 3); const sizes = [];
  for (let t = 0; t < of.length; t++) {
    const r = find(T[3 * t]);
    let c = label.get(r); if (c === undefined) { c = sizes.length; label.set(r, c); sizes.push(0); }
    of[t] = c; sizes[c]++;
  }
  return { count: sizes.length, of, sizes };
}

/** The triangles `keep(t)` picks, with only the points they use. */
export function subMesh(mesh, keep) {
  const T = mesh.triangles; const V = mesh.vertices; const nv = V.length / 3;
  const map = new Int32Array(nv).fill(-1); const verts = []; const cols = mesh.colors?.length === V.length ? [] : null; const tris = [];
  for (let t = 0; t < T.length / 3; t++) {
    if (!keep(t)) continue;
    for (let k = 0; k < 3; k++) {
      const v = T[3 * t + k];
      if (map[v] < 0) { map[v] = verts.length / 3; verts.push(V[3 * v], V[3 * v + 1], V[3 * v + 2]); if (cols) cols.push(mesh.colors[3 * v], mesh.colors[3 * v + 1], mesh.colors[3 * v + 2]); }
      tris.push(map[v]);
    }
  }
  const out = { vertices: Float32Array.from(verts), triangles: Uint32Array.from(tris) };
  if (cols) out.colors = Float32Array.from(cols);
  return out;
}

/** One mesh per connected piece. */
export function splitComponents(mesh) {
  const { count, of } = meshComponents(mesh);
  if (count <= 1) return [mesh];
  return Array.from({ length: count }, (_, c) => subMesh(mesh, (t) => of[t] === c));
}

/** Pieces with fewer than `minFacets` triangles left out. */
export function removeSmallComponents(mesh, minFacets) {
  const { of, sizes } = meshComponents(mesh);
  return subMesh(mesh, (t) => sizes[of[t]] >= minFacets);
}

/**
 * Facts about a mesh: points, facets, volume, area, open (boundary) and non-manifold edges, edges whose two
 * facets disagree in orientation, degenerate facets, duplicated points, connected pieces, watertight. Also the
 * keys measured shapes have (Volume, Area, BoundBox) so expressions can read them the same way.
 */
export function analyseMesh(mesh) {
  const welded = weldMesh(mesh, 1e-9 * Math.max(1, meshBounds(mesh).diagonal));
  const { cnt, fwd } = edgeTable(welded);
  let boundary = 0; let nonManifold = 0; let flipped = 0;
  for (let i = 0; i < cnt.length; i++) {
    if (cnt[i] === 1) boundary++;
    else if (cnt[i] > 2) nonManifold++;
    else if (fwd[i] !== 1) flipped++;
  }
  let degenerate = 0;
  const V = mesh.vertices; const T = mesh.triangles;
  for (let i = 0; i < T.length; i += 3) if (triArea(V, 3 * T[i], 3 * T[i + 1], 3 * T[i + 2]) < 1e-12) degenerate++;
  const volume = meshVolume(mesh); const area = meshArea(mesh); const b = meshBounds(mesh);
  const comps = meshComponents(welded).count;
  const info = {
    points: V.length / 3, facets: T.length / 3, volume: Math.abs(volume), signedVolume: volume, area,
    boundaryEdges: boundary, nonManifoldEdges: nonManifold, orientationErrors: flipped, degenerateFacets: degenerate,
    duplicatePoints: V.length / 3 - welded.vertices.length / 3, components: comps,
    watertight: boundary === 0 && nonManifold === 0 && T.length > 0,
    bounds: { min: b.min, max: b.max, size: b.size },
  };
  info.Volume = info.volume; info.Area = area; info.Length = 0;
  info.BoundBox = { XMin: b.min[0], YMin: b.min[1], ZMin: b.min[2], XMax: b.max[0], YMax: b.max[1], ZMax: b.max[2], XLength: b.size[0], YLength: b.size[1], ZLength: b.size[2], DiagonalLength: b.diagonal };
  return info;
}

/** Report lines of an analysis, in the language. */
export function analysisText(label, info, language = 'en') {
  const ko = language === 'ko';
  const f = (v) => (Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(4) : (Math.round(v * 1e4) / 1e4).toString());
  const yes = (v) => (v ? (ko ? '예' : 'yes') : (ko ? '아니요' : 'no'));
  const rows = ko
    ? [['점', info.points], ['면', info.facets], ['부피 (mm³)', f(info.volume)], ['넓이 (mm²)', f(info.area)], ['닫힘(물샐틈없음)', yes(info.watertight)], ['열린 모서리', info.boundaryEdges], ['비다양체 모서리', info.nonManifoldEdges], ['방향 어긋난 모서리', info.orientationErrors], ['퇴화 면', info.degenerateFacets], ['중복 점', info.duplicatePoints], ['조각', info.components], ['크기 (mm)', info.bounds.size.map(f).join(' × ')]]
    : [['Points', info.points], ['Facets', info.facets], ['Volume (mm³)', f(info.volume)], ['Area (mm²)', f(info.area)], ['Watertight', yes(info.watertight)], ['Open edges', info.boundaryEdges], ['Non-manifold edges', info.nonManifoldEdges], ['Flipped edges', info.orientationErrors], ['Degenerate facets', info.degenerateFacets], ['Duplicated points', info.duplicatePoints], ['Components', info.components], ['Size (mm)', info.bounds.size.map(f).join(' × ')]];
  const w = Math.max(...rows.map((r) => r[0].length));
  return [label, ...rows.map(([k, v]) => `  ${k.padEnd(w)}  ${v}`)].join('\n');
}

// ───────────────────────── repair

/** Facets turned so neighbours agree, then each closed piece turned outward (positive volume). */
export function harmonizeMesh(mesh) {
  const T = new Uint32Array(mesh.triangles); const nt = T.length / 3; const nv = mesh.vertices.length / 3;
  // Facets around each undirected edge.
  const byEdge = new Map();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const a = T[3 * t + k]; const b = T[3 * t + (k + 1) % 3]; const key = a < b ? a * nv + b : b * nv + a;
    const l = byEdge.get(key); if (l) l.push(t); else byEdge.set(key, [t]);
  }
  const runs = (t, a, b) => (T[3 * t] === a && T[3 * t + 1] === b) || (T[3 * t + 1] === a && T[3 * t + 2] === b) || (T[3 * t + 2] === a && T[3 * t] === b);
  const done = new Uint8Array(nt); const piece = new Int32Array(nt); let pieces = 0;
  for (let s = 0; s < nt; s++) {
    if (done[s]) continue;
    done[s] = 1; piece[s] = pieces; const stack = [s];
    while (stack.length) {
      const t = stack.pop();
      for (let k = 0; k < 3; k++) {
        const a = T[3 * t + k]; const b = T[3 * t + (k + 1) % 3];
        const near = byEdge.get(a < b ? a * nv + b : b * nv + a);
        if (!near || near.length !== 2) continue;
        const u = near[0] === t ? near[1] : near[0];
        if (done[u]) continue;
        if (runs(u, a, b)) { const x = T[3 * u + 1]; T[3 * u + 1] = T[3 * u + 2]; T[3 * u + 2] = x; }
        done[u] = 1; piece[u] = pieces; stack.push(u);
      }
    }
    pieces++;
  }
  // Each piece outward.
  const vol = new Float64Array(pieces); const V = mesh.vertices;
  for (let t = 0; t < nt; t++) {
    const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
    vol[piece[t]] += V[a] * (V[b + 1] * V[c + 2] - V[b + 2] * V[c + 1]) - V[a + 1] * (V[b] * V[c + 2] - V[b + 2] * V[c]) + V[a + 2] * (V[b] * V[c + 1] - V[b + 1] * V[c]);
  }
  for (let t = 0; t < nt; t++) if (vol[piece[t]] < 0) { const x = T[3 * t + 1]; T[3 * t + 1] = T[3 * t + 2]; T[3 * t + 2] = x; }
  return { ...mesh, triangles: T };
}

/**
 * Repair: equal points merged, degenerate (zero-area) and repeated facets dropped, orientation made consistent
 * and outward. Returns { mesh, removedPoints, removedFacets }.
 */
export function repairMesh(mesh, tolerance = 1e-6) {
  const welded = weldMesh(mesh, tolerance);
  const V = welded.vertices; const T = welded.triangles; const seen = new Set(); const keep = [];
  for (let i = 0; i < T.length; i += 3) {
    const a = T[i], b = T[i + 1], c = T[i + 2];
    if (triArea(V, 3 * a, 3 * b, 3 * c) < 1e-14) continue;
    const s = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(s)) continue;
    seen.add(s); keep.push(a, b, c);
  }
  const cleaned = harmonizeMesh(subMesh({ ...welded, triangles: Uint32Array.from(keep) }, () => true));
  return { mesh: cleaned, removedPoints: mesh.vertices.length / 3 - cleaned.vertices.length / 3, removedFacets: mesh.triangles.length / 3 - cleaned.triangles.length / 3 };
}

// ───────────────────────── boolean engine (Manifold)

/** The Manifold engine (loaded once). */
export const manifoldEngine = () => loadManifold();

/** A mesh as a Manifold solid (welded and turned outward first); throws mesh.notClosed when it is not a closed manifold. */
export function toManifold(W, mesh) {
  let m = weldMesh(mesh, 1e-9 * Math.max(1, meshBounds(mesh).diagonal));
  if (meshVolume(m) < 0) m = { ...m, triangles: flipTriangles(m.triangles) };
  try {
    const raw = new W.Mesh({ numProp: 3, vertProperties: m.vertices, triVerts: m.triangles });
    raw.merge();
    return new W.Manifold(raw);
  } catch (error) {
    throw codeError('mesh.notClosed', error?.message ?? String(error));
  }
}

/** A Manifold solid as a mesh (and frees it when `free`). */
export function fromManifold(man, free = true) {
  const m = man.getMesh(); const np = m.numProp; const vp = m.vertProperties;
  let vertices;
  if (np === 3) vertices = Float32Array.from(vp);
  else { vertices = new Float32Array((vp.length / np) * 3); for (let i = 0, j = 0; i < vp.length; i += np, j += 3) { vertices[j] = vp[i]; vertices[j + 1] = vp[i + 1]; vertices[j + 2] = vp[i + 2]; } }
  const out = { vertices, triangles: Uint32Array.from(m.triVerts) };
  if (free) man.delete();
  return out;
}

/** Union / Difference / Intersection of closed meshes (the first minus the rest for Difference). */
export async function booleanMeshes(meshes, op) {
  const W = await manifoldEngine();
  const ms = meshes.map((m) => toManifold(W, m));
  try {
    let acc = ms[0];
    const owned = [];
    for (const other of ms.slice(1)) {
      const next = op === 'Difference' ? acc.subtract(other) : op === 'Intersection' ? acc.intersect(other) : acc.add(other);
      owned.push(next); acc = next;
    }
    const out = fromManifold(acc, false);
    for (const o of owned) o.delete();
    return out;
  } finally { for (const m of ms) m.delete(); }
}

/** Convex hull of the points of meshes (any meshes: open ones too). */
export async function hullMeshes(meshes) {
  const W = await manifoldEngine();
  const pts = [];
  for (const m of meshes) { const V = m.vertices; for (let i = 0; i < V.length; i += 3) pts.push([V[i], V[i + 1], V[i + 2]]); }
  if (pts.length < 4) throw codeError('mesh.tooFewPoints');
  return fromManifold(W.Manifold.hull(pts));
}

/** Minkowski sum of closed meshes. */
export async function minkowskiMeshes(meshes) {
  const W = await manifoldEngine();
  const ms = meshes.map((m) => toManifold(W, m));
  try {
    let acc = ms[0]; const owned = [];
    for (const other of ms.slice(1)) { acc = acc.minkowskiSum(other); owned.push(acc); }
    const out = fromManifold(acc, false);
    for (const o of owned) o.delete();
    return out;
  } finally { for (const m of ms) m.delete(); }
}

// ───────────────────────── kernel shapes ↔ meshes

/** A sensible tessellation of a shape: deviation from its size. */
export function defaultDeflection(shape, relative = 5e-4) {
  let d = 10;
  try { const [lo, hi] = shape.boundingBox.bounds; d = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 10; } catch { /* no box */ }
  return { tolerance: Math.min(1, Math.max(1e-3, d * relative)), angularTolerance: 0.2 };
}

/** The triangles of a kernel shape (faces welded together). angularTolerance in radians. */
export function shapeToMesh(shape, { tolerance, angularTolerance } = defaultDeflection(shape)) {
  const m = shape.mesh({ tolerance, angularTolerance });
  const mesh = { vertices: Float32Array.from(m.vertices), triangles: Uint32Array.from(m.triangles) };
  return weldMesh(mesh, Math.max(1e-7, tolerance * 1e-4));
}

/**
 * A closed mesh as a kernel solid: each connected piece a solid, inward pieces (cavities) cut out, several
 * solids a compound. Coplanar triangles are merged into faces.
 */
export function meshToSolid(mesh, tolerance = 1e-6) {
  const welded = weldMesh(mesh, tolerance);
  if (welded.triangles.length < 12) throw codeError('mesh.notClosed');
  const { verts, tris } = toNested(welded);
  try { return meshSolid(verts, tris); } catch (error) { throw codeError('mesh.toSolid', error?.message ?? ''); }
}

const tessCache = new WeakMap();
/** The mesh of another object's result: its mesh, or its shape tessellated (remembered per result). */
export function resultMesh(r, deflection = null) {
  if (r?.mesh?.triangles?.length) return { vertices: Float32Array.from(r.mesh.vertices), triangles: Uint32Array.from(r.mesh.triangles) };
  if (!r?.shape) return null;
  const key = deflection ? `${deflection.tolerance}|${deflection.angularTolerance}` : 'auto';
  let byKey = tessCache.get(r);
  if (!byKey) { byKey = new Map(); tessCache.set(r, byKey); }
  if (!byKey.has(key)) byKey.set(key, shapeToMesh(r.shape, deflection ?? defaultDeflection(r.shape)));
  return byKey.get(key);
}

/** The mesh of a linked input in a build (ctx.result), or a coded error. */
export function inputMesh(ctx, name, deflection = null) {
  const m = resultMesh(ctx.result(name), deflection);
  if (!m) throw codeError('noMesh', name);
  return m;
}

/** '#rrggbb' → [r, g, b] (0…1). */
export const hexToRgb = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '')); if (!m) return [0.8, 0.8, 0.83]; const n = parseInt(m[1], 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
export const rgbToHex = (c) => `#${c.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 255).toString(16).padStart(2, '0')).join('')}`;

// ───────────────────────── primitives

/** A box from the origin to (l, w, h). */
export function boxMesh(l, w, h) {
  const V = [0, 0, 0, l, 0, 0, l, w, 0, 0, w, 0, 0, 0, h, l, 0, h, l, w, h, 0, w, h];
  const T = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return makeMesh(V, T);
}

/** Turns the mesh outward if its volume came out negative. */
const outward = (mesh) => (meshVolume(mesh) < 0 ? { ...mesh, triangles: flipTriangles(mesh.triangles) } : mesh);

/**
 * A surface of revolution about Z from a profile [[r, z], …] (bottom to top), `n` segments around. Points with
 * r = 0 are single poles; a profile that starts and ends on the axis gives a closed solid.
 */
export function revolveMesh(profile, n) {
  const pts = profile.filter((p, i) => i === 0 || Math.hypot(p[0] - profile[i - 1][0], p[1] - profile[i - 1][1]) > 1e-12);
  const V = []; const rings = [];
  for (const [r, z] of pts) {
    if (r <= 1e-12) { rings.push({ pole: V.length / 3 }); V.push(0, 0, z); continue; }
    const start = V.length / 3;
    for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; V.push(r * Math.cos(a), r * Math.sin(a), z); }
    rings.push({ start });
  }
  const T = [];
  for (let k = 0; k + 1 < rings.length; k++) {
    const A = rings[k]; const B = rings[k + 1];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (A.pole !== undefined && B.pole !== undefined) continue;
      if (A.pole !== undefined) T.push(A.pole, B.start + j, B.start + i);
      else if (B.pole !== undefined) T.push(A.start + i, A.start + j, B.pole);
      else T.push(A.start + i, A.start + j, B.start + j, A.start + i, B.start + j, B.start + i);
    }
  }
  return outward(makeMesh(V, T));
}

export function sphereMesh(r, n = 48) {
  const m = Math.max(2, Math.round(n / 2)); const prof = [];
  for (let i = 0; i <= m; i++) { const phi = -Math.PI / 2 + (Math.PI * i) / m; prof.push([i === 0 || i === m ? 0 : r * Math.cos(phi), r * Math.sin(phi)]); }
  return revolveMesh(prof, n);
}

export function cylinderMesh(r, h, n = 48) { return revolveMesh([[0, 0], [r, 0], [r, h], [0, h]], n); }
export function coneMesh(r1, r2, h, n = 48) { return revolveMesh([[0, 0], [r1, 0], [r2, h], [0, h]], n); }

/** Ellipsoid with semi-axes rx (X), ry (Y), rz (Z) about the origin. */
export function ellipsoidMesh(rx, ry, rz, n = 48) { return scaleMesh(sphereMesh(1, n), [rx, ry, rz]); }

/** Torus about Z: ring radius R, tube radius r; n around Z, m around the tube. */
export function torusMesh(R, r, n = 48, m = 24) {
  const V = []; const T = [];
  for (let i = 0; i < n; i++) {
    const u = (2 * Math.PI * i) / n;
    for (let j = 0; j < m; j++) { const v = (2 * Math.PI * j) / m; const d = R + r * Math.cos(v); V.push(d * Math.cos(u), d * Math.sin(u), r * Math.sin(v)); }
  }
  const at = (i, j) => ((i % n) * m) + (j % m);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) T.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
  return outward(makeMesh(V, T));
}

// ───────────────────────── decimation

/** Grid clustering: points in one cell of size `cell` become their mean; collapsed facets dropped. */
function clusterDecimate(mesh, cell) {
  const V = mesh.vertices; const T = mesh.triangles; const n = V.length / 3;
  const index = new Map(); const sums = []; const map = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const key = `${Math.floor(V[3 * i] / cell)},${Math.floor(V[3 * i + 1] / cell)},${Math.floor(V[3 * i + 2] / cell)}`;
    let j = index.get(key);
    if (j === undefined) { j = sums.length / 4; index.set(key, j); sums.push(0, 0, 0, 0); }
    sums[4 * j] += V[3 * i]; sums[4 * j + 1] += V[3 * i + 1]; sums[4 * j + 2] += V[3 * i + 2]; sums[4 * j + 3]++;
    map[i] = j;
  }
  const verts = new Float32Array((sums.length / 4) * 3);
  for (let j = 0; j < sums.length / 4; j++) for (let k = 0; k < 3; k++) verts[3 * j + k] = sums[4 * j + k] / sums[4 * j + 3];
  const tris = []; const seen = new Set();
  for (let i = 0; i < T.length; i += 3) {
    const a = map[T[i]], b = map[T[i + 1]], c = map[T[i + 2]];
    if (a === b || b === c || c === a) continue;
    const s = [a, b, c].sort((x, y) => x - y).join(','); if (seen.has(s)) continue; seen.add(s);
    tris.push(a, b, c);
  }
  return subMesh({ vertices: verts, triangles: Uint32Array.from(tris) }, () => true);
}

/**
 * Fewer facets: `reduction` (0…1) of them removed, as near as the method gets. Closed meshes are simplified by
 * the boolean engine (edge collapses within a tolerance, searched for the target count; the result stays closed);
 * open meshes by clustering points on a grid.
 */
export async function decimateMesh(mesh, reduction) {
  const nt = mesh.triangles.length / 3;
  const target = Math.max(4, Math.round(nt * (1 - Math.max(0, Math.min(0.99, reduction)))));
  if (target >= nt) return mesh;
  const diag = meshBounds(mesh).diagonal || 1;
  let W = null; let man = null;
  try { W = await manifoldEngine(); man = toManifold(W, mesh); } catch { man = null; }
  if (man) {
    try {
      let lo = Math.log(diag * 1e-7); let hi = Math.log(diag * 0.5); let best = null; let bestTol = Infinity;
      for (let i = 0; i < 18; i++) {
        const mid = (lo + hi) / 2; const tol = Math.exp(mid);
        const s = man.simplify(tol); const count = s.numTri();
        if (count <= target) { hi = mid; if (tol < bestTol) { best?.delete(); best = s; bestTol = tol; } else s.delete(); }
        else { lo = mid; s.delete(); }
        if (best && best.numTri() >= target * 0.97) break;
      }
      if (!best) best = man.simplify(diag * 0.5);
      return fromManifold(best);
    } finally { man.delete(); }
  }
  let lo = diag * 1e-6; let hi = diag; let best = null;
  for (let i = 0; i < 30; i++) {
    const mid = Math.sqrt(lo * hi); const m = clusterDecimate(mesh, mid);
    if (m.triangles.length / 3 <= target) { hi = mid; best = m; } else lo = mid;
    if (best && best.triangles.length / 3 >= target * 0.95) break;
  }
  return best ?? clusterDecimate(mesh, hi);
}

// ───────────────────────── smoothing

/** Neighbours of each point (CSR: start, list), points on open edges marked. */
function neighbours(mesh) {
  const T = mesh.triangles; const n = mesh.vertices.length / 3;
  const deg = new Uint32Array(n + 1);
  for (let i = 0; i < T.length; i++) deg[T[i]] += 2;
  const start = new Uint32Array(n + 1); for (let i = 0; i < n; i++) start[i + 1] = start[i] + deg[i];
  const fill = start.slice(0, n); const list = new Uint32Array(start[n]);
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = T[i + k]; const b = T[i + (k + 1) % 3]; const c = T[i + (k + 2) % 3];
    list[fill[a]++] = b; list[fill[a]++] = c;
  }
  const border = new Uint8Array(n);
  const { ids, cnt } = edgeTable(mesh);
  for (const [key, id] of ids) if (cnt[id] === 1) { const a = Math.floor(key / n); border[a] = 1; border[key - a * n] = 1; }
  return { start, list, border };
}

/**
 * Laplace (uniform umbrella, factor lambda) or Taubin (lambda then −mu each step: no shrinking) smoothing; the
 * number of points and facets stays the same. Points on open edges stay put unless `moveBorder`.
 */
export function smoothMesh(mesh, { method = 'Taubin', iterations = 5, lambda = 0.5, mu = 0.53, moveBorder = false } = {}) {
  const { start, list, border } = neighbours(mesh);
  const n = mesh.vertices.length / 3;
  let P = Float64Array.from(mesh.vertices); let Q = new Float64Array(P.length);
  const step = (f) => {
    for (let i = 0; i < n; i++) {
      const s = start[i]; const e = start[i + 1];
      if (e === s || (border[i] && !moveBorder)) { Q[3 * i] = P[3 * i]; Q[3 * i + 1] = P[3 * i + 1]; Q[3 * i + 2] = P[3 * i + 2]; continue; }
      let x = 0, y = 0, z = 0;
      for (let k = s; k < e; k++) { const j = 3 * list[k]; x += P[j]; y += P[j + 1]; z += P[j + 2]; }
      const c = e - s;
      Q[3 * i] = P[3 * i] + f * (x / c - P[3 * i]); Q[3 * i + 1] = P[3 * i + 1] + f * (y / c - P[3 * i + 1]); Q[3 * i + 2] = P[3 * i + 2] + f * (z / c - P[3 * i + 2]);
    }
    const t = P; P = Q; Q = t;
  };
  for (let it = 0; it < iterations; it++) { step(lambda); if (method === 'Taubin') step(-mu); }
  return { ...mesh, vertices: Float32Array.from(P) };
}

// ───────────────────────── holes

/** Open-edge loops (each a list of points in the direction of the facets' edges). */
export function boundaryLoops(mesh) {
  const T = mesh.triangles; const n = mesh.vertices.length / 3;
  const directed = new Set();
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) directed.add(T[i + k] * n + T[i + (k + 1) % 3]);
  const next = new Map();
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = T[i + k]; const b = T[i + (k + 1) % 3];
    if (!directed.has(b * n + a) && !next.has(a)) next.set(a, b);
  }
  const loops = []; const used = new Set();
  for (const s of next.keys()) {
    if (used.has(s)) continue;
    const loop = []; let v = s; let guard = 0;
    while (v !== undefined && !used.has(v) && guard++ < next.size + 1) { used.add(v); loop.push(v); v = next.get(v); }
    if (v === s && loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** Holes with at most `maxSides` open edges (0: any) closed by a fan around their centre. */
export function fillHoles(mesh, maxSides = 0) {
  const loops = boundaryLoops(mesh).filter((l) => !maxSides || l.length <= maxSides);
  if (!loops.length) return { mesh, filled: 0 };
  const V = Array.from(mesh.vertices); const T = Array.from(mesh.triangles);
  const colors = mesh.colors?.length === mesh.vertices.length ? Array.from(mesh.colors) : null;
  for (const loop of loops) {
    if (loop.length === 3) { T.push(loop[0], loop[2], loop[1]); continue; }
    let x = 0, y = 0, z = 0; for (const v of loop) { x += V[3 * v]; y += V[3 * v + 1]; z += V[3 * v + 2]; }
    const c = V.length / 3; V.push(x / loop.length, y / loop.length, z / loop.length);
    if (colors) colors.push(colors[3 * loop[0]], colors[3 * loop[0] + 1], colors[3 * loop[0] + 2]);
    for (let i = 0; i < loop.length; i++) T.push(c, loop[(i + 1) % loop.length], loop[i]);
  }
  const out = makeMesh(Float32Array.from(V), Uint32Array.from(T), colors ? Float32Array.from(colors) : null);
  return { mesh: out, filled: loops.length };
}

// ───────────────────────── cross-sections

/**
 * Sections of the mesh by planes perpendicular to an axis (0 X, 1 Y, 2 Z) at `positions`: polylines
 * [{ points: [[x, y, z], …], closed }] (a closed one repeats its first point).
 */
export function crossSections(mesh, axis, positions) {
  const V = mesh.vertices; const T = mesh.triangles; const n = V.length / 3;
  const out = [];
  for (const c of positions) {
    const pointOf = new Map(); const segs = [];
    const edgePoint = (a, b) => {
      const key = a < b ? a * n + b : b * n + a;
      if (!pointOf.has(key)) {
        const da = V[3 * a + axis] - c; const db = V[3 * b + axis] - c; const t = da / (da - db);
        pointOf.set(key, [V[3 * a] + t * (V[3 * b] - V[3 * a]), V[3 * a + 1] + t * (V[3 * b + 1] - V[3 * a + 1]), V[3 * a + 2] + t * (V[3 * b + 2] - V[3 * a + 2])]);
      }
      return key;
    };
    for (let i = 0; i < T.length; i += 3) {
      const ids = [T[i], T[i + 1], T[i + 2]]; const above = ids.map((v) => V[3 * v + axis] >= c);
      if (above[0] === above[1] && above[1] === above[2]) continue;
      const cut = [];
      for (let k = 0; k < 3; k++) if (above[k] !== above[(k + 1) % 3]) cut.push(edgePoint(ids[k], ids[(k + 1) % 3]));
      if (cut.length === 2 && cut[0] !== cut[1]) segs.push(cut);
    }
    // Chain the segments through the edge points they share.
    const at = new Map();
    segs.forEach((s, i) => { for (const p of s) { const l = at.get(p); if (l) l.push(i); else at.set(p, [i]); } });
    const used = new Uint8Array(segs.length);
    const walk = (seg, from) => {
      const chain = [from]; let cur = seg; let p = from;
      while (cur !== undefined) {
        used[cur] = 1; const q = segs[cur][0] === p ? segs[cur][1] : segs[cur][0];
        chain.push(q); p = q;
        cur = (at.get(q) ?? []).find((j) => !used[j]);
      }
      return chain;
    };
    // Open chains first (from an end used once), then the loops.
    for (const [p, l] of at) if (l.length === 1 && !used[l[0]]) { const chain = walk(l[0], p); out.push({ points: chain.map((k) => pointOf.get(k)), closed: false, position: c }); }
    for (let i = 0; i < segs.length; i++) if (!used[i]) {
      const chain = walk(i, segs[i][0]);
      out.push({ points: chain.map((k) => pointOf.get(k)), closed: chain[0] === chain[chain.length - 1], position: c });
    }
  }
  return out;
}

// ───────────────────────── curvature

/**
 * Curvature at each point: mean (cotangent Laplacian), Gaussian (angle deficit), and the principal curvatures
 * from them. Returns { mean, gaussian, max, min } Float64Arrays (1/mm; points on open edges get 0).
 */
export function curvatures(mesh) {
  const V = mesh.vertices; const T = mesh.triangles; const n = V.length / 3;
  const area = new Float64Array(n); const angle = new Float64Array(n); const L = new Float64Array(3 * n); const N = new Float64Array(3 * n);
  const sub = (i, j) => [V[3 * i] - V[3 * j], V[3 * i + 1] - V[3 * j + 1], V[3 * i + 2] - V[3 * j + 2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  for (let t = 0; t < T.length; t += 3) {
    const ids = [T[t], T[t + 1], T[t + 2]];
    const nrm = crs(sub(ids[1], ids[0]), sub(ids[2], ids[0])); const a2 = Math.hypot(...nrm);
    if (a2 < 1e-16) continue;
    for (let k = 0; k < 3; k++) {
      const i = ids[k]; const j = ids[(k + 1) % 3]; const l = ids[(k + 2) % 3];
      const u = sub(j, i); const v = sub(l, i);
      const cos = dot(u, v); const sin = Math.hypot(...crs(u, v));
      angle[i] += Math.atan2(sin, cos); area[i] += a2 / 6;
      N[3 * i] += nrm[0]; N[3 * i + 1] += nrm[1]; N[3 * i + 2] += nrm[2];
      const cot = cos / Math.max(sin, 1e-16);
      // The angle at i weighs the opposite edge j–l.
      for (let d = 0; d < 3; d++) { const e = V[3 * l + d] - V[3 * j + d]; L[3 * j + d] += cot * e; L[3 * l + d] -= cot * e; }
    }
  }
  const border = neighbours(mesh).border;
  const mean = new Float64Array(n); const gaussian = new Float64Array(n); const max = new Float64Array(n); const min = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (border[i] || area[i] <= 0) continue;
    const nl = Math.hypot(N[3 * i], N[3 * i + 1], N[3 * i + 2]) || 1;
    const H = -(L[3 * i] * N[3 * i] + L[3 * i + 1] * N[3 * i + 1] + L[3 * i + 2] * N[3 * i + 2]) / nl / (4 * area[i]);
    const K = (2 * Math.PI - angle[i]) / area[i];
    const d = Math.sqrt(Math.max(0, H * H - K));
    mean[i] = H; gaussian[i] = K; max[i] = H + d; min[i] = H - d;
  }
  return { mean, gaussian, max, min };
}

/** Colours of values on a blue → green → red scale between the 5th and 95th percentiles (or lo / hi given). */
export function colorScale(values, lo = null, hi = null) {
  const sorted = Float64Array.from(values).sort();
  const q = (f) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(f * (sorted.length - 1))))] ?? 0;
  const a = lo ?? q(0.05); const b = hi ?? q(0.95); const span = b - a || 1;
  const out = new Float32Array(values.length * 3);
  for (let i = 0; i < values.length; i++) {
    const t = Math.max(0, Math.min(1, (values[i] - a) / span));
    const r = t < 0.5 ? 0 : (t - 0.5) * 2; const g = t < 0.5 ? t * 2 : (1 - t) * 2; const bl = t < 0.5 ? 1 - t * 2 : 0;
    out[3 * i] = r; out[3 * i + 1] = g; out[3 * i + 2] = bl;
  }
  return { colors: out, lo: a, hi: b };
}
