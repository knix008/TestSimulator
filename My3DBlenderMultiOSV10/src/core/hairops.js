// The operators of hair curves and point clouds. What they do to points is in haircurves.js, what they have to do with a surface in hairsurface.js.
import { Matrix3, Matrix4, Vector3 } from 'three';
import * as H from './haircurves.js';
import * as S from './hairsurface.js';
import { drawSpline } from './curveedit.js';
import { dice } from './curveops.js';
import { activeObject, addObject, rotationQuat, selectedObjects, selectOnly, worldMatrix } from './doc.js';
import { curveCount } from './gn/curves.js';
import { setSelected } from './namedvalues.js';
import { defaultParticles } from './physics.js';

const TEXT = {
  surface: ['The curves have no surface object to snap to', '커브가 자라는 서피스 오브젝트가 없습니다'],
  uv: ['The surface needs a UV map, and the curves a place on it (snap to the nearest first)', '서피스에 UV 맵이, 커브에는 그 위의 위치가 있어야 합니다 (먼저 가장 가까운 곳에 붙이세요)'],
  lost: ['Some curves are no longer on the UV map and stayed where they were', '일부 커브는 UV 맵에서 자리를 찾지 못해 그대로 두었습니다'],
};
export function registerHairOps(register, { num, int, bool, choice, deg, hidden }) {
  const any = (name, def) => ({ name, type: 'any', def, hidden: true }); const vec = (name, en, ko, def = [0, 0, 0]) => ({ name, en, ko, type: 'vec3', def, step: 0.1 });
  const fail = (ctx, code) => { const [en, ko] = TEXT[code]; ctx.problem = { code, en, ko }; throw new Error(en); };
  const MODES = ['EDIT', 'SCULPT_CURVES']; const isOn = (ctx, type, modes) => modes.includes(ctx.doc.mode) && activeObject(ctx.doc)?.type === type;
  /** `change(part, p, ctx, obj)` gives the part as it is to be, or null when there was nothing to do. */
  const maker = (type) => ({ change, select, modes = select ? MODES : ['EDIT'], ...spec }) => register({ category: select ? 'select' : 'curve', ...(select ? { undo: false } : {}), ...spec, poll: (ctx) => isOn(ctx, type, modes),
    exec: (ctx, p) => { ctx.problem = null; const o = activeObject(ctx.doc); const out = change(H.partOf(o), p, ctx, o); if (!out) return 'CANCELLED'; if (out !== true) H.storePart(o, out); return undefined; } });
  const [hair, cloud] = [maker('CURVES'), maker('POINTCLOUD')]; const ACTION = choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT']); const points = (fn) => (part, ...rest) => (H.selectionDomain(part) === 'POINT' ? fn(part, ...rest) : null);
  const MOVE = vec('offset', 'Move', '이동'); const localWay = (by, o, ctx) => new Vector3(...by).applyMatrix3(new Matrix3().setFromMatrix4(worldMatrix(ctx.doc, o).clone().invert())).toArray();
  const then = (part, by, o, ctx) => (part && by?.some(Boolean) ? H.moveSelected(part, new Matrix4().makeTranslation(...localWay(by, o, ctx)).elements) : part);
  const beside = (ctx, o, part) => { const { id, name, share, data, ...rest } = o; const kept = [...ctx.doc.selected]; const made = addObject(ctx.doc, { ...structuredClone(rest), name, data: H.dataOfPart(part, data) }); ctx.doc.selected = [...new Set([...kept, o.id])]; ctx.doc.activeId = o.id; return made; };
  const apart = (part, p, ctx, o) => { const cut = H.separate(part); if (!cut) return null; beside(ctx, o, cut.taken); return cut.rest ?? H.removeSelected(part); };
  const RANDOM = [int('seed', 'Random Seed', '난수 시드', 0, 0, 1000000), num('probability', 'Probability', '확률', 0.5, 0, 1, 0.05)]; const VALUES = [num('value_float', 'Value', '값', 0, -1e9, 1e9), any('value_float_vector_2d', [0, 0]), any('value_float_vector_3d', [0, 0, 0]), { ...int('value_int', 'Value', '값', 0, -2147483648, 2147483647), hidden: true }, any('value_int_vector_2d', [0, 0]), any('value_color', [1, 1, 1, 1]), { ...bool('value_bool', 'Value', '값'), hidden: true }].map((x) => ({ ...x, hidden: true }));

  // ─────────────── choosing
  hair({ id: 'curves.select_all', en: 'Select All', ko: '모두 선택', icon: 'select-all', key: 'A', select: true, props: [ACTION], change: (part, p) => H.selectAll(part, p.action) });
  hair({ id: 'curves.select_more', en: 'Select More', ko: '더 선택', icon: 'select-more', key: 'Ctrl+Num+', select: true, change: points(H.selectMore) });
  hair({ id: 'curves.select_less', en: 'Select Less', ko: '덜 선택', icon: 'select-less', key: 'Ctrl+Num-', select: true, change: points(H.selectLess) });
  hair({ id: 'curves.select_linked', en: 'Select Linked', ko: '연결된 것 선택', icon: 'select-linked', key: 'Ctrl+L', select: true, change: points(H.selectLinked) });
  hair({ id: 'curves.select_linked_pick', en: 'Select Linked Under Pointer', ko: '포인터 아래 연결된 것 선택', icon: 'select-linked', key: 'L', select: true, props: [bool('deselect', 'Deselect', '선택 해제'), any('curve', 0)], change: (part, p) => (p.curve >= 0 && p.curve < curveCount(part) ? H.selectCurve(part, p.curve, p.deselect) : null) });
  hair({ id: 'curves.select_ends', en: 'Select Ends', ko: '끝점 선택', icon: 'curve-last', select: true, props: [int('amount_start', 'Amount Start', '앞쪽 개수', 0, 0, 100000), int('amount_end', 'Amount End', '뒤쪽 개수', 1, 0, 100000)], change: points((part, p) => H.selectEnds(part, p.amount_start, p.amount_end)) });
  hair({ id: 'curves.select_random', en: 'Select Random', ko: '무작위 선택', icon: 'select-random', select: true, props: RANDOM, change: (part, p) => H.selectRandom(part, p.probability, dice(p.seed)) });
  hair({ id: 'curves.set_selection_domain', en: 'Set Selection Mode', ko: '선택 단위', icon: 'select-mode', select: true, props: [choice('domain', 'Domain', '단위', 'POINT', ['POINT', 'CURVE'])], change: (part, p, ctx, o) => { o.data.selectionDomain = p.domain; return H.setDomain(part, p.domain); } });

  // ─────────────── taking away and adding
  hair({ id: 'curves.delete', en: 'Delete', ko: '삭제', icon: 'delete', key: 'X', change: (part) => H.removeSelected(part) });
  hair({ id: 'curves.duplicate', en: 'Duplicate', ko: '복제', icon: 'duplicate', change: (part) => H.duplicate(part) });
  hair({ id: 'curves.duplicate_move', en: 'Duplicate and Move', ko: '복제하여 이동', icon: 'duplicate', key: 'Shift+D', props: [MOVE], change: (part, p, ctx, o) => then(H.duplicate(part), p.offset, o, ctx) });
  hair({ id: 'curves.extrude', en: 'Extrude', ko: '돌출', icon: 'extrude', change: (part) => H.extrude(part) });
  hair({ id: 'curves.extrude_move', en: 'Extrude and Move', ko: '돌출하여 이동', icon: 'extrude', key: 'E', props: [MOVE], change: (part, p, ctx, o) => then(H.extrude(part), p.offset, o, ctx) });
  hair({ id: 'curves.separate', en: 'Separate', ko: '분리', icon: 'separate', key: 'P', change: apart });
  hair({ id: 'curves.split', en: 'Split', ko: '나누기', icon: 'split', key: 'Y', change: (part) => H.split(part) });
  hair({ id: 'curves.subdivide', en: 'Subdivide', ko: '세분화', icon: 'subdivide', props: [int('number_cuts', 'Number of Cuts', '자를 횟수', 1, 1, 10)], change: (part, p) => H.subdivide(part, p.number_cuts) });
  const placed = (part, p, ctx, o) => S.turnPart(part, worldMatrix(ctx.doc, o).clone().invert().multiply(new Matrix4().compose(new Vector3(...(p.location ?? ctx.doc.cursor)), rotationQuat(p.rotation ?? (p.align === 'CURSOR' ? ctx.doc.cursorRotation ?? [0, 0, 0] : p.align === 'VIEW' ? ctx.viewRotation?.() ?? [0, 0, 0] : [0, 0, 0]), 'XYZ'), new Vector3(...(p.scale?.some(Boolean) ? p.scale : [1, 1, 1])))));
  const PLACE = [num('radius', 'Radius', '반지름', 1, 0, 1000), { ...bool('enter_editmode', 'Enter Edit Mode', '편집 모드로 들어가기'), hidden: true }, choice('align', 'Align', '정렬', 'WORLD', ['WORLD', 'VIEW', 'CURSOR']), ...['location', 'rotation', 'scale'].map((n) => ({ ...any(n, undefined), ...(n === 'rotation' ? { radians: true } : {}) }))];
  for (const [id, en, ko, icon, make] of [['add_bezier', 'Bézier', '베지어', 'curve-bezier', H.bezierSegment], ['add_circle', 'Bézier Circle', '베지어 원', 'curve-circle', H.bezierCircle]]) hair({ id: `curves.${id}`, en: `Add ${en}`, ko: `${ko} 추가`, icon, props: PLACE, change: (part, p, ctx, o) => H.addCurves(part, placed(make(p.radius), p, ctx, o)) });
  hair({ id: 'curves.draw', en: 'Draw Curve', ko: '커브 그리기', icon: 'curve-draw', props: [num('error_threshold', 'Error', '허용 오차', 0, 0, 10, 0.01), choice('fit_method', 'Fit Method', '맞추는 방법', 'REFIT', ['REFIT', 'SPLIT']), deg('corner_angle', 'Corner Angle', '모서리 각도', 70, 0, 180), bool('use_cyclic', 'Cyclic', '닫힘', true), choice('kind', 'Type', '종류', 'BEZIER', ['BEZIER', 'POLY']), { ...bool('bezier_as_nurbs', 'As NURBS', 'NURBS로'), when: (v) => v.kind === 'BEZIER' }, num('radius_min', 'Radius Min', '최소 반지름', 0, 0, 100), num('radius_max', 'Radius Max', '최대 반지름', 0.01, 0, 100), { ...bool('is_curve_2d', 'Curve 2D', '2D 커브'), hidden: true }, any('stroke', []), { ...bool('wait_for_input', 'Wait for Input', '입력 대기', true), hidden: true }],
    change: (part, p, ctx, o) => {
      const inv = worldMatrix(ctx.doc, o).clone().invert(); const row = (p.stroke ?? []).map((s) => ({ co: new Vector3(...(s.location ?? s.co ?? s)).applyMatrix4(inv).toArray(), pressure: s.pressure ?? 1 })); if (!row.length) return null; if (p.is_curve_2d) for (const r of row) r.co[2] = 0;
      const size = row.reduce((m, r, i) => (i ? m + Math.hypot(...r.co.map((x, k) => x - row[i - 1].co[k])) : 0), 0); const cyclic = p.use_cyclic && row.length > 4 && Math.hypot(...row[0].co.map((x, k) => x - row.at(-1).co[k])) < size * 0.05;
      const s = drawSpline({ splines: [] }, row, { kind: p.kind, error: p.error_threshold > 0 ? p.error_threshold * inv.getMaxScaleOnAxis() : Math.max(size * 0.004, 1e-6), corner: p.corner_angle * Math.PI / 180, cyclic, refit: p.fit_method === 'REFIT', radius: [p.radius_min, p.radius_max] }); if (!s) return null;
      let made = S.partOfSpline(s); if (p.kind === 'BEZIER' && p.bezier_as_nurbs) made = H.setCurveType(H.withSelection(made, new Uint8Array(s.points.length).fill(1)), 'NURBS', true); return H.addCurves(part, made);
    } });

  // ─────────────── what curves are like
  hair({ id: 'curves.cyclic_toggle', en: 'Toggle Cyclic', ko: '닫힘 전환', icon: 'curve-cyclic', key: 'Alt+C', change: (part) => H.toggleCyclic(part) });
  hair({ id: 'curves.switch_direction', en: 'Switch Direction', ko: '방향 뒤집기', icon: 'flip', change: (part) => H.switchDirection(part) });
  hair({ id: 'curves.tilt_clear', en: 'Clear Tilt', ko: '기울기 지우기', icon: 'clear', key: 'Alt+T', change: (part) => H.clearTilt(part) });
  hair({ id: 'curves.handle_type_set', en: 'Set Handle Type', ko: '핸들 종류', icon: 'curve-handles', key: 'V', props: [choice('type', 'Type', '종류', 'AUTO', H.HANDLE_TYPES)], change: (part, p) => H.setHandles(part, p.type) });
  hair({ id: 'curves.curve_type_set', en: 'Set Curve Type', ko: '커브 종류', icon: 'curve', props: [choice('type', 'Type', '종류', 'POLY', H.CURVE_TYPES), { ...bool('use_handles', 'Handles', '핸들 사용'), when: (v) => v.type !== 'BEZIER' }], change: (part, p) => H.setCurveType(part, p.type, p.use_handles) });
  hair({ id: 'curves.attribute_set', en: 'Set Attribute', ko: '속성 값 지정', icon: 'attribute', props: VALUES, change: (part, p, ctx, o) => setSelected(o, p) });

  // ─────────────── the surface they grow on
  register({ id: 'curves.surface_set', en: 'Set Curves Surface Object', ko: '커브의 서피스 지정', icon: 'surface', category: 'object', poll: (ctx) => ctx.doc.mode === 'OBJECT' && activeObject(ctx.doc)?.type === 'MESH' && selectedObjects(ctx.doc).some((o) => o.type === 'CURVES'),
    exec: (ctx) => {
      const host = activeObject(ctx.doc); const at = worldMatrix(ctx.doc, host).clone();
      for (const o of selectedObjects(ctx.doc)) if (o.type === 'CURVES') { const now = worldMatrix(ctx.doc, o).clone(); o.data.surface = host.id; if (host.data.uvs) o.data.surfaceUVMap = S.uvNameOf(host.data); else delete o.data.surfaceUVMap; o.parent = host.id; delete o.parentBone; delete o.parentVerts; delete o.parentType; o.parentInverse = null; const own = worldMatrix(ctx.doc, { ...o, parent: null, constraints: [] }); o.parentInverse = at.clone().invert().multiply(now).multiply(own.clone().invert()).toArray(); }
    } });
  register({ id: 'curves.snap_curves_to_surface', en: 'Snap Curves to Surface', ko: '커브를 서피스에 붙이기', icon: 'snap', category: 'curve', props: [choice('attach_mode', 'Attach Mode', '붙이는 방법', 'NEAREST', ['NEAREST', 'DEFORM'])],
    poll: (ctx) => ['OBJECT', 'SCULPT_CURVES', 'EDIT'].includes(ctx.doc.mode) && activeObject(ctx.doc)?.type === 'CURVES',
    exec: (ctx, p) => {
      ctx.problem = null; let lost = 0; const all = selectedObjects(ctx.doc).filter((o) => o.type === 'CURVES'); const list = all.length ? all : [activeObject(ctx.doc)]; let hit = 0;
      for (const o of list) {
        const s = S.surfaceOf(ctx.doc, o); if (!s) { if (list.length === 1) fail(ctx, 'surface'); continue; }
        if (p.attach_mode === 'NEAREST') { const out = S.attachNearest(H.partOf(o), s); if (out) { H.storePart(o, out); if (s.uvs) o.data.surfaceUVMap ??= S.uvNameOf(s.mesh); hit++; } continue; }
        const out = S.attachAgain(H.partOf(o), s); if (!out) { if (list.length === 1) fail(ctx, 'uv'); continue; } H.storePart(o, out.part); lost += out.lost; hit++;
      }
      if (lost) { ctx.report?.('WARNING', ...TEXT.lost); } return hit ? undefined : 'CANCELLED';
    } });
  const hairSystem = (o) => o.particles?.find((s) => s.kind === 'HAIR' && s.editing) ?? o.particles?.find((s) => s.kind === 'HAIR');
  register({ id: 'curves.convert_from_particle_system', en: 'Convert from Particle System', ko: '파티클 헤어에서 변환', icon: 'particles', category: 'object', poll: (ctx) => ctx.doc.mode === 'OBJECT' && activeObject(ctx.doc)?.type === 'MESH' && Boolean(hairSystem(activeObject(ctx.doc))),
    exec: (ctx) => {
      const host = activeObject(ctx.doc); const system = hairSystem(host); const data = S.hairOfParticles(ctx.doc, host, system); if (!data) return 'CANCELLED';
      const made = addObject(ctx.doc, { type: 'CURVES', name: system.name || 'Curves', data, location: [...host.location], rotation: [...host.rotation], scale: [...host.scale], ...(host.rotationMode ? { rotationMode: host.rotationMode } : {}), ...(host.quaternion ? { quaternion: [...host.quaternion] } : {}), parent: host.parent ?? null, ...(host.parentInverse ? { parentInverse: [...host.parentInverse] } : {}), materials: host.materials.length ? [host.materials[0]] : [] }); selectOnly(ctx.doc, made);
    } });
  register({ id: 'curves.convert_to_particle_system', en: 'Convert to Particle System', ko: '파티클 헤어로 변환', icon: 'particles', category: 'object', poll: (ctx) => ctx.doc.mode === 'OBJECT' && activeObject(ctx.doc)?.type === 'CURVES',
    exec: (ctx) => {
      ctx.problem = null; let hit = 0; const chosen = selectedObjects(ctx.doc).filter((o) => o.type === 'CURVES');
      for (const o of chosen.length ? chosen : [activeObject(ctx.doc)]) {
        const host = ctx.doc.objects.find((x) => x.id === o.data.surface && x.type === 'MESH'); if (!host?.data.faces.length) continue; const strands = S.strandsOfHair(ctx.doc, o, host); if (!strands.length) continue; const most = strands.reduce((m, s) => Math.max(m, s.pts.length), 2);
        // The system of the same name is brought up to date; otherwise there is a new one.
        let system = host.particles?.find((s) => s.kind === 'HAIR' && s.name === o.name); if (!system) { system = { ...defaultParticles(), name: o.name, kind: 'HAIR' }; (host.particles ??= []).push(system); }
        system.hair = { strands }; system.count = strands.length; system.hairSegments = most - 1; host.cache?.particles?.delete?.(system); hit++;
      }
      if (!hit) fail(ctx, 'surface'); return undefined;
    } });
  register({ id: 'curves.sculptmode_toggle', en: 'Sculpt Mode', ko: '스컬프트 모드', icon: 'sculpt', category: 'mode', poll: (ctx) => activeObject(ctx.doc)?.type === 'CURVES', exec: (ctx) => { ctx.doc.mode = ctx.doc.mode === 'SCULPT_CURVES' ? 'OBJECT' : 'SCULPT_CURVES'; } });

  // ─────────────── point clouds
  cloud({ id: 'pointcloud.select_all', en: 'Select All', ko: '모두 선택', icon: 'select-all', key: 'A', select: true, props: [ACTION], change: (part, p) => H.selectAll(part, p.action) });
  cloud({ id: 'pointcloud.select_random', en: 'Select Random', ko: '무작위 선택', icon: 'select-random', select: true, props: RANDOM, change: (part, p) => H.selectRandom(part, p.probability, dice(p.seed)) });
  cloud({ id: 'pointcloud.delete', en: 'Delete', ko: '삭제', icon: 'delete', key: 'X', change: (part) => H.removeSelected(part) });
  cloud({ id: 'pointcloud.duplicate', en: 'Duplicate', ko: '복제', icon: 'duplicate', change: (part) => H.duplicate(part) });
  cloud({ id: 'pointcloud.duplicate_move', en: 'Duplicate and Move', ko: '복제하여 이동', icon: 'duplicate', key: 'Shift+D', props: [MOVE], change: (part, p, ctx, o) => then(H.duplicate(part), p.offset, o, ctx) });
  cloud({ id: 'pointcloud.separate', en: 'Separate', ko: '분리', icon: 'separate', key: 'P', change: apart });
  cloud({ id: 'pointcloud.attribute_set', en: 'Set Attribute', ko: '속성 값 지정', icon: 'attribute', props: VALUES, change: (part, p, ctx, o) => setSelected(o, p) });
}
