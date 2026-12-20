// Panels of a drawing in the Properties editor: its layers and groups of layers, what masks and tints a layer, its frames, the ghosts of other frames,
// and its vertex groups. What they do is done by the operators of core/gpencillayerops.js and the groups of core/gpencilcolorops.js.
import { keysOf, strokesAt } from '../core/gpencil.js';
import { LAYER_BLENDS } from '../core/gpencilblend.js';
import { GROUP_COLORS, groupsAbove, layerHidden, layerTree, renameNode } from '../core/gpencildata.js';
import { activeGroup, findNode, keyAt, placeNode, treeOf } from '../core/gpencillayers.js';
import { activeWeights, renameDrawingGroup } from '../core/gpencilcolorops.js';
import { ONION, onionOf } from '../core/gpencilghosts.js';
import { getOp } from '../core/ops.js';
import { askOp } from './askop.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { addEnumNames, enumName, nameOf, t } from './i18n.js';
import { openMenuBelow } from './menus.js';
import { tagMark } from './outlinermenus.js';
import { button, colorField, numField, panel, row, select, textField, toggle } from './widgets.js';

addEnumNames({ ABSOLUTE: ['By Frames', '프레임 거리로'], BREAKDOWN: ['Breakdown', '브레이크다운'] });
const TAG_NAMES = { NONE: ['None', '없음'], COLOR1: ['Red', '빨강'], COLOR2: ['Orange', '주황'], COLOR3: ['Yellow', '노랑'], COLOR4: ['Green', '초록'], COLOR5: ['Blue', '파랑'], COLOR6: ['Violet', '보라'], COLOR7: ['Pink', '분홍'], COLOR8: ['Brown', '갈색'] };
const mark = (tag, size) => (tag && tag !== 'NONE' ? tagMark(`COLOR_0${tag.slice(5)}`, size) : icon('collection', size));

/** The small tools of these panels. */
function tools(app) {
  const changed = (label) => app.changed(label, true);
  const mini = (symbol, title, onClick, testid, { on = false, disabled = false } = {}) => h('button', { type: 'button', className: `icon-btn${on ? ' on' : ''}`, title, 'aria-label': title, disabled, dataset: { testid }, onClick: (e) => { e.stopPropagation(); onClick(e); } }, icon(symbol, 12));
  const op = (id, props, { icon: symbol, title, testid } = {}) => mini(symbol ?? getOp(id).icon, title ?? nameOf(getOp(id)), () => app.op(id, props), testid ?? `gp-${id.split('.')[1]}`, { disabled: !app.canRun(id) });
  const item = (id, props, label, symbol) => ({ label: label ?? nameOf(getOp(id)), icon: symbol ?? getOp(id).icon, disabled: !app.canRun(id), onClick: () => app.op(id, props) });
  const ask = (id) => ({ ...item(id), onClick: () => askOp(app, id, { height: 200 }) });
  const more = (testid, title, make, disabled = false) => mini('settings', title, (e) => openMenuBelow(e.currentTarget, make()), testid, { disabled });
  const strip = (...list) => h('div', { className: 'tool-strip' }, list);
  const list = (testid, rows) => h('div', { className: 'slot-list bone-collections', dataset: { testid } }, rows);
  const line = ({ active, dim, depth = 0, testid, onClick }, ...cells) => h('div', { className: `tree-row${active ? ' active' : ''}${dim ? ' dim' : ''}`, style: { paddingLeft: `${4 + depth * 12}px` }, dataset: { testid }, onClick }, ...cells);
  /** A name that a double click turns into a field. */
  const nameCell = (name, rename, testid) => h('span', { className: 'tree-name', title: t('Double-click to rename', '더블 클릭으로 이름 바꾸기'), dataset: { testid }, onDblclick: (e) => {
    const cell = e.currentTarget;
    const field = textField({ value: name, testid: `${testid}-field`, onChange: (v) => { const to = v.trim(); if (to && to !== name) rename(to); else app.invalidate(); } });
    cell.replaceChildren(field);
    field.focus();
    field.select();
  } }, name);
  const flag = (target, key, label, testid, { turned = false, value = Boolean(target[key]) } = {}) => toggle({ value: turned ? !value : value, label, testid, onChange: (v) => { if (turned ? !v : v) target[key] = true; else delete target[key]; changed(label); } });
  return { changed, mini, op, item, ask, more, strip, list, line, nameCell, flag };
}
const G = 'grease_pencil.';

/** Layers and groups as a tree, with what is done to them. */
export function layerPanel(app, obj) {
  const d = obj.data;
  const { changed, mini, op, item, ask, more, strip, list, line, nameCell } = tools(app);
  const group = activeGroup(d);
  const rows = [];
  const eye = (node, testid) => mini(node.hide ? 'eye-off' : 'eye', node.hide ? t('Show', '보이기') : t('Hide', '숨기기'), () => { node.hide = !node.hide; changed('Layer Visibility'); }, testid);
  const bar = (node, testid) => mini(node.lock ? 'lock' : 'unlock', node.lock ? t('Unlock', '잠금 풀기') : t('Lock', '잠그기'), () => { if (node.lock) delete node.lock; else node.lock = true; changed('Lock Layer'); }, testid, { on: Boolean(node.lock) });
  const walk = (parent, depth) => {
    for (const r of layerTree(d, parent)) {
      if (r.group) {
        const g = r.group;
        const open = g.expanded !== false;
        rows.push(line({ active: group === g, dim: g.hide, depth, testid: `gp-group-${g.name}`, onClick: () => { d.activeGroup = g.name; app.commitSelection(); } },
          h('span', { className: 'twist', onClick: (e) => { e.stopPropagation(); g.expanded = !open; app.commitSelection(); } }, icon(open ? 'down' : 'right', 10)), mark(g.color, 13),
          nameCell(g.name, (to) => { const was = d.activeGroup === g.name; const next = renameNode(d, g, to); if (was) d.activeGroup = next; changed('Rename Layer Group'); }, `gp-group-name-${g.name}`), bar(g, `gp-group-lock-${g.name}`), eye(g, `gp-group-eye-${g.name}`)));
        if (open) walk(g.name, depth + 1);
        continue;
      }
      const l = r.layer;
      const i = r.index;
      const tag = groupsAbove(d, l).find((g) => g.color && g.color !== 'NONE')?.color;
      rows.push(line({ active: !group && d.activeLayer === i, dim: layerHidden(d, l), depth, testid: `gp-layer-${i}`, onClick: () => app.op(`${G}layer_active`, { layer: i }) },
        h('span', { className: 'twist' }, tag ? mark(tag, 9) : null), icon('layers', 13), nameCell(l.name, (to) => { renameNode(d, l, to); changed('Rename Layer'); }, `gp-layer-name-${i}`), h('small', { className: 'muted' }, strokesAt(l, app.doc.frame).length),
        ...(l.masks?.length ? [mini('mask', t('Use the masks of this layer', '이 레이어의 마스크 쓰기'), () => { if (l.useMasks) delete l.useMasks; else l.useMasks = true; changed('Use Masks'); }, `gp-layer-masks-${i}`, { on: Boolean(l.useMasks) })] : []), bar(l, `gp-layer-lock-${i}`), eye(l, `gp-layer-eye-${i}`)));
    }
  };
  walk('', 0);
  const id = (name) => `${G}${name}`;
  const menu = () => [
    item(id('layer_duplicate'), { empty_keyframes: true }, t('Duplicate, Empty Keyframes', '빈 키프레임으로 복제')), ask(id('layer_duplicate_object')), null,
    item(id('layer_merge'), { mode: 'ACTIVE' }, t('Merge Down', '아래와 병합')), item(id('layer_merge'), { mode: 'GROUP' }, t('Merge Group', '그룹 병합')), item(id('layer_merge'), { mode: 'ALL' }, t('Merge All', '모두 병합')), null,
    item(id('layer_reveal')), item(id('layer_hide'), { unselected: true }, t('Hide Others', '나머지 숨기기')), item(id('layer_isolate'), { affect_visibility: false }, t('Lock Others', '나머지 잠그기'), 'lock'), item(id('layer_isolate'), { affect_visibility: true }, t('Lock and Hide Others', '나머지 잠그고 숨기기'), 'hide'),
    item(id('layer_lock_all'), { lock: true }, t('Lock All', '모두 잠그기')), item(id('layer_lock_all'), { lock: false }, t('Unlock All', '모두 풀기'), 'unlock'), null,
    item(id('layer_group_remove'), { keep_children: true }, t('Ungroup', '그룹 풀기')), { label: t('Group Color', '그룹 색'), icon: 'palette', disabled: !group, items: GROUP_COLORS.map((c) => ({ ...item(id('layer_group_color_tag'), { color_tag: c }, t(...TAG_NAMES[c]), c === 'NONE' ? 'exclude' : 'collection'), checked: (group?.color ?? 'NONE') === c })) }, null,
    item('gpencil.clear', undefined, t('Clear Layer', '레이어 지우기')),
  ];
  const what = group ?? d.layers[d.activeLayer];
  const groups = (d.layerGroups ?? []).filter((g) => g !== group && !(group && groupsAbove(d, g).includes(group)));
  return panel('d-gp', t('Layers', '레이어'), [
    list('gp-layers', rows),
    strip(op(id('layer_add')), op(id('layer_group_add')), group ? op(id('layer_group_remove')) : op(id('layer_remove'), undefined, { testid: 'gp-layer-remove' }), op(id('layer_move'), { direction: 'UP' }, { icon: 'up', title: t('Move up', '위로'), testid: 'gp-layer-up' }), op(id('layer_move'), { direction: 'DOWN' }, { icon: 'down', title: t('Move down', '아래로'), testid: 'gp-layer-down' }),
      op(id('layer_duplicate')), op(id('layer_merge'), { mode: 'ACTIVE' }, { title: t('Merge Down', '아래와 병합') }), more('gp-layer-menu', t('Layer Tools', '레이어 도구'), menu)),
    ...(what && groups.length ? [row(t('In Group', '들어 있는 그룹'), select({ value: (group ? group.parent : what.group) ?? '', options: [['', t('(none)', '(없음)')], ...groups.map((g) => [g.name, g.name])], testid: 'gp-layer-group', onChange: (v) => { placeNode(d, what, groups.find((g) => g.name === v) ?? null, 'INTO'); changed('Layer Group'); } }))] : []),
    row(t('Stroke Depth', '앞뒤 순서'), select({ value: d.depthOrder ?? '3D', options: [['2D', t('2D Layers', '레이어 순서대로 (2D)')], ['3D', t('3D Location', '3D 위치대로')]], testid: 'gp-depth-order', onChange: (v) => { if (v === '2D') d.depthOrder = '2D'; else delete d.depthOrder; changed('Stroke Depth Order'); } })),
    ...(d.layers.length ? [] : [h('div', { className: 'note-line' }, t('Add a layer to draw on.', '그릴 레이어를 추가하세요.'))]),
  ], { icon: 'layers' });
}

/** The keyframes of a layer: a press goes to one, with Shift or Ctrl it is selected too. */
const frameChips = (app, layer) => h('div', { className: 'mask-key-chips', dataset: { testid: 'gp-frames' } }, keysOf(layer).map((f) => {
  const picked = Boolean(layer.selFrames?.includes(f));
  return h('button', { type: 'button', className: `hdr-btn${picked ? ' on' : ''}`, style: keyAt(layer, app.doc.frame) === f ? { outline: '1px solid var(--accent)' } : {}, title: t(`Frame ${f}. Shift+click selects it`, `${f} 프레임. Shift+클릭으로 선택`), dataset: { testid: `gp-frame-${f}` }, onClick: (e) => {
    if (!e.shiftKey && !e.ctrlKey) { app.setFrame(f); return; }
    const next = picked ? layer.selFrames.filter((x) => x !== f) : [...(layer.selFrames ?? []), f].sort((a, b) => a - b);
    if (next.length) layer.selFrames = next; else delete layer.selFrames;
    app.changed(t('Select Keyframes', '키프레임 선택'));
  } }, String(f));
}));

/** How a layer lies on what is below it. */
export const layerBlendRow = (app, layer) => row(t('Blend Mode', '섞는 방식'), select({ value: layer.blend ?? 'REGULAR', options: LAYER_BLENDS.map(([id, ...names]) => [id, t(...names)]), testid: 'prop-layerBlend', onChange: (v) => {
  if (v === 'REGULAR') delete layer.blend; else layer.blend = v;
  app.changed(t('Blend Mode', '섞는 방식'), true);
} }));

/** What else a layer has beside its colours: tint, light, pass, masks, frames. */
export function layerMorePanels(app, obj, layer) {
  const d = obj.data;
  const { changed, mini, op, item, strip, list, line, flag } = tools(app);
  const number = (key, label, def, opts = {}) => row(label, numField({ value: layer[key] ?? def, testid: `prop-${key}`, ...opts, onChange: (v, final) => { layer[key] = v; app.changed(label, final); } }));
  const masks = layer.masks ?? [];
  const now = Math.min(layer.activeMask ?? 0, masks.length - 1);
  const free = d.layers.filter((l) => l !== layer && !masks.some((m) => m.layer === l.name));
  const node = findNode(treeOf(d), layer);
  const hasKeys = layer.keyed && (layer.strokes.length || layer.blanks?.length);
  return [
    panel('d-gp-layer-more', t('Adjustments', '조정'), [
      row(t('Tint Color', '물들일 색'), colorField({ value: layer.tintColor ?? [0, 0, 0], testid: 'prop-tintColor', onChange: (v, final) => { layer.tintColor = v; app.changed(t('Tint Color', '물들일 색'), final); } })),
      number('tintFactor', t('Tint Factor', '물들이는 정도'), 0, { step: 0.05, min: 0, max: 1 }), number('radiusOffset', t('Radius Offset', '반지름 더하기'), 0, { step: 0.001, decimals: 4 }), number('pass', t('Pass Index', '패스 번호'), 0, { step: 1, min: 0, max: 32767, int: true }),
      flag(layer, 'lights', t('Takes Light', '빛 받기'), 'prop-lights'), flag(layer, 'noGhosts', t('Show in Ghosts', '비친 그림에 보이기'), 'prop-layerGhosts', { turned: true }),
    ], { icon: 'settings', closed: true }),
    panel('d-gp-masks', t('Masks', '마스크'), [
      flag(layer, 'useMasks', t('Use Masks', '마스크 쓰기'), 'prop-useMasks'),
      list('gp-masks', masks.map((m, i) => line({ active: i === now, dim: m.hide, testid: `gp-mask-${i}`, onClick: () => { layer.activeMask = i; app.commitSelection(); } }, icon('mask', 13), h('span', { className: 'tree-name' }, m.layer),
        mini('flip', t('Invert: keep what lies outside', '반대로: 바깥만 남기기'), () => { if (m.invert) delete m.invert; else m.invert = true; changed('Invert Mask'); }, `gp-mask-invert-${i}`, { on: Boolean(m.invert) }), mini(m.hide ? 'eye-off' : 'eye', t('Use this mask', '이 마스크 쓰기'), () => { if (m.hide) delete m.hide; else m.hide = true; changed('Use Mask'); }, `gp-mask-eye-${i}`)))),
      strip(mini('add', t('Add a Layer as Mask', '레이어를 마스크로 추가'), (e) => openMenuBelow(e.currentTarget, free.map((l) => item(`${G}layer_mask_add`, { name: l.name }, l.name, 'layers'))), 'gp-mask-add', { disabled: !free.length }), op(`${G}layer_mask_remove`), op(`${G}layer_mask_reorder`, { direction: 'UP' }, { icon: 'up', title: t('Move up', '위로'), testid: 'gp-mask-up' }), op(`${G}layer_mask_reorder`, { direction: 'DOWN' }, { icon: 'down', title: t('Move down', '아래로'), testid: 'gp-mask-down' }),
        mini('settings', t('Mask with a Neighbour', '이웃 레이어로 가리기'), (e) => openMenuBelow(e.currentTarget, [['ABOVE', t('Mask with Layer Above', '위 레이어로 가리기')], ['BELOW', t('Mask with Layer Below', '아래 레이어로 가리기')]].map(([mode, label]) => item(`${G}relative_layer_mask_add`, { mode }, label))), 'gp-mask-near', { disabled: !node || node.list.length < 2 })),
    ], { icon: 'mask', closed: !masks.length }),
    ...(hasKeys ? [panel('d-gp-frames', t('Frames', '프레임'), [
      frameChips(app, layer),
      strip(mini('select-all', t('Select All Keyframes', '모든 키프레임 선택'), () => { layer.selFrames = keysOf(layer); changed('Select Keyframes'); }, 'gp-frames-all'), mini('select-none', t('Select No Keyframes', '키프레임 선택 해제'), () => { delete layer.selFrames; changed('Select Keyframes'); }, 'gp-frames-none', { disabled: !layer.selFrames?.length }),
        mini('keyframe', t('Breakdown: the shown drawing is one in between', '브레이크다운: 지금 그림은 사이 그림'), () => { const f = keyAt(layer, app.doc.frame); const on = layer.breakdowns?.includes(f); const next = on ? layer.breakdowns.filter((x) => x !== f) : [...(layer.breakdowns ?? []), f]; if (next.length) layer.breakdowns = next; else delete layer.breakdowns; changed('Keyframe Type'); }, 'gp-frame-breakdown', { on: Boolean(layer.breakdowns?.includes(keyAt(layer, app.doc.frame))), disabled: keyAt(layer, app.doc.frame) == null })),
      flag(d, 'multiFrame', t('Edit Selected Keyframes Together', '선택한 키프레임 함께 편집'), 'gp-multiframe'),
      ...(d.multiFrame ? [flag(d, 'multiFalloff', t('Weaker on Frames Further Away', '먼 프레임일수록 약하게'), 'gp-multifalloff')] : []),
      strip(op(`${G}insert_blank_frame`), op(`${G}frame_duplicate`), op(`${G}active_frame_delete`, { all: false }), op(`${G}frame_clean_duplicate`)),
    ], { icon: 'keyframe', closed: true })] : []),
  ];
}

/** Drawings before and after the one shown. */
export function ghostPanel(app, obj) {
  const d = obj.data;
  const now = onionOf(d);
  const put = (k, v, final = true) => { (d.onion ??= {})[k] = v; app.changed(t('Ghosts', '비친 그림'), final); };
  const rows = Object.entries(ONION).filter(([k]) => k === 'on' || (now.on && (!['beforeColor', 'afterColor'].includes(k) || now.colors) && (!['before', 'after'].includes(k) || now.mode !== 'SELECTED') && (k !== 'loop' || now.mode === 'RELATIVE'))).map(([k, p]) => {
    const [label, testid] = [nameOf(p), `gp-ghost-${k}`];
    if (p.options) return row(label, select({ value: now[k], options: p.options.map((o) => [o, enumName(o)]), testid, onChange: (v) => put(k, v) }));
    if (p.color) return row(label, colorField({ value: [...now[k]], testid, onChange: (v, final) => put(k, v, final) }));
    if (typeof p.def === 'boolean') return toggle({ value: now[k], label, testid, onChange: (v) => put(k, v) });
    return row(label, numField({ value: now[k], min: p.min, max: p.max, step: p.step, int: p.int, testid, onChange: (v, final) => put(k, v, final) }));
  });
  return panel('d-gp-ghosts', t('Ghosts of Other Frames', '앞뒤 프레임 비춰 보기'), rows, { icon: 'gp-ghosts', closed: !now.on });
}

/** The vertex groups of a drawing: which weights its strokes hold. */
export function drawingGroupPanel(app, obj) {
  const d = obj.data;
  const { changed, mini, op, item, more, strip, list, line, nameCell } = tools(app);
  const groups = d.groups ?? [];
  const now = activeWeights(d);
  const O = 'object.vertex_group_';
  const locked = (g) => Boolean(d.lockedGroups?.includes(g));
  const editing = app.doc.mode === 'EDIT';
  const menu = () => [
    ...[['LOCK', 'ALL', t('Lock All', '모두 잠그기')], ['UNLOCK', 'ALL', t('Unlock All', '모두 풀기')], ['INVERT', 'ALL', t('Invert Locks', '잠금 뒤집기')], ['LOCK', 'UNSELECTED', t('Lock Others', '나머지 잠그기')]].map(([action, mask, label]) => item(`${O}lock`, { action, mask }, label, action === 'UNLOCK' ? 'unlock' : 'lock')), null,
    item(`${O}remove`, { all_unlocked: true }, t('Delete All Unlocked Groups', '잠기지 않은 그룹 모두 삭제')), item(`${O}remove`, { all: true }, t('Delete All Groups', '모든 그룹 삭제')),
  ];
  return panel('d-gp-groups', t('Vertex Groups', '버텍스 그룹'), [
    list('gp-vgroups', groups.map((g) => line({ active: g === now, testid: `gp-vgroup-${g}`, onClick: () => app.op(`${O}set_active`, { group: g }) }, icon('mod-weight', 13), nameCell(g, (to) => { renameDrawingGroup(d, g, to); changed('Rename Vertex Group'); }, `gp-vgroup-name-${g}`),
      mini(locked(g) ? 'lock' : 'unlock', t('Lock', '잠금'), () => { const next = locked(g) ? d.lockedGroups.filter((x) => x !== g) : [...(d.lockedGroups ?? []), g]; if (next.length) d.lockedGroups = next; else delete d.lockedGroups; changed('Lock Vertex Group'); }, `gp-vgroup-lock-${g}`, { on: locked(g) })))),
    strip(op(`${O}add`, undefined, { icon: 'add', testid: 'gp-vgroup-add' }), op(`${O}remove`, undefined, { testid: 'gp-vgroup-remove' }), op(`${O}move`, { direction: 'UP' }, { icon: 'up', title: t('Move up', '위로'), testid: 'gp-vgroup-up' }), op(`${O}move`, { direction: 'DOWN' }, { icon: 'down', title: t('Move down', '아래로'), testid: 'gp-vgroup-down' }), more('gp-vgroup-menu', t('Vertex Group Tools', '버텍스 그룹 도구'), menu, !groups.length)),
    ...(editing && groups.length ? [strip(op(`${O}assign`, undefined, { icon: 'check' }), op(`${O}remove_from`, undefined, { icon: 'remove' }), op(`${O}select`, undefined, { icon: 'select' }), op(`${O}deselect`, undefined, { icon: 'exclude' }))] : []),
  ], { icon: 'mod-weight', closed: !groups.length });
}

/** What is done to all the materials of a drawing: shown, locked, kept alone, given to another drawing. */
export function strokeMaterialTools(app, obj) {
  if (!obj.materials?.length) return [];
  const { op, strip, item, more, ask } = tools(app);
  const id = (n) => `${G}material_${n}`;
  const menu = () => [
    item(id('lock_unused')), item(id('lock_unselected')), item(id('hide'), { invert: true }, t('Hide Others', '나머지 숨기기')), item(id('isolate'), { affect_visibility: false }, t('Lock Others', '나머지 잠그기'), 'lock'), item(id('isolate'), { affect_visibility: true }, t('Lock and Hide Others', '나머지 잠그고 숨기기'), 'hide'), null,
    ask(id('copy_to_object')), ...(app.canRun(id('select')) ? [item(id('select')), item(id('select'), { deselect: true }, t('Deselect Strokes', '스트로크 선택 해제'), 'exclude')] : []),
  ];
  return [strip(op(id('reveal')), op(id('hide'), { invert: false }), op(id('lock_all')), op(id('unlock_all')), more('gp-material-menu', t('Material Tools', '재질 도구'), menu))];
}
