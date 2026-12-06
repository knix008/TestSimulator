// Assembly geometry on the kernel: the joint feature (plane, axis or point with a direction and a reference x
// direction) of a picked face, edge or vertex, pairwise interference volumes and mass properties.
import { subElement } from '../core/document.js';
import { perpendicular } from './assembly-solver.js';
import { subShapes } from '../cad/kernel.js';

const tuple = (v) => (Array.isArray(v) ? [...v] : v?.toTuple ? v.toTuple() : [v.x, v.y, v.z]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-15 ? scale(a, 1 / l) : null; };
const pnt = (p) => [p.X(), p.Y(), p.Z()];

/** A direction perpendicular to `dir` taken from a hint vector, else a steady choice. */
function xFrom(dir, hint) {
  if (hint) { const x = unit(sub(hint, scale(dir, dot(hint, dir)))); if (x) return x; }
  return perpendicular(dir);
}

/** The world feature of a sub-element ('Face3', 'Edge2', 'Vertex1') of a shape; the whole shape gives its centre. */
export function featureOf(R, shape, subName) {
  const oc = R.getOC();
  const vm = /^Vertex(\d+)$/.exec(subName ?? '');
  const el = vm ? subShapes(shape.wrapped, 'vertex')[Number(vm[1]) - 1] ?? null : subName ? subElement(shape, subName) : null;
  if (subName && !el) throw new Error(`no ${subName}`);
  const kind = /^Face/.test(subName ?? '') ? 'face' : /^Edge/.test(subName ?? '') ? 'edge' : /^Vertex/.test(subName ?? '') ? 'vertex' : 'shape';
  if (kind === 'vertex') {
    const p = pnt(oc.BRep_Tool.Pnt(oc.TopoDS.Vertex(el.wrapped ?? el)));
    return { kind: 'point', point: p, dir: [0, 0, 1], xdir: [1, 0, 0] };
  }
  if (kind === 'shape') {
    let c;
    try { const v = R.measureShapeVolumeProperties(shape); c = tuple(v.centerOfMass); v.delete?.(); } catch { const [lo, hi] = shape.boundingBox.bounds; c = [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2); }
    return { kind: 'point', point: c, dir: [0, 0, 1], xdir: [1, 0, 0] };
  }
  if (kind === 'face') {
    const type = el.geomType;
    const centre = tuple(el.center);
    if (type === 'PLANE') {
      const n = unit(tuple(el.normalAt(el.center)));
      // x: along the face's longest straight edge (a steady direction that turns with the part).
      let hint = null; let best = 0;
      for (const e of el.edges) { if (e.geomType !== 'LINE') continue; const d = sub(tuple(e.endPoint), tuple(e.startPoint)); const l = Math.hypot(...d); if (l > best + 1e-9) { best = l; hint = d; } }
      return { kind: 'plane', point: centre, dir: n, xdir: xFrom(n, hint) };
    }
    if (type === 'CYLINDRE' || type === 'CYLINDER' || type === 'CONE' || type === 'SPHERE' || type === 'TORUS') {
      const ad = new oc.BRepAdaptor_Surface(el.wrapped, true);
      try {
        if (type === 'SPHERE') { const s = ad.Sphere(); return { kind: 'point', point: pnt(s.Location()), dir: [0, 0, 1], xdir: [1, 0, 0], radius: s.Radius() }; }
        const g = type === 'CONE' ? ad.Cone() : type === 'TORUS' ? ad.Torus() : ad.Cylinder();
        const ax = g.Axis(); const o = pnt(ax.Location()); const d = unit(pnt(ax.Direction()));
        // The feature point: the face's centre brought onto the axis (the middle of the cylinder's length).
        const p = [0, 1, 2].map((i) => o[i] + d[i] * dot(sub(centre, o), d));
        let hint = null;
        try { hint = sub(tuple(el.pointOnSurface(0, 0.5)), p); } catch { hint = null; }
        const radius = type === 'CYLINDRE' || type === 'CYLINDER' ? g.Radius() : undefined;
        return { kind: 'axis', point: p, dir: d, xdir: xFrom(d, hint), radius };
      } finally { ad.delete(); }
    }
    let n;
    try { n = unit(tuple(el.normalAt(el.pointOnSurface(0.5, 0.5)))); } catch { n = [0, 0, 1]; }
    return { kind: 'plane', point: centre, dir: n ?? [0, 0, 1], xdir: xFrom(n ?? [0, 0, 1], null) };
  }
  // Edges
  const type = el.geomType;
  if (type === 'LINE') {
    const a = tuple(el.startPoint); const b = tuple(el.endPoint);
    const d = unit(sub(b, a)) ?? [0, 0, 1];
    return { kind: 'axis', point: scale([a[0] + b[0], a[1] + b[1], a[2] + b[2]], 0.5), dir: d, xdir: perpendicular(d) };
  }
  if (type === 'CIRCLE' || type === 'ELLIPSE') {
    const ad = new oc.BRepAdaptor_Curve(el.wrapped);
    try {
      const c = type === 'CIRCLE' ? ad.Circle() : ad.Ellipse();
      const ax = c.Axis(); const o = pnt(ax.Location()); const d = unit(pnt(ax.Direction()));
      const xd = c.XAxis ? unit(pnt(c.XAxis().Direction())) : null;
      return { kind: 'axis', point: o, dir: d, xdir: xFrom(d, xd ?? sub(tuple(el.startPoint), o)), radius: type === 'CIRCLE' ? c.Radius() : undefined };
    } finally { ad.delete(); }
  }
  const mid = tuple(el.pointAt(0.5));
  let t = [0, 0, 1];
  try { t = unit(tuple(el.tangentAt(0.5))) ?? t; } catch { /* kept */ }
  return { kind: 'point', point: mid, dir: t, xdir: perpendicular(t) };
}

/** The common volume of every pair of shapes: [{ a, b, volume, shape }] for the pairs that overlap. */
export function interferences(R, items, { minVolume = 1e-6 } = {}) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    for (let k = i + 1; k < items.length; k++) {
      const A = items[i]; const B = items[k];
      // Bounding boxes first: most pairs do not touch.
      try {
        const [al, ah] = A.shape.boundingBox.bounds; const [bl, bh] = B.shape.boundingBox.bounds;
        if (al.some((v, j) => v > bh[j] + 1e-7) || bl.some((v, j) => v > ah[j] + 1e-7)) continue;
      } catch { /* test them */ }
      let common;
      try { common = A.shape.clone().intersect(B.shape.clone()); } catch { continue; }
      let volume = 0;
      try { volume = Math.abs(R.measureVolume(common)); } catch { volume = 0; }
      if (volume > minVolume) out.push({ a: A.name, b: B.name, volume, shape: common });
    }
  }
  return out;
}

/** Volume, area, centre of mass and the inertia tensor about the centre of mass (per unit density). */
export function massProperties(R, shape) {
  const oc = R.getOC();
  const props = new oc.GProp_GProps();
  try {
    oc.BRepGProp.VolumeProperties(shape.wrapped, props, false, false, false);
    const volume = props.Mass();
    const c = props.CentreOfMass();
    const com = pnt(c);
    const mom = (d) => { const dir = new oc.gp_Dir(...d); const ax = new oc.gp_Ax1(c, dir); try { return props.MomentOfInertia(ax); } finally { ax.delete(); dir.delete(); } };
    const ixx = mom([1, 0, 0]); const iyy = mom([0, 1, 0]); const izz = mom([0, 0, 1]);
    // Products of inertia from moments about the diagonal axes: I(n) = nᵀ I n.
    const ixy = mom([1, 1, 0]) - (ixx + iyy) / 2; const ixz = mom([1, 0, 1]) - (ixx + izz) / 2; const iyz = mom([0, 1, 1]) - (iyy + izz) / 2;
    let area = 0;
    try { area = R.measureArea(shape); } catch { area = 0; }
    return { volume: Math.abs(volume), area, com, inertia: [[ixx, ixy, ixz], [ixy, iyy, iyz], [ixz, iyz, izz]] };
  } finally { props.delete(); }
}

/** Eigenvalues of a symmetric 3×3 matrix (the principal moments), ascending (Jacobi rotations). */
export function symmetricEigen3(M) {
  const a = M.map((r) => [...r]);
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-14 * (Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]) + 1e-300)) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1); const s = t * c;
      for (let k = 0; k < 3; k++) { const akp = a[k][p]; const akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 3; k++) { const apk = a[p][k]; const aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = V[k][p]; const vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
    }
  }
  const pairs = [0, 1, 2].map((i) => ({ value: a[i][i], vector: [V[0][i], V[1][i], V[2][i]] })).sort((x, y) => x.value - y.value);
  return { values: pairs.map((p) => p.value), vectors: pairs.map((p) => p.vector) };
}
