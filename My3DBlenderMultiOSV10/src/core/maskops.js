// The operators of masks: drawing and bending curves, choosing points, copies, layers, shape keys and parents. What they do to a layer
// happens in the shape seen at the document's frame; a layer with shape keys gets one there.
//
// Places given to operators under their well-known names (`location`, `offset`) are in the mask's square: 1 is the picture's longer side,
// the middle of the picture is (0.5, 0.5), and up is up. Boxes, circles and loops are in the pixels of the editor, from its lower left
// corner; with no editor (ctx.clipView) a pixel of the picture stands for each.
import { activeMaskLayer, clipById, clipFrameAt, maskById, selectedTracks } from './clipops.js';
import { newId } from './doc.js';
import { gestureArea } from './gestures.js';
import { MASK_HANDLES, addMaskCircle, addMaskFeather, addMaskSquare, alignHandle, bakeMaskParent, bezierAt, createMask, createMaskLayer, createMaskSpline, deleteMaskKey, deleteMaskPoints, editMaskShape, fixMaskHandles, flatten, insertMaskKey, insertMaskPoint, maskFeatherLine, maskPlaceBeforeParent, maskShapeAt, maskSplinesAt, nearestOnMask, placeMaskPoint, plainFeather, poseMaskLayer, setMaskParent, unflatten } from './mask.js';
import { bool, choice, given, num } from './opprops.js';
import { everyPlane, everyTrack } from './trackobjects.js';
import { markerAt } from './tracktools.js';

const NEAR = { curve: 9, point: 19, linked: 100 }; // Pixels of the editor within which something is hit.
export const SELECT_MODES = ['SET', 'ADD', 'SUB'];

/** The picture a mask is drawn over: the clip being worked on, or the render. */
export const maskPicture = (doc) => { const clip = clipById(doc); return clip?.width && clip.height ? [clip.width, clip.height] : [doc.render.width, doc.render.height]; };
const aspectOf = (doc) => { const [w, h] = maskPicture(doc); return w / h; };
/** A curve from before it knew the shape of the picture it is on learns it, for its handles. */
export const knowPicture = (doc, spline) => { if (spline.aspect == null && Math.abs(aspectOf(doc) - 1) > 1e-9) spline.aspect = aspectOf(doc); return spline; };
/** From the mask's square to our places, and back. */
export const fromMaskSquare = ([w, h], [x, y]) => { const m = Math.max(w, h); return [((x - 0.5) * m) / w + 0.5, 0.5 - ((y - 0.5) * m) / h]; };
export const toMaskSquare = ([w, h], [u, v]) => { const m = Math.max(w, h); return [((u - 0.5) * w) / m + 0.5, 0.5 - ((v - 0.5) * h) / m]; };
const bySquare = ([w, h], [x, y]) => { const m = Math.max(w, h); return [(x * m) / w, (-y * m) / h]; };

export const pointsOf = (layer) => layer.splines.flatMap((s) => s.points);
export const editableLayers = (mask) => (mask?.layers ?? []).filter((l) => !l.hide && !l.lock);
export const deselectMask = (mask) => { for (const l of editableLayers(mask)) for (const p of pointsOf(l)) { p.sel = false; for (const f of p.feathers ?? []) f.sel = false; } };
const picked = (spline) => spline.points.some((p) => p.sel);
/** Keys the shape at the frame when the layer has keys, after something was added to it. */
const settle = (layer, frame) => { if (layer.keys?.length) editMaskShape(layer, frame, () => {}); };
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Finds what is under a place: how far things are is measured as the editor shows them. Places are ours, 0 to 1 over the picture. */
export function maskFinder(ctx, mask) {
  const [w, h] = maskPicture(ctx.doc);
  const show = ctx.clipView?.()?.toRegion ?? (([x, y]) => [x, h - y]);
  const at = (p) => show([p[0] * w, p[1] * h]);
  const splines = editableLayers(mask).flatMap((layer) => maskSplinesAt(layer, ctx.doc.frame, ctx.doc.clips).map((seen, i) => ({ layer, spline: layer.splines[i], seen })));
  const nearest = (place, reach, list) => {
    const to = at(place);
    let best = null;
    for (const [p, what] of list) { const d = apart(at(p), to); if (d <= reach && (!best || d < best.d)) best = { d, ...what }; }
    return best;
  };
  const featherLine = (s) => maskFeatherLine(s.seen, w, h).map(({ p, segment, t }) => [[p[0] / w, p[1] / h], { ...s, segment, t }]);
  return {
    at, splines,
    point: (place, reach = NEAR.point) => nearest(place, reach, splines.flatMap((s) => s.seen.points.map((p, i) => [p.co, { ...s, i, point: s.spline.points[i] }]))),
    feather: (place, reach = NEAR.curve) => nearest(place, reach, splines.flatMap(featherLine)),
    /** The feather points: { layer, spline, i, f, point }, where `point` is the feather's own. */
    featherPoint: (place, reach = NEAR.point) => nearest(place, reach, splines.flatMap((s) => { if (!s.spline.points.some((p) => p.feathers)) return []; const line = featherLine(s); return s.spline.points.flatMap((p, i) => (p.feathers ?? []).map((point, f) => [line.filter(([, q]) => q.segment === i).reduce((a, b) => (Math.abs(b[1].t - point.u) < Math.abs(a[1].t - point.u) ? b : a))[0], { ...s, i, f, point }])); })),
    curve(place, reach = NEAR.curve) {
      const hit = nearestOnMask(splines.map((s) => s.seen), place, w, h);
      if (!hit) return null;
      const s = splines[hit.index];
      const [a, b] = [s.seen.points[hit.segment], s.seen.points[(hit.segment + 1) % s.seen.points.length]];
      return apart(at(bezierAt(a.co, a.hr, b.hl, b.co, hit.t)), at(place)) <= reach ? { ...s, segment: hit.segment, t: hit.t } : null;
    },
  };
}

/** Adds a point where `place` is: on a curve that passes there, going on from the one chosen point, or as the beginning of a curve. */
export function addMaskVertex(ctx, mask, place) {
  const { doc } = ctx;
  let layer = activeMaskLayer(mask);
  if (!layer) { layer = createMaskLayer(mask); mask.active = layer.id; }
  if (layer.hide || layer.lock) return null;
  const find = maskFinder(ctx, mask);
  const chosen = pointsOf(layer).filter((p) => p.sel);
  const from = chosen.length === 1 ? layer.splines.find((s) => s.points.includes(chosen[0])) : null;
  const at = from ? from.points.indexOf(chosen[0]) : -1;
  const last = from ? from.points.length - 1 : -1;
  if (from && !from.cyclic && last >= 1 && (at === 0 || at === last)) {
    // Back on the other end: the curve is closed.
    const end = find.splines.find((s) => s.spline === from).seen.points[at ? 0 : last];
    if (apart(find.at(end.co), find.at(place)) < 10) { poseMaskLayer(layer, doc.frame); from.cyclic = true; fixMaskHandles(knowPicture(doc, from)); settle(layer, doc.frame); return { layer, spline: from, i: at, closed: true }; }
  }
  const on = find.curve(place);
  deselectMask(mask);
  if (on) {
    poseMaskLayer(on.layer, doc.frame);
    const i = insertMaskPoint(on.layer, on.spline, on.segment, on.t);
    on.spline.points[i].sel = true;
    mask.active = on.layer.id;
    return { layer: on.layer, spline: on.spline, i };
  }
  if (!from) {
    const spline = createMaskSpline(layer, [place], { aspect: aspectOf(doc) });
    spline.points[0].sel = true;
    return { layer, spline, i: 0 };
  }
  const kind = chosen[0].type;
  poseMaskLayer(layer, doc.frame);
  const i = !from.cyclic && at === 0 && last > 0 ? 0 : at + 1;
  placeMaskPoint(layer, knowPicture(doc, from), i, maskPlaceBeforeParent(from, doc.frame, doc.clips, place), kind);
  settle(layer, doc.frame);
  from.points[i].sel = true;
  return { layer, spline: from, i };
}
/** Adds a point on the line where a feather ends. */
export function addFeatherVertex(ctx, mask, place) {
  const hit = maskFinder(ctx, mask).feather(place);
  if (!hit || hit.spline.points.length < 2) return null;
  poseMaskLayer(hit.layer, ctx.doc.frame);
  deselectMask(mask);
  const feather = addMaskFeather(hit.spline, hit.segment, hit.t);
  mask.active = hit.layer.id;
  return { layer: hit.layer, spline: hit.spline, i: hit.segment, f: hit.spline.points[hit.segment].feathers.indexOf(feather) };
}

/** Moves a handle of a point; the other one follows as the point's kind asks. */
export function pullMaskHandle(spline, point, side, [dx, dy]) {
  if (point.type === 'AUTO') point.type = 'ALIGNED_DOUBLESIDE'; // A handle pulled by hand no longer finds its own place.
  if (point.type === 'VECTOR') point.type = 'FREE';
  point[side] = [point[side][0] + dx, point[side][1] + dy];
  fixMaskHandles(spline, { point, side });
}
/** Bends a curve so that it passes through `to` at `t` between point `segment` and the next, by the handle of the nearer end. */
export function bendMaskCurve(spline, segment, t, to) {
  const [a, b] = [spline.points[segment], spline.points[(segment + 1) % spline.points.length]];
  const u = Math.max(0.02, Math.min(0.98, t));
  const v = 1 - u;
  const [k0, k1, k2, k3] = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
  const near = u <= 0.5;
  const want = [0, 1].map((k) => (to[k] - k0 * a.co[k] - (near ? k2 * b.hl[k] : k1 * a.hr[k]) - k3 * b.co[k]) / (near ? k1 : k2));
  const [point, side] = near ? [a, 'hr'] : [b, 'hl'];
  pullMaskHandle(spline, point, side, [want[0] - point[side][0], want[1] - point[side][1]]);
}

/** Turns a curve round: its points the other way, and its feather to the other side of it. */
export function turnMaskSpline(layer, spline) {
  const n = spline.points.length;
  const turned = (points) => points.map((_, i) => {
    const { feathers: _own, ...p } = points[n - 1 - i];
    const before = spline.cyclic || i < n - 1 ? points[(2 * n - 2 - i) % n].feathers : null; // The stretch that now follows this point came before it.
    return { ...p, hl: p.hr, hr: p.hl, feather: spline.cyclic ? -(p.feather ?? 0) : p.feather ?? 0, ...(before?.length ? { feathers: before.map((f) => ({ ...f, u: 1 - f.u })).reverse() } : {}) };
  });
  const at = layer.splines.indexOf(spline);
  for (const key of layer.keys ?? []) key.shape[at] = flatten({ points: turned(unflatten(spline, key.shape[at]).points) });
  spline.points = turned(spline.points);
}
/** Lays a point's handles along the curve as automatic ones would lie, both as long as they are on average; `aspect` is the picture's width over its height. */
function straightenHandles(spline, i, aspect) {
  const { points, cyclic } = spline;
  const n = points.length;
  const p = points[i];
  const [a, b] = [i || cyclic ? points[(i - 1 + n) % n] : null, i < n - 1 || cyclic ? points[(i + 1) % n] : null];
  const unit = (from, to) => { if (!from || !to) return [0, 0]; const d = [(to.co[0] - from.co[0]) * aspect, to.co[1] - from.co[1]]; const l = Math.hypot(...d) || 1; return [d[0] / l, d[1] / l]; };
  const [u, v] = [unit(a, p), unit(p, b)];
  const d = [u[0] + v[0], u[1] + v[1]];
  const l = Math.hypot(...d);
  if (l < 1e-9) return;
  const length = (q) => Math.hypot((q[0] - p.co[0]) * aspect, q[1] - p.co[1]);
  const long = (length(p.hl) + length(p.hr)) / 2;
  p.hl = [p.co[0] - (d[0] / l / aspect) * long, p.co[1] - (d[1] / l) * long];
  p.hr = [p.co[0] + (d[0] / l / aspect) * long, p.co[1] + (d[1] / l) * long];
}

/** Copies the chosen points and what is between them into curves of their own, and chooses those instead. */
function duplicatePicked(layer) {
  const added = [];
  for (const [at, spline] of [...layer.splines].entries()) {
    const { points } = spline;
    if (!picked(spline)) continue;
    const runs = [];
    if (points.every((p) => p.sel)) runs.push([0, points.length]);
    else for (let i = 0; i < points.length; i++) if (points[i].sel) { let j = i + 1; while (j < points.length && points[j].sel) j++; runs.push([i, j]); i = j; }
    for (const [i, j] of runs) {
      const copy = { ...structuredClone(spline), id: newId('msp'), cyclic: j - i === points.length && spline.cyclic, points: structuredClone(points.slice(i, j)) };
      if (!copy.cyclic) delete copy.points.at(-1).feathers;
      added.push([copy, (layer.keys ?? []).map((k) => k.shape[at].slice(i * 7, j * 7))]);
    }
    for (const p of points) p.sel = false;
  }
  for (const [copy, shapes] of added) { layer.splines.push(copy); shapes.forEach((s, k) => layer.keys[k].shape.push(s)); }
  return added.length;
}

/** Works out the chosen points anew in the keys at `frames`, from the keys that are left; `which` are the numbers of a point it changes. */
export function rekeyMask(layer, frames, frame, which) {
  const gone = layer.keys.filter((k) => frames.has(k.f));
  const rest = { ...layer, keys: layer.keys.filter((k) => !frames.has(k.f)) };
  const now = maskShapeAt(layer, frame).map(flatten);
  for (const key of gone) {
    const shape = rest.keys.length ? maskShapeAt(rest, key.f).map(flatten) : now;
    layer.splines.forEach((s, at) => s.points.forEach((p, i) => { if (p.sel) for (const k of which) key.shape[at][i * 7 + k] = shape[at][i * 7 + k]; }));
  }
  return gone.length;
}

/** Adds the neighbours of chosen points, or drops chosen points beside ones that are not. */
function grow({ points, cyclic }, more) {
  const was = points.map((p) => Boolean(p.sel));
  const n = points.length;
  const beside = (i) => [i - 1, i + 1].filter((k) => cyclic || (k >= 0 && k < n)).map((k) => was[(k + n) % n]);
  points.forEach((p, i) => { if (more) { if (beside(i).some(Boolean)) p.sel = true; } else if (was[i] && beside(i).some((x) => !x)) p.sel = false; });
}

/** Moves a point, a handle or a feather by `offset` of the mask's square. A feather grows by what it goes up. */
function slideMask(ctx, { layer, spline, i, f, side }, offset) {
  const at = layer.splines.indexOf(spline);
  if (side === 'FEATHER') {
    if (f != null) {
      // Its width counts as a share of what the feather would be there.
      const point = spline.points[i].feathers[f];
      const plain = plainFeather(spline, spline.points[i].feather ?? 0, spline.points[(i + 1) % spline.points.length].feather ?? 0, point.u);
      if (Math.abs(plain) > 1e-9) point.w += offset[1] / plain;
    } else editMaskShape(layer, ctx.doc.frame, (splines) => { const p = splines[at].points[i]; p.feather = Math.max(-1, Math.min(1, (p.feather ?? 0) + offset[1])); });
    return;
  }
  const by = bySquare(maskPicture(ctx.doc), offset);
  const seen = maskSplinesAt(layer, ctx.doc.frame, ctx.doc.clips)[at].points[i];
  const key = { POINT: 'co', LEFT: 'hl', RIGHT: 'hr' }[side];
  const stored = (p) => maskPlaceBeforeParent(spline, ctx.doc.frame, ctx.doc.clips, p, spline.points[i]);
  const [from, to] = [stored(seen[key]), stored([seen[key][0] + by[0], seen[key][1] + by[1]])];
  const move = [to[0] - from[0], to[1] - from[1]];
  editMaskShape(layer, ctx.doc.frame, (splines) => {
    const s = knowPicture(ctx.doc, splines[at]);
    const p = s.points[i];
    if (side !== 'POINT') { pullMaskHandle(s, p, key, move); return; }
    for (const k of ['co', 'hl', 'hr']) p[k] = [p[k][0] + move[0], p[k][1] + move[1]];
    fixMaskHandles(s);
  });
}

const px = (name, def = 0) => given(name, def);
const WAIT = given('wait_for_input', true);
/** How a loop is drawn steadily: the line follows the pointer at a distance, and only part of the way at a time. */
export const steadyOf = (p) => (p.use_smooth_stroke ? { factor: p.smooth_stroke_factor, radius: p.smooth_stroke_radius } : null);
/** The ways to choose by an area, for tracks and masks alike: [kind, icon, settings, p => inside(x, y)]; no area asks for a gesture. Pixels, upward. */
export const AREAS = [
  ['BOX', 'tool-box', [px('xmin'), px('xmax'), px('ymin'), px('ymax'), WAIT], (p) => { const flat = gestureArea('BOX', p, 0); return flat && ((x, y) => flat.inside(x, -y)); }],
  ['CIRCLE', 'tool-circle', [given('x', null, 'int'), given('y', null, 'int'), px('radius', 25), WAIT], (p) => (p.x == null || p.y == null ? null : (x, y) => Math.hypot(x - p.x, y - p.y) <= p.radius)],
  ['LASSO', 'tool-lasso', [given('path', null, 'list'), given('use_smooth_stroke', false), given('smooth_stroke_factor', 0.75, 'number'), given('smooth_stroke_radius', 35)], (p) => { const loop = gestureArea('LASSO', p, 0); return loop && ((x, y) => loop.inside(x, -y)); }],
];

let kept = null; // Curves that were copied.

export function registerMaskOps(register) {
  const MASK = given('mask', null, 'string');
  const layersWith = (doc, p, need) => editableLayers(maskById(doc, p.mask)).filter((l) => !need || need(l));
  const chosen = (l) => l.splines.some(picked);
  const chosenAny = (l) => pointsOf(l).some((p) => p.sel || p.feathers?.some((f) => f.sel));
  const drawn = (l) => l.splines.length > 0;
  const anyMask = (ctx) => Boolean(maskById(ctx.doc));
  const having = (need) => (ctx) => layersWith(ctx.doc, {}, need).length > 0;
  const CHOOSE = { undo: false };
  /** An operator on every layer that can be edited and passes `need`. `exec(layer, p, ctx, mask)` returns false where it did nothing. */
  const each = (id, en, ko, icon, need, exec, props = [], more = {}) => register({ id, en, ko, icon, props: [MASK, ...props], poll: having(need), ...more,
    exec: (ctx, p) => { const mask = maskById(ctx.doc, p.mask); return layersWith(ctx.doc, p, need).map((l) => exec(l, p, ctx, mask) !== false).some(Boolean) ? undefined : 'CANCELLED'; } });
  const reshape = (layer, ctx, fn) => { let n = 0; editMaskShape(layer, ctx.doc.frame, (splines) => { for (const s of splines) { const hit = s.points.filter((p) => p.sel); if (!hit.length) continue; n += hit.length; knowPicture(ctx.doc, s); for (const p of hit) fn(p, s); fixMaskHandles(s); } }); return n > 0; };
  const LOCATION = given('location', null, 'vec2');
  const OFFSET = given('offset', null, 'vec2');
  const placeOf = (ctx, p) => {
    const size = maskPicture(ctx.doc);
    if (p.location) return fromMaskSquare(size, p.location);
    const at = ctx.clipView?.()?.pointer?.();
    return at ? [at[0] / size[0], at[1] / size[1]] : null;
  };
  const NAME = { name: 'name', en: 'Name', ko: '이름', type: 'string', def: '' };

  // ─────────────── masks and layers
  register({ id: 'mask.new', en: 'New Mask', ko: '새 마스크', icon: 'add', props: [NAME], exec: (ctx, p) => { const mask = createMask(ctx.doc, p.name || 'Mask'); mask.active = mask.layers[0].id; ctx.doc.activeMask = mask.id; } });
  register({ id: 'mask.remove', en: 'Delete Mask', ko: '마스크 삭제', icon: 'delete', props: [MASK], poll: anyMask, exec: (ctx, p) => { const mask = maskById(ctx.doc, p.mask); ctx.doc.masks = ctx.doc.masks.filter((m) => m !== mask); } });
  const layerNew = (stem) => (ctx, p) => { const mask = maskById(ctx.doc, p.mask); mask.active = createMaskLayer(mask, p.name || stem).id; };
  register({ id: 'mask.layer_add', en: 'Add Mask Layer', ko: '마스크 레이어 추가', icon: 'add', props: [MASK], poll: anyMask, exec: layerNew('Layer') });
  register({ id: 'mask.layer_new', en: 'New Mask Layer', ko: '새 마스크 레이어', icon: 'add', props: [MASK, NAME], poll: anyMask, exec: layerNew('MaskLayer') });
  const onLayer = (id, en, ko, icon, exec, props = []) => register({ id, en, ko, icon, props: [MASK, ...props], poll: (ctx) => Boolean(activeMaskLayer(maskById(ctx.doc))), exec: (ctx, p) => { const mask = maskById(ctx.doc, p.mask); const layer = activeMaskLayer(mask); return layer && exec(layer, p, mask) !== false ? undefined : 'CANCELLED'; } });
  onLayer('mask.layer_remove', 'Remove Mask Layer', '마스크 레이어 제거', 'remove', (layer, p, mask) => { mask.layers = mask.layers.filter((l) => l !== layer); mask.active = mask.layers.at(-1)?.id ?? null; });
  onLayer('mask.layer_move', 'Move Mask Layer', '마스크 레이어 이동', 'move4', (layer, p, mask) => { const i = mask.layers.indexOf(layer); const j = Math.max(0, Math.min(mask.layers.length - 1, i + (p.direction === 'UP' ? 1 : -1))); if (i === j) return false; mask.layers.splice(i, 1); mask.layers.splice(j, 0, layer); return true; }, [choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])]);
  register({ id: 'mask.hide_view_set', en: 'Hide Mask Layers', ko: '마스크 레이어 숨기기', icon: 'hide', props: [MASK, bool('unselected', 'Unselected', '선택 안 한 것')], poll: having(), exec: (ctx, p) => {
    const hit = layersWith(ctx.doc, p, (l) => chosen(l) !== p.unselected);
    for (const l of hit) { for (const q of pointsOf(l)) q.sel = false; l.hide = true; }
    return hit.length ? undefined : 'CANCELLED';
  } });
  register({ id: 'mask.hide_view_clear', en: 'Show Hidden Mask Layers', ko: '숨긴 마스크 레이어 표시', icon: 'show', props: [MASK, bool('select', 'Select', '선택', true)], poll: (ctx) => Boolean(maskById(ctx.doc)?.layers.some((l) => l.hide)), exec: (ctx, p) => {
    const hidden = maskById(ctx.doc, p.mask).layers.filter((l) => l.hide);
    for (const l of hidden) { l.hide = false; if (!l.lock) for (const q of pointsOf(l)) q.sel = p.select; }
    return hidden.length ? undefined : 'CANCELLED';
  } });

  // ─────────────── drawing
  const withMask = (ctx, id) => { let mask = maskById(ctx.doc, id); if (!mask) { mask = createMask(ctx.doc); mask.active = mask.layers[0].id; ctx.doc.activeMask = mask.id; } return mask; };
  const addAt = (add) => (ctx, p) => { const place = placeOf(ctx, p); return place && add(ctx, withMask(ctx, p.mask), place) ? undefined : 'CANCELLED'; };
  register({ id: 'mask.add_vertex', en: 'Add Mask Point', ko: '마스크 점 추가', icon: 'curve-draw', props: [MASK, LOCATION], exec: addAt(addMaskVertex) });
  register({ id: 'mask.add_feather_vertex', en: 'Add Feather Point', ko: '페더 점 추가', icon: 'curve-pen', props: [MASK, LOCATION], poll: having(drawn), exec: addAt(addFeatherVertex) });
  /** Adds and goes on dragging what was added: with the pointer in the editor, by `offset` from a script. */
  const andSlide = (id, en, ko, ADD, add, poll) => register({ id, en, ko, icon: 'tool-move', poll, props: [MASK, given(ADD, null, 'map'), given('MASK_OT_slide_point', null, 'map')], exec: (ctx, p) => {
    const place = placeOf(ctx, p[ADD] ?? {});
    const hit = place && add(ctx, withMask(ctx, p.mask), place);
    if (!hit) return 'CANCELLED';
    const by = p.MASK_OT_slide_point?.offset;
    if (by) slideMask(ctx, { ...hit, side: hit.f != null ? 'FEATHER' : 'POINT' }, by); else if (!hit.closed) ctx.clipView?.()?.start?.('SLIDE', { feather: hit.f != null, fresh: true });
    return undefined;
  } });
  andSlide('mask.add_vertex_slide', 'Add Mask Point and Slide', '마스크 점 추가 후 끌기', 'MASK_OT_add_vertex', addMaskVertex);
  andSlide('mask.add_feather_vertex_slide', 'Add Feather Point and Slide', '페더 점 추가 후 끌기', 'MASK_OT_add_feather_vertex', addFeatherVertex, having(drawn));
  register({ id: 'mask.slide_point', en: 'Slide Mask Point', ko: '마스크 점 끌기', icon: 'tool-move', poll: having(chosenAny),
    props: [MASK, given('slide_feather', false), given('is_new_point', false), given('side', 'POINT'), OFFSET],
    exec: (ctx, p) => {
      if (!p.offset) { ctx.clipView?.()?.start?.('SLIDE', { feather: p.slide_feather }); return 'CANCELLED'; }
      let n = 0;
      for (const layer of layersWith(ctx.doc, p, chosenAny)) for (const spline of layer.splines) for (const [i, q] of spline.points.entries()) {
        if (q.sel) { slideMask(ctx, { layer, spline, i, side: p.slide_feather ? 'FEATHER' : p.side }, p.offset); n++; }
        for (const [f, x] of (q.feathers ?? []).entries()) if (x.sel) { slideMask(ctx, { layer, spline, i, f, side: 'FEATHER' }, p.offset); n++; }
      }
      return n ? undefined : 'CANCELLED';
    } });
  register({ id: 'mask.slide_spline_curvature', en: 'Slide Curvature', ko: '곡률 끌기', icon: 'curve', poll: having((l) => l.splines.some((s) => s.points.length > 1)), props: [MASK, LOCATION, OFFSET],
    exec: (ctx, p) => {
      if (!p.offset) { ctx.clipView?.()?.start?.('CURVATURE', {}); return 'CANCELLED'; }
      const place = placeOf(ctx, p);
      const hit = place && maskFinder(ctx, maskById(ctx.doc, p.mask)).curve(place);
      if (!hit) return 'CANCELLED';
      const by = bySquare(maskPicture(ctx.doc), p.offset);
      const to = maskPlaceBeforeParent(hit.spline, ctx.doc.frame, ctx.doc.clips, [place[0] + by[0], place[1] + by[1]], hit.spline.points[hit.segment]);
      const at = hit.layer.splines.indexOf(hit.spline);
      editMaskShape(hit.layer, ctx.doc.frame, (splines) => bendMaskCurve(splines[at], hit.segment, hit.t, to));
      return undefined;
    } });

  const onActive = (exec) => (ctx, p) => { const mask = withMask(ctx, p.mask); let layer = activeMaskLayer(mask); if (!layer) { layer = createMaskLayer(mask); mask.active = layer.id; } return layer.lock || layer.hide || exec(layer, p, ctx, mask) === false ? 'CANCELLED' : undefined; };
  const shapeAdd = (make) => onActive((layer, p, ctx, mask) => { deselectMask(mask); for (const q of make(layer, p, ctx).points) q.sel = true; });
  register({ id: 'mask.primitive_add', en: 'Add Mask Shape', ko: '마스크 도형 추가', icon: 'prim-circle', poll: (ctx) => { const l = activeMaskLayer(maskById(ctx.doc)); return Boolean(l && !l.lock && !l.hide); },
    props: [MASK, given('clip', null, 'string'), choice('shape', 'Shape', '모양', 'CIRCLE', ['CIRCLE', 'SQUARE']), ...[['x', 'X', 0.5], ['y', 'Y', 0.5], ['size', 'Size', 0.25]].map(([name, en, def]) => num(name, en, name === 'size' ? '크기' : en, def, 0, 1, 0.05))],
    exec: shapeAdd((layer, p, ctx) => { const clip = clipById(ctx.doc, p.clip); return (p.shape === 'SQUARE' ? addMaskSquare : addMaskCircle)(layer, [p.x, p.y], p.size / 2, clip?.width && clip.height ? clip.width / clip.height : aspectOf(ctx.doc)); }) });
  // These two count in pixels of the picture, from its lower left corner; in the editor they go to its 2D cursor.
  for (const [id, en, ko, icon, make] of [['mask.primitive_circle_add', 'Add Mask Circle', '마스크 원 추가', 'prim-circle', addMaskCircle], ['mask.primitive_square_add', 'Add Mask Square', '마스크 사각형 추가', 'prim-plane', addMaskSquare]]) {
    register({ id, en, ko, icon, props: [MASK, num('size', 'Size', '크기', 100, 0, 1e6, 10), LOCATION], exec: shapeAdd((layer, p, ctx) => {
      const [w, h] = maskPicture(ctx.doc);
      const at = p.location ? [p.location[0], h - p.location[1]] : ctx.clipView?.()?.cursor?.() ?? [0, h];
      return make(layer, [at[0] / w, at[1] / h], p.size / 2 / w, w / h);
    }) });
  }

  // ─────────────── choosing points
  register({ id: 'mask.select_all', en: 'Select All Mask Points', ko: '마스크 점 모두 선택', icon: 'select-all', props: [MASK, choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])], poll: having(), exec: (ctx, p) => {
    const points = layersWith(ctx.doc, p).flatMap(pointsOf);
    const on = p.action === 'SELECT' || (p.action === 'TOGGLE' && !points.every((q) => q.sel));
    for (const q of points) { q.sel = p.action === 'INVERT' ? !q.sel : on; if (!on) for (const f of q.feathers ?? []) f.sel = false; }
  } });
  register({ id: 'mask.select', en: 'Select Mask Point', ko: '마스크 점 선택', icon: 'tool-select', ...CHOOSE, poll: having(drawn),
    props: [MASK, bool('extend', 'Extend', '추가'), bool('deselect', 'Deselect', '해제'), bool('toggle', 'Toggle', '전환'), bool('deselect_all', 'Deselect on Nothing', '빈 곳이면 모두 해제'), given('select_passthrough', false), LOCATION],
    exec: (ctx, p) => {
      const mask = maskById(ctx.doc, p.mask);
      const place = placeOf(ctx, p);
      if (!place) return 'CANCELLED';
      const find = maskFinder(ctx, mask);
      const hit = find.point(place) ?? find.featherPoint(place);
      if (!hit) { if (!p.deselect_all) return 'CANCELLED'; deselectMask(mask); return undefined; }
      if (p.select_passthrough && hit.point.sel) return 'CANCELLED';
      const on = p.deselect ? false : p.toggle ? !hit.point.sel : true;
      if (!p.extend && !p.deselect && !p.toggle) deselectMask(mask);
      hit.point.sel = on;
      mask.active = hit.layer.id;
      return undefined;
    } });
  for (const [kind, icon, props, area] of AREAS) {
    const [en, ko] = { BOX: ['Box Select Mask Points', '마스크 점 박스 선택'], CIRCLE: ['Circle Select Mask Points', '마스크 점 원형 선택'], LASSO: ['Lasso Select Mask Points', '마스크 점 올가미 선택'] }[kind];
    register({ id: `mask.select_${kind.toLowerCase()}`, en, ko, icon, ...CHOOSE, poll: having(drawn), props: [MASK, ...props, choice('mode', 'Mode', '방식', 'SET', SELECT_MODES)], exec: (ctx, p) => {
      const inside = area(p);
      if (!inside) { ctx.clipView?.()?.start?.(kind, { mode: p.mode, id: `mask.select_${kind.toLowerCase()}`, steady: steadyOf(p) }); return 'CANCELLED'; }
      const mask = maskById(ctx.doc, p.mask);
      if (p.mode === 'SET') deselectMask(mask);
      const find = maskFinder(ctx, mask);
      for (const s of find.splines) s.seen.points.forEach((q, i) => { if (inside(...find.at(q.co))) s.spline.points[i].sel = p.mode !== 'SUB'; });
      return undefined;
    } });
  }
  each('mask.select_more', 'Select More Mask Points', '마스크 점 더 선택', 'select-more', chosen, (layer) => { for (const s of layer.splines) grow(s, true); }, [], CHOOSE);
  each('mask.select_less', 'Select Fewer Mask Points', '마스크 점 덜 선택', 'select-less', chosen, (layer) => { for (const s of layer.splines) grow(s, false); }, [], CHOOSE);
  each('mask.select_linked', 'Select Linked Mask Points', '연결된 마스크 점 선택', 'select-linked', chosen, (layer) => { for (const s of layer.splines) if (picked(s)) for (const p of s.points) p.sel = true; }, [], CHOOSE);
  register({ id: 'mask.select_linked_pick', en: 'Select Curve Under Pointer', ko: '포인터 아래 곡선 선택', icon: 'select-path', ...CHOOSE, poll: having(drawn), props: [MASK, bool('deselect', 'Deselect', '해제'), LOCATION],
    exec: (ctx, p) => {
      const mask = maskById(ctx.doc, p.mask);
      const place = placeOf(ctx, p);
      const find = place && maskFinder(ctx, mask);
      const hit = find && (find.curve(place, NEAR.linked) ?? find.point(place, NEAR.linked));
      if (!hit) return 'CANCELLED';
      for (const q of hit.spline.points) q.sel = !p.deselect;
      mask.active = hit.layer.id;
      return undefined;
    } });

  // ─────────────── what is done to them
  const remove = (layer) => { let n = 0; for (const p of pointsOf(layer)) if (!p.sel && p.feathers?.some((f) => f.sel)) { n++; p.feathers = p.feathers.filter((f) => !f.sel); if (!p.feathers.length) delete p.feathers; } return n + deleteMaskPoints(layer, (q) => q.sel) > 0; };
  each('mask.delete', 'Delete Mask Points', '마스크 점 삭제', 'delete', chosenAny, remove, [given('confirm', true)]);
  each('mask.point_delete', 'Delete Mask Points', '마스크 점 삭제', 'delete', chosenAny, remove);
  each('mask.cyclic_toggle', 'Toggle Cyclic', '닫힘 전환', 'cyclic', chosen, (layer, p, ctx) => { for (const s of layer.splines) if (picked(s)) { s.cyclic = !s.cyclic; fixMaskHandles(knowPicture(ctx.doc, s)); } });
  each('mask.switch_direction', 'Switch Direction', '방향 바꾸기', 'switch-direction', chosen, (layer) => { for (const s of layer.splines) if (picked(s)) turnMaskSpline(layer, s); });
  each('mask.handle_type_set', 'Set Handle Type', '핸들 종류 설정', 'handle', chosen, (layer, p, ctx) => reshape(layer, ctx, (q, s) => { if (p.type === 'ALIGNED') q.hr = [2 * q.co[0] - q.hl[0], 2 * q.co[1] - q.hl[1]]; if (p.type === 'ALIGNED_DOUBLESIDE') alignHandle(q, 'hr', 'hl', s.aspect); q.type = p.type; }), [choice('type', 'Type', '종류', 'AUTO', MASK_HANDLES)]);
  each('mask.normals_make_consistent', 'Recalculate Handles', '핸들 다시 계산', 'recalc-normals', chosen, (layer, p, ctx) => { const aspect = aspectOf(ctx.doc); editMaskShape(layer, ctx.doc.frame, (splines) => { for (const s of splines) s.points.forEach((q, i) => { if (q.sel) straightenHandles(s, i, aspect); }); }); });
  each('mask.duplicate', 'Duplicate Mask Points', '마스크 점 복제', 'duplicate', chosen, (layer) => duplicatePicked(layer) > 0);
  register({ id: 'mask.duplicate_move', en: 'Duplicate and Move Mask Points', ko: '마스크 점 복제 후 이동', icon: 'duplicate', props: [MASK, given('MASK_OT_duplicate', null, 'map'), given('TRANSFORM_OT_translate', null, 'map')], poll: having(chosen), exec: (ctx, p) => {
    const layers = layersWith(ctx.doc, p, chosen);
    if (!layers.map(duplicatePicked).some(Boolean)) return 'CANCELLED';
    const by = p.TRANSFORM_OT_translate?.value;
    if (!by) { ctx.clipView?.()?.start?.('MOVE', { fresh: true }); return undefined; }
    const [w, h] = maskPicture(ctx.doc); // The move is in pixels of the picture.
    for (const layer of layers) reshape(layer, ctx, (q) => { for (const k of ['co', 'hl', 'hr']) q[k] = [q[k][0] + by[0] / w, q[k][1] - by[1] / h]; });
    return undefined;
  } });
  register({ id: 'mask.copy_splines', en: 'Copy Mask Curves', ko: '마스크 곡선 복사', icon: 'copy', undo: false, props: [MASK], poll: having(chosen), exec: (ctx, p) => {
    const active = activeMaskLayer(maskById(ctx.doc, p.mask));
    const layers = layersWith(ctx.doc, p, chosen);
    const layer = layers.includes(active) ? active : layers[0];
    if (!layer) return 'CANCELLED';
    kept = structuredClone(maskShapeAt(layer, ctx.doc.frame).filter(picked));
    return undefined;
  } });
  register({ id: 'mask.paste_splines', en: 'Paste Mask Curves', ko: '마스크 곡선 붙여넣기', icon: 'paste', props: [MASK], poll: () => Boolean(kept?.length), exec: onActive((layer, p, ctx, mask) => {
    deselectMask(mask);
    for (const s of kept) { const copy = { ...structuredClone(s), id: newId('msp') }; for (const q of copy.points) q.sel = true; layer.splines.push(copy); for (const key of layer.keys ?? []) key.shape.push(flatten(copy)); }
  }) });

  // ─────────────── feathers, shape keys, parents
  each('mask.feather_weight_clear', 'Clear Feather', '페더 지우기', 'remove', chosen, (layer, p, ctx) => reshape(layer, ctx, (q) => { q.feather = 0; }));
  const onKeys = (id, en, ko, icon, exec, props = [], need = Boolean) => register({ id, en, ko, icon, props: [MASK, ...props], poll: (ctx) => { const l = activeMaskLayer(maskById(ctx.doc)); return Boolean(l && !l.lock && need(l)); }, exec: (ctx, p) => { const layer = activeMaskLayer(maskById(ctx.doc, p.mask)); return !layer || layer.lock || exec(layer, p, ctx) === false ? 'CANCELLED' : undefined; } });
  const keyed = (l) => Boolean(l.keys?.length);
  onKeys('mask.shape_key_insert', 'Insert Shape Key', '모양 키 삽입', 'keyframe', (layer, p, ctx) => { poseMaskLayer(layer, ctx.doc.frame); insertMaskKey(layer, ctx.doc.frame); });
  onKeys('mask.shape_key_clear', 'Clear Shape Key', '모양 키 지우기', 'remove', (layer, p, ctx) => { poseMaskLayer(layer, ctx.doc.frame); return deleteMaskKey(layer, ctx.doc.frame); }, [], keyed);
  onKeys('mask.shape_key_feather_reset', 'Reset Feather Animation', '페더 애니메이션 초기화', 'reset', (layer, p, ctx) => {
    const now = maskShapeAt(layer, ctx.doc.frame);
    for (const key of layer.keys) now.forEach((s, at) => s.points.forEach((q, i) => { if (q.sel) key.shape[at][i * 7 + 6] = q.feather ?? 0; }));
    poseMaskLayer(layer, ctx.doc.frame);
  }, [], (l) => keyed(l) && chosen(l));
  onKeys('mask.shape_key_rekey', 'Re-Key Points of Selected Shapes', '선택한 모양 키 다시 계산', 'keyframe', (layer, p, ctx) => {
    const frames = new Set(p.frames?.length ? p.frames : layer.keys.filter((k) => k.sel).map((k) => k.f));
    if (!(p.location || p.feather) || !rekeyMask(layer, frames, ctx.doc.frame, [...(p.location ? [0, 1, 2, 3, 4, 5] : []), ...(p.feather ? [6] : [])])) return false;
    poseMaskLayer(layer, ctx.doc.frame);
    return true;
  }, [bool('location', 'Location', '위치', true), bool('feather', 'Feather', '페더', true), given('frames', null, 'list')], (l) => keyed(l) && chosen(l));
  onKeys('mask.parent_set', 'Parent to Track', '트랙에 연결', 'constraint', (layer, p, ctx) => {
    const clip = clipById(ctx.doc, p.clip);
    const frame = clip && clipFrameAt(clip, ctx.doc.frame);
    const plane = p.plane && everyPlane(clip).find((x) => x.id === p.plane);
    const track = !plane && clip && (everyTrack(clip).find((t) => t.id === p.track) ?? selectedTracks(clip)[0]);
    if (plane ? !plane.corners[frame] : !markerAt(track || { points: {} }, frame)) throw new Error('Select a track with a marker at this frame');
    let n = 0;
    for (const s of layer.splines) if (picked(s)) { const own = s.points.filter((x) => x.sel); bakeMaskParent(layer, s, ctx.doc.frame, ctx.doc.clips, own); setMaskParent(s, own, { clip: clip.id, track: track?.id ?? null, plane: plane?.id ?? null, frame }); n++; }
    return n > 0;
  }, [given('clip', null, 'string'), given('track', null, 'string'), given('plane', null, 'string')], chosen);
  onKeys('mask.parent_clear', 'Clear Parent', '연결 해제', 'close', (layer, p, ctx) => { let n = 0; for (const s of layer.splines) { const own = s.points.filter((x) => x.sel && (x.parent ?? s.parent)); if (!own.length) continue; bakeMaskParent(layer, s, ctx.doc.frame, ctx.doc.clips, own); setMaskParent(s, own, null); n++; } return n > 0; }, [], chosen);
}
