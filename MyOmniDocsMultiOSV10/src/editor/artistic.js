// Artistic effects drawn into a picture's pixels (the word processor's Picture › Artistic effects): a pencil
// sketch, a line drawing, chalk, watercolour, cut-out, blur, mosaic, glowing edges, cement, film grain,
// relief and a photocopy. Each takes a strength (1‥100, 50 the usual) and gives the same pixels every
// time (its noise comes from a fixed seed), so the picture can be made again from the one it was made from.

import { objectX } from './picturelook.js';
import { withoutColor } from './pictureops.js';
import { withoutBackground } from '../slide/pixels.js';

export const EFFECTS = ['pencilSketch', 'lineDrawing', 'chalkSketch', 'watercolor', 'cutout', 'blur', 'mosaic', 'glowEdges', 'cement', 'filmGrain', 'emboss', 'photocopy'];

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** A seeded random number source (0 ≤ n < 1). */
function seeded(seed = 0x9e3779b9) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function canvasOf(src, most = 0) {
  const img = new Image();
  img.src = src;
  await img.decode();
  let [w, h] = [img.naturalWidth, img.naturalHeight];
  // (Very large pictures are worked on at 4 million pixels at most.)
  const k = Math.min(1, most ? most / Math.max(w, h) : 1, Math.sqrt(4e6 / Math.max(1, w * h)));
  [w, h] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [w, h];
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  return { canvas, g, w, h };
}

/** The picture blurred by `r` px (its see-through parts stay). */
function blurred(canvas, r) {
  const out = document.createElement('canvas');
  [out.width, out.height] = [canvas.width, canvas.height];
  const g = out.getContext('2d', { willReadFrequently: true });
  if (r > 0) g.filter = `blur(${r}px)`;
  g.drawImage(canvas, 0, 0);
  return g.getImageData(0, 0, out.width, out.height);
}

const lumOf = (d) => {
  const n = d.length / 4;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return out;
};

/** How strongly the light changes at each pixel (Sobel), 0‥~1440. */
function edges(lum, w, h) {
  const out = new Float32Array(w * h);
  const at = (x, y) => lum[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      out[y * w + x] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return out;
}

/**
 * The picture with an effect drawn in: a PNG's data address. amount: 1‥100 (0: the usual, 50); most: the
 * longest side of a smaller copy (for the gallery's previews).
 */
export async function withEffect(src, effect, amount = 0, most = 0) {
  if (!EFFECTS.includes(effect)) return src;
  const k = (amount > 0 ? Math.min(100, amount) : 50) / 50; // 0.02 … 2, 1 the usual
  const { canvas, g, w, h } = await canvasOf(src, most);
  const scale = Math.max(w, h) / 600; // effects measured in px grow with the picture
  const all = g.getImageData(0, 0, w, h);
  const d = all.data;
  const random = seeded();
  switch (effect) {
    case 'pencilSketch': {
      // The gray picture divided by its own blurred negative (colour dodge): only the lines stay dark.
      const lum = lumOf(d);
      const soft = blurred(canvas, Math.max(1, 3 * k * scale));
      const inv = lumOf(soft.data);
      for (let i = 0; i < lum.length; i += 1) {
        // (The blurred negative is 255 − the blurred gray picture: what the dodge divides by is that blur.)
        const p = clamp((lum[i] * 255) / Math.max(1, inv[i]));
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = clamp(255 - (255 - p) * (0.6 + 0.4 * k));
      }
      break;
    }
    case 'lineDrawing': {
      const e = edges(lumOf(blurred(canvas, Math.max(0.5, scale * 0.8)).data), w, h);
      const limit = 140 / k;
      for (let i = 0; i < e.length; i += 1) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = e[i] > limit ? clamp(255 - (e[i] - limit) * 2) : 255;
      break;
    }
    case 'chalkSketch': {
      const e = edges(lumOf(blurred(canvas, Math.max(0.5, scale)).data), w, h);
      for (let i = 0; i < e.length; i += 1) {
        const v = clamp(60 + e[i] * 0.6 * k + (random() - 0.5) * 40);
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
      }
      break;
    }
    case 'watercolor': {
      const soft = blurred(canvas, Math.max(1, 2.5 * k * scale)).data;
      const e = edges(lumOf(soft), w, h);
      const levels = Math.max(3, Math.round(9 - 3 * k));
      const step = 255 / (levels - 1);
      for (let i = 0; i < e.length; i += 1) {
        for (let c = 0; c < 3; c += 1) {
          const v = Math.round(soft[i * 4 + c] / step) * step;
          // Lighter, as paint on paper, the edges darker where the paint pools.
          d[i * 4 + c] = clamp(v * 0.75 + 255 * 0.25 - Math.min(60, e[i] * 0.15));
        }
      }
      break;
    }
    case 'cutout': {
      const soft = blurred(canvas, Math.max(1, 2 * scale)).data;
      const levels = Math.max(2, Math.round(6 - 2 * k));
      const step = 255 / (levels - 1);
      for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c += 1) d[i + c] = Math.round(soft[i + c] / step) * step;
      break;
    }
    case 'blur': {
      const soft = blurred(canvas, Math.max(0.5, 5 * k * scale)).data;
      d.set(soft);
      break;
    }
    case 'mosaic': {
      const size = Math.max(2, Math.round(10 * k * scale));
      for (let y = 0; y < h; y += size) {
        for (let x = 0; x < w; x += size) {
          const sum = [0, 0, 0, 0];
          let n = 0;
          for (let yy = y; yy < Math.min(h, y + size); yy += 1) for (let xx = x; xx < Math.min(w, x + size); xx += 1) { const i = (yy * w + xx) * 4; for (let c = 0; c < 4; c += 1) sum[c] += d[i + c]; n += 1; }
          for (let yy = y; yy < Math.min(h, y + size); yy += 1) for (let xx = x; xx < Math.min(w, x + size); xx += 1) { const i = (yy * w + xx) * 4; for (let c = 0; c < 4; c += 1) d[i + c] = sum[c] / n; }
        }
      }
      break;
    }
    case 'glowEdges': {
      const e = edges(lumOf(blurred(canvas, Math.max(0.5, scale)).data), w, h);
      for (let i = 0; i < e.length; i += 1) {
        const glow = Math.min(1, (e[i] / 360) * k);
        for (let c = 0; c < 3; c += 1) d[i * 4 + c] = clamp(d[i * 4 + c] * glow * 1.6);
      }
      break;
    }
    case 'cement': {
      const lum = lumOf(d);
      const at = (x, y) => lum[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const relief = (at(x + 1, y + 1) - at(x - 1, y - 1)) * 0.8 * k;
          const v = clamp(150 + relief + (random() - 0.5) * 70 * k + (lum[y * w + x] - 128) * 0.25);
          const i = (y * w + x) * 4;
          [d[i], d[i + 1], d[i + 2]] = [v, v * 0.98, v * 0.94];
        }
      }
      break;
    }
    case 'filmGrain': {
      for (let i = 0; i < d.length; i += 4) {
        const n = (random() - 0.5) * 90 * k;
        for (let c = 0; c < 3; c += 1) d[i + c] = clamp(d[i + c] + n);
      }
      break;
    }
    case 'emboss': {
      const lum = lumOf(d);
      const at = (x, y) => lum[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const i = (y * w + x) * 4;
          const v = clamp(128 + (at(x + 1, y + 1) - at(x - 1, y - 1)) * 1.5 * k);
          for (let c = 0; c < 3; c += 1) d[i + c] = clamp(v * 0.7 + d[i + c] * 0.3);
        }
      }
      break;
    }
    case 'photocopy': {
      const lum = lumOf(blurred(canvas, Math.max(0.5, scale * 0.6)).data);
      const limit = 128 + 40 * (k - 1);
      for (let i = 0; i < lum.length; i += 1) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = lum[i] < limit ? clamp(30 + (random() - 0.5) * 30) : 250;
      break;
    }
    default: break;
  }
  g.putImageData(all, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Draws a picture again from the one it was made from (ImageX `original`): one colour shown through (key),
 * the background taken out (cutout), then an artistic effect (effect, effectAmount) — each as `next` says.
 * → what to keep in ImageX: { original } ('' when nothing is drawn in any more).
 */
export async function rebake(el, next, core) {
  const x = { ...objectX(el), ...next };
  const from = x.original || el.src;
  let src = from;
  if (x.key) src = await withoutColor(src, x.key, x.keyNear || 10);
  if (x.cutout && typeof x.cutout === 'object') src = await withoutBackground(src, { ...x.cutout, core });
  if (x.effect) src = await withEffect(src, x.effect, x.effectAmount || 0);
  if (el.src !== src) {
    el.src = src;
    await el.decode().catch(() => {});
  }
  return { original: src === from ? '' : from };
}
