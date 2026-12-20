// The sound of strips made the new way (`v: 2`): retimed, backwards, keyed, inside meta strips and other scenes, with its pitch kept or moved, and equalized.
import { readCurve, smoothCurve } from './stripmods.js';
import { contentTime, retimeAt } from './striptime.js';
import { keyedValue } from './stripcomp.js';
import { fadeAt } from './stripfx.js';

const STEPS = 4; // how many pieces of a frame gains and places are worked out for

/** Where the sound of a strip is (content frames) at a moment of the timeline. Its last frame lasts as long as the others, so the last key counts from that frame's end. */
function soundTime(s, frame) {
  const keys = s.retime;
  let c;
  if (keys?.length > 1 && keys.at(-1).c > keys.at(-2).c) c = retimeAt([...keys.slice(0, -1), { ...keys.at(-1), f: keys.at(-1).f + 1, c: keys.at(-1).c + 1 }], frame - s.start);
  else c = contentTime(s, frame);
  return s.reverse && s.total ? s.total - c : c;
}

/**
 * Every strip that can be heard, those in metas and scenes too: { strip, at(frame) → its own timeline frame or null when it is not playing, gain(frame) }.
 * `scenes(id)` gives the state of another scene.
 */
export function soundVoices(seq, scenes = null, outer = null, depth = 0) {
  if (depth > 8) return [];
  const inside = (s, f) => f !== null && f >= s.start && f < s.start + s.length;
  const out = [];
  for (const s of seq?.strips ?? []) {
    if (s.mute || seq.lanes?.[s.channel]?.mute) continue;
    const at = (frame) => { const f = outer ? outer.at(frame) : frame; return inside(s, f) ? f : null; };
    const gain = (frame) => { const f = outer ? outer.at(frame) : frame; return (outer ? outer.gain(frame) : 1) * Math.max(0, keyedValue(s, 'volume', f, s.volume ?? 1)) * fadeAt(s, f); };
    if (s.clip && (s.type === 'SOUND' || (s.type === 'MOVIE' && s.sound !== false))) out.push({ strip: s, at, gain });
    else if (s.type === 'META') out.push(...soundVoices(s, scenes, { at: (frame) => { const f = at(frame); return f === null ? null : soundTime(s, f) + (s.origin ?? 0) + (s.skip ?? 0); }, gain }, depth + 1));
    else if (s.type === 'SCENE' && s.sceneInput === 'SEQUENCER') {
      const state = scenes?.(s.scene);
      if (state?.sequence) out.push(...soundVoices(state.sequence, scenes, { at: (frame) => { const f = at(frame); return f === null ? null : soundTime(s, f) + (s.skip ?? 0) + (state.frameStart ?? 1); }, gain }, depth + 1));
    }
  }
  return out;
}

/** Left and right of one voice: a mono sound goes round by its pan at an even loudness, as Blender's does; one with two channels is left as it is. */
function panGains(s, pan, mono) {
  if (s.v !== 2) return [Math.min(1, 1 - pan), Math.min(1, 1 + pan)];
  if (!mono) return [1, 1];
  const p = pan > 1 ? 2 - pan : pan < -1 ? -2 - pan : pan;
  return [Math.cos(((p + 1) * Math.PI) / 4), Math.sin(((p + 1) * Math.PI) / 4)];
}

const read = (c, at) => { const k = Math.floor(at); if (k < 0 || k + 1 >= c.length) return 0; return c[k] + (c[k + 1] - c[k]) * (at - k); };

/** A channel read along `place` (samples of the source at samples of the result) in short overlapping grains, each at its own `pace`, so that time and pitch go apart. */
function grains(source, out, place, pace, rate) {
  const half = Math.round(rate * 0.02);
  const reach = Math.round(rate * 0.008);
  const starts = [];
  let before = null; // where the last grain would go on
  const lead = source[0];
  for (let at = 0; at < out[0].length + half; at += half) {
    const want = place(Math.min(at, out[0].length - 1));
    if (want === null) { before = null; continue; }
    const step = pace(Math.min(at, out[0].length - 1));
    let from = want;
    if (before !== null && reach > 0) {
      let best = -Infinity;
      for (let d = -reach; d <= reach; d += 4) {
        let sum = 0; let own = 1e-9;
        for (let i = 0; i < half; i += 8) { const v = read(lead, want + d + i * step); sum += v * read(lead, before + i * step); own += v * v; }
        const fit = sum / Math.sqrt(own) - Math.abs(d) * 1e-6;
        if (fit > best) { best = fit; from = want + d; }
      }
    }
    for (let i = -half; i < half; i++) {
      const to = at + i;
      if (to < 0 || to >= out[0].length) continue;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * i) / half);
      for (let c = 0; c < source.length; c++) out[c][to] += w * read(source[c], from + i * step);
    }
    before = from + half * step;
    starts.push(from);
  }
  return starts;
}

function fft(re, im, back = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = ((back ? 2 : -2) * Math.PI) / len;
    const [wr, wi] = [Math.cos(a), Math.sin(a)];
    for (let i = 0; i < n; i += len) {
      let [cr, ci] = [1, 0];
      for (let k = 0; k < len / 2; k++) {
        const [p, q] = [i + k, i + k + len / 2];
        const [tr, ti] = [re[q] * cr - im[q] * ci, re[q] * ci + im[q] * cr];
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
  if (back) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** The equalizer goes from 30 to 20000 Hz, evenly, and from −35 to 35 dB; its curve's points are shares of both. */
export const EQ_RANGE = { low: 30, high: 20000, reach: 35 };
export const eqGain = (curve, hz) => ((curve(Math.max(0, Math.min(1, (hz - EQ_RANGE.low) / (EQ_RANGE.high - EQ_RANGE.low)))) - 0.5) * 2 * EQ_RANGE.reach);
export function equalize(channel, curveText, rate) {
  const curve = smoothCurve(readCurve(curveText), { extend: false });
  const n = 8192;
  const taps = n / 2;
  // The filter that answers with the curve, the same before and after, so that nothing moves in time.
  const [hr, hi] = [new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i <= n / 2; i++) { const g = 10 ** (eqGain(curve, (i * rate) / n) / 20); hr[i] = g; if (i && i < n / 2) hr[n - i] = g; }
  fft(hr, hi, true);
  for (let i = 0; i < n; i++) { const d = Math.min(i, n - i); hr[i] *= d < taps / 2 ? 0.5 + 0.5 * Math.cos((2 * Math.PI * d) / taps) : 0; hi[i] = 0; }
  fft(hr, hi);
  const out = new Float32Array(channel.length);
  const block = n - taps;
  for (let at = 0; at < channel.length; at += block) {
    const [re, im] = [new Float64Array(n), new Float64Array(n)];
    let loud = false;
    for (let i = 0; i < block && at + i < channel.length; i++) { re[i] = channel[at + i]; if (re[i]) loud = true; }
    if (!loud) continue;
    fft(re, im);
    for (let i = 0; i < n; i++) { const r = re[i] * hr[i] - im[i] * hi[i]; im[i] = re[i] * hi[i] + im[i] * hr[i]; re[i] = r; }
    fft(re, im, true);
    for (let i = 0; i < n; i++) { const to = at + (i < block + taps / 2 ? i : i - n); if (to >= 0 && to < out.length) out[to] += re[i]; }
  }
  return out;
}

/** Adds one voice to `out`. `sound`: { rate, channels, fps } – fps of a movie's own pictures, which its strip's content is counted in. */
function addVoice(out, voice, sound, fps, first, rate) {
  const s = voice.strip;
  const count = out[0].length;
  const contentFps = s.type === 'MOVIE' && s.v === 2 ? sound.fps ?? fps : fps;
  const perStep = rate / fps / STEPS;
  const steps = Math.ceil(count / perStep);
  const late = s.soundOffset ?? 0;
  const place = (f) => (((soundTime(s, f) + (s.skip ?? 0)) / contentFps) - late) * sound.rate;
  const mono = sound.channels.length === 1 || s.mono;
  let source = sound.channels.slice(0, 2);
  if (s.mono && source.length > 1) source = [Float32Array.from(source[0], (v, i) => (v + source[1][i]) / 2)];
  const equal = (s.modifiers ?? []).filter((m) => m.type === 'SOUND_EQUALIZER' && !m.mute);
  const pitched = s.anim?.fcurves?.pitch?.length || (s.pitch ?? 1) !== 1;
  const apart = s.keepPitch || pitched;

  // What the strip gives, before its gains, only while it plays.
  const parts = [];
  for (let k = 0; k < steps; k++) {
    const [f0, f1] = [first + k / STEPS, first + (k + 1) / STEPS];
    const mid = voice.at((f0 + f1) / 2);
    if (mid === null) continue;
    const half = 0.5 / STEPS;
    // The pace inside an outer strip is found from its middle, so that its edges do not matter.
    const [a, b] = [voice.at(f0 + half * 0.5) ?? mid, voice.at(f1 - half * 0.5) ?? mid];
    const slope = ((b - a) / (f1 - f0 - half)) || 0;
    const [l0, l1] = [mid - (slope * (f1 - f0)) / 2, mid + (slope * (f1 - f0)) / 2];
    const gain = (f) => voice.gain(f);
    const pan = (f) => keyedValue(s, 'pan', f, s.pan ?? 0);
    const inner = 1e-6 / STEPS;
    parts.push({ i0: Math.round(k * perStep), i1: Math.min(count, Math.round((k + 1) * perStep)), p0: place(l0), p1: place(l1), g0: gain(f0 + inner), g1: gain(f1 - inner), n0: pan(l0), n1: pan(l1), pitch: pitched ? keyedValue(s, 'pitch', mid, s.pitch ?? 1) : 1 });
  }
  if (!parts.length) return;
  const from = parts[0].i0;
  const to = parts.at(-1).i1;
  const raw = source.map(() => new Float32Array(to - from));
  if (apart) {
    const of = (i) => { let [lo, hi] = [0, parts.length - 1]; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (parts[m].i0 - from <= i) lo = m; else hi = m - 1; } return parts[lo]; };
    const ratio = sound.rate / rate;
    grains(source, raw, (i) => { const p = of(i); const t = (i + from - p.i0) / Math.max(1, p.i1 - p.i0); return t > 1.5 ? null : p.p0 + (p.p1 - p.p0) * t; }, (i) => { const p = of(i); const own = (p.p1 - p.p0) / Math.max(1, p.i1 - p.i0); return (s.keepPitch ? Math.sign(own) * ratio : own) * p.pitch; }, rate);
  } else for (const p of parts) {
    // Standing still there is nothing to hear.
    if (Math.abs(p.p1 - p.p0) < 1e-6) continue;
    const step = (p.p1 - p.p0) / Math.max(1, p.i1 - p.i0);
    for (let c = 0; c < source.length; c++) { const [src, dst] = [source[c], raw[c]]; for (let i = p.i0; i < p.i1; i++) dst[i - from] = read(src, p.p0 + (i - p.i0) * step); }
  }
  const heard = equal.reduce((list, m) => list.map((c) => equalize(c, m.eq, rate)), raw);
  for (const p of parts) {
    const [l0, r0] = panGains(s, p.n0, mono);
    const [l1, r1] = p.n1 === p.n0 ? [l0, r0] : panGains(s, p.n1, mono);
    const n = Math.max(1, p.i1 - p.i0);
    for (let i = p.i0; i < p.i1; i++) {
      const t = (i - p.i0) / n;
      const g = p.g0 + (p.g1 - p.g0) * t;
      out[0][i] += heard[0][i - from] * g * (l0 + (l1 - l0) * t);
      out[1][i] += (heard[1] ?? heard[0])[i - from] * g * (r0 + (r1 - r0) * t);
    }
  }
}

/** The mix of frames first … last. */
export function mixVoices(seq, sounds, fps, first, last, rate = 48000, scenes = null) {
  const count = Math.max(0, Math.round(((last - first + 1) / fps) * rate));
  const out = [new Float32Array(count), new Float32Array(count)];
  for (const voice of soundVoices(seq, scenes)) {
    const sound = sounds.get(voice.strip.clip);
    if (sound?.channels?.length) addVoice(out, voice, sound, fps, first, rate);
  }
  for (const c of out) for (let i = 0; i < count; i++) if (c[i] > 1) c[i] = 1; else if (c[i] < -1) c[i] = -1;
  return { rate, channels: out };
}

/** Which part of a sound (seconds) a strip plays at a frame, for drawing its waveform. */
export const soundSecond = (s, frame, fps, clipFps = fps) => (soundTime(s, frame) + (s.skip ?? 0)) / (s.type === 'MOVIE' && s.v === 2 ? clipFps : fps) - (s.soundOffset ?? 0);
