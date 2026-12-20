// The sequence put together the way Blender 4.5 does it, for strips with `v: 2`. Pictures are { width, height, rgba } with straight colour and alpha,
// 0…255, in bytes, or in floats where a strip or the whole sequence asks for them. An older strip among them is looked at through `upgradeStrip`.
import { evalFCurve } from './anim.js';
import { rasterizeMask } from './mask.js';
import { applyStripModifiers, fadeAt } from './stripfx.js';
import { addInto, alphaOver, alphaUnder, blendInto, crossInto, gammaCrossInto, gaussianBlur, glowPicture, mixInto, multiplyInto, wipeInto } from './stripblend.js';
import { SEQ_MODIFIERS, runSeqModifier } from './stripmods.js';
import { chooseFilter, fitScale, placeMap, sampleInto, transformPicture } from './stripsample.js';
import { toScreen, toSequence } from './stripcolor.js';
import { contentFrame, contentLength } from './striptime.js';
import { metaFrame, oldWipeShare, stripEnd, stripFrame, stripsAt } from './sequencer.js';

/** How many strips an effect works on. */
export const EFFECT_INPUTS = { CROSS: 2, GAMMA_CROSS: 2, WIPE: 2, ADD: 2, SUBTRACT: 2, MULTIPLY: 2, ALPHA_OVER: 2, ALPHA_UNDER: 2, OVER_DROP: 2, COLORMIX: 2, GLOW: 1, TRANSFORM: 1, SPEED: 1, GAUSSIAN_BLUR: 1 };
export const inputsOf = (s) => (EFFECT_INPUTS[s.type] ? [s.a, s.b].slice(0, EFFECT_INPUTS[s.type]).filter(Boolean) : []);
/** The effects that go from one strip to the other, all of the way by themselves. */
export const FADING = new Set(['CROSS', 'GAMMA_CROSS', 'WIPE']);

/** A value of a strip (or inside it: 'modifiers.0.bright') at a frame, by its keys. Keys are in frames after the strip's start. */
export const keyTime = (s, frame) => frame - s.start + (s.animOffset ?? 0);
export const keyedValue = (s, path, frame, value) => (s.anim?.fcurves?.[path]?.length ? evalFCurve(s.anim, path, keyTime(s, frame)) : value);
/** The strip with everything its keys move put in place for a frame; the strip itself when it has none. */
export function stripAtFrame(s, frame) {
  const curves = s.anim?.fcurves;
  const paths = curves && Object.keys(curves).filter((p) => curves[p].length);
  if (!paths?.length) return s;
  const out = { ...s };
  for (const path of paths) {
    const parts = path.split('.');
    let at = out;
    for (const k of parts.slice(0, -1)) { if (at[k] == null || typeof at[k] !== 'object') { at = null; break; } at[k] = Array.isArray(at[k]) ? [...at[k]] : { ...at[k] }; at = at[k]; }
    if (at) at[parts.at(-1)] = evalFCurve(s.anim, path, keyTime(s, frame));
  }
  return out;
}

/** An older strip with the settings that make the new way show the same. */
export function upgradeStrip(s) {
  if (s.v === 2) return s;
  const out = { ...s, v: 2, fit: 'FIT', filter: 'NEAREST', scaleX: 1, scaleY: 1 };
  const [l, r, t, b] = s.crop ?? [0, 0, 0, 0];
  if (s.crop) out.crop = [s.flipX ? r : l, s.flipX ? l : r, s.flipY ? b : t, s.flipY ? t : b];
  if (FADING.has(s.type)) { out.fadeRule = 'FULL'; out.opacity = 1; out.blend = 'ALPHA'; }
  if (s.type === 'WIPE') out.oldWipe = true;
  if (s.type === 'TEXT') out.plain = true;
  if (s.type === 'MULTICAM') out.onlyChannel = true;
  if (s.type === 'ADJUSTMENT') out.blend = 'CROSS';
  return out;
}

/** The lane settings of a channel: { name, mute, lock }. */
export const laneOf = (seq, channel) => seq.lanes?.[channel] ?? null;

const newPicture = (c) => ({ width: c.w, height: c.h, rgba: new c.Kind(c.w * c.h * 4) });

function flipped({ width: w, height: h, rgba, ...rest }, x, y) {
  const out = new rgba.constructor(rgba.length);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const from = ((y ? h - 1 - j : j) * w + (x ? w - 1 - i : i)) * 4;
    const to = (j * w + i) * 4;
    out[to] = rgba[from]; out[to + 1] = rgba[from + 1]; out[to + 2] = rgba[from + 2]; out[to + 3] = rgba[from + 3];
  }
  return { ...rest, width: w, height: h, rgba: out };
}

/** The two fields of an interlaced picture made one: lines that move against those around them are filled in from them. */
export function deinterlace({ width: w, height: h, rgba, ...rest }) {
  const out = new rgba.constructor(rgba);
  const line = w * 4;
  for (let y = 1; y < h; y += 2) {
    const below = y + 1 < h ? y + 1 : y - 1;
    for (let i = 0; i < line; i++) {
      const [a, b, x] = [rgba[(y - 1) * line + i], rgba[below * line + i], rgba[y * line + i]];
      const mean = (a + b) / 2;
      // A line between the two it lies between is part of the same picture.
      out[y * line + i] = x >= Math.min(a, b) - 6 && x <= Math.max(a, b) + 6 ? x : mean;
    }
  }
  return { ...rest, width: w, height: h, rgba: out };
}

function saturate(pic, k) {
  const out = new pic.rgba.constructor(pic.rgba);
  for (let i = 0; i < out.length; i += 4) {
    const high = Math.max(out[i], out[i + 1], out[i + 2]);
    const span = high - Math.min(out[i], out[i + 1], out[i + 2]);
    if (span <= 0) continue;
    for (let c = i; c < i + 3; c++) out[c] = Math.max(0, high - (high - out[c]) * k);
  }
  return { ...pic, rgba: out };
}

function multiply(pic, k, alpha) {
  const out = new pic.rgba.constructor(pic.rgba);
  for (let i = 0; i < out.length; i++) if (i % 4 !== 3) out[i] *= k; else if (alpha) out[i] = Math.min(255, out[i] * k);
  return { ...pic, rgba: out };
}

/** What every strip goes through: the picture on its place, its colours, and its modifiers. */
function finish(c, s, source, frame) {
  const { w, h } = c;
  let pic = source;
  if (s.deinterlace) pic = deinterlace(pic);
  if (s.alphaMode === 'PREMUL') {
    const out = new pic.rgba.constructor(pic.rgba);
    for (let i = 0; i < out.length; i += 4) { const a = out[i + 3] / 255; if (a > 0 && a < 1) for (let q = i; q < i + 3; q++) out[q] = Math.min(255, out[q] / a); }
    pic = { ...pic, rgba: out };
  }
  const { width: sw, height: sh } = pic;
  const [cl, cr, ct, cb] = s.crop ?? [0, 0, 0, 0];
  // A picture may stand for a larger one (a proxy does).
  const [fw, fh] = pic.full ?? [sw, sh];
  const ownSize = pic.canvas;
  const [kx, ky] = ownSize ? [1, 1] : fitScale(s.fit ?? 'FIT', w * c.more, h * c.more, fw, fh).map((k, i) => (k * (i ? fh / sh : fw / sw)) / c.more);
  const uniform = s.scale ?? 1;
  const scale = [kx * uniform * (s.scaleX ?? 1), ky * uniform * (s.scaleY ?? 1)];
  const plain = ownSize && scale[0] === 1 && scale[1] === 1 && !s.x && !s.y && !s.rotation && !(cl || cr || ct || cb);
  if (s.flipX || s.flipY) pic = flipped(pic, s.flipX, s.flipY);
  if (!plain || sw !== w || sh !== h) {
    const map = placeMap(w, h, sw, sh, { scale, rotation: s.rotation ?? 0, offset: [(s.x ?? 0) * w, (s.y ?? 0) * h], origin: s.pivot ?? [0.5, 0.5] });
    const [left, right] = s.flipX ? [cr, cl] : [cl, cr];
    const [top, bottom] = s.flipY ? [cb, ct] : [ct, cb];
    const box = [Math.round(left * sw), Math.round(top * sh), sw - Math.round(right * sw), sh - Math.round(bottom * sh)];
    const out = new pic.rgba.constructor(w * h * 4);
    if (scale[0] && scale[1]) sampleInto(out, w, h, pic, map, box, chooseFilter(s.filter ?? 'AUTO', map));
    pic = { width: w, height: h, rgba: out };
  }
  if ((s.saturation ?? 1) !== 1) pic = saturate(pic, s.saturation);
  if ((s.multiply ?? 1) !== 1) pic = multiply(pic, s.multiply, Boolean(s.multiplyAlpha));
  return modified(c, s, pic, frame);
}

/** The colours a mask puts on a modifier: a picture as large as the canvas, or null. */
function maskOf(c, s, m, frame) {
  if (m.maskKind === 'ID') {
    const mask = c.options.masks?.find((x) => x.id === m.maskId);
    return mask ? maskPicture(c, mask, m.maskTime === 'ABSOLUTE' ? frame : frame - s.start + 1).rgba : null;
  }
  const other = m.maskStrip && c.seq.strips.find((x) => x.id === m.maskStrip);
  if (!other || other === s || frame < other.start || frame >= stripEnd(other)) return null;
  return picture(c, other, frame)?.rgba ?? null;
}
function modified(c, s, pic, frame) {
  let out = pic;
  (s.modifiers ?? []).forEach((m) => {
    if (m.mute) return;
    if (m.v === 2 && SEQ_MODIFIERS[m.type]) out = runSeqModifier(m, out, { mask: maskOf(c, s, m, frame), masked: Boolean(m.maskKind === 'ID' ? m.maskId : m.maskStrip), linear: Boolean(s.linearModifiers) && !c.linear && (s.useFloat || s.type === 'SCENE') });
    else if (m.v !== 2) out = applyStripModifiers(out, { modifiers: [m] });
  });
  return out;
}

function maskPicture(c, mask, frame) {
  const { data } = rasterizeMask(mask, c.w, c.h, frame, { clips: c.options.clips });
  const out = newPicture(c);
  for (let i = 0, k = 0; k < data.length; i += 4, k++) { const v = data[k] * 255; out.rgba[i] = v; out.rgba[i + 1] = v; out.rgba[i + 2] = v; out.rgba[i + 3] = 255; }
  return { ...out, canvas: true };
}

/** How far an effect has gone, 0…1. */
export function effectFactor(s, frame) {
  if (s.fadeRule === 'FULL') return s.length <= 1 ? 1 : Math.max(0, Math.min(1, (frame - s.start) / (s.length - 1)));
  if (s.fadeRule === 'MANUAL') return Math.max(0, Math.min(1, s.fader ?? 0));
  return FADING.has(s.type) ? Math.max(0, Math.min(1, (frame - s.start) / s.length)) : 1;
}

/** Which frame of its input a Speed strip shows, broken ones too. `s` as it is, not at a frame: its keys are gone through from the start. */
export function speedFrame(s, input, frame) {
  const t = frame - s.start;
  const total = contentLength(input) ?? Math.max(1, Math.round(input.length + (input.offset ?? 0)));
  const at = (f, path, def) => keyedValue(s, path, f, s[path] ?? def);
  let i;
  if (s.speedControl === 'MULTIPLY') {
    if (s.anim?.fcurves?.speedFactor?.length) { i = 0; for (let f = s.start + 1; f <= frame; f++) i += at(f, 'speedFactor', 1); } else i = t * (s.speedFactor ?? 1);
  } else if (s.speedControl === 'FRAME_NUMBER') i = at(frame, 'speedFrame', 0);
  else if (s.speedControl === 'LENGTH') i = (at(frame, 'speedLength', 0) / 100) * total;
  else i = (t * (total - (input.offset ?? 0))) / Math.max(1, s.length);
  return Math.max(0, Math.min(total - 1, i));
}

function effect(c, s, frame, raw) {
  const { w, h } = c;
  const [a, b] = [s.a, s.b].map((id) => id && c.seq.strips.find((x) => x.id === id));
  const need = EFFECT_INPUTS[s.type];
  if (!a || (need === 2 && !b)) return null;
  const empty = () => newPicture(c);
  if (s.type === 'SPEED') {
    const i = speedFrame(raw, a, frame);
    const first = a.start - (a.retime ? 0 : (a.offset ?? 0) / (a.speed || 1));
    const show = (n) => picture(c, a, first + n) ?? empty();
    const low = Math.floor(i + 1e-6);
    const pic = show(low);
    const share = i - low;
    if (!s.interpolate || share < 1e-3) return pic;
    const out = { ...pic, rgba: pic.rgba.slice() };
    crossInto(out.rgba, show(low + 1).rgba, share);
    return out;
  }
  const pa = picture(c, a, frame) ?? empty();
  if (s.type === 'GAUSSIAN_BLUR') return gaussianBlur(pa, (s.sizeX ?? 0) / c.more, (s.sizeY ?? 0) / c.more);
  if (s.type === 'GLOW') return glowPicture(pa, { threshold: s.threshold, clamp: s.clamp, boost: s.boost, radius: (s.radius ?? 3) / c.more, quality: s.quality, only: s.onlyBoost });
  if (s.type === 'TRANSFORM') {
    const unit = s.translationUnit === 'PIXELS' ? [1 / c.more, 1 / c.more] : [w / 100, h / 100];
    const sx = s.scaleStartX ?? 1;
    return transformPicture(pa, { scale: [sx, s.uniformScale ? sx : s.scaleStartY ?? 1], rotation: s.rotationStart ?? 0, offset: [(s.translateStartX ?? 0) * unit[0], (s.translateStartY ?? 0) * unit[1]], interpolation: s.resample ?? 'BILINEAR' });
  }
  const pb = picture(c, b, frame) ?? empty();
  const k = effectFactor(s, frame);
  const out = { width: w, height: h, rgba: pa.rgba.slice() };
  switch (s.type) {
    case 'CROSS': crossInto(out.rgba, pb.rgba, k); break;
    case 'GAMMA_CROSS': gammaCrossInto(out.rgba, pb.rgba, k); break;
    case 'WIPE':
      if (s.oldWipe) oldWipeShare(out.rgba, pb.rgba, s, k, w, h);
      else wipeInto(out.rgba, pb.rgba, { wipe: s.wipe, direction: s.direction, angle: s.angle, blur: s.soft }, k, w, h);
      break;
    case 'ADD': addInto(out.rgba, pb.rgba, k); break;
    case 'SUBTRACT': addInto(out.rgba, pb.rgba, k, -1); break;
    case 'MULTIPLY': multiplyInto(out.rgba, pb.rgba, k); break;
    // The first lies over the second, or the second over the first.
    case 'ALPHA_OVER': out.rgba = pb.rgba.slice(); alphaOver(out.rgba, pa.rgba, k); break;
    case 'ALPHA_UNDER': out.rgba = pb.rgba.slice(); alphaUnder(out.rgba, pa.rgba, k); break;
    case 'OVER_DROP': out.rgba = pb.rgba.slice(); dropShadow(out.rgba, pa.rgba, k, w, h, 8 / c.more); alphaOver(out.rgba, pa.rgba, k); break;
    case 'COLORMIX': {
      const mode = s.mixMode ?? 'OVERLAY';
      const share = s.factor ?? 1;
      if (mode === 'ADD') addInto(out.rgba, pb.rgba, share); else if (mode === 'SUBTRACT') addInto(out.rgba, pb.rgba, share, -1); else mixInto(out.rgba, pb.rgba, mode, share);
      break;
    }
    default: return null;
  }
  return out;
}

/** Darkens `out` a little right of and below where `over` is. */
function dropShadow(out, over, k, w, h, reach) {
  const d = Math.max(1, Math.round(reach));
  for (let y = d; y < h; y++) for (let x = d; x < w; x++) {
    const dark = (over[((y - d) * w + x - d) * 4 + 3] / 255) * 70 * k;
    if (dark > 0) { const i = (y * w + x) * 4; for (let c = i; c < i + 3; c++) out[c] = Math.max(0, out[c] - dark); }
  }
}

/** The picture of one strip on the canvas, before it is laid over others; null when there is none. */
function picture(c, strip, frame) {
  if (c.depth > 24) return null;
  const key = `${strip.id}|${frame}`;
  if (c.done.has(key)) return c.done.get(key);
  c.depth++;
  const raw = upgradeStrip(strip);
  const s = stripAtFrame(raw, frame);
  let pic = null;
  if (s.type === 'COLOR') {
    const out = newPicture(c);
    const [r, g, b] = s.color.map((x) => x * 255);
    for (let i = 0; i < out.rgba.length; i += 4) { out.rgba[i] = r; out.rgba[i + 1] = g; out.rgba[i + 2] = b; out.rgba[i + 3] = 255; }
    pic = c.linear ? toSequence({ ...out, rgba: new Uint8ClampedArray(out.rgba) }, 'sRGB', true) : out;
    pic.canvas = true;
  } else if (s.type === 'META') pic = { width: c.w, height: c.h, canvas: true, rgba: stack({ ...c, seq: strip, done: new Map() }, metaFrame(strip, frame)) };
  else if (s.type === 'MULTICAM') {
    const source = Math.min(s.source ?? 1, s.channel - 1);
    if (source > 0) pic = { width: c.w, height: c.h, canvas: true, rgba: stack({ ...c, done: new Map() }, frame, (x) => (s.onlyChannel ? x.channel === source && x.type !== 'MULTICAM' : x.channel <= source)) };
  } else if (s.type === 'MASK') {
    const mask = c.options.masks?.find((x) => x.id === s.mask);
    if (mask) pic = maskPicture(c, mask, contentFrame(s, frame) + 1 + (s.skip ?? 0));
  } else if (EFFECT_INPUTS[s.type]) { pic = effect(c, s, frame, raw); if (pic) pic = { ...pic, canvas: true }; } else if (s.type !== 'SOUND' && s.type !== 'ADJUSTMENT') {
    pic = c.provider(s, stripFrame(s, frame), c.w, c.h, frame);
    if (!pic && c.options.missing && (s.type === 'IMAGE' || s.type === 'MOVIE')) {
      pic = newPicture(c);
      for (let i = 0; i < pic.rgba.length; i += 4) { pic.rgba[i] = 255; pic.rgba[i + 2] = 255; pic.rgba[i + 3] = 255; }
      pic.canvas = true;
    }
    if (pic) pic = toSequence(pic, s.type === 'TEXT' || s.type === 'SCENE' ? 'sRGB' : s.colorSpace, c.linear, s.useFloat || c.linear ? Float32Array : null);
    if (pic && (s.type === 'TEXT' || s.type === 'SCENE') && pic.width === c.w && pic.height === c.h) pic = { ...pic, canvas: true };
  }
  if (pic && !(s.type === 'ADJUSTMENT')) pic = finish(c, s, pic, frame);
  c.depth--;
  c.done.set(key, pic);
  return pic;
}

/** Worked out in light, the blend modes see colours as faint as they are see-through. */
const STRAIGHT = new Set(['ALPHA', 'ALPHA_UNDER', 'CROSS', 'GAMMA_CROSS', 'REPLACE']);
function faint(c, rgba) {
  if (!c.linear) return rgba;
  const out = new rgba.constructor(rgba);
  for (let i = 0; i < out.length; i += 4) { const a = out[i + 3] / 255; if (a < 1) { out[i] *= a; out[i + 1] *= a; out[i + 2] *= a; } }
  return out;
}

/** Everything that shows at a frame, laid over nothing. */
function stack(c, frame, only = null) {
  let showing = stripsAt(c.seq, frame).filter((s) => s.type !== 'SOUND' && !laneOf(c.seq, s.channel)?.mute && (!only || only(s)));
  if (c.options.channel && c.top) showing = showing.filter((s) => s.channel <= c.options.channel);
  // What an effect works on shows through it only.
  const used = new Set(showing.flatMap(inputsOf));
  const list = showing.filter((s) => !used.has(s.id));
  // Nothing below one that replaces everything is ever seen.
  let first = 0;
  list.forEach((s, i) => { if (s.blend === 'REPLACE' && s.v === 2 && s.type !== 'ADJUSTMENT') first = i; });
  const inner = { ...c, top: false };
  const out = new c.Kind(c.w * c.h * 4);
  for (const strip of list.slice(first)) {
    const s = stripAtFrame(upgradeStrip(strip), frame);
    const pic = s.type === 'ADJUSTMENT' ? finish(inner, s, { width: c.w, height: c.h, canvas: true, rgba: out.slice() }, frame) : picture(inner, strip, frame);
    if (pic) blendInto(out, STRAIGHT.has(s.blend ?? 'ALPHA') ? pic.rgba : faint(c, pic.rgba), s.blend ?? 'ALPHA', Math.max(0, Math.min(1, s.opacity ?? 1)) * fadeAt(s, frame));
  }
  return out;
}

/**
 * One finished frame. `options`: full [width, height] of the real render (sizes in pixels are meant for it), masks and clips of the document,
 * channel (show this one and those below only), missing (say with magenta what cannot be read).
 */
export function compositeStrips(seq, frame, width, height, provider, clear, options = {}) {
  const linear = seq.colorSpace === 'Linear Rec.709';
  const c = { seq, w: width, h: height, provider, options, linear, Kind: linear ? Float32Array : Uint8ClampedArray, more: (options.full?.[0] ?? width) / width, done: new Map(), depth: 0, top: true };
  let out = stack(c, frame);
  if (linear) out = toScreen(out);
  if (!clear) for (let i = 0; i < out.length; i += 4) { const a = out[i + 3] / 255; if (a < 1) { out[i] *= a; out[i + 1] *= a; out[i + 2] *= a; out[i + 3] = 255; } }
  return out;
}

/** One strip by itself on an empty canvas, as its own settings make it. */
export function stripPicture(seq, strip, frame, width, height, provider, options = {}) {
  const c = { seq, w: width, h: height, provider, options, linear: false, Kind: Uint8ClampedArray, more: (options.full?.[0] ?? width) / width, done: new Map(), depth: 0, top: true };
  return picture(c, strip, frame);
}

/** Whether a sequence shows another scene, whose changes its strips do not tell. */
export const sequenceHasScene = (seq) => seq.strips.some((s) => s.type === 'SCENE' || s.type === 'CLIP' || s.type === 'MASK' || s.modifiers?.some((m) => m.maskId) || (s.strips && sequenceHasScene(s)));
