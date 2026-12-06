// CAM object types: the job (model, stock, origin, units, post processor), tool controllers, the operations
// (each builds its toolpath from the job's model), the dressups (each changes the toolpath of another
// operation) and the stock simulation. Toolpaths show as lines: rapids red, plunges amber, cuts green.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import {
  TOOL_TYPES, ORIGINS, toolOf, machiningModel, holeOfFace, stockOf, solidStock, stockLines, originOf, movesToLines, pathStats, chipLoad, round,
} from './cam-lib.js';
import { GENERATORS, dressTabs, dressRamp, dressLead, dressDogbone } from './cam-paths.js';
import { simulateStock } from './cam-stock.js';
import { POSTS } from './cam-gcode.js';
import { edgesOf, sampleEdge, samplesFor, chainPolylines } from './draft-geom.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (ko, en) => ({ ko, en });

export const OP_TYPES = ['cam.facing', 'cam.profile', 'cam.pocket', 'cam.adaptive', 'cam.drilling', 'cam.engrave', 'cam.helix', 'cam.surface', 'cam.chamfer', 'cam.thread'];
export const DRESSUP_TYPES = ['cam.dressTabs', 'cam.dressRamp', 'cam.dressLead', 'cam.dressDogbone'];
export const PATH_TYPES = [...OP_TYPES, ...DRESSUP_TYPES];

// ───────────────────────── job

defineType('cam.job', {
  wb: 'cam', icon: 'camJob', ko: '가공 작업', en: 'Job', base: 'Job', placement: false, kind: 'annotation',
  tipKo: '가공할 모델, 소재, 원점, 단위와 포스트 프로세서', tipEn: 'The model to machine, its stock, origin, units and post processor',
  props: [
    P('Model', 'link', null, L('모델', 'Model', 'Job', { task: true })),
    P('StockType', 'enum', 'box', L('소재 모양', 'Stock type', 'Stock', { options: ['box', 'cylinder', 'solid'], task: true, tip: T('solid: 아래 «소재 입체»로 고른 입체가 소재입니다', 'solid: the body chosen as the stock solid below is the stock') })),
    P('StockSolid', 'link', null, L('소재 입체', 'Stock solid', 'Stock', { task: true, tip: T('소재 모양이 solid 일 때 소재로 쓰는 입체(주조품·앞 공정의 모양)', 'The body used as the stock when the stock type is solid (a casting, the shape after an earlier setup)') })),
    P('StockOffset', 'length', 0, L('소재 입체 덧살', 'Stock solid offset', 'Stock', { min: 0, tip: T('소재 입체를 사방으로 이만큼 키웁니다', 'Grows the stock solid by this much all round') })),
    P('StockMargin', 'length', 2, L('옆 여유', 'Side margin', 'Stock', { min: 0, task: true })),
    P('StockTop', 'length', 1, L('위 여유', 'Top margin', 'Stock', { min: 0, task: true })),
    P('StockBottom', 'length', 0, L('아래 여유', 'Bottom margin', 'Stock', { min: 0 })),
    P('Origin', 'enum', 'stockTopCenter', L('프로그램 원점', 'Program origin', 'Setup', { options: ORIGINS, task: true })),
    P('Units', 'enum', 'mm', L('단위', 'Units', 'Setup', { options: ['mm', 'inch'] })),
    P('PostProcessor', 'enum', 'generic', L('포스트 프로세서', 'Post processor', 'Setup', { options: POSTS, task: true, tip: T('generic: RS-274 일반(EMC 방식) · hobby: 취미용 3축 컨트롤러 · printer: 프린터 방식 펌웨어', 'generic: RS-274 (EMC style) · hobby: hobby 3-axis controller · printer: printer-style firmware') })),
    P('ClearanceHeight', 'length', 10, L('이동 높이 (소재 위)', 'Clearance height (above stock)', 'Heights', { min: 0 })),
    P('SafeHeight', 'length', 2, L('안전 높이 (소재 위)', 'Safe height (above stock)', 'Heights', { min: 0 })),
    P('RapidRate', 'float', 5000, L('급속 이송 (mm/min)', 'Rapid rate (mm/min)', 'Machine', { min: 1 })),
    P('ToolChangeTime', 'float', 10, L('공구 교환 시간 (s)', 'Tool change time (s)', 'Machine', { min: 0 })),
    P('Coolant', 'bool', false, L('절삭유', 'Coolant', 'Machine')),
  ],
  children: (o, doc) => doc.list().filter((x) => jobOf(doc, x) === o.name && x.name !== o.name && !claimedByDressup(doc, x.name)).map((x) => x.name),
  build: (o, ctx) => {
    const p = o.props;
    if (!p.Model) throw codeError('missingInput', 'Model');
    const shape = ctx.result(p.Model).shape;
    if (!shape) throw codeError('noShape', p.Model);
    const model = machiningModel(shape);
    let stock;
    if (p.StockType === 'solid') {
      if (!p.StockSolid) throw codeError('missingInput', 'StockSolid');
      const solid = ctx.result(p.StockSolid)?.shape;
      if (!solid) throw codeError('noShape', p.StockSolid);
      try { stock = solidStock(ctx.R, ctx.shape(p.StockSolid), p.StockOffset); } catch (error) {
        ctx.warn(`stock offset failed: ${error.message ?? error}`);
        stock = solidStock(ctx.R, ctx.shape(p.StockSolid), 0);
      }
    } else stock = stockOf(p, model.lo, model.hi);
    const top = stock.z1;
    const job = {
      name: o.label, modelName: p.Model, model, stock, origin: originOf(stock, p.Origin), units: p.Units, post: p.PostProcessor,
      clearance: top + p.ClearanceHeight, safe: top + Math.min(p.SafeHeight, p.ClearanceHeight), rapid: p.RapidRate, toolChange: p.ToolChangeTime, coolant: p.Coolant,
    };
    const o3 = job.origin; const s = 3;
    const axes = [{ points: [o3, [o3[0] + s * 3, o3[1], o3[2]]], color: '#e5484d', width: 2 }, { points: [o3, [o3[0], o3[1] + s * 3, o3[2]]], color: '#2fb344', width: 2 }, { points: [o3, [o3[0], o3[1], o3[2] + s * 3]], color: '#3b82f6', width: 2 }];
    return { lines: [...stockLines(stock), ...axes], job, info: { stock } };
  },
});

/** The job an object belongs to (an operation's Job, a dressup's base's job, a tool's job). */
export function jobOf(doc, obj, depth = 0) {
  if (!obj || depth > 20) return null;
  if (obj.props?.Job) return obj.props.Job;
  if (DRESSUP_TYPES.includes(obj.type) && obj.props.Base) return jobOf(doc, doc.get(obj.props.Base), depth + 1);
  return null;
}

const claimedByDressup = (doc, name) => doc.list().some((x) => DRESSUP_TYPES.includes(x.type) && x.props.Base === name);

/** The toolpaths of a job in order (operations replaced by the dressups on them, inactive ones left out). */
export function jobPathNames(doc, jobName) {
  return doc.list().filter((x) => PATH_TYPES.includes(x.type) && jobOf(doc, x) === jobName && !claimedByDressup(doc, x.name) && x.props.Active !== false).map((x) => x.name);
}

// ───────────────────────── tool controller

defineType('cam.tool', {
  wb: 'cam', icon: 'camTool', ko: '공구 컨트롤러', en: 'Tool controller', base: 'ToolController', placement: false, kind: 'data',
  tipKo: '공구 모양·지름·날 수와 회전수·이송 속도', tipEn: 'Tool shape, diameter and flutes with the spindle speed and feeds',
  props: [
    P('Job', 'link', null, L('작업', 'Job', 'Tool', { linkTypes: ['cam.job'] })),
    P('ToolNumber', 'int', 1, L('공구 번호', 'Tool number', 'Tool', { min: 1, max: 999, task: true })),
    P('ToolType', 'enum', 'endmill', L('공구 종류', 'Tool type', 'Tool', { options: TOOL_TYPES, task: true })),
    P('Diameter', 'length', 6, L('지름', 'Diameter', 'Tool', { min: 0.01, task: true })),
    P('CornerRadius', 'length', 0.5, L('코너 반지름', 'Corner radius', 'Tool', { min: 0 })),
    P('TipAngle', 'angle', 118, L('끝 각도', 'Tip angle', 'Tool', { min: 1, max: 179, tip: T('드릴·모따기·V 비트의 끝 각(전체)', 'Included tip angle of drills, chamfer mills and V-bits') })),
    P('Flutes', 'int', 2, L('날 수', 'Flutes', 'Tool', { min: 1, max: 16 })),
    P('FluteLength', 'length', 20, L('날 길이', 'Flute length', 'Tool', { min: 0.01 })),
    P('SpindleSpeed', 'float', 10000, L('회전수 (rpm)', 'Spindle speed (rpm)', 'Feeds', { min: 1, task: true })),
    P('FeedRate', 'float', 600, L('이송 속도 (mm/min)', 'Feed rate (mm/min)', 'Feeds', { min: 1, task: true })),
    P('PlungeRate', 'float', 200, L('내림 속도 (mm/min)', 'Plunge rate (mm/min)', 'Feeds', { min: 1 })),
  ],
  build: (o) => {
    const tool = toolOf(o.props);
    return { tool, info: { chipLoad: round(chipLoad(tool), 1e4), surfaceSpeed: round((Math.PI * tool.d * tool.rpm) / 1000, 10) } };
  },
});

// ───────────────────────── operations

const OP_BASE = [
  P('Job', 'link', null, L('작업', 'Job', 'Operation', { linkTypes: ['cam.job'] })),
  P('Tool', 'link', null, L('공구 컨트롤러', 'Tool controller', 'Operation', { linkTypes: ['cam.tool'], task: true })),
  P('Base', 'linkSubList', [], L('대상 면·구멍', 'Base faces and holes', 'Operation')),
  P('Active', 'bool', true, L('사용', 'Active', 'Operation')),
];
const DEPTHS = (stepDown = 3) => [
  P('AutoDepths', 'bool', true, L('깊이 자동', 'Automatic depths', 'Depths')),
  P('StartDepth', 'length', 0, L('시작 깊이 (Z)', 'Start depth (Z)', 'Depths')),
  P('FinalDepth', 'length', 0, L('최종 깊이 (Z)', 'Final depth (Z)', 'Depths')),
  P('StepDown', 'length', stepDown, L('절입 깊이', 'Step down', 'Depths', { min: 0.01, task: true })),
];
const DIRECTION = P('Direction', 'enum', 'climb', L('절삭 방향', 'Cut direction', 'Pattern', { options: ['climb', 'conventional'] }));
const STEPOVER = (v) => P('StepOver', 'percent', v, L('옆 간격 (지름 %)', 'Step over (% of diameter)', 'Pattern', { min: 1, max: 100, task: true }));
const LEAVE = P('StockToLeave', 'length', 0, L('남길 여유', 'Stock to leave', 'Pattern', { min: 0 }));

/** The job and tool an operation uses (from their results). */
function opContext(o, ctx) {
  if (!o.props.Job) throw codeError('missingInput', 'Job');
  if (!o.props.Tool) throw codeError('missingInput', 'Tool');
  const job = ctx.result(o.props.Job).job;
  const tool = ctx.result(o.props.Tool).tool;
  if (!job || !tool) throw codeError('inputError', !job ? o.props.Job : o.props.Tool);
  return { job, tool };
}

/** The picked faces of the job's model: [{ name, face }]. */
function pickedFaces(o, ctx, job) {
  const out = [];
  for (const link of o.props.Base ?? []) {
    const shape = link.obj === job.modelName ? job.model.shape : ctx.result(link.obj).shape;
    if (!shape) continue;
    const faces = shape.faces;
    for (const sub of link.subs ?? []) { const m = /^Face(\d+)$/.exec(sub); if (m && faces[Number(m[1]) - 1]) out.push({ name: sub, face: faces[Number(m[1]) - 1] }); }
  }
  return out;
}

/** Holes: the picked cylindrical faces, or every hole of the model that `fits` the tool. */
function pickedHoles(o, ctx, job, faces, fits) {
  if (faces.length) {
    const out = [];
    for (const { face } of faces) {
      const h = holeOfFace(face, job.model.lo[2], job.model.eps);
      if (h && !out.some((x) => Math.hypot(x.x - h.x, x.y - h.y) < 1e-4)) out.push(h);
    }
    return out;
  }
  return job.model.holes().filter(fits);
}

/** Polylines of the curves of linked objects (sketches, draft objects, edges). */
function curvePolylines(names, ctx) {
  const out = [];
  for (const n of names ?? []) {
    const r = ctx.result(n);
    if (r.shape) out.push(...chainPolylines(edgesOf(r.shape).map((e) => sampleEdge(e, samplesFor(e))), 1e-5));
    else for (const l of r.lines ?? []) if (l.points?.length > 1) out.push(l.points);
  }
  return out;
}

/** The result of a toolpath. */
function pathResult(moves, tool, job, warnings = [], extra = {}) {
  const st = pathStats(moves, job.rapid);
  return { lines: movesToLines(moves), moves, tool, jobName: job.name, time: st.time, info: { feedLength: round(st.feed, 1e3), rapidLength: round(st.rapid, 1e3), time: round(st.time, 10), moves: moves.length, warnings: warnings.length ? warnings : undefined }, warnings: warnings.length ? warnings : undefined, ...extra };
}

export function defineOp(id, { icon, ko, en, tipKo, tipEn, base, props, gen, holes = null, curves = false, stepDown = 3 }) {
  defineType(id, {
    wb: 'cam', icon, ko, en, tipKo, tipEn, base, placement: false, kind: 'annotation',
    props: [...OP_BASE, ...(curves ? [P('Shapes', 'linkList', [], L('새길 곡선', 'Curves to engrave', 'Operation', { task: true }))] : []), ...DEPTHS(stepDown), ...props],
    build: (o, ctx) => {
      const { job, tool } = opContext(o, ctx);
      if (o.props.Active === false) return { lines: [], moves: [], tool, time: 0 };
      const faces = pickedFaces(o, ctx, job);
      const input = { model: job.model, stock: job.stock, tool, clearance: job.clearance, safe: job.safe, p: o.props, faces, holes: holes ? pickedHoles(o, ctx, job, faces, (h) => holes(h, tool, o.props)) : null, polylines: curves ? curvePolylines(o.props.Shapes, ctx) : null };
      let out;
      try { out = gen(input); } catch (error) { throw codeError('badValue', error.message ?? String(error)); }
      for (const w of out.warnings ?? []) ctx.warn(w);
      return pathResult(out.moves, tool, job, out.warnings ?? []);
    },
  });
}

defineOp('cam.facing', {
  icon: 'camFacing', ko: '면 가공', en: 'Facing', base: 'Facing', gen: GENERATORS.facing, stepDown: 1,
  tipKo: '소재 윗면을 모델 꼭대기까지 지그재그로 평평하게 깎습니다.', tipEn: 'Flattens the stock top down to the model top in zig-zag rows.',
  props: [STEPOVER(70), P('Angle', 'angle', 0, L('줄 방향', 'Row angle', 'Pattern')), LEAVE],
});

defineOp('cam.profile', {
  icon: 'camProfile', ko: '윤곽 가공', en: 'Profile', base: 'Profile', gen: GENERATORS.profile, stepDown: 3,
  tipKo: '모델 바깥 윤곽(또는 고른 면의 윤곽) 둘레를 공구 반지름만큼 띄워 깎습니다. 탭으로 부품을 붙잡아 둘 수 있습니다.', tipEn: 'Cuts round the model outline (or the picked faces\' outlines) one tool radius off; tabs can hold the part.',
  props: [
    P('Side', 'enum', 'outside', L('깎는 쪽', 'Side', 'Pattern', { options: ['outside', 'inside'], task: true })), DIRECTION, LEAVE,
    P('Tabs', 'int', 0, L('탭 수', 'Tabs', 'Tabs', { min: 0, max: 64 })),
    P('TabWidth', 'length', 4, L('탭 너비', 'Tab width', 'Tabs', { min: 0.1 })),
    P('TabHeight', 'length', 2, L('탭 높이', 'Tab height', 'Tabs', { min: 0.1 })),
  ],
});

defineOp('cam.pocket', {
  icon: 'camPocket', ko: '포켓 가공', en: 'Pocket', base: 'Pocket', gen: GENERATORS.pocket, stepDown: 2,
  tipKo: '고른 바닥 면의 포켓을 동심 윤곽 또는 지그재그로 비웁니다(섬은 남깁니다).', tipEn: 'Clears the pockets of the picked floor faces in offset rings or zig-zag rows (islands stay).',
  props: [P('Pattern', 'enum', 'offset', L('패턴', 'Pattern', 'Pattern', { options: ['offset', 'zigzag'], task: true })), STEPOVER(45), DIRECTION, LEAVE, P('FloorStock', 'length', 0, L('바닥 여유', 'Floor stock', 'Pattern', { min: 0 })), P('Angle', 'angle', 0, L('지그재그 각도', 'Zig-zag angle', 'Pattern'))],
});

defineOp('cam.adaptive', {
  icon: 'camAdaptive', ko: '적응 황삭', en: 'Adaptive clearing', base: 'Adaptive', gen: GENERATORS.adaptive, stepDown: 6,
  tipKo: '소재 바깥에서 안쪽으로 일정한 옆 간격만 물리며 모델 둘레의 재료를 걷어냅니다(공구 부하가 일정).', tipEn: 'Clears the material round the model from the stock outline inwards, never engaging more than the step over (steady tool load).',
  props: [STEPOVER(15), DIRECTION, P('StockToLeave', 'length', 0.3, L('남길 여유', 'Stock to leave', 'Pattern', { min: 0 })), P('FloorStock', 'length', 0, L('바닥 여유', 'Floor stock', 'Pattern', { min: 0 }))],
});

defineOp('cam.drilling', {
  icon: 'camDrilling', ko: '드릴 가공', en: 'Drilling', base: 'Drilling', gen: GENERATORS.drilling, stepDown: 3,
  tipKo: '원통 구멍의 중심에 드릴 사이클(펙 포함)을 만듭니다. 구멍을 고르지 않으면 공구 지름에 맞는 구멍을 모두 찾습니다.', tipEn: 'Drilling cycles (with pecking) at the centres of cylindrical holes; with none picked, every hole that fits the tool diameter.',
  holes: (h, tool, p) => Math.abs(2 * h.r - tool.d) <= (Number(p.DiameterTolerance) || 0.5) + 1e-9,
  props: [
    P('PeckDepth', 'length', 0, L('펙 깊이 (0 = 없음)', 'Peck depth (0 = none)', 'Drilling', { min: 0, task: true })),
    P('Dwell', 'float', 0, L('바닥 정지 (s)', 'Dwell (s)', 'Drilling', { min: 0 })),
    P('RetractHeight', 'length', 1, L('후퇴 높이 (구멍 위)', 'Retract height (above hole)', 'Drilling', { min: 0 })),
    P('BreakThrough', 'length', 1, L('관통 여유', 'Break through', 'Drilling', { min: 0 })),
    P('DiameterTolerance', 'length', 0.5, L('지름 허용차 (자동 찾기)', 'Diameter tolerance (auto find)', 'Drilling', { min: 0 })),
  ],
});

defineOp('cam.engrave', {
  icon: 'camEngrave', ko: '각인', en: 'Engrave', base: 'Engrave', gen: GENERATORS.engrave, curves: true, stepDown: 0.5,
  tipKo: '스케치·드래프트 곡선을 따라 정해진 깊이로 새깁니다.', tipEn: 'Engraves along sketch and draft curves at a depth.',
  props: [P('Depth', 'length', 0.5, L('새김 깊이', 'Depth', 'Engrave', { min: 0.01, task: true }))],
});

defineOp('cam.helix', {
  icon: 'camHelix', ko: '나선 보링', en: 'Helix', base: 'Helix', gen: GENERATORS.helix, stepDown: 1,
  tipKo: '공구보다 큰 구멍을 나선으로 내려가며 넓힙니다(절입 깊이 = 한 바퀴 피치).', tipEn: 'Bores holes larger than the tool along a helix (step down = pitch per turn).',
  holes: (h, tool) => 2 * h.r > tool.d + 1e-6,
  props: [DIRECTION, LEAVE, P('BreakThrough', 'length', 0.5, L('관통 여유', 'Break through', 'Pattern', { min: 0 }))],
});

defineOp('cam.surface', {
  icon: 'camSurface', ko: '3D 곡면 가공', en: '3D surface', base: 'Surface', gen: GENERATORS.surface, stepDown: 1,
  tipKo: '드롭 커터(평행 줄) 또는 등고선(워터라인)으로 3D 곡면을 마무리합니다.', tipEn: 'Finishes 3D surfaces with the drop cutter (parallel rows) or waterlines.',
  props: [
    P('Strategy', 'enum', 'dropCutter', L('전략', 'Strategy', 'Pattern', { options: ['dropCutter', 'waterline'], task: true })),
    STEPOVER(20), P('SampleInterval', 'length', 1, L('샘플 간격', 'Sample interval', 'Pattern', { min: 0.05 })), LEAVE, P('Angle', 'angle', 0, L('줄 방향 (0 / 90)', 'Row angle (0 / 90)', 'Pattern')),
  ],
});

defineOp('cam.chamfer', {
  icon: 'camChamfer', ko: '모따기·버 제거', en: 'Chamfer / deburr', base: 'Chamfer', gen: GENERATORS.chamfer, stepDown: 10,
  tipKo: '모따기 공구나 V 비트로 윗면 모서리(또는 고른 면의 모서리)를 모따기합니다.', tipEn: 'Chamfers the top edges (or the picked faces\' edges) with a chamfer mill or V-bit.',
  props: [P('ChamferWidth', 'length', 1, L('모따기 너비', 'Chamfer width', 'Chamfer', { min: 0.01, task: true })), P('ExtraDepth', 'length', 0.5, L('추가 깊이', 'Extra depth', 'Chamfer', { min: 0 })), DIRECTION],
});

defineOp('cam.thread', {
  icon: 'camThreadMill', ko: '나사 밀링', en: 'Thread milling', base: 'ThreadMilling', gen: GENERATORS.thread, stepDown: 1,
  tipKo: '구멍 안(또는 바깥)에 나선 보간으로 나사를 깎습니다.', tipEn: 'Mills a thread in (or round) holes by helical interpolation.',
  holes: (h, tool) => 2 * h.r > tool.d + 1e-6,
  props: [
    P('Pitch', 'length', 1.5, L('피치', 'Pitch', 'Thread', { min: 0.1, task: true })),
    P('ThreadType', 'enum', 'internal', L('나사 종류', 'Thread type', 'Thread', { options: ['internal', 'external'] })),
    P('Hand', 'enum', 'right', L('나사 방향', 'Hand', 'Thread', { options: ['right', 'left'], optionLabels: { right: { ko: '오른나사', en: 'Right-hand' }, left: { ko: '왼나사', en: 'Left-hand' } } })),
    P('MajorDiameter', 'length', 0, L('바깥 지름 (0 = 자동)', 'Major diameter (0 = auto)', 'Thread', { min: 0 })),
  ],
});

// ───────────────────────── dressups

export function defineDressup(id, { icon, ko, en, tipKo, tipEn, base, props, apply }) {
  defineType(id, {
    wb: 'cam', icon, ko, en, tipKo, tipEn, base, placement: false, kind: 'annotation',
    props: [P('Base', 'link', null, L('대상 경로', 'Base path', 'Dressup', { linkTypes: PATH_TYPES })), P('Active', 'bool', true, L('사용', 'Active', 'Dressup')), ...props],
    children: (o) => (o.props.Base ? [o.props.Base] : []),
    hides: (o) => (o.props.Base ? [o.props.Base] : []),
    build: (o, ctx) => {
      if (!o.props.Base) throw codeError('missingInput', 'Base');
      const r = ctx.result(o.props.Base);
      if (!r.moves) throw codeError('inputError', o.props.Base);
      const moves = o.props.Active === false ? r.moves : apply(r.moves, o.props, r.tool);
      const job = { name: r.jobName, rapid: 5000 };
      const jobName = jobOf(ctx.doc, o);
      if (jobName && ctx.has(jobName)) job.rapid = ctx.result(jobName).job?.rapid ?? 5000;
      return pathResult(moves, r.tool, job);
    },
    extraDeps: (o, doc) => { const j = jobOf(doc, o); return j ? [j] : []; },
  });
}

defineDressup('cam.dressTabs', {
  icon: 'camDressTabs', ko: '탭 드레스업', en: 'Tabs dressup', base: 'TabsDressup',
  tipKo: '맨 아래 닫힌 경로에 부품을 붙잡는 탭을 남깁니다.', tipEn: 'Leaves tabs holding the part on the lowest closed passes.',
  props: [P('Count', 'int', 4, L('탭 수', 'Count', 'Tabs', { min: 1, max: 64, task: true })), P('Width', 'length', 4, L('탭 너비', 'Width', 'Tabs', { min: 0.1 })), P('Height', 'length', 2, L('탭 높이', 'Height', 'Tabs', { min: 0.1 }))],
  apply: (moves, p, tool) => dressTabs(moves, { count: p.Count, width: p.Width, height: p.Height, tool }),
});

defineDressup('cam.dressRamp', {
  icon: 'camDressRamp', ko: '경사 진입 드레스업', en: 'Ramp dressup', base: 'RampDressup',
  tipKo: '수직으로 내려가는 대신 다음 절삭 방향으로 왕복하며 비스듬히 들어갑니다.', tipEn: 'Replaces straight plunges by a zig-zag ramp along the next cut.',
  props: [P('Angle', 'angle', 5, L('경사 각', 'Ramp angle', 'Ramp', { min: 0.5, max: 89, task: true })), P('MaxLength', 'length', 20, L('최대 길이', 'Maximum length', 'Ramp', { min: 0.1 }))],
  apply: (moves, p) => dressRamp(moves, { angle: p.Angle, maxLength: p.MaxLength }),
});

defineDressup('cam.dressLead', {
  icon: 'camDressLead', ko: '진입·이탈 호 드레스업', en: 'Lead in/out dressup', base: 'LeadDressup',
  tipKo: '경로마다 접선 방향 호로 들어가고 나옵니다.', tipEn: 'Enters and leaves every pass along tangent arcs.',
  props: [P('Radius', 'length', 3, L('호 반지름', 'Arc radius', 'Lead', { min: 0.1, task: true })), P('Side', 'enum', 'left', L('호 쪽', 'Side', 'Lead', { options: ['left', 'right'] })), P('LeadIn', 'bool', true, L('진입 호', 'Lead in', 'Lead')), P('LeadOut', 'bool', true, L('이탈 호', 'Lead out', 'Lead'))],
  apply: (moves, p) => dressLead(moves, { radius: p.Radius, side: p.Side, leadIn: p.LeadIn, leadOut: p.LeadOut }),
});

defineDressup('cam.dressDogbone', {
  icon: 'camDressDogbone', ko: '도그본 드레스업', en: 'Dogbone dressup', base: 'DogboneDressup',
  tipKo: '안쪽 모서리에서 공구를 모서리까지 밀어 넣어 끼워 맞춤이 되게 합니다.', tipEn: 'Pushes the tool into inside corners so square parts fit.',
  props: [],
  apply: (moves, p, tool) => dressDogbone(moves, { tool }),
});

// ───────────────────────── simulation

defineType('cam.simulation', {
  wb: 'cam', icon: 'camSimulate', ko: '가공 시뮬레이션', en: 'Machining simulation', base: 'Simulation', placement: false, kind: 'mesh',
  tipKo: '소재에서 경로가 깎아 내는 재료를 덱셀로 계산해 남은 모양을 보여 줍니다(빨강 = 과절삭).', tipEn: 'Removes what the toolpaths cut from the stock (dexels) and shows what is left (red = gouge).',
  props: [
    P('Job', 'link', null, L('작업', 'Job', 'Simulation', { linkTypes: ['cam.job'] })),
    P('Operations', 'linkList', [], L('경로 (비우면 전부)', 'Toolpaths (empty: all)', 'Simulation')),
    P('CellSize', 'length', 1, L('셀 크기', 'Cell size', 'Simulation', { min: 0.05, task: true })),
    P('GougeTolerance', 'length', 0.05, L('과절삭 허용차', 'Gouge tolerance', 'Simulation', { min: 0 })),
  ],
  extraDeps: (o, doc) => (o.props.Job ? jobPathNames(doc, o.props.Job) : []),
  build: (o, ctx) => {
    if (!o.props.Job) throw codeError('missingInput', 'Job');
    const job = ctx.result(o.props.Job).job;
    const names = o.props.Operations?.length ? o.props.Operations : jobPathNames(ctx.doc, o.props.Job);
    const paths = names.map((n) => ctx.result(n)).filter((r) => r.moves && r.tool).map((r) => ({ moves: r.moves, tool: r.tool }));
    const sim = simulateStock(job.stock, paths, { cell: o.props.CellSize, model: job.model, tol: o.props.GougeTolerance });
    const time = names.reduce((s, n) => s + (ctx.result(n).time ?? 0), 0);
    if (sim.gouges) ctx.warn(`gouges: ${sim.gouges}`);
    if (sim.rapidCuts) ctx.warn(`rapid moves cut material: ${sim.rapidCuts}`);
    return { mesh: sim.mesh, sim, info: { removed: round(sim.removed, 100), remaining: round(sim.after, 100), gouges: sim.gouges, rapidCuts: sim.rapidCuts, cell: round(sim.cell, 1e3), time: round(time, 10) } };
  },
  // The part itself: the simulated stock takes its place.
  hides: (o, doc) => [doc?.get(o.props.Job)?.props.Model].filter(Boolean),
});
