// The modifiers of strips made the way Blender 4.5 makes them. Colours are 0…1 as they are in the sequence's own colour space, or as light when the
// strip asks for linear modifiers. A modifier is { type, v: 2, mute, …its settings, maskKind: 'STRIP' | 'ID', maskStrip, maskId }.

const { max, min, log, exp } = Math;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const toLight = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
export const fromLight = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);

// ─────────────── Curves

/** A curve from its text: "x,y x,y …"; a point followed by v has straight handles (a true third value). */
export const readCurve = (text) => { const p = [...String(text ?? '').matchAll(/(-?[\d.]+(?:e-?\d+)?)\s*,\s*(-?[\d.]+(?:e-?\d+)?)(v?)/g)].map((m) => (m[3] ? [Number(m[1]), Number(m[2]), true] : [Number(m[1]), Number(m[2])])); return p.length ? p : [[0, 0], [1, 1]]; };
/**
 * A curve through points with smooth handles, as a function. Past its ends it goes on straight (`extend`) or level.
 * `wrap`: the last point is followed by the first one again.
 */
export function smoothCurve(list, { extend = true, wrap = false } = {}) {
  let points = [...list].sort((a, b) => a[0] - b[0]);
  if (points.length === 1) return () => points[0][1];
  if (wrap) points = [...points.slice(-2).map(([x, y]) => [x - 1, y]), ...points, ...points.slice(0, 2).map(([x, y]) => [x + 1, y])];
  const n = points.length;
  const at = points.map((p, i) => {
    const prev = points[i - 1] ?? [2 * p[0] - points[i + 1][0], 2 * p[1] - points[i + 1][1]];
    const next = points[i + 1] ?? [2 * p[0] - prev[0], 2 * p[1] - prev[1]];
    const [a, b] = [[p[0] - prev[0], p[1] - prev[1]], [next[0] - p[0], next[1] - p[1]]];
    if (p[2]) return { p, l: [p[0] - a[0] / 3, p[1] - a[1] / 3], r: [p[0] + b[0] / 3, p[1] + b[1] / 3] };
    const [la, lb] = [Math.hypot(...a) || 1, Math.hypot(...b) || 1];
    const d = [a[0] / la + b[0] / lb, a[1] / la + b[1] / lb];
    const len = Math.hypot(...d) * 2.5614 || 1;
    return { p, l: [p[0] - (d[0] * la) / len, p[1] - (d[1] * la) / len], r: [p[0] + (d[0] * lb) / len, p[1] + (d[1] * lb) / len] };
  });
  // The ends look towards the handle of their neighbour.
  if (n > 2) {
    const aim = (end, towards, side, floor) => {
      if (end.p[2]) return;
      const reach = Math.hypot(end.r[0] - end.p[0], end.r[1] - end.p[1]);
      const d = [floor(towards[0], end.p[0]) - end.p[0], towards[1] - end.p[1]];
      const len = Math.hypot(...d);
      if (len > 1e-9) { end[side] = [end.p[0] + (d[0] * reach) / len, end.p[1] + (d[1] * reach) / len]; end[side === 'r' ? 'l' : 'r'] = [end.p[0] - (d[0] * reach) / len, end.p[1] - (d[1] * reach) / len]; }
    };
    aim(at[0], at[1].l, 'r', max);
    aim(at[n - 1], at[n - 2].r, 'l', min);
  }
  const STEPS = 32;
  const [xs, ys] = [[], []];
  for (let i = 0; i < n - 1; i++) {
    const [p0, p3] = [at[i].p, at[i + 1].p];
    let [p1, p2] = [at[i].r, at[i + 1].l];
    // Handles that are together longer than the gap would fold the curve back.
    const [h1, h2, gap] = [Math.abs(p1[0] - p0[0]), Math.abs(p3[0] - p2[0]), p3[0] - p0[0]];
    if (h1 + h2 > gap && h1 + h2 > 0) { const k = gap / (h1 + h2); p1 = [p0[0] + (p1[0] - p0[0]) * k, p0[1] + (p1[1] - p0[1]) * k]; p2 = [p3[0] + (p2[0] - p3[0]) * k, p3[1] + (p2[1] - p3[1]) * k]; }
    for (let s = 0; s < STEPS; s++) {
      const t = s / STEPS;
      const u = 1 - t;
      const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      xs.push(a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0]);
      ys.push(a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]);
    }
  }
  xs.push(points[n - 1][0]); ys.push(points[n - 1][1]);
  const last = xs.length - 1;
  const slope = (h, p) => (Math.abs(h[0] - p[0]) > 1e-9 ? (h[1] - p[1]) / (h[0] - p[0]) : 0);
  const [s0, s1] = extend ? [slope(at[0].r, at[0].p), slope(at[n - 1].l, at[n - 1].p)] : [0, 0];
  return (x) => {
    if (x <= xs[0]) return ys[0] + (x - xs[0]) * s0;
    if (x >= xs[last]) return ys[last] + (x - xs[last]) * s1;
    let [lo, hi] = [0, last];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    return ys[lo] + ((x - xs[lo]) / (xs[hi] - xs[lo] || 1)) * (ys[hi] - ys[lo]);
  };
}
/** The curve as 257 values between 0 and 1, and itself beyond. */
function curveTable(text, options) {
  const points = readCurve(text);
  if (points.length === 2 && points.every(([x, y]) => x === y) && points[0][0] === 0 && points[1][0] === 1 && !options) return null;
  const fn = smoothCurve(points, options);
  const table = Float32Array.from({ length: 258 }, (_, i) => fn(min(1, i / 256)));
  return (x) => { if (x < 0 || x > 1) return fn(x); const k = x * 256; const i = k | 0; return table[i] + (table[i + 1] - table[i]) * (k - i); };
}

// ─────────────── The table

const ONE = { def: [1, 1, 1], color: true, min: 0, max: 2 };
const FLAT = '0,0.5 0.125,0.5 0.25,0.5 0.375,0.5 0.5,0.5 0.625,0.5 0.75,0.5 0.875,0.5';
export const SEQ_MODIFIERS = {
  BRIGHT_CONTRAST: { en: 'Brightness/Contrast', ko: '밝기/대비', icon: 'mod-bright', straight: true, props: { bright: { def: 0, step: 1, min: -100, max: 100 }, contrast: { def: 0, step: 1, min: -100, max: 100 } }, run: (m, px) => {
    const [bright, d] = [m.bright / 100, m.contrast / 200];
    const a = d > 0 ? 1 / max(1 - d * 2, 1e-7) : max(1 + d * 2, 0);
    const b = d > 0 ? a * (bright - d) : a * bright - d;
    for (let i = 0; i < px.length; i += 4) for (let c = i; c < i + 3; c++) px[c] = px[c] * a + b;
  } },
  COLOR_BALANCE: { en: 'Color Balance', ko: '색 균형', icon: 'mod-balance', props: {
    method: { def: 'LIFT_GAMMA_GAIN', options: ['LIFT_GAMMA_GAIN', 'OFFSET_POWER_SLOPE'] }, multiply: { def: 1, step: 0.05, min: 0, max: 20 },
    ...Object.fromEntries(['lift', 'gamma', 'gain'].flatMap((k) => [[k, { ...ONE, when: ['method', 'LIFT_GAMMA_GAIN'] }], [`invert_${k}`, { def: false, when: ['method', 'LIFT_GAMMA_GAIN'] }]])),
    ...Object.fromEntries(['offset', 'power', 'slope'].flatMap((k) => [[k, { ...ONE, when: ['method', 'OFFSET_POWER_SLOPE'] }], [`invert_${k}`, { def: false, when: ['method', 'OFFSET_POWER_SLOPE'] }]])),
  }, run: (m, px) => {
    for (let c = 0; c < 3; c++) {
      const over = (x) => (x !== 0 ? 1 / x : 1e30);
      let fn;
      if (m.method === 'OFFSET_POWER_SLOPE') {
        const slope = m.invert_slope ? over(m.slope[c]) : m.slope[c];
        const offset = m.invert_offset ? 1 - m.offset[c] : m.offset[c] - 1;
        const power = m.invert_power ? m.power[c] : over(m.power[c]);
        fn = (x) => max(0, x * slope + offset) ** power * m.multiply;
      } else {
        // Turned round, a lift below the middle is a gentle one.
        const low = 2 - m.lift[c];
        const lift = !m.invert_lift ? low : 2 - (low > 1 ? (low - 1) ** 2 + 1 : low);
        const gain = m.invert_gain ? over(m.gain[c]) : m.gain[c];
        const gamma = m.invert_gamma ? m.gamma[c] : over(m.gamma[c]);
        fn = (x) => max(0, ((x - 1) * lift + 1) * gain) ** gamma * m.multiply;
      }
      for (let i = c; i < px.length; i += 4) px[i] = fn(px[i]);
    }
  } },
  CURVES: { en: 'Curves', ko: '커브', icon: 'mod-curves', curves: 'RGB', props: { curve: { def: '0,0 1,1' }, curveR: { def: '0,0 1,1' }, curveG: { def: '0,0 1,1' }, curveB: { def: '0,0 1,1' } }, run: (m, px) => {
    const all = curveTable(m.curve);
    [m.curveR, m.curveG, m.curveB].forEach((text, c) => {
      const own = curveTable(text);
      if (!all && !own) return;
      for (let i = c; i < px.length; i += 4) { let x = px[i]; if (own) x = own(x); if (all) x = all(x); px[i] = x; }
    });
  } },
  HUE_CORRECT: { en: 'Hue Correct', ko: '색조 보정', icon: 'mod-huecorrect', curves: 'HSV', straight: true, props: { curveH: { def: FLAT }, curveS: { def: FLAT }, curveV: { def: FLAT } }, run: (m, px) => {
    const [fh, fs, fv] = [m.curveH, m.curveS, m.curveV].map((s) => curveTable(s, { wrap: true }));
    for (let i = 0; i < px.length; i += 4) {
      const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
      const high = max(r, g, b);
      const span = high - min(r, g, b);
      let h = span > 0 ? (high === r ? (g - b) / span + (g < b ? 6 : 0) : high === g ? (b - r) / span + 2 : (r - g) / span + 4) / 6 : 0;
      let s = high > 0 ? span / high : 0;
      const at = h;
      h += fh(at) - 0.5;
      s = clamp01(s * fs(at) * 2);
      const v = high * fv(at) * 2;
      h = ((h % 1) + 1) % 1;
      for (let c = 0; c < 3; c++) { const x = ([5, 3, 1][c] + h * 6) % 6; px[i + c] = v - v * s * max(0, min(x, 4 - x, 1)); }
    }
  } },
  MASK: { en: 'Mask', ko: '마스크', icon: 'mask', props: {} },
  TONEMAP: { en: 'Tone Map', ko: '톤 매핑', icon: 'mod-tonemap', props: {
    tonemapType: { def: 'RD_PHOTORECEPTOR', options: ['RH_SIMPLE', 'RD_PHOTORECEPTOR'] },
    key: { def: 0.18, step: 0.01, min: 0, max: 1, when: ['tonemapType', 'RH_SIMPLE'] }, toneOffset: { def: 1, step: 0.05, min: 0.001, max: 10, when: ['tonemapType', 'RH_SIMPLE'] }, toneGamma: { def: 1, step: 0.05, min: 0.001, max: 3, when: ['tonemapType', 'RH_SIMPLE'] },
    intensity: { def: 0, step: 0.1, min: -8, max: 8, when: ['tonemapType', 'RD_PHOTORECEPTOR'] }, toneContrast: { def: 0, step: 0.05, min: 0, max: 1, when: ['tonemapType', 'RD_PHOTORECEPTOR'] }, adaptation: { def: 1, step: 0.05, min: 0, max: 1, when: ['tonemapType', 'RD_PHOTORECEPTOR'] }, correction: { def: 0, step: 0.05, min: 0, max: 1, when: ['tonemapType', 'RD_PHOTORECEPTOR'] },
  }, light: true, run: tonemap },
  WHITE_BALANCE: { en: 'White Balance', ko: '화이트 밸런스', icon: 'mod-white', props: { white: { def: [1, 1, 1], color: true, min: 0, max: 1 } }, run: (m, px) => {
    for (let c = 0; c < 3; c++) {
      // The white given becomes full white, and black stays where it is.
      const k = m.white[c] !== 0 ? 1 / m.white[c] : 1e30;
      for (let i = c; i < px.length; i += 4) px[i] = px[i] >= 1 ? 1 : 1 - (1 - px[i]) ** k;
    }
  } },
};
const LUMA = [0.2126, 0.7152, 0.0722];
/** Both kinds look at the whole picture first: its mean, and the span of its brightness. */
function tonemap(m, px) {
  const n = px.length / 4;
  let [lsum, high, low, mean, cav0, cav1, cav2] = [0, -1e10, 1e10, 0, 0, 0, 0];
  for (let i = 0; i < px.length; i += 4) {
    const L = px[i] * LUMA[0] + px[i + 1] * LUMA[1] + px[i + 2] * LUMA[2];
    mean += L; cav0 += px[i]; cav1 += px[i + 1]; cav2 += px[i + 2];
    const lg = log(max(L, 0) + 1e-5);
    lsum += lg; high = max(high, lg); low = min(low, lg);
  }
  mean /= n;
  const cav = [cav0 / n, cav1 / n, cav2 / n];
  const avg = lsum / n;
  const auto = high > low ? (high - avg) / (high - low) : 1;
  if (m.tonemapType === 'RH_SIMPLE') {
    const al = m.key / (exp(avg) || 1);
    const ig = m.toneGamma ? 1 / m.toneGamma : 1;
    for (let i = 0; i < px.length; i++) {
      if (i % 4 === 3) continue;
      const x = px[i] * al;
      px[i] = max(x / (x + m.toneOffset), 0) ** ig;
    }
    return;
  }
  const f = exp(-m.intensity);
  const con = m.toneContrast > 0 ? m.toneContrast : 0.3 + 0.7 * auto ** 1.4;
  const [ia, ic] = [m.adaptation, m.correction];
  for (let i = 0; i < px.length; i += 4) {
    const L = px[i] * LUMA[0] + px[i + 1] * LUMA[1] + px[i + 2] * LUMA[2];
    for (let c = 0; c < 3; c++) {
      const x = px[i + c];
      const near = L + (x - L) * ic;
      const far = mean + (cav[c] - mean) * ic;
      px[i + c] = x / (x + (f * (far + (near - far) * ia)) ** con);
    }
  }
}

export function createSeqModifier(type) {
  const spec = SEQ_MODIFIERS[type];
  if (!spec) throw new Error(`Unknown strip modifier: ${type}`);
  return { type, v: 2, mute: false, ...Object.fromEntries(Object.entries(spec.props).map(([k, p]) => [k, structuredClone(p.def)])) };
}

/**
 * Runs one modifier over a picture { width, height, rgba } and returns a new one. `mask`: the colours of a picture as large that say how much of
 * it each channel gets, or null; `masked`: there should be one, so nothing happens where it has none. `linear`: colours are turned to light for it.
 */
export function runSeqModifier(m, picture, { mask = null, masked = false, linear = false } = {}) {
  const spec = SEQ_MODIFIERS[m.type];
  if (!spec || m.mute || (masked && !mask)) return picture;
  const { width, height, rgba } = picture;
  const out = new rgba.constructor(rgba);
  if (m.type === 'MASK') {
    if (mask) for (let i = 0; i < out.length; i += 4) out[i + 3] = (rgba[i + 3] * min(mask[i], mask[i + 1], mask[i + 2])) / 255;
    return { width, height, rgba: out };
  }
  const straight = spec.straight && !linear && !(rgba instanceof Float32Array);
  const px = Float32Array.from(rgba, (x) => x / 255);
  const colours = (fn) => { for (let i = 0; i < px.length; i += 4) { px[i] = fn(px[i]); px[i + 1] = fn(px[i + 1]); px[i + 2] = fn(px[i + 2]); } };
  if (linear) colours(toLight);
  // Most work on colours as faint as they are see-through.
  if (!straight) for (let i = 0; i < px.length; i += 4) { const a = px[i + 3]; if (a < 1) { px[i] *= a; px[i + 1] *= a; px[i + 2] *= a; } }
  if (spec.light && !linear) colours(toLight);
  spec.run(m, px);
  if (spec.light && !linear) colours((x) => fromLight(max(0, x)));
  if (!straight) for (let i = 0; i < px.length; i += 4) { const a = px[i + 3]; if (a < 1 && a > 0) { px[i] /= a; px[i + 1] /= a; px[i + 2] /= a; } }
  if (linear) colours((x) => fromLight(max(0, x)));
  for (let i = 0; i < out.length; i++) {
    if (i % 4 === 3) continue;
    const v = px[i] * 255;
    out[i] = mask ? rgba[i] + (v - rgba[i]) * (mask[i] / 255) : v;
  }
  return { width, height, rgba: out };
}
