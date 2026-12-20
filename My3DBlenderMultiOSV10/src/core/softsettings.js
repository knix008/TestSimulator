// What a soft body is set to, and what older files meant by theirs.

/** How the size of the balls round a soft body's points is found: given, or from the springs each point has. */
export const BALL_MODES = ['MANUAL', 'AVERAGE', 'MINIMAL', 'MAXIMAL', 'MINMAX'];
/**
 * Shares (goal, pull, push …) run from 0 to 1, percentages (plastic, spring length, choke) to 100. `place`: how many modifiers shape the mesh before the body takes it.
 * `pressure`: air in a closed body, pushing out along its normals.
 */
export const defaultSoftBody = () => ({
  friction: 0.5, mass: 1, massGroup: '', speed: 1, place: 0, collisionCollection: null,
  useGoal: true, goal: 0.7, goalMin: 0, goalMax: 1, goalSpring: 0.5, goalFriction: 0, goalGroup: '',
  useEdges: true, pull: 0.5, push: 0.5, damping: 0.5, springLength: 0, plastic: 0, bend: 0, stiffQuads: false, shear: 1, springGroup: '', aeroKind: 'SIMPLE', aero: 0, edgeCollision: false, faceCollision: false,
  selfCollision: false, ballMode: 'AVERAGE', ballSize: 0.49, ballStiff: 1, ballDamp: 0.5,
  error: 0.1, stepMin: 10, stepMax: 300, autoStep: true, choke: 3, fuzzy: 1, pressure: 0, fieldWeights: null,
});

/** Soft bodies of files from before they had springs: a share of each stretch taken back in so many passes, a pull home, a loss a frame. Changed in place. */
export function upgradeSoftBody(soft, { fps = 24, areaPerCorner = 0.04 } = {}) {
  if (!soft || soft.stiffness == null) return soft;
  const { stiffness, goal = 0.2, damping = 0.05, iterations = 4, aero = 0, ballSize = 0.05, ...rest } = soft; const round = (x) => Number(x.toPrecision(4));
  const back = Math.min(0.99, 1 - (1 - Math.min(1, stiffness)) ** iterations); const k = back / (1 - back) / 2; const share = round(Math.min(0.97, k / (1 + k))); const home = goal / fps;
  for (const name of Object.keys(soft)) delete soft[name];
  return Object.assign(soft, defaultSoftBody(), {
    useGoal: goal > 0, goalSpring: goal > 0 ? round(Math.min(0.999, home / (1 + home) / 0.7 ** 4)) : 0.5, useEdges: stiffness > 0, pull: share, push: share,
    friction: round(Math.min(50, damping * 100)), aero: Math.min(30000, Math.round(aero * areaPerCorner * 625)), ballMode: 'MANUAL', ballSize: ballSize / 2, ballStiff: 10,
  }, rest);
}

// What the settings are called in files and scripts.
export const SOFT_NAMES = {
  friction: 'friction', mass: 'mass', speed: 'speed', goal: 'goal_default', goalMin: 'goal_min', goalMax: 'goal_max', goalSpring: 'goal_spring', goalFriction: 'goal_friction', pull: 'pull', push: 'push', damping: 'damping', springLength: 'spring_length',
  plastic: 'plastic', bend: 'bend', shear: 'shear', aero: 'aero', ballMode: 'collision_type', ballSize: 'ball_size', ballStiff: 'ball_stiff', ballDamp: 'ball_damp', error: 'error_threshold', stepMin: 'step_min', stepMax: 'step_max', autoStep: 'use_auto_step', choke: 'choke', fuzzy: 'fuzzy',
};
export const SOFT_FLAG_NAMES = {
  useGoal: 'use_goal', useEdges: 'use_edges', stiffQuads: 'use_stiff_quads', edgeCollision: 'use_edge_collision', faceCollision: 'use_face_collision', selfCollision: 'use_self_collision', aeroKind: 'aerodynamics_type',
  goalGroup: 'vertex_group_goal', massGroup: 'vertex_group_mass', springGroup: 'vertex_group_spring',
};
