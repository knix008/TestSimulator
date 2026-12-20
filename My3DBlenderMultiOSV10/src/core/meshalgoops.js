// The operators of the mesh algorithms: quad remesh, boolean inside a mesh, whole-mesh detail, the levels of a multiresolution
// mesh, the settings of a skin's skeleton, and the trims of NURBS surfaces.
// When one cannot do its work it throws, and leaves the reason in both languages in ctx.problem for the UI.
import { Matrix4, Vector3 } from 'three';
import { booleanMesh } from './boolean.js';
import { walkSpline } from './curvegeo.js';
import { activeObject, addObject, evaluatedMesh, sampleSpline, selectOnly, selectedObjects, worldMatrix } from './doc.js';
import { cloneMesh, compact, filterFaces, selectedFaces, selectNone } from './mesh.js';
import { catmullClark, createModifier } from './modifiers.js';
import { multiresAddLevel, multiresApplyBase, multiresDeleteHigher, multiresRebuild, multiresReshapeFrom, multiresTotal } from './multires.js';
import { TRIM_KINDS, projectOnSurface, trimShape } from './nurbstrim.js';
import { fieldQuadRemesh, quadRemeshProblem } from './quadremesh.js';
import { DYNTOPO_METHODS, detailFloodFill } from './sculptmesh.js';
import { equalizeSkin, markSkinLoose, markSkinRoots, resizeSkin, skinArmature } from './skin.js';

const PROBLEMS = {
  EMPTY: ['The mesh has no faces', '메시에 면이 없습니다'],
  NON_MANIFOLD: ['The surface needs at most two faces at every edge, all facing the same way', '엣지마다 면이 둘 이하이고 모두 같은 쪽을 향해야 합니다'],
  MULTIRES: ['Apply or remove the Multiresolution modifier first', '먼저 멀티레졸루션 모디파이어를 적용하거나 제거하세요'],
  SELECTION: ['Select some faces, and leave some unselected', '면을 일부만 선택하세요'],
  MAX_LEVEL: ['This is the highest level', '가장 높은 레벨입니다'],
  RESHAPE_PICK: ['Select the mesh to take the shape from, and this one last', '모양을 가져올 메시를 선택한 뒤 이 메시를 마지막에 선택하세요'],
  RESHAPE_COUNT: ['No level has as many vertices as that mesh', '그 메시와 꼭짓점 수가 같은 레벨이 없습니다'],
  NOT_SUBDIVIDED: ['The base mesh is not a subdivided one', '기본 메시가 세분화된 메시가 아닙니다'],
  TRIM_PICK: ['Select a closed curve, and the surface last', '닫힌 커브를 선택한 뒤 서피스를 마지막에 선택하세요'],
  TRIM_OPEN: ['The curve is not closed', '커브가 닫혀 있지 않습니다'],
  TRIM_MISS: ['The curve does not fall on the surface, or runs all round it', '커브가 서피스에 닿지 않거나 서피스를 한 바퀴 돕니다'],
};

export const TRIM_METHODS = ['NEAREST', 'PROJECT'];

/** The closed splines of a curve as fine lines in world space. */
function closedLines(doc, obj) {
  const world = worldMatrix(doc, obj);
  return (obj.data.splines ?? []).filter((s) => s.cyclic && s.points.length >= 2).map((spline) => {
    const { points } = walkSpline(spline, Math.max(24, obj.data.resolution ?? 12), sampleSpline);
    const at = points.map((p) => new Vector3(...p).applyMatrix4(world));
    const length = at.reduce((sum, p, i) => sum + p.distanceTo(at[(i + 1) % at.length]), 0);
    return at.flatMap((p, i) => {
      const next = at[(i + 1) % at.length];
      const steps = Math.max(1, Math.ceil((p.distanceTo(next) / (length || 1)) * 128));
      return Array.from({ length: steps }, (_, k) => p.clone().lerp(next, k / steps).toArray());
    });
  }).filter((line) => line.length >= 3);
}

export function registerMeshAlgoOps(register, { num, int, bool, choice }) {
  const fail = (ctx, code) => { const [en, ko] = PROBLEMS[code]; ctx.problem = { code, en, ko }; throw new Error(en); };
  const op = (spec) => register({ ...spec, exec: (ctx, p) => { ctx.problem = null; return spec.exec(ctx, p, activeObject(ctx.doc)); } });
  const active = (ctx) => activeObject(ctx.doc);
  const isMesh = (ctx) => active(ctx)?.type === 'MESH';
  const inEdit = (ctx) => ctx.doc.mode === 'EDIT' && isMesh(ctx);
  const multiresOf = (obj) => obj?.modifiers?.find((m) => m.type === 'MULTIRES') ?? null;

  // ─────────────── remeshing

  op({
    id: 'object.quadriflow_remesh', en: 'Quad Remesh', ko: '쿼드 리메시', icon: 'mod-remesh', poll: (ctx) => isMesh(ctx) && ctx.doc.mode !== 'EDIT',
    props: [
      choice('mode', 'Mode', '방식', 'FACES', ['RATIO', 'EDGE', 'FACES']),
      { ...num('ratio', 'Ratio', '비율', 1, 0.01, 100), when: (p) => p.mode === 'RATIO' },
      { ...num('edge', 'Edge Length', '엣지 길이', 0.1, 0.0001, undefined, 0.01), when: (p) => p.mode === 'EDGE' },
      { ...int('faces', 'Number of Faces', '면 개수', 4000, 8, 500000), when: (p) => p.mode === 'FACES' },
      bool('symmetryX', 'Mirror X', 'X 대칭'), bool('symmetryY', 'Mirror Y', 'Y 대칭'), bool('symmetryZ', 'Mirror Z', 'Z 대칭'),
      bool('preserveSharp', 'Preserve Sharp', '날카로운 엣지 유지'), bool('preserveBoundary', 'Preserve Mesh Boundary', '메시 경계 유지'),
      bool('attributes', 'Preserve Attributes', '속성 유지'), bool('smoothNormals', 'Smooth Normals', '부드러운 노멀'),
      int('seed', 'Seed', '시드', 0, 0, 255),
    ],
    exec: (ctx, p, obj) => {
      if (multiresOf(obj)) fail(ctx, 'MULTIRES');
      const problem = quadRemeshProblem(obj.data);
      if (problem) fail(ctx, problem);
      const made = fieldQuadRemesh(obj.data, { ...p, symmetry: [p.symmetryX, p.symmetryY, p.symmetryZ] });
      if (!made?.faces.length) fail(ctx, 'EMPTY');
      obj.data = made;
    },
  });

  op({
    id: 'mesh.intersect_boolean', en: 'Intersect (Boolean)', ko: '교차 (불리언)', icon: 'mod-boolean', poll: inEdit,
    props: [choice('operation', 'Boolean Operation', '불리언 연산', 'DIFFERENCE', ['INTERSECT', 'UNION', 'DIFFERENCE']), bool('swap', 'Swap', '바꾸기'), bool('selfIntersection', 'Self Intersection', '자기 교차')],
    exec: (ctx, p, obj) => {
      const mesh = obj.data;
      const chosen = new Set(selectedFaces(mesh));
      if (!chosen.size || chosen.size === mesh.faces.length) fail(ctx, 'SELECTION');
      const part = (keep) => { const m = cloneMesh(mesh); filterFaces(m, keep); if (keep !== rest) m.loose = []; return compact(m) ?? m; };
      const rest = (f) => !chosen.has(f);
      const [a, b] = [part(rest), part((f) => chosen.has(f))];
      const out = p.swap ? booleanMesh(b, a, p.operation, { self: p.selfIntersection }) : booleanMesh(a, b, p.operation, { self: p.selfIntersection });
      // What was cut is selected: the corners that were not there before.
      const key = (v) => v.map((x) => Math.round(x * 1e6)).join();
      const known = new Set(mesh.verts.map(key));
      const { selMode } = mesh;
      obj.data = out;
      selectNone(out);
      out.selMode = selMode;
      const fresh = out.verts.flatMap((v, i) => (known.has(key(v)) ? [] : [i]));
      if (fresh.length) { out.selMode = 'vert'; out.selV = fresh; }
    },
  });

  op({
    id: 'sculpt.detail_flood_fill', en: 'Detail Flood Fill', ko: '디테일 전체 채우기', icon: 'mod-remesh', poll: (ctx) => isMesh(ctx) && ctx.doc.mode === 'SCULPT',
    props: [num('size', 'Detail Size', '디테일 크기', 0.1, 0.0001, undefined, 0.01), choice('method', 'Refine', '다듬기', 'SUBDIVIDE_COLLAPSE', Object.keys(DYNTOPO_METHODS))],
    exec: (ctx, p, obj) => {
      if (multiresOf(obj)) fail(ctx, 'MULTIRES');
      if (!obj.data.faces.length) fail(ctx, 'EMPTY');
      const mesh = cloneMesh(obj.data);
      detailFloodFill(mesh, p.size, p.method);
      obj.data = mesh;
    },
  });

  // ─────────────── the levels of a multiresolution mesh

  const levelOp = (id, en, ko, props, exec) => op({ id, en, ko, icon: 'mod-multires', props, poll: (ctx) => isMesh(ctx) && ctx.doc.mode !== 'EDIT' && Boolean(multiresOf(active(ctx))), exec: (ctx, p, obj) => exec(ctx, obj, multiresOf(obj), p) });
  levelOp('object.multires_subdivide', 'Subdivide (Multiresolution)', '세분화 (멀티레졸루션)', [choice('mode', 'Subdivision', '세분화 방식', 'CATMULL_CLARK', ['CATMULL_CLARK', 'SIMPLE'])], (ctx, obj, mod, p) => {
    if (!multiresAddLevel(obj.data, mod, catmullClark, p.mode)) fail(ctx, 'MAX_LEVEL');
  });
  levelOp('object.multires_higher_levels_delete', 'Delete Higher Levels', '높은 레벨 삭제', [], (ctx, obj, mod) => (multiresDeleteHigher(obj.data, mod) ? undefined : 'CANCELLED'));
  levelOp('object.multires_base_apply', 'Apply Base', '기본 메시에 적용', [], (ctx, obj, mod) => { obj.data = cloneMesh(obj.data); multiresApplyBase(obj.data, mod); });
  levelOp('object.multires_reshape', 'Reshape', '다른 메시 모양 가져오기', [], (ctx, obj, mod) => {
    const other = selectedObjects(ctx.doc).find((o) => o !== obj && o.type === 'MESH');
    if (!other) fail(ctx, 'RESHAPE_PICK');
    if (multiresReshapeFrom(obj.data, mod, evaluatedMesh(ctx.doc, other)) < 0) fail(ctx, 'RESHAPE_COUNT');
  });
  const rebuild = (all) => (ctx, obj, mod) => {
    if (multiresTotal(mod) >= 6) fail(ctx, 'MAX_LEVEL');
    const base = multiresRebuild(obj.data, mod, all);
    if (!base) fail(ctx, 'NOT_SUBDIVIDED');
    obj.data = base;
  };
  levelOp('object.multires_unsubdivide', 'Unsubdivide', '세분화 되돌리기', [], rebuild(false));
  levelOp('object.multires_rebuild_subdiv', 'Rebuild Subdivisions', '세분화 레벨 다시 만들기', [], rebuild(true));

  // ─────────────── the skeleton of a skin

  const skinOf = (obj) => obj?.modifiers?.find((m) => m.type === 'SKIN') ?? null;
  const boneOp = (id, en, ko, props, exec) => op({ id, en, ko, icon: 'mod-skin', props, poll: inEdit, exec: (ctx, p, obj) => (obj.data.selV?.length ? exec(obj.data, [...obj.data.selV], p, skinOf(obj)?.radius ?? 0.25) : 'CANCELLED') });
  boneOp('mesh.skin_root_mark', 'Mark Root', '루트로 표시', [], (mesh, verts) => { markSkinRoots(mesh, verts); });
  boneOp('mesh.skin_loose_mark_clear', 'Mark or Clear Loose', '느슨하게 표시·해제', [choice('action', 'Action', '동작', 'MARK', ['MARK', 'CLEAR'])], (mesh, verts, p) => { markSkinLoose(mesh, verts, p.action === 'MARK'); });
  boneOp('mesh.skin_radii_equalize', 'Equalize Radii', '반지름 같게', [], (mesh, verts, p, radius) => { equalizeSkin(mesh, verts, radius); });
  boneOp('transform.skin_resize', 'Skin Resize', '스킨 크기 조절', [num('x', 'X', 'X', 1.25, 0.001, undefined, 0.05), num('y', 'Y', 'Y', 1.25, 0.001, undefined, 0.05)], (mesh, verts, p, radius) => { resizeSkin(mesh, verts, radius, p.x, p.y); });

  op({
    id: 'object.skin_armature_create', en: 'Create Armature', ko: '아마추어 만들기', icon: 'armature', poll: (ctx) => isMesh(ctx) && ctx.doc.mode === 'OBJECT' && Boolean(skinOf(active(ctx))),
    exec: (ctx, p, obj) => {
      const { armature, groups } = skinArmature(obj.data, new Set((obj.data.vgroups ?? []).map((g) => g.name)));
      if (!armature.bones.length) return 'CANCELLED';
      const rig = addObject(ctx.doc, { type: 'ARMATURE', name: 'Armature', data: armature });
      for (const key of ['location', 'rotation', 'scale', 'rotationMode', 'quaternion', 'parent', 'parentBone', 'parentInverse']) if (obj[key] !== undefined) rig[key] = structuredClone(obj[key]);
      obj.data.vgroups = [...(obj.data.vgroups ?? []), ...groups];
      const mod = createModifier('ARMATURE');
      mod.object = rig.id;
      obj.modifiers.splice(obj.modifiers.indexOf(skinOf(obj)) + 1, 0, mod);
      selectOnly(ctx.doc, rig);
      return undefined;
    },
  });

  // ─────────────── trims

  const surface = (ctx) => active(ctx)?.type === 'SURFACE';
  const KIND = choice('kind', 'Trim', '트림', 'HOLE', TRIM_KINDS);
  const trimsOf = (obj) => (obj.data.trims = [...(obj.data.trims ?? [])]);
  op({
    id: 'surface.trim_add', en: 'Add Trim', ko: '트림 추가', icon: 'curve', poll: surface,
    props: [choice('shape', 'Shape', '모양', 'CIRCLE', ['CIRCLE', 'SQUARE']), KIND, num('u', 'Center U', '중심 U', 0.5, 0, 1, 0.05), num('v', 'Center V', '중심 V', 0.5, 0, 1, 0.05), num('sizeU', 'Size U', '크기 U', 0.25, 0.001, 1, 0.01), num('sizeV', 'Size V', '크기 V', 0.25, 0.001, 1, 0.01)],
    exec: (ctx, p, obj) => { const trims = trimsOf(obj); trims.push({ name: `Trim ${trims.length + 1}`, kind: p.kind, points: trimShape(p.shape, [p.u, p.v], [p.sizeU, p.sizeV]), show: true }); },
  });
  op({
    id: 'surface.trim_from_curve', en: 'Trim from Curve', ko: '커브로 트림', icon: 'curve', poll: (ctx) => surface(ctx) && ctx.doc.mode === 'OBJECT',
    props: [{ name: 'curve', en: 'Curve', ko: '커브', type: 'string', def: '', hidden: true }, KIND, choice('method', 'Projection', '투영', 'NEAREST', TRIM_METHODS)],
    exec: (ctx, p, obj) => {
      const curve = p.curve ? ctx.doc.objects.find((o) => o.id === p.curve || o.name === p.curve) : selectedObjects(ctx.doc).find((o) => o.type === 'CURVE');
      if (curve?.type !== 'CURVE') fail(ctx, 'TRIM_PICK');
      const lines = closedLines(ctx.doc, curve);
      if (!lines.length) fail(ctx, 'TRIM_OPEN');
      // A NURBS surface moves with its control points, so the projection is done in world space: nearest is nearest there.
      const world = worldMatrix(ctx.doc, obj);
      const placed = { ...obj.data, points: obj.data.points.map((q) => [...new Vector3(q[0], q[1], q[2]).applyMatrix4(world).toArray(), ...q.slice(3)]) };
      const along = p.method === 'PROJECT' ? new Vector3().setFromMatrixColumn(new Matrix4().copy(worldMatrix(ctx.doc, curve)), 2).toArray() : null;
      const made = lines.map((line) => projectOnSurface(placed, line, along));
      if (made.includes(null)) fail(ctx, 'TRIM_MISS');
      const trims = trimsOf(obj);
      made.forEach((points, i) => trims.push({ name: made.length > 1 ? `${curve.name} ${i + 1}` : curve.name, kind: p.kind, points, show: true }));
    },
  });
  op({
    id: 'surface.trim_remove', en: 'Remove Trim', ko: '트림 제거', icon: 'delete', poll: (ctx) => surface(ctx) && active(ctx).data.trims?.length > 0,
    props: [int('index', 'Index', '번호', -1, -1)],
    exec: (ctx, p, obj) => { const trims = trimsOf(obj); const at = p.index < 0 ? trims.length - 1 : p.index; if (!trims[at]) return 'CANCELLED'; trims.splice(at, 1); return undefined; },
  });
  op({
    id: 'surface.trim_move', en: 'Move Trim', ko: '트림 순서 바꾸기', icon: 'curve', poll: (ctx) => surface(ctx) && active(ctx).data.trims?.length > 1,
    props: [int('index', 'Index', '번호', 0, 0), int('to', 'To', '옮길 자리', 0, 0)],
    exec: (ctx, p, obj) => { const trims = trimsOf(obj); if (!trims[p.index] || !trims[p.to] || p.index === p.to) return 'CANCELLED'; trims.splice(p.to, 0, ...trims.splice(p.index, 1)); return undefined; },
  });
}
