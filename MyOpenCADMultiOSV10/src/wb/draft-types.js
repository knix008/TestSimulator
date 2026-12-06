// Draft geometry: wires (lines and polylines), circles and arcs, ellipses, rectangles, regular polygons,
// B-splines, Bézier curves, points, shape strings (glyph outlines) and face binders. Each is built in its own
// local plane (XY of its Placement) and placed; closed ones give `faces()` so extrude / pad can use them.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { placeShape, applyPoint } from '../core/placement.js';
import { regularPolygon } from '../core/geom.js';
import { polylineEdges, edgesShape, cleanPoints, D2R, dist, vnorm, vcross, vsub, vdot } from './draft-geom.js';

export const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

const placed = (ctx, shape) => placeShape(shape, ctx.obj.props.Placement);

/** The result of a closed or open planar outline: the shape, and faces() for profile users when closed. */
function outline(ctx, edges, { closed, makeFace }) {
  const R = ctx.R;
  const wire = () => R.assembleWire(edges.map((e) => e.clone()));
  const shape = placed(ctx, edgesShape(R, edges, { closed, face: makeFace }));
  const out = { shape };
  if (closed) out.faces = () => placed(ctx, R.makeFace(wire()));
  return out;
}

const FACE_PROP = (def = true) => P('MakeFace', 'bool', def, L('면 만들기', 'Make face', 'Draft'));
const FILLET_PROPS = [
  P('ChamferSize', 'length', 0, L('모따기 크기', 'Chamfer size', 'Draft', { min: 0 })),
  P('FilletRadius', 'length', 0, L('모깎기 반지름', 'Fillet radius', 'Draft', { min: 0 })),
];

// ───────────────────────── wire (line, polyline)

defineType('draft.wire', {
  wb: 'draft', icon: 'draftWire', ko: '와이어', en: 'Wire', base: 'Wire',
  tipKo: '점을 잇는 직선 와이어(폴리라인)', tipEn: 'A wire of straight segments through points (polyline)',
  props: [
    P('Points', 'vectorList', [[0, 0, 0], [10, 0, 0], [10, 10, 0]], L('점', 'Points', 'Draft')),
    P('Closed', 'bool', false, L('닫힘', 'Closed', 'Draft')),
    FACE_PROP(true),
    ...FILLET_PROPS,
    P('Subdivisions', 'int', 0, L('분할 수', 'Subdivisions', 'Draft', { min: 0, max: 1000 })),
    P('Bulges', 'floatList', [], L('호 볼록도', 'Bulges', 'Draft', { tip: { ko: '점마다 다음 점까지의 호(tan(각/4)), 0 = 직선', en: 'Per point: the arc to the next point (tan(angle/4)), 0 = straight' } })),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const pts = cleanPoints(p.Points, p.Closed);
    if (pts.length < 2) throw codeError('badValue', 'two points needed');
    const closed = p.Closed && (pts.length > 2 || (p.Bulges ?? []).some((b) => Math.abs(b) > 1e-12));
    const edges = polylineEdges(ctx.R, pts, { closed, fillet: p.FilletRadius, chamfer: p.ChamferSize, bulges: p.Bulges, subdivisions: p.Subdivisions });
    const out = outline(ctx, edges, { closed, makeFace: p.MakeFace });
    try { out.length = ctx.R.measureLength(ctx.R.assembleWire(edges.map((e) => e.clone()))); } catch { out.length = 0; }
    return out;
  },
});

// ───────────────────────── circle and arc

defineType('draft.circle', {
  wb: 'draft', icon: 'draftCircle', ko: '원', en: 'Circle', base: 'Circle',
  props: [
    P('Radius', 'length', 5, L('반지름', 'Radius', 'Draft', { min: 1e-7 })),
    P('FirstAngle', 'angle', 0, L('시작 각', 'First angle', 'Draft')),
    P('LastAngle', 'angle', 0, L('끝 각', 'Last angle', 'Draft')),
    FACE_PROP(true),
  ],
  build: (o, ctx) => {
    const { Radius: r, FirstAngle: a0, LastAngle: a1, MakeFace } = o.props;
    const R = ctx.R;
    let span = a1 - a0;
    const full = Math.abs(span % 360) < 1e-9;
    if (full) {
      const edge = R.makeCircle(r, [0, 0, 0], [0, 0, 1]);
      const out = outline(ctx, [edge], { closed: true, makeFace: MakeFace });
      return out;
    }
    while (span <= 0) span += 360;
    while (span > 360) span -= 360;
    const at = (deg) => [r * Math.cos(deg * D2R), r * Math.sin(deg * D2R), 0];
    return { shape: placed(ctx, R.makeThreePointArc(at(a0), at(a0 + span / 2), at(a0 + span))) };
  },
});

// ───────────────────────── ellipse

defineType('draft.ellipse', {
  wb: 'draft', icon: 'draftEllipse', ko: '타원', en: 'Ellipse', base: 'Ellipse',
  props: [
    P('MajorRadius', 'length', 8, L('장반지름', 'Major radius', 'Draft', { min: 1e-7 })),
    P('MinorRadius', 'length', 4, L('단반지름', 'Minor radius', 'Draft', { min: 1e-7 })),
    FACE_PROP(true),
  ],
  build: (o, ctx) => {
    const { MajorRadius: A, MinorRadius: B } = o.props;
    // The major axis lies along local X; a minor radius larger than the major one turns it to Y.
    const edge = A >= B ? ctx.R.makeEllipse(A, B, [0, 0, 0], [0, 0, 1], [1, 0, 0]) : ctx.R.makeEllipse(B, A, [0, 0, 0], [0, 0, 1], [0, 1, 0]);
    return outline(ctx, [edge], { closed: true, makeFace: o.props.MakeFace });
  },
});

// ───────────────────────── rectangle

defineType('draft.rectangle', {
  wb: 'draft', icon: 'draftRectangle', ko: '직사각형', en: 'Rectangle', base: 'Rectangle',
  props: [
    P('Length', 'length', 20, L('길이', 'Length', 'Draft', { min: 1e-7 })),
    P('Height', 'length', 10, L('높이', 'Height', 'Draft', { min: 1e-7 })),
    ...FILLET_PROPS,
    P('Rows', 'int', 1, L('행 수', 'Rows', 'Grid', { min: 1, max: 1000 })),
    P('Columns', 'int', 1, L('열 수', 'Columns', 'Grid', { min: 1, max: 1000 })),
    FACE_PROP(true),
  ],
  build: (o, ctx) => {
    const p = o.props; const R = ctx.R;
    const L0 = p.Length; const H = p.Height;
    if (p.Rows > 1 || p.Columns > 1) {
      // A grid: one cell per row and column (fillets and chamfers apply to the outline only).
      const cells = [];
      const dx = L0 / p.Columns; const dy = H / p.Rows;
      for (let i = 0; i < p.Columns; i++) {
        for (let j = 0; j < p.Rows; j++) {
          const q = [[i * dx, j * dy, 0], [(i + 1) * dx, j * dy, 0], [(i + 1) * dx, (j + 1) * dy, 0], [i * dx, (j + 1) * dy, 0]];
          const edges = polylineEdges(R, q, { closed: true });
          cells.push(edgesShape(R, edges, { closed: true, face: p.MakeFace }));
        }
      }
      const corners = [[0, 0, 0], [L0, 0, 0], [L0, H, 0], [0, H, 0]];
      return { shape: placed(ctx, R.makeCompound(cells)), faces: () => placed(ctx, R.makeFace(R.assembleWire(polylineEdges(R, corners, { closed: true })))) };
    }
    const corners = [[0, 0, 0], [L0, 0, 0], [L0, H, 0], [0, H, 0]];
    const edges = polylineEdges(R, corners, { closed: true, fillet: p.FilletRadius, chamfer: p.ChamferSize });
    return outline(ctx, edges, { closed: true, makeFace: p.MakeFace });
  },
});

// ───────────────────────── regular polygon

defineType('draft.polygon', {
  wb: 'draft', icon: 'draftPolygon', ko: '정다각형', en: 'Polygon', base: 'Polygon',
  props: [
    P('FacesNumber', 'int', 6, L('변 수', 'Number of faces', 'Draft', { min: 3, max: 1000 })),
    P('Radius', 'length', 5, L('반지름', 'Radius', 'Draft', { min: 1e-7 })),
    P('DrawMode', 'enum', 'inscribed', L('그리기 방식', 'Draw mode', 'Draft', { options: ['inscribed', 'circumscribed'], tip: { ko: '내접: 반지름이 꼭짓점까지, 외접: 반지름이 변까지', en: 'Inscribed: the radius reaches the corners; circumscribed: it reaches the sides' } })),
    ...FILLET_PROPS,
    FACE_PROP(true),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const n = p.FacesNumber;
    const r = p.DrawMode === 'circumscribed' ? p.Radius / Math.cos(Math.PI / n) : p.Radius;
    const edges = polylineEdges(ctx.R, regularPolygon(r, n), { closed: true, fillet: p.FilletRadius, chamfer: p.ChamferSize });
    return outline(ctx, edges, { closed: true, makeFace: p.MakeFace });
  },
});

// ───────────────────────── B-spline and Bézier curve

/** A smooth curve through points (closed: back to the first point). */
export function splineThrough(R, points, closed) {
  const pts = cleanPoints(points, closed);
  if (pts.length < 2) throw codeError('badValue', 'two points needed');
  if (pts.length === 2) return R.makeLine(pts[0], pts[1]);
  const list = closed ? [...pts, pts[0]] : pts;
  return R.makeBSplineApproximation(list, { tolerance: 1e-6, degMax: Math.min(3, list.length - 1), degMin: 1, smoothing: null });
}

defineType('draft.bspline', {
  wb: 'draft', icon: 'draftBSpline', ko: 'B-스플라인', en: 'B-spline', base: 'BSpline',
  props: [
    P('Points', 'vectorList', [[0, 0, 0], [10, 10, 0], [20, 0, 0], [30, 10, 0]], L('점', 'Points', 'Draft')),
    P('Closed', 'bool', false, L('닫힘', 'Closed', 'Draft')),
    FACE_PROP(true),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const closed = p.Closed && cleanPoints(p.Points, true).length > 2;
    const edge = splineThrough(ctx.R, p.Points, closed);
    return outline(ctx, [edge], { closed, makeFace: p.MakeFace });
  },
});

/** Bézier pieces of a control polygon: degree d pieces sharing their end points. */
export function bezierPieces(points, degree, closed) {
  let pts = cleanPoints(points, false);
  if (closed && pts.length > 2 && dist(pts[0], pts[pts.length - 1]) > 1e-9) {
    // Closing piece: a straight Bézier of the degree back to the start.
    const a = pts[pts.length - 1]; const b = pts[0];
    for (let k = 1; k <= degree; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / degree, a[1] + ((b[1] - a[1]) * k) / degree, a[2] + ((b[2] - a[2]) * k) / degree]);
  }
  const d = Math.max(1, Math.min(degree, pts.length - 1));
  const pieces = [];
  let i = 0;
  while (i + 1 < pts.length) {
    const piece = pts.slice(i, i + d + 1);
    if (piece.length >= 2) pieces.push(piece);
    i += d;
  }
  return pieces;
}

defineType('draft.bezcurve', {
  wb: 'draft', icon: 'draftBezCurve', ko: '베지어 곡선', en: 'Bézier curve', base: 'BezCurve',
  props: [
    P('Points', 'vectorList', [[0, 0, 0], [5, 10, 0], [15, 10, 0], [20, 0, 0]], L('제어점', 'Points', 'Draft')),
    P('Degree', 'int', 3, L('차수', 'Degree', 'Draft', { min: 1, max: 25 })),
    P('Closed', 'bool', false, L('닫힘', 'Closed', 'Draft')),
    FACE_PROP(true),
  ],
  build: (o, ctx) => {
    const p = o.props; const R = ctx.R;
    const pieces = bezierPieces(p.Points, p.Degree, p.Closed);
    if (!pieces.length) throw codeError('badValue', 'two points needed');
    const edges = pieces.map((q) => (q.length === 2 ? R.makeLine(q[0], q[1]) : R.makeBezierCurve(q)));
    // Continuity at each joint: G1 when the neighbouring control legs are in line, else G0.
    const cont = [];
    for (let i = 1; i < pieces.length; i++) {
      const a = pieces[i - 1]; const b = pieces[i];
      const t1 = vnorm(vsub(a[a.length - 1], a[a.length - 2])); const t2 = vnorm(vsub(b[1], b[0]));
      cont.push(vdot(t1, t2) > 1 - 1e-9 ? 1 : 0);
    }
    const all = pieces.flat();
    const closed = dist(all[0], all[all.length - 1]) < 1e-9 && all.length > 2;
    return { ...outline(ctx, edges, { closed, makeFace: p.MakeFace }), continuity: cont };
  },
});

// ───────────────────────── point

defineType('draft.point', {
  wb: 'draft', icon: 'draftPoint', ko: '점', en: 'Point', base: 'Point',
  view: { PointSize: 5 },
  props: [P('X', 'length', 0, L('X', 'X', 'Draft')), P('Y', 'length', 0, L('Y', 'Y', 'Draft')), P('Z', 'length', 0, L('Z', 'Z', 'Draft'))],
  build: (o, ctx) => {
    const pt = applyPoint(o.props.Placement, [o.props.X, o.props.Y, o.props.Z]);
    return { shape: ctx.R.makeVertex(pt), points: [pt] };
  },
});

// ───────────────────────── shape string (text as glyph outlines)

export const JUSTIFICATIONS = ['Top-Left', 'Top-Center', 'Top-Right', 'Middle-Left', 'Middle-Center', 'Middle-Right', 'Bottom-Left', 'Bottom-Center', 'Bottom-Right'];

/** Glyph faces (a compound) of a text at the origin, size `size`, extra `tracking` between characters. */
export function glyphShape(R, text, size, tracking = 0) {
  const draw = (t, x) => R.drawText(t, { startX: x, startY: 0, fontSize: size, fontFamily: 'roboto' });
  if (!Math.abs(tracking)) return draw(text, 0).sketchOnPlane('XY').faces();
  // Character by character: each one after the previous one's right edge plus the tracking.
  const faces = [];
  let x = 0;
  for (const ch of String(text)) {
    if (!ch.trim()) { x += size * 0.3 + tracking; continue; }
    const f = draw(ch, x).sketchOnPlane('XY').faces();
    let right = x + size * 0.5;
    try { right = f.boundingBox.bounds[1][0]; } catch { /* estimate */ }
    faces.push(f);
    x = right + size * 0.08 + tracking;
  }
  if (!faces.length) throw codeError('badValue', 'empty text');
  return faces.length === 1 ? faces[0] : R.makeCompound(faces);
}

defineType('draft.shapeString', {
  wb: 'draft', icon: 'draftShapeString', ko: '모양 글자', en: 'Shape string', base: 'ShapeString',
  props: [
    P('String', 'string', 'Text', L('글', 'String', 'Draft')),
    P('Size', 'length', 10, L('크기', 'Size', 'Draft', { min: 1e-3 })),
    P('Tracking', 'length', 0, L('자간', 'Tracking', 'Draft')),
    P('Justification', 'enum', 'Bottom-Left', L('맞춤', 'Justification', 'Draft', { options: JUSTIFICATIONS })),
    FACE_PROP(true),
  ],
  build: (o, ctx) => {
    const p = o.props; const R = ctx.R;
    if (!String(p.String ?? '').trim()) throw codeError('badValue', 'empty text');
    let faces = glyphShape(R, p.String, p.Size, p.Tracking);
    const [lo, hi] = faces.boundingBox.bounds;
    const [v, h] = p.Justification.split('-');
    const dx = h === 'Left' ? -lo[0] : h === 'Right' ? -hi[0] : -(lo[0] + hi[0]) / 2;
    const dy = v === 'Bottom' ? 0 : v === 'Top' ? -hi[1] : -(lo[1] + hi[1]) / 2;
    if (Math.abs(dx) > 1e-12 || Math.abs(dy) > 1e-12) faces = faces.translate([dx, dy, 0]);
    const copy = faces.clone();
    const shape = p.MakeFace ? faces : R.makeCompound(faces.faces.flatMap((f) => f.wires));
    return { shape: placed(ctx, shape), faces: () => placed(ctx, copy.clone()) };
  },
});

// ───────────────────────── face binder

defineType('draft.facebinder', {
  wb: 'draft', icon: 'draftFacebinder', ko: '면 바인더', en: 'Facebinder', base: 'Facebinder', placement: false,
  props: [
    P('Faces', 'linkSubList', [], L('면', 'Faces', 'Draft')),
    P('Extrusion', 'length', 0, L('돌출 두께', 'Extrusion', 'Draft', { min: 0 })),
    P('Sew', 'bool', false, L('합치기', 'Sew', 'Draft')),
  ],
  build: (o, ctx) => {
    const R = ctx.R;
    const faces = [];
    for (const link of o.props.Faces ?? []) for (const f of ctx.subShapes(link)) if (f?.constructor?.name === 'Face') faces.push(f);
    if (!faces.length) throw codeError('noFace');
    const out = faces.map((f) => {
      if (!(o.props.Extrusion > 0)) return f;
      const n = f.normalAt(); const d = vnorm([n.x, n.y, n.z]);
      const oc = R.getOC();
      const v = new oc.gp_Vec(d[0] * o.props.Extrusion, d[1] * o.props.Extrusion, d[2] * o.props.Extrusion);
      const mk = new oc.BRepPrimAPI_MakePrism(f.wrapped, v, false, true);
      const s = R.cast(mk.Shape()); mk.delete(); v.delete();
      return s;
    });
    let shape = out.length === 1 ? out[0] : R.makeCompound(out);
    if (o.props.Sew && out.length > 1 && o.props.Extrusion > 0) { try { shape = out.reduce((a, b) => a.fuse(b)); } catch { /* keep the compound */ } }
    return { shape };
  },
});

void vcross;
