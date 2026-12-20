// What a strip can carry besides its picture: a stack of modifiers on its pixels, fades, and how its sound goes into the mix.
// Pictures are { width, height, rgba } with 0…255; sound is { rate, channels: [Float32Array, …] }.
import { curveAt } from './nodes-comp.js';
import { curveLine } from './curvemap.js';
import { hsvToRgb, rgbToHsv } from './nodes.js';
import { isNewSequence } from './sequencer.js';
import { mixVoices, soundVoices, speakerGains } from './stripsound.js';

/** Modifiers a strip can stack. Each: name, settings, and either a colour function (0…1 in and out) or one for the whole picture. */
export const STRIP_MODIFIERS = {
  BRIGHT_CONTRAST: { en: 'Brightness/Contrast', ko: '밝기/대비', props: { bright: { def: 0, step: 0.05, min: -1, max: 1 }, contrast: { def: 0, step: 0.05, min: -1, max: 4 } }, colour: (m) => (c) => c.map((x) => (x - 0.5) * (1 + m.contrast) + 0.5 + m.bright) },
  COLOR_BALANCE: { en: 'Color Balance', ko: '색 균형', props: { lift: { def: [1, 1, 1], color: true }, gamma: { def: [1, 1, 1], color: true }, gain: { def: [1, 1, 1], color: true }, multiply: { def: 1, step: 0.05, min: 0, max: 10 } }, colour: (m) => (c) => c.map((x, i) => Math.max(0, (x * (2 - m.lift[i]) + (m.lift[i] - 1)) * m.gain[i]) ** (1 / Math.max(0.01, m.gamma[i])) * m.multiply) },
  CURVES: { en: 'Curves', ko: '커브', curves: true, props: { curve: { def: '0,0 1,1' }, curveR: { def: '0,0 1,1' }, curveG: { def: '0,0 1,1' }, curveB: { def: '0,0 1,1' } }, colour: (m) => {
    // One table a channel: a picture has many more pixels than a byte has values.
    const all = curveLine(m.curve, curveAt);
    const tables = [m.curveR, m.curveG, m.curveB].map((s) => { const p = curveLine(s, curveAt); return Float32Array.from({ length: 256 }, (_, i) => all(p(i / 255))); });
    return (c) => c.map((x, i) => tables[i][Math.max(0, Math.min(255, Math.round(x * 255)))]);
  } },
  HUE_SATURATION: { en: 'Hue/Saturation', ko: '색조/채도', props: { hue: { def: 0, step: 0.01, min: -0.5, max: 0.5 }, saturation: { def: 1, step: 0.05, min: 0, max: 4 }, value: { def: 1, step: 0.05, min: 0, max: 4 } }, colour: (m) => (c) => { const [h, s, v] = rgbToHsv(c); return hsvToRgb([(h + m.hue + 1) % 1, Math.min(1, s * m.saturation), v * m.value]); } },
  WHITE_BALANCE: { en: 'White Balance', ko: '화이트 밸런스', props: { white: { def: [1, 1, 1], color: true } }, colour: (m) => (c) => c.map((x, i) => x / Math.max(0.05, m.white[i])) },
  TONEMAP: { en: 'Tone Map', ko: '톤 매핑', props: { intensity: { def: 1, step: 0.1, min: 0, max: 8 } }, colour: (m) => (c) => c.map((x) => { const y = x * 2 ** m.intensity; return y / (1 + y); }) },
  BLUR: { en: 'Blur', ko: '블러', props: { size: { def: 4, step: 1, min: 0, max: 100 } }, picture: (m, p) => blur(p, m.size) },
  SHARPEN: { en: 'Sharpen', ko: '선명하게', props: { amount: { def: 0.5, step: 0.05, min: 0, max: 4 } }, picture: (m, p) => { const soft = blur(p, 1).rgba; return each(p, (c, i) => c.map((x, k) => x + (x - soft[i + k] / 255) * m.amount)); } },
  GLOW: { en: 'Glow', ko: '글로우', props: { threshold: { def: 0.6, step: 0.05, min: 0, max: 1 }, size: { def: 8, step: 1, min: 0, max: 100 }, strength: { def: 0.8, step: 0.05, min: 0, max: 8 } }, picture: (m, p) => { const light = blur(each(p, (c) => (Math.max(...c) > m.threshold ? c : [0, 0, 0])), m.size).rgba; return each(p, (c, i) => c.map((x, k) => x + (light[i + k] / 255) * m.strength)); } },
};

const each = (p, fn) => {
  const rgba = new Uint8ClampedArray(p.rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const c = fn([p.rgba[i] / 255, p.rgba[i + 1] / 255, p.rgba[i + 2] / 255], i);
    rgba[i] = c[0] * 255; rgba[i + 1] = c[1] * 255; rgba[i + 2] = c[2] * 255; rgba[i + 3] = p.rgba[i + 3];
  }
  return { width: p.width, height: p.height, rgba };
};

/** Two passes of a running mean along rows and columns; see-through pixels count for what they cover. */
function blur(p, size) {
  const r = Math.max(0, Math.round(size));
  if (!r) return p;
  const { width: w, height: h } = p;
  let from = new Float32Array(p.rgba.length);
  for (let i = 0; i < from.length; i += 4) { const a = p.rgba[i + 3] / 255; for (let c = 0; c < 3; c++) from[i + c] = p.rgba[i + c] * a; from[i + 3] = p.rgba[i + 3]; }
  const run = (lines, count, line, step) => {
    const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) for (let c = 0; c < 4; c++) {
      const at = (k) => l * line + Math.max(0, Math.min(count - 1, k)) * step + c;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += from[at(k)];
      for (let k = 0; k < count; k++) { to[at(k)] = sum / (2 * r + 1); sum += from[at(k + r + 1)] - from[at(k - r)]; }
    }
    from = to;
  };
  for (let n = 0; n < 2; n++) { run(h, w, w * 4, 4); run(w, h, 4, w * 4); }
  const rgba = new Uint8ClampedArray(from.length);
  for (let i = 0; i < rgba.length; i += 4) { const a = from[i + 3] / 255; for (let c = 0; c < 3; c++) rgba[i + c] = a > 0 ? from[i + c] / a : 0; rgba[i + 3] = from[i + 3]; }
  return { width: w, height: h, rgba };
}

export function createStripModifier(type) {
  const spec = STRIP_MODIFIERS[type];
  if (!spec) throw new Error(`Unknown strip modifier: ${type}`);
  return { type, mute: false, ...Object.fromEntries(Object.entries(spec.props).map(([k, p]) => [k, structuredClone(p.def)])) };
}

/** The picture after the strip's stack, in order. The one given is left alone. */
export function applyStripModifiers(picture, strip) {
  let p = picture;
  for (const m of strip.modifiers ?? []) {
    const spec = STRIP_MODIFIERS[m.type];
    if (!spec || m.mute) continue;
    p = spec.picture ? spec.picture(m, p) : each(p, spec.colour(m));
  }
  return p;
}

/** How much of a strip shows or sounds at a moment (frames, may be broken): its fades in and out. */
export function fadeAt(strip, frame) {
  const t = frame - strip.start;
  const up = strip.fadeIn > 0 ? Math.min(1, (t + 1) / (strip.fadeIn + 1)) : 1;
  const down = strip.fadeOut > 0 ? Math.min(1, (strip.length - t) / (strip.fadeOut + 1)) : 1;
  return Math.max(0, Math.min(up, down));
}

/**
 * The sound of a sequence between two frames, as two channels. `sounds`: Map from a clip's id to its decoded sound.
 * A strip's volume, pan (−1 left … 1 right), speed and fades are obeyed; what goes past full scale is held there.
 */
export function mixSound(seq, sounds, fps, first, last, rate = 48000, scenes = null, options = {}) {
  if (isNewSequence(seq)) return mixVoices(seq, sounds, fps, first, last, rate, scenes, options);
  if (options.layout && options.layout !== 'STEREO') {
    // Older strips are mixed for two speakers; those go where they stand among the others.
    const two = mixSound(seq, sounds, fps, first, last, rate, scenes);
    const gains = [-90, 90].map((a) => speakerGains(options.layout, a));
    return { rate, channels: gains[0].map((a, k) => two.channels[0].map((v, i) => Math.max(-1, Math.min(1, v * a + two.channels[1][i] * gains[1][k])))) };
  }
  const count = Math.max(0, Math.round(((last - first + 1) / fps) * rate));
  const out = [new Float32Array(count), new Float32Array(count)];
  for (const s of oldSoundStrips(seq)) {
    const sound = sounds.get(s.clip);
    if (!sound?.channels?.length) continue;
    const [left, right] = [sound.channels[0], sound.channels[1] ?? sound.channels[0]];
    const [volume, pan, speed] = [s.volume ?? 1, s.pan ?? 0, s.speed ?? 1];
    const [gl, gr] = [volume * Math.min(1, 1 - pan), volume * Math.min(1, 1 + pan)];
    const begin = Math.max(0, Math.round(((s.start - first) / fps) * rate));
    const end = Math.min(count, Math.round(((s.start + s.length - first) / fps) * rate));
    const fades = s.fadeIn > 0 || s.fadeOut > 0;
    for (let i = begin; i < end; i++) {
      const frame = first + (i / rate) * fps;
      const at = (((frame - s.start) * speed + (s.offset ?? 0)) / fps) * sound.rate;
      const k = Math.floor(at);
      if (k < 0 || k + 1 >= left.length) continue;
      const f = at - k;
      const fade = fades ? fadeAt(s, frame) : 1;
      out[0][i] += (left[k] + (left[k + 1] - left[k]) * f) * gl * fade;
      out[1][i] += (right[k] + (right[k + 1] - right[k]) * f) * gr * fade;
    }
  }
  for (const c of out) for (let i = 0; i < count; i++) if (c[i] > 1) c[i] = 1; else if (c[i] < -1) c[i] = -1;
  return { rate, channels: out };
}

/** Strips that could be heard. Those inside meta strips come as they sound outside: at their place there, cut where the meta strip begins and ends. */
export const soundStrips = (seq, scenes = null) => (seq && isNewSequence(seq) ? soundVoices(seq, scenes).map((v) => v.strip) : oldSoundStrips(seq));
const oldSoundStrips = (seq) => (seq?.strips ?? []).flatMap((s) => {
  if (s.mute) return [];
  if (s.type !== 'META') return s.clip && (s.type === 'SOUND' || s.type === 'MOVIE') ? [s] : [];
  const pace = s.speed ?? 1;
  return oldSoundStrips(s).flatMap((inner) => {
    const start = s.start + (inner.start - (s.origin ?? 0) - (s.offset ?? 0)) / pace;
    const speed = (inner.speed ?? 1) * pace;
    const late = Math.max(0, s.start - start);
    const end = Math.min(start + inner.length / pace, s.start + s.length);
    if (end <= start + late) return [];
    return [{ ...inner, start: start + late, length: end - start - late, offset: (inner.offset ?? 0) + late * speed, speed, volume: (inner.volume ?? 1) * (s.volume ?? 1), fadeIn: late ? 0 : inner.fadeIn }];
  });
});
