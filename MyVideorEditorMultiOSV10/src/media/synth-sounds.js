// The library's sound effects (domain/presets-audio.js): one recipe per family, shaped by the
// variant's parameters — length, pitch, brightness, speed, wobble, distance and room. Each item has
// its own random stream (seeded by its id), so variants of a family differ in their details too.
// Pure JavaScript; output { rate, channels: [left, right] }.
import { random, SYNTH_RATE } from './synth.js';
import { hashString, Kit } from './synth-kit.js';

const PENTA = [0, 2, 4, 7, 9];

/**
 * Recipes: (k, p) → draws into kit `k`. p: S seconds, P pitch shift (semitones), f frequency factor,
 * B brightness factor, sp speed, w wobble, wave ('sine' or 'square' for retro), rnd, seed.
 */
const R = {
  // ── transitions
  whoosh: (k, p) => k.band(0, p.S, 1, { from: 350 * p.f * p.B, to: 2200 * p.f * p.B, q: 1.6, a: p.S * 0.45, r: p.S * 0.5, pan: -0.6, panTo: 0.6, seed: p.seed }),
  swoosh: (k, p) => k.band(0, p.S, 1, { from: 2600 * p.f * p.B, to: 500 * p.f, q: 2.4, a: p.S * 0.3, r: p.S * 0.65, pan: 0.7, panTo: -0.7, seed: p.seed }),
  swish: (k, p) => k.band(0, p.S, 1, { from: 1400 * p.f * p.B, to: 4800 * p.B, q: 3, a: p.S * 0.6, r: p.S * 0.35, seed: p.seed }),
  riser: (k, p) => {
    k.band(0, p.S, 0.6, { from: 200 * p.f, to: 5000 * p.B, q: 2, a: p.S * 0.95, r: p.S * 0.04, curve: 2, seed: p.seed });
    k.tone('saw', 40 + p.P, 0, p.S * 0.97, 0.18, { a: p.S * 0.9, d: 0.01, s: 1, r: 0.03, slide: 24 / p.S, cutoff: 0.2 * p.B });
  },
  toneRiser: (k, p) => { for (const d of [-0.12, 0, 0.12, 12]) k.tone('saw', 48 + p.P + d, 0, p.S * 0.96, d === 12 ? 0.06 : 0.12, { a: p.S * 0.85, d: 0.01, s: 1, r: 0.04, slide: 24 / p.S, cutoff: 0.18 * p.B, pan: d * 2 }); },
  downlifter: (k, p) => {
    k.band(0, p.S, 0.7, { from: 5000 * p.B, to: 180 * p.f, q: 2, a: 0.02, r: p.S * 0.6, curve: 0.6, seed: p.seed });
    k.tone('sine', 64 + p.P, 0, p.S * 0.8, 0.25, { a: 0.01, d: p.S * 0.8, s: 0.2, r: 0.1, slide: -30 / p.S });
  },
  drop: (k, p) => k.tone('saw', 72 + p.P, 0, p.S * 0.85, 0.35, { a: 0.01, d: p.S * 0.8, s: 0.3, r: 0.15, slide: -24 / p.S, cutoff: 0.25 * p.B }),
  subDrop: (k, p) => { k.drum(0, 1, { pitch: 110 * p.f, end: 32 * p.f, length: p.S, drop: 2.5 / p.S, decay: 2.2 / p.S, click: 0 }); k.band(0, 0.3, 0.3, { from: 900 * p.B, q: 1, decay: 12, seed: p.seed }); },
  reverseCymbal: (k, p) => { k.band(0, p.S, 0.9, { from: 4500 * p.B, q: 0.8, mode: 'high', a: p.S * 0.96, r: p.S * 0.03, curve: 2, seed: p.seed }); for (const r of [1.41, 2.76]) k.fm(84 + p.P, 0, p.S * 0.97, 0.05, { ratio: r, index: 3, idecay: -1 / p.S, decay: -2 / p.S, a: p.S * 0.9 }); },
  tapeStop: (k, p) => { for (const n of [0, 7, 12]) k.tone('saw', 60 + p.P + n, 0, p.S * 0.9, 0.16, { a: 0.005, d: 0.1, s: 1, r: 0.08, slide: -40 / p.S, cutoff: 0.2 * p.B }); k.drum(0, 0.5, { pitch: 120, end: 30, length: p.S, drop: 2 / p.S, decay: 1.5 / p.S }); },
  rewind: (k, p) => {
    const n = Math.round(p.S * 14 * p.sp);
    for (let i = 0; i < n; i += 1) k.band(i / (14 * p.sp), 0.07, 0.6, { from: (3200 - (i % 4) * 400) * p.B, to: 1200 * p.B, q: 4, a: 0.005, r: 0.03, seed: p.seed + i });
    k.tone('saw', 70 + p.P, 0, p.S, 0.08, { a: 0.01, d: 0.1, s: 1, r: 0.05, slide: 18 / p.S, cutoff: 0.15, vibrato: 0.08 });
  },
  glitch: (k, p) => {
    const n = Math.round(p.S * 18 * p.sp);
    for (let i = 0; i < n; i += 1) {
      const t = p.rnd() * p.S * 0.95;
      if (p.rnd() < 0.5) k.tone('square', 60 + p.P + Math.floor(p.rnd() * 36), t, 0.02 + p.rnd() * 0.05, 0.2, { a: 0.001, d: 0.01, s: 1, r: 0.005, cutoff: 0.6 * p.B });
      else k.band(t, 0.03 + p.rnd() * 0.05, 0.6, { from: (500 + p.rnd() * 4000) * p.B, q: 3, a: 0.001, r: 0.005, seed: p.seed + i });
    }
  },
  zip: (k, p) => { const n = Math.round(24 * p.sp); for (let i = 0; i < n; i += 1) k.band((i / n) * p.S * 0.9, 0.02, 0.7, { from: (900 + i * 90) * p.f * p.B, q: 5, a: 0.001, r: 0.01, seed: p.seed + i }); },
  swipe: (k, p) => k.band(0, p.S, 1, { from: 800 * p.f * p.B, to: 3200 * p.B, q: 3, a: p.S * 0.2, r: p.S * 0.8, pan: -0.4, panTo: 0.4, seed: p.seed }),
  passBy: (k, p) => {
    k.band(0, p.S, 0.9, { from: 900 * p.f * p.B, to: 500 * p.f, q: 1.5, a: p.S * 0.5, r: p.S * 0.5, pan: -1, panTo: 1, seed: p.seed });
    k.tone('saw', 52 + p.P, 0, p.S, 0.1, { a: p.S * 0.5, d: 0.01, s: 1, r: p.S * 0.4, slide: -7 / p.S, cutoff: 0.08 * p.B });
  },
  spin: (k, p) => k.band(0, p.S, 1, { from: 700 * p.f * p.B, to: 1600 * p.f * p.B, q: 3, a: p.S * 0.25, r: p.S * 0.4, trem: { rate: 9 * p.sp, depth: 0.85 }, pan: -0.8, panTo: 0.8, seed: p.seed }),
  shimmer: (k, p) => {
    const n = Math.round(14 * p.sp);
    for (let i = 0; i < n; i += 1) k.fm(84 + p.P + PENTA[i % 5] + 12 * Math.floor(i / 5), (i / n) * p.S * 0.6, p.S * 0.5, 0.18, { ratio: 3.5, index: 1.4 * p.B, idecay: 3, decay: 3, pan: p.rnd() * 1.6 - 0.8 });
    k.band(0, p.S, 0.15, { from: 6000 * p.B, q: 1, a: p.S * 0.5, r: p.S * 0.5, seed: p.seed });
    p.room = Math.max(p.room, 0.35);
  },

  // ── UI and alerts
  click: (k, p) => { k.noise(0, 0.02, 0.8, { color: Math.min(1, p.B), decay: 200 }); k.tone('square', 96 + p.P, 0, 0.01, 0.2, { a: 0.0005, d: 0.01, s: 0, r: 0.005 }); },
  tap: (k, p) => { k.tone(p.wave, 84 + p.P, 0, 0.02, 0.6, { a: 0.001, d: 0.04, s: 0, r: 0.03 }); k.band(0, 0.03, 0.4, { from: 3000 * p.B, q: 3, decay: 80, seed: p.seed }); },
  pop: (k, p) => k.tone(p.wave, 72 + p.P, 0, 0.06, 0.8, { a: 0.001, d: 0.05, s: 0, r: 0.05, slide: -60, cutoff: p.wave === 'square' ? 0.4 : 1 }),
  beep: (k, p) => k.tone(p.wave, 81 + p.P, 0, p.S * 0.75, 0.5, { a: 0.005, d: 0.01, s: 1, r: 0.05, cutoff: Math.min(1, 0.6 * p.B) }),
  doubleBeep: (k, p) => { for (const t of [0, p.S * 0.45]) k.tone(p.wave, 83 + p.P, t, p.S * 0.3, 0.45, { a: 0.004, d: 0.01, s: 1, r: 0.03, cutoff: Math.min(1, 0.6 * p.B) }); },
  notify: (k, p) => { k.tone(p.wave, 79 + p.P, 0, 0.12, 0.45, { a: 0.003, d: 0.2, s: 0.2, r: 0.1 }); k.tone(p.wave, 86 + p.P, 0.14, 0.2, 0.45, { a: 0.003, d: 0.5, s: 0, r: 0.1 }); },
  success: (k, p) => { for (const [i, n] of [0, 4, 7, 12].entries()) (p.wave === 'square' ? k.tone('square', 72 + p.P + n, i * 0.08, 0.1, 0.25, { a: 0.002, d: 0.1, s: 0.4, r: 0.1, cutoff: 0.5 }) : k.fm(72 + p.P + n, i * 0.08, 0.6, 0.4, { ratio: 1, index: 0.8 * p.B, idecay: 6, decay: 4 })); },
  error: (k, p) => { for (const [i, n] of [58, 55].entries()) k.tone(p.wave === 'square' ? 'square' : 'saw', n + p.P, i * 0.2, 0.16, 0.35, { a: 0.004, d: 0.05, s: 0.8, r: 0.05, cutoff: 0.25 * p.B }); },
  warning: (k, p) => { for (let i = 0; i < 4; i += 1) k.tone(p.wave === 'square' ? 'square' : 'triangle', (i % 2 ? 72 : 77) + p.P, i * 0.22 / p.sp, 0.16 / p.sp, 0.45, { a: 0.004, d: 0.02, s: 1, r: 0.03, cutoff: 0.5 * p.B }); },
  toggleOn: (k, p) => { k.noise(0, 0.012, 0.4, { color: 1, decay: 300 }); k.tone(p.wave, 74 + p.P, 0.01, 0.09, 0.4, { a: 0.002, d: 0.08, s: 0.2, r: 0.05, slide: 60 }); },
  toggleOff: (k, p) => { k.noise(0, 0.012, 0.4, { color: 1, decay: 300 }); k.tone(p.wave, 80 + p.P, 0.01, 0.09, 0.4, { a: 0.002, d: 0.08, s: 0.2, r: 0.05, slide: -60 }); },
  message: (k, p) => { for (const [i, n] of [88, 93].entries()) (p.wave === 'square' ? k.tone('square', n + p.P - 12, i * 0.12, 0.08, 0.25, { a: 0.002, d: 0.1, s: 0.3, r: 0.05, cutoff: 0.5 }) : k.fm(n + p.P, i * 0.12, 0.5, 0.35, { ratio: 2, index: 1 * p.B, idecay: 5, decay: 5 })); },
  keypress: (k, p) => { k.band(0, 0.03, 0.8, { from: 2500 * p.B, q: 2, decay: 120, seed: p.seed }); k.drum(0, 0.4, { pitch: 320 * p.f, end: 200 * p.f, length: 0.05, drop: 60, decay: 60, click: 0 }); },
  select: (k, p) => k.tone(p.wave, 84 + p.P, 0, 0.08, 0.45, { a: 0.002, d: 0.1, s: 0.2, r: 0.06, slide: 12, cutoff: Math.min(1, 0.5 * p.B) }),
  tick: (k, p) => k.band(0, 0.01, 1, { from: 4000 * p.B * p.f, q: 2, a: 0.0005, r: 0.004, seed: p.seed }),
  bubble: (k, p) => k.tone(p.wave, 70 + p.P, 0, 0.08, 0.6, { a: 0.002, d: 0.08, s: 0.3, r: 0.05, slide: 90, cutoff: p.wave === 'square' ? 0.4 : 1 }),
  unlock: (k, p) => { k.noise(0, 0.015, 0.6, { color: 1, decay: 250 }); k.noise(0.09, 0.015, 0.6, { color: 1, decay: 250, seed: 4 }); k.tone(p.wave, 76 + p.P, 0.12, 0.2, 0.35, { a: 0.005, d: 0.2, s: 0.3, r: 0.1, slide: 24, cutoff: Math.min(1, 0.6 * p.B) }); },

  // ── impacts
  boom: (k, p) => { k.kick(0, 1); k.band(0, p.S, 0.7, { from: 220 * p.B, q: 0.7, mode: 'low', a: 0.003, r: 0.2, decay: 2.5 / p.S * 1.6, seed: p.seed }); k.tone('sine', 28 + p.P, 0, p.S * 0.75, 0.6, { a: 0.005, d: p.S * 0.75, s: 0, r: 0.2, slide: -6 }); },
  hit: (k, p) => { k.drum(0, 1, { pitch: 200 * p.f, end: 60 * p.f, length: p.S, drop: 20, decay: 8 / p.S * 0.8 }); k.band(0, 0.15, 0.6, { from: 2000 * p.B, q: 1, decay: 30, seed: p.seed }); },
  thud: (k, p) => { k.drum(0, 1, { pitch: 120 * p.f, end: 50 * p.f, length: p.S, drop: 25, decay: 12 * 0.6 / p.S, click: 0.1 }); k.band(0, 0.12, 0.4, { from: 400 * p.B, q: 1, decay: 30, seed: p.seed }); },
  punch: (k, p) => { k.drum(0, 1, { pitch: 180 * p.f, end: 60 * p.f, length: p.S, drop: 30, decay: 14 * 0.4 / p.S }); k.band(0, 0.06, 0.8, { from: 1500 * p.B, q: 1, decay: 50, seed: p.seed }); k.noise(0, 0.04, 0.4, { color: 0.8, decay: 80 }); },
  slam: (k, p) => { k.drum(0, 1, { pitch: 100 * p.f, end: 40 * p.f, length: p.S, drop: 15, decay: 6 / p.S }); k.band(0, p.S * 0.5, 0.6, { from: 400 * p.B, q: 0.8, decay: 10, seed: p.seed }); p.room = Math.max(p.room, 0.25); },
  crash: (k, p) => {
    for (let i = 0; i < 14; i += 1) k.band(p.rnd() * 0.25, 0.3 + p.rnd() * p.S * 0.5, 0.25, { from: (2000 + p.rnd() * 4000) * p.B, q: 8, a: 0.002, r: 0.1, decay: 6, seed: p.seed + i, pan: p.rnd() - 0.5 });
    k.band(0, p.S, 0.5, { from: 3000 * p.B, q: 0.7, mode: 'high', a: 0.002, r: 0.2, decay: 3, seed: p.seed + 99 });
    k.drum(0, 0.7, { pitch: 140 * p.f, end: 50, length: 0.5, decay: 9 });
  },
  metalHit: (k, p) => { k.fm(48 + p.P, 0, p.S, 0.6, { ratio: 1.41, index: 4 * p.B, idecay: 2, decay: 2.5 / p.S * 1.5 }); k.fm(55 + p.P, 0, p.S, 0.35, { ratio: 2.76, index: 3 * p.B, idecay: 3, decay: 3 / p.S * 1.5 }); k.noise(0, 0.02, 0.5, { color: 1, decay: 150 }); },
  woodKnock: (k, p) => { k.fm(67 + p.P, 0, p.S, 0.7, { ratio: 4, index: 1.5 * p.B, idecay: 30, decay: 25 * 0.4 / p.S }); k.band(0, 0.05, 0.4, { from: 900 * p.B, q: 4, decay: 50, seed: p.seed }); },
  explosion: (k, p) => {
    k.drum(0, 1, { pitch: 80 * p.f, end: 30, length: p.S, drop: 6, decay: 2 / p.S * 2.5 });
    k.band(0, p.S, 1, { from: 700 * p.B, to: 150, q: 0.7, mode: 'low', a: 0.005, r: 0.3, decay: 1.2 / p.S * 2.5, seed: p.seed });
    for (let i = 0; i < 25; i += 1) k.noise(p.rnd() * p.S * 0.6, 0.01, 0.3 * p.rnd(), { color: 0.9, decay: 300, seed: p.seed + i });
  },
  subHit: (k, p) => { k.drum(0, 1, { pitch: 60 * p.f, end: 30 * p.f, length: p.S, drop: 3, decay: 2.5 / p.S * 1.4, click: 0.2 }); k.tone('sine', 31 + p.P, 0, p.S * 0.6, 0.4, { a: 0.003, d: p.S * 0.6, s: 0, r: 0.2 }); },
  trailerHit: (k, p) => {
    for (const n of [36, 43, 48, 51]) k.tone('saw', n + p.P, 0, p.S * 0.7, 0.2, { a: 0.02, d: p.S * 0.7, s: 0.2, r: p.S * 0.3, cutoff: 0.12 * p.B, vibrato: 0.002 });
    k.drum(0, 1, { pitch: 90 * p.f, end: 35, length: p.S * 0.6, decay: 3 });
    k.band(0, p.S * 0.4, 0.4, { from: 1200 * p.B, q: 0.7, decay: 6, seed: p.seed });
    p.room = Math.max(p.room, 0.4);
  },
  bodyFall: (k, p) => { k.drum(0, 1, { pitch: 90 * p.f, end: 45, length: 0.4, decay: 10 }); k.band(0.02, 0.25, 0.5, { from: 500 * p.B, q: 1, decay: 15, seed: p.seed }); k.drum(0.13 / p.sp, 0.5, { pitch: 110 * p.f, end: 50, length: 0.25, decay: 14 }); },
  doorSlam: (k, p) => { k.drum(0, 1, { pitch: 110 * p.f, end: 55, length: 0.5, decay: 9 }); k.band(0, 0.3, 0.6, { from: 700 * p.B, q: 2, decay: 20, seed: p.seed }); k.band(0.04, p.S * 0.5, 0.2, { from: 2500 * p.B, q: 6, trem: { rate: 30, depth: 0.8 }, decay: 8, seed: p.seed + 1 }); p.room = Math.max(p.room, 0.25); },
  stomp: (k, p) => { k.drum(0, 1, { pitch: 70 * p.f, end: 40, length: p.S, decay: 14 * 0.6 / p.S, click: 0.2 }); k.band(0, 0.1, 0.5, { from: 300 * p.B, q: 0.8, mode: 'low', decay: 25, seed: p.seed }); },
  rumble: (k, p) => { k.band(0, p.S, 1, { from: 90 * p.f * p.B, q: 0.7, mode: 'low', a: p.S * 0.2, r: p.S * 0.5, trem: { rate: 3 * p.sp, depth: 0.5 }, seed: p.seed }); k.drum(0, 0.5, { pitch: 60 * p.f, end: 30, length: p.S * 0.5, decay: 2 }); },
  clang: (k, p) => { k.fm(60 + p.P, 0, p.S, 0.5, { ratio: 3.7, index: 5 * p.B, idecay: 3, decay: 1.8 / p.S * 1.2 }); k.fm(64 + p.P, 0.005, p.S, 0.3, { ratio: 2.4, index: 3 * p.B, idecay: 4, decay: 2.5 / p.S * 1.2 }); },
  smash: (k, p) => {
    k.band(0, p.S, 0.6, { from: 3500 * p.B, q: 0.8, mode: 'high', a: 0.001, r: 0.2, decay: 4, seed: p.seed });
    for (let i = 0; i < 18; i += 1) k.fm(88 + p.P + Math.floor(p.rnd() * 12), p.rnd() * 0.4, 0.5, 0.1, { ratio: 2.7, index: 2, idecay: 8, decay: 9, pan: p.rnd() * 1.4 - 0.7 });
    k.drum(0, 0.6, { pitch: 150 * p.f, end: 70, length: 0.3, decay: 12 });
  },

  // ── nature and weather
  rain: (k, p) => {
    k.band(0, p.S, 0.35 * p.B, { from: 2500 * p.B, q: 0.6, mode: 'high', a: 0.6, r: 0.6, seed: p.seed });
    const n = Math.round(p.S * 45 * p.sp);
    for (let i = 0; i < n; i += 1) k.band(p.rnd() * p.S, 0.03, 0.25 + p.rnd() * 0.3, { from: (1800 + p.rnd() * 3000) * p.B, q: 4, a: 0.001, r: 0.02, pan: p.rnd() * 1.6 - 0.8, seed: p.seed + i });
  },
  thunder: (k, p) => {
    const t0 = p.dist ? 0.4 : 0.05;
    k.band(t0, 0.5, 0.8 * p.B, { from: 3000 * p.B, q: 0.7, mode: 'high', a: 0.005, r: 0.2, decay: 6, seed: p.seed });
    k.band(t0, p.S - t0, 1, { from: 320 * p.f, to: 70, q: 0.7, mode: 'low', a: 0.08, r: p.S * 0.4, decay: 0.6, trem: { rate: 4 * p.sp, depth: 0.6 }, seed: p.seed + 1 });
    k.drum(t0, 0.5, { pitch: 60, end: 30, length: 1.5, decay: 2 });
  },
  wind: (k, p) => {
    k.band(0, p.S, 0.9, { from: 420 * p.B * p.f, to: 680 * p.B * p.f, q: 4, a: p.S * 0.3, r: p.S * 0.3, trem: { rate: 0.35 * p.sp, depth: 0.7 }, seed: p.seed });
    k.band(0, p.S, 0.5, { from: 1100 * p.B * p.f, to: 900 * p.B * p.f, q: 7, a: p.S * 0.4, r: p.S * 0.3, trem: { rate: 0.23 * p.sp, depth: 0.8, phase: 2 }, pan: 0.4, panTo: -0.4, seed: p.seed + 1 });
  },
  waves: (k, p) => {
    const per = 3 / p.sp;
    for (let t = 0, i = 0; t < p.S; t += per * (0.8 + p.rnd() * 0.4), i += 1) {
      k.band(t, per * 1.3, 0.9, { from: 500 * p.B, to: 1500 * p.B, q: 0.7, a: per * 0.55, r: per * 0.7, pan: (i % 2 ? 0.3 : -0.3), seed: p.seed + i });
      k.band(t + per * 0.4, per * 0.9, 0.5, { from: 250, q: 0.7, mode: 'low', a: per * 0.3, r: per * 0.6, seed: p.seed + 50 + i });
    }
  },
  stream: (k, p) => {
    k.band(0, p.S, 0.5, { from: 1800 * p.B, q: 3, a: 0.5, r: 0.5, trem: { rate: 7 * p.sp, depth: 0.5 }, seed: p.seed });
    const n = Math.round(p.S * 30 * p.sp);
    for (let i = 0; i < n; i += 1) k.tone('sine', 80 + p.P + p.rnd() * 16, p.rnd() * p.S, 0.03, 0.08, { a: 0.002, d: 0.03, s: 0, r: 0.01, slide: 40, pan: p.rnd() * 1.4 - 0.7 });
  },
  birds: (k, p) => {
    for (let t = 0.1, i = 0; t < p.S - 0.4; i += 1) {
      const base = 88 + p.P + p.rnd() * 8;
      const count = 2 + Math.floor(p.rnd() * 5);
      const pan = p.rnd() * 1.4 - 0.7;
      for (let c = 0; c < count; c += 1) k.tone('sine', base + p.rnd() * 4, t + c * 0.09 / p.sp, 0.05 + p.rnd() * 0.05, 0.25, { a: 0.005, d: 0.05, s: 0.5, r: 0.02, slide: (p.rnd() < 0.5 ? 1 : -1) * (40 + p.rnd() * 80), vibrato: 0.02, pan });
      t += (count * 0.09) / p.sp + 0.25 + p.rnd() * 0.9 / p.sp;
    }
  },
  crickets: (k, p) => {
    for (const [pan, off, pitch] of [[-0.5, 0, 98], [0.5, 0.17, 99.5]]) {
      for (let t = off; t < p.S - 0.2; t += 0.36 / p.sp) for (let c = 0; c < 4; c += 1) k.tone('sine', pitch + p.P, t + c * 0.033, 0.018, 0.25, { a: 0.003, d: 0.01, s: 0.8, r: 0.006, pan });
    }
  },
  frogs: (k, p) => {
    for (let t = 0.1, i = 0; t < p.S - 0.3; i += 1) {
      const pan = i % 2 ? 0.4 : -0.4;
      const n = 45 + p.P + p.rnd() * 5;
      k.fm(n, t, 0.12, 0.5, { ratio: 0.5, index: 4 * p.B, idecay: 5, decay: 8, pan });
      k.fm(n + 1, t + 0.14, 0.1, 0.4, { ratio: 0.5, index: 4 * p.B, idecay: 5, decay: 10, pan });
      t += (0.5 + p.rnd() * 0.6) / p.sp;
    }
  },
  owl: (k, p) => {
    for (let t = 0.1; t < p.S - 1.4; t += 2 / p.sp) for (const [dt, len] of [[0, 0.3], [0.5, 0.15], [0.7, 0.15], [0.95, 0.4]]) k.tone('sine', 62 + p.P, t + dt, len, 0.5, { a: 0.05, d: 0.1, s: 0.8, r: 0.1, slide: -2, vibrato: 0.004 });
    k.band(0, p.S, 0.05, { from: 600, q: 2, a: 0.5, r: 0.5, seed: p.seed });
  },
  fire: (k, p) => {
    k.band(0, p.S, 0.5, { from: 300 * p.B, q: 0.7, mode: 'low', a: 0.4, r: 0.4, trem: { rate: 1.3, depth: 0.4 }, seed: p.seed });
    const n = Math.round(p.S * 30 * p.sp);
    for (let i = 0; i < n; i += 1) k.noise(p.rnd() * p.S, 0.015, 0.2 + p.rnd() * 0.6, { color: Math.min(1, 0.8 * p.B), decay: 250 + p.rnd() * 300, pan: p.rnd() - 0.5, seed: p.seed + i });
  },
  leaves: (k, p) => { const n = Math.round(p.S * 10 * p.sp); for (let i = 0; i < n; i += 1) k.band(p.rnd() * p.S * 0.9, 0.08 + p.rnd() * 0.25, 0.5, { from: (2200 + p.rnd() * 2500) * p.B, q: 1, a: 0.02, r: 0.08, trem: { rate: 25, depth: 0.7 }, pan: p.rnd() * 1.4 - 0.7, seed: p.seed + i }); },
  drips: (k, p) => { for (let t = 0.05; t < p.S - 0.3; t += (0.3 + p.rnd() * 0.6) / p.sp) k.tone('sine', 76 + p.P + p.rnd() * 14, t, 0.04, 0.5, { a: 0.001, d: 0.05, s: 0, r: 0.03, slide: 35, pan: p.rnd() - 0.5 }); p.room = Math.max(p.room, 0.4); },
  storm: (k, p) => {
    k.band(0, p.S, 0.45, { from: 2200 * p.B, q: 0.6, mode: 'high', a: 0.6, r: 0.6, seed: p.seed });
    k.band(0, p.S, 0.7, { from: 380 * p.B, to: 650 * p.B, q: 3, a: p.S * 0.2, r: p.S * 0.3, trem: { rate: 0.4 * p.sp, depth: 0.6 }, seed: p.seed + 1 });
    const t0 = p.S * 0.3;
    k.band(t0, 0.5, 0.8, { from: 3000, q: 0.7, mode: 'high', decay: 6, seed: p.seed + 2 });
    k.band(t0, p.S - t0, 1, { from: 300 * p.f, to: 70, q: 0.7, mode: 'low', a: 0.05, r: p.S * 0.3, decay: 0.7, trem: { rate: 4, depth: 0.6 }, seed: p.seed + 3 });
  },
  cuckoo: (k, p) => { for (let t = 0.1; t < p.S - 0.6; t += 0.9 / p.sp) for (const [dt, n] of [[0, 79], [0.28, 75]]) { k.tone('sine', n + p.P, t + dt, 0.2, 0.45, { a: 0.02, d: 0.1, s: 0.7, r: 0.08 }); k.tone('sine', n + p.P + 12, t + dt, 0.2, 0.05, { a: 0.02, d: 0.1, s: 0.7, r: 0.08 }); } p.room = Math.max(p.room, 0.3); },
  bees: (k, p) => { for (let i = 0; i < 4; i += 1) k.tone('saw', 55 + p.P + i * 0.3 + p.rnd(), p.rnd() * 0.5, p.S - 0.6, 0.12, { a: 0.4, d: 0.1, s: 1, r: 0.3, vibrato: 0.02 + p.rnd() * 0.02, cutoff: 0.15 * p.B, pan: p.rnd() * 1.6 - 0.8 }); },
  hail: (k, p) => { const n = Math.round(p.S * 60 * p.sp); for (let i = 0; i < n; i += 1) k.band(p.rnd() * p.S, 0.015, 0.4 + p.rnd() * 0.5, { from: (3000 + p.rnd() * 2000) * p.B, q: 2, a: 0.0005, r: 0.008, pan: p.rnd() * 1.6 - 0.8, seed: p.seed + i }); },
  cicadas: (k, p) => k.band(0, p.S, 0.8, { from: 4500 * p.B * p.f, q: 6, a: p.S * 0.3, r: p.S * 0.3, trem: { rate: 55 * p.sp, depth: 0.85 }, seed: p.seed }),

  // ── people and crowd
  applause: (k, p) => { const n = Math.round(p.S * 55 * p.sp); for (let i = 0; i < n; i += 1) k.band((i / n) * p.S * 0.9 + p.rnd() * 0.05, 0.05, 0.3, { from: (1000 + p.rnd() * 1500) * p.B, q: 1.5, a: 0.001, r: 0.02, decay: 60, pan: p.rnd() * 2 - 1, seed: p.seed + i }); },
  cheer: (k, p) => {
    const n = Math.round(10 * p.sp);
    for (let i = 0; i < n; i += 1) k.voice(55 + p.P + p.rnd() * 14, p.rnd() * 0.3, p.S * (0.6 + p.rnd() * 0.3), 0.3, { vowel: ['a', 'e', 'o'][i % 3], to: 'a', slide: p.rnd() * 3, vibrato: 0.03, a: 0.15, r: 0.5, breath: 0.2, pan: p.rnd() * 1.6 - 0.8, seed: p.seed + i });
    R.applause(k, { ...p, sp: p.sp * 0.6 });
  },
  crowd: (k, p) => {
    const n = Math.round(p.S * 14 * p.sp);
    for (let i = 0; i < n; i += 1) k.voice(47 + p.P + p.rnd() * 10, p.rnd() * p.S * 0.95, 0.12 + p.rnd() * 0.2, 0.12, { vowel: 'aeiou'[Math.floor(p.rnd() * 5)], to: 'aeiou'[Math.floor(p.rnd() * 5)], slide: p.rnd() * 6 - 3, a: 0.03, r: 0.06, breath: 0.15, pan: p.rnd() * 1.6 - 0.8, seed: p.seed + i });
    k.band(0, p.S, 0.12, { from: 500, q: 0.8, a: 0.5, r: 0.5, seed: p.seed });
  },
  rhythmClap: (k, p) => { const beat = 0.5 / p.sp; for (let t = 0; t < p.S - 0.2; t += beat) for (let j = 0; j < 6; j += 1) k.clap(t + p.rnd() * 0.02, 0.25, p.rnd() * 1.4 - 0.7, p.seed + j); },
  footsteps: (k, p) => { for (let t = 0.05, i = 0; t < p.S - 0.15; t += 0.5 / p.sp, i += 1) { const pan = i % 2 ? 0.2 : -0.2; k.drum(t, 0.6, { pitch: 150 * p.f, end: 80, length: 0.12, decay: 30, click: 0.05, pan }); k.band(t + 0.01, 0.06, 0.3, { from: 1200 * p.B, q: 1, decay: 50, pan, seed: p.seed + i }); } },
  running: (k, p) => { for (let t = 0.05, i = 0; t < p.S - 0.1; t += 0.28 / p.sp, i += 1) { const pan = i % 2 ? 0.25 : -0.25; k.drum(t, 0.5, { pitch: 170 * p.f, end: 90, length: 0.09, decay: 35, click: 0.05, pan }); k.band(t, 0.05, 0.35, { from: 1500 * p.B, q: 1, decay: 60, pan, seed: p.seed + i }); } },
  heartbeat: (k, p) => { for (let t = 0; t < p.S - 0.3; t += 1 / p.sp) { k.drum(t, 0.8, { pitch: 70 * p.f, end: 40, length: 0.2, decay: 14 }); k.drum(t + 0.25 / p.sp, 0.55, { pitch: 65 * p.f, end: 40, length: 0.2, decay: 16 }); } },
  whistle: (k, p) => { const tune = [[0, 0, 0.25], [0.3, 4, 0.2], [0.55, 7, 0.45]]; for (const [t, n, len] of tune) k.tone('sine', 84 + p.P + n, t / p.sp, len / p.sp, 0.45, { a: 0.03, d: 0.05, s: 0.9, r: 0.06, vibrato: 0.008 + p.w }); k.band(0, p.S * 0.8, 0.04, { from: 3000, q: 6, a: 0.05, r: 0.1, seed: p.seed }); },
  wolfWhistle: (k, p) => { k.tone('sine', 79 + p.P, 0, 0.2, 0.45, { a: 0.02, d: 0.05, s: 0.9, r: 0.03, slide: 60 }); k.tone('sine', 79 + p.P, 0.32, 0.12, 0.45, { a: 0.02, d: 0.05, s: 0.9, r: 0.01, slide: 100 }); k.tone('sine', 91 + p.P, 0.45, 0.4, 0.45, { a: 0.005, d: 0.05, s: 0.9, r: 0.06, slide: -42 }); },
  snap: (k, p) => { k.band(0, 0.05, 1, { from: 2500 * p.B, q: 1.2, a: 0.0005, r: 0.01, decay: 90, seed: p.seed }); k.noise(0, 0.005, 0.5, { color: 1, decay: 600 }); p.room = Math.max(p.room, 0.15); },
  knock: (k, p) => { for (const t of [0, 0.22, 0.44]) { k.fm(55 + p.P, t / p.sp, 0.2, 0.6, { ratio: 3.1, index: 1.2 * p.B, idecay: 30, decay: 20 }); k.drum(t / p.sp, 0.6, { pitch: 140 * p.f, end: 90, length: 0.1, decay: 35 }); } p.room = Math.max(p.room, 0.2); },
  breath: (k, p) => { k.band(0, p.S * 0.45, 0.6, { from: 900 * p.B, q: 0.8, a: p.S * 0.3, r: p.S * 0.12, seed: p.seed }); k.band(p.S * 0.5, p.S * 0.48, 0.5, { from: 650 * p.B, q: 0.8, a: 0.1, r: p.S * 0.3, seed: p.seed + 1 }); },
  wow: (k, p) => { for (let i = 0; i < 5; i += 1) k.voice(55 + p.P + i * 0.4 + p.rnd() * 3, p.rnd() * 0.08, p.S * 0.85, 0.35, { vowel: 'u', to: 'a', slide: 3, vibrato: 0.02, a: 0.08, r: 0.4, breath: 0.1, pan: (i - 2) * 0.3, seed: p.seed + i }); },
  aww: (k, p) => { for (let i = 0; i < 5; i += 1) k.voice(60 + p.P + i * 0.4 + p.rnd() * 3, p.rnd() * 0.08, p.S * 0.85, 0.35, { vowel: 'a', to: 'o', slide: -5, vibrato: 0.02, a: 0.08, r: 0.5, breath: 0.12, pan: (i - 2) * 0.3, seed: p.seed + i }); },
  laugh: (k, p) => { const n = Math.round(8 * p.sp); for (let i = 0; i < n; i += 1) k.voice(62 + p.P - i * 0.5, (i * 0.17) / p.sp, 0.1, 0.6, { vowel: 'a', to: 'a', slide: -8, vibrato: 0.01, a: 0.01, r: 0.04, breath: 0.35, seed: p.seed + i }); },
  hum: (k, p) => { const tune = [0, 2, 4, 2, 0, -3, 0]; tune.forEach((n, i) => k.voice(55 + p.P + n, (i * p.S * 0.9) / tune.length, (p.S * 0.9) / tune.length + 0.05, 0.6, { vowel: 'u', to: 'u', vibrato: 0.008, a: 0.05, r: 0.08, breath: 0.03, seed: p.seed + i })); },
  stadium: (k, p) => { R.crowd(k, { ...p, sp: p.sp * 1.4 }); R.cheer(k, p); k.tone('saw', 50 + p.P, p.S * 0.1, 0.8, 0.12, { a: 0.03, d: 0.1, s: 0.9, r: 0.2, cutoff: 0.15 }); p.room = Math.max(p.room, 0.4); },

  // ── machines and tech
  typing: (k, p) => { const n = Math.round(p.S * 9 * p.sp); for (let i = 0; i < n; i += 1) k.noise(i * (p.S * 0.95 / n) + ((i * 7) % 5) / 100, 0.03, 0.5, { color: Math.min(1, 0.9 * p.B), decay: 120, seed: i * 3 + p.seed }); },
  shutter: (k, p) => { k.noise(0, 0.05, 0.7, { color: Math.min(1, 0.9 * p.B), decay: 90 }); k.noise(0.12 / p.sp, 0.08, 0.6, { color: Math.min(1, 0.8 * p.B), decay: 60, seed: 9 }); },
  laser: (k, p) => k.tone('square', 96 + p.P, 0, p.S * 0.8, 0.3, { a: 0.002, d: p.S * 0.8, s: 0, r: 0.05, slide: -60 * p.sp, cutoff: 0.5 * p.B }),
  phoneRing: (k, p) => { for (let t = 0; t < p.S - 0.3; t += 1.6 / p.sp) for (let j = 0; j < 20; j += 1) k.tone('sine', (j % 2 ? 79 : 76) + p.P, t + j * 0.05, 0.05, 0.35, { a: 0.002, d: 0.01, s: 1, r: 0.004, cutoff: Math.min(1, p.B) }); },
  alarm: (k, p) => { for (let t = 0; t < p.S - 0.2; t += 0.6 / p.sp) for (let j = 0; j < 4; j += 1) k.tone('square', 88 + p.P, t + j * 0.1 / p.sp, 0.05 / p.sp, 0.3, { a: 0.001, d: 0.01, s: 1, r: 0.004, cutoff: 0.6 * p.B }); },
  siren: (k, p) => { const half = 0.9 / p.sp; for (let t = 0, up = true; t < p.S - 0.1; t += half, up = !up) k.tone('saw', (up ? 72 : 84) + p.P, t, half, 0.3, { a: 0.01, d: 0.01, s: 1, r: 0.01, slide: (up ? 12 : -12) / half, cutoff: 0.3 * p.B }); },
  engine: (k, p) => { k.tone('saw', 31 + p.P, 0, p.S - 0.3, 0.5, { a: 0.3, d: 0.1, s: 1, r: 0.3, cutoff: 0.06 * p.B, vibrato: 0.01 }); k.band(0, p.S, 0.6, { from: 160 * p.f, q: 1, mode: 'low', a: 0.3, r: 0.3, trem: { rate: 25 * p.sp, depth: 0.7 }, seed: p.seed }); },
  motor: (k, p) => { k.tone('saw', 50 + p.P, 0, p.S - 0.2, 0.3, { a: 0.2, d: 0.1, s: 1, r: 0.2, cutoff: 0.2 * p.B, vibrato: 0.004, slide: 2 / p.S }); k.band(0, p.S, 0.3, { from: 1500 * p.f * p.B, q: 6, a: 0.2, r: 0.2, seed: p.seed }); },
  robot: (k, p) => { let t = 0; for (let i = 0; t < p.S - 0.1; i += 1) { const len = (0.04 + p.rnd() * 0.08) / p.sp; k.tone(p.rnd() < 0.5 ? 'square' : 'sine', 72 + p.P + Math.floor(p.rnd() * 24), t, len, 0.3, { a: 0.002, d: 0.01, s: 1, r: 0.01, slide: (p.rnd() - 0.5) * 120, cutoff: 0.5 * p.B }); t += len + 0.02; } },
  data: (k, p) => { const n = Math.round(p.S * 30 * p.sp); for (let i = 0; i < n; i += 1) k.tone('sine', 84 + p.P + Math.floor(p.rnd() * 16), (i / n) * p.S * 0.95, 0.025, 0.25, { a: 0.001, d: 0.01, s: 1, r: 0.003, pan: p.rnd() - 0.5 }); k.band(0, p.S, 0.08, { from: 3000 * p.B, q: 2, trem: { rate: 12, depth: 0.9 }, seed: p.seed }); },
  printer: (k, p) => { for (let t = 0, i = 0; t < p.S - 0.4; t += 0.7 / p.sp, i += 1) { k.band(t, 0.5 / p.sp, 0.6, { from: 800 * p.B, q: 3, a: 0.02, r: 0.03, trem: { rate: 45, depth: 0.9 }, pan: i % 2 ? 0.5 : -0.5, panTo: i % 2 ? -0.5 : 0.5, seed: p.seed + i }); k.tone('saw', 55 + p.P, t, 0.5 / p.sp, 0.06, { a: 0.02, d: 0.01, s: 1, r: 0.02, cutoff: 0.1 }); } },
  servo: (k, p) => { for (const [t, dir] of [[0, 1], [p.S * 0.55, -1]]) k.tone('saw', 60 + p.P, t, p.S * 0.35, 0.25, { a: 0.02, d: 0.01, s: 1, r: 0.03, slide: (dir * 6) / p.S, cutoff: 0.25 * p.B, vibrato: 0.01 }); },
  powerUp: (k, p) => { k.tone('saw', 36 + p.P, 0, p.S * 0.9, 0.3, { a: 0.05, d: 0.1, s: 1, r: 0.1, slide: 36 / p.S, cutoff: 0.15 * p.B }); k.tone('sine', 48 + p.P, 0, p.S * 0.9, 0.2, { a: p.S * 0.6, d: 0.1, s: 1, r: 0.1, slide: 36 / p.S }); },
  powerDown: (k, p) => { k.tone('saw', 72 + p.P, 0, p.S * 0.9, 0.3, { a: 0.01, d: p.S * 0.9, s: 0.2, r: 0.1, slide: -36 / p.S, cutoff: 0.15 * p.B }); k.tone('sine', 60 + p.P, 0, p.S * 0.8, 0.2, { a: 0.01, d: p.S * 0.8, s: 0.1, r: 0.1, slide: -36 / p.S }); },
  zap: (k, p) => { k.band(0, p.S, 0.7, { from: 3000 * p.B, q: 1, mode: 'high', a: 0.002, r: 0.05, decay: 4, trem: { rate: 60 * p.sp, depth: 1 }, seed: p.seed }); for (let i = 0; i < 6; i += 1) k.tone('square', 70 + p.P + p.rnd() * 20, p.rnd() * p.S * 0.7, 0.04, 0.15, { a: 0.001, d: 0.01, s: 1, r: 0.005, slide: (p.rnd() - 0.5) * 300, cutoff: 0.5 }); },
  scanner: (k, p) => { k.band(0, p.S * 0.45, 0.6, { from: 900 * p.B, to: 2500 * p.B, q: 6, a: 0.05, r: 0.05, pan: -0.6, panTo: 0.6, seed: p.seed }); k.band(p.S * 0.45, p.S * 0.4, 0.6, { from: 2500 * p.B, to: 900 * p.B, q: 6, a: 0.05, r: 0.05, pan: 0.6, panTo: -0.6, seed: p.seed + 1 }); k.tone('sine', 88 + p.P, p.S * 0.88, 0.08, 0.35, { a: 0.003, d: 0.02, s: 1, r: 0.02 }); },
  sonar: (k, p) => { k.fm(81 + p.P, 0, p.S * 0.8, 0.6, { ratio: 1, index: 0.3 * p.B, idecay: 2, decay: 1.5 }); k.delay(0.42 / p.sp, 0.45, 0.6, false); p.room = Math.max(p.room, 0.5); },

  // ── musical stingers
  chime: (k, p) => { for (const [i, n] of [84, 88, 91, 96].entries()) k.tone('sine', n + p.P, i * 0.12, 0.05, 0.35, { a: 0.002, d: p.S * 0.7, s: 0, r: 0.1, pan: (i - 1.5) * 0.3 }); },
  ding: (k, p) => { k.tone('sine', 88 + p.P, 0, 0.05, 0.6, { a: 0.002, d: p.S * 0.93, s: 0, r: 0.05 }); k.tone('sine', 100 + p.P, 0, 0.05, 0.15 * p.B, { a: 0.002, d: p.S * 0.57, s: 0, r: 0.05 }); },
  fanfare: (k, p) => {
    for (const t of [0, 0.14, 0.28]) k.tone('saw', 67 + p.P, t, 0.12, 0.22, { a: 0.02, d: 0.08, s: 0.8, r: 0.06, cutoff: 0.16 * p.B });
    for (const h of [0, 4, 7]) k.tone('saw', 72 + p.P + h, 0.42, 0.45, 0.2, { a: 0.03, d: 0.08, s: 0.8, r: 0.12, cutoff: 0.16 * p.B, vibrato: 0.003 });
    for (const h of [0, 4, 7, 12]) k.tone('saw', 72 + p.P + h, 0.95, p.S - 1.3, 0.16, { a: 0.05, d: 0.2, s: 0.8, r: 0.3, cutoff: 0.16 * p.B, vibrato: 0.004, pan: (h / 12 - 0.5) * 0.8 });
    k.noise(0.95, 1.2, 0.15, { color: 0.9, decay: 3 });
  },
  fail: (k, p) => { const step = p.S / 5.5; [62, 61, 60].forEach((n, i) => k.tone('saw', n + p.P, i * step, step * 0.9, 0.3, { a: 0.03, d: 0.1, s: 0.8, r: 0.06, cutoff: 0.12 * p.B })); k.tone('saw', 59 + p.P, step * 3, step * 2.3, 0.3, { a: 0.03, d: 0.1, s: 0.8, r: 0.2, cutoff: 0.12 * p.B, vibrato: 0.025 }); },
  jingle: (k, p) => { [0, 4, 7, 12, 16].forEach((n, i) => k.fm(72 + p.P + n, i * 0.09, 0.4, 0.35, { ratio: 1, index: 1 * p.B, idecay: 5, decay: 4 })); for (const n of [0, 4, 7, 12]) k.pluck(60 + p.P + n, 0.5, p.S - 0.5, 0.3, { bright: 0.5 * p.B, decay: 0.997, seed: p.seed + n }); },
  levelUp: (k, p) => { [0, 4, 7, 12, 16, 19, 24].forEach((n, i) => k.tone('square', 72 + p.P + n, (i * 0.07) / p.sp, 0.07 / p.sp, 0.25, { a: 0.001, d: 0.03, s: 0.8, r: 0.01, cutoff: Math.min(1, 0.7 * p.B) })); k.tone('square', 96 + p.P, (7 * 0.07) / p.sp, 0.3, 0.2, { a: 0.001, d: 0.3, s: 0.2, r: 0.1, vibrato: 0.01, cutoff: 0.7 }); },
  sparkle: (k, p) => { const n = Math.round(16 * p.sp); for (let i = 0; i < n; i += 1) k.fm(88 + p.P + PENTA[Math.floor(p.rnd() * 5)] + 12 * Math.floor(p.rnd() * 2), p.rnd() * p.S * 0.6, 0.6, 0.18, { ratio: 3.5, index: 1.4 * p.B, idecay: 3, decay: 4, pan: p.rnd() * 1.6 - 0.8 }); p.room = Math.max(p.room, 0.4); },
  harp: (k, p) => { for (let i = 0; i < 15; i += 1) k.pluck(60 + p.P + [0, 2, 4, 5, 7, 9, 11][i % 7] + 12 * Math.floor(i / 7), (i * 0.045) / p.sp, p.S - i * 0.04, 0.35, { bright: 0.6 * p.B, decay: 0.998, pan: (i / 14 - 0.5), seed: p.seed + i }); p.room = Math.max(p.room, 0.3); },
  bell: (k, p) => { k.fm(72 + p.P, 0, p.S, 0.5, { ratio: 2, index: 3.5 * p.B, idecay: 1.2, decay: 3 / p.S }); k.fm(84 + p.P, 0, p.S * 0.6, 0.15, { ratio: 2.76, index: 2, idecay: 3, decay: 5 / p.S }); p.room = Math.max(p.room, 0.3); },
  gong: (k, p) => { k.fm(43 + p.P, 0, p.S, 0.6, { ratio: 1.41, index: 6 * p.B, idecay: 0.6, decay: 2.5 / p.S, a: 0.01 }); k.fm(50 + p.P, 0, p.S, 0.25, { ratio: 2.3, index: 3, idecay: 0.8, decay: 3 / p.S }); k.band(0, p.S, 0.15, { from: 400, q: 1, a: 0.3, r: p.S * 0.6, seed: p.seed }); p.room = Math.max(p.room, 0.3); },
  suspense: (k, p) => { for (const n of [36, 37, 43]) k.tone('saw', n + p.P, 0, p.S * 0.75, 0.22, { a: 0.03, d: 0.3, s: 0.7, r: p.S * 0.25, cutoff: 0.1 * p.B, vibrato: 0.003 }); for (let t = 0; t < p.S * 0.7; t += 0.06) k.tone('saw', 84 + p.P, t, 0.05, 0.05, { a: 0.005, d: 0.02, s: 0.8, r: 0.01, cutoff: 0.12 }); k.drum(0, 0.8, { pitch: 90, end: 45, length: 1.2, decay: 3 }); },
  horror: (k, p) => { for (const n of [84, 85, 90, 91]) k.tone('saw', n + p.P, 0, p.S * 0.6, 0.12, { a: 0.01, d: 0.4, s: 0.6, r: p.S * 0.3, cutoff: 0.2 * p.B, vibrato: 0.02 }); k.drum(0, 1, { pitch: 70, end: 30, length: p.S * 0.8, decay: 1.5 }); p.room = Math.max(p.room, 0.4); },
  tada: (k, p) => { for (const n of [0, 4, 7]) k.fm(67 + p.P + n, 0, 0.15, 0.25, { ratio: 1, index: 1.5 * p.B, idecay: 4, decay: 6 }); for (const n of [0, 4, 7, 12]) k.tone('saw', 72 + p.P + n, 0.2, p.S - 0.6, 0.15, { a: 0.02, d: 0.2, s: 0.75, r: 0.35, cutoff: 0.18 * p.B, vibrato: 0.004, pan: (n / 12 - 0.5) * 0.8 }); k.noise(0.2, 1, 0.12, { color: 0.9, decay: 3 }); },
  drumRoll: (k, p) => { const end = p.S * 0.75; for (let t = 0; t < end; t += 0.045 / p.sp) k.snare(t, 0.12 + 0.25 * (t / end)); k.kick(end, 1); k.noise(end, p.S - end, 0.3, { color: 0.95, decay: 2.5 }); },
  cymbal: (k, p) => { k.band(0, p.S, 0.8, { from: 5000 * p.B, q: 0.7, mode: 'high', a: 0.002, r: 0.3, decay: 1.6 / p.S * 2.5, seed: p.seed }); for (const r of [1.41, 2.76, 3.9]) k.fm(80 + p.P, 0, p.S, 0.06, { ratio: r, index: 4, idecay: 1, decay: 2 / p.S * 2.5 }); },
  chordStab: (k, p) => { for (const n of [0, 3, 7, 10]) k.tone('saw', 60 + p.P + n, 0, 0.25, 0.18, { a: 0.005, d: 0.2, s: 0.4, r: 0.15, cutoff: 0.3 * p.B, pan: (n / 10 - 0.5) * 0.6 }); k.kick(0, 0.6); p.room = Math.max(p.room, 0.3); },
  gameOver: (k, p) => { [72, 67, 64, 60].forEach((n, i) => k.tone('square', n + p.P, (i * 0.25) / p.sp, 0.2 / p.sp, 0.28, { a: 0.002, d: 0.05, s: 0.8, r: 0.03, cutoff: Math.min(1, 0.6 * p.B) })); k.tone('square', 48 + p.P, 1 / p.sp, p.S - 1.2 / p.sp, 0.3, { a: 0.002, d: 0.2, s: 0.7, r: 0.2, vibrato: 0.02, cutoff: 0.4 }); },

  // ── cartoon and comedy
  coin: (k, p) => { k.tone('square', 83 + p.P, 0, 0.08, 0.3, { a: 0.001, d: 0.01, s: 1, r: 0.01, cutoff: 0.6 * p.B }); k.tone('square', 88 + p.P, 0.08, p.S * 0.58, 0.3, { a: 0.001, d: p.S * 0.66, s: 0, r: 0.05, cutoff: 0.6 * p.B }); },
  boing: (k, p) => k.fm(55 + p.P, 0, p.S, 0.6, { ratio: 1, index: 1.5 * p.B, idecay: 3, decay: 3 / p.S, slide: 10, vibrato: 0.07 + p.w }),
  slideUp: (k, p) => k.tone('sine', 70 + p.P, 0, p.S * 0.85, 0.45, { a: 0.03, d: 0.05, s: 0.9, r: 0.08, slide: 26 / p.S, vibrato: 0.01 + p.w }),
  slideDown: (k, p) => k.tone('sine', 96 + p.P, 0, p.S * 0.85, 0.45, { a: 0.03, d: 0.05, s: 0.9, r: 0.08, slide: -26 / p.S, vibrato: 0.01 + p.w }),
  bonk: (k, p) => { k.fm(76 + p.P, 0, p.S, 0.6, { ratio: 2.6, index: 2 * p.B, idecay: 20, decay: 12 }); k.drum(0, 0.6, { pitch: 220 * p.f, end: 110 * p.f, length: 0.15, decay: 20 }); },
  squeak: (k, p) => { for (const t of [0, p.S * 0.5]) k.tone('sine', 94 + p.P, t, p.S * 0.3, 0.35, { a: 0.01, d: 0.05, s: 0.9, r: 0.03, slide: 30, vibrato: 0.03 + p.w }); },
  spring: (k, p) => k.tone('square', 50 + p.P, 0, p.S * 0.9, 0.35, { a: 0.003, d: p.S * 0.9, s: 0, r: 0.05, vibrato: 0.15 + p.w, cutoff: 0.2 * p.B }),
  cork: (k, p) => { k.band(0, 0.05, 0.9, { from: 800 * p.B, q: 3, a: 0.001, r: 0.02, seed: p.seed }); k.tone('sine', 70 + p.P, 0, 0.05, 0.5, { a: 0.001, d: 0.05, s: 0, r: 0.03, slide: -60 }); k.band(0.05, p.S - 0.05, 0.12, { from: 5000 * p.B, q: 1, mode: 'high', a: 0.02, r: 0.2, decay: 4, seed: p.seed + 1 }); },
  honk: (k, p) => { for (const t of [0, p.S * 0.5]) for (const n of [62, 65]) k.tone('saw', n + p.P, t, p.S * 0.35, 0.22, { a: 0.01, d: 0.05, s: 0.9, r: 0.03, cutoff: 0.25 * p.B, vibrato: p.w }); },
  wobble: (k, p) => k.tone('triangle', 60 + p.P, 0, p.S * 0.9, 0.5, { a: 0.01, d: p.S * 0.9, s: 0.1, r: 0.1, vibrato: 0.08 + p.w }),
  runAway: (k, p) => { for (let t = 0, gap = 0.12; t < p.S * 0.6; t += gap / p.sp, gap *= 0.9) k.drum(t, 0.5, { pitch: 300 * p.f, end: 180, length: 0.05, decay: 50 }); R.whoosh(k, { ...p, S: p.S * 0.5, seed: p.seed + 1 }); },
  splat: (k, p) => { k.band(0, p.S * 0.6, 0.9, { from: 400 * p.B, q: 0.8, a: 0.002, r: 0.1, decay: 12, seed: p.seed }); for (let i = 0; i < 5; i += 1) k.tone('sine', 70 + p.P + p.rnd() * 10, 0.08 + p.rnd() * 0.3, 0.04, 0.2, { a: 0.002, d: 0.04, s: 0, r: 0.02, slide: 40 }); },
  rimshot: (k, p) => { k.drum(0, 0.6, { pitch: 200 * p.f, end: 150, length: 0.15, decay: 20 }); k.drum(0.17 / p.sp, 0.6, { pitch: 150 * p.f, end: 110, length: 0.15, decay: 20 }); k.kick(0.34 / p.sp, 0.6); k.noise(0.34 / p.sp, 0.7, 0.3, { color: 0.95, decay: 5 }); },
  fallWhistle: (k, p) => { k.tone('sine', 96 + p.P, 0, p.S * 0.7, 0.4, { a: 0.05, d: 0.05, s: 0.9, r: 0.03, slide: -20 / (p.S * 0.7), vibrato: p.w }); k.drum(p.S * 0.72, 0.8, { pitch: 90, end: 35, length: p.S * 0.28, decay: 5 }); k.noise(p.S * 0.72, p.S * 0.28, 0.3, { color: 0.2, decay: 6 }); },
  jump: (k, p) => k.tone('square', 60 + p.P, 0, p.S * 0.6, 0.3, { a: 0.001, d: p.S * 0.6, s: 0.3, r: 0.03, slide: 40 / p.S, cutoff: Math.min(1, 0.6 * p.B), vibrato: p.w }),
  powerUp: (k, p) => { for (let i = 0; i < 12; i += 1) k.tone('square', 60 + p.P + [0, 4, 7][i % 3] + 2 * Math.floor(i / 3), (i * p.S * 0.8) / 12, (p.S * 0.8) / 12, 0.22, { a: 0.001, d: 0.02, s: 0.9, r: 0.01, cutoff: Math.min(1, 0.6 * p.B), vibrato: p.w }); },
  hiccup: (k, p) => { k.voice(68 + p.P, 0, 0.08, 0.8, { vowel: 'i', to: 'u', slide: 30, a: 0.005, r: 0.03, breath: 0.4, seed: p.seed }); k.band(0, 0.03, 0.5, { from: 1200, q: 2, decay: 80, seed: p.seed }); },
};

/** Writes a library sound effect ({ id, family, seconds, params }) to { rate, channels }. */
export function makeFamilySound(def, { rate = SYNTH_RATE } = {}) {
  const v = def.params ?? {};
  const S = def.seconds ?? 1;
  const seed = hashString(def.id ?? 'sound');
  const P = v.pitch ?? 0;
  const p = {
    S, P, f: 2 ** (P / 12), B: v.bright ?? 1, sp: v.speed ?? 1, w: v.wobble ?? 0, wave: v.retro ? 'square' : 'sine',
    rnd: random(seed), seed: seed % 100000, room: v.room ?? 0, dist: v.dist ?? 0,
  };
  // A little room behind the sound tail, so reverb and echoes are not cut off.
  const tail = p.room || p.dist ? 0.4 : 0;
  const kit = new Kit(S + tail, rate);
  (R[def.family] ?? R.beep)(kit, p);
  if (p.dist) { kit.lowpass(0.25 - 0.1 * p.dist); p.room = Math.max(p.room, 0.4 * p.dist); }
  if (p.room) kit.reverb(p.room, 1.2);
  kit.highpass(25);
  // Levelled by the peak, as the first sound effects are (a beep is as loud as a bang at its peak).
  const out = kit.master({ rms: 1, drive: 1.2, fadeIn: 0.002, fadeOut: Math.min(0.25, (S + tail) / 4) });
  const g = (v.gain ?? 1) * (p.dist ? 0.7 : 1);
  if (g !== 1) for (const ch of out.channels) for (let i = 0; i < ch.length; i += 1) ch[i] *= g;
  return out;
}

export const SOUND_RECIPES = Object.keys(R);
