// FEM object types: the analysis container, solid materials, constraints (drawn as small symbols on their faces
// and edges), the mesh settings of a body, the solver settings and the result object (a coloured mesh built
// from the result data it stores — recomputing never solves).
import { defineType, P } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { LIBRARY, LIBRARY_IDS, DEFAULT_LIBRARY_ID } from './material-lib.js';
import { RESULT_TYPES, resultDisplay, formatValue, availableTypes } from './fem-results.js';
import { refsOf } from './fem-solve.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

// ───────────────────────── analysis

defineType('fem.analysis', {
  wb: 'fem', icon: 'femAnalysis', ko: '해석', en: 'Analysis', base: 'Analysis', kind: 'group', group: true, placement: false,
  props: [
    P('Group', 'linkList', [], L('구성 요소', 'Members', 'Analysis', { hidden: true })),
    P('Description', 'string', '', L('설명', 'Description', 'Analysis')),
  ],
  build: () => ({}),
});

// ───────────────────────── solid material

defineType('fem.material', {
  wb: 'fem', icon: 'femMaterial', ko: '고체 재료', en: 'Solid material', base: 'SolidMaterial', kind: 'data', placement: false,
  props: [
    P('Source', 'enum', 'Library', L('값의 출처', 'Values from', 'Material', { options: ['Library', 'Material object', 'Custom'] })),
    P('Library', 'enum', DEFAULT_LIBRARY_ID, L('라이브러리 재료', 'Library material', 'Material', { options: LIBRARY_IDS, optionLabels: Object.fromEntries(LIBRARY.map((m) => [m.id, { ko: m.ko, en: m.en }])) })),
    P('MaterialObject', 'link', null, L('재료 객체', 'Material object', 'Material', { linkTypes: ['mat.material'] })),
    P('References', 'linkList', [], L('적용할 몸체 (비우면 전부)', 'Bodies (empty: all)', 'Material')),
    P('YoungsModulus', 'float', 210000, L('탄성 계수 (MPa)', "Young's modulus (MPa)", 'Custom values', { min: 1e-6 })),
    P('PoissonRatio', 'float', 0.3, L('푸아송 비', 'Poisson ratio', 'Custom values', { min: 0, max: 0.499 })),
    P('Density', 'float', 7850, L('밀도 (kg/m³)', 'Density (kg/m³)', 'Custom values', { min: 0 })),
    P('YieldStrength', 'float', 250, L('항복 강도 (MPa)', 'Yield strength (MPa)', 'Custom values', { min: 0 })),
    P('ThermalConductivity', 'float', 50, L('열전도율 (W/(m·K))', 'Thermal conductivity (W/(m·K))', 'Custom values', { min: 0 })),
    P('SpecificHeat', 'float', 486, L('비열 (J/(kg·K))', 'Specific heat (J/(kg·K))', 'Custom values', { min: 0 })),
    P('ThermalExpansion', 'float', 12, L('열팽창 계수 (1e-6/K)', 'Thermal expansion (1e-6/K)', 'Custom values', { min: 0 })),
  ],
  children: () => [],
  build: () => ({}),
});

// ───────────────────────── constraints and their symbols

const REFS = (ko = '면', en = 'Faces') => P('References', 'linkSubList', [], L(ko, en, 'Constraint', { task: true }));
const SUPPRESSED = P('Suppressed', 'bool', false, L('끄기', 'Suppressed', 'Constraint'));

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const perp = (n) => unit(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]));
const xyz = (p) => [p.x, p.y, p.z];

/** Points (and outward normals) of the referenced faces and edges, and a symbol size from the objects' size. */
function anchors(o, ctx) {
  const out = [];
  let size = 0;
  for (const r of refsOf(o.props.References)) {
    if (!ctx.has(r.obj)) continue;
    const shape = ctx.result(r.obj).shape;
    if (!shape) continue;
    try { const [lo, hi] = shape.boundingBox.bounds; size = Math.max(size, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])); } catch { /* none */ }
    const el = subElement(shape, r.sub);
    if (!el) continue;
    try {
      if (/^Face/.test(r.sub)) { const p = el.pointOnSurface(0.5, 0.5); out.push({ point: xyz(p), normal: unit(xyz(el.normalAt(p))), kind: 'face' }); }
      else if (/^Edge/.test(r.sub)) { const p = el.pointAt(0.5); const t = el.tangentAt(0.5); out.push({ point: xyz(p), normal: perp(unit(xyz(t))), kind: 'edge' }); }
    } catch { /* a face the kernel cannot evaluate: no symbol */ }
  }
  return { anchors: out, size: size || 10 };
}

function arrow(from, to, color, s) {
  const d = unit(sub3(to, from)); const p = perp(d); const q = cross(d, p);
  const back = add3(to, d, -0.35 * s);
  return [
    { points: [from, to], color, width: 2 },
    { points: [add3(back, p, 0.15 * s), to, add3(back, p, -0.15 * s)], color, width: 2 },
    { points: [add3(back, q, 0.15 * s), to, add3(back, q, -0.15 * s)], color, width: 2 },
  ];
}

const label = (at, text, s, normal, color) => ({ at, text, size: 0.25 * s, xDir: perp(normal), normal, color });

/** A constraint type: References plus its own values; build draws `glyph(anchor, size, props)` at each reference. */
function constraintType(id, def) {
  defineType(id, {
    wb: 'fem', kind: 'annotation', placement: false, children: () => [],
    ...def,
    props: [REFS(def.refKo, def.refEn), ...(def.props ?? []).map((p) => ({ ...p, task: true })), SUPPRESSED],
    build: (o, ctx) => {
      const { anchors: list, size } = anchors(o, ctx);
      const s = 0.08 * size;
      const lines = []; const labels = [];
      for (const a of list) { const g = def.glyph(a, s, o.props); lines.push(...(g.lines ?? [])); labels.push(...(g.labels ?? [])); }
      if (!list.length && !def.noRefs) ctx.warn('fem: no references');
      return { lines, labels, anchors: list.length };
    },
  });
}

const square = (c, n, s, color) => { const p = perp(n); const q = cross(n, p); const k = 0.3 * s; return { points: [add3(add3(c, p, k), q, k), add3(add3(c, p, -k), q, k), add3(add3(c, p, -k), q, -k), add3(add3(c, p, k), q, -k), add3(add3(c, p, k), q, k)], color, width: 2 }; };

constraintType('fem.fixed', {
  icon: 'femFixed', ko: '고정 구속', en: 'Fixed constraint', base: 'ConstraintFixed',
  glyph: (a, s) => ({ lines: [{ points: [a.point, add3(a.point, a.normal, s)], color: '#1f6fd1', width: 2 }, square(add3(a.point, a.normal, s), a.normal, s, '#1f6fd1'), square(add3(a.point, a.normal, 0.6 * s), a.normal, 0.7 * s, '#1f6fd1')] }),
});

constraintType('fem.symmetry', {
  icon: 'femSymmetry', ko: '대칭·롤러 구속', en: 'Symmetry (roller) constraint', base: 'ConstraintSymmetry',
  glyph: (a, s) => ({ lines: [{ points: [a.point, add3(a.point, a.normal, s)], color: '#1f9fb0', width: 2 }, square(add3(a.point, a.normal, s), a.normal, s, '#1f9fb0')] }),
});

constraintType('fem.displacement', {
  icon: 'femDisplacement', ko: '변위 구속', en: 'Displacement constraint', base: 'ConstraintDisplacement',
  props: [
    P('FixX', 'bool', true, L('X 지정', 'Set X', 'Displacement')), P('DisplacementX', 'length', 0, L('X 변위', 'Displacement X', 'Displacement')),
    P('FixY', 'bool', true, L('Y 지정', 'Set Y', 'Displacement')), P('DisplacementY', 'length', 0, L('Y 변위', 'Displacement Y', 'Displacement')),
    P('FixZ', 'bool', true, L('Z 지정', 'Set Z', 'Displacement')), P('DisplacementZ', 'length', 0, L('Z 변위', 'Displacement Z', 'Displacement')),
  ],
  glyph: (a, s, p) => {
    const v = [p.FixX ? p.DisplacementX : 0, p.FixY ? p.DisplacementY : 0, p.FixZ ? p.DisplacementZ : 0];
    const lines = [square(add3(a.point, a.normal, 0.5 * s), a.normal, s, '#d07a12')];
    if (Math.hypot(...v) > 0) lines.push(...arrow(a.point, add3(a.point, unit(v), s * 1.5), '#d07a12', s));
    return { lines, labels: [label(add3(a.point, a.normal, 1.3 * s), `(${['X', 'Y', 'Z'].map((k, i) => (p[`Fix${k}`] ? formatValue(v[i]) : '—')).join(', ')}) mm`, s, a.normal, '#d07a12')] };
  },
});

constraintType('fem.force', {
  icon: 'femForce', ko: '힘', en: 'Force', base: 'ConstraintForce', refKo: '면·모서리', refEn: 'Faces and edges',
  props: [
    P('Force', 'float', 100, L('힘 (N)', 'Force (N)', 'Force')),
    P('Direction', 'vector', [0, 0, -1], L('방향', 'Direction', 'Force')),
    P('Reversed', 'bool', false, L('반대 방향', 'Reversed', 'Force')),
  ],
  glyph: (a, s, p) => {
    const d = unit(p.Direction.map((x) => x * (p.Reversed ? -1 : 1)));
    return { lines: arrow(add3(a.point, d, -2 * s), a.point, '#d22a2a', s), labels: [label(add3(a.point, d, -2.2 * s), `${formatValue(p.Force)} N`, s, a.normal, '#d22a2a')] };
  },
});

constraintType('fem.pressure', {
  icon: 'femPressure', ko: '압력', en: 'Pressure', base: 'ConstraintPressure',
  props: [P('Pressure', 'float', 1, L('압력 (MPa)', 'Pressure (MPa)', 'Pressure')), P('Reversed', 'bool', false, L('반대 방향 (당김)', 'Reversed (suction)', 'Pressure'))],
  glyph: (a, s, p) => {
    const out = p.Reversed ? arrow(a.point, add3(a.point, a.normal, 1.6 * s), '#c0389a', s) : arrow(add3(a.point, a.normal, 1.6 * s), a.point, '#c0389a', s);
    return { lines: out, labels: [label(add3(a.point, a.normal, 1.8 * s), `${formatValue(p.Pressure)} MPa`, s, a.normal, '#c0389a')] };
  },
});

defineType('fem.gravity', {
  wb: 'fem', icon: 'femGravity', ko: '자중 (중력)', en: 'Self weight (gravity)', base: 'ConstraintSelfWeight', kind: 'data', placement: false,
  props: [P('Acceleration', 'vector', [0, 0, -9.81], L('가속도 (m/s²)', 'Acceleration (m/s²)', 'Gravity')), SUPPRESSED],
  build: () => ({}),
});

constraintType('fem.temperature', {
  icon: 'femTemperature', ko: '온도', en: 'Temperature', base: 'ConstraintTemperature',
  props: [P('Temperature', 'float', 100, L('온도 (°C)', 'Temperature (°C)', 'Temperature'))],
  glyph: (a, s, p) => ({ lines: [{ points: [a.point, add3(a.point, a.normal, s)], color: '#e0661b', width: 3 }], labels: [label(add3(a.point, a.normal, 1.2 * s), `${formatValue(p.Temperature)} °C`, s, a.normal, '#e0661b')] }),
});

constraintType('fem.heatFlux', {
  icon: 'femHeatFlux', ko: '열 유입', en: 'Heat flux', base: 'ConstraintHeatFlux',
  props: [P('HeatFlow', 'float', 10, L('들어오는 열 (W, 면 전체)', 'Heat flow in (W, all faces)', 'Heat flux'))],
  glyph: (a, s, p) => ({ lines: arrow(add3(a.point, a.normal, 1.6 * s), a.point, '#e8a317', s), labels: [label(add3(a.point, a.normal, 1.8 * s), `${formatValue(p.HeatFlow)} W`, s, a.normal, '#e8a317')] }),
});

constraintType('fem.convection', {
  icon: 'femConvection', ko: '대류', en: 'Convection', base: 'ConstraintConvection',
  props: [P('FilmCoefficient', 'float', 25, L('열전달 계수 (W/(m²·K))', 'Film coefficient (W/(m²·K))', 'Convection', { min: 0 })), P('AmbientTemperature', 'float', 20, L('주위 온도 (°C)', 'Ambient temperature (°C)', 'Convection'))],
  glyph: (a, s, p) => {
    const t = perp(a.normal);
    const wave = []; for (let i = 0; i <= 8; i++) wave.push(add3(add3(a.point, a.normal, (i / 8) * 1.4 * s), t, 0.2 * s * Math.sin(i * Math.PI / 2)));
    return { lines: [{ points: wave, color: '#2a9d8f', width: 2 }], labels: [label(add3(a.point, a.normal, 1.6 * s), `h ${formatValue(p.FilmCoefficient)}, ${formatValue(p.AmbientTemperature)} °C`, s, a.normal, '#2a9d8f')] };
  },
});

// ───────────────────────── mesh

/** A stamp of a shape (bounding box and volume) to tell a stale mesh preview. */
export function shapeStamp(R, shape) {
  try {
    const [lo, hi] = shape.boundingBox.bounds;
    let v = 0; try { v = Math.abs(R?.measureVolume?.(shape) ?? 0); } catch { v = 0; }
    return [...lo, ...hi, v].map((x) => Number(Number(x).toPrecision(6))).join(',');
  } catch { return ''; }
}

defineType('fem.mesh', {
  wb: 'fem', icon: 'femMesh', ko: 'FEM 메시', en: 'FEM mesh', base: 'FEMMesh', kind: 'annotation', placement: false,
  props: [
    P('Source', 'link', null, L('해석할 모양', 'Shape', 'Mesh', { task: true })),
    P('ElementSize', 'length', 0, L('요소 크기 (0 = 자동)', 'Element size (0 = automatic)', 'Mesh', { min: 0, task: true })),
    P('Resolution', 'int', 12, L('자동 크기: 가장 긴 변의 나눔 수', 'Automatic size: divisions of the longest side', 'Mesh', { min: 2, max: 80, task: true })),
    P('SecondOrder', 'bool', true, L('2차 요소 (10절점)', 'Second order (10 nodes)', 'Mesh', { task: true })),
    P('Curved', 'bool', true, L('곡면에 맞춘 요소', 'Curved boundary elements', 'Mesh')),
    P('ShowMesh', 'bool', true, L('메시 선 보기', 'Show mesh lines', 'Display')),
    P('Info', 'string', '', L('메시 정보', 'Mesh info', 'Mesh', { readOnly: true })),
    P('Preview', 'data', null, L('미리 보기', 'Preview', 'Mesh', { hidden: true })),
  ],
  children: () => [],
  build: (o, ctx) => {
    const src = o.props.Source;
    if (!src) throw codeError('missingInput', 'Source');
    const r = ctx.result(src);
    if (!r.shape) throw codeError('noShape', src);
    const pv = o.props.Preview;
    if (!pv?.segments || !o.props.ShowMesh) return {};
    if (pv.stamp && pv.stamp !== shapeStamp(ctx.R, r.shape)) { ctx.warn('fem: the mesh is out of date (generate it again)'); return {}; }
    const S = pv.segments; const lines = [];
    for (let i = 0; i + 5 < S.length; i += 6) lines.push({ points: [[S[i], S[i + 1], S[i + 2]], [S[i + 3], S[i + 4], S[i + 5]]], color: '#2a5d9f', width: 1 });
    return { lines };
  },
});

// ───────────────────────── solver

defineType('fem.solver', {
  wb: 'fem', icon: 'femSolver', ko: '해석기', en: 'Solver', base: 'Solver', kind: 'data', placement: false,
  props: [
    P('AnalysisType', 'enum', 'Static', L('해석 종류', 'Analysis type', 'Solver', { options: ['Static', 'Frequency', 'Thermal'], task: true })),
    P('Modes', 'int', 4, L('구할 고유 진동수 수', 'Number of modes', 'Solver', { min: 1, max: 12, task: true })),
    P('Contacts', 'enum', 'Bonded', L('몸체 사이 (여러 몸체)', 'Between bodies (several bodies)', 'Solver', { options: ['Bonded', 'Contact', 'None'] })),
    P('Tolerance', 'float', 1e-8, L('수렴 허용 오차', 'Convergence tolerance', 'Solver', { min: 1e-14, max: 1e-2 })),
    P('MaxIterations', 'int', 20000, L('최대 반복 수', 'Maximum iterations', 'Solver', { min: 10 })),
  ],
  build: () => ({}),
});

// ───────────────────────── result

defineType('fem.result', {
  wb: 'fem', icon: 'femResult', ko: '해석 결과', en: 'Result', base: 'Result', kind: 'mesh', placement: false,
  props: [
    P('ResultType', 'enum', 'von Mises stress', L('결과 종류', 'Result type', 'Display', { options: RESULT_TYPES })),
    P('Mode', 'int', 1, L('모드 번호', 'Mode number', 'Display', { min: 1, max: 12 })),
    P('ShowDeformed', 'bool', true, L('변형 형상', 'Deformed shape', 'Display')),
    P('DeformationScale', 'float', 0, L('변형 배율 (0 = 자동)', 'Deformation scale (0 = automatic)', 'Display', { min: 0 })),
    P('AutoRange', 'bool', true, L('색 범위 자동', 'Automatic colour range', 'Display')),
    P('RangeMin', 'float', 0, L('색 범위 최소', 'Colour range min', 'Display')),
    P('RangeMax', 'float', 1, L('색 범위 최대', 'Colour range max', 'Display')),
    P('ShowLegend', 'bool', true, L('범례', 'Legend', 'Display')),
    P('ShowExtremes', 'bool', true, L('최소·최대 표시', 'Min / max markers', 'Display')),
    P('AnalysisKind', 'string', '', L('해석 종류', 'Analysis kind', 'Result', { readOnly: true })),
    P('Summary', 'text', '', L('요약', 'Summary', 'Result', { readOnly: true })),
    P('Data', 'data', null, L('결과 데이터', 'Result data', 'Result', { hidden: true })),
  ],
  build: (o, ctx) => {
    const data = o.props.Data;
    if (!data?.nodes?.length) throw codeError('fem.noResult');
    if (!availableTypes(data).includes(o.props.ResultType)) ctx.warn(`fem: ${o.props.ResultType} is not in a ${data.kind} result`);
    return resultDisplay(data, o.props, ctx.language);
  },
});
