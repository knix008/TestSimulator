// The operators that change a mesh in Edit Mode. What they do is in meshedit.js and its neighbours; here are their ids, settings and the way a
// scene reaches them: transforms into object space, named attributes in tow, and what is selected afterwards.
import { Matrix4, Vector3 } from 'three';
import { activeObject, worldMatrix } from './doc.js';
import { faceNormal, selVSet, selectedFaces, v3 } from './mesh.js';
import * as edit from './meshedit.js';
import * as fill from './meshfill.js';
import { withAttributes } from './meshkit.js';
import { shrinkFatten } from './meshops.js';
import { subdivideEdges } from './meshsubdiv.js';
import { activeGroup } from './vgroups.js';

const RAD = Math.PI / 180;

/** A way in world space as object space has it. */
export function intoObject(doc, obj, d) {
  return new Vector3(...d).applyMatrix4(new Matrix4().copy(worldMatrix(doc, obj)).setPosition(0, 0, 0).invert()).toArray();
}
export const pointIntoObject = (doc, obj, p) => new Vector3(...p).applyMatrix4(new Matrix4().copy(worldMatrix(doc, obj)).invert()).toArray();

export function registerMeshEditOps(register, T) {
  const { int, bool, choice, vec, num, deg, flags, hidden } = T;
  const inEdit = (ctx) => ctx.doc.mode === 'EDIT' && activeObject(ctx.doc)?.type === 'MESH';
  const op = (id, en, ko, props, fn, extra = {}) => register({
    id, en, ko, props, poll: inEdit, category: 'mesh', ...extra,
    exec: (ctx, p) => {
      const obj = activeObject(ctx.doc);
      const r = withAttributes(obj.data, () => fn(obj.data, p, ctx, obj));
      return r === false || r === 'CANCELLED' || r === 0 ? 'CANCELLED' : undefined;
    },
  });
  const FLIP = bool('use_normal_flip', 'Flip Normals', '노멀 뒤집기');
  const ORTHO = bool('use_dissolve_ortho_edges', 'Dissolve Orthogonal Edges', '직각 엣지 용해');
  const MIRROR = hidden('mirror', false, 'bool');
  const MOVE = vec('value', 'Move', '이동');
  const SHRINK = num('value', 'Offset', '거리', 0, undefined, undefined, 0.01);
  const FACE_SPLIT = bool('use_face_split', 'Face Split', '면 나누기');
  /** An operator of two steps: the first one's settings, and the second one's, may also come as the scripts give them, in a dictionary each. */
  const steps = (id, en, ko, props, names, fn, extra) => op(id, en, ko, [...props, ...names.map((n) => hidden(n, null))], (m, p, ctx, obj) => fn(m, names.reduce((all, n) => ({ ...all, ...(p[n] ?? {}) }), { ...p }), ctx, obj), extra);
  const translate = (m, p, ctx, obj) => { if (p.value?.some((x) => x)) edit.moveSelected(m, intoObject(ctx.doc, obj, p.value)); };

  // ─────────────── extrude
  op('mesh.extrude_context', 'Extrude Context', '선택에 맞게 돌출', [FLIP, ORTHO, MIRROR], (m, p) => edit.extrudeSelection(m, { flip: p.use_normal_flip, dissolveOrtho: p.use_dissolve_ortho_edges }).length, { icon: 'tool-extrude' });
  steps('mesh.extrude_region', 'Extrude Region', '영역 돌출', [num('offset', 'Offset', '거리', 1), FLIP, ORTHO, MIRROR], ['MESH_OT_extrude_region', 'TRANSFORM_OT_translate'], (m, p, ctx, obj) => {
    if (!selVSet(m).size) return false;
    const n = v3.norm(selectedFaces(m).reduce((s, f) => v3.add(s, faceNormal(m, m.faces[f])), [0, 0, 0]));
    edit.extrudeSelection(m, { flip: p.use_normal_flip, dissolveOrtho: p.use_dissolve_ortho_edges });
    if (p.value) translate(m, p, ctx, obj); else if (p.offset) edit.moveSelected(m, v3.mul(v3.len(n) ? n : [0, 0, 1], p.offset));
    return true;
  }, { key: 'E', icon: 'tool-extrude' });
  op('mesh.extrude_edges_indiv', 'Extrude Only Edges', '엣지만 돌출', [FLIP, MIRROR], (m, p) => edit.extrudeEdges(m, { flip: p.use_normal_flip }), { icon: 'tool-extrude' });
  op('mesh.extrude_verts_indiv', 'Extrude Only Vertices', '꼭짓점만 돌출', [MIRROR], (m) => edit.extrudeVerts(m), { icon: 'tool-extrude' });
  op('mesh.extrude_faces_indiv', 'Extrude Individual Faces', '면마다 돌출', [MIRROR], (m) => edit.extrudeFacesAlone(m), { icon: 'tool-extrude' });
  steps('mesh.extrude_edges_move', 'Extrude Edges', '엣지 돌출', [FLIP, MOVE], ['MESH_OT_extrude_edges_indiv', 'TRANSFORM_OT_translate'], (m, p, ctx, obj) => { if (!edit.extrudeEdges(m, { flip: p.use_normal_flip })) return false; translate(m, p, ctx, obj); return true; }, { icon: 'tool-extrude' });
  steps('mesh.extrude_vertices_move', 'Extrude Vertices', '꼭짓점 돌출', [MOVE], ['MESH_OT_extrude_verts_indiv', 'TRANSFORM_OT_translate'], (m, p, ctx, obj) => { if (!edit.extrudeVerts(m)) return false; translate(m, p, ctx, obj); return true; }, { icon: 'tool-extrude' });
  steps('mesh.extrude_faces_move', 'Extrude Individual Faces', '면마다 돌출 후 이동', [SHRINK], ['MESH_OT_extrude_faces_indiv', 'TRANSFORM_OT_shrink_fatten'], (m, p) => { if (!edit.extrudeFacesAlone(m)) return false; if (p.value) shrinkFatten(m, p.value); return true; }, { icon: 'tool-extrude' });
  steps('mesh.extrude_region_shrink_fatten', 'Extrude Faces Along Normals', '노멀 방향으로 면 돌출', [FLIP, SHRINK], ['MESH_OT_extrude_region', 'TRANSFORM_OT_shrink_fatten'], (m, p) => { if (!selVSet(m).size) return false; edit.extrudeSelection(m, { flip: p.use_normal_flip }); if (p.value) shrinkFatten(m, p.value); return true; }, { icon: 'tool-extrude' });
  op('mesh.extrude_repeat', 'Extrude Repeat', '반복 돌출', [int('steps', 'Steps', '단계', 10, 0, 1000000), vec('offset', 'Offset', '거리'), num('scale_offset', 'Scale Offset', '거리 배율', 1, 0, undefined, 0.1)], (m, p, ctx, obj) => edit.extrudeRepeat(m, p.steps, intoObject(ctx.doc, obj, p.offset), p.scale_offset), { icon: 'tool-extrude' });
  op('mesh.screw', 'Screw', '나사', [int('steps', 'Steps', '단계', 9, 1, 100000), int('turns', 'Turns', '회전 수', 1, 1, 100000), vec('center', 'Center', '중심'), vec('axis', 'Axis', '축', [0, 0, 0])], (m, p, ctx, obj) => {
    const axis = v3.len(p.axis) ? p.axis : [0, 0, 1];
    return edit.screw(m, { steps: p.steps, turns: p.turns, center: pointIntoObject(ctx.doc, obj, p.center), axis: intoObject(ctx.doc, obj, axis), up: worldMatrix(ctx.doc, obj).elements.slice(8, 11) });
  }, { icon: 'tool-spin' });

  op('mesh.subdivide', 'Subdivide', '세분화', [
    int('number_cuts', 'Number of Cuts', '컷 수', 1, 1, 100), num('smoothness', 'Smoothness', '부드럽게', 0, 0, 1000, 0.05), bool('ngon', 'Create N-Gons', 'N각형 만들기', true),
    choice('quadcorner', 'Quad Corner Type', '사각형 모서리 처리', 'STRAIGHT_CUT', ['INNERVERT', 'PATH', 'STRAIGHT_CUT', 'FAN']),
    num('fractal', 'Fractal', '프랙털', 0, 0, 1000000, 0.05), num('fractal_along_normal', 'Along Normal', '노멀 방향으로', 0, 0, 1, 0.05), int('seed', 'Random Seed', '난수 시드', 0, 0, 2147483647),
    // How many times to halve, as it was counted before.
    hidden('cuts', null),
  ], (m, p) => subdivideEdges(m, p.cuts ? 2 ** p.cuts - 1 : p.number_cuts, { smooth: p.smoothness, fractal: p.fractal, alongNormal: p.fractal_along_normal, seed: p.seed, ngon: p.ngon, corner: p.quadcorner }), { icon: 'subdivide' });

  // ─────────────── taking apart
  op('mesh.split', 'Split', '잘라 떼기', [], (m) => edit.splitSelection(m), { key: 'Y', icon: 'mesh-split' });
  op('mesh.edge_split', 'Edge Split', '엣지 나누기', [choice('type', 'Type', '종류', 'EDGE', ['EDGE', 'VERT'])], (m, p) => edit.edgeSplitSelected(m, p.type), { icon: 'mesh-split' });
  op('mesh.delete_loose', 'Delete Loose', '외톨이 지우기', [bool('use_verts', 'Vertices', '꼭짓점', true), bool('use_edges', 'Edges', '엣지', true), bool('use_faces', 'Faces', '면')], (m, p) => { edit.deleteLoose(m, { verts: p.use_verts, edges: p.use_edges, faces: p.use_faces }); }, { icon: 'delete' });
  op('mesh.delete_edgeloop', 'Delete Edge Loop', '엣지 루프 지우기', [{ ...FACE_SPLIT, def: true }], (m, p) => edit.dissolveEdgesOf(m, { faceSplit: p.use_face_split, selectNear: true }), { icon: 'delete' });

  // ─────────────── dissolving
  op('mesh.dissolve_mode', 'Dissolve Selection', '선택 용해', [{ ...bool('use_verts', 'Dissolve Vertices', '꼭짓점 용해'), def: null }, deg('angle_threshold', 'Angle Threshold', '각도 한계', 180, 0, 180), FACE_SPLIT, bool('use_boundary_tear', 'Tear Boundary', '경계 찢기')], (m, p) => {
    if (m.selMode === 'edge') return edit.dissolveEdgesOf(m, { useVerts: p.use_verts ?? true, faceSplit: p.use_face_split, angle: (p.angle_threshold * Math.PI) / 180 });
    if (m.selMode === 'face') return edit.dissolveFacesOf(m, { useVerts: p.use_verts ?? false });
    return edit.dissolveVertices(m, { faceSplit: p.use_face_split, tear: p.use_boundary_tear });
  }, { key: 'Ctrl+X', icon: 'mesh-dissolve' });
  const BY_ANGLE = deg('angle_threshold', 'Angle Threshold', '각도 한계', 180, 0, 180);
  op('mesh.dissolve_verts', 'Dissolve Vertices', '꼭짓점 용해', [FACE_SPLIT, bool('use_boundary_tear', 'Tear Boundary', '경계 찢기')], (m, p) => edit.dissolveVertices(m, { faceSplit: p.use_face_split, tear: p.use_boundary_tear }), { icon: 'mesh-dissolve' });
  op('mesh.dissolve_edges', 'Dissolve Edges', '엣지 용해', [bool('use_verts', 'Dissolve Vertices', '꼭짓점 용해', true), BY_ANGLE, FACE_SPLIT], (m, p) => edit.dissolveEdgesOf(m, { useVerts: p.use_verts, faceSplit: p.use_face_split, angle: p.angle_threshold * RAD }), { icon: 'mesh-dissolve' });
  op('mesh.dissolve_faces', 'Dissolve Faces', '면 용해', [bool('use_verts', 'Dissolve Vertices', '꼭짓점 용해')], (m, p) => edit.dissolveFacesOf(m, { useVerts: p.use_verts }), { icon: 'mesh-dissolve' });
  op('mesh.dissolve_degenerate', 'Degenerate Dissolve', '찌그러진 것 용해', [num('threshold', 'Merge Distance', '병합 거리', 0.0001, 1e-6, 50, 0.001)], (m, p) => { edit.dissolveDegenerate(m, p.threshold); }, { icon: 'mesh-dissolve' });

  // ─────────────── edges
  op('mesh.edge_collapse', 'Collapse Edges & Faces', '엣지와 면 접기', [], (m) => edit.collapseEdges(m), { icon: 'merge' });
  op('mesh.edge_rotate', 'Rotate Selected Edge', '엣지 돌리기', [bool('use_ccw', 'Counter Clockwise', '반시계 방향')], (m, p) => edit.rotateEdges(m, p.use_ccw), { icon: 'tool-rotate' });
  op('mesh.vert_connect', 'Vertex Connect', '꼭짓점 연결', [], (m) => edit.connectSelected(m), { icon: 'mesh-connect' });
  op('mesh.vert_connect_path', 'Connect Vertex Path', '꼭짓점 경로 연결', [], (m) => edit.connectPath(m), { key: 'J', icon: 'mesh-connect' });

  // ─────────────── triangles, quads and polygons
  const JOIN = [deg('face_threshold', 'Max Face Angle', '최대 면 각도', 40, 0, 180), deg('shape_threshold', 'Max Shape Angle', '최대 모양 각도', 40, 0, 180), num('topology_influence', 'Topology Influence', '토폴로지 영향', 0, 0, 2, 0.05), bool('uvs', 'Compare UVs', 'UV 비교'), bool('vcols', 'Compare Color Attributes', '컬러 속성 비교'), bool('seam', 'Compare Seam', '심 비교'), bool('sharp', 'Compare Sharp', '샤프 비교'), bool('materials', 'Compare Materials', '재질 비교'), bool('deselect_joined', 'Deselect Joined', '합친 것 선택 해제')];
  const joining = (p) => ({ faceLimit: p.face_threshold * RAD, shapeLimit: p.shape_threshold * RAD, influence: p.topology_influence, delimit: ['uvs', 'vcols', 'seam', 'sharp', 'materials'].filter((k) => p[k]), deselect: p.deselect_joined });
  op('mesh.quads_convert_to_tris', 'Triangulate Faces', '면을 삼각형으로', [choice('quad_method', 'Quad Method', '사각형 방식', 'BEAUTY', ['BEAUTY', 'FIXED', 'FIXED_ALTERNATE', 'SHORTEST_DIAGONAL', 'LONGEST_DIAGONAL']), choice('ngon_method', 'N-gon Method', '다각형 방식', 'BEAUTY', ['BEAUTY', 'CLIP'])], (m, p) => fill.toTrianglesOf(m, p.quad_method, p.ngon_method), { key: 'Ctrl+T', icon: 'mod-triangulate' });
  op('mesh.tris_convert_to_quads', 'Triangles to Quads', '삼각형을 사각형으로', JOIN, (m, p) => { fill.toQuads(m, joining(p)); }, { key: 'Alt+J', icon: 'mesh-grid' });
  op('mesh.beautify_fill', 'Beautify Faces', '면 다듬기', [deg('angle_limit', 'Max Angle', '최대 각도', 180, 0, 180)], (m, p) => fill.beautifySelected(m, p.angle_limit * RAD), { icon: 'mod-triangulate' });
  op('mesh.flip_quad_tessellation', 'Flip Quad Tessellation', '사각형 대각선 뒤집기', [], (m) => fill.flipQuads(m), { icon: 'mod-triangulate' });
  op('mesh.vert_connect_concave', 'Split Concave Faces', '오목한 면 나누기', [], (m) => { fill.splitConcave(m); }, { icon: 'mesh-connect' });
  op('mesh.vert_connect_nonplanar', 'Split Non-Planar Faces', '휘어진 면 나누기', [deg('angle_limit', 'Max Angle', '최대 각도', 5, 0, 180)], (m, p) => { fill.splitBent(m, p.angle_limit * RAD); }, { icon: 'mesh-connect' });
  op('mesh.face_make_planar', 'Make Planar Faces', '면 평평하게', [num('factor', 'Factor', '비율', 1, -10, 10, 0.05), int('repeat', 'Iterations', '반복', 1, 1, 10000)], (m, p) => fill.makePlanar(m, p.factor, p.repeat), { icon: 'mesh-grid' });
  op('mesh.face_split_by_edges', 'Weld Edges into Faces', '엣지를 면에 붙이기', [], (m) => fill.weldEdgesIntoFaces(m), { icon: 'merge' });

  // ─────────────── filling and thinning out
  op('mesh.fill_holes', 'Fill Holes', '구멍 메우기', [int('sides', 'Sides', '변 수', 4, 0, 1000)], (m, p) => fill.fillHoles(m, p.sides), { icon: 'mod-remesh' });
  op('mesh.fill_grid', 'Grid Fill', '격자 채우기', [{ ...int('span', 'Span', '폭', 1, 1, 1000), def: null }, { ...int('offset', 'Offset', '밀기', 0, -1000, 1000), def: 0 }, bool('use_interp_simple', 'Simple Blending', '단순 보간')], (m, p) => fill.fillGrid(m, { span: p.span, offset: p.offset, simple: p.use_interp_simple }), { icon: 'mesh-grid' });
  op('mesh.convex_hull', 'Convex Hull', '볼록 껍질', [bool('delete_unused', 'Delete Unused', '안 쓰는 것 지우기', true), bool('use_existing_faces', 'Use Existing Faces', '있는 면 쓰기', true), bool('make_holes', 'Make Holes', '구멍 내기'), bool('join_triangles', 'Join Triangles', '삼각형 합치기', true), ...JOIN], (m, p) => fill.hullOf(m, { unused: p.delete_unused, existing: p.use_existing_faces, holes: p.make_holes, join: p.join_triangles ? joining(p) : null }), { icon: 'prim-ico' });
  op('mesh.dissolve_limited', 'Limited Dissolve', '제한 용해', [deg('angle_limit', 'Max Angle', '최대 각도', 5, 0, 180), bool('use_dissolve_boundaries', 'All Boundaries', '모든 경계'), flags('delimit', 'Delimit', '경계', ['NORMAL'], ['NORMAL', 'MATERIAL', 'SEAM', 'SHARP', 'UV'])], (m, p) => { fill.dissolveLimited(m, { limit: p.angle_limit * RAD, boundaries: p.use_dissolve_boundaries, delimit: p.delimit }); }, { icon: 'mesh-dissolve' });
  op('mesh.unsubdivide', 'Un-Subdivide', '세분화 되돌리기', [int('iterations', 'Iterations', '반복', 2, 1, 1000)], (m, p) => fill.unsubdivide(m, p.iterations), { icon: 'mod-decimate' });
  op('mesh.decimate', 'Decimate Geometry', '형상 줄이기', [num('ratio', 'Ratio', '비율', 1, 0, 1, 0.01), bool('use_vertex_group', 'Vertex Group', '버텍스 그룹'), num('vertex_group_factor', 'Weight', '가중치', 1, 0, 1000, 0.1), bool('invert_vertex_group', 'Invert', '반전'), bool('use_symmetry', 'Symmetry', '대칭'), choice('symmetry_axis', 'Axis', '축', 'Y', ['X', 'Y', 'Z'])], (m, p) => {
    const group = p.use_vertex_group ? activeGroup(m) : null;
    return fill.decimateSelected(m, p.ratio, { weights: group ? m.verts.map((_, i) => (p.invert_vertex_group ? 1 - (group.w[i] ?? 0) : group.w[i] ?? 0)) : null, weightFactor: p.vertex_group_factor, symmetry: p.use_symmetry ? p.symmetry_axis : null });
  }, { icon: 'mod-decimate' });
}
