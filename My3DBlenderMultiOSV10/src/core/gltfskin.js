// Skeletons of a glTF file: which nodes are bones, where the bones rest, and how keys on a joint become a pose of its bone.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { createBone, rollFromAxes } from './armature.js';
import { freeName } from './opprops.js';

/** From the file's axes (Y up) to this program's (Z up), and back. */
export const TO_FILE = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
export const FROM_FILE = new Matrix4().copy(TO_FILE).invert();
const zero = (x) => (Math.abs(x) < 1e-10 ? 0 : x);
/** A matrix in a file's own parts. */
export function partsOf(m) {
  const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
  m.decompose(p, q, s);
  return { translation: p.toArray().map(zero), rotation: q.toArray().map(zero), scale: s.toArray().map((x) => (Math.abs(x - 1) < 1e-7 ? 1 : x)) };
}
export const STILL = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
const SHORT = 0.004;
const ONE = new Quaternion();
/** Along this program's own Y, where nothing says which way. */
const AHEAD = new Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);

/** roleOf[node]: 'bone', 'rig' (carries bones) or null; rigOf[node]: the node of a bone's rig, -1 for bones that hang on nothing. */
export function skeletons(json, parentOf) {
  const roleOf = new Array(parentOf.length).fill(null);
  const rigOf = new Array(parentOf.length).fill(null);
  const path = (i) => { const out = []; for (let at = i; at >= 0 && out.length <= parentOf.length; at = parentOf[at]) out.push(at); return out.reverse(); };
  for (const skin of json.skins ?? []) {
    const paths = skin.joints.map(path);
    let deep = -1;
    for (let k = 0; paths[0] && k < paths[0].length && paths.every((p) => p[k] === paths[0][k]); k++) deep = paths[0][k];
    if (deep >= 0 && skin.joints.includes(deep)) deep = parentOf[deep];
    for (const j of skin.joints) for (let at = j; at >= 0 && at !== deep; at = parentOf[at]) roleOf[at] = 'bone';
  }
  const rigs = new Set();
  roleOf.forEach((role, i) => {
    if (role !== 'bone') return;
    let at = i;
    while (at >= 0 && roleOf[at] === 'bone') at = parentOf[at];
    rigOf[i] = at;
    rigs.add(at);
  });
  for (const i of rigs) if (i >= 0) roleOf[i] = 'rig';
  return { roleOf, rigOf, rigs, skinRig: (json.skins ?? []).map((s) => rigOf[s.joints[0]] ?? -1), nameOf: (rig) => json.skins.find((s) => s.name && rigOf[s.joints[0]] === rig)?.name };
}

/** The turn by whole quarters that is nearest. */
function squared(q) {
  const m = new Matrix4().makeRotationFromQuaternion(q).elements;
  let [best, most] = [null, -Infinity];
  for (const [a, b, c, odd] of [[0, 1, 2, 0], [0, 2, 1, 1], [1, 0, 2, 1], [1, 2, 0, 0], [2, 0, 1, 0], [2, 1, 0, 1]]) for (let bits = 0; bits < 8; bits++) {
    const signs = [bits & 1 ? -1 : 1, bits & 2 ? -1 : 1, bits & 4 ? -1 : 1];
    if (signs[0] * signs[1] * signs[2] * (odd ? -1 : 1) < 0) continue;
    const score = m[a] * signs[0] + m[4 + b] * signs[1] + m[8 + c] * signs[2];
    if (score > most + 1e-9) { most = score; best = [[a, signs[0]], [b, signs[1]], [c, signs[2]]]; }
  }
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(...best.map(([at, sign]) => new Vector3().setComponent(at, sign))));
}

/**
 * The bones of every rig. `local[node]` = { t, r, s }; `set`: guess_original_bind_pose, bone_heuristic. Returns
 *   build(rig) → bones, of(node) → its bone, pose(node) → { index, translation, slope, rotation, scale } turning a joint's values into its bone's,
 *   toJoint(node) → from the bone's frame to the joint's, and skinning(skin) → { names(), matrices } putting its vertices where they rest.
 */
export function boneMaker(json, read, local, parentOf, roleOf, set) {
  const { nodes = [] } = json;
  const joints = roleOf.map((r, i) => (r === 'bone' ? i : -1)).filter((i) => i >= 0);
  const inverses = (json.skins ?? []).map((skin) => { const list = skin.inverseBindMatrices != null ? read(skin.inverseBindMatrices) : null; return skin.joints.map((_, n) => (list ? new Matrix4().fromArray(list, n * 16) : new Matrix4())); });
  // Where each rests in the one above it, in the file's axes. A bone has no size of its own at rest.
  const rest = new Map(joints.map((i) => [i, { t: new Vector3(...local[i].t), r: new Quaternion(...local[i].r) }]));
  if (set.guess_original_bind_pose) {
    const bound = new Map();
    (json.skins ?? []).forEach((skin, k) => skin.joints.forEach((j, n) => { if (!bound.has(j)) bound.set(j, inverses[k][n]); }));
    for (const i of joints) {
      const mine = bound.get(i);
      const above = bound.get(parentOf[i]) ?? (roleOf[parentOf[i]] === 'bone' ? null : new Matrix4());
      if (!mine || !above || !mine.determinant()) continue;
      const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
      above.clone().multiply(mine.clone().invert()).decompose(p, q, s);
      if ([...p.toArray(), ...q.toArray()].every(Number.isFinite)) rest.set(i, { t: p, r: q });
    }
  }
  const kids = new Map(joints.map((i) => [i, (nodes[i].children ?? []).filter((c) => roleOf[c] === 'bone' && parentOf[c] === i)]));
  const sorted = [];
  const go = (i) => { sorted.push(i); kids.get(i).forEach(go); };
  joints.filter((i) => roleOf[parentOf[i]] !== 'bone').forEach(go);
  const [turn, length, whole] = [new Map(), new Map(), new Map()];
  for (const i of sorted) {
    const reach = kids.get(i).map((c) => rest.get(c).t).filter((t) => t.length() >= SHORT);
    const up = parentOf[i];
    length.set(i, reach.length ? Math.min(...reach.map((t) => t.length())) : length.get(up) ?? 1);
    let q = ONE;
    if (set.bone_heuristic === 'TEMPERANCE' || set.bone_heuristic === 'FORTUNE') {
      const middle = reach.reduce((sum, t) => sum.add(t), new Vector3());
      if (reach.length && middle.length() > 1e-9) q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), middle.normalize());
      else q = turn.get(up) ?? AHEAD;
      if (set.bone_heuristic === 'TEMPERANCE') q = squared(q);
    }
    turn.set(i, q);
    const own = new Matrix4().compose(rest.get(i).t, rest.get(i).r, new Vector3(1, 1, 1));
    whole.set(i, whole.has(up) ? whole.get(up).clone().multiply(own) : own);
  }
  const rigOf = (i) => { let at = i; while (at >= 0 && roleOf[at] === 'bone') at = parentOf[at]; return at; };
  const where = new Map();
  const made = new Map();
  const names = new Map();
  for (const key of new Set(sorted.map(rigOf))) { const taken = []; for (const i of sorted) if (rigOf(i) === key) { names.set(i, freeName(taken, nodes[i].name || `Node_${i}`)); taken.push(names.get(i)); } }

  function pose(i) {
    const { t: at, r } = rest.get(i);
    const q = turn.get(i);
    const back = q.clone().invert().multiply(r.clone().invert());
    const v = new Vector3();
    const slope = (t) => v.set(...t).applyQuaternion(back).toArray();
    const axes = [0, 1, 2].map((k) => new Vector3().setComponent(k, 1).applyQuaternion(q).toArray());
    return {
      index: where.get(i), slope,
      translation: (t) => v.set(...t).sub(at).applyQuaternion(back).toArray(),
      rotation: (x) => { const p = back.clone().multiply(new Quaternion(...x)).multiply(q); return [p.w, p.x, p.y, p.z]; },
      scale: (s) => axes.map((a) => a[0] ** 2 * s[0] + a[1] ** 2 * s[1] + a[2] ** 2 * s[2]),
    };
  }
  return {
    build: (key) => sorted.filter((i) => rigOf(i) === key).map((i, n) => {
      const m = FROM_FILE.clone().multiply(whole.get(i)).multiply(new Matrix4().makeRotationFromQuaternion(turn.get(i)));
      const head = new Vector3().setFromMatrixPosition(m);
      const tail = head.clone().addScaledVector(new Vector3().setFromMatrixColumn(m, 1).normalize(), length.get(i));
      where.set(i, n);
      const bone = { ...createBone(names.get(i), head.toArray(), tail.toArray(), where.get(parentOf[i]) ?? null), useRoll: true, rotationMode: 'QUATERNION' };
      bone.roll = rollFromAxes(bone.head, bone.tail, new Vector3().setFromMatrixColumn(m, 0).toArray());
      const p = pose(i);
      bone.pose = { location: p.translation(local[i].t), rotation: [0, 0, 0], quaternion: p.rotation(local[i].r), scale: p.scale(local[i].s) };
      if (nodes[i].extras && typeof nodes[i].extras === 'object') bone.customProps = { ...nodes[i].extras };
      made.set(i, bone);
      return bone;
    }),
    of: (i) => made.get(i), pose,
    toJoint: (i) => new Matrix4().makeRotationFromQuaternion(turn.get(i)).invert().multiply(TO_FILE),
    skinning: (skin) => ({
      names: json.skins[skin].joints.map((j) => names.get(j) ?? `Node_${j}`),
      matrices: json.skins[skin].joints.map((j, n) => (whole.get(j) ?? new Matrix4()).clone().multiply(inverses[skin][n])),
    }),
  };
}
