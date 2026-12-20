// Light probes as data: what a sphere, plane or volume probe keeps, how a volume's baked light is written into the document, and the settings of the
// real-time renderer with what a document that has none means by it. Drawing with them is src/ui/realtime.js.
import { fromBytes, toBytes } from './bytes64.js';

/** Settings kept in `doc.render.realtime`. Everything is off unless turned on, so a document from before looks as it did. */
export const REALTIME_DEFAULTS = {
  samples: 1, softShadows: true, worldLight: false, nodeDetail: 'PIXEL',
  reflections: false, maxRoughness: 0.5, thickness: 0.2, edgeFade: 0.1, steps: 64,
  ambientOcclusion: false, aoDistance: 0.5, aoStrength: 1, aoDirections: 3,
  contactShadows: false, contactDistance: 0.2, contactThickness: 0.1,
  probeResolution: 128,
};
const LIMITS = {
  samples: [1, 1024, true], maxRoughness: [0, 1], thickness: [0.0001, 1000], edgeFade: [0, 0.5], steps: [8, 512, true], aoDistance: [0, 1000], aoStrength: [0, 1], aoDirections: [1, 16, true],
  contactDistance: [0, 100], contactThickness: [0.0001, 100], probeResolution: [16, 512, true],
};
const tidy = (values, defaults, limits) => {
  const out = { ...defaults };
  for (const [k, def] of Object.entries(defaults)) {
    const x = values?.[k];
    if (x == null || typeof x !== typeof def) continue;
    const [lo, hi, whole] = limits[k] ?? [];
    out[k] = typeof def !== 'number' ? x : !Number.isFinite(x) ? def : Math.max(lo ?? -Infinity, Math.min(hi ?? Infinity, whole ? Math.round(x) : x));
  }
  return out;
};
export const defaultRealtime = () => ({ ...REALTIME_DEFAULTS });
export const realtimeSettings = (doc) => tidy(doc.render?.realtime, REALTIME_DEFAULTS, LIMITS);

export const PROBE_KINDS = ['SPHERE', 'PLANE', 'VOLUME'];
const PROBE_DEFAULTS = {
  // Distances of a sphere probe are in its own space: scaling the object scales them.
  SPHERE: { kind: 'SPHERE', influence: 'ELLIPSOID', distance: 2.5, falloff: 0.2, intensity: 1, clipStart: 0.1, clipEnd: 100, customParallax: false, parallax: 'ELLIPSOID', parallaxDistance: 2.5 },
  PLANE: { kind: 'PLANE', distance: 0.1, falloff: 0.5, clipOffset: 0.001, fadeStart: 30, fadeEnd: 60 },
  VOLUME: { kind: 'VOLUME', resolution: [4, 4, 4], intensity: 1, falloff: 0.1, bounces: 2, captureSize: 16, captureWorld: true, normalBias: 0.3, facing: 0.5, validity: 0.4, clipStart: 0.02, clipEnd: 100, bake: null },
};
const PROBE_LIMITS = {
  distance: [0, 1e5], falloff: [0, 1], intensity: [0, 1e4], clipStart: [1e-4, 1e5], clipEnd: [1e-3, 1e6], parallaxDistance: [1e-4, 1e5], clipOffset: [-10, 10], fadeStart: [0, 90], fadeEnd: [0, 90],
  bounces: [0, 8, true], captureSize: [4, 64, true], normalBias: [0, 2], facing: [0, 1], validity: [0, 1],
};
export const defaultLightProbe = (kind = 'SPHERE') => structuredClone(PROBE_DEFAULTS[kind] ?? PROBE_DEFAULTS.SPHERE);

/** A probe's data with what is missing filled in and numbers kept in bounds. */
export function probeData(data) {
  const defaults = PROBE_DEFAULTS[data?.kind] ?? PROBE_DEFAULTS.SPHERE;
  const { bake, resolution, ...plain } = defaults;
  const out = tidy(data, plain, PROBE_LIMITS);
  out.kind = defaults.kind;
  if (resolution) { out.resolution = resolution.map((def, k) => Math.max(1, Math.min(64, Math.round(Number(data?.resolution?.[k]) || def)))); out.bake = data?.bake ?? null; }
  if (out.clipEnd <= out.clipStart) out.clipEnd = out.clipStart * 2;
  return out;
}

// ─────────────── baked light: 4 × 4 numbers a point (mean light + how valid the point is; its slope along x, y and z), as half floats

const float = new Float32Array(1);
const bits = new Uint32Array(float.buffer);
export function toHalf(x) {
  const size = Math.min(65504, Math.abs(x));
  const sign = x < 0 ? 0x8000 : 0;
  // Very small numbers count in steps of 2^-24; for the others, rounding up may carry into the exponent, as it should.
  if (size < 2 ** -14) return sign | Math.round(size * 2 ** 24);
  float[0] = size;
  return sign | (((((bits[0] >>> 23) - 112) << 10) + (((bits[0] & 0x7fffff) + 0x1000) >> 13)));
}
const fromHalf = (h) => { const [s, e, m] = [h & 0x8000 ? -1 : 1, (h >> 10) & 31, h & 1023]; return s * (e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -14 * (m / 1024)); };

/** Baked light as it is saved. `data`: 16 numbers a point, x running fastest. */
export function packBake({ res, data }) {
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half[i] = toHalf(Number.isFinite(data[i]) ? data[i] : 0);
  return { res: [...res], light: toBytes(new Uint8Array(half.buffer)) };
}

const opened = new WeakMap();
/** A volume probe's baked light, { res, data }, or null when there is none (or it is broken). */
export function probeBake(data) {
  const bake = data?.bake;
  if (!bake) return null;
  if (bake.data) return bake;
  if (opened.has(bake)) return opened.get(bake);
  let out = null;
  try {
    const bytes = fromBytes(bake.light);
    const count = bake.res[0] * bake.res[1] * bake.res[2] * 16;
    if (count > 0 && bytes.length === count * 2) {
      const half = new Uint16Array(bytes.buffer, bytes.byteOffset, count);
      out = { res: [...bake.res], data: Float32Array.from(half, fromHalf) };
    }
  } catch { /* not light at all: as if not baked */ }
  opened.set(bake, out);
  return out;
}

/** Light arriving on a surface facing `normal` at one point of a bake, worked out from its harmonics. */
export function bakedLight({ res, data }, [i, j, k], normal) {
  const at = (i + res[0] * (j + res[1] * k)) * 16;
  return [0, 1, 2].map((c) => Math.max(0, 0.886227 * data[at + c] + 1.023328 * (data[at + 4 + c] * normal[0] + data[at + 8 + c] * normal[1] + data[at + 12 + c] * normal[2])));
}

/** Takes the baked light off the probes given. Says how many had any. */
export function freeBakes(objects) {
  let n = 0;
  for (const o of objects) if (o.type === 'LIGHT_PROBE' && o.data.kind === 'VOLUME' && o.data.bake) { o.data.bake = null; n++; }
  return n;
}
