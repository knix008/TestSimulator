// The pictures of movie clips: decoded once, kept while there is room, and at hand for the compositor.
import { clipFramesFor } from '../core/nodes-clip.js';
import { withLight } from '../core/picturefile.js';
import { rgbaToLuma } from '../core/tracking.js';

const ROOM = 700 * 1024 * 1024; // Bytes of decoded frames kept.
const frames = new Map(); // key → frame, the least lately used first
let held = 0;
const videos = new Map(); // clip id → { url, video, turn }
const keyOf = (clip, n) => `${clip.id}|${n}|${(clip.kind === 'IMAGES' ? clip.frames[n]?.dataUrl : clip.dataUrl)?.length ?? 0}`;

const sizeOf = (f) => f.rgba.length + (f.data?.byteLength ?? 0);
const keep = (key, frame) => {
  frames.set(key, frame);
  held += sizeOf(frame);
  for (const [k, f] of frames) { if (held <= ROOM || k === key) break; frames.delete(k); held -= sizeOf(f); }
  return frame;
};
/** A frame that is decoded already, or null. */
export function heldClipFrame(clip, n) {
  const frame = frames.get(keyOf(clip, n));
  return frame ?? null;
}
/** The frames of a clip that are decoded, and how many as large would fit. */
export const heldClipFrames = (clip, count) => Array.from({ length: count }, (_, n) => n).filter((n) => frames.has(keyOf(clip, n)));
export const roomForFrames = (clip) => Math.max(1, Math.floor(ROOM / ((clip.width || 1920) * (clip.height || 1080) * (clip.frames?.[0]?.file ? 20 : 4))));
/** Lets go of everything read of a clip, so that it is read anew. */
export function forgetClip(clip) {
  for (const [key, f] of frames) if (key.startsWith(`${clip.id}|`)) { frames.delete(key); held -= sizeOf(f); }
  videos.get(clip.id)?.video.removeAttribute('src');
  videos.delete(clip.id);
}

function read(source, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(source, 0, 0);
  const { data } = g.getImageData(0, 0, width, height);
  return { width, height, rgba: data, get luma() { const { luma } = rgbaToLuma(this); Object.defineProperty(this, 'luma', { value: luma }); return luma; } };
}
async function videoOf(clip) {
  let entry = videos.get(clip.id);
  if (entry?.url === clip.dataUrl) return entry;
  const video = Object.assign(document.createElement('video'), { src: clip.dataUrl, muted: true, preload: 'auto' });
  entry = { url: clip.dataUrl, video, turn: Promise.resolve(), ready: new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error('This video cannot be read')); }) };
  videos.set(clip.id, entry);
  return entry;
}
/** A clip's frame (counted from 0) as { width, height, rgba, luma }, with the light of a floating point file as `data`; null outside the clip. */
export async function clipFrame(clip, n) {
  const key = keyOf(clip, n);
  const had = frames.get(key);
  if (had) { frames.delete(key); frames.set(key, had); return had; }
  if (clip.kind === 'IMAGES') {
    const entry = clip.frames[n];
    if (!entry?.dataUrl) return null;
    const image = new Image();
    image.src = entry.dataUrl;
    await image.decode();
    return frames.get(key) ?? keep(key, withLight(entry, read(image, image.naturalWidth, image.naturalHeight)));
  }
  if (n < 0 || n >= (clip.length ?? 0) || !clip.dataUrl) return null;
  const entry = await videoOf(clip);
  await entry.ready;
  // One video goes to one place at a time: each request waits for the one before it.
  const mine = entry.turn.then(async () => {
    if (frames.get(key)) return frames.get(key);
    const { video } = entry;
    const time = (n + 0.5) / (clip.fps || 24);
    if (Math.abs(video.currentTime - time) > 1e-4) await new Promise((resolve, reject) => { video.onseeked = resolve; video.onerror = () => reject(new Error('This video cannot be read')); video.currentTime = Math.min(time, Math.max(0, video.duration - 1e-3)); });
    return keep(key, read(video, video.videoWidth, video.videoHeight));
  });
  entry.turn = mine.catch(() => {});
  return mine;
}

/** Decodes what the document's compositor will read at its current frame; a clip that cannot be read comes out clear. */
export async function loadCompositorFrames(doc) {
  if (!doc.compositorEnabled || !doc.compositor) return;
  for (const [clip, n] of clipFramesFor(doc)) await clipFrame(clip, n).catch((error) => console.warn(error));
}
