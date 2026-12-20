// Masks: shapes drawn over a picture, for keeping part of it.
//
// A mask is { id, name, layers: [layer…] }, the first layer lowest. A layer is { id, name, hide, lock, opacity, blend, invert,
// falloff, splines: [spline…], keys: [{ f, interp, shape: [numbers per spline] }…] }. A spline is { id, cyclic, points:
// [{ co, hl, hr, type, feather, feathers, sel }…], parent, ease, fill, featherOffset, aspect }. Places go from the upper left corner, 0…1 across and 0…1 down, so a mask fits
// a picture of any size; a feather is a share of the width, outwards when positive, inwards when negative.
// `feathers` are more places to shape the feather between a point and the next, [{ u, w, sel }…]: at u of the way the feather is w times
// what it would be there. `ease` eases the feather from point to point instead of going straight. A key with `sel` is picked for re-keying.
// `fill`: whether the curve is filled, an open one straight across its ends; without the field only a closed one is. `featherOffset` 'SMOOTH' makes the
// feather's edge a curve of its own through the points moved out, rather than 'EVEN', as far out everywhere. A layer's `holes`: a curve in another
// cuts a hole; `overlap` false: where a curve goes over itself is out again.
// A spline's parent { clip, track, plane, frame } moves it along with a track (or bends it with a plane track) since that frame; with `orig`, from that
// place of the track (or those four of the plane) instead, 0 to 1 over the picture. A point may have a parent of its own. A layer with `hideRender` is
// seen while editing, but does not count; without the field `hide` says both.
import { newId } from './doc.js';
import { everyPlane, everyTrack } from './trackobjects.js';
import { applyHomography, fitHomography } from './camsolve.js';

export const MASK_BLENDS = ['MERGE_ADD', 'MERGE_SUBTRACT', 'ADD', 'SUBTRACT', 'LIGHTEN', 'DARKEN', 'MULTIPLY', 'REPLACE', 'DIFFERENCE'];
export const MASK_FALLOFFS = ['LINEAR', 'SMOOTH', 'SPHERE', 'ROOT', 'SHARP', 'INVERSE_SQUARE'];
/** ALIGNED is one stick for both handles, alike in length; with ALIGNED_DOUBLESIDE each has a length of its own. */
export const MASK_HANDLES = ['AUTO', 'VECTOR', 'ALIGNED', 'ALIGNED_DOUBLESIDE', 'FREE'];
export const FEATHER_OFFSETS = ['EVEN', 'SMOOTH'];
export const MASK_KEY_INTERPS = ['LINEAR', 'SMOOTH', 'CONSTANT'];
const FALL = { LINEAR: (x) => x, SMOOTH: (x) => x * x * (3 - 2 * x), SPHERE: (x) => Math.sqrt(Math.max(0, 2 * x - x * x)), ROOT: (x) => Math.sqrt(x), SHARP: (x) => x * x, INVERSE_SQUARE: (x) => x * (2 - x) };
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const lerp2 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

const freeName = (list, stem) => { for (let i = 1; ; i++) { const name = i === 1 ? stem : `${stem}.${String(i - 1).padStart(3, '0')}`; if (!list.some((x) => x.name === name)) return name; } };
export const createMask = (doc, name = 'Mask') => { doc.masks ??= []; const mask = { id: newId('mask'), name: freeName(doc.masks, name), layers: [] }; doc.masks.push(mask); createMaskLayer(mask); return mask; };
export const createMaskLayer = (mask, name = 'Layer') => { const layer = { id: newId('mlay'), name: freeName(mask.layers, name), hide: false, lock: false, opacity: 1, blend: 'MERGE_ADD', invert: false, falloff: 'SMOOTH', splines: [], keys: [] }; mask.layers.push(layer); return layer; };
export const createMaskPoint = (co, type = 'AUTO') => ({ co: [...co], hl: [...co], hr: [...co], type, feather: 0, sel: false });

/**
 * Puts automatic and vector handles where they belong, and keeps aligned ones in line. `moved` is the handle just pulled. Lengths are measured as
 * on the picture the curve was drawn over: `aspect` of the spline is its width over its height. At an end the missing side mirrors the other.
 */
export function fixMaskHandles(spline, moved = null) {
  const { points, cyclic, aspect = 1 } = spline;
  const n = points.length;
  const away = (from, to) => [(to[0] - from[0]) * aspect, to[1] - from[1]];
  const from = (p, [x, y]) => [p.co[0] + x / aspect, p.co[1] + y];
  const mirrored = (p, q) => [2 * p.co[0] - q[0], 2 * p.co[1] - q[1]];
  points.forEach((p, i) => {
    let prev = n > 1 && (i || cyclic) ? points[(i - 1 + n) % n].co : null;
    let next = n > 1 && (i < n - 1 || cyclic) ? points[(i + 1) % n].co : null;
    if (p.type === 'VECTOR' || p.type === 'AUTO') {
      if (!prev && !next) return;
      prev ??= mirrored(p, next);
      next ??= mirrored(p, prev);
      if (p.type === 'VECTOR') { p.hl = lerp2(p.co, prev, 1 / 3); p.hr = lerp2(p.co, next, 1 / 3); return; }
      const [a, b] = [away(prev, p.co), away(p.co, next)];
      const [la, lb] = [Math.hypot(...a), Math.hypot(...b)];
      const d = [a[0] / (la || 1) + b[0] / (lb || 1), a[1] / (la || 1) + b[1] / (lb || 1)];
      const l = Math.hypot(...d) * 2.5614;
      if (l < 1e-9) return; // Straight back again: there is no way between the two.
      p.hl = from(p, [(-d[0] / l) * la, (-d[1] / l) * la]);
      p.hr = from(p, [(d[0] / l) * lb, (d[1] / l) * lb]);
    } else if (moved?.point === p) {
      const [pulled, other] = moved.side === 'hl' ? ['hl', 'hr'] : ['hr', 'hl'];
      if (p.type === 'ALIGNED') p[other] = mirrored(p, p[pulled]); else if (p.type === 'ALIGNED_DOUBLESIDE') alignHandle(p, pulled, other, aspect);
    }
  });
  return spline;
}
/** Turns one handle of a point into line with the other, as long as it is. */
export function alignHandle(p, pulled, other, aspect = 1) {
  const d = [(p.co[0] - p[pulled][0]) * aspect, p.co[1] - p[pulled][1]];
  const size = Math.hypot(...d);
  if (size < 1e-9) return;
  const keep = Math.hypot((p[other][0] - p.co[0]) * aspect, p[other][1] - p.co[1]);
  p[other] = [p.co[0] + ((d[0] / size) * keep) / aspect, p.co[1] + (d[1] / size) * keep];
}

/** A spline through places, with one kind of handle. */
export function createMaskSpline(layer, places, { cyclic = false, type = 'AUTO', aspect = 1 } = {}) {
  const spline = fixMaskHandles({ id: newId('msp'), cyclic, fill: true, ...(aspect !== 1 ? { aspect } : {}), points: places.map((p) => createMaskPoint(p, type)), parent: null });
  layer.splines.push(spline);
  for (const key of layer.keys) key.shape.push(flatten(spline));
  return spline;
}
/** A circle round a place; `aspect` is the picture's width over its height, so that it is round on screen. */
export function addMaskCircle(layer, [x, y], radius, aspect = 1) {
  return createMaskSpline(layer, [[x, y - radius * aspect], [x + radius, y], [x, y + radius * aspect], [x - radius, y]], { cyclic: true, aspect });
}
export const addMaskSquare = (layer, [x, y], radius, aspect = 1) => createMaskSpline(layer, [[x - radius, y - radius * aspect], [x + radius, y - radius * aspect], [x + radius, y + radius * aspect], [x - radius, y + radius * aspect]], { cyclic: true, type: 'VECTOR', aspect });

// ─────────────── the shape over time

/** A spline's numbers as a key keeps them: seven a point. */
export const flatten = (spline) => spline.points.flatMap((p) => [...p.co, ...p.hl, ...p.hr, p.feather ?? 0]);
export const unflatten = (spline, flat) => ({ ...spline, points: spline.points.map((p, i) => { const o = i * 7; return { ...p, co: [flat[o], flat[o + 1]], hl: [flat[o + 2], flat[o + 3]], hr: [flat[o + 4], flat[o + 5]], feather: flat[o + 6] }; }) });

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
    for (const p of [a, b]) if (p.type === 'AUTO' || p.type === 'ALIGNED') p.type = 'ALIGNED_DOUBLESIDE';
    const type = a.type === 'VECTOR' && b.type === 'VECTOR' ? 'VECTOR' : 'ALIGNED_DOUBLESIDE';
    for (const p of [a, b]) if (p.type === 'VECTOR' && type !== 'VECTOR') p.type = 'FREE';
    const [f0, f1] = [a.feather ?? 0, b.feather ?? 0];
    const added = { co: c.co, hl: c.hl, hr: c.hr, type, feather: maskFeatherAt(spline, a, b, t), sel: false };
    if (a.feathers?.length) {
      // Each keeps the width it has now, as a share of what its new stretch would have there.
      const width = (f) => f.w * plainFeather(spline, f0, f1, f.u);
      const over = (w, base, old) => (Math.abs(base) > 1e-9 ? w / base : old);
      const before = a.feathers.filter((f) => f.u < t).map((f) => ({ ...f, u: f.u / t, w: over(width(f), plainFeather(spline, f0, added.feather, f.u / t), f.w) }));
      const after = a.feathers.filter((f) => f.u > t).map((f) => { const u = (f.u - t) / (1 - t); return { ...f, u, w: over(width(f), plainFeather(spline, added.feather, f1, u), f.w) }; });
      if (before.length) a.feathers = before; else delete a.feathers;
      if (after.length) added.feathers = after;
    }
    points.splice(segment + 1, 0, added);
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
/** Adds a point beside the others of a spline, before number `at`, at one place in every key. */
export function placeMaskPoint(layer, spline, at, place, type = 'AUTO') {
  const point = createMaskPoint(place, type);
  const s = layer.splines.indexOf(spline);
  for (const key of layer.keys ?? []) key.shape[s] = [...key.shape[s].slice(0, at * 7), ...place, ...place, ...place, 0, ...key.shape[s].slice(at * 7)];
  spline.points.splice(at, 0, point);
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

/** How the parent of a spline, or of one of its points, moves it at a frame of the scene: a function of places, or null for no movement. `clips` are the document's. */
export function maskParentAt(spline, frame, clips, point = null) {
  const parent = point?.parent ?? spline.parent;
  const clip = parent && (clips ?? []).find((c) => c.id === parent.clip);
  if (!clip?.width || !clip.height) return null;
  const now = Math.round(frame) - (clip.start ?? 1);
  if (parent.plane) {
    const plane = everyPlane(clip).find((p) => p.id === parent.plane);
    const share = (p) => [p[0] / clip.width, p[1] / clip.height];
    const [a, b] = [parent.orig ?? plane?.corners?.[parent.frame]?.map(share), plane?.corners && heldAt(plane.corners, now)?.map(share)];
    if (!a || !b) return null;
    const H = fitHomography(a, b);
    return H ? (p) => applyHomography(H, p) : null;
  }
  const track = everyTrack(clip).find((t) => t.id === parent.track);
  const [a, b] = [parent.orig?.map((v, k) => v * [clip.width, clip.height][k]) ?? track?.points[parent.frame], track && heldAt(track.points, now)];
  if (!a || !b) return null;
  const [dx, dy] = [(b[0] - a[0]) / clip.width, (b[1] - a[1]) / clip.height];
  return (p) => [p[0] + dx, p[1] + dy];
}
/** What a track or a plane has at a frame: what it had last, or first of all, where it has nothing; a mask does not jump back when its track ends. */
function heldAt(places, frame) {
  if (places[frame]) return places[frame];
  let [before, first] = [null, null];
  for (const f of Object.keys(places).map(Number)) { if (f <= frame && (before == null || f > before)) before = f; if (first == null || f < first) first = f; }
  return places[before ?? first] ?? null;
}
/** Keeps a spline, or only some of its points, where it is seen at a frame when its parent changes: what the parent moved becomes its own place, in every key. */
export function bakeMaskParent(layer, spline, frame, clips, some = null) {
  const moves = parentMoves(spline, frame, clips)?.map((move, i) => (!some || some.includes(spline.points[i]) ? move : null));
  if (!moves?.some(Boolean)) return;
  const at = layer.splines.indexOf(spline);
  for (const key of layer.keys ?? []) key.shape[at] = flatten(moveSpline(unflatten(spline, key.shape[at]), moves));
  const there = moveSpline(spline, moves).points;
  spline.points.forEach((p, i) => { const { co, hl, hr } = there[i]; Object.assign(p, { co, hl, hr }); });
}
/** How each point of a spline is moved, or null when none is. */
function parentMoves(spline, frame, clips) {
  if (!spline.points.some((p) => p.parent)) { const move = spline.parent && maskParentAt(spline, frame, clips); return move ? spline.points.map(() => move) : null; }
  return spline.points.map((p) => maskParentAt(spline, frame, clips, p));
}
const moveSpline = (spline, moves) => (moves ? { ...spline, points: spline.points.map((p, i) => (moves[i] ? { ...p, co: moves[i](p.co), hl: moves[i](p.hl), hr: moves[i](p.hr) } : { ...p })) } : spline);
/** A layer's splines as they are seen at a frame: shape keys, then parents. Where points go their own ways or a plane bends them, the handles that follow them are put right. */
export const maskSplinesAt = (layer, frame, clips) => maskShapeAt(layer, frame).map((s) => {
  const seen = moveSpline(s, parentMoves(s, frame, clips));
  return seen !== s && (s.points.some((p) => p.parent) || (s.parent?.plane && s.aspect != null)) ? fixMaskHandles(seen) : seen;
});
/** Gives the picked points of a spline a parent, or none, and leaves the others theirs. */
export function setMaskParent(spline, picked, parent) {
  if (picked.length === spline.points.length) { for (const p of spline.points) delete p.parent; spline.parent = parent; return; }
  for (const p of spline.points) { const own = picked.includes(p) ? parent : p.parent ?? spline.parent; if (own) p.parent = { ...own }; else delete p.parent; }
  spline.parent = null;
}
/** The other way: where a place seen at a frame is, before the parent of the spline, or of one of its points, moves it. */
export function maskPlaceBeforeParent(spline, frame, clips, place, point = null) {
  const move = maskParentAt(spline, frame, clips, point);
  if (!move) return place;
  const square = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const back = fitHomography(square.map(move), square);
  return back ? applyHomography(back, place) : place;
}

// ─────────────── feathers

/** The feather part of the way from one point to the next, by those two alone. */
export const plainFeather = (spline, from, to, t) => lerp(from, to, spline.ease ? FALL.SMOOTH(t) : t);
/** The feather at t between point `a` and the next, `b`, shaped by the feather points between them. */
export function maskFeatherAt(spline, a, b, t) {
  const plain = plainFeather(spline, a.feather ?? 0, b.feather ?? 0, t);
  if (!a.feathers?.length) return plain;
  let [u0, w0, u1, w1] = [0, 1, 1, 1];
  for (const f of a.feathers) { if (f.u <= t) { if (f.u >= u0) [u0, w0] = [f.u, f.w]; } else if (f.u < u1 || u1 === 1) [u1, w1] = [f.u, f.w]; }
  return plain * plainFeather(spline, w0, w1, u1 > u0 ? (t - u0) / (u1 - u0) : 0);
}
/** Adds a feather point where the feather already is, so that nothing changes yet. Returns it. */
export function addMaskFeather(spline, segment, t) {
  const [a, b] = [spline.points[segment], spline.points[(segment + 1) % spline.points.length]];
  const plain = plainFeather(spline, a.feather ?? 0, b.feather ?? 0, t);
  const feather = { u: t, w: Math.abs(plain) > 1e-9 ? maskFeatherAt(spline, a, b, t) / plain : 1, sel: true };
  a.feathers = [...(a.feathers ?? []), feather].sort((x, y) => x.u - y.u);
  return feather;
}

// ─────────────── drawing

export const bezierAt = (p0, p1, p2, p3, t) => { const m = 1 - t; const [a, b, c, d] = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t]; return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]]; };
/** The curve as a line of [x, y, feather, segment, t] in pixels; `width` and `height` scale it. A closed curve ends where it began. */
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
    // Feather points are corners of the feather: the line has one at each.
    const stops = Array.from({ length: n + 1 }, (_, k) => k / n);
    for (const f of a.feathers ?? []) if (!stops.includes(f.u)) stops.push(f.u);
    if (stops.length > n + 1) stops.sort((x, y) => x - y);
    for (const t of i ? stops.slice(1) : stops) out.push([...bezierAt(p0, p1, p2, p3, t), maskFeatherAt(spline, a, b, t) * width, i, t]);
  }
  if (!count && points.length) out.push([...at(points[0].co), (points[0].feather ?? 0) * width, 0, 0]);
  return out;
}
/** Where the feather ends, along the curve: [{ p: [x, y], segment, t }…] in pixels. Out of a closed curve, and to the same side of an open one. */
export function maskFeatherLine(spline, width, height, step = 3) {
  if (spline.featherOffset === 'SMOOTH' && spline.points.length > 1) return secondCurve(spline, width, height).map(([, p, segment, t]) => ({ p, segment, t }));
  const line = maskPolyline(spline, width, height, step);
  const side = spline.cyclic && line.reduce((s, u, k) => { const v = line[(k + 1) % line.length]; return s + u[0] * v[1] - v[0] * u[1]; }, 0) < 0 ? -1 : 1;
  return line.map(([x, y, f, segment, t], i) => {
    const [a, b] = [line[i ? i - 1 : spline.cyclic ? line.length - 2 : 0] ?? line[0], line[i < line.length - 1 ? i + 1 : spline.cyclic ? 1 : i] ?? line[i]];
    const size = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { p: [x + ((b[1] - a[1]) / size) * f * side, y - ((b[0] - a[0]) / size) * f * side], segment, t };
  });
}

/** How much of each pixel a closed line covers, exactly: each edge adds the area to its right, and a sum along the row gathers it. Where it goes
 * over itself counts too, unless `overlap` is false: then twice is out again. */
export function fillCoverage(lines, width, height, overlap = true) {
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
  for (let y = 0; y < height; y++) { let s = 0; for (let x = 0; x < width; x++) { s += sums[y * W + x]; const v = overlap ? Math.abs(s) : Math.abs(s - 2 * Math.round(s / 2)); out[y * width + x] = v > 1 ? 1 : v < 1e-6 ? 0 : v; } }
  return out;
}

/** A feather's edge beside a line: pairs of [from, to]. A corner's is in the middle of its turn, as far out as the feather. */
function offsetCurve(line, closed) {
  const side = closed && line.reduce((s, u, k) => { const v = line[(k + 1) % line.length]; return s + u[0] * v[1] - v[0] * u[1]; }, 0) < 0 ? -1 : 1;
  const pts = line.filter((p, i) => !i || Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) > 1e-9);
  const way = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [((b[1] - a[1]) / l) * side, ((a[0] - b[0]) / l) * side]; };
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const [before, after] = [i ? pts[i - 1] : closed ? pts[n - 2] : null, i < n - 1 ? pts[i + 1] : closed ? pts[1] : null];
    const [a, b] = [before ? way(before, p) : way(p, after), after ? way(p, after) : way(before, p)];
    const at = (u) => { const l = Math.hypot(...u) || 1; return [p, [p[0] + (u[0] / l) * p[2], p[1] + (u[1] / l) * p[2]]]; };
    out.push(at([a[0] + b[0], a[1] + b[1]]));
  }
  return out;
}
/** The feather's edge as a curve of its own: each point moved out by its feather, with handles that grow or shrink as the way to the next point does. */
export function secondCurve(spline, width, height) {
  const scaled = (p) => [p[0] * width, p[1] * height];
  const pts = spline.points.map((p) => ({ co: scaled(p.co), hl: scaled(p.hl), hr: scaled(p.hr), reach: (p.feather ?? 0) * width, feathers: p.feathers, feather: p.feather ?? 0 }));
  const n = pts.length;
  const side = spline.cyclic && maskPolyline(spline, width, height).reduce((s, u, k, line) => { const v = line[(k + 1) % line.length]; return s + u[0] * v[1] - v[0] * u[1]; }, 0) < 0 ? -1 : 1;
  const moved = pts.map((p, i) => {
    const away = (q) => Math.hypot(q[0] - p.co[0], q[1] - p.co[1]);
    const from = away(p.hl) > 1e-6 ? p.hl : i || spline.cyclic ? pts[(i + n - 1) % n].co : null;
    const [x, y] = from ? [p.co[0] - from[0], p.co[1] - from[1]] : away(p.hr) > 1e-6 ? [p.hr[0] - p.co[0], p.hr[1] - p.co[1]] : [pts[1].co[0] - p.co[0], pts[1].co[1] - p.co[1]];
    const l = Math.hypot(x, y) || 1;
    return [p.co[0] + (y / l) * side * p.reach, p.co[1] - (x / l) * side * p.reach];
  });
  const out = [];
  for (let i = 0; i < (spline.cyclic ? n : n - 1); i++) {
    const j = (i + 1) % n;
    const [a, b, from, to] = [pts[i], pts[j], moved[i], moved[j]];
    const base = Math.hypot(a.co[0] - b.co[0], a.co[1] - b.co[1]);
    const grow = base > 1e-9 ? Math.hypot(from[0] - to[0], from[1] - to[1]) / base : 1;
    const [h1, h2] = [[0, 1].map((k) => from[k] + (a.hr[k] - a.co[k]) * grow), [0, 1].map((k) => to[k] + (b.hl[k] - b.co[k]) * grow)];
    const steps = clamp(Math.ceil((base + Math.hypot(from[0] - to[0], from[1] - to[1])) / 4), 8, 200);
    const stops = Array.from({ length: steps + 1 }, (_, k) => k / steps);
    for (const f of a.feathers ?? []) if (!stops.includes(f.u)) stops.push(f.u);
    stops.sort((x, y) => x - y);
    for (const t of out.length ? stops.slice(1) : stops) {
      const p = bezierAt(a.co, a.hr, b.hl, b.co, t);
      const q = bezierAt(from, h1, h2, to, t);
      // Feather points make it wider or narrower on the way.
      const plain = a.feathers?.length ? plainFeather(spline, a.feather, b.feather, t) : 0;
      const w = plain > 1e-9 ? maskFeatherAt(spline, a, b, t) / plain : 1;
      out.push([p, [p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w], i, t]);
    }
  }
  return out;
}
/** Goes over the pixels between a line and its edge; `put(pixel, value)` gets 1 at the line and 0 at the edge. */
function fillStrip(pairs, width, height, put) {
  const triangle = (a, b, c, va, vb, vc) => {
    const d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(d) < 1e-9) return;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) - 0.5)), Math.min(width - 1, Math.ceil(Math.max(a[0], b[0], c[0])))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) - 0.5)), Math.min(height - 1, Math.ceil(Math.max(a[1], b[1], c[1])))];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const [px, py] = [x + 0.5 - a[0], y + 0.5 - a[1]];
      const u = (px * (c[1] - a[1]) - (c[0] - a[0]) * py) / d;
      const v = ((b[0] - a[0]) * py - px * (b[1] - a[1])) / d;
      if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9) put(y * width + x, va + (vb - va) * u + (vc - va) * v);
    }
  };
  // A pixel further in is full as well: those the line passes through would be half covered otherwise.
  const inward = (p, q) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); const k = l > 1e-9 ? Math.min(1, l) / l : 0; return [p[0] - (q[0] - p[0]) * k, p[1] - (q[1] - p[1]) * k]; };
  for (let i = 0; i + 1 < pairs.length; i++) { const [[p, q], [r, s]] = [pairs[i], pairs[i + 1]]; triangle(p, r, s, 1, 1, 0); triangle(p, s, q, 1, 0, 0); const [a, b] = [inward(p, q), inward(r, s)]; triangle(a, b, r, 1, 1, 1); triangle(a, r, p, 1, 1, 1); }
}

function rasterizeSpline(spline, width, height, falloff, overlap = true) {
  const line = maskPolyline(spline, width, height);
  const closed = Boolean(spline.cyclic);
  const filled = spline.points.length > 1 && (spline.fill ?? closed);
  const out = filled ? fillCoverage([line], width, height, overlap) : new Float32Array(width * height);
  const reach = line.reduce((m, p) => Math.max(m, Math.abs(p[2])), 0);
  if (reach < 1e-6) return out;
  const fall = FALL[falloff] ?? FALL.SMOOTH;
  const smooth = spline.featherOffset === 'SMOOTH' && spline.points.length > 1;
  if ((smooth || filled) && line.every((p) => p[2] >= 0)) {
    // Out of the curve, from its line to the feather's: full at the one, nothing at the other.
    const edge = smooth ? secondCurve(spline, width, height) : offsetCurve(line, closed);
    const add = (strip) => fillStrip(strip, width, height, (o, v) => { const x = fall(v); if (x > out[o]) out[o] = x; });
    add(edge);
    if (!filled) {
      // A line that is not filled fades to both sides, and round its ends.
      add(edge.map(([p, q]) => [p, [2 * p[0] - q[0], 2 * p[1] - q[1]]]));
      if (!closed) for (const [[p, q], turn] of [[edge[0], -1], [edge.at(-1), 1]]) add(Array.from({ length: 17 }, (_, i) => { const a = (turn * Math.PI * i) / 16; const [x, y] = [q[0] - p[0], q[1] - p[1]]; return [p, [p[0] + x * Math.cos(a) - y * Math.sin(a), p[1] + x * Math.sin(a) + y * Math.cos(a)]]; }));
    }
    return out;
  }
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
    if (layer.hideRender ?? layer.hide) continue;
    const value = new Float32Array(width * height);
    for (const s of maskSplinesAt(layer, frame, clips)) {
      const one = rasterizeSpline(feather ? s : { ...s, points: s.points.map((p) => ({ ...p, feather: 0, feathers: null })) }, width, height, layer.falloff, layer.overlap ?? true);
      // With holes, a curve inside another, or over it, takes away what both cover.
      for (let i = 0; i < value.length; i++) if (layer.holes) value[i] = Math.abs(value[i] - one[i]); else if (one[i] > value[i]) value[i] = one[i];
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
