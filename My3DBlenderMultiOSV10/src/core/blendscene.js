// A .blend file as a scene: objects, parents and collections, meshes with weights and shape keys, curves, texts, surfaces, metaballs, lattices,
// hair and drawings, node trees, modifiers, constraints, armatures, lights, cameras, physics and animation. Fields are found by name through the file's own struct table (blendfile.js), so it follows the version that saved it.
// Nothing in the file is run: scripts and drivers stay behind. Checked against a real Blender: npm run verify:blender.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { evalFCurve, insertKey } from './anim.js';
import { createBone, createBoneConstraint, restBoneMatrix, rollFromAxes } from './armature.js';
import { blendObjectMatrix, follow, listOf, openBlend, readBlendMesh, record } from './blendfile.js';
import { readGreasePencil, readOldDrawing } from './blenddrawings.js';
import { lookReader, nameOf } from './blendmaterials.js';
import { readSculptedDetail } from './blendmultires.js';
import { followed, readNodesModifier, readProperties } from './blendnodes.js';
import { readCloth, readDeflect, readDynamicPaint, readFluid, readHairKeys, readParticles, readRigidBody, readRigidConstraint, readSoftBody } from './blendphysics.js';
import { finishConstraint, readDrawingModifier, readModifier, recordAt, settingsOf, tidy } from './blendsettings.js';
import { groupNames, readCurve, readHairCurves, readLattice, readMeta, readPointCloud, readSurface, readText } from './blendshapes.js';
import { GEOMETRY_TYPES, addObject, createConstraint, defaultCamera, defaultLight, evaluatedMesh, getObject, newId, setFrame, worldMatrix } from './doc.js';
import { readCamera } from './blendcamera.js';
import { readVolume } from './blendvolume.js';
import { defaultLightProbe } from './lightprobes.js';
import { v3 } from './mesh.js';
import { bindModifier } from './modifiers.js';

const DEG = 180 / Math.PI;
const OB = { EMPTY: 0, MESH: 1, CURVE: 2, SURFACE: 3, TEXT: 4, META: 5, LIGHT: 10, CAMERA: 11, SPEAKER: 12, LIGHT_PROBE: 13, LATTICE: 22, ARMATURE: 25, OLD_DRAWING: 26, HAIR: 27, POINTS: 28, VOLUME: 29, DRAWING: 30 };
const OB_WORDS = { [OB.SPEAKER]: 'a speaker', [OB.VOLUME]: 'a volume' };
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
};
/** bActionConstraint's numbers, as Blender 4.5 writes them. */
const ACTION_CHANNEL = { 0: 'ROTATION_X', 1: 'ROTATION_Y', 2: 'ROTATION_Z', 10: 'SCALE_X', 11: 'SCALE_Y', 12: 'SCALE_Z', 20: 'LOCATION_X', 21: 'LOCATION_Y', 22: 'LOCATION_Z' };
const ACTION_MIX = { 0: 'AFTER_FULL', 1: 'AFTER', 2: 'BEFORE', 3: 'BEFORE_FULL', 4: 'AFTER_SPLIT', 5: 'BEFORE_SPLIT', 6: 'REPLACE' };

const DEGREES = 180 / Math.PI;
const AXIS_NAMES = ['X', 'Y', 'Z', '-X', '-Y', '-Z'];

/** A bone constraint from the file, or null when this program has no such kind. */
function readBoneConstraint(con, d, kind, link, file) {
  const known = ['COPY_LOCATION', 'COPY_ROTATION', 'COPY_SCALE', 'COPY_TRANSFORMS', 'LIMIT_ROTATION', 'LIMIT_LOCATION', 'LIMIT_SCALE', 'DAMPED_TRACK', 'LOCKED_TRACK', 'STRETCH_TO', 'TRANSFORMATION', 'SPLINE_IK', 'ARMATURE', 'ACTION'];
  if (!known.includes(kind)) return null;
  const c = createBoneConstraint(kind);
  c.name = con.get('name') ?? c.name;
  c.influence = con.get('enforce') ?? 1;
  if (con.get('flag') != null && (con.get('flag') & 512)) c.enabled = false;
  if ('target' in c) { c.target = link(d.get('tar')); c.subtarget = d.get('subtarget') ?? ''; }
  // World and pose space read the same here; the bone's own space is the third.
  if ('space' in c) c.space = con.get('ownspace') === 1 ? 'LOCAL' : 'POSE';
  const flag = d.get('flag') ?? 0;
  switch (kind) {
    case 'COPY_LOCATION': c.useX = !!(flag & 1); c.useY = !!(flag & 2); c.useZ = !!(flag & 4); break;
    case 'LIMIT_ROTATION':
      c.useX = !!(flag & 1); c.useY = !!(flag & 2); c.useZ = !!(flag & 4);
      for (const [to, from] of [['minX', 'xmin'], ['maxX', 'xmax'], ['minY', 'ymin'], ['maxY', 'ymax'], ['minZ', 'zmin'], ['maxZ', 'zmax']]) c[to] = (d.get(from) ?? 0) * DEGREES;
      break;
    case 'LIMIT_LOCATION':
      // One flag per end; an axis with one end free is open on that side.
      c.useX = !!(flag & 3); c.useY = !!(flag & 12); c.useZ = !!(flag & 48);
      c.minX = flag & 1 ? d.get('xmin') : -Infinity; c.maxX = flag & 2 ? d.get('xmax') : Infinity;
      c.minY = flag & 4 ? d.get('ymin') : -Infinity; c.maxY = flag & 8 ? d.get('ymax') : Infinity;
      c.minZ = flag & 16 ? d.get('zmin') : -Infinity; c.maxZ = flag & 32 ? d.get('zmax') : Infinity;
      break;
    case 'LIMIT_SCALE': c.min = d.get('xmin') ?? c.min; c.max = d.get('xmax') ?? c.max; break;
    case 'DAMPED_TRACK': c.axis = AXIS_NAMES[d.get('trackflag') ?? 1] ?? 'Y'; break;
    case 'LOCKED_TRACK': c.axis = AXIS_NAMES[d.get('trackflag') ?? 1] ?? 'Y'; c.lock = AXIS_NAMES[d.get('lockflag') ?? 2] ?? 'Z'; break;
    case 'STRETCH_TO': c.rest = d.get('orglength') ?? 0; c.volume = (d.get('volmode') ?? 0) !== 3; break;
    case 'SPLINE_IK': c.chain = d.get('chainlen') ?? 2; break;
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
      const targets = listOf(file, d.sub('targets'));
      if (targets[0]) { c.target = link(targets[0].get('tar')); c.subtarget = targets[0].get('subtarget') ?? ''; c.weight = targets[0].get('weight') ?? 1; }
      if (targets[1]) { c.target2 = link(targets[1].get('tar')); c.subtarget2 = targets[1].get('subtarget') ?? ''; c.weight2 = targets[1].get('weight') ?? 1; }
      break;
    }
    case 'TRANSFORMATION': {
      const kinds = ['LOCATION', 'ROTATION', 'SCALE'];
      c.fromType = kinds[d.get('from') ?? 0];
      c.toType = kinds[d.get('to') ?? 0];
      const read = (name, type) => {
        const suffix = type === 'ROTATION' ? '_rot' : type === 'SCALE' ? '_scale' : '';
        const values = d.get(`${name}${suffix}`) ?? d.get(name) ?? [0, 0, 0];
        return type === 'ROTATION' ? values.map((x) => x * DEGREES) : values;
      };
      const [a, b, e, f] = [read('from_min', c.fromType), read('from_max', c.fromType), read('to_min', c.toType), read('to_max', c.toType)];
      ['X', 'Y', 'Z'].forEach((axis, n) => { c[`fromMin${axis}`] = a[n]; c[`fromMax${axis}`] = b[n]; c[`toMin${axis}`] = e[n]; c[`toMax${axis}`] = f[n]; });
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
      const ipo = b.get('ipo') ?? 2;
      keys.push({ f: vec[3], v: vec[4], hl: [vec[0], vec[1]], hr: [vec[6], vec[7]], interp: ipo === 0 ? 'CONSTANT' : ipo === 1 ? 'LINEAR' : 'BEZIER' });
    }
    out.push({ path: file.text(path), index: curve.get('array_index') ?? 0, keys });
  };
  for (const curve of listOf(file, action.sub('curves'))) read(curve);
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

// ─────────────── the scene

const EMPTY_SHAPES = { 1: 'ARROWS', 2: 'PLAIN_AXES', 3: 'CIRCLE', 4: 'ARROWS', 5: 'CUBE', 6: 'SPHERE', 7: 'CIRCLE' };
/** What an empty shows, and the collection it stands for. */
function readEmpty(ob, places, say) {
  const shape = ob.get('empty_drawtype') ?? 2;
  if (shape === 8 && follow(places.file, ob.get('data'))) say('the picture it shows');
  const data = { display: EMPTY_SHAPES[shape] ?? 'PLAIN_AXES', size: tidy(ob.get('empty_drawsize') ?? 1) };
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
function readCollections(file, doc) {
  const ids = new Map();
  const holders = new Map();
  const hidden = new Set();
  const names = new Map();
  const scene = activeScene(file);
  const layer = scene && currentLayer(file, scene);
  const states = new Map();
  const note = (list) => { for (const l of listOf(file, list)) { states.set(l.get('collection'), l.get('flag') ?? 0); note(l.sub('layer_collections')); } };
  if (layer) {
    note(layer.sub('layer_collections'));
    for (const b of listOf(file, layer.sub('object_bases'))) if ((b.get('flag') ?? 0) & 256) hidden.add(b.get('object'));
  }
  const root = doc.collections.find((c) => !c.parent)?.id ?? 'col_root';
  const join = (rec, pointer, id) => { for (const o of listOf(file, rec.sub('gobject'))) { const ob = o.get('ob'); if (!holders.has(ob)) holders.set(ob, []); holders.get(ob).push(id ?? pointer); } };
  const add = (pointer, parent, loose) => {
    if (ids.has(pointer)) return;
    const rec = recordAt(file, pointer);
    if (!rec) return;
    const name = nameOf(rec, 'Collection');
    // The collection a new document comes with, still empty, takes the place of the one of its name.
    let col = doc.collections.find((c) => c.name === name && c.parent === parent && ![...ids.values()].includes(c.id) && !doc.objects.some((o) => o.collection === c.id));
    if (!col) { col = { id: newId('col'), name, parent, hide: false, exclude: false }; doc.collections.push(col); }
    const [flag, view] = [rec.get('flag') ?? 0, states.get(pointer) ?? 0];
    if (loose || view & 16) col.exclude = true;
    if (flag & 1 || view & 128) col.hide = true;
    const at = rec.get('dupli_ofs') ?? rec.get('instance_offset');
    if (at?.some(Boolean)) col.instanceOffset = tidy(at);
    ids.set(pointer, col.id);
    names.set(col.id, name);
    join(rec, pointer, col.id);
    for (const child of listOf(file, rec.sub('children'))) add(child.get('collection'), col.id, false);
  };
  const master = scene && recordAt(file, scene.get('master_collection'));
  const top = doc.activeCollection;
  if (master) { join(master, null, top); for (const child of listOf(file, master.sub('children'))) add(child.get('collection'), root, false); }
  // The lists a rigid body world keeps its members in are not the user's collections.
  const world = recordAt(file, scene?.get('rigidbody_world'));
  const lists = new Set([world?.get('group'), world?.get('constraints')]);
  const loose = file.blocks.filter((b) => b.code === 'GR' && !ids.has(b.old) && !lists.has(b.old));
  const inside = new Set(loose.flatMap((b) => listOf(file, record(file, file.structs[b.index], b.data).sub('children')).map((x) => x.get('collection'))));
  for (const b of loose) if (!inside.has(b.old)) add(b.old, root, Boolean(master));
  return {
    file, hidden, idOf: (pointer) => ids.get(pointer) ?? null, home: (pointer) => holders.get(pointer)?.[0] ?? null,
    others: (pointer) => [...new Set(holders.get(pointer) ?? [])].slice(1).map((id) => names.get(id) ?? 'Scene Collection'),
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

/** The world, the compositor and the camera of the file's current scene, where the document has none of its own. */
/** The pixels a scene renders. */
const sizeOf = (r) => { const part = (r?.get('size') ?? 100) / 100; return [(r?.get('xsch') ?? 1920) * part, (r?.get('ysch') ?? 1080) * part]; };

function readScene(file, doc, looks, link, left) {
  const scene = activeScene(file);
  if (!scene) return;
  looks.world(scene.get('world'));
  looks.compositor(scene.get('compositing_node_group') ?? scene.get('nodetree'), scene.get('use_nodes'), sizeOf(scene.sub('r')));
  const camera = link(scene.get('camera'));
  if (camera && !doc.activeCamera) doc.activeCamera = camera;
  if (file.blocks.filter((b) => b.code === 'SC').length > 1) left.add(`Scenes: everything came into one; the look is that of ${nameOf(scene, 'Scene')}`);
}

/** Simulations that are modifiers in the file and the object's own here. False: nothing to say about it. */
const PHYSICS = {
  ClothModifierData: (m, c) => { const cloth = readCloth(c.file, m, c); return cloth && { cloth }; },
  SoftbodyModifierData: (m, c, ob) => { const soft = recordAt(c.file, ob.get('soft')); return soft && { softBody: readSoftBody(c.file, soft, ob.get('softflag') ?? 0, c) }; },
  CollisionModifierData: () => false,
  FluidModifierData: (m, c) => { const made = readFluid(c.file, m, c); if (made?.obstacle) return { collision: { friction: 0.5, absorption: 0 } }; return made ?? ((m.get('type') ?? 0) === 0 ? false : null); },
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

  const places = readCollections(file, doc);
  const link = (pointer) => (pointer && made.has(pointer) ? made.get(pointer).id : null);
  const looks = lookReader(file, doc, left, { object: link, collection: places.idOf });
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
      props = { type: 'MESH', data: mesh };
    } else if (type === OB.ARMATURE && data) {
      const bones = [];
      const binds = [];
      const walk = (list, parent) => {
        for (const b of list) {
          const index = bones.length;
          const made = createBone(b.get('name') ?? 'Bone', b.get('arm_head'), b.get('arm_tail'), parent);
          const frame = b.get('arm_mat');
          // The file states each bone's frame: with it, poses here mean what they mean there.
          made.useRoll = true;
          made.roll = rollFromAxes(made.head, made.tail, [frame[0], frame[1], frame[2]]);
          bones.push(made);
          binds.push(new Matrix4().fromArray(frame));
          walk(listOf(file, b.sub('childbase')), index);
        }
      };
      walk(listOf(file, data.sub('bonebase')), null);
      props = { type: 'ARMATURE', data: { bones } };
      rigs.set(old, { binds, ids: bones.map((b) => b.name) });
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
      const shape = data.get('area_shape') ?? 0;
      if (kind === 'AREA' && (shape !== 0 || (data.get('area_spread') ?? Math.PI) < 3.14)) say(`${shape ? `the area is ${['', 'a rectangle', '', '', 'a disk', 'an ellipse'][shape] ?? 'of another shape'}, here a square` : 'the spread of the area light'}`);
      if (stops) light.energy = tidy(light.energy * 2 ** stops);
      looks.lightTree(data, light, name);
      props = { type: 'LIGHT', data: light };
    } else if (type === OB.CAMERA && data) {
      const focusOn = (pointer) => last.push(() => {
        const to = made.get(pointer);
        if (!to) return;
        const [m, at] = [worldMatrix(doc, obj).elements, worldMatrix(doc, to).elements];
        obj.data.dofFocus = tidy(Math.abs(v3.dot([at[12] - m[12], at[13] - m[13], at[14] - m[14]], v3.norm([m[8], m[9], m[10]]))));
        say(`the focus on ${to.name} is kept as its distance now, it does not follow`);
      });
      props = { type: 'CAMERA', data: readCamera(file, data, defaultCamera(), { say, image: looks.image, focusOn }) };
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
      props = { type: 'CURVE', data: readHairCurves(file, data) };
    } else if (type === OB.POINTS && data) {
      props = { type: 'MESH', data: readPointCloud(file, data) };
    } else if (type === OB.LIGHT_PROBE && data) {
      props = { type: 'LIGHT_PROBE', data: readProbe(data) };
    } else if (type === OB.VOLUME && data) {
      props = { type: 'VOLUME', data: readVolume(file, data) };
    } else if ((type === OB.DRAWING || type === OB.OLD_DRAWING) && data) {
      // Layers that follow another object need every object in its place.
      props = { type: 'GPENCIL', data: { layers: [], activeLayer: 0, modifiers: [] } };
    }
    if (!props) {
      if (type !== OB.EMPTY) say(`${OB_WORDS[type] ?? `object type ${type}`} (kept as an empty at its place)`);
      props = { type: 'EMPTY', data: readEmpty(ob, places, say) };
    }
    const { rest, ...own } = props;
    Object.assign(obj, own);
    if (data && (GEOMETRY_TYPES.has(obj.type) || obj.type === 'VOLUME')) obj.materials = materialsOf(ob, data);
    // A surface object here has one patch: each further one gets an object of its own, held by the first.
    for (const piece of rest ?? []) {
      const part = addObject(doc, { ...piece, name: `${name} part`, parent: obj.id, materials: [...obj.materials], collection: obj.collection });
      created.push(part);
      parts.push([obj, part]);
    }
  }

  let lastFrame = 0;
  const setKeys = (target, path, keys, scale = 1) => {
    target.anim ??= { fcurves: {}, nla: [] };
    target.anim.fcurves[path] = keys.map((k) => ({ f: k.f, v: k.v * scale, interp: k.interp, hl: [k.hl[0], k.hl[1] * scale], hr: [k.hr[0], k.hr[1] * scale], handleType: 'FREE' }));
    lastFrame = Math.max(lastFrame, ...keys.map((k) => k.f));
  };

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
    if (mode === 1 && !ob.get('drot')?.some(Boolean)) obj.rotation = (ob.get('rot') ?? [0, 0, 0]).map((a) => a * DEG);
    const seen = ob.get('visibility_flag') ?? ob.get('restrictflag') ?? 0;
    if (seen & 1 || places.hidden.has(old)) obj.hide = true;
    if (seen & 4) obj.hideRender = true;
    if (seen & 2) obj.hideSelect = true;
    if (seen & 512) obj.shadowCatcher = true;
    obj.displayType = { 1: 'BOUNDS', 2: 'WIRE', 3: 'SOLID' }[ob.get('dt')] ?? 'TEXTURED';
    if (ob.get('index')) obj.passIndex = ob.get('index');
    const color = ob.get('col');
    if (color?.length === 4 && color.some((x) => x !== 1)) obj.color = color.map(tidy);
    const group = recordAt(file, ob.get('lightgroup'))?.get('name');
    if (group) { obj.lightGroup = group; const groups = (doc.viewLayers[0].lightGroups ??= []); if (!groups.some((g) => g.name === group)) groups.push({ name: group }); }
    for (const [key, value] of readProperties(file, ob.sub('id')?.get('properties'))) if (['number', 'string', 'boolean'].includes(typeof value) || Array.isArray(value)) obj.customProps[key] = value;
    obj.collection = places.home(old) ?? obj.collection;
    const also = places.others(old);
    if (also.length) left.add(`${obj.name}: also in the collection${also.length > 1 ? 's' : ''} ${also.join(', ')}`);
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
      if (ob.get('partype') === 7) {
        const rig = rigs.get(parent);
        const index = rig?.ids.indexOf(ob.get('parsubstr'));
        if (index >= 0) {
          const bone = made.get(parent).data.bones[index];
          const length = new Vector3(...bone.head).distanceTo(new Vector3(...bone.tail));
          inverse.premultiply(new Matrix4().copy(rig.binds[index]).multiply(new Matrix4().makeTranslation(0, length, 0)));
          left.add(`${obj.name}: rides a bone, kept where it stands at rest`);
        }
      }
      obj.parentInverse = [...inverse.elements];
    }
  }

  for (const [old, ob] of blocks) {
    const obj = made.get(old);
    const mode = ob.get('rotmode') ?? 1;
    const c = {
      file, left, link, self: obj.id, isCurve: obj.type === 'CURVE', mesh: obj.type === 'MESH' ? obj.data : null, shape: ob.get('data'), label: obj.name, groups: [], collection: places.idOf, image: looks.image,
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
    if (!c.groups.length && obj.type === 'MESH') c.groups = (obj.data.vgroups ?? []).map((g) => g.name);
    const drawing = obj.type === 'GPENCIL';
    if (drawing) last.unshift(() => {
      const data = recordAt(file, ob.get('data'));
      const at = { say: (text) => left.add(`${obj.name}: ${text}`), world: (pointer) => (made.has(pointer) ? worldMatrix(doc, made.get(pointer)) : null), home: () => worldMatrix(doc, obj) };
      const { modifiers } = obj.data;
      obj.data = { ...(data.structName === 'GreasePencil' ? readGreasePencil(file, data, at) : readOldDrawing(file, data, at)), modifiers };
    });

    // Modifiers, in order. Those that stand for a simulation are the object's physics here.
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
        const result = obj.type === 'MESH' && on & 3 ? physics(m, cc, ob, recordAt) : null;
        if (result) Object.assign(obj, result); else if (result !== false) left.add(label);
        continue;
      }
      if (drawing) {
        const read = readDrawingModifier(m, { ...cc, size: () => drawnSize(obj) });
        if (!read) { left.add(label); continue; }
        Object.assign(read, { enabled: Boolean(on & 1), name: shown });
        obj.data.modifiers.push(read);
        if (read.type === 'HOOK') { const back = new Matrix4().fromArray(m.get('parentinv')).invert(); read.bound = { matrix: [...back.elements] }; }
        continue;
      }
      let read = null;
      if (GEOMETRY_TYPES.has(obj.type) || obj.type === 'VOLUME') read = m.structName === 'NodesModifierData' ? readNodesModifier(m, { ...cc, tree: looks.tree, material: looks.materialId }) : readModifier(m, cc);
      if (!read) { left.add(label); continue; }
      const mod = { ...read, show: !!(on & 1), showRender: !!(on & 2), name: shown };
      // Waiting work holds the modifier itself, so it has to stay the same object.
      Object.assign(read, mod);
      obj.modifiers.push(read);
      settle(m, read, obj, cc);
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
      if (kind === 'LIMIT_DISTANCE') made2.distance = d.get('dist') ?? made2.distance;
      if (kind === 'FLOOR') made2.offset = d.get('offset') ?? made2.offset;
      if (kind === 'LIMIT_ROTATION') {
        const flag = d.get('flag') ?? 0;
        made2.useX = !!(flag & 1); made2.useY = !!(flag & 2); made2.useZ = !!(flag & 4);
        for (const [to, from] of [['minX', 'xmin'], ['maxX', 'xmax'], ['minY', 'ymin'], ['maxY', 'ymax'], ['minZ', 'zmin'], ['maxZ', 'zmax']]) made2[to] = (d.get(from) ?? 0) * DEGREES;
      }
      if (kind === 'LIMIT_LOCATION') {
        const flag = d.get('flag') ?? 0;
        made2.minX = flag & 1 ? d.get('xmin') : -1e9; made2.maxX = flag & 2 ? d.get('xmax') : 1e9;
        made2.minY = flag & 4 ? d.get('ymin') : -1e9; made2.maxY = flag & 8 ? d.get('ymax') : 1e9;
        made2.minZ = flag & 16 ? d.get('zmin') : -1e9; made2.maxZ = flag & 32 ? d.get('zmax') : 1e9;
      }
      if (kind === 'LIMIT_SCALE') { const flag = d.get('flag') ?? 0; made2.min = flag & 1 ? d.get('xmin') : 0; made2.max = flag & 2 ? d.get('xmax') : 1e9; }
      if (kind === 'CHILD_OF') {
        // Where the target stood when the two were tied; kept only when it is not the middle of the world.
        const inverse = d.get('invmat');
        if (inverse && inverse.some((x, i) => Math.abs(x - (i % 5 ? 0 : 1)) > 1e-6)) made2.inverse = tidy(inverse);
      }
      if (kind === 'STRETCH_TO') { made2.rest = d.get('orglength') || made2.rest; made2.volume = (d.get('volmode') ?? 0) !== 3; }
      if (kind === 'TRANSFORMATION' || kind === 'ARMATURE') {
        // Read as a bone's would be; what an object's has no room for is dropped.
        const read = readBoneConstraint(con, d, kind, (pointer) => c.link(pointer), file);
        for (const key of Object.keys(made2)) if (key in read && key !== 'type') made2[key] = read[key];
      }
      if (kind === 'SHRINKWRAP') {
        made2.target = c.link(d.get('target'));
        made2.mode = ['NEAREST_SURFACE', 'PROJECT', 'NEAREST_VERTEX', 'PROJECT'][d.get('shrinkType') ?? 0] ?? 'NEAREST_SURFACE';
        made2.distance = d.get('dist') ?? 0;
        made2.axis = AXIS_NAMES[d.get('projAxis') ?? 0] ?? 'X';
      }
      finishConstraint(made2, kind, d, con, { ...c, label: `${obj.name}: constraint ${made2.name}` });
      obj.constraints.push(made2);
    }

    // Shape key animation is not carried; a key's value is.
    const curves = curvesOf(file, ob);
    const plain = curves.filter((x) => !x.path.startsWith('pose.bones'));
    const direct = { location: ['location', 1], scale: ['scale', 1], rotation_euler: ['rotation', DEG] };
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

    // A rig's pose, and how it moves: what each bone does in this program's terms, since its rest axes differ from Blender's by the roll.
    const rig = rigs.get(old);
    if (rig) {
      const bones = obj.data.bones;
      const rest = bones.map((b) => restBoneMatrix(b));
      const poseBlock = follow(file, ob.get('pose'));
      const pose = poseBlock ? record(file, file.structs[poseBlock.index], poseBlock.data) : null;
      const channels = new Map((pose ? listOf(file, pose.sub('chanbase')) : []).map((ch) => [ch.get('name'), ch]));
      const pathOf = (bone) => (property) => `pose.bones["${bone}"].${property}`;
      /**
       * An action read through a constraint, into the library: each bone it moves, frame by frame in tenths so that a frame between keys reads true,
       * turned from Blender's bone axes into this program's (they differ by the roll unless the rest frames agree). Channels it lacks stay at rest.
       */
      const libraryAction = (actionBlock, slot) => {
        if (!actionBlock) return null;
        if (actions.has(actionBlock.old)) return actions.get(actionBlock.old);
        const act = record(file, file.structs[actionBlock.index], actionBlock.data);
        const list = actionCurves(file, act, slot || null);
        const holder = { anim: { fcurves: {} } };
        const frames = list.flatMap((x) => x.keys.map((k) => k.f));
        if (frames.length) {
          const [from, to] = [Math.min(...frames), Math.max(...frames)];
          const step = to - from > 400 ? 1 : 0.1;
          bones.forEach((b, i) => {
            if (!list.some((x) => x.path.startsWith(`pose.bones["${b.name}"]`))) return;
            const ch = channels.get(b.name);
            const bare = { get: (k) => (k === 'rotmode' ? ch?.get('rotmode') ?? 1 : undefined), has: () => true };
            const C = new Matrix4().copy(rig.binds[i]).invert().multiply(rest[i]);
            C.setPosition(0, 0, 0);
            const Ci = C.clone().invert();
            let before = [null, null, null];
            for (let n = 0; from + n * step <= to + 1e-9; n++) {
              const f = Math.round((from + n * step) * 1000) / 1000;
              const local = Ci.clone().multiply(channelTransform(bare, list, f, pathOf(b.name))).multiply(C);
              const [p, q, sc] = [new Vector3(), new Quaternion(), new Vector3()];
              local.decompose(p, q, sc);
              const e = new Euler().setFromQuaternion(q);
              const rotation = [e.x * DEG, e.y * DEG, e.z * DEG].map((a, k) => unwrap(a, before[k]));
              before = rotation;
              for (const [name, values] of [['location', p.toArray()], ['rotation', rotation], ['scale', sc.toArray()]]) values.forEach((v, k) => insertKey(holder, `bones.${i}.pose.${name}.${k}`, f, v, 'LINEAR'));
            }
          });
        }
        doc.actions ??= [];
        const made = { id: `act${doc.actions.length}_${Date.now().toString(36)}`, name: nameOf(act, 'Action'), fcurves: holder.anim.fcurves, bones: bones.map((b) => b.name) };
        doc.actions.push(made);
        actions.set(actionBlock.old, made);
        return made;
      };
      const at = (frame) => {
        const posed = [];
        bones.forEach((b, i) => {
          const channel = channels.get(b.name);
          const local = channel ? channelTransform(channel, curves, frame, pathOf(b.name)) : new Matrix4();
          const relative = b.parent != null ? new Matrix4().copy(rig.binds[b.parent]).invert().multiply(rig.binds[i]) : rig.binds[i].clone();
          posed.push((b.parent != null ? posed[b.parent].clone() : new Matrix4()).multiply(relative).multiply(local));
        });
        const ours = posed.map((m, i) => m.clone().multiply(new Matrix4().copy(rig.binds[i]).invert()).multiply(rest[i]));
        return bones.map((b, i) => {
          const local = b.parent != null
            ? new Matrix4().copy(rest[i]).invert().multiply(rest[b.parent]).multiply(new Matrix4().copy(ours[b.parent]).invert()).multiply(ours[i])
            : new Matrix4().copy(rest[i]).invert().multiply(ours[i]);
          const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
          local.decompose(p, q, s);
          const e = new Euler().setFromQuaternion(q);
          return { location: p.toArray(), rotation: [e.x * DEG, e.y * DEG, e.z * DEG], scale: s.toArray() };
        });
      };
      at(doc.frame ?? 1).forEach((p, i) => { bones[i].pose = p; });
      const boneCurves = curves.filter((x) => x.path.startsWith('pose.bones'));
      if (boneCurves.length) {
        const frames = boneCurves.flatMap((x) => x.keys.map((k) => k.f));
        const [from, to] = [Math.floor(Math.min(...frames)), Math.ceil(Math.max(...frames))];
        const before = bones.map(() => [null, null, null]);
        for (let f = from; f <= to; f++) {
          at(f).forEach((p, i) => {
            p.rotation = p.rotation.map((a, k) => unwrap(a, before[i][k]));
            before[i] = p.rotation;
            for (const name of ['location', 'rotation', 'scale']) p[name].forEach((v, k) => insertKey(obj.data, `bones.${i}.pose.${name}.${k}`, f, v, 'LINEAR'));
          });
          lastFrame = Math.max(lastFrame, f);
        }
      }
      // Inverse kinematics: a target object and a chain length. Solving is ours.
      for (const channel of channels.values()) {
        const bone = bones.find((b) => b.name === channel.get('name'));
        for (const con of listOf(file, channel.sub('constraints'))) {
          const block = follow(file, con.get('data'));
          if (block && file.structs[block.index].name === 'bKinematicConstraint') {
            const d = record(file, file.structs[block.index], block.data);
            const target = c.link(d.get('tar'));
            const pole = c.link(d.get('poletar'));
            const chain = d.get('rootbone') || 0;
            bone.ik = { subtarget: d.get('subtarget') ?? '', target, pole, chain: chain > 0 ? chain : bones.length, poleAngle: (d.get('poleangle') ?? 0) * DEG, influence: con.get('enforce') ?? 1, iterations: d.get('iterations') ?? 24 };
          } else {
            const kind = block ? CONSTRAINT_READERS[file.structs[block.index].name] : null;
            const data = block ? record(file, file.structs[block.index], block.data) : null;
            const made3 = kind ? readBoneConstraint(con, data, kind, (pointer) => c.link(pointer), file) : null;
            if (made3?.type === 'ACTION') made3.action = libraryAction(follow(file, data.get('act')), data.get('action_slot_handle'))?.id ?? '';
            if (made3) { finishConstraint(made3, kind, data, con, { ...c, label: `${obj.name}/${bone.name}: bone constraint ${made3.name}` }); (bone.constraints ??= []).push(made3); }
            else left.add(`${obj.name}/${bone.name}: bone constraint ${con.get('name')}`);
          }
        }
      }
    }
  }
  readScene(file, doc, looks, link, left);
  for (const [obj, part] of parts) { part.collection = obj.collection; part.hide = obj.hide; part.hideRender = obj.hideRender; }
  for (const work of last) work();
  if (lastFrame > doc.frameEnd) doc.frameEnd = Math.ceil(lastFrame);
  setFrame(doc, doc.frame);
  created.left = [...left];
  return created;

  // ── what needs the file and the document of this import

  /** The materials of an object's slots, each from the object or from its data as the slot says. Empty slots count unless all are. */
  function materialsOf(ob, data) {
    const count = Math.max(data.get('totcol') ?? 0, ob.get('totcol') ?? 0);
    const [shared, own, which] = [follow(file, data.get('mat')), follow(file, ob.get('mat')), follow(file, ob.get('matbits'))];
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
      const [x, y, z] = m.get('cent') ?? [0, 0, 0];
      if (m.get('falloff_type') && mod.strength && new Vector3(x, y, z).distanceTo(new Vector3().setFromMatrixPosition(rest)) > 1e-3) note('its falloff has a center of its own; here it is where the hook was');
      return;
    }
    const was = { MESH_DEFORM: 'bindcagecos', SURFACE_DEFORM: 'verts', CORRECTIVE_SMOOTH: 'bind_coords' }[mod.type];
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
