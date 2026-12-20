// Texture data blocks: patterns and pictures with a name, kept in doc.textures and used by modifiers, force fields, particles and brushes.
// A block is { id, name, type, …its settings }; a setting that is not there is as its definition says.
import { rampAt } from './nodes-shade.js';
import { LAYERINGS, METRICS, NOISE_BASES, cellColour, cells, layeredNoise, pushedNoise, signedNoise, sizedNoise } from './texturenoise.js';

const { sin, cos, sqrt, abs, floor, max, min, PI } = Math;

export const TEXTURE_TYPES = ['BLEND', 'CLOUDS', 'DISTORTED_NOISE', 'IMAGE', 'MAGIC', 'MARBLE', 'MUSGRAVE', 'NOISE', 'STUCCI', 'VORONOI', 'WOOD'];

const size = { def: 0.25, min: 0.0001, step: 0.05, bl: 'noise_scale' };
const basis = { def: 'BLENDER_ORIGINAL', options: NOISE_BASES, bl: 'noise_basis' };
const kind = { def: 'SOFT_NOISE', options: ['SOFT_NOISE', 'HARD_NOISE'], bl: 'noise_type' };
const depth = { def: 2, min: 0, max: 30, int: true, step: 1, bl: 'noise_depth' };
const turbulence = { def: 5, min: 0.0001, step: 0.5, bl: 'turbulence' };
const wave = { def: 'SIN', options: ['SIN', 'SAW', 'TRI'], bl: 'noise_basis_2' };
const yes = (def, bl, more) => ({ def, bl, ...more });
const ranged = (def, low, high, step, bl, more) => ({ def, min: low, max: high, step, bl, ...more });
/** The settings of each type, in the order they are shown. `bl`: the name scripts know them by. */
export const TEXTURE_PROPS = {
  BLEND: { progression: { def: 'LINEAR', options: ['LINEAR', 'QUADRATIC', 'EASING', 'DIAGONAL', 'SPHERICAL', 'QUADRATIC_SPHERE', 'RADIAL'], bl: 'progression' }, blendAxis: { def: 'HORIZONTAL', options: ['HORIZONTAL', 'VERTICAL'], bl: 'use_flip_axis' } },
  CLOUDS: { cloudColour: { def: 'GRAYSCALE', options: ['GRAYSCALE', 'COLOR'], bl: 'cloud_type' }, noiseBasis: basis, noiseType: kind, noiseSize: size, noiseDepth: depth },
  DISTORTED_NOISE: { noiseBasis: basis, distortedBy: { ...basis, bl: 'noise_distortion' }, distortAmount: ranged(1, 0, 10, 0.1, 'distortion'), noiseSize: size },
  IMAGE: {
    image: { def: '', picture: true, bl: 'image' },
    interpolate: yes(true, 'use_interpolation'), filter: { def: 'EWA', options: ['BOX', 'EWA', 'FELINE', 'AREA'], bl: 'filter_type' }, flipAxes: yes(false, 'use_flip_axis'),
    useAlpha: yes(true, 'use_alpha'), calculateAlpha: yes(false, 'use_calculate_alpha', { when: (x) => x.useAlpha !== false }), invertAlpha: yes(false, 'invert_alpha'),
    extension: { def: 'REPEAT', options: ['EXTEND', 'CLIP', 'CLIP_CUBE', 'REPEAT', 'CHECKER'], bl: 'extension' },
    repeatX: ranged(1, 1, 512, 1, 'repeat_x', { int: true, when: (x) => (x.extension ?? 'REPEAT') === 'REPEAT' }), repeatY: ranged(1, 1, 512, 1, 'repeat_y', { int: true, when: (x) => (x.extension ?? 'REPEAT') === 'REPEAT' }),
    mirrorX: yes(false, 'use_mirror_x', { when: (x) => (x.extension ?? 'REPEAT') === 'REPEAT' }), mirrorY: yes(false, 'use_mirror_y', { when: (x) => (x.extension ?? 'REPEAT') === 'REPEAT' }),
    checkerEven: yes(false, 'use_checker_even', { when: (x) => x.extension === 'CHECKER' }), checkerOdd: yes(true, 'use_checker_odd', { when: (x) => x.extension === 'CHECKER' }), checkerGap: ranged(0, 0, 0.99, 0.05, 'checker_distance', { when: (x) => x.extension === 'CHECKER' }),
    cropMinX: ranged(0, -10, 10, 0.05, 'crop_min_x'), cropMinY: ranged(0, -10, 10, 0.05, 'crop_min_y'), cropMaxX: ranged(1, -10, 10, 0.05, 'crop_max_x'), cropMaxY: ranged(1, -10, 10, 0.05, 'crop_max_y'),
  },
  MAGIC: { noiseDepth: { ...depth }, turbulence },
  MARBLE: { marbleType: { def: 'SOFT', options: ['SOFT', 'SHARP', 'SHARPER'], bl: 'marble_type' }, waveShape: wave, noiseBasis: basis, noiseType: kind, noiseSize: size, noiseDepth: depth, turbulence },
  MUSGRAVE: {
    musgraveType: { def: 'MULTIFRACTAL', options: Object.keys(LAYERINGS), bl: 'musgrave_type' }, noiseBasis: basis, noiseSize: size,
    dimension: ranged(1, 0.0001, 2, 0.1, 'dimension_max'), lacunarity: ranged(2, 0, 6, 0.1, 'lacunarity'), octaves: ranged(2, 0, 8, 0.5, 'octaves'),
    offset: ranged(1, 0, 6, 0.1, 'offset', { when: (x) => ['HETERO_TERRAIN', 'HYBRID_MULTIFRACTAL', 'RIDGED_MULTIFRACTAL'].includes(x.musgraveType) }), gain: ranged(1, 0, 6, 0.1, 'gain', { when: (x) => ['HYBRID_MULTIFRACTAL', 'RIDGED_MULTIFRACTAL'].includes(x.musgraveType) }),
    noiseIntensity: ranged(1, 0, 10, 0.1, 'noise_intensity'),
  },
  NOISE: {},
  STUCCI: { stucciType: { def: 'PLASTIC', options: ['PLASTIC', 'WALL_IN', 'WALL_OUT'], bl: 'stucci_type' }, noiseBasis: basis, noiseType: kind, noiseSize: size, turbulence },
  VORONOI: {
    metric: { def: 'DISTANCE', options: Object.keys(METRICS), bl: 'distance_metric' }, exponent: ranged(2.5, 0.01, 10, 0.1, 'minkovsky_exponent', { when: (x) => x.metric === 'MINKOVSKY' }),
    colouring: { def: 'INTENSITY', options: ['INTENSITY', 'POSITION', 'POSITION_OUTLINE', 'POSITION_OUTLINE_INTENSITY'], bl: 'color_mode' },
    noiseIntensity: ranged(1, 0.01, 10, 0.1, 'noise_intensity'), noiseSize: size,
    weight1: ranged(1, -2, 2, 0.1, 'weight_1'), weight2: ranged(0, -2, 2, 0.1, 'weight_2'), weight3: ranged(0, -2, 2, 0.1, 'weight_3'), weight4: ranged(0, -2, 2, 0.1, 'weight_4'),
  },
  WOOD: { woodType: { def: 'BANDS', options: ['BANDS', 'RINGS', 'BANDNOISE', 'RINGNOISE'], bl: 'wood_type' }, waveShape: wave, ...Object.fromEntries(Object.entries({ noiseBasis: basis, noiseType: kind, noiseSize: size, turbulence }).map(([k, p]) => [k, { ...p, when: (x) => (x.woodType ?? 'BANDS').endsWith('NOISE') }])) },
};
/** What every texture has: its colours. */
export const TEXTURE_COLOURS = {
  ramp: { def: null }, clamp: yes(false, 'use_clamp'), factorRed: ranged(1, 0, 2, 0.05, 'factor_red'), factorGreen: ranged(1, 0, 2, 0.05, 'factor_green'), factorBlue: ranged(1, 0, 2, 0.05, 'factor_blue'),
  brightness: ranged(1, 0, 2, 0.05, 'intensity'), contrast: ranged(1, 0, 5, 0.05, 'contrast'), saturation: ranged(1, 0, 2, 0.05, 'saturation'),
};
export const defaultRamp = () => ({ use: true, stops: [{ pos: 0, color: [0, 0, 0], alpha: 0 }, { pos: 1, color: [1, 1, 1], alpha: 1 }], interpolation: 'LINEAR', color_mode: 'RGB', hue_interpolation: 'NEAR' });

export const findTexture = (doc, id) => (id ? (doc.textures ?? []).find((x) => x.id === id) ?? null : null);

let pictures = {};
/** The decoded pictures (id → { width, height, rgba }) that textures read when they are not given any: the application hands over its own. */
export const setTextureImages = (images) => { pictures = images ?? {}; };
export const textureImage = (id) => pictures[id] ?? null;
/** How many of them can be seen: what was made without one is made again when it comes. */
export const texturesReady = () => { let n = 0; for (const id in pictures) if (pictures[id]?.rgba) n++; return n; };
/** Whether a picture texture can be seen yet; others always can. */
export const textureReady = (texture) => texture?.type !== 'IMAGE' || Boolean(pictures[texture.image]?.rgba);

// ─────────────── patterns: each makes (x, y, z) → an amount, or { colour, amount, alpha }

const WAVES = {
  SIN: (a) => 0.5 + 0.5 * sin(a),
  SAW: (a) => { const b = a / (2 * PI); const t = b - Math.trunc(b); return t < 0 ? t + 1 : t; },
  TRI: (a) => { const b = a / (2 * PI); return 1 - 2 * abs(floor(b + 0.5) - b); },
};
const BLENDS = {
  LINEAR: (x) => (1 + x) / 2, QUADRATIC: (x) => max(0, (1 + x) / 2) ** 2, EASING: (x) => { const t = max(0, min(1, (1 + x) / 2)); return t * t * (3 - 2 * t); },
  DIAGONAL: (x, y) => (2 + x + y) / 4, RADIAL: (x, y) => Math.atan2(y, x) / (2 * PI) + 0.5,
  SPHERICAL: (x, y, z) => max(0, 1 - sqrt(x * x + y * y + z * z)), QUADRATIC_SPHERE: (x, y, z) => max(0, 1 - sqrt(x * x + y * y + z * z)) ** 2,
};

const out = { colour: [0, 0, 0], amount: 0, alpha: 1 };
const coloured = (r, g, b, amount, alpha = 1) => { out.colour[0] = r; out.colour[1] = g; out.colour[2] = b; out.amount = amount; out.alpha = alpha; return out; };
/** A repeatable number of a place, 0…1. */
function speck(x, y, z, n) {
  let h = Math.imul(floor(x * 8191) | 0, 374761393) ^ Math.imul(floor(y * 8191) | 0, 668265263) ^ Math.imul(floor(z * 8191) | 0, 2147483629) ^ Math.imul(n + 1, 961748927);
  h = Math.imul(h ^ (h >>> 15), 2246822519); h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const PATTERNS = {
  BLEND: (s) => { const f = BLENDS[s.progression]; return s.blendAxis === 'VERTICAL' ? (x, y, z) => f(y, x, z) : f; },
  CLOUDS: (s) => {
    const f = layeredNoise(s.noiseBasis, s.noiseSize, s.noiseType === 'HARD_NOISE', s.noiseDepth);
    return s.cloudColour === 'COLOR' ? (x, y, z) => { const a = f(x, y, z); return coloured(a, f(y, x, z), f(y, z, x), a); } : f;
  },
  DISTORTED_NOISE: (s) => { const f = pushedNoise(s.noiseBasis, s.distortedBy, s.distortAmount); const k = 1 / s.noiseSize; return (x, y, z) => f(x * k, y * k, z * k); },
  MAGIC: (s) => {
    const strong = s.turbulence / 5;
    return (p, q, r) => {
      let [x, y, z, d] = [sin((p + q + r) * 5), cos((-p + q - r) * 5), -cos((-p - q + r) * 5), strong];
      if (s.noiseDepth > 0) {
        x *= d; y *= d; z *= d;
        y = -cos(x - y + z) * d;
        for (let n = 1; n < min(10, s.noiseDepth); n++) MAGIC_STEPS[n - 1](x, y, z, d, (a, b, c) => { [x, y, z] = [a, b, c]; });
      }
      if (d !== 0) { d *= 2; x /= d; y /= d; z /= d; }
      const c = [0.5 - x, 0.5 - y, 0.5 - z];
      return coloured(c[0], c[1], c[2], (c[0] + c[1] + c[2]) / 3);
    };
  },
  MARBLE: (s) => {
    const [f, w] = [layeredNoise(s.noiseBasis, s.noiseSize, s.noiseType === 'HARD_NOISE', s.noiseDepth), WAVES[s.waveShape]];
    const sharp = s.marbleType === 'SHARP' ? 0.5 : s.marbleType === 'SHARPER' ? 0.25 : 1;
    return (x, y, z) => w(5 * (x + y + z) + s.turbulence * f(x, y, z)) ** sharp;
  },
  MUSGRAVE: (s) => { const f = LAYERINGS[s.musgraveType](signedNoise(s.noiseBasis), s); const k = 1 / s.noiseSize; return (x, y, z) => s.noiseIntensity * f(x * k, y * k, z * k); },
  NOISE: () => (x, y, z) => [0, 1, 2].reduce((a, n) => (a * floor(speck(x, y, z, n) * 4)) / 3, 1),
  STUCCI: (s) => {
    const f = sizedNoise(s.noiseBasis, s.noiseSize, s.noiseType === 'HARD_NOISE');
    const push = s.turbulence / 200;
    return (x, y, z) => { const a = f(x, y, z + (s.stucciType === 'PLASTIC' ? push : push * f(x, y, z) ** 2)); return s.stucciType === 'WALL_OUT' ? 1 - a : a; };
  },
  VORONOI: (s) => {
    const w = [s.weight1, s.weight2, s.weight3, s.weight4].map(abs);
    const all = w.reduce((a, b) => a + b, 0);
    const scale = all ? s.noiseIntensity / all : s.noiseIntensity;
    const k = 1 / s.noiseSize;
    return (x, y, z) => {
      const { far, at } = cells(x * k, y * k, z * k, s.metric, s.exponent);
      const amount = scale * abs(s.weight1 * far[0] + s.weight2 * far[1] + s.weight3 * far[2] + s.weight4 * far[3]);
      if (s.colouring === 'INTENSITY') return amount;
      const sum = [0, 0, 0];
      const line = min(1, (far[1] - far[0]) * 10);
      for (let n = 0; n < 4; n++) { const c = cellColour(at[n * 3], at[n * 3 + 1], at[n * 3 + 2]); for (let q = 0; q < 3; q++) sum[q] += w[n] * c[q]; }
      const by = s.colouring === 'POSITION' ? scale : s.colouring === 'POSITION_OUTLINE' ? line * scale : line * amount;
      return coloured(sum[0] * by, sum[1] * by, sum[2] * by, amount);
    };
  },
  WOOD: (s) => {
    const [f, w] = [sizedNoise(s.noiseBasis, s.noiseSize, s.noiseType === 'HARD_NOISE'), WAVES[s.waveShape]];
    const along = s.woodType.startsWith('RING') ? (x, y, z) => sqrt(x * x + y * y + z * z) * 20 : (x, y, z) => (x + y + z) * 10;
    return s.woodType.endsWith('NOISE') ? (x, y, z) => w(along(x, y, z) + s.turbulence * f(x, y, z)) : (x, y, z) => w(along(x, y, z));
  },
  IMAGE: (s, images) => picture(s, images?.[s.image]),
};
const MAGIC_STEPS = [
  (x, y, z, d, set) => set(cos(x - y - z) * d, y, z), (x, y, z, d, set) => set(x, y, sin(-x - y - z) * d), (x, y, z, d, set) => set(-cos(-x + y - z) * d, y, z), (x, y, z, d, set) => set(x, -sin(-x + y + z) * d, z),
  (x, y, z, d, set) => set(x, -cos(-x + y + z) * d, z), (x, y, z, d, set) => set(cos(x + y + z) * d, y, z), (x, y, z, d, set) => set(x, y, sin(x + y - z) * d), (x, y, z, d, set) => set(-cos(-x - y + z) * d, y, z), (x, y, z, d, set) => set(x, -sin(x - y + z) * d, z),
];

const toLight = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** Which pixels make up the colour at a place of a picture, and how much of each: a square around it, or a disc whose middle counts most. */
const square = (half) => (x, y, each) => {
  const span = (v) => { const list = []; for (let i = floor(v - half); i < v + half; i++) { const part = min(v + half, i + 1) - max(v - half, i); if (part > 0) list.push([i, part / (2 * half)]); } return list; };
  for (const [j, b] of span(y)) for (const [i, a] of span(x)) each(i, j, a * b);
};
const DISC = Float64Array.from({ length: 256 }, (_, i) => Math.exp((-2 * i) / 255) - Math.exp(-2));
const round = (radius2) => (x, y, each) => {
  const reach = sqrt(radius2);
  const list = [];
  let sum = 0;
  for (let j = Math.ceil(y - 0.5 - reach); j <= y - 0.5 + reach; j++) for (let i = Math.ceil(x - 0.5 - reach); i <= x - 0.5 + reach; i++) {
    const q = ((i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2) / radius2;
    if (q < 1) { const weight = DISC[floor(q * 256)]; list.push([i, j, weight]); sum += weight; }
  }
  for (const [i, j, weight] of list) each(i, j, weight / sum);
};
/** A picture over the square from −1 to 1. `image`: { width, height, rgba } as decoded, its first row at the top. */
function picture(s, image) {
  if (!image?.rgba) return null;
  const { width: w, height: h, rgba } = image;
  const pixel = [0, 0, 0, 0];
  const add = (x, y, weight) => { const o = ((h - 1 - y) * w + x) * 4; const a = rgba[o + 3] / 255; pixel[3] += a * weight; for (let k = 0; k < 3; k++) pixel[k] += (rgba[o + k] / 255) * a * weight; };
  // Past an edge the picture starts again, except where it turns back like a mirror: there the last pixels go on.
  const [overX, overY] = [s.mirrorX, s.mirrorY].map((mirror) => s.extension === 'REPEAT' && !mirror);
  const gather = s.filter === 'EWA' ? round(s.interpolate ? 1.5625 : 0.765625) : s.filter === 'BOX' ? square(s.interpolate ? 0.5 : 1e-4) : s.interpolate ? square(0.5) : (x, y, each) => each(floor(x), floor(y), 1);
  return (px, py, pz) => {
    let [fx, fy] = [(px + 1) / 2, (py + 1) / 2];
    pixel.fill(0);
    if (s.extension === 'REPEAT') {
      // Only the box turns every other picture round; the other filters merely end it at its edges.
      const fold = (v, n, mirror) => { if (n < 2 && (!mirror || s.filter === 'BOX')) return v; const all = v * n; const f = all - floor(all); return mirror && s.filter === 'BOX' && floor(all) & 1 ? 1 - f : f; };
      fx = fold(fx, s.repeatX, s.mirrorX); fy = fold(fy, s.repeatY, s.mirrorY);
    }
    if (s.cropMinX !== 0 || s.cropMaxX !== 1) fx = s.cropMinX + fx * (s.cropMaxX - s.cropMinX);
    if (s.cropMinY !== 0 || s.cropMaxY !== 1) fy = s.cropMinY + fy * (s.cropMaxY - s.cropMinY);
    if (s.flipAxes) [fx, fy] = [fy, fx];
    const nothing = () => coloured(0, 0, 0, 0, 0);
    if (s.extension === 'CHECKER') {
      const [i, j] = [floor(fx), floor(fy)];
      const odd = Boolean((i + j) & 1);
      if (odd ? !s.checkerEven : !s.checkerOdd) return nothing();
      fx -= i; fy -= j;
      if (s.checkerGap) { fx = (fx - 0.5) / (1 - s.checkerGap) + 0.5; fy = (fy - 0.5) / (1 - s.checkerGap) + 0.5; }
    }
    if (s.extension === 'CLIP_CUBE' && (fx < 0 || fy < 0 || fx > 1 || fy > 1 || pz < -1 || pz > 1)) return nothing();
    if ((s.extension === 'CLIP' || s.extension === 'CHECKER') && (fx < 0 || fy < 0 || fx > 1 || fy > 1)) return nothing();
    const place = (v, n, over) => (over ? ((v % n) + n) % n : max(0, min(n - 1, v)));
    if (!overX) fx = max(0, min(1, fx));
    if (!overY) fy = max(0, min(1, fy));
    gather(fx * w, fy * h, (i, j, weight) => { add(place(i, w, overX), place(j, h, overY), weight); });
    let [r, g, b, a] = pixel;
    if (!s.useAlpha) a = 1; else if (s.calculateAlpha) a = max(r, g, b);
    const amount = a;
    if (s.invertAlpha) a = 1 - a;
    if (s.useAlpha && !s.calculateAlpha && a !== 1 && a > 1e-4) { r /= a; g /= a; b /= a; }
    return coloured(r, g, b, amount, a);
  };
}

// ─────────────── colours

const toHsv = ([r, g, b]) => {
  const [high, low] = [max(r, g, b), min(r, g, b)];
  const d = high - low;
  const h = !d ? 0 : high === r ? ((g - b) / d + 6) % 6 : high === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, high ? d / high : 0, high];
};
const fromHsv = ([h, s, v]) => [abs(h * 6 - 3) - 1, 2 - abs(h * 6 - 2), 2 - abs(h * 6 - 4)].map((x) => ((max(0, min(1, x)) - 1) * s + 1) * v);
const TOOLS = { rgbToHsv: toHsv, hsvToRgb: fromHsv };

/** A colour ramp at a place: [r, g, b, a]. */
export const rampColour = (ramp, x) => rampAt(ramp, x, TOOLS);

/** Every setting a texture has, those it does not say included. */
export const textureSettings = (texture) => Object.fromEntries(Object.entries({ ...TEXTURE_PROPS[texture.type], ...TEXTURE_COLOURS }).map(([k, p]) => [k, texture[k] ?? p.def]));

/**
 * A texture made ready for many places: (x, y, z) → { r, g, b, a, intensity, tin }, used again by the next call; null when there is none (or its picture is
 * not there). `texture`: a block or its id. `tin`: the amount before its colours were averaged, as scripts see it.
 */
export function textureSampler(doc, images, texture) {
  const block = typeof texture === 'string' ? findTexture(doc, texture) : texture;
  if (!block || !PATTERNS[block.type]) return null;
  const s = textureSettings(block);
  const pattern = PATTERNS[block.type](s, images ?? pictures);
  if (!pattern) return null;
  const result = { r: 0, g: 0, b: 0, a: 1, intensity: 0, tin: 0 };
  const turned = (v, factor) => { const x = factor * ((v - 0.5) * s.contrast + s.brightness - 0.5); return x; };
  const ramp = s.ramp?.use ? s.ramp : null;
  return (x, y, z) => {
    const got = pattern(x, y, z);
    let c = null;
    let amount;
    let a = 1;
    if (typeof got === 'number') {
      amount = block.type === 'STUCCI' ? max(0, got) : turned(got, 1);
      if (s.clamp) amount = max(0, min(1, amount));
    } else {
      ({ amount, alpha: a } = got);
      c = [turned(got.colour[0], s.factorRed), turned(got.colour[1], s.factorGreen), turned(got.colour[2], s.factorBlue)];
      if (s.clamp) c = c.map((v) => max(0, v));
      if (s.saturation !== 1) { const q = toHsv(c); q[1] *= s.saturation; c = fromHsv(q); if (s.clamp && s.saturation > 1) c = c.map((v) => max(0, v)); }
    }
    if (ramp) { const q = rampAt(ramp, amount, TOOLS); c = q.slice(0, 3); a = q[3]; }
    // A picture's colours are made into light at the very end.
    if (block.type === 'IMAGE') c = c.map(toLight);
    result.tin = amount;
    [result.r, result.g, result.b] = c ?? [amount, amount, amount];
    result.a = a;
    result.intensity = c ? (c[0] + c[1] + c[2]) / 3 : amount;
    result.plain = !c;
    return result;
  };
}
/** A texture at one place, as a fresh answer. */
export const sampleTexture = (doc, images, texture, [x, y, z]) => { const f = textureSampler(doc, images, texture); return f ? { ...f(x, y, z) } : null; };
