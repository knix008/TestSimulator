// Part Design core: the body (an ordered chain of features that make one solid), the feature chain (every solid
// feature links its predecessor through a hidden BaseFeature and builds "previous shape ± tool"), adding features
// to the active body, and the geometry helpers the feature types share (profiles of sketches, axes and planes
// from references, straight extrusions, splitting a long tool at faces).
import { defineType, typeOf, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { prism, refine } from '../core/geom.js';
import { vnorm, vsub, vdot, vcross, vlen, vscale, vadd } from '../core/placement.js';
import { faceFrame } from './sketcher.js';
import { shapeKind } from './part.js';

/** A property label: { ko, en, group, …extra }. */
export const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

/** Types whose result is the whole solid after them (they take part in the Tip / BaseFeature chain). */
export const SOLID_FEATURES = new Set();

/** The hidden link every solid feature has to the solid before it. */
export const BASE_FEATURE = () => P('BaseFeature', 'link', null, L('기준 피처', 'Base feature', 'Base', { hidden: true }));
/** "Refine": merge the faces a boolean split on one surface. */
export const REFINE = () => P('Refine', 'bool', false, L('다듬기', 'Refine', 'Part Design'));

/** Registers a solid feature type: wb 'partdesign', BaseFeature + Refine properties, no placement unless asked. */
export function solidFeature(id, def) {
  SOLID_FEATURES.add(id);
  const own = def.props ?? [];
  const extra = [...(own.some((p) => p.key === 'Refine') ? [] : [REFINE()]), BASE_FEATURE()];
  return defineType(id, { wb: 'partdesign', placement: false, solidFeature: true, ...def, props: [...own, ...extra], onRemove: relinkOnRemove });
}

export const isSolidFeature = (type) => SOLID_FEATURES.has(type);

// ───────────────────────── vectors

export const vneg = (a) => [-a[0], -a[1], -a[2]];
/** A replicad point / vector (or a tuple) as [x, y, z]. */
export const vec3 = (p) => (Array.isArray(p) ? [p[0], p[1], p[2]] : [p.x, p.y, p.z]);
const D2R = Math.PI / 180;
export const rad = (deg) => deg * D2R;

// ───────────────────────── the body

defineType('pd.body', {
  wb: 'partdesign', icon: 'pdBody', ko: '바디', en: 'Body', base: 'Body', kind: 'group', group: true, placement: false,
  tipKo: '피처를 차례로 쌓아 하나의 입체를 만드는 그릇입니다.', tipEn: 'A container that builds one solid from a chain of features.',
  props: [
    P('Group', 'linkList', [], L('피처', 'Features', 'Body')),
    P('Tip', 'link', null, L('끝 피처', 'Tip', 'Body')),
    P('BaseFeature', 'link', null, L('기준 모양', 'Base feature', 'Body')),
  ],
  // Inputs a feature consumes (a pad's sketch) show under that feature, not directly under the body.
  children: (o, doc) => {
    const group = o.props.Group ?? [];
    const claimed = new Set();
    for (const n of group) {
      const m = doc.get(n);
      const def = m && typeOf(m.type);
      for (const c of def?.children?.(m, doc) ?? []) if (c !== n) claimed.add(c);
    }
    return [o.props.BaseFeature, ...group.filter((n) => !claimed.has(n))].filter(Boolean);
  },
  build: (o, ctx) => {
    const tip = o.props.Tip ?? o.props.BaseFeature;
    if (!tip) return { empty: true };
    const r = ctx.result(tip);
    if (!r.shape) return { empty: true };
    return { shape: r.shape.clone(), tip };
  },
  onRemove: (o, doc) => { if (doc.meta.activeBody === o.name) doc.meta.activeBody = null; },
});

/** The active body's name (doc.meta.activeBody when it still is a body), else null. */
export function activeBody(doc) {
  const n = doc?.meta?.activeBody;
  return n && doc.get(n)?.type === 'pd.body' ? n : null;
}

/** Makes `name` the active body (null: none). */
export function setActiveBody(doc, name) {
  doc.transact('pd.setActive', () => { doc.meta.activeBody = name && doc.get(name)?.type === 'pd.body' ? name : null; });
  return doc.meta.activeBody;
}

/** The body whose Group (or BaseFeature) holds `name`, else null. */
export function bodyOf(doc, name) {
  for (const b of doc.ofType('pd.body')) if (b.props.Group.includes(name) || b.props.BaseFeature === name) return b.name;
  return null;
}

/** Creates a body (optionally starting from the solid `base`) and makes it active. Returns the body object. */
export function createBody(doc, { base = null, label = null } = {}) {
  return doc.transact('pd.body', () => {
    const body = doc.addObject('pd.body', { props: { BaseFeature: base }, ...(label ? { label } : {}) });
    if (base) doc.setView(base, 'Visibility', false);
    doc.meta.activeBody = body.name;
    return body;
  });
}

/** The active body, else the last body in the document (made active), else a new body. */
function findOrCreateBody(doc) {
  const active = activeBody(doc);
  if (active) return active;
  const bodies = doc.ofType('pd.body');
  if (bodies.length) { doc.meta.activeBody = bodies[bodies.length - 1].name; return doc.meta.activeBody; }
  return createBody(doc).name;
}

/**
 * Adds a feature of `type` to the active body (made when there is none): solid features link the current Tip as
 * their BaseFeature, become the Tip and hide the previous one; every feature joins the body's Group. Inputs the
 * type hides (its sketch) are hidden. One undo step. Returns the new object.
 */
export function addFeature(doc, type, props = {}, { label = null, body = null } = {}) {
  return doc.transact(`pd.add ${type}`, () => {
    const b = body ?? findOrCreateBody(doc);
    const bodyObj = doc.get(b);
    const solid = isSolidFeature(type);
    const tip = bodyObj.props.Tip ?? bodyObj.props.BaseFeature ?? null;
    const obj = doc.addObject(type, { props: { ...props, ...(solid ? { BaseFeature: props.BaseFeature ?? tip } : {}) }, ...(label ? { label } : {}) });
    // The tip set back (Set tip / insert before): a new solid feature goes in after it, and the feature that
    // followed the tip builds on the new one instead.
    const group = bodyObj.props.Group;
    const next = solid && tip ? group.find((n) => n !== obj.name && isSolidFeature(doc.get(n)?.type) && doc.get(n).props.BaseFeature === tip) : null;
    if (next) {
      const at = group.indexOf(next);
      doc.setProp(b, 'Group', [...group.slice(0, at), obj.name, ...group.slice(at)]);
      doc.setProp(next, 'BaseFeature', obj.name);
    } else doc.setProp(b, 'Group', [...group, obj.name]);
    if (solid) {
      doc.setProp(b, 'Tip', obj.name);
      if (tip) doc.setView(tip, 'Visibility', false);
    }
    for (const n of typeOf(type)?.hides?.(obj, doc) ?? []) if (n && doc.get(n)) doc.setView(n, 'Visibility', false);
    return obj;
  });
}

/** Puts an existing object (a sketch made while a body is active) into the active body's Group. Returns the body name or null. */
export function addToBody(doc, name, { body = null } = {}) {
  const b = body ?? activeBody(doc);
  if (!b || !doc.get(name)) return null;
  const group = doc.get(b).props.Group;
  if (group.includes(name)) return b;
  doc.transact('pd.addToBody', () => doc.setProp(b, 'Group', [...group, name]));
  return b;
}

/** The solid features of a body in chain order (Group order). */
export const bodyFeatures = (doc, body) => (doc.get(body)?.props.Group ?? []).filter((n) => isSolidFeature(doc.get(n)?.type));

/** When a solid feature is deleted, the next one in its body takes over its BaseFeature and the Tip moves back. */
function relinkOnRemove(obj, doc) {
  for (const o of doc.list()) {
    if (o.name === obj.name) continue;
    if (isSolidFeature(o.type) && o.props.BaseFeature === obj.name) { o.props.BaseFeature = obj.props.BaseFeature ?? null; doc.touch(o.name); }
    if (o.type === 'pd.body' && o.props.Tip === obj.name) { o.props.Tip = obj.props.BaseFeature ?? null; doc.touch(o.name); }
  }
}

// ───────────────────────── building: base ± tool

/** The solid before this feature (a copy), or null at the start of a body. */
export const baseShape = (ctx, o) => (o.props.BaseFeature ? ctx.shape(o.props.BaseFeature) : null);

/** Number of solids in a shape. */
export function solidCount(shape) {
  try { return shape.solids?.length ?? (shapeKind(shape) === 'solid' ? 1 : 0); } catch { return 0; }
}

/**
 * The feature's result: the previous solid fused with (additive) or cut by (subtractive) the tool. The tool itself
 * is kept in the result for patterns.
 */
export function combine(ctx, o, tool, additive, extra = {}) {
  if (!tool) throw codeError('noTool');
  const base = baseShape(ctx, o);
  let shape;
  if (additive) shape = base ? base.fuse(tool.clone()) : tool.clone();
  else {
    if (!base) throw codeError('noBaseSolid', 'a subtractive feature needs a solid before it');
    shape = base.cut(tool.clone());
  }
  if (o.props.Refine) { try { shape = refine(ctx.R, shape); } catch { /* keep unrefined */ } }
  if (solidCount(shape) > 1) ctx.warn('multipleSolids');
  return { shape, tool, additive, ...extra };
}

/** A size larger than everything involved (for "through all" and cutting faces): the base's and the shapes' diagonals. */
export function sizeAround(ctx, o, shapes = []) {
  let size = 100;
  const list = [...shapes];
  if (o.props.BaseFeature && ctx.has(o.props.BaseFeature)) { const r = ctx.result(o.props.BaseFeature); if (r.shape) list.push(r.shape); }
  for (const s of list) {
    try {
      const [lo, hi] = s.boundingBox.bounds;
      size = Math.max(size, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 2 + Math.hypot(...lo) + Math.hypot(...hi));
    } catch { /* no box */ }
  }
  return size;
}

// ───────────────────────── profiles

/** The faces of a planar profile (a sketch's regions, a face) and its frame { origin, xDir, yDir, normal }. */
export function sketchProfile(ctx, name) {
  if (!name) throw codeError('noProfile');
  const r = ctx.result(name);
  let made = null;
  if (typeof r.faces === 'function') made = r.faces();
  else if (r.shape) made = r.shape.clone();
  if (!made) throw codeError('noProfile', name);
  let faces;
  const kind = shapeKind(made);
  if (kind === 'face') faces = [made];
  else if (kind === 'wire') faces = [ctx.R.makeFace(made)];
  else faces = made.faces ?? [];
  if (!faces.length) throw codeError('noProfile', name);
  let frame = r.frame;
  if (!frame) { const f = faceFrame(faces[0]); frame = { ...f, yDir: vcross(f.normal, f.xDir) }; }
  if (!frame.yDir) frame = { ...frame, yDir: vcross(frame.normal, frame.xDir) };
  return { faces, frame, result: r };
}

/** Faces as one shape (a compound when there are several). */
export const faceCompound = (R, faces) => (faces.length === 1 ? faces[0] : R.makeCompound(faces));

/** The profile faces swept straight along unit `d` from distance a to b (a < b). */
export function prismBetween(R, faces, d, a, b) {
  const base = faceCompound(R, faces.map((f) => f.clone()));
  const moved = Math.abs(a) > 1e-12 ? base.translate(vscale(d, a)) : base;
  return prism(R, moved, vscale(d, b - a));
}

// ───────────────────────── references: axes, planes, points

/** Standard axes by name. */
export const STD_AXES = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
/** Choices for an axis or direction property. */
export const AXIS_KINDS = ['V_Axis', 'H_Axis', 'N_Axis', 'X', 'Y', 'Z', 'Reference'];
/** Choices for a mirror plane property. */
export const PLANE_KINDS = ['XY', 'XZ', 'YZ', 'H_Axis', 'V_Axis', 'Reference'];

/** A straight edge's line { origin, dir }. */
export function edgeLine(edge) {
  const a = vec3(edge.startPoint); const b = vec3(edge.endPoint);
  const d = vsub(b, a);
  if (vlen(d) < 1e-9) throw codeError('badReference', 'edge is closed');
  return { origin: a, dir: vnorm(d) };
}

/** The frame of a sketch-like result (sketch, datum plane, local coordinate system). */
function frameOfResult(ctx, name) {
  const r = ctx.result(name);
  const f = r.frame;
  if (!f) throw codeError('noSketch', name);
  return f.yDir ? f : { ...f, yDir: vcross(f.normal, f.xDir) };
}

/**
 * An axis { origin, dir }: a sketch's V / H / normal axis, a standard axis, or a reference (a datum line, an edge,
 * a datum plane's normal). `sketch` is the sketch used for the sketch axes when the reference is not one.
 */
export function resolveAxis(ctx, kind, ref, sketch) {
  if (STD_AXES[kind]) return { origin: [0, 0, 0], dir: STD_AXES[kind] };
  if (kind === 'V_Axis' || kind === 'H_Axis' || kind === 'N_Axis') {
    const src = ref?.obj && ctx.result(ref.obj).frame ? ref.obj : sketch;
    const f = frameOfResult(ctx, src);
    return { origin: f.origin, dir: kind === 'V_Axis' ? f.yDir : kind === 'H_Axis' ? f.xDir : f.normal };
  }
  if (!ref?.obj) throw codeError('noReference');
  const r = ctx.result(ref.obj);
  if (!ref.subs?.length) {
    if (r.axis) return { origin: [...r.axis.origin], dir: [...r.axis.dir] };
    if (r.frame) return { origin: r.frame.origin, dir: r.frame.normal };
    if (r.shape && shapeKind(r.shape) === 'edge') return edgeLine(r.shape);
    throw codeError('badReference', ref.obj);
  }
  const [sub] = ctx.subShapes({ obj: ref.obj, subs: [ref.subs[0]] });
  if (!sub) throw codeError('badReference', ref.subs[0]);
  if (/^Edge/.test(ref.subs[0])) {
    if (sub.geomType === 'CIRCLE') {
      // A circular edge: its axis through the centre.
      const p = [0, 0.25, 0.5].map((t) => vec3(sub.pointAt(t)));
      const n = vnorm(vcross(vsub(p[1], p[0]), vsub(p[2], p[0])));
      return { origin: circleCentre(p), dir: n };
    }
    return edgeLine(sub);
  }
  if (/^Face/.test(ref.subs[0])) { const f = faceFrame(sub); return { origin: f.origin, dir: f.normal }; }
  throw codeError('badReference', ref.subs[0]);
}

/** The centre of the circle through three points. */
function circleCentre([a, b, c]) {
  const ab = vsub(b, a); const ac = vsub(c, a);
  const n = vcross(ab, ac); const d = 2 * vdot(n, n);
  if (d < 1e-18) return a;
  const t1 = vscale(vcross(n, ab), vdot(ac, ac)); const t2 = vscale(vcross(ac, n), vdot(ab, ab));
  return vadd(a, vscale(vadd(t1, t2), 1 / d));
}

/**
 * A plane { origin, normal } for mirroring: a standard plane, the plane through a sketch's axis and its normal
 * (H_Axis: mirror across the horizontal axis), or a reference (a face, a datum plane, a sketch's plane).
 */
export function resolvePlane(ctx, kind, ref, sketch) {
  if (kind === 'XY') return { origin: [0, 0, 0], normal: [0, 0, 1] };
  if (kind === 'XZ') return { origin: [0, 0, 0], normal: [0, 1, 0] };
  if (kind === 'YZ') return { origin: [0, 0, 0], normal: [1, 0, 0] };
  if (kind === 'H_Axis' || kind === 'V_Axis') {
    const src = ref?.obj && ctx.result(ref.obj).frame ? ref.obj : sketch;
    const f = frameOfResult(ctx, src);
    return { origin: f.origin, normal: kind === 'H_Axis' ? f.yDir : f.xDir };
  }
  if (!ref?.obj) throw codeError('noReference');
  const r = ctx.result(ref.obj);
  if (!ref.subs?.length) {
    if (r.frame) return { origin: r.frame.origin, normal: r.frame.normal };
    throw codeError('badReference', ref.obj);
  }
  const [face] = ctx.subShapes({ obj: ref.obj, subs: [ref.subs[0]] });
  if (!face || !/^Face/.test(ref.subs[0])) throw codeError('badReference', ref.subs[0]);
  const f = faceFrame(face);
  return { origin: f.origin, normal: f.normal };
}

/** The first sketch-like input among a feature's originals (for sketch axes of patterns). */
export function firstSketchOf(doc, names) {
  for (const n of names ?? []) {
    const o = doc.get(n);
    if (!o) continue;
    for (const key of ['Profile']) if (o.props[key]) return o.props[key];
  }
  return null;
}
