// Robot workbench: forward kinematics against hand-worked poses, inverse kinematics round trips
// FK(IK(pose)) = pose over the workspace, joint limits, trajectories (joint and linear moves), playing back and
// the exported program read back.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import {
  DEFAULT_ROBOT, COMPACT_ROBOT, forward, inverse, frames, poseMatrix, eulerOf, position, planTrajectory, jointsAt, programText, parseProgram,
  matrixOfPlacement, placementOfMatrix, mul, invert, outOfLimits,
} from '../../src/wb/robot-kin.js';
import { robotOf, robotResult, playTrajectory } from '../../src/wb/robot.js';

before(async () => { await loadKernel(); });

const close = (a, b, tol = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < tol);
const poseErr = (A, B) => ({ pos: Math.hypot(A[3] - B[3], A[7] - B[7], A[11] - B[11]), rot: Math.max(...[0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => Math.abs(A[i] - B[i]))) });

test('the robot workbench is registered with its own icons', () => {
  const wb = WORKBENCHES.get('robot');
  assert.equal(wb.order, 95); assert.equal(wb.icon, 'robWorkbench');
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('rob.'));
  assert.ok(ids.length >= 8);
  for (const id of ids) { const c = COMMANDS.get(id); assert.ok(c.ko && c.en && c.icon.startsWith('rob'), id); }
});

test('forward kinematics: the zero pose and a turned base by hand', () => {
  const r = DEFAULT_ROBOT;
  // At zero: J2's −90° offset stands the upper arm (a2) up, the elbow offset a3 points up too and the forearm (d4)
  // and flange (d6) reach out along +x: TCP = (a1 + d4 + d6, 0, d1 + a2 + a3).
  const T = forward(r, [0, 0, 0, 0, 0, 0]);
  assert.ok(close(position(T), [150 + 640 + 100, 0, 450 + 600 + 120], 1e-6), `${position(T)}`);
  // The tool (flange z) points along +x at zero.
  assert.ok(close([T[2], T[6], T[10]], [1, 0, 0]));
  // J1 = 90° turns everything about Z.
  const T90 = forward(r, [90, 0, 0, 0, 0, 0]);
  assert.ok(close(position(T90), [0, 890, 1170], 1e-6), `${position(T90)}`);
  // Tool length moves the TCP along the flange's z.
  assert.ok(close(position(forward(r, [0, 0, 0, 0, 0, 0], { tcp: 80 })), [970, 0, 1170], 1e-6));
  // The frames chain: the last but one is the flange.
  assert.equal(frames(r, [0, 0, 0, 0, 0, 0]).length, 8);
});

test('inverse kinematics round trip FK(IK(p)) = p over the workspace, both robots', () => {
  let n = 0;
  for (const robot of [DEFAULT_ROBOT, COMPACT_ROBOT]) {
    // Poses made by FK from joint sets inside the limits: IK must land on the same pose (maybe other joints).
    const sets = [[10, 20, -30, 40, 50, 60], [-45, -10, 20, -60, 30, -90], [120, 35, -50, 10, -70, 200], [0, 0, 0, 0, 45, 0], [-150, 60, -100, 90, 100, -300], [80, -80, 40, -120, -20, 30]];
    for (const q of sets) {
      const target = forward(robot, q, { tcp: 50 });
      const sol = inverse(robot, target, { tcp: 50 });
      assert.ok(sol, `solved ${q}`);
      const e = poseErr(forward(robot, sol, { tcp: 50 }), target);
      assert.ok(e.pos < 1e-3 && e.rot < 1e-5, `pose ${q}: ${JSON.stringify(e)}`);
      assert.deepEqual(outOfLimits(robot, sol), [], 'within the limits');
      n++;
    }
  }
  // Seeded with the answer's neighbourhood, IK returns that configuration.
  const q = [30, 10, -20, 15, 40, -25];
  const sol = inverse(DEFAULT_ROBOT, forward(DEFAULT_ROBOT, q), { seed: q.map((v) => v + 3) });
  assert.ok(close(sol, q, 1e-3), `${sol}`);
  // A pose out of reach has no answer.
  assert.equal(inverse(DEFAULT_ROBOT, poseMatrix([5000, 0, 0], [0, 90, 0])), null);
  assert.ok(n === 12);
});

test('poses: Euler angles and placements convert both ways; a robot base placement moves the TCP', () => {
  const P = poseMatrix([100, 200, 300], [10, -20, 30]);
  assert.ok(close(eulerOf(P), [10, -20, 30], 1e-9));
  const pl = placementOfMatrix(P);
  assert.ok(poseErr(matrixOfPlacement(pl), P).rot < 1e-12);
  const base = poseMatrix([1000, 0, 0], [0, 0, 90]);
  const q = [10, 20, -30, 40, 50, 60];
  const T = forward(DEFAULT_ROBOT, q, { base });
  assert.ok(poseErr(T, mul(base, forward(DEFAULT_ROBOT, q))).pos < 1e-9);
  const sol = inverse(DEFAULT_ROBOT, T, { base });
  assert.ok(poseErr(forward(DEFAULT_ROBOT, sol, { base }), T).pos < 1e-3);
  assert.ok(poseErr(mul(invert(base), base), poseMatrix([0, 0, 0])).pos < 1e-9);
});

test('a trajectory: joint move then a straight line, the TCP on the line', () => {
  const r = DEFAULT_ROBOT; const tcp = 80;
  const A = poseMatrix([900, -200, 600], [0, 180, 0]);
  const B = poseMatrix([900, 200, 600], [0, 180, 0]);
  const C = poseMatrix([700, 200, 400], [0, 180, 0]);
  const plan = planTrajectory(r, [{ pose: A, type: 'joint', speed: 60 }, { pose: B, type: 'linear', speed: 200 }, { pose: C, type: 'joint', speed: 90 }], { tcp, dt: 0.02 });
  assert.equal(plan.segments.length, 2);
  assert.ok(Math.abs(plan.segments[0].time - 2) < 0.05, `400 mm at 200 mm/s: ${plan.segments[0].time}`);
  // During the linear move the TCP stays on the segment A–B with the same orientation.
  const lin = plan.samples.filter((s) => s.t <= plan.segments[0].time + 1e-9);
  for (const s of lin) {
    const T = forward(r, s.q, { tcp });
    assert.ok(Math.abs(T[3] - 900) < 1e-3 && Math.abs(T[11] - 600) < 1e-3 && T[7] > -200 - 1e-3 && T[7] < 200 + 1e-3, `on the line: ${position(T)}`);
    assert.ok(Math.abs(T[10] + 1) < 1e-5, 'tool pointing down');
  }
  // It ends at C.
  assert.ok(poseErr(forward(r, plan.samples.at(-1).q, { tcp }), C).pos < 1e-3);
  assert.ok(close(jointsAt(plan, plan.duration), plan.samples.at(-1).q));
  // Program text: MOVEJ / MOVEL lines that read back.
  const text = programText('Pick place', r, [{ pose: A, type: 'joint', speed: 60 }, { pose: B, type: 'linear', speed: 200 }, { pose: C, type: 'joint', speed: 90 }], plan, { tcp });
  const read = parseProgram(text);
  assert.deepEqual(read.map((m) => m.type), ['joint', 'linear', 'joint']);
  assert.ok(close(read[1].pose.slice(0, 3), [900, 200, 600], 1e-3));
  assert.ok(poseErr(forward(r, read[2].joints, { tcp }), C).pos < 0.01, 'MOVEJ joints reach C');
  assert.ok(poseErr(forward(r, read[0].joints, { tcp }), A).pos < 0.01, 'MOVEJ joints reach A');
  assert.match(text, /^; Pick place\n/);
});

test('robot objects in a document: joints as properties, limits warned, waypoints, trajectory and playback', async () => {
  const doc = new CadDocument({ name: 'robot' });
  doc.kernel = rep; doc.language = 'en';
  doc.addObject('rob.robot', { name: 'Robot', props: { J5: 45, ToolLength: 80 } });
  await doc.recompute();
  const r = doc.results.get('Robot');
  assert.ok(!r.error && r.mesh.triangles.length > 100 && r.mesh.colors.length === r.mesh.vertices.length);
  assert.ok(poseErr(r.tcp, forward(DEFAULT_ROBOT, [0, 0, 0, 0, 45, 0], { tcp: 80 })).pos < 1e-9);
  doc.setProp('Robot', 'J2', 150);
  await doc.recompute();
  assert.ok(doc.results.get('Robot').warnings?.some((w) => /J2/.test(w)), 'limit warning');
  doc.setProp('Robot', 'J2', 0);
  // Two waypoints from poses, a linear move between.
  const A = poseMatrix([900, -150, 500], [0, 180, 0]); const B = poseMatrix([900, 150, 500], [0, 180, 0]);
  doc.addObject('rob.waypoint', { name: 'W1', props: { Placement: placementOfMatrix(A), MoveType: 'joint', Speed: 90 } });
  doc.addObject('rob.waypoint', { name: 'W2', props: { Placement: placementOfMatrix(B), MoveType: 'linear', Speed: 300 } });
  doc.addObject('rob.trajectory', { name: 'Traj', props: { Robot: 'Robot', Waypoints: ['W1', 'W2'] } });
  await doc.recompute();
  const t = doc.results.get('Traj');
  assert.ok(!t.error, t.error);
  assert.ok(Math.abs(t.plan.duration - 1) < 0.05);
  assert.ok(t.lines[0].points.length > 10);
  // Playback (frames stepped by the test): the robot ends at W2, as one undo step.
  const app = {
    doc: () => doc, syncScene: () => {}, recompute: () => doc.recompute(),
    transact: (label, fn) => doc.transact(label, fn),
  };
  let frames = 0;
  const before = doc.undoStack.length;
  const out = await playTrajectory(app, 'Traj', { rate: 1000, frame: (fn) => { frames++; fn(); } });
  assert.ok(out.finished);
  assert.equal(doc.undoStack.length, before + 1);
  assert.ok(poseErr(doc.results.get('Robot').tcp, B).pos < 1e-3, 'robot at the last waypoint');
  // Unreachable waypoint: the trajectory reports it.
  doc.setProp('W2', 'Placement', placementOfMatrix(poseMatrix([5000, 0, 0])));
  await doc.recompute();
  assert.match(doc.results.get('Traj').error ?? '', /waypoint 2/);
  // A custom robot uses the DH lists.
  doc.setProp('Robot', 'Preset', 'custom'); doc.setProp('Robot', 'DH_d', [400, 0, 0, 640, 0, 100]);
  assert.equal(robotOf(doc.get('Robot').props).d[0], 400);
  assert.ok(robotResult(doc.get('Robot').props).info.Z > 0);
});
