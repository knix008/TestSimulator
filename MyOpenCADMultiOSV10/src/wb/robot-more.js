// The rest of the robot workbench: more arm models, a home pose per robot (set and restore), default values for
// new waypoints, a waypoint at a picked point, a trajectory along edges, a trajectory dressup (speed, move type,
// orientation, offset), a compound of trajectories and a program read back into waypoints. Loaded after
// robot.js (through parity-more.js).
import { defineType, P, typeOf } from '../core/types.js';
import { codeError } from '../core/document.js';
import { defineCommand, COMMANDS } from './registry.js';
import { addProps, extendWorkbench } from './parity-util.js';
import { robotOf, jointsOf, baseOf, currentRobot, playTrajectory, writeJoints } from './robot.js';
import { PRESETS, planTrajectory, poseMatrix, matrixOfPlacement, placementOfMatrix, position, parseProgram, programText, forward, mul } from './robot-kin.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects?.() ?? [];

// ───────────────────────── more arm models

/** A large, long-reach arm. */
export const HEAVY_ROBOT = {
  a: [350, 1150, 40, 0, 0, 0], d: [675, 0, 0, 1200, 0, 215], alpha: [-90, 0, -90, 90, -90, 0], offset: [0, -90, 0, 0, 0, 0],
  min: [-185, -130, -100, -350, -125, -350], max: [185, 20, 144, 350, 125, 350],
};
/** A light arm for small parts. */
export const LIGHT_ROBOT = {
  a: [75, 365, 90, 0, 0, 0], d: [335, 0, 0, 405, 0, 80], alpha: [-90, 0, -90, 90, -90, 0], offset: [0, -90, 0, 0, 0, 0],
  min: [-170, -110, -110, -185, -120, -350], max: [170, 140, 155, 185, 120, 350],
};
PRESETS.heavy6 ??= HEAVY_ROBOT;
PRESETS.light6 ??= LIGHT_ROBOT;
{
  const preset = typeOf('rob.robot').propMap.get('Preset');
  for (const k of ['heavy6', 'light6']) if (!preset.options.includes(k)) preset.options.splice(preset.options.indexOf('custom'), 0, k);
}
addProps('rob.robot', P('HomePose', 'floatList', [], L('원위치 관절 값', 'Home joints', 'Robot', { tip: { ko: '원위치 기억으로 정한 관절 값(비어 있으면 모두 0°)', en: 'Joints saved by Set home (empty: all 0°)' } })));

// The home command goes to the robot's own home pose when it has one.
{
  const home = COMMANDS.get('rob.home');
  const run = home.run;
  home.run = async (app) => {
    const name = currentRobot(app); const rob = name && app.doc().get(name);
    if (rob?.props.HomePose?.length && rob.props.HomePose.length === jointsOf(rob.props).length) {
      app.transact('rob.home', () => writeJoints(app.doc(), name, rob.props.HomePose));
      await app.recompute?.();
      return rob.props.HomePose;
    }
    return run(app);
  };
}

// ───────────────────────── waypoint defaults

/** Values new waypoints start with (set by the defaults command): move type, speed, tool orientation (Euler °). */
export const WAYPOINT_DEFAULTS = { MoveType: 'linear', Speed: 200, Orientation: [180, 0, 0] };

// ───────────────────────── planned waypoint lists (edge trajectories, dressups, compounds)

/** The result of a planned list: the same fields a trajectory has (so play and export work on it). */
function plannedResult(ctx, robotName, list, color) {
  const rob = ctx.doc.get(robotName);
  if (!rob) throw codeError('missingInput', 'Robot');
  ctx.result(robotName);
  if (list.length < 2) throw codeError('missingInput', 'two waypoints');
  const robot = robotOf(rob.props); const base = baseOf(rob.props); const tcp = Number(rob.props.ToolLength) || 0;
  let plan;
  try { plan = planTrajectory(robot, list, { base, tcp, dt: 0.05, start: jointsOf(rob.props) }); } catch (error) { throw codeError('badValue', error.message); }
  return {
    lines: [{ points: plan.samples.map((s) => s.tcp), color, width: 2 }], points: list.map((w) => position(w.pose)),
    plan, robotName, waypoints: list, base, tcp,
    info: { duration: Math.round(plan.duration * 100) / 100, samples: plan.samples.length, waypoints: list.length },
  };
}
const TRAJECTORY_TYPES = ['rob.trajectory', 'rob.edgeTrajectory', 'rob.dressup', 'rob.compound'];

/** Points along edges, about `step` apart (in the edges' chain order). */
export function edgePoints(shape, step = 50) {
  const out = [];
  for (const e of shape.edges) {
    const n = Math.max(1, Math.ceil(e.length / Math.max(1, step)));
    for (let i = 0; i <= n; i++) {
      const p = e.pointAt(i / n); const q = [p.x, p.y, p.z];
      if (!out.length || Math.hypot(q[0] - out.at(-1)[0], q[1] - out.at(-1)[1], q[2] - out.at(-1)[2]) > 1e-6) out.push(q);
    }
  }
  return out;
}

defineType('rob.edgeTrajectory', {
  wb: 'robot', icon: 'robEdgeTrajectory', ko: '모서리 궤적', en: 'Edge trajectory', base: 'Trajectory', placement: false, kind: 'annotation',
  props: [
    P('Robot', 'link', null, L('로봇', 'Robot', 'Trajectory', { linkTypes: ['rob.robot'] })),
    P('Source', 'link', null, L('따라갈 모서리·곡선', 'Edges to follow', 'Trajectory')),
    P('Step', 'length', 50, L('점 간격', 'Point spacing', 'Trajectory', { min: 1 })),
    P('Speed', 'float', 200, L('속도 (mm/s)', 'Speed (mm/s)', 'Trajectory', { min: 0.01 })),
    P('Orientation', 'vector', [180, 0, 0], L('공구 방향 (RX, RY, RZ °)', 'Tool orientation (RX, RY, RZ °)', 'Trajectory')),
    P('PathColor', 'color', '#20a0f0', L('경로 색', 'Path colour', 'Trajectory')),
  ],
  build: (o, ctx) => {
    const pts = edgePoints(ctx.shape(o.props.Source), o.props.Step);
    const list = pts.map((p, i) => ({ name: `E${i + 1}`, pose: poseMatrix(p, o.props.Orientation), type: i ? 'linear' : 'joint', speed: i ? o.props.Speed : 60, seed: null }));
    return plannedResult(ctx, o.props.Robot, list, o.props.PathColor);
  },
});

defineType('rob.dressup', {
  wb: 'robot', icon: 'robDressup', ko: '궤적 드레스업', en: 'Trajectory dressup', base: 'TrajectoryDressup', placement: false, kind: 'annotation',
  props: [
    P('Source', 'link', null, L('원본 궤적', 'Source trajectory', 'Dressup', { linkTypes: TRAJECTORY_TYPES })),
    P('UseSpeed', 'bool', true, L('속도 바꾸기', 'Override speed', 'Dressup')),
    P('Speed', 'float', 100, L('속도', 'Speed', 'Dressup', { min: 0.01 })),
    P('MoveType', 'enum', 'Keep', L('이동 방식', 'Move type', 'Dressup', { options: ['Keep', 'joint', 'linear'] })),
    P('UseOrientation', 'bool', false, L('공구 방향 바꾸기', 'Override orientation', 'Dressup')),
    P('Orientation', 'vector', [180, 0, 0], L('공구 방향 (RX, RY, RZ °)', 'Tool orientation (RX, RY, RZ °)', 'Dressup')),
    P('Offset', 'vector', [0, 0, 0], L('위치 옮김', 'Position offset', 'Dressup')),
    P('PathColor', 'color', '#c040c0', L('경로 색', 'Path colour', 'Dressup')),
  ],
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const src = ctx.result(o.props.Source);
    if (!src.waypoints) throw codeError('inputError', o.props.Source);
    const p = o.props;
    const list = src.waypoints.map((w, i) => {
      const at = position(w.pose).map((v, k) => v + (Number(p.Offset[k]) || 0));
      let pose = p.UseOrientation ? poseMatrix(at, p.Orientation) : [...w.pose];
      if (!p.UseOrientation) { pose[3] = at[0]; pose[7] = at[1]; pose[11] = at[2]; }
      return { ...w, pose, type: p.MoveType === 'Keep' || i === 0 ? w.type : p.MoveType, speed: p.UseSpeed ? p.Speed : w.speed, seed: null };
    });
    return plannedResult(ctx, src.robotName, list, p.PathColor);
  },
});

defineType('rob.compound', {
  wb: 'robot', icon: 'robCompound', ko: '궤적 묶음', en: 'Trajectory compound', base: 'TrajectoryCompound', placement: false, kind: 'annotation',
  props: [
    P('Trajectories', 'linkList', [], L('궤적 (차례대로)', 'Trajectories (in order)', 'Compound', { linkTypes: TRAJECTORY_TYPES })),
    P('PathColor', 'color', '#40b040', L('경로 색', 'Path colour', 'Compound')),
  ],
  hides: (o) => o.props.Trajectories ?? [],
  build: (o, ctx) => {
    const parts = (o.props.Trajectories ?? []).map((n) => ctx.result(n));
    if (!parts.length) throw codeError('missingInput', 'Trajectories');
    const robots = new Set(parts.map((r) => r.robotName));
    if (robots.size !== 1) throw codeError('badValue', 'one robot');
    return plannedResult(ctx, parts[0].robotName, parts.flatMap((r) => r.waypoints), o.props.PathColor);
  },
});

// ───────────────────────── commands

defineCommand('rob.setHome', {
  icon: 'robSetHome', ko: '원위치 기억', en: 'Set home position', tipKo: '로봇의 지금 관절 값을 원위치로 기억합니다(원위치 명령이 이 자세로 돌아갑니다).', tipEn: 'Saves the robot’s current joints as its home pose (Home position goes back to it).',
  enabled: (app) => Boolean(currentRobot(app)),
  run: (app) => {
    const name = currentRobot(app); const q = jointsOf(app.doc().get(name).props);
    app.transact('rob.setHome', () => app.doc().setProp(name, 'HomePose', q));
    return q;
  },
});
defineCommand('rob.waypointDefaults', {
  icon: 'robWaypointDefaults', ko: '경유점 기본값', en: 'Waypoint defaults', tipKo: '새 경유점의 기본 이동 방식·속도·공구 방향을 정합니다.', tipEn: 'Sets the move type, speed and tool orientation new waypoints start with.',
  enabled: () => true,
  run: async (app) => {
    const v = await app.form({ ko: '경유점 기본값', en: 'Waypoint defaults', icon: 'robWaypointDefaults', fields: [
      { key: 'MoveType', ko: '이동 방식', en: 'Move type', kind: 'enum', value: WAYPOINT_DEFAULTS.MoveType, options: ['joint', 'linear'] },
      { key: 'Speed', ko: '속도', en: 'Speed', kind: 'float', value: WAYPOINT_DEFAULTS.Speed },
      { key: 'Orientation', ko: '공구 방향 (RX, RY, RZ °)', en: 'Tool orientation (RX, RY, RZ °)', kind: 'vector', value: WAYPOINT_DEFAULTS.Orientation },
    ] });
    if (!v) return null;
    Object.assign(WAYPOINT_DEFAULTS, { MoveType: v.MoveType, Speed: Number(v.Speed) || WAYPOINT_DEFAULTS.Speed, Orientation: (v.Orientation ?? WAYPOINT_DEFAULTS.Orientation).map(Number) });
    return { ...WAYPOINT_DEFAULTS };
  },
});
const pickedPoint = (app) => { const s = (app.selection?.() ?? []).find((x) => x.point); return s ? (Array.isArray(s.point) ? s.point : [s.point.x, s.point.y, s.point.z]) : null; };
defineCommand('rob.waypointAtPoint', {
  icon: 'robWaypointAtPoint', ko: '찍은 점에 경유점', en: 'Waypoint at picked point', tipKo: '모델에서 찍은 점에 기본 공구 방향으로 경유점을 만듭니다.', tipEn: 'Makes a waypoint at the point picked on the model, with the default tool orientation.',
  enabled: (app) => app.hasDoc() && Boolean(pickedPoint(app)),
  run: (app) => app.create('rob.waypoint', { props: { Placement: placementOfMatrix(poseMatrix(pickedPoint(app), WAYPOINT_DEFAULTS.Orientation)), MoveType: WAYPOINT_DEFAULTS.MoveType, Speed: WAYPOINT_DEFAULTS.Speed }, task: false }),
});
defineCommand('rob.edgeTrajectory', {
  icon: 'robEdgeTrajectory', ko: '모서리 궤적', en: 'Edge trajectory', tipKo: '선택한 모서리·곡선을 따라 일정 간격의 경유점으로 된 직선 이동 궤적을 만듭니다.', tipEn: 'Makes a trajectory of linear moves through points spaced along the selected edges or curves.',
  enabled: (app) => Boolean(currentRobot(app)) && sel(app).some((n) => app.hasShape(n) && !app.doc().get(n).type.startsWith('rob.')),
  run: (app) => app.create('rob.edgeTrajectory', { props: { Robot: currentRobot(app), Source: sel(app).find((n) => app.hasShape(n) && !app.doc().get(n).type.startsWith('rob.')), Orientation: WAYPOINT_DEFAULTS.Orientation }, task: true }),
});
const trajSel = (app) => sel(app).filter((n) => TRAJECTORY_TYPES.includes(app.doc()?.get(n)?.type));
defineCommand('rob.dressup', {
  icon: 'robDressup', ko: '궤적 드레스업', en: 'Trajectory dressup', tipKo: '선택한 궤적의 속도·이동 방식·공구 방향·위치를 한꺼번에 바꾼 궤적을 만듭니다.', tipEn: 'Makes a copy of the selected trajectory with its speed, move type, tool orientation or position changed at once.',
  enabled: (app) => app.hasDoc() && trajSel(app).length === 1,
  run: (app) => app.create('rob.dressup', { props: { Source: trajSel(app)[0] }, task: true }),
});
defineCommand('rob.compound', {
  icon: 'robCompound', ko: '궤적 묶음', en: 'Trajectory compound', tipKo: '선택한 궤적들을 차례로 이은 하나의 궤적을 만듭니다(같은 로봇).', tipEn: 'Joins the selected trajectories in order into one (same robot).',
  enabled: (app) => app.hasDoc() && trajSel(app).length >= 2,
  run: (app) => app.create('rob.compound', { props: { Trajectories: trajSel(app) }, task: false }),
});
defineCommand('rob.importProgram', {
  icon: 'robImportProgram', ko: '로봇 프로그램 가져오기', en: 'Import robot program', tipKo: 'MOVEJ / MOVEL 줄로 된 프로그램 글 파일을 경유점과 궤적으로 가져옵니다.', tipEn: 'Reads a program text of MOVEJ / MOVEL lines back as waypoints and a trajectory.',
  enabled: (app) => Boolean(currentRobot(app)),
  run: async (app) => {
    const files = await app.openFiles({ accept: '.rprog,.txt', multiple: false });
    if (!files?.length) return null;
    const f = files[0];
    const text = typeof f.text === 'function' ? await f.text() : new TextDecoder().decode(f.bytes);
    return importProgram(app, text);
  },
});

/** Waypoints and a trajectory from a program text (joint moves through forward kinematics of the robot). */
export async function importProgram(app, text) {
  const doc = app.doc(); const robotName = currentRobot(app); const rob = doc.get(robotName);
  const robot = robotOf(rob.props); const base = baseOf(rob.props); const tcp = Number(rob.props.ToolLength) || 0;
  const moves = parseProgram(text);
  if (!moves.length) { app.notify?.('error', T(app, '읽을 이동 줄이 없습니다.', 'There are no move lines to read.')); return null; }
  const made = [];
  app.transact('rob.importProgram', () => {
    moves.forEach((m, i) => {
      const pose = m.type === 'joint' ? forward(robot, m.joints, { base, tcp }) : mul(base, poseMatrix(m.pose.slice(0, 3), m.pose.slice(3)));
      made.push(doc.addObject('rob.waypoint', { label: doc.uniqueLabel(`P${i + 1}`), props: { Placement: placementOfMatrix(pose), MoveType: m.type, Speed: m.speed || 60, Seed: m.type === 'joint' ? m.joints : [] } }).name);
    });
    made.push(doc.addObject('rob.trajectory', { label: doc.uniqueLabel('Imported'), props: { Robot: robotName, Waypoints: made.slice() } }).name);
  });
  await app.recompute?.();
  return made.at(-1);
}
void matrixOfPlacement;

// Play and export work on the new trajectory kinds too (the selected one).
{
  const picked = (app) => sel(app).find((n) => TRAJECTORY_TYPES.slice(1).includes(app.doc()?.get(n)?.type)) ?? null;
  const animate = COMMANDS.get('rob.animate'); const playRun = animate.run; const playOn = animate.enabled;
  animate.enabled = (app) => Boolean(picked(app)) || playOn(app);
  animate.run = async (app) => { const n = picked(app); if (!n) return playRun(app); await app.recompute?.(); return playTrajectory(app, n); };
  const exp = COMMANDS.get('rob.exportProgram'); const expRun = exp.run; const expOn = exp.enabled;
  exp.enabled = (app) => Boolean(picked(app)) || expOn(app);
  exp.run = async (app) => {
    const n = picked(app); if (!n) return expRun(app);
    await app.recompute?.();
    const doc = app.doc(); const r = doc.results.get(n);
    if (!r?.plan) { app.notify?.('error', T(app, '궤적에 오류가 있습니다.', 'The trajectory has an error.')); return null; }
    const text = programText(doc.get(n).label, robotOf(doc.get(r.robotName).props), r.waypoints, r.plan, { base: r.base, tcp: r.tcp });
    return app.saveFile(`${doc.get(n).label}.rprog`, text, 'text/plain', 'rprog');
  };
}

extendWorkbench('robot', {
  toolbars: [
    { id: 'rob.more', ko: '로봇 더 보기', en: 'More robot tools', items: [{ flyout: ['rob.setHome', 'rob.waypointDefaults', 'rob.waypointAtPoint'], icon: 'robSetHome', ko: '원위치·경유점', en: 'Home and waypoints' }, { flyout: ['rob.edgeTrajectory', 'rob.dressup', 'rob.compound', 'rob.importProgram'], icon: 'robEdgeTrajectory', ko: '궤적 더 보기', en: 'More trajectories' }] },
  ],
  menu: ['rob.setHome', 'rob.waypointDefaults', 'rob.waypointAtPoint', 'rob.edgeTrajectory', 'rob.dressup', 'rob.compound', 'rob.importProgram'],
});
