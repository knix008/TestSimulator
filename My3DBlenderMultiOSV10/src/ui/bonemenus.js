// The menus of Armature Edit Mode and Pose Mode: those of the header, the context menu, and the choices that keys open at the pointer.
import { assetName } from '../core/assets.js';
import { selectedBones } from '../core/bonekit.js';
import { collectionRows } from '../core/bonecollections.js';
import { ROLL_TYPES, SIMILAR_TYPES } from '../core/boneedit.js';
import { setsOf } from '../core/bonesets.js';
import { getOp } from '../core/ops.js';
import { poseAssets } from '../core/poselibops.js';
import { GROUP_TYPES, PROPAGATE_MODES, hasPose } from '../core/poseedit.js';
import { getLanguage, t } from './i18n.js';
import { boneWord } from './bonesview.js';
import { poseAssetItems } from './poseassetui.js';

const SIDES = { XAXIS: ['Auto-Name Left/Right', '왼쪽/오른쪽 이름 붙이기'], YAXIS: ['Auto-Name Front/Back', '앞/뒤 이름 붙이기'], ZAXIS: ['Auto-Name Top/Bottom', '위/아래 이름 붙이기'] };

/** `kit`: what bonesui.js has for them. */
export function createBoneMenus(app, { view, rig, mode, prefix, startSlide, pickOnce, anySelected }) {
  const item = (id, props, label, opts = {}) => ({ ...view.opItem(id, props, label, opts), testid: opts.testid ?? `${id}${props ? `-${Object.values(props).join('-')}` : ''}`, ...(opts.run ? { onClick: opts.run } : {}), ...(opts.key !== undefined ? { shortcut: opts.key } : {}) });
  const sub = (en, ko, icon, items, shortcut) => ({ label: t(en, ko), icon, items, shortcut });
  const act = (en, ko, icon, shortcut, onClick, testid) => ({ label: t(en, ko), icon, shortcut, onClick, testid });
  const each = (id, name, values, icon) => values.map((v) => item(id, { [name]: v }, boneWord(v), { icon, key: '' }));
  const choices = (id) => getOp(id).props.find((p) => p.type === 'enum').options;
  /** Only what can be done now. */
  const usable = (items) => items.map((x) => (x?.items ? { ...x, items: usable(typeof x.items === 'function' ? x.items() : x.items) } : x)).filter((x) => !x || (!x.disabled && !(x.items && !x.items.some(Boolean))));
  /** Runs a tool and lets the pointer move what it made. */
  const going = (id, props) => () => { if (app.canRun(id) && app.op(id, props)) view.startModal('G', { wasNew: true }); };
  const sizeModal = () => view.startModal((rig().data.displayType ?? 'OCTAHEDRAL') === 'ENVELOPE' ? 'BONE_ENVELOPE' : 'BONE_SIZE');

  const moves = () => sub('Transform', '트랜스폼', 'tool-transform', [
    act('Move', '이동', 'tool-move', 'G', () => view.startModal('G'), 'bone-move'), act('Rotate', '회전', 'tool-rotate', 'R', () => view.startModal('R'), 'bone-rotate'), act('Scale', '크기', 'tool-scale', 'S', () => view.startModal('S'), 'bone-scale'), null,
    ...(mode() === 'EDIT' ? [act('Roll', '롤', 'bone-roll', 'Ctrl+R', () => view.startModal('BONE_ROLL'), 'bone-roll')] : []),
    act('Envelope or B-Bone Size', '엔벨로프·휘는 본 크기', 'bone-envelope', 'Ctrl+Alt+S', sizeModal, 'bone-size'),
  ]);
  const collectionList = (id) => {
    const rows = collectionRows(rig().data, { all: true });
    return [...rows.map(({ c, depth, index }) => item(id, { collection_index: index }, `${'  '.repeat(depth)}${c.name}`, { icon: 'collection', key: '' })), ...(rows.length ? [null] : []), item(id, { collection_index: -1 }, t('New Collection', '새 컬렉션'), { icon: 'add', key: '' })];
  };
  const moveInto = () => sub('Move to Collection', '컬렉션으로 이동', 'collection', () => collectionList('armature.move_to_collection'), 'M');
  const collections = () => sub('Bone Collections', '본 컬렉션', 'collection', () => [
    moveInto(), sub('Assign to Collection', '컬렉션에 지정', 'collection', () => collectionList('armature.assign_to_collection'), 'Shift+M'), null,
    ...['create_and_assign', 'select', 'deselect', 'unassign'].map((x) => item(`armature.collection_${x}`)), null, item('armature.collection_show_all'), item('armature.collection_unsolo_all'),
  ]);
  const names = () => sub('Names', '이름', 'rename', [...Object.entries(SIDES).map(([axis, name]) => item(`${prefix()}.autoside_names`, { [mode() === 'EDIT' ? 'type' : 'axis']: axis }, t(...name))), null, item(`${prefix()}.flip_names`)]);
  const showHide = () => { const p = prefix(); return sub('Show / Hide', '보이기 / 숨기기', 'show', [item(`${p}.reveal`), item(`${p}.hide`), item(`${p}.hide`, { unselected: true }, t('Hide Unselected', '선택 안 한 것 숨기기'), { key: 'Shift+H' })]); };

  // ─────────────── Edit Mode
  const rolls = () => sub('Bone Roll', '본 롤', 'bone-roll', [act('Set with the Pointer', '포인터로 정하기', 'bone-roll', 'Ctrl+R', () => view.startModal('BONE_ROLL'), 'roll-modal'), item('armature.roll_clear'), null, ...each('armature.calculate_roll', 'type', ROLL_TYPES, 'rotate')]);
  const parentItems = () => [item('armature.parent_set', { type: 'CONNECTED' }, t('Connected', '이어서'), { icon: 'link' }), item('armature.parent_set', { type: 'OFFSET' }, t('Keep Offset', '떨어진 채로'), { icon: 'parent', key: '' })];
  const unparentItems = () => [item('armature.parent_clear', { type: 'CLEAR' }, t('Clear Parent', '부모 지우기')), item('armature.parent_clear', { type: 'DISCONNECT' }, t('Disconnect Bone', '이음만 끊기'), { icon: 'cut', key: '' })];
  const parents = () => [sub('Make Parent', '부모 만들기', 'parent', parentItems(), 'Ctrl+P'), sub('Clear Parent', '부모 지우기', 'parent-off', unparentItems(), 'Alt+P')];
  const deleteItems = () => [item('armature.delete'), item('armature.dissolve')];
  const addItems = () => (mode() === 'EDIT' ? [item('armature.bone_primitive_add')] : []);
  const growing = () => [
    item('armature.extrude_move', undefined, undefined, { run: going('armature.extrude') }), item('armature.extrude_forked', undefined, undefined, { run: going('armature.extrude', { forked: true }) }),
    item('armature.click_extrude', undefined, undefined, { key: t('Ctrl+right click', 'Ctrl+오른쪽 클릭') }), item('armature.duplicate_move', undefined, t('Duplicate', '복제'), { run: going('armature.duplicate') }),
    item('armature.fill'), item('armature.subdivide'), item('armature.symmetrize'),
  ];
  const editItems = () => [
    moves(), null, ...growing(), null, item('armature.split'), item('armature.separate'), item('armature.switch_direction'), item('armature.align'), rolls(), null,
    ...parents(), names(), collections(), item('armature.copy_bone_color_to_selected', { bone_type: 'EDIT' }), null, showHide(), sub('Delete', '삭제', 'delete', deleteItems(), 'X'),
  ];

  // ─────────────── Pose Mode
  const slides = () => sub('In-Betweens', '중간 자세', 'pose-breakdown', ['breakdown', 'push', 'relax', 'blend_with_rest', 'blend_to_neighbor'].map((id) => item(`pose.${id}`, undefined, undefined, { run: () => startSlide(`pose.${id}`) })));
  const addConstraintItems = () => each('pose.constraint_add_with_targets', 'type', choices('pose.constraint_add_with_targets'), 'constraint');
  const constraints = () => sub('Constraints', '컨스트레인트', 'constraint', [sub('Add (with Targets)', '추가 (목표와 함께)', 'constraint', addConstraintItems, 'Ctrl+Shift+C'), item('pose.constraints_copy'), item('pose.constraints_clear')]);
  const sets = () => sub('Selection Sets', '선택 세트', 'selection-set', () => [
    ...setsOf(rig().data).map((s, i) => item('pose.selection_set_select', { selection_set_index: i }, s.name, { icon: 'selection-set' })), ...(setsOf(rig().data).length ? [null] : []),
    ...['add_and_assign', 'assign', 'unassign', 'remove_bones', 'copy', 'paste', 'delete_all'].map((id) => item(`pose.selection_set_${id}`)),
  ]);
  const clears = () => sub('Clear Transform', '트랜스폼 지우기', 'clear', ['transforms_clear', 'loc_clear', 'rot_clear', 'scale_clear', 'user_transforms_clear'].map((id) => item(`pose.${id}`)));
  const applyItems = () => [item('pose.armature_apply'), item('pose.armature_apply', { selected: true }, t('Apply Selected as Rest Pose', '선택한 본만 기본 자세로'), { key: '' }), item('pose.visual_transform_apply')];
  const rotationItems = () => each('pose.rotation_mode_set', 'type', choices('pose.rotation_mode_set'), 'rotate');
  const library = () => sub('Pose Library', '포즈 라이브러리', 'pose-library', () => {
    const list = poseAssets(app.ctx).slice(0, 30).map((a) => ({ label: assetName(a, getLanguage()), icon: 'pose-library', testid: `pose-asset-${a.id}`, items: poseAssetItems(app, a) }));
    return [...['create_pose_asset', 'copy_as_asset', 'paste_asset', 'restore_previous_action', 'convert_old_poselib'].map((id) => item(`poselib.${id}`)), ...(list.length ? [null, ...list] : [])];
  });
  const paths = () => sub('Motion Paths', '움직임 경로', 'curve', [
    act('Calculate', '계산', 'curve', '', () => { for (const bone of selectedBones(rig().data, 'POSE')) app.op('pose.paths_calculate', { bone, start: app.doc.frameStart, end: app.doc.frameEnd }); }, 'pose-paths-calculate'),
    item('pose.paths_update'), item('pose.paths_range_update'), item('pose.paths_clear'),
  ]);
  const keyItem = () => act('Insert Keyframe', '키프레임 삽입', 'keyframe', 'I', () => app.op('anim.keyframe_insert'), 'pose-key');
  const pasteItems = () => [item('pose.paste'), item('pose.paste', { flipped: true }, t('Paste Pose Flipped', '포즈 뒤집어 붙여넣기'), { icon: 'flip', key: 'Ctrl+Shift+V' })];
  const poseItems = () => [
    moves(), clears(), sub('Apply', '적용', 'check', applyItems(), 'Ctrl+A'), null, item('pose.copy'), ...pasteItems(), slides(), sub('Propagate', '전파', 'keyframe', each('pose.propagate', 'mode', PROPAGATE_MODES, 'keyframe'), 'Alt+P'), library(), null,
    keyItem(), paths(), null, collections(), sets(), constraints(), names(), sub('Rotation Mode', '회전 모드', 'rotate', rotationItems, 'Ctrl+R'), item('pose.quaternions_flip'), item('armature.copy_bone_color_to_selected', { bone_type: 'POSE' }), null, showHide(),
  ];

  // ─────────────── selecting
  const hierarchy = (p) => [['PARENT', '[', 'Parent', '부모', 'Extend to Parent', '부모까지 확장'], ['CHILD', ']', 'Child', '자식', 'Extend to Child', '자식까지 확장']]
    .flatMap(([direction, key, en, ko, en2, ko2]) => [item(`${p}.select_hierarchy`, { direction, extend: false }, t(en, ko), { key }), item(`${p}.select_hierarchy`, { direction, extend: true }, t(en2, ko2), { key: `Shift+${key}` })]);
  const similarItems = () => (mode() === 'EDIT' ? each('armature.select_similar', 'type', SIMILAR_TYPES, 'select-similar') : each('pose.select_grouped', 'type', GROUP_TYPES, 'select-similar'));
  const pathPick = () => pickOnce((bone) => app.op('armature.shortest_path_pick', { bone }), t('Click the bone to select up to', '어느 본까지 선택할지 클릭하세요'));
  const selectItems = () => {
    const p = prefix();
    const edit = p === 'armature';
    return [
      item(`${p}.select_all`, { action: 'SELECT' }, t('All', '모두')), item(`${p}.select_all`, { action: 'DESELECT' }, t('None', '해제'), { icon: 'select-none', key: 'Alt+A' }), item(`${p}.select_all`, { action: 'INVERT' }, t('Invert', '반전'), { icon: 'select-invert', key: 'Ctrl+I' }), null,
      sub('Parent or Child', '부모·자식', 'parent', hierarchy(p)), item(`${p}.select_linked`), item(`${p}.select_mirror`),
      ...(edit ? [item('armature.select_more'), item('armature.select_less'), act('Shortest Path', '최단 경로', 'select-path', 'Ctrl+Shift+L', pathPick, 'bone-path-pick')] : [item('pose.select_parent'), item('pose.select_constraint_target')]),
      edit ? sub('Select Similar', '비슷한 것 선택', 'select-similar', similarItems(), 'Shift+G') : sub('Select Grouped', '묶음으로 선택', 'select-similar', similarItems(), 'Shift+G'), ...(edit ? [] : [sets()]),
    ];
  };
  const mainItems = () => (mode() === 'EDIT' ? editItems() : poseItems());
  const contextItems = () => {
    const edit = mode() === 'EDIT';
    if (!anySelected()) return usable([...addItems(), ...(!edit && hasPose() ? pasteItems() : []), item(`${prefix()}.select_all`, { action: 'SELECT' }, t('Select All', '모두 선택')), item(`${prefix()}.reveal`)]);
    return usable(edit
      ? [...growing(), null, item('armature.split'), item('armature.separate'), item('armature.switch_direction'), rolls(), ...parents(), moveInto(), null, item('armature.hide'), item('armature.dissolve'), item('armature.delete')]
      : [keyItem(), null, item('pose.copy'), ...(hasPose() ? pasteItems() : []), slides(), library(), null, clears(), constraints(), moveInto(), sets(), null, item('pose.hide')]);
  };
  return { usable, going, each, sizeModal, collectionList, parentItems, unparentItems, deleteItems, addItems, addConstraintItems, applyItems, rotationItems, similarItems, pathPick, selectItems, mainItems, contextItems };
}
