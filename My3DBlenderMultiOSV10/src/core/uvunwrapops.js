// Operators that lay a surface flat (unwrapping, projections, live unwrap) and that work on points of the map (pin, weld, align, stitch, even out).
import { Matrix4 } from 'three';
import { activeObject, getMaterial, worldMatrix } from './doc.js';
import { selectedFaces } from './mesh.js';
import { viewInObject } from './meshformops.js';
import { textureImage } from './textures.js';
import { cubeProject, roundProject, smartProject } from './uvproject.js';
import { selectedCorners } from './uvsel.js';
import { UV_ALIGN, alignCorners, stitchIslands, weldCorners } from './uvstitch.js';
import { smoothStretch } from './uvstretch.js';
import { unwrapUVs } from './uvunwrap.js';

const METHODS = ['ANGLE_BASED', 'CONFORMAL', 'MINIMUM_STRETCH'];
const MARGINS = ['SCALED', 'ADD', 'FRACTION'];

/** How much wider than high the picture on an object is: that of the UV editor, else of its first material that has one. */
export function imageAspect(ctx, obj) {
  const shown = ctx.uvImage?.()?.size;
  if (shown) return shown[0] / shown[1] || 1;
  for (const id of obj?.materials ?? []) {
    const node = id && getMaterial(ctx.doc, id)?.nodes?.nodes?.find((n) => n.type === 'TEX_IMAGE' && n.values?.image);
    const picture = node && (textureImage(node.values.image) ?? ctx.doc.images?.find((i) => i.id === node.values.image));
    if (picture?.width && picture?.height) return picture.width / picture.height;
  }
  return 1;
}

/** Unwraps the whole mesh again, as it last was, after its seams changed: what doc.liveUnwrap asks for. */
export function unwrapAfterSeams(ctx) {
  const obj = activeObject(ctx.doc);
  if (!ctx.doc.liveUnwrap || !obj?.data.uvs) return;
  const last = ctx.lastUnwrap?.settings;
  unwrapUVs(obj.data, { method: last?.method, fill: last?.fill_holes, iterations: last?.iterations, noFlip: last?.no_flip, marginMethod: last?.margin_method, margin: last?.margin, aspect: last?.correct_aspect === false ? 1 : imageAspect(ctx, obj), closed: last?.closed !== 'LEAVE_CLOSED' });
}

export function registerUVUnwrapOps(register, T) {
  const { num, int, bool, choice, deg, hidden } = T;
  const activeMesh = (ctx) => activeObject(ctx.doc)?.data;
  const isMesh = (ctx) => activeObject(ctx.doc)?.type === 'MESH';
  const tell = (ctx, en, ko) => { ctx.problem = { code: 'uv', en, ko }; };
  /** What is selected in Edit Mode, everything where nothing is or outside it. */
  const facesOf = (ctx, m) => { const chosen = ctx.doc.mode === 'EDIT' ? selectedFaces(m) : []; return chosen.length ? chosen : m.faces.map((_, f) => f); };
  const op = (id, en, ko, props, fn, extra = {}) => register({
    id: `uv.${id}`, en, ko, props, icon: 'ed-uv', category: 'uv', poll: isMesh, ...extra,
    exec: (ctx, p) => { const m = activeMesh(ctx); return m.faces.length && fn(m, p, ctx, activeObject(ctx.doc)) !== false ? undefined : 'CANCELLED'; },
  });
  const ASPECT = bool('correct_aspect', 'Correct Aspect', '비율 보정', true);
  const FIT = [ASPECT, bool('clip_to_bounds', 'Clip to Bounds', '범위 안으로 자르기'), bool('scale_to_bounds', 'Scale to Bounds', '범위에 맞춰 늘이기')];
  const margins = (name, def) => [choice('margin_method', 'Margin Method', '간격 방식', 'SCALED', MARGINS), num(name, 'Margin', '간격', def, 0, 1, 0.005)];
  const aspectOf = (ctx, obj, p) => (p.correct_aspect ? imageAspect(ctx, obj) : 1);

  // ─────────────── along the seams
  const weighted = (v) => v.method === 'MINIMUM_STRETCH';
  op('unwrap', 'Unwrap', '펼치기', [
    choice('method', 'Method', '방식', 'ANGLE_BASED', METHODS),
    { ...bool('no_flip', 'No Flip', '뒤집힘 막기'), when: weighted }, { ...int('iterations', 'Iterations', '반복', 10, 0, 10000), when: weighted },
    { ...bool('use_weights', 'Importance Weights', '중요도 가중치'), when: weighted }, { ...{ name: 'weight_group', en: 'Weight Group', ko: '가중치 그룹', type: 'string', def: 'uv_importance' }, when: (v) => weighted(v) && v.use_weights }, { ...num('weight_factor', 'Weight Factor', '가중치 배율', 1, -10000, 10000, 0.1), when: (v) => weighted(v) && v.use_weights },
    bool('fill_holes', 'Fill Holes', '구멍 메우기', true), ASPECT, bool('use_subsurf_data', 'Use Subdivision Surface', '서브디비전 서피스 사용'),
    choice('closed', 'Closed Parts', '닫힌 부분', 'CUT_OPEN', ['CUT_OPEN', 'LEAVE_CLOSED']), ...margins('margin', 0.001),
  ], (m, p, ctx, obj) => {
    const group = m.vgroups?.find((g) => g.name === p.weight_group);
    const surface = p.use_subsurf_data && obj.modifiers?.find((x) => x.type === 'SUBSURF' && x.enabled !== false && x.showViewport !== false);
    const settings = {
      method: p.method, fill: p.fill_holes, aspect: aspectOf(ctx, obj, p), marginMethod: p.margin_method, margin: p.margin, iterations: p.iterations, noFlip: p.no_flip,
      weights: p.use_weights && group ? { of: (v) => group.w[v] ?? 0, factor: p.weight_factor } : null, subdivision: surface ? Math.max(1, surface.levels ?? 1) : 0, closed: p.closed !== 'LEAVE_CLOSED',
    };
    const r = unwrapUVs(m, { ...settings, faces: facesOf(ctx, m) });
    ctx.lastUnwrap = { ...r, settings: p };
    if (r.failed) tell(ctx, `${r.failed} part(s) close up on themselves: mark a seam to open them`, `${r.failed}개 부분이 닫혀 있습니다. 씸을 표시해 여세요`);
    return true;
  }, { key: 'U' });

  // ─────────────── by projection
  op('smart_project', 'Smart UV Project', '스마트 UV 투영', [
    deg('angle_limit', 'Angle Limit', '각도 제한', 66, 0, 90, 1), ...margins('island_margin', 0), choice('rotate_method', 'Rotation Method', '돌리는 방식', 'AXIS_ALIGNED_Y', ['AXIS_ALIGNED', 'AXIS_ALIGNED_X', 'AXIS_ALIGNED_Y']),
    num('area_weight', 'Area Weight', '넓이 가중치', 0, 0, 1, 0.05), ASPECT, FIT[2], hidden('margin', null),
  ], (m, p, ctx, obj) => {
    m.uvs ??= m.faces.map((face) => face.map(() => [0, 0]));
    return smartProject(m, facesOf(ctx, m), { limit: (p.angle_limit * Math.PI) / 180, weight: p.area_weight, marginMethod: p.margin_method, margin: p.margin ?? p.island_margin, rotateMethod: p.rotate_method, aspect: aspectOf(ctx, obj, p), scale: p.scale_to_bounds }) > 0;
  });
  /** What projections turn about: the pivot point of the view. */
  const centerOf = (ctx) => (ctx.doc.pivot === 'BOUNDING_BOX_CENTER' ? 'BOUNDS' : 'MEDIAN');
  const reachOf = (ctx) => {
    const m = activeMesh(ctx);
    if (!isMesh(ctx) || !m.faces.length) return 2;
    const points = facesOf(ctx, m).flatMap((f) => m.faces[f]).map((v) => m.verts[v]);
    return Math.max(...[0, 1, 2].map((k) => { let [lo, hi] = [Infinity, -Infinity]; for (const q of points) { lo = Math.min(lo, q[k]); hi = Math.max(hi, q[k]); } return hi - lo; })) || 1;
  };
  const projected = (id, en, ko, props, fn, extra) => op(id, en, ko, [...props, ...FIT], (m, p, ctx, obj) => {
    m.uvs ??= m.faces.map((face) => face.map(() => [0, 0]));
    fn(m, facesOf(ctx, m), p, { aspect: aspectOf(ctx, obj, p), clip: p.clip_to_bounds, scale: p.scale_to_bounds, center: centerOf(ctx) }, ctx, obj);
    return true;
  }, extra);
  projected('cube_project', 'Cube Projection', '큐브 투영', [num('cube_size', 'Cube Size', '큐브 크기', 2, 0.001, undefined, 0.1), hidden('scale', null)],
    (m, faces, p, fit) => { cubeProject(m, faces, { ...fit, size: p.scale ? 1 / p.scale : p.cube_size }); }, { fromContext: (ctx) => ({ cube_size: reachOf(ctx) }) });
  const round = (id, en, ko, shape, more) => projected(id, en, ko, [
    choice('direction', 'Direction', '방향', 'VIEW_ON_EQUATOR', ['VIEW_ON_EQUATOR', 'VIEW_ON_POLES', 'ALIGN_TO_OBJECT']), choice('align', 'Align', '정렬', 'POLAR_ZX', ['POLAR_ZX', 'POLAR_ZY']), choice('pole', 'Pole', '극', 'PINCH', ['PINCH', 'FAN']),
    bool('seam', 'Preserve Seams', '씸 유지'), ...more, hidden('view', null),
  ], (m, faces, p, fit, ctx, obj) => {
    let turn = null;
    if (p.direction !== 'ALIGN_TO_OBJECT') {
      // Without a view: as seen from the front.
      const t3 = (ctx.view || p.view ? viewInObject(ctx, obj, p.view).world.turn : null) ?? [1, 0, 0, 0, 0, 1, 0, -1, 0];
      const e = new Matrix4().set(t3[0], t3[1], t3[2], 0, t3[3], t3[4], t3[5], 0, t3[6], t3[7], t3[8], 0, 0, 0, 0, 1).multiply(new Matrix4().copy(worldMatrix(ctx.doc, obj))).elements;
      turn = [0, 1, 2].map((r) => [e[r], e[r + 4], e[r + 8]]);
    }
    roundProject(m, faces, { ...fit, shape, turn, direction: p.direction, align: p.align, pole: p.pole, seams: p.seam, radius: p.radius ?? 1 });
  });
  round('cylinder_project', 'Cylinder Projection', '원기둥 투영', 'CYLINDER', [{ ...num('radius', 'Radius', '반지름', 1, 0.001, undefined, 0.1), when: (v) => v.direction !== 'ALIGN_TO_OBJECT' }]);
  round('sphere_project', 'Sphere Projection', '구 투영', 'SPHERE', []);
  op('reset', 'Reset UVs', 'UV 초기화', [], (m, p, ctx) => {
    m.uvs ??= m.faces.map((face) => face.map(() => [0, 0]));
    for (const f of facesOf(ctx, m)) { const n = m.faces[f].length; m.uvs[f] = n === 4 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : n === 3 ? [[0, 0], [1, 0], [1, 1]] : Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [0.5 + Math.sin(a) / 2, 0.5 + Math.cos(a) / 2]; }); }
  });

  // ─────────────── points of the map
  const CORNERS = hidden('corners', [], 'vec3list');
  /** The corners to work on: those given, else those selected in the UV editor. */
  const points = (id, en, ko, props, fn, extra) => op(id, en, ko, [CORNERS, ...props], (m, p, ctx, obj) => {
    const given = p.corners.length ? p.corners.map(([f, i]) => [Math.round(f), Math.round(i)]) : ctx.doc.mode === 'EDIT' && m.uvs ? selectedCorners(ctx.doc, m) : [];
    const corners = given.filter(([f, i]) => m.uvs?.[f]?.[i]);
    if (!corners.length) { tell(ctx, 'No UVs are selected', '선택한 UV 가 없습니다'); return false; }
    return fn(m, corners, p, ctx, obj);
  }, extra);
  points('pin', 'Pin', '고정', [bool('clear', 'Clear', '해제'), bool('invert', 'Invert', '반전')], (m, corners, p) => {
    const pins = (m.uvPins ??= {});
    for (const [f, i] of corners) { const key = `${f}:${i}`; if (p.invert ? !pins[key] : !p.clear) pins[key] = true; else delete pins[key]; }
  }, { icon: 'pin', key: 'P' });
  points('weld', 'Weld', '용접', [], (m, corners) => { weldCorners(m, corners); }, { icon: 'merge' });
  points('align', 'Align', '정렬', [{ ...choice('axis', 'Axis', '축', 'ALIGN_AUTO', UV_ALIGN) }], (m, corners, p) => alignCorners(m, corners, { U: 'ALIGN_X', V: 'ALIGN_Y' }[p.axis] ?? p.axis) > 0, { icon: 'align' });
  points('stitch', 'Stitch', '꿰매기', [
    bool('use_limit', 'Use Limit', '거리 제한'), { ...num('limit', 'Limit', '제한 거리', 0.01, 0, undefined, 0.01), when: (v) => v.use_limit }, bool('snap_islands', 'Snap Islands', '아일랜드 맞추기', true),
    { ...int('static_island', 'Static Island', '제자리에 둘 아일랜드', 0, 0), when: (v) => !v.midpoint_snap }, bool('midpoint_snap', 'Snap at Midpoint', '가운데에서 만나기'), bool('clear_seams', 'Clear Seams', '씸 지우기', true),
    hidden('mode', 'VERTEX'), hidden('stored_mode', 'VERTEX'), hidden('active_object_index', 0), hidden('objects_selection_count', null), hidden('selection', null),
  ], (m, corners, p) => stitchIslands(m, m.faces.map((_, f) => f), corners, { snap: p.snap_islands, limit: p.use_limit ? p.limit : Infinity, island: p.static_island, midpoint: p.midpoint_snap, clearSeams: p.clear_seams }) > 0, { icon: 'mesh-connect', key: 'Alt+V' });
  op('minimize_stretch', 'Minimize Stretch', '늘어남 최소화', [bool('fill_holes', 'Fill Holes', '구멍 메우기', true), num('blend', 'Blend', '섞기', 0, 0, 1, 0.05), int('iterations', 'Iterations', '반복', 50, 0, 10000)], (m, p, ctx) => {
    if (!m.uvs) return false;
    const chosen = ctx.doc.mode === 'EDIT' ? new Set(selectedCorners(ctx.doc, m).map(([f, i]) => `${f}:${i}`)) : null;
    const held = (f, i) => Boolean(m.uvPins?.[`${f}:${i}`]) || (Boolean(chosen?.size) && !chosen.has(`${f}:${i}`));
    const faces = facesOf(ctx, m).filter((f) => !chosen?.size || m.faces[f].some((_, i) => chosen.has(`${f}:${i}`)));
    if (!faces.length) return false;
    const r = smoothStretch(m, faces, { iterations: p.iterations, fill: p.fill_holes, blend: p.blend, held });
    ctx.lastStretch = r;
    return true;
  }, { icon: 'mod-smooth' });
}
