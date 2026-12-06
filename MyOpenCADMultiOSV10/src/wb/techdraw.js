// Technical drawing workbench: technical drawing pages made from the 3D model. A page (paper, scale, template with a
// title block) holds views of objects (the kernel's hidden-line projection), projection groups (first or third
// angle), section views (a cutting plane with hatching) and detail views (a circle at a larger scale), dimensions
// (length, horizontal, vertical, radius, diameter, angle — attached to the model's vertices and edges, or free),
// annotations (text, balloons, centre lines, leaders, hatches, surface-finish, weld and datum symbols) and a bill
// of materials. Pages open in the page editor (src/ui/page-view.js) and export to SVG, DXF and PDF, or print.
//
// Types: techdraw-types.js; page layout and writers: techdraw-compose.js; geometry: techdraw-geom.js.
import { defineCommand, defineWorkbench } from './registry.js';
import { VIEW_TYPES, baseProjection, GROUP_VIEWS, refsOnCut } from './techdraw-types.js';
import { composePage, pageSvg, pageDxf, pagePdf, pdfTextOk, frameOf, pageItems } from './techdraw-compose.js';
import { pageSize, PAPER_NAMES, DETAIL_BOUNDARIES } from './techdraw-geom.js';
import { planAutoDimensions } from './techdraw-autodim.js';
import { embedFonts } from '../cad/text-metrics.js';
import { isDesktop, invoke } from '../platform/native.js';

// The page as a picture comes from ui/page-view.js, which imports this module (and a style sheet): it hands its
// two renderers over here when it loads, so this module needs no import of it.
const pageRender = {};
export function setPageRenderers(renderers) { Object.assign(pageRender, renderers); }

export * from './techdraw-types.js';
export { composePage, pageSvg, pageDxf, pagePdf, pdfTextOk } from './techdraw-compose.js';
export { planAutoDimensions } from './techdraw-autodim.js';

// ───────────────────────── the open page (the page editor sets it)

/** The page shown in the page editor ({ name, view }: the editor object, or nulls). */
export const pageFocus = { name: null, view: null };
export function setPageFocus(name, view) { pageFocus.name = name; pageFocus.view = view; }

// ───────────────────────── helpers

const T = (app, k, e) => ((app.lang?.() ?? 'ko') === 'ko' ? k : e);
const report = (app, kind, k, e) => app.notify?.(kind, T(app, k, e));
const pagesOf = (doc) => doc?.ofType('td.page') ?? [];
const pageOfItem = (doc, name) => pagesOf(doc).find((p) => (p.props.Items ?? []).includes(name)) ?? null;

/** The page commands work on: the open one, a selected one, the page of a selected item, else the first page. */
export function activePage(app) {
  const doc = app.doc();
  if (!doc) return null;
  if (pageFocus.name && doc.get(pageFocus.name)?.type === 'td.page') return doc.get(pageFocus.name);
  for (const n of app.selectedObjects?.() ?? []) {
    const o = doc.get(n);
    if (o?.type === 'td.page') return o;
    const p = pageOfItem(doc, n);
    if (p) return p;
  }
  return pagesOf(doc)[0] ?? null;
}

/** A selected view (or the only view of the active page). */
export function activeView(app, types = VIEW_TYPES) {
  const doc = app.doc();
  for (const s of app.selection?.() ?? []) { const o = doc.get(s.obj); if (o && types.has(o.type)) return o; }
  const page = activePage(app);
  const views = (page?.props.Items ?? []).map((n) => doc.get(n)).filter((o) => o && types.has(o.type));
  return views.length >= 1 ? views[0] : null;
}

/** Objects to draw: the selected objects with a shape, else every visible top-level object with one. */
export function sourcesFor(app) {
  const doc = app.doc();
  const isModel = (n) => { const o = doc.get(n); return o && !o.type.startsWith('td.') && app.hasShape(n); };
  const picked = [...new Set((app.selectedObjects?.() ?? []).filter(isModel))];
  if (picked.length) return picked;
  return doc.roots().filter((o) => o.view?.Visibility !== false && isModel(o.name)).map((o) => o.name);
}

/** Adds an object to a page (in the caller's transaction). */
export function addToPage(doc, page, type, props = {}, label = null) {
  const obj = doc.addObject(type, { props, label });
  doc.setProp(page.name, 'Items', [...(doc.get(page.name).props.Items ?? []), obj.name]);
  return obj;
}

/** A new page in a document (A3 landscape unless told). */
export function newPage(doc, { paper = 'A3', orientation = 'Landscape', scale = 1, template = 'Title block', title = '' } = {}) {
  return doc.addObject('td.page', { props: { Paper: paper, Orientation: orientation, Scale: scale, Template: template, Title: title || doc.label || '' } });
}

/** Runs a page change as one undo step, rebuilds and shows the page; returns what fn returned. */
export async function onPage(app, label, fn, { open = true, create = true } = {}) {
  await app.kernel?.();
  let page = activePage(app);
  let out;
  app.transact(label, (d) => {
    if (!page && create) page = newPage(d);
    out = fn(d, page);
  });
  await app.recompute?.();
  const made = out?.name ?? null;
  if (made) app.select?.([made]);
  if (open && page && pageFocus.name !== page.name) app.openPage(page.name);
  else pageFocus.view?.render?.();
  return out;
}

export const pageDims = (page) => pageSize(page.props.Paper, page.props.Orientation);

/** A view that shows an object (for references picked in the 3D view): { view, sub }. */
export function viewShowing(app, objName) {
  const doc = app.doc();
  const page = activePage(app);
  const pick = activeView(app);
  const holds = (v) => (v.props.Source ?? doc.get(v.props.BaseView)?.props.Source ?? []).some((n) => n === objName || contains(doc, n, objName));
  if (pick && holds(pick)) return { view: pick, sub: pick.type === 'td.projGroup' ? 'Front' : '' };
  for (const n of page?.props.Items ?? []) { const v = doc.get(n); if (v && VIEW_TYPES.has(v.type) && v.type !== 'td.detail' && holds(v)) return { view: v, sub: v.type === 'td.projGroup' ? 'Front' : '' }; }
  return null;
}

function contains(doc, group, name, depth = 0) {
  const o = doc.get(group);
  if (!o || depth > 20) return false;
  return doc.childrenOf(o).some((c) => c === name || contains(doc, c, name, depth + 1));
}

/** The picked sub-elements of the 3D selection: [{ obj, subs }] grouped by object. */
export function pickedRefs(app, re) {
  const map = new Map();
  for (const s of app.selection?.() ?? []) if (re.test(s.sub ?? '')) { if (!map.has(s.obj)) map.set(s.obj, []); map.get(s.obj).push(s.sub); }
  return [...map].map(([obj, subs]) => ({ obj, subs }));
}

async function ask(app, ko, en, icon, fields) {
  return app.form({ ko, en, icon, fields });
}

// ───────────────────────── pages

defineCommand('td.newPage', {
  icon: 'tdNewPage', ko: '새 도면 페이지', en: 'New drawing page', tipKo: '용지 크기·방향·축척·양식을 골라 도면 페이지를 만듭니다.', tipEn: 'Makes a drawing page with a paper size, orientation, scale and template.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const v = await ask(app, '새 도면 페이지', 'New drawing page', 'tdNewPage', [
      { key: 'paper', kind: 'enum', ko: '용지', en: 'Paper', value: 'A3', options: PAPER_NAMES },
      { key: 'orientation', kind: 'enum', ko: '방향', en: 'Orientation', value: 'Landscape', options: [{ value: 'Landscape', ko: '가로', en: 'Landscape' }, { value: 'Portrait', ko: '세로', en: 'Portrait' }] },
      { key: 'scale', kind: 'float', ko: '축척 (1 = 1:1, 0.5 = 1:2)', en: 'Scale (1 = 1:1, 0.5 = 1:2)', value: 1 },
      { key: 'template', kind: 'enum', ko: '양식', en: 'Template', value: 'Title block', options: [{ value: 'Title block', ko: '표제란', en: 'Title block' }, { value: 'Frame only', ko: '테두리만', en: 'Frame only' }, { value: 'None', ko: '없음', en: 'None' }] },
      { key: 'title', kind: 'string', ko: '제목', en: 'Title', value: app.doc()?.label ?? '' },
    ]);
    if (!v) return null;
    let page;
    app.transact('td.newPage', (doc) => { page = newPage(doc, { paper: v.paper, orientation: v.orientation, scale: Number(v.scale) || 1, template: v.template, title: v.title }); });
    await app.recompute?.();
    app.select?.([page.name]);
    app.openPage(page.name);
    return page.name;
  },
});

defineCommand('td.openPage', {
  icon: 'tdOpenPage', ko: '도면 페이지 열기', en: 'Open drawing page', tipKo: '선택한(또는 첫) 도면 페이지를 페이지 편집기에서 엽니다.', tipEn: 'Opens the selected (or first) drawing page in the page editor.',
  enabled: (app) => app.hasDoc() && pagesOf(app.doc()).length > 0,
  run: (app) => { const p = activePage(app); if (p) app.openPage(p.name); return p?.name ?? null; },
});

// ───────────────────────── views

const ORIENT_OPTIONS = [
  { value: 'Front', ko: '정면', en: 'Front' }, { value: 'Top', ko: '평면 (위)', en: 'Top' }, { value: 'Right', ko: '우측면', en: 'Right' }, { value: 'Left', ko: '좌측면', en: 'Left' },
  { value: 'Rear', ko: '배면', en: 'Rear' }, { value: 'Bottom', ko: '저면', en: 'Bottom' }, { value: 'Isometric', ko: '등각', en: 'Isometric' },
];

defineCommand('td.view', {
  icon: 'tdView', ko: '뷰 넣기', en: 'Insert view', tipKo: '선택한 객체(없으면 보이는 전체)의 투상도를 페이지에 넣습니다.', tipEn: 'Puts a projection of the selected objects (or everything visible) on the page.',
  enabled: (app) => app.hasDoc() && sourcesFor(app).length > 0,
  run: async (app) => {
    const sources = sourcesFor(app);
    const v = await ask(app, '뷰 넣기', 'Insert view', 'tdView', [
      { key: 'orientation', kind: 'enum', ko: '방향', en: 'Orientation', value: 'Front', options: ORIENT_OPTIONS },
      { key: 'hidden', kind: 'bool', ko: '숨은선 보이기', en: 'Show hidden lines', value: false },
    ]);
    if (!v) return null;
    return onPage(app, 'td.view', (doc, page) => {
      const [W, H] = pageDims(page);
      return addToPage(doc, page, 'td.view', { Source: sources, Orientation: v.orientation, HardHidden: v.hidden, X: W * 0.35, Y: H * 0.55 });
    });
  },
});

defineCommand('td.projGroup', {
  icon: 'tdProjGroup', ko: '투상도 그룹', en: 'Projection group', tipKo: '정면·평면·측면·등각 투상도를 제1각법 또는 제3각법으로 배치합니다.', tipEn: 'Lays out front, top, side and isometric views in first or third angle projection.',
  enabled: (app) => app.hasDoc() && sourcesFor(app).length > 0,
  run: async (app) => {
    const sources = sourcesFor(app);
    const v = await ask(app, '투상도 그룹', 'Projection group', 'tdProjGroup', [
      ...GROUP_VIEWS.filter((n) => n !== 'Front').map((n) => ({ key: n, kind: 'bool', ko: ORIENT_OPTIONS.find((o) => o.value === n).ko, en: n, value: ['Top', 'Right', 'Isometric'].includes(n) })),
      { key: 'type', kind: 'enum', ko: '투상법', en: 'Projection type', value: 'Page', options: [{ value: 'Page', ko: '페이지 설정', en: 'Page setting' }, { value: 'First angle', ko: '제1각법', en: 'First angle' }, { value: 'Third angle', ko: '제3각법', en: 'Third angle' }] },
      { key: 'scaleType', kind: 'enum', ko: '축척', en: 'Scale', value: 'Automatic', options: [{ value: 'Automatic', ko: '자동', en: 'Automatic' }, { value: 'Page', ko: '페이지 축척', en: 'Page scale' }] },
    ]);
    if (!v) return null;
    const list = ['Front', ...GROUP_VIEWS.filter((n) => n !== 'Front' && v[n])];
    return onPage(app, 'td.projGroup', (doc, page) => {
      const [W, H] = pageDims(page);
      return addToPage(doc, page, 'td.projGroup', { Source: sources, Projections: list, ProjectionType: v.type, ScaleType: v.scaleType, X: W * 0.3, Y: H * 0.45 });
    });
  },
});

defineCommand('td.section', {
  icon: 'tdSection', ko: '단면도', en: 'Section view', tipKo: '선택한 뷰를 평면으로 잘라 단면을 해치로 보여 주는 뷰를 만듭니다.', tipEn: 'Cuts the selected view with a plane and shows the cut faces hatched.',
  enabled: (app) => app.hasDoc() && Boolean(activeView(app, new Set(['td.view', 'td.projGroup']))),
  run: async (app) => {
    const base = activeView(app, new Set(['td.view', 'td.projGroup']));
    const used = app.doc().ofType('td.section').map((s) => s.props.SectionLabel);
    const letter = 'ABCDEFGHJKLMNPRSTUVWXYZ'.split('').find((c) => !used.includes(c)) ?? 'A';
    const v = await ask(app, '단면도', 'Section view', 'tdSection', [
      { key: 'direction', kind: 'enum', ko: '보는 방향', en: 'Looking', value: 'Right', options: [{ value: 'Right', ko: '오른쪽', en: 'Right' }, { value: 'Left', ko: '왼쪽', en: 'Left' }, { value: 'Up', ko: '위', en: 'Up' }, { value: 'Down', ko: '아래', en: 'Down' }] },
      { key: 'offset', kind: 'float', ko: '절단 위치 (중심에서, mm)', en: 'Cut offset (from the centre, mm)', value: 0 },
      { key: 'label', kind: 'string', ko: '단면 기호', en: 'Label', value: letter },
    ]);
    if (!v) return null;
    return onPage(app, 'td.section', (doc, page) => {
      const [W, H] = pageDims(page);
      return addToPage(doc, page, 'td.section', { BaseView: base.name, BaseSub: base.type === 'td.projGroup' ? 'Front' : '', Direction: v.direction, Offset: Number(v.offset) || 0, SectionLabel: v.label || letter, X: Math.min(W - 60, (Number(base.props.X) || 0) + W * 0.35), Y: Number(base.props.Y) || H / 2 });
    });
  },
});

defineCommand('td.detail', {
  icon: 'tdDetail', ko: '상세도', en: 'Detail view', tipKo: '선택한 뷰의 원·사각형·둥근 사각형 안쪽을 크게 확대한 뷰를 만듭니다.', tipEn: 'Shows the inside of a circle, rectangle or rounded rectangle of the selected view at a larger scale.',
  enabled: (app) => app.hasDoc() && Boolean(activeView(app)),
  run: async (app) => {
    const base = activeView(app);
    const sub = base.type === 'td.projGroup' ? 'Front' : '';
    const bp = baseProjection(app.result(base.name), sub);
    const box = bp?.box ?? { x0: -10, y0: -10, x1: 10, y1: 10 };
    const used = app.doc().ofType('td.detail').map((s) => s.props.Reference);
    const letter = 'BCDEFGHJKLMNPRSTUVWXYZ'.split('').find((c) => !used.includes(c)) ?? 'B';
    const v = await ask(app, '상세도', 'Detail view', 'tdDetail', [
      { key: 'u', kind: 'float', ko: '중심 U (모델 mm)', en: 'Centre U (model mm)', value: Math.round(box.x1 * 100) / 100 },
      { key: 'v', kind: 'float', ko: '중심 V (모델 mm)', en: 'Centre V (model mm)', value: Math.round(box.y1 * 100) / 100 },
      { key: 'boundary', kind: 'enum', ko: '경계 모양', en: 'Boundary', value: 'Circle', options: DETAIL_BOUNDARIES.map((b) => ({ value: b, ko: { Circle: '원', Rectangle: '사각형', 'Rounded rectangle': '둥근 사각형' }[b], en: b })) },
      { key: 'radius', kind: 'length', ko: '반지름 (모델; 사각형은 폭·높이의 절반)', en: 'Radius (model; half the width and height of a rectangle)', value: Math.max(1, Math.round(Math.min(box.x1 - box.x0, box.y1 - box.y0) * 25) / 100) },
      { key: 'factor', kind: 'float', ko: '배율', en: 'Scale factor', value: 2 },
      { key: 'ref', kind: 'string', ko: '상세 기호', en: 'Reference', value: letter },
    ]);
    if (!v) return null;
    return onPage(app, 'td.detail', (doc, page) => {
      const [W, H] = pageDims(page);
      return addToPage(doc, page, 'td.detail', { BaseView: base.name, BaseSub: sub, Boundary: v.boundary || 'Circle', AnchorU: Number(v.u) || 0, AnchorV: Number(v.v) || 0, Radius: Number(v.radius) || 5, ScaleFactor: Number(v.factor) || 2, Reference: v.ref || letter, X: W * 0.8, Y: H * 0.7 });
    });
  },
});

// ───────────────────────── dimensions

const DIM_COMMANDS = [
  ['td.dimLength', 'Distance', 'tdDimLength', '길이 치수', 'Length dimension', '두 점(또는 모서리 하나) 사이의 거리', 'The distance between two points (or along one edge)', /^(Edge|Vertex)\d+$/],
  ['td.dimHorizontal', 'DistanceX', 'tdDimHorizontal', '수평 치수', 'Horizontal dimension', '두 점 사이의 가로 거리', 'The horizontal distance between two points', /^(Edge|Vertex)\d+$/],
  ['td.dimVertical', 'DistanceY', 'tdDimVertical', '수직 치수', 'Vertical dimension', '두 점 사이의 세로 거리', 'The vertical distance between two points', /^(Edge|Vertex)\d+$/],
  ['td.dimRadius', 'Radius', 'tdDimRadius', '반지름 치수', 'Radius dimension', '원·호 모서리의 반지름', 'The radius of a circular edge', /^Edge\d+$/],
  ['td.dimDiameter', 'Diameter', 'tdDimDiameter', '지름 치수', 'Diameter dimension', '원·호 모서리의 지름', 'The diameter of a circular edge', /^Edge\d+$/],
  ['td.dimAngle', 'Angle', 'tdDimAngle', '각도 치수', 'Angle dimension', '두 직선 모서리 사이의 각도', 'The angle between two straight edges', /^Edge\d+$/],
];

for (const [id, type, icon, ko, en, tipKo, tipEn, re] of DIM_COMMANDS) {
  defineCommand(id, {
    icon, ko, en,
    tipKo: `${tipKo}. 페이지 편집기에서는 꼭짓점·모서리를 차례로 누르고, 3D 보기에서는 모서리·꼭짓점을 고른 뒤 실행합니다.`,
    tipEn: `${tipEn}. In the page editor click the vertices or edges; in the 3D view pick edges or vertices first.`,
    enabled: (app) => app.hasDoc() && (Boolean(pageFocus.view) || pickedRefs(app, re).length > 0),
    run: async (app) => {
      if (pageFocus.view && !pickedRefs(app, re).length) { pageFocus.view.startTool({ kind: 'dim', type }); return null; }
      const refs = pickedRefs(app, re);
      if (!refs.length) { report(app, 'info', '도면 페이지를 열고 점을 누르거나, 3D 보기에서 모서리를 고르세요.', 'Open a page and click points, or pick edges in the 3D view.'); return null; }
      const shown = viewShowing(app, refs[0].obj);
      if (!shown) { report(app, 'warning', '고른 객체를 보여 주는 뷰가 페이지에 없습니다.', 'No view on the page shows the picked object.'); return null; }
      return onPage(app, id, (doc, page) => addToPage(doc, page, 'td.dimension', { DimType: type, View: shown.view.name, SubView: shown.sub, References: refs, Offset: type === 'Angle' ? 15 : 8 }));
    },
  });
}

/** Makes a dimension from the page editor's picks (in its own undo step). */
export async function dimensionFromPicks(app, type, view, sub, picks) {
  const refs = new Map();
  const allRefs = picks.every((p) => p.ref);
  if (allRefs) for (const p of picks) { if (!refs.has(p.ref.obj)) refs.set(p.ref.obj, []); refs.get(p.ref.obj).push(p.ref.sub); }
  const props = { DimType: type, View: view, SubView: sub, Offset: type === 'Angle' ? 15 : 8 };
  if (allRefs) props.References = [...refs].map(([obj, subs]) => ({ obj, subs }));
  // Points without references — and, for references to a section's cut outline, the picked points to fall back on.
  if (!allRefs || refsOnCut(props.References)) props.Points = picks.flatMap((p) => (p.kind === 'line' && p.points ? p.points : p.kind === 'circle' && p.ref ? [p.uv, [p.uv[0] + (p.r ?? 0), p.uv[1]]] : p.points ?? [p.uv])).map((uv) => [uv[0], uv[1], 0]);
  return onPage(app, `td.dim${type}`, (doc, page) => addToPage(doc, page, 'td.dimension', props), { open: false });
}

// ───────────────────────── automatic dimensions

/** The frames automatic dimensioning works on: a selected view (all views of a selected projection group). */
function autoTargets(app, model) {
  const view = activeView(app, new Set(['td.view', 'td.projGroup', 'td.section']));
  if (!view) return [];
  return [...model.frames.values()].filter((f) => f.name === view.name);
}

/** The dimensions on a page with their measured values (for automatic dimensioning). */
function pageDimensions(doc, page) {
  return pageItems(doc, page).filter((o) => o.type === 'td.dimension').map((o) => ({ ...o.props, value: doc.results.get(o.name)?.value }));
}

/** Adds automatic dimensions to views of a page (one undo step); returns the new dimensions' names. */
export async function autoDimension(app, options = {}) {
  const doc = app.doc(); const page = activePage(app);
  if (!page) return [];
  await app.recompute?.();
  const model = composePage(doc, page.name, { lang: app.lang?.() ?? 'en' });
  const targets = options.views ? [...model.frames.values()].filter((f) => options.views.includes(f.name)) : autoTargets(app, model);
  if (!targets.length) { report(app, 'info', '치수를 넣을 뷰를 고르세요.', 'Select a view to dimension.'); return []; }
  const plan = planAutoDimensions(model, targets, { ...options, existing: pageDimensions(doc, page) });
  if (!plan.length) { report(app, 'info', '더할 치수가 없습니다(이미 모두 있음).', 'There is nothing to add (every dimension is there).'); return []; }
  const made = await onPage(app, 'td.autoDimension', (d, pg) => plan.map((p) => addToPage(d, pg, 'td.dimension', p.props)), { open: !pageFocus.view });
  const names = (made ?? []).map((o) => o.name);
  app.select?.(names);
  report(app, 'success', `치수 ${names.length}개를 넣었습니다.`, `Added ${names.length} dimensions.`);
  return names;
}

defineCommand('td.autoDimension', {
  icon: 'tdAutoDimension', ko: '자동 치수', en: 'Automatic dimensions',
  tipKo: '선택한 뷰(투상도 그룹이면 모든 뷰)에 전체 크기·구멍 지름·필렛 반지름·구멍 위치 치수를 겹치지 않게 넣습니다. 모델이 바뀌면 따라 바뀝니다.',
  tipEn: 'Adds the overall size, hole diameters, fillet radii and hole positions to the selected view (every view of a projection group), without overlaps. They follow model changes.',
  enabled: (app) => app.hasDoc() && Boolean(activeView(app, new Set(['td.view', 'td.projGroup', 'td.section']))),
  run: async (app) => {
    const v = await ask(app, '자동 치수', 'Automatic dimensions', 'tdAutoDimension', [
      { key: 'style', kind: 'enum', ko: '구멍 위치', en: 'Hole positions', value: 'Baseline', options: [{ value: 'Baseline', ko: '기준선 (모두 한 모서리에서)', en: 'Baseline (all from one edge)' }, { value: 'Chain', ko: '연속 (하나씩 이어서)', en: 'Chain (one after the other)' }] },
      { key: 'overall', kind: 'bool', ko: '전체 크기', en: 'Overall size', value: true },
      { key: 'holes', kind: 'bool', ko: '구멍 지름과 위치', en: 'Hole diameters and positions', value: true },
      { key: 'radii', kind: 'bool', ko: '필렛·호 반지름', en: 'Fillet and arc radii', value: true },
    ]);
    if (!v) return null;
    return autoDimension(app, { style: v.style, overall: v.overall !== false, holes: v.holes !== false, radii: v.radii !== false });
  },
});

// ───────────────────────── view alignment

const ALIGNABLE = new Set(['td.view', 'td.section', 'td.detail']);

/** The selected views in selection order: the first stays, the others are aligned with it. */
function selectedViews(app) {
  const doc = app.doc();
  return [...new Set(app.selectedObjects?.() ?? [])].map((n) => doc.get(n)).filter((o) => o && VIEW_TYPES.has(o.type));
}

/**
 * Aligns views with a base view: 'Horizontal' (same height on the page) or 'Vertical' (same column). Lone views
 * stay locked in line (they follow the base when it moves; dragging them moves them only along the line); a
 * projection group is moved once. mode 'None' removes the locks.
 */
export async function alignViews(app, mode, names = null) {
  const doc = app.doc(); const page = activePage(app);
  const list = names ? names.map((n) => doc.get(n)).filter(Boolean) : selectedViews(app);
  if (mode === 'None') {
    const locked = list.filter((o) => ALIGNABLE.has(o.type) && o.props.AlignMode !== 'None');
    if (!locked.length) { report(app, 'info', '정렬이 고정된 뷰를 고르세요.', 'Select views locked in line.'); return 0; }
    app.transact('td.alignRemove', (d) => { for (const o of locked) { d.setProp(o.name, 'AlignMode', 'None'); d.setProp(o.name, 'AlignTo', null); } });
    await app.recompute?.(); pageFocus.view?.render?.();
    return locked.length;
  }
  if (list.length < 2 || !page) { report(app, 'info', '뷰를 두 개 이상 고르세요(처음 고른 뷰에 맞춥니다).', 'Select two or more views (they line up with the first one).'); return 0; }
  const [base, ...rest] = list;
  const frames = composePage(doc, page.name).frames;
  const baseFrame = frameOf(frames, base.name, base.type === 'td.projGroup' ? 'Front' : '');
  if (!baseFrame) return 0;
  app.transact(mode === 'Horizontal' ? 'td.alignHorizontal' : 'td.alignVertical', (d) => {
    for (const o of rest) {
      const f = frameOf(frames, o.name, o.type === 'td.projGroup' ? 'Front' : '');
      if (!f) continue;
      // Anchors are page points (y down); X / Y are from the bottom-left corner. A group moves by its front view.
      if (mode === 'Horizontal') d.setProp(o.name, 'Y', (Number(o.props.Y) || 0) - (baseFrame.T.anchor[1] - f.T.anchor[1]));
      else d.setProp(o.name, 'X', (Number(o.props.X) || 0) + (baseFrame.T.anchor[0] - f.T.anchor[0]));
      if (ALIGNABLE.has(o.type)) { d.setProp(o.name, 'AlignTo', base.name); d.setProp(o.name, 'AlignMode', mode); }
    }
  });
  await app.recompute?.(); pageFocus.view?.render?.();
  return rest.length;
}

defineCommand('td.alignHorizontal', {
  icon: 'tdAlignHorizontal', ko: '뷰 가로 정렬', en: 'Align views horizontally',
  tipKo: '고른 뷰들을 처음 고른 뷰와 같은 높이에 맞추고, 그 줄에 고정합니다(기준 뷰를 옮기면 따라옵니다).', tipEn: 'Puts the selected views at the height of the first one and keeps them in line (they follow it when it moves).',
  enabled: (app) => app.hasDoc() && selectedViews(app).length >= 2,
  run: (app) => alignViews(app, 'Horizontal'),
});

defineCommand('td.alignVertical', {
  icon: 'tdAlignVertical', ko: '뷰 세로 정렬', en: 'Align views vertically',
  tipKo: '고른 뷰들을 처음 고른 뷰와 같은 가로 위치에 맞추고, 그 줄에 고정합니다.', tipEn: 'Puts the selected views in the column of the first one and keeps them in line.',
  enabled: (app) => app.hasDoc() && selectedViews(app).length >= 2,
  run: (app) => alignViews(app, 'Vertical'),
});

defineCommand('td.alignRemove', {
  icon: 'tdAlignRemove', ko: '뷰 정렬 풀기', en: 'Unlock view alignment', tipKo: '고른 뷰의 정렬 고정을 풀어 자유롭게 옮길 수 있게 합니다.', tipEn: 'Frees the selected views from their alignment lock so they move freely.',
  enabled: (app) => app.hasDoc() && selectedViews(app).some((o) => ALIGNABLE.has(o.type) && o.props.AlignMode && o.props.AlignMode !== 'None'),
  run: (app) => alignViews(app, 'None'),
});

// ───────────────────────── annotations

/** A placement command: in the page editor the next click(s) place it; otherwise it goes to a default spot. */
function placeCommand(id, { icon, ko, en, tipKo, tipEn, type, props, target = false, ask: askFields = null }) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc(),
    run: async (app) => {
      let extra = {};
      if (askFields) {
        const v = await ask(app, ko, en, icon, askFields(app));
        if (!v) return null;
        extra = v;
      }
      const make = (place) => onPage(app, id, (doc, page) => {
        const [W, H] = pageDims(page);
        const base = typeof props === 'function' ? props(app, extra, doc, page) : { ...props };
        return addToPage(doc, page, type, { X: W * 0.25, Y: H * 0.3, ...base, ...place });
      }, { open: !pageFocus.view });
      if (pageFocus.view) { pageFocus.view.startTool({ kind: 'place', target, make, type }); return null; }
      return make({});
    },
  });
}

placeCommand('td.text', {
  icon: 'tdText', ko: '글 넣기', en: 'Insert text', tipKo: '페이지에 여러 줄 글을 넣습니다(누른 곳에).', tipEn: 'Puts multi-line text on the page (where you click).',
  type: 'td.text', props: (app, v) => ({ Text: v.text ?? 'Text', FontSize: Number(v.size) || 5 }),
  ask: () => [{ key: 'text', kind: 'text', ko: '글', en: 'Text', value: '', rows: 4 }, { key: 'size', kind: 'float', ko: '글자 크기 (mm)', en: 'Font size (mm)', value: 5 }],
});

placeCommand('td.balloon', {
  icon: 'tdBalloon', ko: '풍선', en: 'Balloon', tipKo: '부품 번호 풍선: 먼저 가리킬 곳, 다음에 풍선 자리를 누릅니다.', tipEn: 'A part number balloon: click what it points at, then where the balloon goes.',
  type: 'td.balloon', target: true, props: (app, v, doc) => ({ Text: String(doc.ofType('td.balloon').length + 1) }),
});

placeCommand('td.leader', {
  icon: 'tdLeader', ko: '지시선', en: 'Leader line', tipKo: '화살표가 있는 지시선과 글: 먼저 가리킬 곳, 다음에 글자 자리를 누릅니다.', tipEn: 'A leader with an arrow and a note: click the target, then where the note goes.',
  type: 'td.leader', target: true, props: (app, v) => ({ Text: v.text ?? '' }),
  ask: () => [{ key: 'text', kind: 'string', ko: '글', en: 'Text', value: '' }],
});

placeCommand('td.surfaceFinish', {
  icon: 'tdSurfaceFinish', ko: '표면 거칠기 기호', en: 'Surface finish symbol', tipKo: '표면 거칠기(다듬질) 기호와 값을 넣습니다.', tipEn: 'Puts a surface finish mark with its value.',
  type: 'td.symbol', props: (app, v) => ({ SymbolType: v.kind ?? 'SurfaceMachined', Text: v.text ?? 'Ra 3.2' }),
  ask: () => [
    { key: 'kind', kind: 'enum', ko: '종류', en: 'Kind', value: 'SurfaceMachined', options: [{ value: 'SurfaceFinish', ko: '기본', en: 'Basic' }, { value: 'SurfaceMachined', ko: '제거 가공', en: 'Material removal' }, { value: 'SurfaceNoRemoval', ko: '제거 금지', en: 'No removal' }] },
    { key: 'text', kind: 'string', ko: '값', en: 'Value', value: 'Ra 3.2' },
  ],
});

placeCommand('td.weld', {
  icon: 'tdWeld', ko: '용접 기호', en: 'Weld symbol', tipKo: '기준선과 화살표가 있는 용접 기호: 먼저 용접 위치, 다음에 기호 자리를 누릅니다.', tipEn: 'A weld symbol with a reference line and arrow: click the joint, then where the symbol goes.',
  type: 'td.symbol', target: true, props: (app, v) => ({ SymbolType: v.kind ?? 'WeldFillet', Text: v.text ?? '', AllAround: Boolean(v.around), OtherSide: Boolean(v.other) }),
  ask: () => [
    { key: 'kind', kind: 'enum', ko: '용접 종류', en: 'Weld type', value: 'WeldFillet', options: [{ value: 'WeldFillet', ko: '필릿', en: 'Fillet' }, { value: 'WeldSquare', ko: 'I형 맞대기', en: 'Square butt' }, { value: 'WeldV', ko: 'V형 맞대기', en: 'V butt' }] },
    { key: 'text', kind: 'string', ko: '치수 (예: a5)', en: 'Size (e.g. a5)', value: 'a5' },
    { key: 'around', kind: 'bool', ko: '전체 둘레', en: 'All around', value: false },
    { key: 'other', kind: 'bool', ko: '반대쪽', en: 'Other side', value: false },
  ],
});

placeCommand('td.datum', {
  icon: 'tdDatum', ko: '데이텀 기호', en: 'Datum symbol', tipKo: '데이텀 문자가 든 사각형과 삼각형 기호: 먼저 면, 다음에 기호 자리를 누릅니다.', tipEn: 'A datum letter box with its triangle: click the feature, then where the symbol goes.',
  type: 'td.symbol', target: true, props: (app, v) => ({ SymbolType: 'Datum', Text: v.text ?? 'A' }),
  ask: () => [{ key: 'text', kind: 'string', ko: '데이텀 문자', en: 'Datum letter', value: 'A' }],
});

placeCommand('td.bom', {
  icon: 'tdBom', ko: '부품표', en: 'Bill of materials', tipKo: '페이지의 뷰에 나오는 객체를 번호·이름·수량·재료 표로 넣습니다.', tipEn: 'A table of the objects in the page\'s views: item, name, quantity and material.',
  type: 'td.bom', props: (app, v, doc, page) => { const [, H] = pageDims(page); return { X: 15, Y: H - 15 }; },
});

defineCommand('td.centerLine', {
  icon: 'tdCenterLine', ko: '중심선', en: 'Centre line', tipKo: '원 모서리의 중심 표시, 두 직선 사이의 중심선 또는 두 점을 잇는 중심선을 넣습니다.', tipEn: 'A centre mark on circular edges, a centre line between two lines, or one through two points.',
  enabled: (app) => app.hasDoc() && (Boolean(pageFocus.view) || pickedRefs(app, /^Edge\d+$/).length > 0),
  run: async (app) => {
    const refs = pickedRefs(app, /^Edge\d+$/);
    if (pageFocus.view && !refs.length) { pageFocus.view.startTool({ kind: 'center' }); return null; }
    const shown = refs.length ? viewShowing(app, refs[0].obj) : null;
    if (!shown) { report(app, 'warning', '고른 모서리를 보여 주는 뷰가 페이지에 없습니다.', 'No view on the page shows the picked edges.'); return null; }
    const count = refs.reduce((a, r) => a + r.subs.length, 0);
    return onPage(app, 'td.centerLine', (doc, page) => addToPage(doc, page, 'td.centerLine', { Mode: count >= 2 ? 'Between lines' : 'Circle', View: shown.view.name, SubView: shown.sub, References: refs }));
  },
});

/** Makes a centre line from the page editor's picks. */
export async function centerLineFromPicks(app, view, sub, picks) {
  const circles = picks.filter((p) => p.kind === 'circle'); const lines = picks.filter((p) => p.kind === 'line');
  const mode = circles.length && picks.length === 1 ? 'Circle' : lines.length === 2 ? 'Between lines' : 'Points';
  const props = { Mode: mode, View: view, SubView: sub };
  const withRefs = picks.filter((p) => p.ref);
  if (mode !== 'Points' && withRefs.length === picks.length) props.References = [...withRefs.reduce((m, p) => m.set(p.ref.obj, [...(m.get(p.ref.obj) ?? []), p.ref.sub]), new Map())].map(([obj, subs]) => ({ obj, subs }));
  else props.Points = picks.flatMap((p) => (p.kind === 'line' ? p.points : [p.uv])).map((uv) => [uv[0], uv[1], 0]);
  if (mode === 'Circle' && !props.References) { props.Mode = 'Points'; }
  return onPage(app, 'td.centerLine', (doc, page) => addToPage(doc, page, 'td.centerLine', props), { open: false });
}

defineCommand('td.hatch', {
  icon: 'tdHatch', ko: '면 해치', en: 'Face hatch', tipKo: '3D 보기에서 고른 면, 또는 페이지 편집기에서 누른 점들로 둘러싼 영역에 해치를 넣습니다(Enter 로 끝).', tipEn: 'Hatches the faces picked in the 3D view, or an area clicked out in the page editor (Enter finishes).',
  enabled: (app) => app.hasDoc() && (Boolean(pageFocus.view) || pickedRefs(app, /^Face\d+$/).length > 0),
  run: async (app) => {
    const refs = pickedRefs(app, /^Face\d+$/);
    if (pageFocus.view && !refs.length) { pageFocus.view.startTool({ kind: 'hatch' }); return null; }
    const shown = refs.length ? viewShowing(app, refs[0].obj) : null;
    if (!shown) { report(app, 'warning', '고른 면을 보여 주는 뷰가 페이지에 없습니다.', 'No view on the page shows the picked faces.'); return null; }
    return onPage(app, 'td.hatch', (doc, page) => addToPage(doc, page, 'td.hatch', { View: shown.view.name, SubView: shown.sub, References: refs }));
  },
});

/** Makes an area hatch from points clicked in a view (view plane). */
export async function hatchFromPoints(app, view, sub, uvs) {
  return onPage(app, 'td.hatch', (doc, page) => addToPage(doc, page, 'td.hatch', { View: view, SubView: sub, Points: uvs.map((p) => [p[0], p[1], 0]) }), { open: false });
}

// ───────────────────────── view tools

defineCommand('td.toggleHidden', {
  icon: 'tdHiddenLines', ko: '숨은선 켜기/끄기', en: 'Toggle hidden lines', tipKo: '선택한 뷰(없으면 페이지의 모든 뷰)의 숨은선을 켜거나 끕니다.', tipEn: 'Shows or hides the hidden lines of the selected views (or all views of the page).',
  enabled: (app) => app.hasDoc() && Boolean(activePage(app)),
  run: async (app) => {
    const doc = app.doc();
    let views = (app.selectedObjects?.() ?? []).map((n) => doc.get(n)).filter((o) => o && 'HardHidden' in o.props);
    if (!views.length) views = (activePage(app)?.props.Items ?? []).map((n) => doc.get(n)).filter((o) => o && 'HardHidden' in o.props);
    if (!views.length) return null;
    const on = !views[0].props.HardHidden;
    app.transact('td.toggleHidden', (d) => { for (const v of views) d.setProp(v.name, 'HardHidden', on); });
    await app.recompute?.();
    pageFocus.view?.render?.();
    return on;
  },
});

defineCommand('td.update', {
  icon: 'tdUpdate', ko: '페이지 다시 그리기', en: 'Redraw page', tipKo: '페이지의 뷰를 모델에서 다시 투상합니다.', tipEn: 'Projects the page\'s views from the model again.',
  enabled: (app) => app.hasDoc() && Boolean(activePage(app)),
  run: async (app) => {
    const doc = app.doc(); const page = activePage(app);
    for (const n of [page.name, ...(page.props.Items ?? [])]) if (doc.get(n)) { doc.touch(n); doc.cache.delete(n); }
    await app.recompute?.();
    pageFocus.view?.render?.();
    return page.name;
  },
});

// ───────────────────────── export and print

/** The open page's model for the writers (recomputed first). */
async function pageModel(app) {
  const page = activePage(app);
  if (!page) { report(app, 'info', '도면 페이지가 없습니다.', 'There is no drawing page.'); return null; }
  await app.recompute?.();
  return composePage(app.doc(), page.name, { lang: app.lang?.() ?? 'en' });
}

const fileStem = (app, model) => `${String(app.doc()?.label ?? 'Drawing').replace(/[\\/:*?"<>|]/g, '_')}-${model.page}`;

defineCommand('td.exportSvg', {
  icon: 'tdExportSvg', ko: '페이지를 SVG로', en: 'Export page as SVG', tipKo: '도면 페이지를 SVG 그림 파일로 저장합니다.', tipEn: 'Saves the drawing page as an SVG file.',
  enabled: (app) => app.hasDoc() && Boolean(activePage(app)),
  run: async (app) => {
    const model = await pageModel(app);
    if (!model) return null;
    let svg = pageSvg(model);
    try { svg = embedFonts(svg) ?? svg; } catch { /* fonts stay named */ }
    return app.saveFile(`${fileStem(app, model)}.svg`, svg, 'image/svg+xml', 'svg');
  },
});

defineCommand('td.exportDxf', {
  icon: 'tdExportDxf', ko: '페이지를 DXF로', en: 'Export page as DXF', tipKo: '도면 페이지를 층(보이는 선·숨은선·치수·해치 …)이 나뉜 DXF 파일로 저장합니다.', tipEn: 'Saves the drawing page as a DXF file with layers (visible, hidden, dimensions, hatch …).',
  enabled: (app) => app.hasDoc() && Boolean(activePage(app)),
  run: async (app) => {
    const model = await pageModel(app);
    if (!model) return null;
    return app.saveFile(`${fileStem(app, model)}.dxf`, pageDxf(model), 'image/vnd.dxf', 'dxf');
  },
});

let outlineCache;
/** A glyph outline function from a system font with Hangul (desktop app), or null (web build, no such font). */
async function systemOutline() {
  if (outlineCache !== undefined) return outlineCache;
  outlineCache = null;
  try {
    if (!isDesktop()) return null;
    const fo = await import('../cad/font-outline.js');
    const { bytes, index } = fo.splitFontReply(await invoke('system_font_file', { families: fo.HANGUL_FAMILIES }));
    outlineCache = fo.outlineWith(fo.loadOutlineFont(bytes, { index }));
  } catch (error) { console.warn('drawing PDF font', error); outlineCache = null; }
  return outlineCache;
}

defineCommand('td.exportPdf', {
  icon: 'tdExportPdf', ko: '페이지를 PDF로', en: 'Export page as PDF', tipKo: '도면 페이지를 용지 크기 그대로 벡터 PDF로 저장합니다(한글은 시스템 글꼴의 글자 윤곽으로; 웹에서는 고해상도 그림).', tipEn: 'Saves the drawing page as a vector PDF at paper size (Korean text as glyph outlines of a system font; a high-resolution picture in the web build).',
  enabled: (app) => app.hasDoc() && Boolean(activePage(app)),
  run: async (app) => {
    const model = await pageModel(app);
    if (!model) return null;
    let pdf;
    if (pdfTextOk(model)) pdf = pagePdf(model, { title: fileStem(app, model) });
    else {
      // Korean (non-Latin) text: glyph outlines from a system font (desktop); else the page as a picture.
      const outline = await systemOutline();
      if (outline) pdf = pagePdf(model, { title: fileStem(app, model), outline });
      else pdf = await pageRender.pagePdfRaster(model, { title: fileStem(app, model) });
    }
    return app.saveFile(`${fileStem(app, model)}.pdf`, pdf, 'application/pdf', 'pdf');
  },
});

defineCommand('td.print', {
  icon: 'tdPrint', ko: '페이지 인쇄', en: 'Print page', tipKo: '도면 페이지를 인쇄 창에서 인쇄합니다.', tipEn: 'Prints the drawing page in the print window.',
  enabled: (app) => app.hasDoc() && Boolean(activePage(app)),
  run: async (app) => {
    const model = await pageModel(app);
    if (!model) return null;
    const image = await pageRender.pageImage(model, { dpi: 200 });
    return app.popups?.open('print', { title: fileStem(app, model), image, setup: { orientation: model.width >= model.height ? 'landscape' : 'portrait' } });
  },
});

// ───────────────────────── workbench

defineWorkbench('techdraw', {
  icon: 'tdWorkbench', ko: '기술 도면', en: 'Technical drawing', order: 70,
  tipKo: '3D 모델에서 투상도·단면도·치수·주석이 있는 기술 도면 페이지를 만드는 워크벤치', tipEn: 'Technical drawing pages with projections, sections, dimensions and annotations from the 3D model',
  toolbars: [
    { id: 'td.pages', ko: '페이지', en: 'Pages', items: ['td.newPage', 'td.openPage', 'td.update'] },
    { id: 'td.views', ko: '뷰', en: 'Views', items: ['td.view', 'td.projGroup', 'td.section', 'td.detail', 'td.toggleHidden', { flyout: ['td.alignHorizontal', 'td.alignVertical', 'td.alignRemove'], icon: 'tdAlignHorizontal', ko: '뷰 정렬', en: 'Align views' }] },
    {
      id: 'td.dimensions', ko: '치수', en: 'Dimensions', items: [
        'td.autoDimension', 'td.dimLength', { flyout: ['td.dimHorizontal', 'td.dimVertical'], icon: 'tdDimHorizontal', ko: '수평·수직 치수', en: 'Horizontal and vertical' },
        { flyout: ['td.dimRadius', 'td.dimDiameter'], icon: 'tdDimRadius', ko: '반지름·지름 치수', en: 'Radius and diameter' }, 'td.dimAngle',
      ],
    },
    {
      id: 'td.annotations', ko: '주석', en: 'Annotations', items: [
        'td.text', 'td.balloon', 'td.leader', 'td.centerLine', 'td.hatch',
        { flyout: ['td.surfaceFinish', 'td.weld', 'td.datum'], icon: 'tdSurfaceFinish', ko: '기호', en: 'Symbols' }, 'td.bom',
      ],
    },
    { id: 'td.output', ko: '내보내기', en: 'Output', items: ['td.exportSvg', 'td.exportDxf', 'td.exportPdf', 'td.print'] },
  ],
  menus: [
    {
      id: 'techdraw', ko: '기술 도면', en: 'Technical drawing', items: [
        'td.newPage', 'td.openPage', 'td.update', '-',
        { sub: { ko: '뷰', en: 'Views', icon: 'tdView', items: ['td.view', 'td.projGroup', 'td.section', 'td.detail', '-', 'td.toggleHidden', '-', 'td.alignHorizontal', 'td.alignVertical', 'td.alignRemove'] } },
        { sub: { ko: '치수', en: 'Dimensions', icon: 'tdDimLength', items: ['td.autoDimension', '-', 'td.dimLength', 'td.dimHorizontal', 'td.dimVertical', 'td.dimRadius', 'td.dimDiameter', 'td.dimAngle'] } },
        { sub: { ko: '주석', en: 'Annotations', icon: 'tdText', items: ['td.text', 'td.balloon', 'td.leader', 'td.centerLine', 'td.hatch', '-', 'td.surfaceFinish', 'td.weld', 'td.datum', '-', 'td.bom'] } },
        '-',
        { sub: { ko: '내보내기', en: 'Export', icon: 'tdExportSvg', items: ['td.exportSvg', 'td.exportDxf', 'td.exportPdf'] } },
        'td.print',
      ],
    },
  ],
});

export { frameOf };
export const TECHDRAW_LOADED = true;
