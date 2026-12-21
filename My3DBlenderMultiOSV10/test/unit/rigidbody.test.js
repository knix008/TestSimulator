// Rigid bodies and joints held against Blender 4.5: rigidbody.data.js says where the bodies of each small scene are, frame by frame.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Euler, Quaternion } from 'three';
import { insertKey } from '../../src/core/anim.js';
import { addObject, createDocument, deserialize, serialize } from '../../src/core/doc.js';
import { defaultField } from '../../src/core/fields.js';
import { createMesh, uvSphereMesh } from '../../src/core/mesh.js';
import { createModifier } from '../../src/core/modifiers.js';
import { bakeRigidBodies } from '../../src/core/physics.js';
import { runPython } from '../../src/core/python.js';
import { RIGID_BODY_NAMES, RIGID_JOINT_ANGLES, RIGID_JOINT_NAMES, defaultRigidBody, defaultRigidConstraint, defaultRigidWorld, upgradeRigidConstraint } from '../../src/core/rigidsettings.js';
import { SCENES } from './rigidbody.data.js';

const DEG = 180 / Math.PI;
const back = (table) => Object.fromEntries(Object.entries(table).map(([ours, name]) => [name, ours]));
const [BODY, JOINT, ANGLE] = [back(RIGID_BODY_NAMES), back(RIGID_JOINT_NAMES), back(RIGID_JOINT_ANGLES)];
const named = (props, table) => Object.fromEntries(Object.entries(props ?? {}).map(([k, v]) => {
  if (ANGLE[k]) return [ANGLE[k], v * DEG];
  assert.ok(table[k], `a name for ${k}`);
  return [table[k], v];
}));
const degrees = (r) => { const l = Math.hypot(...r); const [w, x, y, z] = r.map((v) => v / l); const e = new Euler().setFromQuaternion(new Quaternion(x, y, z, w), 'ZYX'); return [e.x, e.y, e.z].map((v) => v * DEG); };
const CUBE_FACES = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];

/** The scene of a witness job, as the reference built it. */
function stage(J) {
  const doc = createDocument(); doc.objects = []; doc.fps = J.fps ?? 24; doc.frameStart = 1; doc.frameEnd = J.frames; doc.gravity = J.gravity ?? [0, 0, -9.81];
  const W = J.world ?? {};
  doc.rigidWorld = { ...defaultRigidWorld(), timeScale: W.time_scale ?? 1, substeps: W.substeps_per_frame ?? 10, iterations: W.solver_iterations ?? 10, splitImpulse: Boolean(W.use_split_impulse) };
  const obs = J.bodies.map((b, i) => {
    const h = b.half ?? [1, 1, 1];
    const verts = b.verts ?? [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x * h[0], y * h[1], z * h[2]])));
    const o = addObject(doc, { type: 'MESH', name: `b${i}`, data: createMesh(verts, b.faces ?? CUBE_FACES), location: b.loc ?? [0, 0, 0], rotationMode: 'XYZ', rotation: degrees(b.rot ?? [1, 0, 0, 0]), scale: b.scale ?? [1, 1, 1] });
    o.rigidBody = { ...defaultRigidBody(b.type ?? 'ACTIVE'), shape: 'CONVEX_HULL', restitution: 0, ...named(b.props, BODY), ...(b.cols ? { groups: b.cols.reduce((m, c) => m | (1 << c), 0) } : {}) };
    if (b.mods) o.modifiers = b.mods.map(([type, set]) => Object.assign(createModifier(type), set));
    return o;
  });
  J.bodies.forEach((b, i) => {
    if (b.parent != null) obs[i].parent = obs[b.parent].id;
    for (const [frame, loc] of b.keys ?? []) loc.forEach((x, k) => insertKey(obs[i], `location.${k}`, frame, x, 'LINEAR'));
  });
  for (const c of J.joints ?? []) {
    const j = addObject(doc, { type: 'EMPTY', name: 'Joint', location: c.loc ?? [0, 0, 0], rotationMode: 'XYZ', rotation: degrees(c.rot ?? [1, 0, 0, 0]) });
    j.rigidConstraint = { ...defaultRigidConstraint(c.type), useMotorAng: false, object1: obs[c.a]?.id ?? null, object2: obs[c.b]?.id ?? null, ...named(c.props, JOINT) };
  }
  for (const f of J.fields ?? []) addObject(doc, { type: 'EMPTY', name: 'Field', location: f.loc ?? [0, 0, 0], field: { ...defaultField(f.props.type), strength: f.props.strength } });
  return { doc, obs };
}
/** How far the bodies are from where the reference has them, at the worst frame: in metres and in radians. */
function apart(J) {
  const { doc, obs } = stage(J);
  bakeRigidBodies(doc);
  let [far, turned] = [0, 0];
  for (const [frame, bodies] of Object.entries(J.seen)) bodies.forEach((w, i) => {
    const t = obs[i].cache?.transform?.[frame];
    if (!t) { assert.ok(J.bodies[i].type === 'PASSIVE', `${J.name}: body ${i} has no place at ${frame}`); return; }
    const q = new Quaternion().setFromEuler(new Euler(...t.rotation.map((x) => x / DEG), 'ZYX'));
    far = Math.max(far, Math.hypot(w[0] - t.location[0], w[1] - t.location[1], w[2] - t.location[2]));
    turned = Math.max(turned, 2 * Math.acos(Math.min(1, Math.abs(w[3] * q.w + w[4] * q.x + w[5] * q.y + w[6] * q.z) / Math.hypot(w[3], w[4], w[5], w[6]))));
  });
  return [far, turned];
}

// The worst each may be off, metres and radians: most are exact but for single precision; what lands on corners or slides on a slope wanders a little.
const LOOSE = { 'CONVEX_HULL on MESH': [2e-3, 2e-3], tilt: [1e-4, 1e-3], 'groups shared': [2e-3, 1e-3], 'sleep tilted': [1e-3, 2e-3], carried: [5e-3, 6e-3], 'mesh 0 on BOX': [1e-3, 1e-3], 'source BASE': [0.08, 0.01], 'hinge breaks': [1e-3, 2e-3] };
describe('rigid bodies as the reference moves them', () => {
  for (const J of SCENES) test(`${J.name}: frame by frame where the reference has it`, () => {
    const [far, turned] = apart(J);
    const [most, most2] = LOOSE[J.name] ?? [2e-4, 2e-3];
    assert.ok(far <= most, `${J.name}: ${far.toExponential(2)} m off`);
    assert.ok(turned <= most2, `${J.name}: ${turned.toExponential(2)} rad off`);
  });
});

describe('rigid body settings', () => {
  test('joints of older files get every axis from their one range, and keep doing what they did', () => {
    const old = { type: 'GENERIC_SPRING', enabled: true, object1: 'a', object2: 'b', useLimitLin: true, limitLinLower: -0.5, limitLinUpper: 0.25, useLimitAng: true, limitAngLower: -10, limitAngUpper: 20, springStiffness: 30, springDamping: 2, motorMaxImpulse: 3 };
    const c = upgradeRigidConstraint({ ...old });
    assert.deepEqual([c.limitLinX, c.limitLinYLower, c.limitLinZUpper, c.limitAngY, c.limitAngZLower, c.springX, c.stiffnessZ, c.dampingY, c.motorLinImpulse, c.motorAngImpulse], [true, -0.5, 0.25, true, -10, true, 30, 2, 3, 3]);
    assert.equal(c.useLimitLin, undefined);
    const doc = createDocument();
    addObject(doc, { type: 'EMPTY', name: 'J' }).rigidConstraint = { ...old };
    const back = deserialize(serialize(doc)).objects.find((o) => o.name === 'J').rigidConstraint;
    assert.equal(back.limitLinXLower, -0.5);
  });
  test('collision collections: bodies meet only when they share one', () => {
    const fall = (cols) => {
      const doc = createDocument(); doc.objects = []; doc.frameEnd = 30; doc.rigidWorld = defaultRigidWorld();
      const floor = addObject(doc, { type: 'MESH', name: 'F', data: createMesh([-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x * 5, y * 5, z]))), CUBE_FACES), location: [0, 0, -1] });
      floor.rigidBody = { ...defaultRigidBody('PASSIVE'), shape: 'BOX' };
      const box = addObject(doc, { type: 'MESH', name: 'B', data: createMesh([-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x * 0.5, y * 0.5, z * 0.5]))), CUBE_FACES), location: [0, 0, 1] });
      box.rigidBody = { ...defaultRigidBody(), shape: 'BOX', groups: cols };
      bakeRigidBodies(doc);
      return box.cache.transform[30].location[2];
    };
    assert.ok(Math.abs(fall(1 | 4) - 0.5) < 0.01, 'shares the first: lands');
    assert.ok(fall(4) < -1, 'shares none: falls through');
  });
  test('a moving body with a hollow mesh shape carries what lies inside it', () => {
    const drop = (shape) => {
      const doc = createDocument(); doc.objects = []; doc.frameEnd = 60; doc.rigidWorld = defaultRigidWorld();
      const floor = addObject(doc, { type: 'MESH', name: 'F', data: createMesh([-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x * 5, y * 5, z]))), CUBE_FACES), location: [0, 0, -1] });
      floor.rigidBody = { ...defaultRigidBody('PASSIVE'), shape: 'BOX' };
      // An open box, 2 wide and 1 high: a bottom and four walls, no lid. The ball starts inside it.
      const v = [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
      const cup = addObject(doc, { type: 'MESH', name: 'Cup', data: createMesh(v, [[0, 3, 2, 1], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]), location: [0, 0, 0.5] });
      cup.rigidBody = { ...defaultRigidBody(), shape };
      const ball = addObject(doc, { type: 'MESH', name: 'Ball', data: uvSphereMesh(12, 8, 0.25), location: [0, 0, 1] });
      ball.rigidBody = { ...defaultRigidBody(), shape: 'SPHERE' };
      bakeRigidBodies(doc);
      return { cup: cup.cache.transform[60].location, ball: ball.cache.transform[60].location };
    };
    const { cup, ball } = drop('MESH');
    assert.ok(Math.abs(cup[2]) < 0.06, `the cup falls onto the floor: ${cup[2]}`);
    assert.ok(Math.abs(ball[2] - (cup[2] + 0.25)) < 0.04, `the ball rests on its bottom: ${ball[2]}`);
    assert.ok(Math.hypot(ball[0] - cup[0], ball[1] - cup[1]) < 0.75, 'and stays between its walls');
    // As a hull the cup is solid: the ball inside it pushes it away.
    const solid = drop('CONVEX_HULL');
    assert.ok(solid.cup[2] > 1 || solid.ball[2] > solid.cup[2] + 1, 'a hull has no inside');
  });
  test('scripts set bodies, joints and caches by their own names', () => {
    const doc = createDocument(); doc.objects = [];
    const a = addObject(doc, { type: 'MESH', name: 'A', data: createMesh([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 2]]) }); a.rigidBody = defaultRigidBody();
    const j = addObject(doc, { type: 'EMPTY', name: 'J' }); j.rigidConstraint = { ...defaultRigidConstraint('GENERIC'), object1: a.id };
    doc.rigidWorld = defaultRigidWorld();
    runPython({ doc, history: null, report() {}, commit() {} }, [
      'import bpy, math',
      "rb = bpy.data.objects['A'].rigid_body",
      "rb.collision_shape = 'MESH'; rb.mesh_source = 'BASE'; rb.use_margin = True; rb.collision_margin = 0.1; rb.use_deactivation = True; rb.deactivate_linear_velocity = 0.7",
      'cols = [False] * 20; cols[3] = True; rb.collision_collections = cols',
      "c = bpy.data.objects['J'].rigid_body_constraint",
      "c.use_limit_ang_y = True; c.limit_ang_y_upper = math.radians(30); c.spring_type = 'SPRING1'; c.motor_ang_target_velocity = math.pi",
      'pc = bpy.context.scene.rigidbody_world.point_cache',
      'pc.frame_start = 5; pc.frame_end = 40',
      'print(rb.collision_collections[3], rb.collision_collections[0], c.object1.name, pc.is_baked)',
    ].join('\n'));
    assert.deepEqual([a.rigidBody.shape, a.rigidBody.source, a.rigidBody.useMargin, a.rigidBody.margin, a.rigidBody.sleeps, a.rigidBody.sleepLinear, a.rigidBody.groups], ['MESH', 'BASE', true, 0.1, true, 0.7, 8]);
    const c = j.rigidConstraint;
    assert.deepEqual([c.limitAngY, Math.round(c.limitAngYUpper), c.springKind, Math.round(c.motorAngVelocity)], [true, 30, 'SPRING1', 180]);
    assert.deepEqual([doc.rigidWorld.caches[0].start, doc.rigidWorld.caches[0].end], [5, 40]);
  });
});
