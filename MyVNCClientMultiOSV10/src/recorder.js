// A session's screen saved as a video (WebM): the canvas the remote screen is drawn on is recorded
// as it changes. In the desktop app the file is picked first and every second's piece is added to it
// (record_start / record_append), so a long recording never piles up in memory; in a browser the
// pieces are kept and downloaded when the recording stops.

import { invoke, invokeRaw } from './platform/tauriapi.js';

/** The recorder's formats, best first; the first one the platform has is used. */
export const VIDEO_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
export const VIDEO_FPS = 30;
/** A piece is handed over this often (milliseconds). */
export const PIECE_MS = 1000;

export const videoType = () => VIDEO_TYPES.find((type) => globalThis.MediaRecorder?.isTypeSupported?.(type)) ?? '';
export const canRecord = () => Boolean(globalThis.MediaRecorder && videoType() && globalThis.HTMLCanvasElement?.prototype.captureStream);

/** "0:07", "12:30", "1:02:03". */
export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export class SessionRecorder {
  /**
   * Starts recording `canvas`. Desktop: asks where to save first; resolves null when no file was
   * chosen. `name` is the file's suggested name (without .webm); `path` skips the save dialog.
   */
  static async start(canvas, name, { desktop, path: given = null }) {
    if (!canRecord()) throw new Error('recordUnavailable');
    let path = null;
    if (desktop) {
      path = await invoke('record_start', { name, path: given });
      if (!path) return null;
    }
    const recorder = new SessionRecorder(canvas, name, path);
    recorder.begin();
    return recorder;
  }

  constructor(canvas, name, path) {
    this.canvas = canvas;
    this.name = name;
    this.path = path;
    this.parts = [];
    this.bytes = 0;
    this.writing = Promise.resolve();
    this.error = null;
    this.startedAt = 0;
  }

  begin() {
    this.stream = this.canvas.captureStream(VIDEO_FPS);
    this.media = new MediaRecorder(this.stream, { mimeType: videoType(), videoBitsPerSecond: 8_000_000 });
    this.media.addEventListener('dataavailable', (event) => this.piece(event.data));
    this.media.start(PIECE_MS);
    this.startedAt = Date.now();
  }

  get seconds() { return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0; }

  piece(blob) {
    if (!blob?.size) return;
    this.bytes += blob.size;
    if (!this.path) { this.parts.push(blob); return; }
    this.writing = this.writing.then(async () => {
      const data = new Uint8Array(await blob.arrayBuffer());
      await invokeRaw('record_append', data, { 'x-path': encodeURIComponent(this.path) });
    }).catch((error) => { this.error = error; });
  }

  /** Stops and finishes the file. Resolves { path, bytes, seconds }. */
  async stop() {
    const seconds = this.seconds;
    if (this.media && this.media.state !== 'inactive') {
      await new Promise((resolve) => { this.media.addEventListener('stop', resolve, { once: true }); this.media.stop(); });
    }
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    await this.writing;
    if (this.error) throw this.error;
    let path = this.path;
    if (!path) {
      path = `${this.name}.webm`;
      const url = URL.createObjectURL(new Blob(this.parts, { type: 'video/webm' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = path;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      this.parts = [];
    }
    return { path, bytes: this.bytes, seconds };
  }
}
