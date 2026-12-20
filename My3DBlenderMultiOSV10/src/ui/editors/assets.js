// The asset browser: catalogs at the left, the assets in the middle, what one says about itself at the right. A double-click or Enter uses an asset, a
// drag takes it into a 3D view (an object lands where it is let go, a material on the object under the pointer), a node editor or a catalog.
import { ASSET_KINDS, ASSET_SORTS, MARKABLE, META_TEXTS, allAssets, shownAssets } from '../../core/assets.js';
import { activeObject, getMaterial } from '../../core/doc.js';
import { getOp } from '../../core/ops.js';
import { findCollection } from '../../core/viewlayers.js';
import { userLibrary, userStore } from '../assetstore.js';
import { createCatalogTree } from '../assettree.js';
import { ASSET_MIME, assetIcon, assetPicture, catalogName, importMethod, kindName, shownName, sourceName, useAsset } from '../assetui.js';
import { h, replace } from '../dom.js';
import { getLanguage, nameOf, t } from '../i18n.js';
import { icon } from '../icons.js';
import { menuTitle, openMenu, openMenuBelow } from '../menus.js';
import { poseAssetItems, posePaste } from '../poseassetui.js';
import { button, row, select, sidePanel, textField } from '../widgets.js';

export { userLibrary, userStore };

const SOURCES = ['all', 'builtin', 'file', 'user'];
const SIZES = { S: 52, M: 72, L: 108, XL: 152 };
const SIZE_NAMES = () => ({ S: t('Small', '작게'), M: t('Medium', '보통'), L: t('Large', '크게'), XL: t('Extra Large', '아주 크게'), LIST: t('List', '목록') });
const SORT_NAMES = () => ({ NAME: t('Name', '이름'), CATALOG: t('Asset Catalog', '카탈로그'), KIND: t('Kind', '종류') });
const FIELD_NAMES = () => ({ description: t('Description', '설명'), author: t('Author', '만든이'), license: t('License', '라이선스'), copyright: t('Copyright', '저작권') });
const placeName = (path) => path.split('/').map(catalogName).join(' / ');

// The assets on their way: what a drag carries cannot be read before it is let go.
let dragged = [];

export function createAssetBrowser(app, el, area) {
  const { ctx } = app;
  const state = area.state ??= {};
  // Earlier files keep less about the browser, in other words.
  for (const [key, v] of Object.entries({ source: 'all', search: '', catalog: null, sort: 'KIND', size: 'M', kinds: null, open: {}, picked: typeof state.selected === 'string' ? [state.selected] : [], selected: null })) state[key] ??= v;
  if (state.catalog === 'all') state.catalog = null;
  if (el.clientWidth && el.clientWidth < 560) state['asset-detailsCollapsed'] ??= true;

  const grid = h('div', { className: 'asset-grid', tabIndex: -1, dataset: { testid: 'asset-grid' } });
  const details = h('div', { className: 'asset-details', dataset: { testid: 'asset-details' } });
  let builtKey = '';
  const rebuild = () => { builtKey = ''; build(); };
  const tree = createCatalogTree(app, { state, build: rebuild, select: (catalog) => { state.catalog = catalog; build(); }, dragged: () => dragged });
  const refit = () => app.invalidate();
  const root = h('div', { className: 'asset-browser', dataset: { testid: 'asset-browser' } },
    sidePanel({ id: 'asset-catalogs', side: 'left', icon: 'ed-outliner', title: () => t('Catalogs', '카탈로그'), body: tree.root, store: state, onChange: refit }), grid,
    sidePanel({ id: 'asset-details', side: 'right', icon: 'bookmark', title: () => t('Asset', '애셋'), body: details, store: state, onChange: refit }));
  el.append(root);

  let items = [];
  let syncHeader = () => {};
  const inLibrary = () => allAssets(ctx, state.source);
  const visible = () => shownAssets(inLibrary(), { search: state.search, catalog: state.catalog, kinds: state.kinds && new Set(state.kinds), sort: state.sort, language: getLanguage() });
  const picked = () => { const ids = new Set(state.picked); return items.filter((a) => ids.has(a.id)); };
  const active = () => items.find((a) => a.id === state.selected) ?? null;
  const op = (id, props) => { const ok = app.op(id, props); rebuild(); return ok; };
  const use = (asset, props) => { const ok = useAsset(app, asset, null, props); rebuild(); return ok; };
  const into = (ids, path) => op('asset.catalog_assign', { assets: ids, catalog_id: path, ...(path && tree.ownerOf(path) ? { library: tree.ownerOf(path) } : {}) });

  function pick(id, e = null) {
    const ids = items.map((a) => a.id);
    if (e?.shiftKey && ids.includes(state.selected)) { const [a, b] = [ids.indexOf(state.selected), ids.indexOf(id)].sort((x, y) => x - y); state.picked = ids.slice(a, b + 1); } else {
      state.picked = !(e?.ctrlKey || e?.metaKey) ? [id] : state.picked.includes(id) ? state.picked.filter((x) => x !== id) : [...state.picked, id];
      state.selected = state.picked.includes(id) ? id : state.picked.at(-1) ?? null;
    }
    sync();
  }
  function sync() {
    ctx.activeAsset = state.selected;
    ctx.assetSource = state.source;
    const ids = new Set(state.picked);
    for (const c of grid.children) { c.classList.toggle('on', ids.has(c.dataset.id)); c.classList.toggle('active', c.dataset.id === state.selected); }
    showDetails();
    syncHeader();
  }

  // ─────────────── menus: only what can be done with what is picked
  const line = (id, props, label, symbol, more = {}) => { const o = getOp(id); return { label: label ?? nameOf(o), icon: symbol ?? o.icon, op: id, onClick: () => op(id, props), ...more }; };
  const intoCatalog = (list) => {
    const ids = list.filter((a) => a.source !== 'builtin').map((a) => a.id);
    if (!ids.length) return undefined;
    return { label: t('Put into Catalog', '카탈로그에 넣기'), icon: 'collection', testid: 'asset-menu-catalog', items: () => [
      { label: t('None', '없음'), icon: 'exclude', checked: list.every((a) => !a.catalog), onClick: () => into(ids, '') }, null,
      ...tree.paths().map((path) => ({ label: placeName(path), icon: 'collection', checked: list.every((a) => a.catalog === path), onClick: () => into(ids, path) })),
    ] };
  };
  const useName = (a) => ({
    OBJECT: t('Add to the Scene', '장면에 추가'), COLLECTION: t('Add to the Scene', '장면에 추가'), MATERIAL: t('Give to the Selected Objects', '선택한 오브젝트에 주기'), WORLD: t('Use as the World', '이 월드 쓰기'),
    ACTION: t('Play on the Active Object', '활성 오브젝트에서 재생'), BRUSH: t('Take Up the Brush', '브러시 들기'), NODETREE: a.block ? t('Add as a Modifier', '모디파이어로 추가') : t('Bring In', '가져오기'),
  })[a.kind];
  function cardMenu(asset) {
    const list = state.picked.includes(asset.id) ? picked() : [asset];
    const one = list.length === 1;
    const file = list.filter((a) => a.source === 'file');
    const user = list.filter((a) => a.source === 'user');
    const marked = file.filter((a) => MARKABLE.includes(a.kind));
    const ids = (some) => ({ assets: some.map((a) => a.id) });
    const other = importMethod(app) === 'APPEND' ? ['APPEND_REUSE', t('Use, Sharing What Is Here', '이미 있는 것을 같이 쓰며 사용')] : ['APPEND', t('Use with New Copies', '모두 새로 복사해 사용')];
    const uses = !one ? [] : asset.kind === 'POSE' ? [...poseAssetItems(app, asset), activeObject(app.doc)?.type === 'ARMATURE' ? line('asset.assign_action', { asset: asset.id }) : undefined] : [
      { label: useName(asset), icon: 'check', testid: 'asset-menu-use', shortcut: 'Enter', onClick: () => use(asset) },
      asset.source === 'user' ? { label: other[1], icon: 'duplicate', testid: 'asset-menu-use-other', onClick: () => use(asset, { import_method: other[0] }) } : undefined,
      asset.kind === 'COLLECTION' && !asset.block ? { label: app.settings.assetInstance ? t('Add as Objects', '오브젝트로 추가') : t('Add as an Instance', '인스턴스로 추가'), icon: 'collection', testid: 'asset-menu-instance', onClick: () => use(asset, { instance: !app.settings.assetInstance }) } : undefined,
    ];
    const previews = one && asset.source !== 'builtin' ? [
      ...(asset.source === 'file' && MARKABLE.includes(asset.kind) ? app.previewRows(asset).filter((x) => x && (x.op !== 'ed.lib_id_generate_preview' || ['OBJECT', 'MATERIAL'].includes(asset.kind))) : []),
      line('asset.screenshot_preview', { asset: asset.id }, undefined, undefined, { testid: 'asset-menu-shot' }),
    ] : [];
    return [
      ...uses, null, intoCatalog(list),
      one && asset.source !== 'builtin' ? { label: t('Rename', '이름 바꾸기'), icon: 'rename', shortcut: 'F2', testid: 'asset-menu-rename', onClick: () => { pick(asset.id); renameAsset(); } } : undefined,
      previews.length ? { label: t('Preview', '미리보기'), icon: 'image', testid: 'asset-menu-preview', items: previews } : undefined, null,
      file.length ? line('asset.library_add', ids(file), undefined, undefined, { testid: 'asset-menu-save' }) : undefined,
      marked.length ? line('asset.clear', ids(marked), undefined, 'unlink', { testid: 'asset-menu-clear' }) : undefined,
      marked.length ? line('asset.clear', { ...ids(marked), set_fake_user: true }, t('Clear Asset, Keep It in the File', '애셋 표시만 해제하고 파일에 남기기'), 'shield') : undefined,
      user.length ? line('asset.library_remove', ids(user), undefined, undefined, { testid: 'asset-menu-remove' }) : undefined,
    ].filter((x) => x !== undefined);
  }
  /** What can become an asset now, by what is active. */
  function markItems() {
    const { doc } = app;
    const o = activeObject(doc);
    const at = (kind, x) => x && !x.asset && line('asset.mark', { id_type: kind, id_name: x.id ?? '', catalog: state.catalog ?? '' }, `${kindName(kind)}: ${x.name ?? 'World'}`, ASSET_KINDS[kind][2], { testid: `asset-mark-${kind}` });
    const groups = (doc.nodeGroups ?? []).filter((g) => !g.asset).slice(0, 40);
    return [
      doc.selected.length > 1 ? line('asset.mark', { catalog: state.catalog ?? '' }, t(`Selected Objects (${doc.selected.length})`, `선택한 오브젝트 (${doc.selected.length})`), 'object') : undefined,
      at('OBJECT', o), at('MATERIAL', o && getMaterial(doc, o.materials?.[o.activeMaterial ?? 0] ?? o.materials?.[0])), at('COLLECTION', doc.activeCollection === 'col_root' ? null : findCollection(doc, doc.activeCollection)), at('WORLD', doc.world),
      at('ACTION', o?.anim?.action && doc.actions?.find((a) => a.id === o.anim.action)),
      groups.length ? { label: t('Node Group', '노드 그룹'), icon: 'ed-node', testid: 'asset-mark-groups', items: groups.map((g) => ({ ...at('NODETREE', g), label: g.name })) } : undefined,
    ].filter(Boolean);
  }
  const checks = (entries, at, set, testid) => entries.map(([id, label, symbol]) => ({ label, icon: symbol, checked: at === id, testid: `${testid}-${id}`, onClick: () => { set(id); build(); syncHeader(); } }));
  const keep = (key, v) => { app.settings[key] = v; app.saveSettings(); };
  const sizeItems = () => checks(Object.entries(SIZE_NAMES()).map(([id, name]) => [id, name, id === 'LIST' ? 'ed-outliner' : 'grid']), state.size, (v) => { state.size = v; }, 'asset-size');
  const sortItems = () => checks(ASSET_SORTS.map((id) => [id, SORT_NAMES()[id], 'sort']), state.sort, (v) => { state.sort = v; }, 'asset-sort');
  const importItems = () => [
    ...checks([['APPEND_REUSE', t('Copy, Sharing What Is Here', '복사하되 이미 있는 것은 같이 쓰기'), 'import'], ['APPEND', t('Copy Everything', '모두 복사'), 'duplicate']], importMethod(app), (v) => keep('assetImport', v), 'asset-import'), null,
    { label: t('Collections as Instances', '컬렉션을 인스턴스로'), icon: 'collection', checked: Boolean(app.settings.assetInstance), testid: 'asset-instance', onClick: () => keep('assetInstance', !app.settings.assetInstance) },
  ];
  const showKinds = (kinds) => { state.kinds = kinds; build(); syncHeader(); };
  const kindItems = () => [
    { label: t('All Kinds', '모든 종류'), icon: 'select-all', checked: !state.kinds, testid: 'asset-kind-all', onClick: () => showKinds(null) }, null,
    ...Object.entries(ASSET_KINDS).map(([id, [, , symbol]]) => ({ label: kindName(id), icon: symbol, checked: Boolean(state.kinds?.includes(id)), testid: `asset-kind-${id}`, onClick: () => { const set = new Set(state.kinds ?? []); if (!set.delete(id)) set.add(id); showKinds(set.size ? [...set] : null); } })),
  ];
  const viewItems = () => [
    { label: t('Preview Size', '미리보기 크기'), icon: 'grid', items: sizeItems() }, { label: t('Sort By', '정렬'), icon: 'sort', items: sortItems() }, { label: t('Show Kinds', '종류 고르기'), icon: 'filter', items: kindItems() }, null,
    ...[['asset-catalogs', t('Catalogs', '카탈로그'), 'ed-outliner'], ['asset-details', t('Asset Details', '애셋 정보'), 'bookmark']].map(([id, label, symbol]) => ({ label, icon: symbol, checked: !state[`${id}Collapsed`], onClick: () => root.querySelector(`[data-testid=side-fold-${id}]`).click() })), null,
    line('asset.library_refresh', {}, undefined, undefined, { testid: 'asset-refresh' }),
  ];
  const selectAll = (ids) => { state.picked = ids; if (!ids.includes(state.selected)) state.selected = ids[0] ?? null; sync(); };
  const selectItems = () => [
    { label: t('All', '모두'), icon: 'select-all', shortcut: 'Ctrl+A', onClick: () => selectAll(items.map((a) => a.id)) }, { label: t('None', '선택 해제'), icon: 'select-none', onClick: () => selectAll([]) },
    { label: t('Invert', '반전'), icon: 'refresh', onClick: () => selectAll(items.filter((a) => !state.picked.includes(a.id)).map((a) => a.id)) },
  ];
  const assetItems = () => {
    const a = active();
    const marks = markItems();
    const o = activeObject(app.doc);
    const poses = posePaste(app).filter((x) => !x.disabled);
    return [
      marks.length ? { label: t('Mark as Asset', '애셋으로 표시'), icon: 'bookmark', testid: 'asset-menu-mark', items: marks } : undefined,
      o ? line('asset.library_add', { id_type: 'OBJECT', id_name: o.id }, t(`Save ${o.name} to My Library`, `${o.name}을(를) 내 라이브러리에 저장`)) : undefined,
      poses.length ? { label: t('Pose Assets', '포즈 애셋'), icon: 'pose-library', items: poses } : undefined,
      { label: t('Import Method', '가져오기 방법'), icon: 'import', items: importItems() }, ...(a ? [null, ...cardMenu(a)] : []),
    ].filter((x) => x !== undefined);
  };

  // ─────────────── the panel at the right
  const note = (label, value) => row(label, h('span', { className: 'asset-fact', title: value }, value));
  let shownDetails = '';
  function renameAsset() {
    if (state['asset-detailsCollapsed']) root.querySelector('[data-testid=side-fold-asset-details]').click();
    const f = details.querySelector('[data-testid=asset-name]');
    f?.focus();
    f?.select();
  }
  function showDetails() {
    const a = active();
    const paths = a && a.source !== 'builtin' ? tree.paths() : [];
    const key = JSON.stringify([a?.id, a && shownName(a), a?.catalog, a?.preview?.length, META_TEXTS.map((k) => a?.[k]), a?.tags, a?.activeTag, getLanguage(), app.assetsRev ?? 0, paths]);
    if (key === shownDetails || app.widgetActive(details)) return;
    shownDetails = key;
    if (!a) { replace(details, h('div', { className: 'empty-note' }, t('Choose an asset to see what it says about itself.', '애셋을 고르면 정보가 여기에 보입니다.'))); return; }
    const fixed = a.source === 'builtin';
    const set = (field) => (value) => op('asset.metadata_edit', { asset: a.id, field, value });
    const words = (field) => { const label = FIELD_NAMES()[field]; return fixed ? null : row(label, textField({ value: a[field], testid: `asset-${field}`, onChange: set(field) })); };
    const catalog = fixed ? note(t('Catalog', '카탈로그'), placeName(a.catalog)) : row(t('Catalog', '카탈로그'), select({ value: a.catalog, options: [['', t('Unassigned', '미지정')], ...paths.map((p) => [p, placeName(p)])], testid: 'asset-catalog', onChange: (p) => into([a.id], p) }));
    const tag = (name, i) => h('div', { className: `asset-tag${i === a.activeTag ? ' on' : ''}` }, icon('bookmark', 11), textField({ value: name, testid: `asset-tag-${i}`, onChange: (v) => op('asset.tag_rename', { index: i, name: v, asset: a.id }) }),
      h('button', { type: 'button', className: 'icon-btn', title: nameOf(getOp('asset.tag_remove')), dataset: { testid: `asset-tag-remove-${i}` }, onClick: () => op('asset.tag_remove', { index: i, asset: a.id }) }, icon('remove', 12)));
    const addTag = () => { op('asset.tag_add', { asset: a.id }); const f = details.querySelector('.asset-tag:last-child input'); f?.focus(); f?.select(); };
    replace(details,
      h('div', { className: 'asset-shown' }, assetPicture(a, app.doc)),
      fixed ? note(t('Name', '이름'), shownName(a)) : row(t('Name', '이름'), textField({ value: shownName(a), testid: 'asset-name', onChange: set('name') })),
      note(t('Kind', '종류'), kindName(a.kind)), note(t('Library', '라이브러리'), sourceName(a.source)), catalog, ...META_TEXTS.map(words),
      fixed ? null : button(t('Preview from the 3D View', '3D 뷰에서 미리보기'), () => op('asset.screenshot_preview', { asset: a.id }), { icon: 'camera', className: 'block', testid: 'asset-shot', title: nameOf(getOp('asset.screenshot_preview')) }),
      fixed ? null : h('div', { className: 'asset-tags' }, h('div', { className: 'asset-tags-head' }, h('span', null, t('Tags', '태그')), h('button', { type: 'button', className: 'icon-btn', title: nameOf(getOp('asset.tag_add')), dataset: { testid: 'asset-tag-add' }, onClick: addTag }, icon('add', 12))), ...a.tags.map(tag)),
      fixed ? h('div', { className: 'note-line' }, t('It comes with the program and cannot be changed.', '프로그램에 들어 있는 것이라 바꿀 수 없습니다.')) : null);
  }

  // ─────────────── the assets
  const card = (asset) => {
    const name = shownName(asset);
    return h('button', {
      type: 'button', className: 'asset-card', draggable: true, dataset: { testid: `asset-${asset.id}`, id: asset.id },
      title: [`${name} · ${kindName(asset.kind)}`, asset.description, t('Double-click to use, or drag it to where it goes', '더블 클릭으로 사용하거나 쓸 곳으로 끌어 놓기')].filter(Boolean).join('\n'),
      onDragstart: (e) => { if (!state.picked.includes(asset.id)) pick(asset.id); dragged = picked().map((a) => a.id); e.dataTransfer.setData(ASSET_MIME, JSON.stringify({ kind: 'asset', id: asset.id, ...(dragged.length > 1 ? { ids: dragged } : {}) })); e.dataTransfer.effectAllowed = 'copy'; },
      onDragend: () => { dragged = []; },
      onClick: (e) => pick(asset.id, e), onDblclick: () => use(asset),
      onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); if (!state.picked.includes(asset.id)) pick(asset.id); else { state.selected = asset.id; sync(); } openMenu(cardMenu(asset), e.clientX, e.clientY); },
    }, assetPicture(asset, app.doc), h('span', { className: 'asset-label' }, name), h('span', { className: 'asset-kind' }, icon(assetIcon(asset), 12), state.size === 'LIST' ? kindName(asset.kind) : null), state.size === 'LIST' ? h('span', { className: 'asset-place' }, placeName(asset.catalog)) : null);
  };
  function build() {
    const key = JSON.stringify([state.source, state.catalog, state.search, state.sort, state.size, state.kinds, getLanguage(), allAssets(ctx, 'file').map((a) => [a.id, a.name, a.catalog, a.tags, a.preview?.length ?? 0]), userStore.rev, app.doc.assetCatalogs, app.assetsRev ?? 0, app.canRun('asset.catalog_undo'), app.canRun('asset.catalog_redo')]);
    if (key === builtKey) { showDetails(); syncHeader(); return; }
    if (tree.editing() && app.widgetActive(tree.root)) return;
    builtKey = key;
    tree.update();
    items = visible();
    const there = new Set(items.map((a) => a.id));
    state.picked = state.picked.filter((id) => there.has(id));
    if (state.selected && !there.has(state.selected)) state.selected = state.picked.at(-1) ?? null;
    const at = grid.scrollTop;
    grid.classList.toggle('list', state.size === 'LIST');
    grid.style.setProperty('--asset-size', `${SIZES[state.size] ?? 24}px`);
    grid.replaceChildren(...items.map(card));
    if (!items.length) grid.append(h('div', { className: 'empty-note' }, inLibrary().length ? t('Nothing here fits the search, the kinds and the catalog chosen.', '고른 검색어·종류·카탈로그에 맞는 애셋이 없습니다.') : t('Nothing here yet. Mark something as an asset, or save it to My Library.', '아직 없습니다. 무엇이든 애셋으로 표시하거나 내 라이브러리에 저장하세요.')));
    grid.scrollTop = at;
    sync();
  }
  const empty = (e) => e.target === grid || e.target.closest('.empty-note');
  grid.addEventListener('pointerdown', (e) => { if (empty(e) && e.button === 0) { grid.focus(); selectAll([]); } });
  grid.addEventListener('contextmenu', (e) => { if (!empty(e)) return; e.preventDefault(); openMenu([...assetItems(), null, ...viewItems()], e.clientX, e.clientY); });
  build();

  // ─────────────── header
  const small = (testid, symbol, title, onClick) => h('button', { type: 'button', className: 'hdr-btn', title, dataset: { testid, extra: '' }, onClick }, icon(symbol, 13));
  const below = (items) => (e) => openMenuBelow(e.currentTarget, items());
  return {
    update: build,
    onKey(e) {
      const key = e.key.toLowerCase();
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
      const a = active();
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === 'a') selectAll(items.map((x) => x.id));
      else if (plain && key === 'a') selectAll(state.picked.length ? [] : items.map((x) => x.id));
      else if (plain && key === 'enter' && a) use(a);
      else if (plain && key === 'f2' && a && a.source !== 'builtin') renameAsset();
      else if (plain && key === 'f2' && state.catalog) tree.renameAt(state.catalog);
      else return false;
      return true;
    },
    header(hdr) {
      const menus = [menuTitle(t('View', '보기'), viewItems, 'asset-menu-view'), menuTitle(t('Select', '선택'), selectItems, 'asset-menu-select'), menuTitle(t('Catalog', '카탈로그'), () => tree.items(), 'asset-menu-catalogs'), menuTitle(t('Asset', '애셋'), assetItems, 'asset-menu-asset')];
      const short = menuTitle(t('Menu', '메뉴'), () => menus.map((m, i) => ({ label: m._menu.label, icon: ['eye', 'select', 'collection', 'bookmark'][i], items: m._menu.items })), 'asset-menu-short');
      short.classList.add('hdr-short');
      const useButton = button(t('Use', '사용'), () => { const a = active(); if (a) use(a); }, { testid: 'asset-use', icon: 'check', title: t('Use the chosen asset', '고른 애셋 사용') });
      const kinds = small('asset-kinds', 'filter', t('Show Kinds', '종류 고르기'), below(kindItems));
      const save = small('asset-save', 'save', t('Save the active object to My Library', '활성 오브젝트를 내 라이브러리에 저장'), () => { const o = activeObject(app.doc); if (op('asset.library_add', { id_type: 'OBJECT', id_name: o.id })) app.status(t(`${o.name} saved to My Library`, `${o.name}을(를) 내 라이브러리에 저장했습니다`)); });
      const remove = small('asset-remove', 'delete', t('Remove the chosen ones from My Library', '고른 항목을 내 라이브러리에서 제거'), () => op('asset.library_remove', { assets: picked().map((a) => a.id) }));
      const mark = small('asset-mark', 'bookmark', t('Mark as Asset', '애셋으로 표시'), (e) => { const list = markItems(); if (list.length) openMenuBelow(e.currentTarget, list); else app.status(t('What is active is an asset already', '활성인 것은 이미 애셋입니다')); });
      hdr.append(
        select({ value: state.source, options: SOURCES.map((id) => [id, sourceName(id)]), testid: 'asset-source', onChange: (v) => { state.source = v; state.catalog = null; build(); } }),
        short, h('span', { className: 'hdr-menus' }, menus),
        h('input', { className: 'hdr-search', placeholder: t('Search', '검색'), title: t('Names and tags', '이름과 태그'), value: state.search, dataset: { testid: 'asset-search' }, onInput: (e) => { state.search = e.target.value; build(); } }),
        kinds, small('asset-sort', 'sort', t('Sort By', '정렬'), below(sortItems)), small('asset-size', 'grid', t('Preview Size', '미리보기 크기'), below(sizeItems)), small('asset-import', 'import', t('Import Method', '가져오기 방법'), below(importItems)),
        useButton, small('asset-poses', 'pose-library', t('Pose Assets', '포즈 애셋'), below(() => posePaste(app))), mark, save, remove,
      );
      syncHeader = () => { useButton.disabled = !active(); remove.disabled = !picked().some((a) => a.source === 'user'); save.disabled = !activeObject(app.doc); kinds.classList.toggle('on', Boolean(state.kinds)); };
      syncHeader();
    },
    dispose() { root.remove(); },
    api: { state, visible, useAsset: use, getMaterial, pick, tree, items: () => items, menu: cardMenu, assetItems, viewItems, selectItems, build },
  };
}
