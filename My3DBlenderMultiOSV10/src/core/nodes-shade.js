// The full set of shader, texture, colour, vector and converter nodes. Merged over the first set in nodes.js: types that were there
// keep their ids and socket names, and a node saved before a setting existed looks as it did. `bl` is the node's id in .blend files,
// `flags` are its on/off settings, `fields` its other settings ({ kind: 'int'|'float'|'angle'|'vector'|'text'|'object'|'uv'|'area', … }),
// `shows` says which settings count now, `sockets` which sockets do.
import { v3 } from './mesh.js';
import { brickTexture, checkerAt, gaborTexture, gradientTexture, GRADIENTS, FRACTALS, magicTexture, noiseTexture, VORONOI_FEATURES, VORONOI_METRICS, voronoiTexture, waveTexture, whiteNoise } from './noisetex.js';
import { mapped } from './curvemap.js';
import { shadeAt, shadeTables } from './gn/mapping.js';
import { parseIES, iesAt } from './ies.js';
import { skyColor } from './sky.js';
import { mixExtras, pickExtras } from './surface.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const fract = (x) => x - Math.floor(x);
const wrap = (x, hi, lo) => { const r = hi - lo; return r ? x - r * Math.floor((x - lo) / r) : lo; };
const smoothMin = (a, b, c) => { if (c === 0) return Math.min(a, b); const h = Math.max(c - Math.abs(a - b), 0) / c; return Math.min(a, b) - h * h * h * c * (1 / 6); };

/** Math node: every operation, and how many numbers it takes. */
export const MATH_OPS = {
  ADD: [2, (a, b) => a + b], SUBTRACT: [2, (a, b) => a - b], MULTIPLY: [2, (a, b) => a * b], DIVIDE: [2, (a, b) => (b ? a / b : 0)], MULTIPLY_ADD: [3, (a, b, c) => a * b + c],
  POWER: [2, (a, b) => { const v = a ** b; return Number.isFinite(v) ? v : 0; }], LOGARITHM: [2, (a, b) => (a > 0 && b > 0 && b !== 1 ? Math.log(a) / Math.log(b) : 0)], SQRT: [1, (a) => Math.sqrt(Math.max(0, a))], INVERSE_SQRT: [1, (a) => (a > 0 ? 1 / Math.sqrt(a) : 0)], ABSOLUTE: [1, Math.abs], EXPONENT: [1, Math.exp],
  MINIMUM: [2, (a, b) => Math.min(a, b)], MAXIMUM: [2, (a, b) => Math.max(a, b)], LESS_THAN: [2, (a, b) => (a < b ? 1 : 0)], GREATER_THAN: [2, (a, b) => (a > b ? 1 : 0)], SIGN: [1, Math.sign], COMPARE: [3, (a, b, c) => (Math.abs(a - b) <= Math.max(c, 1e-5) ? 1 : 0)], SMOOTH_MIN: [3, smoothMin], SMOOTH_MAX: [3, (a, b, c) => -smoothMin(-a, -b, c)],
  ROUND: [1, (a) => Math.floor(a + 0.5)], FLOOR: [1, Math.floor], CEIL: [1, Math.ceil], TRUNC: [1, Math.trunc], FRACT: [1, fract], MODULO: [2, (a, b) => (b ? a % b : 0)], FLOORED_MODULO: [2, (a, b) => (b ? a - Math.floor(a / b) * b : 0)], WRAP: [3, wrap], SNAP: [2, (a, b) => (b ? Math.floor(a / b) * b : 0)], PINGPONG: [2, (a, b) => (b ? Math.abs(fract((a - b) / (b * 2)) * b * 2 - b) : 0)],
  SINE: [1, Math.sin], COSINE: [1, Math.cos], TANGENT: [1, Math.tan], ARCSINE: [1, (a) => Math.asin(Math.max(-1, Math.min(1, a)))], ARCCOSINE: [1, (a) => Math.acos(Math.max(-1, Math.min(1, a)))], ARCTANGENT: [1, Math.atan], ARCTAN2: [2, Math.atan2], SINH: [1, Math.sinh], COSH: [1, Math.cosh], TANH: [1, Math.tanh], RADIANS: [1, (a) => (a * Math.PI) / 180], DEGREES: [1, (a) => (a * 180) / Math.PI],
};
const each = (fn) => (a, b, c) => [0, 1, 2].map((k) => fn(a[k], b?.[k], c?.[k]));
const refract = (i, n, eta) => { const d = v3.dot(n, i); const k = 1 - eta * eta * (1 - d * d); return k < 0 ? [0, 0, 0] : v3.sub(v3.mul(i, eta), v3.mul(n, eta * d + Math.sqrt(k))); };
/** Vector Math: sockets it takes, whether it answers a number, the function (vectors a, b, c and the scale s). */
export const VECTOR_OPS = {
  ADD: ['AB', 0, v3.add], SUBTRACT: ['AB', 0, v3.sub], MULTIPLY: ['AB', 0, each((a, b) => a * b)], DIVIDE: ['AB', 0, each((a, b) => (b ? a / b : 0))], MULTIPLY_ADD: ['ABC', 0, each((a, b, c) => a * b + c)],
  CROSS_PRODUCT: ['AB', 0, v3.cross], PROJECT: ['AB', 0, (a, b) => { const l = v3.dot(b, b); return l ? v3.mul(b, v3.dot(a, b) / l) : [0, 0, 0]; }], REFLECT: ['AB', 0, (a, b) => { const n = v3.norm(b); return v3.sub(a, v3.mul(n, 2 * v3.dot(a, n))); }], REFRACT: ['ABS', 0, (a, b, c, s) => refract(a, v3.norm(b), s)], FACEFORWARD: ['ABC', 0, (a, b, c) => (v3.dot(c, b) < 0 ? a : v3.mul(a, -1))],
  DOT_PRODUCT: ['AB', 1, v3.dot], DISTANCE: ['AB', 1, v3.dist], LENGTH: ['A', 1, v3.len], SCALE: ['AS', 0, (a, b, c, s) => v3.mul(a, s)], NORMALIZE: ['A', 0, v3.norm],
  ABSOLUTE: ['A', 0, each(Math.abs)], POWER: ['AB', 0, each(MATH_OPS.POWER[1])], SIGN: ['A', 0, each(Math.sign)], MINIMUM: ['AB', 0, each(MATH_OPS.MINIMUM[1])], MAXIMUM: ['AB', 0, each(MATH_OPS.MAXIMUM[1])], FLOOR: ['A', 0, each(Math.floor)], CEIL: ['A', 0, each(Math.ceil)], FRACTION: ['A', 0, each(fract)], MODULO: ['AB', 0, each((a, b) => (b ? a % b : 0))], WRAP: ['ABC', 0, each(wrap)], SNAP: ['AB', 0, each((a, b) => (b ? Math.floor(a / b) * b : 0))],
  SINE: ['A', 0, each(Math.sin)], COSINE: ['A', 0, each(Math.cos)], TANGENT: ['A', 0, each(Math.tan)],
};
/** Names two operations had before. */
export const OLD_VECTOR = { CROSS: 'CROSS_PRODUCT', DOT: 'DOT_PRODUCT' };

/** A curve through points, flat past its ends, smooth unless a point says 'VECTOR'. `points`: [[x, y, 'AUTO'|'VECTOR'?], …] by x. */
export function curveValue(points, x) {
  const n = points.length;
  if (!n) return x;
  if (x <= points[0][0]) return points[0][1];
  if (x >= points[n - 1][0]) return points[n - 1][1];
  let i = 0;
  while (i < n - 2 && x > points[i + 1][0]) i++;
  const [a, b] = [points[i], points[i + 1]];
  const w = b[0] - a[0];
  if (w <= 1e-9) return b[1];
  const t = (x - a[0]) / w;
  const slope = (k) => {
    if (points[k][2] === 'VECTOR' || k === 0 || k === n - 1) return (b[1] - a[1]) / w;
    const [p, c, q] = [points[k - 1], points[k], points[k + 1]];
    const [s0, s1] = [(c[1] - p[1]) / (c[0] - p[0] || 1e-9), (q[1] - c[1]) / (q[0] - c[0] || 1e-9)];
    return s0 * s1 <= 0 ? 0 : (2 * s0 * s1) / (s0 + s1);
  };
  const [m0, m1] = [slope(i) * w, slope(i + 1) * w];
  const [t2, t3] = [t * t, t * t * t];
  return (2 * t3 - 3 * t2 + 1) * a[1] + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * b[1] + (t3 - t2) * m1;
}
/** The same for a node: drawn as its `extend` says; 'OLD' is the line of files from before that setting. */
export const nodeCurve = (node, points, x) => { const how = node.values?.extend ?? 'OLD'; return how === 'OLD' ? curveValue(points, x) : mapped(points, x, -Infinity, Infinity, how); };
/** A node's curves at once, [x, …] → [y, …]: through the one of them all first, then each its own. Files from before `extend` go the other way round. */
const nodeCurves = (node, names, list, all = null, floor = 0) => {
  const k = node.values?.curves ?? NO_CURVES; const how = node.values?.extend ?? 'OLD'; const line = [[floor, floor], [1, 1]];
  if (how === 'OLD') return list.map((x, i) => { const y = curveValue(k[names[i]] ?? line, x); return all ? curveValue(k[all] ?? line, y) : y; });
  const made = shadeTables(k, names, all, how, floor); return list.map((x, i) => shadeAt(made, i, x));
};
const NO_CURVES = {};
const LINE = [[0, 0], [1, 1]];
const WIDE = [[-1, -1], [1, 1]];

export function rgbToHsl([r, g, b]) {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-9) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
export function hslToRgb([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  return [Math.abs(h * 6 - 3) - 1, 2 - Math.abs(h * 6 - 2), 2 - Math.abs(h * 6 - 4)].map((x) => (clamp01(x) - 0.5) * c + l);
}

/** A colour ramp at a place: [r, g, b, a]. `values`: { stops: [{ pos, color, alpha? }], interpolation, color_mode, hue_interpolation }. */
export function rampAt(values, f, { rgbToHsv, hsvToRgb }) {
  const stops = [...(values?.stops ?? [{ pos: 0, color: [0, 0, 0] }, { pos: 1, color: [1, 1, 1] }])].sort((a, b) => a.pos - b.pos);
  const rgba = (s) => [...s.color.slice(0, 3), s.alpha ?? 1];
  const x = clamp01(f);
  const n = stops.length;
  // A B-spline only comes near its stops, the first and the last one too.
  const near = n > 1 && values?.interpolation === 'B_SPLINE' && (values?.color_mode ?? 'RGB') === 'RGB';
  if (!near && x <= stops[0].pos) return rgba(stops[0]);
  if (!near && x >= stops[n - 1].pos) return rgba(stops[n - 1]);
  let i = 0;
  while (i < n - 2 && x >= stops[i + 1].pos) i++;
  const [a, b] = [stops[i], stops[i + 1]];
  let t = clamp01((x - a.pos) / (b.pos - a.pos || 1));
  const mode = values?.color_mode ?? 'RGB';
  const how = mode === 'RGB' ? values?.interpolation ?? 'LINEAR' : 'LINEAR';
  if (how === 'CONSTANT') return rgba(a);
  if (how === 'CARDINAL' || how === 'B_SPLINE') {
    const at = (k) => rgba(stops[Math.max(0, Math.min(n - 1, k))]);
    const p = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const [t2, t3] = [t * t, t * t * t];
    const w = how === 'CARDINAL' ? [-0.71 * t3 + 1.42 * t2 - 0.71 * t, 1.29 * t3 - 2.29 * t2 + 1, -1.29 * t3 + 1.58 * t2 + 0.71 * t, 0.71 * t3 - 0.71 * t2] : [(1 - t) ** 3 / 6, (3 * t3 - 6 * t2 + 4) / 6, (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6];
    return [0, 1, 2, 3].map((k) => clamp01(p[0][k] * w[0] + p[1][k] * w[1] + p[2][k] * w[2] + p[3][k] * w[3]));
  }
  if (how === 'EASE') t = t * t * (3 - 2 * t);
  const [p, q] = [rgba(a), rgba(b)];
  if (mode === 'RGB') return p.map((v, k) => v + (q[k] - v) * t);
  const [to, from] = mode === 'HSV' ? [rgbToHsv, hsvToRgb] : [rgbToHsl, hslToRgb];
  const [u, v] = [to(p), to(q)];
  let dh = v[0] - u[0];
  const way = values?.hue_interpolation ?? 'NEAR';
  if (way === 'NEAR') dh -= Math.round(dh); else if (way === 'FAR') { dh -= Math.round(dh); if (dh) dh += dh > 0 ? -1 : 1; } else if (way === 'CCW') { if (dh < 0) dh += 1; } else if (dh > 0) dh -= 1;
  return [...from([fract(u[0] + dh * t), u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t]), p[3] + (q[3] - p[3]) * t];
}

const BLENDS = {
  MIX: (a, b) => b, DARKEN: Math.min, MULTIPLY: (a, b) => a * b, BURN: null, LIGHTEN: Math.max, SCREEN: null, DODGE: null, ADD: (a, b) => a + b, OVERLAY: null,
  SOFT_LIGHT: (a, b) => (1 - a) * b * a + a * (1 - (1 - b) * (1 - a)), LINEAR_LIGHT: (a, b) => a + 2 * b - 1, DIFFERENCE: (a, b) => Math.abs(a - b), EXCLUSION: null, SUBTRACT: (a, b) => a - b, DIVIDE: (a, b) => (b ? a / b : a),
};
export const BLEND_TYPES = [...Object.keys(BLENDS), 'HUE', 'SATURATION', 'COLOR', 'VALUE'];
/** Two colours blended by a factor, in any of the blend modes. */
export function blendColors(mode, a, b, t, { rgbToHsv, hsvToRgb }) {
  const fn = BLENDS[mode];
  if (fn) return a.map((x, k) => x + (fn(x, b[k]) - x) * t);
  // These four move the second colour by the factor first.
  if (mode === 'BURN') return a.map((x, k) => { const d = 1 - t + t * b[k]; return d <= 0 ? 0 : clamp01(1 - (1 - x) / d); });
  if (mode === 'DODGE') return a.map((x, k) => { if (x === 0) return 0; const d = 1 - t * b[k]; return d <= 0 ? 1 : Math.min(1, x / d); });
  if (mode === 'OVERLAY') return a.map((x, k) => (x < 0.5 ? x * (1 - t + 2 * t * b[k]) : 1 - (1 - t + 2 * t * (1 - b[k])) * (1 - x)));
  if (mode === 'SCREEN') return a.map((x, k) => 1 - (1 - t + t * (1 - b[k])) * (1 - x));
  if (mode === 'EXCLUSION') return a.map((x, k) => Math.max(0, x + (b[k] - 2 * x * b[k]) * t));
  const [p, q] = [rgbToHsv(a), rgbToHsv(b)];
  if (mode === 'SATURATION') return p[1] ? hsvToRgb([p[0], (1 - t) * p[1] + t * q[1], p[2]]) : a;
  if (mode === 'VALUE') return hsvToRgb([p[0], p[1], (1 - t) * p[2] + t * q[2]]);
  if (!q[1]) return a;
  const out = hsvToRgb(mode === 'HUE' ? [q[0], p[1], p[2]] : [q[0], q[1], p[2]]);
  return a.map((x, k) => x + (out[k] - x) * t);
}

const eulerTurn = ([x, y, z], [a, b, c]) => {
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  [y, z] = [y * ca - z * sa, y * sa + z * ca];
  [x, z] = [x * cb + z * sb, -x * sb + z * cb];
  return [x * cc - y * sc, x * sc + y * cc, z];
};
const eulerBack = ([x, y, z], [a, b, c]) => {
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  [x, y] = [x * cc + y * sc, -x * sc + y * cc];
  [x, z] = [x * cb - z * sb, x * sb + z * cb];
  return [x, y * ca + z * sa, -y * sa + z * ca];
};
/** A 3×4 matrix, row after row, on a point (w 1) or a direction (w 0). */
export const through = (m, p, w) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3] * w, m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7] * w, m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11] * w];
/** A normal through the matrix whose inverse is `m`. */
export const backNormal = (m, n) => v3.norm([m[0] * n[0] + m[4] * n[1] + m[8] * n[2], m[1] * n[0] + m[5] * n[1] + m[9] * n[2], m[2] * n[0] + m[6] * n[1] + m[10] * n[2]]);

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
/** A picture's colour at u, v: [r, g, b, a], linear. `img`: { width, height, rgba } bytes or { data } floats, top row first. */
export function samplePicture(img, u, v, { interpolation = 'Linear', extension = 'REPEAT', raw = false } = {}) {
  const { width: w, height: h } = img;
  const fit = (i, n) => {
    if (extension === 'REPEAT') return ((i % n) + n) % n;
    if (extension === 'MIRROR') { const m = ((i % (2 * n)) + 2 * n) % (2 * n); return m < n ? m : 2 * n - 1 - m; }
    if (extension === 'CLIP' && (i < 0 || i >= n)) return -1;
    return Math.max(0, Math.min(n - 1, i));
  };
  const texel = (x, y) => {
    const [i, j] = [fit(x, w), fit(y, h)];
    if (i < 0 || j < 0) return [0, 0, 0, 0];
    const o = ((h - 1 - j) * w + i) * 4;
    if (img.data) return [img.data[o], img.data[o + 1], img.data[o + 2], img.data[o + 3]];
    const c = img.rgba;
    return raw ? [c[o] / 255, c[o + 1] / 255, c[o + 2] / 255, c[o + 3] / 255] : [LINEAR[c[o]], LINEAR[c[o + 1]], LINEAR[c[o + 2]], c[o + 3] / 255];
  };
  if (extension === 'CLIP' && (u < 0 || v < 0 || u > 1 || v > 1)) return [0, 0, 0, 0];
  if (interpolation === 'Closest') return texel(Math.floor(u * w), Math.floor(v * h));
  const [x, y] = [u * w - 0.5, v * h - 0.5];
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - ix, y - iy];
  const cubic = interpolation === 'Cubic' || interpolation === 'Smart';
  const weight = (t) => (cubic ? [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6] : [1 - t, t]);
  const [wx, wy] = [weight(fx), weight(fy)];
  const back = cubic ? 1 : 0;
  const out = [0, 0, 0, 0];
  for (let j = 0; j < wy.length; j++) for (let i = 0; i < wx.length; i++) { const t = texel(ix + i - back, iy + j - back); const k = wx[i] * wy[j]; for (let c = 0; c < 4; c++) out[c] += t[c] * k; }
  return out;
}

/** A picture made of numbered tiles (`img.tiles`, 1001 the first, ten to a row) at u, v: the tile there and the place in it; where none is, a null picture. Another picture stays as it is. */
export function tileAt(img, u, v) {
  if (!img?.tiles) return [img, u, v];
  const [x, y] = [Math.trunc(u), Math.trunc(v)];
  return [x >= 0 && x < 10 && y >= 0 ? img.tiles[1001 + x + y * 10] ?? null : null, u - x, v - y];
}

/** Where on a surrounding picture a direction falls: longitude and latitude, or a mirror ball seen from the front (−Y). */
export function directionUV(d, projection = 'EQUIRECTANGULAR') {
  if (projection === 'MIRROR_BALL') { const half = Math.sqrt(Math.max(1e-12, -0.5 * (d[1] - 1))); return [0.5 * (d[0] / (2 * half) + 1), 0.5 * (d[2] / (2 * half) + 1)]; }
  return [-Math.atan2(d[1], d[0]) / (2 * Math.PI) + 0.5, Math.atan2(d[2], Math.hypot(d[0], d[1])) / Math.PI + 0.5];
}

/** What a metal of index n + ik reflects at an angle. */
const conductor = (n, k, cos) => {
  const c2 = cos * cos;
  const t = n * n + k * k;
  return ((t * c2 - 2 * n * cos + 1) / (t * c2 + 2 * n * cos + 1) + (t - 2 * n * cos + c2) / (t + 2 * n * cos + c2)) / 2;
};

/** The medium a volume node describes, per channel: what it scatters, what it takes away in all, what it gives off per unit of length. */
export const medium = (scatter, absorb, glow = [0, 0, 0], g = 0, phase = null) => {
  const total = scatter.map((x, c) => x + absorb[c]);
  const most = Math.max(...total, 0);
  return { density: most, color: most ? scatter.map((x) => x / most) : [0, 0, 0], anisotropy: g, emission: glow, absorb: false, scatter, total, ...(phase && phase.kind !== 'HENYEY_GREENSTEIN' ? { phase } : {}) };
};
/** How far forward two media together scatter: each by how much it scatters. */
const leaning = (a, b, wa, wb) => { const of = (m, w) => w * (m?.scatter ?? [0, 0, 0]).reduce((s, x) => s + x, 0); const [x, y] = [of(a, wa), of(b, wb)]; return x + y > 0 ? ((a?.anisotropy ?? 0) * x + (b?.anisotropy ?? 0) * y) / (x + y) : 0; };
export const PHASES = ['HENYEY_GREENSTEIN', 'FOURNIER_FORAND', 'DRAINE', 'RAYLEIGH', 'MIE'];

/** A black body's colour, linear, with a luminance of one: Krystek's fit to the Planckian locus. */
export function blackbody(kelvin) {
  if (!(kelvin >= 800)) return [5.413265, 0, 0]; if (kelvin >= 12000) return [0.826289, 0.994509, 1.566308];
  const t = kelvin / 1000; const k = GLOW.findLastIndex((r) => kelvin >= r[0]); const [, r, g, b] = GLOW[k];
  return [r[0] / t + r[1] * t + r[2], Math.max(0, g[0] / t + g[1] * t + g[2]), Math.max(0, ((b[0] * t + b[1]) * t + b[2]) * t + b[3])];
}
// Fitted to the colors the reference gives from 800 K to 12000 K, to a millionth: [from, red, green, blue].
export const GLOW = [
  [800, [1.61919416, -2.05008323, 5.02990383], [0, 0, 0], [0, 0, 0, 0]],
  [965, [2.48844456, -1.11330003, 3.22619138], [-0.755992551, 0.316733494, 0.478300793], [0, 0, 0, 0]],
  [1167, [3.34141382, -0.486550134, 1.76485976], [-1.02364705, 0.120220269, 0.936672262], [0, 0, 0, 0]],
  [1449, [4.09459863, -0.12744562, 0.725724614], [-1.26571689, 0.00487266655, 1.27054896], [0, 0, 0, 0]],
  [1902, [4.67025276, 0.0291248773, 0.126704773], [-1.42529645, -0.0401153468, 1.43973053], [-0.0197075167, 0.175358889, -0.250541585, -0.022279271]],
  [3315, [4.59507551, 0.0287496296, 0.150339775], [-1.17554527, -0.0216376885, 1.30407986], [-0.000161962876, -0.016422103, 0.386218587, -0.738080666]],
  [6365, [3.78716162, 0.00935905581, 0.399070624], [-0.500795644, -0.00459831778, 1.09098784], [0.00067264132, -0.0273076466, 0.424096264, -0.752330021]],
];
export const xyzToRgb = (X, Y, Z) => [3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z];
/** The eye's answer to one wavelength, as X, Y, Z (the fit of Wyman et al., 2013). */
export function spectralXYZ(nm) {
  const g = (a, m, s0, s1) => a * Math.exp(-0.5 * ((nm - m) / (nm < m ? s0 : s1)) ** 2);
  return [g(1.056, 599.8, 37.9, 31) + g(0.362, 442, 16, 26.7) + g(-0.065, 501.1, 20.4, 26.2), g(0.821, 568.8, 46.9, 40.5) + g(0.286, 530.9, 16.3, 31.1), g(1.217, 437, 11.8, 36) + g(0.681, 459, 26, 13.8)];
}

export function shadeNodes({ V, C, N, S, emptyBsdf, mix3, rgbToHsv, hsvToRgb, old }) {
  const tools = { rgbToHsv, hsvToRgb };
  const ALL = ['SHADER', 'WORLD', 'GEOMETRY'];
  const SURF = ['SHADER', 'WORLD'];
  const DIMS = ['1D', '2D', '3D', '4D'];
  const grey = (f) => [f, f, f];
  const here = (input, ctx) => input('Vector', null) ?? ctx.position ?? [0, 0, 0];
  const over = (id, extra) => ({ ...old[id], ...extra });
  const normalIn = (input, ctx) => { const n = input('Normal', null); return n ? v3.norm(n) : ctx.normal ?? [0, 0, 1]; };
  const bent = (input, names = { normal: 'Normal' }) => Object.fromEntries(Object.entries(names).map(([key, name]) => [key, input(name, null)]).filter(([, v]) => v));
  /** The tangent of a surface that names none: around its object's Z axis. */
  const around = (ctx) => (ctx.position && ctx.normal ? made.TANGENT.run(() => null, { values: {} }, ctx).Tangent : null);
  const stretchIn = (input, ctx) => { const a = Math.min(1, input('Anisotropy')); return a > 0 ? { ...pickExtras({ anisotropic: a, anisotropicRotation: input('Rotation') }), ...tangentIn(input, ctx) } : {}; };
  const tangentIn = (input, ctx) => { const t = input('Tangent', null) ?? around(ctx); return t ? { tangent: t } : {}; };
  /** The plain glossy node stretches its highlight its own way, to either side. */
  const glossIn = (input, ctx) => {
    const a = Math.max(-0.99, Math.min(0.99, input('Anisotropy')));
    if (Math.abs(a) <= 1e-4) return {};
    const k = a < 0 ? 1 / (1 + a) : 1 - a;
    // The same for engines that only know how far it is stretched along the tangent: turned a quarter when it is stretched across.
    const wide = k < 1 ? 1 / k : k;
    return { stretchBy: k, anisotropic: Math.min(1, (1 - 1 / (wide * wide)) / 0.9), anisotropicRotation: input('Rotation'), stretchTurn: k < 1 ? 0.25 : 0, ...tangentIn(input, ctx) };
  };
  const kindIn = (node) => ({ distribution: node.values?.distribution ?? 'MULTI_GGX' });
  const KINDS = ['BECKMANN', 'GGX', 'MULTI_GGX'];
  const pick = (all, hide) => ({ inputs: all.inputs.filter((s) => !hide.has(s.name)), outputs: all.outputs });
  const dims = (d) => [...(d === '1D' ? ['Vector'] : []), ...(d === '2D' || d === '3D' ? ['W'] : [])];
  const pointIn = (input, ctx, dim) => { const w = dim === '1D' || dim === '4D' ? input('W') : 0; if (dim === '1D') return [w]; const p = here(input, ctx); return dim === '2D' ? [p[0], p[1]] : dim === '4D' ? [p[0], p[1], p[2], w] : p; };
  const phaseSockets = (kind) => (kind === 'FOURNIER_FORAND' ? [V('IOR', 1.33), V('Backscatter', 0.1)] : kind === 'DRAINE' ? [V('Anisotropy', 0), V('Alpha', 0.5)] : kind === 'RAYLEIGH' ? [] : kind === 'MIE' ? [V('Diameter', 20)] : [V('Anisotropy', 0)]);
  const phaseOf = (input, node) => ({ kind: node.values?.phase ?? 'HENYEY_GREENSTEIN', g: input('Anisotropy'), ior: input('IOR'), backscatter: input('Backscatter'), alpha: input('Alpha'), diameter: input('Diameter') });
  /** Hair's colour to how much its fibre absorbs, for a given roughness around it. */
  const fibre = (color, b) => { const k = 5.969 - 0.215 * b + 2.532 * b * b - 10.73 * b ** 3 + 5.574 * b ** 4 + 0.245 * b ** 5; return color.map((x) => (Math.log(Math.max(1e-5, Math.min(0.9999, x))) / k) ** 2); };
  const zero = [0, 0, 0];

  const made = {
    // ─────────────── outputs
    OUTPUT_MATERIAL: over('OUTPUT_MATERIAL', { bl: 'ShaderNodeOutputMaterial' }),
    OUTPUT_WORLD: over('OUTPUT_WORLD', { bl: 'ShaderNodeOutputWorld', inputs: [S('Surface'), S('Volume')] }),
    OUTPUT_AOV: over('OUTPUT_AOV', { bl: 'ShaderNodeOutputAOV' }),
    OUTPUT_LIGHT: { en: 'Light Output', ko: '라이트 출력', cat: 'Output', kinds: ['LIGHT'], bl: 'ShaderNodeOutputLight', inputs: [S('Surface')], outputs: [], output: true, run: () => ({}) },
    OUTPUT_LINESTYLE: { en: 'Line Style Output', ko: '선 스타일 출력', cat: 'Output', kinds: ['LINESTYLE'], bl: 'ShaderNodeOutputLineStyle', inputs: [C('Color', [1, 0, 1]), V('Color Fac', 1), V('Alpha', 1), V('Alpha Fac', 1)], outputs: [], props: { blend_type: 'MIX' }, options: { blend_type: BLEND_TYPES }, output: true, run: () => ({}) },
    UV_ALONG_STROKE: { en: 'UV Along Stroke', ko: '선을 따르는 UV', cat: 'Input', kinds: ['LINESTYLE'], bl: 'ShaderNodeUVAlongStroke', inputs: [], outputs: [N('UV')], props: { use_tips: false }, flags: ['use_tips'], run: (input, node, ctx) => ({ UV: [(node.values?.use_tips ? ctx.strokeTip : ctx.strokeU) ?? ctx.strokeU ?? 0, (node.values?.use_tips ? ctx.strokeTipV : null) ?? ctx.strokeV ?? 0, 0] }) },
    // ─────────────── surfaces
    BSDF_PRINCIPLED: over('BSDF_PRINCIPLED', { bl: 'ShaderNodeBsdfPrincipled', props: { distribution: 'MULTI_GGX', subsurface_method: 'RANDOM_WALK' }, options: { distribution: ['GGX', 'MULTI_GGX'], subsurface_method: ['BURLEY', 'RANDOM_WALK', 'RANDOM_WALK_SKIN'] }, sockets: (node, all) => pick(all, new Set([...(node.values?.subsurface_method === 'RANDOM_WALK_SKIN' ? [] : ['Subsurface IOR']), ...(node.values?.subsurface_method === 'BURLEY' ? ['Subsurface Anisotropy'] : [])])),
      inputs: [...old.BSDF_PRINCIPLED.inputs, V('Diffuse Roughness', 0), V('Subsurface IOR', 1.4), V('Subsurface Anisotropy', 0), C('Specular Tint', [1, 1, 1]), N('Tangent', null), N('Coat Normal', null), V('Thin Film Thickness', 0), V('Thin Film IOR', 1.33)],
      run: (input, node, ctx) => {
        const { BSDF } = old.BSDF_PRINCIPLED.run(input, node, ctx);
        Object.assign(BSDF, kindIn(node), { glowBelow: true }, bent(input, { coatNormal: 'Coat Normal' }), BSDF.anisotropic > 0 ? tangentIn(input, ctx) : {});
        if (BSDF.subsurface > 0) { BSDF.subsurfaceMethod = node.values?.subsurface_method ?? 'RANDOM_WALK'; if (BSDF.subsurfaceMethod === 'RANDOM_WALK_SKIN') BSDF.subsurfaceIor = input('Subsurface IOR'); }
        if (input('Diffuse Roughness') > 0) BSDF.diffuseRoughness = input('Diffuse Roughness');
        if (input('Subsurface Anisotropy')) BSDF.subsurfaceAnisotropy = input('Subsurface Anisotropy');
        const tint = input('Specular Tint');
        if (tint.some((x) => x !== 1)) BSDF.specularTint = tint;
        if (input('Thin Film Thickness') > 0.1) { BSDF.thinFilm = input('Thin Film Thickness'); BSDF.thinFilmIor = input('Thin Film IOR'); }
        return { BSDF };
      } }),
    BSDF_DIFFUSE: over('BSDF_DIFFUSE', { bl: 'ShaderNodeBsdfDiffuse', inputs: [...old.BSDF_DIFFUSE.inputs, N('Normal', null)], run: (input) => ({ BSDF: { ...emptyBsdf(), baseColor: input('Color'), roughness: 1, specular: 0, ...(input('Roughness') > 0 ? { diffuseRoughness: input('Roughness') } : {}), ...bent(input) } }) }),
    BSDF_GLOSSY: over('BSDF_GLOSSY', { bl: ['ShaderNodeBsdfAnisotropic', 'ShaderNodeBsdfGlossy'], inputs: [...old.BSDF_GLOSSY.inputs, N('Normal', null), N('Tangent', null)], props: { distribution: 'MULTI_GGX' }, options: { distribution: ['BECKMANN', 'GGX', 'ASHIKHMIN_SHIRLEY', 'MULTI_GGX'] },
      run: (input, node, ctx) => ({ BSDF: { ...emptyBsdf(), baseColor: input('Color'), metallic: 1, evenMirror: true, roughness: input('Roughness'), specular: 1, ...kindIn(node), ...glossIn(input, ctx), ...bent(input) } }) }),
    BSDF_METALLIC: { en: 'Metallic BSDF', ko: '금속 BSDF', cat: 'Shader', kinds: ['SHADER'], bl: 'ShaderNodeBsdfMetallic', props: { distribution: 'MULTI_GGX', fresnel_type: 'F82' }, options: { distribution: KINDS, fresnel_type: ['F82', 'PHYSICAL_CONDUCTOR'] }, outputs: [S('BSDF')],
      inputs: [C('Base Color', [0.617, 0.577, 0.54]), C('Edge Tint', [0.695, 0.726, 0.77]), N('IOR', [2.757, 2.513, 2.231]), N('Extinction', [3.867, 3.404, 3.009]), V('Roughness', 0.5), V('Anisotropy', 0), V('Rotation', 0), N('Normal', null), N('Tangent', null)],
      sockets: (node, all) => pick(all, new Set(node.values?.fresnel_type === 'PHYSICAL_CONDUCTOR' ? ['Base Color', 'Edge Tint'] : ['IOR', 'Extinction'])),
      run: (input, node, ctx) => {
        const physical = node.values?.fresnel_type === 'PHYSICAL_CONDUCTOR';
        const [n, k] = [input('IOR'), input('Extinction')];
        const base = physical ? n.map((x, c) => conductor(x, k[c], 1)) : input('Base Color');
        // The edge tint is the share of Schlick's value that is left at 82 degrees.
        const edge = physical ? n.map((x, c) => Math.min(1, conductor(x, k[c], 1 / 7) / Math.max(1e-6, base[c] + (1 - base[c]) * (6 / 7) ** 5))) : input('Edge Tint');
        return { BSDF: { ...emptyBsdf(), baseColor: base, metallic: 1, roughness: input('Roughness'), specular: 1, edgeTint: edge, ...(physical ? { conductor: { n: n.map((x) => Math.max(0, x)), k: k.map((x) => Math.max(0, x)) } } : {}), ...kindIn(node), ...stretchIn(input, ctx), ...bent(input) } };
      } },
    BSDF_GLASS: over('BSDF_GLASS', { bl: 'ShaderNodeBsdfGlass', props: { distribution: 'MULTI_GGX' }, options: { distribution: KINDS }, inputs: [...old.BSDF_GLASS.inputs, V('Thin Film Thickness', 0), V('Thin Film IOR', 1.33), N('Normal', null)], run: (input, node) => ({ BSDF: { ...emptyBsdf(), ...kindIn(node), ...(input('Thin Film Thickness') > 0.1 ? { thinFilm: input('Thin Film Thickness'), thinFilmIor: input('Thin Film IOR') } : {}), throughTint: input('Color'), reflectTint: input('Color'), baseColor: input('Color'), roughness: input('Roughness'), ior: input('IOR'), transmission: 1, specular: 0.5, ...bent(input) } }) }),
    BSDF_REFRACTION: over('BSDF_REFRACTION', { bl: 'ShaderNodeBsdfRefraction', props: { distribution: 'BECKMANN' }, options: { distribution: ['BECKMANN', 'GGX'] }, inputs: [...old.BSDF_REFRACTION.inputs, N('Normal', null)], run: (input, node) => ({ BSDF: { ...emptyBsdf(), distribution: node.values?.distribution ?? 'BECKMANN', throughTint: input('Color'), baseColor: input('Color'), roughness: input('Roughness'), ior: input('IOR'), transmission: 1, onlyRefract: true, ...bent(input) } }) }),
    BSDF_TRANSLUCENT: over('BSDF_TRANSLUCENT', { bl: 'ShaderNodeBsdfTranslucent', inputs: [C('Color'), N('Normal', null)], run: (input) => ({ BSDF: { ...emptyBsdf(), baseColor: input('Color'), roughness: 1, translucent: 1, ...bent(input) } }) }),
    BSDF_SHEEN: over('BSDF_SHEEN', { bl: ['ShaderNodeBsdfSheen', 'ShaderNodeBsdfVelvet'], props: { distribution: 'MICROFIBER' }, options: { distribution: ['ASHIKHMIN', 'MICROFIBER'] }, inputs: [C('Color'), V('Roughness', 0.5), N('Normal', null)], run: (input, node) => ({ BSDF: { ...emptyBsdf(), ...(node.values?.distribution === 'ASHIKHMIN' ? { velvet: true } : {}), sheen: 1, sheenTint: input('Color'), sheenRoughness: input('Roughness'), ...bent(input) } }) }),
    BSDF_SSS: over('BSDF_SSS', { bl: 'ShaderNodeSubsurfaceScattering', props: { falloff: 'RANDOM_WALK' }, options: { falloff: ['BURLEY', 'RANDOM_WALK', 'RANDOM_WALK_SKIN'] }, sockets: (node, all) => pick(all, new Set(node.values?.falloff === 'BURLEY' ? ['IOR', 'Roughness', 'Anisotropy'] : node.values?.falloff === 'RANDOM_WALK_SKIN' ? ['Roughness'] : [])),
      inputs: [...old.BSDF_SSS.inputs, V('IOR', 1.4), V('Roughness', 1), V('Anisotropy', 0), N('Normal', null)], run: (input, node) => ({ BSDF: { ...emptyBsdf(), subsurfaceMethod: node.values?.falloff ?? 'RANDOM_WALK', subsurfaceIor: input('IOR'), subsurfaceRoughness: clamp01(input('Roughness')), baseColor: input('Color'), roughness: 1, subsurface: 1, subsurfaceScale: input('Scale'), subsurfaceRadius: input('Radius'), ...(input('Anisotropy') ? { subsurfaceAnisotropy: input('Anisotropy') } : {}), ...bent(input) } }) }),
    BSDF_TOON: { en: 'Toon BSDF', ko: '툰 BSDF', cat: 'Shader', kinds: ['SHADER'], bl: 'ShaderNodeBsdfToon', props: { component: 'DIFFUSE' }, options: { component: ['DIFFUSE', 'GLOSSY'] }, inputs: [C('Color'), V('Size', 0.5), V('Smooth', 0), N('Normal', null)], outputs: [S('BSDF')],
      run: (input, node) => ({ BSDF: { ...emptyBsdf(), baseColor: input('Color'), roughness: 1, toon: { size: clamp01(input('Size')) * (Math.PI / 2), smooth: clamp01(input('Smooth')) * (Math.PI / 2), glossy: node.values?.component === 'GLOSSY' }, ...bent(input) } }) },
    BSDF_HAIR: { en: 'Hair BSDF', ko: '헤어 BSDF', cat: 'Shader', kinds: ['SHADER'], bl: 'ShaderNodeBsdfHair', props: { component: 'Reflection' }, options: { component: ['Reflection', 'Transmission'] }, inputs: [C('Color'), V('Offset', 0), V('RoughnessU', 0.1), V('RoughnessV', 1), N('Tangent', null)], outputs: [S('BSDF')],
      run: (input, node, ctx) => ({ BSDF: { ...emptyBsdf(), baseColor: input('Color'), roughness: 1, hair: { kind: node.values?.component === 'Transmission' ? 'TRANSMISSION' : 'REFLECTION', color: input('Color'), offset: input('Offset'), u: Math.max(0.001, input('RoughnessU')), v: Math.max(0.001, input('RoughnessV')), tangent: input('Tangent', null) ?? ctx.tangent ?? null } } }) },
    BSDF_HAIR_PRINCIPLED: { en: 'Principled Hair BSDF', ko: '프린시펄드 헤어 BSDF', cat: 'Shader', kinds: ['SHADER'], bl: 'ShaderNodeBsdfHairPrincipled', props: { model: 'CHIANG', parametrization: 'COLOR' }, options: { model: ['CHIANG', 'HUANG'], parametrization: ['ABSORPTION', 'MELANIN', 'COLOR'] }, outputs: [S('BSDF')],
      inputs: [C('Color', [0.0175, 0.0058, 0.0021]), V('Melanin', 0.8), V('Melanin Redness', 1), C('Tint', [1, 1, 1]), N('Absorption Coefficient', [0.2455, 0.52, 1.365]), V('Aspect Ratio', 0.85), V('Roughness', 0.3), V('Radial Roughness', 0.3), V('Coat', 0), V('IOR', 1.55), V('Offset', 0.0349), V('Random Color', 0), V('Random Roughness', 0), V('Random', null), V('Reflection', 1), V('Transmission', 1), V('Secondary Reflection', 1)],
      sockets: (node, all) => {
        const [huang, how] = [node.values?.model === 'HUANG', node.values?.parametrization ?? 'COLOR'];
        return pick(all, new Set([...(how === 'COLOR' ? ['Melanin', 'Melanin Redness', 'Tint', 'Absorption Coefficient', 'Random Color'] : how === 'MELANIN' ? ['Color', 'Absorption Coefficient'] : ['Color', 'Melanin', 'Melanin Redness', 'Tint', 'Random Color']), ...(huang ? ['Radial Roughness', 'Coat'] : ['Aspect Ratio', 'Reflection', 'Transmission', 'Secondary Reflection'])]));
      },
      run: (input, node, ctx) => {
        const huang = node.values?.model === 'HUANG';
        const how = node.values?.parametrization ?? 'COLOR';
        const r = input('Random') ?? ctx.hair?.random ?? ctx.object?.random ?? 0.5;
        const wild = 1 + 2 * (r - 0.5) * input('Random Roughness');
        const rough = clamp01(input('Roughness') * wild);
        const radial = huang ? rough : clamp01(input('Radial Roughness') * wild);
        let sigma;
        if (how === 'ABSORPTION') sigma = input('Absorption Coefficient');
        else if (how === 'COLOR') sigma = fibre(input('Color'), radial);
        else {
          const amount = -Math.log(Math.max(1 - Math.max(0, input('Melanin') * (1 + 2 * (r - 0.5) * input('Random Color'))), 1e-4));
          const red = input('Melanin Redness');
          const [brown, ginger] = [amount * (1 - red), amount * red];
          const tint = fibre(input('Tint'), radial);
          sigma = [0.506 * brown + 0.343 * ginger + tint[0], 0.841 * brown + 0.733 * ginger + tint[1], 1.653 * brown + 1.924 * ginger + tint[2]];
        }
        const b = radial;
        const k = 5.969 - 0.215 * b + 2.532 * b * b - 10.73 * b ** 3 + 5.574 * b ** 4 + 0.245 * b ** 5;
        const color = sigma.map((x) => Math.exp(-Math.sqrt(Math.max(0, x)) * k));
        return { BSDF: { ...emptyBsdf(), baseColor: color, roughness: 1, hair: { kind: 'PRINCIPLED', sigma, color, u: Math.max(0.001, rough), v: Math.max(0.001, radial), offset: input('Offset'), ior: input('IOR'), coat: huang ? 0 : clamp01(input('Coat')), lobes: huang ? [input('Reflection'), input('Transmission'), input('Secondary Reflection')] : [1, 1, 1], aspect: huang ? Math.max(0.05, Math.min(1, input('Aspect Ratio'))) : 1, tangent: ctx.tangent ?? null } } };
      } },
    BSDF_RAY_PORTAL: { en: 'Ray Portal BSDF', ko: '광선 포털 BSDF', cat: 'Shader', kinds: ['SHADER'], bl: 'ShaderNodeBsdfRayPortal', inputs: [C('Color', [1, 1, 1]), N('Position', null), N('Direction', null)], outputs: [S('BSDF')], run: (input, node, ctx) => ({ BSDF: { ...emptyBsdf(), portal: { color: input('Color'), position: input('Position', null) ?? ctx.position ?? zero, direction: input('Direction', null) } } }) },
    BSDF_SPECULAR: { en: 'Specular BSDF', ko: '스페큘러 BSDF', cat: 'Shader', kinds: ['SHADER'], bl: 'ShaderNodeEeveeSpecular', inputs: [C('Base Color'), C('Specular', [0.03, 0.03, 0.03]), V('Roughness', 0.2), C('Emissive Color', zero), V('Transparency', 0), N('Normal', null), V('Clear Coat', 0), V('Clear Coat Roughness', 0), N('Clear Coat Normal', null)], outputs: [S('BSDF')],
      run: (input) => { const s = input('Specular'); const most = Math.max(...s, 1e-6); return { BSDF: { ...emptyBsdf(), baseColor: input('Base Color'), ior: 1.5, roughness: input('Roughness'), specular: most / 0.08, specularTint: s.map((x) => x / most), emission: [...input('Emissive Color')], alpha: 1 - clamp01(input('Transparency')), ...pickExtras({ coat: input('Clear Coat'), coatRoughness: input('Clear Coat Roughness') }), ...bent(input, { normal: 'Normal', coatNormal: 'Clear Coat Normal' }) } }; } },
    EMISSION: over('EMISSION', { bl: 'ShaderNodeEmission', kinds: SURF }),
    BACKGROUND: over('BACKGROUND', { bl: 'ShaderNodeBackground', kinds: SURF, run: (input) => { const c = input('Color'); const k = input('Strength'); return { Background: { ...emptyBsdf(), emission: [c[0] * k, c[1] * k, c[2] * k] } }; } }),
    TRANSPARENT: over('TRANSPARENT', { bl: 'ShaderNodeBsdfTransparent', run: (input) => ({ BSDF: { ...emptyBsdf(), alpha: 0, tint: input('Color') } }) }),
    HOLDOUT: over('HOLDOUT', { bl: 'ShaderNodeHoldout', run: () => ({ Holdout: { ...emptyBsdf(), alpha: 0, holdout: true } }) }),
    // With a random number at hand (rendering) one of the two is followed, as often as it counts: right for any pair. Elsewhere the two become one blend.
    MIX_SHADER: over('MIX_SHADER', { bl: 'ShaderNodeMixShader', kinds: SURF,
      run: (input, node, ctx) => {
        const t = clamp01(input('Fac'));
        if (ctx.random) return { Shader: (ctx.random() < t ? input('Shader 2') : input('Shader 1')) ?? emptyBsdf() };
        const [a, b] = [input('Shader 1') ?? emptyBsdf(), input('Shader 2') ?? emptyBsdf()];
        if (a.total || b.total) {
          const part = (m, key, c) => m[key]?.[c] ?? 0;
          const at = (key) => zero.map((_, c) => part(a, key, c) * (1 - t) + part(b, key, c) * t);
          const [scatter, total] = [at('scatter'), at('total')];
          return { Shader: medium(scatter, total.map((x, c) => x - scatter[c]), mix3(a.emission, b.emission, t), leaning(a, b, 1 - t, t), a.phase ?? b.phase) };
        }
        const m = (x, y) => (x ?? 0) + ((y ?? 0) - (x ?? 0)) * t;
        const main = t < 0.5 ? a : b;
        return { Shader: { ...main, baseColor: mix3(a.baseColor, b.baseColor, t), metallic: m(a.metallic, b.metallic), roughness: m(a.roughness, b.roughness), specular: m(a.specular, b.specular), ior: m(a.ior, b.ior), transmission: m(a.transmission, b.transmission), alpha: m(a.alpha, b.alpha), emission: mix3(a.emission, b.emission, t), normal: main.normal ?? a.normal ?? b.normal, ...mixExtras(a, b, t) } };
      } }),
    ADD_SHADER: over('ADD_SHADER', { bl: 'ShaderNodeAddShader', kinds: SURF,
      run: (input, node, ctx) => {
        const [a, b] = [input('Shader 1'), input('Shader 2')];
        if (a?.total || b?.total) {
          const at = (key) => zero.map((_, c) => (a?.[key]?.[c] ?? 0) + (b?.[key]?.[c] ?? 0));
          const [scatter, total] = [at('scatter'), at('total')];
          return { Shader: medium(scatter, total.map((x, c) => x - scatter[c]), at('emission'), leaning(a, b, 1, 1), a?.phase ?? b?.phase) };
        }
        if (!a || !b) return { Shader: a ?? b ?? emptyBsdf() };
        if (!ctx.random) return old.ADD_SHADER.run((name) => (name === 'Shader 1' ? a : b), node, ctx);
        // Glow adds up as it is. Of two that scatter, either is followed, at twice its weight.
        const [wa, wb] = [a.weight ?? 1, b.weight ?? 1];
        // What glows does so whether or not light passes: each by its own share of cover.
        const share = (s) => (s.glowing ? 1 : s.alpha ?? 1);
        const glow = a.emission.map((x, c) => x * wa * share(a) + b.emission[c] * wb * share(b));
        const dark = (s) => s.alpha === 1 && !s.portal && !s.sheen && !s.baseColor.some((x) => x > 0) && s.emission.some((x) => x > 0);
        if (dark(a)) return { Shader: { ...b, emission: glow.map((x) => x / wb), glowing: true } };
        if (dark(b)) return { Shader: { ...a, emission: glow.map((x) => x / wa), glowing: true } };
        const one = ctx.random() < 0.5 ? a : b;
        const weight = (one.weight ?? 1) * 2;
        return { Shader: { ...one, emission: glow.map((x) => x / weight), glowing: true, weight } };
      } }),
    SHADER_TO_RGB: { en: 'Shader to RGB', ko: '셰이더를 RGB로', cat: 'Converter', kinds: ['SHADER'], bl: 'ShaderNodeShaderToRGB', inputs: [S('Shader')], outputs: [C('Color'), V('Alpha')], run: (input, node, ctx) => { const s = input('Shader') ?? emptyBsdf(); const lit = ctx.light?.(s) ?? s.baseColor; return { Color: lit.map((x, c) => x + s.emission[c]), Alpha: s.alpha }; } },
    // ─────────────── volumes
    VOLUME_PRINCIPLED: over('VOLUME_PRINCIPLED', { bl: 'ShaderNodeVolumePrincipled', kinds: SURF, props: { density_attribute: 'density', color_attribute: '', temperature_attribute: 'temperature' }, fields: { density_attribute: { kind: 'text' }, color_attribute: { kind: 'text' }, temperature_attribute: { kind: 'text' } },
      inputs: [...old.VOLUME_PRINCIPLED.inputs, C('Absorption Color', zero), V('Blackbody Intensity', 0), C('Blackbody Tint', [1, 1, 1]), V('Temperature', 1000)],
      run: (input, node, ctx) => {
        // In a volume object or a simulation the grids named here take part; a plain mesh has none.
        const grid = ctx.volume;
        const named = (key, fallback) => { const name = node.values?.[key] ?? fallback; return grid && name && name in grid ? grid[name] : null; };
        const d = Math.max(0, input('Density')) * Math.max(0, named('density_attribute', 'density') ?? 1);
        const tinted = named('color_attribute', '');
        const color = input('Color').map((x, c) => clamp01(x * (Array.isArray(tinted) ? tinted[c] : 1)));
        let glow = input('Emission Color').map((x) => x * input('Emission Strength'));
        const hot = input('Blackbody Intensity');
        const T = hot > 0 ? input('Temperature') * Math.max(0, named('temperature_attribute', 'temperature') ?? 1) : 0;
        // Stefan's law in kilokelvin, as a share between one and the full T⁴.
        if (T > 0) { const power = (5.670373e-8 * 1e-6 / Math.PI) * (1 - hot + hot * T ** 4); const b = blackbody(T); const tint = input('Blackbody Tint'); glow = glow.map((x, c) => x + Math.max(0, b[c]) * tint[c] * power * hot); }
        const seen = input('Absorption Color').map((x) => 1 - Math.sqrt(clamp01(x)));
        return { Volume: medium(color.map((x) => d * x), color.map((x, c) => d * (1 - x) * seen[c]), glow, input('Anisotropy')) };
      } }),
    VOLUME_SCATTER: over('VOLUME_SCATTER', { bl: 'ShaderNodeVolumeScatter', kinds: SURF, props: { phase: 'HENYEY_GREENSTEIN' }, options: { phase: PHASES }, inputs: [...old.VOLUME_SCATTER.inputs, V('IOR', 1.33), V('Backscatter', 0.1), V('Alpha', 0.5), V('Diameter', 20)],
      sockets: (node, all) => ({ inputs: [...all.inputs.slice(0, 2), ...phaseSockets(node.values?.phase)], outputs: all.outputs }),
      run: (input, node) => { const d = Math.max(0, input('Density')); return { Volume: medium(input('Color').map((x) => Math.max(0, x) * d), zero, zero, input('Anisotropy'), phaseOf(input, node)) }; } }),
    VOLUME_ABSORPTION: over('VOLUME_ABSORPTION', { bl: 'ShaderNodeVolumeAbsorption', kinds: SURF, run: (input) => { const d = Math.max(0, input('Density')); const c = input('Color'); return { Volume: { ...medium(zero, c.map((x) => Math.max(0, 1 - x) * d)), density: d, color: c, absorb: true } }; } }),
    VOLUME_COEFFICIENTS: { en: 'Volume Coefficients', ko: '볼륨 계수', cat: 'Shader', kinds: SURF, bl: 'ShaderNodeVolumeCoefficients', props: { phase: 'HENYEY_GREENSTEIN' }, options: { phase: PHASES }, inputs: [N('Absorption Coefficients', [1, 1, 1]), N('Scatter Coefficients', [1, 1, 1]), N('Emission Coefficients', zero), V('Anisotropy', 0), V('IOR', 1.33), V('Backscatter', 0.1), V('Alpha', 0.5), V('Diameter', 20)], outputs: [S('Volume')],
      sockets: (node, all) => ({ inputs: [...all.inputs.slice(0, 3), ...phaseSockets(node.values?.phase)], outputs: all.outputs }),
      run: (input, node) => ({ Volume: medium(input('Scatter Coefficients').map((x) => Math.max(0, x)), input('Absorption Coefficients').map((x) => Math.max(0, x)), input('Emission Coefficients'), input('Anisotropy'), phaseOf(input, node)) }) },
    // ─────────────── displacement and normals
    DISPLACEMENT: over('DISPLACEMENT', { bl: 'ShaderNodeDisplacement' }),
    VECTOR_DISPLACEMENT: { en: 'Vector Displacement', ko: '벡터 디스플레이스먼트', cat: 'Vector', kinds: ['SHADER'], bl: 'ShaderNodeVectorDisplacement', props: { space: 'TANGENT' }, options: { space: ['TANGENT', 'OBJECT', 'WORLD'] }, inputs: [C('Vector', zero), V('Midlevel', 0), V('Scale', 1)], outputs: [N('Displacement')],
      run: (input, node, ctx) => {
        const [m, s] = [input('Midlevel'), input('Scale')];
        const d = input('Vector').map((x) => (x - m) * s);
        const space = node.values?.space ?? 'TANGENT';
        if (space === 'WORLD') return { Displacement: d };
        if (space === 'OBJECT') return { Displacement: ctx.object?.matrix ? through(ctx.object.matrix, d, 0) : d };
        const n = v3.norm(ctx.normal ?? [0, 0, 1]);
        const t = ctx.uvTangent?.() ?? v3.norm(v3.cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n));
        return { Displacement: v3.add(v3.add(v3.mul(t, d[0]), v3.mul(n, d[1])), v3.mul(v3.cross(n, t), d[2])) };
      } },
    BUMP: over('BUMP', { bl: 'ShaderNodeBump', props: { invert: false }, flags: ['invert'], run: (input, node, ctx) => old.BUMP.run(node.values?.invert ? (name, ...more) => (name === 'Distance' ? -input(name, ...more) : input(name, ...more)) : input, node, ctx) }),
    NORMAL_MAP: over('NORMAL_MAP', { bl: 'ShaderNodeNormalMap', props: { space: 'TANGENT', uv_map: '' }, options: { space: ['TANGENT', 'OBJECT', 'WORLD', 'BLENDER_OBJECT', 'BLENDER_WORLD'] }, fields: { uv_map: { kind: 'uv' } },
      run: (input, node, ctx) => {
        const space = node.values?.space ?? 'TANGENT';
        const n = v3.norm(ctx.normal ?? [0, 0, 1]);
        const s = Math.max(0, input('Strength'));
        let c = input('Color').map((x) => x * 2 - 1);
        if (space === 'TANGENT') {
          // Along the UV layout where the caller knows it; without, a fixed pair of axes.
          const t = node.values?.space ? ctx.uvTangent?.(node.values?.uv_map) : null;
          if (!t) return old.NORMAL_MAP.run(input, node, ctx);
          const b = v3.mul(v3.cross(n, t), ctx.uvSign?.(node.values?.uv_map) ?? 1);
          return { Normal: v3.norm(v3.add(v3.add(v3.mul(t, c[0] * s), v3.mul(b, c[1] * s)), v3.mul(n, s <= 1 ? 1 + (c[2] - 1) * s : c[2]))) };
        }
        if (space.startsWith('BLENDER')) c = [c[0], -c[1], -c[2]];
        let m = v3.norm(c);
        if (space.endsWith('OBJECT') && ctx.object?.inverse) m = backNormal(ctx.object.inverse, m);
        if (ctx.backfacing) m = v3.mul(m, -1);
        return { Normal: s === 1 ? m : v3.norm(v3.add(n, v3.mul(v3.sub(m, n), s))) };
      } }),
    NORMAL_VALUE: { en: 'Normal', ko: '노멀', cat: 'Vector', kinds: SURF, bl: 'ShaderNodeNormal', props: { direction: [0, 0, 1] }, fields: { direction: { kind: 'vector' } }, inputs: [N('Normal', [0, 0, 1])], outputs: [N('Normal'), V('Dot')], run: (input, node) => { const d = v3.norm(node.values?.direction ?? [0, 0, 1]); return { Normal: d, Dot: v3.dot(d, v3.norm(input('Normal'))) }; } },
    BEVEL: { en: 'Bevel', ko: '베벨', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodeBevel', props: { samples: 4 }, fields: { samples: { kind: 'int', min: 2, max: 16 } }, inputs: [V('Radius', 0.05), N('Normal', null)], outputs: [N('Normal')],
      // The mean of the normals found close around: an edge looks rounded.
      run: (input, node, ctx) => {
        const n = normalIn(input, ctx);
        const r = input('Radius');
        if (!(r > 0) || !ctx.around) return { Normal: n };
        let sum = zero;
        for (let i = 0; i < (node.values?.samples ?? 4); i++) { const found = ctx.around(r); if (found) sum = v3.add(sum, found); }
        return { Normal: v3.len(sum) > 1e-6 ? v3.norm(sum) : n };
      } },
    AMBIENT_OCCLUSION: { en: 'Ambient Occlusion', ko: '앰비언트 오클루전', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodeAmbientOcclusion', props: { samples: 16, inside: false, only_local: false }, flags: ['inside', 'only_local'], fields: { samples: { kind: 'int', min: 1, max: 128 } }, inputs: [C('Color', [1, 1, 1]), V('Distance', 1), N('Normal', null)], outputs: [C('Color'), V('AO')],
      run: (input, node, ctx) => {
        const c = input('Color');
        if (!ctx.occluded) return { Color: c, AO: 1 };
        const n = normalIn(input, ctx);
        const count = Math.max(1, node.values?.samples ?? 16);
        let open = 0;
        for (let i = 0; i < count; i++) if (!ctx.occluded(node.values?.inside ? v3.mul(n, -1) : n, input('Distance') || 1e6, Boolean(node.values?.only_local))) open++;
        return { Color: c.map((x) => (x * open) / count), AO: open / count };
      } },
    // ─────────────── what is known about the point
    TEX_COORD: over('TEX_COORD', { bl: 'ShaderNodeTexCoord', kinds: SURF, props: { object: null }, fields: { object: { kind: 'object' } }, outputs: [N('Generated'), N('Normal'), N('UV'), N('Object'), N('Camera'), N('Window'), N('Reflection')],
      run: (input, node, ctx) => {
        const p = ctx.position ?? zero;
        const n = ctx.normal ?? [0, 0, 1];
        const o = ctx.object;
        const window = [ctx.window?.[0] ?? 0, ctx.window?.[1] ?? 0, 0];
        if (ctx.sky) return { Generated: n, Normal: n, UV: zero, Object: n, Camera: ctx.camera ? through(ctx.camera, n, 0) : n, Window: window, Reflection: n };
        const other = node.values?.object && ctx.objects?.[node.values.object];
        const local = o?.inverse ? through(o.inverse, p, 1) : p;
        const view = ctx.view ?? n;
        const c = ctx.camera ? through(ctx.camera, p, 1) : null;
        return {
          UV: [ctx.uv?.[0] ?? 0, ctx.uv?.[1] ?? 0, 0], Object: other ? through(other.inverse, p, 1) : local, Normal: o?.matrix ? backNormal(o.matrix, n) : n,
          Generated: ctx.generated ?? (o?.min ? local.map((x, k) => (o.max[k] > o.min[k] ? (x - o.min[k]) / (o.max[k] - o.min[k]) : 0.5)) : p),
          Camera: c ? [c[0], c[1], -c[2]] : p, Window: window, Reflection: v3.sub(v3.mul(n, 2 * v3.dot(n, view)), view),
        };
      } }),
    GEOMETRY_INFO: over('GEOMETRY_INFO', { bl: 'ShaderNodeNewGeometry', kinds: SURF, outputs: [N('Position'), N('Normal'), N('Tangent'), N('True Normal'), N('Incoming'), N('Parametric'), V('Backfacing'), V('Pointiness'), V('Random Per Island')],
      run: (input, node, ctx) => {
        const n = ctx.normal ?? [0, 0, 1];
        const side = v3.cross([0, 0, 1], n);
        return { Position: ctx.position ?? (ctx.sky ? n : zero), Normal: n, 'True Normal': ctx.trueNormal ?? n, Tangent: ctx.tangent ?? (ctx.generated ? around(ctx) : null) ?? (v3.len(side) > 1e-6 ? v3.norm(side) : [1, 0, 0]), Incoming: ctx.view ?? n, Parametric: ctx.parametric ?? zero, Backfacing: ctx.backfacing ? 1 : 0, Pointiness: ctx.vertexValue?.('pointiness') ?? 0.5, 'Random Per Island': ctx.vertexValue?.('island') ?? 0 };
      } }),
    OBJECT_DATA: { en: 'Object Info', ko: '오브젝트 정보', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodeObjectInfo', inputs: [], outputs: [N('Location'), C('Color'), V('Alpha'), V('Object Index'), V('Material Index'), V('Random')], run: (input, node, ctx) => { const o = ctx.object ?? {}; return { Location: o.location ?? zero, Color: o.color ?? [1, 1, 1], Alpha: o.alpha ?? 1, 'Object Index': o.index ?? 0, 'Material Index': ctx.materialIndex ?? 0, Random: o.random ?? 0 }; } },
    PARTICLE_INFO: { en: 'Particle Info', ko: '입자 정보', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodeParticleInfo', inputs: [], outputs: [V('Index'), V('Random'), V('Age'), V('Lifetime'), N('Location'), V('Size'), N('Velocity'), N('Angular Velocity')], run: (input, node, ctx) => { const p = ctx.particle ?? {}; return { Index: p.index ?? 0, Random: p.random ?? 0, Age: p.age ?? 0, Lifetime: p.lifetime ?? 0, Location: p.location ?? zero, Size: p.size ?? 0, Velocity: p.velocity ?? zero, 'Angular Velocity': p.angular ?? zero }; } },
    HAIR_INFO: { en: 'Curves Info', ko: '커브 정보', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodeHairInfo', inputs: [], outputs: [V('Is Strand'), V('Intercept'), V('Length'), V('Thickness'), N('Tangent Normal'), V('Random')], run: (input, node, ctx) => { const h = ctx.hair; return { 'Is Strand': h ? 1 : 0, Intercept: h?.intercept ?? 0, Length: h?.length ?? 0, Thickness: h?.thickness ?? 0, 'Tangent Normal': ctx.normal ?? [0, 0, 1], Random: h?.random ?? 0 }; } },
    POINT_INFO: { en: 'Point Info', ko: '점 정보', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodePointInfo', inputs: [], outputs: [N('Position'), V('Radius'), V('Random')], run: (input, node, ctx) => { const p = ctx.particle ?? {}; return { Position: p.location ?? ctx.position ?? zero, Radius: p.size ?? 0, Random: p.random ?? 0 }; } },
    VOLUME_INFO: { en: 'Volume Info', ko: '볼륨 정보', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodeVolumeInfo', inputs: [], outputs: [C('Color'), V('Density'), V('Flame'), V('Temperature')], run: (input, node, ctx) => { const v = ctx.volume ?? {}; return { Color: v.color ?? zero, Density: v.density ?? 0, Flame: v.flame ?? 0, Temperature: v.temperature ?? 0 }; } },
    ATTRIBUTE: { en: 'Attribute', ko: '속성', cat: 'Input', kinds: SURF, bl: 'ShaderNodeAttribute', props: { attribute_type: 'GEOMETRY', attribute_name: '' }, options: { attribute_type: ['GEOMETRY', 'OBJECT', 'INSTANCER', 'VIEW_LAYER'] }, fields: { attribute_name: { kind: 'attribute' } }, inputs: [], outputs: [C('Color'), N('Vector'), V('Fac'), V('Alpha')],
      run: (input, node, ctx) => {
        const name = node.values?.attribute_name ?? '';
        const type = node.values?.attribute_type ?? 'GEOMETRY';
        const v = type === 'GEOMETRY' ? ctx.attribute?.(name) ?? ctx.volume?.[name] : type === 'VIEW_LAYER' ? ctx.sceneProps?.[name] : ctx.object?.props?.[name];
        if (Array.isArray(v)) { const c = [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0]; return { Color: c, Vector: c, Fac: (c[0] + c[1] + c[2]) / 3, Alpha: v[3] ?? 1 }; }
        const f = Number(v ?? 0) || 0;
        return { Color: grey(f), Vector: grey(f), Fac: f, Alpha: v == null ? 0 : 1 };
      } },
    VERTEX_COLOR: { en: 'Color Attribute', ko: '색상 속성', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodeVertexColor', props: { layer_name: '' }, fields: { layer_name: { kind: 'attribute' } }, inputs: [], outputs: [C('Color'), V('Alpha')], run: (input, node, ctx) => { const v = ctx.attribute?.(node.values?.layer_name || '#color'); return v == null ? { Color: zero, Alpha: 0 } : Array.isArray(v) ? { Color: v.slice(0, 3), Alpha: v[3] ?? 1 } : { Color: grey(v), Alpha: 1 }; } },
    UV_MAP: over('UV_MAP', { bl: 'ShaderNodeUVMap', props: { uv_map: '' }, fields: { uv_map: { kind: 'uv' } }, run: (input, node, ctx) => { const uv = (node.values?.uv_map && ctx.uvMap?.(node.values.uv_map)) || ctx.uv || [0, 0]; return { UV: [uv[0], uv[1], 0] }; } }),
    TANGENT: { en: 'Tangent', ko: '탄젠트', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodeTangent', props: { direction_type: 'RADIAL', axis: 'Z', uv_map: '' }, options: { direction_type: ['RADIAL', 'UV_MAP'], axis: ['X', 'Y', 'Z'] }, fields: { uv_map: { kind: 'uv' } }, shows: (node, key) => key === 'direction_type' || (key === 'axis') === ((node.values?.direction_type ?? 'RADIAL') === 'RADIAL'), inputs: [], outputs: [N('Tangent')],
      run: (input, node, ctx) => {
        const n = ctx.normal ?? [0, 0, 1];
        let t = node.values?.direction_type === 'UV_MAP' ? ctx.uvTangent?.(node.values?.uv_map) : null;
        if (!t) {
          const o = ctx.object;
          const local = o?.inverse ? through(o.inverse, ctx.position ?? zero, 1) : ctx.position ?? zero;
          const g = o?.min ? local.map((x, k) => (o.max[k] > o.min[k] ? (x - o.min[k]) / (o.max[k] - o.min[k]) - 0.5 : 0)) : local;
          const axis = node.values?.axis ?? 'Z';
          t = axis === 'X' ? [0, -g[2], g[1]] : axis === 'Y' ? [-g[2], 0, g[0]] : [-g[1], g[0], 0];
          if (o?.matrix) t = through(o.matrix, t, 0);
        }
        return { Tangent: v3.norm(v3.cross(n, v3.norm(v3.cross(t, n)))) };
      } },
    FRESNEL: over('FRESNEL', { bl: 'ShaderNodeFresnel', inputs: [V('IOR', 1.45), N('Normal', null)], run: (input, node, ctx) => { const eta = Math.max(1e-5, input('IOR')); return { Fac: dielectric(ctx.view ? v3.dot(ctx.view, normalIn(input, ctx)) : 1, ctx.backfacing ? 1 / eta : eta) }; } }),
    LAYER_WEIGHT: over('LAYER_WEIGHT', { bl: 'ShaderNodeLayerWeight', inputs: [V('Blend', 0.5), N('Normal', null)], run: (input, node, ctx) => {
      const cos = ctx.view ? Math.abs(v3.dot(ctx.view, normalIn(input, ctx))) : 1;
      const b = Math.max(0, Math.min(1 - 1e-5, input('Blend')));
      const eta = Math.max(1 - b, 1e-5);
      return { Fresnel: dielectric(cos, ctx.backfacing ? eta : 1 / eta), Facing: 1 - (b === 0.5 ? cos : cos ** (b < 0.5 ? 2 * b : 0.5 / (1 - b))) };
    } }),
    LIGHT_PATH: over('LIGHT_PATH', { bl: 'ShaderNodeLightPath', outputs: ['Is Camera Ray', 'Is Shadow Ray', 'Is Diffuse Ray', 'Is Glossy Ray', 'Is Singular Ray', 'Is Reflection Ray', 'Is Transmission Ray', 'Is Volume Scatter Ray', 'Ray Length', 'Ray Depth', 'Diffuse Depth', 'Glossy Depth', 'Transparent Depth', 'Transmission Depth'].map((n) => V(n)),
      run: (input, node, ctx) => {
        const r = ctx.ray ?? { kind: (ctx.depth ?? 0) === 0 ? 'CAMERA' : 'DIFFUSE' };
        const is = (...k) => (k.includes(r.kind) ? 1 : 0);
        return { 'Is Camera Ray': is('CAMERA'), 'Is Shadow Ray': is('SHADOW'), 'Is Diffuse Ray': is('DIFFUSE'), 'Is Glossy Ray': is('GLOSSY'), 'Is Singular Ray': r.singular ? 1 : 0, 'Is Reflection Ray': is('DIFFUSE', 'GLOSSY'), 'Is Transmission Ray': is('TRANSMISSION'), 'Is Volume Scatter Ray': is('VOLUME'), 'Ray Length': ctx.rayLength ?? 0, 'Ray Depth': ctx.depth ?? 0, 'Diffuse Depth': r.diffuse ?? 0, 'Glossy Depth': r.glossy ?? 0, 'Transparent Depth': r.transparent ?? 0, 'Transmission Depth': r.transmission ?? 0 };
      } }),
    LIGHT_FALLOFF: { en: 'Light Falloff', ko: '빛 감쇠', cat: 'Color', kinds: ['SHADER'], bl: 'ShaderNodeLightFalloff', inputs: [V('Strength', 100), V('Smooth', 0)], outputs: [V('Quadratic'), V('Linear'), V('Constant')], run: (input, node, ctx) => { let s = input('Strength'); const r = ctx.rayLength ?? 1; const k = input('Smooth'); if (k > 0) s *= (r * r) / (k + r * r); return { Quadratic: s, Linear: s * r, Constant: s * r * r }; } },
    CAMERA_DATA: over('CAMERA_DATA', { bl: 'ShaderNodeCameraData', outputs: [N('View Vector'), V('View Z Depth'), V('View Distance')], run: (input, node, ctx) => { if (!ctx.camera || !ctx.position) return { 'View Vector': ctx.view ?? [0, 0, 1], 'View Z Depth': ctx.rayLength ?? 0, 'View Distance': ctx.rayLength ?? 0 }; const p = through(ctx.camera, ctx.position, 1); return { 'View Vector': v3.norm([p[0], p[1], -p[2]]), 'View Z Depth': Math.abs(p[2]), 'View Distance': v3.len(p) }; } }),
    WIREFRAME: { en: 'Wireframe', ko: '와이어프레임', cat: 'Input', kinds: ['SHADER'], bl: 'ShaderNodeWireframe', props: { use_pixel_size: false }, flags: ['use_pixel_size'], inputs: [V('Size', 0.01)], outputs: [V('Fac')], run: (input, node, ctx) => { const size = input('Size') * (node.values?.use_pixel_size ? (ctx.pixel ?? 0.002) * Math.max(0, ctx.rayLength ?? 1) : 1); return { Fac: (ctx.edgeDistance?.() ?? Infinity) < size / 2 ? 1 : 0 }; } },
    // ─────────────── textures
    TEX_NOISE: over('TEX_NOISE', { bl: 'ShaderNodeTexNoise', kinds: ALL, props: { noise_dimensions: '3D', noise_type: 'FBM', normalize: true }, options: { noise_dimensions: DIMS, noise_type: FRACTALS }, flags: ['normalize'], shows: (node, key) => key !== 'normalize' || (node.values?.noise_type ?? 'FBM') === 'FBM', inputs: [N('Vector'), V('W', 0), V('Scale', 5), V('Detail', 2), V('Roughness', 0.5), V('Lacunarity', 2), V('Offset', 0), V('Gain', 1), V('Distortion', 0)],
      sockets: (node, all) => {
        const type = node.values?.noise_type ?? 'FBM';
        if (!node.values?.noise_dimensions) return pick(all, new Set(['W', 'Lacunarity', 'Offset', 'Gain', 'Distortion']));
        return pick(all, new Set([...dims(node.values.noise_dimensions), ...(type === 'FBM' || type === 'MULTIFRACTAL' ? ['Offset'] : []), ...(type === 'RIDGED_MULTIFRACTAL' || type === 'HYBRID_MULTIFRACTAL' ? [] : ['Gain'])]));
      },
      run: (input, node, ctx) => {
        // A node from before these settings keeps its own noise.
        const dim = node.values?.noise_dimensions;
        if (!dim) return old.TEX_NOISE.run((name, ...more) => (name === 'Detail' ? input(name) ?? 4 : input(name, ...more)), node, ctx);
        const s = input('Scale');
        const [f, c] = noiseTexture(pointIn(input, ctx, dim).map((x) => x * s), { type: node.values.noise_type, detail: input('Detail'), roughness: input('Roughness'), lacunarity: input('Lacunarity'), offset: input('Offset'), gain: input('Gain'), distortion: input('Distortion'), normalize: node.values.normalize !== false });
        return { Fac: f, Color: c };
      } }),
    TEX_VORONOI: over('TEX_VORONOI', { bl: 'ShaderNodeTexVoronoi', kinds: ALL, props: { voronoi_dimensions: '3D', feature: 'F1', distance: 'EUCLIDEAN', normalize: false }, options: { voronoi_dimensions: DIMS, feature: VORONOI_FEATURES, distance: VORONOI_METRICS }, flags: ['normalize'],
      shows: (node, key) => { const f = node.values?.feature; return key === 'distance' ? node.values?.voronoi_dimensions !== '1D' && f !== 'DISTANCE_TO_EDGE' && f !== 'N_SPHERE_RADIUS' : key !== 'normalize' || f !== 'N_SPHERE_RADIUS'; },
      inputs: [N('Vector'), V('W', 0), V('Scale', 5), V('Detail', 0), V('Roughness', 0.5), V('Lacunarity', 2), V('Smoothness', 1), V('Exponent', 0.5), V('Randomness', 1)], outputs: [V('Distance'), C('Color'), N('Position'), V('W'), V('Radius')],
      sockets: (node, all) => {
        const v = node.values ?? {};
        if (!v.voronoi_dimensions) return { inputs: all.inputs.filter((s) => s.name === 'Vector' || s.name === 'Scale'), outputs: all.outputs.slice(0, 2) };
        const [d, f] = [v.voronoi_dimensions, v.feature];
        const [sphere, edge] = [f === 'N_SPHERE_RADIUS', f === 'DISTANCE_TO_EDGE'];
        const show = sphere ? ['Radius'] : edge ? ['Distance'] : ['Distance', 'Color', ...(d === '1D' ? [] : ['Position']), ...(d === '1D' || d === '4D' ? ['W'] : [])];
        const { inputs } = pick(all, new Set([...dims(d), ...(sphere ? ['Detail', 'Roughness', 'Lacunarity'] : []), ...(f === 'SMOOTH_F1' ? [] : ['Smoothness']), ...(v.distance === 'MINKOWSKI' && !sphere && !edge && d !== '1D' ? [] : ['Exponent'])]));
        return { inputs, outputs: all.outputs.filter((s) => show.includes(s.name)) };
      },
      run: (input, node, ctx) => {
        const v = node.values ?? {};
        const dim = v.voronoi_dimensions;
        if (!dim) return old.TEX_VORONOI.run(input, node, ctx);
        const r = voronoiTexture(pointIn(input, ctx, dim), { scale: input('Scale'), feature: v.feature, metric: v.distance, detail: input('Detail'), roughness: input('Roughness'), lacunarity: input('Lacunarity'), smoothness: input('Smoothness'), exponent: input('Exponent'), randomness: input('Randomness'), normalize: Boolean(v.normalize) });
        const p = r.position ?? zero;
        return { Distance: r.distance ?? 0, Color: r.color ?? zero, Position: dim === '1D' ? zero : [p[0], p[1], p[2] ?? 0], W: dim === '1D' ? p[0] : p[3] ?? 0, Radius: r.radius ?? 0 };
      } }),
    TEX_WAVE: over('TEX_WAVE', { bl: 'ShaderNodeTexWave', props: { wave_type: 'BANDS', bands_direction: 'X', rings_direction: 'X', wave_profile: 'SIN' }, options: { wave_type: ['BANDS', 'RINGS'], bands_direction: ['X', 'Y', 'Z', 'DIAGONAL'], rings_direction: ['X', 'Y', 'Z', 'SPHERICAL'], wave_profile: ['SIN', 'SAW', 'TRI'] }, shows: (node, key) => key !== (node.values?.wave_type === 'RINGS' ? 'bands_direction' : 'rings_direction'), inputs: [...old.TEX_WAVE.inputs, V('Detail Scale', 1), V('Detail Roughness', 0.5), V('Phase Offset', 0)],
      run: (input, node, ctx) => {
        const v = node.values ?? {};
        if (!v.wave_type) return old.TEX_WAVE.run(input, node, ctx);
        const s = input('Scale');
        const f = waveTexture(here(input, ctx).map((x) => x * s), { type: v.wave_type, bands: v.bands_direction, rings: v.rings_direction, profile: v.wave_profile, distortion: input('Distortion'), detail: input('Detail'), detailScale: input('Detail Scale'), detailRoughness: input('Detail Roughness'), phase: input('Phase Offset') });
        return { Fac: f, Color: grey(f) };
      } }),
    TEX_MAGIC: over('TEX_MAGIC', { bl: 'ShaderNodeTexMagic', kinds: ALL, props: { turbulence_depth: 2 }, fields: { turbulence_depth: { kind: 'int', min: 0, max: 10 } }, run: (input, node, ctx) => { if (node.values?.turbulence_depth === undefined) return old.TEX_MAGIC.run(input, node, ctx); const s = input('Scale'); const c = magicTexture(here(input, ctx).map((x) => x * s), node.values.turbulence_depth, input('Distortion')); return { Color: c, Fac: (c[0] + c[1] + c[2]) / 3 }; } }),
    TEX_BRICK: over('TEX_BRICK', { bl: 'ShaderNodeTexBrick', kinds: ALL, props: { offset: 0.5, offset_frequency: 2, squash: 1, squash_frequency: 2 }, fields: { offset: { kind: 'float', min: 0, max: 1 }, offset_frequency: { kind: 'int', min: 1, max: 99 }, squash: { kind: 'float', min: 0, max: 99 }, squash_frequency: { kind: 'int', min: 1, max: 99 } }, inputs: [...old.TEX_BRICK.inputs, V('Mortar Smooth', 0.1), V('Bias', 0)],
      run: (input, node, ctx) => {
        const v = node.values ?? {};
        if (v.offset_frequency === undefined) return old.TEX_BRICK.run(input, node, ctx);
        const s = input('Scale');
        const [f, shade] = brickTexture(here(input, ctx).map((x) => x * s), { mortar: input('Mortar Size'), smooth: input('Mortar Smooth'), bias: input('Bias'), width: Math.max(1e-5, input('Brick Width')), height: Math.max(1e-5, input('Row Height')), offset: v.offset, offsetEvery: v.offset_frequency, squash: v.squash, squashEvery: v.squash_frequency });
        return { Color: mix3(mix3(input('Color1'), input('Color2'), shade), input('Mortar'), f), Fac: f };
      } }),
    TEX_CHECKER: over('TEX_CHECKER', { bl: 'ShaderNodeTexChecker', kinds: ALL, run: (input, node, ctx) => { const s = input('Scale'); const one = checkerAt(here(input, ctx).map((x) => x * s)); return { Color: one ? input('Color1') : input('Color2'), Fac: one ? 1 : 0 }; } }),
    TEX_GRADIENT: over('TEX_GRADIENT', { bl: 'ShaderNodeTexGradient', kinds: ALL, props: { gradient_type: 'LINEAR' }, options: { gradient_type: GRADIENTS }, run: (input, node, ctx) => { const g = gradientTexture(here(input, ctx), node.values?.gradient_type ?? 'LINEAR'); const f = ctx.fields ? g : clamp01(g); return { Color: grey(f), Fac: f }; } }),
    TEX_WHITE_NOISE: over('TEX_WHITE_NOISE', { bl: 'ShaderNodeTexWhiteNoise', props: { noise_dimensions: '3D' }, options: { noise_dimensions: DIMS }, inputs: [N('Vector'), V('W', 0)], sockets: (node, all) => pick(all, new Set(dims(node.values?.noise_dimensions ?? '3D'))), run: (input, node, ctx) => { const dim = node.values?.noise_dimensions; if (!dim) return old.TEX_WHITE_NOISE.run(input, node, ctx); const [f, c] = whiteNoise(pointIn(input, ctx, dim)); return { Value: f, Color: c }; } }),
    TEX_GABOR: { en: 'Gabor Texture', ko: '가보르 텍스처', cat: 'Texture', kinds: ALL, bl: 'ShaderNodeTexGabor', props: { gabor_type: '2D' }, options: { gabor_type: ['2D', '3D'] }, inputs: [N('Vector'), V('Scale', 5), V('Frequency', 2), V('Anisotropy', 1), V('Orientation', Math.PI / 4), N('Orientation 3D', [Math.SQRT2, Math.SQRT2, 0])], outputs: [V('Value'), V('Phase'), V('Intensity')],
      sockets: (node, all) => pick(all, new Set([node.values?.gabor_type === '3D' ? 'Orientation' : 'Orientation 3D'])),
      run: (input, node, ctx) => { const r = gaborTexture(here(input, ctx), { kind: node.values?.gabor_type ?? '2D', scale: input('Scale'), frequency: input('Frequency'), anisotropy: input('Anisotropy'), orientation: input('Orientation'), direction: input('Orientation 3D') }); return { Value: r.value, Phase: r.phase, Intensity: r.intensity }; } },
    TEX_IMAGE: over('TEX_IMAGE', { bl: 'ShaderNodeTexImage', props: { image: null, interpolation: 'Linear', projection: 'FLAT', projection_blend: 0, extension: 'REPEAT', colorspace: 'sRGB' }, options: { interpolation: ['Linear', 'Closest', 'Cubic', 'Smart'], projection: ['FLAT', 'BOX', 'SPHERE', 'TUBE'], extension: ['REPEAT', 'EXTEND', 'CLIP', 'MIRROR'], colorspace: ['sRGB', 'Non-Color'] }, fields: { projection_blend: { kind: 'float', min: 0, max: 1 } }, shows: (node, key) => key !== 'projection_blend' || node.values?.projection === 'BOX',
      run: (input, node, ctx) => {
        const v = node.values ?? {};
        const img = ctx.images?.[v.image];
        if (!v.interpolation && !img?.tiles && !img?.data) return old.TEX_IMAGE.run(input, node, ctx);
        if (!img) return { Color: [1, 0, 1], Alpha: 1 };
        const p = input('Vector', null) ?? [ctx.uv?.[0] ?? 0, ctx.uv?.[1] ?? 0, 0];
        const look = { interpolation: v.interpolation, extension: v.extension, raw: v.colorspace === 'Non-Color' };
        let c;
        if (v.projection === 'BOX') {
          // Three pictures, one along each axis, mixed by which way the surface faces.
          const n = ctx.object?.matrix ? backNormal(ctx.object.matrix, ctx.normal ?? [0, 0, 1]) : ctx.normal ?? [0, 0, 1];
          const k = boxWeights(n, v.projection_blend ?? 0);
          c = [0, 0, 0, 0];
          const sides = [[n[0] < 0 ? 1 - p[1] : p[1], p[2]], [n[1] > 0 ? 1 - p[0] : p[0], p[2]], [n[2] > 0 ? 1 - p[1] : p[1], p[0]]];
          for (let i = 0; i < 3; i++) if (k[i] > 0) samplePicture(img, sides[i][0], sides[i][1], look).forEach((x, j) => { c[j] += x * k[i]; });
        } else {
          let [u, w] = [p[0], p[1]];
          if (v.projection === 'SPHERE' || v.projection === 'TUBE') {
            const q = p.map((x) => x - 0.5);
            const l = v.projection === 'TUBE' ? Math.hypot(q[0], q[1]) : v3.len(q);
            u = l > 0 && (q[0] || q[1]) ? (1 - Math.atan2(q[0], q[1]) / Math.PI) * 0.5 : 0;
            w = v.projection === 'TUBE' ? (q[2] + 1) * 0.5 : l > 0 ? 1 - Math.acos(Math.max(-1, Math.min(1, q[2] / l))) / Math.PI : 0;
          }
          const [tile, a, b] = tileAt(img, u, w);
          c = tile ? samplePicture(tile, a, b, look) : [1, 0, 1, 1];
        }
        return { Color: c.slice(0, 3), Alpha: c[3] };
      } }),
    TEX_ENVIRONMENT: over('TEX_ENVIRONMENT', { bl: 'ShaderNodeTexEnvironment', kinds: SURF, props: { image: null, projection: 'EQUIRECTANGULAR', interpolation: 'Linear', colorspace: 'sRGB' }, options: { projection: ['EQUIRECTANGULAR', 'MIRROR_BALL'], interpolation: ['Linear', 'Closest', 'Cubic', 'Smart'], colorspace: ['sRGB', 'Non-Color'] },
      run: (input, node, ctx) => {
        const v = node.values ?? {};
        const img = ctx.images?.[v.image];
        if (!v.projection && !img?.data) return old.TEX_ENVIRONMENT.run(input, node, ctx);
        if (!img) return { Color: [1, 0, 1] };
        const [u, w] = directionUV(v3.norm(input('Vector', null) ?? ctx.normal ?? [0, 0, 1]), v.projection);
        return { Color: samplePicture(img, u, w, { interpolation: v.interpolation, raw: v.colorspace === 'Non-Color' }).slice(0, 3) };
      } }),
    TEX_SKY: over('TEX_SKY', { bl: 'ShaderNodeTexSky', kinds: SURF, props: { sky_type: 'NISHITA', sun_direction: [0, 0, 1], turbidity: 2.2, ground_albedo: 0.3, sun_disc: true, sun_size: 0.009512, sun_intensity: 1, sun_elevation: 0.2618, sun_rotation: 0, altitude: 0, air_density: 1, dust_density: 1, ozone_density: 1 }, options: { sky_type: ['NISHITA', 'PREETHAM', 'HOSEK_WILKIE', 'GRADIENT'] }, flags: ['sun_disc'],
      fields: { sun_direction: { kind: 'vector' }, turbidity: { kind: 'float', min: 1, max: 10 }, ground_albedo: { kind: 'float', min: 0, max: 1 }, sun_size: { kind: 'angle', min: 0, max: Math.PI / 2 }, sun_intensity: { kind: 'float', min: 0, max: 1000 }, sun_elevation: { kind: 'angle' }, sun_rotation: { kind: 'angle' }, altitude: { kind: 'float', min: 0, max: 60000 }, air_density: { kind: 'float', min: 0, max: 10 }, dust_density: { kind: 'float', min: 0, max: 10 }, ozone_density: { kind: 'float', min: 0, max: 10 } },
      shows: (node, key) => key === 'sky_type' || ({ NISHITA: ['sun_disc', 'sun_size', 'sun_intensity', 'sun_elevation', 'sun_rotation', 'altitude', 'air_density', 'dust_density', 'ozone_density'], PREETHAM: ['sun_direction', 'turbidity'], HOSEK_WILKIE: ['sun_direction', 'turbidity', 'ground_albedo'] }[node.values?.sky_type] ?? []).includes(key),
      inputs: [N('Vector', null), ...old.TEX_SKY.inputs], sockets: (node, all) => ({ inputs: !node.values?.sky_type || node.values.sky_type === 'GRADIENT' ? all.inputs : all.inputs.slice(0, 1), outputs: all.outputs }),
      run: (input, node, ctx) => { const v = node.values ?? {}; const d = v3.norm(input('Vector', null) ?? ctx.normal ?? [0, 0, 1]); return !v.sky_type || v.sky_type === 'GRADIENT' ? old.TEX_SKY.run(input, node, { ...ctx, normal: d }) : { Color: skyColor(v, d, Boolean(ctx.noSun)) }; } }),
    TEX_IES: { en: 'IES Texture', ko: 'IES 텍스처', cat: 'Texture', kinds: ['SHADER'], bl: 'ShaderNodeTexIES', props: { source: '' }, fields: { source: { kind: 'area', file: '.ies' } }, inputs: [N('Vector', null), V('Strength', 1)], outputs: [V('Fac')], run: (input, node, ctx) => { const data = parseIES(node.values?.source ?? ''); return { Fac: data ? iesAt(data, v3.norm(input('Vector', null) ?? (ctx.lamp ? ctx.normal : null) ?? [0, 0, -1])) * input('Strength') : 0 }; } },
    TEX_POINT_DENSITY: { en: 'Point Density', ko: '점 밀도', cat: 'Texture', kinds: ['SHADER'], bl: 'ShaderNodeTexPointDensity', props: { point_source: 'PARTICLE_SYSTEM', object: null, radius: 0.3, particle_color_source: 'PARTICLE_AGE', vertex_color_source: 'VERTEX_COLOR', vertex_attribute_name: '' }, options: { point_source: ['PARTICLE_SYSTEM', 'OBJECT'], particle_color_source: ['PARTICLE_AGE', 'PARTICLE_SPEED', 'PARTICLE_VELOCITY'], vertex_color_source: ['VERTEX_COLOR', 'VERTEX_WEIGHT', 'VERTEX_NORMAL'] }, fields: { object: { kind: 'object' }, radius: { kind: 'float', min: 0.001, max: 100 }, vertex_attribute_name: { kind: 'text' } },
      shows: (node, key) => (node.values?.point_source === 'OBJECT' ? key !== 'particle_color_source' : !key.startsWith('vertex_')), inputs: [N('Vector', null)], outputs: [C('Color'), V('Density')],
      run: (input, node, ctx) => ctx.pointCloud?.(node, input('Vector', null) ?? ctx.position ?? zero) ?? { Color: zero, Density: 0 } },
    // ─────────────── colour
    MIX_RGB: over('MIX_RGB', { bl: 'ShaderNodeMixRGB', kinds: ALL, options: { blend: BLEND_TYPES }, props: { blend: 'MIX', use_clamp: false }, flags: ['use_clamp'], run: (input, node) => { const c = blendColors(node.values?.blend ?? 'MIX', input('A'), input('B'), clamp01(input('Fac')), tools); return { Result: node.values?.use_clamp ? c.map(clamp01) : c }; } }),
    MIX: { en: 'Mix', ko: '혼합', cat: 'Converter', kinds: ALL, bl: 'ShaderNodeMix', props: { data_type: 'FLOAT', factor_mode: 'UNIFORM', blend_type: 'MIX', clamp_factor: true, clamp_result: false }, options: { data_type: ['FLOAT', 'VECTOR', 'RGBA', 'ROTATION'], factor_mode: ['UNIFORM', 'NON_UNIFORM'], blend_type: BLEND_TYPES }, flags: ['clamp_factor', 'clamp_result'],
      shows: (node, key) => { const t = node.values?.data_type ?? 'FLOAT'; return key === 'data_type' || key === 'clamp_factor' || (key === 'factor_mode' && t === 'VECTOR') || (t === 'RGBA' && (key === 'blend_type' || key === 'clamp_result')); }, inputs: [V('Factor', 0.5), V('A', 0), V('B', 0)], outputs: [V('Result')],
      sockets: (node) => { const t = node.values?.data_type ?? 'FLOAT'; const of = (name) => (t === 'RGBA' ? C(name, [0.5, 0.5, 0.5]) : t === 'VECTOR' ? N(name) : t === 'ROTATION' ? { name, type: 'ROTATION', def: [0, 0, 0, 1] } : V(name, 0)); return { inputs: [t === 'VECTOR' && node.values?.factor_mode === 'NON_UNIFORM' ? N('Factor', [0.5, 0.5, 0.5]) : V('Factor', 0.5), of('A'), of('B')], outputs: [of('Result')] }; },
      run: (input, node) => {
        const v = node.values ?? {};
        const type = v.data_type ?? 'FLOAT';
        let f = input('Factor');
        if (v.clamp_factor !== false) f = Array.isArray(f) ? f.map(clamp01) : clamp01(f);
        const [a, b] = [input('A'), input('B')];
        if (type === 'RGBA') { const c = blendColors(v.blend_type ?? 'MIX', a, b, f, tools); return { Result: v.clamp_result ? c.map(clamp01) : c }; }
        if (type === 'VECTOR') return { Result: a.map((x, k) => x + (b[k] - x) * (Array.isArray(f) ? f[k] : f)) };
        if (type === 'ROTATION') return { Result: slerp(a, b, f) };
        return { Result: a * (1 - f) + b * f };
      } },
    INVERT: over('INVERT', { bl: 'ShaderNodeInvert', kinds: SURF }),
    HUE_SAT: over('HUE_SAT', { bl: 'ShaderNodeHueSaturation', kinds: SURF, inputs: [...old.HUE_SAT.inputs, V('Fac', 1)], run: (input) => { const c = input('Color'); const hsv = rgbToHsv(c); const out = hsvToRgb([fract(hsv[0] + input('Hue') + 0.5), clamp01(hsv[1] * input('Saturation')), hsv[2] * input('Value')]); const f = input('Fac'); return { Color: out.map((x, k) => Math.max(0, c[k] + (x - c[k]) * f)) }; } }),
    BRIGHT_CONTRAST: over('BRIGHT_CONTRAST', { bl: 'ShaderNodeBrightContrast' }),
    GAMMA: over('GAMMA', { bl: 'ShaderNodeGamma' }),
    RGB_CURVES: { en: 'RGB Curves', ko: 'RGB 커브', cat: 'Color', kinds: ALL, bl: 'ShaderNodeRGBCurve', props: { curves: { C: LINE, R: LINE, G: LINE, B: LINE }, extend: 'EXTRAPOLATED' }, options: { extend: ['EXTRAPOLATED', 'HORIZONTAL', 'OLD'] }, curve: ['C', 'R', 'G', 'B'], inputs: [V('Fac', 1), C('Color', [1, 1, 1])], outputs: [C('Color')], run: (input, node) => { const c = input('Color').slice(0, 3); const f = input('Fac'); const to = nodeCurves(node, ['R', 'G', 'B'], c, 'C'); return { Color: c.map((x, i) => x + (to[i] - x) * f) }; } },
    VECTOR_CURVES: { en: 'Vector Curves', ko: '벡터 커브', cat: 'Vector', kinds: ALL, bl: 'ShaderNodeVectorCurve', props: { curves: { X: WIDE, Y: WIDE, Z: WIDE }, extend: 'EXTRAPOLATED' }, options: { extend: ['EXTRAPOLATED', 'HORIZONTAL', 'OLD'] }, curve: ['X', 'Y', 'Z'], curveRange: [-1, 1], inputs: [V('Fac', 1), N('Vector')], outputs: [N('Vector')], run: (input, node) => { const v = input('Vector'); const f = input('Fac'); const to = nodeCurves(node, ['X', 'Y', 'Z'], v, null, -1); return { Vector: v.map((x, i) => x + (to[i] - x) * f) }; } },
    FLOAT_CURVE: { en: 'Float Curve', ko: '실수 커브', cat: 'Converter', kinds: ALL, bl: 'ShaderNodeFloatCurve', props: { curves: { C: LINE }, extend: 'EXTRAPOLATED' }, options: { extend: ['EXTRAPOLATED', 'HORIZONTAL', 'OLD'] }, curve: ['C'], inputs: [V('Factor', 1), V('Value', 1)], outputs: [V('Value')], run: (input, node) => { const x = input('Value'); return { Value: x + (nodeCurves(node, ['C'], [x])[0] - x) * input('Factor') }; } },
    COLOR_RAMP: over('COLOR_RAMP', { bl: 'ShaderNodeValToRGB', kinds: ALL, props: { ...old.COLOR_RAMP.props, color_mode: 'RGB', interpolation: 'LINEAR', hue_interpolation: 'NEAR' }, options: { color_mode: ['RGB', 'HSV', 'HSL'], interpolation: ['EASE', 'CARDINAL', 'LINEAR', 'B_SPLINE', 'CONSTANT'], hue_interpolation: ['NEAR', 'FAR', 'CW', 'CCW'] }, shows: (node, key) => key === 'color_mode' || (key === 'interpolation') === ((node.values?.color_mode ?? 'RGB') === 'RGB'), run: (input, node) => { const c = rampAt(node.values, input('Fac'), tools); return { Color: c.slice(0, 3), Alpha: c[3] }; } }),
    // ─────────────── converters
    MATH: over('MATH', { bl: 'ShaderNodeMath', props: { operation: 'ADD', use_clamp: false }, options: { operation: Object.keys(MATH_OPS) }, flags: ['use_clamp'], inputs: [V('A', 0.5), V('B', 0.5), V('C', 0.5)], sockets: (node, all) => ({ inputs: all.inputs.slice(0, (MATH_OPS[node.values?.operation ?? 'ADD'] ?? MATH_OPS.ADD)[0]), outputs: all.outputs }),
      run: (input, node) => { const [n, fn] = MATH_OPS[node.values?.operation ?? 'ADD'] ?? MATH_OPS.ADD; const v = fn(input('A'), n > 1 ? input('B') : 0, n > 2 ? input('C') : 0); return { Value: node.values?.use_clamp ? clamp01(v) : v }; } }),
    VECTOR_MATH: over('VECTOR_MATH', { bl: 'ShaderNodeVectorMath', kinds: ALL, options: { operation: Object.keys(VECTOR_OPS) }, inputs: [N('A'), N('B'), N('C'), V('Scale', 1)],
      sockets: (node, all) => { const op = node.values?.operation ?? 'ADD'; const [takes, number] = VECTOR_OPS[OLD_VECTOR[op] ?? op] ?? VECTOR_OPS.ADD; const oldScale = op === 'SCALE' && node.values?.Scale === undefined && node.values?.B; return { inputs: all.inputs.filter((s) => (oldScale ? s.name === 'A' || s.name === 'B' : takes.includes(s.name === 'Scale' ? 'S' : s.name))), outputs: all.outputs.filter((s) => (number ? s.name === 'Value' : s.name === 'Vector')) }; },
      run: (input, node) => {
        const op = node.values?.operation ?? 'ADD';
        const [takes, number, fn] = VECTOR_OPS[OLD_VECTOR[op] ?? op] ?? VECTOR_OPS.ADD;
        // Scale used to read its factor from B.
        const oldScale = op === 'SCALE' && node.values?.Scale === undefined && node.values?.B;
        const b = oldScale || takes.includes('B') ? input('B') : zero;
        const v = fn(input('A'), b, takes.includes('C') ? input('C') : zero, oldScale ? b[0] : takes.includes('S') ? input('Scale') : 1);
        return number ? { Vector: zero, Value: v } : { Vector: v, Value: 0 };
      } }),
    COMBINE_XYZ: over('COMBINE_XYZ', { bl: 'ShaderNodeCombineXYZ', kinds: ALL }),
    SEPARATE_XYZ: over('SEPARATE_XYZ', { bl: 'ShaderNodeSeparateXYZ', kinds: ALL }),
    COMBINE_COLOR: over('COMBINE_COLOR', { bl: ['ShaderNodeCombineColor', 'ShaderNodeCombineRGB', 'ShaderNodeCombineHSV', 'FunctionNodeCombineColor'], kinds: ALL, props: { mode: 'RGB' }, options: { mode: ['RGB', 'HSV', 'HSL'] }, run: (input, node) => { const c = [input('Red'), input('Green'), input('Blue')]; const m = node.values?.mode; return { Color: m === 'HSV' ? hsvToRgb(c) : m === 'HSL' ? hslToRgb(c) : c }; } }),
    SEPARATE_COLOR: over('SEPARATE_COLOR', { bl: ['ShaderNodeSeparateColor', 'ShaderNodeSeparateRGB', 'ShaderNodeSeparateHSV', 'FunctionNodeSeparateColor'], kinds: ALL, props: { mode: 'RGB' }, options: { mode: ['RGB', 'HSV', 'HSL'] }, run: (input, node) => { const c = input('Color'); const m = node.values?.mode; const o = m === 'HSV' ? rgbToHsv(c) : m === 'HSL' ? rgbToHsl(c) : c; return { Red: o[0], Green: o[1], Blue: o[2] }; } }),
    RGB_TO_BW: over('RGB_TO_BW', { bl: 'ShaderNodeRGBToBW' }),
    BLACKBODY: over('BLACKBODY', { bl: 'ShaderNodeBlackbody', kinds: ALL, props: { exact: true }, run: (input, node, ctx) => (node.values?.exact ? { Color: blackbody(input('Temperature')) } : old.BLACKBODY.run(input, node, ctx)) }),
    WAVELENGTH: over('WAVELENGTH', { bl: 'ShaderNodeWavelength', props: { exact: true }, run: (input, node, ctx) => (node.values?.exact ? { Color: xyzToRgb(...spectralXYZ(input('Wavelength'))).map((x) => Math.max(0, x / 2.52)) } : old.WAVELENGTH.run(input, node, ctx)) }),
    CLAMP: over('CLAMP', { bl: 'ShaderNodeClamp', props: { clamp_type: 'MINMAX' }, options: { clamp_type: ['MINMAX', 'RANGE'] }, run: (input, node) => { let [a, b] = [input('Min'), input('Max')]; if (node.values?.clamp_type === 'RANGE' && a > b) [a, b] = [b, a]; return { Result: Math.min(b, Math.max(a, input('Value'))) }; } }),
    MAP_RANGE: over('MAP_RANGE', { bl: 'ShaderNodeMapRange', props: { clamp: 'TRUE', interpolation_type: 'LINEAR', data_type: 'FLOAT' }, options: { clamp: ['TRUE', 'FALSE'], interpolation_type: ['LINEAR', 'STEPPED', 'SMOOTHSTEP', 'SMOOTHERSTEP'], data_type: ['FLOAT', 'FLOAT_VECTOR'] }, inputs: [...old.MAP_RANGE.inputs, V('Steps', 4)],
      sockets: (node, all) => {
        const list = all.inputs.filter((s) => s.name !== 'Steps' || node.values?.interpolation_type === 'STEPPED');
        return node.values?.data_type === 'FLOAT_VECTOR' ? { inputs: list.map((s) => (s.name === 'Value' ? N('Vector') : N(s.name, grey(s.def)))), outputs: [N('Vector')] } : { inputs: list, outputs: all.outputs };
      },
      run: (input, node) => {
        const v = node.values ?? {};
        const how = v.interpolation_type ?? 'LINEAR';
        const hold = (v.clamp ?? 'TRUE') === 'TRUE' || v.clamp === true;
        const one = (x, a, b, c, d, steps) => {
          let t = b === a ? 0 : (x - a) / (b - a);
          if (how === 'STEPPED') t = steps > 0 ? Math.floor(t * (steps + 1)) / steps : 0;
          else if (how !== 'LINEAR') { t = clamp01(t); t = how === 'SMOOTHSTEP' ? t * t * (3 - 2 * t) : t * t * t * (t * (t * 6 - 15) + 10); }
          const out = c + (d - c) * t;
          return hold ? Math.max(Math.min(c, d), Math.min(Math.max(c, d), out)) : out;
        };
        const range = ['From Min', 'From Max', 'To Min', 'To Max', 'Steps'].map((name) => input(name));
        if (v.data_type === 'FLOAT_VECTOR') return { Vector: input('Vector').map((q, k) => one(q, ...range.map((r) => (Array.isArray(r) ? r[k] : r)))) };
        return { Result: one(input('Value'), ...range) };
      } }),
    SQUEEZE: { en: 'Squeeze Value', ko: '값 압축', cat: 'Converter', kinds: SURF, bl: 'ShaderNodeSqueeze', inputs: [V('Value', 0), V('Width', 1), V('Center', 0)], outputs: [V('Value')], run: (input) => ({ Value: 1 / (1 + Math.E ** -((input('Value') - input('Center')) * input('Width'))) }) },
    // ─────────────── vectors
    MAPPING: over('MAPPING', { bl: 'ShaderNodeMapping', kinds: SURF, props: { vector_type: 'POINT' }, options: { vector_type: ['POINT', 'TEXTURE', 'VECTOR', 'NORMAL'] }, inputs: [N('Vector'), N('Location'), N('Rotation'), N('Scale', [1, 1, 1])], sockets: (node, all) => pick(all, new Set(['VECTOR', 'NORMAL'].includes(node.values?.vector_type) ? ['Location'] : [])),
      run: (input, node) => {
        const [p, l, r, s] = [input('Vector'), input('Location'), input('Rotation'), input('Scale')];
        const times = p.map((x, k) => x * s[k]);
        const over_ = (a) => a.map((x, k) => (s[k] ? x / s[k] : 0));
        switch (node.values?.vector_type ?? 'POINT') {
          case 'TEXTURE': return { Vector: over_(eulerBack(v3.sub(p, l), r)) };
          case 'VECTOR': return { Vector: eulerTurn(times, r) };
          case 'NORMAL': return { Vector: v3.norm(eulerTurn(over_(p), r)) };
          default: return { Vector: v3.add(eulerTurn(times, r), l) };
        }
      } }),
    VECTOR_ROTATE: over('VECTOR_ROTATE', { bl: 'ShaderNodeVectorRotate', kinds: ALL, props: { rotation_type: 'AXIS_ANGLE', invert: false }, options: { rotation_type: ['AXIS_ANGLE', 'X_AXIS', 'Y_AXIS', 'Z_AXIS', 'EULER_XYZ'] }, flags: ['invert'], inputs: [...old.VECTOR_ROTATE.inputs, N('Rotation')],
      sockets: (node, all) => { const t = node.values?.rotation_type ?? 'AXIS_ANGLE'; return pick(all, new Set(t === 'AXIS_ANGLE' ? ['Rotation'] : t === 'EULER_XYZ' ? ['Axis', 'Angle'] : ['Axis', 'Rotation'])); },
      run: (input, node) => {
        const t = node.values?.rotation_type ?? 'AXIS_ANGLE';
        const back = node.values?.invert;
        const c = input('Center');
        if (t === 'EULER_XYZ') return { Vector: v3.add((back ? eulerBack : eulerTurn)(v3.sub(input('Vector'), c), input('Rotation')), c) };
        const axis = { X_AXIS: [1, 0, 0], Y_AXIS: [0, 1, 0], Z_AXIS: [0, 0, 1] }[t];
        return old.VECTOR_ROTATE.run((name) => (name === 'Axis' && axis ? axis : name === 'Angle' && back ? -input('Angle') : input(name)), node);
      } }),
    VECTOR_TRANSFORM: { en: 'Vector Transform', ko: '벡터 변환', cat: 'Vector', kinds: SURF, bl: 'ShaderNodeVectorTransform', props: { vector_type: 'VECTOR', convert_from: 'WORLD', convert_to: 'OBJECT' }, options: { vector_type: ['POINT', 'VECTOR', 'NORMAL'], convert_from: ['WORLD', 'OBJECT', 'CAMERA'], convert_to: ['WORLD', 'OBJECT', 'CAMERA'] }, inputs: [N('Vector', [0.5, 0.5, 0.5])], outputs: [N('Vector')],
      run: (input, node, ctx) => {
        const { vector_type: type = 'VECTOR', convert_from: from = 'WORLD', convert_to: to = 'OBJECT' } = node.values ?? {};
        let p = input('Vector');
        if (from === to) return { Vector: p };
        const w = type === 'POINT' ? 1 : 0;
        if (from === 'OBJECT' && ctx.object?.matrix) p = type === 'NORMAL' ? backNormal(ctx.object.inverse, p) : through(ctx.object.matrix, p, w);
        else if (from === 'CAMERA' && ctx.cameraBack) p = through(ctx.cameraBack, [p[0], p[1], -p[2]], w);
        if (to === 'OBJECT' && ctx.object?.inverse) p = type === 'NORMAL' ? backNormal(ctx.object.matrix, p) : through(ctx.object.inverse, p, w);
        else if (to === 'CAMERA' && ctx.camera) { p = through(ctx.camera, p, w); p = [p[0], p[1], -p[2]]; }
        return { Vector: type === 'NORMAL' ? v3.norm(p) : p };
      } },
    VALUE: over('VALUE', { bl: 'ShaderNodeValue' }),
    RGB: over('RGB', { bl: 'ShaderNodeRGB' }),
    SCRIPT_OSL: over('SCRIPT_OSL', { bl: 'ShaderNodeScript' }),
  };
  return made;
}

/** How much each of a box's three pictures counts for a surface facing `n`. */
function boxWeights(n, blend) {
  const a = n.map(Math.abs);
  const sum = a[0] + a[1] + a[2] || 1;
  const w = a.map((x) => x / sum);
  const limit = 0.5 * (1 + blend);
  for (let i = 0; i < 3; i++) { const [j, k] = [(i + 1) % 3, (i + 2) % 3]; if (w[i] > limit * (w[i] + w[j]) && w[i] > limit * (w[i] + w[k])) return [0, 1, 2].map((x) => (x === i ? 1 : 0)); }
  if (!(blend > 0)) { const most = w.indexOf(Math.max(...w)); return [0, 1, 2].map((x) => (x === most ? 1 : 0)); }
  const out = [0, 0, 0];
  for (const [i, j, k] of [[0, 1, 2], [1, 2, 0], [0, 2, 1]]) {
    // Two sides meet and the third is out of it.
    if (w[k] < (1 - limit) * (w[j] + w[k]) && w[k] < (1 - limit) * (w[i] + w[k])) { out[i] = clamp01((w[i] / (w[i] + w[j]) - 0.5 * (1 - blend)) / blend); out[j] = 1 - out[i]; return out; }
  }
  return w.map((x) => ((2 - limit) * x + (limit - 1)) / (2 * limit - 1));
}

/** How much a clear material reflects, seen at an angle (cosine) across an index step. */
export function dielectric(cos, eta) {
  const c = Math.abs(cos);
  const g2 = eta * eta - 1 + c * c;
  if (g2 <= 0) return 1;
  const g = Math.sqrt(g2);
  const A = (g - c) / (g + c);
  const B = (c * (g + c) - 1) / (c * (g - c) + 1);
  return 0.5 * A * A * (1 + B * B);
}

/** Between two turns (x, y, z, w), the short way round. */
export function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d *= s;
  let [p, q] = [1 - t, t];
  if (d < 0.9999) { const o = Math.acos(d); const k = Math.sin(o); p = Math.sin((1 - t) * o) / k; q = Math.sin(t * o) / k; }
  const out = a.map((x, k) => x * p + b[k] * q * s);
  const l = Math.hypot(...out) || 1;
  return out.map((x) => x / l);
}
