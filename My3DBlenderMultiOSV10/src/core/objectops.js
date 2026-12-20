// Operators on whole objects: the ways to select them, where they stand and what they hang on, aligning and scattering, what they share, and making
// more of them. Vertex groups and shape keys are in vgroupops.js, modifiers and constraints in modops.js, collections and layers in sceneops.js.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { autoWeights, createArmature, freshBone } from './armature.js';
import { evalFCurve, insertKey } from './anim.js';
import { envelopeShare } from './constraints.js';
import { renameCurves } from './curverename.js';
import {
  GEOMETRY_TYPES, addObject, createConstraint, defaultCamera, defaultLight, evaluatedMesh, getObject, isVisible, newId, parentMatrix, rotationFromQuat, rotationQuat, selectOnly, selectedObjects,
  worldMatrix, worldPosition, defaultMaterial,
} from './doc.js';
import { createMesh, v3 } from './mesh.js';
import { createModifier } from './modifiers.js';
import { ownData } from './gn/scene.js';
import { active, bool, choice, flags, freeName, given, hasActive, hasSelected, holds, inObject, int, num, text, vec } from './opprops.js';
import { defaultField, rng } from './physics.js';
import { defaultLightProbe } from './lightprobes.js';
import { FIRST_LENS, updateLens } from './customcamera.js';
import { pythonRandom } from './pyrandom.js';
import { emptyCurves, emptyPoints } from './quickops.js';
import { makeOwn, shareWith, usersOf } from './sharing.js';
import { calculateMotionPath, sceneInstances } from './scenes.js';
import { flipSide } from './vgroups.js';
import { isSelectable, objectCollections, placeObject, rootCollection } from './viewlayers.js';

export const OBJECT_TYPES = ['MESH', 'CURVE', 'SURFACE', 'META', 'TEXT', 'CURVES', 'POINTCLOUD', 'VOLUME', 'GPENCIL', 'ARMATURE', 'LATTICE', 'EMPTY', 'LIGHT', 'LIGHT_PROBE', 'CAMERA', 'SPEAKER'];
/** The names other programs' scripts know the types by. */
const TYPE_NAMES = { FONT: 'TEXT', GREASEPENCIL: 'GPENCIL' };
const typeName = (type) => TYPE_NAMES[type] ?? type;

// ─────────────── where things stand

/** Puts an object where its world matrix says, whatever it hangs on and whatever its deltas add. Constraints come on top, as ever. */
export function setWorld(doc, obj, matrix) {
  const parent = obj.parent ? getObject(doc, obj.parent) : null;
  let m = matrix.clone();
  if (parent) {
    const space = parentMatrix(doc, obj, parent);
    if (obj.parentInverse) space.multiply(new Matrix4().fromArray(obj.parentInverse));
    m = space.invert().multiply(m);
  }
  setLocal(obj, m);
}
export function setLocal(obj, m) {
  const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
  m.decompose(p, q, s);
  if (obj.deltaRotation) q.premultiply(rotationQuat(obj.deltaRotation, obj.rotationMode === 'QUATERNION' ? 'XYZ' : obj.rotationMode).invert());
  obj.location = p.toArray().map((x, k) => x - (obj.deltaLocation?.[k] ?? 0));
  if (obj.rotationMode === 'QUATERNION') obj.quaternion = [q.w, q.x, q.y, q.z];
  obj.rotation = rotationFromQuat(q, obj.rotationMode === 'QUATERNION' ? 'XYZ' : obj.rotationMode);
  obj.scale = s.toArray().map((x, k) => x / ((obj.deltaScale?.[k] ?? 1) || 1));
}
/** A change to an object's place among others that leaves it where it is seen. */
const standing = (doc, obj, change) => { const m = worldMatrix(doc, obj); change(); setWorld(doc, obj, m); };

/** Where an object stands said by its own transform alone. Only its parent's scale is still undone, as together with a turn it would shear. */
function standBare(doc, obj, parent, world) {
  const s = new Vector3().setFromMatrixScale(parentMatrix(doc, obj, parent));
  if (s.toArray().every((x) => Math.abs(x - 1) < 1e-9 || Math.abs(x) < 1e-9)) delete obj.parentInverse; else obj.parentInverse = new Matrix4().makeScale(1 / s.x, 1 / s.y, 1 / s.z).toArray();
  setWorld(doc, obj, world);
}

export function dropParent(obj) { obj.parent = null; for (const key of ['parentInverse', 'parentType', 'parentVerts', 'parentBone']) delete obj[key]; }
/** Whether `obj` hangs on `other`, however far down. */
export function hangsOn(doc, obj, other) {
  const seen = new Set();
  for (let o = obj; o?.parent && !seen.has(o.id); o = getObject(doc, o.parent)) { if (o.parent === other.id) return true; seen.add(o.id); }
  return false;
}
/** Hangs one object on another, at the spot `place` says, and so that it stays where it is unless `inverse` is false. */
export function hangOn(doc, obj, parent, { type = null, verts = null, bone = null, inverse = true } = {}) {
  if (obj === parent || hangsOn(doc, parent, obj)) return false;
  dropParent(obj);
  obj.parent = parent.id;
  if (type) obj.parentType = type;
  if (verts) obj.parentVerts = verts;
  if (bone) obj.parentBone = bone;
  if (inverse) obj.parentInverse = parentMatrix(doc, obj, parent).invert().toArray();
  return true;
}

/** The points a child may hang on, in the parent's own space. */
const pointsOf = (doc, obj) => (obj.type === 'MESH' ? obj.data.verts : obj.type === 'LATTICE' ? obj.data.points : obj.type === 'CURVE' || obj.type === 'SURFACE' ? (obj.data.splines ?? []).flatMap((s) => s.points) : []);
/** The nearest points to where an object stands, nearest first. */
function nearestPoints(doc, parent, obj, count) {
  const at = new Vector3(...worldPosition(doc, obj));
  const m = worldMatrix(doc, parent);
  const p = new Vector3();
  return pointsOf(doc, parent).map((v, i) => [p.set(v[0], v[1], v[2]).applyMatrix4(m).distanceToSquared(at), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, count).map((x) => x[1]);
}

export const PARENT_TYPES = ['OBJECT', 'ARMATURE', 'ARMATURE_NAME', 'ARMATURE_AUTO', 'ARMATURE_ENVELOPE', 'BONE', 'BONE_RELATIVE', 'CURVE', 'FOLLOW', 'PATH_CONST', 'LATTICE', 'VERTEX', 'VERTEX_TRI'];
/** Which of them one object can be a parent by. */
export function parentTypesOf(parent) {
  const out = ['OBJECT'];
  if (parent?.type === 'ARMATURE') out.push('ARMATURE', 'ARMATURE_NAME', 'ARMATURE_AUTO', 'ARMATURE_ENVELOPE', 'BONE', 'BONE_RELATIVE');
  if (parent?.type === 'CURVE') out.push('CURVE', 'FOLLOW', 'PATH_CONST');
  if (parent?.type === 'LATTICE') out.push('LATTICE');
  if (['MESH', 'CURVE', 'SURFACE', 'LATTICE'].includes(parent?.type)) out.push('VERTEX', 'VERTEX_TRI');
  return out;
}

function withModifier(obj, type, values) {
  if (!GEOMETRY_TYPES.has(obj.type) && obj.type !== 'GPENCIL') return;
  const found = obj.modifiers.find((m) => m.type === type && (!m.object || m.object === values.object));
  if (found) Object.assign(found, values); else obj.modifiers.push({ ...createModifier(type), ...values });
}

/** Weights by how far each point is inside the bones' envelopes. */
function envelopeWeights(obj, arm, toArm) {
  const p = new Vector3();
  const points = obj.data.verts.map((v) => p.set(v[0], v[1], v[2]).applyMatrix4(toArm).toArray());
  for (const b of arm.bones) {
    if (b.deform === false) continue;
    const w = {};
    points.forEach((q, i) => { const share = envelopeShare(q, b); if (share > 0) w[i] = share; });
    const group = obj.data.vgroups.find((g) => g.name === b.name);
    if (group) group.w = w; else obj.data.vgroups.push({ name: b.name, w });
  }
}

/** Makes `parent` the parent of the others, with what the type brings along. */
export function setParent(doc, parent, objects, { type = 'OBJECT', keep = false, mirror = false } = {}) {
  let done = 0;
  for (const o of objects) {
    if (o === parent || hangsOn(doc, parent, o)) continue;
    if (keep && o.parent) standing(doc, o, () => dropParent(o));
    const way = type === 'VERTEX' ? { type, verts: nearestPoints(doc, parent, o, 1) } : type === 'VERTEX_TRI' ? { type: 'VERTEX_3', verts: nearestPoints(doc, parent, o, 3) }
      : type === 'FOLLOW' ? { type }
      : type === 'BONE' || type === 'BONE_RELATIVE' ? { type, bone: (parent.data.bones[parent.data.active ?? 0] ?? parent.data.bones[0])?.name } : {};
    if (way.verts && !way.verts.length) continue;
    if (type === 'FOLLOW' && !parent.data.anim?.fcurves?.pathTime?.length) {
      // The curve runs, and carries what hangs on it: a hundred frames from end to end.
      parent.data.pathDuration ??= 100;
      parent.data.pathTime ??= 0;
      const start = doc.frameStart ?? 1;
      insertKey(parent.data, 'pathTime', start, 0, 'LINEAR');
      insertKey(parent.data, 'pathTime', start + parent.data.pathDuration, parent.data.pathDuration, 'LINEAR');
      setPathTime(parent.data, doc.frame);
    }
    if (type === 'PATH_CONST') {
      const c = { ...createConstraint('FOLLOW_PATH'), target: parent.id };
      o.constraints.push(c);
      o.location = [0, 0, 0];
      animatePath(doc, c, o, { length: parent.data.pathDuration ?? 100 });
      done++;
      continue;
    }
    if (!hangOn(doc, o, parent, way)) continue;
    done++;
    if (type.startsWith('ARMATURE') && o.data) {
      const toArm = new Matrix4().copy(worldMatrix(doc, parent)).invert().multiply(worldMatrix(doc, o));
      if (o.type === 'MESH') {
        makeGroupList(o);
        if (type === 'ARMATURE_AUTO') autoWeights(o.data, parent.data, toArm);
        if (type === 'ARMATURE_ENVELOPE') envelopeWeights(o, parent.data, toArm);
        if (type === 'ARMATURE_NAME') for (const b of parent.data.bones) if (b.deform !== false && !o.data.vgroups.some((g) => g.name === b.name)) o.data.vgroups.push({ name: b.name, w: {} });
        if (mirror && type !== 'ARMATURE_NAME') evenSides(o.data);
      }
      withModifier(o, 'ARMATURE', { object: parent.id });
    } else if (type === 'CURVE') withModifier(o, 'CURVE', { object: parent.id });
    else if (type === 'LATTICE') withModifier(o, 'LATTICE', { object: parent.id });
  }
  return done;
}
const makeGroupList = (o) => { o.data.vgroups ??= []; };
/** Weights by side made the same across X. */
function evenSides(mesh) {
  const at = new Map(mesh.verts.map((v, i) => [v.map((x) => Math.round(x * 1e4)).join(), i]));
  const across = mesh.verts.map((v) => at.get([-v[0], v[1], v[2]].map((x) => Math.round(x * 1e4)).join()) ?? -1);
  for (const g of mesh.vgroups) {
    const other = mesh.vgroups.find((x) => x.name === flipSide(g.name));
    if (!other || other === g || flipSide(g.name) < g.name) continue;
    across.forEach((j, i) => {
      if (j < 0) return;
      const w = ((g.w[i] ?? 0) + (other.w[j] ?? 0)) / 2;
      if (w > 0) { g.w[i] = w; other.w[j] = w; }
    });
  }
}

const setPathTime = (data, frame) => { data.pathTime = evalFCurve(data.anim, 'pathTime', frame); };
/** A path constraint run from one end to the other over some frames. */
export function animatePath(doc, constraint, obj, { start = doc.frameStart ?? 1, length = 100 } = {}) {
  const path = `constraints.${obj.constraints.indexOf(constraint)}.offset`;
  if (obj.anim?.fcurves) delete obj.anim.fcurves[path];
  insertKey(obj, path, start, 0, 'LINEAR');
  insertKey(obj, path, start + length, 1, 'LINEAR');
}

// ─────────────── selecting

/** Puts a new selection in place of the old, or with it. The active object stays. */
function choose(ctx, objects, extend) {
  const { doc } = ctx;
  const seen = objects.filter((o) => o && isVisible(doc, o) && isSelectable(doc, o)).map((o) => o.id);
  const next = extend ? [...new Set([...doc.selected, ...seen])] : [...new Set(seen)];
  if (next.length === doc.selected.length && next.every((id) => doc.selected.includes(id))) return 'CANCELLED';
  doc.selected = next;
  return undefined;
}
const childrenOf = (doc, obj) => doc.objects.filter((o) => o.parent === obj.id);
const hooksOf = (obj) => (obj.modifiers ?? []).filter((m) => m.type === 'HOOK').map((m) => m.object);

const GROUPED = {
  CHILDREN_RECURSIVE: (doc, a) => doc.objects.filter((o) => hangsOn(doc, o, a)),
  CHILDREN: childrenOf,
  PARENT: (doc, a) => [getObject(doc, a.parent)],
  SIBLINGS: (doc, a) => doc.objects.filter((o) => (o.parent ?? null) === (a.parent ?? null)),
  TYPE: (doc, a) => doc.objects.filter((o) => o.type === a.type),
  // The scene's own collection is no group: everything would be in it.
  COLLECTION: (doc, a) => { const mine = objectCollections(a).filter((id) => id !== rootCollection(doc).id); return doc.objects.filter((o) => objectCollections(o).some((id) => mine.includes(id))); },
  HOOK: (doc, a) => doc.objects.filter((o) => hooksOf(a).includes(o.id)),
  PASS: (doc, a) => doc.objects.filter((o) => (o.passIndex ?? 0) === (a.passIndex ?? 0)),
  COLOR: (doc, a) => doc.objects.filter((o) => (o.color ?? [1, 1, 1, 1]).every((x, k) => Math.abs(x - (a.color?.[k] ?? 1)) < 0.005)),
  KEYINGSET: (doc) => { const set = (doc.keyingSets ?? [])[doc.activeKeyingSet ?? 0]; return set ? doc.objects.filter((o) => set.paths?.some((p) => p.object === o.id || p.id === o.id)) : []; },
  LIGHT_TYPE: (doc, a) => doc.objects.filter((o) => o.type === 'LIGHT' && a.type === 'LIGHT' && o.data.kind === a.data.kind),
};
const LINKED = {
  OBDATA: (doc, a) => (a.data ? usersOf(doc, a).filter((o) => doc.objects.includes(o)) : []),
  MATERIAL: (doc, a) => { const mat = a.materials[a.activeSlot ?? 0] ?? a.materials.find(Boolean); return mat ? doc.objects.filter((o) => o.materials?.includes(mat)) : []; },
  DUPGROUP: (doc, a) => (a.data?.instanceCollection ? doc.objects.filter((o) => o.data?.instanceCollection === a.data.instanceCollection) : []),
  PARTICLE: (doc, a) => { const names = (a.particles ?? []).map((s) => s.settingsName ?? s.name); return names.length ? doc.objects.filter((o) => o.particles?.some((s) => names.includes(s.settingsName ?? s.name))) : []; },
};

/** 'f*' and '[A-C]?' as a regular expression. */
export function patternOf(pattern, caseSensitive) {
  const source = pattern.replace(/[\\^$+.(){}|]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^');
  try { return new RegExp(`^${source}$`, caseSensitive ? '' : 'i'); } catch { return new RegExp(`^${source.replace(/[[\]]/g, '\\$&')}$`, caseSensitive ? '' : 'i'); }
}

function registerSelecting(register) {
  const extend = bool('extend', 'Extend', '추가');
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.${id}`, en, ko, icon: 'select', category: 'select', undo: false, poll: inObject, props, exec, ...more });
  op('select_by_type', 'Select All by Type', '종류로 모두 선택', [extend, choice('type', 'Type', '종류', 'MESH', OBJECT_TYPES)], (ctx, p) => choose(ctx, ctx.doc.objects.filter((o) => o.type === typeName(p.type)), p.extend));
  op('select_camera', 'Select Active Camera', '활성 카메라 선택', [extend], (ctx, p) => {
    const camera = getObject(ctx.doc, ctx.doc.activeCamera);
    if (!camera || !isVisible(ctx.doc, camera)) return 'CANCELLED';
    choose(ctx, [camera], p.extend);
    ctx.doc.activeId = camera.id;
    return undefined;
  });
  op('select_grouped', 'Select Grouped', '같은 무리 선택', [extend, choice('type', 'Type', '종류', 'CHILDREN_RECURSIVE', Object.keys(GROUPED))], (ctx, p) => {
    const a = active(ctx);
    const found = GROUPED[p.type](ctx.doc, a).filter(Boolean);
    const result = choose(ctx, found, p.extend);
    if (p.type === 'PARENT' && found.length) ctx.doc.activeId = found[0].id;
    return result;
  }, { poll: (ctx) => inObject(ctx) && hasActive(ctx), key: 'Shift+G' });
  op('select_linked', 'Select Linked', '연결된 것 선택', [extend, choice('type', 'Type', '종류', 'OBDATA', Object.keys(LINKED))], (ctx, p) => { const found = LINKED[p.type](ctx.doc, active(ctx)); return found.length ? choose(ctx, found, p.extend) : 'CANCELLED'; }, { poll: (ctx) => inObject(ctx) && hasActive(ctx), key: 'Shift+L' });
  const stepTo = (ctx, direction, more) => {
    const { doc } = ctx;
    const a = active(ctx);
    const to = direction === 'PARENT' ? getObject(doc, a.parent) : childrenOf(doc, a).find((o) => isVisible(doc, o) && isSelectable(doc, o));
    if (!to || !isVisible(doc, to)) return 'CANCELLED';
    choose(ctx, [to], more);
    doc.activeId = to.id;
    return undefined;
  };
  op('select_hierarchy', 'Select Hierarchy', '계층 선택', [choice('direction', 'Direction', '방향', 'PARENT', ['PARENT', 'CHILD']), extend], (ctx, p) => stepTo(ctx, p.direction, p.extend), { poll: (ctx) => inObject(ctx) && hasActive(ctx) });
  op('select_more', 'Select More', '더 선택', [], (ctx) => { const { doc } = ctx; return choose(ctx, doc.objects.filter((o) => doc.selected.includes(o.parent) || doc.objects.some((c) => c.parent === o.id && doc.selected.includes(c.id))), true); }, { poll: hasSelected, key: 'Ctrl+Num+' });
  op('select_less', 'Select Less', '덜 선택', [], (ctx) => {
    const { doc } = ctx;
    const out = (id) => !doc.selected.includes(id) && doc.objects.some((o) => o.id === id);
    return choose(ctx, selectedObjects(doc).filter((o) => !out(o.parent) && !childrenOf(doc, o).some((c) => out(c.id))), false);
  }, { poll: hasSelected, key: 'Ctrl+Num-' });
  op('select_mirror', 'Select Mirror', '대칭 선택', [extend], (ctx, p) => {
    const { doc } = ctx;
    const others = selectedObjects(doc).map((o) => doc.objects.find((x) => x.name === flipSide(o.name) && x !== o)).filter(Boolean);
    if (!others.length) return 'CANCELLED';
    const a = active(ctx) && doc.objects.find((x) => x.name === flipSide(active(ctx).name));
    choose(ctx, others, p.extend);
    if (a && a.id !== doc.activeId) doc.activeId = a.id;
    return undefined;
  }, { poll: hasSelected, key: 'Ctrl+Shift+M' });
  op('select_pattern', 'Select Pattern', '이름으로 선택', [text('pattern', 'Pattern', '이름 무늬', '*'), bool('case_sensitive', 'Case Sensitive', '대소문자 구분'), { ...extend, def: true }], (ctx, p) => { const match = patternOf(p.pattern, p.case_sensitive); return choose(ctx, ctx.doc.objects.filter((o) => match.test(o.name)), p.extend); });
  op('select_random', 'Select Random', '임의 선택', [num('ratio', 'Ratio', '비율', 0.5, 0, 1, 0.05), int('seed', 'Random Seed', '시드', 0, 0, 100000), choice('action', 'Action', '동작', 'SELECT', ['SELECT', 'DESELECT'])], (ctx, p) => {
    const { doc } = ctx;
    const chance = rng(p.seed * 7919 + 17);
    const picked = doc.objects.filter((o) => chance() < p.ratio && isVisible(doc, o) && isSelectable(doc, o));
    if (p.action === 'SELECT') return choose(ctx, picked, true);
    doc.selected = doc.selected.filter((id) => !picked.some((o) => o.id === id));
    return undefined;
  });
  op('select_same_collection', 'Select Same Collection', '같은 컬렉션 선택', [given('collection')], (ctx, p) => { const col = ctx.doc.collections.find((c) => c.name === p.collection || c.id === p.collection); return col ? choose(ctx, ctx.doc.objects.filter((o) => objectCollections(o).includes(col.id)), true) : 'CANCELLED'; });
}

// ─────────────── places, parents, tracks

/** An object's extent in the world: what it looks like, or the box of it, or the point it is at. */
function worldBox(doc, obj, exact) {
  const m = worldMatrix(doc, obj);
  const verts = GEOMETRY_TYPES.has(obj.type) ? evaluatedMesh(doc, obj)?.verts : null;
  const p = new Vector3();
  if (!verts?.length) { p.setFromMatrixPosition(m); return [p.toArray(), p.toArray()]; }
  const box = (points) => points.reduce(([a, b], v) => [a.map((x, k) => Math.min(x, v[k])), b.map((x, k) => Math.max(x, v[k]))], [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]);
  const world = (v) => p.set(v[0], v[1], v[2]).applyMatrix4(m).toArray();
  if (exact) return box(verts.map(world));
  const [a, b] = box(verts);
  return box([0, 1, 2, 3, 4, 5, 6, 7].map((i) => world([i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]])));
}
const moveWorld = (doc, obj, by) => { const m = worldMatrix(doc, obj); m.premultiply(new Matrix4().makeTranslation(...by)); setWorld(doc, obj, m); };

/** Deltas take over what the object's own transform is; the own one goes back to rest. */
function toDeltas(obj, mode, reset) {
  const all = mode === 'ALL';
  const put = (key, value, rest) => { if (value.some((x) => Math.abs(x - rest) > 1e-12)) obj[key] = value; else delete obj[key]; };
  if (all || mode === 'LOC') {
    const d = obj.deltaLocation ?? [0, 0, 0];
    put('deltaLocation', obj.location.map((x, k) => x + d[k]), 0);
    if (reset) obj.location = [0, 0, 0];
  }
  if (all || mode === 'ROT') {
    const d = obj.deltaRotation ?? [0, 0, 0];
    const own = obj.rotationMode === 'QUATERNION' && obj.quaternion ? rotationFromQuat(new Quaternion(obj.quaternion[1], obj.quaternion[2], obj.quaternion[3], obj.quaternion[0]), 'XYZ') : obj.rotation;
    const mode3 = obj.rotationMode === 'QUATERNION' ? 'XYZ' : obj.rotationMode;
    // Two turns, one after the other, and not the sum of their angles.
    put('deltaRotation', rotationFromQuat(rotationQuat(d, mode3).multiply(rotationQuat(own, mode3)), mode3), 0);
    if (reset) { obj.rotation = [0, 0, 0]; if (obj.quaternion) obj.quaternion = [1, 0, 0, 0]; }
  }
  if (all || mode === 'SCALE') {
    const d = obj.deltaScale ?? [1, 1, 1];
    put('deltaScale', obj.scale.map((x, k) => x * d[k]), 1);
    if (reset) obj.scale = [1, 1, 1];
  }
}

const isCameraLike = (obj) => obj.type === 'CAMERA' || obj.type === 'LIGHT';
const TRACKS = { DAMPTRACK: 'DAMPED_TRACK', TRACKTO: 'TRACK_TO', LOCKTRACK: 'LOCKED_TRACK' };

function registerPlaces(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.${id}`, en, ko, poll: hasSelected, props, exec, ...more });
  op('align', 'Align Objects', '오브젝트 정렬', [
    bool('bb_quality', 'High Quality', '정밀하게', true), { ...choice('align_mode', 'Align Mode', '맞출 곳', 'OPT_2', ['OPT_1', 'OPT_2', 'OPT_3']), names: { OPT_1: ['Negative Sides', '음의 쪽'], OPT_2: ['Centers', '가운데'], OPT_3: ['Positive Sides', '양의 쪽'] } },
    { ...choice('relative_to', 'Relative To', '기준', 'OPT_4', ['OPT_1', 'OPT_2', 'OPT_3', 'OPT_4']), names: { OPT_1: ['Scene Origin', '씬 원점'], OPT_2: ['3D Cursor', '3D 커서'], OPT_3: ['Selection', '선택한 것'], OPT_4: ['Active', '활성 오브젝트'] } }, flags('align_axis', 'Align', '축', [], ['X', 'Y', 'Z']),
  ], (ctx, p) => {
    const { doc } = ctx;
    const objects = selectedObjects(doc);
    const boxes = objects.map((o) => worldBox(doc, o, p.bb_quality));
    const side = (box, k) => (p.align_mode === 'OPT_1' ? box[0][k] : p.align_mode === 'OPT_3' ? box[1][k] : (box[0][k] + box[1][k]) / 2);
    const chosen = active(ctx);
    const goal = [0, 1, 2].map((k) => {
      if (p.relative_to === 'OPT_1') return 0;
      if (p.relative_to === 'OPT_2') return doc.cursor[k];
      if (p.relative_to === 'OPT_3') return (Math.min(...boxes.map((b) => b[0][k])) + Math.max(...boxes.map((b) => b[1][k]))) / 2;
      return chosen ? side(worldBox(doc, chosen, p.bb_quality), k) : 0;
    });
    if (!['X', 'Y', 'Z'].some((a) => holds(p.align_axis, a))) return 'CANCELLED';
    // Parents first, so that a child is measured again where its parent has left it.
    objects.forEach((o, i) => moveWorld(doc, o, ['X', 'Y', 'Z'].map((a, k) => (holds(p.align_axis, a) ? goal[k] - side(boxes[i], k) : 0))));
    return undefined;
  }, { icon: 'align' });
  op('randomize_transform', 'Randomize Transform', '트랜스폼 무작위', [
    int('random_seed', 'Random Seed', '시드', 0, 0, 10000), bool('use_delta', 'Transform Delta', '델타에'), bool('use_loc', 'Randomize Location', '위치 무작위', true), vec('loc', 'Location', '위치'),
    bool('use_rot', 'Randomize Rotation', '회전 무작위', true), vec('rot', 'Rotation', '회전', [0, 0, 0], 5), bool('use_scale', 'Randomize Scale', '크기 무작위', true), bool('scale_even', 'Scale Even', '고르게'), vec('scale', 'Scale', '크기', [1, 1, 1], 0.05),
  ], (ctx, p) => {
    const chance = pythonRandom(p.random_seed);
    const { doc } = ctx;
    for (const o of doc.objects.filter((x) => doc.selected.includes(x.id))) {
      const key = (own, delta, rest) => { if (!p.use_delta) return own; o[delta] ??= [rest, rest, rest]; return delta; };
      const about = (v) => v.map((x) => chance.uniform(-x, x));
      const off = about(p.use_loc ? p.loc : [0, 0, 0]);
      if (p.use_loc) { const k = key('location', 'deltaLocation', 0); o[k] = o[k].map((x, i) => x + off[i]); }
      const turn = about(p.use_rot ? p.rot : [0, 0, 0]);
      if (p.use_rot) { const k = key('rotation', 'deltaRotation', 0); o[k] = o[k].map((x, i) => x + turn[i]); }
      const size = p.use_scale ? p.scale : [1, 1, 1];
      const by = size.map((x) => chance.uniform(2 - x, x));
      if (p.use_scale) { const k = key('scale', 'deltaScale', 1); o[k] = o[k].map((x, i) => x * by[p.scale_even ? 0 : i]); }
    }
  }, { icon: 'random' });
  op('transforms_to_deltas', 'Transforms to Deltas', '트랜스폼을 델타로', [choice('mode', 'Mode', '대상', 'ALL', ['ALL', 'LOC', 'ROT', 'SCALE']), bool('reset_values', 'Reset Values', '원래 값은 되돌리기', true)], (ctx, p) => { for (const o of selectedObjects(ctx.doc)) toDeltas(o, p.mode, p.reset_values); });
  op('anim_transforms_to_deltas', 'Animated Transforms to Deltas', '움직이는 트랜스폼을 델타로', [], (ctx) => {
    let done = 0;
    for (const o of selectedObjects(ctx.doc)) {
      const pairs = [['location', 'deltaLocation', 0], ['rotation', 'deltaRotation', 0], ['scale', 'deltaScale', 1]];
      const paths = Object.keys(o.anim?.fcurves ?? {});
      for (const [own, delta, rest] of pairs) {
        // Deltas with curves of their own are left as they are.
        if (!paths.some((x) => x.startsWith(`${own}.`)) || paths.some((x) => x.startsWith(`${delta}.`))) continue;
        o[delta] = [...o[own]];
        o[own] = [rest, rest, rest];
        renameCurves(o.anim, (path) => (path.startsWith(`${own}.`) ? `${delta}${path.slice(own.length)}` : path));
        done++;
      }
    }
    return done ? undefined : 'CANCELLED';
  });
  op('origin_clear', 'Clear Origin', '원점 지우기', [], (ctx) => {
    for (const o of selectedObjects(ctx.doc)) {
      if (!o.parent) continue;
      const m = new Matrix4().fromArray(o.parentInverse ?? new Matrix4().elements);
      const turn = new Matrix4().extractRotation(m).scale(new Vector3().setFromMatrixScale(m));
      o.parentInverse = turn.setPosition(new Vector3(...o.location).negate().applyMatrix4(turn)).toArray();
    }
  }, { key: 'Alt+O' });

  op('parent_set', 'Set Parent', '부모 설정', [
    choice('type', 'Type', '종류', 'OBJECT', PARENT_TYPES), bool('xmirror', 'X Mirror', 'X 대칭'), bool('keep_transform', 'Keep Transform', '트랜스폼 유지'),
  ], (ctx, p) => {
    const { doc } = ctx;
    const parent = active(ctx);
    const type = p.type === 'VERTEX_3' ? 'VERTEX_TRI' : p.type;
    if (!parentTypesOf(parent).includes(type) && !(type.startsWith('ARMATURE') && parent.type !== 'ARMATURE')) return 'CANCELLED';
    return setParent(doc, parent, selectedObjects(doc), { type: parentTypesOf(parent).includes(type) ? type : 'OBJECT', keep: p.keep_transform, mirror: p.xmirror }) ? undefined : 'CANCELLED';
  }, { icon: 'parent', key: 'Ctrl+P', poll: (ctx) => hasSelected(ctx) && hasActive(ctx) && ctx.doc.selected.some((id) => id !== ctx.doc.activeId) });
  op('parent_clear', 'Clear Parent', '부모 해제', [choice('type', 'Type', '종류', 'CLEAR', ['CLEAR', 'CLEAR_KEEP_TRANSFORM', 'CLEAR_INVERSE'])], (ctx, p) => {
    let done = 0;
    for (const o of selectedObjects(ctx.doc)) {
      if (!o.parent) continue;
      done++;
      if (p.type === 'CLEAR_INVERSE') delete o.parentInverse;
      else if (p.type === 'CLEAR_KEEP_TRANSFORM') standing(ctx.doc, o, () => dropParent(o));
      else dropParent(o);
    }
    return done ? undefined : 'CANCELLED';
  }, { key: 'Alt+P' });
  op('parent_inverse_apply', 'Apply Parent Inverse', '부모 역행렬 적용', [], (ctx) => {
    let done = 0;
    for (const o of selectedObjects(ctx.doc)) if (o.parentInverse) {
      const parent = getObject(ctx.doc, o.parent);
      const world = parent ? parentMatrix(ctx.doc, o, parent).multiply(new Matrix4().fromArray(o.parentInverse)).multiply(ownMatrix(o)) : null;
      if (!world) continue;
      standBare(ctx.doc, o, parent, world);
      done++;
    }
    return done ? undefined : 'CANCELLED';
  });
  op('parent_no_inverse_set', 'Make Parent without Inverse', '역행렬 없이 부모로', [bool('keep_transform', 'Keep Transform', '트랜스폼 유지')], (ctx, p) => {
    const { doc } = ctx;
    const parent = active(ctx);
    let done = 0;
    for (const o of selectedObjects(doc)) {
      if (o === parent) continue;
      const world = worldMatrix(doc, o);
      if (!hangOn(doc, o, parent, { inverse: false })) continue;
      done++;
      if (p.keep_transform) standBare(doc, o, parent, world); else o.location = [0, 0, 0];
    }
    return done ? undefined : 'CANCELLED';
  }, { poll: (ctx) => hasSelected(ctx) && hasActive(ctx) && ctx.doc.selected.some((id) => id !== ctx.doc.activeId) });
  register({ id: 'object.vertex_parent_set', en: 'Make Vertex Parent', ko: '꼭짓점을 부모로', icon: 'parent', key: 'Ctrl+P', poll: (ctx) => ctx.doc.mode === 'EDIT' && ['MESH', 'CURVE', 'SURFACE', 'LATTICE'].includes(active(ctx)?.type), props: [given('objects', '')],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const parent = active(ctx);
      const points = parent.type === 'MESH' ? [...(parent.data.selV ?? [])].sort((a, b) => a - b) : [...(ctx.curveSelection?.() ?? parent.data.selP ?? [])];
      if (points.length !== 1 && points.length !== 3) return 'CANCELLED';
      // While one object is edited the selection is that one alone: the children are the ones selected before, or those named.
      const names = p.objects ? String(p.objects).split(',') : null;
      const list = names ? doc.objects.filter((o) => names.includes(o.name) || names.includes(o.id)) : (doc.beforeEdit ?? doc.selected).map((id) => getObject(doc, id)).filter((o) => o && o !== parent);
      let done = 0;
      for (const o of list) if (hangOn(doc, o, parent, { type: points.length === 3 ? 'VERTEX_3' : 'VERTEX', verts: points })) done++;
      return done ? undefined : 'CANCELLED';
    } });

  op('track_set', 'Make Track', '따라보기 만들기', [choice('type', 'Type', '종류', 'DAMPTRACK', Object.keys(TRACKS))], (ctx, p) => {
    const { doc } = ctx;
    const target = active(ctx);
    let done = 0;
    for (const o of selectedObjects(doc)) {
      if (o === target) continue;
      const c = { ...createConstraint(TRACKS[p.type]), name: freeName(o.constraints.map((x) => x.name), 'AutoTrack'), target: target.id };
      // Cameras and lights look down their -Z; other things turn their Y.
      if (p.type === 'TRACKTO') Object.assign(c, { axis: '-Z', up: 'Y' });
      else if (isCameraLike(o)) Object.assign(c, { axis: '-Z' }, p.type === 'LOCKTRACK' ? { lock: 'Y' } : {});
      else Object.assign(c, { axis: 'Y' }, p.type === 'LOCKTRACK' ? { lock: 'Z' } : {});
      o.constraints.push(c);
      done++;
    }
    return done ? undefined : 'CANCELLED';
  }, { poll: (ctx) => hasSelected(ctx) && hasActive(ctx) && ctx.doc.selected.some((id) => id !== ctx.doc.activeId) });
  op('track_clear', 'Clear Track', '따라보기 지우기', [choice('type', 'Type', '종류', 'CLEAR', ['CLEAR', 'CLEAR_KEEP_TRANSFORM'])], (ctx, p) => {
    let done = 0;
    for (const o of selectedObjects(ctx.doc)) {
      if (!o.constraints.some((c) => Object.values(TRACKS).includes(c.type))) continue;
      const drop = () => { o.constraints = o.constraints.filter((c) => !Object.values(TRACKS).includes(c.type)); };
      if (p.type === 'CLEAR') drop(); else standing(ctx.doc, o, drop);
      done++;
    }
    return done ? undefined : 'CANCELLED';
  });
  op('transform_axis_target', 'Aim at Point', '점을 향하게', [vec('target', 'Target', '목표'), bool('from_cursor', 'Use Cursor', '커서로', true)], (ctx, p) => {
    const goal = new Vector3(...(p.from_cursor ? ctx.doc.cursor : p.target));
    let done = 0;
    for (const o of selectedObjects(ctx.doc)) if (isCameraLike(o)) done += aimAt(ctx.doc, o, goal) ? 1 : 0;
    return done ? undefined : 'CANCELLED';
  }, { poll: (ctx) => hasSelected(ctx) && selectedObjects(ctx.doc).some(isCameraLike), icon: 'light' });
  op('transform_to_mouse', 'Place Object', '오브젝트 놓기', [given('name'), vec('location', 'Location', '위치')], (ctx, p) => {
    const o = p.name ? ctx.doc.objects.find((x) => x.name === p.name) : active(ctx);
    if (!o) return 'CANCELLED';
    const m = worldMatrix(ctx.doc, o);
    setWorld(ctx.doc, o, m.setPosition(...p.location));
    return undefined;
  }, { poll: inObject });
}
const ownMatrix = (o) => {
  const plain = { location: o.location, scale: o.scale };
  const q = o.rotationMode === 'QUATERNION' && o.quaternion ? new Quaternion(o.quaternion[1], o.quaternion[2], o.quaternion[3], o.quaternion[0]) : rotationQuat(o.rotation, o.rotationMode);
  if (o.deltaRotation) q.premultiply(rotationQuat(o.deltaRotation, o.rotationMode === 'QUATERNION' ? 'XYZ' : o.rotationMode));
  return new Matrix4().compose(new Vector3(...plain.location.map((x, k) => x + (o.deltaLocation?.[k] ?? 0))), q, new Vector3(...plain.scale.map((x, k) => x * (o.deltaScale?.[k] ?? 1))));
};
/** Turns a light or camera to look at a point, its Y as far up as it goes. */
export function aimAt(doc, obj, goal) {
  const m = worldMatrix(doc, obj);
  const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
  m.decompose(p, q, s);
  const back = p.clone().sub(goal);
  if (back.length() < 1e-9) return false;
  back.normalize();
  const up = Math.abs(back.z) > 0.9999 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
  const x = up.cross(back).normalize();
  setWorld(doc, obj, new Matrix4().compose(p, new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, back.clone().cross(x), back)), s));
  return true;
}

// ─────────────── sharing

const LINK_TYPES = ['OBDATA', 'MATERIAL', 'ANIMATION', 'GROUPS', 'DUPLICOLLECTION', 'FONTS', 'MODIFIERS', 'EFFECTS'];
function link(doc, from, to, type) {
  switch (type) {
    case 'OBDATA': if (from.type !== to.type || !from.data) return false; return shareWith(to, from);
    case 'MATERIAL': if (!from.materials) return false; to.materials = [...from.materials]; return true;
    case 'ANIMATION': if (!from.anim) return false; shareWith(to, from, 'anim'); return true;
    case 'GROUPS': placeObject(to, objectCollections(from)); return true;
    case 'DUPLICOLLECTION': if (to.type !== 'EMPTY' || !from.data?.instanceCollection) return false; to.data = { ...to.data, instanceCollection: from.data.instanceCollection }; return true;
    case 'FONTS': if (from.type !== 'TEXT' || to.type !== 'TEXT') return false; for (const key of Object.keys({ ...from.data, ...to.data })) if (/^font/i.test(key)) { if (from.data[key] === undefined) delete to.data[key]; else to.data[key] = structuredClone(from.data[key]); } return true;
    case 'MODIFIERS': to.modifiers = structuredClone(from.modifiers); return true;
    default: to.effects = structuredClone(from.effects ?? []); if (from.strokeEffects) to.strokeEffects = structuredClone(from.strokeEffects); return true;
  }
}

/** Its own copies of what an object shares. `what`: { obdata, material, animation, obdata_animation }. */
export function makeSingle(doc, obj, what) {
  let changed = false;
  if (what.obdata) changed = makeOwn(doc, obj, 'data') || changed;
  if (what.animation) changed = makeOwn(doc, obj, 'anim') || changed;
  // What moves the data goes with the data here: to have it alone is to have the data alone.
  if (what.obdata_animation && obj.data?.anim) changed = makeOwn(doc, obj, 'data') || changed;
  if (what.material) obj.materials = (obj.materials ?? []).map((id) => {
    const mat = doc.materials.find((m) => m.id === id);
    const users = mat ? doc.objects.filter((o) => o.materials?.includes(id)).length : 0;
    if (users < 2) return id;
    const copy = { ...structuredClone(mat), id: newId('mat'), name: freeName(doc.materials.map((m) => m.name), mat.name) };
    doc.materials.push(copy);
    changed = true;
    return copy.id;
  });
  return changed;
}

function registerLinks(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.${id}`, en, ko, icon: 'link', poll: hasSelected, props, exec, ...more });
  op('make_links_data', 'Link/Transfer Data', '데이터 연결·옮기기', [choice('type', 'Type', '종류', 'OBDATA', LINK_TYPES)], (ctx, p) => {
    const from = active(ctx);
    let done = 0;
    for (const o of selectedObjects(ctx.doc)) if (o !== from && link(ctx.doc, from, o, p.type)) done++;
    return done ? undefined : 'CANCELLED';
  }, { key: 'Ctrl+L', poll: (ctx) => hasSelected(ctx) && hasActive(ctx) && ctx.doc.selected.some((id) => id !== ctx.doc.activeId) });
  op('make_links_scene', 'Link Objects to Scene', '장면에 오브젝트 연결', [given('scene')], (ctx, p) => {
    const { doc } = ctx;
    const scene = doc.scenes.find((s) => (s.id === p.scene || s.name === p.scene) && s.id !== doc.activeScene);
    if (!scene?.state) return 'CANCELLED';
    const into = scene.state.collections.find((c) => c.id === 'col_root')?.id ?? scene.state.collections[0].id;
    let done = 0;
    for (const o of selectedObjects(doc)) if (!scene.state.objects.includes(o)) {
      scene.state.objects.push(o);
      // It is the same object in both, and each scene looks for it in its own collections.
      if (!objectCollections(o).some((id) => scene.state.collections.some((c) => c.id === id))) placeObject(o, [...objectCollections(o), into]);
      done++;
    }
    return done ? undefined : 'CANCELLED';
  }, { poll: (ctx) => hasSelected(ctx) && (ctx.doc.scenes?.length ?? 1) > 1 });
  op('make_single_user', 'Make Single User', '단일 사용자로', [choice('type', 'Type', '대상', 'SELECTED_OBJECTS', ['SELECTED_OBJECTS', 'ALL']), bool('object', 'Object', '오브젝트'), bool('obdata', 'Object Data', '오브젝트 데이터'), bool('material', 'Materials', '재질'), bool('animation', 'Object Animation', '오브젝트 애니메이션'), bool('obdata_animation', 'Object Data Animation', '오브젝트 데이터 애니메이션')], (ctx, p) => {
    const { doc } = ctx;
    const list = p.type === 'ALL' ? [...doc.objects] : selectedObjects(doc);
    let changed = false;
    if (p.object) changed = splitScenes(doc, list) || changed;
    for (const o of p.type === 'ALL' ? [...doc.objects] : selectedObjects(doc)) changed = makeSingle(doc, o, p) || changed;
    return changed ? undefined : 'CANCELLED';
  }, { poll: inObject, icon: 'unlink' });
  op('unlink_data', 'Unlink', '연결 끊기', [], (ctx) => {
    const o = active(ctx);
    if (o.type !== 'EMPTY' || !o.data.instanceCollection && !o.data.image) return 'CANCELLED';
    if (o.data.instanceCollection) o.data.instanceCollection = null; else o.data.image = null;
    return undefined;
  }, { poll: hasActive, icon: 'unlink' });
  op('add_named', 'Add Object', '이름으로 오브젝트 추가', [bool('linked', 'Linked', '데이터 공유'), given('name'), vec('location', 'Location', '위치', null)], (ctx, p) => {
    const source = ctx.doc.objects.find((o) => o.name === p.name);
    if (!source) return 'CANCELLED';
    const copy = copyObject(ctx.doc, source, p.linked);
    if (p.location) setWorld(ctx.doc, copy, worldMatrix(ctx.doc, copy).setPosition(...p.location));
    selectOnly(ctx.doc, copy);
    return undefined;
  }, { poll: inObject, icon: 'duplicate' });
  op('data_instance_add', 'Add Object Data Instance', '데이터로 오브젝트 추가', [given('name'), given('type', 'MESH'), vec('location', 'Location', '위치', null), vec('rotation', 'Rotation', '회전', null), vec('scale', 'Scale', '크기', null)], (ctx, p) => {
    const { doc } = ctx;
    const place = { location: p.location ?? [...doc.cursor], ...(p.rotation ? { rotation: p.rotation } : {}), ...(p.scale ? { scale: p.scale } : {}) };
    if (p.type === 'COLLECTION') {
      const col = doc.collections.find((c) => c.name === p.name);
      if (!col) return 'CANCELLED';
      selectOnly(doc, addObject(doc, { type: 'EMPTY', name: col.name, ...place, data: { display: 'PLAIN_AXES', size: 0.5, instanceCollection: col.id } }));
      return undefined;
    }
    const source = doc.objects.find((o) => o.name === p.name && o.data && (p.type === 'OBJECT' || o.type === typeName(p.type)));
    if (!source) return 'CANCELLED';
    const obj = addObject(doc, { type: source.type, name: source.name, ...place, materials: [...source.materials] });
    shareWith(obj, source);
    selectOnly(doc, obj);
    return undefined;
  }, { poll: inObject, icon: 'duplicate' });
  op('duplicate_move_linked', 'Duplicate Linked', '연결 복제', [vec('value', 'Move', '이동')], (ctx, p) => {
    const { doc } = ctx;
    const copies = copyObjects(doc, selectedObjects(doc), true);
    for (const o of copies) if (!copies.some((x) => x.id === o.parent)) moveWorld(doc, o, p.value);
  }, { key: 'Alt+D', icon: 'duplicate' });
}

/** An object of its own for each that another scene has too. */
function splitScenes(doc, list) {
  let changed = false;
  for (const o of list) {
    const scenes = (doc.scenes ?? []).filter((s) => s.state?.objects?.includes(o));
    if (!scenes.length) continue;
    const { id, ...rest } = o;
    const own = { ...structuredClone({ ...rest, data: null, anim: null }), id: newId('ob'), data: rest.data, anim: rest.anim, ...(rest.share ? { share: { ...rest.share } } : {}) };
    if (rest.data) shareWith(own, o);
    if (rest.anim) shareWith(own, o, 'anim');
    doc.objects[doc.objects.indexOf(o)] = own;
    const swap = (x) => (x === id ? own.id : x);
    doc.selected = doc.selected.map(swap);
    doc.activeId = swap(doc.activeId);
    doc.activeCamera = swap(doc.activeCamera);
    pointElsewhere(doc.objects, new Map([[id, own.id]]));
    changed = true;
  }
  return changed;
}

const POINTERS = new Set(['object', 'target', 'target2', 'objectFrom', 'objectTo', 'spaceObject', 'camera', 'parent', 'bevelObject', 'taperObject', 'onCurve', 'dofObject', 'instanceObject', 'source', 'surface']);
/** Whatever in some objects names one of the old ids names the new one. `shared`: also in data that others hold too. */
export function pointElsewhere(objects, ids, shared = true) {
  const walk = (x, depth) => {
    if (!x || typeof x !== 'object' || depth > 5) return;
    for (const [key, value] of Object.entries(x)) {
      if (typeof value === 'string') { if (POINTERS.has(key) && ids.has(value)) x[key] = ids.get(value); } else if (value && typeof value === 'object' && !ArrayBuffer.isView(value) && key !== 'verts' && key !== 'faces' && key !== 'fcurves') walk(value, depth + 1);
    }
  };
  for (const o of objects) {
    if (ids.has(o.parent)) o.parent = ids.get(o.parent);
    for (const part of [o.modifiers, o.constraints, o.effects, o.drivers, o.particles, o.type === 'MESH' || (!shared && o.share?.data) ? null : o.data]) walk(part, 0);
    if (o.type === 'ARMATURE') for (const b of o.data.bones ?? []) walk(b.constraints, 0);
  }
}

export function copyObject(doc, source, linked = false) {
  const { id, name, share, data, anim, ...rest } = source;
  const copy = addObject(doc, { ...structuredClone(rest), name, data: linked ? null : structuredClone(data), anim: structuredClone(anim) });
  if (linked && data) shareWith(copy, source);
  return copy;
}
/** Copies of several objects that point to each other as the first ones do. They are the selection then. */
export function copyObjects(doc, objects, linked = false) {
  const pairs = objects.map((o) => [o, copyObject(doc, o, linked)]);
  pointElsewhere(pairs.map((x) => x[1]), new Map(pairs.map(([a, b]) => [a.id, b.id])), false);
  const was = doc.activeId;
  doc.selected = pairs.map(([, c]) => c.id);
  doc.activeId = pairs.find(([a]) => a.id === was)?.[1].id ?? doc.selected.at(-1) ?? doc.activeId;
  return pairs.map((x) => x[1]);
}

// ─────────────── making more

function registerMaking(register) {
  const place = [vec('location', 'Location', '위치', null), vec('rotation', 'Rotation', '회전', null), vec('scale', 'Scale', '크기', null)].map((p) => ({ ...p, hidden: true }));
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.${id}`, en, ko, poll: hasSelected, props, exec, ...more });
  const put = (ctx, init, p) => {
    const obj = addObject(ctx.doc, { location: p.location ?? [...ctx.doc.cursor], ...(p.rotation ? { rotation: [...p.rotation] } : {}), ...(p.scale && p.scale.some(Boolean) ? { scale: [...p.scale] } : {}), ...init });
    selectOnly(ctx.doc, obj);
    return obj;
  };
  const r = (p) => p.radius ?? 1;
  const MAKERS = {
    MESH: () => ({ name: 'Mesh', data: createMesh() }),
    CURVE: () => ({ name: 'Curve', data: { splines: [], bevelDepth: 0, resolution: 12 } }),
    SURFACE: () => ({ name: 'Surface', data: { surfaces: [], splines: [] } }),
    META: () => ({ name: 'Mball', data: { elements: [], threshold: 0.6, resolution: 0.15 } }),
    TEXT: (p) => ({ name: 'Text', data: { body: 'Text', size: r(p), extrude: 0, align: 'LEFT' } }),
    CURVES: () => ({ type: 'CURVES', name: 'Curves', data: emptyCurves() }),
    POINTCLOUD: () => ({ type: 'POINTCLOUD', name: 'PointCloud', data: emptyPoints() }),
    VOLUME: () => ({ name: 'Volume', data: { kind: 'GRID', grids: [] } }),
    GPENCIL: () => ({ name: 'GPencil', data: { layers: [{ name: 'Lines', hide: false, color: [0, 0, 0], strokes: [] }], activeLayer: 0 } }),
    ARMATURE: (p) => ({ name: 'Armature', data: { ...createArmature(), bones: [freshBone('Bone', [0, 0, 0], [0, 0, r(p)])] } }),
    LATTICE: (p) => {
      const rest = [];
      for (let k = 0; k < 2; k++) for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) rest.push([i - 0.5, j - 0.5, k - 0.5].map((x) => x * r(p)));
      return { name: 'Lattice', data: { res: [2, 2, 2], rest, points: rest.map((v) => [...v]) } };
    },
    EMPTY: (p) => ({ name: 'Empty', data: { display: 'PLAIN_AXES', size: r(p) } }),
    LIGHT: () => ({ name: 'Light', data: defaultLight('POINT') }),
    LIGHT_PROBE: () => ({ name: 'LightProbe', data: defaultLightProbe('SPHERE') }),
    CAMERA: () => ({ name: 'Camera', data: defaultCamera() }),
    SPEAKER: () => ({ name: 'Speaker', data: defaultSpeaker() }),
  };
  op('add', 'Add Object', '오브젝트 추가', [num('radius', 'Radius', '반지름', 1, 0), choice('type', 'Type', '종류', 'EMPTY', OBJECT_TYPES), ...place], (ctx, p) => {
    const type = typeName(p.type);
    const made = MAKERS[type](p);
    const obj = put(ctx, { type, ...made }, p);
    if (type === 'CAMERA') ctx.doc.activeCamera ??= obj.id;
    return undefined;
  }, { poll: inObject, icon: 'add', category: 'add' });
  op('camera_custom_update', 'Custom Camera Update', '사용자 지정 카메라 갱신', [{ name: 'create', en: 'New Script', ko: '새 스크립트', type: 'bool', def: false }], (ctx, p) => {
    const { data } = active(ctx);
    const texts = (ctx.doc.texts ??= []);
    let text = texts.find((x) => x.id === data.script?.text);
    if (p.create) { text = { id: newId('txt'), name: freeName(texts.map((x) => x.name), 'lens.osl'), body: FIRST_LENS }; texts.push(text); data.kind = 'CUSTOM'; }
    if (!text && !data.script?.source) return 'CANCELLED';
    updateLens(data, text);
    return undefined;
  }, { poll: (ctx) => active(ctx)?.type === 'CAMERA', icon: 'refresh' });
  op('speaker_add', 'Speaker', '스피커', place, (ctx, p) => { put(ctx, { type: 'SPEAKER', name: 'Speaker', data: defaultSpeaker() }, p); }, { poll: inObject, icon: 'speaker', category: 'add' });
  op('empty_image_add', 'Image', '이미지', [given('image'), choice('depth', 'Depth', '깊이', 'DEFAULT', ['DEFAULT', 'FRONT', 'BACK']), choice('side', 'Side', '보이는 면', 'DOUBLE_SIDED', ['DOUBLE_SIDED', 'FRONT', 'BACK']), ...place], (ctx, p) => {
    const { doc } = ctx;
    const image = doc.images.find((i) => i.id === p.image || i.name === p.image) ?? (p.image ? null : doc.images.at(-1));
    const target = active(ctx);
    const into = target?.type === 'EMPTY' && doc.selected.includes(target.id) && target.data.display === 'IMAGE' && !target.data.image ? target : null;
    const data = { display: 'IMAGE', size: 5, image: image?.id ?? null, offset: [-0.5, -0.5], opacity: 1, depth: p.depth, side: p.side, inOrtho: true, inPersp: true, alongAxis: false };
    if (into) into.data = { ...data, ...into.data, image: image?.id ?? null }; else put(ctx, { type: 'EMPTY', name: image?.name?.replace(/\.[^.]*$/, '') || 'Empty', data }, p);
  }, { poll: inObject, icon: 'image', category: 'add' });
  op('forcefield_toggle', 'Toggle Force Field', '역장 켜고 끄기', [], (ctx) => { const o = active(ctx); o.field = o.field ? null : defaultField('FORCE'); }, { poll: hasActive, icon: 'field' });

  // Squares where the objects stand, each as large as a hundredth of its object, and the object itself on each square.
  op('make_dupli_face', 'Make Instance Faces', '면 인스턴스 만들기', [], (ctx) => {
    const { doc } = ctx;
    const groups = new Map();
    for (const o of selectedObjects(doc)) if (o.data && GEOMETRY_TYPES.has(o.type)) { if (!groups.has(o.data)) groups.set(o.data, []); groups.get(o.data).push(o); }
    if (!groups.size) return 'CANCELLED';
    const made = [];
    for (const list of groups.values()) {
      const mesh = createMesh();
      const p = new Vector3();
      for (const o of list) {
        const m = worldMatrix(doc, o);
        mesh.faces.push([0, 1, 2, 3].map((k) => mesh.verts.length + k));
        for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) mesh.verts.push(p.set(x * 0.005, y * 0.005, 0).applyMatrix4(m).toArray());
      }
      const owner = addObject(doc, { type: 'MESH', name: `${list[0].name}_dupli`, data: mesh, instancing: { mode: 'FACES', scaleByArea: true, scale: 100, hideSources: true } });
      const shown = addObject(doc, { type: list[0].type, name: list[0].name, data: null, materials: [...list[0].materials], parent: owner.id, modifiers: structuredClone(list[0].modifiers) });
      shareWith(shown, list[0]);
      made.push(owner);
    }
    doc.selected = made.map((o) => o.id);
    doc.activeId = made.at(-1).id;
    return undefined;
  }, { icon: 'duplicate' });

  op('duplicates_make_real', 'Make Instances Real', '인스턴스를 실제 오브젝트로', [bool('use_base_parent', 'Parent', '원래 부모에 달기'), bool('use_hierarchy', 'Keep Hierarchy', '계층 유지')], (ctx, p) => {
    const { doc } = ctx;
    const all = sceneInstances(doc, { nodes: true });
    const made = [];
    for (const owner of selectedObjects(doc)) {
      const mine = all.filter((x) => x.owner === owner);
      if (!mine.length) continue;
      const places = new Map();
      for (const inst of mine) {
        const copy = copyObject(doc, inst.object, true);
        dropParent(copy);
        copy.constraints = [];
        copy.anim = null;
        delete copy.share?.anim;
        copy.hideRender = inst.object.hideRender;
        placeObject(copy, [...objectCollections(owner)]);
        for (const key of ['deltaLocation', 'deltaRotation', 'deltaScale']) delete copy[key];
        setLocal(copy, inst.matrix);
        places.set(`${inst.place ?? 0}:${inst.object.id}`, copy);
        made.push([copy, inst]);
      }
      for (const [copy, inst] of made) {
        if (inst.owner !== owner) continue;
        const above = p.use_hierarchy && inst.object.parent ? places.get(`${inst.place ?? 0}:${inst.object.parent}`) : null;
        if (above) hangOn(doc, copy, above); else if (p.use_base_parent) hangOn(doc, copy, owner);
      }
      if (owner.instancing) owner.instancing = { ...owner.instancing, mode: 'NONE' };
      if (owner.data?.instanceCollection) owner.data.instanceCollection = null;
    }
    if (!made.length) return 'CANCELLED';
    doc.selected = made.map(([o]) => o.id);
    doc.activeId = doc.selected[0];
    return undefined;
  }, { icon: 'duplicate' });
  op('visual_geometry_to_objects', 'Visual Geometry to Objects', '보이는 형태를 오브젝트로', [], (ctx) => {
    const { doc } = ctx;
    const made = [];
    for (const o of selectedObjects(doc)) {
      const mesh = GEOMETRY_TYPES.has(o.type) ? evaluatedMesh(doc, o) : null;
      if (!mesh) continue;
      const copy = addObject(doc, { type: 'MESH', name: o.name, data: ownData(mesh), materials: [...(mesh.materials ?? o.materials)] });
      placeObject(copy, objectCollections(o));
      setLocal(copy, worldMatrix(doc, o));
      made.push(copy);
    }
    if (!made.length) return 'CANCELLED';
    doc.selected = made.map((o) => o.id);
    doc.activeId = made.at(-1).id;
    return undefined;
  }, { icon: 'mesh' });

  // Where a collection's instances have their middle.
  const offsetOf = (ctx, p) => ctx.doc.collections.find((c) => c.id === (p.collection || ctx.doc.activeCollection)) ?? null;
  const collection = given('collection');
  op('instance_offset_from_cursor', 'Set Offset from Cursor', '커서로 오프셋 설정', [collection], (ctx, p) => { const c = offsetOf(ctx, p); if (!c) return 'CANCELLED'; c.instanceOffset = [...ctx.doc.cursor]; return undefined; }, { poll: () => true });
  op('instance_offset_from_object', 'Set Offset from Object', '오브젝트로 오프셋 설정', [collection], (ctx, p) => { const c = offsetOf(ctx, p); if (!c) return 'CANCELLED'; c.instanceOffset = worldPosition(ctx.doc, active(ctx)); return undefined; }, { poll: hasActive });
  op('instance_offset_to_cursor', 'Set Cursor to Offset', '오프셋으로 커서 이동', [collection], (ctx, p) => { const c = offsetOf(ctx, p); if (!c) return 'CANCELLED'; ctx.doc.cursor = [...(c.instanceOffset ?? [0, 0, 0])]; return undefined; }, { poll: () => true });

  op('drop_named_material', 'Set Material', '재질 지정', [given('name'), given('object'), given('slot', -1)], (ctx, p) => {
    const mat = ctx.doc.materials.find((m) => m.name === p.name || m.id === p.name);
    const o = p.object ? ctx.doc.objects.find((x) => x.name === p.object || x.id === p.object) : active(ctx);
    if (!mat || !o?.materials) return 'CANCELLED';
    const slot = p.slot >= 0 ? p.slot : o.materials.length ? Math.min(o.activeSlot ?? ctx.activeSlot ?? 0, o.materials.length - 1) : 0;
    while (o.materials.length < slot) o.materials.push(null);
    o.materials[slot] = mat.id;
    return undefined;
  }, { poll: () => true, icon: 'material' });

  // Motion paths that are there already, worked out again.
  const again = (ctx, list) => {
    const done = list.filter((o) => o.motionPath);
    for (const o of done) { const { start, end, step, bone = null } = o.motionPath; o.motionPath = { ...calculateMotionPath(ctx.doc, o, { start, end, step, bone }), ...(bone != null ? { bone } : {}) }; }
    return done.length ? undefined : 'CANCELLED';
  };
  op('paths_update', 'Update Motion Path', '모션 경로 갱신', [], (ctx) => again(ctx, [active(ctx)]), { poll: (ctx) => Boolean(active(ctx)?.motionPath), icon: 'curve' });
  op('paths_update_visible', 'Update All Motion Paths', '모든 모션 경로 갱신', [], (ctx) => again(ctx, ctx.doc.objects.filter((o) => isVisible(ctx.doc, o))), { poll: (ctx) => ctx.doc.objects.some((o) => o.motionPath), icon: 'curve' });
  op('assign_property_defaults', 'Assign Values as Default', '지금 값을 기본값으로', [bool('process_data', 'Process Data Properties', '데이터 속성도', true), bool('process_bones', 'Process Bone Properties', '본 속성도', true)], (ctx, p) => {
    let done = 0;
    const keep = (holder) => { if (!holder?.customProps || !Object.keys(holder.customProps).length) return; holder.customDefaults = structuredClone(holder.customProps); done++; };
    for (const o of selectedObjects(ctx.doc)) {
      keep(o);
      if (p.process_data) keep(o.data);
      if (p.process_bones && o.type === 'ARMATURE') o.data.bones.forEach(keep);
    }
    return done ? undefined : 'CANCELLED';
  });
}

export const defaultSpeaker = () => ({ sound: null, volume: 1, pitch: 1, muted: false, volumeMin: 0, volumeMax: 1, attenuation: 1, distanceReference: 1, distanceMax: 3.4e38, coneAngleInner: 360, coneAngleOuter: 360, coneVolumeOuter: 1, start: 1, loop: false });

/** A material of its own name in the document. */
export function newMaterial(doc, name, values = {}) {
  const mat = { ...defaultMaterial(freeName(doc.materials.map((m) => m.name), name)), ...values };
  doc.materials.push(mat);
  return mat;
}

// ─────────────── modes

const SUBMODES = { EDIT_GPENCIL: 'EDIT', SCULPT_GREASE_PENCIL: 'SCULPT_GPENCIL', PAINT_GREASE_PENCIL: 'PAINT_GPENCIL', WEIGHT_GREASE_PENCIL: 'WEIGHT_GPENCIL', VERTEX_GREASE_PENCIL: 'VERTEX_GPENCIL' };
export const MODE_NAMES = ['OBJECT', 'EDIT', 'SCULPT', 'VERTEX_PAINT', 'WEIGHT_PAINT', 'TEXTURE_PAINT', 'POSE', 'PAINT_GPENCIL', 'SCULPT_GPENCIL', 'WEIGHT_GPENCIL', 'VERTEX_GPENCIL', 'PARTICLE_EDIT'];

function registerModes(register, run) {
  register({ id: 'object.posemode_toggle', en: 'Toggle Pose Mode', ko: '포즈 모드 전환', icon: 'armature', key: 'Ctrl+Tab', poll: (ctx) => active(ctx)?.type === 'ARMATURE', exec: (ctx) => { ctx.doc.mode = ctx.doc.mode === 'POSE' ? 'OBJECT' : 'POSE'; if (ctx.doc.mode === 'POSE') ctx.doc.selected = [ctx.doc.activeId]; } });
  register({
    id: 'object.mode_set_with_submode', en: 'Set Object Mode with Sub-mode', ko: '선택 모드까지 전환', poll: hasActive,
    props: [choice('mode', 'Mode', '모드', 'OBJECT', MODE_NAMES), bool('toggle', 'Toggle', '전환'), flags('mesh_select_mode', 'Mesh Mode', '메시 선택 모드', [], ['VERT', 'EDGE', 'FACE'])],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const mode = SUBMODES[p.mode] ?? p.mode;
      const to = p.toggle && doc.mode === mode ? 'OBJECT' : mode;
      const history = ctx.history;
      // One step back undoes both.
      ctx.history = null;
      try { if (run(ctx, 'object.mode_set', { mode: to }) === 'CANCELLED') return 'CANCELLED'; } finally { ctx.history = history; }
      const kind = ['VERT', 'EDGE', 'FACE'].find((k) => holds(p.mesh_select_mode, k));
      if (kind && to === 'EDIT' && active(ctx).type === 'MESH') active(ctx).data.selMode = kind.toLowerCase();
      return undefined;
    },
  });
  register({
    id: 'object.transfer_mode', en: 'Transfer Mode', ko: '모드를 다른 오브젝트로', key: 'Alt+Q', poll: (ctx) => hasActive(ctx) && !inObject(ctx), props: [given('object'), bool('use_flash_on_transfer', 'Flash On Transfer', '옮길 때 번쩍임', true)],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const to = doc.objects.find((o) => o.id === p.object || o.name === p.object) ?? ctx.underMouse?.();
      const from = active(ctx);
      if (!to || to === from || to.type !== from.type || !isVisible(doc, to)) return 'CANCELLED';
      doc.activeId = to.id;
      doc.selected = [to.id];
      if (p.use_flash_on_transfer) ctx.flash?.(to);
      return undefined;
    },
  });
}

export function registerObjectOps(register, run) {
  registerSelecting(register);
  registerPlaces(register);
  registerLinks(register);
  registerMaking(register);
  registerModes(register, run);
}
