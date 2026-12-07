// Assembly workbench: assemblies (a group of part instances with a ground), part instances (a link to another
// object of the document, or a shape read from a .myocad / STEP / BREP file, with a placement of its own),
// joints between faces, edges and vertices of two parts (fixed, revolute, cylindrical, slider, ball, planar,
// distance, parallel, perpendicular, angle), a solver that moves the free parts until the joints hold, exploded
// views, a bill of materials (report and CSV), interference checks and a driven revolute animation.
import { defineType, P } from '../core/types.js';
import { codeError, CadDocument } from '../core/document.js';
import { placeShape, vlen } from '../core/placement.js';
import { brepText, shapeFromBrepText } from '../core/geom.js';
import { defineCommand, defineWorkbench } from './registry.js';
import { JOINT_TYPES, solveAssembly, poseOf, localFeature, jointResiduals, limitsOf, clampJointValue } from './assembly-solver.js';
import { featureOf, interferences } from './assembly-geom.js';

export { JOINT_TYPES, solveAssembly } from './assembly-solver.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const isPart = (doc, n) => doc.get(n)?.type === 'asm.part';

// ───────────────────────── types

defineType('asm.assembly', {
  wb: 'assembly', icon: 'asmAssembly', ko: '어셈블리', en: 'Assembly', base: 'Assembly', kind: 'group', group: true, placement: false,
  props: [
    P('Group', 'linkList', [], L('구성 요소', 'Members', 'Assembly')),
    P('Ground', 'link', null, L('고정 부품(접지)', 'Ground part', 'Assembly', { tip: { ko: '움직이지 않는 기준 부품. 비어 있으면 첫 부품이 기준입니다.', en: 'The part that stays put. Empty: the first part.' } })),
  ],
  children: (o) => o.props.Group,
  build: (o, ctx) => {
    const parts = o.props.Group.filter((n) => ctx.doc.get(n)?.type === 'asm.part');
    const joints = o.props.Group.filter((n) => ctx.doc.get(n)?.type === 'asm.joint');
    return { info: { parts: parts.length, joints: joints.length } };
  },
});

defineType('asm.part', {
  wb: 'assembly', icon: 'asmPart', ko: '부품 인스턴스', en: 'Part instance', base: 'Part',
  props: [
    P('Source', 'link', null, L('원본 객체', 'Source object', 'Part')),
    P('File', 'string', '', L('외부 파일', 'External file', 'Part', { readOnly: true })),
    P('Brep', 'data', '', L('BREP', 'BREP', 'Part', { hidden: true })),
    P('Fixed', 'bool', false, L('고정', 'Fixed', 'Part', { tip: { ko: '풀이가 이 부품을 움직이지 않습니다.', en: 'The solver does not move this part.' } })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => ({ shape: placeShape(sourceShape(o, ctx), o.props.Placement) }),
});

/** The shape an instance shows (before its own placement): the linked object, a sub-assembly or the stored file. */
function sourceShape(o, ctx) {
  const src = o.props.Source ? ctx.doc.get(o.props.Source) : null;
  if (src?.type === 'asm.assembly') {
    const shapes = src.props.Group.filter((n) => ctx.doc.get(n)?.type === 'asm.part').map((n) => ctx.shape(n));
    if (!shapes.length) throw codeError('noShape', src.name);
    return shapes.length === 1 ? shapes[0] : ctx.R.makeCompound(shapes);
  }
  if (src) return ctx.shape(src.name);
  if (o.props.Brep) return shapeFromBrepText(ctx.R, o.props.Brep);
  throw codeError('noShape', o.name);
}

defineType('asm.joint', {
  wb: 'assembly', icon: 'asmJoint', ko: '조인트', en: 'Joint', base: 'Joint', kind: 'annotation', placement: false,
  props: [
    P('JointType', 'enum', 'fixed', L('종류', 'Type', 'Joint', { options: JOINT_TYPES })),
    P('Ref1', 'linkSub', null, L('요소 1', 'Reference 1', 'Joint')),
    P('Ref2', 'linkSub', null, L('요소 2', 'Reference 2', 'Joint')),
    P('Offset', 'length', 0, L('간격·거리', 'Offset / distance', 'Joint')),
    P('Angle', 'angle', 0, L('각도', 'Angle', 'Joint')),
    P('Drive', 'bool', false, L('각도로 구동(회전)', 'Drive by angle (revolute)', 'Joint')),
    P('Enabled', 'bool', true, L('사용', 'Enabled', 'Joint')),
  ],
  view: { LineColor: '#e8a33d' },
  build: (o, ctx) => {
    const { Ref1, Ref2 } = o.props;
    if (!Ref1?.obj || !Ref2?.obj) throw codeError('missingInput');
    const A = featureOf(ctx.R, ctx.result(Ref1.obj).shape, Ref1.subs?.[0]);
    const B = featureOf(ctx.R, ctx.result(Ref2.obj).shape, Ref2.subs?.[0]);
    const r = jointResiduals(o.props.JointType, A, B, { offset: o.props.Offset, angle: o.props.Angle, drive: o.props.Drive, limits: limitsOf(o.props) });
    const residual = Math.sqrt(r.reduce((s, v) => s + v * v, 0));
    const size = Math.max(4, (A.radius ?? 0) * 1.6, (B.radius ?? 0) * 1.6);
    const axisLine = (F) => ({ points: [F.point.map((v, i) => v - F.dir[i] * size), F.point.map((v, i) => v + F.dir[i] * size)], color: '#e8a33d', width: 3 });
    const xLine = (F) => ({ points: [F.point, F.point.map((v, i) => v + F.xdir[i] * size * 0.6)], color: '#d6455d', width: 2 });
    const lines = [axisLine(A), xLine(A), axisLine(B), xLine(B)];
    if (vlen(A.point.map((v, i) => v - B.point[i])) > 1e-6) lines.push({ points: [A.point, B.point], color: residual > 1e-5 ? '#d6455d' : '#3fae5c', width: 1, construction: true });
    return { lines, value: residual, residual, features: { a: A, b: B } };
  },
});

defineType('asm.explodedView', {
  wb: 'assembly', icon: 'asmExplode', ko: '분해도', en: 'Exploded view', base: 'Exploded', placement: false,
  props: [
    P('Assembly', 'link', null, L('어셈블리', 'Assembly', 'Exploded view')),
    P('Factor', 'percent', 100, L('분해 정도', 'Explode factor', 'Exploded view', { min: 0, max: 100 })),
    P('Steps', 'data', [], L('단계', 'Steps', 'Exploded view', { hidden: true })),
    P('Trails', 'bool', true, L('이동 경로 선', 'Trail lines', 'Exploded view')),
  ],
  build: (o, ctx) => {
    const asm = ctx.doc.get(o.props.Assembly);
    if (!asm) throw codeError('missingInput');
    const parts = asm.props.Group.filter((n) => ctx.doc.get(n)?.type === 'asm.part' && ctx.has(n));
    if (!parts.length) throw codeError('noShape');
    const k = (Number(o.props.Factor) || 0) / 100;
    const moved = []; const lines = [];
    for (const n of parts) {
      let s = ctx.shape(n);
      const before = centreOf(s);
      for (const step of o.props.Steps ?? []) if ((step.parts ?? []).includes(n)) s = applyStep(s, step, k);
      const after = centreOf(s);
      if (o.props.Trails && vlen(after.map((v, i) => v - before[i])) > 1e-6) lines.push({ points: [before, after], color: '#6b8fd6', width: 1, construction: true });
      moved.push(s);
    }
    return { shape: moved.length === 1 ? moved[0] : ctx.R.makeCompound(moved), lines };
  },
});

/** One explode step on a shape: a turn about an axis through `center`, then a move (both scaled by k). */
export function applyStep(shape, step, k = 1) {
  let s = shape;
  const angle = (Number(step.angle) || 0) * k;
  if (Math.abs(angle) > 1e-9) s = s.rotate(angle, step.center ?? [0, 0, 0], step.axis ?? [0, 0, 1]);
  const mv = (step.move ?? [0, 0, 0]).map((v) => (Number(v) || 0) * k);
  if (vlen(mv) > 1e-12) s = s.translate(mv);
  return s;
}

function centreOf(shape) {
  try { const [lo, hi] = shape.boundingBox.bounds; return [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2); } catch { return [0, 0, 0]; }
}

defineType('asm.interference', {
  wb: 'assembly', icon: 'asmInterference', ko: '간섭 검사', en: 'Interference', base: 'Interference', placement: false,
  props: [
    P('Parts', 'linkList', [], L('부품', 'Parts', 'Interference')),
    P('MinVolume', 'float', 1e-6, L('최소 부피 (mm³)', 'Minimum volume (mm³)', 'Interference', { min: 0 })),
  ],
  view: { ShapeColor: '#e03a3a', Transparency: 0 },
  build: (o, ctx) => {
    const items = o.props.Parts.filter((n) => ctx.has(n) && ctx.result(n).shape).map((n) => ({ name: n, shape: ctx.shape(n) }));
    const found = interferences(ctx.R, items, { minVolume: o.props.MinVolume });
    const pairs = found.map((f) => ({ a: f.a, b: f.b, volume: f.volume }));
    if (!found.length) return { pairs, value: 0 };
    const shapes = found.map((f) => f.shape);
    return { shape: shapes.length === 1 ? shapes[0] : ctx.R.makeCompound(shapes), pairs, value: pairs.reduce((s, p) => s + p.volume, 0) };
  },
});

// ───────────────────────── document operations (used by the commands and the tests)

/** The assemblies of a document. */
export const assembliesOf = (doc) => doc.ofType('asm.assembly');

/** The assembly an object belongs to (or the object itself when it is one). */
export function assemblyOf(doc, name) {
  const o = doc.get(name);
  if (!o) return null;
  if (o.type === 'asm.assembly') return o;
  return assembliesOf(doc).find((a) => a.props.Group.includes(name)) ?? null;
}

/** The parts and joints of an assembly as the solver takes them (features in each part's own frame). */
export function solverInput(doc, R, asmName) {
  const asm = doc.get(asmName);
  if (!asm) throw codeError('missingInput', asmName);
  const partNames = asm.props.Group.filter((n) => isPart(doc, n));
  const ground = asm.props.Ground && partNames.includes(asm.props.Ground) ? asm.props.Ground : (partNames.find((n) => doc.get(n).props.Fixed) ? null : partNames[0]);
  const parts = partNames.map((n) => ({ name: n, placement: doc.get(n).props.Placement, fixed: n === ground || Boolean(doc.get(n).props.Fixed) }));
  const joints = [];
  const problems = [];
  for (const jn of asm.props.Group.filter((n) => doc.get(n)?.type === 'asm.joint')) {
    const j = doc.get(jn);
    const { Ref1, Ref2 } = j.props;
    if (!j.props.Enabled) continue;
    if (!Ref1?.obj || !Ref2?.obj || !isPart(doc, Ref1.obj) || !isPart(doc, Ref2.obj)) { problems.push(jn); continue; }
    const end = (ref) => {
      const r = doc.results.get(ref.obj);
      if (!r?.shape) throw codeError('noShape', ref.obj);
      const pose = poseOf(doc.get(ref.obj).props.Placement);
      return { part: ref.obj, feature: localFeature(featureOf(R, r.shape, ref.subs?.[0]), pose) };
    };
    try { joints.push({ name: jn, type: j.props.JointType, a: end(Ref1), b: end(Ref2), offset: j.props.Offset, angle: j.props.Angle, drive: j.props.Drive, limits: limitsOf(j.props) }); } catch { problems.push(jn); }
  }
  return { parts, joints, problems, ground };
}

/**
 * Solves an assembly of a built document: the free parts get new placements (one undo step). Returns the
 * solver's report plus the joints it could not read. The caller recomputes.
 */
export function solveDocument(doc, R, asmName, options = {}) {
  const { parts, joints, problems, ground } = solverInput(doc, R, asmName);
  const out = solveAssembly(parts, joints, options);
  if (out.moved.length) doc.transact('asm.solve', () => { for (const n of out.moved) doc.setProp(n, 'Placement', out.placements[n]); });
  return { ...out, problems, ground, joints: joints.length };
}

/** Adds part instances of `sources` to an assembly (made when missing); each copy of a source is set beside the last. */
export function insertParts(doc, sources, { assembly = null } = {}) {
  let asm = assembly ? doc.get(assembly) : null;
  const made = [];
  doc.transact('asm.insertPart', () => {
    if (!asm) asm = doc.addObject('asm.assembly');
    for (const src of sources) {
      const srcObj = doc.get(src);
      if (!srcObj) continue;
      const real = srcObj.type === 'asm.part' && srcObj.props.Source ? srcObj.props.Source : src;
      const brep = srcObj.type === 'asm.part' && !srcObj.props.Source ? srcObj.props.Brep : '';
      const copies = doc.ofType('asm.part').filter((p) => (real && p.props.Source === real && !brep) || (brep && p.props.Brep === brep)).length;
      const size = sizeOf(doc, src);
      const obj = doc.addObject('asm.part', {
        label: doc.uniqueLabel(srcObj.type === 'asm.part' ? srcObj.label : srcObj.label),
        props: { Source: brep ? null : real, Brep: brep, File: srcObj.type === 'asm.part' ? srcObj.props.File : '', Placement: { base: [copies * size * 1.2, 0, 0], axis: [0, 0, 1], angle: 0 } },
      });
      if (!brep) doc.setView(real, 'Visibility', false);
      made.push(obj.name);
    }
    doc.setProp(asm.name, 'Group', [...asm.props.Group, ...made]);
  });
  return { assembly: asm.name, parts: made };
}

function sizeOf(doc, name) {
  try { const b = doc.shapeInfo(name).BoundBox; return Math.max(b.XLength, b.YLength, b.ZLength, 1); } catch { return 10; }
}

/** Adds a part instance holding a shape read from a file (BREP text kept in the document). */
export function insertShape(doc, R, shape, { label = 'Part', file = '', assembly = null } = {}) {
  let asm = assembly ? doc.get(assembly) : null;
  let name;
  doc.transact('asm.insertFile', () => {
    if (!asm) asm = doc.addObject('asm.assembly');
    name = doc.addObject('asm.part', { label: doc.uniqueLabel(label), props: { Brep: brepText(R, shape), File: file } }).name;
    doc.setProp(asm.name, 'Group', [...asm.props.Group, name]);
  });
  return name;
}

/** Reads a part file into one shape: .myocad (its visible shapes), STEP, BREP. */
export async function readPartFile(R, fileName, bytes) {
  const ext = String(fileName).toLowerCase().split('.').pop();
  const text = () => new TextDecoder().decode(bytes);
  if (ext === 'step' || ext === 'stp') { const s = await R.importSTEP(new Blob([bytes])); if (!s) throw codeError('format.empty'); return s; }
  if (ext === 'brep' || ext === 'brp') return shapeFromBrepText(R, text());
  if (ext === 'myocad') {
    const sub = CadDocument.fromJSON(JSON.parse(text()), { language: 'en' });
    sub.kernel = () => R;
    await sub.recompute();
    const shapes = sub.list().filter((o) => o.view.Visibility !== false && sub.results.get(o.name)?.shape).map((o) => sub.results.get(o.name).shape.clone());
    if (!shapes.length) throw codeError('noShape', fileName);
    return shapes.length === 1 ? shapes[0] : R.makeCompound(shapes);
  }
  throw codeError('format.unknown', ext);
}

/** Adds a joint between two picks ({ obj, sub }) to the assembly of the first part. */
export function addJoint(doc, type, pick1, pick2, { offset = 0, angle = 0, drive = false } = {}) {
  const asm = assemblyOf(doc, pick1.obj) ?? assemblyOf(doc, pick2.obj);
  let name;
  doc.transact('asm.joint', () => {
    const o = doc.addObject('asm.joint', {
      label: doc.uniqueLabel(`${type[0].toUpperCase()}${type.slice(1)}`),
      props: { JointType: type, Ref1: { obj: pick1.obj, subs: pick1.sub ? [pick1.sub] : [] }, Ref2: { obj: pick2.obj, subs: pick2.sub ? [pick2.sub] : [] }, Offset: offset, Angle: angle, Drive: drive },
    });
    name = o.name;
    if (asm) doc.setProp(asm.name, 'Group', [...asm.props.Group, name]);
  });
  return name;
}

/** Explode steps that move every part away from the assembly's centre (a starting exploded view). */
export function autoExplodeSteps(doc, asmName, distance = null) {
  const asm = doc.get(asmName);
  const parts = asm.props.Group.filter((n) => isPart(doc, n) && doc.results.get(n)?.shape);
  if (!parts.length) return [];
  const centres = parts.map((n) => centreOf(doc.results.get(n).shape));
  const mid = [0, 1, 2].map((i) => centres.reduce((s, c) => s + c[i], 0) / centres.length);
  const size = Math.max(...parts.map((n) => sizeOf(doc, n)));
  const dist = distance ?? size * 1.2;
  const steps = [];
  parts.forEach((n, i) => {
    let d = centres[i].map((v, k) => v - mid[k]);
    const l = vlen(d);
    if (l < 1e-6) { if (i === 0) return; d = [0, 0, 1]; } else d = d.map((v) => v / l);
    steps.push({ parts: [n], move: d.map((v) => v * dist), axis: [0, 0, 1], angle: 0, center: centres[i] });
  });
  return steps;
}

/** Bill of materials of an assembly: [{ item, name, source, kind, quantity, volume }] (same source = one row). */
export function bomRows(doc, asmName, { R = null } = {}) {
  const asm = doc.get(asmName);
  const rows = new Map();
  for (const n of asm.props.Group.filter((x) => isPart(doc, x))) {
    const p = doc.get(n);
    const src = p.props.Source ? doc.get(p.props.Source) : null;
    const key = src ? `link:${src.name}` : `file:${p.props.File || p.label}`;
    let volume = 0;
    try { volume = doc.shapeInfo(n).Volume ?? 0; } catch { volume = 0; }
    if (!volume && R && doc.results.get(n)?.shape) { try { volume = Math.abs(R.measureVolume(doc.results.get(n).shape)); } catch { volume = 0; } }
    const row = rows.get(key) ?? { name: src ? src.label : (p.props.File ? p.props.File.split(/[\\/]/).pop() : p.label), source: src ? src.name : p.props.File, kind: src ? (src.type === 'asm.assembly' ? 'assembly' : src.type) : 'file', quantity: 0, volume, instances: [] };
    row.quantity++;
    row.instances.push(p.label);
    rows.set(key, row);
  }
  return [...rows.values()].map((r, i) => ({ item: i + 1, ...r }));
}

/** CSV text of BOM rows (header in the language). */
export function bomCsv(rows, language = 'en') {
  const head = language === 'ko' ? ['번호', '이름', '원본', '종류', '수량', '부피 (mm³)', '인스턴스'] : ['Item', 'Name', 'Source', 'Kind', 'Quantity', 'Volume (mm³)', 'Instances'];
  const cell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [head.map(cell).join(',')];
  for (const r of rows) lines.push([r.item, r.name, r.source, r.kind, r.quantity, Number(r.volume.toFixed(4)), r.instances.join('; ')].map(cell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

// ───────────────────────── commands

const tr = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects();
const errorText = (error) => error?.detail || error?.message || String(error);

/** The assembly the command works on: the selected one, the one holding the selection, else the first. */
function activeAssembly(app) {
  const doc = app.doc();
  if (!doc) return null;
  for (const n of sel(app)) { const a = assemblyOf(doc, n); if (a) return a.name; }
  for (const n of sel(app)) { const e = doc.get(n); if (e?.type === 'asm.explodedView' && e.props.Assembly) return e.props.Assembly; }
  // The assembly made active (Activate assembly), then the first.
  if (doc.get(doc.meta?.activeAssembly ?? '')?.type === 'asm.assembly') return doc.meta.activeAssembly;
  return assembliesOf(doc)[0]?.name ?? null;
}

async function solveAndReport(app, asmName, { quiet = false } = {}) {
  const doc = app.doc();
  await app.recompute?.();
  const R = app.R();
  const out = solveDocument(doc, R, asmName);
  await app.recompute?.();
  const label = doc.get(asmName)?.label ?? asmName;
  const line = out.ok
    ? tr(app, `${label}: 조인트 ${out.joints}개를 풀었습니다 (반복 ${out.iterations}, 남은 자유도 ${out.dof}).`, `${label}: solved ${out.joints} joints (${out.iterations} iterations, ${out.dof} degrees of freedom left).`)
    : tr(app, `${label}: 조인트를 모두 만족하지 못했습니다 (잔차 ${out.residual.toExponential(2)}).`, `${label}: the joints cannot all hold (residual ${out.residual.toExponential(2)}).`);
  app.report?.(line, out.ok ? 'log' : 'warning');
  if (out.problems.length) app.report?.(tr(app, `읽지 못한 조인트: ${out.problems.join(', ')}`, `Joints not read: ${out.problems.join(', ')}`), 'warning');
  if (!quiet) app.notify?.(out.ok ? 'success' : 'warning', line);
  return out;
}

defineCommand('asm.new', {
  icon: 'asmAssembly', ko: '새 어셈블리', en: 'New assembly', tipKo: '부품 인스턴스와 조인트를 담는 어셈블리를 만듭니다.', tipEn: 'Makes an assembly that holds part instances and joints.',
  enabled: (app) => app.hasDoc(),
  run: (app) => app.create('asm.assembly', { props: { Group: sel(app).filter((n) => isPart(app.doc(), n)) }, task: false }),
});

defineCommand('asm.insertPart', {
  icon: 'asmInsertPart', ko: '부품 넣기', en: 'Insert part', tipKo: '선택한 객체를 링크하는 부품 인스턴스를 어셈블리에 넣습니다.', tipEn: 'Inserts part instances that link the selected objects into the assembly.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => app.hasShape(n) && !String(app.doc().get(n)?.type).startsWith('asm.') || isPart(app.doc(), n)),
  run: async (app) => {
    const doc = app.doc();
    const sources = sel(app).filter((n) => (app.hasShape(n) && !String(doc.get(n)?.type).startsWith('asm.')) || isPart(doc, n));
    const out = insertParts(doc, sources, { assembly: activeAssembly(app) });
    await app.recompute?.();
    app.select?.(out.parts);
    return out;
  },
});

defineCommand('asm.insertFile', {
  icon: 'asmInsertFile', ko: '외부 파일 부품 넣기…', en: 'Insert part from file…', tipKo: '.myocad, STEP, BREP 파일의 모양을 부품 인스턴스로 넣습니다.', tipEn: 'Inserts the shape of a .myocad, STEP or BREP file as a part instance.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: '.myocad,.step,.stp,.brep,.brp', multiple: true });
    if (!files?.length) return null;
    const doc = app.doc(); const R = app.R();
    const made = [];
    let asm = activeAssembly(app);
    for (const f of files) {
      try {
        const shape = await readPartFile(R, f.name, f.bytes);
        const n = insertShape(doc, R, shape, { label: f.name.replace(/\.[^.]+$/, ''), file: f.path ?? f.name, assembly: asm });
        asm = assemblyOf(doc, n)?.name ?? asm;
        made.push(n);
      } catch (error) { app.notify?.('error', tr(app, `${f.name}: 읽을 수 없습니다 (${errorText(error)})`, `${f.name}: cannot read it (${errorText(error)})`)); }
    }
    await app.recompute?.();
    if (made.length) app.select?.(made);
    return made;
  },
});

/** The two picks of a joint: elements of two different part instances. */
function jointPicks(app) {
  const doc = app.doc();
  const picks = (app.selection?.() ?? []).filter((s) => isPart(doc, s.obj));
  const first = picks[0];
  const second = picks.find((s) => s.obj !== first?.obj);
  return first && second ? [first, second] : null;
}

const JOINT_COMMANDS = [
  ['fixed', 'asmJointFixed', '고정 조인트', 'Fixed joint', '두 요소의 위치와 방향을 완전히 맞춥니다.', 'Locks the two elements together (position and orientation).'],
  ['revolute', 'asmJointRevolute', '회전 조인트', 'Revolute joint', '두 축을 맞추고 축 방향 위치를 고정합니다. 축 둘레 회전만 남습니다(핀과 구멍).', 'Aligns two axes and fixes the axial position: only the turn about the axis is left (pin in hole).'],
  ['cylindrical', 'asmJointCylindrical', '원통 조인트', 'Cylindrical joint', '두 축을 맞춥니다. 축을 따라 미끄러짐과 회전이 남습니다.', 'Aligns two axes: sliding along and turning about the axis are left.'],
  ['slider', 'asmJointSlider', '슬라이더 조인트', 'Slider joint', '두 축(직선 모서리)을 맞추고 회전을 막습니다. 축을 따라 미끄러짐만 남습니다.', 'Aligns two axes (straight edges) and stops the turn: only sliding along the axis is left.'],
  ['ball', 'asmJointBall', '볼 조인트', 'Ball joint', '두 점(구의 중심, 꼭짓점)을 맞춥니다. 모든 회전이 남습니다.', 'Makes two points meet (sphere centres, vertices): every turn is left.'],
  ['planar', 'asmJointPlanar', '평면 조인트', 'Planar joint', '두 평면을 맞닿게 합니다(간격 지정 가능).', 'Puts two planes against each other (with an optional offset).'],
  ['distance', 'asmJointDistance', '거리 조인트', 'Distance joint', '두 요소 사이를 지정한 거리로 둡니다.', 'Keeps the two elements a given distance apart.'],
  ['parallel', 'asmJointParallel', '평행 조인트', 'Parallel joint', '두 방향을 평행하게 맞춥니다.', 'Makes two directions parallel.'],
  ['perpendicular', 'asmJointPerpendicular', '수직 조인트', 'Perpendicular joint', '두 방향을 수직으로 맞춥니다.', 'Makes two directions perpendicular.'],
  ['angle', 'asmJointAngle', '각도 조인트', 'Angle joint', '두 방향 사이를 지정한 각도로 둡니다.', 'Keeps a given angle between two directions.'],
];

for (const [type, icon, ko, en, tipKo, tipEn] of JOINT_COMMANDS) {
  defineCommand(`asm.joint.${type}`, {
    icon, ko, en, tipKo: `${tipKo} 서로 다른 두 부품 인스턴스의 면·모서리·꼭짓점을 고르세요.`, tipEn: `${tipEn} Pick a face, edge or vertex on two different part instances.`,
    enabled: (app) => app.hasDoc() && Boolean(jointPicks(app)),
    run: async (app) => {
      const picks = jointPicks(app);
      if (!picks) { app.notify?.('info', tr(app, '서로 다른 두 부품의 요소를 고르세요.', 'Pick elements of two different parts.')); return null; }
      let values = { offset: 0, angle: 0 };
      if (['distance', 'planar', 'angle'].includes(type)) {
        const fields = type === 'angle' ? [{ key: 'angle', ko: '각도', en: 'Angle', kind: 'angle', value: 90 }] : [{ key: 'offset', ko: type === 'distance' ? '거리' : '간격', en: type === 'distance' ? 'Distance' : 'Offset', kind: 'length', value: type === 'distance' ? 10 : 0 }];
        const v = await app.form({ ko, en, icon, fields });
        if (!v) return null;
        values = { ...values, ...v };
      }
      const doc = app.doc();
      const name = addJoint(doc, type, picks[0], picks[1], values);
      const asm = assemblyOf(doc, name);
      if (asm) await solveAndReport(app, asm.name, { quiet: true });
      else await app.recompute?.();
      app.select?.([name]);
      return name;
    },
  });
}

defineCommand('asm.solve', {
  icon: 'asmSolve', ko: '조인트 풀기', en: 'Solve assembly', tipKo: '조인트를 만족하도록 고정되지 않은 부품을 옮깁니다.', tipEn: 'Moves the free parts until every joint holds.',
  enabled: (app) => app.hasDoc() && Boolean(activeAssembly(app)),
  run: async (app) => {
    const names = sel(app).some((n) => app.doc().get(n)?.type === 'asm.assembly') ? sel(app).filter((n) => app.doc().get(n)?.type === 'asm.assembly') : [activeAssembly(app)];
    const out = [];
    for (const n of names) out.push(await solveAndReport(app, n));
    return out;
  },
});

defineCommand('asm.ground', {
  icon: 'asmGround', ko: '접지(고정) 부품', en: 'Ground part', tipKo: '선택한 부품을 어셈블리의 고정 기준으로 정합니다(다시 누르면 풉니다).', tipEn: 'Makes the selected part the assembly ground (again: releases it).',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => isPart(app.doc(), n)),
  checked: (app) => { const doc = app.doc?.(); const n = app.hasDoc() ? sel(app).find((x) => isPart(doc, x)) : null; return Boolean(n && assemblyOf(doc, n)?.props.Ground === n); },
  run: (app) => {
    const doc = app.doc();
    const n = sel(app).find((x) => isPart(doc, x));
    const asm = assemblyOf(doc, n);
    return app.transact('asm.ground', () => {
      if (asm) doc.setProp(asm.name, 'Ground', asm.props.Ground === n ? null : n);
      else doc.setProp(n, 'Fixed', !doc.get(n).props.Fixed);
    });
  },
});

defineCommand('asm.explodedView', {
  icon: 'asmExplode', ko: '분해도 만들기', en: 'Create exploded view', tipKo: '부품을 어셈블리 중심에서 바깥으로 옮긴 분해도를 만듭니다. 단계는 추가·편집할 수 있습니다.', tipEn: 'Makes an exploded view that moves the parts out from the assembly centre; steps can be added and edited.',
  enabled: (app) => app.hasDoc() && Boolean(activeAssembly(app)),
  run: async (app) => {
    const doc = app.doc();
    const asm = activeAssembly(app);
    await app.recompute?.();
    let name;
    app.transact('asm.explodedView', () => {
      name = doc.addObject('asm.explodedView', { props: { Assembly: asm, Steps: autoExplodeSteps(doc, asm) } }).name;
      for (const n of doc.get(asm).props.Group) if (isPart(doc, n)) doc.setView(n, 'Visibility', false);
    });
    await app.recompute?.();
    app.select?.([name]);
    return name;
  },
});

/** The exploded view the step commands work on. */
function activeExploded(app) {
  const doc = app.doc();
  const own = sel(app).find((n) => doc.get(n)?.type === 'asm.explodedView');
  if (own) return own;
  const asm = activeAssembly(app);
  return doc.ofType('asm.explodedView').find((e) => e.props.Assembly === asm)?.name ?? doc.ofType('asm.explodedView')[0]?.name ?? null;
}

defineCommand('asm.explodeStep', {
  icon: 'asmExplodeStep', ko: '분해 단계 추가', en: 'Add explode step', tipKo: '선택한 부품을 옮기고 돌리는 분해 단계를 추가합니다.', tipEn: 'Adds an explode step that moves and turns the selected parts.',
  enabled: (app) => app.hasDoc() && Boolean(activeExploded(app)) && sel(app).some((n) => isPart(app.doc(), n)),
  run: async (app) => {
    const doc = app.doc();
    const ev = activeExploded(app);
    const parts = sel(app).filter((n) => isPart(doc, n));
    const centre = centreOf(doc.results.get(parts[0])?.shape ?? { boundingBox: { bounds: [[0, 0, 0], [0, 0, 0]] } });
    const v = await app.form({ ko: '분해 단계', en: 'Explode step', icon: 'asmExplodeStep', fields: [
      { key: 'move', ko: '이동', en: 'Move', kind: 'vector', value: [0, 0, 20] },
      { key: 'axis', ko: '회전 축', en: 'Rotation axis', kind: 'vector', value: [0, 0, 1] },
      { key: 'angle', ko: '회전 각도', en: 'Rotation angle', kind: 'angle', value: 0 },
      { key: 'center', ko: '회전 중심', en: 'Rotation centre', kind: 'vector', value: centre },
    ] });
    if (!v) return null;
    app.transact('asm.explodeStep', () => doc.setProp(ev, 'Steps', [...(doc.get(ev).props.Steps ?? []), { parts, move: v.move, axis: v.axis, angle: v.angle, center: v.center }]));
    await app.recompute?.();
    return ev;
  },
});

defineCommand('asm.explodeToggle', {
  icon: 'asmExplodeToggle', ko: '분해도 켜기/끄기', en: 'Toggle exploded view', tipKo: '분해도와 조립 상태를 번갈아 보여 줍니다.', tipEn: 'Switches between the exploded view and the assembled parts.',
  enabled: (app) => app.hasDoc() && Boolean(activeExploded(app)),
  checked: (app) => { if (!app.hasDoc()) return false; const ev = activeExploded(app); return Boolean(ev && app.doc().get(ev)?.view.Visibility !== false); },
  run: (app) => {
    const doc = app.doc();
    const ev = doc.get(activeExploded(app));
    const asm = doc.get(ev.props.Assembly);
    const show = ev.view.Visibility === false;
    app.transact('asm.explodeToggle', () => {
      for (const e of doc.ofType('asm.explodedView')) if (e.props.Assembly === asm?.name) doc.setView(e.name, 'Visibility', false);
      doc.setView(ev.name, 'Visibility', show);
      for (const n of asm?.props.Group ?? []) if (isPart(doc, n)) doc.setView(n, 'Visibility', !show);
    });
    app.syncScene?.();
    return show;
  },
});

defineCommand('asm.bom', {
  icon: 'asmBom', ko: '부품 목록(BOM)', en: 'Bill of materials', tipKo: '어셈블리의 부품 목록(이름, 수량, 부피)을 보고서에 씁니다.', tipEn: 'Writes the assembly’s bill of materials (name, quantity, volume) to the report.',
  enabled: (app) => app.hasDoc() && Boolean(activeAssembly(app)),
  run: (app) => {
    const doc = app.doc(); const asm = activeAssembly(app);
    const rows = bomRows(doc, asm, { R: app.R?.() });
    app.report?.(tr(app, `── 부품 목록: ${doc.get(asm).label}`, `── Bill of materials: ${doc.get(asm).label}`));
    app.report?.(tr(app, '번호\t이름\t수량\t부피 (mm³)', 'Item\tName\tQty\tVolume (mm³)'));
    for (const r of rows) app.report?.(`${r.item}\t${r.name}\t${r.quantity}\t${Number(r.volume.toFixed(3))}`);
    app.report?.(tr(app, `합계: ${rows.reduce((s, r) => s + r.quantity, 0)}개`, `Total: ${rows.reduce((s, r) => s + r.quantity, 0)} parts`));
    return rows;
  },
});

defineCommand('asm.bomCsv', {
  icon: 'asmBomCsv', ko: '부품 목록 CSV 저장…', en: 'Save BOM as CSV…', tipKo: '어셈블리의 부품 목록을 CSV 파일로 저장합니다.', tipEn: 'Saves the assembly’s bill of materials as a CSV file.',
  enabled: (app) => app.hasDoc() && Boolean(activeAssembly(app)),
  run: (app) => {
    const doc = app.doc(); const asm = activeAssembly(app);
    const csv = bomCsv(bomRows(doc, asm, { R: app.R?.() }), app.lang?.() ?? 'en');
    // A byte-order mark so spreadsheet programs read the Korean names as UTF-8.
    return app.saveFile?.(`${doc.get(asm).label}-BOM.csv`, `﻿${csv}`, 'text/csv', 'csv');
  },
});

defineCommand('asm.interference', {
  icon: 'asmInterference', ko: '간섭 검사', en: 'Interference check', tipKo: '어셈블리의 부품끼리 겹치는 부피를 찾아 빨간 모양으로 보여 줍니다.', tipEn: 'Finds the volumes where parts of the assembly overlap and shows them in red.',
  enabled: (app) => app.hasDoc() && Boolean(activeAssembly(app)),
  run: async (app) => {
    const doc = app.doc(); const asm = activeAssembly(app);
    const parts = doc.get(asm).props.Group.filter((n) => isPart(doc, n));
    let name;
    app.transact('asm.interference', () => { name = doc.addObject('asm.interference', { props: { Parts: parts } }).name; });
    await app.recompute?.();
    const r = doc.results.get(name);
    const pairs = r?.pairs ?? [];
    if (!pairs.length) app.notify?.('success', tr(app, '간섭이 없습니다.', 'No interference.'));
    else {
      app.notify?.('warning', tr(app, `간섭 ${pairs.length}곳`, `${pairs.length} interferences`));
      for (const p of pairs) app.report?.(`${doc.get(p.a)?.label} ↔ ${doc.get(p.b)?.label}: ${Number(p.volume.toFixed(4))} mm³`, 'warning');
    }
    return { name, pairs };
  },
});

defineCommand('asm.animate', {
  icon: 'asmAnimate', ko: '조인트 움직이기', en: 'Animate joint', tipKo: '선택한 회전 조인트의 각도를 바꿔 가며 어셈블리를 움직입니다.', tipEn: 'Moves the assembly by stepping the angle of the selected revolute joint.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => app.doc().get(n)?.type === 'asm.joint' && app.doc().get(n).props.JointType === 'revolute'),
  run: async (app) => {
    const doc = app.doc();
    const jn = sel(app).find((n) => doc.get(n)?.type === 'asm.joint');
    const v = await app.form({ ko: '조인트 움직이기', en: 'Animate joint', icon: 'asmAnimate', fields: [
      { key: 'from', ko: '시작 각도', en: 'From angle', kind: 'angle', value: 0 },
      { key: 'to', ko: '끝 각도', en: 'To angle', kind: 'angle', value: 360 },
      { key: 'steps', ko: '단계 수', en: 'Steps', kind: 'int', value: 36, min: 1, max: 720 },
      { key: 'delay', ko: '단계 간격 (ms)', en: 'Step delay (ms)', kind: 'int', value: 40, min: 0, max: 2000 },
    ] });
    if (!v) return null;
    return animateJoint(app, jn, v);
  },
});

/** Steps a joint's angle (driving it) and solves at every step. */
export async function animateJoint(app, jointName, { from = 0, to = 360, steps = 36, delay = 40 } = {}) {
  const doc = app.doc();
  const asm = assemblyOf(doc, jointName);
  if (!asm) return null;
  const R = app.R();
  let last = null;
  // One undo step for the whole run.
  doc.openTransaction('asm.animate');
  try {
    doc.setProp(jointName, 'Drive', true);
    for (let i = 0; i <= steps; i++) {
      // A limited joint stops at its limit.
      doc.setProp(jointName, 'Angle', clampJointValue(doc.get(jointName).props, 'Angle', from + ((to - from) * i) / Math.max(1, steps)));
      await app.recompute?.();
      last = solveDocument(doc, R, asm.name);
      await app.recompute?.();
      app.syncScene?.();
      if (delay) await new Promise((r) => setTimeout(r, delay));
    }
  } finally { doc.commitTransaction(); }
  return last;
}

// ───────────────────────── workbench

const JOINT_IDS = JOINT_COMMANDS.map(([t]) => `asm.joint.${t}`);

defineWorkbench('assembly', {
  icon: 'asmWorkbench', ko: '어셈블리', en: 'Assembly', order: 65,
  toolbars: [
    { id: 'asm.parts', ko: '어셈블리', en: 'Assembly', items: ['asm.new', 'asm.insertPart', 'asm.insertFile', 'asm.ground'] },
    { id: 'asm.joints', ko: '조인트', en: 'Joints', items: ['asm.joint.fixed', 'asm.joint.revolute', { flyout: ['asm.joint.cylindrical', 'asm.joint.slider', 'asm.joint.ball', 'asm.joint.planar'], icon: 'asmJointCylindrical', ko: '움직이는 조인트', en: 'Moving joints' }, { flyout: ['asm.joint.distance', 'asm.joint.parallel', 'asm.joint.perpendicular', 'asm.joint.angle'], icon: 'asmJointDistance', ko: '관계 조인트', en: 'Relation joints' }, 'asm.solve', 'asm.animate'] },
    { id: 'asm.tools', ko: '어셈블리 도구', en: 'Assembly tools', items: ['asm.explodedView', 'asm.explodeStep', 'asm.explodeToggle', 'asm.bom', 'asm.bomCsv', 'asm.interference'] },
  ],
  menus: [{
    id: 'assembly', ko: '어셈블리', en: 'Assembly', items: [
      'asm.new', 'asm.insertPart', 'asm.insertFile', 'asm.ground', '-',
      { sub: { ko: '조인트', en: 'Joints', icon: 'asmJointRevolute', items: JOINT_IDS } },
      'asm.solve', 'asm.animate', '-',
      { sub: { ko: '분해도', en: 'Exploded view', icon: 'asmExplode', items: ['asm.explodedView', 'asm.explodeStep', 'asm.explodeToggle'] } },
      '-', 'asm.bom', 'asm.bomCsv', 'asm.interference',
    ],
  }],
});

export const ASSEMBLY_LOADED = true;
