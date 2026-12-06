// BIM workbench object types: walls, structural members, windows and doors (they cut their host walls), roofs,
// floors, ceilings, stairs, railings, panels, equipment, spaces, the building groups (site, building, level,
// building part), axes and grids, section planes, schedules and imported elements.
//
// Each built element keeps an `ifc` note in its result (its class and, where it has one, its plan outline and
// height) that the IFC writer turns into extruded solids; the rest goes out as faceted boundaries.
import { defineType, P, typeOf } from '../core/types.js';
import { codeError } from '../core/document.js';
import { placeShape, applyPoint, normalizePlacement, frameOf } from '../core/placement.js';
import { measureShape, polygonFace, shapeFromBrepText } from '../core/geom.js';
import {
  wallBody, shapeChains, extrudePolygon, memberSolid, PROFILES, roofBody, stairBody, openingParts, openingCutter, WINDOW_PRESETS, DOOR_PRESETS,
  EQUIPMENT_PRESETS, equipmentParts, railingParts, polygonArea, perimeter, centroid2, insidePolygon, ccw, dedupe, lengthOf, profileArea, dist, vadd, vsub, vscale, vnorm,
} from './arch-geom.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const placeAll = (pl, pts) => pts.map((p) => applyPoint(pl, p));
const rect = (l, w) => [[0, 0, 0], [l, 0, 0], [l, w, 0], [0, w, 0]];

export const OPENING_TYPES = new Set(['arch.window', 'arch.door']);
export const GROUP_TYPES = new Set(['arch.site', 'arch.building', 'arch.level', 'arch.buildingPart']);
/** Types that are not building elements (no quantities, not exported as products). */
export const NON_ELEMENT_TYPES = new Set([...GROUP_TYPES, 'arch.axis', 'arch.grid', 'arch.sectionPlane', 'arch.schedule']);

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
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  extraDeps: (o, doc) => doc.list().filter((w) => OPENING_TYPES.has(w.type) && w.props.Hosts?.includes(o.name)).map((w) => w.name),
  build: (o, ctx) => {
    const p = o.props;
    const { chains, local } = planChains(ctx, o, () => [[0, 0, 0], [p.Length, 0, 0]]);
    let { body, outlines } = wallBody(ctx.R, chains, { width: p.Width, height: p.Height, align: p.Align });
    if (local) body = placeShape(body, p.Placement);
    const toWorld = (pts) => (local ? placeAll(p.Placement, pts) : pts);
    const openings = [];
    for (const w of ctx.doc.list()) {
      if (!OPENING_TYPES.has(w.type) || !w.props.Hosts?.includes(o.name)) continue;
      const depth = p.Width + 10;
      body = body.cut(placeShape(openingCutter(ctx.R, w.props.Width, w.props.Height, depth), w.props.Placement));
      openings.push({ name: w.name, width: w.props.Width, height: w.props.Height, depth, placement: normalizePlacement(w.props.Placement) });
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
 * centre line, `sill` above the wall's foot, facing along the wall. Returns a placement.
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
  return { base: [at[0], at[1], at[2] + sill], axis: [0, 0, 1], angle: (Math.atan2(d[1], d[0]) * 180) / Math.PI };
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
      P('Elevation', 'length', 0, L('기준 높이', 'Elevation', en)),
      P('Height', 'length', 0, L('층 높이', 'Height', en, { min: 0 })),
      P('Description', 'string', '', L('설명', 'Description', en)),
    ],
    children: (o) => o.props.Group,
    build: (o) => ({ info: { members: o.props.Group.length, elevation: o.props.Elevation }, ifc: { cls } }),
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

export const SCHEDULE_FILTERS = ['All', 'Walls', 'Openings', 'Structure', 'Slabs', 'Spaces', 'Other'];
const FILTER_TYPES = {
  Walls: ['arch.wall'], Openings: ['arch.window', 'arch.door'], Structure: ['arch.structure'], Slabs: ['arch.floor', 'arch.ceiling', 'arch.roof', 'arch.panel'], Spaces: ['arch.space'],
};

/** The rows of a schedule: [{ name, label, type, count, length, area, volume }] and totals per type. */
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
    const area = o.type === 'arch.wall' ? i.sideArea : o.type === 'arch.window' || o.type === 'arch.door' ? i.openingArea : i.planArea ?? i.area ?? 0;
    const def = typeOf(o.type);
    rows.push({ name: n, label: o.label, type: (language === 'ko' ? def?.ko : def?.en) ?? o.type, count: 1, length: i.length ?? 0, area: area ?? 0, volume: i.volume ?? 0 });
  }
  const totals = new Map();
  for (const row of rows) {
    const t = totals.get(row.type) ?? { type: row.type, count: 0, length: 0, area: 0, volume: 0 };
    t.count++; t.length += row.length; t.area += row.area; t.volume += row.volume;
    totals.set(row.type, t);
  }
  return { rows, totals: [...totals.values()] };
}

const csvCell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const fix = (v, d) => (Math.round(v * 10 ** d) / 10 ** d).toString();

/** CSV of a schedule (lengths in m, areas in m², volumes in m³). */
export function scheduleCsv({ rows, totals }, language = 'en') {
  const ko = language === 'ko';
  const head = ko ? ['이름', '종류', '개수', '길이 (m)', '면적 (m²)', '부피 (m³)'] : ['Label', 'Type', 'Count', 'Length (m)', 'Area (m²)', 'Volume (m³)'];
  const line = (r) => [r.label, r.type, r.count, fix(r.length / 1000, 3), fix(r.area / 1e6, 3), fix(r.volume / 1e9, 4)].map(csvCell).join(',');
  const out = [head.map(csvCell).join(','), ...rows.map(line), '', ...totals.map((t) => line({ ...t, label: ko ? `합계: ${t.type}` : `Total: ${t.type}` }))];
  return `${out.join('\r\n')}\r\n`;
}

defineType('arch.schedule', {
  wb: 'arch', icon: 'archSchedule', ko: '수량표', en: 'Schedule', base: 'Schedule', kind: 'data', placement: false,
  props: [
    P('Objects', 'linkList', [], L('대상 (비우면 모든 요소)', 'Objects (empty: every element)', 'Schedule')),
    P('Filter', 'enum', 'All', L('분류', 'Filter', 'Schedule', { options: SCHEDULE_FILTERS })),
  ],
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

export const ARCH_TYPES_LOADED = true;
