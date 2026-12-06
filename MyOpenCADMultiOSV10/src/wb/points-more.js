// More Points workbench: cutting a point cloud with a polygon (a closed wire seen along its plane: the points it
// covers go, or only they stay).
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { createCommand } from './registry.js';
import { pointsResult } from './points.js';
import { shapePolylines, chainPolylines, polylineLength, planeOfPoints } from './draft-geom.js';
import { insidePolygon, planeFrame } from './mesh-tools.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

/** Indices of points kept by a polygon cut: polygon (world, closed outline), keep 'outside' | 'inside'. */
export function polygonKeep(P3, polygon, keep = 'outside') {
  const pl = planeOfPoints(polygon); const f = planeFrame(pl.origin, pl.normal);
  const to2 = (x, y, z) => { const d = [x - f.origin[0], y - f.origin[1], z - f.origin[2]]; return [d[0] * f.x[0] + d[1] * f.x[1] + d[2] * f.x[2], d[0] * f.y[0] + d[1] * f.y[1] + d[2] * f.y[2]]; };
  const poly = polygon.map((p) => to2(p[0], p[1], p[2]));
  const out = [];
  for (let i = 0; i < P3.length / 3; i++) if (insidePolygon(to2(P3[3 * i], P3[3 * i + 1], P3[3 * i + 2]), poly) === (keep === 'inside')) out.push(i);
  return out;
}

defineType('points.polygonCut', {
  wb: 'points', icon: 'ptsPolygonCut', ko: '다각형으로 점 자르기', en: 'Polygon cut', base: 'PointsCut', placement: false, kind: 'points',
  tipKo: '닫힌 와이어가 덮는 점을 지웁니다(또는 그 점만 남깁니다).', tipEn: 'Removes the points a closed wire covers (or keeps only them).',
  props: [
    P('Source', 'link', null, L('원본 점 구름', 'Source cloud', 'Points')),
    P('Polygon', 'link', null, L('다각형 (닫힌 와이어)', 'Polygon (closed wire)', 'Cut')),
    P('Keep', 'enum', 'Outside', L('남길 쪽', 'Keep', 'Cut', { options: ['Outside', 'Inside'] })),
  ],
  children: (o) => [o.props.Source, o.props.Polygon].filter(Boolean),
  hides: (o) => [o.props.Source, o.props.Polygon].filter(Boolean),
  build: (o, ctx) => {
    const src = ctx.result(o.props.Source);
    if (!src.pointsFlat) throw codeError('points.notPoints');
    if (!o.props.Polygon) throw codeError('missingInput', 'Polygon');
    const r = ctx.result(o.props.Polygon);
    const lines = r.shape ? shapePolylines(r.shape) : (r.lines ?? []).map((l) => l.points);
    const outline = chainPolylines(lines.filter((l) => l?.length >= 2)).sort((a, b) => polylineLength(b) - polylineLength(a))[0];
    if (!outline || outline.length < 3) throw codeError('badValue', 'the polygon needs three points');
    const keep = polygonKeep(src.pointsFlat, outline, o.props.Keep === 'Inside' ? 'inside' : 'outside');
    const out = new Float32Array(keep.length * 3); const colors = src.pointColors ? new Uint8Array(keep.length * 3) : null;
    keep.forEach((i, k) => { out.set(src.pointsFlat.subarray(3 * i, 3 * i + 3), 3 * k); if (colors) for (let c = 0; c < 3; c++) colors[3 * k + c] = Math.round(src.pointColors[3 * i + c] * 255); });
    return pointsResult(out, colors, { removed: src.pointsFlat.length / 3 - keep.length });
  },
});

const resultOf = (app, n) => app.doc()?.results?.get(n) ?? null;
createCommand('points.polygonCut', 'points.polygonCut', {
  needs: (app) => { const s = app.selectedObjects(); return s.some((n) => resultOf(app, n)?.pointsFlat) && s.some((n) => !resultOf(app, n)?.pointsFlat && (resultOf(app, n)?.shape || resultOf(app, n)?.lines)); },
  from: (app) => { const s = app.selectedObjects(); return { Source: s.find((n) => resultOf(app, n)?.pointsFlat), Polygon: s.find((n) => !resultOf(app, n)?.pointsFlat) }; },
});
