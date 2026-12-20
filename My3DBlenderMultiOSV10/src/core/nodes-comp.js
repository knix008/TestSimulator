// The compositor's keying, matte, filter, distort and colour nodes. An image is { width, height, data }: linear RGBA floats, top row first.
// Places on an image go from the lower left, 0…1, as in the rest of the program.

const K = ['COMPOSITOR'];
const at = (w, x, y) => (y * w + x) * 4;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const step = (a, b, x) => (b <= a ? Number(x >= b) : clamp((x - a) / (b - a)));
const make = (img, fill) => {
  const out = { width: img.width, height: img.height, data: new Float32Array(img.data.length) };
  fill(out.data);
  return out;
};
/** A picture whose every pixel says one number. */
const grey = (img, read) => make(img, (d) => { for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = read(i, (i / 4) % img.width, Math.floor(i / 4 / img.width)); d[i + 3] = 1; } });
const YCC = (r, g, b) => [0.299 * r + 0.587 * g + 0.114 * b, -0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b];
const YUV = (r, g, b) => [0.299 * r + 0.587 * g + 0.114 * b, -0.147 * r - 0.289 * g + 0.436 * b, 0.615 * r - 0.515 * g - 0.1 * b];

/** Bilinear, transparent outside (or the nearest edge when `hold`). Pixel centres are at whole numbers. */
export function sampleImage(img, x, y, out, hold = false) {
  const { width: w, height: h, data } = img;
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - x0, y - y0];
  out.fill(0);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const k = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
    if (k <= 0) continue;
    let [px, py] = [x0 + i, y0 + j];
    if (hold) { px = clamp(px, 0, w - 1); py = clamp(py, 0, h - 1); } else if (px < 0 || py < 0 || px >= w || py >= h) continue;
    const o = at(w, px, py);
    for (let c = 0; c < 4; c++) out[c] += data[o + c] * k;
  }
  return out;
}
/** Every pixel taken from somewhere else: `from(x, y)` gives the place, or null for nothing. */
const remap = (img, from, hold = false) => make(img, (d) => {
  const px = new Float64Array(4);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const p = from(x, y);
    if (p) { sampleImage(img, p[0], p[1], px, hold); d.set(px, at(img.width, x, y)); }
  }
});

const KERNELS = {
  SOFTEN: [1, 2, 1, 2, 4, 2, 1, 2, 1].map((x) => x / 16), BOX_SHARPEN: [-1, -1, -1, -1, 9, -1, -1, -1, -1], DIAMOND_SHARPEN: [0, -1, 0, -1, 5, -1, 0, -1, 0],
  LAPLACE: [-1, -1, -1, -1, 8, -1, -1, -1, -1].map((x) => x / 8), SOBEL: [1, 0, -1, 2, 0, -2, 1, 0, -1], PREWITT: [1, 0, -1, 1, 0, -1, 1, 0, -1], KIRSCH: [5, -3, -3, 5, 0, -3, 5, -3, -3], SHADOW: [1, 2, 1, 0, 1, 0, -1, -2, -1],
};
const EDGES = new Set(['SOBEL', 'PREWITT', 'KIRSCH']);

function convolve(img, name) {
  const { width: w, height: h, data } = img;
  const k = KERNELS[name];
  return make(img, (d) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = at(w, x, y);
      for (let c = 0; c < 3; c++) {
        let [a, b] = [0, 0];
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const v = data[at(w, clamp(x + i, 0, w - 1), clamp(y + j, 0, h - 1)) + c];
          a += v * k[(j + 1) * 3 + i + 1];
          b += v * k[(i + 1) * 3 + j + 1];
        }
        d[o + c] = EDGES.has(name) ? Math.hypot(a, b) : a;
      }
      d[o + 3] = data[o + 3];
    }
  });
}

/** Grows (or with a negative distance shrinks) what is bright, in a round brush; `soft` fades over the distance instead. */
function dilate(img, distance, soft) {
  const r = Math.min(64, Math.abs(Math.round(distance)));
  if (!r) return img;
  const grow = distance > 0;
  const { width: w, height: h, data } = img;
  const rows = [];
  for (let j = -r; j <= r; j++) rows.push(Math.floor(Math.sqrt(r * r - j * j) + 1e-9));
  return grey(img, (o, x, y) => {
    let best = data[o];
    for (let j = -r; j <= r; j++) {
      const yy = y + j;
      if (yy < 0 || yy >= h) continue;
      for (let i = -rows[j + r]; i <= rows[j + r]; i++) {
        const xx = x + i;
        if (xx < 0 || xx >= w) continue;
        const k = soft ? 1 - Math.hypot(i, j) / (r + 1) : 1;
        const v = data[at(w, xx, yy)];
        best = grow ? Math.max(best, v * k) : Math.min(best, 1 - (1 - v) * k);
      }
    }
    return best;
  });
}

/** Fills transparent places from the edge inwards, up to `steps` pixels. */
function inpaint(img, steps) {
  const { width: w, height: h } = img;
  const out = { width: w, height: h, data: img.data.slice() };
  const d = out.data;
  let edge = [];
  const known = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) known[p] = d[p * 4 + 3] > 0.5 ? 1 : 0;
  const around = (p, fn) => { const [x, y] = [p % w, Math.floor(p / w)]; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if ((i || j) && x + i >= 0 && x + i < w && y + j >= 0 && y + j < h) fn(p + i + j * w, i && j ? Math.SQRT1_2 : 1); };
  for (let p = 0; p < w * h; p++) if (!known[p]) { let near = false; around(p, (q) => { near ||= known[q] === 1; }); if (near) edge.push(p); }
  for (let s = 0; s < steps && edge.length; s++) {
    const made = edge.map((p) => { const c = [0, 0, 0]; let sum = 0; around(p, (q, k) => { if (known[q]) { sum += k; for (let n = 0; n < 3; n++) c[n] += d[q * 4 + n] * k; } }); return c.map((v) => v / sum); });
    edge.forEach((p, i) => { d.set(made[i], p * 4); d[p * 4 + 3] = 1; known[p] = 1; });
    const next = new Set();
    for (const p of edge) around(p, (q) => { if (!known[q]) next.add(q); });
    edge = [...next];
  }
  return out;
}

/** The oriented smoothing that makes a picture look painted: of the four quarters around a pixel, the calmest one's mean. */
function kuwahara(img, size) {
  const r = clamp(Math.round(size), 1, 20);
  const { width: w, height: h, data } = img;
  // Summed tables make every quarter the same work, whatever the size.
  const W = w + 1;
  const sums = Array.from({ length: 4 }, () => new Float64Array(W * (h + 1)));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = at(w, x, y);
    const v = [data[o], data[o + 1], data[o + 2], data[o] ** 2 + data[o + 1] ** 2 + data[o + 2] ** 2];
    const p = (y + 1) * W + x + 1;
    for (let c = 0; c < 4; c++) sums[c][p] = v[c] + sums[c][p - 1] + sums[c][p - W] - sums[c][p - W - 1];
  }
  return make(img, (d) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let least = Infinity;
      const o = at(w, x, y);
      for (const [x0, y0] of [[x - r, y - r], [x, y - r], [x - r, y], [x, y]]) {
        const [a, b, c, e] = [Math.max(0, x0), Math.max(0, y0), Math.min(w, x0 + r + 1), Math.min(h, y0 + r + 1)];
        const n = (c - a) * (e - b);
        const m = sums.map((s) => (s[e * W + c] - s[b * W + c] - s[e * W + a] + s[b * W + a]) / n);
        const spread = m[3] - m[0] ** 2 - m[1] ** 2 - m[2] ** 2;
        if (spread < least) { least = spread; d[o] = m[0]; d[o + 1] = m[1]; d[o + 2] = m[2]; }
      }
      d[o + 3] = data[o + 3];
    }
  });
}

/** Blur along where each pixel is going: `vec` is in pixels, x to the right and y up, from the last frame to the next. */
function vectorBlur(img, vec, samples, shutter) {
  const n = clamp(Math.round(samples), 1, 128);
  const { width: w, height: h } = img;
  return make(img, (d) => {
    const px = new Float64Array(4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = at(w, x, y);
      const [vx, vy] = [vec.data[o] * shutter, -vec.data[o + 1] * shutter];
      if (Math.abs(vx) + Math.abs(vy) < 0.25) { for (let c = 0; c < 4; c++) d[o + c] = img.data[o + c]; continue; }
      for (let i = 0; i < n; i++) { const t = (i + 0.5) / n - 0.5; sampleImage(img, x + vx * t, y + vy * t, px, true); for (let c = 0; c < 4; c++) d[o + c] += px[c] / n; }
    }
  });
}

/** A curve through points, as a colour curve: smooth, and level past its ends. */
export function curveAt(points, x) {
  const p = [...points].sort((a, b) => a[0] - b[0]);
  if (x <= p[0][0]) return p[0][1];
  if (x >= p.at(-1)[0]) return p.at(-1)[1];
  const i = p.findIndex((q) => q[0] > x) - 1;
  const [a, b] = [p[i], p[i + 1]];
  const slope = (q, r) => (r[1] - q[1]) / Math.max(1e-9, r[0] - q[0]);
  const s = slope(a, b);
  // Monotone tangents, so a curve never swings past its points.
  const tan = (u, v) => (u * v <= 0 ? 0 : (2 * u * v) / (u + v));
  const [m0, m1] = [i > 0 ? tan(slope(p[i - 1], a), s) : s, i + 2 < p.length ? tan(s, slope(b, p[i + 2])) : s];
  const w = b[0] - a[0];
  const t = (x - a[0]) / w;
  return a[1] * (1 + 2 * t) * (1 - t) ** 2 + m0 * w * t * (1 - t) ** 2 + b[1] * t * t * (3 - 2 * t) + m1 * w * t * t * (t - 1);
}
export const parseCurve = (text) => { const p = [...String(text ?? '').matchAll(/(-?[\d.]+)\s*,\s*(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]); return p.length ? p : [[0, 0], [1, 1]]; };

export function compositorNodes({ V, C, I, emptyImage, mapImage, blurImage, rgbToHsv, hsvToRgb }) {
  const image = (input) => input('Image') ?? emptyImage();
  const node = (en, ko, cat, inputs, run, extra = {}) => ({ en, ko, cat, kinds: K, inputs, outputs: [I('Image')], run, ...extra });
  const matteOut = { outputs: [I('Image'), I('Matte')] };
  /** A keyer: how much of each pixel stays, 0…1. The image comes out with it as its alpha, its colours multiplied by it. */
  const keyer = (en, ko, inputs, build, extra = {}) => node(en, ko, 'Matte', [I('Image'), ...inputs], (input, n, ctx) => {
    const img = image(input);
    const keep = build(input, n, img, ctx);
    const matte = grey(img, (i, x, y) => clamp(keep(i, x, y)));
    return { Matte: matte, Image: make(img, (d) => { for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 4; c++) d[i + c] = img.data[i + c] * matte.data[i]; }) };
  }, { ...matteOut, ...extra });
  const spillOf = (img, channel, limit, ratio, amount) => {
    const k = { R: 0, G: 1, B: 2 }[channel] ?? 1;
    const [p, q] = [(k + 1) % 3, (k + 2) % 3];
    return mapImage(img, (c) => { const most = limit === 'AVERAGE' ? (c[p] + c[q]) / 2 : Math.max(c[p], c[q]); const over = Math.max(0, c[k] - most * ratio) * amount; const out = [...c]; out[k] -= over; return out; });
  };
  /** A shape given by its centre, size and turn; how the mask it draws joins the one coming in. */
  const shapeMask = (en, ko, inside) => ({
    en, ko, cat: 'Matte', kinds: K, inputs: [I('Mask'), V('Value', 1), V('X', 0.5), V('Y', 0.5), V('Width', 0.4), V('Height', 0.2), V('Angle', 0)], outputs: [I('Mask')], props: { operation: 'ADD' }, options: { operation: ['ADD', 'SUBTRACT', 'MULTIPLY', 'NOT'] },
    run: (input, n, ctx) => {
      const base = input('Mask') ?? ctx.render ?? emptyImage();
      const had = Boolean(input('Mask'));
      const [v, cx, cy, w, h, a] = ['Value', 'X', 'Y', 'Width', 'Height', 'Angle'].map((k) => input(k));
      const [cos, sin] = [Math.cos(a), Math.sin(a)];
      const op = n.values?.operation ?? 'ADD';
      return { Mask: grey(base, (i, x, y) => {
        const [dx, dy] = [(x + 0.5) / base.width - cx, ((base.height - y - 0.5) / base.height - cy) * (base.height / base.width)];
        const on = inside((dx * cos + dy * sin) / (w / 2), (-dx * sin + dy * cos) / (h / 2));
        const was = had ? base.data[i] : 0;
        if (op === 'SUBTRACT') return on ? Math.max(0, was - v) : was;
        if (op === 'MULTIPLY') return on ? was * v : 0;
        if (op === 'NOT') return on ? (was > 0 ? 0 : v) : was;
        return on ? Math.max(was, v) : was;
      }) };
    },
  });

  return {
    // ─────────────── keying
    CMP_KEYING: {
      en: 'Keying', ko: '키잉', cat: 'Matte', kinds: K, inputs: [I('Image'), C('Key Color', [0.05, 0.8, 0.1]), V('Pre Blur', 0), V('Screen Balance', 0.5), V('Despill Factor', 1), V('Despill Balance', 0.5), V('Clip Black', 0), V('Clip White', 1), V('Dilate', 0), V('Post Blur', 0), I('Garbage Matte'), I('Core Matte')], outputs: [I('Image'), I('Matte')],
      // How far the screen's own channel stands above the other two, against how far it does in the key colour.
      run: (input) => {
        const img = image(input);
        const key = input('Key Color');
        const k = key.indexOf(Math.max(...key));
        const [p, q] = [(k + 1) % 3, (k + 2) % 3];
        const [lo, hi] = [key[p] < key[q] ? p : q, key[p] < key[q] ? q : p];
        const b = input('Screen Balance');
        const sat = (c) => c[k] - (b * Math.min(c[lo], c[hi]) + (1 - b) * Math.max(c[lo], c[hi]));
        const full = Math.max(1e-6, sat(key));
        const source = input('Pre Blur') > 0 ? blurImage(img, input('Pre Blur')) : img;
        const [black, white] = [input('Clip Black'), input('Clip White')];
        let matte = grey(img, (i) => step(black, white, 1 - Math.max(0, sat([source.data[i], source.data[i + 1], source.data[i + 2]])) / full));
        matte = dilate(matte, input('Dilate'), false);
        if (input('Post Blur') > 0) matte = blurImage(matte, input('Post Blur'));
        const [garbage, core] = [input('Garbage Matte'), input('Core Matte')];
        matte = grey(img, (i) => Math.max(clamp(matte.data[i]) * (1 - (garbage?.data[i] ?? 0)), core?.data[i] ?? 0));
        const [amount, db] = [input('Despill Factor'), input('Despill Balance')];
        return { Matte: matte, Image: make(img, (d) => {
          for (let i = 0; i < d.length; i += 4) {
            const c = [img.data[i], img.data[i + 1], img.data[i + 2]];
            c[k] -= Math.max(0, c[k] - (db * Math.min(c[p], c[q]) + (1 - db) * Math.max(c[p], c[q]))) * amount;
            for (let n = 0; n < 3; n++) d[i + n] = c[n] * matte.data[i];
            d[i + 3] = img.data[i + 3] * matte.data[i];
          }
        }) };
      },
    },
    CMP_CHROMA_KEY: keyer('Chroma Key', '크로마 키', [C('Key Color', [0, 1, 0]), V('Acceptance', 0.524), V('Cutoff', 0.175), V('Falloff', 1)], (input, n, img) => {
      // In the plane of colour differences, turned so that the key lies along x: a wedge around it is the screen.
      const key = YCC(...input('Key Color'));
      const a = Math.atan2(key[2], key[1]);
      const [cos, sin] = [Math.cos(a), Math.sin(a)];
      const length = Math.max(1e-6, Math.hypot(key[1], key[2]));
      const [accept, cutoff, falloff] = [Math.max(1e-6, Math.tan(Math.min(1.55, input('Acceptance') / 2))), input('Cutoff') / 2, input('Falloff')];
      return (i) => {
        const [, u, v] = YCC(img.data[i], img.data[i + 1], img.data[i + 2]);
        const [x, y] = [u * cos + v * sin, v * cos - u * sin];
        const over = x - Math.abs(y) / accept;
        if (over <= 0) return 1;
        return Math.atan2(Math.abs(y), x) < cutoff ? 0 : 1 - (over / length) * falloff;
      };
    }),
    CMP_COLOR_KEY: keyer('Color Key', '색상 키', [C('Key Color', [0, 1, 0]), V('Hue', 0.01), V('Saturation', 0.1), V('Value', 0.1)], (input, n, img) => {
      const key = rgbToHsv(input('Key Color'));
      const [h, s, v] = [input('Hue'), input('Saturation'), input('Value')];
      return (i) => { const c = rgbToHsv([img.data[i], img.data[i + 1], img.data[i + 2]].map((x) => Math.max(0, x))); const dh = Math.abs(c[0] - key[0]); return Math.min(dh, 1 - dh) <= h && Math.abs(c[1] - key[1]) <= s && Math.abs(c[2] - key[2]) <= v ? 0 : 1; };
    }),
    CMP_DIFFERENCE_KEY: keyer('Difference Key', '차이 키', [I('Key Image'), V('Tolerance', 0.1), V('Falloff', 0.1)], (input, n, img) => {
      const other = input('Key Image');
      const [t, f] = [input('Tolerance'), input('Falloff')];
      if (other?.data.length !== img.data.length) return () => 1;
      return (i) => step(t, t + f, (Math.abs(img.data[i] - other.data[i]) + Math.abs(img.data[i + 1] - other.data[i + 1]) + Math.abs(img.data[i + 2] - other.data[i + 2])) / 3);
    }),
    CMP_DISTANCE_KEY: keyer('Distance Key', '거리 키', [C('Key Color', [0, 1, 0]), V('Tolerance', 0.1), V('Falloff', 0.1)], (input, n, img) => {
      const space = n.values?.space === 'YCC' ? (r, g, b) => YCC(r, g, b).slice(1) : (...c) => c;
      const key = space(...input('Key Color'));
      const [t, f] = [input('Tolerance'), input('Falloff')];
      return (i) => step(t, t + f, Math.hypot(...space(img.data[i], img.data[i + 1], img.data[i + 2]).map((x, k) => x - key[k])));
    }, { props: { space: 'RGB' }, options: { space: ['RGB', 'YCC'] } }),
    CMP_LUMA_KEY: keyer('Luminance Key', '휘도 키', [V('Limit Low', 0), V('Limit High', 1)], (input, n, img) => { const [a, b] = [input('Limit Low'), input('Limit High')]; return (i) => step(a, b, YUV(img.data[i], img.data[i + 1], img.data[i + 2])[0]); }),
    CMP_CHANNEL_KEY: keyer('Channel Key', '채널 키', [V('Limit Low', 0), V('Limit High', 1)], (input, n, img) => {
      const { channel = 'G', limit = 'MAX' } = n.values ?? {};
      const k = { R: 0, G: 1, B: 2 }[channel] ?? 1;
      const [p, q] = [(k + 1) % 3, (k + 2) % 3];
      const [a, b] = [input('Limit Low'), input('Limit High')];
      return (i) => { const c = [img.data[i], img.data[i + 1], img.data[i + 2]]; const over = c[k] - (limit === 'MAX' ? Math.max(c[p], c[q]) : c[p]); return 1 - step(a, b, over); };
    }, { props: { channel: 'G', limit: 'MAX' }, options: { channel: ['R', 'G', 'B'], limit: ['MAX', 'SINGLE'] } }),
    CMP_COLOR_SPILL: node('Color Spill', '색 번짐 제거', 'Matte', [I('Image'), V('Fac', 1), V('Ratio', 1)], (input, n) => ({ Image: spillOf(image(input), n.values?.channel, n.values?.limit, input('Ratio'), input('Fac')) }), { props: { channel: 'G', limit: 'MAX' }, options: { channel: ['R', 'G', 'B'], limit: ['MAX', 'AVERAGE'] } }),
    // ─────────────── mattes
    CMP_BOX_MASK: shapeMask('Box Mask', '상자 마스크', (x, y) => Math.abs(x) <= 1 && Math.abs(y) <= 1),
    CMP_ELLIPSE_MASK: shapeMask('Ellipse Mask', '타원 마스크', (x, y) => x * x + y * y <= 1),
    CMP_DILATE: { en: 'Dilate/Erode', ko: '팽창/침식', cat: 'Matte', kinds: K, inputs: [I('Mask'), V('Distance', 2)], outputs: [I('Mask')], props: { mode: 'STEP' }, options: { mode: ['STEP', 'DISTANCE'] }, run: (input, n) => ({ Mask: dilate(input('Mask') ?? emptyImage(), input('Distance'), n.values?.mode === 'DISTANCE') }) },
    CMP_DOUBLE_EDGE: {
      en: 'Double Edge Mask', ko: '이중 가장자리 마스크', cat: 'Matte', kinds: K, inputs: [I('Inner Mask'), I('Outer Mask')], outputs: [I('Mask')],
      // From the edge of the outer shape (0) to that of the inner one (1), by how near each is.
      run: (input) => {
        const [inner, outer] = [input('Inner Mask') ?? emptyImage(), input('Outer Mask') ?? emptyImage()];
        if (inner.data.length !== outer.data.length) return { Mask: inner };
        const far = (img, on) => {
          const { width: w, height: h } = img;
          const d = new Float32Array(w * h).fill(1e9);
          for (let p = 0; p < w * h; p++) if ((img.data[p * 4] > 0.5) === on) d[p] = 0;
          const pass = (p, q, k) => { if (d[q] + k < d[p]) d[p] = d[q] + k; };
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = y * w + x; if (x) pass(p, p - 1, 1); if (y) { pass(p, p - w, 1); if (x) pass(p, p - w - 1, Math.SQRT2); if (x < w - 1) pass(p, p - w + 1, Math.SQRT2); } }
          for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const p = y * w + x; if (x < w - 1) pass(p, p + 1, 1); if (y < h - 1) { pass(p, p + w, 1); if (x < w - 1) pass(p, p + w + 1, Math.SQRT2); if (x) pass(p, p + w - 1, Math.SQRT2); } }
          return d;
        };
        const [toInner, toOutside] = [far(inner, true), far(outer, false)];
        return { Mask: grey(inner, (i) => { const p = i / 4; return toInner[p] === 0 ? 1 : toOutside[p] === 0 ? 0 : toOutside[p] / (toOutside[p] + toInner[p]); }) };
      },
    },
    CMP_ID_MASK: { en: 'ID Mask', ko: 'ID 마스크', cat: 'Converter', kinds: K, inputs: [I('ID value'), V('Index', 1)], outputs: [I('Alpha')], run: (input) => { const img = input('ID value') ?? emptyImage(); const id = Math.round(input('Index')); return { Alpha: grey(img, (i) => Number(Math.round(img.data[i]) === id)) }; } },
    // ─────────────── filters
    CMP_FILTER: node('Filter', '필터', 'Filter', [I('Image'), V('Fac', 1)], (input, n) => { const img = image(input); const f = convolve(img, KERNELS[n.values?.type] ? n.values.type : 'SOFTEN'); const k = clamp(input('Fac')); return { Image: mapImage(img, (p, i) => p.map((x, c) => x + (f.data[i + c] - x) * k)) }; }, { props: { type: 'SOFTEN' }, options: { type: Object.keys(KERNELS) } }),
    CMP_BILATERAL: node('Bilateral Blur', '양방향 블러', 'Filter', [I('Image'), I('Determinator'), V('Size', 5), V('Threshold', 0.1)], (input) => {
      const img = image(input);
      const { width: w, height: h, data } = img;
      const by = input('Determinator')?.data.length === data.length ? input('Determinator').data : data;
      const r = clamp(Math.round(input('Size')), 0, 24);
      const s = 2 * Math.max(1e-3, input('Threshold')) ** 2;
      return { Image: make(img, (d) => {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const o = at(w, x, y);
          let total = 0;
          for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) {
            const q = at(w, i, j);
            const k = Math.exp(-((by[q] - by[o]) ** 2 + (by[q + 1] - by[o + 1]) ** 2 + (by[q + 2] - by[o + 2]) ** 2) / s - ((i - x) ** 2 + (j - y) ** 2) / (0.5 * (r + 1) ** 2));
            total += k;
            for (let c = 0; c < 4; c++) d[o + c] += data[q + c] * k;
          }
          for (let c = 0; c < 4; c++) d[o + c] /= total;
        }
      }) };
    }),
    CMP_DIRECTIONAL_BLUR: node('Directional Blur', '방향 블러', 'Filter', [I('Image'), V('Distance', 0.05), V('Angle', 0), V('Spin', 0), V('Zoom', 0), V('X', 0.5), V('Y', 0.5)], (input) => {
      const img = image(input);
      const { width: w, height: h } = img;
      const size = Math.hypot(w, h);
      const [dx, dy] = [Math.cos(input('Angle')) * input('Distance') * size, -Math.sin(input('Angle')) * input('Distance') * size];
      const [spin, zoom, cx, cy] = [input('Spin'), input('Zoom'), input('X') * w, (1 - input('Y')) * h];
      const n = clamp(Math.ceil(Math.abs(input('Distance')) * size + (Math.abs(spin) + Math.abs(zoom)) * size * 0.5), 1, 64);
      return { Image: make(img, (d) => {
        const px = new Float64Array(4);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const o = at(w, x, y);
          for (let i = 0; i < n; i++) {
            const t = n === 1 ? 0 : i / (n - 1);
            const [c, s, z] = [Math.cos(spin * t), Math.sin(spin * t), 1 + zoom * t];
            const [u, v] = [(x - cx) / z, (y - cy) / z];
            sampleImage(img, cx + u * c - v * s - dx * t, cy + u * s + v * c - dy * t, px, true);
            for (let k = 0; k < 4; k++) d[o + k] += px[k] / n;
          }
        }
      }) };
    }),
    CMP_VECTOR_BLUR: node('Vector Blur', '벡터 블러', 'Filter', [I('Image'), I('Speed'), V('Samples', 32), V('Shutter', 0.5)], (input) => { const [img, vec] = [image(input), input('Speed')]; return { Image: vec?.data.length === img.data.length ? vectorBlur(img, vec, input('Samples'), input('Shutter')) : img }; }),
    CMP_BOKEH_BLUR: node('Bokeh Blur', '보케 블러', 'Filter', [I('Image'), V('Size', 6), V('Blades', 0), V('Angle', 0), I('Mask')], (input) => {
      const img = image(input);
      const { width: w, height: h, data } = img;
      const r = clamp(input('Size'), 0, 40);
      const blades = Math.round(input('Blades'));
      const turn = input('Angle');
      const spots = [];
      for (let j = -Math.ceil(r); j <= r; j++) for (let i = -Math.ceil(r); i <= r; i++) {
        let reach = r;
        if (blades >= 3) { const a = (2 * Math.PI) / blades; const t = ((((Math.atan2(j, i) - turn) % a) + a) % a) - a / 2; reach = (r * Math.cos(a / 2)) / Math.cos(t); }
        if (Math.hypot(i, j) <= reach + 1e-6) spots.push([i, j]);
      }
      const mask = input('Mask')?.data.length === data.length ? input('Mask').data : null;
      return { Image: make(img, (d) => {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const o = at(w, x, y);
          const k = mask ? clamp(mask[o]) : 1;
          for (const [i, j] of spots) { const q = at(w, clamp(x + i, 0, w - 1), clamp(y + j, 0, h - 1)); for (let c = 0; c < 4; c++) d[o + c] += data[q + c]; }
          for (let c = 0; c < 4; c++) d[o + c] = data[o + c] + (d[o + c] / spots.length - data[o + c]) * k;
        }
      }) };
    }),
    CMP_PIXELATE: node('Pixelate', '픽셀화', 'Filter', [I('Image'), V('Size', 8)], (input) => {
      const img = image(input);
      const { width: w, height: h, data } = img;
      const s = Math.max(1, Math.round(input('Size')));
      return { Image: make(img, (d) => {
        for (let y = 0; y < h; y += s) for (let x = 0; x < w; x += s) {
          const [x1, y1] = [Math.min(w, x + s), Math.min(h, y + s)];
          const sum = [0, 0, 0, 0];
          for (let j = y; j < y1; j++) for (let i = x; i < x1; i++) for (let c = 0; c < 4; c++) sum[c] += data[at(w, i, j) + c];
          for (let j = y; j < y1; j++) for (let i = x; i < x1; i++) for (let c = 0; c < 4; c++) d[at(w, i, j) + c] = sum[c] / ((x1 - x) * (y1 - y));
        }
      }) };
    }),
    CMP_SUN_BEAMS: node('Sun Beams', '햇살', 'Filter', [I('Image'), V('X', 0.5), V('Y', 0.5), V('Length', 0.3)], (input) => {
      const img = image(input);
      const { width: w, height: h } = img;
      const [sx, sy, reach] = [input('X') * w, (1 - input('Y')) * h, input('Length') * Math.hypot(w, h)];
      return { Image: make(img, (d) => {
        const px = new Float64Array(4);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const [dx, dy] = [sx - x, sy - y];
          const far = Math.hypot(dx, dy);
          const len = Math.min(far, reach);
          const n = Math.max(1, Math.ceil(len));
          let total = 0;
          const o = at(w, x, y);
          for (let i = 0; i < n; i++) {
            const t = i / n;
            const k = (1 - t) ** 2;
            sampleImage(img, x + (dx / (far || 1)) * len * t, y + (dy / (far || 1)) * len * t, px, true);
            total += k;
            for (let c = 0; c < 4; c++) d[o + c] += px[c] * k;
          }
          for (let c = 0; c < 4; c++) d[o + c] /= total;
        }
      }) };
    }),
    CMP_DESPECKLE: node('Despeckle', '잡티 제거', 'Filter', [I('Image'), V('Threshold', 0.5), V('Neighbor', 0.5)], (input) => {
      const img = image(input);
      const { width: w, height: h, data } = img;
      const [limit, share] = [input('Threshold'), input('Neighbor')];
      return { Image: mapImage(img, (p, o) => {
        const [x, y] = [(o / 4) % w, Math.floor(o / 4 / w)];
        const mean = [0, 0, 0];
        let [odd, n] = [0, 0];
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          if ((!i && !j) || x + i < 0 || y + j < 0 || x + i >= w || y + j >= h) continue;
          const q = at(w, x + i, y + j);
          n++;
          if (Math.max(Math.abs(data[q] - p[0]), Math.abs(data[q + 1] - p[1]), Math.abs(data[q + 2] - p[2])) > limit) odd++;
          for (let c = 0; c < 3; c++) mean[c] += data[q + c];
        }
        return odd / n > share ? mean.map((v) => v / n) : p;
      }) };
    }),
    CMP_INPAINT: node('Inpaint', '빈 곳 채우기', 'Filter', [I('Image'), V('Distance', 8)], (input) => ({ Image: inpaint(image(input), clamp(Math.round(input('Distance')), 0, 4096)) })),
    CMP_KUWAHARA: node('Kuwahara', '유화 (쿠와하라)', 'Filter', [I('Image'), V('Size', 4)], (input) => ({ Image: kuwahara(image(input), input('Size')) })),
    CMP_ANTIALIAS: node('Anti-Aliasing', '계단 완화', 'Filter', [I('Image'), V('Threshold', 0.1)], (input) => {
      // Where brightness jumps, the pixel takes some of its neighbours along the edge.
      const img = image(input);
      const { width: w, height: h, data } = img;
      const light = (x, y) => { const o = at(w, clamp(x, 0, w - 1), clamp(y, 0, h - 1)); return 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]; };
      return { Image: make(img, (d) => {
        const px = new Float64Array(4);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const o = at(w, x, y);
          const around = [light(x - 1, y - 1), light(x + 1, y - 1), light(x - 1, y + 1), light(x + 1, y + 1), light(x, y)];
          const [lo, hi] = [Math.min(...around), Math.max(...around)];
          if (hi - lo < input('Threshold')) { for (let c = 0; c < 4; c++) d[o + c] = data[o + c]; continue; }
          let [dx, dy] = [-(around[0] + around[1] - around[2] - around[3]), around[0] + around[2] - around[1] - around[3]];
          const k = 1 / (Math.min(Math.abs(dx), Math.abs(dy)) + Math.max((around[0] + around[1] + around[2] + around[3]) * 0.03125, 1 / 128));
          [dx, dy] = [clamp(dx * k, -8, 8), clamp(dy * k, -8, 8)];
          for (const t of [-1 / 6, 1 / 6]) { sampleImage(img, x + dx * t, y + dy * t, px, true); for (let c = 0; c < 4; c++) d[o + c] += px[c] / 2; }
        }
      }) };
    }),
    // ─────────────── moving pixels
    CMP_DISPLACE: node('Displace', '변위', 'Transform', [I('Image'), I('Vector'), V('X Scale', 1), V('Y Scale', 1)], (input) => { const [img, v] = [image(input), input('Vector')]; const [sx, sy] = [input('X Scale'), input('Y Scale')]; return { Image: v?.data.length === img.data.length ? remap(img, (x, y) => { const o = at(img.width, x, y); return [x - v.data[o] * sx, y + v.data[o + 1] * sy]; }) : img }; }),
    CMP_MAP_UV: node('Map UV', 'UV 매핑', 'Transform', [I('Image'), I('UV')], (input) => {
      const [img, uv] = [image(input), input('UV')];
      if (!uv) return { Image: img };
      return { Image: make(uv, (d) => { const px = new Float64Array(4); for (let i = 0; i < d.length; i += 4) if (uv.data[i] || uv.data[i + 1]) d.set(sampleImage(img, uv.data[i] * img.width - 0.5, (1 - uv.data[i + 1]) * img.height - 0.5, px), i); }) };
    }),
    CMP_CORNER_PIN: {
      en: 'Corner Pin', ko: '네 모서리 고정', cat: 'Transform', kinds: K, outputs: [I('Image'), I('Plane')],
      inputs: [I('Image'), V('Upper Left X', 0), V('Upper Left Y', 1), V('Upper Right X', 1), V('Upper Right Y', 1), V('Lower Left X', 0), V('Lower Left Y', 0), V('Lower Right X', 1), V('Lower Right Y', 0)],
      run: (input) => {
        const img = image(input);
        const { width: w, height: h } = img;
        const p = ['Lower Left', 'Lower Right', 'Upper Right', 'Upper Left'].map((k) => [input(`${k} X`), input(`${k} Y`)]);
        // The projective map from the unit square to the four corners, and back.
        const [x0, y0, x1, y1, x2, y2, x3, y3] = p.flat();
        const [sx, sy] = [x0 - x1 + x2 - x3, y0 - y1 + y2 - y3];
        const [a1, a2, b1, b2] = [x1 - x2, x3 - x2, y1 - y2, y3 - y2];
        const den = a1 * b2 - a2 * b1;
        if (Math.abs(den) < 1e-12) return { Image: img, Plane: img };
        const [g, k] = [(sx * b2 - a2 * sy) / den, (a1 * sy - sx * b1) / den];
        const m = [x1 - x0 + g * x1, x3 - x0 + k * x3, x0, y1 - y0 + g * y1, y3 - y0 + k * y3, y0, g, k, 1];
        const inv = [m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4], m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5], m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3]];
        const place = (x, y) => { const [u, v] = [(x + 0.5) / w, 1 - (y + 0.5) / h]; const q = inv[6] * u + inv[7] * v + inv[8]; const s = (inv[0] * u + inv[1] * v + inv[2]) / q; const t = (inv[3] * u + inv[4] * v + inv[5]) / q; return s >= -1e-9 && s <= 1 + 1e-9 && t >= -1e-9 && t <= 1 + 1e-9 ? [s * w - 0.5, (1 - t) * h - 0.5] : null; };
        return { Image: remap(img, place, true), Plane: grey(img, (i, x, y) => Number(Boolean(place(x, y)))) };
      },
    },
    // ─────────────── colour
    CMP_EXPOSURE: node('Exposure', '노출', 'Color', [I('Image'), V('Exposure', 0)], (input) => { const k = 2 ** input('Exposure'); return { Image: mapImage(image(input), (p) => p.map((x) => x * k)) }; }),
    CMP_POSTERIZE: node('Posterize', '포스터화', 'Color', [I('Image'), V('Steps', 8)], (input) => { const s = clamp(input('Steps'), 2, 1024); return { Image: mapImage(image(input), (p) => p.map((x) => Math.floor(x * s) / s)) }; }),
    CMP_CURVES: node('RGB Curves', 'RGB 커브', 'Color', [I('Image'), V('Fac', 1)], (input, n) => {
      const [all, ...rgb] = ['curve', 'curveR', 'curveG', 'curveB'].map((k) => parseCurve(n.values?.[k]));
      const k = input('Fac');
      return { Image: mapImage(image(input), (p) => p.map((x, c) => x + (curveAt(all, curveAt(rgb[c], x)) - x) * k)) };
    }, { props: { curve: '0,0 1,1', curveR: '0,0 1,1', curveG: '0,0 1,1', curveB: '0,0 1,1' } }),
    CMP_COLOR_CORRECTION: node('Color Correction', '색 보정', 'Color', [I('Image'), V('Saturation', 1), V('Contrast', 1), V('Gamma', 1), V('Gain', 1), V('Lift', 0), V('Shadows', 1), V('Midtones', 1), V('Highlights', 1)], (input) => {
      const [sat, con, gam, gain, lift, sh, mid, hi] = ['Saturation', 'Contrast', 'Gamma', 'Gain', 'Lift', 'Shadows', 'Midtones', 'Highlights'].map((k) => input(k));
      return { Image: mapImage(image(input), (p) => {
        const l = 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
        const [s, h] = [1 - step(0.1, 0.3, l), step(0.6, 0.8, l)];
        const zone = s * sh + h * hi + (1 - s - h) * mid;
        return p.map((x) => Math.max(0, ((l + (x - l) * sat - 0.5) * con + 0.5) * gain * zone + lift) ** (1 / Math.max(1e-3, gam)));
      }) };
    }),
    CMP_RGB_TO_BW: node('RGB to BW', '흑백으로', 'Converter', [I('Image')], (input) => { const img = image(input); return { Val: grey(img, (i) => 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]) }; }, { outputs: [I('Val')] }),
    CMP_SEPARATE_HSV: node('Separate HSV', 'HSV 분리', 'Converter', [I('Image')], (input) => { const img = image(input); const part = (k) => grey(img, (i) => rgbToHsv([img.data[i], img.data[i + 1], img.data[i + 2]].map((x) => Math.max(0, x)))[k]); return { H: part(0), S: part(1), V: part(2) }; }, { outputs: [I('H'), I('S'), I('V')] }),
    CMP_COMBINE_HSV: node('Combine HSV', 'HSV 결합', 'Converter', [I('H'), I('S'), I('V')], (input) => { const [h, s, v] = [input('H'), input('S'), input('V')]; const first = h ?? s ?? v; return { Image: first ? make(first, (d) => { for (let i = 0; i < d.length; i += 4) { d.set(hsvToRgb([h?.data[i] ?? 0, s?.data[i] ?? 0, v?.data[i] ?? 0]), i); d[i + 3] = 1; } }) : emptyImage() }; }),
    CMP_NORMALIZE: node('Normalize', '정규화', 'Converter', [I('Value')], (input) => {
      const img = input('Value') ?? emptyImage();
      let [lo, hi] = [Infinity, -Infinity];
      // What is infinitely far (no surface) does not stretch the range.
      for (let i = 0; i < img.data.length; i += 4) { const x = img.data[i]; if (Math.abs(x) < 1e9) { lo = Math.min(lo, x); hi = Math.max(hi, x); } }
      return { Value: grey(img, (i) => clamp((img.data[i] - lo) / Math.max(1e-12, hi - lo))) };
    }, { outputs: [I('Value')] }),
    CMP_MAP_VALUE: node('Map Value', '값 매핑', 'Converter', [I('Value'), V('Offset', 0), V('Size', 1), V('Min', 0), V('Max', 1)], (input) => { const img = input('Value') ?? emptyImage(); const [o, s, a, b] = [input('Offset'), input('Size'), input('Min'), input('Max')]; return { Value: grey(img, (i) => clamp((img.data[i] + o) * s, a, b)) }; }, { outputs: [I('Value')] }),
    CMP_ALPHA_CONVERT: node('Alpha Convert', '알파 변환', 'Converter', [I('Image')], (input, n) => { const back = n.values?.mode === 'STRAIGHT'; const img = image(input); return { Image: mapImage(img, (p, i) => { const a = img.data[i + 3]; return p.map((x) => (back ? (a > 1e-6 ? x / a : 0) : x * a)); }) }; }, { props: { mode: 'PREMULTIPLY' }, options: { mode: ['PREMULTIPLY', 'STRAIGHT'] } }),
    CMP_SWITCH: { en: 'Switch', ko: '스위치', cat: 'Converter', kinds: K, inputs: [V('Check', 0), I('Off'), I('On')], outputs: [I('Image')], run: (input) => ({ Image: input(input('Check') > 0.5 ? 'On' : 'Off') ?? emptyImage() }) },
  };
}
