// Brushes of drawings: what each can do and how it is set, and a stroke of one over what is drawn, sample by sample.
import { layerOpen } from './gpencildata.js';
import { strokesAt } from './gpencil.js';
import * as E from './gpenciledit.js';
import { eraseRound, inOutline } from './gpencilcut.js';
import { newPlaces } from './gpencilland.js';
import { cutStroke } from './gpenciledit.js';
import { evenOut, needed, offLine, radiusAt, setRadii, strengthAt } from './gpencilstroke.js';
import { sight } from './gpencilplane.js';
import { hsvToRgb, rgbToHsv } from './paintcolor.js';
import { clipStrokes, drawingOf, slotFor } from './gpencileditops.js';

const T = (en, ko, def, more = {}) => ({ en, ko, def, ...more });
const num = (en, ko, def, min, max, step, more) => T(en, ko, def, { min, max, step, ...more });
const pick = (en, ko, def, options, more) => T(en, ko, def, { options, ...more });
const size = (def) => num('Radius', '반지름', def, 1, 500, 1, { int: true, suffix: ' px' });
const strength = (def) => num('Strength', '세기', def, 0, 1, 0.05);
const pen = (key, def = true) => (key === 'size' ? T('Pen Pressure Sets the Radius', '필압으로 반지름 바꾸기', def) : T('Pen Pressure Sets the Strength', '필압으로 세기 바꾸기', def));
const pens = { pressureSize: pen('size'), pressureStrength: pen('strength') };
const brushColor = T('Color', '색', [0.8, 0.2, 0.1], { color: true });
const on = (en, ko) => pick(en, ko, 'BOTH', ['STROKE', 'FILL', 'BOTH']);
const vertexCommon = { size: size(40), strength: strength(0.6), ...pens };
const sculptCommon = { size: size(50), strength: strength(0.5), ...pens, invert: T('Invert', '반대로', false) };
const affects = { usePosition: T('Affect Position', '위치 바꾸기', true), useStrength: T('Affect Strength', '불투명도 바꾸기', false), useThickness: T('Affect Thickness', '두께 바꾸기', false), useUV: T('Affect UV', 'UV 바꾸기', false) };
const share = (en, ko) => num(en, ko, 0, 0, 1, 0.05);

/** All brushes by what they are for; each setting with its default. */
export const GP_BRUSHES = {
  PAINT: {
    DRAW: { en: 'Draw', ko: '그리기', icon: 'gpencil', settings: {
      unit: pick('Radius Unit', '반지름 단위', 'SCENE', ['VIEW', 'SCENE']), size: size(10), radius: num('Radius', '반지름', 0.01, 0.0001, 10, 0.001), strength: strength(1), pressureSize: pen('size'), pressureStrength: pen('strength', false),
      softness: share('Softness', '가장자리 부드러움'), caps: pick('Caps', '끝 모양', 'ROUND', ['ROUND', 'FLAT']), smooth: num('Smooth While Drawing', '그리면서 다듬기', 0.35, 0, 1, 0.05),
      stabilize: T('Stabilize Stroke', '손떨림 줄이기', false), stabilizeRadius: num('Stabilizer Radius', '손떨림 줄임 반지름', 35, 1, 200, 5, { int: true, suffix: ' px' }), stabilizeFactor: num('Stabilizer Factor', '손떨림 줄임 정도', 0.75, 0, 0.99, 0.05),
      postSmooth: share('Smooth Afterwards', '그린 뒤 다듬기'), postSteps: num('Smoothing Steps', '다듬기 반복', 1, 1, 100, 1, { int: true }), subdivide: num('Subdivision Steps', '세분 단계', 0, 0, 3, 1, { int: true }), simplify: num('Simplify', '단순화', 0, 0, 20, 0.1, { suffix: ' px' }), trim: T('Trim Ends', '삐져나온 끝 자르기', false),
      colorMode: pick('Color From', '색 출처', 'MATERIAL', ['MATERIAL', 'VERTEX']), color: brushColor, colorFactor: num('Color Amount', '색 정도', 1, 0, 1, 0.05), colorOn: on('Color Goes To', '색을 칠할 곳'),
      jitter: share('Jitter', '흔들림'), randomRadius: share('Random Radius', '무작위 반지름'), randomStrength: share('Random Strength', '무작위 세기'), randomTurn: share('Random Rotation', '무작위 회전'), randomHue: share('Random Hue', '무작위 색조'), randomSaturation: share('Random Saturation', '무작위 채도'), randomValue: share('Random Value', '무작위 명도'),
      angle: num('Pen Angle', '펜 각도', 0, -90, 90, 5, { suffix: '°' }), angleFactor: share('Pen Angle Factor', '펜 각도 정도'),
    } },
    ERASE: { en: 'Erase', ko: '지우기', icon: 'eraser', settings: { eraser: pick('Eraser', '지우는 방식', 'HARD', ['SOFT', 'HARD', 'STROKE']), size: size(30), strength: strength(1), pressureSize: pen('size'), pressureStrength: pen('strength'), keepCaps: T('Keep Caps', '끝 모양 유지', false), activeLayer: T('Active Layer Only', '활성 레이어만', false) } },
    FILL: { en: 'Fill', ko: '채우기', icon: 'fill', settings: { direction: pick('Direction', '방향', 'NORMAL', ['NORMAL', 'INVERT']), boundary: pick('Boundary', '경계', 'VISIBLE', ['VISIBLE', 'ACTIVE', 'ABOVE', 'BELOW', 'ALL_ABOVE', 'ALL_BELOW']), gap: num('Close Gaps', '틈 메우기', 0.05, 0, 10, 0.01), dilate: num('Dilate', '넓히기', 1, -40, 40, 1, { int: true }), simplify: num('Simplify', '단순화', 0.7, 0, 10, 0.1), precision: num('Precision', '정밀도', 1, 0.1, 5, 0.1), under: T('Draw Behind', '뒤에 그리기', true), strength: strength(1) } },
    TINT: { en: 'Tint', ko: '물들이기', icon: 'color', settings: { ...vertexCommon, color: brushColor, target: on('Goes To', '칠할 곳') } },
  },
  SCULPT: {
    SMOOTH: { en: 'Smooth', ko: '부드럽게', icon: 'smooth', settings: { ...sculptCommon, ...affects } },
    THICKNESS: { en: 'Thickness', ko: '두께', icon: 'radius', settings: sculptCommon },
    STRENGTH: { en: 'Strength', ko: '불투명도', icon: 'opacity', settings: sculptCommon },
    RANDOMIZE: { en: 'Randomize', ko: '흩뜨리기', icon: 'select-random', settings: { ...sculptCommon, ...affects } },
    GRAB: { en: 'Grab', ko: '잡기', icon: 'tool-move', settings: sculptCommon },
    PUSH: { en: 'Push', ko: '밀기', icon: 'curve-path', settings: sculptCommon },
    TWIST: { en: 'Twist', ko: '비틀기', icon: 'tool-rotate', settings: sculptCommon },
    PINCH: { en: 'Pinch', ko: '꼬집기', icon: 'merge', settings: sculptCommon },
    CLONE: { en: 'Clone', ko: '복제 붙이기', icon: 'paste', settings: { size: size(50), strength: strength(1), pressureSize: pen('size', false), cloneScale: T('Fit to the Radius', '반지름에 맞추기', false) } },
  },
  VERTEX: {
    DRAW: { en: 'Draw', ko: '그리기', icon: 'vertex-paint', settings: { ...vertexCommon, color: brushColor, target: on('Goes To', '칠할 곳') } },
    BLUR: { en: 'Blur', ko: '흐리기', icon: 'smooth', settings: { ...vertexCommon, target: on('Goes To', '칠할 곳') } },
    AVERAGE: { en: 'Average', ko: '평균', icon: 'merge', settings: { ...vertexCommon, target: on('Goes To', '칠할 곳') } },
    SMEAR: { en: 'Smear', ko: '문지르기', icon: 'curve-path', settings: { ...vertexCommon, target: on('Goes To', '칠할 곳') } },
    REPLACE: { en: 'Replace', ko: '바꾸기', icon: 'material', settings: { size: size(40), pressureSize: pen('size'), color: brushColor, target: on('Goes To', '칠할 곳') } },
  },
  WEIGHT: {
    DRAW: { en: 'Draw', ko: '그리기', icon: 'mod-weight', settings: { ...vertexCommon, weight: num('Weight', '가중치', 1, 0, 1, 0.05) } },
    BLUR: { en: 'Blur', ko: '흐리기', icon: 'smooth', settings: vertexCommon },
    AVERAGE: { en: 'Average', ko: '평균', icon: 'merge', settings: vertexCommon },
    SMEAR: { en: 'Smear', ko: '문지르기', icon: 'curve-path', settings: vertexCommon },
  },
};
const MODES = { PAINT_GPENCIL: 'PAINT', SCULPT_GPENCIL: 'SCULPT', VERTEX_GPENCIL: 'VERTEX', WEIGHT_GPENCIL: 'WEIGHT' };
export const brushMode = (ctx) => (drawingOf(ctx) ? MODES[ctx.doc.mode] ?? null : null);
/** Which brush a mode has in hand. */
export const brushTool = (doc, mode) => { const name = doc.drawing?.tools?.[mode]; return name in GP_BRUSHES[mode] ? name : Object.keys(GP_BRUSHES[mode])[0]; };
export const setBrushTool = (doc, mode, tool) => { (doc.drawing ??= {}).tools = { ...doc.drawing.tools, [mode]: tool }; };
export const brushOf = (doc, mode, tool = brushTool(doc, mode)) => ({ ...Object.fromEntries(Object.entries(GP_BRUSHES[mode][tool].settings).map(([k, s]) => [k, Array.isArray(s.def) ? [...s.def] : s.def])), ...(doc.drawing?.brushes?.[`${mode}.${tool}`] ?? {}) });
export function setBrush(doc, mode, tool, changes) { const all = ((doc.drawing ??= {}).brushes ??= {}); all[`${mode}.${tool}`] = { ...all[`${mode}.${tool}`], ...changes }; }

const dice = (seed) => { let a = (seed * 2654435761 + 1013904223) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const bell = (d, r) => { const x = 1 - d / r; return x <= 0 ? 0 : x * x * (3 - 2 * x); };
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;

/** The layer new strokes go to; a drawing of its own is begun at this frame on a layer that holds them by frames. Null when it may not be drawn on. */
export function layerToDraw(ctx) {
  const { data } = drawingOf(ctx);
  if (!data.layers.length) { data.layers.push({ name: 'Layer', hide: false, color: [0, 0, 0], strokes: [] }); data.activeLayer = 0; delete data.activeGroup; }
  const layer = data.activeGroup ? null : data.layers[data.activeLayer];
  if (!layer || !layerOpen(data, layer)) return null;
  const { frame } = ctx.doc;
  const set = ctx.doc.drawing ?? {};
  if (!layer.keyed) return { layer, at: frame };
  const at = E.drawingFrame(layer, frame);
  if (at === frame || set.keepKey) return { layer, at };
  if (set.additive) layer.strokes.push(...structuredClone(strokesAt(layer, frame)).map((s) => ({ ...s, frame })));
  return { layer, at: frame };
}
/** Puts a stroke on a layer as the drawing settings say: in front or behind, with the active group's weight. */
export function putStroke(ctx, { layer, at }, stroke, behind = Boolean(ctx.doc.drawing?.behind)) {
  const { data } = drawingOf(ctx);
  stroke.frame = at;
  if (ctx.doc.drawing?.addWeight && data.groups?.length) { const { weight } = brushOf(ctx.doc, 'WEIGHT', 'DRAW'); if (weight > 0) stroke.weights = { ...stroke.weights, [groupToPaint(data)]: stroke.points.map(() => weight) }; }
  if (layer.blanks?.includes(at)) { layer.blanks = layer.blanks.filter((f) => f !== at); if (!layer.blanks.length) delete layer.blanks; }
  if (behind) layer.strokes.unshift(stroke); else layer.strokes.push(stroke);
  return stroke;
}
/** What every new stroke starts with: its material, its caps and its colour (as `tint`). */
export function strokeLook(ctx, b, random = () => 0.5) {
  const obj = drawingOf(ctx);
  const out = {};
  if (b.material && ctx.doc.materials.some((m) => m.id === b.material)) out.material = slotFor(obj, b.material);
  else if (obj.materials?.length && obj.data.activeMaterial) out.material = Math.min(obj.data.activeMaterial, obj.materials.length - 1);
  if (b.caps === 'ROUND') { out.startCap = 'ROUND'; out.endCap = 'ROUND'; }
  if (b.softness) out.softness = b.softness;
  if (b.colorMode === 'VERTEX') {
    const [h, s, v] = rgbToHsv(b.color);
    const apart = (x, by) => x + (random() * 2 - 1) * by;
    const rgb = b.randomHue || b.randomSaturation || b.randomValue ? hsvToRgb([(apart(h, b.randomHue * 0.5) + 1) % 1, clamp(apart(s, b.randomSaturation)), clamp(apart(v, b.randomValue))]) : b.color;
    out.tint = [...rgb, b.colorFactor];
  }
  return out;
}
const even = (list, factor, rounds) => (factor > 0 && list.length > 2 ? evenOut(list, rounds, () => factor) : list);

/** Drawing a line: every sample makes it anew from all there is, so that it can be seen while it is drawn. */
function drawRun(ctx, view, b, guide = false) {
  const target = layerToDraw(ctx);
  if (!target) return null;
  const obj = drawingOf(ctx);
  const land = newPlaces(ctx, obj, view);
  const held = [];
  const random = dice(obj.data.layers.reduce((n, l) => n + l.strokes.length, 1));
  const { tint, ...rest } = strokeLook(ctx, b, random);
  const noise = [];
  const { scale } = land;
  const screen = b.unit === 'VIEW';
  let stroke = null;
  let pulled = null;
  const build = (last) => {
    let xy = even(held.map((p) => [p.x, p.y]), b.smooth, Math.max(1, Math.round(b.smooth * 10)));
    let keep = held.map((_, i) => i);
    if (last) {
      xy = even(xy, b.postSmooth, b.postSteps);
      if (b.simplify > 0 && xy.length > 2) { const flat = xy.map(([x, y]) => [x, y, 0]); const use = needed(xy.length, b.simplify, (i, j, k) => offLine(flat[k], flat[i], flat[j])); keep = keep.filter((i) => use[i]); }
    }
    const [points, radii, strong, turns] = [[], [], [], []];
    for (const i of keep) {
      const s = held[i];
      const k = noise[i];
      const full = screen ? b.size : b.radius;
      let r = full * (b.pressureSize ? s.pressure : 1) * (1 - b.randomRadius * k[0]);
      if (b.angleFactor && xy.length > 1) { const [p, q] = [xy[Math.max(0, i - 1)], xy[Math.min(xy.length - 1, i + 1)]]; const way = Math.atan2(p[1] - q[1], q[0] - p[0]); r *= 1 - b.angleFactor * (1 - Math.abs(Math.sin(way - (b.angle * Math.PI) / 180))); }
      const reach = screen ? b.size : b.radius / Math.max(1e-9, view.pixel(points.at(-1) ?? land.middle) * scale);
      const at = land.at(xy[i][0] + (k[1] * 2 - 1) * b.jitter * reach, xy[i][1] + (k[2] * 2 - 1) * b.jitter * reach, b.smooth || b.jitter ? null : s.at);
      points.push(at);
      radii.push(Math.max(1e-6, screen ? r * view.pixel(at) : r / scale));
      strong.push(clamp(b.strength * (b.pressureStrength ? s.pressure : 1) * (1 - b.randomStrength * k[3])));
      turns.push((k[4] * 2 - 1) * b.randomTurn * Math.PI);
    }
    const made = { ...rest, ...(guide ? { guide: true } : {}), points, width: Math.max(...radii) / 0.005 };
    if (radii.some((r) => Math.abs(r - radii[0]) > 1e-9)) setRadii(made, radii);
    if (strong.some((x) => x < 1)) made.strength = strong;
    if (b.randomTurn) made.turns = turns;
    if (tint && b.colorOn !== 'FILL') made.colors = points.map(() => [...tint]);
    if (tint && b.colorOn !== 'STROKE') made.fillTint = [...tint];
    if (!last) return made;
    for (let n = 0; n < b.subdivide; n++) cutStroke(made, made.points.map(() => true), 1);
    return b.trim ? trimEnds(made, view) : made;
  };
  return {
    add(s) {
      let { x, y } = s;
      if (b.stabilize && !s.straight && pulled) {
        // The tip is pulled along on a string, and follows the rest of the way only in part.
        if (Math.hypot(x - pulled[0], y - pulled[1]) < b.stabilizeRadius) return;
        [x, y] = [mix(x, pulled[0], b.stabilizeFactor), mix(y, pulled[1], b.stabilizeFactor)];
      }
      if (s.straight && held.length > 1) held.length = 1;
      if (held.length && Math.hypot(x - held.at(-1).x, y - held.at(-1).y) < 0.5) return;
      pulled = [x, y];
      held.push({ ...s, x, y });
      while (noise.length < held.length) noise.push(Array.from({ length: 5 }, random));
      const made = build(false);
      if (stroke) E.become(stroke, { ...stroke, ...made, frame: stroke.frame }); else stroke = putStroke(ctx, target, made);
    },
    finish() {
      if (!stroke) return false;
      const { weights } = stroke;
      const made = build(true);
      E.become(stroke, { ...made, frame: stroke.frame, ...(weights ? { weights: Object.fromEntries(Object.entries(weights).map(([g, w]) => [g, made.points.map(() => w[0])])) } : {}) });
      return true;
    },
  };
}
/** A line that crosses itself near its ends loses what sticks out. */
function trimEnds(s, view) {
  const at = s.points.map((p) => view.project(p));
  const n = at.length;
  const meets = (a, b, c, d) => { const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0; };
  let best = null;
  for (let i = 0; i < n - 1; i++) for (let j = n - 2; j > i + 1; j--) { const out = i + (n - 2 - j); if ((!best || out < best.out) && meets(at[i], at[i + 1], at[j], at[j + 1])) best = { i, j, out }; }
  if (!best || best.out > n / 2) return s;
  const out = { ...s };
  for (const k of ['points', 'pressure', 'strength', 'colors', 'turns']) if (s[k]) out[k] = s[k].slice(best.i + 1, best.j + 1);
  return out;
}

/** The strokes a brush may work on: of open layers, under the masks of the sculpting settings. */
function reachable(ctx, mode, first) {
  const obj = drawingOf(ctx);
  const { data } = obj;
  const set = ctx.doc.drawing ?? {};
  let list = E.drawingsOf(ctx, obj);
  if (mode !== 'SCULPT') return list;
  const only = (may) => { list = list.map((d) => ({ ...d, strokes: d.strokes.filter(may) })); };
  if (set.maskActiveLayer) list = list.filter((d) => d.layer === data.layers[data.activeLayer]);
  if (set.maskActiveMaterial) only((s) => (s.material ?? 0) === (data.activeMaterial ?? 0));
  if (first && set.maskLayer) list = list.filter((d) => first.layers.has(d.layer));
  if (first && set.maskMaterial) only((s) => first.materials.has(s.material ?? 0));
  if (first && set.maskStroke) only((s) => first.strokes.has(s));
  return list;
}

/**
 * A brush going over what is drawn: { add(sample), finish() }, or null when it cannot. A sample is { x, y, pressure, at } in pixels from the top left;
 * `at`: the very place, in the drawing's own space.
 */
export function openBrush(ctx, { mode = brushMode(ctx), tool = mode && brushTool(ctx.doc, mode), invert = false, view = null, given = {} } = {}) {
  const obj = drawingOf(ctx);
  if (!obj || !mode) return null;
  view ??= sight(ctx, obj);
  const b = { ...brushOf(ctx.doc, mode, tool), ...given };
  if (b.invert) invert = !invert;
  if (mode === 'PAINT' && tool === 'DRAW') return drawRun(ctx, view, b);
  if (mode === 'PAINT' && tool === 'FILL') return drawRun(ctx, view, { ...brushOf(ctx.doc, 'PAINT', 'DRAW'), pressureSize: false, colorMode: 'MATERIAL', strength: 1 }, true);
  if (mode === 'SCULPT' && tool === 'CLONE') return cloneRun(ctx, view, b);
  const { data } = obj;
  const may = data.selectedOnly && mode !== 'PAINT' ? (s, i) => E.knotPicked(s, i) : null;
  const group = mode === 'WEIGHT' ? groupToPaint(data) : null;
  if (mode === 'WEIGHT' && data.lockedGroups?.includes(group)) return null;
  const share = E.frameShare(data, ctx.doc.frame);
  let first = null;
  let before = null;
  let held = null;
  let changed = false;
  let spot = 0;
  /** How much each point of a stroke takes of the brush at a place. */
  const reach = (t, c, radius, full) => { const power = full * (mode === 'PAINT' ? 1 : share(t.frame ?? 0)); const at = t.points.map((p) => view.project(p)); return { t, at, w: at.map(([x, y, deep], i) => (deep > 0 && (!may || may(t, i)) ? bell(Math.hypot(x - c.x, y - c.y), radius) * power : 0)) }; };

  const dab = (s, from) => {
    const radius = Math.max(1, b.size * (b.pressureSize ? s.pressure : 1));
    const power = (b.strength ?? 1) * (b.pressureStrength ? s.pressure : 1);
    const delta = from ? [s.x - from.x, s.y - from.y] : [0, 0];
    if (!first && mode === 'SCULPT') {
      first = { layers: new Set(), materials: new Set(), strokes: new Set() };
      for (const d of reachable(ctx, mode, null)) for (const t of d.strokes) if (reach(t, s, radius, 1).w.some((k) => k > 0)) { first.layers.add(d.layer); first.materials.add(t.material ?? 0); first.strokes.add(t); }
    }
    const list = reachable(ctx, mode, first);
    if (mode === 'PAINT' && tool === 'ERASE') {
      const active = data.layers[data.activeLayer];
      for (const d of list) {
        if (b.activeLayer && d.layer !== active) continue;
        const out = eraseRound(d.strokes, view, [s.x, s.y], radius, { mode: b.eraser, strength: power, caps: b.keepCaps });
        if (out) { changed = true; E.replaceStrokes(d.layer, d.strokes, out.flat(), out.flatMap((x, i) => x.map(() => d.strokes[i]))); }
      }
      return;
    }
    if (mode === 'SCULPT' && tool === 'GRAB') {
      held ??= list.flatMap((d) => d.strokes).map((t) => reach(t, from ?? s, radius, power)).filter((r) => r.w.some((k) => k > 0));
      if (from && (delta[0] || delta[1])) for (const { t, w } of held) w.forEach((k, i) => { if (k > 0) { shove(view, t, i, delta[0] * k, delta[1] * k); changed = true; } });
      return;
    }
    const work = [];
    const paints = mode === 'VERTEX' || tool === 'TINT';
    for (const d of list) for (const t of d.strokes) {
      const row = reach(t, tool === 'PUSH' && from ? from : s, radius, power);
      row.any = row.w.some((k) => k > 0);
      row.fills = paints && b.target !== 'STROKE' && (!may || E.picked(t)) && row.at.length > 2 && inOutline(row.at, s.x, s.y);
      if (row.any || row.fills) work.push(row);
    }
    spot++;
    const did = mode === 'SCULPT' ? sculptDab(tool, work, { s, delta, moved: Boolean(from), view, b, sign: invert ? -1 : 1, radius, spot })
      : mode === 'WEIGHT' ? weightDab(tool, work, { group, target: b.weight ?? 1, invert: invert !== Boolean(data.weightSubtract), delta, data })
        : colorDab(mode === 'PAINT' ? 'DRAW' : tool, work, { b, invert, power, delta });
    changed = changed || did;
  };
  return {
    add(s) {
      const from = before;
      before = s;
      if (!from || tool === 'GRAB') { dab(s, from); return; }
      // Long jumps of the pointer are walked in steps, so that a quick stroke works like a slow one.
      const n = Math.max(1, Math.ceil(Math.hypot(s.x - from.x, s.y - from.y) / Math.max(2, b.size * 0.2)));
      let was = from;
      for (let k = 1; k <= n; k++) { const now = { ...s, x: mix(from.x, s.x, k / n), y: mix(from.y, s.y, k / n), pressure: mix(from.pressure, s.pressure, k / n) }; dab(now, was); was = now; }
    },
    finish: () => changed,
  };
}
/** The group weights are painted into; made when there is none. */
export const groupToPaint = (data) => { if (!data.groups?.length) { data.groups = ['Group']; data.paintGroup = 'Group'; } return data.groups.includes(data.paintGroup) ? data.paintGroup : data.groups[0]; };

/** Moves a point by pixels, its handles with it. */
function shove(view, t, i, dx, dy) {
  const was = t.points[i];
  const q = view.project(was);
  const now = view.onPlane(q[0] + dx, q[1] + dy, was);
  t.points[i] = now;
  if (t.handles) t.handles[i] = t.handles[i].map((h) => h.map((x, k) => x + now[k] - was[k]));
}
function sculptDab(tool, work, { s, delta: [dx, dy], moved, view, b, sign, radius, spot }) {
  if (tool === 'PUSH' && !moved) return false;
  for (const { t, at, w } of work) {
    const each = (fn) => w.forEach((k, i) => { if (k > 0) fn(k, i); });
    const radii = tool === 'THICKNESS' || b.useThickness ? t.points.map((_, i) => radiusAt(t, i)) : null;
    if (tool === 'SMOOTH') {
      if (t.points.length < 3) continue;
      const smooth = (values) => evenOut(values, 2, (i) => w[i], { closed: Boolean(t.cyclic) });
      if (b.usePosition) { const was = t.points; t.points = smooth(was); if (t.handles) t.handles = t.handles.map((h, i) => h.map((q) => q.map((x, k) => x + t.points[i][k] - was[i][k]))); }
      if (b.useThickness) setRadii(t, smooth(radii));
      if (b.useStrength) t.strength = smooth(t.points.map((_, i) => strengthAt(t, i)));
      if (b.useUV && t.turns) t.turns = smooth(t.turns);
    } else if (tool === 'THICKNESS') setRadii(t, radii.map((r, i) => (w[i] ? Math.max(0, r + sign * w[i] * view.pixel(t.points[i])) : r)));
    else if (tool === 'STRENGTH') t.strength = t.points.map((_, i) => clamp(strengthAt(t, i) + sign * w[i] * 0.125));
    else if (tool === 'RANDOMIZE') {
      const random = dice(spot * 977 + t.points.length * 31 + Math.round(t.points[0][0] * 1e4));
      const r = t.points.map(() => [0, 1, 2, 3].map(() => random() * 2 - 1));
      if (b.usePosition) each((k, i) => shove(view, t, i, r[i][0] * k * radius * 0.1, r[i][1] * k * radius * 0.1));
      if (b.useThickness) setRadii(t, radii.map((x, i) => Math.max(0, x * (1 + r[i][2] * w[i] * 0.5))));
      if (b.useStrength) t.strength = t.points.map((_, i) => clamp(strengthAt(t, i) + r[i][3] * w[i] * 0.25));
      if (b.useUV) t.turns = t.points.map((_, i) => (t.turns?.[i] ?? 0) + r[i][2] * w[i] * 0.5);
    } else if (tool === 'PUSH') each((k, i) => shove(view, t, i, dx * k, dy * k));
    else if (tool === 'TWIST') each((k, i) => { const a = k * sign * 0.05; const [x, y] = [at[i][0] - s.x, at[i][1] - s.y]; shove(view, t, i, x * Math.cos(a) + y * Math.sin(a) - x, y * Math.cos(a) - x * Math.sin(a) - y); });
    else if (tool === 'PINCH') each((k, i) => shove(view, t, i, ((s.x - at[i][0]) * k * k * sign) / 10, ((s.y - at[i][1]) * k * k * sign) / 10));
  }
  return work.length > 0;
}
/** The middle of values by weight: rows [value, share]. */
const average = (rows) => { let sum = 0; let out = null; for (const [value, k] of rows) { sum += k; out = out ? out.map((x, i) => x + value[i] * k) : value.map((x) => x * k); } return sum > 0 ? out.map((x) => x / sum) : null; };
/** What a point picks up when the brush drags values along: the value its line had where the brush came from. */
function dragged(at, i, delta, value) {
  const [x, y] = [at[i][0] - delta[0], at[i][1] - delta[1]];
  let [best, near] = [i, Infinity];
  for (const j of [i, i - 1, i + 1, i - 2, i + 2]) { if (!at[j]) continue; const d = Math.hypot(at[j][0] - x, at[j][1] - y); if (d < near - 1e-9) { near = d; best = j; } }
  return value(best);
}
const spread = (tool, { at, w }, value, delta, mean) => at.map((_, i) => {
  const now = value(i);
  if (!(w[i] > 0)) return now;
  const to = tool === 'AVERAGE' ? mean : tool === 'SMEAR' ? dragged(at, i, delta, value) : average([i - 1, i, i + 1].filter((j) => at[j]).map((j) => [value(j), 1]));
  return to ? now.map((x, k) => mix(x, to[k], w[i])) : now;
});
function weightDab(tool, work, { group, target, invert, delta, data }) {
  const value = (t) => (i) => [t.weights?.[group]?.[i] ?? 0];
  const mean = tool === 'AVERAGE' ? average(work.flatMap(({ t, w }) => w.flatMap((k, i) => (k > 0 ? [[value(t)(i), k]] : [])))) : null;
  for (const row of work) {
    const { t, w } = row;
    const now = value(t);
    const next = tool === 'DRAW' ? w.map((k, i) => clamp(mix(now(i)[0], invert ? 1 - target : target, k))) : spread(tool, row, now, delta, mean).map((x) => x[0]);
    (t.weights ??= {})[group] = next;
    if (!data.autoNormalize || data.groups.length < 2) continue;
    const held = (g) => data.lockedGroups?.includes(g);
    const free = data.groups.filter((g) => g !== group && !held(g) && t.weights[g]);
    w.forEach((k, i) => {
      if (!(k > 0)) return;
      const sum = free.reduce((n, g) => n + t.weights[g][i], 0);
      const left = Math.max(0, 1 - next[i] - data.groups.filter(held).reduce((n, g) => n + (t.weights[g]?.[i] ?? 0), 0));
      if (sum > 0) for (const g of free) t.weights[g][i] *= left / sum;
    });
  }
  return work.length > 0;
}
function colorDab(tool, work, { b, invert, delta, power }) {
  const color = (t) => (i) => t.colors?.[i] ?? [0, 0, 0, 0];
  const mean = tool === 'AVERAGE' ? average(work.flatMap(({ t, w }) => w.flatMap((k, i) => (k > 0 && color(t)(i)[3] > 0 ? [[color(t)(i), k]] : [])))) : null;
  // Colour laid over colour: it covers more and more, and what there was shines through less.
  const over = (c, k) => { const a = c[3] + (1 - c[3]) * k; return a > 0 ? [...[0, 1, 2].map((j) => mix(c[j], b.color[j], c[3] > 0 ? k / a : 1)), a] : c; };
  const thin = (c, k) => [...c.slice(0, 3), Math.max(0, c[3] - k)];
  const replaced = (c) => (c[3] > 0 ? [...b.color, c[3]] : c);
  let any = false;
  for (const row of work) {
    const { t, w } = row;
    if (b.target !== 'FILL' && row.any) {
      const now = color(t);
      const next = tool === 'DRAW' ? w.map((k, i) => (k > 0 ? (invert ? thin : over)(now(i), k) : now(i))) : tool === 'REPLACE' ? w.map((k, i) => (k > 0 ? replaced(now(i)) : now(i))) : spread(tool, row, now, delta, mean);
      if (next.some((c) => c[3] > 0)) t.colors = next; else delete t.colors;
      any = true;
    }
    if (row.fills && tool !== 'SMEAR') {
      const c = t.fillTint ?? [0, 0, 0, 0];
      const towards = () => mean ?? average((t.colors ?? []).filter((q) => q[3] > 0).map((q) => [q, 1])) ?? c;
      const to = tool === 'DRAW' ? (invert ? thin : over)(c, power) : tool === 'REPLACE' ? replaced(c) : towards().map((x, k) => mix(c[k], x, power));
      if (to[3] > 0) t.fillTint = to; else delete t.fillTint;
      any = true;
    }
  }
  return any;
}

/** Lays down what was copied, its middle under the pointer. */
function cloneRun(ctx, view, b) {
  const copied = clipStrokes();
  const target = copied.length ? layerToDraw(ctx) : null;
  if (!target) return null;
  const land = newPlaces(ctx, drawingOf(ctx), view);
  const all = copied.flatMap((s) => s.points.map((p) => view.project(p)));
  const [x0, x1, y0, y1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  const fit = b.cloneScale ? (2 * b.size) / Math.max(1, x1 - x0, y1 - y0) : 1;
  let made = null;
  return {
    add(s) {
      made ??= copied.map((c) => putStroke(ctx, target, structuredClone(c), false));
      const put = (p) => { const q = view.project(p); return land.at(s.x + (q[0] - (x0 + x1) / 2) * fit, s.y + (q[1] - (y0 + y1) / 2) * fit); };
      made.forEach((t, n) => {
        const c = copied[n];
        t.points = c.points.map(put);
        if (c.handles) t.handles = c.handles.map((h) => h.map(put));
        if (fit !== 1) setRadii(t, c.points.map((_, i) => radiusAt(c, i) * fit));
        if (b.strength < 1) t.strength = c.points.map((_, i) => strengthAt(c, i) * b.strength);
      });
    },
    finish: () => Boolean(made),
  };
}
