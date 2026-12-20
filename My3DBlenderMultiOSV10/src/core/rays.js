// Which kinds of rays meet an object. An object's `rays` holds what is not as usual: { camera, diffuse, glossy, transmission, volume, shadow }, each true or
// false. Things are met by every kind; lamps by all but the camera's, as light comes from them but nothing is there to be seen.

/** A ray's kind as a bit. Light through a thin sheet is both DIFFUSE and TRANSMISSION. */
export const RAY = { CAMERA: 1, DIFFUSE: 2, GLOSSY: 4, TRANSMISSION: 8, VOLUME: 16, SHADOW: 32 };
export const ALL_RAYS = 63;
export const RAY_KINDS = ['camera', 'diffuse', 'glossy', 'transmission', 'volume', 'shadow'];
const BITS = Object.fromEntries(RAY_KINDS.map((kind, i) => [kind, 1 << i]));

/** Whether an object is met by a kind of ray. */
export const meetsRay = (obj, kind) => obj.rays?.[kind] ?? (obj.type !== 'LIGHT' || kind !== 'camera');
/** Sets that; what is as usual is not kept. */
export function setMeetsRay(obj, kind, on) {
  const rays = { ...obj.rays };
  delete rays[kind];
  if (Boolean(on) !== meetsRay({ type: obj.type }, kind)) rays[kind] = Boolean(on);
  if (Object.keys(rays).length) obj.rays = rays; else delete obj.rays;
}
/** All kinds that meet it, as bits. */
export const rayBits = (obj) => RAY_KINDS.reduce((sum, kind) => sum | (meetsRay(obj, kind) ? BITS[kind] : 0), 0);

/** The kind of a path's ray as bits: `below`, whether light spread evenly came through the surface. */
export const bitsOf = (kind, below = false) => RAY[kind] | (below && kind === 'DIFFUSE' ? RAY.TRANSMISSION : 0);
/** A lamp is left out when any kind the ray is of does not meet it. */
export const lampSeen = (bits, rays) => (bits & rays) === rays;

/**
 * Two ways of finding the same light, weighed: how much of what this one found counts, when it finds it `own` often and the other `other` often (per solid
 * angle). Infinity: a way that goes nowhere else.
 */
export function shareOf(own, other) {
  if (!(other > 0)) return 1;
  if (own === Infinity) return 1;
  const r = other / own;
  return own > 0 && r < Infinity ? 1 / (1 + r * r) : 0;
}

/** An object's kinds from a .blend file: what is hidden there, a bit each from 8 on; before 3.00 in the renderer's own settings (`old`), which lamps had no camera in. */
export function readRays(obj, flags, version, old) {
  const own = { volume: 'scatter' };
  RAY_KINDS.forEach((kind, i) => {
    const met = version >= 300 ? !(flags & (8 << i)) : obj.type === 'LIGHT' && kind === 'camera' ? false : !(old instanceof Map) || Boolean(old.get(own[kind] ?? kind) ?? true);
    setMeetsRay(obj, kind, met);
  });
}
