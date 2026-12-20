// Operators that draw and paint on a drawing: the modes and their brushes, erasing, trimming, filling, shapes, and colours taken from the screen.
import { bool, choice, given, int, num } from './opprops.js';
import { drawingOf } from './gpencileditops.js';
import { GP_BRUSHES, brushMode, brushOf, brushTool, layerToDraw, openBrush, putStroke, setBrush, strokeLook } from './gpencilbrush.js';
import { eraseRegion, inOutline, trimStrokes } from './gpencilcut.js';
import { newPlaces } from './gpencilland.js';
import { sight, through } from './gpencilplane.js';
import { worldMatrix } from './doc.js';
import { fillStrokes } from './gpencil.js';
import { layerHidden } from './gpencildata.js';
import { activeWeights, inWeightMode } from './gpencilcolorops.js';
import { newSlot } from './gpencillayerops.js';
import { addSwatch } from './brushops.js';
import { evenOut } from './gpencilstroke.js';
import * as E from './gpenciledit.js';

const ANY = (name, def) => ({ name, type: 'any', def, hidden: true });
const inMode = (mode) => (ctx) => ctx.doc.mode === mode && Boolean(drawingOf(ctx));
const inPaint = inMode('PAINT_GPENCIL');
/** A place given in pixels from the bottom left, as scripts and the pointer give them, in pixels from the top left. */
const down = (view, [x, y]) => [x, view.height - y];
const locked = (ctx) => { ctx.report?.('ERROR', 'The active layer is hidden, locked or a group: nothing can be drawn on it', '활성 레이어가 숨겨져 있거나 잠겨 있거나 그룹이어서 그릴 수 없습니다'); return 'CANCELLED'; };

/** Samples as scripts give them - { mouse, pressure, location in the scene } - or places alone, for a brush. */
export function samplesOf(ctx, view, stroke) {
  const back = worldMatrix(ctx.doc, drawingOf(ctx)).clone().invert();
  return (stroke ?? []).map((s) => {
    const pressure = s.pressure ?? 1;
    const place = s.local ?? (Array.isArray(s) && s.length === 3 ? s : s.location && !s.mouse ? through(back, s.location) : null);
    if (place) { const [x, y] = view.project(place); return { x, y, at: place, pressure }; }
    const [x, y] = down(view, s.mouse ?? s);
    return { x, y, pressure, straight: s.straight };
  });
}

// ─────────────── shapes
/** Points along a shape given by a few places: `n` new ones between each two, or along the whole of a bend. */
export function shapePoints(type, p, n) {
  const between = (a, b) => Array.from({ length: n + 1 }, (_, i) => { const t = i / (n + 1); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; });
  const along = (fn) => Array.from({ length: n + 2 }, (_, i) => fn(i / (n + 1)));
  const [a, b] = p;
  switch (type) {
    case 'BOX': { const c = [a, [b[0], a[1]], b, [a[0], b[1]]]; return c.flatMap((q, i) => between(q, c[(i + 1) % 4])); }
    case 'CIRCLE': { const [cx, cy, rx, ry] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (b[0] - a[0]) / 2, (b[1] - a[1]) / 2]; return Array.from({ length: Math.max(3, n + 2) }, (_, i) => { const t = (i / Math.max(3, n + 2)) * 2 * Math.PI; return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)]; }); }
    // A quarter of an ellipse from the first place to the last; the one between is the corner it bends round.
    case 'ARC': { const [c, e] = p.length > 2 ? [p[1], p[2]] : [[a[0], b[1]], b]; return along((t) => { const [s, k] = [Math.sin((t * Math.PI) / 2), 1 - Math.cos((t * Math.PI) / 2)]; return [0, 1].map((i) => a[i] + (c[i] - a[i]) * s + (e[i] - c[i]) * k); }); }
    case 'CURVE': { const q = p.length > 3 ? p : p.length === 3 ? [p[0], p[1], p[1], p[2]] : [a, a, b, b]; return along((t) => [0, 1].map((i) => q[0][i] * (1 - t) ** 3 + 3 * q[1][i] * t * (1 - t) ** 2 + 3 * q[2][i] * t * t * (1 - t) + q[3][i] * t ** 3)); }
    default: return [...p.slice(0, -1).flatMap((q, i) => between(q, p[i + 1])), p.at(-1)];
  }
}
export const SHAPES = { LINE: ['Line', '선', 6, 2], POLYLINE: ['Polyline', '폴리라인', 6, 2], ARC: ['Arc', '호', 62, 3], CURVE: ['Curve', '커브', 62, 4], BOX: ['Box', '상자', 3, 2], CIRCLE: ['Circle', '원', 94, 2] };
const CLOSED = ['BOX', 'CIRCLE'];

/** A shape drawn as a stroke of the drawing brush. `places`: pixels from the top left. */
export function shapeStroke(ctx, view, type, places, n, target) {
  const b = brushOf(ctx.doc, 'PAINT', 'DRAW');
  const land = newPlaces(ctx, drawingOf(ctx), view);
  const points = shapePoints(type, places, n).map(([x, y]) => land.at(x, y));
  const { tint, ...look } = strokeLook(ctx, b);
  const s = { ...look, points, width: 2 };
  if (b.unit === 'VIEW') { const radii = points.map((p) => b.size * view.pixel(p)); s.width = Math.max(...radii) / 0.005; s.pressure = radii.map((r) => r / (s.width * 0.005)); } else s.width = b.radius / land.scale / 0.005;
  if (CLOSED.includes(type)) s.cyclic = true;
  if (b.strength < 1) s.strength = points.map(() => b.strength);
  if (tint && b.colorOn !== 'FILL') s.colors = points.map(() => [...tint]);
  if (tint && b.colorOn !== 'STROKE') s.fillTint = tint;
  return putStroke(ctx, target, s);
}

export function registerDrawingPaintOps(register, getOp) {
  const op = (id, en, ko, icon, poll, props, exec, more = {}) => register({ id: `grease_pencil.${id}`, en, ko, icon, poll, props, exec, ...more });

  // ─── modes
  for (const [id, mode, en, ko, icon] of [['paintmode', 'PAINT_GPENCIL', 'Strokes Paint Mode Toggle', '스트로크 그리기 모드', 'gpencil'], ['sculptmode', 'SCULPT_GPENCIL', 'Strokes Sculpt Mode Toggle', '스트로크 스컬프트 모드', 'sculpt'], ['vertexmode', 'VERTEX_GPENCIL', 'Strokes Vertex Mode Toggle', '스트로크 꼭짓점 페인트 모드', 'vertex-paint'], ['weightmode', 'WEIGHT_GPENCIL', 'Strokes Weight Mode Toggle', '스트로크 웨이트 페인트 모드', 'mod-weight']]) {
    op(`${id}_toggle`, en, ko, icon, (ctx) => Boolean(drawingOf(ctx)), [bool('back', 'Return to Previous Mode', '이전 모드로')], (ctx, p) => {
      const { doc } = ctx;
      const set = (doc.drawing ??= {});
      const back = p.back && set.modeBefore && set.modeBefore !== mode ? set.modeBefore : 'OBJECT';
      const to = doc.mode === mode ? back : mode;
      if (doc.mode !== mode) set.modeBefore = doc.mode;
      return getOp('object.mode_set').exec(ctx, { mode: to });
    }, { undo: false });
  }

  // ─── brushes
  const stroke = (id, mode, en, ko, icon) => op(id, en, ko, icon, inMode(mode), [ANY('stroke', []), choice('mode', 'Stroke Mode', '획 방식', 'NORMAL', ['NORMAL', 'INVERT', 'SMOOTH', 'ERASE']), bool('pen_flip', 'Pen Flip', '펜 뒤집기'), given('brush'), ANY('settings', {})], (ctx, p) => {
    const obj = drawingOf(ctx);
    const view = sight(ctx, obj);
    const samples = samplesOf(ctx, view, p.stroke);
    if (!samples.length) return 'CANCELLED';
    const run = openBrush(ctx, { ...strokeWay(ctx, p), view });
    if (!run) return locked(ctx);
    for (const s of samples) run.add(s);
    return run.finish() ? undefined : 'CANCELLED';
  });
  stroke('brush_stroke', 'PAINT_GPENCIL', 'Grease Pencil Draw', '그리스 펜슬 그리기', 'gpencil');
  stroke('sculpt_paint', 'SCULPT_GPENCIL', 'Grease Pencil Sculpt', '그리스 펜슬 스컬프트', 'sculpt');
  stroke('vertex_brush_stroke', 'VERTEX_GPENCIL', 'Grease Pencil Paint Vertex', '그리스 펜슬 색 칠하기', 'vertex-paint');
  stroke('weight_brush_stroke', 'WEIGHT_GPENCIL', 'Grease Pencil Paint Weight', '그리스 펜슬 가중치 칠하기', 'mod-weight');

  op('weight_sample', 'Weight Paint Sample Weight', '가중치 집기', 'eyedropper', (ctx) => inWeightMode(ctx) && Boolean(activeWeights(drawingOf(ctx).data)), [given('location', [0, 0], 'any')], (ctx, p) => {
    const obj = drawingOf(ctx);
    const view = sight(ctx, obj);
    const [x, y] = down(view, p.location);
    const { size } = brushOf(ctx.doc, 'WEIGHT', 'DRAW');
    let [near, found] = [Math.max(40, size), null];
    const g = activeWeights(obj.data);
    for (const d of E.drawingsOf(ctx, obj)) for (const s of d.strokes) s.points.forEach((q, i) => { const at = view.project(q); const far = Math.hypot(at[0] - x, at[1] - y); if (at[2] > 0 && far < near) { near = far; found = s.weights?.[g]?.[i] ?? 0; } });
    if (found == null) return 'CANCELLED';
    setBrush(ctx.doc, 'WEIGHT', 'DRAW', { weight: Math.round(found * 1e5) / 1e5 });
    return undefined;
  }, { picks: true, key: 'Shift+X', undo: false });

  // ─── taking away
  const region = (ctx, inside, change) => {
    const obj = drawingOf(ctx);
    const view = sight(ctx, obj);
    let hit = false;
    for (const d of E.drawingsOf(ctx, obj)) {
      const out = change(d.strokes, view, inside(view));
      if (!out) continue;
      hit = true;
      E.replaceStrokes(d.layer, d.strokes, out.flat(), out.flatMap((x, i) => x.map(() => d.strokes[i])));
    }
    return hit ? undefined : 'CANCELLED';
  };
  op('erase_box', 'Grease Pencil Box Erase', '상자로 지우기', 'eraser', inPaint, [...['xmin', 'xmax', 'ymin', 'ymax'].map((n) => ({ ...int(n, n, n, 0), hidden: true })), { ...bool('wait_for_input', 'Wait for Input', '끌기를 기다림', true), hidden: true }], (ctx, p) => region(ctx, (view) => (x, y) => { const [a, b] = [Math.floor(x), Math.floor(view.height - y)]; return a >= p.xmin && a <= p.xmax && b >= p.ymin && b <= p.ymax; }, eraseRegion), { gesture: 'BOX', key: 'B' });
  const smoothing = [bool('use_smooth_stroke', 'Stabilize Stroke', '손떨림 줄이기'), { ...num('smooth_stroke_factor', 'Smooth Stroke Factor', '줄임 정도', 0.75, 0.5, 0.99, 0.05), when: (p) => p.use_smooth_stroke }, { ...int('smooth_stroke_radius', 'Smooth Stroke Radius', '줄임 반지름', 35, 10, 200), when: (p) => p.use_smooth_stroke }];
  const outline = (p) => {
    let path = (p.path ?? []).map((q) => q.loc ?? q);
    if (p.use_smooth_stroke && path.length > 2) {
      const kept = [path[0]];
      for (const q of path) { const was = kept.at(-1); if (Math.hypot(q[0] - was[0], q[1] - was[1]) >= p.smooth_stroke_radius) kept.push([0, 1].map((k) => q[k] + (was[k] - q[k]) * p.smooth_stroke_factor)); }
      path = kept.length > 2 ? evenOut(kept, 1, () => 0.5) : path;
    }
    return path;
  };
  const lasso = (change) => (ctx, p) => { const path = outline(p); return path.length < 3 ? 'CANCELLED' : region(ctx, (view) => { return (x, y) => inOutline(path, x, view.height - y); }, change); };
  op('erase_lasso', 'Grease Pencil Erase Lasso', '올가미로 지우기', 'eraser', inPaint, [ANY('path', []), ...smoothing], lasso(eraseRegion), { gesture: 'LASSO', key: 'Ctrl+Alt+RMB' });
  op('stroke_trim', 'Grease Pencil Trim', '교차점까지 자르기', 'cut', inPaint, [ANY('path', []), ...smoothing], lasso(trimStrokes), { gesture: 'LASSO' });

  // ─── filling
  op('fill', 'Grease Pencil Fill', '영역 채우기', 'fill', inPaint, [bool('invert', 'Invert', '반전'), bool('precision', 'Precision', '정밀하게'), given('location', [0, 0], 'any'), ANY('point', null)], (ctx, p) => {
    const obj = drawingOf(ctx);
    const { data } = obj;
    const { doc } = ctx;
    const view = sight(ctx, obj);
    const b = brushOf(doc, 'PAINT', 'FILL');
    const target = layerToDraw(ctx);
    if (!target) return locked(ctx);
    const i = data.activeLayer;
    const which = { VISIBLE: () => true, ACTIVE: (_, k) => k === i, ABOVE: (_, k) => k === i + 1, BELOW: (_, k) => k === i - 1, ALL_ABOVE: (_, k) => k > i, ALL_BELOW: (_, k) => k < i }[b.boundary] ?? (() => true);
    const layers = data.layers.filter((l, k) => !layerHidden(data, l) && which(l, k));
    const point = p.point ?? newPlaces(ctx, obj, view).at(...down(view, p.location));
    const invert = (b.direction === 'INVERT') !== Boolean(p.invert);
    const made = fillStrokes(data, doc.frame, point, view.toward, { gap: b.gap, layers, dilate: b.dilate, smooth: b.simplify, invert, cells: Math.round(400 * b.precision * (p.precision ? 2 : 1)), color: brushOf(doc, 'PAINT', 'DRAW').colorMode === 'VERTEX' ? brushOf(doc, 'PAINT', 'DRAW').color : data.brushColor ?? [0.8, 0.2, 0.1] });
    if (!made) return 'CANCELLED';
    // Looks come from the material in hand; a drawing without materials keeps the colour with the area.
    const { tint, ...look } = strokeLook(ctx, { ...brushOf(doc, 'PAINT', 'DRAW'), caps: 'FLAT' });
    const rich = Boolean(obj.materials?.length);
    for (const area of [made].flat()) {
      const s = rich ? { ...look, points: area.points, width: 0, cyclic: true, ...(tint ? { fillTint: tint } : {}) } : area;
      if (rich && look.material == null) s.material = 0;
      if (b.strength < 1) s.fillOpacity = b.strength;
      putStroke(ctx, target, s, b.under);
    }
    return undefined;
  }, { picks: true });
  op('remove_fill_guides', 'Remove Fill Guides', '채우기 안내선 지우기', 'clean', (ctx) => Boolean(drawingOf(ctx)), [choice('mode', 'Mode', '대상', 'ALL_FRAMES', ['ACTIVE_FRAME', 'ALL_FRAMES'])], (ctx, p) => {
    let hit = 0;
    for (const d of E.drawingsOf(ctx, drawingOf(ctx), { all: p.mode === 'ALL_FRAMES' })) { const keep = d.strokes.filter((s) => !s.guide); if (keep.length === d.strokes.length) continue; hit += d.strokes.length - keep.length; E.replaceStrokes(d.layer, d.strokes, keep); }
    return hit ? undefined : 'CANCELLED';
  });

  // ─── shapes
  for (const [type, [en, ko, n, least]] of Object.entries(SHAPES)) {
    op(`primitive_${type.toLowerCase()}`, `Grease Pencil ${en} Shape`, `그리스 펜슬 ${ko}`, `gp-${type.toLowerCase()}`, inPaint, [int('subdivision', 'Subdivisions', '나눔', n, 0, 1000), { ...choice('type', 'Type', '모양', type, Object.keys(SHAPES)), hidden: true }, ANY('points', [])], (ctx, p) => {
      const places = (p.points ?? []).map((q) => q.mouse ?? q);
      if (places.length < Math.min(2, least)) return 'CANCELLED';
      const target = layerToDraw(ctx);
      if (!target) return locked(ctx);
      const view = sight(ctx, drawingOf(ctx));
      shapeStroke(ctx, view, p.type ?? type, places.map((q) => down(view, q)), p.subdivision, target);
      return undefined;
    }, { modal: 'SHAPE' });
  }

  // ─── colours in hand
  register({
    id: 'gpencil.tint_flip', en: 'Flip Colors', ko: '색 맞바꾸기', icon: 'flip', key: 'X', undo: false, poll: (ctx) => Boolean(colorBrush(ctx)),
    exec: (ctx) => { const [mode, tool] = colorBrush(ctx); const was = brushOf(ctx.doc, mode, tool); const second = ctx.doc.drawing?.secondColor ?? [1, 1, 1]; (ctx.doc.drawing ??= {}).secondColor = [...was.color]; setBrush(ctx.doc, mode, tool, { color: [...second] }); return undefined; },
  });
  register({
    id: 'ui.eyedropper_grease_pencil_color', en: 'Grease Pencil Eyedropper', ko: '그리스 펜슬 색 집기', icon: 'eyedropper', picks: true, poll: (ctx) => ['PAINT_GPENCIL', 'VERTEX_GPENCIL'].includes(ctx.doc.mode) && Boolean(drawingOf(ctx)),
    props: [choice('mode', 'Mode', '방식', 'MATERIAL', ['MATERIAL', 'PALETTE', 'BRUSH']), { ...choice('material_mode', 'Material Mode', '재질에 쓸 곳', 'STROKE', ['STROKE', 'FILL', 'BOTH']), when: (p) => p.mode === 'MATERIAL' }, given('location', [0, 0], 'any'), ANY('color', null)],
    exec: (ctx, p) => {
      const color = (p.color ?? ctx.screenColor?.(p.location) ?? null)?.slice(0, 3);
      if (!color) return 'CANCELLED';
      const { doc } = ctx;
      const obj = drawingOf(ctx);
      if (p.mode === 'PALETTE') { addSwatch(doc, 'VERTEX', color); return undefined; }
      if (p.mode === 'BRUSH') { const [mode, tool] = colorBrush(ctx) ?? ['PAINT', 'DRAW']; setBrush(doc, mode, tool, { color }); return undefined; }
      const near = (a) => a?.every((x, k) => Math.abs(x - color[k]) < 1e-4);
      const [line, fill] = [p.material_mode !== 'FILL', p.material_mode !== 'STROKE'];
      // A material that looks just so already is taken up instead of making another.
      const held = (obj.materials ?? []).findIndex((id) => { const gp = doc.materials.find((m) => m.id === id)?.gp; return gp && (gp.showStroke !== false) === line && Boolean(gp.showFill) === fill && (!line || near(gp.color)) && (!fill || near(gp.fillColor)); });
      if (held >= 0) obj.data.activeMaterial = held;
      else obj.data.activeMaterial = newSlot(doc, obj, line && fill ? 'Stroke and Fill' : fill ? 'Fill' : 'Stroke', { showStroke: line, color: [...color], alpha: 1, showFill: fill, fillColor: [...color], fillAlpha: 1 });
      return undefined;
    },
  });
}
/** The brush in hand that lays down a colour, as [mode, tool]. */
export function colorBrush(ctx) {
  const mode = brushMode(ctx);
  if (!mode) return null;
  const tool = brushTool(ctx.doc, mode);
  return 'color' in GP_BRUSHES[mode][tool].settings ? [mode, tool] : null;
}
/** Which brush a stroke is drawn with and how, from the way it was asked for. */
export function strokeWay(ctx, { mode: way = 'NORMAL', pen_flip = false, brush = '', settings = {} } = {}) {
  const mode = brushMode(ctx);
  let tool = brush || brushTool(ctx.doc, mode);
  const own = brushOf(ctx.doc, mode, tool);
  if (mode === 'PAINT' && (way === 'ERASE' || pen_flip)) tool = 'ERASE';
  const more = { ...settings };
  if (way === 'SMOOTH' && mode === 'SCULPT') { tool = 'SMOOTH'; more.size ??= own.size; } else if (way === 'SMOOTH' && (mode === 'VERTEX' || mode === 'WEIGHT')) { tool = 'BLUR'; more.size ??= own.size; }
  return { mode, tool, invert: (way === 'INVERT') !== (mode !== 'PAINT' && (pen_flip || way === 'ERASE')), given: more };
}
