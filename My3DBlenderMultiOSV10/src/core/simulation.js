// Grid simulations, baked frame by frame: what smoke and fire (smoke.js), liquid (FLIP, here) and Dynamic Paint (dynpaint.js) share, and
// the volumes a renderer sees.
//
// Results are big arrays, so they live in `simCache`, outside the document: undo does not throw them away. cachestore.js puts
// them in a project's file and brings them back.
import { Vector3 } from 'three';
import { getMaterial, isVisible, setFrame, worldMatrix, evaluatedMesh } from './doc.js';
import { hasTrees, treeVolumes } from './gn/scene.js';
import { mediumFromTree, objectRecord, volumeTree } from './volumes.js';
import { boundingBox, v3 } from './mesh.js';
import { polygonizeField } from './metaball.js';
import { noise3 } from './noise.js';
import { shutterOffset, volumeRecord } from './volumeobj.js';
import { defaultFieldWeights, fieldsForce, prepareFields } from './fields.js';

export { bakeSmoke, createSmokeState, smokeFrames, smokeStep } from './smoke.js';
export { applyDynamicPaint, bakeDynamicPaint, dynamicPaintImages } from './dynpaint.js';

/** Results by name. What a file brought is opened when it is first asked for (`later`). */
class Results extends Map {
  late = new Map();
  later(key, open) { super.delete(key); this.late.set(key, open); }
  get(key) {
    if (this.late.has(key)) { const made = this.late.get(key)(); if (made) this.set(key, made); return made; }
    return super.get(key);
  }
  has(key) { return super.has(key) || this.late.has(key); }
  set(key, value) { this.late?.delete(key); return super.set(key, value); }
  delete(key) { const there = this.late.delete(key); return super.delete(key) || there; }
  clear() { this.late.clear(); super.clear(); }
  keys() { return [...super.keys(), ...this.late.keys()][Symbol.iterator](); }
}
export const simCache = new Results();
let version = 0;
export const simVersion = () => version;
export const simBaked = (obj) => simCache.get(obj.id) !== undefined;
export const simChanged = () => { version++; };
export function clearSimCache(id = null) {
  if (id) guideCache.delete(id); else guideCache.clear();
  if (id) { for (const key of [...simCache.keys()]) if (key === id || key.startsWith(`${id}/`)) simCache.delete(key); } else simCache.clear();
  version++;
}

// A smoke domain. `adaptive`: the box follows the smoke, `adaptiveMargin` cells around all that is thicker than `adaptiveThreshold`, and may leave the
// domain by `adaptiveGrow` cells; the cells stay as large as `res` makes them. `noise` carries a grid `noiseScale` times finer with small swirls.
export const defaultSmokeDomain = () => ({
  res: 32, buoyancy: 1.2, heat: 1, vorticity: 0.25, dissipation: 0.995, colour: [0.6, 0.6, 0.6], density: 8, anisotropy: 0, flame: [1, 0.45, 0.1], flameStrength: 12,
  timeScale: 1, borders: 'CLOSED', dissolve: false, dissolveSpeed: 25, dissolveLog: true,
  adaptive: false, adaptiveMargin: 4, adaptiveThreshold: 0.02, adaptiveGrow: 0,
  noise: false, noiseScale: 2, noiseStrength: 1, noisePosition: 1, noiseTime: 1, ...GUIDING, fieldWeights: null,
});
/** Guides: `guideAlpha` is how slowly the fluid follows, `guideBeta` how large the swirls are that it follows (cells), `guideFactor` multiplies the guide's speed. */
const GUIDING = { guiding: false, guideSource: 'EFFECTOR', guideParent: null, guideAlpha: 2, guideBeta: 5, guideFactor: 2 };
export const defaultSmokeFlow = () => ({ kind: 'SMOKE', amount: 1, temperature: 1, velocity: [0, 0, 0], start: 1, end: 100000, useVelocity: false, velocityFactor: 1, velocityNormal: 0 });
export const defaultLiquidDomain = () => ({ res: 24, flip: 0.97, particlesPerCell: 8, surfaceSmooth: 1, viscosity: 0, surfaceTension: 0, foam: false, foamThreshold: 1.5, foamRate: 60, foamLife: 1.5, foamSize: 0.15, adaptive: true, ...GUIDING, fieldWeights: defaultFieldWeights() });
export const defaultLiquidFlow = () => ({ kind: 'GEOMETRY', velocity: [0, 0, 0] });
/** An object whose movement steers the fluid of domains that take guides. */
export const defaultFluidGuide = () => ({ factor: 1, mode: 'OVERRIDE' });
export const GUIDE_MODES = ['OVERRIDE', 'MAXIMUM', 'AVERAGED'];
export const defaultDynamicPaint = (role = 'CANVAS') => (role === 'CANVAS'
  ? { role, surface: 'PAINT', fade: 0, spread: 0, wetness: 1, base: [1, 1, 1], displace: 0, waveSpeed: 0.4, waveDamping: 0.04, waveStrength: 0.3, imageSize: 256, imageRange: 1, imageMaps: { paint: true, wet: true, displace: true, wave: true } }
  : { role, source: 'VOLUME_DISTANCE', radius: 0.5, color: [1, 0.1, 0.1], strength: 1, falloff: 'LINEAR', ramp: [{ pos: 0, color: [1, 0.1, 0.1], alpha: 1 }, { pos: 1, color: [1, 0.1, 0.1], alpha: 0 }], system: 1, particleRadius: 0.2, particleSmooth: 0.05, particleSize: false, smudge: 0 });

export const worldVerts = (doc, obj, frame = doc.frame) => {
  const mesh = evaluatedMesh(doc, obj, { frame });
  const m = worldMatrix(doc, obj);
  const p = new Vector3();
  return mesh ? mesh.verts.map((v) => { p.set(v[0], v[1], v[2]).applyMatrix4(m); return [p.x, p.y, p.z]; }) : [];
};

/** The box of a liquid's domain: its own mesh's, not that of the liquid which stands in its place once baked. */
export const domainBox = (doc, obj) => boundingBox(worldVerts(doc, obj.fluid ? { ...obj, fluid: null } : obj));

/** The grid a domain gives: `res` cells on its longest side. */
export function domainGrid(doc, obj, res) {
  const box = boundingBox(worldVerts(doc, obj));
  const size = [0, 1, 2].map((k) => Math.max(1e-4, box.max[k] - box.min[k]));
  const cell = Math.max(...size) / res;
  const n = size.map((s) => Math.max(4, Math.round(s / cell)));
  return { min: box.min, max: box.max, n, cell: size.map((s, k) => s / n[k]) };
}

/**
 * Which grid cells a mesh fills: { min, cell, n } says where the cells are. Inside counts by crossings along each column, and the cells its
 * surface passes through count too, so that a thin sheet still blocks. With `motion` (a speed for each vertex; an empty list is at rest) the
 * answer is { mask, velocity }: how fast the thing moves in each of its cells.
 */
export function voxelize(doc, obj, grid, { motion = null } = {}) {
  const mesh = evaluatedMesh(doc, obj);
  const [nx, ny, nz] = grid.n;
  const out = new Uint8Array(nx * ny * nz);
  const velocity = motion ? new Float32Array(out.length * 3) : null;
  const answer = () => (motion ? { mask: out, velocity } : out);
  if (!mesh?.faces.length) return answer();
  const moving = motion?.length === mesh.verts.length;
  const touches = moving ? new Uint16Array(out.length) : null;
  const m = worldMatrix(doc, obj);
  const q = new Vector3();
  const verts = mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return [q.x, q.y, q.z]; });
  const columns = new Map();
  const mark = (p) => {
    const [i, j, k] = [0, 1, 2].map((a) => Math.floor((p[a] - grid.min[a]) / grid.cell[a]));
    if (!(i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz)) return -1;
    out[i + j * nx + k * nx * ny] = 1;
    return i + j * nx + k * nx * ny;
  };
  const speedAt = (f, t, b, c) => { const [p, q, r] = [motion[f[0]], motion[f[t]], motion[f[t + 1]]]; return [0, 1, 2].map((a) => p[a] * (1 - b - c) + q[a] * b + r[a] * c); };
  const step = Math.min(...grid.cell) * 0.5;
  for (const f of mesh.faces) for (let t = 1; t + 1 < f.length; t++) {
    const [a, b, c] = [verts[f[0]], verts[f[t]], verts[f[t + 1]]];
    // The surface: points over the triangle, closer than a cell.
    const longest = Math.max(v3.dist(a, b), v3.dist(b, c), v3.dist(c, a));
    const count = Math.max(1, Math.ceil(longest / step));
    for (let u = 0; u <= count; u++) for (let v = 0; v <= count - u; v++) {
      const [x, y] = [u / count, v / count];
      const at = mark(v3.add(a, v3.add(v3.mul(v3.sub(b, a), x), v3.mul(v3.sub(c, a), y))));
      if (moving && at >= 0 && touches[at] < 65535) { const s = speedAt(f, t, x, y); touches[at]++; for (let e = 0; e < 3; e++) velocity[at * 3 + e] += s[e]; }
    }
    // Crossings with the columns through cell centres under this triangle.
    const denominator = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(denominator) < 1e-12) continue;
    const [loI, hiI] = [Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - grid.min[0]) / grid.cell[0] - 0.5)), Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0], c[0]) - grid.min[0]) / grid.cell[0] - 0.5))];
    const [loJ, hiJ] = [Math.max(0, Math.floor((Math.min(a[1], b[1], c[1]) - grid.min[1]) / grid.cell[1] - 0.5)), Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1], c[1]) - grid.min[1]) / grid.cell[1] - 0.5))];
    for (let j = loJ; j <= hiJ; j++) for (let i = loI; i <= hiI; i++) {
      const [x, y] = [grid.min[0] + (i + 0.5) * grid.cell[0], grid.min[1] + (j + 0.5) * grid.cell[1]];
      const l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / denominator;
      const l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / denominator;
      const l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const z = l1 * a[2] + l2 * b[2] + l3 * c[2];
      const key = i + j * nx;
      if (!columns.has(key)) columns.set(key, []);
      columns.get(key).push(moving ? { z, s: speedAt(f, t, l2, l3) } : { z });
    }
  }
  for (const [key, list] of columns) {
    if (list.length < 2) continue;
    list.sort((p, r) => p.z - r.z);
    const [i, j] = [key % nx, Math.floor(key / nx)];
    for (let e = 0; e + 1 < list.length; e += 2) {
      const lo = Math.max(0, Math.ceil((list[e].z - grid.min[2]) / grid.cell[2] - 0.5));
      const hi = Math.min(nz - 1, Math.floor((list[e + 1].z - grid.min[2]) / grid.cell[2] - 0.5));
      for (let k = lo; k <= hi; k++) {
        const c = i + j * nx + k * nx * ny;
        out[c] = 1;
        // Inside, the speed runs from that of the near side to that of the far one.
        if (moving && !touches[c]) { const t = Math.max(0, Math.min(1, (grid.min[2] + (k + 0.5) * grid.cell[2] - list[e].z) / Math.max(1e-12, list[e + 1].z - list[e].z))); for (let a = 0; a < 3; a++) velocity[c * 3 + a] = list[e].s[a] * (1 - t) + list[e + 1].s[a] * t; }
      }
    }
  }
  if (moving) for (let c = 0; c < touches.length; c++) if (touches[c]) for (let a = 0; a < 3; a++) velocity[c * 3 + a] /= touches[c];
  return answer();
}

/**
 * Everything in the way of a simulation in this domain, frame after frame: at(frame, box) → { solid (mask), velocity (world units a second for
 * each cell, or null while nothing moves), moving }, or null when nothing is in the way. The mask is the same object until something changes.
 */
export function makeObstacles(doc, domain, grid) {
  const list = doc.objects.filter((o) => o.collision && o !== domain && o.type === 'MESH');
  const was = new Map();
  let last = null;
  return {
    at(frame, box = grid, lo = [0, 0, 0]) {
      if (!list.length) return null;
      const key = `${lo}|${box.n}|${list.map((o) => isVisible(doc, o))}`;
      const now = new Map(list.map((o) => [o, worldVerts(doc, o)]));
      const speeds = new Map();
      for (const [o, verts] of now) {
        const before = was.get(o);
        if (before?.length === verts.length && verts.some((p, i) => p[0] !== before[i][0] || p[1] !== before[i][1] || p[2] !== before[i][2])) speeds.set(o, verts.map((p, i) => v3.mul(v3.sub(p, before[i]), doc.fps)));
        was.set(o, verts);
      }
      if (last && last.key === key && !speeds.size && !last.moving) return last;
      const solid = new Uint8Array(box.n[0] * box.n[1] * box.n[2]);
      const velocity = speeds.size ? new Float32Array(solid.length * 3) : null;
      for (const o of list) {
        if (!isVisible(doc, o)) continue;
        const { mask, velocity: v } = voxelize(doc, o, box, { motion: speeds.get(o) ?? [] });
        for (let c = 0; c < solid.length; c++) if (mask[c]) { solid[c] = 1; if (velocity) for (let a = 0; a < 3; a++) velocity[c * 3 + a] = v[c * 3 + a]; }
      }
      last = { key, solid, velocity, moving: speeds.size > 0 };
      return last;
    },
  };
}

// ─────────────── the air of a baked domain, for fields and for guiding other domains

/** Is there anything that reads this domain's air: smoke blurred by its motion, a fluid-flow field, or another domain it guides? */
export const airNeeded = (doc, domain) => Boolean(domain.smoke && doc.render?.motionBlur?.enabled) || doc.objects.some((o) => (o.field?.kind === 'FLUIDFLOW' && o.field.source === domain.id) || (o !== domain && [o.smoke, o.fluid].some((s) => s?.guiding && s.guideSource === 'DOMAIN' && s.guideParent === domain.id)));

/** How the fluid of a baked domain moves at a point (world units a second), and how thick it is there (0…1); null outside it. */
export function airAt(id, frame, point) {
  const cache = simCache.get(id);
  const data = cache?.frames?.[Math.max(cache.start, Math.min(cache.end, Math.floor(frame)))];
  if (!data?.air) return null;
  const { n, min, cell, velocity } = data.air;
  const f = [0, 1, 2].map((k) => (point[k] - min[k]) / cell[k]);
  if (f.some((x, k) => x < 0 || x > n[k])) return null;
  const at = f.map((x, k) => Math.max(0, Math.min(n[k] - 1.0001, x - 0.5)));
  const b = at.map(Math.floor);
  const t = at.map((x, k) => x - b[k]);
  const out = [0, 0, 0];
  for (let g = 0; g < 8; g++) {
    const w = (g & 1 ? t[0] : 1 - t[0]) * (g & 2 ? t[1] : 1 - t[1]) * (g & 4 ? t[2] : 1 - t[2]);
    const c = b[0] + (g & 1) + (b[1] + ((g >> 1) & 1)) * n[0] + (b[2] + (g >> 2)) * n[0] * n[1];
    for (let a = 0; a < 3; a++) out[a] += velocity[c * 3 + a] * w;
  }
  let density = 1;
  if (data.density) { const i = [0, 1, 2].map((k) => Math.max(0, Math.min(data.n[k] - 1, Math.floor(((point[k] - min[k]) / (cell[k] * n[k])) * data.n[k])))); density = Math.min(1, data.density[i[0] + i[1] * data.n[0] + i[2] * data.n[0] * data.n[1]] / 170); } else if (data.air.filled) density = data.air.filled[Math.min(n[0] - 1, Math.floor(f[0])) + Math.min(n[1] - 1, Math.floor(f[1])) * n[0] + Math.min(n[2] - 1, Math.floor(f[2])) * n[0] * n[1]] ? 1 : 0;
  return { velocity: out, density };
}

/**
 * What steers a domain's fluid at a frame: { weight (0 or 1 for each cell), velocity (world units a second), share (of the difference made up in a
 * frame), blur }, or null. The guides are objects with `fluidGuide`, by how they move, or the air of another baked domain.
 */
export function guideOf(doc, domain, settings, box, frame) {
  const found = guideField(doc, domain, settings, box, frame);
  if (!found) return null;
  const reach = Math.max(0, Math.floor((settings.guideBeta ?? 5) / 2));
  return { ...found, share: 1 / (1 + Math.max(0, settings.guideAlpha ?? 2)), blur: (f) => blurWithin(f, found.weight, box.n, reach) };
}
/** Guides that were baked before the fluid: domain id → { n, start, end, frames: { [frame]: { weight, velocity } or null } }, over the whole domain. */
export const guideCache = new Results();
/** The guide of a frame, the baked one where there is one. `lo`: the cell at which a box that follows its smoke begins. */
export function guideAt(doc, domain, settings, box, frame, lo = [0, 0, 0]) {
  const baked = settings.guiding ? guideCache.get(domain.id) : null;
  if (!baked || !(frame in baked.frames)) return guideOf(doc, domain, settings, box, frame);
  const found = baked.frames[frame];
  if (!found) return null;
  const [nx, ny, nz] = box.n;
  let { weight, velocity } = found;
  if (lo.some(Boolean) || box.n.some((x, k) => x !== baked.n[k])) {
    weight = new Float32Array(nx * ny * nz); velocity = new Float32Array(nx * ny * nz * 3);
    for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
      const [x, y, z] = [i + lo[0], j + lo[1], k + lo[2]];
      if (x < 0 || y < 0 || z < 0 || x >= baked.n[0] || y >= baked.n[1] || z >= baked.n[2]) continue;
      const o = x + y * baked.n[0] + z * baked.n[0] * baked.n[1];
      weight[c] = found.weight[o];
      for (let a = 0; a < 3; a++) velocity[c * 3 + a] = found.velocity[o * 3 + a];
    }
  }
  const reach = Math.max(0, Math.floor((settings.guideBeta ?? 5) / 2));
  return { weight, velocity, share: 1 / (1 + Math.max(0, settings.guideAlpha ?? 2)), blur: (f) => blurWithin(f, weight, box.n, reach) };
}
/** How the guides move in each cell at a frame: { weight, velocity }, or null where nothing guides. */
export function guideField(doc, domain, settings, box, frame) {
  if (!settings.guiding) { guideWas.delete(domain); return null; }
  const [nx, ny, nz] = box.n;
  const size = nx * ny * nz;
  const weight = new Float32Array(size);
  const velocity = new Float32Array(size * 3);
  const factor = settings.guideFactor ?? 2;
  let any = false;
  if (settings.guideSource === 'DOMAIN') {
    if (!settings.guideParent || !simCache.get(settings.guideParent)) return null;
    for (let k = 0, c = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, c++) {
      const air = airAt(settings.guideParent, frame, [box.min[0] + (i + 0.5) * box.cell[0], box.min[1] + (j + 0.5) * box.cell[1], box.min[2] + (k + 0.5) * box.cell[2]]);
      if (!air) continue;
      any = true;
      weight[c] = 1;
      for (let a = 0; a < 3; a++) velocity[c * 3 + a] = air.velocity[a] * factor;
    }
  } else {
    const before = guideWas.get(domain) ?? new Map();
    const now = new Map();
    for (const o of doc.objects) {
      if (!o.fluidGuide || o === domain || !isVisible(doc, o)) continue;
      const verts = worldVerts(doc, o);
      now.set(o.id, verts);
      const old = before.get(o.id);
      const motion = verts.map((p, i) => (old?.length === verts.length ? v3.mul(v3.sub(p, old[i]), doc.fps * (o.fluidGuide.factor ?? 1) * factor) : [0, 0, 0]));
      const { mask, velocity: v } = voxelize(doc, o, box, { motion });
      for (let c = 0; c < size; c++) {
        if (!mask[c]) continue;
        any = true;
        const mode = weight[c] ? o.fluidGuide.mode : 'OVERRIDE';
        const faster = mode !== 'MAXIMUM' || Math.hypot(v[c * 3], v[c * 3 + 1], v[c * 3 + 2]) > Math.hypot(velocity[c * 3], velocity[c * 3 + 1], velocity[c * 3 + 2]);
        for (let a = 0; a < 3; a++) velocity[c * 3 + a] = mode === 'AVERAGED' ? (velocity[c * 3 + a] + v[c * 3 + a]) / 2 : faster ? v[c * 3 + a] : velocity[c * 3 + a];
        weight[c] = 1;
      }
    }
    guideWas.set(domain, now);
  }
  return any ? { weight, velocity } : null;
}
const guideWas = new WeakMap();
/** Forgets where a domain's guides were: every bake starts from rest. */
export const startGuides = (domain) => guideWas.delete(domain);

/** A mean over `reach` cells each way, over the cells that have weight only: an even difference stays as it is. */
function blurWithin(field, weight, [nx, ny, nz], reach) {
  if (!reach) return field;
  let [f, w] = [Float32Array.from(field, (x, c) => x * weight[c]), Float32Array.from(weight)];
  for (const [step, count, starts] of [[1, nx, [ny, nz, nx, nx * ny]], [nx, ny, [nx, nz, 1, nx * ny]], [nx * ny, nz, [nx, ny, 1, nx]]]) {
    const pass = (src) => {
      const out = new Float32Array(src.length);
      for (let q = 0; q < starts[1]; q++) for (let p = 0; p < starts[0]; p++) {
        const o = p * starts[2] + q * starts[3];
        let sum = 0;
        for (let i = 0; i < Math.min(count, reach); i++) sum += src[o + i * step];
        for (let i = 0; i < count; i++) { if (i + reach < count) sum += src[o + (i + reach) * step]; if (i - reach - 1 >= 0) sum -= src[o + (i - reach - 1) * step]; out[o + i * step] = sum; }
      }
      return out;
    };
    [f, w] = [pass(f), pass(w)];
  }
  return f.map((x, c) => (w[c] > 1e-6 ? x / w[c] : 0));
}

// ─────────────── volumes as the renderer sees them

/** A procedural density in a unit box, for Volume objects. Returns 0…1. */
export function proceduralDensity(data, x, y, z) {
  const kind = data.kind ?? 'CONSTANT';
  if (kind === 'CONSTANT') return 1;
  const d = Math.hypot(x - 0.5, y - 0.5, z - 0.5) * 2;
  const falloff = Math.max(0, 1 - d);
  if (kind === 'SPHERE') return Math.min(1, falloff * 2);
  const s = data.scale ?? 4;
  const n = noise3(x * s + 1.7, y * s + 3.1, z * s + 5.3);
  return Math.max(0, n - (data.threshold ?? 0.45)) * 4 * Math.min(1, falloff * 3);
}

/** Bakes a Volume object's density into a grid, for rendering and for the viewport. */
export function volumeGrid(data) {
  const res = Math.max(4, Math.min(96, data.res ?? 32));
  const out = new Uint8Array(res * res * res);
  for (let k = 0; k < res; k++) for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    out[i + j * res + k * res * res] = Math.round(Math.min(1, proceduralDensity(data, (i + 0.5) / res, (j + 0.5) / res, (k + 0.5) / res)) * 255);
  }
  return { n: [res, res, res], density: out, flame: null };
}

const NEUTRAL = { colour: [0.8, 0.8, 0.8], density: 4, emission: [0, 0, 0], emissionStrength: 0, flame: [1, 0.45, 0.1], flameStrength: 12 };

/** Every volume in a scene at a frame: { min, max, n, density (0…255), flame, sigma, albedo, emission, flameColor, blur (with `motion`, the open shutter) }. */
export function sceneVolumes(doc, { frame = doc.frame, images = null, motion = null } = {}) {
  const out = [];
  // Smoke was baked with its air: how far that goes while the shutter is open.
  const smokeBlur = ({ air }) => (motion && air ? { blur: { n: air.n, min: air.min, max: air.min.map((x, k) => x + air.n[k] * air.cell[k]), field: air.velocity.map((x) => (x * motion.shutter) / motion.fps), offset: shutterOffset(motion) } } : {});
  const treeOf = (obj) => volumeTree((obj.materials ?? []).map((id) => getMaterial(doc, id)));
  for (const obj of doc.objects) {
    if (!isVisible(doc, obj) || obj.hideRender) continue;
    for (const grids of treeVolumes(doc, obj, { frame, render: images != null })) { const made = volumeRecord(doc, grids, { frame, tree: treeOf(grids), images, motion }); if (made) out.push(made); }
    if (obj.type === 'VOLUME') {
      if (hasTrees(obj, images != null)) continue;
      const made = volumeRecord(doc, obj, { frame, tree: treeOf(obj), images, motion });
      if (made) out.push(made);
    } else if (obj.smoke) {
      const cache = simCache.get(obj.id);
      const data = cache?.frames[Math.max(cache.start, Math.min(cache.end, Math.round(frame)))];
      if (!data) continue;
      const tree = treeOf(obj);
      if (tree) {
        const [min, max, n] = [data.min ?? cache.min, data.max ?? cache.max, data.n ?? cache.n];
        const heat = data.heat ?? data.temperature ?? null;
        const read = (c) => { const [density, flame, hot] = [data.density[c] / 255, data.flame ? data.flame[c] / 255 : 0, heat ? heat[c] / (heat instanceof Uint8Array ? 255 : 1) : 0]; const tint = data.color ? [data.color[c * 3] / 255, data.color[c * 3 + 1] / 255, data.color[c * 3 + 2] / 255] : obj.smoke.colour ?? NEUTRAL.colour; return { density, flame, temperature: hot || flame, heat: hot, color: tint, empty: !density && !flame }; };
        const made = mediumFromTree(tree, { id: obj.id, grid: { min, max, n, cell: [0, 1, 2].map((k) => (max[k] - min[k]) / n[k]) }, read, object: objectRecord(obj, worldMatrix(doc, obj), null), images });
        if (made) out.push({ ...made, ...smokeBlur(data) });
        continue;
      }
      out.push({ id: obj.id, min: data.min ?? cache.min, max: data.max ?? cache.max, n: data.n ?? cache.n, density: data.density, flame: data.flame, sigma: obj.smoke.density ?? NEUTRAL.density, albedo: obj.smoke.colour ?? NEUTRAL.colour, emission: [0, 0, 0], flameColor: (obj.smoke.flame ?? NEUTRAL.flame).map((c) => c * (obj.smoke.flameStrength ?? NEUTRAL.flameStrength)), ...smokeBlur(data) });
    }
  }
  // Meshes whose material has a Volume: the shape filled, cell by cell, with what the tree says at each place.
  for (const own of doc.objects) {
    if (own.type !== 'MESH' || own.smoke || !isVisible(doc, own) || own.hideRender) continue;
    const obj = hasTrees(own) ? { ...own, materials: evaluatedMesh(doc, own, { frame, apart: {} })?.materials ?? own.materials } : own;
    const tree = treeOf(obj);
    if (!tree) continue;
    const material = obj.materials.map((id) => getMaterial(doc, id)).find((m) => m?.nodes === tree);
    const grid = domainGrid(doc, obj, Math.max(4, Math.min(96, material.volumeResolution ?? 40)));
    const made = mediumFromTree(tree, { id: obj.id, grid, inside: voxelize(doc, obj, grid), object: objectRecord(obj, worldMatrix(doc, obj), obj.data?.verts?.length ? boundingBox(obj.data.verts) : null), images });
    if (made) out.push(made);
  }
  return out;
}

// ─────────────── liquid (FLIP)

const seeded = (seed) => { let s = seed; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };

/**
 * A particle-in-cell liquid in a box: { n, h, min, particles, velocities, solid }. `adaptive`: each step works only on the cells around the liquid,
 * which gives the very same motion for less. `solidVelocity`: how fast the solid cells move; `guide`: what steers the liquid (guideOf).
 */
export function createLiquid(min, max, res, { solidBoxes = [], solidMask = null } = {}) {
  const size = [0, 1, 2].map((k) => max[k] - min[k]);
  const h = Math.max(...size) / res;
  const n = size.map((s) => Math.max(3, Math.round(s / h)));
  const solid = new Uint8Array(n[0] * n[1] * n[2]);
  const at = (i, j, k) => i + j * n[0] + k * n[0] * n[1];
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    const c = [min[0] + (i + 0.5) * h, min[1] + (j + 0.5) * h, min[2] + (k + 0.5) * h];
    if (solidBoxes.some((b) => c[0] >= b.min[0] && c[0] <= b.max[0] && c[1] >= b.min[1] && c[1] <= b.max[1] && c[2] >= b.min[2] && c[2] <= b.max[2])) solid[at(i, j, k)] = 1;
  }
  if (solidMask) for (let c = 0; c < solid.length; c++) if (solidMask(c)) solid[c] = 1;
  return { n, h, min, max, solid, particles: [], velocities: [] };
}

/** Fills a box with particles, a jittered few per cell. */
export function addLiquidBox(liquid, min, max, { perCell = 8, velocity = [0, 0, 0], seed = 7, inside = null } = {}) {
  const random = seeded(seed);
  const per = Math.max(1, Math.round(Math.cbrt(perCell)));
  const spacing = liquid.h / per;
  for (let z = Math.max(min[2], liquid.min[2]) + spacing / 2; z < Math.min(max[2], liquid.max[2]); z += spacing) {
    for (let y = Math.max(min[1], liquid.min[1]) + spacing / 2; y < Math.min(max[1], liquid.max[1]); y += spacing) {
      for (let x = Math.max(min[0], liquid.min[0]) + spacing / 2; x < Math.min(max[0], liquid.max[0]); x += spacing) {
        const p = [x + (random() - 0.5) * spacing * 0.5, y + (random() - 0.5) * spacing * 0.5, z + (random() - 0.5) * spacing * 0.5];
        if (solidAt(liquid, p) || (inside && !inside(p))) continue;
        liquid.particles.push(p);
        liquid.velocities.push([...velocity]);
      }
    }
  }
  return liquid;
}

function solidAt(l, p) {
  const [i, j, k] = [0, 1, 2].map((a) => Math.floor((p[a] - l.min[a]) / l.h));
  if (i < 0 || j < 0 || k < 0 || i >= l.n[0] || j >= l.n[1] || k >= l.n[2]) return true;
  return l.solid[i + j * l.n[0] + k * l.n[0] * l.n[1]] === 1;
}

const solidSpeed = (l, p, a) => {
  const [i, j, k] = [0, 1, 2].map((e) => Math.floor((p[e] - l.min[e]) / l.h));
  return i < 0 || j < 0 || k < 0 || i >= l.n[0] || j >= l.n[1] || k >= l.n[2] ? 0 : l.solidVelocity[(i + j * l.n[0] + k * l.n[0] * l.n[1]) * 3 + a];
};

/** One FLIP step: particles to a staggered grid, gravity, incompressibility, the change in velocity back to the particles. */
export function liquidStep(l, { dt = 1 / 24, gravity = [0, 0, -9.81], flip = 0.97, iterations = 40, substeps = 2, viscosity = 0, tension = 0 } = {}) {
  // Surface tension has a step it must stay under (capillary waves), or the surface rings and blows up.
  if (l.solidMoved) { leaveSolids(l); l.solidMoved = false; }
  const capillary = tension > 0 ? Math.sqrt((l.h ** 3) / (2 * Math.PI * tension)) * 0.5 : Infinity;
  const count = Math.max(substeps, Math.ceil(dt / capillary));
  const step = dt / count;
  for (let s = 0; s < count; s++) singleLiquidStep(l, step, gravity, flip, iterations, viscosity, tension, count);
  return l;
}

/** Liquid that something moved over is put beside it and takes its speed, instead of being held inside. */
function leaveSolids(l) {
  const [nx, ny, nz] = l.n;
  const cell = (p) => [0, 1, 2].map((a) => Math.max(0, Math.min(l.n[a] - 1, Math.floor((p[a] - l.min[a]) / l.h))));
  l.particles.forEach((p, q) => {
    const [i, j, k] = cell(p);
    const c = i + j * nx + k * nx * ny;
    if (!l.solid[c]) return;
    let best = null;
    for (let r = 1; r <= 4 && !best; r++) for (let z = Math.max(0, k - r); z <= Math.min(nz - 1, k + r); z++) for (let y = Math.max(0, j - r); y <= Math.min(ny - 1, j + r); y++) for (let x = Math.max(0, i - r); x <= Math.min(nx - 1, i + r); x++) {
      if (l.solid[x + y * nx + z * nx * ny]) continue;
      // The nearest point of that cell, a little inside it.
      const to = [x, y, z].map((e, a) => Math.max(l.min[a] + (e + 0.05) * l.h, Math.min(l.min[a] + (e + 0.95) * l.h, p[a])));
      const d = Math.hypot(to[0] - p[0], to[1] - p[1], to[2] - p[2]);
      if (!best || d < best.d) best = { d, to };
    }
    if (!best) return;
    for (let a = 0; a < 3; a++) { p[a] = best.to[a]; if (l.solidVelocity) l.velocities[q][a] = l.solidVelocity[c * 3 + a]; }
  });
}

/** The cells a step has to work on: those around the liquid, or all. `lo` is where they begin. */
function liquidWindow(l) {
  if (!l.adaptive || !l.particles.length) return { lo: [0, 0, 0], n: l.n };
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of l.particles) for (let a = 0; a < 3; a++) { const c = Math.floor((p[a] - l.min[a]) / l.h); if (c < lo[a]) lo[a] = c; if (c > hi[a]) hi[a] = c; }
  for (let a = 0; a < 3; a++) { lo[a] = Math.max(0, lo[a] - 4); hi[a] = Math.min(l.n[a] - 1, hi[a] + 4); }
  return { lo, n: lo.map((x, a) => hi[a] - x + 1) };
}

/**
 * Surface tension as a force at the surface (continuum surface force): the liquid fraction blurred into a smooth field, its gradient the surface
 * normal, the divergence of the unit normal its curvature, and `tension` (surface tension over density, m³/s²) times both the push on each face.
 */
function addSurfaceTension(l, faces, liquidCell, dt, tension, idx) {
  const [nx, ny, nz] = l.n;
  const { h } = l;
  const at = (i, j, k) => i + j * nx + k * nx * ny;
  const clampedGet = (field, i, j, k) => field[at(Math.max(0, Math.min(nx - 1, i)), Math.max(0, Math.min(ny - 1, j)), Math.max(0, Math.min(nz - 1, k)))];
  const phi = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let sum = 0;
    for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) sum += clampedGet(liquidCell, i + a, j + b, k + c);
    phi[at(i, j, k)] = sum / 27;
  }
  const normal = [new Float32Array(phi.length), new Float32Array(phi.length), new Float32Array(phi.length)];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const g = [(clampedGet(phi, i + 1, j, k) - clampedGet(phi, i - 1, j, k)) / (2 * h), (clampedGet(phi, i, j + 1, k) - clampedGet(phi, i, j - 1, k)) / (2 * h), (clampedGet(phi, i, j, k + 1) - clampedGet(phi, i, j, k - 1)) / (2 * h)];
    const length = Math.hypot(...g);
    if (length < 1e-6) continue;
    for (let a = 0; a < 3; a++) normal[a][at(i, j, k)] = g[a] / length;
  }
  const curvature = new Float32Array(phi.length);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    curvature[at(i, j, k)] = -((clampedGet(normal[0], i + 1, j, k) - clampedGet(normal[0], i - 1, j, k)) + (clampedGet(normal[1], i, j + 1, k) - clampedGet(normal[1], i, j - 1, k)) + (clampedGet(normal[2], i, j, k + 1) - clampedGet(normal[2], i, j, k - 1))) / (2 * h);
  }
  // A face between two cells: the curvature of the two, and the field's change across it.
  const step = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  faces.forEach(({ d, val, wt }, a) => {
    for (let k = 0; k < d[2]; k++) for (let j = 0; j < d[1]; j++) for (let i = 0; i < d[0]; i++) {
      const id = idx(d, i, j, k);
      if (wt[id] <= 0) continue;
      const [pi, pj, pk] = [i - step[a][0], j - step[a][1], k - step[a][2]];
      if (pi < 0 || pj < 0 || pk < 0 || i >= nx || j >= ny || k >= nz) continue;
      const gradient = (phi[at(i, j, k)] - phi[at(pi, pj, pk)]) / h;
      if (gradient === 0) continue;
      const kappa = (curvature[at(i, j, k)] + curvature[at(pi, pj, pk)]) / 2;
      val[id] += dt * tension * kappa * gradient;
    }
  });
}

function singleLiquidStep(l, dt, gravity, flip, iterations, viscosity = 0, tension = 0, parts = 1) {
  const { lo, n: size } = liquidWindow(l);
  const [nx, ny, nz] = size;
  l.cells = nx * ny * nz;
  /** A cell of the window as a cell of the whole box. */
  const whole = (i, j, k) => i + lo[0] + (j + lo[1]) * l.n[0] + (k + lo[2]) * l.n[0] * l.n[1];
  const { h, min } = l;
  const uDim = [nx + 1, ny, nz];
  const vDim = [nx, ny + 1, nz];
  const wDim = [nx, ny, nz + 1];
  const idx = (d, i, j, k) => i + j * d[0] + k * d[0] * d[1];
  const make = (d) => new Float32Array(d[0] * d[1] * d[2]);
  const faces = [{ d: uDim, val: make(uDim), wt: make(uDim), off: [0, 0.5, 0.5] }, { d: vDim, val: make(vDim), wt: make(vDim), off: [0.5, 0, 0.5] }, { d: wDim, val: make(wDim), wt: make(wDim), off: [0.5, 0.5, 0] }];
  const weights = (d, off, p) => {
    const f = [0, 1, 2].map((a) => (p[a] - min[a]) / h - off[a] - lo[a]);
    const b = f.map((x, a) => Math.max(0, Math.min(d[a] - 2, Math.floor(x))));
    const t = f.map((x, a) => Math.max(0, Math.min(1, x - b[a])));
    return { b, t };
  };
  // Particles to grid.
  const count = l.particles.length;
  for (let q = 0; q < count; q++) {
    const p = l.particles[q];
    const vel = l.velocities[q];
    for (let a = 0; a < 3; a++) {
      const { d, val, wt, off } = faces[a];
      const { b, t } = weights(d, off, p);
      for (let c = 0; c < 2; c++) for (let e = 0; e < 2; e++) for (let g = 0; g < 2; g++) {
        const w = (g ? t[0] : 1 - t[0]) * (e ? t[1] : 1 - t[1]) * (c ? t[2] : 1 - t[2]);
        const id = idx(d, b[0] + g, b[1] + e, b[2] + c);
        val[id] += vel[a] * w;
        wt[id] += w;
      }
    }
  }
  for (const f of faces) for (let i = 0; i < f.val.length; i++) if (f.wt[i] > 0) f.val[i] /= f.wt[i];
  const before = faces.map((f) => f.val.slice());
  // Which cells hold liquid.
  const cellId = (i, j, k) => i + j * nx + k * nx * ny;
  const liquidCell = new Uint8Array(nx * ny * nz);
  for (let q = 0; q < count; q++) {
    const p = l.particles[q];
    const [i, j, k] = [0, 1, 2].map((a) => Math.max(0, Math.min(size[a] - 1, Math.floor((p[a] - min[a]) / h) - lo[a])));
    liquidCell[cellId(i, j, k)] = 1;
  }
  // Gravity on faces next to liquid.
  for (let a = 0; a < 3; a++) {
    const { val, wt } = faces[a];
    for (let i = 0; i < val.length; i++) if (wt[i] > 0) val[i] += gravity[a] * dt;
  }
  if (tension > 0) addSurfaceTension({ n: size, h }, faces, liquidCell, dt, tension, idx);
  // Thick liquid: each face's velocity drawn towards its neighbours'.
  if (viscosity > 0) {
    const k = Math.min(1 / 6, (viscosity * dt) / (h * h));
    for (const { d, val, wt } of faces) {
      const old = val.slice();
      for (let c = 1; c < d[2] - 1; c++) for (let b = 1; b < d[1] - 1; b++) for (let a = 1; a < d[0] - 1; a++) {
        const id = idx(d, a, b, c);
        if (wt[id] <= 0) continue;
        const around = [idx(d, a - 1, b, c), idx(d, a + 1, b, c), idx(d, a, b - 1, c), idx(d, a, b + 1, c), idx(d, a, b, c - 1), idx(d, a, b, c + 1)].filter((n) => wt[n] > 0);
        val[id] = old[id] + k * around.reduce((sum, n) => sum + old[n] - old[id], 0);
      }
    }
  }
  // Walls and obstacles: no flow through.
  // Where the box goes on beyond the window there is only air.
  const isSolid = (i, j, k) => {
    const [x, y, z] = [i + lo[0], j + lo[1], k + lo[2]];
    if (x < 0 || y < 0 || z < 0 || x >= l.n[0] || y >= l.n[1] || z >= l.n[2]) return true;
    return l.solid[x + y * l.n[0] + z * l.n[0] * l.n[1]] === 1;
  };
  const [U, V, W] = [faces[0].val, faces[1].val, faces[2].val];
  if (l.guide) {
    // Steered: each face towards the guide's speed, as far as the guide reaches.
    const { weight, velocity, share, blur } = l.guide;
    const part = 1 - (1 - share) ** (1 / parts);
    faces.forEach(({ d, val, wt }, a) => {
      const off = new Float32Array(weight.length);
      const step = [0, 1, 2].map((e) => Number(e === a));
      for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const c = whole(i, j, k);
        const [p, q] = [idx(d, i, j, k), idx(d, i + step[0], j + step[1], k + step[2])];
        if (weight[c] > 0 && (wt[p] > 0 || wt[q] > 0)) off[c] = velocity[c * 3 + a] - (val[p] * wt[p] + val[q] * wt[q]) / (wt[p] + wt[q]);
      }
      const soft = blur(off);
      for (let k = 0; k < d[2]; k++) for (let j = 0; j < d[1]; j++) for (let i = 0; i < d[0]; i++) {
        const id = idx(d, i, j, k);
        if (wt[id] <= 0) continue;
        let [sum, count] = [0, 0];
        if (i < nx && j < ny && k < nz && weight[whole(i, j, k)] > 0) { sum += soft[whole(i, j, k)]; count++; }
        const [x, y, z] = [i - step[0], j - step[1], k - step[2]];
        if (x >= 0 && y >= 0 && z >= 0 && weight[whole(x, y, z)] > 0) { sum += soft[whole(x, y, z)]; count++; }
        if (count) val[id] += (part * sum) / count;
      }
    });
  }
  // A face beside something solid moves as that does: not at all, or pushed along.
  const wallSpeed = (a, i, j, k, x, y, z) => {
    if (!l.solidVelocity) return 0;
    let [sum, count] = [0, 0];
    for (const [p, q, r] of [[i, j, k], [x, y, z]]) { const [e, f, g] = [p + lo[0], q + lo[1], r + lo[2]]; if (e < 0 || f < 0 || g < 0 || e >= l.n[0] || f >= l.n[1] || g >= l.n[2]) return 0; const c = whole(p, q, r); if (l.solid[c]) { sum += l.solidVelocity[c * 3 + a]; count++; } }
    return count ? sum / count : 0;
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i <= nx; i++) if (isSolid(i - 1, j, k) || isSolid(i, j, k)) U[idx(uDim, i, j, k)] = wallSpeed(0, i - 1, j, k, i, j, k);
  for (let k = 0; k < nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) if (isSolid(i, j - 1, k) || isSolid(i, j, k)) V[idx(vDim, i, j, k)] = wallSpeed(1, i, j - 1, k, i, j, k);
  for (let k = 0; k <= nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (isSolid(i, j, k - 1) || isSolid(i, j, k)) W[idx(wDim, i, j, k)] = wallSpeed(2, i, j, k - 1, i, j, k);
  // Pressure: Gauss-Seidel over the liquid cells; air around has pressure 0.
  const pressure = new Float32Array(nx * ny * nz);
  for (let it = 0; it < iterations; it++) {
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const c = cellId(i, j, k);
      if (!liquidCell[c] || l.solid[whole(i, j, k)]) continue;
      const div = U[idx(uDim, i + 1, j, k)] - U[idx(uDim, i, j, k)] + V[idx(vDim, i, j + 1, k)] - V[idx(vDim, i, j, k)] + W[idx(wDim, i, j, k + 1)] - W[idx(wDim, i, j, k)];
      const open = [isSolid(i - 1, j, k), isSolid(i + 1, j, k), isSolid(i, j - 1, k), isSolid(i, j + 1, k), isSolid(i, j, k - 1), isSolid(i, j, k + 1)];
      const sides = open.filter((x) => !x).length;
      if (!sides) continue;
      // Overrelaxed correction of the six faces directly: simple, and it keeps the velocity field as the unknown.
      const correction = (1.7 * div) / sides;
      pressure[c] += correction;
      if (!open[0]) U[idx(uDim, i, j, k)] += correction;
      if (!open[1]) U[idx(uDim, i + 1, j, k)] -= correction;
      if (!open[2]) V[idx(vDim, i, j, k)] += correction;
      if (!open[3]) V[idx(vDim, i, j + 1, k)] -= correction;
      if (!open[4]) W[idx(wDim, i, j, k)] += correction;
      if (!open[5]) W[idx(wDim, i, j, k + 1)] -= correction;
    }
  }
  // Grid to particles: mostly the change (FLIP), a little of the new value (PIC), and move.
  const sample = (f, field, p) => {
    const { b, t } = weights(f.d, f.off, p);
    let out = 0;
    for (let c = 0; c < 2; c++) for (let e = 0; e < 2; e++) for (let g = 0; g < 2; g++) {
      out += field[idx(f.d, b[0] + g, b[1] + e, b[2] + c)] * (g ? t[0] : 1 - t[0]) * (e ? t[1] : 1 - t[1]) * (c ? t[2] : 1 - t[2]);
    }
    return out;
  };
  const eps = h * 1e-3;
  for (let q = 0; q < count; q++) {
    const p = l.particles[q];
    const vel = l.velocities[q];
    const next = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const f = faces[a];
      const pic = sample(f, f.val, p);
      const change = pic - sample(f, before[a], p);
      vel[a] = flip * (vel[a] + change) + (1 - flip) * pic;
      next[a] = p[a] + pic * dt;
    }
    // Into a wall or obstacle: keep to the free axes.
    for (let a = 0; a < 3; a++) {
      const trial = [...p];
      trial[a] = next[a];
      if (solidAt(l, trial)) { next[a] = p[a]; vel[a] = l.solidVelocity ? solidSpeed(l, trial, a) : 0; } else p[a] = next[a];
    }
    for (let a = 0; a < 3; a++) p[a] = Math.max(l.min[a] + eps, Math.min(l.max[a] - eps, p[a]));
  }
}

/**
 * Secondary particles, as Blender's liquid makes them: where the surface moves faster than `threshold`, it gives off particles that live a while.
 * Each is spray while few liquid particles are about it (thrown, falling), foam on the surface (carried by the liquid), or a bubble inside (rising).
 * `secondary`: [{ p, v, life }]; returns the list with this step's births and deaths. Kinds: 0 spray, 1 foam, 2 bubble.
 */
export function stepSecondary(l, secondary, { dt, gravity = [0, 0, -9.81], threshold = 1.5, rate = 60, life = 1.5, seed = 1 } = {}) {
  const [nx, ny, nz] = l.n;
  const { h, min } = l;
  const cellOf = (p) => [0, 1, 2].map((a) => Math.floor((p[a] - min[a]) / h));
  const inside = (c) => c[0] >= 0 && c[1] >= 0 && c[2] >= 0 && c[0] < nx && c[1] < ny && c[2] < nz;
  const id = (c) => c[0] + c[1] * nx + c[2] * nx * ny;
  const count = new Uint16Array(nx * ny * nz);
  const velocity = new Float32Array(nx * ny * nz * 3);
  l.particles.forEach((p, q) => {
    const c = cellOf(p);
    if (!inside(c)) return;
    const n = id(c);
    count[n]++;
    for (let a = 0; a < 3; a++) velocity[n * 3 + a] += l.velocities[q][a];
  });
  const around = (c) => {
    let sum = 0;
    for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const d = [c[0] + x, c[1] + y, c[2] + z]; if (inside(d)) sum += count[id(d)]; }
    return sum;
  };
  let s = (seed * 2654435761) >>> 0 || 1;
  const random = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  // Births: fast particles at the surface (a cell with air beside it).
  l.particles.forEach((p, q) => {
    const c = cellOf(p);
    if (!inside(c)) return;
    let surface = false;
    for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const d = [c[0] + x, c[1] + y, c[2] + z];
      if (inside(d) && !count[id(d)] && !l.solid[id(d)]) { surface = true; break; }
    }
    if (!surface) return;
    const v = l.velocities[q];
    const speed = Math.hypot(...v);
    if (speed <= threshold) return;
    const share = Math.min(1, (speed - threshold) / threshold);
    let births = rate * share * dt / Math.max(1, count[id(c)]);
    while (births > 0) {
      if (births < 1 && random() > births) break;
      births -= 1;
      secondary.push({ p: [0, 1, 2].map((a) => p[a] + (random() - 0.5) * h * 0.5), v: v.map((x) => x * (0.9 + random() * 0.2)), life: life * (0.5 + random() * 0.5) });
    }
  });
  // Motion and deaths.
  const out = [];
  for (const b of secondary) {
    const c = cellOf(b.p);
    if (!inside(c)) continue;
    const near = around(c);
    if (near < 6) {
      b.kind = 0;
      for (let a = 0; a < 3; a++) b.v[a] += gravity[a] * dt;
    } else if (near > 20 && count[id(c)] > 0) {
      b.kind = 2;
      const n = id(c);
      for (let a = 0; a < 3; a++) b.v[a] = velocity[n * 3 + a] / count[n] - gravity[a] * 0.05;
    } else {
      b.kind = 1;
      const n = id(c);
      if (count[n]) for (let a = 0; a < 3; a++) b.v[a] = velocity[n * 3 + a] / count[n];
      b.life -= dt;
    }
    for (let a = 0; a < 3; a++) b.p[a] += b.v[a] * dt;
    if (b.kind !== 1) b.life -= dt * 0.5;
    if (b.life > 0 && !solidAt(l, b.p) && b.p.every((x, a) => x >= l.min[a] && x <= l.max[a])) out.push(b);
  }
  return out;
}

/** Small octahedra for foam, spray and bubbles, in their own material slot (the second). */
function addSecondaryGeometry(mesh, points, size) {
  mesh.faceMat ??= mesh.faces.map(() => 0);
  for (const q of points) {
    const base = mesh.verts.length;
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) mesh.verts.push([q[0] + d[0] * size, q[1] + d[1] * size, q[2] + d[2] * size]);
    for (const [a, b, c] of [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]]) { mesh.faces.push([base + a, base + b, base + c]); mesh.faceMat.push(1); }
  }
  return mesh;
}

/** The liquid's surface: particles splatted into a smooth field and polygonized. Normals face outward. */
export function liquidSurface(particles, min, max, h, radius = 1.6) {
  const n = [0, 1, 2].map((k) => Math.max(2, Math.ceil((max[k] - min[k]) / h) + 2));
  const grid = new Float32Array(n[0] * n[1] * n[2]);
  const reach = Math.ceil(radius);
  for (const p of particles) {
    const f = [0, 1, 2].map((k) => (p[k] - min[k]) / h + 1);
    const c = f.map(Math.floor);
    for (let k = Math.max(0, c[2] - reach); k <= Math.min(n[2] - 1, c[2] + reach); k++) {
      for (let j = Math.max(0, c[1] - reach); j <= Math.min(n[1] - 1, c[1] + reach); j++) {
        for (let i = Math.max(0, c[0] - reach); i <= Math.min(n[0] - 1, c[0] + reach); i++) {
          const d2 = ((i - f[0]) ** 2 + (j - f[1]) ** 2 + (k - f[2]) ** 2) / (radius * radius);
          if (d2 < 1) { const w = 1 - d2; grid[i + j * n[0] + k * n[0] * n[1]] += w * w * w; }
        }
      }
    }
  }
  const origin = min.map((x) => x - h);
  const field = (x, y, z) => {
    const [i, j, k] = [Math.round((x - origin[0]) / h), Math.round((y - origin[1]) / h), Math.round((z - origin[2]) / h)];
    if (i < 0 || j < 0 || k < 0 || i >= n[0] || j >= n[1] || k >= n[2]) return 0;
    return grid[i + j * n[0] + k * n[0] * n[1]];
  };
  const mesh = polygonizeField(field, origin, origin.map((x, k) => x + (n[k] - 1) * h), h, 1);
  mesh.smooth = true;
  return mesh;
}

/** Runs a bake that is written frame by frame (a generator) to its end, and puts the scene back at its frame. */
export function runThrough(doc, frames, { start, end, onProgress }) {
  const back = doc.frame;
  for (const f of frames) onProgress?.((f - start + 1) / (end - start + 1));
  setFrame(doc, back);
}

/** Bakes a liquid domain: flow objects' volumes are filled at the start (GEOMETRY) or keep pouring in (INFLOW). */
export function bakeLiquid(doc, domain, { start = doc.frameStart, end = doc.frameEnd, onProgress = null } = {}) {
  runThrough(doc, liquidFrames(doc, domain, { start, end }), { start, end, onProgress });
  return simCache.get(domain.id);
}

/**
 * The same, a frame each time it is asked: what is done so far is there to see. `apart`: only the liquid itself; its foam and its surface are baked on
 * their own (fluidparts.js), so every frame keeps what they need.
 */
export function* liquidFrames(doc, domain, { start, end, apart = false }) {
  const settings = domain.fluid ?? defaultLiquidDomain();
  setFrame(doc, start);
  const box = domainBox(doc, domain);
  const liquid = createLiquid(box.min, box.max, settings.res);
  liquid.adaptive = Boolean(settings.adaptive);
  const grid = { min: box.min, n: liquid.n, cell: [0, 1, 2].map(() => liquid.h) };
  const obstacles = makeObstacles(doc, domain, grid);
  const refreshObstacles = (frame) => {
    const wall = obstacles.at(frame);
    if (!wall) return;
    if (wall.solid !== liquid.solid) liquid.solidMoved = wall.moving;
    liquid.solid = wall.solid;
    liquid.solidVelocity = wall.velocity;
  };
  refreshObstacles(start);
  startGuides(domain);
  const keepAir = airNeeded(doc, domain);
  const flows = doc.objects.filter((o) => o.fluidFlow && o !== domain && isVisible(doc, o));
  /** Is this point inside the flow's own shape? */
  const insideOf = (flow) => {
    const mask = voxelize(doc, flow, grid);
    return (p) => {
      const [i, j, k] = [0, 1, 2].map((a) => Math.floor((p[a] - liquid.min[a]) / liquid.h));
      return i >= 0 && j >= 0 && k >= 0 && i < liquid.n[0] && j < liquid.n[1] && k < liquid.n[2] && mask[i + j * liquid.n[0] + k * liquid.n[0] * liquid.n[1]] === 1;
    };
  };
  for (const flow of flows) {
    if (flow.fluidFlow.kind !== 'GEOMETRY') continue;
    const b = boundingBox(worldVerts(doc, flow));
    addLiquidBox(liquid, b.min, b.max, { perCell: settings.particlesPerCell, velocity: flow.fluidFlow.velocity, inside: insideOf(flow) });
  }
  const frames = {};
  const made = { kind: 'LIQUID', min: box.min, max: box.max, h: liquid.h, start, end: start, frames, meshes: new Map(), foamSize: settings.foamSize ?? 0.15, fps: doc.fps, adaptive: liquid.adaptive, meshDetail: settings.meshDetail ?? 0.75, meshRadius: settings.meshRadius ?? 1.5 };
  if (apart) { made.n = [...liquid.n]; made.apart = true; }
  const dt = 1 / (doc.fps || 24);
  let secondary = [];
  for (let f = start; f <= end; f++) {
    setFrame(doc, f);
    if (f > start) refreshObstacles(f);
    for (const flow of flows) {
      if (flow.fluidFlow.kind !== 'INFLOW') continue;
      const b = boundingBox(worldVerts(doc, flow));
      addLiquidBox(liquid, b.min, b.max, { perCell: Math.max(1, settings.particlesPerCell / 4), velocity: flow.fluidFlow.velocity, seed: f, inside: insideOf(flow) });
    }
    const fields = settings.fieldWeights ? prepareFields(doc, { exclude: domain, weights: settings.fieldWeights }).filter((r) => r.kind !== 'BOID' && r.f.source !== domain.id) : [];
    if (fields.length) liquid.particles.forEach((p, q) => { const force = fieldsForce(fields, p, liquid.velocities[q]); for (let a = 0; a < 3; a++) liquid.velocities[q][a] += force[a] * dt; });
    liquid.guide = guideAt(doc, domain, settings, grid, f);
    liquidStep(liquid, { dt, gravity: v3.mul(doc.gravity, settings.fieldWeights?.gravity ?? 1), flip: settings.flip, viscosity: settings.viscosity ?? 0, tension: settings.surfaceTension ?? 0 });
    if (settings.foam && !apart) secondary = stepSecondary(liquid, secondary, { dt, gravity: doc.gravity, threshold: settings.foamThreshold ?? 1.5, rate: settings.foamRate ?? 60, life: settings.foamLife ?? 1.5, seed: f });
    const speeds = new Float32Array(liquid.velocities.length * 3);
    liquid.velocities.forEach((v, q) => speeds.set(v, q * 3));
    frames[f] = { particles: liquid.particles.map((p) => [p[0], p[1], p[2]]), speeds, cells: liquid.cells ?? 0, ...(keepAir ? { air: liquidAir(liquid) } : {}), foam: secondary.map((b) => [b.p[0], b.p[1], b.p[2], b.kind ?? 1]), ...(apart ? { solid: liquid.solid } : {}) };
    made.end = f;
    simCache.set(domain.id, made);
    version++;
    yield f;
  }
}

/** The liquid's speed on its grid, the mean of the particles of each cell. */
function liquidAir(l) {
  const velocity = new Float32Array(l.solid.length * 3);
  const filled = new Uint16Array(l.solid.length);
  l.particles.forEach((p, q) => {
    const [i, j, k] = [0, 1, 2].map((a) => Math.max(0, Math.min(l.n[a] - 1, Math.floor((p[a] - l.min[a]) / l.h))));
    const c = i + j * l.n[0] + k * l.n[0] * l.n[1];
    filled[c] = Math.min(65535, filled[c] + 1);
    for (let a = 0; a < 3; a++) velocity[c * 3 + a] += l.velocities[q][a];
  });
  for (let c = 0; c < filled.length; c++) if (filled[c]) for (let a = 0; a < 3; a++) velocity[c * 3 + a] /= filled[c];
  return { n: [...l.n], min: [...l.min], cell: [l.h, l.h, l.h], velocity, filled };
}

// ─────────────── the particles of a baked liquid, for everything outside the simulation

export const FLUID_PARTICLES = ['LIQUID', 'SPRAY', 'FOAM', 'BUBBLE', 'ALL'];
const SECONDARY = ['SPRAY', 'FOAM', 'BUBBLE'];

/** The particles of a kind at a frame: { points: [[x, y, z]…], speeds (Float32Array or null), kinds }. `share` (0…1) takes an even part of them. */
export function domainCloud(domain, kind = 'LIQUID', frame = 1, share = 1) {
  const cache = simCache.get(domain.id);
  const data = cache?.kind === 'LIQUID' ? cache.frames[Math.max(cache.start, Math.min(cache.end, Math.round(frame)))] : null;
  const out = { points: [], speeds: [], kinds: [] };
  if (!data) return out;
  // The golden ratio spreads what is kept evenly over the list, and keeps the same ones every frame.
  const taken = (i) => share >= 1 || (i * 0.6180339887498949) % 1 < share;
  if (kind === 'LIQUID' || kind === 'ALL') data.particles.forEach((p, i) => { if (!taken(i)) return; out.points.push(p); out.kinds.push(0); out.speeds.push(data.speeds?.[i * 3] ?? 0, data.speeds?.[i * 3 + 1] ?? 0, data.speeds?.[i * 3 + 2] ?? 0); });
  if (kind !== 'LIQUID') (data.foam ?? []).forEach((b, i) => { if (!taken(i) || (kind !== 'ALL' && SECONDARY[b[3]] !== kind)) return; out.points.push([b[0], b[1], b[2]]); out.kinds.push(1 + (b[3] ?? 1)); out.speeds.push(0, 0, 0); });
  return out;
}
export const domainParticles = (doc, domain, kind, frame, share = 1) => domainCloud(domain, kind, frame, share).points;

/** The baked liquid at a frame, as a world-space mesh (made once for each frame). */
export function liquidMeshAt(doc, domain, frame = doc.frame) {
  const cache = simCache.get(domain.id);
  if (cache?.kind !== 'LIQUID') return null;
  const f = Math.max(cache.start, Math.min(cache.end, Math.round(frame)));
  // A surface that is baked on its own is there once it is baked.
  if (cache.apart && !cache.surfaces) return null;
  if (!cache.meshes.has(f)) {
    const h = cache.h * (cache.meshDetail ?? 0.75);
    let [min, max] = [cache.min, cache.max];
    const ps = cache.frames[f].particles;
    if (cache.adaptive && ps.length) {
      // Only around the liquid, on the same lattice: the same surface for less work.
      const b = boundingBox(ps);
      min = cache.min.map((x, k) => x + Math.max(0, Math.floor((b.min[k] - x) / h) - 3) * h);
      max = cache.max.map((x, k) => Math.min(x, b.max[k] + 4 * h));
    }
    const surface = liquidSurface(ps, min, max, h, cache.meshRadius ?? 1.5);
    const foam = cache.frames[f].foam ?? [];
    cache.meshes.set(f, foam.length ? addSecondaryGeometry(surface, foam, cache.h * (cache.foamSize ?? 0.15)) : surface);
  }
  return cache.meshes.get(f);
}

