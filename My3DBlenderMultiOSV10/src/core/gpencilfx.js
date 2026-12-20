// What a drawing goes through once it is a picture: the effects of an object, obj.effects = [{ id, type, name, viewport, render, editmode, … }], one
// after the other. The picture is { width, height, color, reveal }: what is drawn, three numbers a pixel times its cover, and how much of each colour
// of what is behind comes through. Sizes but the glow's are thousandths of the object's own units, where the object stands; the glow's are pixels.
import { Vector3 } from 'three';

const COLOR = (...c) => ({ kind: 'color', def: c });
const F = (def, more = {}) => ({ kind: 'float', def, ...more });
const I = (def, more = {}) => ({ kind: 'int', def, ...more });
const B = (def) => ({ kind: 'bool', def });
const E = (def, options) => ({ kind: 'enum', def, options });
const PAIR = (a, b, more = {}) => ({ kind: 'pair', def: [a, b], ...more });
const SAMPLES = (def, min = 0) => I(def, { min, max: 32 });
const WAVE = { orientation: E('VERTICAL', ['HORIZONTAL', 'VERTICAL']), amplitude: F(10, { min: 0 }), period: F(20, { min: 0 }), phase: F(0) };
/** Each kind with what it keeps. */
export const EFFECTS = {
  BLUR: { en: 'Blur', ko: '흐림', props: { size: PAIR(50, 50, { min: 0 }), samples: SAMPLES(8), rotation: F(0, { angle: true }), useDof: B(false) } },
  COLORIZE: { en: 'Colorize', ko: '색 입히기', props: { mode: E('GRAYSCALE', ['GRAYSCALE', 'SEPIA', 'DUOTONE', 'TRANSPARENT', 'CUSTOM']), factor: F(0.5, { min: 0, max: 1 }), lowColor: COLOR(0, 0, 0, 1), highColor: COLOR(1, 1, 1, 1) } },
  FLIP: { en: 'Flip', ko: '뒤집기', props: { flipX: B(true), flipY: B(false) } },
  GLOW: { en: 'Glow', ko: '빛 번짐', props: { mode: E('LUMINANCE', ['LUMINANCE', 'COLOR']), threshold: F(0.1, { min: 0, max: 1 }), selectColor: COLOR(0, 0, 0), glowColor: COLOR(0.75, 1, 1), blendMode: E('REGULAR', ['REGULAR', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE']), opacity: F(1, { min: 0, max: 1 }), size: PAIR(50, 50, { min: 0 }), rotation: F(0, { angle: true }), samples: SAMPLES(8, 1), glowUnder: B(false) } },
  PIXEL: { en: 'Pixelate', ko: '픽셀로', props: { size: PAIR(5, 5, { min: 1, max: 32767, int: true }), antialias: B(true) } },
  RIM: { en: 'Rim', ko: '테두리 빛', props: { rimColor: COLOR(1, 1, 0.5), maskColor: COLOR(0, 0, 0), mode: E('OVERLAY', ['NORMAL', 'OVERLAY', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE']), offset: PAIR(50, -100, { int: true }), blur: PAIR(0, 0, { min: 0, int: true }), samples: SAMPLES(2) } },
  SHADOW: { en: 'Shadow', ko: '그림자', props: { shadowColor: COLOR(0, 0, 0, 0.8), offset: PAIR(15, 20, { int: true }), scale: PAIR(1, 1), rotation: F(0, { angle: true }), useObject: B(false), object: { kind: 'object', def: null }, blur: PAIR(5, 5, { min: 0, int: true }), samples: SAMPLES(2), useWave: B(false), ...WAVE } },
  SWIRL: { en: 'Swirl', ko: '소용돌이', props: { object: { kind: 'object', def: null }, radius: I(100, { min: 0, max: 32767 }), angle: F(90, { angle: true }), transparent: B(false) } },
  WAVE: { en: 'Wave Distortion', ko: '물결', props: { ...WAVE } },
};
export const EFFECT_TYPES = Object.keys(EFFECTS);
export const effectsOf = (obj) => (obj?.type === 'GPENCIL' ? obj.effects ?? [] : []);
export function newEffect(type, name = EFFECTS[type].en) {
  return { id: `fx_${Math.random().toString(36).slice(2, 10)}`, type, name, viewport: true, render: true, editmode: false, ...Object.fromEntries(Object.entries(EFFECTS[type].props).map(([k, p]) => [k, structuredClone(p.def)])) };
}
/** The effects to be seen: of a render, or of a view, where editing leaves out those that do not say otherwise. */
export const shownEffects = (doc, obj, { render = false } = {}) => effectsOf(obj).filter((e) => (render ? e.render : e.viewport && (e.editmode || !editing(doc, obj))) && does(e));
const editing = (doc, obj) => doc.activeId === obj.id && (doc.mode === 'GPENCIL_EDIT' || doc.mode === 'EDIT');
/** What changes nothing is left out altogether. */
const does = (e) => ({ SWIRL: () => Boolean(e.object) && e.radius > 0, BLUR: () => e.samples > 0, COLORIZE: () => e.factor > 0 || e.mode === 'TRANSPARENT' || e.mode === 'DUOTONE', WAVE: () => e.amplitude !== 0 && e.period > 0 })[e.type]?.() ?? true;

// ─────────────── where things are in the picture

const DEG = Math.PI / 180;
/**
 * The frame of an object's effects: { width, height, unit (pixels of one of the sizes), at (the object's place, from the lower left corner) }. The caller
 * adds placeOf(id): [x, y, pixels a unit] of another object, and `blur`: how many pixels the camera's lens spreads a point of the object.
 * `project`: a point of the world → [x, y, pixels a unit there]. `matrix`: the object's.
 */
export function effectFrame(project, matrix, width, height, more = {}) {
  const e = matrix.elements;
  const size = Math.hypot(e[0] + e[4] + e[8], e[1] + e[5] + e[9], e[2] + e[6] + e[10]) / Math.sqrt(3);
  const [x, y, scale] = project([e[12], e[13], e[14]]);
  return { width, height, at: [x, y], unit: 0.001 * size * scale, ...more };
}
/** A project() for effectFrame from a view matrix (world → camera) and a projection matrix. */
export function projector(view, projection, width, height) {
  const p = new Vector3();
  return (point) => {
    p.set(...point).applyMatrix4(view);
    const m = projection.elements;
    const depth = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
    p.applyMatrix4(projection);
    return [(p.x * 0.5 + 0.5) * width, (p.y * 0.5 + 0.5) * height, Math.abs((m[5] * height) / 2 / (depth || 1e-6))];
  };
}

// ─────────────── pictures

const blank = ({ width, height }) => ({ width, height, color: new Float32Array(width * height * 3), reveal: new Float32Array(width * height * 3) });
/** Between four pixels, the edge going on beyond it. `from`: numbers, three a pixel. Adds `w` times the colour to `out`. */
function take(from, width, height, x, y, w, out) {
  x = Math.min(width - 0.5, Math.max(0.5, x)) - 0.5;
  y = Math.min(height - 0.5, Math.max(0.5, height - y)) - 0.5;
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - x0, y - y0];
  const [x1, y1] = [Math.min(width - 1, x0 + 1), Math.min(height - 1, y0 + 1)];
  const [a, b, c, d] = [(y0 * width + x0) * 3, (y0 * width + x1) * 3, (y1 * width + x0) * 3, (y1 * width + x1) * 3];
  for (let k = 0; k < 3; k++) out[k] += w * ((from[a + k] * (1 - fx) + from[b + k] * fx) * (1 - fy) + (from[c + k] * (1 - fx) + from[d + k] * fx) * fy);
}
/** A new picture from place(x, y) → where to read, or null for nothing. */
function moved(pic, place) {
  const out = blank(pic);
  const { width, height } = pic;
  const [c, r] = [[0, 0, 0], [0, 0, 0]];
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const at = place(i + 0.5, height - j - 0.5);
      const o = (j * width + i) * 3;
      c.fill(0); r.fill(0);
      if (at) { take(pic.color, width, height, at[0], at[1], 1, c); take(pic.reveal, width, height, at[0], at[1], 1, r); } else r.fill(1);
      for (let k = 0; k < 3; k++) { out.color[o + k] = c[k]; out.reveal[o + k] = r[k]; }
    }
  }
  return out;
}
/** How much each of 2n + 1 readings counts, with their places from -1 to 1. */
export function spread(n) {
  if (n < 1) return [[0, 1]];
  const list = Array.from({ length: 2 * n + 1 }, (_, i) => { const x = i / n - 1; return [x, Math.exp(-(x * x) / (2 * 0.35 * 0.35))]; });
  const sum = list.reduce((s, [, w]) => s + w, 0);
  return list.map(([x, w]) => [x, w / sum]);
}
/** Blurs some lists of numbers along one way. `way`: pixels from the middle to the last reading. */
function smear(lists, { width, height }, way, n) {
  if (n < 1 || (!way[0] && !way[1])) return lists;
  const taps = spread(n);
  return lists.map((from) => {
    const out = new Float32Array(from.length);
    const sum = [0, 0, 0];
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      sum.fill(0);
      for (const [x, w] of taps) take(from, width, height, i + 0.5 + x * way[0], height - j - 0.5 + x * way[1], w, sum);
      const o = (j * width + i) * 3;
      for (let k = 0; k < 3; k++) out[o + k] = sum[k];
    }
    return out;
  });
}
const ways = (size, turn, unit) => [[size[0] * unit * Math.cos(turn), size[0] * unit * Math.sin(turn)], [-size[1] * unit * Math.sin(turn), size[1] * unit * Math.cos(turn)]];

// ─────────────── the effects

export const LIGHT = [0.2126, 0.7152, 0.723];
const SEPIA = [[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]];
export const waveShift = (e, frame, x, y) => {
  const down = e.orientation === 'HORIZONTAL';
  const along = (down ? x - frame.at[0] : y - frame.at[1]) / (e.period * frame.unit) + e.phase;
  return down ? [x, y - e.amplitude * frame.unit * Math.sin(along)] : [x + e.amplitude * frame.unit * Math.sin(along), y];
};
/** Lays `t` of a colour over or into a pixel the way a mode does. `c`: the colour times its cover, `t`: the cover. */
function lay(mode, color, reveal, o, c, t) {
  for (let k = 0; k < 3; k++) {
    if (mode === 'OVERLAY') {
      // `c` is the plain colour here. Dark colours darken, the light ones from a half on multiply.
      const [f, more] = c[k] < 0.5 ? [2 * (1 - c[k]), 2 * c[k] - 1] : [2 * c[k], 0];
      color[o + k] = color[o + k] * (1 - t + t * f) + t * more;
      reveal[o + k] = Math.min(1, reveal[o + k] * (1 - t + t * f));
      continue;
    }
    const f = mode === 'ADD' || mode === 'SUBTRACT' || mode === 'NORMAL' || mode === 'REGULAR' ? 1 : mode === 'MULTIPLY' ? 1 - t + c[k] : 1 / Math.max(1e-6, 1 - c[k]);
    if (mode === 'ADD') color[o + k] += c[k]; else if (mode === 'SUBTRACT') color[o + k] = Math.max(0, color[o + k] - c[k]);
    else if (mode === 'REGULAR' || mode === 'NORMAL') { color[o + k] = color[o + k] * (1 - t) + c[k]; reveal[o + k] *= 1 - t; } else { color[o + k] *= f; reveal[o + k] = Math.min(1, reveal[o + k] * f); }
  }
}
const cover = (reveal, o) => 1 - (reveal[o] + reveal[o + 1] + reveal[o + 2]) / 3;

const RUN = {
  BLUR(pic, e, frame) {
    const size = e.useDof ? [frame.blur ?? 0, frame.blur ?? 0].map((x) => x / frame.unit) : e.size;
    let lists = [pic.color, pic.reveal];
    for (const way of ways(size, e.rotation * DEG, frame.unit)) lists = smear(lists, pic, way, e.samples);
    return { ...pic, color: lists[0], reveal: lists[1] };
  },
  COLORIZE(pic, e) {
    const out = { ...pic, color: pic.color.slice(), reveal: pic.reveal.slice() };
    for (let o = 0; o < out.color.length; o += 3) {
      const c = [pic.color[o], pic.color[o + 1], pic.color[o + 2]];
      const grey = c[0] * LIGHT[0] + c[1] * LIGHT[1] + c[2] * LIGHT[2];
      for (let k = 0; k < 3; k++) {
        if (e.mode === 'TRANSPARENT') { out.color[o + k] *= e.factor; out.reveal[o + k] = 1 - (1 - out.reveal[o + k]) * e.factor; continue; }
        if (e.mode === 'DUOTONE') { out.color[o + k] = grey * (grey <= e.factor ? e.lowColor : e.highColor)[k]; continue; }
        const to = e.mode === 'GRAYSCALE' ? grey : e.mode === 'CUSTOM' ? grey * e.lowColor[k] : SEPIA[k][0] * c[0] + SEPIA[k][1] * c[1] + SEPIA[k][2] * c[2];
        out.color[o + k] = c[k] * (1 - e.factor) + to * e.factor;
      }
    }
    return out;
  },
  FLIP: (pic, e) => (e.flipX || e.flipY ? moved(pic, (x, y) => [e.flipX ? pic.width - x : x, e.flipY ? pic.height - y : y]) : pic),
  GLOW(pic, e) {
    // What glows is chosen reading by reading, in its colour; then both ways are blurred as any picture.
    const { width, height } = pic;
    const [glow, weight] = [new Float32Array(pic.color.length), new Float32Array(pic.color.length)];
    const [first, second] = ways(e.size, e.rotation * DEG, 1);
    const taps = spread(e.samples);
    const [c, r] = [[0, 0, 0], [0, 0, 0]];
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const o = (j * width + i) * 3;
      for (const [x, w] of taps) {
        c.fill(0); r.fill(0);
        const at = [i + 0.5 + x * first[0], height - j - 0.5 + x * first[1]];
        take(pic.color, width, height, at[0], at[1], 1, c);
        const picked = e.mode === 'LUMINANCE' ? (c[0] + c[1] + c[2]) / 3 > e.threshold : Math.max(...c.map((v, k) => Math.abs(v - e.selectColor[k]))) < e.threshold;
        if (!picked) continue;
        take(pic.reveal, width, height, at[0], at[1], 1, r);
        for (let k = 0; k < 3; k++) { glow[o + k] += w * c[k] * e.glowColor[k]; weight[o + k] += w * (1 - (r[0] + r[1] + r[2]) / 3); }
      }
    }
    const [g, t] = smear([glow, weight], pic, second, e.samples);
    const out = { ...pic, color: pic.color.slice(), reveal: pic.reveal.slice() };
    const plain = e.blendMode === 'REGULAR' || e.blendMode === 'MULTIPLY';
    for (let o = 0; o < g.length; o += 3) {
      const part = e.opacity * (e.glowUnder ? 1 - cover(pic.reveal, o) : 1);
      lay(e.blendMode, out.color, out.reveal, o, [0, 1, 2].map((k) => g[o + k] * (plain ? 1 : t[o]) * part), t[o] * part);
    }
    return out;
  },
  PIXEL(pic, e, frame) {
    const size = e.size.map((s) => Math.max(1, s * frame.unit));
    const middle = (x, y) => [x, y].map((v, k) => frame.at[k] + Math.round((v - frame.at[k]) / size[k]) * size[k]);
    if (!e.antialias) return moved(pic, (x, y) => middle(x, y).map((v) => Math.floor(v) + 0.5));
    // The mean of up to five readings each way, evenly over the square.
    const steps = size.map((s) => { const k = Math.min(2, Math.floor(s / 2)); return Array.from({ length: 2 * k + 1 }, (_, i) => ((i - k) * s) / (2 * k + 2)); });
    const mean = (list, across) => {
      const out = new Float32Array(list.length);
      const sum = [0, 0, 0];
      const taps = steps[across ? 0 : 1];
      for (let j = 0; j < pic.height; j++) for (let i = 0; i < pic.width; i++) {
        const at = [i + 0.5, pic.height - j - 0.5];
        const to = middle(...at);
        sum.fill(0);
        for (const s of taps) take(list, pic.width, pic.height, across ? to[0] + s : at[0], across ? at[1] : to[1] + s, 1 / taps.length, sum);
        out.set(sum, (j * pic.width + i) * 3);
      }
      return out;
    };
    return { ...pic, color: mean(mean(pic.color, true), false), reveal: mean(mean(pic.reveal, true), false) };
  },
  RIM(pic, e, frame) {
    const { width, height } = pic;
    const mask = new Float32Array(pic.color.length);
    const [dx, dy] = e.offset.map((v) => v * frame.unit);
    const r = [0, 0, 0];
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      r.fill(0);
      take(pic.reveal, width, height, i + 0.5 + dx, height - j - 0.5 + dy, 1, r);
      const o = (j * width + i) * 3;
      mask[o] = mask[o + 1] = mask[o + 2] = (r[0] + r[1] + r[2]) / 3;
    }
    let [m] = [mask];
    for (const way of ways(e.blur, 0, frame.unit)) [m] = smear([m], pic, way, e.samples);
    const out = { ...pic, color: pic.color.slice(), reveal: pic.reveal.slice() };
    for (let o = 0; o < m.length; o += 3) {
      const own = cover(pic.reveal, o);
      if (Math.max(...[0, 1, 2].map((k) => Math.abs(pic.color[o + k] - e.maskColor[k] * own))) < 0.05) continue;
      const t = m[o] * own;
      if (t > 0) lay(e.mode, out.color, out.reveal, o, e.mode === 'OVERLAY' ? e.rimColor : e.rimColor.slice(0, 3).map((v) => v * t), t);
    }
    return out;
  },
  SHADOW(pic, e, frame) {
    const { width, height } = pic;
    const about = e.useObject && frame.placeOf?.(e.object) || frame.at;
    const turn = e.rotation * DEG;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const src = moved(pic, (x, y) => {
      const [p, q] = [x - about[0], y - about[1]];
      const [a, b] = [(p * c - q * s - e.offset[0] * frame.unit) / (e.scale[0] || 1e-6), (q * c + p * s - e.offset[1] * frame.unit) / (e.scale[1] || 1e-6)];
      if (!e.useWave || !(e.period > 0)) return [a + about[0], b + about[1]];
      // The waves keep to the picture's own ways, however the shadow is turned.
      const [u, v] = [a * c + b * s, b * c - a * s];
      const to = waveShift(e, { ...frame, at: [0, 0] }, u, v);
      return [to[0] * c - to[1] * s + about[0], to[1] * c + to[0] * s + about[1]];
    });
    let m = new Float32Array(src.reveal.length);
    for (let o = 0; o < m.length; o += 3) m[o] = cover(src.reveal, o);
    for (const way of ways(e.blur, -turn, frame.unit)) [m] = smear([m], { width, height }, way, e.samples);
    const out = { ...pic, color: pic.color.slice(), reveal: pic.reveal.slice() };
    for (let o = 0; o < m.length; o += 3) {
      const t = m[o] * (e.shadowColor[3] ?? 1) * (1 - cover(pic.reveal, o));
      if (t > 0) lay('NORMAL', out.color, out.reveal, o, [0, 1, 2].map((k) => e.shadowColor[k] * t), t);
    }
    return out;
  },
  SWIRL(pic, e, frame) {
    const middle = frame.placeOf?.(e.object);
    if (!middle) return pic;
    // The radius is in the units of the world here, at the other object.
    const radius = e.radius * 0.001 * middle[2];
    return moved(pic, (x, y) => {
      const [a, b] = [x - middle[0], y - middle[1]];
      const far = Math.hypot(a, b);
      if (far > radius) return e.transparent ? null : [x, y];
      const turn = (1 - far / radius) ** 2 * e.angle * DEG;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      return [middle[0] + a * c + b * s, middle[1] - a * s + b * c];
    });
  },
  WAVE: (pic, e, frame) => moved(pic, (x, y) => waveShift(e, frame, x, y)),
};
/** A picture through effects. */
export const applyEffects = (pic, effects, frame) => effects.reduce((p, e) => RUN[e.type](p, e, frame), pic);

/** RGBA times its alpha, as renders have it, and back; onto(): laid over a render. */
export function toEffects({ width, height, data }) {
  const out = blank({ width, height });
  for (let i = 0; i < width * height; i++) for (let k = 0; k < 3; k++) { out.color[i * 3 + k] = data[i * 4 + k]; out.reveal[i * 3 + k] = 1 - Math.min(1, data[i * 4 + 3]); }
  return out;
}
export function onto(image, pic) {
  const data = Float32Array.from(image.data);
  for (let i = 0; i < pic.width * pic.height; i++) {
    // What is taken away leaves no less than nothing, and what lets more through than there is covers nothing.
    for (let k = 0; k < 3; k++) data[i * 4 + k] = pic.color[i * 3 + k] < 0 ? Math.max(0, data[i * 4 + k] * pic.reveal[i * 3 + k] + pic.color[i * 3 + k]) : data[i * 4 + k] * pic.reveal[i * 3 + k] + pic.color[i * 3 + k];
    data[i * 4 + 3] = 1 - (1 - data[i * 4 + 3]) * (1 - Math.max(0, cover(pic.reveal, i * 3)));
  }
  return { ...image, data };
}

// ─────────────── the names files and scripts know them by

const OWN_NAMES = { useDof: 'use_dof_mode', flipX: 'use_flip_x', flipY: 'use_flip_y', glowUnder: 'use_glow_under', antialias: 'use_antialiasing', transparent: 'use_transparent', viewport: 'show_viewport', render: 'show_render', editmode: 'show_in_editmode' };
export const bpyName = (key) => OWN_NAMES[key] ?? key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** An effect from values under those names, angles in radians; `find`: an object's id for what stands in `object`. */
export function effectFrom(type, values, find = (x) => x) {
  const e = newEffect(type);
  for (const [key, p] of Object.entries(EFFECTS[type].props)) {
    const v = values[bpyName(key)];
    if (v === undefined) continue;
    e[key] = p.angle ? v / DEG : p.kind === 'object' ? find(v) ?? null : p.kind === 'bool' ? Boolean(v) : Array.isArray(v) ? [...v] : v;
  }
  return e;
}
