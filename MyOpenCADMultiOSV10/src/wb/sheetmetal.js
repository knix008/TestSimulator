// Sheet metal workbench: a base wall from a sketch (closed outline → plate, open outline → bent profile), walls on
// edges, extend a face, fold on a line, jogs, hems, corner reliefs and closed / open corners, form tools (emboss,
// dimple, louver, lance), junctions (rip an edge of a solid) and a shelled solid turned into sheet metal; unfold to a
// flat pattern solid and a flat sketch, the flat pattern written to DXF (layers OUTLINE, BEND_UP, BEND_DOWN,
// BEND_NOTES, FORMS) and SVG. The material, thickness, bend radius and K-factor (by part, by material or from an
// r/T table) belong to the base wall; every feature after it copies the model and changes it.
import { defineType, P } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { applyPoint, placeShape, vnorm, vcross } from '../core/placement.js';
import { profiles, byId } from '../cad/sketch.js';
import { vertexPoints } from '../cad/kernel.js';
import { createCommand, defineCommand, defineWorkbench } from './registry.js';
import { writeDxf } from '../io/draft-formats.js';
import * as SM from '../cad/sheetmetal.js';
import { buildSheet, flatEntities, flatSvg, entityLines, flatBendLines, bendReport } from '../cad/sheetmetal-build.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const tuple = (v) => (Array.isArray(v) ? [...v] : v?.toTuple ? v.toTuple() : [v.x, v.y, v.z]);
const opts = (pairs) => ({ options: Object.keys(pairs), optionLabels: Object.fromEntries(Object.entries(pairs).map(([k, [ko, en]]) => [k, { ko, en }])) });
const SHEET_TYPES = ['sm.baseWall', 'sm.wall', 'sm.extend', 'sm.foldLine', 'sm.jog', 'sm.hem', 'sm.cornerRelief', 'sm.corner', 'sm.form', 'sm.fromSolid'];

// ───────────────────────── shared property sets

const MATERIAL_OPTIONS = opts(Object.fromEntries(Object.entries(SM.SHEET_MATERIALS).map(([id, m]) => [id, [m.ko, m.en]])));
const K_MODE_OPTIONS = opts({ part: ['부품 값', 'Part value'], material: ['재료별 값', 'By material'], table: ['K 표 (r/T)', 'K table (r/T)'] });
const POSITION_OPTIONS = opts({
  materialOutside: ['재료 바깥 (모서리에서 시작)', 'Material outside (from the edge)'],
  materialInside: ['재료 안쪽 (바깥 치수 유지)', 'Material inside (keeps the outer size)'],
  thicknessOutside: ['두께 바깥', 'Thickness outside'],
  offset: ['오프셋', 'Offset'],
});
const LENGTH_TYPE_OPTIONS = opts({ straight: ['곧은 부분', 'Straight part'], outer: ['바깥 치수', 'Outer size'], inner: ['안쪽 치수', 'Inner size'] });
const RELIEF_OPTIONS = opts({ none: ['없음', 'None'], rect: ['사각', 'Rectangular'], round: ['둥근 끝', 'Round end'] });

const DEFAULTS = [
  P('Material', 'enum', 'steel', L('재료', 'Material', 'Sheet metal', { ...MATERIAL_OPTIONS, task: true })),
  P('Thickness', 'length', 2, L('두께', 'Thickness', 'Sheet metal', { min: 0.05, task: true })),
  P('Radius', 'length', 2, L('기본 굽힘 반지름', 'Default bend radius', 'Sheet metal', { min: 0, task: true })),
  P('KFactorMode', 'enum', 'part', L('K 계수 정하는 법', 'K-factor from', 'Bend', { ...K_MODE_OPTIONS, task: true })),
  P('KFactor', 'float', 0.44, L('K 계수', 'K-factor', 'Bend', { min: 0, max: 1, step: 0.01, task: true, tip: { ko: '중립선이 두께의 어디에 있는지 (0~1). 굽힘 여유 = π/180·각도·(반지름 + K·두께)', en: 'Where the neutral line is in the thickness (0 to 1). Bend allowance = π/180 · angle · (radius + K · thickness)' } })),
  P('KTable', 'string', SM.DEFAULT_K_TABLE, L('K 표 (r/T:K, …)', 'K table (r/T:K, …)', 'Bend', { tip: { ko: '반지름/두께 비율과 K 의 짝. 사이 값은 직선으로 이어 씁니다.', en: 'Pairs of radius/thickness ratio and K; values between are interpolated.' } })),
];
const defaultsOf = (o) => ({ thickness: o.props.Thickness, radius: o.props.Radius, k: o.props.KFactor, kMode: o.props.KFactorMode, material: o.props.Material, kTable: o.props.KTable });

const BASE = (extra = {}) => P('Base', 'link', null, L('판금 바탕', 'Sheet metal base', 'Sheet metal', { linkTypes: SHEET_TYPES, ...extra }));
const RADIUS_PROPS = [
  P('UseDefaultRadius', 'bool', true, L('기본 반지름 사용', 'Use the default radius', 'Bend', { task: true })),
  P('BendRadius', 'length', 2, L('굽힘 반지름', 'Bend radius', 'Bend', { min: 0, task: true })),
];
const radiusOf = (o, model) => (o.props.UseDefaultRadius ? model.R : Math.max(0, o.props.BendRadius));

// ───────────────────────── reading the inputs

/** A copy of the sheet metal model of a base feature. */
function baseModel(ctx, name) {
  const r = ctx.result(name);
  if (!r.sheet) throw codeError('badValue', `${name} is not sheet metal`);
  return SM.copyModel(r.sheet);
}

/** The shape result of a model (formed), with the model and its bend table. */
function finish(ctx, model, extra = {}) {
  SM.checkModel(model);
  const { shape } = buildSheet(ctx.R, model);
  return { shape, sheet: model, bends: SM.bendTable(model), ...extra };
}

/** The picked edges / faces of a link on a sheet feature, as model references. */
function pickedRefs(ctx, link, model, { faces = false } = {}) {
  if (!link?.obj) return [];
  const shape = ctx.shape(link.obj);
  const frames = SM.panelFrames(model);
  const out = [];
  for (const sub of link.subs ?? []) {
    const el = subElement(shape, sub);
    if (!el) throw codeError('badReference', sub);
    let ref = null;
    if (/^Edge/.test(sub)) {
      if (el.geomType !== 'LINE') throw codeError('badValue', `${sub} is not straight`);
      ref = SM.findEdge(model, frames, tuple(el.startPoint), tuple(el.endPoint));
    } else if (/^Face/.test(sub)) {
      const c = tuple(el.center); let n = [0, 0, 1];
      try { n = tuple(el.normalAt(el.center)); } catch { /* kept */ }
      ref = faces ? SM.findPanelFace(model, frames, c) ?? panelFaceByPlane(model, frames, c, n) : SM.findSideFace(model, frames, c, n);
    }
    if (!ref) throw codeError('badReference', `${sub}: not on a flat wall`);
    out.push(ref);
  }
  return out;
}

/** A wall whose face plane holds c (when the face's centre is in a hole): { panel, top, uv }. */
function panelFaceByPlane(model, frames, c, n) {
  for (const P0 of model.panels) {
    const F = frames.get(P0.id)?.formed;
    if (!F || Math.abs(SM.dot3(n, F.n)) < 0.999) continue;
    const l = SM.toLocal(F, c);
    if (Math.abs(l[2]) < 1e-4 || Math.abs(l[2] - model.T) < 1e-4) return { panel: P0.id, top: Math.abs(l[2] - model.T) < 1e-4, uv: [l[0], l[1]] };
  }
  return null;
}

/** The first line of a sketch (non-construction) in world coordinates: [p, q]. */
function sketchLine(ctx, name) {
  const r = ctx.result(name);
  const g = r.sketch;
  if (!g) throw codeError('noSketch', name);
  const line = g.entities.find((e) => e.type === 'line' && !e.construction);
  if (!line) throw codeError('noEdges', name);
  const P0 = byId(g, line.p1); const P1 = byId(g, line.p2);
  const F = r.frame;
  const w = (p) => SM.add3(F.origin, SM.add3(SM.mul3(F.xDir, p.x), SM.mul3(F.yDir ?? vcross(F.normal, F.xDir), p.y)));
  return [w(P0), w(P1)];
}

/** The wall a sketch line lies on (on its top or bottom face), with the line in the wall's coordinates. */
function lineOnPanel(model, [p, q]) {
  const frames = SM.panelFrames(model);
  for (const P0 of model.panels) {
    const F = frames.get(P0.id)?.formed;
    const a = SM.toLocal(F, p); const b = SM.toLocal(F, q);
    const onFace = (h) => Math.abs(h) < 1e-4 || Math.abs(h - model.T) < 1e-4;
    if (!onFace(a[2]) || !onFace(b[2]) || Math.abs(a[2] - b[2]) > 1e-4) continue;
    const d = [b[0] - a[0], b[1] - a[1]];
    const pts = SM.loopPoints(P0.outline[0]);
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!SM.pointInPolygon2(mid, pts) || !SM.insideClips(P0, mid)) continue;
    return { panel: P0.id, Q: [a[0], a[1]], d };
  }
  throw codeError('badReference', 'the sketch line is not on a flat wall');
}

/** Closed regions of a sketch as model loops (sketch coordinates): the largest region, its holes. */
function sketchLoops(geom) {
  const regions = profiles(geom);
  if (!regions.length) return null;
  const toLoop = (loop) => {
    if (loop.segs.some((s) => !['line', 'arc', 'circle'].includes(s.kind))) {
      const pts = loop.points;
      return pts.map((p, i) => ({ a: p, b: pts[(i + 1) % pts.length] }));
    }
    const out = [];
    for (const s of loop.segs) {
      if (s.kind === 'line') out.push({ a: s.a, b: s.b });
      else if (s.kind === 'arc') out.push({ a: s.from, b: s.to, m: s.mid });
      else { const [cx, cy] = s.c; const p = (a) => [cx + s.r * Math.cos(a), cy + s.r * Math.sin(a)]; out.push({ a: p(0), b: p(Math.PI), m: p(Math.PI / 2) }, { a: p(Math.PI), b: p(0), m: p(1.5 * Math.PI) }); }
    }
    return out;
  };
  const r = regions[0];
  return [toLoop(r.outer), ...r.holes.map(toLoop)];
}

/** The open chain of a sketch's lines as points (sketch coordinates). */
function sketchChain(geom) {
  const lines = geom.entities.filter((e) => e.type === 'line' && !e.construction).map((e) => { const a = byId(geom, e.p1); const b = byId(geom, e.p2); return [[a.x, a.y], [b.x, b.y]]; });
  if (!lines.length) return null;
  const key = (p) => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;
  const deg = new Map();
  for (const [a, b] of lines) for (const p of [a, b]) deg.set(key(p), (deg.get(key(p)) ?? 0) + 1);
  let start = lines.flat().find((p) => deg.get(key(p)) === 1) ?? lines[0][0];
  const used = new Set(); const pts = [start];
  for (let guard = 0; guard < lines.length; guard++) {
    const i = lines.findIndex((l, k) => !used.has(k) && (key(l[0]) === key(start) || key(l[1]) === key(start)));
    if (i < 0) break;
    used.add(i);
    start = key(lines[i][0]) === key(start) ? lines[i][1] : lines[i][0];
    pts.push(start);
  }
  if (used.size !== lines.length) throw codeError('badValue', 'the lines do not form one chain');
  return pts;
}

// ───────────────────────── solids → sheet metal (kernel)

/** A face's area (measured on a copy: the measuring call releases what it is given). */
const areaOf = (R, f) => { try { return R.measureArea(f.clone()); } catch { return 0; } };
const nrm = (f) => { try { return vnorm(tuple(f.normalAt(f.center))); } catch { return null; } };

/** The edges of a face's wire as a loop in a frame's coordinates (lines, arcs; other curves in pieces). */
function wireLoop(wire, F) {
  const loc = (p) => { const l = SM.toLocal(F, tuple(p)); return [l[0], l[1]]; };
  const segs = [];
  for (const e of wire.edges) {
    const a = loc(e.startPoint); const b = loc(e.endPoint);
    if (e.geomType === 'LINE') segs.push({ a, b });
    else if (e.geomType === 'CIRCLE') {
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7) { const m1 = loc(e.pointAt(0.25)); const m2 = loc(e.pointAt(0.5)); const m3 = loc(e.pointAt(0.75)); segs.push({ a, b: m2, m: m1 }, { a: m2, b, m: m3 }); } else segs.push({ a, b, m: loc(e.pointAt(0.5)) });
    } else { const k = 16; let prev = a; for (let i = 1; i <= k; i++) { const p = loc(e.pointAt(i / k)); segs.push({ a: prev, b: p }); prev = p; } }
  }
  // Chain the pieces end to end (a wire lists its edges in any direction).
  const close = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-5;
  const rest = segs.slice(1); const loop = [segs[0]];
  while (rest.length) {
    const end = loop[loop.length - 1].b;
    const i = rest.findIndex((s) => close(s.a, end) || close(s.b, end));
    if (i < 0) break;
    const s = rest.splice(i, 1)[0];
    loop.push(close(s.a, end) ? s : { a: s.b, b: s.a, ...(s.m ? { m: s.m } : {}) });
  }
  return SM.ccwLoop(loop);
}

/**
 * A sheet metal model from a shelled solid: the picked planar face (inside or outside of the bottom) is the base
 * wall; each straight edge of the base with a planar wall on it becomes a bend (material inside: the outer size stays).
 */
export function sheetFromSolid(R, solid, face, defaults) {
  if (face.geomType !== 'PLANE') throw codeError('badValue', 'the face is not flat');
  const N = nrm(face); const c0 = tuple(face.center);
  if (!N) throw codeError('badValue', 'face');
  const hs = vertexPoints(solid).map((p) => SM.dot3(SM.sub3(p, c0), N));
  const n = -Math.min(...hs) > Math.max(...hs) ? SM.mul3(N, -1) : N;
  const planar = solid.faces.filter((f) => f.geomType === 'PLANE').map((f) => ({ f, n: nrm(f), c: tuple(f.center) })).filter((x) => x.n);
  // Thickness: the nearest face parallel to the picked one, facing the other way.
  let T = defaults.thickness;
  if (!(T > 0)) {
    const ds = planar.filter((x) => SM.dot3(x.n, N) < -0.9999).map((x) => Math.abs(SM.dot3(SM.sub3(x.c, c0), N))).filter((d) => d > 1e-6);
    if (!ds.length) throw codeError('badValue', 'thickness');
    T = Math.min(...ds);
  }
  // The outside of the bottom: facing away from the walls, lowest along n.
  const h = (x) => SM.dot3(SM.sub3(x.c, c0), n);
  const bottoms = planar.filter((x) => SM.dot3(x.n, n) < -0.9999);
  const lowest = Math.min(...bottoms.map(h));
  const outer = bottoms.filter((x) => Math.abs(h(x) - lowest) < 1e-6).sort((a, b) => areaOf(R, b.f) - areaOf(R, a.f))[0];
  if (!outer) throw codeError('badValue', 'no bottom face');
  const firstLine = outer.f.clone().outerWire().edges.find((e) => e.geomType === 'LINE');
  const xDir = firstLine ? vnorm(SM.sub3(tuple(firstLine.endPoint), tuple(firstLine.startPoint))) : (Math.abs(n[0]) < 0.9 ? vnorm(vcross([0, 1, 0], n)) : vnorm(vcross(n, [0, 0, 1])));
  const F = { o: tuple(outer.f.clone().outerWire().edges[0].startPoint), x: xDir, y: vnorm(vcross(n, xDir)), n };
  const loops = [wireLoop(outer.f.clone().outerWire(), F), ...outer.f.clone().innerWires().map((w) => wireLoop(w, F))];
  const model = SM.plateModel(loops, { origin: F.o, xDir: F.x, normal: F.n }, { ...defaults, thickness: T });
  const Rr = model.R;
  const loop = SM.panelOf(model, 1).outline[0];
  let walls = 0;
  loop.forEach((s, i) => {
    if (s.m) return;
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    if (len < 2 * (Rr + T)) return;
    const A3 = SM.toWorld(model.frame, [s.a[0], s.a[1], 0]); const B3 = SM.toWorld(model.frame, [s.b[0], s.b[1], 0]);
    const D = vnorm(SM.sub3(B3, A3));
    const d2 = [(s.b[0] - s.a[0]) / len, (s.b[1] - s.a[1]) / len];
    const W = SM.dirWorld(model.frame, SM.rightOf(d2));
    const wall = planar.find((x) => Math.abs(SM.dot3(x.n, n)) < 0.9999 && SM.dot3(x.n, W) > 1e-6 && Math.abs(SM.dot3(SM.sub3(A3, x.c), x.n)) < 1e-5 && Math.abs(SM.dot3(SM.sub3(B3, x.c), x.n)) < 1e-5);
    if (!wall) return;
    const theta = 180 - (Math.acos(Math.max(-1, Math.min(1, SM.dot3(SM.mul3(n, -1), wall.n)))) * 180) / Math.PI;
    let u = SM.sub3(n, SM.mul3(wall.n, SM.dot3(n, wall.n)));
    u = vnorm(SM.sub3(u, SM.mul3(D, SM.dot3(u, D))));
    const Lw = Math.max(...vertexPoints(wall.f).map((p) => SM.dot3(SM.sub3(p, A3), u)));
    const need = (Rr + T) * Math.tan((theta * Math.PI) / 360);
    if (!(Lw > need + 1e-6)) return;
    SM.addWall(model, 1, i, { radius: Rr, angle: theta, length: Lw, lengthType: 'outer', position: 'materialInside', up: true, kind: 'converted' });
    walls++;
  });
  if (!walls) throw codeError('badValue', 'no walls found on the edges of that face');
  return model;
}

/** Rips straight edges of a solid: a slot `gap` wide along each edge, through the corner. */
export function ripEdges(R, solid, edges, gap) {
  let out = solid;
  const all = solid.edges;
  for (const e of edges) {
    if (e.geomType !== 'LINE') throw codeError('badValue', 'the edge is not straight');
    const a = tuple(e.startPoint); const b = tuple(e.endPoint);
    const D = vnorm(SM.sub3(b, a)); const len = SM.len3(SM.sub3(b, a));
    const mid = SM.mul3(SM.add3(a, b), 0.5);
    const faces = solid.faces.filter((f) => f.edges.some((x) => x.wrapped.IsSame(e.wrapped)));
    if (faces.length < 2) throw codeError('badValue', 'the edge is not between two faces');
    const ns = faces.slice(0, 2).map((f) => { try { return vnorm(tuple(f.normalAt(mid))); } catch { return nrm(f); } });
    const inward = vnorm(SM.mul3(SM.add3(ns[0], ns[1]), -1));
    const side = vnorm(vcross(D, inward));
    // Deep enough to reach the inside corner: the nearest other edge running alongside.
    let near = Infinity;
    for (const x of all) {
      if (x.geomType !== 'LINE' || x.wrapped.IsSame(e.wrapped)) continue;
      const p = tuple(x.startPoint); const q = tuple(x.endPoint);
      const dx = vnorm(SM.sub3(q, p));
      if (Math.abs(SM.dot3(dx, D)) < 0.9999) continue;
      const r = SM.sub3(mid, p);
      const dist = SM.len3(SM.sub3(r, SM.mul3(dx, SM.dot3(r, dx))));
      if (dist > 1e-6) near = Math.min(near, dist);
    }
    const depth = Number.isFinite(near) ? near * 1.6 + gap : 10 * gap + 5;
    const m = gap + 1e-3;
    const at = (s, t) => SM.add3(SM.add3(a, SM.mul3(D, -m)), SM.add3(SM.mul3(side, s), SM.mul3(inward, t)));
    const section = R.makePolygon([at(-gap / 2, -gap), at(gap / 2, -gap), at(gap / 2, depth), at(-gap / 2, depth)]);
    const oc = R.getOC();
    const v = new oc.gp_Vec(...SM.mul3(D, len + 2 * m));
    const mk = new oc.BRepPrimAPI_MakePrism(section.wrapped, v, false, true);
    const tool = R.cast(mk.Shape()); mk.delete(); v.delete();
    out = out.cut(tool);
  }
  return out;
}

// ───────────────────────── types

defineType('sm.baseWall', {
  wb: 'sheetmetal', icon: 'smBaseWall', ko: '판금 바탕 벽', en: 'Base wall', base: 'BaseWall', placement: false,
  props: [
    P('Sketch', 'link', null, L('스케치', 'Sketch', 'Sheet metal', { linkTypes: ['sketch'], task: true })),
    ...DEFAULTS,
    P('Width', 'length', 30, L('폭 (열린 윤곽)', 'Width (open outline)', 'Sheet metal', { min: 1e-3, task: true })),
    P('Midplane', 'bool', false, L('스케치 양쪽으로', 'Both sides of the sketch', 'Sheet metal')),
    P('Reversed', 'bool', false, L('재료를 반대쪽에', 'Material on the other side', 'Sheet metal', { task: true })),
  ],
  children: (o) => [o.props.Sketch].filter(Boolean),
  hides: (o) => [o.props.Sketch].filter(Boolean),
  build: (o, ctx) => {
    const r = ctx.result(o.props.Sketch);
    if (!r.sketch) throw codeError('noSketch', o.props.Sketch ?? '');
    const F = r.frame;
    const loops = sketchLoops(r.sketch);
    let model;
    if (loops) model = SM.plateModel(loops, F, defaultsOf(o), o.props.Reversed);
    else {
      const chain = sketchChain(r.sketch);
      if (!chain) throw codeError('noProfile');
      model = SM.profileModel(chain, F, defaultsOf(o), { width: o.props.Width, reversed: o.props.Reversed, midplane: o.props.Midplane });
    }
    return finish(ctx, model);
  },
});

defineType('sm.fromSolid', {
  wb: 'sheetmetal', icon: 'smFromSolid', ko: '입체를 판금으로', en: 'Solid to sheet metal', base: 'SheetFromSolid', placement: false,
  props: [
    P('Face', 'linkSub', null, L('바닥 면', 'Bottom face', 'Sheet metal', { task: true })),
    ...DEFAULTS.map((p) => (p.key === 'Thickness' ? P('Thickness', 'length', 0, L('두께 (0: 입체에서 잼)', 'Thickness (0: measured)', 'Sheet metal', { min: 0, task: true })) : p)),
  ],
  children: (o) => [o.props.Face?.obj].filter(Boolean),
  hides: (o) => [o.props.Face?.obj].filter(Boolean),
  build: (o, ctx) => {
    const link = o.props.Face;
    if (!link?.obj) throw codeError('missingInput');
    const solid = ctx.shape(link.obj);
    const sub = (link.subs ?? []).find((s) => /^Face\d+$/.test(s));
    const face = sub ? subElement(solid, sub) : null;
    if (!face) throw codeError('badReference', sub ?? 'Face');
    return finish(ctx, sheetFromSolid(ctx.R, solid, face, defaultsOf(o)));
  },
});

const WALL_PROPS = [
  P('Length', 'length', 20, L('길이', 'Length', 'Sheet metal', { min: 1e-3, task: true })),
  P('LengthType', 'enum', 'straight', L('길이 재는 법', 'Length measured', 'Sheet metal', { ...LENGTH_TYPE_OPTIONS, task: true })),
  P('Angle', 'angle', 90, L('굽힘 각도', 'Bend angle', 'Bend', { min: 0.1, max: 179.9, task: true })),
  ...RADIUS_PROPS,
  P('Position', 'enum', 'materialOutside', L('굽힘 위치', 'Bend position', 'Bend', { ...POSITION_OPTIONS, task: true })),
  P('Offset', 'length', 0, L('오프셋', 'Offset', 'Bend', { tip: { ko: '굽힘 위치가 오프셋일 때: 모서리에서 굽힘이 시작하는 곳 (음수는 안쪽)', en: 'With the offset position: where the bend starts from the edge (negative: inward)' } })),
  P('Gap1', 'length', 0, L('시작 쪽 틈', 'Gap at the start', 'Sheet metal', { min: 0 })),
  P('Gap2', 'length', 0, L('끝 쪽 틈', 'Gap at the end', 'Sheet metal', { min: 0 })),
  P('Extend1', 'length', 0, L('시작 쪽 늘임', 'Extend at the start', 'Sheet metal')),
  P('Extend2', 'length', 0, L('끝 쪽 늘임', 'Extend at the end', 'Sheet metal')),
  P('Relief', 'enum', 'rect', L('굽힘 릴리프', 'Bend relief', 'Relief', { ...RELIEF_OPTIONS, task: true })),
  P('ReliefWidth', 'length', 1, L('릴리프 폭', 'Relief width', 'Relief', { min: 1e-3 })),
  P('ReliefDepth', 'length', 1, L('릴리프 깊이', 'Relief depth', 'Relief', { min: 0 })),
  P('Reversed', 'bool', false, L('반대쪽으로 굽힘', 'Bend the other way', 'Bend', { task: true })),
];

defineType('sm.wall', {
  wb: 'sheetmetal', icon: 'smWall', ko: '벽 (플랜지)', en: 'Wall (flange)', base: 'Wall', placement: false,
  props: [BASE(), P('Edges', 'linkSub', null, L('모서리', 'Edges', 'Sheet metal', { task: true })), ...WALL_PROPS],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const model = baseModel(ctx, o.props.Base);
    const refs = pickedRefs(ctx, { ...o.props.Edges, obj: o.props.Edges?.obj ?? o.props.Base }, model);
    if (!refs.length) throw codeError('noEdges');
    const p = o.props; const R = radiusOf(o, model);
    for (const ref of refs) {
      // An edge on the top face bends up, on the bottom face down (Reversed turns it round).
      const up = (ref.top !== false) !== Boolean(p.Reversed);
      SM.addWall(model, ref.panel, ref.edge, {
        length: p.Length, lengthType: p.LengthType, angle: p.Angle, radius: R, position: p.Position, offset: p.Offset,
        gap1: p.Gap1, gap2: p.Gap2, ext1: p.Extend1, ext2: p.Extend2, relief: p.Relief, reliefWidth: p.ReliefWidth, reliefDepth: p.ReliefDepth, up,
      });
    }
    return finish(ctx, model);
  },
});

defineType('sm.extend', {
  wb: 'sheetmetal', icon: 'smExtend', ko: '면 늘이기', en: 'Extend face', base: 'ExtendFace', placement: false,
  props: [BASE(), P('Edges', 'linkSub', null, L('모서리·옆면', 'Edges or side faces', 'Extend', { task: true })), P('Length', 'length', 10, L('늘일 길이 (음수: 줄임)', 'Length (negative: shorter)', 'Extend', { task: true }))],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const model = baseModel(ctx, o.props.Base);
    const refs = pickedRefs(ctx, { ...o.props.Edges, obj: o.props.Edges?.obj ?? o.props.Base }, model);
    if (!refs.length) throw codeError('noEdges');
    for (const ref of refs) SM.extendEdge(model, ref.panel, ref.edge, o.props.Length);
    return finish(ctx, model);
  },
});

const FOLD_POSITION = opts({ center: ['선이 굽힘 가운데', 'Line at the middle of the bend'], start: ['선에서 굽힘 시작', 'Bend starts at the line'], end: ['선에서 굽힘 끝', 'Bend ends at the line'] });

defineType('sm.foldLine', {
  wb: 'sheetmetal', icon: 'smFoldLine', ko: '선 따라 접기', en: 'Fold on a line', base: 'Fold', placement: false,
  props: [
    BASE(), P('Sketch', 'link', null, L('접는 선 스케치', 'Fold line sketch', 'Bend', { linkTypes: ['sketch'], task: true })),
    P('Angle', 'angle', 90, L('굽힘 각도', 'Bend angle', 'Bend', { min: 0.1, max: 179.9, task: true })),
    ...RADIUS_PROPS,
    P('Position', 'enum', 'center', L('선의 위치', 'Line position', 'Bend', { ...FOLD_POSITION, task: true })),
    P('Reversed', 'bool', false, L('반대쪽으로 굽힘', 'Bend the other way', 'Bend', { task: true })),
    P('FlipSide', 'bool', false, L('다른 쪽을 접음', 'Fold the other side', 'Bend', { task: true })),
  ],
  children: (o) => [o.props.Base, o.props.Sketch].filter(Boolean),
  hides: (o) => [o.props.Base, o.props.Sketch].filter(Boolean),
  build: (o, ctx) => {
    const model = baseModel(ctx, o.props.Base);
    const on = lineOnPanel(model, sketchLine(ctx, o.props.Sketch));
    const d = o.props.FlipSide ? [-on.d[0], -on.d[1]] : on.d;
    SM.foldPanel(model, on.panel, on.Q, d, { angle: o.props.Angle, radius: radiusOf(o, model), up: !o.props.Reversed, position: o.props.Position });
    return finish(ctx, model);
  },
});

defineType('sm.jog', {
  wb: 'sheetmetal', icon: 'smJog', ko: '단차 (조그)', en: 'Jog', base: 'Jog', placement: false,
  props: [
    BASE(), P('Sketch', 'link', null, L('선 스케치', 'Line sketch', 'Jog', { linkTypes: ['sketch'], task: true })),
    P('Offset', 'length', 10, L('단차 높이', 'Offset', 'Jog', { min: 1e-3, task: true })),
    P('Angle', 'angle', 90, L('굽힘 각도', 'Bend angle', 'Bend', { min: 1, max: 179, task: true })),
    ...RADIUS_PROPS,
    P('Position', 'enum', 'center', L('선의 위치', 'Line position', 'Bend', { ...FOLD_POSITION })),
    P('Reversed', 'bool', false, L('아래로', 'Downward', 'Jog', { task: true })),
    P('FlipSide', 'bool', false, L('다른 쪽을 움직임', 'Move the other side', 'Jog', { task: true })),
  ],
  children: (o) => [o.props.Base, o.props.Sketch].filter(Boolean),
  hides: (o) => [o.props.Base, o.props.Sketch].filter(Boolean),
  build: (o, ctx) => {
    const model = baseModel(ctx, o.props.Base);
    const on = lineOnPanel(model, sketchLine(ctx, o.props.Sketch));
    const d = o.props.FlipSide ? [-on.d[0], -on.d[1]] : on.d;
    SM.addJog(model, on.panel, on.Q, d, { offset: o.props.Offset, angle: o.props.Angle, radius: radiusOf(o, model), up: !o.props.Reversed, position: o.props.Position });
    return finish(ctx, model);
  },
});

defineType('sm.hem', {
  wb: 'sheetmetal', icon: 'smHem', ko: '헤밍 (접어 감기)', en: 'Hem', base: 'Hem', placement: false,
  props: [
    BASE(), P('Edges', 'linkSub', null, L('모서리', 'Edges', 'Hem', { task: true })),
    P('HemType', 'enum', 'open', L('헤밍 종류', 'Hem type', 'Hem', { ...opts({ open: ['열린 헤밍', 'Open'], closed: ['닫힌 헤밍', 'Closed'], teardrop: ['눈물방울 헤밍', 'Teardrop'] }), task: true })),
    P('Length', 'length', 8, L('접은 길이', 'Length', 'Hem', { min: 1e-3, task: true })),
    P('Gap', 'length', 2, L('틈 (열린 헤밍)', 'Gap (open hem)', 'Hem', { min: 0.02, task: true })),
    P('HemRadius', 'length', 2, L('반지름 (눈물방울)', 'Radius (teardrop)', 'Hem', { min: 0.02, task: true })),
    P('Inside', 'bool', false, L('모서리 안쪽에서 접음', 'Fold inside the edge', 'Hem', { task: true })),
    P('Reversed', 'bool', false, L('반대쪽으로 접음', 'Fold the other way', 'Hem', { task: true })),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const model = baseModel(ctx, o.props.Base);
    const refs = pickedRefs(ctx, { ...o.props.Edges, obj: o.props.Edges?.obj ?? o.props.Base }, model);
    if (!refs.length) throw codeError('noEdges');
    for (const ref of refs) SM.addHem(model, ref.panel, ref.edge, { type: o.props.HemType, length: o.props.Length, gap: o.props.Gap, radius: o.props.HemRadius, inside: o.props.Inside, up: (ref.top !== false) !== Boolean(o.props.Reversed) });
    return finish(ctx, model);
  },
});

defineType('sm.cornerRelief', {
  wb: 'sheetmetal', icon: 'smCornerRelief', ko: '모서리 릴리프', en: 'Corner relief', base: 'CornerRelief', placement: false,
  props: [
    BASE({ task: true }),
    P('Shape', 'enum', 'round', L('모양', 'Shape', 'Relief', { ...opts({ round: ['원', 'Round'], square: ['사각', 'Square'] }), task: true })),
    P('Size', 'length', 4, L('크기', 'Size', 'Relief', { min: 0.01, task: true })),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const model = baseModel(ctx, o.props.Base);
    const n = SM.addCornerReliefs(model, { shape: o.props.Shape, size: o.props.Size });
    if (!n) ctx.warn(ctx.language === 'ko' ? '두 굽힘이 만나는 모서리가 없습니다' : 'no corner where two bends meet');
    return finish(ctx, model, { corners: n });
  },
});

defineType('sm.corner', {
  wb: 'sheetmetal', icon: 'smCorner', ko: '모서리 닫기·열기', en: 'Corner', base: 'Corner', placement: false,
  props: [
    BASE({ task: true }),
    P('CornerType', 'enum', 'closed', L('모서리 종류', 'Corner type', 'Corner', { ...opts({ closed: ['닫힌 모서리', 'Closed'], overlap: ['반대로 겹침', 'Overlapped the other way'], open: ['열린 모서리', 'Open'] }), task: true })),
    P('Gap', 'length', 0.2, L('틈', 'Gap', 'Corner', { min: 0, task: true })),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const model = baseModel(ctx, o.props.Base);
    const n = SM.closeCorners(model, { type: o.props.CornerType, gap: o.props.Gap });
    if (!n) ctx.warn(ctx.language === 'ko' ? '90° 벽 둘이 만나는 모서리가 없습니다' : 'no corner where two 90° walls meet');
    return finish(ctx, model, { corners: n });
  },
});

const FORM_OPTIONS = opts({ emboss: ['엠보스 (볼록)', 'Emboss'], dimple: ['딤플 (둥근 볼록)', 'Dimple'], louver: ['루버', 'Louver'], lance: ['랜스 (들어 올린 혀)', 'Lance'] });

defineType('sm.form', {
  wb: 'sheetmetal', icon: 'smForm', ko: '성형 도구', en: 'Form tool', base: 'Form', placement: false,
  props: [
    BASE(), P('Face', 'linkSub', null, L('면', 'Face', 'Form tool', { task: true })),
    P('Tool', 'enum', 'emboss', L('도구', 'Tool', 'Form tool', { ...FORM_OPTIONS, task: true })),
    P('OffsetU', 'length', 0, L('면 가운데에서 U', 'U from the face centre', 'Form tool', { task: true })),
    P('OffsetV', 'length', 0, L('면 가운데에서 V', 'V from the face centre', 'Form tool', { task: true })),
    P('Rotation', 'angle', 0, L('회전', 'Rotation', 'Form tool')),
    P('Length', 'length', 20, L('길이', 'Length', 'Form tool', { min: 0.1, task: true })),
    P('Width', 'length', 8, L('폭', 'Width', 'Form tool', { min: 0.1, task: true })),
    P('Depth', 'length', 3, L('높이', 'Depth', 'Form tool', { min: 0.01, task: true })),
    P('Reversed', 'bool', false, L('반대쪽으로', 'Other side', 'Form tool', { task: true })),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const model = baseModel(ctx, o.props.Base);
    const [ref] = pickedRefs(ctx, { ...o.props.Face, obj: o.props.Face?.obj ?? o.props.Base }, model, { faces: true });
    if (!ref) throw codeError('missingInput', 'Face');
    const p = o.props;
    // On the bottom face the form rises the other way.
    const down = (ref.top === false) !== Boolean(p.Reversed);
    SM.addForm(model, ref.panel, { type: p.Tool, x: ref.uv[0] + p.OffsetU, y: ref.uv[1] + p.OffsetV, rotation: p.Rotation, length: p.Length, width: p.Width, depth: p.Depth, down });
    return finish(ctx, model);
  },
});

defineType('sm.junction', {
  wb: 'sheetmetal', icon: 'smJunction', ko: '이음매 (모서리 트기)', en: 'Junction (rip)', base: 'Junction', placement: false,
  props: [
    P('Edges', 'linkSub', null, L('틀 모서리', 'Edges to rip', 'Junction', { task: true })),
    P('Gap', 'length', 0.5, L('틈', 'Gap', 'Junction', { min: 0.01, task: true })),
  ],
  children: (o) => [o.props.Edges?.obj].filter(Boolean),
  hides: (o) => [o.props.Edges?.obj].filter(Boolean),
  build: (o, ctx) => {
    const link = o.props.Edges;
    if (!link?.obj) throw codeError('missingInput');
    const solid = ctx.shape(link.obj);
    const edges = (link.subs ?? []).filter((s) => /^Edge\d+$/.test(s)).map((s) => subElement(solid, s)).filter(Boolean);
    if (!edges.length) throw codeError('noEdges');
    return { shape: ripEdges(ctx.R, solid, edges, o.props.Gap) };
  },
});

/** The flat pattern of a model: { shape, lines, flat, entities }. */
function unfoldModel(R, model, placement = null) {
  const { shape, frames } = buildSheet(R, model, { flat: true });
  const ext = SM.flatExtent(model, frames);
  const drawing = flatEntities(R, model, shape, frames);
  let lines = flatBendLines(model, frames);
  const faceArea = (() => { let best = 0; for (const f of shape.faces) { if (f.geomType !== 'PLANE') continue; const n = nrm(f); if (!n || Math.abs(SM.dot3(n, model.frame.n)) < 0.9999) continue; best = Math.max(best, areaOf(R, f)); } return best; })();
  let out = shape;
  if (placement) { out = placeShape(shape, placement); lines = lines.map((l) => ({ ...l, points: l.points.map((p) => applyPoint(placement, p)) })); }
  return {
    shape: out, lines, entities: drawing.entities, drawingFrame: drawing.frame,
    flat: { size: ext.size, width: ext.size[0], length: ext.size[1], area: faceArea, bends: SM.bendTable(model), drawingSize: drawing.size },
  };
}

defineType('sm.unfold', {
  wb: 'sheetmetal', icon: 'smUnfold', ko: '펼치기', en: 'Unfold', base: 'Unfold',
  props: [
    BASE({ task: true }),
    P('UseOwnK', 'bool', false, L('자기 K 계수 사용', 'Use its own K-factor', 'Unfold', { task: true })),
    P('KFactor', 'float', 0.44, L('K 계수', 'K-factor', 'Unfold', { min: 0, max: 1, step: 0.01, task: true })),
  ],
  view: { ShapeColor: '#d9c27a' },
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const model = baseModel(ctx, o.props.Base);
    if (o.props.UseOwnK) { model.kMode = 'part'; model.K = Math.max(0, Math.min(1, o.props.KFactor)); }
    const out = unfoldModel(ctx.R, model, o.props.Placement);
    return { ...out, sheet: model, flatPattern: true };
  },
});

defineType('sm.flatSketch', {
  wb: 'sheetmetal', icon: 'smFlatSketch', ko: '펼친 모양 스케치', en: 'Flat pattern sketch', base: 'FlatSketch',
  props: [
    P('Source', 'link', null, L('펼치기·판금', 'Unfold or sheet metal', 'Unfold', { linkTypes: ['sm.unfold', ...SHEET_TYPES], task: true })),
    P('BendLines', 'bool', true, L('굽힘선 보이기', 'Show bend lines', 'Unfold', { task: true })),
  ],
  view: { LineColor: '#1f5fbf', LineWidth: 2 },
  build: (o, ctx) => {
    const r = ctx.result(o.props.Source);
    if (!r.sheet) throw codeError('badValue', `${o.props.Source} is not sheet metal`);
    const flat = r.flatPattern ? r : unfoldModel(ctx.R, SM.copyModel(r.sheet));
    const layers = o.props.BendLines ? null : ['OUTLINE', 'FORMS'];
    let lines = entityLines(flat.entities, flat.drawingFrame, { layers });
    if (o.props.Placement) lines = lines.map((l) => ({ ...l, points: l.points.map((p) => applyPoint(o.props.Placement, p)) }));
    const R = ctx.R;
    const edges = [];
    for (const l of lines) for (let i = 0; i + 1 < l.points.length; i++) if (SM.len3(SM.sub3(l.points[i + 1], l.points[i])) > 1e-9) edges.push(R.makeLine(l.points[i], l.points[i + 1]));
    return { shape: edges.length ? R.makeCompound(edges) : null, lines, entities: flat.entities, flat: flat.flat };
  },
});

// ───────────────────────── commands

const doc = (app) => app.doc();
const resultOf = (app, n) => doc(app)?.results?.get(n);
const isSheet = (app, n) => Boolean(resultOf(app, n)?.sheet);
const picks = (app) => app.selection?.() ?? [];
const sheetPick = (app, re) => { const list = picks(app).filter((s) => isSheet(app, s.obj) && re.test(s.sub ?? '')); return list.length ? { obj: list[0].obj, subs: list.filter((s) => s.obj === list[0].obj).map((s) => s.sub) } : null; };
const selSheet = (app) => app.selectedObjects().find((n) => isSheet(app, n) && !resultOf(app, n)?.flatPattern) ?? null;
const selSketch = (app) => app.selectedObjects().find((n) => doc(app)?.get(n)?.type === 'sketch') ?? null;
const sel = (app, test) => app.selectedObjects().find((n) => test(doc(app)?.get(n), resultOf(app, n))) ?? null;

createCommand('sm.baseWall', 'sm.baseWall', {
  icon: 'smBaseWall', tipKo: '고른 스케치로 판금 바탕을 만듭니다: 닫힌 윤곽은 평판, 열린 선은 굽힌 단면.', tipEn: 'Makes a sheet metal base from the selected sketch: a closed outline gives a plate, open lines a bent profile.',
  needs: (app) => Boolean(selSketch(app)), from: (app) => ({ Sketch: selSketch(app) }),
});
createCommand('sm.wall', 'sm.wall', {
  icon: 'smWall', tipKo: '판금의 고른 모서리에 굽힌 벽(플랜지)을 붙입니다. 윗면 모서리는 위로, 아랫면 모서리는 아래로 굽습니다.', tipEn: 'Adds a bent wall (flange) on the picked edges of sheet metal; a top edge bends up, a bottom edge down.',
  needs: (app) => Boolean(sheetPick(app, /^Edge\d+$/)), from: (app) => { const p = sheetPick(app, /^Edge\d+$/); return { Base: p.obj, Edges: p }; },
});
createCommand('sm.extend', 'sm.extend', {
  icon: 'smExtend', tipKo: '판금 벽의 고른 모서리(또는 옆면)를 밖으로 늘이거나 줄입니다.', tipEn: 'Moves the picked edge (or side face) of a sheet metal wall out or in.',
  needs: (app) => Boolean(sheetPick(app, /^(Edge|Face)\d+$/)), from: (app) => { const p = sheetPick(app, /^(Edge|Face)\d+$/); return { Base: p.obj, Edges: p }; },
});
createCommand('sm.foldLine', 'sm.foldLine', {
  icon: 'smFoldLine', tipKo: '판금 벽 위에 그린 스케치 선을 따라 접습니다 (판금과 스케치를 고름).', tipEn: 'Folds a sheet metal wall along a sketch line drawn on it (select the sheet metal and the sketch).',
  needs: (app) => Boolean(selSheet(app) && selSketch(app)), from: (app) => ({ Base: selSheet(app), Sketch: selSketch(app) }),
});
createCommand('sm.jog', 'sm.jog', {
  icon: 'smJog', tipKo: '스케치 선에서 두 번 반대로 굽혀 벽을 한 단 올리거나 내립니다.', tipEn: 'Steps a wall up or down with two opposite bends at a sketch line.',
  needs: (app) => Boolean(selSheet(app) && selSketch(app)), from: (app) => ({ Base: selSheet(app), Sketch: selSketch(app) }),
});
createCommand('sm.hem', 'sm.hem', {
  icon: 'smHem', tipKo: '고른 모서리를 접어 감습니다: 열린·닫힌·눈물방울 헤밍.', tipEn: 'Folds the picked edges back over the sheet: open, closed or teardrop hem.',
  needs: (app) => Boolean(sheetPick(app, /^Edge\d+$/)), from: (app) => { const p = sheetPick(app, /^Edge\d+$/); return { Base: p.obj, Edges: p }; },
});
createCommand('sm.cornerRelief', 'sm.cornerRelief', {
  icon: 'smCornerRelief', tipKo: '두 굽힘이 만나는 모서리마다 둥근 또는 사각 릴리프를 뚫습니다.', tipEn: 'Cuts a round or square relief at each corner where two bends meet.',
  needs: (app) => Boolean(selSheet(app)), from: (app) => ({ Base: selSheet(app) }),
});
createCommand('sm.corner', 'sm.corner', {
  icon: 'smCorner', tipKo: '90° 벽 둘이 만나는 모서리를 닫거나(겹침) 틈을 두고 엽니다.', tipEn: 'Closes (overlaps) or opens with a gap the corners where two 90° walls meet.',
  needs: (app) => Boolean(selSheet(app)), from: (app) => ({ Base: selSheet(app) }),
});
createCommand('sm.form', 'sm.form', {
  icon: 'smForm', tipKo: '고른 판금 면에 엠보스·딤플·루버·랜스를 찍습니다.', tipEn: 'Presses an emboss, dimple, louver or lance into the picked sheet metal face.',
  needs: (app) => Boolean(sheetPick(app, /^Face\d+$/)), from: (app) => { const p = sheetPick(app, /^Face\d+$/); return { Base: p.obj, Face: { obj: p.obj, subs: [p.subs[0]] } }; },
});
createCommand('sm.junction', 'sm.junction', {
  icon: 'smJunction', tipKo: '입체의 고른 모서리를 좁은 틈으로 틉니다 (판금으로 바꾸기 전에).', tipEn: 'Rips the picked edges of a solid with a narrow gap (before turning it into sheet metal).',
  needs: (app) => picks(app).some((s) => /^Edge\d+$/.test(s.sub ?? '') && app.hasShape(s.obj) && !isSheet(app, s.obj)),
  from: (app) => { const list = picks(app).filter((s) => /^Edge\d+$/.test(s.sub ?? '') && !isSheet(app, s.obj)); return { Edges: { obj: list[0].obj, subs: list.filter((s) => s.obj === list[0].obj).map((s) => s.sub) } }; },
});
createCommand('sm.fromSolid', 'sm.fromSolid', {
  icon: 'smFromSolid', tipKo: '두께를 준 상자 같은 입체의 바닥 면을 골라 굽힘이 있는 판금으로 바꿉니다.', tipEn: 'Turns a shelled solid into sheet metal with bends: pick its bottom face.',
  needs: (app) => picks(app).some((s) => /^Face\d+$/.test(s.sub ?? '') && app.hasShape(s.obj) && !isSheet(app, s.obj)),
  from: (app) => { const f = picks(app).find((s) => /^Face\d+$/.test(s.sub ?? '') && !isSheet(app, s.obj)); return { Face: { obj: f.obj, subs: [f.sub] } }; },
});
createCommand('sm.unfold', 'sm.unfold', {
  icon: 'smUnfold', tipKo: '판금을 펼친 모양(평판)으로 만듭니다. 굽힘 여유는 K 계수로 셉니다.', tipEn: 'Makes the flat pattern of the sheet metal; bend allowances from the K-factor.',
  needs: (app) => Boolean(selSheet(app)), from: (app) => ({ Base: selSheet(app) }),
});
createCommand('sm.flatSketch', 'sm.flatSketch', {
  icon: 'smFlatSketch', tipKo: '펼친 모양의 윤곽·굽힘선을 선 객체로 만듭니다.', tipEn: 'Makes the outline and bend lines of the flat pattern as a line object.',
  needs: (app) => Boolean(sel(app, (o, r) => r?.sheet)), from: (app) => ({ Source: sel(app, (o, r) => r?.sheet) }), task: false,
});

/** The flat pattern drawing of the selected unfold / flat sketch / sheet metal object. */
function selectedFlat(app) {
  const name = sel(app, (o, r) => r?.entities || r?.sheet);
  if (!name) return null;
  const r = resultOf(app, name);
  if (r.entities) return { name, entities: r.entities };
  const R = app.R?.() ?? null;
  if (!R) return null;
  return { name, entities: unfoldModel(R, SM.copyModel(r.sheet)).entities };
}

defineCommand('sm.exportDxf', {
  icon: 'smExportDxf', ko: '펼친 모양 DXF 내보내기', en: 'Export flat pattern to DXF',
  tipKo: '펼친 모양을 DXF 로 저장합니다: 윤곽, 위·아래 굽힘선, 굽힘 메모가 서로 다른 레이어에 들어갑니다.', tipEn: 'Saves the flat pattern as DXF: outline, up and down bend lines and bend notes on their own layers.',
  enabled: (app) => app.hasDoc() && Boolean(sel(app, (o, r) => r?.entities || r?.sheet)),
  run: (app) => {
    const f = selectedFlat(app);
    if (!f) return null;
    const text = writeDxf({ entities: f.entities, layers: [...new Map(f.entities.map((e) => [e.layerName, null])).keys()].map((name) => ({ name, color: { OUTLINE: 7, BEND_UP: 1, BEND_DOWN: 3, BEND_NOTES: 2, FORMS: 5 }[name] ?? 7 })) });
    return app.saveFile(`${doc(app).get(f.name).label}-flat.dxf`, text, 'application/dxf', 'dxf');
  },
});
defineCommand('sm.exportSvg', {
  icon: 'smExportSvg', ko: '펼친 모양 SVG 내보내기', en: 'Export flat pattern to SVG',
  tipKo: '펼친 모양을 실제 치수(mm)의 SVG 그림으로 저장합니다.', tipEn: 'Saves the flat pattern as an SVG picture at full size (mm).',
  enabled: (app) => app.hasDoc() && Boolean(sel(app, (o, r) => r?.entities || r?.sheet)),
  run: (app) => {
    const f = selectedFlat(app);
    if (!f) return null;
    return app.saveFile(`${doc(app).get(f.name).label}-flat.svg`, flatSvg(f.entities), 'image/svg+xml', 'svg');
  },
});
defineCommand('sm.bendTable', {
  icon: 'smBendTable', ko: '굽힘 표', en: 'Bend table',
  tipKo: '고른 판금의 굽힘마다 각도·반지름·K 계수·굽힘 여유를 보고서에 적습니다.', tipEn: 'Writes each bend of the selected sheet metal to the report: angle, radius, K-factor and bend allowance.',
  enabled: (app) => app.hasDoc() && Boolean(sel(app, (o, r) => r?.sheet)),
  run: (app) => {
    const name = sel(app, (o, r) => r?.sheet);
    const r = resultOf(app, name);
    const lines = bendReport(r.sheet, app.lang());
    if (r.flat) lines.push(app.lang() === 'ko' ? `펼친 크기 ${r.flat.size.map((v) => v.toFixed(3)).join(' × ')} mm` : `Flat size ${r.flat.size.map((v) => v.toFixed(3)).join(' × ')} mm`);
    app.report(lines.join('\n'));
    return lines;
  },
});

// ───────────────────────── workbench

defineWorkbench('sheetmetal', {
  icon: 'smWorkbench', ko: '판금', en: 'Sheet metal', order: 27,
  tipKo: '판금 워크벤치: 벽·굽힘·헤밍·릴리프, 펼친 모양과 DXF', tipEn: 'Sheet metal workbench: walls, bends, hems, reliefs, flat patterns and DXF',
  toolbars: [
    { id: 'sm.make', ko: '판금 만들기', en: 'Make sheet metal', items: ['sm.baseWall', { flyout: ['sm.fromSolid', 'sm.junction'], icon: 'smFromSolid', ko: '입체에서', en: 'From a solid' }] },
    {
      id: 'sm.features', ko: '판금 형상', en: 'Sheet metal features', items: [
        'sm.wall', 'sm.extend', { flyout: ['sm.foldLine', 'sm.jog'], icon: 'smFoldLine', ko: '선에서 굽힘', en: 'Bend on a line' }, 'sm.hem',
        { flyout: ['sm.cornerRelief', 'sm.corner'], icon: 'smCornerRelief', ko: '모서리', en: 'Corners' }, 'sm.form',
      ],
    },
    { id: 'sm.flat', ko: '펼치기', en: 'Flat pattern', items: ['sm.unfold', 'sm.flatSketch', { flyout: ['sm.exportDxf', 'sm.exportSvg'], icon: 'smExportDxf', ko: '내보내기', en: 'Export' }, 'sm.bendTable'] },
  ],
  menus: [{
    id: 'sheetmetal', ko: '판금', en: 'Sheet metal', items: [
      'sm.baseWall', 'sm.fromSolid', 'sm.junction', '-',
      'sm.wall', 'sm.extend', 'sm.hem',
      { sub: { ko: '선에서 굽힘', en: 'Bend on a line', icon: 'smFoldLine', items: ['sm.foldLine', 'sm.jog'] } },
      { sub: { ko: '모서리', en: 'Corners', icon: 'smCornerRelief', items: ['sm.cornerRelief', 'sm.corner'] } },
      'sm.form', '-',
      'sm.unfold', 'sm.flatSketch', 'sm.exportDxf', 'sm.exportSvg', 'sm.bendTable',
    ],
  }],
});

/** The Edge name of a wall edge of a sheet metal feature's shape (samples and tests): panel id, edge index, top face. */
export function sheetEdgeName(result, panel, edge, top = true) {
  const model = result.sheet;
  const frames = SM.panelFrames(model);
  const list = result.shape.edges;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.geomType !== 'LINE') continue;
    const ref = SM.findEdge(model, frames, tuple(e.startPoint), tuple(e.endPoint));
    if (ref && ref.panel === panel && ref.edge === edge && ref.top === top) return `Edge${i + 1}`;
  }
  return null;
}

/** The Face name of a wall's top (or bottom) face of a sheet metal feature's shape. */
export function sheetFaceName(result, panel, top = true) {
  const model = result.sheet;
  const frames = SM.panelFrames(model);
  const F = frames.get(panel)?.formed;
  const list = result.shape.faces;
  let best = null; let area = -1;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (f.geomType !== 'PLANE') continue;
    const n = nrm(f);
    if (!n || Math.abs(SM.dot3(n, F.n)) < 0.9999) continue;
    const l = SM.toLocal(F, tuple(f.center));
    if (Math.abs(l[2] - (top ? model.T : 0)) > 1e-5) continue;
    const ref = SM.findPanelFace(model, frames, tuple(f.center)) ?? panelFaceByPlane(model, frames, tuple(f.center), n);
    if (ref?.panel !== panel) continue;
    const a = f.edges.length;
    if (a > area) { area = a; best = `Face${i + 1}`; }
  }
  return best;
}

export const SHEETMETAL_LOADED = true;
