// Panels of the Properties editor for the object tools: parents and collections, deltas, light linking, view layers, stereo, vertex groups, shape keys.
import { GEOMETRY_TYPES, getMaterial } from '../core/doc.js';
import { getOp } from '../core/ops.js';
import { defaultMultiview, linkList } from '../core/sceneops.js';
import { worldsOf } from '../core/scenes.js';
import { KEY_INTERPOLATIONS, basisNameOf, keyIndexOf } from '../core/shapekeys.js';
import { groupIndexOf, renameGroup, uniqueGroupName, weightsOfVertex } from '../core/vgroups.js';
import { layerParts, setLayerPart } from '../core/layerparts.js';
import { libraryOf, overriddenKeys } from '../core/libraries.js';
import { activeLayer, collectionTree, findCollection, layerFlag, linkObject, objectCollections, rootCollection, setLayerFlag, unlinkObject } from '../core/viewlayers.js';
import { ANAGLYPHS, DISPLAYS, INTERLACES, defaultCameraStereo } from '../core/views.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { nameOf, t } from './i18n.js';
import { openMenuBelow } from './menus.js';
import { tidyMenu } from './objectmenus.js';
import { button, panel, row, select, textField, toggle } from './widgets.js';

const FILTERS = () => [['sky', t('Environment', '배경')], ['solid', t('Surfaces', '표면')], ['strand', t('Hair', '헤어')], ['volumes', t('Volumes', '볼륨')], ['pencil', t('Grease Pencil', '그리스 펜슬')], ['motionBlur', t('Motion Blur', '모션 블러')]];
const GROUP_TOOLS = ['sort', 'copy', 'copy_to_selected', 'mirror', 'normalize_all', 'normalize', 'smooth', 'levels', 'quantize', 'invert', 'clean', 'limit_total'];

/** `ui`: the editor's ways to bind a field (num, chk, sel, txt, vec, pick, opens). */
export function objectPanels(app, { num, chk, sel, txt, vec, pick, opens }) {
  const changed = (label) => app.changed(label, true);
  const run = (id, props) => () => app.op(id, props);
  const mini = (symbol, title, onClick, testid, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: testid ? { testid } : undefined, onClick: (e) => { e.stopPropagation(); onClick(e); } }, icon(symbol, 12));
  const opMini = (id, props, { icon: symbol, title, testid } = {}) => mini(symbol ?? getOp(id).icon, title ?? nameOf(getOp(id)), run(id, props), testid ?? id.split('.')[1], !app.canRun(id));
  const item = (id, props, label, symbol) => ({ label: label ?? nameOf(getOp(id)), icon: symbol ?? getOp(id).icon, disabled: !app.canRun(id), onClick: run(id, props) });
  const menuButton = (make, testid, title = t('More', '더 보기'), disabled = false) => mini('settings', title, (e) => openMenuBelow(e.currentTarget, tidyMenu(make())), testid, disabled);
  const slots = (testid, list) => h('div', { className: 'slot-list', dataset: { testid } }, list);
  const strip = (...tools) => h('div', { className: 'tool-strip' }, tools);
  const none = () => ['', t('(none)', '(없음)')];
  const nameRow = (item_, label) => row(t('Name', '이름'), textField({ value: item_.name, testid: 'prop-name', onChange: (v) => { item_.name = v.trim() || item_.name; changed(label); } }));

  // ─────────────── object

  /** What an object hangs on, and by what of it. */
  const parentRows = (obj) => {
    const parent = app.doc.objects.find((o) => o.id === obj.parent);
    if (!parent) return [];
    const type = obj.parentType ?? 'OBJECT';
    const kinds = ['OBJECT', ...(parent.type === 'ARMATURE' ? ['BONE', 'BONE_RELATIVE'] : []), ...(parent.type === 'CURVE' ? ['FOLLOW'] : []), ...(['MESH', 'CURVE', 'SURFACE', 'LATTICE'].includes(parent.type) ? ['VERTEX', 'VERTEX_3'] : [])];
    const set = (v) => {
      obj.parentType = v;
      if (v.startsWith('BONE')) obj.parentBone ??= parent.data.bones[0]?.name ?? null;
      if (v.startsWith('VERTEX')) obj.parentVerts = [...(obj.parentVerts ?? []), 0, 1, 2].slice(0, v === 'VERTEX' ? 1 : 3);
      changed('Parent Type');
    };
    return [
      row(t('Parent Type', '부모 방식'), select({ value: type, options: [...new Set([...kinds, type])], testid: 'prop-parentType', onChange: set })),
      type.startsWith('BONE') && parent.type === 'ARMATURE' ? pick(obj, 'parentBone', '', [none(), ...parent.data.bones.map((b) => [b.name, b.name])], t('Bone', '본')) : null,
      ...(type.startsWith('VERTEX') ? (obj.parentVerts ?? []).map((_, i) => num(obj.parentVerts, i, `${t('Vertex', '꼭짓점')} ${i + 1}`, { int: true, min: 0, step: 1, testid: `prop-parentVert-${i}` })) : []),
    ];
  };
  const relationRows = (obj) => [
    ...parentRows(obj),
    ...objectCollections(obj).filter(Boolean).map((id) => row(t('In Collection', '들어 있는 컬렉션'), h('span', { className: 'with-tools' }, h('span', { className: 'name' }, findCollection(app.doc, id)?.name ?? ''), mini('close', t('Remove from this collection', '이 컬렉션에서 빼기'), () => { unlinkObject(obj, id); changed('Collection'); }, `collection-remove-${id}`)))),
    row(t('Link to', '연결할 컬렉션'), select({ value: '', options: [['', '—'], ...app.doc.collections.filter((c) => !objectCollections(obj).includes(c.id)).map((c) => [c.id, c.name])], testid: 'prop-collection-add', onChange: (v) => { if (v) { linkObject(obj, v); changed('Collection'); } } })),
  ];
  /** Where a linked or overridden object comes from, and what can be done about it. */
  const libraryPanel = (obj) => {
    const lib = libraryOf(app.doc, obj);
    if (!lib) return null;
    const over = Boolean(obj.override);
    const changedHere = overriddenKeys(obj);
    return panel('ob-library', over ? t('Library Override', '라이브러리 재정의') : t('Linked', '링크됨'), [
      row(t('Library', '라이브러리'), h('span', { className: 'name', title: lib.path ?? '', dataset: { testid: 'ob-library-name' } }, lib.missing ? `${lib.name} — ${t('missing', '없음')}` : lib.name)),
      row(t('Source Name', '원본 이름'), h('span', { className: 'name' }, obj.libName ?? obj.override?.name ?? '')),
      over ? row(t('Changed Here', '여기서 바꾼 것'), h('span', { className: 'name', dataset: { testid: 'ob-library-changed' } }, changedHere.length ? changedHere.join(', ') : t('nothing yet', '아직 없음'))) : h('div', { className: 'hint' }, t('Its data follow its file and cannot be changed here.', '데이터는 원본 파일을 따르며 여기서 바꿀 수 없습니다.')),
      h('div', { className: 'btn-row' },
        over ? null : button(t('Override', '재정의'), () => app.op('object.make_override_library', { hierarchy: false }), { icon: 'edit', testid: 'ob-library-override' }),
        button(t('Make Local', '로컬로 만들기'), () => app.op('object.make_local', { type: 'SELECT_OBDATA_MATERIAL' }), { icon: 'import', testid: 'ob-library-local' }),
        button(t('Reload', '다시 읽기'), () => app.op('wm.lib_reload', { library: lib.name }), { icon: 'refresh', testid: 'ob-library-reload' })),
    ], { icon: 'link' });
  };
  const deltaPanel = (obj) => {
    const keys = { deltaLocation: [0, 0, 0], deltaRotation: [0, 0, 0], deltaScale: [1, 1, 1] };
    const used = Object.keys(keys).every((k) => obj[k]);
    const some = Object.keys(keys).some((k) => obj[k]);
    return panel('ob-delta', t('Delta Transform', '델타 트랜스폼'), used ? [
      ...vec(obj, 'deltaLocation', t('Location', '위치')), ...vec(obj, 'deltaRotation', t('Rotation', '회전'), { step: 1 }), ...vec(obj, 'deltaScale', t('Scale', '크기'), { step: 0.05 }),
      button(t('Remove Deltas', '델타 지우기'), () => { for (const k of Object.keys(keys)) delete obj[k]; changed('Delta Transform'); }, { icon: 'remove', className: 'block', testid: 'delta-remove' }),
    ] : [
      button(some ? t('Show All Deltas', '델타 모두 보기') : t('Use Deltas', '델타 쓰기'), () => { for (const [k, v] of Object.entries(keys)) obj[k] ??= [...v]; changed('Delta Transform'); }, { icon: 'delta', className: 'block', testid: 'delta-add' }),
      button(t('Transforms to Deltas', '트랜스폼을 델타로'), run('object.transforms_to_deltas'), { icon: 'delta', className: 'block', testid: 'delta-from-transform', disabled: !app.canRun('object.transforms_to_deltas') }),
    ], { closed: !some, icon: 'delta' });
  };
  const visibilityRows = (obj) => [
    chk(obj, 'hideViewport', t('Disable in Viewports', '뷰포트에서 끄기')), obj.type === 'GPENCIL' ? chk(obj, 'inFront', t('In Front', '앞에 보이기')) : null,GEOMETRY_TYPES.has(obj.type) || obj.type === 'VOLUME' ? chk(obj, 'holdout', t('Holdout', '홀드아웃 (구멍)')) : null,
    GEOMETRY_TYPES.has(obj.type) ? pick(obj, 'displayType', 'TEXTURED', [['TEXTURED', t('Textured', '텍스처')], ['SOLID', t('Solid', '솔리드')], ['WIRE', t('Wire', '와이어')], ['BOUNDS', t('Bounds', '경계 상자')]], t('Display As', '표시 방식')) : null,
  ];

  /** Which objects a light, or what glows, shines on, and which stop it. */
  const lightLinkPanel = (obj) => {
    const glows = obj.type === 'LIGHT' || (obj.materials ?? []).some((id) => { const m = getMaterial(app.doc, id); return m && (m.useNodes || m.emission?.some((x) => x > 0)); });
    if (!glows) return null;
    const doc = app.doc;
    const part = (kind, title, make) => {
      const list = linkList(doc, obj, kind);
      const name = (i) => (i.collection ? findCollection(doc, i.collection) : doc.objects.find((o) => o.id === i.object))?.name ?? '?';
      const free = list ? [...doc.collections.filter((c) => c !== rootCollection(doc) && !list.items.some((i) => i.collection === c.id)).map((c) => [`c:${c.id}`, c.name]), ...doc.objects.filter((o) => GEOMETRY_TYPES.has(o.type) && !list.items.some((i) => i.object === o.id)).map((o) => [`o:${o.id}`, o.name])] : [];
      return [
        h('div', { className: 'sub-head' }, h('span', { className: 'name' }, title), opMini(`object.${make}`, undefined, { icon: 'add', testid: `link-new-${kind}` })),
        row(t('List', '목록'), select({ value: list?.id ?? '', options: [['', t('(all objects)', '(모든 오브젝트)')], ...(doc.lightCollections ?? []).map((l) => [l.id, l.name])], testid: `link-${kind}`, onChange: (v) => { obj.lightLinking = { ...obj.lightLinking, [kind]: v || null }; changed('Light Linking'); } })),
        ...(list ? [
          slots(`link-items-${kind}`, list.items.map((i, index) => h('div', { className: 'slot' }, icon(i.collection ? 'collection' : 'object', 12), h('span', { className: 'name' }, name(i)),
            mini(i.state === 'EXCLUDE' ? 'exclude' : 'check', i.state === 'EXCLUDE' ? t('Excluded: click to include', '빠짐: 누르면 넣습니다') : t('Included: click to exclude', '들어 있음: 누르면 뺍니다'), () => { i.state = i.state === 'EXCLUDE' ? 'INCLUDE' : 'EXCLUDE'; changed('Light Linking'); }, `link-state-${kind}-${index}`),
            mini('delete', t('Remove', '제거'), run('object.light_linking_unlink_from_collection', { kind, index }), `link-remove-${kind}-${index}`)))),
          row(t('Add', '추가'), select({ value: '', options: [['', '—'], ...free], testid: `link-add-${kind}`, onChange: (v) => { if (!v) return; list.items.push({ [v[0] === 'c' ? 'collection' : 'object']: v.slice(2), state: 'INCLUDE' }); changed('Light Linking'); } })),
        ] : []),
      ];
    };
    return panel('ob-light-link', t('Light Linking', '라이트 링킹'), [
      h('div', { className: 'note-line' }, t('For path traced renders.', '경로 추적 렌더에 적용됩니다.')),
      ...part('receivers', t('Shines On', '빛을 받는 것'), 'light_linking_receiver_collection_new'), ...part('blockers', t('Blocked By', '빛을 막는 것'), 'light_linking_blocker_collection_new'),
    ], { closed: !linkList(doc, obj, 'receivers') && !linkList(doc, obj, 'blockers'), icon: 'light-link' });
  };

  // ─────────────── view layers, stereo, world

  const FLAGS = () => [['exclude', 'exclude', t('Exclude from this view layer', '이 뷰 레이어에서 제외')], ['holdout', 'holdout', t('Holdout', '홀드아웃 (구멍)')], ['indirectOnly', 'indirect', t('Indirect Only', '간접 전용')]];
  /** The view layers of the scene, and what is special about the active one. */
  const layerPanels = () => {
    const { doc } = app;
    const layer = activeLayer(doc);
    const root = rootCollection(doc);
    const inside = [...collectionTree(doc, root.id)].map((id) => findCollection(doc, id)).filter((c) => c && c !== root);
    const add = [['NEW', t('New', '새로'), 'new'], ['COPY', t('Copy Settings', '설정 복사'), 'copy'], ['EMPTY', t('Blank (every collection left out)', '빈 레이어 (모든 컬렉션 제외)'), 'exclude']];
    return [
      panel('vl-layers', t('View Layers', '뷰 레이어'), [
        slots('view-layers', doc.viewLayers.map((l) => h('div', { className: `slot${l === layer ? ' on' : ''}`, dataset: { testid: `view-layer-${l.name}` }, onClick: run('scene.view_layer_set', { layer: l.id }) }, icon('view-layer', 12), h('span', { className: 'name' }, l.name),
          mini(l.use === false ? 'eye-off' : 'camera-render', t('Use for rendering', '렌더에 사용'), () => { l.use = l.use === false; changed('Use View Layer'); }, `view-layer-use-${l.name}`)))),
        strip(mini('add', t('Add View Layer', '뷰 레이어 추가'), (e) => openMenuBelow(e.currentTarget, add.map(([type, label, symbol]) => ({ ...item('scene.view_layer_add', { type }, label, symbol), testid: `view-layer-add-${type}` }))), 'view-layer-add'), opMini('scene.view_layer_remove', undefined, { testid: 'view-layer-remove' })),
        nameRow(layer, 'View Layer'),
        row(t('Render', '렌더'), select({ value: doc.render.singleLayer ? '1' : '', options: [['', t('All Layers', '모든 레이어')], ['1', t('Active Layer Only', '활성 레이어만')]], testid: 'prop-singleLayer', onChange: (v) => { doc.render.singleLayer = v === '1'; changed('Render Single Layer'); } })),
        num(layer, 'samples', t('Samples (0: scene)', '샘플 (0: 장면대로)'), { int: true, min: 0, step: 1, def: 0, testid: 'prop-layer-samples' }),
        pick(layer, 'materialOverride', '', [none(), ...doc.materials.map((m) => [m.id, m.name])], t('Material Override', '재질 바꾸기')),
        pick(layer, 'worldOverride', '', [none(), ...worldsOf(doc).map((w) => [w.id, w.name])], t('World Override', '월드 바꾸기')),
      ], { icon: 'view-layer' }),
      panel('vl-filter', t('Filter', '그릴 것'), FILTERS().map(([part, label]) => toggle({ value: layerParts(doc, layer)[part], label, testid: `layer-part-${part}`, onChange: (v) => { setLayerPart(layer, part, v); changed(label); } })), { closed: !layer.without, icon: 'filter' }),
      inside.length ? panel('vl-collections', t('Collections', '컬렉션'), slots('layer-collections', inside.map((c) => h('div', { className: 'slot' }, icon('collection', 12), h('span', { className: 'name', title: c.name }, c.name), FLAGS().map(([flag, symbol, title]) => {
        const on = layerFlag(layer, c.id, flag);
        const b = mini(symbol, title, () => { setLayerFlag(doc, c.id, flag, !on); changed(title); }, `layer-${flag}-${c.name}`);
        b.classList.toggle('dim', !on);
        return b;
      })))), { closed: true, icon: 'collection' }) : null,
    ];
  };
  const stereoPanel = () => {
    const r = app.doc.render;
    const m = r.multiview;
    const title = t('Stereoscopy', '스테레오스코피');
    if (!m?.enabled) return panel('o-stereo', title, [button(t('Use Stereoscopy and Views', '스테레오와 여러 뷰 쓰기'), () => { (r.multiview ??= defaultMultiview()).enabled = true; changed('Stereoscopy'); }, { icon: 'stereo', className: 'block', testid: 'stereo-on' })], { closed: true, icon: 'stereo' });
    const s = m.stereo;
    const stereo = m.format === 'STEREO_3D';
    const view = m.views[m.active];
    return panel('o-stereo', title, [
      opens(m, 'enabled', t('Stereoscopy and Views', '스테레오와 여러 뷰')),
      sel(m, 'format', [['STEREO_3D', t('Stereo 3D (one camera)', '스테레오 3D (카메라 하나)')], ['MULTIVIEW', t('Multi-View (a camera each)', '멀티뷰 (뷰마다 카메라)')]], t('Views', '뷰')),
      slots('render-views', (stereo ? m.views.slice(0, 2) : m.views).map((v, i) => h('div', { className: `slot${i === m.active ? ' on' : ''}`, onClick: () => { m.active = i; app.invalidate(); } }, icon('camera', 12), h('span', { className: 'name' }, v.name), mini(v.use === false ? 'eye-off' : 'eye', t('Use', '사용'), () => { v.use = v.use === false; changed('Render View'); }, `render-view-use-${v.name}`)))),
      ...(stereo ? [
        sel(m, 'output', [['STEREO_3D', t('One picture', '한 장으로')], ['INDIVIDUAL', t('One file for each eye', '눈마다 파일 하나')]], t('Save As', '저장 방식')),
        sel(s, 'display', DISPLAYS, t('Picture', '그림')),
        s.display === 'ANAGLYPH' ? sel(s, 'anaglyph', ANAGLYPHS, t('Glasses', '안경')) : null,
        s.display === 'INTERLACE' ? [sel(s, 'interlace', INTERLACES, t('Pattern', '무늬')), chk(s, 'swap', t('Swap Left and Right', '좌우 바꾸기'))] : null,
        s.display === 'SIDEBYSIDE' ? chk(s, 'crosseyed', t('Cross-Eyed', '교차 보기')) : null,
        s.display === 'SIDEBYSIDE' || s.display === 'TOPBOTTOM' ? chk(s, 'squeezed', t('Squeezed into One Frame', '한 화면에 눌러 담기')) : null,
        s.display === 'TIMESEQUENTIAL' ? h('div', { className: 'note-line' }, t('The Image Editor and a film show the eyes in turn; a still is saved as two files.', '이미지 에디터와 영상은 두 눈을 번갈아 보이고, 정지 그림은 파일 두 개로 저장됩니다.')) : null,
      ] : [
        view ? [nameRow(view, 'Render View'), txt(view, 'suffix', t('Camera Name Ends With', '카메라 이름 끝'))] : null,
        strip(opMini('scene.render_view_add', undefined, { testid: 'render-view-add' }), mini('remove', t('Remove Render View', '렌더 뷰 제거'), run('scene.render_view_remove'), 'render-view-remove', m.active < 2 || !app.canRun('scene.render_view_remove'))),
      ]),
    ], { icon: 'stereo' });
  };
  const cameraStereoPanel = (d) => {
    if (!app.doc.render.multiview?.enabled) return null;
    const s = (d.stereo = { ...defaultCameraStereo(), ...d.stereo });
    const round = d.kind === 'PANO' && s.spherical;
    return panel('d-stereo', t('Stereoscopy', '스테레오스코피'), [
      sel(s, 'mode', [['OFFAXIS', t('Off-Axis', '비축')], ['PARALLEL', t('Parallel', '평행')], ['TOE', t('Toe-In', '안쪽으로 돌리기')]], t('Mode', '방식')),
      num(s, 'distance', t('Between the Eyes', '두 눈 사이'), { step: 0.005, min: 0, suffix: ' m', testid: 'stereo-distance' }),
      s.mode === 'PARALLEL' ? null : num(s, 'plane', t('Convergence Plane', '수렴 거리'), { step: 0.1, min: 1e-5, suffix: ' m', testid: 'stereo-plane' }),
      d.kind === 'PANO' ? chk(s, 'spherical', t('Spherical Stereo', '구면 스테레오')) : null,
      round ? [chk(s, 'poleMerge', t('Pole Merge', '극점 합치기')), s.poleMerge ? [num(s, 'poleFrom', t('From', '시작'), { step: 1, min: 0, max: 90, suffix: '°' }), num(s, 'poleTo', t('To', '끝'), { step: 1, min: 0, max: 90, suffix: '°' })] : null]
        : sel(s, 'pivot', [['LEFT', t('Left', '왼쪽')], ['RIGHT', t('Right', '오른쪽')], ['CENTER', t('Center', '가운데')]], t('Pivot', '기준 눈')),
    ], { icon: 'stereo' });
  };
  const worldRows = () => [
    row(t('World', '월드'), select({ value: app.doc.world.id ?? '', options: worldsOf(app.doc).map((w) => [w.id, w.name]), testid: 'world-pick', onChange: (v) => app.op('world.set', { world: v }) })),
    nameRow(app.doc.world, 'World'),
    strip(opMini('world.new', undefined, { testid: 'world-new' }), opMini('world.delete', undefined, { testid: 'world-delete' }), opMini('world.convert_volume_to_mesh', undefined, { icon: 'mesh' })),
  ];

  // ─────────────── vertex groups and shape keys

  const groupPanel = (obj) => {
    const d = obj.data;
    const groups = d.vgroups ?? [];
    const at = groupIndexOf(d);
    const menu = () => [
      ...GROUP_TOOLS.map((n) => item(`object.vertex_group_${n}`)), item('object.vertex_group_sort', { sort_type: 'BONE_HIERARCHY' }, t('Sort by Bone Hierarchy', '본 계층으로 정렬')), null,
      ...[['LOCK', 'ALL', t('Lock All', '모두 잠그기')], ['UNLOCK', 'ALL', t('Unlock All', '모두 풀기')], ['INVERT', 'ALL', t('Invert Locks', '잠금 뒤집기')], ['LOCK', 'SELECTED', t('Lock Active Only', '활성만 잠그기')], ['LOCK', 'UNSELECTED', t('Lock Others', '나머지 잠그기')]].map(([action, mask, label]) => item('object.vertex_group_lock', { action, mask }, label, action === 'UNLOCK' ? 'unlock' : 'lock')), null,
      item('object.vertex_group_remove', { all_unlocked: true }, t('Delete All Unlocked Groups', '잠기지 않은 그룹 모두 삭제')), item('object.vertex_group_remove', { all: true }, t('Delete All Groups', '모든 그룹 삭제')),
    ];
    const group = groups[at];
    const rename = (v) => { const name = v.trim(); if (!name || name === group.name) return; const free = uniqueGroupName(d, name); renameGroup(obj, group.name, free); group.name = free; changed('Vertex Group'); };
    return panel('d-groups', t('Vertex Groups', '꼭짓점 그룹'), [
      slots('vertex-groups', groups.map((g, i) => h('div', { className: `slot${i === at ? ' on' : ''}`, dataset: { testid: `vgroup-${g.name}` }, onClick: run('object.vertex_group_set_active', { group: g.name }) }, h('span', { className: 'name' }, g.name), h('small', null, Object.keys(g.w).length),
        mini(g.lock ? 'lock' : 'unlock', t('Lock', '잠금'), () => { g.lock = !g.lock; changed('Lock Vertex Group'); }, `vgroup-lock-${i}`)))),
      strip(opMini('object.vertex_group_add', undefined, { icon: 'add', testid: 'add-vgroup', title: t('Add Group', '그룹 추가') }), opMini('object.vertex_group_remove', undefined, { testid: 'vgroup-remove' }), opMini('object.vertex_group_move', { direction: 'UP' }, { icon: 'up', title: t('Move up', '위로') }), opMini('object.vertex_group_move', { direction: 'DOWN' }, { icon: 'down', title: t('Move down', '아래로') }),
        menuButton(menu, 'vgroup-tools', t('Vertex Group Tools', '꼭짓점 그룹 도구'), !groups.length)),
      group ? row(t('Name', '이름'), textField({ value: group.name, testid: 'vgroup-name', onChange: rename })) : null,
      app.doc.mode === 'EDIT' && group ? h('div', { className: 'btn-row even' }, button(t('Assign', '지정'), run('object.vertex_group_assign', { group: at }), { icon: 'check', testid: 'vgroup-assign' }), button(t('Remove', '빼기'), run('object.vertex_group_remove_from'), { icon: 'remove' }), button(t('Select', '선택'), run('object.vertex_group_select'), { icon: 'select' }), button(t('Deselect', '선택 해제'), run('object.vertex_group_deselect'), { icon: 'exclude' })) : null,
    ], { closed: !groups.length, icon: 'mod-weight' });
  };
  /** The groups the last selected vertex is in, in Edit Mode. */
  const vertexPanel = (obj) => {
    const v = obj.data.selV?.at(-1);
    const list = app.doc.mode === 'EDIT' && v != null ? weightsOfVertex(obj.data, v) : [];
    if (!list.length) return null;
    const tool = (name, index, symbol) => opMini(`object.vertex_weight_${name}`, { weight_group: index }, { icon: symbol, testid: `weight-${name}-${index}` });
    return panel('d-vertex-weights', t('Vertex Weights', '꼭짓점 가중치'), [
      slots('vertex-weights', list.map(({ group, index, weight }) => h('div', { className: 'slot' }, h('span', { className: 'name' }, group.name), h('small', null, Number(weight).toFixed(3)), tool('set_active', index, 'check'), tool('paste', index, 'paste'), tool('delete', index, 'delete')))),
      h('div', { className: 'btn-row' }, button(t('Normalize', '정규화'), run('object.vertex_weight_normalize_active_vertex'), { icon: 'mod-weight' }), button(t('Copy', '복사'), run('object.vertex_weight_copy'), { icon: 'copy', title: t('Copy to the other selected vertices', '선택한 다른 꼭짓점에 복사') })),
    ], { icon: 'mod-weight' });
  };
  const keyPanel = (obj) => {
    const d = obj.data;
    const keys = d.shapeKeys ?? [];
    const at = keyIndexOf(d);
    const key = keys[at - 1];
    const relative = d.keysRelative !== false;
    const menu = () => [
      item('object.shape_key_copy'), item('object.shape_key_mirror'), item('object.shape_key_mirror', { use_topology: true }, t('Mirror Shape Key (Topology)', '셰이프 키 대칭 (토폴로지)')), item('object.join_shapes'), item('object.shape_key_transfer'), item('object.update_shapes'), null,
      item('object.shape_key_move', { type: 'TOP' }, t('Move to Top', '맨 위로'), 'first'), item('object.shape_key_move', { type: 'BOTTOM' }, t('Move to Bottom', '맨 아래로'), 'last'), null,
      item('object.shape_key_lock', { action: 'LOCK' }, t('Lock All', '모두 잠그기')), item('object.shape_key_lock', { action: 'UNLOCK' }, t('Unlock All', '모두 풀기'), 'unlock'), null,
      item('object.shape_key_remove', { all: true }, t('Delete All Shape Keys', '셰이프 키 모두 삭제')), item('object.shape_key_remove', { all: true, apply_mix: true }, t('Apply All Shape Keys', '셰이프 키 모두 적용'), 'check'),
    ];
    const line = (name, i) => {
      const k = keys[i - 1];
      return h('div', { className: `slot${i === at ? ' on' : ''}`, dataset: { testid: `key-${name}` }, onClick: () => { d.activeKey = i; changed('Active Shape Key'); } }, h('span', { className: 'name' }, name), ...(k ? [
        h('small', null, relative ? Number(k.value).toFixed(3) : Number(k.frame ?? i * 10).toFixed(1)),
        mini(k.mute ? 'eye-off' : 'eye', t('Mute', '끄기'), () => { k.mute = !k.mute; changed('Mute Shape Key'); }, `key-mute-${i}`), mini(k.lock ? 'lock' : 'unlock', t('Lock', '잠금'), () => { k.lock = !k.lock; changed('Lock Shape Key'); }, `key-lock-${i}`)] : []));
    };
    return panel('d-shape', t('Shape Keys', '셰이프 키'), [
      keys.length ? slots('shape-keys', [basisNameOf(d), ...keys.map((k) => k.name)].map(line)) : null,
      strip(opMini('object.shape_key_add', undefined, { icon: 'add', testid: 'add-shapekey', title: t('Add Shape Key', '셰이프 키 추가') }), opMini('object.shape_key_remove', undefined, { testid: 'shapekey-remove' }), opMini('object.shape_key_move', { type: 'UP' }, { icon: 'up', title: t('Move up', '위로') }), opMini('object.shape_key_move', { type: 'DOWN' }, { icon: 'down', title: t('Move down', '아래로') }),
        menuButton(menu, 'shapekey-tools', t('Shape Key Tools', '셰이프 키 도구'), !keys.length)),
      ...(keys.length ? [
        row(t('Mixing', '섞는 방식'), select({ value: relative ? '1' : '', options: [['1', t('Relative', '상대')], ['', t('In Turn (absolute)', '차례대로 (절대)')]], testid: 'prop-keysRelative', onChange: (v) => { d.keysRelative = v === '1'; changed('Relative'); } })),
        chk(d, 'soloKey', t('Show Only the Active Key', '활성 키만 보기')),
      ] : []),
      ...(relative && key ? [
        num(key, 'value', key.name, { step: 0.05, min: key.min ?? 0, max: key.max ?? 1, testid: `shape-${key.name}` }), nameRow(key, 'Shape Key'),
        num(key, 'min', t('Range Min', '범위 최소'), { step: 0.1, min: -10, max: 10, def: 0 }), num(key, 'max', t('Range Max', '범위 최대'), { step: 0.1, min: -10, max: 10, def: 1 }),
        pick(key, 'group', '', [none(), ...(d.vgroups ?? []).map((g) => [g.name, g.name])], t('Vertex Group', '꼭짓점 그룹')), pick(key, 'relative', '', [['', basisNameOf(d)], ...keys.filter((k) => k !== key).map((k) => [k.name, k.name])], t('Relative To', '기준')),
        button(t('Clear Values', '값 지우기'), run('object.shape_key_clear'), { icon: 'reset', className: 'block', testid: 'shapekey-clear' }),
      ] : []),
      ...(keys.length && !relative ? [num(d, 'keyTime', t('Evaluation Time', '평가 시간'), { step: 1, def: 0 }), key ? pick(key, 'interpolation', 'KEY_LINEAR', KEY_INTERPOLATIONS, t('Interpolation', '보간')) : null, button(t('Re-Time Shape Keys', '셰이프 키 시간 다시 매기기'), run('object.shape_key_retime'), { icon: 'clock', className: 'block' })] : []),
      chk(obj, 'addRestPosition', t('Add Rest Position Attribute', '쉬는 위치 속성 더하기')),
    ], { closed: !keys.length, icon: 'shape-key' });
  };

  // ─────────────── modifiers, constraints, materials

  const modifierMenu = (obj, mod, index) => menuButton(() => [
    item('object.modifier_copy', { modifier: mod.name }, t('Duplicate', '복제')), item('object.modifier_copy_to_selected', { modifier: mod.name }, t('Copy to Selected', '선택한 것에 복사')), null,
    ...(obj.type === 'MESH' ? [item('object.modifier_apply_as_shapekey', { modifier: mod.name }, t('Apply as Shape Key', '셰이프 키로 적용')), item('object.modifier_apply_as_shapekey', { modifier: mod.name, keep_modifier: true }, t('Save as Shape Key', '셰이프 키로 저장')), null] : []),
    { ...item('object.modifier_move_to_index', { modifier: mod.name, index: 0 }, t('Move to First', '맨 앞으로'), 'first'), ...(index ? {} : { disabled: true }) }, { ...item('object.modifier_move_to_index', { modifier: mod.name, index: obj.modifiers.length - 1 }, t('Move to Last', '맨 뒤로'), 'last'), ...(index < obj.modifiers.length - 1 ? {} : { disabled: true }) },
    ...(mod.type === 'DATA_TRANSFER' ? [null, item('object.datalayout_transfer', { modifier: mod.name }, t('Generate Data Layers', '데이터 층 만들기'))] : []),
    ...(mod.type === 'NODES' ? [null, item('object.geometry_nodes_move_to_nodes')] : []),
    ...(mod.type === 'HOOK' ? [null, ...['hook_assign', 'hook_select', 'hook_recenter'].map((n) => item(`object.${n}`, { modifier: mod.name }))] : []),
  ], `mod-menu-${index}`);
  const OF_KIND = { LIMIT_DISTANCE: ['limitdistance_reset'], STRETCH_TO: ['stretchto_reset'], FOLLOW_PATH: ['followpath_path_animate'], ARMATURE: ['add_target', 'normalize_target_weights'], OBJECT_SOLVER: ['objectsolver_set_inverse', 'objectsolver_clear_inverse'] };
  const constraintMenu = (c, index, count) => menuButton(() => [
    item('constraint.copy', { index }, t('Duplicate', '복제')), item('constraint.copy_to_selected', { index }, t('Copy to Selected', '선택한 것에 복사')), item('constraint.apply', { index }, t('Apply', '적용')), item('constraint.disable_keep_transform', { index }), null,
    { ...item('constraint.move_up', { index }, t('Move Up', '위로')), disabled: !index }, { ...item('constraint.move_down', { index }, t('Move Down', '아래로')), disabled: index === count - 1 }, null,
    ...(OF_KIND[c.type] ?? []).map((n) => item(`constraint.${n}`, { index })),
  ], `con-menu-${index}`);
  const materialTools = (slot) => {
    const one = (id, props, symbol, title, testid) => mini(symbol, title, () => { app.ctx.activeSlot = slot; app.op(id, props); }, testid, !app.canRun(id));
    return strip(one('object.material_slot_move', { direction: 'UP' }, 'up', t('Move up', '위로'), 'slot-up'), one('object.material_slot_move', { direction: 'DOWN' }, 'down', t('Move down', '아래로'), 'slot-down'),
      ...(app.doc.mode === 'EDIT' ? [one('object.material_slot_select', undefined, 'select', t('Select faces of this slot', '이 슬롯의 면 선택'), 'slot-select'), one('object.material_slot_deselect', undefined, 'exclude', t('Deselect faces of this slot', '이 슬롯의 면 선택 해제'), 'slot-deselect')] : []),
      menuButton(() => { app.ctx.activeSlot = slot; return [item('object.material_slot_copy'), item('material.copy'), item('material.paste'), null, item('object.material_slot_remove_unused'), item('object.material_slot_remove_all')]; }, 'slot-tools', t('Material Tools', '재질 도구')));
  };
  /** The files laid over a cache file, the topmost last. */
  const cacheLayers = (id) => {
    const cache = (app.doc.caches ?? []).find((c) => c.id === id);
    if (!cache) return [];
    const at = cache.activeLayer ?? 0;
    const tool = (name, props, symbol, title) => opMini(`cachefile.${name}`, { cache: cache.id, ...props }, { icon: symbol, title, testid: `cache-${name}${props?.direction ?? ''}` });
    return [
      h('div', { className: 'sub-head' }, h('span', { className: 'name' }, t('Layers over It', '덮어쓰는 레이어'))),
      ...(cache.layers?.length ? [slots('cache-layers', cache.layers.map((l, i) => h('div', { className: `slot${i === at ? ' on' : ''}`, onClick: () => { cache.activeLayer = i; app.invalidate(); } }, icon('file', 12), h('span', { className: 'name' }, l.name), mini(l.hide ? 'eye-off' : 'eye', t('Use', '사용'), () => { l.hide = !l.hide; changed('Cache Layer'); }))))] : []),
      strip(tool('layer_add', undefined, 'add'), tool('layer_remove', undefined, 'remove'), tool('layer_move', { direction: 'UP' }, 'up', t('Move up', '위로')), tool('layer_move', { direction: 'DOWN' }, 'down', t('Move down', '아래로')), tool('reload', undefined, 'refresh')),
    ];
  };

  // ─────────────── speakers and empties

  const speakerPanels = (d) => {
    const sounds = (app.doc.clips ?? []).filter((c) => c.kind === 'SOUND');
    const share = (key, label) => num(d, key, label, { step: 0.05, min: 0, max: 1 });
    return [
      panel('d-speaker', t('Sound', '소리'), [
        pick(d, 'sound', '', [none(), ...sounds.map((c) => [c.id, c.name])], t('Sound', '소리')), button(t('Open Sound...', '소리 열기...'), () => app.openSpeakerSound(d), { icon: 'open', className: 'block', testid: 'speaker-open' }),
        chk(d, 'muted', t('Mute', '음소거')), share('volume', t('Volume', '음량')), num(d, 'pitch', t('Pitch', '높낮이'), { step: 0.05, min: 0.1, max: 10 }), num(d, 'start', t('Start Frame', '시작 프레임'), { int: true, step: 1, def: 1 }), chk(d, 'loop', t('Repeat', '되풀이')),
      ], { icon: 'speaker' }),
      panel('d-speaker-distance', t('Distance', '거리'), [share('volumeMin', t('Volume Min', '최소 음량')), share('volumeMax', t('Volume Max', '최대 음량')), num(d, 'attenuation', t('Attenuation', '감쇠'), { step: 0.1, min: 0 }), num(d, 'distanceMax', t('Max Distance', '최대 거리'), { step: 1, min: 0 }), num(d, 'distanceReference', t('Reference Distance', '기준 거리'), { step: 0.1, min: 0 })]),
      panel('d-speaker-cone', t('Cone', '원뿔'), [num(d, 'coneAngleOuter', t('Angle Outer', '바깥 각도'), { step: 5, min: 0, max: 360, suffix: '°' }), num(d, 'coneAngleInner', t('Angle Inner', '안쪽 각도'), { step: 5, min: 0, max: 360, suffix: '°' }), share('coneVolumeOuter', t('Volume Outer', '바깥 음량'))]),
    ];
  };
  const emptyPanels = (d) => [panel('d-empty', t('Empty', '엠프티'), [
    sel(d, 'display', ['PLAIN_AXES', 'ARROWS', 'SINGLE_ARROW', 'CUBE', 'SPHERE', 'CIRCLE', 'CONE', 'IMAGE'], t('Display', '표시')), num(d, 'size', t('Size', '크기'), { step: 0.1, min: 0 }),
    ...(d.display === 'IMAGE' ? [
      pick(d, 'image', '', [none(), ...app.doc.images.map((i) => [i.id, i.name])], t('Image', '이미지')),
      ...(d.offset ? [num(d.offset, 0, t('Offset X', '옮김 X'), { step: 0.05, testid: 'empty-offset-x' }), num(d.offset, 1, t('Offset Y', '옮김 Y'), { step: 0.05, testid: 'empty-offset-y' })] : []),
      num(d, 'opacity', t('Opacity', '불투명도'), { step: 0.05, min: 0, max: 1, def: 1 }), pick(d, 'depth', 'DEFAULT', ['DEFAULT', 'FRONT', 'BACK'], t('Depth', '깊이')), pick(d, 'side', 'DOUBLE_SIDED', ['DOUBLE_SIDED', 'FRONT', 'BACK'], t('Side', '보이는 면')),
      pick(d, 'inOrtho', true, [[true, t('Shown', '보임')], ['', t('Hidden', '숨김')]], t('Orthographic Views', '직교 보기'), (v) => { d.inOrtho = Boolean(v); }), pick(d, 'inPersp', true, [[true, t('Shown', '보임')], ['', t('Hidden', '숨김')]], t('Perspective Views', '원근 보기'), (v) => { d.inPersp = Boolean(v); }),
      chk(d, 'alongAxis', t('Only Axis Aligned', '축을 따라 볼 때만')),
    ] : []),
    ...(d.instanceCollection !== undefined ? [
      pick(d, 'instanceCollection', '', [none(), ...app.doc.collections.map((c) => [c.id, c.name])], t('Instance Collection', '인스턴스 컬렉션')),
      ...(d.instanceCollection ? [strip(...[['from_cursor', 'tool-cursor'], ['from_object', 'object'], ['to_cursor', 'tool-move']].map(([n, symbol]) => opMini(`object.instance_offset_${n}`, { collection: d.instanceCollection }, { icon: symbol })))] : []),
    ] : []),
  ], { icon: 'empty' })];

  return { libraryPanel, relationRows, deltaPanel, visibilityRows, lightLinkPanel, layerPanels, stereoPanel, cameraStereoPanel, worldRows, groupPanel, vertexPanel, keyPanel, modifierMenu, constraintMenu, materialTools, cacheLayers, speakerPanels, emptyPanels };
}
