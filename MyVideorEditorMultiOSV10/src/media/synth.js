// Royalty-free music and sound effects made on the spot: a small sample-by-sample synthesiser (no
// audio files shipped, nothing downloaded). Pure JavaScript — the same bytes on every platform, and
// the unit tests run it under Node. Output: Float32Array channels, written to WAV by export/wav.js.

const TAU = Math.PI * 2;
export const SYNTH_RATE = 32000;

const NOTE = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
const freq = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** A repeatable random stream (so a piece always sounds the same). */
export function random(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
// Progressions as scale degrees (0-based), four bars each.
const PROGRESSIONS = { major: [[0, 4, 5, 3], [0, 5, 3, 4], [3, 4, 0, 0]], minor: [[0, 5, 2, 6], [0, 3, 4, 0], [0, 6, 5, 4]] };

function wave(kind, phase) {
  const p = phase - Math.floor(phase);
  switch (kind) {
    case 'square': return p < 0.5 ? 0.6 : -0.6;
    case 'saw': return 2 * p - 1;
    case 'triangle': return 4 * Math.abs(p - 0.5) - 1;
    default: return Math.sin(TAU * p);
  }
}

export class Mix {
  constructor(seconds, rate = SYNTH_RATE) {
    this.rate = rate;
    this.length = Math.max(1, Math.round(seconds * rate));
    this.left = new Float32Array(this.length);
    this.right = new Float32Array(this.length);
  }

  /** A tone: wave kind, midi note, start, length (s), gain, pan −1…1, envelope { a, d, s, r }, filter 0…1 (1 open). */
  tone(kind, midi, start, length, gain, { pan = 0, a = 0.01, d = 0.1, s = 0.7, r = 0.2, cutoff = 1, vibrato = 0, slide = 0 } = {}) {
    const rate = this.rate;
    const from = Math.floor(start * rate);
    const total = Math.floor((length + r) * rate);
    const f0 = freq(midi);
    const gl = gain * Math.min(1, 1 - pan) ;
    const gr = gain * Math.min(1, 1 + pan);
    let phase = 0;
    let low = 0;
    const k = Math.min(1, Math.max(0.01, cutoff));
    for (let i = 0; i < total; i += 1) {
      const n = from + i;
      if (n >= this.length) break;
      if (n < 0) continue;
      const t = i / rate;
      let env;
      if (t < a) env = t / a;
      else if (t < a + d) env = 1 - (1 - s) * ((t - a) / d);
      else if (t < length) env = s;
      else env = s * Math.max(0, 1 - (t - length) / r);
      const f = f0 * (vibrato ? 1 + vibrato * Math.sin(TAU * 5.5 * t) : 1) * (slide ? 2 ** ((slide * t) / 12) : 1);
      phase += f / rate;
      low += k * (wave(kind, phase) - low);
      const v = low * env;
      this.left[n] += v * gl;
      this.right[n] += v * gr;
    }
  }

  /** Noise burst (drums, hats, whooshes): colour 0 (dark) … 1 (bright). */
  noise(start, length, gain, { color = 1, pan = 0, decay = 8, rise = 0, seed = 7 } = {}) {
    const rate = this.rate;
    const rnd = random(seed + Math.floor(start * 1000));
    const from = Math.floor(start * rate);
    const total = Math.floor(length * rate);
    let low = 0;
    let prev = 0;
    for (let i = 0; i < total; i += 1) {
      const n = from + i;
      if (n >= this.length) break;
      const t = i / rate;
      const raw = rnd() * 2 - 1;
      low += 0.15 * (raw - low);
      const bright = raw - prev;
      prev = raw;
      const v = (color >= 0.5 ? bright * (color - 0.5) * 2 + raw * (1 - color) * 2 : low * (1 - color * 2) + raw * color * 2) * 0.6;
      const env = rise > 0 ? Math.min(1, t / rise) * Math.exp(-decay * Math.max(0, t - rise)) : Math.exp(-decay * t);
      this.left[n] += v * env * gain * (1 - Math.max(0, pan));
      this.right[n] += v * env * gain * (1 + Math.min(0, pan));
    }
  }

  kick(start, gain = 0.9) {
    const rate = this.rate;
    const from = Math.floor(start * rate);
    let phase = 0;
    for (let i = 0; i < rate * 0.35; i += 1) {
      const n = from + i;
      if (n >= this.length) break;
      const t = i / rate;
      phase += (50 + 110 * Math.exp(-t * 30)) / rate;
      const v = Math.sin(TAU * phase) * Math.exp(-t * 9) * gain;
      this.left[n] += v;
      this.right[n] += v;
    }
  }

  snare(start, gain = 0.4) { this.noise(start, 0.22, gain, { color: 0.7, decay: 18 }); this.tone('triangle', 50, start, 0.05, gain * 0.6, { a: 0.001, d: 0.06, s: 0, r: 0.02 }); }
  hat(start, gain = 0.15, open = false) { this.noise(start, open ? 0.25 : 0.06, gain, { color: 1, decay: open ? 10 : 50, pan: 0.2 }); }

  /** A short echo (room / delay) on the whole mix. */
  echo(delay = 0.24, feedback = 0.3, wet = 0.25) {
    const d = Math.floor(delay * this.rate);
    for (const ch of [this.left, this.right]) {
      for (let i = d; i < ch.length; i += 1) ch[i] += ch[i - d] * feedback * wet;
    }
  }

  /** Fades at both ends and a soft limit; returns [left, right]. */
  finish(fadeIn = 0.02, fadeOut = 1.5, peak = 0.89) {
    let max = 1e-6;
    for (let i = 0; i < this.length; i += 1) max = Math.max(max, Math.abs(this.left[i]), Math.abs(this.right[i]));
    const k = peak / max;
    const fi = fadeIn * this.rate;
    const fo = fadeOut * this.rate;
    for (let i = 0; i < this.length; i += 1) {
      const env = Math.min(1, fi > 0 ? i / fi : 1, fo > 0 ? (this.length - i) / fo : 1);
      this.left[i] = Math.tanh(this.left[i] * k * 1.1) * env;
      this.right[i] = Math.tanh(this.right[i] * k * 1.1) * env;
    }
    return [this.left, this.right];
  }
}

/** The instruments of each style: pad, bass, lead and drum pattern. */
const STYLES = {
  pop: { pad: 'saw', padCut: 0.08, bass: 'square', lead: 'square', leadCut: 0.25, drums: 'pop', arp: true },
  lofi: { pad: 'triangle', padCut: 0.05, bass: 'sine', lead: 'triangle', leadCut: 0.15, drums: 'lofi', arp: false, echo: true },
  corporate: { pad: 'saw', padCut: 0.06, bass: 'triangle', lead: 'triangle', leadCut: 0.3, drums: 'soft', arp: true },
  ambient: { pad: 'saw', padCut: 0.03, bass: 'sine', lead: 'sine', leadCut: 0.5, drums: null, arp: false, echo: true, slow: true },
  epic: { pad: 'saw', padCut: 0.07, bass: 'saw', lead: 'saw', leadCut: 0.1, drums: 'epic', arp: false },
  electro: { pad: 'saw', padCut: 0.12, bass: 'saw', lead: 'square', leadCut: 0.35, drums: 'four', arp: true },
  pluck: { pad: 'triangle', padCut: 0.05, bass: 'triangle', lead: 'triangle', leadCut: 0.6, drums: 'soft', arp: true, pluck: true },
  suspense: { pad: 'saw', padCut: 0.04, bass: 'sine', lead: 'sine', leadCut: 0.3, drums: 'pulse', arp: false, echo: true },
  piano: { pad: 'triangle', padCut: 0.04, bass: 'sine', lead: 'triangle', leadCut: 0.5, drums: null, arp: true, pluck: true, echo: true },
  chiptune: { pad: 'square', padCut: 0.5, bass: 'triangle', lead: 'square', leadCut: 1, drums: 'chip', arp: true },
};

/**
 * A piece of music from a MUSIC preset: { bpm, key, mood, style, seconds }. Returns { rate, channels }.
 * `seconds` may be overridden (the piece is made to that length, ending on a fade).
 */
export function makeMusic(def, { seconds = def.seconds ?? 30, seed = 1, rate = SYNTH_RATE } = {}) {
  const mix = new Mix(seconds, rate);
  const style = STYLES[def.style] ?? STYLES.pop;
  const rnd = random(seed * 7919 + (def.bpm ?? 100));
  const beat = 60 / (def.bpm ?? 100);
  const bar = beat * 4;
  const root = 48 + (NOTE[def.key] ?? 0);
  const scale = def.mood === 'minor' ? MINOR : MAJOR;
  const progression = PROGRESSIONS[def.mood === 'minor' ? 'minor' : 'major'][Math.floor(rnd() * 3)];
  const degree = (d) => Math.floor(d / 7) * 12 + scale[((d % 7) + 7) % 7];
  const bars = Math.ceil(seconds / bar);
  for (let b = 0; b < bars; b += 1) {
    const start = b * bar;
    const chordDegree = progression[b % progression.length];
    const chord = [0, 2, 4].map((k) => root + degree(chordDegree + k));
    // Pad: the chord held across the bar.
    for (const [i, note] of chord.entries()) mix.tone(style.pad, note + 12, start, bar * 0.98, 0.07, { pan: (i - 1) * 0.5, a: style.slow ? 1.2 : 0.08, d: 0.3, s: 0.8, r: style.slow ? 1.5 : 0.3, cutoff: style.padCut });
    // Bass: root on the beats.
    const bassNotes = style.slow ? [0] : [0, 2];
    for (const k of bassNotes) mix.tone(style.bass, chord[0] - 12, start + k * beat, beat * (style.slow ? 4 : 1.6), 0.28, { a: 0.005, d: 0.2, s: 0.6, r: 0.08, cutoff: 0.2 });
    // Lead: an arpeggio or a simple melody from the scale.
    if (style.arp) {
      const steps = def.bpm > 120 ? 8 : 8;
      for (let s = 0; s < steps; s += 1) {
        const note = chord[(s * (s % 2 ? 2 : 1)) % 3] + 24 + (s >= 4 && rnd() < 0.3 ? 12 : 0);
        mix.tone(style.lead, note, start + s * (bar / steps), bar / steps * (style.pluck ? 1.5 : 0.7), 0.06, { pan: s % 2 ? 0.3 : -0.3, a: 0.003, d: style.pluck ? 0.25 : 0.08, s: style.pluck ? 0 : 0.5, r: 0.1, cutoff: style.leadCut });
      }
    } else if (b % 2 === 1 || style.slow) {
      for (let s = 0; s < 4; s += 1) {
        if (rnd() < 0.35) continue;
        const note = root + 24 + degree(chordDegree + Math.floor(rnd() * 5));
        mix.tone(style.lead, note, start + s * beat, beat * 0.9, 0.07, { a: 0.04, d: 0.2, s: 0.6, r: 0.4, cutoff: style.leadCut, vibrato: 0.004 });
      }
    }
    // Drums.
    const d = style.drums;
    if (!d || (b === 0 && d !== 'four' && d !== 'chip')) continue;
    for (let k = 0; k < 4; k += 1) {
      const t = start + k * beat;
      if (d === 'four' || d === 'chip') { mix.kick(t, d === 'chip' ? 0.6 : 0.9); mix.hat(t + beat / 2, 0.12, d === 'four'); if (k % 2) mix.snare(t, 0.3); }
      else if (d === 'pop') { if (k % 2 === 0) mix.kick(t); else mix.snare(t, 0.35); mix.hat(t, 0.08); mix.hat(t + beat / 2, 0.06); }
      else if (d === 'lofi') { if (k === 0 || k === 2.5) mix.kick(t, 0.6); if (k === 2) mix.snare(t, 0.2); if (k === 3) mix.kick(t + beat / 2, 0.45); mix.hat(t + beat / 2, 0.05); }
      else if (d === 'soft') { if (k === 0 || k === 2) mix.kick(t, 0.55); if (k % 2) mix.snare(t, 0.15); mix.hat(t + beat / 2, 0.05); }
      else if (d === 'epic') { if (k === 0 || k === 3) mix.kick(t, 1); if (k === 2) { mix.snare(t, 0.5); mix.noise(t, 0.6, 0.12, { color: 0.3, decay: 5 }); } }
      else if (d === 'pulse') { mix.kick(t, 0.4); }
    }
  }
  if (style.echo) mix.echo(beat * 0.75, 0.35, 0.6);
  const [left, right] = mix.finish(0.05, Math.min(2.5, seconds / 6));
  return { rate, channels: [left, right] };
}

/** A sound effect by id (SOUNDS in presets). Returns { rate, channels } (mono pairs as stereo). */
export function makeSound(id, { rate = SYNTH_RATE } = {}) {
  const lengths = { whoosh: 0.8, pop: 0.25, click: 0.12, ding: 1.4, chime: 2, boom: 1.6, rise: 2.5, drop: 1.2, beep: 0.4, applause: 3, typing: 2, shutter: 0.35, notify: 0.9, heartbeat: 2, laser: 0.5, coin: 0.6 };
  const seconds = lengths[id] ?? 1;
  const mix = new Mix(seconds, rate);
  switch (id) {
    case 'whoosh': mix.noise(0, 0.8, 0.8, { color: 0.35, rise: 0.35, decay: 9 }); break;
    case 'pop': mix.tone('sine', 72, 0, 0.06, 0.8, { a: 0.001, d: 0.05, s: 0, r: 0.05, slide: -60 }); break;
    case 'click': mix.noise(0, 0.02, 0.8, { color: 1, decay: 200 }); mix.tone('square', 96, 0, 0.01, 0.2, { a: 0.0005, d: 0.01, s: 0, r: 0.005 }); break;
    case 'ding': mix.tone('sine', 88, 0, 0.05, 0.6, { a: 0.002, d: 1.3, s: 0, r: 0.05 }); mix.tone('sine', 100, 0, 0.05, 0.15, { a: 0.002, d: 0.8, s: 0, r: 0.05 }); break;
    case 'chime': for (const [i, n] of [84, 88, 91, 96].entries()) mix.tone('sine', n, i * 0.12, 0.05, 0.35, { a: 0.002, d: 1.4, s: 0, r: 0.1, pan: (i - 1.5) * 0.3 }); break;
    case 'boom': mix.kick(0, 1); mix.noise(0, 1.6, 0.4, { color: 0.05, decay: 2.5 }); mix.tone('sine', 28, 0, 1.2, 0.6, { a: 0.005, d: 1.2, s: 0, r: 0.2, slide: -6 }); break;
    case 'rise': mix.noise(0, 2.5, 0.35, { color: 0.6, rise: 2.4, decay: 30 }); mix.tone('saw', 48, 0, 2.4, 0.2, { a: 2.2, d: 0.1, s: 1, r: 0.1, slide: 10, cutoff: 0.2 }); break;
    case 'drop': mix.tone('saw', 72, 0, 1.0, 0.35, { a: 0.01, d: 1, s: 0.3, r: 0.2, slide: -24, cutoff: 0.25 }); break;
    case 'beep': mix.tone('sine', 81, 0, 0.3, 0.5, { a: 0.005, d: 0.01, s: 1, r: 0.05 }); break;
    case 'applause': for (let i = 0; i < 160; i += 1) mix.noise((i / 160) * 2.6 + ((i * 37) % 11) / 200, 0.05, 0.25, { color: 0.75, decay: 60, pan: ((i * 13) % 9) / 4.5 - 1, seed: i }); break;
    case 'typing': for (let i = 0; i < 18; i += 1) mix.noise(i * 0.1 + ((i * 7) % 5) / 100, 0.03, 0.5, { color: 0.9, decay: 120, seed: i * 3 }); break;
    case 'shutter': mix.noise(0, 0.05, 0.7, { color: 0.9, decay: 90 }); mix.noise(0.12, 0.08, 0.6, { color: 0.8, decay: 60, seed: 9 }); break;
    case 'notify': mix.tone('sine', 79, 0, 0.12, 0.45, { a: 0.003, d: 0.2, s: 0.2, r: 0.1 }); mix.tone('sine', 86, 0.14, 0.2, 0.45, { a: 0.003, d: 0.5, s: 0, r: 0.1 }); break;
    case 'heartbeat': for (const t of [0, 0.25, 1, 1.25]) mix.kick(t, t % 1 ? 0.55 : 0.8); break;
    case 'laser': mix.tone('square', 96, 0, 0.4, 0.3, { a: 0.002, d: 0.4, s: 0, r: 0.05, slide: -60, cutoff: 0.5 }); break;
    case 'coin': mix.tone('square', 83, 0, 0.08, 0.3, { a: 0.001, d: 0.01, s: 1, r: 0.01, cutoff: 0.6 }); mix.tone('square', 88, 0.08, 0.35, 0.3, { a: 0.001, d: 0.4, s: 0, r: 0.05, cutoff: 0.6 }); break;
    default: mix.tone('sine', 69, 0, seconds * 0.8, 0.5);
  }
  const [left, right] = mix.finish(0.002, Math.min(0.2, seconds / 4));
  return { rate, channels: [left, right] };
}
