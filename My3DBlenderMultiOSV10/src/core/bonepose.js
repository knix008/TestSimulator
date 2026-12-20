// How a bone's pose is said and what it takes over from its parent: rotation modes, connected bones, inherited turn and size.
// A bone without a setting does what bones did before there was one. Checked against Blender 4.5 (test/unit/rigging.test.js).
import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';

const DEG = Math.PI / 180;

export const ROTATION_MODES = ['QUATERNION', 'XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX', 'AXIS_ANGLE'];
export const INHERIT_SCALES = ['FULL', 'FIX_SHEAR', 'ALIGNED', 'AVERAGE', 'NONE', 'NONE_LEGACY'];

// ─────────────── the turn of a bone's pose

/** Where a bone's turn is kept: 'rotation' (degrees), 'quaternion' [w, x, y, z] or 'axisAngle' [degrees, x, y, z]. */
export const rotationKey = (bone) => (bone.rotationMode === 'QUATERNION' ? 'quaternion' : bone.rotationMode === 'AXIS_ANGLE' ? 'axisAngle' : 'rotation');
/** three.js names the order the other way round; a bone without a mode turns about Z first. */
const threeOrder = (mode) => (mode && mode !== 'QUATERNION' && mode !== 'AXIS_ANGLE' ? [...mode].reverse().join('') : 'XYZ');
export const restTurn = (key) => (key === 'quaternion' ? [1, 0, 0, 0] : key === 'axisAngle' ? [0, 0, 1, 0] : [0, 0, 0]);

/** The turn of a pose ({ rotation | quaternion | axisAngle }) read in a bone's mode. */
export function turnOf(pose, mode) {
  if (mode === 'QUATERNION') { const [w, x, y, z] = pose.quaternion ?? [1, 0, 0, 0]; const q = new Quaternion(x, y, z, w); return q.lengthSq() > 1e-20 ? q.normalize() : q.identity(); }
  if (mode === 'AXIS_ANGLE') { const [a, x, y, z] = pose.axisAngle ?? [0, 0, 1, 0]; const axis = new Vector3(x, y, z); return axis.lengthSq() > 1e-20 ? new Quaternion().setFromAxisAngle(axis.normalize(), a * DEG) : new Quaternion(); }
  const r = pose.rotation ?? [0, 0, 0];
  return new Quaternion().setFromEuler(new Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG, threeOrder(mode)));
}
export const boneQuat = (bone) => turnOf(bone.pose, bone.rotationMode);

const wrap = (a) => a - 360 * Math.round(a / 360);
/** A turn as a mode says it; of the ways to say it, the one nearest to `like`. */
export function turnAs(q, mode, like = null) {
  if (mode === 'QUATERNION') { const v = [q.w, q.x, q.y, q.z]; return like && v.reduce((s, x, k) => s + x * like[k], 0) < 0 ? v.map((x) => -x) : v; }
  if (mode === 'AXIS_ANGLE') {
    const w = Math.max(-1, Math.min(1, q.w));
    const s = Math.sqrt(1 - w * w);
    return s < 1e-9 ? [0, ...(like?.slice(1) ?? [0, 1, 0])] : [(2 * Math.acos(w)) / DEG, q.x / s, q.y / s, q.z / s];
  }
  const order = threeOrder(mode);
  const e = new Euler().setFromQuaternion(q, order);
  const a = [e.x, e.y, e.z].map((x) => x / DEG);
  if (!like) return a;
  // The same turn the other way about the middle axis.
  const middle = 'XYZ'.indexOf(order[1]);
  const b = a.map((x, k) => (k === middle ? 180 - x : x + 180));
  const near = (v) => v.map((x, k) => like[k] + wrap(x - like[k]));
  const far = (v) => v.reduce((s, x, k) => s + Math.abs(x - like[k]), 0);
  const [p, r] = [near(a), near(b)];
  return far(r) < far(p) - 1e-6 ? r : p;
}
/** Writes a turn into a bone's pose, in its own mode. */
export function setBoneQuat(bone, q, like = null) { bone.pose[rotationKey(bone)] = turnAs(q, bone.rotationMode, like); }
/** A bone's pose set from a matrix relative to its rest. */
export function setBasis(bone, m, like = null) {
  const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
  m.decompose(p, q, s);
  // A leaning matrix gives a turn that is not of length one.
  q.normalize();
  bone.pose = { ...bone.pose, location: p.toArray(), scale: s.toArray() };
  setBoneQuat(bone, q, like);
}
/** A bone's own change from rest. A connected bone stays at its parent's tail. */
export const basisOf = (bone) => new Matrix4().compose(bone.connected && bone.parent != null ? new Vector3() : new Vector3(...bone.pose.location), boneQuat(bone), new Vector3(...bone.pose.scale));
export const clonePose = (pose) => Object.fromEntries(Object.entries(pose).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]));

// ─────────────── frames

/** The shortest turn from +Y onto a direction, then a roll about it (radians): X and Z of the frame. */
export function rolledFrame(y, roll) {
  const [ax, ay, az] = [y.x, y.y, y.z];
  let theta = 1 + ay;
  const alt = ax * ax + az * az;
  let x;
  if (theta > 6.1e-3 || alt > 2.5e-4) {
    if (theta <= 6.1e-3) theta = alt * 0.5 + alt * alt * 0.125;
    x = new Vector3(1 - (ax * ax) / theta, -ax, (-ax * az) / theta);
  } else x = new Vector3(-1, 0, 0);
  x.applyAxisAngle(y, roll).normalize();
  return { x, z: new Vector3().crossVectors(x, y) };
}

const column = (m, k) => new Vector3().setFromMatrixColumn(m, k);
const setColumn = (m, k, v) => { const e = m.elements; e[k * 4] = v.x; e[k * 4 + 1] = v.y; e[k * 4 + 2] = v.z; };
export const columnSizes = (m) => [0, 1, 2].map((k) => column(m, k).length());
const scaleColumns = (m, s) => { const e = m.elements; for (let k = 0; k < 3; k++) for (let r = 0; r < 3; r++) e[k * 4 + r] *= s[k]; return m; };
const unitColumns = (m) => scaleColumns(m, columnSizes(m).map((x) => (x > 1e-12 ? 1 / x : 1)));
/** The axes made square to each other: Y stays and the others give way alike; their lengths become one, or shrink so that the volume stays. */
export function squareAxes(m, unit) {
  const y = column(m, 1).normalize();
  const flat = (k) => { const v = column(m, k); return v.addScaledVector(y, -v.dot(y)); };
  let [x, z] = [flat(0), flat(2)];
  const size = [x.length(), z.length()];
  if (size[0] < 1e-12 || size[1] < 1e-12) return m;
  x.normalize(); z.normalize();
  const less = Math.sqrt(Math.sqrt(Math.max(0, 1 - x.dot(z) ** 2)));
  const [sum, gap] = [x.clone().add(z).normalize(), x.clone().sub(z).normalize()];
  [x, z] = [sum.clone().add(gap).normalize(), sum.sub(gap).normalize()];
  if (!unit) { x.multiplyScalar(size[0] * less); z.multiplyScalar(size[1] * less); } else setColumn(m, 1, y);
  setColumn(m, 0, x); setColumn(m, 2, z);
  return m;
}

/** Sizes of the axes, made smaller alike so that together they span what a leaning frame does. */
function trueSizes(m) { const s = columnSizes(m); const all = s[0] * s[1] * s[2]; const k = all > 1e-20 ? Math.cbrt(Math.abs(new Matrix3().setFromMatrix4(m).determinant()) / all) : 1; return s.map((x) => x * k); }

const plainParent = (bone) => bone.inheritRotation !== false && (bone.inheritScale ?? 'FULL') === 'FULL' && bone.localLocation !== false;
/**
 * What a parent hands down: `turn` carries the bone's own turn and size into the armature, `spot` its location; `after` is a size put on the axes at the end.
 * `rest` and `parentRest` are the rest matrices, `parentPose` the parent's matrix as posed (all null for a bone without a parent).
 */
export function parentFrame(bone, rest, parentRest, parentPose) {
  if (!parentRest) {
    if (bone.localLocation !== false) return { turn: rest, spot: rest, after: null };
    return { turn: rest, spot: new Matrix4().setPosition(column(rest, 3)), after: null };
  }
  const offset = parentRest.clone().invert().multiply(rest);
  const whole = parentPose.clone().multiply(offset);
  if (plainParent(bone)) return { turn: whole, spot: whole, after: null };
  const how = bone.inheritScale ?? 'FULL';
  const turns = bone.inheritRotation !== false;
  let after = null;
  let turn;
  if (turns && how === 'FULL') turn = whole.clone();
  else {
    let base;
    if (turns) {
      base = parentPose.clone();
      if (how === 'NONE_LEGACY') unitColumns(base);
      else if (how !== 'FIX_SHEAR') squareAxes(base, true);
    } else {
      base = parentRest.clone();
      if (how === 'FULL') scaleColumns(base, columnSizes(parentPose));
      if (how === 'FIX_SHEAR') scaleColumns(base, trueSizes(parentPose));
    }
    if (how === 'AVERAGE') scaleColumns(base, new Array(3).fill(Math.cbrt(Math.abs(new Matrix3().setFromMatrix4(parentPose).determinant()))));
    if (how === 'ALIGNED') after = turns ? columnSizes(squareAxes(parentPose.clone(), false)) : trueSizes(parentPose);
    turn = base.multiply(offset);
    if (how === 'FIX_SHEAR') squareAxes(turn, false);
  }
  const spot = bone.localLocation === false ? parentPose.clone().setPosition(column(whole, 3)) : whole;
  return { turn, spot, after };
}
/** Where a bone stands in its armature, from its own change from rest. */
export function outOfFrame({ turn, spot, after }, basis) {
  const m = turn.clone().multiply(basis);
  if (after) scaleColumns(m, after);
  return m.setPosition(column(basis, 3).applyMatrix4(spot));
}
/** The change from rest that puts a bone where `m` says. */
export function intoFrame({ turn, spot, after }, m) {
  const out = m.clone();
  if (after) scaleColumns(out, after.map((x) => (Math.abs(x) > 1e-12 ? 1 / x : 1)));
  const at = column(m, 3).applyMatrix4(spot.clone().invert());
  return turn.clone().invert().multiply(out).setPosition(at);
}
