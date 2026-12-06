// Draft modifiers that are objects: arrays (ortho, polar, circular), path and point arrays, clones, mirrors,
// 2D views of shapes (hidden-line projection, cut lines), layers (a group whose style its members show) and
// working-plane proxies.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { placeShape, normalizePlacement, placementFromFrame, inverse, frameOf } from '../core/placement.js';
import { fuseAll } from '../core/geom.js';
import { L } from './draft-types.js';
import { fuseShapes, edgesOf, sampleEdge, samplesFor, chainPolylines, polylineLength, alongPolyline, dist, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, D2R } from './draft-geom.js';

// ───────────────────────── array placements (pure: tests count them without the kernel)

/**
 * The copies of an array as transforms: [{ rotate: { angle, center, axis } | null, translate: [x, y, z] }]
 * (rotation first, then translation). The first copy is the original.
 */
export function arrayTransforms(p) {
  const out = [];
  if (p.ArrayType === 'polar') {
    const n = Math.max(1, p.NumberPolar | 0);
    const full = Math.abs(Math.abs(p.Angle) - 360) < 1e-9;
    const step = n > 1 ? (full ? p.Angle / n : p.Angle / (n - 1)) : 0;
    for (let i = 0; i < n; i++) out.push({ rotate: i ? { angle: step * i, center: p.Center, axis: p.Axis } : null, translate: vscale(p.IntervalAxis, i) });
    return out;
  }
  if (p.ArrayType === 'circular') {
    out.push({ rotate: null, translate: [0, 0, 0] });
    const axis = vnorm(p.Axis);
    // A direction across the axis: the rings grow along it.
    let x = vcross(axis, [0, 0, 1]); if (vlen(x) < 1e-9) x = [1, 0, 0]; else x = vnorm(vcross(x, axis));
    const sym = Math.max(1, p.Symmetry | 0);
    for (let k = 1; k <= Math.max(0, (p.NumberCircles | 0) - 1); k++) {
      const r = k * p.RadialDistance;
      let n = Math.max(1, Math.floor((2 * Math.PI * r) / Math.max(1e-9, p.TangentialDistance)));
      n = Math.max(sym, Math.floor(n / sym) * sym);
      for (let i = 0; i < n; i++) {
        const ang = (360 * i) / n;
        out.push({ rotate: { angle: ang, center: p.Center, axis }, translate: vscale(x, r), rotateAfter: true });
      }
    }
    return out;
  }
  const nx = Math.max(1, p.NumberX | 0); const ny = Math.max(1, p.NumberY | 0); const nz = Math.max(1, p.NumberZ | 0);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push({ rotate: null, translate: vadd(vadd(vscale(p.IntervalX, i), vscale(p.IntervalY, j)), vscale(p.IntervalZ, k)) });
  return out;
}

/** A copy of a shape moved by one array transform (the input is consumed). */
function applyTransform(shape, t) {
  let s = shape;
  if (t.rotateAfter) {
    // Circular rings: move out along the ring's radius, then turn about the axis.
    if (vlen(t.translate) > 1e-12) s = s.translate(t.translate);
    if (t.rotate && Math.abs(t.rotate.angle) > 1e-12) s = s.rotate(t.rotate.angle, t.rotate.center, t.rotate.axis);
    return s;
  }
  if (t.rotate && Math.abs(t.rotate.angle) > 1e-12) s = s.rotate(t.rotate.angle, t.rotate.center, t.rotate.axis);
  if (vlen(t.translate) > 1e-12) s = s.translate(t.translate);
  return s;
}

/** A link array: copies of one shape as light instances (never fused); the result lists the placements. */
export const LINK_PROP = () => P('Link', 'bool', false, L('링크 배열 (가벼운 사본)', 'Link array (light copies)', 'Array'));
const linkInfo = (o, list) => (o.props.Link ? { link: true, instances: list.length } : {});

export const combine = (R, list, fuse) => {
  if (!list.length) throw codeError('noShape');
  if (fuse && list.length > 1) {
    try { return fuseAll(list.map((s) => s.clone())); } catch { /* not solids: the general boolean */ }
    try { return fuseShapes(R, list); } catch { /* fall back to a compound */ }
  }
  return list.length === 1 ? list[0] : R.makeCompound(list);
};

/** The base shape of an input and whether it is a closed 2D profile (faces()). */
export function baseOf(ctx, name) {
  const r = ctx.result(name);
  if (!r.shape) throw codeError('noShape', name);
  return r;
}

defineType('draft.array', {
  wb: 'draft', icon: 'draftArray', ko: '배열', en: 'Array', base: 'Array', placement: false,
  props: [
    P('Base', 'link', null, L('원본', 'Base', 'Array')),
    P('ArrayType', 'enum', 'ortho', L('배열 종류', 'Array type', 'Array', { options: ['ortho', 'polar', 'circular'] })),
    P('Fuse', 'bool', false, L('합치기', 'Fuse', 'Array')),
    LINK_PROP(),
    P('NumberX', 'int', 2, L('X 개수', 'Number X', 'Orthogonal', { min: 1, max: 10000 })),
    P('NumberY', 'int', 1, L('Y 개수', 'Number Y', 'Orthogonal', { min: 1, max: 10000 })),
    P('NumberZ', 'int', 1, L('Z 개수', 'Number Z', 'Orthogonal', { min: 1, max: 10000 })),
    P('IntervalX', 'vector', [20, 0, 0], L('X 간격', 'Interval X', 'Orthogonal')),
    P('IntervalY', 'vector', [0, 20, 0], L('Y 간격', 'Interval Y', 'Orthogonal')),
    P('IntervalZ', 'vector', [0, 0, 20], L('Z 간격', 'Interval Z', 'Orthogonal')),
    P('NumberPolar', 'int', 6, L('개수', 'Number polar', 'Polar', { min: 1, max: 10000 })),
    P('Angle', 'angle', 360, L('각도', 'Angle', 'Polar', { min: -360, max: 360 })),
    P('Axis', 'vector', [0, 0, 1], L('축', 'Axis', 'Polar')),
    P('Center', 'vector', [0, 0, 0], L('중심', 'Center', 'Polar')),
    P('IntervalAxis', 'vector', [0, 0, 0], L('축 방향 간격', 'Interval axis', 'Polar')),
    P('RadialDistance', 'length', 20, L('반지름 간격', 'Radial distance', 'Circular', { min: 1e-6 })),
    P('TangentialDistance', 'length', 20, L('둘레 간격', 'Tangential distance', 'Circular', { min: 1e-6 })),
    P('NumberCircles', 'int', 3, L('원 개수', 'Number of circles', 'Circular', { min: 1, max: 1000 })),
    P('Symmetry', 'int', 1, L('대칭 수', 'Symmetry', 'Circular', { min: 1, max: 1000 })),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const r = baseOf(ctx, o.props.Base);
    const list = arrayTransforms(o.props);
    const copies = list.map((t) => applyTransform(r.shape.clone(), t));
    const out = { shape: combine(ctx.R, copies, o.props.Fuse && !o.props.Link), count: list.length, ...linkInfo(o, list) };
    if (typeof r.faces === 'function') out.faces = () => combine(ctx.R, list.map((t) => applyTransform(r.faces(), t)), false);
    return out;
  },
});

// ───────────────────────── path array

/** Polyline of a path object (its picked edges, or all of them), joined end to end. */
export function pathPolyline(ctx, link) {
  const edges = link.subs?.length ? ctx.subShapes(link).filter((s) => s?.constructor?.name === 'Edge') : edgesOf(ctx.shape(link.obj));
  if (!edges.length) throw codeError('noEdges');
  const chains = chainPolylines(edges.map((e) => sampleEdge(e, Math.max(samplesFor(e), 64))));
  return chains.sort((a, b) => polylineLength(b) - polylineLength(a))[0];
}

/** The rotation (angle, axis) turning +X to `t`. */
export function alignX(t) {
  const x = [1, 0, 0];
  const c = Math.max(-1, Math.min(1, vdot(x, t)));
  if (c > 1 - 1e-12) return null;
  if (c < -1 + 1e-12) return { angle: 180, axis: [0, 0, 1] };
  return { angle: Math.acos(c) / D2R, axis: vnorm(vcross(x, t)) };
}

const originOf = (doc, name) => normalizePlacement(doc.get(name)?.props?.Placement).base;

defineType('draft.pathArray', {
  wb: 'draft', icon: 'draftPathArray', ko: '경로 배열', en: 'Path array', base: 'PathArray', placement: false,
  props: [
    P('Base', 'link', null, L('원본', 'Base', 'Array')),
    P('PathObject', 'linkSub', null, L('경로', 'Path object', 'Array')),
    P('Count', 'int', 4, L('개수', 'Count', 'Array', { min: 1, max: 10000 })),
    P('Align', 'bool', false, L('경로 따라 돌리기', 'Align', 'Array')),
    P('ExtraTranslation', 'vector', [0, 0, 0], L('추가 이동', 'Extra translation', 'Array')),
    P('Fuse', 'bool', false, L('합치기', 'Fuse', 'Array')),
    LINK_PROP(),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    if (!p.PathObject?.obj) throw codeError('missingInput', 'PathObject');
    const r = baseOf(ctx, p.Base);
    const path = pathPolyline(ctx, p.PathObject);
    const total = polylineLength(path);
    const closed = dist(path[0], path[path.length - 1]) < 1e-6;
    const n = p.Count;
    const step = n > 1 ? total / (closed ? n : n - 1) : 0;
    const origin = originOf(ctx.doc, p.Base);
    const copies = []; const points = [];
    for (let i = 0; i < n; i++) {
      const { point, tangent } = alongPolyline(path, step * i);
      let s = r.shape.clone().translate(vscale(origin, -1));
      if (p.Align) { const a = alignX(tangent); if (a) s = s.rotate(a.angle, [0, 0, 0], a.axis); }
      s = s.translate(vadd(point, p.ExtraTranslation));
      copies.push(s); points.push(point);
    }
    return { shape: combine(ctx.R, copies, p.Fuse && !p.Link), count: n, points, ...linkInfo(o, copies) };
  },
});

// ───────────────────────── point array

function pointsOfResult(ctx, name) {
  const r = ctx.result(name);
  if (Array.isArray(r.points) && r.points.length) return r.points;
  if (!r.shape) return [];
  const s = r.shape;
  const out = [];
  const oc = ctx.R.getOC();
  const ex = new oc.TopExp_Explorer(s.wrapped, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  while (ex.More()) {
    const v = oc.BRep_Tool.Pnt(oc.TopoDS.Vertex(ex.Current()));
    const q = [v.X(), v.Y(), v.Z()];
    if (!out.some((o) => dist(o, q) < 1e-9)) out.push(q);
    ex.Next();
  }
  ex.delete();
  return out;
}

defineType('draft.pointArray', {
  wb: 'draft', icon: 'draftPointArray', ko: '점 배열', en: 'Point array', base: 'PointArray', placement: false,
  props: [
    P('Base', 'link', null, L('원본', 'Base', 'Array')),
    P('PointObject', 'link', null, L('점 객체', 'Point object', 'Array')),
    P('ExtraTranslation', 'vector', [0, 0, 0], L('추가 이동', 'Extra translation', 'Array')),
    P('Fuse', 'bool', false, L('합치기', 'Fuse', 'Array')),
    LINK_PROP(),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    const r = baseOf(ctx, p.Base);
    const pts = pointsOfResult(ctx, p.PointObject);
    if (!pts.length) throw codeError('badValue', 'no points');
    const origin = originOf(ctx.doc, p.Base);
    const copies = pts.map((q) => r.shape.clone().translate(vadd(vsub(q, origin), p.ExtraTranslation)));
    return { shape: combine(ctx.R, copies, p.Fuse && !p.Link), count: pts.length, ...linkInfo(o, copies) };
  },
});

// ───────────────────────── clone

defineType('draft.clone', {
  wb: 'draft', icon: 'draftClone', ko: '복제', en: 'Clone', base: 'Clone',
  props: [
    P('Objects', 'linkList', [], L('원본', 'Objects', 'Clone')),
    P('Scale', 'vector', [1, 1, 1], L('배율', 'Scale', 'Clone')),
    P('Fuse', 'bool', false, L('합치기', 'Fuse', 'Clone')),
  ],
  build: (o, ctx) => {
    const p = o.props;
    if (!p.Objects.length) throw codeError('missingInput');
    const shapes = ctx.shapes(p.Objects);
    let s = combine(ctx.R, shapes, p.Fuse);
    const [sx, sy, sz] = p.Scale;
    if ([sx, sy, sz].some((v) => !(Math.abs(v) > 1e-12))) throw codeError('badValue', 'scale 0');
    const uniform = Math.abs(sx - sy) < 1e-12 && Math.abs(sx - sz) < 1e-12;
    if (!uniform) ctx.warn('non-uniform scale: the X factor is used for every axis');
    const scale = (x) => (Math.abs(sx - 1) > 1e-12 ? x.scale(sx, [0, 0, 0]) : x);
    s = placeShape(scale(s), p.Placement);
    const out = { shape: s };
    const first = ctx.result(p.Objects[0]);
    if (p.Objects.length === 1 && typeof first.faces === 'function') out.faces = () => placeShape(scale(first.faces()), p.Placement);
    return out;
  },
});

// ───────────────────────── mirror

defineType('draft.mirror', {
  wb: 'draft', icon: 'draftMirror', ko: '대칭 복사', en: 'Mirror', base: 'Mirror', placement: false,
  props: [
    P('Source', 'link', null, L('원본', 'Source', 'Mirror')),
    P('Base', 'vector', [0, 0, 0], L('평면 기준점', 'Base', 'Mirror')),
    P('Normal', 'vector', [1, 0, 0], L('평면 법선', 'Normal', 'Mirror')),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const r = baseOf(ctx, o.props.Source);
    const m = (s) => s.mirror(vnorm(o.props.Normal), o.props.Base);
    const out = { shape: m(r.shape.clone()) };
    if (typeof r.faces === 'function') out.faces = () => m(r.faces());
    return out;
  },
});

// ───────────────────────── 2D view of a shape

/** The x direction of a projection plane of normal n (+X for a top view, else horizontal). */
export function projectionXDir(n) {
  const d = vnorm(n);
  if (Math.abs(d[2]) > 1 - 1e-9) return [1, 0, 0];
  return vnorm(vcross([0, 0, 1], d));
}

defineType('draft.shape2DView', {
  wb: 'draft', icon: 'draftShape2DView', ko: '2D 투영', en: 'Shape 2D view', base: 'Shape2DView',
  props: [
    P('Base', 'link', null, L('원본', 'Base', '2D view')),
    P('Projection', 'vector', [0, 0, 1], L('투영 방향', 'Projection', '2D view')),
    P('ProjectionMode', 'enum', 'Solid', L('투영 방식', 'Projection mode', '2D view', { options: ['Solid', 'Individual faces', 'Cutlines', 'Cutfaces'] })),
    P('HiddenLines', 'bool', false, L('숨은 선', 'Hidden lines', '2D view')),
  ],
  build: (o, ctx) => {
    const p = o.props; const R = ctx.R;
    const n = vlen(p.Projection) > 1e-12 ? vnorm(p.Projection) : [0, 0, 1];
    const xDir = projectionXDir(n);
    const src = ctx.shape(p.Base);
    let edges = []; let hidden = 0;
    if (p.ProjectionMode === 'Cutlines' || p.ProjectionMode === 'Cutfaces') {
      const oc = R.getOC();
      const [lo, hi] = src.boundingBox.bounds;
      const size = Math.max(1, dist(lo, hi)) * 2 + vlen(lo) + vlen(hi);
      const f = frameOf(placementFromFrame({ origin: [0, 0, 0], xDir, normal: n }));
      const corner = (u, v) => vadd(vscale(f.xDir, u), vscale(f.yDir, v));
      const plane = R.makePolygon([corner(-size, -size), corner(size, -size), corner(size, size), corner(-size, size)]);
      const sec = new oc.BRepAlgoAPI_Section(src.wrapped, plane.wrapped, false);
      sec.Build(new oc.Message_ProgressRange());
      const cut = R.cast(sec.Shape()); sec.delete();
      const local = placeShape(cut, inverse(placementFromFrame({ origin: [0, 0, 0], xDir, normal: n })));
      edges = edgesOf(local);
      if (p.ProjectionMode === 'Cutfaces' && edges.length) {
        try {
          const wire = R.assembleWire(edges.map((e) => e.clone()));
          const face = R.makeFace(wire);
          return { shape: placeShape(face, p.Placement), faces: () => placeShape(R.makeFace(R.assembleWire(edges.map((e) => e.clone()))), p.Placement) };
        } catch { /* keep the lines */ }
      }
    } else {
      const cam = new R.ProjectionCamera([0, 0, 0], n, xDir);
      const parts = p.ProjectionMode === 'Individual faces' ? (src.faces ?? []) : [src];
      for (const part of parts) {
        const { visible, hidden: h } = R.makeProjectedEdges(part, cam, p.HiddenLines);
        edges.push(...visible);
        if (p.HiddenLines) { edges.push(...h); hidden += h.length; }
      }
    }
    if (!edges.length) throw codeError('noShape', 'empty projection');
    return { shape: placeShape(R.makeCompound(edges), p.Placement), hidden };
  },
});

// ───────────────────────── layer

export const DRAW_STYLES = ['Solid', 'Dashed', 'Dotted', 'Dashdot'];

defineType('draft.layer', {
  wb: 'draft', icon: 'draftLayer', ko: '레이어', en: 'Layer', base: 'Layer', placement: false, kind: 'group', group: true,
  props: [
    P('Group', 'linkList', [], L('구성원', 'Group', 'Layer')),
    P('LineColor', 'color', '#1a1a1a', L('선 색', 'Line color', 'Layer')),
    P('ShapeColor', 'color', '#ccccd4', L('모양 색', 'Shape color', 'Layer')),
    P('LineWidth', 'float', 2, L('선 굵기', 'Line width', 'Layer', { min: 0.5, max: 10, step: 0.5 })),
    P('DrawStyle', 'enum', 'Solid', L('선 모양', 'Draw style', 'Layer', { options: DRAW_STYLES, optionLabels: { Solid: { ko: '실선', en: 'Solid' }, Dashed: { ko: '파선', en: 'Dashed' }, Dotted: { ko: '점선', en: 'Dotted' }, Dashdot: { ko: '일점 쇄선', en: 'Dash-dot' } } })),
    P('Transparency', 'percent', 0, L('투명도', 'Transparency', 'Layer', { min: 0, max: 100 })),
    P('OverrideChildren', 'bool', true, L('구성원 모양 덮어쓰기', 'Override children', 'Layer')),
  ],
  children: (o) => o.props.Group,
  build: () => ({}),
});

/** The style the object `name` shows from its layer: { layer, label, lineColor, shapeColor, lineWidth, drawStyle, transparency } or null. */
export function layerStyle(doc, name) {
  for (const o of doc.list()) {
    if (o.type !== 'draft.layer' || !o.props.Group?.includes(name)) continue;
    return { layer: o.name, label: o.label, lineColor: o.props.LineColor, shapeColor: o.props.ShapeColor, lineWidth: o.props.LineWidth, drawStyle: o.props.DrawStyle, transparency: o.props.Transparency, override: o.props.OverrideChildren };
  }
  return null;
}

// ───────────────────────── working plane proxy

defineType('draft.workingPlaneProxy', {
  wb: 'draft', icon: 'draftWorkingPlaneProxy', ko: '작업 평면 대리', en: 'Working plane proxy', base: 'WPProxy', kind: 'annotation',
  props: [P('DisplaySize', 'length', 20, L('표시 크기', 'Display size', 'Working plane', { min: 1e-3 }))],
  build: (o) => {
    const f = frameOf(normalizePlacement(o.props.Placement));
    const s = o.props.DisplaySize / 2;
    const at = (u, v) => vadd(f.origin, vadd(vscale(f.xDir, u), vscale(f.yDir, v)));
    const lines = [
      { points: [at(-s, -s), at(s, -s), at(s, s), at(-s, s), at(-s, -s)] },
      { points: [f.origin, at(s * 0.6, 0)] }, { points: [f.origin, at(0, s * 0.6)] },
    ];
    return { lines, labels: [], frame: f, workingPlane: { origin: f.origin, xDir: f.xDir, normal: f.normal } };
  },
});
