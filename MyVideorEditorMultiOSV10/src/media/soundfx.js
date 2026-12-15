// Sound effects of a clip, the same for the preview (live) and the export (offline): equalizer,
// changed voice, pitch, echo and room. `soundChain` builds them as Web Audio nodes.
import { EQ_BANDS } from '../domain/playback.js';

/** Voices: what the sound is turned into. */
export const VOICES = ['none', 'phone', 'radio', 'megaphone', 'robot', 'underwater', 'deep', 'high', 'monster', 'whisper'];
export const DEFAULT_SOUND = Object.freeze({ eq: Object.freeze(EQ_BANDS.map(() => 0)), voice: 'none', pitch: 0, echo: 0, reverb: 0, bass: 0 });
const within = (v, a, b) => { const n = Number(v); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : 0; };

export const hasSoundFx = (s) => Boolean(s) && (s.voice !== 'none' || Boolean(s.pitch || s.echo || s.reverb || s.bass) || s.eq.some(Boolean));
export function normalizeSound(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const s = { eq: EQ_BANDS.map((x, i) => within(raw.eq?.[i], -12, 12)), voice: VOICES.includes(raw.voice) ? raw.voice : 'none', pitch: within(raw.pitch, -12, 12), echo: within(raw.echo, 0, 100), reverb: within(raw.reverb, 0, 100), bass: within(raw.bass, 0, 12) };
  return hasSoundFx(s) ? s : null;
}

const filter = (ctx, type, frequency, gain = 0, Q = 0.9) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.gain.value = gain; f.Q.value = Q; return f; };
const volume = (ctx, value) => { const g = ctx.createGain(); g.gain.value = value; return g; };
const join = (...nodes) => { for (let i = 1; i < nodes.length; i += 1) nodes[i - 1].connect(nodes[i]); return nodes[nodes.length - 1]; };

function drive(ctx, amount) {
  const shaper = ctx.createWaveShaper();
  shaper.curve = Float32Array.from({ length: 1024 }, (x, i) => Math.tanh((i / 511.5 - 1) * amount) / Math.tanh(amount));
  return shaper;
}

/** Another pitch at the same speed: two delays swept in turn, faded over while they jump back. */
function pitchShift(ctx, input, semitones) {
  const ratio = 2 ** (semitones / 12);
  const span = 0.1; // seconds one sweep covers
  const period = span / Math.abs(1 - ratio);
  const length = Math.max(64, Math.round(period * ctx.sampleRate));
  const ramp = ctx.createBuffer(1, length, ctx.sampleRate);
  const fade = ctx.createBuffer(1, length, ctx.sampleRate);
  for (let i = 0; i < length; i += 1) {
    const u = i / length;
    ramp.getChannelData(0)[i] = ratio > 1 ? 1 - u : u;
    fade.getChannelData(0)[i] = Math.sin(Math.PI * u) ** 2;
  }
  const out = volume(ctx, 1);
  const sources = [];
  for (const shift of [0, 0.5]) {
    const delay = ctx.createDelay(0.5);
    delay.delayTime.value = 0.004;
    const gain = volume(ctx, 0);
    for (const [buffer, param, k] of [[ramp, delay.delayTime, span], [fade, gain.gain, 1]]) {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const scale = volume(ctx, k);
      source.connect(scale);
      scale.connect(param);
      source.start(0, shift * period);
      sources.push(source);
    }
    join(input, delay, gain, out);
  }
  return { out, sources };
}

/** A room's answer to a clap: fading noise (the same every time). */
function room(ctx, seconds, decay) {
  const length = Math.round(seconds * ctx.sampleRate);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  let a = 22222;
  for (let c = 0; c < 2; c += 1) { const d = buffer.getChannelData(c); for (let i = 0; i < length; i += 1) { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; d[i] = (a / 0x3fffffff - 1) * (1 - i / length) ** decay; } }
  return buffer;
}

/** Puts the effects behind `input`; answers { output, stop() }. */
export function soundChain(ctx, input, s) {
  let node = input;
  const sources = [];
  const through = (...nodes) => { node = join(node, ...nodes); };
  EQ_BANDS.forEach((hz, i) => { if (s.eq[i]) through(filter(ctx, 'peaking', hz, s.eq[i], 1.1)); });
  if (s.bass) through(filter(ctx, 'lowshelf', 120, s.bass));
  const pitch = s.pitch + ({ deep: -4, high: 6, monster: -8 }[s.voice] ?? 0);
  if (pitch) { const shifted = pitchShift(ctx, node, pitch); node = shifted.out; sources.push(...shifted.sources); }
  if (s.voice === 'phone') through(filter(ctx, 'highpass', 400), filter(ctx, 'highpass', 400), filter(ctx, 'lowpass', 3000), filter(ctx, 'lowpass', 3000), filter(ctx, 'peaking', 1600, 6), drive(ctx, 1.5));
  if (s.voice === 'radio') through(filter(ctx, 'highpass', 250), filter(ctx, 'lowpass', 4500), filter(ctx, 'peaking', 2200, 5), drive(ctx, 2.5), volume(ctx, 0.8));
  if (s.voice === 'megaphone') through(filter(ctx, 'highpass', 600), filter(ctx, 'lowpass', 3500), filter(ctx, 'peaking', 1800, 10, 1.6), drive(ctx, 6), volume(ctx, 0.55));
  if (s.voice === 'underwater') through(filter(ctx, 'lowpass', 480, 0, 3), filter(ctx, 'lowpass', 700), volume(ctx, 1.5));
  if (s.voice === 'whisper') through(filter(ctx, 'highpass', 1400), filter(ctx, 'highshelf', 4000, 8), volume(ctx, 1.6));
  if (s.voice === 'monster') through(drive(ctx, 2), filter(ctx, 'lowshelf', 200, 6), volume(ctx, 0.8));
  if (s.voice === 'robot') {
    const ring = volume(ctx, 0);
    const tone = ctx.createOscillator();
    tone.type = 'square';
    tone.frequency.value = 55;
    tone.connect(ring.gain);
    tone.start();
    sources.push(tone);
    const mix = volume(ctx, 1);
    join(node, ring, filter(ctx, 'lowpass', 5200), volume(ctx, 0.8), mix);
    join(node, volume(ctx, 0.25), mix);
    node = mix;
  }
  if (s.echo) {
    const out = volume(ctx, 1);
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.28;
    node.connect(out);
    join(node, delay, volume(ctx, s.echo / 130), out);
    join(delay, volume(ctx, 0.25 + s.echo / 250), delay);
    node = out;
  }
  if (s.reverb) {
    const out = volume(ctx, 1);
    const answer = ctx.createConvolver();
    answer.buffer = room(ctx, 1.2 + s.reverb / 40, 3);
    join(node, volume(ctx, 1 - s.reverb / 250), out);
    join(node, answer, volume(ctx, s.reverb / 60), out);
    node = out;
  }
  return { output: node, stop() { for (const x of sources) try { x.stop(); } catch { /* not started */ } } };
}

/**
 * Faster (speed > 1) or slower sound at its own pitch: overlapping pieces, each moved a little to
 * where it fits the one before best. Planar Float32 in and out.
 */
export function stretch(channels, rate, speed) {
  if (Math.abs(speed - 1) < 1e-6) return channels;
  const piece = Math.round(rate * 0.06) & ~1;
  const hop = piece / 2;
  const reach = Math.round(rate * 0.012);
  const length = channels[0].length;
  const total = Math.max(1, Math.round(length / speed));
  const out = channels.map(() => new Float32Array(total));
  const mono = channels.length > 1 ? channels[0].map((v, i) => (v + channels[1][i]) / 2) : channels[0];
  const window = Float32Array.from({ length: piece }, (x, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / piece));
  let natural = -1;
  for (let at = -hop; at < total; at += hop) {
    let from = Math.round((at + hop) * speed) - hop;
    if (natural >= 0) {
      let best = -Infinity;
      let shift = 0;
      const test = (d, stride) => {
        let [dot, power] = [0, 1e-6];
        for (let i = 0; i < hop; i += stride) { const b = mono[from + d + i] ?? 0; dot += (mono[natural + i] ?? 0) * b; power += b * b; }
        const v = dot / Math.sqrt(power);
        if (v > best) { best = v; shift = d; }
      };
      for (let d = -reach; d <= reach; d += 6) test(d, 8);
      const near = shift;
      best = -Infinity;
      for (let d = near - 5; d <= near + 5; d += 1) test(d, 3);
      from += shift;
    }
    for (let c = 0; c < channels.length; c += 1) for (let i = 0; i < piece; i += 1) { const o = at + i; const p = from + i; if (o >= 0 && o < total && p >= 0 && p < length) out[c][o] += channels[c][p] * window[i]; }
    natural = from + hop;
  }
  return out;
}
