// What constraints do to a transform, for objects (doc.js) and for bones (armature.js) alike. Each works on the owner's matrix in the space it is
// told to, on the target's in another, and its influence blends the result with what was there. Angles of settings are in degrees.
// A constraint from before spaces could be chosen has no `ownerSpace` and is worked out where it always was, in the two files above.
// Checked against Blender 4.5 over some 860 constraints.
import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';

const DEG = Math.PI / 180;
const AXES = ['X', 'Y', 'Z'];
export const SIGNED_AXES = ['X', 'Y', 'Z', '-X', '-Y', '-Z'];
export const EULER_ORDERS = ['AUTO', 'XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX'];
const ROTATION_READINGS = [...EULER_ORDERS, 'QUATERNION', 'SWING_TWIST_X', 'SWING_TWIST_Y', 'SWING_TWIST_Z'];
export const MIX_TRANSFORMS = ['REPLACE', 'BEFORE_FULL', 'BEFORE', 'BEFORE_SPLIT', 'AFTER_FULL', 'AFTER', 'AFTER_SPLIT'];

// ─────────────── settings

const on = (def = true) => ({ def });
/** For those that always work in the world: says that the constraint has all its settings. */
const inWorld = { ownerSpace: { def: 'WORLD', hidden: true } };
const each = (make) => Object.assign({}, ...AXES.map(make));
const share = { influence: { def: 1, min: 0, max: 1, step: 0.05 } };
const target = (kind = true) => ({ target: { def: null, object: kind }, subtarget: { def: '', bone: 'target', groups: true, when: (c) => Boolean(c.target) } });
const headTail = { headTail: { def: 0, min: 0, max: 1, step: 0.05, when: (c) => Boolean(c.subtarget) } };
const custom = { spaceObject: { def: null, object: true, when: (c) => c.ownerSpace === 'CUSTOM' || c.targetSpace === 'CUSTOM' }, spaceBone: { def: '', bone: 'spaceObject', when: (c) => Boolean(c.spaceObject) && (c.ownerSpace === 'CUSTOM' || c.targetSpace === 'CUSTOM') } };
const OBJECT_SPACES = ['WORLD', 'CUSTOM', 'LOCAL'];
const BONE_SPACES = ['WORLD', 'CUSTOM', 'POSE', 'LOCAL_WITH_PARENT', 'LOCAL'];
/** The space the owner is in, and the target, for a bone or an object. */
const spaces = (bone, { owner = bone ? 'POSE' : 'WORLD', both = false } = {}) => ({
  ownerSpace: { def: owner, options: bone ? BONE_SPACES : OBJECT_SPACES },
  ...(both ? { targetSpace: { def: bone ? 'POSE' : 'WORLD', options: ['WORLD', 'CUSTOM', 'POSE', 'LOCAL_WITH_PARENT', 'LOCAL', 'LOCAL_OWNER_ORIENT'] } } : {}), ...custom,
});
const range = (name, lo, hi) => each((a) => ({ [`${name}Min${a}`]: { def: lo, step: 0.1 }, [`${name}Max${a}`]: { def: hi, step: 0.1 } }));
const limits = (lo, hi, step = 0.1) => each((a, k) => ({ [`useMin${a}`]: on(), [`min${a}`]: { def: Array.isArray(lo) ? lo[k] : lo, step, when: (c) => c[`useMin${a}`] }, [`useMax${a}`]: on(), [`max${a}`]: { def: hi, step, when: (c) => c[`useMax${a}`] } }));
const channels = { ...each((a) => ({ [`use${a}`]: on() })), ...each((a) => ({ [`invert${a}`]: on(false) })) };

/** The settings of each kind, for a bone or an object. Kinds without an entry here have the ones their own file gives them. */
export const constraintProps = (bone) => ({
  COPY_LOCATION: { ...target(), ...headTail, ...channels, useOffset: on(false), ...spaces(bone, { both: true }), ...share },
  COPY_ROTATION: { ...target(), eulerOrder: { def: 'AUTO', options: EULER_ORDERS }, ...channels, mix: { def: 'REPLACE', options: ['REPLACE', 'ADD', 'BEFORE', 'AFTER', 'OFFSET'] }, ...spaces(bone, { both: true }), ...share },
  COPY_SCALE: { ...target(), ...each((a) => ({ [`use${a}`]: on() })), power: { def: 1, step: 0.1 }, uniform: on(false), useOffset: on(false), addScale: { ...on(false), when: (c) => c.useOffset }, ...spaces(bone, { both: true }), ...share },
  COPY_TRANSFORMS: { ...target(), ...headTail, removeShear: on(false), mix: { def: 'REPLACE', options: MIX_TRANSFORMS }, ...spaces(bone, { both: true }), ...share },
  TRACK_TO: { ...target(), ...headTail, axis: { def: bone ? 'Y' : '-Z', options: SIGNED_AXES }, up: { def: bone ? 'Z' : 'Y', options: AXES }, useTargetZ: on(false), ...spaces(bone, { both: true }), ...share },
  DAMPED_TRACK: { ...target(), ...headTail, axis: { def: bone ? 'Y' : '-Z', options: SIGNED_AXES }, ...inWorld, ...share },
  LOCKED_TRACK: { ...target(), ...headTail, axis: { def: 'Y', options: SIGNED_AXES }, lock: { def: 'Z', options: AXES }, ...inWorld, ...share },
  LIMIT_LOCATION: { ...(bone ? limits(-1, 1) : limits([-10, -10, 0], 10)), ...spaces(bone, { owner: bone ? 'LOCAL' : 'WORLD' }), ...share },
  LIMIT_ROTATION: {
    ...each((a) => ({ [`use${a}`]: on(), [`min${a}`]: { def: -45, step: 5, when: (c) => c[`use${a}`] }, [`max${a}`]: { def: 45, step: 5, when: (c) => c[`use${a}`] } })), eulerOrder: { def: 'AUTO', options: EULER_ORDERS }, plainLimit: on(false), ...spaces(bone, { owner: bone ? 'LOCAL' : 'WORLD' }), ...share,
  },
  LIMIT_SCALE: { ...limits(0.5, 2), ...spaces(bone), ...share },
  LIMIT_DISTANCE: { ...target(), ...headTail, distance: { def: 5, min: 0, step: 0.1 }, limitMode: { def: 'INSIDE', options: ['INSIDE', 'OUTSIDE', 'ONSURFACE'] }, ...spaces(bone, { both: true }), ...share },
  CHILD_OF: { ...target(), ...each((a) => ({ [`useLocation${a}`]: on() })), ...each((a) => ({ [`useRotation${a}`]: on() })), ...each((a) => ({ [`useScale${a}`]: on() })), inverse: { def: null, hidden: true }, ...inWorld, ...share },
  FLOOR: { ...target(), offset: { def: 0, step: 0.1 }, side: { def: 'Z', options: SIGNED_AXES }, useRotation: on(false), ...spaces(bone, { both: true }), ...share },
  STRETCH_TO: {
    ...target(), ...headTail, rest: { def: bone ? 0 : 1, min: 0, step: 0.1 }, volumeMode: { def: 'VOLUME_XZX', options: ['VOLUME_XZX', 'VOLUME_X', 'VOLUME_Z', 'NO_VOLUME'] }, keepAxis: { def: 'PLANE_X', options: ['PLANE_X', 'PLANE_Z', 'SWING_Y'] },
    bulge: { def: 1, min: 0, max: 100, step: 0.1 }, useBulgeMin: on(false), bulgeMin: { def: 1, min: 0, max: 1, step: 0.05, when: (c) => c.useBulgeMin }, useBulgeMax: on(false), bulgeMax: { def: 1, min: 1, max: 100, step: 0.1, when: (c) => c.useBulgeMax }, bulgeSmooth: { def: 0, min: 0, max: 1, step: 0.05, when: (c) => c.useBulgeMin || c.useBulgeMax }, ...inWorld, ...share,
  },
  MAINTAIN_VOLUME: { mode: { def: 'FREE_AXIS', options: ['FREE_AXIS', 'STRICT', 'UNIFORM', 'SINGLE_AXIS'] }, axis: { def: 'Y', options: AXES }, volume: { def: 1, min: 0.001, step: 0.1 }, ...spaces(bone), ...share },
  PIVOT: { ...target(), ...headTail, ...each((a) => ({ [`offset${a}`]: { def: 0, step: 0.1 } })), useRelative: { ...on(false), when: (c) => !c.target }, rotationRange: { def: 'ALWAYS', options: ['ALWAYS', '-X', '-Y', '-Z', 'X', 'Y', 'Z'] }, ...inWorld, ...share },
  FOLLOW_PATH: { target: { def: null, object: 'CURVE' }, offset: { def: 0, min: 0, max: 1, step: 0.01 }, followCurve: on(), axis: { def: 'Y', options: SIGNED_AXES, when: (c) => c.followCurve }, up: { def: 'Z', options: AXES, when: (c) => c.followCurve }, useRadius: on(false), ...inWorld, ...share },
  CLAMP_TO: { target: { def: null, object: 'CURVE' }, mainAxis: { def: 'NEAREST', options: ['NEAREST', 'AUTO', ...AXES] }, cyclic: { ...on(false), when: (c) => c.mainAxis !== 'NEAREST' }, ...inWorld, ...share },
  TRANSFORMATION: {
    ...target(), extrapolate: on(false), fromType: { def: 'LOCATION', options: ['LOCATION', 'ROTATION', 'SCALE'] }, fromRotation: { def: 'AUTO', options: ROTATION_READINGS, when: (c) => c.fromType === 'ROTATION' }, ...range('from', 0, 1),
    toType: { def: 'LOCATION', options: ['LOCATION', 'ROTATION', 'SCALE'] }, ...each((a) => ({ [`map${a}`]: { def: a, options: AXES } })), eulerOrder: { def: 'AUTO', options: EULER_ORDERS, when: (c) => c.toType === 'ROTATION' }, ...range('to', 0, 1),
    mixLocation: { def: 'ADD', options: ['ADD', 'REPLACE'], when: (c) => c.toType === 'LOCATION' }, mixRotation: { def: bone ? 'BEFORE' : 'ADD', options: ['ADD', 'REPLACE', 'BEFORE', 'AFTER'], when: (c) => c.toType === 'ROTATION' }, mixScale: { def: 'REPLACE', options: ['REPLACE', 'MULTIPLY'], when: (c) => c.toType === 'SCALE' },
    ...spaces(bone, { owner: bone ? 'LOCAL' : 'WORLD', both: true }), ...(bone ? { targetSpace: { def: 'WORLD', options: ['WORLD', 'CUSTOM', 'POSE', 'LOCAL_WITH_PARENT', 'LOCAL', 'LOCAL_OWNER_ORIENT'] } } : {}), ...share,
  },
  SHRINKWRAP: {
    target: { def: null, object: 'MESH' }, mode: { def: 'NEAREST_SURFACE', options: ['NEAREST_SURFACE', 'PROJECT', 'NEAREST_VERTEX', 'TARGET_PROJECT'] }, wrap: { def: 'ON_SURFACE', options: ['ON_SURFACE', 'INSIDE', 'OUTSIDE', 'OUTSIDE_SURFACE', 'ABOVE_SURFACE'], when: (c) => c.mode !== 'NEAREST_VERTEX' }, distance: { def: 0, step: 0.05 },
    axis: { def: '-Z', options: SIGNED_AXES, when: (c) => c.mode === 'PROJECT' }, axisSpace: { def: bone ? 'LOCAL' : 'WORLD', options: (bone ? BONE_SPACES : OBJECT_SPACES).filter((space) => space !== 'CUSTOM'), when: (c) => c.mode === 'PROJECT' }, limit: { def: 0, min: 0, step: 0.1, when: (c) => c.mode === 'PROJECT' }, opposite: { ...on(false), when: (c) => c.mode === 'PROJECT' },
    cull: { def: 'OFF', options: ['OFF', 'FRONT', 'BACK'], when: (c) => c.mode === 'PROJECT' }, invertCull: { ...on(false), when: (c) => c.mode === 'PROJECT' && c.opposite && c.cull !== 'OFF' }, trackNormal: { ...on(false), when: (c) => c.mode !== 'NEAREST_VERTEX' }, trackAxis: { def: 'X', options: SIGNED_AXES, when: (c) => c.trackNormal },
    ...inWorld, ...share,
  },
  CAMERA_SOLVER: { clip: { def: '', choices: 'clips' }, ...inWorld, ...share },
  OBJECT_SOLVER: { clip: { def: '', choices: 'clips' }, object: { def: '', choices: 'trackingObjects' }, camera: { def: null, object: 'CAMERA' }, ...inWorld, ...share },
  FOLLOW_TRACK: {
    clip: { def: '', choices: 'clips' }, object: { def: '', choices: 'trackingObjects' }, track: { def: '', choices: 'tracks' }, camera: { def: null, object: 'CAMERA' }, use3D: on(false),
    frameMethod: { def: 'STRETCH', options: ['STRETCH', 'FIT', 'CROP'], when: (c) => !c.use3D }, undistorted: { ...on(false), when: (c) => !c.use3D }, depthObject: { def: null, object: 'MESH', when: (c) => !c.use3D }, depth: { def: 0, min: 0, step: 0.5, when: (c) => !c.use3D && c.depth > 0 }, ...inWorld, ...share,
  },
  ARMATURE: { targets: { def: [], list: true }, preserveVolume: on(false), envelopes: on(false), ...(bone ? { currentLocation: { ...on(false), when: (c) => c.envelopes } } : {}), ...inWorld, ...share },
});

/** The bones an Armature constraint follows when they are named one by one instead of in a list. */
const namedPulls = (c) => [[c.target, c.subtarget, c.weight ?? 1], [c.target2, c.subtarget2, c.weight2 ?? 0]].filter(([id, name, w]) => id && name && w > 0).map(([target, subtarget, weight]) => ({ target, subtarget, weight }));
/** Whether a constraint is from before it had all the settings above: it works as it did then. */
export const isOldConstraint = (c) => WORKED.has(c.type) && c.ownerSpace == null;
/** Gives an older constraint all the settings, so that it does as nearly the same as they can say. */
export function renewConstraint(c, bone = false) {
  if (!isOldConstraint(c)) return c;
  const was = { ...c };
  for (const [key, p] of Object.entries(constraintProps(bone)[c.type])) c[key] ??= p.def;
  if (c.type === 'ARMATURE') {
    c.targets = namedPulls(was);
    for (const key of ['target', 'subtarget', 'weight', 'target2', 'subtarget2', 'weight2']) delete c[key];
  }
  if (was.space) { c.ownerSpace = was.space; if (c.type !== 'TRANSFORMATION' && 'targetSpace' in c) c.targetSpace = was.space; }
  if (c.type === 'LIMIT_SCALE') for (const a of AXES) { c[`min${a}`] = was.min ?? 0.5; c[`max${a}`] = was.max ?? 2; }
  if (c.type === 'LIMIT_LOCATION') for (const a of AXES) for (const end of ['min', 'max']) if (was[`use${a}`] === false || !(Math.abs(was[`${end}${a}`]) < 1e8)) { c[`${end === 'min' ? 'useMin' : 'useMax'}${a}`] = false; c[`${end}${a}`] = 0; }
  if (was.volume === false && c.type === 'STRETCH_TO') c.volumeMode = 'NO_VOLUME';
  if (c.type === 'STRETCH_TO') c.keepAxis = 'SWING_Y';
  for (const key of c.type === 'LIMIT_SCALE' ? ['min', 'max'] : c.type === 'LIMIT_LOCATION' ? ['useX', 'useY', 'useZ'] : c.type === 'STRETCH_TO' ? ['volume'] : []) delete c[key];
  if (c.type === 'FOLLOW_TRACK' && was.undistorted == null) c.undistorted = true;
  delete c.space;
  return c;
}

// ─────────────── matrices

const parts = (m) => { const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()]; m.decompose(p, q, s); return [p, q, s]; };
const compose = (p, q, s) => new Matrix4().compose(p, q, s);
const column = (m, k) => new Vector3().setFromMatrixColumn(m, k);
const setColumn = (m, k, v) => { const e = m.elements; e[k * 4] = v.x; e[k * 4 + 1] = v.y; e[k * 4 + 2] = v.z; };
const sizeOf = (m) => [0, 1, 2].map((k) => column(m, k).length());
const place = (m) => column(m, 3);
const turned = (m) => { const out = m.clone(); for (const k of [0, 1, 2]) { const v = column(m, k); const l = v.length(); setColumn(out, k, l > 1e-12 ? v.divideScalar(l) : v); } return out; };
const invert = (m) => (Math.abs(m.determinant()) > 1e-20 ? m.clone().invert() : new Matrix4());

/** The angles of a matrix about the axes taken in an order ('XYZ': first X), in radians. The one of the two answers that turns less, or is nearer to `like`. */
export function eulerOf(m, order = 'XYZ', like = null, square = true) {
  const e = new Euler().setFromRotationMatrix(square ? squared(m) : turned(m), [...order].reverse().join(''));
  const a = [e.x, e.y, e.z];
  const b = [...a];
  for (const [k, name] of [...order].entries()) { const i = AXES.indexOf(name); b[i] = k === 1 ? Math.PI - a[i] : a[i] + Math.PI; }
  const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
  const near = (v) => v.map((x, i) => (like ? like[i] + wrap(x - like[i]) : wrap(x)));
  const size = (v) => v.reduce((s, x, i) => s + Math.abs(x - (like?.[i] ?? 0)), 0);
  const [p, q] = [near(a), near(b)];
  return size(q) < size(p) - 1e-9 ? q : p;
}
export const fromEuler = (v, order = 'XYZ') => new Quaternion().setFromEuler(new Euler(v[0], v[1], v[2], [...order].reverse().join('')));

/** A matrix's turn and what is left of it (stretch and shear along the turned axes). */
function polar(m) {
  let q = new Matrix3().setFromMatrix4(m);
  const flip = q.determinant() < 0;
  if (flip) q.multiplyScalar(-1);
  if (Math.abs(q.determinant()) < 1e-12) { const [, r, s] = parts(m); return { q: r, stretch: new Matrix3().set(s.x, 0, 0, 0, s.y, 0, 0, 0, s.z) }; }
  const start = q.clone();
  for (let i = 0; i < 40; i++) {
    const next = q.clone().invert().transpose();
    let change = 0;
    for (let k = 0; k < 9; k++) { const x = (q.elements[k] + next.elements[k]) / 2; change = Math.max(change, Math.abs(x - q.elements[k])); q.elements[k] = x; }
    if (change < 1e-12) break;
  }
  const r = new Quaternion().setFromRotationMatrix(new Matrix4().setFromMatrix3(q));
  const stretch = q.clone().transpose().multiply(start);
  if (flip) stretch.multiplyScalar(-1);
  return { q: r, stretch };
}
/** Part of the way from one transform to another: turned along the shorter arc, the rest in a straight line. */
export function blendMatrices(a, b, k) {
  if (k >= 1) return b.clone();
  if (k <= 0) return a.clone();
  const [A, B] = [polar(a), polar(b)];
  for (let i = 0; i < 9; i++) A.stretch.elements[i] += (B.stretch.elements[i] - A.stretch.elements[i]) * k;
  const out = new Matrix4().makeRotationFromQuaternion(A.q.slerp(B.q, k)).multiply(new Matrix4().setFromMatrix3(A.stretch));
  return out.setPosition(place(a).lerp(place(b), k));
}
/** Two transforms put together: in full, with scale kept to its axes, or channel by channel. */
export function combine(a, b, how) {
  if (how === 'FULL') return a.clone().multiply(b);
  const [[pa, qa, sa], [pb, qb, sb]] = [parts(a), parts(b)];
  return compose(how === 'SPLIT' ? pa.clone().add(pb) : pb.clone().applyMatrix4(a), qa.clone().multiply(qb), sa.clone().multiply(sb));
}
/** The axes made square to each other: Y stays, the other two give way alike. Their lengths are kept or made one. */
function squared(m, unit = true) {
  const y = column(m, 1).normalize();
  const flat = (k) => { const v = column(m, k); return v.addScaledVector(y, -v.dot(y)); };
  let [x, z] = [flat(0), flat(2)];
  const kept = [x.length(), z.length()];
  if (kept[0] < 1e-9 || kept[1] < 1e-9) return unit ? turned(m) : m.clone();
  x.normalize(); z.normalize();
  // Leaning towards each other they span less: their lengths shrink so that the volume stays.
  const less = Math.sqrt(Math.sqrt(Math.max(0, 1 - x.dot(z) ** 2)));
  const [sum, gap] = [x.clone().add(z).normalize(), x.clone().sub(z).normalize()];
  [x, z] = [sum.clone().add(gap).normalize(), sum.sub(gap).normalize()];
  const out = m.clone();
  setColumn(out, 0, unit ? x : x.multiplyScalar(kept[0] * less));
  setColumn(out, 1, unit ? y : column(m, 1));
  setColumn(out, 2, unit ? z : z.multiplyScalar(kept[1] * less));
  return out;
}

const axisIndex = (name) => 'XYZ'.indexOf(name.at(-1));
const signOf = (name) => (name.startsWith('-') ? -1 : 1);
const unit = (name) => { const v = [0, 0, 0]; v[axisIndex(name)] = signOf(name); return new Vector3(...v); };

/** Turns a transform so that one of its axes looks along `way`, by the shortest turn. */
function swing(m, axis, way) {
  const now = column(m, axisIndex(axis)).multiplyScalar(signOf(axis)).normalize();
  const to = way.clone().normalize();
  const across = now.clone().cross(to);
  const sine = across.length();
  const cosine = now.dot(to);
  if (sine < 1e-9) {
    if (cosine > 0) return m.clone();
    // Right behind: half round about another of its own axes.
    across.copy(column(m, (axisIndex(axis) + 1) % 3)).normalize().cross(to);
  }
  const q = new Quaternion().setFromAxisAngle(across.normalize(), Math.atan2(sine, cosine));
  const [p, out] = [place(m), new Matrix4().makeRotationFromQuaternion(q).multiply(m)];
  return out.setPosition(p);
}

/** The turn that has one axis look along `way` and another as near to `up` as that leaves it. */
function facing(axis, upAxis, way, up) {
  const [a, b] = [axisIndex(axis), axisIndex(upAxis)];
  if (a === b) return null;
  const front = way.lengthSq() < 1e-20 ? new Vector3(0, 0, 1) : way.clone().normalize();
  front.multiplyScalar(signOf(axis));
  let side = up.clone().addScaledVector(front, -up.dot(front));
  if (side.lengthSq() < 1e-12) { const other = new Vector3(0, 0, 0); other.setComponent(1, 1); side = other.addScaledVector(front, -other.dot(front)); }
  side.normalize();
  const c = 3 - a - b;
  const third = (a + 1) % 3 === b ? front.clone().cross(side) : side.clone().cross(front);
  const m = new Matrix4();
  setColumn(m, a, front); setColumn(m, b, side); setColumn(m, c, third);
  return m;
}

// ─────────────── one constraint

const clampAngle = (value, lo, hi) => {
  if (lo > hi) return value;
  if (hi - lo >= 2 * Math.PI) return value;
  const middle = (lo + hi) / 2;
  const x = middle + Math.atan2(Math.sin(value - middle), Math.cos(value - middle));
  return Math.max(lo, Math.min(hi, x));
};

/** The numbers a turn is read as: Euler angles, a quaternion's doubled arcs, or how far it swings and twists about an axis. */
function rotationReading(m, how, own) {
  if (EULER_ORDERS.includes(how)) return eulerOf(m, how === 'AUTO' ? own : how);
  const q = new Quaternion().setFromRotationMatrix(turned(m));
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  const asAngles = (p) => [p.x, p.y, p.z].map((x) => 2 * Math.asin(Math.max(-1, Math.min(1, x))));
  if (how === 'QUATERNION') return asAngles(q);
  const k = axisIndex(how);
  const v = [q.x, q.y, q.z];
  const l = Math.hypot(v[k], q.w) || 1;
  const twist = new Quaternion(...v.map((x, i) => (i === k ? x / l : 0)), q.w / l);
  const swung = q.clone().multiply(twist.clone().invert());
  const out = asAngles(swung);
  out[k] = 2 * Math.atan2(v[k], q.w);
  return out;
}

/**
 * What a constraint does to the owner's matrix. `env`: {
 *   order: the owner's order of rotation; into(m, space) and outOf(m, space): the owner's matrix from the world into a space and back;
 *   target(c): the target's matrix as `targetSpace` has it, or null; targetWorld(c): the same in the world;
 *   pathAt(id, share): { matrix in the world, radius } at a place along a curve; nearestOnPath(id, point); pathBounds(id): [min, max] in the world;
 *   shrink(c, M): for Shrinkwrap, { point, normal } in the world; length: the bone's own, for a Stretch To without a length of its own }
 */
export function solveConstraint(c, world, env) {
  const k = Math.max(0, Math.min(1, c.influence ?? 1));
  if (k <= 0) return world;
  const space = SPACELESS.has(c.type) ? 'WORLD' : c.space ?? c.ownerSpace ?? 'WORLD';
  const M = env.into(world, space, c);
  const needs = TARGETED.has(c.type) && !(c.type === 'PIVOT' && !c.target);
  const T = needs ? (SPACELESS.has(c.type) ? env.targetWorld(c) : env.target(c)) : null;
  if (needs && !T) return world;
  const out = WORK[c.type]?.(c, M, T, env);
  if (!out) return world;
  return blendMatrices(world, env.outOf(out, space, c), k);
}
const TARGETED = new Set(['COPY_LOCATION', 'COPY_ROTATION', 'COPY_SCALE', 'COPY_TRANSFORMS', 'TRACK_TO', 'DAMPED_TRACK', 'LOCKED_TRACK', 'LIMIT_DISTANCE', 'CHILD_OF', 'FLOOR', 'STRETCH_TO', 'PIVOT', 'TRANSFORMATION']);
const SPACELESS = new Set(['DAMPED_TRACK', 'LOCKED_TRACK', 'CHILD_OF', 'STRETCH_TO', 'PIVOT', 'FOLLOW_PATH', 'CLAMP_TO', 'SHRINKWRAP', 'ARMATURE', 'CAMERA_SOLVER', 'OBJECT_SOLVER', 'FOLLOW_TRACK']);
export const WORKED = new Set([...TARGETED, 'CAMERA_SOLVER', 'OBJECT_SOLVER', 'FOLLOW_TRACK', 'LIMIT_LOCATION', 'LIMIT_ROTATION', 'LIMIT_SCALE', 'MAINTAIN_VOLUME', 'FOLLOW_PATH', 'CLAMP_TO', 'SHRINKWRAP', 'ARMATURE']);

const orderOf = (c, env) => (c.eulerOrder && c.eulerOrder !== 'AUTO' ? c.eulerOrder : env.order ?? 'XYZ');
const withRotation = (m, q) => { const s = sizeOf(m); return compose(place(m), q, new Vector3(...s)); };
/** The axes stretched to new lengths, by a share of the ones they have. */
const rescaled = (m, share2) => { const out = m.clone(); for (const i of [0, 1, 2]) if (Number.isFinite(share2[i])) setColumn(out, i, column(m, i).multiplyScalar(share2[i])); return out; };

/** What a Child Of makes of its target, with the channels it leaves out at rest, and which places it leaves alone. */
export function childParent(c, T, order) {
  const off = (what) => AXES.map((a) => c[`use${what}${a}`] === false);
  const [l, r, s] = [off('Location'), off('Rotation'), off('Scale')];
  if (![...l, ...r, ...s].some(Boolean)) return T;
  const e = eulerOf(T, order, null, false).map((x, i) => (r[i] ? 0 : x));
  return compose(new Vector3(...place(T).toArray().map((x, i) => (l[i] ? 0 : x))), fromEuler(e, order), new Vector3(...sizeOf(T).map((x, i) => (s[i] ? 1 : x))));
}

const WORK = {
  CAMERA_SOLVER: (c, M, T, env) => env.film?.(c, M),
  OBJECT_SOLVER: (c, M, T, env) => env.film?.(c, M),
  FOLLOW_TRACK: (c, M, T, env) => env.film?.(c, M),
  COPY_LOCATION(c, M, T) {
    const [own, its] = [place(M).toArray(), place(T).toArray()];
    const at = own.map((x, i) => (c[`use${AXES[i]}`] === false ? x : (c[`invert${AXES[i]}`] ? -its[i] : its[i]) + (c.useOffset ? x : 0)));
    return M.clone().setPosition(...at);
  },
  COPY_ROTATION(c, M, T, env) {
    const order = orderOf(c, env);
    const mix = c.mix ?? 'REPLACE';
    const own = eulerOf(M, order);
    let e = eulerOf(T, order, own);
    if (mix === 'OFFSET') {
      // What the owner had on each axis is turned on top, one axis after the other.
      let angles = e;
      for (const i of [0, 1, 2]) {
        if (c[`use${AXES[i]}`] === false) { angles[i] = own[i]; continue; }
        const turnBy = new Quaternion().setFromAxisAngle(new Vector3(...[0, 1, 2].map((n) => Number(n === i))), own[i]);
        angles = eulerOf(new Matrix4().makeRotationFromQuaternion(fromEuler(angles, order).multiply(turnBy)), order);
        if (c[`invert${AXES[i]}`]) angles[i] *= -1;
      }
      return withRotation(M, fromEuler(angles, order));
    }
    e = e.map((x, i) => (c[`use${AXES[i]}`] === false ? (mix === 'REPLACE' ? own[i] : 0) : c[`invert${AXES[i]}`] ? -x : x));
    if (mix === 'ADD') e = e.map((x, i) => x + own[i]);
    let q = fromEuler(e, order);
    const was = new Quaternion().setFromRotationMatrix(turned(M));
    if (mix === 'BEFORE') q = q.multiply(was);
    if (mix === 'AFTER') q = was.multiply(q);
    return withRotation(M, q);
  },
  COPY_SCALE(c, M, T) {
    const own = sizeOf(M);
    let s = sizeOf(T);
    if (c.uniform) { const all = s.reduce((x, y, i) => (c[`use${AXES[i]}`] === false ? x : x * y), 1); s = s.map(() => Math.cbrt(Math.abs(all))); }
    if ((c.power ?? 1) !== 1) s = s.map((x) => x ** c.power);
    if (c.useOffset) s = s.map((x, i) => (c.addScale ? own[i] + x - 1 : own[i] * x));
    return rescaled(M, s.map((x, i) => (c[`use${AXES[i]}`] === false && !c.uniform ? 1 : x / own[i])));
  },
  COPY_TRANSFORMS(c, M, T) {
    const t = c.removeShear ? squared(T, false) : T;
    const mix = c.mix ?? 'REPLACE';
    if (mix === 'REPLACE') return t.clone();
    const how = mix.endsWith('FULL') ? 'FULL' : mix.endsWith('SPLIT') ? 'SPLIT' : 'ALIGNED';
    return mix.startsWith('BEFORE') ? combine(t, M, how) : combine(M, t, how);
  },
  TRACK_TO(c, M, T) {
    const up = c.useTargetZ ? column(T, 2) : new Vector3(0, 0, 1);
    const r = facing(c.axis ?? '-Z', c.up ?? 'Y', place(T).sub(place(M)), up);
    if (!r) return null;
    return withRotation(M, new Quaternion().setFromRotationMatrix(r));
  },
  DAMPED_TRACK(c, M, T) {
    const way = place(T).sub(place(M));
    return way.lengthSq() < 1e-20 ? null : swing(M, c.axis ?? '-Z', way);
  },
  LOCKED_TRACK(c, M, T) {
    if (axisIndex(c.axis ?? 'Y') === axisIndex(c.lock ?? 'Z')) return null;
    const lock = column(M, axisIndex(c.lock ?? 'Z')).normalize();
    const flat = (v) => v.addScaledVector(lock, -v.dot(lock));
    const along = flat(column(M, axisIndex(c.axis ?? 'Y')).multiplyScalar(signOf(c.axis ?? 'Y')));
    const to = flat(place(T).sub(place(M)));
    if (to.lengthSq() < 1e-20 || along.lengthSq() < 1e-20) return null;
    const r = facing(c.axis ?? 'Y', c.lock ?? 'Z', to, lock);
    return withRotation(M, new Quaternion().setFromRotationMatrix(r));
  },
  LIMIT_LOCATION(c, M) {
    const at = place(M).toArray().map((x, i) => { const a = AXES[i]; let v = x; if (c[`use${a}`] === false) return x; if (c[`useMin${a}`]) v = Math.max(v, c[`min${a}`]); if (c[`useMax${a}`]) v = Math.min(v, c[`max${a}`]); return v; });
    return M.clone().setPosition(...at);
  },
  LIMIT_ROTATION(c, M, _, env) {
    const order = orderOf(c, env);
    const e = eulerOf(M, order);
    const held = e.map((x, i) => {
      const a = AXES[i];
      if (c[`use${a}`] === false) return x;
      const [lo, hi] = [c[`min${a}`] * DEG, c[`max${a}`] * DEG];
      return c.plainLimit ? Math.max(lo, Math.min(hi, x)) : clampAngle(x, lo, hi);
    });
    return withRotation(squared(M, false), fromEuler(held, order));
  },
  LIMIT_SCALE(c, M) {
    const own = sizeOf(M);
    const s = own.map((x, i) => {
      const a = AXES[i];
      let v = x;
      // One pair for all the axes came first.
      const [lo, hi] = [c.min ?? (c[`useMin${a}`] ? c[`min${a}`] : null), c.max ?? (c[`useMax${a}`] ? c[`max${a}`] : null)];
      if (lo != null) v = Math.max(v, lo);
      if (hi != null) v = Math.min(v, hi);
      return v;
    });
    return rescaled(M, s.map((x, i) => x / own[i]));
  },
  LIMIT_DISTANCE(c, M, T) {
    const [at, from] = [place(M), place(T)];
    const away = at.clone().sub(from);
    const d = away.length();
    const mode = c.limitMode ?? 'INSIDE';
    if (d < 1e-12 || (mode === 'INSIDE' && d <= c.distance) || (mode === 'OUTSIDE' && d >= c.distance)) return null;
    return M.clone().setPosition(from.add(away.multiplyScalar(c.distance / d)));
  },
  CHILD_OF(c, M, T, env) {
    // The tie leaves out the same channels. A bone is tied in its armature's space.
    const tie = new Matrix4().fromArray(c.inverse ?? new Matrix4().elements);
    const own = env.rig ? invert(env.rig).multiply(M) : M;
    const out = childParent(c, T, env.targetOrder(c)).clone().multiply(childParent(c, tie, env.order)).multiply(own);
    const [now, was] = [place(out).toArray(), place(M).toArray()];
    return out.setPosition(...now.map((x, i) => (c[`useLocation${AXES[i]}`] === false ? was[i] : x)));
  },
  FLOOR(c, M, T) {
    const turn = c.useRotation ? T : new Matrix4().makeTranslation(...place(T).toArray());
    const at = place(M).applyMatrix4(turn.clone().invert()).toArray();
    const side = c.side ?? 'Z';
    const [i, sign] = [axisIndex(side), signOf(side)];
    if (at[i] * sign >= (c.offset ?? 0)) return null;
    at[i] = (c.offset ?? 0) * sign;
    return M.clone().setPosition(new Vector3(...at).applyMatrix4(turn));
  },
  STRETCH_TO(c, given, T, env) {
    const M = squared(given, false);
    const size = sizeOf(M);
    if (c.keepAxis === 'PLANE_Z') size[2] = column(given, 2).length();
    const to = place(T).sub(place(M));
    if (to.lengthSq() < 1e-20) return null;
    const distance = to.length() / (size[1] || 1);
    const rest = c.rest > 0 ? c.rest : env.length ?? distance;
    let bulge = (rest / distance) ** (c.bulge ?? 1);
    const ease = (soft, hard) => soft + (hard - soft) * (1 - (c.bulgeSmooth ?? 0));
    if (bulge > 1 && c.useBulgeMax) {
      const most = Math.max(1, c.bulgeMax ?? 1);
      const room = most - 1;
      bulge = ease(1 + room * (Math.atan(room > 0 ? (bulge - 1) / room : 0) / (Math.PI / 2)), Math.min(bulge, most));
    } else if (bulge < 1 && c.useBulgeMin) {
      const least = Math.max(0, Math.min(1, c.bulgeMin ?? 1));
      const room = 1 - least;
      bulge = ease(1 - room * (Math.atan(room > 0 ? (1 - bulge) / room : 0) / (Math.PI / 2)), Math.max(bulge, least));
    }
    const mode = c.volume === false ? 'NO_VOLUME' : c.volumeMode ?? 'VOLUME_XZX';
    const thin = mode === 'VOLUME_XZX' ? [Math.sqrt(bulge), Math.sqrt(bulge)] : mode === 'VOLUME_X' ? [bulge, 1] : mode === 'VOLUME_Z' ? [1, bulge] : [1, 1];
    const scale = [size[0] * thin[0], size[1] * (distance / rest), size[2] * thin[1]];
    const along = to.clone().normalize();
    let turn;
    if (c.keepAxis === 'SWING_Y') turn = swing(turned(M), 'Y', along);
    else {
      turn = new Matrix4();
      // The plane of the kept axis and the line to the target stays as it is.
      const keep = column(given, c.keepAxis === 'PLANE_Z' ? 2 : 0).normalize();
      const across = c.keepAxis === 'PLANE_Z' ? along.clone().cross(keep).normalize() : keep.clone().cross(along).normalize();
      setColumn(turn, 1, along);
      if (c.keepAxis === 'PLANE_Z') { setColumn(turn, 0, across); setColumn(turn, 2, across.clone().cross(along)); } else { setColumn(turn, 2, across); setColumn(turn, 0, along.clone().cross(across)); }
    }
    return turn.setPosition(0, 0, 0).scale(new Vector3(...scale)).setPosition(place(M));
  },
  MAINTAIN_VOLUME(c, M) {
    const own = sizeOf(M);
    const i = AXES.indexOf(c.axis ?? 'Y');
    const volume = c.volume ?? 1;
    const others = own.reduce((p, x, n) => (n === i ? p : p * x), 1);
    if ((c.mode ?? 'FREE_AXIS') === 'FREE_AXIS') return rescaled(M, own.map((x, n) => (n === i ? volume / Math.max(1e-6, others) / x : 1)));
    let f = 1;
    if (c.mode === 'STRICT') f = Math.sqrt(volume / (own[0] * own[1] * own[2]));
    else if (c.mode === 'UNIFORM') f = Math.sqrt(volume / own[i] ** 3);
    else f = Math.sqrt(volume / own[i]);
    return rescaled(M, own.map((x, n) => (n === i ? 1 : f)));
  },
  PIVOT(c, M, T, env) {
    const offset = new Vector3(c.offsetX ?? 0, c.offsetY ?? 0, c.offsetZ ?? 0);
    const at = place(M);
    const limit = c.rotationRange ?? 'ALWAYS';
    if (limit !== 'ALWAYS') { const e = eulerOf(M, env.order ?? 'XYZ')[axisIndex(limit)]; if (e * signOf(limit) < 0) return null; }
    const pivot = T ? place(T).add(offset) : c.useRelative ? at.clone().add(offset) : offset;
    const q = new Quaternion().setFromRotationMatrix(turned(M));
    const axis = new Vector3(q.x, q.y, q.z);
    if (axis.lengthSq() > 1e-20) {
      // The turn is about a line, so where on that line it is does not matter: the nearest place to the owner is taken.
      axis.normalize();
      pivot.addScaledVector(axis, -pivot.clone().sub(at).dot(axis));
    }
    return M.clone().setPosition(at.sub(pivot).applyQuaternion(q).add(pivot));
  },
  FOLLOW_PATH(c, M, _, env) {
    const spot = env.pathAt(c.target, c.offset ?? 0, c.followCurve !== false ? [c.axis ?? 'Y', c.up ?? 'Z'] : null);
    if (!spot) return null;
    const size = sizeOf(M);
    const path = c.useRadius ? spot.matrix.clone().scale(new Vector3(spot.radius, spot.radius, spot.radius)) : spot.matrix;
    const out = path.clone().multiply(M);
    if (c.useRadius) return out;
    const now = sizeOf(out);
    return rescaled(out, size.map((x, i) => x / now[i]));
  },
  CLAMP_TO(c, M, _, env) {
    const at = place(M);
    const mode = c.mainAxis ?? 'NEAREST';
    if (mode === 'NEAREST') { const q = env.nearestOnPath(c.target, at); return q ? M.clone().setPosition(q) : null; }
    const box = env.pathBounds(c.target);
    if (!box) return null;
    const size = box[1].map((x, i) => x - box[0][i]);
    let i = AXES.indexOf(mode);
    if (i < 0) i = size[2] > size[0] && size[2] > size[1] ? 2 : size[1] > size[0] && size[1] > size[2] ? 1 : 0;
    const [own, lo, hi, length] = [at.getComponent(i), box[0][i], box[1][i], size[i]];
    let share2 = length > 1e-6 ? (own - lo) / length : 0;
    if (c.cyclic) share2 -= Math.floor(share2) === share2 && own > hi ? 0 : Math.floor(share2);
    else share2 = Math.max(0, Math.min(1, share2));
    const spot = env.pathAt(c.target, share2, null);
    return spot ? M.clone().setPosition(place(spot.matrix)) : null;
  },
  TRANSFORMATION(c, M, T, env) {
    const from = c.fromType === 'ROTATION' ? rotationReading(T, c.fromRotation ?? 'AUTO', env.order ?? 'XYZ').map((x) => x / DEG) : c.fromType === 'SCALE' ? sizeOf(T).map((x) => (T.determinant() < 0 ? -x : x)) : place(T).toArray();
    const shares = from.map((x, i) => {
      const [lo, hi] = [c[`fromMin${AXES[i]}`], c[`fromMax${AXES[i]}`]];
      if (hi === lo) return 0;
      const v = (x - lo) / (hi - lo);
      return c.extrapolate ? v : Math.max(0, Math.min(1, v));
    });
    const to = AXES.map((a) => { const v = shares[AXES.indexOf(c[`map${a}`] ?? a)]; return c[`toMin${a}`] + v * (c[`toMax${a}`] - c[`toMin${a}`]); });
    const at = place(M);
    if (c.toType === 'ROTATION') {
      const order = orderOf(c, env);
      const mix = c.mixRotation ?? 'ADD';
      const e = to.map((x) => x * DEG);
      const was = new Quaternion().setFromRotationMatrix(turned(M));
      const own = eulerOf(M, order, null, false);
      const q = mix === 'ADD' ? fromEuler(e.map((x, i) => x + own[i]), order) : mix === 'BEFORE' ? fromEuler(e, order).multiply(was) : mix === 'AFTER' ? was.multiply(fromEuler(e, order)) : fromEuler(e, order);
      return withRotation(M, q);
    }
    if (c.toType === 'SCALE') { const own = sizeOf(M); return rescaled(M, to.map((x, i) => (c.mixScale === 'MULTIPLY' ? x : x / own[i]))); }
    return M.clone().setPosition(c.mixLocation === 'REPLACE' ? new Vector3(...to) : at.add(new Vector3(...to)));
  },
  ARMATURE(c, M, _, env) {
    // Follows bones the way a skinned vertex does: their change from rest, weighted, carrying the owner along.
    const at = env.envelopePoint?.(c) ?? place(M);
    const pulls = (c.targets?.length ? c.targets : namedPulls(c)).map((t) => {
      const b = env.change(t);
      if (!b) return null;
      const weight = (t.weight ?? 1) * (c.envelopes ? envelopeShare(at.clone().applyMatrix4(b.toRig).toArray(), b) : 1);
      return weight > 0 && { ...b, weight };
    }).filter(Boolean);
    const total = pulls.reduce((s, p) => s + p.weight, 0);
    return total > 0 ? (c.preserveVolume ? blendTurns : blendPlain)(pulls, total, at).multiply(M) : null;
  },
  SHRINKWRAP(c, M, _, env) {
    const hit = env.shrink(c, M);
    if (!hit) return null;
    let out = M.clone();
    if (c.trackNormal && hit.normal) out = swing(out, c.trackAxis ?? 'X', new Vector3(...hit.normal));
    return out.setPosition(...hit.point);
  },
};

export const blendPlain = (pulls, total) => new Matrix4().fromArray(new Array(16).fill(0).map((_, k) => pulls.reduce((s, p) => s + p.matrix.elements[k] * p.weight, 0) / total));
/** Turns blended as turns and moves as moves about them, so that nothing between them thins out; stretches are blended apart. */
export function blendTurns(pulls, total, pivot) {
  const [real, dual, stretch] = [new Quaternion(0, 0, 0, 0), new Quaternion(0, 0, 0, 0), new Array(16).fill(0)];
  let first = null;
  for (const { matrix, rest, weight } of pulls) {
    // A turn that takes the pivot where the bone takes it; the rest of the change stretches about the pivot.
    const square = squared(rest);
    const rigid = squared(matrix.clone().multiply(square)).multiply(invert(square));
    const q = new Quaternion().setFromRotationMatrix(rigid);
    const t = pivot.clone().applyMatrix4(matrix).sub(pivot.clone().applyQuaternion(q));
    rigid.setPosition(t).clone().invert().multiply(matrix).elements.forEach((x, k) => { stretch[k] += (x * weight) / total; });
    const d = new Quaternion(t.x / 2, t.y / 2, t.z / 2, 0).multiply(q);
    first ??= q;
    const w = q.dot(first) < 0 ? -weight : weight;
    for (const a of ['x', 'y', 'z', 'w']) { real[a] += q[a] * w; dual[a] += d[a] * w; }
  }
  const size = real.length() || 1;
  for (const a of ['x', 'y', 'z', 'w']) { real[a] /= size; dual[a] /= size; }
  const moved = dual.multiply(real.clone().conjugate());
  return compose(new Vector3(2 * moved.x, 2 * moved.y, 2 * moved.z), real, new Vector3(1, 1, 1)).multiply(new Matrix4().fromArray(stretch));
}
/** How much of a bone's envelope reaches a point: all of it inside the bone's radii, fading over the distance past them. */
export function envelopeShare(p, { head, tail, envelope = {} }) {
  const [r0, r1, reach] = [envelope.head ?? 0.1, envelope.tail ?? 0.05, envelope.distance ?? 0.25];
  const along = tail.map((x, k) => x - head[k]);
  const length = Math.hypot(...along) || 1e-9;
  const t = along.reduce((s, x, k) => s + (x * (p[k] - head[k])) / length, 0);
  const near = Math.max(0, Math.min(length, t)) / length;
  const d = Math.hypot(...head.map((x, k) => p[k] - x - along[k] * near));
  const r = r0 + (r1 - r0) * near;
  if (d <= r) return 1;
  return d >= r + reach ? 0 : 1 - ((d - r) / reach) ** 2;
}

/** Where a vertex group is: the middle of its vertices, facing the way they look. */
export function groupMatrix(mesh, normals, name, world) {
  const weights = mesh?.vgroups?.find((g) => g.name === name)?.w;
  if (!weights) return null;
  const [middle, way] = [new Vector3(), new Vector3()];
  let n = 0;
  for (const [i, w] of Object.entries(weights)) if (w > 0 && mesh.verts[i]) { middle.add(new Vector3(...mesh.verts[i])); way.add(new Vector3(...normals[i])); n++; }
  if (!n) return null;
  middle.divideScalar(n).applyMatrix4(world);
  const look = way.applyMatrix3(new Matrix3().setFromMatrix4(world));
  const m = new Matrix4();
  if (look.lengthSq() > 1e-12) {
    look.normalize();
    const plane = column(world, 1);
    const across = look.clone().cross(plane);
    if (across.lengthSq() > 1e-12) { across.normalize(); setColumn(m, 0, across); setColumn(m, 1, look.clone().cross(across)); setColumn(m, 2, look); }
  }
  return m.setPosition(middle);
}
