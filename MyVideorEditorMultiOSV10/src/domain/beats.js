// The beats of a piece of music: how much new sound comes in at each moment, the tempo that fits it
// best, then the row of beats that follows both. Pure.
import { fft, mixDown } from '../media/audiofx.js';

const SIZE = 1024;

/** New sound per moment: { flux, perSecond }. */
export function onsets(channels, rate) {
  const x = mixDown(channels);
  const hop = Math.max(1, Math.round(rate / 100));
  const frames = Math.max(1, Math.floor((x.length - SIZE) / hop));
  const flux = new Float32Array(frames);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  let last = new Float32Array(SIZE / 2);
  for (let f = 0; f < frames; f += 1) {
    for (let i = 0; i < SIZE; i += 1) { re[i] = x[f * hop + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE)); im[i] = 0; }
    fft(re, im);
    const now = new Float32Array(SIZE / 2);
    let sum = 0;
    for (let k = 1; k < SIZE / 2; k += 1) { now[k] = Math.log1p(10 * Math.hypot(re[k], im[k])); sum += Math.max(0, now[k] - last[k]); }
    if (f) flux[f] = sum;
    last = now;
  }
  // Against the surroundings: a loud passage does not hide a quiet one.
  const perSecond = rate / hop;
  const r = Math.round(perSecond * 0.5);
  const out = new Float32Array(frames);
  let run = 0;
  for (let i = -r; i < frames; i += 1) {
    if (i + r < frames) run += flux[i + r];
    if (i - r - 1 >= 0) run -= flux[i - r - 1];
    if (i >= 0) out[i] = Math.max(0, flux[i] - run / (Math.min(frames, i + r + 1) - Math.max(0, i - r)));
  }
  const power = Math.sqrt(out.reduce((s, v) => s + v * v, 0) / frames) || 1;
  return { flux: out.map((v) => v / power), perSecond };
}

const around = (x, i) => { const k = Math.round(i); return Math.max(x[k] ?? 0, 0.6 * (x[k - 1] ?? 0), 0.6 * (x[k + 1] ?? 0)); };

/** Beats per minute, those around 120 preferred. */
export function tempoOf({ flux, perSecond }) {
  let best = [0, 120];
  for (let bpm = 60; bpm <= 190; bpm += 0.5) {
    const lag = (60 / bpm) * perSecond;
    let sum = 0;
    let n = 0;
    for (let i = 0; i + lag * 4 < flux.length; i += 1) { if (flux[i] > 0.3) sum += flux[i] * (around(flux, i + lag) + 0.5 * around(flux, i + 2 * lag) + 0.5 * around(flux, i + 4 * lag)); n += 1; }
    const score = (sum / Math.max(1, n)) * Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.7) ** 2);
    if (score > best[0]) best = [score, bpm];
  }
  return best[1];
}

/** The seconds of the beats, and the tempo: { beats, bpm }. */
export function findBeats(channels, rate) {
  const found = onsets(channels, rate);
  const { flux, perSecond } = found;
  if (flux.length < perSecond || !flux.some(Boolean)) return { beats: [], bpm: 0 };
  const bpm = tempoOf(found);
  const gap = (60 / bpm) * perSecond;
  const score = new Float32Array(flux.length);
  const from = new Int32Array(flux.length).fill(-1);
  for (let i = 0; i < flux.length; i += 1) {
    let best = 0;
    for (let j = Math.max(0, Math.round(i - gap * 2)); j <= i - gap / 2; j += 1) { const v = score[j] - 12 * Math.log((i - j) / gap) ** 2; if (v > best) { best = v; from[i] = j; } }
    score[i] = flux[i] + best;
  }
  let end = Math.max(0, Math.floor(score.length - gap));
  for (let i = end; i < score.length; i += 1) if (score[i] > score[end]) end = i;
  const beats = [];
  for (let i = end; i >= 0; i = from[i]) beats.push(i / perSecond + SIZE / 2 / rate);
  return { beats: beats.reverse(), bpm };
}
