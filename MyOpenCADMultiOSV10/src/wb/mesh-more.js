// More Mesh workbench objects and commands: evaluate and repair (each defect on its own), close one hole, add a
// facet, remove the piece under a point, cut / trim with a polygon (a closed draft or sketch outline seen along
// its plane), trim and section by a plane, refine, segment (curvature, best-fit surfaces), unwrap a mesh or a
// face, merge, bounding box, evaluate solid and curvature at a point. The algorithms are in mesh-tools.js.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { defineCommand, createCommand } from './registry.js';
import { packMesh, unpackMesh, inputMesh, resultMesh, meshBounds, shapeToMesh, analyseMesh } from './mesh-kit.js';
import { meshResult, addMeshObjects } from './mesh.js';
import { shapePolylines, chainPolylines, polylineLength, planeOfPoints } from './draft-geom.js';
import {
  evaluateMesh, repairWith, REPAIRS, holesOf, closeHole, addTriangle, removeComponentAt, trimByPlane, sectionByPlane, polygonCut, planeFrame,
  refineMesh, segmentByCurvature, segmentBestFit, unwrapMesh, mergeMeshes, evaluateSolid, curvatureAt,
} from './mesh-tools.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const source = () => P('Source', 'link', null, L('원본', 'Source', 'Mesh'));
const opType = (id, def) => defineType(id, {
  wb: 'mesh', kind: 'mesh', placement: false,
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  ...def,
});

// ───────────────────────── plane tools

opType('mesh.trimPlane', {
  icon: 'meshTrimPlane', ko: '평면으로 다듬기', en: 'Trim by plane', base: 'TrimmedMesh',
  props: [
    source(),
    P('Base', 'vector', [0, 0, 0], L('평면 기준점', 'Base point', 'Plane')),
    P('Normal', 'vector', [0, 0, 1], L('평면 법선', 'Normal', 'Plane')),
    P('Keep', 'enum', 'Back', L('남길 쪽', 'Keep', 'Plane', { options: ['Back', 'Front'], optionLabels: { Back: { ko: '법선 반대쪽', en: 'Behind the normal' }, Front: { ko: '법선 쪽', en: 'Along the normal' } } })),
  ],
  build: (o, ctx) => {
    const m = trimByPlane(inputMesh(ctx, o.props.Source), o.props.Base, o.props.Normal, o.props.Keep === 'Front' ? 'front' : 'back');
    if (!m.triangles.length) throw codeError('mesh.empty');
    return meshResult(m);
  },
});

opType('mesh.sectionPlane', {
  icon: 'meshSectionPlane', ko: '평면 단면', en: 'Section from plane', base: 'MeshSection', kind: 'shape',
  props: [source(), P('Base', 'vector', [0, 0, 0], L('평면 기준점', 'Base point', 'Plane')), P('Normal', 'vector', [0, 0, 1], L('평면 법선', 'Normal', 'Plane'))],
  hides: () => [],
  build: (o, ctx) => {
    const lines = sectionByPlane(inputMesh(ctx, o.props.Source), o.props.Base, o.props.Normal);
    return { lines, sections: lines.length, length: lines.reduce((s, l) => s + polylineLength(l.points), 0) };
  },
});

// ───────────────────────── polygon cut and trim

/** The outline of an object (its longest chain of edges or lines) in world coordinates. */
function outlineOf(ctx, name) {
  const r = ctx.result(name);
  const lines = r.shape ? shapePolylines(r.shape) : (r.lines ?? []).map((l) => l.points);
  const chains = chainPolylines(lines.filter((l) => l?.length >= 2));
  const best = chains.sort((a, b) => polylineLength(b) - polylineLength(a))[0];
  if (!best || best.length < 3) throw codeError('badValue', 'the polygon needs three points');
  return best;
}

opType('mesh.polygonCut', {
  icon: 'meshPolygonCut', ko: '다각형으로 자르기', en: 'Cut with polygon', base: 'CutMesh',
  props: [
    source(),
    P('Polygon', 'link', null, L('다각형 (닫힌 와이어)', 'Polygon (closed wire)', 'Cut')),
    P('Mode', 'enum', 'Cut', L('방식', 'Mode', 'Cut', { options: ['Cut', 'Trim'], optionLabels: { Cut: { ko: '면째로 자르기', en: 'Cut whole facets' }, Trim: { ko: '윤곽대로 다듬기', en: 'Trim along the outline' } } })),
    P('Keep', 'enum', 'Outside', L('남길 쪽', 'Keep', 'Cut', { options: ['Outside', 'Inside'] })),
  ],
  children: (o) => [o.props.Source, o.props.Polygon].filter(Boolean),
  hides: (o) => [o.props.Source, o.props.Polygon].filter(Boolean),
  build: (o, ctx) => {
    if (!o.props.Polygon) throw codeError('missingInput', 'Polygon');
    const outline = outlineOf(ctx, o.props.Polygon);
    const pl = planeOfPoints(outline);
    const m = polygonCut(inputMesh(ctx, o.props.Source), outline, planeFrame(pl.origin, pl.normal), { mode: o.props.Mode === 'Trim' ? 'trim' : 'cut', keep: o.props.Keep === 'Inside' ? 'inside' : 'outside' });
    if (!m.triangles.length) throw codeError('mesh.empty');
    return meshResult(m);
  },
});

// ───────────────────────── refine, segment, unwrap

opType('mesh.refine', {
  icon: 'meshRefine', ko: '메시 세분', en: 'Refine mesh', base: 'RefinedMesh',
  props: [source(), P('MaxLength', 'length', 2, L('최대 모서리 길이', 'Maximum edge length', 'Refine', { min: 1e-4 }))],
  build: (o, ctx) => meshResult(refineMesh(inputMesh(ctx, o.props.Source), o.props.MaxLength)),
});

opType('mesh.segmentation', {
  icon: 'meshSegmentation', ko: '메시 분할', en: 'Mesh segmentation', base: 'Segmentation',
  props: [
    source(),
    P('Method', 'enum', 'BestFit', L('방식', 'Method', 'Segmentation', { options: ['BestFit', 'Curvature'], optionLabels: { BestFit: { ko: '맞춤 곡면 (평면·원기둥·구)', en: 'Best-fit surfaces (plane, cylinder, sphere)' }, Curvature: { ko: '곡률', en: 'Curvature' } } })),
    P('Angle', 'angle', 20, L('이웃 면 각도', 'Neighbour angle', 'Segmentation', { min: 0.1, max: 90 })),
    P('Tolerance', 'float', 0.02, L('허용 오차', 'Tolerance', 'Segmentation', { min: 1e-6, max: 10, step: 0.01 })),
    P('MinFacets', 'int', 1, L('최소 면 수', 'Minimum facets', 'Segmentation', { min: 1, max: 1000000 })),
  ],
  build: (o, ctx) => {
    const m = inputMesh(ctx, o.props.Source);
    const r = o.props.Method === 'Curvature' ? segmentByCurvature(m, { tolerance: o.props.Tolerance, minFacets: o.props.MinFacets }) : segmentBestFit(m, { angle: o.props.Angle, tolerance: o.props.Tolerance, minFacets: o.props.MinFacets });
    return meshResult(r.mesh, { segments: r.segments, count: r.segments.length });
  },
});

opType('mesh.unwrap', {
  icon: 'meshUnwrap', ko: '메시 펼치기', en: 'Unwrap mesh', base: 'Unwrapped',
  props: [source(), P('Face', 'linkSub', null, L('면 (모양에서)', 'Face (of a shape)', 'Mesh'))],
  children: (o) => [o.props.Source, o.props.Face?.obj].filter(Boolean),
  hides: () => [],
  build: (o, ctx) => {
    let m;
    if (o.props.Face?.obj && o.props.Face.subs?.length) {
      const faces = ctx.subShapes(o.props.Face).filter((f) => f?.constructor?.name === 'Face');
      if (!faces.length) throw codeError('noFace');
      m = shapeToMesh(faces[0]);
    } else m = inputMesh(ctx, o.props.Source);
    const r = unwrapMesh(m);
    return meshResult(r.mesh, { distortion: r.distortion });
  },
});

// ───────────────────────── mesher settings for "mesh from shape"

// ───────────────────────── commands

const docOf = (app) => app.doc();
const resultOf = (app, n) => docOf(app)?.results?.get(n) ?? null;
const sel = (app) => app.selectedObjects();
const isMesh = (app, n) => Boolean(resultOf(app, n)?.mesh);
const selMeshes = (app) => sel(app).filter((n) => isMesh(app, n));
const selMeshLike = (app) => sel(app).filter((n) => isMesh(app, n) || app.hasShape(n));
const tr = (app, ko, en) => (app.lang() === 'ko' ? ko : en);
const labelOf = (app, n) => docOf(app)?.get(n)?.label ?? n;
const one = (pick) => ({ needs: (app) => pick(app).length >= 1, from: (app) => ({ Source: pick(app)[0] }), hide: (p) => [p.Source] });
const meshOf = (app, n) => resultMesh(resultOf(app, n));
const pickedPoint = (app) => { const s = app.selection().find((x) => x.point); return s ? (Array.isArray(s.point) ? s.point : [s.point.x, s.point.y, s.point.z]) : null; };

/** Replaces a stored mesh in place (mesh.feature), or adds a new mesh object for a parametric one; one undo step. */
async function putMesh(app, name, mesh, labelKo, labelEn) {
  const doc = docOf(app); const obj = doc.get(name);
  let out = name;
  app.transact(tr(app, labelKo, labelEn), () => {
    if (obj.type === 'mesh.feature') doc.setProp(name, 'Mesh', packMesh(mesh));
    else {
      out = doc.addObject('mesh.feature', { props: { Mesh: packMesh(mesh), Source: obj.label }, label: doc.uniqueLabel(`${obj.label} ${tr(app, labelKo, labelEn)}`) }).name;
      doc.setView(name, 'Visibility', false);
    }
  });
  await app.recompute();
  return out;
}

const REPAIR_TEXT = {
  indices: ['잘못된 번호·점 고치기', 'Fix invalid indices and points'], duplicatedPoints: ['중복 점 합치기', 'Merge duplicated points'],
  duplicatedFacets: ['중복 면 지우기', 'Remove duplicated facets'], degenerations: ['퇴화 면 지우기', 'Remove degenerate facets'],
  nonManifolds: ['비다양체 면 지우기', 'Remove non-manifold facets'], selfIntersections: ['서로 뚫는 면 지우기', 'Remove self-intersecting facets'],
  folds: ['접힌 면 지우기', 'Remove folds'], orientation: ['면 방향 맞추기', 'Fix the orientation'],
};
const COUNT_OF = { indices: (e) => e.invalidIndices + e.invalidPoints, duplicatedPoints: (e) => e.duplicatedPoints, duplicatedFacets: (e) => e.duplicatedFacets, degenerations: (e) => e.degenerateFacets, nonManifolds: (e) => e.nonManifoldEdges, selfIntersections: (e) => e.selfIntersections, folds: (e) => e.folds, orientation: (e) => e.orientationErrors };

/** The evaluation as report lines. */
export function evaluationText(label, e, lang = 'en') {
  const ko = lang === 'ko';
  const rows = [
    [ko ? '점 / 면' : 'Points / facets', `${e.points} / ${e.facets}`], [ko ? '잘못된 번호' : 'Invalid indices', e.invalidIndices], [ko ? '숫자가 아닌 점' : 'Invalid points', e.invalidPoints],
    [ko ? '중복 점' : 'Duplicated points', e.duplicatedPoints], [ko ? '중복 면' : 'Duplicated facets', e.duplicatedFacets], [ko ? '퇴화 면' : 'Degenerate facets', e.degenerateFacets],
    [ko ? '비다양체 모서리' : 'Non-manifold edges', e.nonManifoldEdges], [ko ? '비다양체 점' : 'Non-manifold points', e.nonManifoldPoints], [ko ? '방향 어긋난 모서리' : 'Orientation errors', e.orientationErrors],
    [ko ? '서로 뚫는 면 쌍' : 'Self-intersections', e.selfIntersections], [ko ? '접힌 면' : 'Folds', e.folds], [ko ? '열린 모서리' : 'Open edges', e.openEdges],
  ];
  const w = Math.max(...rows.map((r) => r[0].length));
  return [label, ...rows.map(([k, v]) => `  ${k.padEnd(w)}  ${v}`)].join('\n');
}

defineCommand('mesh.evaluateRepair', {
  icon: 'meshEvaluateRepair', ko: '평가와 고치기', en: 'Evaluate and repair', tipKo: '메시의 결함을 종류별로 세고, 고를 것만 고칩니다.', tipEn: 'Counts each kind of mesh defect and repairs the kinds you pick.',
  enabled: (app) => selMeshes(app).length >= 1,
  run: async (app) => {
    const name = selMeshes(app)[0];
    const e = evaluateMesh(meshOf(app, name));
    app.report?.(evaluationText(labelOf(app, name), e, app.lang()));
    const fields = REPAIRS.map((k) => ({ key: k, kind: 'bool', label: `${tr(app, REPAIR_TEXT[k][0], REPAIR_TEXT[k][1])} (${COUNT_OF[k](e)})`, value: COUNT_OF[k](e) > 0 }));
    const v = await app.form({ title: tr(app, '평가와 고치기', 'Evaluate and repair'), fields });
    if (!v) return { evaluation: e, repaired: null };
    const chosen = REPAIRS.filter((k) => v[k]);
    if (!chosen.length) return { evaluation: e, repaired: null };
    const out = await putMesh(app, name, repairWith(meshOf(app, name), chosen), '고침', 'repaired');
    const after = evaluateMesh(meshOf(app, out));
    app.report?.(evaluationText(`${labelOf(app, out)} (${tr(app, '고친 뒤', 'after')})`, after, app.lang()));
    return { evaluation: e, repaired: out, after };
  },
});

defineCommand('mesh.closeHole', {
  icon: 'meshCloseHole', ko: '구멍 하나 닫기', en: 'Close hole', tipKo: '고른 구멍 하나만 메웁니다(작은 것부터 번호).', tipEn: 'Closes one hole (numbered from the smallest).',
  enabled: (app) => selMeshes(app).length >= 1,
  run: async (app) => {
    const name = selMeshes(app)[0];
    const holes = holesOf(meshOf(app, name));
    if (!holes.length) { app.notify('info', tr(app, '구멍이 없습니다.', 'No holes.')); return null; }
    const v = await app.form({ title: tr(app, '구멍 하나 닫기', 'Close hole'), fields: [{ key: 'hole', kind: 'enum', label: tr(app, '구멍', 'Hole'), value: 0, options: holes.map((h, i) => ({ value: i, ko: `${i + 1}: 모서리 ${h.length}개`, en: `${i + 1}: ${h.length} edges` })) }] });
    if (!v) return null;
    return putMesh(app, name, closeHole(meshOf(app, name), Number(v.hole) || 0), '구멍 닫음', 'hole closed');
  },
});

defineCommand('mesh.addTriangle', {
  icon: 'meshAddTriangle', ko: '삼각형 추가', en: 'Add triangle', tipKo: '세 점으로 면을 하나 더합니다(가까운 점은 같이 씁니다).', tipEn: 'Adds a facet through three points (existing points are reused).',
  enabled: (app) => selMeshes(app).filter((n) => docOf(app).get(n)?.type === 'mesh.feature').length >= 1,
  run: async (app) => {
    const name = selMeshes(app).find((n) => docOf(app).get(n)?.type === 'mesh.feature');
    const b = meshBounds(meshOf(app, name));
    const v = await app.form({ title: tr(app, '삼각형 추가', 'Add triangle'), fields: [
      { key: 'a', kind: 'vector', label: 'A', value: b.min }, { key: 'b', kind: 'vector', label: 'B', value: [b.max[0], b.min[1], b.min[2]] }, { key: 'c', kind: 'vector', label: 'C', value: [b.min[0], b.max[1], b.min[2]] },
    ] });
    if (!v) return null;
    return putMesh(app, name, addTriangle(meshOf(app, name), v.a, v.b, v.c, Math.max(1e-6, b.diagonal * 1e-6)), '삼각형 추가', 'triangle added');
  },
});

defineCommand('mesh.removeComponentAt', {
  icon: 'meshRemoveComponentAt', ko: '조각 골라 지우기', en: 'Remove picked component', tipKo: '고른 점이 있는 조각을 지웁니다.', tipEn: 'Removes the piece under the picked point.',
  enabled: (app) => selMeshes(app).length >= 1,
  run: async (app) => {
    const name = selMeshes(app)[0];
    const at = pickedPoint(app);
    const v = at ? { point: at } : await app.form({ title: tr(app, '조각 골라 지우기', 'Remove picked component'), fields: [{ key: 'point', kind: 'vector', label: tr(app, '조각 위의 점', 'A point on the piece'), value: meshBounds(meshOf(app, name)).min }] });
    if (!v) return null;
    return putMesh(app, name, removeComponentAt(meshOf(app, name), v.point), '조각 지움', 'piece removed');
  },
});

const polygonNeeds = (app) => selMeshLike(app).length >= 2;
const polygonFrom = (mode) => (app) => { const [src, poly] = selMeshLike(app); const meshFirst = isMesh(app, src) || !isMesh(app, poly); const [s, p] = meshFirst ? [src, poly] : [poly, src]; return { Source: s, Polygon: p, Mode: mode }; };
createCommand('mesh.cutPolygon', 'mesh.polygonCut', { icon: 'meshPolygonCut', tipKo: '메시와 닫힌 와이어를 고르면, 와이어가 덮는 면을 지웁니다.', tipEn: 'Removes the facets a closed wire covers (pick the mesh, then the wire).', needs: polygonNeeds, from: polygonFrom('Cut') });
createCommand('mesh.trimPolygon', 'mesh.polygonCut', { icon: 'meshPolygonTrim', ko: '다각형으로 다듬기', en: 'Trim with polygon', tipKo: '닫힌 와이어의 윤곽을 따라 면을 잘라 냅니다.', tipEn: 'Cuts the facets exactly along a closed wire.', needs: polygonNeeds, from: polygonFrom('Trim') });
createCommand('mesh.trimPlane', 'mesh.trimPlane', { ...one(selMeshLike), tipKo: '평면 한쪽의 메시를 잘라 냅니다.', tipEn: 'Cuts off the mesh on one side of a plane.' });
createCommand('mesh.sectionPlane', 'mesh.sectionPlane', { ...one(selMeshLike), hide: () => [], tipKo: '평면과 메시가 만나는 선을 만듭니다.', tipEn: 'The lines where a plane meets the mesh.' });
createCommand('mesh.refine', 'mesh.refine', { ...one(selMeshLike), tipKo: '긴 모서리를 나누어 면을 잘게 만듭니다.', tipEn: 'Splits long edges into smaller facets.' });
createCommand('mesh.segmentCurvature', 'mesh.segmentation', { icon: 'meshSegmentCurvature', ko: '곡률로 나누기', en: 'Segmentation by curvature', tipKo: '평평한·볼록한·오목한 곳끼리 묶어 색으로 나눕니다.', tipEn: 'Groups flat, convex and concave regions and colours them.', ...one(selMeshLike), from: (app) => ({ Source: selMeshLike(app)[0], Method: 'Curvature', Tolerance: 0.01 }) });
createCommand('mesh.segmentBestFit', 'mesh.segmentation', { icon: 'meshSegmentBestFit', ko: '맞춤 곡면으로 나누기', en: 'Segmentation by best-fit surfaces', tipKo: '매끈한 영역마다 평면·원기둥·구를 맞춰 나눕니다.', tipEn: 'Fits a plane, cylinder or sphere to each smooth region.', ...one(selMeshLike), from: (app) => ({ Source: selMeshLike(app)[0], Method: 'BestFit' }) });
createCommand('mesh.unwrap', 'mesh.unwrap', { ...one(selMeshLike), tipKo: '메시를 평면 위로 펼칩니다(전개 가능한 곡면은 정확).', tipEn: 'Flattens a mesh onto a plane (exact for developable surfaces).' });
createCommand('mesh.unwrapFace', 'mesh.unwrap', {
  icon: 'meshUnwrapFace', ko: '면 펼치기', en: 'Unwrap face', tipKo: '고른 모양 면을 평면 위로 펼칩니다.', tipEn: 'Flattens the picked face of a shape.',
  needs: (app) => app.selection().some((s) => /^Face\d+$/.test(s.sub ?? '')),
  from: (app) => { const s = app.selection().find((x) => /^Face\d+$/.test(x.sub ?? '')); return { Face: { obj: s.obj, subs: [s.sub] } }; },
  hide: () => [],
});

defineCommand('mesh.merge', {
  icon: 'meshMerge', ko: '메시 모으기', en: 'Merge meshes', tipKo: '고른 메시들을 (불리언 없이) 한 메시 객체로 모읍니다.', tipEn: 'Puts the selected meshes into one mesh object (no boolean).',
  enabled: (app) => selMeshLike(app).length >= 2,
  run: async (app) => {
    const names = selMeshLike(app);
    const [made] = addMeshObjects(app, [{ mesh: mergeMeshes(names.map((n) => meshOf(app, n))), label: tr(app, '모은 메시', 'Merged mesh'), source: names.map((n) => labelOf(app, n)).join(', ') }], tr(app, '메시 모으기', 'Merge meshes'));
    for (const n of names) docOf(app).setView(n, 'Visibility', false);
    await app.recompute();
    app.select?.([made]);
    return made;
  },
});

defineCommand('mesh.boundingBox', {
  icon: 'meshBoundingBox', ko: '경계 상자 정보', en: 'Bounding box info', tipKo: '고른 메시의 최소·최대 좌표와 크기를 보고합니다.', tipEn: 'Reports the minimum and maximum coordinates and the size of the selected meshes.',
  enabled: (app) => selMeshLike(app).length >= 1,
  run: (app) => {
    const f = (v) => (Math.round(v * 1e4) / 1e4).toString();
    const lines = selMeshLike(app).map((n) => { const b = meshBounds(meshOf(app, n)); return `${labelOf(app, n)}: min (${b.min.map(f).join(', ')}) · max (${b.max.map(f).join(', ')}) · ${tr(app, '크기', 'size')} ${b.size.map(f).join(' × ')}`; });
    app.report?.(lines.join('\n'));
    return lines;
  },
});

defineCommand('mesh.evaluateSolid', {
  icon: 'meshEvaluateSolid', ko: '솔리드 검사', en: 'Evaluate solid', tipKo: '메시가 닫히고 방향이 맞고 서로 뚫지 않는 솔리드인지 봅니다.', tipEn: 'Checks that the mesh is a closed, consistently oriented solid without self-intersections.',
  enabled: (app) => selMeshLike(app).length >= 1,
  run: (app) => {
    const yes = (v) => (v ? tr(app, '예', 'yes') : tr(app, '아니요', 'no'));
    const out = selMeshLike(app).map((n) => { const s = evaluateSolid(meshOf(app, n)); return { name: n, ...s, text: `${labelOf(app, n)}: ${tr(app, '솔리드', 'solid')} ${yes(s.solid)} · ${tr(app, '닫힘', 'closed')} ${yes(s.closed)} · ${tr(app, '다양체', 'manifold')} ${yes(s.manifold)} · ${tr(app, '방향 일치', 'oriented')} ${yes(s.oriented)} · ${tr(app, '바깥쪽', 'outward')} ${yes(s.outward)} · ${tr(app, '서로 뚫음', 'self-intersecting')} ${yes(s.selfIntersecting)}` }; });
    app.report?.(out.map((o) => o.text).join('\n'));
    return out;
  },
});

defineCommand('mesh.curvatureInfo', {
  icon: 'meshCurvatureInfo', ko: '점의 곡률', en: 'Curvature info', tipKo: '고른 점(또는 입력한 점)에서 가까운 꼭짓점의 곡률을 보고합니다.', tipEn: 'Reports the curvatures at the vertex nearest the picked (or typed) point.',
  enabled: (app) => selMeshLike(app).length >= 1,
  run: async (app) => {
    const name = selMeshLike(app)[0];
    const at = pickedPoint(app);
    const v = at ? { point: at } : await app.form({ title: tr(app, '점의 곡률', 'Curvature info'), fields: [{ key: 'point', kind: 'vector', label: tr(app, '점', 'Point'), value: meshBounds(meshOf(app, name)).max }] });
    if (!v) return null;
    const c = curvatureAt(meshOf(app, name), v.point);
    const f = (x) => x.toExponential(4);
    app.report?.(`${labelOf(app, name)} #${c.index} (${c.point.map((x) => x.toFixed(3)).join(', ')}): ${tr(app, '평균', 'mean')} ${f(c.mean)} · ${tr(app, '가우스', 'Gaussian')} ${f(c.gaussian)} · ${tr(app, '최대', 'max')} ${f(c.max)} · ${tr(app, '최소', 'min')} ${f(c.min)} (1/mm)`);
    return c;
  },
});

void unpackMesh; void analyseMesh;
