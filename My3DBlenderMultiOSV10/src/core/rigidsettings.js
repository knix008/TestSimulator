// What a rigid body, a joint and their world are set to, and what older files meant by theirs.
export const RIGID_SHAPES = ['BOX', 'SPHERE', 'CAPSULE', 'CYLINDER', 'CONE', 'CONVEX_HULL', 'MESH', 'COMPOUND'];
export const RIGID_SOURCES = ['BASE', 'DEFORM', 'FINAL'];
export const RIGID_CONSTRAINT_TYPES = ['FIXED', 'POINT', 'HINGE', 'SLIDER', 'PISTON', 'GENERIC', 'GENERIC_SPRING', 'MOTOR'];
export const SPRING_KINDS = ['SPRING1', 'SPRING2'];
const DEG = Math.PI / 180;
const AXES = ['X', 'Y', 'Z'];

/**
 * `enabled` false: it stands still like a passive one. `source`: the shape of a hull or a mesh before its modifiers, after those that only deform, or
 * after all. `margin` counts with `useMargin`; a hull without it has its margin inside. `groups`: 20 bits, bodies meet when they share one.
 */
export const defaultRigidBody = (type = 'ACTIVE') => ({
  type, mass: 1, restitution: 0.4, friction: 0.5, shape: 'BOX', damping: 0.04, angularDamping: 0.1, kinematic: false, enabled: true, source: 'DEFORM', deforming: false,
  useMargin: false, margin: 0.04, groups: 1, sleeps: false, startAsleep: false, sleepLinear: 0.4, sleepAngular: 0.5,
});
export const defaultRigidWorld = () => ({ enabled: true, timeScale: 1, substeps: 10, iterations: 10, splitImpulse: false, collection: null, constraints: null, fieldWeights: null });

const each = (names, make) => Object.fromEntries(AXES.flatMap((a) => names.map((n) => [n.replace('$', a), make(n, a)])));
/** Limits of lengths in metres and of angles in degrees, a pair for each axis; a spring for each way to move and to turn. */
export const defaultRigidConstraint = (type = 'FIXED') => ({
  type, enabled: true, object1: null, object2: null, disableCollisions: true, breaking: false, breakingThreshold: 10, ownIterations: false, iterations: 10,
  ...each(['limitLin$', 'limitAng$', 'spring$', 'springAng$'], () => false),
  ...each(['limitLin$Lower'], () => -1), ...each(['limitLin$Upper'], () => 1), ...each(['limitAng$Lower'], () => -45), ...each(['limitAng$Upper'], () => 45),
  springKind: 'SPRING2', ...each(['stiffness$', 'stiffnessAng$'], () => 10), ...each(['damping$', 'dampingAng$'], () => 0.5),
  useMotorLin: false, motorLinVelocity: 1, motorLinImpulse: 1, useMotorAng: type === 'MOTOR', motorAngVelocity: 90, motorAngImpulse: 1,
});

/** Joints of files from before every axis had its own: one range for all, and a spring that pulled the two together. Changed in place. */
export function upgradeRigidConstraint(c) {
  if (!c || c.limitLinX !== undefined) return c;
  const { useLimitLin = false, limitLinLower = -1, limitLinUpper = 1, useLimitAng = false, limitAngLower = -45, limitAngUpper = 45, springStiffness = 40, springDamping = 0.5, motorMaxImpulse = 1, ...rest } = c;
  for (const key of Object.keys(c)) delete c[key];
  Object.assign(c, defaultRigidConstraint(rest.type), rest, { motorLinImpulse: motorMaxImpulse, motorAngImpulse: motorMaxImpulse, useMotorAng: rest.useMotorAng ?? rest.type === 'MOTOR' });
  for (const a of AXES) Object.assign(c, {
    [`limitLin${a}`]: useLimitLin, [`limitLin${a}Lower`]: limitLinLower, [`limitLin${a}Upper`]: limitLinUpper, [`limitAng${a}`]: useLimitAng, [`limitAng${a}Lower`]: limitAngLower, [`limitAng${a}Upper`]: limitAngUpper,
    [`spring${a}`]: rest.type === 'GENERIC_SPRING', [`stiffness${a}`]: springStiffness, [`damping${a}`]: springDamping,
  });
  return c;
}

/** A joint's settings as the solver reads them. */
export const jointSettings = (c) => ({
  type: c.type,
  limits: {
    lin: AXES.map((a) => c[`limitLin${a}`]), line: AXES.map((a) => [c[`limitLin${a}Lower`], c[`limitLin${a}Upper`]]),
    ang: AXES.map((a) => c[`limitAng${a}`]), angle: AXES.map((a) => [c[`limitAng${a}Lower`] * DEG, c[`limitAng${a}Upper`] * DEG]),
  },
  springs: {
    kind: c.springKind, on: [...AXES.map((a) => c[`spring${a}`]), ...AXES.map((a) => c[`springAng${a}`])],
    stiffness: [...AXES.map((a) => c[`stiffness${a}`]), ...AXES.map((a) => c[`stiffnessAng${a}`])], damping: [...AXES.map((a) => c[`damping${a}`]), ...AXES.map((a) => c[`dampingAng${a}`])],
  },
  motor: { lin: c.useMotorLin, linSpeed: c.motorLinVelocity, linMost: c.motorLinImpulse, ang: c.useMotorAng, angSpeed: c.motorAngVelocity * DEG, angMost: c.motorAngImpulse },
});

/** Which axes the limits of a kind of joint count for: along and about. */
export const LIMITED_AXES = { HINGE: ['', 'Z'], SLIDER: ['X', ''], PISTON: ['X', 'X'], GENERIC: ['XYZ', 'XYZ'], GENERIC_SPRING: ['XYZ', 'XYZ'] };

// What the settings are called in files and scripts.
export const RIGID_BODY_NAMES = {
  type: 'type', mass: 'mass', restitution: 'restitution', friction: 'friction', shape: 'collision_shape', damping: 'linear_damping', angularDamping: 'angular_damping', kinematic: 'kinematic', enabled: 'enabled', source: 'mesh_source', deforming: 'use_deform',
  useMargin: 'use_margin', margin: 'collision_margin', sleeps: 'use_deactivation', startAsleep: 'use_start_deactivated', sleepLinear: 'deactivate_linear_velocity', sleepAngular: 'deactivate_angular_velocity',
};
const low = (a) => a.toLowerCase();
export const RIGID_JOINT_NAMES = {
  type: 'type', enabled: 'enabled', disableCollisions: 'disable_collisions', breaking: 'use_breaking', breakingThreshold: 'breaking_threshold', ownIterations: 'use_override_solver_iterations', iterations: 'solver_iterations', springKind: 'spring_type',
  ...Object.fromEntries(AXES.flatMap((a) => [
    [`limitLin${a}`, `use_limit_lin_${low(a)}`], [`limitLin${a}Lower`, `limit_lin_${low(a)}_lower`], [`limitLin${a}Upper`, `limit_lin_${low(a)}_upper`], [`limitAng${a}`, `use_limit_ang_${low(a)}`],
    [`spring${a}`, `use_spring_${low(a)}`], [`springAng${a}`, `use_spring_ang_${low(a)}`], [`stiffness${a}`, `spring_stiffness_${low(a)}`], [`stiffnessAng${a}`, `spring_stiffness_ang_${low(a)}`], [`damping${a}`, `spring_damping_${low(a)}`], [`dampingAng${a}`, `spring_damping_ang_${low(a)}`],
  ])),
  useMotorLin: 'use_motor_lin', motorLinVelocity: 'motor_lin_target_velocity', motorLinImpulse: 'motor_lin_max_impulse', useMotorAng: 'use_motor_ang', motorAngImpulse: 'motor_ang_max_impulse',
};
/** Those that are angles: degrees here, radians there. */
export const RIGID_JOINT_ANGLES = { ...Object.fromEntries(AXES.flatMap((a) => [[`limitAng${a}Lower`, `limit_ang_${low(a)}_lower`], [`limitAng${a}Upper`, `limit_ang_${low(a)}_upper`]])), motorAngVelocity: 'motor_ang_target_velocity' };

/** What the settings of a joint may be, for the panels that list them: only those its kind reads. */
const counts = (kind, axis) => (c) => (LIMITED_AXES[c.type]?.[kind] ?? '').includes(axis);
const sprung = (c) => c.type === 'GENERIC_SPRING';
const axisWise = (names, make) => Object.fromEntries(AXES.flatMap((a) => names.map((n) => [n.replace('$', a), make(a, n)])));
export const RIGID_CONSTRAINT_PROPS = {
  object1: { def: null, object: 'MESH' }, object2: { def: null, object: 'MESH' }, disableCollisions: { def: true }, breaking: { def: false }, breakingThreshold: { def: 10, min: 0, step: 1, when: (c) => c.breaking },
  ownIterations: { def: false }, iterations: { def: 10, min: 1, max: 1000, step: 1, int: true, when: (c) => c.ownIterations },
  ...axisWise(['limitLin$', 'limitLin$Lower', 'limitLin$Upper'], (a, n) => ({ def: n.endsWith('Lower') ? -1 : n.endsWith('Upper') ? 1 : false, step: 0.1, when: (c) => counts(0, a)(c) && (n === `limitLin${a}` || c[`limitLin${a}`]) })),
  ...axisWise(['limitAng$', 'limitAng$Lower', 'limitAng$Upper'], (a, n) => ({ def: n.endsWith('Lower') ? -45 : n.endsWith('Upper') ? 45 : false, min: -360, max: 360, step: 5, when: (c) => counts(1, a)(c) && (n === `limitAng${a}` || c[`limitAng${a}`]) })),
  springKind: { def: 'SPRING2', options: SPRING_KINDS, when: sprung },
  ...axisWise(['spring$', 'stiffness$', 'damping$'], (a, n) => ({ def: n.startsWith('spring') ? false : n.startsWith('stiff') ? 10 : 0.5, min: 0, step: n.startsWith('stiff') ? 1 : 0.1, when: (c) => sprung(c) && (n === `spring${a}` || c[`spring${a}`]) })),
  ...axisWise(['springAng$', 'stiffnessAng$', 'dampingAng$'], (a, n) => ({ def: n.startsWith('spring') ? false : n.startsWith('stiff') ? 10 : 0.5, min: 0, step: n.startsWith('stiff') ? 1 : 0.1, when: (c) => sprung(c) && (n === `springAng${a}` || c[`springAng${a}`]) })),
  useMotorLin: { def: false, when: (c) => c.type === 'MOTOR' }, motorLinVelocity: { def: 1, step: 0.1, when: (c) => c.type === 'MOTOR' && c.useMotorLin }, motorLinImpulse: { def: 1, min: 0, step: 0.1, when: (c) => c.type === 'MOTOR' && c.useMotorLin },
  useMotorAng: { def: false, when: (c) => c.type === 'MOTOR' }, motorAngVelocity: { def: 90, step: 5, when: (c) => c.type === 'MOTOR' && c.useMotorAng }, motorAngImpulse: { def: 1, min: 0, step: 0.1, when: (c) => c.type === 'MOTOR' && c.useMotorAng },
};
