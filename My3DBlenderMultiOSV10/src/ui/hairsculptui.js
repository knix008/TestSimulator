// Sculpting hair curves in a 3D view: the brushes, their panel, the stroke and its keys. The work itself is core/hairsculpt.js.
import { Matrix3, Vector3 } from 'three';
import { activeObject, worldMatrix } from '../core/doc.js';
import { partOf, picked, selectionDomain, storePart } from '../core/haircurves.js';
import { CURVES_BRUSHES, curvesBrush, curvesSculpt, sculptHair } from '../core/hairsculpt.js';
import { sculptScene } from '../core/hairsculptops.js';
import { positions } from '../core/gn/geometry.js';
import { h } from './dom.js';
import { nameOf, t } from './i18n.js';
import { combFalloff } from './paintpanels.js';
import { numField, panel, row, select, toggle } from './widgets.js';

const NEEDS_SURFACE = new Set(['ADD', 'DENSITY', 'SLIDE', 'PUFF']);

export function createHairSculptUi(app, view) {
  const { canvas, redraw } = view;
  const active = () => app.doc.mode === 'SCULPT_CURVES' && activeObject(app.doc)?.type === 'CURVES';
  const brush = () => curvesBrush(app.doc);
  let stroke = null;

  /** One dab at a place of the screen. Everything the brush works with is in the space of the hair. */
  const dab = (p) => {
    const s = stroke; const { b, scene } = s; const v = new Vector3(); const world = (q) => v.set(q[0], q[1], q[2]).applyMatrix4(s.m).toArray(); const local = (q) => v.set(q[0], q[1], q[2]).applyMatrix4(s.inv).toArray();
    const ray = view.ray(p.x, p.y); const from = local(ray.origin.toArray()); const way = new Vector3().copy(ray.direction).applyMatrix3(s.turn).normalize().toArray();
    const found = scene.surface?.ray(from, way) ?? null; const hit = found && { point: found.point, normal: found.normal };
    // How deep the brush is: where it first met the skin or the hair nearest to the pointer, and there it stays.
    s.depth ??= hit && b.tool !== 'SNAKE_HOOK' ? world(hit.point) : nearestHair(s, p) ?? (hit ? world(hit.point) : world([0, 0, 0]));
    const through = new Vector3(...s.depth); const at = view.plane(p.x, p.y, through).toArray(); const was = view.plane(s.x ?? p.x, s.y ?? p.y, through).toArray(); const rim = view.plane(p.x + b.radius, p.y, through).toArray(); const size = Math.max(1e-9, Math.hypot(...rim.map((x, k) => x - at[k])));
    const [a, c] = [local(was), local(at)]; const delta = c.map((x, k) => x - a[k]); const scale = Math.cbrt(Math.abs(s.m.determinant())) || 1; const start = { x: s.x ?? p.x, y: s.y ?? p.y };
    const ball = b.shape === 'SPHERE'; const near = (q) => { const w = world(q); if (ball) return Math.hypot(w[0] - was[0], w[1] - was[1], w[2] - was[2]) / size; const o = view.project(w); return Math.hypot(o.x - start.x, o.y - start.y) / Math.max(1, b.radius); };
    const towards = ball ? null : (q) => local(view.plane(p.x, p.y, new Vector3(...world(q))).toArray());
    const eye = (q) => { const e = view.eye(world(q)); return new Vector3(...e).applyMatrix3(s.turn); };
    const out = sculptHair(s.part, { ...b, strength: b.strength * p.pressure }, { ...scene, near, delta, middle: c, hit, reach: size / scale, towards, facing: (q, n) => eye(q).dot(new Vector3(...n)) > 0 });
    s.x = p.x; s.y = p.y; if (!out) return; s.part = out; s.changed = true; storePart(s.o, out); app.touch(); view.buildCage(); redraw();
  };
  const nearestHair = (s, p) => {
    const pos = positions(s.part); let best = null; let d = Infinity; const v = new Vector3(); const n = pos.length / 3; const step = Math.max(1, Math.floor(n / 20000));
    for (let i = 0; i < n; i += step) { v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(s.m); const at = v.toArray(); const o = view.project(at); if (o.z > 1) continue; const g = Math.hypot(o.x - p.x, o.y - p.y); if (g < d) { d = g; best = at; } } return best;
  };
  const pressure = (e, p) => ({ ...p, pressure: e.pointerType === 'pen' ? Math.max(0.01, e.pressure) : 1 });
  const down = (e, p) => {
    const o = activeObject(app.doc); const set = curvesSculpt(app.doc); const tool = e.shiftKey ? 'SMOOTH' : set.tool; const b = { ...curvesBrush(app.doc, tool), tool }; if (e.ctrlKey) b.invert = !b.invert; if (e.shiftKey) b.radius = brush().radius;
    if (NEEDS_SURFACE.has(tool) && !o.data.surface) { app.status(t('This brush needs a surface: choose one in the Data tab', '이 브러시에는 서피스가 필요합니다. 데이터 탭에서 고르세요'), true); return true; }
    const m = worldMatrix(app.doc, o).clone(); const inv = m.clone().invert(); stroke = { o, b, before: partOf(o), part: partOf(o), m, inv, turn: new Matrix3().setFromMatrix4(inv), scene: sculptScene(app.doc, o), changed: false };
    canvas.setPointerCapture(e.pointerId); dab(pressure(e, p)); return true;
  };
  const move = (e, p) => { if (!stroke) return false; if (p.x !== stroke.x || p.y !== stroke.y) dab(pressure(e, p)); return true; };
  const up = () => { if (!stroke) return false; const s = stroke; stroke = null; if (s.changed) app.commit(nameOf(CURVES_BRUSHES[s.b.tool])); return true; };
  const cancel = () => { if (stroke) { storePart(stroke.o, stroke.before); stroke = null; app.touch(); } };

  // ─────────────── panels, menus and keys
  const toolbar = (shelf, toolButton) => { for (const [id, b] of Object.entries(CURVES_BRUSHES)) shelf.append(toolButton(`curves-${id}`, b.icon, nameOf(b), () => { curvesSculpt(app.doc).tool = id; app.invalidate(); }, curvesSculpt(app.doc).tool === id)); };
  const brushPanel = () => {
    const set = curvesSculpt(app.doc); const b = brush(); const { tool } = set; const num = (key, label, more) => row(label, numField({ value: b[key], testid: `curves-${key}`, ...more, onChange: (v) => { b[key] = v; redraw(); } })); const chk = (key, label) => toggle({ value: b[key], label, testid: `curves-${key}`, onChange: (v) => { b[key] = v; app.invalidate(); } });
    const pick = (key, label, options) => row(label, select({ value: b[key], options, testid: `curves-${key}`, onChange: (v) => { b[key] = v; app.invalidate(); } })); const note = (en, ko) => h('div', { className: 'note-line' }, t(en, ko));
    const o = activeObject(app.doc); const grows = tool === 'ADD' || tool === 'DENSITY';
    return panel('curves-brush', t('Hair Brush', '헤어 브러시'), [
      row(t('Brush', '브러시'), select({ value: tool, options: Object.entries(CURVES_BRUSHES).map(([id, x]) => [id, nameOf(x)]), testid: 'curves-tool', onChange: (v) => { set.tool = v; app.invalidate(); } })),
      num('radius', t('Radius', '반지름'), { int: true, step: 5, min: 1, max: 500, suffix: ' px' }), ['ADD', 'DELETE'].includes(tool) ? null : num('strength', t('Strength', '세기'), { step: 0.05, min: 0, max: 1 }), grows ? null : pick('shape', t('Falloff Shape', '닿는 모양'), [['SPHERE', t('Sphere', '구')], ['TUBE', t('Through the View', '화면 너머까지')]]),
      ['SELECTION_PAINT', 'GROW_SHRINK', 'PINCH', 'PUFF'].includes(tool) ? chk('invert', { SELECTION_PAINT: t('Take Away', '덜어내기'), GROW_SHRINK: t('Shrink', '줄이기'), PINCH: t('Push Apart', '벌리기'), PUFF: t('Lay Down', '눕히기') }[tool]) : null,
      tool === 'ADD' ? num('count', t('Count', '개수'), { int: true, step: 1, min: 1, max: 1000 }) : null, tool === 'DENSITY' ? pick('mode', t('Density Mode', '밀도 방식'), [['AUTO', t('Automatic', '자동')], ['ADD', t('Add', '추가')], ['REMOVE', t('Remove', '제거')]]) : null, tool === 'DENSITY' ? num('minDistance', t('Minimum Distance', '최소 거리'), { step: 0.01, min: 0.0001, max: 1000 }) : null, tool === 'DENSITY' ? num('attempts', t('Attempts', '시도 횟수'), { int: true, step: 10, min: 1, max: 10000 }) : null,
      ...(grows ? [chk('interpolateLength', t('Length from Neighbors', '이웃의 길이 따르기')), b.interpolateLength ? null : num('curveLength', t('Length', '길이'), { step: 0.05, min: 0 }), chk('interpolateRadius', t('Radius from Neighbors', '이웃의 반지름 따르기')), b.interpolateRadius ? null : num('curveRadius', t('Curve Radius', '커브 반지름'), { step: 0.001, min: 0 }), chk('interpolateShape', t('Shape from Neighbors', '이웃의 모양 따르기')), chk('interpolatePoints', t('Point Count from Neighbors', '이웃의 점 개수 따르기')), b.interpolatePoints ? null : num('pointsPerCurve', t('Points', '점 개수'), { int: true, step: 1, min: 2, max: 1000 }), chk('frontOnly', t('Front Faces Only', '앞면에만'))] : []),
      ...(tool === 'COMB' ? combFalloff(app) : []),
      tool === 'GROW_SHRINK' ? chk('scaleUniform', t('Scale Uniformly', '고르게 늘이기')) : null, tool === 'GROW_SHRINK' ? num('minLength', t('Minimum Length', '최소 길이'), { step: 0.01, min: 0 }) : null,
      h('div', { className: 'btn-row even' }, ['X', 'Y', 'Z'].map((axis, i) => toggle({ value: set.symmetry[i], label: t(`Mirror ${axis}`, `${axis} 대칭`), testid: `curves-symmetry-${axis}`, onChange: (v) => { set.symmetry[i] = v; app.invalidate(); } }))),
      o.data.surface ? toggle({ value: Boolean(o.data.surfaceCollision), label: t('Stay Out of the Surface', '표면 밖으로'), testid: 'curves-collision', onChange: (v) => { o.data.surfaceCollision = v; app.changed(t('Surface Collision', '서피스 충돌')); } }) : null, o.data.surface && o.data.surfaceCollision ? row(t('Distance', '거리'), numField({ value: o.data.surfaceCollisionDistance ?? 0.005, step: 0.005, min: 0, testid: 'curves-collision-distance', onChange: (v, final) => { o.data.surfaceCollisionDistance = v; app.changed(t('Distance', '거리'), final); } })) : null,
      NEEDS_SURFACE.has(tool) && !o.data.surface ? note('This brush needs a surface: choose one in the Data tab.', '이 브러시에는 서피스가 필요합니다. 데이터 탭에서 고르세요.') : note('Ctrl turns the brush around, Shift smooths. F sets the radius, Shift+F the strength.', 'Ctrl은 반대로, Shift는 부드럽게. F는 반지름, Shift+F는 세기를 정합니다.'),
    ], { icon: CURVES_BRUSHES[tool].icon });
  };
  const choose = (item) => [item('curves.select_all', { action: 'SELECT' }, t('All', '모두')), item('curves.select_all', { action: 'DESELECT' }, t('None', '해제'), { icon: 'select-none', key: 'Alt+A' }), item('curves.select_all', { action: 'INVERT' }, t('Invert', '반전'), { icon: 'select-invert', key: 'Ctrl+I' }), null, item('sculpt_curves.select_random'), item('curves.select_ends'), item('sculpt_curves.select_grow'), null,
    ...['POINT', 'CURVE'].map((domain, i) => ({ ...item('curves.set_selection_domain', { domain }, domain === 'POINT' ? t('Choose by Point', '점 단위로 선택') : t('Choose by Curve', '커브 단위로 선택'), { icon: domain === 'POINT' ? 'select-mode' : 'curve', key: String(i + 1) }), checked: selectionDomain(partOf(activeObject(app.doc))) === domain }))];
  const resize = (start, key, label, unit) => { const b = brush(); const was = b[key]; start({ label, kind: 'slide', apply: (v, typed) => (b[key] = typed ? v : unit(was, v)), cancel: () => { b[key] = was; }, done: () => app.invalidate() }); return true; };
  let starter = null;
  const radiusModal = () => resize(starter, 'radius', t('Radius', '반지름'), (r, v) => Math.max(1, Math.min(500, Math.round(r + v)))); const strengthModal = () => resize(starter, 'strength', t('Strength', '세기'), (r, v) => Math.max(0, Math.min(1, r + v / 200)));
  const distanceModal = () => {
    const b = brush(); const was = b.minDistance; const o = activeObject(app.doc); const m = worldMatrix(app.doc, o); const unit = view.pixel(new Vector3().setFromMatrixPosition(m)) / (Math.cbrt(Math.abs(m.determinant())) || 1); let now = was;
    starter({ label: t('Minimum Distance', '최소 거리'), kind: 'slide', apply: (v, typed) => (b.minDistance = now = Math.max(1e-4, typed ? v : was + v * unit)), cancel: () => { b.minDistance = was; }, done: () => app.op('sculpt_curves.min_distance_edit', { min_distance: now }) }); return true;
  };
  /** Selects further and further out as the pointer moves away. */
  const growModal = () => {
    const o = activeObject(app.doc); const start = partOf(o); const m = worldMatrix(app.doc, o); const unit = view.pixel(new Vector3().setFromMatrixPosition(m)) / (Math.cbrt(Math.abs(m.determinant())) || 1); if (!picked(start, selectionDomain(start)).includes(1)) { app.status(t('Nothing selected', '선택된 것이 없습니다')); return true; } let now = 0;
    starter({ label: t('Select Grow', '선택 넓히기'), kind: 'slide', apply: (v, typed) => { now = typed ? v : v * unit; storePart(o, start); if (now && app.canRun('sculpt_curves.select_grow')) app.op('sculpt_curves.select_grow', { distance: Math.max(-10, Math.min(10, now)) }); return now; }, cancel: () => storePart(o, start), done: () => app.commitSelection() }); return true;
  };
  const mainItems = (item) => [
    { label: t('Brush Radius', '브러시 반지름'), icon: 'radius', shortcut: 'F', onClick: radiusModal }, { label: t('Brush Strength', '브러시 세기'), icon: 'strength', shortcut: 'Shift+F', onClick: strengthModal }, ...(curvesSculpt(app.doc).tool === 'DENSITY' ? [{ ...item('sculpt_curves.min_distance_edit'), onClick: distanceModal }] : []), null, { ...item('sculpt_curves.select_grow'), onClick: growModal }, item('sculpt_curves.select_random'), null,
    ...(activeObject(app.doc).data.surface ? ['NEAREST', 'DEFORM'].map((attach_mode) => item('curves.snap_curves_to_surface', { attach_mode }, attach_mode === 'NEAREST' ? t('Snap to the Nearest Surface', '가장 가까운 표면에 붙이기') : t('Snap Back to Where It Grows', '자라던 자리에 붙이기'))) : []), null, item('curves.sculptmode_toggle', undefined, t('Leave Sculpting', '스컬프트 끝내기'), { key: 'Tab' })];
  const onKey = (e, key, start) => {
    starter = start; const [c, a, s] = [e.ctrlKey || e.metaKey, e.altKey, e.shiftKey];
    if (key === 'Escape' && stroke) { cancel(); view.buildCage(); return true; }
    if (key === 'f' && !c && !a) return s ? strengthModal() : radiusModal(); if (key === 'r' && s) return curvesSculpt(app.doc).tool === 'DENSITY' ? distanceModal() : true;
    if (key === '[' || key === ']') { const b = brush(); b.radius = Math.max(1, Math.min(500, Math.round(b.radius * (key === '[' ? 0.9 : 1.1) + (key === '[' ? -0.5 : 0.5)))); app.invalidate(); return true; }
    if (key === '1' || key === '2') { app.op('curves.set_selection_domain', { domain: key === '1' ? 'POINT' : 'CURVE' }); return true; } if (key === 'a' && !c && !s) { app.op('curves.select_all', { action: a ? 'DESELECT' : 'SELECT' }); return true; } if (key === 'i' && c) { app.op('curves.select_all', { action: 'INVERT' }); return true; }
    if (c && e.code === 'NumpadAdd') return growModal(); if (key === 'Tab') { app.op('curves.sculptmode_toggle'); return true; } return false;
  };
  const setStarter = (start) => { starter = start; };
  return { active, down, move, up, cancel, toolbar, panel: brushPanel, selectItems: choose, mainItems, onKey, setStarter, radius: () => brush().radius, scale: (k) => { const b = brush(); b.radius = Math.max(1, Math.min(500, Math.round(b.radius * k))); app.invalidate(); } };
}
