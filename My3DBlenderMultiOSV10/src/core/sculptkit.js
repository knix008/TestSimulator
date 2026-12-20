// What the sculpt operators work out on a whole surface: masks, face sets, hidden parts, filters, and how far things are from each
// other along it. `live` is a LiveMesh; the functions change it, and live.store() puts the result into the mesh.
import { borderFactor, cavityReader, islandsOf, uniqueSets } from './automask.js';
import { seeded } from './brushengine.js';
import { hsvToRgb, rgbToHsv } from './paintcolor.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, t) => a + (b - a) * t;

/** How often a smoothing pass has to run for it to show on a surface this fine. */
export const autoRounds = (live) => Math.floor(live.vertCount / 50000) + 1;
const maskOf = (live) => { live.maskChanged = true; return (live.mask ??= new Array(live.vertCount).fill(0)); };
const setsOf = (live) => { live.setsChanged = true; return (live.sets ??= new Int32Array(live.tri.length / 3).fill(1)); };
export function nextSet(live) {
  let most = 1;
  if (live.sets) for (let t = 0; t < live.triCount; t++) if (!live.triGone[t] && live.sets[t] > most) most = live.sets[t];
  return most + 1;
}

/** The mean of the neighbours; on a border only those on the border count when `keepEdge`, and a corner stays. Writes into `out`, false when there is none. */
export function meanAt(links, pos, v, out, keepEdge = true) {
  const { start, list, border } = links;
  const edge = keepEdge && border[v];
  let x = 0, y = 0, z = 0, n = 0;
  for (let i = start[v]; i < start[v + 1]; i++) { const w = list[i]; if (edge && !border[w]) continue; x += pos[w * 3]; y += pos[w * 3 + 1]; z += pos[w * 3 + 2]; n++; }
  if (!n || (edge && start[v + 1] - start[v] <= 2)) { out[0] = pos[v * 3]; out[1] = pos[v * 3 + 1]; out[2] = pos[v * 3 + 2]; return false; }
  out[0] = x / n; out[1] = y / n; out[2] = z / n;
  return true;
}

/** Normals as whole faces give them: each face counts by the angle it has at the vertex. */
export function cornerNormals(live) {
  const { tri, face, pos, triCount, triGone } = live;
  const sums = new Map();
  const one = (t) => { const [a, b, c] = [tri[t * 3] * 3, tri[t * 3 + 1] * 3, tri[t * 3 + 2] * 3]; const [ux, uy, uz, vx, vy, vz] = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2], pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]]; return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; };
  for (let t = 0; t < triCount; t++) { if (triGone[t]) continue; const n = one(t); const s = sums.get(face[t]); if (s) { s[0] += n[0]; s[1] += n[1]; s[2] += n[2]; } else sums.set(face[t], n); }
  for (const s of sums.values()) { const l = Math.hypot(s[0], s[1], s[2]) || 1; s[0] /= l; s[1] /= l; s[2] /= l; }
  const out = new Float32Array(live.vertCount * 3);
  for (let t = 0; t < triCount; t++) {
    if (triGone[t]) continue;
    const n = sums.get(face[t]);
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [tri[t * 3 + k] * 3, tri[t * 3 + ((k + 1) % 3)] * 3, tri[t * 3 + ((k + 2) % 3)] * 3];
      const [ux, uy, uz, vx, vy, vz] = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2], pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
      const angle = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (Math.sqrt((ux * ux + uy * uy + uz * uz) * (vx * vx + vy * vy + vz * vz)) || 1))));
      for (let i = 0; i < 3; i++) out[a + i] += n[i] * angle;
    }
  }
  for (let i = 0; i < out.length; i += 3) { const l = Math.hypot(out[i], out[i + 1], out[i + 2]); if (l) { out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; } else out[i + 2] = 1; }
  return out;
}

/** The way a border runs through one of its vertices: between the two it joins, each counting the same however far. Null when there are not two. */
export function borderWay(links, pos, v) {
  const { start, list, border } = links;
  const ends = [];
  for (let i = start[v]; i < start[v + 1]; i++) if (border[list[i]]) { const o = list[i] * 3; const d = [pos[o] - pos[v * 3], pos[o + 1] - pos[v * 3 + 1], pos[o + 2] - pos[v * 3 + 2]]; const l = Math.hypot(...d) || 1; ends.push(d.map((c) => c / l)); }
  if (ends.length !== 2) return null;
  const t = ends[0].map((c, k) => c - ends[1][k]);
  const l = Math.hypot(...t);
  return l ? t.map((c) => c / l) : null;
}

// ─────────────── masks

export const MASK_FILTERS = ['SMOOTH', 'SHARPEN', 'GROW', 'SHRINK', 'CONTRAST_INCREASE', 'CONTRAST_DECREASE'];

export function filterMask(live, type, rounds) {
  const { start, list } = live.links();
  const mask = maskOf(live);
  const n = live.vertCount;
  for (let r = 0; r < rounds; r++) {
    const was = Float64Array.from(mask);
    for (let v = 0; v < n; v++) {
      if (live.vertGone[v] || live.hideV[v]) continue;
      const m = was[v];
      if (type === 'CONTRAST_INCREASE') { mask[v] = clamp01((m - 0.05) / 0.9); continue; }
      if (type === 'CONTRAST_DECREASE') { mask[v] = clamp01((m + 0.05) * 1.1); continue; }
      let [sum, most, least, count] = [0, m, m, 0];
      for (let i = start[v]; i < start[v + 1]; i++) { const x = was[list[i]]; sum += x; count++; if (x > most) most = x; if (x < least) least = x; }
      if (type === 'GROW') mask[v] = most;
      else if (type === 'SHRINK') mask[v] = least;
      else if (count) mask[v] = clamp01((m + sum / count) / 2 + (type === 'SHARPEN' ? (m > 0.5 ? 0.05 : -0.05) : 0));
    }
  }
}

export const MASK_MIXES = ['MIX', 'MULTIPLY', 'DIVIDE', 'ADD', 'SUBTRACT'];
/** Lays new values over the mask. */
export function mixMask(live, valueOf, mode = 'MIX', factor = 1) {
  const mask = maskOf(live);
  for (let v = 0; v < live.vertCount; v++) {
    if (live.vertGone[v] || live.hideV[v]) continue;
    const [was, x] = [mask[v], valueOf(v)];
    const to = { MIX: x, MULTIPLY: was * x, DIVIDE: x > 1e-5 ? was / x : 0, ADD: was + x, SUBTRACT: was - x }[mode];
    mask[v] = clamp01(lerp(was, clamp01(to), factor));
  }
}

export function maskFromBoundary(live, { sets = false, steps = 1 }) {
  if (sets && !live.sets) return () => 0;
  const f = borderFactor(live, { sets, steps });
  return (v) => 1 - f(v);
}
export const maskFromCavity = (live, { factor = 0.5, blur = 2, curve = null, inverted = false }) => cavityReader(live, { normals: cornerNormals(live), factor, blur, curve, inverted });

/** One random value for each vertex, face set or loose part. */
export function randomMask(live, by, seed = 1) {
  const mask = maskOf(live);
  const random = seeded(seed * 613 + 7);
  if (by === 'RANDOM_PER_VERTEX') { for (let v = 0; v < live.vertCount; v++) { const r = random(); if (!live.hideV[v]) mask[v] = r; } return; }
  const of = new Map();
  const value = (k) => { if (!of.has(k)) of.set(k, random()); return of.get(k); };
  const part = by === 'RANDOM_PER_LOOSE_PART' ? islandsOf(live).id : setAtVerts(live);
  for (let v = 0; v < live.vertCount; v++) if (!live.vertGone[v] && !live.hideV[v]) mask[v] = value(part[v]);
}

/** The highest face set among the faces of each vertex. */
export function setAtVerts(live) {
  const out = new Int32Array(live.vertCount);
  for (let t = 0; t < live.triCount; t++) if (!live.triGone[t]) for (let k = 0; k < 3; k++) { const v = live.tri[t * 3 + k]; out[v] = Math.max(out[v], live.sets ? live.sets[t] : 1); }
  return out;
}

/** Masks what has the colour of one vertex, or with `contiguous` only what joins it. */
export function maskByColor(live, vertex, { threshold = 0.35, contiguous = false, invert = false, preserve = false } = {}) {
  const mask = maskOf(live);
  const colors = live.colors ?? [];
  const at = (v) => colors[v] ?? [1, 1, 1];
  const wanted = at(vertex);
  const fade = (v) => { const c = at(v); const d = Math.hypot(c[0] - wanted[0], c[1] - wanted[1], c[2] - wanted[2]); return d > threshold ? 0 : threshold < 1e-9 ? 1 : 1 - d / threshold; };
  const value = new Float64Array(live.vertCount);
  if (contiguous) {
    const { start, list } = live.links();
    const stack = [vertex];
    const seen = new Uint8Array(live.vertCount);
    seen[vertex] = 1;
    while (stack.length) { const v = stack.pop(); const f = fade(v); value[v] = f; if (!f) continue; for (let i = start[v]; i < start[v + 1]; i++) if (!seen[list[i]] && !live.hideV[list[i]]) { seen[list[i]] = 1; stack.push(list[i]); } }
  } else for (let v = 0; v < live.vertCount; v++) value[v] = fade(v);
  for (let v = 0; v < live.vertCount; v++) {
    if (live.vertGone[v] || live.hideV[v]) continue;
    const x = invert ? 1 - value[v] : value[v];
    mask[v] = preserve ? (invert ? Math.min(mask[v], x) : Math.max(mask[v], x)) : x;
  }
}

// ─────────────── face sets

export function fillSets(live, pick, set) { const sets = setsOf(live); for (let t = 0; t < live.triCount; t++) if (!live.triGone[t] && pick(t)) { sets[t] = set; live.dirty.add(t); } }
/** Triangles of whole faces that hold at least one vertex the test takes. */
export function trisTouching(live, test) {
  const faces = new Set();
  for (let t = 0; t < live.triCount; t++) if (!live.triGone[t] && [0, 1, 2].some((k) => test(live.tri[t * 3 + k]))) faces.add(live.face[t]);
  return (t) => faces.has(live.face[t]);
}

/** Gives every patch a set of its own: faces joined across edges that `joins(a, b, t, u)` lets through. Returns how many there are. */
export function floodSets(live, joins) {
  const sets = setsOf(live);
  const id = new Int32Array(live.triCount);
  let count = 0;
  for (let s = 0; s < live.triCount; s++) {
    if (id[s] || live.triGone[s] || live.hideT[s]) continue;
    id[s] = ++count;
    const stack = [s];
    while (stack.length) {
      const t = stack.pop();
      for (let k = 0; k < 3; k++) {
        const [a, b] = [live.tri[t * 3 + k], live.tri[t * 3 + ((k + 1) % 3)]];
        const inner = !live.real[t * 3 + k];
        for (const c of live.edgeTris(a, b)) { const u = (c / 3) | 0; if (id[u] || live.hideT[u]) continue; if (inner || joins(a, b, t, u)) { id[u] = count; stack.push(u); } }
      }
    }
  }
  for (let t = 0; t < live.triCount; t++) if (id[t]) sets[t] = id[t];
  return count;
}

/** Faces of one set take in those that touch them, or give up those that touch others. */
export function growSet(live, set, grow = true, hidden = false) {
  const sets = setsOf(live);
  const skip = (t) => live.triGone[t] || (!hidden && live.hideT[t]);
  const inside = new Uint8Array(live.vertCount);
  const other = new Int32Array(live.vertCount);
  for (let t = 0; t < live.triCount; t++) if (!skip(t)) for (let k = 0; k < 3; k++) { const v = live.tri[t * 3 + k]; if (sets[t] === set) inside[v] = 1; else other[v] = Math.max(other[v], sets[t]); }
  if (grow) { const take = trisTouching(live, (v) => inside[v]); for (let t = 0; t < live.triCount; t++) if (!skip(t) && take(t)) sets[t] = set; return; }
  const to = new Map();
  for (let t = 0; t < live.triCount; t++) if (!skip(t) && sets[t] === set) for (let k = 0; k < 3; k++) { const o = other[live.tri[t * 3 + k]]; if (o) to.set(live.face[t], Math.max(to.get(live.face[t]) ?? 0, o)); }
  for (let t = 0; t < live.triCount; t++) if (!skip(t) && sets[t] === set && to.has(live.face[t])) sets[t] = to.get(live.face[t]);
}

/**
 * Lays the inside of a region as smoothly as its rim allows. `order` 1 carries on from where the rim is, 2 also from how the surface leans there.
 * `free(v)`: whether a vertex may move. Returns v → [x, y, z].
 */
export function fair(live, free, order = 1) {
  const { start, list } = live.links();
  const { pos, vertCount: n } = live;
  const ids = [];
  for (let v = 0; v < n; v++) if (!live.vertGone[v] && free(v)) ids.push(v);
  const weight = new Float64Array(n);
  if (order > 1) {
    for (let t = 0; t < live.triCount; t++) {
      if (live.triGone[t]) continue;
      const [a, b, c] = [0, 1, 2].map((k) => live.tri[t * 3 + k] * 3);
      const [ux, uy, uz, vx, vy, vz] = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2], pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
      const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      for (const v of [a, b, c]) weight[v / 3] += area;
    }
    for (let v = 0; v < n; v++) weight[v] = weight[v] > 1e-12 ? 1 / weight[v] : 1;
  }
  const spread = (x, out) => { for (let v = 0; v < n; v++) { let s = 0; for (let i = start[v]; i < start[v + 1]; i++) s += x[v] - x[list[i]]; out[v] = s; } };
  const [half, full] = [new Float64Array(n), new Float64Array(n)];
  const apply = (x) => { if (order === 1) { spread(x, full); return; } spread(x, half); for (let v = 0; v < n; v++) half[v] *= weight[v]; spread(half, full); };
  const result = new Map(ids.map((v) => [v, [0, 0, 0]]));
  for (let axis = 0; axis < 3; axis++) {
    // Conjugate gradients from where the surface is now.
    const x = new Float64Array(n);
    for (let v = 0; v < n; v++) x[v] = pos[v * 3 + axis];
    apply(x);
    const r = new Float64Array(n);
    let rr = 0;
    for (const v of ids) { r[v] = -full[v]; rr += r[v] * r[v]; }
    const p = r.slice();
    const goal = rr * 1e-16;
    for (let k = 0; k < Math.min(4000, ids.length * 4 + 50) && rr > goal && rr > 1e-28; k++) {
      apply(p);
      let pq = 0;
      for (const v of ids) pq += p[v] * full[v];
      if (!(pq > 0)) break;
      const a = rr / pq;
      let next = 0;
      for (const v of ids) { x[v] += a * p[v]; r[v] -= a * full[v]; next += r[v] * r[v]; }
      const b = next / rr;
      for (const v of ids) p[v] = r[v] + b * p[v];
      rr = next;
    }
    for (const v of ids) result.get(v)[axis] = x[v];
  }
  return result;
}
export function insideSet(live, set) { const unique = uniqueSets(live); const { border } = live.links(); return (v) => unique[v] === set && !border[v]; }

// ─────────────── hidden parts

/** Hides the vertices the test takes; a face goes with any of its corners. */
export function setHiddenVerts(live, hide) {
  for (let v = 0; v < live.vertCount; v++) live.hideV[v] = !live.vertGone[v] && hide(v) ? 1 : 0;
  const gone = trisTouching(live, (v) => live.hideV[v]);
  for (let t = 0; t < live.triCount; t++) live.hideT[t] = gone(t) ? 1 : 0;
  live.hideChanged = true;
}
/** Hides the faces the test takes; a vertex goes once no face of it shows. */
export function setHiddenTris(live, hide) {
  for (let t = 0; t < live.triCount; t++) live.hideT[t] = !live.triGone[t] && hide(t) ? 1 : 0;
  const shows = new Uint8Array(live.vertCount);
  const used = new Uint8Array(live.vertCount);
  for (let t = 0; t < live.triCount; t++) if (!live.triGone[t]) for (let k = 0; k < 3; k++) { used[live.tri[t * 3 + k]] = 1; if (!live.hideT[t]) shows[live.tri[t * 3 + k]] = 1; }
  for (let v = 0; v < live.vertCount; v++) live.hideV[v] = used[v] && !shows[v] ? 1 : 0;
  live.hideChanged = true;
}
/** What shows grows by a ring (what is hidden shrinks), or the other way round. */
export function growVisible(live, grow, rounds = 1) {
  const { start, list } = live.links();
  const wanted = grow ? 0 : 1;
  for (let r = 0; r < rounds; r++) {
    const was = live.hideV.slice();
    setHiddenVerts(live, (v) => { if (was[v] === wanted) return Boolean(wanted); for (let i = start[v]; i < start[v + 1]; i++) if (was[list[i]] === wanted) return Boolean(wanted); return !wanted; });
  }
}

// ─────────────── filters

export const MESH_FILTERS = ['SMOOTH', 'SCALE', 'INFLATE', 'SPHERE', 'RANDOM', 'RELAX', 'RELAX_FACE_SETS', 'SURFACE_SMOOTH', 'SHARPEN', 'ENHANCE_DETAILS', 'ERASE_DISPLACEMENT'];
const ONE_WAY = new Set(['RELAX', 'RELAX_FACE_SETS', 'SURFACE_SMOOTH', 'SHARPEN']);

/** Leaves out the axes that are off, in the space they are meant in: `basis` is three rows, or null for the object's own. */
export function alongAxes(d, free, basis) {
  if (free[0] && free[1] && free[2]) return d;
  if (!basis) return d.map((x, k) => (free[k] ? x : 0));
  const out = [0, 0, 0];
  basis.forEach((axis, k) => { if (!free[k]) return; const a = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]; for (let i = 0; i < 3; i++) out[i] += axis[i] * a; });
  return out;
}

/**
 * A filter over the whole surface, one step at a time: step(strength) goes on from where the last one left it. `auto(v)`: how much of it a vertex
 * takes. `limit`: the surface without its sculpted detail, for ERASE_DISPLACEMENT.
 */
export class MeshFilter {
  constructor(live, type, { axes = ['X', 'Y', 'Z'], basis = null, auto = null, shape = 0.5, current = 0.5, sharpSmooth = 0.35, intensify = 0, curvature = 0, limit = null, seed = 1 } = {}) {
    Object.assign(this, { live, type, basis, shape, current, sharpSmooth, intensify, limit });
    this.free = ['X', 'Y', 'Z'].map((k) => axes.includes(k));
    this.links = live.links();
    this.orig = live.pos.slice();
    this.normals = cornerNormals(live);
    this.random = seeded(seed * 101 + 5);
    this.steps = 0;
    const n = live.vertCount;
    this.factor = new Float32Array(n);
    for (let v = 0; v < n; v++) this.factor[v] = live.vertGone[v] || live.hideV[v] ? 0 : (live.mask ? 1 - (live.mask[v] ?? 0) : 1) * (auto ? auto(v) : 1);
    if (type === 'SURFACE_SMOOTH') this.lag = new Float64Array(n * 3);
    if (type === 'RELAX_FACE_SETS') this.unique = uniqueSets(live);
    if (type === 'SHARPEN' || type === 'ENHANCE_DETAILS') this.details(curvature);
  }

  /** Where each vertex lies from the mean of its neighbours, and how much that is next to the most there is. */
  details(rounds) {
    const { live, links, orig } = this;
    const { start, list } = links;
    const n = live.vertCount;
    const m = [0, 0, 0];
    this.detail = new Float64Array(n * 3);
    this.bend = new Float64Array(n);
    for (let v = 0; v < n; v++) { if (live.vertGone[v]) continue; meanAt(links, orig, v, m, false); let l = 0; for (let k = 0; k < 3; k++) { const d = m[k] - orig[v * 3 + k]; this.detail[v * 3 + k] = d; l += d * d; } this.bend[v] = Math.sqrt(l); }
    let most = 0;
    for (let v = 0; v < n; v++) if (this.bend[v] > most) most = this.bend[v];
    if (most > 0) for (let v = 0; v < n; v++) { const x = 1 - this.bend[v] / most; this.bend[v] = 1 - x * x; }
    for (let r = 0; r < rounds; r++) {
      const [bend, detail] = [this.bend.slice(), this.detail.slice()];
      for (let v = 0; v < n; v++) {
        const count = start[v + 1] - start[v];
        if (!count) continue;
        let s = 0;
        const d = [0, 0, 0];
        for (let i = start[v]; i < start[v + 1]; i++) { s += bend[list[i]]; for (let k = 0; k < 3; k++) d[k] += detail[list[i] * 3 + k]; }
        this.bend[v] = s / count;
        for (let k = 0; k < 3; k++) this.detail[v * 3 + k] = d[k] / count;
      }
    }
  }

  step(strength) {
    const { live, type, orig, normals, factor, links } = this;
    const { pos } = live;
    const n = live.vertCount;
    const out = new Float64Array(n * 3);
    const from = pos.slice();
    const m = [0, 0, 0];
    const around = [0, 0, 0];
    const round = this.steps++;
    const now = !type.startsWith('RELAX') ? null : round ? cornerNormals(live) : normals;
    if (type === 'SURFACE_SMOOTH') for (let v = 0; v < n; v++) { if (live.vertGone[v]) continue; meanAt(links, from, v, m, false); for (let k = 0; k < 3; k++) this.lag[v * 3 + k] = m[k] - (orig[v * 3 + k] * this.shape + from[v * 3 + k] * (1 - this.shape)); }
    for (let v = 0; v < n; v++) {
      let f = factor[v] * strength;
      if (ONE_WAY.has(type)) f = Math.max(0, Math.min(1, f));
      if (!f) continue;
      const o = v * 3;
      switch (type) {
        case 'SMOOTH': f = Math.max(-1, Math.min(1, f)); if (meanAt(links, from, v, m)) for (let k = 0; k < 3; k++) out[o + k] = (m[k] - from[o + k]) * f; break;
        case 'INFLATE': for (let k = 0; k < 3; k++) out[o + k] = normals[o + k] * f; break;
        case 'SCALE': for (let k = 0; k < 3; k++) out[o + k] = orig[o + k] * f; break;
        case 'SPHERE': { const l = Math.hypot(from[o], from[o + 1], from[o + 2]); if (l) for (let k = 0; k < 3; k++) out[o + k] = (from[o + k] / l - from[o + k]) * Math.min(1, Math.abs(f) / 2); break; }
        case 'RANDOM': { const r = (this.random() - 0.5) * f; for (let k = 0; k < 3; k++) out[o + k] = normals[o + k] * r; break; }
        case 'RELAX': case 'RELAX_FACE_SETS': {
          // Along the surface only. Face sets take turns: what lies within them first, then the lines between them.
          if (this.unique && (this.unique[v] !== 0) !== (round % 3 === 0)) break;
          if (!this.relaxed(v, from, m)) break;
          const [x, y, z] = [m[0] - from[o], m[1] - from[o + 1], m[2] - from[o + 2]];
          if (links.border[v]) { const t = borderWay(links, from, v); if (t) { const h = (x * t[0] + y * t[1] + z * t[2]) * f; for (let k = 0; k < 3; k++) out[o + k] = t[k] * h; } break; }
          const [nx, ny, nz] = [now[o], now[o + 1], now[o + 2]];
          const h = x * nx + y * ny + z * nz;
          out[o] = (x - nx * h) * f; out[o + 1] = (y - ny * h) * f; out[o + 2] = (z - nz * h) * f;
          break;
        }
        case 'SURFACE_SMOOTH':
          meanAt(links, from, v, m, false);
          meanAt(links, this.lag, v, around, false);
          for (let k = 0; k < 3; k++) out[o + k] = (m[k] - (this.lag[o + k] * this.current + around[k] * (1 - this.current)) - from[o + k]) * f;
          break;
        case 'SHARPEN': {
          const { start, list } = links;
          const { bend, detail } = this;
          const d = [0, 0, 0];
          const total = start[v + 1] - start[v];
          // Drawn toward the neighbours where the surface bends most.
          for (let i = start[v]; i < start[v + 1]; i++) { const w = list[i]; for (let k = 0; k < 3; k++) d[k] += (from[w * 3 + k] - from[o + k]) * bend[w]; }
          if (!total) break;
          meanAt(links, from, v, m, false);
          const s = this.sharpSmooth * bend[v] ** 2;
          for (let k = 0; k < 3; k++) out[o + k] = (d[k] * (1 - bend[v]) + (m[k] - from[o + k]) * s - this.intensify * bend[v] * detail[o + k]) * f;
          break;
        }
        case 'ENHANCE_DETAILS': for (let k = 0; k < 3; k++) out[o + k] = -this.detail[o + k] * Math.abs(f); break;
        case 'ERASE_DISPLACEMENT': if (this.limit) { f = Math.max(-1, Math.min(1, f)); for (let k = 0; k < 3; k++) out[o + k] = (this.limit[o + k] - from[o + k]) * f; } break;
        default:
      }
    }
    const moved = new Set();
    for (let v = 0; v < n; v++) {
      const o = v * 3;
      if (!out[o] && !out[o + 1] && !out[o + 2]) continue;
      const d = alongAxes([out[o], out[o + 1], out[o + 2]], this.free, this.basis);
      for (let k = 0; k < 3; k++) pos[o + k] += d[k];
      moved.add(v);
    }
    live.settle(moved);
    return moved.size;
  }

  relaxed(v, from, m) {
    const { links, unique } = this;
    if (!unique || unique[v] !== 0) return meanAt(links, from, v, m);
    const { start, list } = links;
    m.fill(0);
    let n = 0;
    for (let i = start[v]; i < start[v + 1]; i++) { const w = list[i]; if (unique[w] !== 0) continue; for (let k = 0; k < 3; k++) m[k] += from[w * 3 + k]; n++; }
    if (!n) return false;
    for (let k = 0; k < 3; k++) m[k] /= n;
    return true;
  }

  /** Back to where it began, to be taken from there with another strength. */
  reset() { putBack(this.live, this.orig); this.steps = 0; this.lag?.fill(0); }
}

export function putBack(live, orig) {
  const moved = new Set();
  for (let v = 0; v < live.vertCount; v++) { const o = v * 3; if (live.pos[o] !== orig[o] || live.pos[o + 1] !== orig[o + 1] || live.pos[o + 2] !== orig[o + 2]) { for (let k = 0; k < 3; k++) live.pos[o + k] = orig[o + k]; moved.add(v); } }
  live.settle(moved);
}

// ─────────────── colour filters

export const COLOR_FILTERS = ['FILL', 'HUE', 'SATURATION', 'VALUE', 'BRIGHTNESS', 'CONTRAST', 'SMOOTH', 'RED', 'GREEN', 'BLUE'];

/** One colour after a filter of strength `f`. `around`: the mean of the neighbours, `soft`: the colour where they were all smoothed beforehand. */
export function filteredColor(type, c, f, { fill = [1, 1, 1], around = c, soft = around } = {}) {
  const shift = (k) => c.map((x, i) => (k === 3 || k === i ? clamp01(x + f) : x));
  const hsv = (change) => { const q = rgbToHsv(c); change(q); return hsvToRgb(q).map(clamp01); };
  const mix = (to, t) => c.map((x, i) => x + (to[i] - x) * t);
  switch (type) {
    case 'FILL': return mix(fill, clamp01(f));
    case 'HUE': return hsv((q) => { q[0] = Math.abs(f) % 1; });
    case 'SATURATION': return hsv((q) => { q[1] = clamp01(q[1] * (1 + f)); });
    case 'VALUE': return hsv((q) => { q[2] = clamp01(q[2] + f); });
    case 'BRIGHTNESS': return shift(3);
    case 'CONTRAST': { const k = f >= 0 ? 1 / Math.max(1e-6, 1 - f) : Math.max(0, 1 + f); return c.map((x) => clamp01((x - 0.5) * k + 0.5)); }
    case 'SMOOTH': return f >= 0 ? mix(around, Math.min(1, f)) : mix(soft, Math.max(-1, f)).map(clamp01);
    case 'RED': return shift(0);
    case 'GREEN': return shift(1);
    case 'BLUE': return shift(2);
    default: return c;
  }
}

const meanColor = (live, colors, v) => {
  const { start, list } = live.links();
  const out = [0, 0, 0];
  const n = start[v + 1] - start[v];
  if (!n) return colors[v];
  for (let i = start[v]; i < start[v + 1]; i++) for (let k = 0; k < 3; k++) out[k] += (colors[list[i]] ?? WHITE)[k] / n;
  return out;
};
const WHITE = [1, 1, 1];

/** Colours of the whole surface through a filter, always from what they were at first. */
export class ColorFilter {
  constructor(live, type, { fill = [1, 1, 1], auto = null } = {}) {
    live.colors ??= new Array(live.vertCount).fill(WHITE);
    Object.assign(this, { live, type, fill });
    this.orig = live.colors.slice();
    this.factor = new Float32Array(live.vertCount);
    for (let v = 0; v < live.vertCount; v++) this.factor[v] = live.vertGone[v] || live.hideV[v] ? 0 : (live.mask ? 1 - (live.mask[v] ?? 0) : 1) * (auto ? auto(v) : 1);
    if (type === 'SMOOTH') { this.around = this.orig.map((c, v) => (live.vertGone[v] ? WHITE : meanColor(live, this.orig, v))); this.soft = this.orig.map((c, v) => { if (live.vertGone[v]) return WHITE; const far = meanColor(live, this.around, v); return c.map((x, k) => x * 0.75 + far[k] * 0.25); }); }
  }

  set(strength) {
    const { live, type, orig, factor, fill, around, soft } = this;
    for (let v = 0; v < live.vertCount; v++) {
      const c = orig[v] ?? WHITE;
      live.colors[v] = factor[v] ? filteredColor(type, c, factor[v] * strength, { fill, around: around?.[v], soft: soft?.[v] }) : c;
    }
    this.touch();
  }

  reset() { this.orig.forEach((c, v) => { this.live.colors[v] = c; }); this.touch(); }

  touch() { const { live } = this; live.colorsChanged = true; for (let t = 0; t < live.triCount; t++) if (!live.triGone[t]) live.dirty.add(t); }
}

// ─────────────── how far things are from each other along the surface

/**
 * Distances along the surface from some vertices, across triangles and not only along their edges. `limit`: how far to go. What cannot be reached is
 * Infinity.
 */
export function geodesic(live, seeds, limit = Infinity) {
  const { pos, tri, vertCount: n } = live;
  const { start, list } = live.links();
  const out = new Float64Array(n).fill(Infinity);
  const heapV = [];
  const heapD = [];
  const push = (v, d) => { let i = heapV.length; heapV.push(v); heapD.push(d); while (i) { const p = (i - 1) >> 1; if (heapD[p] <= d) break; heapV[i] = heapV[p]; heapD[i] = heapD[p]; i = p; } heapV[i] = v; heapD[i] = d; };
  const pop = () => {
    const top = [heapV[0], heapD[0]];
    const [v, d] = [heapV.pop(), heapD.pop()];
    const size = heapV.length;
    if (size) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= size) break; if (c + 1 < size && heapD[c + 1] < heapD[c]) c++; if (heapD[c] >= d) break; heapV[i] = heapV[c]; heapD[i] = heapD[c]; i = c; } heapV[i] = v; heapD[i] = d; }
    return top;
  };
  const far = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
  const lower = (v, d) => { if (d < out[v] - 1e-12) { out[v] = d; push(v, d); } };
  const done = new Uint8Array(n);
  for (const v of seeds) lower(v, 0);
  const ring = [...seeds];
  for (const v of ring) for (let i = start[v]; i < start[v + 1]; i++) lower(list[i], far(v, list[i]));
  // The triangle laid flat: a wave that came to two corners goes on straight to the third.
  const across = (a, b, c) => {
    const [da, db] = [out[a], out[b]];
    const ab = far(a, b);
    if (!(da < Infinity) || !(db < Infinity) || ab < 1e-12 || Math.abs(da - db) > ab) return Infinity;
    const sx = (da * da - db * db + ab * ab) / (2 * ab);
    const sy = -Math.sqrt(Math.max(0, da * da - sx * sx));
    const [ac, bc] = [far(a, c), far(b, c)];
    const cx = (ac * ac - bc * bc + ab * ab) / (2 * ab);
    const cy = Math.sqrt(Math.max(0, ac * ac - cx * cx));
    const x = sx + ((cx - sx) * -sy) / Math.max(1e-12, cy - sy);
    // Past either end of the edge the way goes over that corner.
    return x < -1e-9 * ab || x > ab * (1 + 1e-9) ? Math.min(da + ac, db + bc) : Math.hypot(cx - sx, cy - sy);
  };
  while (heapV.length) {
    const [v, d] = pop();
    if (done[v] || d > out[v]) continue;
    if (d > limit) break;
    done[v] = 1;
    for (let i = start[v]; i < start[v + 1]; i++) if (!done[list[i]]) lower(list[i], d + far(v, list[i]));
    for (const t of trisAt(live, v)) {
      const at = [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]].filter((w) => w !== v);
      for (const [b, c] of [at, [at[1], at[0]]]) if (done[b] && !done[c]) lower(c, across(v, b, c));
    }
  }
  return out;
}

/** How many edges away each vertex is; `diagonals`: across faces counts as one step too. */
export function hops(live, seeds, diagonals = false) {
  const { start, list } = live.links();
  const out = new Float64Array(live.vertCount).fill(Infinity);
  let ring = [...seeds];
  for (const v of ring) out[v] = 0;
  const faceVerts = diagonals ? vertsByFace(live) : null;
  for (let d = 1; ring.length; d++) {
    const next = [];
    const take = (w) => { if (out[w] === Infinity) { out[w] = d; next.push(w); } };
    for (const v of ring) { for (let i = start[v]; i < start[v + 1]; i++) take(list[i]); if (diagonals) for (const t of trisAt(live, v)) for (const w of faceVerts.get(live.face[t])) take(w); }
    ring = next;
  }
  return out;
}
function vertsByFace(live) { const out = new Map(); for (let t = 0; t < live.triCount; t++) if (!live.triGone[t]) { let s = out.get(live.face[t]); if (!s) out.set(live.face[t], s = new Set()); for (let k = 0; k < 3; k++) s.add(live.tri[t * 3 + k]); } return out; }

// ─────────────── growing from a point

export const EXPAND_FALLOFFS = ['GEODESIC', 'TOPOLOGY', 'TOPOLOGY_DIAGONALS', 'NORMALS', 'SPHERICAL', 'BOUNDARY_TOPOLOGY', 'BOUNDARY_FACE_SET', 'ACTIVE_FACE_SET'];
export const EXPAND_TARGETS = ['MASK', 'FACE_SETS', 'COLOR'];

/** The vertex at each mirrored place of one. */
export function mirroredVerts(live, vertex, mirrors) {
  const { pos } = live;
  const out = new Set([vertex]);
  for (const s of mirrors) {
    if (s.every((x) => x === 1)) continue;
    let [best, least] = [-1, Infinity];
    for (let v = 0; v < live.vertCount; v++) { if (live.vertGone[v]) continue; const d = (pos[v * 3] - pos[vertex * 3] * s[0]) ** 2 + (pos[v * 3 + 1] - pos[vertex * 3 + 1] * s[1]) ** 2 + (pos[v * 3 + 2] - pos[vertex * 3 + 2] * s[2]) ** 2; if (d < least) { least = d; best = v; } }
    if (best >= 0) out.add(best);
  }
  return [...out];
}

/** When the growing reaches each vertex: 0 where it starts, Infinity where it never comes. */
export function expandFalloff(live, type, vertex, { mirrors = [[1, 1, 1]], smooth = 2, set = null } = {}) {
  const seeds = mirroredVerts(live, vertex, mirrors);
  const { pos, normals, vertCount: n } = live;
  const { start, list, border } = live.links();
  const fromAll = (make) => { const out = new Float64Array(n).fill(Infinity); for (const s of seeds) { const one = make(s); for (let v = 0; v < n; v++) if (one[v] < out[v]) out[v] = one[v]; } return out; };
  switch (type) {
    case 'TOPOLOGY': return hops(live, seeds);
    case 'TOPOLOGY_DIAGONALS': return hops(live, seeds, true);
    case 'SPHERICAL': return fromAll((s) => Float64Array.from({ length: n }, (_, v) => (live.vertGone[v] ? Infinity : Math.hypot(pos[v * 3] - pos[s * 3], pos[v * 3 + 1] - pos[s * 3 + 1], pos[v * 3 + 2] - pos[s * 3 + 2]))));
    case 'NORMALS': {
      // Going out from the middle, what turns away from how it faced so far is reached later.
      const ring = hops(live, seeds);
      const order = [...ring.keys()].filter((v) => ring[v] < Infinity).sort((a, b) => ring[a] - ring[b]);
      let out = new Float64Array(n).fill(Infinity);
      const facing = new Float64Array(n * 3);
      for (const v of order) {
        if (!ring[v]) { out[v] = 0; for (let k = 0; k < 3; k++) facing[v * 3 + k] = normals[v * 3 + k]; continue; }
        let best = Infinity;
        let from = -1;
        for (let i = start[v]; i < start[v + 1]; i++) { const w = list[i]; if (ring[w] >= ring[v] || out[w] === Infinity) continue; const turn = out[w] + 1 - Math.max(-1, Math.min(1, facing[w * 3] * normals[v * 3] + facing[w * 3 + 1] * normals[v * 3 + 1] + facing[w * 3 + 2] * normals[v * 3 + 2])); if (turn < best) { best = turn; from = w; } }
        out[v] = best + 1e-6;
        const l = [0, 1, 2].map((k) => facing[from * 3 + k] * 0.75 + normals[v * 3 + k] * 0.25);
        const s = Math.hypot(...l) || 1;
        for (let k = 0; k < 3; k++) facing[v * 3 + k] = l[k] / s;
      }
      for (let r = 0; r < smooth; r++) { const was = out; out = was.slice(); for (const v of order) { let [sum, count] = [0, 0]; for (let i = start[v]; i < start[v + 1]; i++) if (was[list[i]] < Infinity) { sum += was[list[i]]; count++; } if (count) out[v] = sum / count; } }
      return out;
    }
    case 'BOUNDARY_TOPOLOGY': {
      // From the nearest open border of the surface inward.
      const ends = [];
      for (let v = 0; v < n; v++) if (border[v] && !live.vertGone[v]) ends.push(v);
      if (!ends.length) return hops(live, seeds);
      const ring = hops(live, seeds);
      const near = ends.reduce((a, b) => (ring[b] < ring[a] ? b : a), ends[0]);
      const loop = new Set([near]);
      const todo = [near];
      while (todo.length) { const v = todo.pop(); for (let i = start[v]; i < start[v + 1]; i++) if (border[list[i]] && !loop.has(list[i])) { loop.add(list[i]); todo.push(list[i]); } }
      return hops(live, loop);
    }
    case 'BOUNDARY_FACE_SET': case 'ACTIVE_FACE_SET': {
      const sets = new Set(set != null ? [set] : seeds.map((s) => setAtVerts(live)[s]));
      const [inside, other] = [new Uint8Array(n), new Uint8Array(n)];
      for (let t = 0; t < live.triCount; t++) if (!live.triGone[t]) for (let k = 0; k < 3; k++) (sets.has(live.sets ? live.sets[t] : 1) ? inside : other)[live.tri[t * 3 + k]] = 1;
      const rim = [];
      for (let v = 0; v < n; v++) if (inside[v] && (other[v] || (border[v] && type === 'BOUNDARY_FACE_SET'))) rim.push(v);
      if (type === 'BOUNDARY_FACE_SET') return hops(live, rim.length ? rim : seeds);
      const whole = [];
      for (let v = 0; v < n; v++) if (inside[v]) whole.push(v);
      return hops(live, whole.length ? whole : seeds);
    }
    default: return geodesic(live, seeds);
  }
}

/** How much each vertex belongs to what has grown to `reach`: 0 or 1, or a slope with `gradient`. `loops`: the growing comes in that many waves. */
export function expandValues(falloff, reach, { invert = false, gradient = false, loops = 1, most = null } = {}) {
  const top = most ?? falloff.reduce((m, x) => (x < Infinity && x > m ? x : m), 0);
  const wave = loops > 1 ? top / loops : 0;
  const out = new Float32Array(falloff.length);
  for (let v = 0; v < falloff.length; v++) {
    let d = falloff[v];
    let within = d <= reach;
    let end = reach;
    if (wave && d < Infinity) { d %= wave; end = reach % wave || wave; within = d <= end; }
    let x = within ? (gradient ? (end > 0 ? 1 - d / end : 1) : 1) : 0;
    if (invert) x = 1 - x;
    out[v] = x;
  }
  return out;
}
/** The same for faces: one belongs when all its corners do. */
export const wholeTris = (live, values) => { const not = trisTouching(live, (v) => values[v] < 0.5); return (t) => !not(t); };

/** The triangles at a vertex. */
export function trisAt(live, v) { const out = []; for (let c = live.head[v]; c >= 0; c = live.next[c]) out.push((c / 3) | 0); return out; }
