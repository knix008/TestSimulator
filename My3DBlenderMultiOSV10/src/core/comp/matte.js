// Keys: what of a picture is the screen behind somebody, and how the screen's light is taken off them.
import { B, C, P, V, areaNode, clamp, greyPicture, isPicture, lumOf, make, pixelNode } from './kit.js';
import { fromYcc, yccOf, yuvOf } from './color.js';
import { separable } from './blur.js';
import { feathered, reached } from './grow.js';

const CHANNELS = ['R', 'G', 'B'];
const OUT = [P('Image'), V('Matte')];
const F = (name, def) => V(name, def, { min: 0, max: 1 });
const A = (name, def) => V(name, def, { angle: true });
const step = (a, b, x) => (x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a));
const keep = (o, p, alpha) => { const t = o[0]; t[0] = p[0] * alpha; t[1] = p[1] * alpha; t[2] = p[2] * alpha; t[3] = p[3] * alpha; o[1] = alpha; };
const keyer = (bl, en, ko, inputs, make, extra = {}) => pixelNode(en, ko, 'Keying', inputs, OUT, make, { bl, ...extra });

/** The channel of a screen's colour, and the two others, in order. */
const screenOf = (key) => { const k = key[0] > key[1] ? (key[0] > key[2] ? 0 : 2) : key[1] > key[2] ? 1 : 2; return [k, k === 0 ? 1 : 0, k === 2 ? 1 : 2]; };

/** Where the matte changes nearby: less than nine tenths of what is around a pixel is like it. */
function edgesOf(matte, reach, slack) {
  const { width: w, height: h, data } = matte;
  return greyPicture(w, h, (x, y, o) => {
    if (!reach) return 0;
    let [alike, all] = [0, 0];
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) { const q = (clamp(y + j, 0, h - 1) * w + clamp(x + i, 0, w - 1)) * 4; all++; if (Math.abs(data[q] - data[o]) < slack) alike++; }
    return alike / all < 0.9 ? 1 : 0;
  });
}
/** A picture with its colour differences blurred and its brightness kept. */
function softColour(img, r) {
  const parts = make(img, (d) => { for (let o = 0; o < d.length; o += 4) { const q = yccOf([img.data[o], img.data[o + 1], img.data[o + 2]]); d[o] = q[0]; d[o + 1] = q[1]; d[o + 2] = q[2]; d[o + 3] = 1; } });
  const soft = separable(parts, r, r, 'FLAT');
  return make(img, (d) => { for (let o = 0; o < d.length; o += 4) { const q = fromYcc([parts.data[o], soft.data[o + 1], soft.data[o + 2]]); d[o] = q[0]; d[o + 1] = q[1]; d[o + 2] = q[2]; d[o + 3] = img.data[o + 3]; } });
}

export function matteNodes({ rgbToHsv }) {
  return {
    CMP_CHANNEL_KEY: keyer('CompositorNodeChannelMatte', 'Channel Key', '채널 키', [P('Image'), F('Minimum', 0), F('Maximum', 1)], (n) => {
      const v = { color_space: 'RGB', matte_channel: 'G', limit_method: 'MAX', limit_channel: 'R', ...n.values };
      const into = { RGB: (p) => p, HSV: (p) => rgbToHsv([p[0], p[1], p[2]]), YUV: yuvOf, YCC: (p) => yccOf(p) }[v.color_space];
      const k = CHANNELS.indexOf(v.matte_channel);
      const [a, b] = v.limit_method === 'MAX' ? [(k + 1) % 3, (k + 2) % 3] : [CHANNELS.indexOf(v.limit_channel), CHANNELS.indexOf(v.limit_channel)];
      return (g, o) => { const p = into(g[0]); keep(o, g[0], Math.min(step(g[1], g[2], 1 - (p[k] - Math.max(p[a], p[b]))), g[0][3])); };
    }, { props: { color_space: 'RGB', matte_channel: 'G', limit_method: 'MAX', limit_channel: 'R' }, options: { color_space: ['RGB', 'HSV', 'YUV', 'YCC'], matte_channel: CHANNELS, limit_method: ['SINGLE', 'MAX'], limit_channel: CHANNELS }, shows: (n, key) => key !== 'limit_channel' || n.values?.limit_method === 'SINGLE',
      choices: (n, key, value) => (/_channel$/.test(key) ? { HSV: 'HSV', YUV: 'YUV', YCC: ['Y', 'Cb', 'Cr'] }[n.values?.color_space]?.[CHANNELS.indexOf(value)] : undefined) }),
    CMP_CHROMA_KEY: keyer('CompositorNodeChromaMatte', 'Chroma Key', '크로마 키', [P('Image'), C('Key Color', [1, 1, 1, 1]), A('Minimum', 0.17453292), A('Maximum', 0.5235988), F('Falloff', 1)], () => (g, o) => {
      // In the plane of colour differences, turned so that the key lies along x: a wedge around it is the screen.
      const plane = (c) => { const q = yccOf(c); return [q[1] * 2 - 1, q[2] * 2 - 1]; };
      const [key, c] = [plane(g[1]), plane(g[0])];
      const len = Math.hypot(key[0], key[1]) || 1;
      const [x, y] = [(c[0] * key[0] + c[1] * key[1]) / len, (c[1] * key[0] - c[0] * key[1]) / len];
      const inside = x - Math.abs(y) / Math.tan(g[3] / 2);
      let alpha = g[0][3];
      if (inside > 0) alpha = Math.min(alpha, Math.abs(Math.atan2(y, x)) < g[2] / 2 ? 0 : 1 - inside / g[4]);
      keep(o, g[0], alpha);
    }),
    CMP_COLOR_KEY: keyer('CompositorNodeColorMatte', 'Color Key', '색상 키', [P('Image'), C('Key Color', [1, 1, 1, 1]), F('Hue', 0.01), F('Saturation', 0.1), F('Value', 0.1)], () => (g, o) => {
      const [a, b] = [rgbToHsv([g[0][0], g[0][1], g[0][2]]), rgbToHsv([g[1][0], g[1][1], g[1][2]])];
      const turn = 2 * Math.abs(a[0] - b[0]);
      const same = Math.abs(a[1] - b[1]) < g[3] && Math.abs(a[2] - b[2]) < g[4] && (turn < g[2] || 2 - turn < g[2]);
      keep(o, g[0], same ? 0 : g[0][3]);
    }),
    CMP_DIFFERENCE_KEY: keyer('CompositorNodeDiffMatte', 'Difference Key', '차이 키', [P('Image 1'), P('Image 2'), F('Tolerance', 0.1), F('Falloff', 0.1)], () => (g, o) => {
      const [a, b] = g;
      keep(o, a, Math.min(step(g[2], g[2] + g[3], (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3), a[3]));
    }),
    CMP_DISTANCE_KEY: keyer('CompositorNodeDistanceMatte', 'Distance Key', '거리 키', [P('Image'), C('Key Color', [1, 1, 1, 1]), F('Tolerance', 0.1), F('Falloff', 0.1)], (n) => {
      const far = n.values?.channel === 'YCC' ? (a, b) => { const [p, q] = [yccOf(a), yccOf(b)]; return Math.hypot(p[1] - q[1], p[2] - q[2]); } : (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      return (g, o) => keep(o, g[0], Math.min(step(g[2], g[2] + g[3], far(g[0], g[1])), g[0][3]));
    }, { props: { channel: 'RGB' }, options: { channel: ['RGB', 'YCC'] } }),
    CMP_LUMA_KEY: keyer('CompositorNodeLumaMatte', 'Luminance Key', '휘도 키', [P('Image'), F('Minimum', 0), F('Maximum', 1)], () => (g, o) => keep(o, g[0], Math.min(clamp((lumOf(...g[0]) - g[1]) / (g[2] - g[1] || 1e-9)), g[0][3]))),
    CMP_COLOR_SPILL: pixelNode('Color Spill', '색 번짐 제거', 'Keying', [P('Image'), V('Fac', 1, { min: 0, max: 1 }), F('Limit Strength', 1), B('Use Spill Strength'), C('Spill Strength', [0, 1, 0, 1])], [P('Image')], (n) => {
      const v = { channel: 'G', limit_method: 'SIMPLE', limit_channel: 'R', ...n.values };
      const k = CHANNELS.indexOf(v.channel);
      const [a, b] = v.limit_method === 'AVERAGE' ? [(k + 1) % 3, (k + 2) % 3] : [CHANNELS.indexOf(v.limit_channel), CHANNELS.indexOf(v.limit_channel)];
      return (g, o) => {
        const [p, t] = [g[0], o[0]];
        const over = g[1] * p[k] - (g[2] * (p[a] + p[b])) / 2;
        for (let c = 0; c < 3; c++) t[c] = over > 0 ? p[c] + (c === k ? -1 : 1) * (g[3] > 0.5 ? g[4][c] : c === k ? 1 : 0) * over : p[c];
        t[3] = p[3];
      };
    }, { bl: 'CompositorNodeColorSpill', props: { channel: 'G', limit_method: 'SIMPLE', limit_channel: 'R' }, options: { channel: CHANNELS, limit_method: ['SIMPLE', 'AVERAGE'], limit_channel: CHANNELS }, shows: (n, key) => key !== 'limit_channel' || n.values?.limit_method !== 'AVERAGE' }),
    CMP_KEYING: areaNode('Keying', '키잉', 'Keying', [
      P('Image', [0.8, 0.8, 0.8, 1]), C('Key Color', [1, 1, 1, 1]), V('Preprocess Blur Size', 0, { whole: true }), F('Key Balance', 0.5), F('Black Level', 0), F('White Level', 1), V('Edge Search Size', 3, { whole: true }), F('Edge Tolerance', 0.1),
      F('Garbage Matte', 0), F('Core Matte', 0), V('Postprocess Blur Size', 0, { whole: true }), V('Postprocess Dilate Size', 0, { whole: true }), V('Postprocess Feather Size', 0, { whole: true }), F('Despill Strength', 1), F('Despill Balance', 0.5),
    ], [P('Image'), V('Matte'), V('Edges')], (img, get, n) => {
      const { width: w, height: h, data } = img;
      const whole = (name) => Math.round(get(name));
      const key = get.any('Key Color');
      const keyAt = isPicture(key) ? (o) => key.data.subarray(o, o + 3) : () => key;
      const other = (c, [, a, b], balance) => c[a] * balance + c[b] * (1 - balance);
      const strength = (c, at, balance) => { const x = other(c, at, balance); return (c[at[0]] - x) * Math.abs(1 - x); };
      const first = whole('Preprocess Blur Size') >> 1;
      const source = first > 0 ? softColour(img, first).data : data;
      const balance = get('Key Balance');
      let matte = greyPicture(w, h, (x, y, o) => {
        const c = source.subarray(o, o + 3);
        const k = keyAt(o);
        const at = screenOf(k);
        const [own, full] = [strength(c, at, balance), strength(k, at, balance)];
        return own < 0 ? 1 : own >= full ? 0 : 1 - own / full;
      });
      const [black, white] = [get('Black Level'), get('White Level')];
      const edges = edgesOf(matte, Math.max(0, whole('Edge Search Size')), get('Edge Tolerance'));
      const side = (name) => { const p = get.picture(name); const v = get(name); return p ? (o) => p.data[o] : () => v; };
      const [garbage, core] = [side('Garbage Matte'), side('Core Matte')];
      const raw = matte;
      matte = greyPicture(w, h, (x, y, o) => Math.max(Math.min(edges.data[o] ? raw.data[o] : step(black, white, raw.data[o]), 1 - garbage(o)), core(o)));
      const [blur, dilate, feather] = ['Blur', 'Dilate', 'Feather'].map((k) => whole(`Postprocess ${k} Size`));
      if (blur > 1) matte = separable(matte, blur >> 1, blur >> 1, 'FLAT');
      if (dilate) matte = reached(matte, Math.abs(dilate), dilate > 0);
      if (feather) matte = feathered(matte, Math.abs(feather), feather > 0, n.values?.feather_falloff);
      const [spill, level] = [get('Despill Strength'), get('Despill Balance')];
      const image = make(img, (d) => {
        for (let o = 0; o < d.length; o += 4) {
          const c = [data[o], data[o + 1], data[o + 2]];
          const at = screenOf(keyAt(o));
          c[at[0]] -= Math.max(0, c[at[0]] - other(c, at, level)) * spill;
          const m = matte.data[o];
          d[o] = c[0] * m; d[o + 1] = c[1] * m; d[o + 2] = c[2] * m; d[o + 3] = data[o + 3] * m;
        }
      });
      return { Image: image, Matte: matte, Edges: edges };
    }, { bl: 'CompositorNodeKeying', props: { feather_falloff: 'SMOOTH' }, options: { feather_falloff: ['SMOOTH', 'SPHERE', 'ROOT', 'INVERSE_SQUARE', 'SHARP', 'LINEAR'] } }),
  };
}
