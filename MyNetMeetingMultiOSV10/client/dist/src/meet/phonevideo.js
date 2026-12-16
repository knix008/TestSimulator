// Video of room systems that called in by SIP with H.264 (the server's sipvideo.rs).
//
// In: each frame of a room system's camera comes from the server (Annex B, base64); every window
// decodes it (WebCodecs) onto a canvas whose stream is the caller's picture in the meeting. A window
// that has to start (or start again) asks the room system for a key frame.
//
// Out: the meeting's phone bridge window (phone.js) also makes what the room systems see: the
// active speaker's picture (or its own camera), 640×360 at 15 frames a second, encoded as H.264 and
// sent to the server, which sends it on as RTP. A room system that lost a frame asks for a key frame.

const CODEC_IN = 'avc1.42E01F';
const OUT = { codec: 'avc1.42001f', width: 640, height: 360, bitrate: 600_000, framerate: 15, latencyMode: 'realtime', avc: { format: 'annexb' } };

const toBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export const roomVideoSupported = () => typeof globalThis.VideoDecoder === 'function';

/** The room systems' pictures in this window. */
export class RoomVideoIn {
  constructor({ send, changed }) {
    this.send = send;
    this.changed = changed;
    this.rooms = new Map();
  }

  input(id, b64, key) {
    if (!roomVideoSupported()) return;
    const r = this.rooms.get(id) ?? this.open(id);
    if (!r.started && !key) { this.askKey(r); return; }
    try {
      r.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: (r.ts += 66_666), data: toBytes(b64) }));
      r.started = true;
    } catch {
      this.restart(r);
    }
  }

  open(id) {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const r = { id, canvas, ctx: canvas.getContext('2d'), stream: canvas.captureStream(15), started: false, frames: 0, ts: 0, asked: 0, decoder: null };
    this.rooms.set(id, r);
    this.makeDecoder(r);
    this.askKey(r);
    return r;
  }

  makeDecoder(r) {
    r.decoder = new VideoDecoder({
      output: (frame) => {
        if (r.canvas.width !== frame.displayWidth || r.canvas.height !== frame.displayHeight) {
          r.canvas.width = frame.displayWidth;
          r.canvas.height = frame.displayHeight;
        }
        r.ctx.drawImage(frame, 0, 0);
        frame.close();
        r.frames += 1;
        if (r.frames === 1) this.changed(r.id);
      },
      error: () => this.restart(r),
    });
    r.decoder.configure({ codec: CODEC_IN, optimizeForLatency: true });
  }

  /** A broken picture: a new decoder, waiting for a key frame. */
  restart(r) {
    try { r.decoder.close(); } catch { /* closed already */ }
    r.started = false;
    this.makeDecoder(r);
    this.askKey(r);
  }

  askKey(r) {
    if (Date.now() - r.asked < 1000) return;
    r.asked = Date.now();
    this.send({ t: 'phoneKeyframe', id: r.id });
  }

  /** The caller's picture, once a frame came. */
  stream(id) {
    const r = this.rooms.get(id);
    return r && r.frames > 0 ? r.stream : null;
  }

  frames(id) { return this.rooms.get(id)?.frames ?? 0; }

  drop(id) {
    const r = this.rooms.get(id);
    if (!r) return;
    try { r.decoder.close(); } catch { /* closed already */ }
    for (const t of r.stream.getTracks()) t.stop();
    this.rooms.delete(id);
  }

  clear() { for (const id of [...this.rooms.keys()]) this.drop(id); }
}

/** What the room systems see, made by the phone bridge window. */
export class RoomVideoOut {
  /** `send`: to the server; `pick()`: the MediaStream to show now (or null); `callers()`: ids. */
  constructor({ send, pick, callers }) {
    this.send = send;
    this.pick = pick;
    this.callers = callers;
    this.encoder = null;
    this.timer = 0;
    this.needKey = true;
    this.sent = 0;
    this.count = 0;
  }

  get running() { return Boolean(this.timer); }

  async start() {
    if (this.timer || typeof globalThis.VideoEncoder !== 'function') return;
    const ok = await VideoEncoder.isConfigSupported(OUT).then((s) => s.supported, () => false);
    if (!ok || this.timer) return;
    this.canvas = Object.assign(document.createElement('canvas'), { width: OUT.width, height: OUT.height });
    this.ctx = this.canvas.getContext('2d');
    this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
    this.encoder = new VideoEncoder({
      output: (chunk) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        const d = toBase64(bytes);
        for (const id of this.callers()) this.send({ t: 'phoneVideoOut', id, d, key: chunk.type === 'key' });
        this.sent += 1;
      },
      error: () => { this.stop(); },
    });
    this.encoder.configure(OUT);
    this.needKey = true;
    this.timer = setInterval(() => this.frame(), 1000 / OUT.framerate);
  }

  keyFrame() { this.needKey = true; }

  frame() {
    if (!this.callers().length || !this.encoder || this.encoder.encodeQueueSize > 2) return;
    const stream = this.pick();
    if (this.video.srcObject !== stream) {
      this.video.srcObject = stream;
      if (stream) this.video.play().catch(() => {});
      this.needKey = true;
    }
    const { ctx, canvas } = this;
    ctx.fillStyle = '#101418';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const v = this.video;
    if (stream && v.readyState >= 2 && v.videoWidth) {
      const k = Math.min(canvas.width / v.videoWidth, canvas.height / v.videoHeight);
      const w = v.videoWidth * k;
      const h = v.videoHeight * k;
      ctx.drawImage(v, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    }
    const frame = new VideoFrame(canvas, { timestamp: Math.round(performance.now() * 1000) });
    // A key frame when asked, and every two seconds for a room system that joined late.
    const key = this.needKey || this.count % (OUT.framerate * 2) === 0;
    this.needKey = false;
    this.count += 1;
    this.encoder.encode(frame, { keyFrame: key });
    frame.close();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
    try { this.encoder?.close(); } catch { /* closed already */ }
    this.encoder = null;
    if (this.video) this.video.srcObject = null;
  }
}
