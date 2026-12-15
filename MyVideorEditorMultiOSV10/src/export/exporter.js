// Making the finished file: every frame drawn by the same compositor as the preview, encoded with
// the platform's encoders (WebCodecs) and packed by our own muxers — MP4 (H.264 + AAC), WebM
// (VP9 + Opus), GIF, sound only (WAV) or one picture (PNG). Where WebCodecs is missing, the canvas
// is recorded in real time instead (MediaRecorder): slower, but it works everywhere.
import { clipEnd, mediaOf, projectDuration, sourceTime } from '../domain/project.js';
import { frameAt } from '../domain/timeline.js';
import { Compositor } from '../render/compositor.js';
import { GlEffects } from '../render/effects-gl.js';
import { FrameSources } from '../media/player.js';
import { mixProject, MIX_RATE } from '../media/audio.js';
import { openFrameReader } from '../media/frames.js';
import { Mp4Muxer } from './mp4.js';
import { WebmMuxer } from './webm.js';
import { GifEncoder } from './gif.js';
import { audioBufferToWav } from './wav.js';

export const EXPORT_FORMATS = [
  { id: 'mp4', ext: 'mp4', mime: 'video/mp4', icon: 'fileVideo' },
  { id: 'webm', ext: 'webm', mime: 'video/webm', icon: 'fileVideo' },
  { id: 'gif', ext: 'gif', mime: 'image/gif', icon: 'fileImage' },
  { id: 'wav', ext: 'wav', mime: 'audio/wav', icon: 'fileAudio' },
  { id: 'png', ext: 'png', mime: 'image/png', icon: 'fileImage' },
];
export const formatById = (id) => EXPORT_FORMATS.find((f) => f.id === id) ?? EXPORT_FORMATS[0];

/** Output heights offered (the short side for tall videos). */
export const RESOLUTIONS = [360, 480, 720, 1080, 1440, 2160];
export const QUALITIES = ['low', 'medium', 'high'];
const BITS_PER_PIXEL = { low: 0.06, medium: 0.1, high: 0.16 };
const AUDIO_BITRATE = { low: 96_000, medium: 128_000, high: 192_000 };
export const GIF_MAX = { seconds: 30, side: 640, fps: 15 };

const even = (v) => Math.max(2, Math.round(v / 2) * 2);

/** The output size for a chosen resolution (the short side of the project scaled to `res`). */
export function outputSize(project, res) {
  const k = res / Math.min(project.width, project.height);
  return { width: even(project.width * k), height: even(project.height * k) };
}

/** The video bitrate for a size, frame rate and quality. */
export const videoBitrate = (width, height, fps, quality = 'medium') => Math.round(width * height * fps * (BITS_PER_PIXEL[quality] ?? 0.1));

/** An estimate of the file size in bytes. */
export function estimateSize(project, { format, resolution, quality, fps, range }) {
  const seconds = (range ? range.to - range.from : projectDuration(project)) || 0;
  if (format === 'wav') return seconds * MIX_RATE * 4;
  if (format === 'png') { const s = outputSize(project, resolution); return s.width * s.height * 1.2; }
  if (format === 'gif') { const s = outputSize(project, Math.min(resolution, GIF_MAX.side)); return Math.min(seconds, GIF_MAX.seconds) * GIF_MAX.fps * s.width * s.height * 0.25; }
  const s = outputSize(project, resolution);
  return (seconds * (videoBitrate(s.width, s.height, fps ?? project.fps, quality) + AUDIO_BITRATE[quality])) / 8;
}

const H264 = ['avc1.640033', 'avc1.640028', 'avc1.4d0028', 'avc1.42e01f', 'avc1.42001f'];
const VP9 = ['vp09.00.40.08', 'vp09.00.31.08', 'vp09.00.10.08', 'vp8'];

async function findVideoConfig(format, width, height, fps, bitrate) {
  if (typeof VideoEncoder === 'undefined') return null;
  const codecs = format === 'mp4' ? H264 : VP9;
  for (const codec of codecs) {
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
      const config = { codec, width, height, bitrate, framerate: fps, hardwareAcceleration, latencyMode: 'quality', bitrateMode: 'variable' };
      if (format === 'mp4') config.avc = { format: 'avc' };
      try {
        const { supported, config: ok } = await VideoEncoder.isConfigSupported(config);
        if (supported) return ok ?? config;
      } catch { /* next */ }
    }
  }
  return null;
}

async function findAudioConfig(format, bitrate) {
  if (typeof AudioEncoder === 'undefined') return null;
  const codec = format === 'mp4' ? 'mp4a.40.2' : 'opus';
  const config = { codec, sampleRate: MIX_RATE, numberOfChannels: 2, bitrate };
  if (format === 'mp4') config.aac = { format: 'aac' };
  try {
    const { supported } = await AudioEncoder.isConfigSupported(config);
    return supported ? config : null;
  } catch { return null; }
}

/** Which formats can be made here, and how (encoder or real-time recording). */
export async function exportSupport() {
  const out = {};
  for (const format of ['mp4', 'webm']) {
    const video = await findVideoConfig(format, 1280, 720, 30, 4_000_000);
    const audio = await findAudioConfig(format, 128_000);
    const record = typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(format === 'mp4' ? 'video/mp4' : 'video/webm');
    out[format] = { encoder: Boolean(video), audio: Boolean(audio), record: Boolean(record), ok: Boolean(video) || Boolean(record) };
  }
  out.gif = { ok: true };
  out.wav = { ok: typeof OfflineAudioContext !== 'undefined' };
  out.png = { ok: true };
  return out;
}

/**
 * Frames for export: video clips through a WebCodecs reader (fast, exact) where the file allows it,
 * else the element seeked to each frame.
 */
class ExportSources {
  constructor(library, project) {
    this.library = library;
    this.project = project;
    this.fallback = new FrameSources(library, project);
    this.readers = new Map(); // clip id → Promise<FrameReader|null>
    this.current = new Map(); // clip id → VideoFrame
  }

  reader(clip) {
    if (!this.readers.has(clip.id)) {
      this.readers.set(clip.id, (async () => {
        const media = mediaOf(this.project, clip);
        const url = media && await this.library.url(media);
        if (!url) return null;
        try { return await openFrameReader(url); } catch { return null; }
      })());
    }
    return this.readers.get(clip.id);
  }

  async prepare(t) {
    const fast = new Set();
    this.current.clear();
    for (const item of frameAt(this.project, t)) {
      for (const clip of [item.clip, item.partner]) {
        if (clip?.type !== 'video') continue;
        const reader = await this.reader(clip);
        const local = Math.min(Math.max(t, clip.start), clipEnd(clip) - 1e-3);
        const frame = reader ? await reader.frameAt(sourceTime(clip, local)).catch(() => null) : null;
        if (frame) { this.current.set(clip.id, frame); fast.add(clip.id); }
      }
    }
    await this.fallback.prepare(t, fast); // pictures, and videos without a reader
  }

  frame(clip, t) {
    const frame = this.current.get(clip.id);
    if (frame) return { image: frame, width: frame.displayWidth, height: frame.displayHeight };
    return this.fallback.frame(clip, t);
  }

  async close() {
    for (const promise of this.readers.values()) (await promise)?.close();
    this.readers.clear();
    this.current.clear();
  }
}

/** Planar f32 AudioData chunks of an AudioBuffer (1024 frames each, as AAC and Opus like). */
function* audioChunks(buffer, from = 0) {
  const frames = 4800;
  const channels = Math.min(2, buffer.numberOfChannels);
  const data = Array.from({ length: channels }, (_, i) => buffer.getChannelData(i));
  for (let at = 0; at < buffer.length; at += frames) {
    const n = Math.min(frames, buffer.length - at);
    const planar = new Float32Array(n * 2);
    planar.set(data[0].subarray(at, at + n), 0);
    planar.set((data[1] ?? data[0]).subarray(at, at + n), n);
    yield new AudioData({ format: 'f32-planar', sampleRate: buffer.sampleRate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(((at / buffer.sampleRate) + from) * 1e6), data: planar });
  }
}

const aborted = () => new DOMException('aborted', 'AbortError');

/**
 * Exports the project. Options: format, resolution, quality, fps, range { from, to }, time (for png).
 * Hooks: onProgress({ stage: 'audio'|'video'|'mux', value: 0…1, frame, frames }), signal (AbortSignal).
 * Returns { bytes: Uint8Array, mime, ext, method: 'encoder'|'record' }.
 */
export async function exportProject(project, library, options = {}, { onProgress = () => {}, signal } = {}) {
  const format = formatById(options.format);
  const range = options.range ?? { from: 0, to: projectDuration(project) };
  if (format.id === 'wav') {
    const buffer = await mixProject(project, library, { range, signal, onProgress: (v) => onProgress({ stage: 'audio', value: v }) });
    if (!buffer) throw Object.assign(new Error('no sound'), { code: 'noSound' });
    return { bytes: audioBufferToWav(buffer), mime: format.mime, ext: format.ext, method: 'encoder' };
  }
  if (format.id === 'png') return { bytes: await snapshot(project, library, options.time ?? 0, options.resolution ?? 1080), mime: format.mime, ext: format.ext, method: 'encoder' };
  if (range.to - range.from <= 0) throw Object.assign(new Error('empty'), { code: 'empty' });
  if (format.id === 'gif') return { bytes: await exportGif(project, library, options, range, onProgress, signal), mime: format.mime, ext: format.ext, method: 'encoder' };

  const fps = options.fps ?? project.fps;
  const { width, height } = outputSize(project, options.resolution ?? 1080);
  const quality = options.quality ?? 'medium';
  const videoConfig = await findVideoConfig(format.id, width, height, fps, videoBitrate(width, height, fps, quality));
  if (!videoConfig) return recordRealtime(project, library, { ...options, width, height, fps, range, format }, { onProgress, signal });

  // Sound first (it is quick), so a failure shows before the long part.
  const audioConfig = await findAudioConfig(format.id, AUDIO_BITRATE[quality]);
  const mixed = audioConfig ? await mixProject(project, library, { range, signal, onProgress: (v) => onProgress({ stage: 'audio', value: v }) }) : null;
  const muxer = format.id === 'mp4'
    ? new Mp4Muxer({ video: { width, height, timescale: 90000 }, audio: mixed ? { sampleRate: MIX_RATE, channels: 2 } : null })
    : new WebmMuxer({ video: { width, height, codec: videoConfig.codec.startsWith('vp8') ? 'V_VP8' : 'V_VP9', frameRate: fps }, audio: mixed ? { sampleRate: MIX_RATE, channels: 2, codec: 'A_OPUS' } : null });

  let failure = null;
  const videoEncoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { failure = e; } });
  videoEncoder.configure(videoConfig);
  if (mixed) {
    const audioEncoder = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => { failure = e; } });
    audioEncoder.configure(audioConfig);
    for (const data of audioChunks(mixed)) { audioEncoder.encode(data); data.close(); }
    await audioEncoder.flush();
    audioEncoder.close();
  }

  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
  const gl = new GlEffects();
  const compositor = new Compositor({ gl: gl.ready ? gl : null });
  const sources = new ExportSources(library, project);
  const frames = Math.max(1, Math.round((range.to - range.from) * fps));
  const scale = width / project.width;
  const keyEvery = Math.max(1, Math.round(fps * 2));
  try {
    for (let i = 0; i < frames; i += 1) {
      if (signal?.aborted) throw aborted();
      if (failure) throw failure;
      const t = range.from + i / fps;
      await sources.prepare(t);
      compositor.draw(ctx, project, t, { sources, scale });
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i / fps) * 1e6), duration: Math.round(1e6 / fps) });
      videoEncoder.encode(frame, { keyFrame: i % keyEvery === 0 });
      frame.close();
      while (videoEncoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
      onProgress({ stage: 'video', value: (i + 1) / frames, frame: i + 1, frames });
    }
    await videoEncoder.flush();
    if (failure) throw failure;
  } finally {
    if (videoEncoder.state !== 'closed') videoEncoder.close();
    await sources.close();
    gl.dispose();
  }
  onProgress({ stage: 'mux', value: 1 });
  return { bytes: muxer.finalize(), mime: format.mime, ext: format.ext, method: 'encoder' };
}

/**
 * Pictures into an MP4 without sound: `draw(index)` answers the canvas of a frame. For a video whose
 * every picture was worked on (ai/video.js); the sound is copied next to it afterwards.
 */
export async function encodeFrames({ width, height, fps, frames, draw, quality = 'high' }, { onProgress = () => {}, signal } = {}) {
  const config = await findVideoConfig('mp4', width, height, fps, videoBitrate(width, height, fps, quality));
  if (!config) throw Object.assign(new Error(`${width} × ${height}`), { code: 'noEncoder' });
  const muxer = new Mp4Muxer({ video: { width, height, timescale: 90000 } });
  let failure = null;
  const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (error) => { failure = error; } });
  encoder.configure(config);
  try {
    for (let i = 0; i < frames; i += 1) {
      if (signal?.aborted) throw aborted();
      if (failure) throw failure;
      const frame = new VideoFrame(await draw(i), { timestamp: Math.round((i / fps) * 1e6), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % Math.max(1, Math.round(fps * 2)) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 2) await new Promise((r) => setTimeout(r, 1));
      onProgress(i + 1, frames);
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally { if (encoder.state !== 'closed') encoder.close(); }
  return muxer.finalize();
}

/** One frame as PNG bytes (the short side `resolution`). */
export async function snapshot(project, library, t, resolution = 1080) {
  const { width, height } = outputSize(project, resolution);
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const gl = new GlEffects();
  const compositor = new Compositor({ gl: gl.ready ? gl : null });
  // Its own reader where the file allows it: the preview keeps moving its video elements.
  const sources = new ExportSources(library, project);
  try {
    await sources.prepare(t);
    compositor.draw(canvas.getContext('2d'), project, t, { sources, scale: width / project.width });
  } finally {
    await sources.close();
    gl.dispose();
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

async function exportGif(project, library, options, range, onProgress, signal) {
  const fps = Math.min(GIF_MAX.fps, options.fps ?? GIF_MAX.fps);
  const to = Math.min(range.to, range.from + GIF_MAX.seconds);
  const { width, height } = outputSize(project, Math.min(options.resolution ?? 480, GIF_MAX.side));
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const gl = new GlEffects();
  const compositor = new Compositor({ gl: gl.ready ? gl : null });
  const sources = new ExportSources(library, project);
  const gif = new GifEncoder({ width, height, loop: 0, colors: 256, dither: options.quality === 'high' });
  const frames = Math.max(1, Math.round((to - range.from) * fps));
  try {
    for (let i = 0; i < frames; i += 1) {
      if (signal?.aborted) throw aborted();
      const t = range.from + i / fps;
      await sources.prepare(t);
      compositor.draw(ctx, project, t, { sources, scale: width / project.width });
      gif.addFrame(ctx.getImageData(0, 0, width, height).data, 1000 / fps);
      onProgress({ stage: 'video', value: (i + 1) / frames, frame: i + 1, frames });
      if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    await sources.close();
    gl.dispose();
  }
  return gif.finish();
}

/**
 * Without WebCodecs: the frames are drawn in real time on a canvas and recorded with the sound,
 * which plays from the mixed buffer into the recording (not to the speakers).
 */
async function recordRealtime(project, library, { width, height, fps, range, format, quality }, { onProgress, signal }) {
  const type = [format.id === 'mp4' ? 'video/mp4' : 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported?.(t));
  if (!type) throw Object.assign(new Error('no encoder'), { code: 'noEncoder' });
  const mixed = await mixProject(project, library, { range, signal, onProgress: (v) => onProgress({ stage: 'audio', value: v }) });
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const gl = new GlEffects();
  const compositor = new Compositor({ gl: gl.ready ? gl : null });
  const sources = new FrameSources(library, project);
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0];
  let audioContext = null;
  let startAudio = null;
  if (mixed) {
    audioContext = new AudioContext({ sampleRate: mixed.sampleRate });
    const dest = audioContext.createMediaStreamDestination();
    const node = audioContext.createBufferSource();
    node.buffer = mixed;
    node.connect(dest);
    for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
    startAudio = () => node.start();
  }
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: videoBitrate(width, height, fps, quality) });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start(1000);
  startAudio?.();
  const frames = Math.max(1, Math.round((range.to - range.from) * fps));
  const began = performance.now();
  try {
    for (let i = 0; i < frames; i += 1) {
      if (signal?.aborted) throw aborted();
      const t = range.from + i / fps;
      await sources.prepare(t);
      compositor.draw(ctx, project, t, { sources, scale: width / project.width });
      track.requestFrame?.();
      onProgress({ stage: 'video', value: (i + 1) / frames, frame: i + 1, frames });
      // Hold to real time: the recording's clock is the wall clock.
      const wait = began + ((i + 1) / fps) * 1000 - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  } finally {
    recorder.stop();
    await stopped;
    audioContext?.close().catch(() => {});
    for (const t of stream.getTracks()) t.stop();
    gl.dispose();
  }
  const blob = new Blob(chunks, { type });
  const ext = type.includes('mp4') ? 'mp4' : 'webm';
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: type.split(';')[0], ext, method: 'record' };
}
