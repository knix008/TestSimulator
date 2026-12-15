// Recording on this computer: the meeting as it looks (the shared screen large, or everyone in a grid,
// with names) and as it sounds (everyone mixed), as WebM. The desktop app writes it piece by piece to
// the recordings folder (record_begin / record_chunk / record_end), with the chat, the transcript and
// the notes beside it; the browser offers the file to download at the end.
//
// The same recording can go to the meeting server instead, piece by piece (POST /media/<sid>): a cloud
// recording, the server's live page, or a live stream the server sends on to a streaming service (which
// wants H.264 video: `mimes` names the formats to try, first that the browser can make).
import { hostBytes, host, isDesktop } from '../platform/api.js';
import { audioContext } from './media.js';

const W = 1280;
const H = 720;
const FPS = 20;

export const recordingSupported = () => Boolean(globalThis.MediaRecorder && HTMLCanvasElement.prototype.captureStream);

/**
 * sources() → { tiles: [{ video, name, screen, speaking, muted }], audio: [MediaStreamTrack] }.
 * onState({ recording, seconds, bytes, path, folder, error }).
 */
export class Recorder {
  constructor({ sources, title, onState, label, upload = null, mimes = null }) {
    this.upload = upload;
    this.mimes = mimes;
    this.sources = sources;
    this.title = title;
    this.onState = onState;
    this.label = label;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.mixed = new Map();
    /** How many lines of each stream (by its id) the recording shows now. */
    this.lines = new Map();
    this.chunks = [];
    this.bytes = 0;
    this.started = 0;
    this.paused = false;
    this.queue = Promise.resolve();
  }

  async start() {
    const ctx = audioContext();
    this.dest = ctx ? ctx.createMediaStreamDestination() : null;
    // A silent tone keeps the audio track alive when nobody speaks (some recorders stall otherwise).
    if (ctx) {
      const silent = ctx.createConstantSource();
      const g = ctx.createGain();
      g.gain.value = 0;
      silent.connect(g).connect(this.dest);
      silent.start();
      this.silent = silent;
    }
    this.mix();
    this.draw();
    this.timer = setInterval(() => { this.draw(); }, 1000 / FPS);
    this.mixTimer = setInterval(() => this.mix(), 1000);
    const video = this.canvas.captureStream(FPS).getVideoTracks()[0];
    const tracks = [video, ...(this.dest ? this.dest.stream.getAudioTracks() : [])];
    const type = (this.mimes ?? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']).find((m) => MediaRecorder.isTypeSupported(m));
    if (type === undefined) { this.stopDrawing(); throw new Error('record.noCodec'); }
    // A key frame every two seconds: a live viewer (or a streaming service) can start soon.
    this.recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: type, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 128_000, videoKeyFrameIntervalDuration: 2000 });
    this.type = type;
    if (this.upload) {
      // Pieces go to the server in order, one at a time.
    } else if (isDesktop()) {
      const begun = await host('record_begin', { title: this.title, ext: 'webm', offset: -new Date().getTimezoneOffset(), folder: null });
      this.id = begun.id;
      this.path = begun.path;
      this.folder = begun.folder;
    }
    this.recorder.ondataavailable = (event) => {
      if (!event.data?.size) return;
      this.bytes += event.data.size;
      if (this.upload) {
        const blob = event.data;
        this.queue = this.queue.then(() => sendPiece(this.upload, blob)).catch((error) => {
          // The server already ended the session (the meeting ended): the last pieces have nowhere to go.
          if (this.quiet) return;
          this.failed = String(error?.message ?? error);
          this.onState({ recording: true, error: this.failed });
        });
      } else if (isDesktop()) {
        const blob = event.data;
        this.queue = this.queue.then(async () => {
          const buffer = new Uint8Array(await blob.arrayBuffer());
          await hostBytes('record_chunk', buffer, { 'x-id': String(this.id) });
        }).catch((error) => this.onState({ recording: true, error: String(error?.message ?? error) }));
      } else {
        this.chunks.push(event.data);
      }
      this.report();
    };
    this.recorder.start(1000);
    this.started = Date.now();
    this.pauses = [];
    this.report();
  }

  /** How far into the recording a moment is (ms): the time it was paused is not in the file. */
  within(at) {
    let ms = at - this.started;
    for (const [from, to] of this.pauses ?? []) ms -= Math.max(0, Math.min(at, to ?? Infinity) - from);
    return ms;
  }

  report() { this.onState({ recording: true, paused: this.paused, seconds: Math.round((Date.now() - this.started) / 1000), bytes: this.bytes, path: this.path, folder: this.folder }); }

  pause(on) {
    if (!this.recorder) return;
    if (on !== this.paused) { if (on) this.pauses.push([Date.now(), null]); else { const last = this.pauses?.at(-1); if (last) last[1] ??= Date.now(); } }
    this.paused = on;
    if (on && this.recorder.state === 'recording') this.recorder.pause();
    if (!on && this.recorder.state === 'paused') this.recorder.resume();
    this.report();
  }

  /** Everyone's sound into the recording (people come and go: checked every second). */
  mix() {
    const ctx = audioContext();
    if (!ctx || !this.dest) return;
    const { audio } = this.sources();
    const live = new Set(audio.map((t) => t.id));
    for (const [id, node] of this.mixed) if (!live.has(id)) { node.disconnect(); this.mixed.delete(id); }
    for (const track of audio) {
      if (this.mixed.has(track.id) || track.readyState !== 'live') continue;
      try {
        const node = ctx.createMediaStreamSource(new MediaStream([track]));
        node.connect(this.dest);
        this.mixed.set(track.id, node);
      } catch { /* a track without sound yet */ }
    }
  }

  draw() {
    const { ctx } = this;
    const { tiles } = this.sources();
    this.lines.clear();
    ctx.fillStyle = '#111318';
    ctx.fillRect(0, 0, W, H);
    const screen = tiles.find((x) => x.screen && x.video?.videoWidth);
    if (screen) {
      const strip = tiles.filter((x) => x !== screen).slice(0, 6);
      const sh = strip.length ? 120 : 0;
      this.fit(screen.video, 0, 0, W, H - sh, true);
      const w = strip.length ? Math.min(213, W / strip.length) : 0;
      strip.forEach((tile, i) => this.tile(tile, i * w, H - sh, w, sh));
    } else {
      const n = Math.max(1, tiles.length);
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const w = W / cols;
      const hh = H / rows;
      tiles.forEach((tile, i) => this.tile(tile, (i % cols) * w, Math.floor(i / cols) * hh, w, hh));
    }
    ctx.fillStyle = 'rgba(229,72,77,0.92)';
    ctx.beginPath();
    ctx.arc(22, 22, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '600 15px "Segoe UI", "Malgun Gothic", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${this.label} · ${new Date().toLocaleTimeString()}`, 36, 22);
  }

  fit(video, x, y, w, h, contain) {
    const vw = video.videoWidth || 16;
    const vh = video.videoHeight || 9;
    const k = contain ? Math.min(w / vw, h / vh) : Math.max(w / vw, h / vh);
    if (video.srcObject?.id) this.lines.set(video.srcObject.id, Math.max(h, (w * 9) / 16));
    const dw = vw * k;
    const dh = vh * k;
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(x, y, w, h);
    this.ctx.clip();
    try { this.ctx.drawImage(video, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); } catch { /* no frame yet */ }
    this.ctx.restore();
  }

  tile(tile, x, y, w, h) {
    const { ctx } = this;
    const pad = 3;
    ctx.fillStyle = '#1d2027';
    ctx.fillRect(x + pad, y + pad, w - pad * 2, h - pad * 2);
    if (tile.video?.videoWidth && !tile.off) this.fit(tile.video, x + pad, y + pad, w - pad * 2, h - pad * 2, false);
    else {
      const r = Math.min(w, h) * 0.18;
      ctx.fillStyle = tile.color ?? '#3a6cf0';
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h / 2, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `600 ${Math.round(r)}px "Segoe UI", "Malgun Gothic", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((tile.name || '?').trim().slice(0, 1).toUpperCase(), x + w / 2, y + h / 2);
      ctx.textAlign = 'start';
    }
    if (tile.speaking) { ctx.strokeStyle = '#30a46c'; ctx.lineWidth = 3; ctx.strokeRect(x + pad + 1.5, y + pad + 1.5, w - pad * 2 - 3, h - pad * 2 - 3); }
    ctx.font = '600 13px "Segoe UI", "Malgun Gothic", sans-serif';
    const label = `${tile.muted ? '🔇 ' : ''}${tile.name}`;
    const tw = Math.min(w - 16, ctx.measureText(label).width + 12);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x + 8, y + h - 30, tw, 22);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 14, y + h - 19, tw - 10);
  }

  stopDrawing() {
    clearInterval(this.timer);
    clearInterval(this.mixTimer);
    for (const node of this.mixed.values()) node.disconnect();
    this.mixed.clear();
    try { this.silent?.stop(); } catch { /* stopped */ }
  }

  /** Stops; resolves with { path, folder, bytes } (desktop), { blob } (browser) or { bytes } (sent to the server). */
  async stop() {
    clearInterval(this.timer);
    clearInterval(this.mixTimer);
    if (!this.recorder) return {};
    const done = new Promise((resolve) => { this.recorder.onstop = resolve; });
    if (this.recorder.state !== 'inactive') this.recorder.stop();
    await done;
    await this.queue;
    for (const node of this.mixed.values()) node.disconnect();
    this.mixed.clear();
    try { this.silent?.stop(); } catch { /* stopped */ }
    this.onState({ recording: false });
    const times = { started: this.started, ended: Date.now(), within: (at) => this.within(at) };
    if (this.upload) return { bytes: this.bytes, error: this.failed };
    if (isDesktop()) {
      const end = await host('record_end', { id: this.id });
      return { path: end.path, folder: this.folder, bytes: end.bytes, ...times };
    }
    return { blob: new Blob(this.chunks, { type: 'video/webm' }), ...times };
  }
}

/** One piece of a recording to the meeting server: the desktop through its own connection (the
 *  server's certificate is checked there), the browser to the page's own server. */
async function sendPiece({ sid, token }, blob) {
  if (isDesktop()) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await hostBytes('meet_media_piece', bytes, { 'x-sid': sid, 'x-token': token });
    return;
  }
  const r = await fetch(`/media/${encodeURIComponent(sid)}`, { method: 'POST', headers: { 'X-Meet-Token': token }, body: blob });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `http.${r.status}`);
}

/** A file to the user: the desktop asks where (save_bytes_file), the browser downloads it. */
export async function saveBlob(blob, name) {
  if (isDesktop()) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return hostBytes('save_bytes_file', bytes, { 'x-name': encodeURIComponent(name) });
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return name;
}

/** Text to a file, the same way. */
export async function saveText(text, name) {
  if (isDesktop()) return host('save_text_file', { text, name });
  return saveBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), name);
}
