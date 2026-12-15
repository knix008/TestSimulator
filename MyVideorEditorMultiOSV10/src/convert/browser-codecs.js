// Codecs the WebAssembly FFmpeg cannot write (it crashes on VP9, and H.265 and AV1 do not end): there the
// browser's own encoder does the picture. FFmpeg first makes a nearly lossless copy with every filter
// applied, the browser encodes its pictures, FFmpeg puts them into the container with the sound.
import { openFrameReader } from '../media/frames.js';
import { t } from '../i18n.js';

const LEVELS = ['40', '50', '51', '31', '10'];
/** encoder of FFmpeg → what the browser calls it, and the plain file its chunks go into. */
export const BROWSER_CODECS = {
  'libvpx-vp9': { name: 'VP9', codecs: LEVELS.map((l) => `vp09.00.${l}.08`), fourcc: 'VP90', ext: 'ivf', crf: [20, 46] },
  libsvtav1: { name: 'AV1', codecs: ['av01.0.08M.08', 'av01.0.12M.08', 'av01.0.04M.08'], fourcc: 'AV01', ext: 'ivf', crf: [20, 50] },
  libx265: { name: 'H.265 / HEVC', codecs: ['hvc1.1.6.L120.B0', 'hev1.1.6.L120.B0', 'hvc1.1.6.L153.B0'], ext: 'hevc', hevc: { format: 'annexb' }, crf: [18, 36] },
};
BROWSER_CODECS['libaom-av1'] = BROWSER_CODECS.libsvtav1;

const PICTURE_OPTIONS = new Set(['-c:v', '-pix_fmt', '-g', '-preset', '-x265-params', '-tag:v', '-row-mt', '-cpu-used', '-deadline', '-crf', '-b:v', '-maxrate', '-bufsize', '-pass', '-passlogfile', '-profile:v', '-movflags', '-f']);
const valueOf = (args, key) => { const i = args.lastIndexOf(key); return i < 0 ? null : args[i + 1]; };
const kbps = (text) => (/k$/.test(text ?? '') ? Number(text.slice(0, -1)) * 1000 : Number(text) || 0);

/**
 * The two FFmpeg runs round the browser's encoder, or null when FFmpeg can do it alone.
 * args: one argument list that ends with the output. Answers { codec, crf, bitrate, keyframes, middle(path), last({ picture, middle }) }.
 */
export function splitForBrowser(args) {
  const codec = valueOf(args, '-c:v');
  if (!BROWSER_CODECS[codec] || args.includes('-still-picture')) return null;
  const start = args.lastIndexOf('-i') + 2;
  const output = args[args.length - 1];
  const rest = [];
  const subs = [];
  for (let i = start; i < args.length - 1; i += 1) {
    if (PICTURE_OPTIONS.has(args[i])) { i += 1; continue; }
    if (/^-(c:s|metadata:s:s|disposition:s):\d+$/.test(args[i])) { if (args[i].startsWith('-c:s')) rest.push(args[i], 'subrip'); subs.push(args[i], args[i + 1]); i += 1; continue; }
    rest.push(args[i]);
  }
  const keep = (key) => (args.includes(key) ? [key, valueOf(args, key)] : []);
  return {
    codec, crf: Number(valueOf(args, '-crf')) || 0, bitrate: kbps(valueOf(args, '-b:v')), keyframes: Number(valueOf(args, '-g')) || 0,
    middle: (path) => [...args.slice(0, start), ...rest, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv420p', '-bf', '0', '-f', 'matroska', path],
    last: ({ picture, middle, fps }) => [...(BROWSER_CODECS[codec].ext === 'hevc' ? ['-r', String(fps)] : []), '-i', picture, '-i', middle, '-map', '0:v:0', '-map', '1:a?', '-map', '1:s?', '-c', 'copy', ...subs, ...keep('-tag:v'), ...keep('-movflags'), ...keep('-f'), output],
  };
}

/** Bits per second for a quality: FFmpeg's crf has no counterpart here, so pixels and frames decide. */
export function bitrateOf({ width, height, fps, crf, range: [best, worst] }) {
  const q = crf ? (worst - Math.min(worst, Math.max(best, crf))) / (worst - best) : 0.6;
  return Math.round(width * height * Math.min(60, fps) * (0.018 + 0.15 * q * q));
}

/** Frames in an IVF file: header, then size + time + data of each. */
export class Ivf {
  constructor({ fourcc, width, height, fps }) {
    this.parts = [];
    this.count = 0;
    const head = new DataView(new ArrayBuffer(32));
    [...'DKIF'].forEach((c, i) => head.setUint8(i, c.charCodeAt(0)));
    head.setUint16(6, 32, true);
    [...fourcc].forEach((c, i) => head.setUint8(8 + i, c.charCodeAt(0)));
    head.setUint16(12, width, true);
    head.setUint16(14, height, true);
    head.setUint32(16, Math.round(fps * 1000), true);
    head.setUint32(20, 1000, true);
    this.head = head;
  }

  add(bytes, index) {
    const frame = new DataView(new ArrayBuffer(12));
    frame.setUint32(0, bytes.length, true);
    frame.setUint32(4, index, true);
    this.parts.push(frame.buffer, bytes);
    this.count += 1;
  }

  blob() { this.head.setUint32(24, this.count, true); return new Blob([this.head.buffer, ...this.parts]); }
}

async function configOf(def, width, height, fps, bitrate) {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const codec of def.codecs) for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
    const config = { codec, width, height, bitrate, framerate: fps, hardwareAcceleration, latencyMode: 'quality', bitrateMode: 'variable', ...(def.hevc ? { hevc: def.hevc } : {}) };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return config; } catch { /* the next one */ }
  }
  return null;
}

/** FFmpeg's encoders that do not work here, with a browser encoder in their place or not: the ones to leave out of the list. */
export async function missingCodecs() {
  const out = [];
  for (const [id, def] of Object.entries(BROWSER_CODECS)) if (!await configOf(def, 1280, 720, 30, 3e6)) out.push(id);
  return out;
}

/** Encodes the pictures of a file (the middle copy); answers { blob, ext }. Hooks: onProgress(0…1), signal. */
export async function encodeInBrowser(file, { codec, crf, bitrate, keyframes }, { fps, seconds }, { onProgress = () => {}, signal } = {}) {
  const def = BROWSER_CODECS[codec];
  const reader = await openFrameReader(file);
  try {
    const first = await reader.frameAt(0);
    const [width, height] = [first.displayWidth, first.displayHeight];
    const config = await configOf(def, width, height, fps, bitrate || bitrateOf({ width, height, fps, crf, range: def.crf }));
    if (!config) throw new Error(t('engine.noBrowserCodec', { name: def.name }));
    const ivf = def.fourcc ? new Ivf({ fourcc: def.fourcc, width, height, fps }) : null;
    const raw = [];
    let failure = null;
    let index = 0;
    const encoder = new VideoEncoder({
      output: (chunk) => { const bytes = new Uint8Array(chunk.byteLength); chunk.copyTo(bytes); if (ivf) ivf.add(bytes, Math.round((chunk.timestamp / 1e6) * fps)); else raw.push(bytes); },
      error: (error) => { failure = error; },
    });
    encoder.configure(config);
    const frames = Math.max(1, Math.round(seconds * fps));
    const every = keyframes || Math.max(1, Math.round(fps * 5));
    try {
      for (; index < frames; index += 1) {
        if (signal?.aborted) throw Object.assign(new Error(t('engine.stopped')), { name: 'AbortError' });
        if (failure) throw failure;
        const frame = new VideoFrame(await reader.frameAt((index + 0.5) / fps), { timestamp: Math.round((index / fps) * 1e6), duration: Math.round(1e6 / fps) });
        encoder.encode(frame, { keyFrame: index % every === 0 });
        frame.close();
        while (encoder.encodeQueueSize > 4) await new Promise((r) => { setTimeout(r, 1); });
        onProgress((index + 1) / frames);
      }
      await encoder.flush();
      if (failure) throw failure;
    } finally { if (encoder.state !== 'closed') encoder.close(); }
    return { ext: def.ext, blob: ivf ? ivf.blob() : new Blob(raw) };
  } finally { reader.close(); }
}

/** libopus overruns the small stack of the WebAssembly build: FFmpeg's own Opus encoder takes its place. */
export function gentle(args) {
  const at = args.indexOf('libopus');
  if (at < 0) return args;
  const out = [...args];
  out.splice(at, 1, 'opus', '-strict', '-2');
  const rate = out.indexOf('-b:a');
  if (rate > 0 && kbps(out[rate + 1]) < 24000) out[rate + 1] = '24k';
  return out;
}
