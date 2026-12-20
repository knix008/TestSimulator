// Auto IK: moving a bone in Pose Mode pulls the chain it is the end of, as if it had an IK constraint for as long as the move lasts. What the chain
// turns to is then written into its bones' poses.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { boneFrame, bonePoseMatrices } from './armature.js';
import { evaluatedArmature } from './doc.js';
import { IK_SETTINGS, iksOf, setIKs } from './ikchain.js';
import { mirrorBone, mirrorOnto, sidesApart } from './bonekit.js';
import { intoFrame, rotationKey, setBoneQuat } from './bonepose.js';

export const standing = (doc, obj) => bonePoseMatrices(evaluatedArmature(doc, obj));
const childrenHeld = (arm, i) => arm.bones.flatMap((b, k) => (b.parent === i && b.connected ? [k] : []));
/** A bone and what it is connected to, tip first, with the first that stands free. */
function heldChain(arm, i) {
  const out = [i];
  while (arm.bones[out.at(-1)].connected && arm.bones[out.at(-1)].parent != null) out.push(arm.bones[out.at(-1)].parent);
  return out;
}
const hasGoal = (bone) => iksOf(bone).some((ik) => ik.enabled !== false && (ik.influence ?? 1) !== 0 && ik.target);

/**
 * Which bones a move of `moved` (places in the armature) pulls by: [{ tip, chain, goes }], `goes` the moved bone its goal goes along with, null when the goal
 * stays. A bone with nothing connected to it moves by itself. `most` shortens the chains.
 */
export function autoChains(arm, moved, most = null) {
  const out = [];
  const add = (tip, goes) => { if (!hasGoal(arm.bones[tip])) { const chain = heldChain(arm, tip); out.push({ tip, goes, chain: most ? chain.slice(0, Math.max(1, most)) : chain }); } };
  for (const i of moved) {
    const bone = arm.bones[i];
    const below = childrenHeld(arm, i);
    if (!bone.connected && !below.length) continue;
    if (bone.parent != null) { add(i, i); continue; }
    // A root keeps the ends of what hangs on it in place.
    const tips = (k) => { const next = childrenHeld(arm, k); return next.length ? next.flatMap(tips) : [k]; };
    for (const tip of tips(i)) add(tip, tip === i ? i : null);
  }
  return out;
}

/**
 * Puts the goals where `by(index)` (a Vector3 in armature space) takes them and lets the chains follow. `chains` from autoChains, `poses` where the bones
 * stood before anything moved.
 */
export function pullChains(doc, obj, chains, by, poses) {
  const arm = obj.data;
  if (!chains.length) return;
  const kept = new Map();
  const pull = (tip, goal, length) => { kept.set(tip, iksOf(arm.bones[tip])); setIKs(arm.bones[tip], [{ ...IK_SETTINGS, useStretch: false, chain: length, goal: new Matrix4().setPosition(goal).elements.slice() }]); };
  const mirrors = [];
  for (const { tip, goes, chain } of chains) {
    const [a, b] = [arm.bones[tip].head, arm.bones[tip].tail];
    const tail = new Vector3(0, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), 0).applyMatrix4(poses[tip]);
    if (goes != null) tail.add(by(goes));
    pull(tip, tail, chain.length);
    const other = arm.poseMirrorX && goes != null ? mirrorBone(arm, tip) : -1;
    // The other side's chain follows the mirrored goal by itself.
    if (other < 0 || arm.bones[other].sel || hasGoal(arm.bones[other])) continue;
    mirrorOnto(arm, tip, arm.poseMirrorRelative ? sidesApart(arm, tip) : null);
    mirrors.push({ tip: other, chain: heldChain(arm, other).slice(0, chain.length) });
    pull(other, new Vector3(-tail.x, tail.y, tail.z), mirrors.at(-1).chain.length);
  }
  chains = [...chains, ...mirrors];
  // Locked turns are locked joints while it lasts.
  const joints = new Map();
  for (const i of new Set(chains.flatMap((c) => c.chain))) {
    const bone = arm.bones[i];
    if (!bone.lockRotation?.some(Boolean)) continue;
    joints.set(i, bone.ikJoint);
    bone.ikJoint = { ...bone.ikJoint, lock: [0, 1, 2].map((k) => Boolean(bone.ikJoint?.lock?.[k] || bone.lockRotation[k])) };
  }
  const solved = bonePoseMatrices(evaluatedArmature(doc, obj));
  for (const [tip, list] of kept) setIKs(arm.bones[tip], list);
  for (const [i, joint] of joints) if (joint) arm.bones[i].ikJoint = joint; else delete arm.bones[i].ikJoint;
  const turned = [...new Set(chains.flatMap((c) => [...c.chain].reverse()))].sort((a, b) => heldDepth(arm, a) - heldDepth(arm, b));
  for (const i of turned) {
    const bone = arm.bones[i];
    const q = new Quaternion();
    intoFrame(boneFrame(arm, i), solved[i]).decompose(new Vector3(), q, new Vector3());
    setBoneQuat(bone, q, bone.pose[rotationKey(bone)]);
  }
}
function heldDepth(arm, i) { let n = 0; for (let p = arm.bones[i].parent; p != null && n < arm.bones.length; p = arm.bones[p].parent) n++; return n; }
