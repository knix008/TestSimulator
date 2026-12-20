// The operators that transform, in every mode and with every setting a menu, the last-operation panel or a script gives; orientations made,
// picked and deleted; snapping the selection and the cursor; randomizing and warping vertices.
import { Matrix4, Vector3 } from 'three';
import { activeObject, worldMatrix } from './doc.js';
import { choice, freeName, given, num, int, bool, text, vec } from './opprops.js';
import { cornerNormals, FALLOFFS, gather, ORIENTATIONS, orientationAxes, PIVOTS, pivotOf, startTransform } from './xform.js';
import { beginTransform, KINDS, modeWorks } from './transformkinds.js';

const DEG = Math.PI / 180;
const AXES = ['X', 'Y', 'Z'];
const any = (name, def = null) => ({ name, type: 'any', def, hidden: true });
const flagsOf = (c) => (c == null ? null : Array.isArray(c) ? (c.length === 3 && typeof c[0] !== 'string' ? c.map(Boolean) : AXES.map((a) => c.includes(a))) : c instanceof Set ? AXES.map((a) => c.has(a)) : null);
const numbers = (v) => (Array.isArray(v) ? v.map(Number) : typeof v === 'number' ? [v] : [...v].map(Number));

/** The orientations to choose from: the seven, then the user's own. */
export const orientationNames = (doc) => [...ORIENTATIONS, ...(doc.orientations ?? []).map((o) => o.name)];
const orientProps = () => [choice('orient_type', 'Orientation', '방향', 'GLOBAL', ORIENTATIONS), any('orient_matrix'), given('orient_matrix_type', '')];
const CONSTRAINT = any('constraint_axis');
const ifProp = (p) => Boolean(p.use_proportional_edit);
const PROPORTIONAL = () => [
  bool('use_proportional_edit', 'Proportional Editing', '비례 편집', null),
  { ...choice('proportional_edit_falloff', 'Proportional Falloff', '비례 감쇠', 'SMOOTH', FALLOFFS), when: ifProp },
  { ...num('proportional_size', 'Proportional Size', '비례 크기', 1, 0.001, 1000, 0.1), when: ifProp },
  { ...bool('use_proportional_connected', 'Connected', '연결된 것만', false), when: ifProp },
  { ...bool('use_proportional_projected', 'Projected (2D)', '화면 기준 (2D)', false), when: ifProp },
];
/** What a mirrored mesh follows with, the pivot of one's own, and the view the numbers were given in. */
const REST = () => [any('mirror', false), any('center_override'), any('view'), given('release_confirm', false), given('use_accurate', false), given('snap', false)];

/** Fills what was left open from the document, so that the last-operation panel shows what was used. */
export function settingsFrom(ctx, p) {
  const { doc } = ctx;
  const prop = { enabled: false, size: 1, falloff: 'SMOOTH', connected: false, projected: false, ...doc.proportional };
  const places = doc.mode === 'EDIT' || doc.mode === 'OBJECT';
  // Left open, proportional editing is as the document has it.
  if ('use_proportional_edit' in p && p.use_proportional_edit == null) {
    p.use_proportional_edit = doc.mode === 'EDIT' ? prop.enabled : doc.mode === 'OBJECT' && Boolean(prop.objects);
    Object.assign(p, { proportional_edit_falloff: prop.falloff, proportional_size: prop.size, use_proportional_connected: Boolean(prop.connected), use_proportional_projected: Boolean(prop.projected) });
  }
  const view = p.view ?? ctx.viewAxes?.() ?? null;
  const m = p.orient_matrix;
  // Rows as scripts write a matrix: the axes are its columns. All zero means none was given.
  const own = m && numbers(m.flat?.() ?? m).some(Boolean) ? ((r) => [0, 1, 2].map((c) => [r[0][c], r[1][c], r[2][c]]))(Array.isArray(m[0]) ? m : [m.slice(0, 3), m.slice(3, 6), m.slice(6, 9)]) : null;
  return {
    view, center: p.center_override ? numbers(p.center_override) : null, orientation: p.orient_type ?? 'GLOBAL', ...(own ? { axes: own } : {}),
    proportional: p.use_proportional_edit ? { enabled: true, falloff: p.proportional_edit_falloff, size: p.proportional_size, connected: p.use_proportional_connected, projected: p.use_proportional_projected } : null,
  };
}
const WHY = { fork: ['An edge loop must not branch', '엣지 루프가 갈라지면 안 됩니다'], wire: ['Needs edges with faces beside them', '옆에 면이 있는 엣지가 필요합니다'], edges: ['Select edges first', '먼저 엣지를 선택하세요'], locked: ['The strips are locked', '스트립이 잠겨 있습니다'] };
export const whyNot = (error) => WHY[error] ?? ['Nothing to transform is selected', '변형할 것이 선택되어 있지 않습니다'];

/** Runs one mode with numbers. */
function perform(ctx, mode, values, p, opts = {}) {
  const held = beginTransform(ctx.doc, mode, settingsFrom(ctx, p));
  if (held.error) return 'CANCELLED';
  held.apply(values, { ...opts, constraint: flagsOf(p.constraint_axis) });
  return undefined;
}

export function registerTransformOps(register) {
  const inView = (mode) => (ctx) => modeWorks(ctx.doc, mode);
  const op = (mode, props, values, opts = () => ({}), more = {}) => register({
    id: KINDS[mode].op, en: KINDS[mode].en, ko: KINDS[mode].ko, poll: inView(mode), props, transform: mode, exec: (ctx, p) => perform(ctx, mode, values(p), p, opts(p)), ...more,
  });
  const angle = (name, en, ko, def = 0) => ({ ...num(name, en, ko, def, undefined, undefined, 5), radians: true });
  const axis = (name, en, ko, def) => choice(name, en, ko, def, AXES);

  op('TRANSLATION', [vec('value', 'Move', '이동'), ...orientProps(), CONSTRAINT, ...PROPORTIONAL(), ...REST()], (p) => numbers(p.value), undefined, { icon: 'tool-move', key: 'G' });
  op('ROTATION', [num('angle', 'Angle', '각도', 0, undefined, undefined, 5), axis('axis', 'Axis', '축', 'Z'), ...orientProps(), CONSTRAINT, ...PROPORTIONAL(), ...REST()],
    (p) => [p.angle], (p) => ({ axis: p.axis, own: (flagsOf(p.constraint_axis) ?? []).some(Boolean) }), { icon: 'tool-rotate', key: 'R' });
  op('RESIZE', [vec('value', 'Scale', '크기', [1, 1, 1], 0.05), ...orientProps(), CONSTRAINT, ...PROPORTIONAL(), ...REST()], (p) => numbers(p.value), undefined, { icon: 'tool-scale', key: 'S' });
  register({
    id: 'transform.mirror', en: 'Mirror', ko: '미러', icon: 'mirror', key: 'Ctrl+M', poll: inView('MIRROR'), transform: 'MIRROR',
    props: [axis('axis', 'Axis', '축', 'X'), ...orientProps(), CONSTRAINT, ...REST()],
    exec: (ctx, p) => { const c = flagsOf(p.constraint_axis); if (!c?.some(Boolean)) p.constraint_axis = AXES.map((a) => a === p.axis); else if (c.filter(Boolean).length === 1) p.axis = AXES[c.indexOf(true)]; const r = perform(ctx, 'MIRROR', [0], p); p.constraint_axis = c?.filter(Boolean).length > 1 ? c : null; return r; },
  });
  op('TRACKBALL', [{ ...vec('value', 'Angles', '각도', [0, 0], 5), radians: true }, ...PROPORTIONAL(), ...REST()], (p) => numbers(p.value), undefined, { icon: 'trackball', key: 'R R' });
  op('SHEAR', [num('value', 'Offset', '기울기', 0, undefined, undefined, 0.05), axis('orient_axis', 'Axis', '축', 'Z'), axis('orient_axis_ortho', 'Axis Ortho', '기우는 축', 'X'), ...orientProps(), ...PROPORTIONAL(), ...REST()],
    (p) => [p.value], (p) => ({ axis: p.orient_axis, ortho: p.orient_axis_ortho === p.orient_axis ? AXES[(AXES.indexOf(p.orient_axis) + 1) % 3] : p.orient_axis_ortho }), { icon: 'shear', key: 'Shift+Ctrl+Alt+S' });
  op('TOSPHERE', [num('value', 'Factor', '비율', 0, 0, 1, 0.05), ...PROPORTIONAL(), ...REST()], (p) => [p.value], undefined, { icon: 'to-sphere', key: 'Shift+Alt+S' });
  op('PUSHPULL', [num('value', 'Distance', '거리', 0, undefined, undefined, 0.05), ...PROPORTIONAL(), CONSTRAINT, ...REST()], (p) => [p.value], undefined, { icon: 'push-pull' });
  op('BEND', [{ ...vec('value', 'Angle', '각도', [0], 5), radians: true }, num('stretch', 'Stretch', '늘임', 1, 0.001, undefined, 0.05), any('bend_to'), any('bend_normal'), bool('use_clamp', 'Clamp', '범위 안에서만', true), ...PROPORTIONAL(), ...REST()],
    (p) => [...numbers(p.value).slice(0, 1), p.stretch], (p) => ({ to: p.bend_to, normal: p.bend_normal, clamp: p.use_clamp }), { icon: 'bend', key: 'Shift+W' });
  op('SHRINKFATTEN', [num('value', 'Offset', '거리', 0, undefined, undefined, 0.01), bool('use_even_offset', 'Offset Even', '두께 고르게', false), ...PROPORTIONAL(), ...REST()], (p) => [p.value], (p) => ({ even: p.use_even_offset }), { icon: 'shrink-fatten', key: 'Alt+S' });
  op('TILT', [angle('value', 'Angle', '각도'), ...PROPORTIONAL(), ...REST()], (p) => [p.value], undefined, { icon: 'tilt', key: 'Ctrl+T' });
  op('BONE_SIZE', [vec('value', 'Display Size', '표시 크기', [1, 1, 1], 0.05), ...orientProps(), CONSTRAINT, ...REST()], (p) => numbers(p.value), undefined, { icon: 'bone-bendy', key: 'Ctrl+Alt+S' });
  op('NORMAL_ROTATION', [angle('value', 'Angle', '각도'), axis('orient_axis', 'Axis', '축', 'Z'), ...orientProps(), CONSTRAINT, ...REST()], (p) => [-p.value], (p) => ({ axis: p.orient_axis }), { icon: 'normals', key: 'R N' });

  const FACTOR = (lo = -1) => num('value', 'Factor', '비율', 0, lo, 1, 0.05);
  op('CREASE', [FACTOR(), ...REST()], (p) => [p.value], undefined, { icon: 'crease', key: 'Shift+E' });
  op('VERTEX_CREASE', [FACTOR(), ...REST()], (p) => [p.value], undefined, { icon: 'crease' });
  op('BWEIGHT', [FACTOR(), ...REST()], (p) => [p.value], undefined, { icon: 'bevel-weight' });

  const slideProps = [FACTOR(), bool('use_even', 'Even', '고르게', false), { ...bool('flipped', 'Flipped', '반대쪽 기준', false), when: (p) => p.use_even }, bool('use_clamp', 'Clamp', '범위 안에서만', true), bool('correct_uv', 'Correct UVs', 'UV 맞추기', true)];
  const slideOp = (mode, extra, more) => register({
    id: KINDS[mode].op, en: KINDS[mode].en, ko: KINDS[mode].ko, transform: mode, poll: inView(mode), props: [...slideProps, ...extra, any('lead'), ...REST()], ...more,
    exec(ctx, p) {
      const held = beginTransform(ctx.doc, mode, settingsFrom(ctx, p));
      if (held.error) { ctx.warn?.(...whyNot(held.error)); return 'CANCELLED'; }
      const s = held.slide;
      if (p.lead != null && s.list.some((x) => x.v === p.lead)) s.lead = p.lead;
      for (const [v, w] of Object.entries(p.picks ?? {})) s.picks.set(Number(v), w);
      for (const l of p.turned ?? []) s.turned.add(l);
      held.apply([p.value], { even: p.use_even, flipped: p.flipped, clamp: p.use_clamp, uv: p.correct_uv });
      return undefined;
    },
  });
  slideOp('EDGESLIDE', [given('single_side', false), any('turned')], { icon: 'edge-slide', key: 'G G' });
  slideOp('VERTSLIDE', [any('picks')], { icon: 'vert-slide', key: 'Shift+V' });

  register({
    id: 'transform.seq_slide', en: KINDS.SEQSLIDE.en, ko: KINDS.SEQSLIDE.ko, icon: 'tool-move', transform: 'SEQSLIDE', poll: inView('SEQSLIDE'),
    props: [{ ...vec('value', 'Frames, Channels', '프레임, 채널', [0, 0], 1) }, choice('overlap', 'Where Strips Meet', '겹칠 때', 'SHUFFLE', ['SHUFFLE', 'OVERWRITE', 'EXPAND']), given('use_restore_handle_selection', false), given('view2d_edge_pan', false), ...REST()],
    exec: (ctx, p) => { const held = beginTransform(ctx.doc, 'SEQSLIDE', { overlap: p.overlap }); if (held.error) return 'CANCELLED'; held.apply(numbers(p.value)); return undefined; },
  });

  /** Any mode, by its name. */
  register({
    id: 'transform.transform', en: 'Transform', ko: '트랜스폼', icon: 'tool-transform', poll: (ctx) => ctx.doc.mode !== 'OBJECT' || ctx.doc.selected.length > 0,
    props: [choice('mode', 'Mode', '방식', 'TRANSLATION', Object.keys(KINDS)), { ...any('value', [0, 0, 0, 0]) }, axis('orient_axis', 'Axis', '축', 'Z'), given('orient_axis_ortho', 'X'), ...orientProps(), CONSTRAINT, ...PROPORTIONAL(), ...REST()],
    exec: (ctx, p) => {
      const v = numbers(p.value);
      const kind = KINDS[p.mode];
      // Scripts give angles in radians, turns the other way round, as the single operators do.
      const values = kind.unit === 'angle' ? v.slice(0, kind.start.length).map((a) => a / DEG) : v.slice(0, kind.start.length);
      if (p.mode === 'ROTATION' || p.mode === 'NORMAL_ROTATION') values[0] = -values[0];
      return perform(ctx, p.mode, values, p, { axis: p.orient_axis, ortho: p.orient_axis_ortho });
    },
  });

  // ─────────────── orientations and pivots

  register({
    id: 'transform.select_orientation', en: 'Transform Orientation', ko: '트랜스폼 방향', icon: 'orientation', undo: false, props: [text('orientation', 'Orientation', '방향', 'GLOBAL')],
    exec: (ctx, p) => { if (!orientationNames(ctx.doc).includes(p.orientation)) return 'CANCELLED'; ctx.doc.orientation = p.orientation; return undefined; },
  });
  register({
    id: 'transform.create_orientation', en: 'Create Orientation', ko: '방향 만들기', icon: 'add', poll: (ctx) => Boolean(activeObject(ctx.doc)),
    props: [text('name', 'Name', '이름', ''), bool('use_view', 'Use View', '보는 방향으로', false), bool('use', 'Use After Creation', '만든 뒤 사용', false), bool('overwrite', 'Overwrite Previous', '같은 이름 덮어쓰기', false), any('view')],
    exec(ctx, p) {
      const { doc } = ctx;
      const obj = activeObject(doc);
      const view = p.view ?? ctx.viewAxes?.() ?? null;
      const axes = p.use_view ? orientationAxes(doc, 'VIEW', { view }) : doc.mode === 'OBJECT' ? orientationAxes(doc, 'LOCAL') : ['EDIT', 'POSE'].includes(doc.mode) ? orientationAxes(doc, 'NORMAL', { view }) : null;
      if (!axes) return 'CANCELLED';
      const pick = { vert: ['Vertex', '꼭짓점'], edge: ['Edge', '엣지'], face: ['Face', '면'] }[obj.data?.selMode];
      const base = p.name.trim() || (p.use_view ? 'View' : doc.mode === 'OBJECT' ? obj.name : pick?.[0] ?? (obj.type === 'ARMATURE' ? 'Bone' : 'Element'));
      const list = doc.orientations ?? [];
      const name = p.overwrite && !ORIENTATIONS.includes(base) ? base : freeName([...ORIENTATIONS, ...list.map((o) => o.name)], base);
      doc.orientations = [...list.filter((o) => o.name !== name), { name, axes: axes.map((a) => a.map((v) => +v.toFixed(9))) }];
      if (p.use) doc.orientation = name;
      p.name = name;
      return undefined;
    },
  });
  register({
    id: 'transform.delete_orientation', en: 'Delete Orientation', ko: '방향 삭제', icon: 'delete', poll: (ctx) => (ctx.doc.orientations ?? []).some((o) => o.name === ctx.doc.orientation),
    exec: (ctx) => { const { doc } = ctx; doc.orientations = doc.orientations.filter((o) => o.name !== doc.orientation); doc.orientation = 'GLOBAL'; },
  });
  register({ id: 'transform.pivot_point_set', en: 'Pivot Point', ko: '중심점', icon: 'pivot', undo: false, props: [choice('pivot', 'Pivot', '중심점', 'MEDIAN_POINT', PIVOTS)], exec: (ctx, p) => { ctx.doc.pivot = p.pivot; } });
  register({ id: 'transform.locations_only', en: 'Only Locations', ko: '위치만 변형', icon: 'tool-move', undo: false, exec: (ctx) => { ctx.doc.transformLocationsOnly = !ctx.doc.transformLocationsOnly; } });

  // ─────────────── shaking and bending vertices

  const meshEdit = (ctx) => ctx.doc.mode === 'EDIT' && Boolean(activeObject(ctx.doc));
  register({
    id: 'transform.vertex_random', en: 'Randomize', ko: '무작위 이동', icon: 'randomize', poll: (ctx) => meshEdit(ctx) && modeWorks(ctx.doc, 'TRANSLATION'),
    props: [num('offset', 'Amount', '양', 0, -10, 10, 0.01), num('uniform', 'Uniform', '균일', 0, 0, 1, 0.05), num('normal', 'Normal', '노멀 방향', 0, 0, 1, 0.05), int('seed', 'Random Seed', '난수 시드', 0, 0, 10000), given('wait_for_input', true)],
    exec(ctx, p) {
      const x = gather(ctx.doc);
      if (!x?.count) return 'CANCELLED';
      const roll = randomOf(p.seed);
      const normals = x.kind === 'verts' ? cornerNormals(x.obj.data) : null;
      const inv = x.inv ?? new Matrix4();
      const out = new Map();
      // In the order of the vertices, whatever order they were picked in.
      const order = x.kind === 'verts' ? x.ids.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]) : x.from.map((_, i) => [i, i]);
      for (const [v, i] of order) {
        const t = Math.max(0, p.uniform + (1 - p.uniform) * roll());
        let way = unitVector(roll);
        // Towards the normal or straight against it, whichever is nearer.
        if (normals && p.normal > 0) { const n = normals[v]; const side = way[0] * n[0] + way[1] * n[1] + way[2] * n[2] < 0 ? -1 : 1; way = towards(way, n.map((c) => c * side), p.normal); }
        const at = new Vector3(...x.from[i]).applyMatrix4(inv);
        out.set(i, at.addScaledVector(new Vector3(...way), p.offset * t).applyMatrix4(x.world ?? new Matrix4()).toArray());
      }
      x.put((i) => out.get(i) ?? null);
      return undefined;
    },
  });
  register({
    id: 'transform.vertex_warp', en: 'Warp', ko: '둥글게 감기', icon: 'warp', poll: (ctx) => meshEdit(ctx) && modeWorks(ctx.doc, 'TRANSLATION'),
    props: [{ ...num('warp_angle', 'Warp Angle', '감는 각도', 360, undefined, undefined, 5), radians: true }, { ...num('offset_angle', 'Offset Angle', '시작 각도', 0, undefined, undefined, 5), radians: true }, num('min', 'Min', '최소', null, -100, 100), num('max', 'Max', '최대', null, -100, 100), any('viewmat'), any('center')],
    exec(ctx, p) {
      const x = gather(ctx.doc);
      if (!x?.count) return 'CANCELLED';
      const rows = p.viewmat && numbers(p.viewmat.flat?.() ?? p.viewmat).some(Boolean) ? numbers(p.viewmat.flat?.() ?? p.viewmat) : null;
      const view = rows ? [0, 1, 2].map((r) => rows.slice(r * 4, r * 4 + 3)) : p.view ?? ctx.viewAxes?.() ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
      p.viewmat ??= [...view.flatMap((a) => [...a, 0]), 0, 0, 0, 1];
      p.center ??= [...ctx.doc.cursor];
      const center = numbers(p.center);
      const off = p.offset_angle * DEG;
      const [c, s] = [Math.cos(off), Math.sin(off)];
      const flat = x.from.map((q) => { const r = q.map((v, k) => v - center[k]); const v = view.map((a) => a[0] * r[0] + a[1] * r[1] + a[2] * r[2]); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; });
      const across = flat.slice(0, x.count).map((v) => v[0]);
      p.min ??= Math.min(...across);
      p.max ??= Math.max(...across);
      if (!(p.max - p.min > 1e-12)) return 'CANCELLED';
      const mid = (p.min + p.max) / 2;
      x.put((i) => {
        const [a, b, z] = flat[i];
        const on = Math.max(p.min, Math.min(p.max, a));
        const t = (-p.warp_angle * DEG * (on - mid)) / (p.max - p.min);
        const [ct, st] = [Math.cos(t), Math.sin(t)];
        const [u, w] = [(a - on) * ct - b * st, (a - on) * st + b * ct];
        const v = [u * c + w * s, -u * s + w * c, z];
        return [0, 1, 2].map((k) => center[k] + view[0][k] * v[0] + view[1][k] * v[1] + view[2][k] * v[2]);
      });
      return undefined;
    },
  });

  // ─────────────── snapping the selection and the cursor

  const snapPoll = (ctx) => Boolean(gatherable(ctx.doc));
  const snapAll = (id, en, ko, icon, props, place) => register({
    id: `view3d.${id}`, en, ko, icon, poll: snapPoll, props,
    exec(ctx, p) {
      const x = startTransform(ctx.doc, { pivot: 'MEDIAN_POINT', proportional: null, orientation: 'GLOBAL' });
      if (!x) return 'CANCELLED';
      const to = place(ctx, p, x);
      if (!to) return 'CANCELLED';
      x.put((i) => (i < x.count ? to(x.from[i]) : null));
      return undefined;
    },
  });
  const spread = (ctx) => (ctx.doc.mode === 'OBJECT' && ctx.doc.pivot === 'INDIVIDUAL_ORIGINS');
  snapAll('snap_selected_to_cursor', 'Selection to Cursor', '선택을 커서로', 'snap-to-cursor', [bool('use_offset', 'Keep Offset', '서로의 간격 유지', false), bool('use_rotation', 'Rotation', '회전도 맞추기', false)], (ctx, p, x) => {
    const to = ctx.doc.cursor;
    if (p.use_rotation && x.kind === 'objects') beginTransform(ctx.doc, 'ALIGN', { orientation: 'CURSOR' }).apply();
    if (!p.use_offset || spread(ctx)) return () => [...to];
    const from = pivotOf(ctx.doc, x, ctx.doc.pivot === 'CURSOR' ? 'MEDIAN_POINT' : ctx.doc.pivot ?? 'MEDIAN_POINT');
    return (q) => q.map((v, k) => v + to[k] - from[k]);
  });
  snapAll('snap_selected_to_active', 'Selection to Active', '선택을 활성으로', 'snap-to-active', [], (ctx, p, x) => { const to = x.active; return to && (() => [...to]); });
  snapAll('snap_selected_to_grid', 'Selection to Grid', '선택을 격자로', 'snap-to-grid', [given('grid', 1)], (ctx, p) => (q) => q.map((v) => Math.round(v / p.grid) * p.grid));
  const cursorOp = (id, en, ko, icon, props, exec, poll) => register({ id: `view3d.${id}`, en, ko, icon, props, poll, exec });
  cursorOp('snap_cursor_to_center', 'Cursor to World Origin', '커서를 월드 원점으로', 'cursor-to-center', [], (ctx) => { ctx.doc.cursor = [0, 0, 0]; delete ctx.doc.cursorRotation; });
  cursorOp('snap_cursor_to_selected', 'Cursor to Selected', '커서를 선택으로', 'cursor-to-selected', [], (ctx) => {
    const { doc } = ctx;
    const x = gather(doc);
    const p = x ? pivotOf(doc, x, doc.pivot === 'BOUNDING_BOX_CENTER' ? doc.pivot : 'MEDIAN_POINT') : null;
    if (!p) return 'CANCELLED';
    doc.cursor = p;
    return undefined;
  }, snapPoll);
  cursorOp('snap_cursor_to_active', 'Cursor to Active', '커서를 활성으로', 'cursor-to-active', [], (ctx) => {
    const { doc } = ctx;
    const obj = activeObject(doc);
    const x = doc.mode === 'OBJECT' ? null : gather(doc);
    const to = doc.mode === 'OBJECT' ? worldMatrix(doc, obj).elements.slice(12, 15) : x?.active;
    if (!to) return 'CANCELLED';
    doc.cursor = [...to];
    return undefined;
  }, (ctx) => Boolean(activeObject(ctx.doc)));
  cursorOp('snap_cursor_to_grid', 'Cursor to Grid', '커서를 격자로', 'cursor-to-grid', [given('grid', 1)], (ctx, p) => { ctx.doc.cursor = ctx.doc.cursor.map((v) => Math.round(v / p.grid) * p.grid + 0); });

}
const gatherable = (doc) => (doc.mode === 'OBJECT' ? doc.selected.length : ['EDIT', 'POSE'].includes(doc.mode) && modeWorks(doc, 'TRANSLATION'));

// ─────────────── the numbers of chance behind Randomize

/** A 48-bit linear congruential generator: the same seed shakes the same way everywhere. */
function randomOf(seed) {
  let x = (BigInt(seed >>> 0) << 16n) | 0x330en;
  const mask = (1n << 48n) - 1n;
  return () => { x = (x * 0x5deece66dn + 0xbn) & mask; return Number(x >> 17n) / 0x80000000; };
}
const unitVector = (roll) => { const z = 2 * roll() - 1; const r2 = 1 - z * z; if (!(r2 > 0)) return [0, 0, z]; const a = 2 * Math.PI * roll(); const r = Math.sqrt(r2); return [r * Math.cos(a), r * Math.sin(a), z]; };
/** From one direction towards another along the arc between them. */
function towards(a, b, t) {
  const cos = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const w = Math.acos(cos);
  if (Math.sin(w) < 1e-6) return a.map((v, k) => v + (b[k] - v) * t);
  return a.map((v, k) => (Math.sin((1 - t) * w) * v + Math.sin(t * w) * b[k]) / Math.sin(w));
}

// ─────────────── the same settings for scripts

/** scene.tool_settings, as far as transforming goes: reads and writes the document. */
export function toolSettingsOf(doc) {
  const prop = () => (doc.proportional = { enabled: false, size: 1, falloff: 'SMOOTH', connected: false, ...doc.proportional });
  const link = (key, get, set) => [key, { enumerable: true, get, set }];
  return Object.defineProperties({ use_keyframe_insert_auto: false }, Object.fromEntries([
    link('use_snap', () => Boolean(doc.snap?.enabled), (v) => { doc.snap = { target: 'INCREMENT', ...doc.snap, enabled: Boolean(v) }; }),
    link('use_proportional_edit', () => prop().enabled, (v) => { prop().enabled = Boolean(v); }),
    link('use_proportional_edit_objects', () => Boolean(prop().objects), (v) => { prop().objects = Boolean(v); }),
    link('use_proportional_connected', () => Boolean(prop().connected), (v) => { prop().connected = Boolean(v); }),
    link('use_proportional_projected', () => Boolean(prop().projected), (v) => { prop().projected = Boolean(v); }),
    link('proportional_edit_falloff', () => prop().falloff, (v) => { if (FALLOFFS.includes(v)) prop().falloff = v; }),
    link('proportional_size', () => prop().size, (v) => { prop().size = Number(v); }),
    link('use_uv_select_sync', () => Boolean(doc.uvSync), (v) => { doc.uvSync = Boolean(v); }),
    link('use_edge_path_live_unwrap', () => Boolean(doc.liveUnwrap), (v) => { doc.liveUnwrap = Boolean(v); }),
    link('transform_pivot_point', () => doc.pivot ?? 'MEDIAN_POINT', (v) => { if (PIVOTS.includes(v)) doc.pivot = v; }),
    link('use_transform_pivot_point_align', () => Boolean(doc.transformLocationsOnly), (v) => { doc.transformLocationsOnly = Boolean(v); }),
  ]));
}
/** scene.transform_orientation_slots: one slot that all tools share. */
export const orientationSlotsOf = (doc) => [Object.defineProperties({ use: true }, { type: { enumerable: true, get: () => doc.orientation ?? 'GLOBAL', set: (v) => { if (orientationNames(doc).includes(v)) doc.orientation = v; } } })];
