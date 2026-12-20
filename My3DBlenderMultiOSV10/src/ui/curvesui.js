// Editing curves, surfaces, lattices, metaballs, hair curves and point clouds in a 3D view: the cage, choosing, menus, keys, the pen and drawing tools,
// and the panel of the active point. Text is textui.js, the hair brushes hairsculptui.js; a view asks this module for all of them.
import * as THREE from 'three';
import { activeObject, worldMatrix } from '../core/doc.js';
import { HANDLE_KINDS, isBezier, nearestOnSpline, readPoints, settleSpline, writePoints } from '../core/curveedit.js';
import { hasBezier, partOf, selectionDomain } from '../core/haircurves.js';
import { penAt } from '../core/curveops.js';
import { activePoint, anySelected, editLines, editPoints, hasPoints, patchList, pickPoints, pointMover, pointsMiddle, selectedBox, valueMover } from '../core/pointedit.js';
import { combine, option } from '../core/mouse.js';
import { PROPORTIONAL_FALLOFFS } from '../core/meshops.js';
import { getOp } from '../core/ops.js';
import { h } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { numField, panel, row, select, toggle, vecField } from './widgets.js';
import { createHairSculptUi } from './hairsculptui.js';
import { createTextUi } from './textui.js';
import { createDrawingUi } from './gpencilmodeui.js';
import { createNotesUi } from './annotationsui.js';
import { askOp } from './askop.js';
import { drawingAdds, traceFilms } from './gpenciladd.js';

const DEG = Math.PI / 180;
const PREFIX = { CURVE: 'curve', SURFACE: 'curve', LATTICE: 'lattice', META: 'mball', CURVES: 'curves', POINTCLOUD: 'pointcloud', GPENCIL: 'grease_pencil' };
const TITLES = { CURVE: ['Curve', '커브'], SURFACE: ['Surface', '서피스'], TEXT: ['Text', '텍스트'], LATTICE: ['Lattice', '래티스'], META: ['Metaball', '메타볼'], CURVES: ['Hair Curves', '헤어 커브'], POINTCLOUD: ['Point Cloud', '포인트 클라우드'], GPENCIL: ['Grease Pencil', '그리스 펜슬'] };
export const isPointType = (type) => type in TITLES;
/** How the drawing and pen tools were last set; shared by every view. */
export const drawing = { kind: 'BEZIER', error: 8, corner: 70, cyclic: true, refit: true, radiusMin: 0, radiusMax: 1, depth: 'CURSOR', offset: 0, asNurbs: false };
export const pen = { handle: 'VECTOR', close: 'ON_CLICK' };

/** `view`: what a 3D view offers (see the call in editors/view3d.js). */
export function createPointsUi(app, view) {
  const { root, canvas, state, project, redraw, tool } = view;
  const object = () => activeObject(app.doc);
  const editing = (...types) => { const o = object(); return app.doc.mode === 'EDIT' && o && (types.length ? types.includes(o.type) : isPointType(o.type)) ? o : null; };
  const points = () => { const o = editing(); return o && hasPoints(o) ? o : null; };
  const text = createTextUi(app, view, () => editing('TEXT'));
  const hair = createHairSculptUi(app, view);
  const draw = createDrawingUi(app, view);
  const notes = createNotesUi(app, { ...view, busy: () => !['OBJECT', 'EDIT', 'POSE', 'PAINT_GPENCIL'].includes(app.doc.mode) });
  /** Brushes that are no mesh brushes: those for hair, and those for drawings. */
  const brushes = { active: () => hair.active() || draw.active(), radius: () => (draw.active() ? draw.radius() : hair.radius()), scale: (k) => (draw.active() ? draw.scale(k) : hair.scale(k)) };
  traceFilms(app);
  // A turned view gives "align to view" its meaning.
  app.ctx.viewRotation = () => { const e = new THREE.Euler().setFromRotationMatrix(view.camera().matrixWorld, 'ZYX'); return [e.x / DEG, e.y / DEG, e.z / DEG]; };
  app.ctx.report ??= (kind, en, ko) => setTimeout(() => { app.status(t(en, ko), kind === 'ERROR'); app.log(t(en, ko), 'report'); }, 0);

  // ─────────────── the cage
  const pointMat = (size) => new THREE.PointsMaterial({ vertexColors: true, size, sizeAttenuation: false, depthTest: false, transparent: true }); const [small, big] = [pointMat(4), pointMat(6)];
  const handleLine = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }); const SOFT = new THREE.LineBasicMaterial({ vertexColors: true });
  const INK = { plain: [0.05, 0.05, 0.05], chosen: [1, 0.63, 0.19], active: [1, 1, 1], AUTO: [0.83, 0.67, 0.18], VECTOR: [0.25, 0.65, 0.3], ALIGNED: [0.66, 0.35, 0.72], FREE: [0.35, 0.35, 0.35] };
  const geometry = (pos, col) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  /** Fills the view's cage; false when this is not a thing of points or text. */
  const cage = (group, mats) => {
    if (draw.cage(group)) return true;
    const o = editing() ?? (hair.active() ? object() : null); if (!o) return false;
    group.matrix.copy(worldMatrix(app.doc, o)); group.matrixWorldNeedsUpdate = true;
    if (o.type === 'TEXT') { text.draw(group); return true; }
    const list = editPoints(o); const lines = editLines(o, list); const add = (item) => { item.frustumCulled = false; group.add(item); };
    const plain = (pos, mat) => { if (pos.length) add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)), mat)); };
    plain(lines.line, mats.edge); plain(lines.chosen, mats.edgeSel);
    if (app.doc.mode !== 'EDIT') return true;
    if (lines.handle.length) {
      const col = []; const kinds = o.type === 'CURVE' ? o.data.splines : null;
      for (const p of list) if (p.kind !== 'knot') { const ht = kinds?.[p.curve].handleTypes?.[p.point]?.[p.kind === 'left' ? 0 : 1] ?? 'FREE'; const c = INK[ht] ?? INK.FREE; col.push(...c, ...c); }
      add(Object.assign(new THREE.LineSegments(geometry(lines.handle, col), handleLine), { renderOrder: 6 }));
    }
    const act = activePoint(o); const [lo, hi] = [[[], []], [[], []]];
    const partial = o.type === 'CURVES' || o.type === 'POINTCLOUD';
    for (const p of list) { const on = p.sel > 0; const c = on && act && p.kind === 'knot' && p.curve === act.spline && p.point === act.point ? INK.active : on ? (partial && p.sel < 1 ? INK.plain.map((x, k) => x + (INK.chosen[k] - x) * p.sel) : INK.chosen) : INK.plain; const to = on ? hi : lo; to[0].push(p.at[0], p.at[1], p.at[2]); to[1].push(...c); }
    for (const [[pos, col], mat, order] of [[lo, small, 7], [hi, big, 8]]) if (pos.length) add(Object.assign(new THREE.Points(geometry(pos, col), mat), { renderOrder: order }));
    if (o.type === 'CURVE' && state.curveNormals) { const pos = []; const col = []; for (const l of normalsOf(o)) { pos.push(...l); col.push(0.35, 0.75, 0.95, 0.35, 0.75, 0.95); } if (pos.length) add(new THREE.LineSegments(geometry(pos, col), SOFT)); }
    return true;
  };
  /** Short strokes across a curve that show which way it runs and how it is tilted. */
  const normalsOf = (o) => {
    const out = []; const size = (state.curveNormalSize ?? 0.1); const v = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    for (const s of o.data.splines) { const pts = readPoints(s); const n = pts.length; if (n < 2) continue;
      pts.forEach((p, i) => { const [a, b] = p.h ? [v(p.h[0]), v(p.h[1])] : [v(pts[Math.max(0, i - 1)].co), v(pts[Math.min(n - 1, i + 1)].co)]; const along = b.sub(a).normalize(); if (!along.length()) return; const up = new THREE.Vector3(0, 0, 1); const side = new THREE.Vector3().crossVectors(along, Math.abs(along.z) > 0.999 ? new THREE.Vector3(0, 1, 0) : up).normalize().applyAxisAngle(along, p.t);
        const tip = v(p.co); for (const k of [1, -1]) { const q = tip.clone().addScaledVector(side, size * p.r * k).addScaledVector(along, -size * p.r); out.push([...tip.toArray(), ...q.toArray()]); } }); }
    return out;
  };

  // ─────────────── choosing
  const screenOf = (o) => { const m = worldMatrix(app.doc, o); const q = new THREE.Vector3(); return (at) => project(q.set(at[0], at[1], at[2]).applyMatrix4(m).toArray()); };
  const nearest = (o, p, reach = option(app.settings, 'selectRadius')) => {
    const to = screenOf(o); let best = null; let d = reach;
    for (const e of editPoints(o)) { const s = to(e.at); if (s.z > 1) continue; const g = Math.hypot(s.x - p.x, s.y - p.y) + (e.kind === 'knot' ? 0 : 0.5); if (g < d) { d = g; best = e; } }
    if (!best && o.type === 'META') { for (const e of editPoints(o)) { const rim = o.data.elements[e.point]; const s = to(e.at); const r = Math.hypot(...['x', 'y'].map((k) => to([rim.co[0] + rim.radius, rim.co[1], rim.co[2]])[k] - s[k])); if (Math.abs(Math.hypot(s.x - p.x, s.y - p.y) - r) < reach && (best = e)) break; } }
    return best;
  };
  const click = (p, how, double) => {
    const o = editing(); if (!o) return false; if (o.type === 'TEXT') return true;
    if (once) { const fn = once; endOnce(); fn(nearest(o, p, 30), p); return true; }
    const hit = nearest(o, p); if (!hit && (how !== 'set' || !option(app.settings, 'clickEmptyDeselects'))) return true;
    if (double && hit && option(app.settings, 'doubleClickEdit') && linked(hit)) return true;
    pickPoints(o, hit ? [hit.key] : [], how); app.commitSelection(); return true;
  };
  /** What "frame selected" shows while points are edited: the chosen ones, in the world. */
  const box = () => { const o = points(); const b = o && selectedBox(o); if (!b) return null; const near = new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)).applyMatrix4(worldMatrix(app.doc, o)); return { min: near.min.toArray(), max: near.max.toArray() }; };
  const linked = (hit, deselect = false) => { const id = `${PREFIX[object().type]}.select_linked_pick`; if (!getOp(id) || !hit) return false; return app.op(id, { spline: hit.curve, curve: hit.curve, deselect }); };
  const region = (inside, how) => {
    const o = points(); if (!o) return Boolean(editing()); const to = screenOf(o); const all = editPoints(o); const hit = all.filter((e) => inside(to(e.at))).map((e) => e.key);
    pickPoints(o, combine(all.filter((e) => e.sel > 0).map((e) => e.key), hit, how), 'set'); view.buildCage(); return true;
  };
  /** Before a drag that moves what it began on. */
  const pressPick = (p) => { const o = points(); if (!o) return; const hit = nearest(o, p); if (hit && !hit.sel) { pickPoints(o, [hit.key], 'set'); app.commitSelection(); } };
  let once = null;
  const pickOnce = (fn, message) => { once = fn; canvas.style.cursor = 'crosshair'; app.status(message); };
  const endOnce = () => { once = null; canvas.style.cursor = ''; app.status(''); };

  // ─────────────── transforms: the view drives them, the core moves the points
  const beginXform = (pivot) => {
    const o = points(); if (!o) return null; const world = worldMatrix(app.doc, o).clone(); const inv = world.clone().invert(); const mover = pointMover(o, app.doc.proportional); const c = app.pivotMode === 'MEDIAN' ? pointsMiddle(o) : null;
    return { kind: 'points', obj: o, mover, list: { length: mover.count }, pivot: c ? new THREE.Vector3(...c).applyMatrix4(world) : pivot, world, inv };
  };
  const part = new THREE.Quaternion(); const grow = new THREE.Vector3();
  const applyXform = (x, translate, turn, scale) => {
    x.mover.apply((w) => { part.identity().slerp(turn, w); grow.set(1 + (scale.x - 1) * w, 1 + (scale.y - 1) * w, 1 + (scale.z - 1) * w);
      const m = new THREE.Matrix4().makeTranslation(x.pivot.x + translate.x * w, x.pivot.y + translate.y * w, x.pivot.z + translate.z * w).multiply(new THREE.Matrix4().makeRotationFromQuaternion(part)).multiply(new THREE.Matrix4().makeScale(grow.x, grow.y, grow.z)).multiply(new THREE.Matrix4().makeTranslation(-x.pivot.x, -x.pivot.y, -x.pivot.z));
      return x.inv.clone().multiply(m).multiply(x.world); });
    view.buildCage();
  };
  const cancelXform = (x) => { x.mover.cancel(); view.buildCage(); };
  const refreshXform = (x) => x.mover.refresh(app.doc.proportional);

  // ─────────────── a number that follows the pointer: radius, tilt, brush sizes
  let value = null;
  /** `kind`: 'scale' (distance from a middle), 'turn' (angle about it) or 'slide' (along the screen). `apply(v)` gets the factor, the degrees or the pixels; a typed number is given as `apply(v, true)`. */
  const startValue = (spec) => { value = { ...spec, start: { ...view.mouse() }, typed: '', middle: spec.middle ?? { ...view.mouse() }, v: 0 }; moveValue(); return true; };
  hair.setStarter(startValue); draw.setStarter(startValue);
  const moveValue = () => {
    const { kind, start, middle, typed } = value; const at = view.mouse(); const given = typed !== '' && typed !== '-' && Number.isFinite(Number(typed)) ? Number(typed) : null;
    const far = (p) => Math.hypot(p.x - middle.x, p.y - middle.y); const angle = (p) => Math.atan2(p.y - middle.y, p.x - middle.x);
    value.v = given ?? (kind === 'scale' ? far(at) / Math.max(1, far(start)) : kind === 'turn' ? (angle(start) - angle(at)) / DEG : at.x - start.x);
    const shown = value.apply(value.v, given != null) ?? value.v; app.status(`${value.label}: ${typed !== '' ? typed : Number(shown).toFixed(3)}   [Enter ${t('confirm', '확정')} · Esc ${t('cancel', '취소')}]`); app.touch(); view.buildCage(); redraw();
  };
  const endValue = (keep) => { const v = value; value = null; app.status(''); if (keep) v.done(); else { v.cancel(); app.touch(); } view.buildCage(); redraw(); return true; };
  const middleOnScreen = (o) => { const c = pointsMiddle(o); return c ? screenOf(o)(c) : view.mouse(); };
  const pointValue = (key) => {
    const o = points(); if (!o) return false; const mover = valueMover(o, key); if (!mover.count) { app.status(t('Nothing selected', '선택된 것이 없습니다')); return true; }
    const label = key === 'radius' ? t('Radius', '반지름') : key === 'opacity' ? t('Opacity', '불투명도') : t('Tilt', '비틀림');
    return startValue({ label, kind: key === 'tilt' ? 'turn' : 'scale', middle: middleOnScreen(o), apply: (v) => mover.apply(key !== 'tilt' ? (x) => Math.max(0, x * v) : (x) => x + v * DEG), cancel: mover.cancel, done: () => app.commit(label) });
  };

  // ─────────────── the pen and the drawing tool
  const pixelReach = 10;
  const localAt = (p, through) => view.plane(p.x, p.y, through);
  const throughOf = (o) => { const a = activePoint(o); const c = a ? o.data.splines?.[a.spline]?.points[a.point] : null; return c ? new THREE.Vector3(c[0], c[1], c[2]).applyMatrix4(worldMatrix(app.doc, o)) : new THREE.Vector3(...app.doc.cursor); };
  let held = null; let line = null;
  const penFlags = (e, double) => ({ ...(double ? { cycle_handle_type: true } : e.ctrlKey ? { delete_point: true, insert_point: true } : { extrude_point: true, move_segment: true, move_point: true, select_point: true }), extend: e.shiftKey, close_spline: true, extrude_handle: pen.handle });
  const penDown = (e, p) => {
    const o = editing('CURVE'); const m = worldMatrix(app.doc, o); const to = screenOf(o); const hit = nearest(o, p, pixelReach); const handle = hit && hit.kind !== 'knot';
    if (handle) { pickPoints(o, [hit.key], e.shiftKey ? 'add' : 'set'); view.startModal('G', { release: true }); return; }
    let local = hit?.at.slice(0, 3) ?? null; let seg = null;
    if (!local) { o.data.splines.forEach((s, i) => { if (s.points.length < 2) return; const near = nearestOnSpline(s, (c) => { const q = to(c); return Math.hypot(q.x - p.x, q.y - p.y); }); if (near.d <= pixelReach && (!seg || near.d < seg.d)) seg = { ...near, s, i }; }); }
    const scale = Math.cbrt(Math.abs(m.determinant())) || 1; const place = seg ? placeOn(seg) : null;
    const world = local || place ? new THREE.Vector3(...(local ?? place)).applyMatrix4(m) : localAt(p, throughOf(o)); const double = Boolean(hit) && held == null && penDown.at && e.timeStamp - penDown.at < 350 && Math.hypot(p.x - penDown.x, p.y - penDown.y) < 4; Object.assign(penDown, { at: e.timeStamp, x: p.x, y: p.y });
    const reach = (pixelReach * view.pixel(world)) / scale; held = { tool: 'pen', o, before: structuredClone(o.data), world, flags: penFlags(e, double), reach, from: p, offset: null, hit: Boolean(hit) };
    canvas.setPointerCapture(e.pointerId); penApply();
  };
  const placeOn = ({ s, i, t: k }) => { const pts = readPoints(s); const [a, b] = [pts[i], pts[(i + 1) % pts.length]]; const u = 1 - k; return [0, 1, 2].map((c) => (a.h ? u ** 3 * a.co[c] + 3 * u * u * k * a.h[1][c] + 3 * u * k * k * b.h[0][c] + k ** 3 * b.co[c] : u * a.co[c] + k * b.co[c])); };
  const restore = (o, data) => { for (const k of Object.keys(o.data)) delete o.data[k]; Object.assign(o.data, structuredClone(data)); };
  const penProps = () => ({ ...held.flags, close_spline_method: pen.close === 'ON_PRESS' || (pen.close === 'ON_CLICK' && !held.offset) ? pen.close : 'OFF', location: held.world.toArray(), ...(held.offset ? { offset: held.offset.toArray() } : {}), reach: held.reach });
  const penApply = () => {
    const { o } = held; restore(o, held.before); const inv = worldMatrix(app.doc, o).clone().invert(); const local = held.world.clone().applyMatrix4(inv).toArray(); const by = held.offset ? held.offset.clone().applyMatrix3(new THREE.Matrix3().setFromMatrix4(inv)).toArray() : null;
    penAt(o.data, penProps(), local, by); app.touch(); view.buildCage(); redraw();
  };
  const drawPoint = (e, p) => {
    const through = held?.through ?? new THREE.Vector3(...app.doc.cursor); let at = null;
    if (drawing.depth === 'SURFACE') { const hit = view.hitScene(p.x, p.y); if (hit) { at = hit.point.clone().addScaledVector(hit.normal, drawing.offset); if (held) held.through = at.clone(); } }
    at ??= localAt(p, through); return { location: at.toArray(), pressure: e.pointerType === 'pen' ? e.pressure : 1 };
  };
  const drawDown = (e, p) => { held = { tool: 'draw', o: object(), stroke: [], from: p, last: p }; held.stroke.push(drawPoint(e, p)); canvas.setPointerCapture(e.pointerId); };
  const preview = (list) => {
    if (line) { view.scene.remove(line); line.geometry.dispose(); line.material.dispose(); line = null; }
    if (list?.length > 1) { line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(list.map((s) => new THREE.Vector3(...s.location))), new THREE.LineBasicMaterial({ color: 0xffa030, depthTest: false })); line.renderOrder = 9; view.scene.add(line); }
    redraw();
  };
  const activeTool = () => (editing('CURVE') && ['pen', 'draw'].includes(tool.name) ? tool.name : editing('CURVES') && tool.name === 'draw' ? 'draw' : null);
  /** The left button, before the view's own use of it. */
  const pointerDown = (e, p) => {
    if (value) { if (e.button === 0) endValue(true); else if (e.button === 2) endValue(false); return true; }
    if (notes.down(e, p) || draw.down(e, p)) return true;
    if (e.button === 2 && e.ctrlKey && editing('CURVE')) { app.op('curve.vertex_add', { location: localAt(p, throughOf(object())).toArray() }); view.eatMenu(); return true; }
    if (e.button !== 0 || e.altKey) return false;
    if (hair.active()) return hair.down(e, p);
    if (editing('TEXT')) return text.down(e, p);
    const kind = activeTool(); if (!kind || once) return false; if (kind === 'pen') penDown(e, p); else drawDown(e, p); return true;
  };
  const pointerMove = (e, p) => {
    if (value) { moveValue(); return true; }
    if (notes.move(e, p) || draw.move(e, p) || hair.move(e, p) || text.move(e, p)) return true;
    if (!held) return false;
    if (held.tool === 'draw') { if (Math.hypot(p.x - held.last.x, p.y - held.last.y) < 2) return true; held.last = p; held.stroke.push(drawPoint(e, p)); preview(held.stroke); return true; }
    if (!held.offset && Math.hypot(p.x - held.from.x, p.y - held.from.y) < option(app.settings, 'dragThreshold')) return true;
    held.offset = localAt(p, held.world).sub(localAt(held.from, held.world)); penApply(); return true;
  };
  const pointerUp = (e) => {
    if (notes.up(e) || draw.up(e) || hair.up(e) || text.up(e)) return true; if (!held) return false; const did = held;
    if (did.tool === 'pen') { const props = penProps(); held = null; restore(did.o, did.before); app.op('curve.pen', props); return true; }
    held = null; preview(null); const unit = view.pixel(new THREE.Vector3(...did.stroke[0].location)); if (did.stroke.length < 2) return true;
    const common = { stroke: did.stroke, error_threshold: drawing.error * unit * 0.25, fit_method: drawing.refit ? 'REFIT' : 'SPLIT', corner_angle: drawing.corner, use_cyclic: drawing.cyclic, kind: drawing.kind, radius_min: drawing.radiusMin, radius_max: drawing.radiusMax };
    app.op(did.o.type === 'CURVE' ? 'curve.draw' : 'curves.draw', did.o.type === 'CURVE' ? common : { ...common, bezier_as_nurbs: drawing.asNurbs }); return true;
  };
  const cancel = () => { if (held?.tool === 'pen') restore(held.o, held.before); held = null; preview(null); hair.cancel(); text.cancel(); draw.cancel(); notes.cancel(); };

  // ─────────────── menus
  const item = (id, props, label, opts = {}) => ({ ...view.opItem(id, props, label, opts), testid: opts.testid ?? `${id}${props ? `-${Object.values(props).join('-')}` : ''}`, ...(opts.run ? { onClick: opts.run } : {}), ...(opts.key !== undefined ? { shortcut: opts.key } : {}) });
  const sub = (en, ko, icon, items) => ({ label: t(en, ko), icon, items });
  const act = (en, ko, icon, shortcut, onClick, testid) => ({ label: t(en, ko), icon, shortcut, onClick, testid });
  const going = (id, props) => () => { if (app.op(id, props)) view.startModal('G', { wasNew: true }); };
  const own = () => PREFIX[object()?.type];
  const chooseAll = (p) => [item(`${p}.select_all`, { action: 'SELECT' }, t('All', '모두')), item(`${p}.select_all`, { action: 'DESELECT' }, t('None', '해제'), { icon: 'select-none', key: 'Alt+A' }), item(`${p}.select_all`, { action: 'INVERT' }, t('Invert', '반전'), { icon: 'select-invert', key: 'Ctrl+I' })];
  const similar = (id, kinds) => ({ label: t('Select Similar', '비슷한 것 선택'), icon: 'select-similar', shortcut: 'Shift+G', items: kinds.map((type) => item(id, { type }, enumName(type), { key: '' })) });
  const pathPick = () => pickOnce((hit) => { if (hit?.kind === 'knot' || hit) app.op('curve.shortest_path_pick', { spline: hit.curve, point: hit.point }); }, t('Click the point the path goes to. Esc cancels', '경로가 이어질 점을 누르세요. Esc는 취소'));
  const selectItems = () => {
    if (draw.active()) return draw.selectItems(item);
    const o = object(); const p = own(); if (hair.active()) return hair.selectItems(item); if (o?.type === 'TEXT') return text.selectItems(item);
    if (o.type === 'GPENCIL') return [...draw.chooseItems(item), null, ...draw.selectModes(item)];
    const more = getOp(`${p}.select_more`) ? [null, item(`${p}.select_more`), item(`${p}.select_less`)] : [];
    if (o.type === 'CURVE') return [...chooseAll(p), null, item('curve.select_random'), item('curve.select_nth'), item('curve.select_linked'), similar('curve.select_similar', ['TYPE', 'RADIUS', 'WEIGHT', 'DIRECTION']), { ...act('Shortest Path to a Point...', '점까지 최단 경로...', 'select-path', '', pathPick, 'curve-path-pick'), disabled: !activePoint(o) }, null, item('curve.de_select_first'), item('curve.de_select_last'), item('curve.select_next'), item('curve.select_previous'), ...more];
    if (o.type === 'SURFACE') return [...chooseAll(p), null, item('curve.select_random'), item('curve.select_linked'), similar('curve.select_similar', ['TYPE', 'WEIGHT', 'DIRECTION']), item('curve.select_row'), ...more];
    if (o.type === 'LATTICE') return [...chooseAll(p), null, item('lattice.select_mirror'), item('lattice.select_random'), item('lattice.select_ungrouped'), ...more];
    if (o.type === 'META') return [...chooseAll(p), null, item('mball.select_random_metaelems'), similar('mball.select_similar', ['TYPE', 'RADIUS', 'STIFFNESS', 'ROTATION'])];
    if (o.type === 'POINTCLOUD') return [...chooseAll(p), null, item('pointcloud.select_random')];
    return [...chooseAll(p), null, item('curves.select_random'), item('curves.select_ends'), item('curves.select_linked'), ...more, null, ...domains()];
  };
  const domains = () => ['POINT', 'CURVE'].map((domain, i) => ({ ...item('curves.set_selection_domain', { domain }, t(`Choose by ${domain === 'POINT' ? 'Point' : 'Curve'}`, domain === 'POINT' ? '점 단위로 선택' : '커브 단위로 선택'), { icon: domain === 'POINT' ? 'select-mode' : 'curve', key: String(i + 1) }), checked: selectionDomain(partOf(object())) === domain }));
  const moves = (values = []) => sub('Transform', '트랜스폼', 'tool-transform', [act('Move', '이동', 'tool-move', 'G', () => view.startModal('G')), act('Rotate', '회전', 'tool-rotate', 'R', () => view.startModal('R')), act('Scale', '크기', 'tool-scale', 'S', () => view.startModal('S')), ...values]);
  const radiusItem = () => act('Radius', '반지름', 'radius', 'Alt+S', () => pointValue('radius'), 'point-radius'); const tiltItem = () => act('Tilt', '비틀림', 'tilt', 'Ctrl+T', () => pointValue('tilt'), 'point-tilt');
  const snaps = () => sub('Snap', '스냅', 'snap', [item('view3d.snap_cursor_to_center'), item('view3d.snap_cursor_to_selected'), item('view3d.snap_selected_to_cursor')]);
  const HANDLES = [['AUTOMATIC', 'handle-auto'], ['VECTOR', 'handle-vector'], ['ALIGNED', 'handle-align'], ['FREE_ALIGN', 'handle-free'], ['TOGGLE_FREE_ALIGN', 'handle']];
  const handleItems = () => (object().type === 'CURVES' ? [['AUTO', 'handle-auto'], ['VECTOR', 'handle-vector'], ['ALIGN', 'handle-align'], ['FREE', 'handle-free']].map(([type, icon]) => item('curves.handle_type_set', { type }, enumName(type), { icon, key: '' })) : HANDLES.map(([type, icon]) => item('curve.handle_type_set', { type }, enumName(type), { icon, key: '' })));
  const cyclicItems = () => (object().type === 'SURFACE' ? [['CYCLIC_U', 'U'], ['CYCLIC_V', 'V']].map(([direction, l]) => item('curve.cyclic_toggle', { direction }, t(`Cyclic ${l}`, `${l} 방향 닫기`), { key: '' })) : [item('curve.cyclic_toggle')]);
  const deleteItems = () => { const o = object(); return o.type === 'CURVE' ? [item('curve.delete', { type: 'VERT' }, t('Vertices', '꼭짓점')), item('curve.delete', { type: 'SEGMENT' }, t('Segment', '선분'), { key: '' }), null, item('curve.dissolve_verts')] : o.type === 'SURFACE' ? [item('curve.delete', { type: 'VERT' }, t('Vertices', '꼭짓점')), item('curve.delete', { type: 'SEGMENT' }, t('Segment', '선분'), { key: '' })] : [item({ META: 'mball.delete_metaelems', CURVES: 'curves.delete', POINTCLOUD: 'pointcloud.delete' }[o.type])]; };
  const duplicateItem = (p) => item(p === 'mball' ? 'mball.duplicate_move' : `${p}.duplicate_move`, undefined, t('Duplicate', '복제'), { run: going(p === 'mball' ? 'mball.duplicate_metaelems' : `${p}.duplicate`) });
  const extrudeItem = (p) => item(`${p}.extrude_move`, undefined, t('Extrude', '돌출'), { run: going(`${p}.extrude`) });
  const showHide = (a, b) => sub('Show / Hide', '보이기 / 숨기기', 'show', [item(b), item(a), item(a, { unselected: true }, t('Hide Unselected', '선택 안 한 것 숨기기'), { key: 'Shift+H' })]);
  const mainItems = () => {
    if (draw.active()) return draw.mainItems(item);
    const o = object(); const p = own(); if (hair.active()) return hair.mainItems(item); if (o?.type === 'TEXT') return text.mainItems(item);
    if (o.type === 'GPENCIL') return draw.editItems(item, radiusItem(), act('Opacity', '불투명도', 'opacity', '', () => pointValue('opacity'), 'point-opacity'));
    if (o.type === 'CURVE') return [moves([null, radiusItem(), tiltItem()]), snaps(), null, extrudeItem(p), duplicateItem(p), item('curve.split'), item('curve.separate'), null, ...cyclicItems(), sub('Set Spline Type', '스플라인 종류', 'curve', ['POLY', 'BEZIER', 'NURBS'].map((type) => item('curve.spline_type_set', { type }, enumName(type), { icon: { POLY: 'curve-path', BEZIER: 'curve-bezier', NURBS: 'curve' }[type] }))), { ...sub('Set Handle Type', '핸들 종류', 'handle', handleItems()), shortcut: 'V' }, null,
      sub('Control Points', '조절점', 'select-mode', [item('curve.make_segment'), item('curve.vertex_add', undefined, undefined, { key: 'Ctrl+RMB' }), null, item('curve.tilt_clear'), item('curve.smooth'), item('curve.smooth_tilt'), item('curve.smooth_radius'), item('curve.smooth_weight'), null, item('curve.radius_set'), item('curve.spline_weight_set')]), sub('Segments', '선분', 'subdivide', [item('curve.subdivide'), item('curve.switch_direction')]), item('curve.normals_make_consistent'), item('curve.decimate'), null,
      item('curve.shade_smooth'), item('curve.shade_flat'), null, showHide('curve.hide', 'curve.reveal'), { ...sub('Delete', '삭제', 'delete', deleteItems()), shortcut: 'X' }];
    if (o.type === 'SURFACE') return [moves(), snaps(), null, extrudeItem(p), duplicateItem(p), item('curve.split'), item('curve.separate'), item('curve.spin'), null, sub('Cyclic', '닫기', 'cyclic', cyclicItems()), item('curve.make_segment'), item('curve.subdivide'), item('curve.switch_direction'), item('curve.smooth'), item('curve.spline_weight_set'), null, item('curve.shade_smooth'), item('curve.shade_flat'), null, showHide('curve.hide', 'curve.reveal'), { ...sub('Delete', '삭제', 'delete', deleteItems()), shortcut: 'X' }];
    if (o.type === 'LATTICE') return [moves(), item('transform.mirror', undefined, undefined, { icon: 'mirror' }), snaps(), null, { ...sub('Flip', '뒤집기', 'flip', ['U', 'V', 'W'].map((axis) => item('lattice.flip', { axis }, t(`Along ${axis}`, `${axis} 방향`), { key: '' }))), shortcut: 'Ctrl+F' }, item('lattice.make_regular'), null, sub('Vertex Groups', '꼭짓점 그룹', 'group', [item('object.vertex_group_assign'), item('object.vertex_group_add')]), item('object.hook_add')];
    if (o.type === 'META') return [moves(), snaps(), null, duplicateItem(p), null, showHide('mball.hide_metaelems', 'mball.reveal_metaelems'), item('mball.delete_metaelems')];
    if (o.type === 'POINTCLOUD') return [moves([null, radiusItem()]), snaps(), null, duplicateItem(p), item('pointcloud.separate'), null, item('pointcloud.attribute_set'), null, item('pointcloud.delete')];
    return [moves([null, radiusItem(), tiltItem()]), snaps(), null, extrudeItem(p), duplicateItem(p), item('curves.split'), item('curves.separate'), null, item('curves.subdivide'), item('curves.switch_direction'), item('curves.cyclic_toggle'), item('curves.tilt_clear'), sub('Set Curve Type', '커브 종류', 'curve', ['CATMULL_ROM', 'POLY', 'BEZIER', 'NURBS'].map((type) => item('curves.curve_type_set', { type }, enumName(type)))), ...(hasBezier(partOf(o)) ? [{ ...sub('Set Handle Type', '핸들 종류', 'curve-handles', handleItems()), shortcut: 'V' }] : []), null, ...snapSurface(), item('curves.attribute_set'), item('curves.delete')];
  };
  const snapSurface = () => (object()?.data.surface ? [sub('Snap to Surface', '서피스에 붙이기', 'attach', ['NEAREST', 'DEFORM'].map((mode) => item('curves.snap_curves_to_surface', { attach_mode: mode }, mode === 'NEAREST' ? t('Nearest Place', '가장 가까운 곳') : t('Where It Grows', '자라던 자리'))))] : []);
  /** A menu with only what can be done now: what cannot is left out, and so are groups that came out empty. */
  const usable = (items) => items.map((x) => (x?.items ? { ...x, items: usable(typeof x.items === 'function' ? x.items() : x.items) } : x)).filter((x) => !x || (x.items ? x.items.some(Boolean) : !x.disabled)).filter((x, i, all) => x || (i > 0 && all[i - 1] && i < all.length - 1));
  const contextItems = () => {
    if (draw.active()) return usable(draw.mainItems(item));
    const o = object(); const p = own(); if (hair.active()) return usable(hair.mainItems(item)); if (o?.type === 'TEXT') return usable(text.contextItems(item));
    const at = { ...view.mouse() }; const hit = points() && nearest(o, at, 20); const under = [];
    if (hit && getOp(`${p}.select_linked_pick`)) under.push(act('Select Linked Here', '여기 이어진 것 선택', 'select-linked', 'L', () => linked(hit), 'points-linked-here'));
    if (hit && o.type === 'CURVE' && activePoint(o)) under.push(act('Select Path to Here', '여기까지 경로 선택', 'select-path', '', () => app.op('curve.shortest_path_pick', { spline: hit.curve, point: hit.point }), 'points-path-here'));
    if (!anySelected(o)) return usable([...under, null, ...selectItems(), null, ...(o.type === 'META' || o.type === 'CURVE' || o.type === 'SURFACE' ? [item(o.type === 'META' ? 'mball.reveal_metaelems' : 'curve.reveal')] : [])]);
    return usable([...under, null, ...mainItems()]);
  };
  const ADD = { CURVE: () => [['BEZIER', 'curve-bezier'], ['CIRCLE', 'curve-circle'], ['PATH', 'curve-path']].map(([kind, icon]) => item('object.curve_add', { kind }, enumName(kind), { icon })), SURFACE: () => surfaces(), META: () => metaballs(), CURVES: () => [item('curves.add_bezier'), item('curves.add_circle')] };
  const SURFACES = { curve: ['NURBS Curve', 'NURBS 커브'], circle: ['NURBS Circle', 'NURBS 원'], surface: ['NURBS Surface', 'NURBS 서피스'], cylinder: ['NURBS Cylinder', 'NURBS 원기둥'], sphere: ['NURBS Sphere', 'NURBS 구'], torus: ['NURBS Torus', 'NURBS 토러스'] };
  const surfaces = () => Object.entries(SURFACES).map(([id, name]) => ({ ...view.opItem(`surface.primitive_nurbs_surface_${id}_add`, undefined, t(...name)), testid: `add-nurbs-${id}` }));
  const metaballs = () => ['BALL', 'CAPSULE', 'PLANE', 'ELLIPSOID', 'CUBE'].map((type) => ({ ...view.opItem('object.metaball_add', { type }, enumName(type)), testid: `add-meta-${type}` }));
  const addItems = () => ADD[object()?.type]?.() ?? [];
  /** What the Object menu offers for the active object besides what every object has. */
  const objectItems = () => {
    const o = object(); const mesh = o?.type === 'MESH'; const list = [];
    if (o?.type === 'GPENCIL') return [{ label: t(...TITLES.GPENCIL), icon: 'gpencil', testid: 'menu-gp-object', items: usable(draw.objectItems(item)) }];
    if (app.canRun('grease_pencil.trace_image')) return [{ ...item('grease_pencil.trace_image'), onClick: () => askOp(app, 'grease_pencil.trace_image', { height: 280 }) }];
    if (o?.type === 'CURVES' || (mesh && app.doc.selected.length > 1 && app.canRun('curves.surface_set'))) list.push(item('curves.surface_set'));
    if (o?.type === 'CURVES') list.push(...snapSurface(), item('curves.convert_to_particle_system')); else if (mesh && app.canRun('curves.convert_from_particle_system')) list.push(item('curves.convert_from_particle_system'));
    if (['CURVE', 'SURFACE', 'TEXT', 'META'].includes(o?.type) && getOp('curve.match_texture_space') && app.canRun('curve.match_texture_space')) list.push(item('curve.match_texture_space'));
    return list.length ? [{ label: o.type === 'CURVES' || mesh ? t('Hair Curves', '헤어 커브') : t(...TITLES[o.type]), icon: o.type === 'CURVES' || mesh ? 'hair' : 'curve', items: list, testid: 'menu-curve-object' }] : [];
  };
  const hairAdds = () => ['object.curves_empty_hair_add', 'object.quick_fur', 'object.curves_random_add'].filter((id) => getOp(id)).map((id) => view.opItem(id, undefined, undefined, { icon: 'hair' }));

  // ─────────────── keys
  const open = (items) => { view.openMenuAt(items); return true; };
  const run = (id, props) => { if (app.canRun(id)) app.op(id, props); return true; };
  const viewKeys = new Set(['g', 'r', 's', 'n', 'z', 'b', 'c', 'w', 'Escape', 'Tab']);
  const onKey = (e, key) => {
    if (value) { if (key === 'Enter' || key === ' ') return endValue(true); if (key === 'Escape') return endValue(false); if (/^[0-9.]$/.test(key) || (key === '-' && value.typed === '')) value.typed += key; else if (key === 'Backspace') value.typed = value.typed.slice(0, -1); else return true; moveValue(); return true; }
    if (once && key === 'Escape') { endOnce(); return true; }
    if (notes.onKey(key)) return true;
    if (key === 'Escape' && held) { cancel(); app.touch(); view.buildCage(); return true; }
    if (hair.active()) return hair.onKey(e, key, startValue); if (draw.active()) return draw.onKey(e, key, startValue);
    const o = editing(); if (!o) return false; if (o.type === 'TEXT') return text.forward(e);
    const p = PREFIX[o.type]; const [c, a, s] = [e.ctrlKey || e.metaKey, e.altKey, e.shiftKey]; const plain = !c && !a && !s; const curvy = o.type === 'CURVE' || o.type === 'SURFACE';
    if (o.type === 'GPENCIL') { const did = draw.editKey(e, key, startValue, { item, linked: () => linked(nearest(o, view.mouse(), 60), s) }); if (did != null) return did; if (key === 's' && a) { pointValue('radius'); return true; } if (plain && key === 'o') { view.toggleProportional(); return true; } return !(viewKeys.has(key) || key.startsWith('F') || c || (key === 'a' && s)); }
    if (c && e.code === 'NumpadAdd') return getOp(`${p}.select_more`) ? run(`${p}.select_more`) : true; if (c && e.code === 'NumpadSubtract') return getOp(`${p}.select_less`) ? run(`${p}.select_less`) : true;
    if (key === 'a' && s) { const list = addItems(); return list.length ? open(list) : true; }
    if (key === 'a' && !c) return run(`${p}.select_all`, { action: a ? 'DESELECT' : 'SELECT' }); if (key === 'i' && c) return run(`${p}.select_all`, { action: 'INVERT' });
    if (key === 'l' && (curvy || o.type === 'CURVES')) { if (c) return run(`${p}.select_linked`); linked(nearest(o, view.mouse(), 60), s); return true; }
    if (key === 'd' && s) { const id = p === 'mball' ? 'mball.duplicate_metaelems' : `${p}.duplicate`; if (getOp(id) && app.canRun(id)) going(id)(); return true; }
    if (plain && (key === 'x' || key === 'Delete')) { if (o.type === 'LATTICE') return true; const list = deleteItems(); return list.length > 1 ? open(list) : run(list[0].op); }
    if (key === 'h' && (curvy || p === 'mball')) { const [hide, show] = curvy ? ['curve.hide', 'curve.reveal'] : ['mball.hide_metaelems', 'mball.reveal_metaelems']; return a ? run(show) : run(hide, { unselected: s }); }
    if (key === 'g' && s && (curvy || p === 'mball')) return open(selectItems().find((x) => x?.icon === 'select-similar').items);
    if (plain && key === 'o') { view.toggleProportional(); return true; }
    if (key === 's' && a) { pointValue('radius'); return true; } if (key === 't' && c && ['CURVE', 'CURVES'].includes(o.type)) { pointValue('tilt'); return true; }
    if (curvy || o.type === 'CURVES') {
      if (plain && key === 'e') { if (app.canRun(`${p}.extrude`)) going(`${p}.extrude`)(); return true; } if (plain && key === 'y') return run(`${p}.split`); if (key === 'c' && a) return curvy && o.type === 'SURFACE' ? open(cyclicItems()) : run(`${p}.cyclic_toggle`);
      if (plain && key === 'v' && o.type !== 'SURFACE') return open(handleItems()); if (key === 't' && a) return run(`${p}.tilt_clear`);
    }
    if (plain && key === 'p' && getOp(`${p}.separate`)) return run(`${p}.separate`);
    if (curvy) { if (plain && key === 'f') return run('curve.make_segment'); if (key === 'r' && s) return run('curve.select_row'); if (key === 'n' && s) return run('curve.normals_make_consistent'); if (key === 'x' && c) return run('curve.dissolve_verts'); }
    if (o.type === 'CURVES' && plain && ['1', '2'].includes(key)) return run('curves.set_selection_domain', { domain: key === '1' ? 'POINT' : 'CURVE' });
    if (o.type === 'LATTICE') { if (key === 'm' && c && s) return run('lattice.select_mirror'); if (key === 'f' && c) return open(mainItems().find((x) => x?.icon === 'flip').items); }
    return !(viewKeys.has(key) || key.startsWith('F') || c);
  };

  // ─────────────── the shelf of tools and the side panel
  const toolbar = (shelf, toolButton, pick) => {
    if (draw.active()) { draw.toolbar(shelf, toolButton); return true; }
    if (hair.active()) { hair.toolbar(shelf, toolButton); return true; } const o = editing(); if (!o) return false; if (o.type === 'TEXT') { text.toolbar(shelf, toolButton); return true; }
    const sep = () => shelf.append(h('div', { className: 'tool-sep' })); const doing = (name, icon, title, fn) => shelf.append(toolButton(name, icon, title, fn));
    if (o.type === 'GPENCIL') { sep(); doing('extrude', 'extrude', t('Extrude', '돌출'), going('grease_pencil.extrude')); doing('radius', 'radius', t('Radius', '반지름'), () => pointValue('radius')); doing('smooth', 'gp-smooth', t('Smooth', '부드럽게'), () => app.op('grease_pencil.stroke_smooth')); doing('interpolate', 'keyframe', t('Interpolate', '보간'), () => { draw.setStarter(startValue); draw.interpolate(); }); } else if (['CURVE', 'CURVES'].includes(o.type)) {
      sep(); if (o.type === 'CURVE') shelf.append(toolButton('pen', 'curve-pen', t('Curve Pen', '커브 펜'), pick('pen'), tool.name === 'pen')); shelf.append(toolButton('draw', 'curve-draw', t('Draw', '그리기'), pick('draw'), tool.name === 'draw'));
      doing('extrude', 'extrude', t('Extrude', '돌출'), going(`${PREFIX[o.type]}.extrude`)); doing('radius', 'radius', t('Radius', '반지름'), () => pointValue('radius')); doing('tilt', 'tilt', t('Tilt', '비틀림'), () => pointValue('tilt'));
    } else if (o.type === 'SURFACE') { sep(); doing('extrude', 'extrude', t('Extrude', '돌출'), going('curve.extrude')); doing('spin', 'spin', t('Spin', '회전체 만들기'), () => app.op('curve.spin')); } else if (o.type === 'POINTCLOUD') { sep(); doing('radius', 'radius', t('Radius', '반지름'), () => pointValue('radius')); }
    return false;
  };
  const opts = (map) => Object.entries(map).map(([k, [en, ko]]) => [k, t(en, ko)]);
  const toolPanel = () => {
    const kind = activeTool(); if (!kind) return null; const n = (o, key, label, more) => row(label, numField({ value: o[key], testid: `draw-${key}`, ...more, onChange: (v) => { o[key] = v; } })); const b = (o, key, label) => toggle({ value: o[key], label, testid: `draw-${key}`, onChange: (v) => { o[key] = v; app.invalidate(); } });
    if (kind === 'pen') return panel('view-pen', t('Curve Pen', '커브 펜'), [row(t('New Handles', '새 점의 핸들'), select({ value: pen.handle, options: opts({ AUTO: ['Automatic', '자동'], VECTOR: ['Vector', '벡터'] }), testid: 'pen-handle', onChange: (v) => { pen.handle = v; } })), row(t('Close a Spline', '스플라인 닫기'), select({ value: pen.close, options: opts({ OFF: ['Never', '안 함'], ON_PRESS: ['On Press', '누를 때'], ON_CLICK: ['On Click', '클릭할 때'] }), testid: 'pen-close', onChange: (v) => { pen.close = v; } })), h('div', { className: 'note-line' }, t('Click adds a point, a drag pulls its handles. Ctrl+click puts a point in or takes one away; a double click changes the handle type.', '클릭하면 점이 생기고, 끌면 핸들이 당겨집니다. Ctrl+클릭은 점을 넣거나 빼고, 두 번 클릭하면 핸들 종류가 바뀝니다.'))], { icon: 'curve-pen' });
    const bez = drawing.kind === 'BEZIER';
    return panel('view-draw', t('Draw Curve', '커브 그리기'), [
      row(t('Type', '종류'), select({ value: drawing.kind, options: ['BEZIER', 'POLY'], testid: 'draw-kind', onChange: (v) => { drawing.kind = v; app.invalidate(); } })), n(drawing, 'error', t('Tolerance', '허용 오차'), { int: true, step: 1, min: 1, max: 100, suffix: ' px' }), bez ? n(drawing, 'corner', t('Corner Angle', '모서리 각도'), { step: 5, min: 0, max: 180, suffix: '°' }) : null, bez ? b(drawing, 'refit', t('Refit the Whole Stroke', '획 전체를 다시 맞춤')) : null, bez && editing('CURVES') ? b(drawing, 'asNurbs', t('As NURBS', 'NURBS로')) : null, b(drawing, 'cyclic', t('Close Near the Start', '시작점 가까이에서 닫기')),
      n(drawing, 'radiusMin', t('Radius Min', '최소 반지름'), { step: 0.05, min: 0, max: 100 }), n(drawing, 'radiusMax', t('Radius Max', '최대 반지름'), { step: 0.05, min: 0, max: 100 }), row(t('Depth', '깊이'), select({ value: drawing.depth, options: opts({ CURSOR: ['3D Cursor', '3D 커서'], SURFACE: ['Surface', '표면'] }), testid: 'draw-depth', onChange: (v) => { drawing.depth = v; app.invalidate(); } })), drawing.depth === 'SURFACE' ? n(drawing, 'offset', t('Offset', '오프셋'), { step: 0.01 }) : null,
    ], { icon: 'curve-draw' });
  };
  const proportional = () => {
    const prop = app.doc.proportional ??= { enabled: false, size: 1, falloff: 'SMOOTH', connected: false };
    return panel('view-proportional', t('Proportional Editing', '비례 편집'), [toggle({ value: prop.enabled, label: t('Enabled (O)', '사용 (O)'), testid: 'proportional-on', onChange: (v) => { prop.enabled = v; app.commitSelection(); } }), row(t('Size', '크기'), numField({ value: prop.size, step: 0.1, min: 0.001, testid: 'proportional-size', onChange: (v) => { prop.size = v; } })), row(t('Falloff', '감쇠'), select({ value: prop.falloff, options: PROPORTIONAL_FALLOFFS, testid: 'proportional-falloff', onChange: (v) => { prop.falloff = v; } }))], { closed: !prop.enabled, icon: 'proportional' });
  };
  /** The panels of the side bar while points are edited, or null. */
  const sidebar = () => {
    if (draw.active()) return draw.sidebar();
    if (hair.active()) return [hair.panel()]; const o = editing(); if (!o) return null; if (o.type === 'TEXT') return [text.panel()];
    const items = []; const c = pointsMiddle(o); const note = (en, ko) => items.push(h('div', { className: 'note-line' }, t(en, ko)));
    if (!c) note('Nothing selected', '선택된 것이 없습니다');
    else { note('Median', '중앙값'); items.push(vecField({ value: [...c], testid: 'median', onChange: (next, final) => { const now = pointsMiddle(o); const m = new THREE.Matrix4().makeTranslation(...next.map((x, k) => x - now[k])); pointMover(o).apply(() => m); app.changed(t('Move', '이동'), final); } })); }
    const at = activePoint(o); const num = (key, label, get, put, more) => items.push(row(label, numField({ value: get(), testid: `point-${key}`, ...more, onChange: (v, final) => { put(v); app.changed(label, final); } })));
    if (o.type === 'CURVE' && at) {
      const s = o.data.splines[at.spline]; const set = (key, fn) => (v) => { valueMover(o, key).apply(() => fn(v)); }; const p = () => readPoints(s)[at.point]; const same = (x) => x;
      if (s.kind === 'NURBS') num('w', t('Weight W', '가중치 W'), () => p().co[3] ?? 1, (v) => { for (const z of o.data.splines) if (z.sel && z.kind === 'NURBS') z.points = z.points.map((q, i) => (z.sel[i] ? [q[0], q[1], q[2], v] : q)); }, { step: 0.1, min: 0.01, max: 100 });
      num('radius', t('Radius', '반지름'), () => p().r, set('radius', same), { step: 0.05, min: 0, max: 100 }); num('tilt', t('Tilt', '비틀림'), () => p().t / DEG, set('tilt', (v) => v * DEG), { step: 5, suffix: '°' }); num('goal', t('Softbody Weight', '소프트바디 가중치'), () => p().g, set('weight', same), { step: 0.05, min: 0.01, max: 1 });
      if (isBezier(s)) [0, 1].forEach((k) => items.push(row(k ? t('Right Handle', '오른쪽 핸들') : t('Left Handle', '왼쪽 핸들'), select({ value: p().ht[k], options: HANDLE_KINDS, testid: `point-handle-${k}`, onChange: (v) => { const pts = readPoints(s); pts[at.point].ht[k] = v; writePoints(s, pts); settleSpline(s); app.changed(t('Handle Type', '핸들 종류')); } }))));
    } else if (o.type === 'META' && at) {
      const e = o.data.elements[at.point]; items.push(row(t('Type', '종류'), select({ value: e.kind ?? 'BALL', options: ['BALL', 'CAPSULE', 'PLANE', 'ELLIPSOID', 'CUBE'], testid: 'meta-kind', onChange: (v) => { e.kind = v; if (v !== 'BALL') e.size ??= [1, 1, 1]; app.changed(t('Type', '종류')); } })));
      const n = (key, label, def, more) => num(key, label, () => e[key] ?? def, (v) => { e[key] = v; }, { step: 0.05, min: 0, ...more }); n('radius', t('Radius', '반지름'), 1); n('stiffness', t('Stiffness', '강성'), 2, { max: 10 }); const long = { CAPSULE: 1, PLANE: 2, ELLIPSOID: 3, CUBE: 3 }[e.kind] ?? 0; for (let k = 0; k < long; k++) num(`size-${k}`, `${t('Size', '크기')} ${'XYZ'[k]}`, () => e.size?.[k] ?? 1, (v) => { e.size = [0, 1, 2].map((c) => (c === k ? v : e.size?.[c] ?? 1)); }, { step: 0.05, min: 0 }); items.push(toggle({ value: Boolean(e.negative), label: t('Negative', '빼기'), testid: 'meta-negative', onChange: (v) => { if (v) e.negative = true; else delete e.negative; app.changed(t('Negative', '빼기')); } }));
    }
    else if (o.type === 'SURFACE' && c) {
      const groups = patchList(o.data); const first = groups.map((g) => g.points[g.sel?.findIndex(Boolean) ?? -1]).find(Boolean);
      num('w', t('Weight W', '가중치 W'), () => first?.[3] ?? 1, (v) => { for (const g of groups) g.sel?.forEach((on, i) => { if (on) g.points[i] = [...g.points[i].slice(0, 3), v]; }); }, { step: 0.1, min: 0.01, max: 100 });
    } else if (o.type === 'CURVES' || o.type === 'POINTCLOUD') {
      const value = (key, label, scale, more) => { const m = valueMover(o, key); if (m.count) num(key, label, () => m.first / scale, (v) => valueMover(o, key).apply(() => v * scale), more); };
      value('radius', t('Radius', '반지름'), 1, { step: 0.005, min: 0 }); if (o.type === 'CURVES') value('tilt', t('Tilt', '비틀림'), DEG, { step: 5, suffix: '°' });
    }
    const look = o.type === 'CURVE' ? panel('view-curve-look', t('Curve Display', '커브 표시'), [toggle({ value: o.data.showHandles !== false, label: t('Handles', '핸들'), testid: 'curve-handles', onChange: (v) => { o.data.showHandles = v; app.changed(t('Handles', '핸들')); } }), toggle({ value: Boolean(state.curveNormals), label: t('Normals', '노멀'), testid: 'curve-normals', onChange: (v) => { state.curveNormals = v; view.buildCage(); view.refresh(); } }), state.curveNormals ? row(t('Normal Size', '노멀 크기'), numField({ value: state.curveNormalSize ?? 0.1, step: 0.02, min: 0.001, testid: 'curve-normal-size', onChange: (v) => { state.curveNormalSize = v; view.buildCage(); redraw(); } })) : null], { icon: 'curve', closed: true }) : null;
    return [toolPanel(), proportional(), panel('view-item', t('Transform', '트랜스폼'), items, { icon: 'tool-transform' }), look].filter(Boolean);
  };

  return {
    active: () => Boolean(editing()) || brushes.active(), box, editing: () => editing(), title: () => { const o = object(); return draw.active() ? draw.title() : t(...TITLES[o.type]); }, notes, cage, click, region, pressPick, anySelected: () => { const o = points(); return o ? anySelected(o) : null; },
    beginXform, applyXform, cancelXform, refreshXform, pointerDown, pointerMove, pointerUp, cancel, busy: () => Boolean(value) || notes.holding() || draw.pending(), holding: () => Boolean(held), tool: activeTool,
    selectItems, mainItems, contextItems, addItems, objectItems, surfaces, metaballs, hairAdds, drawingAdds: () => drawingAdds(view), onKey, toolbar, sidebar, hair: brushes, text,
    sync: () => { text.sync(); notes.sync(); }, dispose: () => { text.dispose(); draw.dispose(); notes.dispose(); for (const m of [small, big, handleLine, SOFT]) m.dispose(); preview(null); }, nameOf,
  };
}
