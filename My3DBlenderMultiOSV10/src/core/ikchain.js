// Inverse kinematics of bones: which chains an armature's IK constraints make, where they join into trees, in which order they are solved, and what the
// answer does to the bones. The solving itself is in iksolver.js. Checked against Blender 4.5 (test/unit/rigging.test.js).
import { Matrix4, Quaternion, Vector3 } from 'three';
import { columnSizes } from './bonepose.js';
import { UNIT, flip, inverse, mul, solveJoints } from './iksolver.js';

const DEG = Math.PI / 180;
export const IK_JOINT = { lock: [false, false, false], limit: [false, false, false], min: [-180, -180, -180], max: [180, 180, 180], stiffness: [0, 0, 0], stretch: 0 };
/** What a new IK constraint can be set to; one from before keeps the solver it was made with (it has no `full`). */
export const IK_SETTINGS = { full: true, target: null, subtarget: '', pole: null, poleSubtarget: '', poleAngle: 0, chain: 2, iterations: 500, influence: 1, useTail: true, useStretch: true, useLocation: true, weight: 1, useRotation: false, orientWeight: 1 };

// ─────────────── the IK constraints of a bone: the first in `ik`, the others in `iks`

export const iksOf = (bone) => [...(bone.ik ? [bone.ik] : []), ...(bone.iks ?? [])];
/** Where one is kept, for the paths of F-curves. */
export const ikPath = (k) => (k ? `iks.${k - 1}` : 'ik');
export function addIK(bone, ik) { if (bone.ik) (bone.iks ??= []).push(ik); else bone.ik = ik; return ik; }
export function setIKs(bone, list) { bone.ik = list[0] ?? null; if (list.length > 1) bone.iks = list.slice(1); else delete bone.iks; }
/** Takes one away; keys on those after it move with them. `index` is the bone's, `anim` the armature's. */
export function removeIK(bone, k, anim = null, index = null) {
  const list = iksOf(bone);
  list.splice(k, 1);
  setIKs(bone, list);
  const curves = anim?.fcurves;
  if (!curves || index == null) return;
  const shift = [];
  for (const key of Object.keys(curves)) {
    const m = key.match(/^bones\.(\d+)\.(ik|iks\.(\d+))\.(.*)$/);
    if (!m || Number(m[1]) !== index) continue;
    const at = m[2] === 'ik' ? 0 : Number(m[3]) + 1;
    if (at >= k) { shift.push([at > k ? `bones.${index}.${ikPath(at - 1)}.${m[4]}` : null, curves[key]]); delete curves[key]; }
  }
  for (const [to, curve] of shift) if (to) curves[to] = curve;
}
/** The one that works: the first that is on, has something to follow and some influence. A bone's others wait for it to be turned off. */
export const workingIK = (bone) => iksOf(bone).find((ik) => ik.enabled !== false && (ik.goal || ik.target) && (ik.influence ?? 1) > 0) ?? null;

/** The bones of a chain, tip first. Without its tail in use the owner itself stays as it is. */
export function chainOf(arm, index, ik) {
  const out = [];
  const most = ik.chain > 0 ? ik.chain : Infinity;
  for (let i = ik.useTail === false ? arm.bones[index].parent : index; i != null && out.length < most; i = arm.bones[i].parent) out.push(i);
  return out;
}

/** Bones so that every parent comes before its children and a child's own children come before its sisters. */
export function boneOrder(arm) {
  const below = arm.bones.map(() => []);
  const tops = [];
  arm.bones.forEach((b, i) => (b.parent != null ? below[b.parent] : tops).push(i));
  const out = [];
  const stack = tops.reverse();
  while (stack.length) { const i = stack.pop(); out.push(i); stack.push(...below[i].reverse()); }
  return out;
}

/**
 * The trees to solve: [{ bones (parents first), parents (places in `bones`, -1 for the root), goals: [{ owner, ik, at }], iterations, stretch }]. Chains from
 * the same root share a tree, so that the bones they have in common answer to all of their goals; one that ends inside another chain is solved before it.
 */
export function ikTrees(arm, order = boneOrder(arm)) {
  const roots = new Map();
  for (const owner of order) {
    const ik = workingIK(arm.bones[owner]);
    if (!ik?.full) continue;
    const chain = chainOf(arm, owner, ik).reverse();
    if (!chain.length) continue;
    const trees = roots.get(chain[0]) ?? roots.set(chain[0], []).get(chain[0]);
    const tree = trees.find((t) => t.goals.some((g) => !chain.includes(t.bones[g.at])));
    const [iterations, stretch] = [ik.iterations ?? 500, ik.useStretch !== false];
    if (!tree) { trees.push({ bones: chain, parents: chain.map((_, k) => k - 1), goals: [{ owner, ik, at: chain.length - 1 }], iterations, stretch }); continue; }
    let last = -1;
    for (const i of chain) {
      let at = tree.bones.indexOf(i);
      if (at < 0) { at = tree.bones.push(i) - 1; tree.parents.push(last); }
      last = at;
    }
    // A chain with no bone of its own pulls at the bone that joined the tree last.
    tree.goals.push({ owner, ik, at: tree.bones.length - 1 });
    tree.iterations = Math.max(tree.iterations, iterations);
    tree.stretch = tree.stretch && !stretch;
    trees.splice(trees.indexOf(tree), 1);
    trees.push(tree);
  }
  return roots;
}

// ─────────────── solving

const rowsOf = (m) => { const e = m.elements; const s = columnSizes(m).map((x) => x || 1); return [e[0] / s[0], e[4] / s[1], e[8] / s[2], e[1] / s[0], e[5] / s[1], e[9] / s[2], e[2] / s[0], e[6] / s[1], e[10] / s[2]]; };
const matrixOf = (r) => new Matrix4().set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1);
const spotIn = (back, v) => [back[0] * v.x + back[1] * v.y + back[2] * v.z, back[3] * v.x + back[4] * v.y + back[5] * v.z, back[6] * v.x + back[7] * v.y + back[8] * v.z];
const evened = (m) => rowsOf(matrixOf(m));
const headOf = (m) => new Vector3().setFromMatrixPosition(m);

/**
 * Solves a tree. `poses` are the bones' matrices in armature space, `rests` their rest ones; `goalOf(goal)` gives { goal: a matrix, pole: a point or null }
 * or null. Returns the bones' new ones, parents first: [{ index, matrix }].
 */
export function solveTree(arm, tree, poses, rests, goalOf) {
  const { bones } = tree;
  const of = (i) => arm.bones[i];
  const lengthOf = (i) => Math.hypot(...of(i).tail.map((x, k) => x - of(i).head[k]));
  const tailOf = (i) => new Vector3(0, lengthOf(i), 0).applyMatrix4(poses[i]);
  const toRoot = of(bones[0]).parent == null ? UNIT : inverse(rowsOf(poses[of(bones[0]).parent]));
  const root = headOf(poses[bones[0]]);
  const joints = bones.map((i, k) => {
    const bone = of(i);
    const joint = { ...IK_JOINT, ...bone.ikJoint };
    const back = bone.parent == null ? UNIT : inverse(rowsOf(poses[bone.parent]));
    const rest = bone.parent == null ? rowsOf(rests[i]) : mul(flip(rowsOf(rests[bone.parent])), rowsOf(rests[i]));
    const start = k ? spotIn(back, headOf(poses[i]).sub(tailOf(bone.parent))) : [0, 0, 0]; // a size a parent hands down may lean, so that its inverse is not its transpose
    return {
      start, rest, basis: mul(flip(rest), mul(back, rowsOf(poses[i]))), length: lengthOf(i) * columnSizes(poses[i])[1], parent: tree.parents[k],
      free: joint.lock.map((x) => !x), weight: joint.stiffness.map((s) => 1 - Math.min(0.99, Math.max(0, s))), limit: joint.limit,
      min: joint.min.map((x) => x * DEG), max: joint.max.map((x) => x * DEG),
      slide: tree.stretch && joint.stretch > 0 ? Math.max(0.01, joint.stretch ** 2) : null,
    };
  });
  // With a pole, influence works on the answer; without one, on the goal.
  let share = 1;
  let poled = false;
  let pole = null;
  const goals = [];
  for (const g of tree.goals) {
    const at = goalOf(g);
    if (!at) continue;
    const { ik } = g;
    const tip = bones[g.at];
    const spot = headOf(at.goal);
    let turn = rowsOf(at.goal);
    if (at.pole) { poled = true; share = ik.influence ?? 1; } else if (!poled && (ik.influence ?? 1) !== 1) {
      const k = ik.influence;
      spot.lerp(tailOf(tip), 1 - k);
      const [a, b] = [turn, rowsOf(poses[tip])].map((r) => new Quaternion().setFromRotationMatrix(matrixOf(r)));
      turn = rowsOf(new Matrix4().makeRotationFromQuaternion(a.slerp(b, 1 - k)));
    }
    const near = spotIn(toRoot, spot.sub(root));
    const move = ik.useLocation !== false && (ik.weight ?? 1) > 0;
    if (move && at.pole) pole = { joint: g.at, goal: near, spot: spotIn(toRoot, at.pole.clone().sub(root)), angle: (ik.poleAngle ?? 0) * DEG };
    goals.push({ joint: g.at, spot: move ? near : null, weight: ik.weight ?? 1, turn: ik.useRotation ? evened(mul(toRoot, turn)) : null, turnWeight: ik.orientWeight ?? 1 });
  }
  if (!goals.length) return [];
  const answer = solveJoints(joints, goals, pole, tree.iterations);
  const stretched = answer.map(({ long }, k) => (joints[k].slide != null && joints[k].length > 0 ? long / joints[k].length : 1));
  const made = new Map();
  return answer.map(({ change }, k) => {
    const i = bones[k];
    const above = tree.parents[k] >= 0 ? stretched[tree.parents[k]] : 1;
    const by = above ? stretched[k] / above : 1;
    let turn = change.map((x) => x * by);
    if (poled && share !== 1) {
      const m = matrixOf(turn);
      const part = new Quaternion().slerp(new Quaternion().setFromRotationMatrix(matrixOf(rowsOf(m))), share);
      turn = mul(rowsOf(new Matrix4().makeRotationFromQuaternion(part)), columnSizes(m).flatMap((s, c) => [0, 1, 2].map((n) => (n === c ? 1 + (s - 1) * share : 0))));
    }
    // Each bone goes along with its parent and then turns, keeping the sizes it had before the turn.
    const { parent } = of(i);
    const along = made.has(parent) ? made.get(parent).clone().multiply(poses[parent].clone().invert()).multiply(poses[i]) : poses[i].clone();
    const size = columnSizes(along);
    const matrix = along.clone().scale(new Vector3(...size.map((x) => (x ? 1 / x : 1)))).multiply(matrixOf(turn)).scale(new Vector3(...size));
    const now = columnSizes(matrix);
    const thick = [0, 2].map((c) => (Math.hypot(turn[c], turn[3 + c], turn[6 + c]) * size[c]) / (now[c] || 1));
    matrix.scale(new Vector3(thick[0], 1, thick[1]));
    made.set(i, matrix);
    return { index: i, matrix, change };
  });
}
