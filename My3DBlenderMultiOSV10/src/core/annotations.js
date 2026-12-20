// Annotations: notes drawn over the scene. They belong to the document, are never rendered, and hold a drawing for each frame they were drawn at.
//
// doc.notes = { sets: [{ id, name, layers, activeLayer }], active: id or null, placement, offset }; a layer keeps its strokes as a drawing's layer
// does, by frames, in the scene's space - or, with `flat`, as shares of the view, fixed to the screen.
// The flat editors (nodes, pictures, clips, the sequencer) show notes too: doc.notes.used names the set of each place, 'node:…', 'image', 'clip:…', and
// what is drawn there is kept in the places of that editor (`plane`), so that it moves and grows with what it is written on.
import { bool, choice, given, int, num } from './opprops.js';
import { newId } from './doc.js';
import { strokesAt } from './gpencil.js';
import { newPlaces } from './gpencilland.js';
import { sight } from './gpencilplane.js';
import { freeName } from './opprops.js';

export const ARROWS = ['NONE', 'ARROW', 'ARROW_OPEN', 'ARROW_OPEN_INVERTED', 'DIAMOND'];
export const NOTE_PLACES = ['CURSOR', 'SURFACE', 'STROKE', 'VIEW'];
/** What a layer of notes may say, and what it is without: thickness in pixels; `before` and `after`: how many drawings to either side shine through. */
export const NOTE_LAYER = {
  color: { def: [0.12, 0.33, 0.57], color: true }, opacity: { def: 1, min: 0, max: 1, step: 0.05 }, thickness: { def: 3, min: 1, max: 10, step: 1, int: true }, inFront: { def: true }, hide: { def: false }, lock: { def: false }, lockFrame: { def: false },
  onion: { def: false }, before: { def: 1, min: 0, max: 120, step: 1, int: true }, after: { def: 1, min: 0, max: 120, step: 1, int: true }, beforeColor: { def: [0.15, 0.42, 0.14], color: true }, afterColor: { def: [0.13, 0.08, 0.53], color: true },
};
export const noteLook = (layer) => Object.fromEntries(Object.entries(NOTE_LAYER).map(([k, p]) => [k, layer[k] ?? p.def]));

/** The notes shown in the 3D view, or at a place of another editor; or null. */
export const notesOf = (doc, where = '') => { const id = where ? doc.notes?.used?.[where] : doc.notes?.active; return (id && doc.notes.sets?.find((s) => s.id === id)) || null; };
/** Which editor's notes a command is about: ctx.notePlane = { where, width, height, project([u, v]) → pixels from the top left, back(x, y) → [u, v] }, or none for the 3D view. */
const spot = (ctx) => ctx.notePlane?.where ?? '';
/** Shows a set at a place; null takes it away. */
export function useNotes(doc, where, id) {
  const notes = (doc.notes ??= { sets: [], active: null });
  if (!where) { notes.active = id; return; }
  if (id) (notes.used ??= {})[where] = id; else if (notes.used) { delete notes.used[where]; if (!Object.keys(notes.used).length) delete notes.used; }
}
export const noteLayer = (doc, where = '') => { const set = notesOf(doc, where); return set?.layers[set.activeLayer] ?? null; };
/** The frame a layer is at: one that is held stays at the drawing it had. */
const frameOf = (layer, frame) => (layer.lockFrame ? layer.heldAt ?? frame : frame);
const keys = (layer) => [...new Set([...layer.strokes.map((s) => s.frame ?? 0), ...(layer.blanks ?? [])])].sort((a, b) => a - b);
const shownKey = (layer, frame) => keys(layer).filter((k) => k <= frame).at(-1) ?? null;
/** The strokes a layer shows, with the colour of each: ghosts of the drawings before and after first. [{ strokes, color, opacity }] */
export function shownNotes(layer, frame) {
  const look = noteLook(layer);
  if (look.hide || look.opacity <= 0) return [];
  const at = frameOf(layer, frame);
  const now = { strokes: strokesAt(layer, at), color: look.color, opacity: look.opacity };
  if (!look.onion) return [now];
  const all = keys(layer);
  const k = all.indexOf(shownKey(layer, at));
  const ghosts = [];
  const ghost = (i, n, range, color) => ghosts.push({ strokes: layer.strokes.filter((s) => (s.frame ?? 0) === all[i]), color, opacity: look.opacity * 0.66 * (1 - (n - 1) / (range + 1)) });
  for (let n = Math.min(look.before, k); n >= 1; n--) ghost(k - n, n, look.before, look.beforeColor);
  for (let n = Math.min(look.after, all.length - 1 - k); n >= 1; n--) ghost(k + n, n, look.after, look.afterColor);
  return [...ghosts, now];
}

function addSet(doc, where) {
  const notes = (doc.notes ??= { sets: [], active: null });
  const set = { id: newId('nt'), name: freeName(notes.sets.map((s) => s.name), 'Annotations'), layers: [], activeLayer: -1 };
  notes.sets.push(set);
  useNotes(doc, where, set.id);
  return set;
}
function addLayer(doc, where) {
  const set = notesOf(doc, where) ?? addSet(doc, where);
  const layer = { name: freeName(set.layers.map((l) => l.name), 'Note'), keyed: true, strokes: [] };
  set.layers.splice(set.activeLayer + 1, 0, layer);
  set.activeLayer = Math.min(set.activeLayer + 1, set.layers.length - 1);
  return layer;
}
/** A layer and the frame notes go to: an own drawing is begun where there is none yet. Null for a layer that is locked or hidden. */
function layerToWrite(doc, where) {
  const layer = noteLayer(doc, where) ?? addLayer(doc, where);
  if (layer.lock || layer.hide || layer.lockFrame) return null;
  const { frame } = doc;
  layer.blanks = (layer.blanks ?? []).filter((f) => f !== frame);
  if (!layer.blanks.length) delete layer.blanks;
  return { layer, frame };
}

/** The scene as something notes can be drawn on: its space is the world's. */
const SCENE = (doc) => ({ id: null, type: 'EMPTY', location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], rotationMode: 'XYZ', parent: null, constraints: [], drivers: [], anim: null, data: { layers: (notesOf(doc)?.layers ?? []).map((l) => (l.strokes.some((s) => s.flat || s.plane) ? { ...l, strokes: l.strokes.filter((s) => !s.flat && !s.plane) } : l)) } });

/** The outline of an arrow's end in pixels: `tip` where the line ends, `dir` the way it goes there, both as [x, y]. */
export function arrowHead(style, tip, dir, thickness) {
  const long = 8 + thickness * 4;
  const wide = long * 0.5;
  const at = (back, side) => [tip[0] - dir[0] * back - dir[1] * side, tip[1] - dir[1] * back + dir[0] * side];
  switch (style) {
    case 'ARROW': return [tip, at(long, wide), at(long, -wide), tip];
    case 'ARROW_OPEN': return [at(long, wide), tip, at(long, -wide)];
    case 'ARROW_OPEN_INVERTED': return [at(-long, wide), tip, at(-long, -wide)];
    case 'DIAMOND': return [tip, at(long / 2, wide), at(long, 0), at(long / 2, -wide), tip];
    default: return null;
  }
}

/** Pixels of a hand drawn line: steadied when asked, places that lie on one another left out. */
export function steadied(list, { use = false, factor = 0.75, radius = 35 } = {}) {
  const out = [];
  for (const q of list) {
    const was = out.at(-1);
    if (!was) { out.push(q); continue; }
    const d = Math.hypot(q.x - was.x, q.y - was.y);
    if (use) { if (d >= radius) out.push({ ...q, x: q.x + (was.x - q.x) * factor, y: q.y + (was.y - q.y) * factor }); } else if (d >= 2) out.push(q);
  }
  return out;
}

const down = (view, s) => { const [x, y] = s.mouse ?? s; return { x, y: view.height - y, pressure: s.pressure ?? 1, location: s.location && !s.mouse ? s.location : null }; };
/** Draws a note. `samples`: pixels from the bottom left. Returns whether something changed. */
export function annotate(ctx, samples, p = {}) {
  const { doc } = ctx;
  const plane = ctx.notePlane ?? null;
  const view = plane ?? sight(ctx, SCENE(doc));
  if (p.mode === 'ERASER') return eraseNotes(ctx, samples, p.radius ?? doc.notes?.eraser ?? 25);
  let list = samples.map((s) => down(view, s));
  for (const s of list) if (s.location && !plane) { const q = view.project(s.location); Object.assign(s, { x: q[0], y: q[1] }); }
  if (p.mode === 'DRAW_STRAIGHT') list = [list[0], list.at(-1)]; else if (p.mode !== 'DRAW_POLY') list = steadied(list, { use: p.use_stabilizer, factor: p.stabilizer_factor, radius: p.stabilizer_radius });
  if (!list[0]) return false;
  const to = layerToWrite(doc, spot(ctx));
  if (!to) return false;
  const notes = doc.notes;
  const flat = (plane ? notes.placement2d : notes.placement ?? 'CURSOR') === 'VIEW';
  const land = flat || plane ? null : newPlaces({ ...ctx, doc: { ...doc, drawing: { placement: notes.placement ?? 'CURSOR', plane: 'VIEW', offset: notes.offset ?? 0.15, strokeTarget: 'STROKE' } } }, SCENE(doc), view);
  const put = (x, y, given = null) => (flat ? [x / view.width, 1 - y / view.height, 0] : plane ? [...plane.back(x, y).slice(0, 2), 0] : land.at(x, y, given));
  const add = (places) => to.layer.strokes.push({ points: places.map((q) => put(q.x, q.y, q.location)), ...(places.some((q) => q.pressure !== 1) ? { pressure: places.map((q) => q.pressure) } : {}), width: 1, ...(flat ? { flat: true } : plane ? { plane: true } : {}), frame: to.frame });
  add(list);
  if (p.mode === 'DRAW_STRAIGHT' && list[1]) {
    const [a, b] = list;
    const long = Math.hypot(b.x - a.x, b.y - a.y);
    const way = long > 1e-6 ? [(b.x - a.x) / long, (b.y - a.y) / long] : [1, 0];
    const { thickness } = noteLook(to.layer);
    for (const [style, tip, dir] of [[p.arrowstyle_start, a, way.map((c) => -c)], [p.arrowstyle_end, b, way]]) {
      const head = arrowHead(style, [tip.x, tip.y], dir, thickness);
      if (head) add(head.map(([x, y]) => ({ x, y, pressure: 1 })));
    }
  }
  return true;
}

/** Rubs out what lies under the eraser's way; a line that loses its middle goes on as two. */
function eraseNotes(ctx, samples, radius) {
  const { doc } = ctx;
  const layer = noteLayer(doc, spot(ctx));
  if (!layer || layer.lock || layer.hide) return false;
  const plane = ctx.notePlane ?? null;
  const view = plane ?? sight(ctx, SCENE(doc));
  const seen = seeing(view, plane);
  const way = samples.map((s) => down(view, s));
  const at = shownKey(layer, frameOf(layer, doc.frame));
  if (at == null || !way.length) return false;
  const under = ([x, y, w]) => w > 0 && way.some((a, i) => {
    const b = way[i + 1] ?? a;
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a.x + dx * t - x, a.y + dy * t - y) <= radius;
  });
  let hit = false;
  layer.strokes = layer.strokes.flatMap((s) => {
    if ((s.frame ?? 0) !== at) return [s];
    const gone = s.points.map((q) => under(seen(s, q)));
    // The ends of a straight line may be far from where it is rubbed.
    const cut = s.points.slice(1).map((q, i) => !gone[i] && !gone[i + 1] && s.points.length < 8 && crossed(s, i, under, seen));
    if (!gone.some(Boolean) && !cut.some(Boolean)) return [s];
    hit = true;
    const runs = [[]];
    s.points.forEach((_, i) => { if (gone[i]) { if (runs.at(-1).length) runs.push([]); return; } runs.at(-1).push(i); if (cut[i]) runs.push([]); });
    return runs.filter((r) => r.length > 1).map((r) => ({ ...s, points: r.map((i) => s.points[i]), ...(s.pressure ? { pressure: r.map((i) => s.pressure[i]) } : {}) }));
  });
  if (hit && !layer.strokes.some((s) => (s.frame ?? 0) === at)) layer.blanks = [...(layer.blanks ?? []), at];
  return hit;
}
/** Where a point of a stroke is seen, in pixels from the top left, with 1 - or 0 for what this editor does not show. */
const seeing = (view, plane) => (s, q) => (s.flat ? [q[0] * view.width, (1 - q[1]) * view.height, 1] : Boolean(plane) !== Boolean(s.plane) ? [0, 0, 0] : plane ? [...plane.project(q), 1] : view.project(q));
function crossed(s, i, under, seen) {
  const [a, b] = [seen(s, s.points[i]), seen(s, s.points[i + 1])];
  for (let k = 1; k < 24; k++) if (under([a[0] + ((b[0] - a[0]) * k) / 24, a[1] + ((b[1] - a[1]) * k) / 24, 1])) return true;
  return false;
}

export function registerNoteOps(register) {
  const op = (id, en, ko, icon, poll, props, exec, more = {}) => register({ id: `gpencil.${id}`, en, ko, icon, poll, props, exec: (ctx, p) => (exec(ctx, p) === false ? 'CANCELLED' : undefined), ...more });
  const straight = (p) => p.mode === 'DRAW_STRAIGHT';
  const steady = (p) => p.mode === 'DRAW' && p.use_stabilizer;
  op('annotate', 'Annotation Draw', '주석 그리기', 'gp-annotate', (ctx) => Boolean(ctx.doc), [
    choice('mode', 'Mode', '방식', 'DRAW', ['DRAW', 'DRAW_STRAIGHT', 'DRAW_POLY', 'ERASER']), { ...choice('arrowstyle_start', 'Start Arrow Style', '시작 화살표', 'NONE', ARROWS), when: straight }, { ...choice('arrowstyle_end', 'End Arrow Style', '끝 화살표', 'NONE', ARROWS), when: straight },
    { ...bool('use_stabilizer', 'Stabilize Stroke', '손떨림 줄이기'), when: (p) => p.mode === 'DRAW' }, { ...num('stabilizer_factor', 'Stabilizer Stroke Factor', '줄임 정도', 0.75, 0, 1, 0.05), when: steady }, { ...int('stabilizer_radius', 'Stabilizer Stroke Radius', '줄임 반지름', 35, 0, 200), when: steady },
    given('stroke', null, 'any'), given('wait_for_input', true),
  ], (ctx, p) => {
    // Without a stroke the tool is taken up, and the pointer draws it.
    if (!p.stroke) { if (!ctx.startNotes) return false; ctx.startNotes(p); return false; }
    return annotate(ctx, p.stroke, p);
  }, { modal: 'ANNOTATE' });
  op('annotation_add', 'Annotation Add New', '새 주석', 'add', (ctx) => Boolean(ctx.doc), [], (ctx) => { addSet(ctx.doc, spot(ctx)); addLayer(ctx.doc, spot(ctx)); return true; });
  op('data_unlink', 'Annotation Unlink', '주석 떼어 내기', 'close', (ctx) => Boolean(notesOf(ctx.doc, spot(ctx))), [], (ctx) => { useNotes(ctx.doc, spot(ctx), null); return true; });
  op('layer_annotation_add', 'Add New Annotation Layer', '새 주석 레이어', 'layers', (ctx) => Boolean(ctx.doc), [], (ctx) => { addLayer(ctx.doc, spot(ctx)); return true; });
  op('layer_annotation_remove', 'Remove Annotation Layer', '주석 레이어 삭제', 'delete', (ctx) => Boolean(noteLayer(ctx.doc, spot(ctx))), [], (ctx) => {
    const set = notesOf(ctx.doc, spot(ctx));
    if (noteLayer(ctx.doc, spot(ctx)).lock) { ctx.report?.('ERROR', 'Locked layers cannot be removed', '잠긴 레이어는 지울 수 없습니다'); return false; }
    set.layers.splice(set.activeLayer, 1);
    set.activeLayer = set.layers.length ? Math.max(0, set.activeLayer - 1) : -1;
    return true;
  });
  op('layer_annotation_move', 'Move Annotation Layer', '주석 레이어 옮기기', 'up', (ctx) => Boolean(noteLayer(ctx.doc, spot(ctx))), [choice('type', 'Type', '방향', 'UP', ['UP', 'DOWN'])], (ctx, p) => {
    const set = notesOf(ctx.doc, spot(ctx));
    const to = set.activeLayer + (p.type === 'UP' ? 1 : -1);
    if (to < 0 || to >= set.layers.length) return false;
    set.layers.splice(to, 0, ...set.layers.splice(set.activeLayer, 1));
    set.activeLayer = to;
    return true;
  });
  op('annotation_active_frame_delete', 'Delete Active Frame', '현재 그림 삭제', 'delete', (ctx) => { const l = noteLayer(ctx.doc, spot(ctx)); return Boolean(l) && shownKey(l, frameOf(l, ctx.doc.frame)) != null; }, [], (ctx) => {
    const set = notesOf(ctx.doc, spot(ctx));
    const layer = noteLayer(ctx.doc, spot(ctx));
    if (layer.lock) return false;
    const at = shownKey(layer, frameOf(layer, ctx.doc.frame));
    layer.strokes = layer.strokes.filter((s) => (s.frame ?? 0) !== at);
    layer.blanks = (layer.blanks ?? []).filter((f) => f !== at);
    if (!layer.blanks.length) delete layer.blanks;
    // A layer whose last drawing went goes too.
    if (!keys(layer).length) { set.layers.splice(set.activeLayer, 1); set.activeLayer = set.layers.length ? Math.max(0, set.activeLayer - 1) : -1; }
    return true;
  });
}
