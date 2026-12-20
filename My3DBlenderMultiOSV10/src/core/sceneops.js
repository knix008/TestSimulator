// Operators on what holds objects: collections, hiding, light linking, view layers and render views, scenes, worlds, copied materials, layers of cache
// files, and the rest of the line drawing tools.
import { readABCTransforms } from './alembic.js';
import { activeObject, addObject, defaultMaterial, getMaterial, getObject, isVisible, newId, selectedObjects, worldMatrix } from './doc.js';
import { activeLineStyle } from './freestyle.js';
import { addToSet, newSet, ownSet } from './keying.js';
import { freestyleOf } from './lineops.js';
import { defaultLineStyle } from './linestyle.js';
import { edgeKey, icoSphereMesh, selectedEdges, selectedFaces, v3 } from './mesh.js';
import { addLink, createNode, defaultWorldGraph } from './nodes.js';
import { active, bool, choice, freeName, given, hasActive, hasSelected, inObject, int } from './opprops.js';
import { makeSceneBeside } from './stripadd.js';
import { defaultCameraStereo, defaultStereo } from './views.js';
import { newScene, worldsOf } from './scenes.js';
import {
  activeLayer, childCollections, collectionTree, dropCollection, findCollection, layerFlag, linkObject, objectCollections, objectsIn, placeObject, rootCollection, setLayerFlag, unlinkObject, isSelectable,
} from './viewlayers.js';

// ─────────────── collections

/** Every collection as the menus count them: the scene's own first, then what is in it, and so on for each of those in turn. */
export function numberedCollections(doc) {
  const out = [rootCollection(doc)];
  const walk = (c, above) => { const inside = childCollections(doc, c.id).filter((x) => !above.has(x.id)); out.push(...inside); for (const x of inside) walk(x, new Set(above).add(x.id)); };
  walk(rootCollection(doc), new Set([rootCollection(doc).id]));
  return out;
}
export function newCollection(doc, name = 'Collection', parent = rootCollection(doc).id) {
  const col = { id: newId('col'), name: freeName(doc.collections.map((c) => c.name), name || 'Collection'), parent, hide: false, exclude: false };
  doc.collections.push(col);
  return col;
}
const named = (doc, name) => doc.collections.find((c) => c.id === name || c.name === name) ?? null;
/** Takes objects that are in no collection any more out of the selection: no view has them. */
function settleLoose(doc) {
  doc.selected = doc.selected.filter((id) => getObject(doc, id)?.collection !== null);
  if (getObject(doc, doc.activeId)?.collection === null) doc.activeId = doc.selected.at(-1) ?? null;
}

function registerCollections(register) {
  const which = given('collection');
  const op = (id, en, ko, props, exec, more = {}) => register({ id, en, ko, icon: 'collection', poll: hasSelected, props, exec, ...more });
  const chosen = (ctx, p) => named(ctx.doc, p.collection || ctx.doc.activeCollection);
  const count = (n) => (n ? undefined : 'CANCELLED');
  op('object.collection_add', 'Add to New Collection', '새 컬렉션에 넣기', [], (ctx) => { const col = newCollection(ctx.doc); linkObject(active(ctx), col.id); }, { poll: hasActive });
  op('object.collection_link', 'Link to Collection', '컬렉션에 연결', [which], (ctx, p) => { const col = chosen(ctx, p); return count(col && linkObject(active(ctx), col.id)); }, { poll: hasActive });
  op('object.collection_remove', 'Remove from Collection', '컬렉션에서 빼기', [which], (ctx, p) => { const col = chosen(ctx, p); const done = col && unlinkObject(active(ctx), col.id); settleLoose(ctx.doc); return count(done); }, { poll: hasActive, icon: 'remove' });
  op('object.collection_unlink', 'Unlink Collection', '컬렉션 풀기', [which], (ctx, p) => {
    const col = chosen(ctx, p);
    if (!col || col === rootCollection(ctx.doc)) return 'CANCELLED';
    for (const o of objectsIn(ctx.doc, col.id)) unlinkObject(o, col.id);
    dropCollection(ctx.doc, col.id);
    settleLoose(ctx.doc);
    return undefined;
  }, { poll: (ctx) => ctx.doc.collections.length > 1, icon: 'unlink' });
  op('object.collection_objects_select', 'Select Objects in Collection', '컬렉션의 오브젝트 선택', [which], (ctx, p) => {
    const col = chosen(ctx, p);
    const found = col ? objectsIn(ctx.doc, col.id).filter((o) => isVisible(ctx.doc, o) && isSelectable(ctx.doc, o)) : [];
    ctx.doc.selected = [...new Set([...ctx.doc.selected, ...found.map((o) => o.id)])];
    return count(found.length);
  }, { poll: inObject, icon: 'select' });
  const numbered = [int('collection_index', 'Collection', '컬렉션', -1, -1), bool('is_new', 'New', '새로'), given('new_collection_name')];
  const target = (ctx, p) => {
    const col = p.collection_index >= 0 ? numberedCollections(ctx.doc)[p.collection_index] : chosen(ctx, {});
    return col && p.is_new ? newCollection(ctx.doc, p.new_collection_name, col.id) : col;
  };
  op('object.link_to_collection', 'Link to Collection', '컬렉션에도 넣기', numbered, (ctx, p) => { const col = target(ctx, p); return count(col && selectedObjects(ctx.doc).filter((o) => linkObject(o, col.id)).length); }, { key: 'Shift+M' });
  op('object.move_to_collection', 'Move to Collection', '컬렉션으로 옮기기', numbered, (ctx, p) => {
    const col = target(ctx, p);
    if (!col) return 'CANCELLED';
    const list = selectedObjects(ctx.doc).filter((o) => o.collection !== col.id || o.links?.length);
    for (const o of list) placeObject(o, [col.id]);
    return count(list.length || p.is_new);
  });
  const own = (ctx, p) => { const mine = objectCollections(active(ctx)).filter((id) => id !== null); return p.collection ? mine.filter((id) => id === chosen(ctx, p)?.id) : mine; };
  const grouped = (ctx) => hasSelected(ctx) && hasActive(ctx);
  op('collection.objects_add_active', "Add Selected to Active Object's Collections", '선택한 것을 활성 오브젝트의 컬렉션에 넣기', [which], (ctx, p) => count(selectedObjects(ctx.doc).filter((o) => o !== active(ctx)).reduce((n, o) => n + own(ctx, p).filter((id) => linkObject(o, id)).length, 0)), { poll: grouped });
  op('collection.objects_remove_active', 'Remove Selected from Active Collections', '선택한 것을 활성 오브젝트의 컬렉션에서 빼기', [which], (ctx, p) => { const ids = own(ctx, p); const n = selectedObjects(ctx.doc).reduce((sum, o) => sum + ids.filter((id) => unlinkObject(o, id)).length, 0); settleLoose(ctx.doc); return count(n); }, { poll: grouped, icon: 'remove' });
  op('collection.objects_remove', 'Remove from Collection', '컬렉션에서 빼기', [which], (ctx, p) => { const col = chosen(ctx, p); const n = col ? selectedObjects(ctx.doc).filter((o) => unlinkObject(o, col.id)).length : 0; settleLoose(ctx.doc); return count(n); }, { icon: 'remove' });
  op('collection.objects_remove_all', 'Remove from All Collections', '모든 컬렉션에서 빼기', [], (ctx) => { for (const o of selectedObjects(ctx.doc)) placeObject(o, []); settleLoose(ctx.doc); }, { icon: 'remove' });
}

// ─────────────── hiding

/** Shows one collection, with what it is in, and hides the others in the view layer. `extend`: the others stay, and one that shows is hidden. */
export function isolateCollection(doc, id, { extend = false, flag = 'hide' } = {}) {
  const root = rootCollection(doc).id;
  const shown = (x, seen = new Set([x])) => { const c = findCollection(doc, x); if (x === root) return true; if (!c || layerFlag(activeLayer(doc), x, flag)) return false; return [c.parent ?? root, ...(c.parents ?? [])].some((q) => !seen.has(q) && shown(q, new Set(seen).add(q))); };
  const above = (x, out = new Set()) => { const c = findCollection(doc, x); for (const q of c ? [c.parent, ...(c.parents ?? [])] : []) if (q && !out.has(q)) { out.add(q); above(q, out); } return out; };
  const below = collectionTree(doc, id);
  if (extend && shown(id)) { setLayerFlag(doc, id, flag, true); return; }
  if (!extend) for (const c of doc.collections) if (c.id !== root) setLayerFlag(doc, c.id, flag, true, { deep: false });
  for (const c of [...above(id), ...below]) setLayerFlag(doc, c, flag, false, { deep: false });
}

function registerHiding(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.${id}`, en, ko, icon: 'hide', poll: inObject, props, exec, ...more });
  op('hide_view_set', 'Hide Objects', '오브젝트 숨기기', [bool('unselected', 'Unselected', '선택하지 않은 것')], (ctx, p) => {
    const { doc } = ctx;
    const list = doc.objects.filter((o) => isVisible(doc, o) && doc.selected.includes(o.id) !== p.unselected);
    if (!list.length) return 'CANCELLED';
    for (const o of list) o.hide = true;
    const gone = new Set(list.map((o) => o.id));
    doc.selected = doc.selected.filter((id) => !gone.has(id));
    return undefined;
  }, { key: 'H' });
  op('hide_render_clear_all', 'Clear All Restrict Render', '렌더에서 숨긴 것 모두 보이기', [], (ctx) => { const list = ctx.doc.objects.filter((o) => o.hideRender); for (const o of list) o.hideRender = false; return list.length ? undefined : 'CANCELLED'; }, { icon: 'render' });
  op('isolate_type_render', 'Restrict Render Unselected', '선택하지 않은 같은 종류를 렌더에서 빼기', [], (ctx) => { for (const o of ctx.doc.objects) if (o.type === active(ctx).type && isVisible(ctx.doc, o)) o.hideRender = !ctx.doc.selected.includes(o.id); }, { poll: (ctx) => hasSelected(ctx) && hasActive(ctx), icon: 'render' });
  op('hide_collection', 'Hide Other Collections', '다른 컬렉션 숨기기', [int('collection_index', 'Collection', '컬렉션', -1, -1), bool('toggle', 'Toggle', '뒤집기'), bool('extend', 'Extend', '더하기')], (ctx, p) => {
    const col = p.collection_index < 0 ? findCollection(ctx.doc, ctx.doc.activeCollection) : numberedCollections(ctx.doc)[p.collection_index];
    if (!col) return 'CANCELLED';
    if (col === rootCollection(ctx.doc)) { for (const c of ctx.doc.collections) setLayerFlag(ctx.doc, c.id, 'hide', false); return undefined; }
    // `toggle` is taken and, as there, changes nothing: `extend` is what switches one and leaves the others.
    isolateCollection(ctx.doc, col.id, p);
    return undefined;
  }, { icon: 'collection' });
}

// ─────────────── light linking

export const LINK_KINDS = { receivers: ['Light Linking', '라이트 링킹'], blockers: ['Shadow Linking', '그림자 링킹'] };
export const linkList = (doc, obj, kind) => (doc.lightCollections ?? []).find((c) => c.id === obj?.lightLinking?.[kind]) ?? null;
function newLinkList(doc, obj, kind) {
  const list = (doc.lightCollections ??= []);
  const made = { id: newId('ll'), name: freeName(list.map((c) => c.name), `${LINK_KINDS[kind][0]} for ${obj.name}`), items: [] };
  list.push(made);
  obj.lightLinking = { ...obj.lightLinking, [kind]: made.id };
  return made;
}

function registerLightLinking(register) {
  const emitter = (ctx) => ['LIGHT', 'MESH', 'CURVE', 'SURFACE', 'TEXT', 'META'].includes(active(ctx)?.type) && inObject(ctx);
  const state = choice('link_state', 'Link State', '연결 상태', 'INCLUDE', ['INCLUDE', 'EXCLUDE']);
  for (const [kind, one, en, ko, many, koMany] of [['receivers', 'receiver', 'Receivers', '받는 것', 'New Light Linking Collection', '새 라이트 링킹 컬렉션'], ['blockers', 'blocker', 'Blockers', '막는 것', 'New Shadow Linking Collection', '새 그림자 링킹 컬렉션']]) {
    const op = (id, title, koTitle, props, exec, more = {}) => register({ id: `object.light_linking_${id}`, en: title, ko: koTitle, icon: 'light', poll: emitter, props, exec, ...more });
    op(`${one}_collection_new`, many, koMany, [], (ctx) => { newLinkList(ctx.doc, active(ctx), kind); }, { icon: 'new' });
    op(`${kind}_link`, `Link ${en} to Emitter`, `${ko}을 조명에 연결`, [state], (ctx, p) => {
      const picked = selectedObjects(ctx.doc).filter((o) => o !== active(ctx));
      if (!picked.length) return 'CANCELLED';
      const list = linkList(ctx.doc, active(ctx), kind) ?? newLinkList(ctx.doc, active(ctx), kind);
      for (const o of picked) { const known = list.items.find((i) => i.object === o.id); if (known) known.state = p.link_state; else list.items.push({ object: o.id, state: p.link_state }); }
      return undefined;
    }, { icon: 'link', poll: (ctx) => emitter(ctx) && ctx.doc.selected.some((id) => id !== ctx.doc.activeId) });
    op(`${kind}_select`, `Select Light Linking ${en}`, `${ko} 선택`, [], (ctx) => {
      const ids = linkList(ctx.doc, active(ctx), kind).items.flatMap((i) => (i.collection ? objectsIn(ctx.doc, i.collection, true).map((o) => o.id) : [i.object])).filter((id) => getObject(ctx.doc, id));
      ctx.doc.selected = [...new Set([...ctx.doc.selected, ...ids])];
    }, { icon: 'select', poll: (ctx) => emitter(ctx) && Boolean(linkList(ctx.doc, active(ctx), kind)) });
  }
  register({ id: 'object.light_linking_unlink_from_collection', en: 'Remove From Light Linking Collection', ko: '라이트 링킹 컬렉션에서 빼기', icon: 'remove', poll: emitter, props: [choice('kind', 'Kind', '종류', 'receivers', Object.keys(LINK_KINDS)), int('index', 'Index', '순서', 0, 0)],
    exec: (ctx, p) => (linkList(ctx.doc, active(ctx), p.kind)?.items.splice(p.index, 1).length ? undefined : 'CANCELLED') });
}

// ─────────────── view layers and render views

export const VIEW_LAYER_TYPES = ['NEW', 'COPY', 'EMPTY'];
const freshLayer = (name) => ({ id: newId('vl'), name, use: true, samples: 0, usePass: { combined: true, z: false, normal: false } });
export function addViewLayer(doc, type = 'NEW') {
  const from = activeLayer(doc);
  const taken = new Set(doc.viewLayers.map((l) => l.name));
  let name = 'ViewLayer';
  for (let i = 1; taken.has(name); i++) name = `ViewLayer_${String(i).padStart(3, '0')}`;
  const layer = type === 'COPY' && from ? { ...structuredClone(from), id: newId('vl'), name } : freshLayer(name);
  doc.viewLayers.push(layer);
  if (type === 'EMPTY') for (const c of childCollections(doc, rootCollection(doc).id)) setLayerFlag(doc, c.id, 'exclude', true, { layer });
  doc.activeViewLayer = layer.id;
  return layer;
}
export const defaultMultiview = () => ({ enabled: false, format: 'STEREO_3D', output: 'STEREO_3D', active: 0, stereo: defaultStereo(), views: [{ name: 'left', suffix: '_L', use: true }, { name: 'right', suffix: '_R', use: true }] });
export { defaultCameraStereo, defaultStereo };
export const multiviewOf = (doc) => (doc.render.multiview ??= defaultMultiview());

function registerViewLayers(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `scene.${id}`, en, ko, icon: 'view-layer', props, exec, ...more });
  op('view_layer_add', 'Add View Layer', '뷰 레이어 추가', [choice('type', 'Type', '종류', 'NEW', VIEW_LAYER_TYPES)], (ctx, p) => { addViewLayer(ctx.doc, p.type); }, { icon: 'add' });
  op('view_layer_remove', 'Remove View Layer', '뷰 레이어 제거', [], ({ doc }) => {
    const at = doc.viewLayers.indexOf(activeLayer(doc));
    doc.viewLayers.splice(at, 1);
    doc.activeViewLayer = doc.viewLayers[Math.max(0, at - 1)].id;
  }, { poll: (ctx) => ctx.doc.viewLayers.length > 1, icon: 'remove' });
  op('view_layer_set', 'Switch View Layer', '뷰 레이어 전환', [given('layer')], ({ doc }, p) => { const l = doc.viewLayers.find((x) => x.id === p.layer || x.name === p.layer); if (!l) return 'CANCELLED'; doc.activeViewLayer = l.id; doc.selected = doc.selected.filter((id) => isVisible(doc, getObject(doc, id))); return undefined; });
  op('view_layer_add_aov', 'Add AOV', 'AOV 추가', [], ({ doc }) => {
    const layer = activeLayer(doc);
    const list = (layer.aovs ??= []);
    let name = 'AOV';
    for (let i = 1; list.some((a) => a.name === name); i++) name = `AOV_${String(i).padStart(3, '0')}`;
    list.push({ name, type: 'COLOR' });
    layer.activeAov = list.length - 1;
  }, { icon: 'add' });
  op('view_layer_remove_aov', 'Remove AOV', 'AOV 제거', [int('index', 'Index', '순서', -1, -1)], ({ doc }, p) => {
    const layer = activeLayer(doc);
    const at = p.index >= 0 ? p.index : Math.min(layer.activeAov ?? layer.aovs.length - 1, layer.aovs.length - 1);
    if (!layer.aovs.splice(at, 1).length) return 'CANCELLED';
    layer.activeAov = Math.max(0, at - 1);
    return undefined;
  }, { poll: (ctx) => activeLayer(ctx.doc)?.aovs?.length > 0, icon: 'remove' });
  op('render_view_add', 'Add Render View', '렌더 뷰 추가', [], ({ doc }) => { const m = multiviewOf(doc); const name = freeName(m.views.map((v) => v.name), 'RenderView'); m.views.push({ name, suffix: `_${name}`, use: true }); m.active = m.views.length - 1; }, { icon: 'add' });
  op('render_view_remove', 'Remove Render View', '렌더 뷰 제거', [int('index', 'Index', '순서', -1, -1)], ({ doc }, p) => {
    const m = multiviewOf(doc);
    const at = p.index >= 0 ? p.index : m.active;
    // The two a stereo picture is made of stay.
    if (at < 2 || !m.views.splice(at, 1).length) return 'CANCELLED';
    m.active = Math.max(0, at - 1);
    return undefined;
  }, { poll: (ctx) => (ctx.doc.render.multiview?.views.length ?? 0) > 2, icon: 'remove' });
}

// ─────────────── scenes and worlds

export const SCENE_TYPES = ['NEW', 'EMPTY', 'LINK_COPY', 'FULL_COPY'];
/** The nodes a node is made of, itself too. */
function upstream(graph, id, out = new Set()) {
  if (out.has(id)) return out;
  out.add(id);
  for (const l of graph.links) if (l.to === id) upstream(graph, l.from, out);
  return out;
}

function registerScenes(register) {
  const type = choice('type', 'Type', '종류', 'NEW', SCENE_TYPES);
  register({ id: 'scene.new', en: 'New Scene', ko: '새 장면', icon: 'new', props: [type], exec: (ctx, p) => { newScene(ctx.doc, p.type === 'COPY' ? { copy: true } : { type: p.type, name: ctx.doc.scenes.find((s) => s.id === ctx.doc.activeScene)?.name ?? 'Scene' }); } });
  register({ id: 'scene.new_sequencer', en: 'New Scene for Strip', ko: '스트립의 새 장면', icon: 'new', props: [type], poll: ({ doc }) => doc.sequence?.strips?.find((s) => s.id === doc.sequence.active)?.type === 'SCENE',
    exec: (ctx, p) => { const strip = ctx.doc.sequence.strips.find((s) => s.id === ctx.doc.sequence.active); strip.scene = makeSceneBeside(ctx.doc, p.type).id; } });
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `world.${id}`, en, ko, icon: 'world', props, exec, ...more });
  op('new', 'New World', '새 월드', [], ({ doc }) => {
    const list = worldsOf(doc);
    const { anim, ...rest } = structuredClone(doc.world);
    const world = { ...rest, id: newId('world'), name: freeName(list.map((w) => w.name), doc.world.name) };
    world.nodes ??= defaultWorldGraph(world.color, world.strength);
    world.useNodes = true;
    list.push(world);
    doc.world = world;
  }, { icon: 'new' });
  op('set', 'Use World', '월드 고르기', [given('world')], ({ doc }, p) => { const w = worldsOf(doc).find((x) => x.id === p.world || x.name === p.world); if (!w || w === doc.world) return 'CANCELLED'; doc.world = w; return undefined; });
  op('delete', 'Delete World', '월드 삭제', [], ({ doc }) => {
    const list = worldsOf(doc);
    const gone = doc.world;
    doc.worlds = list.filter((w) => w !== gone);
    [doc.world] = doc.worlds;
    for (const s of doc.scenes) if (s.state?.world === gone) s.state.world = doc.world;
  }, { poll: ({ doc }) => (doc.worlds?.length ?? 0) > 1, icon: 'delete' });
  const volume = (w) => { const graph = w.useNodes ? w.nodes : null; const out = graph?.nodes.find((n) => n.type === 'OUTPUT_WORLD'); return out ? graph.links.find((l) => l.to === out.id && l.in === 'Volume') : null; };
  op('convert_volume_to_mesh', 'Convert Volume', '볼륨을 메시로', [], (ctx) => {
    const { doc } = ctx;
    const { world } = doc;
    const link = volume(world);
    const ids = upstream(world.nodes, link.from);
    const out = createNode('OUTPUT_MATERIAL', world.nodes.nodes.find((n) => n.id === link.to).x, world.nodes.nodes.find((n) => n.id === link.to).y);
    const graph = { kind: 'SHADER', nodes: [...world.nodes.nodes.filter((n) => ids.has(n.id)).map((n) => structuredClone(n)), out], links: structuredClone(world.nodes.links.filter((l) => ids.has(l.from) && ids.has(l.to))) };
    addLink(graph, link.from, link.out, out.id, 'Volume');
    const name = `${world.name ?? 'World'}_volume`;
    const mat = { ...defaultMaterial(freeName(doc.materials.map((m) => m.name), name)), useNodes: true, nodes: graph };
    doc.materials.push(mat);
    world.nodes.links = world.nodes.links.filter((l) => l !== link);
    // Everything stands inside, however far away.
    addObject(doc, { type: 'MESH', name, data: icoSphereMesh(1, 1e5), materials: [mat.id], displayType: 'WIRE', location: [0, 0, 0] });
  }, { poll: ({ doc }) => Boolean(volume(doc.world)) });
}

// ─────────────── materials and cache files

function registerCopied(register) {
  const matOf = (ctx) => getMaterial(ctx.doc, active(ctx)?.materials?.[ctx.activeSlot ?? 0] ?? active(ctx)?.materials?.find(Boolean));
  register({ id: 'material.copy', en: 'Copy Material', ko: '재질 복사', icon: 'copy', undo: false, poll: (ctx) => Boolean(matOf(ctx)), exec: (ctx) => { ctx.copiedMaterial = structuredClone(matOf(ctx)); } });
  register({ id: 'material.paste', en: 'Paste Material', ko: '재질 붙여넣기', icon: 'paste', poll: (ctx) => Boolean(ctx.copiedMaterial && matOf(ctx)), exec: (ctx) => {
    const mat = matOf(ctx);
    const { id, name } = mat;
    for (const k of Object.keys(mat)) delete mat[k];
    Object.assign(mat, structuredClone(ctx.copiedMaterial), { id, name });
  } });

  const cacheOf = (ctx, p) => ctx.doc.caches?.find((c) => c.id === p.cache) ?? ctx.doc.caches?.[0];
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `cachefile.${id}`, en, ko, icon: 'file', poll: (ctx) => ctx.doc.caches?.length > 0, props: [given('cache'), ...props], exec, ...more });
  const layered = { poll: (ctx) => ctx.doc.caches?.some((c) => c.layers?.length) };
  // `bytes` come from the file picker, or from a script.
  op('layer_add_data', 'Add Layer Data', '레이어 자료 추가', [given('name', 'Layer'), { name: 'bytes', type: 'bytes', def: null, hidden: true }], (ctx, p) => {
    const cache = cacheOf(ctx, p);
    if (!p.bytes) return 'CANCELLED';
    const read = readABCTransforms(p.bytes);
    (cache.layers ??= []).push({ name: freeName(cache.layers.map((l) => l.name), p.name), count: read.count, samples: read.samples });
    cache.activeLayer = cache.layers.length - 1;
    return undefined;
  }, { icon: 'add' });
  op('layer_remove', 'Remove Layer', '레이어 제거', [given('index', -1)], (ctx, p) => {
    const cache = cacheOf(ctx, p);
    const at = p.index >= 0 ? p.index : cache.activeLayer ?? 0;
    if (!cache.layers?.splice(at, 1).length) return 'CANCELLED';
    cache.activeLayer = Math.max(0, at - 1);
    return undefined;
  }, { ...layered, icon: 'remove' });
  op('layer_move', 'Move Layer', '레이어 이동', [given('index', -1), choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])], (ctx, p) => {
    const cache = cacheOf(ctx, p);
    const at = p.index >= 0 ? p.index : cache.activeLayer ?? 0;
    const to = at + (p.direction === 'UP' ? -1 : 1);
    if (!cache.layers?.[at] || !cache.layers[to]) return 'CANCELLED';
    cache.layers.splice(to, 0, ...cache.layers.splice(at, 1));
    cache.activeLayer = to;
    return undefined;
  }, layered);
  op('reload_data', 'Refresh Archive Data', '캐시 자료 새로 읽기', [{ name: 'bytes', type: 'bytes', def: null, hidden: true }], (ctx, p) => {
    const cache = cacheOf(ctx, p);
    if (!p.bytes) return 'CANCELLED';
    const read = readABCTransforms(p.bytes);
    Object.assign(cache, { count: read.count, samples: read.samples });
    return undefined;
  }, { icon: 'reset' });
}

// ─────────────── lines

function registerLines(register) {
  const sets = (ctx) => ctx.doc.render.freestyle?.sets ?? [];
  const hasStyle = (ctx) => Boolean(activeLineStyle(ctx.doc));
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `scene.freestyle_${id}`, en, ko, icon: 'gpencil', props, exec, ...more });
  const list = (f) => f.sets[f.activeSet];
  op('lineset_paste', 'Paste Line Set', '선 묶음 붙여넣기', [], (ctx) => { const f = freestyleOf(ctx.doc); const { name } = list(f); f.sets[f.activeSet] = { ...structuredClone(ctx.copiedLineSet), name }; }, { poll: (ctx) => sets(ctx).length > 0 && Boolean(ctx.copiedLineSet), icon: 'paste' });
  op('linestyle_new', 'New Line Style', '새 선 스타일', [], (ctx) => {
    const set = list(freestyleOf(ctx.doc));
    const names = sets(ctx).map((s) => s.style?.name).filter(Boolean);
    set.style = set.style ? { ...structuredClone(set.style), name: freeName(names, set.style.name) } : defaultLineStyle(freeName(names, 'LineStyle'));
  }, { poll: (ctx) => sets(ctx).length > 0, icon: 'new' });
  op('stroke_material_create', 'Create Freestyle Stroke Material', '선 재질 만들기', [], (ctx) => {
    const { doc } = ctx;
    if (doc.materials.some((m) => m.name === 'freestyle_stroke_material')) return 'CANCELLED';
    const [colour, light, out] = [createNode('ATTRIBUTE', 0, 80, { attribute_name: 'Color' }), createNode('EMISSION', 240, 80), createNode('OUTPUT_MATERIAL', 480, 80)];
    const graph = { kind: 'SHADER', nodes: [colour, light, out], links: [] };
    addLink(graph, colour.id, 'Color', light.id, 'Color');
    addLink(graph, light.id, 'Emission', out.id, 'Surface');
    doc.materials.push({ ...defaultMaterial('freestyle_stroke_material'), useNodes: true, nodes: graph });
    return undefined;
  }, { icon: 'material' });
  op('fill_range_by_selection', 'Fill Range by Selection', '선택으로 범위 채우기', [choice('type', 'Type', '종류', 'COLOR', ['COLOR', 'ALPHA', 'THICKNESS']), given('name'), given('index', -1)], (ctx, p) => {
    const { doc } = ctx;
    const mods = activeLineStyle(doc)[`${p.type.toLowerCase()}Modifiers`];
    const ranged = (m) => ['DISTANCE_FROM_CAMERA', 'DISTANCE_FROM_OBJECT'].includes(m?.type);
    const mod = p.index >= 0 ? mods[p.index] : mods.find((m) => ranged(m) && (!p.name || m.name === p.name || m.type === p.name));
    const from = !ranged(mod) ? null : mod.type === 'DISTANCE_FROM_CAMERA' ? getObject(doc, doc.activeCamera) : getObject(doc, mod.target);
    if (!from) return 'CANCELLED';
    const place = (m) => [m.elements[12], m.elements[13], m.elements[14]];
    const at = place(worldMatrix(doc, from));
    // Vertices in edit mode, whole objects otherwise.
    const obj = activeObject(doc);
    const points = doc.mode === 'EDIT' && obj?.type === 'MESH'
      ? (obj.data.selV ?? []).map((i) => { const { elements: e } = worldMatrix(doc, obj); const v = obj.data.verts[i]; return [0, 1, 2].map((k) => e[k] * v[0] + e[4 + k] * v[1] + e[8 + k] * v[2] + e[12 + k]); })
      : selectedObjects(doc).filter((o) => o !== from).map((o) => place(worldMatrix(doc, o)));
    if (!points.length) return 'CANCELLED';
    const far = points.map((q) => v3.dist(q, at));
    [mod.rangeMin, mod.rangeMax] = [Math.min(...far), Math.max(...far)];
    return undefined;
  }, { poll: hasStyle, icon: 'distance' });
  const editing = (ctx) => ctx.doc.mode === 'EDIT' && active(ctx)?.type === 'MESH';
  op('add_edge_marks_to_keying_set', 'Add Edge Marks to Keying Set', '선택한 엣지의 선 표시를 키 세트에', [], (ctx) => {
    const { data } = active(ctx);
    const keys = selectedEdges(data).map((e) => edgeKey(e.a, e.b));
    if (!keys.length) return 'CANCELLED';
    const set = ownSet(ctx.doc) ?? newSet(ctx.doc);
    const marks = ((data.marks ??= {}).freestyle ??= {});
    for (const k of keys) { marks[k] ??= false; addToSet(ctx.doc, set, data, `marks.freestyle.${k}`, false); }
    return undefined;
  }, { poll: editing, icon: 'keyframe' });
  op('add_face_marks_to_keying_set', 'Add Face Marks to Keying Set', '선택한 면의 선 표시를 키 세트에', [], (ctx) => {
    const { data } = active(ctx);
    const faces = selectedFaces(data);
    if (!faces.length) return 'CANCELLED';
    const set = ownSet(ctx.doc) ?? newSet(ctx.doc);
    data.faceMarks = data.faces.map((_, f) => Boolean(data.faceMarks?.[f]));
    for (const f of faces) addToSet(ctx.doc, set, data, `faceMarks.${f}`, false);
    return undefined;
  }, { poll: editing, icon: 'keyframe' });
}

export function registerSceneOps(register) {
  registerCollections(register);
  registerHiding(register);
  registerLightLinking(register);
  registerViewLayers(register);
  registerScenes(register);
  registerCopied(register);
  registerLines(register);
}
