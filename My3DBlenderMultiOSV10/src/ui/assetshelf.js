// The asset shelf: a strip at the foot of the 3D view with what is wanted at hand in a mode, brushes while sculpting and painting, poses in Pose Mode.
// A click takes a brush or applies a pose; dragging a pose blends it in. It is opened by its tab, or from the View menu, and is remembered.
import { allAssets, shownAssets } from '../core/assets.js';
import { parentOf } from '../core/assetcatalogs.js';
import { activeBrushId, modeOfDoc } from '../core/brushes.js';
import { activeObject } from '../core/doc.js';
import { assetPicture, catalogName, shownName, useAsset } from './assetui.js';
import { userStore } from './assetstore.js';
import { h, replace } from './dom.js';
import { getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { openMenu, openMenuBelow } from './menus.js';
import { applyPose, poseAssetItems } from './poseassetui.js';
import { takeBrush } from './sessiontool.js';

const HEIGHT = { S: 98, M: 118, L: 154 };
const SIZES = { S: 44, M: 62, L: 98 };

export function createAssetShelf(app, root) {
  const body = h('div', { className: 'asset-shelf', dataset: { testid: 'asset-shelf' } });
  const tab = h('button', { type: 'button', className: 'shelf-tab', dataset: { testid: 'asset-shelf-tab' }, onClick: () => toggle(true) }, icon('up', 10), icon('ed-assets', 13));
  root.append(body, tab);
  // Typing in the search, and pressing things here, is nothing to the view below.
  for (const type of ['pointerdown', 'wheel', 'dblclick', 'contextmenu']) body.addEventListener(type, (e) => e.stopPropagation());
  const saved = () => (app.settings.assetShelf ??= { open: false, size: 'M', tabs: {} });
  let search = '';
  let key = '';

  /** What the mode asks for: 'POSE', a mode of brushes, or null. */
  const wanted = () => (app.doc.mode === 'POSE' && activeObject(app.doc)?.type === 'ARMATURE' ? 'POSE' : modeOfDoc(app.doc));
  function list(mode) {
    const all = allAssets(app.ctx).filter((a) => (mode === 'POSE' ? a.kind === 'POSE' : a.kind === 'BRUSH' && a.mode === mode));
    // A brush of the user's library that is in the file already is shown once.
    const here = new Set((app.doc.brushes ?? []).map((b) => b.assetKey).filter(Boolean));
    return all.filter((a) => !(a.source === 'user' && here.has(`BRUSH:${a.id}`)));
  }
  const toggle = (open = !saved().open) => { saved().open = open; app.saveSettings(); key = ''; update(); app.invalidate(); };
  const set = (name, v) => { saved()[name] = v; app.saveSettings(); key = ''; update(); };
  const inHand = (mode) => (mode === 'POSE' ? null : `brush:${activeBrushId(app.doc, mode)}`);

  const take = (asset, mode) => {
    if (asset.kind === 'POSE') { applyPose(app, asset); return; }
    if (asset.source === 'user') useAsset(app, asset); else { takeBrush(app.doc, mode, asset.brushId); app.invalidate(); }
    update();
  };
  /** Past a few pixels the drag of a pose goes over to blending it in, which the view carries on. */
  const drag = (asset) => (e) => {
    if (e.button !== 0 || asset.kind !== 'POSE') return;
    const win = root.ownerDocument.defaultView;
    const from = [e.clientX, e.clientY];
    const end = () => { win.removeEventListener('pointermove', move, true); win.removeEventListener('pointerup', end, true); };
    const move = (m) => { if (Math.hypot(m.clientX - from[0], m.clientY - from[1]) < 8) return; end(); blended = app.blendPose?.(asset); };
    blended = false;
    win.addEventListener('pointermove', move, true);
    win.addEventListener('pointerup', end, true);
  };
  let blended = false;
  const card = (asset, mode) => h('button', {
    type: 'button', className: `asset-card${inHand(mode) === asset.id ? ' on' : ''}`, dataset: { testid: `shelf-${asset.id}`, id: asset.id },
    title: mode === 'POSE' ? `${shownName(asset)}\n${t('Click to apply, drag to blend', '누르면 적용, 끌면 섞기')}` : shownName(asset),
    onPointerdown: drag(asset), onClick: () => { if (blended) { blended = false; return; } take(asset, mode); },
    onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); openMenu(mode === 'POSE' ? poseAssetItems(app, asset) : [{ label: t('Take Up the Brush', '브러시 들기'), icon: 'check', onClick: () => take(asset, mode) }, null, ...sizeItems()], e.clientX, e.clientY); },
  }, assetPicture(asset, app.doc), h('span', { className: 'asset-label' }, shownName(asset)));
  const sizeItems = () => [['S', t('Small', '작게')], ['M', t('Medium', '보통')], ['L', t('Large', '크게')]].map(([id, label]) => ({ label, icon: 'grid', checked: (saved().size ?? 'M') === id, testid: `shelf-size-${id}`, onClick: () => set('size', id) }));

  function update() {
    const mode = wanted();
    const open = Boolean(mode && saved().open);
    root.style.setProperty('--shelf', open ? `${HEIGHT[saved().size] ?? HEIGHT.M}px` : '0px');
    body.style.display = open ? '' : 'none';
    tab.style.display = mode && !open ? '' : 'none';
    tab.title = mode === 'POSE' ? t('Show the poses', '포즈 펼치기') : t('Show the brushes', '브러시 펼치기');
    if (!open) { key = ''; return; }
    const assets = list(mode);
    const now = JSON.stringify([mode, search, saved(), getLanguage(), inHand(mode), assets.filter((a) => a.source !== 'builtin').map((a) => [a.id, a.name, a.catalog, a.preview?.length]), userStore.rev, app.assetsRev ?? 0]);
    if (now === key) return;
    key = now;
    // The tabs are the catalogs the assets are in, without what all of them share.
    const paths = [...new Set(assets.map((a) => a.catalog))].sort();
    let common = paths.length > 1 ? paths[0] : '';
    while (common && !paths.every((p) => p === common || p.startsWith(`${common}/`))) common = parentOf(common);
    const tabName = (p) => (p === common ? t('Others', '그 밖') : p.slice(common ? common.length + 1 : 0).split('/').map(catalogName).join(' / ') || t('Unassigned', '미지정'));
    const at = paths.includes(saved().tabs?.[mode]) ? saved().tabs[mode] : null;
    const go = (p) => { (saved().tabs ??= {})[mode] = p; app.saveSettings(); key = ''; update(); };
    const choices = [[null, t('All', '전체')], ...(paths.length > 1 ? paths.map((p) => [p, tabName(p)]) : [])];
    const tabs = h('div', { className: 'shelf-tabs' }, choices.map(([p, name]) => h('button', { type: 'button', className: `shelf-cat${at === p ? ' on' : ''}`, dataset: { testid: `shelf-cat-${p ?? 'all'}` }, onClick: () => go(p) }, name)));
    const pick = h('button', { type: 'button', className: 'shelf-cat on shelf-pick', dataset: { testid: 'shelf-pick' }, onClick: (e) => openMenuBelow(e.currentTarget, choices.map(([p, name]) => ({ label: name, icon: p === null ? 'library' : 'collection', checked: at === p, onClick: () => go(p) }))) }, h('span', null, choices.find(([p]) => p === at)[1]), icon('down', 9));
    const field = h('input', { className: 'hdr-search', placeholder: t('Search', '검색'), value: search, dataset: { testid: 'shelf-search' }, onInput: (e) => { search = e.target.value; fill(); } });
    field.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { search = field.value = ''; fill(); field.blur(); } });
    const tool = (testid, symbol, title, onClick) => h('button', { type: 'button', className: 'icon-btn', title, dataset: { testid }, onClick }, icon(symbol, 12));
    const head = h('div', { className: 'shelf-head' }, tabs, pick, h('span', { className: 'hdr-fill' }), field, tool('shelf-size', 'grid', t('Preview size', '미리보기 크기'), (e) => openMenuBelow(e.currentTarget, sizeItems())), tool('shelf-close', 'down', t('Hide the shelf', '선반 접기'), () => toggle(false)));
    const grid = h('div', { className: 'shelf-grid' });
    grid.addEventListener('wheel', (e) => { if (grid.scrollWidth > grid.clientWidth && !e.deltaX) { grid.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    const fill = () => {
      const shown = shownAssets(assets, { search, catalog: at, language: getLanguage() });
      const left = grid.scrollLeft;
      replace(grid, ...shown.map((a) => card(a, mode)), shown.length ? null : h('div', { className: 'empty-note' }, mode === 'POSE' && !assets.length ? t('No poses yet: Pose › Create Pose Asset keeps the one shown.', '아직 포즈가 없습니다. 포즈 › 포즈 애셋 만들기로 지금 자세를 저장하세요.') : t('Nothing found', '찾은 것이 없습니다')));
      grid.scrollLeft = left;
    };
    const left = body.querySelector('.shelf-grid')?.scrollLeft ?? 0;
    const typing = body.contains(root.ownerDocument.activeElement) && root.ownerDocument.activeElement.tagName === 'INPUT';
    body.style.setProperty('--asset-size', `${SIZES[saved().size] ?? SIZES.M}px`);
    replace(body, head, grid);
    fill();
    grid.scrollLeft = left;
    if (typing) { field.focus(); field.setSelectionRange(search.length, search.length); }
    fit();
  }
  /** Where the tabs have no room one button stands for them. */
  const fit = () => { const tabs = body.querySelector('.shelf-tabs'); if (!tabs) return; body.classList.remove('few'); if (tabs.scrollWidth > tabs.clientWidth + 1) body.classList.add('few'); };
  new ResizeObserver(fit).observe(body);
  update();
  return {
    update, toggle, wanted,
    menuItems: () => (wanted() ? [{ label: t('Asset Shelf', '애셋 선반'), icon: 'ed-assets', checked: saved().open, testid: 'view-asset-shelf', onClick: () => toggle() }] : []),
  };
}
