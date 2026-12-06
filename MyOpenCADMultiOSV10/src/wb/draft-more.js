// More Draft tools (no UI here; the commands are in draft-cmds.js): arcs through three points, trimming and
// extending wires, chained dimensions, the path twisted array, healing objects, flipping dimensions, adding and
// removing wire points, annotation styles, layers (manager, active layer), construction mode and the default
// style that new objects take, groups, named views and the working-plane history.
import { defineType, P, TYPES, typeOf, coerce } from '../core/types.js';
import { codeError } from '../core/document.js';
import { normalizePlacement, placementFromFrame, frameOf, applyPoint, inverse } from '../core/placement.js';
import { L } from './draft-types.js';
import './draft-annot.js';
import { baseOf, combine, pathPolyline, LINK_PROP } from './draft-arrays.js';
import { circumcenter, cleanPoints, polylineLength, alongPolyline, dist, p3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, workingPlane, WORKING_PLANES, D2R } from './draft-geom.js';
import { POINT_TYPES, setWorkingPlane } from './draft-edit.js';
import { snapGeometry, segmentCrossing } from './draft-snap.js';

const R2D = 180 / Math.PI;

// ───────────────────────── arc through three points

/**
 * The draft.circle properties of the arc from `a` through `b` to `c` on the working plane `wp` (default XY):
 * { Placement (centre on the plane), Radius, FirstAngle, LastAngle, MakeFace: false }.
 */
export function arcThrough3(a, b, c, wp = WORKING_PLANES.XY) {
  const center = circumcenter(p3(a), p3(b), p3(c));
  if (!center) throw codeError('badValue', 'the three points are in line');
  const normal = vnorm(wp.normal); const x = vnorm(wp.xDir); const y = vnorm(vcross(normal, x));
  const ang = (p) => { const d = vsub(p, center); let t = Math.atan2(vdot(d, y), vdot(d, x)) * R2D; if (t < 0) t += 360; return t; };
  const ta = ang(a); const tb = ang(b); const tc = ang(c);
  const ccw = (from, to) => ((to - from) % 360 + 360) % 360;
  // Counter-clockwise from a to c passes b? Otherwise the arc runs counter-clockwise from c to a.
  const [first, last] = ccw(ta, tb) <= ccw(ta, tc) ? [ta, tc] : [tc, ta];
  return { Placement: placementFromFrame({ origin: center, xDir: x, normal }), Radius: dist(center, p3(a)), FirstAngle: first, LastAngle: last <= first ? last + 360 : last, MakeFace: false };
}

// ───────────────────────── wire points in world and local coordinates

const frameOfObj = (o) => frameOf(normalizePlacement(o.props.Placement));
const toLocal = (f, p) => { const d = vsub(p, f.origin); return [vdot(d, f.xDir), vdot(d, f.yDir), vdot(d, f.normal)]; };
const toWorld = (f, q) => vadd(vadd(vadd(f.origin, vscale(f.xDir, q[0])), vscale(f.yDir, q[1])), vscale(f.normal, q[2] ?? 0));

const wireObj = (doc, name) => {
  const o = doc.get(name);
  if (!o || !POINT_TYPES.has(o.type)) throw codeError('badValue', `${name} is not a wire`);
  return o;
};

// ───────────────────────── trim and extend

/**
 * Lengthens (distance > 0) or shortens (distance < 0) a wire at one end ('start' | 'end') along its end
 * segment. Shortening past points removes them (at least two points stay).
 */
export function trimExtendWire(doc, name, { end = 'end', distance = 1 } = {}) {
  const o = wireObj(doc, name);
  let pts = o.props.Points.map(p3);
  if (pts.length < 2) throw codeError('badValue', 'two points needed');
  if (end === 'start') pts.reverse();
  let d = Number(distance) || 0;
  if (d >= 0) {
    const n = pts.length; const t = vnorm(vsub(pts[n - 1], pts[n - 2]));
    pts[n - 1] = vadd(pts[n - 1], vscale(t, d));
  } else {
    d = -d;
    while (pts.length > 2 && dist(pts[pts.length - 1], pts[pts.length - 2]) <= d + 1e-12) { d -= dist(pts[pts.length - 1], pts[pts.length - 2]); pts.pop(); }
    const n = pts.length; const l = dist(pts[n - 1], pts[n - 2]);
    if (d >= l - 1e-9) throw codeError('badValue', 'the wire would vanish');
    pts[n - 1] = vadd(pts[n - 2], vscale(vnorm(vsub(pts[n - 1], pts[n - 2])), l - d));
  }
  if (end === 'start') pts.reverse();
  doc.setProp(name, 'Points', pts);
  return [name];
}

/**
 * Trims or extends a wire's end ('start' | 'end', default: the end nearer the target) to where the line of its end
 * segment meets the edges of a target object (its built result) — the crossing nearest the current end.
 */
export function trimExtendTo(doc, name, target, { end = null } = {}) {
  const o = wireObj(doc, name);
  const f = frameOfObj(o);
  const pts = o.props.Points.map(p3);
  const wp = { origin: f.origin, xDir: f.xDir, normal: f.normal };
  const pieces = snapGeometry(doc).pieces.filter((pc) => pc.obj === target);
  if (!pieces.length) throw codeError('noEdges', target);
  const ends = { start: [toWorld(f, pts[1]), toWorld(f, pts[0])], end: [toWorld(f, pts[pts.length - 2]), toWorld(f, pts[pts.length - 1])] };
  const tryEnd = (which) => {
    const [a, b] = ends[which]; const dir = vsub(b, a); const len = vlen(dir);
    // The end segment's line, far both ways, crossing each target segment.
    const far = [vsub(a, vscale(dir, 1e4)), vadd(b, vscale(dir, 1e4 * Math.max(1, 1000 / Math.max(len, 1e-9))))];
    let best = null;
    for (const pc of pieces) for (let i = 1; i < pc.points.length; i++) {
      const x = segmentCrossing(wp, far[0], far[1], pc.points[i - 1], pc.points[i]);
      if (!x) continue;
      const t = vdot(vsub(x, a), dir) / (len * len);
      if (t <= 1e-6) continue;
      const gap = Math.abs(t - 1) * len;
      if (!best || gap < best.gap) best = { x, gap };
    }
    return best;
  };
  const which = end ?? ['end', 'start'].map((w) => ({ w, hit: tryEnd(w) })).filter((h) => h.hit).sort((p, q) => p.hit.gap - q.hit.gap)[0]?.w ?? 'end';
  const hit = tryEnd(which);
  if (!hit) throw codeError('badValue', 'the wire does not meet the target');
  const q = toLocal(f, hit.x);
  if (which === 'start') pts[0] = q; else pts[pts.length - 1] = q;
  doc.setProp(name, 'Points', pts);
  return [name];
}

// ───────────────────────── chained dimensions

/**
 * Linear dimensions between consecutive points (world) all on one line `offset` away from the points, measured
 * along the direction first → last point. Returns the new dimension names.
 */
export function chainedDimensions(doc, points, { offset = 5, normal = [0, 0, 1] } = {}) {
  const pts = cleanPoints(points.map(p3));
  if (pts.length < 2) throw codeError('badValue', 'two points needed');
  const dir = vnorm(vsub(pts[pts.length - 1], pts[0]));
  const side = vnorm(vcross(vnorm(normal), dir));
  const base = vadd(pts[0], vscale(side, offset));
  const made = [];
  for (let i = 1; i < pts.length; i++) {
    const mid = vscale(vadd(pts[i - 1], pts[i]), 0.5);
    const at = vadd(base, vscale(dir, vdot(vsub(mid, pts[0]), dir)));
    made.push(doc.addObject('draft.dimension', { props: { Start: pts[i - 1], End: pts[i], Dimline: at, Direction: dir } }).name);
  }
  return made;
}

/** The world points of a draft object with points (wire, B-spline, Bézier curve). */
export function wirePoints(doc, name) {
  const o = wireObj(doc, name);
  const pl = normalizePlacement(o.props.Placement);
  return o.props.Points.map((q) => applyPoint(pl, q));
}

// ───────────────────────── path twisted array

/** The rotation (angle in degrees, axis) turning unit vector `a` onto unit vector `b` (null when equal). */
export function rotationBetween(a, b) {
  const c = Math.max(-1, Math.min(1, vdot(a, b)));
  if (c > 1 - 1e-12) return null;
  if (c < -1 + 1e-12) { let ax = vcross(a, [1, 0, 0]); if (vlen(ax) < 1e-9) ax = vcross(a, [0, 1, 0]); return { angle: 180, axis: vnorm(ax) }; }
  return { angle: Math.acos(c) * R2D, axis: vnorm(vcross(a, b)) };
}

defineType('draft.pathTwistedArray', {
  wb: 'draft', icon: 'draftPathTwistedArray', ko: '비틀린 경로 배열', en: 'Path twisted array', base: 'PathTwistedArray', placement: false,
  tipKo: '단면을 경로를 따라 경로에 수직으로 늘어놓으며 조금씩 비틉니다.', tipEn: 'Places copies of a profile across a path, each turned a little more.',
  props: [
    P('Base', 'link', null, L('단면', 'Base', 'Array')),
    P('PathObject', 'linkSub', null, L('경로', 'Path object', 'Array')),
    P('Count', 'int', 15, L('개수', 'Count', 'Array', { min: 1, max: 10000 })),
    P('RotationFactor', 'float', 0.25, L('비틀기 (전체 회전 수)', 'Rotation factor (turns)', 'Array', { min: -100, max: 100, step: 0.05 })),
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
    const n = Math.max(1, p.Count | 0);
    const step = n > 1 ? total / (n - 1) : 0;
    const bf = frameOf(normalizePlacement(ctx.doc.get(p.Base)?.props?.Placement));
    const copies = []; const twists = [];
    for (let i = 0; i < n; i++) {
      const { point, tangent } = alongPolyline(path, step * i);
      const twist = (360 * p.RotationFactor * i) / Math.max(1, n - 1);
      let s = r.shape.clone().translate(vscale(bf.origin, -1));
      if (Math.abs(twist) > 1e-9) s = s.rotate(twist, [0, 0, 0], bf.normal);
      const rot = rotationBetween(vnorm(bf.normal), vnorm(tangent));
      if (rot) s = s.rotate(rot.angle, [0, 0, 0], rot.axis);
      copies.push(s.translate(point)); twists.push(twist);
    }
    return { shape: combine(ctx.R, copies, false), count: n, twists, ...(p.Link ? { link: true, instances: n } : {}) };
  },
});

// ───────────────────────── heal

/**
 * Repairs draft objects in place (all of them when `names` is empty): points that are not numbers or repeat the
 * one before go, sizes that are not positive numbers go back to their defaults, placements are made whole.
 * Returns [{ name, fixes: [text] }] of the objects that changed.
 */
export function healObjects(doc, names = []) {
  const list = (names.length ? names.map((n) => doc.get(n)) : doc.list()).filter((o) => o && o.type.startsWith('draft.'));
  const out = [];
  for (const o of list) {
    const def = typeOf(o.type); const fixes = [];
    for (const p of def.props) {
      const v = o.props[p.key];
      if (p.kind === 'vectorList' && Array.isArray(v)) {
        const good = v.filter((q) => Array.isArray(q) && q.slice(0, 3).every((x) => Number.isFinite(Number(x)))).map(p3);
        const clean = good.filter((q, i) => i === 0 || dist(q, good[i - 1]) > 1e-9);
        if (clean.length !== v.length) { doc.setProp(o.name, p.key, clean); fixes.push(`${p.key}: ${v.length - clean.length} bad points removed`); }
      } else if (['length', 'float', 'angle', 'int', 'percent'].includes(p.kind)) {
        const bad = !Number.isFinite(Number(v)) || (p.min !== undefined && Number(v) < p.min) || (p.kind === 'length' && /Radius|Length|Height|Size|Width/.test(p.key) && p.min !== undefined && p.min > 0 && Number(v) <= 0);
        if (bad) { doc.setProp(o.name, p.key, p.default); fixes.push(`${p.key}: reset to ${p.default}`); }
      } else if (p.kind === 'vector' && !(Array.isArray(v) && v.length >= 3 && v.every((x) => Number.isFinite(Number(x))))) {
        doc.setProp(o.name, p.key, coerce(p, p.default)); fixes.push(`${p.key}: reset`);
      } else if (p.kind === 'placement') {
        const pl = o.props.Placement;
        const ok = pl && Array.isArray(pl.base) && pl.base.every(Number.isFinite) && Array.isArray(pl.axis) && vlen(pl.axis) > 1e-12 && Number.isFinite(pl.angle);
        if (!ok) { doc.setProp(o.name, 'Placement', normalizePlacement({ base: (pl?.base ?? []).map((x) => Number(x) || 0), axis: pl?.axis && vlen(pl.axis.map(Number)) > 1e-12 ? pl.axis : [0, 0, 1], angle: Number(pl?.angle) || 0 })); fixes.push('Placement: made whole'); }
      }
    }
    if (POINT_TYPES.has(o.type) && o.props.Closed && o.props.Points.length > 2 && dist(p3(o.props.Points[0]), p3(o.props.Points.at(-1))) < 1e-9) {
      doc.setProp(o.name, 'Points', o.props.Points.slice(0, -1)); fixes.push('Points: closing point repeated');
    }
    if (fixes.length) out.push({ name: o.name, fixes });
  }
  return out;
}

// ───────────────────────── flip dimension

/** Puts a dimension's text on the other side: the dimension line is mirrored across the measured points. */
export function flipDimensions(doc, names) {
  const done = [];
  for (const n of names) {
    const o = doc.get(n); if (!o) continue;
    const p = o.props;
    if (o.type === 'draft.dimension') {
      const a = p3(p.Start); const b = p3(p.End); const d = vnorm(vsub(b, a));
      const v = vsub(p3(p.Dimline), a);
      const along = vscale(d, vdot(v, d));
      doc.setProp(n, 'Dimline', vadd(a, vsub(along, vsub(v, along))));
    } else if (o.type === 'draft.radialDimension') doc.setProp(n, 'Angle', (p.Angle + 180) % 360);
    else if (o.type === 'draft.angularDimension') { doc.setProp(n, 'Normal', vscale(p3(p.Normal), -1)); doc.setProp(n, 'FirstAngle', -p.LastAngle); doc.setProp(n, 'LastAngle', -p.FirstAngle); }
    else continue;
    done.push(n);
  }
  return done;
}

// ───────────────────────── add and remove points

/** Adds a point (world) to a wire on its nearest segment (or after the nearest end). */
export function addPointToWire(doc, name, point) {
  const o = wireObj(doc, name);
  const f = frameOfObj(o);
  const q = toLocal(f, p3(point));
  const pts = o.props.Points.map(p3);
  let best = { i: pts.length, d: dist(q, pts.at(-1)) };
  if (dist(q, pts[0]) < best.d) best = { i: 0, d: dist(q, pts[0]) };
  const segs = o.props.Closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segs; i++) {
    const a = pts[i]; const b = pts[(i + 1) % pts.length]; const ab = vsub(b, a); const l2 = vdot(ab, ab);
    const t = l2 > 0 ? vdot(vsub(q, a), ab) / l2 : 0;
    if (t <= 0 || t >= 1) continue;
    const d = dist(q, vadd(a, vscale(ab, t)));
    if (d < best.d) best = { i: i + 1, d };
  }
  pts.splice(best.i, 0, q);
  doc.setProp(name, 'Points', pts);
  return best.i;
}

/** Removes a wire point: by index, or the one nearest a world point. Two points always stay. */
export function removePointFromWire(doc, name, which) {
  const o = wireObj(doc, name);
  const pts = o.props.Points.map(p3);
  if (pts.length <= 2) throw codeError('badValue', 'a wire needs two points');
  let i = which;
  if (Array.isArray(which)) { const q = toLocal(frameOfObj(o), p3(which)); i = pts.reduce((bi, p, k) => (dist(p, q) < dist(pts[bi], q) ? k : bi), 0); }
  i = Math.max(0, Math.min(pts.length - 1, Number(i) | 0));
  pts.splice(i, 1);
  doc.setProp(name, 'Points', pts);
  return i;
}

// ───────────────────────── annotation styles

export const ANNOTATION_STYLE_KEYS = ['FontSize', 'FontName', 'ArrowSize', 'ArrowType', 'Decimals', 'Unit', 'ShowUnit', 'LineColor'];
const ANNOTATION_TYPES = new Set(['draft.text', 'draft.dimension', 'draft.radialDimension', 'draft.angularDimension', 'draft.label']);
export const isAnnotation = (doc, n) => ANNOTATION_TYPES.has(doc.get(n)?.type);

/** The document's named annotation styles: { name: { FontSize, ArrowSize, … } }. */
export const annotationStyles = (doc) => ({ ...(doc.meta.annotationStyles ?? {}) });

/** Adds or replaces a named style. */
export function saveAnnotationStyle(doc, name, style) {
  const key = String(name ?? '').trim();
  if (!key) throw codeError('badValue', 'style name');
  const clean = Object.fromEntries(ANNOTATION_STYLE_KEYS.filter((k) => style[k] !== undefined && style[k] !== '').map((k) => [k, style[k]]));
  doc.meta.annotationStyles = { ...(doc.meta.annotationStyles ?? {}), [key]: clean };
  doc.touchUndo?.('annotation style');
  return key;
}

/** Removes a named style (objects keep their values). */
export function deleteAnnotationStyle(doc, name) {
  const all = { ...(doc.meta.annotationStyles ?? {}) }; delete all[name]; doc.meta.annotationStyles = all;
}

/** Gives annotations a named style: the values their type has, and the style's name. */
export function applyAnnotationStyle(doc, names, styleName) {
  const style = doc.meta.annotationStyles?.[styleName];
  if (!style) throw codeError('badValue', `no style ${styleName}`);
  const done = [];
  for (const n of names) {
    const o = doc.get(n); if (!o || !ANNOTATION_TYPES.has(o.type)) continue;
    const def = typeOf(o.type);
    for (const [k, v] of Object.entries(style)) {
      if (k === 'LineColor') doc.setView(n, 'LineColor', v);
      else if (def.propMap.has(k)) doc.setProp(n, k, v);
    }
    if (def.propMap.has('AnnotationStyle')) doc.setProp(n, 'AnnotationStyle', styleName);
    done.push(n);
  }
  return done;
}

// ───────────────────────── layers, active layer, construction mode, default style

export const CONSTRUCTION_LABEL = 'Construction';
export const CONSTRUCTION_COLOR = '#2e6fd8';
export const layersOf = (doc) => doc.ofType('draft.layer');

/** Makes a new layer (empty) and returns its name. */
export function addLayer(doc, label, style = {}) {
  return doc.addObject('draft.layer', { label: doc.uniqueLabel(label || 'Layer'), props: { Group: [], ...style } }).name;
}

/** Moves objects into a layer or group (out of the other layers and groups they were in). */
export function moveToGroup(doc, names, group) {
  const g = doc.get(group);
  if (!g || !Array.isArray(g.props.Group)) throw codeError('badValue', `${group} is not a group`);
  const moving = names.filter((n) => n !== group && doc.get(n));
  for (const o of doc.list()) if (o.name !== group && Array.isArray(o.props.Group) && o.props.Group.some((n) => moving.includes(n))) doc.setProp(o.name, 'Group', o.props.Group.filter((n) => !moving.includes(n)));
  doc.setProp(group, 'Group', [...g.props.Group.filter((n) => !moving.includes(n)), ...moving]);
  return moving;
}

/** Changes layers: rows [{ name, Visibility, LineColor, ShapeColor, LineWidth, Transparency, label }]. */
export function updateLayers(doc, rows) {
  for (const r of rows) {
    const o = doc.get(r.name); if (o?.type !== 'draft.layer') continue;
    for (const k of ['LineColor', 'ShapeColor', 'LineWidth', 'Transparency', 'DrawStyle']) if (r[k] !== undefined && r[k] !== o.props[k]) doc.setProp(r.name, k, r[k]);
    if (r.Visibility !== undefined && Boolean(r.Visibility) !== (o.view.Visibility !== false)) {
      doc.setView(r.name, 'Visibility', Boolean(r.Visibility));
      for (const m of o.props.Group ?? []) if (doc.get(m)) doc.setView(m, 'Visibility', Boolean(r.Visibility));
    }
    if (r.label && r.label !== o.label) doc.setLabel?.(r.name, r.label);
  }
}

/** The layer new draft objects go into (null: none). */
export const activeLayer = (doc) => (doc.get(doc.meta.activeLayer ?? '')?.type === 'draft.layer' ? doc.meta.activeLayer : null);
export function setActiveLayer(doc, name) { doc.meta.activeLayer = name && doc.get(name)?.type === 'draft.layer' ? name : null; return doc.meta.activeLayer; }

/** Construction mode: new draft objects go to the construction layer and are drawn in its colour. */
export const constructionMode = (doc) => Boolean(doc?.meta?.constructionMode);
export function setConstructionMode(doc, on) { doc.meta.constructionMode = Boolean(on); return doc.meta.constructionMode; }

/** The construction layer (made when missing). */
export function constructionLayer(doc) {
  const found = layersOf(doc).find((o) => o.props.Construction || o.label === CONSTRUCTION_LABEL);
  if (found) return found.name;
  const o = doc.addObject('draft.layer', { label: CONSTRUCTION_LABEL, props: { Group: [], LineColor: CONSTRUCTION_COLOR, DrawStyle: 'Dashed', LineWidth: 1.5 } });
  o.props.Construction = true;
  return o.name;
}

export const DEFAULT_STYLE_KEYS = ['LineColor', 'LineWidth', 'ShapeColor', 'PointColor', 'PointSize', 'Transparency', 'DrawStyle'];
/** The style new draft objects take (set style): { LineColor, LineWidth, ShapeColor, … } or null. */
export const defaultStyle = (doc) => doc?.meta?.draftStyle ?? null;
export function setDefaultStyle(doc, style) {
  const clean = style ? Object.fromEntries(DEFAULT_STYLE_KEYS.filter((k) => style[k] !== undefined && style[k] !== '' && style[k] !== null).map((k) => [k, style[k]])) : null;
  doc.meta.draftStyle = clean && Object.keys(clean).length ? clean : null;
  return doc.meta.draftStyle;
}

// ───────────────────────── slope, annotation scale

/**
 * Gives a wire a slope (percent: rise per 100 run): each point's height (local Z) becomes the rise from the first
 * point along the wire's plan length, so a straight line climbs evenly. Returns the new end height.
 */
export function setSlope(doc, name, percent) {
  const o = wireObj(doc, name);
  const pts = o.props.Points.map(p3);
  const k = (Number(percent) || 0) / 100;
  let run = 0; const z0 = pts[0][2];
  const out = pts.map((q, i) => { if (i > 0) run += Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]); return [q[0], q[1], z0 + k * run]; });
  doc.setProp(name, 'Points', out);
  return out.at(-1)[2];
}

/** The annotation scale: sizes of new texts, dimensions and labels are multiplied by it (1 = as set). */
export const annotationScale = (doc) => (Number(doc?.meta?.annotationScale) > 0 ? Number(doc.meta.annotationScale) : 1);
export function setAnnotationScale(doc, scale) { const v = Number(scale); doc.meta.annotationScale = v > 0 && v !== 1 ? v : null; return annotationScale(doc); }
const SCALED_KEYS = ['FontSize', 'ArrowSize', 'TextSize', 'Size'];

const NO_DEFAULTS = new Set(['draft.layer', 'draft.workingPlaneProxy']);
/** What a new draft object gets: the default style, construction colour and layer, or the active layer. */
export function onNewDraftObject(obj, doc) {
  if (NO_DEFAULTS.has(obj.type) || !doc?.meta) return;
  const style = defaultStyle(doc);
  if (style) for (const [k, v] of Object.entries(style)) obj.view[k] = v;
  const scale = annotationScale(doc);
  if (scale !== 1 && ANNOTATION_TYPES.has(obj.type)) for (const k of SCALED_KEYS) if (typeof obj.props[k] === 'number') obj.props[k] *= scale;
  let layer = null;
  if (constructionMode(doc)) { layer = constructionLayer(doc); obj.view.LineColor = CONSTRUCTION_COLOR; obj.view.DrawStyle = 'Dashed'; }
  else layer = activeLayer(doc);
  if (layer && layer !== obj.name) {
    const l = doc.get(layer);
    if (!l.props.Group.includes(obj.name)) { l.props.Group = [...l.props.Group, obj.name]; doc.state.set(layer, 'touched'); }
  }
}

// Every draft type (also those other workbenches add later through this module's import order) runs the hook.
for (const [id, def] of TYPES) {
  if (!id.startsWith('draft.') || def.draftDefaults) continue;
  const prev = def.onCreate;
  def.onCreate = (obj, doc) => { prev?.(obj, doc); onNewDraftObject(obj, doc); };
  def.draftDefaults = true;
}

// ───────────────────────── groups

/** A new plain group holding `names`; returns its name. */
export function addGroup(doc, label, names = []) {
  const g = doc.addObject('app.group', { label: doc.uniqueLabel(label || 'Group'), props: { Group: [] } }).name;
  if (names.length) moveToGroup(doc, names, g);
  return g;
}
export const groupsOf = (doc) => doc.list().filter((o) => Array.isArray(o.props.Group) && (o.type === 'draft.layer' || o.type === 'app.group' || typeOf(o.type)?.group));

// ───────────────────────── named views and the working-plane history

/** A working-plane proxy that also keeps a camera (a named view); `camera` from the 3D view. */
export function addNamedView(doc, label, camera = null) {
  const wp = workingPlane(doc);
  const o = doc.addObject('draft.workingPlaneProxy', { label: doc.uniqueLabel(label || 'View'), props: { Placement: placementFromFrame(wp) } });
  o.props.View = camera ? JSON.parse(JSON.stringify(camera)) : null;
  return o.name;
}

/** Sets the working plane and remembers the one before (wpPrevious goes back). */
export function changeWorkingPlane(doc, plane) {
  const before = workingPlane(doc);
  const hist = [...(doc.meta.workingPlaneHistory ?? []), before].slice(-20);
  const now = setWorkingPlane(doc, plane);
  doc.meta.workingPlaneHistory = hist;
  return now;
}

/** Goes back to the previous working plane (null when there is none). */
export function previousWorkingPlane(doc) {
  const hist = [...(doc.meta.workingPlaneHistory ?? [])];
  const prev = hist.pop();
  if (!prev) return null;
  doc.meta.workingPlaneHistory = hist;
  return setWorkingPlane(doc, prev);
}

/** A working plane facing the camera through the origin (view direction from the 3D view's camera state). */
export function viewWorkingPlane(camera, origin = [0, 0, 0]) {
  const normal = vnorm(p3(camera?.dir ?? [0, 0, 1]));
  const up = vnorm(p3(camera?.up ?? [0, 1, 0]));
  let xDir = vcross(up, normal); if (vlen(xDir) < 1e-9) xDir = Math.abs(normal[2]) < 0.9 ? vcross([0, 0, 1], normal) : [1, 0, 0];
  return { origin: p3(origin), xDir: vnorm(xDir), normal };
}

void inverse; void D2R; void combine;
