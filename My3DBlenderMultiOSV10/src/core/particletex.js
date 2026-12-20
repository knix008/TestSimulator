// The textures of a particle system: what each slot changes about each particle, by the texture's amount where the particle is born.
// A slot: { texture, coords, object, uv, axisX…Z, offset, scale, blend, value, <influence>: on, <influence>Factor }. What it does not say is as below.
import { Matrix4, Vector3 } from 'three';
import { getObject, worldMatrix } from './doc.js';
import { boundingBox } from './mesh.js';
import { textureSampler } from './textures.js';

export const SLOT_COORDS = ['GLOBAL', 'OBJECT', 'UV', 'ORCO', 'STRAND'];
export const SLOT_BLENDS = ['MIX', 'DARKEN', 'MULTIPLY', 'LIGHTEN', 'SCREEN', 'ADD', 'OVERLAY', 'SOFT_LIGHT', 'LINEAR_LIGHT', 'DIFFERENCE', 'SUBTRACT', 'DIVIDE', 'HUE', 'SATURATION', 'COLOR', 'VALUE'];
/** What a slot can change, what that does for, and whether it may turn round (from −1) or only take away. */
export const SLOT_INFLUENCES = {
  time: { on: 'EMITTER' }, life: { on: 'EMITTER' }, density: {}, size: { on: 'EMITTER' }, velocity: { on: 'EMITTER' }, field: { both: true }, gravity: { both: true }, damp: { on: 'EMITTER' },
  length: { on: 'HAIR' }, clump: { both: true }, kinkAmp: {}, kinkFreq: {}, rough: {}, twist: {},
};
/** The ones that shape children rather than the particle itself. */
export const CHILD_INFLUENCES = ['length', 'clump', 'kinkAmp', 'kinkFreq', 'rough', 'twist'];
export const defaultSlot = () => ({ texture: '', coords: 'UV', object: null, uv: '', axisX: 'X', axisY: 'Y', axisZ: 'Z', offset: [0, 0, 0], scale: [1, 1, 1], blend: 'MIX', value: 1, time: true });
const EVERYTHING = Object.freeze(Object.fromEntries(Object.keys(SLOT_INFLUENCES).map((k) => [k, 1])));

/** `out` with `tex` laid over it, as strongly as the texture's amount says, times `factor`. */
const BLENDS = {
  MIX: (out, tex, f) => f * tex + (1 - f) * out,
  DARKEN: (out, tex, f) => f * Math.min(tex, out) + (1 - f) * out,
  LIGHTEN: (out, tex, f) => f * Math.max(tex, out) + (1 - f) * out,
  MULTIPLY: (out, tex, f, factor) => (1 - factor + f * tex) * out,
  SCREEN: (out, tex, f, factor) => 1 - (1 - factor + f * (1 - tex)) * (1 - out),
  OVERLAY: (out, tex, f, factor) => (out < 0.5 ? out * (1 - factor + 2 * f * tex) : 1 - (1 - factor + 2 * f * (1 - tex)) * (1 - out)),
  ADD: (out, tex, f) => out + f * tex,
  SUBTRACT: (out, tex, f) => out - f * tex,
  DIVIDE: (out, tex, f) => (tex ? (1 - f) * out + (f * out) / tex : out),
  DIFFERENCE: (out, tex, f) => (1 - f) * out + f * Math.abs(tex - out),
  SOFT_LIGHT: (out, tex, f) => (1 - f) * out + f * ((1 - out) * tex * out + out * (1 - (1 - tex) * (1 - out))),
  LINEAR_LIGHT: (out, tex, f) => out + f * (2 * tex - 1),
  // One number has no colour to take: these leave nothing.
  HUE: () => 0, SATURATION: () => 0, COLOR: () => 0, VALUE: () => 0,
};

/**
 * Everything the textures of a system say about a particle: null without any, else (place, wanted) → { time, life, … }, each 1 (time: the share it had)
 * where nothing changes it. `place`: { world, local, uv(map), age (0…1), share (its number by their count), time }. `wanted`: the influences to work out.
 */
export function particleTextures(doc, obj, system, mesh = null) {
  const slots = (system.textures ?? []).filter((s) => s.texture && s.use !== false).map((held) => {
    const s = { ...defaultSlot(), ...held, time: held.time ?? true };
    const look = textureSampler(doc, null, s.texture);
    const other = s.coords === 'OBJECT' && s.object ? getObject(doc, s.object) : null;
    return look && { ...s, look, inverse: other ? new Matrix4().copy(worldMatrix(doc, other)).invert() : null };
  }).filter(Boolean);
  if (!slots.length) return null;
  const box = slots.some((s) => s.coords === 'ORCO') && mesh?.verts.length ? boundingBox(mesh.verts) : null;
  const q = new Vector3();
  const whereIn = (s, place) => {
    // How far through its life, and how far down the list.
    if (s.coords === 'STRAND') return [2 * (place.age ?? 0) - 1, 2 * (place.share ?? 0) - 1, 0];
    if (s.coords === 'ORCO' && box) return place.local.map((x, k) => { const half = (box.max[k] - box.min[k]) / 2; return half > 1e-9 ? (x - (box.max[k] + box.min[k]) / 2) / half : 0; });
    if (s.coords === 'UV' && place.uv) { const uv = place.uv(s.uv); if (uv) return [uv[0] * 2 - 1, uv[1] * 2 - 1, 0]; }
    return s.inverse ? q.set(...place.world).applyMatrix4(s.inverse).toArray() : place.world;
  };
  const axis = (co, name) => (name === 'NONE' ? 0 : co['XYZ'.indexOf(name)]);
  return (place, wanted = Object.keys(SLOT_INFLUENCES)) => {
    const out = { ...EVERYTHING, time: place.time ?? 0 };
    let timed = false;
    for (const s of slots) {
      if (!wanted.some((k) => s[k])) continue;
      const co = whereIn(s, place);
      const c = s.look(...['X', 'Y', 'Z'].map((a, k) => s.scale[k] * (axis(co, s[`axis${a}`]) + s.offset[k])));
      const amount = c.plain ? c.intensity : 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      for (const k of wanted) {
        if (!s[k]) continue;
        const factor = s[`${k}Factor`] ?? 1;
        if (k === 'time' && !timed) {
          // The first one says when, whatever its way of mixing.
          out.time = out.time * (1 - Math.abs(factor)) + Math.abs(factor) * (factor < 0 ? 1 - amount : amount);
          timed = true;
        } else out[k] = (BLENDS[s.blend] ?? BLENDS.MIX)(out[k], s.value, amount * factor, factor);
      }
    }
    for (const k of wanted) out[k] = Math.max(SLOT_INFLUENCES[k].both ? -1 : 0, Math.min(1, out[k]));
    return out;
  };
}
