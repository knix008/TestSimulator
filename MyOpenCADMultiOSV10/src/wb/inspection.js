// Inspection workbench: compare a mesh, a point cloud or a shape with a reference shape (the signed distance of
// every vertex or point, shown as a colour map), deviation statistics and a CSV of the distances, mass and inertia
// properties, a detailed geometry check (validity, free edges, small edges, shown in the view) and section
// properties of planar faces. Simple measuring (distance, angle, length, area) and volume / centre of mass stay in
// the standard Tools menu.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { createCommand, defineCommand, defineWorkbench } from './registry.js';
import { triangleTree, deviationStats, deviationColor, markerMesh, checkShape, edgePoints, sectionProperties } from './inspection-geom.js';
import { massProperties, symmetricEigen3, featureOf } from './assembly-geom.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

/** The points to measure of a result: a cloud's points, a mesh's vertices or a shape's tessellation. */
export function measuredPoints(r, { deflection = 0.05 } = {}) {
  if (r?.pointsFlat?.length) return { points: r.pointsFlat, triangles: null };
  if (r?.mesh?.vertices?.length) return { points: r.mesh.vertices, triangles: r.mesh.triangles };
  if (r?.shape) { const m = r.shape.mesh({ tolerance: deflection, angularTolerance: 0.2 }); return { points: m.vertices, triangles: m.triangles }; }
  throw codeError('noShape');
}

/** Signed distances from points (flat xyz) to a reference shape (tessellated within `deflection`). */
export function deviations(points, referenceShape, { deflection = 0.01 } = {}) {
  const ref = referenceShape.mesh({ tolerance: deflection, angularTolerance: 0.1 });
  const tree = triangleTree(ref);
  if (!tree.count) throw codeError('noShape', 'reference');
  const n = Math.floor(points.length / 3);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = tree.nearest([points[3 * i], points[3 * i + 1], points[3 * i + 2]]).distance;
  return out;
}

defineType('ins.deviation', {
  wb: 'inspection', icon: 'insDeviation', ko: '편차 분석', en: 'Deviation analysis', base: 'Deviation', placement: false,
  props: [
    P('Source', 'link', null, L('검사할 메시·점 구름·모양', 'Measured mesh, points or shape', 'Deviation')),
    P('Reference', 'link', null, L('기준 모양', 'Reference shape', 'Deviation')),
    P('Tolerance', 'length', 0.05, L('허용 공차 (초록)', 'Tolerance (green)', 'Deviation', { min: 0 })),
    P('Range', 'length', 0, L('색 범위 (0 = 자동)', 'Colour range (0 = auto)', 'Deviation', { min: 0 })),
    P('Signed', 'bool', true, L('부호 있는 거리 (+ 바깥)', 'Signed distance (+ outside)', 'Deviation')),
    P('Deflection', 'length', 0.01, L('기준 모양 분할 정밀도', 'Reference tessellation accuracy', 'Deviation', { min: 1e-4 })),
    P('PointSize', 'length', 0, L('점 표시 크기 (0 = 자동)', 'Point marker size (0 = auto)', 'Deviation', { min: 0 })),
  ],
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    if (!p.Source || !p.Reference) throw codeError('missingInput');
    const src = ctx.result(p.Source);
    const { points, triangles } = measuredPoints(src);
    const ref = ctx.result(p.Reference);
    if (!ref.shape) throw codeError('noShape', p.Reference);
    let d = deviations(points, ref.shape, { deflection: p.Deflection });
    if (!p.Signed) d = d.map(Math.abs);
    const stats = deviationStats(d, { tolerance: p.Tolerance });
    const range = p.Range > 0 ? p.Range : Math.max(stats.absMax, p.Tolerance * 2, 1e-6);
    const n = d.length;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const c = deviationColor(d[i], range, p.Tolerance); colors[3 * i] = c[0]; colors[3 * i + 1] = c[1]; colors[3 * i + 2] = c[2]; }
    // A box for the legend and the marker size.
    const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], points[3 * i + k]); hi[k] = Math.max(hi[k], points[3 * i + k]); }
    const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
    const mesh = triangles
      ? { vertices: Float32Array.from(points), triangles: Uint32Array.from(triangles), colors }
      : markerMesh(points, colors, p.PointSize > 0 ? p.PointSize : diag / 300);
    const fmt = (v) => `${v >= 0 ? '+' : ''}${Number(v.toFixed(4))}`;
    const size = diag / 40;
    const labels = [
      { at: [hi[0] + size, hi[1], hi[2]], text: `max ${fmt(stats.max)}`, size, align: 'left', xDir: [1, 0, 0], normal: [0, -1, 0], color: '#e03a3a' },
      { at: [hi[0] + size, hi[1], hi[2] - size * 1.6], text: `min ${fmt(stats.min)}`, size, align: 'left', xDir: [1, 0, 0], normal: [0, -1, 0], color: '#2a4bf0' },
      { at: [hi[0] + size, hi[1], hi[2] - size * 3.2], text: `σ ${Number(stats.std.toFixed(4))}`, size, align: 'left', xDir: [1, 0, 0], normal: [0, -1, 0], color: '#33a14a' },
    ];
    return { mesh, labels, deviations: d, stats, range, value: stats.rms };
  },
});

defineType('ins.check', {
  wb: 'inspection', icon: 'insFreeEdges', ko: '형상 검사 결과', en: 'Geometry check', base: 'GeometryCheck', placement: false,
  props: [
    P('Source', 'link', null, L('검사할 모양', 'Shape to check', 'Check')),
    P('SmallEdge', 'length', 0.01, L('작은 모서리 기준', 'Small edge limit', 'Check', { min: 0 })),
  ],
  build: (o, ctx) => {
    if (!o.props.Source) throw codeError('missingInput');
    const shape = ctx.result(o.props.Source).shape;
    if (!shape) throw codeError('noShape', o.props.Source);
    const check = checkShape(ctx.R, shape, { smallEdge: o.props.SmallEdge });
    const edges = shape.edges;
    const lines = [
      ...check.freeEdges.map((i) => ({ points: edgePoints(edges[i - 1]), color: '#e03a3a', width: 4 })),
      ...check.smallEdges.map((i) => ({ points: edgePoints(edges[i - 1], 2), color: '#f08a24', width: 6 })),
    ];
    return { lines, check, value: check.freeEdges.length + check.smallEdges.length + (check.valid ? 0 : 1) };
  },
});

// ───────────────────────── commands

const tr = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects();
const resultOf = (app, n) => app.doc()?.results?.get(n) ?? null;
const measurable = (app, n) => { const r = resultOf(app, n); return Boolean(r?.pointsFlat?.length || r?.mesh?.vertices?.length || r?.shape); };
const selDeviation = (app) => sel(app).filter((n) => app.doc()?.get(n)?.type === 'ins.deviation' && resultOf(app, n)?.stats);
const num = (v, d = 4) => Number(Number(v).toFixed(d));

createCommand('ins.deviation', 'ins.deviation', {
  icon: 'insDeviation', tipKo: '메시·점 구름(먼저)과 기준 모양(나중)을 골라 점마다의 거리를 색으로 보여 줍니다.', tipEn: 'Colours every vertex or point of a mesh or cloud (pick it first) by its distance to a reference shape (pick it second).',
  needs: (app) => sel(app).filter((n) => measurable(app, n)).length >= 2,
  from: (app) => {
    const list = sel(app).filter((n) => measurable(app, n));
    // The measured item: the mesh or cloud if one is picked, else the first; the reference: a shape among the rest.
    const source = list.find((n) => !resultOf(app, n).shape) ?? list[0];
    const reference = list.find((n) => n !== source && resultOf(app, n).shape);
    return reference ? { Source: source, Reference: reference } : null;
  },
});

defineCommand('ins.stats', {
  icon: 'insStats', ko: '편차 통계', en: 'Deviation statistics', tipKo: '선택한 편차 분석의 최소·최대·평균·RMS·표준편차와 분포를 보고서에 씁니다.', tipEn: 'Writes the minimum, maximum, mean, RMS, standard deviation and distribution of the selected deviation analyses to the report.',
  enabled: (app) => app.hasDoc() && selDeviation(app).length >= 1,
  run: (app) => {
    const out = [];
    for (const n of selDeviation(app)) {
      const s = resultOf(app, n).stats;
      const tol = app.doc().get(n).props.Tolerance;
      app.report?.(tr(app, `── 편차 통계: ${app.doc().get(n).label}`, `── Deviation statistics: ${app.doc().get(n).label}`));
      app.report?.(tr(app, `점 ${s.count}개 · 최소 ${num(s.min)} · 최대 ${num(s.max)} · 평균 ${num(s.mean)} · RMS ${num(s.rms)} · 표준편차 ${num(s.std)} mm`, `${s.count} points · min ${num(s.min)} · max ${num(s.max)} · mean ${num(s.mean)} · RMS ${num(s.rms)} · std ${num(s.std)} mm`));
      app.report?.(tr(app, `공차 ±${tol} mm 안: ${num(s.inTolerance * 100, 2)}%`, `Within ±${tol} mm: ${num(s.inTolerance * 100, 2)}%`));
      const peak = Math.max(1, ...s.histogram.map((h) => h.count));
      for (const h of s.histogram) app.report?.(`${num(h.from).toString().padStart(10)} … ${num(h.to).toString().padEnd(10)} ${'█'.repeat(Math.round((h.count / peak) * 30))} ${h.count}`);
      out.push(s);
    }
    return out;
  },
});

/** CSV of a deviation analysis: x, y, z, distance per point. */
export function deviationCsv(points, distances) {
  const lines = ['x,y,z,deviation'];
  for (let i = 0; i < distances.length; i++) lines.push(`${num(points[3 * i], 6)},${num(points[3 * i + 1], 6)},${num(points[3 * i + 2], 6)},${num(distances[i], 6)}`);
  return `${lines.join('\r\n')}\r\n`;
}

defineCommand('ins.exportCsv', {
  icon: 'insExportCsv', ko: '편차 CSV 저장…', en: 'Save deviations as CSV…', tipKo: '선택한 편차 분석의 점 좌표와 거리를 CSV 파일로 저장합니다.', tipEn: 'Saves the points and distances of the selected deviation analysis as a CSV file.',
  enabled: (app) => app.hasDoc() && selDeviation(app).length === 1,
  run: (app) => {
    const n = selDeviation(app)[0];
    const doc = app.doc(); const obj = doc.get(n);
    const { points } = measuredPoints(doc.results.get(obj.props.Source));
    return app.saveFile?.(`${obj.label}.csv`, deviationCsv(points, resultOf(app, n).deviations), 'text/csv', 'csv');
  },
});

defineCommand('ins.inertia', {
  icon: 'insInertia', ko: '관성 특성', en: 'Inertia properties', tipKo: '선택한 솔리드의 질량(밀도 입력), 무게 중심, 관성 텐서, 주관성 모멘트, 회전 반경을 보고서에 씁니다.', tipEn: 'Writes the mass (from a density), centre of mass, inertia tensor, principal moments and radii of gyration of the selected solids to the report.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => resultOf(app, n)?.shape),
  run: async (app) => {
    const v = await app.form?.({ ko: '관성 특성', en: 'Inertia properties', icon: 'insInertia', fields: [{ key: 'density', ko: '밀도 (kg/m³)', en: 'Density (kg/m³)', kind: 'float', value: 7850, min: 0 }] });
    if (!v) return null;
    const R = app.R(); const doc = app.doc();
    const rho = (Number(v.density) || 0) * 1e-9; // kg/mm³
    const out = [];
    for (const n of sel(app).filter((x) => resultOf(app, x)?.shape)) {
      let m;
      try { m = massProperties(R, resultOf(app, n).shape); } catch (error) { app.report?.(`${doc.get(n).label}: ${error.message}`, 'error'); continue; }
      const mass = m.volume * rho;
      const I = m.inertia.map((row) => row.map((x) => x * rho));
      const principal = symmetricEigen3(I);
      const gyration = principal.values.map((x) => (mass > 0 ? Math.sqrt(Math.max(0, x) / mass) : 0));
      app.report?.(tr(app, `── 관성 특성: ${doc.get(n).label}`, `── Inertia properties: ${doc.get(n).label}`));
      app.report?.(tr(app, `부피 ${num(m.volume)} mm³ · 넓이 ${num(m.area)} mm² · 질량 ${num(mass, 6)} kg`, `Volume ${num(m.volume)} mm³ · area ${num(m.area)} mm² · mass ${num(mass, 6)} kg`));
      app.report?.(tr(app, `무게 중심 (${m.com.map((x) => num(x)).join(', ')}) mm`, `Centre of mass (${m.com.map((x) => num(x)).join(', ')}) mm`));
      app.report?.(tr(app, '관성 텐서 (무게 중심 기준, kg·mm²):', 'Inertia tensor (about the centre of mass, kg·mm²):'));
      for (const row of I) app.report?.(`  [ ${row.map((x) => num(x, 4).toString().padStart(14)).join(' ')} ]`);
      app.report?.(tr(app, `주관성 모멘트 ${principal.values.map((x) => num(x, 4)).join(', ')} kg·mm² · 회전 반경 ${gyration.map((x) => num(x)).join(', ')} mm`, `Principal moments ${principal.values.map((x) => num(x, 4)).join(', ')} kg·mm² · radii of gyration ${gyration.map((x) => num(x)).join(', ')} mm`));
      out.push({ name: n, ...m, mass, inertiaMass: I, principal: principal.values, axes: principal.vectors, gyration });
    }
    return out;
  },
});

defineCommand('ins.check', {
  icon: 'insCheck', ko: '정밀 형상 검사', en: 'Detailed geometry check', tipKo: '유효성, 위상 개수, 열린(자유) 모서리, 작은 모서리를 찾아 보고하고 화면에 표시합니다.', tipEn: 'Finds validity problems, free (open) edges and small edges, reports them and marks them in the view.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => resultOf(app, n)?.shape),
  run: async (app) => {
    const doc = app.doc();
    const made = [];
    app.transact('ins.check', () => { for (const n of sel(app).filter((x) => resultOf(app, x)?.shape && doc.get(x)?.type !== 'ins.check')) made.push(doc.addObject('ins.check', { props: { Source: n } }).name); });
    await app.recompute?.();
    for (const n of made) {
      const c = doc.results.get(n)?.check;
      if (!c) continue;
      const label = doc.get(doc.get(n).props.Source)?.label;
      const ok = c.valid && !c.freeEdges.length && !c.smallEdges.length;
      app.report?.(tr(app,
        `${label}: ${c.valid ? '유효' : '유효하지 않음'} · 솔리드 ${c.solids}, 셸 ${c.shells}, 면 ${c.faces}, 모서리 ${c.edges}, 꼭짓점 ${c.vertices} · 자유 모서리 ${c.freeEdges.length}개 · 작은 모서리 ${c.smallEdges.length}개`,
        `${label}: ${c.valid ? 'valid' : 'INVALID'} · ${c.solids} solids, ${c.shells} shells, ${c.faces} faces, ${c.edges} edges, ${c.vertices} vertices · ${c.freeEdges.length} free edges · ${c.smallEdges.length} small edges`), ok ? 'log' : 'warning');
      if (c.freeEdges.length) app.report?.(`  ${tr(app, '자유 모서리', 'Free edges')}: ${c.freeEdges.map((i) => `Edge${i}`).join(', ')}`, 'warning');
      if (c.smallEdges.length) app.report?.(`  ${tr(app, '작은 모서리', 'Small edges')}: ${c.smallEdges.map((i) => `Edge${i}`).join(', ')}`, 'warning');
    }
    return made;
  },
});

/** The picked planar faces: [{ obj, sub }]. */
const planarPicks = (app) => (app.selection?.() ?? []).filter((s) => /^Face\d+$/.test(s.sub ?? '') && resultOf(app, s.obj)?.shape);

defineCommand('ins.sectionProps', {
  icon: 'insSectionProps', ko: '단면 특성', en: 'Section properties', tipKo: '고른 평면 면의 넓이, 도심, 단면 2차 모멘트, 극 관성 모멘트, 주축을 보고서에 씁니다.', tipEn: 'Writes the area, centroid, second moments of area, polar moment and principal axes of the picked planar faces to the report.',
  enabled: (app) => app.hasDoc() && planarPicks(app).length >= 1,
  run: (app) => {
    const R = app.R(); const doc = app.doc();
    const out = [];
    for (const s of planarPicks(app)) {
      const shape = resultOf(app, s.obj).shape;
      const f = featureOf(R, shape, s.sub);
      if (f.kind !== 'plane') { app.report?.(tr(app, `${s.sub}: 평면이 아닙니다.`, `${s.sub}: not planar.`), 'warning'); continue; }
      const face = shape.faces[Number(s.sub.slice(4)) - 1];
      const v = [f.dir[1] * f.xdir[2] - f.dir[2] * f.xdir[1], f.dir[2] * f.xdir[0] - f.dir[0] * f.xdir[2], f.dir[0] * f.xdir[1] - f.dir[1] * f.xdir[0]];
      const p = sectionProperties(R, face, f.xdir, v);
      app.report?.(tr(app, `── 단면 특성: ${doc.get(s.obj).label}.${s.sub}`, `── Section properties: ${doc.get(s.obj).label}.${s.sub}`));
      app.report?.(tr(app, `넓이 ${num(p.area)} mm² · 도심 (${p.centroid.map((x) => num(x)).join(', ')})`, `Area ${num(p.area)} mm² · centroid (${p.centroid.map((x) => num(x)).join(', ')})`));
      app.report?.(`Iu ${num(p.Iu)} · Iv ${num(p.Iv)} · Iuv ${num(p.Iuv)} · J ${num(p.polar)} mm⁴`);
      app.report?.(tr(app, `주 모멘트 ${p.principal.map((x) => num(x)).join(', ')} mm⁴ · 주축 각 ${num(p.angle, 3)}°`, `Principal moments ${p.principal.map((x) => num(x)).join(', ')} mm⁴ · principal angle ${num(p.angle, 3)}°`));
      out.push({ ...s, ...p });
    }
    return out;
  },
});

// ───────────────────────── workbench

defineWorkbench('inspection', {
  icon: 'insWorkbench', ko: '검사', en: 'Inspection', order: 90,
  toolbars: [
    { id: 'ins.compare', ko: '비교', en: 'Compare', items: ['ins.deviation', 'ins.stats', 'ins.exportCsv'] },
    { id: 'ins.analysis', ko: '분석', en: 'Analysis', items: ['ins.inertia', 'ins.sectionProps', 'ins.check', 'tools.measure'] },
  ],
  menus: [{
    id: 'inspection', ko: '검사', en: 'Inspection', items: [
      'ins.deviation', 'ins.stats', 'ins.exportCsv', '-', 'ins.inertia', 'ins.sectionProps', 'ins.check', '-', 'tools.measure', 'tools.massProps',
    ],
  }],
});

export const INSPECTION_LOADED = true;
