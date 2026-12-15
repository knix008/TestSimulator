// More instruments for the synthesiser (media/synth.js): plucked strings, FM bells and pianos, swept
// band-passed noise, a formant voice, a small room reverb, and a loudness-aware finish. The library's
// music (synth-music.js) and sound effects (synth-sounds.js) are built from these. Pure JavaScript.
import { Mix, random, SYNTH_RATE } from './synth.js';

const TAU = Math.PI * 2;
export const mtof = (midi) => 440 * 2 ** ((midi - 69) / 12);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// A sine table (one cycle, linearly interpolated): several times faster than Math.sin in the FM loop.
const TABLE = 4096;
const SINE = new Float32Array(TABLE + 1);
for (let i = 0; i <= TABLE; i += 1) SINE[i] = Math.sin((TAU * i) / TABLE);
/** sin(2π·cycles). */
function sinc(cycles) {
  const x = (cycles - Math.floor(cycles)) * TABLE;
  const i = x | 0;
  return SINE[i] + (SINE[i + 1] - SINE[i]) * (x - i);
}

/** A stable 32-bit hash of a string (the seed of a library item). */
export function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// Vowel formants (Hz) and their weights, for the voice.
const VOWELS = { a: [800, 1150, 2900], e: [450, 1900, 2600], i: [300, 2200, 3000], o: [450, 800, 2830], u: [330, 700, 2500] };
const FORMANT_GAIN = [1, 0.55, 0.25];

/** A Chamberlin state-variable filter step: returns [low, band, high] and keeps its state in `s`. */
function svf(s, input, f, damp) {
  s.low += f * s.band;
  const high = input - s.low - damp * s.band;
  s.band += f * high;
  return high;
}

export class Kit extends Mix {
  constructor(seconds, rate = SYNTH_RATE) { super(seconds, rate); }

  /** Mix.tone, faster: the same envelope and filter, table sines, the pitch worked out only when it moves. */
  tone(kind, midi, start, length, gain, { pan = 0, a = 0.01, d = 0.1, s = 0.7, r = 0.2, cutoff = 1, vibrato = 0, slide = 0 } = {}) {
    const rate = this.rate;
    const from = Math.floor(start * rate);
    const total = Math.floor((length + r) * rate);
    const f0 = mtof(midi);
    const gl = gain * Math.min(1, 1 - pan);
    const gr = gain * Math.min(1, 1 + pan);
    const k = Math.min(1, Math.max(0.01, cutoff));
    const slideK = 2 ** (slide / 12 / rate);
    const vibStep = 5.5 / rate;
    let slideF = 1;
    let phase = 0;
    let low = 0;
    for (let i = 0; i < total; i += 1) {
      const n = from + i;
      if (n >= this.length) break;
      const t = i / rate;
      const f = f0 * slideF * (vibrato ? 1 + vibrato * sinc(i * vibStep) : 1);
      slideF *= slideK;
      phase += f / rate;
      if (n < 0) continue;
      let env;
      if (t < a) env = t / a;
      else if (t < a + d) env = 1 - (1 - s) * ((t - a) / d);
      else if (t < length) env = s;
      else env = s * Math.max(0, 1 - (t - length) / r);
      const p = phase - Math.floor(phase);
      const w = kind === 'saw' ? 2 * p - 1 : kind === 'square' ? (p < 0.5 ? 0.6 : -0.6) : kind === 'triangle' ? 4 * Math.abs(p - 0.5) - 1 : sinc(p);
      low += k * (w - low);
      const v = low * env;
      this.left[n] += v * gl;
      this.right[n] += v * gr;
    }
  }

  put(n, v, gl, gr) { if (n >= 0 && n < this.length) { this.left[n] += v * gl; this.right[n] += v * gr; } }

  /** A plucked string (Karplus–Strong): guitar, harp, koto, music box. `bright` 0…1, `decay` per period. */
  pluck(midi, start, length, gain, { pan = 0, bright = 0.55, decay = 0.996, seed = 1 } = {}) {
    const rate = this.rate;
    const period = Math.max(2, Math.round(rate / mtof(midi)));
    const buf = new Float32Array(period);
    const rnd = random(seed + Math.round(midi * 31) + Math.floor(start * 997));
    let low = 0;
    let peak = 1e-6;
    const k = clamp(bright, 0.05, 1);
    for (let i = 0; i < period; i += 1) { low += k * (rnd() * 2 - 1 - low); buf[i] = low; peak = Math.max(peak, Math.abs(low)); }
    for (let i = 0; i < period; i += 1) buf[i] /= peak;
    const from = Math.floor(start * rate);
    const total = Math.floor(length * rate);
    const tail = Math.min(total, Math.floor(rate * 0.04));
    const gl = gain * Math.min(1, 1 - pan);
    const gr = gain * Math.min(1, 1 + pan);
    let idx = 0;
    for (let i = 0; i < total; i += 1) {
      const n = from + i;
      if (n >= this.length) break;
      const a = buf[idx];
      const next = idx + 1 === period ? 0 : idx + 1;
      buf[idx] = (a + buf[next]) * 0.5 * decay;
      idx = next;
      const env = i > total - tail ? (total - i) / tail : 1;
      this.put(n, a * env, gl, gr);
    }
  }

  /** Two-operator FM: bells (ratio 3.5), electric piano (ratio 1), marimba (ratio 4), metal (ratio 1.41). */
  fm(midi, start, length, gain, { ratio = 1, index = 2, idecay = 3, decay = 2, a = 0.002, pan = 0, vibrato = 0, slide = 0 } = {}) {
    const rate = this.rate;
    const from = Math.floor(start * rate);
    // Past −60 dB the note is silent: stop there.
    const total = Math.floor(Math.min(length, decay > 0 ? a + 6.9 / decay : length) * rate);
    const tail = Math.min(total, Math.floor(rate * 0.05));
    const gl = gain * Math.min(1, 1 - pan);
    const gr = gain * Math.min(1, 1 + pan);
    let pc = 0;
    let pm = 0;
    const f0 = mtof(midi);
    const slideK = 2 ** (slide / 12 / rate);
    const fall = Math.exp(-decay / rate);
    const ifall = Math.exp(-idecay / rate);
    let slideF = 1;
    let level = 1;
    let depth = index;
    for (let i = 0; i < total; i += 1) {
      const n = from + i;
      if (n >= this.length) break;
      const t = i / rate;
      const f = f0 * slideF * (vibrato ? 1 + vibrato * Math.sin(TAU * 5 * t) : 1);
      slideF *= slideK;
      pc += f / rate;
      pm += (f * ratio) / rate;
      const env = (t < a ? t / a : 1) * level * (i > total - tail ? (total - i) / tail : 1);
      level *= fall;
      this.put(n, sinc(pc + (depth / TAU) * sinc(pm)) * env, gl, gr);
      depth *= ifall;
    }
  }

  /**
   * Noise through a swept band-pass (whooshes, wind, surf, steam): from → to Hz, q (1 wide … 12 narrow),
   * a rise and r fall (s), an optional exponential `decay`, a pan that may move (pan → panTo), and an
   * optional tremolo { rate, depth } (rain, engines, crowds). `mode`: 'band', 'low' or 'high'.
   */
  band(start, length, gain, { from = 800, to = from, q = 2, a = 0.01, r = 0.05, decay = 0, pan = 0, panTo = pan, seed = 1, mode = 'band', trem = null, curve = 1 } = {}) {
    const rate = this.rate;
    const rnd = random(seed * 7 + Math.floor(start * 1000) + 11);
    const first = Math.floor(start * rate);
    const total = Math.floor(length * rate);
    const s = { low: 0, band: 0 };
    const damp = 1 / clamp(q, 0.5, 30);
    const norm = mode === 'band' ? Math.sqrt(q) * 0.9 : 0.6;
    const coef = (x) => 2 * Math.sin((Math.PI * clamp(from * (to / from) ** x, 20, rate * 0.16)) / rate);
    let f = coef(0);
    for (let i = 0; i < total; i += 1) {
      const n = first + i;
      if (n >= this.length) break;
      const t = i / rate;
      const x = total > 1 ? (i / (total - 1)) ** curve : 0;
      if (from !== to && (i & 15) === 0) f = coef(x);
      const high = svf(s, rnd() * 2 - 1, f, damp);
      const v = mode === 'low' ? s.low : mode === 'high' ? high : s.band * norm;
      let env = Math.min(1, a > 0 ? t / a : 1, r > 0 ? (length - t) / r : 1);
      if (decay) env *= Math.exp(-decay * t);
      if (trem) env *= 1 - trem.depth * (0.5 + 0.5 * Math.sin(TAU * trem.rate * t + (trem.phase ?? 0)));
      const p = pan + (panTo - pan) * x;
      this.put(n, v * Math.max(0, env), gain * Math.min(1, 1 - p), gain * Math.min(1, 1 + p));
    }
  }

  /** A sung or spoken vowel: a buzzy source through three formants (crowds, choirs, "ooh", laughs). */
  voice(midi, start, length, gain, { vowel = 'a', to = vowel, slide = 0, vibrato = 0.01, a = 0.03, r = 0.08, breath = 0.08, pan = 0, seed = 1 } = {}) {
    const rate = this.rate;
    const rnd = random(seed + Math.floor(start * 1000));
    const first = Math.floor(start * rate);
    const total = Math.floor(length * rate);
    const fa = VOWELS[vowel] ?? VOWELS.a;
    const fb = VOWELS[to] ?? fa;
    const filters = [0, 1, 2].map(() => ({ low: 0, band: 0 }));
    const gl = gain * Math.min(1, 1 - pan);
    const gr = gain * Math.min(1, 1 + pan);
    let phase = 0;
    let step = 0;
    const coefs = [0, 0, 0];
    for (let i = 0; i < total; i += 1) {
      const n = first + i;
      if (n >= this.length) break;
      const t = i / rate;
      if ((i & 15) === 0) {
        const x = total > 1 ? i / (total - 1) : 0;
        step = (mtof(midi + slide * t) * (1 + vibrato * Math.sin(TAU * 5.2 * t))) / rate;
        for (let k = 0; k < 3; k += 1) coefs[k] = 2 * Math.sin((Math.PI * Math.min(rate * 0.16, fa[k] + (fb[k] - fa[k]) * x)) / rate);
      }
      phase += step;
      const p = phase - Math.floor(phase);
      const source = (2 * p - 1) * 0.7 + (rnd() * 2 - 1) * breath;
      let out = 0;
      for (let k = 0; k < 3; k += 1) {
        svf(filters[k], source, coefs[k], 0.12);
        out += filters[k].band * FORMANT_GAIN[k];
      }
      const env = Math.min(1, t / a, (length - t) / r);
      this.put(n, out * 0.35 * Math.max(0, env), gl, gr);
    }
  }

  /** A low drum with a falling pitch (toms, timpani, 808s, thuds): pitch Hz → end Hz. */
  drum(start, gain, { pitch = 120, end = 50, length = 0.4, drop = 25, decay = 8, click = 0.2, pan = 0 } = {}) {
    const rate = this.rate;
    const from = Math.floor(start * rate);
    const total = Math.floor(length * rate);
    const gl = gain * Math.min(1, 1 - pan);
    const gr = gain * Math.min(1, 1 + pan);
    let phase = 0;
    for (let i = 0; i < total; i += 1) {
      const n = from + i;
      if (n >= this.length) break;
      const t = i / rate;
      phase += (end + (pitch - end) * Math.exp(-t * drop)) / rate;
      const v = Math.sin(TAU * phase) * Math.exp(-t * decay) + (i < 40 ? click * (1 - i / 40) : 0);
      this.put(n, v * Math.min(1, (total - i) / 200), gl, gr);
    }
  }

  clap(start, gain = 0.3, pan = 0, seed = 3) {
    for (const [k, dt] of [0, 0.011, 0.023].entries()) this.band(start + dt, 0.05, gain * (k === 2 ? 1 : 0.7), { from: 1300, q: 1.5, a: 0.001, r: 0.02, decay: 60, pan, seed: seed + k });
    this.band(start + 0.03, 0.18, gain * 0.6, { from: 1200, q: 1.5, a: 0.001, r: 0.05, decay: 22, pan, seed: seed + 9 });
  }

  /** Echoes of everything so far (a delay line). */
  delay(time = 0.3, feedback = 0.35, wet = 0.3, pingPong = true) {
    const d = Math.max(1, Math.floor(time * this.rate));
    const L = this.left;
    const R = this.right;
    for (let i = d; i < this.length; i += 1) {
      const l = L[i - d] * feedback * wet;
      const r = R[i - d] * feedback * wet;
      if (pingPong) { L[i] += r; R[i] += l; } else { L[i] += l; R[i] += r; }
    }
  }

  /** A small room / hall: four damped combs and two all-passes on the mono sum (size 0.5 … 1.5). */
  reverb(wet = 0.25, size = 1, damping = 0.35) {
    if (wet <= 0) return;
    const rate = this.rate;
    const scale = (rate / 44100) * size;
    const combs = [1116, 1188, 1277, 1356].map((d) => ({ buf: new Float32Array(Math.max(2, Math.round(d * scale))), i: 0, store: 0 }));
    const passes = [556, 441].map((d) => ({ buf: new Float32Array(Math.max(2, Math.round(d * scale))), i: 0 }));
    const feedback = clamp(0.7 + 0.12 * size, 0.6, 0.9);
    const out = new Float32Array(this.length);
    for (let n = 0; n < this.length; n += 1) {
      const input = (this.left[n] + this.right[n]) * 0.12;
      let sum = 0;
      for (const c of combs) {
        const y = c.buf[c.i];
        c.store = y * (1 - damping) + c.store * damping;
        c.buf[c.i] = input + c.store * feedback;
        c.i = c.i + 1 === c.buf.length ? 0 : c.i + 1;
        sum += y;
      }
      for (const p of passes) {
        const y = p.buf[p.i];
        p.buf[p.i] = sum + y * 0.5;
        p.i = p.i + 1 === p.buf.length ? 0 : p.i + 1;
        sum = y - sum;
      }
      out[n] = sum;
    }
    const spread = Math.floor(rate * 0.011);
    for (let n = 0; n < this.length; n += 1) {
      this.left[n] += out[n] * wet;
      this.right[n] += (n >= spread ? out[n - spread] : 0) * wet;
    }
  }

  /** A one-pole low-pass (k 0…1, smaller is darker) over everything (old radio, distance, lo-fi). */
  lowpass(k = 0.3) {
    for (const ch of [this.left, this.right]) { let y = 0; for (let i = 0; i < ch.length; i += 1) { y += k * (ch[i] - y); ch[i] = y; } }
  }

  /** A one-pole high-pass (removes rumble below roughly `hz`). */
  highpass(hz = 40) {
    const k = Math.exp((-TAU * hz) / this.rate);
    for (const ch of [this.left, this.right]) { let x1 = 0; let y = 0; for (let i = 0; i < ch.length; i += 1) { y = k * (y + ch[i] - x1); x1 = ch[i]; ch[i] = y; } }
  }

  /**
   * Fades and a loudness-aware level: towards `rms` (whole-file RMS) but never louder than `drive`
   * times the peak, through a soft limiter, so every piece sits at a similar level and never clips.
   */
  master({ rms = 0.16, drive = 1.25, fadeIn = 0.02, fadeOut = 1 } = {}) {
    let max = 1e-9;
    let sum = 0;
    for (let i = 0; i < this.length; i += 1) {
      const l = this.left[i];
      const r = this.right[i];
      max = Math.max(max, Math.abs(l), Math.abs(r));
      sum += l * l + r * r;
    }
    const current = Math.sqrt(sum / (2 * this.length)) || 1e-9;
    const k = Math.min(rms / current, drive / max);
    const fi = fadeIn * this.rate;
    const fo = fadeOut * this.rate;
    for (let i = 0; i < this.length; i += 1) {
      const env = Math.min(1, fi > 0 ? i / fi : 1, fo > 0 ? (this.length - i) / fo : 1);
      this.left[i] = Math.tanh(this.left[i] * k) * env;
      this.right[i] = Math.tanh(this.right[i] * k) * env;
    }
    return { rate: this.rate, channels: [this.left, this.right] };
  }

  /** Adds another kit into this one, with a gain envelope `gainAt(seconds)` (side-chain pumping). */
  addFrom(other, gainAt = () => 1) {
    const n = Math.min(this.length, other.length);
    for (let i = 0; i < n; i += 1) {
      const g = gainAt(i / this.rate);
      this.left[i] += other.left[i] * g;
      this.right[i] += other.right[i] * g;
    }
  }
}
