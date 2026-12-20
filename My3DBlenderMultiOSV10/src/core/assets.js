// Assets: things made once to be used again. Three libraries hold them: what comes with the program, what is marked in the file, and the user's own.
//
// An asset is { id, name, kind, source: 'builtin' | 'file' | 'user', catalog: its path, description, author, license, copyright, tags, activeTag, preview } with
//   OBJECT, COLLECTION, MATERIAL, NODETREE, WORLD, ACTION   `block`, the thing in this file, or `pack`, all of it as plain data (assetpacks.js)
//   BRUSH   `brushId`, or `brush`      POSE   `pose` and `figure` (poseassets.js)
// Those that come with the program and older libraries have `material`, `object` or `build()`. In a file the thing itself says that it is an asset:
//   block.asset   { catalog: id, description, author, license, copyright, tags, activeTag }; a brush has that in brush.meta, a pose asset in itself
import { actionView, assignSlot, ensureAction } from './animlink.js';
import { pathOfCatalog } from './assetcatalogs.js';
import { atOnce, lightAsset } from './assetlight.js';
import { packBrush, packThing, unpackBrush, unpackThing } from './assetpacks.js';
import { ESSENTIAL_BRUSHES, setActiveBrush } from './brushes.js';
import { ID_KINDS } from './datablocks.js';
import { activeObject, addObject, createDocument, defaultCamera, defaultLight, defaultMaterial, getMaterial, getObject, newId, selectOnly, selectedObjects, worldBounds } from './doc.js';
import { coneMesh, createMesh, cubeMesh, cylinderMesh, icoSphereMesh, planeMesh, torusMesh, uvSphereMesh } from './mesh.js';
import { catmullClark } from './modifiers.js';
import { buildRenderScene, renderImage, toDisplay } from './pathtracer.js';
import { blendPoseAsset, figureMesh } from './poseassets.js';
import { worldsOf } from './scenes.js';

const mat = (id, en, ko, catalog, values) => ({ id: `lib_${id}`, name: { en, ko }, kind: 'MATERIAL', catalog, builtin: true, material: { baseColor: [0.8, 0.8, 0.8], metallic: 0, roughness: 0.5, specular: 0.5, ior: 1.45, transmission: 0, alpha: 1, emission: [0, 0, 0], emissionStrength: 1, ...values } });
const obj = (id, en, ko, catalog, build, smooth = false) => ({ id: `lib_${id}`, name: { en, ko }, kind: 'OBJECT', catalog, builtin: true, build, smooth });

export const BUILTIN_ASSETS = [
  mat('gold', 'Gold', '금', 'Metal', { baseColor: [1, 0.76, 0.33], metallic: 1, roughness: 0.2 }),
  mat('silver', 'Silver', '은', 'Metal', { baseColor: [0.97, 0.96, 0.91], metallic: 1, roughness: 0.15 }),
  mat('copper', 'Copper', '구리', 'Metal', { baseColor: [0.95, 0.64, 0.54], metallic: 1, roughness: 0.25 }),
  mat('steel', 'Brushed Steel', '브러시드 스틸', 'Metal', { baseColor: [0.56, 0.57, 0.58], metallic: 1, roughness: 0.45 }),
  mat('glass', 'Clear Glass', '투명 유리', 'Glass', { baseColor: [1, 1, 1], transmission: 1, roughness: 0, ior: 1.5 }),
  mat('frosted', 'Frosted Glass', '젖빛 유리', 'Glass', { baseColor: [0.95, 0.98, 1], transmission: 1, roughness: 0.35, ior: 1.5 }),
  mat('water', 'Water', '물', 'Glass', { baseColor: [0.85, 0.95, 1], transmission: 1, roughness: 0.02, ior: 1.33 }),
  mat('plastic_red', 'Red Plastic', '빨간 플라스틱', 'Plastic', { baseColor: [0.75, 0.05, 0.05], roughness: 0.35 }),
  mat('plastic_blue', 'Blue Plastic', '파란 플라스틱', 'Plastic', { baseColor: [0.05, 0.2, 0.7], roughness: 0.35 }),
  mat('rubber', 'Black Rubber', '검은 고무', 'Plastic', { baseColor: [0.02, 0.02, 0.02], roughness: 0.85 }),
  mat('clay', 'Clay', '점토', 'Matte', { baseColor: [0.65, 0.5, 0.4], roughness: 0.9 }),
  mat('concrete', 'Concrete', '콘크리트', 'Matte', { baseColor: [0.5, 0.5, 0.48], roughness: 0.95 }),
  mat('neon', 'Neon Light', '네온 빛', 'Light', { baseColor: [0, 0, 0], emission: [0.2, 0.9, 1], emissionStrength: 6 }),
  mat('lamp', 'Warm Lamp', '따뜻한 전구', 'Light', { baseColor: [0, 0, 0], emission: [1, 0.75, 0.45], emissionStrength: 10 }),
  obj('rounded_cube', 'Rounded Cube', '둥근 큐브', 'Shapes', () => catmullClark(catmullClark(cubeMesh(2))), true),
  obj('ball', 'Smooth Ball', '매끈한 공', 'Shapes', () => uvSphereMesh(48, 24, 1), true),
  obj('gem', 'Gem', '보석', 'Shapes', () => icoSphereMesh(1, 1)),
  obj('ring', 'Ring', '반지', 'Shapes', () => torusMesh(64, 16, 1, 0.12), true),
  obj('post', 'Post', '기둥', 'Shapes', () => cylinderMesh(32, 0.2, 3), true),
  obj('cone', 'Cone', '원뿔', 'Shapes', () => coneMesh(32, 1, 2)),
  obj('floor', 'Studio Floor', '스튜디오 바닥', 'Stage', () => planeMesh(20)),
];

export const assetName = (asset, language = 'en') => (typeof asset.name === 'string' ? asset.name : asset.name?.[language] ?? asset.name?.en ?? '');

// ─────────────── kinds

export const ASSET_KINDS = {
  OBJECT: ['Object', '오브젝트', 'object'], COLLECTION: ['Collection', '컬렉션', 'collection'], MATERIAL: ['Material', '머티리얼', 'material'], NODETREE: ['Node Group', '노드 그룹', 'ed-node'],
  WORLD: ['World', '월드', 'world'], ACTION: ['Action', '액션', 'keyframe'], POSE: ['Pose', '포즈', 'pose-library'], BRUSH: ['Brush', '브러시', 'tool-brush'],
};
/** The kinds of data-block that can be marked. Poses and brushes are assets from the start. */
export const MARKABLE = ['OBJECT', 'COLLECTION', 'MATERIAL', 'NODETREE', 'WORLD', 'ACTION'];
export const META_TEXTS = ['description', 'author', 'license', 'copyright'];
const metaParts = (m) => ({ ...Object.fromEntries(META_TEXTS.map((k) => [k, m[k] ?? ''])), tags: m.tags ?? [], activeTag: m.activeTag ?? 0 });

// Which catalog each brush that comes with the program is in, as in the reference.
const SCULPT_CATALOGS = {
  'General/Add & Subtract': ['draw', 'draw_sharp', 'clay', 'clay_strips', 'clay_thumb', 'layer', 'inflate', 'blob', 'crease', 'crease_sharp'],
  'General/Contrast': ['smooth', 'flatten', 'fill', 'scrape', 'trim', 'plateau', 'multiplane'],
  'General/Transform': ['pinch', 'grab', 'grab_2d', 'grab_silhouette', 'elastic_grab', 'snake_hook', 'snake_elastic', 'pull', 'thumb', 'pose', 'nudge', 'twist', 'relax_slide', 'relax_pinch', 'boundary'],
  'General/Utilities': ['density', 'mask', 'face_sets', 'erase_multires', 'smear_multires'],
  Paint: ['paint_soft', 'paint_hard', 'paint_square', 'paint_airbrush', 'paint_blend', 'blend_soft', 'blend_hard', 'smear', 'sharpen'],
};
const SCULPT_PLACE = new Map(Object.entries(SCULPT_CATALOGS).flatMap(([path, ids]) => ids.map((id) => [id, path])));
const BRUSH_PLACE = { VERTEX: 'Mesh Vertex Paint', WEIGHT: 'Mesh Weight Paint', IMAGE: 'Mesh Texture Paint', UV: 'UV Sculpt', CURVES: 'Curve Sculpt' };
const brushPlace = ({ id, mode }) => `Brushes/${mode === 'SCULPT' ? `Mesh Sculpt/${SCULPT_PLACE.get(id) ?? (id.startsWith('cloth_') ? 'Simulation' : 'General')}` : BRUSH_PLACE[mode] ?? mode}`;
/** Everything that comes with the program. */
export const ESSENTIAL_ASSETS = [...BUILTIN_ASSETS, ...ESSENTIAL_BRUSHES.map((b) => ({ id: `brush:${b.id}`, brushId: b.id, name: { en: b.en, ko: b.ko }, kind: 'BRUSH', mode: b.mode, catalog: brushPlace(b), builtin: true }))].map((a) => Object.assign(a, { source: 'builtin' }));

// ─────────────── what there is

/** What a thing in the file says about itself as an asset. */
export const metaOf = (kind, block) => (kind === 'BRUSH' ? (block.meta ??= {}) : kind === 'POSE' ? block : block.asset);

/** The assets of the file. What an asset is made of is put together only when asked for. */
export function fileAssets(doc) {
  const catalogs = doc.assetCatalogs ?? [];
  const entry = (kind, block) => {
    const meta = kind === 'BRUSH' ? block.meta ?? {} : metaOf(kind, block);
    return { id: kind === 'BRUSH' ? `brush:${block.id}` : block.id, name: block.name, kind, source: 'file', block, ...metaParts(meta), catalog: pathOfCatalog(catalogs, meta.catalog), ...(block.preview ? { preview: block.preview } : {}) };
  };
  return [
    ...MARKABLE.flatMap((kind) => (kind === 'COLLECTION' ? doc.collections : ID_KINDS[kind].list(doc)).filter((x) => x.asset).map((x) => ({ ...entry(kind, x), get pack() { return packThing(doc, kind, x); } }))),
    ...(doc.poseAssets ?? []).map((a) => ({ ...a, ...entry('POSE', a) })),
    ...(doc.brushes ?? []).map((b) => ({ ...entry('BRUSH', b), brushId: b.id, mode: b.mode, get brush() { return packBrush(doc, b).brush; }, get pack() { return packBrush(doc, b).pack; } })),
  ];
}
/** The assets of the user's own library. `library`: { list(), catalogs() }. */
export function userAssets(library) {
  if (!library) return [];
  const catalogs = library.catalogs?.() ?? [];
  return library.list().map((a) => ({ ...a, ...metaParts(a), source: 'user', catalog: pathOfCatalog(catalogs, a.catalog), ...(a.kind === 'BRUSH' ? { mode: a.brush?.mode } : {}) }));
}
/** All assets, or those of one library. */
export function allAssets(ctx, source = 'all') {
  return [...(source === 'all' || source === 'builtin' ? ESSENTIAL_ASSETS : []), ...(source === 'all' || source === 'file' ? fileAssets(ctx.doc) : []), ...(source === 'all' || source === 'user' ? userAssets(ctx.library) : [])];
}
export const findAsset = (ctx, id) => (id ? allAssets(ctx).find((a) => a.id === id) ?? allAssets(ctx).find((a) => assetName(a) === id) ?? null : null);

export const ASSET_SORTS = ['NAME', 'CATALOG', 'KIND'];
/**
 * The ones of a list to show. `search`: every word has to be in the name or in a tag. `catalog`: a path, with what is inside it; '' for what is in none;
 * null for all. `kinds`: a set of kinds, or null.
 */
export function shownAssets(list, { search = '', catalog = null, kinds = null, sort = null, language = 'en' } = {}) {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const order = Object.keys(ASSET_KINDS);
  const found = list.filter((a) => {
    if (kinds && !kinds.has(a.kind)) return false;
    if (catalog !== null && !(catalog === '' ? !a.catalog : a.catalog === catalog || a.catalog.startsWith(`${catalog}/`))) return false;
    if (!words.length) return true;
    const texts = [assetName(a, language), ...(a.tags ?? [])].map((x) => x.toLowerCase());
    return words.every((w) => texts.some((x) => x.includes(w)));
  });
  if (!sort) return found;
  const name = (a, b) => assetName(a, language).localeCompare(assetName(b, language), undefined, { numeric: true });
  const by = { NAME: name, CATALOG: (a, b) => (!a.catalog) - (!b.catalog) || a.catalog.localeCompare(b.catalog, undefined, { numeric: true }) || name(a, b), KIND: (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || name(a, b) }[sort];
  return found.sort(by);
}

// ─────────────── keeping and using

/** A copy of something for the user's own library. */
export function packAsset(doc, target, kind = target.type ? 'OBJECT' : 'MATERIAL') {
  const meta = (kind === 'BRUSH' ? target.meta : kind === 'POSE' ? target : target.asset) ?? {};
  const about = { id: newId('asset'), name: target.name, kind, ...metaParts(structuredClone(meta)), catalog: pathOfCatalog(doc.assetCatalogs ?? [], meta.catalog), ...(target.preview ? { preview: target.preview } : {}) };
  if (kind === 'POSE') return { ...about, pose: structuredClone(target.pose), figure: structuredClone(target.figure) };
  if (kind === 'BRUSH') return { ...about, ...packBrush(doc, target) };
  return { ...about, pack: packThing(doc, kind, target) };
}

const newMaterial = (doc, values, name, key = null) => {
  const m = { ...defaultMaterial(name), ...structuredClone(values), name };
  m.id = newId('mat');
  if (key) m.assetKey = key;
  doc.materials.push(m);
  return m;
};
/** Older kinds of entry: a material, or an object with its materials inside it. */
function bringOld(doc, asset, name, reuse) {
  const given = (key, values, called) => (reuse && doc.materials.find((m) => m.assetKey === key)) || newMaterial(doc, values, called, key);
  if (asset.kind === 'MATERIAL') return given(`MATERIAL:${asset.id}`, asset.material, name);
  if (asset.build) { const mesh = asset.build(); mesh.smooth = asset.smooth; return addObject(doc, { type: 'MESH', data: mesh, name, collection: doc.activeCollection }); }
  const { materials, ...rest } = structuredClone(asset.object);
  return addObject(doc, { ...rest, name, collection: doc.activeCollection, materials: (materials ?? []).map((v, i) => (v ? given(`MATERIAL:${asset.id}:${i}`, v, v.name).id : null)) });
}
/**
 * The thing an asset is, in this document: the one that is here already, or what its pack brings. `reuse`: what another asset brought before is used
 * again (assetpacks.js).
 */
export function bringAsset(doc, asset, { reuse = false, language = 'en', location = null } = {}) {
  if (asset.block && asset.kind !== 'OBJECT') return asset.block;
  if (asset.kind === 'BRUSH') return asset.brushId ? { id: asset.brushId, mode: asset.mode } : unpackBrush(doc, asset, { reuse });
  if (asset.pack) return unpackThing(doc, asset.pack, { reuse: reuse || Boolean(asset.block), location })[0] ?? null;
  const made = bringOld(doc, asset, assetName(asset, language), reuse);
  if (asset.kind === 'OBJECT' && location) made.location = [...location];
  return made;
}

/** An object of the file put there once more: its data is its own, what it uses is shared. */
function copyOfObject(doc, o, location) {
  const { id, parent, parentInverse, asset, preview, fakeUser, share, links, cache, assetKey, dataKey, ...rest } = o;
  void id; void parent; void parentInverse; void asset; void preview; void fakeUser; void share; void links; void cache; void assetKey; void dataKey;
  return addObject(doc, { ...structuredClone(rest), cache: {}, location: [...location], collection: doc.activeCollection });
}
const PAINTED = ['MESH', 'CURVE', 'TEXT', 'META', 'SURFACE', 'CURVES', 'VOLUME', 'POINTCLOUD'];
/** What on an object a slot of an action is for. */
function animTarget(doc, obj, idType) {
  if (idType === 'WORLD') return doc.world;
  if (idType === 'SCENE') return doc;
  if (idType === 'MATERIAL') return obj ? getMaterial(doc, obj.materials?.[0]) : null;
  return idType && idType !== 'OBJECT' ? (obj?.type === idType ? obj.data : null) : obj;
}
/** Lets the active object play an action: each of its slots that fits something there. Returns how many things play it. */
export function playAction(doc, action, obj = activeObject(doc)) {
  const bones = Object.keys(actionView(action)?.fcurves ?? {}).some((p) => p.startsWith('bones.'));
  const slots = action.slots ?? [{ idType: bones ? 'ARMATURE' : 'OBJECT', whole: true }];
  const done = new Set();
  for (const slot of slots) {
    const target = animTarget(doc, obj, slot.idType);
    if (!target || done.has(target)) continue;
    // Curves of one's own stay in the file as an action.
    if (target.anim && !target.anim.action && Object.keys(target.anim.fcurves ?? {}).length) ensureAction(doc, target);
    assignSlot(doc, target, action, slot.whole ? null : slot);
    done.add(target);
  }
  return done.size;
}

/**
 * Uses an asset: a material goes on the active object and its selected companions, an object or a collection appears at the 3D cursor (a collection as an
 * instance with `instance`), a world becomes that of the scene, an action plays on the active object, a pose is put on it, a brush is taken up. A node group
 * comes into the file; where it goes from there is for the caller (assetops.js). Returns what was made or used, null when there is nothing to use it on.
 */
export function applyAsset(doc, asset, language = 'en', { reuse = false, instance = false, location = doc.cursor, target = null } = {}) {
  const active = target ? getObject(doc, target) : activeObject(doc);
  const bring = (more) => bringAsset(doc, asset, { reuse, language, ...more });
  switch (asset.kind) {
    case 'POSE': return active?.type === 'ARMATURE' && blendPoseAsset(active.data, asset) ? active : null;
    case 'MATERIAL': {
      const targets = [...new Set(target ? [active] : [active, ...selectedObjects(doc)])].filter((o) => o && PAINTED.includes(o.type));
      if (!targets.length) return null;
      const m = bring();
      for (const o of targets) { if (o.materials.length) o.materials[0] = m.id; else o.materials.push(m.id); }
      return m;
    }
    case 'ACTION': {
      const slots = asset.block ? asset.block.slots : asset.pack?.blocks.ACTION?.[0]?.slots;
      if (slots ? !slots.some((s) => animTarget(doc, active, s.idType)) : !active) return null;
      const action = bring();
      return playAction(doc, action, active) ? action : null;
    }
    case 'WORLD': { const world = bring(); worldsOf(doc); doc.world = world; return world; }
    case 'BRUSH': { const brush = bring(); return setActiveBrush(doc, brush.mode, brush.id) ? brush : null; }
    case 'NODETREE': return bring();
    case 'COLLECTION': {
      const col = bring();
      const inside = new Set([col.id]);
      if (instance || asset.block) {
        // One that came along only to be instanced is not shown where it was made.
        const made = addObject(doc, { type: 'EMPTY', name: col.name, location: [...location], collection: doc.activeCollection, data: { display: 'PLAIN_AXES', size: 0.5, instanceCollection: col.id } });
        if (!asset.block) col.exclude = true;
        selectOnly(doc, made);
        return made;
      }
      for (let n = -1; n !== inside.size;) { n = inside.size; for (const c of doc.collections) if (inside.has(c.parent)) inside.add(c.id); }
      const objects = doc.objects.filter((o) => inside.has(o.collection));
      // What hangs on nothing is moved; the rest follows.
      for (const o of objects) if (!o.parent) o.location = o.location.map((v, k) => v + location[k]);
      doc.selected = objects.map((o) => o.id);
      if (objects.length) doc.activeId = objects[0].id;
      return col;
    }
    default: {
      const made = asset.block ? copyOfObject(doc, asset.block, location) : bring({ location });
      if (made) selectOnly(doc, made);
      return made;
    }
  }
}

/** A small rendered picture of an asset: { width, height, rgba }. What is very large is drawn from lighter meshes (assetlight.js). */
export function assetPreview(given, size = 72, samples = 6) {
  const asset = atOnce(lightAsset(given));
  const doc = createDocument();
  doc.world.color = [0.55, 0.57, 0.62];
  doc.render = { ...doc.render, samples, bounces: 3, width: size, height: size, percent: 100, seed: 3 };
  const eye = { location: [0, -4.4, 2.4], size: 1 };
  if (asset.kind === 'MATERIAL') {
    const m = asset.pack ? bringAsset(doc, { ...asset, block: null }) : newMaterial(doc, asset.material, 'Preview');
    addObject(doc, { type: 'MESH', name: 'Ball', data: { ...uvSphereMesh(24, 12, 1), smooth: true }, materials: [m.id] });
  } else if (asset.kind === 'WORLD') {
    doc.world = bringAsset(doc, { ...asset, block: null });
    const m = newMaterial(doc, { baseColor: [0.9, 0.9, 0.9], metallic: 1, roughness: 0.08 }, 'Mirror');
    addObject(doc, { type: 'MESH', name: 'Ball', data: { ...uvSphereMesh(32, 16, 1), smooth: true }, materials: [m.id] });
  } else if (asset.kind === 'POSE') {
    const m = newMaterial(doc, { baseColor: [0.85, 0.72, 0.45], roughness: 0.6 }, 'Preview');
    addObject(doc, { type: 'MESH', name: 'Figure', data: createMesh(...Object.values(figureMesh(asset.figure))), materials: [m.id] });
  } else if (asset.kind === 'OBJECT' || asset.kind === 'COLLECTION') {
    const made = bringAsset(doc, asset.pack ? { kind: asset.kind, name: asset.name, pack: asset.pack } : asset);
    if (asset.kind === 'OBJECT') {
      for (const o of doc.objects) if (o !== made) o.hide = o.hideRender = true;
      Object.assign(made, { parent: null, location: [0, 0, 0], rotation: [0, 0, 0], quaternion: undefined, scale: [1, 1, 1], hide: false, hideRender: false });
    }
    // A thing of any size is looked at from as far as it is big; those that come with the program are as they were made.
    if (!asset.build) {
      const box = worldBounds(doc, doc.objects.filter((o) => !o.hideRender));
      if (box && [...box.min, ...box.max].every(Number.isFinite)) {
        const mid = [0, 1, 2].map((k) => (box.min[k] + box.max[k]) / 2);
        const k = Math.max(1e-4, Math.hypot(...[0, 1, 2].map((i) => box.max[i] - box.min[i])) / 2) / 1.25;
        eye.size = k;
        eye.location = [mid[0], mid[1] - 4.4 * k, mid[2] + 2.4 * k];
      }
    }
  } else return null;
  if (asset.kind !== 'WORLD') addObject(doc, { type: 'LIGHT', name: 'L', location: [eye.location[0] + 3 * eye.size, eye.location[1] + 1.4 * eye.size, eye.location[2] + 2.6 * eye.size], data: { ...defaultLight('POINT'), energy: 400 * eye.size ** 2 } });
  const camera = addObject(doc, { type: 'CAMERA', name: 'C', location: eye.location, rotation: [61, 0, 0], data: { ...defaultCamera(), lens: 50, clipStart: 0.1 * eye.size, clipEnd: 1000 * eye.size } });
  doc.activeCamera = camera.id;
  const image = renderImage(buildRenderScene(doc), { samples });
  return { width: size, height: size, rgba: toDisplay(image, { viewTransform: 'STANDARD' }) };
}
