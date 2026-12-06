// Reverse engineering workbench: fit planes, cylinders, spheres and cones to a point cloud or a region of a mesh
// (least squares, residuals reported), approximate a B-spline surface from points, turn a scanned mesh into a
// solid (segmented by curvature into planes, cylinders and spheres), colour a mesh by its segments, cut section
// curves through a mesh, take points from a mesh and rebuild a surface mesh from scan points. Full surface
// reconstruction (reverse-recon.js): normals of a cloud, ball pivoting, a closed Poisson-style implicit surface,
// statistical outlier removal and voxel downsampling — the heavy ones in a worker in the app.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { polygonFace, makeCone } from '../core/geom.js';
import { placeShape, placementFromFrame } from '../core/placement.js';
import { defineCommand, defineWorkbench, createCommand } from './registry.js';
import { cloudOf, pointsResult, samplePoints } from './points.js';
import { meshResult } from './mesh.js';
import { resultMesh, crossSections, meshBounds, makeMesh } from './mesh-kit.js';
import { fitShape, fitBSplineSurface, reconstructSurface, basis, dot, sub, add, mul, len, thin } from './reverse-fit.js';
import { weld, segmentMesh, scanToSolid } from '../cad/scan-fit.js';
import { reconJob, removeOutliers, voxelDownsample, meanSpacing, KdTree } from './reverse-recon.js';

export * as reverseFit from './reverse-fit.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

// ───────────────────────── points of an input

/**
 * The points of an input result (a cloud, a mesh's vertices, a shape's tessellation) as a flat list, with the
 * cloud's colours (0…255) and normals when it has them.
 */
function inputCloud(ctx, name) {
  const r = ctx.result(name);
  let F; let colors = null; let normals = null;
  if (!r.pointsFlat && !r.mesh?.triangles?.length && r.shape) {
    // An exact shape: points sampled over its faces (its facets' corners alone are too few).
    const m = resultMesh(r);
    if (m?.triangles?.length) { const b = meshBounds(m); F = samplePoints(m, Math.max(1e-6, Math.hypot(...b.size) / 150)); }
  }
  if (!F) { const cloud = cloudOf(r); F = cloud?.points; colors = cloud?.colors ?? null; if (r.normals?.length === F?.length) normals = r.normals; }
  if (!F?.length) throw codeError('noPoints', name);
  return { points: F instanceof Float32Array ? F : Float32Array.from(F), colors, normals };
}

/** The points of an input result, nested [[x, y, z]]. */
function inputPoints(ctx, name) {
  const F = inputCloud(ctx, name).points;
  const out = new Array(F.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = [F[3 * i], F[3 * i + 1], F[3 * i + 2]];
  return out;
}

/** The points within the region (a ball around RegionCenter, radius 0 = all), at most MaxPoints. */
function regionPoints(ctx, o) {
  let pts = inputPoints(ctx, o.props.Source);
  const r = o.props.RegionRadius;
  if (r > 0) { const c = o.props.RegionCenter; pts = pts.filter((p) => len(sub(p, c)) <= r); }
  if (pts.length < 3) throw codeError('noPoints', 'region');
  return thin(pts, Math.max(10, o.props.MaxPoints));
}

const REGION = (group) => [
  P('Source', 'link', null, L('원본 (점 구름·메시·모양)', 'Source (points, mesh, shape)', group)),
  P('RegionCenter', 'vector', [0, 0, 0], L('영역 중심', 'Region centre', 'Region')),
  P('RegionRadius', 'length', 0, L('영역 반지름 (0 = 전체)', 'Region radius (0 = all)', 'Region', { min: 0 })),
  P('MaxPoints', 'int', 20000, L('최대 점 수', 'Max points', 'Region', { min: 10, max: 2e6 })),
];

// ───────────────────────── fitted primitives

export const FIT_KINDS = ['Plane', 'Cylinder', 'Sphere', 'Cone'];

/** The kernel shape of a fit (a patch for a plane, solids for the others) spanning the points. */
export function fitSolid(R, fit, points) {
  switch (fit.kind) {
    case 'plane': {
      const [u, v] = basis(fit.normal);
      let u0 = Infinity; let u1 = -Infinity; let v0 = Infinity; let v1 = -Infinity;
      for (const p of points) { const d = sub(p, fit.origin); const a = dot(d, u); const b = dot(d, v); u0 = Math.min(u0, a); u1 = Math.max(u1, a); v0 = Math.min(v0, b); v1 = Math.max(v1, b); }
      const at = (a, b) => add(fit.origin, add(mul(u, a), mul(v, b)));
      return polygonFace(R, [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)]);
    }
    case 'sphere': return R.makeSphere(fit.radius).translate(fit.center);
    case 'cylinder': return R.makeCylinder(fit.radius, Math.max(1e-6, fit.length), fit.base, fit.axis);
    case 'cone': return placeShape(makeCone(R, fit.radius1, fit.radius2, Math.max(1e-6, fit.length)), placementFromFrame({ origin: fit.base, normal: fit.axis }));
    default: throw codeError('badValue', fit.kind);
  }
}

/** One line about a fit for reports and labels. */
export function fitSummary(fit, language = 'en') {
  const ko = language === 'ko';
  const f = (v) => round(v, 4);
  const v3 = (a) => `(${a.map((x) => f(x)).join(', ')})`;
  const head = { plane: ko ? '평면' : 'Plane', cylinder: ko ? '원기둥' : 'Cylinder', sphere: ko ? '구' : 'Sphere', cone: ko ? '원뿔' : 'Cone', bspline: ko ? 'B-스플라인 곡면' : 'B-spline surface' }[fit.kind] ?? fit.kind;
  const parts = [];
  if (fit.kind === 'plane') parts.push(`${ko ? '점' : 'point'} ${v3(fit.origin)}`, `${ko ? '법선' : 'normal'} ${v3(fit.normal)}`);
  if (fit.kind === 'sphere') parts.push(`${ko ? '중심' : 'centre'} ${v3(fit.center)}`, `R ${f(fit.radius)}`);
  if (fit.kind === 'cylinder') parts.push(`${ko ? '축' : 'axis'} ${v3(fit.axis)}`, `R ${f(fit.radius)}`, `${ko ? '길이' : 'length'} ${f(fit.length)}`);
  if (fit.kind === 'cone') parts.push(`${ko ? '꼭짓점' : 'apex'} ${v3(fit.apex)}`, `${ko ? '반각' : 'half angle'} ${f(fit.angle)}°`);
  if (fit.kind === 'bspline') parts.push(`${fit.nu} × ${fit.nv}`);
  parts.push(`${ko ? '점' : 'points'} ${fit.count}`, `RMS ${f(fit.rms)}`, `${ko ? '최대' : 'max'} ${f(fit.max)}`);
  return `${head}: ${parts.join(' · ')}`;
}

const RESULT_PROPS = [
  P('Rms', 'float', 0, L('RMS 오차 (계산)', 'RMS error (computed)', 'Result', { readOnly: true })),
  P('MaxError', 'float', 0, L('최대 오차 (계산)', 'Max error (computed)', 'Result', { readOnly: true })),
  P('Count', 'int', 0, L('맞춘 점 수 (계산)', 'Points fitted (computed)', 'Result', { readOnly: true })),
];

defineType('rev.fit', {
  wb: 'reverse', icon: 'revFit', ko: '맞춤 도형', en: 'Fitted primitive', base: 'Fit',
  placement: false,
  props: [
    P('Kind', 'enum', 'Plane', L('도형', 'Kind', 'Fit', { options: FIT_KINDS })),
    ...REGION('Fit'),
    ...RESULT_PROPS,
    P('Center', 'vector', [0, 0, 0], L('중심·점 (계산)', 'Centre or point (computed)', 'Result', { readOnly: true })),
    P('Axis', 'vector', [0, 0, 1], L('축·법선 (계산)', 'Axis or normal (computed)', 'Result', { readOnly: true })),
    P('Radius', 'float', 0, L('반지름 (계산)', 'Radius (computed)', 'Result', { readOnly: true })),
    P('Angle', 'float', 0, L('반각 (계산)', 'Half angle (computed)', 'Result', { readOnly: true })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const pts = regionPoints(ctx, o);
    let fit;
    try { fit = fitShape(o.props.Kind, pts); } catch (error) { throw codeError('fitFailed', error.message); }
    const p = o.props;
    p.Rms = round(fit.rms, 6); p.MaxError = round(fit.max, 6); p.Count = fit.count;
    p.Center = (fit.center ?? fit.apex ?? fit.base ?? fit.origin).map((v) => round(v, 6));
    p.Axis = (fit.axis ?? fit.normal ?? [0, 0, 1]).map((v) => round(v, 6));
    p.Radius = round(fit.radius ?? 0, 6); p.Angle = round(fit.angle ?? 0, 6);
    const shape = fitSolid(ctx.R, fit, pts);
    return { shape, fit, info: { kind: fit.kind, rms: fit.rms, max: fit.max, mean: fit.mean, count: fit.count, summary: fitSummary(fit, ctx.doc.language) } };
  },
});

// ───────────────────────── B-spline surface

/** A kernel face through a grid of points of the fitted surface. */
function bsplineFace(R, fit, K = 25) {
  const oc = R.getOC();
  const arr = new oc.NCollection_Array2_gp_Pnt(1, K, 1, K);
  for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) { const p = fit.evaluate(i / (K - 1), j / (K - 1)); arr.SetValue(i + 1, j + 1, new oc.gp_Pnt(p[0], p[1], p[2])); }
  const mk = new oc.GeomAPI_PointsToBSplineSurface();
  mk.Init(arr, Math.min(3, fit.degree[0] || 3), 8, oc.GeomAbs_Shape.GeomAbs_C2, 1e-6);
  if (!mk.IsDone()) { mk.delete(); throw codeError('kernel', 'surface'); }
  const mkf = new oc.BRepBuilderAPI_MakeFace(mk.Surface(), 1e-7);
  const face = R.cast(mkf.Face());
  mkf.delete(); mk.delete();
  return face;
}

defineType('rev.bspline', {
  wb: 'reverse', icon: 'revBSpline', ko: 'B-스플라인 곡면 맞춤', en: 'Fitted B-spline surface', base: 'FitSurface', placement: false,
  props: [
    ...REGION('Surface'),
    P('PolesU', 'int', 6, L('U 조정점 수', 'Poles in U', 'Surface', { min: 2, max: 30 })),
    P('PolesV', 'int', 6, L('V 조정점 수', 'Poles in V', 'Surface', { min: 2, max: 30 })),
    P('Degree', 'int', 3, L('차수', 'Degree', 'Surface', { min: 1, max: 5 })),
    P('Smoothing', 'float', 1e-4, L('매끄럽게', 'Smoothing', 'Surface', { min: 0, max: 1, step: 1e-4 })),
    ...RESULT_PROPS,
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const pts = regionPoints(ctx, o);
    let fit;
    try { fit = fitBSplineSurface(pts, { nu: o.props.PolesU, nv: o.props.PolesV, degree: o.props.Degree, smooth: o.props.Smoothing }); } catch (error) { throw codeError('fitFailed', error.message); }
    o.props.Rms = round(fit.rms, 6); o.props.MaxError = round(fit.max, 6); o.props.Count = fit.count;
    const shape = bsplineFace(ctx.R, fit);
    const poleLines = [...fit.poles.map((row) => ({ points: row, color: '#7a5cc4', width: 1 })), ...fit.poles[0].map((_, j) => ({ points: fit.poles.map((row) => row[j]), color: '#7a5cc4', width: 1 }))];
    const { evaluate, ...plain } = fit;
    return { shape, lines: poleLines, fit: plain, info: { kind: 'bspline', rms: fit.rms, max: fit.max, count: fit.count, summary: fitSummary(fit, ctx.doc.language) } };
  },
});

// ───────────────────────── mesh to shape, segmentation

const SEG_PROPS = [
  P('Tolerance', 'length', 0, L('허용 오차 (0 = 자동)', 'Tolerance (0 = automatic)', 'Segmentation', { min: 0 })),
  P('PlaneAngle', 'angle', 40, L('평면 각 한계', 'Plane angle limit', 'Segmentation', { min: 1, max: 89 })),
  P('SmoothAngle', 'angle', 20, L('곡면 각 한계', 'Curved angle limit', 'Segmentation', { min: 1, max: 89 })),
];
const segOptions = (p) => ({ tol: p.Tolerance > 0 ? p.Tolerance : null, angle: p.PlaneAngle, smooth: p.SmoothAngle });

function sourceMesh(ctx, name) {
  const m = resultMesh(ctx.result(name));
  if (!m?.triangles?.length) throw codeError('noMesh', name);
  return m;
}

defineType('rev.meshToShape', {
  wb: 'reverse', icon: 'revMeshToShape', ko: '메시 → 모양', en: 'Mesh to shape', base: 'ScanSolid', placement: false,
  props: [P('Source', 'link', null, L('메시', 'Mesh', 'Mesh')), ...SEG_PROPS],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const out = scanToSolid(sourceMesh(ctx, o.props.Source), segOptions(o.props));
    const { regions, ...report } = out.report;
    return { shape: out.shape, info: report, regions };
  },
});

const KIND_HUE = { plane: 210, cylinder: 130, sphere: 30, freeform: 0 };
function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
}

/** A mesh coloured by its segments: { mesh (one colour per triangle), segmentation }. */
export function segmentedMesh(mesh, options = {}) {
  const W = weld(mesh);
  const seg = segmentMesh(W, options);
  const V = new Float32Array(W.T.length * 9); const C = new Float32Array(W.T.length * 9);
  const colorOf = seg.regions.map((r, i) => (r.kind === 'freeform' ? [0.62, 0.62, 0.62] : hsl(KIND_HUE[r.kind] + ((i * 37) % 50) - 25, 0.7, 0.45 + ((i * 13) % 20) / 100)));
  W.T.forEach((t, i) => {
    const col = colorOf[seg.owner[i]] ?? [0.25, 0.25, 0.25];
    t.forEach((v, k) => { V.set(W.P[v], 9 * i + 3 * k); C.set(col, 9 * i + 3 * k); });
  });
  return { mesh: makeMesh(V, Uint32Array.from({ length: W.T.length * 3 }, (_, i) => i), C), segmentation: seg };
}

defineType('rev.segment', {
  wb: 'reverse', icon: 'revSegment', ko: '곡률로 나누기', en: 'Segmentation', base: 'Segments', kind: 'mesh', placement: false,
  props: [P('Source', 'link', null, L('메시', 'Mesh', 'Mesh')), ...SEG_PROPS],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const { mesh, segmentation } = segmentedMesh(sourceMesh(ctx, o.props.Source), segOptions(o.props));
    const count = (k) => segmentation.regions.filter((r) => r.kind === k).length;
    return meshResult(mesh, { segments: { planes: count('plane'), cylinders: count('cylinder'), spheres: count('sphere'), freeform: count('freeform'), tolerance: segmentation.eps }, regions: segmentation.regions.map((r) => ({ kind: r.kind, area: r.area, rms: r.rms ?? null })) });
  },
});

// ───────────────────────── sections, points, reconstruction

defineType('rev.section', {
  wb: 'reverse', icon: 'revSection', ko: '메시 단면 곡선', en: 'Mesh sections', base: 'MeshSections', placement: false,
  props: [
    P('Source', 'link', null, L('메시·모양', 'Mesh or shape', 'Sections')),
    P('Axis', 'enum', 'Z', L('자르는 방향', 'Axis', 'Sections', { options: ['X', 'Y', 'Z'] })),
    P('Count', 'int', 5, L('단면 수', 'Count', 'Sections', { min: 1, max: 500 })),
    P('Positions', 'floatList', [], L('위치 (비우면 고르게)', 'Positions (empty: even)', 'Sections')),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const mesh = sourceMesh(ctx, o.props.Source);
    const axis = 'XYZ'.indexOf(o.props.Axis);
    let positions = o.props.Positions;
    if (!positions.length) {
      const b = meshBounds(mesh); const lo = b.min[axis]; const hi = b.max[axis]; const n = o.props.Count;
      positions = Array.from({ length: n }, (_, i) => lo + ((hi - lo) * (i + 1)) / (n + 1));
    }
    const curves = crossSections(mesh, axis, positions);
    const lines = curves.map((c) => ({ points: c.points, color: '#e03131', width: 2 }));
    const edges = [];
    let total = 0;
    for (const c of curves) for (let i = 1; i < c.points.length && total < 20000; i++) { if (len(sub(c.points[i], c.points[i - 1])) > 1e-9) { edges.push(ctx.R.makeLine(c.points[i - 1], c.points[i])); total++; } }
    const length = curves.reduce((s, c) => s + c.points.reduce((t, p, i) => t + (i ? len(sub(p, c.points[i - 1])) : 0), 0), 0);
    return { lines, shape: edges.length ? ctx.R.makeCompound(edges) : null, curves: curves.map((c) => ({ points: c.points, closed: c.closed, position: c.position })), info: { curves: curves.length, closed: curves.filter((c) => c.closed).length, length } };
  },
});

defineType('rev.points', {
  wb: 'reverse', icon: 'revPoints', ko: '메시에서 점', en: 'Points from mesh', base: 'MeshPoints', kind: 'points', placement: false,
  props: [
    P('Source', 'link', null, L('메시·모양', 'Mesh or shape', 'Points')),
    P('Mode', 'enum', 'Vertices', L('방식', 'Mode', 'Points', { options: ['Vertices', 'Sampled', 'Centroids'] })),
    P('Distance', 'length', 1, L('점 간격', 'Distance', 'Points', { min: 1e-4 })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const mesh = sourceMesh(ctx, o.props.Source);
    if (o.props.Mode === 'Sampled') return pointsResult(samplePoints(mesh, o.props.Distance));
    if (o.props.Mode === 'Centroids') {
      const V = mesh.vertices; const T = mesh.triangles; const out = new Float32Array(T.length);
      for (let t = 0; t < T.length; t += 3) for (let k = 0; k < 3; k++) out[t + k] = (V[3 * T[t] + k] + V[3 * T[t + 1] + k] + V[3 * T[t + 2] + k]) / 3;
      return pointsResult(out);
    }
    const W = weld(mesh);
    return pointsResult(Float32Array.from(W.P.flat()));
  },
});

defineType('rev.reconstruct', {
  wb: 'reverse', icon: 'revReconstruct', ko: '점으로 표면 만들기', en: 'Surface from points', base: 'Reconstruction', kind: 'mesh', placement: false,
  props: [
    P('Source', 'link', null, L('점 구름', 'Points', 'Reconstruction')),
    P('MaxEdge', 'length', 0, L('최대 모서리 (0 = 자동)', 'Max edge (0 = automatic)', 'Reconstruction', { min: 0 })),
    P('MaxPoints', 'int', 4000, L('최대 점 수', 'Max points', 'Reconstruction', { min: 10, max: 20000 })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const m = reconstructSurface(inputPoints(ctx, o.props.Source), { maxEdge: o.props.MaxEdge, maxPoints: o.props.MaxPoints });
    if (!m.triangles.length) throw codeError('noMesh', 'no triangles');
    return meshResult(makeMesh(m.vertices, m.triangles));
  },
});

// ───────────────────────── surface reconstruction (normals, ball pivoting, Poisson-style, cleanup)

let reconWorker = null;
let reconWorkerFailed = false;
let reconJobId = 0;
const reconWaiting = new Map();

function reconWorkerOf() {
  if (reconWorker || reconWorkerFailed) return reconWorker;
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  try {
    reconWorker = new Worker(new URL('../workers/reverse-worker.js', import.meta.url), { type: 'module' });
    reconWorker.onmessage = (event) => {
      const { id, type, result, message } = event.data ?? {};
      const w = reconWaiting.get(id);
      if (!w) return;
      reconWaiting.delete(id);
      if (type === 'done') w.resolve(result); else w.reject(codeError('fitFailed', message));
    };
    reconWorker.onerror = (event) => {
      // The worker could not start: the jobs run here from now on.
      reconWorkerFailed = true; reconWorker = null;
      for (const [id, w] of reconWaiting) { reconWaiting.delete(id); w.fallback(); }
      event.preventDefault?.();
    };
  } catch { reconWorkerFailed = true; reconWorker = null; }
  return reconWorker;
}

const reconHere = (message) => new Promise((resolve, reject) => {
  setTimeout(() => { try { resolve(reconJob(message)); } catch (error) { reject(codeError('fitFailed', error.message)); } }, 0);
});

/** A reconstruction job ({ kind: 'normals' | 'ballPivot' | 'poisson', points, normals, options }): in a worker in the app, here under Node. */
export function runReconstruction(message) {
  const w = reconWorkerOf();
  if (!w) return reconHere(message);
  return new Promise((resolve, reject) => {
    const id = ++reconJobId;
    reconWaiting.set(id, { resolve, reject, fallback: () => reconHere(message).then(resolve, reject) });
    w.postMessage({ id, ...message });
  });
}

const NORMAL_PROPS = (group) => [
  P('Neighbours', 'int', 12, L('이웃 점 수 (법선)', 'Neighbours (normals)', group, { min: 3, max: 64 })),
  P('Flip', 'bool', false, L('법선 뒤집기 (안쪽)', 'Flip normals (inward)', group)),
];

/** Short segments along the normals of at most `max` points (evenly picked): a flat x, y, z list in pairs. */
function normalTicks(P3, N, length, max = 3000) {
  const n = P3.length / 3; const step = Math.max(1, Math.ceil(n / max)); const out = [];
  for (let i = 0; i < n; i += step) {
    const o = 3 * i;
    out.push(P3[o], P3[o + 1], P3[o + 2], P3[o] + length * N[o], P3[o + 1] + length * N[o + 1], P3[o + 2] + length * N[o + 2]);
  }
  return Float32Array.from(out);
}

defineType('rev.normals', {
  wb: 'reverse', icon: 'revNormals', ko: '점 법선', en: 'Point normals', base: 'Normals', kind: 'points', placement: false,
  props: [
    P('Source', 'link', null, L('점 구름·메시·모양', 'Points, mesh or shape', 'Normals')),
    ...NORMAL_PROPS('Normals'),
    P('ShowNormals', 'bool', true, L('법선 보이기', 'Show normals', 'Normals')),
    P('NormalLength', 'length', 0, L('법선 길이 (0 = 자동)', 'Normal length (0 = automatic)', 'Normals', { min: 0 })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: async (o, ctx) => {
    const { points, colors } = inputCloud(ctx, o.props.Source);
    if (points.length < 9) throw codeError('noPoints', o.props.Source);
    const job = await runReconstruction({ kind: 'normals', points, options: { k: o.props.Neighbours, flip: o.props.Flip } });
    const length = o.props.NormalLength > 0 ? o.props.NormalLength : 3 * job.spacing;
    const lines = o.props.ShowNormals ? [{ segments: normalTicks(points, job.normals, length), color: '#2f9e44', width: 1 }] : [];
    const r = pointsResult(points, colors, { normals: job.normals, lines });
    r.info = { ...r.info, normals: true, spacing: job.spacing, parts: job.parts, ms: job.ms };
    return r;
  },
});

defineType('rev.ballPivot', {
  wb: 'reverse', icon: 'revBallPivot', ko: '공 굴리기 표면', en: 'Ball-pivoting surface', base: 'BallPivot', kind: 'mesh', placement: false,
  props: [
    P('Source', 'link', null, L('점 구름', 'Points', 'Ball pivoting')),
    P('Radius', 'length', 0, L('공 반지름 (0 = 자동)', 'Ball radius (0 = automatic)', 'Ball pivoting', { min: 0 })),
    P('MoreRadii', 'floatList', [], L('더 큰 반지름 (구멍 메우기)', 'Larger radii (fill holes)', 'Ball pivoting')),
    ...NORMAL_PROPS('Ball pivoting'),
    P('OpenEdges', 'int', 0, L('열린 모서리 (계산)', 'Open edges (computed)', 'Result', { readOnly: true })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  build: async (o, ctx) => {
    const { points, normals } = inputCloud(ctx, o.props.Source);
    if (points.length < 9) throw codeError('noPoints', o.props.Source);
    const radii = o.props.Radius > 0 ? [o.props.Radius, ...(o.props.MoreRadii ?? []).filter((r) => r > 0)] : null;
    const job = await runReconstruction({ kind: 'ballPivot', points, normals: o.props.Flip ? null : normals, options: { radii, k: o.props.Neighbours, flip: o.props.Flip } });
    if (!job.triangles.length) throw codeError('noMesh', 'no triangles');
    o.props.OpenEdges = job.openEdges;
    return meshResult(makeMesh(job.vertices, job.triangles), { reconstruction: { method: 'ballPivot', radii: job.radii, openEdges: job.openEdges, used: job.used, points: job.count, spacing: job.spacing, ms: job.ms } });
  },
});

defineType('rev.poisson', {
  wb: 'reverse', icon: 'revPoissonSurface', ko: '닫힌 표면 (푸아송)', en: 'Closed surface (Poisson)', base: 'PoissonSurface', kind: 'mesh', placement: false,
  props: [
    P('Source', 'link', null, L('점 구름', 'Points', 'Implicit surface')),
    P('Depth', 'int', 6, L('깊이 (격자 2^깊이)', 'Depth (grid 2^depth)', 'Implicit surface', { min: 3, max: 7 })),
    P('Screening', 'float', 4, L('점에 붙이기', 'Screening', 'Implicit surface', { min: 0, max: 100, step: 0.5 })),
    P('Trim', 'percent', 0, L('성긴 곳 잘라내기', 'Trim sparse parts', 'Implicit surface', { min: 0, max: 100 })),
    ...NORMAL_PROPS('Implicit surface'),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  build: async (o, ctx) => {
    const { points, normals } = inputCloud(ctx, o.props.Source);
    if (points.length < 12) throw codeError('noPoints', o.props.Source);
    const job = await runReconstruction({ kind: 'poisson', points, normals: o.props.Flip ? null : normals, options: { depth: o.props.Depth, screening: o.props.Screening, trim: o.props.Trim / 100, k: o.props.Neighbours, flip: o.props.Flip } });
    if (!job.triangles.length) throw codeError('noMesh', 'no triangles');
    return meshResult(makeMesh(job.vertices, job.triangles), { reconstruction: { method: 'poisson', depth: job.depth, cells: job.cells, cell: job.cell, iterations: job.iterations, residual: job.residual, trimmed: job.trimmed, points: job.count, ms: job.ms } });
  },
});

defineType('rev.outliers', {
  wb: 'reverse', icon: 'revOutliers', ko: '튀는 점 지우기', en: 'Outlier removal', base: 'CleanPoints', kind: 'points', placement: false,
  props: [
    P('Source', 'link', null, L('점 구름', 'Points', 'Outliers')),
    P('Neighbours', 'int', 16, L('이웃 점 수', 'Neighbours', 'Outliers', { min: 2, max: 100 })),
    P('StdRatio', 'float', 2, L('표준편차 배수', 'Standard deviations', 'Outliers', { min: 0.1, max: 10, step: 0.1 })),
    P('Removed', 'int', 0, L('지운 점 (계산)', 'Removed (computed)', 'Result', { readOnly: true })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const { points, colors } = inputCloud(ctx, o.props.Source);
    const out = removeOutliers(points, { k: o.props.Neighbours, ratio: o.props.StdRatio });
    let C = null;
    if (colors) { C = new Uint8Array(out.points.length); for (let i = 0, at = 0; i < out.keep.length; i++) if (out.keep[i]) { C[at++] = colors[3 * i]; C[at++] = colors[3 * i + 1]; C[at++] = colors[3 * i + 2]; } }
    o.props.Removed = out.removed;
    const r = pointsResult(out.points, C);
    r.info = { ...r.info, removed: out.removed, meanDistance: out.mean, limit: out.limit };
    return r;
  },
});

defineType('rev.downsample', {
  wb: 'reverse', icon: 'revDownsample', ko: '점 줄이기 (복셀)', en: 'Voxel downsampling', base: 'Downsampled', kind: 'points', placement: false,
  props: [
    P('Source', 'link', null, L('점 구름', 'Points', 'Downsampling')),
    P('VoxelSize', 'length', 0, L('복셀 크기 (0 = 점 간격의 두 배)', 'Voxel size (0 = twice the spacing)', 'Downsampling', { min: 0 })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const { points, colors } = inputCloud(ctx, o.props.Source);
    const size = o.props.VoxelSize > 0 ? o.props.VoxelSize : 2 * meanSpacing(points, new KdTree(points));
    const out = voxelDownsample(points, size, colors);
    const r = pointsResult(out.points, out.colors);
    r.info = { ...r.info, voxel: size, before: points.length / 3 };
    return r;
  },
});

// ───────────────────────── commands

const tr = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects();
const resultOf = (app, n) => app.result?.(n) ?? app.doc()?.results?.get(n) ?? null;
const hasCloud = (app, n) => { const r = resultOf(app, n); return Boolean(r && !r.error && (r.pointsFlat || r.mesh || r.shape)); };
const hasMesh = (app, n) => { const r = resultOf(app, n); return Boolean(r && !r.error && (r.mesh?.triangles?.length || r.shape)); };
const firstOf = (app, test) => sel(app).find((n) => test(app, n)) ?? null;

/** Picked point of the selection (in a region of the source), with a radius of a fifth of the source's size. */
function regionFrom(app, source) {
  const pick = app.selection().find((s) => s.obj === source && s.point);
  if (!pick) return {};
  const p = Array.isArray(pick.point) ? pick.point : [pick.point.x, pick.point.y, pick.point.z];
  const cloud = cloudOf(resultOf(app, source));
  let radius = 0;
  if (cloud?.points?.length) { const b = meshBounds({ vertices: cloud.points }); radius = 0.2 * Math.hypot(...b.size); }
  return { RegionCenter: p, RegionRadius: radius };
}

for (const [kind, icon, ko, en, tipKo, tipEn] of [
  ['Plane', 'revFitPlane', '평면 맞추기', 'Fit plane', '선택한 점 구름·메시(고른 점 주변 영역)에 최소제곱 평면을 맞추고 오차를 보고합니다.', 'Fits a least-squares plane to the selected points or mesh (around a picked point) and reports the residuals.'],
  ['Cylinder', 'revFitCylinder', '원기둥 맞추기', 'Fit cylinder', '점들에 원기둥(축·반지름)을 맞춥니다.', 'Fits a cylinder (axis, radius) to the points.'],
  ['Sphere', 'revFitSphere', '구 맞추기', 'Fit sphere', '점들에 구(중심·반지름)를 맞춥니다.', 'Fits a sphere (centre, radius) to the points.'],
  ['Cone', 'revFitCone', '원뿔 맞추기', 'Fit cone', '점들에 원뿔(꼭짓점·축·반각)을 맞춥니다.', 'Fits a cone (apex, axis, half angle) to the points.'],
]) {
  createCommand(`rev.fit${kind}`, 'rev.fit', {
    icon, ko, en, tipKo, tipEn, task: false,
    needs: (app) => Boolean(firstOf(app, hasCloud)),
    props: { Kind: kind },
    from: (app) => { const s = firstOf(app, hasCloud); return s ? { Source: s, ...regionFrom(app, s) } : null; },
  });
}

createCommand('rev.bspline', 'rev.bspline', {
  icon: 'revBSpline', ko: 'B-스플라인 곡면 맞추기', en: 'Fit B-spline surface', tipKo: '점들을 근사하는 B-스플라인 곡면을 만듭니다(조정점 수·차수·매끄럽게).', tipEn: 'Approximates the points with a B-spline surface (poles, degree, smoothing).',
  needs: (app) => Boolean(firstOf(app, hasCloud)),
  from: (app) => { const s = firstOf(app, hasCloud); return s ? { Source: s, ...regionFrom(app, s) } : null; },
});
createCommand('rev.meshToShape', 'rev.meshToShape', {
  icon: 'revMeshToShape', ko: '메시를 모양으로', en: 'Mesh to shape', tipKo: '메시를 곡률로 나누어 평면·원기둥·구 면으로 된 입체를 만듭니다.', tipEn: 'Segments a mesh by curvature and rebuilds a solid of planes, cylinders and spheres.',
  needs: (app) => Boolean(firstOf(app, hasMesh)), from: (app) => ({ Source: firstOf(app, hasMesh) }), hide: (p) => [p.Source], task: false,
});
createCommand('rev.segment', 'rev.segment', {
  icon: 'revSegment', ko: '곡률로 나누기', en: 'Segment by curvature', tipKo: '메시를 평면·원기둥·구·자유 곡면 영역으로 나누어 색으로 보여 줍니다.', tipEn: 'Splits a mesh into plane, cylinder, sphere and free-form regions, shown in colours.',
  needs: (app) => Boolean(firstOf(app, hasMesh)), from: (app) => ({ Source: firstOf(app, hasMesh) }), hide: (p) => [p.Source], task: false,
});
createCommand('rev.section', 'rev.section', {
  icon: 'revSection', ko: '메시 단면 곡선', en: 'Mesh sections', tipKo: '메시를 축에 수직한 여러 평면으로 잘라 단면 곡선을 만듭니다.', tipEn: 'Cuts a mesh with planes square to an axis into section curves.',
  needs: (app) => Boolean(firstOf(app, hasMesh)), from: (app) => ({ Source: firstOf(app, hasMesh) }),
});
createCommand('rev.points', 'rev.points', {
  icon: 'revPoints', ko: '메시에서 점 만들기', en: 'Points from mesh', tipKo: '메시의 꼭짓점·표면 표본·삼각형 중심으로 점 구름을 만듭니다.', tipEn: 'Makes a point cloud of a mesh’s vertices, surface samples or facet centres.',
  needs: (app) => Boolean(firstOf(app, hasMesh)), from: (app) => ({ Source: firstOf(app, hasMesh) }),
});
createCommand('rev.reconstruct', 'rev.reconstruct', {
  icon: 'revReconstruct', ko: '점으로 표면 만들기', en: 'Surface from points', tipKo: '스캔 점들을 가장 잘 맞는 평면에서 보아 삼각형 표면 메시로 잇습니다.', tipEn: 'Joins scan points into a triangle surface mesh seen from their best plane.',
  needs: (app) => Boolean(firstOf(app, hasCloud)), from: (app) => ({ Source: firstOf(app, hasCloud) }), task: false,
});

createCommand('rev.normals', 'rev.normals', {
  icon: 'revNormals', ko: '점 법선 구하기', en: 'Estimate normals', tipKo: '이웃 점들의 평면으로 점마다 법선을 구하고, 한쪽(기본은 바깥)으로 고르게 돌려 놓습니다.', tipEn: 'Finds a normal at every point from the plane of its neighbours and turns them all one way (outward by default).',
  needs: (app) => Boolean(firstOf(app, hasCloud)), from: (app) => ({ Source: firstOf(app, hasCloud) }), hide: (p) => [p.Source],
});
createCommand('rev.ballPivot', 'rev.ballPivot', {
  icon: 'revBallPivot', ko: '공 굴려 표면 만들기', en: 'Ball-pivoting surface', tipKo: '점들 위로 공을 굴려 세 점에 닿을 때마다 삼각형을 만듭니다. 점이 성긴 곳은 구멍으로 남습니다.', tipEn: 'Rolls a ball over the points and makes a triangle wherever it rests on three of them. Sparse places stay open.',
  needs: (app) => Boolean(firstOf(app, hasCloud)), from: (app) => ({ Source: firstOf(app, hasCloud) }),
});
createCommand('rev.poisson', 'rev.poisson', {
  icon: 'revPoissonSurface', ko: '닫힌 표면 만들기 (푸아송)', en: 'Closed surface (Poisson)', tipKo: '방향 있는 점들로 안과 밖을 나누는 함수를 풀어, 구멍 없이 닫힌 메시를 만듭니다.', tipEn: 'Solves for a function that tells inside from outside using the oriented points, and makes a closed mesh without holes.',
  needs: (app) => Boolean(firstOf(app, hasCloud)), from: (app) => ({ Source: firstOf(app, hasCloud) }),
});
createCommand('rev.outliers', 'rev.outliers', {
  icon: 'revOutliers', ko: '튀는 점 지우기', en: 'Remove outliers', tipKo: '이웃과의 평균 거리가 다른 점들보다 크게 먼 점(잡음)을 지웁니다.', tipEn: 'Removes points much farther from their neighbours than the others (noise).',
  needs: (app) => Boolean(firstOf(app, hasCloud)), from: (app) => ({ Source: firstOf(app, hasCloud) }), hide: (p) => [p.Source],
});
createCommand('rev.downsample', 'rev.downsample', {
  icon: 'revDownsample', ko: '점 줄이기 (복셀)', en: 'Voxel downsample', tipKo: '공간을 작은 정육면체로 나누고 칸마다 점들을 평균 한 점으로 줄입니다.', tipEn: 'Cuts space into small cubes and replaces the points in each by their average.',
  needs: (app) => Boolean(firstOf(app, hasCloud)), from: (app) => ({ Source: firstOf(app, hasCloud) }), hide: (p) => [p.Source],
});

defineCommand('rev.report', {
  icon: 'revReport', ko: '맞춤 오차 보고', en: 'Fit report', tipKo: '선택한(없으면 모든) 맞춤 도형·곡면의 매개변수와 오차를 보고서에 씁니다.', tipEn: 'Writes the parameters and residuals of the selected (or all) fitted primitives and surfaces into the report.',
  enabled: (app) => app.hasDoc(),
  run: (app) => {
    const doc = app.doc();
    const names = (sel(app).length ? sel(app) : doc.list().map((o) => o.name)).filter((n) => ['rev.fit', 'rev.bspline'].includes(doc.get(n)?.type));
    if (!names.length) { app.notify?.('info', tr(app, '맞춤 도형이 없습니다.', 'There are no fits.')); return []; }
    for (const n of names) {
      const r = doc.results.get(n);
      app.report?.(`${doc.get(n).label}: ${r?.error ? r.error : r?.fit ? fitSummary(r.fit, app.lang?.() ?? 'en') : '-'}`, r?.error ? 'error' : 'log');
    }
    return names;
  },
});

defineWorkbench('reverse', {
  icon: 'revWorkbench', ko: '역설계', en: 'Reverse engineering', order: 57,
  toolbars: [
    { id: 'rev.fitting', ko: '맞추기', en: 'Fitting', items: ['rev.fitPlane', 'rev.fitCylinder', 'rev.fitSphere', 'rev.fitCone', 'rev.bspline', 'rev.report'] },
    { id: 'rev.mesh', ko: '메시 → 모양', en: 'Mesh to shape', items: ['rev.meshToShape', 'rev.segment', 'rev.section', 'rev.points', 'rev.reconstruct'] },
    { id: 'rev.surface', ko: '점 → 표면', en: 'Points to surface', items: ['rev.outliers', 'rev.downsample', '-', 'rev.normals', 'rev.ballPivot', 'rev.poisson'] },
  ],
  menus: [{
    id: 'reverse', ko: '역설계', en: 'Reverse', items: [
      { sub: { ko: '도형 맞추기', en: 'Fit primitives', icon: 'revFitPlane', items: ['rev.fitPlane', 'rev.fitCylinder', 'rev.fitSphere', 'rev.fitCone'] } },
      'rev.bspline', 'rev.report',
      '-',
      'rev.meshToShape', 'rev.segment', 'rev.section', 'rev.points', 'rev.reconstruct',
      '-',
      { sub: { ko: '점 구름 정리', en: 'Clean up points', icon: 'revOutliers', items: ['rev.outliers', 'rev.downsample'] } },
      'rev.normals', 'rev.ballPivot', 'rev.poisson',
    ],
  }],
});

export const REVERSE_LOADED = true;
