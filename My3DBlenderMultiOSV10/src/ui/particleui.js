// Particle Edit in a 3D view: the points of hair and the selected strands, choosing them with the pointer, moving them, the menus, the keys, the switches
// of the header and the panel of the selection. The brushes are in physicsui.js, the tools themselves in core/hairselect.js and core/particleops.js.
import * as THREE from 'three';
import { activeObject, worldMatrix } from '../core/doc.js';
import { localStrands } from '../core/hairedit.js';
import { SELECT_MODES, countSelected, selectPoints, selectedStrands, strandMover } from '../core/hairselect.js';
import { option } from '../core/mouse.js';
import { getOp } from '../core/ops.js';
import { editedSystem, hairChanged, worldTree } from '../core/physicsops.js';
import { h } from './dom.js';
import { nameOf, t } from './i18n.js';
import { icon } from './icons.js';
import { hairBrush } from './physicsui.js';
import { button, panel, row, select } from './widgets.js';

export const HAIR_MODES = { PATH: ['hair', 'Path', '가닥'], POINT: ['select-mode', 'Point', '점'], TIP: ['curve-last', 'Tip', '끝'] };
const CHANGE = { set: 'SET', toggle: 'TOGGLE', add: 'EXTEND', sub: 'SUBTRACT', and: 'AND' };
export const hairMode = (doc) => (SELECT_MODES.includes(doc.particleEdit?.selectMode) ? doc.particleEdit.selectMode : 'PATH');

/** `view`: what the 3D view offers (see the call in editors/view3d.js). */
export function createParticleUi(app, view) {
  const { project, state } = view;
  const system = () => (app.doc.mode === 'PARTICLE_EDIT' ? editedSystem(activeObject(app.doc)) : null);
  const active = () => Boolean(system()?.hair);
  /** The left button selects instead of brushing. */
  const selecting = () => active() && hairBrush.tool === 'SELECT';
  const mode = () => hairMode(app.doc);

  // ─────────────── where the points are
  let held = null;
  const strands = () => {
    const obj = activeObject(app.doc); const s = system();
    if (held?.hair !== s.hair || held.rev !== app.doc._rev || held.frame !== app.doc.frame || held.obj !== obj) held = { hair: s.hair, rev: app.doc._rev, frame: app.doc.frame, obj, list: localStrands(app.doc, obj, s), tree: null };
    return held;
  };
  const toWorld = () => { const m = worldMatrix(app.doc, activeObject(app.doc)); const q = new THREE.Vector3(); return (p) => q.set(p[0], p[1], p[2]).applyMatrix4(m).toArray(); };
  /** Points behind the skin cannot be chosen, unless the view sees through things. */
  const seen = (w) => {
    if (state.xray) return true;
    const at = strands(); at.tree ??= worldTree(app.doc, at.obj);
    const eye = view.eye(w); const clear = 5e-3 * Math.max(1e-3, ...eye.map(Math.abs)); const l = Math.hypot(...eye) || 1;
    return !at.tree.ray(w.map((v, k) => v + (eye[k] / l) * clear), eye);
  };
  const pointsOf = (pts) => (mode() === 'TIP' ? [pts.length - 1] : pts.keys());

  const line = new THREE.LineBasicMaterial({ color: 0xffa030, depthTest: false, transparent: true });
  const dots = [4, 6].map((size) => new THREE.PointsMaterial({ vertexColors: true, size, sizeAttenuation: false, depthTest: false, transparent: true }));
  /** Fills the view's cage with what is selected, and with the points that can be. */
  const cage = (group) => {
    if (!active()) return false;
    const { list, hair, obj } = strands();
    group.matrix.copy(worldMatrix(app.doc, obj)); group.matrixWorldNeedsUpdate = true;
    const chosen = []; const [plain, on] = [[], []];
    const shown = mode();
    list.forEach((pts, i) => {
      const s = hair.strands[i];
      if (!pts || s.hide) return;
      for (let k = 0; s.sel && k + 1 < pts.length; k++) if (s.sel[k] && s.sel[k + 1]) chosen.push(...pts[k], ...pts[k + 1]);
      if (shown !== 'PATH') for (const k of pointsOf(pts)) (s.sel?.[k] ? on : plain).push(...pts[k]);
    });
    const add = (item, order) => { item.frustumCulled = false; item.renderOrder = order; item.raycast = () => {}; group.add(item); };
    const geometry = (pos) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (chosen.length) add(new THREE.LineSegments(geometry(chosen), line), 6);
    for (const [pos, color, mat, order] of [[plain, [0.05, 0.05, 0.05], dots[0], 7], [on, [1, 0.63, 0.19], dots[1], 8]]) {
      if (pos.length) add(new THREE.Points(geometry(pos).setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: pos.length }, (_, k) => color[k % 3]), 3)), mat), order);
    }
    return true;
  };

  // ─────────────── choosing
  /** The point nearest to a place on the screen: [strand, point], or null. Whole strands are also found between their points. */
  const nearest = (p, reach = option(app.settings, 'selectRadius')) => {
    const world = toWorld(); const near = []; const { list, hair } = strands(); const whole = mode() === 'PATH';
    list.forEach((pts, i) => {
      if (!pts || hair.strands[i].hide) return;
      let last = null;
      for (const k of pointsOf(pts)) {
        const w = world(pts[k]); const s = project(w); const at = { x: s.x, y: s.y, w };
        let d = s.z < 1 ? Math.hypot(s.x - p.x, s.y - p.y) : Infinity;
        if (whole && last && s.z < 1) {
          const [dx, dy] = [at.x - last.x, at.y - last.y]; const u = Math.max(0, Math.min(1, ((p.x - last.x) * dx + (p.y - last.y) * dy) / (dx * dx + dy * dy || 1)));
          const side = Math.hypot(last.x + dx * u - p.x, last.y + dy * u - p.y);
          if (side < d) { d = side; at.w = w.map((v, n) => last.w[n] + (v - last.w[n]) * u); }
        }
        if (d < reach) near.push({ d, at: [i, k], w: at.w });
        last = s.z < 1 ? { x: s.x, y: s.y, w } : null;
      }
    });
    near.sort((a, b) => a.d - b.d);
    return near.find((x) => seen(x.w))?.at ?? null;
  };
  const choose = (found, how) => { if (selectPoints(system(), found, CHANGE[how] ?? 'SET', mode() === 'PATH')) app.commitSelection(); };
  const click = (p, how) => {
    if (!active()) return false;
    const hit = nearest(p);
    if (hit || (how === 'set' && option(app.settings, 'clickEmptyDeselects'))) choose(hit ? [hit] : [], how);
    return true;
  };
  const region = (inside, how) => {
    if (!active()) return false;
    const world = toWorld(); const { list, hair } = strands(); const found = [];
    list.forEach((pts, i) => { if (pts && !hair.strands[i].hide) for (const k of pointsOf(pts)) { const w = world(pts[k]); if (inside(project(w)) && seen(w)) found.push([i, k]); } });
    selectPoints(system(), found, CHANGE[how] ?? 'SET', mode() === 'PATH');
    return true;
  };
  /** Before a drag that moves what it began on. */
  const pressPick = (p) => { const hit = nearest(p); if (hit && !system().hair.strands[hit[0]].sel?.[hit[1]]) choose([hit], 'set'); };
  const strandAt = (p, reach = 60) => nearest(p, reach)?.[0] ?? -1;
  const linked = (deselect = false) => { const strand = strandAt(view.mouse()); if (strand >= 0) app.op('particle.select_linked_pick', { strand, deselect }); return true; };

  // ─────────────── moving: the view drives it as it does for curves
  const beginXform = (pivot) => {
    if (!active()) return null;
    const obj = activeObject(app.doc); const s = system(); const world = worldMatrix(app.doc, obj).clone();
    const mover = strandMover(app.doc, obj, s, { keepRoots: hairBrush.keepRoots, keepLengths: hairBrush.keepLengths, proportional: app.doc.proportional });
    const middle = app.pivotMode === 'CURSOR' ? null : mover.middle();
    const move = { ...mover, apply: (of) => { mover.apply(of); hairChanged(obj, s); }, cancel: () => { mover.cancel(); hairChanged(obj, s); } };
    return { kind: 'points', obj, mover: move, list: { length: mover.count }, pivot: middle ? new THREE.Vector3(...middle).applyMatrix4(world) : pivot, world, inv: world.clone().invert() };
  };

  // ─────────────── menus
  const item = (id, props, label, opts = {}) => ({ ...view.opItem(id, props, label, opts), testid: opts.testid ?? `${id}${props ? `-${Object.values(props).join('-')}` : ''}`, ...(opts.key !== undefined ? { shortcut: opts.key } : {}), ...(opts.onClick ? { onClick: opts.onClick } : {}) });
  const sub = (en, ko, name, items, shortcut) => ({ label: t(en, ko), icon: name, items, shortcut });
  const modeItems = () => SELECT_MODES.map((id, i) => ({ label: t(HAIR_MODES[id][1], HAIR_MODES[id][2]), icon: HAIR_MODES[id][0], shortcut: String(i + 1), checked: mode() === id, testid: `hair-mode-item-${id}`, onClick: () => setMode(id) }));
  const ends = (id, name) => sub(id === 'roots' ? 'Roots' : 'Tips', id === 'roots' ? '뿌리' : '끝', name, [['SELECT', 'select-all', 'Select', '선택'], ['DESELECT', 'select-none', 'Deselect', '선택 해제'], ['TOGGLE', 'select-mode', 'Toggle', '바꾸기'], ['INVERT', 'select-invert', 'Invert', '반전']].map(([action, sign, en, ko]) => item(`particle.select_${id}`, { action }, t(en, ko), { icon: sign })));
  const selectItems = () => [
    item('particle.select_all', { action: 'SELECT' }, t('All', '모두')), item('particle.select_all', { action: 'DESELECT' }, t('None', '해제'), { icon: 'select-none', key: 'Alt+A' }), item('particle.select_all', { action: 'INVERT' }, t('Invert', '반전'), { icon: 'select-invert', key: 'Ctrl+I' }), null,
    item('particle.select_linked'), item('particle.select_more'), item('particle.select_less'), item('particle.select_random'), null,
    ends('roots', 'curve-first'), ends('tips', 'curve-last'), null, ...modeItems(),
  ];
  const deleteItems = () => [item('particle.delete', { type: 'PARTICLE' }, t('Strand', '가닥'), { icon: 'hair' }), item('particle.delete', { type: 'KEY' }, t('Key', '점'), { icon: 'select-mode' })];
  const mirrorItems = () => [item('particle.mirror', { from: 'POSITIVE' }, t('+X to -X', '+X → -X'), { icon: 'mirror' }), item('particle.mirror', { from: 'NEGATIVE' }, t('-X to +X', '-X → +X'), { icon: 'mirror' })];
  const moves = () => sub('Transform', '트랜스폼', 'tool-transform', [['G', 'tool-move', 'Move', '이동'], ['R', 'tool-rotate', 'Rotate', '회전'], ['S', 'tool-scale', 'Scale', '크기']].map(([key, name, en, ko]) => ({ label: t(en, ko), icon: name, shortcut: key, disabled: !countSelected(system()), onClick: () => view.startModal(key) })));
  const mainItems = () => [
    moves(), sub('Mirror', '대칭 복사', 'mirror', mirrorItems()), null,
    item('particle.subdivide'), item('particle.unify_length'), item('particle.remove_doubles'), item('particle.weight_set'), item('particle.shape_cut'), item('particle.rekey', undefined, undefined, { icon: 'spacing' }), null,
    sub('Show / Hide', '보이기 / 숨기기', 'show', [item('particle.reveal'), item('particle.hide'), item('particle.hide', { unselected: true }, t('Hide Unselected', '선택 안 한 것 숨기기'), { key: 'Shift+H' })]),
    sub('Delete', '삭제', 'delete', deleteItems(), 'X'), null,
    item('particle.edited_clear', undefined, t('Delete Edit', '편집 지우기'), { icon: 'clear' }), item('particle.particle_edit_toggle', undefined, t('Leave Particle Edit', '파티클 편집 나가기'), { icon: 'leave-frame', key: '' }),
  ];
  /** Only what can be done now. */
  const usable = (items) => items.map((x) => (x?.items ? { ...x, items: usable(x.items) } : x)).filter((x) => !x || (x.items ? x.items.some(Boolean) : !x.disabled)).filter((x, i, all) => x || (i > 0 && all[i - 1] && i < all.length - 1));
  const contextItems = () => {
    const any = selectedStrands(system()).length > 0; const strand = strandAt(view.mouse(), 20);
    const here = strand < 0 ? [] : [item('particle.select_linked_pick', { strand }, t('Select This Strand', '이 가닥 선택'), { key: 'L' }), any ? item('particle.select_linked_pick', { strand, deselect: true }, t('Deselect This Strand', '이 가닥 선택 해제'), { icon: 'select-none', key: 'Shift+L' }) : null].filter(Boolean);
    const hidden = system().hair.strands.some((s) => s.hide);
    if (!any) return usable([...here, null, item('particle.select_all', { action: 'SELECT' }, t('Select All', '모두 선택')), item('particle.select_random'), ends('roots', 'curve-first'), ends('tips', 'curve-last'), null, ...(hidden ? [item('particle.reveal')] : [])]);
    return usable([...here, null, moves(), null, item('particle.select_linked'), item('particle.select_more'), item('particle.select_less'), item('particle.select_all', { action: 'DESELECT' }, t('Select None', '선택 해제'), { icon: 'select-none', key: 'Alt+A' }), null,
      item('particle.subdivide'), item('particle.unify_length'), item('particle.remove_doubles'), item('particle.weight_set'), item('particle.shape_cut'), null, item('particle.hide'), item('particle.hide', { unselected: true }, t('Hide Unselected', '선택 안 한 것 숨기기'), { key: 'Shift+H' }), hidden ? item('particle.reveal') : undefined, null, ...deleteItems().map((x, i) => ({ ...x, label: i ? t('Delete Points', '점 삭제') : t('Delete Strands', '가닥 삭제') }))].filter((x) => x !== undefined));
  };

  // ─────────────── keys
  const run = (id, props) => { if (app.canRun(id)) app.op(id, props); return true; };
  const setMode = (id) => { app.doc.particleEdit = { ...app.doc.particleEdit, selectMode: id }; app.commitSelection(); };
  const onKey = (e, key) => {
    const [c, a, s] = [e.ctrlKey || e.metaKey, e.altKey, e.shiftKey]; const plain = !c && !a && !s;
    if (c && (e.code === 'NumpadAdd' || key === '=' || key === '+')) return run('particle.select_more');
    if (c && (e.code === 'NumpadSubtract' || key === '-')) return run('particle.select_less');
    if (key === 'a' && !c && !s) return run('particle.select_all', { action: a ? 'DESELECT' : 'SELECT' });
    if (key === 'i' && c) return run('particle.select_all', { action: 'INVERT' });
    if (key === 'l') return c ? run('particle.select_linked') : linked(s);
    if (key === 'h' && !c) return a ? run('particle.reveal') : run('particle.hide', { unselected: s });
    if (key === 'k' && s && !c) return run('particle.weight_set');
    if (plain && (key === 'x' || key === 'Delete')) { view.openMenuAt(deleteItems()); return true; }
    if (plain && ['1', '2', '3'].includes(key)) { setMode(SELECT_MODES[Number(key) - 1]); return true; }
    if (plain && ['g', 'r', 's'].includes(key)) { view.startModal(key.toUpperCase()); return true; }
    if (plain && key === 'o') { view.toggleProportional(); return true; }
    if (plain && key === 'b') { view.startBox(); return true; }
    if (plain && key === 'c') { view.startCircle(); return true; }
    if (plain && key === 'w') { view.openMenuAt(contextItems()); return true; }
    return false;
  };

  // ─────────────── the header and the side panel
  const modeButtons = () => h('span', { className: 'hdr-group' }, SELECT_MODES.map((id) => h('button', { type: 'button', className: `hdr-btn${mode() === id ? ' on' : ''}`, title: `${t(HAIR_MODES[id][1], HAIR_MODES[id][2])} (${SELECT_MODES.indexOf(id) + 1})`, dataset: { testid: `hair-mode-${id}` }, onClick: () => setMode(id) }, icon(HAIR_MODES[id][0], 14))));
  const selectionPanel = () => {
    const s = system(); const all = s.hair.strands; const picked = selectedStrands(s); const hidden = all.filter((x) => x.hide).length; const { particleEdit = {} } = app.doc;
    const shapes = [['', t('(none)', '(없음)')], ...app.doc.objects.filter((o) => o.id !== app.doc.activeId && o.type === 'MESH').map((o) => [o.id, o.name])];
    const op = (id, label, name, props, className = '') => button(label, () => app.op(id, props), { icon: name, className, title: nameOf(getOp(id)), disabled: !app.canRun(id), testid: `hairs-${id.split('.')[1]}${props?.type ? `-${props.type}` : ''}` });
    const chosen = { disabled: !picked.length };
    const tool = (...args) => { const b = op(...args); if (chosen.disabled) b.disabled = true; return b; };
    return panel('hair-selection', t('Hair Selection', '헤어 선택'), [
      row(t('Select by', '선택 단위'), select({ value: mode(), options: SELECT_MODES.map((id) => [id, t(HAIR_MODES[id][1], HAIR_MODES[id][2])]), testid: 'hair-select-mode', onChange: setMode })),
      h('div', { className: 'note-line', dataset: { testid: 'hair-count' } }, t(`${picked.length} of ${all.length} strands, ${countSelected(s)} points${hidden ? `, ${hidden} hidden` : ''}`, `${all.length}가닥 중 ${picked.length}가닥, 점 ${countSelected(s)}개${hidden ? `, ${hidden}가닥 숨김` : ''}`)),
      h('div', { className: 'btn-row even' }, tool('particle.subdivide', t('Subdivide', '세분화'), 'subdivide'), tool('particle.unify_length', t('Unify', '길이 맞추기'), 'spacing')),
      h('div', { className: 'btn-row even' }, tool('particle.weight_set', t('Set Weight', '가중치 지정'), 'weight'), tool('particle.delete', t('Delete', '삭제'), 'delete', { type: mode() === 'PATH' ? 'PARTICLE' : 'KEY' })),
      row(t('Cut Shape', '자르는 모양'), select({ value: particleEdit.shapeObject ?? '', options: shapes, testid: 'hair-shape', onChange: (v) => { app.doc.particleEdit = { ...app.doc.particleEdit, shapeObject: v || null }; app.changed(t('Cut Shape', '자르는 모양'), true); } })),
      tool('particle.shape_cut', t('Cut by Shape', '모양으로 자르기'), 'crop-box', undefined, 'block'),
      picked.length ? h('div', { className: 'note-line' }, t('Brushes touch only what is selected.', '브러시는 선택한 것만 다룹니다.')) : null,
    ], { icon: 'select-all' });
  };

  app.hairAt = (location) => (active() ? strandAt(Array.isArray(location) ? { x: location[0], y: location[1] } : view.mouse()) : -1);
  return { active, selecting, cage, click, region, pressPick, beginXform, selectItems, mainItems, contextItems, onKey, modeButtons, panel: selectionPanel, anySelected: () => (active() ? countSelected(system()) > 0 : null) };
}
