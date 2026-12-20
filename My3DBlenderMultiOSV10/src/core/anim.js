// Keyframe animation: F-curves on named properties, interpolation, NLA strips, drivers.
//
// An animated thing has  anim: { fcurves: { 'location.0': [ { f, v, interp, easing, hl, hr, handleType, sel } … ] }, modifiers: { path: [mod…] }, extrapolation: { path: kind }, nla: [strip…] }.
// Further, all optional:
//   meta: { path: { off (not selected), mute, lock, hide, group, color, smooth (automatic smoothing) } }, groups: { name: { sel, mute, lock, closed } }, samples: { path: { start, values } }
//   action, slot: the library action these curves belong to (animlink.js keeps the two the same list)
//   actionBlend, actionInfluence, actionExtrapolation: how the curves go on top of the NLA; nlaTracks: [{ id, name, mute, solo, lock, sel }]; tweak: what is being edited in place (nla.js)
// A key may also have selL, selR (its handles on their own), typeL, typeR, type ('BREAKDOWN' …), back, amplitude, period.
// A path walks the object ('modifiers.0.levels'); a number at the end is an array index.

import { fractal } from './noisetex.js';
import { layeredNoise } from './texturenoise.js';
import { applyNla, stripActionRange } from './nla.js';
import { smoothHandles } from './smoothcurve.js';

/** AUTO is flat at extremes; AUTO_FREE is the automatic kind that may overshoot. */
export const HANDLE_TYPES = ['AUTO', 'AUTO_FREE', 'VECTOR', 'ALIGNED', 'FREE'];
export const KEY_TYPES = ['KEYFRAME', 'BREAKDOWN', 'MOVING_HOLD', 'EXTREME', 'JITTER', 'GENERATED'];
export const INTERPOLATIONS = ['CONSTANT', 'LINEAR', 'BEZIER', 'SINE', 'QUAD', 'CUBIC', 'QUART', 'QUINT', 'EXPO', 'CIRC', 'BACK', 'BOUNCE', 'ELASTIC'];

const EASE = {
  SINE: (t) => 1 - Math.cos((t * Math.PI) / 2),
  QUAD: (t) => t * t,
  CUBIC: (t) => t * t * t,
  QUART: (t) => t ** 4,
  QUINT: (t) => t ** 5,
  EXPO: (t) => (2 ** (10 * (t - 1)) - 0.0009765625) / (1 - 0.0009765625),
  CIRC: (t) => 1 - Math.sqrt(1 - t * t),
  BACK: (t) => t * t * (2.70158 * t - 1.70158),
  ELASTIC: (t) => (t === 0 || t === 1 ? t : -(2 ** (10 * (t - 1))) * Math.sin(((t - 1.075) * (2 * Math.PI)) / 0.3)),
  BOUNCE: (t) => {
    const b = (x) => {
      if (x < 1 / 2.75) return 7.5625 * x * x;
      if (x < 2 / 2.75) { const y = x - 1.5 / 2.75; return 7.5625 * y * y + 0.75; }
      if (x < 2.5 / 2.75) { const y = x - 2.25 / 2.75; return 7.5625 * y * y + 0.9375; }
      const y = x - 2.625 / 2.75;
      return 7.5625 * y * y + 0.984375;
    };
    return 1 - b(1 - t);
  },
};

/** An elastic or overshooting ease with settings of its own, from 0 to 1; `size` is how much the value changes, `span` how many frames it takes. */
function shapedEase(name, easing, t, size, span, key) {
  if (easing === 'IN') return 1 - shapedEase(name, 'OUT', 1 - t, size, span, key);
  if (name === 'BACK') {
    const s = key.back ?? 1.70158;
    if (easing === 'OUT') { const u = t - 1; return u * u * ((s + 1) * u + s) + 1; }
    const k = s * 1.525;
    if (t < 0.5) { const u = 2 * t; return 0.5 * (u * u * ((k + 1) * u - k)); }
    const u = 2 * t - 2;
    return 0.5 * (u * u * ((k + 1) * u + k) + 2);
  }
  if (t <= 0 || t >= 1) return t <= 0 ? 0 : 1;
  const swing = (at, frames, period) => {
    // `at` runs from 0 to 1 (the settled end); the return is what is left of the way.
    let a = key.amplitude ?? 0.8;
    let s = period / 4;
    let f = 1;
    if (!a || a < Math.abs(size)) {
      if (size) {
        f = a ? a / Math.abs(size) : 0;
        if (at * frames < Math.abs(s)) { const l = (at * frames) / Math.abs(s); f = f * l + 1 - l; }
      }
      a = size;
    } else s = (period / (2 * Math.PI)) * Math.asin(size / a);
    return (f * (a * 2 ** (-10 * at) * Math.sin(((-at * frames - s) * 2 * Math.PI) / period))) / (size || 1);
  };
  const period = key.period || span * (easing === 'OUT' ? 0.3 : 0.45);
  if (easing === 'OUT') return 1 + swing(t, span, period);
  const u = 2 * t - 1;
  if (u < 0) return 1 - shapedEase(name, easing, 1 - t, size, span, key);
  return 1 + 0.5 * swing(u, span, period);
}

function ease(name, easing, t) {
  const fn = EASE[name];
  if (easing === 'OUT') return 1 - fn(1 - t);
  if (easing === 'IN_OUT') return t < 0.5 ? fn(t * 2) / 2 : 1 - fn((1 - t) * 2) / 2;
  return fn(t);
}

/** How far along an ease is at a part of the way, from 0 to 1. `key`: { back, amplitude, period } of the kinds that swing. */
export const easeBetween = (name, easing, t, key = {}) => (name === 'BACK' || name === 'ELASTIC' ? shapedEase(name, easing, t, 1, 1, key) : ease(name, easing, t));

/** The curve parameter at time x on a cubic with control times x0…x3 (bisection: x is monotonic). */
function solveBezierX(x0, x1, x2, x3, x) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const t = (lo + hi) / 2;
    const m = 1 - t;
    const value = m * m * m * x0 + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * x3;
    if (value < x) lo = t; else hi = t;
  }
  return (lo + hi) / 2;
}

/** How far an automatic handle reaches, of the way to the neighbour. */
const REACH = 1 / 2.5614;
/**
 * Automatic handles: along the middle of the two slopes; the kind that does not overshoot is flat at extremes and never goes past a neighbour.
 * `share`: how far they reach. `ends` says what the first and the last key look at: nothing (they are flat), 'LINEAR' their only neighbour, 'CYCLIC' the other end.
 */
export function autoHandles(keys, ends = null, share = REACH) {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const [L, R] = [sideType(k, 'L'), sideType(k, 'R')];
    const made = (type) => type === 'FREE' || type === 'ALIGNED';
    if (made(L) && made(R)) { settleAligned(k, L, R); continue; }
    let [prev, next] = [keys[i - 1], keys[i + 1]];
    if (ends === 'CYCLIC' && keys.length > 2) {
      const [a, z] = [keys[0], keys.at(-1)];
      if (!prev) { const p = keys.at(-2); prev = { f: a.f - (z.f - p.f), v: a.v - (z.v - p.v) }; }
      if (!next) { const n = keys[1]; next = { f: z.f + (n.f - a.f), v: z.v + (n.v - a.v) }; }
    }
    const loose = !prev || !next;
    const before = prev ?? (next ? { f: 2 * k.f - next.f, v: 2 * k.v - next.v } : { f: k.f, v: k.v });
    const after = next ?? { f: 2 * k.f - before.f, v: 2 * k.v - before.v };
    // Beside a much nearer neighbour a handle stays short as well.
    const [da, db] = [k.f - before.f, after.f - k.f];
    const near = share === REACH;
    const [la, lb] = [(near && db > 0 ? Math.min(da, 5 * db) : da) * share, (near && da > 0 ? Math.min(db, 5 * da) : db) * share];
    const slope = ((k.v - before.v) / (k.f - before.f || 1) + (after.v - k.v) / (after.f - k.f || 1)) / 2;
    let [l, r] = [k.v - slope * la, k.v + slope * lb];
    const moves = (type) => type === 'AUTO' || type === 'AUTO_FREE';
    if (loose && ends !== 'LINEAR' && moves(L) && moves(R)) [l, r] = [k.v, k.v];
    const clamped = (type) => {
      if (type !== 'AUTO' || loose) return [l, r];
      const [down, up] = [before.v - k.v, after.v - k.v];
      if ((down <= 0 && up <= 0) || (down >= 0 && up >= 0)) return [k.v, k.v];
      return [l, r];
    };
    if (!made(L)) k.hl = L === 'VECTOR' ? (prev ? [k.f + (prev.f - k.f) / 3, k.v + (prev.v - k.v) / 3] : [k.f - ((next ?? k).f - k.f) / 3, k.v - ((next ?? k).v - k.v) / 3]) : [k.f - la, clamped(L)[0]];
    if (!made(R)) k.hr = R === 'VECTOR' ? (next ? [k.f + (next.f - k.f) / 3, k.v + (next.v - k.v) / 3] : [k.f - ((prev ?? k).f - k.f) / 3, k.v - ((prev ?? k).v - k.v) / 3]) : [k.f + lb, clamped(R)[1]];
    // A handle that would go past its neighbour stops there, and turns the one across from it along, unless that is a vector.
    if (!loose) {
      const [down, up] = [before.v - k.v, after.v - k.v];
      const past = (v, end) => (end > 0 ? v > end : end < 0 && v < end);
      const turn = (name, other) => { if (k[other][0] !== k.f) k[name] = [k[name][0], k.v + ((k[other][1] - k.v) / (k[other][0] - k.f)) * (k[name][0] - k.f)]; };
      if (L === 'AUTO' && past(k.hl[1] - k.v, down)) { k.hl = [k.hl[0], before.v]; if (k.hr && R !== 'VECTOR') turn('hr', 'hl'); }
      if (R === 'AUTO' && past(k.hr[1] - k.v, up)) { k.hr = [k.hr[0], after.v]; if (k.hl && L !== 'VECTOR') turn('hl', 'hr'); }
    }
    settleAligned(k, L, R);
  }
  return keys;
}
/** An Aligned handle stays in line with the other one; of two, the selected left one leads. */
export function settleAligned(k, L, R) {
  if (!k.hl || !k.hr || L === 'FREE' || R === 'FREE') return;
  const sides = [() => { if (L === 'ALIGNED') lineUp(k, 'hl', 'hr'); }, () => { if (R === 'ALIGNED') lineUp(k, 'hr', 'hl'); }];
  if (k.selL ?? k.sel) sides.reverse();
  for (const go of sides) go();
}
/** What the ends of a curve look at: see autoHandles. */
export function curveEnds(anim, path) {
  const m = anim.modifiers?.[path]?.[0];
  if (m?.type === 'CYCLES' && !m.mute && !m.useRange && !m.useInfluence && !m.countBefore && !m.countAfter && ['REPEAT', 'OFFSET', undefined].includes(m.before) && ['REPEAT', 'OFFSET', undefined].includes(m.after)) return 'CYCLIC';
  return anim.extrapolation?.[path] === 'LINEAR' ? 'LINEAR' : null;
}
/** Puts the handles at the ends of a thing's curves right after its extrapolation or its cycles may have changed, and smooths the curves that ask for it. */
export function settleEnds(anim) {
  const smooth = Object.keys(anim.meta ?? {}).filter((path) => anim.meta[path].smooth);
  for (const path of new Set([...Object.keys(anim.extrapolation ?? {}), ...Object.keys(anim.modifiers ?? {}), ...smooth])) {
    const keys = anim.fcurves?.[path];
    if (!keys?.length) continue;
    settleCurve(keys, curveEnds(anim, path), Boolean(anim.meta?.[path]?.smooth));
  }
}
// What a curve looked like when its handles were last put right: nothing is worked out again for one that stayed as it was.
const settledAs = new WeakMap();
const bits = new Float64Array(1);
const halves = new Uint32Array(bits.buffer);
const KINDS = { AUTO: 1, AUTO_FREE: 2, VECTOR: 3, ALIGNED: 4, FREE: 5 };
function imprint(keys, ends, smooth) {
  let [a, b] = [(ends === 'CYCLIC' ? 2 : ends === 'LINEAR' ? 1 : 0) + (smooth ? 4 : 0), keys.length];
  const add = (x) => { bits[0] = x; a = Math.imul(a ^ halves[0], 0x01000193) ^ (a >>> 15); b = Math.imul(b ^ halves[1] ^ a, 0x85ebca6b) ^ (b >>> 13); };
  for (const k of keys) {
    add(k.f); add(k.v);
    if (k.hl) { add(k.hl[0]); add(k.hl[1]); }
    if (k.hr) { add(k.hr[0]); add(k.hr[1]); }
    add((KINDS[k.handleType] ?? 0) + 8 * (KINDS[k.typeL] ?? 0) + 64 * (KINDS[k.typeR] ?? 0) + ((k.selL ?? k.sel) ? 512 : 0));
  }
  return `${a},${b}`;
}
function settleCurve(keys, ends, smooth) {
  if (settledAs.get(keys) === imprint(keys, ends, smooth)) return;
  if (smooth) smoothHandles(autoHandles(keys, ends, 1 / 3), ends); else autoHandles(keys, ends);
  settledAs.set(keys, imprint(keys, ends, smooth));
}

/** What a key that swings or overshoots starts out with. */
const SWINGS = { BACK: { back: 1.70158 }, ELASTIC: { amplitude: 0.8, period: 4.1 } };
/** Gives a key its interpolation. Keys from before that have no settings of their own go on as they were. */
export function setInterp(key, interp) {
  if (key.interp === interp) return key;
  key.interp = interp;
  for (const [name, v] of Object.entries(SWINGS[interp] ?? {})) key[name] ??= v;
  return key;
}

// What a curve that is made new is like; the app sets it from the preferences. Curves there already are never changed by it.
let newSmooth = false;
export const setNewCurveSmoothing = (kind) => { newSmooth = kind === 'CONT_ACCEL'; };
/** Marks a curve just made as smoothed, if new ones are to be. */
export function startCurve(anim, path) { if (newSmooth) ((anim.meta ??= {})[path] ??= {}).smooth = true; }

/** A handle's kind: its own, or the key's. */
export const sideType = (k, side) => (side === 'L' ? k.typeL : k.typeR) ?? k.handleType ?? 'AUTO';
/** Turns handle `name` opposite to `other`, keeping its length. */
export function lineUp(k, name, other) {
  const [dx, dy] = [k.f - k[other][0], k.v - k[other][1]];
  const len = Math.hypot(dx, dy);
  if (!len) return;
  const keep = Math.hypot(k[name][0] - k.f, k[name][1] - k.v);
  k[name] = [k.f + (dx / len) * keep, k.v + (dy / len) * keep];
}

/** The slope a curve goes on with past its end: that of a handle made by hand, or the way from the key before. */
function endSlope(end, other, inner) {
  const type = sideType(end, inner);
  const h = inner === 'R' ? end.hr : end.hl;
  if ((end.interp ?? 'BEZIER') === 'BEZIER' && (type === 'FREE' || type === 'ALIGNED') && h && h[0] !== end.f) return (h[1] - end.v) / (h[0] - end.f);
  return other && other.f !== end.f && (end.interp ?? 'BEZIER') !== 'CONSTANT' ? (other.v - end.v) / (other.f - end.f) : 0;
}

/** The curve's value at a frame; before the first and after the last key it holds (or follows `extrapolation`). */
export function evalCurve(keys, frame, extrapolation = 'CONSTANT') {
  if (!keys?.length) return 0;
  const first = keys[0];
  const last = keys.at(-1);
  if (frame <= first.f) {
    if (extrapolation === 'LINEAR') return first.v + endSlope(first, keys[1], 'R') * (frame - first.f);
    return first.v;
  }
  if (frame >= last.f) {
    if (extrapolation === 'LINEAR') return last.v + endSlope(last, keys.at(-2), 'L') * (frame - last.f);
    return last.v;
  }
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].f <= frame) lo = mid; else hi = mid;
  }
  const [a, b] = [keys[lo], keys[hi]];
  const span = b.f - a.f;
  if (span <= 0) return b.v;
  const interp = a.interp ?? 'BEZIER';
  const t = (frame - a.f) / span;
  if (interp === 'CONSTANT') return a.v;
  if (interp === 'LINEAR') return a.v + (b.v - a.v) * t;
  if (interp === 'BEZIER') {
    let h1 = a.hr ?? [a.f + span / 3, a.v];
    let h2 = b.hl ?? [b.f - span / 3, b.v];
    // A handle longer than the segment is drawn in, or the curve would turn back in time.
    const [l1, l2] = [Math.abs(h1[0] - a.f), Math.abs(b.f - h2[0])];
    if (l1 > span) h1 = [b.f, a.v + (h1[1] - a.v) * (span / l1)];
    if (l2 > span) h2 = [a.f, b.v + (h2[1] - b.v) * (span / l2)];
    const s = solveBezierX(a.f, h1[0], h2[0], b.f, frame);
    const m = 1 - s;
    return m * m * m * a.v + 3 * m * m * s * h1[1] + 3 * m * s * s * h2[1] + s * s * s * b.v;
  }
  // Automatic: the kinds that swing do so at their end, the others start slowly.
  const easing = (a.easing ?? 'IN') === 'AUTO' ? (interp === 'BACK' || interp === 'BOUNCE' || interp === 'ELASTIC' ? 'OUT' : 'IN') : a.easing ?? 'IN';
  const shaped = (interp === 'BACK' && a.back != null) || (interp === 'ELASTIC' && (a.amplitude != null || a.period != null));
  return a.v + (b.v - a.v) * (shaped ? shapedEase(interp, easing, t, b.v - a.v, span, a) : ease(interp, easing, t));
}

/** A baked curve's value: its samples, one per frame, blended between and held outside. */
export function evalSamples({ start, values }, frame) {
  if (!values.length) return 0;
  const at = Math.max(0, Math.min(values.length - 1, frame - start));
  const i = Math.floor(at);
  return i + 1 < values.length ? values[i] + (values[i + 1] - values[i]) * (at - i) : values[i];
}

// ─────────────── F-curve modifiers

const noise1 = (x, seed) => {
  // Smooth value noise, the same everywhere for the same place.
  const hash = (i) => { const v = Math.sin((i + seed * 57.13) * 127.1) * 43758.5453; return v - Math.floor(v); };
  const i = Math.floor(x);
  const t = x - i;
  const k = t * t * (3 - 2 * t);
  return hash(i) * (1 - k) + hash(i + 1) * k;
};

const COMMON = { useRange: { def: false, hidden: true }, rangeStart: { def: 0, hidden: true }, rangeEnd: { def: 0, hidden: true }, blendIn: { def: 0, min: 0, hidden: true }, blendOut: { def: 0, min: 0, hidden: true }, useInfluence: { def: false, hidden: true }, influence: { def: 1, min: 0, max: 1, step: 0.05, hidden: true } };
const CYCLE = ['NONE', 'REPEAT', 'OFFSET', 'MIRROR'];
const FUNCTION = { fn: { def: 'SIN', options: ['SIN', 'COS', 'TAN', 'SQRT', 'LN', 'SINC'] }, amplitude: { def: 1, step: 0.1 }, phaseMultiplier: { def: 1, step: 0.1 }, phaseOffset: { def: 0, step: 0.1 }, valueOffset: { def: 0, step: 0.1 }, additive: { def: 0, min: 0, max: 1, step: 1 } };
export const FCURVE_MODIFIERS = {
  CYCLES: { en: 'Cycles', ko: '순환', props: { before: { def: 'REPEAT', options: CYCLE }, after: { def: 'REPEAT', options: CYCLE }, countBefore: { def: 0, min: 0, step: 1 }, countAfter: { def: 0, min: 0, step: 1 } } },
  NOISE: { en: 'Noise', ko: '노이즈', props: { strength: { def: 1, step: 0.1 }, scale: { def: 1, min: 0.001, step: 0.1 }, phase: { def: 0, step: 1 }, offset: { def: 0, step: 1 }, depth: { def: 0, min: 0, max: 32, step: 1, when: (m) => m.perlin }, roughness: { def: 0.5, min: 0, max: 1, step: 0.05, when: (m) => m.perlin && !m.legacyNoise }, lacunarity: { def: 2, step: 0.1, when: (m) => m.perlin && !m.legacyNoise }, legacyNoise: { def: false, when: (m) => m.perlin }, blend: { def: 'ADD', options: ['REPLACE', 'ADD', 'SUBTRACT', 'MULTIPLY'] } } },
  GENERATOR: { en: 'Generator', ko: '다항식', props: { mode: { def: 'POLYNOMIAL', options: ['POLYNOMIAL', 'POLYNOMIAL_FACTORISED'] }, coefficients: { def: [0, 1] }, additive: { def: 0, min: 0, max: 1, step: 1 } } },
  FNGENERATOR: { en: 'Built-In Function', ko: '내장 함수', props: FUNCTION },
  ENVELOPE: { en: 'Envelope', ko: '엔벨로프', props: { reference: { def: 0, step: 0.1 }, min: { def: -1, step: 0.1 }, max: { def: 1, step: 0.1 }, points: { def: [], points: true } } },
  STEPPED: { en: 'Stepped', ko: '계단', props: { step: { def: 2, min: 0.01, step: 1 }, offset: { def: 0, step: 1 }, useStart: { def: false }, start: { def: 0, step: 1, when: (m) => m.useStart }, useEnd: { def: false }, end: { def: 0, step: 1, when: (m) => m.useEnd } } },
  LIMITS: { en: 'Limits', ko: '제한', props: { useMinY: { def: true }, minValue: { def: -1, step: 0.1, when: (m) => m.useMinY !== false }, useMaxY: { def: true }, maxValue: { def: 1, step: 0.1, when: (m) => m.useMaxY !== false }, useMinX: { def: false }, minFrame: { def: 0, step: 1, when: (m) => m.useMinX }, useMaxX: { def: false }, maxFrame: { def: 0, step: 1, when: (m) => m.useMaxX } } },
};
// The name the built-in functions had here at first: files and scripts may say it, menus do not.
Object.defineProperty(FCURVE_MODIFIERS, 'BUILTIN', { value: FCURVE_MODIFIERS.FNGENERATOR, enumerable: false });
export const FMODIFIER_COMMON = COMMON;
export const defaultFModifier = (type) => {
  const out = { type };
  for (const [name, def] of Object.entries(FCURVE_MODIFIERS[type].props)) out[name] = Array.isArray(def.def) ? [...def.def] : def.def;
  return out;
};
/** A modifier as the Add menus make it: limits that limit nothing yet, and the layered noise. */
export function newFModifier(type) {
  const m = defaultFModifier(type);
  if (type === 'NOISE') Object.assign(m, { perlin: true, phase: 1, blend: 'REPLACE' });
  if (type === 'LIMITS') Object.assign(m, { useMinY: false, useMaxY: false, minValue: 0, maxValue: 0 });
  return m;
}

/** How much a modifier counts at a frame: its influence, its range and how it fades at that range's ends. */
export function fmodWeight(m, frame) {
  let w = m.useInfluence ? m.influence ?? 1 : 1;
  if (m.useRange) {
    const [a, b] = [m.rangeStart ?? 0, m.rangeEnd ?? 0];
    if (frame < a || frame > b) return 0;
    if (m.blendIn > 0 && frame <= a + m.blendIn) w *= (frame - a) / m.blendIn;
    if (m.blendOut > 0 && frame >= b - m.blendOut) w *= (b - frame) / m.blendOut;
  }
  return w;
}

/** Cycles maps time into the keyed range; `shift` is what Offset adds per cycle. */
function cycleTime(keys, frame, m) {
  const [first, last] = [keys[0].f, keys.at(-1).f];
  const span = last - first;
  if (span <= 0) return { frame, shift: 0 };
  const before = frame < first;
  if (!before && frame <= last) return { frame, shift: 0 };
  const mode = before ? m.before ?? 'REPEAT' : m.after ?? 'REPEAT';
  if (mode === 'NONE') return { frame, shift: 0 };
  const limit = (before ? m.countBefore : m.countAfter) ?? 0;
  const raw = before ? (first - frame) / span : (frame - last) / span;
  let cycles = Math.ceil(raw);
  if (limit > 0 && cycles > limit) {
    // Past the last allowed cycle it holds.
    cycles = limit;
    frame = before ? first - limit * span : last + limit * span;
  }
  const dir = before ? -1 : 1;
  const local = frame - dir * cycles * span;
  if (mode === 'MIRROR' && cycles % 2 === 1) {
    return { frame: first + last - local, shift: 0 };
  }
  return { frame: local, shift: mode === 'OFFSET' ? dir * cycles * (keys.at(-1).v - keys[0].v) : 0 };
}

const FN = {
  SIN: Math.sin, COS: Math.cos, TAN: Math.tan, SQRT: (v) => Math.sqrt(Math.max(0, v)), LN: Math.log,
  SINC: (v) => (Math.abs(v) > 1e-4 ? Math.sin(Math.PI * v) / (Math.PI * v) : 1),
};
const TIME_SHIFT = 0.61803398874;

/** The time modifiers of a list, in order: what frame to read, and what that adds to the value. `keys` (for Cycles) may be missing. */
export function modifiedTime(mods, keys, frame) {
  let time = frame;
  let shift = 0;
  for (const m of mods) {
    const w = fmodWeight(m, frame);
    if (!w) continue;
    let next = time;
    let more = 0;
    if (m.type === 'STEPPED') {
      if (!(m.useStart && time < m.start) && !(m.useEnd && time > m.end)) { const step = m.step || 1; next = Math.floor((time - (m.offset ?? 0)) / step) * step + (m.offset ?? 0); }
    } else if (m.type === 'CYCLES' && keys?.length) { const c = cycleTime(keys, time, m); next = c.frame; more = c.shift; } else if (m.type === 'LIMITS') {
      if (m.useMinX) next = Math.max(next, m.minFrame ?? 0);
      if (m.useMaxX) next = Math.min(next, m.maxFrame ?? 0);
    } else continue;
    time += (next - time) * w;
    shift += more * w;
  }
  return { time, shift };
}

/** The value modifiers of a list, in order. */
export function modifiedValue(mods, value, frame) {
  for (const m of mods) {
    const w = fmodWeight(m, frame);
    if (!w) continue;
    let next = value;
    if (m.type === 'NOISE') {
      if (m.perlin) {
        const n = m.legacyNoise ? layeredNoise('BLENDER_ORIGINAL', m.scale ?? 1, false, m.depth ?? 0)(frame - (m.offset ?? 0), m.phase ?? 1, 0.1) : fractal([(frame - (m.offset ?? 0)) / (m.scale || 1) + TIME_SHIFT, m.phase ?? 1], { detail: m.depth ?? 0, roughness: m.roughness ?? 0.5, lacunarity: m.lacunarity ?? 2 });
        const k = m.strength ?? 1;
        if (m.blend === 'ADD') next += n * k; else if (m.blend === 'SUBTRACT') next -= n * k; else if (m.blend === 'MULTIPLY') next *= n * k; else next += (n - 0.5) * k;
      } else {
        const n = (noise1((frame + (m.offset ?? 0)) / (m.scale || 1), m.phase ?? 0) - 0.5) * 2 * (m.strength ?? 1);
        if (m.blend === 'REPLACE') next = n; else if (m.blend === 'MULTIPLY') next *= n; else if (m.blend === 'SUBTRACT') next -= n; else next += n;
      }
    } else if (m.type === 'GENERATOR') {
      let g = 0;
      const c = m.coefficients ?? [];
      if (m.mode === 'POLYNOMIAL_FACTORISED') { g = c.length > 1 ? 1 : 0; for (let i = 0; i + 1 < c.length; i += 2) g *= c[i] * frame + c[i + 1]; } else c.forEach((x, i) => { g += x * frame ** i; });
      next = m.additive ? next + g : g;
    } else if (m.type === 'FNGENERATOR' || m.type === 'BUILTIN') {
      const x = (m.phaseMultiplier ?? 1) * frame + (m.phaseOffset ?? 0);
      // Outside where the function is defined the whole of it is 0, offset included.
      const g = (m.fn === 'SQRT' && x <= 0) || (m.fn === 'LN' && x <= 1) ? 0 : (m.amplitude ?? 1) * (FN[m.fn] ?? FN.SIN)(x) + (m.valueOffset ?? 0);
      next = m.additive ? next + g : g;
    } else if (m.type === 'ENVELOPE') {
      const points = m.points ?? [];
      if (points.length) {
        let i = points.findIndex((p) => p.f > frame);
        if (i < 0) i = points.length;
        const [a, b] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i)]];
        const k = b.f > a.f ? Math.max(0, Math.min(1, (frame - a.f) / (b.f - a.f))) : 0;
        const [low, high] = [a.min + (b.min - a.min) * k, a.max + (b.max - a.max) * k];
        const [from, to] = [(m.reference ?? 0) + (m.min ?? -1), (m.reference ?? 0) + (m.max ?? 1)];
        next = low + ((next - from) / (to - from || 1)) * (high - low);
      }
    } else if (m.type === 'LIMITS') {
      if (m.useMaxY !== false) next = Math.min(m.maxValue ?? Infinity, next);
      if (m.useMinY !== false) next = Math.max(m.minValue ?? -Infinity, next);
    }
    value += (next - value) * w;
  }
  return value;
}

/** The value of a curve at a frame with its extrapolation and modifiers: time first, then value. */
export function evalFCurve(anim, path, frame, { modifiers = true } = {}) {
  const keys = anim.fcurves?.[path];
  const samples = anim.samples?.[path];
  if (!keys?.length && !samples) return 0;
  const mods = modifiers ? (anim.modifiers?.[path] ?? []).filter((m) => !m.mute) : [];
  if (!mods.length) return samples ? evalSamples(samples, frame) : evalCurve(keys, frame, anim.extrapolation?.[path]);
  const ends = samples ? [{ f: samples.start, v: samples.values[0] }, { f: samples.start + samples.values.length - 1, v: samples.values.at(-1) }] : keys;
  const { time, shift } = modifiedTime(mods, ends, frame);
  return modifiedValue(mods, (samples ? evalSamples(samples, time) : evalCurve(keys, time, anim.extrapolation?.[path])) + shift, frame);
}

/** The group a curve is in: one given by hand, its bone's, or that of an object's transforms; null for none. */
export function curveGroup(target, path) {
  const own = target.anim?.meta?.[path]?.group;
  if (own !== undefined) return own;
  const bone = /^(?:data\.)?bones\.(\d+)\.(?:pose|customProps)\./.exec(path);
  if (bone) { const name = (target.bones ?? target.data?.bones)?.[Number(bone[1])]?.name; if (name) return name; }
  // Groups of their own that properties had in documents from before keep what was set for them.
  const before = pathGroupName(path);
  if (target.anim?.groups && Object.hasOwn(target.anim.groups, before)) return before;
  return TRANSFORM.test(path) && Array.isArray(target.rotation) && Array.isArray(target.scale) ? TRANSFORMS : null;
}
const TRANSFORM = /^(?:location|rotation|quaternion|axisAngle|scale|delta(?:Location|Rotation|Quaternion|Scale))(?:\.\d)?$/;
/** The group of everything that moves, turns and sizes an object. */
export const TRANSFORMS = 'Object Transforms';
/** Is this curve switched off, by itself or with its group? */
export const curveMuted = (target, path) => { const a = target.anim; return Boolean(a.meta?.[path]?.mute || (a.groups && a.groups[curveGroup(target, path)]?.mute)); };
export const curveLocked = (target, path) => { const a = target.anim; return Boolean(a?.locked || a?.meta?.[path]?.lock || (a?.groups && a.groups[curveGroup(target, path)]?.lock)); };

// ─────────────── keys: selection, handles, moving

/** Moves one handle by hand: it stops being automatic, cannot cross its neighbour key, and an Aligned one keeps its partner in line. */
export function moveHandle(keys, key, side, to) {
  if (!key.handleType || key.handleType === 'AUTO' || key.handleType === 'VECTOR') key.handleType = 'ALIGNED';
  const i = keys.indexOf(key);
  const [prev, next] = [keys[i - 1], keys[i + 1]];
  const f = side === 'hl' ? Math.min(key.f, Math.max(prev ? prev.f : -Infinity, to[0])) : Math.max(key.f, Math.min(next ? next.f : Infinity, to[0]));
  key[side] = [f, to[1]];
  if (key.handleType === 'ALIGNED') {
    const other = side === 'hl' ? 'hr' : 'hl';
    const [dx, dy] = [key.f - f, key.v - to[1]];
    const len = Math.hypot(dx, dy) || 1;
    const keep = Math.hypot(key[other][0] - key.f, key[other][1] - key.v);
    key[other] = [key.f + (dx / len) * keep, key.v + (dy / len) * keep];
  }
}

export function setHandleType(keys, type) {
  for (const k of keys) if (k.sel) k.handleType = type;
  autoHandles(keys);
  // Newly Aligned handles are put in line now rather than at the next drag.
  for (const k of keys) {
    if (!k.sel || type !== 'ALIGNED' || !k.hl || !k.hr) continue;
    const [dx, dy] = [k.hr[0] - k.hl[0], k.hr[1] - k.hl[1]];
    const len = Math.hypot(dx, dy) || 1;
    const [l, r] = [Math.hypot(k.hl[0] - k.f, k.hl[1] - k.v), Math.hypot(k.hr[0] - k.f, k.hr[1] - k.v)];
    k.hl = [k.f - (dx / len) * l, k.v - (dy / len) * l];
    k.hr = [k.f + (dx / len) * r, k.v + (dy / len) * r];
  }
}

export function selectInBox(keys, { f0, f1, v0 = -Infinity, v1 = Infinity }) {
  for (const k of keys) if (k.f >= f0 && k.f <= f1 && k.v >= v0 && k.v <= v1) k.sel = true;
}

const curvesOf = (target) => Object.values(target.anim?.fcurves ?? {});
export const hasSelectedKeys = (target) => curvesOf(target).some((keys) => keys.some((k) => k.sel));

export function moveSelectedKeys(target, offset) {
  for (const keys of curvesOf(target)) {
    for (const k of keys) {
      if (!k.sel) continue;
      k.f += offset;
      if (k.hl) k.hl[0] += offset;
      if (k.hr) k.hr[0] += offset;
    }
    keys.sort((a, b) => a.f - b.f);
    autoHandles(keys);
  }
}

export function deleteSelectedKeys(target) {
  let n = 0;
  for (const [path, keys] of Object.entries(target.anim?.fcurves ?? {})) {
    const kept = keys.filter((k) => !k.sel);
    n += keys.length - kept.length;
    if (kept.length) { target.anim.fcurves[path] = kept; autoHandles(kept); } else delete target.anim.fcurves[path];
  }
  return n;
}

/** Copies of the selected keys, `offset` frames later; the copies end up selected, as they are what comes next. */
export function duplicateSelectedKeys(target, offset) {
  for (const keys of curvesOf(target)) {
    const copies = keys.filter((k) => k.sel).map((k) => ({ ...k, f: k.f + offset, hl: k.hl && [k.hl[0] + offset, k.hl[1]], hr: k.hr && [k.hr[0] + offset, k.hr[1]] }));
    for (const k of keys) delete k.sel;
    for (const c of copies) {
      const at = keys.findIndex((k) => k.f === c.f);
      if (at >= 0) keys[at] = c; else keys.push(c);
    }
    keys.sort((a, b) => a.f - b.f);
    autoHandles(keys);
  }
}

const AXES = { location: 'XYZ', rotation: 'XYZ', scale: 'XYZ', quaternion: 'WXYZ', axisAngle: 'WXYZ' };
const CAPITAL = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** A curve's property group: 'location.2' is in Location. */
export const pathGroupName = (path) => {
  const parts = path.split('.');
  const last = parts.at(-1);
  const base = /^\d+$/.test(last) ? parts.slice(0, -1) : parts;
  return base.map((p) => (/^\d+$/.test(p) ? p : CAPITAL(p))).join(' ');
};
/** A curve's name in a list: 'location.2' is Z Location. */
export const pathLabel = (path) => {
  const parts = path.split('.');
  if (parts.length === 2 && AXES[parts[0]]?.[Number(parts[1])]) return `${AXES[parts[0]][Number(parts[1])]} ${CAPITAL(parts[0])}`;
  return path;
};

export function getPath(target, path) {
  let node = target;
  for (const part of path.split('.')) {
    if (node == null) return undefined;
    node = node[part];
  }
  return node;
}

export function setPath(target, path, value) {
  const parts = path.split('.');
  let node = target;
  for (let i = 0; i < parts.length - 1; i++) {
    if (node[parts[i]] == null) return false;
    node = node[parts[i]];
  }
  node[parts.at(-1)] = value;
  return true;
}

/** Inserts or replaces the key at a frame, keeping the curve sorted and its handles up to date. */
export function insertKey(target, path, frame, value = getPath(target, path), interp = 'BEZIER') {
  target.anim ??= { fcurves: {}, nla: [] };
  if (!target.anim.fcurves[path]) startCurve(target.anim, path);
  const keys = (target.anim.fcurves[path] ??= []);
  const existing = keys.find((k) => k.f === frame);
  if (existing) { const by = value - existing.v; existing.v = value; for (const h of [existing.hl, existing.hr]) if (h) h[1] += by; }
  else keys.push(setInterp({ f: frame, v: value }, interp));
  keys.sort((p, q) => p.f - q.f);
  rounded(target.anim, path);
  return keys;
}

export function deleteKey(target, path, frame) {
  const keys = target.anim?.fcurves?.[path];
  if (!keys) return false;
  const i = keys.findIndex((k) => k.f === frame);
  if (i < 0) return false;
  keys.splice(i, 1);
  if (!keys.length) delete target.anim.fcurves[path];
  else rounded(target.anim, path);
  return true;
}
/** Handles after one key came or went. Straight pieces can wait for the next settling. */
function rounded(anim, path) {
  const keys = anim.fcurves[path];
  if (anim.meta?.[path]?.smooth && keys.some((k) => (k.interp ?? 'BEZIER') === 'BEZIER')) settleCurve(keys, curveEnds(anim, path), true); else autoHandles(keys);
}

/** Applies NLA strips, then the curves, to the target. */
export function applyAnimation(target, frame) {
  const anim = target.anim;
  if (!anim) return;
  if (anim.nla?.length) { applyNla(target, frame); return; }
  for (const path of Object.keys(anim.fcurves ?? {})) {
    if (anim.meta || anim.groups) { if (curveMuted(target, path)) continue; }
    if (anim.fcurves[path].length || anim.samples?.[path]) setPath(target, path, evalFCurve(anim, path, frame));
  }
}

export { addTransition, splitStrip, stripActionRange, syncStripEnd } from './nla.js';

/** Moves the current action into an NLA strip, leaving the curves empty. */
export function pushDownAction(target, name = 'Action') {
  const { anim } = target;
  const curves = anim?.fcurves;
  if (!curves || !Object.keys(curves).length) return null;
  const [start, end] = stripActionRange({ action: curves, bag: { samples: anim.samples } });
  const strip = { name, action: curves, start, end, actionStart: start, scale: 1, influence: anim.actionInfluence ?? 1, blend: anim.actionBlend ?? 'REPLACE', mute: false };
  // What belongs to the curves goes with them.
  for (const field of ['modifiers', 'extrapolation', 'meta', 'groups', 'samples']) if (anim[field]) { (strip.bag ??= {})[field] = anim[field]; delete anim[field]; }
  if (anim.action) { Object.assign(strip, { source: anim.action, linked: true, ...(anim.slot == null ? {} : { slot: anim.slot }) }); delete anim.action; delete anim.slot; }
  (anim.nla ??= []).push(strip);
  anim.fcurves = {};
  return strip;
}

/** Evaluates a driver expression with variables; a syntax error reads as no change. */
const DRIVER_MATH = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'abs', 'sqrt', 'min', 'max', 'floor', 'ceil', 'round', 'pow', 'PI', 'exp', 'log', 'sign']);
/** A driver's expression is arithmetic only: a project file must not be able to run code through one. */
export function driverExpressionIsSafe(expression, names) {
  if (typeof expression !== 'string' || /[^\p{L}\p{N}_\s.+\-*/%(),?:<>=!&|]/u.test(expression)) return false;
  // No property access: a dot belongs to a number.
  if (/[\p{L}_][\p{L}\p{N}_]*\s*\.|\)\s*\./u.test(expression)) return false;
  for (const word of expression.match(/(?<![\p{L}\p{N}_])[\p{L}_][\p{L}\p{N}_]*/gu) ?? []) {
    if (!DRIVER_MATH.has(word) && !names.includes(word)) return false;
  }
  return true;
}

export function evalDriver(expression, variables) {
  const names = Object.keys(variables);
  if (!driverExpressionIsSafe(expression, names)) return null;
  // The names become plain ones: any word, also one the language keeps for itself or a function's, may name a variable.
  const own = new Map(names.map((n, i) => [n, `v_${i}`]));
  const text = expression.replace(/(?<![\p{L}\p{N}_])[\p{L}_][\p{L}\p{N}_]*/gu, (w) => own.get(w) ?? w);
  const math = 'const {sin,cos,tan,asin,acos,atan,atan2,abs,sqrt,min,max,floor,ceil,round,pow,PI,exp,log,sign}=Math;';
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function(...own.values(), `${math} return (${text});`);
    const value = fn(...names.map((n) => variables[n]));
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** All key frames on a target (dope sheet). */
export function keyFrames(target) {
  const set = new Set();
  for (const keys of Object.values(target.anim?.fcurves ?? {})) for (const k of keys) set.add(k.f);
  return [...set].sort((a, b) => a - b);
}

// ─────────────── the action library: named actions a document keeps, to assign, lay into the NLA or read through an Action constraint

const copyCurves = (curves) => JSON.parse(JSON.stringify(curves ?? {}));

/** Stores a target's current curves as a new action in the document. `bones`: an armature's bone names, so that the action finds them by name. */
export function storeAction(doc, target, name = 'Action', bones = null) {
  doc.actions ??= [];
  const taken = new Set(doc.actions.map((a) => a.name));
  let unique = name;
  for (let i = 1; taken.has(unique); i++) unique = `${name}.${String(i).padStart(3, '0')}`;
  const action = { id: `act${Date.now().toString(36)}${doc.actions.length}`, name: unique, fcurves: copyCurves(target.anim?.fcurves), bones: bones ? [...bones] : null };
  doc.actions.push(action);
  return action;
}

/** The frames an action's keys span. */
export function actionRange(action) {
  const frames = Object.values(action?.fcurves ?? {}).flat().map((k) => k.f);
  return frames.length ? [Math.min(...frames), Math.max(...frames)] : [1, 1];
}

/** Makes an action the target's own curves (a copy: the library keeps its version). An armature's bones are matched by name. */
export function assignAction(target, action, bones = null) {
  target.anim ??= { fcurves: {}, nla: [] };
  target.anim.fcurves = remapBones(copyCurves(action.fcurves), action.bones, bones);
}

/** An NLA strip playing a library action from `start`. `prefix` ('data.') lets an armature object's strip move its bones. */
export function addActionStrip(target, action, start, bones = null, prefix = '') {
  const [from, to] = actionRange(action);
  const curves = remapBones(copyCurves(action.fcurves), action.bones, bones);
  const strip = { name: action.name, action: Object.fromEntries(Object.entries(curves).map(([path, keys]) => [`${prefix}${path}`, keys])), start, end: start + (to - from), actionStart: from, scale: 1, influence: 1, blend: 'REPLACE', mute: false, source: action.id };
  target.anim ??= { fcurves: {}, nla: [] };
  (target.anim.nla ??= []).push(strip);
  return strip;
}

/** Paths 'bones.N.…' renumbered from one list of bone names to another; curves for bones the other list lacks are dropped. */
function remapBones(curves, from, to) {
  if (!from || !to) return curves;
  const out = {};
  for (const [path, keys] of Object.entries(curves)) {
    const m = /^bones\.(\d+)\.(.*)$/.exec(path);
    if (!m) { out[path] = keys; continue; }
    const index = to.indexOf(from[Number(m[1])]);
    if (index >= 0) out[`bones.${index}.${m[2]}`] = keys;
  }
  return out;
}

/** One bone's pose from an action at a frame, or null when the action does not move it. Channels it lacks stay at rest. */
export function actionBonePose(action, boneName, boneIndex, frame) {
  const index = action.bones ? action.bones.indexOf(boneName) : boneIndex;
  if (index < 0) return null;
  const pose = { location: [0, 0, 0], rotation: [0, 0, 0], quaternion: [1, 0, 0, 0], axisAngle: [0, 0, 1, 0], scale: [1, 1, 1] };
  let found = false;
  for (const [name, rest] of Object.entries(pose)) for (let k = 0; k < rest.length; k++) {
    const path = `bones.${index}.pose.${name}.${k}`;
    if (!action.fcurves?.[path]?.length) continue;
    pose[name][k] = evalFCurve(action, path, frame);
    found = true;
  }
  return found ? pose : null;
}
