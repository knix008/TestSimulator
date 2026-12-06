// The attacher: where an attachable object (a sketch, a datum plane, a local coordinate system, an attached Part
// shape) sits, from its references and its attachment mode, before its attachment offset. References are
// { obj, subs } links; each picked sub-element (Vertex3, Edge2, Face1) or whole object is one reference.
//
// Modes (frames: origin, X direction, normal = local Z):
//   Translate            origin at the first point, the world's axes
//   ObjectXY/XZ/YZ       the referenced object's own placement (or frame), its XY / XZ / YZ plane
//   FlatFace             on a planar face
//   TangentPlane         tangent to a curved face at a point (face, vertex)
//   NormalToEdge         normal to a curve at its start, or at a picked vertex (edge [, vertex])
//   FrenetNB/TN/TB       the curve's Frenet frame at that point: the plane of the normal and binormal, …
//   Concentric           on a circle's plane, at its centre
//   SectionOfRevolution  the plane through a circle's axis and its start point
//   ThreePointsPlane     through three points (X from the first to the second)
//   ThreePointsNormal    through the first two points, normal to the plane of the three
//   InertialCS           at the centre of mass along the principal axes of inertia
//   OZX, OZY, OXY, OXZ, OYZ, OYX   origin at ref 1, first axis toward / along ref 2, second from ref 3
import { compose, normalizePlacement, placementFromFrame, vadd, vcross, vdot, vlen, vnorm, vscale, vsub } from '../core/placement.js';

export const ATTACH_MODES = ['Deactivated', 'Translate', 'ObjectXY', 'ObjectXZ', 'ObjectYZ', 'FlatFace', 'TangentPlane', 'NormalToEdge', 'FrenetNB', 'FrenetTN', 'FrenetTB', 'Concentric', 'SectionOfRevolution', 'ThreePointsPlane', 'ThreePointsNormal', 'InertialCS', 'OZX', 'OZY', 'OXY', 'OXZ', 'OYZ', 'OYX'];

/** Korean and English names of the modes (task panels and property choices). */
export const ATTACH_MODE_WORDS = {
  Deactivated: ['사용 안 함', 'Deactivated'], Translate: ['원점만 옮기기', 'Translate origin'], ObjectXY: ['객체 XY', 'Object XY'], ObjectXZ: ['객체 XZ', 'Object XZ'], ObjectYZ: ['객체 YZ', 'Object YZ'],
  FlatFace: ['평평한 면', 'Flat face'], TangentPlane: ['면에 접하는 평면', 'Tangent plane'], NormalToEdge: ['곡선에 수직', 'Normal to edge'],
  FrenetNB: ['프레네 NB', 'Frenet NB'], FrenetTN: ['프레네 TN', 'Frenet TN'], FrenetTB: ['프레네 TB', 'Frenet TB'], Concentric: ['원과 동심', 'Concentric'],
  SectionOfRevolution: ['회전 단면', 'Section of revolution'], ThreePointsPlane: ['세 점 평면', 'Plane by 3 points'], ThreePointsNormal: ['세 점에 수직', 'Normal to 3 points'],
  InertialCS: ['관성 좌표계', 'Inertia coordinate system'], OZX: ['원점·Z·X 맞춤', 'Align O-Z-X'], OZY: ['원점·Z·Y 맞춤', 'Align O-Z-Y'], OXY: ['원점·X·Y 맞춤', 'Align O-X-Y'],
  OXZ: ['원점·X·Z 맞춤', 'Align O-X-Z'], OYZ: ['원점·Y·Z 맞춤', 'Align O-Y-Z'], OYX: ['원점·Y·X 맞춤', 'Align O-Y-X'],
};
/** optionLabels for an enum property of these modes. */
export const attachModeLabels = (modes = ATTACH_MODES) => Object.fromEntries(modes.map((m) => [m, { ko: ATTACH_MODE_WORDS[m]?.[0] ?? m, en: ATTACH_MODE_WORDS[m]?.[1] ?? m }]));

const vec = (p) => (Array.isArray(p) ? [p[0], p[1], p[2]] : [p.x, p.y, p.z]);
const kindOf = (s) => ({ Vertex: 'vertex', Edge: 'edge', Face: 'face', Wire: 'wire', Solid: 'solid', Shell: 'shell', Compound: 'compound' }[s?.constructor?.name] ?? 'shape');
/** A unit vector at right angles to z (world X made perpendicular, else world Y). */
const anyPerp = (z) => { const x = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; return vnorm(vsub(x, vscale(z, vdot(x, z)))); };

function fail(code, detail) { const e = new Error(detail ? `${code}: ${detail}` : code); e.code = code; throw e; }

/**
 * The references as things: [{ kind: 'vertex'|'edge'|'face'|'object', shape, point, result, obj }]. A whole object
 * without a shape (a sketch, a datum) brings its frame.
 */
export function resolveRefs(ctx, refs) {
  const out = [];
  for (const ref of refs ?? []) {
    if (!ref?.obj) continue;
    const r = ctx.result(ref.obj);
    if (!ref.subs?.length) { out.push({ kind: 'object', obj: ref.obj, result: r, shape: r.shape ?? null }); continue; }
    for (const s of ctx.subShapes(ref)) {
      const k = kindOf(s);
      const item = { kind: k, shape: s, obj: ref.obj };
      if (k === 'vertex') { const oc = ctx.R.getOC(); const p = oc.BRep_Tool.Pnt(s.wrapped); item.point = [p.X(), p.Y(), p.Z()]; }
      out.push(item);
    }
  }
  return out;
}

/** A point of a reference: a vertex, an edge's start (or its centre for a circle), a face's centre, an object's origin. */
function pointOf(ref) {
  if (ref.point) return ref.point;
  if (ref.kind === 'edge') return vec(ref.shape.startPoint);
  if (ref.kind === 'face') return vec(ref.shape.center);
  if (ref.result?.frame) return ref.result.frame.origin;
  if (ref.result?.points?.length === 1) return ref.result.points[0];
  if (ref.shape) { const [lo, hi] = ref.shape.boundingBox.bounds; return vscale(vadd(lo, hi), 0.5); }
  return fail('noSupport');
}

/** A direction of a reference: an edge's direction (at its start), a face's normal, an object's normal. */
function dirOf(ref) {
  if (ref.kind === 'edge') return vnorm(vec(ref.shape.tangentAt(0)));
  if (ref.kind === 'face') return vnorm(vec(ref.shape.normalAt()));
  if (ref.result?.axis) return vnorm(ref.result.axis.dir);
  if (ref.result?.frame) return vnorm(ref.result.frame.normal);
  return null;
}

/** A circle edge's centre, axis and start point (from three of its points). */
function circleOf(edge) {
  const p = [0, 0.25, 0.5].map((t) => vec(edge.pointAt(t)));
  const ab = vsub(p[1], p[0]); const ac = vsub(p[2], p[0]);
  const n = vcross(ab, ac); const d = 2 * vdot(n, n);
  if (d < 1e-18) fail('badReference', 'not a circle');
  const centre = vadd(p[0], vscale(vadd(vscale(vcross(n, ab), vdot(ac, ac)), vscale(vcross(ac, n), vdot(ab, ab))), 1 / d));
  return { centre, axis: vnorm(n), start: p[0] };
}

/** Frenet frame of an edge at curve fraction t (or at the point nearest `at`): { origin, T, N, B }. */
function frenet(edge, at = null) {
  let t = 0;
  if (at) {
    let best = Infinity;
    for (let i = 0; i <= 64; i++) { const q = vec(edge.pointAt(i / 64)); const d = vlen(vsub(q, at)); if (d < best) { best = d; t = i / 64; } }
  }
  const o = vec(edge.pointAt(t));
  const T = vnorm(vec(edge.tangentAt(t)));
  const h = 1e-3; const t1 = Math.min(1, t + h); const t0 = Math.max(0, t1 - 2 * h);
  const dT = vsub(vnorm(vec(edge.tangentAt(t1))), vnorm(vec(edge.tangentAt(t0))));
  let N = vsub(dT, vscale(T, vdot(dT, T)));
  N = vlen(N) < 1e-9 ? anyPerp(T) : vnorm(N);
  return { origin: o, T, N, B: vcross(T, N) };
}

/** The principal frame of inertia of a shape (centre of mass, principal axes by the Jacobi method). */
export function inertialFrame(R, shape) {
  const oc = R.getOC();
  const g = new oc.GProp_GProps();
  const solid = shape.solids?.length || kindOf(shape) === 'solid';
  if (solid) oc.BRepGProp.VolumeProperties(shape.wrapped, g, false, false, false);
  else oc.BRepGProp.SurfaceProperties(shape.wrapped, g, false, false);
  const c = g.CentreOfMass(); const o = [c.X(), c.Y(), c.Z()];
  const I = (d) => { const ax = new oc.gp_Ax1(new oc.gp_Pnt(...o), new oc.gp_Dir(...vnorm(d))); const v = g.MomentOfInertia(ax); ax.delete(); return v; };
  const xx = I([1, 0, 0]); const yy = I([0, 1, 0]); const zz = I([0, 0, 1]);
  // n·I·n about the diagonals gives the products.
  const xy = I([1, 1, 0]) - (xx + yy) / 2; const xz = I([1, 0, 1]) - (xx + zz) / 2; const yz = I([0, 1, 1]) - (yy + zz) / 2;
  g.delete();
  const { vectors } = jacobi([[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]]);
  const x = vectors[0]; const z = vnorm(vcross(x, vectors[1]));
  return { origin: o, xDir: x, normal: z };
}

/** Eigen vectors of a symmetric 3×3 matrix, sorted by eigen value (smallest first). */
function jacobi(A) {
  const a = A.map((r) => r.slice()); const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += a[p][q] * a[p][q];
    if (off < 1e-24) break;
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p][q]) < 1e-30) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1); const s = t * c;
        for (let k = 0; k < 3; k++) { const akp = a[k][p]; const akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
        for (let k = 0; k < 3; k++) { const apk = a[p][k]; const aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < 3; k++) { const vkp = V[k][p]; const vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return { values: order.map((i) => a[i][i]), vectors: order.map((i) => [V[0][i], V[1][i], V[2][i]]) };
}

/** The frame { origin, xDir, normal } a mode gives from the references (before the offset). */
export function attachFrame(ctx, mode, refList) {
  const refs = resolveRefs(ctx, refList);
  const need = (n) => { if (refs.length < n) fail('noSupport', `${mode}: ${n} references`); };
  const first = (k) => refs.find((r) => r.kind === k);
  switch (mode) {
    case 'Translate': need(1); return { origin: pointOf(refs[0]), xDir: [1, 0, 0], normal: [0, 0, 1] };
    case 'ObjectXY': case 'ObjectXZ': case 'ObjectYZ': {
      need(1);
      const ref = refs[0];
      const target = ctx.doc.get(ref.obj);
      const pl = normalizePlacement(target?.props?.Placement ?? ref.result?.placement);
      const base = { origin: pl.base, ...frameFromPlacement(pl) };
      if (mode === 'ObjectXY') return base;
      if (mode === 'ObjectXZ') return { origin: base.origin, xDir: base.xDir, normal: vscale(base.yDir, -1) };
      return { origin: base.origin, xDir: base.yDir, normal: base.xDir };
    }
    case 'FlatFace': {
      const f = first('face');
      if (!f) { const o = refs[0]; if (o?.result?.frame) return { ...o.result.frame }; fail('noSupport', 'a face'); }
      const n = vnorm(vec(f.shape.normalAt())); const c = vec(f.shape.center);
      return { origin: c, xDir: anyPerp(n), normal: n };
    }
    case 'TangentPlane': {
      const f = first('face'); const v = first('vertex');
      if (!f || !v) fail('noSupport', 'a face and a vertex');
      const n = vnorm(vec(f.shape.normalAt(v.point)));
      return { origin: v.point, xDir: anyPerp(n), normal: n };
    }
    case 'NormalToEdge': case 'FrenetNB': case 'FrenetTN': case 'FrenetTB': {
      const e = first('edge');
      if (!e) fail('noSupport', 'an edge');
      const v = first('vertex');
      const fr = frenet(e.shape, v?.point ?? null);
      if (mode === 'NormalToEdge' || mode === 'FrenetNB') return { origin: fr.origin, xDir: fr.N, normal: fr.T };
      if (mode === 'FrenetTN') return { origin: fr.origin, xDir: fr.T, normal: fr.B };
      return { origin: fr.origin, xDir: fr.T, normal: vscale(fr.N, -1) };
    }
    case 'Concentric': {
      const e = first('edge');
      if (!e) fail('noSupport', 'a circle');
      const c = circleOf(e.shape);
      return { origin: c.centre, xDir: vsub(c.start, c.centre), normal: c.axis };
    }
    case 'SectionOfRevolution': {
      const e = first('edge');
      if (!e) fail('noSupport', 'a circle');
      const c = circleOf(e.shape);
      const radial = vnorm(vsub(c.start, c.centre));
      return { origin: c.centre, xDir: radial, normal: vnorm(vcross(c.axis, radial)) };
    }
    case 'ThreePointsPlane': case 'ThreePointsNormal': {
      need(3);
      const [a, b, c] = refs.slice(0, 3).map(pointOf);
      const n = vcross(vsub(b, a), vsub(c, a));
      if (vlen(n) < 1e-12) fail('badReference', 'points in a line');
      if (mode === 'ThreePointsPlane') return { origin: a, xDir: vsub(b, a), normal: vnorm(n) };
      return { origin: a, xDir: vsub(b, a), normal: vnorm(vcross(vsub(b, a), n)) };
    }
    case 'InertialCS': {
      need(1);
      const s = refs[0].shape ?? refs[0].result?.shape;
      if (!s) fail('noShape');
      return inertialFrame(ctx.R, s);
    }
    case 'OZX': case 'OZY': case 'OXY': case 'OXZ': case 'OYZ': case 'OYX': {
      need(2);
      const o = pointOf(refs[0]);
      const toward = (r) => dirOf(r) && r.kind !== 'vertex' ? dirOf(r) : vnorm(vsub(pointOf(r), o));
      const a1 = toward(refs[1]);
      const a2raw = refs[2] ? toward(refs[2]) : anyPerp(a1);
      const a2 = vnorm(vsub(a2raw, vscale(a1, vdot(a2raw, a1))));
      const third = vcross(a1, a2);
      const axes = {};
      axes[mode[1]] = a1; axes[mode[2]] = a2;
      // The missing axis completes a right-handed frame.
      const missing = ['X', 'Y', 'Z'].find((k) => !axes[k]);
      const sign = ['XY', 'YZ', 'ZX'].includes(mode.slice(1)) ? 1 : -1;
      axes[missing] = vscale(third, sign);
      return { origin: o, xDir: axes.X, normal: axes.Z };
    }
    default: fail('badValue', `attachment mode ${mode}`);
  }
  return null;
}

/** The axes of a placement as a frame. */
function frameFromPlacement(pl) {
  const { axis, angle } = pl;
  const rot = (v) => rotate(v, axis, angle);
  return { xDir: rot([1, 0, 0]), yDir: rot([0, 1, 0]), normal: rot([0, 0, 1]) };
}

/** Rodrigues' rotation of v about unit axis by angle degrees. */
function rotate(v, axis, angle) {
  const k = vnorm(axis); const a = (angle * Math.PI) / 180; const c = Math.cos(a); const s = Math.sin(a);
  return vadd(vadd(vscale(v, c), vscale(vcross(k, v), s)), vscale(k, vdot(k, v) * (1 - c)));
}

/** The attached placement: the mode's frame composed with the offset (Deactivated: the object's own placement). */
export function attachedPlacementOf(ctx, mode, refs, offset, own = null) {
  if (!mode || mode === 'Deactivated') return normalizePlacement(own ?? offset);
  return compose(placementFromFrame(attachFrame(ctx, mode, refs)), normalizePlacement(offset));
}

/** A linkSub ({ obj, subs: [a, b] }) as a reference list ([{ obj, subs: [a] }, { obj, subs: [b] }]). */
export const refsFromLinkSub = (l) => (!l?.obj ? [] : l.subs?.length ? l.subs.map((s) => ({ obj: l.obj, subs: [s] })) : [{ obj: l.obj, subs: [] }]);
