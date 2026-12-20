// The texture data blocks of a .blend file, as textures.js has them.
import { readRamp } from './blendnodes.js';
import { recordAt, tidy } from './blendsettings.js';
import { defaultChildShape } from './childshape.js';
import { createModifier } from './modifiers.js';
import { defaultSlot } from './particletex.js';
import { defaultRamp, TEXTURE_COLOURS, TEXTURE_PROPS } from './textures.js';

const TYPES = { 1: 'CLOUDS', 2: 'WOOD', 3: 'MARBLE', 4: 'MAGIC', 5: 'BLEND', 6: 'STUCCI', 7: 'NOISE', 8: 'IMAGE', 11: 'MUSGRAVE', 12: 'VORONOI', 13: 'DISTORTED_NOISE' };
const BASES = { 0: 'BLENDER_ORIGINAL', 1: 'ORIGINAL_PERLIN', 2: 'IMPROVED_PERLIN', 3: 'VORONOI_F1', 4: 'VORONOI_F2', 5: 'VORONOI_F3', 6: 'VORONOI_F4', 7: 'VORONOI_F2_F1', 8: 'VORONOI_CRACKLE', 14: 'CELL_NOISE' };
const ours = (type, key) => (x) => TEXTURE_PROPS[type][key].options[x.get('stype') ?? 0];
const num = (name) => (x) => tidy(x.get(name));
const flag = (name, bit) => (x) => Boolean((x.get(name) ?? 0) & bit);
const pick = (name, list) => (x) => list[x.get(name) ?? 0];
const basis = { noiseBasis: pick('noisebasis', BASES), noiseSize: num('noisesize') };
const soft = { noiseType: pick('noisetype', ['SOFT_NOISE', 'HARD_NOISE']) };
const depth = { noiseDepth: num('noisedepth') };
const turbulence = { turbulence: num('turbul') };
const wave = { waveShape: pick('noisebasis2', ['SIN', 'SAW', 'TRI']) };
/** Type → setting → how it is read from the struct. */
const READ = {
  BLEND: { progression: ours('BLEND', 'progression'), blendAxis: (x) => ((x.get('flag') ?? 0) & 2 ? 'VERTICAL' : 'HORIZONTAL') },
  CLOUDS: { cloudColour: ours('CLOUDS', 'cloudColour'), ...basis, ...soft, ...depth },
  DISTORTED_NOISE: { ...basis, distortedBy: pick('noisebasis2', BASES), distortAmount: num('dist_amount') },
  IMAGE: {
    interpolate: flag('imaflag', 1), filter: pick('texfilter', ['BOX', 'EWA', 'FELINE', 'AREA']), flipAxes: flag('imaflag', 16), useAlpha: flag('imaflag', 2), calculateAlpha: flag('imaflag', 32), invertAlpha: flag('flag', 4),
    extension: pick('extend', { 1: 'EXTEND', 2: 'CLIP', 3: 'REPEAT', 4: 'CLIP_CUBE', 5: 'CHECKER' }), repeatX: num('xrepeat'), repeatY: num('yrepeat'), mirrorX: flag('flag', 128), mirrorY: flag('flag', 256),
    checkerOdd: flag('flag', 8), checkerEven: flag('flag', 16), checkerGap: num('checkerdist'), cropMinX: num('cropxmin'), cropMinY: num('cropymin'), cropMaxX: num('cropxmax'), cropMaxY: num('cropymax'),
  },
  MAGIC: { ...depth, ...turbulence },
  MARBLE: { marbleType: ours('MARBLE', 'marbleType'), ...wave, ...basis, ...soft, ...depth, ...turbulence },
  MUSGRAVE: {
    musgraveType: pick('stype', ['MULTIFRACTAL', 'RIDGED_MULTIFRACTAL', 'HYBRID_MULTIFRACTAL', 'FBM', 'HETERO_TERRAIN']), ...basis,
    dimension: num('mg_H'), lacunarity: num('mg_lacunarity'), octaves: num('mg_octaves'), offset: num('mg_offset'), gain: num('mg_gain'), noiseIntensity: num('ns_outscale'),
  },
  NOISE: {},
  STUCCI: { stucciType: ours('STUCCI', 'stucciType'), ...basis, ...soft, ...turbulence },
  VORONOI: {
    metric: pick('vn_distm', ['DISTANCE', 'DISTANCE_SQUARED', 'MANHATTAN', 'CHEBYCHEV', 'MINKOVSKY_HALF', 'MINKOVSKY_FOUR', 'MINKOVSKY']), exponent: num('vn_mexp'), colouring: pick('vn_coltype', TEXTURE_PROPS.VORONOI.colouring.options),
    noiseIntensity: num('ns_outscale'), noiseSize: num('noisesize'), weight1: num('vn_w1'), weight2: num('vn_w2'), weight3: num('vn_w3'), weight4: num('vn_w4'),
  },
  WOOD: { woodType: ours('WOOD', 'woodType'), ...wave, ...basis, ...soft, ...turbulence },
};
const COLOURS = { clamp: (x) => !((x.get('flag') ?? 0) & 1024), factorRed: num('rfac'), factorGreen: num('gfac'), factorBlue: num('bfac'), brightness: num('bright'), contrast: num('contrast'), saturation: num('saturation') };

/** One block, only what differs from a new one; null when it makes nothing. `at(pointer)` → a record of the file, `image(pointer)` → the id of a picture. `say(text)`: what is left out. */
export function readTexture(x, { at = () => null, image = () => null, say = () => {} } = {}) {
  const type = TYPES[x.get('type')];
  if (!type) return null;
  const out = { type };
  for (const [key, read] of Object.entries({ ...READ[type], ...COLOURS })) {
    const v = read(x);
    const p = TEXTURE_PROPS[type][key] ?? TEXTURE_COLOURS[key];
    if (v !== undefined && v !== p.def) out[key] = v;
  }
  if (type === 'IMAGE') { out.image = image(x.get('ima')) ?? ''; if ((x.get('imaflag') ?? 0) & 2048) say('use_normal_map'); }
  const ramp = (x.get('flag') ?? 0) & 1 ? at(x.get('coba')) : null;
  if (ramp) out.ramp = { ...defaultRamp(), ...readRamp(ramp) };
  if (x.get('use_nodes') && x.get('nodetree')) say('its nodes (the plain texture is used)');
  return out;
}

/** Reads blocks as they are asked for: (pointer) → the id in the document, or ''. */
export function textureReader(file, doc, { image, name, say, add }) {
  const made = new Map();
  return (pointer) => {
    const key = String(pointer ?? '');
    if (!made.has(key)) {
      const x = pointer == null || /^0*$/.test(key) ? null : recordAt(file, pointer);
      const read = x && readTexture(x, { at: (p) => recordAt(file, p), image, say: (text) => say(`texture ${name(pointer)}: ${text}`) });
      made.set(key, read ? add(doc, { ...read, name: name(pointer) || 'Texture' }).id : '');
    }
    return made.get(key);
  };
}

// ─────────────── the textures of particle systems, and how their children are shaped

const COORDS = { 1: 'ORCO', 8: 'GLOBAL', 16: 'UV', 32: 'OBJECT', 8192: 'STRAND' };
const BLENDS = { 0: 'MIX', 1: 'MULTIPLY', 2: 'ADD', 3: 'SUBTRACT', 4: 'DIVIDE', 5: 'DARKEN', 6: 'DIFFERENCE', 7: 'LIGHTEN', 8: 'SCREEN', 9: 'OVERLAY', 10: 'HUE', 11: 'SATURATION', 12: 'VALUE', 13: 'COLOR', 15: 'SOFT_LIGHT', 16: 'LINEAR_LIGHT' };
/** What a slot changes: the bit that turns it on, and where its strength is kept. */
const CHANGES = {
  time: [1, 'timefac'], life: [2, 'lifefac'], density: [4, 'padensfac'], size: [8, 'sizefac'], velocity: [32, 'ivelfac'], field: [64, 'fieldfac'], gravity: [1024, 'gravityfac'], damp: [2048, 'dampfac'],
  length: [16, 'lengthfac'], clump: [128, 'clumpfac'], kinkAmp: [4096, 'kinkampfac'], kinkFreq: [256, 'kinkfac'], rough: [512, 'roughfac'], twist: [8192, 'twistfac'],
};
/** The slots of a particle system's settings. `say(text)`: what is left out. */
export function readTextureSlots(file, part, { texture, link, say }) {
  const out = [];
  for (const pointer of part.pointers('mtex')) {
    const x = recordAt(file, pointer);
    const id = x && texture?.(x.get('tex'));
    if (!id) continue;
    const blend = BLENDS[x.get('blendtype') ?? 0];
    if (!blend) { say('a texture mixed in a way that is not known'); continue; }
    const slot = { ...defaultSlot(), texture: id, coords: COORDS[x.get('texco')] ?? 'UV', object: link(x.get('object')), uv: x.get('uvname') ?? '', blend, value: tidy(x.get('def_var') ?? 1), offset: x.get('ofs').map(tidy), scale: x.get('size').map(tidy) };
    for (const a of 'XYZ') slot[`axis${a}`] = ['NONE', 'X', 'Y', 'Z'][x.get(`proj${a.toLowerCase()}`) ?? 0] ?? 'NONE';
    const on = x.get('mapto') ?? 0;
    for (const [key, [bit, strength]] of Object.entries(CHANGES)) {
      if (key === 'time' || on & bit) slot[key] = (on & bit) !== 0;
      const factor = tidy(x.get(strength) ?? 1);
      if (on & bit && factor !== 1) slot[`${key}Factor`] = factor;
    }
    out.push(slot);
  }
  return out;
}

const SHAPES = {
  childLength: 'child_length', clump: 'clump_factor', clumpShape: 'clump_shape', kinkAxis: 'kink_axis', kinkAmplitude: 'kink_amplitude', kinkClump: 'kink_amplitude_clump', kinkFrequency: 'kink_frequency', kinkShape: 'kink_shape', kinkFlat: 'kink_flat', twist: 'twist',
  rough: 'roughness_1', roughSize: 'roughness_1_size', roughRandom: 'roughness_2', roughRandomSize: 'roughness_2_size', roughThreshold: 'roughness_2_threshold', roughEnd: 'roughness_endpoint', roughEndShape: 'roughness_end_shape',
  kinkSteps: 'kink_extra_steps', kinkAxisRandom: 'kink_axis_random', kinkAmplitudeRandom: 'kink_amplitude_random', clumpNoiseSize: 'clump_noise_size',
};
/** How children are shaped, only what differs from how a new system does it. `s`: the settings as scripts name them. `curve(name)`: the line drawn in a curve of the block, as text. */
export function readChildShape(s, say, curve = () => null) {
  const out = {};
  const usual = defaultChildShape();
  for (const [key, name] of Object.entries(SHAPES)) { const v = typeof s[name] === 'number' ? tidy(s[name]) : s[name]; if (v != null && v !== usual[key]) out[key] = v; }
  for (const [key, name, on] of [['clumpCurve', 'clump_curve', 'clumpByCurve'], ['roughCurve', 'roughness_curve', 'roughByCurve'], ['twistCurve', 'twist_curve', 'twistByCurve']]) {
    if (!s[`use_${name}`]) continue;
    const line = curve(name.replace('ness', '').replace('_', ''));
    if (line) Object.assign(out, { [on]: true, [key]: line }); else say(`${name} without points`);
  }
  if (s.use_clump_noise) out.clumpNoise = true;
  if (s.kink && s.kink !== 'NO') out.kink = s.kink;
  return out;
}

/** A volume pushed about by a texture; null without one, when it does nothing. */
export function readVolumeDisplace(m, { texture, link }) {
  const id = texture(m.get('texture'));
  if (!id) return null;
  const [midlevel, midlevelY, midlevelZ] = m.get('texture_mid_level').map(tidy);
  return { ...createModifier('VOLUME_DISPLACE'), texture: id, strength: tidy(m.get('strength')), midlevel, midlevelY, midlevelZ, sampleRadius: tidy(m.get('texture_sample_radius')), mapMode: ['LOCAL', 'GLOBAL', 'OBJECT'][m.get('texture_map_mode')] ?? 'LOCAL', object: link(m.get('texture_map_object')) };
}
