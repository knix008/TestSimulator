// Video through the detail model: every picture is cleaned and enlarged (ai/photo.js), then put back
// together with the sound of the original. Slow on a computer without a fast processor, so the length
// is told beforehand (secondsFor) and it can be stopped.
import { encodeFrames } from '../export/exporter.js';
import { engine } from '../convert/engine.js';
import { upscalePhoto } from './photo.js';

/** The longest side an encoder here takes. */
export const MAX_SIDE = 4096;
export const SCALES = [1, 2, 4, 8];
const even = (v) => Math.max(2, Math.round(v / 2) * 2);

/** Size of the result: `scale` times, at most MAX_SIDE. */
export function enhancedSize(width, height, scale) {
  const k = Math.min(scale, MAX_SIDE / Math.max(width, height));
  return { width: even(width * k), height: even(height * k), scale: k };
}

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

/** One picture `scale` times as large (8: twice through the model). */
export async function enlarge(canvas, scale, options = {}) {
  if (scale <= 4) return upscalePhoto(canvas, scale, options);
  const half = await upscalePhoto(canvas, scale / 4, { ...options, onProgress: (v) => options.onProgress?.(v * 0.1) });
  return upscalePhoto(half, 4, { ...options, onProgress: (v) => options.onProgress?.(0.1 + v * 0.9) });
}

/**
 * `painter`: { width, height, draw(ctx, w, h, seconds) } of the video; `source`: its file, for the sound.
 * Hooks: onProgress({ done, total, left }), signal. Answers the Blob of an MP4.
 */
export async function enhanceVideo({ painter, source, from = 0, to, fps = 30, scale = 2 }, { onProgress = () => {}, signal } = {}) {
  const out = enhancedSize(painter.width, painter.height, scale);
  const frames = Math.max(1, Math.round((to - from) * fps));
  const small = canvasOf(painter.width, painter.height);
  const ctx = small.getContext('2d', { willReadFrequently: true });
  const large = canvasOf(out.width, out.height);
  const big = large.getContext('2d');
  big.imageSmoothingQuality = 'high';
  const t0 = performance.now();
  const bytes = await encodeFrames({
    width: out.width, height: out.height, fps, frames,
    draw: async (i) => {
      await painter.draw(ctx, painter.width, painter.height, from + (i + 0.5) / fps);
      const picture = await enlarge(small, Math.min(scale, 4), { signal });
      big.drawImage(picture, 0, 0, out.width, out.height);
      return large;
    },
  }, { signal, onProgress: (done, total) => onProgress({ done, total, left: ((performance.now() - t0) / 1000 / done) * (total - done) }) });
  const silent = new File([bytes], 'picture.mp4', { type: 'video/mp4' });
  const facts = await engine.probe(source);
  if (!facts.hasAudio) return silent;
  const result = await engine.run({
    inputs: [{ name: silent.name, file: silent }, source], target: { ext: 'mp4' }, type: 'video/mp4', seconds: to - from, signal,
    build: ({ inputs, output }) => [['-i', inputs[0], '-ss', String(from), '-t', String(to - from), '-i', inputs[1], '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', output]],
  });
  return engine.blob(result, 'video/mp4');
}
