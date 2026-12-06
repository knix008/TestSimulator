// Part Design sketch-based features: pad / pocket (straight extrusions with length, two lengths, through all,
// up to the first / last face or a chosen face, midplane, taper, custom direction), revolution / groove, holes
// (counterbore, countersink, drill point, taper, metric threads), loft, pipe and helix (additive and subtractive).
import { P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { revolveFace, revolveProfileXZ } from '../core/geom.js';
import { placeShape, placementFromFrame, vnorm, vdot, vsub, vcross, vscale, vadd, vlen, compose, inverse } from '../core/placement.js';
import { faceFrame } from './sketcher.js';
import { byId, standalonePoints } from '../cad/sketch.js';
import { splitBy, extendedFace, planeFace, keepFrom, capsAt, volume, vertices } from '../cad/extrude-more.js';
import { helicalGroove } from '../cad/advanced.js';
import { offsetFaceWire, thruSections, shapeKind, pickEdges } from './part.js';
import { THREAD_TYPES, ALL_THREAD_SIZES, CLEARANCE_FITS, HOLE_CUT_TYPES, threadOf, clearanceOf, headCutOf, tappedDepth } from '../cad/hole-standards.js';
import {
  L, solidFeature, combine, sketchProfile, prismBetween, sizeAround, resolveAxis, faceCompound, baseShape,
  vneg, vec3, rad, AXIS_KINDS,
} from './partdesign-core.js';

// ───────────────────────── pad and pocket

export const PAD_TYPES = ['Length', 'TwoLengths', 'ThroughAll', 'UpToFirst', 'UpToLast', 'UpToFace', 'UpToShape'];

/** The properties pads and pockets share (group named after the feature). */
const extrudeProps = (g, length) => [
  P('Profile', 'link', null, L('스케치', 'Profile', g, { linkTypes: ['sketch'] })),
  P('Type', 'enum', 'Length', L('방식', 'Type', g, { options: PAD_TYPES, task: true })),
  P('Length', 'length', length, L('길이', 'Length', g, { min: 1e-7, task: true })),
  P('Length2', 'length', 0, L('두 번째 길이', 'Second length', g, { min: 0 })),
  P('Midplane', 'bool', false, L('대칭 (가운데 평면)', 'Symmetric to plane', g, { task: true })),
  P('Reversed', 'bool', false, L('반대 방향', 'Reversed', g, { task: true })),
  P('Offset', 'length', 0, L('면에서 띄우기', 'Offset to face', g)),
  P('TaperAngle', 'angle', 0, L('테이퍼 각', 'Taper angle', g, { min: -89, max: 89 })),
  P('UpToFace', 'linkSub', null, L('끝 면', 'Up to face', g)),
  P('UpToShape', 'linkSub', null, L('끝 모양', 'Up to shape', g)),
  P('UseCustomVector', 'bool', false, L('사용자 방향', 'Use custom direction', 'Direction')),
  P('Direction', 'vector', [0, 0, 1], L('방향', 'Direction', 'Direction')),
];

/** Long-tool pieces between the sketch plane and the solid's faces: [{ p, s0, s1, inside }] sorted along d. */
function piecesAlong(long, target, origin, d) {
  const inside = (p) => {
    const v = volume(p);
    if (!v) return false;
    try { return volume(p.clone().intersect(target.clone())) > 0.5 * v; } catch { return false; }
  };
  return splitBy(long, target).map((p) => {
    const s = vertices(p).map((q) => vdot(vsub(q, origin), d));
    return { p, s0: Math.min(...s), s1: Math.max(...s), inside: inside(p) };
  }).sort((a, b) => a.s0 - b.s0);
}

/**
 * Up to the first / last face of the solid before the feature: the long tool split by the solid. A pad stops where
 * it first meets material (first) or where the material last ends (last); a pocket goes on until it first leaves
 * the material (first) or until the last material is passed (last).
 */
function upToSolid(long, base, frame, d, additive, last) {
  const pieces = piecesAlong(long, base, frame.origin, d);
  const inside = pieces.filter((x) => x.inside);
  if (!inside.length) throw codeError('endNotReached');
  const eps = 1e-6 * Math.max(1, ...pieces.map((x) => Math.abs(x.s1)));
  let keep;
  if (last) {
    const end = Math.max(...inside.map((x) => x.s1));
    keep = pieces.filter((x) => x.s1 <= end + eps);
  } else if (additive) {
    const start = inside[0].s0;
    keep = pieces.filter((x) => x.s1 <= start + eps && !x.inside);
  } else {
    const firstIn = inside[0].s0;
    const leave = pieces.filter((x) => !x.inside && x.s0 > firstIn + eps);
    const limit = leave.length ? leave[0].s0 : Infinity;
    keep = pieces.filter((x) => x.s0 < limit - eps);
  }
  if (!keep.length) throw codeError('endNotReached');
  let out = keep[0].p;
  for (const x of keep.slice(1)) out = out.fuse(x.p);
  return out;
}

/** The face an up-to-face extrusion stops at (a picked face, or a datum plane), extended past the model. */
function stopFace(ctx, link, big) {
  if (!link?.obj) throw codeError('noUpToFace');
  let face = null;
  if (link.subs?.length) [face] = ctx.subShapes({ obj: link.obj, subs: [link.subs[0]] });
  else {
    const r = ctx.result(link.obj);
    if (r.frame) return planeFace(r.frame.origin, r.frame.normal, big);
    face = r.shape?.clone().faces?.[0] ?? null;
  }
  if (!face) throw codeError('noUpToFace');
  if (face.geomType === 'PLANE') {
    const c = vec3(face.center); const n = vec3(face.normalAt(face.center));
    return planeFace(c, vnorm(n), big);
  }
  return extendedFace(face, big);
}

/** The extrusion tool of a pad (additive) or pocket: the profile swept along the direction as the Type says. */
export function extrusionTool(o, ctx, additive) {
  const p = o.props;
  const R = ctx.R;
  const { faces, frame } = sketchProfile(ctx, p.Profile);
  const n = vnorm(frame.normal);
  let d = additive ? n : vneg(n);
  if (p.UseCustomVector) {
    let v = vnorm(p.Direction);
    if (Math.abs(vdot(v, n)) < 1e-6) throw codeError('directionInPlane');
    if (vdot(v, d) < 0) v = vneg(v);
    d = v;
  }
  if (p.Reversed) d = vneg(d);
  const big = sizeAround(ctx, o, faces);
  const len = p.Length;
  switch (p.Type) {
    case 'TwoLengths': {
      if (len + p.Length2 < 1e-9) throw codeError('badValue', 'length 0');
      return prismBetween(R, faces, d, -p.Length2, len);
    }
    case 'ThroughAll':
      return p.Midplane ? prismBetween(R, faces, d, -big, big) : prismBetween(R, faces, d, 0, big);
    case 'UpToFirst': case 'UpToLast': {
      const base = baseShape(ctx, o);
      if (!base) throw codeError('noBaseSolid');
      const long = prismBetween(R, faces, d, 0, big);
      let tool = upToSolid(long, base, frame, d, additive, p.Type === 'UpToLast');
      if (Math.abs(p.Offset) > 1e-9) tool = trimByOffset(R, tool, faces, d, p.Offset, frame);
      return tool;
    }
    case 'UpToShape': {
      // Up to a whole shape (any object, or its picked faces): stops where the shape is first met.
      const link = p.UpToShape;
      if (!link?.obj) throw codeError('noUpToFace');
      let target = ctx.shape(link.obj);
      if (link.subs?.length) {
        const picked = ctx.subShapes({ obj: link.obj, subs: link.subs });
        target = picked.map((f) => extendedFace(f, big)).reduce((a, b) => a.fuse(b));
        const long = prismBetween(R, faces, d, 0, big * 2);
        return keepFrom(long, target, capsAt(long, frame, d, 0));
      }
      const long = prismBetween(R, faces, d, 0, big * 2);
      let tool = upToSolid(long, target, frame, d, additive, false);
      if (Math.abs(p.Offset) > 1e-9) tool = trimByOffset(R, tool, faces, d, p.Offset, frame);
      return tool;
    }
    case 'UpToFace': {
      const long = prismBetween(R, faces, d, 0, big);
      let cutter = stopFace(ctx, p.UpToFace, big * 2);
      if (Math.abs(p.Offset) > 1e-9) cutter = cutter.translate(vscale(d, p.Offset));
      return keepFrom(long, cutter, capsAt(long, frame, d, 0));
    }
    default: {
      if (Math.abs(p.TaperAngle) > 1e-9 && !p.Midplane) return taperedPrism(ctx, faces, d, len, p.TaperAngle);
      return p.Midplane ? prismBetween(R, faces, d, -len / 2, len / 2) : prismBetween(R, faces, d, 0, len);
    }
  }
}

/** An up-to tool lengthened (offset > 0) or shortened by a distance along d: its far end moved. */
function trimByOffset(R, tool, faces, d, offset, frame) {
  const s = vertices(tool).map((q) => vdot(vsub(q, frame.origin), d));
  const end = Math.max(...s) + offset;
  if (end <= 1e-9) throw codeError('badValue', 'offset');
  return prismBetween(R, faces, d, 0, end);
}

/** A tapered straight extrusion (each face's outline lofted to its offset outline; positive angles narrow). */
function taperedPrism(ctx, faces, d, len, angle) {
  let out = null;
  for (const face of faces) {
    if (face.wires.length > 1) ctx.warn('taperIgnoresHoles');
    const top = offsetFaceWire(ctx, face, -len * Math.tan(rad(angle))).translate(vscale(d, len));
    const s = thruSections(ctx, [face.outerWire(), top], { solid: true, ruled: true });
    out = out ? out.fuse(s) : s;
  }
  return out;
}

const extrudeChildren = (o) => [o.props.Profile].filter(Boolean);

solidFeature('pd.pad', {
  icon: 'pdPad', ko: '패드', en: 'Pad', base: 'Pad',
  tipKo: '스케치를 돌출해 바디에 더합니다.', tipEn: 'Extrudes a sketch and adds it to the body.',
  props: extrudeProps('Pad', 10),
  children: extrudeChildren, hides: extrudeChildren,
  build: (o, ctx) => combine(ctx, o, extrusionTool(o, ctx, true), true),
});

solidFeature('pd.pocket', {
  icon: 'pdPocket', ko: '포켓', en: 'Pocket', base: 'Pocket',
  tipKo: '스케치를 돌출한 모양을 바디에서 파냅니다.', tipEn: 'Cuts an extruded sketch out of the body.',
  props: extrudeProps('Pocket', 5),
  children: extrudeChildren, hides: extrudeChildren,
  build: (o, ctx) => combine(ctx, o, extrusionTool(o, ctx, false), false),
});

// ───────────────────────── revolution and groove

const revolveProps = (g) => [
  P('Profile', 'link', null, L('스케치', 'Profile', g, { linkTypes: ['sketch'] })),
  P('ReferenceAxis', 'enum', 'V_Axis', L('회전축', 'Axis', g, { options: AXIS_KINDS, task: true })),
  P('AxisRef', 'linkSub', null, L('축 참조 (모서리·기준선)', 'Axis reference (edge, datum line)', g)),
  P('Type', 'enum', 'Angle', L('방식', 'Type', g, { options: ['Angle', 'TwoAngles', 'ThroughAll', 'UpToFace'] })),
  P('UpToFace', 'linkSub', null, L('끝 면 (축을 지나는 평면)', 'Up to face (a plane through the axis)', g)),
  P('Angle', 'angle', 360, L('각도', 'Angle', g, { min: 0, max: 360, task: true })),
  P('Angle2', 'angle', 0, L('두 번째 각도', 'Second angle', g, { min: 0, max: 360 })),
  P('Midplane', 'bool', false, L('대칭 (가운데 평면)', 'Symmetric to plane', g)),
  P('Reversed', 'bool', false, L('반대 방향', 'Reversed', g)),
];

/**
 * The angle (0..360, about dir) from the profile to a face through the axis: the profile's centre and the face's
 * centre are both seen from the axis, and the turn between them is the angle to revolve.
 */
export function angleToFace(ctx, link, faces, origin, dir) {
  if (!link?.obj) throw codeError('noUpToFace');
  let centre;
  if (link.subs?.length) {
    const [f] = ctx.subShapes({ obj: link.obj, subs: [link.subs[0]] });
    if (!f) throw codeError('noUpToFace');
    centre = vec3(f.center);
  } else {
    const r = ctx.result(link.obj);
    if (r.frame) centre = vadd(r.frame.origin, vscale(vnorm(r.frame.xDir ?? [1, 0, 0]), 1));
    else centre = vec3(r.shape.faces[0].center);
  }
  const radial = (q) => { const v = vsub(q, origin); return vsub(v, vscale(dir, vdot(v, dir))); };
  const a = radial(vec3(faces[0].center)); const b = radial(centre);
  if (vlen(a) < 1e-9 || vlen(b) < 1e-9) throw codeError('noUpToFace');
  let ang = Math.atan2(vdot(vcross(a, b), dir), vdot(a, b)) * 180 / Math.PI;
  if (ang <= 1e-9) ang += 360;
  return ang;
}

/** The revolved tool of a revolution / groove. */
export function revolutionTool(o, ctx) {
  const p = o.props;
  const { faces } = sketchProfile(ctx, p.Profile);
  const axis = resolveAxis(ctx, p.ReferenceAxis, p.AxisRef, p.Profile);
  const dir = p.Reversed ? vneg(axis.dir) : axis.dir;
  let start = 0; let total = p.Angle;
  if (p.Type === 'TwoAngles') { start = -p.Angle2; total = p.Angle + p.Angle2; }
  else if (p.Type === 'ThroughAll') { total = 360; }
  else if (p.Type === 'UpToFace') total = angleToFace(ctx, p.UpToFace, faces, axis.origin, dir);
  else if (p.Midplane) { start = -p.Angle / 2; }
  if (total < 1e-9) throw codeError('badValue', 'angle 0');
  total = Math.min(360, total);
  let profile = faceCompound(ctx.R, faces);
  if (Math.abs(start) > 1e-12 && total < 360) profile = profile.rotate(start, axis.origin, dir);
  return revolveFace(ctx.R, profile, axis.origin, dir, total);
}

solidFeature('pd.revolution', {
  icon: 'pdRevolution', ko: '회전 돌출', en: 'Revolution', base: 'Revolution',
  tipKo: '스케치를 축 둘레로 돌려 바디에 더합니다.', tipEn: 'Revolves a sketch about an axis and adds it to the body.',
  props: revolveProps('Revolution'),
  children: extrudeChildren, hides: extrudeChildren,
  build: (o, ctx) => combine(ctx, o, revolutionTool(o, ctx), true),
});

solidFeature('pd.groove', {
  icon: 'pdGroove', ko: '회전 홈', en: 'Groove', base: 'Groove',
  tipKo: '스케치를 축 둘레로 돌린 모양을 바디에서 파냅니다.', tipEn: 'Cuts a sketch revolved about an axis out of the body.',
  props: revolveProps('Groove'),
  children: extrudeChildren, hides: extrudeChildren,
  build: (o, ctx) => combine(ctx, o, revolutionTool(o, ctx), false),
});

// ───────────────────────── hole

/** ISO metric coarse threads: [size, nominal diameter, pitch]. */
export const METRIC_COARSE = [
  ['M1.6', 1.6, 0.35], ['M2', 2, 0.4], ['M2.5', 2.5, 0.45], ['M3', 3, 0.5], ['M3.5', 3.5, 0.6], ['M4', 4, 0.7], ['M5', 5, 0.8],
  ['M6', 6, 1], ['M8', 8, 1.25], ['M10', 10, 1.5], ['M12', 12, 1.75], ['M14', 14, 2], ['M16', 16, 2], ['M18', 18, 2.5],
  ['M20', 20, 2.5], ['M22', 22, 2.5], ['M24', 24, 3], ['M27', 27, 3], ['M30', 30, 3.5], ['M33', 33, 3.5], ['M36', 36, 4],
  ['M39', 39, 4], ['M42', 42, 4.5], ['M45', 45, 4.5], ['M48', 48, 5], ['M52', 52, 5], ['M56', 56, 5.5], ['M60', 60, 5.5], ['M64', 64, 6],
];
/** Nominal diameter and pitch of a metric size, or null. */
export const threadSpec = (size) => { const t = METRIC_COARSE.find((x) => x[0] === size); return t ? { size: t[0], major: t[1], pitch: t[2], minor: t[1] - 1.0825 * t[2] } : null; };

/** The hole centres of a sketch in sketch coordinates: its circles' centres and its free points. */
export function holeCentres(geom) {
  const out = [];
  for (const e of geom.entities) {
    if (e.type !== 'circle' || e.construction) continue;
    const c = byId(geom, e.c);
    if (c) out.push([c.x, c.y]);
  }
  for (const pt of standalonePoints(geom)) if (!pt.construction) out.push([pt.x, pt.y]);
  return out;
}

/**
 * The hole's half cross-section [[r, z], …] (z = 0 on the sketch plane, negative into the material) and its depth:
 * counterbore / countersink at the top, straight or tapered wall, flat or pointed bottom.
 */
export function holeSection(p, depth, radius) {
  const pts = [[0, 0]];
  let z = 0;
  if (p.HoleCutType === 'Counterbore') {
    const rc = Math.max(radius, p.HoleCutDiameter / 2); const dc = Math.min(p.HoleCutDepth, depth);
    pts.push([rc, 0], [rc, -dc]);
    z = -dc;
  } else if (p.HoleCutType === 'Countersink') {
    const rc = Math.max(radius, p.HoleCutDiameter / 2);
    const dc = Math.min((rc - radius) / Math.tan(rad(p.CountersinkAngle / 2)), depth);
    pts.push([rc, 0]);
    z = -dc;
  } else if (p.HoleCutType === 'Counterdrill') {
    // A counterbore whose floor is a cone of the countersink angle (a stepped drill).
    const rc = Math.max(radius, p.HoleCutDiameter / 2); const dc = Math.min(p.HoleCutDepth, depth);
    const cone = Math.min((rc - radius) / Math.tan(rad(p.CountersinkAngle / 2)), depth - dc);
    pts.push([rc, 0], [rc, -dc]);
    z = -dc - cone;
  }
  pts.push([radius, z]);
  let rb = radius;
  if (p.Tapered && Math.abs(p.TaperedAngle - 90) > 1e-9) {
    rb = radius - (depth + z) / Math.tan(rad(p.TaperedAngle));
    if (rb <= 1e-6) throw codeError('badValue', 'taper closes the hole');
  }
  const tip = p.DrillPoint === 'Angled' && p.DepthType !== 'ThroughAll' ? rb / Math.tan(rad(p.DrillPointAngle / 2)) : 0;
  // "Drill point counts for the depth": the tip ends at the depth, the straight wall is shorter.
  const wall = p.DrillForDepth && tip ? Math.max(-z + 1e-6, depth - tip) : depth;
  pts.push([rb, -wall]);
  pts.push([0, -wall - tip]);
  return pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 1e-9);
}

/** How far the solid before the feature reaches from `at` along `dir` (a through thread's length), plus a pitch. */
function throughLength(ctx, o, at, dir, pitch) {
  const base = baseShape(ctx, o);
  if (!base) return pitch;
  const s = vertices(base).map((q) => vdot(vsub(q, at), dir));
  return Math.max(pitch, Math.max(...s) + pitch);
}

/**
 * What a hole's standard settings make of it: the thread (tapped holes), the drill diameter (the tap drill, the
 * clearance hole of the fit, or the diameter given) and the head cut of a standard screw. { thread, diameter, props }.
 */
export function holeSpec(p) {
  const type = p.ThreadType && p.ThreadType !== 'None' ? p.ThreadType : p.Threaded ? 'ISOMetricProfile' : null;
  const thread = type && p.Threaded ? threadOf(type, p.ThreadSize) : null;
  let diameter = p.Diameter;
  if (thread) diameter = thread.minor;
  else if (type) diameter = clearanceOf(type, p.ThreadSize, p.ThreadFit) ?? p.Diameter;
  const props = { ...p };
  // Pipe threads (NPT, BSPT) taper: the hole narrows 1 in 16 on the diameter.
  if (thread?.taper) { props.Tapered = true; props.TaperedAngle = 90 - thread.taper; }
  const head = headCutOf(p.HoleCutType, p.ThreadSize);
  if (head) {
    props.HoleCutType = head.kind; props.HoleCutDiameter = head.diameter;
    if (head.kind === 'Counterbore') props.HoleCutDepth = head.depth; else props.CountersinkAngle = head.angle;
  }
  return { thread, diameter, props };
}

/** The tool of a hole feature: the revolved section at every centre, axis along the sketch normal into the material. */
export function holeTool(o, ctx) {
  const p = o.props;
  const R = ctx.R;
  const r = ctx.result(p.Profile);
  if (!r.sketch || !r.frame) throw codeError('noSketch', p.Profile);
  const frame = r.frame;
  const centres = holeCentres(r.sketch);
  if (!centres.length) throw codeError('noHolePositions');
  const spec = holeSpec(p);
  const thread = spec.thread;
  const radius = spec.diameter / 2;
  const depth = p.DepthType === 'ThroughAll' ? sizeAround(ctx, o) : p.Depth;
  const section = holeSection(spec.props, depth, radius);
  const local = revolveProfileXZ(R, section);
  // Local +Z is the surface's outside: the hole runs down −Z (Reversed: the other way).
  const up = p.Reversed ? vneg(frame.normal) : frame.normal;
  const tools = []; const threads = []; const lines = [];
  for (const [u, v] of centres) {
    const at = vadd(frame.origin, vadd(vscale(frame.xDir, u), vscale(frame.yDir, v)));
    const placement = placementFromFrame({ origin: at, xDir: frame.xDir, normal: up });
    let t = placeShape(local.clone(), placement);
    if (thread) {
      let tdepth = p.DepthType === 'ThroughAll' ? throughLength(ctx, o, at, vneg(up), thread.pitch) : p.Depth;
      if (p.ThreadDepthType === 'Dimension') tdepth = Math.min(tdepth, p.ThreadDepth);
      else if (p.ThreadDepthType === 'Tapped (DIN 76)' && p.DepthType !== 'ThroughAll') tdepth = Math.max(thread.pitch, p.Depth - 3 * thread.pitch);
      threads.push({ centre: at, axis: vneg(up), major: thread.major, minor: thread.minor, pitch: thread.pitch, depth: tdepth, size: thread.size, standard: thread.type, leftHanded: p.ThreadDirection === 'Left', modeled: Boolean(p.ModelThread) });
      // The cosmetic thread: the major-diameter circle at the top of the hole.
      const yDir = vcross(up, frame.xDir);
      lines.push({ points: Array.from({ length: 49 }, (_, i) => { const a = (2 * Math.PI * i) / 48; return vadd(at, vadd(vscale(frame.xDir, (thread.major / 2) * Math.cos(a)), vscale(yDir, (thread.major / 2) * Math.sin(a)))); }), construction: true });
      if (p.ModelThread) {
        const groove = helicalGroove(at, vneg(up), frame.xDir, thread.minor / 2, thread.pitch, tdepth, true, p.ThreadDirection === 'Left');
        t = t.fuse(groove);
      }
    }
    tools.push(t);
  }
  let tool = tools[0];
  for (const t of tools.slice(1)) tool = tool.fuse(t);
  return { tool, threads, lines, centres: centres.length };
}

const THREAD_TYPE_LABELS = {
  None: { ko: '없음 (지름 직접)', en: 'None (diameter)' }, ISOMetricProfile: { ko: 'ISO 미터 보통 나사', en: 'ISO metric coarse' },
  ISOMetricFineProfile: { ko: 'ISO 미터 가는 나사', en: 'ISO metric fine' }, UNC: { ko: 'UNC (유니파이 보통)', en: 'UNC (unified coarse)' },
  UNF: { ko: 'UNF (유니파이 가는)', en: 'UNF (unified fine)' }, UNEF: { ko: 'UNEF (유니파이 아주 가는)', en: 'UNEF (unified extra fine)' },
  NPT: { ko: 'NPT (관용 테이퍼)', en: 'NPT (pipe taper)' }, BSPP: { ko: 'BSPP (관용 평행, G)', en: 'BSPP (pipe parallel, G)' }, BSPT: { ko: 'BSPT (관용 테이퍼, R)', en: 'BSPT (pipe taper, R)' },
};
const HOLE_CUT_LABELS = {
  None: { ko: '없음', en: 'None' }, Counterbore: { ko: '카운터보어', en: 'Counterbore' }, Countersink: { ko: '카운터싱크', en: 'Countersink' }, Counterdrill: { ko: '카운터드릴', en: 'Counterdrill' },
  'ISO 4762': { ko: 'ISO 4762 (육각 구멍 볼트 자리)', en: 'ISO 4762 (socket head cap screw)' }, 'ISO 7380': { ko: 'ISO 7380 (둥근 머리 볼트 자리)', en: 'ISO 7380 (button head screw)' },
  'ISO 10642': { ko: 'ISO 10642 (접시 머리 볼트 자리)', en: 'ISO 10642 (countersunk socket screw)' }, 'ISO 2009': { ko: 'ISO 2009 (접시 머리 나사 자리)', en: 'ISO 2009 (slotted countersunk screw)' },
  'ASME B18.3.1A': { ko: 'ASME B18.3.1A (인치 볼트 자리)', en: 'ASME B18.3.1A (inch socket head)' },
};

solidFeature('pd.hole', {
  icon: 'pdHole', ko: '구멍', en: 'Hole', base: 'Hole',
  tipKo: '스케치의 원 중심과 점마다 구멍을 뚫습니다(카운터보어·카운터싱크·나사).', tipEn: 'Drills a hole at every circle centre and point of a sketch (counterbore, countersink, thread).',
  props: [
    P('Profile', 'link', null, L('스케치', 'Profile', 'Hole', { linkTypes: ['sketch'] })),
    P('Diameter', 'length', 6, L('지름', 'Diameter', 'Hole', { min: 1e-4, task: true })),
    P('DepthType', 'enum', 'Dimension', L('깊이 방식', 'Depth type', 'Hole', { options: ['Dimension', 'ThroughAll'], task: true })),
    P('Depth', 'length', 10, L('깊이', 'Depth', 'Hole', { min: 1e-4, task: true })),
    P('Reversed', 'bool', false, L('반대 방향', 'Reversed', 'Hole')),
    P('DrillPoint', 'enum', 'Angled', L('드릴 끝', 'Drill point', 'Drill point', { options: ['Flat', 'Angled'] })),
    P('DrillPointAngle', 'angle', 118, L('드릴 끝 각', 'Drill point angle', 'Drill point', { min: 1, max: 179 })),
    P('DrillForDepth', 'bool', false, L('드릴 끝까지 깊이에 넣기', 'Drill point counts for depth', 'Drill point')),
    P('HoleCutType', 'enum', 'None', L('구멍 머리', 'Hole cut type', 'Hole cut', { options: HOLE_CUT_TYPES, task: true, optionLabels: HOLE_CUT_LABELS })),
    P('HoleCutDiameter', 'length', 11, L('머리 지름', 'Hole cut diameter', 'Hole cut', { min: 0 })),
    P('HoleCutDepth', 'length', 6, L('머리 깊이', 'Hole cut depth', 'Hole cut', { min: 0 })),
    P('CountersinkAngle', 'angle', 90, L('카운터싱크 각', 'Countersink angle', 'Hole cut', { min: 1, max: 179 })),
    P('Threaded', 'bool', false, L('나사 구멍', 'Threaded', 'Thread', { task: true })),
    P('ThreadType', 'enum', 'None', L('나사 규격', 'Thread standard', 'Thread', { options: THREAD_TYPES, task: true, optionLabels: THREAD_TYPE_LABELS })),
    P('ThreadSize', 'enum', 'M6', L('나사 크기', 'Thread size', 'Thread', { options: ALL_THREAD_SIZES, task: true, optionLabels: Object.fromEntries(ALL_THREAD_SIZES.map((s) => [s, { ko: s, en: s }])) })),
    P('ThreadFit', 'enum', 'Standard', L('여유 구멍 맞춤', 'Clearance fit', 'Thread', { options: CLEARANCE_FITS, optionLabels: { Close: { ko: '꼭 맞게', en: 'Close' }, Standard: { ko: '표준', en: 'Standard' }, Wide: { ko: '넉넉하게', en: 'Wide' } } })),
    P('ThreadDirection', 'enum', 'Right', L('나사 방향', 'Thread direction', 'Thread', { options: ['Right', 'Left'], optionLabels: { Right: { ko: '오른나사', en: 'Right hand' }, Left: { ko: '왼나사', en: 'Left hand' } } })),
    P('ThreadDepthType', 'enum', 'Hole depth', L('나사 깊이 방식', 'Thread depth type', 'Thread', { options: ['Hole depth', 'Dimension', 'Tapped (DIN 76)'], optionLabels: { 'Hole depth': { ko: '구멍 깊이', en: 'Hole depth' }, Dimension: { ko: '치수', en: 'Dimension' }, 'Tapped (DIN 76)': { ko: '탭 (DIN 76)', en: 'Tapped (DIN 76)' } } })),
    P('ThreadDepth', 'length', 8, L('나사 깊이', 'Thread depth', 'Thread', { min: 1e-4 })),
    P('ModelThread', 'bool', false, L('나사산 모델링 (끄면 표시용 나사)', 'Model thread (off: cosmetic)', 'Thread')),
    P('Tapered', 'bool', false, L('테이퍼', 'Tapered', 'Taper')),
    P('TaperedAngle', 'angle', 90, L('테이퍼 각 (90 = 곧음)', 'Taper angle (90 = straight)', 'Taper', { min: 1, max: 179 })),
  ],
  children: extrudeChildren, hides: extrudeChildren,
  build: (o, ctx) => {
    const { tool, threads, lines, centres } = holeTool(o, ctx);
    return combine(ctx, o, tool, false, { threads, lines, holes: centres });
  },
});

// ───────────────────────── loft

/** A section's outline: a sketch's (or face's) outer wire, a wire, or a point (a loft may end in a point). */
export function sectionWire(ctx, name) {
  const r = ctx.result(name);
  if (r.points?.length === 1 && !r.lines?.length && r.shape && shapeKind(r.shape) === 'vertex') return r.shape.clone();
  let s = null;
  if (typeof r.faces === 'function') { try { s = r.faces(); } catch { s = null; } }
  if (!s) s = r.shape?.clone();
  if (!s) throw codeError('noShape', name);
  const kind = shapeKind(s);
  if (kind === 'face') return s.outerWire();
  if (kind === 'wire' || kind === 'vertex') return s;
  if (kind === 'edge') return ctx.R.assembleWire([s]);
  if (s.faces?.length) return s.faces[0].outerWire();
  if (s.wires?.length) return s.wires[0];
  if (s.edges?.length) return ctx.R.assembleWire(s.edges);
  throw codeError('noWire', name);
}

const loftProps = (g) => [
  P('Profile', 'link', null, L('첫 단면', 'Profile', g)),
  P('Sections', 'linkList', [], L('단면들', 'Sections', g)),
  P('Ruled', 'bool', false, L('직선 면', 'Ruled', g)),
  P('Closed', 'bool', false, L('닫기', 'Closed', g)),
];
const loftInputs = (o) => [o.props.Profile, ...o.props.Sections].filter(Boolean);

/** The loft tool through the profile and the sections. */
export function loftTool(o, ctx) {
  const names = loftInputs(o);
  if (names.length < 2) throw codeError('needTwo');
  const wires = names.map((n) => sectionWire(ctx, n));
  if (o.props.Closed) wires.push(sectionWire(ctx, names[0]));
  return thruSections(ctx, wires, { solid: true, ruled: o.props.Ruled });
}

solidFeature('pd.additiveLoft', {
  icon: 'pdAdditiveLoft', ko: '더하기 로프트', en: 'Additive loft', base: 'AdditiveLoft',
  tipKo: '여러 단면을 이어 만든 입체를 더합니다.', tipEn: 'Adds a solid through several sections.',
  props: loftProps('Loft'), children: loftInputs, hides: loftInputs,
  build: (o, ctx) => combine(ctx, o, loftTool(o, ctx), true),
});
solidFeature('pd.subtractiveLoft', {
  icon: 'pdSubtractiveLoft', ko: '빼기 로프트', en: 'Subtractive loft', base: 'SubtractiveLoft',
  tipKo: '여러 단면을 이어 만든 입체를 파냅니다.', tipEn: 'Cuts a solid through several sections out of the body.',
  props: loftProps('Loft'), children: loftInputs, hides: loftInputs,
  build: (o, ctx) => combine(ctx, o, loftTool(o, ctx), false),
});

// ───────────────────────── pipe

/** Fixed mode: the profile as drawn, turned to a given normal and X direction, or to a reference's frame. */
export const PIPE_FIXED_FRAMES = ['Profile frame', 'Custom frame', 'Reference frame'];
const PIPE_FIXED_LABELS = {
  'Profile frame': { ko: '단면 그대로', en: 'Profile as drawn' },
  'Custom frame': { ko: '방향 지정 (법선·X 방향)', en: 'Given directions (normal, X direction)' },
  'Reference frame': { ko: '참조 좌표계', en: 'Reference frame' },
};
const pipeProps = (g) => [
  P('Profile', 'link', null, L('단면', 'Profile', g)),
  P('Spine', 'linkSub', null, L('경로', 'Path', g)),
  P('Mode', 'enum', 'Standard', L('방향 방식', 'Orientation mode', g, { options: PIPE_MODES })),
  P('Binormal', 'vector', [0, 0, 1], L('고정 종법선', 'Binormal vector', g)),
  P('AuxiliarySpine', 'linkSub', null, L('보조 경로', 'Auxiliary path', g)),
  P('AuxiliaryCurvilinear', 'bool', true, L('보조 경로 길이 비례', 'Auxiliary curvilinear equivalence', g)),
  P('FixedFrame', 'enum', 'Profile frame', L('고정 방식의 방향', 'Fixed mode frame', g, { options: PIPE_FIXED_FRAMES, optionLabels: PIPE_FIXED_LABELS })),
  P('FixedNormal', 'vector', [0, 0, 1], L('고정 방향: 단면 법선', 'Fixed frame: profile normal', g)),
  P('FixedXDirection', 'vector', [1, 0, 0], L('고정 방향: 단면 X 방향', 'Fixed frame: profile X direction', g)),
  P('FixedReference', 'linkSub', null, L('고정 방향: 참조 (기준 평면·좌표계·평평한 면)', 'Fixed frame: reference (datum plane, coordinate system, flat face)', g)),
  P('Transition', 'enum', 'Transformed', L('모서리 전환', 'Transition', g, { options: ['Transformed', 'Right corner', 'Round corner'] })),
  P('Transformation', 'enum', 'Constant', L('단면 변화', 'Profile transformation', g, { options: ['Constant', 'Multisection'] })),
  P('Sections', 'linkList', [], L('중간 단면들', 'Sections', g)),
];
/** Pipe orientation modes: corrected Frenet (standard), a fixed frame, Frenet, an auxiliary path, a fixed binormal. */
export const PIPE_MODES = ['Standard', 'Fixed', 'Frenet', 'Auxiliary', 'Binormal'];
const pipeInputs = (o) => [o.props.Profile, o.props.Spine?.obj, o.props.AuxiliarySpine?.obj, ...(o.props.Sections ?? [])].filter(Boolean);

/** The path of a pipe: picked edges of an object, else all edges of a sketch / wire. */
function spineWire(ctx, link) {
  if (!link?.obj) throw codeError('noSpine');
  const s = ctx.shape(link.obj);
  if (link.subs?.length) {
    const edges = pickEdges(s, link.subs);
    if (!edges.length) throw codeError('noSpine');
    return ctx.R.assembleWire(edges);
  }
  const kind = shapeKind(s);
  if (kind === 'wire') return s;
  if (kind === 'edge') return ctx.R.assembleWire([s]);
  return ctx.R.assembleWire(s.edges);
}

/** Sweeps a section along a path (BRepOffsetAPI_MakePipeShell), closed into a solid. */
export function sweepSolid(ctx, wire, spine, { frenet = false, binormal = null, transition = 'Transformed', fixed = null, auxiliary = null, curvilinear = true, sections = [] } = {}) {
  const oc = ctx.R.getOC();
  const mk = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped);
  if (auxiliary) mk.SetMode(auxiliary.wrapped, curvilinear, oc.BRepFill_TypeOfContact.BRepFill_NoContact);
  else if (fixed) mk.SetMode(new oc.gp_Ax2(new oc.gp_Pnt(...fixed.origin), new oc.gp_Dir(...vnorm(fixed.normal)), new oc.gp_Dir(...vnorm(fixed.xDir))));
  else if (binormal) mk.SetMode(new oc.gp_Dir(...vnorm(binormal)));
  else mk.SetMode(frenet);
  const T = oc.BRepBuilderAPI_TransitionMode;
  mk.SetTransitionMode(transition === 'Right corner' ? T.BRepBuilderAPI_RightCorner : transition === 'Round corner' ? T.BRepBuilderAPI_RoundCorner : T.BRepBuilderAPI_Transformed);
  mk.Add(wire.wrapped, false, false);
  for (const sec of sections) mk.Add(sec.wrapped, false, false);
  mk.Build(new oc.Message_ProgressRange());
  if (!mk.IsDone()) { mk.delete(); throw codeError('kernel', 'sweep'); }
  mk.MakeSolid();
  const s = ctx.R.cast(mk.Shape());
  mk.delete();
  return s;
}

/** The fixed mode's target frame { normal, xDir } (null: the profile as drawn). */
function pipeFixedFrame(ctx, p) {
  if (p.FixedFrame === 'Custom frame') {
    if (vlen(p.FixedNormal ?? [0, 0, 0]) < 1e-12) throw codeError('badValue', 'FixedNormal');
    return { normal: vnorm(p.FixedNormal), xDir: p.FixedXDirection ?? [1, 0, 0] };
  }
  if (p.FixedFrame !== 'Reference frame') return null;
  const ref = p.FixedReference;
  if (!ref?.obj) throw codeError('noReference');
  if (ref.subs?.length) {
    const [f] = ctx.subShapes({ obj: ref.obj, subs: [ref.subs[0]] });
    if (!f || shapeKind(f) !== 'face') throw codeError('badReference', ref.subs[0]);
    return faceFrame(f);
  }
  const fr = ctx.result(ref.obj).frame;
  if (!fr) throw codeError('badReference', ref.obj);
  return fr;
}

/** The plane frame of a pipe's profile: its sketch's frame, else the frame of its (planar) face. */
function profileFrame(ctx, name, wire) {
  const fr = ctx.result(name).frame;
  if (fr?.normal) return fr;
  try { return faceFrame(ctx.R.makeFace(wire.clone())); } catch { return { normal: [0, 0, 1], xDir: [1, 0, 0] }; }
}

/** The pipe tool: the profile swept along the spine. */
export function pipeTool(o, ctx) {
  const p = o.props;
  let wire = sectionWire(ctx, p.Profile);
  const opts = { frenet: p.Mode === 'Frenet', transition: p.Transition };
  if (p.Mode === 'Binormal') opts.binormal = p.Binormal;
  if (p.Mode === 'Fixed') {
    // A fixed frame: the profile keeps its orientation all along the path, as drawn or first turned (about the
    // path's start) so that its plane's normal and X direction are the given ones.
    const target = pipeFixedFrame(ctx, p);
    if (target) {
      const spine = spineWire(ctx, p.Spine);
      const start = vec3(spine.startPoint ?? spine.edges[0].startPoint);
      const prof = profileFrame(ctx, p.Profile, wire);
      const turn = compose(placementFromFrame({ normal: target.normal, xDir: target.xDir }), inverse(placementFromFrame({ normal: prof.normal, xDir: prof.xDir })));
      const about = compose({ base: start, axis: [0, 0, 1], angle: 0 }, compose(turn, { base: vneg(start), axis: [0, 0, 1], angle: 0 }));
      wire = placeShape(wire, about);
      opts.fixed = { origin: start, normal: target.normal, xDir: target.xDir };
    } else {
      const n = vec3(wire.edges[0].startPoint); const z = [0, 0, 1];
      opts.fixed = { origin: n, normal: z, xDir: [1, 0, 0] };
    }
  }
  if (p.Mode === 'Auxiliary') {
    if (!p.AuxiliarySpine?.obj) throw codeError('noSpine');
    opts.auxiliary = spineWire(ctx, p.AuxiliarySpine); opts.curvilinear = p.AuxiliaryCurvilinear;
  }
  if (p.Transformation === 'Multisection') opts.sections = (p.Sections ?? []).map((n) => sectionWire(ctx, n));
  return sweepSolid(ctx, wire, spineWire(ctx, p.Spine), opts);
}

solidFeature('pd.additivePipe', {
  icon: 'pdAdditivePipe', ko: '더하기 파이프', en: 'Additive pipe', base: 'AdditivePipe',
  tipKo: '단면을 경로를 따라 쓸어 만든 입체를 더합니다.', tipEn: 'Adds a profile swept along a path.',
  props: pipeProps('Pipe'), children: pipeInputs, hides: pipeInputs,
  build: (o, ctx) => combine(ctx, o, pipeTool(o, ctx), true),
});
solidFeature('pd.subtractivePipe', {
  icon: 'pdSubtractivePipe', ko: '빼기 파이프', en: 'Subtractive pipe', base: 'SubtractivePipe',
  tipKo: '단면을 경로를 따라 쓸어 만든 입체를 파냅니다.', tipEn: 'Cuts a profile swept along a path out of the body.',
  props: pipeProps('Pipe'), children: pipeInputs, hides: pipeInputs,
  build: (o, ctx) => combine(ctx, o, pipeTool(o, ctx), false),
});

// ───────────────────────── helix

const helixProps = (g) => [
  P('Profile', 'link', null, L('단면 스케치', 'Profile', g, { linkTypes: ['sketch'] })),
  P('ReferenceAxis', 'enum', 'V_Axis', L('축', 'Axis', g, { options: AXIS_KINDS, task: true })),
  P('AxisRef', 'linkSub', null, L('축 참조', 'Axis reference', g)),
  P('Mode', 'enum', 'pitch-height', L('정의 방식', 'Mode', g, { options: ['pitch-height', 'pitch-turns', 'height-turns', 'height-turns-growth'] })),
  P('Growth', 'length', 0, L('바퀴당 반지름 증가', 'Radial growth per turn', g)),
  P('Pitch', 'length', 10, L('피치', 'Pitch', g, { min: 1e-4, task: true })),
  P('Height', 'length', 30, L('높이', 'Height', g, { min: 1e-4, task: true })),
  P('Turns', 'float', 3, L('바퀴 수', 'Turns', g, { min: 0.01, max: 1000 })),
  P('Angle', 'angle', 0, L('원뿔 각', 'Cone angle', g, { min: -89, max: 89 })),
  P('LeftHanded', 'bool', false, L('왼나사', 'Left handed', g)),
  P('Reversed', 'bool', false, L('반대 방향', 'Reversed', g)),
];

/** Pitch, height and turns of a helix feature by its mode. */
export function helixSize(p) {
  if (p.Mode === 'pitch-turns') return { pitch: p.Pitch, height: p.Pitch * p.Turns, turns: p.Turns };
  if (p.Mode === 'height-turns') return { pitch: p.Height / p.Turns, height: p.Height, turns: p.Turns };
  if (p.Mode === 'height-turns-growth') return { pitch: p.Height / p.Turns, height: p.Height, turns: p.Turns, growth: p.Growth };
  return { pitch: p.Pitch, height: p.Height, turns: p.Height / p.Pitch };
}

/** The helix tool: the profile swept along a helix about the axis through the profile's centre (binormal mode). */
export function helixTool(o, ctx) {
  const p = o.props;
  const R = ctx.R;
  const { faces } = sketchProfile(ctx, p.Profile);
  const axis = resolveAxis(ctx, p.ReferenceAxis, p.AxisRef, p.Profile);
  const dir = vnorm(p.Reversed ? vneg(axis.dir) : axis.dir);
  const face = faces[0];
  if (faces.length > 1) ctx.warn('helixUsesFirstRegion');
  const c = vec3(face.center);
  const rel = vsub(c, axis.origin);
  const along = vdot(rel, dir);
  const radial = vsub(rel, vscale(dir, along));
  const r0 = vlen(radial);
  if (r0 < 1e-6) throw codeError('badValue', 'profile on the axis');
  const u = vscale(radial, 1 / r0);
  const w = vcross(dir, u);
  const { height, turns, growth = null } = helixSize(p);
  if (!(turns > 0) || !(height >= 0) || (!(height > 0) && growth === null)) throw codeError('badValue', 'helix size');
  // A growth mode grows the radius by `growth` per turn (a flat spiral when the height is 0); else the cone angle does.
  const tanA = growth !== null ? (height > 0 ? growth * turns / height : 0) : Math.tan(rad(p.Angle));
  const hand = p.LeftHanded ? -1 : 1;
  const steps = Math.max(24, Math.ceil(turns * 48));
  const start = vadd(axis.origin, vscale(dir, along));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const z = height * t; const a = hand * 2 * Math.PI * turns * t; const rr = growth !== null ? r0 + growth * turns * t : r0 + z * tanA;
    pts.push(vadd(start, vadd(vscale(dir, z), vadd(vscale(u, rr * Math.cos(a)), vscale(w, rr * Math.sin(a))))));
  }
  const curve = R.makeBSplineApproximation(pts, { tolerance: 1e-5, degMax: 5, smoothing: null });
  const spine = R.assembleWire([curve]);
  return sweepSolid(ctx, face.outerWire(), spine, { binormal: dir });
}

solidFeature('pd.additiveHelix', {
  icon: 'pdAdditiveHelix', ko: '더하기 나선', en: 'Additive helix', base: 'AdditiveHelix',
  tipKo: '단면을 나선을 따라 쓸어 만든 입체를 더합니다(스프링).', tipEn: 'Adds a profile swept along a helix (a spring).',
  props: helixProps('Helix'), children: extrudeChildren, hides: extrudeChildren,
  build: (o, ctx) => combine(ctx, o, helixTool(o, ctx), true),
});
solidFeature('pd.subtractiveHelix', {
  icon: 'pdSubtractiveHelix', ko: '빼기 나선', en: 'Subtractive helix', base: 'SubtractiveHelix',
  tipKo: '단면을 나선을 따라 쓸어 만든 입체를 파냅니다(나사 홈).', tipEn: 'Cuts a profile swept along a helix out of the body (a thread groove).',
  props: helixProps('Helix'), children: extrudeChildren, hides: extrudeChildren,
  build: (o, ctx) => combine(ctx, o, helixTool(o, ctx), false),
});
