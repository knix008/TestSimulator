// The operators that select, hide and walk over a mesh in Edit Mode. What they do is in meshsel.js and meshhide.js.
import { Euler, Matrix3, Matrix4, Vector3 } from 'three';
import { activeObject, worldMatrix } from './doc.js';
import { edgeKey, edgeMap, selectAll, selectNone, selectedEdges, selectedFaces } from './mesh.js';
import { hideElements, revealElements } from './meshhide.js';
import * as sel from './meshsel.js';

/** Where an orientation's axis points, in world space. `view`: the turned view as a list of nine (its columns), for VIEW. */
export function orientationAxis(doc, obj, orientation, axis, view = null) {
  const k = { X: 0, Y: 1, Z: 2 }[axis];
  const unit = new Vector3(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0);
  if (orientation === 'LOCAL' || orientation === 'NORMAL' || orientation === 'GIMBAL') {
    if (orientation === 'GIMBAL' && obj.rotationMode && obj.rotationMode.length === 3) {
      // Each Euler axis stands where the later turns have brought it.
      const [x, y, z] = obj.rotation.map((a) => (a * Math.PI) / 180);
      const order = obj.rotationMode;
      const turn = new Euler(0, 0, 0, 'XYZ');
      const at = order.indexOf(axis);
      const m = new Matrix4();
      for (let i = at + 1; i < 3; i++) { const a = order[i]; turn.set(a === 'X' ? x : 0, a === 'Y' ? y : 0, a === 'Z' ? z : 0); m.premultiply(new Matrix4().makeRotationFromEuler(turn)); }
      return unit.applyMatrix4(m).normalize().toArray();
    }
    return unit.transformDirection(worldMatrix(doc, obj)).toArray();
  }
  if (orientation === 'PARENT') { const parent = doc.objects.find((o) => o.id === obj.parent); return parent ? unit.transformDirection(worldMatrix(doc, parent)).toArray() : unit.toArray(); }
  if (orientation === 'VIEW' && view) return unit.applyMatrix3(new Matrix3().fromArray(view)).normalize().toArray();
  return unit.toArray();
}
/** The direction to measure along in object space so that it agrees with a world axis. */
export function worldToObjectRow(doc, obj, axis) {
  const e = worldMatrix(doc, obj).elements;
  return [0, 4, 8].map((c) => e[c] * axis[0] + e[c + 1] * axis[1] + e[c + 2] * axis[2]);
}

const EDGE_TAGS = ['SELECT', 'SEAM', 'SHARP', 'CREASE', 'BEVEL', 'FREESTYLE'];

export function registerMeshSelectOps(register, { num, int, bool, choice, flags, deg, hidden }) {
  const inEdit = (ctx) => ctx.doc.mode === 'EDIT' && activeObject(ctx.doc)?.type === 'MESH';
  const op = (id, en, ko, props, fn, extra = {}) => register({
    // With settings to change afterwards it is a step of its own; a click is not.
    id, en, ko, props, undo: props.some((x) => !x.hidden), category: 'select', icon: 'tool-select', poll: inEdit, ...extra,
    exec: (ctx, p) => { const r = fn(activeObject(ctx.doc).data, p, ctx, activeObject(ctx.doc)); return r === false || r === 'CANCELLED' || r === 0 ? 'CANCELLED' : undefined; },
  });
  const problem = (ctx, en, ko) => { ctx.problem = { code: 'select', en, ko }; return false; };
  const EXTEND = bool('extend', 'Extend', '추가로 선택');
  const DESELECT = bool('deselect', 'Deselect', '선택 해제');
  const TOGGLE = bool('toggle', 'Toggle', '선택 전환');
  const DELIMIT = flags('delimit', 'Delimit', '경계', [], sel.DELIMITS);
  const how = (p) => (p.deselect ? 'sub' : p.toggle ? 'toggle' : p.extend ? 'add' : 'set');
  const edgeOf = (m, p) => (p.a >= 0 && p.b >= 0 ? edgeKey(p.a, p.b) : (() => { const e = selectedEdges(m)[0]; return e ? edgeKey(e.a, e.b) : null; })());
  const EDGE = [{ ...int('a', 'Edge A', '엣지 A', -1, -1), hidden: true }, { ...int('b', 'Edge B', '엣지 B', -1, -1), hidden: true }];

  // ─────────────── loops and rings
  op('mesh.loop_select', 'Loop Select', '루프 선택', [EXTEND, DESELECT, TOGGLE, bool('ring', 'Select Ring', '링 선택'), ...EDGE], (m, p) => { const key = edgeOf(m, p); return key ? sel.selectLoop(m, key, { ring: p.ring, how: how(p) }) : false; }, { key: 'Alt+Click', undo: false });
  op('mesh.edgering_select', 'Edge Ring Select', '엣지 링 선택', [EXTEND, DESELECT, TOGGLE, bool('ring', 'Select Ring', '링 선택', true), ...EDGE], (m, p) => { const key = edgeOf(m, p); return key ? sel.selectLoop(m, key, { ring: p.ring, how: how(p) }) : false; }, { key: 'Ctrl+Alt+Click', undo: false });
  op('mesh.loop_multi_select', 'Multi Select Loops', '여러 루프 선택', [bool('ring', 'Ring', '링')], (m, p) => sel.selectMultiLoops(m, p.ring));
  op('mesh.loop_to_region', 'Select Loop Inner-Region', '루프 안쪽 선택', [bool('select_bigger', 'Select Bigger', '큰 쪽 선택')], (m, p) => sel.loopToRegion(m, p.select_bigger));
  op('mesh.region_to_loop', 'Select Boundary Loop', '경계 루프 선택', [], (m) => sel.regionToLoop(m));

  // ─────────────── linked
  op('mesh.select_linked_pick', 'Select Linked Pick', '가리킨 것과 연결된 것 선택', [DESELECT, DELIMIT, { ...int('object_index', 'Object Index', '오브젝트 번호', -1, -1), hidden: true }, { ...int('index', 'Index', '번호', -1, -1), hidden: true }], (m, p) => {
    if (p.index < 0) return false;
    // The number counts vertices, then edges, then faces.
    const [nv, edges] = [m.verts.length, [...edgeMap(m).keys()]];
    const start = p.index < nv ? { verts: [p.index] } : p.index < nv + edges.length ? { verts: sel.keyEnds(edges[p.index - nv]) } : { faces: [p.index - nv - edges.length] };
    if (start.faces && !m.faces[start.faces[0]]) return false;
    const part = sel.linkedTo(m, start, p.delimit);
    const found = p.delimit.length ? { faces: part.faces } : { verts: part.verts };
    if (!p.deselect) sel.selectElements(m, found, true);
    else if ((m.selMode ?? 'vert') === 'vert') sel.deselectElements(m, part.verts);
    else if (m.selMode === 'face') sel.deselectElements(m, part.faces);
    else { const set = new Set(part.verts); sel.deselectElements(m, edges.filter((key) => sel.keyEnds(key).every((v) => set.has(v)))); }
    return true;
  }, { key: 'L', undo: false });
  op('mesh.faces_select_linked_flat', 'Select Linked Flat Faces', '평평하게 이어진 면 선택', [deg('sharpness', 'Sharpness', '날카로움', 1, 0.01, 180)], (m, p) => sel.selectLinkedFlat(m, (p.sharpness * Math.PI) / 180));

  // ─────────────── by kind
  op('mesh.edges_select_sharp', 'Select Sharp Edges', '날카로운 엣지 선택', [deg('sharpness', 'Sharpness', '날카로움', 30, 0.01, 180)], (m, p) => { sel.selectSharpEdges(m, (p.sharpness * Math.PI) / 180); });
  op('mesh.select_by_pole_count', 'Select By Pole Count', '극점 엣지 수로 선택', [int('pole_count', 'Pole Count', '엣지 수', 4, 0), choice('type', 'Type', '비교', 'NOTEQUAL', ['LESS', 'EQUAL', 'GREATER', 'NOTEQUAL']), EXTEND, bool('exclude_nonmanifold', 'Exclude Non Manifold', '비다양체 제외', true)], (m, p) => { sel.selectPoles(m, p.pole_count, p.type, { extend: p.extend, excludeNonManifold: p.exclude_nonmanifold }); });
  op('mesh.select_face_by_sides', 'Select Faces by Sides', '변 수로 면 선택', [int('number', 'Number of Vertices', '꼭짓점 수', 4, 3), choice('type', 'Type', '비교', 'EQUAL', ['LESS', 'EQUAL', 'GREATER', 'NOTEQUAL']), bool('extend', 'Extend', '추가로 선택', true)], (m, p) => { sel.selectFacesBySides(m, p.number, p.type, p.extend); });
  op('mesh.select_interior_faces', 'Select Interior Faces', '안쪽 면 선택', [], (m) => { sel.selectInteriorFaces(m); });
  op('mesh.select_loose', 'Select Loose Geometry', '떨어진 요소 선택', [EXTEND], (m, p) => { sel.selectLoose(m, p.extend); });
  op('mesh.select_ungrouped', 'Select Ungrouped', '그룹 없는 꼭짓점 선택', [EXTEND], (m, p, ctx) => { if (!m.vgroups?.length) return problem(ctx, 'This mesh has no vertex groups', '이 메시에는 버텍스 그룹이 없습니다'); sel.selectUngrouped(m, p.extend); return true; });
  op('mesh.select_by_attribute', 'Select by Attribute', '속성으로 선택', [{ name: 'name', en: 'Name', ko: '이름', type: 'string', def: '' }], (m, p, ctx) => {
    const name = p.name || m.activeAttribute || Object.keys(m.attributes ?? {}).find((n) => isBool(m.attributes[n]));
    const a = m.attributes?.[name];
    if (!a || !isBool(a)) return problem(ctx, 'This mesh has no boolean attribute to select by', '이 메시에는 선택에 쓸 참/거짓 속성이 없습니다');
    return sel.selectByValues(m, a.domain ?? 'POINT', a.values ?? a);
  });
  op('mesh.select_similar', 'Select Similar', '비슷한 것 선택', [
    choice('type', 'Type', '종류', 'VERT_NORMAL', [...sel.SIMILAR.vert, ...sel.SIMILAR.edge, ...sel.SIMILAR.face]), choice('compare', 'Compare', '비교', 'EQUAL', ['EQUAL', 'GREATER', 'LESS']), num('threshold', 'Threshold', '허용 오차', 0, 0, 100000, 0.01),
  ], (m, p, ctx, obj) => {
    const world = worldMatrix(ctx.doc, obj);
    const q = new Vector3();
    return sel.selectSimilar(m, p.type, p.compare, p.threshold, (v) => q.set(v[0], v[1], v[2]).applyMatrix4(world).toArray());
  }, { key: 'Shift+G' });
  op('mesh.select_similar_region', 'Select Similar Regions', '비슷한 영역 선택', [], (m) => sel.selectSimilarRegions(m));
  op('mesh.select_mirror', 'Select Mirror', '미러 쪽 선택', [flags('axis', 'Axis', '축', ['X'], ['X', 'Y', 'Z']), EXTEND], (m, p) => { sel.selectMirrored(m, p.axis.map((a) => 'XYZ'.indexOf(a)).sort(), p.extend); }, { key: 'Shift+Ctrl+M' });
  op('mesh.select_axis', 'Select Axis', '축 방향 선택', [
    choice('orientation', 'Axis Mode', '좌표계', 'LOCAL', ['GLOBAL', 'LOCAL', 'NORMAL', 'GIMBAL', 'VIEW', 'CURSOR', 'PARENT']), choice('sign', 'Axis Sign', '방향', 'POS', ['POS', 'NEG', 'ALIGN']), choice('axis', 'Axis', '축', 'X', ['X', 'Y', 'Z']),
    num('threshold', 'Threshold', '허용 오차', 0.0001, 0.000001, 50, 0.0001), hidden('view', null),
  ], (m, p, ctx, obj) => sel.selectByAxis(m, worldToObjectRow(ctx.doc, obj, orientationAxis(ctx.doc, obj, p.orientation, p.axis, p.view)), p.sign, p.threshold));

  // ─────────────── paths and steps
  const NTH = [int('skip', 'Deselected', '건너뛸 수', 0, 0), int('nth', 'Selected', '남길 수', 1, 1), int('offset', 'Offset', '시작 위치', 0)];
  const PATH = [choice('edge_mode', 'Edge Tag', '엣지 표시', 'SELECT', EDGE_TAGS), bool('use_face_step', 'Face Stepping', '면 가로지르기'), bool('use_topology_distance', 'Topology Distance', '엣지 수로 재기'), bool('use_fill', 'Fill Region', '사이 채우기'), ...NTH];
  const options = (p) => ({ tag: p.edge_mode, faceStep: p.use_face_step, topology: p.use_topology_distance, fill: p.use_fill, skip: p.skip, nth: p.nth, offset: p.offset });
  const PATH_UNDO = { undo: true };
  op('mesh.shortest_path_select', 'Select Shortest Path', '최단 경로 선택', PATH, (m, p, ctx) => {
    const picked = sel.pickedOrder(m);
    if (picked.length < 2) { ctx.problem = { code: 'PATH', en: 'Select two elements', ko: '두 개를 선택하세요' }; return false; }
    return Boolean(sel.selectPath(m, picked.at(-1), picked.at(-2), options(p)));
  }, PATH_UNDO);
  op('mesh.shortest_path_pick', 'Pick Shortest Path', '최단 경로 찍기', [...PATH, { ...int('index', 'Index', '번호', -1, -1), hidden: true }], (m, p) => {
    if (p.index < 0) return false;
    const mode = m.selMode ?? 'vert';
    const [nv, edges] = [m.verts.length, mode === 'vert' ? null : [...edgeMap(m).keys()]];
    const to = mode === 'vert' ? p.index : mode === 'edge' ? edges[p.index - nv] : p.index - nv - edges.length;
    const from = sel.activeElement(m);
    if (to === undefined || from == null) return false;
    return Boolean(sel.selectPath(m, from, to, options(p)));
  }, { ...PATH_UNDO, key: 'Ctrl+Click' });
  op('mesh.select_nth', 'Checker Deselect', '하나 걸러 선택 해제', [int('skip', 'Deselected', '해제할 수', 1, 1), int('nth', 'Selected', '남길 수', 1, 1), int('offset', 'Offset', '시작 위치', 0)], (m, p) => sel.selectNth(m, p));
  op('mesh.select_next_item', 'Select Next Element', '다음 요소 선택', [], (m) => sel.selectNextItem(m), { key: 'Shift+Ctrl+Num+' });
  op('mesh.select_prev_item', 'Select Previous Element', '이전 요소로', [], (m) => sel.selectNextItem(m, true), { key: 'Shift+Ctrl+Num-' });

  // ─────────────── hiding
  op('mesh.hide', 'Hide Selected', '선택 숨기기', [bool('unselected', 'Unselected', '선택하지 않은 것')], (m, p) => {
    const mode = m.selMode ?? 'vert';
    const chosen = new Set(sel.selectionOf(m));
    const all = mode === 'vert' ? m.verts.map((_, i) => i) : mode === 'edge' ? [...edgeMap(m).keys()] : m.faces.map((_, i) => i);
    const list = p.unselected ? all.filter((x) => !chosen.has(x)) : [...chosen];
    if (!list.length) return false;
    hideElements(m, mode === 'vert' ? { verts: list } : mode === 'edge' ? { edges: list } : { faces: list });
    if (!p.unselected) selectNone(m);
    return true;
  }, { undo: true, icon: 'eye-off', key: 'H' });
  op('mesh.reveal', 'Reveal Hidden', '숨긴 것 보이기', [bool('select', 'Select', '선택', true)], (m, p) => {
    const was = revealElements(m);
    const mode = m.selMode ?? 'vert';
    const list = mode === 'vert' ? was.verts : mode === 'edge' ? was.edges : was.faces;
    if (!was.verts.length && !was.edges.length && !was.faces.length) return false;
    if (p.select) sel.selectElements(m, mode === 'vert' ? { verts: list } : mode === 'edge' ? { edges: list } : { faces: list }, true);
    return true;
  }, { undo: true, icon: 'eye', key: 'Alt+H' });
  void selectAll; void selectedFaces;
}
const isBool = (a) => a.type === 'BOOLEAN' || a.type === 'bool' || typeof (a.values ?? a)[0] === 'boolean';
