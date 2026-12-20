// What the asset browser, the asset shelf, the library panel and the menus of other editors have in common about assets: their pictures, how one is
// used, menus of node groups by catalog, and the preview taken from the 3D view.
import { ASSET_KINDS, MARKABLE, allAssets, assetName, assetPreview, findAsset, userAssets } from '../core/assets.js';
import { inSlices, lightAsset } from '../core/assetlight.js';
import { changeAsset } from '../core/assetops.js';
import { catalogTree } from '../core/assetcatalogs.js';
import { ESSENTIAL_BRUSHES } from '../core/brushes.js';
import { activeObject, getObject, selectOnly, selectedObjects } from '../core/doc.js';
import { getOp, register } from '../core/ops.js';
import { bool, given } from '../core/opprops.js';
import { rowsFor } from '../core/outlinerops.js';
import { refusal, takesIn, thingOfRow } from '../core/treedrop.js';
import { groupKind } from '../core/treegroups.js';
import { spaceOf } from '../core/treespace.js';
import { userStore } from './assetstore.js';
import { h } from './dom.js';
import { addEnumNames, getLanguage, nameOf, t } from './i18n.js';
import { icon, iconNames } from './icons.js';
import { PICTURES } from './imagefiles.js';
import { applyPose } from './poseassetui.js';

addEnumNames({ APPEND_REUSE: ['Append (Reuse Data)', '덧붙이기 (데이터 재사용)'], description: ['Description', '설명'], author: ['Author', '만든이'], license: ['License', '라이선스'], copyright: ['Copyright', '저작권'], name: ['Name', '이름'] });

export const ASSET_MIME = 'application/x-my3d-library';
export const kindName = (kind) => t(...ASSET_KINDS[kind]);
export const shownName = (asset) => assetName(asset, getLanguage());
export const sourceName = (source) => ({ all: t('All Libraries', '모든 라이브러리'), builtin: t('Built-in', '기본 제공'), file: t('Current File', '현재 파일'), user: t('My Library', '내 라이브러리') })[source];

const CATALOG_KO = {
  Metal: '금속', Glass: '유리', Plastic: '플라스틱', Matte: '무광', Light: '빛', Shapes: '도형', Stage: '무대', Poses: '포즈', File: '파일', 'My Library': '내 라이브러리', Brushes: '브러시',
  'Mesh Sculpt': '메시 스컬프트', General: '일반', 'Add & Subtract': '더하고 빼기', Contrast: '대비', Transform: '변형', Utilities: '도구', Paint: '칠', Simulation: '시뮬레이션',
  'Mesh Vertex Paint': '버텍스 페인트', 'Mesh Weight Paint': '웨이트 페인트', 'Mesh Texture Paint': '텍스처 페인트', 'UV Sculpt': 'UV 스컬프트', 'Curve Sculpt': '커브 스컬프트',
};
export const catalogName = (name) => t(name, CATALOG_KO[name] ?? name);

// ─────────────── pictures

const BRUSH_TYPE = new Map(ESSENTIAL_BRUSHES.map((b) => [b.id, b.values.type]));
let known = null;
/** The icon of an asset: a brush has that of what it does. */
export function assetIcon(asset) {
  if (asset.kind !== 'BRUSH') return ASSET_KINDS[asset.kind]?.[2] ?? 'ed-assets';
  const type = asset.block?.values?.type ?? asset.brush?.values?.type ?? BRUSH_TYPE.get(asset.brushId);
  const name = `${asset.mode === 'SCULPT' ? 'sb' : 'pb'}-${type}`;
  return (known ??= new Set(iconNames())).has(name) ? name : 'tool-brush';
}
const DRAWN = ['OBJECT', 'COLLECTION', 'MATERIAL', 'WORLD', 'POSE'];

const pictures = new Map();
const queue = [];
let working = false;
export const forgetPictures = () => pictures.clear();
// One at a time, in idle moments; they are kept for the session. What is large is made light first, a little at a time.
function pump() {
  if (working || !queue.length) return;
  working = true;
  setTimeout(async () => {
    const { asset, canvas, doc } = queue.shift();
    try {
      if (canvas.isConnected) {
        const light = pictures.has(asset.id) ? null : await inSlices(lightAsset(asset, doc), () => canvas.isConnected);
        if (light) pictures.set(asset.id, assetPreview(light));
        draw(canvas, pictures.get(asset.id));
      }
    } catch { /* a picture is a nicety */ }
    working = false;
    pump();
  }, 0);
}
const draw = (canvas, p) => { if (p) canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.rgba), p.width, p.height), 0, 0); };
/** The picture of an asset: its own preview, one drawn of it, or the icon of what it is. */
export function assetPicture(asset, doc) {
  if (asset.preview) return h('img', { className: 'asset-pic', src: asset.preview, alt: '', draggable: false });
  if (!DRAWN.includes(asset.kind)) return h('span', { className: 'asset-pic icon-pic' }, icon(assetIcon(asset), 34));
  const canvas = h('canvas', { className: 'asset-pic', width: 72, height: 72 });
  if (pictures.has(asset.id)) draw(canvas, pictures.get(asset.id)); else { queue.push({ asset, canvas, doc }); pump(); }
  return canvas;
}

// ─────────────── using

/** How assets are brought in, as it is set in the asset browser. */
export const importMethod = (app) => app.settings.assetImport ?? 'APPEND_REUSE';
/** Uses an asset, where it was dropped ({ point, objectId }) or at the cursor. */
export function useAsset(app, asset, drop = null, props = {}) {
  if (asset.kind === 'POSE') return applyPose(app, asset);
  const doc = app.doc;
  const at = { asset: asset.id, import_method: importMethod(app), instance: Boolean(app.settings.assetInstance), ...props };
  if (drop?.point) at.location = drop.point;
  if (drop?.objectId && ['MATERIAL', 'NODETREE', 'ACTION'].includes(asset.kind)) { at.object = drop.objectId; if (doc.mode === 'OBJECT') selectOnly(doc, getObject(doc, drop.objectId)); }
  if (!app.op('asset.use', at)) return false;
  const n = [assetName(asset, 'en'), assetName(asset, 'ko')];
  app.status(asset.kind === 'BRUSH' ? t(`${n[0]} in hand`, `${n[1]} 브러시를 들었습니다`) : t(`${n[0]} added`, `${n[1]} 추가됨`));
  return true;
}

// ─────────────── node groups in menus

const isGroup = (kind) => (a) => a.kind === 'NODETREE' && groupKind((a.block ?? a.pack.blocks.NODETREE.find((g) => g.id === a.pack.picked[0][1])).graph?.kind ?? 'SHADER') === kind;
export const libraryGroups = (app, kind) => userAssets(app.ctx.library).filter(isGroup(kind));
/** Node groups of a kind that are assets: of the file (`file`) and of the user's library, as menu rows sorted into their catalogs. */
export function groupRows(app, kind, pick, { file = true, testid = 'asset-group' } = {}) {
  const list = [...(file ? allAssets(app.ctx, 'file') : []), ...userAssets(app.ctx.library)].filter(isGroup(kind));
  if (!list.length) return [];
  const row = (a) => ({ label: shownName(a), icon: a.source === 'user' ? 'library' : 'mod-nodes', testid: `${testid}-${shownName(a)}`, onClick: () => pick(a) });
  const rows = (nodes) => nodes.map((n) => ({ label: catalogName(n.name), icon: 'collection', testid: `${testid}-cat-${n.path}`, items: [...rows(n.children), ...list.filter((a) => a.catalog === n.path).map(row)] }));
  return [...rows(catalogTree(list.map((a) => a.catalog))), ...list.filter((a) => !a.catalog).map(row)];
}
export const ROWS_MIME = 'text/x-my3d-rows';
const isPicture = (name) => PICTURES.includes(name.split('.').pop().toLowerCase());
/**
 * Lets assets, things dragged from the outliner and picture files be dropped on a node editor. `place(event)` gives where in the tree, after making this
 * editor the one operators work on; `done()` is called when something was put there.
 */
export function acceptDrops(app, root, place, done) {
  const { ctx } = app;
  const has = (e, type) => Boolean(e.dataTransfer?.types?.includes(type));
  root.addEventListener('dragover', (e) => { if (![ASSET_MIME, ROWS_MIME, 'Files'].some((x) => has(e, x))) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  root.addEventListener('drop', (e) => {
    const data = (type) => { try { return JSON.parse(e.dataTransfer?.getData(type) || 'null'); } catch { return null; } };
    const take = () => { e.preventDefault(); e.stopPropagation(); return place(e); };
    const item = data(ASSET_MIME);
    if (item?.kind === 'asset') {
      const at = take();
      (item.ids ?? [item.id]).forEach((id, i) => { if (app.op('asset.use', { asset: id, import_method: importMethod(app), in_tree: true, x: at.x, y: at.y + i * 160 })) done(); });
      return;
    }
    const keys = data(ROWS_MIME);
    if (keys) {
      const at = take();
      const tree = spaceOf(ctx)?.kind;
      const takes = takesIn(tree, ctx.nodeSpace?.state.tree);
      const things = rowsFor(ctx, keys).map(thingOfRow).filter((x) => x && takes[x[0]]);
      if (!things.length) { const { en, ko } = refusal(tree); app.status(t(en, ko), true); return; }
      things.forEach(([kind, id], i) => { if (app.op(takes[kind], { name: id, x: at.x, y: at.y + i * 160 })) done(); });
      return;
    }
    // Pictures from the computer become images of the file; anything else is for the window.
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => isPicture(f.name));
    if (!files.length || files.length !== e.dataTransfer.files.length) return;
    const at = take();
    const tree = spaceOf(ctx)?.kind;
    if (!tree) { const { en, ko } = refusal(null); app.status(t(en, ko), true); return; }
    ctx.dropped = (async () => {
      const made = await app.imageFiles.add(await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
      place(e);
      if (made.length && app.op('node.add_image', { images: made.map((x) => x.id), ...at })) done();
    })().catch((error) => app.showError(t('Could not import the file', '파일을 가져올 수 없습니다'), error?.message ?? error));
  });
}
/** The rows of a modifier menu for geometry node groups: of the file's assets and of the user's library. */
export function modifierGroupMenu(app) {
  const rows = groupRows(app, 'GEOMETRY', (a) => useAsset(app, a, { objectId: activeObject(app.doc)?.id }), { testid: 'add-mod-group' });
  return rows.length ? [null, { label: t('Node Groups', '노드 그룹'), icon: 'mod-nodes', testid: 'add-mod-groups', items: rows }] : [];
}

// ─────────────── marking, from the menus of other editors

/** Marking things ([kind, block]) as assets or no longer, as far as it applies. */
export function markRows(app, list, props, op = (id, p) => app.op(id, p)) {
  const row = (id, more, label, symbol) => ({ label: label ?? nameOf(getOp(id)), icon: symbol ?? getOp(id).icon, op: id, testid: `${id}${more ? '-keep' : ''}`, onClick: () => op(id, { ...props, ...more }) });
  return [
    ...(list.some(([kind, x]) => MARKABLE.includes(kind) && !x.asset) ? [row('asset.mark')] : []),
    ...(list.some(([, x]) => x.asset) ? [row('asset.clear', null, undefined, 'unlink'), row('asset.clear', { set_fake_user: true }, t('Clear Asset, Keep It in the File', '애셋 표시만 해제하고 파일에 남기기'), 'shield')] : []),
  ];
}
export const objectAssetItems = (app) => {
  const picked = selectedObjects(app.doc);
  const o = activeObject(app.doc);
  return [...markRows(app, (picked.length ? picked : [o].filter(Boolean)).map((x) => ['OBJECT', x]), {}), ...(o ? [{ label: nameOf(getOp('asset.library_add')), icon: 'save', op: 'asset.library_add', onClick: () => app.op('asset.library_add', { id_type: 'OBJECT', id_name: o.id }) }] : [])];
};

// ─────────────── the preview taken from the 3D view

/** Drag a rectangle over a view; `done([x1, y1], [x2, y2])` in its own pixels. Esc or the right button leaves it. */
function dragRectangle(root, square, done) {
  const box = h('div', { className: 'shot-box' });
  const cover = h('div', { className: 'shot-cover', dataset: { testid: 'shot-cover' } }, box);
  const win = root.ownerDocument.defaultView;
  let from = null;
  let to = null;
  const at = (e) => { const r = cover.getBoundingClientRect(); return [Math.max(0, Math.min(r.width, e.clientX - r.left)), Math.max(0, Math.min(r.height, e.clientY - r.top))]; };
  const end = (ok) => { win.removeEventListener('keydown', key, true); cover.remove(); if (ok) done(from, to); };
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } };
  win.addEventListener('keydown', key, true);
  cover.addEventListener('contextmenu', (e) => e.preventDefault());
  cover.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (e.button !== 0) { end(false); return; } cover.setPointerCapture(e.pointerId); from = to = at(e); });
  cover.addEventListener('pointermove', (e) => {
    if (!from) return;
    to = at(e);
    if (square) { const k = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])); to = [0, 1].map((i) => from[i] + Math.sign(to[i] - from[i] || 1) * k); }
    Object.assign(box.style, { display: 'block', left: `${Math.min(from[0], to[0])}px`, top: `${Math.min(from[1], to[1])}px`, width: `${Math.abs(to[0] - from[0])}px`, height: `${Math.abs(to[1] - from[1])}px` });
  });
  cover.addEventListener('pointerup', () => { if (from) end(Math.abs(to[0] - from[0]) > 3 && Math.abs(to[1] - from[1]) > 3); });
  root.append(cover);
}
const PICTURE = 256;
async function cut(view, p1, p2, square) {
  const image = new Image();
  image.src = view.api.capture();
  await image.decode();
  const k = image.width / view.api.width();
  let [x, y] = [0, 1].map((i) => Math.min(p1[i], p2[i]));
  let [w, H] = [0, 1].map((i) => Math.abs(p1[i] - p2[i]));
  if (square) w = H = Math.max(w, H);
  // Kept inside the view: nothing else is in the picture.
  w = Math.min(w, image.width / k); H = Math.min(H, image.height / k);
  if (square) w = H = Math.min(w, H);
  x = Math.max(0, Math.min(x, image.width / k - w)); y = Math.max(0, Math.min(y, image.height / k - H));
  const scale = Math.min(1, PICTURE / (Math.max(w, H) * k));
  const c = h('canvas', { width: Math.max(1, Math.round(w * k * scale)), height: Math.max(1, Math.round(H * k * scale)) });
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, x * k, y * k, w * k, H * k, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
/** Gives an asset a picture, or takes it away with ''. */
export function setPreview(app, asset, url) {
  const { ctx } = app;
  const put = (item) => { if (!url && !item.preview) return false; if (url) item.preview = url; else delete item.preview; return true; };
  if (asset.source === 'file') { if (!put(asset.block)) return false; app.commit(t('Preview', '미리보기')); return true; }
  const done = changeAsset(ctx, asset, (meta, item) => put(item));
  if (done) app.invalidate();
  return done;
}

export function registerAssetUi(app) {
  const { ctx } = app;
  ctx.library = userStore;
  // What is kept is written a moment after it is shown.
  userStore.onChange = () => ctx.refreshAssets();
  userStore.onTrouble = (error) => app.status(error?.name === 'QuotaExceededError' ? t('My Library is full: the last change was not kept', '내 라이브러리가 가득 찼습니다: 마지막 변경은 저장되지 않았습니다') : t(`My Library could not be written: ${error?.message ?? error}`, `내 라이브러리에 쓸 수 없습니다: ${error?.message ?? error}`), true);
  userStore.ready.then(() => { if (userStore.leftBehind) app.status(t('Some assets of an earlier version could not be moved into My Library; they are kept, and it is tried again next time', '이전 버전의 애셋 일부를 내 라이브러리로 옮기지 못했습니다. 그대로 두었으며 다음에 다시 시도합니다'), true); });
  ctx.refreshAssets = () => { forgetPictures(); app.assetsRev = (app.assetsRev ?? 0) + 1; app.invalidate(); };
  const meant = (p = {}) => findAsset(ctx, p.asset || ctx.activeAsset);
  const spot = (name) => ({ name, type: 'any', def: null, hidden: true });
  register({
    id: 'asset.screenshot_preview', en: 'Capture Screenshot Preview', ko: '3D 뷰에서 미리보기 찍기', icon: 'camera', category: 'asset', undo: false,
    props: [spot('p1'), spot('p2'), bool('force_square', 'Force Square', '정사각형으로', true), given('asset')],
    poll: () => Boolean(meant()) && meant().source !== 'builtin',
    // p1 and p2 are in pixels of the 3D view, from its top left.
    exec: (c, p) => {
      const asset = meant(p);
      const no = (code, en, ko) => { ctx.problem = { code, en, ko }; return 'CANCELLED'; };
      if (!asset || asset.source === 'builtin') return no('READ_ONLY', 'Choose an asset of the file or of My Library', '현재 파일이나 내 라이브러리의 애셋을 고르세요');
      const view = app.editorsOf('view3d')[0];
      if (!view) return no('NO_VIEW', 'Open a 3D view first', '먼저 3D 뷰를 여세요');
      const take = (a, b) => { ctx.shot = cut(view, a, b, p.force_square).then((url) => { const now = findAsset(ctx, asset.id); if (now && setPreview(app, now, url)) app.status(t(`${shownName(now)} has a new preview`, `${shownName(now)}의 미리보기를 바꿨습니다`)); }).catch((e) => app.status(e.message, true)); };
      if (p.p1 && p.p2) { take(p.p1, p.p2); return undefined; }
      dragRectangle(view.api.root(), p.force_square, take);
      setTimeout(() => app.status(t('Drag a rectangle in the 3D view · Esc to leave', '3D 뷰에서 사각형을 끌어 그리세요 · Esc 로 그만두기')), 0);
      return undefined;
    },
  });
}
