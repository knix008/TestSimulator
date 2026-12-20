// The operators of Edit Mode that work with symmetry, rings, normals, the order of elements and the values stored in them, that cut lines into a
// mesh, and that build one polygon by polygon. What they do is in meshform.js, meshcut.js and polybuild.js.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { GEOMETRY_TYPES, activeObject, addObject, evaluatedMesh, getObject, rotationFromQuat, selectOnly, worldMatrix } from './doc.js';
import { cubeMesh, edgeKey, edgeMap, selVSet, selectedEdges, selectedFaces, setFaceSelection, v3 } from './mesh.js';
import * as cut from './meshcut.js';
import * as edit from './meshedit.js';
import * as form from './meshform.js';
import { intoObject, pointIntoObject } from './mesheditops.js';
import { withAttributes } from './meshkit.js';
import { loopCut, proportionalWeights, ripSelection, setCustomNormalsFromShading } from './meshops.js';
import { deformFully } from './moddeform.js';
import { VALUE_PROPS, activeValue, getValue } from './namedvalues.js';
import * as build from './polybuild.js';
import { activeUVName, addUVMap, removeUVMap } from './uvmaps.js';

const RAD = Math.PI / 180;
export const STRENGTHS = { WEAK: -16384, MEDIUM: 0, STRONG: 16384 };
const DIRECTIONS = ['NEGATIVE_X', 'POSITIVE_X', 'NEGATIVE_Y', 'POSITIVE_Y', 'NEGATIVE_Z', 'POSITIVE_Z'];

/** The view an operator works in, from its own setting or the editor it was called in, in object space: { eye } or { dir }, and how it is turned. */
export function viewInObject(ctx, obj, given) {
  const view = given ?? ctx.view?.() ?? { eye: null, dir: [0, 0, -1], turn: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  return { eye: view.eye ? pointIntoObject(ctx.doc, obj, view.eye) : null, dir: v3.norm(intoObject(ctx.doc, obj, view.dir)), world: view };
}

export function registerMeshFormOps(register, T) {
  const { int, bool, choice, vec, num, deg, flags, hidden } = T;
  const inEdit = (ctx) => ctx.doc.mode === 'EDIT' && activeObject(ctx.doc)?.type === 'MESH';
  const ended = (r) => (r === false || r === 'CANCELLED' || r === 0 ? 'CANCELLED' : undefined);
  const op = (id, en, ko, props, fn, extra = {}) => register({
    id, en, ko, props, poll: inEdit, category: 'mesh', ...extra,
    exec: (ctx, p) => { const obj = activeObject(ctx.doc); return ended(extra.plain ? fn(obj.data, p, ctx, obj) : withAttributes(obj.data, () => fn(obj.data, p, ctx, obj))); },
  });
  const MOVE = vec('value', 'Move', '이동');
  /** Settings of an operator of two steps may also come as scripts give them, in a dictionary for each step. */
  const steps = (id, en, ko, props, names, fn, extra) => op(id, en, ko, [...props, ...names.map((n) => hidden(n, null))], (m, p, ctx, obj) => fn(m, names.reduce((all, n) => ({ ...all, ...(p[n] ?? {}) }), { ...p }), ctx, obj), extra);
  const shift = (m, p, ctx, obj) => { if (p.value?.some((x) => x)) edit.moveSelected(m, intoObject(ctx.doc, obj, p.value)); };
  const problem = (ctx, en, ko) => { ctx.problem = { code: 'mesh', en, ko }; return false; };

  // ─────────────── both sides alike
  op('mesh.symmetrize', 'Symmetrize', '대칭으로 만들기', [choice('direction', 'Direction', '방향', 'NEGATIVE_X', DIRECTIONS), num('threshold', 'Threshold', '허용 오차', 0.0001, 0, 10, 0.001)], (m, p) => form.symmetrize(m, p.direction, p.threshold), { icon: 'mod-mirror' });
  op('mesh.symmetry_snap', 'Snap to Symmetry', '대칭에 맞추기', [choice('direction', 'Direction', '방향', 'NEGATIVE_X', DIRECTIONS), num('threshold', 'Threshold', '허용 오차', 0.05, 0, 10, 0.01), num('factor', 'Factor', '비율', 0.5, 0, 1, 0.05), bool('use_center', 'Center', '가운데 맞추기', true)], (m, p, ctx) => {
    const r = form.snapToSymmetry(m, p.direction, p.threshold, p.factor, p.use_center);
    ctx.report?.('INFO', `${r.mirrored} pairs mirrored, ${r.middle} on the center, ${r.missing} without a partner`, `${r.mirrored}쌍을 맞추고 ${r.middle}개는 가운데, ${r.missing}개는 짝이 없습니다`);
  }, { icon: 'mod-mirror' });
  op('mesh.faces_mirror_uv', 'Copy Mirrored UV Coords', '반대쪽 UV 복사', [choice('direction', 'Axis Direction', '방향', 'POSITIVE', ['POSITIVE', 'NEGATIVE']), int('precision', 'Precision', '정밀도', 3, 1, 16)], (m, p, ctx) => (m.uvs ? (form.mirrorUVs(m, p.direction, p.precision), true) : problem(ctx, 'There is no UV map', 'UV 맵이 없습니다')), { icon: 'ed-uv' });

  // ─────────────── walls, wires and smoothing
  op('mesh.solidify', 'Solidify Faces', '면에 두께 주기', [num('thickness', 'Thickness', '두께', 0.01, -10000, 10000, 0.01)], (m, p) => form.solidifySelected(m, p.thickness), { icon: 'mod-solidify' });
  op('mesh.wireframe', 'Wireframe', '와이어프레임', [bool('use_boundary', 'Boundary', '경계', true), bool('use_even_offset', 'Offset Even', '고른 두께', true), bool('use_relative_offset', 'Offset Relative', '상대 두께'), bool('use_replace', 'Replace', '원본 바꾸기', true), num('thickness', 'Thickness', '두께', 0.01, 0, 10000, 0.01), num('offset', 'Offset', '거리', 0.01, 0, 10000, 0.01), bool('use_crease', 'Crease', '크리즈'), { ...num('crease_weight', 'Crease Weight', '크리즈 값', 0.01, 0, 1000, 0.01), when: (v) => v.use_crease }], (m, p) => form.wireframeSelected(m, { thickness: p.thickness, offset: p.offset, boundary: p.use_boundary, even: p.use_even_offset, relative: p.use_relative_offset, replace: p.use_replace, crease: p.use_crease, creaseWeight: p.crease_weight }), { icon: 'mod-wireframe' });
  op('mesh.vertices_smooth_laplacian', 'Laplacian Smooth Vertices', '라플라시안 스무스', [int('repeat', 'Number of Iterations', '반복', 1, 1, 1000), num('lambda_factor', 'Lambda Factor', '람다 비율', 1, 1e-7, 1000, 0.1), num('lambda_border', 'Lambda Border', '경계 람다', 5e-5, 1e-7, 1000, 0.0001), bool('use_x', 'Smooth X Axis', 'X축 부드럽게', true), bool('use_y', 'Smooth Y Axis', 'Y축 부드럽게', true), bool('use_z', 'Smooth Z Axis', 'Z축 부드럽게', true), bool('preserve_volume', 'Preserve Volume', '부피 유지', true)], (m, p) => {
    const sel = selVSet(m);
    if (!sel.size) return false;
    m.verts = form.smoothLaplacian(m, sel, p, deformFully);
    return true;
  }, { icon: 'mod-smooth' });

  // ─────────────── rings and loops
  op('mesh.subdivide_edgering', 'Subdivide Edge-Ring', '엣지 링 세분화', [int('number_cuts', 'Number of Cuts', '컷 수', 10, 0, 1000), choice('interpolation', 'Interpolation', '보간', 'PATH', ['LINEAR', 'PATH', 'SURFACE']), num('smoothness', 'Smoothness', '부드러움', 1, 0, 1000, 0.1), num('profile_shape_factor', 'Profile Factor', '프로파일 비율', 0, -1000, 1000, 0.05), choice('profile_shape', 'Profile Shape', '프로파일 모양', 'SMOOTH', ['SMOOTH', 'SPHERE', 'ROOT', 'INVERSE_SQUARE', 'SHARP', 'LINEAR'])], (m, p) => form.subdivideRing(m, { cuts: p.number_cuts, how: p.interpolation, smooth: p.smoothness, profile: p.profile_shape_factor, shape: p.profile_shape }), { icon: 'tool-loopcut' });
  const CAP = bool('use_cap_endpoint', 'Cap Endpoint', '끝 닫기');
  op('mesh.offset_edge_loops', 'Offset Edge Loop', '엣지 루프 띄우기', [CAP], (m, p) => form.offsetLoops(m, { cap: p.use_cap_endpoint }), { icon: 'tool-loopcut' });
  steps('mesh.offset_edge_loops_slide', 'Offset Edge Slide', '엣지 루프 띄워 밀기', [CAP, num('value', 'Factor', '비율', 0.25, -1, 1, 0.05)], ['MESH_OT_offset_edge_loops', 'TRANSFORM_OT_edge_slide'], (m, p) => form.offsetLoops(m, { cap: p.use_cap_endpoint, slide: Math.min(1, Math.abs(p.value)) }), { icon: 'tool-loopcut', key: 'Ctrl+Shift+R' });
  steps('mesh.loopcut_slide', 'Loop Cut and Slide', '루프 컷 후 밀기', [int('number_cuts', 'Number of Cuts', '컷 수', 1, 1, 1000000), num('value', 'Factor', '비율', 0, -1, 1, 0.05), hidden('a', -1, 'int'), hidden('b', -1, 'int'), hidden('edge_index', -1, 'int')], ['MESH_OT_loopcut', 'TRANSFORM_OT_edge_slide'], (m, p) => {
    const edges = [...edgeMap(m).values()];
    const e = p.a >= 0 ? { a: p.a, b: p.b } : p.edge_index >= 0 ? edges[p.edge_index] : selectedEdges(m)[0];
    return e ? loopCut(m, e.a, e.b, Math.min(p.number_cuts, 1000), p.value) : false;
  }, { icon: 'tool-loopcut' });

  // ─────────────── order
  op('mesh.sort_elements', 'Sort Mesh Elements', '요소 순서 정렬', [choice('type', 'Type', '종류', 'VIEW_ZAXIS', ['VIEW_ZAXIS', 'VIEW_XAXIS', 'CURSOR_DISTANCE', 'MATERIAL', 'SELECTED', 'RANDOMIZE', 'REVERSE']), flags('elements', 'Elements', '요소', ['VERT'], ['VERT', 'EDGE', 'FACE']), bool('reverse', 'Reverse', '거꾸로'), { ...int('seed', 'Seed', '시드', 0, 0), when: (v) => v.type === 'RANDOMIZE' }, hidden('view', null)], (m, p, ctx, obj) => {
    const at = new Matrix4().copy(worldMatrix(ctx.doc, obj));
    const world = (q) => new Vector3(...q).applyMatrix4(at).toArray();
    const turn = (p.view ?? ctx.view?.())?.turn ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const axis = p.type === 'VIEW_ZAXIS' ? turn.slice(6, 9) : turn.slice(0, 3);
    const keyOf = p.type === 'CURSOR_DISTANCE' ? (q) => v3.dist(world(q), ctx.doc.cursor) : (q) => v3.dot(world(q), axis);
    const list = typeof p.elements === 'string' ? [p.elements] : [...p.elements];
    return form.sortElements(m, p.type, list.length ? list : ['VERT'], { reverse: p.reverse, seed: p.seed, keyOf });
  }, { icon: 'sort' });

  // ─────────────── shading and normals
  op('mesh.faces_shade_smooth', 'Shade Faces Smooth', '면 부드럽게 셰이딩', [], (m) => form.shadeFaces(m, true), { icon: 'shade-smooth', plain: true });
  op('mesh.faces_shade_flat', 'Shade Faces Flat', '면 평평하게 셰이딩', [], (m) => form.shadeFaces(m, false), { icon: 'shade-flat', plain: true });
  op('mesh.set_sharpness_by_angle', 'Set Sharpness by Angle', '각도로 샤프 지정', [deg('angle', 'Angle', '각도', 30, 0.01, 180), bool('extend', 'Extend', '있는 것 유지')], (m, p) => form.sharpByAngle(m, p.angle * RAD, p.extend), { icon: 'mod-normal', plain: true });
  const normalOp = (id, en, ko, props, fn, extra) => op(id, en, ko, props, fn, { icon: 'mod-normal', plain: true, ...extra });
  normalOp('mesh.average_normals', 'Average Normals', '노멀 평균', [choice('average_type', 'Type', '종류', 'CUSTOM_NORMAL', ['CUSTOM_NORMAL', 'FACE_AREA', 'CORNER_ANGLE']), int('weight', 'Weight', '가중치', 50, 1, 100), num('threshold', 'Threshold', '허용 오차', 0.01, 0, 10, 0.01)], (m, p) => form.averageNormals(m, p.average_type, p.weight, p.threshold));
  normalOp('mesh.merge_normals', 'Merge Normals', '노멀 합치기', [], (m) => form.mergeNormals(m));
  normalOp('mesh.split_normals', 'Split Normals', '노멀 나누기', [], (m) => form.splitNormalsAt(m));
  normalOp('mesh.smooth_normals', 'Smooth Normals Vectors', '노멀 부드럽게', [num('factor', 'Factor', '비율', 0.5, 0, 1, 0.05)], (m, p) => form.smoothNormals(m, p.factor));
  normalOp('mesh.set_normals_from_faces', 'Set Normals from Faces', '면에서 노멀 설정', [bool('keep_sharp', 'Keep Sharp Edges', '샤프 엣지 유지')], (m, p) => form.normalsFromFaces(m, p.keep_sharp));
  normalOp('mesh.point_normals', 'Point Normals to Target', '노멀을 목표로 향하기', [choice('mode', 'Mode', '방식', 'COORDINATES', ['COORDINATES', 'MOUSE']), bool('invert', 'Invert', '반전'), bool('align', 'Align', '나란히'), vec('target_location', 'Target', '목표 위치'), bool('spherize', 'Spherize', '구처럼'), { ...num('spherize_strength', 'Spherize Strength', '구처럼 강도', 0.1, 0, 1, 0.05), when: (v) => v.spherize }], (m, p, ctx, obj) => form.pointNormals(m, pointIntoObject(ctx.doc, obj, p.target_location), p), { key: 'Alt+L' });
  normalOp('mesh.normals_tools', 'Normals Vector Tools', '노멀 벡터 도구', [choice('mode', 'Mode', '방식', 'COPY', ['COPY', 'PASTE', 'ADD', 'MULTIPLY', 'RESET']), bool('absolute', 'Absolute Coordinates', '절대 좌표')], (m, p, ctx) => {
    if (p.mode === 'COPY') {
      const n = form.oneNormal(m, p.absolute);
      if (!n) return problem(ctx, 'Can only copy one normal: all selected corners must share it', '선택한 모서리의 노멀이 모두 같아야 복사할 수 있습니다');
      ctx.doc.normalVector = n;
      return true;
    }
    return form.useNormal(m, p.mode, ctx.doc.normalVector ?? [0, 0, 1], p.absolute);
  });
  normalOp('mesh.customdata_custom_splitnormals_add', 'Add Custom Normals', '사용자 노멀 추가', [], (m) => { if (m.cornerNormals) return false; setCustomNormalsFromShading(m); return true; }, { poll: (ctx) => activeObject(ctx.doc)?.type === 'MESH' });
  normalOp('mesh.customdata_custom_splitnormals_clear', 'Clear Custom Normals Data', '사용자 노멀 데이터 지우기', [], (m) => { if (!m.cornerNormals) return false; delete m.cornerNormals; return true; }, { poll: (ctx) => activeObject(ctx.doc)?.type === 'MESH' });
  normalOp('mesh.mod_weighted_strength', 'Face Normals Strength', '면 노멀 강도', [bool('set', 'Set Value', '값 지정'), choice('face_strength', 'Face Strength', '면 강도', 'MEDIUM', ['WEAK', 'MEDIUM', 'STRONG'])], (m, p) => {
    const value = STRENGTHS[p.face_strength];
    if (p.set) { const faces = selectedFaces(m); if (!faces.length) return false; const list = m.faces.map((_, f) => m.faceStrength?.[f] ?? 0); for (const f of faces) list[f] = value; m.faceStrength = list; return true; }
    m.selMode = 'face';
    setFaceSelection(m, m.faces.flatMap((_, f) => ((m.faceStrength?.[f] ?? 0) === value ? [f] : [])));
    return true;
  });

  // ─────────────── values stored in the mesh
  op('mesh.attribute_set', 'Set Attribute', '속성 값 지정', [num('value_float', 'Value', '값', 0, undefined, undefined, 0.1), { name: 'value_float_vector_2d', en: '2D Vector', ko: '2차원 벡터', type: 'vec2', def: [0, 0] }, vec('value_float_vector_3d', '3D Vector', '3차원 벡터'), int('value_int', 'Integer', '정수', 0), { name: 'value_int_vector_2d', en: '2D Integers', ko: '2차원 정수', type: 'vec2', step: 1, def: [0, 0] }, { name: 'value_color', en: 'Color', ko: '컬러', type: 'color', def: [1, 1, 1, 1] }, bool('value_bool', 'Boolean', '참/거짓')], (m, p, ctx, obj) => {
    const a = activeValue(obj);
    if (!a || !VALUE_PROPS[a.type]) return problem(ctx, 'There is no active attribute whose values can be set', '값을 지정할 수 있는 활성 속성이 없습니다');
    return form.fillValue(m, getValue(obj, a.name), p[VALUE_PROPS[a.type]], (values) => { if (m.colors && !m.attributes?.[a.name]) m.colors = values.map((c) => (c[3] === 1 ? c.slice(0, 3) : c)); else m.attributes[a.name] = { ...m.attributes[a.name], values }; });
  }, { icon: 'attribute', plain: true, shownOnly: (ctx) => VALUE_PROPS[activeValue(activeObject(ctx.doc))?.type] });
  const colorsTurn = (how) => (m, p, ctx, obj) => {
    const faces = selectedFaces(m);
    if (!faces.length) return false;
    // Colours that turn within a face have to belong to its corners.
    let a = m.activeColor ? m.attributes?.[m.activeColor] : null;
    if (a?.domain !== 'CORNER') return problem(ctx, 'The active color attribute is not stored on face corners', '활성 컬러 속성이 면 모서리에 저장되어 있지 않습니다');
    let at = 0;
    const rows = m.faces.map((face) => face.map(() => a.values[at++]));
    form.turnCorners(faces, [rows], how ?? (p.use_ccw ? 'CCW' : 'CW'));
    a = { ...a, values: rows.flat() };
    m.attributes[m.activeColor] = a;
    return true;
  };
  op('mesh.colors_rotate', 'Rotate Colors', '컬러 돌리기', [bool('use_ccw', 'Counter Clockwise', '반시계 방향')], colorsTurn(null), { icon: 'material', plain: true });
  op('mesh.colors_reverse', 'Reverse Colors', '컬러 순서 뒤집기', [], colorsTurn('REVERSE'), { icon: 'material', plain: true });
  const uvsTurn = (how) => (m, p) => { const faces = selectedFaces(m); if (!m.uvs || !faces.length) return false; form.turnCorners(faces, [m.uvs], how ?? (p.use_ccw ? 'CCW' : 'CW')); return true; };
  op('mesh.uvs_rotate', 'Rotate UVs', 'UV 돌리기', [bool('use_ccw', 'Counter Clockwise', '반시계 방향')], uvsTurn(null), { icon: 'ed-uv', plain: true });
  op('mesh.uvs_reverse', 'Reverse UVs', 'UV 순서 뒤집기', [], uvsTurn('REVERSE'), { icon: 'ed-uv', plain: true });
  const meshActive = (ctx) => activeObject(ctx.doc)?.type === 'MESH';
  op('mesh.uv_texture_add', 'Add UV Map', 'UV 맵 추가', [hidden('name', '', 'string')], (m, p, ctx) => Boolean(addUVMap(m, p.name)) || problem(ctx, 'A mesh can hold 8 UV maps', 'UV 맵은 8개까지 만들 수 있습니다'), { icon: 'add', plain: true, poll: meshActive });
  op('mesh.uv_texture_remove', 'Remove UV Map', 'UV 맵 지우기', [], (m) => removeUVMap(m, activeUVName(m)), { icon: 'delete', plain: true, poll: (ctx) => meshActive(ctx) && Boolean(activeObject(ctx.doc).data.uvs) });
  op('mesh.customdata_mask_clear', 'Clear Sculpt Mask Data', '스컬프트 마스크 지우기', [], (m) => { if (!m.mask) return false; delete m.mask; return true; }, { icon: 'delete', plain: true, poll: meshActive });
  op('mesh.customdata_skin_add', 'Add Skin Data', '스킨 데이터 추가', [], (m) => { if (m.skin && Object.keys(m.skin).length) return false; m.skin = Object.fromEntries(m.verts.map((_, v) => [v, 0.25])); if (m.verts.length) m.skinRoot ??= { 0: true }; return true; }, { icon: 'mod-skin', plain: true, poll: meshActive });
  op('mesh.customdata_skin_clear', 'Clear Skin Data', '스킨 데이터 지우기', [], (m) => { if (!m.skin && !m.skinRoot && !m.skinLoose) return false; delete m.skin; delete m.skinRoot; delete m.skinLoose; return true; }, { icon: 'delete', plain: true, poll: meshActive });

  // ─────────────── shape keys
  const keyless = (ctx) => problem(ctx, 'This mesh has no shape keys', '이 메시에는 셰이프 키가 없습니다');
  op('mesh.blend_from_shape', 'Blend from Shape', '셰이프에서 섞기', [{ name: 'shape', en: 'Shape', ko: '셰이프', type: 'string', def: '' }, num('blend', 'Blend', '섞기', 1, -1000, 1000, 0.05), bool('add', 'Add', '더하기', true)], (m, p, ctx) => {
    if (!m.shapeKeys?.length) return keyless(ctx);
    const key = m.shapeKeys.find((k) => k.name === p.shape) ?? (p.shape ? null : m.shapeKeys[0]);
    const sel = selVSet(m);
    if (!key || !sel.size) return false;
    const from = (key.relative && m.shapeKeys.find((k) => k.name === key.relative)?.verts) || m.verts.map((v) => [...v]);
    for (const v of sel) m.verts[v] = p.add ? v3.add(m.verts[v], v3.mul(v3.sub(key.verts[v], from[v]), p.blend)) : v3.lerp(m.verts[v], key.verts[v], p.blend);
    return true;
  }, { icon: 'shapekey', plain: true });
  op('mesh.shape_propagate_to_all', 'Propagate to Shapes', '모든 셰이프에 적용', [], (m, p, ctx) => { if (!m.shapeKeys?.length) return keyless(ctx); const sel = selVSet(m); if (!sel.size) return false; for (const key of m.shapeKeys) for (const v of sel) key.verts[v] = [...m.verts[v]]; return true; }, { icon: 'shapekey', plain: true });

  // ─────────────── cutting
  op('mesh.intersect', 'Intersect (Knife)', '교차 (나이프)', [choice('mode', 'Source', '대상', 'SELECT_UNSELECT', ['SELECT', 'SELECT_UNSELECT']), choice('separate_mode', 'Separate Mode', '분리 방식', 'CUT', ['ALL', 'CUT', 'NONE']), num('threshold', 'Merge Threshold', '병합 거리', 0, 0, 0.01, 0.0001), choice('solver', 'Solver', '방식', 'EXACT', ['FAST', 'EXACT'])], (m, p, ctx) => (selectedFaces(m).length && cut.intersectFaces(m, { self: p.mode === 'SELECT', separate: p.separate_mode, threshold: p.threshold, overlap: p.solver === 'EXACT' })) || problem(ctx, 'No intersections found', '교차하는 곳이 없습니다'), { icon: 'tool-knife' });
  op('mesh.knife_project', 'Knife Project', '나이프 투영', [bool('cut_through', 'Cut Through', '관통'), hidden('view', null)], (m, p, ctx, obj) => {
    const view = viewInObject(ctx, obj, p.view);
    const chains = [...(ctx.doc.beforeEdit ?? ctx.doc.selected)].filter((id) => id !== obj.id).flatMap((id) => {
      const other = getObject(ctx.doc, id);
      const mesh = other && GEOMETRY_TYPES.has(other.type) ? evaluatedMesh(ctx.doc, other) : null;
      if (!mesh) return [];
      const at = new Matrix4().copy(worldMatrix(ctx.doc, obj)).invert().multiply(worldMatrix(ctx.doc, other));
      return cut.outlinesOf(mesh).map((c) => ({ ...c, points: c.points.map((q) => new Vector3(...q).applyMatrix4(at).toArray()) }));
    });
    if (!chains.length) return problem(ctx, 'No other selected object has wire or boundary edges to project', '함께 선택한 오브젝트에 투영할 선이나 경계 엣지가 없습니다');
    return cut.projectOutlines(m, chains, view, { through: p.cut_through }) || problem(ctx, 'The outline does not meet the mesh', '윤곽이 메시와 만나지 않습니다');
  }, { icon: 'tool-knife' });
  op('mesh.knife_tool', 'Knife', '나이프', [bool('use_occlude_geometry', 'Occlude Geometry', '가려진 면 제외', true), bool('only_selected', 'Only Selected', '선택한 면만'), { ...bool('xray', 'X-Ray', '엑스레이', true), hidden: true }, { ...choice('visible_measurements', 'Measurements', '측정 표시', 'NONE', ['NONE', 'BOTH', 'DISTANCE', 'ANGLE']), hidden: true }, { ...choice('angle_snapping', 'Angle Snapping', '각도 스냅', 'NONE', ['NONE', 'SCREEN', 'RELATIVE']), hidden: true }, { ...deg('angle_snapping_increment', 'Angle Snap Increment', '각도 스냅 간격', 30, 0, 180), hidden: true }, hidden('wait_for_input', true, 'bool'), hidden('path', []), hidden('view', null)], (m, p, ctx, obj) => {
    // One line, or several.
    const lines = Array.isArray(p.path?.[0]?.[0]) ? p.path : [p.path ?? []];
    const chains = lines.filter((l) => l.length > 1).map((l) => ({ points: l.map((q) => pointIntoObject(ctx.doc, obj, q)), closed: false }));
    if (!chains.length) return false;
    const r = cut.cutInView(m, chains, viewInObject(ctx, obj, p.view), { through: !p.use_occlude_geometry, faces: p.only_selected ? new Set(selectedFaces(m)) : null });
    if (!r) return false;
    if (m.selMode === 'face') m.selMode = 'edge';
    form.selectKeys(m, [...r.keys]);
    return true;
  }, { icon: 'tool-knife' });

  // ─────────────── tearing
  const PROPORTIONAL = [{ ...bool('use_proportional_edit', 'Proportional Editing', '비례 편집'), hidden: true }, { ...choice('proportional_edit_falloff', 'Proportional Falloff', '비례 감쇠', 'SMOOTH', ['SMOOTH', 'SPHERE', 'ROOT', 'INVERSE_SQUARE', 'SHARP', 'LINEAR', 'CONSTANT', 'RANDOM']), hidden: true }, hidden('proportional_size', 1, 'number'), hidden('use_proportional_connected', false, 'bool'), hidden('use_proportional_projected', false, 'bool'), hidden('release_confirm', false, 'bool'), hidden('use_accurate', false, 'bool'), hidden('mirror', false, 'bool')];
  const follow = (m, p, ctx, obj) => {
    if (!p.value?.some((x) => x)) return;
    const d = intoObject(ctx.doc, obj, p.value);
    const others = p.use_proportional_edit ? proportionalWeights(m, { size: p.proportional_size, falloff: p.proportional_edit_falloff, connected: p.use_proportional_connected }) : [];
    edit.moveSelected(m, d);
    for (const [v, w] of others) m.verts[v] = v3.add(m.verts[v], v3.mul(d, w));
  };
  // Where the tear goes: a point in the world, or the way of the move that follows.
  const toward = (m, p, ctx, obj) => {
    if (p.location) { const q = pointIntoObject(ctx.doc, obj, p.location); return (v) => v3.sub(q, m.verts[v]); }
    const d = p.value?.some((x) => x) ? intoObject(ctx.doc, obj, p.value) : [1, 0, 0];
    return () => d;
  };
  op('mesh.rip_edge', 'Extend Vertices', '꼭짓점 늘이기', [...PROPORTIONAL, hidden('location', null)], (m, p, ctx, obj) => edit.extendVerts(m, toward(m, p, ctx, obj)).length, { icon: 'mesh-split' });
  steps('mesh.rip_edge_move', 'Extend Vertices and Move', '꼭짓점 늘여 이동', [MOVE, ...PROPORTIONAL, hidden('location', null)], ['MESH_OT_rip_edge', 'TRANSFORM_OT_translate'], (m, p, ctx, obj) => { if (!edit.extendVerts(m, toward(m, p, ctx, obj)).length) return false; follow(m, p, ctx, obj); return true; }, { icon: 'mesh-split', key: 'Alt+D' });
  steps('mesh.rip_move', 'Rip and Move', '찢어 이동', [MOVE, bool('use_fill', 'Fill Region', '틈 메우기'), ...PROPORTIONAL, hidden('location', null)], ['MESH_OT_rip', 'TRANSFORM_OT_translate'], (m, p, ctx, obj) => { if (!form.ripToward(m, ripSelection, { toward: toward(m, p, ctx, obj), fill: p.use_fill })) return false; follow(m, p, ctx, obj); return true; }, { icon: 'mesh-split' });

  // ─────────────── extruding into what is there
  steps('mesh.extrude_manifold', 'Extrude Manifold', '다양체 돌출', [bool('use_normal_flip', 'Flip Normals', '노멀 뒤집기'), bool('use_dissolve_ortho_edges', 'Dissolve Orthogonal Edges', '직각 엣지 용해', true), MOVE], ['MESH_OT_extrude_region', 'TRANSFORM_OT_translate'], (m, p, ctx, obj) => {
    if (!selectedFaces(m).length) return false;
    edit.extrudeSelection(m, { flip: p.use_normal_flip, dissolveOrtho: p.use_dissolve_ortho_edges });
    shift(m, p, ctx, obj);
    form.joinInto(m);
    return true;
  }, { icon: 'tool-extrude' });
  op('mesh.dupli_extrude_cursor', 'Extrude to Cursor or Add', '커서로 돌출 또는 추가', [bool('rotate_source', 'Rotate Source', '원본 돌리기', true), hidden('location', null), hidden('view', null)], (m, p, ctx, obj) => {
    const to = pointIntoObject(ctx.doc, obj, p.location ?? ctx.doc.cursor);
    return form.extrudeTo(m, to, { turn: p.rotate_source, dir: viewInObject(ctx, obj, p.view).dir });
  }, { icon: 'tool-extrude' });

  // ─────────────── adding
  register({
    id: 'mesh.primitive_cube_add_gizmo', en: 'Add Cube in a Box', ko: '상자 크기로 큐브 추가', icon: 'prim-cube', category: 'add', poll: (ctx) => ctx.doc.mode === 'OBJECT' || inEdit(ctx),
    props: [bool('calc_uvs', 'Generate UVs', 'UV 만들기', true), hidden('enter_editmode', false, 'bool'), { ...choice('align', 'Align', '정렬', 'WORLD', ['WORLD', 'VIEW', 'CURSOR']), hidden: true }, vec('location', 'Location', '위치'), { ...vec('rotation', 'Rotation', '회전'), radians: true, step: 5 }, vec('scale', 'Scale', '크기'), hidden('matrix', null)],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const flat = p.matrix?.flat?.(2);
      const size = p.scale.map((x) => x || 1);
      // Scripts hand a matrix over row by row.
      const at = flat?.some((x) => x) ? new Matrix4().set(...flat) : new Matrix4().compose(new Vector3(...p.location), new Quaternion().setFromRotationMatrix(new Matrix4().makeRotationFromEuler(new Euler(...p.rotation.map((a) => a * RAD), 'ZYX'))), new Vector3(...size));
      const mesh = cubeMesh(2);
      if (!p.calc_uvs) mesh.uvs = null;
      if (doc.mode === 'EDIT') {
        const obj = activeObject(doc);
        const own = new Matrix4().copy(worldMatrix(doc, obj)).invert().multiply(at);
        form.joinMesh(obj.data, { ...mesh, verts: mesh.verts.map((v) => new Vector3(...v).applyMatrix4(own).toArray()) });
        return;
      }
      const [location, turn, scale] = [new Vector3(), new Quaternion(), new Vector3()];
      at.decompose(location, turn, scale);
      const obj = addObject(doc, { type: 'MESH', name: 'Cube', data: mesh, location: location.toArray(), rotation: rotationFromQuat(turn) });
      obj.scale = scale.toArray();
      selectOnly(doc, obj);
      if (p.enter_editmode) { doc.mode = 'EDIT'; obj.data.selV = mesh.verts.map((_, i) => i); obj.data.selF = mesh.faces.map((_, i) => i); }
    },
  });

  // ─────────────── polygon by polygon
  const SPOT = [hidden('vert', -1, 'int'), hidden('a', -1, 'int'), hidden('b', -1, 'int'), hidden('face', -1, 'int'), hidden('location', null)];
  const spot = (m, p, ctx, obj) => ({ vert: p.vert, edge: p.a >= 0 && p.b >= 0 ? edgeKey(p.a, p.b) : null, face: p.face, at: p.location ? pointIntoObject(ctx.doc, obj, p.location) : null });
  const builder = (id, en, ko, props, fn, icon = 'tool-polybuild') => op(`mesh.polybuild_${id}`, en, ko, [...props, ...SPOT], (m, p, ctx, obj) => fn(m, spot(m, p, ctx, obj), p, ctx, obj), { icon });
  const builderMove = (id, en, ko, props, names, fn) => steps(`mesh.polybuild_${id}`, en, ko, [...props, MOVE, ...PROPORTIONAL, ...SPOT], [...names, 'TRANSFORM_OT_translate'], (m, p, ctx, obj) => { const r = fn(m, spot(m, p, ctx, obj), p); if (!r) return false; follow(m, p, ctx, obj); return r; }, { icon: 'tool-polybuild' });
  const QUADS = bool('create_quads', 'Create Quads', '사각형 만들기', true);
  builder('transform_at_cursor', 'Poly Build Transform at Cursor', '폴리 빌드: 커서에서 이동', PROPORTIONAL, (m, s) => build.take(m, s));
  builderMove('transform_at_cursor_move', 'Transform at Cursor Move', '폴리 빌드: 커서에서 끌기', [], ['MESH_OT_polybuild_transform_at_cursor'], (m, s) => build.take(m, s));
  builder('face_at_cursor', 'Poly Build Face at Cursor', '폴리 빌드: 커서에 면 만들기', [QUADS, ...PROPORTIONAL], (m, s, p) => build.faceAt(m, s, p.create_quads));
  builderMove('face_at_cursor_move', 'Face at Cursor Move', '폴리 빌드: 커서에 면 만들고 끌기', [QUADS], ['MESH_OT_polybuild_face_at_cursor'], (m, s, p) => build.faceAt(m, s, p.create_quads));
  builder('split_at_cursor', 'Poly Build Split at Cursor', '폴리 빌드: 커서에서 나누기', PROPORTIONAL, (m, s) => build.splitAt(m, s));
  builderMove('split_at_cursor_move', 'Split at Cursor Move', '폴리 빌드: 커서에서 나누고 끌기', [], ['MESH_OT_polybuild_split_at_cursor'], (m, s) => build.splitAt(m, s));
  builderMove('extrude_at_cursor_move', 'Extrude at Cursor Move', '폴리 빌드: 커서에서 돌출', [], ['MESH_OT_polybuild_transform_at_cursor', 'MESH_OT_extrude_edges_indiv'], (m, s) => (build.take(m, s) ? edit.extrudeEdges(m) : false));
  builder('dissolve_at_cursor', 'Poly Build Dissolve at Cursor', '폴리 빌드: 커서에서 용해', [], (m, s) => build.dissolveAt(m, s), 'mesh-dissolve');
  builder('delete_at_cursor', 'Poly Build Delete at Cursor', '폴리 빌드: 커서에서 지우기', PROPORTIONAL, (m, s) => build.deleteAt(m, s), 'delete');
}
