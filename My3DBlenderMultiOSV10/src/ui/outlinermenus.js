// Context menus of the Outliner: what can be done to the rows picked, by what they are. A row only offers what works on it.
import { activeObject } from '../core/doc.js';
import { ID_KINDS } from '../core/datablocks.js';
import { getOp } from '../core/ops.js';
import { outlinerRows } from '../core/outlinertree.js';
import { COLOR_TAGS, findCollection, isExcluded, layerFlag, activeLayer, objectCollections } from '../core/viewlayers.js';
import { svg } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { blockOfRow } from '../core/assetops.js';
import { markRows } from './assetui.js';
import { tidyMenu } from './objectmenus.js';

const TAGS = { COLOR_01: '#e06666', COLOR_02: '#f0964e', COLOR_03: '#e8c547', COLOR_04: '#6fbf73', COLOR_05: '#5aa9e6', COLOR_06: '#9b7fe0', COLOR_07: '#e079b5', COLOR_08: '#a3785c' };
const TAG_NAMES = { NONE: ['None', '없음'], COLOR_01: ['Red', '빨강'], COLOR_02: ['Orange', '주황'], COLOR_03: ['Yellow', '노랑'], COLOR_04: ['Green', '초록'], COLOR_05: ['Blue', '파랑'], COLOR_06: ['Violet', '보라'], COLOR_07: ['Pink', '분홍'], COLOR_08: ['Brown', '갈색'] };
/** A collection's icon in the colour it is marked with. */
export const tagMark = (tag, size = 14) => svg(`<svg width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h4l1.500 1.500H14V13H2z" fill="${TAGS[tag]}"/></svg>`);

export function rowMenu(app, state, row, picked, { op, rename }) {
  const { doc } = app;
  const keys = picked.map((r) => r.key);
  /** A row of the menu that runs an operator on what is picked. */
  const item = (id, props, label, symbol, more = {}) => { const o = getOp(id); return { label: label ?? nameOf(o), icon: symbol ?? o.icon, shortcut: label ? undefined : o.key, op: id, disabled: !app.canRun(id), onClick: () => op(id, props), ...more }; };
  const on = (id, props, label, symbol) => item(`outliner.${id}`, { ...props, keys }, label, symbol);
  const sub = (en, ko, symbol, items, testid) => ({ label: t(en, ko), icon: symbol, items: tidyMenu(items), testid });
  const renaming = row && { label: t('Rename', '이름 바꾸기'), icon: 'rename', shortcut: 'F2', testid: 'ol-rename', onClick: () => rename(row) };
  const others = (kind, not) => ID_KINDS[kind].list(doc).filter((x) => x !== not);
  const nameOfBlock = (kind, x) => (ID_KINDS[kind].data ? x.dataName || x.name : x.name ?? x.id);
  /** Everything else of its kind, to be used in its place. */
  const remap = (kind, block) => sub('Remap Users To', '쓰는 곳을 다른 것으로', 'refresh', others(kind, block).filter((x) => !ID_KINDS[kind].data || x.data !== block.data).slice(0, 60).map((x) => ({ label: nameOfBlock(kind, x), icon: ID_KINDS[kind].icon, onClick: () => op('outliner.id_operation', { type: 'REMAP', name: x.id, keys }) })), 'ol-remap');
  const actions = () => (doc.actions?.length ? [sub('Set Action', '액션 지정', 'keyframe', doc.actions.map((a) => on('action_set', { action: a.id }, a.name, 'keyframe')), 'ol-action')] : []);
  const animation = () => [...actions(), on('animdata_operation', { type: 'CLEAR_ANIMDATA' }, t('Clear Animation Data', '애니메이션 데이터 지우기'), 'delete')];

  /** Marking what is picked as assets; nothing for rows that cannot be. */
  const assets = () => { const list = markRows(app, picked.map(blockOfRow).filter(Boolean), { keys }, op); return list.length ? sub('Asset', '애셋', 'bookmark', list, 'ol-asset') : undefined; };

  const view = () => [
    item('outliner.show_active', undefined, undefined, 'object'), item('outliner.show_hierarchy', undefined, undefined, 'parent'), item('outliner.show_one_level', { open: true }, t('Show One Level', '한 단계 펴기'), 'add'), item('outliner.show_one_level', { open: false }, t('Hide One Level', '한 단계 접기'), 'remove'),
    item('outliner.expanded_toggle'), null, item('outliner.select_all', { action: 'SELECT' }, t('Select All', '모두 선택')), item('outliner.select_all', { action: 'INVERT' }, t('Invert Selection', '선택 반전'), 'refresh'), item('outliner.select_box'),
  ];
  const viewSub = () => sub('View and Select', '보기와 선택', 'eye', view(), 'ol-view');

  const makers = {
    object() {
      const objects = picked.filter((r) => r.kind === 'object').map((r) => r.item);
      const places = new Set(objects.flatMap((o) => objectCollections(o)));
      const target = activeObject(doc);
      const here = row.place && findCollection(doc, row.place);
      const toCollections = (link) => doc.collections.filter((c) => !(link && places.size === 1 && places.has(c.id))).map((c) => on('collection_drop', { collection: c.id, link }, c.name, 'collection'));
      return [
        item('outliner.id_copy'), item('outliner.id_paste'), item('object.duplicate'), null,
        renaming, on('object_operation', { type: 'SELECT_HIERARCHY' }, t('Select Hierarchy', '계층 선택'), 'select'), null,
        sub('Move to Collection', '컬렉션으로 옮기기', 'collection', toCollections(false), 'ol-move'), sub('Link to Collection', '컬렉션에 연결', 'link', toCollections(true), 'ol-link'),
        here && objectCollections(row.item).length > 1 ? on('id_operation', { type: 'UNLINK' }, t('Unlink from This Collection', '이 컬렉션에서 빼기'), 'unlink') : undefined,
        (doc.scenes ?? []).some((s) => s.state) ? sub('Link to Scene', '씬에 연결', 'scene', doc.scenes.filter((s) => s.state).map((s) => on('scene_drop', { scene: s.id }, s.name, 'scene')), 'ol-scene') : undefined,
        objects.length > 1 || (target && !objects.includes(target)) ? on('parent_drop', { parent: target?.id, keep_transform: true }, t(`Parent to ${target?.name}`, `${target?.name}의 자식으로`), 'parent') : undefined,
        objects.some((o) => o.parent) ? on('parent_clear', { keep_transform: true }, t('Clear Parent', '부모 해제'), 'parent-off') : undefined, null,
        sub('Data-Block', '데이터 블록', 'data', [remap('OBJECT', row.item), null, ...animation()], 'ol-data'), assets(),
        sub('Visibility', '보이기', 'eye', [on('hide'), item('outliner.unhide_all'), null, item('object.hide_render_clear_all'), item('object.isolate_type_render')], 'ol-visibility'), viewSub(), null,
        { ...on('delete', {}, t('Delete', '삭제')), shortcut: 'X', testid: 'ol-delete' }, objects.some((o) => doc.objects.some((x) => x.parent === o.id)) ? on('delete', { hierarchy: true }, t('Delete Hierarchy', '안에 있는 것까지 삭제')) : undefined,
      ];
    },
    collection() {
      const layer = activeLayer(doc);
      const flag = (name) => layerFlag(layer, row.id, name);
      const c = row.item;
      if (row.root) return [item('outliner.collection_new', { nested: true, keys }), item('outliner.id_paste'), null, item('outliner.unhide_all'), viewSub()];
      const pair = (is, offOp, onOp) => on(is ? offOp : onOp);
      return [
        item('outliner.collection_new', { nested: true, keys }), renaming, on('collection_duplicate'), on('collection_duplicate_linked'), on('collection_instance'), null,
        item('outliner.id_copy'), item('outliner.id_paste'), null,
        on('collection_objects_select'), on('collection_objects_deselect'), null,
        sub('Color Tag', '색 표시', 'palette', COLOR_TAGS.map((tag) => ({ ...on('collection_color_tag_set', { color: tag }, t(...TAG_NAMES[tag]), tag === 'NONE' ? 'exclude' : 'collection'), ...(tag === 'NONE' ? {} : { mark: tagMark(tag) }), checked: (c.colorTag ?? 'NONE') === tag })), 'ol-tags'),
        sub('View Layer', '뷰 레이어', 'view-layer', [
          pair(isExcluded(doc, row.id), 'collection_exclude_clear', 'collection_exclude_set'), pair(flag('holdout'), 'collection_holdout_clear', 'collection_holdout_set'), pair(flag('indirectOnly'), 'collection_indirect_only_clear', 'collection_indirect_only_set'),
        ], 'ol-layer'),
        sub('Visibility', '보이기', 'eye', [
          on('collection_isolate'), null, pair(flag('hide') || c.hide, 'collection_show', 'collection_hide'), on('collection_show_inside'), on('collection_hide_inside'), null,
          pair(c.hideViewport, 'collection_enable', 'collection_disable'), pair(c.hideRender, 'collection_enable_render', 'collection_disable_render'),
        ], 'ol-visibility'),
        sub('Link to Collection', '컬렉션에 연결', 'link', doc.collections.filter((x) => x !== c).map((x) => on('collection_link', { into: x.id }, x.name, 'collection')), 'ol-link'),
        sub('Export', '내보내기', 'export', app.exporterRows(c), 'ol-exporters'), assets(),
        c.parents?.length ? on('id_operation', { type: 'UNLINK' }, t('Unlink from This Collection', '이 컬렉션에서 빼기'), 'unlink') : undefined, viewSub(), null,
        on('delete', {}, t('Delete Collection', '컬렉션 삭제')), on('collection_hierarchy_delete'),
      ];
    },
    scene: () => [renaming, item('scene.new'), null, on('scene_operation', { type: 'DELETE' }, t('Delete Scene', '씬 삭제'), 'delete')],
    layer: () => [renaming, ...(row.scene === doc.activeScene ? [item('scene.view_layer_add'), item('scene.view_layer_remove')] : [])],
    modifier: () => [
      renaming, on('modifier_operation', { type: 'APPLY' }, t('Apply', '적용'), 'check'), null,
      on('modifier_operation', { type: 'TOGVIS' }, t('Toggle in Viewports', '뷰포트에서 켜고 끄기'), 'monitor'), on('modifier_operation', { type: 'TOGREN' }, t('Toggle in Renders', '렌더에서 켜고 끄기'), 'camera-render'), null,
      on('modifier_operation', { type: 'DELETE' }, t('Delete', '삭제'), 'delete'),
    ],
    constraint: () => [renaming, on('constraint_operation', { type: 'ENABLE' }, t('Enable', '켜기'), 'eye'), on('constraint_operation', { type: 'DISABLE' }, t('Disable', '끄기'), 'eye-off'), null, on('constraint_operation', { type: 'DELETE' }, t('Delete', '삭제'), 'delete')],
    data: () => [renaming, on('id_operation', { type: 'SINGLE' }, t('Make Single User', '따로 쓰게 하기'), 'duplicate'), on('id_operation', { type: 'SELECT_LINKED' }, t('Select Linked', '같이 쓰는 것 선택'), 'select'), remap(row.idKind, row.object), null, ...animation()],
    action: () => [...actions(), on('id_operation', { type: 'SINGLE' }, t('Make Single User', '따로 쓰게 하기'), 'duplicate'), on('id_operation', { type: 'UNLINK' }, t('Unlink', '떼어 내기'), 'unlink')],
    anim: () => [...actions(), on('animdata_operation', { type: 'CLEAR_ANIMDATA' }, t('Clear Animation Data', '애니메이션 데이터 지우기'), 'delete')],
    drivers: () => [on('animdata_operation', { type: 'REFRESH_DRIVERS' }, t('Refresh Drivers', '드라이버 다시 읽기'), 'refresh'), on('animdata_operation', { type: 'CLEAR_DRIVERS' }, t('Clear Drivers', '드라이버 지우기'), 'delete')],
    nla: () => animation(),
    track: () => [renaming],
    bone: () => ['SELECT', 'DESELECT', 'HIDE', 'UNHIDE'].map((type) => on('data_operation', { type }, enumName(type), { SELECT: 'select', DESELECT: 'exclude', HIDE: 'eye-off', UNHIDE: 'eye' }[type])).concat(null, renaming),
    strip: () => makers.bone(),
    shapekey: () => [renaming], vgroup: () => [renaming], particles: () => [renaming],
    property: () => [on('keyingset_add_selected'), on('keyingset_remove_selected'), null, on('drivers_add_selected'), on('drivers_delete_selected')],
    id() {
      const kind = row.idKind;
      const own = !['SCENE', 'COLLECTION', 'OBJECT'].includes(kind);
      return [
        renaming, item('outliner.id_copy'), item('outliner.id_paste'), null,
        row.slot !== undefined ? on('id_operation', { type: 'SINGLE' }, t('Make Single User', '따로 쓰게 하기'), 'duplicate') : undefined,
        row.slot !== undefined ? on('id_operation', { type: 'UNLINK' }, t('Unlink', '떼어 내기'), 'unlink') : undefined,
        on('id_operation', { type: 'SELECT_LINKED' }, t('Select Objects That Use It', '쓰는 오브젝트 선택'), 'select'), kind === 'SCENE' || kind === 'COLLECTION' ? undefined : remap(kind, row.item), null,
        own ? on('id_operation', { type: row.item.fakeUser ? 'CLEAR_FAKE' : 'ADD_FAKE' }, row.item.fakeUser ? t('Keep Only While Used', '쓰는 동안만 두기') : t('Keep Even If Unused', '안 써도 남기기'), 'shield') : undefined,
        ...(kind === 'MATERIAL' || kind === 'WORLD' ? animation() : []), assets(), null, on('id_delete'),
      ];
    },
    group() {
      const inside = row.twist === null ? [] : outlinerRows(doc, { ...state, open: { ...state.open, [row.key]: true } });
      const at = inside.findIndex((r) => r.key === row.key);
      const held = []; for (let i = at + 1; at >= 0 && i < inside.length && inside[i].depth > row.depth; i++) if (inside[i].depth === row.depth + 1) held.push(inside[i].key);
      return [held.length ? { label: t('Select What It Holds', '안에 있는 것 선택'), icon: 'select', onClick: () => { state.open[row.key] = true; held.forEach((key, i) => op('outliner.item_activate', { key, extend: i > 0 })); } } : undefined, item('outliner.item_openclose', { key: row.key, all: true }, t('Open or Fold Everything in It', '안까지 모두 펴기·접기'))];
    },
  };
  // What comes from another file: overridden, made local, read again.
  const libraryItems = () => {
    if (!row?.linked || row.kind === 'library') return [];
    const lo = (type, en, ko, symbol) => on('liboverride_operation', { type, selection_set: 'SELECTED' }, t(en, ko), symbol);
    return [sub('Library Override', '라이브러리 재정의', 'link', row.linked === 'LINKED'
      ? [lo('OVERRIDE_LIBRARY_CREATE_HIERARCHY', 'Make Library Override', '라이브러리 재정의 만들기', 'edit'), lo('OVERRIDE_LIBRARY_MAKE_LOCAL', 'Make Local', '로컬로 만들기', 'import')]
      : [lo('OVERRIDE_LIBRARY_RESET', 'Reset', '되돌리기', 'reset'), lo('OVERRIDE_LIBRARY_CLEAR_SINGLE', 'Clear', '링크로 되돌리기', 'link'), lo('OVERRIDE_LIBRARY_MAKE_LOCAL', 'Make Local', '로컬로 만들기', 'import'), null,
        on('liboverride_troubleshoot_operation', { type: 'OVERRIDE_LIBRARY_RESYNC_HIERARCHY' }, t('Resync', '다시 맞추기'), 'refresh')], 'ol-liboverride'), null];
  };
  makers.library = () => [
    on('lib_operation', { type: 'RELOAD' }, t('Reload', '다시 읽기'), 'refresh'), on('lib_operation', { type: 'RELOCATE' }, t('Relocate...', '위치 바꾸기...'), 'folder'), null,
    on('lib_operation', { type: 'DELETE' }, t('Delete', '삭제'), 'delete'),
  ];
  if (!row) return tidyMenu([...(state.mode === 'VIEW_LAYER' ? [item('outliner.collection_new', { nested: false }), item('outliner.id_paste'), null] : []), ...view(), null, item('outliner.orphans_purge'), state.mode === 'ORPHAN_DATA' ? undefined : item('outliner.orphans_manage')]);
  // What cannot be done now is left out.
  const able = (items) => items.filter((x) => !x || (!x.disabled && !(Array.isArray(x.items) && !x.items.length)));
  return tidyMenu(able([...libraryItems(), ...(makers[row.kind] ?? view)()]));
}
