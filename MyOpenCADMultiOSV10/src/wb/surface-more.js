// The rest of the surface workbench: a surface filled from two to four boundary curves (Coons, stretched or
// curved blending) and a curve drawn on a mesh (picked points pulled onto it and joined by a smooth curve).
// Loaded after surface.js (through parity-more.js).
import { defineType, P } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { defineCommand } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { resultMesh } from './mesh-kit.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const pt = (p) => [p.x, p.y, p.z];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export const GEOMFILL_STYLES = ['Stretch', 'Coons', 'Curved'];

/**
 * Boundary curves chained into a loop: [{ at(t) → [x, y, z] }, …] in traversal order (each one run from the end
 * of the previous). edges: kernel edges (2 to 4).
 */
export function chainBoundary(edges) {
  const items = edges.map((e) => ({ e, a: pt(e.startPoint), b: pt(e.endPoint) }));
  const out = [{ ...items.shift(), rev: false }];
  while (items.length) {
    const tail = out.at(-1).rev ? out.at(-1).a : out.at(-1).b;
    let best = 0; let rev = false; let bd = Infinity;
    items.forEach((it, i) => { const da = d3(it.a, tail); const db = d3(it.b, tail); if (da < bd) { bd = da; best = i; rev = false; } if (db < bd) { bd = db; best = i; rev = true; } });
    out.push({ ...items.splice(best, 1)[0], rev });
  }
  return out.map(({ e, rev }) => ({ at: (t) => pt(e.pointAt(rev ? 1 - t : t)) }));
}

/**
 * A boundary-filled patch point at (u, v) ∈ [0, 1]². Four curves c0 (v = 0), c1 (u = 1), c2 (v = 1, run backwards),
 * c3 (u = 0, run backwards); three: the fourth is the point where c2 ends; two: c1 and c3 are straight lines.
 * Coons blends all four linearly; Curved blends with cubic weights (flatter towards the middle); Stretch rules
 * straight lines between c0 and c2.
 */
export function patchPoint(curves, u, v, style = 'Coons') {
  const n = curves.length;
  let C0; let C1; let C2; let C3;
  if (n === 2) {
    C0 = (t) => curves[0].at(t); C2 = (t) => curves[1].at(1 - t);
    C1 = (t) => lerp(curves[0].at(1), curves[1].at(0), t); C3 = (t) => lerp(curves[0].at(0), curves[1].at(1), t);
  } else if (n === 3) {
    const apex = curves[2].at(1);
    C0 = (t) => curves[0].at(t); C1 = (t) => curves[1].at(t); C2 = () => apex; C3 = (t) => curves[2].at(1 - t);
  } else {
    C0 = (t) => curves[0].at(t); C1 = (t) => curves[1].at(t); C2 = (t) => curves[2].at(1 - t); C3 = (t) => curves[3].at(1 - t);
  }
  const f = style === 'Curved' ? (t) => t * t * (3 - 2 * t) : (t) => t;
  const fu = f(u); const fv = f(v);
  const P00 = C0(0); const P10 = C0(1); const P01 = C2(0); const P11 = C2(1);
  const ruledV = lerp(C0(u), C2(u), fv); const ruledU = lerp(C3(v), C1(v), fu);
  // Stretch: straight lines between the first and the third curve (the side curves only bound it).
  if (style === 'Stretch') return ruledV;
  const bil = lerp(lerp(P00, P10, fu), lerp(P01, P11, fu), fv);
  return [0, 1, 2].map((k) => ruledV[k] + ruledU[k] - bil[k]);
}

/** A B-spline face through a K × K grid of patch points. */
export function patchFace(R, curves, style = 'Coons', K = 21) {
  const oc = R.getOC();
  const arr = new oc.NCollection_Array2_gp_Pnt(1, K, 1, K);
  for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) { const p = patchPoint(curves, i / (K - 1), j / (K - 1), style); arr.SetValue(i + 1, j + 1, new oc.gp_Pnt(p[0], p[1], p[2])); }
  const fit = new oc.GeomAPI_PointsToBSplineSurface();
  fit.Init(arr, 3, 8, oc.GeomAbs_Shape.GeomAbs_C2, 1e-6);
  if (!fit.IsDone()) { fit.delete(); throw codeError('kernel', 'fill'); }
  const mk = new oc.BRepBuilderAPI_MakeFace(fit.Surface(), 1e-7);
  const face = R.cast(mk.Face()); mk.delete(); fit.delete();
  return face;
}

defineType('srf.geomFill', {
  wb: 'surface', icon: 'srfGeomFill', ko: '경계 곡선 채우기', en: 'Fill boundary curves', base: 'GeomFillSurface', placement: false,
  props: [
    P('BoundaryList', 'linkSubList', [], L('경계 곡선 (2~4개)', 'Boundary curves (2 to 4)', 'Boundary')),
    P('FillType', 'enum', 'Coons', L('채우기 방식', 'Fill type', 'Boundary', { options: GEOMFILL_STYLES })),
  ],
  hides: (o) => (o.props.BoundaryList ?? []).map((l) => l.obj),
  build: (o, ctx) => {
    const edges = [];
    for (const link of o.props.BoundaryList ?? []) {
      const shape = ctx.shape(link.obj);
      const subs = (link.subs ?? []).filter((s) => /^Edge\d+$/.test(s));
      if (subs.length) edges.push(...subs.map((s) => subElement(shape, s)).filter(Boolean)); else edges.push(...shape.edges);
    }
    if (edges.length < 2 || edges.length > 4) throw codeError('badValue', '2 to 4 boundary curves');
    const curves = chainBoundary(edges);
    const shape = patchFace(ctx.R, curves, o.props.FillType);
    return { shape, info: { curves: edges.length, area: ctx.R.measureArea(shape) } };
  },
});

// ───────────────────────── curve on a mesh

/** The point of a triangle mesh nearest p ({ vertices, triangles } flat arrays). */
export function nearestOnMesh(mesh, p) {
  const V = mesh.vertices; const F = mesh.triangles; let best = null; let bd = Infinity;
  const at = (i) => [V[3 * i], V[3 * i + 1], V[3 * i + 2]];
  for (let t = 0; t < F.length; t += 3) {
    const q = closestOnTriangle(p, at(F[t]), at(F[t + 1]), at(F[t + 2]));
    const d = d3(p, q);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}
function closestOnTriangle(p, a, b, c) {
  const sub = (x, y) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]]; const dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const add = (x, y, k) => [x[0] + y[0] * k, x[1] + y[1] * k, x[2] + y[2] * k];
  const ab = sub(b, a); const ac = sub(c, a); const ap = sub(p, a);
  const d1 = dot(ab, ap); const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b); const d3_ = dot(ab, bp); const d4 = dot(ac, bp);
  if (d3_ >= 0 && d4 <= d3_) return b;
  const vc = d1 * d4 - d3_ * d2;
  if (vc <= 0 && d1 >= 0 && d3_ <= 0) return add(a, ab, d1 / (d1 - d3_));
  const cp = sub(p, c); const d5 = dot(ab, cp); const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, ac, d2 / (d2 - d6));
  const va = d3_ * d6 - d5 * d4;
  if (va <= 0 && d4 - d3_ >= 0 && d5 - d6 >= 0) return add(b, sub(c, b), (d4 - d3_) / ((d4 - d3_) + (d5 - d6)));
  const den = 1 / (va + vb + vc); const v = vb * den; const w = vc * den;
  return add(add(a, ab, v), ac, w);
}

defineType('srf.curveOnMesh', {
  wb: 'surface', icon: 'srfCurveOnMesh', ko: '메시 위 곡선', en: 'Curve on mesh', base: 'CurveOnMesh', placement: false,
  props: [
    P('Mesh', 'link', null, L('메시', 'Mesh', 'Curve')),
    P('Points', 'vectorList', [], L('찍은 점', 'Picked points', 'Curve')),
    P('Kind', 'enum', 'Spline', L('곡선 종류', 'Curve kind', 'Curve', { options: ['Spline', 'Polyline'] })),
    P('Closed', 'bool', false, L('닫힌 곡선', 'Closed curve', 'Curve')),
  ],
  build: (o, ctx) => {
    const mesh = resultMesh(ctx.result(o.props.Mesh));
    if (!mesh?.triangles?.length) throw codeError('noMesh', o.props.Mesh);
    const pts = (o.props.Points ?? []).map((p) => nearestOnMesh(mesh, p));
    if (pts.length < 2) throw codeError('badValue', 'two points');
    if (o.props.Closed) pts.push(pts[0]);
    const R = ctx.R;
    const shape = o.props.Kind === 'Polyline' || pts.length < 3
      ? R.assembleWire(pts.slice(1).map((q, i) => R.makeLine(pts[i], q)))
      : R.assembleWire([R.makeBSplineApproximation(pts, { tolerance: 1e-3, smoothing: null, degMax: 3 })]);
    const gap = Math.max(...(o.props.Points ?? []).map((p, i) => d3(p, pts[i])));
    return { shape, info: { points: pts.length, length: shape.edges.reduce((s, e) => s + e.length, 0), maxPull: gap } };
  },
});

// ───────────────────────── commands

const edgePicks = (app) => {
  const out = [];
  for (const s of app.selection?.() ?? []) {
    if (/^Edge\d+$/.test(s.sub ?? '')) { const l = out.find((x) => x.obj === s.obj); if (l) l.subs.push(s.sub); else out.push({ obj: s.obj, subs: [s.sub] }); }
    else if (!s.sub && app.hasShape(s.obj) && !out.some((x) => x.obj === s.obj)) out.push({ obj: s.obj, subs: [] });
  }
  return out;
};
const edgeCount = (app) => edgePicks(app).reduce((n, l) => n + Math.max(1, l.subs.length), 0);
defineCommand('srf.geomFill', {
  icon: 'srfGeomFill', ko: '경계 곡선 채우기', en: 'Fill boundary curves', tipKo: '고른 경계 곡선 2~4개(모서리·곡선)로 둘러싸인 곡면을 쿤스·늘림·곡면 방식으로 만듭니다.', tipEn: 'Makes a surface bounded by 2 to 4 picked curves (edges), blended by the Coons, stretch or curved style.',
  enabled: (app) => app.hasDoc() && edgeCount(app) >= 2 && edgeCount(app) <= 4,
  run: (app) => app.create('srf.geomFill', { props: { BoundaryList: edgePicks(app) }, task: true }),
});
const meshPick = (app) => (app.selection?.() ?? []).find((s) => { const r = app.result?.(s.obj); return r?.mesh?.triangles?.length || app.hasShape(s.obj); })?.obj ?? null;
defineCommand('srf.curveOnMesh', {
  icon: 'srfCurveOnMesh', ko: '메시 위 곡선', en: 'Curve on mesh', tipKo: '메시 위에서 찍은 점들(Ctrl+클릭)을 메시에 붙여 매끄러운 곡선(또는 꺾은선)으로 잇습니다.', tipEn: 'Joins the points picked on a mesh (Ctrl+click) by a smooth curve (or a polyline) lying on it.',
  enabled: (app) => app.hasDoc() && Boolean(meshPick(app)),
  run: (app) => {
    const mesh = meshPick(app);
    const pts = (app.selection?.() ?? []).filter((s) => s.obj === mesh && s.point).map((s) => (Array.isArray(s.point) ? s.point : [s.point.x, s.point.y, s.point.z]));
    if (pts.length < 2) { app.notify?.('info', T(app, '메시 위의 점을 두 개 이상 찍으세요(Ctrl+클릭).', 'Pick two or more points on the mesh (Ctrl+click).')); return null; }
    return app.create('srf.curveOnMesh', { props: { Mesh: mesh, Points: pts }, task: false });
  },
});

extendWorkbench('surface', {
  toolbars: [{ id: 'srf.more', ko: '곡면 더 보기', en: 'More surfaces', items: [{ flyout: ['srf.geomFill', 'srf.curveOnMesh'], icon: 'srfGeomFill', ko: '곡면 더 보기', en: 'More surfaces' }] }],
  menu: ['srf.geomFill', 'srf.curveOnMesh'],
});
