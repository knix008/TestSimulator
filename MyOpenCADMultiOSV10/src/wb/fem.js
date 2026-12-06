// FEM workbench: finite element analysis of solids — an analysis container with solid materials, constraints
// (fixed, symmetry, displacement, force on faces or edges, pressure, self weight, temperature, heat flux,
// convection), a tetrahedral mesh of each body, a solver (linear static, natural frequencies, steady heat
// conduction) and result objects coloured by von Mises stress, displacement, principal stress, safety factor,
// temperature or mode shape, with a legend, a deformation scale, a summary and CSV export.
//
// The types live in fem-types.js, the gathering and solving in fem-solve.js (solvers: cad/fem), the pictures and
// tables in fem-results.js. Solving runs only on the 'fem.solve' command; the result object keeps the data, so a
// recompute only redraws.
import { defineCommand, defineWorkbench } from './registry.js';
import { tetMesh } from '../cad/fem/mesh.js';
import './fem-types.js';
import { shapeStamp } from './fem-types.js';
import { analysisOf, membersOf, solveAnalysis, surfaceOf, CONSTRAINT_TYPES } from './fem-solve.js';
import { availableTypes, resultCsv, summaryLines, RESULT_TYPES, RESULT_NAMES, fieldOf, formatValue } from './fem-results.js';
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
  if (out.data.kind === 'modal') doc.setProp(name, 'Mode', Math.min(obj.props.Mode, out.data.modes.length));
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
  const t = tetMesh(surfaceOf(shape), { size: m.props.ElementSize > 0 ? m.props.ElementSize : null, resolution: m.props.Resolution, order: m.props.SecondOrder ? 2 : 1, curved: m.props.Curved });
  if (!t.ok) throw Object.assign(new Error(`fem.meshFailed: ${t.error}`), { code: 'fem.meshFailed', detail: t.error });
  const npf = t.faces.npf; const seen = new Set(); const segments = [];
  const r6 = (x) => Number(x.toPrecision(6));
  for (let f = 0; f < t.faces.nf && segments.length < 6 * 40000; f++) {
    const c = [t.faces.nodes[npf * f], t.faces.nodes[npf * f + 1], t.faces.nodes[npf * f + 2]];
    for (let k = 0; k < 3; k++) {
      const a = c[k]; const b = c[(k + 1) % 3]; const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      segments.push(r6(t.nodes[3 * a]), r6(t.nodes[3 * a + 1]), r6(t.nodes[3 * a + 2]), r6(t.nodes[3 * b]), r6(t.nodes[3 * b + 1]), r6(t.nodes[3 * b + 2]));
    }
  }
  const info = { nodes: t.nn, elements: t.ne, order: t.order, size: t.size, quality: t.quality?.min ?? 0 };
  return { preview: { segments, stamp: shapeStamp(R, shape) }, info };
}

const infoText = (info, ko) => (ko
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
  }[d];
  const msg = {
    'fem.noMesh': ['해석에 FEM 메시가 없습니다. 모양을 골라 FEM 메시를 추가하세요.', 'The analysis has no FEM mesh: select a shape and add an FEM mesh.'],
    'fem.noShape': [`메시할 모양이 없습니다${d ? `: ${d}` : ''}.`, `There is no shape to mesh${d ? `: ${d}` : ''}.`],
    'fem.meshFailed': ['메시를 만들 수 없습니다.', 'The mesh could not be made.'],
    'fem.solveFailed': ['해석할 수 없습니다.', 'The analysis could not be solved.'],
    'fem.noAnalysis': ['해석이 없습니다. 먼저 해석을 만드세요.', 'There is no analysis: make one first.'],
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

const CONSTRAINT_COMMANDS = [
  ['fem.fixed', 'fem.fixed', 'femFixed', '고정 구속', 'Fixed constraint', '고른 면을 움직이지 않게 고정합니다.', 'Holds the picked faces in place.', faceProps],
  ['fem.symmetry', 'fem.symmetry', 'femSymmetry', '대칭 구속', 'Symmetry constraint', '고른 면이 법선 방향으로만 막힙니다 (대칭면·롤러).', 'The picked faces cannot move along their normal (symmetry plane, roller).', faceProps],
  ['fem.displacement', 'fem.displacement', 'femDisplacement', '변위 구속', 'Displacement constraint', '고른 면의 X·Y·Z 변위를 정한 값으로 둡니다 (지정하지 않은 방향은 자유).', 'Sets the X, Y and Z displacement of the picked faces (directions not set stay free).', faceProps],
  ['fem.force', 'fem.force', 'femForce', '힘', 'Force', '고른 면이나 모서리에 전체 힘(N)을 고르게 나눠 가합니다.', 'Applies a total force (N) spread evenly over the picked faces or edges.', (app) => ({ References: pickedRefs(app, /^(Face|Edge)\d+$/) })],
  ['fem.pressure', 'fem.pressure', 'femPressure', '압력', 'Pressure', '고른 면을 수직으로 누르는 압력(MPa)을 가합니다.', 'Applies a pressure (MPa) normal to the picked faces.', faceProps],
  ['fem.temperature', 'fem.temperature', 'femTemperature', '온도 조건', 'Temperature', '열 해석: 고른 면의 온도를 정합니다.', 'Thermal analysis: sets the temperature of the picked faces.', faceProps],
  ['fem.heatFlux', 'fem.heatFlux', 'femHeatFlux', '열 유입', 'Heat flux', '열 해석: 고른 면으로 들어오는 열(W)을 정합니다.', 'Thermal analysis: the heat (W) flowing in through the picked faces.', faceProps],
  ['fem.convection', 'fem.convection', 'femConvection', '대류', 'Convection', '열 해석: 고른 면이 주위 공기와 열을 주고받습니다 (열전달 계수, 주위 온도).', 'Thermal analysis: the picked faces exchange heat with the surroundings (film coefficient, ambient temperature).', faceProps],
];

for (const [id, type, icon, ko, en, tipKo, tipEn, props] of CONSTRAINT_COMMANDS) {
  defineCommand(id, { icon, ko, en, tipKo, tipEn, enabled: (app) => app.hasDoc(), run: (app) => createMember(app, type, props(app)) });
}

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
    await new Promise((resolve) => setTimeout(resolve, 30));
    let out;
    try { out = solveAnalysis(doc, a, { shapeOf: (n) => doc.results.get(n)?.shape ?? null }); } catch (error) {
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
    const head = s.kind === 'static' ? T(app, `최대 응력 ${formatValue(s.maxStress)} MPa · 최대 변위 ${formatValue(s.maxDisplacement)} mm`, `Max stress ${formatValue(s.maxStress)} MPa · max displacement ${formatValue(s.maxDisplacement)} mm`)
      : s.kind === 'modal' ? T(app, `1차 고유 진동수 ${formatValue(s.frequencies[0])} Hz`, `First natural frequency ${formatValue(s.frequencies[0])} Hz`)
        : T(app, `온도 ${formatValue(s.min)} ~ ${formatValue(s.max)} °C`, `Temperature ${formatValue(s.min)} to ${formatValue(s.max)} °C`);
    app.notify?.(s.converged === false ? 'warning' : 'success', head);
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
        { key: 'ResultType', kind: 'enum', ko: '결과 종류', en: 'Result type', value: types.includes(o.props.ResultType) ? o.props.ResultType : types[0], options: types.map((t) => ({ value: t, ko: RESULT_NAMES[t][0], en: RESULT_NAMES[t][1] })) },
        ...(o.props.Data.kind === 'modal' ? [{ key: 'Mode', kind: 'enum', ko: '모드', en: 'Mode', value: o.props.Mode, options: o.props.Data.modes.map((m, i) => ({ value: i + 1, ko: `${i + 1}: ${formatValue(m.frequency)} Hz`, en: `${i + 1}: ${formatValue(m.frequency)} Hz` })) }] : []),
        { key: 'ShowDeformed', kind: 'bool', ko: '변형 형상', en: 'Deformed shape', value: o.props.ShowDeformed },
        { key: 'DeformationScale', kind: 'float', ko: '변형 배율 (0 = 자동)', en: 'Deformation scale (0 = automatic)', value: o.props.DeformationScale, min: 0 },
        { key: 'AutoRange', kind: 'bool', ko: '색 범위 자동', en: 'Automatic colour range', value: o.props.AutoRange },
        { key: 'RangeMin', kind: 'float', ko: '색 범위 최소', en: 'Colour range min', value: o.props.RangeMin },
        { key: 'RangeMax', kind: 'float', ko: '색 범위 최대', en: 'Colour range max', value: o.props.RangeMax },
        { key: 'ShowLegend', kind: 'bool', ko: '범례', en: 'Legend', value: o.props.ShowLegend },
      ],
    });
    if (!v) return null;
    await app.transact('fem.resultShow', (d) => { for (const [k, x] of Object.entries(v)) if (x != null) d.setProp(name, k, k === 'Mode' ? Number(x) : x); });
    await app.recompute?.();
    const f = fieldOf(doc.get(name).props.Data, doc.get(name).props.ResultType, doc.get(name).props.Mode);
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
      if (t === 'Mode shape') continue;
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

// ───────────────────────── workbench

defineWorkbench('fem', {
  icon: 'femWorkbench', ko: 'FEM', en: 'FEM', order: 80,
  tipKo: 'FEM 워크벤치: 유한 요소 해석 (정적·고유 진동수·열)', tipEn: 'FEM workbench: finite element analysis (static, frequency, thermal)',
  toolbars: [
    { id: 'fem.model', ko: '모델', en: 'Model', items: ['fem.analysis', 'fem.materialSolid', 'fem.mesh', 'fem.meshGenerate'] },
    {
      id: 'fem.constraints', ko: '구속·하중', en: 'Constraints and loads', items: [
        { flyout: ['fem.fixed', 'fem.symmetry', 'fem.displacement'], icon: 'femFixed', ko: '구속', en: 'Constraints' },
        { flyout: ['fem.force', 'fem.pressure', 'fem.gravity'], icon: 'femForce', ko: '하중', en: 'Loads' },
        { flyout: ['fem.temperature', 'fem.heatFlux', 'fem.convection'], icon: 'femTemperature', ko: '열 조건', en: 'Thermal conditions' },
      ],
    },
    { id: 'fem.solving', ko: '해석', en: 'Solve', items: [{ flyout: ['fem.solverStatic', 'fem.solverFrequency', 'fem.solverThermal'], icon: 'femSolverStatic', ko: '해석 종류', en: 'Analysis type' }, 'fem.solve'] },
    { id: 'fem.results', ko: '결과', en: 'Results', items: ['fem.resultShow', 'fem.resultSummary', 'fem.exportCsv', 'fem.purgeResults'] },
  ],
  menus: [
    {
      id: 'fem', ko: 'FEM', en: 'FEM', items: [
        'fem.analysis', 'fem.materialSolid', '-',
        { sub: { ko: '구속', en: 'Constraints', icon: 'femFixed', items: ['fem.fixed', 'fem.symmetry', 'fem.displacement'] } },
        { sub: { ko: '하중', en: 'Loads', icon: 'femForce', items: ['fem.force', 'fem.pressure', 'fem.gravity'] } },
        { sub: { ko: '열 조건', en: 'Thermal conditions', icon: 'femTemperature', items: ['fem.temperature', 'fem.heatFlux', 'fem.convection'] } },
        '-', 'fem.mesh', 'fem.meshGenerate', '-',
        'fem.solverStatic', 'fem.solverFrequency', 'fem.solverThermal', 'fem.solve', '-',
        'fem.resultShow', 'fem.resultSummary', 'fem.exportCsv', 'fem.purgeResults',
      ],
    },
  ],
});

export const FEM_LOADED = true;
export { CONSTRAINT_TYPES, RESULT_TYPES };
