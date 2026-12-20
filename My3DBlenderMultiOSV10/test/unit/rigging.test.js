// Rigs: edit mode, pose mode, pose assets, bendy bones, skinning, scripts and .blend rigs, against numbers the reference program gave.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { boneFrame, bonePoseMatrices, createArmature, createBone, createBoneConstraint, restBoneMatrix } from '../../src/core/armature.js';
import { insertKey } from '../../src/core/anim.js';
import { boneSegments } from '../../src/core/bbone.js';
import { addObject, constraintPath, createDocument, deserialize, evaluatedArmature, serialize, setFrame, worldMatrix } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { getOp, run } from '../../src/core/ops.js';
import { importBlendScene } from '../../src/core/blendscene.js';
import { exportFBXScene, importFBXScene } from '../../src/core/fbxscene.js';
import { drawBones } from '../../src/core/bonedraw.js';
import { boneVisible, editJoints, headOn, isHeld, moveJoints, restPose, selectBone, syncJoints, tailOn } from '../../src/core/bonekit.js';
import { basisOf, columnSizes, outOfFrame, restTurn, rotationKey, turnAs } from '../../src/core/bonepose.js';
import { IK_SETTINGS, addIK, iksOf, ikTrees, solveTree } from '../../src/core/ikchain.js';
import { layAlong } from '../../src/core/splineik.js';
import { blendPoseAsset, makePoseAsset } from '../../src/core/poseassets.js';
import { runPython } from '../../src/core/python.js';
import { skinOf, skinPoints } from '../../src/core/skinning.js';
import * as data from './rigging.data.js';

const unpack = (s) => JSON.parse(gunzipSync(Buffer.from(s, 'base64')));
const DEG = 180 / Math.PI;
const off = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
const unit = (q) => { const n = Math.hypot(...q); return q.map((x) => x / n); };
const near = (a, b, limit, what) => assert.ok(off([...a], [...b]) <= limit, `${what}: ${[...a].map((x) => x.toFixed(5))} is not ${[...b].map((x) => x.toFixed(5))}`);
const defaults = (op, props) => ({ ...Object.fromEntries(op.props.map((p) => [p.name, p.def])), ...props });

const BENDS = { bbone_rollin: 'bboneRollIn', bbone_rollout: 'bboneRollOut', bbone_curveinx: 'bboneCurveInX', bbone_curveinz: 'bboneCurveInZ', bbone_curveoutx: 'bboneCurveOutX', bbone_curveoutz: 'bboneCurveOutZ', bbone_easein: 'bboneEaseIn', bbone_easeout: 'bboneEaseOut' };
function givePose(b, p) {
  b.rotationMode = p.mode;
  b.pose = { location: [...p.loc], rotation: [0, 0, 0], scale: [...p.scale] };
  const q = new Quaternion().setFromEuler(new Euler(...p.eul, 'ZYX'));
  if (p.mode === 'QUATERNION') b.pose.quaternion = [q.w, q.x, q.y, q.z]; else if (p.mode === 'AXIS_ANGLE') b.pose.axisAngle = turnAs(q, 'AXIS_ANGLE'); else b.pose.rotation = p.eul.map((x) => x * DEG);
  for (const [k, v] of Object.entries(p.bb)) b.pose[BENDS[k]] = /roll/.test(k) ? v * DEG : v;
}
/** A document with a rig as a case of the witness describes it. */
function stage(rigs, c, mode) {
  const doc = createDocument();
  doc.objects.length = 0;
  doc.cursor = [...c.cursor];
  const rig = rigs[c.rig];
  const arm = { bones: rig.map((b) => ({ name: b.name, head: [...b.head], tail: [...b.tail], roll: b.roll, useRoll: true, parent: b.parent ? rig.findIndex((x) => x.name === b.parent) : null, connected: b.conn, pose: restPose(), ik: null })) };
  const at = (n) => arm.bones.find((b) => b.name === n);
  for (const [k, v] of Object.entries(c.colors ?? {})) at(k).color = { palette: v };
  if (c.collections) {
    arm.collections = Object.keys(c.collections).map((name) => ({ name, parent: null, visible: true, solo: false }));
    for (const [k, v] of Object.entries(c.collections)) for (const n of v) (at(n).collections ??= []).push(k);
  }
  if (c.mirror) arm.useMirrorX = true;
  if (c.active) arm.active = rig.findIndex((b) => b.name === c.active);
  const ob = addObject(doc, { type: 'ARMATURE', name: 'rig', data: arm });
  Object.assign(doc, { activeId: ob.id, selected: [ob.id], mode });
  return { doc, ob, arm, at };
}
const each = (cases, go) => { const by = Map.groupBy(cases, (c) => c.op); for (const [id, list] of by) test(`${id} (${list.length})`, () => list.forEach((c, n) => go(c, `${id} ${n}`))); };

describe('armature edit mode: the same bones, rolls, parents, names and selection as the reference', () => {
  const { rigs, cases } = unpack(data.edit);
  each(cases, (c, what) => {
    const { doc, ob, arm, at } = stage(rigs, c, 'EDIT');
    for (const b of arm.bones) { b.selHead = false; b.selTail = false; }
    for (const s of c.sel) { const [n, part] = s.split(':'); const b = at(n); if (part !== 'tail') { b.selHead = true; if (isHeld(b)) arm.bones[b.parent].selTail = true; } if (part !== 'head') b.selTail = true; }
    syncJoints(arm);
    for (const n of c.hide ?? []) at(n).hideEdit = true;
    const op = getOp(c.op);
    const props = defaults(op, c.props);
    if ('roll' in props) props.roll *= DEG;
    if (op.poll({ doc })) op.exec({ doc }, props);
    if (c.translate) moveJoints(arm, new Map(editJoints(arm).map((j) => [j.key, j.point.map((x, k) => x + c.translate[k])])));
    assert.deepEqual(arm.bones.map((b) => b.name).sort(), c.want.bones.map((b) => b.name).sort(), what);
    // The joint of connected bones is one point here: it is selected when the reference has either of its ends selected.
    for (let round = 0; round < 2; round++) for (const b of c.want.bones) { const up = b.conn && c.want.bones.find((x) => x.name === b.parent); if (up) b.s[1] = up.s[2] = b.s[1] || up.s[2]; }
    for (const b of c.want.bones) b.s[0] = b.s[1] && b.s[2];
    for (const b of c.want.bones) {
      const m = at(b.name) ?? arm.bones.find((x) => x.name === b.name);
      near(m.head, b.head, 2e-5, `${what} ${b.name} head`);
      near(m.tail, b.tail, 2e-5, `${what} ${b.name} tail`);
      if (off(m.head, m.tail) > 1e-6) near(restBoneMatrix(m).elements.slice(0, 3), b.x, 3e-4, `${what} ${b.name} x axis`);
      assert.deepEqual([m.parent != null ? arm.bones[m.parent].name : null, Boolean(m.connected), Boolean(m.hideEdit), Boolean(m.sel), headOn(m), tailOn(m)], [b.parent, b.conn, b.hide, ...b.s], `${what} ${b.name}`);
    }
    assert.equal(arm.bones[arm.active ?? -1]?.name ?? null, c.want.active, `${what} active`);
    if (c.want.others) assert.deepEqual(doc.objects.find((o) => o !== ob).data.bones.map((b) => b.name).sort(), [...c.want.others[0]].sort());
  });
});

describe('pose mode: the same poses and selection as the reference', () => {
  const { rigs, cases } = unpack(data.pose);
  each(cases, (c, what) => {
    const { doc, ob, arm, at } = stage(rigs, c, 'POSE');
    doc.markers = (c.markers ?? []).map(([frame, sel]) => ({ frame, sel, name: 'm' }));
    if (!c.pose) for (const b of arm.bones) { b.rotationMode = 'QUATERNION'; b.pose.quaternion = [1, 0, 0, 0]; }
    for (const [f, p] of Object.entries(c.keys ?? {})) arm.bones.forEach((b, i) => {
      givePose(b, p[b.name]);
      for (const [k, v] of Object.entries(b.pose)) { if (/rotation|quaternion|axisAngle/.test(k) && k !== rotationKey(b)) continue; for (const [path, x] of Array.isArray(v) ? v.map((y, n) => [`${k}.${n}`, y]) : [[k, v]]) insertKey(arm, `bones.${i}.pose.${path}`, +f, x, 'LINEAR'); }
    });
    if (c.keys) for (const keys of Object.values(arm.anim.fcurves)) for (const k of keys) if ((c.selkeys ?? []).length) k.sel = true;
    if (c.pose && !c.keys) for (const b of arm.bones) givePose(b, c.pose[b.name]);
    if (c.cons) for (const [n, type, to] of [['head', 'COPY_ROTATION', 'stray'], ['arm.L', 'COPY_LOCATION', 'shin.L']]) at(n).constraints = [{ ...createBoneConstraint(type), target: ob.id, subtarget: to }];
    setFrame(doc, c.frame ?? 1);
    for (const [n, l] of Object.entries(c.locks ?? {})) { const b = at(n); if (l.lock_location) b.lockLocation = l.lock_location; if (l.lock_rotation) b.lockRotation = l.lock_rotation; if (l.lock_scale) b.lockScale = l.lock_scale; b.lockRotations4d = l.lock_rotations_4d; b.lockRotationW = l.lock_rotation_w; }
    const choose = (names) => { for (const b of arm.bones) if (names.includes(b.name)) b.sel = true; else delete b.sel; };
    if (c.copy) { choose(c.copy); getOp('pose.copy').exec({ doc }, {}); }
    if (c.after) for (const b of arm.bones) givePose(b, c.after[b.name]);
    choose(c.sel);
    for (const n of c.hide ?? []) at(n).hide = true;
    const op = getOp(c.op);
    if (op.poll({ doc })) op.exec({ doc }, defaults(op, c.props));
    const poses = bonePoseMatrices(arm);

    for (const b of c.want.bones) {
      const i = arm.bones.findIndex((x) => x.name === b.name);
      const m = arm.bones[i];
      assert.ok(m, `${what}: ${b.name} is there`);
      near(m.pose.location, b.loc, 3e-5, `${what} ${b.name} location`);
      near(m.pose.scale, b.scale, 3e-5, `${what} ${b.name} scale`);
      assert.deepEqual([m.rotationMode, Boolean(m.sel), Boolean(m.hide)], [b.mode, b.sel, b.hide], `${what} ${b.name}`);
      const key = rotationKey(m);
      const now = m.pose[key] ?? restTurn(key);
      near(key === 'quaternion' ? unit(now) : now, key === 'quaternion' ? unit(b.rot) : key === 'axisAngle' ? [b.rot[0] * DEG, ...b.rot.slice(1)] : b.rot.map((x) => x * DEG), 3e-3, `${what} ${b.name} ${key}`);
      if (!c.cons) near(poses[i].elements, b.m, 3e-4, `${what} ${b.name} matrix`);
    }
    assert.equal(arm.bones[arm.active ?? -1]?.name ?? null, c.want.active, `${what} active`);
  });
});

describe('rigs at work', () => {
  const evals = unpack(data.evals);
  const of = (kind) => evals.filter((c) => c.kind === kind);
  test('poses: rotation modes, every way of inheriting turn and size, local location', () => {
    for (const [n, c] of of('pose').entries()) bonePoseMatrices(c.arm).forEach((m, i) => near(m.elements, c.want[i], 2e-5, `rig ${n} bone ${i}`));
  });
  test('bendy bones: segments from handles, curves, rolls, eases and sizes', () => {
    for (const [n, c] of of('bbone').entries()) {
      const [rests, poses] = [c.arm.bones.map(restBoneMatrix), bonePoseMatrices(c.arm)];
      c.arm.bones.forEach((b, i) => boneSegments(c.arm, i, poses, rests).forEach((m, k) => near(m.elements, c.want[i][k], 2e-4, `rig ${n} bone ${i} segment ${k}`)));
    }
  });
  test('skinning on a chain of sharply bent bendy bones, 3 to 16 segments: every point where the reference puts it', () => {
    for (const [n, c] of unpack(data.curved).entries()) {
      const [rests, poses] = [c.arm.bones.map(restBoneMatrix), bonePoseMatrices(c.arm)];
      skinPoints(c.verts, c.groups, skinOf(c.arm, poses, rests, false), new Matrix4(), { useVertexGroups: true }).forEach((p, i) => near(p, c.want[i], 1e-4 * c.long, `rig ${n} point ${i}`));
    }
  });
  test('skinning: groups, envelopes, bendy bones and kept volume', () => {
    for (const [n, c] of of('skin').entries()) {
      const [rests, poses] = [c.arm.bones.map(restBoneMatrix), bonePoseMatrices(c.arm)];
      const m = c.mods[0];
      const to = new Matrix4().fromArray(c.aw).invert().multiply(new Matrix4().fromArray(c.mw));
      const got = skinPoints(c.verts, c.groups, skinOf(c.arm, poses, rests, m.preserveVolume), to, { useVertexGroups: m.useVertexGroups, useBoneEnvelopes: m.useEnvelopes, useDeformPreserveVolume: m.preserveVolume });
      const errors = got.map((p, i) => off(p, c.want[i])).sort((a, b) => a - b);
      assert.ok(errors[Math.floor(errors.length * 0.9)] < 1e-3, `rig ${n}: nine in ten within a thousandth, not ${errors[Math.floor(errors.length * 0.9)]}`);
    }
  });
  test('inverse kinematics: limits, locks, stiffness, stretch, poles, weights and several goals on overlapping chains bend every bone alike', () => {
    for (const [n, { arm, iks, want }] of unpack(data.ik).entries()) {
      for (const s of iks) addIK(arm.bones[s.bone], { full: true, enabled: !s.mute, chain: s.chain, useTail: s.tail, poleAngle: s.poleAngle, useRotation: s.rot, useLocation: s.loc ?? true, orientWeight: s.orient, weight: s.weight, useStretch: s.stretch, influence: s.influence, iterations: s.iterations, goal: s.sub != null ? true : s.target && new Matrix4().fromArray(s.target), of: s.sub, at: s.pole && new Vector3(...s.pole) });
      const rests = arm.bones.map(restBoneMatrix);
      for (const [, trees] of ikTrees(arm)) for (const tree of trees) {
        const poses = bonePoseMatrices(arm);
        for (const { index, matrix } of solveTree(arm, tree, poses, rests, ({ ik }) => ({ goal: ik.of != null ? poses[ik.of] : ik.goal, pole: ik.at }))) arm.bones[index].poseMatrix = [...matrix.elements];
      }
      bonePoseMatrices(arm).forEach((m, i) => near(m.elements, want[i], 2e-4, `rig ${n} bone ${i}`));
    }
  });
  test('spline IK: every way to keep length and thickness, past the end of the curve too', () => {
    const camel = (s) => s.replace(/_([a-z])/g, (m, c) => c.toUpperCase());
    for (const [n, { arm, c, points, loc, want }] of unpack(data.spline).entries()) {
      const rule = Object.fromEntries(Object.entries(c).map(([k, v]) => [camel(k), v]));
      const poses = bonePoseMatrices(arm);
      const chain = [];
      for (let i = 3; i != null && chain.length < rule.chainCount; i = arm.bones[i].parent) chain.unshift(i);
      const path = constraintPath({ splines: [{ kind: 'POLY', cyclic: false, points: points.map((p) => p.slice(0, 3)), radius: points.map((p) => p[3]) }], resolution: 12 });
      const natural = (k, before) => { const now = [...poses]; if (before) now[chain[k - 1]] = before; return outOfFrame(boneFrame(arm, chain[k], now), basisOf(arm.bones[chain[k]])); };
      const laid = layAlong(rule, path, new Matrix4().setPosition(...loc), natural, chain.map((i) => Math.hypot(...arm.bones[i].tail.map((x, k) => x - arm.bones[i].head[k]))), chain.map((i) => arm.bones[i].pose.scale));
      laid.forEach((m, k) => {
        const w = new Matrix4().fromArray(want[chain[k]]);
        near(m.elements.slice(12, 15), w.elements.slice(12, 15), 1.5e-3, `rig ${n} bone ${k} place`);
        near(columnSizes(m), columnSizes(w), 2e-3, `rig ${n} bone ${k} size`);
      });
    }
  });
  test('moving, turning and sizing posed bones: auto IK, mirrored and mirrored relative to where they were', () => {
    for (const [n, c] of unpack(data.auto).entries()) {
      const doc = createDocument();
      doc.objects.length = 0;
      const ob = addObject(doc, { type: 'ARMATURE', name: 'rig', data: { ...c.arm, autoIK: c.auto, poseMirrorX: c.mirror, poseMirrorRelative: c.rel } });
      Object.assign(doc, { activeId: ob.id, selected: [ob.id], mode: 'POSE' });
      c.arm.bones.forEach((b, i) => { b.sel = c.sel.includes(b.name); if (b.sel) ob.data.active = i; });
      const [id, props] = { translate: ['transform.translate', { value: c.value }], rotate: ['transform.rotate', { angle: -c.value[0] * DEG, orient_axis: 'Z' }], resize: ['transform.resize', { value: c.value.map((x) => 1 + x) }] }[c.kind];
      run({ doc }, id, props);
      bonePoseMatrices(ob.data).forEach((m, i) => near(m.elements, c.want[i], 2e-4, `case ${n} ${c.kind} bone ${i}`));
    }
  });
  test('two IKs of one bone: the first that is on and has a goal works, and they are kept, copied and taken away one by one', () => {
    const doc = createDocument();
    doc.objects.length = 0;
    const arm = { bones: [createBone('a', [0, 0, 0], [0, 0.1, 1]), createBone('b', [0, 0.1, 1], [0, 0, 2], 0), createBone('c', [0, 0, 2], [0, 0, 3], 1)] };
    const ob = addObject(doc, { type: 'ARMATURE', name: 'rig', data: arm });
    const at = (name, location) => addObject(doc, { type: 'EMPTY', name, location });
    const [one, two] = [at('one', [1, 0, 2]), at('two', [-1, 0, 2])];
    for (const t of [one, two]) addIK(arm.bones[2], { ...IK_SETTINGS, target: t.id, chain: 3 });
    const side = () => { setFrame(doc, 1); return new Vector3(0, 1, 0).applyMatrix4(bonePoseMatrices(evaluatedArmature(doc, ob))[2]).x; };
    assert.ok(Math.abs(side() - 1) < 1e-2, 'the first');
    arm.bones[2].ik.enabled = false;
    assert.ok(Math.abs(side() + 1) < 1e-2, 'the second when the first is off');
    const back = deserialize(serialize(doc)).objects.find((o) => o.type === 'ARMATURE').data.bones[2];
    assert.deepEqual(iksOf(back).map((k) => [k.target, k.enabled !== false]), [[one.id, false], [two.id, true]]);
  });
  test('a new bone turns by a quaternion, a bone from before keeps its angles', () => {
    const doc = createDocument();
    doc.objects.length = 0;
    const ctx = { doc, history: new History() };
    ctx.history.reset(doc);
    run(ctx, 'object.armature_add');
    const arm = doc.objects[0].data;
    assert.equal(arm.bones[0].rotationMode, 'QUATERNION');
    assert.equal(rotationKey(createBone('old', [0, 0, 0], [0, 0, 1])), 'rotation');
    doc.mode = 'POSE';
    selectBone(arm.bones[0], true);
    run(ctx, 'transform.rotate', { angle: 90, orient_axis: 'X' });
    near(arm.bones[0].pose.quaternion.map(Math.abs).sort(), [0, 0, Math.SQRT1_2, Math.SQRT1_2], 1e-6, 'a quarter turn');
  });
});

describe('pose library', () => {
  const lib = unpack(data.lib);
  test('blending a pose asset moves the chosen bones, or all, as far as the reference does', () => {
    const modes = ['QUATERNION', 'QUATERNION', 'XYZ', 'AXIS_ANGLE'];
    const arm = { bones: ['Arm.L', 'Arm.R', 'Spine', 'Tail'].map((n, i) => ({ ...createBone(n, [i, 0, 0], [i, 0, 1]), rotationMode: modes[i], bbone: { segments: 1 } })) };
    const pose = (k) => {
      const rest = () => ({ location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
      arm.bones[0].pose = { ...rest(), location: [k, 0.5 * k, 0.2 * k], scale: [1 + k * 0.5, 1, 1], quaternion: unit([1, 0.3 * k, 0.2 * k, -0.4 * k]) };
      arm.bones[1].pose = { ...rest(), quaternion: [1, 0, 0, 0] };
      arm.bones[2].pose = { ...rest(), rotation: [0.5 * k * DEG, -0.4 * k * DEG, 2 * k * DEG], bboneCurveInX: 0.3 * k };
      arm.bones[3].pose = { ...rest(), axisAngle: [1.2 * k * DEG, 0, 1, 0] };
    };
    const choose = (names) => arm.bones.forEach((b) => selectBone(b, names.includes(b.name)));
    pose(1); choose(arm.bones.map((b) => b.name));
    const asset = makePoseAsset(arm, 'X');
    for (const [key, want] of Object.entries(lib)) {
      const [names, factor] = key.split('|');
      pose(-0.4); arm.bones[1].pose.location = [0.1, 0.2, 0.3]; choose(names.split(','));
      blendPoseAsset(arm, asset, { factor: +factor });
      for (const b of arm.bones) {
        const w = want[b.name];
        near(b.pose.location, w.loc, 1e-5, `${key} ${b.name} location`);
        near(b.pose.scale, w.s, 1e-5, `${key} ${b.name} scale`);
      }
      near(arm.bones[0].pose.quaternion, want['Arm.L'].q, 1e-5, `${key} quaternion`);
      near(arm.bones[2].pose.rotation.map((x) => x / DEG), want.Spine.e, 1e-5, `${key} angles`);
      near([arm.bones[2].pose.bboneCurveInX, arm.bones[3].pose.axisAngle[0] / DEG], [want.Spine.bb, want.Tail.aa[0]], 1e-5, `${key} bend and axis angle`);
    }
  });
  test('an asset is made, put on mirrored, changed and undone, and stays in the saved document', () => {
    const doc = createDocument();
    doc.objects.length = 0;
    const history = new History();
    history.reset(doc);
    const ctx = { doc, history };
    const arm = { bones: [createBone('Arm.L', [1, 0, 0], [2, 0, 0]), createBone('Arm.R', [-1, 0, 0], [-2, 0, 0])] };
    const ob = addObject(doc, { type: 'ARMATURE', name: 'rig', data: arm });
    Object.assign(doc, { activeId: ob.id, selected: [ob.id], mode: 'POSE' });
    selectBone(arm.bones[0], true);
    arm.bones[0].pose.location = [1, 2, 3];
    assert.notEqual(run(ctx, 'poselib.create_pose_asset', { pose_name: 'Reach' }), 'CANCELLED');
    const id = doc.poseAssets[0].id;
    assert.deepEqual(Object.keys(doc.poseAssets[0].pose), ['Arm.L']);
    selectBone(arm.bones[0], false);
    run(ctx, 'poselib.apply_pose_asset', { asset: id, flipped: true });
    assert.deepEqual(arm.bones[1].pose.location, [-1, 2, 3]);
    run(ctx, 'poselib.pose_asset_select_bones', { asset: id });
    assert.deepEqual(arm.bones.map((b) => Boolean(b.sel)), [true, false]);
    selectBone(arm.bones[1], true);
    run(ctx, 'poselib.asset_modify', { asset: id, mode: 'ADD' });
    assert.deepEqual(Object.keys(doc.poseAssets[0].pose), ['Arm.L', 'Arm.R']);
    assert.deepEqual(deserialize(serialize(doc)).poseAssets[0].pose, doc.poseAssets[0].pose);
    run(ctx, 'poselib.asset_delete', { asset: id });
    assert.equal(doc.poseAssets?.length ?? 0, 0);
    const names = () => (ctx.doc.poseAssets ?? []).map((a) => [a.name, Object.keys(a.pose).length]);
    const back = () => { ctx.doc = deserialize(history.undo()); };
    back();
    assert.deepEqual(names(), [['Reach', 2]], 'the asset is back');
    back();
    assert.deepEqual(names(), [['Reach', 1]], 'and without the second bone');
    ctx.doc = deserialize(history.redo());
    assert.deepEqual(names(), [['Reach', 2]], 'and with it again');
  });
});

describe('bones drawn and shown', () => {
  test('a rig from before has every new setting at its default and poses as it did', () => {
    const arm = createArmature();
    arm.bones.push(createBone('Tip', [0, 0, 1], [0, 1, 1], 0));
    arm.bones[0].pose.rotation = [30, 0, 0];
    const tip = new Vector3(0, 1, 0).applyMatrix4(bonePoseMatrices(arm)[1]);
    const head = new Vector3().setFromMatrixPosition(bonePoseMatrices(arm)[1]);
    assert.ok(Math.abs(head.length() - 1) < 1e-9 && Math.abs(tip.distanceTo(head) - 1) < 1e-9);
    assert.equal(Object.keys(deserialize(serialize({ ...createDocument(), objects: [] })).poseAssets ?? {}).length, 0);
    assert.ok(boneVisible(arm, 0) && boneVisible(arm, 1));
  });
  test('collections hide their bones, a solo one hides the others', () => {
    const arm = createArmature();
    arm.bones.push(createBone('B', [1, 0, 0], [1, 0, 1]));
    arm.collections = [{ name: 'One', parent: null, visible: true }, { name: 'Two', parent: null, visible: false }];
    arm.bones[0].collections = ['One'];
    arm.bones[1].collections = ['Two'];
    assert.deepEqual([boneVisible(arm, 0), boneVisible(arm, 1)], [true, false]);
    arm.collections[1].solo = true;
    assert.deepEqual([boneVisible(arm, 0), boneVisible(arm, 1)], [false, true]);
  });
  test('every display type and a custom shape draw something of the bone they stand for', () => {
    for (const displayType of ['OCTAHEDRAL', 'STICK', 'BBONE', 'ENVELOPE', 'WIRE']) {
      const arm = { ...createArmature(), displayType };
      const drawn = drawBones(arm, { mode: 'POSE', posed: arm, shapeOf: () => null, solid: true });
      assert.ok(drawn.lines.length + drawn.faces.length > 0, displayType);
      assert.ok([...drawn.lineOwner, ...drawn.faceOwner].every((i) => i === 0), displayType);
    }
    const arm = createArmature();
    arm.bones[0].shape = { object: 'x', scale: [2, 2, 2] };
    const { lines } = drawBones(arm, { mode: 'POSE', posed: arm, shapeOf: () => ({ verts: [[0, 0, 0], [1, 0, 0], [0, 0, 1]], faces: [[0, 1, 2]] }), solid: false });
    assert.ok(Math.abs(Math.max(...lines) - 2) < 1e-6);
  });
});

describe('rigs from outside', () => {
  test('a script sees and sets bones, poses, collections and constraints by the reference’s names', () => {
    const doc = createDocument();
    doc.objects.length = 0;
    const history = new History();
    history.reset(doc);
    const r = runPython({ doc, history, undo() {} }, `import bpy
from mathutils import Matrix, Quaternion
arm = bpy.data.armatures.new('Rig'); ob = bpy.data.objects.new('Rig', arm)
bpy.context.scene.collection.objects.link(ob); bpy.context.view_layer.objects.active = ob
bpy.ops.object.mode_set(mode='EDIT')
def r(v): return [round(x, 4) + 0.0 for x in v]
a = arm.edit_bones.new('Root'); a.head = (0, 0, 0); a.tail = (0, 0, 1)
b = arm.edit_bones.new('Arm.L'); b.parent = a; b.use_connect = True; b.tail = (1, 0, 1.5); b.roll = 0.5
a.tail = (0, 0.5, 1); b.tail = (1, 0.5, 1.5); b.inherit_scale = 'ALIGNED'
print(r(b.head), round(b.length, 4), b.parent.name, b.inherit_scale)
bpy.ops.object.mode_set(mode='POSE')
pb = ob.pose.bones['Arm.L']
print(pb.rotation_mode)
pb.rotation_mode = 'XYZ'; pb.rotation_euler = (0.1, 0.2, 0.3)
ob.pose.bones['Root'].rotation_quaternion = Quaternion((0, 1, 0), 0.6)
bpy.context.view_layer.update()
for row in pb.matrix: print(r(row))
pb.rotation_mode = 'QUATERNION'; print(r(pb.rotation_quaternion))
pb.matrix = Matrix.Translation((0, 0, 0)) @ Matrix.Rotation(0.7, 4, 'X')
bpy.context.view_layer.update(); print(r(pb.matrix[1])[:3])
body = arm.collections.new('Body'); body.assign(arm.bones['Root']); body.is_visible = False
print([c.name for c in arm.bones['Root'].collections], body.is_visible_effectively)
k = pb.constraints.new('IK'); k.chain_count = 2; print(k.type, k.chain_count, len(pb.constraints))
pb.keyframe_insert('rotation_quaternion', frame=1)`);
    assert.ok(r.ok, r.error);
    assert.deepEqual(r.output, ['[0.0, 0.5, 1.0] 1.118 Root ALIGNED', 'QUATERNION', '[0.5603, 0.735, 0.3819, 0.0]', '[-0.0352, 0.4818, -0.8756, 0.5]', '[-0.8276, 0.4771, 0.2958, 1.0]', '[0.0, 0.0, 0.0, 1.0]', '[0.9833, 0.0343, 0.106, 0.1436]', '[0.0, 0.7648, -0.6442]', "['Body'] False", 'IK 2 1']);
    assert.equal(Object.keys(doc.objects[0].data.anim.fcurves).filter((k) => k.startsWith('bones.1.pose.quaternion')).length, 4);
  });
  test('an FBX rig keeps what is connected, its keys and how each bone takes its parent’s size', () => {
    const doc = createDocument();
    doc.objects.length = 0;
    const bones = [createBone('root', [0, 0, 0], [0, 0, 1]), createBone('arm', [0, 0, 1], [0, 1, 1], 0), createBone('loose', [1, 0, 1], [1, 0, 2], 0)];
    bones[1].connected = true;
    const ob = addObject(doc, { type: 'ARMATURE', name: 'rig', data: { bones } });
    insertKey(ob.data, 'bones.1.pose.rotation.0', 1, 0, 'LINEAR');
    insertKey(ob.data, 'bones.1.pose.rotation.0', 10, 40, 'LINEAR');
    const bytes = Buffer.from(exportFBXScene(doc).bytes ?? exportFBXScene(doc));
    const read = (kinds) => {
      // After the property's name stand three strings ("enum", "", "") and then the number.
      let at = -1;
      const file = Buffer.from(bytes);
      for (let n = 0; (at = file.indexOf('InheritType', at + 1)) >= 0; n++) file.writeInt32LE(kinds(n), at + 11 + 9 + 5 + 5 + 1);
      const to = createDocument();
      to.objects.length = 0;
      importFBXScene(to, new Uint8Array(file));
      return { to, rig: to.objects.find((o) => o.type === 'ARMATURE') };
    };
    const { to, rig } = read(() => 1);
    const of = (name, from = rig) => from.data.bones.find((b) => b.name === name);
    assert.deepEqual(['root', 'arm', 'loose'].map((n) => Boolean(of(n).connected)), [false, true, false]);
    for (const frame of [1, 5, 10]) {
      const tip = (d, o) => { setFrame(d, frame); const a = evaluatedArmature(d, o); const i = a.bones.findIndex((b) => b.name === 'arm'); return bonePoseMatrices(a)[i].elements; };
      near(tip(to, rig), tip(doc, ob), 2e-3, `frame ${frame}`);
    }
    assert.deepEqual([0, 1, 2].map((kind) => of('loose', read(() => kind).rig).inheritScale ?? 'FULL'), ['ALIGNED', 'FULL', 'NONE']);
  });
  test('an FBX file holds how each bone takes its parent’s size, and the bones stand where they stood in every frame', () => {
    const doc = createDocument();
    doc.objects.length = 0;
    const ways = ['FULL', 'ALIGNED', 'NONE', 'AVERAGE'];
    const bones = [createBone('root', [0, 0, 0], [0, 0, 1]), createBone('mid', [0, 0, 1], [0, 0.6, 1.8], 0)];
    for (const way of ways) {
      const at = bones.length;
      bones.push(createBone(way, [0.2, 0.6, 1.8], [0.5, 0.9, 2.6], 1), createBone(`${way} tip`, [0.5, 0.9, 2.6], [0.4, 1.5, 3], at));
      bones[at].inheritScale = way;
      bones[at + 1].inheritScale = way;
    }
    const ob = addObject(doc, { type: 'ARMATURE', name: 'rig', data: { bones }, location: [1, 2, 3], rotation: [20, -30, 40], scale: [2, 2, 2] });
    const key = (path, ...values) => values.forEach((v, k) => insertKey(ob.data, path, 1 + k * 5, v, 'LINEAR'));
    bones.forEach((b, i) => {
      key(`bones.${i}.pose.rotation.0`, 0, 35 - i * 3, 10);
      key(`bones.${i}.pose.rotation.2`, 0, 20, i * 4);
      key(`bones.${i}.pose.scale.0`, 1, 1.5, 0.8);
      key(`bones.${i}.pose.scale.1`, 1, 0.7, 1.3);
    });
    const there = createDocument();
    there.objects.length = 0;
    importFBXScene(there, new Uint8Array(exportFBXScene(doc).bytes ?? exportFBXScene(doc)));
    const rig = there.objects.find((o) => o.type === 'ARMATURE');
    const way = (name) => rig.data.bones.find((b) => b.name === name).inheritScale ?? 'FULL';
    // The file has no number for the average: it comes back as a way that stands right.
    assert.deepEqual(ways.map((w) => [way(w), way(`${w} tip`)]), ['FULL', 'ALIGNED', 'NONE', 'ALIGNED'].map((w) => [w, w]));
    for (const [i, b] of bones.entries()) near([rig.data.bones[i].head, rig.data.bones[i].tail].flat(), [b.head, b.tail].flatMap((p) => new Vector3(...p).applyMatrix4(worldMatrix(doc, ob)).toArray()), 1e-5, `${b.name} at rest`);
    // What each bone does to a thing that hangs on it, in the world.
    const moves = (d, o, frame) => {
      setFrame(d, frame);
      const arm = evaluatedArmature(d, o);
      const world = worldMatrix(d, o);
      return new Map(bonePoseMatrices(arm).map((m, i) => [arm.bones[i].name, world.clone().multiply(m).multiply(restBoneMatrix(arm.bones[i]).invert()).multiply(world.clone().invert()).elements]));
    };
    for (const frame of [1, 4, 6, 9, 11]) {
      const [was, is] = [moves(doc, ob, frame), moves(there, rig, frame)];
      for (const { name } of bones) near(is.get(name), was.get(name), 1e-4, `frame ${frame} ${name}`);
    }
  });
  test('a .blend rig: modes, inheritance, keys, IK, spline IK and its pose asset stand where the reference has them', () => {
    const doc = createDocument();
    doc.objects.length = 0;
    const made = importBlendScene(doc, gunzipSync(Buffer.from(data.blend, 'base64')));
    assert.deepEqual(made.left, []);
    const rig = doc.objects.find((o) => o.type === 'ARMATURE');
    assert.equal(doc.poseAssets[0].name, 'Kept');
    assert.equal(Object.keys(doc.poseAssets[0].pose).length, 31);
    assert.equal(rig.data.bones.find((b) => b.name === 'b13').bbone.segments, 5);
    assert.deepEqual(new Set(rig.data.bones.map((b) => b.rotationMode)).size, 8);
    for (const [frame, want] of Object.entries(unpack(data.blendWant))) {
      setFrame(doc, +frame);
      const arm = evaluatedArmature(doc, rig);
      bonePoseMatrices(arm).forEach((m, i) => { const { name } = arm.bones[i]; near(m.elements, want[name], name.startsWith('leg') ? 5e-3 : 5e-5, `frame ${frame} ${name}`); });
    }
  });
});
