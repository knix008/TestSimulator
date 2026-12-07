// Robot workbench: a 6-axis serial robot (Denavit–Hartenberg parameters, links drawn from cylinders), its joint
// values as properties with limits, forward and numeric inverse kinematics, waypoints (taught from the robot's
// tool centre), trajectories through them (joint and linear moves), playing a trajectory back on the robot and
// exporting it as a program text. Kinematics: robot-kin.js.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { defineCommand, defineWorkbench, createCommand } from './registry.js';
import { cylinderMesh, sphereMesh, concatMeshes, transformMesh } from './mesh-kit.js';
import {
  PRESETS, DEFAULT_ROBOT, frames, forward, inverse, planTrajectory, jointsAt, programText, outOfLimits,
  position, axisOf, eulerOf, matrixOfPlacement, placementOfMatrix, mul, invert, jointCount, isPrismatic,
} from './robot-kin.js';
import { chainRobot, chainMesh } from './robot-chain.js';

export * as robotKin from './robot-kin.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const JOINTS = ['J1', 'J2', 'J3', 'J4', 'J5', 'J6'];

// ───────────────────────── the robot

/** The kinematic description of a robot object's props. */
export function robotOf(props) {
  // A robot read from a description file: its chain.
  if (props.Preset === 'urdf') { const r = chainRobot(props.Chain); if (r) return r; }
  if (props.Preset && props.Preset !== 'custom' && PRESETS[props.Preset]) return PRESETS[props.Preset];
  const list = (v, def) => (Array.isArray(v) && v.length === 6 ? v.map(Number) : def);
  return { a: list(props.DH_a, DEFAULT_ROBOT.a), d: list(props.DH_d, DEFAULT_ROBOT.d), alpha: list(props.DH_alpha, DEFAULT_ROBOT.alpha), offset: list(props.JointOffsets, DEFAULT_ROBOT.offset), min: list(props.MinLimits, DEFAULT_ROBOT.min), max: list(props.MaxLimits, DEFAULT_ROBOT.max) };
}
/** The joint values of a robot object: J1 … J6, then ExtraJoints for a chain with more joints (as many as it has). */
export function jointsOf(props) {
  const n = props.Preset === 'urdf' && props.Chain?.joints?.length ? props.Chain.joints.length : 6;
  const all = [...JOINTS.map((k) => Number(props[k]) || 0), ...(props.ExtraJoints ?? []).map((v) => Number(v) || 0)];
  return Array.from({ length: n }, (_, i) => all[i] ?? 0);
}

/** Writes joint values (any number) into a robot object's J1 … J6 and ExtraJoints. */
export function writeJoints(doc, name, q) {
  const r6 = (v) => Math.round((Number(v) || 0) * 1e6) / 1e6;
  JOINTS.forEach((k, i) => doc.setProp(name, k, r6(q[i] ?? 0)));
  if (q.length > 6 || doc.get(name).props.ExtraJoints?.length) doc.setProp(name, 'ExtraJoints', q.slice(6).map(r6));
}
export const baseOf = (props) => matrixOfPlacement(props.Placement);

/** A cylinder mesh from point p to q of radius r, coloured. */
function rod(p, q, r, color, n = 24) {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; const len = Math.hypot(...d);
  if (len < 1e-6) return null;
  const z = d.map((v) => v / len);
  const h = Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let x = [h[1] * z[2] - h[2] * z[1], h[2] * z[0] - h[0] * z[2], h[0] * z[1] - h[1] * z[0]]; const lx = Math.hypot(...x); x = x.map((v) => v / lx);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const m = transformMesh(cylinderMesh(r, len, n), [x[0], y[0], z[0], p[0], x[1], y[1], z[1], p[1], x[2], y[2], z[2], p[2], 0, 0, 0, 1]);
  return painted(m, color);
}
function painted(m, color) { const C = new Float32Array(m.vertices.length); for (let i = 0; i < C.length; i += 3) { C[i] = color[0]; C[i + 1] = color[1]; C[i + 2] = color[2]; } return { ...m, colors: C }; }
const ball = (p, r, color) => painted(transformMesh(sphereMesh(r, 20), [1, 0, 0, p[0], 0, 1, 0, p[1], 0, 0, 1, p[2], 0, 0, 0, 1]), color);

const LINK = [0.95, 0.55, 0.1]; const JOINT = [0.25, 0.27, 0.3]; const BASE = [0.45, 0.47, 0.5]; const TOOL = [0.75, 0.78, 0.82];

/** Triad lines (X red, Y green, Z blue) of a pose. */
export function triad(T, size) {
  const o = position(T);
  return [0, 1, 2].map((k) => ({ points: [o, o.map((v, i) => v + axisOf(T, k)[i] * size)], color: ['#e5484d', '#2fb344', '#3b82f6'][k], width: 2 }));
}

/** What the robot shows at joints q: its mesh, the TCP triad (and every frame), its tool-centre pose. */
export function robotResult(props, q = jointsOf(props)) {
  const robot = robotOf(props);
  const base = baseOf(props);
  const tcp = Number(props.ToolLength) || 0;
  if (robot.chain) {
    // A chain robot: its links' own shapes.
    const { mesh, F } = chainMesh(props.Chain, robot, q, { base, tcp, linkRadius: Number(props.LinkRadius) || 0 });
    const size = Math.max(10, Math.hypot(...position(mul(invert(base), F.at(-1)))) * 0.08);
    const T = F.at(-1);
    const [x, y, z] = position(mul(invert(base), T)); const [rx, ry, rz] = eulerOf(mul(invert(base), T));
    const r3 = (v) => Math.round(v * 1000) / 1000;
    return { mesh, lines: props.ShowFrames ? F.flatMap((f) => triad(f, size)) : triad(T, size), tcp: T, joints: q, frames: F, info: { X: r3(x), Y: r3(y), Z: r3(z), RX: r3(rx), RY: r3(ry), RZ: r3(rz) } };
  }
  const F = frames(robot, q, { base, tcp });
  const reach = robot.a.reduce((s, v) => s + Math.abs(v), 0) + robot.d.reduce((s, v) => s + Math.abs(v), 0);
  const R = Number(props.LinkRadius) > 0 ? Number(props.LinkRadius) : Math.max(5, reach * 0.04);
  const parts = [];
  const o0 = position(base); const z0 = axisOf(base, 2);
  parts.push(rod(o0.map((v, i) => v - z0[i] * R * 0.6), o0, R * 1.8, BASE, 32));
  for (let i = 0; i < 6; i++) {
    const A = F[i]; const o = position(A); const z = axisOf(A, 2);
    // The joint (a short fat cylinder along its axis), the d part along z, the a part along the next x.
    parts.push(rod(o.map((v, k) => v - z[k] * R * 0.9), o.map((v, k) => v + z[k] * R * 0.9), R * (i < 3 ? 1.15 : 0.85), JOINT));
    const p1 = o.map((v, k) => v + z[k] * robot.d[i]);
    parts.push(rod(o, p1, R * (i < 3 ? 0.8 : 0.6), LINK));
    parts.push(rod(p1, position(F[i + 1]), R * (i < 3 ? 0.8 : 0.6), LINK));
  }
  const flange = position(F[6]);
  parts.push(rod(flange, position(F[7]), R * 0.35, TOOL));
  parts.push(ball(position(F[7]), R * 0.25, [0.9, 0.2, 0.2]));
  const mesh = concatMeshes(parts.filter(Boolean));
  const T = F[7];
  const lines = props.ShowFrames ? F.flatMap((f) => triad(f, R * 2)) : triad(T, R * 2);
  const [x, y, z] = position(mul(invert(base), T)); const [rx, ry, rz] = eulerOf(mul(invert(base), T));
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return { mesh, lines, tcp: T, joints: q, frames: F, info: { X: r3(x), Y: r3(y), Z: r3(z), RX: r3(rx), RY: r3(ry), RZ: r3(rz) } };
}

// Wide bounds: a sliding joint of a chain robot keeps its travel (mm) here too; the robot's own limits warn.
const jointProp = (k, i) => P(k, 'angle', 0, L(`관절 ${i + 1}`, `Joint ${i + 1}`, 'Joints', { min: -1e5, max: 1e5, task: true, tip: { ko: '회전 관절은 각도(°), 미끄럼 관절은 이동 거리(mm)', en: 'An angle (°) for a turning joint, a travel (mm) for a sliding joint' } }));

defineType('rob.robot', {
  wb: 'robot', icon: 'robRobot', ko: '6축 로봇', en: '6-axis robot', base: 'Robot', kind: 'mesh',
  tipKo: 'DH 변수로 정의한 6축 직렬 로봇(관절 값과 한계 포함)', tipEn: 'A 6-axis serial robot defined by DH parameters (with joint values and limits)',
  props: [
    P('Preset', 'enum', 'generic6', L('모델', 'Model', 'Robot', { options: ['generic6', 'compact6', 'custom', 'urdf'], task: true, tip: { ko: 'custom: 아래 DH 목록을 씁니다 · urdf: 가져온 로봇 설명 파일의 관절 사슬', en: 'custom: uses the DH lists below · urdf: the joint chain of an imported robot description file' } })),
    ...JOINTS.map(jointProp),
    P('ExtraJoints', 'floatList', [], L('관절 7 이후', 'Joints 7 and on', 'Joints', { tip: { ko: '관절이 여섯보다 많은 사슬 로봇의 나머지 관절 값', en: 'The other joint values of a chain robot with more than six joints' } })),
    P('Chain', 'data', null, L('관절 사슬 (URDF)', 'Joint chain (URDF)', 'Kinematics', { hidden: true })),
    P('ToolLength', 'length', 80, L('공구 길이 (플랜지 → TCP)', 'Tool length (flange to TCP)', 'Robot', { min: 0 })),
    P('LinkRadius', 'length', 0, L('링크 반지름 (0 = 자동)', 'Link radius (0 = auto)', 'Robot', { min: 0 })),
    P('ShowFrames', 'bool', false, L('관절 좌표계 보기', 'Show joint frames', 'Robot')),
    P('DH_a', 'floatList', DEFAULT_ROBOT.a, L('DH a (mm)', 'DH a (mm)', 'Kinematics')),
    P('DH_d', 'floatList', DEFAULT_ROBOT.d, L('DH d (mm)', 'DH d (mm)', 'Kinematics')),
    P('DH_alpha', 'floatList', DEFAULT_ROBOT.alpha, L('DH 알파 (°)', 'DH alpha (°)', 'Kinematics')),
    P('JointOffsets', 'floatList', DEFAULT_ROBOT.offset, L('관절 오프셋 (°)', 'Joint offsets (°)', 'Kinematics')),
    P('MinLimits', 'floatList', DEFAULT_ROBOT.min, L('최소 한계 (°)', 'Minimum limits (°)', 'Limits')),
    P('MaxLimits', 'floatList', DEFAULT_ROBOT.max, L('최대 한계 (°)', 'Maximum limits (°)', 'Limits')),
  ],
  build: (o, ctx) => {
    const robot = robotOf(o.props);
    const q = jointsOf(o.props);
    const bad = outOfLimits(robot, q);
    if (bad.length) ctx.warn(`joint limits: ${bad.map((i) => { const u = isPrismatic(robot, i) ? ' mm' : '°'; return `J${i + 1} ${q[i]}${u} (${robot.min[i]}…${robot.max[i]})`; }).join(', ')}`);
    return robotResult(o.props, q);
  },
});

// ───────────────────────── waypoints and trajectories

defineType('rob.waypoint', {
  wb: 'robot', icon: 'robWaypoint', ko: '경유점', en: 'Waypoint', base: 'Waypoint', kind: 'annotation',
  tipKo: '로봇 공구 중심이 지나갈 자세(배치)와 이동 방식', tipEn: 'A pose (placement) the robot\'s tool centre goes through, and how it moves there',
  props: [
    P('MoveType', 'enum', 'joint', L('이동 방식', 'Move type', 'Waypoint', { options: ['joint', 'linear'], task: true })),
    P('Speed', 'float', 60, L('속도 (직선 mm/s, 관절 °/s)', 'Speed (linear mm/s, joint deg/s)', 'Waypoint', { min: 0.01, task: true })),
    P('Seed', 'floatList', [], L('교시한 관절 값', 'Taught joints', 'Waypoint', { tip: { ko: '역기구학의 시작 값(자세 선택)', en: 'Start of the inverse kinematics (picks the arm configuration)' } })),
  ],
  build: (o) => {
    const T = matrixOfPlacement(o.props.Placement);
    return { lines: triad(T, 40), points: [position(T)] };
  },
});

defineType('rob.trajectory', {
  wb: 'robot', icon: 'robTrajectory', ko: '궤적', en: 'Trajectory', base: 'Trajectory', placement: false, kind: 'annotation',
  tipKo: '경유점을 차례로 잇는 로봇 동작(관절·직선 이동)', tipEn: 'The robot\'s motion through the waypoints in order (joint and linear moves)',
  props: [
    P('Robot', 'link', null, L('로봇', 'Robot', 'Trajectory', { linkTypes: ['rob.robot'], task: true })),
    P('Waypoints', 'linkList', [], L('경유점', 'Waypoints', 'Trajectory', { linkTypes: ['rob.waypoint'] })),
    P('TimeStep', 'float', 0.05, L('샘플 간격 (s)', 'Time step (s)', 'Trajectory', { min: 0.005, max: 1 })),
    P('PathColor', 'color', '#f0a020', L('경로 색', 'Path colour', 'Trajectory')),
  ],
  children: (o) => o.props.Waypoints ?? [],
  build: (o, ctx) => {
    const rob = ctx.doc.get(o.props.Robot);
    if (!rob) throw codeError('missingInput', 'Robot');
    ctx.result(o.props.Robot);
    const wps = (o.props.Waypoints ?? []).map((n) => ctx.doc.get(n)).filter(Boolean);
    if (wps.length < 2) throw codeError('missingInput', 'two waypoints');
    const robot = robotOf(rob.props); const base = baseOf(rob.props); const tcp = Number(rob.props.ToolLength) || 0;
    const list = wps.map((w) => ({ name: w.label, pose: matrixOfPlacement(w.props.Placement), type: w.props.MoveType, speed: w.props.Speed, seed: w.props.Seed?.length === jointCount(robot) ? w.props.Seed : null }));
    let plan;
    try { plan = planTrajectory(robot, list, { base, tcp, dt: o.props.TimeStep, start: jointsOf(rob.props) }); } catch (error) { throw codeError('badValue', error.message); }
    return {
      lines: [{ points: plan.samples.map((s) => s.tcp), color: o.props.PathColor, width: 2 }],
      points: list.map((w) => position(w.pose)),
      plan, robotName: rob.name, waypoints: list, base, tcp,
      info: { duration: Math.round(plan.duration * 100) / 100, samples: plan.samples.length, moves: plan.segments.map((s) => s.type).join(', ') },
    };
  },
});

// ───────────────────────── helpers for commands

const isKo = (app) => (app.lang?.() ?? 'ko') === 'ko';
const T = (app, k, e) => (isKo(app) ? k : e);
const sel = (app) => app.selectedObjects?.() ?? [];
const ofSel = (app, type) => { const doc = app.hasDoc() ? app.doc() : null; return doc ? sel(app).filter((n) => doc.get(n)?.type === type) : []; };

/** The robot to work with: a selected one, the robot of a selected trajectory, or the last robot. */
export function currentRobot(app) {
  if (!app.hasDoc()) return null;
  const doc = app.doc();
  const r = ofSel(app, 'rob.robot')[0]; if (r) return r;
  const t = ofSel(app, 'rob.trajectory')[0]; if (t && doc.get(doc.get(t).props.Robot)) return doc.get(t).props.Robot;
  return doc.ofType('rob.robot').at(-1)?.name ?? null;
}
const currentTrajectory = (app) => ofSel(app, 'rob.trajectory')[0] ?? (app.hasDoc() ? app.doc().ofType('rob.trajectory').at(-1)?.name ?? null : null);

async function setJoints(app, robotName, q, label) {
  const doc = app.doc();
  app.transact(label, () => writeJoints(doc, robotName, q));
  await app.recompute?.();
}

// ───────────────────────── commands

createCommand('rob.robot', 'rob.robot', { icon: 'robRobot', props: { J2: 0, J3: 0, J5: 45 } });

defineCommand('rob.waypoint', {
  icon: 'robWaypoint', ko: '경유점 교시', en: 'Teach waypoint', tipKo: '로봇 공구 중심의 지금 자세로 경유점을 만듭니다.', tipEn: 'Makes a waypoint at the robot\'s current tool-centre pose.',
  enabled: (app) => Boolean(currentRobot(app)),
  run: async (app) => {
    const doc = app.doc(); const robot = currentRobot(app);
    const r = doc.results.get(robot);
    if (!r?.tcp) return null;
    const count = doc.ofType('rob.waypoint').length;
    return app.create('rob.waypoint', { props: { Placement: placementOfMatrix(r.tcp), Seed: r.joints, MoveType: count ? 'linear' : 'joint', Speed: count ? 200 : 60 }, task: true });
  },
});

defineCommand('rob.trajectory', {
  icon: 'robTrajectory', ko: '궤적', en: 'Trajectory', tipKo: '고른(또는 모든) 경유점을 차례로 잇는 궤적을 만듭니다.', tipEn: 'Makes a trajectory through the selected (or all) waypoints in order.',
  enabled: (app) => Boolean(currentRobot(app)) && app.doc().ofType('rob.waypoint').length >= 2,
  run: async (app) => {
    const doc = app.doc();
    const picked = ofSel(app, 'rob.waypoint');
    const wps = picked.length >= 2 ? picked : doc.ofType('rob.waypoint').map((o) => o.name);
    return app.create('rob.trajectory', { props: { Robot: currentRobot(app), Waypoints: wps }, task: false });
  },
});

defineCommand('rob.moveTo', {
  icon: 'robMoveTo', ko: '경유점으로 이동 (역기구학)', en: 'Move to waypoint (IK)', tipKo: '역기구학으로 관절 값을 풀어 로봇을 고른 경유점 자세로 옮깁니다.', tipEn: 'Solves the inverse kinematics and puts the robot at the selected waypoint\'s pose.',
  enabled: (app) => Boolean(currentRobot(app)) && ofSel(app, 'rob.waypoint').length === 1,
  run: async (app) => {
    const doc = app.doc(); const name = currentRobot(app); const rob = doc.get(name);
    const wp = doc.get(ofSel(app, 'rob.waypoint')[0]);
    const q = inverse(robotOf(rob.props), matrixOfPlacement(wp.props.Placement), { seed: wp.props.Seed?.length === jointCount(robotOf(rob.props)) ? wp.props.Seed : jointsOf(rob.props), base: baseOf(rob.props), tcp: Number(rob.props.ToolLength) || 0 });
    if (!q) { app.notify?.('error', T(app, '로봇이 그 자세에 닿을 수 없습니다.', 'The robot can not reach that pose.')); return null; }
    await setJoints(app, name, q, 'rob.moveTo');
    return q;
  },
});

defineCommand('rob.home', {
  icon: 'robHome', ko: '원위치', en: 'Home position', tipKo: '모든 관절을 0°로 돌립니다.', tipEn: 'Turns every joint back to 0°.',
  enabled: (app) => Boolean(currentRobot(app)),
  run: (app) => setJoints(app, currentRobot(app), jointsOf(app.doc().get(currentRobot(app)).props).map(() => 0), 'rob.home'),
});

let playing = null;

/** Plays a trajectory on its robot (the robot's shape replaced frame by frame, no undo steps); ends at the last pose. */
/** Changes made to what a robot shows during playback (a tool shape on the flange): (result, robot object, doc) → result. */
export const ROBOT_RESULT_HOOKS = [];

export async function playTrajectory(app, trajName, { rate = 1, frame = null } = {}) {
  const doc = app.doc();
  const r = doc.results.get(trajName);
  if (!r?.plan || r.error) return null;
  const robotName = r.robotName; const rob = doc.get(robotName);
  const original = doc.results.get(robotName);
  const token = {}; playing = token;
  const now = () => globalThis.performance?.now?.() ?? Date.now();
  const wait = frame ?? ((fn) => (globalThis.requestAnimationFrame ? globalThis.requestAnimationFrame(fn) : setTimeout(fn, 30)));
  const t0 = now(); let q = r.plan.samples[0].q;
  for (;;) {
    if (playing !== token) break;
    const t = ((now() - t0) / 1000) * rate;
    q = jointsAt(r.plan, Math.min(t, r.plan.duration));
    let shown = robotResult(rob.props, q);
    for (const hook of ROBOT_RESULT_HOOKS) shown = hook(shown, rob, doc) ?? shown;
    doc.results.set(robotName, { ...shown, version: original?.version ?? 0 });
    app.syncScene?.();
    if (t >= r.plan.duration) break;
    await new Promise((resolve) => wait(resolve));
  }
  const finished = playing === token;
  if (finished) playing = null;
  if (original) doc.results.set(robotName, original);
  await setJoints(app, robotName, q, 'rob.animate');
  return { finished, joints: q };
}

defineCommand('rob.animate', {
  icon: 'robAnimate', ko: '궤적 재생', en: 'Play trajectory', tipKo: '궤적을 따라 로봇을 움직여 봅니다(다시 누르면 멈춤).', tipEn: 'Moves the robot along the trajectory (press again to stop).',
  enabled: (app) => Boolean(currentTrajectory(app)) || Boolean(playing),
  checked: () => Boolean(playing),
  run: async (app) => {
    if (playing) { playing = null; return null; }
    await app.recompute?.();
    const traj = currentTrajectory(app);
    const r = app.doc().results.get(traj);
    if (!r?.plan) { app.notify?.('error', T(app, `궤적을 만들 수 없습니다: ${r?.error ?? ''}`, `The trajectory can not be planned: ${r?.error ?? ''}`)); return null; }
    return playTrajectory(app, traj);
  },
});

defineCommand('rob.exportProgram', {
  icon: 'robExportProgram', ko: '로봇 프로그램 내보내기', en: 'Export robot program', tipKo: '궤적을 MOVEJ / MOVEL 줄로 된 프로그램 글 파일로 저장합니다.', tipEn: 'Saves the trajectory as a program text of MOVEJ / MOVEL lines.',
  enabled: (app) => Boolean(currentTrajectory(app)),
  run: async (app) => {
    await app.recompute?.();
    const doc = app.doc(); const traj = currentTrajectory(app);
    const r = doc.results.get(traj);
    if (!r?.plan) { app.notify?.('error', T(app, '궤적에 오류가 있습니다.', 'The trajectory has an error.')); return null; }
    const rob = doc.get(r.robotName);
    const text = programText(doc.get(traj).label, robotOf(rob.props), r.waypoints, r.plan, { base: r.base, tcp: r.tcp });
    return app.saveFile(`${doc.get(traj).label}.rprog`, text, 'text/plain', 'rprog');
  },
});

defineCommand('rob.tcpInfo', {
  icon: 'robTcpInfo', ko: '공구 중심 위치', en: 'Tool centre pose', tipKo: '로봇 공구 중심의 위치·자세와 관절 값을 알려 줍니다(정기구학).', tipEn: 'Reports the robot\'s tool-centre position, orientation and joints (forward kinematics).',
  enabled: (app) => Boolean(currentRobot(app)),
  run: (app) => {
    const doc = app.doc(); const name = currentRobot(app);
    const r = doc.results.get(name);
    if (!r?.info) return null;
    const i = r.info; const q = r.joints.map((v) => Math.round(v * 1000) / 1000);
    const text = `${doc.get(name).label}: X ${i.X} Y ${i.Y} Z ${i.Z} · RX ${i.RX}° RY ${i.RY}° RZ ${i.RZ}° · ${q.map((v, k) => `J${k + 1} ${v}${isPrismatic(robotOf(doc.get(name).props), k) ? ' mm' : '°'}`).join(' ')}`;
    app.report?.(text, 'log');
    app.notify?.('info', text);
    return r.info;
  },
});

// ───────────────────────── workbench

defineWorkbench('robot', {
  icon: 'robWorkbench', ko: '로봇', en: 'Robot', order: 95,
  toolbars: [
    { id: 'rob.model', ko: '로봇', en: 'Robot', items: ['rob.robot', 'rob.home', 'rob.tcpInfo'] },
    { id: 'rob.motion', ko: '동작', en: 'Motion', items: ['rob.waypoint', 'rob.moveTo', 'rob.trajectory', 'rob.animate', 'rob.exportProgram'] },
  ],
  menus: [
    { id: 'robot', ko: '로봇', en: 'Robot', items: ['rob.robot', 'rob.home', 'rob.tcpInfo', '-', 'rob.waypoint', 'rob.moveTo', 'rob.trajectory', '-', 'rob.animate', 'rob.exportProgram'] },
  ],
});

export { forward, inverse };
export const ROBOT_LOADED = true;
