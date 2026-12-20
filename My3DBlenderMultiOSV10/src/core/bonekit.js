// What everything that edits bones shares: their joints and what of them is selected, hidden or held by a collection; moving joints and setting
// poses from matrices; names of the other side; and keeping what points at a bone (curves, groups, constraints, children) right when bones come, go or
// change their name.
//
// In Edit Mode the two ends of a bone are selected on their own: `selHead` and `selTail`, and `sel` while both are. Where they are missing `sel` says it
// for both. In Pose Mode only `sel` counts. `data.active` is the active bone.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { iksOf } from './ikchain.js';
import { bonePoseMatrices, boneFrame, restBoneMatrix, rollFromAxes } from './armature.js';
import { BAG } from './animlink.js';
import { allStrips } from './nla.js';
import { basisOf, intoFrame, rotationKey, setBasis, setBoneQuat, boneQuat, turnAs } from './bonepose.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const boneLength = (b) => dist(b.head, b.tail);
/** Whether a bone's head is its parent's tail. */
export const isHeld = (bone) => Boolean(bone.connected) && bone.parent != null;
export const childrenOf = (arm, i) => arm.bones.flatMap((b, k) => (b.parent === i ? [k] : []));
export const isUnder = (arm, i, above) => { for (let p = arm.bones[i]?.parent, n = 0; p != null && n < arm.bones.length; p = arm.bones[p].parent, n++) if (p === above) return true; return false; };

// ─────────────── collections and what is shown

export const collectionsOf = (arm) => arm.collections ?? [];
export const collectionNamed = (arm, name) => collectionsOf(arm).find((c) => c.name === name) ?? null;
const seen = (arm, c) => { for (let at = c, n = 0; at && n < 1000; at = at.parent ? collectionNamed(arm, at.parent) : null, n++) if (at.visible === false) return false; return true; };
/** Whether a collection shows its bones: while any is solo, only those are. */
export function collectionShown(arm, c) { return collectionsOf(arm).some((x) => x.solo) ? Boolean(c.solo) : seen(arm, c); }
/** The names of the collections that show their bones, or null where there are none. */
export const shownCollections = (arm) => (arm.collections?.length ? new Set(arm.collections.filter((c) => collectionShown(arm, c)).map((c) => c.name)) : null);
/** A bone in no collection is always shown. */
const held = (bone, shown) => !shown || !bone.collections?.length || bone.collections.some((n) => shown.has(n));
export function boneVisible(arm, i, mode = 'POSE', shown = shownCollections(arm)) {
  const bone = arm.bones[i];
  return Boolean(bone) && !(mode === 'EDIT' ? bone.hideEdit : bone.hide) && held(bone, shown);
}
/** The bones seen in a mode, and of these those that can be selected. */
export function shownBones(arm, mode, pickable = false) {
  const shown = shownCollections(arm);
  return arm.bones.flatMap((b, i) => (boneVisible(arm, i, mode, shown) && !(pickable && b.hideSelect) ? [i] : []));
}

// ─────────────── what is selected

export const headOn = (b) => b.selHead ?? Boolean(b.sel);
export const tailOn = (b) => b.selTail ?? Boolean(b.sel);
/** Sets a whole bone, or one of its ends; `syncJoints` then makes connected bones agree. */
export function selectBone(bone, on, mode = 'POSE') {
  if (on) bone.sel = true; else delete bone.sel;
  if (mode === 'EDIT') { bone.selHead = on; bone.selTail = on; } else { delete bone.selHead; delete bone.selTail; }
}
/** A connected bone's head is as selected as its parent's tail, and a bone with both ends selected is selected. */
export function syncJoints(arm) {
  for (const b of arm.bones) {
    const [head, tail] = [isHeld(b) ? tailOn(arm.bones[b.parent]) : headOn(b), tailOn(b)];
    b.selHead = head; b.selTail = tail;
    if (head && tail) b.sel = true; else delete b.sel;
  }
}
export const clearSelection = (arm, mode) => { for (const b of arm.bones) selectBone(b, false, mode); };
/** The selected bones that are seen, in order. */
export function selectedBones(arm, mode) { const shown = shownCollections(arm); return arm.bones.flatMap((b, i) => (b.sel && boneVisible(arm, i, mode, shown) ? [i] : [])); }
export const activeBone = (arm, mode = null) => { const i = arm.active ?? -1; return arm.bones[i] && (!mode || boneVisible(arm, i, mode)) ? i : -1; };
/** Exactly these bones selected, or these as well. */
export function selectOnly(arm, mode, list, extend = false) {
  if (!extend) clearSelection(arm, mode);
  for (const i of list) selectBone(arm.bones[i], true, mode);
  if (mode === 'EDIT') {
    // Choosing a bone takes hold of the joint it shares with its parent.
    for (const i of list) { const b = arm.bones[i]; if (isHeld(b)) { const p = arm.bones[b.parent]; p.selTail = true; } }
    syncJoints(arm);
  }
}

/** The parts under a pointer or in a region: [{ key, index, part, point, from, to, selected, hidden }], in the armature's space. */
export function boneParts(arm, mode, posed = arm, { all = false } = {}) {
  const shown = shownCollections(arm);
  const poses = mode === 'POSE' ? bonePoseMatrices(posed) : null;
  const out = [];
  arm.bones.forEach((b, index) => {
    const hidden = !boneVisible(arm, index, mode, shown) || Boolean(b.hideSelect);
    if (hidden && !all) return;
    let [from, to] = [b.head, b.tail];
    if (poses) { const e = poses[index].elements; const l = boneLength(b); from = [e[12], e[13], e[14]]; to = [e[12] + e[4] * l, e[13] + e[5] * l, e[14] + e[6] * l]; }
    const point = [0, 1, 2].map((k) => (from[k] + to[k]) / 2);
    out.push({ key: `${index}:body`, index, part: 'body', point, from: [...from], to: [...to], selected: Boolean(b.sel), hidden });
    if (mode !== 'EDIT') return;
    if (!isHeld(b)) out.push({ key: `${index}:head`, index, part: 'head', point: [...b.head], from: [...from], to: [...to], selected: headOn(b), hidden });
    out.push({ key: `${index}:tail`, index, part: 'tail', point: [...b.tail], from: [...from], to: [...to], selected: tailOn(b), hidden });
  });
  return out;
}

/** Selects parts by their keys: SET, ADD, SUB, XOR (each the other way) or AND (what was and is named). */
export function setBoneParts(arm, mode, keys, how = 'SET') {
  const list = keys.map((k) => { const [i, part = 'body'] = String(k).split(':'); return [Number(i), part]; }).filter(([i]) => arm.bones[i]);
  if (mode !== 'EDIT') {
    const named = new Set(list.map(([i]) => i));
    arm.bones.forEach((b, i) => {
      const on = named.has(i);
      const now = how === 'SET' ? on : how === 'ADD' ? b.sel || on : how === 'SUB' ? b.sel && !on : how === 'XOR' ? Boolean(b.sel) !== on : b.sel && on;
      selectBone(b, Boolean(now), mode);
    });
  } else {
    syncJoints(arm);
    const joint = (i, end) => (end === 'head' && isHeld(arm.bones[i]) ? `${arm.bones[i].parent}:tail` : `${i}:${end}`);
    const named = new Set();
    for (const [i, part] of list) if (part === 'body') { named.add(joint(i, 'head')); named.add(joint(i, 'tail')); } else named.add(joint(i, part));
    // Turning whole bones over: those that were on go off, so that a run of them is not half left.
    const off = how === 'XOR' ? new Set(list.filter(([i, part]) => (part === 'body' ? arm.bones[i].sel : arm.bones[i][part === 'head' ? 'selHead' : 'selTail'])).flatMap(([i, part]) => (part === 'body' ? [joint(i, 'head'), joint(i, 'tail')] : [joint(i, part)]))) : null;
    const next = (key, was) => { const on = named.has(key); return how === 'SET' ? on : how === 'ADD' ? was || on : how === 'SUB' ? was && !on : how === 'XOR' ? (on ? !off.has(key) : was) : was && on; };
    const state = arm.bones.map((b, i) => [next(joint(i, 'head'), b.selHead), next(`${i}:tail`, b.selTail)]);
    arm.bones.forEach((b, i) => { [b.selHead, b.selTail] = state[i]; });
    syncJoints(arm);
  }
  if (how !== 'SUB' && list.length && !(arm.bones[arm.active ?? -1]?.sel)) { const hit = list.findLast(([i]) => arm.bones[i].sel) ?? list.at(-1); arm.active = hit[0]; }
}

// ─────────────── joints

/** Bones without a roll of their own get the one that says the frame they have, and connected ones start where their parent ends. */
export function settleRolls(arm) {
  for (const b of arm.bones) {
    if (b.useRoll) continue;
    if (boneLength(b) > 1e-9) { const e = restBoneMatrix(b).elements; b.roll = rollFromAxes(b.head, b.tail, [e[0], e[1], e[2]]); } else b.roll ??= 0;
    b.useRoll = true;
  }
  return arm;
}
/** Makes bones ready to be edited: every one has a roll, and its ends are selected as it was itself. */
export function readyBones(arm) {
  settleRolls(arm);
  for (const b of arm.bones) { b.selHead = Boolean(b.sel); b.selTail = Boolean(b.sel); }
  syncJoints(arm);
}
/** Gives a bone the roll at which its Z axis is nearest to a direction. */
export function rollToward(b, z) {
  const y = new Vector3(...sub(b.tail, b.head)).normalize();
  const x = new Vector3().crossVectors(y, new Vector3(...z));
  if (x.lengthSq() > 1e-12) b.roll = rollFromAxes(b.head, b.tail, x.normalize().toArray());
  b.useRoll = true;
}
/** Puts a bone's ends elsewhere; its frame follows by the shortest turn, or by `turn` first. */
export function reachBone(b, head, tail, turn = null, parent = null) {
  const frame = boneLength(b) > 1e-9 ? restBoneMatrix(b) : parent && boneLength(parent) > 1e-9 ? restBoneMatrix(parent) : null;
  b.head = [...head]; b.tail = [...tail];
  if (boneLength(b) < 1e-9) return;
  // A bone that had no length yet starts from its parent's frame, or with Z up.
  if (!frame) { rollToward(b, [0, 0, 1]); return; }
  const [y, z] = [new Vector3().setFromMatrixColumn(frame, 1), new Vector3().setFromMatrixColumn(frame, 2)];
  if (turn) { y.applyQuaternion(turn); z.applyQuaternion(turn); }
  const way = new Vector3(...sub(tail, head)).normalize();
  rollToward(b, z.applyQuaternion(new Quaternion().setFromUnitVectors(y.normalize(), way)).toArray());
}

/** The selected joints, each once: [{ key, bones: [[index, 'head' | 'tail'], …], point }]. */
export function editJoints(arm) {
  const out = [];
  const shown = shownCollections(arm);
  const on = (i, end) => boneVisible(arm, i, 'EDIT', shown) && (end === 'head' ? headOn(arm.bones[i]) : tailOn(arm.bones[i]));
  arm.bones.forEach((b, i) => {
    if (!isHeld(b) && on(i, 'head')) out.push({ key: `${i}:head`, bones: [[i, 'head']], point: [...b.head] });
    const tied = arm.bones.flatMap((c, k) => (c.parent === i && c.connected ? [k] : []));
    if (on(i, 'tail') || tied.some((k) => on(k, 'head'))) out.push({ key: `${i}:tail`, bones: [[i, 'tail'], ...tied.map((k) => [k, 'head'])], point: [...b.tail] });
  });
  return out;
}

/** The name of the bone on the other side: .L and .R, _l and _r, left and right, at either end of a name. `strip` leaves the number off. */
export function flipSide(name, strip = false) {
  if (name.length < 3) return name;
  const [, stem, number] = /^(.*?)(\.\d+)?$/s.exec(name);
  const tail = strip ? '' : number ?? '';
  const swap = { l: 'r', r: 'l', L: 'R', R: 'L' };
  const gap = (c) => c !== undefined && '. -_'.includes(c);
  if (stem.length > 1 && gap(stem.at(-2)) && swap[stem.at(-1)]) return stem.slice(0, -1) + swap[stem.at(-1)] + tail;
  if (stem.length > 1 && gap(stem[1]) && swap[stem[0]]) return swap[stem[0]] + stem.slice(1) + tail;
  if (stem.length > 5) for (const [word, other] of [['right', 'left'], ['left', 'right']]) {
    const low = stem.toLowerCase();
    const at = low.startsWith(word) ? 0 : low.endsWith(word) ? stem.length - word.length : -1;
    if (at < 0) continue;
    const was = stem.slice(at, at + word.length);
    const now = was[0] === word[0] ? other : was[1] === word[1].toUpperCase() ? other.toUpperCase() : other[0].toUpperCase() + other.slice(1);
    return stem.slice(0, at) + now + stem.slice(at + word.length) + tail;
  }
  return stem + tail;
}
export function mirrorBone(arm, i) { const name = flipSide(arm.bones[i].name); const at = name === arm.bones[i].name ? -1 : arm.bones.findIndex((b) => b.name === name); return at; }
const flipX = (p) => [-p[0], p[1], p[2]];

/** Moves joints to new places (keys from editJoints). The bones' frames follow; on an armature that mirrors, so do the bones of the other side. */
export function moveJoints(arm, places, { turn = null } = {}) {
  settleRolls(arm);
  const ends = new Map();
  const put = (i, end, p) => { if (!ends.has(i)) ends.set(i, {}); ends.get(i)[end] = p; };
  for (const [key, p] of places) {
    const [n, end] = key.split(':');
    const i = Number(n);
    if (!arm.bones[i]) continue;
    put(i, end, p);
    if (end === 'tail') arm.bones.forEach((c, k) => { if (c.parent === i && c.connected) put(k, 'head', p); });
  }
  for (const [i, e] of ends) reachBone(arm.bones[i], e.head ?? arm.bones[i].head, e.tail ?? arm.bones[i].tail, e.head && e.tail ? turn : null, arm.bones[arm.bones[i].parent]);
  if (!arm.useMirrorX) return;
  // Of two sides moved at once the first one leads.
  const led = new Set();
  for (const i of [...ends.keys()].sort((a, b) => a - b)) {
    const j = mirrorBone(arm, i);
    if (j < 0 || led.has(i)) continue;
    led.add(j);
    const [b, m] = [arm.bones[i], arm.bones[j]];
    const moved = ends.get(i);
    if (moved.head) m.head = flipX(b.head);
    if (moved.tail) m.tail = flipX(b.tail);
    m.roll = -b.roll;
    if (moved.head && isHeld(m) && !ends.has(m.parent)) reachBone(arm.bones[m.parent], arm.bones[m.parent].head, m.head);
    if (moved.tail) arm.bones.forEach((c) => { if (c.parent === j && c.connected) reachBone(c, m.tail, c.tail); });
  }
}

// ─────────────── poses

/** The selected bones nobody selected carries: [{ index, matrix }], as posed. */
export function poseTargets(arm) {
  const picked = new Set(selectedBones(arm, 'POSE'));
  if (!picked.size) return [];
  const poses = bonePoseMatrices(arm);
  return [...picked].filter((i) => { for (let p = arm.bones[i].parent, n = 0; p != null && n < arm.bones.length; p = arm.bones[p].parent, n++) if (picked.has(p)) return false; return true; }).map((index) => ({ index, matrix: poses[index].clone() }));
}

/** A pose as the other side has it. */
export function mirrorPose(pose) {
  const out = structuredClone(pose);
  const minus = (key, ...at) => { if (out[key]) for (const k of at) out[key][k] = -out[key][k] || 0; };
  minus('location', 0); minus('rotation', 1, 2); minus('quaternion', 2, 3); minus('axisAngle', 2, 3);
  for (const key of ['bboneRollIn', 'bboneRollOut', 'bboneCurveInX', 'bboneCurveOutX']) if (out[key]) out[key] = -out[key];
  return out;
}
/** A new turn for a bone, keeping what is locked. */
export function turnUnlocked(bone, q) {
  const key = rotationKey(bone);
  const was = bone.pose[key];
  const locks = bone.lockRotation ?? [];
  if (key === 'rotation') { const now = turnAs(q, bone.rotationMode, was); bone.pose.rotation = now.map((v, k) => (locks[k] ? was[k] : v)); return; }
  if (bone.lockRotations4d) { const now = turnAs(q, bone.rotationMode, was); bone.pose[key] = now.map((v, k) => ((k ? locks[k - 1] : bone.lockRotationW) ? (was ?? [1, 0, 0, 0])[k] : v)); return; }
  if (locks.some(Boolean)) {
    const before = turnAs(boneQuat(bone), 'XYZ');
    const now = turnAs(q, 'XYZ', before).map((v, k) => (locks[k] ? before[k] : v));
    const probe = { rotationMode: 'XYZ', pose: { rotation: now } };
    setBoneQuat(bone, boneQuat(probe), was);
  } else setBoneQuat(bone, q, was);
}
/** Poses a bone so that it stands where a matrix of the armature's space says, in the parts asked for, as far as its locks allow. */
export function setPoseMatrix(arm, index, matrix, { location = true, rotation = true, scale = true } = {}) {
  const bone = arm.bones[index];
  const apart = arm.poseMirrorX && arm.poseMirrorRelative ? sidesApart(arm, index) : null;
  const local = intoFrame(boneFrame(arm, index), matrix);
  const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
  local.decompose(p, q, s);
  if (location && !isHeld(bone)) bone.pose.location = p.toArray().map((v, k) => (bone.lockLocation?.[k] ? bone.pose.location[k] : v));
  if (rotation) turnUnlocked(bone, q);
  if (scale) bone.pose.scale = s.toArray().map((v, k) => (bone.lockScale?.[k] ? bone.pose.scale[k] : v));
  if (arm.poseMirrorX) mirrorOnto(arm, index, apart);
}
const FLIP = new Matrix4().makeScale(-1, 1, 1);
const flipped = (bone) => FLIP.clone().multiply(basisOf(bone)).multiply(FLIP);
/** How the other side's pose differs from a mirrored one: what relative mirroring keeps. */
export function sidesApart(arm, index) {
  const j = mirrorBone(arm, index);
  return j < 0 ? null : basisOf(arm.bones[j]).multiply(flipped(arm.bones[index]).invert());
}
/** With mirroring on, the bone of the other side takes a bone's pose, unless it is being posed itself. `apart`: what it had of its own before. */
export function mirrorOnto(arm, index, apart = null) {
  const j = mirrorBone(arm, index);
  if (j < 0 || arm.bones[j].sel) return;
  const [bone, other] = [arm.bones[index], arm.bones[j]];
  if (apart) { const at = other.pose.location; setBasis(other, apart.clone().multiply(flipped(bone)), other.pose[rotationKey(other)]); if (isHeld(other)) other.pose.location = at; return; }
  const made = mirrorPose(bone.pose);
  const same = rotationKey(bone) === rotationKey(other) && (bone.rotationMode ?? '') === (other.rotationMode ?? '');
  const was = other.pose;
  other.pose = { ...was, ...made };
  if (!same) { const q = boneQuat({ rotationMode: bone.rotationMode, pose: made }); other.pose.rotation = was.rotation; setBoneQuat(other, q); }
}

// ─────────────── what points at a bone

const owners = (doc) => [doc, ...(doc.scenes ?? []).map((s) => s.state).filter(Boolean)];
const everyObject = (doc) => owners(doc).flatMap((s) => s.objects ?? []);
/** The objects that stand on this armature's data. */
export const usersOf = (doc, arm) => everyObject(doc).filter((o) => o.data === arm);
const constraintLists = (o) => [o.constraints ?? [], ...(o.type === 'ARMATURE' ? o.data.bones.map((b) => b.constraints ?? []) : [])];
/** Every place that names a bone of an armature, as [holder, key]. */
export function* namedPlaces(doc, arm) {
  const ids = new Set(usersOf(doc, arm).map((o) => o.id));
  for (const o of everyObject(doc)) {
    if (ids.has(o.parent) && o.parentBone) yield [o, 'parentBone'];
    for (const list of constraintLists(o)) for (const c of list) for (const t of [c, ...(Array.isArray(c.targets) ? c.targets : [])]) {
      if (ids.has(t.target) && t.subtarget) yield [t, 'subtarget'];
      if (ids.has(t.pole) && t.poleSubtarget) yield [t, 'poleSubtarget'];
    }
    if (o.type === 'ARMATURE') for (const b of o.data.bones) for (const ik of iksOf(b)) { if (ids.has(ik.target) && ik.subtarget) yield [ik, 'subtarget']; if (ids.has(ik.pole) && ik.poleSubtarget) yield [ik, 'poleSubtarget']; }
    for (const m of o.modifiers ?? []) { if (ids.has(m.object) && m.subtarget) yield [m, 'subtarget']; for (const k of ['boneFrom', 'boneTo']) if (m[k]) yield [m, k]; }
  }
  for (const b of arm.bones) if (b.bbone) for (const k of ['boneIn', 'boneOut']) if (b.bbone[k]) yield [b.bbone, k];
  for (const s of arm.selectionSets ?? []) for (let k = 0; k < s.bones.length; k++) yield [s.bones, k];
}
/** New names for bones, all at once: `names` from index to name. Everything that goes by a name follows. */
export function renameBones(doc, arm, names) {
  const to = new Map();
  const taken = new Set(arm.bones.filter((_, i) => !names.has(i)).map((b) => b.name));
  const places = [...namedPlaces(doc, arm)];
  for (const [i, wish] of names) {
    const bone = arm.bones[i];
    let name = wish;
    if (taken.has(name)) { const stem = name.replace(/\.\d+$/, ''); for (let n = 1; taken.has(name); n++) name = `${stem}.${String(n).padStart(3, '0')}`; }
    taken.add(name);
    if (name !== bone.name) to.set(bone.name, name);
    bone.name = name;
  }
  if (!to.size) return 0;
  for (const [holder, key] of places) if (to.has(holder[key])) holder[key] = to.get(holder[key]);
  const ids = new Set(usersOf(doc, arm).map((o) => o.id));
  const done = new Set();
  for (const o of everyObject(doc)) {
    if (done.has(o.data) || !(o.modifiers?.some((m) => m.type === 'ARMATURE' && ids.has(m.object)) || (o.parentType === 'ARMATURE' && ids.has(o.parent)))) continue;
    done.add(o.data);
    for (const g of o.data?.vgroups ?? []) if (to.has(g.name)) g.name = to.get(g.name);
  }
  for (const bag of curveBags(doc, arm)) if (bag.bones) bag.bones = bag.bones.map((n) => to.get(n) ?? n);
  return to.size;
}

/** Every list of curves that moves the bones: { holder, prefix, bag, bones } of the armature, of the objects on it, and of their strips and library actions. */
function* curveBags(doc, arm) {
  const given = new Set();
  const library = (id, slot) => { const a = doc.actions?.find((x) => x.id === id); return a && (a.slots ? a.slots.find((s) => s.handle === slot) ?? null : a); };
  for (const target of [arm, ...usersOf(doc, arm)]) {
    const { anim } = target;
    if (!anim) continue;
    for (const bag of [anim, anim.tweak?.stored, library(anim.action, anim.slot), ...allStrips(anim).flatMap((s) => [s, s.bag, library(s.source, s.slot)])]) if (bag && !given.has(bag)) { given.add(bag); yield bag; }
  }
}
const BONE_PATH = /^((?:data\.)?bones\.)(\d+)(\..*)$/;
/** The bones were put in another order or some are gone: `to[old]` is the new index, or -1. Curves, drivers and keying sets follow. */
export function renumberBones(doc, arm, to) {
  const path = (p) => { const m = BONE_PATH.exec(p ?? ''); if (!m) return p; const i = to[Number(m[2])]; return i == null || i < 0 ? null : `${m[1]}${i}${m[3]}`; };
  const done = new Set();
  // The lists are changed as they are: what shares them shares the change.
  const renumber = (map) => {
    if (!map || typeof map !== 'object' || Array.isArray(map) || done.has(map)) return;
    done.add(map);
    const was = Object.entries(map);
    if (!was.some(([k]) => path(k) !== k)) return;
    for (const [k] of was) delete map[k];
    for (const [k, v] of was) { const now = path(k); if (now != null) map[now] = v; }
  };
  for (const bag of curveBags(doc, arm)) {
    for (const field of [...BAG, 'action']) if (field !== 'groups') renumber(bag[field]);
    if (bag.bones) { const names = []; bag.bones.forEach((n, i) => { const k = to[i]; if (k >= 0) names[k] = n; }); bag.bones = Array.from(names, (n, i) => n ?? arm.bones[i]?.name ?? ''); }
  }
  const users = usersOf(doc, arm);
  for (const target of [arm, ...users]) if (target.drivers) target.drivers = target.drivers.filter((d) => { const now = path(d.path); if (now == null) return false; d.path = now; return true; });
  const ids = new Set(users.map((o) => o.id));
  for (const scene of owners(doc)) {
    for (const o of scene.objects ?? []) for (const d of [...(o.drivers ?? []), ...(o.data?.drivers ?? [])]) for (const v of d.variables ?? []) if (ids.has(v.object)) v.path = path(v.path) ?? v.path;
    for (const set of scene.keyingSets ?? []) set.paths = (set.paths ?? []).filter((p) => { if (!ids.has(String(p.ref ?? '').replace(/^(obj|data):/, ''))) return true; const now = path(p.path); if (now == null) return false; p.path = now; return true; });
  }
}

/** Takes bones out. Their children go to the nearest bone above that stays, loose; what pointed at them points at nothing. */
export function removeBones(doc, arm, gone) {
  const out = new Set(gone);
  if (!out.size) return 0;
  const names = new Set([...out].map((i) => arm.bones[i].name));
  const places = [...namedPlaces(doc, arm)];
  for (const [i, b] of arm.bones.entries()) {
    if (out.has(i) || b.parent == null || !out.has(b.parent)) continue;
    let p = b.parent;
    while (p != null && out.has(p)) p = arm.bones[p].parent;
    b.parent = p; b.connected = false;
  }
  let n = 0;
  const to = arm.bones.map((_, i) => (out.has(i) ? -1 : n++));
  const active = arm.active != null ? to[arm.active] ?? -1 : -1;
  arm.bones = arm.bones.filter((_, i) => !out.has(i));
  for (const b of arm.bones) if (b.parent != null) b.parent = to[b.parent];
  if (active >= 0) arm.active = active; else delete arm.active;
  for (const [holder, key] of places) if (names.has(holder[key]) && !Array.isArray(holder)) holder[key] = '';
  for (const s of arm.selectionSets ?? []) s.bones = s.bones.filter((x) => !names.has(x));
  renumberBones(doc, arm, to);
  return out.size;
}

/** A name no bone has. */
export function freeBoneName(arm, name) {
  const taken = new Set(arm.bones.map((b) => b.name));
  if (!taken.has(name)) return name;
  const stem = name.replace(/\.\d+$/, '');
  for (let n = 1; ; n++) { const c = `${stem}.${String(n).padStart(3, '0')}`; if (!taken.has(c)) return c; }
}
export const restPose = () => ({ location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
export { add, sub, dist };
