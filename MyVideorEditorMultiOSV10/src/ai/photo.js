// The photo editor's AI: cutting out the subject, erasing objects, colouring grey photos and adding
// detail. Each model is one file of the AI pack, downloaded when first needed; everything runs here.
import { CUTOUT_MODEL, PHOTO_MODELS, runTask } from './pack.js';
import { boxBlur, cutMask, maskBox, paste, withColours } from '../domain/photo-ops.js';

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const context = (canvas) => canvas.getContext('2d', { willReadFrequently: true });
export function imageOf(canvas) { return context(canvas).getImageData(0, 0, canvas.width, canvas.height); }
export function toCanvas({ data, width, height }) {
  const canvas = canvasOf(width, height);
  context(canvas).putImageData(new ImageData(data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas;
}
/** The pixels of a canvas (or a part of it) at another size. */
function scaled(source, w, h, from = { x: 0, y: 0, w: source.width, h: source.height }) {
  const canvas = canvasOf(w, h);
  const ctx = context(canvas);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, from.x, from.y, from.w, from.h, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}
/** RGBA → three planes, each value put through `f`. */
function planes({ data, width, height }, f) {
  const n = width * height;
  const out = new Float32Array(n * 3);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) { out[p] = f(data[i]); out[n + p] = f(data[i + 1]); out[2 * n + p] = f(data[i + 2]); }
  return out;
}
function fromPlanes(data, width, height, scale) {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) { out[i] = data[p] * scale; out[i + 1] = data[n + p] * scale; out[i + 2] = data[2 * n + p] * scale; out[i + 3] = 255; }
  return { data: out, width, height };
}
const net = (model, inputs, options) => runTask('net', { model: PHOTO_MODELS[model], inputs }, { ...options, transfer: Object.values(inputs).map((x) => x.data.buffer) });

/** The background becomes transparent. `what`: 'people' (hair in detail) or 'subject' (anything). */
export async function cutOutSubject(canvas, what, { signal } = {}) {
  const { width, height } = canvas;
  let alpha;
  let size;
  if (what === 'people') {
    const k = 512 / Math.min(width, height);
    size = [Math.min(1024, Math.round((width * k) / 32) * 32), Math.min(1024, Math.round((height * k) / 32) * 32)];
    const { data } = scaled(canvas, ...size);
    ({ alpha } = await runTask('segment', { rgba: data, width: size[0], height: size[1], model: CUTOUT_MODEL }, { signal, transfer: [data.buffer] }));
  } else {
    size = [1024, 1024];
    const out = await net('subject', { pixel_values: { data: planes(scaled(canvas, 1024, 1024), (v) => v / 255), dims: [1, 3, 1024, 1024] } }, { signal });
    let [lo, hi] = [Infinity, -Infinity];
    for (const v of out.data) { if (v < lo) lo = v; if (v > hi) hi = v; }
    alpha = Uint8ClampedArray.from(out.data, (v) => ((v - lo) / Math.max(1e-6, hi - lo)) * 255);
  }
  const rgba = new Uint8ClampedArray(alpha.length * 4);
  for (let p = 0; p < alpha.length; p += 1) rgba[p * 4 + 3] = alpha[p];
  const mask = toCanvas({ data: rgba, width: size[0], height: size[1] });
  const out = canvasOf(width, height);
  const ctx = context(out);
  ctx.drawImage(canvas, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(mask, 0, 0, width, height);
  return out;
}

/** What the mask covers is replaced by what the surroundings suggest. */
export async function eraseObject(canvas, mask, { signal } = {}) {
  const { width, height } = canvas;
  const inner = maskBox(mask, width, height);
  if (!inner) return canvas;
  // The model sees a square of 512: the hole with enough of the picture around it.
  const side = Math.min(Math.max(width, height), Math.max(512, Math.round(Math.max(inner.w, inner.h) * 2.2)));
  const [bw, bh] = [Math.min(width, side), Math.min(height, side)];
  const box = { x: Math.max(0, Math.min(width - bw, Math.round(inner.x + inner.w / 2 - bw / 2))), y: Math.max(0, Math.min(height - bh, Math.round(inner.y + inner.h / 2 - bh / 2))), w: bw, h: bh };
  const soft = cutMask(mask, width, box);
  const grown = boxBlur(Float32Array.from(soft, (v) => (v > 8 ? 255 : 0)), bw, bh, Math.max(1, Math.round(side / 256)));
  const hole = Uint8ClampedArray.from(grown, (v) => (v > 12 ? 255 : 0));
  const rgba = new Uint8ClampedArray(hole.length * 4);
  for (let p = 0; p < hole.length; p += 1) { rgba[p * 4] = hole[p]; rgba[p * 4 + 3] = 255; }
  const small = scaled(toCanvas({ data: rgba, width: bw, height: bh }), 512, 512);
  const holes = Float32Array.from({ length: 512 * 512 }, (x, p) => (small.data[p * 4] > 20 ? 1 : 0));
  const out = await net('erase', { image: { data: planes(scaled(canvas, 512, 512, box), (v) => v / 255), dims: [1, 3, 512, 512] }, mask: { data: holes, dims: [1, 1, 512, 512] } }, { signal });
  const part = scaled(toCanvas(fromPlanes(out.data, 512, 512, 1)), bw, bh);
  return toCanvas(paste(imageOf(canvas), part, hole, box));
}

/** Colours for a grey photo; its light stays at the full size. */
export async function colourPhoto(canvas, { strength = 100, signal } = {}) {
  const small = scaled(canvas, 256, 256);
  for (let i = 0; i < small.data.length; i += 4) { const l = 0.299 * small.data[i] + 0.587 * small.data[i + 1] + 0.114 * small.data[i + 2]; small.data[i] = l; small.data[i + 1] = l; small.data[i + 2] = l; }
  const out = await net('colorize', { input: { data: planes(small, (v) => v), dims: [1, 3, 256, 256] } }, { signal });
  const n = 256 * 256;
  const soft = new Float32Array(n * 3);
  for (let c = 0; c < 3; c += 1) soft.set(boxBlur(out.data.subarray(c * n, (c + 1) * n), 256, 256, 2), c * n);
  const colours = fromPlanes(soft, 256, 256, 1);
  for (let i = 0; i < colours.data.length; i += 4) { const l = 0.299 * colours.data[i] + 0.587 * colours.data[i + 1] + 0.114 * colours.data[i + 2]; for (let c = 0; c < 3; c += 1) colours.data[i + c] = l + (colours.data[i + c] - l) * (strength / 100); }
  return toCanvas(withColours(imageOf(canvas), colours));
}

export const MAX_PIXELS = 48_000_000;
/** `scale` times the size with new detail (4: the model's own; 1 and 2 are made smaller again). */
export async function upscalePhoto(canvas, scale, { onProgress, signal } = {}) {
  const { width, height } = canvas;
  const out = canvasOf(width * scale, height * scale);
  const ctx = context(out);
  ctx.imageSmoothingQuality = 'high';
  const tile = 192;
  const edge = 12;
  const across = Math.ceil(width / tile);
  const down = Math.ceil(height / tile);
  for (let ty = 0, k = 0; ty < down; ty += 1) {
    for (let tx = 0; tx < across; tx += 1, k += 1) {
      const x = Math.max(0, tx * tile - edge);
      const y = Math.max(0, ty * tile - edge);
      const w = Math.min(width, (tx + 1) * tile + edge) - x;
      const h = Math.min(height, (ty + 1) * tile + edge) - y;
      const result = await net('upscale', { input: { data: planes(context(canvas).getImageData(x, y, w, h), (v) => v / 255), dims: [1, 3, h, w] } }, { signal });
      const piece = toCanvas(fromPlanes(result.data, w * 4, h * 4, 255));
      const inner = { x: tx * tile, y: ty * tile, w: Math.min(width, (tx + 1) * tile) - tx * tile, h: Math.min(height, (ty + 1) * tile) - ty * tile };
      ctx.drawImage(piece, (inner.x - x) * 4, (inner.y - y) * 4, inner.w * 4, inner.h * 4, inner.x * scale, inner.y * scale, inner.w * scale, inner.h * scale);
      onProgress?.((k + 1) / (across * down));
    }
  }
  // Transparency is enlarged as it is.
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}
