// The rest of the reverse engineering workbench: a B-spline curve approximating a run of points and a polygon
// approximating them (corners kept, straight runs merged within a tolerance). Points come in order along their
// main direction. Loaded after reverse.js (through parity-more.js).
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { createCommand } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { cloudOf } from './points.js';
import { resultMesh } from './mesh-kit.js';
import { eig3 } from './reverse-fit.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

/** The points of a result: a cloud's points, a mesh's vertices or a shape's vertices (nested [[x, y, z]]). */
function pointsOf(r) {
  let F = cloudOf(r)?.points;
  if (!F?.length) F = resultMesh(r)?.vertices;
  const out = [];
  for (let i = 0; i + 2 < (F?.length ?? 0); i += 3) out.push([F[i], F[i + 1], F[i + 2]]);
  return out;
}

/** Points in order: along a curve chained from one end by nearest neighbours (first along the main direction). */
export function orderPoints(pts) {
  if (pts.length < 3) return pts.slice();
  const c = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) { const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[i][j] += d[i] * d[j]; }
  // The main direction: the eigenvector of the largest eigenvalue (they come smallest first).
  const axis = eig3(A).vectors[2];
  const proj = (p) => (p[0] - c[0]) * axis[0] + (p[1] - c[1]) * axis[1] + (p[2] - c[2]) * axis[2];
  const rest = pts.slice(); let start = 0;
  rest.forEach((p, i) => { if (proj(p) < proj(rest[start])) start = i; });
  const out = [rest.splice(start, 1)[0]];
  while (rest.length) {
    const t = out.at(-1); let bi = 0; let bd = Infinity;
    rest.forEach((p, i) => { const d = Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]); if (d < bd) { bd = d; bi = i; } });
    out.push(rest.splice(bi, 1)[0]);
  }
  return out;
}

/** Douglas–Peucker simplification of an ordered run of points within `tol`. */
export function simplifyPolyline(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Array(pts.length).fill(false); keep[0] = keep[pts.length - 1] = true;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const A = pts[a]; const B = pts[b]; const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]]; const L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-30;
    let bi = -1; let bd = tol;
    for (let i = a + 1; i < b; i++) {
      const ap = [pts[i][0] - A[0], pts[i][1] - A[1], pts[i][2] - A[2]];
      const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / L2));
      const d = Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
      if (d > bd) { bd = d; bi = i; }
    }
    if (bi >= 0) { keep[bi] = true; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

defineType('rev.bsplineCurve', {
  wb: 'reverse', icon: 'revBSplineCurve', ko: 'B-스플라인 곡선 맞춤', en: 'Fitted B-spline curve', base: 'FitCurve', placement: false,
  props: [
    P('Source', 'link', null, L('원본 (점 구름·메시)', 'Source (points, mesh)', 'Curve')),
    P('Tolerance', 'length', 0.5, L('허용 오차', 'Tolerance', 'Curve', { min: 1e-4 })),
    P('MaxDegree', 'int', 3, L('최대 차수', 'Maximum degree', 'Curve', { min: 1, max: 8 })),
    P('Closed', 'bool', false, L('닫힌 곡선', 'Closed curve', 'Curve')),
  ],
  build: (o, ctx) => {
    let pts = orderPoints(pointsOf(ctx.result(o.props.Source)));
    if (pts.length < 2) throw codeError('noPoints', o.props.Source);
    if (pts.length > 400) pts = pts.filter((_, i) => i % Math.ceil(pts.length / 400) === 0);
    if (o.props.Closed) pts.push(pts[0]);
    const R = ctx.R;
    const edge = R.makeBSplineApproximation(pts, { tolerance: o.props.Tolerance, smoothing: null, degMax: o.props.MaxDegree });
    const shape = R.assembleWire([edge]);
    return { shape, info: { points: pts.length, length: edge.length } };
  },
});

defineType('rev.fitPolygon', {
  wb: 'reverse', icon: 'revFitPolygon', ko: '다각형 맞춤', en: 'Fitted polygon', base: 'FitPolygon', placement: false,
  props: [
    P('Source', 'link', null, L('원본 (점 구름·메시)', 'Source (points, mesh)', 'Polygon')),
    P('Tolerance', 'length', 1, L('허용 오차', 'Tolerance', 'Polygon', { min: 1e-4 })),
    P('Closed', 'bool', false, L('닫힌 다각형', 'Closed polygon', 'Polygon')),
  ],
  build: (o, ctx) => {
    const ordered = orderPoints(pointsOf(ctx.result(o.props.Source)));
    if (ordered.length < 2) throw codeError('noPoints', o.props.Source);
    const corners = simplifyPolyline(o.props.Closed ? [...ordered, ordered[0]] : ordered, o.props.Tolerance);
    const R = ctx.R;
    const shape = R.assembleWire(corners.slice(1).map((q, i) => R.makeLine(corners[i], q)));
    return { shape, corners, info: { points: ordered.length, corners: corners.length } };
  },
});

const hasPoints = (app) => app.selectedObjects().find((n) => { const r = app.result?.(n); return r && !r.error && (r.pointsFlat || r.mesh?.triangles?.length || r.shape); }) ?? null;
createCommand('rev.bsplineCurve', 'rev.bsplineCurve', {
  icon: 'revBSplineCurve', ko: 'B-스플라인 곡선 맞추기', en: 'Fit B-spline curve', tipKo: '한 줄로 늘어선 점(스캔한 모서리 등)을 근사하는 B-스플라인 곡선을 만듭니다.', tipEn: 'Approximates a run of points (a scanned edge, say) with a B-spline curve.',
  needs: (app) => Boolean(hasPoints(app)), from: (app) => ({ Source: hasPoints(app) }), task: false,
});
createCommand('rev.fitPolygon', 'rev.fitPolygon', {
  icon: 'revFitPolygon', ko: '다각형 맞추기', en: 'Fit polygon', tipKo: '한 줄로 늘어선 점을 허용 오차 안에서 가장 적은 꼭짓점의 꺾은선으로 근사합니다.', tipEn: 'Approximates a run of points by a polyline with as few corners as the tolerance allows.',
  needs: (app) => Boolean(hasPoints(app)), from: (app) => ({ Source: hasPoints(app) }), task: false,
});

extendWorkbench('reverse', {
  toolbars: [{ id: 'rev.curves', ko: '곡선 맞추기', en: 'Curve fitting', items: [{ flyout: ['rev.bsplineCurve', 'rev.fitPolygon'], icon: 'revBSplineCurve', ko: '곡선 맞추기', en: 'Curve fitting' }] }],
  menu: ['rev.bsplineCurve', 'rev.fitPolygon'],
});
