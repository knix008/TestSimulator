// The rest of the inspection workbench: a visual inspection of an actual part against its nominal shape (the
// excess material in red, the missing material in blue, the shared part faint). Loaded after inspection.js
// (through parity-more.js).
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { defineCommand } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { shapeToMesh, defaultDeflection } from './mesh-kit.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const hex = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16) / 255);

/** One mesh of several shapes, each part in its colour: { vertices, triangles, colors }. */
function colouredMesh(parts) {
  const V = []; const F = []; const C = [];
  for (const { shape, color } of parts) {
    if (!shape) continue;
    const m = shapeToMesh(shape, defaultDeflection(shape));
    const base = V.length / 3; const c = hex(color);
    for (let i = 0; i < m.vertices.length; i += 3) { V.push(m.vertices[i], m.vertices[i + 1], m.vertices[i + 2]); C.push(...c); }
    for (const t of m.triangles) F.push(t + base);
  }
  return { vertices: Float32Array.from(V), triangles: Uint32Array.from(F), colors: Float32Array.from(C) };
}
const volumeOf = (R, s) => { try { return Math.abs(R.measureVolume(s)); } catch { return 0; } };

defineType('ins.visual', {
  wb: 'inspection', icon: 'insVisual', ko: '시각 검사', en: 'Visual inspection', base: 'VisualInspection', placement: false, kind: 'mesh',
  props: [
    P('Nominal', 'link', null, L('기준 모양 (설계)', 'Nominal shape (design)', 'Inspection')),
    P('Actual', 'link', null, L('실제 모양 (측정·가공)', 'Actual shape (measured, made)', 'Inspection')),
    P('ExcessColor', 'color', '#e0403a', L('남는 재료 색', 'Excess material colour', 'Inspection')),
    P('MissingColor', 'color', '#3a62e0', L('모자란 재료 색', 'Missing material colour', 'Inspection')),
    P('CommonColor', 'color', '#c8ccd2', L('맞는 부분 색', 'Matching part colour', 'Inspection')),
    P('ShowCommon', 'bool', true, L('맞는 부분 보이기', 'Show the matching part', 'Inspection')),
  ],
  hides: (o) => [o.props.Nominal, o.props.Actual].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    if (!p.Nominal || !p.Actual) throw codeError('missingInput');
    const nominal = ctx.shape(p.Nominal); const actual = ctx.shape(p.Actual);
    const excess = actual.cut(nominal); const missing = nominal.cut(actual); const common = p.ShowCommon ? actual.intersect(nominal) : null;
    const R = ctx.R;
    const ve = volumeOf(R, excess); const vm = volumeOf(R, missing); const vn = volumeOf(R, nominal);
    const mesh = colouredMesh([{ shape: ve > 1e-9 ? excess : null, color: p.ExcessColor }, { shape: vm > 1e-9 ? missing : null, color: p.MissingColor }, { shape: common, color: p.CommonColor }]);
    return { mesh, info: { excessVolume: ve, missingVolume: vm, nominalVolume: vn, deviationPercent: vn ? ((ve + vm) / vn) * 100 : 0 } };
  },
});

defineCommand('ins.visual', {
  icon: 'insVisual', ko: '시각 검사', en: 'Visual inspection', tipKo: '고른 두 모양(먼저 기준, 다음 실제)을 겹쳐 남는 재료는 빨강, 모자란 재료는 파랑으로 보여 주고 부피를 잽니다.', tipEn: 'Overlays the two picked shapes (nominal first, then actual): excess material in red, missing in blue, with their volumes.',
  enabled: (app) => app.hasDoc() && app.selectedObjects().filter((n) => app.hasShape(n)).length === 2,
  run: async (app) => {
    const [Nominal, Actual] = app.selectedObjects().filter((n) => app.hasShape(n));
    const name = await app.create('ins.visual', { props: { Nominal, Actual }, task: false });
    const i = app.result(name)?.info;
    if (i) app.report?.(T(app, `남는 재료 ${i.excessVolume.toFixed(3)} mm³ · 모자란 재료 ${i.missingVolume.toFixed(3)} mm³ (${i.deviationPercent.toFixed(2)}%)`, `Excess ${i.excessVolume.toFixed(3)} mm³ · missing ${i.missingVolume.toFixed(3)} mm³ (${i.deviationPercent.toFixed(2)}%)`), 'log');
    return name;
  },
});

extendWorkbench('inspection', {
  toolbars: [{ id: 'ins.more', ko: '시각 검사', en: 'Visual inspection', items: ['ins.visual'] }],
  menu: ['ins.visual'],
});
