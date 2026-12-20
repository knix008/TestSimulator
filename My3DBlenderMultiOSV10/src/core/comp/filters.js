// The compositor's filters that look at a pixel's surroundings: kernels, edges made smooth, spots and gaps mended, paint, tiles, beams, tones.
import { paintAlong } from './kuwahara.js';
import { P, V, areaNode, clamp, isPicture, lumOf, make, sampler } from './kit.js';
import { smooth } from './smooth-edges.js';
import { VEC2, W } from './transform.js';

const IMAGE = [P('Image')];
export const held = (img) => { const { width: w, height: h, data } = img; return (x, y) => ((y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)) * 4 + 0 * data.length; };
const KERNELS = {
  SOFTEN: [1, 2, 1, 2, 4, 2, 1, 2, 1].map((x) => x / 16), SHARPEN: [-1, -1, -1, -1, 9, -1, -1, -1, -1], SHARPEN_DIAMOND: [0, -1, 0, -1, 5, -1, 0, -1, 0],
  LAPLACE: [-1, -1, -1, -1, 8, -1, -1, -1, -1].map((x) => x / 8), SOBEL: [1, 0, -1, 2, 0, -2, 1, 0, -1], PREWITT: [1, 0, -1, 1, 0, -1, 1, 0, -1], KIRSCH: [5, -3, -2, 5, -3, -2, 5, -3, -2], SHADOW: [1, 2, 1, 0, 1, 0, -1, -2, -1],
};
const EDGES = new Set(['LAPLACE', 'SOBEL', 'PREWITT', 'KIRSCH']);
/** The kernels with what is needed to use them elsewhere. */
export const FILTER_KERNELS = Object.fromEntries(Object.entries(KERNELS).map(([k, weights]) => [k, { weights, edges: EDGES.has(k) }]));
const factorOf = (f, i) => clamp(isPicture(f) ? f.data[i] : f);

function kernelFilter(img, type, f) {
  const { width: w, height: h, data } = img;
  const at = held(img);
  const k = KERNELS[type];
  const edges = EDGES.has(type);
  return make(img, (d) => {
    const near = new Int32Array(9);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      // Rows from below, as the kernels are written.
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) near[j * 3 + i] = at(x + i - 1, y - (j - 1));
      const t = factorOf(f, o);
      for (let c = 0; c < 4; c++) {
        let [a, b] = [0, 0];
        for (let n = 0; n < 9; n++) { const v = data[near[n] + c]; a += v * k[n]; if (edges) b += v * k[(n % 3) * 3 + ((n / 3) | 0)]; }
        const v = edges ? (c === 3 ? data[o + 3] : Math.hypot(a, b)) : a;
        d[o + c] = Math.max(0, data[o + c] + (v - data[o + c]) * t);
      }
    }
  });
}

function despeckle(img, threshold, neighbor, f) {
  const { width: w, height: h, data } = img;
  const at = held(img);
  const CORNER = Math.SQRT1_2;
  const all = 4 + 4 * CORNER;
  return make(img, (d) => {
    const [mean, like, one] = [0, 0, 0].map(() => new Float64Array(4));
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      mean.fill(0); like.fill(0);
      let sum = 0;
      const far = (a) => Math.abs(a[0] - data[o]) > threshold || Math.abs(a[1] - data[o + 1]) > threshold || Math.abs(a[2] - data[o + 2]) > threshold;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        if (!i && !j) continue;
        const k = i && j ? CORNER : 1;
        const q = at(x + i, y + j);
        const c = data.subarray(q, q + 4);
        // A corner counts less, and is compared as such.
        for (let n = 0; n < 4; n++) { one[n] = c[n] * k; mean[n] += one[n]; }
        if (far(one)) { sum += k; for (let n = 0; n < 4; n++) like[n] += one[n]; }
      }
      for (let n = 0; n < 4; n++) mean[n] /= all;
      if (sum && sum / all >= neighbor - 1e-6 && far(mean)) { const t = factorOf(f, o); for (let n = 0; n < 4; n++) d[o + n] = data[o + n] + (like[n] / sum - data[o + n]) * t; } else for (let n = 0; n < 4; n++) d[o + n] = data[o + n];
    }
  });
}

function bilateral(img, guide, size, threshold) {
  const r = Math.ceil(size);
  const { width: w, height: h, data } = img;
  const at = held(img);
  const g = guide.data ?? null;
  return make(img, (d) => {
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      let n = 0; let [a, b, c, e] = [0, 0, 0, 0];
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        const q = at(x + i, y + j);
        if (g && (Math.abs(g[q] - g[o]) + Math.abs(g[q + 1] - g[o + 1]) + Math.abs(g[q + 2] - g[o + 2])) / 3 >= threshold) continue;
        if (!g && threshold <= 0) continue;
        n++; a += data[q]; b += data[q + 1]; c += data[q + 2]; e += data[q + 3];
      }
      if (n) { d[o] = a / n; d[o + 1] = b / n; d[o + 2] = c / n; d[o + 3] = e / n; } else d[o + 3] = 1;
    }
  });
}

function pixelate(img, size) {
  const n = Math.max(1, Math.round(size));
  if (n === 1) return img;
  const { width: w, height: h, data } = img;
  const [cols, rows] = [Math.ceil(w / n), Math.ceil(h / n)];
  const sums = new Float64Array(cols * rows * 5);
  // Tiles start at the lower left.
  const cell = (x, y) => (((h - 1 - y) / n | 0) * cols + (x / n | 0)) * 5;
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { const c = cell(x, y); for (let k = 0; k < 4; k++) sums[c + k] += data[o + k]; sums[c + 4]++; }
  return make(img, (d) => { for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { const c = cell(x, y); for (let k = 0; k < 4; k++) d[o + k] = sums[c + k] / sums[c + 4]; } });
}

function sunBeams(img, source, length) {
  const { width: w, height: h } = img;
  const most = Math.trunc(length * Math.hypot(w, h));
  if (most <= 0) return img;
  const read = sampler(img, 'BILINEAR');
  const [sx, sy] = [source[0], 1 - source[1]];
  return make(img, (d) => {
    const px = new Float64Array(4);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      const [u, v] = [(x + 0.5) / w, (y + 0.5) / h];
      const [du, dv] = [sx - u, sy - v];
      // One sample to a pixel of the way to the source (from the pixel's lower left), no farther than the beams reach.
      const steps = Math.max(1, Math.hypot(du * w + 0.5, dv * h - 0.5));
      const n = Math.min(most, Math.trunc(steps));
      const sum = [0, 0, 0, 0]; let all = 0;
      for (let i = 0; i < n; i++) {
        const k = 1 - i / n;
        const [p, q] = [u + (du / steps) * i, v + (dv / steps) * i];
        if (p < 0 || q < 0 || p > 1 || q > 1) break;
        read(p * w, q * h, px, 0);
        for (let c = 0; c < 4; c++) sum[c] += px[c] * k * k;
        all += k * k;
      }
      for (let c = 0; c < 4; c++) d[o + c] = sum[c] / all;
    }
  });
}

function directional(img, samples, center, rotation, scale, amount, direction) {
  const { width: w, height: h } = img;
  const n = 2 ** Math.max(0, Math.min(12, Math.round(samples)));
  const read = sampler(img, 'BILINEAR');
  const [cx, cy] = [center[0] * w, (1 - center[1]) * h];
  const reach = amount * Math.hypot(w, h);
  // Each step takes the place a little farther along.
  const [tx, ty] = [(-reach * Math.cos(direction)) / n, (-reach * Math.sin(direction)) / n];
  const turn = rotation / n;
  const grow = (scale - 1) / n;
  return make(img, (d) => {
    const px = new Float64Array(4);
    for (let i = 0; i <= n; i++) {
      const [a, s] = [turn * i, 1 / (1 + grow * i)];
      const [co, si] = [Math.cos(a), Math.sin(a)];
      for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
        const [p, q] = [(x + 0.5 - cx) * s - tx * i, (y + 0.5 - cy) * s - ty * i];
        read(cx + p * co - q * si, cy + p * si + q * co, px, 0);
        for (let c = 0; c < 4; c++) d[o + c] += px[c] / (n + 1);
      }
    }
  });
}

const logs = (img) => { const { data } = img; let [sum, most, least, mean] = [0, -Infinity, Infinity, 0]; const c = [0, 0, 0]; for (let i = 0; i < data.length; i += 4) { const l = lumOf(data[i], data[i + 1], data[i + 2]); const g = Math.log(Math.max(l, 1e-5)); sum += g; most = Math.max(most, g); least = Math.min(least, g); mean += l; for (let k = 0; k < 3; k++) c[k] += data[i + k]; } const n = data.length / 4; return { log: sum / n, most, least, mean: mean / n, color: c.map((x) => x / n) }; };

function toneSimple(img, key, offset, gamma) {
  const { log, most } = logs(img);
  const al = key / Math.exp(log);
  let top = -Infinity; const { data } = img;
  for (let i = 0; i < data.length; i += 4) top = Math.max(top, lumOf(data[i], data[i + 1], data[i + 2]));
  const ig = gamma ? 1 / gamma : 0;
  void most;
  return make(img, (d) => { for (let i = 0; i < d.length; i += 4) { for (let k = 0; k < 3; k++) { const v = data[i + k] * al; const dv = v + offset; const x = v / (dv === 0 ? 1 : dv); d[i + k] = ig !== 0 ? Math.max(x, 0) ** ig : x; } d[i + 3] = data[i + 3]; } });
}
function tonePhoto(img, intensity, contrast, adaptation, chromatic) {
  const { data } = img;
  const { log, most, least, mean, color } = logs(img);
  const auto = most > least ? (most - log) / (most - least) : 1;
  const m = contrast > 0 ? contrast : 0.3 + 0.7 * Math.max(auto, 0) ** 1.4;
  const f = Math.exp(-intensity);
  const global = color.map((c) => mean + (c - mean) * chromatic);
  return make(img, (d) => {
    for (let i = 0; i < d.length; i += 4) {
      const l = lumOf(data[i], data[i + 1], data[i + 2]);
      for (let k = 0; k < 3; k++) {
        const c = data[i + k];
        const local = l + (c - l) * chromatic;
        const a = global[k] + (local - global[k]) * adaptation;
        d[i + k] = c / (c + (Math.max(0, f * a)) ** m);
      }
      d[i + 3] = data[i + 3];
    }
  });
}

/** The nearest filled pixel to each one, told from neighbour to neighbour in ever smaller jumps: its index and the square of the way there. */
export function nearest(w, h, filled) {
  const NONE = -1;
  let from = Int32Array.from({ length: w * h }, (_, i) => (filled(i) ? i : NONE));
  const far = (p, x, y) => (p === NONE ? Infinity : (p % w - x) ** 2 + (Math.floor(p / w) - y) ** 2);
  const jump = (step) => {
    const next = new Int32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let [best, least] = [NONE, Infinity];
      // Rows from below, so that of two as near the same one is taken as in the program this follows.
      for (let j = 1; j >= -1; j--) for (let i = -1; i <= 1; i++) {
        const [a, b] = [x + i * step, y + j * step];
        if (a < 0 || b < 0 || a >= w || b >= h) continue;
        const p = from[b * w + a]; const d = far(p, x, y);
        if (d < least) { least = d; best = p; }
      }
      next[y * w + x] = best;
    }
    from = next;
  };
  jump(1);
  for (let step = 2 ** Math.ceil(Math.log2(Math.max(w, h))) / 2; step >= 1; step /= 2) jump(step);
  const dist = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) dist[i] = far(from[i], i % w, Math.floor(i / w));
  return { dist, from };
}

/** A bell's height at step i of n, as the reference reads it from a table of 129. */
export const softly = (i, n) => (i ? Math.exp(-0.5 * (3 * Math.min(1, ((Math.abs(i) + 0.5) / (n + 1)) * 129 / 128 - 0.5 / 128)) ** 2) : 1);

function inpaint(img, size) {
  const most = Math.round(size);
  if (most <= 0) return img;
  const { width: w, height: h, data } = img;
  const solid = (i) => data[i * 4 + 3] === 1;
  // Only the edge of what is there lends its colour.
  const edge = new Uint8Array(w * h);
  let some = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!solid(i)) continue;
    let open = false;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { const [a, b] = [x + k, y + j]; if (a >= 0 && b >= 0 && a < w && b < h && !solid(b * w + a)) open = true; }
    if (open) { edge[i] = 1; some = true; }
  }
  if (!some) return img;
  const { dist, from } = nearest(w, h, (i) => edge[i]);
  // Filled with the nearest edge, then blurred by how far it came from.
  const filledIn = make(img, (d) => { for (let i = 0; i < w * h; i++) { const s = (solid(i) ? i : from[i]) * 4; const o = i * 4; const a = data[o + 3]; for (let c = 0; c < 4; c++) d[o + c] = data[s + c] + (data[o + c] - data[s + c]) * a; d[o + 3] = 1; } });
  const radius = (i) => (solid(i) ? 0 : Math.trunc(Math.min(most, Math.sqrt(dist[i])) * Math.SQRT1_2));
  const pass = (src, dx, dy) => make(img, (d) => {
    const at = held(src);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const n = radius(i);
      let all = 0; const sum = [0, 0, 0, 0];
      for (let k = -n; k <= n; k++) { const weight = softly(k, n); const q = at(x + dx * k, y + dy * k); for (let c = 0; c < 4; c++) sum[c] += src.data[q + c] * weight; all += weight; }
      for (let c = 0; c < 4; c++) d[i * 4 + c] = sum[c] / all;
    }
  });
  const soft = pass(pass(filledIn, 1, 0), 0, 1);
  return make(img, (d) => {
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      if (solid(i)) { for (let c = 0; c < 4; c++) d[o + c] = data[o + c]; continue; }
      if (Math.sqrt(dist[i]) > most) { for (let c = 0; c < 4; c++) d[o + c] = data[o + c]; continue; }
      const a = data[o + 3];
      for (let c = 0; c < 4; c++) d[o + c] = soft.data[o + c] + (data[o + c] - soft.data[o + c]) * a;
      d[o + 3] = 1;
    }
  });
}

/** Sums over any rectangle of a picture's four channels, each read by `of(channel value)`. */
function table(img, of) {
  const { width: w, height: h, data } = img;
  const t = new Float64Array((w + 1) * (h + 1) * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) { const p = ((y + 1) * (w + 1) + x + 1) * 4 + c; t[p] = of(data[(y * w + x) * 4 + c]) + t[p - 4] + t[p - (w + 1) * 4] - t[p - (w + 2) * 4]; }
  return (x0, y0, x1, y1, c) => { const [a, b, e, f] = [Math.max(0, x0), Math.max(0, y0), Math.min(w, x1 + 1), Math.min(h, y1 + 1)]; return e <= a || f <= b ? 0 : t[(f * (w + 1) + e) * 4 + c] - t[(b * (w + 1) + e) * 4 + c] - t[(f * (w + 1) + a) * 4 + c] + t[(b * (w + 1) + a) * 4 + c]; };
}
function paintQuarters(img, sizes) {
  const { width: w, height: h, data } = img;
  const [sum, squares] = [table(img, (x) => x), table(img, (x) => x * x)];
  return make(img, (d) => {
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      const r = Math.max(0, Math.trunc(isPicture(sizes) ? sizes.data[o] : sizes));
      let least = Infinity;
      // The quarters in turn: the calmest one's mean is taken.
      for (const [x0, y0, x1, y1] of [[x - r, y, x, y + r], [x, y, x + r, y + r], [x - r, y - r, x, y], [x, y - r, x + r, y]]) {
        const n = (Math.min(w - 1, x1) - Math.max(0, x0) + 1) * (Math.min(h - 1, y1) - Math.max(0, y0) + 1);
        const m = [0, 1, 2, 3].map((c) => sum(x0, y0, x1, y1, c) / n);
        const spread = [0, 1, 2].reduce((s, c) => s + squares(x0, y0, x1, y1, c) / n - m[c] * m[c], 0);
        if (spread < least) { least = spread; for (let c = 0; c < 4; c++) d[o + c] = m[c]; }
      }
      if (!Number.isFinite(least)) for (let c = 0; c < 4; c++) d[o + c] = data[o + c];
    }
  });
}

export function filterNodes() {
  const node = (bl, en, ko, inputs, outputs, run, extra = {}) => areaNode(en, ko, 'Filter', inputs, outputs, run, { bl, ...extra });
  const FAC = [V('Fac', 1, { rank: 1 }), P('Image', undefined, { rank: 0 })];
  const single = { flat: (main, get) => ({ Image: get.any('Image') }) };
  const withFactor = (run) => (first, get, n) => { const img = get.picture('Image'); return { Image: img ? run(img, get, n) : get.any('Image') }; };
  return {
    CMP_FILTER: node('CompositorNodeFilter', 'Filter', '필터', FAC, IMAGE, withFactor((img, get, n) => kernelFilter(img, n.values?.filter_type ?? 'SOFTEN', get.any('Fac'))), { ...single, main: 'Image', props: { filter_type: 'SOFTEN' }, options: { filter_type: Object.keys(KERNELS) } }),
    CMP_DESPECKLE: node('CompositorNodeDespeckle', 'Despeckle', '얼룩 제거', [...FAC, V('Color Threshold', 0.5), V('Neighbor Threshold', 0.5)], IMAGE, withFactor((img, get) => despeckle(img, get('Color Threshold'), get('Neighbor Threshold'), get.any('Fac'))), { ...single, main: 'Image' }),
    CMP_BILATERAL: node('CompositorNodeBilateralblur', 'Bilateral Blur', '양방향 블러', [P('Image'), P('Determinator'), W('Size'), V('Threshold', 0.1)], IMAGE, (img, get) => ({ Image: bilateral(img, get.any('Determinator'), Math.max(0, get('Size')), get('Threshold')) })),
    CMP_PIXELATE: node('CompositorNodePixelate', 'Pixelate', '픽셀화', [P('Image', [0.8, 0.8, 0.8, 1]), W('Size', 1)], IMAGE, (img, get) => ({ Image: pixelate(img, get('Size')) })),
    CMP_SUN_BEAMS: node('CompositorNodeSunBeams', 'Sun Beams', '빛줄기', [P('Image'), VEC2('Source', [0.5, 0.5, 0]), V('Length', 0.2)], IMAGE, (img, get) => ({ Image: sunBeams(img, get('Source'), get('Length')) })),
    CMP_DIRECTIONAL_BLUR: node('CompositorNodeDBlur', 'Directional Blur', '방향 블러', [P('Image'), W('Samples', 1), VEC2('Center', [0.5, 0.5, 0]), V('Rotation', 0, { angle: true }), V('Scale', 1), V('Translation Amount', 0), V('Translation Direction', 0, { angle: true })], IMAGE,
      (img, get) => ({ Image: directional(img, get('Samples'), get('Center'), get('Rotation'), get('Scale'), get('Translation Amount'), get('Translation Direction')) })),
    CMP_INPAINT: node('CompositorNodeInpaint', 'Inpaint', '빈 곳 채우기', [P('Image'), W('Size')], IMAGE, (img, get) => ({ Image: inpaint(img, get('Size')) })),
    CMP_KUWAHARA: node('CompositorNodeKuwahara', 'Kuwahara', '쿠와하라', [P('Image'), V('Size', 6), W('Uniformity', 4), V('Sharpness', 1), V('Eccentricity', 1)], IMAGE, (img, get, n) => ({ Image: n.values?.variation === 'CLASSIC' ? paintQuarters(img, get.any('Size')) : paintAlong(img, get.any('Size'), get('Uniformity'), get('Sharpness'), get('Eccentricity')) }), {
      props: { variation: 'ANISOTROPIC' }, options: { variation: ['CLASSIC', 'ANISOTROPIC'] }, sockets: (n, all) => (n.values?.variation === 'CLASSIC' ? { inputs: all.inputs.slice(0, 2), outputs: all.outputs } : all),
    }),
    CMP_ANTIALIAS: node('CompositorNodeAntiAliasing', 'Anti-Aliasing', '안티앨리어싱', [P('Image'), V('Threshold', 0.2), V('Contrast Limit', 2), V('Corner Rounding', 0.25)], IMAGE, (img, get) => ({ Image: smooth(img, { threshold: clamp(get('Threshold')) / 2, contrast: Math.max(0, get('Contrast Limit')), rounding: clamp(get('Corner Rounding')) }) })),
    CMP_TONEMAP: areaNode('Tonemap', '톤맵', 'Color', [P('Image'), V('Key', 0.18), V('Balance', 1), V('Gamma', 1), V('Intensity', 0), V('Contrast', 0), V('Light Adaptation', 0), V('Chromatic Adaptation', 0)], IMAGE, (img, get, n) => ({
      Image: n.values?.tonemap_type === 'RH_SIMPLE' ? toneSimple(img, get('Key'), get('Balance'), get('Gamma')) : tonePhoto(img, get('Intensity'), get('Contrast'), get('Light Adaptation'), get('Chromatic Adaptation')),
    }), {
      bl: 'CompositorNodeTonemap', props: { tonemap_type: 'RD_PHOTORECEPTOR' }, options: { tonemap_type: ['RD_PHOTORECEPTOR', 'RH_SIMPLE'] },
      sockets: (n, all) => ({ inputs: n.values?.tonemap_type === 'RH_SIMPLE' ? all.inputs.slice(0, 4) : [all.inputs[0], ...all.inputs.slice(4)], outputs: all.outputs }),
    }),
  };
}
