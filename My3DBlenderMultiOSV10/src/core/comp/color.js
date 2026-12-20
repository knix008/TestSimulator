// The compositor's colour nodes that work pixel by pixel.
import { mapped } from '../gn/mapping.js';
import { BLEND_TYPES, blendColors, hslToRgb, rgbToHsl } from '../nodes-shade.js';
import { B, C, N, P, V, clamp, lumOf, pixelNode } from './kit.js';
import { whiteBalance } from './white.js';

const IMAGE = [P('Image')];
const LINE = [[0, 0], [1, 1]];
export const toSrgb = (c) => (c < 0.0031308 ? (c < 0 ? 0 : c * 12.92) : 1.055 * c ** (1 / 2.4) - 0.055);
export const fromSrgb = (c) => (c < 0.04045 ? (c < 0 ? 0 : c / 12.92) : ((c + 0.055) / 1.055) ** 2.4);
const powerOr = (x, g) => (x > 0 ? x ** g : x);
const set3 = (o, r, g, b) => { o[0] = r; o[1] = g; o[2] = b; };

// Numbers to each way of keeping brightness and two colour differences.
const YCC = {
  ITUBT601: { to: ([r, g, b]) => [(0.257 * r + 0.504 * g + 0.098 * b) + 16 / 255, (-0.148 * r - 0.291 * g + 0.439 * b) + 128 / 255, (0.439 * r - 0.368 * g - 0.071 * b) + 128 / 255], from: ([y, b, r]) => { const [Y, U, W] = [y * 255 - 16, b * 255 - 128, r * 255 - 128]; return [(1.164 * Y + 1.596 * W) / 255, (1.164 * Y - 0.813 * W - 0.392 * U) / 255, (1.164 * Y + 2.017 * U) / 255]; } },
  ITUBT709: { to: ([r, g, b]) => [(0.183 * r + 0.614 * g + 0.062 * b) + 16 / 255, (-0.101 * r - 0.338 * g + 0.439 * b) + 128 / 255, (0.439 * r - 0.399 * g - 0.04 * b) + 128 / 255], from: ([y, b, r]) => { const [Y, U, W] = [y * 255 - 16, b * 255 - 128, r * 255 - 128]; return [(1.164 * Y + 1.793 * W) / 255, (1.164 * Y - 0.534 * W - 0.213 * U) / 255, (1.164 * Y + 2.115 * U) / 255]; } },
  JFIF: { to: ([r, g, b]) => [0.299 * r + 0.587 * g + 0.114 * b, (-0.16874 * r - 0.33126 * g + 0.5 * b) + 128 / 255, (0.5 * r - 0.41869 * g - 0.08131 * b) + 128 / 255], from: ([y, b, r]) => { const [Y, U, W] = [y * 255, b * 255 - 128, r * 255 - 128]; return [(Y + 1.402 * W) / 255, (Y - 0.34414 * U - 0.71414 * W) / 255, (Y + 1.772 * U) / 255]; } },
};
export const yccOf = (c, mode = 'ITUBT709') => YCC[mode].to(c);
export const fromYcc = (c, mode = 'ITUBT709') => YCC[mode].from(c);
export const yuvOf = ([r, g, b]) => [0.2126 * r + 0.7152 * g + 0.0722 * b, -0.09991 * r - 0.33609 * g + 0.436 * b, 0.615 * r - 0.55861 * g - 0.05639 * b];
const fromYuv = ([y, u, v]) => [y + 1.28033 * v, y - 0.21482 * u - 0.38059 * v, y + 2.12798 * u];

/** `tools`: the program's own HSV conversions. */
export function colorNodes({ rgbToHsv, hsvToRgb }) {
  const tools = { rgbToHsv, hsvToRgb };
  const apart = { RGB: (c) => c, HSV: rgbToHsv, HSL: rgbToHsl, YCC: (c, m) => YCC[m].to(c), YUV: yuvOf };
  const joined = { RGB: (c) => c, HSV: hsvToRgb, HSL: hslToRgb, YCC: (c, m) => YCC[m].from(c), YUV: fromYuv };
  const PARTS = { RGB: ['Red', 'Green', 'Blue'], HSV: ['Hue', 'Saturation', 'Value'], HSL: ['Hue', 'Saturation', 'Lightness'], YCC: ['Y', 'Cb', 'Cr'], YUV: ['Y', 'U', 'V'] };
  const YCCS = ['ITUBT601', 'ITUBT709', 'JFIF'];
  const split = (bl, en, ko, names, mode, extra = {}) => pixelNode(en, ko, 'Converter', IMAGE, names.map((n) => V(n)), (node) => { const how = apart[mode(node)]; const ycc = node.values?.ycc_mode ?? 'ITUBT709'; return (v, o) => { const c = how([v[0][0], v[0][1], v[0][2]], ycc); o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; o[3] = v[0][3]; }; }, { bl, ...extra });
  const join = (bl, en, ko, names, mode, extra = {}) => pixelNode(en, ko, 'Converter', names.map((n, i) => V(n, i === 3 ? 1 : 0)), IMAGE, (node) => { const how = joined[mode(node)]; const ycc = node.values?.ycc_mode ?? 'ITUBT709'; return (v, o) => { set3(o[0], ...how([v[0], v[1], v[2]], ycc)); o[0][3] = v[3]; }; }, { bl, ...extra });
  const modes = { props: { mode: 'RGB', ycc_mode: 'ITUBT709' }, options: { mode: ['RGB', 'HSV', 'HSL', 'YCC', 'YUV'], ycc_mode: YCCS }, shows: (node, key) => key !== 'ycc_mode' || node.values?.mode === 'YCC' };
  const yccOnly = { props: { ycc_mode: 'ITUBT709' }, options: { ycc_mode: YCCS } };
  const partsOf = (node) => [...PARTS[node.values?.mode ?? 'RGB'], 'Alpha'];
  const always = (m) => () => m;
  const modeOf = (node) => node.values?.mode ?? 'RGB';

  /** Four tones put into one set of numbers by how bright a pixel is. */
  const TONES = ['Highlights', 'Midtones', 'Shadows'];
  const toned = (t) => [V(`${t} Saturation`, 1), V(`${t} Contrast`, 1), V(`${t} Gamma`, 1), V(`${t} Gain`, 1), V(`${t} Lift`, 0)];

  return {
    CMP_ALPHA_OVER: pixelNode('Alpha Over', '알파 오버', 'Color', [V('Fac', 1, { rank: 2 }), P('Image', undefined, { rank: 0 }), P('Foreground', undefined, { rank: 1 }), B('Straight Alpha')], IMAGE, () => (v, o) => {
      const [f, a, b, plain] = v; const out = o[0];
      const k = clamp(f);
      if (b[3] <= 0) { for (let i = 0; i < 4; i++) out[i] = a[i]; return; }
      if (k === 1 && b[3] >= 1) { for (let i = 0; i < 4; i++) out[i] = b[i]; return; }
      const cover = k * b[3];
      const mul = plain > 0.5 ? cover : k;
      for (let i = 0; i < 3; i++) out[i] = a[i] * (1 - cover) + b[i] * mul;
      out[3] = a[3] * (1 - cover) + cover;
    }, { bl: 'CompositorNodeAlphaOver', props: { rev: 2 } }),

    CMP_BRIGHT: pixelNode('Bright/Contrast', '밝기/대비', 'Color', [P('Image'), V('Bright', 0), V('Contrast', 0)], IMAGE, () => ([c, bright, contrast], o) => {
      const b = bright / 100;
      const half = contrast / 200;
      const k = contrast > 0 ? 1 / Math.max(1 - half * 2, 1.1920929e-7) : Math.max(1 + half * 2, 0);
      const add = contrast > 0 ? k * (b - half) : k * b - half;
      for (let i = 0; i < 3; i++) o[0][i] = c[i] * k + add;
      o[0][3] = c[3];
    }, { bl: 'CompositorNodeBrightContrast', props: { rev: 2 } }),

    CMP_HSV: pixelNode('Hue/Saturation/Value', '색조/채도/명도', 'Color', [P('Image'), V('Hue', 0.5), V('Saturation', 1), V('Value', 1), V('Fac', 1)], IMAGE, () => ([c, h, s, w, f], o) => {
      const p = rgbToHsv(c);
      let hue = p[0] + h + 0.5;
      hue -= Math.floor(hue);
      const q = hsvToRgb([hue, p[1] * s, p[2] * w]);
      const k = clamp(f);
      for (let i = 0; i < 3; i++) o[0][i] = Math.max(0, c[i] + (q[i] - c[i]) * k);
      o[0][3] = c[3];
    }, { bl: 'CompositorNodeHueSat', props: { rev: 2 } }),

    CMP_INVERT: pixelNode('Invert Color', '색 반전', 'Color', [V('Fac', 1, { rank: 1 }), P('Image', undefined, { rank: 0 }), B('Invert Color', 1), B('Invert Alpha', 0)], IMAGE, () => ([f, c, rgb, alpha], o) => {
      const k = clamp(f);
      for (let i = 0; i < 3; i++) o[0][i] = rgb > 0.5 ? c[i] + (1 - 2 * c[i]) * k : c[i];
      o[0][3] = alpha > 0.5 ? c[3] + (1 - 2 * c[3]) * k : c[3];
    }, { bl: 'CompositorNodeInvert' }),

    CMP_MIX: pixelNode('Mix', '혼합', 'Color', [V('Fac', 1, { rank: 2 }), P('A', undefined, { rank: 0 }), P('B', undefined, { rank: 1 })], IMAGE, (node) => {
      const { blend = 'MIX', use_alpha: byAlpha = false, use_clamp: hold = false } = node.values ?? {};
      return ([f, a, b], o) => {
        const k = clamp(f) * (byAlpha ? b[3] : 1);
        const c = blendColors(blend, [a[0], a[1], a[2]], [b[0], b[1], b[2]], k, tools);
        for (let i = 0; i < 3; i++) o[0][i] = hold ? clamp(c[i]) : c[i];
        o[0][3] = hold ? clamp(a[3]) : a[3];
      };
    }, { bl: 'CompositorNodeMixRGB', props: { blend: 'MIX', use_alpha: false, use_clamp: false, rev: 2 }, options: { blend: BLEND_TYPES }, flags: ['use_alpha', 'use_clamp'] }),

    CMP_GAMMA: pixelNode('Gamma', '감마', 'Color', [P('Image'), V('Gamma', 1)], IMAGE, () => ([c, g], o) => { for (let i = 0; i < 3; i++) o[0][i] = powerOr(c[i], g); o[0][3] = c[3]; }, { bl: 'CompositorNodeGamma' }),
    CMP_EXPOSURE: pixelNode('Exposure', '노출', 'Color', [P('Image'), V('Exposure', 0)], IMAGE, () => ([c, e], o) => { const k = 2 ** e; for (let i = 0; i < 3; i++) o[0][i] = c[i] * k; o[0][3] = c[3]; }, { bl: 'CompositorNodeExposure' }),
    CMP_POSTERIZE: pixelNode('Posterize', '포스터화', 'Color', [P('Image'), V('Steps', 8)], IMAGE, () => ([c, s], o) => { const n = clamp(s, 2, 1024); for (let i = 0; i < 3; i++) o[0][i] = Math.floor(Math.fround(c[i] * n)) / n; o[0][3] = c[3]; }, { bl: 'CompositorNodePosterize' }),

    CMP_CURVES: pixelNode('RGB Curves', 'RGB 커브', 'Color', [V('Fac', 1, { rank: 1 }), P('Image', undefined, { rank: 0 }), C('Black Level', [0, 0, 0, 1]), C('White Level', [1, 1, 1, 1])], IMAGE, (node) => {
      const { curves = {}, tone = 'STANDARD', extend = 'EXTRAPOLATED' } = node.values ?? {};
      const [all, r, g, b] = ['C', 'R', 'G', 'B'].map((k) => curveTable(curves[k] ?? LINE, extend));
      const own = [r, g, b];
      const at = (p, x) => p(x);
      return ([f, c, black, white], o) => {
        const k = clamp(f);
        const x = [0, 1, 2].map((i) => (c[i] - black[i]) / Math.max(1e-5, white[i] - black[i]));
        let y;
        if (tone === 'FILMLIKE') {
          // The brightest and darkest go through the curve; the middle one keeps its place between them, so hues stay. The curves of each colour have no say.
          const order = [0, 1, 2].sort((p, q) => x[q] - x[p]);
          const [hi, mid, lo] = order.map((i) => x[i]);
          const [a, z] = [at(all, hi), at(all, lo)];
          y = []; y[order[0]] = a; y[order[2]] = z; y[order[1]] = hi === lo ? a : z + ((a - z) * (mid - lo)) / (hi - lo);
        } else y = x.map((q, i) => at(all, at(own[i], q)));
        for (let i = 0; i < 3; i++) o[0][i] = c[i] + (y[i] - c[i]) * k;
        o[0][3] = c[3];
      };
    }, { bl: 'CompositorNodeCurveRGB', props: { curves: { C: LINE, R: LINE, G: LINE, B: LINE }, tone: 'STANDARD', extend: 'EXTRAPOLATED' }, options: { tone: ['STANDARD', 'FILMLIKE'], extend: ['EXTRAPOLATED', 'HORIZONTAL'] }, curve: ['C', 'R', 'G', 'B'] }),

    CMP_HUE_CORRECT: pixelNode('Hue Correct', '색조별 보정', 'Color', [V('Fac', 1, { rank: 1 }), P('Image', undefined, { rank: 0 })], IMAGE, (node) => {
      const curves = { ...FLAT_CURVES, ...node.values?.curves };
      const [h, s, w] = ['H', 'S', 'V'].map((k) => curveTable(around(curves[k]), 'HORIZONTAL', 0, 1));
      return ([f, c], o) => {
        const p = rgbToHsv(c);
        const q = hsvToRgb([fract(p[0] + h(p[0]) - 0.5), clamp(p[1] * s(p[0]) * 2), p[2] * w(p[0]) * 2]);
        const k = clamp(f);
        for (let i = 0; i < 3; i++) o[0][i] = Math.max(0, c[i] + (q[i] - c[i]) * k);
        o[0][3] = c[3];
      };
    }, { bl: 'CompositorNodeHueCorrect', props: { curves: FLAT_CURVES }, curve: ['H', 'S', 'V'], curveWrap: true }),

    CMP_COLOR_BALANCE: pixelNode('Color Balance', '색 균형', 'Color', [V('Fac', 1, { rank: 1 }), P('Image', undefined, { rank: 0 }),
      V('Base Lift', 0), C('Color Lift'), V('Base Gamma', 1), C('Color Gamma'), V('Base Gain', 1), C('Color Gain'),
      V('Base Offset', 0), C('Color Offset', [0, 0, 0, 1]), V('Base Power', 1), C('Color Power'), V('Base Slope', 1), C('Color Slope'),
      V('Input Temperature', 6500), V('Input Tint', 10), V('Output Temperature', 6500), V('Output Tint', 10)], IMAGE, (node) => {
      const how = node.values?.correction_method ?? 'LIFT_GAMMA_GAIN';
      const balance = how === 'WHITEPOINT' ? whiteBalance() : null;
      return (v, o) => {
        const k = Math.min(1, v[0]);
        const c = v[1];
        const out = o[0];
        if (how === 'WHITEPOINT') { const m = balance(v[2], v[3], v[4], v[5]); for (let i = 0; i < 3; i++) out[i] = m[i * 3] * c[0] + m[i * 3 + 1] * c[1] + m[i * 3 + 2] * c[2]; } else for (let i = 0; i < 3; i++) {
          if (how === 'OFFSET_POWER_SLOPE') { const x = c[i] * v[6] * v[7][i] + v[2] + v[3][i]; out[i] = x < 0 ? 0 : x ** (v[4] * v[5][i]); } else {
            const g = v[4] * v[5][i];
            const x = ((toSrgb(c[i]) - 1) * (2 - (v[2] + v[3][i])) + 1) * v[6] * v[7][i];
            out[i] = fromSrgb(x < 0 ? 0 : x) ** (g !== 0 ? 1 / g : 1e6);
          }
        }
        for (let i = 0; i < 3; i++) out[i] = c[i] + (out[i] - c[i]) * k;
        out[3] = c[3];
      };
    }, { bl: 'CompositorNodeColorBalance', props: { correction_method: 'LIFT_GAMMA_GAIN' }, options: { correction_method: ['LIFT_GAMMA_GAIN', 'OFFSET_POWER_SLOPE', 'WHITEPOINT'] },
      sockets: (node, all) => { const how = node.values?.correction_method ?? 'LIFT_GAMMA_GAIN'; const [a, b] = how === 'LIFT_GAMMA_GAIN' ? [2, 8] : how === 'OFFSET_POWER_SLOPE' ? [8, 14] : [14, 18]; return { inputs: [...all.inputs.slice(0, 2), ...all.inputs.slice(a, b)], outputs: all.outputs }; } }),

    CMP_COLOR_CORRECTION: pixelNode('Color Correction', '색 보정', 'Color', [P('Image'), V('Mask', 1), ...toned('Master'), ...TONES.flatMap(toned), V('Midtones Start', 0.2), V('Midtones End', 0.7), B('Apply On Red', 1), B('Apply On Green', 1), B('Apply On Blue', 1)], IMAGE, () => (v, o) => {
      const c = v[0];
      const level = (c[0] + c[1] + c[2]) / 3;
      const [start, end] = [v[22], v[23]];
      let [shadow, mid, high] = [0, 0, 0];
      if (level < start - 0.1) shadow = 1;
      else if (level < start + 0.1) { mid = (level - start) * 5 + 0.5; shadow = 1 - mid; } else if (level < end - 0.1) mid = 1;
      else if (level < end + 0.1) { high = (level - end) * 5 + 0.5; mid = 1 - high; } else high = 1;
      const of = (k) => v[7 + k] * high + v[12 + k] * mid + v[17 + k] * shadow;
      const [sat, con, gam, gain] = [0, 1, 2, 3].map((k) => v[2 + k] * of(k));
      const lift = v[6] + of(4);
      const l = lumOf(c[0], c[1], c[2]);
      const k = Math.min(1, v[1]);
      for (let i = 0; i < 3; i++) {
        let x = l + sat * (c[i] - l);
        x = 0.5 + (x - 0.5) * con;
        const y = Math.fround(Math.fround(x * gain) + lift);
        x = y > 1e-7 ? y ** (gam ? 1 / gam : 0) : x;
        o[0][i] = v[24 + i] > 0.5 ? c[i] + (x - c[i]) * k : c[i];
      }
      o[0][3] = c[3];
    }, { bl: 'CompositorNodeColorCorrection' }),

    CMP_SEPARATE: split('CompositorNodeSeparateColor', 'Separate Color', '색 분리', ['Red', 'Green', 'Blue', 'Alpha'], modeOf, modes),
    CMP_COMBINE: join('CompositorNodeCombineColor', 'Combine Color', '색 결합', ['Red', 'Green', 'Blue', 'Alpha'], modeOf, modes),
    CMP_SEPARATE_RGBA: split('CompositorNodeSepRGBA', 'Separate RGBA', 'RGBA 분리', ['R', 'G', 'B', 'A'], always('RGB')),
    CMP_COMBINE_RGBA: join('CompositorNodeCombRGBA', 'Combine RGBA', 'RGBA 결합', ['R', 'G', 'B', 'A'], always('RGB')),
    CMP_SEPARATE_HSV: split('CompositorNodeSepHSVA', 'Separate HSVA', 'HSVA 분리', ['H', 'S', 'V', 'A'], always('HSV')),
    CMP_COMBINE_HSV: join('CompositorNodeCombHSVA', 'Combine HSVA', 'HSVA 결합', ['H', 'S', 'V', 'A'], always('HSV')),
    CMP_SEPARATE_YCC: split('CompositorNodeSepYCCA', 'Separate YCbCrA', 'YCbCrA 분리', ['Y', 'Cb', 'Cr', 'A'], always('YCC'), yccOnly),
    CMP_COMBINE_YCC: join('CompositorNodeCombYCCA', 'Combine YCbCrA', 'YCbCrA 결합', ['Y', 'Cb', 'Cr', 'A'], always('YCC'), yccOnly),
    CMP_SEPARATE_YUV: split('CompositorNodeSepYUVA', 'Separate YUVA', 'YUVA 분리', ['Y', 'U', 'V', 'A'], always('YUV')),
    CMP_COMBINE_YUV: join('CompositorNodeCombYUVA', 'Combine YUVA', 'YUVA 결합', ['Y', 'U', 'V', 'A'], always('YUV')),
    CMP_RGB_TO_BW: pixelNode('RGB to BW', '흑백으로', 'Converter', [P('Image', [0.8, 0.8, 0.8, 1])], [V('Val')], () => ([c], o) => { o[0] = lumOf(c[0], c[1], c[2]); }, { bl: 'CompositorNodeRGBToBW' }),
    CMP_ALPHA_CONVERT: pixelNode('Alpha Convert', '알파 변환', 'Converter', IMAGE, IMAGE, (node) => { const back = node.values?.mode === 'STRAIGHT'; return ([c], o) => { const k = back ? (c[3] === 0 || c[3] === 1 ? 1 : 1 / c[3]) : c[3]; for (let i = 0; i < 3; i++) o[0][i] = c[i] * k; o[0][3] = c[3]; }; }, { bl: 'CompositorNodePremulKey', props: { mode: 'PREMULTIPLY' }, options: { mode: ['PREMULTIPLY', 'STRAIGHT'] } }),
    CMP_SET_ALPHA: pixelNode('Set Alpha', '알파 설정', 'Converter', [P('Image'), V('Alpha', 1)], IMAGE, (node) => { const put = node.values?.mode === 'REPLACE_ALPHA'; return ([c, a], o) => { for (let i = 0; i < 3; i++) o[0][i] = put ? c[i] : c[i] * a; o[0][3] = put ? a : c[3] * a; }; }, { bl: 'CompositorNodeSetAlpha', props: { mode: 'APPLY' }, options: { mode: ['APPLY', 'REPLACE_ALPHA'] } }),
    CMP_NORMAL: pixelNode('Normal', '노멀', 'Vector', [N('Normal', [0, 0, 1])], [N('Normal'), V('Dot')], (node) => {
      const d = node.values?.direction ?? [0, 0, 1];
      const l = Math.hypot(...d) || 1;
      const n = d.map((x) => x / l);
      return ([v], o) => { set3(o[0], ...n); o[1] = -(v[0] * n[0] + v[1] * n[1] + v[2] * n[2]); };
    }, { bl: 'CompositorNodeNormal', props: { direction: [0, 0, 1] }, fields: { direction: { kind: 'vector' } } }),
    CMP_MAP_VALUE: pixelNode('Map Value', '값 매핑', 'Converter', [V('Value', 1)], [V('Value')], (node) => { const { use_min: low, use_max: high } = node.values ?? {}; const [offset, size, min, max] = [['offset', 0], ['size', 1], ['min', 0], ['max', 1]].map(([k, was]) => [node.values?.[k] ?? was].flat()[0]); return ([x], o) => { let y = (x + offset) * size; if (low && y < min) y = min; if (high && y > max) y = max; o[0] = y; }; }, { bl: 'CompositorNodeMapValue', props: { offset: 0, size: 1, use_min: false, min: 0, use_max: false, max: 1 }, fields: { offset: { kind: 'float' }, size: { kind: 'float' }, min: { kind: 'float' }, max: { kind: 'float' } }, flags: ['use_min', 'use_max'], shows: (node, key) => (key === 'min' ? node.values?.use_min : key === 'max' ? node.values?.use_max : true) }),
    CMP_MAP_RANGE: pixelNode('Map Range (Older)', '범위 변환 (이전)', 'Converter', [V('Value', 1), V('From Min', 0), V('From Max', 1), V('To Min', 0), V('To Max', 1)], [V('Value')], (node) => { const hold = node.values?.use_clamp; return ([x, a, b, c, d], o) => { const far = 1e4; let y = Math.abs(b - a) < 1e-6 ? 0 : x >= -far && x <= far ? c + ((x - a) / (b - a)) * (d - c) : x > far ? d : c; if (hold) y = d > c ? clamp(y, c, d) : clamp(y, d, c); o[0] = y; }; }, { bl: 'CompositorNodeMapRange', hidden: true, props: { use_clamp: false }, flags: ['use_clamp'] }),
  };
}
/** A curve as a table of 256 steps from 0 (or `from`) to 1, going on past it as the curve does. */
export function curveTable(points, extend, low = -Infinity, high = Infinity, from = 0) {
  const far = (x) => mapped(points, x, low, high, extend);
  const t = Float32Array.from({ length: 257 }, (_, i) => far(Math.min(from + (i / 256) * (1 - from), 1 - 1e-7)));
  return (x) => { if (!(x >= from && x < 1)) return far(x); const p = ((x - from) / (1 - from)) * 256; const i = Math.floor(p); const f = p - i; return t[i] + (t[i + 1] - t[i]) * f; };
}
const fract = (x) => x - Math.floor(x);
export const FLAT_CURVES = Object.fromEntries(['H', 'S', 'V'].map((k) => [k, Array.from({ length: 8 }, (_, i) => [i / 8, 0.5])]));
/** A curve that goes round: the same points before and after. */
export const around = (p) => [-1, 0, 1].flatMap((k) => p.map(([x, y, ...more]) => [x + k, y, ...more]));
