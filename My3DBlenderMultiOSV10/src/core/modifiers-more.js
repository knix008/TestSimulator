// The rest of the modifier stack: deformers that follow other objects, smoothing that keeps shape, and modifiers that change
// what a mesh carries (normals, UVs, weights, attributes) rather than its form.
import { heldBy, laplacianDeform } from './laplaciandeform.js';
import { CARRY, angleCorners } from './modcarry.js';
import { explode as flyApart, instances as copiesAt } from './modparticle.js';
import { weightModifier } from './weightmods.js';
import { boundingBox, cloneMesh, closestOnTriangle, createMesh, edgeKey, edgeMap, edgeMark, faceArea, faceCenter, faceNormal, triangulateIndices, v3, vertexNormals } from './mesh.js';

const ANY = { def: null, object: true };
const MESH = { def: null, object: 'MESH' };
const GROUP = { def: '', group: true };
const AXES6 = ['POS_X', 'POS_Y', 'POS_Z', 'NEG_X', 'NEG_Y', 'NEG_Z'];
export const FALLOFFS = ['LINEAR', 'SMOOTH', 'SPHERE', 'ROOT', 'SHARP', 'CONSTANT', 'INVERSE_SQUARE'];
const CURVES = ['LINEAR', 'SHARP', 'SMOOTH', 'ROOT', 'ICON_SPHERE', 'RANDOM', 'STEP'];
const unit = (def = 1) => ({ def, min: 0, max: 1, step: 0.05 });

export const MORE_MODIFIERS = {
  CURVE: { en: 'Curve', ko: '커브', icon: 'mod-curve', group: 'deform', props: { object: { def: null, object: 'CURVE' }, axis: { def: 'POS_X', options: AXES6 } } },
  HOOK: { en: 'Hook', ko: '훅', icon: 'mod-hook', group: 'deform', bind: true, props: { object: ANY, strength: unit(), radius: { def: 0, min: 0, step: 0.1 }, falloffType: { def: 'SMOOTH', options: FALLOFFS } } },
  WARP: { en: 'Warp', ko: '워프', icon: 'mod-warp', group: 'deform', props: { objectFrom: ANY, objectTo: ANY, strength: { def: 1, min: -10, max: 10, step: 0.1 }, radius: { def: 1, min: 0, step: 0.1 }, falloffType: { def: 'SMOOTH', options: FALLOFFS } } },
  LAPLACIANSMOOTH: { en: 'Laplacian Smooth', ko: '라플라시안 스무스', icon: 'mod-smooth', group: 'deform', props: { factor: { def: 0.1, min: -10, max: 100, step: 0.05 }, border: { def: 0.01, min: 0, max: 100, step: 0.01 }, iterations: { def: 1, min: 0, max: 50, step: 1, int: true }, x: { def: true }, y: { def: true }, z: { def: true }, preserveVolume: { def: true } } },
  CORRECTIVE_SMOOTH: { en: 'Corrective Smooth', ko: '보정 스무스', icon: 'mod-smooth', group: 'deform', bind: true, props: { factor: unit(0.5), iterations: { def: 5, min: 0, max: 200, step: 1, int: true }, restSource: { def: 'ORCO', options: ['ORCO', 'BIND'] }, onlySmooth: { def: false }, pinBoundary: { def: false } } },
  LAPLACIANDEFORM: { en: 'Laplacian Deform', ko: '라플라시안 변형', icon: 'mod-smooth', group: 'deform', bind: true, props: { iterations: { def: 1, min: 1, max: 50, step: 1, int: true } } },
  MESH_DEFORM: { en: 'Mesh Deform', ko: '메시 변형', icon: 'mod-lattice', group: 'deform', bind: true, props: { object: MESH } },
  SURFACE_DEFORM: { en: 'Surface Deform', ko: '표면 변형', icon: 'mod-shrink', group: 'deform', bind: true, props: { object: MESH, strength: { def: 1, min: -10, max: 10, step: 0.05 } } },
  EXPLODE: { en: 'Explode', ko: '폭발', icon: 'mod-explode', group: 'generate', props: { showUnborn: { def: true }, showDead: { def: true } } },
  PARTICLE_INSTANCE: { en: 'Particle Instance', ko: '파티클 인스턴스', icon: 'mod-explode', group: 'generate', props: { object: ANY, system: { def: 1, min: 1, max: 32, step: 1, int: true }, scale: { def: 1, min: 0, step: 0.05 }, randomScale: unit(0), amount: unit(), showOriginal: { def: false } } },
  WEIGHTED_NORMAL: { en: 'Weighted Normal', ko: '가중 노멀', icon: 'mod-normal', group: 'modify', props: { mode: { def: 'FACE_AREA', options: ['FACE_AREA', 'CORNER_ANGLE', 'FACE_AREA_WITH_ANGLE'] }, weight: { def: 50, min: 1, max: 100, step: 1, int: true }, threshold: { def: 0.01, min: 0, max: 10, step: 0.01 }, keepSharp: { def: true }, faceInfluence: { def: false } } },
  NORMAL_EDIT: { en: 'Normal Edit', ko: '노멀 편집', icon: 'mod-normal', group: 'modify', props: { mode: { def: 'RADIAL', options: ['RADIAL', 'DIRECTIONAL'] }, object: ANY, mixFactor: unit(), mixMode: { def: 'COPY', options: ['COPY', 'ADD', 'SUB', 'MUL'] }, parallel: { def: false } } },
  DATA_TRANSFER: { en: 'Data Transfer', ko: '데이터 전송', icon: 'mod-transfer', group: 'modify', props: { object: MESH, vertexGroups: { def: true }, colors: { def: false }, uvs: { def: false }, normals: { def: false }, mixFactor: unit(), maxDistance: { def: 0, min: 0, step: 0.1 } } },
  UV_PROJECT: { en: 'UV Project', ko: 'UV 투영', icon: 'mod-uv', group: 'modify', props: { object: ANY, aspectX: { def: 1, min: 0.001, step: 0.1 }, aspectY: { def: 1, min: 0.001, step: 0.1 }, scaleX: { def: 1, min: 0.001, step: 0.1 }, scaleY: { def: 1, min: 0.001, step: 0.1 } } },
  UV_WARP: { en: 'UV Warp', ko: 'UV 워프', icon: 'mod-uv', group: 'modify', props: { offsetU: { def: 0, step: 0.05 }, offsetV: { def: 0, step: 0.05 }, scaleU: { def: 1, step: 0.05 }, scaleV: { def: 1, step: 0.05 }, angle: { def: 0, step: 5 }, centerU: { def: 0.5, step: 0.05 }, centerV: { def: 0.5, step: 0.05 }, objectFrom: ANY, objectTo: ANY } },
  VERTEX_WEIGHT_EDIT: { en: 'Vertex Weight Edit', ko: '꼭짓점 가중치 편집', icon: 'mod-weight', group: 'modify', props: { group: GROUP, falloffType: { def: 'LINEAR', options: CURVES }, invert: { def: false }, defaultWeight: unit(0), useAdd: { def: false }, addThreshold: { def: 0.01, min: 0, max: 1, step: 0.01 }, useRemove: { def: false }, removeThreshold: { def: 0.01, min: 0, max: 1, step: 0.01 } } },
  VERTEX_WEIGHT_MIX: { en: 'Vertex Weight Mix', ko: '꼭짓점 가중치 혼합', icon: 'mod-weight', group: 'modify', props: { group: GROUP, groupB: GROUP, defaultWeight: unit(0), defaultWeightB: unit(0), mixSet: { def: 'AND', options: ['ALL', 'A', 'B', 'OR', 'AND'] }, mixMode: { def: 'SET', options: ['SET', 'ADD', 'SUB', 'MUL', 'DIV', 'DIF', 'AVG', 'MIN', 'MAX'] }, mixFactor: unit() } },
  VERTEX_WEIGHT_PROXIMITY: { en: 'Vertex Weight Proximity', ko: '꼭짓점 가중치 근접', icon: 'mod-weight', group: 'modify', props: { group: GROUP, object: ANY, mode: { def: 'GEOMETRY', options: ['GEOMETRY', 'OBJECT'] }, minDistance: { def: 0, min: 0, step: 0.1 }, maxDistance: { def: 1, min: 0, step: 0.1 }, falloffType: { def: 'LINEAR', options: CURVES } } },
};

// ─────────────── small pieces

/** A 4×4 matrix as three.js keeps it (column major), applied to a point. */
export const mulPoint = (m, p) => [0, 1, 2].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
export function mulMatrix(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
}
/** Inverse of an affine matrix; null when it is flat. */
export function invertAffine(m) {
  const [a, b, c] = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
  const det = v3.dot(a, v3.cross(b, c));
  if (Math.abs(det) < 1e-14) return null;
  const rows = [v3.cross(b, c), v3.cross(c, a), v3.cross(a, b)].map((r) => v3.mul(r, 1 / det));
  const t = [m[12], m[13], m[14]];
  return [rows[0][0], rows[1][0], rows[2][0], 0, rows[0][1], rows[1][1], rows[2][1], 0, rows[0][2], rows[1][2], rows[2][2], 0, ...rows.map((r) => -v3.dot(r, t)), 1];
}

/** How much is left at `distance` out of `radius`; no radius means everywhere. */
function fade(type, distance, radius) {
  if (radius <= 0) return 1;
  if (distance >= radius) return 0;
  const x = 1 - distance / radius;
  switch (type) {
    case 'SMOOTH': return x * x * (3 - 2 * x);
    case 'SPHERE': return Math.sqrt(2 * x - x * x);
    case 'ROOT': return Math.sqrt(x);
    case 'SHARP': return x * x;
    case 'CONSTANT': return 1;
    case 'INVERSE_SQUARE': return x * (2 - x);
    default: return x;
  }
}

const hash = (i) => { let x = Math.imul(i + 1, 0x9e3779b1); x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; return (x >>> 0) / 4294967296; };
/** The curve a weight modifier runs a 0…1 weight through. */
function weightCurve(type, w, i) {
  const x = Math.max(0, Math.min(1, w));
  switch (type) {
    case 'SHARP': return x * x;
    case 'SMOOTH': return x * x * (3 - 2 * x);
    case 'ROOT': return Math.sqrt(x);
    case 'ICON_SPHERE': return Math.sqrt(2 * x - x * x);
    case 'RANDOM': return hash(i) * x;
    case 'STEP': return x >= 0.5 ? 1 : 0;
    default: return x;
  }
}

const neighbours = (mesh) => { const out = mesh.verts.map(() => []); for (const e of edgeMap(mesh).values()) { out[e.a].push(e.b); out[e.b].push(e.a); } return out; };
const boundaryVerts = (mesh) => { const out = new Set(); for (const e of edgeMap(mesh).values()) if (e.faces.length === 1) { out.add(e.a); out.add(e.b); } return out; };

function barycentric(p, a, b, c) {
  const [ab, ac, ap] = [v3.sub(b, a), v3.sub(c, a), v3.sub(p, a)];
  const [d00, d01, d11, d20, d21] = [v3.dot(ab, ab), v3.dot(ab, ac), v3.dot(ac, ac), v3.dot(ap, ab), v3.dot(ap, ac)];
  const den = d00 * d11 - d01 * d01;
  if (Math.abs(den) < 1e-18) return [1, 0, 0];
  const v = (d11 * d20 - d01 * d21) / den;
  const w = (d00 * d21 - d01 * d20) / den;
  return [1 - v - w, v, w];
}

/** Nearest-triangle queries on a mesh, through a tree of boxes. Answers { face, corners, verts, weights, point, distance }. */
export function surfaceIndex(mesh) {
  const tris = [];
  mesh.faces.forEach((face, f) => {
    for (let i = 1; i < face.length - 1; i++) {
      const verts = [face[0], face[i], face[i + 1]];
      const p = verts.map((n) => mesh.verts[n]);
      const lo = [0, 1, 2].map((k) => Math.min(p[0][k], p[1][k], p[2][k]));
      const hi = [0, 1, 2].map((k) => Math.max(p[0][k], p[1][k], p[2][k]));
      tris.push({ face: f, corners: [0, i, i + 1], verts, p, lo, hi });
    }
  });
  if (!tris.length) return null;
  const build = (list) => {
    const lo = [0, 1, 2].map((k) => list.reduce((s, t) => Math.min(s, t.lo[k]), Infinity));
    const hi = [0, 1, 2].map((k) => list.reduce((s, t) => Math.max(s, t.hi[k]), -Infinity));
    if (list.length <= 6) return { lo, hi, list };
    const axis = [0, 1, 2].reduce((best, k) => (hi[k] - lo[k] > hi[best] - lo[best] ? k : best), 0);
    const sorted = [...list].sort((a, b) => a.lo[axis] + a.hi[axis] - b.lo[axis] - b.hi[axis]);
    const half = sorted.length >> 1;
    return { lo, hi, kids: [build(sorted.slice(0, half)), build(sorted.slice(half))] };
  };
  const root = build(tris);
  const gap = (node, p) => { let s = 0; for (let k = 0; k < 3; k++) { const d = Math.max(node.lo[k] - p[k], 0, p[k] - node.hi[k]); s += d * d; } return s; };
  return (p) => {
    let best = null;
    let dist = Infinity;
    const visit = (node) => {
      if (node.list) {
        for (const t of node.list) {
          const q = closestOnTriangle(p, ...t.p);
          const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
          if (d < dist) { dist = d; best = { t, q }; }
        }
        return;
      }
      const [a, b] = node.kids.map((n) => [gap(n, p), n]);
      for (const [d, n] of a[0] <= b[0] ? [a, b] : [b, a]) if (d < dist) visit(n);
    };
    visit(root);
    return { face: best.t.face, corners: best.t.corners, verts: best.t.verts, point: best.q, distance: Math.sqrt(dist), weights: barycentric(best.q, ...best.t.p) };
  };
}

// Binding is worked out from the rest shapes, which the modifier keeps; the result is remembered for the next frame.
const remembered = new Map();
function remember(key, make) {
  const known = remembered.has(key);
  const value = known ? remembered.get(key) : make();
  remembered.delete(key);
  remembered.set(key, value);
  if (remembered.size > 12) remembered.delete(remembered.keys().next().value);
  return value;
}
/** A fingerprint of points: the same numbers give the same text. */
function fingerprint(points) {
  let [a, b] = [2166136261, 5381];
  const f = new Float64Array(1);
  const w = new Uint32Array(f.buffer);
  for (const p of points) for (const x of p) { f[0] = x; a = Math.imul(Math.imul(a ^ w[0], 16777619) ^ w[1], 16777619); b = (Math.imul(b, 33) ^ w[1] ^ w[0]) | 0; }
  return `${points.length}:${a >>> 0}:${b >>> 0}`;
}

// ─────────────── deformers

const ALONG = {
  POS_X: (v) => [v[0], v[1], v[2]], POS_Y: (v) => [v[1], -v[0], v[2]], POS_Z: (v) => [v[2], v[1], -v[0]],
  NEG_X: (v) => [-v[0], -v[1], v[2]], NEG_Y: (v) => [-v[1], v[0], v[2]], NEG_Z: (v) => [-v[2], -v[1], -v[0]],
};

/** Bends a mesh along a curve: the chosen axis runs along it, the others stay across it. */
function curveDeform(mesh, curve, axis) {
  const { points, cyclic, toCurve, fromCurve } = curve;
  if (points.length < 2) return mesh.verts;
  const path = cyclic ? [...points, points[0]] : points;
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1] + v3.dist(path[i - 1], path[i]));
  const total = at.at(-1) || 1;
  const n = points.length;
  const tangentOf = (i) => {
    const [p, q] = cyclic ? [points[(i + n - 1) % n], points[(i + 1) % n]] : [points[Math.max(0, i - 1)], points[Math.min(n - 1, i + 1)]];
    return v3.norm(v3.sub(q, p));
  };
  // Z stays up; where the curve runs straight up, the last side is carried on.
  let last = null;
  const frames = path.map((_, i) => {
    const t = tangentOf(i % n);
    const across = (d) => v3.sub(d, v3.mul(t, v3.dot(d, t)));
    let up = across([0, 0, 1]);
    if (v3.len(up) < 1e-4) up = across(last ?? [1, 0, 0]);
    if (v3.len(up) < 1e-4) up = across([0, 1, 0]);
    up = v3.norm(up);
    last = up;
    return { t, up, side: v3.cross(up, t) };
  });
  const pick = ALONG[axis] ?? ALONG.POS_X;
  return mesh.verts.map((p) => {
    let [along, side, up] = pick(mulPoint(toCurve, p));
    // A negative axis runs the curve from its end.
    if (axis.startsWith('NEG')) along += total;
    if (cyclic) along = ((along % total) + total) % total;
    const s = Math.max(0, Math.min(total, along));
    let [lo, hi] = [0, at.length - 1];
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at[mid] <= s) lo = mid; else hi = mid; }
    const f = (s - at[lo]) / (at[hi] - at[lo] || 1);
    const [a, b] = [frames[lo], frames[hi]];
    const t = v3.norm(v3.lerp(a.t, b.t, f));
    const u = v3.norm(v3.lerp(a.up, b.up, f));
    const r = v3.norm(v3.lerp(a.side, b.side, f));
    // Beyond an open curve's ends it goes straight on.
    const base = v3.add(v3.lerp(path[lo], path[hi], f), v3.mul(t, along - s));
    return mulPoint(fromCurve, v3.add(base, v3.add(v3.mul(r, side), v3.mul(u, up))));
  });
}

function laplacianSmooth(mesh, mod) {
  const edges = [...edgeMap(mesh).values()];
  const border = boundaryVerts(mesh);
  const tris = triangulateIndices(mesh);
  const volume = (verts) => tris.reduce((s, [a, b, c]) => s + v3.dot(verts[a], v3.cross(verts[b], verts[c])) / 6, 0);
  const box = boundingBox(mesh.verts);
  const size = v3.dist(box.min, box.max) || 1;
  let verts = mesh.verts;
  for (let it = 0; it < mod.iterations; it++) {
    const now = verts;
    // Cotangent weights, shared by the two triangles of an edge.
    const w = new Map();
    for (const tri of tris) for (let k = 0; k < 3; k++) {
      const [o, a, b] = [tri[k], tri[(k + 1) % 3], tri[(k + 2) % 3]];
      const [u, v] = [v3.sub(now[a], now[o]), v3.sub(now[b], now[o])];
      const cot = v3.dot(u, v) / Math.max(1e-12 * size * size, v3.len(v3.cross(u, v)));
      const key = edgeKey(a, b);
      w.set(key, (w.get(key) ?? 0) + Math.max(0, Math.min(100, cot)) / 2);
    }
    const links = now.map(() => []);
    for (const e of edges) {
      const [a, b] = [border.has(e.a), border.has(e.b)];
      const weight = w.get(edgeKey(e.a, e.b)) ?? 1;
      if (!weight) continue;
      // Along a border only the border itself pulls.
      if (!a || e.faces.length === 1) links[e.a].push([e.b, weight]);
      if (!b || e.faces.length === 1) links[e.b].push([e.a, weight]);
    }
    const sums = links.map((l) => l.reduce((s, [, x]) => s + x, 0) || 1);
    // (1 + λ) x − λ·mean(neighbours) = x₀: implicit, so any factor is stable, and Gauss–Seidel converges on it.
    const next = now.map((v) => [...v]);
    for (let sweep = 0; sweep < 200; sweep++) {
      let moved = 0;
      for (let i = 0; i < next.length; i++) {
        const l = (border.has(i) ? mod.border : mod.factor) * 10;
        if (!links[i].length || !l) continue;
        for (let k = 0; k < 3; k++) {
          let mean = 0;
          for (const [j, x] of links[i]) mean += (l < 0 ? now : next)[j][k] * x;
          mean /= sums[i];
          // A negative factor sharpens, one explicit step away from the mean.
          const value = l < 0 ? now[i][k] + (l / 10) * (mean - now[i][k]) : (now[i][k] + l * mean) / (1 + l);
          moved = Math.max(moved, Math.abs(value - next[i][k]));
          next[i][k] = value;
        }
      }
      if (moved < size * 1e-7) break;
    }
    if (mod.preserveVolume && !border.size) {
      const [before, after] = [volume(now), volume(next)];
      if (Math.abs(after) > 1e-12 && before / after > 0) {
        const scale = Math.cbrt(before / after);
        const center = v3.mul(next.reduce(v3.add, [0, 0, 0]), 1 / next.length);
        next.forEach((v, i) => { next[i] = v3.add(center, v3.mul(v3.sub(v, center), scale)); });
      }
    }
    verts = next.map((v, i) => [mod.x ? v[0] : now[i][0], mod.y ? v[1] : now[i][1], mod.z ? v[2] : now[i][2]]);
  }
  return verts;
}

function relax(verts, near, factor, iterations, pinned) {
  let now = verts;
  for (let it = 0; it < iterations; it++) {
    now = now.map((v, i) => {
      if (!near[i].length || pinned?.has(i)) return v;
      const mean = [0, 0, 0];
      for (const j of near[i]) { mean[0] += now[j][0]; mean[1] += now[j][1]; mean[2] += now[j][2]; }
      return v3.lerp(v, v3.mul(mean, 1 / near[i].length), factor);
    });
  }
  return now;
}

/** Smooths what a deformation did to the mesh, then gives back the detail the rest shape has. */
function correctiveSmooth(mesh, rest, mod) {
  const near = neighbours(mesh);
  const pinned = mod.pinBoundary ? boundaryVerts(mesh) : null;
  const smooth = relax(mesh.verts, near, mod.factor, mod.iterations, pinned);
  if (mod.onlySmooth) return smooth;
  if (rest?.length !== mesh.verts.length) return mesh.verts;
  const frames = (verts) => vertexNormals({ ...mesh, verts }).map((n, i) => {
    const across = (d) => v3.sub(d, v3.mul(n, v3.dot(d, n)));
    let t = across(near[i].length ? v3.sub(verts[near[i][0]], verts[i]) : [1, 0, 0]);
    if (v3.len(t) < 1e-9) t = across(Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    t = v3.norm(t);
    return [t, v3.cross(n, t), n];
  });
  const restSmooth = relax(rest, near, mod.factor, mod.iterations, pinned);
  const [was, is] = [frames(restSmooth), frames(smooth)];
  return smooth.map((v, i) => {
    const d = v3.sub(rest[i], restSmooth[i]);
    return was[i].reduce((p, axis, k) => v3.add(p, v3.mul(is[i][k], v3.dot(d, axis))), v);
  });
}

/** Mean value coordinates of a point in a closed cage (Ju, Schaefer and Warren): how much each cage vertex holds it. */
export function meanValueWeights(p, verts, tris) {
  const w = new Float64Array(verts.length);
  const d = verts.map((v) => v3.dist(v, p));
  const hit = d.findIndex((x) => x < 1e-9);
  if (hit >= 0) { w[hit] = 1; return w; }
  const u = verts.map((v, i) => v3.mul(v3.sub(v, p), 1 / d[i]));
  for (const t of tris) {
    const [a, b, c] = t;
    const th = [v3.dist(u[b], u[c]), v3.dist(u[c], u[a]), v3.dist(u[a], u[b])].map((x) => 2 * Math.asin(Math.min(1, x / 2)));
    const h = (th[0] + th[1] + th[2]) / 2;
    if (Math.PI - h < 1e-7) {
      // On the triangle itself: its own barycentric weights, nothing else.
      w.fill(0);
      t.forEach((v, i) => { w[v] = Math.sin(th[i]) * d[t[(i + 1) % 3]] * d[t[(i + 2) % 3]]; });
      break;
    }
    const cs = th.map((_, i) => (2 * Math.sin(h) * Math.sin(h - th[i])) / (Math.sin(th[(i + 1) % 3]) * Math.sin(th[(i + 2) % 3])) - 1);
    const sign = Math.sign(v3.dot(u[a], v3.cross(u[b], u[c])));
    const s = cs.map((x) => sign * Math.sqrt(Math.max(0, 1 - x * x)));
    // In the triangle's plane but outside it: nothing to add.
    if (s.some((x) => Math.abs(x) < 1e-7)) continue;
    t.forEach((v, i) => {
      const [j, k] = [(i + 1) % 3, (i + 2) % 3];
      w[v] += (th[i] - cs[j] * th[k] - cs[k] * th[j]) / (d[v] * Math.sin(th[j]) * s[k]);
    });
  }
  const sum = w.reduce((x, y) => x + y, 0);
  if (Math.abs(sum) < 1e-12) return null;
  return w.map((x) => x / sum);
}

function meshDeform(mesh, mod, cage) {
  const { target: rest, verts: source } = mod.bound ?? {};
  if (!rest || cage.verts.length !== rest.length || source.length !== mesh.verts.length) return mesh.verts;
  const tris = triangulateIndices({ ...cage, verts: rest });
  const weights = remember(`cage|${fingerprint(source)}|${fingerprint(rest)}|${tris.length}`, () => source.map((p) => meanValueWeights(p, rest, tris)));
  const move = cage.verts.map((v, i) => v3.sub(v, rest[i]));
  return mesh.verts.map((v, i) => {
    if (!weights[i]) return v;
    const d = [0, 0, 0];
    for (let k = 0; k < move.length; k++) { const w = weights[i][k]; d[0] += w * move[k][0]; d[1] += w * move[k][1]; d[2] += w * move[k][2]; }
    return v3.add(v, d);
  });
}

function surfaceDeform(mesh, mod, target) {
  const { target: rest, verts: source } = mod.bound ?? {};
  if (!rest || target.verts.length !== rest.length || source.length !== mesh.verts.length) return mesh.verts;
  const frame = (verts, [a, b, c]) => { const n = v3.norm(v3.cross(v3.sub(verts[b], verts[a]), v3.sub(verts[c], verts[a]))); const t = v3.norm(v3.sub(verts[b], verts[a])); return [t, v3.cross(n, t), n]; };
  const binds = remember(`surface|${fingerprint(source)}|${fingerprint(rest)}|${target.faces.length}`, () => {
    const find = surfaceIndex({ ...target, verts: rest });
    return find ? source.map((p) => { const hit = find(p); const d = v3.sub(p, hit.point); return { tri: hit.verts, w: hit.weights, off: frame(rest, hit.verts).map((axis) => v3.dot(d, axis)) }; }) : null;
  });
  if (!binds) return mesh.verts;
  return mesh.verts.map((v, i) => {
    const { tri, w, off } = binds[i];
    const f = frame(target.verts, tri);
    let p = [0, 0, 0];
    for (let k = 0; k < 3; k++) p = v3.add(p, v3.add(v3.mul(target.verts[tri[k]], w[k]), v3.mul(f[k], off[k])));
    // What came before this modifier stays on top of where the surface takes the vertex.
    return v3.add(v, v3.mul(v3.sub(p, source[i]), mod.strength));
  });
}

// ─────────────── normals

/** Split normals as they are now: the custom ones, or what the shading gives. */
export function cornersOf(mesh) {
  if (mesh.cornerNormals?.length === mesh.faces.length) return mesh.cornerNormals;
  const vn = mesh.smooth ? vertexNormals(mesh) : null;
  return mesh.faces.map((face) => { const n = vn ? null : faceNormal(mesh, face); return face.map((v) => [...(vn ? vn[v] : n)]); });
}

/** Normals that lean on the big faces, so that a bevelled edge leaves the flat faces looking flat. */
export function weightedNormals(mesh, { mode = 'FACE_AREA', weight = 50, threshold = 0.01, keepSharp = true, faceInfluence = false } = {}) {
  const normals = mesh.faces.map((face) => faceNormal(mesh, face));
  const areas = mesh.faces.map((face) => faceArea(mesh, face));
  // Corners of one vertex that no sharp edge parts share a normal.
  const offset = [];
  let count = 0;
  for (const face of mesh.faces) { offset.push(count); count += face.length; }
  const parent = new Int32Array(count).map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const corner = (f, v) => offset[f] + mesh.faces[f].indexOf(v);
  for (const e of edgeMap(mesh).values()) {
    if (e.faces.length !== 2 || e.faces[0] === e.faces[1] || (keepSharp && edgeMark(mesh, 'sharp', e.a, e.b))) continue;
    for (const v of [e.a, e.b]) parent[find(corner(e.faces[0], v))] = find(corner(e.faces[1], v));
  }
  const groups = new Map();
  mesh.faces.forEach((face, f) => face.forEach((v, k) => {
    const to = (i) => v3.norm(v3.sub(mesh.verts[face[(k + i + face.length) % face.length]], mesh.verts[v]));
    const angle = Math.acos(Math.max(-1, Math.min(1, v3.dot(to(-1), to(1)))));
    const value = mode === 'CORNER_ANGLE' ? angle : mode === 'FACE_AREA' ? areas[f] : areas[f] * angle;
    const root = find(offset[f] + k);
    if (groups.has(root)) groups.get(root).push([value, f]); else groups.set(root, [[value, f]]);
  }));
  // Blender's scale: 50 takes every face by its own value, more than that favours the strong ones ever more.
  let base = weight / 50;
  if (weight >= 100) base = 32767;
  else if (weight <= 1) base = 1 / 32767;
  else if ((base - 1) * 25 > 1) base = (base - 1) * 25;
  const result = new Map();
  for (let [root, list] of groups) {
    // Only the faces marked strongest at a corner have a say there.
    if (faceInfluence && mesh.faceStrength) { const top = Math.max(...list.map(([, f]) => mesh.faceStrength[f] ?? 0)); list = list.filter(([, f]) => (mesh.faceStrength[f] ?? 0) === top); }
    list.sort((a, b) => b[0] - a[0]);
    let current = list[0][0];
    let step = 0;
    let n = [0, 0, 0];
    for (const [value, f] of list) {
      if (Math.abs(current - value) > threshold) { step++; current = value; }
      n = v3.add(n, v3.mul(normals[f], value / base ** step));
    }
    result.set(root, v3.len(n) > 1e-12 ? v3.norm(n) : normals[list[0][1]]);
  }
  return mesh.faces.map((face, f) => face.map((_, k) => [...result.get(find(offset[f] + k))]));
}

const mixNormal = (from, to, mode, factor) => {
  const full = mode === 'ADD' ? v3.add(from, to) : mode === 'SUB' ? v3.sub(from, to) : mode === 'MUL' ? from.map((x, k) => x * to[k]) : to;
  const n = v3.norm(v3.lerp(from, v3.norm(full), factor));
  return v3.len(n) ? n : from;
};

// ─────────────── vertex weights

const groupOf = (mesh, name) => mesh.vgroups?.find((g) => g.name === name);

const WEIGHT_MIX = {
  SET: (a, b) => b, ADD: (a, b) => a + b, SUB: (a, b) => a - b, MUL: (a, b) => a * b, DIV: (a, b) => (b ? a / b : 0), DIF: (a, b) => Math.abs(a - b), AVG: (a, b) => (a + b) / 2, MIN: Math.min, MAX: Math.max,
};

// ─────────────── running

/** What a modifier has to remember when it is bound, from the mesh reaching it. Null: there is nothing to bind to. */
export function bindModifier(mesh, mod, ctx) {
  if (mod.type === 'CORRECTIVE_SMOOTH') return { verts: structuredClone(mesh.verts) };
  if (mod.type === 'LAPLACIANDEFORM') return heldBy(mesh, mod).length && mesh.faces.length ? { verts: structuredClone(mesh.verts) } : null;
  if (mod.object == null) return null;
  if (mod.type === 'HOOK') { const m = ctx.matrixInLocal?.(mod.object, mod.bone); if (m && mod.full) [mod.centerX, mod.centerY, mod.centerZ] = originOf(m); return m ? { matrix: [...m] } : null; }
  const target = ctx.meshInLocal?.(mod.object);
  return target?.faces.length ? { verts: structuredClone(mesh.verts), target: structuredClone(target.verts) } : null;
}

const originOf = (m) => [m[12], m[13], m[14]];

function explode(mesh, mod, parts) {
  const verts = [];
  const faces = [];
  const keep = [];
  mesh.faces.forEach((face, f) => {
    const c = faceCenter(mesh, face);
    const near = parts.reduce((best, p) => { const d = v3.dist(p.start, c); return d < best.d ? { d, p } : best; }, { d: Infinity, p: parts[0] }).p;
    if ((near.state === 'UNBORN' && !mod.showUnborn) || (near.state === 'DEAD' && !mod.showDead)) return;
    keep.push(f);
    faces.push(face.map((i) => verts.push(v3.add(mesh.verts[i], near.move)) - 1));
  });
  return createMesh(verts, faces, {
    smooth: mesh.smooth, uvs: mesh.uvs ? keep.map((f) => structuredClone(mesh.uvs[f])) : null, faceMat: mesh.faceMat ? keep.map((f) => mesh.faceMat[f]) : null,
    colors: mesh.colors ? keep.flatMap((f) => mesh.faces[f].map((i) => [...mesh.colors[i]])) : null,
  });
}

function instances(mesh, mod, points) {
  const out = createMesh([], [], { smooth: mesh.smooth, uvs: mesh.uvs ? [] : null, faceMat: mesh.faceMat ? [] : null, colors: mesh.colors ? [] : null });
  const put = (place) => {
    const base = out.verts.length;
    for (const v of mesh.verts) out.verts.push(place(v));
    for (const face of mesh.faces) out.faces.push(face.map((i) => i + base));
    for (const [a, b] of mesh.loose ?? []) out.loose.push([a + base, b + base]);
    for (const key of ['uvs', 'faceMat', 'colors']) if (out[key]) for (const x of mesh[key]) out[key].push(structuredClone(x));
  };
  if (mod.showOriginal) put((v) => [...v]);
  points.forEach((p, i) => {
    if (mod.amount < 1 && hash(i * 7 + 3) >= mod.amount) return;
    const scale = mod.scale * (1 - mod.randomScale * hash(i * 13 + 5));
    put((v) => v3.add(p, v3.mul(v, scale)));
  });
  return out;
}

function transferData(mesh, out, mod, source) {
  const find = surfaceIndex(source);
  const reach = (h) => !(mod.maxDistance > 0 && h.distance > mod.maxDistance);
  const hits = mesh.verts.map((v) => { const h = find(v); return reach(h) ? h : null; });
  const blend = (a, b) => a + (b - a) * mod.mixFactor;
  if (mod.vertexGroups) for (const g of source.vgroups ?? []) {
    let mine = groupOf(out, g.name);
    if (!mine) out.vgroups.push(mine = { name: g.name, w: {} });
    hits.forEach((h, i) => {
      if (!h) return;
      const w = blend(mine.w[i] ?? 0, h.verts.reduce((s, v, k) => s + (g.w[v] ?? 0) * h.weights[k], 0));
      if (w > 1e-6) mine.w[i] = w; else delete mine.w[i];
    });
  }
  if (mod.colors && source.colors) {
    out.colors ??= mesh.verts.map(() => [1, 1, 1]);
    hits.forEach((h, i) => { if (h) out.colors[i] = out.colors[i].map((c, n) => blend(c, h.verts.reduce((s, v, k) => s + source.colors[v][n] * h.weights[k], 0))); });
  }
  const perCorner = (read, old) => mesh.faces.map((face, f) => {
    const c = faceCenter(mesh, face);
    // A little towards the middle of the face, so that a corner on a seam takes the side its face is on.
    return face.map((v, k) => { const h = find(v3.lerp(mesh.verts[v], c, 1e-3)); return reach(h) ? read(h, f, k) : old(f, k); });
  });
  const sumOf = (list, h, n) => h.corners.reduce((s, k, i) => s + list[h.face][k][n] * h.weights[i], 0);
  if (mod.uvs && source.uvs) out.uvs = perCorner((h, f, k) => [0, 1].map((n) => blend(mesh.uvs?.[f]?.[k]?.[n] ?? 0, sumOf(source.uvs, h, n))), (f, k) => [...(mesh.uvs?.[f]?.[k] ?? [0, 0])]);
  if (mod.normals) {
    const [from, mine] = [cornersOf(source), cornersOf(mesh)];
    out.cornerNormals = perCorner((h, f, k) => mixNormal(mine[f][k], v3.norm([0, 1, 2].map((n) => sumOf(from, h, n))), 'COPY', mod.mixFactor), (f, k) => [...mine[f][k]]);
  }
  return out;
}

export function applyMoreModifier(mesh, mod, ctx = {}) {
  const out = cloneMesh(mesh);
  const matrixOf = (id) => (id != null ? ctx.matrixInLocal?.(id) ?? null : null);
  const meshOf = (id) => { const m = id != null ? ctx.meshInLocal?.(id) : null; return m?.faces.length ? m : null; };
  const pull = (from, to, allowed) => {
    const back = from && to && invertAffine(from);
    if (!back) return;
    const move = mulMatrix(to, back);
    const center = originOf(from);
    out.verts = mesh.verts.map((v, i) => (allowed && !allowed.has(i) ? v : v3.lerp(v, mulPoint(move, v), mod.strength * fade(mod.falloffType, v3.dist(v, center), mod.radius))));
  };
  if (mod.full && mod.type.startsWith('VERTEX_WEIGHT_')) return weightModifier(mod, mesh, out, ctx, { invert: invertAffine, mulPoint, surfaceIndex });
  if (mod.full && mod.type === 'DATA_TRANSFER') { ctx.transferInto?.(mesh, out, mod, ctx); return out; }
  if (mod.full && CARRY[mod.type]) return CARRY[mod.type](mesh, out, mod, { matrixOf, ctx, tools: { invertAffine, mulPoint, mulMatrix } }) ?? out;
  switch (mod.type) {
    case 'CURVE': {
      const curve = mod.object != null ? ctx.curveInLocal?.(mod.object) : null;
      if (curve) out.verts = curveDeform(mesh, curve, mod.axis);
      return out;
    }
    case 'HOOK': pull(mod.bound?.matrix, matrixOf(mod.object), mod.verts?.length ? new Set(mod.verts) : null); return out;
    case 'WARP': pull(matrixOf(mod.objectFrom), matrixOf(mod.objectTo)); return out;
    case 'LAPLACIANSMOOTH': out.verts = laplacianSmooth(mesh, mod); return out;
    case 'LAPLACIANDEFORM': out.verts = laplacianDeform(mesh, mod.bound, heldBy(mesh, mod), mod.iterations); return out;
    case 'CORRECTIVE_SMOOTH': out.verts = correctiveSmooth(mesh, mod.restSource === 'BIND' ? mod.bound?.verts : ctx.orco, mod); return out;
    case 'MESH_DEFORM': case 'SURFACE_DEFORM': {
      const target = meshOf(mod.object);
      if (target) out.verts = (mod.type === 'MESH_DEFORM' ? meshDeform : surfaceDeform)(mesh, mod, target);
      return out;
    }
    case 'EXPLODE': { const parts = ctx.emission?.(mesh); return parts?.length && mesh.faces.length ? (mod.full ? flyApart : explode)(mesh, mod, parts) : out; }
    case 'PARTICLE_INSTANCE': { if (mod.full) { const parts = mod.object != null ? ctx.particleParts?.(mod.object, mod.system - 1, mod.space) : null; return parts ? copiesAt(mesh, mod, parts) : out; } const points = mod.object != null ? ctx.particlesInLocal?.(mod.object, mod.system - 1) : null; return points ? instances(mesh, mod, points) : out; }
    case 'WEIGHTED_NORMAL': {
      out.cornerNormals = weightedNormals(mesh, mod);
      // Being in the group is what counts, not by how much.
      const held = mod.full && mod.vertexGroup && groupOf(mesh, mod.vertexGroup)?.w;
      if (held) { const before = angleCorners(mesh); out.cornerNormals = out.cornerNormals.map((face, f) => face.map((n, k) => ((held[mesh.faces[f][k]] != null) !== Boolean(mod.invertGroup) ? n : before[f][k]))); }
      return out;
    }
    case 'NORMAL_EDIT': {
      const m = matrixOf(mod.object);
      if (mod.mode === 'DIRECTIONAL' && !m) return out;
      const box = boundingBox(mesh.verts);
      const own = v3.lerp(box.min, box.max, 0.5);
      const middle = m ? originOf(m) : own;
      const half = [0, 1, 2].map((k) => Math.max(1e-6, (box.max[k] - box.min[k]) / 2));
      const aim = v3.norm(v3.sub(middle, own));
      out.cornerNormals = cornersOf(mesh).map((face, f) => face.map((n, k) => {
        const v = mesh.verts[mesh.faces[f][k]];
        // Radial: as on an ellipsoid of the mesh's proportions. Directional: towards the object.
        const to = mod.mode === 'DIRECTIONAL' ? (mod.parallel ? aim : v3.norm(v3.sub(middle, v))) : v3.norm(v3.sub(v, middle).map((x, i) => x / (half[i] * half[i])));
        return v3.len(to) ? mixNormal(n, to, mod.mixMode, mod.mixFactor) : [...n];
      }));
      return out;
    }
    case 'DATA_TRANSFER': { const source = meshOf(mod.object); return source ? transferData(mesh, out, mod, source) : out; }
    case 'UV_PROJECT': {
      const m = matrixOf(mod.object);
      const back = m && invertAffine(m);
      if (!back) return out;
      const camera = ctx.cameraOf?.(mod.object);
      const [ax, ay] = mod.aspectX > mod.aspectY ? [1, mod.aspectY / mod.aspectX] : [mod.aspectX / mod.aspectY, 1];
      out.uvs = mesh.faces.map((face) => face.map((i) => {
        const p = mulPoint(back, mesh.verts[i]);
        let k = 1;
        if (camera?.kind === 'ORTHO') k = 2 / camera.orthoScale;
        else if (camera) k = (2 * camera.lens) / camera.sensor / Math.max(1e-6, -p[2]);
        return [(p[0] * k - 2 * (camera?.shiftX ?? 0)) / (ax * mod.scaleX) / 2 + 0.5, (p[1] * k - 2 * (camera?.shiftY ?? 0)) / (ay * mod.scaleY) / 2 + 0.5];
      }));
      return out;
    }
    case 'UV_WARP': {
      if (!mesh.uvs) return out;
      const to = matrixOf(mod.objectTo);
      const back = to && invertAffine(to);
      const from = matrixOf(mod.objectFrom);
      const move = from && back ? mulMatrix(back, from) : null;
      const [s, c] = [Math.sin((mod.angle * Math.PI) / 180), Math.cos((mod.angle * Math.PI) / 180)];
      out.uvs = mesh.uvs.map((face) => face?.map(([u, v]) => {
        const [a, b] = [(u - mod.centerU) * mod.scaleU, (v - mod.centerV) * mod.scaleV];
        let p = [c * a - s * b + mod.offsetU, s * a + c * b + mod.offsetV, 0];
        if (move) p = mulPoint(move, p);
        return [p[0] + mod.centerU, p[1] + mod.centerV];
      }));
      return out;
    }
    // The weights as files from before the mask have them.
    case 'VERTEX_WEIGHT_EDIT': {
      const g = groupOf(out, mod.group);
      if (g) for (let i = 0; i < mesh.verts.length; i++) {
        const held = i in g.w;
        let w = weightCurve(mod.falloffType, g.w[i] ?? mod.defaultWeight, i);
        if (mod.invert) w = 1 - w;
        if (mod.useRemove && held && w < mod.removeThreshold) delete g.w[i];
        else if (held || (mod.useAdd && w > mod.addThreshold)) g.w[i] = w;
      }
      return out;
    }
    case 'VERTEX_WEIGHT_MIX': {
      const a = groupOf(out, mod.group);
      const b = groupOf(mesh, mod.groupB);
      if (a) for (let i = 0; i < mesh.verts.length; i++) {
        const [inA, inB] = [i in a.w, Boolean(b && i in b.w)];
        if (!{ ALL: true, A: inA, B: inB, OR: inA || inB, AND: inA && (inB || !b) }[mod.mixSet]) continue;
        const from = a.w[i] ?? mod.defaultWeight;
        const to = Math.max(0, Math.min(1, WEIGHT_MIX[mod.mixMode](from, b?.w[i] ?? mod.defaultWeightB)));
        a.w[i] = from + (to - from) * mod.mixFactor;
      }
      return out;
    }
    case 'VERTEX_WEIGHT_PROXIMITY': {
      const g = groupOf(out, mod.group);
      const m = g && matrixOf(mod.object);
      const target = m && mod.mode === 'GEOMETRY' ? meshOf(mod.object) : null;
      if (!m || (mod.mode === 'GEOMETRY' && !target)) return out;
      const find = target && surfaceIndex(target);
      // Object mode gives every vertex the same: how far the two origins are apart.
      const whole = v3.len(originOf(m));
      const span = mod.maxDistance - mod.minDistance;
      for (const i of Object.keys(g.w)) {
        const d = find ? find(mesh.verts[i]).distance : whole;
        g.w[i] = weightCurve(mod.falloffType, Math.abs(span) < 1e-9 ? Number(d > mod.maxDistance) : (d - mod.minDistance) / span, Number(i));
      }
      return out;
    }
    default: return out;
  }
}
