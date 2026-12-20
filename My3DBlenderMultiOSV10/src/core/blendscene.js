// A .blend file as a scene: objects, parents and collections, meshes with weights and shape keys, curves, texts, surfaces, metaballs, lattices,
// hair and drawings, node trees, movie clips and masks (blendclips.js), modifiers, constraints, armatures, lights, cameras, physics and animation. Fields are found by name through the file's own struct table (blendfile.js), so it follows the version that saved it.
// Nothing in the file is run: scripts and drivers stay behind. Checked against a real Blender: npm run verify:blender.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { addIK, ikPath, iksOf } from './ikchain.js';
import { evalFCurve, insertKey } from './anim.js';
import { tieChildOf } from './constraintenv.js';
import { BONE_CONSTRAINTS, createBone, createBoneConstraint, rollFromAxes } from './armature.js';
import { assetPose, boneCurve, readArmature, readBone, readIK, readPose, readSplineIK, scaledKeys } from './blendrig.js';
import { figureOf } from './poseassets.js';
import { blendObjectMatrix, follow, listOf, openBlend, readBlendMesh, record } from './blendfile.js';
import { readGreasePencil, readOldDrawing } from './blenddrawings.js';
import { effectKeyPath, readEffects } from './blendeffects.js';
import { collectionLineArt, objectLineArt } from './blendlineart.js';
import { lookReader, nameOf, packedBytes } from './blendmaterials.js';
import { toBytes } from './bytes64.js';
import { SAFE_DEFAULTS } from './scenepresets.js';
import { DISTANCE_MODELS, SCENE_AUDIO } from './speakersound.js';
import { PLAIN_WHITE } from './whiteview.js';
import { readSculptedDetail } from './blendmultires.js';
import { followed, readNodesModifier, readProperties } from './blendnodes.js';
import { readCloth, readDeflect, readDynamicPaint, readFluid, readHairKeys, readParticles, readRigidBody, readRigidConstraint, readSoftBody } from './blendphysics.js';
import { defaultCollision } from './clothsettings.js';
import { readCurveMapping } from './blendnodes.js';
import { readVolumeDisplace, textureReader } from './blendtextures.js';
import { addTexture } from './textureuse.js';
import { finishConstraint, movedBy, readDrawingModifier, readModifier, recordAt, settingsOf, tidy } from './blendsettings.js';
import { addMeshValues, readCloud, readHair } from './blendhair.js';
import { groupNames, readCurve, readLattice, readMeta, readSurface, readText } from './blendshapes.js';
import { freeName } from './opprops.js';
import { linkCollection } from './viewlayers.js';
import { GEOMETRY_TYPES, addObject, cameraData, createConstraint, defaultCamera, defaultLight, evaluatedMesh, getObject, newId, setFrame, worldMatrix } from './doc.js';
import { readCamera } from './blendcamera.js';
import { readFootage } from './blendclips.js';
import { solverInverse } from './trackconstraints.js';
import { readExporters } from './exporters.js';
import { freshLayers, joinCollections, lightLinkReader, lightLists, readCameraStereo, readCollectionFlags, readDeltas, readMultiview, readParentKind, readPictureEmpty, readSpeaker, readViewLayers } from './blendlayers.js';
import { readVolume } from './blendvolume.js';
import { defaultLightProbe } from './lightprobes.js';
import { v3 } from './mesh.js';
import { defaultDenoising } from './nodes-denoise.js';
import { bindModifier } from './modifiers.js';
import { readRays } from './rays.js';

const DEG = 180 / Math.PI;
const OB = { EMPTY: 0, MESH: 1, CURVE: 2, SURFACE: 3, TEXT: 4, META: 5, LIGHT: 10, CAMERA: 11, SPEAKER: 12, LIGHT_PROBE: 13, LATTICE: 22, ARMATURE: 25, OLD_DRAWING: 26, HAIR: 27, POINTS: 28, VOLUME: 29, DRAWING: 30 };
const OB_WORDS = { [OB.VOLUME]: 'a volume' };
const QUATERNION = 0;
const AXIS_ANGLE = -1;

/** Struct name to constraint. Only the data block says which kind a constraint is across versions. */
const CONSTRAINT_READERS = {
  bLocateLikeConstraint: 'COPY_LOCATION',
  bRotateLikeConstraint: 'COPY_ROTATION',
  bSizeLikeConstraint: 'COPY_SCALE',
  bTransLikeConstraint: 'COPY_TRANSFORMS',
  bTrackToConstraint: 'TRACK_TO',
  bDampTrackConstraint: 'DAMPED_TRACK',
  bChildOfConstraint: 'CHILD_OF',
  bDistLimitConstraint: 'LIMIT_DISTANCE',
  bMinMaxConstraint: 'FLOOR',
  bRotLimitConstraint: 'LIMIT_ROTATION',
  bSizeLimitConstraint: 'LIMIT_SCALE',
  bLockTrackConstraint: 'LOCKED_TRACK',
  bStretchToConstraint: 'STRETCH_TO',
  bSameVolumeConstraint: 'MAINTAIN_VOLUME',
  bPivotConstraint: 'PIVOT',
  bFollowPathConstraint: 'FOLLOW_PATH',
  bClampToConstraint: 'CLAMP_TO',
  bLocLimitConstraint: 'LIMIT_LOCATION',
  bTransformConstraint: 'TRANSFORMATION',
  bSplineIKConstraint: 'SPLINE_IK',
  bArmatureConstraint: 'ARMATURE',
  bActionConstraint: 'ACTION',
  bShrinkwrapConstraint: 'SHRINKWRAP',
  bCameraSolverConstraint: 'CAMERA_SOLVER',
  bObjectSolverConstraint: 'OBJECT_SOLVER',
  bFollowTrackConstraint: 'FOLLOW_TRACK',
};
/** bActionConstraint's numbers, as Blender 4.5 writes them. */
const ACTION_CHANNEL = { 0: 'ROTATION_X', 1: 'ROTATION_Y', 2: 'ROTATION_Z', 10: 'SCALE_X', 11: 'SCALE_Y', 12: 'SCALE_Z', 20: 'LOCATION_X', 21: 'LOCATION_Y', 22: 'LOCATION_Z' };
const ACTION_MIX = { 0: 'AFTER_FULL', 1: 'AFTER', 2: 'BEFORE', 3: 'BEFORE_FULL', 4: 'AFTER_SPLIT', 5: 'BEFORE_SPLIT', 6: 'REPLACE' };

const DEGREES = 180 / Math.PI;
const AXIS_NAMES = ['X', 'Y', 'Z', '-X', '-Y', '-Z'];

/** A bone constraint from the file, or null when this program has no such kind. */
function readBoneConstraint(con, d, kind, link, file) {
  if (!BONE_CONSTRAINTS[kind]) return null;
  const c = createBoneConstraint(kind);
  c.name = con.get('name') ?? c.name;
  c.influence = con.get('enforce') ?? 1;
  if (con.get('flag') != null && (con.get('flag') & 512)) c.enabled = false;
  if ('target' in c) { c.target = link(d.get('tar')); c.subtarget = d.get('subtarget') ?? ''; }
  const flag = d.get('flag') ?? 0;
  switch (kind) {
    case 'SPLINE_IK': readSplineIK(c, d); break;
    case 'ACTION': {
      // The action itself is read by the caller, which knows the rig.
      c.channel = ACTION_CHANNEL[d.get('type') ?? 20] ?? 'LOCATION_X';
      // Blender keeps a rotation range in degrees here, unlike its other angles.
      c.min = d.get('min') ?? 0;
      c.max = d.get('max') ?? 0;
      c.frameStart = d.get('start') ?? 1;
      c.frameEnd = d.get('end') ?? 1;
      c.mix = ACTION_MIX[d.get('mix_mode') ?? 5] ?? 'BEFORE_SPLIT';
      c.targetSpace = con.get('tarspace') === 1 ? 'LOCAL' : 'WORLD';
      c.useEvalTime = !!(flag & 2);
      c.evalTime = d.get('eval_time') ?? 0;
      break;
    }
    case 'ARMATURE': {
      const flag = d.get('flag') ?? 0;
      Object.assign(c, { preserveVolume: !!(flag & 1), envelopes: !!(flag & 2), ...('currentLocation' in c ? { currentLocation: !!(flag & 4) } : {}) });
      c.targets = listOf(file, d.sub('targets')).map((t) => ({ target: link(t.get('tar')), subtarget: t.get('subtarget') ?? '', weight: tidy(t.get('weight') ?? 1) }));
      break;
    }
    default:
  }
  return c;
}

// ─────────────── animation

/** The curves an AnimData drives: from the old list, or from the layers and slots actions have had since 4.4. */
function curvesOf(file, owner) {
  const pointer = owner.get('adt');
  const block = follow(file, pointer);
  if (!block) return [];
  const adt = record(file, file.structs[block.index], block.data);
  const actionBlock = follow(file, adt.get('action'));
  if (!actionBlock) return [];
  return actionCurves(file, record(file, file.structs[actionBlock.index], actionBlock.data), adt.get('slot_handle'));
}

/** A sound of the file as a clip of the document, once for every sound: only one packed into the file can be. */
function soundReader(file, doc) {
  const made = new Map();
  return (pointer, rec) => {
    if (made.has(pointer)) return made.get(pointer);
    const bytes = packedBytes(file, rec.get('packedfile'));
    const path = (rec.get('filepath') ?? rec.get('name') ?? '').replace(/^\/\//, '');
    const name = nameOf(rec, 'Sound');
    const kind = (/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? /\.([a-z0-9]+)$/i.exec(name)?.[1] ?? 'wav').toLowerCase();
    const clip = bytes?.length ? { id: newId('clip'), name, kind: 'SOUND', dataUrl: `data:audio/${kind === 'mp3' ? 'mpeg' : kind};base64,${toBytes(bytes)}`, tracks: [], ...((rec.get('flags') ?? 0) & 8 ? { mono: true } : {}) } : null;
    if (clip) (doc.clips ??= []).push(clip);
    made.set(pointer, clip?.id ?? null);
    return clip?.id ?? null;
  };
}
/** How keys run on to the next, how they ease, and their kinds, by their numbers in the file. */
const KEY_IPO = ['CONSTANT', 'LINEAR', 'BEZIER', 'BACK', 'BOUNCE', 'CIRC', 'CUBIC', 'ELASTIC', 'EXPO', 'QUAD', 'QUART', 'QUINT', 'SINE'];
const KEY_EASING = ['AUTO', 'IN', 'OUT', 'IN_OUT'];
const KEY_KIND = ['KEYFRAME', 'EXTREME', 'BREAKDOWN', 'JITTER', 'MOVING_HOLD', 'GENERATED'];
/** An action's curves: from the old list, or the channel bag of one slot (null: any) of a layered action. */
function actionCurves(file, action, slot) {
  const out = [];
  const read = (curve) => {
    const path = follow(file, curve.get('rna_path'));
    const bezt = follow(file, curve.get('bezt'));
    const count = curve.get('totvert') ?? 0;
    if (!path || !bezt || !count) return;
    const struct = file.structs[bezt.index];
    const keys = [];
    for (let i = 0; i < count; i++) {
      const b = record(file, struct, bezt.data + i * struct.size);
      const vec = b.get('vec');
      const key = { f: vec[3], v: vec[4], hl: [vec[0], vec[1]], hr: [vec[6], vec[7]], interp: KEY_IPO[b.get('ipo') ?? 2] ?? 'BEZIER' };
      const easing = KEY_EASING[b.get('easing') ?? 0];
      key.easing = easing;
      if (key.interp === 'BACK') key.back = b.get('back') ?? 1.70158;
      if (key.interp === 'ELASTIC') { key.amplitude = b.get('amplitude') ?? 0.8; key.period = b.get('period') ?? 4.1; }
      const type = KEY_KIND[b.get('hide') ?? 0];
      if (type !== 'KEYFRAME') key.type = type;
      keys.push(key);
    }
    out.push({ path: file.text(path), index: curve.get('array_index') ?? 0, keys });
  };
  // Layered actions: arrays of pointers, and only the channels of this owner's slot.
  const pointers = (rec, name, countName) => {
    const b = follow(file, rec.get(name));
    const n = rec.get(countName) ?? 0;
    if (!b) return [];
    return Array.from({ length: n }, (_, i) => follow(file, file.ptr(b.data + i * file.pointer))).filter(Boolean).map((x) => record(file, file.structs[x.index], x.data));
  };
  for (const data of pointers(action, 'strip_keyframe_data_array', 'strip_keyframe_data_array_num')) {
    for (const bag of pointers(data, 'channelbag_array', 'channelbag_array_num')) {
      if (slot != null && bag.get('slot_handle') !== slot) continue;
      for (const curve of pointers(bag, 'fcurve_array', 'fcurve_array_num')) read(curve);
    }
  }
  // Newer files keep the old list beside the layers, with the curves of every slot in it.
  if (!out.length && !(action.get('strip_keyframe_data_array_num') > 0)) for (const curve of listOf(file, action.sub('curves'))) read(curve);
  return out;
}

/** A curve's value at a frame, through the same evaluation everything here animates with. */
const valueAt = (keys, frame) => evalFCurve({ fcurves: { x: keys } }, 'x', frame);

/** A pose channel's or an object's transform at a frame. `paths` turns a property into the curve path. */
function channelTransform(rec, curves, frame, paths) {
  const pick = (field, property, fallback) => {
    const base = rec.get(field) ?? fallback;
    return base.map((v, k) => {
      const curve = curves.find((c) => c.path === paths(property) && c.index === k);
      return curve ? valueAt(curve.keys, frame) : v;
    });
  };
  const size = pick('size', 'scale', [1, 1, 1]);
  const location = pick('loc', 'location', [0, 0, 0]);
  const mode = rec.get('rotmode') ?? 1;
  let q;
  if (mode === QUATERNION) { const v = pick('quat', 'rotation_quaternion', [1, 0, 0, 0]); q = new Quaternion(v[1], v[2], v[3], v[0]).normalize(); }
  else if (mode === AXIS_ANGLE) {
    const axis = rec.get('rotAxis') ?? [0, 1, 0];
    const angle = rec.get('rotAngle') ?? 0;
    const v = [angle, ...axis].map((x, k) => { const curve = curves.find((c) => c.path === paths('rotation_axis_angle') && c.index === k); return curve ? valueAt(curve.keys, frame) : x; });
    q = new Quaternion().setFromAxisAngle(new Vector3(v[1], v[2], v[3]).normalize(), v[0]);
  } else {
    const r = pick(rec.has('eul') ? 'eul' : 'rot', 'rotation_euler', [0, 0, 0]);
    const order = { 1: 'ZYX', 2: 'YZX', 3: 'ZXY', 4: 'XZY', 5: 'YXZ', 6: 'XYZ' }[mode] ?? 'ZYX';
    q = new Quaternion().setFromEuler(new Euler(r[0], r[1], r[2], order));
  }
  return new Matrix4().compose(new Vector3(...location), q, new Vector3(...size));
}

const unwrap = (angle, previous) => (previous == null ? angle : angle + Math.round((previous - angle) / 360) * 360);

const SHOWS = { show_viewport: 'show', show_render: 'showRender' };
/** Settings of an object's data that may carry keys → ours, and what one of theirs is in ours. */
const DATA_KEYS = {
  LIGHT: {
    energy: 'energy', color: 'color', shadow_soft_size: 'radius', angle: ['radius', 0.5], spot_size: ['spotSize', DEG], spot_blend: 'spotBlend', size: 'size', size_y: 'sizeY', spread: ['spread', DEG], use_shadow: 'castShadow',
  },
  CAMERA: {
    lens: 'lens', sensor_width: 'sensor', sensor_height: 'sensorHeight', shift_x: 'shiftX', shift_y: 'shiftY', clip_start: 'clipStart', clip_end: 'clipEnd', ortho_scale: 'orthoScale', 'dof.focus_distance': 'dofFocus', 'dof.aperture_fstop': 'fstop', 'dof.use_dof': 'dofEnabled',
  },
};

// ─────────────── the scene

const EMPTY_SHAPES = { 1: 'ARROWS', 2: 'PLAIN_AXES', 3: 'CIRCLE', 4: 'SINGLE_ARROW', 5: 'CUBE', 6: 'SPHERE', 7: 'CONE' };
/** What an empty shows, and the collection it stands for. */
function readEmpty(ob, places, image) {
  const shape = ob.get('empty_drawtype') ?? 2;
  const data = { display: EMPTY_SHAPES[shape] ?? 'PLAIN_AXES', size: tidy(ob.get('empty_drawsize') ?? 1) };
  if (shape === 8) Object.assign(data, readPictureEmpty(ob, image));
  if ((ob.get('transflag') ?? 0) & 256) { const id = places.idOf(ob.get('dup_group') ?? ob.get('instance_collection')); if (id) data.instanceCollection = id; }
  return data;
}

/** A light probe: the sphere, the plane or the volume. What was baked stays behind; baking again makes it. */
function readProbe(lp) {
  const kind = { 0: 'SPHERE', 1: 'PLANE', 2: 'VOLUME' }[lp.get('type') ?? 0] ?? 'SPHERE';
  const p = defaultLightProbe(kind);
  const set = (key, field) => { const v = lp.get(field); if (v != null) p[key] = tidy(v); };
  set('falloff', 'falloff');
  if (kind !== 'PLANE') { set('clipStart', 'clipsta'); set('clipEnd', 'clipend'); set('intensity', 'intensity'); }
  if (kind !== 'VOLUME') set('distance', 'distinf');
  if (kind === 'SPHERE') { p.influence = lp.get('attenuation_type') === 1 ? 'BOX' : 'ELLIPSOID'; p.parallax = lp.get('parallax_type') === 1 ? 'BOX' : 'ELLIPSOID'; p.customParallax = Boolean((lp.get('flag') ?? 0) & 1); set('parallaxDistance', 'distpar'); }
  if (kind === 'PLANE') set('clipOffset', 'clipsta');
  if (kind === 'VOLUME') { p.resolution = ['x', 'y', 'z'].map((a) => lp.get(`grid_resolution_${a}`) ?? 4); set('normalBias', 'grid_normal_bias'); set('facing', 'grid_facing_bias'); set('validity', 'grid_validity_threshold'); }
  return p;
}

/**
 * The file's collections as the document's: a tree under the scene's own, with what is hidden or left out of the view. A collection no scene holds is
 * there for its instances only, so it is left out of the view here. Returns how to find each object's place in them.
 */
function readCollections(file, doc, listed = new Set()) {
  const ids = new Map();
  const holders = new Map();
  const hidden = new Set();
  const scene = activeScene(file);
  const layer = scene && currentLayer(file, scene);
  if (layer) {
    for (const b of listOf(file, layer.sub('object_bases'))) if ((b.get('flag') ?? 0) & 256) hidden.add(b.get('object'));
  }
  const root = doc.collections.find((c) => !c.parent)?.id ?? 'col_root';
  const join = (rec, pointer, id) => { for (const o of listOf(file, rec.sub('gobject'))) { const ob = o.get('ob'); if (!holders.has(ob)) holders.set(ob, []); holders.get(ob).push(id ?? pointer); } };
  const add = (pointer, parent, loose) => {
    // One that is in several is the same one in each.
    if (ids.has(pointer)) { const col = doc.collections.find((c) => c.id === ids.get(pointer)); linkCollection(doc, col, parent); return; }
    const rec = recordAt(file, pointer);
    if (!rec) return;
    const name = nameOf(rec, 'Collection');
    // The collection a new document comes with, still empty, takes the place of the one of its name.
    let col = doc.collections.find((c) => c.name === name && c.parent === parent && ![...ids.values()].includes(c.id) && !doc.objects.some((o) => o.collection === c.id));
    if (!col) { col = { id: newId('col'), name, parent, hide: false, exclude: false }; doc.collections.push(col); }
    if (loose) col.exclude = true;
    readCollectionFlags(rec, col);
    readExporters(file, rec, col);
    const at = rec.get('dupli_ofs') ?? rec.get('instance_offset');
    if (at?.some(Boolean)) col.instanceOffset = tidy(at);
    const lines = collectionLineArt(rec);
    if (lines) col.lineArt = lines;
    ids.set(pointer, col.id);
    join(rec, pointer, col.id);
    for (const child of listOf(file, rec.sub('children'))) add(child.get('collection'), col.id, false);
  };
  const master = scene && recordAt(file, scene.get('master_collection'));
  const top = doc.activeCollection;
  if (master) { join(master, null, top); for (const child of listOf(file, master.sub('children'))) add(child.get('collection'), root, false); }
  // The lists a rigid body world keeps its members in are not the user's collections.
  const world = recordAt(file, scene?.get('rigidbody_world'));
  const lists = new Set([world?.get('group'), world?.get('constraints')]);
  const loose = file.blocks.filter((b) => b.code === 'GR' && !ids.has(b.old) && !lists.has(b.old) && !listed.has(b.old));
  const inside = new Set(loose.flatMap((b) => listOf(file, record(file, file.structs[b.index], b.data).sub('children')).map((x) => x.get('collection'))));
  for (const b of loose) if (!inside.has(b.old)) add(b.old, root, Boolean(master));
  return {
    file, hidden, idOf: (pointer) => ids.get(pointer) ?? null, home: (pointer) => holders.get(pointer)?.[0] ?? null,
    others: (pointer) => [...new Set(holders.get(pointer) ?? [])].slice(1),
  };
}

function activeScene(file) {
  const head = file.blocks.find((b) => b.code === 'GLOB');
  const current = head && recordAt(file, record(file, file.structs[head.index], head.data).get('curscene'));
  if (current) return current;
  const first = file.blocks.find((b) => b.code === 'SC');
  return first ? record(file, file.structs[first.index], first.data) : null;
}
function currentLayer(file, scene) {
  const head = file.blocks.find((b) => b.code === 'GLOB');
  const current = head && recordAt(file, record(file, file.structs[head.index], head.data).get('cur_view_layer'));
  return current?.structName === 'ViewLayer' ? current : listOf(file, scene.sub('view_layers'))[0] ?? null;
}

/** The pixels a scene renders. */
const sizeOf = (r) => { const part = (r?.get('size') ?? 100) / 100; return [(r?.get('xsch') ?? 1920) * part, (r?.get('ysch') ?? 1080) * part]; };

/** The bit of a scene's render mode that opens the shutter. */
const MOTION_BLUR = 1 << 14;
const DENOISE = { passes: ['NONE', 'ALBEDO', 'ALBEDO_NORMAL'], prefilter: ['NONE', 'FAST', 'ACCURATE'], quality: ['HIGH', 'BALANCED', 'FAST'] };
const sameAs = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** The denoiser and the open shutter, where the document's own are still as they came. The path tracer's settings are properties in the file: numbers, and only those that were changed. */
function readRenderLook(file, doc, scene, left) {
  const c = readProperties(file, scene.sub('id')?.get('properties')).get('cycles') ?? new Map();
  const r = doc.render;
  const pick = (key, list, def) => list[(c.get(key) ?? def) - 1] ?? list[def - 1];
  const group = (head, passes, prefilter, quality) => ({ passes: pick(`${head}denoising_input_passes`, DENOISE.passes, passes), prefilter: pick(`${head}denoising_prefilter`, DENOISE.prefilter, prefilter), quality: pick(`${head}denoising_quality`, DENOISE.quality, quality) });
  if (r.denoise === true && sameAs(r.denoising, defaultDenoising())) {
    r.denoise = Boolean(c.get('use_denoising') ?? true);
    Object.assign(r.denoising, group('', 3, 3, 1), { device: c.get('denoising_use_gpu') ? 'GPU' : 'CPU' });
    Object.assign(r.denoising.viewport, { enabled: Boolean(c.get('use_preview_denoising') ?? false) }, group('preview_', 2, 2, 2), { startSample: Math.max(1, c.get('preview_denoising_start_sample') ?? 1) });
    // The other denoiser of the file runs on one maker's cards; the network here takes its place.
    if (c.get('denoiser') === 2 || c.get('preview_denoiser') === 2) left.add('Scene: not used here: the OptiX denoiser (the neural network here stands in for it)');
  }
  // How much light one sample may bring, as the path tracer cuts it; the file holds only what was changed.
  if ((r.clampDirect ?? 0) === 0 && (r.clampIndirect ?? 10) === 10) Object.assign(r, { clampDirect: tidy(c.get('sample_clamp_direct') ?? 0), clampIndirect: tidy(c.get('sample_clamp_indirect') ?? 10) });
  const render = scene.sub('r');
  if (render && sameAs(r.motionBlur, { enabled: false, shutter: 0.5, position: 'CENTER' })) {
    const blurs = Boolean((render.get('mode') ?? 0) & MOTION_BLUR);
    r.motionBlur = { enabled: blurs, shutter: tidy(render.get('motion_blur_shutter') ?? render.get('blurfac') ?? 0.5), position: ['CENTER', 'START', 'END'][render.get('motion_blur_position') ?? 0] ?? 'CENTER' };
    const curve = render.sub('mblur_shutter_curve') && readCurveMapping(file, render.sub('mblur_shutter_curve'))[0];
    if (curve?.some((p) => Math.abs(p.y - curve[0].y) > 1e-5)) r.motionBlur.curve = curve.map((p) => `${tidy(p.x)},${tidy(p.y)}${p.handle === 'VECTOR' ? 'v' : ''}`).join(' ');
    if (c.get('rolling_shutter_type') === 1) Object.assign(r.motionBlur, { rolling: 'TOP', rollingDuration: tidy(c.get('rolling_shutter_duration') ?? 0.1) });
    const steps = scene.sub('eevee')?.get('motion_blur_steps');
    // There the steps are joined by a smear of their own; here each is a picture, and fewer than eight would show.
    if (steps > 8) r.motionBlur.steps = steps;
  }
}

/** Sound, white balance, threads, the rendered region and the safe areas of the file's scene, where the document keeps the plain ones. */
function readSceneSettings(file, doc, scene, link) {
  const audio = scene.sub('audio');
  if (audio && (!doc.audio || sameAs({ ...SCENE_AUDIO, ...doc.audio }, SCENE_AUDIO))) {
    doc.audio = { volume: tidy(audio.get('volume') ?? 1), model: DISTANCE_MODELS[audio.get('distance_model') ?? 2] ?? 'INVERSE_CLAMPED', speed: tidy(audio.get('speed_of_sound') ?? 343.3), doppler: tidy(audio.get('doppler_factor') ?? 1) };
  }
  const r = doc.render;
  const view = scene.sub('view_settings');
  if (view && (!r.whiteBalance || sameAs(r.whiteBalance, PLAIN_WHITE))) r.whiteBalance = { use: Boolean((view.get('flag') ?? 0) & VIEW_WHITE_BALANCE), temperature: tidy(view.get('temperature') ?? 6500), tint: tidy(view.get('tint') ?? 10) };
  const render = scene.sub('r');
  const mode = render?.get('mode') ?? 0;
  if (render && !r.threads && mode & FIXED_THREADS) r.threads = render.get('threads') ?? 0;
  const border = render?.sub('border');
  if (border && !r.useBorder) {
    r.border = { x0: tidy(border.get('xmin') ?? 0), y0: tidy(border.get('ymin') ?? 0), x1: tidy(border.get('xmax') ?? 1), y1: tidy(border.get('ymax') ?? 1) };
    r.useBorder = Boolean(mode & RENDER_BORDER);
  }
  // The file keeps one set of safe areas for the scene; here each camera has its own.
  const safe = scene.sub('safe_areas');
  if (safe) {
    const pair = (key, def) => tidy([...(safe.get(key) ?? def)]);
    const areas = { ...SAFE_DEFAULTS, title: pair('title', SAFE_DEFAULTS.title), action: pair('action', SAFE_DEFAULTS.action), titleCenter: pair('title_center', SAFE_DEFAULTS.titleCenter), actionCenter: pair('action_center', SAFE_DEFAULTS.actionCenter) };
    for (const b of file.blocks) {
      if (b.code !== 'OB') continue;
      const obj = doc.objects.find((o) => o.id === link(b.old));
      if (obj?.type === 'CAMERA') obj.data.safe = { ...areas, center: Boolean(obj.data.safe?.center) };
    }
  }
}
const VIEW_WHITE_BALANCE = 4;
const FIXED_THREADS = 1 << 19;
const RENDER_BORDER = 1 << 9;
/** The world, the compositor, the camera and how it is rendered: the file's current scene, where the document has none of its own. */
function readScene(file, doc, looks, link, left) {
  const scene = activeScene(file);
  if (!scene) return;
  looks.world(scene.get('world'));
  looks.compositor(scene.get('compositing_node_group') ?? scene.get('nodetree'), scene.get('use_nodes'), sizeOf(scene.sub('r')));
  const camera = link(scene.get('camera'));
  if (camera && !doc.activeCamera) doc.activeCamera = camera;
  readRenderLook(file, doc, scene, left);
  readSceneSettings(file, doc, scene, link);
  readMultiview(file, doc, scene);
  if (file.blocks.filter((b) => b.code === 'SC').length > 1) left.add(`Scenes: everything came into one; the look is that of ${nameOf(scene, 'Scene')}`);
}

/** Simulations that are modifiers in the file and the object's own here. False: nothing to say about it. */
const PHYSICS = {
  ClothModifierData: (m, c) => { const cloth = readCloth(c.file, m, c); return cloth && { cloth }; },
  SoftbodyModifierData: (m, c, ob) => { const soft = recordAt(c.file, ob.get('soft')); return soft && { softBody: readSoftBody(c.file, soft, ob.get('softflag') ?? 0, c) }; },
  CollisionModifierData: () => false,
  FluidModifierData: (m, c) => { const made = readFluid(c.file, m, c); if (made?.obstacle) return { collision: defaultCollision() }; return made ?? ((m.get('type') ?? 0) === 0 ? false : null); },
  DynamicPaintModifierData: (m, c) => { const dynamicPaint = readDynamicPaint(c.file, m, c); return dynamicPaint && { dynamicPaint }; },
};

/** Tells `set` the size of what reaches one modifier, through those before it. */
function sizeBefore(doc, obj, mod, set) {
  if (obj.modifiers[0] === mod && obj.type === 'MESH') return;
  evaluatedMesh(doc, obj, { bind: { mod, found: (mesh) => {
    if (!mesh.verts.length) return;
    const [lo, hi] = [[1e30, 1e30, 1e30], [-1e30, -1e30, -1e30]];
    for (const v of mesh.verts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
    set(hi.map((x, k) => x - lo[k]));
  } } });
}
const drawnSize = (obj) => {
  const all = obj.data.layers.flatMap((l) => l.strokes.flatMap((s) => s.points));
  return all.length ? [0, 1, 2].map((k) => Math.max(...all.map((p) => p[k])) - Math.min(...all.map((p) => p[k]))) : [0, 0, 0];
};

/**
 * Combed hair as this program keeps it. The file has each strand in the axes of the face it grows from (the normal, the edge from its first to its
 * third corner, and across) at its root; here it is the axes of one triangle of the face, along that triangle's first edge.
 */
/** How each point of a Surface Deform hangs on its target: [[point, [{ kind, verts, weights, out, share }…]]…]. */
function surfaceBinds(file, m) {
  const block = follow(file, m.get('verts'));
  if (!block) return [];
  const struct = file.structs[block.index];
  const numbers = (pointer, n, get) => { const b = follow(file, pointer); return b ? Array.from({ length: n }, (_, i) => file.view[get](b.data + i * 4, file.little)) : []; };
  return Array.from({ length: m.get('numverts') ?? 0 }, (_, i) => {
    const point = record(file, struct, block.data + i * struct.size);
    const list = follow(file, point.get('binds'));
    if (!list) return [i, []];
    const kind = file.structs[list.index];
    return [point.get('vertex_idx') ?? i, Array.from({ length: point.get('numbinds') ?? 0 }, (_, k) => {
      const b = record(file, kind, list.data + k * kind.size);
      const mode = b.get('mode');
      const n = b.get('numverts');
      return { kind: mode, verts: numbers(b.get('vert_inds'), n, 'getUint32'), weights: numbers(b.get('vert_weights'), mode === 1 ? n : 3, 'getFloat32'), out: b.get('normal_dist'), share: b.get('influence') };
    })];
  });
}
/** Where those points are when the target's vertices are at `target`. */
function hangingPoints(binds, target) {
  return binds.filter(([, list]) => list.length).map(([i, list]) => {
    let at = [0, 0, 0];
    for (const { kind, verts, weights, out, share } of list) {
      const p = verts.map((v) => target[v] ?? [0, 0, 0]);
      const around = p.reduce((n, a, k) => v3.add(n, v3.cross(a, p[(k + 1) % p.length])), [0, 0, 0]);
      // On a triangle, on a whole face, or between a side and the middle of the face.
      const on = kind === 2 ? [p[0], p[1], v3.mul(p.reduce((s, a) => v3.add(s, a), [0, 0, 0]), 1 / p.length)] : p;
      const q = weights.reduce((s, w, k) => v3.add(s, v3.mul(on[k] ?? [0, 0, 0], w)), [0, 0, 0]);
      at = v3.add(at, v3.mul(v3.add(q, v3.mul(v3.norm(around), out)), share));
    }
    return [i, at];
  });
}

export function rootedStrands(mesh, keys) {
  const tidied = (p) => p.map((x) => Math.round(x * 1e6) / 1e6);
  // Vertex 0 never stands last there, as a last 0 means there is no such corner.
  const turned = (p) => (p.length === 3 ? (p[2] === 0 ? [p[1], p[2], p[0]] : p) : p[2] === 0 || p[3] === 0 ? [p[2], p[3], p[0], p[1]] : p);
  // Roots are counted over triangles and quads: a face with more corners stands there as its triangles.
  const pieces = mesh.faces.flatMap((face, f) => (face.length < 5 ? [{ f, piece: turned(face) }] : clipEars(face.map((v) => mesh.verts[v])).map((t) => ({ f, piece: turned(t.map((k) => face[k])) }))));
  return keys.map(({ face: at, where, points, weights }) => {
    if (!pieces[at]) return null;
    const { f, piece } = pieces[at];
    const face = mesh.faces[f];
    const [a, b, c] = [0, 1, 2].map((k) => mesh.verts[piece[k]]);
    const normal = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a)));
    const up = v3.norm(v3.sub(b, a));
    const side = v3.cross(up, normal);
    const root = piece.reduce((sum, v, k) => v3.add(sum, v3.mul(mesh.verts[v], where[k] ?? 0)), [0, 0, 0]);
    const world = points.map((p) => v3.add(root, v3.add(v3.mul(side, p[0]), v3.add(v3.mul(up, p[1]), v3.mul(normal, p[2])))));
    // Which triangle of the face the root is in, and where in it.
    let best = null;
    for (let t = 0; t + 2 < face.length; t++) {
      const [p, q, r] = [face[0], face[t + 1], face[t + 2]].map((v) => mesh.verts[v]);
      const w = weightsAt(root, p, q, r);
      const low = Math.min(...w);
      if (!best || low > best.low) best = { t, w, low, p, q, r };
    }
    const x = v3.norm(v3.sub(best.q, best.p));
    const z = v3.norm(v3.cross(v3.sub(best.q, best.p), v3.sub(best.r, best.p)));
    const y = v3.cross(z, x);
    const foot = v3.add(v3.mul(best.p, best.w[0]), v3.add(v3.mul(best.q, best.w[1]), v3.mul(best.r, best.w[2])));
    return { f, t: best.t, b: tidied(best.w), pts: world.map((p) => { const d = v3.sub(p, foot); return tidied([v3.dot(d, x), v3.dot(d, y), v3.dot(d, z)]); }), w: weights };
  }).filter(Boolean);
}
/** A polygon cut into triangles ear by ear, taking every other corner, the way the file counts them: [[corner, corner, corner]…]. */
export function clipEars(points) {
  const normal = points.reduce((n, p, i) => v3.add(n, v3.cross(p, points[(i + 1) % points.length])), [0, 0, 0]);
  const turn = (a, b, c) => v3.dot(v3.cross(v3.sub(points[b], points[a]), v3.sub(points[c], points[b])), normal);
  const left = points.map((_, i) => i);
  const step = (i, by) => (i + by + left.length) % left.length;
  const ear = (i) => {
    const [a, b, c] = [left[step(i, -1)], left[i], left[step(i, 1)]];
    if (turn(a, b, c) < 0) return false;
    return !left.some((p, k) => p !== a && p !== b && p !== c && turn(left[step(k, -1)], p, left[step(k, 1)]) <= 0 && turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0);
  };
  const out = [];
  let from = 0;
  let way = 1;
  while (left.length > 3) {
    let i = from;
    for (let n = 0; n < left.length && !ear(i); n++) i = step(i, way);
    out.push([left[step(i, -1)], left[i], left[step(i, 1)]]);
    left.splice(i, 1);
    // Two corners further on, so that the triangles do not all meet in one.
    from = way > 0 ? step(i, 1) : step(i, -2);
    if (turn(left[step(from, -1)], left[from], left[step(from, 1)]) <= 0) { from = step(from, way); way = -way; }
  }
  return [...out, left];
}
function weightsAt(p, a, b, c) {
  const [u, v, w] = [v3.sub(b, a), v3.sub(c, a), v3.sub(p, a)];
  const [uu, uv, vv, wu, wv] = [v3.dot(u, u), v3.dot(u, v), v3.dot(v, v), v3.dot(w, u), v3.dot(w, v)];
  const d = uu * vv - uv * uv || 1e-30;
  const [s, t] = [(vv * wu - uv * wv) / d, (uu * wv - uv * wu) / d];
  return [1 - s - t, s, t];
}

/**
 * Adds what the file holds to the document and returns the new objects, with `left` listing in words what could not come along
 * (modifier kinds this program lacks, object types it cannot read from the file).
 */
export function importBlendScene(doc, input) {
  const file = openBlend(input);
  const blocks = new Map();
  for (const b of file.blocks) if (b.code === 'OB') blocks.set(b.old, record(file, file.structs[b.index], b.data));
  const created = [];
  const left = new Set();
  const made = new Map();
  const parts = [];
  /** What can only be settled when every object is in its place. */
  const last = [];
  const rigs = new Map();
  /** Actions read for Action constraints, by their place in the file. */
  const actions = new Map();

  const fresh = freshLayers(doc);
  const places = readCollections(file, doc, lightLists(file, blocks.values()));
  const link = (pointer) => (pointer && made.has(pointer) ? made.get(pointer).id : null);
  const soundOf = soundReader(file, doc);
  const looks = lookReader(file, doc, left, { object: link, collection: places.idOf, texture: (pointer) => textureOf(pointer), clip: (pointer) => footage.clip(pointer), mask: (pointer) => footage.mask(pointer) });
  const textureOf = textureReader(file, doc, { image: looks.image, name: (pointer) => nameOf(recordAt(file, pointer), ''), say: (text) => left.add(text), add: addTexture });
  for (const b of file.blocks) if (b.code === 'TE') textureOf(b.old);
  const current = activeScene(file);
  const footage = readFootage(file, doc, { scene: current, size: current && sizeOf(current.sub('r')), image: looks.image, say: (text) => left.add(text) });
  /** Datablocks that several objects share are read once for each, so that each can be changed. Names are Blender's own. */
  for (const [old, ob] of blocks) {
    const obj = addObject(doc, { type: 'EMPTY', name: nameOf(ob, 'Object') });
    made.set(old, obj);
    created.push(obj);
  }

  // First what the objects are, so that anything can point at anything.
  for (const [old, ob] of blocks) {
    const type = ob.get('type');
    const obj = made.get(old);
    const name = nameOf(ob, 'Object');
    const say = (text) => left.add(`${name}: ${text}`);
    const dataBlock = follow(file, ob.get('data'));
    const data = dataBlock ? record(file, file.structs[dataBlock.index], dataBlock.data) : null;
    let props = null;
    if (type === OB.MESH && dataBlock?.code === 'ME') {
      const { mesh } = readBlendMesh(file, dataBlock, ob);
      addMeshValues(file, dataBlock, mesh);
      props = { type: 'MESH', data: mesh };
    } else if (type === OB.ARMATURE && data) {
      const bones = [];
      const records = [];
      const walk = (list, parent) => {
        for (const b of list) {
          const index = bones.length;
          const made = createBone(b.get('name') ?? 'Bone', b.get('arm_head'), b.get('arm_tail'), parent);
          const frame = b.get('arm_mat');
          // The file states each bone's frame: with it, poses here mean what they mean there.
          made.useRoll = true;
          made.roll = rollFromAxes(made.head, made.tail, [frame[0], frame[1], frame[2]]);
          bones.push(made);
          records.push(b);

          walk(listOf(file, b.sub('childbase')), index);
        }
      };
      walk(listOf(file, data.sub('bonebase')), null);
      const at = (address) => records.findIndex((b) => b.address === address);
      records.forEach((b, i) => readBone(b, bones[i], (address) => bones[at(address)]?.name ?? ''));
      props = { type: 'ARMATURE', data: { bones, ...readArmature(file, data, bones, at, records.map((b) => b.get('layer') ?? 0)) } };
      rigs.set(old, { ids: bones.map((b) => b.name) });
    } else if (type === OB.LIGHT && data) {
      const kind = { 0: 'POINT', 1: 'SUN', 2: 'SPOT', 4: 'AREA' }[data.get('type')] ?? 'POINT';
      const light = defaultLight(kind);
      light.color = [data.get('r') ?? 1, data.get('g') ?? 1, data.get('b') ?? 1].map(tidy);
      light.energy = tidy(data.get('energy_new') ?? data.get('energy') ?? light.energy);
      const stops = data.get('exposure') ?? 0;
      light.radius = tidy(data.get('radius') ?? data.get('area') ?? light.radius);
      // A sun is as wide as the angle it is seen under.
      if (kind === 'SUN' && data.has('sun_angle')) light.radius = tidy(data.get('sun_angle') / 2);
      light.spotSize = tidy((data.get('spotsize') ?? 0.785) * DEG);
      light.spotBlend = tidy(data.get('spotblend') ?? light.spotBlend);
      light.size = tidy(data.get('area_size') ?? data.get('area') ?? light.size);
      if (data.get('mode') != null && !(data.get('mode') & 1)) light.castShadow = false;
      if (kind === 'AREA') {
        light.shape = { 1: 'RECTANGLE', 4: 'DISK', 5: 'ELLIPSE' }[data.get('area_shape')] ?? 'SQUARE';
        light.sizeY = tidy(data.get('area_sizey') ?? light.size);
        light.spread = tidy((data.get('area_spread') || Math.PI) * DEG);
      }
      // Before the switch there was, every lamp was a disc that turned to what it lit.
      if (kind === 'POINT' || kind === 'SPOT') light.softFalloff = file.version < 402 || Boolean(data.get('mode') & (1 << 21));
      if (stops) light.energy = tidy(light.energy * 2 ** stops);
      const traced = readProperties(file, data.sub('id')?.get('properties')).get('cycles');
      if (traced instanceof Map) {
        if (traced.has('max_bounces')) light.maxBounces = traced.get('max_bounces');
        if (traced.has('use_multiple_importance_sampling')) light.multipleImportance = Boolean(traced.get('use_multiple_importance_sampling'));
        if (kind === 'AREA' && traced.get('is_portal')) light.portal = true;
      }
      looks.lightTree(data, light, name);
      props = { type: 'LIGHT', data: light };
    } else if (type === OB.CAMERA && data) {
      const focusOn = (pointer) => last.push(() => {
        const to = made.get(pointer);
        if (!to) return;
        obj.data.dofObject = to.id;
        obj.data.dofFocus = tidy(cameraData(doc, obj).dofFocus);
      });
      props = { type: 'CAMERA', data: readCamera(file, data, defaultCamera(), { say, image: looks.image, focusOn, footage }) };
      const stereo = readCameraStereo(data);
      if (stereo) props.data.stereo = stereo;
      // Its script is a text of the document, as in the file.
      const { script } = props.data;
      if (script) {
        const same = (doc.texts ??= []).find((x) => x.body === script.source);
        if (!same) doc.texts.push({ id: newId('txt'), name: freeName(doc.texts.map((x) => x.name), script.name), body: script.source });
        script.text = (same ?? doc.texts.at(-1)).id;
        delete script.name;
      }
    } else if (type === OB.CURVE && data) {
      props = { type: 'CURVE', data: readCurve(file, data, { link, say }) };
    } else if (type === OB.SURFACE && data) {
      const { patches, lines } = readSurface(file, data);
      const pieces = [...patches.map((patch) => ({ type: 'SURFACE', data: patch })), ...(lines ? [{ type: 'CURVE', data: lines }] : [])];
      if (pieces.length) props = { ...pieces[0], rest: pieces.slice(1) };
    } else if (type === OB.TEXT && data) {
      props = { type: 'TEXT', data: readText(file, data, { link, say }) };
    } else if (type === OB.META && data) {
      props = { type: 'META', data: readMeta(file, data) };
    } else if (type === OB.LATTICE && data) {
      props = { type: 'LATTICE', data: readLattice(file, data, say) };
    } else if (type === OB.HAIR && data) {
      props = { type: 'CURVES', data: readHair(file, data, { link }) };
    } else if (type === OB.POINTS && data) {
      props = { type: 'POINTCLOUD', data: readCloud(file, data) };
    } else if (type === OB.LIGHT_PROBE && data) {
      props = { type: 'LIGHT_PROBE', data: readProbe(data) };
    } else if (type === OB.VOLUME && data) {
      props = { type: 'VOLUME', data: readVolume(file, data) };
    } else if (type === OB.SPEAKER && data) {
      props = { type: 'SPEAKER', data: readSpeaker(data) };
      const sound = recordAt(file, data.get('sound'));
      if (sound) { const clip = soundOf(data.get('sound'), sound); if (clip) props.data.sound = clip; else say('the sound it plays: its file is not in the .blend'); }
    } else if ((type === OB.DRAWING || type === OB.OLD_DRAWING) && data) {
      // Layers that follow another object need every object in its place.
      props = { type: 'GPENCIL', data: { layers: [], activeLayer: 0, modifiers: [] } };
    }
    if (!props) {
      if (type !== OB.EMPTY) say(`${OB_WORDS[type] ?? `object type ${type}`} (kept as an empty at its place)`);
      props = { type: 'EMPTY', data: readEmpty(ob, places, looks.image) };
    }
    const { rest, ...own } = props;
    Object.assign(obj, own);
    if (data && (GEOMETRY_TYPES.has(obj.type) || obj.type === 'VOLUME' || obj.type === 'GPENCIL')) obj.materials = materialsOf(ob, data);
    // A surface object here has one patch: each further one gets an object of its own, held by the first.
    for (const piece of rest ?? []) {
      const part = addObject(doc, { ...piece, name: `${name} part`, parent: obj.id, materials: [...obj.materials], collection: obj.collection });
      created.push(part);
      parts.push([obj, part]);
    }
  }

  let lastFrame = 0;
  const setKeys = (target, path, keys, scale = 1, offset = 0) => {
    target.anim ??= { fcurves: {}, nla: [] };
    target.anim.fcurves[path] = keys.map(({ f, v, hl, hr, ...rest }) => ({ ...rest, f, v: offset + v * scale, hl: [hl[0], offset + hl[1] * scale], hr: [hr[0], offset + hr[1] * scale], handleType: 'FREE' }));
    lastFrame = Math.max(lastFrame, ...keys.map((k) => k.f));
  };

  /** Keys on an object's own switches, and on the settings of its modifiers and constraints. */
  const settingKeys = (obj, curves, keyed) => {
    const own = { hide_viewport: 'hideViewport', hide_render: 'hideRender', pass_index: 'passIndex' };
    for (const { path, index, keys } of curves) {
      if (own[path]) { setKeys(obj, own[path], keys); continue; }
      if (path === 'color') { setKeys(obj, `color.${index}`, keys); continue; }
      const onEffect = effectKeyPath(obj, path, index);
      if (onEffect) { setKeys(obj, onEffect[0], keys, onEffect[1]); continue; }
      const [, list, name, rest] = /^(modifiers|constraints)\["((?:[^"\\]|\\.)*)"\](.+)$/.exec(path) ?? [];
      const thing = keyed.find((x) => x.list === list && x.name === name?.replace(/\\(.)/g, '$1'));
      const at = thing ? `${list}.${obj[list].indexOf(thing.item)}` : '';
      const socket = /^\["(.+)"\]$/.exec(rest ?? '')?.[1];
      const setting = rest?.slice(1);
      if (thing && setting === 'influence') { setKeys(obj, `${at}.influence`, keys); continue; }
      if (thing && SHOWS[setting]) { setKeys(obj, `${at}.${SHOWS[setting]}`, keys); continue; }
      if (thing && socket && thing.socket?.[socket] && !thing.socket[socket].includes('.')) {
        const now = thing.item.inputs[thing.socket[socket]];
        setKeys(obj, `${at}.inputs.${thing.socket[socket]}${Array.isArray(now) ? `.${index}` : ''}`, keys);
        continue;
      }
      const moved = thing && !socket ? movedBy(thing.build, setting, index) : [];
      for (const [key, a, b] of moved) if (key in thing.item) setKeys(obj, `${at}.${key}`, keys, b, a);
      if (!moved.length) left.add(`${obj.name}: keys on ${path}`);
    }
  };
  /** Keys on the data of an object: how strong a light is, how long a lens, how far a shape key is in. */
  const dataKeys = (obj, data) => {
    if (!data) return;
    const { data: own } = obj;
    const key = obj.type === 'MESH' ? recordAt(file, data.get('key')) : null;
    for (const { path, keys } of key ? curvesOf(file, key) : []) {
      const name = /^key_blocks\["((?:[^"\\]|\\.)*)"\]\.value$/.exec(path)?.[1].replace(/\\(.)/g, '$1');
      const i = own.shapeKeys?.findIndex((k) => k.name === name) ?? -1;
      if (i >= 0) setKeys(own, `shapeKeys.${i}.value`, keys); else left.add(`${obj.name}: keys on ${path}`);
    }
    const names = DATA_KEYS[obj.type];
    for (const { path, index, keys } of names ? curvesOf(file, data) : []) {
      const [to, by] = [names[path]].flat();
      if (!to || (path === 'angle' && own.kind !== 'SUN')) left.add(`${obj.name}: keys on ${path} of its data`);
      else setKeys(own, Array.isArray(own[to]) ? `${to}.${index}` : to, keys, path === 'energy' ? 2 ** (data.get('exposure') ?? 0) : by);
    }
  };

  const linkLight = lightLinkReader(file, doc, { link, idOf: places.idOf });
  /** Where everything stands, and what carries what. */
  for (const [old, ob] of blocks) {
    const obj = made.get(old);
    const mode = ob.get('rotmode') ?? 1;
    const parts = () => {
      const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
      blendObjectMatrix(ob).decompose(p, q, s);
      const e = new Euler().setFromQuaternion(q, 'ZYX');
      return { location: p.toArray(), rotation: [e.x * DEG, e.y * DEG, e.z * DEG], scale: s.toArray() };
    };
    Object.assign(obj, parts());
    obj.rotationMode = 'XYZ';
    if (mode === 1) obj.rotation = (ob.get('rot') ?? [0, 0, 0]).map((a) => a * DEG);
    readDeltas(ob, obj);
    const seen = ob.get('visibility_flag') ?? ob.get('restrictflag') ?? 0;
    if (seen & 1) obj.hideViewport = true;
    if (places.hidden.has(old)) obj.hide = true;
    if (seen & 512 && GEOMETRY_TYPES.has(obj.type)) obj.holdout = true;
    if (seen & 4) obj.hideRender = true;
    if (seen & 2) obj.hideSelect = true;
    if (seen & 1024 && GEOMETRY_TYPES.has(obj.type)) obj.shadowCatcher = true;
    readRays(obj, seen, file.version, readProperties(file, ob.sub('id')?.get('properties')).get('cycles_visibility'));
    obj.displayType = { 1: 'BOUNDS', 2: 'WIRE', 3: 'SOLID' }[ob.get('dt')] ?? 'TEXTURED';
    if (obj.type === 'GPENCIL' && (ob.get('dtx') ?? 0) & 64) obj.inFront = true;
    if (ob.get('index')) obj.passIndex = ob.get('index');
    const blur = readProperties(file, ob.sub('id')?.get('properties')).get('cycles');
    if (blur instanceof Map && ['use_motion_blur', 'use_deform_motion', 'motion_steps'].some((k) => blur.has(k))) obj.motionBlur = { use: Boolean(blur.get('use_motion_blur') ?? true), deform: Boolean(blur.get('use_deform_motion') ?? true), steps: blur.get('motion_steps') ?? 1 };
    const color = ob.get('col');
    if (color?.length === 4 && color.some((x) => x !== 1)) obj.color = color.map(tidy);
    const group = recordAt(file, ob.get('lightgroup'))?.get('name');
    if (group) { obj.lightGroup = group; const groups = (doc.viewLayers[0].lightGroups ??= []); if (!groups.some((g) => g.name === group)) groups.push({ name: group }); }
    for (const [key, value] of readProperties(file, ob.sub('id')?.get('properties'))) if (['number', 'string', 'boolean'].includes(typeof value) || Array.isArray(value)) obj.customProps[key] = value;
    obj.collection = places.home(old) ?? obj.collection;
    const lines = GEOMETRY_TYPES.has(obj.type) ? objectLineArt(ob) : null;
    if (lines) obj.lineArt = lines;
    joinCollections(obj, places.others(old));
    linkLight(ob, obj);
    const flag = ob.get('transflag') ?? 0;
    if (flag & 16 || flag & 512) {
      obj.instancing = { mode: flag & 16 ? 'VERTS' : 'FACES', scaleByArea: Boolean(flag & 1024), hideSources: !((ob.get('duplicator_visibility_flag') ?? 1) & 1) };
      if (flag & 16 && flag & 32) left.add(`${obj.name}: instances turned to the vertex normals`);
      if (flag & 1024 && Math.abs((ob.get('dupfacesca') ?? 1) - 1) > 1e-6) left.add(`${obj.name}: the scale factor of its face instances`);
    }

    // The parent, a bone being the point at its tail as it stands in the file.
    const parent = ob.get('parent');
    if (parent && made.has(parent)) {
      obj.parent = made.get(parent).id;
      const inverse = new Matrix4().fromArray(ob.get('parentinv') ?? new Matrix4().elements);
      readParentKind(ob, obj, made.get(parent), (name) => rigs.get(parent)?.ids.indexOf(name) ?? -1);
      obj.parentInverse = [...inverse.elements];
    }
  }

  for (const [old, ob] of blocks) {
    const obj = made.get(old);
    const mode = ob.get('rotmode') ?? 1;
    const c = {
      file, left, link, ob, self: obj.id, isCurve: obj.type === 'CURVE', mesh: obj.type === 'MESH' ? obj.data : null, shape: ob.get('data'), label: obj.name, groups: [], collection: places.idOf, image: looks.image, texture: textureOf,
      name: (pointer) => { const r = recordAt(file, pointer); return r?.sub('id') ? nameOf(r, '') : null; },
      path: (pointer) => { const ride = blocks.get(pointer); const cu = ride && recordAt(file, ride.get('data')); return cu ? { time: cu.get('ctime') ?? 0, length: cu.get('pathlen') || 100 } : null; },
      firstOf: (pointer) => { const g = recordAt(file, pointer); return g ? link(listOf(file, g.sub('gobject'))[0]?.get('ob')) : null; },
      later: (mod, set) => last.push(() => sizeBefore(doc, obj, mod, set)),
      size: () => {
        const verts = obj.data?.verts ?? [];
        if (!verts.length) return [0, 0, 0];
        return [0, 1, 2].map((k) => Math.max(...verts.map((v) => v[k])) - Math.min(...verts.map((v) => v[k])));
      },
    };
    c.groups = groupNames(file, ob.sub('defbase'));
    if (!c.groups.length && obj.type === 'MESH') { const names = recordAt(file, ob.get('data'))?.sub('vertex_group_names'); c.groups = names ? groupNames(file, names) : (obj.data.vgroups ?? []).map((g) => g.name); }
    const drawing = obj.type === 'GPENCIL';
    if (drawing) last.unshift(() => {
      const data = recordAt(file, ob.get('data'));
      const at = { say: (text) => left.add(`${obj.name}: ${text}`), world: (pointer) => (made.has(pointer) ? worldMatrix(doc, made.get(pointer)) : null), home: () => worldMatrix(doc, obj), image: looks.image };
      const { modifiers } = obj.data;
      obj.data = { ...(data.structName === 'GreasePencil' ? readGreasePencil(file, data, at) : readOldDrawing(file, data, at)), modifiers };
    });

    // Modifiers, in order. Those that stand for a simulation are the object's physics here.
    const keyed = [];
    const effects = drawing ? readEffects(file, ob, (pointer) => c.link(pointer)) : [];
    if (effects.length) obj.effects = effects;
    const entries = [...listOf(file, ob.sub('modifiers')), ...(drawing ? listOf(file, ob.sub('greasepencil_modifiers')) : [])];
    for (const m of entries) {
      const head = m.sub('modifier');
      const shown = head?.get('name') ?? m.structName;
      const on = head?.get('mode') ?? 3;
      const label = `${obj.name}: modifier ${shown}`;
      const cc = { ...c, label };
      if (/^(ParticleSystem|Surface)ModifierData$/.test(m.structName)) continue;
      const physics = PHYSICS[m.structName];
      if (physics) {
        const result = obj.type === 'MESH' && on & 3 ? physics(m, { ...cc, keys: obj.data.shapeKeys ?? [] }, ob, recordAt) : null;
        const sim = result?.cloth ?? result?.softBody; if (sim) sim.place = obj.modifiers.length;
        if (result) Object.assign(obj, result); else if (result !== false) left.add(label);
        continue;
      }
      if (drawing) {
        const read = readDrawingModifier(m, { ...cc, material: looks.materialId, size: () => drawnSize(obj) });
        if (!read) { left.add(label); continue; }
        Object.assign(read, { enabled: Boolean(on & 1), name: shown });
        obj.data.modifiers.push(read);
        if (read.type === 'HOOK') { const back = new Matrix4().fromArray(m.get('parentinv')).invert(); read.bound = { matrix: [...back.elements] }; }
        continue;
      }
      let read = null;
      if (GEOMETRY_TYPES.has(obj.type) || obj.type === 'VOLUME') read = m.structName === 'NodesModifierData' ? readNodesModifier(m, { ...cc, tree: looks.tree, material: looks.materialId }) : m.structName === 'VolumeDisplaceModifierData' ? readVolumeDisplace(m, cc) : readModifier(m, cc);
      if (!read) { left.add(label); continue; }
      const mod = { ...read, show: !!(on & 1), showRender: !!(on & 2), name: shown };
      // Waiting work holds the modifier itself, so it has to stay the same object.
      Object.assign(read, mod);
      obj.modifiers.push(read);
      settle(m, read, obj, cc);
      keyed.push({ list: 'modifiers', name: shown, item: read, build: (over) => (m.structName === 'NodesModifierData' ? null : readModifier(m, { ...cc, left: new Set(), later: () => {} }, over)), socket: read.socketNames });
      delete read.socketNames;
    }
    readPhysics(ob, obj, c);

    // Constraints
    for (const con of listOf(file, ob.sub('constraints'))) {
      const dataBlock = follow(file, con.get('data'));
      const kind = dataBlock && CONSTRAINT_READERS[file.structs[dataBlock.index].name];
      if (!kind) { left.add(`${obj.name}: constraint ${con.get('name')}`); continue; }
      const made2 = createConstraint(kind);
      const d = record(file, file.structs[dataBlock.index], dataBlock.data);
      made2.name = con.get('name') ?? made2.name;
      if ((con.get('flag') ?? 0) & 512) made2.enabled = false;
      if ('target' in made2) made2.target = c.link(d.get('tar'));
      if ('influence' in made2) made2.influence = con.get('enforce') ?? 1;
      if (kind === 'ARMATURE') {
        const read = readBoneConstraint(con, d, kind, (pointer) => c.link(pointer), file);
        for (const key of Object.keys(made2)) if (key in read && key !== 'type') made2[key] = read[key];
      }
      finishConstraint(made2, kind, d, con, { ...c, footage, label: `${obj.name}: constraint ${made2.name}` });
      obj.constraints.push(made2);
      keyed.push({ list: 'constraints', name: con.get('name'), item: made2, build: (over) => { const again = createConstraint(kind); finishConstraint(again, kind, d, con, { ...c, footage, left: new Set() }, over); return again; } });
    }

    const curves = curvesOf(file, ob);
    const plain = curves.filter((x) => !x.path.startsWith('pose.bones'));
    const direct = { location: ['location', 1], scale: ['scale', 1], rotation_euler: ['rotation', DEG] };
    settingKeys(obj, plain.filter((x) => !/^(location|scale|rotation_\w+)$/.test(x.path)), keyed);
    dataKeys(obj, recordAt(file, ob.get('data')));
    if (mode === 1 || !plain.some((x) => x.path.startsWith('rotation_'))) {
      for (const curve of plain) {
        const to = direct[curve.path];
        if (to) setKeys(obj, `${to[0]}.${curve.index}`, curve.keys, to[1]);
      }
    } else {
      // A rotation in another mode: turned into XYZ frame by frame.
      const frames = plain.flatMap((x) => x.keys.map((k) => k.f));
      const [from, to] = [Math.floor(Math.min(...frames)), Math.ceil(Math.max(...frames))];
      let before = [null, null, null];
      for (let f = from; f <= to; f++) {
        const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
        channelTransform(ob, plain, f, (x) => x).decompose(p, q, s);
        const e = new Euler().setFromQuaternion(q, 'ZYX');
        const rotation = [e.x * DEG, e.y * DEG, e.z * DEG].map((a, k) => unwrap(a, before[k]));
        before = rotation;
        for (const [name, values] of [['location', p.toArray()], ['rotation', rotation], ['scale', s.toArray()]]) values.forEach((v, k) => insertKey(obj, `${name}.${k}`, f, v, 'LINEAR'));
        lastFrame = Math.max(lastFrame, f);
      }
    }

    // A rig's pose and how it moves. Bones rest in the same frames there and here, so both are taken as they stand.
    if (rigs.has(old)) {
      const { bones } = obj.data;
      const index = new Map(bones.map((b, i) => [b.name, i]));
      const poseBlock = follow(file, ob.get('pose'));
      const pose = poseBlock ? record(file, file.structs[poseBlock.index], poseBlock.data) : null;
      const say = (text) => left.add(`${obj.name}: ${text}`);
      if (pose) readPose(file, pose, obj.data, { link: c.link, left: say });
      /** An action read through a constraint, into the library: the keys of the bones it moves. */
      const libraryAction = (actionBlock, slot) => {
        if (!actionBlock) return null;
        if (actions.has(actionBlock.old)) return actions.get(actionBlock.old);
        const act = record(file, file.structs[actionBlock.index], actionBlock.data);
        const fcurves = {};
        for (const curve of actionCurves(file, act, slot || null)) { const to = boneCurve(curve, index); if (to) fcurves[to.path] = scaledKeys(curve.keys, to.by); }
        doc.actions ??= [];
        const made = { id: `act${doc.actions.length}_${Date.now().toString(36)}`, name: nameOf(act, 'Action'), fcurves, bones: bones.map((b) => b.name) };
        doc.actions.push(made);
        actions.set(actionBlock.old, made);
        return made;
      };
      const ties = new Map();
      for (const channel of pose ? listOf(file, pose.sub('chanbase')) : []) {
        const i = index.get(channel.get('name'));
        const bone = bones[i];
        if (!bone) continue;
        for (const con of listOf(file, channel.sub('constraints'))) {
          const block = follow(file, con.get('data'));
          const data = block ? record(file, file.structs[block.index], block.data) : null;
          if (data && file.structs[block.index].name === 'bKinematicConstraint') {
            addIK(bone, readIK(data, con, { link: c.link, left: (text) => say(`${bone.name}: ${text}`) }));
            ties.set(`${i}/${con.get('name')}`, ikPath(iksOf(bone).length - 1));
          } else {
            const kind = block ? CONSTRAINT_READERS[file.structs[block.index].name] : null;
            const made3 = kind ? readBoneConstraint(con, data, kind, (pointer) => c.link(pointer), file) : null;
            if (made3?.type === 'ACTION') made3.action = libraryAction(follow(file, data.get('act')), data.get('action_slot_handle'))?.id ?? '';
            if (made3) { finishConstraint(made3, kind, data, con, { ...c, footage, label: `${obj.name}/${bone.name}: bone constraint ${made3.name}` }); (bone.constraints ??= []).push(made3); ties.set(`${i}/${con.get('name')}`, `constraints.${bone.constraints.length - 1}`); }
            else left.add(`${obj.name}/${bone.name}: bone constraint ${con.get('name')}`);
          }
        }
      }
      for (const curve of curves) {
        if (!curve.path.startsWith('pose.bones')) continue;
        const to = boneCurve(curve, index, ties);
        if (to) setKeys(obj.data, to.path, curve.keys, to.by); else say(`keys on ${curve.path}`);
      }
    }
  }
  readScene(file, doc, looks, link, left);
  const shown = activeScene(file);
  if (shown) readViewLayers(file, doc, shown, currentLayer(file, shown), fresh, { idOf: places.idOf, material: looks.materialId, world: looks.worldId, properties: (p) => readProperties(file, p), say: (text) => left.add(text) });
  for (const [obj, part] of parts) { part.collection = obj.collection; part.hide = obj.hide; part.hideRender = obj.hideRender; }
  for (const work of last) work();
  readPoseAssets();
  // Ties the file only asked for: from where things stand at its frame.
  setFrame(doc, doc.frame);
  for (const obj of created) {
    for (const c of obj.constraints) if (c.pending) { if (c.type === 'OBJECT_SOLVER') c.inverse = solverInverse(doc, obj, c); else tieChildOf(doc, obj, c); }
    (obj.type === 'ARMATURE' ? obj.data.bones : []).forEach((b, index) => { for (const c of b.constraints ?? []) if (c.pending && c.type !== 'OBJECT_SOLVER') tieChildOf(doc, obj, c, { arm: obj.data, index }); });
  }
  for (const holder of created.flatMap((o) => [o, ...(o.type === 'ARMATURE' ? o.data.bones : [])])) for (const c of holder.constraints ?? []) delete c.pending;
  if (lastFrame > doc.frameEnd) doc.frameEnd = Math.ceil(lastFrame);
  setFrame(doc, doc.frame);
  created.left = [...left];
  created.clips = footage.clips;
  return created;

  // ── what needs the file and the document of this import

  /** Actions of poses marked as assets, for the rig whose bones they name. */
  function readPoseAssets() {
    const skeletons = [...rigs.keys()].map((old) => made.get(old)?.data).filter(Boolean);
    if (!skeletons.length) return;
    for (const block of file.blocks) {
      if (block.code !== 'AC') continue;
      const act = record(file, file.structs[block.index], block.data);
      if (!follow(file, act.sub('id')?.get('asset_data'))) continue;
      const list = actionCurves(file, act, null).filter((x) => x.path.startsWith('pose.bones'));
      const best = skeletons.map((arm) => [arm, assetPose(list, arm.bones, valueAt)]).sort((a, b) => Object.keys(b[1]).length - Object.keys(a[1]).length)[0];
      if (list.length && Object.keys(best[1]).length) (doc.poseAssets ??= []).push({ id: newId('pose'), name: nameOf(act, 'Pose'), kind: 'POSE', catalog: 'Poses', pose: best[1], figure: figureOf(best[0]) });
    }
  }

  /** The materials of an object's slots, each from the object or from its data as the slot says. Empty slots count unless all are. */
  function materialsOf(ob, data) {
    const count = Math.max(data.get('totcol') ?? data.get('material_array_num') ?? data.get('material_array_size') ?? 0, ob.get('totcol') ?? 0);
    const [shared, own, which] = [follow(file, data.get('mat') ?? data.get('material_array')), follow(file, ob.get('mat')), follow(file, ob.get('matbits'))];
    const out = [];
    for (let i = 0; i < count; i++) {
      const from = which && file.bytes[which.data + i] ? own : shared;
      const block = from && follow(file, file.ptr(from.data + i * file.pointer));
      out.push(block ? looks.material(block).id : null);
    }
    return out.some(Boolean) ? out : [];
  }

  /** What a modifier needs after its settings: the points it holds, and what it was bound to. */
  function settle(m, mod, obj, cc) {
    if (mod.type === 'MULTIRES' && cc.mesh) {
      const me = followed(file, cc.shape);
      const disp = me && readSculptedDetail(file, me, obj.data, mod.total);
      // A level below the top is the top one's own vertices.
      if (disp) mod.disp = disp;
      return;
    }
    if (mod.type === 'HOOK') {
      const held = follow(file, m.get('indexar'));
      if (held) mod.verts = Array.from({ length: m.get('totindex') ?? 0 }, (_, i) => file.view.getInt32(held.data + i * 4, file.little)).sort((a, b) => a - b);
      const rest = new Matrix4().fromArray(m.get('parentinv')).invert();
      mod.bound = { matrix: [...rest.elements] };
      const note = (what) => left.add(`${cc.label}: ${what}`);
      // A hook that names no points and no group moves nothing there.
      if (!held && !m.get('name') && mod.strength) { mod.strength = 0; note('holds no points, so its strength is 0'); }
      return;
    }
    const was = { MESH_DEFORM: 'bindcagecos', SURFACE_DEFORM: 'verts', CORRECTIVE_SMOOTH: 'bind_coords', LAPLACIANDEFORM: 'vertexco' }[mod.type];
    if (!was || !follow(file, m.get(was))) return;
    last.push(() => {
      const other = getObject(doc, mod.object);
      const bind = () => { let bound = null; let place = null; evaluatedMesh(doc, obj, { bind: { mod, found: (mesh, ctx) => { bound = bindModifier(mesh, mod, ctx); place = ctx.matrixInLocal?.(mod.object); } } }); return bound && { ...bound, place }; };
      const now = bind();
      if (!now) return;
      let was = now;
      let off = Infinity;
      if (mod.type === 'MESH_DEFORM') {
        // The cage as it stood is kept in the file, in the world it was bound in; moving the cage as a whole bends nothing.
        const cage = follow(file, m.get('bindcagecos'));
        const back = new Matrix4().fromArray(now.place ?? new Matrix4().elements).multiply(new Matrix4().fromArray(m.get('bindmat')).invert());
        const count = m.get('totcagevert') ?? 0;
        if (cage && count === now.target?.length && Math.abs(back.determinant()) > 1e-12) {
          was = { ...now, target: Array.from({ length: count }, (_, i) => tidy(new Vector3(...[0, 1, 2].map((k) => file.view.getFloat32(cage.data + i * 12 + k * 4, file.little))).applyMatrix4(back).toArray())) };
          off = 0;
        }
      } else if (mod.type === 'SURFACE_DEFORM' && now.target) {
        // The file keeps how each point hangs on the surface, not the surface itself: it is taken as it is now or as it is without
        // its modifiers, whichever puts the points where they are.
        const binds = surfaceBinds(file, m);
        const misses = (target) => { const p = hangingPoints(binds, target); return p.reduce((s, [i, q]) => Math.max(s, v3.dist(q, now.verts[i] ?? [1e9, 0, 0])), 0); };
        off = binds.length ? misses(now.target) : Infinity;
        if (off > 1e-3 && other.type === 'MESH' && other.data.verts.length === now.target.length && now.place) {
          const place = new Matrix4().fromArray(now.place);
          const plain = other.data.verts.map((p) => tidy(new Vector3(...p).applyMatrix4(place).toArray()));
          const miss = misses(plain);
          if (miss < off) { was = { ...now, target: plain }; off = miss; }
        }
      }
      delete was.place;
      mod.bound = was;
      if (mod.type === 'CORRECTIVE_SMOOTH') {
        const rest = follow(file, m.get('bind_coords'));
        const count = m.get('bind_coords_num') ?? m.get('numverts') ?? 0;
        if (rest && count === was.verts.length) { mod.bound = { verts: Array.from({ length: count }, (_, i) => tidy([0, 1, 2].map((k) => file.view.getFloat32(rest.data + i * 12 + k * 4, file.little)))) }; off = 0; }
      }
      if (mod.type === 'LAPLACIANDEFORM') {
        const rest = follow(file, m.get('vertexco'));
        const count = (rest?.size ?? 0) / 12;
        if (rest && count === was.verts.length) { mod.bound = { verts: Array.from({ length: count }, (_, i) => tidy([0, 1, 2].map((k) => file.view.getFloat32(rest.data + i * 12 + k * 4, file.little)))) }; off = 0; }
      }
      if (off > 1e-3) left.add(`${cc.label}: bound again to what it follows as that is now`);
    });
  }

  /** Physics kept on the object itself: its body and joint, its field, its particles. */
  function readPhysics(ob, obj, c) {
    const collides = listOf(file, ob.sub('modifiers')).some((m) => m.structName === 'CollisionModifierData');
    const say = (what) => ({ ...c, label: `${obj.name}${what}` });
    const deflect = recordAt(file, ob.get('pd'));
    if (deflect) { const { collision, field } = readDeflect(file, deflect, collides, say('')); if (collision) obj.collision = collision; if (field) obj.field = field; }
    const body = recordAt(file, ob.get('rigidbody_object'));
    if (body && obj.type === 'MESH') obj.rigidBody = readRigidBody(body, say(': rigid body'));
    else if (body) left.add(`${obj.name}: rigid body`);
    const joint = recordAt(file, ob.get('rigidbody_constraint'));
    if (joint) { obj.rigidConstraint = readRigidConstraint(joint, say(': rigid body constraint')); if (!obj.rigidConstraint) left.add(`${obj.name}: rigid body constraint`); }
    for (const psys of listOf(file, ob.sub('particlesystem'))) {
      const system = obj.type === 'MESH' ? readParticles(file, psys, say(`: particles ${psys.get('name')}`)) : null;
      if (!system) { left.add(`${obj.name}: particles ${psys.get('name')}`); continue; }
      obj.particles.push(system);
      // Hair that was combed keeps its shape; hair that only grew is grown again from the settings.
      if (system.kind === 'HAIR' && (psys.get('flag') ?? 0) & 2048) { const keys = readHairKeys(file, psys); if (keys.length) last.push(() => { system.hair = { strands: rootedStrands(obj.data, keys) }; }); }
    }
  }
}
