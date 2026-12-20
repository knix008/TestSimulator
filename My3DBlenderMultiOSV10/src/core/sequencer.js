// The Video Sequence Editor's model: strips on channels along the timeline, and how they combine into one picture. The pixels of
// images, text and scenes come from a `provider`, because making them needs the screen; everything else is plain data here.
//
// strip = { id, name, type: 'COLOR'|'IMAGE'|'TEXT'|'SCENE'|'MOVIE'|'SOUND'|'ADJUSTMENT'|'CROSS'|'GAMMA_CROSS'|'WIPE', channel, start, length, offset,
//           opacity, blend, x, y, scale, rotation, flipX, flipY, crop: [left, right, top, bottom], color, image, text, size, scene, clip,
//           a, b, mute, speed, fadeIn, fadeOut, volume, pan, wipe, angle, soft, modifiers: [{ type, mute, … }] (stripfx.js),
//           source (MULTICAM: the channel whose picture it shows),
//           strips, channels, origin } (META: a strip that holds others, which keep their own times; its first frame shows theirs at `origin`)
//
// Strips with `v: 2` are put together by stripcomp.js and have more: fit, filter, scaleX, scaleY, pivot ([x, y]), saturation, multiply, multiplyAlpha, alphaMode,
// colorSpace, useFloat, deinterlace, linearModifiers, total, retime, reverse, strobe, anim + animOffset (keys in frames after the start), lock, tag,
// link, sel, and what their type needs (NEW_STRIP). A sequence also holds lanes: { channel: { name, mute, lock } }, colorSpace, proxy and view settings.
import { newId } from './doc.js';
import { applyStripModifiers, fadeAt } from './stripfx.js';
import { EFFECT_INPUTS, compositeStrips, inputsOf } from './stripcomp.js';
import { contentFrame, shiftRetime } from './striptime.js';

export const STRIP_TYPES = ['COLOR', 'IMAGE', 'TEXT', 'SCENE', 'MOVIE', 'CLIP', 'MASK', 'SOUND', 'ADJUSTMENT', 'META', 'MULTICAM', 'CROSS', 'GAMMA_CROSS', 'WIPE', 'ADD', 'SUBTRACT', 'MULTIPLY', 'ALPHA_OVER', 'ALPHA_UNDER', 'OVER_DROP', 'COLORMIX', 'GLOW', 'TRANSFORM', 'SPEED', 'GAUSSIAN_BLUR'];
/** The highest channel there can be. */
export const MAX_CHANNEL = 128;
export const isTransition = (s) => s.type === 'CROSS' || s.type === 'GAMMA_CROSS' || s.type === 'WIPE';
export const WIPES = ['SINGLE', 'DOUBLE', 'IRIS', 'CLOCK'];
/** d: what is below, s: the strip, a: how much of it, all 0…255 but a. */
const BLENDS = {
  ALPHA: (d, s, a) => d * (1 - a) + s * a,
  ADD: (d, s, a) => clamp255(d + s * a),
  SUBTRACT: (d, s, a) => clamp255(d - s * a),
  MULTIPLY: (d, s, a) => d * (1 - a) + (d * s * a) / 255,
  SCREEN: (d, s, a) => d + (255 - ((255 - d) * (255 - s)) / 255 - d) * a,
  OVERLAY: (d, s, a) => d + ((d < 127.5 ? (2 * d * s) / 255 : 255 - (2 * (255 - d) * (255 - s)) / 255) - d) * a,
  DARKEN: (d, s, a) => d + (Math.min(d, s) - d) * a,
  LIGHTEN: (d, s, a) => d + (Math.max(d, s) - d) * a,
  DIFFERENCE: (d, s, a) => d + (Math.abs(d - s) - d) * a,
};
export const STRIP_BLENDS = Object.keys(BLENDS);

export function createStrip(type, init = {}) {
  if (!STRIP_TYPES.includes(type)) throw new Error(`Unknown strip: ${type}`);
  return { id: newId('st'), name: init.name ?? type[0] + type.slice(1).toLowerCase(), type, channel: 1, start: 1, length: 25, offset: 0, opacity: 1, blend: 'ALPHA', x: 0, y: 0, scale: 1, color: [0.2, 0.3, 0.6], text: 'Text', size: 0.1, mute: false, ...init };
}

/** What new strips of each type start with, as in Blender 4.5. */
const PICTURE = { blend: 'ALPHA', opacity: 1, x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0, pivot: [0.5, 0.5], fit: 'FIT', filter: 'AUTO', flipX: false, flipY: false, crop: [0, 0, 0, 0], saturation: 1, multiply: 1, multiplyAlpha: false, alphaMode: 'STRAIGHT' };
const NEW_STRIP = {
  COLOR: { color: [0.5, 0.5, 0.5] },
  TEXT: { text: 'Text', size: 60, font: '', bold: false, italic: false, color: [1, 1, 1], colorAlpha: 1, place: [0.5, 0.5], alignX: 'CENTER', anchorX: 'CENTER', anchorY: 'CENTER', wrapWidth: 1, lineSpacing: 1, shadow: false, shadowColor: [0, 0, 0], shadowAlpha: 0.7, shadowAngle: 65, shadowOffset: 0.04, shadowBlur: 0, outline: false, outlineColor: [0, 0, 0], outlineAlpha: 0.7, outlineWidth: 0.05, box: false, boxColor: [0.2, 0.2, 0.2], boxAlpha: 0.7, boxMargin: 0.01, boxRoundness: 0 },
  ADJUSTMENT: { blend: 'CROSS' },
  SCENE: { camera: '', sceneInput: 'CAMERA', volume: 1 },
  MOVIE: { colorSpace: 'sRGB', volume: 1, pan: 0, speed: 1 },
  IMAGE: { colorSpace: 'sRGB' },
  CLIP: { undistort: false, stabilize: false },
  SOUND: { volume: 1, pan: 0, speed: 1, soundOffset: 0 },
  MULTICAM: { source: 1 },
  META: { volume: 1, speed: 1 },
  WIPE: { wipe: 'SINGLE', direction: 'OUT', angle: 0, soft: 0 },
  COLORMIX: { mixMode: 'OVERLAY', factor: 1 },
  GLOW: { threshold: 0.25, clamp: 1, boost: 0.5, radius: 3, quality: 3, onlyBoost: false },
  TRANSFORM: { resample: 'BILINEAR', translationUnit: 'PERCENT', translateStartX: 0, translateStartY: 0, uniformScale: false, scaleStartX: 1, scaleStartY: 1, rotationStart: 0 },
  SPEED: { speedControl: 'STRETCH', speedFactor: 1, speedFrame: 0, speedLength: 0, interpolate: false },
  GAUSSIAN_BLUR: { sizeX: 0, sizeY: 0 },
};
const TYPE_NAMES = { CLIP: 'Clip', GAMMA_CROSS: 'Gamma Cross', ALPHA_OVER: 'Alpha Over', ALPHA_UNDER: 'Alpha Under', OVER_DROP: 'Over Drop', COLORMIX: 'Color Mix', GAUSSIAN_BLUR: 'Gaussian Blur', MULTICAM: 'Multicam', SPEED: 'Speed' };
/** A strip made the new way. */
export function newStrip(type, init = {}) {
  if (!STRIP_TYPES.includes(type)) throw new Error(`Unknown strip: ${type}`);
  const name = TYPE_NAMES[type] ?? type[0] + type.slice(1).toLowerCase();
  return { id: newId('st'), name, type, v: 2, channel: 1, start: 1, length: 25, offset: 0, mute: false, ...(type === 'SOUND' ? {} : structuredClone(PICTURE)), ...structuredClone(NEW_STRIP[type] ?? {}), ...init };
}

/** Whether a strip is made out of others. */
export const isEffect = (s) => Boolean(EFFECT_INPUTS[s.type]);
export { inputsOf };

export const stripEnd = (s) => s.start + s.length;
const overlaps = (a, b) => a.channel === b.channel && a.start < stripEnd(b) && b.start < stripEnd(a);

/** A strip's own frame at a timeline frame: for movies and scenes, the frame to show. */
export const stripFrame = (s, frame) => (s.v === 2 ? contentFrame(s, frame) + (s.skip ?? 0) : Math.floor((frame - s.start) * (s.speed ?? 1) + (s.offset ?? 0) + 1e-9));

/** The strips showing at a frame, bottom channel first. */
export function stripsAt(seq, frame) {
  return seq.strips.filter((s) => !s.mute && frame >= s.start && frame < stripEnd(s)).sort((a, b) => a.channel - b.channel);
}

/** A free channel at or above `channel` for this span. */
function freeChannel(seq, strip, channel) {
  const limit = strip.v === 2 ? MAX_CHANNEL : seq.channels ?? 8;
  for (let c = channel; c <= limit; c++) {
    if (!seq.strips.some((o) => o !== strip && overlaps({ ...strip, channel: c }, o))) return c;
  }
  return null;
}

export function addStrip(seq, strip) {
  const channel = freeChannel(seq, strip, strip.channel);
  if (channel == null) throw new Error('No free channel at this time');
  strip.channel = channel;
  seq.channels = Math.max(seq.channels ?? 8, channel);
  seq.strips.push(strip);
  return strip;
}

/** Moves a strip. Two strips never overlap on a channel: it goes up to the next free one. Returns false when none is free. */
export function moveStrip(seq, strip, start, channel = strip.channel) {
  const next = { ...strip, start: Math.round(start), channel: Math.max(1, Math.round(channel)) };
  const free = freeChannel(seq, next, next.channel);
  if (free == null) return false;
  strip.start = next.start;
  strip.channel = free;
  seq.channels = Math.max(seq.channels ?? 8, free);
  return true;
}

/** Cuts in two at a frame. The right half continues where the left stops, so the picture does not change. Returns it. */
export function cutStrip(seq, strip, frame) {
  if (frame <= strip.start || frame >= stripEnd(strip)) return null;
  const right = { ...structuredClone(strip), id: newId('st'), start: frame, length: stripEnd(strip) - frame, offset: (strip.offset ?? 0) + (frame - strip.start) * (strip.speed ?? 1), fadeIn: 0 };
  if (strip.v === 2) { right.animOffset = (strip.animOffset ?? 0) + frame - strip.start; shiftRetime(right, frame - strip.start); }
  strip.fadeOut = 0;
  strip.length = frame - strip.start;
  seq.strips.push(right);
  return right;
}

/**
 * Puts strips into one that holds them, in their place. Transitions come along with the strips they join; a transition between one that goes and
 * one that stays is refused. Returns the new strip, or null.
 */
export function makeMeta(seq, ids) {
  const chosen = new Set(ids);
  // An effect may sit on an effect, so this goes on until nothing more joins.
  for (let n = -1; n !== chosen.size;) {
    n = chosen.size;
    for (const s of seq.strips) {
      const inputs = inputsOf(s);
      if (!inputs.length) continue;
      if (chosen.has(s.id)) for (const id of inputs) chosen.add(id);
      else if (inputs.every((id) => chosen.has(id))) chosen.add(s.id);
    }
  }
  if (seq.strips.some((s) => { const inputs = inputsOf(s); return inputs.some((id) => chosen.has(id)) && !inputs.every((id) => chosen.has(id)); })) return null;
  const inside = seq.strips.filter((s) => chosen.has(s.id));
  if (!inside.length) return null;
  const start = Math.min(...inside.map((s) => s.start));
  const make = seq.strips.some((s) => s.v === 2) ? newStrip : createStrip;
  const meta = make('META', { name: 'Meta', start, length: Math.max(...inside.map(stripEnd)) - start, channel: Math.min(...inside.map((s) => s.channel)), origin: start, strips: inside, channels: seq.channels ?? 8 });
  seq.strips = seq.strips.filter((s) => !chosen.has(s.id));
  addStrip(seq, meta);
  return meta;
}

/** The strips of a meta strip put back on the timeline where they show now. Returns them. */
export function separateMeta(seq, meta) {
  seq.strips = seq.strips.filter((s) => s !== meta);
  const shift = meta.start - (meta.origin ?? 0) - (meta.offset ?? 0);
  const out = [...meta.strips].sort((a, b) => a.channel - b.channel);
  for (const s of out) {
    s.start += shift;
    // Above what has taken its place meanwhile; with every channel full there, one more is made.
    try { addStrip(seq, s); } catch { seq.channels = (seq.channels ?? 8) + 1; s.channel = seq.channels; seq.strips.push(s); }
  }
  return out;
}

/** The time inside a meta strip at a frame of the sequence that holds it. */
export const metaFrame = (meta, frame) => stripFrame(meta, frame) + (meta.origin ?? 0);

/** Every strip that shows at a frame, those inside meta strips as well, as [strip, its own frame]. */
export function showingAt(seq, frame) {
  return stripsAt(seq, frame).flatMap((s) => (s.type === 'META' ? showingAt(s, metaFrame(s, frame)) : [[s, stripFrame(s, frame)]]));
}

/** The last frame anything is on. */
export const sequenceEnd = (seq) => seq.strips.reduce((m, s) => Math.max(m, stripEnd(s)), 1) - 1;

/** From this frame on, a multicam strip looks at another channel: it is cut there. Returns the strip that now holds the choice, or null. */
export function switchCamera(seq, strip, frame, source) {
  if (strip?.type !== 'MULTICAM' || frame < strip.start || frame >= stripEnd(strip)) return null;
  const part = cutStrip(seq, strip, frame) ?? strip;
  part.source = source;
  return part;
}

/** A transition between two strips: it covers the time they share and sits above both. Returns the strip, or null if they do not overlap in time. */
export function addTransition(seq, a, b, type = 'CROSS') {
  const start = Math.max(a.start, b.start);
  const end = Math.min(stripEnd(a), stripEnd(b));
  if (end <= start) return null;
  const make = a.v === 2 || b.v === 2 || !isTransition({ type }) ? newStrip : createStrip;
  const strip = make(type, { name: TYPE_NAMES[type] ?? type[0] + type.slice(1).toLowerCase(), start, length: end - start, channel: Math.max(a.channel, b.channel) + 1, a: a.id, b: b.id });
  return addStrip(seq, strip);
}
/** An effect on one strip, as long as it. */
export const addEffect = (seq, input, type, init = {}) => addStrip(seq, newStrip(type, { start: input.start, length: input.length, channel: input.channel + 1, a: input.id, ...init }));

/** How far along a transition is, 0…1 across its length. */
export const transitionFactor = (s, frame) => (s.length <= 1 ? 1 : Math.max(0, Math.min(1, (frame - s.start) / (s.length - 1))));

const clamp255 = (x) => (x < 0 ? 0 : x > 255 ? 255 : x);

/** Puts a source picture on the canvas with its place, size, opacity and blending. */
function overlay(out, width, height, source, strip, opacityScale = 1) {
  const { rgba, width: sw, height: sh } = source;
  const scale = strip.scale ?? 1;
  const opacity = (strip.opacity ?? 1) * opacityScale;
  const blend = BLENDS[strip.blend] ?? BLENDS.ALPHA;
  const turn = ((strip.rotation ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const [cl, cr, ct, cb] = strip.crop ?? [0, 0, 0, 0];
  // Centred, fitted to the height of the canvas unless it is the same size; x and y are fractions of the canvas.
  const fit = Math.min(width / sw, height / sh) * scale;
  const [dw, dh] = [sw * fit, sh * fit];
  const ox = (width - dw) / 2 + (strip.x ?? 0) * width;
  const oy = (height - dh) / 2 - (strip.y ?? 0) * height;
  const [mx, my] = [ox + dw / 2, oy + dh / 2];
  // How far the picture reaches once it is turned.
  const [rx, ry] = [(Math.abs(dw * cos) + Math.abs(dh * sin)) / 2, (Math.abs(dw * sin) + Math.abs(dh * cos)) / 2];
  const [x0, x1] = [Math.max(0, Math.floor(mx - rx)), Math.min(width, Math.ceil(mx + rx))];
  const [y0, y1] = [Math.max(0, Math.floor(my - ry)), Math.min(height, Math.ceil(my + ry))];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      // Counter-clockwise on the screen, as rotation is everywhere else.
      const [px, py] = [x + 0.5 - mx, y + 0.5 - my];
      let [u, v] = [(px * cos - py * sin) / dw + 0.5, (px * sin + py * cos) / dh + 0.5];
      if (turn && (u < 0 || v < 0 || u > 1 || v > 1)) continue;
      if (u < cl || u > 1 - cr || v < ct || v > 1 - cb) continue;
      if (strip.flipX) u = 1 - u;
      if (strip.flipY) v = 1 - v;
      const [sx, sy] = [Math.max(0, Math.min(sw - 1, Math.floor(u * sw))), Math.max(0, Math.min(sh - 1, Math.floor(v * sh)))];
      const si = (sy * sw + sx) * 4;
      const a = (rgba[si + 3] / 255) * opacity;
      if (a <= 0) continue;
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) out[i + c] = blend(out[i + c], rgba[si + c], a);
      out[i + 3] = clamp255(out[i + 3] + rgba[si + 3] * opacity);
    }
  }
}

/** When a wipe's edge passes a pixel, 0…1 of the way. */
function wipePlace(s, width, height) {
  const angle = ((s.angle ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const reach = Math.abs(width * cos) + Math.abs(height * sin);
  const along = (x, y) => ((x + 0.5 - width / 2) * cos - (y + 0.5 - height / 2) * sin) / reach;
  if (s.wipe === 'DOUBLE') return (x, y) => Math.abs(along(x, y)) * 2;
  if (s.wipe === 'IRIS') return (x, y) => Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) / (Math.hypot(width, height) / 2);
  if (s.wipe === 'CLOCK') return (x, y) => { const a = (angle + Math.PI / 2 - Math.atan2(height / 2 - y - 0.5, x + 0.5 - width / 2)) / (2 * Math.PI); return ((a % 1) + 1) % 1; };
  return (x, y) => along(x, y) + 0.5;
}

/** A wipe made the older way, over `out`, which holds the first picture. */
export function oldWipeShare(out, over, s, f, width, height) {
  const place = wipePlace(s, width, height);
  const soft = Math.max(0, s.soft ?? 0);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    const d = f * (1 + soft) - place(x, y);
    const k = (soft > 0 ? Math.max(0, Math.min(1, d / soft)) : Number(d > 0)) * (over[i + 3] / 255);
    if (k) { for (let c = 0; c < 3; c++) out[i + c] += (over[i + c] - out[i + c]) * k; out[i + 3] += (255 - out[i + 3]) * k; }
  }
}

function solid(width, height, color) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const [r, g, b] = color.map((c) => Math.round(c * 255));
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255; }
  return { width, height, rgba };
}

/**
 * One finished frame: Uint8ClampedArray RGBA of width × height, black where nothing is. `provider(strip, ownFrame, width, height)`
 * returns a picture { width, height, rgba } for IMAGE, TEXT, SCENE and MOVIE strips, or null while it has none yet.
 */
export function compositeFrame(seq, frame, width, height, provider = () => null, clear = false, options = {}) {
  if (isNewSequence(seq)) return compositeStrips(seq, frame, width, height, provider, clear, options);
  const out = new Uint8ClampedArray(width * height * 4);
  // `clear`: see-through where nothing is, for what a meta strip holds.
  if (!clear) for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const showing = stripsAt(seq, frame);
  const inTransition = new Set();
  for (const s of showing) if (isTransition(s)) { inTransition.add(s.a); inTransition.add(s.b); }
  /** What the channel a multicam strip looks at shows by itself. One multicam does not look at another: that could go round in circles. */
  const cameraOf = (s) => ({ width, height, rgba: compositeFrame({ strips: seq.strips.filter((x) => x.channel === (s.source ?? 1) && x.type !== 'MULTICAM' && !isTransition(x)) }, frame, width, height, provider, true) });
  const pictureOf = (s) => {
    const p = s.type === 'COLOR' ? solid(width, height, s.color) : s.type === 'META' ? { width, height, rgba: compositeFrame(s, metaFrame(s, frame), width, height, provider, true) } : s.type === 'MULTICAM' ? cameraOf(s) : provider(s, stripFrame(s, frame), width, height);
    return p && s.modifiers?.length ? applyStripModifiers(p, s) : p;
  };
  for (const s of showing) {
    if (s.type === 'SOUND' || inTransition.has(s.id)) continue;
    if (s.type === 'ADJUSTMENT') {
      // Its modifiers work on everything below it.
      const k = (s.opacity ?? 1) * fadeAt(s, frame);
      const changed = applyStripModifiers({ width, height, rgba: out }, s).rgba;
      if (changed !== out) for (let i = 0; i < out.length; i++) if (i % 4 !== 3) out[i] += (changed[i] - out[i]) * k;
      continue;
    }
    if (isTransition(s)) {
      const [a, b] = [seq.strips.find((x) => x.id === s.a), seq.strips.find((x) => x.id === s.b)];
      if (!a || !b) continue;
      const f = transitionFactor(s, frame);
      const [pa, pb] = [pictureOf(a), pictureOf(b)];
      if (pa) overlay(out, width, height, pa, a);
      if (!pb) continue;
      if (s.type === 'CROSS') overlay(out, width, height, pb, b, f);
      else if (s.type === 'GAMMA_CROSS') {
        // Mixed as light rather than as numbers, so the middle is not darker than either end.
        const layer = out.slice();
        overlay(layer, width, height, pb, b);
        for (let i = 0; i < out.length; i++) if (i % 4 !== 3) out[i] = Math.sqrt(out[i] ** 2 * (1 - f) + layer[i] ** 2 * f);
      }
      else {
        const layer = new Uint8ClampedArray(width * height * 4);
        overlay(layer, width, height, pb, { ...b, blend: 'ALPHA' });
        const place = wipePlace(s, width, height);
        const soft = Math.max(0, s.soft ?? 0);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            if (!layer[i + 3]) continue;
            // Where the edge is now, against where it passes this pixel; a soft edge is spread over that share of the way.
            const d = f * (1 + soft) - place(x, y);
            const k = soft > 0 ? Math.max(0, Math.min(1, d / soft)) : Number(d > 0);
            if (k) for (let c = 0; c < 3; c++) out[i + c] += (layer[i + c] - out[i + c]) * k;
          }
        }
      }
      continue;
    }
    const picture = pictureOf(s);
    if (picture) overlay(out, width, height, picture, s, fadeAt(s, frame));
  }
  // Laid over nothing, colours came out as dark as they are see-through.
  if (clear) for (let i = 0; i < out.length; i += 4) { const a = out[i + 3] / 255; if (a > 0 && a < 1) for (let c = 0; c < 3; c++) out[i + c] /= a; }
  return out;
}

/** Whether a sequence is put together the new way: it is as soon as one of its strips was made that way, or it uses what only that way has. */
export const isNewSequence = (seq) => Boolean(seq.lanes || (seq.colorSpace && seq.colorSpace !== 'sRGB')) || hasNew(seq.strips);
const hasNew = (strips) => strips.some((s) => s.v === 2 || (s.strips && hasNew(s.strips)));
