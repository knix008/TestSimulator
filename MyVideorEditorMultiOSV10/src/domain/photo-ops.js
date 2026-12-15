// Working on a photo's pixels. Pure: every function takes { data, width, height } (RGBA, as ImageData)
// and answers a new one of the same shape; masks are Uint8ClampedArrays with one value (0 … 255) for
// each pixel. The photo editor runs them in a worker (media/photo-worker.js).

const clone = (img) => ({ data: new Uint8ClampedArray(img.data), width: img.width, height: img.height });
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

/** The brightness of every pixel, 0 … 255. */
export function grey(img) {
  const out = new Float32Array(img.width * img.height);
  for (let p = 0, i = 0; p < out.length; p += 1, i += 4) out[p] = luma(img.data, i);
  return out;
}

/** The mean over a square of 2·r + 1, in one pass for rows and one for columns. */
export function boxBlur(src, w, h, r) {
  if (r < 1) return Float32Array.from(src);
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = 0;
    let n = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x += 1) { sum += src[row + x]; n += 1; }
    for (let x = 0; x < w; x += 1) {
      tmp[row + x] = sum / n;
      if (x + r + 1 < w) { sum += src[row + x + r + 1]; n += 1; }
      if (x - r >= 0) { sum -= src[row + x - r]; n -= 1; }
    }
  }
  const sums = new Float64Array(w);
  let n = 0;
  for (let y = 0; y <= Math.min(r, h - 1); y += 1) { n += 1; for (let x = 0; x < w; x += 1) sums[x] += tmp[y * w + x]; }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) out[y * w + x] = sums[x] / n;
    if (y + r + 1 < h) { n += 1; for (let x = 0; x < w; x += 1) sums[x] += tmp[(y + r + 1) * w + x]; }
    if (y - r >= 0) { n -= 1; for (let x = 0; x < w; x += 1) sums[x] -= tmp[(y - r) * w + x]; }
  }
  return out;
}

/** Nearly a Gaussian blur: three box blurs. */
export const softBlur = (src, w, h, sigma) => { const r = Math.max(1, Math.round(sigma * 1.2)); return boxBlur(boxBlur(boxBlur(src, w, h, r), w, h, Math.max(1, r - 1)), w, h, Math.max(1, r - 1)); };

/** Smooths `src` but keeps its edges (guided by itself): flat parts whose variance is under `eps` blend. */
export function guided(src, w, h, r, eps) {
  const n = src.length;
  const squares = new Float32Array(n);
  for (let i = 0; i < n; i += 1) squares[i] = src[i] * src[i];
  const mean = boxBlur(src, w, h, r);
  const corr = boxBlur(squares, w, h, r);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const v = Math.max(0, corr[i] - mean[i] * mean[i]); a[i] = v / (v + eps); b[i] = mean[i] * (1 - a[i]); }
  const ma = boxBlur(a, w, h, r);
  const mb = boxBlur(b, w, h, r);
  for (let i = 0; i < n; i += 1) a[i] = ma[i] * src[i] + mb[i];
  return a;
}

function planes(img) {
  const n = img.width * img.height;
  const [y, cb, cr] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let p = 0, i = 0; p < n; p += 1, i += 4) { const l = luma(img.data, i); y[p] = l; cb[p] = img.data[i + 2] - l; cr[p] = img.data[i] - l; }
  return [y, cb, cr];
}
function joined(img, y, cb, cr) {
  const out = clone(img);
  for (let p = 0, i = 0; p < y.length; p += 1, i += 4) {
    const r = y[p] + cr[p];
    const b = y[p] + cb[p];
    out.data[i] = r;
    out.data[i + 2] = b;
    out.data[i + 1] = (y[p] - 0.299 * r - 0.114 * b) / 0.587;
  }
  return out;
}

/** Levels per channel between the darkest and brightest half percent, colour cast and flat light corrected. */
export function autoEnhance(img, { strength = 1 } = {}) {
  const n = img.width * img.height;
  const counts = [0, 1, 2].map(() => new Uint32Array(256));
  const sums = [0, 0, 0];
  let seen = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < 8) continue;
    seen += 1;
    for (let c = 0; c < 3; c += 1) { counts[c][img.data[i + c]] += 1; sums[c] += img.data[i + c]; }
  }
  if (!seen) return clone(img);
  const at = (c, share) => { let left = seen * share; let v = 0; while (v < 255 && left > counts[c][v]) { left -= counts[c][v]; v += 1; } return v; };
  const mean = (sums[0] + sums[1] + sums[2]) / 3 / seen;
  const tables = [0, 1, 2].map((c) => {
    let lo = at(c, 0.005);
    let hi = at(c, 0.995);
    // A picture of one colour keeps it: the ends move at most a fifth of the range each.
    lo = Math.min(lo, 56);
    hi = Math.max(hi, 190);
    const balance = clamp(mean / Math.max(1, sums[c] / seen), 0.85, 1.18) ** 0.5;
    const middle = clamp(((mean - lo) / Math.max(1, hi - lo)), 0.1, 0.9);
    const gamma = clamp(Math.log(0.47) / Math.log(middle), 0.72, 1.28);
    return Uint8ClampedArray.from({ length: 256 }, (x, v) => {
      let t = clamp((v - lo) / (hi - lo), 0, 1) ** gamma;
      t += 0.08 * Math.sin((t - 0.5) * Math.PI * 2) * -0.5 * -1 * (t - t * t) * 2; // a gentle S curve
      return v + (clamp(t * 255 * balance, 0, 255) - v) * strength;
    });
  });
  const out = clone(img);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    let [r, g, b] = [tables[0][out.data[i]], tables[1][out.data[i + 1]], tables[2][out.data[i + 2]]];
    // Dull colours get a little more life, strong ones stay.
    const max = Math.max(r, g, b);
    const k = 1 + 0.22 * strength * (1 - (max ? (max - Math.min(r, g, b)) / max : 0));
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    [r, g, b] = [l + (r - l) * k, l + (g - l) * k, l + (b - l) * k];
    out.data[i] = r; out.data[i + 1] = g; out.data[i + 2] = b;
  }
  return out;
}

/** Removes noise: the brightness a little, the colour specks much more. `strength` 0 … 100. */
export function denoise(img, { strength = 50 } = {}) {
  const { width: w, height: h } = img;
  const [y, cb, cr] = planes(img);
  const s = strength / 100;
  const r = Math.max(2, Math.round(Math.min(w, h) / 700) + 1);
  const fine = guided(y, w, h, r, (6 + 26 * s) ** 2);
  const colour = (plane) => guided(plane, w, h, r * 3, (10 + 34 * s) ** 2);
  return joined(img, fine, colour(cb), colour(cr));
}

/** Sharpens a soft picture: a few rounds of deconvolution on the brightness; noise is held back. */
export function deblur(img, { strength = 50, radius = 1.6 } = {}) {
  const { width: w, height: h } = img;
  const [y, cb, cr] = planes(img);
  const rounds = 3 + Math.round((strength / 100) * 12);
  const base = guided(y, w, h, 1, 8);
  let now = Float32Array.from(base);
  const ratio = new Float32Array(y.length);
  for (let k = 0; k < rounds; k += 1) {
    const blurred = softBlur(now, w, h, radius);
    for (let i = 0; i < ratio.length; i += 1) ratio[i] = clamp((base[i] + 4) / (blurred[i] + 4), 0.6, 1.7);
    const back = softBlur(ratio, w, h, radius);
    const next = new Float32Array(y.length);
    for (let i = 0; i < next.length; i += 1) next[i] = clamp(now[i] * back[i], 0, 255);
    now = next;
  }
  // Deconvolution closes in slowly: its way is continued a little.
  for (let i = 0; i < y.length; i += 1) now[i] += clamp((now[i] - base[i]) * (strength / 100) * 1.4, -28, 28) + (y[i] - base[i]) * 0.6;
  return joined(img, now, cb, cr);
}

/** Smooth skin where the mask is: the tone evens out, pores and hairs partly stay. */
export function smoothSkin(img, mask, { strength = 60 } = {}) {
  const { width: w, height: h } = img;
  const [y, cb, cr] = planes(img);
  const r = Math.max(3, Math.round(Math.min(w, h) / 140));
  const s = strength / 100;
  const sy = guided(y, w, h, r, (10 + 22 * s) ** 2);
  const [sb, sr] = [guided(cb, w, h, r * 2, 400), guided(cr, w, h, r * 2, 400)];
  for (let i = 0; i < y.length; i += 1) {
    const k = (mask[i] / 255) * s;
    const detail = y[i] - sy[i];
    y[i] += (sy[i] + detail * 0.22 - y[i]) * k;
    cb[i] += (sb[i] - cb[i]) * k;
    cr[i] += (sr[i] - cr[i]) * k;
  }
  return joined(img, y, cb, cr);
}

/** Teeth (and whites of eyes): less yellow, lighter. */
export function whiten(img, mask, { strength = 60 } = {}) {
  const out = clone(img);
  const d = out.data;
  for (let p = 0, i = 0; p < mask.length; p += 1, i += 4) {
    const k = (mask[p] / 255) * (strength / 100);
    if (!k) continue;
    const l = luma(d, i);
    const light = clamp((l - 60) / 90, 0, 1); // lips and gums stay
    const red = clamp((d[i] - d[i + 1] - 45) / 40, 0, 1);
    const q = k * light * (1 - red);
    for (let c = 0; c < 3; c += 1) d[i + c] += ((l + (d[i + c] - l) * 0.25) * 1.12 + 6 - d[i + c]) * q;
  }
  return out;
}

/** Red pupils within the mask become dark. */
export function redEye(img, mask) {
  const out = clone(img);
  const d = out.data;
  for (let p = 0, i = 0; p < mask.length; p += 1, i += 4) {
    if (!mask[p]) continue;
    const rest = (d[i + 1] + d[i + 2]) / 2;
    const red = clamp((d[i] - rest * 1.35) / 50, 0, 1) * (mask[p] / 255);
    if (red) { d[i] += (rest * 0.85 - d[i]) * red; d[i + 1] *= 1 - 0.15 * red; d[i + 2] *= 1 - 0.1 * red; }
  }
  return out;
}

/** A colour laid on like make-up: the light and the texture below stay. */
export function tintWith(img, mask, { color = '#c02040', strength = 50 } = {}) {
  const c = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const cl = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const out = clone(img);
  const d = out.data;
  for (let p = 0, i = 0; p < mask.length; p += 1, i += 4) {
    const k = (mask[p] / 255) * (strength / 100);
    if (!k) continue;
    const l = luma(d, i);
    const to = l * 0.8 + (l * cl) / 255 * 0.2;
    for (let n = 0; n < 3; n += 1) d[i + n] += (clamp(to + (c[n] - cl) * (0.35 + l / 400), 0, 255) - d[i + n]) * k;
  }
  return out;
}

/** Pushes the picture from one point to another inside a circle (slimming, reshaping). */
export function push(img, { x, y, dx, dy, radius }) {
  const out = clone(img);
  const { width: w, height: h } = img;
  for (let py = Math.max(0, Math.floor(y - radius)); py < Math.min(h, y + radius); py += 1) {
    for (let px = Math.max(0, Math.floor(x - radius)); px < Math.min(w, x + radius); px += 1) {
      const q = ((px - x) ** 2 + (py - y) ** 2) / radius ** 2;
      if (q < 1) sample(img, px - dx * (1 - q) ** 2, py - dy * (1 - q) ** 2, out.data, (py * w + px) * 4);
    }
  }
  return out;
}

/** Larger (amount > 0) or smaller inside a circle: eyes, for example. */
export function bulge(img, { x, y, radius, amount }) {
  const out = clone(img);
  const { width: w, height: h } = img;
  for (let py = Math.max(0, Math.floor(y - radius)); py < Math.min(h, y + radius); py += 1) {
    for (let px = Math.max(0, Math.floor(x - radius)); px < Math.min(w, x + radius); px += 1) {
      const q = Math.hypot(px - x, py - y) / radius;
      if (q < 1) { const k = 1 - amount * (1 - q * q) ** 2; sample(img, x + (px - x) * k, y + (py - y) * k, out.data, (py * w + px) * 4); }
    }
  }
  return out;
}

function sample(img, x, y, to, at) {
  const { width: w, height: h, data: d } = img;
  const cx = clamp(x, 0, w - 1.001);
  const cy = clamp(y, 0, h - 1.001);
  const [x0, y0] = [Math.floor(cx), Math.floor(cy)];
  const [fx, fy] = [cx - x0, cy - y0];
  const i = (y0 * w + x0) * 4;
  const right = x0 + 1 < w ? 4 : 0;
  const down = y0 + 1 < h ? w * 4 : 0;
  for (let c = 0; c < 4; c += 1) to[at + c] = (d[i + c] * (1 - fx) + d[i + right + c] * fx) * (1 - fy) + (d[i + down + c] * (1 - fx) + d[i + down + right + c] * fx) * fy;
}

// ───────────────────────── filling holes from the rest of the picture

/** The mask's box { x, y, w, h } with a margin; null when the mask is empty. */
export function maskBox(mask, w, h, margin = 0) {
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let y = 0, p = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, p += 1) if (mask[p] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  if (x1 < 0) return null;
  const [l, t] = [Math.max(0, x0 - margin), Math.max(0, y0 - margin)];
  return { x: l, y: t, w: Math.min(w, x1 + 1 + margin) - l, h: Math.min(h, y1 + 1 + margin) - t };
}

const cut = (img, b) => { const out = { data: new Uint8ClampedArray(b.w * b.h * 4), width: b.w, height: b.h }; for (let y = 0; y < b.h; y += 1) out.data.set(img.data.subarray(((b.y + y) * img.width + b.x) * 4, ((b.y + y) * img.width + b.x + b.w) * 4), y * b.w * 4); return out; };
const cutMask = (mask, w, b) => { const out = new Uint8ClampedArray(b.w * b.h); for (let y = 0; y < b.h; y += 1) out.set(mask.subarray((b.y + y) * w + b.x, (b.y + y) * w + b.x + b.w), y * b.w); return out; };
export { cut, cutMask };

/** Half the size (2 × 2 means). A pixel of the mask is a hole when any of its four is. */
function half(img, hole) {
  const { width: w, height: h } = img;
  const [W, H] = [Math.ceil(w / 2), Math.ceil(h / 2)];
  const out = { data: new Uint8ClampedArray(W * H * 4), width: W, height: H };
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const sum = [0, 0, 0];
      let n = 0;
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const [px, py] = [Math.min(w - 1, x * 2 + a), Math.min(h - 1, y * 2 + b)];
        if (hole[py * w + px]) { mask[y * W + x] = 1; continue; }
        const i = (py * w + px) * 4;
        for (let c = 0; c < 3; c += 1) sum[c] += img.data[i + c];
        n += 1;
      }
      const at = (y * W + x) * 4;
      if (n) for (let c = 0; c < 3; c += 1) out.data[at + c] = sum[c] / n;
      out.data[at + 3] = 255;
    }
  }
  return { img: out, hole: mask };
}

/** A first guess for a hole: the colours around it flow in from the edge. */
function flood(img, hole) {
  const { width: w, height: h, data: d } = img;
  const left = Uint8Array.from(hole);
  let edge = [];
  for (let p = 0; p < left.length; p += 1) if (left[p]) edge.push(p);
  while (edge.length) {
    const done = [];
    for (const p of edge) {
      const [x, y] = [p % w, (p / w) | 0];
      let n = 0;
      const sum = [0, 0, 0];
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [px, py] = [x + a, y + b];
        if (px < 0 || py < 0 || px >= w || py >= h || left[py * w + px]) continue;
        const i = (py * w + px) * 4;
        for (let c = 0; c < 3; c += 1) sum[c] += d[i + c];
        n += 1;
      }
      if (n) { for (let c = 0; c < 3; c += 1) d[p * 4 + c] = sum[c] / n; done.push(p); }
    }
    if (!done.length) break;
    for (const p of done) left[p] = 0;
    edge = edge.filter((p) => left[p]);
  }
}

/** A repeatable random number source. */
function random(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }

const P = 3; // half a patch: 7 × 7 pixels

/** PatchMatch at one size: finds, for every patch touching the hole, the most similar whole patch, and blends those. */
function fillLevel(img, hole, rounds, rand) {
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  // A source patch lies inside the picture and touches no hole.
  const ok = new Uint8Array(n);
  const sources = [];
  for (let y = P; y < h - P; y += 1) for (let x = P; x < w - P; x += 1) {
    let clean = 1;
    for (let b = -P; b <= P && clean; b += 1) for (let a = -P; a <= P; a += 1) if (hole[(y + b) * w + x + a]) { clean = 0; break; }
    if (clean) { ok[y * w + x] = 1; sources.push(y * w + x); }
  }
  if (!sources.length) return;
  const targets = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let touches = false;
    for (let b = -P; b <= P && !touches; b += 1) for (let a = -P; a <= P; a += 1) { const [px, py] = [x + a, y + b]; if (px >= 0 && py >= 0 && px < w && py < h && hole[py * w + px]) { touches = true; break; } }
    if (touches) targets.push(y * w + x);
  }
  const match = new Int32Array(n).fill(-1);
  const cost = new Float32Array(n).fill(Infinity);
  const distance = (t, s, limit) => {
    const [tx, ty, sx, sy] = [t % w, (t / w) | 0, s % w, (s / w) | 0];
    let sum = 0;
    for (let b = -P; b <= P; b += 1) {
      const y = ty + b;
      if (y < 0 || y >= h) continue;
      for (let a = -P; a <= P; a += 1) {
        const x = tx + a;
        if (x < 0 || x >= w) continue;
        const i = (y * w + x) * 4;
        const j = ((sy + b) * w + sx + a) * 4;
        const weight = hole[y * w + x] ? 1 : 3; // what is known counts more
        sum += ((d[i] - d[j]) ** 2 + (d[i + 1] - d[j + 1]) ** 2 + (d[i + 2] - d[j + 2]) ** 2) * weight;
      }
      if (sum > limit) return Infinity;
    }
    return sum;
  };
  const attempt = (t, s) => { if (s < 0 || s >= n || !ok[s]) return; const c = distance(t, s, cost[t]); if (c < cost[t]) { cost[t] = c; match[t] = s; } };
  for (const t of targets) match[t] = sources[(rand() * sources.length) | 0];
  for (let round = 0; round < rounds; round += 1) {
    for (const t of targets) cost[t] = distance(t, match[t], Infinity);
    for (let pass = 0; pass < 4; pass += 1) {
      const forward = pass % 2 === 0;
      const step = forward ? -1 : 1;
      for (let k = 0; k < targets.length; k += 1) {
        const t = targets[forward ? k : targets.length - 1 - k];
        for (const side of [step, step * w]) { const q = t + side; if (q >= 0 && q < n && match[q] >= 0) attempt(t, match[q] - side); }
        const [mx, my] = [match[t] % w, (match[t] / w) | 0];
        for (let r = Math.max(w, h); r >= 1; r = r >> 1) {
          const x = clamp((mx + (rand() * 2 - 1) * r) | 0, P, w - P - 1);
          const y = clamp((my + (rand() * 2 - 1) * r) | 0, P, h - P - 1);
          attempt(t, y * w + x);
        }
      }
    }
    // Every hole pixel becomes the weighted mean of what its patches propose.
    const sum = new Float32Array(n * 3);
    const total = new Float32Array(n);
    let scale = 0;
    for (const t of targets) scale += Math.min(cost[t], 1e7);
    scale = Math.max(200, scale / targets.length);
    for (const t of targets) {
      const weight = Math.exp(-cost[t] / scale) + 1e-4;
      const [tx, ty, sx, sy] = [t % w, (t / w) | 0, match[t] % w, (match[t] / w) | 0];
      for (let b = -P; b <= P; b += 1) for (let a = -P; a <= P; a += 1) {
        const [x, y] = [tx + a, ty + b];
        if (x < 0 || y < 0 || x >= w || y >= h || !hole[y * w + x]) continue;
        const q = y * w + x;
        const j = ((sy + b) * w + sx + a) * 4;
        for (let c = 0; c < 3; c += 1) sum[q * 3 + c] += d[j + c] * weight;
        total[q] += weight;
      }
    }
    for (let p = 0; p < n; p += 1) if (hole[p] && total[p]) for (let c = 0; c < 3; c += 1) d[p * 4 + c] = sum[p * 3 + c] / total[p];
  }
  return match;
}

/** Fills the masked part with texture from its surroundings. */
export function inpaint(img, mask, { seed = 7 } = {}) {
  const { width: w, height: h } = img;
  const inner = maskBox(mask, w, h);
  if (!inner) return clone(img);
  const box = maskBox(mask, w, h, Math.max(40, Math.round(Math.max(inner.w, inner.h) * 0.9)));
  const part = cut(img, box);
  const soft = cutMask(mask, w, box);
  // Large areas are worked out smaller, then refined.
  const levels = [{ img: part, hole: Uint8Array.from(soft, (v) => (v > 8 ? 1 : 0)) }];
  while (Math.min(levels.at(-1).img.width, levels.at(-1).img.height) > 40 && levels.length < 8) {
    const next = half(levels.at(-1).img, levels.at(-1).hole);
    if (next.hole.every(Boolean)) break;
    levels.push(next);
  }
  const rand = random(seed);
  flood(levels.at(-1).img, levels.at(-1).hole);
  for (let k = levels.length - 1; k >= 0; k -= 1) {
    const { img: now, hole } = levels[k];
    const size = now.width * now.height;
    fillLevel(now, hole, size > 900_000 ? 1 : size > 200_000 ? 2 : 4, rand);
    const up = levels[k - 1];
    if (up) for (let y = 0; y < up.img.height; y += 1) for (let x = 0; x < up.img.width; x += 1) if (up.hole[y * up.img.width + x]) { const i = (y * up.img.width + x) * 4; sampleInto(now, x / 2 - 0.25, y / 2 - 0.25, up.img.data, i); }
  }
  return paste(img, levels[0].img, soft, box);
}
const sampleInto = (from, x, y, to, at) => { const a = to[at + 3]; sample(from, x, y, to, at); to[at + 3] = a || 255; };

/** Puts `part` back at its place through a mask with a soft edge. */
export function paste(img, part, mask, box) {
  const out = clone(img);
  const edge = boxBlur(Float32Array.from(mask, (v) => (v > 8 ? 255 : 0)), box.w, box.h, 1);
  for (let y = 0; y < box.h; y += 1) for (let x = 0; x < box.w; x += 1) {
    const p = y * box.w + x;
    const k = mask[p] > 8 ? 1 : edge[p] / 255 * 0.6;
    if (!k) continue;
    const at = ((box.y + y) * img.width + box.x + x) * 4;
    for (let c = 0; c < 3; c += 1) out.data[at + c] += (part.data[p * 4 + c] - out.data[at + c]) * k;
    out.data[at + 3] = Math.max(out.data[at + 3], 255 * k);
  }
  return out;
}

// ───────────────────────── old photos

/** Thin light or dark lines and specks that stand out from their surroundings: scratches and dust. */
export function findScratches(img, { sensitivity = 50 } = {}) {
  const { width: w, height: h } = img;
  const y = grey(img);
  const r = Math.max(2, Math.round(Math.min(w, h) / 220));
  const near = boxBlur(y, w, h, r * 2);
  const busy = new Float32Array(y.length);
  for (let i = 0; i < y.length; i += 1) busy[i] = Math.abs(y[i] - near[i]);
  const texture = boxBlur(busy, w, h, r * 5);
  const limit = 46 - sensitivity * 0.32;
  const hit = new Uint8Array(y.length);
  // A line is lighter (or darker) than both of its sides; the edge of a shape only than one.
  const far = r * 2 + 1;
  for (let py = 0; py < h; py += 1) for (let px = 0; px < w; px += 1) {
    const i = py * w + px;
    let best = 0;
    let ways = 0; // a line stands out in three of the four directions, the rim of a disc in one
    for (const [a, b] of [[far, 0], [0, far], [far, far], [far, -far]]) {
      const [ax, ay, bx, by] = [px - a, py - b, px + a, py + b];
      if (Math.min(ax, ay, bx, by) < 0 || Math.max(ax, bx) >= w || Math.max(ay, by) >= h) continue;
      const [m, n] = [y[ay * w + ax], y[by * w + bx]];
      const diff = Math.max(y[i] - Math.max(m, n), (Math.min(m, n) - y[i]) * 0.74);
      if (diff > limit * 0.6) ways += 1;
      best = Math.max(best, diff);
    }
    if (ways > 2 && best > limit && best > texture[i] * 2.4) hit[i] = 1;
  }
  // Only long, thin or very small marks: a filled shape is part of the picture.
  const label = new Int32Array(y.length);
  const out = new Uint8ClampedArray(y.length);
  let id = 0;
  for (let s = 0; s < hit.length; s += 1) {
    if (!hit[s] || label[s]) continue;
    id += 1;
    const list = [s];
    label[s] = id;
    let [x0, y0, x1, y1] = [w, h, 0, 0];
    for (let k = 0; k < list.length; k += 1) {
      const p = list[k];
      const [px, py] = [p % w, (p / w) | 0];
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      for (let b = -1; b <= 1; b += 1) for (let a = -1; a <= 1; a += 1) { const [nx, ny] = [px + a, py + b]; const q = ny * w + nx; if (nx >= 0 && ny >= 0 && nx < w && ny < h && hit[q] && !label[q]) { label[q] = id; list.push(q); } }
    }
    const length = Math.hypot(x1 - x0 + 1, y1 - y0 + 1);
    const thick = list.length / length;
    if (list.length >= 3 && (thick <= r * 1.6 && (length > r * 5 || list.length < r * r * 6))) for (const p of list) out[p] = 255;
  }
  // The marks grow by a pixel or two, so their soft edges go as well.
  const grown = boxBlur(Float32Array.from(out), w, h, Math.max(1, Math.round(r / 2)));
  return Uint8ClampedArray.from(grown, (v) => (v > 18 ? 255 : 0));
}

/** An old photo made fresh: scratches filled, noise removed, light and colour brought back. */
export function restoreOld(img, { scratches = 50, noise = 40, colour = true } = {}) {
  let now = img;
  let found = 0;
  if (scratches > 0) {
    const mask = findScratches(img, { sensitivity: scratches });
    for (const v of mask) if (v) found += 1;
    // More than a seventh of the picture: that is texture, not damage.
    if (found && found < mask.length / 7) now = fillThin(now, mask); else found = 0;
  }
  if (noise > 0) now = denoise(now, { strength: noise });
  if (colour) now = autoEnhance(now, { strength: 0.9 });
  return { ...now, found };
}

/** Fills thin marks from both sides (much faster than `inpaint`, enough for lines). */
export function fillThin(img, mask) {
  const out = clone(img);
  const hole = Uint8Array.from(mask, (v) => (v ? 1 : 0));
  flood(out, hole);
  const { width: w, height: h } = img;
  for (let c = 0; c < 3; c += 1) {
    const plane = new Float32Array(w * h);
    for (let p = 0; p < plane.length; p += 1) plane[p] = out.data[p * 4 + c];
    const soft = boxBlur(plane, w, h, 1);
    for (let p = 0; p < plane.length; p += 1) if (hole[p]) out.data[p * 4 + c] = soft[p];
  }
  return out;
}

/** The colours of one picture with the light of another (for colourising at the full size). */
export function withColours(light, colours) {
  const out = clone(light);
  const [w, h] = [light.width, light.height];
  const px = new Uint8ClampedArray(4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = (y * w + x) * 4;
    sample(colours, ((x + 0.5) * colours.width) / w - 0.5, ((y + 0.5) * colours.height) / h - 0.5, px, 0);
    const l = luma(light.data, i);
    const cl = luma(px, 0);
    for (let c = 0; c < 3; c += 1) out.data[i + c] = l + (px[c] - cl);
  }
  return out;
}

export const OPS = { autoEnhance, denoise, deblur, smoothSkin, whiten, redEye, tintWith, push, bulge, inpaint, restoreOld, withColours };
