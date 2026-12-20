// Force fields: how strong each is at a place (falloff shapes, distances, noise, what stands in the way) and which way it pushes,
// and curve guides, which lead particles along a path over their lives instead of pushing them.
import { Matrix4, Vector3 } from 'three';
import { evaluatedMesh, getObject, isVisible, sampleSpline, worldMatrix } from './doc.js';
import { v3 } from './mesh.js';
import { surfaceIndex } from './modifiers-more.js';
import { fbm, noise3, voronoi } from './noise.js';
import { airAt } from './simulation.js';
import { signedNoise } from './texturenoise.js';
import { setTextureImages, textureSampler } from './textures.js';
import { objectCollections } from './viewlayers.js';

export const FIELD_KINDS = ['WIND', 'FORCE', 'VORTEX', 'DRAG', 'MAGNETIC', 'HARMONIC', 'TURBULENCE', 'TEXTURE', 'CHARGE', 'LENNARDJ', 'BOID', 'FLUIDFLOW', 'GUIDE'];
export const FIELD_SHAPES = ['POINT', 'LINE', 'PLANE', 'SURFACE'];
export const FALLOFF_SHAPES = ['SPHERE', 'TUBE', 'CONE'];
export const Z_DIRECTIONS = ['BOTH', 'POSITIVE', 'NEGATIVE'];
export const FIELD_TEXTURES = ['CLOUDS', 'VORONOI', 'WOOD', 'BLEND', 'IMAGE'];
export const TEXTURE_MODES = ['RGB', 'GRADIENT', 'CURL'];
export const GUIDE_KINKS = ['NONE', 'CURL', 'RADIAL', 'WAVE', 'BRAID', 'ROTATION'];

// `falloffShape` says that the strength falls as (1 + distance)^-falloff, over the distances of that shape. Files from before it
// have none and keep their plain power of the distance. `exact`: the laws of swirls, drags, springs, magnets, charges, molecules and turbulence,
// and the drag `flow` of the air that moves with a field; fields without it go by what those were before.
// DRAG slows by `damping` × speed + `strength` × speed²; HARMONIC rests at `size` and is damped by `damping` (1: just no swinging).
export const defaultField = (kind = 'WIND') => ({
  kind, exact: true, strength: 5, falloff: 0, size: kind === 'HARMONIC' ? 0 : 1, damping: kind === 'GUIDE' ? 0.1 : 1, charge: 1, curve: null, guideMinDistance: 0, guideFree: kind === 'GUIDE' ? 0 : 0.5,
  shape: kind === 'WIND' || kind === 'VORTEX' ? 'PLANE' : 'POINT', falloffShape: 'SPHERE', zDirection: 'BOTH', useMin: false, minDistance: 0, useMax: false, maxDistance: 10,
  radialFalloff: 0, useRadialMin: false, radialMin: 0, useRadialMax: false, radialMax: 1, noise: 0, seed: 1, absorption: false,
  texture: '', image: null, textureMode: 'RGB', nabla: 0.025, use2d: false, objectCoords: false,
  source: null, flow: kind === 'WIND' || kind === 'FLUIDFLOW' ? 1 : 0, useDensity: false, globalCoords: false, gravityFalloff: false,
  guideMode: 'PATH', guideAdditive: false, guideClump: 0, guideClumpShape: 0, guideKink: 'NONE', guideKinkAxis: 'X', guideKinkAmplitude: 0.2, guideKinkFrequency: 2, guideKinkShape: 0,
});

/** How much each kind of field, and gravity, acts on one system. `collection` limits it to the fields of one collection. */
export const defaultFieldWeights = () => ({ all: 1, gravity: 1, collection: null, ...Object.fromEntries(FIELD_KINDS.map((k) => [k, 1])) });
export const gravityWeight = (weights) => weights?.gravity ?? 1;

/** A distance's share of the strength: all of it up to `min`, none beyond `max`, (1 + what is past min)^-power between. */
const share = (d, power, useMin, min, useMax, max) => {
  if (useMax && d > (max ?? 0)) return 0;
  if (useMin && d < (min ?? 0)) return 1;
  return power ? (1 + d - (useMin ? min ?? 0 : 0)) ** -power : 1;
};

/** Repeatable noise of a place and a moment, −1…1. */
function speckle(p, frame, seed) {
  let h = Math.imul(Math.round(p[0] * 8191), 374761393) ^ Math.imul(Math.round(p[1] * 8191), 668265263) ^ Math.imul(Math.round(p[2] * 8191), 2147483629) ^ Math.imul(Math.round(frame * 64) + 1, 1274126177) ^ Math.imul(seed + 1, 961748927);
  h = Math.imul(h ^ (h >>> 15), 2246822519); h = Math.imul(h ^ (h >>> 13), 3266489917);
  return (((h ^ (h >>> 16)) >>> 0) / 2147483648) - 1;
}

// Files from before textures were data blocks say which of these a field reads; new ones name a block (textures.js).
let pictures = {};
/** The decoded pictures (id → { width, height, rgba }) that texture fields may read; the application hands them over before a bake. */
export const setFieldImages = (images) => { pictures = images ?? {}; if (images) setTextureImages(images); };
/** Whether a field reads one of the patterns of old files. */
export const oldFieldTexture = (f) => FIELD_TEXTURES.includes(f.texture);

/** An old field's texture at a point, as a colour 0…1. An image lies over the object's unit square, repeated. */
export function fieldTexture(f, p) {
  const s = Math.max(1e-4, f.size ?? 1);
  const [x, y, z] = [p[0] / s, p[1] / s, p[2] / s];
  switch (f.texture) {
    case 'VORONOI': return [0, 7, 13].map((o) => voronoi(x + o, y + o, z + o));
    case 'WOOD': { const w = 0.5 + 0.5 * Math.sin((x + y + z) * Math.PI * 2); return [w, w, w]; }
    case 'BLEND': { const b = Math.max(0, Math.min(1, (x + 1) / 2)); return [b, b, b]; }
    case 'IMAGE': {
      const image = pictures[f.image];
      if (!image?.rgba) return [0.5, 0.5, 0.5];
      const wrap = (a) => a - Math.floor(a);
      const [u, v] = [wrap(x / 2 + 0.5) * image.width - 0.5, (1 - wrap(y / 2 + 0.5)) * image.height - 0.5];
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const at = (a, b, c) => image.rgba[((((b % image.height) + image.height) % image.height) * image.width + ((a % image.width) + image.width) % image.width) * 4 + c] / 255;
      return [0, 1, 2].map((c) => (at(i, j, c) * (1 - u + i) + at(i + 1, j, c) * (u - i)) * (1 - v + j) + (at(i, j + 1, c) * (1 - u + i) + at(i + 1, j + 1, c) * (u - i)) * (v - j));
    }
    default: return [0, 11.3, 23.7].map((o) => fbm(x + o, y + o * 2, z + o * 3, 3));
  }
}
const grey = (c) => (c[0] + c[1] + c[2]) / 3;

/** A field made ready for many points at one moment. */
export function prepareField(doc, obj) {
  const f = obj.field;
  const m = worldMatrix(doc, obj);
  const z = new Vector3(0, 0, 1).transformDirection(m);
  const ready = { obj, f, kind: f.kind, frame: doc.frame, origin: [m.elements[12], m.elements[13], m.elements[14]], axis: [z.x, z.y, z.z], blockers: null, surface: null, inverse: null, path: null, weight: 1 };
  if (f.shape === 'SURFACE') {
    const mesh = obj.type === 'MESH' ? evaluatedMesh(doc, obj) : null;
    const q = new Vector3();
    if (mesh?.faces.length) ready.surface = surfaceIndex({ faces: mesh.faces, verts: mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return [q.x, q.y, q.z]; }) });
  }
  if (f.kind === 'TEXTURE' && f.objectCoords) ready.inverse = new Matrix4().copy(m).invert();
  if (f.kind === 'TEXTURE' && !oldFieldTexture(f)) ready.look = textureSampler(doc, null, f.texture);
  if (f.kind === 'GUIDE') ready.path = guidePath(doc, obj);
  if (f.kind === 'FLUIDFLOW') ready.air = f.source ? getObject(doc, f.source) : null;
  return ready;
}

/** Every field that acts on something, made ready, with the weights of the thing it acts on. */
export function prepareFields(doc, { exclude = null, weights = null } = {}) {
  const list = doc.objects.filter((o) => o.field && o !== exclude && isVisible(doc, o) && (!weights?.collection || objectCollections(o).includes(weights.collection)));
  if (!list.length) return [];
  const out = [];
  let walls = null;
  for (const o of list) {
    const weight = (weights?.all ?? 1) * (weights?.[o.field.kind] ?? 1);
    if (weight === 0) continue;
    const ready = prepareField(doc, o);
    ready.weight = weight;
    if (o.field.absorption) ready.blockers = walls ??= absorbers(doc);
    out.push(ready);
  }
  return out;
}

/** Colliders that soak up fields: their triangles in world space and how much they take. */
function absorbers(doc) {
  const q = new Vector3();
  return doc.objects.filter((o) => (o.collision?.absorption ?? 0) > 0 && o.type === 'MESH' && isVisible(doc, o)).map((o) => {
    const m = worldMatrix(doc, o);
    const mesh = evaluatedMesh(doc, o);
    const verts = mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return [q.x, q.y, q.z]; });
    const lo = [0, 1, 2].map((k) => Math.min(...verts.map((v) => v[k])));
    const hi = [0, 1, 2].map((k) => Math.max(...verts.map((v) => v[k])));
    const tris = [];
    for (const f of mesh.faces) for (let i = 1; i + 1 < f.length; i++) tris.push([verts[f[0]], verts[f[i]], verts[f[i + 1]]]);
    return { obj: o, lo, hi, tris, keep: 1 - Math.min(1, o.collision.absorption) };
  });
}

/** Does the segment a→b pass through a triangle? */
function crosses(a, d, [p, q, r]) {
  const [e1, e2] = [v3.sub(q, p), v3.sub(r, p)];
  const h = v3.cross(d, e2);
  const det = v3.dot(e1, h);
  if (Math.abs(det) < 1e-14) return false;
  const s = v3.sub(a, p);
  const u = v3.dot(s, h) / det;
  if (u < 0 || u > 1) return false;
  const c = v3.cross(s, e1);
  const v = v3.dot(d, c) / det;
  if (v < 0 || u + v > 1) return false;
  const t = v3.dot(e2, c) / det;
  return t > 1e-6 && t < 1 - 1e-6;
}
function seenThrough(blockers, from, to, self) {
  let left = 1;
  const d = v3.sub(to, from);
  for (const b of blockers) {
    if (b.obj === self) continue;
    if ([0, 1, 2].some((k) => Math.max(from[k], to[k]) < b.lo[k] || Math.min(from[k], to[k]) > b.hi[k])) continue;
    if (b.tris.some((t) => crosses(from, d, t))) left *= b.keep;
    if (left === 0) break;
  }
  return left;
}

/** Where a field's point of origin is for something at `point`: the way from it there. */
function fromSource(ready, point) {
  const { f, origin, axis } = ready;
  if (ready.surface) return v3.sub(point, ready.surface(point).point);
  const way = v3.sub(point, origin);
  if (f.shape === 'LINE') return v3.sub(way, v3.mul(axis, v3.dot(way, axis)));
  if (f.shape === 'PLANE') return v3.mul(axis, v3.dot(way, axis));
  return way;
}

/** The share of a field's strength that arrives at a point, 0…1. */
export function fieldStrength(ready, point, way = fromSource(ready, point), ahead = way) {
  const { f, axis } = ready;
  const dist = v3.len(way);
  let k;
  if (!f.falloffShape || f.falloffShape === 'POWER') k = f.falloff > 0 ? 1 / (dist || 1e-6) ** f.falloff : 1;
  else {
    const along = v3.dot(ahead, axis);
    if ((f.zDirection === 'POSITIVE' && along < 0) || (f.zDirection === 'NEGATIVE' && along > 0)) return 0;
    const by = (d) => share(d, f.falloff ?? 0, f.useMin, f.minDistance, f.useMax, f.maxDistance);
    const radial = (d) => share(d, f.radialFalloff ?? 0, f.useRadialMin, f.radialMin, f.useRadialMax, f.radialMax);
    if (f.falloffShape === 'TUBE') k = by(Math.abs(along)) * radial(v3.len(v3.sub(way, v3.mul(axis, along))));
    else if (f.falloffShape === 'CONE') k = by(Math.abs(along)) * radial(dist > 1e-9 ? (Math.acos(Math.min(1, Math.abs(along) / dist)) * 180) / Math.PI : 0);
    else k = by(dist);
  }
  if (k && ready.blockers?.length) k *= seenThrough(ready.blockers, v3.sub(point, way), point, ready.obj);
  return k;
}

const crossing = (a, b) => { const c = v3.cross(a, b); const l = v3.len(c); return l > 1e-12 ? v3.mul(c, 1 / l) : [0, 0, 0]; };
const still = signedNoise('IMPROVED_PERLIN');
const swirl = (x, y, z) => ((still(x, y, z) + still(x * 2, y * 2, z * 2) / 2 + still(x * 4, y * 4, z * 4) / 4) * 4) / 7;
/** The laws of `exact` fields. `s`: the strength that arrives; `way`: from the field's point, line or plane; `full`: from its middle. */
const EXACT = {
  WIND: ({ axis }, s) => v3.mul(axis, s),
  FORCE: (r, s, { way }) => v3.mul(v3.norm(way), s),
  VORTEX: ({ f, axis }, s, { way, velocity }) => {
    if ((f.shape ?? 'PLANE') !== 'PLANE') return v3.mul(crossing(axis, way), s * v3.len(way));
    const round = v3.mul(v3.cross(axis, way), s);
    // Round the axis with the air: what does not turn with it is thrown, and drawn in to keep on its circle.
    return v3.sub(v3.add(round, v3.mul(way, -s * s)), velocity);
  },
  DRAG: ({ f }, s, { velocity, fall }) => v3.mul(velocity, -(s * v3.len(velocity) + fall * (f.damping ?? 1))),
  MAGNETIC: ({ axis }, s, { way, velocity }) => v3.mul(v3.cross(velocity, crossing(axis, way)), s),
  HARMONIC: ({ f }, s, { way, velocity }) => v3.sub(v3.mul(v3.sub(way, v3.mul(v3.norm(way), f.size ?? 0)), -s), v3.mul(velocity, 2 * Math.sqrt(Math.abs(f.strength)) * (f.damping ?? 1))),
  CHARGE: (r, s, { way, charge }) => v3.mul(way, s * charge),
  LENNARDJ: ({ f, weight }, s, { way, size }) => { const r = v3.len(way); if (!(r > 0) || !size) return [0, 0, 0]; const q = (size / r) ** 6; return v3.mul(way, f.strength * weight * Math.min(2, (q * q - q) / r)); },
  // Seen from the field's place, a unit along its axis.
  TURBULENCE: ({ f, axis }, s, { full, point }) => {
    const [x, y, z] = (f.globalCoords ? point : v3.add(full, axis)).map((c) => c / (f.size || 1));
    return v3.mul([swirl(x, y, z), swirl(y, z, x), swirl(z, x, y)], s);
  },
};
const NO_FLOW = new Set(['DRAG', 'HARMONIC']);
function exactForce(ready, point, velocity, charge, size) {
  const { f, origin } = ready; const full = v3.sub(point, origin); const round = f.kind === 'VORTEX'; const way = !round ? fromSource(ready, point) : (f.shape ?? 'PLANE') === 'PLANE' ? v3.sub(full, v3.mul(ready.axis, v3.dot(full, ready.axis))) : full;
  const fall = ready.weight * fieldStrength(ready, point, way, round ? full : way); if (fall === 0) return [0, 0, 0];
  let s = (f.strength + ((f.noise ?? 0) > 0 ? f.noise * speckle(point, ready.frame, f.seed ?? 1) : 0)) * fall; if (f.gravityFalloff && f.kind === 'FORCE') s /= v3.dot(way, way) || 1;
  const out = EXACT[f.kind](ready, s, { way, velocity, fall, charge: charge ?? 0, size, full, point });
  return f.flow && !NO_FLOW.has(f.kind) ? v3.sub(out, v3.mul(velocity, f.flow * fall)) : out;
}

/** The force of a ready field on a unit mass at a point. */
export function forceOf(ready, point, velocity = [0, 0, 0], charge = undefined, size = 0) {
  if (ready.f.exact && EXACT[ready.kind]) return exactForce(ready, point, velocity, charge, size);
  const { f, axis } = ready;
  const way = fromSource(ready, point);
  const fall = ready.weight * fieldStrength(ready, point, way);
  if (fall === 0 || f.kind === 'BOID') return [0, 0, 0];
  const dist = v3.len(way) || 1e-6;
  const strength = (f.strength + ((f.noise ?? 0) > 0 ? f.noise * speckle(point, ready.frame, f.seed ?? 1) : 0)) * fall;
  switch (f.kind) {
    case 'WIND': return v3.mul(axis, strength);
    case 'FORCE': return v3.mul(way, strength / dist);
    case 'VORTEX': return v3.mul(v3.cross(axis, way), strength / dist);
    case 'DRAG': return v3.mul(velocity, -strength);
    case 'MAGNETIC': return v3.mul(v3.cross(velocity, axis), strength);
    case 'HARMONIC': return v3.sub(v3.mul(way, -strength), v3.mul(velocity, f.damping ?? 0.1));
    case 'TURBULENCE': {
      const size = Math.max(1e-3, f.size ?? 1);
      const at = (o) => noise3(point[0] / size + o, point[1] / size + o * 2, point[2] / size + o * 3);
      return v3.mul([at(0), at(11), at(23)], strength);
    }
    case 'TEXTURE': return oldFieldTexture(f) ? patternForce(ready, point, strength) : ready.look ? textureForce(ready, point, strength) : [0, 0, 0];
    case 'CHARGE': return v3.mul(way, (strength * (f.charge ?? 1) * (charge ?? 1)) / dist ** 3);
    // Lennard-Jones: pushes hard inside `size`, pulls a little beyond it, and nothing far away.
    case 'LENNARDJ': { const r = Math.max(dist, 1e-3); const q = Math.max(1e-3, f.size ?? 1) / r; return v3.mul(way, ((strength * 24 * (2 * q ** 12 - q ** 6)) / r) / r); }
    // The air of a baked domain carries things along: towards its own speed as much as `flow` says.
    case 'FLUIDFLOW': {
      const air = ready.air ? airAt(ready.air.id, ready.frame, point) : null;
      if (!air) return [0, 0, 0];
      const k = strength * (f.useDensity ? air.density : 1);
      return v3.mul(v3.sub(air.velocity, v3.mul(velocity, f.flow ?? 1)), k);
    }
    case 'GUIDE': return guideForce(ready, point, velocity, fall);
    default: return [0, 0, 0];
  }
}

/**
 * The push of a texture: against its colour (RGB), or against the way it rises or round the way it turns (nabla says how far apart it is looked at).
 * A texture without colours always goes by its rise.
 */
function textureForce({ f, axis, inverse, look }, point, strength) {
  let p = point;
  if (inverse) p = new Vector3(point[0], point[1], point[2]).applyMatrix4(inverse).toArray();
  // In 2D it is the same all along the field's Z axis.
  if (f.use2d) p = inverse ? [p[0], p[1], 0] : v3.sub(p, v3.mul(axis, v3.dot(p, axis)));
  const here = { ...look(p[0], p[1], p[2]) };
  let out;
  if ((f.textureMode ?? 'RGB') === 'RGB' && !here.plain) out = [0.5 - here.r, 0.5 - here.g, 0.5 - here.b];
  else {
    const n = f.nabla ?? 0.025;
    if (!(n > 0)) return [0, 0, 0];
    const [x, y, z] = [0, 1, 2].map((k) => { const q = [...p]; q[k] += n; return { ...look(q[0], q[1], q[2]) }; });
    out = f.textureMode === 'CURL' && !here.plain
      ? [y.b - here.b - z.g + here.g, z.r - here.r - x.b + here.b, x.g - here.g - y.r + here.r]
      : [x, y, z].map((c) => here.intensity - c.intensity);
    out = v3.mul(out, 1 / n);
  }
  if (f.use2d) out = v3.sub(out, v3.mul(axis, v3.dot(out, axis)));
  return v3.mul(out, strength);
}

/** The same for the patterns of old files, as it was then. */
function patternForce(ready, point, strength) {
  const { f, obj, axis } = ready;
  let p = point;
  if (ready.inverse) { const q = new Vector3(...point).applyMatrix4(ready.inverse); p = [q.x, q.y, q.z]; }
  if (f.use2d) p = v3.sub(p, v3.mul(ready.inverse ? [0, 0, 1] : axis, v3.dot(p, ready.inverse ? [0, 0, 1] : axis)));
  const at = (q) => fieldTexture(f, q);
  let out;
  if (f.textureMode === 'GRADIENT' || f.textureMode === 'CURL') {
    const n = Math.max(1e-5, f.nabla ?? 0.025);
    const here = at(p);
    const [dx, dy, dz] = [0, 1, 2].map((k) => { const q = [...p]; q[k] += n; return at(q).map((c, i) => (c - here[i]) / n); });
    // The curl of the colour as a vector field, or the way the brightness rises.
    out = f.textureMode === 'CURL' ? [dy[2] - dz[1], dz[0] - dx[2], dx[1] - dy[0]] : [grey(dx), grey(dy), grey(dz)];
  } else out = at(p).map((c) => c - 0.5);
  if (ready.inverse) { const q = new Vector3(...out).transformDirection(worldAxes(obj, ready)); const l = v3.len(out); out = [q.x * l, q.y * l, q.z * l]; }
  if (f.use2d) out = v3.sub(out, v3.mul(axis, v3.dot(out, axis)));
  return v3.mul(out, strength);
}
const worldAxes = (obj, ready) => (ready.forward ??= new Matrix4().copy(ready.inverse).invert());

/** The force of a field object on a unit mass at a point (one point; many go through prepareFields). `charge` is the affected thing's own. */
export function fieldForce(doc, obj, point, velocity = [0, 0, 0], charge = undefined, size = 0) {
  return forceOf(prepareField(doc, obj), point, velocity, charge, size);
}

/** All the fields together. `skipPaths`: guides that lead along their path are left to guideStep. */
export function fieldsForce(fields, point, velocity, charge = undefined, skipPaths = false, size = 0) {
  let out = [0, 0, 0];
  for (const ready of fields) if (!(skipPaths && leads(ready))) out = v3.add(out, forceOf(ready, point, velocity, charge, size));
  return out;
}

// ─────────────── curve guides

/** A guide's curve in world space, measured: { points, at (length to each), length }. */
function guidePath(doc, obj) {
  const source = obj.field.curve ? getObject(doc, obj.field.curve) : obj;
  if (source?.type !== 'CURVE' || !source.data?.splines?.length) return null;
  const m = worldMatrix(doc, source);
  const q = new Vector3();
  const lines = source.data.splines.map((spline) => {
    const points = sampleSpline(spline, source.data.resolution ?? 12).map((p) => { q.set(p[0], p[1], p[2]).applyMatrix4(m); return [q.x, q.y, q.z]; });
    if (spline.cyclic && points.length) points.push([...points[0]]);
    const at = [0];
    for (let i = 1; i < points.length; i++) at.push(at[i - 1] + v3.dist(points[i], points[i - 1]));
    return { points, at, length: at.at(-1) };
  }).filter((l) => l.points.length > 1 && l.length > 1e-9);
  return lines.length ? { ...lines[0], lines } : null;
}
const leads = (ready) => ready.kind === 'GUIDE' && ready.f.guideMode === 'PATH' && Boolean(ready.path);
export const leadingGuides = (fields) => fields.filter(leads);

/** The place and direction a share `u` (0…1) of the way along. */
function along(path, u) {
  const want = Math.max(0, Math.min(1, u)) * path.length;
  let [lo, hi] = [0, path.points.length - 1];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (path.at[mid] <= want) lo = mid; else hi = mid; }
  const [a, b] = [path.points[lo], path.points[hi]];
  const t = (want - path.at[lo]) / Math.max(1e-12, path.at[hi] - path.at[lo]);
  return { p: v3.lerp(a, b, t), tangent: v3.norm(v3.sub(b, a)) };
}

/** Turns a vector by the smallest turn that takes direction a to direction b. */
function turned(v, a, b) {
  const axis = v3.cross(a, b);
  const c = v3.dot(a, b);
  if (c > 1 - 1e-12) return v;
  if (c < -1 + 1e-9) { const side = v3.norm(Math.abs(a[0]) < 0.9 ? v3.cross(a, [1, 0, 0]) : v3.cross(a, [0, 1, 0])); return v3.sub(v3.mul(side, 2 * v3.dot(v, side)), v); }
  const k = v3.dot(axis, v) / (1 + c);
  return v3.add(v3.add(v3.mul(v, c), v3.cross(axis, v)), v3.mul(axis, k));
}

/** Where a guide wants something that started at `start` to be, a share `u` of the way along its path. */
export function guidePlace(ready, start, u) {
  const { f, path } = ready;
  const from = along(path, 0);
  const now = along(path, u);
  let offset = turned(v3.sub(start, from.p), from.tangent, now.tangent);
  // Clumping: drawn to the path towards its end (or, negative, at its beginning).
  const clump = Math.max(-1, Math.min(1, f.guideClump ?? 0));
  if (clump) { const bend = f.guideClumpShape ?? 0; const power = bend < 0 ? Math.max(0.01, 1 + bend) : 1 + 9 * bend; offset = v3.mul(offset, 1 - Math.abs(clump) * (clump > 0 ? u : 1 - u) ** power); }
  if ((f.guideKink ?? 'NONE') !== 'NONE') offset = v3.add(offset, kink(f, offset, now.tangent, u));
  return v3.add(now.p, offset);
}

function kink(f, offset, t, u) {
  const pick = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[f.guideKinkAxis ?? 'X'];
  let n = v3.sub(pick, v3.mul(t, v3.dot(pick, t)));
  if (v3.len(n) < 1e-6) n = v3.cross(t, Math.abs(t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
  n = v3.norm(n);
  const b = v3.cross(t, n);
  const bend = f.guideKinkShape ?? 0;
  // The shape says where along the way the kink is strongest: early below 0, late above it. It always starts from nothing.
  const grow = bend < 0 ? 1 - (1 - Math.min(1, u)) ** (1 - 9 * bend) : Math.min(1, u) ** (1 + 9 * bend);
  const a = (f.guideKinkAmplitude ?? 0.2) * (bend === 0 ? Math.min(1, u * 10) : grow);
  const w = u * (f.guideKinkFrequency ?? 2) * Math.PI * 2;
  const combine = (x, y) => v3.add(v3.mul(n, x * a), v3.mul(b, y * a));
  switch (f.guideKink) {
    case 'CURL': return combine(Math.cos(w), Math.sin(w));
    case 'WAVE': return combine(Math.sin(w), 0);
    case 'RADIAL': { const l = v3.len(offset); return l > 1e-9 ? v3.mul(offset, (Math.sin(w) * a) / l) : [0, 0, 0]; }
    // Three strands, each a third of a turn behind the last, crossing over and under.
    case 'BRAID': { const strand = Math.floor(((Math.atan2(v3.dot(offset, b), v3.dot(offset, n)) / (2 * Math.PI) + 1) % 1) * 3) * ((2 * Math.PI) / 3); return combine(Math.cos(w + strand), 0.5 * Math.sin(2 * (w + strand))); }
    case 'ROTATION': { const [x, y, z] = [v3.dot(offset, n), v3.dot(offset, b), v3.dot(offset, t)]; const [c, s] = [Math.cos(w), Math.sin(w)]; return v3.sub(v3.add(v3.mul(n, x * c - y * s), v3.add(v3.mul(b, x * s + y * c), v3.mul(t, z))), offset); }
    default: return [0, 0, 0];
  }
}

/** How much a guide holds something that started at `start`: its strength, and its distances counted from the path's beginning. */
export function guideHold(ready, start) {
  const { f, path } = ready;
  return Math.max(0, Math.min(1, ready.weight * Math.abs(f.strength))) * share(v3.dist(start, path.points[0]), f.falloff ?? 0, f.useMin, f.minDistance, f.useMax, f.maxDistance);
}

/**
 * The guides' part of one step, for something born at `start` that now has flown to `p`: `life` is how much of its life is over (0…1) and
 * `before` how much was a step ago. Returns { p (the place they put it), ride (how much of that way additive guides added to its own flight) },
 * or null once they have let it go (`guideFree` of its life before the end).
 */
export function guideStep(guides, start, p, life, before, steps = 1) {
  let out = null;
  let ride = [0, 0, 0];
  for (const ready of guides) {
    const hold = guideHold(ready, start);
    if (hold <= 0) continue;
    const led = Math.max(1e-6, 1 - (ready.f.guideFree ?? 0));
    if (before >= led) continue;
    const [u, u0] = [Math.min(1, life / led), Math.min(1, before / led)];
    const here = out ?? p;
    if (ready.f.guideAdditive) { const way = v3.mul(v3.sub(guidePlace(ready, start, u), guidePlace(ready, start, u0)), hold); out = v3.add(here, way); ride = v3.add(ride, way); } else out = v3.lerp(here, guidePlace(ready, start, u), hold >= 1 ? 1 : 1 - (1 - hold) ** (1 / steps));
  }
  return out && { p: out, ride };
}

/** The push of a guide that does not lead particles by the path: along the curve, and back onto it beyond `guideMinDistance`. */
function guideForce(ready, point, velocity, fall) {
  const { f, path } = ready;
  if (!path) return [0, 0, 0];
  let best = null;
  for (const line of path.lines) for (let i = 0; i + 1 < line.points.length; i++) {
    const a = line.points[i];
    const ab = v3.sub(line.points[i + 1], a);
    const t = Math.max(0, Math.min(1, v3.dot(v3.sub(point, a), ab) / (v3.dot(ab, ab) || 1e-12)));
    const c = v3.add(a, v3.mul(ab, t));
    const d = v3.dist(point, c);
    if (!best || d < best.d) best = { d, c, tangent: v3.norm(ab) };
  }
  const beyond = Math.max(0, best.d - (f.guideMinDistance ?? 0));
  const back = best.d > 1e-9 ? v3.mul(v3.sub(best.c, point), (f.strength * (1 - (f.guideMode === 'PATH' ? 0 : f.guideFree ?? 0.5)) * beyond) / best.d) : [0, 0, 0];
  return v3.mul(v3.sub(v3.add(v3.mul(best.tangent, f.strength), back), v3.mul(velocity, f.damping ?? 0.1)), fall);
}
