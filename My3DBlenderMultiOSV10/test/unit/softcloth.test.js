// Cloth, soft bodies and force fields held against Blender 4.5: softcloth.data.js says how each small scene ends there.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CLOTH_GROUP_NAMES, CLOTH_NAMES, CLOTH_TOUCH_NAMES, COLLISION_NAMES, defaultCollision } from '../../src/core/clothsettings.js';
import { addObject, createDefaultScene, createDocument, deserialize, serialize } from '../../src/core/doc.js';
import { defaultField, defaultFieldWeights, fieldsForce, prepareFields } from '../../src/core/fields.js';
import { createMesh, gridMesh, planeMesh } from '../../src/core/mesh.js';
import { bakeCloth, bakeSoftBody, defaultCloth, defaultSoftBody } from '../../src/core/physics.js';
import { runPython } from '../../src/core/python.js';
import { SOFT_FLAG_NAMES, SOFT_NAMES } from '../../src/core/softsettings.js';
import { FIELDS, SHEETS } from './softcloth.data.js';

const DEG = 180 / Math.PI;
const back = (...tables) => Object.fromEntries(tables.flatMap((t) => Object.entries(t).map(([ours, name]) => [name, ours])));
const CLOTH = back(CLOTH_NAMES, CLOTH_GROUP_NAMES, CLOTH_TOUCH_NAMES, { collisionGroup: 'vertex_group_object_collisions', selfGroup: 'vertex_group_self_collisions' });
const SOFT = back(SOFT_NAMES, SOFT_FLAG_NAMES);
const WALL = back(COLLISION_NAMES);
const FIELD = { strength: 'strength', shape: 'shape', falloff_power: 'falloff', falloff_type: 'falloffShape', radial_falloff: 'radialFalloff', use_min_distance: 'useMin', distance_min: 'minDistance', use_max_distance: 'useMax', distance_max: 'maxDistance', z_direction: 'zDirection', noise: 'noise', flow: 'flow', inflow: 'flow', size: 'size', rest_length: 'size', harmonic_damping: 'damping', use_global_coords: 'globalCoords', use_gravity_falloff: 'gravityFalloff', linear_drag: 'strength', quadratic_drag: 'damping' };
const named = (table, values) => Object.fromEntries(Object.entries(values ?? {}).map(([k, v]) => { assert.ok(table[k], `a name for ${k}`); return [table[k], k === 'internal_spring_max_diversion' ? v * DEG : v]; }));
const weightsOf = (w) => (w ? { ...defaultFieldWeights(), ...Object.fromEntries(Object.entries(w).map(([k, v]) => [k === 'all' || k === 'gravity' ? k : k.toUpperCase(), v])) } : null);
const fieldOf = (f) => { const kind = f.type === 'MAGNET' ? 'MAGNETIC' : f.type; return { ...defaultField(kind), strength: 1, ...named(FIELD, f.set) }; };
const turn = (r) => (r ?? [0, 0, 0]).map((x) => x * DEG);

function stage(j) {
  const doc = createDocument(); doc.objects = []; doc.fps = j.fps ?? 24; doc.frameEnd = j.frames; if (j.gravity) doc.gravity = j.gravity;
  const sides = new Set(j.faces.flatMap((f) => f.flatMap((a, i) => { const b = f[(i + 1) % f.length]; return [`${a},${b}`, `${b},${a}`]; })));
  const o = addObject(doc, { type: 'MESH', name: 'Sheet', location: j.loc ?? [0, 0, 0], rotation: turn(j.rot), scale: j.scale ?? [1, 1, 1], data: createMesh(j.verts, j.faces, { loose: (j.edges ?? []).filter((e) => !sides.has(e.join())), vgroups: Object.entries(j.groups ?? {}).map(([name, w]) => ({ name, w })) }) });
  for (const c of j.colliders ?? []) addObject(doc, { type: 'MESH', name: 'Wall', data: createMesh(c.verts, c.faces) }).collision = { ...defaultCollision(), ...named(WALL, c.set) };
  for (const f of j.fields ?? []) addObject(doc, { type: 'EMPTY', name: 'Field', location: f.loc ?? [0, 0, 0], rotation: turn(f.rot) }).field = fieldOf(f);
  if (j.soft) o.softBody = { ...defaultSoftBody(), ...named(SOFT, j.soft), fieldWeights: weightsOf(j.weights) };
  else o.cloth = { ...defaultCloth(), ...named(CLOTH, { ...j.cloth, ...j.coll }), fieldWeights: weightsOf(j.weights) };
  return { doc, o };
}
const apart = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1], p[2] - b[i][2])));

describe('cloth, soft bodies and fields against Blender 4.5', () => {
  for (const soft of [false, true]) test(`${soft ? 'soft bodies' : 'cloths'} end where the reference has them, setting by setting`, () => {
    for (const j of SHEETS.filter((x) => Boolean(x.soft) === soft)) {
      const { doc, o } = stage(j); (soft ? bakeSoftBody : bakeCloth)(doc, o, { start: 1, end: j.frames });
      const off = apart(o.cache.cloth[j.frames], j.last); assert.ok(off < 1e-4, `${j.name}: ${off}`);
    }
  });
  test('fields push as the reference has them: swirls, drags, springs, magnets, charges, molecules, turbulence, flow, falloff, weights', () => {
    for (const k of FIELDS) {
      const doc = createDocument(); doc.objects = [];
      addObject(doc, { type: 'EMPTY', name: 'F', location: k.loc ?? [0, 0, 0], rotation: turn(k.rot), scale: k.scale ?? [1, 1, 1] }).field = fieldOf(k);
      const ready = prepareFields(doc, { weights: weightsOf(k.weights) });
      for (const { p, v, a } of k.at) { const got = fieldsForce(ready, p, v, k.own?.strength ?? 0, false, k.pset?.particle_size ?? 0.05).map((c) => c / (k.pset?.mass ?? 1)); const off = Math.hypot(...a.map((c, i) => c - got[i])); assert.ok(off < 1e-3 * (1 + Math.hypot(...a)), `${k.name} at ${p}: ${got} for ${a}`); }
    }
  });
  test('a cloth and a soft body take the mesh where they stand among its modifiers', () => {
    for (const key of ['cloth', 'softBody']) {
      const doc = createDocument(); doc.objects = []; const o = addObject(doc, { type: 'MESH', name: 'S', data: gridMesh(2, 2, 2) });
      o.modifiers.push({ type: 'SUBSURF', levels: 1, enabled: true, render: true }); o[key] = { ...(key === 'cloth' ? defaultCloth() : defaultSoftBody()), place: 1 };
      (key === 'cloth' ? bakeCloth : bakeSoftBody)(doc, o, { start: 1, end: 3 }); assert.equal(o.cache.cloth[3].length, 25, 'the finer sheet'); o[key].place = 0;
      (key === 'cloth' ? bakeCloth : bakeSoftBody)(doc, o, { start: 1, end: 3 }); assert.equal(o.cache.cloth[3].length, 9);
    }
  });
  test('files from before: cloths and soft bodies get springs that hold about as they did, fields keep their old laws', () => {
    const doc = createDocument(); doc.objects = [];
    const c = addObject(doc, { type: 'MESH', name: 'C', data: gridMesh(4, 4, 2) }); c.cloth = { stiffness: 0.9, damping: 0.02, mass: 1, gravityScale: 0.5, iterations: 8, pinGroup: '', pressure: 0, selfCollision: false };
    const s = addObject(doc, { type: 'MESH', name: 'S', data: gridMesh(4, 4, 2) }); s.softBody = { stiffness: 0.4, goal: 0.2, damping: 0.05, iterations: 4, pressure: 1, aero: 2, selfCollision: true, ballSize: 0.05 };
    const f = addObject(doc, { type: 'EMPTY', name: 'F' }); f.field = { kind: 'CHARGE', strength: 4, falloff: 0, charge: 1 };
    const now = deserialize(serialize(doc)); const [cloth, soft, field] = now.objects;
    assert.equal(cloth.cloth.stiffness, undefined); assert.ok(cloth.cloth.tension > 10 && cloth.cloth.quality === 5 && cloth.cloth.fieldWeights.gravity === 0.5);
    assert.deepEqual([soft.softBody.useGoal, soft.softBody.ballSize, soft.softBody.ballMode, soft.softBody.pressure, soft.softBody.stiffness], [true, 0.025, 'MANUAL', 1, undefined]); assert.ok(soft.softBody.pull > 0.5 && soft.softBody.pull < 1);
    assert.deepEqual(fieldsForce(prepareFields(now), [2, 0, 0], [0, 0, 0]), [1, 0, 0]); assert.equal(field.field.exact, undefined);
    now.gravity = [0, 0, -9.81]; now.objects.pop(); bakeCloth(now, cloth, { start: 1, end: 10 }); bakeSoftBody(now, soft, { start: 1, end: 10 });
    for (const o of [cloth, soft]) assert.ok(o.cache.cloth[10].flat().every(Number.isFinite));
  });
  test('a soft body comes to rest on a plane', () => {
    const run = (more, frames = 60) => { const doc = createDocument(); doc.objects = []; addObject(doc, { type: 'MESH', name: 'G', data: planeMesh(9) }).collision = defaultCollision(); const o = addObject(doc, { type: 'MESH', name: 'S', data: gridMesh(3, 3, 1), location: [0, 0, 0.4], rotation: [20, 30, 0] }); o.softBody = { ...defaultSoftBody(), useGoal: false, damping: 5, friction: 1, ...more }; bakeSoftBody(doc, o, { start: 1, end: frames }); return o.cache.cloth[frames]; };
    assert.ok(run({}).flat().every((x) => Math.abs(x) < 2));
  });
  test('scripts set cloth, soft bodies and what they meet by their own names', () => {
    const doc = createDefaultScene(); const ctx = { doc, history: null, report() {}, commit() {} };
    const r = runPython(ctx, `import bpy, math
bpy.ops.mesh.primitive_grid_add()
o = bpy.context.object
m = o.modifiers.new("Cloth", "CLOTH")
m.settings.tension_stiffness = 33
m.settings.bending_model = 'LINEAR'
m.settings.vertex_group_mass = 'Pin'
m.settings.internal_spring_max_diversion = math.pi / 6
m.collision_settings.distance_min = 0.03
m.collision_settings.use_self_collision = True
m.settings.effector_weights.gravity = 0.5
print(m.settings.quality, round(m.settings.internal_spring_max_diversion, 4), m.collision_settings.distance_min)
bpy.ops.mesh.primitive_cube_add()
s = bpy.context.object
s.modifiers.new("Soft", "SOFT_BODY").settings.ball_size = 0.2
s.soft_body.use_edge_collision = True
s.modifiers.new("Hit", "COLLISION")
s.collision.thickness_outer = 0.05
`);
    assert.ok(r.ok, r.error); assert.deepEqual(r.output, ['5 0.5236 0.03']); const [cloth, body] = doc.objects.slice(-2);
    const c = cloth.cloth; assert.deepEqual([c.tension, c.bendingModel, c.pinGroup, c.distance, c.selfCollision, c.fieldWeights.gravity], [33, 'LINEAR', 'Pin', 0.03, true, 0.5]); assert.ok(Math.abs(c.internalDiversion - 30) < 1e-9);
    assert.deepEqual([body.softBody.ballSize, body.softBody.edgeCollision, body.collision.thicknessOuter], [0.2, true, 0.05]);
  });
});
