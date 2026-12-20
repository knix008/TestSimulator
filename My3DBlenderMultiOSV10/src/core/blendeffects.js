// The effects of drawings out of a .blend, and the keys on their settings.
import { listOf } from './blendfile.js';
import { EFFECTS, bpyName, newEffect } from './gpencilfx.js';

const DEG = 180 / Math.PI;
const WAYS = ['HORIZONTAL', 'VERTICAL'];
const BLENDS = ['REGULAR', 'REGULAR', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE'];
/** What each is called in the file: a field, [field, its numbers as names], or [field, bit, how it is when the bit is off]. */
const FIELDS = {
  Blur: { size: 'radius', samples: 'samples', rotation: 'rotation', useDof: ['flag', 1] },
  Colorize: { mode: ['mode', ['GRAYSCALE', 'SEPIA', 'DUOTONE', 'CUSTOM', 'TRANSPARENT']], factor: 'factor', lowColor: 'low_color', highColor: 'high_color' },
  Flip: { flipX: ['flag', 1], flipY: ['flag', 2] },
  Glow: { mode: ['mode', ['LUMINANCE', 'COLOR']], threshold: 'threshold', selectColor: 'select_color', glowColor: 'glow_color', blendMode: ['blend_mode', BLENDS], size: 'blur', rotation: 'rotation', samples: 'samples', glowUnder: ['flag', 1] },
  Pixel: { size: 'size', antialias: ['flag', 1, true] },
  Rim: { rimColor: 'rim_rgb', maskColor: 'mask_rgb', mode: ['mode', ['NORMAL', 'OVERLAY', ...BLENDS.slice(2)]], offset: 'offset', blur: 'blur', samples: 'samples' },
  Shadow: { shadowColor: 'shadow_rgba', offset: 'offset', scale: 'scale', rotation: 'rotation', useObject: ['flag', 1], object: 'object', blur: 'blur', samples: 'samples', useWave: ['flag', 2], orientation: ['orientation', WAYS], amplitude: 'amplitude', period: 'period', phase: 'phase' },
  Swirl: { object: 'object', radius: 'radius', angle: 'angle', transparent: ['flag', 1] },
  Wave: { orientation: ['orientation', WAYS], amplitude: 'amplitude', period: 'period', phase: 'phase' },
};
/** The effects of one object of the file; `link(pointer)`: the id of another object. */
export function readEffects(file, ob, link) {
  const out = [];
  for (const raw of listOf(file, ob.sub('shader_fx'))) {
    const kind = raw.structName.replace('ShaderFxData', '');
    const head = raw.sub('shaderfx');
    if (!FIELDS[kind] || !head) continue;
    const type = kind.toUpperCase();
    const e = newEffect(type, head.get('name') || undefined);
    const mode = head.get('mode') ?? 3;
    Object.assign(e, { viewport: Boolean(mode & 1), render: Boolean(mode & 2), editmode: Boolean(mode & 4) });
    for (const [key, from] of Object.entries(FIELDS[kind])) {
      const [field, how, off = false] = Array.isArray(from) ? from : [from];
      const v = raw.get(field);
      const { def, kind: sort, angle } = EFFECTS[type].props[key];
      if (v === null || v === undefined) continue;
      if (Array.isArray(how)) e[key] = how[v] ?? def;
      else if (how) e[key] = Boolean(v & how) !== off;
      else e[key] = sort === 'object' ? link(v) ?? null : angle ? v * DEG : Array.isArray(def) ? def.map((x, i) => v[i] ?? x) : v;
    }
    if (type === 'GLOW') e.opacity = raw.get('glow_color')?.[3] ?? 1;
    out.push(e);
  }
  return out;
}
/** Where the keys of one of the file's curves go: [path, the factor of its values]; null when it is not on an effect. */
export function effectKeyPath(obj, path, index) {
  const [, name, setting] = /^shader_effects\["((?:[^"\\]|\\.)*)"\]\.(\w+)$/.exec(path) ?? [];
  const at = setting ? (obj.effects ?? []).findIndex((e) => e.name === name.replace(/\\(.)/g, '$1')) : -1;
  if (at < 0) return null;
  const e = obj.effects[at];
  const key = [...Object.keys(EFFECTS[e.type].props), 'viewport', 'render', 'editmode'].find((k) => bpyName(k) === setting);
  return key ? [`effects.${at}.${key}${Array.isArray(e[key]) ? `.${index}` : ''}`, EFFECTS[e.type].props[key]?.angle ? DEG : 1] : null;
}
