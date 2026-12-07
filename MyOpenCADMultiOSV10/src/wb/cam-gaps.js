// The last CAM commands: the area operation and its workplane, raw paths from a shape's edges (with or without a
// tool controller), the drag knife dressup and a boundary dressup by any solid, work offsets (fixtures), a start
// point every operation honours, operations switched on and off and copied into another job, the loop of edges
// through picked ones, a property bag, job templates, and toolbits with their files and user libraries.
// Loaded after cam-more.js and cam-stock-solid.js (through parity-more.js).
import { defineType, P, typeOf, LINK_KINDS } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { defineCommand, createCommand, COMMANDS } from './registry.js';
import { addProps, extendWorkbench } from './parity-util.js';
import { defineDressup, OP_TYPES, DRESSUP_TYPES, PATH_TYPES, jobOf } from './cam-types.js';
import { PathBuilder, stockBox, stepLevels, movesToLines, pathStats, round, toolOf, machiningModel, TOOL_TYPES, TOOL_NAMES } from './cam-lib.js';
import { insideRegion } from '../cad/cam-geom.js';
import { edgesOf, sampleEdge, samplesFor, chainPolylines } from './draft-geom.js';
import { vertexPoints } from '../cad/kernel.js';
import { currentJob } from './cam.js';
import { TOOL_LIBRARY } from './cam-more.js';
import {
  areaRings, dressDragKnife, dressBoundaryBy, fixturesOf, FIXTURES, applyStartPoint, chooseLoop,
  toolBitOf, toolBitText, parseToolBit, controllerProps, parseLibraries, librariesText, mergeLibraries, toolBitOutline,
} from '../cad/cam-gaps.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects?.() ?? [];
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const typeOfName = (app, n) => app.doc()?.get(n)?.type ?? '';
const isShape = (app, n) => app.hasShape(n) && !typeOfName(app, n).startsWith('cam.');

/** The result of a toolpath (lines, moves, time) at the job's rapid rate. */
function pathOut(moves, tool, job, extra = {}) {
  const st = pathStats(moves, job?.rapid ?? 5000);
  return { lines: movesToLines(moves), moves, tool, jobName: job?.name ?? '', time: st.time, info: { feedLength: round(st.feed, 1e3), rapidLength: round(st.rapid, 1e3), time: round(st.time, 10), moves: moves.length }, ...extra };
}
function jobAndTool(o, ctx) {
  if (!o.props.Job) throw codeError('missingInput', 'Job');
  if (!o.props.Tool) throw codeError('missingInput', 'Tool');
  const job = ctx.result(o.props.Job).job; const tool = ctx.result(o.props.Tool).tool;
  if (!job || !tool) throw codeError('inputError', !job ? o.props.Job : o.props.Tool);
  return { job, tool };
}
const addPath = (id, op = true) => { if (op && !OP_TYPES.includes(id)) OP_TYPES.push(id); if (!PATH_TYPES.includes(id)) PATH_TYPES.push(id); };

// ───────────────────────── area workplane and area

defineType('cam.areaWorkplane', {
  wb: 'cam', icon: 'camAreaWorkplane', ko: '영역 작업 평면', en: 'Area workplane', base: 'AreaWorkplane', placement: false, kind: 'annotation',
  tipKo: '영역 가공이 모양을 자를 높이들입니다. 영역 가공에 이어 주면 깊이 단계 대신 이 높이에서 자릅니다.', tipEn: 'The heights an area operation slices the shape at; linked to an area operation they replace its step downs.',
  props: [
    P('Job', 'link', null, L('작업', 'Job', 'Workplane', { linkTypes: ['cam.job'] })),
    P('Heights', 'floatList', [5], L('높이 (Z)', 'Heights (Z)', 'Workplane', { task: true })),
  ],
  build: (o, ctx) => {
    const heights = [...new Set((o.props.Heights ?? []).map(Number).filter(Number.isFinite))].sort((a, b) => b - a);
    if (!heights.length) throw codeError('badValue', 'Heights');
    const b = o.props.Job && ctx.has(o.props.Job) ? stockBox(ctx.result(o.props.Job).job.stock) : { x0: 0, y0: 0, x1: 50, y1: 50 };
    const lines = heights.map((z) => ({ points: [[b.x0, b.y0, z], [b.x1, b.y0, z], [b.x1, b.y1, z], [b.x0, b.y1, z], [b.x0, b.y0, z]], color: '#7c5cff', width: 1 }));
    return { lines, workplane: { heights }, info: { heights: heights.length } };
  },
});

const MODE_LABELS = { profile: { ko: '윤곽', en: 'Profile' }, pocket: { ko: '포켓', en: 'Pocket' } };
defineType('cam.area', {
  wb: 'cam', icon: 'camArea', ko: '영역 가공', en: 'Area', base: 'Area', placement: false, kind: 'annotation',
  tipKo: '아무 모양(없으면 작업 모델)을 높이마다 잘라 그 단면의 둘레(윤곽)를 돌거나 안쪽을 비우는(포켓) 경로를 만듭니다.', tipEn: 'Slices any shape (the job model by default) at each height and cuts round the section (profile) or clears it (pocket).',
  props: [
    P('Job', 'link', null, L('작업', 'Job', 'Operation', { linkTypes: ['cam.job'] })),
    P('Tool', 'link', null, L('공구 컨트롤러', 'Tool controller', 'Operation', { linkTypes: ['cam.tool'], task: true })),
    P('Shapes', 'linkList', [], L('자를 모양 (비우면 작업 모델)', 'Shapes to slice (empty: the job model)', 'Operation')),
    P('Workplane', 'link', null, L('영역 작업 평면', 'Area workplane', 'Operation', { linkTypes: ['cam.areaWorkplane'] })),
    P('Active', 'bool', true, L('사용', 'Active', 'Operation')),
    P('AutoDepths', 'bool', true, L('깊이 자동', 'Automatic depths', 'Depths')),
    P('StartDepth', 'length', 0, L('시작 깊이 (Z)', 'Start depth (Z)', 'Depths')),
    P('FinalDepth', 'length', 0, L('최종 깊이 (Z)', 'Final depth (Z)', 'Depths')),
    P('StepDown', 'length', 3, L('절입 깊이', 'Step down', 'Depths', { min: 0.01, task: true })),
    P('Mode', 'enum', 'profile', L('방식', 'Mode', 'Area cut', { options: ['profile', 'pocket'], optionLabels: MODE_LABELS, task: true })),
    P('Side', 'enum', 'outside', L('깎는 쪽 (윤곽)', 'Side (profile)', 'Area cut', { options: ['outside', 'inside'] })),
    P('Direction', 'enum', 'climb', L('절삭 방향', 'Cut direction', 'Area cut', { options: ['climb', 'conventional'] })),
    P('StepOver', 'percent', 50, L('옆 간격 (지름 %, 포켓)', 'Step over (% of diameter, pocket)', 'Area cut', { min: 1, max: 100 })),
    P('StockToLeave', 'length', 0, L('남길 여유', 'Stock to leave', 'Area cut', { min: 0 })),
  ],
  build: (o, ctx) => {
    const { job, tool } = jobAndTool(o, ctx);
    if (o.props.Active === false) return { lines: [], moves: [], tool, time: 0 };
    const names = (o.props.Shapes ?? []).filter((n) => ctx.has(n) && ctx.result(n).shape);
    const models = names.length ? names.map((n) => machiningModel(ctx.result(n).shape)) : [job.model];
    const lo = Math.min(...models.map((m) => m.lo[2])); const top = stockBox(job.stock).z1;
    let heights;
    if (o.props.Workplane && ctx.has(o.props.Workplane)) heights = ctx.result(o.props.Workplane).workplane?.heights ?? [];
    else {
      const auto = o.props.AutoDepths !== false;
      heights = stepLevels(auto ? top : Number(o.props.StartDepth), auto ? lo : Number(o.props.FinalDepth), Math.max(0.01, Number(o.props.StepDown) || 3));
    }
    const allow = Math.max(0, Number(o.props.StockToLeave) || 0);
    const pb = new PathBuilder({ tool, clearance: job.clearance, safe: job.safe, top });
    for (const z of [...heights].sort((a, b) => b - a)) {
      for (const m of models) {
        if (z > m.hi[2] + m.eps) continue;
        const zq = Math.min(m.hi[2] - 2 * m.eps, Math.max(m.lo[2] + 2 * m.eps, z + 2 * m.eps));
        const rings = areaRings(m.section(zq), { mode: o.props.Mode, side: o.props.Side, r: tool.r + allow, step: ((Number(o.props.StepOver) || 50) / 100) * tool.d, climb: o.props.Direction !== 'conventional' });
        for (const ring of rings) {
          pb.moveTo(ring[0][0], ring[0][1], z);
          for (let i = 1; i < ring.length; i++) pb.feed([ring[i][0], ring[i][1], z]);
          pb.feed([ring[0][0], ring[0][1], z]);
        }
      }
    }
    const moves = pb.finish();
    if (!moves.some((m) => m.k === 'f')) throw codeError('badValue', 'nothing to cut at these heights');
    return pathOut(moves, tool, job, { info: { heights: heights.length } });
  },
  extraDeps: (o) => (o.props.Workplane ? [o.props.Workplane] : []),
});
addPath('cam.area');

// ───────────────────────── a path from a shape's edges

defineType('cam.shapePath', {
  wb: 'cam', icon: 'camShape', ko: '도형 경로', en: 'Shape path', base: 'PathShape', placement: false, kind: 'annotation',
  tipKo: '고른 모양의 모서리를 그대로 따라가는 경로(공구 보정 없음)입니다. 공구 컨트롤러가 없으면 작업의 첫 공구로 씁니다.', tipEn: 'A toolpath along the edges of the picked shapes as they are (no tool offset). Without a tool controller the job’s first tool is used.',
  props: [
    P('Job', 'link', null, L('작업', 'Job', 'Path', { linkTypes: ['cam.job'] })),
    P('Tool', 'link', null, L('공구 컨트롤러 (없어도 됨)', 'Tool controller (optional)', 'Path', { linkTypes: ['cam.tool'] })),
    P('Shapes', 'linkList', [], L('따라갈 모양', 'Shapes to follow', 'Path', { task: true })),
    P('Active', 'bool', true, L('사용', 'Active', 'Path')),
    P('ZOffset', 'length', 0, L('높이 옮김 (Z)', 'Height offset (Z)', 'Path', { task: true })),
  ],
  build: (o, ctx) => {
    const job = o.props.Job && ctx.has(o.props.Job) ? ctx.result(o.props.Job).job : null;
    let tool = o.props.Tool ? ctx.result(o.props.Tool).tool : null;
    if (!tool && o.props.Job) { const first = ctx.doc.ofType('cam.tool').find((t) => t.props.Job === o.props.Job); if (first && ctx.has(first.name)) tool = ctx.result(first.name).tool; }
    tool ??= toolOf({});
    const pls = [];
    for (const n of o.props.Shapes ?? []) {
      const r = ctx.result(n);
      if (r.shape) pls.push(...chainPolylines(edgesOf(r.shape).map((e) => sampleEdge(e, samplesFor(e))), 1e-5));
      else for (const l of r.lines ?? []) if (l.points?.length > 1) pls.push(l.points);
    }
    if (!pls.length) throw codeError('missingInput', 'Shapes');
    if (o.props.Active === false) return { lines: [], moves: [], tool, time: 0 };
    const dz = Number(o.props.ZOffset) || 0;
    const zTop = Math.max(...pls.flat().map((p) => p[2] ?? 0)) + dz;
    const clearance = job ? Math.max(job.clearance, zTop + 5) : zTop + 10; const safe = job ? Math.max(job.safe, zTop + 2) : zTop + 3;
    const pb = new PathBuilder({ tool, clearance, safe, top: zTop });
    for (const pl of pls) {
      const z = (p) => (p[2] ?? 0) + dz;
      pb.moveTo(pl[0][0], pl[0][1], z(pl[0]));
      for (let i = 1; i < pl.length; i++) pb.feed([pl[i][0], pl[i][1], z(pl[i])]);
    }
    return pathOut(pb.finish(), tool, job ?? { name: '', rapid: 5000 }, { inheritedTool: !o.props.Tool });
  },
});
addPath('cam.shapePath', false);

// ───────────────────────── drag knife, boundary by a solid

defineDressup('cam.dressDragKnife', {
  icon: 'camDressDragKnife', ko: '드래그 나이프 드레스업', en: 'Drag knife dressup', base: 'DragKnifeDressup',
  tipKo: '끌리는 칼날은 회전축보다 뒤에서 자릅니다: 축을 칼날 거리만큼 앞세우고, 날카로운 모서리에서는 그 반지름의 호로 칼을 돌립니다.', tipEn: 'A drag knife cuts behind its swivel axis: the axis runs ahead by the blade offset, and at sharp corners it swivels the blade round on an arc of that radius.',
  props: [
    P('Offset', 'length', 0.5, L('칼날 거리', 'Blade offset', 'Drag knife', { min: 0.001, task: true })),
    P('FilterAngle', 'angle', 11.5, L('돌리는 최소 꺾임', 'Smallest corner to swivel at', 'Drag knife', { min: 0, max: 180 })),
    P('PivotHeight', 'length', 0, L('돌 때 들어 올림', 'Lift while swivelling', 'Drag knife', { min: 0 })),
  ],
  apply: (moves, p) => dressDragKnife(moves, { offset: Number(p.Offset), filterAngle: Number(p.FilterAngle), pivotHeight: Number(p.PivotHeight) }),
});
addPath('cam.dressDragKnife', false);
if (!DRESSUP_TYPES.includes('cam.dressDragKnife')) DRESSUP_TYPES.push('cam.dressDragKnife');

addProps('cam.dressBoundary',
  P('BoundarySolid', 'link', null, L('경계 입체 (있으면 사각형 대신)', 'Boundary solid (instead of the rectangle)', 'Boundary')),
  P('KeepInside', 'bool', true, L('안쪽 절삭 남기기 (끄면 바깥)', 'Keep the cuts inside (off: outside)', 'Boundary')));
{
  const def = typeOf('cam.dressBoundary'); const build = def.build;
  def.build = async (o, ctx) => {
    if (!o.props.BoundarySolid) return build(o, ctx);
    const r = await build({ ...o, props: { ...o.props, XMin: -1e12, YMin: -1e12, XMax: 1e12, YMax: 1e12 } }, ctx);
    if (o.props.Active === false || !r.moves) return r;
    const shape = ctx.result(o.props.BoundarySolid).shape;
    if (!shape) throw codeError('noShape', o.props.BoundarySolid);
    const model = machiningModel(shape); const cache = new Map();
    const inside = (p) => {
      if (p[2] < model.lo[2] - model.eps || p[2] > model.hi[2] + model.eps) return false;
      const z = round(Math.min(model.hi[2] - 2 * model.eps, Math.max(model.lo[2] + 2 * model.eps, p[2])), 1e3);
      if (!cache.has(z)) cache.set(z, model.section(z));
      return insideRegion(cache.get(z), p);
    };
    const jn = jobOf(ctx.doc, o);
    const rapid = jn && ctx.has(jn) ? ctx.result(jn).job?.rapid ?? 5000 : 5000;
    const moves = dressBoundaryBy(r.moves, inside, { keepInside: o.props.KeepInside !== false, step: Math.max(0.2, (r.tool?.r ?? 1) / 2) });
    return pathOut(moves, r.tool, { name: r.jobName, rapid });
  };
}

// ───────────────────────── fixtures (work offsets)

addProps('cam.job', P('Fixtures', 'stringList', ['G54'], L('작업 좌표계 (고정구)', 'Work offsets (fixtures)', 'Setup', { tip: { ko: 'G54–G59: 프로그램 전체가 좌표계마다 한 번씩 되풀이됩니다', en: 'G54–G59: the whole program repeats once at each' } })));
{
  const def = typeOf('cam.job'); const build = def.build;
  def.build = async (o, ctx) => { const r = await build(o, ctx); if (r?.job) r.job.fixtures = fixturesOf(o.props.Fixtures); return r; };
}

// ───────────────────────── start point (every operation)

const START_TYPES = [...OP_TYPES, 'cam.shapePath'];
for (const id of START_TYPES) {
  const def = addProps(id,
    P('UseStartPoint', 'bool', false, L('시작점 사용', 'Use start point', 'Start point')),
    P('StartPoint', 'vector', [0, 0, 0], L('시작점', 'Start point', 'Start point')));
  if (!def || def.startPointWrapped) continue;
  def.startPointWrapped = true;
  const build = def.build;
  def.build = async (o, ctx) => {
    const r = await build(o, ctx);
    if (!o.props.UseStartPoint || !r?.moves?.length) return r;
    const moves = applyStartPoint(r.moves, o.props.StartPoint);
    const rapid = o.props.Job && ctx.has(o.props.Job) ? ctx.result(o.props.Job).job?.rapid ?? 5000 : 5000;
    const out = pathOut(moves, r.tool, { name: r.jobName, rapid });
    return { ...r, ...out, info: { ...r.info, ...out.info } };
  };
}

// ───────────────────────── toolbits

const TOOL_LABELS = () => Object.fromEntries(TOOL_TYPES.map((k) => [k, { ko: TOOL_NAMES[k]?.[0] ?? k, en: TOOL_NAMES[k]?.[1] ?? k }]));
const MATERIALS = { carbide: { ko: '초경', en: 'Carbide' }, hss: { ko: '고속도강', en: 'High-speed steel' }, cobalt: { ko: '코발트강', en: 'Cobalt steel' } };
defineType('cam.toolBit', {
  wb: 'cam', icon: 'camToolBitCreate', ko: '공구 비트', en: 'Toolbit', base: 'ToolBit', placement: false, kind: 'annotation',
  tipKo: '작업에 매이지 않은 공구 하나의 모양(종류·지름·날·길이)과 권장 회전수·이송입니다. 파일로 저장하고 작업에 공구 컨트롤러로 불러옵니다.', tipEn: 'One tool’s shape (kind, diameter, flutes, lengths) and suggested speed and feeds, not tied to a job; saved as a file and loaded into jobs as tool controllers.',
  props: [
    P('Shape', 'enum', 'endmill', L('종류', 'Shape', 'Toolbit', { options: TOOL_TYPES, optionLabels: TOOL_LABELS(), task: true })),
    P('Diameter', 'length', 6, L('지름', 'Diameter', 'Toolbit', { min: 0.01, task: true })),
    P('CornerRadius', 'length', 0.5, L('코너 반지름', 'Corner radius', 'Toolbit', { min: 0 })),
    P('TipAngle', 'angle', 118, L('끝 각도', 'Tip angle', 'Toolbit', { min: 1, max: 179 })),
    P('Flutes', 'int', 2, L('날 수', 'Flutes', 'Toolbit', { min: 1, max: 16, task: true })),
    P('FluteLength', 'length', 20, L('날 길이', 'Flute length', 'Toolbit', { min: 0.01, task: true })),
    P('Length', 'length', 50, L('전체 길이', 'Overall length', 'Toolbit', { min: 0.01, task: true })),
    P('ShankDiameter', 'length', 6, L('자루 지름', 'Shank diameter', 'Toolbit', { min: 0.01 })),
    P('Material', 'enum', 'carbide', L('재질', 'Material', 'Toolbit', { options: Object.keys(MATERIALS), optionLabels: MATERIALS })),
    P('SpindleSpeed', 'float', 10000, L('회전수 (rpm)', 'Spindle speed (rpm)', 'Feeds', { min: 1 })),
    P('FeedRate', 'float', 600, L('이송 속도 (mm/min)', 'Feed rate (mm/min)', 'Feeds', { min: 1 })),
    P('PlungeRate', 'float', 200, L('내림 속도 (mm/min)', 'Plunge rate (mm/min)', 'Feeds', { min: 1 })),
    P('BitFile', 'string', '', L('비트 파일', 'Toolbit file', 'File', { readOnly: true })),
  ],
  build: (o) => {
    const p = o.props;
    const outline = toolBitOutline({ type: p.Shape, d: Number(p.Diameter), rc: Number(p.CornerRadius), tip: Number(p.TipAngle), fluteLength: Number(p.FluteLength), length: Number(p.Length), shank: Number(p.ShankDiameter) });
    const turned = outline.map(([x, y, z]) => [y, x, z]);
    return { lines: [{ points: outline, color: '#c0841a', width: 2 }, { points: turned, color: '#c0841a', width: 1 }], info: { diameter: Number(p.Diameter), length: Number(p.Length) } };
  },
});
addProps('cam.tool', P('BitFile', 'string', '', L('비트 파일', 'Toolbit file', 'Tool', { readOnly: true })));

/** The next free tool number of a job. */
const nextToolNumber = (doc, job) => { const used = doc.ofType('cam.tool').filter((t) => t.props.Job === job).map((t) => t.props.ToolNumber); return used.length ? Math.max(...used) + 1 : 1; };
const safeLabel = (s) => String(s ?? 'Tool').replace(/[^A-Za-z0-9가-힣]+/g, '_').replace(/^_+|_+$/g, '') || 'Tool';
/** Puts a toolbit into a job as a tool controller (or, without a job, as a toolbit object). → the new name. */
export function addToolBit(doc, bit, job, file = '') {
  const p = bit.parameters;
  if (job) return doc.addObject('cam.tool', { label: doc.uniqueLabel(safeLabel(bit.name)), props: { Job: job, ToolNumber: nextToolNumber(doc, job), ...controllerProps(bit), BitFile: file } }).name;
  const props = { Shape: TOOL_TYPES.includes(p.ToolType) ? p.ToolType : 'endmill', BitFile: file };
  for (const k of ['Diameter', 'CornerRadius', 'TipAngle', 'Flutes', 'FluteLength', 'Length', 'ShankDiameter', 'SpindleSpeed', 'FeedRate', 'PlungeRate']) if (p[k] != null) props[k] = p[k];
  if (p.Material && MATERIALS[p.Material]) props.Material = p.Material;
  return doc.addObject('cam.toolBit', { label: doc.uniqueLabel(safeLabel(bit.name)), props }).name;
}

/** The standard library: the common tools of the built-in list, as toolbits. */
export const standardLibrary = () => ({
  name: 'Standard',
  bits: TOOL_LIBRARY.map(([name, ToolType, Diameter, Flutes, TipAngle, SpindleSpeed, FeedRate]) => toolBitOf(name, { ToolType, Diameter, Flutes, ...(TipAngle ? { TipAngle } : {}), SpindleSpeed, FeedRate, PlungeRate: Math.round(FeedRate / 3) })),
});
const librariesOf = (app) => { const v = app.settings?.().camToolLibraries; return Array.isArray(v) && v.length ? v : [standardLibrary()]; };

// ───────────────────────── job templates and copying operations

export const TEMPLATE_KIND = 'mycam-job-template';
/** Properties of an object without its links (and placement): what a template keeps. */
function plainProps(o) {
  const out = {};
  for (const p of typeOf(o.type)?.props ?? []) if (!LINK_KINDS.has(p.kind) && p.key !== 'Placement' && o.props[p.key] !== undefined) out[p.key] = clone(o.props[p.key]);
  return out;
}
/** A job's settings, tool controllers and operations (with their dressups) as a template, without the model. */
export function jobTemplate(doc, jobName) {
  const job = doc.get(jobName);
  const tools = doc.ofType('cam.tool').filter((t) => t.props.Job === jobName);
  const paths = doc.list().filter((x) => PATH_TYPES.includes(x.type) && jobOf(doc, x) === jobName);
  const at = new Map(paths.map((p, i) => [p.name, i]));
  return {
    kind: TEMPLATE_KIND, version: 1, name: job.label, job: plainProps(job),
    tools: tools.map((t) => ({ label: t.label, props: plainProps(t) })),
    paths: paths.map((p) => ({ type: p.type, label: p.label, props: plainProps(p), tool: tools.findIndex((t) => t.name === p.props.Tool), base: DRESSUP_TYPES.includes(p.type) ? at.get(p.props.Base) ?? -1 : -1 })),
  };
}
export function parseJobTemplate(text) {
  let v; try { v = typeof text === 'string' ? JSON.parse(text) : text; } catch { return null; }
  return v?.kind === TEMPLATE_KIND && v.job && Array.isArray(v.tools) && Array.isArray(v.paths) ? v : null;
}
/** A new job of `model` from a template: its settings, tool controllers and operations. */
export function jobFromTemplate(doc, tpl, model) {
  const jobProps = { ...tpl.job, Model: model };
  if (jobProps.StockType === 'solid') jobProps.StockType = 'box';
  const job = doc.addObject('cam.job', { label: doc.uniqueLabel(safeLabel(tpl.name || 'Job')), props: jobProps }).name;
  const tools = tpl.tools.map((t) => doc.addObject('cam.tool', { label: doc.uniqueLabel(t.label || 'Tool'), props: { ...t.props, Job: job } }).name);
  const made = [];
  for (const p of tpl.paths) {
    if (!typeOf(p.type)) { made.push(null); continue; }
    const props = { ...p.props };
    if (DRESSUP_TYPES.includes(p.type)) props.Base = made[p.base] ?? null;
    else { props.Job = job; if (p.tool >= 0 && tools[p.tool]) props.Tool = tools[p.tool]; }
    made.push(doc.addObject(p.type, { label: doc.uniqueLabel(p.label || p.type), props }).name);
  }
  return { job, tools, paths: made.filter(Boolean) };
}

/** Copies toolpaths (a dressup with the path under it) into another job, with tool controllers it lacks. → new names. */
export function copyPathsToJob(doc, names, target) {
  const made = new Map(); const tools = new Map();
  const targetModel = doc.get(target)?.props.Model;
  const toolFor = (t) => {
    if (!t || !doc.get(t)) return null;
    if (tools.has(t)) return tools.get(t);
    const src = doc.get(t);
    const have = doc.ofType('cam.tool').filter((x) => x.props.Job === target);
    let hit = have.find((x) => x.props.ToolNumber === src.props.ToolNumber && x.props.ToolType === src.props.ToolType && Math.abs(x.props.Diameter - src.props.Diameter) < 1e-9)?.name;
    if (!hit) {
      const num = have.some((x) => x.props.ToolNumber === src.props.ToolNumber) ? nextToolNumber(doc, target) : src.props.ToolNumber;
      hit = doc.addObject('cam.tool', { label: doc.uniqueLabel(src.label), props: { ...clone(src.props), Job: target, ToolNumber: num } }).name;
    }
    tools.set(t, hit);
    return hit;
  };
  const copy = (n) => {
    if (made.has(n)) return made.get(n);
    const o = doc.get(n); const props = clone(o.props);
    if (DRESSUP_TYPES.includes(o.type)) props.Base = o.props.Base ? copy(o.props.Base) : null;
    else {
      const from = doc.get(jobOf(doc, o))?.props.Model;
      props.Job = target;
      if ('Tool' in props) props.Tool = toolFor(o.props.Tool);
      if (Array.isArray(props.Base) && from !== targetModel) props.Base = [];
    }
    const c = doc.addObject(o.type, { label: doc.uniqueLabel(o.label), props }).name;
    made.set(n, c);
    return c;
  };
  return names.filter((n) => PATH_TYPES.includes(doc.get(n)?.type)).map(copy);
}

/** The loop of edges (indices from 0) of `shape` that holds the picked ones. */
export function edgeLoopOf(shape, picked) {
  const edges = shape.edges; const cands = [];
  for (const f of shape.faces) {
    let horizontal = false;
    try { if (f.geomType === 'PLANE') { const n = f.normalAt(f.center); horizontal = Math.abs(n.z) / (Math.hypot(n.x, n.y, n.z) || 1) > 0.999; } } catch { /* not planar */ }
    for (const w of f.wires) cands.push({ edges: w.edges.map((e) => edges.findIndex((x) => x.isSame(e))).filter((i) => i >= 0), horizontal });
  }
  return chooseLoop(cands, picked);
}

// ───────────────────────── commands

const currentTool = (app, job) => {
  const doc = app.doc();
  const picked = sel(app).find((n) => doc.get(n)?.type === 'cam.tool');
  if (picked) return picked;
  const tools = doc.ofType('cam.tool');
  return (tools.filter((t) => t.props.Job === job).at(-1) ?? tools.at(-1))?.name ?? null;
};
const hasJob = (app) => Boolean(currentJob(app));
const needsTool = (app) => hasJob(app) && Boolean(currentTool(app, currentJob(app)));
const selectedPaths = (app) => sel(app).filter((n) => PATH_TYPES.includes(typeOfName(app, n)));
const selectedPath = (app) => selectedPaths(app)[0] ?? null;
const shapesOf = (app) => sel(app).filter((n) => isShape(app, n));

createCommand('cam.areaWorkplane', 'cam.areaWorkplane', {
  icon: 'camAreaWorkplane', needs: hasJob,
  from: (app) => {
    const job = currentJob(app); const m = app.result?.(job)?.job?.model;
    return { Job: job, Heights: m ? [round((m.lo[2] + m.hi[2]) / 2, 1e3)] : [5] };
  },
});
createCommand('cam.area', 'cam.area', {
  icon: 'camArea', needs: needsTool,
  from: (app) => {
    const job = currentJob(app); const doc = app.doc();
    const wp = sel(app).find((n) => typeOfName(app, n) === 'cam.areaWorkplane') ?? doc.ofType('cam.areaWorkplane').filter((w) => w.props.Job === job).at(-1)?.name ?? null;
    return { Job: job, Tool: currentTool(app, job), Shapes: shapesOf(app), Workplane: wp };
  },
});
createCommand('cam.shape', 'cam.shapePath', {
  icon: 'camShape', ko: '도형에서 경로', en: 'Path from shape', tipKo: '고른 모양의 모서리를 그대로 따라가는 경로를 만듭니다(공구 컨트롤러 없이: 작업의 첫 공구를 씀).', tipEn: 'Makes a toolpath along the edges of the selected shapes as they are (no tool controller: the job’s first tool is used).',
  needs: (app) => shapesOf(app).length > 0,
  from: (app) => ({ Job: currentJob(app), Tool: null, Shapes: shapesOf(app) }),
});
defineCommand('cam.shapeTC', {
  icon: 'camShapeTC', ko: '도형에서 경로 (공구 지정)', en: 'Path from shape with tool controller', tipKo: '고른 모양의 모서리를 따라가는 경로를, 고른 공구 컨트롤러로 만듭니다.', tipEn: 'Makes a toolpath along the edges of the selected shapes with a tool controller you choose.',
  enabled: (app) => app.hasDoc() && needsTool(app) && shapesOf(app).length > 0,
  run: async (app) => {
    const doc = app.doc(); const job = currentJob(app); const shapes = shapesOf(app);
    const tools = doc.ofType('cam.tool').filter((t) => t.props.Job === job);
    const v = await app.form({ ko: '도형에서 경로', en: 'Path from shape', icon: 'camShapeTC', fields: [
      { key: 'tool', kind: 'enum', ko: '공구 컨트롤러', en: 'Tool controller', value: currentTool(app, job), options: tools.map((t) => ({ value: t.name, ko: `T${t.props.ToolNumber} ${t.label}`, en: `T${t.props.ToolNumber} ${t.label}` })) },
      { key: 'dz', kind: 'length', ko: '높이 옮김 (Z)', en: 'Height offset (Z)', value: 0 },
    ] });
    if (!v) return null;
    let name;
    app.transact('cam.shapeTC', () => { name = doc.addObject('cam.shapePath', { props: { Job: job, Tool: v.tool, Shapes: shapes, ZOffset: Number(v.dz) || 0 } }).name; });
    await app.recompute?.();
    app.select?.([name]);
    return name;
  },
});
createCommand('cam.dressDragKnife', 'cam.dressDragKnife', { icon: 'camDressDragKnife', needs: (app) => Boolean(selectedPath(app)), from: (app) => ({ Base: selectedPath(app) }) });
createCommand('cam.dressBoundarySolid', 'cam.dressBoundary', {
  icon: 'camDressBoundarySolid', ko: '입체 경계 드레스업', en: 'Boundary dressup by a solid', tipKo: '고른 경로에서 고른 입체 안쪽(또는 바깥)의 절삭만 남기고, 나머지에서는 공구를 들어 넘어갑니다.', tipEn: 'Keeps only the cuts of the selected path inside (or outside) the selected solid; elsewhere the tool lifts over.',
  needs: (app) => Boolean(selectedPath(app)) && shapesOf(app).length > 0,
  from: (app) => ({ Base: selectedPath(app), BoundarySolid: shapesOf(app)[0] }),
  hide: (props) => [props.BoundarySolid],
});

defineCommand('cam.fixture', {
  icon: 'camFixture', ko: '작업 좌표계 (고정구)', en: 'Fixtures', tipKo: '작업의 작업 좌표계(G54–G59)를 고릅니다. 프로그램 전체가 고른 좌표계마다 한 번씩 되풀이됩니다(고정구 여러 개에 같은 부품).', tipEn: 'Chooses the job’s work offsets (G54–G59); the whole program repeats once at each (the same part in several fixtures).',
  enabled: hasJob,
  run: async (app) => {
    const doc = app.doc(); const job = currentJob(app);
    const now = fixturesOf(doc.get(job).props.Fixtures);
    const v = await app.form({ ko: '작업 좌표계', en: 'Fixtures', icon: 'camFixture', fields: FIXTURES.map((f) => ({ key: f, kind: 'bool', ko: f, en: f, value: now.includes(f) })) });
    if (!v) return null;
    const list = fixturesOf(FIXTURES.filter((f) => v[f]));
    app.transact('cam.fixture', () => doc.setProp(job, 'Fixtures', list));
    await app.recompute?.();
    return list;
  },
});

defineCommand('cam.opActiveToggle', {
  icon: 'camOpActiveToggle', ko: '가공 사용·끄기', en: 'Toggle operation active', tipKo: '고른 가공·드레스업을 끄거나 다시 켭니다. 꺼진 경로는 G-code와 시뮬레이션에서 빠집니다.', tipEn: 'Switches the selected operations and dressups off or back on; inactive ones are left out of the G-code and the simulation.',
  enabled: (app) => app.hasDoc() && selectedPaths(app).length > 0,
  run: async (app) => {
    const doc = app.doc(); const names = selectedPaths(app);
    app.transact('cam.opActiveToggle', () => { for (const n of names) doc.setProp(n, 'Active', doc.get(n).props.Active === false); });
    await app.recompute?.();
    return names.map((n) => doc.get(n).props.Active);
  },
});

defineCommand('cam.opCopy', {
  icon: 'camOpCopy', ko: '가공을 다른 작업으로 복사', en: 'Copy operations to another job', tipKo: '고른 가공(드레스업은 그 아래 경로와 함께)을 다른 작업에 복사합니다. 그 작업에 없는 공구 컨트롤러도 함께 복사합니다.', tipEn: 'Copies the selected operations (a dressup with the path under it) into another job, with the tool controllers it lacks.',
  enabled: (app) => app.hasDoc() && selectedPaths(app).length > 0 && app.doc().ofType('cam.job').length > 1,
  run: async (app) => {
    const doc = app.doc(); const names = selectedPaths(app);
    const from = jobOf(doc, doc.get(names[0]));
    const jobs = doc.ofType('cam.job').filter((j) => j.name !== from);
    const v = await app.form({ ko: '가공 복사', en: 'Copy operations', icon: 'camOpCopy', fields: [
      { key: 'job', kind: 'enum', ko: '복사할 작업', en: 'Into job', value: jobs[0].name, options: jobs.map((j) => ({ value: j.name, ko: j.label, en: j.label })) },
    ] });
    if (!v) return null;
    let made = [];
    app.transact('cam.opCopy', () => { made = copyPathsToJob(doc, names, v.job); });
    await app.recompute?.();
    app.select?.(made);
    app.notify?.('success', T(app, `${made.length}개를 복사했습니다.`, `Copied ${made.length}.`));
    return made;
  },
});

defineCommand('cam.setStartPoint', {
  icon: 'camSetStartPoint', ko: '시작점 정하기', en: 'Set start point', tipKo: '고른 가공이 시작할 점을 정합니다(꼭짓점을 함께 고르면 그 점). 경로는 같은 깊이에서 이 점에 가장 가까운 곳부터 깎습니다.', tipEn: 'Sets where the selected operations begin (a selected vertex gives the point); each path starts at its depth as near the point as it can.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => START_TYPES.includes(typeOfName(app, n))),
  run: async (app) => {
    const doc = app.doc(); const ops = sel(app).filter((n) => START_TYPES.includes(typeOfName(app, n)));
    let at = clone(doc.get(ops[0]).props.StartPoint) ?? [0, 0, 0];
    for (const s of app.selection?.() ?? []) {
      const m = /^Vertex(\d+)$/.exec(s.sub ?? '');
      const shape = m ? app.result?.(s.obj)?.shape : null;
      if (shape) { const p = vertexPoints(shape)[Number(m[1]) - 1]; if (p) { at = p.map((x) => round(x, 1e6)); break; } }
    }
    const v = await app.form({ ko: '시작점', en: 'Start point', icon: 'camSetStartPoint', fields: [
      { key: 'use', kind: 'bool', ko: '시작점 사용', en: 'Use the start point', value: true },
      { key: 'at', kind: 'vector', ko: '시작점 (X, Y, Z)', en: 'Start point (X, Y, Z)', value: at },
    ] });
    if (!v) return null;
    app.transact('cam.setStartPoint', () => { for (const n of ops) { doc.setProp(n, 'UseStartPoint', Boolean(v.use)); doc.setProp(n, 'StartPoint', v.at); } });
    await app.recompute?.();
    return v.at;
  },
});

const pickedEdges = (app) => (app.selection?.() ?? []).filter((s) => /^Edge\d+$/.test(s.sub ?? ''));
defineCommand('cam.selectLoop', {
  icon: 'camSelectLoop', ko: '모서리 고리 고르기', en: 'Select loop', tipKo: '모서리 하나나 둘을 고르면 그 모서리를 지나는 닫힌 고리(되도록 수평인 것)의 모서리를 모두 고릅니다.', tipEn: 'With one or two edges selected, selects every edge of the closed loop through them (a horizontal one when there is a choice).',
  enabled: (app) => app.hasDoc() && pickedEdges(app).length > 0 && new Set(pickedEdges(app).map((s) => s.obj)).size === 1,
  run: (app) => {
    const picks = pickedEdges(app); const obj = picks[0].obj;
    const shape = app.result?.(obj)?.shape;
    const loop = shape ? edgeLoopOf(shape, picks.map((s) => Number(s.sub.slice(4)) - 1)) : null;
    if (!loop) { app.notify?.('info', T(app, '고른 모서리를 지나는 닫힌 고리가 없습니다.', 'No closed loop runs through the selected edges.')); return null; }
    app.select?.(loop.map((i) => ({ obj, sub: `Edge${i + 1}` })));
    app.notify?.('info', T(app, `모서리 ${loop.length}개를 골랐습니다.`, `Selected ${loop.length} edges.`));
    return loop;
  },
});

defineCommand('cam.propertyBag', {
  icon: 'camPropertyBag', ko: '속성 모음', en: 'Property bag', tipKo: '작업·공구에서 수식으로 쓸 이름 붙은 값(이송·깊이 등)을 모아 두는 객체를 만듭니다. 예: 이송 속도 = PropertyBag.feed', tipEn: 'Makes an object of named values (feeds, depths …) for the job’s and tools’ expressions, for example Feed rate = PropertyBag.feed.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const doc = app.doc(); let name;
    app.transact('cam.propertyBag', () => { name = doc.addObject('app.varSet', { label: doc.uniqueLabel('PropertyBag'), props: { Variables: [] } }).name; });
    await app.recompute?.();
    app.select?.([name]);
    await typeOf('app.varSet')?.onOpen?.(doc.get(name), app);
    return name;
  },
});

defineCommand('cam.exportTemplate', {
  icon: 'camExportTemplate', ko: '작업 양식 내보내기', en: 'Export job template', tipKo: '작업의 설정·공구 컨트롤러·가공(모델 빼고)을 양식 파일로 저장합니다. 다른 모델에 «양식으로 작업 만들기»로 씁니다.', tipEn: 'Saves the job’s settings, tool controllers and operations (not the model) as a template file, for «Job from template» on another model.',
  enabled: hasJob,
  run: async (app) => {
    const doc = app.doc(); const job = currentJob(app);
    const text = `${JSON.stringify(jobTemplate(doc, job), null, 1)}\n`;
    return app.saveFile(`${safeLabel(doc.get(job).label)}.mycamjob`, text, 'application/json', 'mycamjob');
  },
});
defineCommand('cam.jobFromTemplate', {
  icon: 'camJobFromTemplate', ko: '양식으로 작업 만들기', en: 'Job from template', tipKo: '고른 모델로, 작업 양식 파일의 설정·공구·가공을 가진 새 작업을 만듭니다.', tipEn: 'Makes a new job of the selected model with the settings, tools and operations of a job template file.',
  enabled: (app) => app.hasDoc() && shapesOf(app).length > 0,
  run: async (app) => {
    const model = shapesOf(app)[0]; const doc = app.doc();
    const [f] = await app.openFilesWith({ accept: '.mycamjob,.json' });
    if (!f) return null;
    const tpl = parseJobTemplate(f.text());
    if (!tpl) { app.notify?.('error', T(app, '작업 양식 파일이 아닙니다.', 'This is not a job template file.')); return null; }
    let made;
    app.transact('cam.jobFromTemplate', () => { made = jobFromTemplate(doc, tpl, model); });
    await app.recompute?.();
    app.select?.([made.job]);
    return made.job;
  },
});

createCommand('cam.toolBitCreate', 'cam.toolBit', { icon: 'camToolBitCreate', ko: '공구 비트 만들기', en: 'Create toolbit', tipKo: '작업에 매이지 않은 공구 비트(모양·지름·날·길이)를 만듭니다. 파일로 저장해 여러 작업에서 씁니다.', tipEn: 'Makes a toolbit (shape, diameter, flutes, lengths) not tied to a job, to save as a file and use in any job.' });

const bitSource = (app) => sel(app).find((n) => ['cam.toolBit', 'cam.tool'].includes(typeOfName(app, n))) ?? null;
async function saveBit(app, asNew) {
  const doc = app.doc(); const name = bitSource(app); const o = doc.get(name);
  let file = o.props.BitFile;
  if (asNew || !file) {
    const v = await app.form({ ko: '공구 비트 저장', en: 'Save toolbit', icon: asNew ? 'camToolBitSaveAs' : 'camToolBitSave', fields: [{ key: 'file', kind: 'string', ko: '파일 이름', en: 'File name', value: file || `${safeLabel(o.label)}.mytoolbit` }] });
    if (!v?.file) return null;
    file = /\.mytoolbit$/i.test(v.file) ? v.file : `${v.file}.mytoolbit`;
  }
  const saved = await app.saveFile(file, toolBitText(toolBitOf(o.label, o.props)), 'application/json', 'mytoolbit');
  if (saved === false) return null;
  if (o.props.BitFile !== file) app.transact('cam.toolBitSave', () => doc.setProp(name, 'BitFile', file));
  return file;
}
defineCommand('cam.toolBitSave', {
  icon: 'camToolBitSave', ko: '공구 비트 저장', en: 'Save toolbit', tipKo: '고른 공구 비트(또는 공구 컨트롤러)를 그 비트 파일에 저장합니다. 파일이 없으면 이름을 묻습니다.', tipEn: 'Saves the selected toolbit (or tool controller) to its toolbit file; asks for a name when it has none.',
  enabled: (app) => app.hasDoc() && Boolean(bitSource(app)),
  run: (app) => saveBit(app, false),
});
defineCommand('cam.toolBitSaveAs', {
  icon: 'camToolBitSaveAs', ko: '공구 비트 다른 이름으로 저장', en: 'Save toolbit as', tipKo: '고른 공구 비트(또는 공구 컨트롤러)를 새 이름의 비트 파일로 저장합니다.', tipEn: 'Saves the selected toolbit (or tool controller) to a new toolbit file.',
  enabled: (app) => app.hasDoc() && Boolean(bitSource(app)),
  run: (app) => saveBit(app, true),
});
defineCommand('cam.toolBitLoad', {
  icon: 'camToolBitLoad', ko: '공구 비트 불러오기', en: 'Load toolbit', tipKo: '비트 파일을 열어 작업에 공구 컨트롤러로 넣습니다(작업이 없으면 공구 비트로).', tipEn: 'Opens toolbit files and adds them to the job as tool controllers (without a job, as toolbits).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const doc = app.doc(); const job = currentJob(app);
    const files = await app.openFilesWith({ accept: '.mytoolbit,.json', multiple: true });
    const bits = (files ?? []).map((f) => ({ f, bit: parseToolBit(f.text()) }));
    const bad = bits.filter((x) => !x.bit).map((x) => x.f.name);
    if (bad.length) app.notify?.('error', T(app, `공구 비트 파일이 아닙니다: ${bad.join(', ')}`, `Not toolbit files: ${bad.join(', ')}`));
    const good = bits.filter((x) => x.bit);
    if (!good.length) return null;
    const made = [];
    app.transact('cam.toolBitLoad', () => { for (const { f, bit } of good) made.push(addToolBit(doc, bit, job, f.name)); });
    await app.recompute?.();
    app.select?.(made);
    return made;
  },
});

const LIB_ACTIONS = {
  addToJob: { ko: '라이브러리의 공구를 작업에 넣기', en: 'Add a tool to the job' },
  addSelected: { ko: '고른 공구를 라이브러리에 넣기', en: 'Add the selected tools to the library' },
  remove: { ko: '라이브러리에서 공구 지우기', en: 'Remove a tool from the library' },
  import: { ko: '파일에서 라이브러리 가져오기', en: 'Import libraries from a file' },
  export: { ko: '라이브러리를 파일로 내보내기', en: 'Export the library to a file' },
  deleteLibrary: { ko: '라이브러리 지우기', en: 'Delete the library' },
};
defineCommand('cam.toolBitLibrary', {
  icon: 'camToolBitLibrary', ko: '공구 비트 라이브러리', en: 'Toolbit library', tipKo: '사용자 공구 라이브러리를 엽니다: 공구를 작업에 넣고, 고른 공구를 넣거나 지우고, 라이브러리를 만들고 파일로 주고받습니다(설정에 저장).', tipEn: 'Opens your tool libraries: add tools to the job, add or remove tools, make libraries and import or export them as files (kept in the settings).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const doc = app.doc();
    let libs = librariesOf(app);
    const v = await app.form({ ko: '공구 비트 라이브러리', en: 'Toolbit library', icon: 'camToolBitLibrary', fields: [
      { key: 'lib', kind: 'enum', ko: '라이브러리', en: 'Library', value: libs[0].name, options: [...libs.map((l) => ({ value: l.name, ko: `${l.name} (${l.bits.length})`, en: `${l.name} (${l.bits.length})` })), { value: '', ko: '새 라이브러리…', en: 'New library…' }] },
      { key: 'newName', kind: 'string', ko: '새 라이브러리 이름', en: 'New library name', value: '' },
      { key: 'action', kind: 'enum', ko: '할 일', en: 'Action', value: 'addToJob', options: Object.entries(LIB_ACTIONS).map(([value, l]) => ({ value, ...l })) },
    ] });
    if (!v) return null;
    let libName = v.lib;
    if (!libName) {
      libName = String(v.newName ?? '').trim();
      if (!libName) { app.notify?.('error', T(app, '새 라이브러리 이름을 쓰세요.', 'Type a name for the new library.')); return null; }
      if (!libs.some((l) => l.name === libName)) libs = [...libs, { name: libName, bits: [] }];
    }
    const lib = libs.find((l) => l.name === libName);
    const store = (next) => { app.updateSettings?.({ camToolLibraries: next }); return next; };
    const pickBit = async (title) => {
      if (!lib.bits.length) { app.notify?.('info', T(app, '라이브러리가 비어 있습니다.', 'The library is empty.')); return null; }
      const w = await app.form({ ko: title[0], en: title[1], icon: 'camToolBitLibrary', fields: [{ key: 'bit', kind: 'enum', ko: '공구', en: 'Tool', value: lib.bits[0].name, options: lib.bits.map((b) => b.name) }] });
      return w ? lib.bits.find((b) => b.name === w.bit) ?? null : null;
    };
    switch (v.action) {
      case 'addToJob': {
        const bit = await pickBit(['작업에 넣기', 'Add to the job']);
        if (!bit) return null;
        let made; app.transact('cam.toolBitLibrary', () => { made = addToolBit(doc, bit, currentJob(app)); });
        store(libs); await app.recompute?.(); app.select?.([made]);
        return made;
      }
      case 'addSelected': {
        const add = sel(app).filter((n) => ['cam.toolBit', 'cam.tool'].includes(typeOfName(app, n))).map((n) => toolBitOf(doc.get(n).label, doc.get(n).props));
        if (!add.length) { app.notify?.('info', T(app, '공구 비트나 공구 컨트롤러를 고르세요.', 'Select toolbits or tool controllers.')); return null; }
        return store(libs.map((l) => (l.name === libName ? { name: l.name, bits: [...l.bits.filter((b) => !add.some((a) => a.name === b.name)), ...add] } : l)));
      }
      case 'remove': {
        const bit = await pickBit(['공구 지우기', 'Remove a tool']);
        if (!bit) return null;
        return store(libs.map((l) => (l.name === libName ? { name: l.name, bits: l.bits.filter((b) => b !== bit) } : l)));
      }
      case 'import': {
        const [f] = await app.openFilesWith({ accept: '.mytoollib,.json' });
        if (!f) return null;
        const got = parseLibraries(f.text());
        if (!got) { app.notify?.('error', T(app, '공구 라이브러리 파일이 아닙니다.', 'This is not a tool library file.')); return null; }
        return store(mergeLibraries(libs, got));
      }
      case 'export': return app.saveFile(`${safeLabel(libName)}.mytoollib`, librariesText([lib]), 'application/json', 'mytoollib');
      case 'deleteLibrary': { const next = libs.filter((l) => l.name !== libName); return store(next.length ? next : [standardLibrary()]); }
      default: return null;
    }
  },
});

// ───────────────────────── workbench: grown drop-downs and menus (no new buttons on the toolbar row)

export const CAM_GAP_COMMANDS = {
  ops: ['cam.area', 'cam.areaWorkplane', 'cam.shape', 'cam.shapeTC'],
  dressups: ['cam.dressDragKnife', 'cam.dressBoundarySolid'],
  paths: ['cam.opActiveToggle', 'cam.opCopy', 'cam.setStartPoint', 'cam.selectLoop'],
  job: ['cam.fixture', 'cam.propertyBag', 'cam.exportTemplate', 'cam.jobFromTemplate'],
  bits: ['cam.toolBitCreate', 'cam.toolBitLibrary', 'cam.toolBitLoad', 'cam.toolBitSave', 'cam.toolBitSaveAs'],
};
{
  const wb = extendWorkbench('cam', {});
  const flyouts = wb.toolbars.flatMap((t) => t.items).filter((it) => it && typeof it === 'object' && it.flyout);
  const grow = (has, ids) => { const f = flyouts.find((x) => x.flyout.includes(has)); if (f) for (const id of ids) if (!f.flyout.includes(id)) f.flyout.push(id); };
  grow('cam.pocket3d', CAM_GAP_COMMANDS.ops);
  grow('cam.dressBoundary', [...CAM_GAP_COMMANDS.dressups, ...CAM_GAP_COMMANDS.paths]);
  grow('cam.setupSheet', [...CAM_GAP_COMMANDS.job, ...CAM_GAP_COMMANDS.bits]);
  const menu = wb.menus.find((m) => m.id === 'cam');
  const sub = (en) => menu?.items.find((i) => i?.sub?.en === en)?.sub;
  for (const id of CAM_GAP_COMMANDS.ops) if (!sub('More operations')?.items.includes(id)) sub('More operations')?.items.push(id);
  for (const id of CAM_GAP_COMMANDS.dressups) if (!sub('More dressups')?.items.includes(id)) sub('More dressups')?.items.push(id);
  if (menu && !wb.camGapsMenu) {
    wb.camGapsMenu = true;
    menu.items.push('-',
      { sub: { ko: '경로 관리', en: 'Toolpath tools', icon: 'camOpCopy', items: CAM_GAP_COMMANDS.paths } },
      { sub: { ko: '작업 설정', en: 'Job setup', icon: 'camFixture', items: CAM_GAP_COMMANDS.job } },
      { sub: { ko: '공구 비트', en: 'Toolbits', icon: 'camToolBitLibrary', items: CAM_GAP_COMMANDS.bits } });
  }
}
void COMMANDS; void subElement;

export const CAM_GAPS_LOADED = true;
