// BIM workbench object types: walls, structural members, windows and doors (they cut their host walls), roofs,
// floors, ceilings, stairs, railings, panels, equipment, spaces, the building groups (site, building, level,
// building part), axes and grids, section planes, schedules and imported elements.
//
// Each built element keeps an `ifc` note in its result (its class and, where it has one, its plan outline and
// height) that the IFC writer turns into extruded solids; the rest goes out as faceted boundaries.
import { defineType, P, typeOf } from '../core/types.js';
import { codeError } from '../core/document.js';
import { placeShape, applyPoint, applyVector, normalizePlacement, frameOf, inverse, IDENTITY } from '../core/placement.js';
import { measureShape, polygonFace, shapeFromBrepText } from '../core/geom.js';
import {
  wallBody, shapeChains, extrudePolygon, memberSolid, PROFILES, roofBody, stairBody, openingParts, openingCutter, WINDOW_PRESETS, DOOR_PRESETS,
  EQUIPMENT_PRESETS, equipmentParts, railingParts, polygonArea, perimeter, centroid2, insidePolygon, ccw, dedupe, lengthOf, profileArea, dist, vadd, vsub, vscale, vnorm,
  wallJoinEnds, REBAR_SHAPES, REBAR_SIDES, REBAR_DIRECTIONS, SIDE_AXIS, rebarLayout, barPieces, sweepBar, rebarMassPerMetre,
} from './arch-geom.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const placeAll = (pl, pts) => pts.map((p) => applyPoint(pl, p));
const rect = (l, w) => [[0, 0, 0], [l, 0, 0], [l, w, 0], [0, w, 0]];

export const OPENING_TYPES = new Set(['arch.window', 'arch.door']);
export const GROUP_TYPES = new Set(['arch.site', 'arch.building', 'arch.level', 'arch.buildingPart']);
/** Types that are not building elements (no quantities, not exported as products). */
export const NON_ELEMENT_TYPES = new Set([...GROUP_TYPES, 'arch.axis', 'arch.grid', 'arch.sectionPlane', 'arch.schedule']);

// ───────────────────────── levels move their members

/**
 * How far a level (or building part, building, site) has been raised since its members were placed: its
 * Elevation less the ReferenceElevation it had when it was made (or loaded from an older file).
 */
const raisedBy = (g) => (Number(g.props.Elevation) || 0) - (Number(g.props.ReferenceElevation ?? g.props.Elevation) || 0);

/** The height every group holding `name` (and the groups holding those) adds to it. */
function groupOffset(doc, name) {
  let dz = 0; let cur = name;
  const seen = new Set([name]);
  for (;;) {
    const g = doc.list().find((x) => GROUP_TYPES.has(x.type) && x.props.Group?.includes(cur) && !seen.has(x.name));
    if (!g) return dz;
    seen.add(g.name);
    dz += raisedBy(g);
    cur = g.name;
  }
}

/**
 * The vertical offset an element is built with: from the levels that hold it (windows and doors go with their
 * first host wall). It is read from the levels' properties, not their results, so it adds no dependency.
 */
export function levelOffset(doc, name) {
  const o = doc.get(name);
  if (!o) return 0;
  if (OPENING_TYPES.has(o.type)) { const host = o.props.Hosts?.find((h) => doc.get(h)); if (host) return groupOffset(doc, host); }
  return groupOffset(doc, name);
}

/** A built result moved up by dz: its shape and everything kept in world coordinates. */
function raiseResult(r, dz) {
  if (!r || r.error || !dz) return r;
  const up = (p) => (Array.isArray(p) ? [p[0], p[1], (p[2] ?? 0) + dz] : p);
  if (r.shape) r.shape = r.shape.translate([0, 0, dz]);
  const b = r.info?.box;
  if (b) r.info.box = { ...b, min: up(b.min), max: up(b.max) };
  if (r.info?.center) r.info.center = up(r.info.center);
  if (r.lines) r.lines = r.lines.map((l) => ({ ...l, points: l.points.map(up) }));
  if (r.labels) r.labels = r.labels.map((l) => ({ ...l, at: up(l.at) }));
  if (r.plane) r.plane = { ...r.plane, origin: up(r.plane.origin) };
  const f = r.ifc;
  if (f) {
    const pl = (x) => (x ? { ...x, base: up(x.base) } : x);
    if (f.axes) f.axes = f.axes.map((a) => ({ ...a, points: a.points.map(up) }));
    if (f.outlines) f.outlines = f.outlines.map((o) => ({ outer: o.outer.map(up), inner: o.inner ? o.inner.map(up) : null }));
    if (f.outer) f.outer = f.outer.map(up);
    if (f.holes) f.holes = f.holes.map((h) => h.map(up));
    if (typeof f.z0 === 'number') f.z0 += dz;
    if (f.placement) f.placement = pl(f.placement);
    if (f.openings) f.openings = f.openings.map((o) => ({ ...o, placement: pl(o.placement) }));
  }
  return r;
}

/**
 * The plan of an element: its Base object's edges (world, chained), else its Points (local), else a default
 * (local). Returns { chains: [{ points, closed }], local } — local chains still need the placement.
 */
function planChains(ctx, o, fallback, { closed = false } = {}) {
  if (o.props.Base) {
    const chains = shapeChains(ctx.shape(o.props.Base));
    if (!chains.length) throw codeError('noWire', o.props.Base);
    return { chains, local: false };
  }
  const pts = (o.props.Points?.length ?? 0) >= 2 ? o.props.Points : fallback();
  return { chains: [{ points: dedupe(pts, closed || Boolean(o.props.Closed)), closed: closed || Boolean(o.props.Closed) }], local: true };
}

/** A closed plan (the biggest closed chain; others inside it are holes) in world coordinates. */
function closedPlan(ctx, o, fallback) {
  const { chains, local } = planChains(ctx, o, fallback, { closed: true });
  const loops = chains.filter((c) => c.closed || c.points.length >= 3).map((c) => (local ? placeAll(o.props.Placement, c.points) : c.points));
  if (!loops.length || loops[0].length < 3) throw codeError('noWire', 'closed outline needed');
  loops.sort((a, b) => polygonArea(b) - polygonArea(a));
  const outer = ccw(loops[0]);
  const holes = loops.slice(1).filter((h) => insidePolygon(centroid2(h), outer)).map(ccw);
  return { outer, holes };
}

const flatZ = (pts) => pts.every((p) => Math.abs((p[2] ?? 0) - (pts[0][2] ?? 0)) < 1e-6);

/** Facts every element result carries: volume, area of its faces, bounding box. */
function facts(R, shape, extra = {}) {
  const m = measureShape(R, shape);
  return { volume: m.volume, area: m.area, box: m.box, ...extra };
}

// ───────────────────────── walls

export const ALIGNMENTS = ['Left', 'Center', 'Right'];

/** A placement turned about Z only (or not at all): plan offsets keep their meaning through it. */
function upright(pl) {
  const n = normalizePlacement(pl ?? IDENTITY);
  return Math.abs(n.angle) < 1e-9 || Math.abs(Math.abs(vnorm(n.axis)[2]) - 1) < 1e-9;
}

/** Whether wall x lets itself be joined to wall y. */
const considers = (x, y) => x.props.Join !== false && (!x.props.JoinWith?.length || x.props.JoinWith.includes(y.name));

/** The walls that may join wall o (both sides agree). */
function joinCandidates(doc, o) {
  if (o.props.Join === false) return [];
  return doc.list().filter((w) => w.type === 'arch.wall' && w.name !== o.name && considers(o, w) && considers(w, o));
}

/** The axis chains of a wall from its properties (world plan, before any level offset), or null. */
function wallAxesOf(doc, w) {
  const p = w.props;
  if (p.Base) {
    const r = doc.results.get(p.Base);
    if (!r?.shape || r.error) return null;
    try { return shapeChains(r.shape); } catch { return null; }
  }
  if (!upright(p.Placement)) return null;
  const closed = Boolean(p.Closed);
  const pts = (p.Points?.length ?? 0) >= 2 ? p.Points : [[0, 0, 0], [p.Length, 0, 0]];
  return [{ points: placeAll(p.Placement, dedupe(pts, closed)), closed }];
}

let joinGuard = false;
/** True when `from` needs `target` (through links, expressions and extra dependencies). */
function needs(doc, from, target) {
  const seen = new Set(); const stack = [from];
  while (stack.length) {
    const n = stack.pop();
    if (n === target) return true;
    if (seen.has(n) || !doc.get(n)) continue;
    seen.add(n);
    stack.push(...doc.dependencies(doc.get(n)));
  }
  return false;
}

/** The base lines of the walls o may join (built before o), except any that is made from o itself. */
function joinBases(doc, o) {
  if (joinGuard) return [];
  joinGuard = true;
  try { return joinCandidates(doc, o).map((w) => w.props.Base).filter((b) => b && doc.get(b) && !needs(doc, b, o.name)); } finally { joinGuard = false; }
}

/** The walls wall o joins, as { chains, width, align } in o's own height frame, overlapping it in height. */
function joinPartners(doc, o, own, dzSelf) {
  const zOf = (chains) => Math.min(...chains.flatMap((c) => c.points.map((q) => q[2] ?? 0)));
  const z0 = zOf(own); const z1 = z0 + o.props.Height;
  const out = [];
  for (const w of joinCandidates(doc, o)) {
    const axes = wallAxesOf(doc, w);
    if (!axes?.length) continue;
    const dz = levelOffset(doc, w.name) - dzSelf;
    const chains = axes.map((c) => ({ closed: c.closed, points: c.points.map((q) => [q[0], q[1], (q[2] ?? 0) + dz]) }));
    const b0 = zOf(chains);
    if (!(b0 < z1 - 1e-6 && z0 < b0 + w.props.Height - 1e-6)) continue;
    out.push({ chains, width: w.props.Width, align: w.props.Align });
  }
  return out;
}

defineType('arch.wall', {
  wb: 'arch', icon: 'archWall', ko: '벽', en: 'Wall', base: 'Wall',
  props: [
    P('Base', 'link', null, L('기준 선', 'Base', 'Wall', { tip: { ko: '벽 중심선이 되는 선·와이어·스케치', en: 'The line, wire or sketch the wall follows' } })),
    P('Points', 'vectorList', [], L('축 점 (기준이 없을 때)', 'Axis points (without a base)', 'Wall')),
    P('Closed', 'bool', false, L('닫힌 축', 'Closed axis', 'Wall')),
    P('Length', 'length', 4000, L('길이', 'Length', 'Wall', { min: 1 })),
    P('Width', 'length', 200, L('두께', 'Width', 'Wall', { min: 1 })),
    P('Height', 'length', 3000, L('높이', 'Height', 'Wall', { min: 1 })),
    P('Align', 'enum', 'Center', L('정렬', 'Alignment', 'Wall', { options: ALIGNMENTS })),
    P('Join', 'bool', true, L('다른 벽과 잇기', 'Join other walls', 'Wall', { tip: { ko: '축 끝이 다른 벽의 축 끝(L)이나 축 위(T)에 닿으면 모서리를 맞물려 겹침·틈이 없게 합니다', en: 'Where an axis end meets another wall’s axis end (L) or stops on its axis (T), the corner is mitred or trimmed so nothing overlaps and no gap is left' } })),
    P('JoinWith', 'stringList', [], L('이을 벽 (비우면 자동)', 'Join with (empty: automatic)', 'Wall', { tip: { ko: '이을 벽의 객체 이름. 비우면 축 끝이 닿는 모든 벽과 잇습니다', en: 'Object names of the walls to join; empty joins every wall whose axis meets this one' } })),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  onRename: (o, from, to) => { if (o.props.JoinWith?.includes(from)) o.props.JoinWith = o.props.JoinWith.map((h) => (h === from ? to : h)); },
  // Joins read the other walls' axes from their properties (and their base lines), never their solids: no cycles.
  extraDeps: (o, doc) => [
    ...doc.list().filter((w) => OPENING_TYPES.has(w.type) && w.props.Hosts?.includes(o.name)).map((w) => w.name),
    ...joinBases(doc, o),
  ],
  cacheKey: (o, doc) => JSON.stringify([
    joinCandidates(doc, o).map((w) => [w.name, w.props.Points, w.props.Closed, w.props.Length, w.props.Width, w.props.Height, w.props.Align, w.props.Placement, w.props.Base, w.props.Join, w.props.JoinWith, levelOffset(doc, w.name)]),
    doc.list().filter((w) => OPENING_TYPES.has(w.type) && w.props.Hosts?.includes(o.name)).map((w) => levelOffset(doc, w.name)),
  ]),
  build: (o, ctx) => {
    const p = o.props;
    const dzSelf = levelOffset(ctx.doc, o.name);
    let { chains, local } = planChains(ctx, o, () => [[0, 0, 0], [p.Length, 0, 0]]);
    // An upright placement (turned about Z only) goes into the axis, so that joins work in world plan coordinates.
    if (local && upright(p.Placement)) { chains = chains.map((c) => ({ ...c, points: placeAll(p.Placement, c.points) })); local = false; }
    if (!local && p.Join !== false) {
      const others = joinPartners(ctx.doc, o, chains, dzSelf);
      if (others.length) for (const c of chains) if (!c.closed && c.points.length >= 2) c.ends = wallJoinEnds(c.points, { width: p.Width, align: p.Align }, others);
    }
    let { body, outlines } = wallBody(ctx.R, chains, { width: p.Width, height: p.Height, align: p.Align });
    if (local) body = placeShape(body, p.Placement);
    const toWorld = (pts) => (local ? placeAll(p.Placement, pts) : pts);
    const openings = [];
    for (const w of ctx.doc.list()) {
      if (!OPENING_TYPES.has(w.type) || !w.props.Hosts?.includes(o.name)) continue;
      const depth = p.Width + 10;
      // An opening that goes with another level than this wall is cut where it is drawn.
      const rel = levelOffset(ctx.doc, w.name) - dzSelf;
      let cutter = placeShape(openingCutter(ctx.R, w.props.Width, w.props.Height, depth), w.props.Placement);
      if (rel) cutter = cutter.translate([0, 0, rel]);
      body = body.cut(cutter);
      const pl = normalizePlacement(w.props.Placement);
      openings.push({ name: w.name, width: w.props.Width, height: w.props.Height, depth, placement: { ...pl, base: [pl.base[0], pl.base[1], pl.base[2] + rel] } });
    }
    const axes = chains.map((c) => ({ points: toWorld(c.points), closed: c.closed }));
    const axisLength = axes.reduce((s, a) => s + lengthOf(a.points, a.closed), 0);
    const worldOutlines = outlines.map((ol) => ({ outer: toWorld(ol.outer), inner: ol.inner ? toWorld(ol.inner) : null }));
    const opened = openings.reduce((s, x) => s + x.width * x.height, 0);
    return {
      shape: body,
      info: facts(ctx.R, body, { length: axisLength, width: p.Width, height: p.Height, sideArea: axisLength * p.Height - opened, openings: openings.length }),
      ifc: { cls: 'IfcWall', axes, outlines: worldOutlines, height: p.Height, width: p.Width, align: p.Align, openings },
    };
  },
});

// ───────────────────────── structure (columns, beams)

defineType('arch.structure', {
  wb: 'arch', icon: 'archStructure', ko: '구조 부재', en: 'Structure', base: 'Structure',
  props: [
    P('Base', 'link', null, L('기준 선', 'Base', 'Structure', { tip: { ko: '부재가 따라가는 선(없으면 기둥은 Z, 보는 X 방향)', en: 'The line the member follows (none: a column along Z, a beam along X)' } })),
    P('Role', 'enum', 'Column', L('역할', 'Role', 'Structure', { options: ['Column', 'Beam'] })),
    P('Profile', 'enum', 'Rectangular', L('단면', 'Profile', 'Structure', { options: PROFILES })),
    P('Width', 'length', 300, L('단면 너비', 'Profile width', 'Structure', { min: 1 })),
    P('Depth', 'length', 300, L('단면 높이', 'Profile depth', 'Structure', { min: 1 })),
    P('WebThickness', 'length', 12, L('웨브 두께', 'Web thickness', 'Structure', { min: 0.1 })),
    P('FlangeThickness', 'length', 18, L('플랜지 두께', 'Flange thickness', 'Structure', { min: 0.1 })),
    P('Length', 'length', 3000, L('길이', 'Length', 'Structure', { min: 1 })),
    P('Rotation', 'angle', 0, L('단면 회전', 'Profile rotation', 'Structure')),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    const spec = { kind: p.Profile, width: p.Width, depth: p.Depth, web: p.WebThickness, flange: p.FlangeThickness, rotation: p.Rotation };
    let body = null; let length = 0;
    if (p.Base) {
      for (const c of shapeChains(ctx.shape(p.Base))) {
        const pts = c.closed ? [...c.points, c.points[0]] : c.points;
        for (let i = 0; i < pts.length - 1; i++) { const s = memberSolid(ctx.R, pts[i], pts[i + 1], spec); length += dist(pts[i], pts[i + 1]); body = body ? body.fuse(s) : s; }
      }
      if (!body) throw codeError('noWire', p.Base);
    } else {
      length = p.Length;
      body = placeShape(memberSolid(ctx.R, [0, 0, 0], p.Role === 'Beam' ? [p.Length, 0, 0] : [0, 0, p.Length], spec), p.Placement);
    }
    return { shape: body, info: facts(ctx.R, body, { length, profileArea: profileArea(p.Profile, p.Width, p.Depth, p.WebThickness, p.FlangeThickness) }), ifc: { cls: p.Role === 'Beam' ? 'IfcBeam' : 'IfcColumn' } };
  },
});

// ───────────────────────── windows and doors

function openingType(id, { door }) {
  defineType(id, {
    wb: 'arch', icon: door ? 'archDoor' : 'archWindow', ko: door ? '문' : '창', en: door ? 'Door' : 'Window', base: door ? 'Door' : 'Window',
    props: [
      P('Preset', 'enum', door ? 'Single' : 'Casement', L('종류', 'Preset', door ? 'Door' : 'Window', { options: door ? DOOR_PRESETS : WINDOW_PRESETS })),
      P('Width', 'length', door ? 900 : 1200, L('너비', 'Width', door ? 'Door' : 'Window', { min: 10 })),
      P('Height', 'length', door ? 2100 : 1200, L('높이', 'Height', door ? 'Door' : 'Window', { min: 10 })),
      P('FrameWidth', 'length', 60, L('틀 너비', 'Frame width', door ? 'Door' : 'Window', { min: 1 })),
      P('FrameDepth', 'length', 100, L('틀 깊이', 'Frame depth', door ? 'Door' : 'Window', { min: 1 })),
      P('Hosts', 'stringList', [], L('뚫을 벽 (객체 이름)', 'Hosts (walls to cut, object names)', door ? 'Door' : 'Window')),
      P('Material', 'string', '', L('재료', 'Material', 'IFC')),
    ],
    onRename: (o, from, to) => { if (o.props.Hosts?.includes(from)) o.props.Hosts = o.props.Hosts.map((h) => (h === from ? to : h)); },
    build: (o, ctx) => {
      const p = o.props;
      const parts = openingParts(ctx.R, { door, preset: p.Preset, width: p.Width, height: p.Height, frame: p.FrameWidth, depth: p.FrameDepth });
      const shape = placeShape(parts, p.Placement);
      return { shape, info: facts(ctx.R, shape, { width: p.Width, height: p.Height, openingArea: p.Width * p.Height }), ifc: { cls: door ? 'IfcDoor' : 'IfcWindow', width: p.Width, height: p.Height, preset: p.Preset, placement: normalizePlacement(p.Placement) } };
    },
  });
}
openingType('arch.window', { door: false });
openingType('arch.door', { door: true });

/**
 * Where an opening sits on a wall: at `t` (0…1) along the first axis segment of the wall's result, on its
 * centre line, `sill` above the wall's foot, facing along the wall. Returns a placement (without the height the
 * wall's level adds: the opening goes up with its host).
 */
export function placementOnWall(doc, wall, t = 0.5, sill = 0) {
  const r = doc.results.get(wall);
  const o = doc.get(wall);
  const axis = r?.ifc?.axes?.[0]?.points;
  if (!axis || axis.length < 2) return { base: [0, 0, sill], axis: [0, 0, 1], angle: 0 };
  // The longest segment holds the opening.
  let a = axis[0]; let b = axis[1];
  for (let i = 0; i < axis.length - 1; i++) if (dist(axis[i], axis[i + 1]) > dist(a, b)) { a = axis[i]; b = axis[i + 1]; }
  const d = vnorm(vsub(b, a));
  const left = [-d[1], d[0], 0];
  const w = o?.props.Width ?? 0;
  const shift = o?.props.Align === 'Left' ? w / 2 : o?.props.Align === 'Right' ? -w / 2 : 0;
  const at = vadd(vadd(a, vscale(vsub(b, a), t)), vscale(left, shift));
  return { base: [at[0], at[1], at[2] + sill - levelOffset(doc, wall)], axis: [0, 0, 1], angle: (Math.atan2(d[1], d[0]) * 180) / Math.PI };
}

// ───────────────────────── roofs, floors, ceilings, panels

defineType('arch.roof', {
  wb: 'arch', icon: 'archRoof', ko: '지붕', en: 'Roof', base: 'Roof',
  props: [
    P('Base', 'link', null, L('평면 외곽 (닫힌 와이어)', 'Base (closed wire)', 'Roof')),
    P('Points', 'vectorList', [], L('외곽 점 (기준이 없을 때)', 'Outline points (without a base)', 'Roof')),
    P('Length', 'length', 8000, L('길이', 'Length', 'Roof', { min: 1 })),
    P('Width', 'length', 6000, L('너비', 'Width', 'Roof', { min: 1 })),
    P('Angle', 'angle', 30, L('기본 경사', 'Slope', 'Roof', { min: 0.1, max: 90 })),
    P('Angles', 'floatList', [], L('변마다 경사 (90 = 박공)', 'Slope per edge (90 = gable)', 'Roof')),
    P('Overhang', 'length', 300, L('처마 내밀기', 'Overhang', 'Roof', { min: 0 })),
    P('Thickness', 'length', 200, L('두께 (0 = 꽉 참)', 'Thickness (0 = solid)', 'Roof', { min: 0 })),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    const { outer } = closedPlan(ctx, o, () => rect(p.Length, p.Width));
    if (!flatZ(outer)) throw codeError('badValue', 'the roof outline must be level');
    const { body, ridgeZ, eaveZ } = roofBody(ctx.R, outer, { angles: p.Angles, angle: p.Angle, overhang: p.Overhang, thickness: p.Thickness });
    return { shape: body, info: facts(ctx.R, body, { planArea: polygonArea(outer), ridge: ridgeZ, eave: eaveZ }), ifc: { cls: 'IfcRoof' } };
  },
});

function slabType(id, { ko, en, icon, base, cls, up, defaults, extra = [] }) {
  defineType(id, {
    wb: 'arch', icon, ko, en, base,
    props: [
      P('Base', 'link', null, L('평면 외곽 (닫힌 와이어)', 'Base (closed wire)', en)),
      P('Points', 'vectorList', [], L('외곽 점 (기준이 없을 때)', 'Outline points (without a base)', en)),
      P('Length', 'length', defaults.length, L('길이', 'Length', en, { min: 1 })),
      P('Width', 'length', defaults.width, L('너비', 'Width', en, { min: 1 })),
      P('Thickness', 'length', defaults.thickness, L('두께', 'Thickness', en, { min: 0.1 })),
      ...extra,
      P('Material', 'string', '', L('재료', 'Material', 'IFC')),
    ],
    children: (o) => [o.props.Base].filter(Boolean),
    build: (o, ctx) => {
      const p = o.props;
      let { outer, holes } = closedPlan(ctx, o, () => rect(p.Length, p.Width));
      const lift = up ? Number(p.Elevation) || 0 : 0;
      if (lift) { outer = outer.map((q) => [q[0], q[1], q[2] + lift]); holes = holes.map((h) => h.map((q) => [q[0], q[1], q[2] + lift])); }
      const dir = up ? [0, 0, 1] : [0, 0, -1];
      const body = extrudePolygon(ctx.R, outer, p.Thickness, holes, dir);
      const area = polygonArea(outer) - holes.reduce((s, h) => s + polygonArea(h), 0);
      return { shape: body, info: facts(ctx.R, body, { planArea: area, perimeter: perimeter(outer) }), ifc: flatZ(outer) ? { cls, outer, holes, z0: outer[0][2], depth: p.Thickness, dir: up ? 1 : -1 } : { cls } };
    },
  });
}
slabType('arch.floor', { ko: '바닥 슬래브', en: 'Slab', icon: 'archFloor', base: 'Slab', cls: 'IfcSlab', up: false, defaults: { length: 6000, width: 4000, thickness: 200 } });
slabType('arch.ceiling', {
  ko: '천장', en: 'Ceiling', icon: 'archCeiling', base: 'Ceiling', cls: 'IfcCovering', up: true, defaults: { length: 6000, width: 4000, thickness: 20 },
  extra: [P('Elevation', 'length', 2700, L('천장 높이', 'Ceiling height', 'Ceiling'))],
});
slabType('arch.panel', { ko: '패널', en: 'Panel', icon: 'archPanel', base: 'Panel', cls: 'IfcPlate', up: true, defaults: { length: 2400, width: 1200, thickness: 20 }, extra: [P('Elevation', 'length', 0, L('높이 올림', 'Elevation', 'Panel'))] });

// ───────────────────────── stairs, railings, equipment

defineType('arch.stairs', {
  wb: 'arch', icon: 'archStairs', ko: '계단', en: 'Stairs', base: 'Stairs',
  props: [
    P('Length', 'length', 3000, L('수평 길이', 'Run length', 'Stairs', { min: 100 })),
    P('Width', 'length', 1000, L('너비', 'Width', 'Stairs', { min: 100 })),
    P('Height', 'length', 2800, L('전체 높이', 'Total rise', 'Stairs', { min: 100 })),
    P('NumberOfSteps', 'int', 0, L('단 수 (0 = 자동)', 'Number of steps (0 = auto)', 'Stairs', { min: 0, max: 100 })),
    P('Landing', 'enum', 'None', L('참', 'Landing', 'Stairs', { options: ['None', 'Middle'] })),
    P('LandingDepth', 'length', 1000, L('참 깊이', 'Landing depth', 'Stairs', { min: 100 })),
    P('Waist', 'length', 150, L('계단판 두께', 'Waist', 'Stairs', { min: 10 })),
    P('Riser', 'length', 0, L('단 높이 (계산)', 'Riser (computed)', 'Result', { readOnly: true })),
    P('Tread', 'length', 0, L('디딤 너비 (계산)', 'Tread (computed)', 'Result', { readOnly: true })),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const { body, info } = stairBody(ctx.R, { length: p.Length, height: p.Height, steps: p.NumberOfSteps, landing: p.Landing, landingDepth: p.LandingDepth, waist: p.Waist }, p.Width);
    // The computed values are shown in the property editor.
    p.Riser = Math.round(info.riser * 100) / 100; p.Tread = Math.round(info.tread * 100) / 100;
    const shape = placeShape(body, p.Placement);
    const { profile, ...rest } = info;
    return { shape, profile, info: facts(ctx.R, shape, rest), ifc: { cls: 'IfcStair' } };
  },
});

defineType('arch.railing', {
  wb: 'arch', icon: 'archRailing', ko: '난간', en: 'Railing', base: 'Railing',
  props: [
    P('Base', 'link', null, L('기준 선', 'Base', 'Railing')),
    P('Points', 'vectorList', [], L('축 점 (기준이 없을 때)', 'Axis points (without a base)', 'Railing')),
    P('Length', 'length', 3000, L('길이', 'Length', 'Railing', { min: 1 })),
    P('Height', 'length', 1000, L('높이', 'Height', 'Railing', { min: 100 })),
    P('PostSpacing', 'length', 1000, L('기둥 간격', 'Post spacing', 'Railing', { min: 50 })),
    P('PostSize', 'length', 50, L('기둥 굵기', 'Post size', 'Railing', { min: 1 })),
    P('RailSize', 'length', 50, L('손잡이 굵기', 'Rail size', 'Railing', { min: 1 })),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    const { chains, local } = planChains(ctx, o, () => [[0, 0, 0], [p.Length, 0, 0]]);
    const parts = chains.map((c) => railingParts(ctx.R, c.closed ? [...c.points, c.points[0]] : c.points, { height: p.Height, spacing: p.PostSpacing, post: p.PostSize, rail: p.RailSize }));
    let shape = parts.length === 1 ? parts[0] : ctx.R.makeCompound(parts);
    if (local) shape = placeShape(shape, p.Placement);
    return { shape, info: facts(ctx.R, shape, { length: chains.reduce((s, c) => s + lengthOf(c.points, c.closed), 0) }), ifc: { cls: 'IfcRailing' } };
  },
});

defineType('arch.equipment', {
  wb: 'arch', icon: 'archEquipment', ko: '가구·설비', en: 'Equipment', base: 'Equipment',
  props: [
    P('Preset', 'enum', 'Table', L('종류', 'Preset', 'Equipment', { options: EQUIPMENT_PRESETS })),
    P('Length', 'length', 1200, L('길이 (X)', 'Length (X)', 'Equipment', { min: 10 })),
    P('Width', 'length', 800, L('너비 (Y)', 'Width (Y)', 'Equipment', { min: 10 })),
    P('Height', 'length', 750, L('높이 (Z)', 'Height (Z)', 'Equipment', { min: 10 })),
    P('Model', 'string', '', L('모델', 'Model', 'IFC')),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const shape = placeShape(equipmentParts(ctx.R, p.Preset, p.Length, p.Width, p.Height), p.Placement);
    return { shape, info: facts(ctx.R, shape), ifc: { cls: 'IfcFurnishingElement' } };
  },
});

// ───────────────────────── spaces

defineType('arch.space', {
  wb: 'arch', icon: 'archSpace', ko: '공간', en: 'Space', base: 'Space',
  view: { ShapeColor: '#8fbbe8', Transparency: 75 },
  props: [
    P('Base', 'link', null, L('평면 외곽 (닫힌 와이어)', 'Base (closed wire)', 'Space')),
    P('Points', 'vectorList', [], L('외곽 점 (기준이 없을 때)', 'Outline points (without a base)', 'Space')),
    P('Length', 'length', 4000, L('길이', 'Length', 'Space', { min: 1 })),
    P('Width', 'length', 3000, L('너비', 'Width', 'Space', { min: 1 })),
    P('Height', 'length', 2700, L('높이', 'Height', 'Space', { min: 1 })),
    P('Usage', 'string', '', L('용도', 'Usage', 'Space')),
    P('Area', 'float', 0, L('면적 m² (계산)', 'Area m² (computed)', 'Result', { readOnly: true })),
    P('Volume', 'float', 0, L('부피 m³ (계산)', 'Volume m³ (computed)', 'Result', { readOnly: true })),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    const { outer, holes } = closedPlan(ctx, o, () => rect(p.Length, p.Width));
    const body = extrudePolygon(ctx.R, outer, p.Height, holes);
    const area = polygonArea(outer) - holes.reduce((s, h) => s + polygonArea(h), 0);
    p.Area = Math.round(area / 1e4) / 100; p.Volume = Math.round((area * p.Height) / 1e7) / 100;
    const c = centroid2(outer);
    const size = Math.max(50, Math.sqrt(area) / 12);
    const labels = [{ at: [c[0], c[1], outer[0][2] + 1], text: `${o.label} ${p.Area.toFixed(2)} m²`, size, xDir: [1, 0, 0], normal: [0, 0, 1], align: 'center' }];
    return { shape: body, labels, info: facts(ctx.R, body, { planArea: area, floorVolume: area * p.Height, perimeter: perimeter(outer) }), ifc: flatZ(outer) ? { cls: 'IfcSpace', outer, holes, z0: outer[0][2], depth: p.Height, dir: 1 } : { cls: 'IfcSpace' } };
  },
});

// ───────────────────────── building groups

function groupType(id, { ko, en, icon, base, cls }) {
  defineType(id, {
    wb: 'arch', icon, ko, en, base, kind: 'group', group: true, placement: false,
    props: [
      P('Group', 'linkList', [], L('구성원', 'Group', en)),
      P('Elevation', 'length', 0, L('기준 높이', 'Elevation', en, { tip: { ko: '바꾸면 담긴 요소가 모두 그만큼 위아래로 움직입니다', en: 'Changing it moves every member up or down by the difference' } })),
      // The elevation the members were placed at; Elevation less this raises them (kept with the file).
      P('ReferenceElevation', 'data', null, L('놓인 높이', 'Placed at', en, { hidden: true })),
      P('Height', 'length', 0, L('층 높이', 'Height', en, { min: 0 })),
      P('Description', 'string', '', L('설명', 'Description', en)),
    ],
    onCreate: (o) => { if (typeof o.props.ReferenceElevation !== 'number') o.props.ReferenceElevation = Number(o.props.Elevation) || 0; },
    onLoad: (o) => { if (typeof o.props.ReferenceElevation !== 'number') o.props.ReferenceElevation = Number(o.props.Elevation) || 0; },
    children: (o) => o.props.Group,
    build: (o) => ({ info: { members: o.props.Group.length, elevation: o.props.Elevation, raised: raisedBy(o) }, ifc: { cls } }),
  });
}
groupType('arch.site', { ko: '대지', en: 'Site', icon: 'archSite', base: 'Site', cls: 'IfcSite' });
groupType('arch.building', { ko: '건물', en: 'Building', icon: 'archBuilding', base: 'Building', cls: 'IfcBuilding' });
groupType('arch.level', { ko: '층', en: 'Level', icon: 'archLevel', base: 'Level', cls: 'IfcBuildingStorey' });
groupType('arch.buildingPart', { ko: '건물 부분', en: 'Building part', icon: 'archBuildingPart', base: 'BuildingPart', cls: 'IfcBuildingStorey' });

// ───────────────────────── axes and grids

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const letterLabel = (i) => (i < LETTERS.length ? LETTERS[i] : `${LETTERS[Math.floor(i / LETTERS.length) - 1]}${LETTERS[i % LETTERS.length]}`);
const axisLabel = (kind, i) => (kind === 'Letters' ? letterLabel(i) : String(i + 1));
const cumulative = (spacings) => { const out = [0]; for (const s of spacings) out.push(out[out.length - 1] + Math.max(0, Number(s) || 0)); return out; };

/** Axis lines (local) across a run of spacings: lines along `dir` at offsets along `across`, with bubble labels. */
function axisSet(positions, { length, across, along, labels, bubble, start = 0 }) {
  const lines = []; const tags = [];
  positions.forEach((x, i) => {
    const a = vadd(vscale(across, x), vscale(along, -bubble)); const b = vadd(vscale(across, x), vscale(along, length));
    lines.push({ a, b });
    const ring = []; const c = vadd(a, vscale(along, -bubble / 2));
    for (let k = 0; k <= 32; k++) { const t = (k / 32) * 2 * Math.PI; ring.push(vadd(c, vadd(vscale(across, (Math.cos(t) * bubble) / 2), vscale(along, (Math.sin(t) * bubble) / 2)))); }
    tags.push({ ring, at: vadd(c, vscale(along, -bubble * 0.2)), text: axisLabel(labels, i + start) });
  });
  return { lines, tags };
}

function axisResult(ctx, o, sets) {
  const pl = o.props.Placement;
  const f = frameOf(normalizePlacement(pl));
  const edges = []; const lines = []; const labels = [];
  for (const s of sets) {
    for (const l of s.lines) {
      const a = applyPoint(pl, l.a); const b = applyPoint(pl, l.b);
      lines.push({ points: [a, b], color: '#c0392b', width: 1 });
      try { edges.push(ctx.R.makeLine(a, b)); } catch { /* zero length */ }
    }
    for (const t of s.tags) {
      lines.push({ points: t.ring.map((q) => applyPoint(pl, q)), color: '#c0392b', width: 1 });
      labels.push({ at: applyPoint(pl, t.at), text: t.text, size: o.props.BubbleSize * 0.45, xDir: f.xDir, normal: f.normal, align: 'center', color: '#c0392b' });
    }
  }
  return { lines, labels, shape: edges.length ? ctx.R.makeCompound(edges) : null, info: { axes: sets.reduce((s, x) => s + x.lines.length, 0) } };
}

defineType('arch.axis', {
  wb: 'arch', icon: 'archAxis', ko: '축선', en: 'Axis', base: 'Axis', kind: 'annotation',
  props: [
    P('Spacings', 'floatList', [3000, 3000, 3000], L('간격', 'Spacings', 'Axis')),
    P('Length', 'length', 10000, L('축 길이', 'Length', 'Axis', { min: 1 })),
    P('Labels', 'enum', 'Numbers', L('번호', 'Labels', 'Axis', { options: ['Numbers', 'Letters'] })),
    P('BubbleSize', 'length', 600, L('번호 원 크기', 'Bubble size', 'Axis', { min: 1 })),
  ],
  build: (o, ctx) => {
    const p = o.props;
    return axisResult(ctx, o, [axisSet(cumulative(p.Spacings), { length: p.Length, across: [1, 0, 0], along: [0, 1, 0], labels: p.Labels, bubble: p.BubbleSize })]);
  },
});

defineType('arch.grid', {
  wb: 'arch', icon: 'archGrid', ko: '축 체계', en: 'Axis system', base: 'AxisSystem', kind: 'annotation',
  props: [
    P('XSpacings', 'floatList', [6000, 6000, 6000], L('X 방향 간격', 'X spacings', 'Axis system')),
    P('YSpacings', 'floatList', [5000, 5000], L('Y 방향 간격', 'Y spacings', 'Axis system')),
    P('BubbleSize', 'length', 600, L('번호 원 크기', 'Bubble size', 'Axis system', { min: 1 })),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const xs = cumulative(p.XSpacings); const ys = cumulative(p.YSpacings);
    const ext = p.BubbleSize;
    const X = axisSet(xs, { length: ys[ys.length - 1] + ext, across: [1, 0, 0], along: [0, 1, 0], labels: 'Numbers', bubble: p.BubbleSize });
    const Y = axisSet(ys, { length: xs[xs.length - 1] + ext, across: [0, 1, 0], along: [1, 0, 0], labels: 'Letters', bubble: p.BubbleSize });
    return { ...axisResult(ctx, o, [X, Y]), positions: { x: xs, y: ys } };
  },
});

// ───────────────────────── reinforcing bars

/** Types that can hold bars. */
export const REBAR_HOSTS = new Set(['arch.structure', 'arch.wall', 'arch.floor', 'arch.panel', 'arch.element']);

/**
 * The frame a host is boxed in for its bars: a wall's (longest) axis segment (x along, y across, z up), a
 * member's horizontal direction, else the host's own placement (none when it follows a base line).
 */
export function hostFrame(doc, name) {
  const o = doc.get(name); const r = doc.results.get(name);
  if (!o) return IDENTITY;
  const turned = (a, b) => ({ base: [a[0], a[1], a[2] ?? 0], axis: [0, 0, 1], angle: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI });
  if (o.type === 'arch.wall') {
    const ax = r?.ifc?.axes?.[0]?.points;
    if (ax?.length >= 2) {
      let a = ax[0]; let b = ax[1];
      for (let i = 0; i < ax.length - 1; i++) if (dist(ax[i], ax[i + 1]) > dist(a, b)) { a = ax[i]; b = ax[i + 1]; }
      return turned(a, b);
    }
  }
  if (o.props.Base) {
    if (o.type === 'arch.structure') {
      const c = (() => { try { return shapeChains(doc.results.get(o.props.Base).shape)[0]; } catch { return null; } })();
      if (c && c.points.length >= 2 && Math.hypot(c.points[1][0] - c.points[0][0], c.points[1][1] - c.points[0][1]) > 1e-6) return turned(c.points[0], c.points[1]);
    }
    return IDENTITY;
  }
  return o.props.Placement ? normalizePlacement(o.props.Placement) : IDENTITY;
}

/** The host's bounding box in its frame: { min, max, size }, or null. `shape` is used up. */
export function hostBox(shape, frame) {
  try {
    const [lo, hi] = placeShape(shape, inverse(frame)).boundingBox.bounds;
    return { min: lo, max: hi, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
  } catch { return null; }
}

/** Good first values for bars in a host whose box (in its frame) is `box`: the run along its longest side. */
export function rebarDefaults(doc, name, box, shape = 'Straight') {
  const o = doc.get(name);
  const size = box?.size ?? [1, 1, 1];
  const a = [0, 1, 2].reduce((m, i) => (size[i] > size[m] ? i : m), 0);
  const direction = REBAR_DIRECTIONS[a];
  if (shape === 'ClosedStirrup') return { Shape: shape, Direction: direction, Diameter: 10, Spacing: 150 };
  const rest = [0, 1, 2].filter((i) => i !== a);
  let s = size[rest[0]] <= size[rest[1]] ? rest[0] : rest[1];
  if (o?.type === 'arch.structure' && o.props.Role === 'Beam' && a !== 2) s = 2;
  const side = { 0: 'Left', 1: 'Front', 2: 'Bottom' }[s];
  return { Shape: shape, Direction: direction, Side: side };
}

/** The side of a host's box a face (its world normal) lies on, and the longer way along it for the bars. */
export function sideOfFace(normal, frame, box) {
  const n = applyVector(inverse(frame), normal);
  const s = [0, 1, 2].reduce((m, i) => (Math.abs(n[i]) > Math.abs(n[m]) ? i : m), 0);
  const side = Object.entries(SIDE_AXIS).find(([, [ax, sign]]) => ax === s && sign === (n[s] < 0 ? -1 : 1))[0];
  const rest = [0, 1, 2].filter((i) => i !== s);
  const size = box?.size ?? [1, 1, 1];
  const a = size[rest[0]] >= size[rest[1]] ? rest[0] : rest[1];
  return { Side: side, Direction: REBAR_DIRECTIONS[a] };
}

const label2 = (ko, en) => ({ ko, en });

defineType('arch.rebar', {
  wb: 'arch', icon: 'archRebar', ko: '철근', en: 'Rebar', base: 'Rebar', placement: false,
  view: { ShapeColor: '#8b5a2b' },
  props: [
    P('Host', 'link', null, L('담는 부재', 'Host', 'Rebar', { tip: { ko: '철근이 들어갈 기둥·보·슬래브·벽', en: 'The column, beam, slab or wall the bars are in' } })),
    P('Shape', 'enum', 'Straight', L('모양', 'Shape', 'Rebar', {
      options: REBAR_SHAPES,
      optionLabels: { Straight: label2('곧은 철근', 'Straight'), LHook: label2('L 갈고리', 'L hook'), U: label2('U자 (열린 늑근)', 'U (open stirrup)'), ClosedStirrup: label2('닫힌 띠철근', 'Closed stirrup') },
    })),
    P('Diameter', 'length', 16, L('지름', 'Diameter', 'Rebar', { min: 1 })),
    P('Cover', 'length', 40, L('피복 두께', 'Cover', 'Rebar', { min: 0 })),
    P('Direction', 'enum', 'X', L('철근 방향 (부재 기준)', 'Direction (in the host)', 'Rebar', { options: REBAR_DIRECTIONS, tip: { ko: '곧은·갈고리·U 철근이 뻗는 방향, 띠철근은 늘어서는 방향', en: 'The way straight, hooked and U bars run; stirrups are spaced along it' } })),
    P('Side', 'enum', 'Bottom', L('놓이는 면', 'Side', 'Rebar', {
      options: REBAR_SIDES,
      optionLabels: { Bottom: label2('아랫면', 'Bottom'), Top: label2('윗면', 'Top'), Front: label2('앞면', 'Front'), Back: label2('뒷면', 'Back'), Left: label2('왼쪽 면', 'Left'), Right: label2('오른쪽 면', 'Right') },
    })),
    P('Distribution', 'enum', 'Spacing', L('배치', 'Distribution', 'Rebar', { options: ['Spacing', 'Count'], optionLabels: { Spacing: label2('간격으로', 'By spacing'), Count: label2('개수로', 'By count') } })),
    P('Spacing', 'length', 200, L('간격', 'Spacing', 'Rebar', { min: 10 })),
    P('Count', 'int', 4, L('개수', 'Count', 'Rebar', { min: 1, max: 1000 })),
    P('HookLength', 'length', 0, L('갈고리 길이 (0 = 지름 × 12)', 'Hook length (0 = 12 × diameter)', 'Rebar', { min: 0 })),
    P('BendRadius', 'length', 0, L('굽힘 반지름 (0 = 지름 × 2)', 'Bend radius (0 = 2 × diameter)', 'Rebar', { min: 0 })),
    P('Paths', 'data', [], L('철근 중심선 (가져온 철근)', 'Bar centre lines (imported bars)', 'Rebar', { hidden: true })),
    P('BarCount', 'int', 0, L('철근 수 (계산)', 'Bars (computed)', 'Result', { readOnly: true })),
    P('TotalLength', 'float', 0, L('전체 길이 m (계산)', 'Total length m (computed)', 'Result', { readOnly: true })),
    P('Weight', 'float', 0, L('무게 kg (계산)', 'Weight kg (computed)', 'Result', { readOnly: true })),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const d = p.Diameter;
    let bars;
    if (p.Host) {
      const frame = hostFrame(ctx.doc, p.Host);
      const box = hostBox(ctx.shape(p.Host), frame);
      if (!box) throw codeError('noShape', p.Host);
      bars = rebarLayout(box, { shape: p.Shape, diameter: d, cover: p.Cover, direction: p.Direction, side: p.Side, distribution: p.Distribution, spacing: p.Spacing, count: p.Count, hook: p.HookLength })
        .map((b) => ({ points: b.points.map((q) => applyPoint(frame, q)), closed: b.closed }));
    } else if (Array.isArray(p.Paths) && p.Paths.length) {
      bars = p.Paths.filter((b) => Array.isArray(b?.points) && b.points.length >= 2).map((b) => ({ points: b.points, closed: Boolean(b.closed) }));
    } else throw codeError('missingInput', 'Host');
    if (!bars.length) throw codeError('badValue', 'no bar fits');
    const bend = p.BendRadius > 0 ? p.BendRadius : 2 * d;
    // Bars of a set are copies of the first moved along: one sweep, then copies.
    const firstPieces = barPieces(bars[0].points, bars[0].closed, bend);
    const first = sweepBar(ctx.R, firstPieces.pieces, d);
    const solids = []; const paths = []; let total = 0;
    for (const b of bars) {
      const delta = vsub(b.points[0], bars[0].points[0]);
      const same = b.points.length === bars[0].points.length && b.closed === bars[0].closed && b.points.every((q, i) => dist(q, vadd(bars[0].points[i], delta)) < 1e-6);
      const pieces = same ? { length: firstPieces.length, polyline: firstPieces.polyline.map((q) => vadd(q, delta)) } : barPieces(b.points, b.closed, bend);
      solids.push(same ? (dist(delta, [0, 0, 0]) < 1e-9 ? first : first.clone().translate(delta)) : sweepBar(ctx.R, pieces.pieces, d));
      paths.push({ points: pieces.polyline, closed: b.closed });
      total += pieces.length;
    }
    const shape = solids.length === 1 ? solids[0] : ctx.R.makeCompound(solids);
    const weight = rebarMassPerMetre(d) * (total / 1000);
    p.BarCount = bars.length; p.TotalLength = Math.round(total) / 1000; p.Weight = Math.round(weight * 100) / 100;
    const stirrup = p.Shape === 'ClosedStirrup' || p.Shape === 'U';
    return {
      shape,
      info: facts(ctx.R, shape, { count: bars.length, barLength: firstPieces.length, length: total, weight, diameter: d }),
      ifc: { cls: 'IfcReinforcingBar', diameter: d, barLength: firstPieces.length, role: stirrup ? 'LIGATURE' : 'MAIN', paths },
    };
  },
});

// ───────────────────────── section planes

/** Objects a section plane or schedule looks at when it names none: every element with a result (not itself, its users, groups, other views). */
function everything(o, doc, { visible = false } = {}) {
  return doc.list().filter((x) => {
    if (x.name === o.name || NON_ELEMENT_TYPES.has(x.type) || typeOf(x.type)?.kind === 'group') return false;
    if (visible && x.view?.Visibility === false) return false;
    return !doc.dependencies(x).includes(o.name);
  }).map((x) => x.name);
}

defineType('arch.sectionPlane', {
  wb: 'arch', icon: 'archSectionPlane', ko: '단면 평면', en: 'Section plane', base: 'SectionPlane', kind: 'annotation',
  props: [
    P('Objects', 'linkList', [], L('자를 객체 (비우면 보이는 모두)', 'Objects (empty: everything visible)', 'Section')),
    P('Size', 'length', 10000, L('평면 표시 크기', 'Display size', 'Section', { min: 1 })),
  ],
  extraDeps: (o, doc) => (o.props.Objects.length ? [] : everything(o, doc, { visible: true })),
  cacheKey: (o, doc) => (o.props.Objects.length ? null : everything(o, doc, { visible: true }).join(',')),
  build: (o, ctx) => {
    const R = ctx.R; const oc = R.getOC();
    const pl = o.props.Placement;
    const f = frameOf(normalizePlacement(pl));
    const names = o.props.Objects.length ? o.props.Objects : everything(o, ctx.doc, { visible: true });
    const h = o.props.Size / 2;
    const corners = [[-h, -h, 0], [h, -h, 0], [h, h, 0], [-h, h, 0]].map((q) => applyPoint(pl, q));
    const big = 1e6;
    const plane = polygonFace(R, [[-big, -big, 0], [big, -big, 0], [big, big, 0], [-big, big, 0]].map((q) => applyPoint(pl, q)));
    const edges = []; const lines = [];
    for (const n of names) {
      const r = ctx.doc.results.get(n);
      if (!r?.shape || r.error) continue;
      let faces = 0;
      try { faces = r.shape.faces.length; } catch { faces = 0; }
      if (!faces) continue;
      const sec = new oc.BRepAlgoAPI_Section(r.shape.wrapped, plane.wrapped, false);
      sec.Build(new oc.Message_ProgressRange());
      const s = R.cast(sec.Shape());
      sec.delete();
      for (const c of shapeChains(s)) lines.push({ points: c.closed ? [...c.points, c.points[0]] : c.points, color: '#e03131', width: 3 });
      try { edges.push(...s.edges); } catch { /* nothing cut */ }
    }
    lines.push({ points: [...corners, corners[0]], color: '#9b59b6', width: 1 });
    return { lines, shape: edges.length ? R.makeCompound(edges) : null, info: { cut: names.length, curves: lines.length - 1 }, plane: { origin: f.origin, normal: f.normal } };
  },
});

// ───────────────────────── schedules

export const SCHEDULE_FILTERS = ['All', 'Walls', 'Openings', 'Structure', 'Rebar', 'Slabs', 'Spaces', 'Other'];
const FILTER_TYPES = {
  Walls: ['arch.wall'], Openings: ['arch.window', 'arch.door'], Structure: ['arch.structure'], Rebar: ['arch.rebar'], Slabs: ['arch.floor', 'arch.ceiling', 'arch.roof', 'arch.panel'], Spaces: ['arch.space'],
};

/**
 * The rows of a schedule: [{ name, label, type, count, length, area, volume, weight }] and totals per type. A
 * rebar row counts its bars, their whole length and their steel weight (0.00617 · d² kg per metre).
 */
export function scheduleRows(doc, names, filter = 'All', language = 'en') {
  const want = FILTER_TYPES[filter];
  const known = new Set(Object.values(FILTER_TYPES).flat());
  const rows = [];
  for (const n of names) {
    const o = doc.get(n); const r = doc.results.get(n);
    if (!o || !r || r.error) continue;
    if (want && !want.includes(o.type)) continue;
    if (filter === 'Other' && known.has(o.type)) continue;
    const i = r.info ?? {};
    if (!o.type.startsWith('arch.') && !(i.volume > 0)) continue;
    const rebar = o.type === 'arch.rebar';
    const area = rebar ? 0 : o.type === 'arch.wall' ? i.sideArea : o.type === 'arch.window' || o.type === 'arch.door' ? i.openingArea : i.planArea ?? i.area ?? 0;
    const def = typeOf(o.type);
    rows.push({ name: n, label: o.label, type: (language === 'ko' ? def?.ko : def?.en) ?? o.type, count: rebar ? i.count ?? 0 : 1, length: i.length ?? 0, area: area ?? 0, volume: i.volume ?? 0, weight: rebar ? i.weight ?? 0 : 0 });
  }
  const totals = new Map();
  for (const row of rows) {
    const t = totals.get(row.type) ?? { type: row.type, count: 0, length: 0, area: 0, volume: 0, weight: 0 };
    t.count += row.count; t.length += row.length; t.area += row.area; t.volume += row.volume; t.weight += row.weight;
    totals.set(row.type, t);
  }
  return { rows, totals: [...totals.values()] };
}

const csvCell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const fix = (v, d) => (Math.round(v * 10 ** d) / 10 ** d).toString();

/** The columns of a schedule table and CSV: [{ key, ko, en, scale, digits }] (values in m, m², m³, kg). */
export const SCHEDULE_COLUMNS = [
  { key: 'label', ko: '이름', en: 'Label' },
  { key: 'type', ko: '종류', en: 'Type' },
  { key: 'count', ko: '개수', en: 'Count', scale: 1, digits: 0 },
  { key: 'length', ko: '길이 (m)', en: 'Length (m)', scale: 1e-3, digits: 3 },
  { key: 'area', ko: '면적 (m²)', en: 'Area (m²)', scale: 1e-6, digits: 3 },
  { key: 'volume', ko: '부피 (m³)', en: 'Volume (m³)', scale: 1e-9, digits: 4 },
  { key: 'weight', ko: '무게 (kg)', en: 'Weight (kg)', scale: 1, digits: 2 },
];

/** CSV of a schedule (lengths in m, areas in m², volumes in m³, weights in kg). */
export function scheduleCsv({ rows, totals }, language = 'en') {
  const ko = language === 'ko';
  const head = SCHEDULE_COLUMNS.map((c) => (ko ? c.ko : c.en));
  const line = (r) => SCHEDULE_COLUMNS.map((c) => (c.scale == null ? r[c.key] : fix((r[c.key] ?? 0) * c.scale, c.digits))).map(csvCell).join(',');
  const out = [head.map(csvCell).join(','), ...rows.map(line), '', ...totals.map((t) => line({ ...t, label: ko ? `합계: ${t.type}` : `Total: ${t.type}` }))];
  return `${out.join('\r\n')}\r\n`;
}

defineType('arch.schedule', {
  wb: 'arch', icon: 'archSchedule', ko: '수량표', en: 'Schedule', base: 'Schedule', kind: 'data', placement: false,
  props: [
    P('Objects', 'linkList', [], L('대상 (비우면 모든 요소)', 'Objects (empty: every element)', 'Schedule')),
    P('Filter', 'enum', 'All', L('분류', 'Filter', 'Schedule', { options: SCHEDULE_FILTERS, optionLabels: { Rebar: label2('철근', 'Rebar') } })),
  ],
  // Its table opens in the middle of the window, like a spreadsheet (ui/schedule-view.js).
  centerView: 'schedule',
  onOpen: (o, app) => app.openSheet?.(o.name),
  extraDeps: (o, doc) => (o.props.Objects.length ? [] : everything(o, doc)),
  cacheKey: (o, doc) => (o.props.Objects.length ? null : `${everything(o, doc).join(',')}|${doc.language}`),
  build: (o, ctx) => {
    const names = o.props.Objects.length ? o.props.Objects : everything(o, ctx.doc);
    const table = scheduleRows(ctx.doc, names, o.props.Filter, ctx.doc.language);
    return { table, csv: scheduleCsv(table, ctx.doc.language), info: { rows: table.rows.length } };
  },
});

// ───────────────────────── imported elements

defineType('arch.element', {
  wb: 'arch', icon: 'archElement', ko: 'BIM 요소', en: 'BIM element', base: 'Element',
  props: [
    P('Brep', 'data', '', L('BREP', 'BREP', 'Element', { hidden: true })),
    P('IfcClass', 'string', 'IfcBuildingElementProxy', L('IFC 분류', 'IFC class', 'IFC')),
    P('Source', 'string', '', L('출처', 'Source', 'IFC', { readOnly: true })),
  ],
  build: (o, ctx) => {
    if (!o.props.Brep) throw codeError('noShape');
    const shape = placeShape(shapeFromBrepText(ctx.R, o.props.Brep), o.props.Placement);
    return { shape, info: facts(ctx.R, shape), ifc: { cls: o.props.IfcClass || 'IfcBuildingElementProxy' } };
  },
});

// ───────────────────────── levels move their members (applied to every element type)

/**
 * Elements are built where their properties put them, then raised by their levels (levelOffset): changing a
 * level's Elevation moves its members without touching their properties, so it is one undo step and is saved
 * with the level. Bars follow their host's built shape and are not raised again.
 */
export const LEVELLED_TYPES = ['arch.wall', 'arch.structure', 'arch.window', 'arch.door', 'arch.roof', 'arch.floor', 'arch.ceiling', 'arch.panel', 'arch.stairs', 'arch.railing', 'arch.equipment', 'arch.space', 'arch.element', 'arch.axis', 'arch.grid'];
for (const id of LEVELLED_TYPES) {
  const def = typeOf(id);
  const build = def.build; const key = def.cacheKey;
  def.cacheKey = (o, doc) => {
    const k = key?.(o, doc) ?? null; const dz = levelOffset(doc, o.name);
    return dz ? JSON.stringify([k, dz]) : k;
  };
  def.build = async (o, ctx) => raiseResult(await build(o, ctx), levelOffset(ctx.doc, o.name));
}

export const ARCH_TYPES_LOADED = true;
