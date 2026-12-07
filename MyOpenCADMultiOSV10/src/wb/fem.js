// FEM workbench: finite element analysis — an analysis container with solid materials, constraints and loads, a
// tetrahedral mesh of each body (or beams on edges, shells on faces, a 2D mesh of a planar face), a solver (linear
// static, natural frequencies with or without prestress, linear buckling, steady and transient heat, thermal
// stress, nonlinear material and large deflection, harmonic response, electrostatics, current flow, viscous flow,
// 2D magnetostatics) and result objects coloured by any field, with a legend, a deformation scale, animation,
// post-processing (clips, cuts, contours, arrows, warp, lines with charts, probes, a calculator, combinations), a
// summary and CSV / VTK export. Meshes can be checked for quality and exchanged as INP, UNV, VTK or VTU files.
//
// The types live in fem-types.js and fem-more-types.js (post objects: fem-post.js), the gathering in fem-solve.js,
// the solving in fem-run.js (in the FEM worker; solvers: cad/fem), the pictures and tables in fem-results.js.
// Solving runs only on the 'fem.solve' command; the result object keeps the data, so a recompute only redraws.
import { defineCommand, defineWorkbench } from './registry.js';
import { tetMesh } from '../cad/fem/mesh.js';
import './fem-types.js';
import './fem-more-types.js';
import './fem-post.js';
import { shapeStamp } from './fem-types.js';
import { analysisOf, membersOf, solveAnalysis, surfaceOf, gatherStudy, runFemStudy, refsOf, CONSTRAINT_TYPES } from './fem-solve.js';
import { meshStudy, modelMeshData, resultMeshData } from './fem-run.js';
import { availableTypes, resultCsv, summaryLines, RESULT_TYPES, RESULT_NAMES, fieldOf, formatValue, headline, extent } from './fem-results.js';
import { lineChart, lineCsv } from './fem-post.js';
import { meshQuality } from '../cad/fem/quality.js';
import { meshFormats, meshFormatOf } from '../cad/fem/meshio.js';
import { materialObjectOf } from './material-lib.js';

export { solveAnalysis, analysisOf, membersOf } from './fem-solve.js';
export { resultDisplay, resultCsv, summaryLines, fieldOf } from './fem-results.js';

const isKo = (app) => (app.lang?.() ?? 'ko') === 'ko';
const T = (app, k, e) => (isKo(app) ? k : e);
const errorText = (error) => error?.detail || error?.message || String(error);

// ───────────────────────── document operations (used by the commands, tests and scripts)

/** Adds an object to an analysis's members. */
export function addToAnalysis(doc, analysis, name) {
  const a = doc.get(analysis);
  if (!a || (a.props.Group ?? []).includes(name)) return;
  doc.setProp(analysis, 'Group', [...(a.props.Group ?? []), name]);
}

/**
 * Makes an analysis: the container, a static solver and, for each shape given, a FEM mesh (and a solid material
 * when the shape has no material assigned). Returns the analysis name.
 */
export function makeAnalysis(doc, { shapes = [], solver = 'Static' } = {}) {
  const a = doc.addObject('fem.analysis').name;
  const add = (type, props = {}) => { const o = doc.addObject(type, { props }); addToAnalysis(doc, a, o.name); return o.name; };
  add('fem.solver', { AnalysisType: solver });
  if (shapes.some((n) => !materialObjectOf(doc, n))) add('fem.material', {});
  for (const n of shapes) add('fem.mesh', { Source: n });
  return a;
}

/** Adds a member object of a type to an analysis; returns its name. */
export function addMember(doc, analysis, type, props = {}) {
  const o = doc.addObject(type, { props });
  addToAnalysis(doc, analysis, o.name);
  return o.name;
}

/** Stores a solve's data in the analysis's result object (made when there is none); hides the meshed shapes. */
export function storeResult(doc, analysis, out) {
  const { results, meshes } = membersOf(doc, analysis);
  let name = results.find((r) => r.props.AnalysisKind === out.data.kind)?.name ?? results[results.length - 1]?.name;
  if (!name) name = addMember(doc, analysis, 'fem.result');
  const obj = doc.get(name);
  const types = availableTypes(out.data);
  const type = types.includes(obj.props.ResultType) ? obj.props.ResultType : types[0];
  doc.setProp(name, 'Data', out.data);
  doc.setProp(name, 'ResultType', type);
  doc.setProp(name, 'AnalysisKind', out.data.kind);
  doc.setProp(name, 'Summary', summaryLines(out.data, doc.language).join('\n'));
  if (out.data.modes?.length) doc.setProp(name, 'Mode', Math.max(1, Math.min(obj.props.Mode, out.data.modes.length)));
  if (out.data.frames?.length) doc.setProp(name, 'Frame', 0);
  for (const m of meshes) {
    if (m.props.Source && doc.get(m.props.Source)) doc.setView(m.props.Source, 'Visibility', false);
    doc.setView(m.name, 'Visibility', false);
  }
  doc.setView(name, 'Visibility', true);
  return name;
}

/** The tetrahedral mesh of a FEM mesh object's shape, as preview data { segments, stamp } and an info line. */
export function meshPreview(doc, meshName, R = doc.kernel?.()) {
  const m = doc.get(meshName);
  const shape = doc.results.get(m?.props.Source)?.shape;
  if (!shape) throw Object.assign(new Error('fem.noShape'), { code: 'fem.noShape' });
  const t = tetMesh(surfaceOf(shape), { size: m.props.ElementSize > 0 ? m.props.ElementSize : null, resolution: m.props.Resolution, order: m.props.SecondOrder ? 2 : 1, curved: m.props.Curved, recombine: Boolean(m.props.Recombine) });
  if (!t.ok) throw Object.assign(new Error(`fem.meshFailed: ${t.error}`), { code: 'fem.meshFailed', detail: t.error });
  const npf = t.faces.npf; const seen = new Set(); const segments = [];
  const r6 = (x) => Number(x.toPrecision(6));
  // The surface lines: the boundary quads of a recombined mesh, else the boundary triangles.
  const rq = t.recombined, nq = rq ? rq.quadFace.length : t.faces.nf, per = rq ? (rq.quadType === 'quad8' ? 8 : 4) : npf, corners = rq ? 4 : 3;
  const list = rq ? rq.quads : t.faces.nodes;
  for (let f = 0; f < nq && segments.length < 6 * 40000; f++) {
    const c = Array.from({ length: corners }, (_, k) => list[per * f + k]);
    for (let k = 0; k < corners; k++) {
      const a = c[k]; const b = c[(k + 1) % corners]; const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      segments.push(r6(t.nodes[3 * a]), r6(t.nodes[3 * a + 1]), r6(t.nodes[3 * a + 2]), r6(t.nodes[3 * b]), r6(t.nodes[3 * b + 1]), r6(t.nodes[3 * b + 2]));
    }
  }
  const info = { nodes: t.nn, elements: t.ne, order: t.order, size: t.size, quality: t.quality?.min ?? 0, ...(rq ? { hexes: rq.count } : {}) };
  return { preview: { segments, stamp: shapeStamp(R, shape) }, info };
}

const infoText = (info, ko) => (info.hexes
  ? (ko ? `절점 ${info.nodes}개 · ${info.order === 2 ? '2차' : '1차'} 육면체 ${info.hexes}개 (해석용 사면체 ${info.elements}개) · 요소 크기 ${formatValue(info.size / 2)} mm`
    : `${info.nodes} nodes · ${info.hexes} ${info.order === 2 ? 'second-order' : 'linear'} hexahedra (${info.elements} tetrahedra for solving) · element size ${formatValue(info.size / 2)} mm`)
  : ko
    ? `절점 ${info.nodes}개 · ${info.order === 2 ? '2차' : '1차'} 사면체 ${info.elements}개 · 요소 크기 ${formatValue(info.size)} mm`
    : `${info.nodes} nodes · ${info.elements} ${info.order === 2 ? 'second-order' : 'linear'} tetrahedra · element size ${formatValue(info.size)} mm`);

/** Messages for the solve and mesh errors. */
export function femErrorText(error, ko) {
  const code = error?.code ?? '';
  const d = String(error?.detail ?? '');
  const why = {
    'no-fixtures': ['고정 구속(또는 변위·대칭 구속)이 없습니다.', 'There is no fixed, displacement or symmetry constraint.'],
    'no-loads': ['하중(힘·압력·자중)이 없습니다.', 'There is no load (force, pressure or self weight).'],
    'no-temperature': ['온도나 대류 조건이 없습니다.', 'There is no temperature or convection condition.'],
    'not-converged': ['해가 수렴하지 않았습니다.', 'The solver did not converge.'],
    empty: ['모양이 닫힌 솔리드가 아닙니다.', 'The shape is not a closed solid.'],
    'no-potential': ['전위(전극) 조건이 없습니다.', 'There is no electric potential (electrode).'],
    'kind-not-2d': ['이 해석 종류는 2D 면에서 풀 수 없습니다 (정적·열-구조·점성 유동·정자기만).', 'This analysis type cannot run on a 2D face (static, thermo-mechanical, viscous flow and magnetostatic only).'],
    'mixed-static-only': ['보·셸과 고체를 함께 쓰는 모델은 정적 해석만 됩니다.', 'Models mixing beams or shells with solids run static analysis only.'],
    'kind-not-structural': ['보·셸 모델은 정적·고유 진동수·좌굴 해석만 됩니다.', 'Beam and shell models run static, frequency and buckling analyses only.'],
    'layer-too-thick': ['경계층 전체 두께가 그 자리의 요소보다 두꺼워 요소가 뒤집힙니다. 층 수나 두께를 줄이거나 요소를 키우세요.', 'The boundary layer is thicker than the elements there, so elements would turn inside out. Use fewer or thinner layers, or larger elements.'],
    'layer-corner': ['경계층 면이 다른 면과 만나는 모서리에서 층을 밀어낼 방향이 없습니다. 이웃 면도 함께 고르세요.', 'At a corner where the boundary layer meets other faces there is no direction to grow the layers. Pick the neighbouring faces too.'],
    'too-large': ['메시가 이 해석의 직접 풀이에 너무 큽니다. 요소 크기를 키우거나 공기 영역을 줄이세요.', 'The mesh is too large for this analysis’s direct solve. Use larger elements or a smaller air region.'],
    'no-eddy-source': ['외부 자기장이나 코일 전류가 없습니다.', 'There is no applied magnetic field or coil current.'],
    'needs-second-order': ['이 해석은 2차 요소가 필요합니다.', 'This analysis needs second-order elements.'],
    'no-boundary': ['면의 경계를 찾지 못했습니다.', 'The face’s boundary was not found.'],
    'no-flow-condition': ['유입 속도나 압력 조건이 없습니다.', 'There is no flow velocity or pressure condition.'],
  }[d];
  const msg = {
    'fem.noMesh': ['해석에 FEM 메시가 없습니다. 모양을 골라 FEM 메시를 추가하세요.', 'The analysis has no FEM mesh: select a shape and add an FEM mesh.'],
    'fem.noShape': [`메시할 모양이 없습니다${d ? `: ${d}` : ''}.`, `There is no shape to mesh${d ? `: ${d}` : ''}.`],
    'fem.meshFailed': ['메시를 만들 수 없습니다.', 'The mesh could not be made.'],
    'fem.solveFailed': ['해석할 수 없습니다.', 'The analysis could not be solved.'],
    'fem.noAnalysis': ['해석이 없습니다. 먼저 해석을 만드세요.', 'There is no analysis: make one first.'],
    'fem.noResult': ['결과가 없습니다. 먼저 해석을 실행하세요.', 'There is no result: run the analysis first.'],
    'fem.noVolume': ['이 결과에는 후처리할 메시가 없습니다.', 'This result has no mesh to post-process.'],
    'fem.noField': ['결과에 이 값이 없습니다', 'The result has no such field'],
    'fem.badExpression': ['수식이 잘못되었습니다', 'The expression is wrong'],
    'fem.meshMismatch': ['결과들의 메시가 다릅니다.', 'The results have different meshes.'],
    'fem.badFile': ['메시 파일을 읽을 수 없습니다.', 'The mesh file could not be read.'],
  }[code];
  const i = ko ? 0 : 1;
  if (msg) return `${msg[i]}${why ? ` ${why[i]}` : d && !msg[i].includes(d) ? ` (${d})` : ''}`;
  return errorText(error);
}

// ───────────────────────── the active analysis

/** The analysis of the selection, else the document's last one (or null). */
export function activeAnalysis(app) {
  const doc = app.doc();
  if (!doc) return null;
  for (const n of app.selectedObjects()) { const a = analysisOf(doc, n); if (a) return a; }
  return doc.ofType('fem.analysis').at(-1)?.name ?? null;
}

const shapesSelected = (app) => app.selectedObjects().filter((n) => app.hasShape(n) && !app.doc().get(n)?.type?.startsWith('fem.'));

/** Picked faces / edges grouped by object: [{ obj, subs }] (pattern: which sub-elements). */
function pickedRefs(app, pattern = /^Face\d+$/) {
  const map = new Map();
  for (const s of app.selection()) if (pattern.test(s.sub ?? '')) { if (!map.has(s.obj)) map.set(s.obj, []); map.get(s.obj).push(s.sub); }
  return [...map].map(([obj, subs]) => ({ obj, subs }));
}

/** Makes an analysis when the document has none (one undo step); returns the analysis. */
async function ensureAnalysis(app) {
  const a = activeAnalysis(app);
  if (a) return a;
  return app.transact('fem.analysis', (doc) => makeAnalysis(doc, { shapes: shapesSelected(app) }));
}

/** Adds a member to the active analysis through app.create (its task panel opens), then files it. */
async function createMember(app, type, props = {}, { task = true } = {}) {
  const a = await ensureAnalysis(app);
  const name = await app.create(type, { props, task });
  if (!name) return null;
  await app.transact(`fem.add ${type}`, (doc) => addToAnalysis(doc, a, name));
  return name;
}

// ───────────────────────── commands: model

defineCommand('fem.analysis', {
  icon: 'femAnalysis', ko: '해석 만들기', en: 'New analysis',
  tipKo: '해석 묶음을 만듭니다: 해석기, 고체 재료, 선택한 모양의 FEM 메시가 함께 들어갑니다.',
  tipEn: 'Makes an analysis container with a solver, a solid material and an FEM mesh of each selected shape.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const a = await app.transact('fem.analysis', (doc) => makeAnalysis(doc, { shapes: shapesSelected(app) }));
    await app.recompute?.();
    app.select?.([a]);
    if (!shapesSelected(app).length) app.notify?.('info', T(app, '해석을 만들었습니다. 모양을 골라 FEM 메시를 추가하세요.', 'Analysis made: select a shape and add an FEM mesh.'));
    return a;
  },
});

defineCommand('fem.materialSolid', {
  icon: 'femMaterial', ko: '고체 재료', en: 'Solid material',
  tipKo: '해석에 고체 재료를 넣습니다: 재료 워크벤치의 재료 객체, 라이브러리, 또는 직접 넣은 E·ν·ρ·항복 강도.',
  tipEn: 'Adds a solid material: a material object of the Material workbench, a library entry or your own E, ν, ρ and yield strength.',
  enabled: (app) => app.hasDoc(),
  run: (app) => {
    const mo = app.selectedObjects().find((n) => app.doc().get(n)?.type === 'mat.material');
    const bodies = shapesSelected(app);
    return createMember(app, 'fem.material', { ...(mo ? { Source: 'Material object', MaterialObject: mo } : {}), References: bodies });
  },
});

defineCommand('fem.mesh', {
  icon: 'femMesh', ko: 'FEM 메시', en: 'FEM mesh',
  tipKo: '선택한 모양을 사면체 요소로 나눌 설정을 해석에 넣습니다 (요소 크기, 2차 요소).',
  tipEn: 'Adds the tetrahedral mesh settings of the selected shape to the analysis (element size, second order).',
  enabled: (app) => app.hasDoc() && shapesSelected(app).length >= 1,
  run: async (app) => {
    let last = null;
    for (const n of shapesSelected(app)) last = await createMember(app, 'fem.mesh', { Source: n }, { task: shapesSelected(app).length === 1 });
    return last;
  },
});

defineCommand('fem.meshGenerate', {
  icon: 'femMeshGenerate', ko: '메시 생성', en: 'Generate mesh',
  tipKo: '해석의 FEM 메시를 만들어 요소 선을 보여 주고 절점·요소 수를 알립니다.',
  tipEn: 'Builds the analysis’s FEM meshes, shows their element lines and reports the node and element counts.',
  enabled: (app) => app.hasDoc() && Boolean(activeAnalysis(app)),
  run: async (app) => {
    const doc = app.doc();
    const a = activeAnalysis(app);
    const sel = app.selectedObjects().filter((n) => doc.get(n)?.type === 'fem.mesh');
    const meshes = sel.length ? sel : membersOf(doc, a).meshes.map((m) => m.name);
    if (!meshes.length) { app.notify?.('warning', femErrorText({ code: 'fem.noMesh' }, isKo(app))); return null; }
    await app.recompute?.();
    const made = [];
    for (const n of meshes) {
      try { made.push([n, meshPreview(doc, n, app.R?.() ?? doc.kernel?.())]); } catch (error) { app.notify?.('error', `${doc.get(n).label}: ${femErrorText(error, isKo(app))}`); }
    }
    await app.transact('fem.meshGenerate', (d) => { for (const [n, r] of made) { d.setProp(n, 'Preview', r.preview); d.setProp(n, 'Info', infoText(r.info, isKo(app))); d.setView(n, 'Visibility', true); } });
    await app.recompute?.();
    for (const [n, r] of made) app.report?.(`${doc.get(n).label}: ${infoText(r.info, isKo(app))}`);
    if (made.length) app.notify?.('success', infoText(made[0][1].info, isKo(app)));
    return made.map(([n]) => n);
  },
});

// ───────────────────────── commands: constraints

const faceProps = (app) => ({ References: pickedRefs(app) });
const anyProps = (app) => ({ References: pickedRefs(app, /^(Face|Edge|Vertex)\d+$/) });
const edgeFaceProps = (app) => ({ References: pickedRefs(app, /^(Face|Edge)\d+$/) });
const edgeProps = (app) => ({ References: [...pickedRefs(app, /^Edge\d+$/), ...shapesSelected(app).filter((n) => !app.selection().some((s) => s.obj === n && s.sub)).map((obj) => ({ obj, subs: [] }))] });
const noProps = () => ({});

const CONSTRAINT_COMMANDS = [
  ['fem.fixed', 'fem.fixed', 'femFixed', '고정 구속', 'Fixed constraint', '고른 면을 움직이지 않게 고정합니다 (보·셸: 꼭짓점·모서리도).', 'Holds the picked faces in place (beams and shells: vertices and edges too).', anyProps],
  ['fem.symmetry', 'fem.symmetry', 'femSymmetry', '대칭 구속', 'Symmetry constraint', '고른 면이 법선 방향으로만 막힙니다 (대칭면·롤러).', 'The picked faces cannot move along their normal (symmetry plane, roller).', edgeFaceProps],
  ['fem.displacement', 'fem.displacement', 'femDisplacement', '변위 구속', 'Displacement constraint', '고른 면의 X·Y·Z 변위를 정한 값으로 둡니다 (지정하지 않은 방향은 자유).', 'Sets the X, Y and Z displacement of the picked faces (directions not set stay free).', anyProps],
  ['fem.force', 'fem.force', 'femForce', '힘', 'Force', '고른 면·모서리·꼭짓점에 전체 힘(N)을 고르게 나눠 가합니다.', 'Applies a total force (N) spread evenly over the picked faces, edges or vertices.', anyProps],
  ['fem.pressure', 'fem.pressure', 'femPressure', '압력', 'Pressure', '고른 면(셸 포함)을 수직으로 누르는 압력(MPa)을 가합니다.', 'Applies a pressure (MPa) normal to the picked faces (shells too).', edgeFaceProps],
  ['fem.temperature', 'fem.temperature', 'femTemperature', '온도 조건', 'Temperature', '열 해석: 고른 면의 온도를 정합니다.', 'Thermal analysis: sets the temperature of the picked faces.', faceProps],
  ['fem.heatFlux', 'fem.heatFlux', 'femHeatFlux', '열 유입', 'Heat flux', '열 해석: 고른 면으로 들어오는 열(W)을 정합니다.', 'Thermal analysis: the heat (W) flowing in through the picked faces.', faceProps],
  ['fem.convection', 'fem.convection', 'femConvection', '대류', 'Convection', '열 해석: 고른 면이 주위 공기와 열을 주고받습니다 (열전달 계수, 주위 온도).', 'Thermal analysis: the picked faces exchange heat with the surroundings (film coefficient, ambient temperature).', faceProps],
  ['fem.contact', 'fem.contact', 'femContact', '접촉', 'Contact', '두 몸체의 맞닿는 면: 누르면 막히고 떨어지면 자유롭습니다 (마찰 없는 벌칙 접촉).', 'Facing faces of two bodies: they push but do not pull (frictionless penalty contact).', faceProps],
  ['fem.tie', 'fem.tie', 'femTie', '묶음 (타이)', 'Tie', '두 몸체의 맞닿는 면을 붙여 함께 움직이게 합니다.', 'Ties the facing faces of two bodies so they move together.', faceProps],
  ['fem.spring', 'fem.spring', 'femSpring', '탄성 지지 (스프링)', 'Spring', '고른 면을 면적당 강성(N/mm³)의 스프링으로 받칩니다 (지반·고무 받침).', 'Supports the picked faces on springs of a stiffness per area (N/mm³): ground, rubber mounts.', faceProps],
  ['fem.initialTemperature', 'fem.initialTemperature', 'femInitialTemperature', '초기 온도', 'Initial temperature', '과도 열 해석의 시작 온도이자 열응력의 기준(무응력) 온도입니다.', 'The start temperature of transient heat and the stress-free reference of thermal stress.', noProps],
  ['fem.bodyHeatSource', 'fem.bodyHeatSource', 'femBodyHeatSource', '몸체 발열', 'Body heat source', '고른 몸체 안에서 고르게 생기는 열(W)입니다 (전자 부품, 코일).', 'Heat (W) generated evenly inside the picked bodies (electronics, coils).', (app) => ({ References: shapesSelected(app) })],
  ['fem.centrif', 'fem.centrif', 'femCentrif', '회전 (원심력)', 'Centrifugal load', '축을 중심으로 도는 몸체의 원심력(rpm)을 하중으로 넣습니다.', 'The centrifugal load of a body spinning about an axis (rpm).', noProps],
  ['fem.lineLoad', 'fem.lineLoad', 'femLineLoad', '분포 하중 (보)', 'Load per length (beams)', '보 모서리에 길이당 하중(N/mm)을 가합니다.', 'Applies a load per length (N/mm) along beam edges.', edgeProps],
  ['fem.sectionPrint', 'fem.sectionPrint', 'femSectionPrint', '단면 힘 출력', 'Section forces', '고른 면(단면)을 지나는 힘과 모멘트를 결과 요약에 씁니다.', 'Writes the force and moment through the picked faces (a section) to the result summary.', faceProps],
  ['fem.transform', 'fem.transform', 'femTransform', '좌표계 변위 구속', 'Local coordinate constraint', '돌린 직교 좌표계나 원통 좌표계(반지름·원주·축)에서 변위를 정합니다.', 'Sets displacements in a rotated rectangular frame or a cylindrical one (radial, circumferential, axial).', faceProps],
  ['fem.planeRotation', 'fem.planeRotation', 'femPlaneRotation', '평면 유지', 'Plane rotation', '고른 평면이 변형 뒤에도 평면으로 남게 합니다 (강체처럼 기울고 움직임).', 'Keeps the picked planar faces plane: they tilt and move like a rigid plate.', faceProps],
  ['fem.electricPotential', 'fem.electricPotential', 'femElectricPotential', '전위 (전극)', 'Electric potential', '정전기·전류 해석: 고른 면(2D: 모서리)의 전위(V)를 정합니다.', 'Electrostatics and current flow: sets the potential (V) of the picked faces (2D: edges).', edgeFaceProps],
  ['fem.electricCharge', 'fem.electricCharge', 'femElectricCharge', '전하', 'Electric charge', '정전기 해석: 고른 면에 전하(C)를 둡니다.', 'Electrostatics: places a charge (C) on the picked faces.', faceProps],
  ['fem.currentSource', 'fem.currentSource', 'femCurrentSource', '전류 주입', 'Current source', '전류 해석: 고른 면으로 들어오는 전류(A)를 정합니다.', 'Current flow: the current (A) flowing in through the picked faces.', faceProps],
  ['fem.currentDensity', 'fem.currentDensity', 'femCurrentDensity', '전류 밀도 (2D 자기장)', 'Current density (2D magnetic)', '2D 정자기 해석: 면에 수직으로 흐르는 전류 밀도(A/mm²)입니다.', '2D magnetostatics: the current density (A/mm²) flowing normal to the face.', noProps],
  ['fem.magneticPotential', 'fem.magneticPotential', 'femMagneticPotential', '자기 벡터 퍼텐셜', 'Magnetic vector potential', '2D 정자기 해석: 고른 경계 모서리의 벡터 퍼텐셜 A_z(Wb/m)를 정합니다 (0이면 자속이 그 모서리를 넘지 않음).', '2D magnetostatics: sets the vector potential A_z (Wb/m) on the picked boundary edges (0: no flux crosses them).', edgeProps],
  ['fem.magneticRegion', 'fem.magneticRegion', 'femMagneticRegion', '자기 영역 (전류·자석)', 'Magnetic region (current, magnet)', '2D 정자기 해석: 고른 면(2D 면과 같은 평면) 안에 전류 밀도, 비투자율, 영구 자석의 보자력과 자화 방향을 줍니다.', '2D magnetostatics: gives the picked faces (in the plane of the 2D face) a current density, a relative permeability or the coercivity and direction of a permanent magnet.', faceProps],
  ['fem.flowVelocity', 'fem.flowVelocity', 'femFlowVelocity', '유입 속도', 'Flow velocity', '점성 유동: 고른 면(2D: 모서리)으로 들어오는 속도(mm/s)를 정합니다.', 'Viscous flow: the velocity (mm/s) at the picked faces (2D: edges).', edgeFaceProps],
  ['fem.flowPressure', 'fem.flowPressure', 'femFlowPressure', '유동 압력 (출구)', 'Flow pressure (outlet)', '점성 유동: 고른 면(2D: 모서리)의 압력(Pa)을 정합니다 (출구).', 'Viscous flow: the pressure (Pa) at the picked faces (2D: edges), an outlet.', edgeFaceProps],
  ['fem.flowWall', 'fem.flowWall', 'femFlowWall', '벽 (미끄럼 없음)', 'No-slip wall', '점성 유동: 고른 면(2D: 모서리)에서 유속이 0입니다. 조건이 없는 면은 벽으로 봅니다.', 'Viscous flow: no flow at the picked faces (2D: edges). Faces without a condition are walls too.', edgeFaceProps],
  ['fem.fluid', 'fem.fluid', 'femFluid', '유체', 'Fluid', '점성 유동의 유체: 점성 계수(Pa·s)와 밀도입니다.', 'The fluid of a viscous flow: viscosity (Pa·s) and density.', noProps],
];

for (const [id, type, icon, ko, en, tipKo, tipEn, props] of CONSTRAINT_COMMANDS) {
  defineCommand(id, { icon, ko, en, tipKo, tipEn, enabled: (app) => app.hasDoc(), run: (app) => createMember(app, type, props(app)) });
}

// ───────────────────────── commands: beams, shells, 2D faces, mesh tools

defineCommand('fem.beamSection', {
  icon: 'femBeamSection', ko: '보 단면', en: 'Beam section',
  tipKo: '고른 모서리(또는 선 객체)를 보 요소로 풉니다: 사각형·원·관·I형 단면.', tipEn: 'Solves the picked edges (or wire objects) as beams: rectangle, circle, pipe or I section.',
  enabled: (app) => app.hasDoc(),
  run: (app) => createMember(app, 'fem.beamSection', edgeProps(app)),
});

defineCommand('fem.shellThickness', {
  icon: 'femShellThickness', ko: '셸 두께', en: 'Shell thickness',
  tipKo: '고른 면을 두께가 있는 얇은 판(셸 요소)으로 풉니다.', tipEn: 'Solves the picked faces as a thin wall of a thickness (shell elements).',
  enabled: (app) => app.hasDoc(),
  run: (app) => createMember(app, 'fem.shellThickness', faceProps(app)),
});

defineCommand('fem.mesh2d', {
  icon: 'femMesh2d', ko: '2D 메시', en: '2D mesh',
  tipKo: '고른 평면 면을 2D로 풉니다: 평면 응력·평면 변형률·축대칭 (2D 유동·정자기도).', tipEn: 'Solves a picked planar face in 2D: plane stress, plane strain or axisymmetric (2D flow and magnetostatics too).',
  enabled: (app) => app.hasDoc(),
  run: (app) => { const r = pickedRefs(app)[0]; return createMember(app, 'fem.mesh2d', r ? { Source: { obj: r.obj, subs: [r.subs[0]] } } : {}); },
});

defineCommand('fem.meshRegion', {
  icon: 'femMeshRegion', ko: '메시 세분 영역', en: 'Mesh refinement',
  tipKo: '고른 면·모서리·꼭짓점 둘레(또는 상자 안)의 요소를 작게 만듭니다.', tipEn: 'Makes the elements smaller near the picked faces, edges or vertices (or inside a box).',
  enabled: (app) => app.hasDoc(),
  run: (app) => createMember(app, 'fem.meshRegion', anyProps(app)),
});

defineCommand('fem.meshGroup', {
  icon: 'femMeshGroup', ko: '메시 그룹', en: 'Mesh group',
  tipKo: '고른 면의 절점을 이름 붙은 그룹으로 메시 파일에 함께 내보냅니다.', tipEn: 'Exports the nodes of the picked faces as a named group in mesh files.',
  enabled: (app) => app.hasDoc(),
  run: (app) => createMember(app, 'fem.meshGroup', faceProps(app)),
});

/** The solid model of the active analysis (meshed, not solved). */
async function analysisModel(app) {
  const doc = app.doc();
  const a = activeAnalysis(app);
  if (!a) throw Object.assign(new Error('fem.noAnalysis'), { code: 'fem.noAnalysis' });
  await app.recompute?.();
  const study = gatherStudy(doc, a, (n) => doc.results.get(n)?.shape ?? null, app.R?.() ?? doc.kernel?.());
  return { a, study, model: meshStudy(study) };
}

/** The report lines of a mesh quality check. */
export function qualityLines(q, ko) {
  const f = formatValue;
  const hist = (h) => h.map((c) => c).join(' / ');
  return ko ? [
    `요소 ${q.count}개 · 종횡비 최소 ${f(q.aspect.min)}, 평균 ${f(q.aspect.mean)}, 최대 ${f(q.aspect.max)}`,
    `야코비안 비 최소 ${f(q.jacobian.min)}, 평균 ${f(q.jacobian.mean)} · 최소 이면각 ${f(q.minDihedral)}°`,
    `뒤집힌 요소 ${q.inverted}개 · 나쁜 요소 (종횡비 > 5 또는 야코비안 < 0.2) ${q.poor}개`,
    `종횡비 분포 (1–1.5 / 1.5–2 / 2–3 / 3–5 / 5–10 / 10+): ${hist(q.aspect.histogram)}`,
  ] : [
    `${q.count} elements · aspect ratio min ${f(q.aspect.min)}, mean ${f(q.aspect.mean)}, max ${f(q.aspect.max)}`,
    `Jacobian ratio min ${f(q.jacobian.min)}, mean ${f(q.jacobian.mean)} · smallest dihedral angle ${f(q.minDihedral)}°`,
    `${q.inverted} inverted elements · ${q.poor} poor elements (aspect > 5 or Jacobian < 0.2)`,
    `Aspect ratio histogram (1–1.5 / 1.5–2 / 2–3 / 3–5 / 5–10 / 10+): ${hist(q.aspect.histogram)}`,
  ];
}

defineCommand('fem.meshQuality', {
  icon: 'femMeshQuality', ko: '메시 품질', en: 'Mesh quality',
  tipKo: '해석 메시의 요소 품질(종횡비, 야코비안 비, 이면각, 뒤집힌 요소)을 보고서에 씁니다.', tipEn: 'Writes the element quality of the analysis mesh (aspect ratio, Jacobian ratio, dihedral angle, inverted elements) to the report.',
  enabled: (app) => app.hasDoc() && Boolean(activeAnalysis(app)),
  run: async (app) => {
    let res;
    try { res = await analysisModel(app); } catch (error) { app.notify?.('error', femErrorText(error, isKo(app))); return null; }
    const q = meshQuality({ nodes: res.model.nodes, elements: res.model.elements, npe: res.model.npe });
    app.report?.(T(app, `── 메시 품질: ${app.doc().get(res.a).label} (절점 ${res.model.nn}개)`, `── Mesh quality: ${app.doc().get(res.a).label} (${res.model.nn} nodes)`));
    const lines = qualityLines(q, isKo(app));
    for (const l of lines) app.report?.(l);
    app.notify?.(q.inverted ? 'warning' : 'success', lines[0]);
    return q;
  },
});

const MESH_FORMAT_OPTIONS = meshFormats.map((f) => ({ value: f.id, ko: { inp: 'INP 입력 데크 (.inp)', unv: 'UNV 범용 파일 (.unv)', vtk: 'VTK 레거시 (.vtk)', vtu: 'VTU XML (.vtu)' }[f.id], en: { inp: 'INP input deck (.inp)', unv: 'UNV universal file (.unv)', vtk: 'Legacy VTK (.vtk)', vtu: 'XML VTU (.vtu)' }[f.id] }));

defineCommand('fem.meshExport', {
  icon: 'femMeshExport', ko: '메시 내보내기', en: 'Export mesh',
  tipKo: '해석 메시(사면체, 몸체·메시 그룹)를 INP 입력 데크, UNV, VTK 또는 VTU 파일로 저장합니다.', tipEn: 'Saves the analysis mesh (tetrahedra, body and mesh groups) as an INP input deck, UNV, VTK or VTU file.',
  enabled: (app) => app.hasDoc() && Boolean(activeAnalysis(app)),
  run: async (app) => {
    const v = await app.form({ ko: '메시 내보내기', en: 'Export mesh', icon: 'femMeshExport', fields: [{ key: 'format', kind: 'enum', ko: '형식', en: 'Format', value: 'inp', options: MESH_FORMAT_OPTIONS }] });
    if (!v) return null;
    let res;
    try { res = await analysisModel(app); } catch (error) { app.notify?.('error', femErrorText(error, isKo(app))); return null; }
    const doc = app.doc();
    const groups = membersOf(doc, res.a).groups.map((g) => ({ name: g.props.GroupName || g.label, faces: refsOf(g.props.References).map((r) => ({ body: res.study.sources.indexOf(r.obj), faceId: (/^Face(\d+)$/.exec(r.sub) ?? [0, 0])[1] - 1 })).filter((f) => f.body >= 0 && f.faceId >= 0) }));
    const fmt = meshFormats.find((f) => f.id === v.format) ?? meshFormats[0];
    const text = fmt.write(modelMeshData(res.model, groups), { title: doc.get(res.a).label });
    return app.saveFile?.(`${doc.get(res.a).label}.${fmt.ext}`, text, 'text/plain', fmt.ext);
  },
});

/** A mesh file read into a result object (shown with its point data, if any): returns the object name. */
export function importMeshResult(doc, fileName, text, analysis = null) {
  const fmt = meshFormatOf(fileName);
  if (!fmt) throw Object.assign(new Error('fem.badFile'), { code: 'fem.badFile', detail: fileName });
  let m;
  try { m = fmt.read(text); } catch (e) { throw Object.assign(new Error('fem.badFile'), { code: 'fem.badFile', detail: String(e?.message ?? e) }); }
  const nn = m.nodes.length / 3;
  if (!nn) throw Object.assign(new Error('fem.badFile'), { code: 'fem.badFile', detail: 'no nodes' });
  // The boundary faces of the tetrahedra (faces used once) and any triangles, as the picture.
  const tris = [], lines = [], count = new Map();
  const FACES = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [0, 3, 2]];
  for (const c of m.cells) {
    const k = { tet4: 4, tet10: 10, tri3: 3, tri6: 6, line2: 2, line3: 3 }[c.type];
    for (let e = 0; e + k <= c.conn.length; e += k) {
      if (c.type.startsWith('tet')) for (const f of FACES) { const t = f.map((i) => c.conn[e + i]); const key = [...t].sort((a, b) => a - b).join('_'); const was = count.get(key); count.set(key, was ? null : t); }
      else if (c.type.startsWith('tri')) tris.push(c.conn[e], c.conn[e + 1], c.conn[e + 2]);
      else lines.push(c.conn[e], c.conn[e + 1]);
    }
  }
  for (const t of count.values()) if (t) tris.push(...t);
  const used = new Map(), nodes = [];
  const id = (n) => { let k = used.get(n); if (k === undefined) { k = nodes.length / 3; used.set(n, k); nodes.push(m.nodes[3 * n], m.nodes[3 * n + 1], m.nodes[3 * n + 2]); } return k; };
  const T = tris.map(id), Ls = lines.map(id);
  const ids = [...used.keys()];
  const fields = {}, vectors = {};
  for (const [name, pd] of Object.entries(m.pointData ?? {})) {
    if (pd.components === 1) fields[name] = ids.map((n) => pd.values[n]);
    else if (pd.components === 3) vectors[name] = ids.flatMap((n) => [pd.values[3 * n], pd.values[3 * n + 1], pd.values[3 * n + 2]]);
  }
  if (!Object.keys(fields).length) fields['Node height'] = ids.map((n) => m.nodes[3 * n + 2]);
  for (const [name, v] of Object.entries(vectors)) { const mag = []; for (let i = 0; i < v.length; i += 3) mag.push(Math.hypot(v[i], v[i + 1], v[i + 2])); fields[`${name} magnitude`] = mag; }
  const cells = m.cells.reduce((s, c) => s + c.conn.length / ({ tet4: 4, tet10: 10, tri3: 3, tri6: 6, line2: 2, line3: 3 }[c.type] ?? 1), 0);
  const data = { version: 2, kind: 'imported', dim: 'imported', nodes, tris: T, ...(Ls.length ? { lines: Ls } : {}), fields, vectors, mesh: { nodes: nn, elements: cells, order: m.cells.some((c) => /10|6|3$/.test(c.type) && c.type !== 'tri3') ? 2 : 1, elementSize: 0, quality: 0 }, summary: { kind: 'imported', ms: 0, file: fileName, groups: (m.groups ?? []).map((g) => g.name) } };
  const o = doc.addObject('fem.result', { label: fileName.replace(/\.[^.]+$/, '') });
  doc.setProp(o.name, 'Data', data);
  doc.setProp(o.name, 'ResultType', Object.keys(fields)[0]);
  doc.setProp(o.name, 'AnalysisKind', 'imported');
  doc.setProp(o.name, 'Summary', `${fileName}: ${nn} nodes, ${cells} cells`);
  if (analysis) addToAnalysis(doc, analysis, o.name);
  return o.name;
}

defineCommand('fem.meshImport', {
  icon: 'femMeshImport', ko: '메시 가져오기', en: 'Import mesh',
  tipKo: 'INP 입력 데크, UNV, VTK 또는 VTU 메시 파일을 읽어 결과 객체로 보여 줍니다 (점 데이터가 있으면 그 값으로 색칠).', tipEn: 'Reads an INP input deck, UNV, VTK or VTU mesh file and shows it as a result object (coloured by its point data, if any).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles?.({ accept: meshFormats.map((f) => `.${f.ext}`).join(','), multiple: false });
    if (!files?.length) return null;
    const f = files[0];
    try {
      const name = await app.transact('fem.meshImport', (doc) => importMeshResult(doc, f.name, f.text(), activeAnalysis(app)));
      await app.recompute?.();
      app.select?.([name]);
      app.report?.(app.doc().get(name).props.Summary);
      return name;
    } catch (error) { app.notify?.('error', femErrorText(error, isKo(app))); return null; }
  },
});

defineCommand('fem.gravity', {
  icon: 'femGravity', ko: '자중', en: 'Self weight',
  tipKo: '정적 해석: 재료 밀도와 중력 가속도로 생기는 자중을 하중으로 넣습니다.', tipEn: 'Static analysis: the weight from the material density and gravity as a load.',
  enabled: (app) => app.hasDoc(),
  run: (app) => createMember(app, 'fem.gravity', {}),
});

// ───────────────────────── commands: solver

for (const [id, kind, icon, ko, en, tipKo, tipEn] of [
  ['fem.solverStatic', 'Static', 'femSolverStatic', '정적 해석', 'Static analysis', '해석기를 선형 정적 해석으로 둡니다 (변위·응력).', 'Sets the solver to linear static analysis (displacement, stress).'],
  ['fem.solverFrequency', 'Frequency', 'femSolverFrequency', '고유 진동수 해석', 'Frequency analysis', '해석기를 고유 진동수(모드) 해석으로 둡니다.', 'Sets the solver to natural frequency (modal) analysis.'],
  ['fem.solverThermal', 'Thermal', 'femSolverThermal', '정상 열 해석', 'Steady thermal analysis', '해석기를 정상 상태 열전도 해석으로 둡니다.', 'Sets the solver to steady-state heat conduction.'],
  ['fem.solverBuckling', 'Buckling', 'femSolverBuckling', '선형 좌굴 해석', 'Linear buckling analysis', '해석기를 선형 좌굴로 둡니다: 하중의 몇 배에서 좌굴하는지(하중 배수)와 좌굴 모양.', 'Sets the solver to linear buckling: the multiple of the load that buckles (load factor) and the buckled shapes.'],
  ['fem.solverTransient', 'Transient thermal', 'femSolverTransient', '과도 열 해석', 'Transient thermal analysis', '해석기를 시간에 따라 변하는 열전도로 둡니다 (초기 온도에서 시작, 시간 단계마다 저장).', 'Sets the solver to time-dependent heat conduction (from the initial temperature, every time step stored).'],
  ['fem.solverThermoMech', 'Thermo-mechanical', 'femSolverThermoMech', '열-구조 연성 해석', 'Thermo-mechanical analysis', '해석기를 열응력 해석으로 둡니다: 온도를 먼저 풀고 열팽창으로 생기는 응력을 구합니다.', 'Sets the solver to thermal stress: solves the temperature first, then the stress of the thermal expansion.'],
  ['fem.solverNonlinear', 'Nonlinear', 'femSolverNonlinear', '비선형 해석', 'Nonlinear analysis', '해석기를 비선형으로 둡니다: 탄소성 재료(이중 선형)와 큰 변형을 하중 증분과 뉴턴 반복으로 풉니다.', 'Sets the solver to nonlinear: elastic–plastic (bilinear) material and large deflection by load increments and Newton iterations.'],
  ['fem.solverHarmonic', 'Harmonic', 'femSolverHarmonic', '조화 응답 해석', 'Harmonic response analysis', '해석기를 조화 응답으로 둡니다: 진동수를 훑어 하중에 대한 진폭과 공진을 구합니다.', 'Sets the solver to harmonic response: sweeps the frequency for the amplitude and the resonances under the load.'],
  ['fem.solverElectrostatic', 'Electrostatic', 'femSolverElectrostatic', '정전기 해석', 'Electrostatic analysis', '해석기를 정전기로 둡니다: 전위, 전기장, 전극의 전하와 정전 용량.', 'Sets the solver to electrostatics: potential, electric field, electrode charges and capacitance.'],
  ['fem.solverCurrent', 'Current flow', 'femSolverCurrent', '전류 흐름 해석', 'Current flow analysis', '해석기를 직류 전류 흐름으로 둡니다: 전위, 전류 밀도, 저항과 줄 열.', 'Sets the solver to direct current flow: potential, current density, resistance and Joule heat.'],
  ['fem.solverFlow', 'Flow', 'femSolverFlow', '점성 유동 해석', 'Viscous flow analysis', '해석기를 느린 점성 유동(정상 상태)으로 둡니다: 유속, 압력, 유량.', 'Sets the solver to slow viscous (steady) flow: velocity, pressure and flow rates.'],
  ['fem.solverMagnetostatic', 'Magnetostatic', 'femSolverMagnetostatic', '정자기 해석 (2D)', 'Magnetostatic analysis (2D)', '해석기를 2D 정자기로 둡니다: 2D 메시의 전류 밀도가 만드는 자속 밀도.', 'Sets the solver to 2D magnetostatics: the flux density from the current density of a 2D mesh.'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc(),
    checked: (app) => { if (!app.hasDoc()) return false; const a = activeAnalysis(app); const s = a ? membersOf(app.doc(), a).solvers.at(-1) : null; return s?.props.AnalysisType === kind; },
    run: async (app) => {
      const a = await ensureAnalysis(app);
      const name = await app.transact(id, (doc) => {
        const s = membersOf(doc, a).solvers.at(-1);
        if (s) { doc.setProp(s.name, 'AnalysisType', kind); return s.name; }
        return addMember(doc, a, 'fem.solver', { AnalysisType: kind });
      });
      await app.recompute?.();
      return name;
    },
  });
}

defineCommand('fem.solve', {
  icon: 'femSolve', ko: '해석 실행', en: 'Run analysis',
  tipKo: '활성 해석을 풉니다: 메시를 만들고 해석기로 계산해 결과 객체에 저장합니다.',
  tipEn: 'Solves the active analysis: meshes, runs the solver and stores the answer in a result object.',
  enabled: (app) => app.hasDoc() && Boolean(activeAnalysis(app)),
  run: async (app) => {
    const doc = app.doc();
    const a = activeAnalysis(app);
    if (!a) { app.notify?.('warning', femErrorText({ code: 'fem.noAnalysis' }, isKo(app))); return null; }
    await app.recompute?.();
    app.notify?.('info', T(app, '해석 중…', 'Solving…'));
    let out;
    try {
      // The kernel shapes are read here; the meshing and solving run in the FEM worker.
      const study = gatherStudy(doc, a, (n) => doc.results.get(n)?.shape ?? null, app.R?.() ?? doc.kernel?.());
      let shown = 0;
      out = await runFemStudy(study, {
        onProgress: (f) => { const pct = Math.floor(f * 4) * 25; if (pct > shown && pct < 100) { shown = pct; app.notify?.('info', T(app, `해석 중… ${pct} %`, `Solving… ${pct} %`)); } },
      });
    } catch (error) {
      app.notify?.('error', femErrorText(error, isKo(app)));
      return null;
    }
    const name = await app.transact('fem.solve', (d) => storeResult(d, a, out));
    await app.recompute?.();
    app.report?.(T(app, `── 해석 결과: ${doc.get(a).label}`, `── Analysis result: ${doc.get(a).label}`));
    for (const line of summaryLines(out.data, isKo(app) ? 'ko' : 'en')) app.report?.(line);
    for (const w of out.warnings) app.report?.(warningText(w, isKo(app)), 'warning');
    app.select?.([name]);
    const s = out.summary;
    app.notify?.(s.converged === false ? 'warning' : 'success', headline(s, isKo(app)));
    return name;
  },
});

function warningText(w, ko) {
  const t = {
    'fem.noMaterial': ['재료가 없어 강철 값을 썼습니다', 'no material: steel values used'],
    'fem.notMeshed': ['메시가 없는 객체를 가리킵니다', 'refers to an object without an FEM mesh'],
    'fem.freeDisplacement': ['지정한 방향이 없어 무시했습니다', 'no direction set: ignored'],
    'fem.noReferences': ['면이나 모서리가 없습니다', 'no faces or edges'],
    'fem.edgeNotFound': ['모서리 위 절점을 찾지 못했습니다', 'no nodes found on the edges'],
    'fem.contactBodies': ['접촉·묶음은 정확히 두 몸체의 면이 필요해 무시했습니다', 'contact and tie need faces of exactly two bodies: ignored'],
    'fem.structureDisplacement': ['보·셸에서는 0이 아닌 변위를 0으로 썼습니다', 'beams and shells: a non-zero displacement was used as zero'],
    'fem.noBeam': ['보 단면이 있는 모서리가 아니어서 무시했습니다', 'not an edge with a beam section: ignored'],
    'fem.mixedPressure': ['고체 면의 압력은 보·셸 모델에서 힘으로 바뀌지 않았습니다', 'pressure on solid faces is not applied in a beam or shell model'],
    'fem.edgeLoadNonlinear': ['모서리 힘은 이 해석에서 쓰이지 않습니다', 'edge forces are not used by this analysis'],
  }[w.code];
  return `${t ? t[ko ? 0 : 1] : w.code}${w.detail ? `: ${w.detail}` : ''}`;
}

// ───────────────────────── commands: results

const resultOf = (app) => {
  const doc = app.doc();
  const sel = app.selectedObjects().find((n) => doc.get(n)?.type === 'fem.result');
  if (sel) return sel;
  const a = activeAnalysis(app);
  return (a ? membersOf(doc, a).results.at(-1)?.name : null) ?? doc.ofType('fem.result').at(-1)?.name ?? null;
};
const hasResult = (app) => app.hasDoc() && Boolean(resultOf(app)) && Boolean(app.doc().get(resultOf(app))?.props.Data);

defineCommand('fem.resultShow', {
  icon: 'femResultShow', ko: '결과 보기', en: 'Show result',
  tipKo: '결과의 종류(폰 미제스·변위·주응력·안전 계수·온도·모드), 변형 배율과 색 범위를 고릅니다.',
  tipEn: 'Picks what the result shows (von Mises, displacement, principal stress, safety factor, temperature, mode), the deformation scale and colour range.',
  enabled: hasResult,
  run: async (app) => {
    const doc = app.doc();
    const name = resultOf(app);
    const o = doc.get(name);
    const types = availableTypes(o.props.Data);
    const v = await app.form({
      ko: `결과 보기: ${o.label}`, en: `Show result: ${o.label}`, icon: 'femResultShow',
      fields: [
        { key: 'ResultType', kind: 'enum', ko: '결과 종류', en: 'Result type', value: types.includes(o.props.ResultType) ? o.props.ResultType : types[0], options: types.map((t) => ({ value: t, ko: RESULT_NAMES[t]?.[0] ?? t, en: RESULT_NAMES[t]?.[1] ?? t })) },
        ...(o.props.Data.modes?.length ? [{ key: 'Mode', kind: 'enum', ko: '모드', en: 'Mode', value: o.props.Mode, options: o.props.Data.modes.map((m, i) => (m.factor != null ? { value: i + 1, ko: `${i + 1}: 하중 배수 ${formatValue(m.factor)}`, en: `${i + 1}: load factor ${formatValue(m.factor)}` } : { value: i + 1, ko: `${i + 1}: ${formatValue(m.frequency)} Hz`, en: `${i + 1}: ${formatValue(m.frequency)} Hz` })) }] : []),
        ...(o.props.Data.frames?.length ? [{ key: 'Frame', kind: 'enum', ko: '시간', en: 'Time', value: o.props.Frame, options: [{ value: 0, ko: '마지막', en: 'Last' }, ...o.props.Data.frames.map((f, i) => ({ value: i + 1, ko: `${formatValue(f.time)} s`, en: `${formatValue(f.time)} s` }))] }] : []),
        { key: 'ShowDeformed', kind: 'bool', ko: '변형 형상', en: 'Deformed shape', value: o.props.ShowDeformed },
        { key: 'DeformationScale', kind: 'float', ko: '변형 배율 (0 = 자동)', en: 'Deformation scale (0 = automatic)', value: o.props.DeformationScale, min: 0 },
        { key: 'AutoRange', kind: 'bool', ko: '색 범위 자동', en: 'Automatic colour range', value: o.props.AutoRange },
        { key: 'RangeMin', kind: 'float', ko: '색 범위 최소', en: 'Colour range min', value: o.props.RangeMin },
        { key: 'RangeMax', kind: 'float', ko: '색 범위 최대', en: 'Colour range max', value: o.props.RangeMax },
        { key: 'ShowLegend', kind: 'bool', ko: '범례', en: 'Legend', value: o.props.ShowLegend },
      ],
    });
    if (!v) return null;
    await app.transact('fem.resultShow', (d) => { for (const [k, x] of Object.entries(v)) if (x != null) d.setProp(name, k, k === 'Mode' || k === 'Frame' ? Number(x) : x); });
    await app.recompute?.();
    const f = fieldOf(doc.get(name).props.Data, doc.get(name).props.ResultType, doc.get(name).props.Mode, doc.get(name).props.Frame);
    let lo = Infinity; let hi = -Infinity; for (const x of f.values) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    app.report?.(`${isKo(app) ? f.ko : f.en}: ${T(app, '최소', 'min')} ${formatValue(lo)} · ${T(app, '최대', 'max')} ${formatValue(hi)} ${f.unit}`);
    return name;
  },
});

defineCommand('fem.resultSummary', {
  icon: 'femResultSummary', ko: '결과 요약표', en: 'Result summary',
  tipKo: '결과의 최소·최대값, 메시, 재료, 반력(또는 고유 진동수·열 흐름)을 보고서에 표로 씁니다.',
  tipEn: 'Writes the result’s minimum and maximum values, mesh, materials and reactions (or frequencies, heat flow) to the report.',
  enabled: hasResult,
  run: (app) => {
    const doc = app.doc();
    const name = resultOf(app);
    const data = doc.get(name).props.Data;
    app.report?.(T(app, `── 결과 요약: ${doc.get(name).label}`, `── Result summary: ${doc.get(name).label}`));
    const lines = summaryLines(data, isKo(app) ? 'ko' : 'en');
    // The min / max table of every field the result has.
    for (const t of availableTypes(data)) {
      if (t === 'Mode shape' || t === 'Buckling mode') continue;
      const f = fieldOf(data, t);
      let lo = Infinity; let hi = -Infinity; for (const x of f.values) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      lines.push(`${(isKo(app) ? f.ko : f.en).padEnd(14)}\t${T(app, '최소', 'min')} ${formatValue(lo)}\t${T(app, '최대', 'max')} ${formatValue(hi)}\t${f.unit}`);
    }
    for (const l of lines) app.report?.(l);
    return lines;
  },
});

defineCommand('fem.exportCsv', {
  icon: 'femExportCsv', ko: '결과 CSV 내보내기', en: 'Export result as CSV',
  tipKo: '결과의 절점 값(좌표, 변위, 응력 또는 온도, 모드 형상)을 CSV 파일로 저장합니다.',
  tipEn: 'Saves the result’s nodal values (coordinates, displacement, stresses or temperature, mode shapes) as a CSV file.',
  enabled: hasResult,
  run: (app) => {
    const o = app.doc().get(resultOf(app));
    return app.saveFile?.(`${o.label}.csv`, resultCsv(o.props.Data), 'text/csv', 'csv');
  },
});

defineCommand('fem.purgeResults', {
  icon: 'femPurgeResults', ko: '결과 지우기', en: 'Purge results',
  tipKo: '활성 해석의 결과 객체를 지우고 모양을 다시 보이게 합니다.', tipEn: 'Deletes the active analysis’s result objects and shows the shapes again.',
  enabled: (app) => app.hasDoc() && Boolean(activeAnalysis(app)) && membersOf(app.doc(), activeAnalysis(app)).results.length > 0,
  run: async (app) => {
    const a = activeAnalysis(app);
    await app.transact('fem.purgeResults', (doc) => {
      const { results, meshes } = membersOf(doc, a);
      const gone = results.map((r) => r.name);
      doc.setProp(a, 'Group', doc.get(a).props.Group.filter((n) => !gone.includes(n)));
      doc.removeObjects(gone);
      for (const m of meshes) if (doc.get(m.props.Source)) doc.setView(m.props.Source, 'Visibility', true);
    });
    await app.recompute?.();
    return a;
  },
});

defineCommand('fem.resultExportVtk', {
  icon: 'femExportVtk', ko: '결과 VTK 내보내기', en: 'Export result as VTK',
  tipKo: '결과의 메시와 모든 값(변위, 응력, 온도, 모드, 시간 단계 …)을 VTK 또는 VTU 파일로 저장합니다.', tipEn: 'Saves the result’s mesh and every field (displacement, stresses, temperature, modes, time steps …) as a VTK or VTU file.',
  enabled: hasResult,
  run: async (app) => {
    const o = app.doc().get(resultOf(app));
    const v = await app.form({ ko: '결과 VTK 내보내기', en: 'Export result as VTK', icon: 'femExportVtk', fields: [{ key: 'format', kind: 'enum', ko: '형식', en: 'Format', value: 'vtu', options: MESH_FORMAT_OPTIONS.filter((f) => f.value === 'vtk' || f.value === 'vtu') }] });
    if (!v) return null;
    const fmt = meshFormats.find((f) => f.id === v.format) ?? meshFormats.find((f) => f.id === 'vtu');
    return app.saveFile?.(`${o.label}.${fmt.ext}`, fmt.write(resultMeshData(o.props.Data), { title: o.label }), 'text/plain', fmt.ext);
  },
});

// ───────────────────────── commands: post-processing

/** The bounding box of a result's points: { lo, hi, center }. */
function resultBox(data) {
  const P = data.volume?.nodes ?? data.nodes;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < P.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], P[i + c]); hi[c] = Math.max(hi[c], P[i + c]); }
  const r = (x) => Number(x.toPrecision(6));
  return { lo: lo.map(r), hi: hi.map(r), center: lo.map((x, c) => r((x + hi[c]) / 2)) };
}

const hasVolumeResult = (app) => hasResult(app) && Boolean(app.doc().get(resultOf(app))?.props.Data?.volume?.tets?.length);

/** Makes a post object on the current result (its task panel opens). */
async function createPost(app, type, extra = () => ({})) {
  const doc = app.doc();
  const r = resultOf(app);
  const o = doc.get(r);
  const data = o.props.Data;
  const box = resultBox(data);
  const types = availableTypes(data);
  const props = { Result: r, ...(types.includes(o.props.ResultType) ? { ResultType: o.props.ResultType } : {}), Mode: o.props.Mode, ...extra(data, box, o) };
  const a = analysisOf(doc, r);
  const name = await app.create(type, { props, task: true });
  if (!name) return null;
  if (a) await app.transact(`fem.add ${type}`, (d) => addToAnalysis(d, a, name));
  return name;
}

const POST_COMMANDS = [
  ['fem.postClip', 'fem.postClip', 'femPostClip', '평면으로 자르기', 'Clip by plane', '결과를 평면으로 잘라 안쪽 값을 보여 줍니다 (잘린 면에 색칠).', 'Clips the result by a plane to show the inside (the cut face coloured).', (d, b) => ({ Point: b.center, Normal: [1, 0, 0] })],
  ['fem.postClipScalar', 'fem.postClipScalar', 'femPostClipScalar', '값으로 자르기', 'Clip by value', '값이 경계보다 큰(또는 작은) 영역만 남깁니다.', 'Keeps only the region where the value is above (or below) a threshold.', (d, b, o) => { const e = extent(fieldOf(d, o.props.ResultType, o.props.Mode).values); return { Threshold: Number(((e.lo + e.hi) / 2).toPrecision(4)) }; }],
  ['fem.postCut', 'fem.postCut', 'femPostCut', '단면 보기', 'Cut plane', '평면으로 자른 단면의 값만 보여 줍니다.', 'Shows the values on a plane section through the part.', (d, b) => ({ Point: b.center, Normal: [1, 0, 0] })],
  ['fem.postContours', 'fem.postContours', 'femPostContours', '등값면', 'Contour surfaces', '같은 값을 잇는 면(등값면)을 여러 단계로 그립니다.', 'Draws surfaces of equal value (iso-surfaces) at several levels.', () => ({})],
  ['fem.postGlyph', 'fem.postGlyph', 'femPostGlyph', '벡터 화살표', 'Vector arrows', '변위·전기장·유속 같은 벡터를 화살표로 그립니다.', 'Draws a vector field (displacement, electric field, velocity …) as arrows.', (d) => ({ Vector: d.volume?.fields?.Displacement ? 'Displacement' : d.volume?.fields?.['Velocity vector'] ? 'Velocity' : d.volume?.fields?.['Electric field vector'] ? 'Electric field' : d.volume?.modes ? 'Mode shape' : 'Displacement' })],
  ['fem.postWarp', 'fem.postWarp', 'femPostWarp', '변형 형상 (배율)', 'Warp by vector', '벡터(변위·모드)로 정한 배율만큼 움직인 모양을 그립니다.', 'Draws the shape moved by a vector field (displacement, mode) times a scale.', (d, b) => { let u = 0; const v = d.volume?.fields?.Displacement?.values ?? d.volume?.modes?.[0] ?? []; for (let i = 0; i + 2 < v.length; i += 3) u = Math.max(u, Math.hypot(v[i], v[i + 1], v[i + 2])); const D = Math.hypot(b.hi[0] - b.lo[0], b.hi[1] - b.lo[1], b.hi[2] - b.lo[2]); return { Scale: u > 0 ? Number(((0.1 * D) / u).toPrecision(3)) : 1, Vector: d.volume?.fields?.Displacement ? 'Displacement' : 'Mode shape' }; }],
  ['fem.postLine', 'fem.postLine', 'femPostLine', '선을 따른 값', 'Data along a line', '두 점을 잇는 선 위의 값을 읽습니다 (그래프는 선 그래프 명령으로).', 'Reads the values along a line between two points (chart: the line chart command).', (d, b) => ({ Start: [b.lo[0], b.center[1], b.center[2]], End: [b.hi[0], b.center[1], b.center[2]] })],
  ['fem.postProbe', 'fem.postProbe', 'femPostProbe', '점 값 읽기', 'Probe point', '한 점의 모든 결과 값을 읽어 보여 줍니다.', 'Reads every result value at a point.', (d, b) => ({ Point: b.center })],
];

for (const [id, type, icon, ko, en, tipKo, tipEn, extra] of POST_COMMANDS) {
  defineCommand(id, { icon, ko, en, tipKo, tipEn, enabled: hasVolumeResult, run: (app) => createPost(app, type, extra) });
}

defineCommand('fem.postCalc', {
  icon: 'femPostCalc', ko: '수식 결과', en: 'Field calculator',
  tipKo: '결과 값으로 수식을 계산해 색칠합니다 (예: vm / 250, sqrt(ux^2 + uy^2)).', tipEn: 'Colours the result by an expression of its fields (e.g. vm / 250, sqrt(ux^2 + uy^2)).',
  enabled: hasResult,
  run: (app) => createPost(app, 'fem.postCalc', (d) => ({ Expression: d.vm ? 'vm / 2' : d.T ? 'T - 20' : d.disp ? 'u * 1000' : 'x' })),
});

defineCommand('fem.resultCombine', {
  icon: 'femResultCombine', ko: '결과 조합', en: 'Combine results',
  tipKo: '같은 메시의 결과 여러 개를 계수를 곱해 더하거나 최대·최소 포락선, 제곱합 제곱근으로 합칩니다.', tipEn: 'Combines results on the same mesh: factored sum, max or min envelope, or square root of the sum of squares.',
  enabled: (app) => app.hasDoc() && app.doc().ofType('fem.result').filter((o) => o.props.Data?.nodes?.length).length >= 1,
  run: async (app) => {
    const doc = app.doc();
    const sel = app.selectedObjects().filter((n) => doc.get(n)?.type === 'fem.result');
    const list = sel.length >= 2 ? sel : doc.ofType('fem.result').filter((o) => o.props.Data?.nodes?.length).map((o) => o.name);
    const first = doc.get(list[0]);
    const types = availableTypes(first.props.Data);
    const name = await app.create('fem.resultCombination', { props: { Results: list, Factors: list.map(() => 1), ResultType: types.includes('Displacement') ? 'Displacement' : types[0] }, task: true });
    const a = analysisOf(doc, list[0]);
    if (name && a) await app.transact('fem.add fem.resultCombination', (d) => addToAnalysis(d, a, name));
    return name;
  },
});

defineCommand('fem.lineChart', {
  icon: 'femLineChart', ko: '선 그래프', en: 'Line chart',
  tipKo: '선을 따른 값을 그래프로 보여 주고 CSV로 저장할 수 있습니다.', tipEn: 'Shows the values along a line as a chart, which can be saved as CSV.',
  enabled: (app) => app.hasDoc() && app.doc().ofType('fem.postLine').length > 0,
  run: async (app) => {
    const doc = app.doc();
    const name = app.selectedObjects().find((n) => doc.get(n)?.type === 'fem.postLine') ?? doc.ofType('fem.postLine').at(-1).name;
    const o = doc.get(name);
    const data = doc.get(o.props.Result)?.props.Data;
    if (!data) { app.notify?.('warning', femErrorText({ code: 'fem.noResult' }, isKo(app))); return null; }
    let svg;
    try { svg = lineChart(data, o.props, isKo(app) ? 'ko' : 'en'); } catch (error) { app.notify?.('error', femErrorText(error, isKo(app))); return null; }
    const v = await app.form({
      ko: `선 그래프: ${o.label}`, en: `Line chart: ${o.label}`, icon: 'femLineChart', preview: svg,
      fields: [{ key: 'csv', kind: 'bool', ko: 'CSV 파일로 저장', en: 'Save as a CSV file', value: false }],
      okLabel: { ko: '닫기', en: 'Close' }, noCancel: true,
    });
    if (v?.csv) await app.saveFile?.(`${o.label}.csv`, lineCsv(data, o.props), 'text/csv', 'csv');
    return svg;
  },
});

/** Plays a result: a mode or buckling shape swinging, the transient time steps, or the load growing (deformation). */
export async function animateResult(app, name, { cycles = 2, steps = 24, delay = 50 } = {}) {
  const doc = app.doc();
  const o = doc.get(name);
  const data = o?.props.Data;
  if (!data) return 0;
  let frames = 0;
  doc.openTransaction('fem.animate');
  try {
    if (data.frames?.length && (o.props.ResultType === 'Temperature' || !data.disp)) {
      for (let k = 1; k <= data.frames.length; k++) { doc.setProp(name, 'Frame', k); await app.recompute?.(); app.syncScene?.(); frames++; if (delay) await new Promise((r) => setTimeout(r, delay)); }
    } else {
      const swing = Boolean(data.modes?.length);
      const total = swing ? cycles * steps : steps;
      for (let i = 0; i <= total; i++) {
        doc.setProp(name, 'AnimationPhase', swing ? Math.sin((2 * Math.PI * i) / steps) : i / steps);
        await app.recompute?.(); app.syncScene?.(); frames++;
        if (delay) await new Promise((r) => setTimeout(r, delay));
      }
    }
  } finally { doc.abortTransaction(); }
  await app.recompute?.();
  return frames;
}

defineCommand('fem.animate', {
  icon: 'femAnimate', ko: '결과 애니메이션', en: 'Animate result',
  tipKo: '모드·좌굴 모양을 흔들어 보이거나, 과도 해석의 시간 단계나 하중이 커지는 변형을 차례로 보여 줍니다.', tipEn: 'Swings a mode or buckling shape, or steps through the transient time steps or the growing deformation.',
  enabled: hasResult,
  run: async (app) => {
    const v = await app.form({ ko: '결과 애니메이션', en: 'Animate result', icon: 'femAnimate', fields: [
      { key: 'cycles', kind: 'int', ko: '반복 수 (모드)', en: 'Cycles (modes)', value: 2, min: 1, max: 20 },
      { key: 'steps', kind: 'int', ko: '한 주기 단계 수', en: 'Steps per cycle', value: 24, min: 4, max: 200 },
      { key: 'delay', kind: 'int', ko: '단계 간격 (ms)', en: 'Step delay (ms)', value: 50, min: 0, max: 2000 },
    ] });
    if (!v) return null;
    return animateResult(app, resultOf(app), v);
  },
});

// ───────────────────────── workbench

const G = {
  model: ['fem.analysis', 'fem.materialSolid', 'fem.fluid'],
  meshing: ['fem.mesh', 'fem.mesh2d', 'fem.beamSection', 'fem.shellThickness', 'fem.meshRegion', 'fem.meshGroup', 'fem.meshGenerate', 'fem.meshQuality', 'fem.meshExport', 'fem.meshImport'],
  supports: ['fem.fixed', 'fem.symmetry', 'fem.displacement', 'fem.transform', 'fem.spring', 'fem.planeRotation'],
  loads: ['fem.force', 'fem.pressure', 'fem.lineLoad', 'fem.gravity', 'fem.centrif'],
  bodies: ['fem.contact', 'fem.tie', 'fem.sectionPrint'],
  thermal: ['fem.temperature', 'fem.heatFlux', 'fem.convection', 'fem.initialTemperature', 'fem.bodyHeatSource'],
  electric: ['fem.electricPotential', 'fem.electricCharge', 'fem.currentSource', 'fem.currentDensity', 'fem.magneticPotential', 'fem.magneticRegion'],
  flow: ['fem.flowVelocity', 'fem.flowPressure', 'fem.flowWall'],
  solvers: ['fem.solverStatic', 'fem.solverFrequency', 'fem.solverBuckling', 'fem.solverThermal', 'fem.solverTransient', 'fem.solverThermoMech', 'fem.solverNonlinear', 'fem.solverHarmonic', 'fem.solverElectrostatic', 'fem.solverCurrent', 'fem.solverFlow', 'fem.solverMagnetostatic'],
  results: ['fem.resultShow', 'fem.animate', 'fem.resultSummary', 'fem.exportCsv', 'fem.resultExportVtk', 'fem.purgeResults'],
  post: ['fem.postClip', 'fem.postClipScalar', 'fem.postCut', 'fem.postContours', 'fem.postGlyph', 'fem.postWarp', 'fem.postLine', 'fem.lineChart', 'fem.postProbe', 'fem.postCalc', 'fem.resultCombine'],
};

defineWorkbench('fem', {
  icon: 'femWorkbench', ko: 'FEM', en: 'FEM', order: 80,
  tipKo: 'FEM 워크벤치: 유한 요소 해석 (구조·좌굴·비선형·열·전기·유동)', tipEn: 'FEM workbench: finite element analysis (structural, buckling, nonlinear, thermal, electric, flow)',
  toolbars: [
    { id: 'fem.model', ko: '모델', en: 'Model', items: [...G.model, 'fem.mesh', { flyout: G.meshing.filter((c) => c !== 'fem.mesh' && c !== 'fem.meshGenerate'), icon: 'femMesh2d', ko: '요소·메시 도구', en: 'Elements and mesh tools' }, 'fem.meshGenerate'] },
    {
      id: 'fem.constraints', ko: '구속·하중', en: 'Constraints and loads', items: [
        { flyout: G.supports, icon: 'femFixed', ko: '구속', en: 'Constraints' },
        { flyout: G.loads, icon: 'femForce', ko: '하중', en: 'Loads' },
        { flyout: G.bodies, icon: 'femContact', ko: '몸체 사이', en: 'Between bodies' },
        { flyout: G.thermal, icon: 'femTemperature', ko: '열 조건', en: 'Thermal conditions' },
        { flyout: G.electric, icon: 'femElectricPotential', ko: '전기·자기 조건', en: 'Electric and magnetic conditions' },
        { flyout: G.flow, icon: 'femFlowVelocity', ko: '유동 조건', en: 'Flow conditions' },
      ],
    },
    { id: 'fem.solving', ko: '해석', en: 'Solve', items: [{ flyout: G.solvers, icon: 'femSolverStatic', ko: '해석 종류', en: 'Analysis type' }, 'fem.solve'] },
    { id: 'fem.results', ko: '결과', en: 'Results', items: [...G.results.slice(0, 3), { flyout: G.post, icon: 'femPostClip', ko: '후처리', en: 'Post-processing' }, ...G.results.slice(3)] },
  ],
  menus: [
    {
      id: 'fem', ko: 'FEM', en: 'FEM', items: [
        ...G.model, '-',
        { sub: { ko: '구속', en: 'Constraints', icon: 'femFixed', items: G.supports } },
        { sub: { ko: '하중', en: 'Loads', icon: 'femForce', items: G.loads } },
        { sub: { ko: '몸체 사이', en: 'Between bodies', icon: 'femContact', items: G.bodies } },
        { sub: { ko: '열 조건', en: 'Thermal conditions', icon: 'femTemperature', items: G.thermal } },
        { sub: { ko: '전기·자기 조건', en: 'Electric and magnetic conditions', icon: 'femElectricPotential', items: G.electric } },
        { sub: { ko: '유동 조건', en: 'Flow conditions', icon: 'femFlowVelocity', items: G.flow } },
        '-', { sub: { ko: '요소·메시', en: 'Elements and mesh', icon: 'femMesh', items: G.meshing } }, '-',
        { sub: { ko: '해석 종류', en: 'Analysis type', icon: 'femSolverStatic', items: G.solvers } }, 'fem.solve', '-',
        ...G.results, { sub: { ko: '후처리', en: 'Post-processing', icon: 'femPostClip', items: G.post } },
      ],
    },
  ],
});

export const FEM_LOADED = true;
export { CONSTRAINT_TYPES, RESULT_TYPES };
