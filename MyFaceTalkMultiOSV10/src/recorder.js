// Call recording, in the main page. While a call is connected it draws one picture (the other side's
// video, or their name card in a voice call, with my own camera small in the corner), mixes both voices,
// and records them with MediaRecorder (WebM). Every second the next piece goes to the core over the
// page's WebSocket (`<recording id><bytes>`); the core writes the file, so a crash keeps what was sent.
// The other side is told (call.param { rec }) and shows that the call is being recorded.

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 15;
const SLICE_MS = 1000;

function pickMime() {
  const kinds = ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"];
  return kinds.find((k) => window.MediaRecorder?.isTypeSupported?.(k)) ?? "";
}

function hiddenVideo(stream) {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.autoplay = true;
  if (stream) {
    v.srcObject = stream;
    v.play?.().catch(() => {});
  }
  return v;
}

/** Draws `video` to fill the box (cropping what sticks out), like object-fit: cover. */
function cover(ctx, video, x, y, w, h, mirror = false) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const scale = Math.max(w / vw, h / vh);
  const sw = w / scale;
  const sh = h / scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  if (mirror) {
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, w, h);
  } else {
    ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, x, y, w, h);
  }
  ctx.restore();
}

const clock = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export class CallRecorder {
  /**
   * @param client CoreClient
   * @param media CallMedia (its local and remote streams)
   * @param onChange () => void, when recording starts or stops
   */
  constructor(client, media, onChange) {
    this.client = client;
    this.media = media;
    this.onChange = onChange;
    this.rec = null;
    /** Calls the user stopped by hand (auto recording does not start them again). */
    this.stoppedByUser = new Set();
  }

  get active() {
    return !!this.rec;
  }

  get callId() {
    return this.rec?.callId ?? null;
  }

  /** Seconds recorded so far. */
  get seconds() {
    return this.rec ? (Date.now() - this.rec.started) / 1000 : 0;
  }

  static supported() {
    return !!window.MediaRecorder && !!HTMLCanvasElement.prototype.captureStream && !!pickMime();
  }

  /** Starts recording `call` (connected). `label`: { name, sub } for the name card of a voice call. */
  async start(call, label) {
    if (this.rec || this.starting) return;
    if (!CallRecorder.supported()) throw new Error("unsupported");
    this.starting = true;
    try {
      const { id } = await this.client.op("rec.start", { call: call.id, video: !!(call.video || call.peerVideo) });
      const canvas = document.createElement("canvas");
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      const ctx = canvas.getContext("2d");
      const ac = new AudioContext();
      const mix = ac.createMediaStreamDestination();
      const rec = {
        id,
        idBytes: new TextEncoder().encode(id),
        callId: call.id,
        label,
        started: Date.now(),
        canvas,
        ctx,
        ac,
        mix,
        sources: new Map(),
        remote: hiddenVideo(this.media.remote),
        local: hiddenVideo(null),
        localIds: "",
        queue: Promise.resolve(),
        timer: 0,
        recorder: null,
      };
      this.rec = rec;
      this.draw();
      rec.timer = setInterval(() => this.draw(), 1000 / FPS);
      const stream = new MediaStream([canvas.captureStream(FPS).getVideoTracks()[0], mix.stream.getAudioTracks()[0]]);
      rec.recorder = new MediaRecorder(stream, { mimeType: pickMime(), videoBitsPerSecond: 2_000_000, audioBitsPerSecond: 128_000 });
      rec.recorder.ondataavailable = (e) => {
        if (!e.data?.size) return;
        // In order: each piece waits for the one before it.
        rec.queue = rec.queue.then(async () => {
          const bytes = new Uint8Array(await e.data.arrayBuffer());
          const out = new Uint8Array(rec.idBytes.length + bytes.length);
          out.set(rec.idBytes);
          out.set(bytes, rec.idBytes.length);
          this.client.sendBinary(out);
        });
      };
      rec.recorder.start(SLICE_MS);
      if (ac.state === "suspended") ac.resume().catch(() => {});
      this.tellPeer(true);
      this.onChange();
    } finally {
      this.starting = false;
    }
  }

  /** Stops and files the recording. Resolves with the saved recording (or null). */
  async stop() {
    const rec = this.rec;
    if (!rec) return null;
    this.rec = null;
    const duration = Math.round((Date.now() - rec.started) / 1000);
    await new Promise((resolve) => {
      if (rec.recorder.state === "inactive") return resolve();
      rec.recorder.onstop = resolve;
      rec.recorder.stop();
    });
    await rec.queue;
    clearInterval(rec.timer);
    for (const track of rec.recorder.stream.getTracks()) track.stop();
    rec.ac.close().catch(() => {});
    rec.remote.srcObject = null;
    rec.local.srcObject = null;
    this.tellPeer(false, rec.callId);
    this.onChange();
    return this.client.op("rec.stop", { id: rec.id, duration }).catch(() => null);
  }

  tellPeer(on, callId = this.rec?.callId) {
    if (callId) this.client.op("call.param", { id: callId, params: { rec: on } }).catch(() => {});
  }

  /** One frame: the other side's picture (or name card), my camera in the corner; and both voices. */
  draw() {
    const rec = this.rec;
    if (!rec) return;
    const { ctx, media } = { ctx: rec.ctx, media: this.media };
    // Voices: my microphone (after the sensitivity) and every sound track from the other side.
    for (const track of [...(media.local?.getAudioTracks() ?? []), ...media.remote.getAudioTracks()]) {
      if (rec.sources.has(track.id) || track.readyState !== "live") continue;
      const source = rec.ac.createMediaStreamSource(new MediaStream([track]));
      source.connect(rec.mix);
      rec.sources.set(track.id, source);
    }
    if (rec.remote.srcObject !== media.remote) {
      rec.remote.srcObject = media.remote;
      rec.remote.play?.().catch(() => {});
    }
    const preview = media.cam || media.sharing ? media.previewStream() : null;
    const ids = preview?.getVideoTracks().map((x) => x.id).join() ?? "";
    if (ids !== rec.localIds) {
      rec.localIds = ids;
      rec.local.srcObject = preview;
      if (preview) rec.local.play?.().catch(() => {});
    }
    ctx.fillStyle = "#11151c";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const remoteLive = media.peerCam && media.remoteVideoLive && rec.remote.videoWidth > 0;
    if (remoteLive) cover(ctx, rec.remote, 0, 0, WIDTH, HEIGHT);
    else this.drawCard(ctx, rec);
    if (preview && rec.local.videoWidth > 0) {
      const w = 320;
      const h = 180;
      const x = WIDTH - w - 24;
      const y = HEIGHT - h - 24;
      cover(ctx, rec.local, x, y, w, h, !media.sharing);
      ctx.strokeStyle = "rgba(255,255,255,0.8)";
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, h);
    }
    // Recording mark and elapsed time, top left.
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(16, 16, 150, 40);
    ctx.fillStyle = "#e5484d";
    ctx.beginPath();
    ctx.arc(38, 36, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = "600 20px 'Segoe UI', 'Malgun Gothic', sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(`REC ${clock(this.seconds)}`, 56, 37);
  }

  drawCard(ctx, rec) {
    const { name = "", sub = "", initials = "" } = rec.label ?? {};
    const cx = WIDTH / 2;
    const grad = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    grad.addColorStop(0, "#2c3c5c");
    grad.addColorStop(1, "#141b29");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = "#3d6fd6";
    ctx.beginPath();
    ctx.arc(cx, 280, 90, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 64px 'Segoe UI', 'Malgun Gothic', sans-serif";
    ctx.fillText(initials, cx, 284);
    ctx.font = "600 40px 'Segoe UI', 'Malgun Gothic', sans-serif";
    ctx.fillText(name, cx, 430);
    ctx.fillStyle = "#b8c7e6";
    ctx.font = "26px 'Segoe UI', 'Malgun Gothic', sans-serif";
    ctx.fillText(sub, cx, 480);
    ctx.textAlign = "left";
  }
}
