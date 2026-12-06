// Joint limits of the assembly workbench: a revolute or cylindrical joint's turn kept between a smallest and a
// largest angle, a slider's, cylindrical joint's or distance joint's length between a smallest and a largest
// length. The solver (assembly-solver.js) holds driven values inside the limits and stops free motion at them;
// animations, simulations and couplings stop their driven joint at its limit. Loaded after assembly.js.
import { P } from '../core/types.js';
import { defineCommand, WORKBENCHES } from './registry.js';
import { addProps } from './parity-util.js';
import { ANGLE_LIMITED, LENGTH_LIMITED, limitsOf, clampJointValue } from './assembly-solver.js';
import { assemblyOf, solveDocument } from './assembly.js';

const L = (ko, en, extra = {}) => ({ ko, en, group: 'Limits', ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);

addProps('asm.joint',
  P('LimitAngle', 'bool', false, L('각도 한계 사용 (회전·원통)', 'Limit the angle (revolute, cylindrical)', { tip: { ko: '켜면 축 둘레 회전이 최소·최대 각도 사이에 머뭅니다.', en: 'When on, the turn about the axis stays between the smallest and largest angle.' } })),
  P('AngleMin', 'angle', -90, L('최소 각도', 'Smallest angle')),
  P('AngleMax', 'angle', 90, L('최대 각도', 'Largest angle')),
  P('LimitLength', 'bool', false, L('길이 한계 사용 (슬라이더·원통·거리)', 'Limit the length (slider, cylindrical, distance)', { tip: { ko: '켜면 미끄럼 거리(거리 조인트는 두 요소 사이 거리)가 최소·최대 길이 사이에 머뭅니다.', en: 'When on, the slide (a distance joint: the distance between the elements) stays between the smallest and largest length.' } })),
  P('LengthMin', 'length', 0, L('최소 길이', 'Smallest length')),
  P('LengthMax', 'length', 50, L('최대 길이', 'Largest length')),
);

export { limitsOf, clampJointValue };

const isLimitable = (doc, n) => { const o = doc.get(n); return o?.type === 'asm.joint' && (ANGLE_LIMITED.has(o.props.JointType) || LENGTH_LIMITED.has(o.props.JointType)); };

/**
 * Sets a joint's limits ({ angle: [min, max] | null, length: [min, max] | null }; a missing key leaves that limit as
 * it is), holds its driven values inside them and solves its assembly. Returns the solver's report (or null).
 */
export function setJointLimits(doc, R, jointName, { angle, length } = {}) {
  const o = doc.get(jointName);
  doc.transact('asm.jointLimits', () => {
    if (angle !== undefined) {
      doc.setProp(jointName, 'LimitAngle', Boolean(angle));
      if (angle) { doc.setProp(jointName, 'AngleMin', Math.min(...angle)); doc.setProp(jointName, 'AngleMax', Math.max(...angle)); }
    }
    if (length !== undefined) {
      doc.setProp(jointName, 'LimitLength', Boolean(length));
      if (length) { doc.setProp(jointName, 'LengthMin', Math.min(...length)); doc.setProp(jointName, 'LengthMax', Math.max(...length)); }
    }
    for (const key of ['Angle', 'Offset']) {
      const held = clampJointValue(o.props, key, Number(o.props[key]) || 0);
      if (o.props.Drive && held !== o.props[key]) doc.setProp(jointName, key, held);
    }
  });
  const asm = assemblyOf(doc, jointName);
  return asm && R ? solveDocument(doc, R, asm.name) : null;
}

defineCommand('asm.jointLimits', {
  icon: 'asmJointLimits', ko: '조인트 한계', en: 'Joint limits',
  tipKo: '선택한 회전·원통 조인트의 최소·최대 각도, 슬라이더·원통·거리 조인트의 최소·최대 길이를 정합니다. 풀이와 시뮬레이션이 한계에서 멈춥니다.',
  tipEn: 'Sets the smallest and largest angle of the selected revolute or cylindrical joint, or the smallest and largest length of a slider, cylindrical or distance joint. Solving and simulations stop at the limits.',
  enabled: (app) => app.hasDoc() && (app.selectedObjects?.() ?? []).some((n) => isLimitable(app.doc(), n)),
  run: async (app) => {
    const doc = app.doc();
    const name = app.selectedObjects().find((n) => isLimitable(doc, n));
    const p = doc.get(name).props;
    const turns = ANGLE_LIMITED.has(p.JointType); const slides = LENGTH_LIMITED.has(p.JointType);
    const fields = [];
    if (turns) fields.push({ kind: 'heading', ko: '각도', en: 'Angle' }, { key: 'LimitAngle', kind: 'bool', ko: '각도 한계 사용', en: 'Limit the angle', value: p.LimitAngle }, { key: 'AngleMin', kind: 'angle', ko: '최소 각도', en: 'Smallest angle', value: p.AngleMin }, { key: 'AngleMax', kind: 'angle', ko: '최대 각도', en: 'Largest angle', value: p.AngleMax });
    if (slides) fields.push({ kind: 'heading', ko: '길이', en: 'Length' }, { key: 'LimitLength', kind: 'bool', ko: '길이 한계 사용', en: 'Limit the length', value: p.LimitLength }, { key: 'LengthMin', kind: 'length', ko: '최소 길이', en: 'Smallest length', value: p.LengthMin }, { key: 'LengthMax', kind: 'length', ko: '최대 길이', en: 'Largest length', value: p.LengthMax });
    const v = await app.form({ ko: '조인트 한계', en: 'Joint limits', icon: 'asmJointLimits', fields });
    if (!v) return null;
    await app.recompute?.();
    const out = setJointLimits(doc, app.R?.(), name, {
      ...(turns ? { angle: v.LimitAngle ? [Number(v.AngleMin), Number(v.AngleMax)] : null } : {}),
      ...(slides ? { length: v.LimitLength ? [Number(v.LengthMin), Number(v.LengthMax)] : null } : {}),
    });
    await app.recompute?.();
    const lim = limitsOf(doc.get(name).props);
    const parts = [lim.angle && T(app, `각도 ${lim.angle[0]}°…${lim.angle[1]}°`, `angle ${lim.angle[0]}°…${lim.angle[1]}°`), lim.length && T(app, `길이 ${lim.length[0]}…${lim.length[1]} mm`, `length ${lim.length[0]}…${lim.length[1]} mm`)].filter(Boolean);
    app.report?.(`${doc.get(name).label}: ${parts.length ? parts.join(', ') : T(app, '한계 없음', 'no limits')}${out ? ` · ${T(app, '잔차', 'residual')} ${out.residual.toExponential(2)}` : ''}`, 'log');
    app.select?.([name]);
    return name;
  },
});

// In the "Moving joints" flyout and the Joints menu.
{
  const wb = WORKBENCHES.get('assembly');
  const fly = wb?.toolbars.flatMap((t) => t.items).find((it) => it?.flyout?.includes('asm.joint.cylindrical'));
  if (fly && !fly.flyout.includes('asm.jointLimits')) fly.flyout.push('asm.jointLimits');
  const sub = wb?.menus[0]?.items.find((i) => i.sub?.en === 'Joints')?.sub;
  if (sub && !sub.items.includes('asm.jointLimits')) sub.items.push('asm.jointLimits');
}

export const ASSEMBLY_LIMITS_LOADED = true;
