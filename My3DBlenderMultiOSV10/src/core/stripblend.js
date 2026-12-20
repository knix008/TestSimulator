// How one picture of the sequence goes over another: every way of blending, for strips on their channels and for effects with two inputs.
// Pictures hold straight colour and alpha, 0…255, in a byte or a float array; each function writes over `out`, which is what is below.

/** Per channel: d is below, s on top, both 0…255, the result too (a byte array holds it in). */
const CHANNEL = {
  DARKEN: (d, s) => (s < d ? s : d),
  LIGHTEN: (d, s) => (s > d ? s : d),
  MULTIPLY: (d, s) => (d * s) / 255,
  SCREEN: (d, s) => 255 - ((255 - d) * (255 - s)) / 255,
  ADD: (d, s) => Math.min(255, d + s),
  SUBTRACT: (d, s) => Math.max(0, d - s),
  DIFFERENCE: (d, s) => Math.abs(d - s),
  EXCLUSION: (d, s) => d + s - (2 * d * s) / 255,
  BURN: (d, s) => (s <= 0 ? 0 : Math.max(0, 255 - ((255 - d) * 255) / s)),
  LINEAR_BURN: (d, s) => Math.max(0, d + s - 255),
  DODGE: (d, s) => (s >= 255 ? 255 : Math.min(255, (d * 255) / (255 - s))),
  OVERLAY: (d, s) => (d > 127 ? 255 - (2 * (255 - d) * (255 - s)) / 255 : (2 * d * s) / 255),
  HARD_LIGHT: (d, s) => (s > 127 ? 255 - (2 * (255 - d) * (255 - s)) / 255 : (2 * d * s) / 255),
  SOFT_LIGHT: (d, s) => ((255 - 2 * s) * d * d / 255 + 2 * s * d) / 255,
  VIVID_LIGHT: (d, s) => {
    if (s === 255) return d === 0 ? 127 : 255;
    if (s === 0) return d === 255 ? 127 : 0;
    return s > 127 ? Math.min(255, (d * 255) / (2 * (255 - s))) : Math.max(0, 255 - ((255 - d) * 255) / (2 * s));
  },
  LINEAR_LIGHT: (d, s) => Math.max(0, Math.min(255, s > 127 ? d + 2 * (s - 127) : d + 2 * s - 255)),
  PIN_LIGHT: (d, s) => (s > 127 ? Math.max(2 * (s - 127), d) : Math.min(2 * s, d)),
};

/** Hue, saturation and value of r, g, b (0…1), into `t`. */
function toHsv(r, g, b, t) {
  const high = Math.max(r, g, b);
  const span = high - Math.min(r, g, b);
  let h = 0;
  if (span > 0) h = high === r ? (g - b) / span + (g < b ? 6 : 0) : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
  t[0] = h / 6; t[1] = high > 0 ? span / high : 0; t[2] = high;
}
function toRgb(h, s, v, t) {
  const k = (n) => { const x = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(x, 4 - x, 1)); };
  t[0] = k(5); t[1] = k(3); t[2] = k(1);
}
const [D, S, R] = [new Float64Array(3), new Float64Array(3), new Float64Array(3)];
/** The ones that look at a colour as a whole: what is below in D, on top in S, as hue, saturation and value; the colour goes into R. */
const WHOLE = {
  HUE: () => { if (S[1] === 0) return false; toRgb(S[0], D[1], D[2], R); return true; },
  SATURATION: () => { if (D[1] === 0) return false; toRgb(D[0], S[1], D[2], R); return true; },
  COLOR: () => { if (S[1] === 0) return false; toRgb(S[0], S[1], D[2], R); return true; },
  VALUE: () => { toRgb(D[0], D[1], S[2], R); return true; },
};

/** The modes a Color Mix strip offers. */
export const MIX_MODES = ['DARKEN', 'MULTIPLY', 'BURN', 'LINEAR_BURN', 'LIGHTEN', 'SCREEN', 'DODGE', 'ADD', 'OVERLAY', 'SOFT_LIGHT', 'HARD_LIGHT', 'VIVID_LIGHT', 'LINEAR_LIGHT', 'PIN_LIGHT', 'DIFFERENCE', 'EXCLUSION', 'SUBTRACT', 'HUE', 'SATURATION', 'COLOR', 'VALUE'];
/** The modes a strip on its channel offers. 'ALPHA' is alpha over. */
export const BLEND_MODES = ['REPLACE', 'CROSS', ...MIX_MODES, 'ALPHA', 'ALPHA_UNDER', 'GAMMA_CROSS'];

/** Mixes `over` into `out` with one of MIX_MODES: as much as its alpha and `amount` say. The alpha below stays. */
export function mixInto(out, over, mode, amount = 1) {
  const n = out.length;
  const fn = CHANNEL[mode];
  if (fn) {
    for (let i = 0; i < n; i += 4) {
      const a = (over[i + 3] / 255) * amount;
      if (a <= 0) continue;
      for (let c = i; c < i + 3; c++) { const d = out[c]; out[c] = d + (fn(d, over[c]) - d) * a; }
    }
    return out;
  }
  const whole = WHOLE[mode];
  for (let i = 0; i < n; i += 4) {
    const a = (over[i + 3] / 255) * amount;
    if (a <= 0) continue;
    toHsv(out[i] / 255, out[i + 1] / 255, out[i + 2] / 255, D);
    toHsv(over[i] / 255, over[i + 1] / 255, over[i + 2] / 255, S);
    if (!whole()) continue;
    for (let c = 0; c < 3; c++) { const d = out[i + c]; out[i + c] = d + (R[c] * 255 - d) * a; }
  }
  return out;
}

/** `over` on top of `out`, with `amount` of it. */
export function alphaOver(out, over, amount = 1) {
  for (let i = 0; i < out.length; i += 4) {
    const a = (over[i + 3] / 255) * amount;
    if (a <= 0) continue;
    if (a >= 1) { out[i] = over[i]; out[i + 1] = over[i + 1]; out[i + 2] = over[i + 2]; out[i + 3] = 255; continue; }
    const under = (out[i + 3] / 255) * (1 - a);
    const all = a + under;
    for (let c = i; c < i + 3; c++) out[c] = (over[c] * a + out[c] * under) / all;
    out[i + 3] = all * 255;
  }
  return out;
}

/** `under` behind `out`: it shows where `out` lets it, `amount` of it. */
export function alphaUnder(out, under, amount = 1) {
  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3] / 255;
    if (a >= 1) continue;
    const b = (under[i + 3] / 255) * amount * (1 - a);
    const all = a + b;
    if (all <= 0) continue;
    for (let c = i; c < i + 3; c++) out[c] = (out[c] * a + under[c] * b) / all;
    out[i + 3] = all * 255;
  }
  return out;
}

/** From `out` to `over`, `k` of the way, alpha with it. */
export function crossInto(out, over, k) {
  for (let i = 0; i < out.length; i++) out[i] += (over[i] - out[i]) * k;
  return out;
}

/** Mixed as square roots, colours by their alpha: dark parts last longer than in a plain cross. */
export function gammaCrossInto(out, over, k) {
  for (let i = 0; i < out.length; i += 4) {
    const [a, b] = [out[i + 3] / 255, over[i + 3] / 255];
    const all = (Math.sqrt(a) * (1 - k) + Math.sqrt(b) * k) ** 2;
    for (let c = i; c < i + 3; c++) out[c] = all > 0 ? (Math.sqrt(out[c] * a) * (1 - k) + Math.sqrt(over[c] * b) * k) ** 2 / all : 0;
    out[i + 3] = all * 255;
  }
  return out;
}

/** Adds (sign 1) or takes away (sign -1) the colours of `over`. */
export function addInto(out, over, amount = 1, sign = 1) {
  for (let i = 0; i < out.length; i += 4) {
    const a = (over[i + 3] / 255) * amount * sign;
    if (a) for (let c = i; c < i + 3; c++) out[c] = Math.max(0, Math.min(255, out[c] + over[c] * a));
  }
  return out;
}
/** Every channel times the other picture's, alpha as well. */
export function multiplyInto(out, over, k) {
  for (let i = 0; i < out.length; i++) out[i] = out[i] * (1 - k) + ((out[i] * over[i]) / 255) * k;
  return out;
}

/** One picture over another by a strip's blend mode. */
export function blendInto(out, over, mode, amount = 1) {
  switch (mode) {
    case 'REPLACE': out.set(over); if (amount < 1) for (let i = 0; i < out.length; i++) if (i % 4 !== 3) out[i] *= amount; return out;
    case 'ADD': return addInto(out, over, amount);
    case 'SUBTRACT': return addInto(out, over, amount, -1);
    case 'MULTIPLY': return multiplyInto(out, over, amount);
    case 'CROSS': return crossInto(out, over, amount);
    case 'GAMMA_CROSS': return gammaCrossInto(out, over, amount);
    case 'ALPHA_UNDER': return alphaUnder(out, over, amount);
    case 'ALPHA': case 'ALPHA_OVER': case undefined: return alphaOver(out, over, amount);
    default: return mixInto(out, over, mode, amount);
  }
}

/**
 * How much of the second picture a wipe shows at each pixel: a function of (x, y from the bottom), 0…1.
 * `k` is how far it has gone, `soft` the width of its edge as a share of the picture, `angle` in degrees, `into`: it closes instead of opening.
 */
export function wipeShare({ wipe = 'SINGLE', direction = 'OUT', angle = 0, blur = 0 }, k, w, h) {
  const inward = direction === 'IN';
  if (k <= 0) return () => 0;
  if (k >= 1) return () => 1;
  const edge = Math.floor((blur * (w + h)) / 2);
  const [cx, cy] = [w / 2, h / 2];
  const ramp = (d, width) => (width > 0 ? Math.max(0, Math.min(1, d / width + 0.5)) : d >= 0 ? 1 : 0);
  const turn = (angle * Math.PI) / 180;
  const [nx, ny] = [Math.sin(turn), Math.cos(turn)];
  // From the middle to where the edge starts.
  const reach = Math.abs(nx) * cx + ny * cy;
  if (wipe === 'SINGLE') {
    const width = Math.min(edge, Math.floor(k * h), Math.floor((1 - k) * h));
    const at = reach * (1 - 2 * k);
    return inward ? (x, y) => ramp(-(x - cx) * nx - (y - cy) * ny - at, width) : (x, y) => ramp((x - cx) * nx + (y - cy) * ny - at, width);
  }
  if (wipe === 'DOUBLE') {
    const open = inward ? 1 - k : k;
    const width = Math.min(edge / 2, (open * reach) / Math.max(1e-6, ny));
    return (x, y) => { const v = ramp(open * reach - Math.abs((x - cx) * nx + (y - cy) * ny), width); return inward ? 1 - v : v; };
  }
  if (wipe === 'IRIS') {
    const open = (inward ? 1 - k : k) * Math.hypot(cx, cx);
    return (x, y) => { const v = ramp(open - Math.hypot(x - cx, y - cy), edge / 2); return inward ? 1 - v : v; };
  }
  // The hand of a clock, from the right (with an angle below zero, from the left): a soft edge comes in from before the start and goes out past the end.
  const full = 2 * Math.PI;
  const side = turn < 0 ? -1 : 1;
  const width = blur * Math.PI;
  const tip = k * (full + width);
  const [low, high] = [Math.max(0, tip - width), Math.min(full, tip)];
  return (x, y) => {
    let a = Math.atan2(y - cy, (x - cx) * side);
    if (a < 0) a += full;
    if (inward) a = full - a;
    if (x === cx && y === cy) return inward ? 1 : 0;
    return width > 0 ? Math.max(0, Math.min(1, (high - a) / (high - low))) : a <= k * full ? 1 : 0;
  };
}

/** A wipe from `out` to `over`. */
export function wipeInto(out, over, strip, k, w, h) {
  const share = wipeShare(strip, k, w, h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const v = share(x, h - 1 - y);
      if (v <= 0) continue;
      if (v >= 1) { out[i] = over[i]; out[i + 1] = over[i + 1]; out[i + 2] = over[i + 2]; out[i + 3] = over[i + 3]; continue; }
      const [a, b] = [(out[i + 3] / 255) * (1 - v), (over[i + 3] / 255) * v];
      const all = a + b;
      for (let c = i; c < i + 3; c++) out[c] = all > 0 ? (out[c] * a + over[c] * b) / all : 0;
      out[i + 3] = all * 255;
    }
  }
  return out;
}

// ─────────────── Blur and glow

/** One pass of a kernel (its middle and one side) along rows or columns; at the edges only what is there counts. */
function convolve(from, w, h, kernel, rows) {
  const to = new Float32Array(from.length);
  const r = kernel.length - 1;
  const [count, lines, step, line] = rows ? [w, h, 4, w * 4] : [h, w, w * 4, 4];
  for (let l = 0; l < lines; l++) {
    const at = l * line;
    for (let k = 0; k < count; k++) {
      let [r0, g0, b0, a0] = [0, 0, 0, 0];
      let sum = 0;
      const [first, last] = [Math.max(-r, -k), Math.min(r, count - 1 - k)];
      for (let j = first; j <= last; j++) {
        const f = kernel[j < 0 ? -j : j];
        const i = at + (k + j) * step;
        r0 += from[i] * f; g0 += from[i + 1] * f; b0 += from[i + 2] * f; a0 += from[i + 3] * f;
        sum += f;
      }
      const o = at + k * step;
      to[o] = r0 / sum; to[o + 1] = g0 / sum; to[o + 2] = b0 / sum; to[o + 3] = a0 / sum;
    }
  }
  return to;
}
/** A bell that is all but gone at `size`. */
const bell = (size) => Float64Array.from({ length: Math.ceil(size) + 1 }, (_, i) => Math.exp(-4.5 * (i / size) ** 2));

export function gaussianBlur({ width: w, height: h, rgba }, sizeX, sizeY) {
  let data = Float32Array.from(rgba);
  if (sizeX > 0) data = convolve(data, w, h, bell(sizeX), true);
  if (sizeY > 0) data = convolve(data, w, h, bell(sizeY), false);
  return { width: w, height: h, rgba: new rgba.constructor(data) };
}

/** The glow's own blur: an even number of samples, one more to the left and below, and dark beyond the picture. */
function spread(from, w, h, reach, radius, rows) {
  const to = new Float32Array(from.length);
  const bells = Float64Array.from({ length: 2 * reach }, (_, i) => Math.exp(-((Math.min(reach - 1, Math.abs(i - reach)) / (2.5 * radius)) ** 2)));
  const sum = bells.reduce((a, b) => a + b, 0);
  const [count, lines, step, line] = rows ? [w, h, 4, w * 4] : [h, w, -w * 4, 4];
  const origin = rows ? 0 : (h - 1) * w * 4;
  for (let l = 0; l < lines; l++) {
    const at = origin + l * line;
    for (let k = 0; k < count; k++) {
      const o = at + k * step;
      for (let j = Math.max(0, reach - k), last = Math.min(2 * reach, count - k + reach); j < last; j++) {
        const i = at + (k + j - reach) * step;
        const f = bells[j] / sum;
        to[o] += from[i] * f; to[o + 1] += from[i + 1] * f; to[o + 2] += from[i + 2] * f; to[o + 3] += from[i + 3] * f;
      }
    }
  }
  return to;
}

/** Light spreads from what is brighter than the threshold. */
export function glowPicture({ width: w, height: h, rgba }, { threshold = 0.25, clamp = 1, boost = 0.5, radius = 3, quality = 3, only = false }) {
  let light = new Float32Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    const [r, g, b] = [rgba[i] * a / 255, rgba[i + 1] * a / 255, rgba[i + 2] * a / 255];
    const over = r + g + b - 3 * threshold;
    if (over <= 0) continue;
    const k = over * boost;
    light[i] = Math.min(clamp, r * k); light[i + 1] = Math.min(clamp, g * k); light[i + 2] = Math.min(clamp, b * k); light[i + 3] = Math.min(clamp, a * k);
  }
  const reach = Math.floor(radius * (quality + 1));
  if (reach > 0) light = spread(spread(light, w, h, reach, radius, true), w, h, reach, radius, false);
  const out = new rgba.constructor(rgba.length);
  for (let i = 0; i < out.length; i += 4) {
    const a0 = only ? 0 : rgba[i + 3] / 255;
    const a = Math.min(1, light[i + 3] + a0);
    for (let c = i; c < i + 3; c++) out[c] = a > 0 ? ((light[c] + (only ? 0 : (rgba[c] * a0) / 255)) / a) * 255 : 0;
    out[i + 3] = a * 255;
  }
  return { width: w, height: h, rgba: out };
}
