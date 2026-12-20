// Poses kept as assets: { id, name, kind: 'POSE', catalog, pose: { boneName: { mode, pose } }, figure }. They live in the document (doc.poseAssets)
// or in the user's library. `figure` is how the rig stood when it was made, for the picture: six numbers a bone, its head and its tail.
import { Vector3 } from 'three';
import { bonePoseMatrices } from './armature.js';
import { flipSide, mirrorPose, selectBone, shownBones } from './bonekit.js';
import { BBONE_POSE } from './bbone.js';
import { boneQuat, restTurn, rotationKey, setBoneQuat, turnOf } from './bonepose.js';
import { boneLength } from './bonekit.js';
import { newId } from './doc.js';
import { picked, takePose } from './poseedit.js';

const lerp = (a, b, t) => a + (b - a) * t;
const round = (v) => Math.round(v * 1e5) / 1e5;

/** Everything a pose says about a bone, with what it leaves out filled in: an asset says all of it. */
function wholePose(arm, list) {
  const held = takePose(arm, list);
  for (const i of list) {
    const bone = arm.bones[i];
    const { pose } = held[bone.name];
    const key = rotationKey(bone);
    for (const k of ['rotation', 'quaternion', 'axisAngle']) if (k !== key) delete pose[k];
    pose[key] ??= restTurn(key);
    if (bone.bbone) for (const [k, rest] of Object.entries(BBONE_POSE)) pose[k] ??= structuredClone(rest);
  }
  return held;
}
/** The bones of a rig as they stand, in its own space. */
export function figureOf(arm, matrices = bonePoseMatrices(arm)) {
  return arm.bones.flatMap((b, i) => [...new Vector3().setFromMatrixPosition(matrices[i]), ...new Vector3(0, boneLength(b), 0).applyMatrix4(matrices[i])].map(round));
}

/** A pose asset of chosen bones. */
export function makePoseAsset(arm, name, catalog = '', list = picked(arm)) {
  return { id: newId('pose'), name, kind: 'POSE', catalog: catalog || 'Poses', pose: wholePose(arm, list), figure: figureOf(arm) };
}

/** Where each bone of an asset goes in a rig: [index, what it holds] — the other side's bone and its mirrored pose when flipped. */
export function bonesOfAsset(arm, asset, flipped = false) {
  const at = new Map(arm.bones.map((b, i) => [b.name, i]));
  return Object.entries(asset.pose).flatMap(([name, held]) => { const i = at.get(flipped ? flipSide(name) : name); return i === undefined ? [] : [[i, flipped ? { ...held, pose: mirrorPose(held.pose) } : held]]; });
}

/**
 * Brings a rig `factor` of the way to a pose asset: its chosen bones, or all of them where none is chosen. A factor below zero
 * goes to the mirrored pose. `base` is the pose it starts from, by bone. Returns how many bones it moved.
 */
export function blendPoseAsset(arm, asset, { factor = 1, flipped = false, base = null } = {}) {
  const on = new Set(picked(arm));
  const t = Math.abs(factor);
  let n = 0;
  for (const [i, { mode, pose }] of bonesOfAsset(arm, asset, factor < 0 ? !flipped : flipped)) {
    if (on.size && !on.has(i)) continue;
    const bone = arm.bones[i];
    const from = base?.get(i) ?? structuredClone(bone.pose);
    for (const name of ['location', 'scale', ...Object.keys(BBONE_POSE)]) {
      if (pose[name] === undefined) continue;
      const now = from[name] ?? BBONE_POSE[name] ?? (name === 'scale' ? [1, 1, 1] : [0, 0, 0]);
      bone.pose[name] = Array.isArray(now) ? now.map((v, k) => lerp(v, pose[name][k], t)) : lerp(now, pose[name], t);
    }
    const key = rotationKey(bone);
    if (key !== 'quaternion' && rotationKey({ rotationMode: mode }) === key && (mode ?? null) === (bone.rotationMode ?? null)) {
      const now = from[key] ?? restTurn(key);
      bone.pose[key] = now.map((v, k) => lerp(v, pose[key][k], t));
    } else setBoneQuat(bone, boneQuat({ ...bone, pose: from }).slerp(turnOf(pose, mode), t), key === 'rotation' ? null : from[key]);
    n++;
  }
  return n;
}

export const ASSET_CHANGES = ['ADJUST', 'REPLACE', 'ADD', 'REMOVE'];
/** Writes the chosen bones into a pose asset: those it has already, only those, also those, or takes them out. */
export function changePoseAsset(arm, asset, change) {
  const chosen = picked(arm);
  const list = change === 'ADJUST' ? chosen.filter((i) => arm.bones[i].name in asset.pose) : chosen;
  if (!list.length) return 0;
  if (change === 'REMOVE') {
    const gone = list.map((i) => arm.bones[i].name).filter((n) => n in asset.pose);
    if (gone.length === Object.keys(asset.pose).length) return 0;
    for (const n of gone) delete asset.pose[n];
    return gone.length;
  }
  if (change === 'REPLACE') asset.pose = {};
  Object.assign(asset.pose, wholePose(arm, list));
  asset.figure = figureOf(arm);
  return list.length;
}

/** Chooses, or lets go of, the bones a pose asset is about. */
export function selectAssetBones(arm, asset, { select = true, flipped = false } = {}) {
  const shown = new Set(shownBones(arm, 'POSE', true));
  let n = 0;
  for (const [i] of bonesOfAsset(arm, asset, flipped)) if (shown.has(i)) { selectBone(arm.bones[i], select, 'POSE'); n++; }
  return n;
}

/** A figure as solid bones, stood upright in the middle and fitted in a box two units high: for an asset's picture. */
export function figureMesh(figure) {
  const pts = [];
  for (let i = 0; i < figure.length; i += 3) pts.push(new Vector3(figure[i], figure[i + 1], figure[i + 2]));
  const low = new Vector3(Infinity, Infinity, Infinity);
  const high = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const p of pts) { low.min(p); high.max(p); }
  const size = Math.max(high.x - low.x, high.y - low.y, high.z - low.z, 1e-6);
  const mid = low.clone().add(high).multiplyScalar(0.5);
  const verts = [];
  const faces = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const [a, b] = [pts[i], pts[i + 1]].map((p) => p.clone().sub(mid).multiplyScalar(2 / size));
    const along = b.clone().sub(a);
    const length = along.length();
    if (length < 1e-6) continue;
    along.divideScalar(length);
    const side = new Vector3(Math.abs(along.x) < 0.9 ? 1 : 0, Math.abs(along.x) < 0.9 ? 0 : 1, 0).cross(along).normalize();
    const up = along.clone().cross(side);
    const wide = Math.max(0.035, length * 0.1);
    const ring = a.clone().addScaledVector(along, length * 0.12);
    const n = verts.length;
    verts.push([...a], ...[[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, y]) => [...ring.clone().addScaledVector(side, x * wide).addScaledVector(up, y * wide)]), [...b]);
    for (let k = 0; k < 4; k++) faces.push([n, n + 1 + ((k + 1) % 4), n + 1 + k], [n + 5, n + 1 + k, n + 1 + ((k + 1) % 4)]);
  }
  return { verts, faces };
}
