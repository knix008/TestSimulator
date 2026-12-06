// Draft editing operations on a document (no UI): move, rotate, scale, offset, mirror, stretch, join, split,
// upgrade, downgrade, wire ↔ B-spline, draft ↔ sketch, 2D fillet, style and working plane. Each changes the
// document in place and returns the names it made or changed; the commands (draft.js) wrap each in one undo
// step and ask for their values with a form.
import { typeOf, cloneValue } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { compose, normalizePlacement, placementFromFrame, applyPoint, applyVector, inverse, frameOf, rotationMatrix } from '../core/placement.js';
import { regularPolygon } from '../core/geom.js';
import { createSketchGeometry, addLine, addCircle, addArc, arcThrough, addRectangle, polyline, newSketchId, byId } from '../cad/sketch.js';
import { addSpline, addEllipse } from '../cad/sketchtools.js';
import { STANDARD_PLANES, faceFrame } from './sketcher.js';
import { cleanPoints, chainPolylines, bulgeMid, dist, p3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, D2R, WORKING_PLANES } from './draft-geom.js';

/** Draft types whose outline is a list of points. */
export const POINT_TYPES = new Set(['draft.wire', 'draft.bspline', 'draft.bezcurve']);
/** Vector properties of placement-less annotations that are positions in space. */
const POSITION_PROPS = ['Start', 'End', 'Dimline', 'Center', 'TargetPoint'];

const hasPlacement = (obj) => Boolean(typeOf(obj.type)?.propMap.has('Placement'));

/** A copy of an object (same type, properties and look; a new name and label). */
export function copyObject(doc, name) {
  const o = doc.get(name);
  if (!o) throw codeError('missingInput', name);
  const c = doc.addObject(o.type, { props: cloneValue(o.props), view: cloneValue(o.view), label: doc.uniqueLabel(o.label) });
  return c.name;
}

/** Applies a rigid placement change T (applied after the object's own placement) to an object. */
function transformObject(doc, name, T) {
  const o = doc.get(name);
  if (hasPlacement(o)) doc.setProp(name, 'Placement', compose(T, normalizePlacement(o.props.Placement)));
  for (const k of POSITION_PROPS) {
    if (k === 'Center' && hasPlacement(o)) continue;
    const d = typeOf(o.type)?.propMap.get(k);
    if (d?.kind === 'vector') doc.setProp(name, k, applyPoint(T, o.props[k]));
  }
  // Directions follow the rotation.
  for (const k of ['Normal', 'Axis', 'Direction', 'Projection']) {
    const d = typeOf(o.type)?.propMap.get(k);
    if (d?.kind === 'vector' && !hasPlacement(o) && vlen(o.props[k]) > 1e-12) doc.setProp(name, k, applyVector(T, o.props[k]));
  }
}

const targets = (doc, names, copy) => names.filter((n) => doc.get(n)).map((n) => (copy ? copyObject(doc, n) : n));

/** Moves objects by a vector (copies of them with `copy`). */
export function moveObjects(doc, names, vector, { copy = false } = {}) {
  const list = targets(doc, names, copy);
  const T = { base: p3(vector), axis: [0, 0, 1], angle: 0 };
  for (const n of list) transformObject(doc, n, T);
  return list;
}

/** The placement of a rotation by `angle` degrees about an axis through `center`. */
export function rotationAbout(center, axis, angle) {
  const r = rotationMatrix(axis, angle);
  const c = p3(center);
  const rc = [r[0] * c[0] + r[1] * c[1] + r[2] * c[2], r[3] * c[0] + r[4] * c[1] + r[5] * c[2], r[6] * c[0] + r[7] * c[1] + r[8] * c[2]];
  return normalizePlacement({ base: vsub(c, rc), axis, angle });
}

export function rotateObjects(doc, names, { center = [0, 0, 0], axis = [0, 0, 1], angle = 90, copy = false } = {}) {
  const list = targets(doc, names, copy);
  const T = rotationAbout(center, axis, angle);
  for (const n of list) transformObject(doc, n, T);
  return list;
}

/** Scales objects about a centre: draft objects change their sizes, others get a scaled clone. */
export function scaleObjects(doc, names, { factor = 2, center = [0, 0, 0], copy = false } = {}) {
  const k = Number(factor);
  if (!(Math.abs(k) > 1e-12)) throw codeError('badValue', 'factor 0');
  const c = p3(center);
  const sp = (q) => vadd(c, vscale(vsub(q, c), k));
  const out = [];
  for (const name0 of names) {
    const o0 = doc.get(name0);
    if (!o0) continue;
    if (!o0.type.startsWith('draft.') || ['draft.array', 'draft.pathArray', 'draft.pointArray', 'draft.mirror', 'draft.facebinder', 'draft.shape2DView', 'draft.layer', 'draft.hatch'].includes(o0.type)) {
      // A scaled clone: scaled about the origin by the clone, then moved so the centre stays put.
      const cl = doc.addObject('draft.clone', { props: { Objects: [name0], Scale: [k, k, k], Placement: { base: vscale(c, 1 - k), axis: [0, 0, 1], angle: 0 } }, label: doc.uniqueLabel(`${o0.label} (scaled)`) });
      out.push(cl.name);
      continue;
    }
    const name = copy ? copyObject(doc, name0) : name0;
    const o = doc.get(name); const p = o.props;
    const set = (key, v) => doc.setProp(name, key, v);
    const mul = (...keys) => { for (const key of keys) if (key in p) set(key, p[key] * k); };
    if (hasPlacement(o)) { const pl = normalizePlacement(p.Placement); set('Placement', { ...pl, base: sp(pl.base) }); }
    switch (o.type) {
      case 'draft.wire': case 'draft.bspline': case 'draft.bezcurve': set('Points', p.Points.map((q) => vscale(q, k))); mul('FilletRadius', 'ChamferSize'); break;
      case 'draft.circle': mul('Radius'); break;
      case 'draft.ellipse': mul('MajorRadius', 'MinorRadius'); break;
      case 'draft.rectangle': mul('Length', 'Height', 'FilletRadius', 'ChamferSize'); break;
      case 'draft.polygon': mul('Radius', 'FilletRadius', 'ChamferSize'); break;
      case 'draft.point': mul('X', 'Y', 'Z'); break;
      case 'draft.shapeString': mul('Size', 'Tracking'); break;
      case 'draft.text': mul('FontSize'); break;
      case 'draft.label': set('TargetPoint', sp(p.TargetPoint)); mul('StraightDistance'); break;
      case 'draft.dimension': for (const key of ['Start', 'End', 'Dimline']) set(key, sp(p[key])); break;
      case 'draft.radialDimension': set('Center', sp(p.Center)); mul('Radius'); break;
      case 'draft.angularDimension': set('Center', sp(p.Center)); mul('Radius'); break;
      case 'draft.clone': set('Scale', p.Scale.map((v) => v * k)); break;
      default: break;
    }
    out.push(name);
  }
  return out;
}

/** A polyline (local XY) moved sideways by d: outwards for a closed counter-clockwise one, to the right for an open one. */
export function offsetPolyline(points, d, closed) {
  const pts = cleanPoints(points, closed);
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const a = pts[i]; const b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const sign = closed && area < 0 ? -1 : 1;
  const segs = closed ? n : n - 1;
  const lines = [];
  for (let i = 0; i < segs; i++) {
    const a = pts[i]; const b = pts[(i + 1) % n];
    const t = vnorm(vsub(b, a));
    const nn = vscale([t[1], -t[0], 0], d * sign);
    lines.push([vadd(a, nn), vadd(b, nn), t]);
  }
  const meet = (L1, L2) => {
    const [a, , t1] = L1; const [c, , t2] = L2;
    const den = t1[0] * t2[1] - t1[1] * t2[0];
    if (Math.abs(den) < 1e-12) return L1[1];
    const s = ((c[0] - a[0]) * t2[1] - (c[1] - a[1]) * t2[0]) / den;
    return [a[0] + t1[0] * s, a[1] + t1[1] * s, a[2]];
  };
  const out = [];
  for (let i = 0; i < n; i++) {
    if (!closed && i === 0) { out.push(lines[0][0]); continue; }
    if (!closed && i === n - 1) { out.push(lines[segs - 1][1]); continue; }
    out.push(meet(lines[(i - 1 + segs) % segs], lines[i % segs]));
  }
  return out;
}

/** Offsets a draft object by `distance` (outwards for closed shapes); with `copy` a new object, else in place. */
export function offsetObject(doc, name0, distance, { copy = true } = {}) {
  const o0 = doc.get(name0);
  if (!o0) throw codeError('missingInput', name0);
  const d = Number(distance);
  const supported = ['draft.circle', 'draft.rectangle', 'draft.polygon', 'draft.wire', 'draft.ellipse', 'draft.bspline'];
  if (!supported.includes(o0.type)) {
    if (typeOf('part.offset2d')) return doc.addObject('part.offset2d', { props: { Source: name0, Value: d } }).name;
    throw codeError('badValue', 'this object cannot be offset');
  }
  const name = copy ? copyObject(doc, name0) : name0;
  const o = doc.get(name); const p = o.props;
  if (o.type === 'draft.circle') { if (p.Radius + d <= 0) throw codeError('badValue', 'radius'); doc.setProp(name, 'Radius', p.Radius + d); }
  else if (o.type === 'draft.ellipse') { doc.setProp(name, 'MajorRadius', p.MajorRadius + d); doc.setProp(name, 'MinorRadius', p.MinorRadius + d); }
  else if (o.type === 'draft.polygon') doc.setProp(name, 'Radius', p.Radius + (p.DrawMode === 'circumscribed' ? d : d / Math.cos(Math.PI / p.FacesNumber)));
  else if (o.type === 'draft.rectangle') {
    if (p.Length + 2 * d <= 0 || p.Height + 2 * d <= 0) throw codeError('badValue', 'size');
    const pl = normalizePlacement(p.Placement); const f = frameOf(pl);
    doc.setProp(name, 'Placement', { ...pl, base: vsub(pl.base, vadd(vscale(f.xDir, d), vscale(f.yDir, d))) });
    doc.setProp(name, 'Length', p.Length + 2 * d); doc.setProp(name, 'Height', p.Height + 2 * d);
  } else doc.setProp(name, 'Points', offsetPolyline(p.Points, d, p.Closed));
  return name;
}

/** Mirrored copies (draft.mirror objects) of objects across a plane. */
export function mirrorObjects(doc, names, { base = [0, 0, 0], normal = [1, 0, 0] } = {}) {
  return names.filter((n) => doc.get(n)).map((n) => doc.addObject('draft.mirror', { props: { Source: n, Base: p3(base), Normal: p3(normal) }, label: doc.uniqueLabel(`${doc.get(n).label} (mirror)`) }).name);
}

const inside = (q, lo, hi) => [0, 1, 2].every((i) => q[i] >= Math.min(lo[i], hi[i]) - 1e-9 && q[i] <= Math.max(lo[i], hi[i]) + 1e-9);

/** Moves the points of wires inside a box by a vector; objects whose base point is inside move whole. */
export function stretchObjects(doc, names, { min, max, vector }) {
  const v = p3(vector); const out = [];
  for (const name0 of names) {
    let name = name0;
    let o = doc.get(name);
    if (!o) continue;
    if (o.type === 'draft.rectangle') {
      const pl = normalizePlacement(o.props.Placement);
      const local = [[0, 0, 0], [o.props.Length, 0, 0], [o.props.Length, o.props.Height, 0], [0, o.props.Height, 0]];
      const n = local.filter((q) => inside(applyPoint(pl, q), min, max)).length;
      if (n === 0) continue;
      if (n === 4) { moveObjects(doc, [name], v); out.push(name); continue; }
      // Partly inside: becomes a closed wire through its corners, then stretched as one.
      const w = doc.addObject('draft.wire', { props: { Points: local, Closed: true, MakeFace: o.props.MakeFace, FilletRadius: o.props.FilletRadius, ChamferSize: o.props.ChamferSize, Placement: pl }, view: cloneValue(o.view), label: o.label });
      doc.removeObjects([name]);
      name = w.name; o = w;
    }
    if (POINT_TYPES.has(o.type)) {
      const pl = normalizePlacement(o.props.Placement);
      const lv = applyVector(inverse(pl), v);
      let moved = 0;
      const pts = o.props.Points.map((q) => { if (inside(applyPoint(pl, q), min, max)) { moved++; return vadd(q, lv); } return q; });
      if (moved) { doc.setProp(name, 'Points', pts); out.push(name); }
      continue;
    }
    if (hasPlacement(o)) {
      if (inside(normalizePlacement(o.props.Placement).base, min, max)) { moveObjects(doc, [name], v); out.push(name); }
      continue;
    }
    let moved = false;
    for (const k of POSITION_PROPS) if (Array.isArray(o.props[k]) && inside(o.props[k], min, max)) { doc.setProp(name, k, vadd(o.props[k], v)); moved = true; }
    if (moved) out.push(name);
  }
  return out;
}

/** World points of a point-list object. */
export const worldPoints = (o) => { const pl = normalizePlacement(o.props.Placement); return o.props.Points.map((q) => applyPoint(pl, q)); };

/** Joins connected draft wires into as few wires as possible (the originals are removed). */
export function joinWires(doc, names) {
  const wires = names.map((n) => doc.get(n)).filter((o) => o?.type === 'draft.wire');
  if (wires.length < 2) throw codeError('badValue', 'two wires needed');
  const pl = normalizePlacement(wires[0].props.Placement);
  const inv = inverse(pl);
  const chains = chainPolylines(wires.map((w) => cleanPoints(worldPoints(w), w.props.Closed).concat(w.props.Closed ? [worldPoints(w)[0]] : [])), 1e-6);
  if (chains.length === wires.length) return [];
  const view = cloneValue(wires[0].view); const label = wires[0].label;
  doc.removeObjects(wires.map((w) => w.name));
  return chains.map((c) => {
    const closed = c.length > 3 && dist(c[0], c[c.length - 1]) < 1e-6;
    const pts = (closed ? c.slice(0, -1) : c).map((q) => applyPoint(inv, q));
    return doc.addObject('draft.wire', { props: { Points: pts, Closed: closed, MakeFace: closed, Placement: pl }, view, label: doc.uniqueLabel(label) }).name;
  });
}

/** Splits a wire at the point of index `index` (an open wire becomes two, a closed one opens there). */
export function splitWire(doc, name, index) {
  const o = doc.get(name);
  if (o?.type !== 'draft.wire') throw codeError('badValue', 'a wire is needed');
  const pts = cleanPoints(o.props.Points, o.props.Closed);
  const i = Math.round(index);
  if (o.props.Closed) {
    if (i < 0 || i >= pts.length) throw codeError('badValue', 'point index');
    const open = [...pts.slice(i), ...pts.slice(0, i), pts[i]];
    doc.setProp(name, 'Closed', false); doc.setProp(name, 'MakeFace', false); doc.setProp(name, 'Points', open); doc.setProp(name, 'Bulges', []);
    return [name];
  }
  if (i <= 0 || i >= pts.length - 1) throw codeError('badValue', 'point index');
  const b = copyObject(doc, name);
  doc.setProp(name, 'Points', pts.slice(0, i + 1)); doc.setProp(name, 'Bulges', (o.props.Bulges ?? []).slice(0, i));
  doc.setProp(b, 'Points', pts.slice(i)); doc.setProp(b, 'Bulges', (o.props.Bulges ?? []).slice(i));
  return [name, b];
}

const CLOSED_TYPES = new Set(['draft.wire', 'draft.bspline', 'draft.bezcurve', 'draft.circle', 'draft.ellipse', 'draft.rectangle', 'draft.polygon', 'draft.shapeString']);
const isClosedOutline = (o) => (['draft.wire', 'draft.bspline'].includes(o.type) ? o.props.Closed : o.type === 'draft.circle' ? Math.abs((o.props.LastAngle - o.props.FirstAngle) % 360) < 1e-9 : CLOSED_TYPES.has(o.type));
const faceCount = (doc, name) => { try { return doc.results.get(name)?.shape?.faces?.length ?? 0; } catch { return 0; } };

/**
 * One step up: connected wires join, an open wire closes, a closed outline gets its face, several faces fuse.
 * Returns { action, names }.
 */
export function upgrade(doc, names) {
  const objs = names.map((n) => doc.get(n)).filter(Boolean);
  const wires = objs.filter((o) => o.type === 'draft.wire');
  if (wires.length >= 2) { const made = joinWires(doc, wires.map((w) => w.name)); if (made.length) return { action: 'join', names: made }; }
  if (objs.length === 1) {
    const o = objs[0];
    if (['draft.wire', 'draft.bspline'].includes(o.type) && !o.props.Closed && cleanPoints(o.props.Points).length >= 3) {
      const pts = cleanPoints(o.props.Points);
      if (dist(pts[0], pts[pts.length - 1]) < 1e-9) doc.setProp(o.name, 'Points', pts.slice(0, -1));
      doc.setProp(o.name, 'Closed', true); doc.setProp(o.name, 'MakeFace', true);
      return { action: 'close', names: [o.name] };
    }
    if (isClosedOutline(o) && o.type !== 'draft.shapeString' && 'MakeFace' in o.props && !o.props.MakeFace) { doc.setProp(o.name, 'MakeFace', true); return { action: 'face', names: [o.name] }; }
  }
  const withFaces = objs.filter((o) => faceCount(doc, o.name) > 0);
  if (withFaces.length >= 2) {
    const c = doc.addObject('draft.clone', { props: { Objects: withFaces.map((o) => o.name), Fuse: true }, label: doc.uniqueLabel('Union') });
    for (const o of withFaces) doc.setView(o.name, 'Visibility', false);
    return { action: 'fuse', names: [c.name] };
  }
  return { action: null, names: [] };
}

/** One step down: a face loses its fill, a wire breaks into its segments, a body splits into its faces. */
export function downgrade(doc, names) {
  const objs = names.map((n) => doc.get(n)).filter(Boolean);
  if (objs.length !== 1) return { action: null, names: [] };
  const o = objs[0];
  if (CLOSED_TYPES.has(o.type) && 'MakeFace' in o.props && o.props.MakeFace && isClosedOutline(o)) { doc.setProp(o.name, 'MakeFace', false); return { action: 'unface', names: [o.name] }; }
  if (o.type === 'draft.rectangle' || o.type === 'draft.polygon') {
    const p = o.props;
    const pts = o.type === 'draft.rectangle' ? [[0, 0, 0], [p.Length, 0, 0], [p.Length, p.Height, 0], [0, p.Height, 0]] : regularPolygon(p.DrawMode === 'circumscribed' ? p.Radius / Math.cos(Math.PI / p.FacesNumber) : p.Radius, p.FacesNumber);
    const w = doc.addObject('draft.wire', { props: { Points: pts, Closed: true, MakeFace: false, Placement: p.Placement }, view: cloneValue(o.view), label: o.label });
    doc.removeObjects([o.name]);
    return { action: 'wire', names: [w.name] };
  }
  if (o.type === 'draft.wire') {
    const pts = cleanPoints(o.props.Points, o.props.Closed);
    const segs = o.props.Closed ? pts.length : pts.length - 1;
    if (segs < 2) return { action: null, names: [] };
    const made = [];
    for (let i = 0; i < segs; i++) made.push(doc.addObject('draft.wire', { props: { Points: [pts[i], pts[(i + 1) % pts.length]], MakeFace: false, Placement: o.props.Placement, Bulges: [o.props.Bulges?.[i] ?? 0] }, view: cloneValue(o.view), label: doc.uniqueLabel(o.label) }).name);
    doc.removeObjects([o.name]);
    return { action: 'edges', names: made };
  }
  const n = faceCount(doc, o.name);
  if (n >= 2) {
    const made = [];
    for (let i = 1; i <= n; i++) made.push(doc.addObject('draft.facebinder', { props: { Faces: [{ obj: o.name, subs: [`Face${i}`] }] }, label: doc.uniqueLabel(`${o.label} face`) }).name);
    doc.setView(o.name, 'Visibility', false);
    return { action: 'faces', names: made };
  }
  return { action: null, names: [] };
}

/** Wires become B-splines and B-splines / Bézier curves become wires through the same points. */
export function wireToBSpline(doc, names) {
  const out = [];
  for (const n of names) {
    const o = doc.get(n);
    if (!o || !POINT_TYPES.has(o.type)) continue;
    const to = o.type === 'draft.wire' ? 'draft.bspline' : 'draft.wire';
    const pts = cleanPoints(o.props.Points, o.props.Closed);
    const c = doc.addObject(to, { props: { Points: pts, Closed: Boolean(o.props.Closed) && pts.length > 2, MakeFace: o.props.MakeFace, Placement: o.props.Placement }, view: cloneValue(o.view), label: doc.uniqueLabel(o.label) });
    doc.removeObjects([n]);
    out.push(c.name);
  }
  return out;
}

// ───────────────────────── draft ↔ sketch

/** The sketch geometry of draft objects drawn in one plane (their local XY). */
export function draftSketchGeometry(objs) {
  const g = createSketchGeometry();
  const point = (x, y) => { const id = newSketchId('p'); g.entities.push({ id, type: 'point', x, y }); return id; };
  for (const o of objs) {
    const p = o.props;
    if (o.type === 'draft.wire') {
      const pts = cleanPoints(p.Points, p.Closed);
      const ids = pts.map(([x, y]) => point(x, y));
      const segs = p.Closed ? pts.length : pts.length - 1;
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % pts.length; const bu = Number(p.Bulges?.[i]) || 0;
        if (Math.abs(bu) > 1e-12) arcThrough(g, pts[i], bulgeMid(pts[i], pts[j], bu), pts[j], { from: ids[i], to: ids[j] });
        else addLine(g, 0, 0, 0, 0, { from: ids[i], to: ids[j] });
      }
    } else if (o.type === 'draft.circle') {
      if (Math.abs((p.LastAngle - p.FirstAngle) % 360) < 1e-9) addCircle(g, 0, 0, p.Radius);
      else { let a1 = p.LastAngle; while (a1 <= p.FirstAngle) a1 += 360; addArc(g, 0, 0, p.Radius, p.FirstAngle * D2R, a1 * D2R); }
    } else if (o.type === 'draft.rectangle') addRectangle(g, 0, 0, p.Length, p.Height);
    else if (o.type === 'draft.polygon') {
      const r = p.DrawMode === 'circumscribed' ? p.Radius / Math.cos(Math.PI / p.FacesNumber) : p.Radius;
      const ids = regularPolygon(r, p.FacesNumber).map(([x, y]) => point(x, y));
      ids.forEach((id, i) => addLine(g, 0, 0, 0, 0, { from: id, to: ids[(i + 1) % ids.length] }));
    } else if (o.type === 'draft.ellipse') addEllipse(g, 0, 0, p.MajorRadius, p.MinorRadius, 0);
    else if (o.type === 'draft.bspline' || o.type === 'draft.bezcurve') addSpline(g, cleanPoints(p.Points, p.Closed).map(([x, y]) => [x, y]), { closed: Boolean(p.Closed) });
    else if (o.type === 'draft.point') point(p.X, p.Y);
  }
  return g;
}

/** Sketches of draft objects: one per plane the objects lie in. Returns the sketch names. */
export function draftToSketch(doc, names) {
  if (!typeOf('sketch')) throw codeError('badValue', 'no sketcher');
  const groups = new Map();
  for (const n of names) {
    const o = doc.get(n);
    if (!o?.type.startsWith('draft.') || !hasPlacement(o)) continue;
    const key = JSON.stringify(normalizePlacement(o.props.Placement));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  }
  const out = [];
  for (const [key, objs] of groups) {
    const g = draftSketchGeometry(objs);
    const s = doc.addObject('sketch', { props: { MapMode: 'Deactivated', Placement: JSON.parse(key), Geometry: g } });
    out.push(s.name);
  }
  return out;
}

/** Where a sketch lies (its built placement, else its map mode on a standard plane, else its own placement). */
function sketchPlacementOf(doc, s) {
  const r = doc.results.get(s.name);
  if (r?.placement) return normalizePlacement(r.placement);
  const mode = s.props.MapMode;
  if (STANDARD_PLANES[mode]) return compose(placementFromFrame(STANDARD_PLANES[mode]), normalizePlacement(s.props.AttachmentOffset));
  return normalizePlacement(s.props.Placement);
}

/** Draft objects of a sketch's curves (lines → wires, circles and arcs → circles, splines → B-splines …). */
export function sketchToDraft(doc, names) {
  const out = [];
  for (const n of names) {
    const s = doc.get(n);
    if (s?.type !== 'sketch') continue;
    const g = s.props.Geometry ?? createSketchGeometry();
    const P = sketchPlacementOf(doc, s);
    const at = (x, y, angle = 0) => compose(P, { base: [x, y, 0], axis: [0, 0, 1], angle });
    const pt = (id) => { const q = byId(g, id); return [q.x, q.y, 0]; };
    const used = new Set();
    for (const e of g.entities) for (const k of ['p1', 'p2', 'c', 'pc']) if (e[k]) used.add(e[k]);
    for (const e of g.entities) if (e.type === 'spline') for (const id of e.pts) used.add(id);
    for (const e of g.entities) {
      if (e.construction) continue;
      let made = null;
      if (e.type === 'line') made = doc.addObject('draft.wire', { props: { Points: [pt(e.p1), pt(e.p2)], MakeFace: false, Placement: P } });
      else if (e.type === 'circle') { const c = pt(e.c); made = doc.addObject('draft.circle', { props: { Radius: e.r, Placement: at(c[0], c[1]) } }); }
      else if (e.type === 'arc') {
        const c = pt(e.c); const a = pt(e.p1); const b = pt(e.p2);
        const a0 = Math.atan2(a[1] - c[1], a[0] - c[0]) / D2R; const a1 = Math.atan2(b[1] - c[1], b[0] - c[0]) / D2R;
        made = doc.addObject('draft.circle', { props: { Radius: dist(a, c), FirstAngle: a0, LastAngle: a1, MakeFace: false, Placement: at(c[0], c[1]) } });
      } else if (e.type === 'ellipse') { const c = pt(e.c); made = doc.addObject('draft.ellipse', { props: { MajorRadius: e.rx, MinorRadius: e.ry, Placement: at(c[0], c[1], ((e.rot ?? 0) / D2R)) } }); }
      else if (e.type === 'spline') {
        const closed = e.pts.length > 2 && e.pts[0] === e.pts[e.pts.length - 1];
        const ids = closed ? e.pts.slice(0, -1) : e.pts;
        made = doc.addObject('draft.bspline', { props: { Points: ids.map(pt), Closed: closed, MakeFace: closed, Placement: P } });
      } else if (e.type === 'point') {
        if (e.origin || used.has(e.id)) continue;
        made = doc.addObject('draft.point', { props: { X: e.x, Y: e.y, Placement: P } });
      } else if (e.type !== 'text') {
        let pts = [];
        try { pts = polyline(g, e, undefined, 96); } catch { pts = []; }
        if (pts.length >= 2) made = doc.addObject('draft.wire', { props: { Points: pts.map(([x, y]) => [x, y, 0]), MakeFace: false, Placement: P } });
      }
      if (made) out.push(made.name);
    }
  }
  return out;
}

// ───────────────────────── 2D fillet between two lines

/** Ends of a two-point wire (or the first and last point of a longer one) in world coordinates. */
const lineEnds = (o) => { const w = worldPoints(o); return [w[0], w[w.length - 1]]; };

/** A rounded corner between two lines: one wire far end → corner → far end with the fillet radius. */
export function filletLines(doc, a, b, radius, { deleteOriginals = true } = {}) {
  const A = doc.get(a); const B = doc.get(b);
  if (A?.type !== 'draft.wire' || B?.type !== 'draft.wire') throw codeError('badValue', 'two wires needed');
  const [a0, a1] = lineEnds(A); const [b0, b1] = lineEnds(B);
  const d1 = vnorm(vsub(a1, a0)); const d2 = vnorm(vsub(b1, b0));
  const bb = vdot(d1, d2);
  if (1 - Math.abs(bb) < 1e-9) throw codeError('badValue', 'parallel lines');
  const w = vsub(a0, b0); const s = (bb * vdot(d2, w) - vdot(d1, w)) / (1 - bb * bb);
  const C = vadd(a0, vscale(d1, s));
  const farA = dist(a0, C) > dist(a1, C) ? a0 : a1; const farB = dist(b0, C) > dist(b1, C) ? b0 : b1;
  const pl = normalizePlacement(A.props.Placement); const inv = inverse(pl);
  const made = doc.addObject('draft.wire', { props: { Points: [farA, C, farB].map((q) => applyPoint(inv, q)), FilletRadius: Number(radius) || 0, MakeFace: false, Placement: pl }, view: cloneValue(A.view), label: doc.uniqueLabel('Fillet') });
  if (deleteOriginals) doc.removeObjects([a, b]);
  return made.name;
}

// ───────────────────────── style, working plane

/** View style keys apply_style copies. */
export const STYLE_KEYS = ['LineColor', 'ShapeColor', 'LineWidth', 'PointColor', 'PointSize', 'Transparency', 'DisplayMode'];

export function applyStyle(doc, names, style) {
  for (const n of names) for (const k of STYLE_KEYS) if (style[k] !== undefined && style[k] !== null && style[k] !== '') doc.setView(n, k, style[k]);
  return names;
}

/** Sets the document's working plane: 'XY' | 'XZ' | 'YZ' or a frame { origin, xDir, normal }. */
export function setWorkingPlane(doc, plane) {
  const f = typeof plane === 'string' ? WORKING_PLANES[plane] : plane;
  if (!f?.normal) throw codeError('badValue', 'plane');
  doc.meta.workingPlane = { origin: p3(f.origin ?? [0, 0, 0]), xDir: p3(f.xDir ?? [1, 0, 0]), normal: vnorm(p3(f.normal)) };
  return doc.meta.workingPlane;
}

/** The frame of a picked face ({ obj, sub: 'FaceN' }) of a built object. */
export function faceWorkingPlane(doc, pick) {
  const shape = doc.results.get(pick?.obj)?.shape;
  const face = shape ? subElement(shape, pick.sub) : null;
  if (!face) throw codeError('noFace');
  return faceFrame(face);
}

void vcross;
