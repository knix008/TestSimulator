// Pose Mode: what its operators do to the poses, on the document's data. The operators themselves are in poseops.js. Checked against Blender 4.5 in
// test/unit/rigging.test.js.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { iksOf } from './ikchain.js';
import { boneLocalMatrix, bonePoseMatrices, restBoneMatrix } from './armature.js';
import { evalFCurve, setPath, getPath, insertKey } from './anim.js';
import { BBONE_POSE } from './bbone.js';
import { boneQuat, clonePose, restTurn, rotationKey, setBasis, setBoneQuat, turnAs, turnOf } from './bonepose.js';
import { boneLength, boneVisible, flipSide, mirrorPose, restPose, selectedBones, settleRolls, shownBones } from './bonekit.js';
import { evaluatedArmature, setFrame } from './doc.js';
import { actionFrame } from './nla.js';

const DEG = Math.PI / 180;
const lerp = (a, b, t) => a + (b - a) * t;
export const picked = (arm) => selectedBones(arm, 'POSE');

// ─────────────── back to rest

/** Puts parts of a pose back to rest, except what is locked. `parts`: 'location', 'rotation', 'scale'. */
export function clearPose(bone, parts) {
  const { pose } = bone;
  const kept = (value, locks, now) => value.map((v, k) => (locks?.[k] ? now[k] : v));
  if (parts.includes('location')) pose.location = kept([0, 0, 0], bone.lockLocation, pose.location);
  if (parts.includes('scale')) pose.scale = kept([1, 1, 1], bone.lockScale, pose.scale);
  if (parts.includes('rotation')) {
    const key = rotationKey(bone);
    const now = pose[key] ?? restTurn(key);
    if (key === 'rotation') pose.rotation = kept([0, 0, 0], bone.lockRotation, now);
    else {
      const locks = [bone.lockRotations4d && bone.lockRotationW, ...(bone.lockRotation ?? [])];
      const rest = key === 'quaternion' ? [1, 0, 0, 0] : [0, 0, 0, 0];
      pose[key] = kept(rest, locks, now);
      // An axis has to point somewhere.
      if (key === 'axisAngle' && !pose[key].slice(1).some(Boolean)) pose[key][2] = 1;
    }
    for (const k of ['bboneRollIn', 'bboneRollOut', 'bboneCurveInX', 'bboneCurveInZ', 'bboneCurveOutX', 'bboneCurveOutZ']) if (k in pose) pose[k] = 0;
  }
  if (parts.includes('scale')) for (const k of ['bboneEaseIn', 'bboneEaseOut', 'bboneScaleIn', 'bboneScaleOut']) if (k in pose) pose[k] = structuredClone(BBONE_POSE[k]);
}
/** What a pose is where nothing is set, in a bone's own mode. */
export function neutralPose(bone) {
  const out = restPose();
  const key = rotationKey(bone);
  if (key !== 'rotation') out[key] = restTurn(key);
  for (const [k, v] of Object.entries(BBONE_POSE)) if (k in bone.pose) out[k] = structuredClone(v);
  return out;
}
/** Takes away what was posed by hand: what has keys goes back to them, and the rest to rest. */
export function clearUserTransforms(doc, arm, list) {
  for (const i of list) arm.bones[i].pose = neutralPose(arm.bones[i]);
  const others = new Map(arm.bones.flatMap((b, i) => (list.includes(i) ? [] : [[b, clonePose(b.pose)]])));
  setFrame(doc, doc.frame);
  for (const [b, pose] of others) b.pose = pose;
  return list.length;
}

// ─────────────── rotation modes

/** Turns a pose's rotation over to another way of saying it. */
export function setRotationMode(bone, mode) {
  const [was, now] = [rotationKey(bone), rotationKey({ rotationMode: mode })];
  // From one order of angles to another the angles stay, and so do the curves they have.
  if (was === 'rotation' && now === 'rotation') { bone.rotationMode = mode; return; }
  const q = boneQuat(bone);
  const like = bone.pose[now];
  bone.rotationMode = mode;
  if (now === 'rotation') bone.pose.rotation = turnAs(q, mode); else setBoneQuat(bone, q, like && mode === 'QUATERNION' ? null : like);
}
/** The same turns, said with the opposite quaternions. */
export function flipQuaternions(arm, list) {
  let n = 0;
  for (const i of list) { const b = arm.bones[i]; if (b.rotationMode !== 'QUATERNION') continue; b.pose.quaternion = (b.pose.quaternion ?? [1, 0, 0, 0]).map((v) => -v || 0); n++; }
  return n;
}

// ─────────────── copies

let clipboard = null;
/** The poses of chosen bones, by name. */
export const takePose = (arm, list) => Object.fromEntries(list.map((i) => { const b = arm.bones[i]; return [b.name, { mode: b.rotationMode ?? null, pose: clonePose(b.pose), ...(b.customProps ? { customProps: structuredClone(b.customProps) } : {}) }]; }));
export function copyPose(arm) { const list = picked(arm); if (!list.length) return 0; clipboard = takePose(arm, list); return list.length; }
export const hasPose = () => Boolean(clipboard);
/** Puts a pose on a bone, said in that bone's own rotation mode. */
export function givePose(bone, { mode, pose, customProps }) {
  const was = bone.pose;
  const same = (mode ?? null) === (bone.rotationMode ?? null);
  bone.pose = { ...was, ...clonePose(pose) };
  for (const key of ['rotation', 'quaternion', 'axisAngle']) if (key in was) bone.pose[key] = was[key]; else if (key !== 'rotation' && !same) delete bone.pose[key];
  const key = rotationKey(bone);
  if (same) bone.pose[key] = [...(pose[key] ?? restTurn(key))]; else setBoneQuat(bone, turnOf(pose, mode), key === 'rotation' ? null : was[key]);
  if (customProps) for (const [k, v] of Object.entries(customProps)) if (bone.customProps && k in bone.customProps) bone.customProps[k] = structuredClone(v);
}
export function pastePose(arm, { flipped = false, onlySelected = false, from = clipboard } = {}) {
  if (!from) return 0;
  const on = new Set(picked(arm));
  let n = 0;
  for (const [name, held] of Object.entries(from)) {
    const i = arm.bones.findIndex((b) => b.name === (flipped ? flipSide(name) : name));
    if (i < 0 || (onlySelected && on.size && !on.has(i))) continue;
    givePose(arm.bones[i], flipped ? { ...held, pose: mirrorPose(held.pose) } : held);
    n++;
  }
  return n;
}

// ─────────────── rest and what is seen

/** The pose, as it is seen, becomes the rest pose: of all bones or of chosen ones, whose children follow them. */
export function applyAsRest(doc, obj, only = null) {
  const arm = obj.data;
  settleRolls(arm);
  const on = only ? new Set(only) : null;
  // Of chosen bones only their own poses count, as if the others stood at rest.
  const made = bonePoseMatrices(on ? { ...arm, posePosition: undefined, bones: arm.bones.map((b, i) => (on.has(i) ? b : { ...b, pose: neutralPose(b) })) } : evaluatedArmature(doc, obj));
  const lengths = arm.bones.map(boneLength);
  arm.bones.forEach((b, i) => {
    const m = made[i];
    const head = new Vector3().setFromMatrixPosition(m).toArray();
    const tail = new Vector3(0, lengths[i], 0).applyMatrix4(m).toArray();
    Object.assign(b, { head, tail });
    // How far the frame has turned about the bone, also where its axes lean.
    const back = restBoneMatrix({ ...b, roll: 0, useRoll: true }).setPosition(0, 0, 0).transpose();
    const [x, z] = [0, 2].map((k) => new Vector3().setFromMatrixColumn(m, k).normalize().applyMatrix4(back));
    const [sines, cosines] = [z.x - x.z, x.x + z.z];
    // Both say the same of axes that stand square; each is used where it divides by the larger number.
    const roll = (2 * (z.z < 0 ? Math.atan2(2 - cosines, sines) : Math.atan2(sines, 2 + cosines))) / DEG;
    b.roll = roll - 360 * Math.round(roll / 360);
    if (on && !on.has(i)) {
      // What its parent grew by is gone from its frame, so its own move has to say it.
      const loc = new Vector3(...b.pose.location).applyMatrix4(m.clone().setPosition(0, 0, 0)).applyMatrix4(restBoneMatrix(b).setPosition(0, 0, 0).transpose());
      if (!(b.connected && b.parent != null)) b.pose.location = loc.toArray();
      return;
    }
    if (b.bbone) {
      const { bbone, pose } = b;
      for (const [k, name] of [['bboneRollIn', 'rollIn'], ['bboneRollOut', 'rollOut'], ['bboneCurveInX', 'curveInX'], ['bboneCurveInZ', 'curveInZ'], ['bboneCurveOutX', 'curveOutX'], ['bboneCurveOutZ', 'curveOutZ'], ['bboneEaseIn', 'easeIn'], ['bboneEaseOut', 'easeOut']]) bbone[name] = (bbone[name] ?? (name.startsWith('ease') ? 1 : 0)) + (pose[k] ?? 0);
      for (const [k, name] of [['bboneScaleIn', 'scaleIn'], ['bboneScaleOut', 'scaleOut']]) bbone[name] = (bbone[name] ?? [1, 1, 1]).map((v, n) => v * (pose[k]?.[n] ?? 1));
    }
    b.pose = b.bbone ? neutralPose(b) : { ...b.pose, ...neutralPose({ ...b, pose: {} }) };
  });
  // Connected bones keep to their parents' tails.
  for (const b of arm.bones) if (b.connected && b.parent != null && !on) b.head = [...arm.bones[b.parent].tail];
  return arm.bones.length;
}
/** What constraints and inverse kinematics make of the chosen bones is written into their poses. */
export function applyVisual(doc, obj, list) {
  const arm = obj.data;
  const seen = evaluatedArmature(doc, obj);
  const poses = bonePoseMatrices(seen);
  const local = list.map((i) => boneLocalMatrix(seen, i, poses));
  list.forEach((i, n) => { const b = arm.bones[i]; setBasis(b, local[n], b.pose[rotationKey(b)]); });
  return list.length;
}

// ─────────────── between poses in time

export const SLIDE_CHANNELS = ['ALL', 'LOC', 'ROT', 'SIZE', 'BBONE', 'CUSTOM'];
const BENDY = Object.keys(BBONE_POSE);
/** Where the curves of a bone are: on the armature's data, or on its object. */
export function boneCurves(obj, i) {
  const out = [];
  for (const [target, prefix] of [[obj.data, `bones.${i}.`], [obj, `data.bones.${i}.`]]) for (const path of Object.keys(target.anim?.fcurves ?? {})) if (path.startsWith(prefix) && target.anim.fcurves[path].length) out.push({ target, path, own: path.slice(prefix.length) });
  return out;
}
/** The frames with keys next to the current one, of the bones given: [before, after]. */
export function keysAround(doc, obj, list) {
  const frames = new Set();
  for (const i of list) for (const c of boneCurves(obj, i)) for (const k of c.target.anim.fcurves[c.path]) frames.add(k.f + (doc.frame - actionFrame(c.target.anim, doc.frame)));
  const all = [...frames].sort((a, b) => a - b);
  return [all.findLast((f) => f < doc.frame - 1e-6) ?? all[0] ?? doc.frame, all.find((f) => f > doc.frame + 1e-6) ?? all.at(-1) ?? doc.frame];
}

/**
 * Moves the poses of bones by how they are keyed before and after now. `kind`: BREAKDOWN (between the two), PUSH (away from what lies between them),
 * RELAX (towards it), NEIGHBOR (from the one, over the pose as keyed, to the other) or REST. `base` is the pose it starts from, per bone.
 */
export function slidePose(doc, obj, list, kind, { factor = 0.5, prev = 0, next = 0, channels = 'ALL', axis = 'FREE', base = null } = {}) {
  const arm = obj.data;
  let [from, to] = prev === 0 && next === 0 ? keysAround(doc, obj, list) : [prev, next];
  if (from === to) { from -= 1; to += 1; }
  const share = (doc.frame - from) / (to - from);
  let n = 0;
  const wants = (part) => channels === 'ALL' || channels === part;
  const free = (k) => axis === 'FREE' || 'XYZ'[k] === axis;
  const one = (cur, rest, at) => {
    if (kind === 'REST') return lerp(cur, rest, factor);
    const [a, b] = [at(from), at(to)];
    if (kind === 'BREAKDOWN') return lerp(a, b, factor);
    if (kind === 'NEIGHBOR') { const here = at(doc.frame); return factor < 0.5 ? lerp(a, here, factor * 2) : lerp(here, b, factor * 2 - 1); }
    const between = lerp(a, b, share);
    return kind === 'PUSH' ? cur + (cur - between) * factor : lerp(cur, between, factor);
  };
  for (const i of list) {
    const bone = arm.bones[i];
    const start = base?.get(i) ?? clonePose(bone.pose);
    const curves = new Map(boneCurves(obj, i).map((c) => [c.own, c]));
    const value = (own, fallback) => { const c = curves.get(own); return (f) => (c ? evalFCurve(c.target.anim, c.path, f + (actionFrame(c.target.anim, doc.frame) - doc.frame)) : fallback); };
    const has = (stem) => kind === 'REST' || [...curves.keys()].some((k) => k === stem || k.startsWith(`${stem}.`));
    const list3 = (name, rest) => {
      if (!has(`pose.${name}`)) return;
      const now = start[name] ?? rest;
      bone.pose[name] = now.map((v, k) => (free(k) && (kind === 'REST' || curves.has(`pose.${name}.${k}`)) ? one(v, rest[k], value(`pose.${name}.${k}`, v)) : v));
      n++;
    };
    if (wants('LOC')) list3('location', [0, 0, 0]);
    if (wants('SIZE')) list3('scale', [1, 1, 1]);
    if (wants('ROT')) {
      const key = rotationKey(bone);
      if (key === 'rotation') list3('rotation', [0, 0, 0]);
      else if (has(`pose.${key}`)) {
        const now = start[key] ?? restTurn(key);
        const at = (f) => turnOf({ [key]: now.map((v, k) => value(`pose.${key}.${k}`, v)(f)) }, bone.rotationMode);
        const cur = turnOf({ [key]: now }, bone.rotationMode);
        // Turns said as an axis and an angle stay as they are: there is no way between two of them.
        if (key === 'quaternion' && kind === 'REST') { bone.pose[key] = now.map((v, k) => lerp(v, k ? 0 : 1, factor)); n++; } else if (key === 'quaternion') {
          let q;
          if (kind === 'BREAKDOWN') q = at(from).slerp(at(to), factor);
          else if (kind === 'NEIGHBOR') q = factor < 0.5 ? at(from).slerp(cur, factor * 2) : cur.clone().slerp(at(to), factor * 2 - 1);
          else { const between = at(from).slerp(at(to), share); q = kind === 'RELAX' ? cur.clone().slerp(between, factor) : away(cur, between, factor); }
          bone.pose[key] = turnAs(q, bone.rotationMode, now);
          n++;
        }
      }
    }
    if (wants('BBONE') && kind !== 'REST') for (const name of BENDY) {
      const rest = BBONE_POSE[name];
      if (!(name in bone.pose) || !has(`pose.${name}`)) continue;
      if (Array.isArray(rest)) list3(name, rest); else { bone.pose[name] = one(start[name] ?? rest, rest, value(`pose.${name}`, start[name] ?? rest)); n++; }
    }
    if (wants('CUSTOM') && kind !== 'REST') for (const [own] of curves) if (own.startsWith('customProps.')) { const now = getPath(bone, own); if (typeof now === 'number') { setPath(bone, own, one(now, now, value(own, now))); n++; } }
  }
  return n;
}
/** A turn as much further from another as `t` of the way between them. */
function away(q, from, t) { const by = from.clone().invert().multiply(q); if (by.w < 0) by.set(-by.x, -by.y, -by.z, -by.w); return q.clone().multiply(new Quaternion().slerp(by, t)); }

export const PROPAGATE_MODES = ['NEXT_KEY', 'LAST_KEY', 'BEFORE_FRAME', 'BEFORE_END', 'SELECTED_KEYS', 'SELECTED_MARKERS'];
/** Copies what bones are keyed to now onto later keys. */
export function propagatePose(doc, obj, list, mode, endFrame) {
  let n = 0;
  for (const i of list) for (const { target, path } of boneCurves(obj, i)) {
    const { anim } = target;
    const keys = anim.fcurves[path];
    const now = actionFrame(anim, doc.frame);
    const value = evalFCurve(anim, path, now);
    const put = (k) => { const by = value - k.v; k.v = value; for (const h of ['hl', 'hr']) if (Array.isArray(k[h])) k[h][1] += by; n++; };
    if (mode === 'SELECTED_MARKERS') {
      for (const m of doc.markers ?? []) if ((m.sel ?? m.selected) && m.frame > doc.frame) { insertKey(target, path, actionFrame(anim, m.frame), value, 'BEZIER'); n++; }
      continue;
    }
    if (mode === 'SELECTED_KEYS') { keys.filter((k) => k.sel).forEach(put); continue; }
    const later = keys.filter((k) => k.f > now + 1e-6);
    if (mode === 'NEXT_KEY') later.slice(0, 1).forEach(put);
    else if (mode === 'LAST_KEY') later.slice(-1).forEach(put);
    else later.filter((k) => mode === 'BEFORE_END' || k.f <= endFrame + (now - doc.frame) + 1e-6).forEach(put);
  }
  return n;
}

// ─────────────── selecting

export const GROUP_TYPES = ['COLLECTION', 'COLOR', 'KEYINGSET', 'CHILDREN', 'CHILDREN_IMMEDIATE', 'PARENT', 'SIBILINGS'];
/** The bones that go with the active one, or with the selected ones. `keyed` gives the bones of the active keying set. */
export function groupOf(arm, type, active, keyed = null) {
  const shown = shownBones(arm, 'POSE', true);
  const a = arm.bones[active];
  if (!a) return [];
  const colour = (b) => { const c = b.poseColor?.palette && b.poseColor.palette !== 'DEFAULT' ? b.poseColor : b.color; return c?.palette === 'CUSTOM' ? JSON.stringify(c.custom) : c?.palette ?? 'DEFAULT'; };
  const under = (i) => { for (let p = arm.bones[i].parent, n = 0; p != null && n < arm.bones.length; p = arm.bones[p].parent, n++) if (p === active) return true; return false; };
  const test = {
    COLLECTION: (b) => Boolean(b.collections?.some((c) => a.collections?.includes(c))),
    COLOR: (b) => colour(b) === colour(a),
    KEYINGSET: (_, i) => Boolean(keyed?.has(i)),
    CHILDREN: (_, i) => under(i),
    CHILDREN_IMMEDIATE: (b) => b.parent === active,
    PARENT: (_, i) => i === a.parent,
    SIBILINGS: (b) => (b.parent ?? null) === (a.parent ?? null),
  }[type];
  return shown.filter((i) => test(arm.bones[i], i));
}
/** The bones a bone's constraints and inverse kinematics look at, in the same armature. */
export function targetsOf(arm, i, ids) {
  const b = arm.bones[i];
  const names = [];
  for (const c of [...(b.constraints ?? []), ...iksOf(b)]) for (const t of [c, ...(Array.isArray(c.targets) ? c.targets : [])]) {
    if (t.subtarget && (!t.target || ids.has(t.target))) names.push(t.subtarget);
    if (t.poleSubtarget && (!t.pole || ids.has(t.pole))) names.push(t.poleSubtarget);
  }
  return arm.bones.flatMap((x, k) => (names.includes(x.name) && boneVisible(arm, k, 'POSE') && !x.hideSelect ? [k] : []));
}
