// The controls of the mesh algorithms: what a Multiresolution or a Skin modifier can do, the trims of a NURBS surface with the
// map they are drawn on, and the dialog of the quad remesh.
import { defaultsOf, getOp } from '../core/ops.js';
import { MAX_LEVELS, multiresLevel, multiresTotal } from '../core/multires.js';
import { TRIM_KINDS } from '../core/nurbstrim.js';
import { openDialog } from './dialogs.js';
import { h } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { icon } from './icons.js';
import { propsForm } from './opform.js';
import { button, emptyNote, noteLine, numField, panel, row, select, textField } from './widgets.js';

/** Runs an operator; when it says why it cannot, the status line does too. */
export function runAlgo(app, id, props = {}) {
  app.ctx.problem = null;
  const done = app.op(id, props);
  const { problem } = app.ctx;
  if (!done && problem) app.status(`${nameOf(getOp(id))}: ${t(problem.en, problem.ko)}`, true);
  return done;
}

const opButton = (app, id, { props = {}, label, testid, icon: name, className = '', ...rest } = {}) =>
  button(label ?? nameOf(getOp(id)), () => runAlgo(app, id, props), { icon: name ?? getOp(id).icon, title: nameOf(getOp(id)), testid, className, disabled: !app.canRun(id), ...rest });
const pair = (...buttons) => h('div', { className: 'btn-row even' }, buttons);

// ─────────────── modifiers

const counts = new WeakMap();
/** How many faces a level has, without making it: each subdivision turns every corner into a quad. */
function levelFaces(mesh, level) {
  if (!level) return mesh.faces.length;
  let corners = counts.get(mesh.faces);
  if (corners === undefined) counts.set(mesh.faces, corners = mesh.faces.reduce((n, f) => n + f.length, 0));
  return corners * 4 ** (level - 1);
}

/** The extra controls under a modifier's settings. */
export function modifierTools(app, obj, mod) {
  if (obj.type !== 'MESH') return [];
  if (mod.type === 'MULTIRES') {
    const total = multiresTotal(mod);
    const level = multiresLevel(mod, 'SCULPT');
    const full = total >= MAX_LEVELS;
    const run = (id) => app.canRun(id);
    return [
      h('div', { className: 'note-line', dataset: { testid: 'multires-note' } }, t(`${total} levels · sculpting level ${level}: ${levelFaces(obj.data, level).toLocaleString()} faces`, `레벨 ${total}개 · 스컬프트 레벨 ${level}: 면 ${levelFaces(obj.data, level).toLocaleString()}개`)),
      pair(opButton(app, 'object.multires_subdivide', { label: t('Subdivide', '세분화'), testid: 'mod-multires-subdivide', disabled: full || !run('object.multires_subdivide') }),
        opButton(app, 'object.multires_subdivide', { props: { mode: 'SIMPLE' }, label: t('Simple', '단순 세분화'), testid: 'mod-multires-simple', disabled: full || !run('object.multires_subdivide') })),
      pair(opButton(app, 'object.multires_unsubdivide', { label: t('Unsubdivide', '세분화 되돌리기'), testid: 'mod-multires-unsubdivide', disabled: full || !run('object.multires_unsubdivide') }),
        opButton(app, 'object.multires_higher_levels_delete', { label: t('Delete Higher', '높은 레벨 삭제'), icon: 'delete', testid: 'mod-multires-delete', disabled: level >= total || !run('object.multires_higher_levels_delete') })),
      pair(opButton(app, 'object.multires_reshape', { label: t('Reshape', '모양 가져오기'), testid: 'mod-multires-reshape', title: t('Take the shape of another selected mesh with the same vertices', '꼭짓점이 같은, 선택한 다른 메시의 모양을 가져옵니다') }),
        opButton(app, 'object.multires_base_apply', { testid: 'mod-multires-apply-base' })),
      opButton(app, 'object.multires_rebuild_subdiv', { testid: 'mod-multires-rebuild', className: 'block', disabled: full || !run('object.multires_rebuild_subdiv') }),
    ];
  }
  if (mod.type === 'SKIN') {
    const edit = app.doc.mode === 'EDIT';
    return [
      opButton(app, 'object.skin_armature_create', { testid: 'mod-skin-armature', className: 'block' }),
      edit ? null : noteLine(t('Radii, roots and loose branches are set on chosen vertices in Edit Mode.', '반지름·루트·느슨한 가지는 편집 모드에서 고른 꼭짓점에 정합니다.')),
      ...(edit ? [
        pair(opButton(app, 'mesh.skin_loose_mark_clear', { props: { action: 'MARK' }, label: t('Mark Loose', '느슨하게 표시'), testid: 'mod-skin-loose' }), opButton(app, 'mesh.skin_loose_mark_clear', { props: { action: 'CLEAR' }, label: t('Clear Loose', '느슨함 해제'), testid: 'mod-skin-loose-clear' })),
        pair(opButton(app, 'mesh.skin_root_mark', { testid: 'mod-skin-root' }), opButton(app, 'mesh.skin_radii_equalize', { testid: 'mod-skin-equalize' })),
        ...skinRadiusRows(app, obj, mod),
      ] : []),
    ];
  }
  return [];
}

/** The two radii of the chosen vertices (of the last one, when they differ). */
function skinRadiusRows(app, obj, mod) {
  const mesh = obj.data;
  const chosen = mesh.selV ?? [];
  if (!chosen.length) return [noteLine(t('Choose vertices to set their radii.', '반지름을 정할 꼭짓점을 고르세요.'))];
  const of = (v) => { const r = mesh.skin?.[v] ?? mod.radius ?? 0.25; return Array.isArray(r) ? r : [r, r]; };
  const last = of(chosen.at(-1));
  return ['X', 'Y'].map((axis, k) => row(t(`Radius ${axis}`, `반지름 ${axis}`), numField({ value: last[k], step: 0.01, min: 0.001, testid: `skin-radius-${axis.toLowerCase()}`, onChange: (x, final) => {
    mesh.skin ??= {};
    for (const v of chosen) { const r = [...of(v)]; r[k] = x; mesh.skin[v] = r[0] === r[1] ? r[0] : r; }
    app.changed('Skin Radius', final);
  } })));
}

// ─────────────── trims of a NURBS surface

const NS = 'http://www.w3.org/2000/svg';
const MAP = 200;
const MARGIN = 0.12;
const chosenTrim = new WeakMap(); // surface data → the trim shown on the map
const boxOf = (points) => [0, 1].map((k) => { const c = points.map((p) => p[k]); return [Math.min(...c), Math.max(...c)]; });
const svgEl = (name, attrs) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

/**
 * The surface laid flat with its trims. A point is dragged, a click on the line adds one, a right click takes one out, and a drag
 * inside moves the whole curve. While dragging, the drawing is only changed in place: the panel is not rebuilt under the pointer.
 */
function trimMap(app, data, index) {
  const size = MAP * (1 + MARGIN * 2);
  const svg = svgEl('svg', { viewBox: `${-MAP * MARGIN} ${-MAP * MARGIN} ${size} ${size}`, class: 'trim-map', 'data-testid': 'trim-map' });
  const at = ([u, v]) => [u * MAP, (1 - v) * MAP];
  const text = (points) => points.map((p) => at(p).map((x) => x.toFixed(2)).join()).join(' ');
  svg.append(svgEl('rect', { x: 0, y: 0, width: MAP, height: MAP, class: 'curve-back' }));
  for (let i = 1; i < 4; i++) svg.append(svgEl('path', { d: `M${(i * MAP) / 4},0V${MAP}M0,${(i * MAP) / 4}H${MAP}`, class: 'curve-grid' }));
  data.trims.forEach((trim, i) => { if (i !== index) svg.append(svgEl('polygon', { points: text(trim.points), class: `trim-other${trim.show === false ? ' off' : ''}` })); });
  const trim = data.trims[index];
  const inside = svgEl('polygon', { points: text(trim.points), class: `trim-fill ${trim.kind.toLowerCase()}`, 'data-testid': 'trim-fill' });
  const line = svgEl('polygon', { points: text(trim.points), class: 'trim-line', 'data-testid': 'trim-line' });
  svg.append(inside, line);
  const few = trim.points.length <= 48;
  let dots = [];
  const addDot = (i) => { const [cx, cy] = at(trim.points[i]); const dot = svgEl('circle', { cx, cy, r: few ? 4 : 2.5, class: 'trim-point', 'data-testid': `trim-point-${i}` }); dots.splice(i, 0, dot); svg.append(dot); return dot; };
  trim.points.forEach((_, i) => addDot(i));
  const place = (e) => { const r = svg.getBoundingClientRect(); const k = size / r.width; return [((e.clientX - r.left) * k - MAP * MARGIN) / MAP, 1 - ((e.clientY - r.top) * k - MAP * MARGIN) / MAP]; };
  const reach = (p) => p.map((x, k) => { const past = (k ? data.cyclicV : data.cyclicU) ? 1 : 0.1; return Math.max(-past, Math.min(1 + past, x)); });
  const drawn = () => { for (const el of [inside, line]) el.setAttribute('points', text(trim.points)); dots.forEach((dot, i) => { const [x, y] = at(trim.points[i]); dot.setAttribute('cx', x); dot.setAttribute('cy', y); }); };

  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const i = dots.indexOf(e.target);
    if (i < 0 || trim.points.length <= 3) return;
    trim.points = trim.points.filter((_, k) => k !== i);
    app.changed('Trim', true);
  });
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const from = place(e);
    const before = trim.points.map((p) => [...p]);
    let i = dots.indexOf(e.target);
    if (i < 0 && e.target === line) {
      // A new point goes into the side it was clicked on.
      const far = (k) => { const [a, b] = [before[k], before[(k + 1) % before.length]]; const d = [b[0] - a[0], b[1] - a[1]]; const s = Math.max(0, Math.min(1, ((from[0] - a[0]) * d[0] + (from[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1))); return Math.hypot(a[0] + d[0] * s - from[0], a[1] + d[1] * s - from[1]); };
      const side = before.reduce((best, _, k) => (far(k) < far(best) ? k : best), 0);
      i = side + 1;
      before.splice(i, 0, from);
      trim.points = before.map((p) => [...p]);
      addDot(i);
      drawn();
    } else if (i < 0 && e.target !== inside) return;
    svg.setPointerCapture(e.pointerId);
    let moved = dots.length !== data.trims[index].points.length || e.target === line;
    const onMove = (m) => {
      const q = place(m);
      const d = [q[0] - from[0], q[1] - from[1]];
      if (i >= 0) trim.points[i] = reach([before[i][0] + d[0], before[i][1] + d[1]]);
      else trim.points = before.map((p) => [p[0] + d[0], p[1] + d[1]]);
      moved = true;
      drawn();
      app.changed('Trim', false);
    };
    const onUp = () => {
      for (const [name, fn] of [['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp]]) svg.removeEventListener(name, fn);
      if (moved) app.changed('Trim', true);
    };
    for (const [name, fn] of [['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp]]) svg.addEventListener(name, fn);
  });
  return svg;
}

/** The Trims panel of a NURBS surface. */
export function trimsPanel(app, obj) {
  const data = obj.data;
  const trims = data.trims ?? [];
  const index = Math.min(chosenTrim.get(data) ?? trims.length - 1, trims.length - 1);
  const trim = trims[index];
  const choose = (i) => { chosenTrim.set(data, i); app.invalidate(); };
  const add = (id, props) => { if (runAlgo(app, id, props)) choose(obj.data.trims.length - 1); };
  const small = (name, title, testid, onClick, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick }, icon(name, 12));
  const curves = app.doc.objects.filter((o) => o.type === 'CURVE');
  const list = trims.map((one, i) => h('div', { className: `trim-row${i === index ? ' on' : ''}`, dataset: { testid: `trim-${i}` }, onClick: (e) => { if (!e.target.closest('button')) choose(i); } },
    h('span', { className: 'name' }, one.name), h('span', { className: 'trim-kind' }, enumName(one.kind)),
    small(one.show === false ? 'eye-off' : 'eye', t('Use This Trim', '이 트림 사용'), `trim-show-${i}`, () => { one.show = one.show === false; app.changed('Trim', true); }),
    small('up', t('Move up', '위로'), `trim-up-${i}`, () => { if (runAlgo(app, 'surface.trim_move', { index: i, to: i - 1 })) choose(i - 1); }, i === 0),
    small('down', t('Move down', '아래로'), `trim-down-${i}`, () => { if (runAlgo(app, 'surface.trim_move', { index: i, to: i + 1 })) choose(i + 1); }, i === trims.length - 1),
    small('close', t('Remove', '제거'), `trim-remove-${i}`, () => { if (runAlgo(app, 'surface.trim_remove', { index: i })) choose(Math.max(0, index - (i <= index ? 1 : 0))); })));
  const fields = () => {
    const box = boxOf(trim.points);
    // Scaling and moving keep the curve's form: every point goes with its box.
    const fit = (k, middle, length) => (value, final) => {
      const [lo, hi] = boxOf(trim.points)[k];
      const [m, l] = [middle ? value : (lo + hi) / 2, length ? value : hi - lo];
      trim.points = trim.points.map((p) => { const q = [...p]; q[k] = m + (hi > lo ? (p[k] - (lo + hi) / 2) * (l / (hi - lo)) : 0); return q; });
      app.changed('Trim', final);
    };
    const turn = (degrees) => () => {
      const [cu, cv] = boxOf(trim.points).map(([lo, hi]) => (lo + hi) / 2);
      const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
      trim.points = trim.points.map(([u, v]) => [cu + (u - cu) * c - (v - cv) * s, cv + (u - cu) * s + (v - cv) * c]);
      app.changed('Trim', true);
    };
    return [
      row(t('Name', '이름'), textField({ value: trim.name, testid: 'trim-name', onChange: (v) => { trim.name = v; app.changed('Trim', true); } })),
      row(t('Trim', '트림'), select({ value: trim.kind, options: TRIM_KINDS, testid: 'trim-kind', onChange: (v) => { trim.kind = v; app.changed('Trim', true); } })),
      trimMap(app, data, index),
      noteLine(t('Drag a point, click the line to add one, right-click one to remove it. Drag inside to move the curve.', '점을 끌고, 선을 눌러 점을 추가하고, 점을 우클릭해 지웁니다. 안쪽을 끌면 커브가 움직입니다.')),
      ...['U', 'V'].map((axis, k) => row(t(`Center ${axis}`, `중심 ${axis}`), numField({ value: (box[k][0] + box[k][1]) / 2, step: 0.01, testid: `trim-center-${axis.toLowerCase()}`, onChange: fit(k, true, false) }))),
      ...['U', 'V'].map((axis, k) => row(t(`Size ${axis}`, `크기 ${axis}`), numField({ value: box[k][1] - box[k][0], step: 0.01, min: 0.001, testid: `trim-size-${axis.toLowerCase()}`, onChange: fit(k, false, true) }))),
      pair(button(t('Turn −15°', '−15° 돌리기'), turn(-15), { icon: 'undo', testid: 'trim-turn-left' }), button(t('Turn +15°', '+15° 돌리기'), turn(15), { icon: 'redo', testid: 'trim-turn-right' })),
    ];
  };
  const source = panelState.curve && curves.some((c) => c.id === panelState.curve) ? panelState.curve : curves[0]?.id ?? '';
  return panel('d-trims', t('Trims', '트림'), [
    list.length ? h('div', { className: 'trim-list' }, list) : emptyNote(t('No trims', '트림 없음')),
    pair(button(t('Add Circle', '원 추가'), () => add('surface.trim_add', { shape: 'CIRCLE' }), { icon: 'prim-circle', testid: 'trim-add-circle' }), button(t('Add Square', '사각형 추가'), () => add('surface.trim_add', { shape: 'SQUARE' }), { icon: 'prim-plane', testid: 'trim-add-square' })),
    row(t('Curve', '커브'), select({ value: source, options: curves.length ? curves.map((c) => [c.id, c.name]) : [['', t('(none)', '(없음)')]], testid: 'trim-curve', onChange: (v) => { panelState.curve = v; } })),
    row(t('Projection', '투영'), select({ value: panelState.method, options: ['NEAREST', 'PROJECT'].map((m) => [m, m === 'NEAREST' ? t('Nearest Point', '가장 가까운 점') : t('Along Curve Z', '커브 Z 방향')]), testid: 'trim-method', onChange: (v) => { panelState.method = v; } })),
    button(t('Trim from Curve', '커브로 트림'), () => add('surface.trim_from_curve', { curve: source && (panelState.curve && curves.some((c) => c.id === panelState.curve) ? panelState.curve : curves[0].id), method: panelState.method }), { icon: 'curve', className: 'block', testid: 'trim-from-curve', disabled: !curves.length || !app.canRun('surface.trim_from_curve') }),
    ...(trim ? fields() : []),
  ], { icon: 'curve' });
}
const panelState = { curve: null, method: 'NEAREST' };

// ─────────────── the quad remesh dialog

let lastRemesh = null;
export function openQuadRemesh(app) {
  const op = getOp('object.quadriflow_remesh');
  const values = { ...defaultsOf(op), ...lastRemesh };
  const form = h('div', { className: 'remesh-form' });
  let opened = null;
  const build = () => form.replaceChildren(...propsForm(op, values, (next) => { Object.assign(values, next); build(); }));
  build();
  const go = () => {
    lastRemesh = { ...values };
    opened.then((d) => d?.close());
    app.status(t('Quad Remesh: working…', '쿼드 리메시: 계산 중…'));
    // The status is drawn before the work starts.
    requestAnimationFrame(() => setTimeout(() => { if (runAlgo(app, op.id, values)) { const n = app.doc.objects.find((o) => o.id === app.doc.activeId)?.data.faces.length ?? 0; app.status(t(`Quad Remesh: ${n.toLocaleString()} faces`, `쿼드 리메시: 면 ${n.toLocaleString()}개`)); } }));
  };
  opened = openDialog({
    id: 'quad-remesh', title: nameOf(op), icon: op.icon, width: 380, height: 430, body: form,
    actions: [button(t('Cancel', '취소'), () => opened.then((d) => d?.close()), { icon: 'close', testid: 'remesh-cancel' }), button(t('Remesh', '리메시'), go, { icon: 'mod-remesh', className: 'primary', testid: 'remesh-run' })],
  });
  return opened;
}
