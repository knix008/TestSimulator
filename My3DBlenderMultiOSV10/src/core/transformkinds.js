// Every way to transform, begun once and then applied as often as wanted from the same start: what the pointer drags and what an operator is
// given as numbers go through here. Places go to xform.js; slides, creases, weights, tilts, bones, normals and strips have their own below.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { activeObject, getObject, parentMatrix, rotationFromQuat, rotationQuat, worldMatrix } from './doc.js';
import { edgeKey, selectedEdges } from './mesh.js';
import { editNormals, flipNormals } from './meshops.js';
import { hiddenVerts } from './meshhide.js';
import { readPoints, writePoints } from './curveedit.js';
import { valueMover } from './pointedit.js';
import { headOn, selectedBones, settleRolls, tailOn } from './bonekit.js';
import { readyBendy } from './bbone.js';
import { resizeSkin } from './skin.js';
import { followInputs, isLocked, movedAlong, selectedStrips, settleOverlap } from './stripedit.js';
import { openSequence } from './stripops.js';
import { startSlide } from './slides.js';
import { axesOf, falloffAt, nearAngles, orientationAxes, startTransform } from './xform.js';

const DEG = Math.PI / 180;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const letter = (a) => 'XYZ'.indexOf(a);

/** Mode → names, how many numbers it takes, what they are, and where it works. */
export const KINDS = {
  TRANSLATION: { en: 'Move', ko: '이동', op: 'transform.translate', start: [0, 0, 0], unit: 'length' },
  ROTATION: { en: 'Rotate', ko: '회전', op: 'transform.rotate', start: [0], unit: 'angle' },
  RESIZE: { en: 'Scale', ko: '크기', op: 'transform.resize', start: [1, 1, 1], unit: 'factor' },
  TRACKBALL: { en: 'Trackball', ko: '트랙볼 회전', op: 'transform.trackball', start: [0, 0], unit: 'angle' },
  SHEAR: { en: 'Shear', ko: '기울이기', op: 'transform.shear', start: [0], unit: 'number' },
  TOSPHERE: { en: 'To Sphere', ko: '구로 변형', op: 'transform.tosphere', start: [0], unit: 'percent' },
  BEND: { en: 'Bend', ko: '구부리기', op: 'transform.bend', start: [0], unit: 'angle' },
  PUSHPULL: { en: 'Push/Pull', ko: '밀기/당기기', op: 'transform.push_pull', start: [0], unit: 'length' },
  SHRINKFATTEN: { en: 'Shrink/Fatten', ko: '축소/팽창', op: 'transform.shrink_fatten', start: [0], unit: 'length' },
  EDGESLIDE: { en: 'Edge Slide', ko: '엣지 슬라이드', op: 'transform.edge_slide', start: [0], unit: 'number' },
  VERTSLIDE: { en: 'Vertex Slide', ko: '꼭짓점 슬라이드', op: 'transform.vert_slide', start: [0], unit: 'number' },
  CREASE: { en: 'Edge Crease', ko: '엣지 크리즈', op: 'transform.edge_crease', start: [0], unit: 'number' },
  VERTEX_CREASE: { en: 'Vertex Crease', ko: '꼭짓점 크리즈', op: 'transform.vert_crease', start: [0], unit: 'number' },
  BWEIGHT: { en: 'Edge Bevel Weight', ko: '엣지 베벨 가중치', op: 'transform.edge_bevelweight', start: [0], unit: 'number' },
  TILT: { en: 'Tilt', ko: '비틀림', op: 'transform.tilt', start: [0], unit: 'angle' },
  CURVE_SHRINKFATTEN: { en: 'Radius', ko: '반지름', start: [1], unit: 'factor' },
  BONE_SIZE: { en: 'Scale B-Bone', ko: '벤디 본 두께', op: 'transform.bbone_resize', start: [1, 1, 1], unit: 'factor' },
  BONE_ENVELOPE: { en: 'Bone Envelope', ko: '본 엔벨로프 반지름', start: [1], unit: 'factor' },
  BONE_ENVELOPE_DIST: { en: 'Bone Envelope Distance', ko: '본 엔벨로프 거리', start: [1], unit: 'factor' },
  BONE_ROLL: { en: 'Bone Roll', ko: '본 롤', start: [0], unit: 'angle' },
  SKIN_RESIZE: { en: 'Skin Resize', ko: '스킨 크기 조절', start: [1, 1, 1], unit: 'factor' },
  NORMAL_ROTATION: { en: 'Rotate Normals', ko: '노멀 회전', op: 'transform.rotate_normal', start: [0], unit: 'angle' },
  ALIGN: { en: 'Align to Orientation', ko: '방향에 맞추기', start: [0], unit: 'number' },
  MIRROR: { en: 'Mirror', ko: '미러', op: 'transform.mirror', start: [0], unit: 'number' },
  SEQSLIDE: { en: 'Move Strips', ko: '스트립 이동', op: 'transform.seq_slide', start: [0, 0], unit: 'frames' },
};
const PLACES = new Set(['TRANSLATION', 'ROTATION', 'RESIZE', 'TRACKBALL', 'SHEAR', 'TOSPHERE', 'BEND', 'PUSHPULL', 'SHRINKFATTEN', 'MIRROR']);
/** Modes proportional editing has a say in. */
export const PROPORTIONAL = new Set([...PLACES, 'TILT', 'CURVE_SHRINKFATTEN']);

const editMesh = (doc) => (doc.mode === 'EDIT' && activeObject(doc)?.type === 'MESH' ? activeObject(doc) : null);
const armOf = (doc) => (['EDIT', 'POSE'].includes(doc.mode) && activeObject(doc)?.type === 'ARMATURE' ? activeObject(doc) : null);
const pointsOf = (doc) => (doc.mode === 'EDIT' && ['CURVE', 'CURVES', 'SURFACE', 'LATTICE', 'META', 'POINTCLOUD', 'GPENCIL'].includes(activeObject(doc)?.type) ? activeObject(doc) : null);

/** Whether a mode has anything to do with what is being edited. */
export function modeWorks(doc, mode) {
  if (mode === 'SEQSLIDE') return selectedStrips(openSequence(doc)).length > 0;
  if (['EDGESLIDE', 'VERTSLIDE', 'CREASE', 'VERTEX_CREASE', 'BWEIGHT', 'NORMAL_ROTATION', 'SKIN_RESIZE'].includes(mode)) return Boolean(editMesh(doc)?.data.selV?.length);
  if (mode === 'TILT') return ['CURVE', 'CURVES'].includes(pointsOf(doc)?.type);
  if (mode === 'CURVE_SHRINKFATTEN') return ['CURVE', 'CURVES', 'POINTCLOUD', 'GPENCIL'].includes(pointsOf(doc)?.type);
  if (['BONE_SIZE', 'BONE_ENVELOPE', 'BONE_ENVELOPE_DIST'].includes(mode)) return Boolean(armOf(doc));
  if (mode === 'BONE_ROLL') return Boolean(armOf(doc)) && doc.mode === 'EDIT';
  if (mode === 'ALIGN') return doc.mode === 'OBJECT' && doc.selected.length > 0;
  if (mode === 'SHRINKFATTEN') return Boolean(editMesh(doc));
  if (doc.mode === 'OBJECT') return doc.selected.length > 0;
  return Boolean(editMesh(doc) ?? pointsOf(doc) ?? armOf(doc));
}

/**
 * Begins a transform: { mode, apply(values, opts), cancel(), pivot, axes, x } or { error }. Settings are those of startTransform. Values: lengths,
 * factors, degrees; opts: axis, ortho, constraint [x, y, z], even, flipped, clamp, uv, and for a bend from, to, normal.
 */
export function beginTransform(doc, mode, settings = {}) {
  if (!KINDS[mode] || !modeWorks(doc, mode)) return { error: 'none' };
  const held = PLACES.has(mode) ? places(doc, mode, settings) : OTHERS[mode](doc, settings, mode);
  if (held.error) return held;
  const frame = held.x ? {} : { pivot: middleOf(doc, settings), axes: settings.axes ?? orientationAxes(doc, settings.orientation ?? doc.orientation ?? 'GLOBAL', settings) };
  return { mode, ...frame, ...held };
}
function middleOf(doc, settings) {
  const x = doc.mode === 'OBJECT' || editMesh(doc) || pointsOf(doc) || armOf(doc) ? startTransform(doc, { ...settings, proportional: null, orientation: 'GLOBAL' }) : null;
  return x?.pivot ?? [...doc.cursor];
}

function places(doc, mode, settings) {
  const x = startTransform(doc, settings);
  if (!x) return { error: 'none' };
  const mesh = editMesh(doc)?.data;
  const apply = (values, o = {}) => {
    const c = o.constraint ?? null;
    switch (mode) {
      case 'TRANSLATION': x.apply(mode, values.map((v, k) => (c && !c[k] ? 0 : v))); break;
      case 'ROTATION': x.apply(mode, [values[0] * DEG], { axis: o.axis ?? 'Z', own: Boolean(o.own) }); break;
      case 'TRACKBALL': x.apply(mode, [values[0] * DEG, values[1] * DEG]); break;
      case 'RESIZE': x.apply(mode, values, { constraint: c }); break;
      case 'BEND': x.apply(mode, [values[0] * DEG, values[1] ?? 1], o); break;
      case 'TOSPHERE': x.apply(mode, [clamp(values[0], 0, 1)]); break;
      case 'PUSHPULL': x.apply(mode, values, { constraint: c }); break;
      case 'SHEAR': x.apply(mode, values, { axis: o.axis ?? 'Z', ortho: o.ortho ?? 'X' }); break;
      case 'MIRROR': mirror(doc, x, c ?? [false, false, false], mesh); break;
      default: x.apply(mode, values, o);
    }
  };
  return { x, apply, cancel: () => { x.cancel(); if (mode === 'MIRROR' && x.flipped) { flipNormals(mesh); x.flipped = false; } }, get pivot() { return x.pivot; }, get axes() { return x.axes; }, reweigh: (p) => x.reweigh(p) };
}
/** A mirror stands objects over: their turn is mirrored too, so that the shape in the end is the mirrored one. */
function mirror(doc, x, axes, mesh) {
  const s = axes.map((on) => (on ? -1 : 1));
  const odd = s[0] * s[1] * s[2] < 0;
  if (x.kind !== 'objects') {
    x.apply('RESIZE', s);
    if (mesh && odd !== Boolean(x.flipped)) { flipNormals(mesh); x.flipped = odd; }
    return;
  }
  x.apply('RESIZE', s);
  if (!axes.some(Boolean)) return;
  const b = new Matrix4().makeBasis(...x.axes.map((a) => new Vector3(...a)));
  const m = b.clone().multiply(new Matrix4().makeScale(...s)).multiply(b.clone().invert());
  for (const e of x.list.slice(0, x.count)) {
    const order = e.o.rotationMode === 'QUATERNION' ? 'XYZ' : e.o.rotationMode ?? 'XYZ';
    const up = e.o.parent && getObject(doc, e.o.parent) ? new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(...axesOf(e.up).map((a) => new Vector3(...a))))) : new Matrix4();
    const own = up.clone().invert().multiply(m).multiply(up);
    const r = new Matrix4().makeRotationFromQuaternion(e.o.rotationMode === 'QUATERNION' && e.quat ? new Quaternion(e.quat[1], e.quat[2], e.quat[3], e.quat[0]) : rotationQuat(e.rot, order));
    // M·R·S = (M·R·F)·(F·S) with F the same flips along the object's own axes, which makes the first part a turn again.
    const f = new Matrix4().makeScale(...s);
    const q = new Quaternion().setFromRotationMatrix(odd || axes.filter(Boolean).length ? own.multiply(r).multiply(f) : r);
    if (e.quat && e.o.rotationMode === 'QUATERNION') e.o.quaternion = [q.w, q.x, q.y, q.z];
    e.o.rotation = nearAngles(rotationFromQuat(q, order), e.rot);
    e.o.scale = e.scale.map((v, k) => v * s[k]);
  }
}

// ─────────────── what is not a place

/** Changes top fields of an object's data, each time from what they were; the data itself stays the one others share. */
const whole = (obj, apply) => {
  const data = obj.data;
  const start = { ...data };
  const cancel = () => { for (const k of Object.keys(data)) if (!(k in start)) delete data[k]; Object.assign(data, start); };
  return { cancel, apply: (...a) => { cancel(); apply(data, ...a); } };
};

/** Numbers on edges or vertices that all go up or down together, between 0 and 1. */
const marksBy = (kind) => (doc) => {
  const mesh = editMesh(doc).data;
  const edges = selectedEdges(mesh).map((e) => edgeKey(e.a, e.b));
  if (!edges.length) return { error: 'edges' };
  const start = mesh.marks;
  const was = edges.map((k) => Number(start?.[kind]?.[k] ?? 0));
  return {
    count: edges.length, first: was.at(-1), cancel: () => { if (start) mesh.marks = start; else delete mesh.marks; },
    apply: ([v]) => {
      const table = { ...start?.[kind] };
      edges.forEach((k, i) => { const now = clamp(was[i] + v, 0, 1); if (now > 0) table[k] = now; else delete table[k]; });
      mesh.marks = { ...start, [kind]: table };
    },
  };
};
const ON_VERTS = { VERTEX_CREASE: 'crease_vert' };
const vertValues = (doc, settings, mode) => {
  const mesh = editMesh(doc).data;
  const hidden = new Set(hiddenVerts(mesh));
  const verts = mesh.selV.filter((i) => !hidden.has(i));
  const name = ON_VERTS[mode];
  const start = mesh.attributes;
  const was = mesh.verts.map((_, i) => Number(start?.[name]?.values?.[i] ?? 0));
  return {
    count: verts.length, first: was[verts.at(-1)], cancel: () => { if (start) mesh.attributes = start; else delete mesh.attributes; },
    apply: ([v]) => { const values = [...was]; for (const i of verts) values[i] = clamp(was[i] + v, 0, 1); mesh.attributes = { ...start, [name]: { domain: 'POINT', type: 'FLOAT', values } }; },
  };
};
const slide = (kind) => (doc) => {
  const s = startSlide(editMesh(doc).data, kind);
  if (s.error) return { error: s.error };
  return { slide: s, cancel: s.cancel, apply: ([v], o = {}) => s.apply(v, o) };
};

/** Tilt and radius of a curve's points, with the followers of proportional editing. */
const pointNumbers = (key) => (doc, { proportional: prop = null } = {}) => {
  const obj = pointsOf(doc);
  const add = key === 'tilt';
  if (obj.type !== 'CURVE' || !prop?.enabled) {
    const mover = valueMover(obj, key);
    if (!mover.count) return { error: 'none' };
    return { count: mover.count, cancel: mover.cancel, apply: ([v]) => mover.apply(add ? (x) => x + v * DEG : (x) => Math.max(0, x * v)) };
  }
  const world = worldMatrix(doc, obj);
  const at = (p) => new Vector3(...p.co).applyMatrix4(world);
  const start = obj.data.splines;
  const chosen = start.flatMap((s) => readPoints(s).filter((p) => p.sel).map(at));
  if (!chosen.length) return { error: 'none' };
  const near = start.map((s) => readPoints(s).map((p) => { const q = at(p); return p.sel ? 0 : Math.min(...chosen.map((c) => c.distanceTo(q))); }));
  const short = add ? 't' : 'r';
  return {
    count: chosen.length, cancel: () => { obj.data.splines = start; },
    apply: ([v]) => {
      obj.data.splines = start.map((s, i) => {
        const copy = { ...s };
        writePoints(copy, readPoints(s).map((p, k) => { const w = falloffAt(prop.falloff ?? 'SMOOTH', near[i][k], prop.size ?? 1); return w ? { ...p, [short]: add ? p.t + v * DEG * w : Math.max(0, p.r * (1 + (v - 1) * w)) } : p; }));
        return copy;
      });
    },
  };
};

const bonesWith = (doc, pick, change) => {
  const obj = armOf(doc);
  const start = obj.data.bones;
  const on = pick(obj.data);
  if (!on.length) return { error: 'none' };
  return { count: on.length, cancel: () => { obj.data.bones = start; }, apply: (v, o) => { obj.data.bones = start.map((b, i) => { if (!on.includes(i)) return b; const copy = structuredClone(b); change(copy, v, o ?? {}); return copy; }); } };
};
const chosenBones = (doc) => (arm) => selectedBones(arm, doc.mode);
const anyEnd = (doc) => (arm) => arm.bones.flatMap((b, i) => (b.sel || (doc.mode === 'EDIT' && (headOn(b) || tailOn(b))) ? [i] : []));

const OTHERS = {
  EDGESLIDE: slide('EDGE'), VERTSLIDE: slide('VERT'),
  CREASE: marksBy('crease'), BWEIGHT: marksBy('bevel'), VERTEX_CREASE: vertValues,
  TILT: pointNumbers('tilt'), CURVE_SHRINKFATTEN: pointNumbers('radius'),
  BONE_SIZE: (doc) => bonesWith(doc, chosenBones(doc), (b, v, { constraint: c = null }) => { readyBendy(b); if (!c || c[0]) b.bbone.x = Math.max(0, b.bbone.x * v[0]); if (!c || c[2]) b.bbone.z = Math.max(0, b.bbone.z * (v[2] ?? v[0])); }),
  BONE_ENVELOPE: (doc) => bonesWith(doc, anyEnd(doc), (b, [v]) => { const e = { head: 0.1, tail: 0.05, distance: 0.25, ...b.envelope }; if (doc.mode !== 'EDIT' || headOn(b)) e.head = Math.max(0, e.head * v); if (doc.mode !== 'EDIT' || tailOn(b)) e.tail = Math.max(0, e.tail * v); b.envelope = e; }),
  BONE_ENVELOPE_DIST: (doc) => bonesWith(doc, chosenBones(doc), (b, [v]) => { const e = { head: 0.1, tail: 0.05, distance: 0.25, ...b.envelope }; e.distance = Math.max(0, e.distance * v); b.envelope = e; }),
  BONE_ROLL: (doc) => { settleRolls(armOf(doc).data); return bonesWith(doc, chosenBones(doc), (b, [v]) => { b.roll = (b.roll ?? 0) + v; b.useRoll = true; }); },
  SKIN_RESIZE: (doc) => { const obj = editMesh(doc); const radius = obj.modifiers.find((m) => m.type === 'SKIN')?.radius ?? 0.25; const held = whole(obj, (data, v, { constraint: c } = {}) => { data.skin = { ...data.skin }; resizeSkin(data, [...data.selV], radius, !c || c[0] ? v[0] : 1, !c || c[1] ? v[1] : 1); }); return { count: obj.data.selV.length, ...held }; },
  NORMAL_ROTATION(doc, settings) {
    const obj = editMesh(doc);
    const corners = obj.data.selMode === 'face' ? 'FACE' : 'VERTEX';
    const axes = settings.axes ?? orientationAxes(doc, settings.orientation ?? doc.orientation ?? 'GLOBAL', settings);
    // Normals lie in the object's space: the turn is taken there, and comes back through its transpose.
    const world = worldMatrix(doc, obj);
    const out = new Matrix4().copy(world).invert().transpose().setPosition(0, 0, 0);
    const back = new Matrix4().copy(world).transpose().setPosition(0, 0, 0);
    for (const m of [out, back]) { m.elements[3] = 0; m.elements[7] = 0; m.elements[11] = 0; }
    const held = whole(obj, (data, [v], { axis = 'Z' } = {}) => {
      if (data.cornerNormals) data.cornerNormals = data.cornerNormals.map((l) => l.map((n) => [...n]));
      const dir = Array.isArray(axis) ? axis : axes[letter(axis)];
      const q = new Quaternion().setFromAxisAngle(new Vector3(...dir).normalize(), v * DEG);
      const n = new Vector3();
      editNormals(data, corners, (was) => { n.set(...was).applyMatrix4(out).normalize().applyQuaternion(q).applyMatrix4(back).normalize(); return [n.x, n.y, n.z]; });
    });
    return { count: obj.data.selV.length, ...held, axes };
  },
  ALIGN(doc, settings) {
    const axes = settings.axes ?? orientationAxes(doc, settings.orientation ?? doc.orientation ?? 'GLOBAL', settings);
    const x = startTransform(doc, { ...settings, proportional: null });
    const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(...axes.map((a) => new Vector3(...a))));
    return {
      count: x.count, axes, pivot: x.pivot, cancel: x.cancel,
      apply: () => { for (const e of x.list) { const p = e.o.parent && getObject(doc, e.o.parent); const up = p ? new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(...axesOf(parentMatrix(doc, e.o, p)).map((a) => new Vector3(...a)))) : new Quaternion(); const q = up.invert().multiply(turn); const order = e.o.rotationMode ?? 'XYZ'; if (order === 'QUATERNION') e.o.quaternion = [q.w, q.x, q.y, q.z]; e.o.rotation = rotationFromQuat(q, order === 'QUATERNION' ? 'XYZ' : order); } },
    };
  },
  SEQSLIDE(doc, { overlap = 'SHUFFLE' } = {}) {
    const seq = openSequence(doc);
    const list = movedAlong(seq, selectedStrips(seq).filter((s) => !isLocked(seq, s)));
    if (!list.length) return { error: 'locked' };
    const start = structuredClone(seq.strips);
    const restore = () => { seq.strips.splice(0, seq.strips.length, ...structuredClone(start)); };
    const ids = new Set(list.map((s) => s.id));
    const [low, high] = [Math.min(...list.map((s) => s.channel)), Math.max(...list.map((s) => s.channel))];
    return {
      count: list.length, cancel: restore, pivot: [...doc.cursor], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      apply: ([frames, channels = 0], { settle = true } = {}) => {
        restore();
        const up = clamp(Math.round(channels), 1 - low, 128 - high);
        const now = seq.strips.filter((s) => ids.has(s.id));
        for (const s of now) { s.start += Math.round(frames); s.channel += up; }
        followInputs(seq);
        if (settle) settleOverlap(seq, now, overlap);
        followInputs(seq);
        seq.channels = Math.max(seq.channels ?? 8, ...seq.strips.map((s) => s.channel));
      },
    };
  },
};
