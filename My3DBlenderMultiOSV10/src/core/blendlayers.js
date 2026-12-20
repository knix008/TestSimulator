// What a .blend says of view layers, the two eyes of a stereo render, light linking and the other collections an object is in.
import { Euler, Quaternion } from 'three';
import { blendObjectMatrix, listOf } from './blendfile.js';
import { recordAt, tidy } from './blendsettings.js';
import { newId } from './doc.js';
import { defaultSpeaker } from './objectops.js';
import { COLOR_TAGS, linkObject } from './viewlayers.js';
import { ANAGLYPHS, DISPLAYS, INTERLACES } from './views.js';

const nameIn = (file, pointer) => recordAt(file, pointer)?.sub('id')?.get('name')?.slice(2) ?? null;
const LAYER_BITS = { exclude: 16, holdout: 32, indirectOnly: 64, hide: 128 };
const PASS_BITS = {
  combined: 0, z: 1, shadow: 5, ambientOcclusion: 6, normal: 8, vector: 9, mist: 14, emit: 16, environment: 17, diffuseDirect: 19, diffuseIndirect: 20, diffuseColor: 21,
  glossyDirect: 22, glossyIndirect: 23, glossyColor: 24, transmissionDirect: 25, transmissionIndirect: 26, transmissionColor: 27,
};
const CRYPTO_BITS = { cryptoObject: 1, cryptoMaterial: 2, cryptoAsset: 4 };
// Files still name passes for light below the surface (bits 28 to 30), which nothing writes any more: there is nothing to keep of them.
const PART_BITS = { solid: 1, sky: 16, strand: 32, volumes: 256, motionBlur: 512, pencil: 1024 };

/** The switches of a collection itself. */
export function readCollectionFlags(rec, col) {
  const flag = rec.get('flag') ?? 0;
  if (flag & 1) col.hideViewport = true;
  if (flag & 2) col.hideSelect = true;
  if (flag & 8) col.hideRender = true;
  const tag = rec.get('color_tag') ?? -1;
  if (tag >= 0 && COLOR_TAGS[tag + 1]) col.colorTag = COLOR_TAGS[tag + 1];
}

/** The flags a view layer has for the collections in it, as `layer.flags` keeps them. */
function layerFlags(file, layer, idOf) {
  const flags = {};
  const walk = (list) => {
    for (const l of listOf(file, list)) {
      const id = idOf(l.get('collection'));
      const bits = l.get('flag') ?? 0;
      const on = Object.entries(LAYER_BITS).filter(([, bit]) => bits & bit);
      if (id && on.length) flags[id] = { ...flags[id], ...Object.fromEntries(on.map(([key]) => [key, true])) };
      walk(l.sub('layer_collections'));
    }
  };
  // The first is that of the scene itself.
  for (const top of listOf(file, layer.sub('layer_collections'))) walk(top.sub('layer_collections'));
  return flags;
}

function readLayer(file, rec, c) {
  const cycles = c.properties(rec.sub('id_properties') ?? rec.get('id_properties'))?.get('cycles');
  const extra = cycles instanceof Map ? cycles : new Map();
  const bits = rec.get('passflag') ?? 1;
  const layer = { id: newId('vl'), name: rec.get('name') || 'ViewLayer', use: Boolean((rec.get('flag') ?? 1) & 1), samples: rec.get('samples') ?? 0, usePass: {} };
  for (const [key, bit] of Object.entries(PASS_BITS)) layer.usePass[key] = Boolean((bits >>> bit) & 1);
  for (const [key, bit] of Object.entries(CRYPTO_BITS)) if ((rec.get('cryptomatte_flag') ?? 0) & bit) layer.usePass[key] = true;
  for (const [key, name] of [['volumeDirect', 'pass_volume_direct'], ['volumeIndirect', 'pass_volume_indirect'], ['shadowCatcher', 'use_pass_shadow_catcher'], ['denoisingData', 'denoising_store_passes']]) if (extra.get(name)) layer.usePass[key] = true;
  const drawn = rec.get('layflag') ?? 32767;
  for (const [key, bit] of Object.entries(PART_BITS)) if (!(drawn & bit)) (layer.without ??= {})[key] = true;
  const flags = layerFlags(file, rec, c.idOf);
  if (Object.keys(flags).length) layer.flags = flags;
  const aovs = listOf(file, rec.sub('aovs')).map((a) => ({ name: a.get('name'), type: a.get('type') ? 'COLOR' : 'VALUE' }));
  if (aovs.length) layer.aovs = aovs;
  const groups = listOf(file, rec.sub('lightgroups')).map((g) => ({ name: g.get('name') }));
  if (groups.length) layer.lightGroups = groups;
  const [material, world] = [c.material(rec.get('mat_override')), c.world(rec.get('world_override'))];
  if (material) layer.materialOverride = material;
  if (world) layer.worldOverride = world;
  return layer;
}

/** Whether a document's view layers are still as a new one has them. */
export const freshLayers = (doc) => doc.viewLayers?.length === 1 && !doc.viewLayers[0].flags && doc.viewLayers[0].name === 'ViewLayer' && !doc.viewLayers[0].aovs?.length && Object.entries(doc.viewLayers[0].usePass).every(([key, on]) => !on || key === 'combined');

/** The view layers of the scene. In a document that has its own, what the file's current one hides goes to the active one of those. `c`: { idOf, material, world, properties, say } */
export function readViewLayers(file, doc, scene, current, fresh, c) {
  const list = listOf(file, scene.sub('view_layers')).filter((l) => l.structName === 'ViewLayer' || l.get('layer_collections') !== undefined);
  if (!list.length) return;
  if (!fresh) {
    const layer = doc.viewLayers.find((l) => l.id === doc.activeViewLayer) ?? doc.viewLayers[0];
    const flags = layerFlags(file, current ?? list[0], c.idOf);
    if (Object.keys(flags).length) layer.flags = { ...layer.flags, ...flags };
    return;
  }
  const groups = doc.viewLayers[0].lightGroups ?? [];
  doc.viewLayers = list.map((rec) => readLayer(file, rec, c));
  const at = Math.max(0, list.findIndex((rec) => rec.get('name') === current?.get('name')));
  const active = doc.viewLayers[at];
  active.lightGroups = [...(active.lightGroups ?? []), ...groups.filter((g) => !active.lightGroups?.some((x) => x.name === g.name))];
  if (!active.lightGroups.length) delete active.lightGroups;
  doc.activeViewLayer = active.id;
  if ((scene.sub('r')?.get('scemode') ?? 0) & 512) doc.render.singleLayer = true;
}

/** Several views, as the render settings of the file have them. */
export function readMultiview(file, doc, scene) {
  const r = scene.sub('r');
  const image = r?.sub('im_format');
  const enabled = Boolean((r?.get('scemode') ?? 0) & (1 << 21));
  if (!enabled || doc.render.multiview?.enabled) return;
  const s = image?.sub('stereo3d_format');
  const flag = s?.get('flag') ?? 0;
  doc.render.multiview = {
    enabled, format: r.get('views_format') ? 'MULTIVIEW' : 'STEREO_3D', output: image?.get('views_format') === 1 ? 'STEREO_3D' : 'INDIVIDUAL', active: 0,
    stereo: { display: DISPLAYS[s?.get('display_mode') ?? 0] ?? 'ANAGLYPH', anaglyph: ANAGLYPHS[s?.get('anaglyph_type') ?? 0] ?? 'RED_CYAN', interlace: INTERLACES[s?.get('interlace_type') ?? 0] ?? 'ROW_INTERLEAVED', swap: Boolean(flag & 1), crosseyed: Boolean(flag & 2), squeezed: Boolean(flag & 4) },
    views: listOf(file, r.sub('views')).map((v) => ({ name: v.get('name'), suffix: v.get('suffix') ?? '', use: !((v.get('viewflag') ?? 0) & 1) })),
  };
}

const DEG = 180 / Math.PI;
/** The two eyes of a camera, or null where they are as they come. */
export function readCameraStereo(data) {
  const s = data.sub('stereo');
  if (!s) return null;
  const flag = s.get('flag') ?? 0;
  const angle = (key, def) => { const v = s.get(key); return v === undefined ? def : Math.round(v * DEG * 1e4) / 1e4; };
  const out = {
    mode: ['OFFAXIS', 'PARALLEL', 'TOE'][s.get('convergence_mode') ?? 0] ?? 'OFFAXIS', pivot: ['LEFT', 'RIGHT', 'CENTER'][s.get('pivot') ?? 0] ?? 'LEFT',
    distance: tidy(s.get('interocular_distance') ?? 0.065), plane: tidy(s.get('convergence_distance') ?? 1.95), spherical: Boolean(flag & 1), poleMerge: Boolean(flag & 2),
    poleFrom: angle('pole_merge_angle_from', 60), poleTo: angle('pole_merge_angle_to', 75),
  };
  const plain = out.mode === 'OFFAXIS' && out.pivot === 'LEFT' && !flag && Math.abs(out.distance - 0.065) < 1e-6 && Math.abs(out.plane - 1.95) < 1e-6;
  return plain ? null : out;
}

/** The lists of what lights shine on and what stops them, as light collections shared by the objects that name them. */
export function lightLinkReader(file, doc, { link, idOf }) {
  const made = new Map();
  const listAt = (pointer) => {
    if (!pointer) return null;
    if (made.has(pointer)) return made.get(pointer);
    const rec = recordAt(file, pointer);
    if (!rec) return null;
    const state = (x) => (x.sub('light_linking')?.get('link_state') === 1 ? 'EXCLUDE' : 'INCLUDE');
    const items = [...listOf(file, rec.sub('gobject')).map((x) => ({ object: link(x.get('ob')), state: state(x) })), ...listOf(file, rec.sub('children')).map((x) => ({ collection: idOf(x.get('collection')), state: state(x) }))].filter((x) => x.object || x.collection);
    const entry = { id: newId('lk'), name: nameIn(file, pointer) ?? 'Light Linking', items };
    (doc.lightCollections ??= []).push(entry);
    made.set(pointer, entry.id);
    return entry.id;
  };
  return (ob, obj) => {
    const l = recordAt(file, ob.get('light_linking'));
    const [receivers, blockers] = [listAt(l?.get('receiver_collection')), listAt(l?.get('blocker_collection'))];
    if (receivers || blockers) obj.lightLinking = { ...(receivers && { receivers }), ...(blockers && { blockers }) };
  };
}

/** The collections that are named by light linking only: lists, not places. */
export function lightLists(file, objects) {
  const out = new Set();
  for (const ob of objects) { const l = recordAt(file, ob.get('light_linking')); for (const key of ['receiver_collection', 'blocker_collection']) if (l?.get(key)) out.add(l.get(key)); }
  return out;
}
export const joinCollections = (obj, ids) => { for (const id of ids) linkObject(obj, id); };

const PARENT_TYPES = { 5: 'VERTEX', 6: 'VERTEX_3', 7: 'BONE' };
/** How an object hangs on its parent when not on the whole of it, for parents that have what it names. */
export function readParentKind(ob, obj, parent, bones) {
  const kind = PARENT_TYPES[(ob.get('partype') ?? 0) & 15];
  if (kind === 'BONE') {
    const bone = parent.type === 'ARMATURE' ? parent.data.bones[bones(ob.get('parsubstr'))] : null;
    if (bone) Object.assign(obj, { parentType: 'BONE', parentBone: bone.name });
  } else if (kind) Object.assign(obj, { parentType: kind, parentVerts: [ob.get('par1'), ob.get('par2'), ob.get('par3')].slice(0, kind === 'VERTEX' ? 1 : 3).map((x) => x ?? 0) });
}

/** The deltas of an object, its turn as XYZ angles like the object's own. */
export function readDeltas(ob, obj) {
  const loc = ob.get('dloc');
  if (loc?.some(Boolean)) obj.deltaLocation = tidy([...loc]);
  const of = { loc: null, size: null, scale: null, rotmode: ob.get('rotmode') ?? 1, rot: ob.get('drot'), quat: ob.get('dquat'), rotAxis: ob.get('drotAxis'), rotAngle: ob.get('drotAngle') };
  if (of.quat && !of.quat.some(Boolean)) of.quat = null;
  const q = new Quaternion().setFromRotationMatrix(blendObjectMatrix({ get: (key) => of[key] }));
  if (Math.abs(q.w) < 1 - 1e-12) { const e = new Euler().setFromQuaternion(q, 'ZYX'); obj.deltaRotation = of.rotmode === 1 ? of.rot.map((a) => a * DEG) : [e.x * DEG, e.y * DEG, e.z * DEG]; }
  const size = ob.get('dscale') ?? ob.get('dsize');
  // Before there was a factor these were added, and nothing was said with nothing.
  if (ob.get('dscale') && size.some((x) => x !== 1) && size.every(Boolean)) obj.deltaScale = tidy([...size]);
}

/** The picture an empty shows, and from where. */
export function readPictureEmpty(ob, image) {
  const hides = ob.get('empty_image_visibility_flag') ?? 0;
  return {
    display: 'IMAGE', image: image(ob.get('data')) ?? null, offset: tidy([...(ob.get('ima_ofs') ?? [-0.5, -0.5])]), opacity: (ob.get('empty_image_flag') ?? 0) & 1 ? tidy(ob.get('col')?.[3] ?? 1) : 1,
    depth: ['DEFAULT', 'FRONT', 'BACK'][ob.get('empty_image_depth') ?? 0] ?? 'DEFAULT', side: hides & 8 ? 'BACK' : hides & 4 ? 'FRONT' : 'DOUBLE_SIDED',
    inPersp: !(hides & 1), inOrtho: !(hides & 2), alongAxis: Boolean(hides & 16),
  };
}

export function readSpeaker(data) {
  const of = (key, name, def) => [key, tidy(data.get(name) ?? def)];
  return {
    ...defaultSpeaker(), muted: Boolean((data.get('flag') ?? 0) & 2),
    ...Object.fromEntries([of('volume', 'volume', 1), of('pitch', 'pitch', 1), of('volumeMin', 'volume_min', 0), of('volumeMax', 'volume_max', 1), of('attenuation', 'attenuation', 1), of('distanceReference', 'distance_reference', 1), of('distanceMax', 'distance_max', 3.4e38), of('coneAngleInner', 'cone_angle_inner', 360), of('coneAngleOuter', 'cone_angle_outer', 360), of('coneVolumeOuter', 'cone_volume_outer', 1)]),
  };
}
