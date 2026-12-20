// What gets a key: properties named by a path on a thing, and keying sets, lists of them. The built-in sets ask the selection, the document's own name each property.
//
// A keying set of the document: { id, name, idName, description, paths: [{ ref, path ('location'), index, whole, group ('NAMED' | 'NONE' | 'KEYINGSET'), groupName }], active (a place in paths),
//   needed, visual, overrideNeeded, overrideVisual }. doc.activeKeyingSet is the id of one of them, the name of a built-in set, or ''.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { boneLocalMatrix } from './armature.js';
import { BBONE_POSE } from './bbone.js';
import { curveLocked, deleteKey, evalFCurve, getPath, insertKey } from './anim.js';
import { curveMeta, refOf, targetOf } from './animchannels.js';
import { activeObject, eulerOrder, evaluatedArmature, getObject, parentMatrix, rotationFromQuat, selectedObjects, worldMatrix } from './doc.js';
import { actionFrame, keyedValue, uniqueName } from './nla.js';

const DEG = Math.PI / 180;
const LOC = ['LOCATION'];
/** The sets there always are: what they key, and whether as seen (after parents and constraints) or as set. */
export const KEYING_SETS = {
  Available: { en: 'Available', ko: '이미 있는 채널', parts: ['AVAILABLE'] },
  Location: { en: 'Location', ko: '위치', parts: LOC },
  Rotation: { en: 'Rotation', ko: '회전', parts: ['ROTATION'] },
  Scaling: { en: 'Scale', ko: '크기', parts: ['SCALE'] },
  BUILTIN_KSI_LocRot: { en: 'Location & Rotation', ko: '위치와 회전', parts: ['LOCATION', 'ROTATION'] },
  LocRotScale: { en: 'Location, Rotation & Scale', ko: '위치·회전·크기', parts: ['LOCATION', 'ROTATION', 'SCALE'] },
  LocRotScaleCProp: { en: 'Location, Rotation, Scale & Custom Properties', ko: '위치·회전·크기·사용자 속성', parts: ['LOCATION', 'ROTATION', 'SCALE', 'CUSTOM'] },
  BUILTIN_KSI_LocScale: { en: 'Location & Scale', ko: '위치와 크기', parts: ['LOCATION', 'SCALE'] },
  BUILTIN_KSI_RotScale: { en: 'Rotation & Scale', ko: '회전과 크기', parts: ['ROTATION', 'SCALE'] },
  BUILTIN_KSI_DeltaLocation: { en: 'Delta Location', ko: '델타 위치', parts: ['DELTA_LOCATION'], objects: true },
  BUILTIN_KSI_DeltaRotation: { en: 'Delta Rotation', ko: '델타 회전', parts: ['DELTA_ROTATION'], objects: true },
  BUILTIN_KSI_DeltaScale: { en: 'Delta Scale', ko: '델타 크기', parts: ['DELTA_SCALE'], objects: true },
  BUILTIN_KSI_VisualLoc: { en: 'Visual Location', ko: '보이는 위치', parts: LOC, visual: true },
  BUILTIN_KSI_VisualRot: { en: 'Visual Rotation', ko: '보이는 회전', parts: ['ROTATION'], visual: true },
  BUILTIN_KSI_VisualScaling: { en: 'Visual Scale', ko: '보이는 크기', parts: ['SCALE'], visual: true },
  BUILTIN_KSI_VisualLocRot: { en: 'Visual Location & Rotation', ko: '보이는 위치와 회전', parts: ['LOCATION', 'ROTATION'], visual: true },
  BUILTIN_KSI_VisualLocRotScale: { en: 'Visual Location, Rotation & Scale', ko: '보이는 위치·회전·크기', parts: ['LOCATION', 'ROTATION', 'SCALE'], visual: true },
  BUILTIN_KSI_VisualLocScale: { en: 'Visual Location & Scale', ko: '보이는 위치와 크기', parts: ['LOCATION', 'SCALE'], visual: true },
  BUILTIN_KSI_VisualRotScale: { en: 'Visual Rotation & Scale', ko: '보이는 회전과 크기', parts: ['ROTATION', 'SCALE'], visual: true },
  BUILTIN_KSI_BendyBones: { en: 'Bendy Bones', ko: '휘는 본', parts: ['BENDY'], bones: true },
  WholeCharacter: { en: 'Whole Character', ko: '캐릭터 전체', parts: ['LOCATION', 'ROTATION', 'SCALE', 'CUSTOM'], bones: true, all: true },
  WholeCharacterSelected: { en: 'Whole Character (Selected Bones Only)', ko: '캐릭터 전체 (선택한 본만)', parts: ['LOCATION', 'ROTATION', 'SCALE', 'CUSTOM'], bones: true },
};
/** The names the first keyframe operator here used for what it keys. */
export const CHANNEL_SETS = { Location: 'Location', Rotation: 'Rotation', Scale: 'Scaling', LocRotScale: 'LocRotScale' };

export const inPose = (doc) => doc.mode === 'POSE' && activeObject(doc)?.type === 'ARMATURE';
/** The bones meant in pose mode: those selected, or all of them while none is. */
export function pickedBones(obj) {
  const picked = obj.data.bones.map((b, i) => (b.sel ? i : -1)).filter((i) => i >= 0);
  return picked.length ? picked : obj.data.bones.map((_, i) => i);
}

const three = (name) => [0, 1, 2].map((k) => `${name}.${k}`);
const custom = (holder, prefix) => Object.entries(holder.customProps ?? {}).flatMap(([k, v]) => (k.includes('.') ? [] : typeof v === 'number' || typeof v === 'boolean' ? [`${prefix}customProps.${k}`] : Array.isArray(v) && v.every((x) => typeof x === 'number') ? v.map((_, i) => `${prefix}customProps.${k}.${i}`) : []));

/** Where an object stands to its parent, as it is seen: [location, rotation in degrees, scale]. */
export function visualObject(doc, obj) {
  let m = worldMatrix(doc, obj);
  const parent = obj.parent ? getObject(doc, obj.parent) : null;
  if (parent) { const base = parentMatrix(doc, obj, parent); if (obj.parentInverse) base.multiply(new Matrix4().fromArray(obj.parentInverse)); m = base.invert().multiply(m); }
  return takenApart(m, (q) => rotationFromQuat(q, obj.rotationMode === 'QUATERNION' ? 'XYZ' : obj.rotationMode));
}
/**
 * What keying an object as it is seen writes: where it is in the world, with a parent or without. What stays parented is moved by its parent once more.
 * A parent that stretches unevenly leaves slanted axes; the turn is read from them as they are.
 */
export function visualWorld(doc, obj) {
  const m = worldMatrix(doc, obj);
  const turn = new Matrix4().copy(m).setPosition(0, 0, 0);
  const size = new Vector3().setFromMatrixScale(m);
  turn.scale(new Vector3(...size.toArray().map((x) => 1 / (x || 1))));
  const e = new Euler().setFromRotationMatrix(turn, eulerOrder(obj.rotationMode === 'QUATERNION' ? 'XYZ' : obj.rotationMode));
  const q = new Quaternion().setFromRotationMatrix(turn).normalize();
  return { location: new Vector3().setFromMatrixPosition(m).toArray(), rotation: [e.x / DEG, e.y / DEG, e.z / DEG], scale: size.toArray(), quaternion: [q.w, q.x, q.y, q.z], axisAngle: axisAngle(q) };
}
function axisAngle(q) {
  const s = Math.hypot(q.x, q.y, q.z);
  return s < 1e-9 ? [0, 0, 1, 0] : [(2 * Math.atan2(s, q.w)) / DEG, q.x / s, q.y / s, q.z / s];
}
export function takenApart(m, turn) {
  const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
  m.decompose(p, q, s);
  return { location: p.toArray(), rotation: turn(q), scale: s.toArray(), quaternion: [q.w, q.x, q.y, q.z], axisAngle: axisAngle(q) };
}
export const boneTurn = (q) => { const e = new Euler().setFromQuaternion(q); return [e.x / DEG, e.y / DEG, e.z / DEG]; };
/** A bone's pose as it is seen, with what its constraints and inverse kinematics do to it. */
export function visualBone(arm, i, poses) {
  const mode = arm.bones[i].rotationMode;
  return takenApart(boneLocalMatrix(arm, i, poses), (q) => (!mode || mode === 'QUATERNION' || mode === 'AXIS_ANGLE' ? boneTurn(q) : rotationFromQuat(q, mode)));
}
/** The property a holder's rotation is in: 'rotation', 'quaternion' or 'axisAngle'. */
export const turnKey = (mode) => ({ QUATERNION: 'quaternion', AXIS_ANGLE: 'axisAngle' }[mode] ?? 'rotation');
export const NO_TURN = { quaternion: [1, 0, 0, 0], axisAngle: [0, 0, 1, 0] };

function pathsOfPart(part, holder, prefix) {
  if (part === 'LOCATION') return holder.connected ? [] : three(`${prefix}location`);
  if (part === 'ROTATION') return Array.isArray(holder[turnKey(holder.rotationMode)]) && turnKey(holder.rotationMode) !== 'rotation' ? [0, 1, 2, 3].map((k) => `${prefix}${turnKey(holder.rotationMode)}.${k}`) : three(`${prefix}rotation`);
  if (part === 'SCALE') return three(`${prefix}scale`);
  return [];
}
/** What a built-in set keys now: [{ target, path, value? }]; `value` is there for what is seen rather than set. */
export function builtinPaths(doc, name) {
  const set = KEYING_SETS[name];
  if (!set) return [];
  const out = [];
  const had = (target, test) => { for (const path of Object.keys(target?.anim?.fcurves ?? {})) if (test(path)) out.push({ target, path }); };
  if (inPose(doc)) {
    const obj = activeObject(doc);
    const { bones } = obj.data;
    if (set.objects) return out;
    const seen = set.visual ? evaluatedArmature(doc, obj) : null;
    for (const i of set.all ? bones.map((_, n) => n) : pickedBones(obj)) {
      const prefix = `bones.${i}.pose.`;
      if (set.parts[0] === 'AVAILABLE') { had(obj.data, (path) => path.startsWith(prefix)); had(obj, (path) => path.startsWith(`data.${prefix}`)); continue; }
      const { pose, rotationMode } = bones[i];
      const turn = turnKey(rotationMode);
      if (NO_TURN[turn]) pose[turn] ??= [...NO_TURN[turn]];
      if (set.parts.includes('BENDY')) for (const [k, v] of Object.entries(BBONE_POSE)) pose[k] ??= structuredClone(v);
      const visual = seen ? visualBone(seen, i) : null;
      for (const part of set.parts) {
        const paths = part === 'CUSTOM' ? custom(bones[i], `bones.${i}.`) : part === 'BENDY' ? Object.entries(BBONE_POSE).flatMap(([k, v]) => (Array.isArray(v) ? v.map((_, n) => `${prefix}${k}.${n}`) : [`${prefix}${k}`])) : pathsOfPart(part, { ...pose, rotationMode, connected: bones[i].connected }, prefix);
        for (const path of paths) {
          const own = path.slice(prefix.length).split('.');
          // What is locked is not keyed.
          const four = own[0] === 'quaternion' || own[0] === 'axisAngle';
          if (four ? (own[1] === '0' ? bones[i].lockRotationW : bones[i].lockRotation?.[Number(own[1]) - 1]) : bones[i][`lock${own[0][0].toUpperCase()}${own[0].slice(1)}`]?.[Number(own[1])]) continue;
          out.push({ target: obj.data, path, ...(visual && visual[own[0]] ? { value: visual[own[0]][Number(own[1])] } : {}) });
        }
      }
    }
    return out;
  }
  if (set.bones) return out;
  for (const obj of selectedObjects(doc)) {
    if (set.parts[0] === 'AVAILABLE') { had(obj, () => true); continue; }
    const visual = set.visual ? visualWorld(doc, obj) : null;
    for (const part of set.parts) {
      if (part.startsWith('DELTA')) {
        const key = { DELTA_LOCATION: 'deltaLocation', DELTA_ROTATION: 'deltaRotation', DELTA_SCALE: 'deltaScale' }[part];
        obj[key] ??= part === 'DELTA_SCALE' ? [1, 1, 1] : [0, 0, 0];
        for (const path of three(key)) out.push({ target: obj, path });
      } else for (const path of part === 'CUSTOM' ? custom(obj, '') : pathsOfPart(part, obj, '')) { const [k, n] = path.split('.'); out.push({ target: obj, path, ...(visual?.[k] ? { value: visual[k][Number(n)] } : {}) }); }
    }
  }
  return out;
}

const isNumber = (v) => typeof v === 'number' || typeof v === 'boolean';
/** The single numbers a property is: a list gives each of them, or the one at `index`. */
export function partsOf(target, path, index = -1) {
  const v = getPath(target, path);
  if (isNumber(v)) return [path];
  if (!Array.isArray(v)) return [];
  return (index >= 0 ? [index] : v.map((_, i) => i)).filter((i) => isNumber(v[i])).map((i) => `${path}.${i}`);
}
/** 'location.1' is one of a list: ['location', 1]; a property alone gives [path, -1]. */
export function splitPath(target, path) {
  const at = path.lastIndexOf('.');
  if (at > 0 && /^\d+$/.test(path.slice(at + 1))) { const list = getPath(target, path.slice(0, at)); if (Array.isArray(list) && list.every(isNumber)) return [path.slice(0, at), Number(path.slice(at + 1))]; }
  return [path, -1];
}
/** The property and, when asked, its neighbours in the same list. */
export const withSiblings = (target, path, all) => { const [stem, index] = splitPath(target, path); return index < 0 ? partsOf(target, path) : all ? partsOf(target, stem) : [path]; };

export const ownSet = (doc, id = doc.activeKeyingSet) => doc.keyingSets?.find((s) => s.id === id || s.idName === id || s.name === id) ?? null;
export function setPaths(doc, set) {
  const out = [];
  for (const p of set.paths) {
    const target = p.ref ? targetOf(doc, p.ref) : null;
    if (!target || !p.path) continue;
    const group = p.group === 'NONE' ? undefined : p.group === 'KEYINGSET' ? set.name : p.groupName || undefined;
    for (const path of partsOf(target, p.path, p.whole === false ? p.index ?? 0 : -1)) out.push({ target, path, group });
  }
  return out;
}

/** Puts a key on a property at the current frame, in the action that is being worked on. False when there can be none. */
export function keyProperty(doc, target, path, { value, interp = 'BEZIER', type = 'KEYFRAME', group, needed = false, frame = doc.frame } = {}) {
  const now = value ?? getPath(target, path);
  if (!isNumber(now)) return false;
  if (target.anim && curveLocked(target, path)) return false;
  target.anim ??= { fcurves: {}, nla: [] };
  const { anim } = target;
  if (anim.samples?.[path]) return false;
  const v = keyedValue(target, path, Number(now), frame);
  if (v === null) return false;
  const at = actionFrame(anim, frame);
  const keys = anim.fcurves[path];
  // Only when the curve does not say it already.
  if (needed && keys?.length && Math.abs(evalFCurve(anim, path, at) - v) < 1e-5 && (keys.length > 1 || keys[0].f === at || Math.abs(keys[0].v - v) < 1e-5)) return false;
  const fresh = !keys;
  const k = insertKey(target, path, at, v, typeof now === 'boolean' ? 'CONSTANT' : interp).find((x) => Math.abs(x.f - at) < 1e-6);
  if (k) { if (type === 'KEYFRAME') delete k.type; else k.type = type; }
  if (fresh && group !== undefined) curveMeta(anim, path).group = group;
  return true;
}

/** What a set by name, id or '' (the active one) keys: [{ target, path, value, group, needed }]. */
export function pathsOfSet(doc, name) {
  const id = name || doc.activeKeyingSet;
  const own = id ? ownSet(doc, id) : null;
  if (own) return setPaths(doc, own).map((x) => ({ ...x, needed: Boolean(own.needed), ...(own.visual ? seenValue(doc, x) : {}) }));
  return KEYING_SETS[id] ? builtinPaths(doc, id) : [];
}
function seenValue(doc, { target, path }) {
  const [k, n] = path.split('.');
  if (doc.objects.includes(target) && ['location', 'rotation', 'scale', 'quaternion'].includes(k)) return { value: visualWorld(doc, target)[k][Number(n)] };
  const m = /^bones\.(\d+)\.pose\.(location|rotation|quaternion|axisAngle|scale)\.(\d)$/.exec(path);
  const obj = m && doc.objects.find((o) => o.data === target);
  return obj ? { value: visualBone(evaluatedArmature(doc, obj), Number(m[1]))[m[2]][Number(m[3])] } : {};
}
export function keySet(doc, name, more = {}) { let n = 0; for (const { target, path, ...rest } of pathsOfSet(doc, name)) if (keyProperty(doc, target, path, { ...more, ...rest, needed: rest.needed || more.needed })) n++; return n; }
/** Takes the keys of a list of properties away at the current frame. */
export function unkey(doc, list, frame = doc.frame) {
  let n = 0;
  for (const { target, path } of list) if (target.anim && !curveLocked(target, path) && deleteKey(target, path, nearKey(target, path, actionFrame(target.anim, frame)))) n++;
  return n;
}
const nearKey = (target, path, f) => target.anim.fcurves?.[path]?.find((k) => Math.abs(k.f - f) < 1e-3)?.f ?? f;
export const isKeyed = (doc, target, path) => Boolean(target?.anim && target.anim.fcurves?.[path]?.some((k) => Math.abs(k.f - actionFrame(target.anim, doc.frame)) < 1e-3));

export function newSet(doc, name = 'Keying Set') {
  doc.keyingSets ??= [];
  let n = doc.keyingSets.length;
  while (doc.keyingSets.some((s) => s.id === `ks_${n}`)) n++;
  const set = { id: `ks_${n}`, name: uniqueName(doc.keyingSets.map((s) => s.name), name), idName: uniqueName(doc.keyingSets.map((s) => s.idName), name.replace(/[^\w.]/g, '')), description: '', paths: [], active: -1 };
  doc.keyingSets.push(set);
  doc.activeKeyingSet = set.id;
  return set;
}
/** Adds a property to a set, once. */
export function addToSet(doc, set, target, path, whole) {
  const ref = refOf(doc, target);
  const [stem, index] = splitPath(target, path);
  const entry = { ref, path: stem, index: Math.max(0, index), whole: whole || index < 0, group: 'KEYINGSET', groupName: '' };
  if (set.paths.some((p) => p.ref === ref && p.path === stem && (p.whole !== false || (!entry.whole && p.index === entry.index)))) return false;
  if (entry.whole) set.paths = set.paths.filter((p) => !(p.ref === ref && p.path === stem));
  set.paths.push(entry);
  set.active = set.paths.length - 1;
  return true;
}

// ─────────────── the same properties by the names scripts use
const SNAKE = { rotation: 'rotation_euler', quaternion: 'rotation_quaternion', axisAngle: 'rotation_axis_angle', deltaLocation: 'delta_location', deltaRotation: 'delta_rotation_euler', deltaScale: 'delta_scale', hide: 'hide_viewport' };
const snake = (s) => SNAKE[s] ?? s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** A path as a script writes it: 'bones.0.pose.location' is pose.bones["Arm"].location, 'customProps.x' is ["x"]. */
export function scriptPath(target, path) {
  const parts = path.split('.');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === 'bones' && parts[i + 2] === 'pose') { out.push(`pose.bones[${JSON.stringify((target.bones ?? target.data?.bones)?.[Number(parts[i + 1])]?.name ?? '')}]`); i += 2; } else if (parts[i] === 'customProps') { const key = `[${JSON.stringify(parts[++i])}]`; if (out.length) out[out.length - 1] += key; else out.push(key); } else if (/^\d+$/.test(parts[i]) && out.length) out[out.length - 1] += `[${parts[i]}]`; else out.push(snake(parts[i]));
  }
  return out.join('.');
}
/** The other way round: what a script's path means on a target, as { ref, path } (the pose of an armature's bones is in its data). */
export function pathFromScript(doc, target, text) {
  let path = text;
  let on = target;
  const bones = target?.data?.bones ?? target?.bones;
  const bone = /^pose\.bones\[(["'])(.*?)\1\]\.?(.*)$/.exec(text);
  if (bone && bones) { if (target.data) on = target.data; path = `bones.${Math.max(0, bones.findIndex((b) => b.name === bone[2]))}${bone[3].startsWith('[') ? bone[3] : `.pose.${bone[3]}`}`; }
  path = path.replace(/\[(["'])(.*?)\1\]/g, '.customProps.$2').replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '');
  const names = new Map(Object.entries(SNAKE).map(([ours, theirs]) => [theirs, ours]));
  path = path.split('.').map((part, i, all) => (all[i - 1] === 'customProps' ? part : names.get(part) ?? part.replace(/_([a-z])/g, (_, c) => c.toUpperCase()))).join('.');
  return { ref: on ? refOf(doc, on) : null, path };
}
/** A keying set as a script that makes it again. */
export function keyingSetScript(doc, set) {
  const names = new Map();
  const bool = (v) => (v ? 'True' : 'False');
  const owner = (p) => {
    const target = targetOf(doc, p.ref);
    const bones = p.ref.startsWith('data:') && p.path.startsWith('bones.');
    const [list, name] = p.ref === 'scene' ? ['scenes', doc.scenes?.find((s) => s.id === doc.activeScene)?.name ?? 'Scene'] : p.ref === 'world' ? ['worlds', 'World'] : p.ref.startsWith('mat:') ? ['materials', target?.name] : ['objects', (bones || !p.ref.startsWith('data:') ? null : `${getObject(doc, p.ref.slice(5))?.name}`) ?? getObject(doc, p.ref.slice(p.ref.indexOf(':') + 1))?.name];
    return `bpy.data.${list}[${JSON.stringify(name ?? '')}]${p.ref.startsWith('data:') && !bones ? '.data' : ''}`;
  };
  const used = set.paths.filter((p) => p.ref && p.path && targetOf(doc, p.ref));
  for (const p of used) { const at = owner(p); if (!names.has(at)) names.set(at, `id_${names.size}`); }
  const lines = [`# Keying set: ${set.name}`, 'import bpy', '', 'scene = bpy.context.scene', `ks = scene.keying_sets.new(idname=${JSON.stringify(set.idName)}, name=${JSON.stringify(set.name)})`, `ks.bl_description = ${JSON.stringify(set.description ?? '')}`, `ks.use_insertkey_needed = ${bool(set.needed)}`, `ks.use_insertkey_visual = ${bool(set.visual)}`, ''];
  for (const [at, name] of names) lines.push(`${name} = ${at}`);
  lines.push('');
  for (const p of used) {
    const target = targetOf(doc, p.ref);
    lines.push(`ks.paths.add(${names.get(owner(p))}, ${JSON.stringify(scriptPath(target, p.path))}, index=${p.whole === false ? p.index : -1}${p.group === 'KEYINGSET' ? '' : `, group_method='${p.group}'`}${p.group === 'NAMED' ? `, group_name=${JSON.stringify(p.groupName ?? '')}` : ''})`);
  }
  return `${lines.join('\n')}\n`;
}
