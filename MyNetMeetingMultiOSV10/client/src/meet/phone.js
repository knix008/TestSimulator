// The phone bridge: callers who joined by phone (the server's SIP side) have no connection of their
// own to the others. One window of the meeting, the one the server names (a host's when there is one),
// carries their sound:
//  - what the callers say comes from the server as µ-law pieces (8 kHz, base64); it plays here and goes
//    to everyone as this window's `phone` stream;
//  - what the meeting sounds like (everyone's sound that reaches this window, and this window's own
//    microphone) goes back to each caller, with the other callers mixed in, as µ-law pieces.
import { audioContext } from './media.js';

const RATE = 8000;
const FRAME = 160; // 20 ms at 8 kHz

const WORKLET = `
class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.q = new Map();
    this.port.onmessage = (e) => {
      const { id, samples } = e.data;
      let a = this.q.get(id);
      if (!a) { a = { parts: [], pos: 0, size: 0 }; this.q.set(id, a); }
      a.parts.push(samples);
      a.size += samples.length;
      // At most half a second behind: older sound goes.
      while (a.size - a.pos > sampleRate / 2 && a.parts.length > 1) { const p = a.parts.shift(); a.size -= p.length; a.pos = 0; }
    };
  }
  process(inputs, outputs) {
    const out = outputs[0][0];
    out.fill(0);
    for (const a of this.q.values()) {
      let i = 0;
      while (i < out.length && a.parts.length) {
        const cur = a.parts[0];
        const n = Math.min(out.length - i, cur.length - a.pos);
        for (let k = 0; k < n; k += 1) out[i + k] += cur[a.pos + k];
        i += n;
        a.pos += n;
        if (a.pos >= cur.length) { a.parts.shift(); a.size -= cur.length; a.pos = 0; }
      }
    }
    return true;
  }
}
class Capture extends AudioWorkletProcessor {
  process(inputs, outputs) {
    const ch = inputs[0] && inputs[0][0];
    this.port.postMessage(ch ? ch.slice() : new Float32Array(128));
    if (outputs[0] && outputs[0][0]) outputs[0][0].fill(0);
    return true;
  }
}
registerProcessor('mymeet-phone-player', Player);
registerProcessor('mymeet-phone-capture', Capture);
`;

// ───────── G.711 µ-law

export function ulawEncode(sample) {
  let v = Math.max(-32768, Math.min(32767, Math.round(sample))) >> 2;
  let mask = 0xff;
  if (v < 0) { v = -v; mask = 0x7f; }
  v = Math.min(v, 8159) + 33;
  const ends = [0x3f, 0x7f, 0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff, 0x1fff];
  const seg = ends.findIndex((e) => v <= e);
  if (seg < 0) return 0x7f ^ mask;
  return ((seg << 4) | ((v >> (seg + 1)) & 0x0f)) ^ mask;
}

export function ulawDecode(u) {
  const x = ~u & 0xff;
  let t = ((x & 0x0f) << 3) + 0x84;
  t <<= (x & 0x70) >> 4;
  return x & 0x80 ? 0x84 - t : t - 0x84;
}

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** µ-law (base64) → samples −1…1 at 8 kHz. */
export function decodePiece(text) {
  const bytes = fromBase64(text);
  const out = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) out[i] = ulawDecode(bytes[i]) / 32768;
  return out;
}

/** Samples −1…1 at 8 kHz → µ-law (base64). */
export function encodePiece(samples) {
  const bytes = new Uint8Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) bytes[i] = ulawEncode(samples[i] * 32767);
  return toBase64(bytes);
}

/** Samples from one rate to another (linear). */
export function resample(input, from, to) {
  if (from === to) return input;
  const n = Math.floor((input.length * to) / from);
  const out = new Float32Array(n);
  const step = from / to;
  for (let i = 0; i < n; i += 1) {
    const x = i * step;
    const a = Math.floor(x);
    const f = x - a;
    out[i] = (input[a] ?? 0) * (1 - f) + (input[a + 1] ?? input[a] ?? 0) * f;
  }
  return out;
}

export class PhoneBridge {
  /**
   * send(msg) to the server; sources() → the audio tracks this window hears and its own microphone;
   * setTrack(track | null) puts the callers' sound into the meeting; deaf() → this window plays nothing.
   */
  constructor({ send, sources, setTrack, deaf }) {
    this.send = send;
    this.sources = sources;
    this.setTrack = setTrack;
    this.deaf = deaf;
    this.on = false;
    this.mixed = new Map();
    this.heard = new Map(); // caller → samples at 8 kHz not yet mixed into the others' sound
    this.pending = new Float32Array(0);
    this.stats = { in: 0, out: 0 };
  }

  async start() {
    if (this.on) return;
    const ctx = audioContext();
    if (!ctx?.audioWorklet) return;
    this.on = true;
    if (!PhoneBridge.loaded) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      PhoneBridge.loaded = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    }
    await PhoneBridge.loaded;
    if (!this.on) return;
    this.player = new AudioWorkletNode(ctx, 'mymeet-phone-player', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
    this.out = ctx.createMediaStreamDestination();
    this.player.connect(this.out);
    this.local = ctx.createGain();
    this.local.gain.value = this.deaf() ? 0 : 1;
    this.player.connect(this.local).connect(ctx.destination);
    this.capture = new AudioWorkletNode(ctx, 'mymeet-phone-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.capture.connect(this.sink).connect(ctx.destination);
    this.capture.port.onmessage = (e) => this.captured(e.data, ctx.sampleRate);
    this.track = this.out.stream.getAudioTracks()[0];
    this.setTrack(this.track);
    this.mix();
    this.timer = setInterval(() => this.mix(), 1000);
  }

  stop() {
    this.on = false;
    clearInterval(this.timer);
    for (const node of this.mixed.values()) node.disconnect();
    this.mixed.clear();
    this.heard.clear();
    try { this.player?.disconnect(); this.capture?.disconnect(); this.local?.disconnect(); this.sink?.disconnect(); } catch { /* gone */ }
    this.track?.stop();
    this.track = null;
    this.player = null;
    this.capture = null;
    this.setTrack(null);
  }

  /** What the meeting sounds like here: the sources come and go (checked every second). */
  mix() {
    const ctx = audioContext();
    if (!ctx || !this.capture) return;
    if (this.local) this.local.gain.value = this.deaf() ? 0 : 1;
    const tracks = this.sources().filter((t) => t && t.readyState === 'live' && t !== this.track);
    const live = new Set(tracks.map((t) => t.id));
    for (const [id, node] of this.mixed) if (!live.has(id)) { node.disconnect(); this.mixed.delete(id); }
    for (const track of tracks) {
      if (this.mixed.has(track.id)) continue;
      try {
        const node = ctx.createMediaStreamSource(new MediaStream([track]));
        node.connect(this.capture);
        this.mixed.set(track.id, node);
      } catch { /* a track without sound yet */ }
    }
  }

  /** A caller's sound from the server: it plays here (and so goes into the meeting). */
  input(id, data) {
    if (!this.player) return;
    const samples = decodePiece(data);
    this.stats.in += samples.length;
    const ctx = audioContext();
    this.player.port.postMessage({ id, samples: resample(samples, RATE, ctx.sampleRate) });
    const before = this.heard.get(id) ?? new Float32Array(0);
    const all = new Float32Array(Math.min(before.length + samples.length, RATE));
    all.set(before.subarray(Math.max(0, before.length + samples.length - all.length)));
    all.set(samples, all.length - samples.length);
    this.heard.set(id, all);
  }

  /** The meeting's sound, a block at a time: every 20 ms a piece to each caller. */
  captured(block, rate) {
    const down = resample(block, rate, RATE);
    const all = new Float32Array(this.pending.length + down.length);
    all.set(this.pending);
    all.set(down, this.pending.length);
    let at = 0;
    while (all.length - at >= FRAME) {
      this.frame(all.subarray(at, at + FRAME));
      at += FRAME;
    }
    this.pending = all.slice(at);
  }

  frame(meeting) {
    const callers = this.callers?.() ?? [...this.heard.keys()];
    if (!callers.length) return;
    // Each caller's last 20 ms, taken once, for the others' mix.
    const theirs = new Map();
    for (const [id, buf] of this.heard) {
      const n = Math.min(FRAME, buf.length);
      theirs.set(id, buf.subarray(0, n));
      this.heard.set(id, buf.slice(n));
    }
    for (const id of callers) {
      const out = new Float32Array(meeting);
      for (const [other, s] of theirs) if (other !== id) for (let i = 0; i < s.length; i += 1) out[i] += s[i];
      for (let i = 0; i < out.length; i += 1) out[i] = Math.max(-1, Math.min(1, out[i]));
      this.send({ t: 'phoneAudio', id, d: encodePiece(out) });
      this.stats.out += out.length;
    }
  }
}
