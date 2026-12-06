// The rest of the assembly workbench: couplings between two joints (gears, belt, rack and pinion, screw), motion
// simulations that drive a joint through a range and solve at every step, the BOM as a spreadsheet and a new
// part made straight in the assembly. Loaded after assembly.js (through parity-more.js).
import { defineType, P } from '../core/types.js';
import { defineCommand, COMMANDS } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { assemblyOf, assembliesOf, solveDocument, bomRows } from './assembly.js';
import { SHEET_TYPE, setCells } from './spreadsheet.js';
import { clampJointValue } from './assembly-solver.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects();
const isJoint = (doc, n) => doc.get(n)?.type === 'asm.joint';
const SLIDING = new Set(['slider', 'cylindrical']);

// ───────────────────────── couplings

export const COUPLING_KINDS = ['Gears', 'Belt', 'RackPinion', 'Screw'];

defineType('asm.coupling', {
  wb: 'assembly', icon: 'asmGears', ko: '연동 조인트', en: 'Coupling', base: 'Coupling', kind: 'data', placement: false,
  props: [
    P('Kind', 'enum', 'Gears', L('종류', 'Kind', 'Coupling', { options: COUPLING_KINDS })),
    P('Joint1', 'link', null, L('구동 조인트', 'Driving joint', 'Coupling', { linkTypes: ['asm.joint'] })),
    P('Joint2', 'link', null, L('따르는 조인트', 'Driven joint', 'Coupling', { linkTypes: ['asm.joint'] })),
    P('Ratio', 'float', 1, L('비 (기어·벨트: 잇수 비)', 'Ratio (gears, belt: tooth ratio)', 'Coupling')),
    P('PitchRadius', 'length', 20, L('피니언 피치 반지름', 'Pinion pitch radius', 'Coupling', { min: 0 })),
    P('Lead', 'length', 2, L('나사 리드 (한 바퀴에 나아가는 거리)', 'Screw lead (travel per turn)', 'Coupling', { min: 0 })),
    P('Enabled', 'bool', true, L('사용', 'Enabled', 'Coupling')),
  ],
  build: (o) => ({ info: { kind: o.props.Kind, ratio: o.props.Ratio } }),
});

/** The driven joint's value from the driving one: { key: 'Angle' | 'Offset', value }. */
export function coupledValue(kind, value1, { Ratio = 1, PitchRadius = 20, Lead = 2 } = {}) {
  switch (kind) {
    case 'Gears': return { key: 'Angle', value: -Ratio * value1 };
    case 'Belt': return { key: 'Angle', value: Ratio * value1 };
    case 'RackPinion': return { key: 'Offset', value: (value1 * Math.PI * PitchRadius) / 180 };
    case 'Screw': return { key: 'Offset', value: (value1 / 360) * Lead };
    default: return null;
  }
}

/** Sets every coupled joint of an assembly from its driving joint (driven joints are marked Drive). */
export function applyCouplings(doc, asmName) {
  const changed = [];
  for (const c of doc.ofType('asm.coupling')) {
    const { Joint1, Joint2, Kind, Enabled } = c.props;
    if (!Enabled || !isJoint(doc, Joint1) || !isJoint(doc, Joint2)) continue;
    if (asmName && assemblyOf(doc, Joint1)?.name !== asmName) continue;
    const j1 = doc.get(Joint1);
    const v1 = SLIDING.has(j1.props.JointType) && Kind !== 'RackPinion' && Kind !== 'Screw' ? j1.props.Offset : j1.props.Angle;
    const out = coupledValue(Kind, v1, c.props);
    if (!out) continue;
    doc.setProp(Joint2, out.key, clampJointValue(doc.get(Joint2).props, out.key, out.value));
    doc.setProp(Joint2, 'Drive', true);
    changed.push(Joint2);
  }
  return changed;
}

/** Solves an assembly after its couplings are applied. */
export function solveCoupled(doc, R, asmName) {
  applyCouplings(doc, asmName);
  return solveDocument(doc, R, asmName);
}

// The solve command applies the couplings first.
{
  const solve = COMMANDS.get('asm.solve');
  const run = solve.run;
  solve.run = async (app) => {
    const doc = app.doc();
    if (doc.ofType('asm.coupling').length) doc.transact('asm.couplings', () => applyCouplings(doc, null));
    await app.recompute?.();
    return run(app);
  };
}

function couplingCommand(kind, icon, ko, en, tipKo, tipEn) {
  defineCommand(`asm.joint.${kind[0].toLowerCase()}${kind.slice(1)}`, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc() && sel(app).filter((n) => isJoint(app.doc(), n)).length === 2,
    run: async (app) => {
      const doc = app.doc();
      const [a, b] = sel(app).filter((n) => isJoint(doc, n));
      let name;
      doc.transact('asm.coupling', () => {
        const o = doc.addObject('asm.coupling', { label: doc.uniqueLabel(en), props: { Kind: kind, Joint1: a, Joint2: b } });
        name = o.name;
        const asm = assemblyOf(doc, a);
        if (asm) doc.setProp(asm.name, 'Group', [...asm.props.Group, name]);
      });
      app.select?.([name]);
      app.openTask?.(name);
      return name;
    },
  });
}
couplingCommand('Gears', 'asmGears', '기어 연동', 'Gears', '선택한 회전 조인트 두 개를 기어처럼 잇습니다(반대 방향으로 비만큼 돎).', 'Couples the two selected revolute joints like gears (the second turns the other way, by the ratio).');
couplingCommand('Belt', 'asmBelt', '벨트 연동', 'Belt', '선택한 회전 조인트 두 개를 벨트처럼 잇습니다(같은 방향으로 비만큼 돎).', 'Couples the two selected revolute joints like a belt (the second turns the same way, by the ratio).');
couplingCommand('RackPinion', 'asmRackPinion', '랙과 피니언', 'Rack and pinion', '회전 조인트(피니언)와 미끄럼 조인트(랙)를 잇습니다: 돌린 각도만큼 피치 원 둘레로 미끄러집니다.', 'Couples a revolute joint (the pinion) with a slider (the rack): it slides by the arc of the pitch circle turned.');
couplingCommand('Screw', 'asmScrew', '나사 연동', 'Screw', '회전 조인트와 미끄럼 조인트를 나사처럼 잇습니다: 한 바퀴에 리드만큼 나아갑니다.', 'Couples a revolute joint with a slider like a screw: one turn moves it by the lead.');

// ───────────────────────── simulation

defineType('asm.simulation', {
  wb: 'assembly', icon: 'asmSimulation', ko: '모션 시뮬레이션', en: 'Simulation', base: 'Simulation', kind: 'data', placement: false,
  props: [
    P('Driver', 'link', null, L('구동 조인트', 'Driving joint', 'Motion', { linkTypes: ['asm.joint'] })),
    P('Quantity', 'enum', 'Angle', L('구동 값', 'Driven value', 'Motion', { options: ['Angle', 'Offset'] })),
    P('From', 'float', 0, L('시작 값', 'Start value', 'Motion')),
    P('To', 'float', 360, L('끝 값', 'End value', 'Motion')),
    P('Steps', 'int', 24, L('단계 수', 'Steps', 'Motion', { min: 1 })),
    P('Delay', 'int', 30, L('단계 사이 대기 (ms)', 'Delay between steps (ms)', 'Motion', { min: 0 })),
  ],
  build: (o) => ({ info: { steps: o.props.Steps, range: [o.props.From, o.props.To] } }),
});

/**
 * Runs a simulation: steps the driver's value, applies couplings, solves and recomputes at every step (one undo
 * step). Returns { frames: [{ value, placements }], residual }.
 */
export async function runSimulation(app, simName, { delay = null } = {}) {
  const doc = app.doc(); const sim = doc.get(simName);
  const { Driver, Quantity, From, To, Steps } = sim.props;
  const asm = assemblyOf(doc, Driver);
  if (!asm) return null;
  const R = app.R(); const frames = []; let last = null;
  const wait = delay ?? sim.props.Delay;
  doc.openTransaction('asm.simulate');
  try {
    doc.setProp(Driver, 'Drive', true);
    for (let i = 0; i <= Steps; i++) {
      // The driver stops at its limits (the value it is held at is recorded).
      const asked = From + ((To - From) * i) / Math.max(1, Steps);
      const value = clampJointValue(doc.get(Driver).props, Quantity, asked);
      doc.setProp(Driver, Quantity, value);
      applyCouplings(doc, asm.name);
      await app.recompute?.();
      last = solveDocument(doc, R, asm.name);
      await app.recompute?.();
      const placements = {};
      for (const n of asm.props.Group) { const o = doc.get(n); if (o?.type === 'asm.part') placements[n] = o.props.Placement; }
      frames.push({ value, placements, ...(value !== asked ? { limited: true, asked } : {}) });
      app.syncScene?.();
      if (wait) await new Promise((r) => setTimeout(r, wait));
    }
  } finally { doc.commitTransaction(); }
  return { frames, residual: last?.residual ?? 0 };
}

defineCommand('asm.simulation', {
  icon: 'asmSimulation', ko: '모션 시뮬레이션', en: 'Simulation', tipKo: '선택한 조인트를 구동 조인트로 하는 시뮬레이션을 만들고 바로 실행합니다(연동 조인트가 함께 움직입니다).', tipEn: 'Makes a simulation driven by the selected joint and runs it (coupled joints move along).',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => isJoint(app.doc(), n)),
  run: async (app) => {
    const doc = app.doc();
    const driver = sel(app).find((n) => isJoint(doc, n));
    const sliding = SLIDING.has(doc.get(driver).props.JointType);
    const v = await app.form({ ko: '모션 시뮬레이션', en: 'Simulation', icon: 'asmSimulation', fields: [
      { key: 'From', ko: '시작 값', en: 'Start value', kind: 'float', value: 0 },
      { key: 'To', ko: '끝 값', en: 'End value', kind: 'float', value: sliding ? 50 : 360 },
      { key: 'Steps', ko: '단계 수', en: 'Steps', kind: 'int', value: 24 },
    ] });
    if (!v) return null;
    let name;
    doc.transact('asm.simulation', () => {
      name = doc.addObject('asm.simulation', { label: doc.uniqueLabel('Simulation'), props: { Driver: driver, Quantity: sliding ? 'Offset' : 'Angle', From: Number(v.From), To: Number(v.To), Steps: Math.max(1, Math.round(Number(v.Steps))) } }).name;
      const asm = assemblyOf(doc, driver);
      if (asm) doc.setProp(asm.name, 'Group', [...asm.props.Group, name]);
    });
    const out = await runSimulation(app, name);
    if (out) app.report?.(T(app, `시뮬레이션: ${out.frames.length}단계, 잔차 ${out.residual.toExponential(2)}`, `Simulation: ${out.frames.length} steps, residual ${out.residual.toExponential(2)}`), 'log');
    return name;
  },
});
defineCommand('asm.runSimulation', {
  icon: 'asmRunSimulation', ko: '시뮬레이션 실행', en: 'Run simulation', tipKo: '선택한 시뮬레이션을 처음부터 다시 실행합니다.', tipEn: 'Runs the selected simulation again from the start.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => app.doc().get(n)?.type === 'asm.simulation'),
  run: (app) => runSimulation(app, sel(app).find((n) => app.doc().get(n)?.type === 'asm.simulation')),
});

// ───────────────────────── BOM as a spreadsheet, new part

/** Writes an assembly's BOM into a new spreadsheet; returns its name. */
export function bomSheet(doc, asmName, { R = null, language = 'en' } = {}) {
  const rows = bomRows(doc, asmName, { R });
  const head = language === 'ko' ? ['번호', '이름', '종류', '수량', '부피 (mm³)'] : ['Item', 'Name', 'Kind', 'Quantity', 'Volume (mm³)'];
  let name;
  doc.transact('asm.bomSheet', () => {
    name = doc.addObject(SHEET_TYPE, { label: doc.uniqueLabel('BOM') }).name;
    const cells = {};
    head.forEach((h, i) => { cells[`${String.fromCharCode(65 + i)}1`] = h; });
    rows.forEach((r, k) => [r.item, r.name, r.kind, r.quantity, Number(r.volume.toFixed(2))].forEach((v, i) => { cells[`${String.fromCharCode(65 + i)}${k + 2}`] = v; }));
    setCells(doc, name, cells);
  });
  return name;
}
const activeAsm = (app) => { const doc = app.doc(); for (const n of sel(app)) { const a = assemblyOf(doc, n); if (a) return a.name; } return assembliesOf(doc)[0]?.name ?? null; };
defineCommand('asm.bomSheet', {
  icon: 'asmBomSheet', ko: '부품표 스프레드시트', en: 'BOM spreadsheet', tipKo: '어셈블리의 부품표를 새 스프레드시트에 적고 엽니다.', tipEn: 'Writes the assembly’s bill of materials into a new spreadsheet and opens it.',
  enabled: (app) => app.hasDoc() && Boolean(activeAsm(app)),
  run: async (app) => {
    await app.recompute?.();
    const name = bomSheet(app.doc(), activeAsm(app), { R: app.R?.(), language: app.lang?.() ?? 'en' });
    await app.recompute?.();
    app.openSheet?.(name);
    return name;
  },
});
defineCommand('asm.newPart', {
  icon: 'asmNewPart', ko: '새 부품', en: 'New part', tipKo: '어셈블리 안에 새 부품(상자 하나로 시작)을 만들어 넣습니다. 상자 속성을 바꾸거나 다른 모양으로 바꿀 수 있습니다.', tipEn: 'Makes a new part in the assembly (starting as a box); change the box or link another shape.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const doc = app.doc(); const asmName = activeAsm(app);
    let part;
    doc.transact('asm.newPart', () => {
      const box = doc.addObject('part.box', { label: doc.uniqueLabel('PartBody') });
      box.view.Visibility = false;
      part = doc.addObject('asm.part', { label: doc.uniqueLabel('Part'), props: { Source: box.name } }).name;
      if (asmName) { const asm = doc.get(asmName); doc.setProp(asmName, 'Group', [...asm.props.Group, part]); }
      else doc.addObject('asm.assembly', { label: doc.uniqueLabel('Assembly'), props: { Group: [part] } });
    });
    await app.recompute?.();
    app.select?.([part]);
    return part;
  },
});

// ───────────────────────── workbench

extendWorkbench('assembly', {
  toolbars: [{ id: 'asm.motion', ko: '연동·시뮬레이션', en: 'Couplings and motion', items: [{ flyout: ['asm.joint.gears', 'asm.joint.belt', 'asm.joint.rackPinion', 'asm.joint.screw'], icon: 'asmGears', ko: '연동 조인트', en: 'Couplings' }, { flyout: ['asm.simulation', 'asm.runSimulation'], icon: 'asmSimulation', ko: '시뮬레이션', en: 'Simulation' }, { flyout: ['asm.newPart', 'asm.bomSheet'], icon: 'asmNewPart', ko: '부품·부품표', en: 'Parts and BOM' }] }],
  menu: [{ sub: { ko: '연동 조인트', en: 'Couplings', icon: 'asmGears', items: ['asm.joint.gears', 'asm.joint.belt', 'asm.joint.rackPinion', 'asm.joint.screw'] } }, 'asm.simulation', 'asm.runSimulation', 'asm.newPart', 'asm.bomSheet'],
});
