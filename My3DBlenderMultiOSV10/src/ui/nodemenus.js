// The Node Editor's menus, the list of nodes to add, and its keys. `ed` is the editor (see editors/nodes.js).
import { NODE_TYPES, nodeSockets, nodesForKind } from '../core/nodes.js';
import { categoriesFor } from '../core/customnodes.js';
import { getOp } from '../core/ops.js';
import { groupKind, groupsFor } from '../core/treegroups.js';
import { fits } from '../core/treeedit.js';
import { toolGroups } from '../core/gn/ops.js';
import { activeNode, pickedNodes } from '../core/treespace.js';
import { groupRows, importMethod, libraryGroups, shownName } from './assetui.js';
import { nameOf, t } from './i18n.js';

const CAT_KO = {
  Output: '출력', Shader: '셰이더', Input: '입력', Texture: '텍스처', Color: '색', Converter: '변환', Vector: '벡터', Group: '그룹', Geometry: '지오메트리', 'Mesh Primitives': '메시 프리미티브', Mesh: '메시', Point: '점', Instances: '인스턴스', Filter: '필터', Layout: '정리',
  Blur: '블러', Keying: '키잉', Mask: '마스크', Transform: '변형', Utilities: '유틸리티', Zones: '영역', Simulation: '시뮬레이션', Rotation: '회전', Matrix: '행렬', Text: '텍스트', Attribute: '속성', Curve: '커브', 'Curve Primitives': '커브 프리미티브', Volume: '볼륨', Gizmo: '기즈모',
  Import: '가져오기', 'Geometry Sampling': '지오메트리 샘플링', Material: '재질', 'Grease Pencil': '그리스 펜슬', Tool: '도구',
};
const CAT_ICONS = {
  Output: 'output', Shader: 'material', Input: 'import', Texture: 'texture', Color: 'color', Converter: 'convert', Vector: 'tool-move', Group: 'group', Geometry: 'mod-nodes', 'Mesh Primitives': 'prim-cube', Mesh: 'mesh', Point: 'pointcloud', Instances: 'duplicate', Filter: 'smooth', Layout: 'node-frame',
  Blur: 'mod-bright', Keying: 'eyedropper', Mask: 'mask', Transform: 'tool-transform', Utilities: 'tool', Zones: 'zone', Simulation: 'physics', Rotation: 'tool-rotate', Matrix: 'ed-sheet', Text: 'text', Attribute: 'attribute', Curve: 'curve', 'Curve Primitives': 'curve-circle', Volume: 'world', Gizmo: 'tool-cursor',
  Import: 'open', 'Geometry Sampling': 'proxy', Material: 'material', 'Grease Pencil': 'gpencil', Tool: 'tool',
};
const ZONE_OPS = ['add_repeat_zone', 'add_simulation_zone', 'add_foreach_geometry_element_zone', 'add_closure_zone'];
const VIEWED = ['GEOMETRY', 'COMPOSITOR'];
const catName = (cat) => t(cat, CAT_KO[cat] ?? cat);

/** No separator at either end or after another; entries that do not apply are left out. */
export const tidy = (list) => { const out = []; for (const x of list) if (x || (x === null && out.at(-1))) out.push(x); while (out.length && !out.at(-1)) out.pop(); return out; };

export function createNodeMenus(ed) {
  const { app, state, space, act, op, can, selected, backdrop } = ed;
  const item = (id, { props = {}, label, mark, key, show = true, testid, ...more } = {}) => { if (!show || !can(id)) return undefined; const o = getOp(`node.${id}`); return { icon: mark ?? o.icon, label: label ?? nameOf(o), shortcut: key ?? o.key, testid: testid ?? `node-menu-${id}`, onClick: () => op(id, props), ...more }; };
  const sub = (icon, label, testid, items) => { const list = tidy(items); return list.length ? { icon, label, testid, items: list } : undefined; };
  const here = (p) => ({ x: p.x, y: p.y });

  // ─────────────── adding
  function addMenu(at) {
    const s = space();
    if (!s) return [{ label: t('No node tree', '노드 트리 없음'), disabled: true }];
    const p = at ?? ed.middle();
    const cats = new Map();
    // The categories add-ons gave (nodeitems_utils) come first; their nodes are not listed again.
    const listed = new Set();
    for (const c of categoriesFor(s.kind)) { cats.set(c.label, c.items.map((id) => ({ id, ...NODE_TYPES[id] }))); c.items.forEach((id) => listed.add(id)); }
    for (const spec of nodesForKind(s.kind)) { if (listed.has(spec.id)) continue; if (!cats.has(spec.cat)) cats.set(spec.cat, []); cats.get(spec.cat).push(spec); }
    const entry = (id, icon) => { const o = getOp(`node.${id}`); return { icon: icon ?? o.icon, label: nameOf(o), testid: `add-${id}`, onClick: () => op(id, here(p)) }; };
    const menu = [{ icon: 'search', label: t('Search…', '검색…'), testid: 'add-node-search', onClick: () => search(p) }, null];
    for (const [cat, list] of cats) menu.push({ label: catName(cat), icon: CAT_ICONS[cat], testid: `add-cat-${cat}`, items: [...(cat === 'Zones' && s.kind === 'GEOMETRY' ? [...ZONE_OPS.map((id) => entry(id, 'zone')), null] : []), ...list.map((spec) => ({ label: nameOf(spec), icon: CAT_ICONS[cat], testid: `add-node-${spec.id}`, onClick: () => ed.addNode(spec.id, at) }))] });
    const things = (id, icon, list, label) => (list?.length ? { label: label ?? nameOf(getOp(`node.${id}`)), icon, testid: `add-things-${id}`, items: list.slice(0, 80).map((x) => ({ label: x.name, icon, onClick: () => op(id, { name: x.id, ...here(p) }) })) } : undefined);
    const { doc } = app;
    if (s.kind === 'GEOMETRY') menu.push(sub('scene', t('From the Scene', '장면에서'), 'add-node-things', [things('add_object', 'object', doc.objects), things('add_collection', 'collection', doc.collections), things('add_material', 'material', doc.materials), { icon: 'import', label: t('From a File…', '파일에서…'), testid: 'add-node-file', onClick: () => op('add_import_node', here(p)) }]));
    menu.push(things('add_image', 'image', doc.images, t('Images', '이미지')));
    if (s.kind === 'COMPOSITOR') menu.push(things('add_mask', 'mask', doc.masks, t('Masks', '마스크')));
    const groups = groupsFor(s).map((g) => ({ label: g.name, icon: g.asset ? 'library' : 'group', testid: `add-group-${g.name}`, onClick: () => { act(g.asset ? 'node.add_group_asset' : 'node.add_group', g.asset ? { relative_asset_identifier: g.id, ...here(p) } : { name: g.id, ...here(p) }); ed.rebuild(); } }));
    const library = groupRows(app, groupKind(s.kind), (a) => { act('asset.use', { asset: a.id, import_method: importMethod(app), in_tree: true, ...here(p) }); ed.rebuild(); }, { file: false, testid: 'add-asset' });
    menu.push(null, sub('group', t('Groups', '그룹'), 'add-node-groups', [entry('add_empty_group'), s.hosts.length ? entry('add_group_input_node') : undefined, s.kind === 'SHADER' ? entry('gltf_settings_node_operator') : undefined, null, ...groups]), sub('library', t('My Library', '내 라이브러리'), 'add-node-library', library));
    return tidy(menu);
  }
  /** A list of all that can be added, by typing. `along`: the ends of a wire it is wanted for, { from: [node, output] } or { to: [[node, input]…] }. */
  function search(p, along = null) {
    const s = space();
    const end = along && (along.from ?? along.to[0]);
    const ours = along?.from ? 'inputs' : 'outputs';
    const wanted = end && nodeSockets(s.graph.nodes.find((n) => n.id === end[0]))[along.from ? 'outputs' : 'inputs'].find((x) => x.name === end[1])?.type;
    const takes = (list) => list.find((x) => x.type === wanted) ?? list.find((x) => (along.from ? fits(wanted, x.type, s.kind) : fits(x.type, wanted, s.kind)));
    const rows = [];
    const add = (label, note, icon, sockets, call, also = '') => { const socket = along ? takes(sockets()) : true; if (socket) rows.push({ label, note, icon, call, socket: socket.name, all: `${label} ${note} ${also}`.toLowerCase() }); };
    for (const spec of nodesForKind(s.kind)) add(nameOf(spec), catName(spec.cat), CAT_ICONS[spec.cat], () => nodeSockets({ type: spec.id, values: structuredClone(spec.props ?? {}) })[ours], ['node.add_node', { type: spec.id }], `${spec.en} ${spec.ko} ${spec.cat}`);
    for (const g of groupsFor(s)) add(g.name, t('Group', '그룹'), 'group', () => g[ours] ?? [], ['node.add_group', { name: g.id }]);
    if (!along) for (const a of libraryGroups(app, groupKind(s.kind))) add(shownName(a), t('My Library', '내 라이브러리'), 'library', () => [], ['asset.use', { asset: a.id, import_method: importMethod(app), in_tree: true }]);
    const [x, y] = ed.page(p);
    return ed.tools().finder(x, y, t('Add a node…', '노드 추가…'), (text) => {
      const words = text.toLowerCase().split(/\s+/).filter(Boolean);
      const rank = (r) => (!words[0] || r.all.startsWith(words[0]) ? 0 : r.all.includes(` ${words[0]}`) ? 1 : 2);
      return rows.filter((r) => words.every((w) => r.all.includes(w))).sort((a, b) => rank(a) - rank(b)).map((r) => ({ ...r, testid: `search-${r.label}`, pick: () => {
        const [id, props] = r.call;
        if (act(id, { ...props, ...here(p) }) && along) {
          const made = activeNode(app.doc, space().graph);
          if (along.from) act('node.link', { from_node: end[0], from_socket: end[1], to_node: made.id, to_socket: r.socket });
          else for (const [to, socket] of along.to) act('node.link', { from_node: made.id, from_socket: r.socket, to_node: to, to_socket: socket });
        }
        ed.rebuild();
      } }));
    }, 'node-search');
  }

  // ─────────────── what can be done with the selected nodes; what cannot is left out
  const toolItem = (group) => ({ icon: 'tool', label: t('Use as a Tool', '도구로 쓰기'), checked: Boolean(group.graph.tool), testid: 'node-menu-tool', onClick: () => op('group_use_as_tool', { name: group.id, use: !group.graph.tool }) });
  const assetItem = (group) => ({ icon: 'library', label: t('Asset', '애셋'), checked: Boolean(group.asset), testid: 'node-menu-asset', onClick: () => op('group_asset_mark', { name: group.id, use: !group.asset }) });
  function nodeMenu() {
    const s = space();
    const list = pickedNodes(app.doc, s.graph);
    const real = list.filter((n) => n.type !== 'FRAME' && n.type !== 'REROUTE');
    const lead = activeNode(app.doc, s.graph);
    const wired = s.graph.links.some((l) => list.some((n) => n.id === l.from || n.id === l.to));
    const group = list.find((n) => n.type === 'GROUP');
    const viewer = list.find((n) => /VIEWER$/.test(n.type));
    const seen = VIEWED.includes(s.kind);
    const framed = list.some((n) => n.frame);
    const inGroup = s.hosts.length > 0;
    return tidy([
      item('duplicate_move', { testid: 'node-menu-duplicate' }), item('duplicate_move_keep_inputs', { show: wired }), item('duplicate_move_linked', { show: Boolean(group) }), item('clipboard_copy', { testid: 'node-menu-copy' }), item('clipboard_paste', { testid: 'node-menu-paste' }),
      list.length === 1 ? { icon: 'rename', label: t('Rename…', '이름 바꾸기…'), shortcut: 'F2', testid: 'node-menu-rename', onClick: () => ed.rename() } : undefined, null,
      item('mute_toggle', { testid: 'node-menu-node-mute', label: real.every((n) => n.muted) ? t('Unmute', '음소거 해제') : t('Mute', '음소거'), show: real.length > 0 }), item('hide_toggle', { testid: 'node-menu-collapse', label: real.every((n) => n.collapsed) ? t('Expand', '펼치기') : t('Collapse', '접기'), show: real.length > 0 }),
      real.length ? sub('eye', t('Show', '보이기'), 'node-menu-show', [item('preview_toggle', { show: !['GEOMETRY', 'LINESTYLE'].includes(s.kind) }), item('options_toggle'), item('hide_socket_toggle'), item('collapse_hide_unused_toggle')]) : undefined,
      sub('link', t('Links', '링크'), 'node-menu-links', [item('link_make', { show: list.length > 1 }), item('link_make', { show: list.length > 1, props: { replace: true }, label: t('Make and Replace Links', '바꿔 잇기'), key: 'Shift+J', testid: 'node-menu-link_replace' }), item('links_detach', { show: wired }), item('move_detach_links', { show: wired, key: 'Alt+LMB' }), item('insert_offset', { show: wired }), null, item('links_cut', { key: 'Ctrl+RMB' }), item('links_mute', { key: 'Ctrl+Alt+RMB' }), item('add_reroute', { key: 'Shift+RMB' })]),
      real.length ? sub('eye', t('See the Result', '결과 보기'), 'node-menu-view', [item('link_viewer', { show: seen && !viewer }), item('activate_viewer', { show: Boolean(viewer && !viewer.values.active) }), item('deactivate_viewer', { show: Boolean(viewer?.values.active) }), item('connect_to_output', { key: 'Shift+Alt+LMB' }), seen ? { icon: 'key', label: t('Viewer Key', '뷰어 단축키'), items: Array.from({ length: 9 }, (_, i) => ({ label: String(i + 1), icon: 'key', shortcut: `Ctrl+${i + 1}`, checked: viewer?.shortcut === i + 1, onClick: () => op('viewer_shortcut_set', { viewer_index: i + 1 }) })) } : undefined]) : undefined, null,
      sub('node-frame', t('Frame', '프레임'), 'node-menu-frames', [item('join', { testid: 'node-menu-node-frame', label: t('Put in a Frame', '프레임에 넣기') }), item('join_named'), item('parent_set', { show: lead?.type === 'FRAME' && list.length > 1 }), item('attach'), item('detach', { testid: 'node-menu-leave-frame', show: framed }), item('detach_translate_attach', { show: framed })]),
      real.length ? sub('group', t('Group', '그룹'), 'node-menu-groups', [item('group_make', { testid: 'node-menu-group' }), item('group_edit', { show: Boolean(group) }), item('group_ungroup', { testid: 'node-menu-ungroup', show: Boolean(group) }), item('group_insert', { show: Boolean(group) && list.length > 1 }), item('group_separate', { show: inGroup, key: 'P', label: t('Separate a Copy', '복사해 꺼내기'), props: { type: 'COPY' } }), item('group_separate', { show: inGroup, testid: 'node-menu-separate-move', key: '', label: t('Separate', '꺼내기'), props: { type: 'MOVE' } }), item('default_group_width_set', { show: Boolean(group) }), null, s.kind === 'GEOMETRY' && group ? toolItem(group.group) : undefined, group ? assetItem(group.group) : undefined]) : undefined,
      item('node_copy_color', { show: list.length > 1 }), ...entryItems(lead, list), null,
      item('delete', { testid: 'node-menu-delete' }), item('delete_reconnect', { show: wired }),
    ]);
  }
  /** What nodes that keep a list have besides. */
  const entryItems = (lead, list) => {
    if (!lead || !list.includes(lead)) return [];
    if (lead.type === 'CMP_FILE_OUTPUT') return [sub('save', t('File Inputs', '파일 입력'), 'node-menu-files', [item('output_file_add_socket'), item('output_file_remove_active_socket'), item('output_file_move_active_socket', { props: { direction: 'UP' }, label: t('Move Up', '위로'), mark: 'up', testid: 'node-menu-slot-up' }), item('output_file_move_active_socket', { label: t('Move Down', '아래로') })])];
    if (lead.type === 'CMP_CRYPTOMATTE_LEGACY') return [item('cryptomatte_layer_add'), item('cryptomatte_layer_remove')];
    if (lead.type === 'SCRIPT_OSL') return [item('shader_script_update')];
    return [];
  };
  const plainMenu = () => tidy([item('clipboard_paste'), item('select_all', { props: { action: 'SELECT' }, label: t('Select All', '모두 선택'), mark: 'select-all' }), item('find_node'), null, item('links_cut', { key: 'Ctrl+RMB' }), item('links_mute', { key: 'Ctrl+Alt+RMB' }), item('add_reroute', { key: 'Shift+RMB' })]);

  const selectMenu = () => {
    const s = space();
    const like = s && activeNode(app.doc, s.graph);
    const by = (type, label, icon) => item('select_grouped', { props: { type }, label, key: '', mark: icon, testid: `node-select-${type}` });
    return tidy([
      item('select_all', { props: { action: 'SELECT' }, label: t('All', '모두'), testid: 'node-select-all' }), item('select_all', { props: { action: 'DESELECT' }, label: t('None', '해제'), key: 'Alt+A', mark: 'select-none', testid: 'node-select-none' }), item('select_all', { props: { action: 'INVERT' }, label: t('Invert', '뒤집기'), key: 'Ctrl+I', mark: 'select-invert', testid: 'node-select-invert' }), null,
      item('select_box'), item('select_circle'), item('select_lasso', { key: 'Ctrl+Alt+LMB' }), null, item('select_linked_from'), item('select_linked_to'),
      like ? sub('select-similar', t('Like the Active One', '활성 노드와 비슷한 것'), 'node-select-like', [by('TYPE', t('Type', '종류'), 'ed-node'), by('COLOR', t('Color', '색'), 'color'), by('PREFIX', t('Name Begins Alike', '이름 앞부분'), 'first'), by('SUFFIX', t('Name Ends Alike', '이름 뒷부분'), 'last')]) : undefined,
      item('select_same_type_step', { label: t('Next of the Same Type', '같은 종류의 다음 노드') }), item('select_same_type_step', { props: { prev: true }, label: t('Previous of the Same Type', '같은 종류의 이전 노드'), key: 'Shift+[', mark: 'prev', testid: 'node-select-prev' }), null, item('find_node'),
    ]);
  };
  const treesMenu = () => {
    const kind = ed.kind();
    const geometry = kind === 'GEOMETRY';
    const groups = app.doc.nodeGroups ?? [];
    return tidy([
      item('tree_path_parent', { show: Boolean(space()?.hosts.length) }), sub('enter', t('Edit a Group by Itself', '그룹만 따로 편집'), 'node-menu-alone', groups.map((g) => ({ label: g.name, icon: g.graph?.tool ? 'tool' : g.asset ? 'library' : 'group', checked: state.group === g.id, testid: `node-alone-${g.name}`, onClick: () => op('group_open', { name: g.id }) }))), null,
      item('new_node_tree', { props: { type: VIEWED.includes(kind) ? kind : 'SHADER' }, label: t('New Node Group', '새 노드 그룹') }), item('new_geometry_node_group_assign', { show: geometry, label: t('New Tree for the Modifier', '모디파이어의 새 트리') }), item('new_geometry_nodes_modifier', { show: geometry }),
      geometry ? { icon: 'tool', label: t('New Node Tool', '새 노드 도구'), testid: 'node-menu-new-tool', onClick: () => { if (op('new_geometry_node_group_tool')) op('group_open', { name: app.doc.nodeGroups.at(-1).id }); } } : undefined,
      sub('tool', t('Run a Node Tool', '노드 도구 실행'), 'node-menu-run-tool', toolGroups(app.doc).map((g) => ({ label: g.name, icon: 'tool', onClick: () => app.op('geometry.execute_node_group', { name: g.id }) }))),
    ]);
  };
  const flip = (key, plain) => () => { app.settings[key] = !(app.settings[key] ?? plain); app.saveSettings?.(); app.invalidate(); };
  const viewMenu = () => tidy([
    item('view_all', { label: t('Frame All', '전체 맞춤'), testid: 'node-view-all' }), item('view_selected', { label: t('Frame Selected', '선택 맞춤'), testid: 'node-view-selected' }),
    { icon: 'ed-properties', label: t('Sidebar', '사이드바'), shortcut: 'N', checked: !state.nodeSideCollapsed, testid: 'node-view-side', onClick: ed.toggleSide }, null,
    { icon: 'tool-select', label: t('Select', '선택'), testid: 'node-view-select', items: selectMenu }, { icon: 'ed-node', label: t('Trees', '트리'), testid: 'node-view-trees', items: treesMenu }, null,
    { icon: 'snap', label: t('Snap to the Grid', '격자에 맞추기'), checked: Boolean(app.settings.nodeSnap), testid: 'node-snap', onClick: flip('nodeSnap', false) },
    { icon: 'right', label: t('Make Room for Inserted Nodes', '끼워 넣을 때 자리 벌리기'), checked: app.settings.nodeAutoOffset !== false, testid: 'node-auto-offset', onClick: flip('nodeAutoOffset', true) },
    ...(ed.kind() === 'COMPOSITOR' ? [null, { icon: 'backdrop', label: t('Backdrop', '배경 그림'), checked: Boolean(state.backdrop), testid: 'node-backdrop', onClick: () => backdrop.show(!state.backdrop) }, item('backimage_fit', { show: state.backdrop }), item('backimage_sample', { show: state.backdrop, key: 'Alt+LMB' }), item('viewer_border', { show: state.backdrop }), item('clear_viewer_border', { show: Boolean(app.doc.compositorBorder) }), item('read_viewlayers'), item('render_changed')] : []),
  ]);
  const socketMenu = (dot) => {
    const { node: id, socket, dir } = dot.dataset;
    const { graph } = space();
    const node = graph.nodes.find((n) => n.id === id);
    const mine = (l) => (dir === 'in' ? l.to === id && l.in === socket : l.from === id && l.out === socket);
    const wired = graph.links.some(mine);
    const after = (label) => { ed.changed(label); ed.rebuild(); };
    return tidy([
      { heading: `${node.label || nameOf(NODE_TYPES[node.type])} · ${socket}` },
      wired ? { icon: 'node-cut', label: t('Remove Its Links', '링크 모두 떼기'), testid: 'socket-cut', onClick: () => { graph.links = graph.links.filter((l) => !mine(l)); after('Cut Links'); } } : undefined,
      wired ? { icon: 'node-mute', label: t('Mute or Unmute Its Links', '링크 끄기·켜기'), testid: 'socket-mute', onClick: () => { const all = graph.links.filter(mine); const off = !all.every((l) => l.muted); for (const l of all) if (off) l.muted = true; else delete l.muted; after('Mute Links'); } } : undefined,
      node.type !== 'REROUTE' && !wired ? { icon: 'eye-off', label: t('Hide the Socket', '소켓 감추기'), testid: 'socket-hide', onClick: () => { const was = node.hiddenSockets ?? { in: [], out: [] }; node.hiddenSockets = { ...was, [dir]: [...(was[dir] ?? []), socket] }; after('Hide Socket'); } } : undefined,
      node.hiddenSockets ? { icon: 'eye', label: t('Show All Sockets', '모든 소켓 보이기'), testid: 'socket-show', onClick: () => { delete node.hiddenSockets; after('Show Sockets'); } } : undefined,
    ]);
  };
  const separateMenu = () => tidy([{ heading: t('Separate', '꺼내기') }, item('group_separate', { label: t('Copy', '복사'), props: { type: 'COPY' }, key: '', mark: 'copy' }), item('group_separate', { label: t('Move', '옮기기'), props: { type: 'MOVE' }, key: '' })]);
  return { addMenu, search, nodeMenu, plainMenu, selectMenu, treesMenu, viewMenu, socketMenu, separateMenu };
}

const C = 1; const A = 2; const S = 4; // Ctrl, Alt, Shift
const KEYS = [
  ['a', 0, 'select_all', { action: 'SELECT' }], ['a', A, 'select_all', { action: 'DESELECT' }], ['i', C, 'select_all', { action: 'INVERT' }], ['b', 0, 'select_box'], ['c', 0, 'select_circle'], ['l', 0, 'select_linked_from'], ['l', S, 'select_linked_to'],
  ['g', S, 'select_grouped', { extend: false }], ['g', C + S, 'select_grouped', { extend: true }], [']', S, 'select_same_type_step'], ['[', S, 'select_same_type_step', { prev: true }], ['f', C, 'find_node'],
  ['g', 0, 'translate_attach'], ['d', S, 'duplicate_move'], ['d', C + S, 'duplicate_move_keep_inputs'], ['d', A, 'duplicate_move_linked'], ['x', 0, 'delete'], ['delete', 0, 'delete'], ['x', C, 'delete_reconnect'], ['delete', C, 'delete_reconnect'],
  ['c', C, 'clipboard_copy'], ['v', C, 'clipboard_paste'], ['j', 0, 'link_make'], ['j', S, 'link_make', { replace: true }], ['j', C, 'join'], ['f', 0, 'join_named'], ['p', A, 'detach'], ['p', C, 'parent_set'],
  ['h', 0, 'hide_toggle'], ['m', 0, 'mute_toggle'], ['h', S, 'preview_toggle'], ['h', C, 'hide_socket_toggle'], ['g', C, 'group_make'], ['g', A, 'group_ungroup'], ['g', C + A, 'group_ungroup'], ['tab', 0, 'group_edit'], ['tab', C, 'group_edit', { exit: true }],
  ['home', 0, 'view_all'], ['.', 0, 'view_selected'], ['home', A, 'backimage_fit'], ['v', 0, 'backimage_zoom', { factor: 1 / 1.2 }], ['v', A, 'backimage_zoom', { factor: 1.2 }], ['b', C, 'viewer_border'], ['b', C + A, 'clear_viewer_border'], ['v', C + S, 'link_viewer'], ['r', C, 'read_viewlayers'], ['z', 0, 'render_changed'],
];
/** What a key does here: [operator, settings], or null. */
export function nodeKey(e) {
  const key = (e.code === 'BracketRight' ? ']' : e.code === 'BracketLeft' ? '[' : e.key).toLowerCase();
  const mods = (e.ctrlKey || e.metaKey ? C : 0) + (e.altKey ? A : 0) + (e.shiftKey ? S : 0);
  const hit = KEYS.find(([k, m]) => k === key && m === mods);
  return hit ? hit.slice(2) : null;
}
