// The sidebar of the Node Editor: the active node, what goes into a group and comes out, and how the editor shows its tree.
import { NODE_TYPES } from '../core/nodes.js';
import { INTERFACE_TYPES, interfaceOf, menuEntries } from '../core/gn/items.js';
import { typeOf } from '../core/gn/sockets.js';
import { faceSpace, setItem, settleFace, shownFace } from '../core/treeface.js';
import { NODE_WIDTH, activeNode, everyTree } from '../core/treespace.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { nameOf, t } from './i18n.js';
import { openMenuBelow } from './menus.js';
import { TREE_TYPES, valueField } from './treeui.js';
import { button, colorField, noteLine, numField, panel, row, select, textField, toggle } from './widgets.js';

const GREY = [0.336, 0.336, 0.336];
/** What sockets of a group can be in a tree that gives colours and surfaces. */
const PLAIN_TYPES = ['FLOAT', 'VECTOR', 'RGBA', 'SHADER'];
const typeName = (type) => (typeOf(type) === 'SHADER' ? t('Shader', '셰이더') : t(...(TREE_TYPES[typeOf(type)] ?? [type, type])));
const small = (name, title, onClick, testid, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick }, icon(name, 12));

/** `ed`: { space, state, changed, rebuild, op, can, backdrop, nodeProps(node) }. */
export function nodePanels(app, ed) {
  const { space, state } = ed;
  const out = [];
  if (space) {
    const node = activeNode(app.doc, space.graph);
    if (node) out.push(nodePanel(app, ed, node));
    const group = node?.type === 'GROUP' ? node.group : space.hosts.at(-1)?.group;
    if (group) out.push(groupPanel(app, ed, group));
    if (space.hosts.length || space.kind === 'GEOMETRY') out.push(facePanel(app, ed));
  }
  out.push(viewPanel(app, ed, state));
  return out.filter(Boolean);
}

function nodePanel(app, ed, node) {
  const { changed, rebuild, op } = ed;
  const spec = NODE_TYPES[node.type];
  const set = (key, value, plain, label = 'Node Setting') => { if (value === plain) delete node[key]; else node[key] = value; changed(label); rebuild(); };
  const flag = (key, label, testid) => toggle({ value: Boolean(node[key]), label, testid, onChange: (v) => set(key, v, false) });
  const presets = app.ctx.nodeColorPresets ?? [];
  const full = node.type !== 'FRAME' && node.type !== 'REROUTE';
  const color = node.color ?? node.values?.color ?? GREY;
  const props = ed.nodeProps(node);
  return panel('node-item', `${t('Node', '노드')} · ${nameOf(spec)}`, [
    row(t('Label', '이름표'), textField({ value: node.label ?? '', placeholder: nameOf(spec), testid: 'node-side-label', onChange: (v) => set('label', v, '', 'Rename Node') })),
    node.type === 'FRAME' ? row(t('Label Size', '이름표 크기'), numField({ value: node.labelSize ?? 12, step: 1, int: true, min: 8, max: 64, testid: 'node-side-label-size', onChange: (v, final) => { node.labelSize = v; changed('Node Setting', final); if (final) rebuild(); } })) : null,
    node.type === 'FRAME' ? flag('shrink', t('Shrink to What Is in It', '안의 노드에 맞춰 줄이기'), 'node-side-shrink') : null,
    node.type === 'FRAME' ? row(t('Text', '텍스트'), select({ value: node.text ?? '', options: [['', node.values.note ? t('(from the file)', '(파일에서)') : t('(none)', '(없음)')], ...(app.doc.texts ?? []).map((x) => [x.id, x.name])], testid: 'node-side-text', onChange: (v) => set('text', v, '') })) : null,
    full ? row(t('Width', '폭'), numField({ value: node.width ?? NODE_WIDTH, step: 5, int: true, min: 100, max: 1000, testid: 'node-side-width', onChange: (v, final) => { node.width = v; changed('Node Width', final); if (final) rebuild(); } }), small('reset', t('Plain width', '기본 폭'), () => set('width', undefined, undefined), 'node-side-width-reset', !node.width)) : null,
    node.type === 'REROUTE' ? null : row(t('Color', '색'), h('div', { className: 'node-side-color' }, toggle({ value: Boolean(node.useColor), testid: 'node-side-use-color', onChange: (v) => { if (v) { node.useColor = true; node.color ??= [...color]; } else delete node.useColor; changed('Node Color'); rebuild(); } }), colorField({ value: color, testid: 'node-side-color', onChange: (v, final) => { node.color = v; node.useColor = true; changed('Node Color', final); if (final) rebuild(); } })),
      small('down', t('Color presets', '색 프리셋'), (e) => openMenuBelow(e.currentTarget, [
        ...presets.map((x) => ({ label: x.name, icon: 'color', testid: `node-preset-${x.name}`, onClick: () => { node.color = [...x.color]; node.useColor = true; changed('Node Color'); rebuild(); } })), presets.length ? null : undefined,
        { label: t('Keep This Color…', '이 색 보관…'), icon: 'add', testid: 'node-preset-add', disabled: !node.color, onClick: () => { if (op('node_color_preset_add', { name: `${t('Color', '색')} ${presets.length + 1}` })) app.invalidate(); } },
        { label: t('Forget This Color', '이 색을 보관함에서 빼기'), icon: 'delete', testid: 'node-preset-remove', disabled: !presets.some((x) => node.color?.every((v, i) => Math.abs(v - x.color[i]) < 1e-4)), onClick: () => op('node_color_preset_add', { remove_active: true }) },
      ].filter((x) => x !== undefined)), 'node-side-presets')),
    full ? flag('muted', t('Mute', '음소거'), 'node-side-mute') : null,
    full ? flag('collapsed', t('Collapse', '접기'), 'node-side-collapse') : null,
    full ? flag('hideOptions', t('Hide the Settings', '설정 감추기'), 'node-side-options') : null,
    full && !['GEOMETRY', 'LINESTYLE'].includes(ed.space.kind) ? flag('preview', t('Preview', '미리보기'), 'node-side-preview') : null,
    node.type === 'CMP_FILE_OUTPUT' ? fileSlots(app, ed, node) : null,
    props.length ? h('div', { className: 'node-side-props' }, props) : null,
  ].filter(Boolean), { icon: 'ed-node' });
}
/** Which of the pictures a File Output node writes the operators work on. */
function fileSlots(app, ed, node) {
  const slots = node.values.slots ?? [];
  const at = Math.min(node.values.activeSlot ?? 0, slots.length - 1);
  return h('div', null,
    h('div', { className: 'slot-list' }, slots.map((s, i) => h('div', { className: `slot${i === at ? ' on' : ''}`, dataset: { testid: `node-side-file-${i}` }, onClick: () => { node.values.activeSlot = i; ed.changed('Active File Input'); } }, h('span', { className: 'name' }, s.name)))),
    h('div', { className: 'btn-row' }, button('', () => ed.op('output_file_add_socket'), { icon: 'add', title: t('Add', '추가'), testid: 'node-side-file-add' }), button('', () => ed.op('output_file_remove_active_socket'), { icon: 'delete', title: t('Remove', '제거'), testid: 'node-side-file-remove', disabled: !slots.length }), button('', () => ed.op('output_file_move_active_socket', { direction: 'UP' }), { icon: 'up', title: t('Move up', '위로'), testid: 'node-side-file-up', disabled: at < 1 }), button('', () => ed.op('output_file_move_active_socket', { direction: 'DOWN' }), { icon: 'down', title: t('Move down', '아래로'), testid: 'node-side-file-down', disabled: at >= slots.length - 1 })));
}

function groupPanel(app, ed, group) {
  const { op } = ed;
  const all = app.doc.nodeGroups ?? [];
  const kept = all.find((g) => g.id === group.id) ?? group;
  return panel('node-group', t('Group', '그룹'), [
    row(t('Name', '이름'), textField({ value: kept.name, testid: 'node-side-group-name', onChange: (v) => { if (v && v !== kept.name) renameGroup(app, ed, kept, v); } })),
    group.graph?.kind === 'GEOMETRY' ? toggle({ value: Boolean(group.graph.tool), label: t('Use as a Tool', '도구로 쓰기'), testid: 'node-side-tool', onChange: (v) => op('group_use_as_tool', { name: group.id, use: v }) }) : null,
    toggle({ value: Boolean(kept.asset), label: t('Asset', '애셋'), testid: 'node-side-asset', onChange: (v) => op('group_asset_mark', { name: group.id, use: v }) }),
  ].filter(Boolean), { icon: 'group' });
}
function renameGroup(app, ed, group, name) {
  const { doc } = app;
  let free = name;
  for (let i = 1; doc.nodeGroups.some((g) => g.id !== group.id && g.name === free); i++) free = `${name}.${String(i).padStart(3, '0')}`;
  group.name = free;
  for (const [tree] of everyTree(doc)) for (const n of tree.nodes) if (n.type === 'GROUP' && n.group?.id === group.id) n.group.name = free;
  ed.changed('Rename Group');
  ed.rebuild();
}

// ─────────────── the sockets of a group
function facePanel(app, ed) {
  const { space, op } = ed;
  const group = space.hosts.at(-1)?.group;
  const graph = space.graph;
  const face = graph.interface ?? (group ? { inputs: group.inputs ?? [], outputs: group.outputs ?? [] } : interfaceOf(graph));
  const list = shownFace(face);
  const at = Math.min(face.active ?? -1, list.length - 1);
  const entry = list[at] ?? null;
  const items = list.map(({ kind, item, depth }, i) => h('div', { className: `slot${i === at ? ' on' : ''}`, style: { paddingLeft: `${5 + depth * 10}px` }, dataset: { testid: `node-face-${i}` }, onClick: () => { const s = faceSpace(app.ctx, {}); if (!s) return; s.face.active = i; app.commitSelection(); app.invalidate(); } },
    kind === 'PANEL' ? icon('down', 10) : h('i', { className: `face-dot sock-${typeOf(item.type)}${kind === 'OUTPUT' ? ' to-right' : ''}` }), h('span', { className: 'name' }, item.name), item.panelToggle ? icon('check', 10) : null));
  const add = (kind) => op('interface_item_new', kind === 'PANEL' ? { item_type: 'PANEL' } : { item_type: kind, socket_type: 'FLOAT' });
  const toggles = entry?.kind === 'INPUT' && typeOf(entry.item.type) === 'BOOLEAN' && entry.item.panel && !entry.item.panelToggle;
  return panel('node-face', t('Interface', '입출력'), [
    h('div', { className: 'slot-list node-face-list' }, items),
    h('div', { className: 'btn-row' },
      button(t('Input', '입력'), () => add('INPUT'), { icon: 'add', testid: 'node-face-add-input' }), button(t('Output', '출력'), () => add('OUTPUT'), { icon: 'add', testid: 'node-face-add-output' }), button(t('Panel', '패널'), () => add('PANEL'), { icon: 'add', testid: 'node-face-add-panel' })),
    h('div', { className: 'btn-row' },
      button('', () => op('interface_item_move', { active: at, to: at - 1 }), { icon: 'up', title: t('Move up', '위로'), testid: 'node-face-up', disabled: at < 1 }), button('', () => op('interface_item_move', { active: at, to: at + 1 }), { icon: 'down', title: t('Move down', '아래로'), testid: 'node-face-down', disabled: at < 0 || at >= list.length - 1 }),
      button('', () => op('interface_item_duplicate', { active: at }), { icon: 'duplicate', title: t('Duplicate', '복제'), testid: 'node-face-duplicate', disabled: !entry }), button('', () => op('interface_item_remove', { active: at }), { icon: 'delete', title: t('Remove', '제거'), testid: 'node-face-remove', disabled: !entry })),
    ...(entry ? faceItem(app, ed, entry, at) : [noteLine(t('Choose an entry to change it', '고치려면 항목을 고르세요'))]),
    toggles ? button(t('Make Panel Toggle', '패널 켜기·끄기로 만들기'), () => op('interface_item_make_panel_toggle', { active: at }), { icon: 'check', className: 'block', testid: 'node-face-make-toggle' }) : null,
    entry?.item.panelToggle || (entry?.kind === 'PANEL' && face.inputs.some((s) => s.panel === entry.item.id && s.panelToggle)) ? button(t('Unlink Panel Toggle', '패널 켜기·끄기 풀기'), () => op('interface_item_unlink_panel_toggle', { active: at }), { icon: 'close', className: 'block', testid: 'node-face-unlink-toggle' }) : null,
  ].filter(Boolean), { icon: 'link' });
}
/** The settings of the entry that is active. */
function faceItem(app, ed, { kind, item }, at) {
  const { space } = ed;
  const change = (what, final = true) => {
    const s = faceSpace(app.ctx, {});
    const names = s && setItem(s, shownFace(s.face)[at], what);
    if (!names) return;
    settleFace(s, names);
    ed.changed('Tree Socket', final);
    if (final) ed.rebuild();
  };
  const name = row(t('Name', '이름'), textField({ value: item.name, testid: 'node-face-name', onChange: (v) => v && change({ name: v }) }));
  const about = row(t('Description', '설명'), textField({ value: item.description ?? '', testid: 'node-face-description', onChange: (v) => change({ description: v || null }) }));
  if (kind === 'PANEL') return [name, about, toggle({ value: Boolean(item.closed), label: t('Closed at First', '처음에 접어 두기'), testid: 'node-face-closed', onChange: (v) => change({ closed: v }) })];
  const type = typeOf(item.type);
  const geometry = space.kind === 'GEOMETRY';
  const types = geometry ? INTERFACE_TYPES : PLAIN_TYPES.filter((x) => x !== 'SHADER' || space.kind !== 'COMPOSITOR');
  const into = kind === 'INPUT';
  const bound = (key, label, plain) => row(label, numField({ value: item[key] ?? plain, int: type === 'INT', step: type === 'INT' ? 1 : 0.1, testid: `node-face-${key}`, onChange: (v, final) => change({ [key]: v }, final) }));
  const plain = { COLOR: [0.8, 0.8, 0.8, 1], VECTOR: [0, 0, 0] }[type];
  const value = into && !['GEOMETRY', 'SHADER', 'MATRIX', 'BUNDLE', 'CLOSURE'].includes(type) ? valueField(app, item, item.def ?? plain, (v, final) => change({ def: v }, final), 'node-face-def', type === 'MENU' ? menuEntries(space.graph, item.name) : []) : null;
  const kinds = { VALUE: [['FACTOR', t('Factor', '계수')], ['PERCENTAGE', t('Percentage', '백분율')], ['ANGLE', t('Angle', '각도')]], VECTOR: [['EULER', t('Angles', '각도')]], STRING: [['FILE_PATH', t('File Path', '파일 경로')]] }[type];
  return [
    name,
    row(t('Type', '종류'), select({ value: types.find((x) => typeOf(x) === type) ?? type, options: (types.some((x) => typeOf(x) === type) ? types : [type, ...types]).map((x) => [x, typeName(x)]), testid: 'node-face-type', onChange: (v) => change({ type: v }) })),
    into && geometry && kinds ? row(t('Subtype', '하위 종류'), select({ value: item.subtype ?? '', options: [['', t('Plain', '일반')], ...kinds], testid: 'node-face-subtype', onChange: (v) => change({ subtype: v || null }) })) : null,
    value ? (value.classList.contains('vec-field') ? h('div', { className: 'sock-vector' }, h('div', { className: 'note-line' }, t('Default', '기본값')), value) : row(t('Default', '기본값'), value)) : null,
    into && (type === 'VALUE' || type === 'INT') ? bound('min', t('Minimum', '최소'), -10000) : null,
    into && (type === 'VALUE' || type === 'INT') ? bound('max', t('Maximum', '최대'), 10000) : null,
    !into && geometry && !['GEOMETRY', 'OBJECT', 'COLLECTION', 'MATERIAL', 'IMAGE', 'BUNDLE', 'CLOSURE', 'MENU'].includes(type) ? row(t('Domain', '도메인'), select({ value: item.domain ?? 'POINT', options: ['POINT', 'EDGE', 'FACE', 'CORNER', 'CURVE', 'INSTANCE', 'LAYER'], testid: 'node-face-domain', onChange: (v) => change({ domain: v }) })) : null,
    about,
    into && geometry ? toggle({ value: !item.hidden, label: t('Show in the Modifier', '모디파이어에 보이기'), testid: 'node-face-shown', onChange: (v) => change({ shown: v }) }) : null,
  ].filter(Boolean);
}

// ─────────────── the editor itself
function viewPanel(app, ed, state) {
  const { backdrop } = ed;
  const kept = (key, plain) => ({ value: app.settings[key] ?? plain, onChange: (v) => { app.settings[key] = v; app.saveSettings?.(); app.invalidate(); } });
  const pushes = app.settings.nodeAutoOffset !== false;
  const b = app.doc.compositorBorder;
  return panel('node-view', t('View', '보기'), [
    toggle({ ...kept('nodeSnap', false), label: t('Snap to the Grid', '격자에 맞추기'), testid: 'node-side-snap' }),
    toggle({ ...kept('nodeAutoOffset', true), label: t('Make Room for Inserted Nodes', '끼워 넣을 때 자리 벌리기'), testid: 'node-side-offset' }),
    pushes ? row(t('Margin', '간격'), numField({ ...kept('nodeOffsetMargin', 80), step: 5, int: true, min: 0, max: 400, testid: 'node-side-margin' })) : null,
    pushes ? toggle({ ...kept('nodeInsertLeft', false), label: t('Push to the Left', '왼쪽으로 밀기'), testid: 'node-side-left' }) : null,
    ...(space2d(ed) ? [
      toggle({ value: Boolean(state.backdrop), label: t('Backdrop', '배경 그림'), testid: 'node-side-backdrop', onChange: (v) => backdrop.show(v) }),
      ...(state.backdrop ? [
        row(t('Zoom', '배율'), numField({ value: state.backZoom ?? 1, step: 0.05, min: 0.01, max: 100, testid: 'node-side-back-zoom', onChange: (v) => backdrop.look({ backZoom: v }) })),
        row(t('Offset X', 'X 위치'), numField({ value: state.backX ?? 0, step: 10, int: true, testid: 'node-side-back-x', onChange: (v) => backdrop.look({ backX: v }) })),
        row(t('Offset Y', 'Y 위치'), numField({ value: state.backY ?? 0, step: 10, int: true, testid: 'node-side-back-y', onChange: (v) => backdrop.look({ backY: v }) })),
        h('div', { className: 'btn-row' }, button(t('Fit', '맞춤'), () => ed.op('backimage_fit'), { icon: 'backdrop', testid: 'node-side-back-fit' }), button(t('Region', '영역'), () => ed.op('viewer_border'), { icon: 'tool-box', testid: 'node-side-region' }), button('', () => ed.op('clear_viewer_border'), { icon: 'close', title: t('Clear the region', '영역 지우기'), testid: 'node-side-region-clear', disabled: !b })),
      ] : []),
    ] : []),
  ].filter(Boolean), { icon: 'eye' });
}
const space2d = (ed) => ed.state.tree === 'COMPOSITOR';
