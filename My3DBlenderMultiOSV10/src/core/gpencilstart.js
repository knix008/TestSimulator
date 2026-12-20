// New drawings: empty, with a first stroke or a picture to start from, set up for line art, or traced from an image.
import { bool, choice, given, int, num, vec } from './opprops.js';
import { activeObject, addObject, defaultMaterial, getObject, selectOnly, worldMatrix } from './doc.js';
import { layerOpen } from './gpencildata.js';
import { createGPModifier } from './gpencil.js';
import { TURNS, traceImage } from './gpenciltrace.js';
import { isRunning } from './runningimages.js';
import { slotFor } from './gpencileditops.js';
import { through } from './gpencilplane.js';
import './gpencilpresets.js';

const LINE = (color, alpha = 1) => ({ showStroke: true, color, alpha, showFill: false });
const FILL = (fillColor, fillAlpha = 1) => ({ showStroke: false, color: fillColor, showFill: true, fillColor, fillAlpha });
/** A material of a name for drawing with; one of that name that draws already is used again. */
export function drawingMaterial(doc, name, gp) {
  const found = doc.materials.find((m) => m.name === name && m.gp && JSON.stringify(m.gp) === JSON.stringify(gp));
  if (found) return found.id;
  const mat = defaultMaterial(name);
  mat.baseColor = [...(gp.showStroke ? gp.color : gp.fillColor)];
  mat.gp = structuredClone(gp);
  doc.materials.push(mat);
  return mat.id;
}
const round = (x) => Math.round(x * 1e4) / 1e4;
/** Part of an ellipse as points of the front plane, angles in half turns; a whole turn is closed by its stroke. */
function arc(cx, cz, rx, rz, { from = 0, to = 2, n = 24, tilt = 0 } = {}) {
  const count = n + (to - from > 1.999 ? 0 : 1);
  return Array.from({ length: count }, (_, i) => {
    const a = (from + ((to - from) * i) / n) * Math.PI;
    const [x, z] = [rx * Math.cos(a), rz * Math.sin(a)];
    return [round(cx + x * Math.cos(tilt) - z * Math.sin(tilt)), 0, round(cz + x * Math.sin(tilt) + z * Math.cos(tilt))];
  });
}
const line = (points, width, material, more = {}) => ({ points, width, material, startCap: 'ROUND', endCap: 'ROUND', ...more });

/** One stroke that swings and thins out at both ends. */
function firstStroke() {
  const n = 64;
  const points = Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [round(-1.25 + 2.5 * t), 0, round(0.55 * Math.sin(t * 2 * Math.PI) * (1 - 0.35 * t))]; });
  return line(points, 12, 0, { pressure: points.map((_, i) => round(0.15 + 0.85 * Math.sin((i / n) * Math.PI) ** 0.7)) });
}
/** A monkey's head seen from the front, made of plain round shapes: [fills, lines]. */
function monkey() {
  const both = (fn) => [fn(-1), fn(1)];
  const fill = (points, material) => ({ points, width: 1, cyclic: true, material });
  const fills = [
    ...both((s) => fill(arc(s * 1.02, 0.18, 0.4, 0.34, { tilt: s * 0.35 }), 3)), ...both((s) => fill(arc(s * 1.02, 0.17, 0.25, 0.2, { tilt: s * 0.35 }), 5)),
    fill(arc(0, 0.2, 0.82, 0.78, { n: 40 }), 3), fill(arc(0, -0.48, 0.5, 0.4, { n: 32 }), 3),
    ...both((s) => fill(arc(s * 0.3, 0.22, 0.28, 0.3), 1)), fill(arc(0, -0.42, 0.4, 0.28), 5), ...both((s) => fill(arc(s * 0.27, 0.2, 0.1, 0.12), 2)), ...both((s) => fill(arc(s * 0.24, 0.25, 0.03, 0.035, { n: 12 }), 1)),
  ];
  const ink = (points, width = 5, material = 0) => line(points, width, material, { pressure: points.map((_, i) => round(0.35 + 0.65 * Math.sin((i / (points.length - 1)) * Math.PI))) });
  const lines = [
    ink(arc(0, 0.2, 0.82, 0.78, { from: -0.08, to: 1.08, n: 40 }), 7), ink(arc(0, -0.48, 0.5, 0.4, { from: -1.02, to: 0.02 }), 7),
    ...both((s) => ink(arc(s * 1.02, 0.18, 0.4, 0.34, s < 0 ? { from: 0.3, to: 1.75, n: 28 } : { from: -0.75, to: 0.7, n: 28 }), 6)),
    ...both((s) => ink(arc(s * 0.3, 0.22, 0.28, 0.3, { from: 0.05, to: 0.95, n: 16 }), 6)), ...both((s) => ink(arc(s * 0.3, 0.22, 0.28, 0.3, { from: 1.15, to: 1.85, n: 12 }), 3)), ...both((s) => ink(arc(s * 0.32, 0.5, 0.3, 0.14, { from: 0.15, to: 0.85, n: 12 }), 8)),
    ...both((s) => ink(arc(s * 0.07, -0.3, 0.035, 0.025, { from: 0, to: 1, n: 8 }), 5)), ink(arc(0, -0.38, 0.28, 0.2, { from: 1.1, to: 1.9, n: 18 }), 6), ink(arc(0, 0.68, 0.24, 0.14, { from: 0.2, to: 0.8, n: 10 }), 6, 4),
    ...both((s) => ink(arc(s * 0.62, -0.1, 0.08, 0.2, s < 0 ? { from: 0.75, to: 1.25, n: 8 } : { from: -0.25, to: 0.25, n: 8 }), 5, 5)),
  ];
  return [fills, lines];
}
const layer = (name, strokes = []) => ({ name, hide: false, color: [0, 0, 0], strokes });

export const START_TYPES = ['EMPTY', 'STROKE', 'MONKEY', 'LINEART_SCENE', 'LINEART_COLLECTION', 'LINEART_OBJECT'];
/** A new drawing: its name, data and materials. `subject`: the object line art is made of, or whose collection is. */
export function newDrawing(doc, type, { subject = null } = {}) {
  const mat = (name, gp) => drawingMaterial(doc, name, gp);
  const black = () => mat('Black', LINE([0, 0, 0]));
  if (type === 'STROKE') return { name: 'Stroke', data: { layers: [layer('Color'), layer('Lines', [firstStroke()])], activeLayer: 1 }, materials: [black(), mat('White', LINE([1, 1, 1])), mat('Red', LINE([1, 0, 0])), mat('Green', LINE([0, 1, 0])), mat('Blue', LINE([0, 0, 1])), mat('Grey', FILL([0.214, 0.214, 0.214]))] };
  if (type === 'MONKEY') {
    const [fills, lines] = monkey();
    return { name: 'Suzanne', data: { layers: [layer('Fills', fills), layer('Lines', lines)], activeLayer: 1 }, materials: [black(), mat('Eyes', FILL([0.69, 0.48, 0.32])), mat('Pupils', FILL([0, 0, 0])), mat('Skin', FILL([0.51, 0.22, 0.06])), mat('Skin_light', LINE([0.82, 0.65, 0.36])), mat('Skin_shadow', { ...LINE([0.085, 0.068, 0.041], 0.5), showFill: true, fillColor: [0.084, 0.068, 0.041], fillAlpha: 0.3 })] };
  }
  const data = { layers: [layer('Layer')], activeLayer: 0 };
  if (!type.startsWith('LINEART')) return { name: 'GPencil', data, materials: [black()] };
  const m = createGPModifier('LINEART', true);
  m.sourceType = type.slice(8);
  m.layer = 'Layer';
  m.width = 0.5;
  if (m.sourceType === 'OBJECT') m.sourceObject = subject?.id ?? null;
  if (m.sourceType === 'COLLECTION') m.sourceCollection = subject?.collection ?? doc.activeCollection ?? null;
  data.modifiers = [m];
  return { name: 'LineArt', data, materials: [black()] };
}

/** The image an empty shows, or null. */
const shownImage = (doc, o) => (o?.type === 'EMPTY' && o.data?.display === 'IMAGE' ? doc.images.find((i) => i.id === o.data.image) ?? null : null);

export function registerStartOps(register) {
  const art = (p) => p.type.startsWith('LINEART') && !p.use_in_front;
  register({
    id: 'object.grease_pencil_add', en: 'Add Grease Pencil', ko: '그리스 펜슬 추가', icon: 'gpencil', category: 'add', poll: (ctx) => ctx.doc.mode === 'OBJECT',
    props: [
      choice('type', 'Type', '종류', 'EMPTY', START_TYPES), bool('use_in_front', 'In Front', '앞에 보이기', true), { ...num('stroke_depth_offset', 'Stroke Offset', '선 띄우기', 0.05, 0, 0.5, 0.01), when: art },
      bool('use_lights', 'Use Lights', '조명 받기', true), { ...choice('stroke_depth_order', 'Stroke Depth Order', '선 순서', '3D', ['2D', '3D']), when: art },
      num('radius', 'Radius', '반지름', 1, 0.001, 100, 0.1), choice('align', 'Align', '정렬', 'WORLD', ['WORLD', 'VIEW', 'CURSOR']), given('location', null, 'vec3'), vec('rotation', 'Rotation', '회전'), given('scale', null, 'vec3'),
    ],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const on = activeObject(doc);
      const { name, data, materials } = newDrawing(doc, p.type, { subject: on?.type === 'GPENCIL' ? null : on });
      if (p.use_lights) for (const l of data.layers) l.lights = true;
      data.depthOrder = art(p) ? p.stroke_depth_order : '2D';
      if (data.modifiers) data.modifiers[0].depthOffset = p.stroke_depth_offset;
      const rotation = p.align === 'VIEW' ? ctx.viewRotation?.() ?? p.rotation : p.align === 'CURSOR' ? doc.cursorRotation ?? p.rotation : p.rotation;
      const scale = p.scale?.some(Boolean) ? p.scale : [p.radius, p.radius, p.radius];
      const obj = addObject(doc, { type: 'GPENCIL', name, data, materials, location: [...(p.location ?? doc.cursor ?? [0, 0, 0])], rotation: [...rotation], scale: [...scale] });
      if (p.use_in_front) obj.inFront = true;
      selectOnly(doc, obj);
      return undefined;
    },
  });

  register({
    id: 'grease_pencil.trace_image', en: 'Trace Image to Grease Pencil', ko: '이미지를 그리스 펜슬로 따기', icon: 'gp-trace', category: 'object', poll: (ctx) => ctx.doc.mode === 'OBJECT' && Boolean(shownImage(ctx.doc, activeObject(ctx.doc))),
    props: [
      choice('target', 'Target Object', '대상', 'NEW', ['NEW', 'SELECTED']), num('radius', 'Radius', '반지름', 0.01, 0.001, 1, 0.005), num('threshold', 'Color Threshold', '밝기 기준', 0.5, 0, 1, 0.05), choice('turnpolicy', 'Turn Policy', '갈림길 방식', 'MINORITY', TURNS),
      choice('mode', 'Mode', '방식', 'SINGLE', ['SINGLE', 'SEQUENCE']), { ...bool('use_current_frame', 'Start at Current Frame', '현재 프레임에서 시작', true), when: (p) => p.mode === 'SEQUENCE' }, { ...int('frame_number', 'Trace Frame', '따올 프레임', 0, 0, 9999), when: (p) => p.mode === 'SINGLE' },
      given('pictures', null, 'any'),
    ],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const from = activeObject(doc);
      const image = shownImage(doc, from);
      // { frame, picture } each. The interface reads those of films, and then comes back with them.
      let pictures = p.pictures;
      if (!pictures && isRunning(image) && ctx.tracePictures) { ctx.tracePictures(image, p); return 'CANCELLED'; }
      if (!pictures) { const held = ctx.images?.[image.id]; pictures = held?.rgba ? [{ frame: doc.frame, picture: held }] : []; }
      if (!pictures.length) { ctx.report?.('ERROR', 'The pixels of the image are not there yet', '이미지의 픽셀이 아직 없습니다'); return 'CANCELLED'; }
      let into = p.target === 'SELECTED' ? doc.selected.map((id) => getObject(doc, id)).find((o) => o?.type === 'GPENCIL') ?? null : null;
      const open = into?.data.layers[into.data.activeLayer] ?? null;
      if (open && !layerOpen(into.data, open)) return 'CANCELLED';
      const [ox, oy] = from.data.offset ?? [-0.5, -0.5];
      const made = pictures.map(({ frame, picture }) => {
        const { width, height } = picture;
        const k = (from.data.size ?? 1) / Math.max(width, height);
        const put = ([x, y]) => [(x + ox * width) * k, (y + oy * height) * k, 0];
        return [frame, traceImage(picture, { threshold: p.threshold, policy: p.turnpolicy }).map((c) => ({ points: c.points.map(put), handles: c.handles.map((h) => h.map(put)), hole: c.hole }))];
      });
      if (!made.some(([, list]) => list.length)) { ctx.report?.('INFO', 'Nothing of the image is darker than the threshold', '이미지에 기준보다 어두운 곳이 없습니다'); return 'CANCELLED'; }
      const world = worldMatrix(doc, from).clone();
      into ??= addObject(doc, { type: 'GPENCIL', name: 'GreasePencil', data: { layers: [], activeLayer: 0 }, materials: [], ...structuredClone(Object.fromEntries(['location', 'rotation', 'scale', 'rotationMode', 'quaternion', 'parent', 'parentInverse', 'collection'].filter((k) => from[k] != null).map((k) => [k, from[k]]))) });
      const back = worldMatrix(doc, into).clone().invert().multiply(world);
      const ink = { ...LINE([0, 0, 0]), showFill: true, fillColor: [0, 0, 0], fillAlpha: 1 };
      const stroke = slotFor(into, drawingMaterial(doc, 'Stroke', ink));
      const hole = made.some(([, list]) => list.some((c) => c.hole)) ? slotFor(into, drawingMaterial(doc, 'Holdout', { ...ink, strokeHoldout: true, fillHoldout: true })) : 0;
      const { data } = into;
      let to = open;
      if (!to) { to = layer('Trace'); data.activeLayer = data.layers.push(to) - 1; }
      if (made.length > 1) to.keyed = true;
      const move = (q) => through(back, q);
      for (const [frame, list] of made) {
        if (to.keyed) { to.strokes = to.strokes.filter((s) => (s.frame ?? 0) !== frame); to.blanks = (to.blanks ?? []).filter((f) => f !== frame); if (!list.length) to.blanks.push(frame); if (!to.blanks.length) delete to.blanks; }
        for (const c of list) to.strokes.push({ points: c.points.map(move), handles: c.handles.map((h) => h.map(move)), ht: c.points.map(() => ['FREE', 'FREE']), kind: 'BEZIER', resolution: 12, cyclic: true, width: p.radius / 0.005, material: c.hole ? hole : stroke, ...(to.keyed ? { frame } : {}) });
      }
      selectOnly(doc, into);
      return undefined;
    },
  });
}
