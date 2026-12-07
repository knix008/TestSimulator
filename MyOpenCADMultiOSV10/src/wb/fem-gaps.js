// The last FEM commands: bearing, gear, pulley and rigid-body conditions; initial flow velocity and pressure; a
// magnetisation (3D magnets) and a vacuum permittivity constant; multilinear-plastic, hyperelastic and reinforced
// materials; the electric force, 3D magnetostatic, 2D magnetodynamic (eddy current), transient flow and large
// deformation analyses; 1D pipe networks (fluid sections, boundaries, a network solve); mesher presets (fineness,
// size field), boundary layers, clearing a mesh and turning it into a surface mesh; node and element sets by box,
// sphere or a polygon picked on the view (erased elements leave the decks); post pipelines (branches, implicit
// functions, region clips, function cuts, stress linearisation, histograms, tables, flux) and a clipping plane on a
// face; external solvers (input decks of four formats, a job-control panel, running the user's own program in the
// desktop build and reading its answer back); and an examples browser. Loaded through parity-more.js.
import { defineType, P } from '../core/types.js';
import { CadDocument, subElement } from '../core/document.js';
import { defineCommand, COMMANDS, WORKBENCHES } from './registry.js';
import { addProps } from './parity-util.js';
import { constraintType, L, add3, unit, cross, perp, arrow, label, square } from './fem-types.js';
import { CONSTRAINT_TYPES, GATHER_HOOKS, ANALYSIS_TYPES, membersOf, analysisOf, refsOf, femMaterialValues, gatherStudy } from './fem-solve.js';
import { addMember, addToAnalysis, activeAnalysis, femErrorText, importMeshResult } from './fem.js';
import { formatValue, availableTypes, resultDisplay } from './fem-results.js';
import { meshStudy } from './fem-run.js';
import { sourceData, COMMON, postType, postMeshOf, postScalar, surfacePicture, volumeScalar, lineChart, lineCsv } from './fem-post.js';
import { gearLoad, pulleyLoad, parseYieldPoints, reinforcedValues, boundaryLayer, FINENESS, regionTest, selectNodes, selectElements, implicitFunction, functionValues, clipRegion, cutFunction, linearize, histogram, histogramSvg, fluxField } from '../cad/fem/gaps.js';
import { solveNetwork } from '../cad/fem/network.js';
import { lineChartSvg, sampleLine } from '../cad/fem/post.js';
import { writeVtu } from '../cad/fem/meshio.js';
import { featureOf } from './assembly-geom.js';
import { LIBRARY, LIBRARY_IDS, libraryOf, valuesOf, solverMaterialOf } from './material-lib.js';
import { packMesh } from './mesh-kit.js';
import { isDesktop, invoke } from '../platform/native.js';
import { ensureSolver } from '../platform/packages-runtime.js';
import { writeDecks, readAnswer, regionOf, setsOf, DECK_FORMATS, FORMAT_KEYS, FORMAT_LABELS, DECK_KINDS, kindOf } from './fem-external.js';
import { FEM_EXAMPLES, buildExample } from './fem-examples.js';

const isKo = (app) => (app.lang?.() ?? 'ko') === 'ko';
const T = (app, ko, en) => (isKo(app) ? ko : en);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const xyz = (p) => (Array.isArray(p) ? p.map(Number) : [p.x, p.y, p.z]);
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const vec = (v, d = [0, 0, 0]) => (Array.isArray(v) && v.length === 3 ? v.map((x) => num(x)) : d);

// ───────────────────────── helpers shared by the commands

const shapesSelected = (app) => app.selectedObjects().filter((n) => app.hasShape(n) && !app.doc().get(n)?.type?.startsWith('fem.'));
function pickedRefs(app, pattern = /^Face\d+$/) {
  const map = new Map();
  for (const s of app.selection()) if (pattern.test(s.sub ?? '')) { if (!map.has(s.obj)) map.set(s.obj, []); map.get(s.obj).push(s.sub); }
  return [...map].map(([obj, subs]) => ({ obj, subs }));
}
async function ensureAnalysis(app) {
  const a = activeAnalysis(app);
  if (a) return a;
  return COMMANDS.get('fem.analysis').run(app);
}
/** Adds a member to the active analysis (its task panel opens), then files it. */
async function createMember(app, type, props = {}, { task = true } = {}) {
  const a = await ensureAnalysis(app);
  const name = await app.create(type, { props, task });
  if (!name) return null;
  await app.transact(`fem.add ${type}`, (doc) => addToAnalysis(doc, a, name));
  return name;
}
const resultOf = (app) => {
  const doc = app.doc();
  const sel = app.selectedObjects().find((n) => ['fem.result', 'fem.postBranch'].includes(doc.get(n)?.type));
  if (sel) return sel;
  const a = activeAnalysis(app);
  return (a ? membersOf(doc, a).results.at(-1)?.name : null) ?? doc.ofType('fem.result').at(-1)?.name ?? null;
};
/** The result data behind a result, a branch or a post object (following branches). */
export function dataOf(doc, name) {
  let o = doc.get(name);
  for (let k = 0; k < 10 && o && o.type !== 'fem.result'; k++) o = doc.get(o.props.Result);
  return o?.type === 'fem.result' ? o.props.Data ?? null : null;
}
const hasResult = (app) => app.hasDoc() && Boolean(resultOf(app)) && Boolean(dataOf(app.doc(), resultOf(app)));
const hasVolume = (app) => hasResult(app) && Boolean(dataOf(app.doc(), resultOf(app))?.volume?.tets?.length);
async function createPost(app, type, extra = () => ({})) {
  const doc = app.doc();
  const r = resultOf(app);
  const data = dataOf(doc, r);
  const types = availableTypes(data);
  const src = doc.get(r);
  const props = { Result: r, ...(types.includes(src.props.ResultType) ? { ResultType: src.props.ResultType } : types.length ? { ResultType: types[0] } : {}), ...extra(data, boxOf(data)) };
  const a = analysisOf(doc, r);
  const name = await app.create(type, { props, task: true });
  if (!name) return null;
  if (a) await app.transact(`fem.add ${type}`, (d) => addToAnalysis(d, a, name));
  return name;
}
function boxOf(data) {
  const X = data?.volume?.nodes ?? data?.nodes ?? [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < X.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], X[i + c]); hi[c] = Math.max(hi[c], X[i + c]); }
  if (!Number.isFinite(lo[0])) return { lo: [0, 0, 0], hi: [1, 1, 1], center: [0.5, 0.5, 0.5], D: 1 };
  const r = (x) => Number(x.toPrecision(6));
  return { lo: lo.map(r), hi: hi.map(r), center: lo.map((x, c) => r((x + hi[c]) / 2)), D: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1 };
}
const warnLine = (app, text) => app.report?.(text, 'warning');

/** A cylindrical face's axis, a point on it and its radius (from surface normals), or null. */
export function cylinderOfFace(face) {
  try {
    const uv = [[0.15, 0.2], [0.55, 0.45], [0.85, 0.8], [0.3, 0.9]];
    const pts = uv.map(([u, v]) => { const p = face.pointOnSurface(u, v); return { p: xyz(p), n: unit(xyz(face.normalAt(p))) }; });
    let best = null, bl = 0;
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) { const c = cross(pts[i].n, pts[j].n), l = Math.hypot(...c); if (l > bl) { bl = l; best = [pts[i], pts[j], c]; } }
    if (!best || bl < 1e-6) return null;
    const axis = unit(best[2]);
    // The closest points of the two normal lines p + t n: both on the axis for a true cylinder.
    const [A, B] = best, w = A.p.map((x, k) => x - B.p[k]);
    const a = dot(A.n, A.n), b = dot(A.n, B.n), c = dot(B.n, B.n), d = dot(A.n, w), e = dot(B.n, w), den = a * c - b * b || 1e-30;
    const t = (b * e - c * d) / den, s = (a * e - b * d) / den;
    const P1 = add3(A.p, A.n, t), P2 = add3(B.p, B.n, s), on = P1.map((x, k) => (x + P2[k]) / 2);
    let [lo, hi] = [[0, 0, 0], [0, 0, 0]];
    try { [lo, hi] = face.boundingBox.bounds; } catch { /* no box */ }
    const mid = lo.map((x, k) => (x + hi[k]) / 2), along = dot(mid.map((x, k) => x - on[k]), axis);
    const center = add3(on, axis, along);
    const r = A.p.map((x, k) => x - on[k]), radial = r.map((x, k) => x - dot(r, axis) * axis[k]);
    return { center, axis, radius: Math.hypot(...radial) };
  } catch { return null; }
}

/** The first cylindrical face of a constraint's references (built shapes from shapeOf). */
function cylinderOfRefs(refs, shapeOf) {
  for (const r of refsOf(refs)) {
    if (!/^Face\d+$/.test(r.sub ?? '')) continue;
    const shape = shapeOf(r.obj), face = shape ? subElement(shape, r.sub) : null;
    if (!face) continue;
    let type = ''; try { type = face.geomType; } catch { type = ''; }
    if (type && type !== 'CYLINDRE' && type !== 'CYLINDER') continue;
    const c = cylinderOfFace(face);
    if (c) return c;
  }
  return null;
}

// ───────────────────────── bearing, gear, pulley, rigid body

const AXIS_PROPS = (group) => [
  P('AutoAxis', 'bool', true, L('축과 중심을 원통 면에서 구함', 'Axis and centre from the cylindrical face', group)),
  P('Center', 'vector', [0, 0, 0], L('중심 (자동이 아닐 때)', 'Centre (when not automatic)', group)),
  P('Axis', 'vector', [0, 0, 1], L('회전축 (자동이 아닐 때)', 'Axis (when not automatic)', group)),
  P('Toward', 'vector', [1, 0, 0], L('상대 기어·풀리 쪽 방향', 'Direction to the mating gear or pulley', group)),
];

constraintType('fem.bearing', {
  icon: 'femBearing', ko: '베어링 지지', en: 'Bearing support', base: 'ConstraintBearing', refKo: '원통 면', refEn: 'Cylindrical faces',
  props: [
    P('AxialFree', 'bool', false, L('축 방향 자유 (자유단 베어링)', 'Free along the axis (floating bearing)', 'Bearing')),
    P('RotationFixed', 'bool', false, L('축 둘레 회전도 막음', 'Hold the rotation about the axis too', 'Bearing')),
    P('Load', 'vector', [0, 0, 0], L('베어링 하중 (N, 반경 방향 코사인 분포)', 'Bearing load (N, radial cosine distribution)', 'Bearing')),
  ],
  glyph: (a, s) => ({ lines: [{ points: [a.point, add3(a.point, a.normal, s)], color: '#1f6fd1', width: 2 }, square(add3(a.point, a.normal, s), a.normal, 0.6 * s, '#1f6fd1'), { points: Array.from({ length: 13 }, (_, i) => add3(add3(a.point, a.normal, 1.6 * s), perp(a.normal), 0.4 * s * Math.cos((i * Math.PI) / 6))), color: '#1f6fd1', width: 2 }] }),
});

constraintType('fem.gear', {
  icon: 'femGear', ko: '기어 하중', en: 'Gear load', base: 'ConstraintGear', refKo: '기어 면 (원통)', refEn: 'Gear faces (cylindrical)',
  props: [
    P('Torque', 'float', 10000, L('토크 (N·mm)', 'Torque (N·mm)', 'Gear')),
    P('Diameter', 'length', 50, L('피치 지름', 'Pitch diameter', 'Gear', { min: 1e-6 })),
    P('PressureAngle', 'float', 20, L('압력각 (°)', 'Pressure angle (°)', 'Gear', { min: 0, max: 45 })),
    P('HelixAngle', 'float', 0, L('나선각 (°, 헬리컬)', 'Helix angle (°, helical)', 'Gear', { min: -60, max: 60 })),
    ...AXIS_PROPS('Gear'),
  ],
  glyph: (a, s, p) => {
    const g = gearLoad({ center: a.point, axis: p.Axis, toward: p.Toward, torque: p.Torque, diameter: s * 4, pressureAngle: p.PressureAngle, helixAngle: p.HelixAngle });
    const d = unit(g.force);
    return { lines: arrow(add3(a.point, d, -2 * s), a.point, '#c2410c', s), labels: [label(add3(a.point, d, -2.3 * s), `${formatValue(p.Torque)} N·mm`, s, a.normal, '#c2410c')] };
  },
});

constraintType('fem.pulley', {
  icon: 'femPulley', ko: '풀리 (벨트) 하중', en: 'Pulley (belt) load', base: 'ConstraintPulley', refKo: '풀리 면 (원통)', refEn: 'Pulley faces (cylindrical)',
  props: [
    P('Torque', 'float', 10000, L('토크 (N·mm)', 'Torque (N·mm)', 'Pulley')),
    P('Diameter', 'length', 100, L('풀리 지름', 'Pulley diameter', 'Pulley', { min: 1e-6 })),
    P('OtherDiameter', 'length', 100, L('상대 풀리 지름', 'Other pulley diameter', 'Pulley', { min: 1e-6 })),
    P('CenterDistance', 'length', 500, L('축간 거리', 'Centre distance', 'Pulley', { min: 1e-6 })),
    P('Friction', 'float', 0.3, L('벨트 마찰 계수', 'Belt friction coefficient', 'Pulley', { min: 0, max: 2 })),
    ...AXIS_PROPS('Pulley'),
  ],
  glyph: (a, s, p) => {
    const d = unit(vec(p.Toward, [1, 0, 0]));
    return { lines: arrow(a.point, add3(a.point, d, 2 * s), '#7c3aed', s), labels: [label(add3(a.point, d, 2.3 * s), `${formatValue(p.Torque)} N·mm`, s, a.normal, '#7c3aed')] };
  },
});

constraintType('fem.rigidBody', {
  icon: 'femRigidBody', ko: '강체 연결', en: 'Rigid body', base: 'ConstraintRigidBody', refKo: '면', refEn: 'Faces',
  props: [
    P('Mode', 'enum', 'Load', L('종류', 'Kind', 'Rigid body', { options: ['Load', 'Motion'], optionLabels: { Load: { ko: '기준점의 힘·모멘트', en: 'Force and moment at the reference' }, Motion: { ko: '기준점의 변위·회전', en: 'Displacement and rotation of the reference' } } })),
    P('ReferencePoint', 'vector', [0, 0, 0], L('기준점', 'Reference point', 'Rigid body')),
    P('Force', 'vector', [0, 0, -100], L('힘 (N)', 'Force (N)', 'Rigid body')),
    P('Moment', 'vector', [0, 0, 0], L('모멘트 (N·mm)', 'Moment (N·mm)', 'Rigid body')),
    P('Displacement', 'vector', [0, 0, 0], L('변위 (mm)', 'Displacement (mm)', 'Rigid body')),
    P('Rotation', 'vector', [0, 0, 0], L('회전 (°, X·Y·Z 축 둘레)', 'Rotation (°, about X, Y, Z)', 'Rigid body')),
  ],
  glyph: (a, s, p) => ({ lines: [{ points: [a.point, vec(p.ReferencePoint)], color: '#0f766e', width: 2 }, square(vec(p.ReferencePoint), a.normal, 0.8 * s, '#0f766e')] }),
});

GATHER_HOOKS.constraint.set('fem.bearing', (c, { out, facesOf }) => {
  const faces = facesOf(c);
  for (const f of faces) out.fixtures.push({ ...f, type: 'cylindrical', radial: 0, circumferential: c.props.RotationFixed ? 0 : null, axial: c.props.AxialFree ? null : 0, name: c.name });
  const F = vec(c.props.Load);
  if (faces.length && Math.hypot(...F) > 0) out.loads.push({ faceId: faces, bearing: F, name: c.name });
});

/** Centre and axis of a gear or pulley: from its face, or its own values. */
function axisOf(c, shapeOf) {
  const auto = c.props.AutoAxis !== false ? cylinderOfRefs(c.props.References, shapeOf) : null;
  return auto ? { center: auto.center, axis: auto.axis } : { center: vec(c.props.Center), axis: unit(vec(c.props.Axis, [0, 0, 1])) };
}

GATHER_HOOKS.constraint.set('fem.gear', (c, { out, facesOf, shapeOf, warn }) => {
  const faces = facesOf(c);
  if (!faces.length) { warn('fem.noReferences', c.label); return; }
  const { center, axis } = axisOf(c, shapeOf);
  const g = gearLoad({ center, axis, toward: vec(c.props.Toward, [1, 0, 0]), torque: num(c.props.Torque), diameter: num(c.props.Diameter, 1), pressureAngle: num(c.props.PressureAngle, 20), helixAngle: num(c.props.HelixAngle) });
  out.loads.push({ faceId: faces, remote: { point: g.point, force: g.force, moment: [0, 0, 0] }, name: c.name });
});

GATHER_HOOKS.constraint.set('fem.pulley', (c, { out, facesOf, shapeOf, warn }) => {
  const faces = facesOf(c);
  if (!faces.length) { warn('fem.noReferences', c.label); return; }
  const { center, axis } = axisOf(c, shapeOf);
  const p = pulleyLoad({ center, axis, toward: vec(c.props.Toward, [1, 0, 0]), torque: num(c.props.Torque), diameter: num(c.props.Diameter, 100), otherDiameter: num(c.props.OtherDiameter, 100), centerDistance: num(c.props.CenterDistance, 500), friction: num(c.props.Friction, 0.3) });
  out.loads.push({ faceId: faces, remote: { point: p.point, force: p.force, moment: p.moment }, name: c.name });
});

GATHER_HOOKS.constraint.set('fem.rigidBody', (c, { out, facesOf, warn }) => {
  const faces = facesOf(c), p = c.props;
  if (!faces.length) { warn('fem.noReferences', c.label); return; }
  if (p.Mode === 'Motion') {
    const rot = vec(p.Rotation).map((x) => (x * Math.PI) / 180);
    for (const f of faces) out.fixtures.push({ ...f, type: 'rigidMotion', point: vec(p.ReferencePoint), displacement: vec(p.Displacement), rotation: rot, name: c.name });
  } else out.loads.push({ faceId: faces, remote: { point: vec(p.ReferencePoint), force: vec(p.Force), moment: vec(p.Moment) }, name: c.name });
});

// ───────────────────────── flow: initial values, 1D networks

defineType('fem.initialFlowVelocity', {
  wb: 'fem', icon: 'femInitialFlowVelocity', ko: '초기 유속', en: 'Initial flow velocity', base: 'ConstraintInitialFlowVelocity', kind: 'data', placement: false,
  props: [P('Velocity', 'vector', [0, 0, 0], L('초기 유속 (mm/s)', 'Initial velocity (mm/s)', 'Initial flow', { task: true })), P('Suppressed', 'bool', false, L('끄기', 'Suppressed', 'Constraint'))],
  build: () => ({}),
});
defineType('fem.initialPressure', {
  wb: 'fem', icon: 'femInitialPressure', ko: '초기 압력', en: 'Initial pressure', base: 'ConstraintInitialPressure', kind: 'data', placement: false,
  props: [P('Pressure', 'float', 0, L('초기 압력 (Pa)', 'Initial pressure (Pa)', 'Initial flow', { task: true })), P('Suppressed', 'bool', false, L('끄기', 'Suppressed', 'Constraint'))],
  build: () => ({}),
});

const SECTION_TYPES = ['Pipe', 'Bend', 'Orifice', 'Valve', 'Nozzle', 'Entrance', 'Exit'];
const SECTION_LABELS = { Pipe: ['관', 'Pipe'], Bend: ['굽은 관', 'Bend'], Orifice: ['오리피스', 'Orifice'], Valve: ['밸브', 'Valve'], Nozzle: ['노즐', 'Nozzle'], Entrance: ['입구', 'Entrance'], Exit: ['출구', 'Exit'] };
constraintType('fem.fluidSection', {
  icon: 'femFluidSection', ko: '1D 유체 구간', en: 'Fluid section (1D)', base: 'ElementFluid1D', refKo: '선 (모서리)', refEn: 'Lines (edges)',
  props: [
    P('SectionType', 'enum', 'Pipe', L('구간 종류', 'Section type', 'Fluid section', { options: SECTION_TYPES, optionLabels: Object.fromEntries(SECTION_TYPES.map((t) => [t, { ko: SECTION_LABELS[t][0], en: SECTION_LABELS[t][1] }])) })),
    P('Diameter', 'length', 20, L('안지름', 'Inner diameter', 'Fluid section', { min: 1e-6 })),
    P('Length', 'length', 0, L('길이 (0 = 선 길이)', 'Length (0 = the line)', 'Fluid section', { min: 0 })),
    P('Roughness', 'float', 0.0015, L('벽 거칠기 (mm)', 'Wall roughness (mm)', 'Fluid section', { min: 0 })),
    P('BendRadius', 'length', 40, L('굽힘 반지름', 'Bend radius', 'Fluid section', { min: 0 })),
    P('BendAngle', 'float', 90, L('굽힘 각 (°)', 'Bend angle (°)', 'Fluid section', { min: 0, max: 360 })),
    P('OrificeDiameter', 'length', 10, L('오리피스·노즐 지름', 'Orifice or nozzle diameter', 'Fluid section', { min: 1e-6 })),
    P('DischargeCoefficient', 'float', 0.61, L('유량 계수', 'Discharge coefficient', 'Fluid section', { min: 0.05, max: 1 })),
    P('Opening', 'float', 1, L('밸브 열림 (0–1)', 'Valve opening (0–1)', 'Fluid section', { min: 0.01, max: 1 })),
    P('ValveK', 'float', 0.2, L('밸브 손실 계수 (열림)', 'Valve loss coefficient (open)', 'Fluid section', { min: 0 })),
    P('ExtraK', 'float', 0, L('추가 손실 계수', 'Extra loss coefficient', 'Fluid section', { min: 0 })),
    P('FlowRate', 'float', 0, L('유량 (L/min)', 'Flow rate (L/min)', 'Network result', { readOnly: true })),
    P('Velocity', 'float', 0, L('유속 (m/s)', 'Velocity (m/s)', 'Network result', { readOnly: true })),
    P('PressureLoss', 'float', 0, L('압력 손실 (Pa)', 'Pressure loss (Pa)', 'Network result', { readOnly: true })),
    P('Reynolds', 'float', 0, L('레이놀즈 수', 'Reynolds number', 'Network result', { readOnly: true })),
  ],
  glyph: (a, s, p) => ({ lines: [{ points: Array.from({ length: 17 }, (_, i) => add3(a.point, perp(a.normal).map((x, k) => x * Math.cos((i * Math.PI) / 8) + cross(a.normal, perp(a.normal))[k] * Math.sin((i * Math.PI) / 8)), 0.5 * s)), color: '#0e7490', width: 2 }], labels: [label(add3(a.point, a.normal, 0.8 * s), `${SECTION_LABELS[p.SectionType]?.[1] ?? p.SectionType} Ø${formatValue(p.Diameter)}`, s, a.normal, '#0e7490')] }),
});

constraintType('fem.fluidBoundary', {
  icon: 'femFluidBoundary', ko: '1D 유체 경계', en: 'Fluid boundary (1D)', base: 'ConstraintFluidBoundary', refKo: '끝점 (꼭짓점)', refEn: 'End points (vertices)',
  props: [
    P('BoundaryType', 'enum', 'Pressure', L('경계 종류', 'Boundary type', 'Fluid boundary', { options: ['Pressure', 'Flow rate', 'Closed'], optionLabels: { Pressure: { ko: '압력', en: 'Pressure' }, 'Flow rate': { ko: '유량 (들어옴 +)', en: 'Flow rate (in +)' }, Closed: { ko: '막힘', en: 'Closed' } } })),
    P('Pressure', 'float', 100000, L('압력 (Pa)', 'Pressure (Pa)', 'Fluid boundary')),
    P('FlowRate', 'float', 10, L('유량 (L/min)', 'Flow rate (L/min)', 'Fluid boundary')),
    P('ResultPressure', 'float', 0, L('계산된 압력 (Pa)', 'Computed pressure (Pa)', 'Network result', { readOnly: true })),
    P('ResultFlow', 'float', 0, L('계산된 유량 (L/min)', 'Computed flow rate (L/min)', 'Network result', { readOnly: true })),
  ],
  glyph: (a, s, p) => ({ lines: arrow(add3(a.point, a.normal, 1.5 * s), a.point, '#0369a1', s), labels: [label(add3(a.point, a.normal, 1.8 * s), p.BoundaryType === 'Pressure' ? `${formatValue(p.Pressure)} Pa` : p.BoundaryType === 'Closed' ? '0' : `${formatValue(p.FlowRate)} L/min`, s, a.normal, '#0369a1')] }),
});

/** The pipe network of an analysis (or of the document): junctions, sections, boundaries, fluid, gravity. */
export function gatherNetwork(doc, analysis, R = doc.kernel?.()) {
  const list = analysis ? (doc.get(analysis)?.props.Group ?? []).map((n) => doc.get(n)).filter(Boolean) : doc.list();
  const sections = list.filter((o) => o.type === 'fem.fluidSection' && !o.props.Suppressed);
  const bounds = list.filter((o) => o.type === 'fem.fluidBoundary' && !o.props.Suppressed);
  const fluid = list.filter((o) => o.type === 'fem.fluid').at(-1);
  const grav = list.filter((o) => o.type === 'fem.gravity' && !o.props.Suppressed).at(-1);
  const junctions = [], tol = 1e-4;
  const junction = (p) => { let i = junctions.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) <= tol * Math.max(1, Math.hypot(...p))); if (i < 0) { i = junctions.length; junctions.push(p); } return i; };
  const shape = (n) => doc.results.get(n)?.shape ?? null;
  const out = [], owners = [];
  for (const s of sections) {
    for (const r of refsOf(s.props.References)) {
      const sh = shape(r.obj); if (!sh) continue;
      const edges = /^Edge\d+$/.test(r.sub ?? '') ? [subElement(sh, r.sub)] : r.sub ? [] : (sh.edges ?? []);
      for (const e of edges) {
        if (!e) continue;
        let a, b; try { a = xyz(e.pointAt(0)); b = xyz(e.pointAt(1)); } catch { continue; }
        const p = s.props;
        out.push({ a: junction(a), b: junction(b), kind: p.SectionType, diameter: num(p.Diameter, 20), length: num(p.Length), roughness: num(p.Roughness, 0.0015), bendRadius: num(p.BendRadius), bendAngle: num(p.BendAngle, 90),
          orificeDiameter: num(p.OrificeDiameter), dischargeCoefficient: num(p.DischargeCoefficient, 0.61), opening: num(p.Opening, 1), valveK: num(p.ValveK, 0.2), extraK: num(p.ExtraK), name: s.label });
        owners.push(s.name);
      }
    }
  }
  const boundaries = [], bOwners = [];
  for (const b of bounds) {
    for (const r of refsOf(b.props.References)) {
      const sh = shape(r.obj); if (!sh) continue;
      let p = null;
      try {
        if (/^Vertex\d+$/.test(r.sub ?? '')) p = featureOf(R, sh, r.sub).point;
        else if (/^Edge\d+$/.test(r.sub ?? '')) p = xyz(subElement(sh, r.sub).pointAt(0));
      } catch { p = null; }
      if (!p) continue;
      let j = -1, d = Infinity;
      junctions.forEach((q, i) => { const x = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); if (x < d) { d = x; j = i; } });
      if (j < 0) continue;
      const pr = b.props;
      boundaries.push(pr.BoundaryType === 'Pressure' ? { junction: j, pressure: num(pr.Pressure) } : { junction: j, flow: pr.BoundaryType === 'Closed' ? 0 : num(pr.FlowRate) / 60000 });
      bOwners.push(b.name);
    }
  }
  return {
    junctions, sections: out, boundaries, owners, bOwners,
    fluid: { density: num(fluid?.props.Density, 1000) || 1000, viscosity: num(fluid?.props.Viscosity, 1e-3) || 1e-3 },
    gravity: grav ? vec(grav.props.Acceleration, [0, 0, -9.81]) : null,
  };
}

// ───────────────────────── electromagnetics and constants

defineType('fem.magnetization', {
  wb: 'fem', icon: 'femMagnetization', ko: '자화 (영구 자석)', en: 'Magnetization (permanent magnet)', base: 'ConstraintMagnetization', kind: 'data', placement: false,
  props: [
    P('References', 'linkSubList', [], L('자석 몸체', 'Magnet bodies', 'Magnetization', { task: true })),
    P('Magnetization', 'float', 800000, L('자화 크기 (A/m)', 'Magnetization (A/m)', 'Magnetization', { task: true })),
    P('Direction', 'vector', [0, 0, 1], L('자화 방향', 'Magnetization direction', 'Magnetization', { task: true })),
    P('RelativePermeability', 'float', 1.05, L('비투자율 (되돌림)', 'Relative permeability (recoil)', 'Magnetization', { min: 1e-6 })),
    P('UseRegion', 'bool', false, L('공기 몸체 안의 상자 영역만 자석', 'Only a box region inside the (air) body is magnetised', 'Magnetization')),
    P('RegionMin', 'vector', [-5, -5, -5], L('영역 최소 모서리 (mm)', 'Region minimum corner (mm)', 'Magnetization')),
    P('RegionMax', 'vector', [5, 5, 5], L('영역 최대 모서리 (mm)', 'Region maximum corner (mm)', 'Magnetization')),
    P('Suppressed', 'bool', false, L('끄기', 'Suppressed', 'Constraint')),
  ],
  build: () => ({}),
});

GATHER_HOOKS.constraint.set('fem.magnetization', (c, { out, bodyOf }) => {
  const M = unit(vec(c.props.Direction, [0, 0, 1])).map((x) => x * num(c.props.Magnetization));
  out.magnetization ??= [];
  for (const r of refsOf(c.props.References)) {
    const b = bodyOf(r.obj);
    if (b < 0) continue;
    // Bodies are meshed apart, so a magnet needs its surrounding air in the same mesh: a box region of the air body.
    if (c.props.UseRegion) { (out.magnetRegions ??= []).push({ body: b, min: vec(c.props.RegionMin, [-5, -5, -5]), max: vec(c.props.RegionMax, [5, 5, 5]), M, mur: Math.max(1e-6, num(c.props.RelativePermeability, 1)) }); continue; }
    out.magnetization[b] = M;
    out.bodies[b].material = { ...out.bodies[b].material, mur: Math.max(1e-6, num(c.props.RelativePermeability, 1)) };
  }
});
GATHER_HOOKS.constraint.set('fem.magneticPotential', (c, { out, facesOf }) => {
  out.magneticFixtures ??= [];
  for (const f of facesOf(c)) out.magneticFixtures.push({ ...f, name: c.label });
});

// 3D eddy currents (Magnetodynamic 3D): conductors and coils are regions of the (air) body, because bodies are meshed
// apart; the drive is a uniform applied field on the boundary and/or the coils' current density.
const EDDY_SHAPES = { Body: { ko: '몸체 전체', en: 'Whole body' }, Box: { ko: '상자', en: 'Box' }, Sphere: { ko: '구', en: 'Sphere' }, Cylinder: { ko: '원통 (속 빈 원통 가능)', en: 'Cylinder (may be hollow)' } };
defineType('fem.eddyRegion', {
  wb: 'fem', icon: 'femEddyRegion', ko: '도체·코일 영역 (3D 와전류)', en: 'Conductor or coil region (3D eddy currents)', base: 'ConstraintEddyRegion', kind: 'data', placement: false,
  props: [
    P('References', 'linkSubList', [], L('몸체 (비우면 모든 몸체)', 'Bodies (empty: every body)', 'Region', { task: true })),
    P('Shape', 'enum', 'Box', L('영역 모양', 'Region shape', 'Region', { options: Object.keys(EDDY_SHAPES), optionLabels: EDDY_SHAPES, task: true })),
    P('RegionMin', 'vector', [-5, -5, -5], L('상자 최소 모서리 (mm)', 'Box minimum corner (mm)', 'Region', { task: true })),
    P('RegionMax', 'vector', [5, 5, 5], L('상자 최대 모서리 (mm)', 'Box maximum corner (mm)', 'Region', { task: true })),
    P('Center', 'vector', [0, 0, 0], L('구·원통 중심 (mm)', 'Sphere or cylinder centre (mm)', 'Region', { task: true })),
    P('Radius', 'float', 5, L('구·원통 바깥 반지름 (mm)', 'Sphere or cylinder outer radius (mm)', 'Region', { min: 1e-6, task: true })),
    P('InnerRadius', 'float', 0, L('원통 안쪽 반지름 (mm)', 'Cylinder inner radius (mm)', 'Region', { min: 0 })),
    P('Length', 'float', 10, L('원통 길이 (mm)', 'Cylinder length (mm)', 'Region', { min: 1e-6 })),
    P('Axis', 'vector', [0, 0, 1], L('원통 축', 'Cylinder axis', 'Region')),
    P('Conductivity', 'float', 5.8e7, L('전기 전도율 (S/m)', 'Electrical conductivity (S/m)', 'Material', { min: 0, task: true })),
    P('RelativePermeability', 'float', 1, L('비투자율', 'Relative permeability', 'Material', { min: 1e-6 })),
    P('CurrentDensity', 'vector', [0, 0, 0], L('코일 전류 밀도 (A/mm², 고른 방향)', 'Coil current density (A/mm², one direction)', 'Coil')),
    P('RingCurrentDensity', 'float', 0, L('고리 코일 전류 밀도 (A/mm², 원통 축 둘레)', 'Ring coil current density (A/mm², around the cylinder axis)', 'Coil')),
    P('Suppressed', 'bool', false, L('끄기', 'Suppressed', 'Constraint')),
  ],
  build: () => ({}),
});
GATHER_HOOKS.constraint.set('fem.eddyRegion', (c, { out, bodyOf }) => {
  const p = c.props, shape = String(p.Shape ?? 'Box').toLowerCase();
  const J = vec(p.CurrentDensity), ring = num(p.RingCurrentDensity);
  const g = {
    name: c.label, shape, min: vec(p.RegionMin, [-5, -5, -5]), max: vec(p.RegionMax, [5, 5, 5]), center: vec(p.Center), radius: Math.max(1e-6, num(p.Radius, 5)),
    rIn: Math.max(0, num(p.InnerRadius)), rOut: Math.max(1e-6, num(p.Radius, 5)), length: Math.max(1e-6, num(p.Length, 10)), axis: unit(vec(p.Axis, [0, 0, 1])),
    sigma: Math.max(0, num(p.Conductivity)), mur: Math.max(1e-6, num(p.RelativePermeability, 1)),
    ...(J.some((x) => x !== 0) ? { J } : {}), ...(ring ? { current: ring } : {}),
  };
  const bodies = refsOf(p.References).map((r) => bodyOf(r.obj)).filter((b) => b >= 0);
  out.eddyRegions ??= [];
  if (!bodies.length) out.eddyRegions.push(g); else for (const b of new Set(bodies)) out.eddyRegions.push({ ...g, body: b });
});
defineType('fem.appliedMagneticField', {
  wb: 'fem', icon: 'femAppliedField', ko: '외부 자기장 (3D 와전류)', en: 'Applied magnetic field (3D eddy currents)', base: 'ConstraintAppliedField', kind: 'data', placement: false,
  props: [
    P('Field', 'vector', [0, 0, 0.1], L('고른 자속 밀도 진폭 B₀ (T)', 'Uniform flux density amplitude B₀ (T)', 'Field', { task: true })),
    P('Suppressed', 'bool', false, L('끄기', 'Suppressed', 'Constraint')),
  ],
  build: () => ({}),
});
GATHER_HOOKS.constraint.set('fem.appliedMagneticField', (c, { out }) => {
  const B = vec(c.props.Field, [0, 0, 0.1]);
  out.appliedField = (out.appliedField ?? [0, 0, 0]).map((x, k) => x + B[k]);
});

defineType('fem.constantVacuumPermittivity', {
  wb: 'fem', icon: 'femVacuumPermittivity', ko: '진공 유전율 상수', en: 'Vacuum permittivity constant', base: 'ConstantVacuumPermittivity', kind: 'data', placement: false,
  props: [P('Value', 'float', 8.8541878128e-12, L('진공 유전율 ε₀ (F/m)', 'Vacuum permittivity ε₀ (F/m)', 'Constants', { min: 1e-30, task: true }))],
  build: () => ({}),
});

addProps('fem.solver',
  P('Frequency', 'float', 50, L('자기 동역학 진동수 (Hz)', 'Magnetodynamic frequency (Hz)', 'Magnetodynamic', { min: 1e-6 })),
  P('BackgroundConductivity', 'float', 0, L('영역 밖 전기 전도율 (S/m)', 'Conductivity outside the regions (S/m)', 'Magnetodynamic', { min: 0 })),
);
addProps('fem.magneticRegion', P('Conductivity', 'float', 0, L('전기 전도율 (S/m, 맴돌이 전류)', 'Electrical conductivity (S/m, eddy currents)', 'Magnetic', { min: 0 })));

// ───────────────────────── materials

const MODEL_LABELS = { Multilinear: { ko: '다중 선형 소성 (등방 경화)', en: 'Multilinear plasticity (isotropic hardening)' }, 'Neo-Hookean': { ko: '네오-후크 초탄성', en: 'Neo-Hookean hyperelastic' } };
defineType('fem.materialNonlinear', {
  wb: 'fem', icon: 'femMaterialNonlinear', ko: '비선형 재료', en: 'Nonlinear material', base: 'MaterialMechanicalNonlinear', kind: 'data', placement: false,
  props: [
    P('LinkedMaterial', 'link', null, L('기본 재료 (탄성 값)', 'Base material (elastic values)', 'Nonlinear material', { linkTypes: ['fem.material'], task: true })),
    P('Model', 'enum', 'Multilinear', L('재료 모델', 'Material model', 'Nonlinear material', { options: ['Multilinear', 'Neo-Hookean'], optionLabels: MODEL_LABELS, task: true })),
    P('YieldPoints', 'text', '250, 0\n300, 0.02', L('항복점: 줄마다 "응력(MPa), 소성 변형률"', 'Yield points: one "stress (MPa), plastic strain" a line', 'Nonlinear material', { task: true })),
    P('References', 'linkList', [], L('적용할 몸체 (비우면 전부)', 'Bodies (empty: all)', 'Nonlinear material')),
  ],
  build: (o, ctx) => {
    if (o.props.Model === 'Multilinear' && !parseYieldPoints(o.props.YieldPoints).length) ctx.warn('fem: no yield points');
    return {};
  },
});
GATHER_HOOKS.material.set('fem.materialNonlinear', (doc, m) => {
  const base = doc.get(m.props.LinkedMaterial);
  const v = base?.type === 'fem.material' ? femMaterialValues(doc, base) : { ...solverMaterialOf({}), eps: 1, sigma: 5.96e7, mur: 1, name: 'Steel' };
  if (m.props.Model === 'Neo-Hookean') return { ...v, hyperelastic: true, plastic: false, name: `${v.name} (neo-Hookean)` };
  const curve = parseYieldPoints(m.props.YieldPoints);
  return { ...v, curve, yield: curve[0]?.[1] ?? v.yield, name: `${v.name} (multilinear)` };
});

const MATRIX_IDS = LIBRARY_IDS.filter((id) => /concrete|granite|wood|porcelain|alumina|epoxy|glass/.test(id));
defineType('fem.materialReinforced', {
  wb: 'fem', icon: 'femMaterialReinforced', ko: '보강 재료 (철근 콘크리트)', en: 'Reinforced material (concrete)', base: 'MaterialReinforced', kind: 'data', placement: false,
  props: [
    P('Matrix', 'enum', MATRIX_IDS.includes('concrete') ? 'concrete' : MATRIX_IDS[0], L('바탕 재료', 'Matrix material', 'Reinforced material', { options: MATRIX_IDS, optionLabels: Object.fromEntries(LIBRARY.filter((m) => MATRIX_IDS.includes(m.id)).map((m) => [m.id, { ko: m.ko, en: m.en }])), task: true })),
    P('MatrixStrength', 'float', 30, L('바탕 압축 강도 (MPa)', 'Matrix compressive strength (MPa)', 'Reinforced material', { min: 0 })),
    P('RebarModulus', 'float', 200000, L('철근 탄성 계수 (MPa)', 'Reinforcement modulus (MPa)', 'Reinforced material', { min: 1 })),
    P('RebarYield', 'float', 500, L('철근 항복 강도 (MPa)', 'Reinforcement yield strength (MPa)', 'Reinforced material', { min: 0 })),
    P('RatioX', 'float', 0.01, L('X 방향 철근비', 'Reinforcement ratio X', 'Reinforced material', { min: 0, max: 0.5, task: true })),
    P('RatioY', 'float', 0.01, L('Y 방향 철근비', 'Reinforcement ratio Y', 'Reinforced material', { min: 0, max: 0.5, task: true })),
    P('RatioZ', 'float', 0.01, L('Z 방향 철근비', 'Reinforcement ratio Z', 'Reinforced material', { min: 0, max: 0.5, task: true })),
    P('References', 'linkList', [], L('적용할 몸체 (비우면 전부)', 'Bodies (empty: all)', 'Reinforced material')),
  ],
  build: () => ({}),
});
/** The solver values of a reinforced material object's props. */
export function reinforcedMaterial(p) {
  const lib = libraryOf(p.Matrix) ?? libraryOf('concrete');
  const mv = solverMaterialOf(valuesOf(lib ?? {}));
  const r = reinforcedValues({ matrix: { E: mv.E, nu: mv.nu, density: mv.density, yield: num(p.MatrixStrength, 30) }, rebar: { E: num(p.RebarModulus, 200000), yield: num(p.RebarYield, 500) }, ratios: [p.RatioX, p.RatioY, p.RatioZ] });
  return { ...mv, E: r.E, nu: r.nu, density: r.density, yield: r.yield, ratio: r.ratio, eps: 1, sigma: 1e-9, mur: 1, name: `${lib?.en ?? 'Matrix'} + ${(r.ratio * 100).toFixed(2)} % reinforcement` };
}
GATHER_HOOKS.material.set('fem.materialReinforced', (doc, m) => reinforcedMaterial(m.props));

// ───────────────────────── mesher presets, boundary layers

const FINENESS_OPTIONS = ['Default', ...Object.keys(FINENESS)];
const FINENESS_LABELS = { Default: { ko: '기본 (크기·나눔 수 그대로)', en: 'Default (size and divisions as set)' }, 'Very coarse': { ko: '매우 거칠게', en: 'Very coarse' }, Coarse: { ko: '거칠게', en: 'Coarse' }, Moderate: { ko: '보통', en: 'Moderate' }, Fine: { ko: '곱게', en: 'Fine' }, 'Very fine': { ko: '매우 곱게', en: 'Very fine' } };
addProps('fem.mesh',
  P('Fineness', 'enum', 'Default', L('세밀도 프리셋', 'Fineness preset', 'Mesher', { options: FINENESS_OPTIONS, optionLabels: FINENESS_LABELS })),
  P('GrowthRate', 'float', 0, L('크기 증가율 (0 = 자동)', 'Size growth rate (0 = automatic)', 'Mesher', { min: 0, max: 2 })),
  P('MinSize', 'length', 0, L('최소 요소 크기 (0 = 제한 없음)', 'Minimum element size (0 = no limit)', 'Mesher', { min: 0 })),
  P('MaxSize', 'length', 0, L('최대 요소 크기 (0 = 제한 없음)', 'Maximum element size (0 = no limit)', 'Mesher', { min: 0 })),
  P('CurvatureSegments', 'int', 0, L('곡면 한 바퀴의 요소 수 (0 = 끔)', 'Elements per curved-face turn (0 = off)', 'Mesher', { min: 0, max: 64 })),
  P('Optimize', 'bool', true, L('요소 모양 다듬기', 'Optimise element shapes', 'Mesher')),
);

constraintType('fem.meshBoundaryLayer', {
  icon: 'femMeshBoundaryLayer', ko: '경계층 메시', en: 'Mesh boundary layer', base: 'MeshBoundaryLayer', refKo: '면', refEn: 'Faces',
  props: [
    P('FirstThickness', 'length', 0.5, L('첫 층 두께', 'First layer thickness', 'Boundary layer', { min: 1e-6 })),
    P('Growth', 'float', 1.3, L('층 두께 증가율', 'Layer growth rate', 'Boundary layer', { min: 1, max: 3 })),
    P('Layers', 'int', 5, L('층 수', 'Number of layers', 'Boundary layer', { min: 1, max: 30 })),
  ],
  glyph: (a, s, p) => {
    const bl = boundaryLayer({ first: p.FirstThickness, growth: p.Growth, layers: p.Layers });
    const lines = []; let h = 0;
    const scale = s / Math.max(bl.total, 1e-9);
    for (const t of bl.thicknesses) { h += t * scale; lines.push(square(add3(a.point, a.normal, h), a.normal, 1.2 * s, '#4d7c0f')); }
    return { lines, labels: [label(add3(a.point, a.normal, 1.4 * s), `${p.Layers} × ${formatValue(p.FirstThickness)} mm`, s, a.normal, '#4d7c0f')] };
  },
});

/** Mesh options of a body with the mesher presets, boundary layers and curvature refinement of its fem.mesh. */
function tuneMesh(out, ctx) {
  const { M, active, shapeOf, facesOf } = ctx;
  for (const m of M.meshes) {
    const b = out.sources.indexOf(m.props.Source);
    if (b < 0) continue;
    const opts = out.bodies[b].meshOptions;
    const p = m.props;
    if (p.Fineness && p.Fineness !== 'Default' && FINENESS[p.Fineness] && !(p.ElementSize > 0)) { opts.resolution = FINENESS[p.Fineness].resolution; opts.grading = FINENESS[p.Fineness].grading; }
    if (num(p.GrowthRate) > 0) opts.grading = Math.min(2, Math.max(0.05, num(p.GrowthRate)));
    if (num(p.MaxSize) > 0 && !(opts.size > 0)) opts.size = num(p.MaxSize);
    if (p.Optimize === false) opts.improve = false;
    const refine = opts.refine ? [...opts.refine] : [];
    const segs = Math.round(num(p.CurvatureSegments));
    if (segs > 0) {
      const shape = shapeOf(m.props.Source);
      (shape?.faces ?? []).forEach((f, i) => {
        let type = 'PLANE'; try { type = f.geomType; } catch { type = 'PLANE'; }
        if (type === 'PLANE') return;
        let r = 0; try { const [lo, hi] = f.boundingBox.bounds; r = Math.min(...[0, 1, 2].map((k) => hi[k] - lo[k]).filter((x) => x > 1e-9)) / 2; } catch { r = 0; }
        if (r > 0) refine.push({ faceIds: [i], size: Math.max(num(p.MinSize), (2 * Math.PI * r) / segs) });
      });
    }
    for (const c of active.filter((x) => x.type === 'fem.meshBoundaryLayer')) {
      const faceIds = (facesOf?.(c) ?? []).filter((f) => f.body === b).map((f) => f.faceId);
      if (!faceIds.length) continue;
      const bl = boundaryLayer({ first: c.props.FirstThickness, growth: c.props.Growth, layers: c.props.Layers });
      // True prism layers (cad/fem/layers.js); the bulk near the faces about 2.5× the total thickness, so the push fits.
      (opts.layers ??= []).push({ faceIds, thicknesses: bl.thicknesses });
      refine.push({ faceIds, size: Math.max(num(p.MinSize), 2.5 * bl.total) });
    }
    if (num(p.MinSize) > 0) for (const r of refine) r.size = Math.max(r.size, num(p.MinSize));
    if (refine.length) opts.refine = refine;
  }
}

// ───────────────────────── the gathering: constants, solver values, materials, initial flow, 2D extras

GATHER_HOOKS.finish.push((out, ctx) => {
  const { doc, analysis, M, active } = ctx;
  const group = (doc.get(analysis)?.props.Group ?? []).map((n) => doc.get(n)).filter(Boolean);
  const eps = group.filter((o) => o.type === 'fem.constantVacuumPermittivity').at(-1);
  if (eps && num(eps.props.Value) > 0) out.eps0 = num(eps.props.Value);
  const solver = M.solvers.at(-1);
  out.settings.frequency = num(solver?.props.Frequency, 50) > 0 ? num(solver.props.Frequency, 50) : 50;
  out.settings.backgroundConductivity = Math.max(0, num(solver?.props.BackgroundConductivity));
  const iv = active.filter((c) => c.type === 'fem.initialFlowVelocity').at(-1), ip = active.filter((c) => c.type === 'fem.initialPressure').at(-1);
  if (iv) out.flow.initialVelocity = vec(iv.props.Velocity);
  if (ip) out.flow.initialPressure = num(ip.props.Pressure);
  if (ctx.plane && out.plane) {
    const pl = out.plane, f = pl.frame, proj = (v) => [dot(v, f.ex), dot(v, f.ey)];
    if (iv) pl.flow.initialVelocity = proj(vec(iv.props.Velocity));
    if (ip) pl.flow.initialPressure = num(ip.props.Pressure);
    pl.material = { ...pl.material, sigma: num(solver?.props.BackgroundConductivity) };
    for (const c of active.filter((x) => x.type === 'fem.magneticRegion')) for (const r of pl.magneticRegions) if (r.name === c.label) r.sigma = num(c.props.Conductivity);
    for (const c of active.filter((x) => x.type === 'fem.magnetization')) {
      pl.magneticRegions.push({ points: pl.loops[0].points, mur: num(c.props.RelativePermeability, 1), currentDensity: 0, coercivity: num(c.props.Magnetization) / 1000, direction: proj(unit(vec(c.props.Direction, [0, 0, 1]))), sigma: 0, name: c.label });
    }
    return;
  }
  tuneMesh(out, ctx);
});

for (const id of ['fem.bearing', 'fem.gear', 'fem.pulley', 'fem.rigidBody', 'fem.initialFlowVelocity', 'fem.initialPressure', 'fem.magnetization', 'fem.fluidSection', 'fem.fluidBoundary', 'fem.meshBoundaryLayer', 'fem.eddyRegion', 'fem.appliedMagneticField']) {
  if (!CONSTRAINT_TYPES.includes(id)) CONSTRAINT_TYPES.push(id);
}

// ───────────────────────── node and element sets

const MODE_LABELS = { Box: { ko: '상자', en: 'Box' }, Sphere: { ko: '구', en: 'Sphere' }, Polygon: { ko: '다각형 (보는 방향으로 쓸기)', en: 'Polygon (swept along the view)' } };
const REGION_PROPS = (group) => [
  P('Mode', 'enum', 'Box', L('영역', 'Region', group, { options: ['Box', 'Sphere', 'Polygon'], optionLabels: MODE_LABELS, task: true })),
  P('BoxMin', 'vector', [0, 0, 0], L('상자 최소 모서리', 'Box minimum corner', group, { task: true })),
  P('BoxMax', 'vector', [10, 10, 10], L('상자 최대 모서리', 'Box maximum corner', group, { task: true })),
  P('Center', 'vector', [0, 0, 0], L('구 중심', 'Sphere centre', group)),
  P('Radius', 'length', 10, L('구 반지름', 'Sphere radius', group, { min: 0 })),
  P('Points', 'data', [], L('다각형 점', 'Polygon points', group, { hidden: true })),
  P('Direction', 'vector', [0, 0, 1], L('다각형을 쓰는 방향 (보는 방향)', 'Polygon sweep direction (the view)', group)),
];

/** The nodes (flat xyz) a set is evaluated on: the analysis's last result volume, else its mesh preview points. */
function setNodes(doc, o) {
  const a = analysisOf(doc, o.name);
  if (a) {
    const r = membersOf(doc, a).results.at(-1)?.props.Data;
    if (r?.volume?.nodes?.length) return { nodes: r.volume.nodes, tets: r.volume.tets };
    const m = membersOf(doc, a).meshes[0]?.props.Preview?.segments;
    if (m?.length) return { nodes: m, tets: null };
  }
  return { nodes: [], tets: null };
}
/** The outline of a region definition as lines. */
function regionLines(def, color) {
  if (def.mode === 'Sphere') {
    const c = vec(def.center), r = num(def.radius, 1), lines = [];
    for (const [u, v] of [[[1, 0, 0], [0, 1, 0]], [[1, 0, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1]]]) lines.push({ points: Array.from({ length: 33 }, (_, i) => { const t = (i * Math.PI) / 16; return c.map((x, k) => x + r * (Math.cos(t) * u[k] + Math.sin(t) * v[k])); }), color, width: 1 });
    return lines;
  }
  if (def.mode === 'Polygon') { const pts = (def.points ?? []).map(vec); return pts.length > 1 ? [{ points: [...pts, pts[0]], color, width: 2 }] : []; }
  const a = vec(def.min), b = vec(def.max, [10, 10, 10]), C = (i, j, k) => [[a, b][i][0], [a, b][j][1], [a, b][k][2]];
  const E = [[[0, 0, 0], [1, 0, 0]], [[0, 1, 0], [1, 1, 0]], [[0, 0, 1], [1, 0, 1]], [[0, 1, 1], [1, 1, 1]], [[0, 0, 0], [0, 1, 0]], [[1, 0, 0], [1, 1, 0]], [[0, 0, 1], [0, 1, 1]], [[1, 0, 1], [1, 1, 1]], [[0, 0, 0], [0, 0, 1]], [[1, 0, 0], [1, 0, 1]], [[0, 1, 0], [0, 1, 1]], [[1, 1, 0], [1, 1, 1]]];
  return E.map(([p, q]) => ({ points: [C(...p), C(...q)], color, width: 1 }));
}

for (const [id, icon, ko, en, base, color] of [
  ['fem.nodeSet', 'femNodesSet', '절점 집합', 'Node set', 'FemNodeSet', '#b45309'],
  ['fem.elementSet', 'femElementSetPolygon', '요소 집합', 'Element set', 'FemElementSet', '#9d174d'],
]) {
  const isElem = id === 'fem.elementSet';
  defineType(id, {
    wb: 'fem', icon, ko, en, base, kind: 'annotation', placement: false,
    props: [...REGION_PROPS(isElem ? 'Element set' : 'Node set'), ...(isElem ? [P('Erase', 'bool', false, L('이 요소를 지움 (데크·메시 변환에서 뺌)', 'Erase these elements (left out of decks and mesh conversion)', 'Element set', { task: true }))] : []),
      P('Count', 'int', 0, L('개수', 'Count', isElem ? 'Element set' : 'Node set', { readOnly: true, hidden: true }))],
    build: (o, ctx) => {
      const def = regionOf(o.props), test = regionTest(def), { nodes, tets } = setNodes(ctx.doc, o);
      const lines = regionLines(def, color), points = [];
      let count = 0;
      if (isElem && tets?.length) {
        const ids = selectElements(nodes, tets, 4, test);
        count = ids.length;
        for (const e of ids.slice(0, 4000)) { const c = [0, 1, 2, 3].map((k) => [nodes[3 * tets[4 * e + k]], nodes[3 * tets[4 * e + k] + 1], nodes[3 * tets[4 * e + k] + 2]]); lines.push({ points: [c[0], c[1], c[2], c[0], c[3], c[1]], color, width: 1 }, { points: [c[2], c[3]], color, width: 1 }); }
      } else if (!isElem) {
        const ids = selectNodes(nodes, test);
        count = ids.length;
        for (const i of ids.slice(0, 5000)) points.push([nodes[3 * i], nodes[3 * i + 1], nodes[3 * i + 2]]);
      }
      const at = def.mode === 'Sphere' ? vec(def.center) : def.mode === 'Polygon' ? vec(def.points?.[0]) : vec(def.max, [10, 10, 10]);
      return { lines, points, labels: [{ at, text: `${ctx.language === 'ko' ? ko : en}: ${count}${isElem && o.props.Erase ? (ctx.language === 'ko' ? ' (지움)' : ' (erased)') : ''}`, size: 3, xDir: [1, 0, 0], normal: [0, -1, 0], color }], info: { count } };
    },
  });
}

// ───────────────────────── post-processing: branch, functions, region clip, function cut, linearisation …

defineType('fem.postBranch', {
  wb: 'fem', icon: 'femPostBranch', ko: '파이프라인 가지', en: 'Pipeline branch', base: 'PostBranchFilter', kind: 'data', placement: false,
  props: [
    P('Result', 'link', null, L('결과 (또는 위 가지)', 'Result (or the branch above)', 'Branch', { linkTypes: ['fem.result', 'fem.postBranch'], task: true })),
    P('Description', 'string', '', L('설명', 'Description', 'Branch')),
  ],
  build: (o, ctx) => { if (!dataOf(ctx.doc, o.name)) ctx.warn('fem: the branch has no result'); return {}; },
});

const FUNCTION_KINDS = ['Plane', 'Sphere', 'Cylinder', 'Box'];
const FUNCTION_LABELS = { Plane: { ko: '평면', en: 'Plane' }, Sphere: { ko: '구', en: 'Sphere' }, Cylinder: { ko: '원기둥', en: 'Cylinder' }, Box: { ko: '상자', en: 'Box' } };
const FUNCTION_PROPS = (group) => [
  P('Function', 'enum', 'Sphere', L('함수', 'Function', group, { options: FUNCTION_KINDS, optionLabels: FUNCTION_LABELS, task: true })),
  P('FunctionObject', 'link', null, L('함수 객체 (있으면 그 값)', 'Function object (its values when set)', group, { linkTypes: ['fem.postFunction'] })),
  P('Center', 'vector', [0, 0, 0], L('중심 (구·원기둥) / 평면 위 점', 'Centre (sphere, cylinder) / point on the plane', group, { task: true })),
  P('Radius', 'length', 10, L('반지름', 'Radius', group, { min: 0, task: true })),
  P('Axis', 'vector', [0, 0, 1], L('원기둥 축 / 평면 법선', 'Cylinder axis / plane normal', group)),
  P('BoxMin', 'vector', [0, 0, 0], L('상자 최소 모서리', 'Box minimum corner', group)),
  P('BoxMax', 'vector', [10, 10, 10], L('상자 최대 모서리', 'Box maximum corner', group)),
];
/** The implicit-function definition of an object's props (its function object's when linked). */
export function functionDef(p, doc = null) {
  const src = p.FunctionObject && doc?.get(p.FunctionObject)?.type === 'fem.postFunction' ? doc.get(p.FunctionObject).props : p;
  return { kind: src.Function ?? 'Sphere', point: vec(src.Center), normal: vec(src.Axis, [0, 0, 1]), center: vec(src.Center), radius: num(src.Radius, 10), axis: vec(src.Axis, [0, 0, 1]), min: vec(src.BoxMin), max: vec(src.BoxMax, [10, 10, 10]) };
}
function functionLines(def, color = '#6d28d9', size = 20) {
  if (def.kind === 'Sphere') return regionLines({ mode: 'Sphere', center: def.center, radius: def.radius }, color);
  if (def.kind === 'Box') return regionLines({ mode: 'Box', min: def.min, max: def.max }, color);
  const n = unit(def.axis), u = perp(n), w = cross(n, u);
  if (def.kind === 'Cylinder') {
    const out = [];
    for (const h of [-size, size]) out.push({ points: Array.from({ length: 33 }, (_, i) => { const t = (i * Math.PI) / 16; return def.center.map((x, k) => x + h * n[k] + def.radius * (Math.cos(t) * u[k] + Math.sin(t) * w[k])); }), color, width: 1 });
    for (let i = 0; i < 4; i++) { const t = (i * Math.PI) / 2; const r = u.map((x, k) => def.radius * (Math.cos(t) * x + Math.sin(t) * w[k])); out.push({ points: [def.center.map((x, k) => x - size * n[k] + r[k]), def.center.map((x, k) => x + size * n[k] + r[k])], color, width: 1 }); }
    return out;
  }
  const c = def.point, s = size;
  return [{ points: [[1, 1], [-1, 1], [-1, -1], [1, -1], [1, 1]].map(([a, b]) => c.map((x, k) => x + s * (a * u[k] + b * w[k]))), color, width: 2 }];
}

defineType('fem.postFunction', {
  wb: 'fem', icon: 'femPostFunction', ko: '필터 함수', en: 'Filter function', base: 'PostFunction', kind: 'annotation', placement: false,
  props: [...FUNCTION_PROPS('Function').filter((p) => p.key !== 'FunctionObject'), P('Size', 'length', 30, L('그릴 크기 (평면·원기둥)', 'Drawn size (plane, cylinder)', 'Function', { min: 0 }))],
  build: (o) => ({ lines: functionLines(functionDef(o.props), '#6d28d9', num(o.props.Size, 30)) }),
});

const titleOf = (f, ctx) => (ctx.language === 'ko' ? f.ko : f.en);
function volumeOf(o, ctx) {
  const data = sourceData(o, ctx), pm = postMeshOf(data);
  if (pm.kind !== 'volume') throw Object.assign(new Error('fem.noVolume'), { code: 'fem.noVolume' });
  return { data, vol: pm.vol, f: postScalar(data, o.props.ResultType, o.props.Mode, o.props.Frame) };
}

postType('fem.postClipRegion', {
  icon: 'femPostClipRegion', ko: '영역으로 자르기', en: 'Region clip', base: 'PostClipFilter',
  props: [...COMMON('Clip region'), ...FUNCTION_PROPS('Clip region'),
    P('InsideOut', 'bool', false, L('안팎 바꾸기 (바깥을 남김)', 'Inside out (keep the outside)', 'Clip region')),
    P('Crinkle', 'bool', false, L('요소 통째로 (자르지 않음)', 'Whole elements (crinkle, no cut)', 'Clip region'))],
  build: (o, ctx) => {
    const { data, vol, f } = volumeOf(o, ctx);
    const fv = functionValues(vol.nodes, implicitFunction(functionDef(o.props, ctx.doc)));
    const r = clipRegion(vol, fv, f.values, { insideOut: o.props.InsideOut, crinkle: o.props.Crinkle });
    if (!r.triangles.length) ctx.warn('fem: the region leaves nothing');
    return surfacePicture(r, { title: titleOf(f, ctx), unit: f.unit, legend: o.props.ShowLegend, box: boxOf(data) });
  },
});

postType('fem.postCutFunction', {
  icon: 'femPostCutFunction', ko: '함수 면으로 단면', en: 'Function cut', base: 'PostCutFilter',
  props: [...COMMON('Function cut'), ...FUNCTION_PROPS('Function cut')],
  build: (o, ctx) => {
    const { data, vol, f } = volumeOf(o, ctx);
    const fv = functionValues(vol.nodes, implicitFunction(functionDef(o.props, ctx.doc)));
    const r = cutFunction(vol, fv, f.values);
    if (!r.triangles.length) ctx.warn('fem: the surface misses the part');
    const pic = surfacePicture(r, { title: titleOf(f, ctx), unit: f.unit, legend: o.props.ShowLegend, box: boxOf(data) });
    pic.info.area = r.area;
    return pic;
  },
});

/** Linearised values along a post's line: { s, total, linear, membrane, bending, peak, field, … }. */
export function linearizedValues(data, props) {
  const pm = postMeshOf(data);
  if (pm.kind !== 'volume') throw Object.assign(new Error('fem.noVolume'), { code: 'fem.noVolume' });
  const f = postScalar(data, props.ResultType, props.Mode, props.Frame);
  const r = sampleLine(pm.vol, vec(props.Start), vec(props.End, [0, 0, 10]), Math.max(5, Math.round(num(props.Samples, 41))), { v: { d: 1, values: f.values } });
  const s = [], v = [];
  Array.from(r.s).forEach((x, i) => { const y = r.values.v[i]; if (y != null && Number.isFinite(y)) { s.push(x); v.push(y); } });
  if (s.length < 2) throw Object.assign(new Error('fem.lineMisses'), { code: 'fem.lineMisses' });
  const s0 = s[0];
  return { ...linearize(s.map((x) => x - s0), v), s: s.map((x) => x - s0), field: f };
}

postType('fem.postLinearized', {
  icon: 'femPostLinearized', ko: '응력 선형화', en: 'Stress linearization', base: 'PostLinearizedStresses',
  props: [...COMMON('Linearization'),
    P('Start', 'vector', [0, 0, 0], L('벽 안쪽 점', 'Start point (inner wall)', 'Linearization', { task: true })),
    P('End', 'vector', [0, 0, 10], L('벽 바깥 점', 'End point (outer wall)', 'Linearization', { task: true })),
    P('Samples', 'int', 41, L('점 수', 'Samples', 'Linearization', { min: 5, max: 400 }))],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), a = vec(o.props.Start), b = vec(o.props.End, [0, 0, 10]);
    const D = boxOf(data).D, size = 0.025 * D, ko = ctx.language === 'ko';
    const lin = linearizedValues(data, o.props), u = lin.field.unit ? ` ${lin.field.unit}` : '';
    return {
      lines: [{ points: [a, b], color: '#9a3412', width: 3 }],
      labels: [{ at: b, text: `${ko ? '막' : 'm'} ${formatValue(lin.membrane)}${u} · ${ko ? '막+굽힘' : 'm+b'} ${formatValue(lin.membranePlusBending)}${u} · ${ko ? '피크' : 'peak'} ${formatValue(lin.peak)}${u}`, size, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#9a3412' }],
      info: { membrane: lin.membrane, bending: lin.bending, peak: lin.peak, thickness: lin.thickness },
    };
  },
});

/** The linearisation chart of a post (SVG). */
export function linearizedChart(data, props, language = 'en') {
  const ko = language === 'ko', lin = linearizedValues(data, props), name = ko ? lin.field.ko : lin.field.en;
  return lineChartSvg({
    title: ko ? `${name} 선형화` : `${name} linearization`, xLabel: ko ? '벽 두께 방향 거리 (mm)' : 'Distance through the wall (mm)', yLabel: `${name}${lin.field.unit ? ` (${lin.field.unit})` : ''}`,
    series: [
      { name: ko ? '전체' : 'Total', x: lin.s, y: lin.total },
      { name: ko ? '막+굽힘' : 'Membrane + bending', x: lin.s, y: lin.linear },
      { name: ko ? '막' : 'Membrane', x: lin.s, y: lin.s.map(() => lin.membrane) },
    ],
  });
}

/** Histogram data of a post: { h, field }. */
export function histogramOf(data, props) {
  const pm = postMeshOf(data), f = postScalar(data, props.ResultType, props.Mode, props.Frame);
  void pm;
  const range = props.AutoRange === false ? [num(props.RangeMin), num(props.RangeMax, 1)] : null;
  return { h: histogram(Array.from(f.values), Math.max(2, Math.round(num(props.Bins, 20))), range), field: f };
}
postType('fem.postHistogram', {
  icon: 'femPostHistogram', ko: '히스토그램', en: 'Histogram', base: 'PostVisualizationHistogram',
  props: [...COMMON('Histogram'), P('Bins', 'int', 20, L('구간 수', 'Bins', 'Histogram', { min: 2, max: 200, task: true })),
    P('AutoRange', 'bool', true, L('값 범위 자동', 'Automatic range', 'Histogram')), P('RangeMin', 'float', 0, L('범위 최소', 'Range min', 'Histogram')), P('RangeMax', 'float', 1, L('범위 최대', 'Range max', 'Histogram'))],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), { h, field } = histogramOf(data, o.props), B = boxOf(data), ko = ctx.language === 'ko';
    return { labels: [{ at: B.hi, text: `${ko ? field.ko : field.en}: n ${h.n}, ${ko ? '평균' : 'mean'} ${formatValue(h.mean)}, σ ${formatValue(h.std)}`, size: 0.025 * B.D, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#1d4ed8' }], info: { n: h.n, mean: h.mean, std: h.std } };
  },
});
export function histogramChart(data, props, language = 'en') {
  const ko = language === 'ko', { h, field } = histogramOf(data, props), name = ko ? field.ko : field.en;
  return histogramSvg(h, { title: ko ? `${name} 분포` : `${name} distribution`, xLabel: `${name}${field.unit ? ` (${field.unit})` : ''}`, yLabel: ko ? '절점 수' : 'Nodes' });
}

/** Table rows of a post: [[node, x, y, z, value]] sorted by value (largest first unless ascending). */
export function tableRows(data, props) {
  const f = postScalar(data, props.ResultType, props.Mode, props.Frame), pm = postMeshOf(data);
  const X = pm.kind === 'volume' ? pm.vol.nodes : pm.mesh.nodes;
  const idx = Array.from({ length: f.values.length }, (_, i) => i).filter((i) => Number.isFinite(f.values[i]));
  idx.sort((a, b) => (props.Ascending ? f.values[a] - f.values[b] : f.values[b] - f.values[a]));
  return { field: f, rows: idx.slice(0, Math.max(1, Math.round(num(props.Rows, 50)))).map((i) => [i + 1, X[3 * i], X[3 * i + 1], X[3 * i + 2], f.values[i]]) };
}
postType('fem.postTable', {
  icon: 'femPostTable', ko: '값 표', en: 'Value table', base: 'PostVisualizationTable',
  props: [...COMMON('Table'), P('Rows', 'int', 50, L('줄 수', 'Rows', 'Table', { min: 1, max: 5000, task: true })), P('Ascending', 'bool', false, L('작은 값부터', 'Smallest first', 'Table'))],
  build: (o, ctx) => {
    const t = tableRows(sourceData(o, ctx), o.props);
    return { points: t.rows.slice(0, 20).map((r) => [r[1], r[2], r[3]]), info: { rows: t.rows.length } };
  },
});
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function tableHtml(data, props, language = 'en') {
  const ko = language === 'ko', t = tableRows(data, props), r6 = (x) => formatValue(x);
  const head = [ko ? '절점' : 'Node', 'X', 'Y', 'Z', `${ko ? t.field.ko : t.field.en}${t.field.unit ? ` (${t.field.unit})` : ''}`];
  return `<table class="fem-table"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((x, i) => `<td>${i ? r6(x) : x}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
export function tableCsv(data, props) {
  const t = tableRows(data, props);
  return [`node,x,y,z,${t.field.type.toLowerCase().replace(/\s+/g, '_')}`, ...t.rows.map((r) => r.map((x) => (typeof x === 'number' ? String(Number(x.toPrecision(7))) : x)).join(','))].join('\r\n');
}

const POTENTIALS = ['Temperature', 'Electric potential'];
postType('fem.postFlux', {
  icon: 'femPostFlux', ko: '플럭스 (기울기 흐름)', en: 'Flux', base: 'EquationFlux',
  props: [P('Result', 'link', null, L('결과', 'Result', 'Flux', { linkTypes: ['fem.result', 'fem.postBranch'], task: true })),
    P('Potential', 'enum', 'Temperature', L('퍼텐셜', 'Potential', 'Flux', { options: POTENTIALS, optionLabels: { Temperature: { ko: '온도 → 열 유속', en: 'Temperature → heat flux' }, 'Electric potential': { ko: '전위 → 전기 변위·전류', en: 'Electric potential → displacement, current' } }, task: true })),
    P('Coefficient', 'float', 1, L('계수 (전도율·유전율, 단위계 그대로)', 'Coefficient (conductivity, permittivity; as given)', 'Flux', { min: 0, task: true })),
    P('ShowLegend', 'bool', true, L('범례', 'Legend', 'Flux'))],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), pm = postMeshOf(data);
    if (pm.kind !== 'volume') throw Object.assign(new Error('fem.noVolume'), { code: 'fem.noVolume' });
    const phi = volumeScalar(data, o.props.Potential).values;
    const q = fluxField(pm.vol, phi, num(o.props.Coefficient, 1));
    const ko = ctx.language === 'ko';
    return { ...surfacePicture({ vertices: pm.vol.nodes, triangles: pm.vol.tris, values: q.magnitude }, { title: ko ? '플럭스 크기' : 'Flux magnitude', legend: o.props.ShowLegend, box: boxOf(data) }), info: { max: q.max } };
  },
});

// ───────────────────────── the external solver object

const EXT_TYPES = ['From solver', ...ANALYSIS_TYPES];
defineType('fem.solverExternal', {
  wb: 'fem', icon: 'femSolverExternal', ko: '외부 해석기', en: 'External solver', base: 'SolverExternal', kind: 'data', placement: false,
  props: [
    P('Format', 'enum', DECK_FORMATS[0], L('입력 데크 형식', 'Input deck format', 'External solver', { options: DECK_FORMATS, optionLabels: FORMAT_LABELS, task: true })),
    P('AnalysisType', 'enum', 'From solver', L('해석 종류', 'Analysis type', 'External solver', { options: EXT_TYPES, optionLabels: { 'From solver': { ko: '해석기 설정대로', en: 'As the solver is set' } }, task: true })),
    P('Equations', 'string', '', L('방정식 (다중 물리, 비우면 자동: elasticity, heat, electrostatic, electricforce, flow, magnetodynamic, flux)', 'Equations (multiphysics; empty: automatic — elasticity, heat, electrostatic, electricforce, flow, magnetodynamic, flux)', 'External solver')),
    P('Flux', 'bool', false, L('플럭스 계산 추가 (다중 물리)', 'Add a flux computation (multiphysics)', 'External solver')),
    P('Frequency', 'float', 0, L('자기 동역학 진동수 (Hz, 0 = 해석기 값)', 'Magnetodynamic frequency (Hz, 0 = the solver’s)', 'External solver', { min: 0 })),
    P('Program', 'string', '', L('프로그램 (경로·PATH 의 이름, 비우면 패키지의 해석 프로그램)', 'Program (a path or a name on PATH; empty: the solver from Packages)', 'Run', { task: true })),
    P('Arguments', 'string', '', L('인수 (비우면 형식의 기본값)', 'Arguments (empty: the format’s default)', 'Run')),
    P('Timeout', 'int', 600, L('제한 시간 (s)', 'Time limit (s)', 'Run', { min: 1, max: 86400 })),
    P('KeepFolder', 'bool', false, L('작업 폴더 남기기', 'Keep the job folder', 'Run')),
    P('Status', 'string', '', L('상태', 'Status', 'Run', { readOnly: true })),
  ],
  build: () => ({}),
});

const DECKS = new WeakMap();
const decksOf = (doc) => { let m = DECKS.get(doc); if (!m) DECKS.set(doc, (m = new Map())); return m; };
const parseEquations = (text) => String(text ?? '').split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

/** The deck of an external solver object (written now, or the one kept with its edits). */
export async function deckOf(app, ext, { fresh = false } = {}) {
  const doc = app.doc(), o = doc.get(ext), kept = decksOf(doc).get(ext);
  if (kept && !fresh && kept.format === FORMAT_KEYS[o.props.Format]) return kept;
  await app.recompute?.();
  const a = analysisOf(doc, ext);
  const format = FORMAT_KEYS[o.props.Format] ?? 'inp';
  const r = writeDecks(doc, a, app.R?.() ?? doc.kernel?.(), { format, kind: o.props.AnalysisType === 'From solver' ? null : kindOf(o.props.AnalysisType), equations: parseEquations(o.props.Equations), flux: Boolean(o.props.Flux), frequency: num(o.props.Frequency) });
  const deck = { format, files: { ...r.files }, deck: r.deck, kind: r.kind, nodes: r.nodes, elements: r.elements, warnings: r.warnings };
  decksOf(doc).set(ext, deck);
  await app.transact('fem.deck', (d) => d.setProp(ext, 'Status', `${Object.keys(deck.files).length} files · ${r.nodes} nodes · ${r.elements} elements`));
  return deck;
}

const deckWarning = (w, ko) => {
  const words = {
    'deck.frames': ['회전 좌표계 구속은 전체 좌표로 썼습니다', 'supports in rotated frames were written in global axes'],
    'deck.springs': ['탄성 지지는 데크에 쓰지 않았습니다', 'elastic supports are not written to decks'],
    'deck.kind': ['이 형식이 이 해석 종류를 풀지 못할 수 있습니다', 'this format may not solve this analysis type'],
    'deck.fixture': ['이 구속은 다중 물리 케이스에 쓰지 않았습니다', 'this support is not written to the multiphysics case'],
    'deck.load': ['이 하중은 다중 물리 케이스에 쓰지 않았습니다', 'this load is not written to the multiphysics case'],
  }[w.code];
  return words ? `${words[ko ? 0 : 1]}${w.detail ? ` (${w.detail})` : ''}` : `${w.code}${w.detail ? `: ${w.detail}` : ''}`;
};

/** Reads answer files back into a result of the analysis; returns its name or null. */
async function readBack(app, ext, deck, files) {
  const doc = app.doc(), a = analysisOf(doc, ext);
  let ans;
  try { ans = readAnswer(deck.format, files, deck.deck); } catch (error) { app.notify?.('error', femErrorText(error, isKo(app))); return null; }
  if (!ans) { app.notify?.('warning', T(app, '읽을 결과 파일이 없습니다.', 'No answer file to read.')); return null; }
  if (ans.frequencies?.length) app.report?.(T(app, `고유 진동수 (Hz): ${ans.frequencies.map((f) => formatValue(f)).join(', ')}`, `Natural frequencies (Hz): ${ans.frequencies.map((f) => formatValue(f)).join(', ')}`));
  const name = await app.transact('fem.readAnswer', (d) => importMeshResult(d, `${ans.name.replace(/\.[^.]+$/, '')}.vtu`, writeVtu(ans.mesh), a));
  await app.transact('fem.readAnswer', (d) => d.setProp(ext, 'Status', `${ans.name} → ${d.get(name)?.label ?? name}`));
  await app.recompute?.();
  app.select?.([name]);
  app.notify?.('success', T(app, `결과를 읽었습니다: ${ans.name}`, `Answer read: ${ans.name}`));
  return name;
}

/** Runs the external program on the deck (desktop build) and reads its answer back. */
export async function runExternal(app, ext) {
  const doc = app.doc(), o = doc.get(ext);
  const deck = await deckOf(app, ext);
  if (!isDesktop()) {
    app.notify?.('info', T(app, '외부 프로그램은 데스크톱 프로그램에서 실행합니다. 데크 파일을 저장해 직접 풀고 "결과 파일 읽기"로 가져오세요.', 'External programs run in the desktop program. Save the deck files, solve them yourself and bring the answer in with "Read results file".'));
    return null;
  }
  const program = String(o.props.Program ?? '').trim();
  // No program given: the solver for this deck format from Settings › Packages (installed now when needed).
  const found = program ? await invoke('fem_find_program', { program }).catch(() => null) : await ensureSolver(app, deck.format);
  if (!program && !found) {
    app.notify?.('warning', T(app, '이 형식의 해석 프로그램이 없습니다. 설정 › 패키지에서 설치하거나 외부 해석기의 "프로그램"에 실행 파일 경로를 넣으세요.', 'There is no solver for this format. Install one in Settings › Packages, or enter its path in the external solver’s "Program".'));
    await app.transact('fem.run', (d) => d.setProp(ext, 'Status', 'no solver'));
    return null;
  }
  if (!found) { app.notify?.('warning', T(app, `프로그램을 찾지 못했습니다: ${program}`, `Program not found: ${program}`)); await app.transact('fem.run', (d) => d.setProp(ext, 'Status', `not found: ${program}`)); return null; }
  await app.transact('fem.run', (d) => d.setProp(ext, 'Status', 'running…'));
  app.notify?.('info', T(app, '외부 해석기 실행 중…', 'Running the external solver…'));
  let r;
  try {
    r = await invoke('fem_run_solver', { program: found, args: String(o.props.Arguments || DECK_KINDS[deck.format].args), files: Object.entries(deck.files), timeout: Math.round(num(o.props.Timeout, 600)), keep: Boolean(o.props.KeepFolder) });
  } catch (error) {
    app.notify?.('error', String(error?.message ?? error));
    await app.transact('fem.run', (d) => d.setProp(ext, 'Status', `failed: ${String(error?.message ?? error).slice(0, 120)}`));
    return null;
  }
  app.report?.(T(app, `── 외부 해석기: ${r.program} (종료 코드 ${r.code ?? '—'}, ${r.seconds.toFixed(1)} s)`, `── External solver: ${r.program} (exit code ${r.code ?? '—'}, ${r.seconds.toFixed(1)} s)`));
  for (const line of String(r.stdout).split(/\r?\n/).filter(Boolean).slice(-40)) app.report?.(line);
  for (const line of String(r.stderr).split(/\r?\n/).filter(Boolean).slice(-20)) app.report?.(line, 'warning');
  if (r.timed_out) app.notify?.('warning', T(app, '제한 시간을 넘겨 멈췄습니다.', 'Stopped at the time limit.'));
  if (o.props.KeepFolder) app.report?.(T(app, `작업 폴더: ${r.folder}`, `Job folder: ${r.folder}`));
  // A program found on PATH is kept as its full path; an empty one stays empty (the package's solver is used again).
  await app.transact('fem.run', (d) => { if (program) d.setProp(ext, 'Program', r.program); d.setProp(ext, 'Status', `exit ${r.code ?? '—'} · ${r.files.length} files`); });
  return readBack(app, ext, deck, r.files);
}

/** The external solver object to work on: selected, else the active analysis's last one, else a new one. */
async function externalOf(app, format = null) {
  const doc = app.doc();
  const sel = app.selectedObjects().find((n) => doc.get(n)?.type === 'fem.solverExternal');
  if (sel) return sel;
  const a = activeAnalysis(app);
  const list = a ? (doc.get(a).props.Group ?? []).filter((n) => doc.get(n)?.type === 'fem.solverExternal' && (!format || doc.get(n).props.Format === format)) : [];
  if (list.length) return list.at(-1);
  const an = await ensureAnalysis(app);
  return app.transact('fem.solverExternal', (d) => addMember(d, an, 'fem.solverExternal', format ? { Format: format } : {}));
}

/** The job-control panel: show and edit the deck files, write them again, save, run, read the answer. */
export async function jobControl(app, ext) {
  const doc = app.doc();
  let deck;
  try { deck = await deckOf(app, ext); } catch (error) { app.notify?.('error', error?.code === 'deck.solidOnly' ? T(app, '외부 데크는 3D 고체 메시만 씁니다.', 'External decks are written for 3D solid meshes only.') : femErrorText(error, isKo(app))); return null; }
  let file = DECK_KINDS[deck.format].input in deck.files ? DECK_KINDS[deck.format].input : Object.keys(deck.files)[0];
  const ko = isKo(app);
  for (let round = 0; round < 50; round++) {
    const o = doc.get(ext);
    const notes = [`${FORMAT_LABELS[o.props.Format]?.[ko ? 'ko' : 'en'] ?? o.props.Format} · ${deck.nodes} ${ko ? '절점' : 'nodes'} · ${deck.elements} ${ko ? '요소' : 'elements'}`, o.props.Status ? `${ko ? '상태' : 'Status'}: ${o.props.Status}` : '', ...deck.warnings.map((w) => deckWarning(w, ko))].filter(Boolean);
    const v = await app.form({
      ko: `작업 관리: ${o.label}`, en: `Job control: ${o.label}`, icon: 'femSolverControl',
      fields: [
        { key: 'info', kind: 'note', ko: notes.join('\n'), en: notes.join('\n') },
        { key: 'file', kind: 'enum', ko: '파일', en: 'File', value: file, options: Object.keys(deck.files).map((f) => ({ value: f, ko: f, en: f })) },
        { key: 'text', kind: 'text', ko: '내용 (고친 내용은 실행·저장에 쓰임)', en: 'Contents (edits are used to run and save)', value: deck.files[file] ?? '' },
        { key: 'step', kind: 'enum', ko: '할 일', en: 'Step', value: 'show', options: [
          { value: 'show', ko: '고른 파일 보기', en: 'Show the chosen file' },
          { value: 'write', ko: '데크 다시 쓰기 (고친 내용 버림)', en: 'Write the deck again (drop edits)' },
          { value: 'save', ko: '데크 파일 저장', en: 'Save the deck files' },
          { value: 'run', ko: '해석기 실행 (데스크톱)', en: 'Run the solver (desktop)' },
          { value: 'read', ko: '결과 파일 읽기', en: 'Read a results file' },
          { value: 'close', ko: '닫기', en: 'Close' },
        ] },
      ],
      okLabel: { ko: '진행', en: 'Go' },
    });
    if (!v) return null;
    if (typeof v.text === 'string' && deck.files[file] != null) deck.files[file] = v.text;
    file = deck.files[v.file] != null ? v.file : file;
    if (v.step === 'close') return ext;
    if (v.step === 'write') { deck = await deckOf(app, ext, { fresh: true }); file = Object.keys(deck.files).includes(file) ? file : Object.keys(deck.files)[0]; }
    else if (v.step === 'save') { for (const [name, text] of Object.entries(deck.files)) await app.saveFile?.(name, text, 'text/plain', name.split('.').pop()); }
    else if (v.step === 'run') await runExternal(app, ext);
    else if (v.step === 'read') {
      const files = await app.openFiles?.({ accept: '.frd,.f06,.txt,.vtu', multiple: true });
      if (files?.length) await readBack(app, ext, deck, await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))));
    }
  }
  return ext;
}

// ───────────────────────── commands: conditions, materials, constants

const faceProps = (app) => ({ References: pickedRefs(app) });
function axisProps(app) {
  const refs = pickedRefs(app);
  const c = cylinderOfRefs(refs, (n) => app.doc().results.get(n)?.shape ?? null);
  return { References: refs, ...(c ? { Center: c.center.map((x) => Number(x.toFixed(6))), Axis: c.axis.map((x) => Number(x.toFixed(6))), Diameter: Number((2 * c.radius).toFixed(6)) } : {}) };
}

const CONDITION_COMMANDS = [
  ['fem.bearing', 'fem.bearing', 'femBearing', '베어링 지지', 'Bearing support', '원통 면을 베어링으로 받칩니다: 반경·축 방향을 막고 회전은 자유 (자유단이면 축 방향도 자유). 베어링 하중도 줄 수 있습니다.', 'Supports a cylindrical face in a bearing: radial and axial held, free to turn (a floating bearing frees the axis). A bearing load can be given too.', faceProps],
  ['fem.gear', 'fem.gear', 'femGear', '기어 하중', 'Gear load', '토크·피치 지름·압력각·나선각으로 이 끝 힘(접선·반경·축)을 구해 기어 면에 강체처럼 겁니다.', 'The tooth force (tangential, radial, axial) from torque, pitch diameter, pressure and helix angle, carried rigidly by the gear face.', axisProps],
  ['fem.pulley', 'fem.pulley', 'femPulley', '풀리 하중', 'Pulley load', '토크·지름·축간 거리·마찰로 벨트 장력(긴장측·이완측)을 구해 풀리 면에 겁니다.', 'The belt tensions (tight and slack side) from torque, diameters, centre distance and friction, on the pulley face.', axisProps],
  ['fem.rigidBody', 'fem.rigidBody', 'femRigidBody', '강체 연결', 'Rigid body', '고른 면을 떨어진 기준점에 강체로 잇습니다: 기준점의 힘·모멘트, 또는 변위·회전.', 'Ties the picked faces rigidly to a remote reference point: a force and moment there, or its displacement and rotation.', faceProps],
  ['fem.initialFlowVelocity', 'fem.initialFlowVelocity', 'femInitialFlowVelocity', '초기 유속', 'Initial flow velocity', '과도 유동이 시작할 때의 유속입니다.', 'The velocity a transient flow starts from.', () => ({})],
  ['fem.initialPressure', 'fem.initialPressure', 'femInitialPressure', '초기 압력', 'Initial pressure', '과도 유동이 시작할 때의 압력입니다.', 'The pressure a transient flow starts from.', () => ({})],
  ['fem.magnetization', 'fem.magnetization', 'femMagnetization', '자화 (영구 자석)', 'Magnetization', '고른 몸체를 영구 자석으로: 자화 크기·방향과 되돌림 투자율 (3D 정자기; 2D 면에서는 보자력).', 'Makes the picked bodies permanent magnets: magnetisation, direction and recoil permeability (3D magnetostatics; on 2D faces a coercivity).', (app) => ({ References: shapesSelected(app).map((obj) => ({ obj, subs: [] })) })],
  ['fem.eddyRegion', 'fem.eddyRegion', 'femEddyRegion', '도체·코일 영역 (3D 와전류)', 'Conductor or coil region', '3D 와전류 해석: 공기 몸체 안의 상자·구·원통(또는 몸체 전체)에 전기 전도율과 비투자율, 코일 전류 밀도를 줍니다.', '3D eddy currents: gives a box, sphere or cylinder inside the air body (or a whole body) a conductivity, a relative permeability and a coil current density.', (app) => ({ References: shapesSelected(app).map((obj) => ({ obj, subs: [] })) })],
  ['fem.appliedMagneticField', 'fem.appliedMagneticField', 'femAppliedField', '외부 자기장 (3D 와전류)', 'Applied magnetic field', '3D 와전류 해석: 진동수로 변하는 고른 외부 자기장 B₀ 를 바깥 경계에 줍니다.', '3D eddy currents: a uniform applied field B₀, alternating at the solver frequency, on the outer boundary.', () => ({})],
  ['fem.fluidSection', 'fem.fluidSection', 'femFluidSection', '1D 유체 구간', 'Fluid section (1D)', '선(모서리)을 1D 배관 구간으로: 관·굽은 관·오리피스·밸브·노즐·입구·출구.', 'Makes lines (edges) 1D pipe sections: pipe, bend, orifice, valve, nozzle, entrance, exit.', (app) => ({ References: [...pickedRefs(app, /^Edge\d+$/), ...shapesSelected(app).filter((n) => !app.selection().some((s) => s.obj === n && s.sub)).map((obj) => ({ obj, subs: [] }))] })],
  ['fem.fluidBoundary', 'fem.fluidBoundary', 'femFluidBoundary', '1D 유체 경계', 'Fluid boundary (1D)', '배관망 끝점의 압력·유량 또는 막힘입니다.', 'A pressure, flow rate or closed end at a network end point.', (app) => ({ References: pickedRefs(app, /^(Vertex|Edge)\d+$/) })],
  ['fem.constantVacuumPermittivity', 'fem.constantVacuumPermittivity', 'femVacuumPermittivity', '진공 유전율 상수', 'Vacuum permittivity constant', '정전기·전기력 해석에 쓰는 진공 유전율 ε₀ 값입니다 (외부 케이스에도 씀).', 'The vacuum permittivity ε₀ the electrostatic and electric force analyses use (written to external cases too).', () => ({})],
  ['fem.materialReinforced', 'fem.materialReinforced', 'femMaterialReinforced', '보강 재료 (철근 콘크리트)', 'Reinforced material', '바탕 재료(콘크리트)와 방향별 철근비로 혼합한 재료입니다.', 'A matrix (concrete) with reinforcement ratios per direction, mixed into one material.', (app) => ({ References: shapesSelected(app) })],
  ['fem.meshBoundaryLayer', 'fem.meshBoundaryLayer', 'femMeshBoundaryLayer', '경계층 메시', 'Mesh boundary layer', '고른 면에 프리즘 경계층을 쌓습니다: 첫 층 두께에서 층마다 증가율만큼 두꺼워집니다 (프리즘마다 사면체 3개).', 'Builds prism boundary layers on the picked faces: a first layer thickness growing by the rate per layer (each prism split into 3 tetrahedra).', faceProps],
];
for (const [id, type, icon, ko, en, tipKo, tipEn, props] of CONDITION_COMMANDS) {
  defineCommand(id, { icon, ko, en, tipKo, tipEn, enabled: (app) => app.hasDoc(), run: (app) => createMember(app, type, props(app)) });
}

defineCommand('fem.materialNonlinear', {
  icon: 'femMaterialNonlinear', ko: '비선형 재료', en: 'Nonlinear material',
  tipKo: '고체 재료에 비선형 거동을 더합니다: 응력-소성 변형률 점들의 다중 선형 소성, 또는 네오-후크 초탄성.', tipEn: 'Adds nonlinear behaviour to a solid material: multilinear plasticity from stress – plastic strain points, or neo-Hookean hyperelasticity.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const a = await ensureAnalysis(app);
    const base = app.selectedObjects().find((n) => app.doc().get(n)?.type === 'fem.material') ?? membersOf(app.doc(), a).materials.find((m) => m.type === 'fem.material')?.name ?? null;
    return createMember(app, 'fem.materialNonlinear', { LinkedMaterial: base });
  },
});

// ───────────────────────── commands: analysis types

const solverOf = (app) => { const a = activeAnalysis(app); return a ? membersOf(app.doc(), a).solvers.at(-1) : null; };
async function setSolver(app, id, kind, extra = {}) {
  const a = await ensureAnalysis(app);
  const name = await app.transact(id, (doc) => {
    const s = membersOf(doc, a).solvers.at(-1);
    if (s) { doc.setProp(s.name, 'AnalysisType', kind); for (const [k, v] of Object.entries(extra)) doc.setProp(s.name, k, v); return s.name; }
    return addMember(doc, a, 'fem.solver', { AnalysisType: kind, ...extra });
  });
  await app.recompute?.();
  return name;
}
for (const [id, kind, icon, ko, en, tipKo, tipEn] of [
  ['fem.solverElectricForce', 'Electric force', 'femSolverElectricForce', '전기력 해석', 'Electric force analysis', '정전기를 푼 뒤 각 전위 조건(전극) 면에 걸리는 정전기력(맥스웰 응력)을 구합니다.', 'Solves electrostatics, then the electric force (Maxwell stress) on the faces of each potential condition (electrode).'],
  ['fem.solverMagnetic3d', 'Magnetostatic 3D', 'femSolverMagnetic3d', '정자기 해석 (3D)', 'Magnetostatic analysis (3D)', '영구 자석(자화 조건)이 만드는 3D 자기장: 자속 밀도와 자기장 세기, 자기 에너지.', 'The 3D field of permanent magnets (magnetization conditions): flux density, field strength and magnetic energy.'],
  ['fem.solverMagnetodynamic2d', 'Magnetodynamic 2D', 'femSolverMagnetodynamic2d', '자기 동역학 해석 (2D 조화)', 'Magnetodynamic analysis (2D harmonic)', '2D 면에 교류 전류(진동수)를 흘려 자속 밀도, 맴돌이 전류, 표피 깊이와 손실을 구합니다.', 'Alternating current (a frequency) in a 2D face: flux density, eddy currents, skin depth and losses.'],
  ['fem.solverTransientFlow', 'Transient flow', 'femSolverTransientFlow', '과도 유동 해석', 'Transient flow analysis', '초기 유속·압력에서 시간 단계마다 점성 유동을 풉니다 (시간에 따른 최대 유속).', 'Steps a viscous flow through time from its initial velocity and pressure (the largest velocity over time).'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn, enabled: (app) => app.hasDoc(),
    checked: (app) => app.hasDoc() && solverOf(app)?.props.AnalysisType === kind,
    run: (app) => setSolver(app, id, kind),
  });
}

defineCommand('fem.solverDeformation', {
  icon: 'femSolverDeformation', ko: '큰 변형 해석 (초탄성)', en: 'Large deformation (hyperelastic)',
  tipKo: '비선형 해석을 큰 변형으로 두고, 비선형 재료가 없으면 네오-후크 초탄성 재료를 더합니다 (고무 같은 재료).', tipEn: 'Sets a nonlinear large-deflection analysis and adds a neo-Hookean hyperelastic material when there is no nonlinear one (rubber-like materials).',
  enabled: (app) => app.hasDoc(),
  checked: (app) => { if (!app.hasDoc()) return false; const a = activeAnalysis(app); return Boolean(a) && solverOf(app)?.props.AnalysisType === 'Nonlinear' && membersOf(app.doc(), a).materials.some((m) => m.type === 'fem.materialNonlinear' && m.props.Model === 'Neo-Hookean'); },
  run: async (app) => {
    const name = await setSolver(app, 'fem.solverDeformation', 'Nonlinear', { LargeDeflection: true });
    const a = activeAnalysis(app), doc = app.doc();
    if (!membersOf(doc, a).materials.some((m) => m.type === 'fem.materialNonlinear')) {
      const base = membersOf(doc, a).materials.find((m) => m.type === 'fem.material')?.name ?? null;
      await app.transact('fem.materialNonlinear', (d) => addMember(d, a, 'fem.materialNonlinear', { LinkedMaterial: base, Model: 'Neo-Hookean' }));
    }
    return name;
  },
});

// ───────────────────────── commands: external solvers and job control

for (const [id, format, icon, ko, en, tipKo, tipEn] of [
  ['fem.solverExtStructural', 'Structural deck (.inp)', 'femSolverExtStructural', '외부 구조 해석기 (.inp)', 'External structural solver (.inp)', '해석을 외부 구조 해석기의 입력 데크(.inp)로 씁니다: 정적·고유 진동수·좌굴·열·비선형. 설치된 프로그램이 있으면 데스크톱에서 실행하고 결과(.frd)를 읽습니다.', 'Writes the analysis as an input deck (.inp) for an external structural solver: static, frequency, buckling, heat, nonlinear. With the program installed the desktop build runs it and reads the answer (.frd).'],
  ['fem.solverExtMultiphysics', 'Multiphysics case (.sif)', 'femSolverExtMultiphysics', '외부 다중 물리 해석기 (.sif)', 'External multiphysics solver (.sif)', '해석을 다중 물리 케이스(.sif)와 메시 파일로 씁니다: 탄성·열·정전기·전기력·유동(나비에-스토크스)·자기 동역학·플럭스. 결과는 VTU 로 읽습니다.', 'Writes a multiphysics case (.sif) with its mesh files: elasticity, heat, electrostatics, electric force, flow (Navier–Stokes), magnetodynamics, flux. Answers are read as VTU.'],
  ['fem.solverExtBulk', 'Bulk data deck (.bdf)', 'femSolverExtBulk', '외부 벌크 데이터 해석기 (.bdf)', 'External bulk data solver (.bdf)', '선형 정적·고유 진동수 벌크 데이터 데크(.bdf)를 씁니다. 결과 목록(.f06)의 변위를 읽습니다.', 'Writes a linear static or modal bulk data deck (.bdf); reads the displacements of its listing (.f06).'],
  ['fem.solverExtCompact', 'Compact text decks', 'femSolverExtCompact', '외부 간결 데크 해석기 (텍스트 파일)', 'External compact deck solver (text files)', '간결한 텍스트 데크(z88i1·i2·i5·재료 파일)를 씁니다. 결과(z88o2.txt)의 변위를 읽습니다.', 'Writes the compact text decks (z88i1, i2, i5, material files); reads the displacements of the answer (z88o2.txt).'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn, enabled: (app) => app.hasDoc(),
    run: async (app) => {
      const ext = await externalOf(app, format);
      if (app.doc().get(ext)?.props.Format !== format) await app.transact(id, (d) => d.setProp(ext, 'Format', format));
      await app.recompute?.();
      app.select?.([ext]);
      app.openTask?.(ext);
      return ext;
    },
  });
}

defineCommand('fem.solverExtTools', {
  icon: 'femSolverExtTools', ko: '외부 구조 해석 한 번에', en: 'External structural solve in one step',
  tipKo: '입력 데크(.inp)를 쓰고, 데스크톱에서는 설치된 해석기로 풀어 결과를 바로 읽습니다 (웹에서는 데크를 저장).', tipEn: 'Writes the input deck (.inp) and, in the desktop build, solves it with the installed program and reads the answer straight back (on the web: saves the deck).',
  enabled: (app) => app.hasDoc() && Boolean(activeAnalysis(app)),
  run: async (app) => {
    const ext = await externalOf(app, 'Structural deck (.inp)');
    try {
      if (isDesktop()) return await runExternal(app, ext);
      const deck = await deckOf(app, ext, { fresh: true });
      for (const [name, text] of Object.entries(deck.files)) await app.saveFile?.(name, text, 'text/plain', name.split('.').pop());
      return ext;
    } catch (error) { app.notify?.('error', error?.code === 'deck.solidOnly' ? T(app, '외부 데크는 3D 고체 메시만 씁니다.', 'External decks are written for 3D solid meshes only.') : femErrorText(error, isKo(app))); return null; }
  },
});

defineCommand('fem.solverControl', {
  icon: 'femSolverControl', ko: '해석 작업 관리', en: 'Solver job control',
  tipKo: '외부 해석기의 입력 데크를 파일별로 보고 고치고, 다시 쓰고, 저장하고, 실행하고(데스크톱), 결과 파일을 읽습니다.', tipEn: 'Shows and edits the external solver’s deck file by file, writes it again, saves it, runs it (desktop) and reads the results file.',
  enabled: (app) => app.hasDoc() && Boolean(activeAnalysis(app)),
  run: async (app) => jobControl(app, await externalOf(app)),
});

defineCommand('fem.solverMagnetodynamic', {
  icon: 'femSolverMagnetodynamic3d', ko: '자기 동역학 해석 (3D 와전류)', en: 'Magnetodynamic analysis (3D eddy currents)',
  tipKo: '3D 조화 와전류: 외부 자기장과 코일 전류가 진동수로 변할 때 도체 영역의 자속 밀도, 와전류 밀도, 손실과 표피 깊이를 구합니다 (변 요소). 다중 물리 케이스(.sif)로도 쓸 수 있습니다.', tipEn: '3D harmonic eddy currents: with an applied field and coil currents alternating at the frequency, the flux density, eddy-current density, losses and skin depth in the conductor regions (edge elements). Can also be written as a multiphysics case (.sif).',
  enabled: (app) => app.hasDoc(),
  checked: (app) => app.hasDoc() && solverOf(app)?.props.AnalysisType === 'Magnetodynamic 3D',
  run: (app) => setSolver(app, 'fem.solverMagnetodynamic', 'Magnetodynamic 3D'),
});

// ───────────────────────── commands: 1D networks

/** Solves a pipe network and writes the answers to the sections and boundaries; returns the solve. */
export async function solveNetworkOf(app) {
  const doc = app.doc(), a = activeAnalysis(app);
  const net = gatherNetwork(doc, a && (doc.get(a).props.Group ?? []).some((n) => doc.get(n)?.type === 'fem.fluidSection') ? a : null, app.R?.() ?? doc.kernel?.());
  if (!net.sections.length) { app.notify?.('warning', T(app, '1D 유체 구간이 없습니다.', 'There are no 1D fluid sections.')); return null; }
  const r = solveNetwork(net);
  if (r.error === 'no-pressure') { app.notify?.('warning', T(app, '압력을 정한 경계가 하나는 있어야 합니다.', 'At least one boundary must set a pressure.')); return r; }
  if (r.error === 'singular') { app.notify?.('error', T(app, '배관망이 끊겨 있거나 경계가 모자랍니다.', 'The network is broken or lacks boundaries.')); return r; }
  await app.transact('fem.solveNetwork', (d) => {
    const by = new Map();
    net.owners.forEach((name, k) => { const x = by.get(name) ?? { q: 0, v: 0, dp: 0, re: 0 }; if (Math.abs(r.flows[k]) >= Math.abs(x.q)) Object.assign(x, { q: r.flows[k], v: r.velocities[k], re: r.reynolds[k] }); x.dp += r.losses[k]; by.set(name, x); });
    for (const [name, x] of by) { d.setProp(name, 'FlowRate', Number((x.q * 60000).toPrecision(6))); d.setProp(name, 'Velocity', Number(x.v.toPrecision(6))); d.setProp(name, 'PressureLoss', Number(x.dp.toPrecision(6))); d.setProp(name, 'Reynolds', Number(x.re.toPrecision(6))); }
    net.bOwners.forEach((name, k) => {
      const j = net.boundaries[k].junction;
      let q = 0; net.sections.forEach((s, i) => { if (s.a === j) q += r.flows[i]; if (s.b === j) q -= r.flows[i]; });
      d.setProp(name, 'ResultPressure', Number(r.pressures[j].toPrecision(6))); d.setProp(name, 'ResultFlow', Number((q * 60000).toPrecision(6)));
    });
  });
  await app.recompute?.();
  app.report?.(T(app, `── 1D 배관망: 구간 ${net.sections.length}, 접점 ${net.junctions.length}, 반복 ${r.iterations}`, `── 1D network: ${net.sections.length} sections, ${net.junctions.length} junctions, ${r.iterations} iterations`));
  net.sections.forEach((s, k) => app.report?.(`${s.name}: Q ${formatValue(r.flows[k] * 60000)} L/min · v ${formatValue(r.velocities[k])} m/s · Δp ${formatValue(r.losses[k])} Pa · Re ${formatValue(r.reynolds[k])}`));
  const total = net.boundaries.filter((b) => b.pressure != null).reduce((s, b) => { let q = 0; net.sections.forEach((x, i) => { if (x.a === b.junction) q += r.flows[i]; if (x.b === b.junction) q -= r.flows[i]; }); return s + Math.max(0, q); }, 0);
  app.notify?.(r.ok ? 'success' : 'warning', T(app, `배관망 유량 ${formatValue(total * 60000)} L/min${r.ok ? '' : ' (수렴 안 됨)'}`, `Network flow ${formatValue(total * 60000)} L/min${r.ok ? '' : ' (not converged)'}`));
  return r;
}
defineCommand('fem.solveNetwork', {
  icon: 'femSolveNetwork', ko: '1D 배관망 풀기', en: 'Solve the 1D network',
  tipKo: '1D 유체 구간과 경계로 이뤄진 배관망의 유량·유속·압력 손실·접점 압력을 풉니다 (다르시-바이스바흐와 부차 손실).', tipEn: 'Solves the pipe network of 1D fluid sections and boundaries: flow rates, velocities, pressure losses and junction pressures (Darcy–Weisbach and minor losses).',
  enabled: (app) => app.hasDoc() && app.doc().list().some((o) => o.type === 'fem.fluidSection'),
  run: (app) => solveNetworkOf(app),
});

// ───────────────────────── commands: meshing

defineCommand('fem.meshFineness', {
  icon: 'femMeshFineness', ko: '세밀도로 메시 만들기', en: 'Mesh by fineness',
  tipKo: '고른 모양에 세밀도 프리셋(매우 거칠게 … 매우 곱게), 크기 증가율, 곡면 한 바퀴의 요소 수, 2차 요소와 모양 다듬기로 FEM 메시를 만듭니다.', tipEn: 'Meshes the selected shape with a fineness preset (very coarse … very fine), a growth rate, elements per curved-face turn, second order and optimisation.',
  enabled: (app) => app.hasDoc() && shapesSelected(app).length >= 1,
  run: async (app) => { let last = null; for (const n of shapesSelected(app)) last = await createMember(app, 'fem.mesh', { Source: n, Fineness: 'Moderate', CurvatureSegments: 12 }, { task: shapesSelected(app).length === 1 }); return last; },
});
defineCommand('fem.meshSizeField', {
  icon: 'femMeshSizeField', ko: '크기 범위로 메시 만들기', en: 'Mesh by size range',
  tipKo: '고른 모양에 최소·최대 요소 크기, 크기 증가율, 1차·2차 요소와 모양 다듬기로 FEM 메시를 만듭니다 (세분 영역·경계층과 함께).', tipEn: 'Meshes the selected shape between a minimum and maximum element size with a growth rate, first or second order and optimisation (with refinements and boundary layers).',
  enabled: (app) => app.hasDoc() && shapesSelected(app).length >= 1,
  run: async (app) => {
    let last = null;
    for (const n of shapesSelected(app)) {
      let D = 100; try { const [lo, hi] = app.doc().results.get(n).shape.boundingBox.bounds; D = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]); } catch { D = 100; }
      last = await createMember(app, 'fem.mesh', { Source: n, MaxSize: Number((D / 12).toPrecision(3)), MinSize: Number((D / 120).toPrecision(3)), GrowthRate: 0.3 }, { task: shapesSelected(app).length === 1 });
    }
    return last;
  },
});
defineCommand('fem.meshClear', {
  icon: 'femMeshClear', ko: 'FEM 메시 지우기', en: 'Clear FEM mesh',
  tipKo: '만든 메시(절점·요소 선)를 지우고 메시 설정은 남깁니다.', tipEn: 'Clears the generated mesh (nodes and element lines) and keeps the mesh settings.',
  enabled: (app) => app.hasDoc() && app.doc().list().some((o) => o.type === 'fem.mesh' && o.props.Preview),
  run: async (app) => {
    const doc = app.doc(), a = activeAnalysis(app);
    const sel = app.selectedObjects().filter((n) => doc.get(n)?.type === 'fem.mesh');
    const list = sel.length ? sel : (a ? membersOf(doc, a).meshes.map((m) => m.name) : doc.ofType('fem.mesh').map((m) => m.name));
    await app.transact('fem.meshClear', (d) => { for (const n of list) { d.setProp(n, 'Preview', null); d.setProp(n, 'Info', ''); } });
    await app.recompute?.();
    app.notify?.('info', T(app, `메시 ${list.length}개를 지웠습니다.`, `Cleared ${list.length} mesh(es).`));
    return list;
  },
});

/** The boundary triangles of a model's corner tetrahedra (erased elements left out). */
export function modelSurface(model, erase = new Set()) {
  const npe = model.npe, count = new Map(), FACES = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [0, 3, 2]];
  for (let e = 0; e < model.ne; e++) {
    if (erase.has(e)) continue;
    for (const f of FACES) { const t = f.map((i) => model.elements[npe * e + i]); const key = [...t].sort((x, y) => x - y).join('_'); count.set(key, count.has(key) ? null : t); }
  }
  const used = new Map(), V = [], Tr = [];
  const id = (n) => { let k = used.get(n); if (k === undefined) { k = V.length / 3; used.set(n, k); V.push(model.nodes[3 * n], model.nodes[3 * n + 1], model.nodes[3 * n + 2]); } return k; };
  for (const t of count.values()) if (t) Tr.push(...t.map(id));
  return { vertices: V, triangles: Tr };
}
defineCommand('fem.mesh2mesh', {
  icon: 'femMesh2Mesh', ko: 'FEM 메시를 표면 메시로', en: 'FEM mesh to mesh',
  tipKo: 'FEM 메시(지운 요소 제외)의 겉면, 또는 결과의 색칠된(변형된) 겉면을 메시 워크벤치의 표면 메시로 만듭니다.', tipEn: 'Turns the outer surface of the FEM mesh (erased elements left out), or a result’s coloured (deformed) surface, into a surface mesh of the Mesh workbench.',
  enabled: (app) => app.hasDoc() && (Boolean(activeAnalysis(app)) || app.doc().list().some((o) => o.type === 'fem.result')),
  run: async (app) => {
    const doc = app.doc();
    const sel = app.selectedObjects().find((n) => doc.get(n)?.type === 'fem.result');
    let mesh, label;
    if (sel) {
      const o = doc.get(sel);
      mesh = resultDisplay(o.props.Data, o.props, isKo(app) ? 'ko' : 'en').mesh;
      label = `${o.label} mesh`;
    } else {
      const a = activeAnalysis(app);
      if (!a) return null;
      await app.recompute?.();
      try {
        const study = gatherStudy(doc, a, (n) => doc.results.get(n)?.shape ?? null, app.R?.() ?? doc.kernel?.());
        const model = meshStudy(study);
        mesh = modelSurface(model, setsOf(doc, a, study, model).erase);
      } catch (error) { app.notify?.('error', femErrorText(error, isKo(app))); return null; }
      label = `${doc.get(a).label} FEM mesh`;
    }
    const name = await app.transact('fem.mesh2mesh', (d) => d.addObject('mesh.feature', { label, props: { Mesh: packMesh({ vertices: mesh.vertices, triangles: mesh.triangles, ...(mesh.colors?.length ? { colors: mesh.colors } : {}) }), Source: label } }).name);
    await app.recompute?.();
    app.select?.([name]);
    app.notify?.('success', T(app, `표면 메시: 삼각형 ${mesh.triangles.length / 3}개`, `Surface mesh: ${mesh.triangles.length / 3} triangles`));
    return name;
  },
});

// ───────────────────────── commands: node and element sets

function selectionBox(app) {
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const doc = app.doc();
  const names = shapesSelected(app).length ? shapesSelected(app) : doc.list().filter((o) => doc.results.get(o.name)?.shape && !o.type.startsWith('fem.')).map((o) => o.name);
  for (const n of names) { try { const [a, b] = doc.results.get(n).shape.boundingBox.bounds; lo = lo.map((x, k) => Math.min(x, a[k])); hi = hi.map((x, k) => Math.max(x, b[k])); } catch { /* no box */ } }
  if (!Number.isFinite(lo[0])) return { min: [0, 0, 0], max: [10, 10, 10] };
  const mid = lo.map((x, k) => (x + hi[k]) / 2), r = (x) => Number(x.toPrecision(6));
  // Half the box along its longest side: a region to start from.
  const k = [0, 1, 2].reduce((b, i) => (hi[i] - lo[i] > hi[b] - lo[b] ? i : b), 0);
  return { min: lo.map(r), max: hi.map((x, i) => r(i === k ? mid[i] : x)) };
}
defineCommand('fem.createNodesSet', {
  icon: 'femNodesSet', ko: '절점 집합 (상자·구)', en: 'Node set (box, sphere)',
  tipKo: '상자나 구 안의 메시 절점을 이름 붙은 집합으로 만듭니다 (외부 데크에 NSET 으로).', tipEn: 'Makes the mesh nodes inside a box or sphere a named set (written to external decks).',
  enabled: (app) => app.hasDoc(),
  run: (app) => { const b = selectionBox(app); return createMember(app, 'fem.nodeSet', { Mode: 'Box', BoxMin: b.min, BoxMax: b.max }); },
});
defineCommand('fem.createElementsSet', {
  icon: 'femEraseElements', ko: '요소 지우기 (상자·구)', en: 'Erase elements (box, sphere)',
  tipKo: '상자나 구 안의 요소를 지울 요소로 표시합니다: 외부 데크와 메시 변환에서 빠집니다 (끄면 요소 집합).', tipEn: 'Marks the elements inside a box or sphere as erased: they leave external decks and mesh conversion (untick for an element set).',
  enabled: (app) => app.hasDoc(),
  run: (app) => { const b = selectionBox(app); return createMember(app, 'fem.elementSet', { Mode: 'Box', BoxMin: b.min, BoxMax: b.max, Erase: true }); },
});
async function polygonSet(app, type) {
  const v = await app.form({
    ko: '다각형으로 고르기', en: 'Pick by polygon', icon: type === 'fem.nodeSet' ? 'femNodeSetPolygon' : 'femElementSetPolygon',
    fields: [{ key: 'note', kind: 'note', ko: '보는 방향으로 모델 위에 다각형 꼭짓점을 차례로 찍습니다. 다각형을 보는 방향으로 쓸고 지나간 영역이 고른 곳입니다.', en: 'Click the polygon corners on the model in turn; the polygon swept along the view direction is the region.' },
      { key: 'corners', kind: 'int', ko: '꼭짓점 수', en: 'Corners', value: 4, min: 3, max: 16 }],
  });
  if (!v) return null;
  const n = Math.max(3, Math.min(16, Math.round(num(v.corners, 4))));
  const picked = await app.pickModelPoints?.(n, { message: T(app, `다각형 꼭짓점 ${n}개를 모델 위에 찍으세요 (Esc: 취소).`, `Click ${n} polygon corners on the model (Esc: cancel).`) });
  if (!picked?.length || picked.length < 3) return null;
  const dir = app.viewport?.cameraState?.()?.dir ?? [0, 0, 1];
  return createMember(app, type, { Mode: 'Polygon', Points: picked.map((p) => p.point.map((x) => Number(Number(x).toPrecision(7)))), Direction: vec(Array.from(dir), [0, 0, 1]) });
}
defineCommand('fem.defineNodesSet', {
  icon: 'femNodeSetPolygon', ko: '절점 집합 (다각형)', en: 'Node set by polygon',
  tipKo: '보는 방향으로 모델 위에 그린 다각형 안의 절점을 집합으로 만듭니다.', tipEn: 'Makes the nodes inside a polygon drawn on the model (swept along the view) a set.',
  enabled: (app) => app.hasDoc(),
  run: (app) => polygonSet(app, 'fem.nodeSet'),
});
defineCommand('fem.defineElementsSet', {
  icon: 'femElementSetPolygon', ko: '요소 집합 (다각형)', en: 'Element set by polygon',
  tipKo: '보는 방향으로 모델 위에 그린 다각형 안의 요소를 집합으로 만듭니다 (영역별 재료·지우기).', tipEn: 'Makes the elements inside a polygon drawn on the model (swept along the view) a set (per-region materials, erasing).',
  enabled: (app) => app.hasDoc(),
  run: (app) => polygonSet(app, 'fem.elementSet'),
});

// ───────────────────────── commands: post-processing

const POST_GAP_COMMANDS = [
  ['fem.postBranch', 'fem.postBranch', 'femPostBranch', '파이프라인 가지', 'Pipeline branch', '결과에 가지를 두어 여러 필터를 그 아래에 나란히 겁니다 (필터의 결과를 가지로).', 'Puts a branch on a result so several filters hang side by side below it (a filter’s result: the branch).', () => ({}), hasResult],
  ['fem.postFunction', 'fem.postFunction', 'femPostFunction', '필터 함수', 'Filter function', '평면·구·원기둥·상자 함수 객체입니다: 영역 자르기와 함수 단면이 함께 씁니다.', 'A plane, sphere, cylinder or box function object that region clips and function cuts share.', (d, b) => ({ Center: b.center, Radius: Number((b.D / 4).toPrecision(3)), BoxMin: b.lo, BoxMax: b.center }), hasResult],
  ['fem.postClipRegion', 'fem.postClipRegion', 'femPostClipRegion', '영역으로 자르기', 'Region clip', '구·원기둥·상자·평면 영역으로 결과를 잘라 안(또는 밖)만 남깁니다 (요소 통째로도).', 'Clips the result by a sphere, cylinder, box or plane region, keeping the inside (or outside); whole elements too.', (d, b) => ({ Center: b.center, Radius: Number((b.D / 4).toPrecision(3)), BoxMin: b.lo, BoxMax: b.center }), hasVolume],
  ['fem.postCutFunction', 'fem.postCutFunction', 'femPostCutFunction', '함수 면으로 단면', 'Function cut', '구·원기둥·상자 면으로 자른 단면의 값을 보여 줍니다.', 'Shows the values on a sphere, cylinder or box surface cut through the part.', (d, b) => ({ Center: b.center, Radius: Number((b.D / 4).toPrecision(3)), BoxMin: b.lo, BoxMax: b.center }), hasVolume],
  ['fem.postLinearized', 'fem.postLinearized', 'femPostLinearized', '응력 선형화', 'Stress linearization', '벽을 가로지르는 선을 따라 값을 막·굽힘·피크로 나눕니다 (압력 용기 평가).', 'Splits a value along a line through a wall into membrane, bending and peak (pressure vessel assessment).', (d, b) => ({ Start: [b.center[0], b.center[1], b.lo[2]], End: [b.center[0], b.center[1], b.hi[2]] }), hasVolume],
  ['fem.postHistogram', 'fem.postHistogram', 'femPostHistogram', '히스토그램', 'Histogram', '결과 값의 분포를 구간별 절점 수로 셉니다 (그래프: 데이터 시각화).', 'Counts the result values per bin (the chart: data visualisation).', () => ({}), hasResult],
  ['fem.postTable', 'fem.postTable', 'femPostTable', '값 표', 'Value table', '절점 값의 표: 큰(또는 작은) 값부터 좌표와 함께 (보기·CSV: 데이터 시각화).', 'A table of node values, largest (or smallest) first with coordinates (view and CSV: data visualisation).', () => ({}), hasResult],
  ['fem.postFlux', 'fem.postFlux', 'femPostFlux', '플럭스', 'Flux', '온도나 전위의 기울기로 플럭스(열 유속·전기 변위·전류)를 계산해 색칠합니다.', 'Computes and colours the flux of a temperature or potential gradient (heat flux, electric displacement, current).', (d) => ({ Potential: d.volume?.fields?.['Electric potential'] ? 'Electric potential' : 'Temperature' }), hasVolume],
];
for (const [id, type, icon, ko, en, tipKo, tipEn, extra, enabled] of POST_GAP_COMMANDS) {
  defineCommand(id, { icon, ko, en, tipKo, tipEn, enabled, run: (app) => (type === 'fem.postFunction' || type === 'fem.postBranch' || type === 'fem.postFlux' ? createPostLoose(app, type, extra) : createPost(app, type, extra)) });
}
/** A post object without a result type (branches, functions, flux). */
async function createPostLoose(app, type, extra) {
  const doc = app.doc(), r = resultOf(app), data = dataOf(doc, r);
  const props = { ...(type === 'fem.postFunction' ? {} : { Result: r }), ...extra(data, boxOf(data)) };
  const a = analysisOf(doc, r);
  const name = await app.create(type, { props, task: true });
  if (name && a) await app.transact(`fem.add ${type}`, (d) => addToAnalysis(d, a, name));
  return name;
}

const VIS_TYPES = ['fem.postLine', 'fem.postHistogram', 'fem.postTable', 'fem.postLinearized'];
/** Shows the chart or table of a post object; returns the picture's HTML. */
export async function showVisualization(app, name) {
  const doc = app.doc(), o = doc.get(name), data = dataOf(doc, name), lang = isKo(app) ? 'ko' : 'en';
  if (!data) { app.notify?.('warning', femErrorText({ code: 'fem.noResult' }, isKo(app))); return null; }
  let html, csv = null;
  try {
    if (o.type === 'fem.postHistogram') html = histogramChart(data, o.props, lang);
    else if (o.type === 'fem.postTable') { html = tableHtml(data, o.props, lang); csv = tableCsv(data, o.props); }
    else if (o.type === 'fem.postLinearized') html = linearizedChart(data, o.props, lang);
    else { html = lineChart(data, o.props, lang); csv = lineCsv(data, o.props); }
  } catch (error) { app.notify?.('error', femErrorText(error, isKo(app))); return null; }
  const v = await app.form({
    ko: `데이터 시각화: ${o.label}`, en: `Data visualisation: ${o.label}`, icon: 'femDataVisualization', preview: html,
    fields: csv ? [{ key: 'csv', kind: 'bool', ko: 'CSV 파일로 저장', en: 'Save as a CSV file', value: false }] : [],
    okLabel: { ko: '닫기', en: 'Close' }, noCancel: true,
  });
  if (v?.csv && csv) await app.saveFile?.(`${o.label}.csv`, csv, 'text/csv', 'csv');
  return html;
}
defineCommand('fem.dataVisualization', {
  icon: 'femDataVisualization', ko: '데이터 시각화', en: 'Data visualisation',
  tipKo: '고른(또는 마지막) 선 값·히스토그램·값 표·응력 선형화를 그래프나 표로 보여 줍니다 (CSV 저장).', tipEn: 'Shows the selected (or last) line data, histogram, value table or stress linearization as a chart or table (CSV export).',
  enabled: (app) => app.hasDoc() && app.doc().list().some((o) => VIS_TYPES.includes(o.type)),
  run: (app) => {
    const doc = app.doc();
    const name = app.selectedObjects().find((n) => VIS_TYPES.includes(doc.get(n)?.type)) ?? doc.list().filter((o) => VIS_TYPES.includes(o.type)).at(-1)?.name;
    return name ? showVisualization(app, name) : null;
  },
});
defineCommand('fem.linearizedChart', {
  icon: 'femLinearizedChart', ko: '선형화 그래프', en: 'Linearization chart',
  tipKo: '응력 선형화의 전체·막+굽힘·막 값을 벽 두께 방향 그래프로 그립니다.', tipEn: 'Plots the total, membrane + bending and membrane values of a stress linearization through the wall.',
  enabled: (app) => app.hasDoc() && app.doc().list().some((o) => o.type === 'fem.postLinearized'),
  run: (app) => {
    const doc = app.doc();
    const name = app.selectedObjects().find((n) => doc.get(n)?.type === 'fem.postLinearized') ?? doc.ofType('fem.postLinearized').at(-1)?.name;
    return name ? showVisualization(app, name) : null;
  },
});

defineCommand('fem.clipFace', {
  icon: 'femClipFace', ko: '면에 자르기 평면', en: 'Clipping plane on face',
  tipKo: '고른 면의 평면(안쪽으로 깊이만큼)에 보기 자르기 평면을 둡니다. 면을 고르지 않고 실행하면 자르기를 끕니다.', tipEn: 'Places the view clipping plane on the picked face’s plane (moved inward by a depth). Run it with no face picked to turn clipping off.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const r = pickedRefs(app)[0];
    if (!r) { app.setSection?.(null); return null; }
    const face = subElement(app.doc().results.get(r.obj)?.shape, r.subs[0]);
    if (!face) return null;
    const p = xyz(face.pointOnSurface(0.5, 0.5)), n = unit(xyz(face.normalAt(face.pointOnSurface(0.5, 0.5))));
    const v = await app.form({ ko: '면에 자르기 평면', en: 'Clipping plane on face', icon: 'femClipFace', fields: [{ key: 'depth', kind: 'length', ko: '면에서 안쪽으로 깊이', en: 'Depth inward from the face', value: 0 }, { key: 'flip', kind: 'bool', ko: '반대쪽을 남김', en: 'Keep the other side', value: false }] });
    if (!v) return null;
    const m = v.flip ? n.map((x) => -x) : n;
    const offset = dot(m, p) - (v.flip ? -1 : 1) * num(v.depth);
    return app.setSection?.({ normal: m, offset });
  },
});

defineCommand('fem.examples', {
  icon: 'femExamples', ko: 'FEM 예제', en: 'FEM examples',
  tipKo: '해석 종류마다 완성된 예제(구조·열·전기·자기·유동·배관망·기계 요소·외부 데크·후처리)를 새 문서로 엽니다.', tipEn: 'Opens a finished example of each kind (structural, thermal, electric, magnetic, flow, pipe network, machine elements, external deck, post-processing) as a new document.',
  enabled: () => true,
  run: async (app) => {
    const ko = isKo(app);
    const desc = (e) => `<p><b>${esc(e[ko ? 'ko' : 'en'][0])}</b></p><p>${esc(e[ko ? 'ko' : 'en'][1])}</p>`;
    const v = await app.form({
      ko: 'FEM 예제', en: 'FEM examples', icon: 'femExamples',
      preview: `<div class="fem-examples">${FEM_EXAMPLES.map((e, i) => `<div>${i + 1}. ${desc(e)}</div>`).join('')}</div>`,
      fields: [
        { key: 'example', kind: 'enum', ko: '예제', en: 'Example', value: FEM_EXAMPLES[0].id, options: FEM_EXAMPLES.map((e, i) => ({ value: e.id, ko: `${i + 1}. ${e.ko[0]}`, en: `${i + 1}. ${e.en[0]}` })) },
        { key: 'solve', kind: 'bool', ko: '열고 나서 풀기', en: 'Solve after opening', value: false },
      ],
      okLabel: { ko: '열기', en: 'Open' },
    });
    if (!v) return null;
    const ex = FEM_EXAMPLES.find((e) => e.id === v.example) ?? FEM_EXAMPLES[0];
    await app.kernel?.();
    const doc = new CadDocument({ name: ex[ko ? 'ko' : 'en'][0] });
    doc.language = ko ? 'ko' : 'en';
    doc.kernel = app.R;
    let a;
    try { a = await buildExample(doc, ex.id, app.R?.()); } catch (error) { app.notify?.('error', String(error?.message ?? error)); return null; }
    doc.undoStack = []; doc.redoStack = [];
    if (app.addDocument) app.addDocument(doc);
    await app.recompute?.();
    app.syncScene?.({ fit: true });
    app.setView?.('iso');
    if (v.solve || ex.solve) {
      if (ex.id === 'pipe-network') await solveNetworkOf(app);
      else {
        const result = await COMMANDS.get('fem.solve').run(app);
        if (result && ex.after) { await app.transact('fem.example', (d) => ex.after(d, a, result)); await app.recompute?.(); }
      }
    }
    return a;
  },
});

// ───────────────────────── the workbench: menus and drop-downs grown (no wider toolbars)

export const FEM_GAP_GROUPS = {
  meshing: ['fem.meshFineness', 'fem.meshSizeField', 'fem.meshBoundaryLayer', 'fem.meshClear', 'fem.mesh2mesh', 'fem.createNodesSet', 'fem.defineNodesSet', 'fem.createElementsSet', 'fem.defineElementsSet',
    'fem.materialNonlinear', 'fem.materialReinforced', 'fem.constantVacuumPermittivity', 'fem.examples'],
  supports: ['fem.bearing', 'fem.rigidBody'],
  loads: ['fem.gear', 'fem.pulley'],
  electric: ['fem.magnetization', 'fem.eddyRegion', 'fem.appliedMagneticField'],
  flow: ['fem.initialFlowVelocity', 'fem.initialPressure', 'fem.fluidSection', 'fem.fluidBoundary', 'fem.solveNetwork'],
  solvers: ['fem.solverElectricForce', 'fem.solverMagnetic3d', 'fem.solverMagnetodynamic2d', 'fem.solverMagnetodynamic', 'fem.solverTransientFlow', 'fem.solverDeformation',
    'fem.solverExtStructural', 'fem.solverExtTools', 'fem.solverExtMultiphysics', 'fem.solverExtBulk', 'fem.solverExtCompact', 'fem.solverControl'],
  post: ['fem.postBranch', 'fem.postFunction', 'fem.postClipRegion', 'fem.postCutFunction', 'fem.postLinearized', 'fem.linearizedChart', 'fem.postHistogram', 'fem.postTable', 'fem.dataVisualization', 'fem.postFlux', 'fem.clipFace'],
};
const FLYOUT_ICONS = { meshing: 'femMesh2d', supports: 'femFixed', loads: 'femForce', electric: 'femElectricPotential', flow: 'femFlowVelocity', solvers: 'femSolverStatic', post: 'femPostClip' };
const MENU_ICONS = { meshing: 'femMesh', supports: 'femFixed', loads: 'femForce', electric: 'femElectricPotential', flow: 'femFlowVelocity', solvers: 'femSolverStatic', post: 'femPostClip' };

const wb = WORKBENCHES.get('fem');
if (wb && !wb.femGapsAdded) {
  wb.femGapsAdded = true;
  const flyouts = wb.toolbars.flatMap((t) => t.items).filter((it) => typeof it === 'object' && it.flyout);
  const subs = [];
  const visit = (items) => { for (const it of items ?? []) if (it?.sub) { subs.push(it.sub); visit(it.sub.items); } };
  for (const m of wb.menus ?? []) visit(m.items);
  for (const [group, ids] of Object.entries(FEM_GAP_GROUPS)) {
    const f = flyouts.find((x) => x.icon === FLYOUT_ICONS[group]);
    if (f) for (const id of ids) if (!f.flyout.includes(id)) f.flyout.push(id);
    const s = subs.find((x) => x.icon === MENU_ICONS[group]);
    if (s) for (const id of ids) if (!s.items.includes(id)) s.items.push(id);
  }
}

export const FEM_GAPS_LOADED = true;
