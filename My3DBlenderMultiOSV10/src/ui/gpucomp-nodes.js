// Shaders for the compositor's nodes as they work now: those that take each pixel by itself, and the simplest of those that look around. A node as it is in older documents
// keeps its shader in gpucomp.js. Every one gives what its function in core/comp gives; what it cannot take is left to that function.
import { NODE_TYPES } from '../core/nodes.js';
import { rowWeights } from '../core/comp/blur.js';
import { FLAT_CURVES, around, curveTable } from '../core/comp/color.js';
import { FILTER_KERNELS } from '../core/comp/filters.js';
import { IDENTITY, back, four, lie, isPicture, over, sameSize } from '../core/comp/kit.js';
import { WIDE } from '../core/comp/utility.js';
import { whiteBalance } from '../core/comp/white.js';

const LINE = [[0, 0], [1, 1]];

const HELP = `
float powerOr(float x, float g) { return x > 0.0 ? pow(x, g) : x; }
float toS(float c) { return c < 0.0031308 ? max(0.0, c * 12.92) : 1.055 * pow(c, 1.0 / 2.4) - 0.055; }
float fromS(float c) { return c < 0.04045 ? max(0.0, c / 12.92) : pow((c + 0.055) / 1.055, 2.4); }
float line01(float a, float b, float x) { return x <= a ? 0.0 : x >= b ? 1.0 : (x - a) / (b - a); }
vec3 toHsl(vec3 c) {
  float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)), l = (hi + lo) / 2.0, d = hi - lo;
  if (d < 1e-9) return vec3(0.0, 0.0, l);
  return vec3((hi == c.r ? (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0) : hi == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0) / 6.0, l > 0.5 ? d / (2.0 - hi - lo) : d / (hi + lo), l);
}
vec3 fromHsl(vec3 c) { float k = (1.0 - abs(2.0 * c.z - 1.0)) * c.y, h = c.x * 6.0; return (clamp(vec3(abs(h - 3.0) - 1.0, 2.0 - abs(h - 2.0), 2.0 - abs(h - 4.0)), 0.0, 1.0) - 0.5) * k + c.z; }
vec3 toYcc(vec3 c, int m) {
  return m == 0 ? vec3(dot(c, vec3(0.257, 0.504, 0.098)), dot(c, vec3(-0.148, -0.291, 0.439)), dot(c, vec3(0.439, -0.368, -0.071))) + vec3(16.0, 128.0, 128.0) / 255.0
    : m == 1 ? vec3(dot(c, vec3(0.183, 0.614, 0.062)), dot(c, vec3(-0.101, -0.338, 0.439)), dot(c, vec3(0.439, -0.399, -0.04))) + vec3(16.0, 128.0, 128.0) / 255.0
    : vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(-0.16874, -0.33126, 0.5)), dot(c, vec3(0.5, -0.41869, -0.08131))) + vec3(0.0, 128.0, 128.0) / 255.0;
}
vec3 fromYcc(vec3 c, int m) {
  vec3 q = c - vec3(m == 2 ? 0.0 : 16.0, 128.0, 128.0) / 255.0;
  return m == 0 ? vec3(1.164 * q.x + 1.596 * q.z, 1.164 * q.x - 0.813 * q.z - 0.392 * q.y, 1.164 * q.x + 2.017 * q.y)
    : m == 1 ? vec3(1.164 * q.x + 1.793 * q.z, 1.164 * q.x - 0.534 * q.z - 0.213 * q.y, 1.164 * q.x + 2.115 * q.y)
    : vec3(q.x + 1.402 * q.z, q.x - 0.34414 * q.y - 0.71414 * q.z, q.x + 1.772 * q.y);
}
vec3 toYuv(vec3 c) { return vec3(lum(c), dot(c, vec3(-0.09991, -0.33609, 0.436)), dot(c, vec3(0.615, -0.55861, -0.05639))); }
vec3 fromYuv(vec3 c) { return vec3(c.x + 1.28033 * c.z, c.x - 0.21482 * c.y - 0.38059 * c.z, c.x + 2.12798 * c.y); }
`;
/** A curve that lies in a picture of its own, a row to each curve: 257 heights, then how it goes on before and after. */
const CURVES = `
float curve(int row, float x) {
  float n = 256.0, p = (x - from) / (1.0 - from);
  if (p < 0.0) return texelFetch(K, ivec2(0, row), 0).r + (x - from) * texelFetch(K, ivec2(257, row), 0).r;
  if (p >= 1.0) return texelFetch(K, ivec2(256, row), 0).r + (x - 1.0) * texelFetch(K, ivec2(258, row), 0).r;
  float i = floor(p * n), f = p * n - i;
  return mix(texelFetch(K, ivec2(int(i), row), 0).r, texelFetch(K, ivec2(int(i) + 1, row), 0).r, f);
}`;

const BLENDS = {
  MIX: 'mix(a, b, t)', DARKEN: 'mix(a, min(a, b), t)', LIGHTEN: 'mix(a, max(a, b), t)', MULTIPLY: 'mix(a, a * b, t)', ADD: 'a + b * t', SUBTRACT: 'a - b * t', DIFFERENCE: 'mix(a, abs(a - b), t)', LINEAR_LIGHT: 'a + (2.0 * b - 1.0) * t',
  SOFT_LIGHT: 'mix(a, (1.0 - a) * b * a + a * (1.0 - (1.0 - b) * (1.0 - a)), t)', DIVIDE: 'vec3(b.x != 0.0 ? mix(a.x, a.x / b.x, t) : a.x, b.y != 0.0 ? mix(a.y, a.y / b.y, t) : a.y, b.z != 0.0 ? mix(a.z, a.z / b.z, t) : a.z)',
  BURN: 'vec3(burn(a.x, b.x, t), burn(a.y, b.y, t), burn(a.z, b.z, t))', DODGE: 'vec3(dodge(a.x, b.x, t), dodge(a.y, b.y, t), dodge(a.z, b.z, t))',
  OVERLAY: 'mix(1.0 - (1.0 - t + 2.0 * t * (1.0 - b)) * (1.0 - a), a * (1.0 - t + 2.0 * t * b), vec3(lessThan(a, vec3(0.5))))', SCREEN: '1.0 - (1.0 - t + t * (1.0 - b)) * (1.0 - a)', EXCLUSION: 'max(vec3(0.0), a + (b - 2.0 * a * b) * t)',
  SATURATION: 'p.y != 0.0 ? fromHsv(vec3(p.x, (1.0 - t) * p.y + t * q.y, p.z)) : a', VALUE: 'fromHsv(vec3(p.xy, (1.0 - t) * p.z + t * q.z))',
  HUE: 'q.y != 0.0 ? mix(a, fromHsv(vec3(q.x, p.yz)), t) : a', COLOR: 'q.y != 0.0 ? mix(a, fromHsv(vec3(q.xy, p.z)), t) : a',
};
const MIXES = `
float burn(float a, float b, float t) { float d = 1.0 - t + t * b; return d <= 0.0 ? 0.0 : clamp(1.0 - (1.0 - a) / d, 0.0, 1.0); }
float dodge(float a, float b, float t) { if (a == 0.0) return 0.0; float d = 1.0 - t * b; return d <= 0.0 ? 1.0 : min(1.0, a / d); }
`;
const YCC = { ITUBT601: 0, ITUBT709: 1, JFIF: 2 };
const APART = { RGB: 'c.rgb', HSV: 'toHsv(c.rgb)', HSL: 'toHsl(c.rgb)', YCC: 'toYcc(c.rgb, int(m))', YUV: 'toYuv(c.rgb)' };
const JOINED = { RGB: 'c', HSV: 'fromHsv(c)', HSL: 'fromHsl(c)', YCC: 'fromYcc(c, int(m))', YUV: 'fromYuv(c)' };

/** `kit`: what gpucomp.js lends: CPU (thrown when a shader cannot take what it is given) and lazy (outputs drawn when asked for). */
export function newShaders({ CPU, lazy }) {
  const rows = (curves, from) => {
    const data = new Float32Array(259 * curves.length * 4);
    curves.forEach((at, row) => {
      const put = (i, v) => { data[(row * 259 + i) * 4] = v; };
      const [low, high] = [at(from) - at(from - 1), at(2) - at(1)];
      const near = (a, b) => Math.abs(a - b) <= 1e-5 * (1 + Math.abs(a));
      if (!near(at(from - 3), at(from) - 3 * low) || !near(at(4), at(1) + 3 * high)) throw CPU;
      for (let i = 0; i <= 256; i++) put(i, i === 256 ? at(1) : at(from + (i / 256) * (1 - from)));
      put(257, low); put(258, high);
    });
    return { width: 259, height: curves.length, data };
  };
  /**
   * A node that works pixel by pixel. `code` reads its inputs as v0, v1 … (a vec4, or a float for a number) and sets o0, o1 … in the same way. `more(node, values)`: numbers the code
   * reads by name, `table` the curves and where they begin.
   */
  const pixels = (code, more = () => ({}), functions = '') => (card, r) => {
    const { node, input } = r;
    const spec = NODE_TYPES[node.type];
    const sockets = spec.sockets ? spec.sockets(node, spec) : spec;
    const images = {};
    const values = {};
    let read = '';
    let first = null;
    const typed = sockets.inputs.map((s, i) => {
      const x = input(s.name) ?? s.def ?? 0;
      const wide = s.type !== 'VALUE';
      if (isPicture(x)) {
        first ??= x;
        if (!sameSize(x, first)) throw CPU;
        images[`T${i}`] = x;
        read += wide ? `vec4 v${i} = px(T${i}, p); ` : `float v${i} = px(T${i}, p).r; `;
        return null;
      }
      const v = wide ? [...four(x)] : typeof x === 'number' ? x : 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2];
      if ([v].flat().some((n) => !Number.isFinite(n))) throw CPU;
      values[`v${i}`] = v;
      return v;
    });
    if (!first) throw CPU;
    const { table, code: own, ...numbers } = more(node, typed);
    Object.assign(values, numbers);
    if (table) { images.K = rows(...table); values.from = table[1]; }
    const set = sockets.outputs.map((s, i) => (s.type === 'VALUE' ? `float o${i} = 0.0; ` : `vec4 o${i} = vec4(0.0, 0.0, 0.0, 1.0); `)).join('');
    return lazy(Object.fromEntries(sockets.outputs.map((s, i) => [s.name, () => {
      const out = card.draw(`${read}${set}${own ?? code} o = ${s.type === 'VALUE' ? `vec4(vec3(o${i}), 1.0)` : `o${i}`};`, { images, values, width: first.width, height: first.height, functions: `${HELP}${table ? CURVES : ''}${functions}` });
      if (s.type === 'VALUE') out.grey = true;
      return out;
    }])));
  };
  /** A key: `code` sets `k`, how much of the pixel stays. */
  const key = (code, more) => pixels(`float k = v0.a; ${code} o0 = v0 * k; o1 = k;`, more);
  const apart = (mode) => pixels('', (node) => { const m = mode(node); return { m: YCC[node.values?.ycc_mode ?? 'ITUBT709'], code: `vec4 c = v0; vec3 q = ${APART[m]}; o0 = q.x; o1 = q.y; o2 = q.z; o3 = c.a;` }; });
  const join = (mode) => pixels('', (node) => { const m = mode(node); return { m: YCC[node.values?.ycc_mode ?? 'ITUBT709'], code: `vec3 c = vec3(v0, v1, v2); o0 = vec4(${JOINED[m]}, v3);` }; });
  const own = (node) => node.values?.mode ?? 'RGB';
  const always = (m) => () => m;
  const CHANNEL = { R: 0, G: 1, B: 2 };
  const whole = (r, name) => { const x = r.input(name); if (isPicture(x)) throw CPU; return x ?? NODE_TYPES[r.node.type].inputs.find((s) => s.name === name).def; };
  const picture = (r, name) => { const x = r.input(name); if (!isPicture(x)) throw CPU; return x; };

  return {
    CMP_ALPHA_OVER: pixels('float k = clamp(v0, 0.0, 1.0), cover = k * v2.a, mul = v3 > 0.5 ? cover : k; o0 = v2.a <= 0.0 ? v1 : k == 1.0 && v2.a >= 1.0 ? v2 : vec4(v1.rgb * (1.0 - cover) + v2.rgb * mul, v1.a * (1.0 - cover) + cover);'),
    CMP_BRIGHT: pixels('float b = v1 / 100.0, h = v2 / 200.0, k = v2 > 0.0 ? 1.0 / max(1.0 - h * 2.0, 1.1920929e-7) : max(1.0 + h * 2.0, 0.0); o0 = vec4(v0.rgb * k + (v2 > 0.0 ? k * (b - h) : k * b - h), v0.a);'),
    CMP_HSV: pixels('vec3 q = toHsv(v0.rgb); q = fromHsv(vec3(fract(q.x + v1 + 0.5), q.y * v2, q.z * v3)); o0 = vec4(max(vec3(0.0), mix(v0.rgb, q, clamp(v4, 0.0, 1.0))), v0.a);'),
    CMP_INVERT: pixels('float k = clamp(v0, 0.0, 1.0); o0 = v1; if (v2 > 0.5) o0.rgb += (1.0 - 2.0 * v1.rgb) * k; if (v3 > 0.5) o0.a += (1.0 - 2.0 * v1.a) * k;'),
    CMP_MIX: pixels('', (node) => {
      const { blend = 'MIX', use_alpha: byAlpha = false, use_clamp: hold = false } = node.values ?? {};
      if (!BLENDS[blend]) throw CPU;
      return { code: `vec3 a = v1.rgb, b = v2.rgb; float t = clamp(v0, 0.0, 1.0)${byAlpha ? ' * v2.a' : ''}; ${/[pq]\./.test(BLENDS[blend]) ? 'vec3 p = toHsv(a), q = toHsv(b);' : ''} o0 = vec4(${BLENDS[blend].replace(/\bp\./g, 'ph.').replace(/\bq\./g, 'qh.')}, v1.a); ${hold ? 'o0 = clamp(o0, 0.0, 1.0);' : ''}`.replace('vec3 p = toHsv(a), q = toHsv(b)', 'vec3 ph = toHsv(a), qh = toHsv(b)') };
    }, MIXES),
    CMP_GAMMA: pixels('o0 = vec4(powerOr(v0.r, v1), powerOr(v0.g, v1), powerOr(v0.b, v1), v0.a);'),
    CMP_EXPOSURE: pixels('o0 = vec4(v0.rgb * exp2(v1), v0.a);'),
    CMP_POSTERIZE: pixels('float n = clamp(v1, 2.0, 1024.0); o0 = vec4(floor(v0.rgb * n) / n, v0.a);'),
    CMP_CURVES: pixels('', (node) => {
      const { curves = {}, tone = 'STANDARD', extend = 'EXTRAPOLATED' } = node.values ?? {};
      const at = `vec3 x = (v1.rgb - v2.rgb) / max(vec3(1e-5), v3.rgb - v2.rgb), y;`;
      const film = 'float hi = max(x.r, max(x.g, x.b)), lo = min(x.r, min(x.g, x.b)), a = curve(0, hi), z = curve(0, lo); y = hi == lo ? vec3(a) : z + (a - z) * (x - lo) / (hi - lo);';
      return { table: [['C', 'R', 'G', 'B'].map((k) => curveTable(curves[k] ?? LINE, extend)), 0], code: `${at} ${tone === 'FILMLIKE' ? film : 'y = vec3(curve(0, curve(1, x.r)), curve(0, curve(2, x.g)), curve(0, curve(3, x.b)));'} o0 = vec4(mix(v1.rgb, y, clamp(v0, 0.0, 1.0)), v1.a);` };
    }),
    CMP_VECTOR_CURVES: pixels('o0 = vec4(curve(0, v0.x), curve(1, v0.y), curve(2, v0.z), 1.0);', (node) => ({ table: [['X', 'Y', 'Z'].map((k) => curveTable(node.values?.curves?.[k] ?? WIDE, node.values?.extend ?? 'EXTRAPOLATED', -Infinity, Infinity, -1)), -1] })),
    CMP_HUE_CORRECT: pixels('vec3 q = toHsv(v1.rgb); float h = q.x; q = fromHsv(vec3(fract(h + curve(0, h) - 0.5), clamp(q.y * curve(1, h) * 2.0, 0.0, 1.0), q.z * curve(2, h) * 2.0)); o0 = vec4(max(vec3(0.0), mix(v1.rgb, q, clamp(v0, 0.0, 1.0))), v1.a);',
      (node) => ({ table: [['H', 'S', 'V'].map((k) => curveTable(around({ ...FLAT_CURVES, ...node.values?.curves }[k]), 'HORIZONTAL', 0, 1)), 0] })),
    CMP_COLOR_BALANCE: pixels('', (node, v) => {
      const how = node.values?.correction_method ?? 'LIFT_GAMMA_GAIN';
      if (how === 'WHITEPOINT') {
        if (v.slice(2).some((x) => typeof x !== 'number')) throw CPU;
        const m = whiteBalance()(...v.slice(2));
        return { m0: m.slice(0, 3), m1: m.slice(3, 6), m2: m.slice(6, 9), code: 'o0 = vec4(mix(v1.rgb, vec3(dot(m0, v1.rgb), dot(m1, v1.rgb), dot(m2, v1.rgb)), min(1.0, v0)), v1.a);' };
      }
      const each = (line) => ['r', 'g', 'b'].map((c) => line.replaceAll('@', c)).join(' ');
      return { code: `${each(how === 'OFFSET_POWER_SLOPE' ? '{ float x = v1.@ * v6 * v7.@ + v2 + v3.@, g = v4 * v5.@; o0.@ = x < 0.0 ? 0.0 : g == 0.0 ? 1.0 : pow(x, g); }'
        : '{ float g = v4 * v5.@, x = max(0.0, ((toS(v1.@) - 1.0) * (2.0 - (v2 + v3.@)) + 1.0) * v6 * v7.@); o0.@ = pow(fromS(x), g != 0.0 ? 1.0 / g : 1e6); }')} o0 = vec4(mix(v1.rgb, o0.rgb, min(1.0, v0)), v1.a);` };
    }),
    CMP_COLOR_CORRECTION: pixels(`float level = (v0.r + v0.g + v0.b) / 3.0, s = 0.0, m = 0.0, h = 0.0;
      if (level < v22 - 0.1) s = 1.0; else if (level < v22 + 0.1) { m = (level - v22) * 5.0 + 0.5; s = 1.0 - m; } else if (level < v23 - 0.1) m = 1.0; else if (level < v23 + 0.1) { h = (level - v23) * 5.0 + 0.5; m = 1.0 - h; } else h = 1.0;
      float sat = v2 * (v7 * h + v12 * m + v17 * s), con = v3 * (v8 * h + v13 * m + v18 * s), gam = v4 * (v9 * h + v14 * m + v19 * s), gain = v5 * (v10 * h + v15 * m + v20 * s), lift = v6 + v11 * h + v16 * m + v21 * s, l = lum(v0.rgb);
      vec3 x = 0.5 + (l + sat * (v0.rgb - l) - 0.5) * con, y = x * gain + lift; float g = gam != 0.0 ? 1.0 / gam : 0.0;
      x = vec3(y.r > 1e-7 ? pow(y.r, g) : x.r, y.g > 1e-7 ? pow(y.g, g) : x.g, y.b > 1e-7 ? pow(y.b, g) : x.b);
      o0 = vec4(mix(v0.rgb, x, min(1.0, v1) * vec3(greaterThan(vec3(v24, v25, v26), vec3(0.5)))), v0.a);`),
    CMP_SEPARATE: apart(own), CMP_SEPARATE_RGBA: apart(always('RGB')), CMP_SEPARATE_HSV: apart(always('HSV')), CMP_SEPARATE_YCC: apart(always('YCC')), CMP_SEPARATE_YUV: apart(always('YUV')),
    CMP_COMBINE: join(own), CMP_COMBINE_RGBA: join(always('RGB')), CMP_COMBINE_HSV: join(always('HSV')), CMP_COMBINE_YCC: join(always('YCC')), CMP_COMBINE_YUV: join(always('YUV')),
    CMP_RGB_TO_BW: pixels('o0 = lum(v0.rgb);'),
    CMP_ALPHA_CONVERT: pixels('', (node) => ({ code: node.values?.mode === 'STRAIGHT' ? 'o0 = v0.a == 0.0 ? v0 : vec4(v0.rgb / v0.a, v0.a);' : 'o0 = vec4(v0.rgb * v0.a, v0.a);' })),
    CMP_SET_ALPHA: pixels('', (node) => ({ code: node.values?.mode === 'REPLACE_ALPHA' ? 'o0 = vec4(v0.rgb, v1);' : 'o0 = v0 * v1;' })),
    CMP_NORMAL: pixels('o0 = vec4(way, 1.0); o1 = -dot(v0.xyz, way);', (node) => { const d = node.values?.direction ?? [0, 0, 1]; const l = Math.hypot(...d) || 1; return { way: d.map((x) => x / l) }; }),
    CMP_MAP_VALUE: pixels('o0 = (v0 + shift) * scale; if (low > 0.5 && o0 < least) o0 = least; if (high > 0.5 && o0 > most) o0 = most;', (node) => { const at = (k, was) => [node.values?.[k] ?? was].flat()[0]; return { shift: at('offset', 0), scale: at('size', 1), least: at('min', 0), most: at('max', 1), low: node.values?.use_min ? 1 : 0, high: node.values?.use_max ? 1 : 0 }; }),
    CMP_MAP_RANGE: pixels('o0 = abs(v2 - v1) < 1e-6 ? 0.0 : v0 >= -1e4 && v0 <= 1e4 ? v3 + ((v0 - v1) / (v2 - v1)) * (v4 - v3) : v0 > 1e4 ? v4 : v3; if (hold > 0.5) o0 = clamp(o0, min(v3, v4), max(v3, v4));', (node) => ({ hold: node.values?.use_clamp ? 1 : 0 })),
    // ─────────────── keys
    CMP_CHANNEL_KEY: key('', (node) => {
      const v = { color_space: 'RGB', matte_channel: 'G', limit_method: 'MAX', limit_channel: 'R', ...node.values };
      const k = CHANNEL[v.matte_channel];
      const [a, b] = v.limit_method === 'MAX' ? [(k + 1) % 3, (k + 2) % 3] : [CHANNEL[v.limit_channel], CHANNEL[v.limit_channel]];
      return { m: 1, code: `vec4 c = v0; vec3 q = ${APART[v.color_space]}; float k = min(line01(v1, v2, 1.0 - (q[${k}] - max(q[${a}], q[${b}]))), v0.a); o0 = v0 * k; o1 = k;` };
    }),
    CMP_CHROMA_KEY: key(`vec2 a = toYcc(v1.rgb, 1).yz * 2.0 - 1.0, c = toYcc(v0.rgb, 1).yz * 2.0 - 1.0; float len = length(a); if (len == 0.0) len = 1.0;
      vec2 q = vec2(dot(c, a), c.y * a.x - c.x * a.y) / len; float inside_ = q.x - abs(q.y) / tan(v3 / 2.0); if (inside_ > 0.0) k = min(k, abs(atan(q.y, q.x)) < v2 / 2.0 ? 0.0 : 1.0 - inside_ / v4);`),
    CMP_COLOR_KEY: key('vec3 a = toHsv(v0.rgb), b = toHsv(v1.rgb); float turn = 2.0 * abs(a.x - b.x); if (abs(a.y - b.y) < v3 && abs(a.z - b.z) < v4 && (turn < v2 || 2.0 - turn < v2)) k = 0.0;'),
    CMP_DIFFERENCE_KEY: key('vec3 d = abs(v0.rgb - v1.rgb); k = min(line01(v2, v2 + v3, (d.r + d.g + d.b) / 3.0), k);'),
    CMP_DISTANCE_KEY: pixels('', (node) => ({ code: `float k = min(line01(v2, v2 + v3, ${node.values?.channel === 'YCC' ? 'distance(toYcc(v0.rgb, 1).yz, toYcc(v1.rgb, 1).yz)' : 'distance(v0.rgb, v1.rgb)'}), v0.a); o0 = v0 * k; o1 = k;` })),
    CMP_LUMA_KEY: key('float wide = v2 - v1; k = min(clamp((lum(v0.rgb) - v1) / (wide == 0.0 ? 1e-9 : wide), 0.0, 1.0), k);'),
    CMP_COLOR_SPILL: pixels('', (node) => {
      const v = { channel: 'G', limit_method: 'SIMPLE', limit_channel: 'R', ...node.values };
      const k = CHANNEL[v.channel];
      const [a, b] = v.limit_method === 'AVERAGE' ? [(k + 1) % 3, (k + 2) % 3] : [CHANNEL[v.limit_channel], CHANNEL[v.limit_channel]];
      return { code: `float more_ = v1 * v0[${k}] - v2 * (v0[${a}] + v0[${b}]) / 2.0; vec3 by = v3 > 0.5 ? v4.rgb : vec3(0.0); if (v3 <= 0.5) by[${k}] = 1.0; by[${k}] = -by[${k}]; o0 = more_ > 0.0 ? vec4(v0.rgb + by * more_, v0.a) : v0;` };
    }),
    // ─────────────── around each pixel
    CMP_FLIP: (card, r) => {
      const A = picture(r, 'Image');
      const flip = ['Flip X', 'Flip Y'].map((n) => (whole(r, n) > 0.5 ? 1 : 0));
      return { Image: flip[0] || flip[1] ? card.draw('o = px(A, ivec2(flip.x > 0.5 ? size.x - 1 - p.x : p.x, flip.y > 0.5 ? size.y - 1 - p.y : p.y));', { images: { A }, values: { flip } }) : A };
    },
    CMP_FILTER: (card, r) => {
      const A = picture(r, 'Image');
      const F = r.input('Fac') ?? 1;
      const { weights, edges } = FILTER_KERNELS[r.node.values?.filter_type ?? 'SOFTEN'];
      return { Image: card.draw(`vec4 c = px(A, p), a = vec4(0.0), b = vec4(0.0);
        for (int j = 0; j < 3; j++) for (int i = 0; i < 3; i++) { vec4 v = edge(A, p + ivec2(i - 1, 1 - j)); a += v * W(j * 3 + i); b += v * W(i * 3 + j); }
        if (edges > 0.5) a = vec4(sqrt(a.rgb * a.rgb + b.rgb * b.rgb), c.a);
        o = max(vec4(0.0), c + (a - c) * clamp(${isPicture(F) ? 'px(F, p).r' : 'f'}, 0.0, 1.0));`, { images: { A, ...(isPicture(F) ? { F } : {}) }, values: { k: new Float32Array([...weights, 0, 0, 0]), edges: edges ? 1 : 0, ...(isPicture(F) ? {} : { f: F }) }, functions: 'float W(int i) { return k[i / 4][i % 4]; }', cost: 9 }) };
    },
    CMP_BLUR: (card, r) => {
      const A = picture(r, 'Image');
      const size = whole(r, 'Size');
      const radius = [0, 1].map((i) => Math.max(0, size[i]));
      if (!radius[0] && !radius[1]) return { Image: A };
      if (whole(r, 'Extend Bounds') > 0.5 || !(whole(r, 'Separable') > 0.5)) throw CPU;
      let from = A;
      for (const i of [0, 1]) {
        const weights = rowWeights(r.node.values?.filter_type ?? 'GAUSS', radius[i]);
        const n = weights.length;
        if (n < 2) continue;
        const data = new Float32Array(n * 4);
        weights.forEach((w, k) => { data[k * 4] = w; });
        const K = { width: n, height: 1, data };
        const to = card.draw('ivec2 d = ivec2(way); int n = textureSize(K, 0).x; o = px(A, p) * px(K, ivec2(0)).r; for (int i = 1; i < n; i++) o += (edge(A, p - i * d) + edge(A, p + i * d)) * px(K, ivec2(i, 0)).r;', { images: { A: from, K }, width: A.width, height: A.height, values: { way: i ? [0, 1] : [1, 0] }, cost: 3 * n });
        card.drop(K);
        if (from !== A) card.drop(from);
        from = to;
      }
      return { Image: from };
    },
  };
}

// ─────────────── what the tree does between its nodes

const greyOf = { 0: 'lum(c.rgb)', 2: '(c.r + c.g) / 2.0', 3: '(c.r + c.g + c.b) / 3.0', 4: '(c.r + c.g + c.b + c.a) / 4.0' };
const CUBIC = `vec4 cubic(float f) { float f2 = f * f, f3 = f2 * f; return vec4(-f3 / 6.0 + f2 / 2.0 - f / 2.0 + 1.0 / 6.0, f3 / 2.0 - f2 + 2.0 / 3.0, -f3 / 2.0 + f2 / 2.0 + f / 2.0 + 1.0 / 6.0, f3 / 6.0); }
ivec2 fit(ivec2 q, ivec2 n) { if (wrap.x > 0.5) q.x = ((q.x % n.x) + n.x) % n.x; if (wrap.y > 0.5) q.y = ((q.y % n.y) + n.y) % n.y; return q; }`;
/** The card's way of turning a picture into numbers, and of laying one over another's pixels; null where it is better left to the CPU. */
export function pictureSteps(card, fallback) {
  const greys = new Map();
  return {
    grey(img, parts = 0) {
      const base = img.base ?? img;
      if (!card.live.has(base)) return fallback.grey(img, parts);
      if (greys.get(base)?.parts === parts) return lie(greys.get(base).out);
      const out = card.draw(`vec4 c = px(A, p); o = vec4(vec3(${greyOf[parts] ?? greyOf[3]}), 1.0);`, { images: { A: base } });
      out.grey = true;
      greys.set(base, { parts, out });
      return lie(out);
    },
    realize(img, frame) {
      const base = img.base ?? img;
      if (!card.live.has(base) || frame.width > card.maxSize || frame.height > card.maxSize) return null;
      if (sameSize(img, frame) && (img.place ?? IDENTITY).every((x, i) => Math.abs(x - (frame.place ?? IDENTITY)[i]) < 1e-6)) return null;
      const inverse = back(img.place ?? IDENTITY);
      if (!inverse) return null;
      const m = over(inverse, frame.place ?? IDENTITY);
      const mode = img.filter ?? 'BILINEAR';
      const [w, h] = [frame.width, frame.height];
      const beside = (a, b) => (mode === 'NEAREST' ? ((a ^ b) & 1 ? -1e-5 : 1e-5) : ((a ^ b) & 1) / 2);
      const [right, up] = [beside(img.width, w), beside(img.height, h)];
      const whole = img.grey || img.solid ? 'o.a = 1.0;' : '';
      const wrap = (img.wrap ?? [false, false]).map(Number);
      const upright = m[0] === 1 && m[4] === 1 && !m[1] && !m[3];
      let out;
      if (mode === 'NEAREST') {
        // Moved by whole pixels; where it is turned or scaled every pixel's place needs more digits than the card has.
        if (!upright) return null;
        const move = [Math.floor(0.5 - w / 2 + m[2] + img.width / 2 + right), Math.ceil(img.height / 2 - up - h / 2 + 0.5 - m[5]) - 1];
        out = card.draw(`ivec2 n = textureSize(A, 0), q = fit(p + ivec2(move), n); o = inside(q, n) ? px(A, q) : vec4(0.0); ${whole}`, { images: { A: base }, values: { move, wrap }, width: w, height: h, functions: CUBIC });
      } else {
        const at = [m[2] + img.width / 2 + right, img.height / 2 - up - m[5]];
        const n = mode === 'BICUBIC' ? 4 : 2;
        out = card.draw(`vec2 u = vec2(float(p.x) + 0.5 - float(size.x) * 0.5, float(size.y) * 0.5 - float(p.y) - 0.5), q = vec2(dot(turn.xy, u) + at.x, at.y - dot(turn.zw, u)) - 0.5, b = floor(q), f = q - b;
          ivec2 n = textureSize(A, 0); vec4 kx = ${n === 4 ? 'cubic(f.x)' : 'vec4(1.0 - f.x, f.x, 0.0, 0.0)'}, ky = ${n === 4 ? 'cubic(f.y)' : 'vec4(1.0 - f.y, f.y, 0.0, 0.0)'}; o = vec4(0.0);
          for (int j = 0; j < ${n}; j++) for (int i = 0; i < ${n}; i++) { float k = kx[i] * ky[j]; ivec2 t = fit(ivec2(b) + ivec2(i, j) - ${n / 2 - 1}, n); if (k != 0.0 && inside(t, n)) o += px(A, t) * k; } ${whole}`,
        { images: { A: base }, values: { turn: [m[0], m[1], m[3], m[4]], at, wrap }, width: w, height: h, functions: CUBIC, cost: n * n });
      }
      if (frame.place) out.place = frame.place;
      if (img.grey) out.grey = true;
      if (img.solid) out.solid = true;
      return out;
    },
  };
}
