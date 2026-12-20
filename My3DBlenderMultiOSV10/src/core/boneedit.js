// Armature Edit Mode: what its operators do to the bones, on the document's data. The operators themselves are in armatureops.js. How bones end up is
// checked against Blender 4.5 in test/unit/rigging.test.js.
import { Quaternion, Vector3 } from 'three';
import { iksOf } from './ikchain.js';
import { restBoneMatrix, rollFromAxes } from './armature.js';
import { BBONE_DEFAULTS } from './bbone.js';
import {
  add, activeBone, boneLength, boneVisible, childrenOf, clearSelection, dist, editJoints, flipSide, freeBoneName, headOn, isHeld, isUnder, mirrorBone, reachBone, removeBones, restPose, rollToward, selectBone,
  selectOnly, selectedBones, shownBones, sub, syncJoints, tailOn,
} from './bonekit.js';

const unitOf = (v) => { const l = Math.hypot(...v); return l > 1e-12 ? v.map((x) => x / l) : [0, 0, 0]; };
const mix = (a, b, t) => a.map((x, k) => x + (b[k] - x) * t);
const wayOf = (b) => unitOf(sub(b.tail, b.head));
const picked = (arm) => selectedBones(arm, 'EDIT');
const frameAxis = (b, k) => new Vector3().setFromMatrixColumn(restBoneMatrix(b), k);
const tiedTo = (arm, i) => childrenOf(arm, i).filter((k) => arm.bones[k].connected);

/** A new bone at the end of the list. */
export function newBone(arm, name, head, tail, parent = null, more = {}) {
  arm.bones.push({ name: freeBoneName(arm, name), head: [...head], tail: [...tail], parent, roll: 0, useRoll: true, rotationMode: 'QUATERNION', pose: { ...restPose(), quaternion: [1, 0, 0, 0] }, ik: null, ...more });
  return arm.bones.length - 1;
}
/** A bone like another, at rest, with another name. Constraints and locks come along when asked. */
function likeBone(arm, i, name, whole = true) {
  const b = arm.bones[i];
  const out = structuredClone(b);
  out.name = freeBoneName(arm, name);
  out.pose = restPose();
  if (b.pose.quaternion) out.pose.quaternion = [1, 0, 0, 0];
  if (b.pose.axisAngle) out.pose.axisAngle = [0, 0, 1, 0];
  delete out.motionPath;
  if (!whole) for (const key of ['ik', 'iks', 'constraints', 'shape', 'customProps', 'color', 'poseColor', 'lockLocation', 'lockRotation', 'lockRotationW', 'lockScale', 'rotationMode', 'ikJoint', 'hide']) delete out[key];
  // A bone that grows out of another is a new one, whatever that one turns by.
  if (!whole) { out.rotationMode = 'QUATERNION'; out.pose = { ...restPose(), quaternion: [1, 0, 0, 0] }; }
  arm.bones.push(out);
  return arm.bones.length - 1;
}

// ─────────────── adding

/** A bone of one unit, upright at the cursor. */
export function addAtCursor(arm, name, at) {
  const i = newBone(arm, name || 'Bone', at, add(at, [0, 0, 1]));
  holdTip(arm, i);
  return i;
}
/** Selects the tail of a new bone and nothing else. */
function holdTip(arm, i) {
  clearSelection(arm, 'EDIT');
  arm.bones[i].selTail = true;
  arm.active = i;
  syncJoints(arm);
}

/** What a bone grown from another takes over. */
const grownFrom = (b) => ({
  envelope: { head: b.envelope?.tail ?? 0.05, tail: b.envelope?.tail ?? 0.05, distance: b.envelope?.distance ?? 0.25, weight: b.envelope?.weight ?? 1, multiply: b.envelope?.multiply ?? false },
  ...(b.bbone ? { bbone: { ...structuredClone(BBONE_DEFAULTS), x: b.bbone.x ?? BBONE_DEFAULTS.x, z: b.bbone.z ?? BBONE_DEFAULTS.z, segments: b.bbone.segments ?? 1 } } : {}),
  ...(b.collections ? { collections: [...b.collections] } : {}), ...(b.relativeParent ? { relativeParent: true } : {}),
});
/**
 * New bones without a length yet from the selected joints, their tails selected; returns them. Where the armature mirrors, the bone of the other side
 * grows one too, and a forked one without another side grows two: _L and _R.
 */
export function extrude(arm, { forked = false } = {}) {
  const made = [];
  const follow = [];
  const done = new Set();
  const jobs = arm.bones.flatMap((b, i) => {
    if (!boneVisible(arm, i, 'EDIT')) return [];
    if (tailOn(b)) return [[i, 'tail']];
    return headOn(b) && !isHeld(b) ? [[i, 'head']] : [];
  });
  const grow = (i, end, name) => { const b = arm.bones[i]; made.push(newBone(arm, name, b[end], b[end], end === 'tail' ? i : b.parent, { ...grownFrom(b), connected: end === 'tail' || isHeld(b) })); };
  for (const [i, end] of jobs) {
    if (done.has(i)) continue;
    const other = arm.useMirrorX ? mirrorBone(arm, i) : -1;
    done.add(i).add(other);
    const { name } = arm.bones[i];
    if (other >= 0) { grow(i, end, name); grow(other, end, arm.bones[other].name); follow.push(made.at(-1)); } else if (forked && arm.useMirrorX) { for (const side of ['L', 'R']) grow(i, end, `${name.replace(/\.\d+$/, '')}_${side}`); } else grow(i, end, name);
  }
  if (!made.length) return made;
  clearSelection(arm, 'EDIT');
  // The other side follows by itself.
  for (const k of made) arm.bones[k].selTail = forked || !follow.includes(k);
  arm.active = made.at(-1);
  syncJoints(arm);
  return made;
}
/** A bone from the active joint to a place. */
export function extrudeTo(arm, at) {
  const i = activeBone(arm, 'EDIT');
  if (i < 0) return null;
  const b = arm.bones[i];
  const k = newBone(arm, b.name, b.tail, at, i, { ...grownFrom(b), connected: true });
  holdTip(arm, k);
  return k;
}

/** A bone between two selected joints, or between one and the cursor. Says what is wrong otherwise. */
export function fillJoints(arm, cursor) {
  const joints = editJoints(arm);
  if (!joints.length) return 'No joints selected';
  if (joints.length > 2) return `Too many points selected: ${joints.length}`;
  const ends = joints.map((j) => ({ at: j.point, head: j.bones.find(([, e]) => e === 'head')?.[0] ?? null, tail: j.bones.find(([, e]) => e === 'tail')?.[0] ?? null }));
  const join = (from, to) => { holdTip(arm, newBone(arm, 'Bone', from.at, to ? to.at : cursor, to ? from.tail ?? from.head : null, { connected: Boolean(to) && from.tail != null })); return null; };
  if (ends.length === 1) return join(ends[0], null);
  const [a, b] = ends;
  if ((a.head != null && a.head === b.tail) || (b.head != null && b.head === a.tail)) return 'Same bone selected';
  if ((a.tail == null) !== (b.tail == null)) return a.tail != null ? join(a, b) : join(b, a);
  // Two alike: towards the active bone, or else towards the one nearer to the cursor.
  const mine = (x) => x.tail === arm.active || x.head === arm.active;
  return (mine(a) !== mine(b) ? mine(b) : dist(a.at, cursor) >= dist(b.at, cursor)) ? join(a, b) : join(b, a);
}

// ─────────────── taking apart

/** Takes the selected bones out, with those of the other side where the armature mirrors. */
export function deleteSelected(doc, arm) {
  const gone = new Set(picked(arm));
  if (arm.useMirrorX) for (const i of [...gone]) { const j = mirrorBone(arm, i); if (j >= 0) gone.add(j); }
  const n = removeBones(doc, arm, gone);
  if (n) syncJoints(arm);
  return n;
}

/** Cuts bones into pieces of equal length. */
export function subdivide(arm, cuts, list = picked(arm)) {
  for (const i of list) {
    const b = arm.bones[i];
    const [head, tail, kids] = [[...b.head], [...b.tail], childrenOf(arm, i)];
    const radius = b.envelope && [b.envelope.head ?? 0.1, b.envelope.tail ?? 0.05];
    const ends = (x, from, to) => { x.head = mix(head, tail, from); x.tail = mix(head, tail, to); if (radius) x.envelope = { ...x.envelope, head: radius[0] + (radius[1] - radius[0]) * from, tail: radius[0] + (radius[1] - radius[0]) * to }; };
    let last = i;
    for (let n = 1; n <= cuts; n++) {
      const k = likeBone(arm, i, b.name, false);
      Object.assign(arm.bones[k], { parent: last, connected: true });
      ends(arm.bones[k], n / (cuts + 1), (n + 1) / (cuts + 1));
      last = k;
    }
    ends(b, 0, 1 / (cuts + 1));
    b.head = head; arm.bones[last].tail = tail;
    for (const k of kids) arm.bones[k].parent = last;
  }
  syncJoints(arm);
  return list.length;
}

/** Removes joints inside chains: the bones on both sides of one become one bone. */
export function dissolve(doc, arm) {
  const only = (i) => { const kids = tiedTo(arm, i); return kids.length === 1 ? kids[0] : null; };
  const shown = new Set(shownBones(arm, 'EDIT'));
  // A joint goes when both bones at it are of one unbranched chain, and either is selected or the joint is.
  const gone = new Set();
  const runs = [];
  const seen = new Set();
  arm.bones.forEach((b, i) => {
    if (seen.has(i) || (isHeld(b) && only(b.parent) === i)) return;
    const run = [i];
    for (let k = only(i); k != null && !seen.has(k); k = only(k)) run.push(k);
    run.forEach((k) => seen.add(k));
    runs.push(run);
  });
  for (const run of runs) {
    const flags = run.map((i) => shown.has(i) && Boolean(arm.bones[i].sel));
    const joint = run.map((i) => shown.has(i) && tailOn(arm.bones[i]));
    let into = 0;
    for (let n = 1; n < run.length; n++) {
      const [a, b] = [run[n - 1], run[n]];
      const melt = joint[n - 1] && (flags[n] || flags[n - 1] || !gone.has(a)) && joint[n - 1];
      if (melt) { arm.bones[run[into]].tail = [...arm.bones[b].tail]; gone.add(b); mergeInto(arm, run[into], b); } else into = n;
    }
  }
  if (!gone.size) return 0;
  const n = removeBones(doc, arm, gone);
  syncJoints(arm);
  return n;
}
function mergeInto(arm, into, gone) {
  const [a, b] = [arm.bones[into], arm.bones[gone]];
  a.selTail = tailOn(b);
  if (a.envelope || b.envelope) a.envelope = { head: 0.1, distance: 0.25, weight: 1, ...a.envelope, tail: b.envelope?.tail ?? 0.05 };
  arm.bones.forEach((c) => { if (c.parent === gone) c.parent = into; });
  b.parent = into;
}

/** Cuts the selected bones loose from the others. */
export function splitOff(arm) {
  const on = new Set(picked(arm));
  cutLoose(arm, on);
  return on.size;
}

export function cutLoose(arm, on) {
  for (const [i, b] of arm.bones.entries()) {
    if (b.parent == null || on.has(i) === on.has(b.parent)) continue;
    // What the joint they shared had selected stays with the side that was chosen.
    if (isHeld(b)) { if (on.has(i)) arm.bones[b.parent].selTail = false; else b.selHead = false; }
    b.parent = null; b.connected = false;
  }
  syncJoints(arm);
}

// ─────────────── chains

/** Turns chains of bones the other way. */
export function switchDirection(arm, list = picked(arm)) {
  const on = new Set(list);
  const was = arm.bones.map((b) => ({ parent: b.parent, connected: isHeld(b) }));
  const turned = arm.bones.map(() => null);
  for (const i of list) {
    const b = arm.bones[i];
    // The bone after it in the chain becomes its parent.
    const next = arm.bones.findIndex((c, k) => on.has(k) && was[k].parent === i && was[k].connected);
    turned[i] = { parent: next >= 0 ? next : null, connected: next >= 0 };
    [b.head, b.tail] = [b.tail, b.head];
    if (b.envelope) [b.envelope.head, b.envelope.tail] = [b.envelope.tail, b.envelope.head];
  }
  arm.bones.forEach((b, i) => { if (turned[i]) Object.assign(b, turned[i]); else if (b.parent != null && on.has(b.parent)) { b.parent = null; b.connected = false; } });
  return list.length;
}

/** Lays bones along the active one; that one alone along its parent. */
export function alignBones(arm) {
  const active = activeBone(arm, 'EDIT');
  if (active < 0) return 0;
  const list = picked(arm);
  const turnTo = (i, like) => {
    const [b, a] = [arm.bones[i], arm.bones[like]];
    const tail = add(b.head, wayOf(a), boneLength(b));
    const by = sub(tail, b.tail);
    b.tail = tail; b.roll = a.roll;
    const carry = (k) => { for (const c of tiedTo(arm, k)) { const x = arm.bones[c]; x.head = add(x.head, by); x.tail = add(x.tail, by); carry(c); } };
    carry(i);
  };
  if (list.length === 1 && list[0] === active) { const p = arm.bones[active].parent; if (p == null) return 0; turnTo(active, p); return 1; }
  let n = 0;
  for (const i of list) if (i !== active) { turnTo(i, active); n++; }
  return n;
}

// ─────────────── roll

export const ROLL_TYPES = ['POS_X', 'POS_Z', 'GLOBAL_POS_X', 'GLOBAL_POS_Y', 'GLOBAL_POS_Z', 'NEG_X', 'NEG_Z', 'GLOBAL_NEG_X', 'GLOBAL_NEG_Y', 'GLOBAL_NEG_Z', 'ACTIVE', 'VIEW', 'CURSOR'];
/** Turns bones about themselves so that Z looks one way. `toArm` turns a direction of the world into the armature's space; `cursor` is in that space. */
export function calculateRoll(arm, { type = 'POS_X', flip = false, only = false, toArm = (v) => v, cursor = [0, 0, 0], view = [0, 0, 1] }) {
  const list = picked(arm);
  const active = activeBone(arm, 'EDIT');
  const set = (b, way, over = flip) => {
    const z = new Vector3(...way);
    if (over) z.negate();
    // The shortest way: facing there or straight away from there, whichever takes the smaller roll.
    if (only && z.dot(frameAxis({ ...b, roll: 0, useRoll: true }, 2)) < 0) z.negate();
    rollToward(b, z.toArray());
  };
  if (type === 'ACTIVE') {
    if (active < 0) return 0;
    const way = frameAxis(arm.bones[active], 2).toArray();
    for (const i of list) set(arm.bones[i], way);
    return list.length;
  }
  if (type === 'CURSOR') { for (const i of list) { const way = sub(cursor, arm.bones[i].head); if (Math.hypot(...way) > 1e-9) set(arm.bones[i], unitOf(way)); } return list.length; }
  const named = /^(GLOBAL_)?(POS|NEG)_([XYZ])$/.exec(type);
  if (named?.[1] || type === 'VIEW') {
    const sign = named?.[2] === 'NEG' ? -1 : 1;
    const way = unitOf(toArm(type === 'VIEW' ? view : ['X', 'Y', 'Z'].map((x) => (x === named[3] ? sign : 0))));
    for (const i of list) set(arm.bones[i], way, type === 'VIEW' && flip);
    return list.length;
  }
  // A bone's own bend: it faces across or along the plane it makes with its parent, or where it is the first one, with its last child.
  const sign = named[2] === 'NEG' ? -1 : 1;
  const bend = (i) => {
    const own = new Vector3(...wayOf(arm.bones[i]));
    const plane = new Vector3();
    for (let p = arm.bones[i].parent; p != null && plane.lengthSq() < 1e-12; p = arm.bones[p].parent) plane.crossVectors(own, new Vector3(...wayOf(arm.bones[p])));
    if (plane.lengthSq() < 1e-12) for (const k of childrenOf(arm, i)) { const c = new Vector3(...wayOf(arm.bones[k])).cross(own); if (c.lengthSq() > 1e-12) plane.copy(c); }
    if (plane.lengthSq() < 1e-12) return null;
    return (named[3] === 'Z' ? plane : plane.cross(own)).normalize().multiplyScalar(-sign).toArray();
  };
  for (const [i, way] of list.map((k) => [k, bend(k)])) if (way) set(arm.bones[i], way, false);
  return list.length;
}
export function clearRoll(arm, roll) { const list = picked(arm); for (const i of list) { arm.bones[i].roll = roll; arm.bones[i].useRoll = true; } return list.length; }

// ─────────────── parents

/** The active bone becomes the parent of the others; alone, it gets tied to the parent it has. */
export function setParent(arm, type) {
  const active = activeBone(arm, 'EDIT');
  if (active < 0) return 0;
  const tie = (i, to) => {
    const b = arm.bones[i];
    b.parent = to;
    if (type !== 'CONNECTED') { b.connected = false; return; }
    const by = sub(arm.bones[to].tail, b.head);
    b.connected = true;
    const carry = (k) => { const x = arm.bones[k]; x.head = add(x.head, by); x.tail = add(x.tail, by); for (const c of childrenOf(arm, k)) carry(c); };
    if (Math.hypot(...by) > 0) carry(i);
  };
  const list = picked(arm).filter((i) => i !== active);
  if (!list.length) {
    const b = arm.bones[active];
    if (b.parent == null) return 0;
    b.connected = true;
    b.head = [...arm.bones[b.parent].tail];
    if (b.sel) arm.bones[b.parent].selTail = true;
    syncJoints(arm);
    return 1;
  }
  for (const i of list) {
    // Below the active bone nothing it hangs from can hang: the chain between them is cut at the top.
    for (let k = active, n = 0; k != null && n < arm.bones.length; k = arm.bones[k].parent, n++) if (arm.bones[k].parent === i) { arm.bones[k].parent = null; arm.bones[k].connected = false; break; }
    tie(i, active);
  }
  syncJoints(arm);
  return list.length;
}
export function clearParent(arm, type) {
  const list = picked(arm);
  for (const i of list) {
    const b = arm.bones[i];
    if (isHeld(b) && !arm.bones[b.parent].sel) arm.bones[b.parent].selTail = false;
    b.connected = false;
    if (type === 'CLEAR') b.parent = null;
  }
  syncJoints(arm);
  return list.length;
}

// ─────────────── copies

/** Where two sides say different things of a constraint: names of bones turned over, and X of limits. */
function mirrorConstraint(arm, c) {
  const other = (n) => { const f = flipSide(n); return f !== n && arm.bones.some((b) => b.name === f) ? f : n; };
  for (const t of [c, ...(Array.isArray(c.targets) ? c.targets : [])]) for (const k of ['subtarget', 'poleSubtarget']) if (t[k]) t[k] = other(t[k]);
  const swap = (lo, hi) => { if (c[lo] != null && c[hi] != null) [c[lo], c[hi]] = [-c[hi], -c[lo]]; };
  if (c.type === 'LIMIT_LOCATION') { swap('minX', 'maxX'); if (c.useMinX !== undefined) [c.useMinX, c.useMaxX] = [c.useMaxX, c.useMinX]; }
  if (c.type === 'LIMIT_ROTATION') { swap('minY', 'maxY'); swap('minZ', 'maxZ'); }
  if (typeof c.poleAngle === 'number') c.poleAngle = -180 - c.poleAngle < -180 ? 180 - c.poleAngle : -180 - c.poleAngle;
}
/** Copies of bones, joined to each other like the ones they come from: [[old, new]]. */
export function copyBones(arm, list, nameOf) {
  const pairs = new Map();
  for (const i of list) pairs.set(i, likeBone(arm, i, nameOf(arm.bones[i].name, i)));
  for (const [i, k] of pairs) {
    const [b, n] = [arm.bones[i], arm.bones[k]];
    if (b.parent != null && pairs.has(b.parent)) n.parent = pairs.get(b.parent); else n.connected = b.parent != null ? false : b.connected;
    for (const key of ['boneIn', 'boneOut']) { const h = n.bbone?.[key] ? arm.bones.findIndex((x) => x.name === n.bbone[key]) : -1; if (pairs.has(h)) n.bbone[key] = arm.bones[pairs.get(h)].name; }
  }
  // Constraints between copied bones look at the copies.
  const names = new Map([...pairs].map(([i, k]) => [arm.bones[i].name, arm.bones[k].name]));
  for (const k of pairs.values()) for (const c of [...(arm.bones[k].constraints ?? []), ...iksOf(arm.bones[k])]) for (const key of ['subtarget', 'poleSubtarget']) if (names.has(c[key])) c[key] = names.get(c[key]);
  return pairs;
}
export function duplicateSelected(arm, flip = false) {
  const list = picked(arm);
  if (!list.length) return null;
  const free = (name) => !arm.bones.some((b) => b.name === name);
  const pairs = copyBones(arm, list, (name) => (flip && free(flipSide(name)) ? flipSide(name) : name));
  if (pairs.has(arm.active)) arm.active = pairs.get(arm.active);
  selectOnly(arm, 'EDIT', [...pairs.values()]);
  return [...pairs.values()];
}

const flipX = (p) => [-p[0], p[1], p[2]];
/** Makes the other side like the selected bones, in bones of the opposite names: those there are, or new ones. */
export function symmetrize(arm, direction = 'NEGATIVE_X', copyColors = false) {
  const on = new Set(picked(arm));
  if (!on.size) return 0;
  const want = direction === 'NEGATIVE_X' ? -1 : 1;
  // Of a pair selected on both sides, the one on the side asked for is the pattern.
  const sources = [...on].filter((i) => {
    const j = mirrorBone(arm, i);
    if (j < 0 || !on.has(j)) return true;
    const x = (b) => b.head[0] + b.tail[0];
    const [mine, other] = [x(arm.bones[i]) * want, x(arm.bones[j]) * want];
    return mine === other ? i < j : mine > other;
  });
  const pairs = new Map();
  for (const i of sources) {
    const b = arm.bones[i];
    const name = flipSide(b.name);
    if (name === b.name) { pairs.set(i, i); continue; }
    let k = arm.bones.findIndex((x) => x.name === name);
    if (k < 0) k = likeBone(arm, i, name);
    pairs.set(i, k);
  }
  for (const [i, k] of pairs) {
    if (i === k) continue;
    const [b, n] = [arm.bones[i], arm.bones[k]];
    const keep = { name: n.name, pose: n.pose, color: copyColors || !('color' in n) ? structuredClone(b.color) : n.color };
    for (const key of Object.keys(n)) delete n[key];
    Object.assign(n, structuredClone(b), keep);
    if (!copyColors) { delete n.color; delete n.poseColor; }
    n.head = flipX(b.head); n.tail = flipX(b.tail); n.roll = -b.roll; n.useRoll = true;
    if (b.parent != null) {
      const p = pairs.get(b.parent) ?? (() => { const f = flipSide(arm.bones[b.parent].name); const at = arm.bones.findIndex((x) => x.name === f); return at >= 0 ? at : b.parent; })();
      n.parent = p;
      // Joined only where the joint is still the same one.
      if (b.connected && dist(arm.bones[p].tail, n.head) > 1e-6 && !pairs.has(b.parent)) { n.connected = p === b.parent ? false : b.connected; }
    }
    if (n.bbone) {
      for (const key of ['curveInX', 'curveOutX', 'rollIn', 'rollOut']) if (n.bbone[key]) n.bbone[key] = -n.bbone[key];
      for (const key of ['boneIn', 'boneOut']) { const f = n.bbone[key] && flipSide(n.bbone[key]); if (f && arm.bones.some((x) => x.name === f)) n.bbone[key] = f; }
    }
    if (n.ikJoint) { const { limit, min, max } = n.ikJoint; for (const a of [1, 2]) if (limit?.[a]) [min[a], max[a]] = [-max[a], -min[a]]; }
    for (const c of [...(n.constraints ?? []), ...iksOf(n)]) mirrorConstraint(arm, c);
  }
  // Bones that start at a joint bring it along, and with it whatever else is tied to it.
  for (const i of new Set([...pairs].flat())) { const b = arm.bones[i]; if (!isHeld(b)) continue; const p = arm.bones[b.parent]; if (dist(p.tail, b.head) > 1e-9) { const roll = p.roll; p.tail = [...b.head]; p.roll = roll; } }
  for (const b of arm.bones) if (isHeld(b) && dist(arm.bones[b.parent].tail, b.head) > 1e-9) b.head = [...arm.bones[b.parent].tail];
  if (pairs.has(arm.active)) arm.active = pairs.get(arm.active);
  selectOnly(arm, 'EDIT', [...pairs].filter(([i, k]) => i !== k).map(([, k]) => k));
  return pairs.size;
}

// ─────────────── selecting

/** Every bone at which a change of the selection came to an edge grows or shrinks: more takes neighbours, less drops what touches unselected ones. */
export function growSelection(arm, less) {
  const shown = new Set(shownBones(arm, 'EDIT', true));
  const now = arm.bones.map((b) => [headOn(b), tailOn(b)]);
  for (const i of shown) {
    const b = arm.bones[i];
    const [h, t] = now[i];
    if (less ? h !== t : h || t) { b.selHead = !less; b.selTail = !less; if (isHeld(b)) arm.bones[b.parent].selTail = !less; for (const k of tiedTo(arm, i)) arm.bones[k].selHead = !less; }
  }
  syncJoints(arm);
}
/** Every bone joined to the chosen ones: along unbranched chains, or over every fork. */
export function linkedBones(arm, start, { forks = false, mode = 'EDIT', tiedOnly = true } = {}) {
  const shown = new Set(shownBones(arm, mode, true));
  const out = new Set(start.filter((i) => shown.has(i)));
  const line = [...out];
  while (line.length) {
    const i = line.pop();
    const b = arm.bones[i];
    const go = (k) => { if (shown.has(k) && !out.has(k)) { out.add(k); line.push(k); } };
    const kids = childrenOf(arm, i).filter((k) => !tiedOnly || arm.bones[k].connected);
    if (b.parent != null && (!tiedOnly || b.connected) && (forks || childrenOf(arm, b.parent).filter((k) => !tiedOnly || arm.bones[k].connected).length === 1)) go(b.parent);
    if (forks || kids.length === 1) kids.forEach(go);
  }
  return [...out];
}
/** The parent of the active bone, or its child. */
export function stepHierarchy(arm, mode, direction, extend) {
  const active = activeBone(arm, mode);
  if (active < 0) return -1;
  const shown = new Set(shownBones(arm, mode, true));
  let to = -1;
  if (direction === 'PARENT') to = arm.bones[active].parent ?? -1;
  else { const kids = childrenOf(arm, active).filter((k) => shown.has(k)); to = kids.find((k) => arm.bones[k].connected) ?? kids.at(-1) ?? -1; }
  if (!shown.has(to)) return -1;
  if (mode === 'EDIT' && !extend) clearSelection(arm, mode);
  selectOnly(arm, mode, [to], extend);
  arm.active = to;
  return to;
}
/** The bones between two, over parents and children. */
export function pathBetween(arm, from, to) {
  const up = (i) => { const out = []; for (let k = i, n = 0; k != null && n <= arm.bones.length; k = arm.bones[k].parent, n++) out.push(k); return out; };
  const [a, b] = [up(from), up(to)];
  const meet = a.find((i) => b.includes(i));
  if (meet === undefined) return null;
  return [...a.slice(0, a.indexOf(meet)), meet, ...b.slice(0, b.indexOf(meet)).reverse()];
}
/** The other side's bones selected instead, or as well. */
export function selectMirrored(arm, mode, { onlyActive = false, extend = false } = {}) {
  const shown = new Set(shownBones(arm, mode, true));
  const active = activeBone(arm, mode);
  const from = onlyActive ? (active >= 0 ? [active] : []) : arm.bones.flatMap((b, i) => (b.sel && shown.has(i) ? [i] : []));
  if (!from.length) return 0;
  const to = from.map((i) => [i, mirrorBone(arm, i)]).filter(([, j]) => j >= 0 && shown.has(j));
  // Posing, what has no other side stays as it is.
  if (!extend) { if (mode === 'POSE') for (const [i] of to) selectBone(arm.bones[i], false, mode); else if (onlyActive) clearSelection(arm, mode); else for (const i of from) { const b = arm.bones[i]; selectBone(b, false, mode); if (isHeld(b)) arm.bones[b.parent].selTail = false; } }
  const next = to.find(([i]) => i === active)?.[1];
  selectOnly(arm, mode, to.map(([, j]) => j), true);
  if (next !== undefined) arm.active = next;
  return to.length;
}
export const SIMILAR_TYPES = ['CHILDREN', 'CHILDREN_IMMEDIATE', 'SIBLINGS', 'LENGTH', 'DIRECTION', 'PREFIX', 'SUFFIX', 'BONE_COLLECTION', 'COLOR', 'SHAPE'];
const before = (name) => (name.includes('.') ? name.slice(0, name.indexOf('.')) : '');
const after = (name) => (name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.') + 1) : '');
/** The bones like the active one. `toWorld` turns a direction out of the armature. */
export function selectSimilar(arm, type, threshold, toWorld = (v) => v) {
  const active = activeBone(arm, 'EDIT');
  if (active < 0) return 0;
  const a = arm.bones[active];
  const shown = shownBones(arm, 'EDIT', true);
  const real = (v) => Math.hypot(...toWorld(v));
  const test = {
    CHILDREN: (b, i) => isUnder(arm, i, active),
    CHILDREN_IMMEDIATE: (b) => b.parent === active,
    SIBLINGS: (b) => (b.parent ?? null) === (a.parent ?? null),
    LENGTH: (b) => { const k = real(sub(b.tail, b.head)) / (real(sub(a.tail, a.head)) || 1); return Math.max(k * k, 1 / (k * k || 1)) <= 1 + threshold + 1e-6; },
    DIRECTION: (b) => { const [p, q] = [unitOf(toWorld(sub(a.tail, a.head))), unitOf(toWorld(sub(b.tail, b.head)))]; return Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]))) / Math.PI <= threshold + 1e-7; },
    PREFIX: (b) => before(a.name) !== '' && before(b.name) === before(a.name),
    SUFFIX: (b) => after(a.name) !== '' && after(b.name) === after(a.name),
    BONE_COLLECTION: (b) => Boolean(a.collections?.length) && Boolean(b.collections?.some((c) => a.collections.includes(c))),
    COLOR: (b) => (a.color?.palette ?? 'DEFAULT') === (b.color?.palette ?? 'DEFAULT') && (a.color?.palette !== 'CUSTOM' || JSON.stringify(a.color.custom) === JSON.stringify(b.color.custom)),
    SHAPE: (b) => (a.shape?.object ?? null) === (b.shape?.object ?? null),
  }[type];
  const list = shown.filter((i) => test(arm.bones[i], i));
  selectOnly(arm, 'EDIT', list, true);
  return list.length;
}

// ─────────────── names

/** The same names with the side taken from where a bone is: along X .L and .R, along Y .Fr and .Bk, along Z .Top and .Bot. */
const SIDE = /\.(?:[LR]|Fr|Bk|Top|Bot)$/;
export function sideName(name, axis, head, tail) {
  const sides = { X: ['L', 'R'], Y: ['Bk', 'Fr'], Z: ['Top', 'Bot'] }[axis];
  const k = 'XYZ'.indexOf(axis);
  const value = Math.abs(head[k]) > 1e-6 ? head[k] : Math.abs(tail[k]) > 1e-6 ? tail[k] : 0;
  if (!value) return name;
  // A side the name already says goes first.
  return `${name.replace(SIDE, '')}.${value > 0 ? sides[0] : sides[1]}`;
}

/** Both ends of a bone as its parent sees them: from where the parent ends, along its axes. */
export function jointsInParent(arm, bone) {
  const parent = arm.bones[bone.parent];
  if (!parent) return [bone.head, bone.tail];
  const back = restBoneMatrix(parent).setPosition(0, 0, 0).transpose();
  return [bone.head, bone.tail].map((p) => new Vector3(...sub(p, parent.tail)).applyMatrix4(back).toArray());
}

export const quickTurn = (from, to) => new Quaternion().setFromUnitVectors(new Vector3(...unitOf(from)), new Vector3(...unitOf(to)));
export { reachBone, rollFromAxes };
