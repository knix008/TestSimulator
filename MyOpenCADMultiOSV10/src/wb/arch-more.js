// The rest of the BIM workbench: curtain walls, pipes and their connectors, helical bars, a profile library
// with frames, fences, trusses, layered (multi-material) walls, a terrain for the site, the project group,
// external references, clones, panel cut outlines and sheets (nesting), components added to or cut from an
// element, IFC property sets and an IFC file explorer, a views manager, a survey, a model check and a
// window/door library. Loaded after arch.js (through parity-more.js).
import { defineType, P, typeOf } from '../core/types.js';
import { codeError } from '../core/document.js';
import { placeShape, applyPoint } from '../core/placement.js';
import { measureShape, polygonFace, polyhedron, brepText, shapeFromBrepText } from '../core/geom.js';
import { defineCommand, createCommand, COMMANDS } from './registry.js';
import { addProps, extendWorkbench } from './parity-util.js';
import { workingPlacement } from './draft-geom.js';
import { shapeChains, memberSolid, profileShape, profileArea, extrudePolygon, barPieces, sweepBar, dist, vadd, vsub, vscale, vnorm, vcross, polygonArea, perimeter } from './arch-geom.js';
import { LEVELLED_TYPES, REBAR_HOSTS, hostFrame, hostBox, rebarDefaults, GROUP_TYPES, placementOnWall } from './arch-types.js';
import { delaunay2 } from './reverse-fit.js';
import { readPartFile } from './assembly.js';
import { addMaterial } from './material.js';
import { parseStep } from '../io/ifc.js';
import { stemOf } from '../io/formats.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects();
const typeOfName = (app, n) => app.doc()?.get(n)?.type ?? '';
const selOf = (app, ...types) => sel(app).filter((n) => types.includes(typeOfName(app, n)));
const lineOf = (app) => sel(app).find((n) => app.hasShape(n) && !typeOfName(app, n).startsWith('arch.')) ?? null;
const onPlane = (app, extra = {}) => ({ Placement: workingPlacement(app.doc()), ...extra });
const facts = (R, shape, extra = {}) => { const m = measureShape(R, shape); return { volume: m.volume, area: m.area, box: m.box, ...extra }; };
const fuseAll = (parts) => parts.reduce((a, b) => (a ? a.fuse(b) : b), null);
const compound = (R, parts) => (parts.length === 1 ? parts[0] : R.makeCompound(parts));

/** The straight runs of a Base (or one run of `length` along X from the placement). */
function runsOf(o, ctx, length) {
  if (o.props.Base) {
    const runs = [];
    for (const c of shapeChains(ctx.shape(o.props.Base))) {
      const pts = c.closed ? [...c.points, c.points[0]] : c.points;
      for (let i = 0; i + 1 < pts.length; i++) if (dist(pts[i], pts[i + 1]) > 1e-6) runs.push([pts[i], pts[i + 1]]);
    }
    if (!runs.length) throw codeError('noWire', o.props.Base);
    return runs;
  }
  return [[applyPoint(o.props.Placement, [0, 0, 0]), applyPoint(o.props.Placement, [length, 0, 0])]];
}
const along = (a, b, t) => vadd(a, vscale(vsub(b, a), t));

// ───────────────────────── curtain wall

defineType('arch.curtainWall', {
  wb: 'arch', icon: 'archCurtainWall', ko: '커튼월', en: 'Curtain wall', base: 'CurtainWall',
  props: [
    P('Base', 'link', null, L('기준 선', 'Base', 'Curtain wall')),
    P('Length', 'length', 4000, L('길이 (기준 선이 없을 때)', 'Length (without a base)', 'Curtain wall', { min: 1 })),
    P('Height', 'length', 3000, L('높이', 'Height', 'Curtain wall', { min: 1 })),
    P('VerticalSpacing', 'length', 1200, L('세로 멀리언 간격', 'Vertical mullion spacing', 'Curtain wall', { min: 10 })),
    P('HorizontalSpacing', 'length', 1500, L('가로 멀리언 간격', 'Horizontal mullion spacing', 'Curtain wall', { min: 10 })),
    P('MullionWidth', 'length', 50, L('멀리언 너비', 'Mullion width', 'Curtain wall', { min: 1 })),
    P('MullionDepth', 'length', 120, L('멀리언 깊이', 'Mullion depth', 'Curtain wall', { min: 1 })),
    P('PanelThickness', 'length', 20, L('유리 두께', 'Panel thickness', 'Curtain wall', { min: 0.1 })),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  build: (o, ctx) => {
    const p = o.props; const R = ctx.R; const parts = []; let panels = 0; let mullions = 0;
    const spec = { kind: 'Rectangular', width: p.MullionWidth, depth: p.MullionDepth };
    for (const [a, b] of runsOf(o, ctx, p.Length)) {
      const len = dist(a, b); const up = [0, 0, p.Height];
      const nv = Math.max(1, Math.round(len / p.VerticalSpacing)); const nh = Math.max(1, Math.round(p.Height / p.HorizontalSpacing));
      for (let i = 0; i <= nv; i++) { const q = along(a, b, i / nv); parts.push(memberSolid(R, q, vadd(q, up), spec)); mullions++; }
      for (let j = 0; j <= nh; j++) { const z = [0, 0, (p.Height * j) / nh]; parts.push(memberSolid(R, vadd(a, z), vadd(b, z), spec)); mullions++; }
      const n = vnorm(vcross(vsub(b, a), [0, 0, 1]));
      for (let i = 0; i < nv; i++) {
        for (let j = 0; j < nh; j++) {
          const q0 = along(a, b, i / nv); const q1 = along(a, b, (i + 1) / nv); const z0 = [0, 0, (p.Height * j) / nh]; const z1 = [0, 0, (p.Height * (j + 1)) / nh];
          const quad = [vadd(q0, z0), vadd(q1, z0), vadd(q1, z1), vadd(q0, z1)].map((q) => vadd(q, vscale(n, -p.PanelThickness / 2)));
          parts.push(extrudePolygon(R, quad, p.PanelThickness, [], n)); panels++;
        }
      }
    }
    const shape = compound(R, parts);
    return { shape, info: facts(R, shape, { panels, mullions }), ifc: { cls: 'IfcCurtainWall' } };
  },
});

// ───────────────────────── pipes and connectors

defineType('arch.pipe', {
  wb: 'arch', icon: 'archPipe', ko: '배관', en: 'Pipe', base: 'Pipe',
  props: [
    P('Base', 'link', null, L('기준 선', 'Base', 'Pipe')),
    P('Length', 'length', 2000, L('길이 (기준 선이 없을 때)', 'Length (without a base)', 'Pipe', { min: 1 })),
    P('Diameter', 'length', 100, L('바깥 지름', 'Outer diameter', 'Pipe', { min: 1 })),
    P('WallThickness', 'length', 5, L('관 두께', 'Wall thickness', 'Pipe', { min: 0.1 })),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  build: (o, ctx) => {
    const p = o.props; const runs = runsOf(o, ctx, p.Length);
    const spec = { kind: 'Tube', width: p.Diameter, depth: p.Diameter, web: p.WallThickness };
    const shape = fuseAll(runs.map(([a, b]) => memberSolid(ctx.R, a, b, spec)));
    const length = runs.reduce((s, [a, b]) => s + dist(a, b), 0);
    return { shape, info: facts(ctx.R, shape, { length, ends: [runs[0][0], runs[runs.length - 1][1]], diameter: p.Diameter, bore: p.Diameter - 2 * p.WallThickness }), ifc: { cls: 'IfcPipeSegment' } };
  },
});

defineType('arch.pipeConnector', {
  wb: 'arch', icon: 'archPipeConnector', ko: '배관 이음', en: 'Pipe connector', base: 'PipeConnector',
  props: [
    P('Pipes', 'linkList', [], L('잇는 배관', 'Pipes', 'Pipe')),
    P('Sleeve', 'length', 10, L('덧살 두께', 'Sleeve thickness', 'Pipe', { min: 0 })),
  ],
  build: (o, ctx) => {
    const pipes = o.props.Pipes.map((n) => ctx.result(n));
    if (pipes.length < 2) throw codeError('badValue', 'two pipes');
    // The meeting point: the pair of pipe ends closest to each other.
    let best = null;
    for (const ea of pipes[0].info.ends) for (const eb of pipes[1].info.ends) { const d = dist(ea, eb); if (!best || d < best.d) best = { d, at: along(ea, eb, 0.5) }; }
    const r = Math.max(...pipes.map((x) => x.info.diameter)) / 2 + o.props.Sleeve;
    const bore = Math.min(...pipes.map((x) => x.info.bore)) / 2;
    let shape = ctx.R.makeSphere(r).translate(best.at);
    if (bore > 0) shape = shape.cut(ctx.R.makeSphere(bore).translate(best.at));
    for (const n of o.props.Pipes) shape = shape.cut(ctx.shape(n));
    const kind = pipes.length === 2 ? 'Elbow' : pipes.length === 3 ? 'Tee' : 'Cross';
    return { shape, info: facts(ctx.R, shape, { kind, gap: best.d, at: best.at }), ifc: { cls: 'IfcPipeFitting' } };
  },
});

// ───────────────────────── helical bars

defineType('arch.helicalRebar', {
  wb: 'arch', icon: 'archHelicalRebar', ko: '나선 철근', en: 'Helical rebar', base: 'Rebar',
  props: [
    P('Host', 'link', null, L('담는 부재', 'Host', 'Rebar')),
    P('Diameter', 'length', 10, L('철근 지름', 'Bar diameter', 'Rebar', { min: 1 })),
    P('Pitch', 'length', 100, L('나선 간격', 'Pitch', 'Rebar', { min: 1 })),
    P('Cover', 'length', 30, L('피복', 'Cover', 'Rebar', { min: 0 })),
    P('Radius', 'length', 150, L('나선 반지름 (담는 부재가 없을 때)', 'Helix radius (without a host)', 'Rebar', { min: 1 })),
    P('Height', 'length', 1000, L('높이 (담는 부재가 없을 때)', 'Height (without a host)', 'Rebar', { min: 1 })),
  ],
  build: (o, ctx) => {
    const p = o.props; const R = ctx.R;
    let center = applyPoint(p.Placement, [0, 0, 0]); let radius = p.Radius; let height = p.Height;
    if (p.Host) {
      const box = measureShape(R, ctx.shape(p.Host)).box;
      center = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, box.min[2] + p.Cover];
      radius = Math.min(box.max[0] - box.min[0], box.max[1] - box.min[1]) / 2 - p.Cover - p.Diameter / 2;
      height = box.max[2] - box.min[2] - 2 * p.Cover;
    }
    if (!(radius > p.Diameter) || !(height > p.Pitch / 4)) throw codeError('badValue', 'helix size');
    const spine = R.makeHelix(p.Pitch, height, radius, center, [0, 0, 1]);
    const s = spine.startPoint; const tg = spine.tangentAt(0);
    const disk = R.assembleWire([R.makeCircle(p.Diameter / 2, [s.x, s.y, s.z], [tg.x, tg.y, tg.z])]);
    const shape = R.genericSweep(disk, R.assembleWire([spine]), { frenet: true }, false);
    const turns = height / p.Pitch; const barLength = turns * Math.hypot(2 * Math.PI * radius, p.Pitch);
    return { shape, info: { ...facts(R, shape), turns, radius, barLength, mass: 0.00617 * p.Diameter ** 2 * barLength / 1000 }, ifc: { cls: 'IfcReinforcingBar' } };
  },
});

// ───────────────────────── profile library and frames

/** Library sections: [kind, width, depth, web, flange] in millimetres. */
export const PROFILE_SIZES = {
  IPE200: ['I', 100, 200, 5.6, 8.5], IPE300: ['I', 150, 300, 7.1, 10.7], HEA200: ['H', 200, 190, 6.5, 10], HEA300: ['H', 300, 290, 8.5, 14],
  UPN200: ['C', 75, 200, 8.5, 11.5], 'L100x10': ['L', 100, 100, 10, 10], T100: ['T', 100, 100, 11, 11], 'CHS168x8': ['Tube', 168.3, 168.3, 8, 8],
  'Round100': ['Round', 100, 100, 0, 0], 'Rect200x300': ['Rectangular', 200, 300, 0, 0], Custom: null,
};
export const PROFILE_SIZE_NAMES = Object.keys(PROFILE_SIZES);
const sectionOf = (props) => {
  const s = PROFILE_SIZES[props.Size];
  return s ? { kind: s[0], width: s[1], depth: s[2], web: s[3], flange: s[4] } : { kind: props.Kind, width: props.Width, depth: props.Depth, web: props.WebThickness, flange: props.FlangeThickness };
};

defineType('arch.profile', {
  wb: 'arch', icon: 'archProfile', ko: '단면 형상', en: 'Profile', base: 'Profile',
  props: [
    P('Size', 'enum', 'IPE200', L('규격', 'Size', 'Profile', { options: PROFILE_SIZE_NAMES })),
    P('Kind', 'enum', 'I', L('모양 (사용자 정의)', 'Shape (custom)', 'Profile', { options: ['Rectangular', 'I', 'H', 'C', 'L', 'T', 'Round', 'Tube'] })),
    P('Width', 'length', 100, L('너비 (사용자 정의)', 'Width (custom)', 'Profile', { min: 1 })),
    P('Depth', 'length', 200, L('높이 (사용자 정의)', 'Depth (custom)', 'Profile', { min: 1 })),
    P('WebThickness', 'length', 6, L('웨브 두께 (사용자 정의)', 'Web thickness (custom)', 'Profile', { min: 0.1 })),
    P('FlangeThickness', 'length', 9, L('플랜지 두께 (사용자 정의)', 'Flange thickness (custom)', 'Profile', { min: 0.1 })),
  ],
  build: (o, ctx) => {
    const R = ctx.R; const s = sectionOf(o.props);
    const p = profileShape(s.kind, s.width, s.depth, s.web, s.flange);
    let face;
    if (p.radius != null) {
      const ring = (r) => R.assembleWire([R.makeCircle(r, [0, 0, 0], [0, 0, 1])]);
      face = p.inner > 1e-6 ? R.makeFace(ring(p.radius), [ring(p.inner)]) : R.makeFace(ring(p.radius));
    } else face = polygonFace(R, p.points.map(([x, y]) => [x, y, 0]));
    const shape = placeShape(face, o.props.Placement);
    return { shape, info: { section: s, profileArea: profileArea(s.kind, s.width, s.depth, s.web, s.flange) } };
  },
});

defineType('arch.frame', {
  wb: 'arch', icon: 'archFrame', ko: '골조', en: 'Frame', base: 'Frame',
  props: [
    P('Base', 'link', null, L('따라갈 선', 'Base', 'Frame')),
    P('Profile', 'link', null, L('단면 형상', 'Profile', 'Frame', { linkTypes: ['arch.profile'] })),
    P('Rotation', 'angle', 0, L('단면 회전', 'Profile rotation', 'Frame')),
    P('Material', 'string', '', L('재료', 'Material', 'IFC')),
  ],
  build: (o, ctx) => {
    const prof = o.props.Profile && ctx.doc.get(o.props.Profile);
    if (!prof) throw codeError('missingInput', 'Profile');
    if (!o.props.Base) throw codeError('missingInput', 'Base');
    const spec = { ...sectionOf(prof.props), rotation: o.props.Rotation };
    const runs = runsOf(o, ctx, 0);
    const shape = fuseAll(runs.map(([a, b]) => memberSolid(ctx.R, a, b, spec)));
    return { shape, info: facts(ctx.R, shape, { members: runs.length, length: runs.reduce((s, [a, b]) => s + dist(a, b), 0) }), ifc: { cls: 'IfcMember' } };
  },
});

// ───────────────────────── fence and truss

defineType('arch.fence', {
  wb: 'arch', icon: 'archFence', ko: '울타리', en: 'Fence', base: 'Fence',
  props: [
    P('Base', 'link', null, L('따라갈 선', 'Base', 'Fence')),
    P('Length', 'length', 5000, L('길이 (기준 선이 없을 때)', 'Length (without a base)', 'Fence', { min: 1 })),
    P('Height', 'length', 1500, L('높이', 'Height', 'Fence', { min: 1 })),
    P('PostSpacing', 'length', 2000, L('기둥 간격', 'Post spacing', 'Fence', { min: 10 })),
    P('PostSize', 'length', 80, L('기둥 굵기', 'Post size', 'Fence', { min: 1 })),
    P('PanelThickness', 'length', 20, L('판 두께', 'Panel thickness', 'Fence', { min: 0.1 })),
  ],
  build: (o, ctx) => {
    const p = o.props; const R = ctx.R; const parts = []; let posts = 0; let sections = 0;
    const post = { kind: 'Rectangular', width: p.PostSize, depth: p.PostSize };
    for (const [a, b] of runsOf(o, ctx, p.Length)) {
      const n = Math.max(1, Math.ceil(dist(a, b) / p.PostSpacing));
      for (let i = 0; i <= n; i++) { const q = along(a, b, i / n); parts.push(memberSolid(R, q, vadd(q, [0, 0, p.Height]), post)); posts++; }
      for (let i = 0; i < n; i++) {
        const q0 = along(a, b, i / n); const q1 = along(a, b, (i + 1) / n); const lift = [0, 0, p.Height * 0.1];
        parts.push(memberSolid(R, vadd(q0, vadd(lift, [0, 0, p.Height * 0.4])), vadd(q1, vadd(lift, [0, 0, p.Height * 0.4])), { kind: 'Rectangular', width: p.PanelThickness, depth: p.Height * 0.8 })); sections++;
      }
    }
    const shape = compound(R, parts);
    return { shape, info: facts(R, shape, { posts, sections }), ifc: { cls: 'IfcRailing' } };
  },
});

export const TRUSS_KINDS = ['Pratt', 'Howe', 'Warren'];
/** The bars of a plane truss in its XZ plane: [[a, b], …] (chords, posts and diagonals). */
export function trussBars(kind, length, height, panels) {
  const n = Math.max(1, Math.round(panels)); const dx = length / n; const bars = [];
  const lo = (i) => [i * dx, 0, 0]; const hi = (i) => [i * dx, 0, height];
  bars.push([lo(0), lo(n)], [hi(0), hi(n)]);
  if (kind === 'Warren') {
    for (let i = 0; i < n; i++) bars.push(i % 2 ? [hi(i), lo(i + 1)] : [lo(i), hi(i + 1)]);
    bars.push([lo(0), hi(0)], [lo(n), hi(n)]);
  } else {
    for (let i = 0; i <= n; i++) bars.push([lo(i), hi(i)]);
    for (let i = 0; i < n; i++) {
      const left = i < n / 2;
      const pratt = kind === 'Pratt';
      // Pratt: diagonals slope down towards the middle; Howe: up towards it.
      bars.push(left === pratt ? [hi(i), lo(i + 1)] : [lo(i), hi(i + 1)]);
    }
  }
  return bars;
}

defineType('arch.truss', {
  wb: 'arch', icon: 'archTruss', ko: '트러스', en: 'Truss', base: 'Truss',
  props: [
    P('Kind', 'enum', 'Pratt', L('형식', 'Kind', 'Truss', { options: TRUSS_KINDS })),
    P('Length', 'length', 6000, L('경간', 'Span', 'Truss', { min: 10 })),
    P('Height', 'length', 1200, L('높이', 'Height', 'Truss', { min: 10 })),
    P('Panels', 'int', 6, L('칸 수', 'Panels', 'Truss', { min: 1 })),
    P('RodSize', 'length', 60, L('부재 굵기', 'Member size', 'Truss', { min: 1 })),
  ],
  build: (o, ctx) => {
    const p = o.props; const spec = { kind: 'Rectangular', width: p.RodSize, depth: p.RodSize };
    const bars = trussBars(p.Kind, p.Length, p.Height, p.Panels);
    const shape = placeShape(compound(ctx.R, bars.map(([a, b]) => memberSolid(ctx.R, a, b, spec))), p.Placement);
    return { shape, info: facts(ctx.R, shape, { members: bars.length }), ifc: { cls: 'IfcMember' } };
  },
});

// ───────────────────────── layered materials (walls take their width from them)

defineType('arch.multiMaterial', {
  wb: 'arch', icon: 'archMultiMaterial', ko: '복합 재료', en: 'Multi-material', base: 'MultiMaterial', kind: 'data', placement: false,
  props: [
    P('Names', 'stringList', ['Concrete', 'Insulation', 'Plaster'], L('층 재료', 'Layer materials', 'Layers')),
    P('Thicknesses', 'floatList', [200, 100, 15], L('층 두께 (mm)', 'Layer thicknesses (mm)', 'Layers')),
  ],
  build: (o) => {
    const layers = o.props.Names.map((name, i) => ({ name, thickness: Number(o.props.Thicknesses[i]) || 0 }));
    return { info: { layers, total: layers.reduce((s, l) => s + l.thickness, 0) } };
  },
});
/** The total thickness of a multi-material object's layers. */
export const layersTotal = (mm) => mm.props.Names.reduce((s, _n, i) => s + (Number(mm.props.Thicknesses[i]) || 0), 0);

{
  const wall = addProps('arch.wall', P('MultiMaterial', 'link', null, L('복합 재료 (너비를 정함)', 'Multi-material (sets the width)', 'Wall', { linkTypes: ['arch.multiMaterial'] })));
  const build = wall.build;
  wall.build = (o, ctx) => {
    const mm = o.props.MultiMaterial && ctx.doc.get(o.props.MultiMaterial);
    const total = mm ? layersTotal(mm) : 0;
    return build(total > 0 ? { ...o, props: { ...o.props, Width: total } } : o, ctx);
  };
}

// ───────────────────────── terrain

/** A terrain solid from survey points [[x, y, z], …]: their Delaunay surface on a base `depth` below the lowest. */
export function terrainSolid(R, points, depth) {
  const pts = points.filter((q) => q.length >= 3 && q.every(Number.isFinite));
  if (pts.length < 3) throw codeError('badValue', 'terrain points');
  const tris = delaunay2(pts.map((q) => [q[0], q[1]]));
  const n = pts.length; const zb = Math.min(...pts.map((q) => q[2])) - depth;
  const all = [...pts, ...pts.map((q) => [q[0], q[1], zb])];
  const faces = [];
  const edges = new Map();
  for (const [a, b, c] of tris) {
    faces.push([a, b, c], [c + n, b + n, a + n]);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) { const k = u < v ? `${u},${v}` : `${v},${u}`; edges.set(k, edges.has(k) ? null : [u, v]); }
  }
  for (const e of edges.values()) if (e) faces.push([e[1], e[0], e[0] + n, e[1] + n]);
  return { solid: polyhedron(R, all, faces), triangles: tris.length };
}

defineType('arch.terrain', {
  wb: 'arch', icon: 'archTerrain', ko: '지형', en: 'Terrain', base: 'Terrain',
  props: [
    P('Points', 'vectorList', [[0, 0, 0], [20000, 0, 500], [20000, 15000, 1500], [0, 15000, 800], [10000, 7500, 2000]], L('측량 점', 'Survey points', 'Terrain')),
    P('Depth', 'length', 1000, L('바닥 깊이', 'Base depth', 'Terrain', { min: 1 })),
  ],
  build: (o, ctx) => {
    const { solid, triangles } = terrainSolid(ctx.R, o.props.Points, o.props.Depth);
    const shape = placeShape(solid, o.props.Placement);
    return { shape, info: facts(ctx.R, shape, { triangles }), ifc: { cls: 'IfcGeographicElement' } };
  },
});
addProps('arch.site', P('Terrain', 'link', null, L('지형', 'Terrain', 'Site', { linkTypes: ['arch.terrain'] })));

// ───────────────────────── project, reference, clone

defineType('arch.project', {
  wb: 'arch', icon: 'archProject', ko: '프로젝트', en: 'Project', base: 'Project', kind: 'group', group: true, placement: false,
  props: [
    P('Group', 'linkList', [], L('구성원', 'Group', 'Project')),
    P('Description', 'string', '', L('설명', 'Description', 'Project')),
    P('LengthUnit', 'enum', 'Millimetre', L('길이 단위', 'Length unit', 'Project', { options: ['Millimetre', 'Metre'] })),
  ],
  children: (o) => o.props.Group,
  build: (o) => ({ info: { members: o.props.Group.length }, ifc: { cls: 'IfcProject' } }),
});
GROUP_TYPES.add('arch.project');

defineType('arch.reference', {
  wb: 'arch', icon: 'archReference', ko: '외부 참조', en: 'External reference', base: 'Reference',
  props: [
    P('File', 'string', '', L('파일', 'File', 'Reference', { readOnly: true })),
    P('Brep', 'data', '', L('모양', 'Shape', 'Reference', { hidden: true })),
  ],
  build: (o, ctx) => {
    if (!o.props.Brep) throw codeError('missingInput', 'File');
    const shape = placeShape(shapeFromBrepText(ctx.R, o.props.Brep), o.props.Placement);
    return { shape, info: facts(ctx.R, shape, { file: o.props.File }), ifc: { cls: 'IfcBuildingElementProxy' } };
  },
});

defineType('arch.clone', {
  wb: 'arch', icon: 'archClone', ko: '복제', en: 'Clone', base: 'Clone',
  props: [
    P('Source', 'link', null, L('원본', 'Source', 'Clone')),
    P('Scale', 'float', 1, L('배율', 'Scale', 'Clone', { min: 0.001 })),
  ],
  build: (o, ctx) => {
    let shape = ctx.shape(o.props.Source);
    if (Math.abs(o.props.Scale - 1) > 1e-9) shape = shape.scale(o.props.Scale);
    shape = placeShape(shape, o.props.Placement);
    const src = ctx.result(o.props.Source);
    return { shape, info: facts(ctx.R, shape, { source: o.props.Source }), ifc: { cls: src.ifc?.cls ?? 'IfcBuildingElementProxy' } };
  },
});

// ───────────────────────── panel cuts and sheets (nesting)

/** The outline of a panel's largest flat face, laid flat at the origin: { points, area, width, height }. */
function panelOutline(R, shape) {
  let best = null;
  for (const f of shape.faces) {
    if (f.geomType !== 'PLANE') continue;
    const a = R.measureArea(f);
    if (!best || a > best.a) best = { a, f };
  }
  if (!best) throw codeError('badValue', 'no flat face');
  const n = best.f.normalAt(); const nz = vnorm([n.x, n.y, n.z]);
  const ux = Math.abs(nz[2]) > 0.9 ? [1, 0, 0] : vnorm(vcross([0, 0, 1], nz)); const uy = vcross(nz, ux);
  const raw = best.f.outerWire().edges.flatMap((e) => [e.startPoint]).map((q) => [q.x, q.y, q.z]);
  const flat = raw.map((q) => [q[0] * ux[0] + q[1] * ux[1] + q[2] * ux[2], q[0] * uy[0] + q[1] * uy[1] + q[2] * uy[2]]);
  const mx = Math.min(...flat.map((q) => q[0])); const my = Math.min(...flat.map((q) => q[1]));
  const points = flat.map(([x, y]) => [x - mx, y - my, 0]);
  return { points, area: best.a, width: Math.max(...points.map((q) => q[0])), height: Math.max(...points.map((q) => q[1])) };
}

defineType('arch.panelCut', {
  wb: 'arch', icon: 'archPanelCut', ko: '패널 재단 외곽', en: 'Panel cut', base: 'PanelCut',
  props: [P('Source', 'link', null, L('패널', 'Panel', 'Panel cut'))],
  build: (o, ctx) => {
    const out = panelOutline(ctx.R, ctx.shape(o.props.Source));
    const shape = placeShape(polygonFace(ctx.R, out.points), o.props.Placement);
    return { shape, outline: out.points, info: { area: out.area, width: out.width, height: out.height, perimeter: perimeter(out.points) } };
  },
});

/** Shelf packing: rectangles { w, h } into sheets of W × H with a margin; returns [{ sheet, x, y, rotated }]. */
export function shelfPack(items, W, H, gap = 10) {
  const order = items.map((it, i) => ({ ...it, i })).sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h));
  const out = new Array(items.length); let sheet = 0; let x = gap; let y = gap; let row = 0;
  for (const it of order) {
    let { w, h } = it; let rotated = false;
    if (w > W - 2 * gap && h <= W - 2 * gap) { [w, h] = [h, w]; rotated = true; }
    if (w > W - 2 * gap || h > H - 2 * gap) { out[it.i] = null; continue; }
    if (x + w > W - gap) { x = gap; y += row + gap; row = 0; }
    if (y + h > H - gap) { sheet++; x = gap; y = gap; row = 0; }
    out[it.i] = { sheet, x, y, rotated };
    x += w + gap; row = Math.max(row, h);
  }
  return out;
}

defineType('arch.panelSheet', {
  wb: 'arch', icon: 'archPanelSheet', ko: '패널 시트', en: 'Panel sheet', base: 'PanelSheet',
  props: [
    P('Cuts', 'linkList', [], L('재단 외곽', 'Cuts', 'Sheet')),
    P('SheetWidth', 'length', 2440, L('시트 너비', 'Sheet width', 'Sheet', { min: 10 })),
    P('SheetHeight', 'length', 1220, L('시트 높이', 'Sheet height', 'Sheet', { min: 10 })),
    P('Gap', 'length', 10, L('간격', 'Gap', 'Sheet', { min: 0 })),
  ],
  build: (o, ctx) => {
    const p = o.props; const R = ctx.R;
    const cuts = p.Cuts.map((n) => ctx.result(n).outline ?? []).filter((x) => x.length >= 3);
    const sizes = cuts.map((pts) => ({ w: Math.max(...pts.map((q) => q[0])), h: Math.max(...pts.map((q) => q[1])) }));
    const spots = shelfPack(sizes, p.SheetWidth, p.SheetHeight, p.Gap);
    const sheets = Math.max(0, ...spots.filter(Boolean).map((s) => s.sheet)) + 1;
    const faces = [];
    for (let s = 0; s < sheets; s++) {
      const c = [[0, 0], [p.SheetWidth, 0], [p.SheetWidth, p.SheetHeight], [0, p.SheetHeight]].map(([x, y]) => [x, y - s * (p.SheetHeight + 200), 0]);
      faces.push(R.assembleWire(c.map((q, k) => R.makeLine(q, c[(k + 1) % 4]))));
    }
    let used = 0;
    cuts.forEach((pts, i) => {
      const at = spots[i]; if (!at) return;
      const placed = pts.map(([x, y]) => (at.rotated ? [y, x] : [x, y])).map(([x, y]) => [x + at.x, y + at.y - at.sheet * (p.SheetHeight + 200), 0.1]);
      faces.push(polygonFace(R, placed)); used += polygonArea(pts);
    });
    const parts = faces.filter(Boolean);
    const shape = parts.length ? placeShape(compound(R, parts), p.Placement) : null;
    return { shape, info: { sheets, placed: spots.filter(Boolean).length, unplaced: spots.filter((x) => !x).length, fill: used / (sheets * p.SheetWidth * p.SheetHeight) } };
  },
});

// ───────────────────────── components (additions and subtractions), IFC properties

export const COMPONENT_TYPES = [...LEVELLED_TYPES.filter((t) => !['arch.axis', 'arch.grid', 'arch.space', 'arch.window', 'arch.door'].includes(t)), 'arch.curtainWall', 'arch.pipe', 'arch.frame', 'arch.fence', 'arch.truss'];
for (const id of COMPONENT_TYPES) {
  const def = addProps(id,
    P('Additions', 'linkList', [], L('더할 객체', 'Additions', 'Components')),
    P('Subtractions', 'linkList', [], L('뺄 객체', 'Subtractions', 'Components')));
  if (!def || def.componentsWrapped) continue;
  def.componentsWrapped = true;
  const build = def.build; const children = def.children;
  def.children = (o) => [...(children?.(o) ?? []), ...(o.props.Additions ?? []), ...(o.props.Subtractions ?? [])];
  def.build = async (o, ctx) => {
    const r = await build(o, ctx);
    const adds = o.props.Additions ?? []; const subs = o.props.Subtractions ?? [];
    if (!r?.shape || (!adds.length && !subs.length)) return r;
    let shape = r.shape;
    for (const n of adds) shape = shape.fuse(ctx.shape(n));
    for (const n of subs) shape = shape.cut(ctx.shape(n));
    return { ...r, shape, info: { ...(r.info ?? {}), ...facts(ctx.R, shape), additions: adds.length, subtractions: subs.length }, ifc: { cls: r.ifc?.cls } };
  };
}
const IFC_PROPERTY_TYPES = [...new Set([...COMPONENT_TYPES, 'arch.window', 'arch.door', 'arch.space', 'arch.rebar', 'arch.helicalRebar', 'arch.pipeConnector', 'arch.clone', 'arch.reference', 'arch.terrain'])];
for (const id of IFC_PROPERTY_TYPES) addProps(id, P('IfcProperties', 'text', '', L('IFC 속성 (Pset.이름=값 줄마다)', 'IFC properties (Pset.Name=Value per line)', 'IFC')));

// ───────────────────────── commands: elements

const baseFrom = (app) => { const b = lineOf(app); return b ? { Base: b } : {}; };
createCommand('arch.curtainWall', 'arch.curtainWall', { icon: 'archCurtainWall', ko: '커튼월', en: 'Curtain wall', tipKo: '선택한 선을 따라(없으면 X 방향으로) 멀리언과 유리판으로 된 커튼월을 만듭니다.', tipEn: 'Makes a curtain wall of mullions and glass panels along the selected line (or along X).', props: onPlane, from: baseFrom, hide: (p) => [p.Base].filter(Boolean) });
createCommand('arch.pipe', 'arch.pipe', { icon: 'archPipe', ko: '배관', en: 'Pipe', tipKo: '선택한 선을 따라(없으면 X 방향으로) 속이 빈 관을 만듭니다.', tipEn: 'Makes a hollow pipe along the selected line (or along X).', props: onPlane, from: baseFrom, hide: (p) => [p.Base].filter(Boolean) });
defineCommand('arch.pipeConnector', {
  icon: 'archPipeConnector', ko: '배관 이음', en: 'Pipe connector', tipKo: '선택한 배관 두 개(이상)가 만나는 끝에 이음(엘보·티)을 만듭니다.', tipEn: 'Makes a connector (elbow, tee) where the selected pipes meet.',
  enabled: (app) => app.hasDoc() && selOf(app, 'arch.pipe').length >= 2,
  run: (app) => app.create('arch.pipeConnector', { props: { Pipes: selOf(app, 'arch.pipe') }, task: false }),
});
defineCommand('arch.helicalRebar', {
  icon: 'archHelicalRebar', ko: '나선 철근', en: 'Helical rebar', tipKo: '선택한 기둥 안에 피복을 두고 나선 철근을 감습니다(없으면 작업 평면에).', tipEn: 'Winds a helical bar inside the selected column, keeping the cover (or on the working plane).',
  enabled: (app) => app.hasDoc(),
  run: (app) => { const host = sel(app).find((n) => REBAR_HOSTS.has(typeOfName(app, n))); return app.create('arch.helicalRebar', { props: host ? { Host: host } : onPlane(app), task: true }); },
});
function rebarShapeCommand(id, icon, ko, en, tipKo, tipEn, shape) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc() && sel(app).some((n) => REBAR_HOSTS.has(typeOfName(app, n)) && app.hasShape(n)),
    run: (app) => {
      const host = sel(app).find((n) => REBAR_HOSTS.has(typeOfName(app, n)) && app.hasShape(n));
      const doc = app.doc(); const box = hostBox(app.result(host).shape.clone(), hostFrame(doc, host));
      return app.create('arch.rebar', { props: { Host: host, ...rebarDefaults(doc, host, box, shape), Shape: shape }, task: true });
    },
  });
}
rebarShapeCommand('arch.rebarU', 'archRebarU', 'U자 철근', 'U-shape rebar', '선택한 부재 안에 U자로 구부린 철근을 넣습니다.', 'Puts U-shaped bars inside the selected member.', 'U');
rebarShapeCommand('arch.rebarL', 'archRebarL', 'L자 철근', 'L-shape rebar', '선택한 부재 안에 한쪽 끝을 갈고리로 구부린 L자 철근을 넣습니다.', 'Puts L-shaped (hooked) bars inside the selected member.', 'LHook');
createCommand('arch.profile', 'arch.profile', { icon: 'archProfile', ko: '단면 형상', en: 'Profile', tipKo: '규격표(IPE·HEA·UPN·L·T·CHS 등)에서 고른 단면 형상을 작업 평면에 만듭니다. 골조에 씁니다.', tipEn: 'Makes a section profile from the size table (IPE, HEA, UPN, L, T, CHS …) on the working plane; frames use it.', props: onPlane });
defineCommand('arch.frame', {
  icon: 'archFrame', ko: '골조', en: 'Frame', tipKo: '선택한 선(또는 와이어·스케치)의 변마다 선택한 단면 형상을 따라 부재를 만듭니다.', tipEn: 'Sweeps the selected profile along every edge of the selected line, wire or sketch.',
  enabled: (app) => app.hasDoc() && Boolean(lineOf(app)) && selOf(app, 'arch.profile').length === 1,
  run: (app) => app.create('arch.frame', { props: { Base: lineOf(app), Profile: selOf(app, 'arch.profile')[0] }, task: false, hide: [lineOf(app), selOf(app, 'arch.profile')[0]] }),
});
createCommand('arch.fence', 'arch.fence', { icon: 'archFence', ko: '울타리', en: 'Fence', tipKo: '선택한 선을 따라 기둥과 판으로 된 울타리를 만듭니다.', tipEn: 'Makes a fence of posts and panels along the selected line.', props: onPlane, from: baseFrom, hide: (p) => [p.Base].filter(Boolean) });
createCommand('arch.truss', 'arch.truss', { icon: 'archTruss', ko: '트러스', en: 'Truss', tipKo: '프랫·하우·워런 형식의 평면 트러스를 만듭니다.', tipEn: 'Makes a plane truss (Pratt, Howe or Warren).', props: onPlane });
defineCommand('arch.multiMaterial', {
  icon: 'archMultiMaterial', ko: '복합 재료', en: 'Multi-material', tipKo: '층마다 재료와 두께를 둔 복합 재료를 만들고, 선택한 벽에 연결해 벽 두께를 층 두께의 합으로 맞춥니다.', tipEn: 'Makes a layered material (a material and a thickness per layer) and links it to the selected walls, whose width becomes the sum of the layers.',
  enabled: (app) => app.hasDoc(),
  run: (app) => {
    const walls = selOf(app, 'arch.wall');
    const name = app.transact('multi-material', () => {
      const mm = app.doc().addObject('arch.multiMaterial', { label: app.doc().uniqueLabel(T(app, '복합 재료', 'MultiMaterial')) }).name;
      for (const w of walls) app.doc().setProp(w, 'MultiMaterial', mm);
      return mm;
    });
    app.recompute?.();
    return name;
  },
});
createCommand('arch.terrain', 'arch.terrain', { icon: 'archTerrain', ko: '지형', en: 'Terrain', tipKo: '측량 점들을 삼각망으로 이어 지형 덩어리를 만들고 선택한 대지에 연결합니다.', tipEn: 'Makes a terrain mass from survey points joined into triangles, and links it to the selected site.', task: false });
const terrainCmd = COMMANDS.get('arch.terrain');
{
  const run = terrainCmd.run;
  terrainCmd.run = async (app) => {
    const site = selOf(app, 'arch.site')[0];
    const name = await run(app);
    if (name && site) { app.transact('terrain', () => { app.doc().setProp(site, 'Terrain', name); }); await app.recompute?.(); }
    return name;
  };
}
createCommand('arch.project', 'arch.project', { icon: 'archProject', ko: '프로젝트', en: 'Project', tipKo: '선택한 대지·건물을 담는 프로젝트(맨 위 묶음)를 만듭니다.', tipEn: 'Makes a project (the top group) holding the selected sites and buildings.', from: (app) => ({ Group: sel(app) }), task: false });
defineCommand('arch.reference', {
  icon: 'archReference', ko: '외부 참조', en: 'External reference', tipKo: '다른 파일(.myocad·STEP·BREP)의 모양을 참조 객체로 가져와 작업 평면에 둡니다.', tipEn: 'Brings the shape of another file (.myocad, STEP, BREP) in as a reference object on the working plane.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: '.myocad,.step,.stp,.brep,.brp', multiple: false });
    if (!files?.length) return null;
    await app.kernel?.();
    const f = files[0]; const R = app.R();
    const shape = await readPartFile(R, f.name, f.bytes ?? new Uint8Array(await f.arrayBuffer?.()));
    return app.create('arch.reference', { props: { ...onPlane(app), File: f.name, Brep: brepText(R, shape) }, task: false, label: stemOf(f.name) });
  },
});
defineCommand('arch.clone', {
  icon: 'archClone', ko: '복제', en: 'Clone', tipKo: '선택한 요소를 따라 바뀌는 복제본을 만듭니다(위치·배율만 다름).', tipEn: 'Makes a clone that follows the selected element (only its placement and scale differ).',
  enabled: (app) => app.hasDoc() && sel(app).length === 1 && app.hasShape(sel(app)[0]),
  run: (app) => app.create('arch.clone', { props: { Source: sel(app)[0] }, task: true }),
});
defineCommand('arch.panelCut', {
  icon: 'archPanelCut', ko: '패널 재단 외곽', en: 'Panel cut', tipKo: '선택한 패널의 가장 넓은 면 외곽을 평평하게 펼쳐 재단 도형으로 만듭니다.', tipEn: 'Lays the outline of the selected panels’ largest face flat as a cutting shape.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => app.hasShape(n)),
  run: async (app) => {
    const made = [];
    for (const n of sel(app).filter((x) => app.hasShape(x))) made.push(await app.create('arch.panelCut', { props: { Source: n }, task: false }));
    return made;
  },
});
defineCommand('arch.nest', {
  icon: 'archNest', ko: '시트에 배치', en: 'Nest on sheets', tipKo: '선택한 재단 외곽(패널이면 먼저 외곽을 만듦)을 정한 크기의 시트에 줄지어 배치하고 시트 수와 채움률을 알려 줍니다.', tipEn: 'Packs the selected cuts (panels get a cut first) in rows on sheets of a size, and reports the sheets used and how full they are.',
  enabled: (app) => app.hasDoc() && sel(app).length > 0,
  run: async (app) => {
    const cuts = [];
    for (const n of sel(app)) {
      if (typeOfName(app, n) === 'arch.panelCut') cuts.push(n);
      else if (app.hasShape(n)) cuts.push(await app.create('arch.panelCut', { props: { Source: n }, task: false }));
    }
    const name = await app.create('arch.panelSheet', { props: { Cuts: cuts.filter(Boolean) }, task: false, hide: cuts.filter(Boolean) });
    const info = app.result(name)?.info;
    if (info) app.report?.(T(app, `시트 ${info.sheets}장, 배치 ${info.placed}개, 채움 ${(info.fill * 100).toFixed(1)}%`, `${info.sheets} sheets, ${info.placed} placed, ${(info.fill * 100).toFixed(1)}% full`), 'log');
    return name;
  },
});

// ───────────────────────── commands: components, materials, IFC

const componentHost = (app) => { const s = sel(app); const host = [...s].reverse().find((n) => COMPONENT_TYPES.includes(typeOfName(app, n))); return host ? { host, others: s.filter((n) => n !== host) } : null; };
function componentCommand(id, icon, ko, en, tipKo, tipEn, key) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc() && (componentHost(app)?.others.length ?? 0) > 0,
    run: async (app) => {
      const c = componentHost(app); if (!c) return null;
      app.transact(en, () => {
        const o = app.doc().get(c.host);
        app.doc().setProp(c.host, key, [...new Set([...(o.props[key] ?? []), ...c.others])]);
        if (key === 'Subtractions') app.doc().setProp(c.host, 'Additions', (o.props.Additions ?? []).filter((x) => !c.others.includes(x)));
      });
      app.setVisibility?.(c.others, false);
      await app.recompute?.();
      return c.host;
    },
  });
}
componentCommand('arch.addComponent', 'archAddComponent', '구성 요소 더하기', 'Add component', '선택한 객체들을 마지막에 고른 요소에 더합니다(합쳐진 모양이 됩니다).', 'Adds the selected objects to the element picked last (its shape becomes the union).', 'Additions');
componentCommand('arch.removeComponent', 'archRemoveComponent', '구성 요소 빼기', 'Remove component', '선택한 객체들의 모양을 마지막에 고른 요소에서 파냅니다.', 'Cuts the selected objects’ shapes out of the element picked last.', 'Subtractions');
defineCommand('arch.mergeWalls', {
  icon: 'archMergeWalls', ko: '벽 합치기', en: 'Merge walls', tipKo: '선택한 벽들을 첫 벽 하나로 합칩니다(나머지는 그 벽의 구성 요소가 됩니다).', tipEn: 'Merges the selected walls into the first one (the others become its additions).',
  enabled: (app) => app.hasDoc() && selOf(app, 'arch.wall').length >= 2,
  run: async (app) => {
    const [first, ...rest] = selOf(app, 'arch.wall');
    app.transact('merge walls', () => { const o = app.doc().get(first); app.doc().setProp(first, 'Additions', [...new Set([...(o.props.Additions ?? []), ...rest])]); });
    app.setVisibility?.(rest, false);
    await app.recompute?.();
    return first;
  },
});
/** Library materials offered for building elements (the material workbench has them all). */
export const BIM_MATERIALS = ['concrete', 'steel-s235', 'wood-pine', 'glass', 'al-6061', 'oak'];
const BIM_MATERIAL_NAMES = { concrete: { ko: '콘크리트', en: 'Concrete' }, 'steel-s235': { ko: '구조용 강재', en: 'Structural steel' }, 'wood-pine': { ko: '소나무 목재', en: 'Pine wood' }, glass: { ko: '유리', en: 'Glass' }, 'al-6061': { ko: '알루미늄', en: 'Aluminium' }, oak: { ko: '참나무', en: 'Oak' } };
defineCommand('arch.material', {
  icon: 'archMaterial', ko: '재료 지정', en: 'Set material', tipKo: '재료 라이브러리에서 고른 재료를 만들어 선택한 요소에 지정합니다(재료 이름도 IFC 재료로 나갑니다).', tipEn: 'Makes a material from the library and assigns it to the selected elements (its name goes out as their IFC material).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const objs = sel(app);
    const v = await app.form({ ko: '재료 지정', en: 'Set material', icon: 'archMaterial', fields: [{ key: 'lib', ko: '재료', en: 'Material', kind: 'enum', value: 'concrete', options: BIM_MATERIALS, optionLabels: BIM_MATERIAL_NAMES }] });
    if (!v) return null;
    let name = null;
    app.transact('material', () => {
      name = addMaterial(app.doc(), { libraryId: v.lib, objects: objs, language: app.lang?.() ?? 'en' });
      for (const n of objs) { const o = app.doc().get(n); if (o && 'Material' in o.props) app.doc().setProp(n, 'Material', BIM_MATERIAL_NAMES[v.lib].en); }
    });
    await app.recompute?.();
    return name;
  },
});
defineCommand('arch.ifcProperties', {
  icon: 'archIfcProperties', ko: 'IFC 속성', en: 'IFC properties', tipKo: '선택한 요소의 IFC 속성 집합(Pset.이름=값)을 편집합니다. IFC로 내보낼 때 속성 집합으로 나갑니다.', tipEn: 'Edits the IFC property sets (Pset.Name=Value) of the selected elements; they go out as property sets in IFC files.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => 'IfcProperties' in (app.doc().get(n)?.props ?? {})),
  run: async (app) => {
    const objs = sel(app).filter((n) => 'IfcProperties' in (app.doc().get(n)?.props ?? {}));
    const v = await app.form({ ko: 'IFC 속성', en: 'IFC properties', icon: 'archIfcProperties', fields: [
      { key: 'note', kind: 'note', ko: '한 줄에 하나: Pset_WallCommon.FireRating=60 (이름 앞 점이 없으면 Pset_MyOpenCAD)', en: 'One per line: Pset_WallCommon.FireRating=60 (no dot: Pset_MyOpenCAD)' },
      { key: 'text', ko: '속성', en: 'Properties', kind: 'text', value: app.doc().get(objs[0]).props.IfcProperties ?? '' },
    ] });
    if (!v) return null;
    app.transact('IFC properties', () => { for (const n of objs) app.doc().setProp(n, 'IfcProperties', v.text); });
    return objs;
  },
});

/** Entity counts of an IFC file by type, the products first: [[type, count], …]. */
export function ifcSummary(text) {
  const { schema, entities } = parseStep(text);
  const counts = new Map();
  for (const e of entities.values()) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  const rows = [...counts].sort((a, b) => b[1] - a[1]);
  const products = rows.filter(([t]) => /^IFC(WALL|SLAB|DOOR|WINDOW|COLUMN|BEAM|ROOF|STAIR|RAILING|SPACE|BUILDINGSTOREY|BUILDING$|SITE|PLATE|MEMBER|COVERING|CURTAINWALL|PIPE|REINFORCINGBAR|FURNISHING|BUILDINGELEMENTPROXY)/.test(t));
  return { schema, total: entities.size, rows, products };
}
defineCommand('arch.ifcExplorer', {
  icon: 'archIfcExplorer', ko: 'IFC 탐색기', en: 'IFC explorer', tipKo: 'IFC 파일을 가져오지 않고 열어 스키마와 요소 종류별 개수를 봅니다.', tipEn: 'Opens an IFC file without importing it and shows its schema and the count of each kind of element.',
  enabled: () => true,
  run: async (app) => {
    const files = await app.openFiles({ accept: '.ifc', multiple: false });
    if (!files?.length) return null;
    const f = files[0];
    const text = typeof f.text === 'function' ? await f.text() : new TextDecoder().decode(f.bytes);
    const s = ifcSummary(text);
    const lines = (s.products.length ? s.products : s.rows).slice(0, 30).map(([t, c]) => ({ kind: 'note', ko: `${t}: ${c}`, en: `${t}: ${c}` }));
    await app.form({ ko: `IFC 탐색기: ${f.name}`, en: `IFC explorer: ${f.name}`, icon: 'archIfcExplorer', fields: [{ key: 'h', kind: 'note', ko: `스키마 ${s.schema}, 엔티티 ${s.total}개`, en: `Schema ${s.schema}, ${s.total} entities` }, ...lines.map((l, i) => ({ key: `l${i}`, ...l }))] });
    return s;
  },
});

// ───────────────────────── commands: views, survey, check, library

defineCommand('arch.viewsManager', {
  icon: 'archViewsManager', ko: '뷰 관리자', en: 'Views manager', tipKo: '층을 골라 그 층의 요소만 보이게 하거나 모두 다시 보이게 합니다.', tipEn: 'Shows only the elements of a chosen level, or everything again.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const doc = app.doc();
    const levels = doc.list().filter((o) => GROUP_TYPES.has(o.type) && o.type !== 'arch.project');
    const v = await app.form({ ko: '뷰 관리자', en: 'Views manager', icon: 'archViewsManager', fields: [{ key: 'view', ko: '보기', en: 'View', kind: 'enum', value: 'All', options: ['All', ...levels.map((l) => l.name)], optionLabels: { All: { ko: '모두', en: 'All' }, ...Object.fromEntries(levels.map((l) => [l.name, { ko: l.label, en: l.label }])) } }] });
    if (!v) return null;
    const elements = doc.list().filter((o) => o.type.startsWith('arch.') && !GROUP_TYPES.has(o.type) && app.hasShape(o.name)).map((o) => o.name);
    if (v.view === 'All') { app.setVisibility(elements, true); return elements; }
    const inside = new Set(); const walk = (n) => { for (const m of doc.get(n)?.props.Group ?? []) { inside.add(m); walk(m); } }; walk(v.view);
    app.setVisibility(elements.filter((n) => !inside.has(n)), false);
    app.setVisibility(elements.filter((n) => inside.has(n)), true);
    return [...inside];
  },
});

/** Survey rows of objects: [{ name, label, length, area, volume }] from their built results. */
export function surveyRows(doc, names) {
  return names.map((n) => {
    const o = doc.get(n); const r = doc.results.get(n); const i = r?.info ?? {};
    return { name: n, label: o?.label ?? n, length: i.length ?? i.barLength ?? 0, area: i.area ?? 0, volume: i.volume ?? 0 };
  });
}
defineCommand('arch.survey', {
  icon: 'archSurvey', ko: '측정 조사', en: 'Survey', tipKo: '선택한 요소의 길이·면적·부피를 표로 보여 주고 CSV로 복사할 수 있게 기록합니다.', tipEn: 'Lists the length, area and volume of the selected elements and logs them as CSV.',
  enabled: (app) => app.hasDoc() && sel(app).length > 0,
  run: async (app) => {
    await app.recompute?.();
    const rows = surveyRows(app.doc(), sel(app));
    const f = (x, d) => Number(x).toFixed(d);
    const csv = ['label,length_m,area_m2,volume_m3', ...rows.map((r) => `${r.label},${f(r.length / 1000, 3)},${f(r.area / 1e6, 3)},${f(r.volume / 1e9, 4)}`)].join('\n');
    app.report?.(csv, 'log');
    await app.form({ ko: '측정 조사', en: 'Survey', icon: 'archSurvey', fields: rows.map((r, i) => ({ key: `r${i}`, kind: 'note', ko: `${r.label}: 길이 ${f(r.length / 1000, 3)} m · 면적 ${f(r.area / 1e6, 3)} m² · 부피 ${f(r.volume / 1e9, 4)} m³`, en: `${r.label}: length ${f(r.length / 1000, 3)} m · area ${f(r.area / 1e6, 3)} m² · volume ${f(r.volume / 1e9, 4)} m³` })) });
    return rows;
  },
});

/** Problems of BIM elements: errors, empty or non-solid shapes, missing IFC classes. [{ name, problem }] */
export function checkElements(doc) {
  const out = [];
  for (const o of doc.list()) {
    if (!o.type.startsWith('arch.') || GROUP_TYPES.has(o.type) || typeOf(o.type)?.kind === 'data') continue;
    const r = doc.results.get(o.name);
    if (!r) continue;
    if (r.error) { out.push({ name: o.name, problem: 'error' }); continue; }
    if (['arch.axis', 'arch.grid', 'arch.sectionPlane', 'arch.schedule', 'arch.profile', 'arch.panelCut', 'arch.panelSheet'].includes(o.type)) continue;
    if (!r.shape) { out.push({ name: o.name, problem: 'noShape' }); continue; }
    if (!((r.info?.volume ?? 0) > 1e-6)) out.push({ name: o.name, problem: 'noVolume' });
    if (!r.ifc?.cls) out.push({ name: o.name, problem: 'noIfcClass' });
  }
  return out;
}
const PROBLEM_TEXT = { error: ['계산 오류', 'build error'], noShape: ['모양 없음', 'no shape'], noVolume: ['부피 없음(솔리드 아님)', 'no volume (not a solid)'], noIfcClass: ['IFC 분류 없음', 'no IFC class'] };
defineCommand('arch.check', {
  icon: 'archCheck', ko: '모델 점검', en: 'Check model', tipKo: 'BIM 요소마다 계산 오류·솔리드가 아닌 모양·IFC 분류 누락을 찾아 알려 줍니다.', tipEn: 'Finds BIM elements with build errors, non-solid shapes or no IFC class.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    await app.recompute?.();
    const found = checkElements(app.doc());
    if (!found.length) { app.notify?.('success', T(app, '문제가 없습니다.', 'No problems found.')); return found; }
    for (const x of found) app.report?.(`${app.doc().get(x.name)?.label ?? x.name}: ${T(app, ...PROBLEM_TEXT[x.problem])}`, 'warning');
    app.select?.(found.map((x) => x.name));
    app.notify?.('warning', T(app, `문제 ${found.length}개를 찾았습니다(보고서 참고).`, `Found ${found.length} problems (see the report).`));
    return found;
  },
});

/** Window and door presets of the library: id → [type, Preset, Width, Height]. */
export const OPENING_LIBRARY = {
  'Casement 600x900': ['arch.window', 'Casement', 600, 900], 'Casement 1200x1200': ['arch.window', 'Casement', 1200, 1200], 'Fixed 2400x1500': ['arch.window', 'Fixed', 2400, 1500],
  'Sliding 1800x1200': ['arch.window', 'Sliding', 1800, 1200], 'Door 800x2000': ['arch.door', 'Single', 800, 2000], 'Door 900x2100': ['arch.door', 'Single', 900, 2100], 'Double door 1600x2100': ['arch.door', 'Double', 1600, 2100],
};
defineCommand('arch.windowLibrary', {
  icon: 'archWindowLibrary', ko: '창·문 라이브러리', en: 'Window and door library', tipKo: '흔한 크기의 창·문 목록에서 골라 넣습니다(벽을 선택하면 그 벽을 뚫습니다).', tipEn: 'Inserts a window or door of a common size from a list (with a wall selected it cuts the wall).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const v = await app.form({ ko: '창·문 라이브러리', en: 'Window and door library', icon: 'archWindowLibrary', fields: [{ key: 'item', ko: '항목', en: 'Item', kind: 'enum', value: 'Casement 1200x1200', options: Object.keys(OPENING_LIBRARY) }] });
    if (!v) return null;
    const [type, Preset, Width, Height] = OPENING_LIBRARY[v.item];
    const wall = selOf(app, 'arch.wall')[0];
    const sill = type === 'arch.door' ? 0 : 900;
    const props = { Preset, Width, Height, ...(wall ? { Hosts: [wall], Placement: placementOnWall(app.doc(), wall, 0.5, sill) } : onPlane(app)) };
    return app.create(type, { props, task: false });
  },
});

// ───────────────────────── workbench

extendWorkbench('arch', {
  toolbars: [
    {
      id: 'arch.more', ko: 'BIM 더 보기', en: 'More BIM', items: [
        { flyout: ['arch.curtainWall', 'arch.pipe', 'arch.pipeConnector', 'arch.profile', 'arch.frame', 'arch.truss', 'arch.fence', 'arch.terrain', 'arch.windowLibrary', 'arch.rebarU', 'arch.rebarL', 'arch.helicalRebar'], icon: 'archCurtainWall', ko: '건물 요소 더 보기', en: 'More elements' },
        { flyout: ['arch.addComponent', 'arch.removeComponent', 'arch.mergeWalls', 'arch.clone', 'arch.multiMaterial', 'arch.material', 'draft.layer'], icon: 'archAddComponent', ko: 'BIM 편집', en: 'BIM modification' },
        { flyout: ['arch.project', 'arch.reference', 'arch.viewsManager', 'arch.panelCut', 'arch.nest', 'arch.survey', 'arch.check', 'arch.ifcProperties', 'arch.ifcExplorer'], icon: 'archViewsManager', ko: 'BIM 도구', en: 'BIM tools' },
      ],
    },
  ],
  menu: [
    { sub: { ko: '건물 요소 더 보기', en: 'More elements', items: ['arch.curtainWall', 'arch.pipe', 'arch.pipeConnector', 'arch.profile', 'arch.frame', 'arch.truss', 'arch.fence', 'arch.terrain', 'arch.windowLibrary', 'arch.rebarU', 'arch.rebarL', 'arch.helicalRebar'] } },
    { sub: { ko: 'BIM 편집', en: 'BIM modification', items: ['arch.addComponent', 'arch.removeComponent', 'arch.mergeWalls', 'arch.clone', 'arch.multiMaterial', 'arch.material'] } },
    { sub: { ko: 'BIM 도구', en: 'BIM tools', items: ['arch.project', 'arch.reference', 'arch.viewsManager', 'arch.panelCut', 'arch.nest', 'arch.survey', 'arch.check', 'arch.ifcProperties', 'arch.ifcExplorer'] } },
  ],
});
