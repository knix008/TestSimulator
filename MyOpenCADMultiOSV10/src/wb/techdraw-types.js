// Technical drawing object types: pages (paper, template, title block), views of 3D objects (made by the kernel's hidden-
// line projection), projection groups, section and detail views, dimensions, annotations (text, balloon, centre
// line, leader, hatch, symbol), and the bill of materials. A page lists everything on it in its Items property.
//
// What a view builds (result.td): { kind: 'view', views: { [sub]: projection } } where a projection is
// { visible, hidden: [polyline [[u, v]]], box, center: [u, v], basis: { dir, x, y }, verts, lines, circles }
// in the view's projection plane (model mm, v up). verts / lines / circles name the 3D sub-elements behind the
// lines (for dimensions that follow the model). The page editor and the writers (techdraw-compose.js) place
// these on the page.
import { defineType, P } from '../core/types.js';
import { subElement } from '../core/document.js';
import { subShapes } from '../cad/kernel.js';
import { projectView, VIEW_CAMERAS } from '../cad/drawing.js';
import {
  PAPER_NAMES, pathsToUV, boxOf, dot3, unit3, toUV, clipPolylineCircle, circleThrough, dist2, sub2, lineAngle, add2, unit2,
  DETAIL_BOUNDARIES, detailBoundary, clipPolylineConvex, insideConvex,
} from './techdraw-geom.js';

export const ORIENTATIONS = ['Front', 'Top', 'Right', 'Left', 'Rear', 'Bottom', 'Isometric', 'Custom'];
const CAMERA_OF = { Front: 'front', Top: 'top', Right: 'right', Left: 'left', Rear: 'back', Bottom: 'bottom', Isometric: 'iso' };
export const GROUP_VIEWS = ['Front', 'Top', 'Right', 'Left', 'Rear', 'Bottom', 'Isometric', 'FrontTopLeft', 'FrontTopRight', 'FrontBottomLeft', 'FrontBottomRight'];
/** The corner (isometric) views of a projection group: model → viewer and page right. */
const CORNER_CAMERAS = {
  FrontTopLeft: { dir: [-1, -1, 1], x: [1, -1, 0] }, FrontTopRight: { dir: [1, -1, 1], x: [1, 1, 0] },
  FrontBottomLeft: { dir: [-1, -1, -1], x: [1, -1, 0] }, FrontBottomRight: { dir: [1, -1, -1], x: [1, 1, 0] },
};
export const DIM_TYPES = ['Distance', 'DistanceX', 'DistanceY', 'Radius', 'Diameter', 'Angle', 'Angle3', 'ArcLength', 'ExtentX', 'ExtentY'];
export const SYMBOL_TYPES = ['SurfaceFinish', 'SurfaceMachined', 'SurfaceNoRemoval', 'WeldFillet', 'WeldSquare', 'WeldV', 'Datum'];
export const BALLOON_SHAPES = ['Circle', 'Rectangle', 'Triangle', 'Hexagon', 'None'];
export const SCALE_TYPES = ['Page', 'Custom', 'Automatic'];
// Both sets grow with the types of techdraw-more.js (broken, offset-section, draft and BIM views, cosmetics …).
export const ITEM_TYPES = new Set(['td.view', 'td.projGroup', 'td.section', 'td.detail', 'td.dimension', 'td.text', 'td.balloon', 'td.centerLine', 'td.leader', 'td.hatch', 'td.symbol', 'td.bom']);
export const VIEW_TYPES = new Set(['td.view', 'td.projGroup', 'td.section', 'td.detail']);
const MAX_REFS = 4000;

/** The camera of an orientation: { dir (model → viewer), x (page right, or null for automatic) }. */
export function orientationCamera(name, custom = {}) {
  if (name === 'Custom') {
    const dir = unit3(custom.dir ?? [0, -1, 0]) ?? [0, -1, 0];
    const x = custom.x && Math.hypot(...custom.x) > 1e-9 ? custom.x : null;
    return { dir, x };
  }
  if (CORNER_CAMERAS[name]) return { dir: unit3(CORNER_CAMERAS[name].dir), x: CORNER_CAMERAS[name].x };
  const cam = VIEW_CAMERAS[CAMERA_OF[name] ?? 'front'];
  return { dir: unit3(cam.dir), x: cam.x };
}

// ───────────────────────── kernel helpers

/** The shapes of the source objects (expanding groups), each a copy: [{ name, shape }]. */
function sourceShapes(ctx, names) {
  const out = [];
  const seen = new Set();
  const visit = (n) => {
    if (!n || seen.has(n)) return;
    seen.add(n);
    const r = ctx.doc.results.get(n);
    if (r?.shape && !r.error) { out.push({ name: n, shape: r.shape.clone() }); return; }
    const o = ctx.doc.get(n);
    for (const c of o ? ctx.doc.childrenOf(o) : []) visit(c);
  };
  for (const n of names ?? []) visit(n);
  return out;
}

function combine(R, parts) {
  if (!parts.length) throw new Error('no shapes to draw');
  return parts.length === 1 ? parts[0].shape : R.makeCompound(parts.map((p) => p.shape));
}

/** The circle of a circular edge in 3D: { c, r, n } or null. */
function edgeCircle(edge) {
  let ad = null;
  try {
    if (edge.geomType !== 'CIRCLE') return null;
    ad = edge._geomAdaptor();
    const circ = ad.Circle(); const l = circ.Location(); const d = circ.Axis().Direction();
    return { c: [l.X(), l.Y(), l.Z()], r: circ.Radius(), n: [d.X(), d.Y(), d.Z()] };
  } catch { return null; } finally { try { ad?.delete?.(); } catch { /* gone */ } }
}

function vertexPoint(R, v) {
  const p = R.getOC().BRep_Tool.Pnt(v);
  try { return [p.X(), p.Y(), p.Z()]; } finally { p.delete?.(); }
}

/** The sub-elements of the sources as seen in a view: vertices, straight edges and circles seen as circles. */
function viewRefs(R, parts, basis) {
  const verts = []; const lines = []; const circles = [];
  for (const { name, shape } of parts) {
    try {
      subShapes(shape.wrapped, 'vertex').forEach((v, i) => { if (verts.length < MAX_REFS) verts.push({ obj: name, sub: `Vertex${i + 1}`, uv: toUV(vertexPoint(R, v), basis) }); });
    } catch { /* no vertices */ }
    let edges = [];
    try { edges = shape.edges; } catch { edges = []; }
    edges.forEach((e, i) => {
      if (lines.length + circles.length > MAX_REFS) return;
      try {
        if (e.geomType === 'LINE') {
          const a = toUV(e.startPoint.toTuple(), basis); const b = toUV(e.endPoint.toTuple(), basis);
          if (dist2(a, b) > 1e-6) lines.push({ obj: name, sub: `Edge${i + 1}`, a, b });
        } else if (e.geomType === 'CIRCLE') {
          const ci = edgeCircle(e);
          if (ci && Math.abs(dot3(unit3(ci.n) ?? [0, 0, 1], basis.dir)) > 0.999) {
            const a = toUV(e.startPoint.toTuple(), basis); const b = toUV(e.endPoint.toTuple(), basis);
            const full = dist2(a, b) < 1e-6;
            circles.push({ obj: name, sub: `Edge${i + 1}`, c: toUV(ci.c, basis), r: ci.r, full, ...(full ? {} : { mid: toUV(e.pointAt(0.5).toTuple(), basis) }) });
          }
        }
      } catch { /* skip that edge */ }
    });
  }
  return { verts, lines, circles };
}

/** Projects shapes for a camera: a projection (see the file comment). */
export function projectParts(R, parts, camera, { section = null, refs = true } = {}) {
  const shape = combine(R, parts);
  const view = section ? { kind: 'section', plane: section, type: 'custom' } : { type: 'custom', dir: camera.dir, x: camera.x ?? undefined };
  const p = projectView(shape, 'custom', view);
  const basis = p.basis ?? (() => { throw new Error('no basis'); })();
  const visibleSet = new Set(p.visible);
  const visible = pathsToUV(p.visible);
  const hidden = pathsToUV((p.hidden ?? []).filter((d) => !visibleSet.has(d)));
  const box = boxOf(visible) ?? boxOf(hidden) ?? { x0: -1, y0: -1, x1: 1, y1: 1 };
  const out = { visible, hidden, box, center: [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2], basis: { dir: basis.dir, x: basis.x, y: basis.y } };
  if (p.section) out.cut = (p.section.triangles ?? []).map((t) => [t[0], -t[1], t[2], -t[3], t[4], -t[5]]);
  Object.assign(out, refs ? viewRefs(R, parts, out.basis) : { verts: [], lines: [], circles: [] });
  if (p.section?.edges) out.cutRefs = cutRefs(p.section.edges);
  return out;
}

/**
 * The cut outline of a section as references: { verts: [{ sub: 'CutVertexN', uv }], lines: [{ sub: 'CutEdgeN', a, b }],
 * circles: [{ sub: 'CutEdgeN', c, r, full }] }. N counts the cut faces' edges (and their distinct end points) in the
 * order the kernel gives them, so a dimension on the cut outline finds its edge again after the model changes.
 */
export function cutRefs(edges) {
  const verts = []; const lines = []; const circles = [];
  const vertex = (p) => { if (!verts.some((v) => dist2(v.uv, p) < 1e-6)) verts.push({ sub: `CutVertex${verts.length + 1}`, uv: p }); };
  edges.forEach((e, i) => {
    const sub = `CutEdge${i + 1}`;
    if (e.kind === 'line') lines.push({ sub, a: e.a, b: e.b });
    else if (e.kind === 'circle') circles.push({ sub, c: e.c, r: e.r, full: e.full, ...(e.full ? {} : { mid: e.mid }) });
    if (e.kind !== 'other' || dist2(e.a, e.b) > 1e-9) { vertex(e.a); if (dist2(e.a, e.b) > 1e-6) vertex(e.b); }
  });
  return { verts, lines, circles };
}

// ───────────────────────── shared properties

const SCALE_PROPS = (defaultType = 'Page') => [
  P('ScaleType', 'enum', defaultType, { group: 'Drawing view', options: SCALE_TYPES, ko: '축척 방식', en: 'Scale type' }),
  P('Scale', 'float', 1, { group: 'Drawing view', min: 0.001, max: 1000, step: 0.1, ko: '축척', en: 'Scale' }),
];
const POS_PROPS = (x = 100, y = 100) => [
  P('X', 'length', x, { group: 'Position', ko: 'X (용지)', en: 'X (page)' }),
  P('Y', 'length', y, { group: 'Position', ko: 'Y (용지)', en: 'Y (page)' }),
];
/** Keeps a lone view in line with another view: its X (vertical) or Y (horizontal) follows the base's. */
const ALIGN_PROPS = [
  P('AlignTo', 'link', null, { group: 'Position', ko: '맞출 뷰', en: 'Aligned with', linkTypes: ['td.view', 'td.projGroup', 'td.section', 'td.detail'] }),
  P('AlignMode', 'enum', 'None', { group: 'Position', options: ['None', 'Horizontal', 'Vertical'], optionLabels: { None: { ko: '없음', en: 'None' }, Horizontal: { ko: '가로 (같은 높이)', en: 'Horizontal (same height)' }, Vertical: { ko: '세로 (같은 가로 위치)', en: 'Vertical (same column)' } }, ko: '정렬 고정', en: 'Alignment lock' }),
];
const LINE_PROPS = [
  P('Color', 'color', '#000000', { group: 'Style', ko: '색', en: 'Color' }),
];

/** Opening any page item opens the page that holds it. */
function openPageOf(obj, app) {
  const doc = app.doc();
  const page = doc?.list().find((o) => o.type === 'td.page' && (o.props.Items ?? []).includes(obj.name));
  if (page) return app.openPage(page.name);
  return app.openTask(obj.name);
}

// ───────────────────────── page

defineType('td.page', {
  wb: 'techdraw', icon: 'tdNewPage', ko: '도면 페이지', en: 'Drawing page', base: 'Page', kind: 'page', placement: false,
  props: [
    P('Paper', 'enum', 'A3', { group: 'Page', options: PAPER_NAMES, ko: '용지', en: 'Paper' }),
    P('Orientation', 'enum', 'Landscape', { group: 'Page', options: ['Landscape', 'Portrait'], ko: '방향', en: 'Orientation' }),
    P('Scale', 'float', 1, { group: 'Page', min: 0.001, max: 1000, step: 0.1, ko: '페이지 축척', en: 'Page scale' }),
    P('ProjectionType', 'enum', 'Third angle', { group: 'Page', options: ['First angle', 'Third angle'], ko: '투상법', en: 'Projection type' }),
    P('Template', 'enum', 'Title block', { group: 'Template', options: ['Title block', 'Frame only', 'None'], ko: '양식', en: 'Template' }),
    P('Title', 'string', '', { group: 'Title block', ko: '제목', en: 'Title' }),
    P('DrawingNumber', 'string', '', { group: 'Title block', ko: '도면 번호', en: 'Drawing number' }),
    P('Author', 'string', '', { group: 'Title block', ko: '작성자', en: 'Drawn by' }),
    P('Checker', 'string', '', { group: 'Title block', ko: '검토자', en: 'Checked by' }),
    P('Company', 'string', '', { group: 'Title block', ko: '회사', en: 'Company' }),
    P('Date', 'string', '', { group: 'Title block', ko: '날짜', en: 'Date' }),
    P('Revision', 'string', 'A', { group: 'Title block', ko: '개정', en: 'Revision' }),
    P('Material', 'string', '', { group: 'Title block', ko: '재료', en: 'Material' }),
    P('SheetNumber', 'string', '1/1', { group: 'Title block', ko: '장 번호', en: 'Sheet' }),
    P('Items', 'linkList', [], { group: 'Page', ko: '페이지 항목', en: 'Page items' }),
    P('KeepUpdated', 'bool', true, { group: 'Page', ko: '자동 갱신', en: 'Keep updated' }),
  ],
  children: (obj) => obj.props.Items ?? [],
  onCreate: (obj) => { if (!obj.props.Date) obj.props.Date = new Date().toISOString().slice(0, 10); },
  build: (obj) => ({ td: { kind: 'page', items: [...(obj.props.Items ?? [])] } }),
});

// ───────────────────────── views

defineType('td.view', {
  wb: 'techdraw', icon: 'tdView', ko: '도면 뷰', en: 'Drawing view', base: 'View', kind: 'data', placement: false,
  props: [
    P('Source', 'linkList', [], { group: 'Drawing view', ko: '원본 객체', en: 'Source objects' }),
    P('Orientation', 'enum', 'Front', { group: 'Drawing view', options: ORIENTATIONS, optionLabels: { Front: { ko: '정면', en: 'Front' }, Top: { ko: '평면 (위)', en: 'Top' }, Right: { ko: '우측면', en: 'Right' }, Left: { ko: '좌측면', en: 'Left' }, Rear: { ko: '배면', en: 'Rear' }, Bottom: { ko: '저면', en: 'Bottom' }, Isometric: { ko: '등각', en: 'Isometric' }, Custom: { ko: '사용자 지정', en: 'Custom' } }, ko: '방향', en: 'Orientation' }),
    P('Direction', 'vector', [0, -1, 0], { group: 'Drawing view', ko: '보는 방향 (사용자 지정)', en: 'Direction (custom)' }),
    P('XDirection', 'vector', [0, 0, 0], { group: 'Drawing view', ko: 'X 방향 (0 = 자동)', en: 'X direction (0 = automatic)' }),
    ...SCALE_PROPS(),
    ...POS_PROPS(),
    P('Rotation', 'angle', 0, { group: 'Position', ko: '회전', en: 'Rotation' }),
    ...ALIGN_PROPS,
    P('HardHidden', 'bool', false, { group: 'Lines', ko: '숨은선 보이기', en: 'Show hidden lines' }),
    P('CenterMarks', 'bool', true, { group: 'Lines', ko: '원 중심 표시', en: 'Centre marks' }),
    P('Caption', 'string', '', { group: 'Drawing view', ko: '캡션', en: 'Caption' }),
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    const parts = sourceShapes(ctx, obj.props.Source);
    const cam = orientationCamera(obj.props.Orientation, { dir: obj.props.Direction, x: obj.props.XDirection });
    return { td: { kind: 'view', views: { Main: projectParts(ctx.R, parts, cam) } } };
  },
});

/** Grid cells of the views of a projection group (column, row: +1 = right / up on the page). */
export function groupCells(type) {
  const first = type === 'First angle';
  return {
    Front: [0, 0], Top: [0, first ? -1 : 1], Bottom: [0, first ? 1 : -1], Right: [first ? -1 : 1, 0], Left: [first ? 1 : -1, 0],
    Rear: [2, 0], Isometric: [first ? -1 : 1, first ? -1 : 1],
    FrontTopLeft: [first ? 1 : -1, first ? -1 : 1], FrontTopRight: [first ? -1 : 1, first ? -1 : 1],
    FrontBottomLeft: [first ? 1 : -1, first ? 1 : -1], FrontBottomRight: [first ? -1 : 1, first ? 1 : -1],
  };
}

defineType('td.projGroup', {
  wb: 'techdraw', icon: 'tdProjGroup', ko: '투상도 그룹', en: 'Projection group', base: 'ProjGroup', kind: 'data', placement: false,
  props: [
    P('Source', 'linkList', [], { group: 'Drawing view', ko: '원본 객체', en: 'Source objects' }),
    P('Projections', 'stringList', ['Front', 'Top', 'Right', 'Isometric'], { group: 'Drawing view', ko: '투상도 (Front, Top, Right, Left, Rear, Bottom, Isometric, FrontTopLeft, FrontTopRight, FrontBottomLeft, FrontBottomRight)', en: 'Projections (Front, Top, Right, Left, Rear, Bottom, Isometric, FrontTopLeft, FrontTopRight, FrontBottomLeft, FrontBottomRight)' }),
    P('ProjectionType', 'enum', 'Page', { group: 'Drawing view', options: ['Page', 'First angle', 'Third angle'], ko: '투상법', en: 'Projection type' }),
    ...SCALE_PROPS(),
    ...POS_PROPS(),
    P('Spacing', 'length', 15, { group: 'Position', min: 0, ko: '뷰 간격', en: 'Spacing' }),
    P('SubOffsets', 'data', {}, { group: 'Position', ko: '뷰별 이동 (투상 방향으로만)', en: 'Moved views (along their projection line only)' }),
    P('HardHidden', 'bool', false, { group: 'Lines', ko: '숨은선 보이기', en: 'Show hidden lines' }),
    P('CenterMarks', 'bool', true, { group: 'Lines', ko: '원 중심 표시', en: 'Centre marks' }),
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    const list = (obj.props.Projections ?? []).filter((n) => GROUP_VIEWS.includes(n));
    if (!list.includes('Front')) list.unshift('Front');
    const views = {};
    for (const name of [...new Set(list)]) views[name] = projectParts(ctx.R, sourceShapes(ctx, obj.props.Source), orientationCamera(name));
    return { td: { kind: 'group', views } };
  },
});

/** The 3D viewing direction of a section seen from a base view: arrows point Right / Left / Up / Down on it. */
export function sectionNormal(basis, direction) {
  const d = { Right: basis.x, Left: basis.x.map((v) => -v), Up: basis.y, Down: basis.y.map((v) => -v) }[direction] ?? basis.x;
  return d.map((v) => -v); // the normal points toward the viewer: against the viewing direction
}

/** The projection of a base view (and its sub-view) from its result: null when it has none. */
export function baseProjection(result, sub = '') {
  const views = result?.td?.views;
  if (!views) return null;
  return views[sub] ?? views.Main ?? views.Front ?? Object.values(views)[0] ?? null;
}

defineType('td.section', {
  wb: 'techdraw', icon: 'tdSection', ko: '단면도', en: 'Section view', base: 'Section', kind: 'data', placement: false,
  props: [
    P('BaseView', 'link', null, { group: 'Section', ko: '기준 뷰', en: 'Base view', linkTypes: ['td.view', 'td.projGroup'] }),
    P('BaseSub', 'string', '', { group: 'Section', ko: '기준 하위 뷰', en: 'Base sub-view' }),
    P('Direction', 'enum', 'Right', { group: 'Section', options: ['Right', 'Left', 'Up', 'Down'], ko: '보는 방향', en: 'Looking' }),
    P('Offset', 'float', 0, { group: 'Section', ko: '절단 위치 (기준 뷰 중심에서)', en: 'Cut offset (from the base view centre)' }),
    P('SectionLabel', 'string', 'A', { group: 'Section', ko: '단면 기호', en: 'Section label' }),
    P('HatchSpacing', 'length', 2.5, { group: 'Hatch', min: 0.2, ko: '해치 간격', en: 'Hatch spacing' }),
    P('HatchAngle', 'angle', 45, { group: 'Hatch', ko: '해치 각도', en: 'Hatch angle' }),
    P('ShowCutLine', 'bool', true, { group: 'Section', ko: '절단선 보이기', en: 'Show cutting line' }),
    ...SCALE_PROPS(),
    ...POS_PROPS(250, 100),
    ...ALIGN_PROPS,
    P('HardHidden', 'bool', false, { group: 'Lines', ko: '숨은선 보이기', en: 'Show hidden lines' }),
  ],
  onOpen: openPageOf,
  extraDeps: (obj, doc) => doc.get(obj.props.BaseView)?.props.Source ?? [],
  build: (obj, ctx) => {
    const base = ctx.doc.get(obj.props.BaseView);
    if (!base) throw new Error('no base view');
    const bp = baseProjection(ctx.result(base.name), obj.props.BaseSub);
    if (!bp) throw new Error('the base view has no projection');
    const plane = sectionPlane(bp, obj.props.Direction, obj.props.Offset);
    const parts = sourceShapes(ctx, base.props.Source);
    const view = projectParts(ctx.R, parts, null, { section: plane });
    // The cut outline's edges and corners: picks on them make dimensions that follow the cut (see resolveRefs).
    const cut = view.cutRefs ?? { verts: [], lines: [], circles: [] };
    view.verts = [...view.verts, ...cut.verts.map((v) => ({ obj: obj.name, ...v }))];
    view.lines = [...view.lines, ...cut.lines.map((l) => ({ obj: obj.name, ...l }))];
    view.circles = [...view.circles, ...cut.circles.map((c) => ({ obj: obj.name, ...c }))];
    return { td: { kind: 'section', views: { Main: view }, plane, base: base.name } };
  },
});

/** The cutting plane of a section in 3D: through the base view's centre (moved by offset across), facing the viewer. */
export function sectionPlane(bp, direction, offset = 0) {
  const n = sectionNormal(bp.basis, direction);
  const across = n.map((v) => -v); // the arrows' direction
  // A point in 3D whose (u, v) is the base view's centre: the plane's position along the line of sight does not matter.
  const c = [0, 1, 2].map((k) => bp.basis.x[k] * bp.center[0] + bp.basis.y[k] * bp.center[1]);
  const point = [0, 1, 2].map((k) => c[k] + across[k] * (Number(offset) || 0));
  return { point, normal: n };
}

defineType('td.detail', {
  wb: 'techdraw', icon: 'tdDetail', ko: '상세도', en: 'Detail view', base: 'Detail', kind: 'data', placement: false,
  props: [
    P('BaseView', 'link', null, { group: 'Detail', ko: '기준 뷰', en: 'Base view', linkTypes: ['td.view', 'td.projGroup', 'td.section'] }),
    P('BaseSub', 'string', '', { group: 'Detail', ko: '기준 하위 뷰', en: 'Base sub-view' }),
    P('AnchorU', 'float', 0, { group: 'Detail', ko: '중심 U (모델)', en: 'Centre U (model)' }),
    P('AnchorV', 'float', 0, { group: 'Detail', ko: '중심 V (모델)', en: 'Centre V (model)' }),
    P('Boundary', 'enum', 'Circle', { group: 'Detail', options: DETAIL_BOUNDARIES, optionLabels: { Circle: { ko: '원', en: 'Circle' }, Rectangle: { ko: '사각형', en: 'Rectangle' }, 'Rounded rectangle': { ko: '둥근 사각형', en: 'Rounded rectangle' } }, ko: '경계 모양', en: 'Boundary' }),
    P('Radius', 'length', 10, { group: 'Detail', min: 0.1, ko: '반지름 (모델)', en: 'Radius (model)' }),
    P('Width', 'length', 0, { group: 'Detail', min: 0, ko: '사각형 폭 (0 = 반지름×2)', en: 'Rectangle width (0 = 2 × radius)' }),
    P('Height', 'length', 0, { group: 'Detail', min: 0, ko: '사각형 높이 (0 = 반지름×2)', en: 'Rectangle height (0 = 2 × radius)' }),
    P('CornerRadius', 'length', 0, { group: 'Detail', min: 0, ko: '모서리 반지름 (0 = 자동)', en: 'Corner radius (0 = automatic)' }),
    P('ScaleFactor', 'float', 2, { group: 'Detail', min: 0.01, max: 100, ko: '배율 (기준 뷰의)', en: 'Scale factor (of the base view)' }),
    P('Reference', 'string', 'B', { group: 'Detail', ko: '상세 기호', en: 'Reference' }),
    ...POS_PROPS(300, 60),
    ...ALIGN_PROPS,
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    const base = ctx.doc.get(obj.props.BaseView);
    if (!base) throw new Error('no base view');
    const bp = baseProjection(ctx.result(base.name), obj.props.BaseSub);
    if (!bp) throw new Error('the base view has no projection');
    const c = [Number(obj.props.AnchorU) || 0, Number(obj.props.AnchorV) || 0]; const r = Number(obj.props.Radius) || 1;
    const bound = detailBoundary(obj.props.Boundary, c, { radius: r, width: Number(obj.props.Width) || 0, height: Number(obj.props.Height) || 0, corner: Number(obj.props.CornerRadius) || 0 });
    const round = bound.kind === 'Circle';
    const clip = (list) => list.flatMap((pl) => (round ? clipPolylineCircle(pl, c, r) : clipPolylineConvex(pl, bound.poly)));
    const inside = (p) => (round ? dist2(p, c) <= r + 1e-9 : insideConvex(p, bound.poly, 1e-9));
    const reach = Math.hypot(bound.w, bound.h) / 2;
    const view = {
      visible: clip(bp.visible), hidden: clip(bp.hidden), box: { x0: c[0] - bound.w / 2, y0: c[1] - bound.h / 2, x1: c[0] + bound.w / 2, y1: c[1] + bound.h / 2 }, center: c, basis: bp.basis,
      verts: bp.verts.filter((x) => inside(x.uv)), lines: bp.lines.filter((x) => inside(x.a) || inside(x.b)), circles: bp.circles.filter((x) => dist2(x.c, c) < reach + x.r),
      cut: bp.cut, boundary: bound, ...(round ? { circle: { c, r } } : {}),
    };
    return { td: { kind: 'detail', views: { Main: view }, base: base.name } };
  },
});

// ───────────────────────── dimensions

/** Points and circles of a dimension's references in a view basis: [{ kind: 'point' | 'line' | 'circle', … }]. */
function resolveRefs(ctx, refs, basis) {
  const items = [];
  for (const ref of refs ?? []) {
    if ((ref.subs ?? []).some((s) => /^Cut(Vertex|Edge)\d+$/.test(s))) { items.push(...resolveCutRefs(ctx, ref)); continue; }
    const r = ctx.doc.results.get(ref.obj);
    if (!r?.shape) throw new Error(`${ref.obj}: no shape`);
    for (const sub of ref.subs ?? []) {
      if (/^Vertex\d+$/.test(sub)) {
        const v = subShapes(r.shape.wrapped, 'vertex')[Number(sub.slice(6)) - 1];
        if (!v) throw new Error(`${ref.obj}.${sub}: missing`);
        items.push({ kind: 'point', p: toUV(vertexPoint(ctx.R, v), basis) });
      } else {
        const e = subElement(r.shape, sub);
        if (!e) throw new Error(`${ref.obj}.${sub}: missing`);
        const ci = /^Edge/.test(sub) ? edgeCircle(e) : null;
        if (ci) {
          // An arc also keeps its ends and middle (the arc length needs them).
          let ends = null;
          try { const a = toUV(e.startPoint.toTuple(), basis); const b = toUV(e.endPoint.toTuple(), basis); if (dist2(a, b) > 1e-6) ends = [a, toUV(e.pointAt(0.5).toTuple(), basis), b]; } catch { ends = null; }
          items.push({ kind: 'circle', c: toUV(ci.c, basis), r: ci.r, ...(ends ? { ends } : {}) });
        }
        else if (/^Edge/.test(sub)) items.push({ kind: 'line', a: toUV(e.startPoint.toTuple(), basis), b: toUV(e.endPoint.toTuple(), basis) });
        else throw new Error(`${ref.obj}.${sub}: not a vertex or an edge`);
      }
    }
  }
  return items;
}

/** Items of references to a section's cut outline ({ obj: the section view, subs: ['CutVertexN' | 'CutEdgeN'] }). */
function resolveCutRefs(ctx, ref) {
  const view = ctx.doc.results.get(ref.obj)?.td?.views?.Main;
  const cut = view?.cutRefs;
  if (!cut) throw new Error(`${ref.obj}: not a section view`);
  return (ref.subs ?? []).map((sub) => {
    const v = cut.verts.find((x) => x.sub === sub);
    if (v) return { kind: 'point', p: v.uv };
    const l = cut.lines.find((x) => x.sub === sub);
    if (l) return { kind: 'line', a: l.a, b: l.b };
    const c = cut.circles.find((x) => x.sub === sub);
    if (c) return { kind: 'circle', c: c.c, r: c.r };
    throw new Error(`${ref.obj}.${sub}: missing`);
  });
}

/** True when a dimension names a section's cut outline (it then keeps its picked points to fall back on). */
export const refsOnCut = (refs) => (refs ?? []).some((r) => (r.subs ?? []).some((s) => /^Cut(Vertex|Edge)\d+$/.test(s)));

/** The measured geometry of a dimension from its items: { points, circle?, value }. Throws when it does not fit. */
export function measure(type, items) {
  const pts = items.flatMap((it) => (it.kind === 'point' ? [it.p] : it.kind === 'circle' ? [it.c] : []));
  const lines = items.filter((it) => it.kind === 'line');
  if (type === 'Radius' || type === 'Diameter') {
    const ci = items.find((it) => it.kind === 'circle');
    let circle = ci ? { c: ci.c, r: ci.r } : null;
    if (!circle && pts.length >= 3) circle = circleThrough(pts[0], pts[1], pts[2]);
    if (!circle && pts.length === 2) circle = { c: pts[0], r: dist2(pts[0], pts[1]) };
    if (!circle) throw new Error('a radius needs a circle');
    return { points: [circle.c], circle, value: type === 'Radius' ? circle.r : 2 * circle.r };
  }
  if (type === 'Angle3') {
    // Three points: one on the first leg, the vertex, one on the second leg.
    if (pts.length < 3) throw new Error('a three-point angle needs three points');
    const [p1, v, p2] = pts;
    return { points: [v, p1, v, p2], value: lineAngle(v, p1, v, p2) };
  }
  if (type === 'ArcLength') {
    // An arc: its edge (with its ends), or three points start, middle, end.
    const ci = items.find((it) => it.kind === 'circle' && it.ends);
    const [a, m, b] = ci ? ci.ends : pts.length >= 3 ? pts : [];
    if (!a) throw new Error('an arc length needs an arc or three points');
    const circle = ci ? { c: ci.c, r: ci.r } : circleThrough(a, m, b);
    if (!circle) throw new Error('the points are on a line');
    const ang = (p) => Math.atan2(p[1] - circle.c[1], p[0] - circle.c[0]);
    const s0 = ang(a);
    const norm = (x) => { let y = x; while (y < 0) y += 2 * Math.PI; while (y >= 2 * Math.PI) y -= 2 * Math.PI; return y; };
    let span = norm(ang(b) - s0); if (norm(ang(m) - s0) > span) span -= 2 * Math.PI; // the arc runs through the middle point
    return { points: [a, b], circle, arc: { c: circle.c, r: circle.r, start: s0, span }, value: Math.abs(span) * circle.r };
  }
  if (type === 'Angle') {
    let l1; let l2;
    if (lines.length >= 2) { l1 = [lines[0].a, lines[0].b]; l2 = [lines[1].a, lines[1].b]; } else if (pts.length >= 4) { l1 = [pts[0], pts[1]]; l2 = [pts[2], pts[3]]; } else if (pts.length === 3) { l1 = [pts[0], pts[1]]; l2 = [pts[0], pts[2]]; } else throw new Error('an angle needs two lines');
    return { points: [...l1, ...l2], value: lineAngle(l1[0], l1[1], l2[0], l2[1]) };
  }
  let a; let b;
  if (pts.length >= 2) { [a, b] = pts; } else if (lines.length === 1 && pts.length === 1) {
    // A point and a line: the distance to the line (foot of the perpendicular).
    const L = lines[0]; const d = unit2(sub2(L.b, L.a)); const t = (pts[0][0] - L.a[0]) * d[0] + (pts[0][1] - L.a[1]) * d[1];
    a = pts[0]; b = add2(L.a, d, t);
  } else if (lines.length >= 2) { a = lines[0].a; b = lines[1].a; const d = unit2(sub2(lines[1].b, lines[1].a)); const t = (a[0] - b[0]) * d[0] + (a[1] - b[1]) * d[1]; b = add2(b, d, t); } else if (lines.length === 1) { a = lines[0].a; b = lines[0].b; } else throw new Error('a distance needs two points or an edge');
  const value = type === 'DistanceX' ? Math.abs(b[0] - a[0]) : type === 'DistanceY' ? Math.abs(b[1] - a[1]) : dist2(a, b);
  return { points: [a, b], value };
}

defineType('td.dimension', {
  wb: 'techdraw', icon: 'tdDimLength', ko: '치수', en: 'Dimension', base: 'Dimension', kind: 'data', placement: false,
  props: [
    P('DimType', 'enum', 'Distance', { group: 'Dimension', options: DIM_TYPES, ko: '치수 종류', en: 'Type' }),
    P('View', 'link', null, { group: 'Dimension', ko: '뷰 (비우면 자유 치수)', en: 'View (empty: free dimension)' }),
    P('SubView', 'string', '', { group: 'Dimension', ko: '하위 뷰', en: 'Sub-view' }),
    P('References', 'linkSubList', [], { group: 'Dimension', ko: '참조 (꼭짓점·모서리)', en: 'References (vertices, edges)' }),
    P('Points', 'vectorList', [], { group: 'Dimension', ko: '점 (뷰 평면 또는 용지)', en: 'Points (view plane or page)' }),
    P('Offset', 'length', 8, { group: 'Format', ko: '치수선 거리 (용지)', en: 'Dimension line offset (page)' }),
    P('TextAngle', 'angle', 45, { group: 'Format', ko: '지시선 각도 (반지름·지름)', en: 'Leader angle (radius, diameter)' }),
    P('Decimals', 'int', 2, { group: 'Format', min: 0, max: 6, ko: '소수 자릿수', en: 'Decimals' }),
    P('Override', 'string', '', { group: 'Format', ko: '대체 글자', en: 'Override text' }),
    P('Prefix', 'string', '', { group: 'Format', ko: '앞 글자', en: 'Prefix' }),
    P('Suffix', 'string', '', { group: 'Format', ko: '뒤 글자', en: 'Suffix' }),
    P('TolerancePlus', 'float', 0, { group: 'Tolerance', ko: '위 공차', en: 'Upper tolerance' }),
    P('ToleranceMinus', 'float', 0, { group: 'Tolerance', ko: '아래 공차', en: 'Lower tolerance' }),
    P('FontSize', 'length', 3.5, { group: 'Format', min: 0.5, ko: '글자 크기', en: 'Font size' }),
    ...LINE_PROPS,
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    const type = obj.props.DimType;
    if (!obj.props.View) {
      // A free dimension: points on the page; the page writer measures it (it knows the page scale).
      const pts = (obj.props.Points ?? []).map((p) => [p[0], p[1]]);
      if (pts.length < 2) throw new Error('a free dimension needs two points');
      return { td: { kind: 'dim', free: true, type, points: pts } };
    }
    const bp = baseProjection(ctx.result(obj.props.View), obj.props.SubView);
    if (!bp) throw new Error('the view has no projection');
    if (type === 'ExtentX' || type === 'ExtentY') {
      // The overall width or height of what the view shows (follows the model).
      const b = bp.box;
      const points = type === 'ExtentX' ? [[b.x0, b.y1], [b.x1, b.y1]] : [[b.x1, b.y0], [b.x1, b.y1]];
      const value = type === 'ExtentX' ? b.x1 - b.x0 : b.y1 - b.y0;
      return { td: { kind: 'dim', type, points, value }, value };
    }
    const fixed = () => (obj.props.Points ?? []).map((p) => ({ kind: 'point', p: [p[0], p[1]] }));
    let items; let warning = null;
    if (!obj.props.References?.length) items = fixed();
    else {
      try { items = resolveRefs(ctx, obj.props.References, bp.basis); measure(type, items); } catch (error) {
        // A dimension on a section's cut outline whose edge is gone: keep the last picked points and say so.
        if (!refsOnCut(obj.props.References) || (obj.props.Points ?? []).length < 1) throw error;
        items = fixed(); warning = error.message;
        ctx.warn?.(ctx.language === 'ko' ? `단면 참조를 잃었습니다: ${error.message}` : `The section reference is lost: ${error.message}`);
      }
    }
    const m = measure(type, items);
    return { td: { kind: 'dim', type, ...m, ...(warning ? { warning } : {}) }, value: m.value };
  },
});

// ───────────────────────── annotations

defineType('td.text', {
  wb: 'techdraw', icon: 'tdText', ko: '도면 글', en: 'Annotation text', base: 'Text', kind: 'data', placement: false,
  props: [
    P('Text', 'text', 'Text', { group: 'Annotation', ko: '글', en: 'Text' }),
    ...POS_PROPS(30, 40),
    P('FontSize', 'length', 5, { group: 'Annotation', min: 0.5, ko: '글자 크기', en: 'Font size' }),
    P('Rotation', 'angle', 0, { group: 'Annotation', ko: '회전', en: 'Rotation' }),
    P('Align', 'enum', 'Left', { group: 'Annotation', options: ['Left', 'Center', 'Right'], ko: '정렬', en: 'Alignment' }),
    P('Frame', 'bool', false, { group: 'Annotation', ko: '테두리', en: 'Frame' }),
    ...LINE_PROPS,
  ],
  onOpen: openPageOf,
  build: (obj) => ({ td: { kind: 'text' }, value: obj.props.Text }),
});

const TARGET_PROPS = [
  P('View', 'link', null, { group: 'Target', ko: '뷰', en: 'View' }),
  P('SubView', 'string', '', { group: 'Target', ko: '하위 뷰', en: 'Sub-view' }),
  P('Target', 'vector', [0, 0, 0], { group: 'Target', ko: '가리키는 점 (뷰 평면, 뷰가 없으면 용지)', en: 'Target point (view plane; page without a view)' }),
];

defineType('td.balloon', {
  wb: 'techdraw', icon: 'tdBalloon', ko: '풍선', en: 'Balloon', base: 'Balloon', kind: 'data', placement: false,
  props: [
    P('Text', 'string', '1', { group: 'Balloon', ko: '글', en: 'Text' }),
    P('Shape', 'enum', 'Circle', { group: 'Balloon', options: BALLOON_SHAPES, ko: '모양', en: 'Shape' }),
    P('Size', 'length', 5, { group: 'Balloon', min: 1, ko: '크기', en: 'Size' }),
    P('EndType', 'enum', 'Dot', { group: 'Balloon', options: ['Dot', 'Arrow', 'None'], ko: '끝 모양', en: 'End type' }),
    ...TARGET_PROPS,
    ...POS_PROPS(60, 60),
    ...LINE_PROPS,
  ],
  onOpen: openPageOf,
  build: () => ({ td: { kind: 'balloon' } }),
});

defineType('td.leader', {
  wb: 'techdraw', icon: 'tdLeader', ko: '지시선', en: 'Leader line', base: 'Leader', kind: 'data', placement: false,
  props: [
    P('Points', 'vectorList', [[0, 0, 0], [15, 10, 0], [30, 10, 0]], { group: 'Leader', ko: '꺾이는 점 (시작 기준, 용지)', en: 'Points (relative to the start, page)' }),
    P('Text', 'string', '', { group: 'Leader', ko: '글', en: 'Text' }),
    P('StartSymbol', 'enum', 'Arrow', { group: 'Leader', options: ['Arrow', 'Dot', 'None'], ko: '시작 모양', en: 'Start symbol' }),
    P('FontSize', 'length', 3.5, { group: 'Leader', min: 0.5, ko: '글자 크기', en: 'Font size' }),
    ...TARGET_PROPS,
    ...POS_PROPS(60, 80),
    ...LINE_PROPS,
  ],
  onOpen: openPageOf,
  build: () => ({ td: { kind: 'leader' } }),
});

defineType('td.centerLine', {
  wb: 'techdraw', icon: 'tdCenterLine', ko: '중심선', en: 'Centre line', base: 'CenterLine', kind: 'data', placement: false,
  props: [
    P('Mode', 'enum', 'Circle', { group: 'Centre line', options: ['Circle', 'Between lines', 'Points'], ko: '방식', en: 'Mode' }),
    P('View', 'link', null, { group: 'Centre line', ko: '뷰', en: 'View' }),
    P('SubView', 'string', '', { group: 'Centre line', ko: '하위 뷰', en: 'Sub-view' }),
    P('References', 'linkSubList', [], { group: 'Centre line', ko: '참조 모서리', en: 'Reference edges' }),
    P('Points', 'vectorList', [], { group: 'Centre line', ko: '점 (뷰 평면)', en: 'Points (view plane)' }),
    P('Extension', 'length', 3, { group: 'Centre line', min: 0, ko: '연장 (용지)', en: 'Extension (page)' }),
    ...LINE_PROPS,
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    const bp = baseProjection(ctx.result(obj.props.View), obj.props.SubView);
    if (!bp) throw new Error('the view has no projection');
    const items = obj.props.References?.length ? resolveRefs(ctx, obj.props.References, bp.basis) : (obj.props.Points ?? []).map((p) => ({ kind: 'point', p: [p[0], p[1]] }));
    const mode = obj.props.Mode;
    if (mode === 'Circle') {
      const circles = items.filter((it) => it.kind === 'circle').map((it) => ({ c: it.c, r: it.r }));
      if (!circles.length) throw new Error('pick circles');
      return { td: { kind: 'centerLine', circles } };
    }
    if (mode === 'Between lines') {
      const ls = items.filter((it) => it.kind === 'line');
      if (ls.length < 2) throw new Error('pick two lines');
      const [p, q] = ls;
      // Match the ends so the middle line does not cross.
      const sameWay = (p.b[0] - p.a[0]) * (q.b[0] - q.a[0]) + (p.b[1] - p.a[1]) * (q.b[1] - q.a[1]) >= 0;
      const qa = sameWay ? q.a : q.b; const qb = sameWay ? q.b : q.a;
      return { td: { kind: 'centerLine', segment: [[(p.a[0] + qa[0]) / 2, (p.a[1] + qa[1]) / 2], [(p.b[0] + qb[0]) / 2, (p.b[1] + qb[1]) / 2]] } };
    }
    const pts = items.flatMap((it) => (it.kind === 'point' ? [it.p] : it.kind === 'circle' ? [it.c] : [it.a, it.b]));
    if (pts.length < 2) throw new Error('pick two points');
    return { td: { kind: 'centerLine', segment: [pts[0], pts[1]] } };
  },
});

defineType('td.hatch', {
  wb: 'techdraw', icon: 'tdHatch', ko: '면 해치', en: 'Face hatch', base: 'Hatch', kind: 'data', placement: false,
  props: [
    P('View', 'link', null, { group: 'Hatch', ko: '뷰', en: 'View' }),
    P('SubView', 'string', '', { group: 'Hatch', ko: '하위 뷰', en: 'Sub-view' }),
    P('References', 'linkSubList', [], { group: 'Hatch', ko: '면', en: 'Faces' }),
    P('Points', 'vectorList', [], { group: 'Hatch', ko: '닫힌 영역 점 (뷰 평면)', en: 'Area points (view plane)' }),
    P('Spacing', 'length', 2, { group: 'Hatch', min: 0.2, ko: '간격 (용지)', en: 'Spacing (page)' }),
    P('Angle', 'angle', 45, { group: 'Hatch', ko: '각도', en: 'Angle' }),
    P('Cross', 'bool', false, { group: 'Hatch', ko: '교차 해치', en: 'Cross hatch' }),
    ...LINE_PROPS,
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    const bp = baseProjection(ctx.result(obj.props.View), obj.props.SubView);
    if (!bp) throw new Error('the view has no projection');
    const triangles = [];
    for (const ref of obj.props.References ?? []) {
      const r = ctx.doc.results.get(ref.obj);
      if (!r?.shape) continue;
      for (const sub of ref.subs ?? []) {
        const f = /^Face\d+$/.test(sub) ? subElement(r.shape, sub) : null;
        if (!f) continue;
        const m = f.mesh({ tolerance: 0.05, angularTolerance: 0.2 });
        const uv = (i) => toUV([m.vertices[i * 3], m.vertices[i * 3 + 1], m.vertices[i * 3 + 2]], bp.basis);
        for (let i = 0; i + 2 < m.triangles.length; i += 3) triangles.push([...uv(m.triangles[i]), ...uv(m.triangles[i + 1]), ...uv(m.triangles[i + 2])]);
      }
    }
    const pts = (obj.props.Points ?? []).map((p) => [p[0], p[1]]);
    for (let i = 1; i + 1 < pts.length; i++) triangles.push([...pts[0], ...pts[i], ...pts[i + 1]]); // a fan (convex areas)
    if (!triangles.length) throw new Error('pick a face or give an area');
    return { td: { kind: 'hatch', triangles } };
  },
});

defineType('td.symbol', {
  wb: 'techdraw', icon: 'tdSurfaceFinish', ko: '도면 기호', en: 'Drawing symbol', base: 'Symbol', kind: 'data', placement: false,
  props: [
    P('SymbolType', 'enum', 'SurfaceFinish', { group: 'Symbol', options: SYMBOL_TYPES, ko: '기호 종류', en: 'Symbol type' }),
    P('Text', 'string', 'Ra 3.2', { group: 'Symbol', ko: '값', en: 'Value' }),
    P('Size', 'length', 6, { group: 'Symbol', min: 1, ko: '크기', en: 'Size' }),
    P('Rotation', 'angle', 0, { group: 'Symbol', ko: '회전', en: 'Rotation' }),
    P('OtherSide', 'bool', false, { group: 'Symbol', ko: '반대쪽 (용접)', en: 'Other side (weld)' }),
    P('AllAround', 'bool', false, { group: 'Symbol', ko: '전체 둘레 (용접)', en: 'All around (weld)' }),
    ...TARGET_PROPS,
    ...POS_PROPS(80, 60),
    ...LINE_PROPS,
  ],
  onOpen: openPageOf,
  build: () => ({ td: { kind: 'symbol' } }),
});

defineType('td.bom', {
  wb: 'techdraw', icon: 'tdBom', ko: '부품표', en: 'Bill of materials', base: 'BOM', kind: 'data', placement: false,
  props: [
    ...POS_PROPS(20, 120),
    P('RowHeight', 'length', 7, { group: 'Table', min: 3, ko: '행 높이', en: 'Row height' }),
    P('FontSize', 'length', 3, { group: 'Table', min: 0.5, ko: '글자 크기', en: 'Font size' }),
    P('Extra', 'linkList', [], { group: 'Table', ko: '추가 객체', en: 'Extra objects' }),
    ...LINE_PROPS,
  ],
  onOpen: openPageOf,
  build: () => ({ td: { kind: 'bom' } }),
});

/** Every type of this workbench (for tests and the tree). */
export const TD_TYPES = ['td.page', 'td.view', 'td.projGroup', 'td.section', 'td.detail', 'td.dimension', 'td.text', 'td.balloon', 'td.leader', 'td.centerLine', 'td.hatch', 'td.symbol', 'td.bom'];
