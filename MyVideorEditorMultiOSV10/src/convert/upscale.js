// A conversion with AI enlargement: the file is cut, cropped and repaired first, every picture then goes
// through the detail model, and the large version is put into the format wanted.
import { enhanceVideo, enlarge } from '../ai/video.js';
import { openFrameReader } from '../media/frames.js';
import { engine } from './engine.js';

/** What belongs to the edit of the file (done before enlarging) and not to the result. */
const EDIT_KEYS = ['from', 'to', 'crop', 'rotate', 'flipH', 'flipV', 'speed', 'volume', 'normalize', 'audioDenoise', 'noiseModel', 'audioTrack', 'stabilize', 'denoise', 'sharpen', 'deinterlace', 'brightness', 'contrast', 'saturation', 'grey', 'subtitles', 'logo', 'logoPlace', 'fontsDir', 'logos'];
const pick = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)));
const rest = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

/** Splits the options of a conversion: { edit, result }. */
export const splitOptions = (options) => ({ edit: pick(options, EDIT_KEYS), result: rest(options, EDIT_KEYS) });

async function canvasOf(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

/**
 * The enlarged source, ready for the last step. `run(format, options)`: converts the file with its
 * edits and answers a Blob; hooks: onProgress(0…1, secondsLeft), signal.
 */
export async function upscaled({ kind, name, scale, run }, { signal, onProgress = () => {} } = {}) {
  if (kind === 'image') {
    const small = await canvasOf(await run('png', {}));
    const large = await enlarge(small, scale, { signal, onProgress: (v) => onProgress(v) });
    const blob = await new Promise((resolve, reject) => { large.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture is too large.'))), 'image/png'); });
    return { name: `${name}.png`, file: new File([blob], `${name}.png`, { type: 'image/png' }) };
  }
  const clean = await run('mp4', { quality: 96, vcodec: 'h264', acodec: 'aac', audioBitrate: 256, hardware: false });
  const source = { name: 'clean.mp4', file: new File([clean], 'clean.mp4', { type: 'video/mp4' }) };
  const facts = await engine.probe(source);
  const url = URL.createObjectURL(source.file);
  const reader = await openFrameReader(url);
  try {
    const first = await reader.frameAt(0);
    const painter = { width: first.displayWidth, height: first.displayHeight, draw: async (ctx, w, h, seconds) => ctx.drawImage(await reader.frameAt(seconds), 0, 0, w, h) };
    const blob = await enhanceVideo({ painter, source, to: facts.duration, fps: facts.fps || 30, scale }, { signal, onProgress: ({ done, total, left }) => onProgress(done / total, left) });
    return { name: `${name}.mp4`, file: new File([blob], `${name}.mp4`, { type: 'video/mp4' }) };
  } finally { reader.close(); URL.revokeObjectURL(url); }
}

