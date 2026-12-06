// Sheet metal on the kernel: the solids of a sheet metal model (src/cad/sheetmetal.js), formed or flat, and the flat
// pattern as 2D drawing entities (outline, bend lines up / down, bend notes, form tool marks) for DXF and SVG.
import { codeError } from '../core/document.js';
import { placementFromFrame, placeShape } from '../core/placement.js';
import { polygonFace, prism, refine } from '../core/geom.js';
import { flatPatternEntities, sheetFrame, FLAT_LAYERS } from './flat-dxf.js';
import {
  panelFrames, attachOf, bendAxes, bendAllowance, loopPoints, toWorld, add3, sub3, mul3, dot3, rectLoop, rootPanel, bendTable, kFactorOf,
} from './sheetmetal.js';

const RAD = Math.PI / 180;

/** A shape built in a frame's local coordinates moved to the frame. */
const inFrame = (shape, F) => placeShape(shape, placementFromFrame({ origin: F.o, xDir: F.x, normal: F.n }));

/** The wire of a loop at height z (local coordinates). */
function loopWire(R, loop, z = 0) {
  const P = (p) => [p[0], p[1], z];
  const edges = [];
  for (const s of loop) {
    if (Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) < 1e-9) continue;
    edges.push(s.m ? R.makeThreePointArc(P(s.a), P(s.m), P(s.b)) : R.makeLine(P(s.a), P(s.b)));
  }
  return R.assembleWire(edges);
}

/** A loop extruded from z0 to z1 (local coordinates). */
function loopPrism(R, loop, z0, z1) {
  const face = R.makeFace(loopWire(R, loop, z0));
  return prism(R, face, [0, 0, z1 - z0]);
}

/** The panel's solid in its own coordinates (outline, added loops, less holes, cuts and the clip half-planes). */
export function panelLocalSolid(R, model, panel) {
  const T = model.T;
  let solid = loopPrism(R, panel.outline[0], 0, T);
  for (const a of panel.adds) solid = solid.fuse(loopPrism(R, a, 0, T));
  const pts = panel.outline.flatMap((l) => loopPoints(l, 4));
  const ext = Math.max(10, ...pts.map((p) => Math.hypot(p[0], p[1]))) * 4 + 100;
  const tools = [...panel.outline.slice(1), ...panel.cuts].map((l) => loopPrism(R, l, -1, T + 1));
  for (const c of panel.clips) {
    const t = [-c.n[1], c.n[0]];
    const at = (u, v) => [c.p[0] + t[0] * u + c.n[0] * v, c.p[1] + t[1] * u + c.n[1] * v];
    const q = [at(-ext, 0), at(ext, 0), at(ext, 2 * ext), at(-ext, 2 * ext)];
    tools.push(loopPrism(R, q.map((p, i) => ({ a: p, b: q[(i + 1) % 4] })), -1, T + 1));
  }
  for (const tool of tools) solid = solid.cut(tool);
  return solid;
}

/** A rounded rectangle loop centred at the origin (length along x, width along y, corner radius r). */
function roundedRect(L, W, r) {
  const a = L / 2; const b = W / 2; r = Math.max(0, Math.min(r, a, b));
  if (r < 1e-6) return rectLoop(-a, -b, a, b);
  const k = Math.SQRT1_2 * r;
  const arc = (cx, cy, from, mid, to) => ({ a: from, b: to, m: [cx + mid[0] * k, cy + mid[1] * k] });
  const loop = [];
  const line = (p, q) => { if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-9) loop.push({ a: p, b: q }); };
  line([-a + r, -b], [a - r, -b]); loop.push(arc(a - r, -b + r, [a - r, -b], [1, -1], [a, -b + r]));
  line([a, -b + r], [a, b - r]); loop.push(arc(a - r, b - r, [a, b - r], [1, 1], [a - r, b]));
  line([a - r, b], [-a + r, b]); loop.push(arc(-a + r, b - r, [-a + r, b], [-1, 1], [-a, b - r]));
  line([-a, b - r], [-a, -b + r]); loop.push(arc(-a + r, -b + r, [-a, -b + r], [-1, -1], [-a + r, -b]));
  return loop;
}

/** A polygon in a plane x = x0 (points [y, z]) extruded along +x by `length`. */
function crossPrism(R, x0, yz, length) {
  return prism(R, polygonFace(R, yz.map(([y, z]) => [x0, y, z])), [length, 0, 0]);
}

/** One form tool applied to a panel solid (local coordinates). */
function applyForm(R, model, solid, f) {
  const T = model.T; const dep = f.depth; const down = Boolean(f.down);
  const place = (s) => placeShape(s, { base: [f.x, f.y, 0], axis: [0, 0, 1], angle: f.rotation ?? 0 });
  const zz = (z) => (down ? T - z : z);
  if (f.type === 'louver' || f.type === 'lance') {
    const L = f.length; const W = f.width;
    const slot = place(loopPrism(R, rectLoop(-L / 2, -W / 2, L / 2, W / 2), -1, T + 1));
    let out = solid.cut(slot);
    const hood = [[-W / 2, 0], [W / 2, dep], [W / 2, dep + T], [-W / 2, T]].map(([y, z]) => [y, zz(z)]);
    let add = crossPrism(R, -L / 2, hood, L);
    if (f.type === 'louver') {
      const side = [[-W / 2, 0], [W / 2, 0], [W / 2, dep + T], [-W / 2, T]].map(([y, z]) => [y, zz(z)]);
      add = add.fuse(crossPrism(R, -L / 2, side, T)).fuse(crossPrism(R, L / 2 - T, side, T));
    }
    return out.fuse(place(add));
  }
  const L = f.type === 'dimple' ? f.width : f.length; const W = f.width;
  const r = f.type === 'dimple' ? W / 2 : Math.min(L, W) / 4;
  const outer = roundedRect(L, W, r); const inner = roundedRect(L - 2 * T, W - 2 * T, Math.max(0, r - T));
  const add = down ? loopPrism(R, outer, -dep, 0) : loopPrism(R, outer, T, T + dep);
  const sub = down ? loopPrism(R, inner, T - dep, T + 1) : loopPrism(R, inner, -1, dep);
  return solid.fuse(place(add)).cut(place(sub));
}

/** A bend's solid in its own coordinates (x = w out of the edge, y = t along it, z = h), formed or flat. */
export function bendLocalSolid(R, model, b, flat = false) {
  const T = model.T; const r = b.R; const s = b.s; const len = b.a1 - b.a0;
  if (flat) {
    const BA = bendAllowance(model, b.theta, r);
    return R.makeBox([s, b.a0, 0], [s + BA, b.a1, T]);
  }
  const th = b.theta * RAD;
  const c = b.up ? [s, T + r] : [s, -r];
  const start = b.up ? -Math.PI / 2 : Math.PI / 2;
  const sign = b.up ? 1 : -1;
  const at = (rad, a) => [c[0] + rad * Math.cos(a), b.a0, c[1] + rad * Math.sin(a)];
  const a0 = start; const am = start + (sign * th) / 2; const a1 = start + sign * th;
  const ro = r + T; const ri = r;
  // Outer and inner radius: on an up bend the outer face starts at h = 0, on a down bend at h = T.
  const edges = [];
  if (ri > 1e-9) {
    edges.push(R.makeLine(at(ri, a0), at(ro, a0)));
    edges.push(R.makeThreePointArc(at(ro, a0), at(ro, am), at(ro, a1)));
    edges.push(R.makeLine(at(ro, a1), at(ri, a1)));
    edges.push(R.makeThreePointArc(at(ri, a1), at(ri, am), at(ri, a0)));
  } else {
    const C = [c[0], b.a0, c[1]];
    edges.push(R.makeLine(C, at(ro, a0)));
    edges.push(R.makeThreePointArc(at(ro, a0), at(ro, am), at(ro, a1)));
    edges.push(R.makeLine(at(ro, a1), C));
  }
  const face = R.makeFace(R.assembleWire(edges));
  return prism(R, face, [0, len, 0]);
}

/** The frame a bend's local solid is placed in (the parent panel's frame at the bend's edge). */
function bendFrameOf(model, F, b) {
  const { A, W, N } = bendAxes(F, attachOf(model, b));
  return { o: A, x: W, n: N };
}

/** Fuses solids into one (one general fuse) and merges faces that lie on one surface. */
function fuseMany(R, shapes) {
  if (!shapes.length) throw codeError('noShape', 'sheet');
  if (shapes.length === 1) return refine(R, shapes[0]);
  const oc = R.getOC();
  const args = new oc.NCollection_List_TopoDS_Shape(); args.Append(shapes[0].wrapped);
  const tools = new oc.NCollection_List_TopoDS_Shape();
  for (const s of shapes.slice(1)) tools.Append(s.wrapped);
  const op = new oc.BRepAlgoAPI_Fuse();
  let out;
  try {
    op.SetArguments(args); op.SetTools(tools);
    op.Build(new oc.Message_ProgressRange());
    if (!op.IsDone() || op.HasErrors()) throw codeError('kernel', 'sheet fuse');
    out = R.cast(op.Shape());
  } finally { op.delete(); args.delete(); tools.delete(); }
  return refine(R, out);
}

/**
 * The solid of a model: formed (with the form tools) or flat (the flat pattern in the root wall's plane).
 * Returns { shape, frames }.
 */
export function buildSheet(R, model, { flat = false } = {}) {
  const frames = panelFrames(model);
  const pieces = [];
  for (const P of model.panels) {
    const fr = frames.get(P.id);
    if (!fr) continue;
    let local = panelLocalSolid(R, model, P);
    if (!flat) for (const f of P.forms) local = applyForm(R, model, local, f);
    pieces.push(inFrame(local, flat ? fr.flat : fr.formed));
  }
  for (const b of model.bends) {
    const fr = frames.get(b.parent);
    if (!fr) continue;
    pieces.push(inFrame(bendLocalSolid(R, model, b, flat), bendFrameOf(model, flat ? fr.flat : fr.formed, b)));
  }
  return { shape: fuseMany(R, pieces), frames };
}

/** The bend lines of a flat pattern (3D, on its top face): [{ points, construction }]. */
export function flatBendLines(model, frames) {
  const out = [];
  for (const b of model.bends) {
    const F = frames.get(b.parent)?.flat;
    if (!F) continue;
    const { A, W, D, N } = bendAxes(F, attachOf(model, b));
    const BA = bendAllowance(model, b.theta, b.R);
    for (const w of [b.s, b.s + BA / 2, b.s + BA]) {
      const p = (t) => add3(A, add3(mul3(W, w), add3(mul3(D, t), mul3(N, model.T + 1e-3))));
      out.push({ points: [p(b.a0), p(b.a1)], construction: w !== b.s + BA / 2 });
    }
  }
  return out;
}

export const FLAT_DXF_LAYERS = [...FLAT_LAYERS, { name: 'FORMS', color: 5 }];

/**
 * The flat pattern as 2D drawing entities (millimetres in the flat plane): { entities, layers, size, bends } — the
 * outline and holes on OUTLINE, bend lines on BEND_UP / BEND_DOWN, a note per bend on BEND_NOTES, form tools on
 * FORMS. `flatShape` the flat solid of the model.
 */
export function flatEntities(R, model, flatShape, frames = panelFrames(model)) {
  const n = model.frame.n;
  const sheet = { normal: n, origin: model.frame.o };
  const flatBends = []; const formedBends = [];
  for (const b of model.bends) {
    const F = frames.get(b.parent)?.flat;
    if (!F) continue;
    const { A, W, D, N } = bendAxes(F, attachOf(model, b));
    const BA = bendAllowance(model, b.theta, b.R);
    flatBends.push({ frame: { o: add3(A, mul3(W, b.s)), x: W, y: N, z: D, zLo: b.a0, zHi: b.a1 }, BA, theta: b.theta, r: b.R });
    formedBends.push({ frame: { y: b.up ? n : mul3(n, -1) } });
  }
  const out = flatPatternEntities(flatShape, sheet, flatBends, formedBends);
  if (!out) throw codeError('noFace', 'flat pattern');
  // Form tools: their outline (a rectangle or a circle) at their place in the flat pattern.
  const first = flatBends.find((b) => b.frame);
  const G = sheetFrame(sheet, first ? first.frame.z : null);
  const P2 = (p) => { const d = sub3(p, G.o); return [dot3(d, G.x), dot3(d, G.y)]; };
  for (const Pn of model.panels) {
    const F = frames.get(Pn.id)?.flat;
    if (!F) continue;
    for (const f of Pn.forms) {
      const c = P2(toWorld(F, [f.x, f.y, 0]));
      if (f.type === 'dimple') { out.entities.push({ name: 'CIRCLE', layerName: 'FORMS', center: [...c, 0], radius: f.width / 2 }); continue; }
      const a = (f.rotation ?? 0) * RAD;
      const ax = [Math.cos(a), Math.sin(a)]; const ay = [-Math.sin(a), Math.cos(a)];
      const corner = ([u, v]) => P2(toWorld(F, [f.x + ax[0] * u + ay[0] * v, f.y + ax[1] * u + ay[1] * v, 0]));
      const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => corner([(u * f.length) / 2, (v * f.width) / 2]));
      out.entities.push({ name: 'LWPOLYLINE', layerName: 'FORMS', points: pts, bulges: [], closed: true });
      out.entities.push({ name: 'TEXT', layerName: 'FORMS', insert: c, height: 2, text: f.type.toUpperCase(), rotation: a });
    }
  }
  out.layers = FLAT_DXF_LAYERS;
  out.frame = G;
  return out;
}

const SVG_COLORS = { OUTLINE: '#1a1a1a', BEND_UP: '#d0342c', BEND_DOWN: '#1f8a3a', BEND_NOTES: '#8a6d00', FORMS: '#1f5fbf' };

/** The flat pattern entities as an SVG drawing (millimetres, y up turned to SVG's y down), a group per layer. */
export function flatSvg(entities, { margin = 5, stroke = 0.35 } = {}) {
  const xs = []; const ys = [];
  const note = (p) => { xs.push(p[0]); ys.push(p[1]); };
  for (const e of entities) {
    if (e.name === 'LINE') { note(e.start); note(e.end); } else if (e.name === 'CIRCLE' || e.name === 'ARC') { note([e.center[0] - e.radius, e.center[1] - e.radius]); note([e.center[0] + e.radius, e.center[1] + e.radius]); } else if (e.name === 'LWPOLYLINE') e.points.forEach(note);
    else if (e.name === 'TEXT') note(e.insert);
  }
  const x0 = Math.min(...xs) - margin; const y1 = Math.max(...ys) + margin;
  const w = Math.max(...xs) + margin - x0; const h = y1 - (Math.min(...ys) - margin);
  const X = (x) => +(x - x0).toFixed(4); const Y = (y) => +(y1 - y).toFixed(4);
  const groups = new Map();
  const put = (layer, text) => { if (!groups.has(layer)) groups.set(layer, []); groups.get(layer).push(text); };
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  for (const e of entities) {
    const L = e.layerName ?? 'OUTLINE';
    if (e.name === 'LINE') put(L, `<line x1="${X(e.start[0])}" y1="${Y(e.start[1])}" x2="${X(e.end[0])}" y2="${Y(e.end[1])}"/>`);
    else if (e.name === 'CIRCLE') put(L, `<circle cx="${X(e.center[0])}" cy="${Y(e.center[1])}" r="${+e.radius.toFixed(4)}"/>`);
    else if (e.name === 'ARC') {
      const p = (a) => [e.center[0] + e.radius * Math.cos(a), e.center[1] + e.radius * Math.sin(a)];
      let sweep = e.endAngle - e.startAngle; while (sweep < 0) sweep += 2 * Math.PI;
      const a = p(e.startAngle); const b = p(e.endAngle);
      put(L, `<path d="M${X(a[0])} ${Y(a[1])}A${+e.radius.toFixed(4)} ${+e.radius.toFixed(4)} 0 ${sweep > Math.PI ? 1 : 0} 0 ${X(b[0])} ${Y(b[1])}"/>`);
    } else if (e.name === 'LWPOLYLINE') put(L, `<polyline points="${[...e.points, ...(e.closed ? [e.points[0]] : [])].map((q) => `${X(q[0])},${Y(q[1])}`).join(' ')}"/>`);
    else if (e.name === 'TEXT') put(L, `<text x="${X(e.insert[0])}" y="${Y(e.insert[1])}" font-size="${e.height ?? 2.5}" transform="rotate(${+(-(e.rotation ?? 0) / RAD).toFixed(3)} ${X(e.insert[0])} ${Y(e.insert[1])})" fill="${SVG_COLORS[L] ?? '#000'}" stroke="none" font-family="sans-serif">${esc(e.text)}</text>`);
  }
  const body = [...groups].map(([layer, items]) => `<g id="${layer}" stroke="${SVG_COLORS[layer] ?? '#000'}"${/^BEND_(UP|DOWN)$/.test(layer) ? ' stroke-dasharray="4 2"' : ''}>\n${items.join('\n')}\n</g>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${+w.toFixed(3)}mm" height="${+h.toFixed(3)}mm" viewBox="0 0 ${+w.toFixed(3)} ${+h.toFixed(3)}" fill="none" stroke-width="${stroke}">\n${body}\n</svg>\n`;
}

/** 3D lines of 2D entities in a frame { o, x, y } (for a flat sketch object). */
export function entityLines(entities, G, { layers = null } = {}) {
  const P = ([u, v]) => add3(G.o, add3(mul3(G.x, u), mul3(G.y, v)));
  const out = [];
  for (const e of entities) {
    if (layers && !layers.includes(e.layerName)) continue;
    const construction = /^BEND_/.test(e.layerName);
    if (e.name === 'LINE') out.push({ points: [P(e.start), P(e.end)], construction, layer: e.layerName });
    else if (e.name === 'LWPOLYLINE') out.push({ points: [...e.points, ...(e.closed ? [e.points[0]] : [])].map(P), construction, layer: e.layerName });
    else if (e.name === 'CIRCLE' || e.name === 'ARC') {
      let a0 = e.name === 'CIRCLE' ? 0 : e.startAngle; let a1 = e.name === 'CIRCLE' ? 2 * Math.PI : e.endAngle;
      while (a1 <= a0) a1 += 2 * Math.PI;
      const k = Math.max(8, Math.ceil(((a1 - a0) / (2 * Math.PI)) * 64));
      out.push({ points: Array.from({ length: k + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / k; return P([e.center[0] + e.radius * Math.cos(a), e.center[1] + e.radius * Math.sin(a)]); }), construction, layer: e.layerName });
    }
  }
  return out;
}

/** A report of the bends: one text line per bend. */
export function bendReport(model, language = 'en') {
  const ko = language === 'ko';
  const f = (v) => String(Math.round(v * 1000) / 1000);
  const rows = bendTable(model).map((b, i) => (ko
    ? `굽힘 ${i + 1}: ${b.up ? '위' : '아래'} ${f(b.angle)}° · 안쪽 반지름 ${f(b.radius)} mm · K ${f(b.k)} · 굽힘 여유 ${f(b.allowance)} mm · 길이 ${f(b.length)} mm`
    : `Bend ${i + 1}: ${b.up ? 'up' : 'down'} ${f(b.angle)}° · inner radius ${f(b.radius)} mm · K ${f(b.k)} · allowance ${f(b.allowance)} mm · length ${f(b.length)} mm`));
  const head = ko ? `두께 ${f(model.T)} mm · 기본 반지름 ${f(model.R)} mm · K ${f(kFactorOf(model, 90, model.R))}` : `Thickness ${f(model.T)} mm · default radius ${f(model.R)} mm · K ${f(kFactorOf(model, 90, model.R))}`;
  return [head, ...rows];
}

export { rootPanel };
