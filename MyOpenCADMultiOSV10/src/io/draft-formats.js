// 2D drawing formats of the Draft workbench: DXF (text, R12 or AC1015), DWG (through cad/dwg) and SVG.
//
// Import: the drawing's entities become draft objects (lines and polylines → wires with their bulge arcs,
// circles and arcs → circles, ellipses → ellipses, splines → B-splines, points → points, texts → texts,
// block inserts expanded); each drawing layer becomes a draft layer holding its objects.
// Export: the edges of the selected objects — lines, arcs and circles stay exact; connected lines and arcs in a
// plane parallel to XY become one polyline with bulges; other curves are written as fine polylines; 3D stays 3D.
// Annotations write their lines and texts. Layers are the objects' draft layers, else the objects' labels.
import { defineFormat, asText, asBytes } from './formats.js';
import { readDxf } from '../cad/dxf-read.js';
import { UNIT_MM, plainMtext } from '../cad/cad2d-import.js';
import { readDwg } from '../cad/dwg/read.js';
import { writeDwg } from '../cad/dwg/write.js';
import { curvePoint } from '../cad/nurbs-eval.js';
import { codeError } from '../core/document.js';
import { layerStyle } from '../wb/draft.js';
import { classifyEdge, edgesOf, bulgeOf, bulgeMid, circumcenter, dist, D2R, vnorm, vsub, vcross, vlen } from '../wb/draft-geom.js';

// ───────────────────────── colours

/** The first ten drawing colour indices (7 = black on white / white on black). */
const ACI = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 7: '#1a1a1a', 8: '#808080', 9: '#c0c0c0' };
export const aciColor = (i) => ACI[Math.abs(Number(i)) || 7] ?? '#1a1a1a';
/** The nearest of the first nine colour indices to a #rrggbb colour (dark greys and black → 7). */
export function nearestAci(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex ?? ''));
  if (!m) return 7;
  const rgb = [1, 2, 3].map((i) => parseInt(m[i], 16));
  if (Math.max(...rgb) < 64) return 7;
  let best = 7; let bd = Infinity;
  for (const [k, c] of Object.entries(ACI)) {
    const q = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const d = q.reduce((s, v, i) => s + (v - rgb[i]) ** 2, 0);
    if (d < bd) { bd = d; best = Number(k); }
  }
  return best;
}

// ───────────────────────── drawing model → items

const ID = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, z: 0 };
const ap = (m, p) => [m.a * p[0] + m.c * p[1] + m.e, m.b * p[0] + m.d * p[1] + m.f, (Number(p[2]) || 0) + m.z];
const cmp = (m, n) => ({ a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b, c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d, e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f, z: m.z + (n.z ?? 0) });
const det = (m) => m.a * m.d - m.b * m.c;

/**
 * The model-space entities of a drawing (the plain model of dxf-read.js / dwg/read.js) as flat items in drawing
 * units with inserts expanded: line · poly · circle · arc · ellipse · spline · point · text.
 */
export function drawingItems(model, { maxDepth = 8 } = {}) {
  const out = []; const skipped = {};
  const blockOf = (e) => (e.block !== undefined ? model.blocks.get(e.block) : [...model.blocks.values()].find((b) => b.name === e.blockName) ?? model.blocks.get(e.blockName));
  const walk = (entities, m, depth) => {
    for (const e of entities) {
      const layer = e.layerName ?? '0';
      const ocs = (e.extrusion?.[2] ?? 1) < 0 ? cmp(m, { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0, z: 0 }) : m;
      const k = Math.sqrt(Math.abs(det(m)));
      switch (e.name) {
        case 'LINE': out.push({ kind: 'line', a: ap(m, e.start), b: ap(m, e.end), layer }); break;
        case 'CIRCLE': out.push({ kind: 'circle', c: ap(ocs, e.center), r: e.radius * k, layer }); break;
        case 'ARC': {
          let a0 = e.startAngle; let a1 = e.endAngle; while (a1 <= a0) a1 += 2 * Math.PI;
          const c = ap(ocs, e.center);
          const at = (t) => ap(ocs, [e.center[0] + e.radius * Math.cos(t), e.center[1] + e.radius * Math.sin(t), e.center[2]]);
          let s = at(a0); let t = at(a1);
          if (det(ocs) < 0) [s, t] = [t, s];
          out.push({ kind: 'arc', c, r: e.radius * k, a0: Math.atan2(s[1] - c[1], s[0] - c[0]) / D2R, a1: Math.atan2(t[1] - c[1], t[0] - c[0]) / D2R, layer });
          break;
        }
        case 'LWPOLYLINE': case 'POLYLINE_2D': case 'POLYLINE_3D': {
          const three = e.name === 'POLYLINE_3D';
          const mm = three ? m : ocs;
          const verts = e.name === 'LWPOLYLINE' ? e.points.map((p, i) => ({ p: [p[0], p[1], e.elevation ?? 0], bulge: e.bulges?.[i] ?? 0 })) : (e.vertexList ?? []).map((v) => ({ p: three ? v.point : [v.point[0], v.point[1], e.elevation ?? v.point[2] ?? 0], bulge: v.bulge ?? 0 }));
          if (verts.length < 2) break;
          const flip = det(mm) < 0 ? -1 : 1;
          out.push({ kind: 'poly', pts: verts.map((v) => ap(mm, v.p)), bulges: verts.map((v) => flip * (Number(v.bulge) || 0)), closed: Boolean(e.closed), layer });
          break;
        }
        case 'ELLIPSE': {
          const c = ap(m, e.center); const ax = [e.majorAxis[0], e.majorAxis[1]];
          const rx = Math.hypot(...ax); const ry = rx * e.ratio;
          const whole = Math.abs((e.endParam ?? 2 * Math.PI) - (e.startParam ?? 0)) >= 2 * Math.PI - 1e-9;
          const tip = ap(m, [e.center[0] + ax[0], e.center[1] + ax[1], e.center[2]]);
          if (whole && det(m) > 0 && (e.extrusion?.[2] ?? 1) > 0) { out.push({ kind: 'ellipse', c, rx: rx * k, ry: ry * k, rot: Math.atan2(tip[1] - c[1], tip[0] - c[0]), layer }); break; }
          let t0 = e.startParam ?? 0; let t1 = e.endParam ?? 2 * Math.PI; while (t1 <= t0) t1 += 2 * Math.PI;
          const ux = ax.map((v) => v / rx); const vy = [-ux[1], ux[0]];
          const n = Math.max(16, Math.ceil(((t1 - t0) / (2 * Math.PI)) * 96));
          const pts = Array.from({ length: n + 1 }, (_, i) => { const t = t0 + ((t1 - t0) * i) / n; return ap(ocs, [e.center[0] + rx * Math.cos(t) * ux[0] + ry * Math.sin(t) * vy[0], e.center[1] + rx * Math.cos(t) * ux[1] + ry * Math.sin(t) * vy[1], e.center[2]]); });
          out.push({ kind: 'spline', pts, closed: whole, layer });
          break;
        }
        case 'SPLINE': {
          let pts = null;
          if (e.fit?.length >= 2) pts = e.fit.map((p) => ap(m, p));
          else if (e.control?.length >= 2 && e.knots?.length) {
            const p = e.degree; const flat = e.knots; const t0 = flat[p]; const t1 = flat[flat.length - 1 - p];
            const n = Math.max(16, e.control.length * 6);
            pts = Array.from({ length: n + 1 }, (_, i) => ap(m, curvePoint(p, flat, e.control.map((q) => [q[0], q[1], q[2] ?? 0]), e.weights?.length ? e.weights : null, t0 + ((t1 - t0) * i) / n)));
          }
          if (pts) {
            const closed = Boolean(e.closed) || (pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-9);
            out.push({ kind: 'spline', pts: closed && dist(pts[0], pts[pts.length - 1]) < 1e-9 ? pts.slice(0, -1) : pts, closed, layer });
          }
          break;
        }
        case 'POINT': out.push({ kind: 'point', p: ap(m, e.point), layer }); break;
        case 'TEXT': case 'MTEXT': {
          const text = e.name === 'MTEXT' ? plainMtext(e.text) : String(e.text ?? '');
          if (!text.trim()) break;
          const at = e.name === 'TEXT' && (e.halign || e.valign) && e.align ? e.align : e.insert;
          const rot = e.name === 'MTEXT' ? Math.atan2(e.xAxis?.[1] ?? 0, e.xAxis?.[0] ?? 1) : e.rotation ?? 0;
          const p = ap(m, [at[0], at[1], at[2] ?? 0]); const q = ap(m, [at[0] + Math.cos(rot), at[1] + Math.sin(rot), 0]);
          out.push({ kind: 'text', p, lines: text.split('\n'), size: (e.height ?? 2.5) * k, rot: Math.atan2(q[1] - p[1], q[0] - p[0]), align: e.name === 'TEXT' ? ['left', 'center', 'right', 'left', 'center', 'left'][e.halign ?? 0] ?? 'left' : 'left', layer });
          break;
        }
        case 'SOLID': { const c = e.corners.map((p) => ap(m, p)); out.push({ kind: 'poly', pts: [c[0], c[1], c[3], c[2]], bulges: [], closed: true, layer }); break; }
        case 'INSERT': {
          if (e.dimension) { skipped.DIMENSION = (skipped.DIMENSION ?? 0) + 1; break; }
          const block = blockOf(e);
          if (!block || depth >= maxDepth) { skipped.INSERT = (skipped.INSERT ?? 0) + 1; break; }
          const [sx, sy] = e.scale ?? [1, 1, 1]; const r = e.rotation ?? 0; const cr = Math.cos(r); const sr = Math.sin(r);
          const base = block.base ?? [0, 0, 0];
          const t = { a: cr * sx, b: sr * sx, c: -sr * sy, d: cr * sy, e: e.insert[0], f: e.insert[1], z: (e.insert[2] ?? 0) - (base[2] ?? 0) };
          walk(block.entities, cmp(ocs, cmp(t, { a: 1, b: 0, c: 0, d: 1, e: -base[0], f: -base[1], z: 0 })), depth + 1);
          break;
        }
        default: skipped[e.name] = (skipped[e.name] ?? 0) + 1;
      }
    }
  };
  walk(model.modelSpace ?? [], ID, 0);
  return { items: out, skipped };
}

const sc = (p, s) => [p[0] * s, p[1] * s, p[2] * s];
const at = (base, angle = 0) => ({ base, axis: [0, 0, 1], angle });

/** Draft objects of drawing items (scaled by `scale` to millimetres); layers become draft layers. Returns names. */
export function itemsToDraft(doc, items, { scale = 1, layers = new Map(), makeLayers = true } = {}) {
  const made = []; const byLayer = new Map();
  for (const it of items) {
    let o = null;
    switch (it.kind) {
      case 'line': o = doc.addObject('draft.wire', { props: { Points: [sc(it.a, scale), sc(it.b, scale)], MakeFace: false } }); break;
      case 'poly': {
        let pts = it.pts.map((p) => sc(p, scale)); let bulges = it.bulges ?? [];
        // A polyline whose last point repeats the first is closed.
        let closed = it.closed;
        if (!closed && pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-9) { closed = true; pts = pts.slice(0, -1); bulges = bulges.slice(0, pts.length); }
        o = doc.addObject('draft.wire', { props: { Points: pts, Closed: closed, MakeFace: false, Bulges: bulges.some((b) => b) ? bulges : [] } });
        break;
      }
      case 'circle': o = doc.addObject('draft.circle', { props: { Radius: it.r * scale, MakeFace: false, Placement: at(sc(it.c, scale)) } }); break;
      case 'arc': o = doc.addObject('draft.circle', { props: { Radius: it.r * scale, FirstAngle: it.a0, LastAngle: it.a1, MakeFace: false, Placement: at(sc(it.c, scale)) } }); break;
      case 'ellipse': o = doc.addObject('draft.ellipse', { props: { MajorRadius: it.rx * scale, MinorRadius: it.ry * scale, MakeFace: false, Placement: at(sc(it.c, scale), it.rot / D2R) } }); break;
      case 'spline': o = doc.addObject('draft.bspline', { props: { Points: it.pts.map((p) => sc(p, scale)), Closed: Boolean(it.closed), MakeFace: false } }); break;
      case 'bezier': o = doc.addObject('draft.bezcurve', { props: { Points: it.pts.map((p) => sc(p, scale)), Degree: 3, Closed: false, MakeFace: false } }); break;
      case 'point': o = doc.addObject('draft.point', { props: { X: it.p[0] * scale, Y: it.p[1] * scale, Z: it.p[2] * scale } }); break;
      case 'text': o = doc.addObject('draft.text', { props: { Text: it.lines, FontSize: it.size * scale, Justification: it.align === 'center' ? 'Center' : it.align === 'right' ? 'Right' : 'Left', Placement: at(sc(it.p, scale), (it.rot ?? 0) / D2R) } }); break;
      default: break;
    }
    if (!o) continue;
    if (it.color) doc.setView(o.name, 'LineColor', it.color);
    made.push(o.name);
    const l = it.layer ?? '0';
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l).push(o.name);
  }
  if (makeLayers) {
    for (const [name, members] of byLayer) {
      const info = layers.get(name);
      const layer = doc.addObject('draft.layer', { props: { Group: members, LineColor: info?.color ? aciColor(info.color) : '#1a1a1a' }, label: name });
      made.push(layer.name);
    }
  }
  return made;
}

/** Drawing model → draft objects (millimetres by the drawing's units). */
function importModel(doc, model, options = {}) {
  const { items } = drawingItems(model);
  const scale = options.scale ?? UNIT_MM[model.units ?? 0] ?? 1;
  const layers = new Map([...(model.layers?.values?.() ?? [])].map((l) => [l.name, l]));
  return itemsToDraft(doc, items, { scale, layers, makeLayers: options.layers !== false });
}

// ───────────────────────── objects → drawing entities

const LAYER_BAD = /[<>/\\":;?*|=`,]/g;
const layerNameOf = (doc, name) => {
  const st = layerStyle(doc, name);
  return String(st?.label ?? doc.get(name)?.label ?? '0').replace(LAYER_BAD, '_').slice(0, 255) || '0';
};

/** The objects to write: layers stand for their members. */
function expandNames(doc, names) {
  const out = [];
  for (const n of names) {
    const o = doc.get(n);
    if (!o) continue;
    if (o.type === 'draft.layer') { for (const m of o.props.Group ?? []) if (!out.includes(m)) out.push(m); }
    else if (!out.includes(n)) out.push(n);
  }
  return out;
}

const flatZ = (pts) => pts.every((p) => Math.abs((p[2] ?? 0) - (pts[0][2] ?? 0)) < 1e-9);
const xyNormal = (n) => Math.abs(Math.abs(n[2]) - 1) < 1e-9;

/** Segments of a shape's edges: line / arc (bulge in XY) / circle / ellipse / curve. */
function shapeSegments(R, shape) {
  const segs = [];
  for (const edge of edgesOf(shape)) {
    const c = classifyEdge(R, edge);
    if (c.kind === 'line') segs.push({ kind: 'line', a: c.a, b: c.b });
    else if (c.kind === 'circle') {
      if (c.full) segs.push({ kind: 'circle', center: c.center, r: c.r, normal: c.normal });
      else if (xyNormal(c.normal) && Math.abs(c.a[2] - c.b[2]) < 1e-9) segs.push({ kind: 'arc', a: c.a, b: c.b, m: c.m, center: c.center, r: c.r, bulge: bulgeOf(c.a, c.m, c.b) });
      else segs.push({ kind: 'curve', points: Array.from({ length: 65 }, (_, i) => { const p = edge.pointAt(i / 64); return [p.x, p.y, p.z]; }) });
    } else if (c.kind === 'ellipse') segs.push(c);
    else segs.push({ kind: 'curve', points: c.points });
  }
  return segs;
}

/** Joins lines and arcs (same z, XY plane) end to end: [{ pts, bulges, closed }] plus the segments left alone. */
function chainSegments(segs, tol = 1e-7) {
  const rest = segs.map((s) => ({ a: s.a, b: s.b, bulge: s.kind === 'arc' ? s.bulge : 0, src: s }));
  const chains = [];
  while (rest.length) {
    const first = rest.shift();
    const pts = [first.a, first.b]; const bulges = [first.bulge]; const srcs = [first.src];
    let grown = true;
    while (grown) {
      grown = false;
      for (let i = 0; i < rest.length; i++) {
        const s = rest[i]; const head = pts[0]; const tail = pts[pts.length - 1];
        if (Math.abs(s.a[2] - tail[2]) > 1e-9) continue;
        if (dist(tail, s.a) < tol) { pts.push(s.b); bulges.push(s.bulge); }
        else if (dist(tail, s.b) < tol) { pts.push(s.a); bulges.push(-s.bulge); }
        else if (dist(head, s.b) < tol) { pts.unshift(s.a); bulges.unshift(s.bulge); }
        else if (dist(head, s.a) < tol) { pts.unshift(s.b); bulges.unshift(-s.bulge); }
        else continue;
        srcs.push(s.src); rest.splice(i, 1); grown = true; break;
      }
    }
    const closed = pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < tol;
    if (closed) pts.pop();
    chains.push({ pts, bulges, closed, srcs });
  }
  return chains;
}

/** Pieces of a whole circle or ellipse written as a polyline (where the format or plane has no exact entity). */
const CONIC_SEGMENTS = 720;

const norm2pi = (a) => { let x = a % (2 * Math.PI); if (x < 0) x += 2 * Math.PI; return x; };

/** Polyline points → entities (2D polyline with elevation when flat, else 3D polyline or lines). */
function polyEntities(points, closed, base, { lines3d = false } = {}) {
  const pts = points.slice();
  if (pts.length < 2) return [];
  if (flatZ(pts)) return [{ ...base, name: 'LWPOLYLINE', points: pts.map((p) => [p[0], p[1]]), bulges: [], closed, elevation: pts[0][2] ?? 0 }];
  if (lines3d) {
    const out = [];
    for (let i = 0; i + 1 < pts.length + (closed ? 1 : 0); i++) out.push({ ...base, name: 'LINE', start: pts[i], end: pts[(i + 1) % pts.length] });
    return out;
  }
  return [{ ...base, name: 'POLYLINE_3D', closed, vertexList: pts.map((p) => ({ point: p, bulge: 0 })) }];
}

/**
 * The drawing entities (plain model: radians, millimetres) and layers of objects: { entities, layers }.
 * `lines3d`: 3D polylines as lines (the DWG writer has no 3D polyline).
 */
export function draftEntities(doc, R, names, { lines3d = false } = {}) {
  const entities = []; const layers = new Map();
  for (const name of expandNames(doc, names)) {
    const o = doc.get(name); const r = doc.results.get(name);
    if (!o || !r || r.error) continue;
    const layerName = layerNameOf(doc, name);
    const color = nearestAci(layerStyle(doc, name)?.lineColor ?? o.view?.LineColor);
    if (!layers.has(layerName)) layers.set(layerName, { name: layerName, color });
    const base = { layerName };
    // Annotations: their lines and texts.
    if (!r.shape && (r.lines || r.labels)) {
      for (const l of r.lines ?? []) {
        if (!l.points || l.points.length < 2) continue;
        if (l.points.length === 2) entities.push({ ...base, name: 'LINE', start: l.points[0], end: l.points[1] });
        else entities.push(...polyEntities(l.points, false, base, { lines3d }));
      }
      for (const t of r.labels ?? []) {
        const rot = t.xDir ? Math.atan2(t.xDir[1], t.xDir[0]) : 0;
        const align = t.align === 'center' ? 1 : t.align === 'right' ? 2 : 0;
        entities.push({ ...base, name: 'TEXT', insert: [t.at[0], t.at[1]], elevation: t.at[2], align: align ? [t.at[0], t.at[1]] : null, halign: align, valign: 0, height: t.size, text: String(t.text ?? ''), rotation: rot });
      }
      continue;
    }
    if (!r.shape) continue;
    if (o.type === 'draft.point' || (Array.isArray(r.points) && r.points.length && !edgesOf(r.shape).length)) {
      for (const p of r.points ?? []) entities.push({ ...base, name: 'POINT', point: p });
      continue;
    }
    const segs = shapeSegments(R, r.shape);
    const linear = segs.filter((s) => (s.kind === 'line' && Math.abs(s.a[2] - s.b[2]) < 1e-9) || s.kind === 'arc');
    for (const ch of chainSegments(linear)) {
      if (ch.srcs.length === 1 && !ch.closed) {
        const s = ch.srcs[0];
        if (s.kind === 'line') entities.push({ ...base, name: 'LINE', start: s.a, end: s.b });
        else {
          const a0 = Math.atan2(s.a[1] - s.center[1], s.a[0] - s.center[0]); const a1 = Math.atan2(s.b[1] - s.center[1], s.b[0] - s.center[0]);
          entities.push({ ...base, name: 'ARC', center: s.center, radius: s.r, startAngle: norm2pi(s.bulge > 0 ? a0 : a1), endAngle: norm2pi(s.bulge > 0 ? a1 : a0) });
        }
        continue;
      }
      const bulges = ch.bulges.slice(0, ch.pts.length);
      entities.push({ ...base, name: 'LWPOLYLINE', points: ch.pts.map((p) => [p[0], p[1]]), bulges: bulges.some((b) => Math.abs(b) > 1e-12) ? bulges : [], closed: ch.closed, elevation: ch.pts[0][2] ?? 0 });
    }
    for (const s of segs) {
      if (s.kind === 'line' && Math.abs(s.a[2] - s.b[2]) >= 1e-9) entities.push({ ...base, name: 'LINE', start: s.a, end: s.b });
      else if (s.kind === 'circle') {
        if (xyNormal(s.normal)) entities.push({ ...base, name: 'CIRCLE', center: s.center, radius: s.r });
        else {
          let x = vcross(s.normal, [0, 0, 1]); if (vlen(x) < 1e-9) x = [1, 0, 0]; x = vnorm(x); const y = vcross(s.normal, x);
          const pts = Array.from({ length: CONIC_SEGMENTS }, (_, i) => { const t = (2 * Math.PI * i) / CONIC_SEGMENTS; return [0, 1, 2].map((k) => s.center[k] + s.r * (Math.cos(t) * x[k] + Math.sin(t) * y[k])); });
          entities.push(...polyEntities(pts, true, base, { lines3d }));
        }
      } else if (s.kind === 'ellipse') {
        if (xyNormal(s.normal) && s.normal[2] > 0) entities.push({ ...base, name: 'ELLIPSE', center: s.center, majorAxis: s.major, ratio: s.ratio, startParam: s.full ? 0 : s.t0, endParam: s.full ? 2 * Math.PI : s.t1 });
        else {
          let x = vnorm(s.major); const y = vcross(vnorm(s.normal), x); const A = vlen(s.major); const B = A * s.ratio;
          const n = CONIC_SEGMENTS; const t0 = s.full ? 0 : s.t0; const t1 = s.full ? 2 * Math.PI : s.t1;
          const pts = Array.from({ length: s.full ? n : n + 1 }, (_, i) => { const t = t0 + ((t1 - t0) * i) / n; return [0, 1, 2].map((k) => s.center[k] + A * Math.cos(t) * x[k] + B * Math.sin(t) * y[k]); });
          entities.push(...polyEntities(pts, s.full, base, { lines3d }));
        }
      } else if (s.kind === 'curve') {
        const closed = s.points.length > 2 && dist(s.points[0], s.points[s.points.length - 1]) < 1e-9;
        entities.push(...polyEntities(closed ? s.points.slice(0, -1) : s.points, closed, base, { lines3d }));
      }
    }
  }
  return { entities, layers: [...layers.values()] };
}

// ───────────────────────── DXF writer

const fmt = (v) => { const n = Math.round(Number(v) * 1e10) / 1e10; return Object.is(n, -0) ? '0' : String(n); };
const deg = (r) => fmt((r * 180) / Math.PI);

/**
 * DXF text of drawing entities. version: 'R12' (AC1009: polylines with vertices, ellipses as polylines) or
 * 'AC1015' (R2000: handles, owners, subclass markers, light-weight polylines).
 */
export function writeDxf({ entities, layers }, { version = 'AC1015' } = {}) {
  const r12 = /^(r12|ac1009)$/i.test(version);
  const out = [];
  const g = (code, value) => { out.push(String(code).padStart(3, ' '), String(value)); };
  let handle = 0x20;
  const H = () => (handle++).toString(16).toUpperCase();
  const pt = (code, p) => { g(code, fmt(p[0])); g(code + 10, fmt(p[1])); g(code + 20, fmt(p[2] ?? 0)); };
  const layerList = [{ name: '0', color: 7 }, ...layers.filter((l) => l.name !== '0')];
  const MS = '1F'; // the model space block record
  // Header
  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, r12 ? 'AC1009' : 'AC1015');
  if (!r12) { g(9, '$HANDSEED'); g(5, 'FFFFF'); g(9, '$INSUNITS'); g(70, 4); g(9, '$MEASUREMENT'); g(70, 1); }
  g(0, 'ENDSEC');
  // Tables
  g(0, 'SECTION'); g(2, 'TABLES');
  const table = (name, count, fn) => {
    g(0, 'TABLE'); g(2, name);
    const th = r12 ? null : H();
    if (!r12) { g(5, th); g(330, 0); g(100, 'AcDbSymbolTable'); }
    g(70, count);
    fn(th);
    g(0, 'ENDTAB');
  };
  table('LTYPE', 1, (th) => {
    g(0, 'LTYPE'); if (!r12) { g(5, H()); g(330, th); g(100, 'AcDbSymbolTableRecord'); g(100, 'AcDbLinetypeTableRecord'); }
    g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
  });
  table('LAYER', layerList.length, (th) => {
    for (const l of layerList) {
      g(0, 'LAYER'); if (!r12) { g(5, H()); g(330, th); g(100, 'AcDbSymbolTableRecord'); g(100, 'AcDbLayerTableRecord'); }
      g(2, l.name); g(70, 0); g(62, l.color ?? 7); g(6, 'CONTINUOUS');
      if (!r12) g(370, -3);
    }
  });
  if (!r12) {
    table('STYLE', 1, (th) => { g(0, 'STYLE'); g(5, H()); g(330, th); g(100, 'AcDbSymbolTableRecord'); g(100, 'AcDbTextStyleTableRecord'); g(2, 'Standard'); g(70, 0); g(40, 0); g(41, 1); g(50, 0); g(71, 0); g(42, 2.5); g(3, 'txt'); g(4, ''); });
    table('BLOCK_RECORD', 2, (th) => {
      g(0, 'BLOCK_RECORD'); g(5, MS); g(330, th); g(100, 'AcDbSymbolTableRecord'); g(100, 'AcDbBlockTableRecord'); g(2, '*Model_Space');
      g(0, 'BLOCK_RECORD'); g(5, '1B'); g(330, th); g(100, 'AcDbSymbolTableRecord'); g(100, 'AcDbBlockTableRecord'); g(2, '*Paper_Space');
    });
  }
  g(0, 'ENDSEC');
  // Blocks (R2000: the two layout blocks)
  if (!r12) {
    g(0, 'SECTION'); g(2, 'BLOCKS');
    for (const [rec, name, bh, eh] of [[MS, '*Model_Space', '20', '21'], ['1B', '*Paper_Space', '1C', '1D']]) {
      g(0, 'BLOCK'); g(5, bh); g(330, rec); g(100, 'AcDbEntity'); g(8, '0'); g(100, 'AcDbBlockBegin'); g(2, name); g(70, 0); pt(10, [0, 0, 0]); g(3, name); g(1, '');
      g(0, 'ENDBLK'); g(5, eh); g(330, rec); g(100, 'AcDbEntity'); g(8, '0'); g(100, 'AcDbBlockEnd');
    }
    g(0, 'ENDSEC');
  }
  // Entities
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const head = (type, e, sub) => {
    g(0, type);
    if (!r12) { g(5, H()); g(330, MS); g(100, 'AcDbEntity'); }
    g(8, e.layerName ?? '0');
    if (e.color?.index !== undefined) g(62, e.color.index);
    if (!r12 && sub) for (const s of [].concat(sub)) g(100, s);
  };
  const r12Poly = (e, pts, bulges, closed, three) => {
    head('POLYLINE', e); g(66, 1); pt(10, [0, 0, three ? 0 : (e.elevation ?? 0)]); g(70, (closed ? 1 : 0) | (three ? 8 : 0));
    pts.forEach((p, i) => { g(0, 'VERTEX'); g(8, e.layerName ?? '0'); pt(10, three ? p : [p[0], p[1], e.elevation ?? 0]); if (bulges?.[i]) g(42, fmt(bulges[i])); g(70, three ? 32 : 0); });
    g(0, 'SEQEND'); g(8, e.layerName ?? '0');
  };
  for (const e of entities) {
    switch (e.name) {
      case 'LINE': head('LINE', e, 'AcDbLine'); pt(10, e.start); pt(11, e.end); break;
      case 'CIRCLE': head('CIRCLE', e, 'AcDbCircle'); pt(10, e.center); g(40, fmt(e.radius)); break;
      case 'ARC': head('ARC', e, 'AcDbCircle'); pt(10, e.center); g(40, fmt(e.radius)); if (!r12) g(100, 'AcDbArc'); g(50, deg(e.startAngle)); g(51, deg(e.endAngle)); break;
      case 'POINT': head('POINT', e, 'AcDbPoint'); pt(10, e.point); break;
      case 'ELLIPSE': {
        if (r12) {
          const A = Math.hypot(...e.majorAxis); const x = e.majorAxis.map((v) => v / A); const y = [-x[1], x[0], 0]; const B = A * e.ratio;
          let t1 = e.endParam; while (t1 <= e.startParam) t1 += 2 * Math.PI;
          const full = t1 - e.startParam >= 2 * Math.PI - 1e-9; const n = Math.max(32, Math.ceil(((t1 - e.startParam) / (2 * Math.PI)) * CONIC_SEGMENTS));
          const pts = Array.from({ length: full ? n : n + 1 }, (_, i) => { const t = e.startParam + ((t1 - e.startParam) * i) / n; return [0, 1, 2].map((k) => e.center[k] + A * Math.cos(t) * x[k] + B * Math.sin(t) * y[k]); });
          r12Poly({ ...e, elevation: e.center[2] ?? 0 }, pts, null, full, false);
        } else { head('ELLIPSE', e, 'AcDbEllipse'); pt(10, e.center); pt(11, e.majorAxis); g(40, fmt(e.ratio)); g(41, fmt(e.startParam)); g(42, fmt(e.endParam)); }
        break;
      }
      case 'TEXT': {
        head('TEXT', e, 'AcDbText'); pt(10, [e.insert[0], e.insert[1], e.elevation ?? 0]); g(40, fmt(e.height ?? 2.5)); g(1, String(e.text ?? '').replace(/\r?\n/g, ' ')); g(50, deg(e.rotation ?? 0));
        if (e.halign) { g(72, e.halign); pt(11, [e.align?.[0] ?? e.insert[0], e.align?.[1] ?? e.insert[1], e.elevation ?? 0]); }
        if (!r12) g(100, 'AcDbText');
        break;
      }
      case 'LWPOLYLINE': {
        if (r12) { r12Poly(e, e.points, e.bulges, e.closed, false); break; }
        head('LWPOLYLINE', e, 'AcDbPolyline'); g(90, e.points.length); g(70, e.closed ? 1 : 0); if (e.elevation) g(38, fmt(e.elevation));
        e.points.forEach((p, i) => { g(10, fmt(p[0])); g(20, fmt(p[1])); if (e.bulges?.[i]) g(42, fmt(e.bulges[i])); });
        break;
      }
      case 'POLYLINE_3D': {
        const pts = e.vertexList.map((v) => v.point);
        if (r12) { r12Poly(e, pts, null, e.closed, true); break; }
        head('POLYLINE', e, 'AcDb3dPolyline'); g(66, 1); pt(10, [0, 0, 0]); g(70, (e.closed ? 1 : 0) | 8);
        for (const p of pts) { g(0, 'VERTEX'); g(5, H()); g(330, MS); g(100, 'AcDbEntity'); g(8, e.layerName ?? '0'); g(100, 'AcDbVertex'); g(100, 'AcDb3dPolylineVertex'); pt(10, p); g(70, 32); }
        g(0, 'SEQEND'); g(5, H()); g(330, MS); g(100, 'AcDbEntity'); g(8, e.layerName ?? '0');
        break;
      }
      default: break;
    }
  }
  g(0, 'ENDSEC');
  if (!r12) {
    // The named-object dictionary (empty).
    g(0, 'SECTION'); g(2, 'OBJECTS');
    g(0, 'DICTIONARY'); g(5, 'C'); g(330, 0); g(100, 'AcDbDictionary'); g(281, 1);
    g(0, 'ENDSEC');
  }
  g(0, 'EOF');
  return out.join('\n') + '\n';
}

/** The entity count of a drawing's model space (for tests and reports). */
export const dxfEntityCount = (text) => readDxf(text).modelSpace.length;

// ───────────────────────── SVG

const SVG_TAGS = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
const attrsOf = (s) => { const o = {}; for (const m of String(s).matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) o[m[1]] = m[3] ?? m[4]; return o; };

/** A 2D affine matrix [a b c d e f] (x' = a x + c y + e, y' = b x + d y + f). */
const M = { id: () => [1, 0, 0, 1, 0, 0], mul: (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]], ap: (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] };

/** An SVG transform attribute as a matrix. */
export function parseTransform(text) {
  let m = M.id();
  for (const t of String(text ?? '').matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = t[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let n;
    switch (t[1]) {
      case 'matrix': n = v.slice(0, 6); break;
      case 'translate': n = [1, 0, 0, 1, v[0] || 0, v[1] || 0]; break;
      case 'scale': n = [v[0], 0, 0, v[1] ?? v[0], 0, 0]; break;
      case 'rotate': {
        const a = ((v[0] || 0) * Math.PI) / 180; const c = Math.cos(a); const s = Math.sin(a);
        n = [c, s, -s, c, 0, 0];
        if (v.length >= 3) n = M.mul(M.mul([1, 0, 0, 1, v[1], v[2]], n), [1, 0, 0, 1, -v[1], -v[2]]);
        break;
      }
      case 'skewX': n = [1, 0, Math.tan((v[0] * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': n = [1, Math.tan((v[0] * Math.PI) / 180), 0, 1, 0, 0]; break;
      default: n = M.id();
    }
    m = M.mul(m, n);
  }
  return m;
}

/** SVG elliptical arc (endpoint form) → cubic Bézier segments [[p0, c1, c2, p3], …]. */
function arcToCubics([x1, y1], rx, ry, phiDeg, large, sweep, [x2, y2]) {
  if (!rx || !ry) return [[[x1, y1], [x1, y1], [x2, y2], [x2, y2]].map((p, i, a) => (i === 1 ? lerp2(a[0], a[3], 1 / 3) : i === 2 ? lerp2(a[0], a[3], 2 / 3) : p))];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (phiDeg * Math.PI) / 180; const cp = Math.cos(phi); const sp = Math.sin(phi);
  const dx = (x1 - x2) / 2; const dy = (y1 - y2) / 2;
  const x1p = cp * dx + sp * dy; const y1p = -sp * dx + cp * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = Math.sqrt(Math.max(0, num / den)); if (large === sweep) co = -co;
  const cxp = (co * rx * y1p) / ry; const cyp = (-co * ry * x1p) / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2; const cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const d = dt / n; const k = (4 / 3) * Math.tan(d / 4);
  const pt = (t) => [cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp, cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp];
  const der = (t) => [-rx * Math.sin(t) * cp - ry * Math.cos(t) * sp, -rx * Math.sin(t) * sp + ry * Math.cos(t) * cp];
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = t1 + d * i; const b = a + d;
    const p0 = pt(a); const p3 = pt(b); const d0 = der(a); const d3 = der(b);
    out.push([p0, [p0[0] + k * d0[0], p0[1] + k * d0[1]], [p3[0] - k * d3[0], p3[1] - k * d3[1]], p3]);
  }
  if (out.length) { out[0][0] = [x1, y1]; out[out.length - 1][3] = [x2, y2]; }
  return out;
}
const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Path data → subpaths [{ segs: [{ kind: 'line', p: [a, b] } | { kind: 'cubic', p: [a, c1, c2, b] }], closed }]. */
export function parsePathData(d) {
  const tokens = String(d ?? '').match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const subs = []; let cur = null;
  let i = 0; let cmd = null; let p = [0, 0]; let start = [0, 0]; let lastC = null; let lastQ = null;
  const num = () => Number(tokens[i++]);
  const flag = () => { const t = tokens[i]; if (/^[01]{2,}/.test(t)) { tokens[i] = t.slice(1); return Number(t[0]); } i++; return Number(t); };
  const begin = (q) => { cur = { segs: [], closed: false, start: q }; subs.push(cur); };
  const line = (q) => { if (!cur) begin(p); cur.segs.push({ kind: 'line', p: [p, q] }); p = q; };
  const cubic = (c1, c2, q) => { if (!cur) begin(p); cur.segs.push({ kind: 'cubic', p: [p, c1, c2, q] }); p = q; };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    if (!cmd) break;
    const rel = cmd === cmd.toLowerCase(); const C = cmd.toUpperCase();
    const P = () => { const x = num(); const y = num(); return rel ? [p[0] + x, p[1] + y] : [x, y]; };
    if (C === 'Z') { if (cur) { if (dist2(p, cur.start) > 1e-12) line(cur.start); cur.closed = true; p = cur.start; cur = null; } lastC = lastQ = null; cmd = null; continue; }
    if (C === 'M') { const q = P(); p = q; start = q; begin(q); cmd = rel ? 'l' : 'L'; lastC = lastQ = null; continue; }
    if (C === 'L') { line(P()); lastC = lastQ = null; }
    else if (C === 'H') { const x = num(); line([rel ? p[0] + x : x, p[1]]); lastC = lastQ = null; }
    else if (C === 'V') { const y = num(); line([p[0], rel ? p[1] + y : y]); lastC = lastQ = null; }
    else if (C === 'C') { const c1 = P(); const c2 = P(); const q = P(); cubic(c1, c2, q); lastC = c2; lastQ = null; }
    else if (C === 'S') { const c1 = lastC ? [2 * p[0] - lastC[0], 2 * p[1] - lastC[1]] : p; const c2 = P(); const q = P(); cubic(c1, c2, q); lastC = c2; lastQ = null; }
    else if (C === 'Q' || C === 'T') {
      const c = C === 'Q' ? P() : lastQ ? [2 * p[0] - lastQ[0], 2 * p[1] - lastQ[1]] : p;
      const q = P();
      cubic(lerp2(p, c, 2 / 3), lerp2(q, c, 2 / 3), q); lastQ = c; lastC = null;
    } else if (C === 'A') {
      const rx = num(); const ry = num(); const rot = num(); const large = flag(); const sweep = flag(); const q = P();
      for (const b of arcToCubics(p, rx, ry, rot, large, sweep, q)) cubic(b[1], b[2], b[3]);
      lastC = lastQ = null;
    } else { i++; }
    if (i >= tokens.length) break;
  }
  void start;
  return subs.filter((s) => s.segs.length);
}
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

const LEN_UNITS = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, m: 1000 };
const lenMm = (v, px) => { const m = /^\s*([-+\d.eE]+)\s*([a-z%]*)\s*$/.exec(String(v ?? '')); if (!m) return null; const u = m[2] || 'px'; return u === 'px' ? Number(m[1]) * px : LEN_UNITS[u] ? Number(m[1]) * LEN_UNITS[u] : null; };

/**
 * SVG text → drawing items in millimetres (y up). The user-space origin becomes the model origin with y flipped
 * (what writeSvg writes back exactly); `page: true` puts the page's lower left corner at the origin instead.
 * pxToMm (default 0.2645833: 96 per inch) sizes user units when the root has no physical size.
 */
export function svgItems(text, { pxToMm = 0.2645833, page = false } = {}) {
  const src = String(text).replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const items = [];
  const stack = [M.id()];
  let root = null; let skip = 0;
  const styleColor = (a) => { const s = a.style ?? ''; const m = /stroke\s*:\s*(#[0-9a-fA-F]{6})/.exec(s); const c = m?.[1] ?? a.stroke; return /^#[0-9a-f]{6}$/i.test(c ?? '') ? c.toLowerCase() : null; };
  for (const m of src.matchAll(SVG_TAGS)) {
    const [, close, tag0, rest, self] = m; const tag = tag0.toLowerCase().replace(/^svg:/, '');
    if (close) { if (['g', 'svg', 'a', 'symbol'].includes(tag)) stack.pop(); if (['defs', 'clippath', 'mask', 'pattern', 'marker'].includes(tag)) skip = Math.max(0, skip - 1); continue; }
    const a = attrsOf(rest);
    if (['defs', 'clippath', 'mask', 'pattern', 'marker'].includes(tag)) { if (!self) skip++; continue; }
    if (skip) continue;
    const parent = stack[stack.length - 1];
    let mat = M.mul(parent, parseTransform(a.transform));
    if (tag === 'svg' && !root) {
      // The root: user units to millimetres, y flipped (SVG y runs down).
      const vb = (a.viewBox ?? a.viewbox ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
      const w = lenMm(a.width, pxToMm); const h = lenMm(a.height, pxToMm);
      let sx = pxToMm; let sy = pxToMm; let ox = 0; let oy = 0; let height = h ? h / pxToMm : 0;
      if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
        ox = vb[0]; oy = vb[1]; height = vb[3];
        if (w) sx = w / vb[2];
        if (h) sy = h / vb[3];
        if (w && !h) sy = sx; else if (h && !w) sx = sy;
      }
      root = page ? [sx, 0, 0, -sy, -ox * sx, (height + oy) * sy] : [sx, 0, 0, -sy, 0, 0];
      mat = M.mul(root, parseTransform(a.transform));
      if (!self) stack.push(mat);
      continue;
    }
    if (['g', 'a', 'symbol'].includes(tag)) { if (!self) stack.push(mat); continue; }
    if (!root) { root = [pxToMm, 0, 0, -pxToMm, 0, 0]; }
    const color = styleColor(a);
    const P2 = (q) => { const r = M.ap(mat, q); return [r[0], r[1], 0]; };
    const n = (k, def = 0) => (a[k] === undefined ? def : Number(String(a[k]).replace(/[a-z%]+$/i, '')) || 0);
    const similar = Math.abs(mat[0] * mat[2] + mat[1] * mat[3]) < 1e-9 && Math.abs(Math.hypot(mat[0], mat[1]) - Math.hypot(mat[2], mat[3])) < 1e-9;
    const k = Math.sqrt(Math.abs(mat[0] * mat[3] - mat[1] * mat[2]));
    const push = (it) => items.push({ ...it, layer: '0', color });
    const fromSubpaths = (subs) => {
      for (const s of subs) {
        if (s.segs.every((g) => g.kind === 'line')) {
          const pts = [s.segs[0].p[0], ...s.segs.map((g) => g.p[1])].map(P2);
          const closed = s.closed || (pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-9);
          push({ kind: 'poly', pts: closed && dist(pts[0], pts[pts.length - 1]) < 1e-9 ? pts.slice(0, -1) : pts, bulges: [], closed });
        } else {
          // Cubic pieces (lines as straight cubics): one Bézier curve of degree 3.
          const pts = [P2(s.segs[0].p[0])];
          for (const g of s.segs) {
            if (g.kind === 'line') pts.push(P2(lerp2(g.p[0], g.p[1], 1 / 3)), P2(lerp2(g.p[0], g.p[1], 2 / 3)), P2(g.p[1]));
            else pts.push(P2(g.p[1]), P2(g.p[2]), P2(g.p[3]));
          }
          push({ kind: 'bezier', pts });
        }
      }
    };
    switch (tag) {
      case 'path': fromSubpaths(parsePathData(a.d)); break;
      case 'line': push({ kind: 'line', a: P2([n('x1'), n('y1')]), b: P2([n('x2'), n('y2')]) }); break;
      case 'polyline': case 'polygon': {
        const v = String(a.points ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
        const pts = []; for (let i = 0; i + 1 < v.length; i += 2) pts.push(P2([v[i], v[i + 1]]));
        if (pts.length >= 2) push({ kind: 'poly', pts, bulges: [], closed: tag === 'polygon' });
        break;
      }
      case 'rect': {
        const x = n('x'); const y = n('y'); const w = n('width'); const h = n('height');
        let rx = a.rx !== undefined ? n('rx') : a.ry !== undefined ? n('ry') : 0; let ry = a.ry !== undefined ? n('ry') : rx;
        rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
        if (!(w > 0 && h > 0)) break;
        if (rx > 0 && ry > 0) {
          const d = `M${x + rx},${y} H${x + w - rx} A${rx},${ry} 0 0 1 ${x + w},${y + ry} V${y + h - ry} A${rx},${ry} 0 0 1 ${x + w - rx},${y + h} H${x + rx} A${rx},${ry} 0 0 1 ${x},${y + h - ry} V${y + ry} A${rx},${ry} 0 0 1 ${x + rx},${y} Z`;
          fromSubpaths(parsePathData(d));
        } else push({ kind: 'poly', pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(P2), bulges: [], closed: true });
        break;
      }
      case 'circle': case 'ellipse': {
        const cx = n('cx'); const cy = n('cy'); const rx = tag === 'circle' ? n('r') : n('rx'); const ry = tag === 'circle' ? rx : n('ry');
        if (!(rx > 0 && ry > 0)) break;
        if (similar) {
          const c = P2([cx, cy]);
          if (Math.abs(rx - ry) < 1e-12) push({ kind: 'circle', c, r: rx * k });
          else { const tip = P2([cx + rx, cy]); push({ kind: 'ellipse', c, rx: rx * k, ry: ry * k, rot: Math.atan2(tip[1] - c[1], tip[0] - c[0]) }); }
        } else fromSubpaths(parsePathData(`M${cx + rx},${cy} A${rx},${ry} 0 1 1 ${cx - rx},${cy} A${rx},${ry} 0 1 1 ${cx + rx},${cy} Z`));
        break;
      }
      default: break;
    }
  }
  return items;
}

/** SVG of objects seen from the top (XY): one path per object, stroked in its line colour. */
export function writeSvg(doc, R, names, { margin = 5, strokeWidth = 0.35 } = {}) {
  const paths = [];
  let lo = [Infinity, Infinity]; let hi = [-Infinity, -Infinity];
  const grow = (p) => { lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1])]; hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1])]; };
  for (const name of expandNames(doc, names)) {
    const o = doc.get(name); const r = doc.results.get(name);
    if (!o || !r || r.error) continue;
    const color = layerStyle(doc, name)?.lineColor ?? o.view?.LineColor ?? '#1a1a1a';
    const parts = [];
    if (r.shape) {
      const segs = shapeSegments(R, r.shape);
      // Arcs of any plane are drawn from their projected points; lines and arcs in XY join up.
      const chains = chainSegments(segs.filter((s) => s.kind === 'line' || s.kind === 'arc').map((s) => (s.kind === 'line' ? { ...s, a: [s.a[0], s.a[1], 0], b: [s.b[0], s.b[1], 0] } : { ...s, a: [s.a[0], s.a[1], 0], b: [s.b[0], s.b[1], 0] })));
      for (const ch of chains) {
        ch.pts.forEach(grow);
        let d = `M${f2(ch.pts[0])}`;
        const n = ch.closed ? ch.pts.length : ch.pts.length - 1;
        for (let i = 0; i < n; i++) {
          const a = ch.pts[i]; const b = ch.pts[(i + 1) % ch.pts.length]; const bu = ch.bulges[i] ?? 0;
          if (Math.abs(bu) > 1e-12) {
            const m = bulgeMid(a, b, bu); const c = circumcenter([a[0], a[1], 0], [m[0], m[1], 0], [b[0], b[1], 0]);
            const rad = c ? dist(a, c) : 0; const large = Math.abs(bu) > 1 ? 1 : 0;
            // y flips in SVG: counter-clockwise (bulge > 0) becomes sweep 0.
            d += ` A${num(rad)},${num(rad)} 0 ${large} ${bu > 0 ? 0 : 1} ${f2(b)}`;
          } else d += ` L${f2(b)}`;
        }
        if (ch.closed) d += ' Z';
        parts.push(d);
      }
      for (const s of segs) {
        if (s.kind === 'circle' && xyNormal(s.normal)) {
          const c = s.center; const rr = s.r; grow([c[0] - rr, c[1] - rr]); grow([c[0] + rr, c[1] + rr]);
          parts.push(`M${f2([c[0] + rr, c[1]])} A${num(rr)},${num(rr)} 0 1 0 ${f2([c[0] - rr, c[1]])} A${num(rr)},${num(rr)} 0 1 0 ${f2([c[0] + rr, c[1]])} Z`);
        } else if (s.kind !== 'line' && s.kind !== 'arc') {
          let pts;
          if (s.kind === 'curve') pts = s.points;
          else if (s.kind === 'circle') { let x = vcross(s.normal, [0, 0, 1]); if (vlen(x) < 1e-9) x = [1, 0, 0]; x = vnorm(x); const y = vcross(s.normal, x); pts = Array.from({ length: 97 }, (_, i) => { const t = (2 * Math.PI * i) / 96; return [0, 1, 2].map((k) => s.center[k] + s.r * (Math.cos(t) * x[k] + Math.sin(t) * y[k])); }); }
          else { const x = vnorm(s.major); const y = vcross(vnorm(s.normal), x); const A = vlen(s.major); const B = A * s.ratio; const t0 = s.full ? 0 : s.t0; const t1 = s.full ? 2 * Math.PI : s.t1; pts = Array.from({ length: 129 }, (_, i) => { const t = t0 + ((t1 - t0) * i) / 128; return [0, 1, 2].map((k) => s.center[k] + A * Math.cos(t) * x[k] + B * Math.sin(t) * y[k]); }); }
          pts.forEach(grow);
          const closed = dist([pts[0][0], pts[0][1], 0], [pts[pts.length - 1][0], pts[pts.length - 1][1], 0]) < 1e-9;
          parts.push(`M${f2(pts[0])}${(closed ? pts.slice(1, -1) : pts.slice(1)).map((p) => ` L${f2(p)}`).join('')}${closed ? ' Z' : ''}`);
        }
      }
    } else if (r.lines) {
      for (const l of r.lines) { if (l.points?.length >= 2) { l.points.forEach(grow); parts.push(`M${f2(l.points[0])}${l.points.slice(1).map((p) => ` L${f2(p)}`).join('')}`); } }
    }
    const texts = (r.labels ?? []).map((t) => { grow(t.at); return `<text x="${num(t.at[0])}" y="${num(-t.at[1])}" font-size="${num(t.size)}" fill="${color}" stroke="none" font-family="${escapeXml(t.font ?? 'sans-serif')}"${t.align === 'center' ? ' text-anchor="middle"' : t.align === 'right' ? ' text-anchor="end"' : ''}${t.xDir && Math.abs(Math.atan2(t.xDir[1], t.xDir[0])) > 1e-9 ? ` transform="rotate(${num(-Math.atan2(t.xDir[1], t.xDir[0]) / D2R)} ${num(t.at[0])} ${num(-t.at[1])})"` : ''}>${escapeXml(t.text)}</text>`; });
    if (parts.length || texts.length) paths.push(`  <g id="${escapeXml(o.name)}" stroke="${color}">\n${parts.map((d) => `    <path d="${d}"/>`).join('\n')}${texts.length ? `\n    ${texts.join('\n    ')}` : ''}\n  </g>`);
  }
  if (!Number.isFinite(lo[0])) { lo = [0, 0]; hi = [10, 10]; }
  const x0 = lo[0] - margin; const y0 = -hi[1] - margin; const w = hi[0] - lo[0] + 2 * margin; const h = hi[1] - lo[1] + 2 * margin;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${num(w)}mm" height="${num(h)}mm" viewBox="${num(x0)} ${num(y0)} ${num(w)} ${num(h)}">\n <g fill="none" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">\n${paths.join('\n')}\n </g>\n</svg>\n`;
}
const num = (v) => fmt(Math.round(v * 1e6) / 1e6);
const f2 = (p) => `${num(p[0])},${num(-p[1])}`;
const escapeXml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ───────────────────────── formats

const needR = (R) => { if (!R) throw codeError('kernel', 'no kernel'); return R; };

defineFormat('dxf', {
  ext: ['dxf'], ko: 'DXF 도면', en: 'DXF drawing', binary: false, kind: '2d', mime: 'image/vnd.dxf',
  import: async (data, { doc, options = {} }) => importModel(doc, readDxf(asText(data)), options),
  export: async (names, { doc, R, options = {} }) => writeDxf(draftEntities(doc, needR(R), names), { version: options.version ?? 'AC1015' }),
});

defineFormat('dwg', {
  ext: ['dwg'], ko: 'DWG 도면', en: 'DWG drawing', binary: true, kind: '2d', mime: 'image/vnd.dwg',
  import: async (data, { doc, options = {} }) => importModel(doc, readDwg(asBytes(data)), options),
  export: async (names, { doc, R, options = {} }) => {
    const { entities, layers } = draftEntities(doc, needR(R), names, { lines3d: true });
    // The writer's texts sit at z = 0; elevations of flat polylines are kept.
    return writeDwg({ layers, entities: entities.map((e) => (e.name === 'TEXT' ? { ...e, align: e.halign ? e.align : null } : e)), units: 4, version: options.version ?? 'R2000' });
  },
});

defineFormat('svg', {
  ext: ['svg'], ko: 'SVG 그림', en: 'SVG drawing', binary: false, kind: '2d', mime: 'image/svg+xml',
  import: async (data, { doc, options = {} }) => itemsToDraft(doc, svgItems(asText(data), options), { makeLayers: false }),
  export: async (names, { doc, R, options = {} }) => writeSvg(doc, needR(R), names, options),
});

void vsub;
