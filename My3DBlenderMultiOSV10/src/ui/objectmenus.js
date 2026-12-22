// Menus of the object tools in the 3D view: selection, parents, links, quick effects, light linking, hooks and vertex groups.
import { activeObject } from '../core/doc.js';
import { parentTypesOf } from '../core/objectops.js';
import { getOp } from '../core/ops.js';
import { numberedCollections } from '../core/sceneops.js';
import { groupIndexOf } from '../core/vgroups.js';
import { findCollection, objectCollections } from '../core/viewlayers.js';
import { enumName, t } from './i18n.js';

const optionsOf = (id, name) => getOp(id).props.find((p) => p.name === name).options;
export const tidyMenu = (items) => { const list = items.filter((x) => x !== undefined); return list.filter((x, i) => x || (i && list[i - 1] && list.slice(i + 1).some(Boolean))); };

/** `opItem(id, props, label, { icon })` makes a row that runs an operator. */
export function objectMenus(app, opItem) {
  const own = () => activeObject(app.doc);
  /** A row for each value of one setting. */
  const each = (id, name, { values = optionsOf(id, name), more = {}, icon } = {}) => values.map((v) => ({ ...opItem(id, { ...more, [name]: v }, enumName(v), icon ? { icon } : {}), shortcut: undefined, testid: `${id.split('.')[1]}-${v}` }));
  const sub = (en, ko, icon, items, testid) => ({ label: t(en, ko), icon, items: tidyMenu(items), testid });
  const plain = (id, icon, props, label) => opItem(id, props, label, icon ? { icon } : {});
  const perCollection = (id, list = app.doc.collections) => list.map((c) => ({ ...plain(id, 'collection', { collection: c.id }, c.name), shortcut: undefined }));
  const ownCollections = () => objectCollections(own() ?? {}).map((id) => findCollection(app.doc, id)).filter(Boolean);

  const grouped = () => each('object.select_grouped', 'type', { icon: 'select' });
  const linked = () => each('object.select_linked', 'type', { icon: 'link' });
  const selectItems = () => [
    null,
    sub('All by Type', '종류로 모두 선택', 'object', each('object.select_by_type', 'type', { icon: 'object' }), 'select-by-type'),
    plain('object.select_camera', 'camera'), plain('object.select_mirror', 'mod-mirror'), plain('object.select_random', 'random'), plain('object.select_pattern', 'search'),
    null,
    plain('object.select_more', 'add'), plain('object.select_less', 'remove'),
    sub('Hierarchy', '계층', 'parent', [
      { ...plain('object.select_hierarchy', 'up', { direction: 'PARENT' }, t('Parent', '부모')), shortcut: '[' }, { ...plain('object.select_hierarchy', 'down', { direction: 'CHILD' }, t('Child', '자식')), shortcut: ']' }, null,
      { ...plain('object.select_hierarchy', 'up', { direction: 'PARENT', extend: true }, t('Extend Parent', '부모 더하기')), shortcut: 'Shift+[' }, { ...plain('object.select_hierarchy', 'down', { direction: 'CHILD', extend: true }, t('Extend Child', '자식 더하기')), shortcut: 'Shift+]' },
    ], 'select-hierarchy'),
    null,
    { ...sub('Select Grouped', '같은 무리 선택', 'select', grouped(), 'select-grouped'), shortcut: 'Shift+G' }, { ...sub('Select Linked', '연결된 것 선택', 'link', linked(), 'select-linked'), shortcut: 'Shift+L' },
    sub('Same Collection', '같은 컬렉션', 'collection', perCollection('object.select_same_collection', ownCollections()), 'select-same-collection'),
  ];

  const parentItems = () => tidyMenu([
    ...parentTypesOf(own()).map((type) => ({ ...plain('object.parent_set', 'parent', { type }, enumName(type)), shortcut: undefined, testid: `parent-${type}` })), null,
    { ...plain('object.parent_set', 'parent', { type: 'OBJECT', keep_transform: true }, t('Object (Keep Transform)', '오브젝트 (트랜스폼 유지)')), shortcut: undefined },
    plain('object.parent_no_inverse_set', 'parent', undefined, t('Object (Without Inverse)', '오브젝트 (역행렬 없이)')),
    plain('object.parent_no_inverse_set', 'parent', { keep_transform: true }, t('Object (Keep Transform Without Inverse)', '오브젝트 (트랜스폼 유지, 역행렬 없이)')),
  ]);
  const unparentItems = () => each('object.parent_clear', 'type', { icon: 'parent-off' });
  const trackItems = () => [...each('object.track_set', 'type', { icon: 'track' }), null, ...each('object.track_clear', 'type', { icon: 'parent-off' })];
  const linkDataItems = () => tidyMenu([
    sub('Link Objects to Scene', '장면에 오브젝트 연결', 'scene', (app.doc.scenes ?? []).filter((s) => s.id !== app.doc.activeScene).map((s) => plain('object.make_links_scene', 'scene', { scene: s.id }, s.name)), 'link-to-scene'), null,
    ...each('object.make_links_data', 'type', { icon: 'link' }), null,
    opItem('object.join_uvs'), opItem('object.data_transfer'), opItem('object.datalayout_transfer'),
  ]);
  const single = (en, ko, props) => plain('object.make_single_user', 'unlink', { type: 'SELECTED_OBJECTS', object: false, obdata: false, material: false, animation: false, obdata_animation: false, ...props }, t(en, ko));
  const relationItems = () => [
    sub('Make Single User', '단일 사용자로', 'unlink', [
      single('Object', '오브젝트', { object: true }), single('Object & Data', '오브젝트와 데이터', { object: true, obdata: true }), single('Object & Data & Materials', '오브젝트·데이터·재질', { object: true, obdata: true, material: true }),
      single('Materials', '재질', { material: true }), single('Object Animation', '오브젝트 애니메이션', { animation: true }), single('Object Data Animation', '오브젝트 데이터 애니메이션', { obdata_animation: true }),
    ], 'single-user'),
    opItem('object.unlink_data'), null,
    // What comes from another file.
    sub('Make Local', '로컬로 만들기', 'import', [
      plain('object.make_local', 'object', { type: 'SELECT_OBJECT' }, t('Selected Objects', '선택한 오브젝트')), plain('object.make_local', 'material', { type: 'SELECT_OBDATA_MATERIAL' }, t('Selected Objects, Data and Materials', '선택한 오브젝트·데이터·재질')),
      plain('object.make_local', 'link', { type: 'ALL' }, t('All', '모두')),
    ], 'make-local'),
    opItem('object.make_override_library'),
  ];
  const collectionItems = () => tidyMenu([
    opItem('collection.create'), plain('object.collection_add', 'add'), null,
    { ...sub('Move to', '이동', 'collection', perCollection('collection.move_objects'), 'move-to-collection'), shortcut: 'M' }, { ...sub('Link to', '연결', 'link', perCollection('object.collection_link'), 'link-to-collection'), shortcut: 'Shift+M' },
    sub('Remove from', '빼기', 'remove', perCollection('object.collection_remove', ownCollections()), 'remove-from-collection'), null,
    opItem('collection.objects_remove_all'), opItem('collection.objects_add_active'), opItem('collection.objects_remove_active'),
  ]);
  const constraintItems = () => [{ ...sub('Add Constraint (with Targets)', '목표와 함께 추가', 'constraint', each('object.constraint_add_with_targets', 'type', { icon: 'constraint' }), 'constraint-with-targets'), shortcut: 'Ctrl+Shift+C' }, opItem('object.constraints_copy'), opItem('object.constraints_clear')];
  const modifierItems = () => [
    sub('Subdivision Set', '서브디비전 설정', 'mod-subsurf', [0, 1, 2, 3, 4, 5].map((level) => ({ ...opItem('object.subdivision_set', { level }, t(`Level ${level}`, `레벨 ${level}`)), shortcut: `Ctrl+${level}` })), 'subdivision-set'),
    opItem('object.modifiers_copy_to_selected'), opItem('object.modifiers_clear'),
  ];
  const quickItems = () => ['quick_fur', 'quick_explode', 'quick_smoke', 'quick_liquid'].map((n) => opItem(`object.${n}`));
  const lightLinkItems = () => [['receivers', 'light_linking_receiver_collection_new', t('Include Receivers', '받는 것에 넣기'), t('Exclude Receivers', '받는 것에서 빼기')], ['blockers', 'light_linking_blocker_collection_new', t('Include Blockers', '막는 것에 넣기'), t('Exclude Blockers', '막는 것에서 빼기')]]
    .flatMap(([kind, make, take, leave], i) => [...(i ? [null] : []), opItem(`object.${make}`), plain(`object.light_linking_${kind}_link`, 'link', { link_state: 'INCLUDE' }, take), plain(`object.light_linking_${kind}_link`, 'exclude', { link_state: 'EXCLUDE' }, leave), opItem(`object.light_linking_${kind}_select`)]);
  const applyItems = () => [
    null, sub('Transforms to Deltas', '트랜스폼을 델타로', 'delta', [...each('object.transforms_to_deltas', 'mode', { icon: 'delta' }), null, plain('object.anim_transforms_to_deltas', 'keyframe')], 'to-deltas'),
    opItem('object.visual_geometry_to_objects'), opItem('object.duplicates_make_real'), plain('object.parent_inverse_apply', 'parent'),
  ];
  const showItems = () => tidyMenu([
    opItem('object.hide_view_set'), { ...plain('object.hide_view_set', 'hide', { unselected: true }, t('Hide Unselected', '선택하지 않은 것 숨기기')), shortcut: 'Shift+H' }, plain('object.hide_view_clear', 'eye'), null,
    sub('Hide Other Collections', '다른 컬렉션 숨기기', 'collection', numberedCollections(app.doc).map((c, i) => ({ ...plain('object.hide_collection', 'collection', { collection_index: i }, c.name), shortcut: i && i <= 20 ? `${i > 10 ? 'Alt+' : ''}${i % 10}` : undefined })), 'isolate-collection'), null,
    opItem('object.isolate_type_render'), opItem('object.hide_render_clear_all'),
  ]);
  const hookItems = () => tidyMenu([
    opItem('object.hook_add'), opItem('object.hook_add_selob'), opItem('object.hook_add_selob', { use_bone: true }, t('Hook to Selected Object Bone', '선택한 오브젝트의 본에 훅')), null,
    ...(own()?.modifiers ?? []).filter((m) => m.type === 'HOOK').map((m) => sub(m.name, m.name, 'mod-hook', ['hook_assign', 'hook_remove', 'hook_select', 'hook_recenter'].map((n) => opItem(`object.${n}`, { modifier: m.name })), `hook-${m.name}`)),
  ]);
  const groupItems = () => {
    const groups = own()?.data?.vgroups ?? [];
    return tidyMenu([
      opItem('object.vertex_group_assign_new'),
      ...(groups.length ? [
        plain('object.vertex_group_assign', 'check', { group: groupIndexOf(own().data) }, t('Assign to Active Group', '활성 그룹에 지정')), opItem('object.vertex_group_remove_from'), plain('object.vertex_group_remove_from', 'remove', { use_all_groups: true }, t('Remove from All', '모든 그룹에서 빼기')),
        null, plain('object.vertex_group_select', 'select'), plain('object.vertex_group_deselect', 'exclude'), null,
        sub('Set Active Group', '활성 그룹 고르기', 'mod-weight', groups.map((g) => opItem('object.vertex_group_set_active', { group: g.name }, g.name)), 'active-group'), opItem('object.vertex_group_remove', undefined, t('Remove Active Group', '활성 그룹 제거')), opItem('object.vertex_group_remove', { all: true }, t('Remove All Groups', '모든 그룹 제거')),
      ] : []),
    ]);
  };
  const materialItems = () => [opItem('object.material_slot_copy'), opItem('object.material_slot_remove_unused'), opItem('object.material_slot_remove_all')];
  const imageItems = () => [
    ...['DEFAULT', 'BACK'].map((depth) => opItem('object.empty_image_add', depth === 'BACK' ? { depth, side: 'FRONT' } : { depth }, depth === 'BACK' ? t('Background', '배경') : t('Reference', '참고 그림'))),
  ];
  /** The object menu's parts, in the order the menu has them. */
  const objectItems = () => [
    sub('Align and Arrange', '정렬과 배치', 'align', [opItem('object.align'), opItem('object.randomize_transform'), opItem('object.transform_axis_target'), opItem('object.origin_clear')], 'arrange'),
    { ...sub('Parent', '부모', 'parent', [...parentItems(), null, ...unparentItems()], 'menu-parent') }, sub('Track', '따라보기', 'track', trackItems(), 'menu-track'), sub('Collection', '컬렉션', 'collection', collectionItems(), 'menu-collection'), sub('Relations', '관계', 'unlink', relationItems(), 'menu-relations'),
    { ...sub('Link/Transfer Data', '데이터 연결·전송', 'link', linkDataItems(), 'menu-link-data'), shortcut: 'Ctrl+L' }, sub('Constraints', '컨스트레인트', 'constraint', constraintItems(), 'menu-constraints'), sub('Modifiers', '모디파이어', 'modifier', modifierItems(), 'menu-modifiers'), sub('Materials', '재질', 'material', materialItems(), 'menu-materials'),
    sub('Light Linking', '라이트 링킹', 'light-link', lightLinkItems(), 'menu-light-linking'), sub('Quick Effects', '빠른 효과', 'physics', quickItems(), 'menu-quick'),
  ];
  return { grouped, linked, selectItems, parentItems, unparentItems, linkDataItems, constraintItems, applyItems, showItems, hookItems, groupItems, imageItems, objectItems, perCollection, each, sub };
}
