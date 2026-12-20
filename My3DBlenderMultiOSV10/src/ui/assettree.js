// The tree of catalogs at the left of the asset browser: choosing, folding, naming in place, moving by dragging, dropping assets into.
import { allAssets } from '../core/assets.js';
import { catalogTree, isInside, leafOf, parentOf } from '../core/assetcatalogs.js';
import { ASSET_MIME, catalogName } from './assetui.js';
import { h, replace } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { openMenu } from './menus.js';

const CATALOG_MIME = 'application/x-my3d-catalog';
// What is being dragged cannot be read from the event while it goes over things.
let carried = null;

/** `host`: { state, select(catalog), dragged() → ids of assets on their way, build() } */
export function createCatalogTree(app, host) {
  const { state } = host;
  const { ctx } = app;
  const list = h('div', { className: 'asset-tree', role: 'tree' });
  const bar = h('div', { className: 'asset-bar' });
  const root = h('div', { className: 'asset-side', dataset: { testid: 'asset-catalogs' } }, bar, list);
  let editing = null;
  let held = { file: [], user: [], builtin: [] };
  const shows = (source) => state.source === 'all' || state.source === source;

  const read = () => {
    const of = (source) => (shows(source) ? allAssets(ctx, source).map((a) => a.catalog).filter(Boolean) : []);
    held = {
      builtin: of('builtin'),
      file: shows('file') ? [...(app.doc.assetCatalogs ?? []).map((c) => c.path), ...of('file')] : [],
      user: shows('user') ? [...ctx.library.catalogs().map((c) => c.path), ...of('user')] : [],
    };
  };
  /** Which library's catalog a row is: the one it can be edited in, null for those that come with the program. */
  const ownerOf = (path) => (held.file.some((p) => isInside(p, path)) ? 'LOCAL' : held.user.some((p) => isInside(p, path)) ? 'USER' : null);
  const isOpen = (path) => state.open[path] ?? !path.startsWith('Brushes');

  const op = (id, props) => app.op(`asset.${id}`, props);
  const renameAt = (path) => { if (ownerOf(path)) { editing = path; show(); } };
  const add = (path = '') => {
    const library = path ? ownerOf(path) : null;
    if (!op('catalog_new', { parent_path: path, ...(library ? { library } : {}) }) || !ctx.newCatalog) return;
    for (let p = parentOf(ctx.newCatalog.path); p; p = parentOf(p)) state.open[p] = true;
    state.catalog = editing = ctx.newCatalog.path;
    host.build();
  };
  const rename = (path, name) => {
    editing = null;
    const library = ownerOf(path);
    const lists = library === 'USER' ? ctx.library.catalogs() : (app.doc.assetCatalogs ??= []);
    const id = lists.find((c) => c.path === path)?.id;
    if (name.trim() && name !== leafOf(path) && op('catalog_rename', { catalog_id: id ?? path, name, library }) && state.catalog === path) state.catalog = (id && lists.find((c) => c.id === id)?.path) ?? `${parentOf(path) ? `${parentOf(path)}/` : ''}${name.trim()}`;
    host.build();
  };
  const move = (path, into) => { if (op('catalog_move', { catalog_id: path, library: ownerOf(path), ...(into ? { parent_id: into } : {}) })) { const at = `${into ? `${into}/` : ''}${leafOf(path)}`; if (state.catalog === path) state.catalog = at; if (into) state.open[into] = true; } host.build(); };
  const remove = (path) => { if (op('catalog_delete', { catalog_id: path, library: ownerOf(path) }) && state.catalog && isInside(state.catalog, path)) state.catalog = null; host.build(); };
  const canDrop = (path) => {
    if (carried?.catalog) return carried.catalog !== path && !isInside(path ?? '', carried.catalog) && parentOf(carried.catalog) !== (path ?? '') && (!path || ownerOf(path) === ownerOf(carried.catalog));
    return host.dragged().length > 0 && path !== null;
  };

  const item = (id, props, label, symbol, more = {}) => ({ label, icon: symbol, op: `asset.${id}`, testid: `catalog-${id}`, onClick: () => { op(id, props); host.build(); }, ...more });
  const edits = () => {
    const rows = [
      app.canRun('asset.catalog_undo') && item('catalog_undo', {}, t('Undo Catalog Edits', '카탈로그 편집 취소'), 'undo'), app.canRun('asset.catalog_redo') && item('catalog_redo', {}, t('Redo Catalog Edits', '카탈로그 편집 다시 실행'), 'redo'),
      app.canRun('asset.catalogs_save') && item('catalogs_save', {}, t('Save Catalogs', '카탈로그 저장'), 'save'),
    ].filter(Boolean);
    return rows.length ? [null, ...rows] : [];
  };
  /** What can be done with a catalog: one that comes with the program only takes others in. */
  function items(path = state.catalog) {
    const own = path && ownerOf(path);
    const folds = path ? [] : [null, { label: t('Open All', '모두 펴기'), icon: 'add', onClick: () => { for (const p of all()) state.open[p] = true; host.build(); } }, { label: t('Fold All', '모두 접기'), icon: 'remove', onClick: () => { for (const p of all()) state.open[p] = false; host.build(); } }];
    return [
      { label: path ? t('New Catalog Inside', '이 안에 새 카탈로그') : t('New Catalog', '새 카탈로그'), icon: 'collection', testid: 'catalog-new', onClick: () => add(path || '') },
      ...(own ? [
        { label: t('Rename', '이름 바꾸기'), icon: 'rename', shortcut: 'F2', testid: 'catalog-rename', onClick: () => renameAt(path) },
        ...(parentOf(path) ? [{ label: t('Move to the Top', '맨 위로 옮기기'), icon: 'up', testid: 'catalog-top', onClick: () => move(path, '') }] : []),
        { label: t('Delete', '삭제'), icon: 'delete', testid: 'catalog-delete', onClick: () => remove(path) },
      ] : []),
      ...edits(), ...folds,
    ];
  }
  const all = () => [...new Set([...held.builtin, ...held.file, ...held.user].flatMap((p) => { const out = []; for (let x = p; x; x = parentOf(x)) out.push(x); return out; }))];

  /** `path`: of the catalog, '' for what is in none, null for everything. */
  const row = (path, label, symbol, depth, children = 0) => {
    const testid = `asset-cat-${path === null ? 'all' : path || 'unassigned'}`;
    const open = children && isOpen(path);
    const fold = children ? h('span', { className: 'asset-fold', title: open ? t('Fold', '접기') : t('Open', '펴기'), onClick: (e) => { e.stopPropagation(); state.open[path] = !open; host.build(); } }, icon(open ? 'down' : 'right', 9)) : h('span', { className: 'asset-fold' });
    const own = path ? ownerOf(path) : null;
    const el = h(editing === path && path ? 'div' : 'button', {
      type: 'button', role: 'treeitem', className: `asset-cat${state.catalog === path ? ' on' : ''}`, title: path || label, draggable: Boolean(own) && editing !== path, style: { paddingLeft: `${3 + depth * 11}px` }, dataset: { testid, path: path ?? undefined },
      onClick: () => host.select(path), onDblclick: () => { if (path) renameAt(path); },
      onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); if (path !== null) host.select(path); openMenu(items(path || null), e.clientX, e.clientY); },
      onDragstart: (e) => { e.stopPropagation(); carried = { catalog: path }; e.dataTransfer.setData(CATALOG_MIME, path); e.dataTransfer.effectAllowed = 'move'; },
      onDragend: () => { carried = null; },
    }, fold, icon(symbol, 13), editing === path && path ? nameField(path) : h('span', { className: 'asset-cat-name' }, label));
    target(el, path);
    return el;
  };
  const nameField = (path) => {
    const input = h('input', { className: 'asset-rename', value: leafOf(path), spellcheck: false, dataset: { testid: 'catalog-name' } });
    let over = false;
    const end = (ok) => { if (over) return; over = true; if (ok) rename(path, input.value); else { editing = null; host.build(); } };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); else if (e.key === 'Escape') end(false); });
    input.addEventListener('blur', () => end(true));
    for (const type of ['click', 'dblclick', 'pointerdown']) input.addEventListener(type, (e) => e.stopPropagation());
    setTimeout(() => { if (input.isConnected) { input.focus(); input.select(); } }, 0);
    return input;
  };
  /** Catalogs hang where they are let go; on the empty part below, or on All, they go to the top. */
  function target(el, path) {
    el.addEventListener('dragover', (e) => { if (!canDrop(path)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = carried?.catalog ? 'move' : 'copy'; el.classList.add('drop'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', (e) => {
      el.classList.remove('drop');
      const from = e.dataTransfer.getData(CATALOG_MIME);
      let ids = host.dragged();
      if (!from && !ids.length) try { const x = JSON.parse(e.dataTransfer.getData(ASSET_MIME)); ids = x.ids ?? [x.id]; } catch { return; }
      if (from) carried = { catalog: from };
      if (from && !canDrop(path)) return;
      e.preventDefault(); e.stopPropagation();
      if (from) move(from, path || ''); else if (path !== null) { op('catalog_assign', { assets: ids, catalog_id: path, ...(path && ownerOf(path) ? { library: ownerOf(path) } : {}) }); host.build(); }
      carried = null;
    });
  }
  target(list, null);
  list.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(items(null), e.clientX, e.clientY); });

  const rows = (nodes, depth) => nodes.flatMap((n) => [row(n.path, catalogName(n.name), 'collection', depth, n.children.length), ...(n.children.length && isOpen(n.path) ? rows(n.children, depth + 1) : [])]);
  const tool = (id, symbol, title, onClick, enabled) => h('button', { type: 'button', className: 'icon-btn', title, disabled: !enabled, dataset: { testid: `catalog-bar-${id}` }, onClick }, icon(symbol, 13));
  function show() {
    replace(bar,
      tool('new', 'add', t('New catalog', '새 카탈로그'), () => add(state.catalog && ownerOf(state.catalog) ? state.catalog : ''), true),
      tool('undo', 'undo', t('Undo catalog edits', '카탈로그 편집 취소'), () => { op('catalog_undo'); host.build(); }, app.canRun('asset.catalog_undo')), tool('redo', 'redo', t('Redo catalog edits', '카탈로그 편집 다시 실행'), () => { op('catalog_redo'); host.build(); }, app.canRun('asset.catalog_redo')),
      tool('save', 'save', t('Save the catalogs of My Library', '내 라이브러리의 카탈로그 저장'), () => { op('catalogs_save'); host.build(); }, app.canRun('asset.catalogs_save')));
    replace(list, row(null, t('All', '전체'), 'library', 0), ...rows(catalogTree([...held.builtin, ...held.file, ...held.user]), 0), row('', t('Unassigned', '미지정'), 'exclude', 0));
  }
  return {
    root, items, add, remove, renameAt, editing: () => editing !== null, ownerOf,
    /** Every catalog there is to put something into, for menus and drop-downs. */
    paths: () => { read(); return all().sort(); },
    update() {
      read();
      if (state.catalog && !all().includes(state.catalog)) state.catalog = null;
      show();
    },
  };
}
