// Draft annotations: texts, linear / radial / angular dimensions, labels with leaders and hatches. They have no
// solid shape: the result carries `lines` (polylines in world coordinates for the 3D view) and `labels`
// ([{ at, text, size, xDir, normal, align }]) — the 2D exports write them as lines and texts.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { frameOf, normalizePlacement, placementFromFrame } from '../core/placement.js';
import { L } from './draft-types.js';
import { classifyEdge, chainPolylines, edgesOf, sampleEdge, samplesFor, D2R, dist, vec, vadd, vsub, vscale, vdot, vcross, vlen, vnorm } from './draft-geom.js';

export const LENGTH_UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };

/** A length as dimension text: value in the unit with `decimals` places (and the unit when shown). */
export function formatLength(mm, { decimals = 2, unit = 'mm', showUnit = true } = {}) {
  const v = mm / (LENGTH_UNITS[unit] ?? 1);
  return `${v.toFixed(Math.max(0, Math.min(12, decimals)))}${showUnit ? ` ${unit}` : ''}`;
}
export const formatAngle = (deg, decimals = 2) => `${deg.toFixed(Math.max(0, Math.min(12, decimals)))}°`;

const DIM_STYLE = [
  P('FontSize', 'length', 3.5, L('글자 크기', 'Font size', 'Style', { min: 0.01 })),
  P('ArrowSize', 'length', 2, L('화살표 크기', 'Arrow size', 'Style', { min: 0 })),
  P('ArrowType', 'enum', 'Arrow', L('화살표 모양', 'Arrow type', 'Style', { options: ['Arrow', 'Tick', 'None'] })),
  P('Decimals', 'int', 2, L('소수 자리', 'Decimals', 'Style', { min: 0, max: 12 })),
  P('Unit', 'enum', 'mm', L('단위', 'Unit', 'Style', { options: Object.keys(LENGTH_UNITS) })),
  P('ShowUnit', 'bool', true, L('단위 표시', 'Show unit', 'Style')),
  P('Override', 'string', '', L('글 바꾸기', 'Override', 'Style', { tip: { ko: '비우면 잰 값, $dim 은 잰 값으로 바뀝니다', en: 'Empty: the measured value; $dim is replaced by it' } })),
  P('AnnotationStyle', 'string', '', L('주석 스타일', 'Annotation style', 'Style', { readOnly: true })),
];

/** Font families of texts (the SVG and the 3D view use them). */
export const FONT_NAMES = ['Sans', 'Serif', 'Mono'];
export const FONT_FAMILY = { Sans: 'sans-serif', Serif: 'serif', Mono: 'monospace' };
const FONT_LABELS = { Sans: { ko: '고딕', en: 'Sans' }, Serif: { ko: '명조', en: 'Serif' }, Mono: { ko: '고정폭', en: 'Monospace' } };

const textOf = (p, measured) => (p.Override ? String(p.Override).replace(/\$dim/g, measured) : measured);

/** Arrow lines at tip `p` pointing along `d` (unit), in the plane of normal `n`. */
function arrow(p, d, n, size, type) {
  if (!(size > 0) || type === 'None') return [];
  const side = vnorm(vcross(n, d));
  if (type === 'Tick') {
    const t = vnorm(vadd(d, side));
    return [{ points: [vsub(p, vscale(t, size / 2)), vadd(p, vscale(t, size / 2))] }];
  }
  const back = vsub(p, vscale(d, size));
  return [{ points: [vadd(back, vscale(side, size * 0.3)), p, vsub(back, vscale(side, size * 0.3))] }];
}

/** A point of a sub-element (a vertex) or the ends of an edge. */
function linkedPoints(ctx, link) {
  const subs = ctx.subShapes(link);
  const pts = [];
  for (const s of subs) {
    const kind = s?.constructor?.name;
    if (kind === 'Vertex') { const [lo, hi] = s.boundingBox.bounds; pts.push(vscale(vadd(lo, hi), 0.5)); }
    else if (kind === 'Edge') {
      const c = classifyEdge(ctx.R, s);
      if (c.kind === 'circle' && c.full) {
        // A whole circle: its diameter along X of its plane.
        let x = vcross([0, 0, 1], c.normal); if (vlen(x) < 1e-9) x = [1, 0, 0]; x = vnorm(vcross(c.normal, vcross(x, c.normal)));
        pts.push(vsub(c.center, vscale(x, c.r)), vadd(c.center, vscale(x, c.r)));
      } else pts.push(vec(s.pointAt(0)), vec(s.pointAt(1)));
    }
  }
  return pts;
}

// ───────────────────────── text

defineType('draft.text', {
  wb: 'draft', icon: 'draftText', ko: '글', en: 'Text', base: 'Text', kind: 'annotation',
  props: [
    P('Text', 'stringList', ['Text'], L('글', 'Text', 'Draft')),
    P('FontSize', 'length', 5, L('글자 크기', 'Font size', 'Style', { min: 0.01 })),
    P('LineSpacing', 'float', 1, L('줄 간격', 'Line spacing', 'Style', { min: 0.1, max: 10 })),
    P('Justification', 'enum', 'Left', L('맞춤', 'Justification', 'Style', { options: ['Left', 'Center', 'Right'] })),
    P('FontName', 'enum', 'Sans', L('글꼴', 'Font name', 'Style', { options: FONT_NAMES, optionLabels: FONT_LABELS })),
    P('AnnotationStyle', 'string', '', L('주석 스타일', 'Annotation style', 'Style', { readOnly: true })),
  ],
  build: (o) => {
    const f = frameOf(normalizePlacement(o.props.Placement));
    const size = o.props.FontSize;
    const font = FONT_FAMILY[o.props.FontName] ?? 'sans-serif';
    const labels = (o.props.Text ?? []).map((text, i) => ({ at: vsub(f.origin, vscale(f.yDir, i * size * 1.4 * o.props.LineSpacing)), text, size, xDir: f.xDir, normal: f.normal, align: o.props.Justification.toLowerCase(), font }));
    return { lines: [], labels, frame: f };
  },
});

// ───────────────────────── linear dimension

defineType('draft.dimension', {
  wb: 'draft', icon: 'draftDimension', ko: '치수', en: 'Dimension', base: 'Dimension', kind: 'annotation', placement: false,
  props: [
    P('Start', 'vector', [0, 0, 0], L('시작점', 'Start', 'Dimension')),
    P('End', 'vector', [10, 0, 0], L('끝점', 'End', 'Dimension')),
    P('Dimline', 'vector', [5, 5, 0], L('치수선 위치', 'Dimension line', 'Dimension')),
    P('LinkedGeometry', 'linkSub', null, L('연결 형상', 'Linked geometry', 'Dimension')),
    P('Direction', 'vector', [0, 0, 0], L('잴 방향 (0 = 두 점 방향)', 'Direction (0 = along the points)', 'Dimension')),
    P('ExtOvershoot', 'length', 1, L('보조선 넘침', 'Extension overshoot', 'Style', { min: 0 })),
    ...DIM_STYLE,
  ],
  build: (o, ctx) => {
    const p = o.props;
    let S = p.Start; let E = p.End;
    if (p.LinkedGeometry?.obj) {
      const pts = linkedPoints(ctx, p.LinkedGeometry);
      if (pts.length < 2) throw codeError('badValue', 'two points needed');
      S = pts[0]; E = pts[pts.length - 1];
    }
    let u = vsub(E, S);
    if (vlen(p.Direction) > 1e-12) {
      // Projected measure: only the part along the direction counts; the dimension line runs along it.
      const d = vnorm(p.Direction);
      u = vscale(d, vdot(u, d));
    }
    const value = vlen(u);
    if (value < 1e-12) throw codeError('badValue', 'zero length');
    const ud = vnorm(u);
    const off = vsub(vsub(p.Dimline, S), vscale(ud, vdot(vsub(p.Dimline, S), ud)));
    const p1 = vadd(S, off); const p2 = vadd(p1, u);
    let n = vcross(ud, off);
    n = vlen(n) > 1e-12 ? vnorm(n) : (Math.abs(ud[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]);
    const up = vnorm(vcross(n, ud));
    const lines = [{ points: [p1, p2] }];
    const ext = (from, to) => {
      const d = vsub(to, from);
      if (vlen(d) < 1e-9) return;
      lines.push({ points: [from, vadd(to, vscale(vnorm(d), p.ExtOvershoot))] });
    };
    ext(S, p1); ext(E, p2);
    lines.push(...arrow(p1, vscale(ud, -1), n, p.ArrowSize, p.ArrowType), ...arrow(p2, ud, n, p.ArrowSize, p.ArrowType));
    const text = textOf(p, formatLength(value, { decimals: p.Decimals, unit: p.Unit, showUnit: p.ShowUnit }));
    const at = vadd(vscale(vadd(p1, p2), 0.5), vscale(up, p.FontSize * 0.4));
    return { lines, labels: [{ at, text, size: p.FontSize, xDir: ud, normal: n, align: 'center' }], value, start: S, end: E };
  },
});

// ───────────────────────── radial dimension

defineType('draft.radialDimension', {
  wb: 'draft', icon: 'draftRadialDimension', ko: '반지름 치수', en: 'Radial dimension', base: 'RadialDimension', kind: 'annotation', placement: false,
  props: [
    P('Center', 'vector', [0, 0, 0], L('중심', 'Center', 'Dimension')),
    P('Radius', 'length', 5, L('반지름', 'Radius', 'Dimension', { min: 0 })),
    P('Normal', 'vector', [0, 0, 1], L('법선', 'Normal', 'Dimension')),
    P('LinkedGeometry', 'linkSub', null, L('연결 형상', 'Linked geometry', 'Dimension')),
    P('Diameter', 'bool', false, L('지름', 'Diameter', 'Dimension')),
    P('Angle', 'angle', 45, L('치수선 각도', 'Leader angle', 'Dimension')),
    ...DIM_STYLE,
  ],
  build: (o, ctx) => {
    const p = o.props;
    let C = p.Center; let r = p.Radius; let n = vnorm(p.Normal);
    if (p.LinkedGeometry?.obj) {
      const edge = ctx.subShapes(p.LinkedGeometry).find((s) => s?.constructor?.name === 'Edge');
      const c = edge ? classifyEdge(ctx.R, edge) : null;
      if (!c || c.kind !== 'circle') throw codeError('badValue', 'a circle or an arc is needed');
      C = c.center; r = c.r; n = c.normal;
    }
    if (!(r > 0)) throw codeError('badValue', 'radius 0');
    const f = frameOf(placementFromFrame({ origin: C, xDir: [1, 0, 0], normal: n }));
    const d = vnorm(vadd(vscale(f.xDir, Math.cos(p.Angle * D2R)), vscale(f.yDir, Math.sin(p.Angle * D2R))));
    const rim = vadd(C, vscale(d, r));
    const from = p.Diameter ? vsub(C, vscale(d, r)) : C;
    const lines = [{ points: [from, rim] }, ...arrow(rim, d, n, p.ArrowSize, p.ArrowType)];
    if (p.Diameter) lines.push(...arrow(from, vscale(d, -1), n, p.ArrowSize, p.ArrowType));
    const value = p.Diameter ? 2 * r : r;
    const measured = `${p.Diameter ? '⌀' : 'R'}${formatLength(value, { decimals: p.Decimals, unit: p.Unit, showUnit: p.ShowUnit })}`;
    const at = vadd(vadd(C, vscale(d, r * 0.5)), vscale(vnorm(vcross(n, d)), p.FontSize * 0.4));
    return { lines, labels: [{ at, text: textOf(p, measured), size: p.FontSize, xDir: d, normal: n, align: 'center' }], value, center: C };
  },
});

// ───────────────────────── angular dimension

defineType('draft.angularDimension', {
  wb: 'draft', icon: 'draftAngularDimension', ko: '각도 치수', en: 'Angular dimension', base: 'AngularDimension', kind: 'annotation', placement: false,
  props: [
    P('Center', 'vector', [0, 0, 0], L('중심', 'Center', 'Dimension')),
    P('Normal', 'vector', [0, 0, 1], L('법선', 'Normal', 'Dimension')),
    P('FirstAngle', 'angle', 0, L('시작 각', 'First angle', 'Dimension')),
    P('LastAngle', 'angle', 90, L('끝 각', 'Last angle', 'Dimension')),
    P('Radius', 'length', 10, L('치수선 반지름', 'Radius', 'Dimension', { min: 1e-6 })),
    P('LinkedGeometry', 'linkSub', null, L('연결 형상 (모서리 둘)', 'Linked geometry (two edges)', 'Dimension')),
    ...DIM_STYLE.filter((d) => d.key !== 'Unit' && d.key !== 'ShowUnit'),
  ],
  build: (o, ctx) => {
    const p = o.props;
    let C = p.Center; let n = vnorm(p.Normal); let a0 = p.FirstAngle; let a1 = p.LastAngle; let xDir = [1, 0, 0];
    if (p.LinkedGeometry?.obj) {
      const edges = ctx.subShapes(p.LinkedGeometry).filter((s) => s?.constructor?.name === 'Edge');
      if (edges.length < 2) throw codeError('badValue', 'two edges needed');
      const [A, B] = edges.map((e) => [vec(e.pointAt(0)), vec(e.pointAt(1))]);
      let d1 = vnorm(vsub(A[1], A[0])); let d2 = vnorm(vsub(B[1], B[0]));
      n = vcross(d1, d2);
      if (vlen(n) < 1e-9) throw codeError('badValue', 'parallel edges');
      n = vnorm(n);
      // Where the two lines meet (closest points of the two lines).
      const w = vsub(A[0], B[0]); const b = vdot(d1, d2); const dd = vdot(d1, w); const e = vdot(d2, w);
      const s = (b * e - dd) / (1 - b * b);
      C = vadd(A[0], vscale(d1, s));
      // Each direction points away from the corner, to the far end of its edge.
      const far = (pts, d) => (dist(pts[0], C) > dist(pts[1], C) ? vnorm(vsub(pts[0], C)) : d);
      d1 = far(A, d1); d2 = far(B, d2);
      n = vnorm(vcross(d1, d2));
      xDir = d1; a0 = 0; a1 = Math.acos(Math.max(-1, Math.min(1, vdot(d1, d2)))) / D2R;
    }
    const f = frameOf(placementFromFrame({ origin: C, xDir, normal: n }));
    let span = a1 - a0; while (span <= 0) span += 360; while (span > 360) span -= 360;
    const at = (deg) => vadd(C, vadd(vscale(f.xDir, p.Radius * Math.cos(deg * D2R)), vscale(f.yDir, p.Radius * Math.sin(deg * D2R))));
    const steps = Math.max(8, Math.ceil(span / 3));
    const arc = Array.from({ length: steps + 1 }, (_, i) => at(a0 + (span * i) / steps));
    const tan = (deg) => vnorm(vadd(vscale(f.xDir, -Math.sin(deg * D2R)), vscale(f.yDir, Math.cos(deg * D2R))));
    const lines = [{ points: arc }, ...arrow(arc[0], vscale(tan(a0), -1), f.normal, p.ArrowSize, p.ArrowType), ...arrow(arc[arc.length - 1], tan(a0 + span), f.normal, p.ArrowSize, p.ArrowType)];
    const mid = a0 + span / 2;
    const label = vadd(at(mid), vscale(vsub(at(mid), C), (p.FontSize * 0.6) / p.Radius));
    return { lines, labels: [{ at: label, text: textOf(p, formatAngle(span, p.Decimals)), size: p.FontSize, xDir: tan(mid), normal: f.normal, align: 'center' }], value: span, center: C };
  },
});

// ───────────────────────── label with a leader

export const LABEL_TYPES = ['Custom', 'Name', 'Label', 'Length', 'Area', 'Volume', 'Position'];

defineType('draft.label', {
  wb: 'draft', icon: 'draftLabel', ko: '라벨', en: 'Label', base: 'Label', kind: 'annotation',
  props: [
    P('TargetPoint', 'vector', [0, 0, 0], L('대상 점', 'Target point', 'Label')),
    P('Target', 'linkSub', null, L('대상', 'Target', 'Label')),
    P('LabelType', 'enum', 'Custom', L('라벨 종류', 'Label type', 'Label', { options: LABEL_TYPES })),
    P('CustomText', 'stringList', ['Label'], L('사용자 글', 'Custom text', 'Label')),
    P('StraightDistance', 'length', 5, L('꺾인 선 길이', 'Straight distance', 'Label')),
    P('FontSize', 'length', 3.5, L('글자 크기', 'Font size', 'Style', { min: 0.01 })),
    P('ArrowSize', 'length', 2, L('화살표 크기', 'Arrow size', 'Style', { min: 0 })),
    P('Decimals', 'int', 2, L('소수 자리', 'Decimals', 'Style', { min: 0, max: 12 })),
    P('Unit', 'enum', 'mm', L('단위', 'Unit', 'Style', { options: Object.keys(LENGTH_UNITS) })),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const f = frameOf(normalizePlacement(p.Placement));
    const target = p.TargetPoint;
    const fmt = (v, pow) => `${(v / (LENGTH_UNITS[p.Unit] ?? 1) ** pow).toFixed(p.Decimals)} ${p.Unit}${pow > 1 ? (pow === 2 ? '²' : '³') : ''}`;
    let text;
    const tobj = p.Target?.obj ? ctx.doc.get(p.Target.obj) : null;
    const measuredShape = () => {
      if (!tobj) throw codeError('missingInput', 'Target');
      const subs = ctx.subShapes(p.Target);
      if (subs.length) return subs.length === 1 ? subs[0] : ctx.R.makeCompound(subs);
      return ctx.shape(tobj.name);
    };
    switch (p.LabelType) {
      case 'Name': text = [tobj?.name ?? '']; break;
      case 'Label': text = [tobj?.label ?? '']; break;
      case 'Length': text = [fmt(ctx.R.measureLength(measuredShape()), 1)]; break;
      case 'Area': text = [fmt(ctx.R.measureArea(measuredShape()), 2)]; break;
      case 'Volume': text = [fmt(Math.abs(ctx.R.measureVolume(measuredShape())), 3)]; break;
      case 'Position': text = [target.map((v) => (v / (LENGTH_UNITS[p.Unit] ?? 1)).toFixed(p.Decimals)).join(', ')]; break;
      default: text = p.CustomText?.length ? p.CustomText : [''];
    }
    const base = f.origin;
    const side = vdot(vsub(target, base), f.xDir) > 0 ? 1 : -1;
    const knee = vadd(base, vscale(f.xDir, side * p.StraightDistance));
    const lead = vsub(target, knee);
    const lines = [{ points: [base, knee, target] }];
    if (vlen(lead) > 1e-9) lines.push(...arrow(target, vnorm(lead), f.normal, p.ArrowSize, 'Arrow'));
    const labels = text.map((t, i) => ({ at: vsub(vadd(base, vscale(f.xDir, -side * p.FontSize * 0.3)), vscale(f.yDir, i * p.FontSize * 1.4)), text: t, size: p.FontSize, xDir: f.xDir, normal: f.normal, align: side > 0 ? 'right' : 'left' }));
    return { lines, labels, text };
  },
});

// ───────────────────────── hatch

/** Hatch segments [[a, b], …] (2D) of rings (even-odd filled) by lines at `angle` degrees, `spacing` apart. */
export function hatchRings(rings, spacing, angle = 45, offset = 0) {
  if (!(spacing > 0)) return [];
  const c = Math.cos(-angle * D2R); const s = Math.sin(-angle * D2R);
  const rot = ([x, y]) => [x * c - y * s, x * s + y * c];
  const back = ([x, y]) => [x * c + y * s, -x * s + y * c];
  const rr = rings.map((r) => r.map(rot));
  let y0 = Infinity; let y1 = -Infinity;
  for (const r of rr) for (const [, y] of r) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const out = [];
  const start = Math.ceil((y0 - offset) / spacing) * spacing + offset;
  for (let y = start; y <= y1; y += spacing) {
    const xs = [];
    for (const r of rr) {
      for (let i = 0; i < r.length; i++) {
        const a = r[i]; const b = r[(i + 1) % r.length];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 1e-9) out.push([back([xs[i], y]), back([xs[i + 1], y])]);
  }
  return out;
}

/** Hatch patterns: parallel lines, crossed lines, steel (pairs of lines), brick (rows and staggered joints), dashes. */
export const HATCH_PATTERNS = ['Lines', 'Cross', 'Steel', 'Brick', 'Dashes'];
const HATCH_LABELS = { Lines: { ko: '평행선', en: 'Lines' }, Cross: { ko: '십자선', en: 'Cross' }, Steel: { ko: '강재 (두 줄)', en: 'Steel' }, Brick: { ko: '벽돌', en: 'Brick' }, Dashes: { ko: '파선', en: 'Dashes' } };

/** Pieces of 2D segments kept where floor((s − phase) / on) along each segment is even (dashes of length `on`). */
export function dashSegments(segments, on, phase = 0) {
  const out = [];
  for (const [a, b] of segments) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!(l > 0)) continue;
    const at = (s) => [a[0] + ((b[0] - a[0]) * s) / l, a[1] + ((b[1] - a[1]) * s) / l];
    let s = 0;
    while (s < l - 1e-12) {
      const k = Math.floor((s - phase) / on + 1e-9); const next = Math.min(l, phase + (k + 1) * on);
      if (k % 2 === 0) out.push([at(s), at(next)]);
      s = next;
    }
  }
  return out;
}

/** The 2D segments of a hatch pattern over rings. */
export function hatchPattern(rings, pattern, spacing, angle = 45, offset = 0) {
  switch (pattern) {
    case 'Cross': return [...hatchRings(rings, spacing, angle, offset), ...hatchRings(rings, spacing, angle + 90, offset)];
    case 'Steel': return [...hatchRings(rings, spacing * 2, angle, offset), ...hatchRings(rings, spacing * 2, angle, offset + spacing * 0.4)];
    case 'Brick': {
      const rows = hatchRings(rings, spacing, angle, offset);
      // Joints across the rows every 2 spacings, staggered from row to row: dashes one row long.
      const joints = [...dashSegments(hatchRings(rings, spacing * 4, angle + 90, offset), spacing, offset), ...dashSegments(hatchRings(rings, spacing * 4, angle + 90, offset + spacing * 2), spacing, offset + spacing)];
      return [...rows, ...joints];
    }
    case 'Dashes': return dashSegments(hatchRings(rings, spacing, angle, offset), spacing, offset);
    default: return hatchRings(rings, spacing, angle, offset);
  }
}

defineType('draft.hatch', {
  wb: 'draft', icon: 'draftHatch', ko: '해칭', en: 'Hatch', base: 'Hatch', kind: 'annotation', placement: false,
  props: [
    P('Base', 'link', null, L('기준 면', 'Base', 'Hatch')),
    P('Pattern', 'enum', 'Lines', L('무늬', 'Pattern', 'Hatch', { options: HATCH_PATTERNS, optionLabels: HATCH_LABELS })),
    P('Spacing', 'length', 2, L('간격', 'Spacing', 'Hatch', { min: 1e-3 })),
    P('Angle', 'angle', 45, L('각도', 'Angle', 'Hatch')),
    P('Offset', 'length', 0, L('어긋남', 'Offset', 'Hatch')),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const r = ctx.result(p.Base);
    let src = null;
    if (typeof r.faces === 'function') { try { src = r.faces(); } catch { src = null; } }
    if (!src && r.shape) src = r.shape.clone();
    if (!src) throw codeError('noFace');
    const faces = src.constructor?.name === 'Face' ? [src] : (src.faces ?? []);
    if (!faces.length) throw codeError('noFace');
    const lines = []; const segments = [];
    for (const face of faces) {
      let n; let c;
      try { const nn = face.normalAt(); n = vnorm([nn.x, nn.y, nn.z]); const cc = face.center; c = [cc.x, cc.y, cc.z]; } catch { continue; }
      const f = frameOf(placementFromFrame({ origin: c, xDir: Math.abs(n[2]) > 0.9 ? [1, 0, 0] : vcross([0, 0, 1], n), normal: n }));
      const rings = chainPolylines(edgesOf(face).map((e) => sampleEdge(e, samplesFor(e)))).map((ring) => ring.map((q) => { const d = vsub(q, f.origin); return [vdot(d, f.xDir), vdot(d, f.yDir)]; }));
      for (const [a, b] of hatchPattern(rings, p.Pattern, p.Spacing, p.Angle, p.Offset)) {
        {
          const w = ([u, v]) => vadd(f.origin, vadd(vscale(f.xDir, u), vscale(f.yDir, v)));
          const seg = [w(a), w(b)];
          segments.push(seg); lines.push({ points: seg });
        }
      }
    }
    return { lines, labels: [], segments };
  },
});
