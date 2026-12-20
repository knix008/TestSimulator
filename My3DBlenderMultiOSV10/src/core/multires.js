// Multiresolution: levels of Catmull-Clark subdivision that each keep their own sculpted detail.
//
//   shape(0) = the base mesh + detail 0
//   shape(k) = one subdivision of shape(k − 1) + detail k
//
// The detail of a vertex is stored in a frame of its own (a tangent, the other tangent, the normal) of the surface it stands on,
// so it goes along when that surface moves: sculpt a lower level, or move the base, and the finer levels follow with all their
// detail. Sculpting a level also sets the ones below, whose vertices are among its own.
//
//   mod = { levels, sculptLevels, renderLevels, total, detail: [flat x, y, z per level, or null], mask (of the top level) }
// Files from before kept one list of object space offsets for the top level (`disp`); they are read, and converted when sculpted.
import { cloneMesh, createMesh, edgeKey, edgeMap } from './mesh.js';

export const MAX_LEVELS = 6;

export const multiresTotal = (mod) => Math.max(0, Math.min(MAX_LEVELS, mod.total ?? mod.levels ?? 0));
/** The level something is shown or worked on at: 'VIEW', 'SCULPT' or 'RENDER'. What was never set follows the old rules. */
export function multiresLevel(mod, use = 'VIEW') {
  const total = multiresTotal(mod);
  const level = use === 'SCULPT' ? mod.sculptLevels ?? total : use === 'RENDER' ? mod.renderLevels ?? mod.levels ?? total : mod.levels ?? total;
  return Math.max(0, Math.min(total, level));
}

// ─────────────── one subdivision as weights

/** What one subdivision does to positions: each new vertex a weighted sum of old ones. Depends on the faces and creases only. */
function stepOf(faces, count, loose, creases) {
  const key = (a, b) => (a < b ? a * 67108864 + b : b * 67108864 + a);
  const edgeAt = new Map();
  const ends = [];
  const left = [];
  const right = [];
  const uses = [];
  const edge = (a, b, f) => {
    const k = key(a, b);
    let e = edgeAt.get(k);
    if (e === undefined) { e = uses.length; edgeAt.set(k, e); ends.push(Math.min(a, b), Math.max(a, b)); left.push(-1); right.push(-1); uses.push(0); }
    if (f >= 0) { if (uses[e] === 0) left[e] = f; else if (uses[e] === 1) right[e] = f; uses[e]++; }
    return e;
  };
  faces.forEach((face, f) => { for (let i = 0; i < face.length; i++) edge(face[i], face[(i + 1) % face.length], f); });
  for (const [a, b] of loose) edge(a, b, -1);
  const [F, E] = [faces.length, uses.length];
  const crease = new Float64Array(E);
  for (const [k, value] of Object.entries(creases ?? {})) { const [a, b] = k.split('_').map(Number); const e = edgeAt.get(key(a, b)); if (e !== undefined) crease[e] = value; }
  const start = new Int32Array(F + E + count + 1);
  const index = [];
  const weight = [];
  let row = 0;
  const end = () => { start[++row] = index.length; };
  const put = (v, w) => { if (w) { index.push(v); weight.push(w); } };
  const faceSum = (f, w) => { for (const v of faces[f]) put(v, w / faces[f].length); };
  for (let f = 0; f < F; f++) { faceSum(f, 1); end(); }
  for (let e = 0; e < E; e++) {
    const c = uses[e] === 2 ? (1 - crease[e]) / 4 : 0;
    put(ends[e * 2], 0.5 - c);
    put(ends[e * 2 + 1], 0.5 - c);
    if (c) { faceSum(left[e], c); faceSum(right[e], c); }
    end();
  }
  const atFaces = Array.from({ length: count }, () => []);
  const atEdges = Array.from({ length: count }, () => []);
  faces.forEach((face, f) => { for (const v of face) atFaces[v].push(f); });
  for (let e = 0; e < E; e++) { atEdges[ends[e * 2]].push(e); atEdges[ends[e * 2 + 1]].push(e); }
  const other = (e, v) => (ends[e * 2] === v ? ends[e * 2 + 1] : ends[e * 2]);
  const child = [];
  for (let v = 0; v < count; v++) {
    const border = atEdges[v].filter((e) => uses[e] < 2);
    const n = atFaces[v].length;
    if (border.length >= 2) { put(v, 0.75); put(other(border[0], v), 0.125); put(other(border[1], v), 0.125); } else if (!n) put(v, 1);
    else {
      const creased = atEdges[v].filter((e) => crease[e] > 0);
      const hard = creased.length >= 2 ? creased.reduce((s, e) => s + crease[e], 0) / creased.length : 0;
      const s = (1 - hard) / n;
      put(v, s * (n - 3));
      for (const f of atFaces[v]) faceSum(f, s / n);
      for (const e of atEdges[v]) { put(v, s / atEdges[v].length); put(other(e, v), s / atEdges[v].length); }
      if (creased.length === 2) { put(v, hard * 0.75); put(other(creased[0], v), hard * 0.125); put(other(creased[1], v), hard * 0.125); } else put(v, hard);
    }
    end();
    child.push(F + E + v);
  }
  const next = [];
  faces.forEach((face, f) => { const n = face.length; for (let i = 0; i < n; i++) next.push([F + E + face[i], F + edge(face[i], face[(i + 1) % n], -1), f, F + edge(face[(i + n - 1) % n], face[i], -1)]); });
  const nextLoose = loose.flatMap(([a, b]) => { const m = F + edge(a, b, -1); return [[F + E + a, m], [m, F + E + b]]; });
  const nextCreases = {};
  for (let e = 0; e < E; e++) { const c = crease[e] >= 1 ? 1 : crease[e] - 0.25; if (c > 0) for (const v of [ends[e * 2], ends[e * 2 + 1]]) nextCreases[edgeKey(F + E + v, F + e)] = c; }
  return { faces: next, count: row, loose: nextLoose, creases: nextCreases, start, index: Int32Array.from(index), weight: Float64Array.from(weight), first: F + E, F, E, ends };
}

/** What a level's own frames need: its triangles as a flat list, and one neighbour for each vertex to set the tangent by. */
function frameOf(faces, count, loose) {
  const tris = [];
  const beside = new Int32Array(count).fill(-1);
  for (const face of faces) {
    for (let i = 1; i < face.length - 1; i++) tris.push(face[0], face[i], face[i + 1]);
    for (let i = 0; i < face.length; i++) if (beside[face[i]] < 0) beside[face[i]] = face[(i + 1) % face.length];
  }
  for (const [a, b] of loose) { if (beside[a] < 0) beside[a] = b; if (beside[b] < 0) beside[b] = a; }
  return { tris: Int32Array.from(tris), beside };
}

const known = new Map(); // the last few bases' steps: working them out takes longer than using them
function hashOf(base) {
  let [a, b] = [2166136261, 5381];
  const add = (x) => { a = Math.imul(a ^ x, 16777619); b = (Math.imul(b, 33) + x) | 0; };
  for (const face of base.faces) { add(face.length); for (const v of face) add(v); }
  for (const [p, q] of base.loose ?? []) { add(p); add(~q); }
  for (const [k, v] of Object.entries(base.marks?.crease ?? {})) { for (let i = 0; i < k.length; i++) add(k.charCodeAt(i)); add(Math.round(v * 1e6)); }
  return `${base.verts.length}|${base.faces.length}|${a >>> 0}|${b >>> 0}`;
}

/** The steps from the base to a level: steps[k] goes from level k to k + 1, frames[k] belongs to level k. */
export function multiresSteps(base, levels) {
  const key = hashOf(base);
  let held = known.get(key);
  if (held) known.delete(key);
  else held = { steps: [], frames: [frameOf(base.faces, base.verts.length, base.loose ?? [])], top: { faces: base.faces.map((f) => [...f]), count: base.verts.length, loose: (base.loose ?? []).map((e) => [...e]), creases: { ...(base.marks?.crease ?? {}) } } };
  known.set(key, held);
  if (known.size > 6) known.delete(known.keys().next().value);
  while (held.steps.length < levels) {
    const step = stepOf(held.top.faces, held.top.count, held.top.loose, held.top.creases);
    held.steps.push(step);
    held.top = step;
    held.frames.push(frameOf(step.faces, step.count, step.loose));
  }
  return held;
}

function refine(step, p) {
  const out = new Float64Array(step.count * 3);
  const { start, index, weight } = step;
  for (let v = 0; v < step.count; v++) {
    let x = 0, y = 0, z = 0;
    for (let i = start[v]; i < start[v + 1]; i++) { const o = index[i] * 3; const w = weight[i]; x += p[o] * w; y += p[o + 1] * w; z += p[o + 2] * w; }
    out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z;
  }
  return out;
}

/** Tangent, other tangent and normal of each vertex: nine numbers each. */
function frames({ tris, beside }, p) {
  const n = beside.length;
  const out = new Float64Array(n * 9);
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) { const o = tris[t + k] * 9 + 6; out[o] += x; out[o + 1] += y; out[o + 2] += z; }
  }
  for (let v = 0; v < n; v++) {
    const o = v * 9;
    let nx = out[o + 6], ny = out[o + 7], nz = out[o + 8];
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l > 1e-30) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 0; nz = 1; }
    const w = beside[v] * 3;
    let tx = 1, ty = 0, tz = 0;
    if (w >= 0) { tx = p[w] - p[v * 3]; ty = p[w + 1] - p[v * 3 + 1]; tz = p[w + 2] - p[v * 3 + 2]; }
    let d = tx * nx + ty * ny + tz * nz;
    let x = tx - nx * d, y = ty - ny * d, z = tz - nz * d;
    let s = Math.sqrt(x * x + y * y + z * z);
    if (!(s > 1e-12 * (Math.abs(tx) + Math.abs(ty) + Math.abs(tz)) && s > 1e-30)) {
      [tx, ty, tz] = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      d = tx * nx + ty * ny + tz * nz;
      x = tx - nx * d; y = ty - ny * d; z = tz - nz * d;
      s = Math.sqrt(x * x + y * y + z * z);
    }
    x /= s; y /= s; z /= s;
    out[o] = x; out[o + 1] = y; out[o + 2] = z;
    out[o + 3] = ny * z - nz * y; out[o + 4] = nz * x - nx * z; out[o + 5] = nx * y - ny * x;
    out[o + 6] = nx; out[o + 7] = ny; out[o + 8] = nz;
  }
  return out;
}

const addDetail = (frame, under, d) => {
  if (!d || d.length !== under.length) return under;
  const f = frames(frame, under);
  const out = new Float64Array(under.length);
  for (let v = 0, o = 0, q = 0; v < under.length; v += 3, o += 9) {
    q = v;
    const a = d[v], b = d[v + 1], c = d[v + 2];
    for (let k = 0; k < 3; k++) out[q + k] = under[q + k] + f[o + k] * a + f[o + 3 + k] * b + f[o + 6 + k] * c;
  }
  return out;
};

/** The detail that takes one shape to another, rounded to a ten millionth of the size: enough for anything, and short to save. */
function detailBetween(frame, under, over, unit) {
  const f = frames(frame, under);
  const out = new Array(under.length);
  let some = false;
  for (let v = 0, o = 0; v < under.length; v += 3, o += 9) {
    const x = over[v] - under[v], y = over[v + 1] - under[v + 1], z = over[v + 2] - under[v + 2];
    for (let k = 0; k < 3; k++) {
      const d = Math.round((f[o + k * 3] * x + f[o + k * 3 + 1] * y + f[o + k * 3 + 2] * z) * unit) / unit;
      out[v + k] = d || 0;
      if (d) some = true;
    }
  }
  return some ? out : null;
}

const flat = (verts) => { const p = new Float64Array(verts.length * 3); for (let i = 0; i < verts.length; i++) { p[i * 3] = verts[i][0]; p[i * 3 + 1] = verts[i][1]; p[i * 3 + 2] = verts[i][2]; } return p; };
const points = (p) => { const out = new Array(p.length / 3); for (let i = 0; i < out.length; i++) out[i] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]; return out; };
/** The vertices of a level that come from the one below are its last ones, in the same order. */
const below = (step, p) => p.slice(step.first * 3);

/** Puts a new shape at a level; the levels below move as their vertices did there. */
function moveDown(steps, shapes, level, shape) {
  let move = shape.map((x, i) => x - shapes[level][i]);
  shapes[level] = shape;
  for (let k = level; k > 0; k--) { move = below(steps[k - 1], move); shapes[k - 1] = shapes[k - 1].map((x, i) => x + move[i]); }
}

const hasLegacy = (mod, steps, total) => !mod.detail && mod.disp?.length > 0 && mod.disp.length === (total ? steps[total - 1].count : mod.disp.length);

/** The shape of every level up to `last`, as flat positions. */
export function multiresShapes(base, mod, last = multiresTotal(mod)) {
  const total = multiresTotal(mod);
  const held = multiresSteps(base, total);
  const { steps } = held;
  if (hasLegacy(mod, steps, total)) {
    const out = [flat(base.verts)];
    for (let k = 0; k < total; k++) out.push(refine(steps[k], out[k]));
    moveDown(steps, out, total, out[total].map((x, i) => x + (mod.disp[(i / 3) | 0][i % 3] ?? 0)));
    return out.slice(0, last + 1);
  }
  const detail = mod.detail ?? [];
  const out = [addDetail(held.frames[0], flat(base.verts), detail[0])];
  for (let k = 1; k <= last; k++) out.push(addDetail(held.frames[k], refine(steps[k - 1], out[k - 1]), detail[k]));
  return out;
}

/** Writes the shapes of the levels up to one back as detail. */
function store(base, mod, shapes, upTo) {
  const { steps, frames: own } = multiresSteps(base, multiresTotal(mod));
  let size = 1e-12;
  for (const x of shapes[upTo]) if (Math.abs(x) > size) size = Math.abs(x);
  const unit = 10 ** (7 - Math.ceil(Math.log10(size)));
  const detail = Array.from({ length: multiresTotal(mod) + 1 }, (_, k) => mod.detail?.[k] ?? null);
  let under = flat(base.verts);
  for (let k = 0; k <= upTo; k++) {
    if (k) under = refine(steps[k - 1], under);
    detail[k] = detailBetween(own[k], under, shapes[k], unit);
    under = addDetail(own[k], under, detail[k]);
  }
  mod.detail = detail;
  delete mod.disp;
}

/** Old files' offsets become detail, level by level. */
function modernize(base, mod) {
  if (mod.detail || !mod.disp) return;
  const total = multiresTotal(mod);
  if (!hasLegacy(mod, multiresSteps(base, total).steps, total)) { delete mod.disp; return; }
  store(base, mod, multiresShapes(base, mod), total);
}

/** Gives one level a shape. The levels below move as it did; those above keep their detail and follow. */
export function multiresReshape(base, mod, level, verts) {
  modernize(base, mod);
  const { steps } = multiresSteps(base, multiresTotal(mod));
  const shapes = multiresShapes(base, mod, level);
  moveDown(steps, shapes, level, verts instanceof Float64Array ? verts : flat(verts));
  store(base, mod, shapes, level);
}

export function multiresLevels(base, levels, subdivide) {
  const meshes = [base];
  for (let i = 0; i < levels; i++) meshes.push(subdivide(meshes[i]));
  return meshes;
}

/** Where a vertex of one level is found one level up: subdivision puts face points, then edge points, then the old vertices. */
export const vertexOneLevelUp = (mesh, i) => mesh.faces.length + edgeMap(mesh).size + i;

/** The mesh at the level that is shown. `subdivide` carries UVs, materials and marks. */
export function multiresEvaluate(base, mod, subdivide, use = 'VIEW') {
  const shown = multiresLevel(mod, use);
  const out = cloneMesh(multiresLevels(base, shown, subdivide)[shown]);
  const sculpted = mod.detail?.some(Boolean) || mod.disp?.length;
  if (sculpted) out.verts = points(multiresShapes(base, mod, shown)[shown]);
  const mask = levelMask(base, mod, shown);
  if (mask && use === 'SCULPT') out.mask = mask;
  return out;
}

// ─────────────── the mask

function levelMask(base, mod, level) {
  const total = multiresTotal(mod);
  const { steps } = multiresSteps(base, total);
  if (!mod.mask || mod.mask.length !== (total ? steps[total - 1].count : base.verts.length)) return null;
  let m = mod.mask;
  for (let k = total; k > level; k--) m = m.slice(steps[k - 1].first);
  return [...m];
}

function storeMask(base, mod, level, mask) {
  const total = multiresTotal(mod);
  const { steps } = multiresSteps(base, total);
  let m = Float64Array.from({ length: level ? steps[level - 1].count : base.verts.length }, (_, i) => mask[i] ?? 0);
  for (let k = level; k < total; k++) {
    const { start, index, weight, count } = steps[k];
    const next = new Float64Array(count);
    for (let v = 0; v < count; v++) for (let i = start[v]; i < start[v + 1]; i++) next[v] += m[index[i]] * weight[i];
    m = next;
  }
  mod.mask = Array.from(m, (x) => Math.round(Math.max(0, Math.min(1, x)) * 1000) / 1000);
  if (!mod.mask.some(Boolean)) delete mod.mask;
}

// ─────────────── working on levels

/** Runs a brush on a level (the sculpt level) and keeps the result. `brush(mesh)` changes the mesh it gets: verts, faces, mask. */
export function multiresSculpt(base, mod, subdivide, brush, level = multiresLevel(mod, 'SCULPT')) {
  const total = multiresTotal(mod);
  const held = multiresSteps(base, total);
  const shape = multiresShapes(base, mod, level)[level];
  const faces = level ? held.steps[level - 1].faces : base.faces;
  const working = createMesh(points(shape), faces);
  const mask = levelMask(base, mod, level);
  if (mask) working.mask = mask;
  const before = mask ? [...mask] : null;
  const result = brush(working);
  if (working.mask && (!before || working.mask.some((x, i) => (x ?? 0) !== (before[i] ?? 0)))) storeMask(base, mod, level, working.mask);
  const now = flat(working.verts);
  if (now.some((x, i) => x !== shape[i])) multiresReshape(base, mod, level, now);
  else modernize(base, mod);
  return result;
}

/**
 * One more level, keeping the shape: 'CATMULL_CLARK' smooths the top level as it goes up, 'SIMPLE' only divides its faces.
 */
export function multiresAddLevel(base, mod, subdivide, mode = 'CATMULL_CLARK') {
  void subdivide;
  const total = multiresTotal(mod);
  if (total >= MAX_LEVELS) return false;
  modernize(base, mod);
  const shapes = mode === 'SIMPLE' ? multiresShapes(base, mod) : null;
  const top = shapes?.[total];
  const mask = mod.mask;
  mod.total = total + 1;
  mod.levels = total + 1;
  if (mod.sculptLevels != null) mod.sculptLevels = total + 1;
  if (mod.renderLevels != null) mod.renderLevels = total + 1;
  if (mod.detail) { mod.detail.length = total + 1; mod.detail.push(null); }
  if (mask) storeMask(base, mod, total, mask);
  if (top) {
    const step = multiresSteps(base, total + 1).steps[total];
    const faces = total ? multiresSteps(base, total).steps[total - 1].faces : base.faces;
    const p = new Float64Array(step.count * 3);
    faces.forEach((face, f) => { for (const v of face) for (let k = 0; k < 3; k++) p[f * 3 + k] += top[v * 3 + k] / face.length; });
    for (let e = 0; e < step.E; e++) for (let k = 0; k < 3; k++) p[(step.F + e) * 3 + k] = (top[step.ends[e * 2] * 3 + k] + top[step.ends[e * 2 + 1] * 3 + k]) / 2;
    p.set(top, step.first * 3);
    store(base, mod, [...shapes, p], total + 1);
  }
  return true;
}

/** Throws away the levels above one. */
export function multiresDeleteHigher(base, mod, level = multiresLevel(mod, 'SCULPT')) {
  if (level >= multiresTotal(mod)) return false;
  modernize(base, mod);
  const mask = levelMask(base, mod, level);
  mod.total = level;
  if (mod.detail) mod.detail.length = Math.min(mod.detail.length, level + 1);
  if (mask) mod.mask = mask; else delete mod.mask;
  for (const key of ['levels', 'sculptLevels', 'renderLevels']) if (mod[key] != null) mod[key] = Math.min(mod[key], level);
  return true;
}

/** Moves the base mesh itself to the sculpted shape. What is seen at the levels above does not change. */
export function multiresApplyBase(base, mod) {
  const total = multiresTotal(mod);
  const shapes = multiresShapes(base, mod);
  const old = base.verts;
  base.verts = points(shapes[0]);
  for (const key of base.shapeKeys ?? []) key.verts = key.verts.map((v, i) => v.map((x, k) => x + base.verts[i][k] - old[i][k]));
  store(base, mod, shapes, total);
  if (mod.detail) mod.detail[0] = null;
}

/** Takes the shape of another mesh made of the same vertices, at whichever level has that many. Returns the level, or −1. */
export function multiresReshapeFrom(base, mod, mesh) {
  const total = multiresTotal(mod);
  const { steps } = multiresSteps(base, total);
  for (let k = total; k >= 0; k--) if ((k ? steps[k - 1].count : base.verts.length) === mesh.verts.length) { multiresReshape(base, mod, k, mesh.verts); return k; }
  return -1;
}

// ─────────────── finding the levels of a mesh that was subdivided before

/**
 * Takes one subdivision back: the coarser mesh whose subdivision this is, or null. In such a mesh every face is a quad made of an
 * old vertex, an edge point, a face point and another edge point. Returns { mesh, order }: order[i] is where vertex i of the
 * coarser mesh's subdivision was.
 */
export function undoSubdivision(mesh) {
  const { faces, verts } = mesh;
  if (!faces.length || mesh.loose?.length || faces.some((f) => f.length !== 4)) return null;
  const edges = new Map();
  const key = (a, b) => (a < b ? a * 67108864 + b : b * 67108864 + a);
  const around = new Int32Array(verts.length);
  const border = new Uint8Array(verts.length);
  for (let f = 0; f < faces.length; f++) for (let i = 0; i < 4; i++) { const k = key(faces[f][i], faces[f][(i + 1) % 4]); const l = edges.get(k); if (l) l.push(f); else edges.set(k, [f]); around[faces[f][i]]++; }
  for (const [k, l] of edges) { if (l.length > 2) return null; if (l.length === 1) { border[Math.floor(k / 67108864)] = 1; border[k % 67108864] = 1; } }
  const OLD = 1;
  const EDGE = 2;
  const FACE = 3;
  const kind = new Uint8Array(verts.length);
  const good = (v, what) => (what === EDGE ? around[v] === (border[v] ? 2 : 4) : what === FACE ? !border[v] && around[v] >= 3 : true);
  const seen = new Uint8Array(faces.length);
  for (let seed = 0; seed < faces.length; seed++) {
    if (seen[seed]) continue;
    let found = false;
    for (let turn = 0; turn < 4 && !found; turn++) {
      const marked = [];
      const visited = [seed];
      const queue = [[seed, turn]];
      seen[seed] = 1;
      found = true;
      const set = (v, what) => { if (kind[v]) return kind[v] === what; if (!good(v, what)) return false; kind[v] = what; marked.push(v); return true; };
      while (queue.length && found) {
        const [f, at] = queue.pop();
        const face = faces[f];
        if (![OLD, EDGE, FACE, EDGE].every((what, i) => set(face[(at + i) % 4], what))) { found = false; break; }
        for (let i = 0; i < 4; i++) for (const g of edges.get(key(face[i], face[(i + 1) % 4]))) {
          if (seen[g]) continue;
          seen[g] = 1;
          visited.push(g);
          const old = [face[i], face[(i + 1) % 4]].find((v) => kind[v] === OLD);
          const start = old !== undefined ? faces[g].indexOf(old) : (faces[g].indexOf([face[i], face[(i + 1) % 4]].find((v) => kind[v] === FACE)) + 2) % 4;
          queue.push([g, start]);
        }
      }
      if (!found) { for (const v of marked) kind[v] = 0; for (const f of visited) seen[f] = 0; }
    }
    if (!found) return null;
  }
  // Each face point's quads, in turn, give the old face.
  const number = new Int32Array(verts.length).fill(-1);
  const coarse = createMesh([], [], { smooth: mesh.smooth });
  const old = [];
  for (let v = 0; v < verts.length; v++) if (kind[v] === OLD) { number[v] = old.length; old.push(v); coarse.verts.push([...verts[v]]); }
  const quads = new Map();
  faces.forEach((face, f) => { const c = face.find((v) => kind[v] === FACE); const l = quads.get(c); if (l) l.push(f); else quads.set(c, [f]); });
  const facePoint = [];
  const edgePoint = new Map();
  if (mesh.uvs) coarse.uvs = [];
  if (mesh.faceMat) coarse.faceMat = [];
  for (const [c, list] of quads) {
    const next = new Map(list.map((f) => { const i = faces[f].indexOf(c); return [faces[f][(i + 1) % 4], f]; })); // by the edge point after the face point
    const loop = [];
    const uv = [];
    let f = list[0];
    for (let guard = 0; guard < list.length; guard++) {
      const i = faces[f].indexOf(c);
      // c, edge point a, old vertex, edge point b: the next old vertex shares edge point b, which comes after c there.
      const v = faces[f][(i + 2) % 4];
      loop.push(number[v]);
      uv.push(mesh.uvs?.[f]?.[(i + 2) % 4] ?? null);
      const b = faces[f][(i + 3) % 4];
      const g = next.get(b);
      if (g === undefined) return null;
      edgePoint.set(key(number[v], number[faces[g][(faces[g].indexOf(c) + 2) % 4]]), b);
      f = g;
    }
    if (f !== list[0] || loop.length < 3) return null;
    coarse.faces.push(loop);
    facePoint.push(c);
    coarse.uvs?.push(uv.every(Boolean) ? uv.map((t) => [...t]) : null);
    coarse.faceMat?.push(mesh.faceMat[list[0]] ?? 0);
  }
  const order = [...facePoint];
  for (const e of edgeMap(coarse).values()) { const p = edgePoint.get(key(e.a, e.b)); if (p === undefined) return null; order.push(p); }
  order.push(...old);
  if (order.length !== verts.length) return null;
  // What the kept vertices carry.
  if (mesh.colors) coarse.colors = old.map((v) => [...mesh.colors[v]]);
  coarse.vgroups = (mesh.vgroups ?? []).map((g) => ({ ...g, w: Object.fromEntries(old.map((v, i) => [i, g.w[v]]).filter(([, w]) => w != null)) }));
  coarse.shapeKeys = (mesh.shapeKeys ?? []).map((k) => ({ ...k, verts: old.map((v) => [...k.verts[v]]) }));
  for (const which of Object.keys(mesh.marks ?? {})) for (const [k, e] of edgePoint) {
    const [a, b] = [Math.floor(k / 67108864), k % 67108864];
    const value = mesh.marks[which][edgeKey(old[a], e)] ?? mesh.marks[which][edgeKey(old[b], e)];
    if (value) ((coarse.marks ??= {})[which] ??= {})[edgeKey(a, b)] = which === 'crease' ? Math.min(1, value >= 1 ? 1 : value + 0.25) : value;
  }
  return { mesh: coarse, order };
}

/** The positions whose subdivision comes closest to these: least squares by conjugate gradients, from a first guess. */
function fitBelow(step, target, guess) {
  const { start, index, weight, count } = step;
  const x = Float64Array.from(guess);
  const apply = (p) => refine(step, p);
  const back = (r) => {
    const out = new Float64Array(x.length);
    for (let v = 0; v < count; v++) for (let i = start[v]; i < start[v + 1]; i++) for (let k = 0; k < 3; k++) out[index[i] * 3 + k] += r[v * 3 + k] * weight[i];
    return out;
  };
  const dot = (a) => { let s = 0; for (const q of a) s += q * q; return s; };
  const r = apply(x);
  for (let i = 0; i < r.length; i++) r[i] = target[i] - r[i];
  let s = back(r);
  let d = s.slice();
  let gamma = dot(s);
  const stop = gamma * 1e-26;
  for (let round = 0; round < 400 && gamma > stop && gamma > 1e-300; round++) {
    const q = apply(d);
    const a = gamma / dot(q);
    if (!Number.isFinite(a)) break;
    for (let i = 0; i < x.length; i++) x[i] += a * d[i];
    for (let i = 0; i < r.length; i++) r[i] -= a * q[i];
    s = back(r);
    const next = dot(s);
    const b = next / gamma;
    gamma = next;
    for (let i = 0; i < d.length; i++) d[i] = s[i] + b * d[i];
  }
  return x;
}

/**
 * Finds lower levels in the base mesh: one, or as many as there are. The shape at every level there was stays. Returns the new
 * base mesh (the old one is not changed) or null when the mesh is not a subdivided one; `mod` then has that many more levels.
 */
export function multiresRebuild(base, mod, all = true) {
  let result = null;
  let mesh = base;
  for (let round = 0; round < (all ? MAX_LEVELS : 1) && multiresTotal(mod) < MAX_LEVELS; round++) {
    const found = undoSubdivision(mesh);
    if (!found) break;
    const total = multiresTotal(mod);
    const shapes = multiresShapes(mesh, mod);
    const was = multiresSteps(mesh, total).steps;
    const levels = [mod.levels, mod.sculptLevels, mod.renderLevels];
    const next = { ...mod, total: total + 1, detail: null };
    delete next.disp;
    const now = multiresSteps(found.mesh, total + 1).steps;
    // The same vertices come in another order: each level's order follows from the one below.
    let { order } = found;
    const moved = [order];
    for (let k = 0; k < total; k++) {
      const [a, b] = [now[k + 1], was[k]];
      const oldFaces = k ? was[k - 1].faces : mesh.faces;
      const key = (p, q) => (p < q ? p * 67108864 + q : q * 67108864 + p);
      const edgeNo = new Map(Array.from({ length: b.E }, (_, e) => [key(b.ends[e * 2], b.ends[e * 2 + 1]), e]));
      const faceNo = new Map(oldFaces.map((face, f) => [[...face].sort((p, q) => p - q).join(), f]));
      const up = new Array(a.count);
      now[k].faces.forEach((face, f) => { up[f] = faceNo.get(face.map((v) => order[v]).sort((p, q) => p - q).join()); });
      for (let e = 0; e < a.E; e++) up[a.F + e] = b.F + edgeNo.get(key(order[a.ends[e * 2]], order[a.ends[e * 2 + 1]]));
      for (let v = 0; v < order.length; v++) up[a.first + v] = b.first + order[v];
      if (up.some((v) => !Number.isInteger(v))) return result;
      order = up;
      moved.push(order);
    }
    const all = [null, ...moved.map((list, k) => { const p = new Float64Array(list.length * 3); list.forEach((v, i) => { for (let c = 0; c < 3; c++) p[i * 3 + c] = shapes[k][v * 3 + c]; }); return p; })];
    all[0] = fitBelow(now[0], all[1], below(now[0], all[1]));
    const sampled = found.mesh.verts;
    found.mesh.verts = points(all[0]);
    for (const key of found.mesh.shapeKeys) key.verts = key.verts.map((v, i) => v.map((x, k) => x + found.mesh.verts[i][k] - sampled[i][k]));
    if (mod.mask) next.mask = order.map((v) => mod.mask[v] ?? 0);
    store(found.mesh, next, all, total + 1);
    Object.assign(mod, next);
    delete mod.disp;
    mod.levels = (levels[0] ?? total) + 1;
    if (levels[1] != null) mod.sculptLevels = levels[1] + 1;
    if (levels[2] != null) mod.renderLevels = levels[2] + 1;
    mesh = found.mesh;
    result = mesh;
  }
  return result;
}
