// The operators of sculpting that work on the whole surface or on what a box, loop or line on the screen takes in: masks, face sets, hiding,
// filters, growing from a point, cutting and trimming. The work itself is in sculptkit.js and gestures.js. Names of settings are the ones scripts use.
// When one cannot do its work it throws, and leaves the reason in both languages in ctx.problem for the interface.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { AutoMask, usesAutomask } from './automask.js';
import { booleanMesh } from './boolean.js';
import { AUTOMASK_KEYS, BRUSH_SETTINGS, activeBrush, modeValue, modeValues, setBrushValue, setModeValue } from './brushes.js';
import { ClothSheet } from './clothsheet.js';
import { IndexSet } from './indexset.js';
import { activeObject, addObject, worldMatrix } from './doc.js';
import { gestureArea, gestureMirrors, gestureSolid, facesInArea, projectToLine, vertsInArea } from './gestures.js';
import { collidersFor, multiresOf, plainLevel, takeUp, viewFor, withLive } from './livework.js';
import { cloneMesh, compact, createMesh, edgeMap, filterFaces, selectNone, selectedFaces } from './mesh.js';
import { fillHoles } from './meshfill.js';
import { symmetrize } from './meshform.js';
import { mergeByDistance, triangulateFaces } from './meshops.js';
import { createModifier } from './modifiers.js';
import { surfaceIndex } from './modifiers-more.js';
import * as kit from './sculptkit.js';

const PROBLEMS = {
  MULTIRES: ['Not while a Multiresolution modifier is on', '멀티레졸루션 모디파이어가 켜져 있을 때는 할 수 없습니다'],
  NO_MASK: ['There is no mask', '마스크가 없습니다'],
  NOTHING: ['Nothing is masked beyond the threshold', '기준보다 많이 마스크된 면이 없습니다'],
  EVERYTHING: ['That would leave no faces at all', '남는 면이 하나도 없게 됩니다'],
  NO_SET: ['No face has that face set', '그 면 세트를 가진 면이 없습니다'],
  MISS: ['That place is not on the surface', '그곳은 표면 위가 아닙니다'],
  AREA: ['Draw the shape first', '먼저 모양을 그리세요'],
  SOLID: ['No solid can be made of that shape', '그 모양으로는 입체를 만들 수 없습니다'],
  LEVELS: ['This filter needs a Multiresolution modifier', '이 필터는 멀티레졸루션 모디파이어가 있어야 합니다'],
};
export const failWith = (problems) => (ctx, code) => { const [en, ko] = problems[code]; ctx.problem = { code, en, ko }; throw new Error(en); };
const fail = failWith(PROBLEMS);

export const sculpting = (ctx) => ctx.doc.mode === 'SCULPT' && activeObject(ctx.doc)?.type === 'MESH';
/** The mirrored copies a tool works on in a mode. */
export const mirrorsOf = (doc, mode = 'SCULPT') => gestureMirrors(modeValues(doc, mode));

/** The place on the surface under a point of the screen given as scripts give it, from the bottom left: { point, normal, triangle, vertex } or null. */
export function surfaceUnder(live, view, [x, y]) {
  const { origin, direction } = view.ray(x, view.height - y);
  const hit = live.raycast(origin, direction);
  if (!hit) return null;
  const { pos, tri } = live;
  const corners = [0, 1, 2].map((k) => tri[hit.triangle * 3 + k]);
  const far = (v) => (pos[v * 3] - hit.point[0]) ** 2 + (pos[v * 3 + 1] - hit.point[1]) ** 2 + (pos[v * 3 + 2] - hit.point[2]) ** 2;
  return { ...hit, vertex: corners.reduce((a, b) => (far(b) < far(a) ? b : a)) };
}

/** What the auto-masking of the mode leaves of each vertex, or null when none is on. */
export function autoOf(doc, live, view, hit = null) {
  const mode = modeValues(doc, 'SCULPT');
  const values = Object.fromEntries(AUTOMASK_KEYS.map((key) => [key, mode[key]]));
  if (!usesAutomask(values)) return null;
  const mask = new AutoMask(live, values, { at: hit, view });
  return (v) => mask.factor(v);
}

/** The axes a filter leaves things along: three rows in the object's space, or null for its own. */
export function filterBasis(doc, obj, orientation, view) {
  if (orientation === 'LOCAL') return null;
  if (orientation === 'VIEW') {
    const z = new Vector3(...view.toward).normalize();
    const { direction } = view.ray(view.width / 2, view.height / 2);
    const [a, b] = [view.onPlane(view.width / 2, view.height / 2, direction), view.onPlane(view.width / 2 + 10, view.height / 2, direction)];
    const x = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    return [x.toArray(), new Vector3().crossVectors(z, x).normalize().toArray(), z.toArray()];
  }
  const turn = new Quaternion();
  worldMatrix(doc, obj).decompose(new Vector3(), turn, new Vector3());
  turn.invert();
  return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => new Vector3(...axis).applyQuaternion(turn).toArray());
}

/** Which way is down for an object, in its own space. */
export function gravityIn(doc, obj) {
  const of = modeValue(doc, 'SCULPT', 'gravityObject');
  const by = of ? doc.objects.find((o) => o.id === of) : null;
  const down = new Vector3(0, 0, -1);
  if (by) down.transformDirection(worldMatrix(doc, by));
  return down.transformDirection(worldMatrix(doc, obj).clone().invert()).toArray();
}

/** A cloth filter: the whole surface as a sheet, pushed the same way everywhere. step(strength) goes on from where it is. */
export class ClothFilter {
  constructor(live, type, { axes = ['X', 'Y', 'Z'], basis = null, mass = 1, damping = 0, down = [0, 0, -1], set = null, middle = null, colliders = [], auto = null } = {}) {
    Object.assign(this, { live, type, basis, down, colliders });
    this.free = ['X', 'Y', 'Z'].map((k) => axes.includes(k));
    this.orig = live.pos.slice();
    this.mass = mass;
    this.damping = damping;
    const sets = set != null && live.sets ? kit.trisTouching(live, () => true) && ((v) => kit.trisAt(live, v).some((t) => live.sets[t] === set)) : null;
    this.part = (v) => (live.vertGone[v] || live.hideV[v] || (sets && !sets(v)) ? 0 : (live.mask ? 1 - (live.mask[v] ?? 0) : 1) * (auto ? auto(v) : 1));
    this.middle = middle ?? [0, 1, 2].map((k) => (live.box[k] + live.box[k + 3]) / 2);
    this.start();
  }

  start() {
    const { live } = this;
    this.sheet = new ClothSheet(live, { mass: this.mass, damping: this.damping, colliders: this.colliders });
    const all = [];
    for (let v = 0; v < live.vertCount; v++) if (!live.vertGone[v]) all.push(v);
    this.sheet.take(all, this.part);
  }

  step(strength) {
    const { live, sheet, type, down, middle } = this;
    const { pos, normals } = live;
    for (const v of sheet.active) {
      if (!sheet.free[v]) continue;
      const o = v * 3;
      const away = [pos[o] - middle[0], pos[o + 1] - middle[1], pos[o + 2] - middle[2]];
      let d = [0, 0, 0];
      if (type === 'GRAVITY') d = down.map((c) => c * strength);
      else if (type === 'INFLATE') d = [0, 1, 2].map((k) => normals[o + k] * strength);
      else if (type === 'PINCH') { const l = Math.hypot(...away) || 1; d = away.map((c) => (-c / l) * strength); } else if (type === 'SCALE') d = away.map((c) => c * strength);
      d = kit.alongAxes(d, this.free, this.basis);
      sheet.push(v, d[0], d[1], d[2]);
    }
    if (type === 'EXPAND') for (const v of sheet.active) if (sheet.free[v]) sheet.stretch(v, strength * 0.01 * sheet.free[v]);
    sheet.step();
    const moved = new IndexSet(live.vertCount);
    sheet.show(moved);
    live.settle(moved);
  }

  reset() { kit.putBack(this.live, this.orig); this.start(); }
}

/** A part of a mesh as a mesh of its own. */
function partOf(mesh, keep) {
  const out = cloneMesh(mesh);
  filterFaces(out, keep);
  out.loose = [];
  compact(out);
  return out;
}

/** Closes every opening with triangles, as faces that go on from their surroundings. */
function closeHoles(mesh) {
  const { selV, selF, selE } = mesh;
  mesh.selV = mesh.verts.map((_, i) => i);
  mesh.selF = mesh.faces.map((_, i) => i);
  delete mesh.selE;
  const before = mesh.faces.length;
  fillHoles(mesh, 0);
  mesh.selF = mesh.faces.flatMap((_, f) => (f >= before ? [f] : []));
  mesh.selV = [...new Set(mesh.selF.flatMap((f) => mesh.faces[f]))];
  delete mesh.selE;
  if (mesh.faces.length > before) triangulateFaces(mesh);
  Object.assign(mesh, { selV, selF });
  if (selE) mesh.selE = selE; else delete mesh.selE;
}

/** Cut-out surface made ready: a second line of faces along its border, smoothed, and laid back on the surface it came from. */
export function finishExtract(mesh, source, { loop = true, smooth = 4, wrap = true } = {}) {
  if (loop) {
    const inner = mesh.verts.length;
    const twin = new Map();
    const edges = [...edgeMap(mesh).values()].filter((e) => e.faces.length === 1);
    const twinOf = (v) => {
      if (!twin.has(v)) {
        twin.set(v, mesh.verts.length);
        mesh.verts.push([...mesh.verts[v]]);
        mesh.colors?.push([...mesh.colors[v]]);
        mesh.mask?.push(mesh.mask[v] ?? 0);
        for (const g of mesh.vgroups ?? []) if (g.w[v] != null) g.w[twin.get(v)] = g.w[v];
        for (const key of mesh.shapeKeys ?? []) key.verts.push([...key.verts[v]]);
      }
      return twin.get(v);
    };
    for (const e of edges) {
      const f = e.faces[0];
      const face = mesh.faces[f];
      const at = face.indexOf(e.a);
      const [i, j] = face[(at + 1) % face.length] === e.b ? [at, (at + 1) % face.length] : [(at + face.length - 1) % face.length, at];
      const [a, b] = [face[i], face[j]];
      mesh.faces.push([b, a, twinOf(a), twinOf(b)]);
      if (mesh.uvs) { const uv = mesh.uvs[f]; mesh.uvs.push(uv ? [[...uv[j]], [...uv[i]], [...uv[i]], [...uv[j]]] : null); }
      mesh.faceMat?.push(mesh.faceMat[f] ?? 0);
      mesh.faceSets?.push(mesh.faceSets[f] ?? 1);
    }
    delete mesh.cornerNormals;
    const ring = mesh.verts.map(() => new Set());
    for (const face of mesh.faces) face.forEach((v, i) => { const w = face[(i + 1) % face.length]; ring[v].add(w); ring[w].add(v); });
    const pass = (from, to, factor) => {
      const was = mesh.verts;
      mesh.verts = was.map((p, v) => {
        if (v < from || v >= to || !ring[v].size) return p;
        const m = [0, 0, 0];
        for (const w of ring[v]) for (let k = 0; k < 3; k++) m[k] += was[w][k] / ring[v].size;
        return p.map((c, k) => c + (m[k] - c) * factor);
      });
    };
    // The inside settles three times as often as the new border, which follows half-way.
    for (let r = 0; r < smooth; r++) { for (let k = 0; k < 3; k++) pass(0, inner, 1); pass(inner, mesh.verts.length, 0.5); }
    if (wrap && smooth) { const nearest = surfaceIndex(source); mesh.verts = mesh.verts.map((p) => [...nearest(p).point]); }
  }
  return mesh;
}

/** A new object of a part of another one's mesh, next to it and with its materials. */
function newPart(ctx, obj, mesh, name) {
  const { location, rotation, scale, rotationMode, quaternion, parent, collection, materials } = obj;
  return addObject(ctx.doc, structuredClone({ type: 'MESH', name, data: mesh, location, rotation, scale, rotationMode, ...(quaternion ? { quaternion } : {}), parent, collection, materials }));
}

const loops = (mesh) => { delete mesh.mask; delete mesh.hideV; delete mesh.hideF; delete mesh.hideE; delete mesh.persistent; return mesh; };

export function registerSculptOps(register, { num, int, bool, choice, flags, deg, hidden, getOp }) {
  const op = (id, en, ko, icon, props, exec, extra = {}) => register({ id, en, ko, icon, props, category: 'sculpt', poll: sculpting, ...extra, exec: (ctx, p) => { ctx.problem = null; return exec(ctx, p, activeObject(ctx.doc)); } });
  const plain = (ctx, obj) => { if (multiresOf(obj)) fail(ctx, 'MULTIRES'); };
  const held = (ctx, obj, fn) => { const r = withLive(ctx, obj, fn); return r === 'CANCELLED' ? r : undefined; };
  const any = (name, def = null) => hidden(name, def);

  // ─────────────── shapes drawn on the screen

  const FRONT = bool('use_front_faces_only', 'Front Faces Only', '앞면만');
  const at = (...names) => names.map((name) => hidden(name, 0, 'int'));
  const SHAPES = {
    BOX: ['box', [...at('xmin', 'xmax', 'ymin', 'ymax'), hidden('wait_for_input', true, 'bool')]],
    LASSO: ['lasso', [any('path', []), bool('use_smooth_stroke', 'Stabilize Stroke', '스트로크 안정화'), num('smooth_stroke_factor', 'Smooth Stroke Factor', '안정화 정도', 0.75, 0.5, 0.99, 0.01), int('smooth_stroke_radius', 'Smooth Stroke Radius', '안정화 반지름', 35, 10, 200)]],
    LINE: ['line', [...at('xstart', 'xend', 'ystart', 'yend'), bool('flip', 'Flip', '뒤집기'), hidden('cursor', 5, 'int'), bool('use_limit_to_segment', 'Limit to Segment', '선분 범위로 제한')]],
    POLYLINE: ['polyline', [any('path', [])]],
  };
  const KO = { box: '상자', lasso: '올가미', line: '선', polyline: '다각형' };
  const EN = { box: 'Box', lasso: 'Lasso', line: 'Line', polyline: 'Polyline' };
  /** One operator for each shape: `make(shape, kind)` gives [id, English, Korean], `work(ctx, p, obj, area, view)` does it. */
  const gesture = (make, icon, props, work, { front = true, kinds = Object.keys(SHAPES), poll = sculpting } = {}) => {
    for (const kind of kinds) {
      const [name, shape] = SHAPES[kind];
      const [id, en, ko] = make(name);
      op(id, `${en}`.replace('%', EN[name]), ko.replace('%', KO[name]), icon, [...shape, ...(front ? [FRONT] : []), ...props], (ctx, p, obj) => {
        const view = viewFor(ctx, obj);
        const area = gestureArea(kind === 'POLYLINE' ? 'LASSO' : kind, { ...p, limit: p.use_limit_to_segment }, view.height);
        if (!area) fail(ctx, 'AREA');
        return work(ctx, p, obj, area, view);
      }, { gesture: kind, poll });
    }
  };
  const inside = (ctx, obj, live, view, area, front, find) => find(live.mesh, view, area, { front, mirrors: mirrorsOf(ctx.doc) });
  const paints = (ctx) => ['SCULPT', 'VERTEX_PAINT', 'WEIGHT_PAINT', 'TEXTURE_PAINT'].includes(ctx.doc.mode) && activeObject(ctx.doc)?.type === 'MESH';

  // ─────────────── masks

  const MASK_MODE = choice('mode', 'Mode', '방식', 'VALUE', ['VALUE', 'VALUE_INVERSE', 'INVERT']);
  const setMask = (live, p, test) => {
    live.mask ??= new Array(live.vertCount).fill(0);
    const to = { VALUE: () => p.value, VALUE_INVERSE: () => 1 - p.value, INVERT: (m) => 1 - m }[p.mode];
    let n = 0;
    for (let v = 0; v < live.vertCount; v++) if (!live.vertGone[v] && !live.hideV[v] && test(v)) { live.mask[v] = to(live.mask[v]); n++; }
    live.maskChanged = true;
    return n ? undefined : 'CANCELLED';
  };
  gesture((s) => [`paint.mask_${s}_gesture`, 'Mask %', '% 마스크'], 'mask', [MASK_MODE, { ...num('value', 'Value', '값', 1, 0, 1, 0.05), when: (p) => p.mode !== 'INVERT' }],
    (ctx, p, obj, area, view) => held(ctx, obj, (live) => { const hit = inside(ctx, obj, live, view, area, p.use_front_faces_only, vertsInArea); return setMask(live, p, (v) => hit[v]); }));
  op('paint.mask_flood_fill', 'Mask Flood Fill', '마스크 전체 채우기', 'mask', [MASK_MODE, { ...num('value', 'Value', '값', 0, 0, 1, 0.05), when: (p) => p.mode !== 'INVERT' }], (ctx, p, obj) => held(ctx, obj, (live) => setMask(live, p, () => true)));

  const AUTO_ROUNDS = [{ ...int('iterations', 'Iterations', '반복 수', 1, 1, 100), when: (p) => !p.auto_iteration_count }, bool('auto_iteration_count', 'Auto Iteration Count', '자동 반복 수', true)];
  const rounds = (live, p) => (p.auto_iteration_count ? kit.autoRounds(live) : p.iterations);
  op('sculpt.mask_filter', 'Mask Filter', '마스크 필터', 'mask', [choice('filter_type', 'Type', '종류', 'SMOOTH', kit.MASK_FILTERS), ...AUTO_ROUNDS], (ctx, p, obj) => held(ctx, obj, (live) => kit.filterMask(live, p.filter_type, rounds(live, p))));

  const MIX = [choice('mix_mode', 'Mode', '섞는 방식', 'MIX', kit.MASK_MIXES), num('mix_factor', 'Mix Factor', '섞는 정도', 1, 0, 1, 0.05), choice('settings_source', 'Settings', '설정', 'OPERATOR', ['OPERATOR', 'BRUSH', 'SCENE'])];
  const own = (p) => p.settings_source === 'OPERATOR';
  const source = (doc, p) => (p.settings_source === 'BRUSH' ? activeBrush(doc, 'SCULPT').values : modeValues(doc, 'SCULPT'));
  op('sculpt.mask_from_cavity', 'Mask From Cavity', '오목한 곳을 마스크로', 'mask', [...MIX, { ...num('factor', 'Factor', '정도', 0.5, 0, 1, 0.05), when: own }, { ...int('blur_steps', 'Blur', '흐리기', 2, 0, 25), when: own },
    { ...bool('use_curve', 'Custom Curve', '직접 정한 곡선'), when: own }, { ...any('curve', BRUSH_SETTINGS.autoCavityCurve.def), type: 'curve', en: 'Curve', ko: '곡선' }, { ...bool('invert', 'Cavity (Inverted)', '볼록한 곳'), when: own }], (ctx, p, obj) => held(ctx, obj, (live) => {
    const s = own(p) ? null : source(ctx.doc, p);
    const curve = s ? (s.autoCavityCurveOn ? s.autoCavityCurve : null) : p.use_curve ? p.curve : null;
    const value = kit.maskFromCavity(live, s ? { factor: s.autoCavityFactor, blur: s.autoCavityBlur, inverted: s.autoCavityInverted, curve } : { factor: p.factor, blur: p.blur_steps, inverted: p.invert, curve });
    kit.mixMask(live, value, p.mix_mode, p.mix_factor);
  }));
  op('sculpt.mask_from_boundary', 'Mask From Boundary', '경계를 마스크로', 'mask', [...MIX, { ...choice('boundary_mode', 'Boundary', '경계', 'MESH', ['MESH', 'FACE_SETS']), when: own }, { ...int('propagation_steps', 'Propagation Steps', '번지는 걸음 수', 1, 1, 20), when: own }], (ctx, p, obj) => held(ctx, obj, (live) => {
    const s = own(p) ? null : source(ctx.doc, p);
    const [sets, steps] = s ? [Boolean(s.autoSetBoundary && !s.autoBoundary), s.autoSteps] : [p.boundary_mode === 'FACE_SETS', p.propagation_steps];
    kit.mixMask(live, kit.maskFromBoundary(live, { sets, steps }), p.mix_mode, p.mix_factor);
  }));
  op('sculpt.mask_init', 'Random Mask', '무작위 마스크', 'mask', [choice('mode', 'Mode', '방식', 'RANDOM_PER_VERTEX', ['RANDOM_PER_VERTEX', 'RANDOM_PER_FACE_SET', 'RANDOM_PER_LOOSE_PART']), int('seed', 'Seed', '시드', 1, 0, 10000)], (ctx, p, obj) => held(ctx, obj, (live) => kit.randomMask(live, p.mode, p.seed)));
  op('sculpt.mask_by_color', 'Mask by Color', '색으로 마스크', 'mask', [bool('contiguous', 'Contiguous', '이어진 곳만'), bool('invert', 'Invert', '반전'), bool('preserve_previous_mask', 'Preserve Previous Mask', '이전 마스크 유지'), num('threshold', 'Threshold', '허용치', 0.35, 0, 1, 0.05), any('location', [0, 0])],
    (ctx, p, obj) => held(ctx, obj, (live) => {
      const hit = surfaceUnder(live, viewFor(ctx, obj), p.location);
      if (!hit) fail(ctx, 'MISS');
      kit.maskByColor(live, hit.vertex, { threshold: p.threshold, contiguous: p.contiguous, invert: p.invert, preserve: p.preserve_previous_mask });
    }), { picks: true });

  // ─────────────── face sets

  gesture((s) => [`sculpt.face_set_${s}_gesture`, 'Face Set %', '% 면 세트'], 'face-sets', [], (ctx, p, obj, area, view) => held(ctx, obj, (live) => {
    const hit = inside(ctx, obj, live, view, area, p.use_front_faces_only, facesInArea);
    if (!hit.some(Boolean)) return 'CANCELLED';
    return kit.fillSets(live, (t) => hit[live.face[t]] && !live.hideT[t], kit.nextSet(live));
  }));
  op('sculpt.face_sets_create', 'Create Face Set', '면 세트 만들기', 'face-sets', [choice('mode', 'Mode', '방식', 'MASKED', ['MASKED', 'VISIBLE', 'ALL', 'SELECTION'])], (ctx, p, obj) => held(ctx, obj, (live, work) => {
    const set = kit.nextSet(live);
    if (p.mode === 'MASKED') { if (!live.mask) return 'CANCELLED'; return kit.fillSets(live, kit.trisTouching(live, (v) => live.mask[v] > 0.5), set); }
    if (p.mode === 'ALL') return kit.fillSets(live, () => true, set);
    if (p.mode === 'SELECTION') { if (work.multires) fail(ctx, 'MULTIRES'); const chosen = new Set(selectedFaces(obj.data)); return chosen.size ? kit.fillSets(live, (t) => chosen.has(live.face[t]), set) : 'CANCELLED'; }
    // When everything shows there is nothing to tell apart: one set again.
    return live.hideT.some(Boolean) ? kit.fillSets(live, (t) => !live.hideT[t], set) : kit.fillSets(live, () => true, 1);
  }));
  op('sculpt.face_sets_init', 'Initialize Face Sets', '면 세트 초기화', 'face-sets', [choice('mode', 'Mode', '기준', 'LOOSE_PARTS', ['LOOSE_PARTS', 'MATERIALS', 'NORMALS', 'UV_SEAMS', 'CREASES', 'BEVEL_WEIGHT', 'SHARP_EDGES', 'FACE_SET_BOUNDARIES']),
    { ...num('threshold', 'Threshold', '허용치', 0.5, 0, 1, 0.05), when: (p) => ['NORMALS', 'CREASES', 'BEVEL_WEIGHT'].includes(p.mode) }], (ctx, p, obj) => held(ctx, obj, (live, work) => {
    const marks = (kind) => { if (work.multires) fail(ctx, 'MULTIRES'); const list = obj.data.marks?.[kind] ?? {}; return (a, b) => Number(list[a < b ? `${a}_${b}` : `${b}_${a}`] ?? 0); };
    const sets = live.sets?.slice();
    const across = {
      LOOSE_PARTS: () => () => true,
      MATERIALS: () => (a, b, t, u) => !live.mat || live.mat[t] === live.mat[u],
      NORMALS: () => (a, b, t, u) => { const [m, n] = [live.triNormal(t), live.triNormal(u)]; return m[0] * n[0] + m[1] * n[1] + m[2] * n[2] > p.threshold; },
      UV_SEAMS: () => { const m = marks('seam'); return (a, b) => !m(a, b); },
      CREASES: () => { const m = marks('crease'); return (a, b) => m(a, b) < p.threshold || !m(a, b); },
      BEVEL_WEIGHT: () => { const m = marks('bevel'); return (a, b) => m(a, b) < p.threshold || !m(a, b); },
      SHARP_EDGES: () => { const m = marks('sharp'); return (a, b) => !m(a, b); },
      FACE_SET_BOUNDARIES: () => (a, b, t, u) => !sets || sets[t] === sets[u],
    }[p.mode]();
    kit.floodSets(live, across);
  }));
  op('sculpt.face_sets_randomize_colors', 'Randomize Face Set Colors', '면 세트 색 무작위로', 'color', [int('seed', 'Seed', '시드', 0, 0, 10000)], (ctx, p, obj) => { if (!obj.data.faceSets) return 'CANCELLED'; obj.data.faceSetSeed = p.seed || ((obj.data.faceSetSeed ?? 0) * 7 + 3) % 9973; return undefined; });

  const setHere = (p, live) => (p.active_face_set > 0 ? p.active_face_set : live.sets ? live.sets[0] : 1);
  op('sculpt.face_set_edit', 'Edit Face Set', '면 세트 편집', 'face-sets', [{ ...int('active_face_set', 'Active Face Set', '활성 면 세트', 1, 0), step: 1 }, choice('mode', 'Mode', '방식', 'GROW', ['GROW', 'SHRINK', 'DELETE_GEOMETRY', 'FAIR_POSITIONS', 'FAIR_TANGENCY']),
    { ...num('strength', 'Strength', '강도', 1, 0, 1, 0.05), when: (p) => p.mode.startsWith('FAIR') }, { ...bool('modify_hidden', 'Modify Hidden', '숨긴 것도 바꾸기'), when: (p) => p.mode === 'GROW' || p.mode === 'SHRINK' }], (ctx, p, obj) => {
    if (p.mode === 'DELETE_GEOMETRY') {
      plain(ctx, obj);
      const sets = obj.data.faceSets;
      const of = (f) => sets?.[f] ?? 1;
      if (!obj.data.faces.some((_, f) => of(f) === p.active_face_set)) fail(ctx, 'NO_SET');
      if (obj.data.faces.every((_, f) => of(f) === p.active_face_set)) fail(ctx, 'EVERYTHING');
      const mesh = cloneMesh(obj.data);
      filterFaces(mesh, (f) => of(f) !== p.active_face_set);
      obj.data = compact(mesh);
      return undefined;
    }
    return held(ctx, obj, (live) => {
      if (!live.sets && p.mode !== 'GROW' && p.mode !== 'SHRINK' && p.active_face_set !== 1) fail(ctx, 'NO_SET');
      if (p.mode === 'GROW' || p.mode === 'SHRINK') return kit.growSet(live, p.active_face_set, p.mode === 'GROW', p.modify_hidden);
      const to = kit.fair(live, kit.insideSet(live, p.active_face_set), p.mode === 'FAIR_POSITIONS' ? 1 : 2);
      if (!to.size) return 'CANCELLED';
      for (const [v, q] of to) for (let k = 0; k < 3; k++) { const o = v * 3 + k; live.pos[o] += (q[k] - live.pos[o]) * p.strength * (live.mask ? 1 - (live.mask[v] ?? 0) : 1); }
      return live.settle(new Set(to.keys()));
    });
  }, { picks: 'SET' });
  op('sculpt.face_set_change_visibility', 'Face Sets Visibility', '면 세트 보이기/숨기기', 'eye', [choice('mode', 'Mode', '방식', 'TOGGLE', ['TOGGLE', 'SHOW_ACTIVE', 'HIDE_ACTIVE']), { ...int('active_face_set', 'Active Face Set', '활성 면 세트', 0, 0) }], (ctx, p, obj) => held(ctx, obj, (live) => {
    const set = setHere(p, live);
    const of = (t) => (live.sets ? live.sets[t] : 1);
    const was = live.hideT.slice();
    if (p.mode === 'TOGGLE') { const some = was.some(Boolean); return kit.setHiddenTris(live, (t) => !some && of(t) !== set); }
    return kit.setHiddenTris(live, (t) => (of(t) === set ? p.mode === 'HIDE_ACTIVE' : Boolean(was[t])));
  }), { picks: 'SET' });

  // ─────────────── hiding, in every mode that paints

  const ACTION = choice('action', 'Visibility Action', '할 일', 'HIDE', ['HIDE', 'SHOW']);
  const hide = (live, p, test) => { const was = live.hideV.slice(); kit.setHiddenVerts(live, (v) => (test(v) ? p.action === 'HIDE' : Boolean(was[v]))); };
  gesture((s) => [s === 'box' ? 'paint.hide_show' : `paint.hide_show_${s}_gesture`, 'Hide/Show %', '% 숨기기/보이기'], 'eye', [ACTION, choice('area', 'Visibility Area', '범위', 'Inside', ['OUTSIDE', 'Inside'])],
    (ctx, p, obj, area, view) => held(ctx, obj, (live) => { const hit = inside(ctx, obj, live, view, area, p.use_front_faces_only, vertsInArea); hide(live, p, (v) => Boolean(hit[v]) === (p.area !== 'OUTSIDE')); }), { poll: paints });
  op('paint.hide_show_all', 'Hide/Show All', '모두 숨기기/보이기', 'eye', [ACTION], (ctx, p, obj) => held(ctx, obj, (live) => hide(live, p, () => true)), { poll: paints });
  op('paint.hide_show_masked', 'Hide/Show Masked', '마스크된 곳 숨기기/보이기', 'eye', [ACTION], (ctx, p, obj) => held(ctx, obj, (live) => (live.mask ? hide(live, p, (v) => live.mask[v] > 0.5) : 'CANCELLED')), { poll: paints });
  op('paint.visibility_invert', 'Invert Visibility', '보이는 것 반전', 'eye', [], (ctx, p, obj) => held(ctx, obj, (live) => { const was = live.hideT.slice(); kit.setHiddenTris(live, (t) => !was[t]); }), { poll: paints, key: 'Ctrl+I' });
  op('paint.visibility_filter', 'Visibility Filter', '보이는 범위 넓히기/좁히기', 'eye', [choice('action', 'Action', '할 일', 'GROW', ['GROW', 'SHRINK']), ...AUTO_ROUNDS], (ctx, p, obj) => held(ctx, obj, (live) => (live.hideT.some(Boolean) ? kit.growVisible(live, p.action === 'GROW', rounds(live, p)) : 'CANCELLED')), { poll: paints });

  // ─────────────── filters over everything

  const DRAG = [any('start_mouse', [0, 0]), num('area_normal_radius', 'Normal Radius', '노멀 반지름', 0.25, 0.01, 1, 0.05), num('strength', 'Strength', '강도', 1, -10, 10, 0.1), int('iteration_count', 'Repeat', '반복', 1, 1, 100), any('event_history', [])];
  const AXES = [flags('deform_axis', 'Deform Axis', '움직일 축', ['X', 'Y', 'Z'], ['X', 'Y', 'Z']), choice('orientation', 'Orientation', '방향 기준', 'LOCAL', ['LOCAL', 'WORLD', 'VIEW'])];
  op('sculpt.mesh_filter', 'Mesh Filter', '메시 필터', 'sculpt', [...DRAG, choice('type', 'Type', '종류', 'INFLATE', kit.MESH_FILTERS), ...AXES,
    { ...num('surface_smooth_shape_preservation', 'Shape Preservation', '모양 유지', 0.5, 0, 1, 0.05), when: (p) => p.type === 'SURFACE_SMOOTH' }, { ...num('surface_smooth_current_vertex', 'Per Vertex Displacement', '꼭짓점별 이동', 0.5, 0, 1, 0.05), when: (p) => p.type === 'SURFACE_SMOOTH' },
    { ...num('sharpen_smooth_ratio', 'Smooth Ratio', '부드러움 비율', 0.35, 0, 1, 0.05), when: (p) => p.type === 'SHARPEN' }, { ...num('sharpen_intensify_detail_strength', 'Intensify Details', '세부 강조', 0, 0, 1, 0.05), when: (p) => p.type === 'SHARPEN' },
    { ...int('sharpen_curvature_smooth_iterations', 'Curvature Smooth Iterations', '곡률 부드럽게 반복', 0, 0, 10), when: (p) => p.type === 'SHARPEN' }], (ctx, p, obj) => held(ctx, obj, (live, work) => {
    const filter = startMeshFilter(ctx, p, obj, live, work);
    if (!filter) fail(ctx, 'LEVELS');
    for (let k = 0; k < p.iteration_count; k++) filter.step(p.strength);
  }), { filter: 'MESH' });
  op('sculpt.cloth_filter', 'Cloth Filter', '천 필터', 'physics', [...DRAG, choice('type', 'Type', '종류', 'GRAVITY', ['GRAVITY', 'INFLATE', 'EXPAND', 'PINCH', 'SCALE']), { ...AXES[0], name: 'force_axis', en: 'Force Axis', ko: '힘의 축' }, AXES[1],
    num('cloth_mass', 'Cloth Mass', '천 질량', 1, 0, 1, 0.05), num('cloth_damping', 'Cloth Damping', '천 감쇠', 0, 0, 1, 0.05), bool('use_face_sets', 'Use Face Sets', '면 세트 사용'), bool('use_collisions', 'Use Collisions', '충돌 사용'), any('active_face_set', 0)], (ctx, p, obj) => held(ctx, obj, (live) => {
    const filter = startClothFilter(ctx, p, obj, live);
    for (let k = 0; k < p.iteration_count; k++) filter.step(p.strength);
  }), { filter: 'CLOTH' });
  op('sculpt.color_filter', 'Color Filter', '색 필터', 'color', [...DRAG, choice('type', 'Type', '종류', 'FILL', kit.COLOR_FILTERS), { name: 'fill_color', en: 'Fill Color', ko: '채울 색', type: 'vec3', def: [1, 1, 1], step: 0.05, color: true, when: (p) => p.type === 'FILL' }], (ctx, p, obj) => {
    plain(ctx, obj);
    return held(ctx, obj, (live) => new kit.ColorFilter(live, p.type, { fill: p.fill_color, auto: autoOf(ctx.doc, live, viewFor(ctx, obj)) }).set(p.strength));
  }, { filter: 'COLOR' });

  // ─────────────── growing from a point

  op('sculpt.expand', 'Expand', '넓혀 가기', 'face-sets', [choice('target', 'Data Target', '바꿀 것', 'MASK', kit.EXPAND_TARGETS), choice('falloff_type', 'Falloff Type', '넓혀 가는 방식', 'GEODESIC', kit.EXPAND_FALLOFFS), bool('invert', 'Invert', '반전'), bool('use_mask_preserve', 'Preserve Previous', '이전 것 유지'),
    { ...bool('use_falloff_gradient', 'Falloff Gradient', '점점 옅어지게'), when: (p) => p.target !== 'FACE_SETS' }, { ...bool('use_modify_active', 'Modify Active', '활성 면 세트 바꾸기'), when: (p) => p.target === 'FACE_SETS' }, bool('use_reposition_pivot', 'Reposition Pivot', '피벗 옮기기', true),
    { ...int('max_geodesic_move_preview', 'Max Vertex Count for Geodesic Move Preview', '측지 이동 미리보기 최대 꼭짓점 수', 10000, 0), hidden: true }, { ...bool('use_auto_mask', 'Auto Create', '마스크 자동 만들기'), when: (p) => p.target === 'MASK' }, { ...int('normal_falloff_smooth', 'Normal Smooth', '노멀 부드럽게', 2, 0, 10), when: (p) => p.falloff_type === 'NORMALS' },
    any('location', [0, 0]), hidden('vertex', -1, 'int'), num('distance', 'Distance', '거리', 1, 0, undefined, 0.05), int('loop_count', 'Loop Count', '물결 수', 1, 1, 100)], (ctx, p, obj) => {
    if (p.target === 'COLOR') plain(ctx, obj);
    return held(ctx, obj, (live) => {
      const vertex = p.vertex >= 0 ? p.vertex : surfaceUnder(live, viewFor(ctx, obj), p.location)?.vertex ?? -1;
      if (vertex < 0 || vertex >= live.vertCount) fail(ctx, 'MISS');
      const grow = new Expand(ctx.doc, obj, live, vertex, p);
      return grow.to(p.distance) && grow.done();
    });
  }, { picks: 'EXPAND' });

  // ─────────────── cutting things out

  const EXTRACT = [bool('add_boundary_loop', 'Add Boundary Loop', '경계에 면 한 줄 더하기', true), { ...int('smooth_iterations', 'Smooth Iterations', '부드럽게 반복', 4, 0, 20), when: (p) => p.add_boundary_loop }, { ...bool('apply_shrinkwrap', 'Project to Sculpt', '조각한 표면에 붙이기', true), when: (p) => p.add_boundary_loop }, bool('add_solidify', 'Extract as Solid', '두께 있게 떼어 내기', true)];
  const extract = (ctx, p, obj, keep) => {
    const kept = obj.data.faces.map((face, f) => keep(face, f));
    if (!kept.some(Boolean)) fail(ctx, 'NOTHING');
    const mesh = loops(partOf(obj.data, (f) => kept[f]));
    delete mesh.faceSets;
    finishExtract(mesh, obj.data, { loop: p.add_boundary_loop, smooth: p.smooth_iterations, wrap: p.apply_shrinkwrap });
    selectNone(mesh);
    const made = newPart(ctx, obj, mesh, 'Mesh');
    if (p.add_solidify) made.modifiers.push(Object.assign(createModifier('SOLIDIFY'), { thickness: 0.01 }));
  };
  const beyond = (mesh, limit) => (face) => face.every((v) => (mesh.mask[v] ?? 0) > limit);
  op('sculpt.paint_mask_extract', 'Mask Extract', '마스크로 떼어 내기', 'mod-solidify', [num('mask_threshold', 'Threshold', '기준', 0.5, 0, 1, 0.05), ...EXTRACT], (ctx, p, obj) => { plain(ctx, obj); if (!obj.data.mask) fail(ctx, 'NO_MASK'); extract(ctx, p, obj, beyond(obj.data, p.mask_threshold)); });
  op('sculpt.face_set_extract', 'Face Set Extract', '면 세트로 떼어 내기', 'mod-solidify', [...EXTRACT, { ...int('active_face_set', 'Active Face Set', '활성 면 세트', 0, 0) }], (ctx, p, obj) => { plain(ctx, obj); const sets = obj.data.faceSets; const set = p.active_face_set || 1; extract(ctx, p, obj, (_, f) => (sets?.[f] ?? 1) === set); }, { picks: 'SET' });
  op('sculpt.paint_mask_slice', 'Mask Slice', '마스크로 잘라 내기', 'mod-boolean', [num('mask_threshold', 'Threshold', '기준', 0.5, 0, 1, 0.05), bool('fill_holes', 'Fill Holes', '구멍 메우기', true), bool('new_object', 'Slice to New Object', '새 오브젝트로', true)], (ctx, p, obj) => {
    plain(ctx, obj);
    if (!obj.data.mask) fail(ctx, 'NO_MASK');
    const cut = obj.data.faces.map(beyond(obj.data, p.mask_threshold));
    if (!cut.some(Boolean)) fail(ctx, 'NOTHING');
    if (cut.every(Boolean)) fail(ctx, 'EVERYTHING');
    const [rest, part] = [partOf(obj.data, (f) => !cut[f]), p.new_object ? loops(partOf(obj.data, (f) => cut[f])) : null];
    if (p.fill_holes) {
      closeHoles(rest);
      if (part) closeHoles(part);
    }
    obj.data = rest;
    if (part) newPart(ctx, obj, part, 'Mesh');
  });

  // ─────────────── trimming with a shape

  const solidOf = (ctx, p, obj, area, view) => {
    const { live } = takeUp(obj, ctx.heldMesh?.(obj) ?? null, ctx.doc);
    const hit = p.use_cursor_depth || p.trim_orientation === 'SURFACE' ? surfaceUnder(live, view, p.location) : null;
    if ((p.use_cursor_depth || p.trim_orientation === 'SURFACE') && !hit) fail(ctx, 'MISS');
    const { values } = activeBrush(ctx.doc, 'SCULPT');
    const solid = gestureSolid(obj.data, view, area, { extrude: p.trim_extrude_mode, orientation: p.trim_orientation, normal: hit?.normal, location: hit?.point, cursorDepth: p.use_cursor_depth, radius: hit ? (values.lockSize === 'VIEW' ? view.pixel(hit.point) * values.size : values.radius) : 0 });
    if (!solid) fail(ctx, 'SOLID');
    return solid;
  };
  gesture((s) => [`sculpt.trim_${s}_gesture`, 'Trim %', '% 자르기'], 'mod-boolean', [any('location', [0, 0]), choice('trim_mode', 'Trim Mode', '자르기 방식', 'DIFFERENCE', ['DIFFERENCE', 'UNION', 'JOIN']), bool('use_cursor_depth', 'Use Cursor for Depth', '커서 깊이 사용'), choice('trim_orientation', 'Shape Orientation', '모양의 방향', 'VIEW', ['VIEW', 'SURFACE']),
    choice('trim_extrude_mode', 'Extrude Mode', '늘리는 방식', 'FIXED', ['PROJECT', 'FIXED']), { ...choice('trim_solver', 'Solver', '계산 방식', 'MANIFOLD', ['EXACT', 'FLOAT', 'MANIFOLD']), when: (p) => p.trim_mode !== 'JOIN' }], (ctx, p, obj, area, view) => {
    plain(ctx, obj);
    const solid = solidOf(ctx, p, obj, area, view);
    const { data } = obj;
    const top = Math.max(1, ...(data.faceSets ?? [1]));
    if (p.trim_mode === 'JOIN') {
      const mesh = cloneMesh(data);
      const [base, had] = [mesh.verts.length, mesh.faces.length];
      mesh.verts.push(...solid.verts);
      for (const face of solid.faces) mesh.faces.push(face.map((v) => v + base));
      mesh.uvs?.push(...solid.faces.map(() => null));
      mesh.faceMat?.push(...solid.faces.map(() => 0));
      mesh.colors?.push(...solid.verts.map(() => [1, 1, 1]));
      mesh.mask?.push(...solid.verts.map(() => 0));
      for (const key of mesh.shapeKeys ?? []) key.verts.push(...solid.verts.map((v) => [...v]));
      if (mesh.cornerNormals) delete mesh.cornerNormals;
      mesh.faceSets = mesh.faces.map((_, f) => (f >= had ? top + 1 : mesh.faceSets?.[f] ?? 1));
      obj.data = mesh;
      return undefined;
    }
    // Faces keep their material and face set through the cut by carrying one number for both; those of the shape get a set of their own.
    const pairs = [];
    const numbers = new Map();
    const tag = (mat, set) => { const key = `${mat}:${set}`; if (!numbers.has(key)) { numbers.set(key, pairs.length); pairs.push([mat, set]); } return numbers.get(key); };
    const a = cloneMesh(data);
    a.faceMat = a.faces.map((_, f) => tag(a.faceMat?.[f] ?? 0, a.faceSets?.[f] ?? 1));
    const mine = tag(0, top + 1);
    const b = createMesh(solid.verts, solid.faces, { smooth: data.smooth, faceMat: solid.faces.map(() => mine), ...(data.uvs ? { uvs: solid.faces.map(() => null) } : {}) });
    const out = booleanMesh(a, b, p.trim_mode, { self: p.trim_solver === 'EXACT' });
    if (!out?.faces.length) fail(ctx, 'EVERYTHING');
    const tags = out.faces.map((_, f) => pairs[out.faceMat?.[f] ?? 0] ?? [0, 1]);
    out.faceSets = tags.map(([, set]) => set);
    if (data.faceMat) out.faceMat = tags.map(([mat]) => mat); else out.faceMat = null;
    loops(out);
    selectNone(out);
    obj.data = out;
    return undefined;
  });
  op('sculpt.project_line_gesture', 'Project Line', '선에 맞춰 펴기', 'sculpt', [...SHAPES.LINE[1], FRONT], (ctx, p, obj) => held(ctx, obj, (live) => {
    const view = viewFor(ctx, obj);
    const area = gestureArea('LINE', { ...p, limit: p.use_limit_to_segment }, view.height);
    if (!area) fail(ctx, 'AREA');
    const to = projectToLine(live.mesh, view, area, { front: p.use_front_faces_only });
    const moved = new Set();
    for (const [v, q] of to) { if (live.hideV[v]) continue; const k = live.mask ? 1 - (live.mask[v] ?? 0) : 1; for (let i = 0; i < 3; i++) live.pos[v * 3 + i] += (q[i] - live.pos[v * 3 + i]) * k; moved.add(v); }
    live.settle(moved);
    return moved.size ? undefined : 'CANCELLED';
  }), { gesture: 'LINE' });

  // ─────────────── the mesh as a whole

  op('sculpt.symmetrize', 'Symmetrize', '대칭으로 만들기', 'mod-mirror', [num('merge_tolerance', 'Merge Distance', '합칠 거리', 0.0005, 0, undefined, 0.0001), choice('direction', 'Direction', '방향', 'SETTING', ['SETTING', 'NEGATIVE_X', 'POSITIVE_X', 'NEGATIVE_Y', 'POSITIVE_Y', 'NEGATIVE_Z', 'POSITIVE_Z'])], (ctx, p, obj) => {
    plain(ctx, obj);
    const mesh = cloneMesh(obj.data);
    mesh.selV = mesh.verts.map((_, i) => i);
    mesh.selF = mesh.faces.map((_, i) => i);
    delete mesh.selE;
    if (!symmetrize(mesh, p.direction === 'SETTING' ? modeValue(ctx.doc, 'SCULPT', 'symmetrize') : p.direction, Math.max(1e-6, p.merge_tolerance))) return 'CANCELLED';
    if (p.merge_tolerance > 0) mergeByDistance(mesh, p.merge_tolerance, true);
    selectNone(mesh);
    obj.data = mesh;
    return undefined;
  });
  op('sculpt.optimize', 'Rebuild Search Tree', '검색 구조 다시 만들기', 'refresh', [], (ctx, p, obj) => { ctx.keepMesh?.(obj, null); obj.data = cloneMesh(obj.data); });
  op('sculpt.dynamic_topology_toggle', 'Dynamic Topology Toggle', '다이나믹 토폴로지 켜기/끄기', 'mod-remesh', [], (ctx, p, obj) => { plain(ctx, obj); setModeValue(ctx.doc, 'SCULPT', 'dyntopo', !modeValue(ctx.doc, 'SCULPT', 'dyntopo')); }, { key: 'Ctrl+D' });
  op('sculpt.dyntopo_detail_size_edit', 'Edit Dyntopo Detail Size', '디테일 크기 바꾸기', 'mod-remesh', [num('detail_size', 'Detail Size', '디테일 크기', 0.1, 0.0001, undefined, 0.01)], (ctx, p) => { setModeValue(ctx.doc, 'SCULPT', 'detail', p.detail_size); if (modeValue(ctx.doc, 'SCULPT', 'detailMode') !== 'CONSTANT') setModeValue(ctx.doc, 'SCULPT', 'detailMode', 'CONSTANT'); }, { size: true });
  op('sculpt.sample_detail_size', 'Sample Detail Size', '디테일 크기 재기', 'eyedropper', [any('location', [0, 0]), choice('mode', 'Detail Mode', '잴 것', 'DYNTOPO', ['DYNTOPO', 'VOXEL'])], (ctx, p, obj) => {
    const { live } = takeUp(obj, ctx.heldMesh?.(obj) ?? null, ctx.doc);
    const hit = surfaceUnder(live, viewFor(ctx, obj), p.location);
    if (!hit) fail(ctx, 'MISS');
    const around = live.ring(hit.vertex);
    const size = around.reduce((s, w) => s + live.length(hit.vertex, w), 0) / Math.max(1, around.length);
    if (p.mode === 'VOXEL') obj.data.remeshVoxelSize = Math.max(0.0001, size); else setModeValue(ctx.doc, 'SCULPT', 'detail', Math.max(0.0001, size));
  }, { picks: true });
  op('sculpt.set_persistent_base', 'Set Persistent Base', '지속 기준 정하기', 'sculpt', [], (ctx, p, obj) => {
    const { live } = takeUp(obj, ctx.heldMesh?.(obj) ?? null, ctx.doc);
    const round = (x) => Math.round(x * 1e6) / 1e6;
    const keep = [];
    for (let v = 0; v < live.vertCount; v++) if (!live.vertGone[v]) keep.push(v);
    const triples = (from) => keep.map((v) => [round(from[v * 3]), round(from[v * 3 + 1]), round(from[v * 3 + 2])]);
    obj.data.persistent = { pos: triples(live.pos), normals: triples(live.normals), layer: keep.map(() => 0) };
  });
  op('sculpt.set_pivot_position', 'Set Pivot Position', '피벗 위치 정하기', 'tool-cursor', [choice('mode', 'Mode', '기준', 'UNMASKED', ['ORIGIN', 'UNMASKED', 'BORDER', 'ACTIVE', 'SURFACE']), hidden('mouse_x', 0, 'number'), hidden('mouse_y', 0, 'number')], (ctx, p, obj) => {
    const { live } = takeUp(obj, ctx.heldMesh?.(obj) ?? null, ctx.doc);
    let at = [0, 0, 0];
    if (p.mode === 'ACTIVE' || p.mode === 'SURFACE') {
      const hit = surfaceUnder(live, viewFor(ctx, obj), [p.mouse_x, p.mouse_y]);
      if (!hit) fail(ctx, 'MISS');
      at = p.mode === 'SURFACE' ? [...hit.point] : live.point(hit.vertex);
    } else if (p.mode !== 'ORIGIN') at = middleOf(live, p.mode, mirrorsOf(ctx.doc)) ?? at;
    obj.sculptPivot = at;
  });
  op('sculpt.transform', 'Transform Sculpt', '조각한 것 변형', 'tool-transform', [choice('mode', 'Mode', '방식', 'MOVE', ['MOVE', 'ROTATE', 'SCALE']), { name: 'value', en: 'Move', ko: '이동', type: 'vec3', def: [0, 0, 0], step: 0.1, when: (p) => p.mode === 'MOVE' },
    { ...deg('angle', 'Angle', '각도', 0), when: (p) => p.mode === 'ROTATE' }, { name: 'axis', en: 'Axis', ko: '축', type: 'vec3', def: [0, 0, 1], step: 0.1, when: (p) => p.mode === 'ROTATE' }, { name: 'scale', en: 'Scale', ko: '크기', type: 'vec3', def: [1, 1, 1], step: 0.1, when: (p) => p.mode === 'SCALE' }], (ctx, p, obj) => held(ctx, obj, (live) => {
    const turned = transformSculpt(ctx.doc, obj, live, live.pos.slice(), p);
    return turned ? undefined : 'CANCELLED';
  }), { transform: true });
  op('sculpt.sculptmode_toggle', 'Sculpt Mode', '스컬프트 모드', 'sculpt', [], (ctx) => getOp('object.mode_set').exec(ctx, { mode: ctx.doc.mode === 'SCULPT' ? 'OBJECT' : 'SCULPT' }), { poll: (ctx) => activeObject(ctx.doc)?.type === 'MESH', undo: false, category: 'mode' });
  op('sculpt.sample_color', 'Sample Color', '색 집기', 'eyedropper', [any('location', [0, 0])], (ctx, p, obj) => {
    const { live } = takeUp(obj, ctx.heldMesh?.(obj) ?? null, ctx.doc);
    const hit = surfaceUnder(live, viewFor(ctx, obj), p.location);
    if (!hit) fail(ctx, 'MISS');
    setBrushValue(ctx.doc, 'SCULPT', 'color', [...(live.colors?.[hit.vertex] ?? [1, 1, 1])]);
  }, { undo: false, picks: true, key: 'Shift+X' });
}

/** The middle of what is not masked, or of the rim of the mask. */
export function middleOf(live, mode, mirrors = [[1, 1, 1]]) {
  const sum = [0, 0, 0];
  let all = 0;
  const mirrored = [0, 1, 2].map((k) => mirrors.some((s) => s[k] < 0));
  for (let v = 0; v < live.vertCount; v++) {
    if (live.vertGone[v] || live.hideV[v]) continue;
    const m = live.mask?.[v] ?? 0;
    const w = mode === 'BORDER' ? (m > 0.0001 && m < 0.9999 ? 1 : 0) : 1 - m;
    if (!w) continue;
    all += w;
    for (let k = 0; k < 3; k++) sum[k] += live.pos[v * 3 + k] * w;
  }
  return all ? sum.map((c, k) => (mirrored[k] && Math.abs(c / all) < 1e-9 ? 0 : c / all)) : null;
}

/** Moves, turns or scales what is not masked, about the pivot, from where it was in `from`; mirrored halves go the mirrored way. Returns how many moved. */
export function transformSculpt(doc, obj, live, from, p) {
  const pivot = obj.sculptPivot ?? middleOf(live, 'UNMASKED') ?? [0, 0, 0];
  const mode = modeValues(doc, 'SCULPT');
  const on = [mode.symmetryX, mode.symmetryY, mode.symmetryZ];
  const axis = new Vector3(...(p.axis ?? [0, 0, 1]));
  if (axis.lengthSq() < 1e-12) axis.set(0, 0, 1);
  const turn = new Matrix4().makeRotationAxis(axis.normalize(), ((p.angle ?? 0) * Math.PI) / 180).elements;
  const moved = new Set();
  for (let v = 0; v < live.vertCount; v++) {
    if (live.vertGone[v] || live.hideV[v]) continue;
    const k = live.mask ? 1 - (live.mask[v] ?? 0) : 1;
    if (!k) continue;
    const at = [from[v * 3], from[v * 3 + 1], from[v * 3 + 2]];
    // The side the pivot is on leads; the other side does the same seen in a mirror.
    const flip = at.map((c, i) => (on[i] && c * (pivot[i] || 1) < 0 ? -1 : 1));
    const q = at.map((c, i) => c * flip[i] - pivot[i]);
    let to;
    if (p.mode === 'ROTATE') to = [0, 1, 2].map((i) => turn[i] * q[0] + turn[4 + i] * q[1] + turn[8 + i] * q[2]);
    else if (p.mode === 'SCALE') to = q.map((c, i) => c * (p.scale ?? [1, 1, 1])[i]);
    else to = q.map((c, i) => c + (p.value ?? [0, 0, 0])[i]);
    for (let i = 0; i < 3; i++) live.pos[v * 3 + i] = at[i] + ((to[i] + pivot[i]) * flip[i] - at[i]) * k;
    moved.add(v);
  }
  live.settle(moved);
  return moved.size;
}

export function startMeshFilter(ctx, p, obj, live, work) {
  const limit = p.type === 'ERASE_DISPLACEMENT' ? plainLevel(obj, work) : null;
  if (p.type === 'ERASE_DISPLACEMENT' && !limit) return null;
  const view = p.orientation === 'VIEW' || usesAutomask(modeValues(ctx.doc, 'SCULPT')) ? viewFor(ctx, obj) : null;
  return new kit.MeshFilter(live, p.type, {
    axes: [...p.deform_axis], basis: filterBasis(ctx.doc, obj, p.orientation, view), auto: view ? autoOf(ctx.doc, live, view) : null, limit,
    shape: p.surface_smooth_shape_preservation, current: p.surface_smooth_current_vertex, sharpSmooth: p.sharpen_smooth_ratio, intensify: p.sharpen_intensify_detail_strength, curvature: p.sharpen_curvature_smooth_iterations,
  });
}
export function startClothFilter(ctx, p, obj, live) {
  const view = viewFor(ctx, obj);
  return new ClothFilter(live, p.type, {
    axes: [...p.force_axis], basis: filterBasis(ctx.doc, obj, p.orientation, view), mass: p.cloth_mass, damping: p.cloth_damping, down: gravityIn(ctx.doc, obj), set: p.use_face_sets && p.active_face_set ? p.active_face_set : null,
    middle: obj.sculptPivot ?? null, colliders: p.use_collisions ? collidersFor(ctx.doc, obj) : [], auto: autoOf(ctx.doc, live, view),
  });
}

/** Growing a mask, a face set or a colour from a vertex: to(reach) shows it at a size, from how things were before. */
export class Expand {
  constructor(doc, obj, live, vertex, p) {
    Object.assign(this, { doc, obj, live, vertex, p: { ...p } });
    this.color = activeBrush(doc, 'SCULPT').values.color;
    this.before = { mask: live.mask?.slice() ?? null, sets: live.sets?.slice() ?? null, colors: live.colors?.slice() ?? null };
    if (p.target === 'COLOR') live.colors ??= new Array(live.vertCount).fill([1, 1, 1]);
    if (p.target === 'MASK' && p.use_auto_mask && !live.mask?.some(Boolean)) this.auto = true;
    this.start(vertex);
  }

  start(vertex, type = this.p.falloff_type) {
    const { live, doc } = this;
    this.vertex = vertex;
    this.p.falloff_type = type;
    const here = kit.trisAt(live, vertex)[0] ?? 0;
    this.set = live.sets ? (this.before.sets ?? live.sets)[here] : 1;
    this.newSet = this.p.use_modify_active ? this.set : this.newSet ?? kit.nextSet(live);
    this.falloff = kit.expandFalloff(live, type, vertex, { mirrors: mirrorsOf(doc), smooth: this.p.normal_falloff_smooth });
    this.most = this.falloff.reduce((m, x) => (x < Infinity && x > m ? x : m), 0);
  }

  /** The reach that takes in whole face sets up to the one at a vertex. */
  snapped(sets) { const values = new Float32Array(this.live.vertCount); const take = new Set(sets); for (let t = 0; t < this.live.triCount; t++) if (!this.live.triGone[t] && take.has((this.before.sets ?? this.live.sets)?.[t] ?? 1)) for (let k = 0; k < 3; k++) values[this.live.tri[t * 3 + k]] = 1; return values; }

  to(reach, given = null) {
    const { live, p, before } = this;
    const gradient = p.use_falloff_gradient && p.target !== 'FACE_SETS';
    const values = given ?? kit.expandValues(this.falloff, reach, { invert: p.invert, gradient, loops: p.loop_count ?? 1, most: this.most });
    if (p.target === 'MASK') {
      live.mask ??= new Array(live.vertCount).fill(0);
      for (let v = 0; v < live.vertCount; v++) {
        if (live.vertGone[v] || live.hideV[v]) continue;
        const was = before.mask?.[v] ?? 0;
        live.mask[v] = p.use_mask_preserve ? (p.invert ? Math.min(was, values[v]) : Math.max(was, values[v])) : values[v];
      }
      live.maskChanged = true;
    } else if (p.target === 'FACE_SETS') {
      live.sets ??= new Int32Array(live.tri.length / 3).fill(1);
      const whole = kit.wholeTris(live, values);
      for (let t = 0; t < live.triCount; t++) {
        if (live.triGone[t] || live.hideT[t]) continue;
        const was = before.sets ? before.sets[t] : 1;
        live.sets[t] = whole(t) && !(p.use_mask_preserve && was !== this.set) ? this.newSet : was;
      }
      live.setsChanged = true;
    } else {
      for (let v = 0; v < live.vertCount; v++) {
        if (live.vertGone[v] || live.hideV[v]) continue;
        const was = before.colors?.[v] ?? [1, 1, 1];
        const k = values[v] * (live.mask ? 1 - (live.mask[v] ?? 0) : 1);
        live.colors[v] = k ? was.map((c, i) => c + (this.color[i] - c) * k) : was;
      }
      live.colorsChanged = true;
    }
    for (let t = 0; t < live.triCount; t++) if (!live.triGone[t]) live.dirty.add(t);
    this.values = values;
    return true;
  }

  done() {
    const { live, obj, p, values } = this;
    if (!p.use_reposition_pivot || !values) return;
    // The pivot goes to the middle of where the grown part ends.
    const { start, list } = live.links();
    const sum = [0, 0, 0];
    let n = 0;
    for (let v = 0; v < live.vertCount; v++) {
      if (live.vertGone[v] || values[v] < 0.5) continue;
      for (let i = start[v]; i < start[v + 1]; i++) if (values[list[i]] < 0.5) { for (let k = 0; k < 3; k++) sum[k] += live.pos[v * 3 + k]; n++; break; }
    }
    if (n) obj.sculptPivot = sum.map((c) => c / n);
  }

  cancel() {
    const { live, before } = this;
    live.mask = before.mask;
    live.sets = before.sets;
    live.colors = before.colors;
    for (let t = 0; t < live.triCount; t++) if (!live.triGone[t]) live.dirty.add(t);
  }
}
