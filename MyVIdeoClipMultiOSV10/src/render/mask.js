// Background removal (person cut-out): the masks made for a clip's media by the cut-out model, and
// how the compositor applies them. A mask set covers a stretch of a media file (seconds in the source)
// with alpha frames at a few frames a second, small (a few hundred pixels); a picture has one frame.
// When drawn, the mask nearest in time (blended between its two neighbours) is scaled up to the
// picture with soft edges and keeps only the person.
//
// Sets are found by media id; the app loads them from the AI cache or makes them (ai/features.js).
import { sourceTime } from '../domain/project.js';

/** How masks are made: frames a second, and the long side of a mask (px; both multiples of 32). */
export const MASK_FPS = 10;
export const MASK_SIDE = 320;

/** The cache key of a media file's masks over [from, to] seconds of its source. */
export function maskKey(mediaId, from = 0, to = 0, { fps = MASK_FPS, side = MASK_SIDE } = {}) {
  const r = (n) => (Math.round(Number(n) * 100) / 100).toFixed(2);
  return `mask:v1:${mediaId}:${r(from)}-${r(to)}:${fps}:${side}`;
}

/** The mask size for a picture of width × height: the long side `side`, both multiples of 32. */
export function maskSize(width, height, side = MASK_SIDE) {
  const k = side / Math.max(1, width, height);
  const fit = (n) => Math.max(32, Math.round((n * k) / 32) * 32);
  return { width: fit(width), height: fit(height) };
}

/** The times (source seconds) to analyse for [from, to] at `fps`: at least one. */
export function maskTimes(from, to, fps = MASK_FPS) {
  const count = Math.max(1, Math.floor((Math.max(0, to - from)) * fps + 1e-6) + 1);
  return Array.from({ length: count }, (_, i) => Math.min(to, from + i / fps));
}

/**
 * Which frames of a set show source time `seconds`: { a, b, w } — frame a blended with b by w (0 → only a).
 * null for a set with no frames.
 */
export function maskFrameAt(set, seconds) {
  const n = set.count ?? set.frames?.length ?? 0;
  if (!n) return null;
  if (n === 1 || !set.fps) return { a: 0, b: 0, w: 0 };
  const x = Math.min(n - 1, Math.max(0, (seconds - set.start) * set.fps));
  const a = Math.floor(x);
  const b = Math.min(n - 1, a + 1);
  const w = b === a ? 0 : x - a;
  return { a, b, w };
}

/** True when a set covers source time `seconds` (with half a frame to spare at either end). */
export function covers(set, seconds) {
  if (set.kind === 'image') return true;
  const slack = 0.5 / (set.fps || MASK_FPS);
  return seconds >= set.start - slack && seconds <= set.end + slack;
}

// ───────────────────────── storage format
//
// "MVCM" magic, a 4-byte header length, the header as JSON { width, height, fps, start, end, count, kind },
// then count × width × height alpha bytes.

export function packMasks(set) {
  const header = new TextEncoder().encode(JSON.stringify({ width: set.width, height: set.height, fps: set.fps, start: set.start, end: set.end, count: set.frames.length, kind: set.kind ?? 'video' }));
  const plane = set.width * set.height;
  const out = new Uint8Array(8 + header.length + plane * set.frames.length);
  out.set([77, 86, 67, 77]);
  new DataView(out.buffer).setUint32(4, header.length, true);
  out.set(header, 8);
  set.frames.forEach((frame, i) => out.set(frame.subarray(0, plane), 8 + header.length + i * plane));
  return out;
}

export function unpackMasks(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length < 8 || data[0] !== 77 || data[1] !== 86 || data[2] !== 67 || data[3] !== 77) return null;
  const length = new DataView(data.buffer, data.byteOffset).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(data.subarray(8, 8 + length)));
  const plane = header.width * header.height;
  const at = 8 + length;
  if (data.length < at + plane * header.count) return null;
  const frames = Array.from({ length: header.count }, (_, i) => data.subarray(at + i * plane, at + (i + 1) * plane));
  return { ...header, frames };
}

/** Blends two alpha planes: a × (1 − w) + b × w. */
export function blendPlanes(a, b, w, out = new Uint8ClampedArray(a.length)) {
  if (w <= 0 || a === b) { out.set(a); return out; }
  const k = Math.round(w * 256);
  for (let i = 0; i < a.length; i += 1) out[i] = (a[i] * (256 - k) + b[i] * k) >> 8;
  return out;
}

// ───────────────────────── the sets in memory, and drawing

const sets = new Map(); // key → set (frames ready)
const listeners = new Set();

export const masks = {
  /** Keeps a finished set under its key (media id in set.mediaId). */
  add(key, set) { sets.set(key, { ...set, key }); for (const fn of listeners) fn(set.mediaId); },
  has: (key) => sets.has(key),
  get: (key) => sets.get(key) ?? null,
  /** Forgets every set of a media file (or all). */
  clear(mediaId = null) { for (const [key, set] of sets) if (!mediaId || set.mediaId === mediaId) sets.delete(key); },
  /** The set for a media file that covers source time `seconds`, preferring the densest. */
  find(mediaId, seconds) {
    let best = null;
    for (const set of sets.values()) if (set.mediaId === mediaId && covers(set, seconds) && (!best || (set.fps ?? 0) > (best.fps ?? 0))) best = set;
    return best;
  },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

const hasDom = () => typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined';
const makeCanvas = (w, h) => (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }));

/** The mask picture (white with the alpha) for a set at a source time: a small canvas, cached per frame pair. */
function maskCanvas(set, seconds) {
  const at = maskFrameAt(set, seconds);
  if (!at) return null;
  const w = Math.round(at.w * 8) / 8; // eight steps between two frames is smooth enough
  const id = `${at.a}:${at.b}:${w}`;
  if (set.drawn?.id === id) return set.drawn.canvas;
  const canvas = set.drawn?.canvas ?? makeCanvas(set.width, set.height);
  const ctx = canvas.getContext('2d');
  const image = set.drawn?.image ?? ctx.createImageData(set.width, set.height);
  const alpha = blendPlanes(set.frames[at.a], set.frames[at.b], w, set.drawn?.alpha);
  const px = image.data;
  for (let i = 0, j = 0; i < alpha.length; i += 1, j += 4) { px[j] = 255; px[j + 1] = 255; px[j + 2] = 255; px[j + 3] = alpha[i]; }
  ctx.putImageData(image, 0, 0);
  set.drawn = { id, canvas, image, alpha };
  return canvas;
}

const work = new Map(); // clip id → canvas the cut-out picture is drawn on

/**
 * The compositor's hook: the picture of a media clip with its background removed, when the clip asks
 * for it and its mask is ready; else the picture unchanged. `frame` is { image, width, height }.
 */
export function cutOut(clip, frame, t) {
  if (!frame || !clip?.removeBg || !clip.mediaId || !hasDom()) return frame;
  const seconds = clip.type === 'image' ? 0 : sourceTime(clip, t);
  const set = masks.find(clip.mediaId, seconds);
  if (!set) return frame;
  const mask = maskCanvas(set, seconds);
  if (!mask) return frame;
  const w = Math.max(1, Math.round(frame.width));
  const h = Math.max(1, Math.round(frame.height));
  let canvas = work.get(clip.id);
  if (!canvas || canvas.width !== w || canvas.height !== h) { canvas = makeCanvas(w, h); work.set(clip.id, canvas); }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(frame.image, 0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Soft edges: the small mask scaled up smoothly, and a little blur in proportion to the scale.
  const soft = Math.min(6, Math.max(0.5, (w / set.width) * 0.6));
  ctx.filter = `blur(${soft.toFixed(1)}px)`;
  ctx.drawImage(mask, 0, 0, w, h);
  ctx.restore();
  return { ...frame, image: canvas };
}

/** Drops the drawing canvases (after a project is closed). */
export function releaseCutOuts() { work.clear(); }
