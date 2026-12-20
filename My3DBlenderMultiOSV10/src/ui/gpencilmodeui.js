// Drawings in a 3D view: the modes that draw, sculpt, colour and weigh strokes, with their tools, shapes, menus, keys and panels, and what Edit Mode
// offers for strokes. The work itself is in core/gpencil*.js; curvesui.js asks this module as it asks for the hair brushes.
import * as THREE from 'three';
import { activeObject, worldMatrix } from '../core/doc.js';
import { GP_BRUSHES, brushOf, brushTool, layerToDraw, openBrush, setBrush, setBrushTool } from '../core/gpencilbrush.js';
import { addPalette, addSwatch, paletteOf, setPalette } from '../core/brushops.js';
import { colorBrush, shapeStroke, strokeWay } from '../core/gpencilpaintops.js';
import { drawSettings } from '../core/gpencilland.js';
import { strokesAt } from '../core/gpencil.js';
import { editFrames } from '../core/gpenciledit.js';
import { layerHidden, layerLocked, slotMaterial } from '../core/gpencildata.js';
import { activeWeights } from '../core/gpencilcolorops.js';
import { sight } from '../core/gpencilplane.js';
import { getOp } from '../core/ops.js';
import { fromLight } from '../core/paintcolor.js';
import { weightColor } from '../core/sculpt.js';
import { h, svg } from './dom.js';
import { addEnumNames, enumName, nameOf, t } from './i18n.js';
import { icon } from './icons.js';
import { askOp } from './askop.js';
import { presetRow } from './presetui.js';
import { button, colorField, numField, panel, row, select, toggle } from './widgets.js';

addEnumNames({
  PAINT_GPENCIL: ['Draw Strokes', '스트로크 그리기'],
  SIDE: ['Side', '옆'], CLOSE: ['Close', '닫기'], OPEN: ['Open', '열기'], FLIP: ['Flip', '뒤집기'], JOIN: ['Join', '잇기'], LAYER: ['Layer', '레이어'], ABOVE: ['Above', '위'], BELOW: ['Below', '아래'], VERTEX_COLOR: ['Vertex Color', '칠한 색'], OPACITY: ['Opacity', '불투명도'],
  ADAPTIVE: ['Adaptive', '모양에 맞춰'], SAMPLE: ['Sample', '고른 간격'], MERGE: ['Merge', '가까운 점 합치기'], FOREGROUND: ['Black', '검은 쪽으로'], BACKGROUND: ['White', '흰 쪽으로'], MINORITY: ['Minority', '적은 쪽으로'], MAJORITY: ['Majority', '많은 쪽으로'],
  DRAW: ['Draw', '그리기'], DRAW_STRAIGHT: ['Straight Lines', '직선'], DRAW_POLY: ['Polylines', '이어진 직선'], ERASER: ['Eraser', '지우개'], ARROW: ['Arrow', '화살표'], COLOR1: ['Red', '빨강'], COLOR2: ['Orange', '주황'], COLOR3: ['Yellow', '노랑'], COLOR4: ['Green', '초록'], COLOR5: ['Blue', '파랑'], COLOR6: ['Violet', '보라'], COLOR7: ['Pink', '분홍'], COLOR8: ['Brown', '갈색'],
  SCULPT_GPENCIL: ['Sculpt Strokes', '스트로크 스컬프트'], VERTEX_GPENCIL: ['Vertex Paint Strokes', '스트로크 꼭짓점 페인트'], WEIGHT_GPENCIL: ['Weight Paint Strokes', '스트로크 웨이트 페인트'],
  JOINCOPY: ['Join Copies', '복사해서 잇기'], ACTIVE_FRAME: ['This Frame', '현재 프레임'], ALL_FRAMES: ['All Frames', '모든 프레임'], SEGMENT: ['Between Crossings', '교차점 사이'], STROKE: ['Stroke', '스트로크'],
  ALL_ABOVE: ['All Above', '위 전부'], ALL_BELOW: ['All Below', '아래 전부'], ENDS: ['Nearest End', '가까운 끝'], FIRST: ['First Point', '첫 점'], ROUND: ['Round', '둥글게'], FLAT: ['Flat', '평평하게'], HARD: ['Cut', '자르기'], SOFT: ['Fade', '옅게'],
});
const MODES = { PAINT_GPENCIL: 'PAINT', SCULPT_GPENCIL: 'SCULPT', VERTEX_GPENCIL: 'VERTEX', WEIGHT_GPENCIL: 'WEIGHT' };
const LABELS = { PAINT: ['Draw Strokes', '스트로크 그리기'], SCULPT: ['Sculpt Strokes', '스트로크 스컬프트'], VERTEX: ['Paint Strokes', '스트로크 칠하기'], WEIGHT: ['Weights', '스트로크 가중치'] };
const RUNS = { PAINT: 'Draw', SCULPT: 'Sculpt', VERTEX: 'Vertex Paint', WEIGHT: 'Weight Paint' };
/** Tools of the drawing mode besides its brushes. */
const SHAPE_TOOLS = { LINE: [2, 'gp-line', 'Line', '선'], POLYLINE: [Infinity, 'gp-polyline', 'Polyline', '폴리라인'], ARC: [3, 'gp-arc', 'Arc', '호'], CURVE: [4, 'gp-curve', 'Curve', '커브'], BOX: [2, 'gp-box', 'Box', '상자'], CIRCLE: [2, 'gp-circle', 'Circle', '원'] };
const EXTRA = { TRIM: ['gp-trim', 'Trim', '자르기'], ERASE_BOX: ['tool-box', 'Erase Box', '상자 지우기'], ERASE_LASSO: ['tool-lasso', 'Erase Lasso', '올가미 지우기'], ...Object.fromEntries(Object.entries(SHAPE_TOOLS).map(([k, [, glyph, en, ko]]) => [k, [glyph, en, ko]])) };
/** The tool that is not a brush, or null while the brush is in hand; shared by every view. */
const hand = { extra: null, subdivision: {} };
const OLD_TOOLS = ['ERASE', 'FILL', 'SCULPT', 'VERTEX_PAINT', 'WEIGHT_PAINT'];

export function createDrawingUi(app, view) {
  const { root, canvas, redraw } = view;
  const object = () => activeObject(app.doc);
  const mode = () => (object()?.type === 'GPENCIL' ? MODES[app.doc.mode] ?? null : null);
  const active = () => Boolean(mode());
  const extra = () => (mode() === 'PAINT' ? hand.extra : null);
  /** Drawings whose panel still has one of the older tools in hand are drawn on by the view itself. */
  const older = () => mode() === 'PAINT' && OLD_TOOLS.includes(object().data.tool);
  const tool = () => brushTool(app.doc, mode());
  const brush = () => brushOf(app.doc, mode(), tool());
  const pickBrush = (id) => { hand.extra = null; if (object().data.tool) object().data.tool = 'DRAW'; setBrushTool(app.doc, mode(), id); app.invalidate(); };
  const pickExtra = (id) => { stopShape(true); hand.extra = id; if (object().data.tool) object().data.tool = 'DRAW'; app.invalidate(); };
  const high = () => root.getBoundingClientRect().height;
  const up0 = (p) => [p.x, high() - p.y];

  let starter = null;
  let stroke = null;
  let region = null;
  let shape = null;
  let once = null;
  const outlineEl = svg('<svg class="lasso-select" data-testid="gp-lasso" style="display:none"><polygon/></svg>');
  const boxEl = h('div', { className: 'box-select', style: { display: 'none' } });
  const knobs = h('div', { dataset: { testid: 'gp-knobs' }, style: { position: 'absolute', inset: '0', pointerEvents: 'none' } });
  root.append(outlineEl, boxEl, knobs);
  const show = (el, on) => { el.style.display = on ? 'block' : 'none'; };
  const touch = () => { app.touch(); view.buildCage(); redraw(); };
  /** What is drawn, to go back to. The strokes themselves are kept when only whole ones come and go. */
  const keep = (deep) => { const { data } = object(); return { data, copy: deep ? structuredClone(data) : { ...data, layers: data.layers.map((l) => ({ ...l, strokes: [...l.strokes], ...(l.blanks ? { blanks: [...l.blanks] } : {}) })) } }; };
  const back = ({ data, copy }, deep) => { const now = deep ? structuredClone(copy) : { ...copy, layers: copy.layers.map((l) => ({ ...l, strokes: [...l.strokes], ...(l.blanks ? { blanks: [...l.blanks] } : {}) })) }; for (const k of Object.keys(data)) if (!(k in now)) delete data[k]; Object.assign(data, now); };
  const cannot = () => { app.status(t('The active layer is hidden, locked or a group: choose or add another', '활성 레이어가 숨겨져 있거나 잠겨 있거나 그룹입니다. 다른 레이어를 고르거나 추가하세요'), true); return true; };

  // ─────────────── brushes
  const pressure = (e) => (e.pointerType === 'pen' ? Math.max(0.01, e.pressure) : 1);
  const beginStroke = (e, p, way) => {
    const before = keep(true);
    const run = openBrush(app.ctx, { ...strokeWay(app.ctx, way), view: sight(app.ctx, object()) });
    if (!run) return cannot();
    stroke = { run, before, last: p, mode: mode() };
    canvas.setPointerCapture(e.pointerId);
    run.add({ ...p, pressure: pressure(e) });
    touch();
    return true;
  };
  const fillAt = (e, p) => {
    if (e.altKey) return beginStroke(e, p, {});
    if (!app.op('grease_pencil.fill', { location: up0(p), invert: e.ctrlKey, precision: e.shiftKey })) app.status(t('No closed area here: raise Close Gaps, or draw the missing line with Alt', '여기에는 닫힌 영역이 없습니다. 틈 메우기를 키우거나 Alt로 끌어 빠진 선을 그리세요'), true);
    return true;
  };

  // ─────────────── shapes
  const divisions = () => hand.subdivision[shape?.type ?? hand.extra] ?? ({ ARC: 62, CURVE: 62, CIRCLE: 94, BOX: 3 }[shape?.type ?? hand.extra] ?? 6);
  /** The places a shape is made of, from where it was begun to where the pointer is. */
  const lay = (type, a, b) => {
    const at = (x, y) => ({ x, y });
    if (type === 'ARC') return [a, at(a.x, b.y), b];
    if (type === 'CURVE') return [a, at(a.x + (b.x - a.x) / 3, a.y + (b.y - a.y) / 3), at(a.x + ((b.x - a.x) * 2) / 3, a.y + ((b.y - a.y) * 2) / 3), b];
    return [a, b];
  };
  const drawShape = () => {
    back(shape.before);
    const target = layerToDraw(app.ctx);
    const places = shape.places.map((p) => [p.x, p.y]);
    if (target && (places.length > 2 || Math.hypot(places[0][0] - places.at(-1)[0], places[0][1] - places.at(-1)[1]) > 1)) { shapeStroke(app.ctx, shape.view, shape.type, places, divisions(), target); shape.made = true; } else shape.made = false;
    knobs.replaceChildren(...(shape.set ? shape.places.map((p, i) => h('i', { dataset: { testid: `gp-knob-${i}` }, style: { position: 'absolute', left: `${p.x - 5}px`, top: `${p.y - 5}px`, width: '10px', height: '10px', borderRadius: '50%', background: 'var(--accent)', border: '1.5px solid #fff', boxSizing: 'border-box' } })) : []));
    touch();
  };
  const stopShape = (save) => {
    if (!shape) return;
    const s = shape;
    shape = null;
    knobs.replaceChildren();
    if (save && s.made) app.commit(nameOf(getOp(`grease_pencil.primitive_${s.type.toLowerCase()}`))); else { back(s.before); touch(); }
    app.status('');
  };
  const hint = () => app.status(t(`${enumName(shape.type)}: ${divisions()} subdivisions (wheel or +/-) · drag the handles · E goes on from the end · Enter or a click beside it keeps it, Esc drops it`, `${enumName(shape.type)}: ${divisions()} 나눔 (휠 또는 +/-) · 손잡이를 끌어 고침 · E로 끝에서 이어 그리기 · Enter나 빈 곳 클릭으로 확정, Esc로 취소`));
  const squared = (type, a, p, e) => {
    if (!e.shiftKey) return p;
    const [dx, dy] = [p.x - a.x, p.y - a.y];
    if (type === 'BOX' || type === 'CIRCLE') { const r = Math.max(Math.abs(dx), Math.abs(dy)); return { x: a.x + Math.sign(dx || 1) * r, y: a.y + Math.sign(dy || 1) * r }; }
    const turn = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
    const long = Math.hypot(dx, dy);
    return { x: a.x + long * Math.cos(turn), y: a.y + long * Math.sin(turn) };
  };
  const shapeDown = (e, p) => {
    if (shape) {
      const at = shape.places.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 11);
      if (shape.type === 'POLYLINE' && !shape.set) { shape.places.push({ ...p }); drawShape(); return; }
      if (at >= 0) { shape.grab = at; canvas.setPointerCapture(e.pointerId); return; }
      stopShape(true);
      if (extra() === null || !(extra() in SHAPE_TOOLS)) return;
    }
    const before = keep();
    if (!layerToDraw(app.ctx)) { cannot(); return; }
    back(before);
    shape = { type: extra(), from: p, places: [{ ...p }, { ...p }], before, view: sight(app.ctx, object()), set: false, grab: null, made: false };
    canvas.setPointerCapture(e.pointerId);
    if (shape.type === 'POLYLINE') app.status(t('Click for each corner. Enter or the right button ends the line, Esc cancels', '모서리마다 누르세요. Enter나 오른쪽 버튼으로 끝내고, Esc로 취소합니다'));
  };
  const shapeMove = (e, p) => {
    if (shape.grab != null) { shape.places[shape.grab] = { ...p }; drawShape(); return; }
    if (shape.set) return;
    if (shape.type === 'POLYLINE') { shape.places[shape.places.length - 1] = squared('LINE', shape.places.at(-2), p, e); drawShape(); return; }
    let [a, b] = [shape.from, squared(shape.type, shape.from, p, e)];
    if (e.altKey) a = { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
    shape.places = lay(shape.type, a, b);
    drawShape();
  };
  const shapeUp = () => {
    if (shape.grab != null) { shape.grab = null; return; }
    if (shape.type === 'POLYLINE' || shape.set) return;
    if (!shape.made) { stopShape(false); return; }
    shape.set = true;
    drawShape();
    hint();
  };
  const shapeSteps = (by) => { hand.subdivision[shape.type] = Math.max(0, Math.min(1000, divisions() + by)); drawShape(); if (shape.set) hint(); };
  /** Goes on with a new piece from where this one ended. */
  const shapeOn = () => {
    const { type } = shape;
    const end = shape.places.at(-1);
    const to = { ...view.mouse() };
    stopShape(true);
    const before = keep();
    shape = { type, from: end, places: lay(type, end, to), before, view: sight(app.ctx, object()), set: false, grab: null, made: false, free: true };
    drawShape();
  };
  canvas.addEventListener('wheel', (e) => { if (!shape) return; e.preventDefault(); e.stopImmediatePropagation(); shapeSteps(e.deltaY < 0 ? 1 : -1); }, { passive: false, capture: true });

  // ─────────────── regions: boxes and lassos that take away
  const regionDown = (e, p, kind, id) => { region = { kind, id, from: p, path: [p] }; canvas.setPointerCapture(e.pointerId); };
  const regionMove = (p) => {
    region.path.push(p);
    if (region.kind === 'box') { const { from } = region; show(boxEl, true); Object.assign(boxEl.style, { left: `${Math.min(p.x, from.x)}px`, top: `${Math.min(p.y, from.y)}px`, width: `${Math.abs(p.x - from.x)}px`, height: `${Math.abs(p.y - from.y)}px` }); return; }
    show(outlineEl, true);
    outlineEl.querySelector('polygon').setAttribute('points', region.path.map((q) => `${q.x},${q.y}`).join(' '));
  };
  const regionUp = () => {
    const r = region;
    region = null;
    show(boxEl, false);
    show(outlineEl, false);
    const p = r.path.at(-1);
    if (r.kind === 'box') { if (Math.hypot(p.x - r.from.x, p.y - r.from.y) < 3) return; const [a, b] = [up0(r.from), up0(p)]; app.op('grease_pencil.erase_box', { xmin: Math.min(a[0], b[0]), xmax: Math.max(a[0], b[0]), ymin: Math.min(a[1], b[1]), ymax: Math.max(a[1], b[1]) }); } else if (r.path.length > 2) app.op(`grease_pencil.${r.id}`, { path: r.path.map(up0) });
  };

  // ─────────────── a line drawn over what is chosen: the texture gradient
  const gradient = () => { once = { kind: 'line', id: 'grease_pencil.texture_gradient' }; canvas.style.cursor = 'crosshair'; app.status(t('Drag a line: the texture runs along it. Esc cancels', '선을 끄세요. 텍스처가 그 선을 따라 놓입니다. Esc는 취소')); return true; };
  const endOnce = () => { once = null; canvas.style.cursor = ''; outlineEl.querySelector('polygon').setAttribute('points', ''); show(outlineEl, false); app.status(''); };
  const pickPoint = (id, text) => { once = { kind: 'point', id }; canvas.style.cursor = 'crosshair'; app.status(text); return true; };

  // ─────────────── the pointer
  const down = (e, p) => {
    if (once) {
      if (e.button !== 0) { endOnce(); view.eatMenu(); return true; }
      if (once.kind === 'point') { const { id } = once; endOnce(); app.op(id, { location: up0(p) }); return true; }
      once.from = p;
      canvas.setPointerCapture(e.pointerId);
      return true;
    }
    if (!active()) return false;
    if (shape && e.button === 2) { if (shape.type === 'POLYLINE' && !shape.set) { if (shape.places.length > 2) shape.places.pop(); drawShape(); } stopShape(true); view.eatMenu(); return true; }
    if (shape?.free && e.button === 0) { shape.free = false; shape.set = shape.type !== 'POLYLINE'; if (shape.set) { drawShape(); hint(); } else shape.places.push({ ...p }); return true; }
    if (e.button === 2 && e.ctrlKey && e.altKey && mode() === 'PAINT') { view.eatMenu(); regionDown(e, p, 'lasso', 'erase_lasso'); return true; }
    if (e.button !== 0 && e.button !== 5) return false;
    if (older()) return false;
    const x = extra();
    if (e.altKey && !x && !(mode() === 'PAINT' && tool() === 'FILL')) return false;
    if (x in SHAPE_TOOLS) { shapeDown(e, p); return true; }
    if (x === 'ERASE_BOX') { regionDown(e, p, 'box', 'erase_box'); return true; }
    if (x) { regionDown(e, p, 'lasso', x === 'TRIM' ? 'stroke_trim' : 'erase_lasso'); return true; }
    if (mode() === 'PAINT' && tool() === 'FILL' && e.button === 0) return fillAt(e, p);
    const way = { pen_flip: e.button === 5 || (e.buttons & 32) !== 0, mode: e.ctrlKey ? (mode() === 'PAINT' ? 'ERASE' : 'INVERT') : e.shiftKey && mode() !== 'PAINT' ? 'SMOOTH' : 'NORMAL' };
    if (mode() === 'WEIGHT' && object().data.lockedGroups?.includes(activeWeights(object().data))) { app.status(t('The active vertex group is locked', '활성 꼭짓점 그룹이 잠겨 있습니다'), true); return true; }
    return beginStroke(e, p, way);
  };
  const move = (e, p) => {
    if (once?.from) { show(outlineEl, true); outlineEl.querySelector('polygon').setAttribute('points', `${once.from.x},${once.from.y} ${p.x},${p.y}`); return true; }
    if (region) { regionMove(p); return true; }
    if (shape && (shape.grab != null || !shape.set)) { shapeMove(e, p); return true; }
    if (!stroke) return false;
    if (p.x === stroke.last.x && p.y === stroke.last.y) return true;
    stroke.last = p;
    stroke.run.add({ ...p, pressure: pressure(e), straight: stroke.mode === 'PAINT' && e.shiftKey });
    touch();
    return true;
  };
  const up = (e, p = view.mouse()) => {
    if (once?.from) { const { id, from } = once; const [a, b] = [up0(from), up0(p)]; endOnce(); if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 2) app.op(id, { xstart: a[0], ystart: a[1], xend: b[0], yend: b[1] }); return true; }
    if (region) { regionUp(); return true; }
    if (shape) { if (!shape.free) shapeUp(); return true; }
    if (!stroke) return false;
    const s = stroke;
    stroke = null;
    if (s.run.finish()) app.commit(t(RUNS[s.mode], LABELS[s.mode][1])); else back(s.before, true);
    touch();
    return true;
  };
  const cancel = () => {
    if (once) endOnce();
    region = null;
    show(boxEl, false);
    show(outlineEl, false);
    if (shape) stopShape(false);
    if (stroke) { back(stroke.before, true); stroke = null; touch(); }
  };

  // ─────────────── what is drawn over the view
  const points = (pos, col, size) => Object.assign(new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 3)), new THREE.PointsMaterial({ vertexColors: true, size, sizeAttenuation: false, depthTest: false, transparent: true })), { renderOrder: 7, frustumCulled: false });
  const cage = (group) => {
    if (!active()) return false;
    const o = object();
    group.matrix.copy(worldMatrix(app.doc, o));
    group.matrixWorldNeedsUpdate = true;
    const { data } = o;
    const weights = mode() === 'WEIGHT' ? activeWeights(data) : null;
    const masked = mode() !== 'PAINT' && data.selectedOnly;
    const [pos, col, guides] = [[], [], []];
    for (const l of data.layers) {
      if (layerHidden(data, l)) continue;
      for (const s of editFrames(data, l, app.doc.frame).flatMap((f) => strokesAt(l, f))) {
        if (s.guide) { for (let i = 0; i + 1 < s.points.length; i++) guides.push(...s.points[i], ...s.points[i + 1]); continue; }
        if (layerLocked(data, l) || slotMaterial(app.doc, o, s.material)?.gp?.hide) continue;
        if (mode() === 'WEIGHT') s.points.forEach((p, i) => { pos.push(...p); col.push(...(weights ? weightColor(s.weights?.[weights]?.[i] ?? 0) : [0.1, 0.1, 0.1])); });
        else if (masked) s.points.forEach((p, i) => { pos.push(...p); col.push(...((s.sel?.[i] ?? 0) & 1 ? [1, 0.63, 0.19] : [0.08, 0.08, 0.08])); });
      }
    }
    if (pos.length) group.add(points(pos, col, mode() === 'WEIGHT' ? 7 : 4));
    if (guides.length) group.add(Object.assign(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(guides, 3)), new THREE.LineBasicMaterial({ color: 0x2f8cff, depthTest: false, transparent: true })), { renderOrder: 7, frustumCulled: false }));
    return true;
  };

  // ─────────────── menus
  const put = (id) => `grease_pencil.${id}`;
  const sub = (en, ko, glyph, items, testid) => ({ label: t(en, ko), icon: glyph, items, testid });
  const act = (en, ko, glyph, shortcut, onClick, testid) => ({ label: t(en, ko), icon: glyph, shortcut, onClick, testid });
  /** A command that asks for its settings first. */
  const ask = (item, id, label, opts = {}) => ({ ...item(put(id), undefined, label, opts), onClick: () => askOp(app, put(id), { height: 300 }) });
  const each = (item, id, name, kinds, more = {}) => kinds.map((k) => item(put(id), { ...more, [name]: k }, enumName(k), { key: '' }));
  const slots = (item, id, key = 'material') => (object().materials ?? []).map((mat, i) => ({ ...item(put(id), id === 'set_material' ? { slot: String(i) } : undefined, app.doc.materials.find((m) => m.id === mat)?.name ?? '—', { icon: 'material', key: '' }), onClick: () => { if (id === 'stroke_material_set') app.op(put(id), { [key]: app.doc.materials.find((m) => m.id === mat)?.name ?? '' }); else app.op(put(id), { slot: String(i) }); }, checked: (object().data.activeMaterial ?? 0) === i }));
  const chooseItems = (item) => [
    item(put('select_all'), { action: 'SELECT' }, t('All', '모두'), { key: 'A' }), item(put('select_all'), { action: 'DESELECT' }, t('None', '해제'), { icon: 'select-none', key: 'Alt+A' }), item(put('select_all'), { action: 'INVERT' }, t('Invert', '반전'), { icon: 'select-invert', key: 'Ctrl+I' }), null,
    item(put('select_linked')), item(put('select_alternate')), ask(item, 'select_random'), item(put('select_ends'), { amount_start: 1, amount_end: 0 }, t('First Points', '첫 점')), item(put('select_ends'), { amount_start: 0, amount_end: 1 }, t('Last Points', '끝 점')),
    { ...sub('Select Similar', '비슷한 것 선택', 'select-similar', each(item, 'select_similar', 'mode', ['LAYER', 'MATERIAL', 'VERTEX_COLOR', 'RADIUS', 'OPACITY'])), shortcut: 'Shift+G' }, item(put('select_more')), item(put('select_less')),
    null, { label: t('Multiframe Editing', '여러 프레임 함께 편집'), icon: 'keyframe', checked: Boolean(object().data.multiFrame), testid: 'gp-multi-frame', onClick: together },
  ];
  const selectModes = (item) => ['POINT', 'STROKE', 'SEGMENT'].map((m, i) => ({ ...item(put('set_selection_mode'), { mode: m }, enumName(m), { key: String(i + 1) }), checked: (object().data.selectMode ?? 'POINT') === m }));
  const layerItems = (item) => { const { data } = object(); return [...data.layers.map((l) => ({ ...item(put('move_to_layer'), { target_layer_name: l.name }, l.name, { icon: 'layers', key: '' }), checked: data.layers[data.activeLayer] === l })), null, item(put('move_to_layer'), { target_layer_name: t('Layer', '레이어'), add_new_layer: true }, t('New Layer', '새 레이어'), { icon: 'add', key: '' })]; };
  const deleteItems = (item) => [item(put('delete'), undefined, t('Delete', '삭제'), { key: 'X' }), ...[['POINTS', t('Dissolve', '점만 없애기')], ['BETWEEN', t('Dissolve Between', '사이 점 없애기')], ['UNSELECT', t('Dissolve Unselected', '선택 안 한 점 없애기')]].map(([type, label]) => item(put('dissolve'), { type }, label, { key: '' })), null, item(put('delete_frame'), { type: 'ACTIVE_FRAME' }, t('Delete This Drawing', '현재 프레임의 그림 지우기'), { key: '' }), item(put('delete_frame'), { type: 'ALL_FRAMES' }, t('Delete Every Drawing', '모든 프레임의 그림 지우기'), { key: '' })];
  const frameItems = (item) => [
    { ...item(put('interpolate')), onClick: interpolate }, ask(item, 'interpolate_sequence'), item(put('delete_breakdown')), null, item(put('insert_blank_frame')), item(put('frame_duplicate')), item(put('frame_duplicate'), { all: true }, t('Duplicate Frame, All Layers', '프레임 복제 (모든 레이어)'), { key: '' }), item(put('active_frame_delete'), { all: true }, t('Delete Frame, All Layers', '프레임 지우기 (모든 레이어)'), { key: '' }), item(put('frame_clean_duplicate')), ask(item, 'bake_grease_pencil_animation'),
  ];
  const colorItems = (item) => [item(put('vertex_color_set'), undefined, t('Set Color', '색으로 채우기')), item(put('stroke_reset_vertex_color')), item(put('vertex_color_invert')), ask(item, 'vertex_color_levels'), ask(item, 'vertex_color_hsv'), ask(item, 'vertex_color_brightness_contrast')];
  const weightItems = (item) => [item(put('weight_invert')), ask(item, 'vertex_group_smooth'), item(put('vertex_group_normalize')), ask(item, 'vertex_group_normalize_all'), null, item(put('weight_toggle_direction')), { ...item(put('weight_sample')), onClick: () => pickPoint(put('weight_sample'), t('Click the point whose weight to take', '가중치를 가져올 점을 누르세요')) }];
  const cleanItems = (item) => [ask(item, 'clean_loose'), ask(item, 'stroke_merge_by_distance'), ask(item, 'reproject'), item(put('remove_fill_guides'))];
  const transform = (view3) => sub('Transform', '트랜스폼', 'tool-transform', [act('Move', '이동', 'tool-move', 'G', () => view.startModal('G')), act('Rotate', '회전', 'tool-rotate', 'R', () => view.startModal('R')), act('Scale', '크기', 'tool-scale', 'S', () => view.startModal('S')), ...view3]);
  const going = (id) => () => { if (app.op(put(id))) view.startModal('G', { wasNew: true }); };
  /** The menu of Edit Mode. `radius`, `tilt`: the rows that change those with the pointer. */
  const editItems = (item, radius, opacity) => [
    transform([null, radius, opacity]), sub('Snap', '스냅', 'snap', [item(put('snap_to_grid')), item(put('snap_to_cursor'), { use_offset: true }, t('Selection to Cursor, Keep Offset', '선택을 커서로 (간격 유지)')), item(put('snap_to_cursor'), { use_offset: false }, t('Selection to Cursor', '선택을 커서로')), null, item(put('snap_cursor_to_selected')), item('view3d.snap_cursor_to_center')]), null,
    item(put('extrude_move'), undefined, t('Extrude', '돌출'), { run: going('extrude') }), item(put('duplicate_move'), undefined, t('Duplicate', '복제'), { run: going('duplicate') }), item(put('copy')), item(put('paste')), item(put('paste'), { type: 'LAYER' }, t('Paste by Layer', '레이어별로 붙여넣기'), { key: '' }), null,
    sub('Stroke', '스트로크', 'gpencil', [item(put('stroke_subdivide')), ask(item, 'stroke_subdivide_smooth'), ask(item, 'stroke_simplify'), ask(item, 'stroke_smooth'), null, item(put('join_selection'), { type: 'JOIN' }, t('Join', '잇기')), item(put('join_selection'), { type: 'JOINCOPY' }, t('Join Copies', '복사해서 잇기'), { key: '' }), item(put('stroke_split')), null, item(put('cyclical_set'), { type: 'TOGGLE' }, t('Toggle Cyclic', '닫기/열기')), item(put('stroke_switch_direction')), item(put('set_start_point')), sub('Caps', '끝 모양', 'caps', each(item, 'caps_set', 'type', ['ROUND', 'FLAT', 'START', 'END'])), null, ask(item, 'set_uniform_thickness'), ask(item, 'set_uniform_opacity'), item(put('outline'))]),
    sub('Curve Type', '커브 종류', 'curve', [...each(item, 'set_curve_type', 'type', ['POLY', 'BEZIER', 'CATMULL_ROM', 'NURBS']), null, sub('Convert, Keeping the Shape', '모양을 지켜 바꾸기', 'curve', each(item, 'convert_curve_type', 'type', ['POLY', 'BEZIER', 'CATMULL_ROM', 'NURBS'])), { ...sub('Handle Type', '핸들 종류', 'handle', each(item, 'set_handle_type', 'type', ['FREE', 'AUTO', 'VECTOR', 'ALIGN'])), shortcut: 'V' }, ask(item, 'set_curve_resolution')]),
    sub('Arrange', '순서', 'sort', each(item, 'reorder', 'direction', ['TOP', 'UP', 'DOWN', 'BOTTOM'])), { ...sub('Move to Layer', '레이어로 옮기기', 'layers', layerItems(item)), shortcut: 'M' },
    sub('Material', '재질', 'material', [sub('Assign', '지정', 'material', slots(item, 'stroke_material_set')), sub('Set Active', '활성 재질', 'material', slots(item, 'set_material')), item(put('set_active_material')), item(put('material_select'))]), sub('Colors', '색', 'color', colorItems(item)), sub('Texture', '텍스처', 'gradient', [{ ...item(put('texture_gradient')), onClick: gradient }, item(put('reset_uvs'))]),
    sub('Clean Up', '정리', 'clean', cleanItems(item)), sub('Animation', '애니메이션', 'keyframe', frameItems(item)), { ...sub('Separate', '분리', 'separate', each(item, 'separate', 'mode', ['SELECTED', 'MATERIAL', 'LAYER'])), shortcut: 'P' }, null, { ...sub('Delete', '삭제', 'delete', deleteItems(item)), shortcut: 'X' },
  ];
  const layerShow = (item) => sub('Layers', '레이어', 'layers', [item(put('layer_hide')), item(put('layer_hide'), { unselected: true }, t('Hide the Others', '나머지 숨기기'), { key: '' }), item(put('layer_reveal')), item(put('layer_isolate')), item(put('layer_lock_all'))]);
  /** What the Object menu offers for a drawing: rows that cannot run are left out by the caller. */
  const objectItems = (item) => {
    const { data } = object();
    const has = (data.modifiers ?? []).some((m) => m.type === 'LINEART');
    return [
      sub('Animation', '애니메이션', 'keyframe', frameItems(item).slice(4)), layerShow(item), ask(item, 'layer_duplicate_object'), ask(item, 'material_copy_to_object'),
      ...(has ? [null, item('object.lineart_bake_strokes'), item('object.lineart_clear')] : []), null, item('gpencil.convert'),
    ];
  };
  const mainItems = (item) => {
    const m = mode();
    const sizes = [act('Brush Radius', '브러시 반지름', 'radius', 'F', radiusModal, 'gp-radius'), ...('strength' in brush() ? [act('Brush Strength', '브러시 세기', 'strength', 'Shift+F', strengthModal, 'gp-strength')] : [])];
    if (m === 'PAINT') return [...sizes, ...(colorBrush(app.ctx) ? [item('gpencil.tint_flip')] : []), null, sub('Animation', '애니메이션', 'keyframe', frameItems(item)), layerShow(item), sub('Active Material', '활성 재질', 'material', slots(item, 'set_material')), sub('Clean Up', '정리', 'clean', cleanItems(item)), null, act('Erase Box', '상자로 지우기', 'eraser', 'B', () => boxErase(), 'gp-erase-box'), item(put('delete_frame'), { type: 'ACTIVE_FRAME' }, t('Delete This Drawing', '현재 프레임의 그림 지우기'), { key: '' })];
    if (m === 'SCULPT') return [...sizes, null, sub('Animation', '애니메이션', 'keyframe', frameItems(item)), layerShow(item), item(put('stroke_merge_by_distance'))];
    if (m === 'VERTEX') return [...sizes, ...(colorBrush(app.ctx) ? [item('gpencil.tint_flip')] : []), null, ...colorItems(item)];
    return [...sizes, null, ...weightItems(item)];
  };
  const selectItems = (item) => (mode() === 'PAINT' ? [] : [{ label: t('Work on Selected Points Only', '선택한 점만 작업'), icon: 'select-mode', checked: Boolean(object().data.selectedOnly), testid: 'gp-selected-only', onClick: onlySelected }, null, ...chooseItems(item)]);
  const together = () => { const { data } = object(); if (data.multiFrame) delete data.multiFrame; else data.multiFrame = true; app.changed(t('Multiframe Editing', '여러 프레임 함께 편집')); };
  const onlySelected = () => { const { data } = object(); data.selectedOnly = !data.selectedOnly; app.commitSelection(); app.invalidate(); };

  // ─────────────── keys
  const resize = (key, label, unit) => { const [m, id] = [mode(), tool()]; const was = brush()[key]; if (was == null) return true; return starter({ label, kind: 'slide', apply: (v, typed) => { const to = typed ? v : unit(was, v); setBrush(app.doc, m, id, { [key]: to }); return to; }, cancel: () => setBrush(app.doc, m, id, { [key]: was }), done: () => app.invalidate() }); };
  const scene = () => mode() === 'PAINT' && tool() === 'DRAW' && brush().unit === 'SCENE';
  const limit = (x, a, b) => Math.max(a, Math.min(b, x));
  const radiusModal = () => (scene() ? resize('radius', t('Radius', '반지름'), (r, v) => limit(r * Math.exp(v / 120), 1e-4, 10)) : resize('size', t('Radius', '반지름'), (r, v) => limit(Math.round(r + v), 1, 500)));
  const strengthModal = () => resize('strength', t('Strength', '세기'), (r, v) => limit(r + v / 200, 0, 1));
  const scale = (k) => { if (older()) return; if (scene()) setBrush(app.doc, 'PAINT', 'DRAW', { radius: limit(brush().radius * k, 1e-4, 10) }); else if ('size' in brush()) setBrush(app.doc, mode(), tool(), { size: limit(Math.round(brush().size * k + Math.sign(k - 1)), 1, 500) }); app.invalidate(); };
  const boxErase = () => { pickExtra('ERASE_BOX'); app.status(t('Drag a box over what to erase', '지울 곳을 상자로 끄세요')); return true; };
  /** The drawing between two others, as far from one to the other as the pointer went. */
  const interpolate = () => {
    if (!app.canRun(put('interpolate'))) return true;
    const o = object();
    const before = { data: o.data, copy: structuredClone(o.data) };
    let shift = 0;
    const run = () => { back(before, true); const op = getOp(put('interpolate')); op.exec(app.ctx, { ...Object.fromEntries(op.props.map((p) => [p.name, p.def])), shift }); };
    run();
    return starter({ label: t('Interpolate', '보간'), kind: 'slide', apply: (v, typed) => { shift = limit(typed ? v : v / 200, -1, 1); run(); return shift; }, cancel: () => back(before, true), done: () => { back(before, true); app.op(put('interpolate'), { shift }); } });
  };
  const run = (id, props) => { if (app.canRun(put(id))) app.op(put(id), props); return true; };
  const open = (items) => { view.openMenuAt(items); return true; };
  const common = (key, c, a, s) => {
    if (key === 'e' && c) return s ? (app.canRun(put('interpolate_sequence')) && askOp(app, put('interpolate_sequence'), { height: 340 }), true) : interpolate();
    if (key === 'i' && s && !c) return a ? run('active_frame_delete', { all: true }) : run('insert_blank_frame');
    return null;
  };
  const onKey = (e, key, start) => {
    starter = start;
    const [c, a, s] = [e.ctrlKey || e.metaKey, e.altKey, e.shiftKey];
    const plain = !c && !a && !s;
    if (shape) {
      if (key === 'Escape') stopShape(false); else if (key === 'Enter') { if (shape.type === 'POLYLINE' && !shape.set && shape.places.length > 2) { shape.places.pop(); drawShape(); } stopShape(true); } else if (['+', '=', 'ArrowUp'].includes(key)) shapeSteps(1); else if (['-', 'ArrowDown'].includes(key)) shapeSteps(-1); else if (key === 'e' && shape.set && ['LINE', 'ARC', 'CURVE'].includes(shape.type)) shapeOn(); else return key.length === 1;
      return true;
    }
    if (key === 'Escape' && (stroke || region || once)) { cancel(); return true; }
    const shared = common(key, c, a, s);
    if (shared != null) return shared;
    if (key === 'f' && !c && !a) return s ? strengthModal() : radiusModal();
    if ((key === '[' || key === ']') && !c) { scale(key === '[' ? 0.9 : 1.1); return true; }
    const m = mode();
    if (m === 'PAINT') {
      if (plain && key === 'b') return boxErase();
      if (key === 'h' && !c) return a ? run('layer_reveal') : run('layer_hide', { unselected: s });
      if (plain && key === 'y') return open(object().data.layers.map((l, i) => ({ label: l.name, icon: 'layers', checked: object().data.activeLayer === i, onClick: () => { object().data.activeLayer = i; delete object().data.activeGroup; app.changed(t('Active Layer', '활성 레이어')); } })));
      if (plain && key === 'm' && object().materials?.length) return open(object().materials.map((id, i) => ({ label: app.doc.materials.find((x) => x.id === id)?.name ?? '—', icon: 'material', checked: (object().data.activeMaterial ?? 0) === i, onClick: () => app.op(put('set_material'), { slot: String(i) }) })));
    }
    if (plain && key === 'x' && (m === 'PAINT' || m === 'VERTEX')) { if (app.canRun('gpencil.tint_flip')) app.op('gpencil.tint_flip'); return true; }
    if (s && key === 'x' && m === 'WEIGHT') { run('weight_sample', { location: up0(view.mouse()) }); app.invalidate(); return true; }
    if (plain && key === 'd' && m === 'WEIGHT') return run('weight_toggle_direction');
    if (m !== 'PAINT') {
      if (key === 'a' && !c && !s) return run('select_all', { action: a ? 'DESELECT' : 'SELECT' });
      if (key === 'i' && c) return run('select_all', { action: 'INVERT' });
      if (plain && ['1', '2', '3'].includes(key)) return run('set_selection_mode', { mode: ['POINT', 'STROKE', 'SEGMENT'][Number(key) - 1] });
    }
    if (plain && key === 's' && s) return true;
    return false;
  };
  /** Keys of Edit Mode for strokes; null when a key is not theirs. */
  const editKey = (e, key, start, { item, linked }) => {
    starter = start;
    const [c, a, s] = [e.ctrlKey || e.metaKey, e.altKey, e.shiftKey];
    const plain = !c && !a && !s;
    if (once && key === 'Escape') { endOnce(); return true; }
    const shared = common(key, c, a, s);
    if (shared != null) return shared;
    if (c && e.code === 'NumpadAdd') return run('select_more');
    if (c && e.code === 'NumpadSubtract') return run('select_less');
    if (key === 'a' && !c && !s) return run('select_all', { action: a ? 'DESELECT' : 'SELECT' });
    if (key === 'i' && c) return run('select_all', { action: 'INVERT' });
    if (key === 'l') { if (c) return run('select_linked'); if (s) return run('select_alternate'); linked(); return true; }
    if (key === 'd' && s) { if (app.canRun(put('duplicate'))) going('duplicate')(); return true; }
    if (plain && key === 'e') { if (app.canRun(put('extrude'))) going('extrude')(); return true; }
    if (key === 'c' && c) return run('copy');
    if (key === 'v' && c) return run('paste', { type: s ? 'LAYER' : 'ACTIVE' });
    if (key === 'c' && a) return run('cyclical_set', { type: 'TOGGLE' });
    if (key === 'j' && c) return run('join_selection', { type: s ? 'JOINCOPY' : 'JOIN' });
    if (key === 'x' && c) return run('dissolve', { type: 'POINTS' });
    if (plain && (key === 'x' || key === 'Delete')) return open(deleteItems(item));
    if (plain && key === 'v') return open([...each(item, 'set_handle_type', 'type', ['FREE', 'AUTO', 'VECTOR', 'ALIGN']), null, item(put('stroke_split'), undefined, undefined, { key: '' })]);
    if (plain && key === 'm') return open(layerItems(item));
    if (plain && key === 'p') return open(each(item, 'separate', 'mode', ['SELECTED', 'MATERIAL', 'LAYER']));
    if (key === 'g' && s) return open(each(item, 'select_similar', 'mode', ['LAYER', 'MATERIAL', 'VERTEX_COLOR', 'RADIUS', 'OPACITY']));
    if (key === 'h' && !c) return a ? run('layer_reveal') : run('layer_hide', { unselected: s });
    if (plain && ['1', '2', '3'].includes(key)) return run('set_selection_mode', { mode: ['POINT', 'STROKE', 'SEGMENT'][Number(key) - 1] });
    return null;
  };

  // ─────────────── the shelf and the panels
  const toolbar = (shelf, toolButton) => {
    const m = mode();
    const x = extra();
    for (const [id, b] of Object.entries(GP_BRUSHES[m])) shelf.append(toolButton(`gp-${id}`, GLYPHS[`${m}.${id}`] ?? b.icon, nameOf(b), () => pickBrush(id), !x && !older() && tool() === id));
    if (m !== 'PAINT') return;
    shelf.append(h('div', { className: 'tool-sep' }));
    for (const [id, [glyph, en, ko]] of Object.entries(EXTRA)) shelf.append(toolButton(`gp-${id}`, glyph, t(en, ko), () => pickExtra(id), x === id));
  };
  const GLYPHS = { 'PAINT.DRAW': 'gp-pencil', 'PAINT.TINT': 'gp-tint', 'SCULPT.SMOOTH': 'gp-smooth', 'SCULPT.THICKNESS': 'gp-thick', 'SCULPT.STRENGTH': 'gp-strength', 'SCULPT.RANDOMIZE': 'gp-random', 'SCULPT.GRAB': 'gp-grab', 'SCULPT.PUSH': 'gp-push', 'SCULPT.TWIST': 'gp-twist', 'SCULPT.PINCH': 'gp-pinch' };
  /** One row for each setting of the brush in hand that counts just now. */
  const brushRows = () => {
    const [m, id, b] = [mode(), tool(), brush()];
    const set = (k, v) => { setBrush(app.doc, m, id, { [k]: v }); app.invalidate(); };
    const counts = { radius: b.unit !== 'VIEW', size: b.unit !== 'SCENE', stabilizeRadius: b.stabilize, stabilizeFactor: b.stabilize, postSteps: b.postSmooth > 0, color: b.colorMode !== 'MATERIAL', colorFactor: b.colorMode === 'VERTEX', colorOn: b.colorMode === 'VERTEX', angle: b.angleFactor > 0, randomHue: b.colorMode === 'VERTEX', randomSaturation: b.colorMode === 'VERTEX', randomValue: b.colorMode === 'VERTEX' };
    const out = { main: [], shape: [], random: [] };
    for (const [k, s] of Object.entries(GP_BRUSHES[m][id].settings)) {
      if (counts[k] === false) continue;
      const where = /^(random|jitter)/.test(k) ? 'random' : /^(stabilize|post|subdivide|simplify|trim|smooth|angle|caps|softness)/.test(k) && m === 'PAINT' && id === 'DRAW' ? 'shape' : 'main';
      const testid = `gp-set-${k}`;
      out[where].push(s.options ? row(nameOf(s), select({ value: b[k], options: s.options, testid, onChange: (v) => set(k, v) })) : s.color ? row(nameOf(s), colorField({ value: b[k], testid, onChange: (v, final) => { setBrush(app.doc, m, id, { [k]: v }); if (final) app.invalidate(); } }))
        : typeof s.def === 'boolean' ? toggle({ value: b[k], label: nameOf(s), testid, onChange: (v) => set(k, v) }) : row(nameOf(s), numField({ value: b[k], min: s.min, max: s.max, step: s.step, int: s.int, suffix: s.suffix, testid, onChange: (v) => setBrush(app.doc, m, id, { [k]: v }) })));
    }
    return out;
  };
  /** The palette the brushes of drawings share with vertex paint: a click takes a colour, with Ctrl as the second one. */
  const palettePanel = () => {
    const { doc } = app;
    const held = paletteOf(doc, 'VERTEX');
    const list = doc.palettes ?? [];
    const some = Boolean(held?.colors.length);
    const changed = (text) => app.changed(text, true);
    const small = (glyph, title, testid, onClick, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, 'aria-label': title, disabled, dataset: { testid }, onClick }, icon(glyph, 13));
    const use = (i, second) => {
      held.active = i;
      const color = [...held.colors[i].color];
      if (second) (doc.drawing ??= {}).secondColor = color; else setBrush(doc, ...colorBrush(app.ctx), { color, ...(brush().colorMode === 'MATERIAL' ? { colorMode: 'VERTEX' } : {}) });
      app.invalidate();
    };
    return panel('gp-palette', t('Palette', '팔레트'), [
      ...(held ? [row(t('Palette', '팔레트'), select({ value: held.id, options: list.map((x) => [x.id, x.name]), testid: 'gp-palette-choose', onChange: (v) => { setPalette(doc, 'VERTEX', v); app.invalidate(); } }))] : []),
      ...(some ? [h('div', { className: 'palette-grid', dataset: { testid: 'gp-palette-colors' } }, held.colors.map((c, i) => h('button', { type: 'button', className: `palette-cell${i === held.active ? ' on' : ''}`, title: t('Click: color, Ctrl-click: second color', '클릭: 색, Ctrl+클릭: 둘째 색'), 'aria-label': `${t('Color', '색')} ${i + 1}`, dataset: { testid: `gp-swatch-${i}` }, style: { background: `rgb(${c.color.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, fromLight(x))) * 255)).join(' ')})` }, onClick: (e) => use(i, e.ctrlKey) })))] : []),
      h('div', { className: 'tool-strip' }, [
        small('add', t('Add the brush color', '브러시 색 추가'), 'gp-palette-add', () => { addSwatch(doc, 'VERTEX', brush().color); changed(t('Add Color to Palette', '팔레트에 색 추가')); }), small('delete', t('Delete the color', '색 삭제'), 'gp-palette-delete', () => { held.colors.splice(held.active, 1); held.active = Math.min(held.active, held.colors.length - 1); changed(t('Delete Palette Color', '팔레트 색 삭제')); }, !some || held.active < 0),
        small('eyedropper', t('Pick from the screen', '화면에서 집기'), 'gp-palette-pick', () => app.op('ui.eyedropper_grease_pencil_color', { mode: 'PALETTE' })), small('new', t('New Palette', '새 팔레트'), 'gp-palette-new', () => { setPalette(doc, 'VERTEX', addPalette(doc).id); changed(t('New Palette', '새 팔레트')); }),
      ]),
    ], { icon: 'palette', closed: !some });
  };
  const settings = () => {
    const { doc } = app;
    const set = drawSettings(doc);
    const own = (doc.drawing ?? {});
    const put1 = (k, v) => { (doc.drawing ??= {})[k] = v; app.invalidate(); };
    const flag = (k, en, ko) => toggle({ value: Boolean(own[k]), label: t(en, ko), testid: `gp-draw-${k}`, onChange: (v) => put1(k, v) });
    const { data } = object();
    const m = mode();
    if (m === 'PAINT') return panel('gp-placing', t('Where Strokes Go', '스트로크 놓기'), [
      row(t('Placement', '놓는 곳'), select({ value: set.placement, options: [['ORIGIN', t('Origin', '원점')], ['CURSOR', t('3D Cursor', '3D 커서')], ['SURFACE', t('Surface', '표면')], ['STROKE', t('Stroke', '스트로크')]], testid: 'gp-placement', onChange: (v) => put1('placement', v) })),
      ...(set.placement === 'SURFACE' ? [row(t('Offset', '띄우기'), numField({ value: set.offset, min: 0, step: 0.01, testid: 'gp-offset', onChange: (v) => { (doc.drawing ??= {}).offset = v; } }))] : []),
      ...(set.placement === 'STROKE' ? [row(t('Target', '기준'), select({ value: set.strokeTarget, options: ['STROKE', 'ENDS', 'FIRST'], testid: 'gp-stroke-target', onChange: (v) => put1('strokeTarget', v) }))] : []),
      row(t('Plane', '평면'), select({ value: set.plane, options: [['VIEW', t('View', '뷰')], ['FRONT', t('Front (X-Z)', '앞 (X-Z)')], ['SIDE', t('Side (Y-Z)', '옆 (Y-Z)')], ['TOP', t('Top (X-Y)', '위 (X-Y)')], ['CURSOR', t('3D Cursor', '3D 커서')]], testid: 'gp-plane', onChange: (v) => put1('plane', v) })),
      flag('behind', 'Draw Strokes on Back', '뒤에 그리기'), flag('additive', 'Additive Drawing', '앞 그림에 더해 그리기'), flag('keepKey', 'Draw on the Shown Drawing', '보이는 그림에 이어 그리기'), flag('addWeight', 'Add Weight Data', '가중치 함께 넣기'),
    ], { icon: 'gp-guide', closed: true });
    const only = toggle({ value: Boolean(data.selectedOnly), label: t('Selected Points Only', '선택한 점만'), testid: 'gp-only', onChange: onlySelected });
    if (m === 'SCULPT') return panel('gp-masks', t('What the Brush May Touch', '브러시가 건드릴 것'), [only, flag('maskStroke', 'Strokes It Begins On', '시작한 스트로크만'), flag('maskLayer', 'Layer It Begins On', '시작한 레이어만'), flag('maskMaterial', 'Material It Begins On', '시작한 재질만'), flag('maskActiveLayer', 'Active Layer', '활성 레이어만'), flag('maskActiveMaterial', 'Active Material', '활성 재질만')], { icon: 'mask', closed: true });
    if (m === 'WEIGHT') return panel('gp-weight-options', t('Weights', '가중치'), [
      ...(data.groups?.length ? [row(t('Group', '그룹'), select({ value: activeWeights(data) ?? '', options: data.groups.map((g) => [g, g]), testid: 'gp-weight-group', onChange: (v) => { data.paintGroup = v; app.commitSelection(); } }))] : []),
      toggle({ value: Boolean(data.autoNormalize), label: t('Auto Normalize', '자동 정규화'), testid: 'gp-auto-normalize', onChange: (v) => { data.autoNormalize = v; app.changed(t('Auto Normalize', '자동 정규화')); } }), toggle({ value: Boolean(data.weightSubtract), label: t('Subtract', '빼기'), testid: 'gp-subtract', onChange: (v) => { data.weightSubtract = v; app.commitSelection(); } }), only,
    ], { icon: 'mod-weight' });
    return panel('gp-masks', t('What the Brush May Touch', '브러시가 건드릴 것'), [only], { icon: 'mask', closed: true });
  };
  const sidebar = () => {
    const x = extra();
    if (older()) return [];
    if (x) return [panel('gp-tool', t(EXTRA[x][1], EXTRA[x][2]), [
      ...(x in SHAPE_TOOLS ? [row(t('Subdivisions', '나눔'), numField({ value: divisions(), int: true, step: 1, min: 0, max: 1000, testid: 'gp-subdivision', onChange: (v) => { hand.subdivision[x] = v; if (shape) drawShape(); } }))] : []),
      h('div', { className: 'note-line' }, x in SHAPE_TOOLS ? t('Shapes are drawn with the Draw brush. Shift keeps them even, Alt draws from the middle.', '모양은 그리기 브러시로 그려집니다. Shift는 반듯하게, Alt는 가운데에서 그립니다.') : t('Drag around what to take away.', '없앨 곳을 둘러 끄세요.')),
    ], { icon: EXTRA[x][0] }), ...(x in SHAPE_TOOLS ? [settings()] : [])];
    const rows = brushRows();
    const b = GP_BRUSHES[mode()][tool()];
    const drawing = mode() === 'PAINT' && tool() === 'DRAW';
    return [
      panel('gp-brush', nameOf(b), [
        row(t('Brush', '브러시'), select({ value: tool(), options: Object.entries(GP_BRUSHES[mode()]).map(([id, y]) => [id, nameOf(y)]), testid: 'gp-brush-tool', onChange: pickBrush })), ...(drawing ? [presetRow(app, 'drawingBrush')] : []), ...rows.main,
        ...(colorBrush(app.ctx) && (!drawing || brush().colorMode === 'VERTEX') ? [button(t('Swap Colors (X)', '색 맞바꾸기 (X)'), () => app.op('gpencil.tint_flip'), { icon: 'flip', className: 'block', testid: 'gp-tint-flip' }), button(t('Pick from the Screen', '화면에서 집기'), () => app.op('ui.eyedropper_grease_pencil_color', { mode: 'BRUSH' }), { icon: 'eyedropper', className: 'block', testid: 'gp-pick-brush' })] : []),
        ...(drawing && brush().colorMode === 'MATERIAL' ? [button(t('Material from Screen', '화면 색으로 재질'), () => app.op('ui.eyedropper_grease_pencil_color', { mode: 'MATERIAL' }), { icon: 'eyedropper', className: 'block', testid: 'gp-pick-material' })] : []),
      ], { icon: GLYPHS[`${mode()}.${tool()}`] ?? b.icon }),
      ...(rows.shape.length ? [panel('gp-brush-stroke', t('Stroke', '스트로크'), rows.shape, { icon: 'gp-smooth', closed: true })] : []), ...(rows.random.length ? [panel('gp-brush-random', t('Randomize', '무작위'), rows.random, { icon: 'gp-random', closed: true })] : []), ...(colorBrush(app.ctx) ? [palettePanel()] : []), settings(),
    ];
  };
  /** How far the brush reaches on the screen, in pixels. */
  const radius = () => {
    if (older() || extra() || !active()) return 0;
    const b = brush();
    if (tool() === 'FILL' && mode() === 'PAINT') return 0;
    if (!scene()) return b.size ?? 0;
    const o = object();
    const m = worldMatrix(app.doc, o);
    const at = new THREE.Vector3(...(drawSettings(app.doc).placement === 'ORIGIN' ? new THREE.Vector3().setFromMatrixPosition(m).toArray() : app.doc.cursor));
    return Math.max(2, b.radius / view.pixel(at));
  };
  return {
    active, down, move, up, cancel, cage, toolbar, sidebar, mainItems, objectItems, selectItems, chooseItems, selectModes, editItems, editKey, onKey, radius, scale, deleteItems, layerItems, setStarter: (fn) => { starter = fn; }, pending: () => Boolean(once), interpolate, title: () => t(...LABELS[mode()]),
    dispose: () => { cancel(); for (const el of [outlineEl, boxEl, knobs]) el.remove(); },
  };
}
