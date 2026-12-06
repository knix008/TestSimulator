// Mesh workbench: triangle meshes kept in the document (imported files, primitives, meshes made from shapes) and
// parametric operations on them — booleans, decimation, smoothing, hole filling, harmonizing, removing small pieces,
// scaling, cross-sections, curvature plots — plus conversion to and from kernel solids, analysis and repair.
// The mesh toolkit is mesh-kit.js; the file formats are io/mesh-formats.js.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { refine } from '../core/geom.js';
import { importerFor, exporterFor } from '../io/formats.js';
import { rep } from '../cad/kernel.js';
import { defineCommand, defineWorkbench, createCommand } from './registry.js';
import {
  packMesh, unpackMesh, placeMesh, analyseMesh, analysisText, inputMesh, resultMesh, shapeToMesh, meshToSolid,
  boxMesh, cylinderMesh, coneMesh, sphereMesh, ellipsoidMesh, torusMesh, booleanMeshes, decimateMesh, smoothMesh,
  harmonizeMesh, fillHoles, removeSmallComponents, splitComponents, crossSections, curvatures, colorScale, scaleMesh,
  repairMesh, meshBounds, flipTriangles,
} from './mesh-kit.js';
import { refineMesh } from './mesh-tools.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

/** A mesh result: the mesh and its analysis. */
export const meshResult = (mesh, extra = {}) => ({ mesh, info: analyseMesh(mesh), ...extra });

// ───────────────────────── the stored mesh

defineType('mesh.feature', {
  wb: 'mesh', icon: 'meshFeature', ko: '메시', en: 'Mesh', base: 'Mesh', kind: 'mesh',
  props: [
    P('Mesh', 'data', null, L('메시 데이터', 'Mesh data', 'Mesh', { hidden: true })),
    P('Scale', 'vector', [1, 1, 1], L('배율 (X, Y, Z)', 'Scale (X, Y, Z)', 'Mesh')),
    P('Source', 'string', '', L('출처', 'Source', 'Mesh', { readOnly: true })),
  ],
  build: (o) => {
    const local = unpackMesh(o.props.Mesh);
    if (!local.triangles.length) throw codeError('mesh.empty');
    const s = o.props.Scale.map((v) => (Number(v) === 0 ? 1 : Number(v)));
    return meshResult(placeMesh(local, o.props.Placement, s));
  },
});

// ───────────────────────── primitives (sampled)

const placed = (o, mesh) => meshResult(placeMesh(mesh, o.props.Placement));
const SAMPLING = (def = 48) => P('Sampling', 'int', def, L('나눔 수', 'Sampling', 'Mesh', { min: 3, max: 2048 }));

defineType('mesh.cube', {
  wb: 'mesh', icon: 'meshCube', ko: '메시 직육면체', en: 'Mesh cube', base: 'MeshCube', kind: 'mesh',
  props: [P('Length', 'length', 10, L('길이', 'Length', 'Cube', { min: 1e-7 })), P('Width', 'length', 10, L('너비', 'Width', 'Cube', { min: 1e-7 })), P('Height', 'length', 10, L('높이', 'Height', 'Cube', { min: 1e-7 }))],
  build: (o) => placed(o, boxMesh(o.props.Length, o.props.Width, o.props.Height)),
});

defineType('mesh.cylinder', {
  wb: 'mesh', icon: 'meshCylinder', ko: '메시 원기둥', en: 'Mesh cylinder', base: 'MeshCylinder', kind: 'mesh',
  props: [P('Radius', 'length', 2, L('반지름', 'Radius', 'Cylinder', { min: 1e-7 })), P('Length', 'length', 10, L('길이', 'Length', 'Cylinder', { min: 1e-7 })), SAMPLING()],
  build: (o) => placed(o, cylinderMesh(o.props.Radius, o.props.Length, o.props.Sampling)),
});

defineType('mesh.cone', {
  wb: 'mesh', icon: 'meshCone', ko: '메시 원뿔', en: 'Mesh cone', base: 'MeshCone', kind: 'mesh',
  props: [P('Radius1', 'length', 2, L('아래 반지름', 'Radius 1', 'Cone', { min: 0 })), P('Radius2', 'length', 0, L('위 반지름', 'Radius 2', 'Cone', { min: 0 })), P('Length', 'length', 10, L('길이', 'Length', 'Cone', { min: 1e-7 })), SAMPLING()],
  build: (o) => {
    if (o.props.Radius1 <= 0 && o.props.Radius2 <= 0) throw codeError('badValue', 'radius');
    return placed(o, coneMesh(o.props.Radius1, o.props.Radius2, o.props.Length, o.props.Sampling));
  },
});

defineType('mesh.sphere', {
  wb: 'mesh', icon: 'meshSphere', ko: '메시 구', en: 'Mesh sphere', base: 'MeshSphere', kind: 'mesh',
  props: [P('Radius', 'length', 5, L('반지름', 'Radius', 'Sphere', { min: 1e-7 })), SAMPLING()],
  build: (o) => placed(o, sphereMesh(o.props.Radius, o.props.Sampling)),
});

defineType('mesh.ellipsoid', {
  wb: 'mesh', icon: 'meshEllipsoid', ko: '메시 타원체', en: 'Mesh ellipsoid', base: 'MeshEllipsoid', kind: 'mesh',
  props: [P('Radius1', 'length', 2, L('반지름 1 (Z)', 'Radius 1 (Z)', 'Ellipsoid', { min: 1e-7 })), P('Radius2', 'length', 4, L('반지름 2 (X, Y)', 'Radius 2 (X, Y)', 'Ellipsoid', { min: 1e-7 })), SAMPLING()],
  build: (o) => placed(o, ellipsoidMesh(o.props.Radius2, o.props.Radius2, o.props.Radius1, o.props.Sampling)),
});

defineType('mesh.torus', {
  wb: 'mesh', icon: 'meshTorus', ko: '메시 토러스', en: 'Mesh torus', base: 'MeshTorus', kind: 'mesh',
  props: [P('Radius1', 'length', 8, L('반지름 1', 'Radius 1', 'Torus', { min: 1e-7 })), P('Radius2', 'length', 2, L('반지름 2', 'Radius 2', 'Torus', { min: 1e-7 })), SAMPLING(), P('SamplingTube', 'int', 24, L('관 나눔 수', 'Tube sampling', 'Torus', { min: 3, max: 1024 }))],
  build: (o) => {
    if (o.props.Radius2 >= o.props.Radius1) throw codeError('badValue', 'Radius2 < Radius1');
    return placed(o, torusMesh(o.props.Radius1, o.props.Radius2, o.props.Sampling, o.props.SamplingTube));
  },
});

// ───────────────────────── conversions

/** Mesher settings: standard (deflections), maximum edge length (standard, then long edges split), fineness. */
export const MESHER_MODES = ['Standard', 'MaxLength', 'Fineness'];
const MESHER_MODE_LABELS = { Standard: { ko: '표준 (편차)', en: 'Standard (deflection)' }, MaxLength: { ko: '최대 모서리 길이', en: 'Maximum edge length' }, Fineness: { ko: '조밀도 단계', en: 'Fineness' } };
export const FINENESS = ['VeryCoarse', 'Coarse', 'Moderate', 'Fine', 'VeryFine'];
const FINENESS_LABELS = { VeryCoarse: { ko: '아주 거칠게', en: 'Very coarse' }, Coarse: { ko: '거칠게', en: 'Coarse' }, Moderate: { ko: '보통', en: 'Moderate' }, Fine: { ko: '곱게', en: 'Fine' }, VeryFine: { ko: '아주 곱게', en: 'Very fine' } };
const FINENESS_STEPS = { VeryCoarse: [0.02, 40], Coarse: [0.01, 30], Moderate: [0.005, 20], Fine: [0.002, 12], VeryFine: [0.001, 8] };

/** The mesh of a shape with the mesher settings of a mesh.fromShape object's properties. */
export function mesherMesh(shape, p) {
  let diag = 10;
  try { const [lo, hi] = shape.boundingBox.bounds; diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 10; } catch { /* no box */ }
  if (p.Mode === 'Fineness') { const [rel, deg] = FINENESS_STEPS[p.Fineness] ?? FINENESS_STEPS.Moderate; return shapeToMesh(shape, { tolerance: Math.max(1e-4, diag * rel), angularTolerance: (deg * Math.PI) / 180 }); }
  const tolerance = p.Relative ? Math.max(1e-4, (diag * p.LinearDeflection) / 100) : p.LinearDeflection;
  const m = shapeToMesh(shape, { tolerance, angularTolerance: (p.AngularDeflection * Math.PI) / 180 });
  return p.Mode === 'MaxLength' ? refineMesh(m, p.MaxLength) : m;
}

defineType('mesh.fromShape', {
  wb: 'mesh', icon: 'meshFromShape', ko: '모양에서 메시', en: 'Mesh from shape', base: 'MeshFromShape', kind: 'mesh', placement: false,
  props: [
    P('Source', 'link', null, L('원본', 'Source', 'Tessellation')),
    P('Mode', 'enum', 'Standard', L('방식', 'Mode', 'Tessellation', { options: MESHER_MODES, optionLabels: MESHER_MODE_LABELS })),
    P('LinearDeflection', 'length', 0.1, L('선형 편차', 'Linear deflection', 'Tessellation', { min: 1e-4 })),
    P('AngularDeflection', 'angle', 28.5, L('각 편차', 'Angular deflection', 'Tessellation', { min: 0.5, max: 90 })),
    P('Relative', 'bool', false, L('크기에 비례한 편차', 'Relative deflection', 'Tessellation', { tip: { ko: '켜면 선형 편차를 모양 대각선에 대한 비율(%)로 읽습니다', en: 'When on, the linear deflection is a percentage of the shape\'s diagonal' } })),
    P('MaxLength', 'length', 2, L('최대 모서리 길이', 'Maximum edge length', 'Tessellation', { min: 1e-4 })),
    P('Fineness', 'enum', 'Moderate', L('조밀도', 'Fineness', 'Tessellation', { options: FINENESS, optionLabels: FINENESS_LABELS })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const r = ctx.result(o.props.Source);
    if (!r.shape) throw codeError('noShape', o.props.Source);
    return meshResult(mesherMesh(r.shape, o.props));
  },
});

defineType('mesh.shapeFromMesh', {
  wb: 'mesh', icon: 'meshToShape', ko: '메시에서 모양', en: 'Shape from mesh', base: 'ShapeFromMesh', placement: false,
  props: [
    P('Source', 'link', null, L('원본 메시', 'Source mesh', 'Conversion')),
    P('Tolerance', 'length', 1e-5, L('꿰매기 허용 오차', 'Sewing tolerance', 'Conversion', { min: 1e-9 })),
    P('Refine', 'bool', true, L('다듬기', 'Refine', 'Conversion')),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    let shape = meshToSolid(inputMesh(ctx, o.props.Source), o.props.Tolerance);
    if (o.props.Refine) { try { shape = refine(ctx.R, shape); } catch { /* keep the facets */ } }
    return { shape };
  },
});

// ───────────────────────── operations

const source = (ko = '원본', en = 'Source') => P('Source', 'link', null, L(ko, en, 'Mesh'));
const opType = (id, def) => defineType(id, {
  wb: 'mesh', kind: 'mesh', placement: false,
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  ...def,
});

defineType('mesh.boolean', {
  wb: 'mesh', icon: 'meshBoolean', ko: '메시 불리언', en: 'Mesh boolean', base: 'MeshBoolean', kind: 'mesh', placement: false,
  props: [
    P('Operation', 'enum', 'Union', L('연산', 'Operation', 'Boolean', { options: ['Union', 'Difference', 'Intersection'] })),
    P('Base', 'link', null, L('기준', 'Base', 'Boolean')),
    P('Tools', 'linkList', [], L('도구', 'Tools', 'Boolean')),
  ],
  children: (o) => [o.props.Base, ...o.props.Tools].filter(Boolean),
  hides: (o) => [o.props.Base, ...o.props.Tools].filter(Boolean),
  build: async (o, ctx) => {
    if (!o.props.Base || !o.props.Tools.length) throw codeError('needTwo');
    const meshes = [o.props.Base, ...o.props.Tools].map((n) => inputMesh(ctx, n));
    return meshResult(await booleanMeshes(meshes, o.props.Operation));
  },
});

opType('mesh.decimate', {
  icon: 'meshDecimate', ko: '메시 줄이기', en: 'Decimate', base: 'Decimated',
  props: [source(), P('Reduction', 'percent', 50, L('줄일 비율', 'Reduction', 'Decimate', { min: 1, max: 99 }))],
  build: async (o, ctx) => meshResult(await decimateMesh(inputMesh(ctx, o.props.Source), o.props.Reduction / 100)),
});

opType('mesh.smooth', {
  icon: 'meshSmooth', ko: '메시 매끄럽게', en: 'Smooth', base: 'Smoothed',
  props: [
    source(),
    P('Method', 'enum', 'Taubin', L('방식', 'Method', 'Smooth', { options: ['Laplace', 'Taubin'] })),
    P('Iterations', 'int', 5, L('반복', 'Iterations', 'Smooth', { min: 1, max: 1000 })),
    P('Lambda', 'float', 0.5, L('람다', 'Lambda', 'Smooth', { min: 0.01, max: 1, step: 0.05 })),
    P('Mu', 'float', 0.53, L('뮤 (Taubin)', 'Mu (Taubin)', 'Smooth', { min: 0.01, max: 1, step: 0.05 })),
    P('MoveBorder', 'bool', false, L('열린 가장자리도 움직임', 'Move open borders', 'Smooth')),
  ],
  build: (o, ctx) => meshResult(smoothMesh(inputMesh(ctx, o.props.Source), { method: o.props.Method, iterations: o.props.Iterations, lambda: o.props.Lambda, mu: o.props.Mu, moveBorder: o.props.MoveBorder })),
});

opType('mesh.harmonize', {
  icon: 'meshHarmonize', ko: '법선 방향 맞추기', en: 'Harmonize normals', base: 'Harmonized',
  props: [source()],
  build: (o, ctx) => meshResult(harmonizeMesh(inputMesh(ctx, o.props.Source))),
});

opType('mesh.flip', {
  icon: 'meshFlip', ko: '법선 뒤집기', en: 'Flip normals', base: 'Flipped',
  props: [source()],
  build: (o, ctx) => { const m = inputMesh(ctx, o.props.Source); return meshResult({ ...m, triangles: flipTriangles(m.triangles) }); },
});

opType('mesh.fillHoles', {
  icon: 'meshFillHoles', ko: '구멍 메우기', en: 'Fill holes', base: 'Filled',
  props: [source(), P('MaxSides', 'int', 0, L('최대 변 수 (0 = 모두)', 'Max sides (0 = all)', 'Fill holes', { min: 0, max: 100000 }))],
  build: (o, ctx) => { const { mesh, filled } = fillHoles(inputMesh(ctx, o.props.Source), o.props.MaxSides); return meshResult(mesh, { filled }); },
});

opType('mesh.removeComponents', {
  icon: 'meshRemoveComponents', ko: '작은 조각 없애기', en: 'Remove small components', base: 'Cleaned',
  props: [source(), P('MinFacets', 'int', 10, L('최소 면 수', 'Minimum facets', 'Components', { min: 1, max: 10000000 }))],
  build: (o, ctx) => {
    const m = removeSmallComponents(inputMesh(ctx, o.props.Source), o.props.MinFacets);
    if (!m.triangles.length) throw codeError('mesh.empty');
    return meshResult(m);
  },
});

opType('mesh.scale', {
  icon: 'meshScale', ko: '메시 크기 조절', en: 'Scale mesh', base: 'ScaledMesh',
  props: [source(), P('Factors', 'vector', [2, 2, 2], L('배율 (X, Y, Z)', 'Factors (X, Y, Z)', 'Scale')), P('Center', 'vector', [0, 0, 0], L('중심', 'Center', 'Scale'))],
  build: (o, ctx) => {
    const f = o.props.Factors.map((v) => (Number(v) === 0 ? 1 : Number(v)));
    return meshResult(scaleMesh(inputMesh(ctx, o.props.Source), f, o.props.Center));
  },
});

opType('mesh.crossSections', {
  icon: 'meshCrossSections', ko: '단면들', en: 'Cross-sections', base: 'CrossSections', kind: 'shape',
  props: [
    source(),
    P('Axis', 'enum', 'Z', L('축', 'Axis', 'Sections', { options: ['X', 'Y', 'Z'] })),
    P('Count', 'int', 10, L('단면 수', 'Count', 'Sections', { min: 1, max: 1000 })),
    P('Start', 'length', 0, L('시작 (끝과 같으면 자동)', 'Start (auto when = end)', 'Sections')),
    P('End', 'length', 0, L('끝', 'End', 'Sections')),
  ],
  hides: () => [],
  build: (o, ctx) => {
    const m = inputMesh(ctx, o.props.Source);
    const axis = 'XYZ'.indexOf(o.props.Axis);
    let a = o.props.Start; let b = o.props.End; const n = o.props.Count;
    let positions;
    if (Math.abs(b - a) < 1e-12) {
      const bb = meshBounds(m); a = bb.min[axis]; b = bb.max[axis];
      // Inside the body: planes at the middles of n equal slices.
      positions = Array.from({ length: n }, (_, i) => a + ((i + 0.5) * (b - a)) / n);
    } else positions = n === 1 ? [a] : Array.from({ length: n }, (_, i) => a + (i * (b - a)) / (n - 1));
    const lines = crossSections(m, axis, positions).map((l) => ({ points: l.points, closed: l.closed }));
    return { lines, sections: lines.length, positions };
  },
});

const CURVATURE_KINDS = ['Mean', 'Gaussian', 'Maximum', 'Minimum', 'Absolute'];
opType('mesh.curvature', {
  icon: 'meshCurvature', ko: '곡률 표시', en: 'Curvature plot', base: 'Curvature',
  props: [source(), P('Type', 'enum', 'Mean', L('곡률 종류', 'Curvature type', 'Curvature', { options: CURVATURE_KINDS }))],
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const m = inputMesh(ctx, o.props.Source);
    const c = curvatures(m);
    const values = o.props.Type === 'Gaussian' ? c.gaussian : o.props.Type === 'Maximum' ? c.max : o.props.Type === 'Minimum' ? c.min
      : o.props.Type === 'Absolute' ? c.max.map((v, i) => Math.max(Math.abs(v), Math.abs(c.min[i]))) : c.mean;
    const { colors, lo, hi } = colorScale(values);
    let min = Infinity, max = -Infinity, sum = 0;
    for (const v of values) { if (v < min) min = v; if (v > max) max = v; sum += v; }
    return meshResult({ ...m, colors }, { curvature: { type: o.props.Type, values, min, max, mean: values.length ? sum / values.length : 0, scaleLow: lo, scaleHigh: hi, meanValues: c.mean, gaussianValues: c.gaussian, maxValues: c.max, minValues: c.min } });
  },
});

// ───────────────────────── command helpers

const docOf = (app) => app.doc();
const resultOf = (app, n) => docOf(app)?.results?.get(n) ?? null;
const isMesh = (app, n) => Boolean(resultOf(app, n)?.mesh);
const sel = (app) => app.selectedObjects();
const selMeshes = (app) => sel(app).filter((n) => isMesh(app, n));
const selShapes = (app) => sel(app).filter((n) => app.hasShape(n));
const selMeshLike = (app) => sel(app).filter((n) => isMesh(app, n) || app.hasShape(n));
const tr = (app, ko, en) => (app.lang() === 'ko' ? ko : en);
const labelOf = (app, n) => docOf(app)?.get(n)?.label ?? n;

/** Adds mesh.feature objects for meshes (world coordinates) in one undo step; returns their names. */
export function addMeshObjects(app, items, label) {
  return app.transact(label, () => items.map(({ mesh, label: l, source: s }) => docOf(app).addObject('mesh.feature', { props: { Mesh: packMesh(mesh), Source: s ?? '' }, label: docOf(app).uniqueLabel(l) }).name));
}

const MESH_EXTS = ['stl', 'obj', 'ply', 'off', 'amf', '3mf', 'gltf', 'glb', 'wrl', 'vrml', 'smf', 'nas', 'bdf', 'x3d', 'x3dz', 'asy', 'py'];

/** Imports files through their formats; returns the names made. */
export async function importFiles(app, files) {
  const made = [];
  const doc = docOf(app);
  for (const f of files) {
    const fmt = importerFor(f.name);
    if (!fmt) { app.notify('error', tr(app, `알 수 없는 형식: ${f.name}`, `Unknown format: ${f.name}`)); continue; }
    const data = fmt.binary ? f.bytes : new TextDecoder().decode(f.bytes);
    // The import is asynchronous: one undo step around it (doc.transact would close before it ends).
    doc.openTransaction(tr(app, `${f.name} 가져오기`, `Import ${f.name}`));
    try {
      made.push(...((await fmt.import(data, { doc, R: rep(), name: f.name, language: app.lang() })) ?? []));
      doc.commitTransaction();
    } catch (error) { doc.abortTransaction(); app.notify('error', `${f.name}: ${error?.message ?? error}`); }
  }
  if (made.length) { await app.recompute(); app.select?.(made); }
  return made;
}

/** Asks for a format among `exts` and saves the selection through it. */
export async function exportSelection(app, names, exts, title) {
  const doc = docOf(app);
  const offered = exts.filter((e) => exporterFor(e));
  if (!offered.length || !names.length) return null;
  const res = await app.form({ title, fields: [{ key: 'format', kind: 'enum', label: tr(app, '형식', 'Format'), value: offered[0], options: offered.map((e) => ({ value: e, label: `${exporterFor(e).en ?? e} (.${e})` })) }] });
  if (!res) return null;
  const fmt = exporterFor(res.format);
  const base = names.length === 1 ? labelOf(app, names[0]) : doc.label ?? 'export';
  const fileName = `${String(base).replace(/[\\/:*?"<>|]+/g, '_')}.${res.format}`;
  const data = await fmt.export(names, { doc, R: rep(), name: fileName, language: app.lang() });
  await app.saveFile(fileName, data, fmt.mime);
  return fileName;
}

// ───────────────────────── commands

for (const id of ['mesh.cube', 'mesh.cylinder', 'mesh.cone', 'mesh.sphere', 'mesh.ellipsoid', 'mesh.torus']) createCommand(id, id);

const one = (pick) => ({ needs: (app) => pick(app).length >= 1, from: (app) => ({ Source: pick(app)[0] }), hide: (p) => [p.Source] });
createCommand('mesh.fromShape', 'mesh.fromShape', { ...one(selShapes), tipKo: '선택한 모양을 삼각형 메시로 바꿉니다.', tipEn: 'Tessellates the selected shape into a triangle mesh.' });
createCommand('mesh.toShape', 'mesh.shapeFromMesh', { ...one(selMeshes), task: false, tipKo: '닫힌 메시를 커널 솔리드로 바꿉니다.', tipEn: 'Turns a closed mesh into a kernel solid.' });
createCommand('mesh.decimate', 'mesh.decimate', one(selMeshLike));
createCommand('mesh.smooth', 'mesh.smooth', one(selMeshLike));
createCommand('mesh.harmonize', 'mesh.harmonize', { ...one(selMeshes), task: false });
createCommand('mesh.flip', 'mesh.flip', { ...one(selMeshes), task: false });
createCommand('mesh.fillHoles', 'mesh.fillHoles', one(selMeshes));
createCommand('mesh.removeComponents', 'mesh.removeComponents', one(selMeshes));
createCommand('mesh.scale', 'mesh.scale', one(selMeshLike));
createCommand('mesh.crossSections', 'mesh.crossSections', { needs: (app) => selMeshLike(app).length >= 1, from: (app) => ({ Source: selMeshLike(app)[0] }) });
createCommand('mesh.curvature', 'mesh.curvature', one(selMeshLike));
for (const [id, op, ko, en] of [['mesh.union', 'Union', '메시 합치기', 'Mesh union'], ['mesh.difference', 'Difference', '메시 빼기', 'Mesh difference'], ['mesh.intersection', 'Intersection', '메시 교집합', 'Mesh intersection']]) {
  createCommand(id, 'mesh.boolean', {
    icon: `mesh${op}`, ko, en,
    needs: (app) => selMeshLike(app).length >= 2,
    from: (app) => { const [a, ...rest] = selMeshLike(app); return { Operation: op, Base: a, Tools: rest }; },
    hide: (p) => [p.Base, ...p.Tools], task: false,
  });
}

defineCommand('mesh.import', {
  icon: 'meshImport', ko: '메시 가져오기', en: 'Import mesh', tipKo: 'STL, OBJ, PLY, OFF, AMF, 3MF, glTF, VRML, SMF, NAS 파일을 메시로 가져옵니다.', tipEn: 'Imports STL, OBJ, PLY, OFF, AMF, 3MF, glTF, VRML, SMF or NAS files as meshes.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: MESH_EXTS.filter((e) => importerFor(`x.${e}`)).map((e) => `.${e}`), multiple: true });
    if (!files?.length) return null;
    return importFiles(app, files);
  },
});

defineCommand('mesh.export', {
  icon: 'meshExport', ko: '메시 내보내기', en: 'Export mesh', tipKo: '선택한 객체를 메시 파일로 내보냅니다(모양은 삼각형으로 나눕니다).', tipEn: 'Exports the selection as a mesh file (shapes are tessellated).',
  enabled: (app) => selMeshLike(app).length >= 1,
  run: (app) => exportSelection(app, selMeshLike(app), ['stl', 'stla', ...MESH_EXTS.filter((e) => !['vrml', 'stl', 'bdf'].includes(e))], tr(app, '메시 내보내기', 'Export mesh')),
});

defineCommand('mesh.analyse', {
  icon: 'meshAnalyse', ko: '메시 분석', en: 'Analyse mesh', tipKo: '점·면 수, 부피, 넓이, 열린 모서리, 비다양체 모서리, 조각 수를 보고합니다.', tipEn: 'Reports points, facets, volume, area, open and non-manifold edges and components.',
  enabled: (app) => selMeshLike(app).length >= 1,
  run: async (app) => {
    await app.recompute();
    const parts = [];
    for (const n of selMeshLike(app)) {
      const r = resultOf(app, n);
      const info = r?.mesh ? (r.info ?? analyseMesh(r.mesh)) : analyseMesh(resultMesh(r));
      parts.push(analysisText(labelOf(app, n), info, app.lang()));
    }
    const text = parts.join('\n\n');
    app.report(text);
    return text;
  },
});

defineCommand('mesh.repair', {
  icon: 'meshRepair', ko: '메시 고치기', en: 'Repair mesh', tipKo: '중복 점과 퇴화·중복 면을 없애고 법선 방향을 맞춥니다.', tipEn: 'Merges duplicated points, removes degenerate and repeated facets and makes the normals consistent and outward.',
  enabled: (app) => selMeshes(app).length >= 1,
  run: async (app) => {
    const doc = docOf(app); const lines = [];
    app.transact(tr(app, '메시 고치기', 'Repair mesh'), () => {
      for (const n of selMeshes(app)) {
        const obj = doc.get(n);
        if (obj.type === 'mesh.feature') {
          const { mesh, removedPoints, removedFacets } = repairMesh(unpackMesh(obj.props.Mesh));
          doc.setProp(n, 'Mesh', packMesh(mesh));
          lines.push(`${obj.label}: ${tr(app, `점 ${removedPoints}개, 면 ${removedFacets}개 없앰`, `${removedPoints} points and ${removedFacets} facets removed`)}`);
        } else {
          const { mesh, removedPoints, removedFacets } = repairMesh(resultOf(app, n).mesh);
          const made = doc.addObject('mesh.feature', { props: { Mesh: packMesh(mesh), Source: obj.label }, label: doc.uniqueLabel(`${obj.label} ${tr(app, '고침', 'repaired')}`) });
          doc.setView(n, 'Visibility', false);
          lines.push(`${obj.label} → ${made.label}: ${tr(app, `점 ${removedPoints}개, 면 ${removedFacets}개 없앰`, `${removedPoints} points and ${removedFacets} facets removed`)}`);
        }
      }
    });
    await app.recompute();
    app.report(lines.join('\n'));
    return lines;
  },
});

defineCommand('mesh.split', {
  icon: 'meshSplit', ko: '조각으로 나누기', en: 'Split by components', tipKo: '이어지지 않은 조각마다 새 메시를 만듭니다.', tipEn: 'Makes a new mesh of every connected piece.',
  enabled: (app) => selMeshes(app).length >= 1,
  run: async (app) => {
    const doc = docOf(app); const made = [];
    for (const n of selMeshes(app)) {
      const pieces = splitComponents(resultOf(app, n).mesh);
      if (pieces.length < 2) { app.notify('info', tr(app, `${labelOf(app, n)}: 조각이 하나뿐입니다.`, `${labelOf(app, n)}: only one piece.`)); continue; }
      made.push(...addMeshObjects(app, pieces.map((mesh, i) => ({ mesh, label: `${labelOf(app, n)} ${i + 1}`, source: labelOf(app, n) })), tr(app, '조각으로 나누기', 'Split by components')));
      doc.setView(n, 'Visibility', false);
    }
    if (made.length) { await app.recompute(); app.select?.(made); }
    return made;
  },
});

defineCommand('mesh.toFeature', {
  icon: 'meshFreeze', ko: '메시로 고정', en: 'Freeze as mesh', tipKo: '선택한 객체의 메시(또는 삼각형으로 나눈 모양)를 매개변수 없는 메시 객체로 복사합니다.', tipEn: 'Copies the mesh (or tessellated shape) of the selection into plain mesh objects.',
  enabled: (app) => selMeshLike(app).length >= 1,
  run: async (app) => {
    const items = selMeshLike(app).map((n) => ({ mesh: resultMesh(resultOf(app, n)), label: labelOf(app, n), source: labelOf(app, n) })).filter((x) => x.mesh);
    const made = addMeshObjects(app, items, tr(app, '메시로 고정', 'Freeze as mesh'));
    await app.recompute();
    return made;
  },
});

defineWorkbench('mesh', {
  icon: 'wbMesh', ko: '메시', en: 'Mesh', order: 50,
  toolbars: [
    { id: 'mesh.file', ko: '메시 파일', en: 'Mesh files', items: ['mesh.import', 'mesh.export', '-', 'mesh.fromShape', 'mesh.toShape', 'mesh.toFeature'] },
    { id: 'mesh.primitives', ko: '메시 기본 요소', en: 'Mesh primitives', items: ['mesh.cube', 'mesh.cylinder', 'mesh.sphere', { flyout: ['mesh.cone', 'mesh.ellipsoid', 'mesh.torus'], icon: 'meshPrimitives', ko: '더 많은 기본 요소', en: 'More primitives' }] },
    { id: 'mesh.tools', ko: '메시 도구', en: 'Mesh tools', items: ['mesh.analyse', { flyout: ['mesh.evaluateRepair', 'mesh.repair', 'mesh.evaluateSolid', 'mesh.boundingBox', 'mesh.curvatureInfo'], icon: 'meshEvaluateRepair', ko: '평가', en: 'Evaluate' }, '-', 'mesh.union', 'mesh.difference', 'mesh.intersection', 'mesh.merge', '-', 'mesh.decimate', 'mesh.smooth', 'mesh.refine', { flyout: ['mesh.harmonize', 'mesh.flip', 'mesh.fillHoles', 'mesh.closeHole', 'mesh.addTriangle', 'mesh.removeComponents', 'mesh.removeComponentAt', 'mesh.split', 'mesh.scale'], icon: 'meshTools', ko: '고치기 도구', en: 'Fixing tools' }, '-', 'mesh.crossSections', 'mesh.sectionPlane', 'mesh.curvature'] },
    { id: 'mesh.cutting', ko: '자르기·나누기', en: 'Cutting and segments', items: ['mesh.cutPolygon', 'mesh.trimPolygon', 'mesh.trimPlane', '-', 'mesh.segmentCurvature', 'mesh.segmentBestFit', '-', 'mesh.unwrap', 'mesh.unwrapFace'] },
  ],
  menus: [{
    id: 'mesh', ko: '메시', en: 'Meshes', items: [
      'mesh.import', 'mesh.export', '-', 'mesh.fromShape', 'mesh.toShape', 'mesh.toFeature', '-',
      { sub: { ko: '기본 요소', en: 'Primitives', icon: 'meshPrimitives', items: ['mesh.cube', 'mesh.cylinder', 'mesh.cone', 'mesh.sphere', 'mesh.ellipsoid', 'mesh.torus'] } },
      { sub: { ko: '분석', en: 'Analyse', icon: 'meshAnalyse', items: ['mesh.analyse', 'mesh.curvature', 'mesh.crossSections'] } },
      { sub: { ko: '불리언', en: 'Boolean', icon: 'meshUnion', items: ['mesh.union', 'mesh.difference', 'mesh.intersection'] } },
      { sub: { ko: '평가와 고치기', en: 'Evaluate and repair', icon: 'meshEvaluateRepair', items: ['mesh.evaluateRepair', 'mesh.repair', 'mesh.evaluateSolid', 'mesh.boundingBox', 'mesh.curvatureInfo'] } },
      { sub: { ko: '자르기', en: 'Cutting', icon: 'meshPolygonCut', items: ['mesh.cutPolygon', 'mesh.trimPolygon', 'mesh.trimPlane', 'mesh.sectionPlane'] } },
      { sub: { ko: '나누기·펼치기', en: 'Segments and unwrap', icon: 'meshSegmentBestFit', items: ['mesh.segmentCurvature', 'mesh.segmentBestFit', '-', 'mesh.unwrap', 'mesh.unwrapFace'] } },
      '-', 'mesh.harmonize', 'mesh.flip', 'mesh.fillHoles', 'mesh.closeHole', 'mesh.addTriangle', 'mesh.removeComponents', 'mesh.removeComponentAt', 'mesh.split', 'mesh.merge', '-', 'mesh.decimate', 'mesh.smooth', 'mesh.refine', 'mesh.scale',
    ],
  }],
});

export const MESH_LOADED = true;
