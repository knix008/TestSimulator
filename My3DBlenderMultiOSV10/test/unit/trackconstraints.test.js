// Camera Solver, Object Solver and Follow Track. The matrices are the ones the reference program (4.5) gives for the same scene, row by row.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { createBoneConstraint } from '../../src/core/armature.js';
import { isOldConstraint } from '../../src/core/constraints.js';
import { addObject, createConstraint, createDocument, defaultCamera, evaluatedArmature, removeObject, setFrame, worldMatrix } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';

const DEG = 180 / Math.PI;
const rows = (m) => { const e = m.elements; return [0, 1, 2].flatMap((r) => [e[r], e[r + 4], e[r + 8], e[r + 12]]); };
const same = (m, want, e = 4e-5, message = '') => rows(m).forEach((x, i) => assert.ok(Math.abs(x - want[i]) <= e, `${message} [${i}]: ${x} is not ${want[i]}`));
const spot = (m) => new Vector3().setFromMatrixPosition(m).toArray();
const solve = (pose, bundle, id) => { const m = new Matrix4().set(...pose, 0, 0, 0, 1); const [p, q] = [new Vector3(), new Quaternion()]; m.decompose(p, q, new Vector3()); return { kind: 'PERSPECTIVE', trackIds: [id], points: [bundle], camera: [1, 10, 30].map((frame) => ({ frame, location: p.toArray(), quaternion: q.toArray() })) }; };
const POSE = [0.965122, 0.001232, 0.261799, 0.617788, -0.003633, 0.999956, 0.008688, 0.106685, -0.261777, -0.009336, 0.965083, -0.086695];
const POSE2 = [0.964579, -0.000447, 0.263795, 0.623416, 0.000263, 1, 0.000732, 0.087096, -0.263795, -0.000637, 0.964579, -0.086681];
const OWN = [0.93629, -0.55019, 0.10918, 0.5, 0.28963, 1.91285, -0.01848, 0.3, -0.19867, 0.19569, 0.48759, 0.2];
const TURN = [0.79339, -0.08633, 0.74455, 0.66241, 0.70311, -1.67633, -0.20373, 0.52148, -0.04538];
const turned = (x, y, z) => [...TURN.slice(0, 3), x, ...TURN.slice(3, 6), y, ...TURN.slice(6), z];
function scene({ render = [200, 100], lens = {}, ...settings } = {}) {
  const doc = createDocument();
  Object.assign(doc.render, { width: render[0], height: render[1] });
  const free = { id: 'f', name: 'Free', points: { 0: [140, 35], 2: [60, 80], 5: [70, 80] }, off: { 5: true } };
  const clip = { id: 'c', name: 'clip', kind: 'VIDEO', width: 200, height: 100, start: 1, length: 30, camera: { sensor: 36, lens: 35 }, tracks: [free, { id: 't', name: 'T0', points: { 0: [50, 50] } }], solve: solve(POSE, [-0.416748, -0.624633, -2.443867], 't'),
    objects: [{ id: 'o', name: 'Obj', scale: 1.7, tracks: [{ id: 'o3', name: 'O3', points: { 0: [50, 50] } }, { id: 'n', name: 'N', points: { 0: [50, 50] } }], solve: solve(POSE2, [-0.43972, 0.057203, -2.548451], 'o3') }] };
  doc.clips = [clip];
  const camera = addObject(doc, { type: 'CAMERA', name: 'Cam', location: [1, -6, 2], rotation: [1.2 * DEG, 0.1 * DEG, 0.2 * DEG], data: { ...defaultCamera(), lens: 40, sensor: 36, shiftX: 0.1, fit: 'AUTO', ...lens } });
  doc.activeCamera = camera.id;
  const wall = addObject(doc, { type: 'MESH', name: 'wall', location: [0, 3, 0], rotation: [0.1 * DEG, 0.2 * DEG, 0.3 * DEG], scale: [1, 1, 2], data: { verts: [[-20, 0, -20], [20, 0, -20], [20, 0.5, 20], [-20, 0.5, 20]], faces: [[0, 1, 2, 3]] } });
  const c = { ...createConstraint('FOLLOW_TRACK'), clip: 'c', track: 'Free', ...settings };
  const on = addObject(doc, { name: 'E', location: [0.5, 0.3, 0.2], rotation: [0.1 * DEG, 0.2 * DEG, 0.3 * DEG], scale: [1, 2, 0.5], constraints: [c] });
  setFrame(doc, 1);
  return { doc, clip, camera, wall, c, on, look: () => worldMatrix(doc, on) };
}

describe('Follow Track in the picture', () => {
  test('puts the owner on the camera\'s line of sight at its own distance, turned with the camera and keeping its own turn and size', () => {
    same(scene().look(), turned(1.28444, 0.37092, -0.10175));
    const far = scene();
    far.on.location = [1, -9, 2];
    same(far.look(), turned(1.11955, -3.32233, 1.11664), 4e-5, 'behind the camera');
  });
  test('Stretch, Fit and Crop say how a clip of another shape lies on the picture', () => {
    same(scene({ render: [100, 100] }).look(), turned(1.29282, 0.53406, 0.30319), 4e-5, 'stretch');
    same(scene({ render: [100, 100], frameMethod: 'FIT' }).look(), turned(1.28444, 0.37092, -0.10175), 4e-5, 'fit');
    same(scene({ render: [100, 100], frameMethod: 'CROP' }).look(), turned(2.4283, 0.76423, 0.18695), 4e-5, 'crop');
    same(scene({ render: [400, 100] }).look(), turned(1.28024, 0.28935, -0.30421), 4e-5, 'wide, stretch');
    same(scene({ render: [400, 100], frameMethod: 'FIT' }).look(), turned(0.71251, 0.17426, -0.24609), 4e-5, 'wide, fit');
    same(scene({ render: [400, 100], frameMethod: 'CROP' }).look(), turned(1.28444, 0.37092, -0.10175), 4e-5, 'wide, crop');
    same(scene({ render: [100, 200], lens: { shiftX: 0 } }).look(), turned(0.15735, 0.30388, 0.41943), 4e-5, 'tall');
    // With the film moved along the picture's shorter side the owner is still seen where the marker is: 2 × 0.05 of half the longer side up.
    const { doc, camera, look } = scene({ lens: { shiftY: 0.05 } });
    const p = new Vector3(...spot(look())).applyMatrix4(worldMatrix(doc, camera).invert());
    assert.ok(Math.abs((p.y / -p.z) / 0.45 - (0.3 / 2 + 0.1)) < 1e-9);
  });
  test('an orthographic camera sees straight ahead', () => same(scene({ lens: { kind: 'ORTHO', orthoScale: 7 } }).look(), turned(1.63078, 0.47379, -0.05509)));
  test('a depth object is what the line of sight meets; missing it changes nothing', () => {
    const { wall, c, look } = scene();
    c.depthObject = wall.id;
    same(look(), turned(1.4373, 3.79477, -1.23127));
    wall.location = [0, -50, 0];
    same(look(), turned(1.28444, 0.37092, -0.10175));
    const ortho = scene({ lens: { kind: 'ORTHO', orthoScale: 7 } });
    ortho.c.depthObject = ortho.wall.id;
    same(ortho.look(), turned(1.96861, 3.94107, -1.15577));
  });
  test('Undistorted goes by where the marker would be without the lens\'s bend', () => {
    const { clip, c, look } = scene();
    clip.camera.k1 = 0.2;
    same(look(), turned(1.28444, 0.37092, -0.10175));
    c.undistorted = true;
    same(look(), turned(1.2737, 0.36723, -0.10446));
  });
  test('between markers the last one holds, switched off or not', () => {
    const { doc, look } = scene();
    for (const [frame, want] of [[0, [1.28444, 0.37092, -0.10175]], [2, [1.28444, 0.37092, -0.10175]], [4, [-1.01167, -0.57885, -1.08407]], [8, [-0.7278, -0.5213, -1.11313]]]) { doc.frame = frame; same(look(), turned(...want), 4e-5, `frame ${frame}`); }
  });
  test('part of the influence blends place, turn and stretch, and a parent counts as the owner\'s own', () => {
    same(scene({ influence: 0.5 }).look(), [0.86124, -0.23172, 0.45627, 0.89222, 0.46568, 1.19118, -0.81823, 0.33546, -0.29308, 0.65606, 0.68229, 0.04913], 2e-3);
    const { doc, on, look } = scene();
    on.parent = addObject(doc, { name: 'P', location: [1, 1, 1], rotation: [0.3 * DEG, 0, 0], scale: [2, 2, 2] }).id;
    same(look(), [1.58677, -0.17267, 1.48911, 1.29436, 1.38606, 1.03519, -3.1761, 0.59316, 0.00225, 1.41193, -1.07748, -0.17506]);
  });
  test('without its track, its object or a camera it changes nothing', () => {
    for (const set of [{ track: 'Zip' }, { object: 'Nope' }, { track: '' }]) same(scene(set).look(), OWN);
    const { doc, look } = scene();
    doc.activeCamera = null;
    same(look(), OWN);
  });
});

describe('Follow Track in 3D and the solvers', () => {
  const settle = (s) => { s.doc.frame = 10; return s.look(); };
  const B3D = turned(2.85949, -7.54294, -0.32755);
  test('a track of the camera: the owner\'s own transform, then the place round the camera as it is without constraints', () => {
    const s = scene({ track: 'T0', use3D: true });
    same(settle(s), B3D);
    s.camera.constraints.push({ ...createConstraint('CAMERA_SOLVER'), clip: 'c' });
    same(s.look(), B3D, 4e-5, 'a solver on the camera makes no difference');
    s.c.influence = 0.3;
    same(s.look(), [0.89417, -0.34968, 0.30448, 1.20785, 0.38551, 1.47845, -0.4532, -2.05288, -0.27575, 0.56355, 0.70442, 0.04174], 2e-3);
  });
  test('the camera that was made with the solve runs along it, so its points stay where the solve has them', () => {
    const s = scene({ track: 'T0', use3D: true });
    s.clip.solve.cameraObject = s.camera.id;
    const p = s.clip.solve.camera[0];
    Object.assign(s.camera, { location: p.location, rotationMode: 'QUATERNION' });
    const at = new Matrix4().compose(new Vector3(...p.location), new Quaternion().fromArray(p.quaternion), new Vector3(1, 1, 1));
    s.camera.parent = addObject(s.doc, { name: 'Rig' }).id;
    s.camera.parentInverse = at.clone().multiply(worldMatrix(s.doc, s.camera).invert()).elements.slice();
    s.on.location = [0, 0, 0]; s.on.rotation = [0, 0, 0]; s.on.scale = [1, 1, 1];
    spot(settle(s)).forEach((x, i) => assert.ok(Math.abs(x - s.clip.solve.points[0][i]) < 1e-9));
  });
  test('a track of an object goes round the camera as it stands, sized as the object is; one without a solved point changes nothing', () => {
    const s = scene({ object: 'Obj', track: 'O3', use3D: true });
    same(settle(s), [1.63494, -0.14549, 0.86521, 1.09204, 0.33392, 1.19349, -3.04664, -3.81499, -0.35482, 0.88636, 0.01639, 0.11277]);
    s.camera.constraints.push({ ...createConstraint('CAMERA_SOLVER'), clip: 'c' });
    same(s.look(), [1.35163, -0.15551, 1.26162, 0.83403, 1.11817, 1.22191, -2.84157, -4.52485, -0.34797, 0.88656, -0.06871, 0.24867]);
    s.c.track = 'N';
    same(s.look(), OWN);
  });
  test('Camera Solver moves the camera from where it is put; Object Solver with the camera\'s own tracks goes with it', () => {
    const s = scene();
    s.camera.constraints.push({ ...createConstraint('CAMERA_SOLVER'), clip: 'c' });
    s.doc.frame = 10;
    same(worldMatrix(s.doc, s.camera), [0.88333, 0.01835, 0.46838, 1.58537, 0.42667, 0.38231, -0.81963, -5.75945, -0.1941, 0.92385, 0.32988, 2.006]);
    s.on.constraints = [{ ...createConstraint('OBJECT_SOLVER'), clip: 'c' }];
    same(s.look(), [0.874777, -0.456622, 0.213682, 1.537471, 0.473344, 0.428574, -0.427208, -5.97033, 0.103494, 1.899426, 0.147762, 2.300408]);
  });
});

describe('around them', () => {
  test('constraints of older documents work as they did until they are given the new settings', () => {
    const s = scene();
    const old = { type: 'FOLLOW_TRACK', name: 'Follow Track', enabled: true, clip: 'c', object: '', track: 'T0', camera: null, depth: 10, use3D: true, influence: 1 };
    s.on.constraints = [old];
    assert.ok(isOldConstraint(old));
    spot(s.look()).forEach((x, i) => assert.ok(Math.abs(x - s.clip.solve.points[0][i]) < 1e-9));
    s.doc.activeId = s.on.id;
    run({ doc: s.doc }, 'object.constraint_update', { index: 0 });
    assert.deepEqual([old.depth, old.undistorted, old.frameMethod, isOldConstraint(old)], [10, true, 'STRETCH', false]);
    old.use3D = false;
    old.track = 'Free';
    const eye = worldMatrix(s.doc, s.camera);
    assert.ok(Math.abs(new Vector3(...spot(s.look())).applyMatrix4(eye.invert()).z + 10) < 1e-9, 'its depth is kept');
  });
  test('a bone follows a track as an object does', () => {
    const s = scene();
    const rig = addObject(s.doc, { type: 'ARMATURE', name: 'Rig', data: { bones: [{ name: 'Bone', head: [0.5, 0.3, 0.2], tail: [0.5, 0.3, 1.2], parent: null, pose: { location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, constraints: [{ ...createBoneConstraint('FOLLOW_TRACK'), clip: 'c', track: 'Free' }] }] } });
    const bone = evaluatedArmature(s.doc, rig).bones[0];
    const at = bone.poseMatrix.slice(12, 15);
    [1.28444, 0.37092, -0.10175].forEach((x, i) => assert.ok(Math.abs(at[i] - x) < 4e-5, `${at} is not there`));
  });
  test('copies keep to the copied camera and wall, and a removed one is let go', () => {
    const s = scene();
    Object.assign(s.c, { camera: s.camera.id, depthObject: s.wall.id, object: 'Obj' });
    removeObject(s.doc, s.wall.id);
    assert.deepEqual([s.c.depthObject, s.c.camera], [null, s.camera.id]);
    removeObject(s.doc, s.camera.id);
    assert.deepEqual([s.c.camera, s.c.object], [null, 'Obj']);
  });
});
