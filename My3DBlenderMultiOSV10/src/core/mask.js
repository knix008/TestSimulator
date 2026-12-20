// Masks: shapes drawn over a picture, for keeping part of it.
//
// A mask is { id, name, layers: [layer…] }, the first layer lowest. A layer is { id, name, hide, lock, opacity, blend, invert,
// falloff, splines: [spline…], keys: [{ f, interp, shape: [numbers per spline] }…] }. A spline is { id, cyclic, points:
// [{ co, hl, hr, type, feather, sel }…], parent }. Places go from the upper left corner, 0…1 across and 0…1 down, so a mask fits
// a picture of any size; a feather is a share of the width, outwards when positive, inwards when negative.
// A spline's parent { clip, track, plane, frame } moves it along with a track (or bends it with a plane track) since that frame.
import { newId } from './doc.js';
import { applyHomography, fitHomography } from './camsolve.js';

export const MASK_BLENDS = ['MERGE_ADD', 'MERGE_SUBTRACT', 'ADD', 'SUBTRACT', 'LIGHTEN', 'DARKEN', 'MULTIPLY', 'REPLACE', 'DIFFERENCE'];
export const MASK_FALLOFFS = ['LINEAR', 'SMOOTH', 'SPHERE', 'ROOT', 'SHARP', 'INVERSE_SQUARE'];
export const MASK_HANDLES = ['AUTO', 'VECTOR', 'ALIGNED', 'FREE'];
export const MASK_KEY_INTERPS = ['LINEAR', 'SMOOTH', 'CONSTANT'];
const FALL = { LINEAR: (x) => x, SMOOTH: (x) => x * x * (3 - 2 * x), SPHERE: (x) => Math.sqrt(Math.max(0, 2 * x - x * x)), ROOT: (x) => Math.sqrt(x), SHARP: (x) => x * x, INVERSE_SQUARE: (x) => x * (2 - x) };
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const lerp2 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

const freeName = (list, stem) => { for (let i = 1; ; i++) { const name = i === 1 ? stem : `${stem}.${String(i - 1).padStart(3, '0')}`; if (!list.some((x) => x.name === name)) return name; } };
export const createMask = (doc, name = 'Mask') => { doc.masks ??= []; const mask = { id: newId('mask'), name: freeName(doc.masks, name), layers: [] }; doc.masks.push(mask); createMaskLayer(mask); return mask; };
export const createMaskLayer = (mask, name = 'Layer') => { const layer = { id: newId('mlay'), name: freeName(mask.layers, name), hide: false, lock: false, opacity: 1, blend: 'MERGE_ADD', invert: false, falloff: 'SMOOTH', splines: [], keys: [] }; mask.layers.push(layer); return layer; };
export const createMaskPoint = (co, type = 'AUTO') => ({ co: [...co], hl: [...co], hr: [...co], type, feather: 0, sel: false });

/** Puts automatic and vector handles where they belong, and keeps aligned ones in line. `moved` is the handle just pulled. */
export function fixMaskHandles(spline, moved = null) {
  const { points, cyclic } = spline;
  const n = points.length;
  points.forEach((p, i) => {
    const prev = i || cyclic ? points[(i - 1 + n) % n] : null;
    const next = i < n - 1 || cyclic ? points[(i + 1) % n] : null;
    if (p.type === 'VECTOR') {
      p.hl = prev && prev !== p ? lerp2(p.co, prev.co, 1 / 3) : [...p.co];
      p.hr = next && next !== p ? lerp2(p.co, next.co, 1 / 3) : [...p.co];
    } else if (p.type === 'AUTO') {
      const [a, b] = [prev ?? p, next ?? p];
      const d = [b.co[0] - a.co[0], b.co[1] - a.co[1]];
      const size = Math.hypot(...d) || 1;
      const reach = (o) => Math.hypot(o.co[0] - p.co[0], o.co[1] - p.co[1]) / 2.5614;
      p.hl = [p.co[0] - (d[0] / size) * reach(a), p.co[1] - (d[1] / size) * reach(a)];
      p.hr = [p.co[0] + (d[0] / size) * reach(b), p.co[1] + (d[1] / size) * reach(b)];
    } else if (p.type === 'ALIGNED' && moved?.point === p) {
      const [from, to] = moved.side === 'hl' ? ['hl', 'hr'] : ['hr', 'hl'];
      const d = [p.co[0] - p[from][0], p.co[1] - p[from][1]];
      const size = Math.hypot(...d);
      if (size > 1e-9) { const keep = Math.hypot(p[to][0] - p.co[0], p[to][1] - p.co[1]); p[to] = [p.co[0] + (d[0] / size) * keep, p.co[1] + (d[1] / size) * keep]; }
    }
  });
  return spline;
}

/** A spline through places, with one kind of handle. */
export function createMaskSpline(layer, places, { cyclic = false, type = 'AUTO' } = {}) {
  const spline = fixMaskHandles({ id: newId('msp'), cyclic, points: places.map((p) => createMaskPoint(p, type)), parent: null });
  layer.splines.push(spline);
  for (const key of layer.keys) key.shape.push(flatten(spline));
  return spline;
}
/** A circle round a place; `aspect` is the picture's width over its height, so that it is round on screen. */
export function addMaskCircle(layer, [x, y], radius, aspect = 1) {
  const spline = createMaskSpline(layer, [[x, y - radius * aspect], [x + radius, y], [x, y + radius * aspect], [x - radius, y]], { cyclic: true, type: 'ALIGNED' });
  const k = 0.5522847498 * radius;
  [[-k, 0], [0, -k * aspect], [k, 0], [0, k * aspect]].forEach(([dx, dy], i) => { const p = spline.points[i]; p.hl = [p.co[0] + dx, p.co[1] + dy]; p.hr = [p.co[0] - dx, p.co[1] - dy]; });
  for (const key of layer.keys) key.shape[key.shape.length - 1] = flatten(spline);
  return spline;
}
export const addMaskSquare = (layer, [x, y], radius, aspect = 1) => createMaskSpline(layer, [[x - radius, y - radius * aspect], [x + radius, y - radius * aspect], [x + radius, y + radius * aspect], [x - radius, y + radius * aspect]], { cyclic: true, type: 'VECTOR' });

// ─────────────── the shape over time

const flatten = (spline) => spline.points.flatMap((p) => [...p.co, ...p.hl, ...p.hr, p.feather ?? 0]);
const unflatten = (spline, flat) => ({ ...spline, points: spline.points.map((p, i) => { const o = i * 7; return { ...p, co: [flat[o], flat[o + 1]], hl: [flat[o + 2], flat[o + 3]], hr: [flat[o + 4], flat[o + 5]], feather: flat[o + 6] }; }) });

/** The layer's splines as they are at a frame: blended between its shape keys, held outside them. */
export function maskShapeAt(layer, frame) {
  const keys = layer.keys ?? [];
  if (!keys.length) return layer.splines;
  let i = keys.findIndex((k) => k.f > frame);
  if (i < 0) i = keys.length;
  const [a, b] = [keys[Math.max(0, i - 1)], keys[Math.min(keys.length - 1, i)]];
  let t = b.f > a.f ? clamp((frame - a.f) / (b.f - a.f)) : 0;
  if (a.interp === 'CONSTANT') t = 0; else if (a.interp === 'SMOOTH') t = FALL.SMOOTH(t);
  return layer.splines.map((s, n) => {
    const [x, y] = [a.shape[n], b.shape[n]];
    if (x?.length !== s.points.length * 7 || y?.length !== x.length) return s;
    return unflatten(s, x.map((v, k) => lerp(v, y[k], t)));
  });
}
/** Keeps the layer's shape, as it is stored now, at a frame. */
export function insertMaskKey(layer, frame, interp = null) {
  layer.keys ??= [];
  const old = layer.keys.find((k) => k.f === frame);
  const before = [...layer.keys].reverse().find((k) => k.f <= frame);
  const key = { f: frame, interp: interp ?? old?.interp ?? before?.interp ?? 'LINEAR', shape: layer.splines.map(flatten) };
  layer.keys = [...layer.keys.filter((k) => k.f !== frame), key].sort((a, b) => a.f - b.f);
  return key;
}
export const deleteMaskKey = (layer, frame) => { const n = layer.keys?.length ?? 0; layer.keys = (layer.keys ?? []).filter((k) => k.f !== frame); return layer.keys.length < n; };
/**
 * Changes a layer's shape at a frame. The edit starts from the shape seen there; a layer with shape keys gets one at that frame.
 * `edit(splines)` changes points in place, but neither adds nor removes any.
 */
export function editMaskShape(layer, frame, edit) {
  poseMaskLayer(layer, frame);
  edit(layer.splines);
  if (layer.keys?.length) insertMaskKey(layer, frame);
}
/** Makes the stored shape the one seen at a frame. */
export function poseMaskLayer(layer, frame) {
  if (layer.keys?.length) layer.splines.forEach((s, i) => { s.points = maskShapeAt(layer, frame)[i].points; });
}

// ─────────────── adding and taking away points, in every key alike

/** Cuts a Bézier at t: the five places around the cut, and the handles of its ends. */
function cut(p0, p1, p2, p3, t) {
  const [a, b, c] = [lerp2(p0, p1, t), lerp2(p1, p2, t), lerp2(p2, p3, t)];
  const [d, e] = [lerp2(a, b, t), lerp2(b, c, t)];
  return { left: a, hl: d, co: lerp2(d, e, t), hr: e, right: c };
}
/** Adds a point on the curve between point `segment` and the next, without changing its shape. Returns its place in the list. */
export function insertMaskPoint(layer, spline, segment, t) {
  const n = spline.points.length;
  const next = (segment + 1) % n;
  const insert = (points) => {
    const [a, b] = [points[segment], points[next]];
    const c = cut(a.co, a.hr, b.hl, b.co, t);
    a.hr = c.left;
    b.hl = c.right;
    // An automatic handle would move away again: the shape is to stay.
    for (const p of [a, b]) if (p.type === 'AUTO') p.type = 'ALIGNED';
    const type = a.type === 'VECTOR' && b.type === 'VECTOR' ? 'VECTOR' : 'ALIGNED';
    for (const p of [a, b]) if (p.type === 'VECTOR' && type !== 'VECTOR') p.type = 'FREE';
    points.splice(segment + 1, 0, { co: c.co, hl: c.hl, hr: c.hr, type, feather: lerp(a.feather ?? 0, b.feather ?? 0, t), sel: false });
  };
  const at = layer.splines.indexOf(spline);
  for (const key of layer.keys ?? []) { const posed = unflatten({ ...spline, points: spline.points.map((p) => ({ ...p })) }, key.shape[at]); insert(posed.points); key.shape[at] = flatten(posed); }
  insert(spline.points);
  return segment + 1;
}
/** Adds a point at either end of an open spline. */
export function extendMaskSpline(layer, spline, place, { atStart = false, type = 'AUTO' } = {}) {
  const point = createMaskPoint(place, type);
  const at = layer.splines.indexOf(spline);
  const flat = [...place, ...place, ...place, 0];
  for (const key of layer.keys ?? []) key.shape[at] = atStart ? [...flat, ...key.shape[at]] : [...key.shape[at], ...flat];
  if (atStart) spline.points.unshift(point); else spline.points.push(point);
  fixMaskHandles(spline);
  return point;
}
/** Takes away the points for which `gone(point, spline)` holds; splines left without points go too. Returns how many went. */
export function deleteMaskPoints(layer, gone) {
  let count = 0;
  for (let i = layer.splines.length - 1; i >= 0; i--) {
    const s = layer.splines[i];
    const keep = s.points.map((p) => !gone(p, s));
    count += keep.filter((k) => !k).length;
    if (keep.every(Boolean)) continue;
    s.points = s.points.filter((_, n) => keep[n]);
    for (const key of layer.keys ?? []) key.shape[i] = key.shape[i].filter((_, n) => keep[Math.floor(n / 7)]);
    if (!s.points.length) { layer.splines.splice(i, 1); for (const key of layer.keys ?? []) key.shape.splice(i, 1); } else fixMaskHandles(s);
  }
  return count;
}

// ─────────────── following tracks

/** How a spline's parent moves it at a frame of the scene: a function of places, or null for no movement. `clips` are the document's. */
export function maskParentAt(spline, frame, clips) {
  const { parent } = spline;
  const clip = parent && (clips ?? []).find((c) => c.id === parent.clip);
  if (!clip?.width || !clip.height) return null;
  const now = Math.round(frame) - (clip.start ?? 1);
  if (parent.plane) {
    const plane = (clip.planes ?? []).find((p) => p.id === parent.plane);
    const [a, b] = [plane?.corners?.[parent.frame], plane?.corners?.[now]];
    if (!a || !b) return null;
    const H = fitHomography(a.map(([x, y]) => [x / clip.width, y / clip.height]), b.map(([x, y]) => [x / clip.width, y / clip.height]));
    return H ? (p) => applyHomography(H, p) : null;
  }
  const track = clip.tracks.find((t) => t.id === parent.track);
  const [a, b] = [track?.points[parent.frame], track && nearestPoint(track, now)];
  if (!a || !b) return null;
  const [dx, dy] = [(b[0] - a[0]) / clip.width, (b[1] - a[1]) / clip.height];
  return (p) => [p[0] + dx, p[1] + dy];
}
/** A track's place at a frame, or at the nearest frame it has one: a mask does not jump back when its track ends. */
function nearestPoint(track, frame) {
  if (track.points[frame]) return track.points[frame];
  let best = null;
  for (const f of Object.keys(track.points)) if (best == null || Math.abs(f - frame) < Math.abs(best - frame)) best = f;
  return track.points[best] ?? null;
}
/** Keeps a spline where it is seen at a frame when its parent changes: what the parent moved becomes the spline's own place, in every key. */
export function bakeMaskParent(layer, spline, frame, clips) {
  const move = maskParentAt(spline, frame, clips);
  if (!move) return;
  const at = layer.splines.indexOf(spline);
  for (const key of layer.keys ?? []) key.shape[at] = flatten(moveSpline(unflatten(spline, key.shape[at]), move));
  spline.points = moveSpline(spline, move).points;
}
const moveSpline = (spline, move) => (move ? { ...spline, points: spline.points.map((p) => ({ ...p, co: move(p.co), hl: move(p.hl), hr: move(p.hr) })) } : spline);
/** A layer's splines as they are seen at a frame: shape keys, then parents. */
export const maskSplinesAt = (layer, frame, clips) => maskShapeAt(layer, frame).map((s) => moveSpline(s, maskParentAt(s, frame, clips)));
/** The other way: where a place seen at a frame is, before the spline's parent moves it. */
export function maskPlaceBeforeParent(spline, frame, clips, place) {
  const move = maskParentAt(spline, frame, clips);
  if (!move) return place;
  const square = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const back = fitHomography(square.map(move), square);
  return back ? applyHomography(back, place) : place;
}

// ─────────────── drawing

const bezierAt = (p0, p1, p2, p3, t) => { const m = 1 - t; const [a, b, c, d] = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t]; return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]]; };
/** The curve as a line of [x, y, feather] in pixels; `width` and `height` scale it. A closed curve ends where it began. */
export function maskPolyline(spline, width = 1, height = 1, step = 3) {
  const { points, cyclic } = spline;
  const at = (p) => [p[0] * width, p[1] * height];
  const out = [];
  const count = cyclic ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const [a, b] = [points[i], points[(i + 1) % points.length]];
    const [p0, p1, p2, p3] = [at(a.co), at(a.hr), at(b.hl), at(b.co)];
    const length = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
    const n = clamp(Math.ceil(length / step), 2, 200);
    const [fa, fb] = [(a.feather ?? 0) * width, (b.feather ?? 0) * width];
    for (let k = i ? 1 : 0; k <= n; k++) { const t = k / n; out.push([...bezierAt(p0, p1, p2, p3, t), lerp(fa, fb, t)]); }
  }
  if (!count && points.length) out.push([...at(points[0].co), (points[0].feather ?? 0) * width]);
  return out;
}

/** How much of each pixel a closed line covers, exactly: each edge adds the area to its right, and a sum along the row gathers it. */
export function fillCoverage(lines, width, height) {
  const W = width + 2;
  const sums = new Float32Array(W * height);
  const edge = (x0, y0, x1, y1) => {
    if (y0 === y1) return;
    const dir = y0 < y1 ? 1 : -1;
    if (dir < 0) [x0, y0, x1, y1] = [x1, y1, x0, y0];
    if (y1 <= 0 || y0 >= height) return;
    const slope = (x1 - x0) / (y1 - y0);
    let x = y0 < 0 ? x0 - y0 * slope : x0;
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(height, Math.ceil(y1)); y++) {
      const dy = Math.min(y + 1, y1) - Math.max(y, y0);
      const then = x + slope * dy;
      const d = dy * dir;
      const row = y * W;
      const [a, b] = [clamp(Math.min(x, then), 0, width), clamp(Math.max(x, then), 0, width)];
      const i = Math.floor(a);
      const j = Math.ceil(b);
      if (j <= i + 1) {
        const mid = (a + b) / 2 - i;
        sums[row + i] += d * (1 - mid);
        sums[row + i + 1] += d * mid;
      } else {
        const s = 1 / (b - a);
        const f0 = a - i;
        const a0 = 0.5 * s * (1 - f0) * (1 - f0);
        const f1 = b - j + 1;
        const am = 0.5 * s * f1 * f1;
        sums[row + i] += d * a0;
        if (j === i + 2) sums[row + i + 1] += d * (1 - a0 - am);
        else {
          const a1 = s * (1.5 - f0);
          sums[row + i + 1] += d * (a1 - a0);
          for (let k = i + 2; k < j - 1; k++) sums[row + k] += d * s;
          sums[row + j - 1] += d * (1 - (a1 + (j - i - 3) * s) - am);
        }
        sums[row + j] += d * am;
      }
      x = then;
    }
  };
  // Edges are cut where they leave the picture's sides, so that clamping them there changes nothing.
  const cutAt = (x0, y0, x1, y1, x) => ((x0 < x) !== (x1 < x) && x0 !== x1 ? y0 + ((x - x0) / (x1 - x0)) * (y1 - y0) : null);
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const [a, b] = [line[i], line[(i + 1) % line.length]];
      const stops = [0, width].map((x) => [x, cutAt(a[0], a[1], b[0], b[1], x)]).filter(([, y]) => y != null);
      if (a[0] > b[0]) stops.reverse();
      let from = a;
      for (const to of [...stops, b]) { edge(from[0], from[1], to[0], to[1]); from = to; }
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) { let s = 0; for (let x = 0; x < width; x++) { s += sums[y * W + x]; const v = Math.abs(s); out[y * width + x] = v > 1 ? 1 : v < 1e-6 ? 0 : v; } }
  return out;
}

function rasterizeSpline(spline, width, height, falloff) {
  const line = maskPolyline(spline, width, height);
  const out = spline.cyclic && spline.points.length > 1 ? fillCoverage([line], width, height) : new Float32Array(width * height);
  const reach = line.reduce((m, p) => Math.max(m, Math.abs(p[2])), 0);
  if (reach < 1e-6) return out;
  const fall = FALL[falloff] ?? FALL.SMOOTH;
  const solid = out.slice();
  // Each piece of the line fades the pixels around it: outside up from nothing, inside down from full.
  for (let i = 0; i + 1 < Math.max(2, line.length); i++) {
    const a = line[i];
    const b = line[i + 1] ?? a;
    const r = Math.max(Math.abs(a[2]), Math.abs(b[2]));
    if (r < 1e-6) continue;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const size = dx * dx + dy * dy;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(a[0], b[0]) - r)), Math.min(width - 1, Math.ceil(Math.max(a[0], b[0]) + r))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(a[1], b[1]) - r)), Math.min(height - 1, Math.ceil(Math.max(a[1], b[1]) + r))];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const [px, py] = [x + 0.5 - a[0], y + 0.5 - a[1]];
      const t = size > 0 ? clamp((px * dx + py * dy) / size) : 0;
      const w = lerp(a[2], b[2], t);
      const d = Math.hypot(px - dx * t, py - dy * t);
      const o = y * width + x;
      if (w > 0) { if (d < w) { const v = fall(1 - d / w); if (v > out[o]) out[o] = v; } } else if (w < 0 && d < -w && solid[o] > 0) { const v = fall(d / -w) * solid[o]; if (v < out[o]) out[o] = v; }
    }
  }
  return out;
}

const BLEND = {
  MERGE_ADD: (a, b) => a + b * (1 - a), MERGE_SUBTRACT: (a, b) => a * (1 - b), ADD: (a, b) => a + b, SUBTRACT: (a, b) => a - b, LIGHTEN: Math.max, DARKEN: Math.min, MULTIPLY: (a, b) => a * b, REPLACE: (a, b) => b, DIFFERENCE: (a, b) => Math.abs(a - b),
};
/**
 * The mask as numbers from 0 (out) to 1 (in), one a pixel, top row first: { width, height, data: Float32Array }. `frame` is the
 * scene's. `context.clips` (the document's clips) lets splines follow their tracks; `context.feather` false leaves feathers out.
 */
export function rasterizeMask(mask, width, height, frame = 0, { clips = null, feather = true } = {}) {
  const data = new Float32Array(width * height);
  for (const layer of mask?.layers ?? []) {
    if (layer.hide) continue;
    const value = new Float32Array(width * height);
    for (const s of maskSplinesAt(layer, frame, clips)) {
      const one = rasterizeSpline(feather ? s : { ...s, points: s.points.map((p) => ({ ...p, feather: 0 })) }, width, height, layer.falloff);
      for (let i = 0; i < value.length; i++) if (one[i] > value[i]) value[i] = one[i];
    }
    const mix = BLEND[layer.blend] ?? BLEND.MERGE_ADD;
    const k = layer.opacity ?? 1;
    for (let i = 0; i < data.length; i++) { const a = data[i]; data[i] = clamp(a + (mix(a, layer.invert ? 1 - value[i] : value[i]) - a) * k); }
  }
  return { width, height, data };
}

/** The nearest place on a layer's splines to a point, in pixels of a picture `width` × `height`: { spline, segment, t, distance }. */
export function nearestOnMask(splines, place, width, height) {
  let best = null;
  splines.forEach((spline, index) => {
    const n = spline.cyclic ? spline.points.length : spline.points.length - 1;
    for (let segment = 0; segment < n; segment++) {
      const [a, b] = [spline.points[segment], spline.points[(segment + 1) % spline.points.length]];
      const away = (t) => { const p = bezierAt(a.co, a.hr, b.hl, b.co, t); return Math.hypot((p[0] - place[0]) * width, (p[1] - place[1]) * height); };
      let [t, distance] = [0, Infinity];
      for (let k = 0; k <= 32; k++) { const d = away(k / 32); if (d < distance) [t, distance] = [k / 32, d]; }
      for (let size = 1 / 32; size > 1e-5; size /= 2) for (const s of [t - size, t + size]) { const c = clamp(s); const d = away(c); if (d < distance) [t, distance] = [c, d]; }
      if (!best || distance < best.distance) best = { index, segment, t, distance };
    }
  });
  return best;
}
