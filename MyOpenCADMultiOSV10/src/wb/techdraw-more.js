// More of the technical drawing workbench: broken views, offset (stepped) sections, views of 2D drafts, of BIM
// section planes and of spreadsheets, pictures and SVG symbols, clip groups, rich text, geometric tolerance frames,
// cosmetic vertices / lines / circles / arcs, cosmetic threads, pattern hatches, highlights, area annotations,
// chain / coordinate / extent / arc-length / three-point-angle dimensions, stacking order, view frames, the
// active (3D view) direction as a view, and printing every page at once through the app's print window.
//
// The page writer (techdraw-compose.js) draws these through its ITEM_DRAWERS and PAGE_HOOKS.
import { defineType, P, typeOf } from '../core/types.js';
import { defineCommand, WORKBENCHES } from './registry.js';
import { addProps } from './parity-util.js';
import { polygonFace, prism } from '../core/geom.js';
import {
  ITEM_TYPES, VIEW_TYPES, projectParts, orientationCamera, baseProjection, ORIENTATIONS,
} from './techdraw-types.js';
import { activePage, activeView, addToPage, onPage, pageDims, pageFocus, sourcesFor, viewShowing, pickedRefs } from './techdraw.js';
import { ITEM_DRAWERS, PAGE_HOOKS, frameOf, LINE, composePage, pageSvg, pageItems } from './techdraw-compose.js';
import { hatchSegments, viewBasis } from '../cad/drawing.js';
import { textWidth } from '../cad/text-metrics.js';
import { toUV, dist2, add2, sub2, unit2, perp2, pathToPolylines, formatValue, boxOf } from './techdraw-geom.js';
import { cellsInRange, sheetValue } from './spreadsheet.js';

const T = (app, k, e) => ((app.lang?.() ?? 'ko') === 'ko' ? k : e);
const report = (app, kind, k, e) => app.notify?.(kind, T(app, k, e));
const ask = (app, ko, en, icon, fields) => app.form({ ko, en, icon, fields });
const lbl = (ko, en) => ({ ko, en });
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

const NEW_VIEW_TYPES = ['td.brokenView', 'td.complexSection', 'td.draftView', 'td.archView'];
const NEW_ITEM_TYPES = [...NEW_VIEW_TYPES, 'td.sheetView', 'td.image', 'td.svgSymbol', 'td.clip', 'td.richText', 'td.gdt', 'td.cosmetic', 'td.cosThread', 'td.geomHatch', 'td.highlight', 'td.area'];
for (const t of NEW_VIEW_TYPES) VIEW_TYPES.add(t);
for (const t of NEW_ITEM_TYPES) ITEM_TYPES.add(t);

/** Opening an item opens the page that holds it. */
function openPageOf(obj, app) {
  const page = app.doc()?.list().find((o) => o.type === 'td.page' && (o.props.Items ?? []).includes(obj.name));
  return page ? app.openPage(page.name) : app.openTask(obj.name);
}

/** The shapes of objects (groups expanded), each a copy. */
function sourceShapes(ctx, names) {
  const out = []; const seen = new Set();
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

/** Straight edges of polylines (for objects that only draw lines): a shape the projection can take. */
function linesShape(R, lines) {
  const edges = [];
  for (const l of lines ?? []) {
    const pts = l.points ?? [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]; const b = pts[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1], (b[2] ?? 0) - (a[2] ?? 0)) > 1e-9) edges.push(R.makeLine([a[0], a[1], a[2] ?? 0], [b[0], b[1], b[2] ?? 0]));
    }
  }
  return edges.length ? R.makeCompound(edges) : null;
}

const viewProp = (key) => typeOf('td.view').props.find((p) => p.key === key);
const SCALE_POS = (x = 100, y = 100) => [
  P('ScaleType', 'enum', 'Page', { group: 'Drawing view', options: ['Page', 'Custom', 'Automatic'], ko: '축척 방식', en: 'Scale type' }),
  P('Scale', 'float', 1, { group: 'Drawing view', min: 0.001, max: 1000, step: 0.1, ko: '축척', en: 'Scale' }),
  P('X', 'length', x, { group: 'Position', ko: 'X (용지)', en: 'X (page)' }),
  P('Y', 'length', y, { group: 'Position', ko: 'Y (용지)', en: 'Y (page)' }),
];
const POS = (x, y) => [P('X', 'length', x, { group: 'Position', ko: 'X (용지)', en: 'X (page)' }), P('Y', 'length', y, { group: 'Position', ko: 'Y (용지)', en: 'Y (page)' })];
const COLOR = (c = '#000000') => P('Color', 'color', c, { group: 'Style', ko: '색', en: 'Color' });
const IN_VIEW = [
  P('View', 'link', null, { group: 'Target', ko: '뷰', en: 'View' }),
  P('SubView', 'string', '', { group: 'Target', ko: '하위 뷰', en: 'Sub-view' }),
];
const posOf = (o, H) => [num(o.props.X), H - num(o.props.Y)];

// ───────────────────────── broken view

/** The parts of a polyline outside the band a < coordinate k < b. */
export function clipOutsideBand(pl, k, a, b) {
  const out = []; let cur = [];
  const flush = () => { if (cur.length >= 2) out.push(cur); cur = []; };
  for (let i = 0; i + 1 < pl.length; i++) {
    const p = pl[i]; const q = pl[i + 1];
    const pieces = [];
    const t = (x) => (Math.abs(q[k] - p[k]) < 1e-12 ? null : (x - p[k]) / (q[k] - p[k]));
    const at = (s) => [p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s];
    // Params where the segment crosses a or b, then keep pieces whose middle is outside the band.
    const cuts = [0, 1, t(a), t(b)].filter((s) => s !== null && s >= 0 && s <= 1).sort((x, y) => x - y);
    for (let j = 0; j + 1 < cuts.length; j++) {
      const s0 = cuts[j]; const s1 = cuts[j + 1];
      if (s1 - s0 < 1e-12) continue;
      const m = at((s0 + s1) / 2)[k];
      if (m <= a + 1e-9 || m >= b - 1e-9) pieces.push([at(s0), at(s1)]);
    }
    for (const [u, v] of pieces) {
      if (cur.length && dist2(cur[cur.length - 1], u) < 1e-9) cur.push(v); else { flush(); cur = [u, v]; }
    }
    if (!pieces.length || dist2(pieces[pieces.length - 1][1], q) > 1e-9) flush();
  }
  flush();
  return out;
}

/** A projection with the band between a and b (along u: k = 0, along v: k = 1) taken out and the far side moved up to a gap. */
export function breakProjection(proj, k, a, b, gap) {
  const shift = b - a - gap;
  const mv = (p) => (p[k] >= b - 1e-9 ? (k === 0 ? [p[0] - shift, p[1]] : [p[0], p[1] - shift]) : p);
  const cut = (list) => list.flatMap((pl) => clipOutsideBand(pl, k, a, b)).map((pl) => pl.map(mv));
  const visible = cut(proj.visible); const hidden = cut(proj.hidden ?? []);
  const all = [...visible, ...hidden].flat();
  const box = all.length ? { x0: Math.min(...all.map((p) => p[0])), y0: Math.min(...all.map((p) => p[1])), x1: Math.max(...all.map((p) => p[0])), y1: Math.max(...all.map((p) => p[1])) } : proj.box;
  const outside = (p) => p[k] <= a + 1e-9 || p[k] >= b - 1e-9;
  return {
    ...proj, visible, hidden, box, center: [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2],
    verts: (proj.verts ?? []).filter((v) => outside(v.uv)).map((v) => ({ ...v, uv: mv(v.uv) })),
    lines: (proj.lines ?? []).filter((l) => outside(l.a) && outside(l.b) && (l.a[k] <= a) === (l.b[k] <= a)).map((l) => ({ ...l, a: mv(l.a), b: mv(l.b) })),
    circles: (proj.circles ?? []).filter((c) => c.c[k] + c.r <= a + 1e-9 || c.c[k] - c.r >= b - 1e-9).map((c) => ({ ...c, c: mv(c.c), ...(c.mid ? { mid: mv(c.mid) } : {}) })),
    breaks: [{ k, at: a, gap }],
  };
}

defineType('td.brokenView', {
  wb: 'techdraw', icon: 'tdBrokenView', ko: '끊은 뷰', en: 'Broken view', base: 'BrokenView', kind: 'data', placement: false,
  tipKo: '긴 부품의 가운데 구간을 잘라 내고 양쪽을 붙여 짧게 그린 뷰(끊김 표시 포함). 치수는 실제 길이를 잽니다.', tipEn: 'A view of a long part with a middle stretch taken out and the ends drawn close (with break marks); dimensions still measure the true length.',
  props: [
    P('Source', 'linkList', [], { group: 'Drawing view', ko: '원본 객체', en: 'Source objects' }),
    viewProp('Orientation'), viewProp('Direction'), viewProp('XDirection'),
    P('BreakDirection', 'enum', 'Horizontal', { group: 'Break', options: ['Horizontal', 'Vertical'], optionLabels: { Horizontal: lbl('가로로 줄이기', 'Shorten across'), Vertical: lbl('세로로 줄이기', 'Shorten up and down') }, ko: '끊는 방향', en: 'Break direction' }),
    P('BreakStart', 'float', -10, { group: 'Break', ko: '끊기 시작 (뷰 중심에서, 모델 mm)', en: 'Break start (from the view centre, model mm)' }),
    P('BreakEnd', 'float', 10, { group: 'Break', ko: '끊기 끝 (뷰 중심에서, 모델 mm)', en: 'Break end (from the view centre, model mm)' }),
    P('Gap', 'length', 4, { group: 'Break', min: 0, ko: '남길 틈 (모델 mm)', en: 'Gap left (model mm)' }),
    ...SCALE_POS(),
    P('Rotation', 'angle', 0, { group: 'Position', ko: '회전', en: 'Rotation' }),
    P('HardHidden', 'bool', false, { group: 'Lines', ko: '숨은선 보이기', en: 'Show hidden lines' }),
    P('CenterMarks', 'bool', true, { group: 'Lines', ko: '원 중심 표시', en: 'Centre marks' }),
    P('Caption', 'string', '', { group: 'Drawing view', ko: '캡션', en: 'Caption' }),
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    const parts = sourceShapes(ctx, obj.props.Source);
    const cam = orientationCamera(obj.props.Orientation, { dir: obj.props.Direction, x: obj.props.XDirection });
    const proj = projectParts(ctx.R, parts, cam);
    const k = obj.props.BreakDirection === 'Vertical' ? 1 : 0;
    const s = num(obj.props.BreakStart); const e = num(obj.props.BreakEnd);
    const a = proj.center[k] + Math.min(s, e); const b = proj.center[k] + Math.max(s, e);
    const gap = Math.max(0, Math.min(num(obj.props.Gap, 4), b - a));
    if (b - a < 1e-6) return { td: { kind: 'view', views: { Main: proj } } };
    return { td: { kind: 'view', views: { Main: breakProjection(proj, k, a, b, gap) } }, value: b - a - gap };
  },
});

/** Zig-zag break marks across a broken view at both sides of its gap. */
PAGE_HOOKS.push((prims, { frames }) => {
  for (const f of frames.values()) {
    if (f.obj.type !== 'td.brokenView') continue;
    for (const br of f.proj.breaks ?? []) {
      const box = f.proj.box; const o = 1 - br.k; // the other axis
      const lo = (o === 0 ? box.x0 : box.y0) - 2 / f.scale; const hi = (o === 0 ? box.x1 : box.y1) + 2 / f.scale;
      for (const at of [br.at, br.at + br.gap]) {
        const pts = [];
        const n = 6;
        for (let i = 0; i <= n; i++) {
          const t = lo + ((hi - lo) * i) / n; const w = i % 2 ? 1.2 / f.scale : -1.2 / f.scale;
          pts.push(br.k === 0 ? [at + (i === 0 || i === n ? 0 : w), t] : [t, at + (i === 0 || i === n ? 0 : w)]);
        }
        prims.push({ t: 'line', pts: pts.map(f.T.toPage), w: LINE.thin, color: '#000000', dash: null, layer: 'VISIBLE', owner: f.name });
      }
    }
  }
});

// ───────────────────────── offset (stepped) section

const ACROSS_2D = { Right: [1, 0], Left: [-1, 0], Up: [0, 1], Down: [0, -1] };
const lin3 = (basis, u, v, w = 0) => [0, 1, 2].map((i) => basis.x[i] * u + basis.y[i] * v + basis.dir[i] * w);
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The region a stepped cutting line keeps (view plane): the side its arrows point to, as a closed polygon. The line's
 * ends run on far past the part.
 */
export function steppedRegion(profile, across, big) {
  const pts = profile.map((p) => [p[0], p[1]]);
  const d0 = unit2(sub2(pts[0], pts[1])); const d1 = unit2(sub2(pts[pts.length - 1], pts[pts.length - 2]));
  const e0 = add2(pts[0], d0, big); const e1 = add2(pts[pts.length - 1], d1, big);
  return [e0, ...pts, e1, add2(e1, across, big), add2(e0, across, big)];
}

defineType('td.complexSection', {
  wb: 'techdraw', icon: 'tdComplexSection', ko: '계단 단면도', en: 'Offset section view', base: 'OffsetSection', kind: 'data', placement: false,
  tipKo: '꺾인 절단선(계단식)으로 잘라 여러 단면을 한 뷰에 보여 줍니다. 잘린 면은 해치됩니다.', tipEn: 'Cuts along a stepped (offset) cutting line so several features show in one section; cut faces are hatched.',
  props: [
    P('BaseView', 'link', null, { group: 'Section', ko: '기준 뷰', en: 'Base view', linkTypes: ['td.view', 'td.projGroup'] }),
    P('BaseSub', 'string', '', { group: 'Section', ko: '기준 하위 뷰', en: 'Base sub-view' }),
    P('Profile', 'vectorList', [], { group: 'Section', ko: '절단선 점 (기준 뷰 평면)', en: 'Cutting line points (base view plane)' }),
    P('Direction', 'enum', 'Right', { group: 'Section', options: ['Right', 'Left', 'Up', 'Down'], ko: '보는 방향', en: 'Looking' }),
    P('SectionLabel', 'string', 'A', { group: 'Section', ko: '단면 기호', en: 'Section label' }),
    P('HatchSpacing', 'length', 2.5, { group: 'Hatch', min: 0.2, ko: '해치 간격', en: 'Hatch spacing' }),
    P('HatchAngle', 'angle', 45, { group: 'Hatch', ko: '해치 각도', en: 'Hatch angle' }),
    P('ShowCutLine', 'bool', true, { group: 'Section', ko: '절단선 보이기', en: 'Show cutting line' }),
    ...SCALE_POS(250, 100),
    P('HardHidden', 'bool', false, { group: 'Lines', ko: '숨은선 보이기', en: 'Show hidden lines' }),
  ],
  onOpen: openPageOf,
  extraDeps: (obj, doc) => doc.get(obj.props.BaseView)?.props.Source ?? [],
  build: (obj, ctx) => {
    const base = ctx.doc.get(obj.props.BaseView);
    if (!base) throw new Error('no base view');
    const bp = baseProjection(ctx.result(base.name), obj.props.BaseSub);
    if (!bp) throw new Error('the base view has no projection');
    const profile = (obj.props.Profile ?? []).map((p) => [num(p[0]), num(p[1])]);
    if (profile.length < 2) throw new Error('a cutting line needs two points');
    const parts = sourceShapes(ctx, base.props.Source);
    if (!parts.length) throw new Error('no shapes to cut');
    const b = bp.basis; const box = bp.box;
    const big = 10 * Math.max(1, Math.hypot(box.x1 - box.x0, box.y1 - box.y0)) + 1000;
    const across2 = ACROSS_2D[obj.props.Direction] ?? ACROSS_2D.Right;
    const region = steppedRegion(profile, across2, big);
    // A prism through the whole part along the line of sight: what it holds is kept.
    const face = polygonFace(ctx.R, region.map(([u, v]) => lin3(b, u, v, -big)));
    const tool = prism(ctx.R, face, b.dir.map((x) => x * 2 * big));
    const kept = [];
    for (const p of parts) { try { const k = p.shape.intersect(tool.clone()); kept.push({ name: p.name, shape: k }); } catch { /* nothing of it kept */ } }
    if (!kept.length) throw new Error('the cutting line misses the part');
    const look = lin3(b, across2[0], across2[1]); // the arrows' direction in 3D
    const viewer = look.map((x) => -x);
    const up = obj.props.Direction === 'Up' || obj.props.Direction === 'Down' ? b.dir : b.y;
    const view = projectParts(ctx.R, kept, { dir: viewer, x: cross3(up, viewer) });
    // The cut faces: planar faces of what is kept that lie on a leg of the cutting line.
    const legs = [];
    for (let i = 0; i + 1 < profile.length; i++) {
      const d = unit2(sub2(profile[i + 1], profile[i])); const n2 = perp2(d);
      legs.push({ n: lin3(b, n2[0], n2[1]), q: lin3(b, profile[i][0], profile[i][1]) });
    }
    const cut = [];
    for (const k of kept) {
      let faces = [];
      try { faces = k.shape.faces; } catch { faces = []; }
      for (const f of faces) {
        try {
          if (f.geomType !== 'PLANE') continue;
          const c = f.center; const cp = [c.x, c.y, c.z]; const nv = f.normalAt(c); const n = [nv.x, nv.y, nv.z];
          if (!legs.some((L) => Math.abs(dot3(n, L.n)) > 0.999 && Math.abs(dot3(sub3(cp, L.q), L.n)) < 1e-3)) continue;
          const m = f.mesh({ tolerance: 0.05, angularTolerance: 0.2 });
          const uv = (i) => toUV([m.vertices[i * 3], m.vertices[i * 3 + 1], m.vertices[i * 3 + 2]], view.basis);
          for (let i = 0; i + 2 < m.triangles.length; i += 3) cut.push([...uv(m.triangles[i]), ...uv(m.triangles[i + 1]), ...uv(m.triangles[i + 2])]);
        } catch { /* skip that face */ }
      }
    }
    view.cut = cut;
    return { td: { kind: 'section', views: { Main: view }, base: base.name, profile }, value: cut.length };
  },
});
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** The stepped cutting line on the base view: a chain line, thick legs at the ends and bends, arrows and letters. */
PAGE_HOOKS.push((prims, { doc, items, frames }) => {
  for (const o of items) {
    if (o.type !== 'td.complexSection' || !o.props.ShowCutLine) continue;
    const r = doc.results.get(o.name)?.td;
    const bf = r ? frameOf(frames, r.base, o.props.BaseSub) : null;
    if (!bf || !r.profile) continue;
    const pts = r.profile.map(bf.T.toPage);
    const color = '#000000'; const owner = o.name;
    prims.push({ t: 'line', pts, w: LINE.thin, color, dash: 'center', layer: 'CENTER', owner });
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      for (const j of [i - 1, i + 1]) if (j >= 0 && j < pts.length) prims.push({ t: 'line', pts: [p, add2(p, unit2(sub2(pts[j], p)), 4)], w: LINE.cut, color, dash: null, layer: 'ANNOTATION', owner });
    }
    const a2 = ACROSS_2D[o.props.Direction] ?? [1, 0];
    const look = unit2(sub2(bf.T.toPage(add2(r.profile[0], a2, 1)), bf.T.toPage(r.profile[0])));
    for (const end of [pts[0], pts[pts.length - 1]]) {
      const to = add2(end, look, 8);
      prims.push({ t: 'line', pts: [end, to], w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
      const n = perp2(look); const back = add2(to, look, -3);
      prims.push({ t: 'fill', pts: [to, add2(back, n, 0.45), add2(back, n, -0.45)], color, layer: 'ANNOTATION', owner });
      prims.push({ t: 'text', p: add2(to, look, 3), text: String(o.props.SectionLabel ?? ''), size: 4.5, anchor: 'middle', rot: 0, color, layer: 'ANNOTATION', owner, bold: true });
    }
  }
});

// ───────────────────────── draft views and BIM section views

/**
 * The projection of flat line work (sketches, 2D shapes, cut lines): every edge drawn as seen, none hidden. Used when
 * the hidden-line projection has nothing to work on (a shape seen edge-on or without faces).
 */
export function flatProjection(R, parts, camera) {
  const basis = viewBasis({ type: 'custom', dir: camera.dir, x: camera.x ?? undefined });
  const visible = [];
  for (const { shape } of parts) {
    let edges = [];
    try { edges = shape.edges; } catch { edges = []; }
    for (const e of edges) {
      try {
        const n = e.geomType === 'LINE' ? 1 : 32;
        const pl = [];
        for (let i = 0; i <= n; i++) pl.push(toUV(e.pointAt(i / n).toTuple(), basis));
        visible.push(pl);
      } catch { /* skip that edge */ }
    }
  }
  if (!visible.length) throw new Error('nothing to draw');
  const box = boxOf(visible) ?? { x0: -1, y0: -1, x1: 1, y1: 1 };
  return { visible, hidden: [], box, center: [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2], basis: { dir: basis.dir, x: basis.x, y: basis.y }, verts: [], lines: [], circles: [] };
}
const projectOrFlat = (R, parts, camera) => { try { return projectParts(R, parts, camera); } catch { return flatProjection(R, parts, camera); } };

defineType('td.draftView', {
  wb: 'techdraw', icon: 'tdDraftView', ko: '2D 도형 뷰', en: 'Draft view', base: 'DraftView', kind: 'data', placement: false,
  tipKo: '스케치·2D 도형(선만 그리는 객체 포함)을 도면에 그대로 옮긴 뷰', tipEn: 'A view of sketches and 2D drafting objects (also ones that only draw lines) on the page',
  props: [
    P('Source', 'linkList', [], { group: 'Drawing view', ko: '원본 객체', en: 'Source objects' }),
    P('Orientation', 'enum', 'Top', { group: 'Drawing view', options: ORIENTATIONS.filter((x) => x !== 'Custom'), ko: '방향', en: 'Orientation' }),
    ...SCALE_POS(),
    P('Rotation', 'angle', 0, { group: 'Position', ko: '회전', en: 'Rotation' }),
    P('Caption', 'string', '', { group: 'Drawing view', ko: '캡션', en: 'Caption' }),
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    const parts = [];
    for (const n of obj.props.Source ?? []) {
      const r = ctx.doc.results.get(n);
      if (!r || r.error) continue;
      if (r.shape) parts.push({ name: n, shape: r.shape.clone() });
      else { const s = linesShape(ctx.R, r.lines); if (s) parts.push({ name: n, shape: s }); }
    }
    if (!parts.length) throw new Error('nothing to draw');
    return { td: { kind: 'view', views: { Main: projectOrFlat(ctx.R, parts, orientationCamera(obj.props.Orientation)) } } };
  },
});

defineType('td.archView', {
  wb: 'techdraw', icon: 'tdArchView', ko: 'BIM 단면 뷰', en: 'BIM section view', base: 'BimView', kind: 'data', placement: false,
  tipKo: 'BIM 단면 평면이 자른 선(평면도·단면도·입면도)을 도면에 그린 뷰', tipEn: 'A view of the cut lines of a BIM section plane (a plan, section or elevation) on the page',
  props: [
    P('SectionPlane', 'link', null, { group: 'Drawing view', ko: '단면 평면', en: 'Section plane', linkTypes: ['arch.sectionPlane'] }),
    ...SCALE_POS(),
    P('Rotation', 'angle', 0, { group: 'Position', ko: '회전', en: 'Rotation' }),
    P('Caption', 'string', '', { group: 'Drawing view', ko: '캡션', en: 'Caption' }),
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    if (!obj.props.SectionPlane) throw new Error('no section plane');
    const r = ctx.result(obj.props.SectionPlane);
    const plane = r?.plane;
    if (!plane) throw new Error('not a section plane');
    const cutLines = (r.lines ?? []).filter((l) => l.color !== '#9b59b6'); // the plane's own frame is left out
    const shape = r.shape ? r.shape.clone() : linesShape(ctx.R, cutLines);
    if (!shape) throw new Error('the plane cuts nothing');
    const n = plane.normal;
    const up = Math.abs(n[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1];
    return { td: { kind: 'view', views: { Main: projectOrFlat(ctx.R, [{ name: obj.props.SectionPlane, shape }], { dir: n, x: cross3(up, n) }) } } };
  },
});

// ───────────────────────── spreadsheet view

defineType('td.sheetView', {
  wb: 'techdraw', icon: 'tdSheetView', ko: '표 뷰', en: 'Spreadsheet view', base: 'SheetView', kind: 'data', placement: false,
  tipKo: '스프레드시트의 셀 범위를 표로 그린 것(값이 바뀌면 따라 바뀝니다)', tipEn: 'A cell range of a spreadsheet drawn as a table (it follows the values)',
  props: [
    P('Sheet', 'link', null, { group: 'Table', ko: '스프레드시트', en: 'Spreadsheet', linkTypes: ['spreadsheet.sheet'] }),
    P('Range', 'string', 'A1:C5', { group: 'Table', ko: '셀 범위', en: 'Cell range' }),
    P('CellWidth', 'length', 25, { group: 'Table', min: 3, ko: '칸 너비', en: 'Cell width' }),
    P('RowHeight', 'length', 7, { group: 'Table', min: 3, ko: '행 높이', en: 'Row height' }),
    P('FontSize', 'length', 3, { group: 'Table', min: 0.5, ko: '글자 크기', en: 'Font size' }),
    ...POS(20, 120), COLOR(),
  ],
  onOpen: openPageOf,
  extraDeps: (obj) => [obj.props.Sheet].filter(Boolean),
  build: (obj, ctx) => {
    if (!obj.props.Sheet || !ctx.doc.get(obj.props.Sheet)) throw new Error('no spreadsheet');
    const [a, b] = String(obj.props.Range || 'A1:A1').split(':');
    const cells = cellsInRange(a, b ?? a);
    if (!cells.length) throw new Error('a bad range');
    const rowsOf = new Map();
    for (const c of cells) { const m = /^([A-Z]+)(\d+)$/.exec(c); if (!m) continue; if (!rowsOf.has(m[2])) rowsOf.set(m[2], []); rowsOf.get(m[2]).push(c); }
    const rows = [...rowsOf.values()].map((list) => list.map((c) => { const v = sheetValue(ctx.doc, obj.props.Sheet, c); return v === undefined || v === null ? '' : typeof v === 'number' ? formatValue(v, 4) : String(v?.value ?? v); }));
    return { td: { kind: 'table', rows }, value: rows.length };
  },
});

ITEM_DRAWERS.set('td.sheetView', (prims, o, r, { H }) => {
  const color = o.props.Color ?? '#000000'; const owner = o.name;
  const cw = num(o.props.CellWidth, 25); const rh = num(o.props.RowHeight, 7); const size = num(o.props.FontSize, 3);
  const [x, y] = posOf(o, H);
  const rows = r.rows ?? []; const cols = Math.max(1, ...rows.map((row) => row.length));
  const line = (pts) => prims.push({ t: 'line', pts, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
  for (let i = 0; i <= rows.length; i++) line([[x, y + i * rh], [x + cols * cw, y + i * rh]]);
  for (let j = 0; j <= cols; j++) line([[x + j * cw, y], [x + j * cw, y + rows.length * rh]]);
  rows.forEach((row, i) => row.forEach((v, j) => prims.push({ t: 'text', p: [x + j * cw + 1.2, y + (i + 0.5) * rh + size * 0.36], text: v, size, anchor: 'start', rot: 0, color, layer: 'ANNOTATION', owner })));
});

// ───────────────────────── pictures and SVG symbols

defineType('td.image', {
  wb: 'techdraw', icon: 'tdImage', ko: '그림', en: 'Image', base: 'Image', kind: 'data', placement: false,
  tipKo: '페이지에 넣은 그림(PNG·JPEG·SVG)', tipEn: 'A picture (PNG, JPEG, SVG) on the page',
  props: [
    P('ImageData', 'data', '', { group: 'Image', ko: '그림 자료', en: 'Picture data', hidden: true }),
    P('File', 'string', '', { group: 'Image', ko: '파일', en: 'File', readOnly: true }),
    P('Width', 'length', 60, { group: 'Image', min: 1, ko: '너비 (용지)', en: 'Width (page)' }),
    P('Height', 'length', 40, { group: 'Image', min: 1, ko: '높이 (용지)', en: 'Height (page)' }),
    ...POS(40, 80),
  ],
  onOpen: openPageOf,
  build: (obj) => { if (!obj.props.ImageData) throw new Error('no picture'); return { td: { kind: 'image' } }; },
});

ITEM_DRAWERS.set('td.image', (prims, o, r, { H }) => {
  const [x, y] = posOf(o, H); const w = num(o.props.Width, 60); const h = num(o.props.Height, 40);
  const pts = [[x, y - h], [x + w, y - h], [x + w, y], [x, y]];
  prims.push({ t: 'image', pts, href: o.props.ImageData, layer: 'ANNOTATION', owner: o.name });
  prims.push({ t: 'line', pts, closed: true, w: 0.1, color: '#9aa0a6', dash: 'hidden', layer: 'ANNOTATION', owner: o.name, screen: true });
});

/** The polylines of an SVG drawing (its own units, y down): paths, lines, polylines, polygons, rectangles, circles, ellipses. */
export function svgPolylines(svg) {
  const text = String(svg ?? '');
  const out = [];
  const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(tag); return m ? m[1] : null; };
  const nums = (s) => (String(s ?? '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
  const ring = (cx, cy, rx, ry) => Array.from({ length: 37 }, (_, i) => { const a = (i / 36) * 2 * Math.PI; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
  for (const m of text.matchAll(/<(path|line|polyline|polygon|rect|circle|ellipse)\b[^>]*>/gi)) {
    const tag = m[0]; const kind = m[1].toLowerCase();
    if (kind === 'path') out.push(...pathToPolylines(attr(tag, 'd')));
    else if (kind === 'line') out.push([[num(attr(tag, 'x1')), num(attr(tag, 'y1'))], [num(attr(tag, 'x2')), num(attr(tag, 'y2'))]]);
    else if (kind === 'polyline' || kind === 'polygon') {
      const v = nums(attr(tag, 'points')); const pts = [];
      for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]);
      if (kind === 'polygon' && pts.length) pts.push(pts[0]);
      if (pts.length >= 2) out.push(pts);
    } else if (kind === 'rect') {
      const x = num(attr(tag, 'x')); const y = num(attr(tag, 'y')); const w = num(attr(tag, 'width')); const h = num(attr(tag, 'height'));
      out.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]);
    } else if (kind === 'circle') out.push(ring(num(attr(tag, 'cx')), num(attr(tag, 'cy')), num(attr(tag, 'r')), num(attr(tag, 'r'))));
    else out.push(ring(num(attr(tag, 'cx')), num(attr(tag, 'cy')), num(attr(tag, 'rx')), num(attr(tag, 'ry'))));
  }
  return out;
}

export const SAMPLE_SYMBOL = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/><path d="M4 10h12M10 4v12"/><rect x="6" y="6" width="8" height="8"/></svg>';

defineType('td.svgSymbol', {
  wb: 'techdraw', icon: 'tdSvgSymbol', ko: 'SVG 기호', en: 'SVG symbol', base: 'Symbol', kind: 'data', placement: false,
  tipKo: 'SVG 파일의 선 그림을 도면 선으로 넣은 기호(DXF·PDF로도 나갑니다)', tipEn: 'The line drawing of an SVG file as drawing lines (it also goes out to DXF and PDF)',
  props: [
    P('Svg', 'text', SAMPLE_SYMBOL, { group: 'Symbol', ko: 'SVG', en: 'SVG' }),
    P('SymbolScale', 'float', 1, { group: 'Symbol', min: 0.01, max: 100, ko: '배율', en: 'Scale' }),
    ...POS(60, 60), COLOR(),
  ],
  onOpen: openPageOf,
  build: (obj) => {
    const polylines = svgPolylines(obj.props.Svg);
    if (!polylines.length) throw new Error('the SVG has no lines');
    return { td: { kind: 'svgSymbol', polylines }, value: polylines.length };
  },
});

ITEM_DRAWERS.set('td.svgSymbol', (prims, o, r, { H }) => {
  const [x, y] = posOf(o, H); const k = num(o.props.SymbolScale, 1);
  for (const pl of r.polylines ?? []) prims.push({ t: 'line', pts: pl.map((p) => [x + p[0] * k, y + p[1] * k]), w: LINE.thin, color: o.props.Color ?? '#000000', dash: null, layer: 'ANNOTATION', owner: o.name });
});

// ───────────────────────── clip group

defineType('td.clip', {
  wb: 'techdraw', icon: 'tdClip', ko: '잘라 보기 틀', en: 'Clip group', base: 'Clip', kind: 'data', placement: false,
  tipKo: '사각형 틀 안쪽만 보이도록 뷰를 잘라 보여 줍니다.', tipEn: 'Shows views only inside a rectangle.',
  props: [
    P('Views', 'linkList', [], { group: 'Clip', ko: '자를 뷰', en: 'Clipped views' }),
    P('Width', 'length', 120, { group: 'Clip', min: 1, ko: '너비', en: 'Width' }),
    P('Height', 'length', 80, { group: 'Clip', min: 1, ko: '높이', en: 'Height' }),
    P('ShowFrame', 'bool', true, { group: 'Clip', ko: '틀 보이기', en: 'Show frame' }),
    ...POS(80, 60),
  ],
  onOpen: openPageOf,
  build: () => ({ td: { kind: 'clip' } }),
});

/** The part of segment a–b inside the rectangle (Liang–Barsky), or null. */
export function clipToRect(a, b, r) {
  let t0 = 0; let t1 = 1; const dx = b[0] - a[0]; const dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - r.x0], [dx, r.x1 - a[0]], [-dy, a[1] - r.y0], [dy, r.y1 - a[1]]]) {
    if (Math.abs(p) < 1e-15) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return [[a[0] + dx * t0, a[1] + dy * t0], [a[0] + dx * t1, a[1] + dy * t1]];
}

PAGE_HOOKS.push((prims, { items, H }) => {
  for (const c of items.filter((o) => o.type === 'td.clip')) {
    const [x, y] = posOf(c, H); const rect = { x0: x, y0: y - num(c.props.Height, 80), x1: x + num(c.props.Width, 120), y1: y };
    const inside = (p) => p[0] >= rect.x0 - 1e-9 && p[0] <= rect.x1 + 1e-9 && p[1] >= rect.y0 - 1e-9 && p[1] <= rect.y1 + 1e-9;
    const owners = new Set(c.props.Views ?? []);
    for (let i = prims.length - 1; i >= 0; i--) {
      const pr = prims[i];
      if (!owners.has(pr.owner)) continue;
      if (pr.t === 'line') {
        const pts = pr.closed ? [...pr.pts, pr.pts[0]] : pr.pts;
        const parts = [];
        for (let j = 0; j + 1 < pts.length; j++) { const s = clipToRect(pts[j], pts[j + 1], rect); if (s) parts.push({ ...pr, closed: false, pts: s }); }
        prims.splice(i, 1, ...parts);
      } else if (pr.t === 'circle') { if (!inside(pr.c)) prims.splice(i, 1); } else if (pr.t === 'text') { if (!inside(pr.p)) prims.splice(i, 1); } else if (pr.pts && !pr.pts.every(inside)) prims.splice(i, 1);
    }
    if (c.props.ShowFrame) prims.push({ t: 'line', pts: [[rect.x0, rect.y0], [rect.x1, rect.y0], [rect.x1, rect.y1], [rect.x0, rect.y1]], closed: true, w: LINE.thin, color: '#000000', dash: null, layer: 'ANNOTATION', owner: c.name });
  }
});

// ───────────────────────── rich text

/** Lines of rich text as runs: '# ' / '## ' headings, '- ' bullets, **bold** and *italic* spans. */
export function richRuns(text) {
  return String(text ?? '').split(/\r?\n/).map((raw) => {
    let line = raw; let scale = 1; let bold = false;
    if (/^##\s/.test(line)) { line = line.replace(/^##\s+/, ''); scale = 1.2; bold = true; } else if (/^#\s/.test(line)) { line = line.replace(/^#\s+/, ''); scale = 1.45; bold = true; }
    if (/^[-*]\s/.test(line)) line = `• ${line.replace(/^[-*]\s+/, '')}`;
    const runs = [];
    for (const part of line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/)) {
      if (!part) continue;
      if (/^\*\*[^*]+\*\*$/.test(part)) runs.push({ text: part.slice(2, -2), bold: true });
      else if (/^\*[^*]+\*$/.test(part)) runs.push({ text: part.slice(1, -1), bold, italic: true });
      else runs.push({ text: part, bold });
    }
    return { scale, runs };
  });
}

defineType('td.richText', {
  wb: 'techdraw', icon: 'tdRichText', ko: '서식 있는 글', en: 'Rich text', base: 'RichText', kind: 'data', placement: false,
  tipKo: '제목(#), 글머리표(-), 굵게(**글**)·기울임(*글*)이 있는 주석 글', tipEn: 'A note with headings (#), bullets (-), **bold** and *italic* words',
  props: [
    P('Text', 'text', '# Notes\n- **Break** all sharp edges\n- Tolerances *ISO 2768-m*', { group: 'Annotation', ko: '글 (서식 표시 포함)', en: 'Text (with markup)' }),
    P('FontSize', 'length', 3.5, { group: 'Annotation', min: 0.5, ko: '글자 크기', en: 'Font size' }),
    P('Frame', 'bool', true, { group: 'Annotation', ko: '테두리', en: 'Frame' }),
    ...POS(30, 60), COLOR(),
  ],
  onOpen: openPageOf,
  build: (obj) => ({ td: { kind: 'richText', lines: richRuns(obj.props.Text) }, value: obj.props.Text }),
});

ITEM_DRAWERS.set('td.richText', (prims, o, r, { H }) => {
  const color = o.props.Color ?? '#000000'; const owner = o.name; const size = num(o.props.FontSize, 3.5);
  const [x, y0] = posOf(o, H);
  let y = y0; let widest = 0;
  for (const line of r.lines ?? []) {
    const s = size * line.scale; y += s * 1.35;
    let cx = x;
    for (const run of line.runs) {
      prims.push({ t: 'text', p: [cx, y], text: run.text, size: s, anchor: 'start', rot: 0, color, layer: 'ANNOTATION', owner, bold: Boolean(run.bold), ...(run.italic ? { italic: true } : {}) });
      cx += textWidth(run.text, s, { bold: Boolean(run.bold) });
    }
    widest = Math.max(widest, cx - x);
  }
  if (o.props.Frame) prims.push({ t: 'line', pts: [[x - 1.5, y0], [x + widest + 1.5, y0], [x + widest + 1.5, y + size * 0.6], [x - 1.5, y + size * 0.6]], closed: true, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
});

// ───────────────────────── geometric tolerance frames

export const GDT_KINDS = ['Straightness', 'Flatness', 'Circularity', 'Cylindricity', 'LineProfile', 'SurfaceProfile', 'Parallelism', 'Perpendicularity', 'Angularity', 'Position', 'Concentricity', 'Symmetry', 'CircularRunout', 'TotalRunout'];
const GDT_LABELS = {
  Straightness: lbl('진직도', 'Straightness'), Flatness: lbl('평면도', 'Flatness'), Circularity: lbl('진원도', 'Circularity'), Cylindricity: lbl('원통도', 'Cylindricity'),
  LineProfile: lbl('선의 윤곽도', 'Profile of a line'), SurfaceProfile: lbl('면의 윤곽도', 'Profile of a surface'), Parallelism: lbl('평행도', 'Parallelism'),
  Perpendicularity: lbl('직각도', 'Perpendicularity'), Angularity: lbl('경사도', 'Angularity'), Position: lbl('위치도', 'Position'), Concentricity: lbl('동심도', 'Concentricity'),
  Symmetry: lbl('대칭도', 'Symmetry'), CircularRunout: lbl('원주 흔들림', 'Circular runout'), TotalRunout: lbl('온 흔들림', 'Total runout'),
};
/** Datums the kind needs (form tolerances take none). */
export const gdtNeedsDatum = (kind) => !['Straightness', 'Flatness', 'Circularity', 'Cylindricity'].includes(kind);

/** The symbol of a characteristic as polylines in a unit box (0…1, y up). */
function gdtGlyph(kind) {
  const ring = (cx, cy, r, a0 = 0, a1 = 2 * Math.PI) => Array.from({ length: 25 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / 24; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  switch (kind) {
    case 'Straightness': return [[[0.15, 0.5], [0.85, 0.5]]];
    case 'Flatness': return [[[0.1, 0.3], [0.65, 0.3], [0.9, 0.7], [0.35, 0.7], [0.1, 0.3]]];
    case 'Circularity': return [ring(0.5, 0.5, 0.32)];
    case 'Cylindricity': return [ring(0.5, 0.5, 0.25), [[0.1, 0.15], [0.4, 0.85]], [[0.6, 0.15], [0.9, 0.85]]];
    case 'LineProfile': return [ring(0.5, 0.3, 0.35, 0, Math.PI)];
    case 'SurfaceProfile': return [[...ring(0.5, 0.3, 0.35, 0, Math.PI), [0.85, 0.3]]];
    case 'Parallelism': return [[[0.2, 0.15], [0.5, 0.85]], [[0.5, 0.15], [0.8, 0.85]]];
    case 'Perpendicularity': return [[[0.15, 0.2], [0.85, 0.2]], [[0.5, 0.2], [0.5, 0.85]]];
    case 'Angularity': return [[[0.85, 0.2], [0.15, 0.2], [0.75, 0.8]]];
    case 'Position': return [ring(0.5, 0.5, 0.25), [[0.1, 0.5], [0.9, 0.5]], [[0.5, 0.1], [0.5, 0.9]]];
    case 'Concentricity': return [ring(0.5, 0.5, 0.15), ring(0.5, 0.5, 0.33)];
    case 'Symmetry': return [[[0.25, 0.3], [0.75, 0.3]], [[0.1, 0.5], [0.9, 0.5]], [[0.25, 0.7], [0.75, 0.7]]];
    case 'CircularRunout': return [[[0.25, 0.15], [0.65, 0.85]], [[0.65, 0.85], [0.45, 0.75]], [[0.65, 0.85], [0.66, 0.62]]];
    case 'TotalRunout': return [[[0.2, 0.15], [0.5, 0.85]], [[0.5, 0.85], [0.33, 0.75]], [[0.45, 0.15], [0.75, 0.85]], [[0.75, 0.85], [0.58, 0.75]], [[0.15, 0.15], [0.85, 0.15]]];
    default: return [];
  }
}

defineType('td.gdt', {
  wb: 'techdraw', icon: 'tdGdt', ko: '기하 공차', en: 'Geometric tolerance', base: 'Tolerance', kind: 'data', placement: false,
  tipKo: '형상·자세·위치·흔들림 공차의 기입 틀(기호, 공차 값, 데이텀)', tipEn: 'A feature control frame: the characteristic, the tolerance and the datums',
  props: [
    P('Characteristic', 'enum', 'Position', { group: 'Tolerance', options: GDT_KINDS, optionLabels: GDT_LABELS, ko: '공차 종류', en: 'Characteristic' }),
    P('Tolerance', 'string', '0.05', { group: 'Tolerance', ko: '공차 값', en: 'Tolerance value' }),
    P('DiameterZone', 'bool', false, { group: 'Tolerance', ko: '지름 공차역 (⌀)', en: 'Diameter zone (⌀)' }),
    P('Modifier', 'enum', 'None', { group: 'Tolerance', options: ['None', 'MMC', 'LMC'], optionLabels: { None: lbl('없음', 'None'), MMC: lbl('최대 실체 (M)', 'Maximum material (M)'), LMC: lbl('최소 실체 (L)', 'Least material (L)') }, ko: '재료 조건', en: 'Material condition' }),
    P('Datums', 'string', 'A', { group: 'Tolerance', ko: '데이텀 (| 로 나눔)', en: 'Datums (split by |)' }),
    P('FontSize', 'length', 3.5, { group: 'Tolerance', min: 0.5, ko: '글자 크기', en: 'Font size' }),
    ...IN_VIEW,
    P('Target', 'vector', [0, 0, 0], { group: 'Target', ko: '가리키는 점 (뷰 평면)', en: 'Target point (view plane)' }),
    ...POS(90, 60), COLOR(),
  ],
  onOpen: openPageOf,
  build: (obj) => {
    const datums = String(obj.props.Datums ?? '').split('|').map((s) => s.trim()).filter(Boolean);
    if (gdtNeedsDatum(obj.props.Characteristic) && !datums.length) throw new Error('this tolerance needs a datum');
    return { td: { kind: 'gdt', datums }, value: obj.props.Tolerance };
  },
});

ITEM_DRAWERS.set('td.gdt', (prims, o, r, { frames, H }) => {
  const color = o.props.Color ?? '#000000'; const owner = o.name; const size = num(o.props.FontSize, 3.5);
  const h = size * 2; const [x, y] = posOf(o, H);
  const line = (pts, extra = {}) => prims.push({ t: 'line', pts, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner, ...extra });
  const tol = String(o.props.Tolerance ?? '');
  const widths = [h, textWidth(tol, size) + 3 + (o.props.DiameterZone ? size : 0) + (o.props.Modifier !== 'None' ? size * 1.2 : 0), ...(r.datums ?? []).map((d) => Math.max(h, textWidth(d, size) + 3))];
  let cx = x;
  widths.forEach((w, i) => {
    line([[cx, y - h], [cx + w, y - h], [cx + w, y], [cx, y]], { closed: true });
    const mid = y - h / 2;
    if (i === 0) for (const pl of gdtGlyph(o.props.Characteristic)) line(pl.map(([u, v]) => [cx + 1 + u * (h - 2), y - 1 - v * (h - 2)]));
    else if (i === 1) {
      let tx = cx + 1.5;
      if (o.props.DiameterZone) { prims.push({ t: 'circle', c: [tx + size * 0.4, mid], r: size * 0.35, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner }); line([[tx, mid + size * 0.45], [tx + size * 0.8, mid - size * 0.45]]); tx += size; }
      prims.push({ t: 'text', p: [tx, mid + size * 0.36], text: tol, size, anchor: 'start', rot: 0, color, layer: 'ANNOTATION', owner });
      if (o.props.Modifier !== 'None') {
        const mx = tx + textWidth(tol, size) + size * 0.6;
        prims.push({ t: 'circle', c: [mx, mid], r: size * 0.5, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
        prims.push({ t: 'text', p: [mx, mid + size * 0.3], text: o.props.Modifier === 'MMC' ? 'M' : 'L', size: size * 0.8, anchor: 'middle', rot: 0, color, layer: 'ANNOTATION', owner });
      }
    } else prims.push({ t: 'text', p: [cx + w / 2, mid + size * 0.36], text: r.datums[i - 2], size, anchor: 'middle', rot: 0, color, layer: 'ANNOTATION', owner });
    cx += w;
  });
  if (o.props.View) {
    const f = frameOf(frames, o.props.View, o.props.SubView);
    if (f) {
      const t = o.props.Target ?? [0, 0, 0]; const tip = f.T.toPage([t[0], t[1]]); const from = [x, y - h / 2];
      line([from, [Math.min(from[0], tip[0]) - 3, from[1]], tip]);
      const d = unit2(sub2(tip, [Math.min(from[0], tip[0]) - 3, from[1]])); const n = perp2(d); const back = add2(tip, d, -3);
      prims.push({ t: 'fill', pts: [tip, add2(back, n, 0.45), add2(back, n, -0.45)], color, layer: 'ANNOTATION', owner });
    }
  }
});

// ───────────────────────── cosmetic geometry

export const COSMETIC_KINDS = ['Vertex', 'Line', 'Circle', 'Arc'];
const STYLE_DASH = { Solid: null, Dashed: 'hidden', Center: 'center', Phantom: 'phantom' };

defineType('td.cosmetic', {
  wb: 'techdraw', icon: 'tdCosmeticLine', ko: '보조 도형', en: 'Cosmetic geometry', base: 'Cosmetic', kind: 'data', placement: false,
  tipKo: '모델에 없는 점·선·원·호를 뷰에 덧그린 것(뷰를 따라 움직입니다)', tipEn: 'A vertex, line, circle or arc drawn on a view that the model does not have (it moves with the view)',
  props: [
    P('Kind', 'enum', 'Line', { group: 'Cosmetic', options: COSMETIC_KINDS, optionLabels: { Vertex: lbl('점', 'Vertex'), Line: lbl('선', 'Line'), Circle: lbl('원', 'Circle'), Arc: lbl('호', 'Arc') }, ko: '종류', en: 'Kind' }),
    ...IN_VIEW,
    P('Points', 'vectorList', [[0, 0, 0], [10, 0, 0]], { group: 'Cosmetic', ko: '점 (뷰 평면; 원·호는 중심)', en: 'Points (view plane; centre of circles and arcs)' }),
    P('Radius', 'length', 5, { group: 'Cosmetic', min: 0.001, ko: '반지름', en: 'Radius' }),
    P('StartAngle', 'angle', 0, { group: 'Cosmetic', ko: '시작 각 (호)', en: 'Start angle (arc)' }),
    P('EndAngle', 'angle', 90, { group: 'Cosmetic', ko: '끝 각 (호)', en: 'End angle (arc)' }),
    P('Style', 'enum', 'Solid', { group: 'Style', options: Object.keys(STYLE_DASH), optionLabels: { Solid: lbl('실선', 'Solid'), Dashed: lbl('파선', 'Dashed'), Center: lbl('1점 쇄선', 'Centre'), Phantom: lbl('2점 쇄선', 'Phantom') }, ko: '선 모양', en: 'Line style' }),
    COLOR(),
  ],
  onOpen: openPageOf,
  build: (obj) => {
    const pts = (obj.props.Points ?? []).map((p) => [num(p[0]), num(p[1])]);
    const kind = obj.props.Kind;
    if (!pts.length || (kind === 'Line' && pts.length < 2)) throw new Error('not enough points');
    const r = num(obj.props.Radius, 5);
    const value = kind === 'Line' ? pts.slice(1).reduce((s, p, i) => s + dist2(p, pts[i]), 0) : kind === 'Circle' ? 2 * Math.PI * r : kind === 'Arc' ? (((num(obj.props.EndAngle) - num(obj.props.StartAngle) + 360) % 360 || 360) * Math.PI * r) / 180 : pts.length;
    return { td: { kind: 'cosmetic', points: pts }, value };
  },
});

ITEM_DRAWERS.set('td.cosmetic', (prims, o, r, { frames }) => {
  const f = frameOf(frames, o.props.View, o.props.SubView);
  if (!f) return;
  const color = o.props.Color ?? '#000000'; const owner = o.name; const dash = STYLE_DASH[o.props.Style] ?? null;
  const pts = r.points ?? []; const rad = num(o.props.Radius, 5);
  if (o.props.Kind === 'Vertex') for (const p of pts) prims.push({ t: 'circle', c: f.T.toPage(p), r: 0.6, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner, fill: true });
  else if (o.props.Kind === 'Line') prims.push({ t: 'line', pts: pts.map(f.T.toPage), w: LINE.visible, color, dash, layer: 'VISIBLE', owner });
  else {
    const a0 = (num(o.props.StartAngle) * Math.PI) / 180; let a1 = (num(o.props.EndAngle) * Math.PI) / 180;
    if (o.props.Kind === 'Circle') a1 = a0 + 2 * Math.PI; else while (a1 <= a0) a1 += 2 * Math.PI;
    const c = pts[0];
    prims.push({ t: 'line', pts: Array.from({ length: 49 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / 48; return f.T.toPage([c[0] + rad * Math.cos(a), c[1] + rad * Math.sin(a)]); }), w: LINE.visible, color, dash, layer: 'VISIBLE', owner });
  }
});

// ───────────────────────── cosmetic threads

defineType('td.cosThread', {
  wb: 'techdraw', icon: 'tdThreadHole', ko: '나사 표시', en: 'Cosmetic thread', base: 'Thread', kind: 'data', placement: false,
  tipKo: '구멍(암나사)·볼트(수나사)의 나사를 가는 선으로 표시: 끝에서 본 원은 3/4 원, 옆에서 본 두 선은 평행선', tipEn: 'Threads of a hole (internal) or a bolt (external) as thin lines: a three-quarter circle seen end on, parallel lines seen from the side',
  props: [
    P('Side', 'enum', 'Hole', { group: 'Thread', options: ['Hole', 'Bolt'], optionLabels: { Hole: lbl('구멍 (암나사)', 'Hole (internal)'), Bolt: lbl('볼트 (수나사)', 'Bolt (external)') }, ko: '나사 종류', en: 'Thread kind' }),
    ...IN_VIEW,
    P('Points', 'vectorList', [], { group: 'Thread', ko: '점 (원: 중심과 원 위 한 점; 옆: 두 선의 끝점 4개)', en: 'Points (end on: centre and a point on the circle; side: the ends of two lines)' }),
    P('Ratio', 'float', 0.85, { group: 'Thread', min: 0.5, max: 0.99, ko: '골지름 / 바깥지름', en: 'Minor / major diameter' }),
    COLOR(),
  ],
  onOpen: openPageOf,
  build: (obj) => {
    const pts = (obj.props.Points ?? []).map((p) => [num(p[0]), num(p[1])]);
    if (pts.length !== 2 && pts.length !== 4) throw new Error('give a circle (2 points) or two lines (4 points)');
    const k = num(obj.props.Ratio, 0.85); const hole = obj.props.Side !== 'Bolt';
    if (pts.length === 2) {
      const r = dist2(pts[0], pts[1]);
      return { td: { kind: 'thread', circle: { c: pts[0], r: hole ? r / k : r * k } }, value: hole ? r / k : r * k };
    }
    // Side view: two lines; the thread lines lie a part of the half width out (hole) or in (bolt).
    const [a0, a1, b0, b1] = pts; const ma = [(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2]; const mb = [(a1[0] + b1[0]) / 2, (a1[1] + b1[1]) / 2];
    const la = [add2(ma, sub2(a0, ma), hole ? 1 / k : k), add2(mb, sub2(a1, mb), hole ? 1 / k : k)];
    const lb = [add2(ma, sub2(b0, ma), hole ? 1 / k : k), add2(mb, sub2(b1, mb), hole ? 1 / k : k)];
    return { td: { kind: 'thread', lines: [la, lb] }, value: dist2(la[0], lb[0]) };
  },
});

ITEM_DRAWERS.set('td.cosThread', (prims, o, r, { frames }) => {
  const f = frameOf(frames, o.props.View, o.props.SubView);
  if (!f) return;
  const color = o.props.Color ?? '#000000'; const owner = o.name;
  if (r.circle) {
    const { c, r: rad } = r.circle;
    prims.push({ t: 'line', pts: Array.from({ length: 37 }, (_, i) => { const a = (i / 36) * 1.5 * Math.PI; return f.T.toPage([c[0] + rad * Math.cos(a), c[1] + rad * Math.sin(a)]); }), w: LINE.thin, color, dash: null, layer: 'VISIBLE', owner });
  }
  for (const l of r.lines ?? []) prims.push({ t: 'line', pts: l.map(f.T.toPage), w: LINE.thin, color, dash: null, layer: 'VISIBLE', owner });
});

// ───────────────────────── pattern hatch

export const HATCH_PATTERNS = ['Lines', 'Cross', 'Grid', 'Steel', 'Brick', 'Dots'];
/** Line families of a pattern: [angle, spacing factor, row offset factor]. */
const PATTERN_FAMILIES = { Lines: [[45, 1]], Cross: [[45, 1], [135, 1]], Grid: [[0, 1], [90, 1]], Steel: [[45, 1], [45, 1, 0.25]] };

/** Hatch segments of a pattern over page triangles. */
export function patternSegments(tris, pattern, spacing, angle = 0) {
  if (pattern === 'Brick') {
    const rows = hatchSegments(tris, spacing, angle);
    const cols = hatchSegments(tris, spacing, angle + 90);
    const out = [...rows];
    const a = (angle * Math.PI) / 180; const d = [Math.cos(a), -Math.sin(a)]; const m = [-d[1], d[0]];
    for (const [x0, y0, x1, y1] of cols) {
      const along = (p) => p[0] * d[0] + p[1] * d[1]; const acrossOf = (p) => p[0] * m[0] + p[1] * m[1];
      const col = Math.round(along([x0, y0]) / spacing);
      const t0 = acrossOf([x0, y0]); const t1 = acrossOf([x1, y1]);
      const lo = Math.min(t0, t1); const hi = Math.max(t0, t1);
      for (let row = Math.floor(lo / spacing); row * spacing < hi; row++) {
        if ((row + col) % 2) continue;
        const s0 = Math.max(lo, row * spacing); const s1 = Math.min(hi, (row + 1) * spacing);
        if (s1 - s0 < 1e-6) continue;
        const at = (t) => { const k = (t - t0) / (t1 - t0 || 1); return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k]; };
        const p = at(s0); const q = at(s1);
        out.push([p[0], p[1], q[0], q[1]]);
      }
    }
    return out;
  }
  if (pattern === 'Dots') return hatchSegments(tris, spacing, angle).flatMap(([x0, y0, x1, y1]) => {
    const L = Math.hypot(x1 - x0, y1 - y0); const out = [];
    for (let t = spacing / 2; t < L; t += spacing) { const k = t / L; const x = x0 + (x1 - x0) * k; const y = y0 + (y1 - y0) * k; out.push([x - 0.15, y, x + 0.15, y]); }
    return out;
  });
  const fams = PATTERN_FAMILIES[pattern] ?? PATTERN_FAMILIES.Lines;
  return fams.flatMap(([ang, k, off = 0]) => {
    const segs = hatchSegments(tris, spacing * k, angle + ang);
    if (!off) return segs;
    // A second family between the first one's lines: shifted across by a part of the spacing.
    const a = ((angle + ang) * Math.PI) / 180; const n = [Math.sin(a), Math.cos(a)].map((v) => v * spacing * off);
    return segs.map(([x0, y0, x1, y1]) => [x0 + n[0], y0 + n[1], x1 + n[0], y1 + n[1]]);
  });
}

defineType('td.geomHatch', {
  wb: 'techdraw', icon: 'tdGeomHatch', ko: '무늬 해치', en: 'Geometric hatch', base: 'GeomHatch', kind: 'data', placement: false,
  tipKo: '면이나 영역을 재료 무늬(사선·교차·격자·강철·벽돌·점)로 채웁니다. 무늬는 DXF·PDF에도 선으로 나갑니다.', tipEn: 'Fills faces or areas with a material pattern (lines, cross, grid, steel, brick, dots); the pattern goes out to DXF and PDF as lines.',
  props: [
    ...IN_VIEW,
    P('References', 'linkSubList', [], { group: 'Hatch', ko: '면', en: 'Faces' }),
    P('Points', 'vectorList', [], { group: 'Hatch', ko: '닫힌 영역 점 (뷰 평면)', en: 'Area points (view plane)' }),
    P('Pattern', 'enum', 'Cross', { group: 'Hatch', options: HATCH_PATTERNS, optionLabels: { Lines: lbl('사선', 'Lines'), Cross: lbl('교차 사선', 'Cross'), Grid: lbl('격자', 'Grid'), Steel: lbl('강철 (겹선)', 'Steel (paired lines)'), Brick: lbl('벽돌', 'Brick'), Dots: lbl('점', 'Dots') }, ko: '무늬', en: 'Pattern' }),
    P('Spacing', 'length', 3, { group: 'Hatch', min: 0.2, ko: '무늬 간격 (용지)', en: 'Pattern spacing (page)' }),
    P('Angle', 'angle', 0, { group: 'Hatch', ko: '무늬 회전', en: 'Pattern rotation' }),
    COLOR(),
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => typeOf('td.hatch').build(obj, ctx),
});

ITEM_DRAWERS.set('td.geomHatch', (prims, o, r, { frames }) => {
  const f = frameOf(frames, o.props.View, o.props.SubView);
  if (!f || !r.triangles) return;
  const tris = r.triangles.map((t) => [...f.T.toPage([t[0], t[1]]), ...f.T.toPage([t[2], t[3]]), ...f.T.toPage([t[4], t[5]])]);
  for (const [x0, y0, x1, y1] of patternSegments(tris, o.props.Pattern, num(o.props.Spacing, 3), num(o.props.Angle))) prims.push({ t: 'line', pts: [[x0, y0], [x1, y1]], w: LINE.hatch, color: o.props.Color ?? '#000000', dash: null, layer: 'HATCH', owner: o.name });
});

// ───────────────────────── highlight and area

defineType('td.highlight', {
  wb: 'techdraw', icon: 'tdHighlight', ko: '강조 표시', en: 'Highlight', base: 'Highlight', kind: 'data', placement: false,
  tipKo: '뷰의 한 곳을 굵은 색 테두리와 기호로 강조합니다(새 뷰는 만들지 않음).', tipEn: 'Marks a spot of a view with a bold coloured outline and a letter (no new view).',
  props: [
    ...IN_VIEW,
    P('AnchorU', 'float', 0, { group: 'Highlight', ko: '중심 U (모델)', en: 'Centre U (model)' }),
    P('AnchorV', 'float', 0, { group: 'Highlight', ko: '중심 V (모델)', en: 'Centre V (model)' }),
    P('Shape', 'enum', 'Rectangle', { group: 'Highlight', options: ['Rectangle', 'Circle'], ko: '모양', en: 'Shape' }),
    P('Width', 'length', 20, { group: 'Highlight', min: 0.1, ko: '너비 (모델)', en: 'Width (model)' }),
    P('Height', 'length', 12, { group: 'Highlight', min: 0.1, ko: '높이 (모델)', en: 'Height (model)' }),
    P('Reference', 'string', 'X', { group: 'Highlight', ko: '기호', en: 'Reference' }),
    COLOR('#d32f2f'),
  ],
  onOpen: openPageOf,
  build: (obj) => ({ td: { kind: 'highlight' }, value: num(obj.props.Width) * num(obj.props.Height) }),
});

ITEM_DRAWERS.set('td.highlight', (prims, o, r, { frames }) => {
  const f = frameOf(frames, o.props.View, o.props.SubView);
  if (!f) return;
  const color = o.props.Color ?? '#d32f2f'; const owner = o.name;
  const c = [num(o.props.AnchorU), num(o.props.AnchorV)]; const w = num(o.props.Width, 20) / 2; const h = num(o.props.Height, 12) / 2;
  const pts = o.props.Shape === 'Circle'
    ? Array.from({ length: 49 }, (_, i) => { const a = (i / 48) * 2 * Math.PI; return f.T.toPage([c[0] + w * Math.cos(a), c[1] + h * Math.sin(a)]); })
    : [[c[0] - w, c[1] - h], [c[0] + w, c[1] - h], [c[0] + w, c[1] + h], [c[0] - w, c[1] + h], [c[0] - w, c[1] - h]].map(f.T.toPage);
  prims.push({ t: 'line', pts, w: 0.7, color, dash: null, layer: 'ANNOTATION', owner });
  const top = pts.reduce((best, p) => (p[0] - p[1] > best[0] - best[1] ? p : best), pts[0]);
  prims.push({ t: 'text', p: [top[0] + 1, top[1] - 1], text: String(o.props.Reference ?? ''), size: 4.5, anchor: 'start', rot: 0, color, layer: 'ANNOTATION', owner, bold: true });
});

/** Area and centroid of triangles [u0, v0, u1, v1, u2, v2]. */
export function trianglesArea(tris) {
  let A = 0; let cx = 0; let cy = 0;
  for (const t of tris) {
    const a = ((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) / 2;
    A += Math.abs(a); cx += (Math.abs(a) * (t[0] + t[2] + t[4])) / 3; cy += (Math.abs(a) * (t[1] + t[3] + t[5])) / 3;
  }
  return { area: A, centroid: A > 0 ? [cx / A, cy / A] : [0, 0] };
}

defineType('td.area', {
  wb: 'techdraw', icon: 'tdArea', ko: '면적 표시', en: 'Area annotation', base: 'Area', kind: 'data', placement: false,
  tipKo: '고른 면이 뷰에 보이는 면적을 그 가운데에 적습니다(모델을 따라 바뀝니다).', tipEn: 'Writes the area of the picked faces as seen in the view at their centre (it follows the model).',
  props: [
    ...IN_VIEW,
    P('References', 'linkSubList', [], { group: 'Area', ko: '면', en: 'Faces' }),
    P('Points', 'vectorList', [], { group: 'Area', ko: '닫힌 영역 점 (뷰 평면)', en: 'Area points (view plane)' }),
    P('Decimals', 'int', 2, { group: 'Area', min: 0, max: 6, ko: '소수 자릿수', en: 'Decimals' }),
    P('FontSize', 'length', 3.5, { group: 'Area', min: 0.5, ko: '글자 크기', en: 'Font size' }),
    COLOR(),
  ],
  onOpen: openPageOf,
  build: (obj, ctx) => {
    const { td } = typeOf('td.hatch').build(obj, ctx);
    const { area, centroid } = trianglesArea(td.triangles);
    return { td: { kind: 'area', area, centroid, triangles: td.triangles }, value: area };
  },
});

ITEM_DRAWERS.set('td.area', (prims, o, r, { frames }) => {
  const f = frameOf(frames, o.props.View, o.props.SubView);
  if (!f) return;
  const color = o.props.Color ?? '#000000'; const size = num(o.props.FontSize, 3.5);
  const c = f.T.toPage(r.centroid);
  prims.push({ t: 'circle', c, r: 0.7, w: LINE.thin, color, dash: null, layer: 'DIMENSIONS', owner: o.name });
  prims.push({ t: 'text', p: [c[0] + 1.5, c[1] - 1], text: `A = ${formatValue(r.area, num(o.props.Decimals, 2))} mm²`, size, anchor: 'start', rot: 0, color, layer: 'DIMENSIONS', owner: o.name });
});

// ───────────────────────── page: view frames and stacking

addProps('td.page', P('ShowFrames', 'bool', false, { group: 'Page', ko: '뷰 틀 보이기 (편집기)', en: 'Show view frames (editor)' }));

/** View frames: dashed boxes round the views (on screen only), when the page asks for them. */
PAGE_HOOKS.push((prims, { page, frames }) => {
  if (!page.props.ShowFrames) return;
  for (const f of frames.values()) {
    const b = f.proj.box; const pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(f.T.toPage);
    const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs) - 3; const x1 = Math.max(...xs) + 3; const y0 = Math.min(...ys) - 3; const y1 = Math.max(...ys) + 3;
    prims.push({ t: 'line', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], closed: true, w: 0.2, color: '#5b8def', dash: 'hidden', layer: 'ANNOTATION', owner: f.name, screen: true });
  }
});

/** Stacking: things later in the page's Items list are drawn over earlier ones. */
PAGE_HOOKS.push((prims, { page }) => {
  const order = new Map((page.props.Items ?? []).map((n, i) => [n, i + 1]));
  const keyed = prims.map((pr, i) => ({ pr, i, k: order.get(pr.owner) ?? 0 }));
  keyed.sort((a, b) => a.k - b.k || a.i - b.i);
  prims.splice(0, prims.length, ...keyed.map((x) => x.pr));
});

/** Moves page items in their page's stacking order: 'top' | 'bottom' | 'up' | 'down'. */
export function restack(doc, page, names, how) {
  const items = [...(page.props.Items ?? [])];
  const picked = items.filter((n) => names.includes(n));
  if (!picked.length) return items;
  let out;
  if (how === 'top') out = [...items.filter((n) => !names.includes(n)), ...picked];
  else if (how === 'bottom') out = [...picked, ...items.filter((n) => !names.includes(n))];
  else {
    out = [...items];
    const step = how === 'up' ? 1 : -1;
    const idx = picked.map((n) => out.indexOf(n)).sort((a, b) => (step > 0 ? b - a : a - b));
    for (const i of idx) { const j = i + step; if (j < 0 || j >= out.length || names.includes(out[j])) continue; [out[i], out[j]] = [out[j], out[i]]; }
  }
  doc.setProp(page.name, 'Items', out);
  return out;
}

// ───────────────────────── printing every page

/** The print document of every drawing page of a document: one sheet per page (an HTML job for the print window). */
export function allPagesHtml(doc, { lang = 'en' } = {}) {
  const pages = doc.ofType('td.page');
  const sheets = pages.map((pg) => {
    const model = composePage(doc, pg.name, { lang });
    const svg = pageSvg(model, { standalone: false });
    const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    return `<section class="drawing-sheet" style="page-break-after: always; break-after: page"><h2>${String(pg.label ?? pg.name).replace(/[<&>]/g, '')}</h2><img src="${src}" alt="" style="width: 100%; height: auto"></section>`;
  });
  return { html: `<!DOCTYPE html><html><body>${sheets.join('')}</body></html>`, count: pages.length };
}

// ───────────────────────── commands

const hasPage = (app) => app.hasDoc() && Boolean(activePage(app));
const viewOf = (app) => activeView(app);
const viewInfo = (app, view) => {
  const sub = view.type === 'td.projGroup' ? 'Front' : '';
  const bp = baseProjection(app.result(view.name), sub);
  return { sub, bp, box: bp?.box ?? { x0: -10, y0: -10, x1: 10, y1: 10 } };
};
const r2 = (v) => Math.round(v * 100) / 100;
const parsePoints = (text) => String(text ?? '').split(/[;\n]+/).map((s) => s.split(/[\s,]+/).filter(Boolean).map(Number)).filter((p) => p.length >= 2 && p.every(Number.isFinite)).map((p) => [p[0], p[1], 0]);
const pointsText = (pts) => pts.map((p) => `${r2(p[0])}, ${r2(p[1])}`).join('; ');

/** A page-item command: asks its fields, then adds the item to the active page (one undo step). */
function itemCommand(id, { icon, ko, en, tipKo, tipEn, needs = hasPage, fields = null, make }) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc() && needs(app),
    run: async (app) => {
      await app.kernel?.();
      const v = fields ? await ask(app, ko, en, icon, fields(app)) : {};
      if (!v) return null;
      const pre = await (make.prepare?.(app, v) ?? null);
      if (make.prepare && !pre) return null;
      return onPage(app, id, (doc, page) => make(doc, page, v, app, pre), { open: !pageFocus.view });
    },
  });
}

// Views

defineCommand('td.activeView', {
  icon: 'tdActiveView', ko: '현재 3D 방향 뷰', en: 'Active view', tipKo: '3D 보기에서 지금 보고 있는 방향 그대로 투상한 뷰를 페이지에 넣습니다.', tipEn: 'Puts a projection from the direction the 3D view looks at now on the page.',
  enabled: (app) => app.hasDoc() && sourcesFor(app).length > 0,
  run: async (app) => {
    const sources = sourcesFor(app);
    const cam = app.viewport?.cameraState?.() ?? { dir: [1, -1, 1], up: [0, 0, 1] };
    const dir = cam.dir; const up = cam.up ?? [0, 0, 1];
    const x = cross3(up, dir);
    return onPage(app, 'td.activeView', (doc, page) => {
      const [W, H] = pageDims(page);
      return addToPage(doc, page, 'td.view', { Source: sources, Orientation: 'Custom', Direction: dir, XDirection: x, X: W * 0.5, Y: H * 0.5, Caption: T(app, '현재 방향', 'Active view') });
    });
  },
});

defineCommand('td.brokenView', {
  icon: 'tdBrokenView', ko: '끊은 뷰', en: 'Broken view', tipKo: '긴 부품의 가운데를 잘라 내어 짧게 그린 뷰를 넣습니다(끊김 표시 포함).', tipEn: 'Puts a view of a long part with its middle taken out (with break marks) on the page.',
  enabled: (app) => app.hasDoc() && sourcesFor(app).length > 0,
  run: async (app) => {
    const sources = sourcesFor(app);
    const v = await ask(app, '끊은 뷰', 'Broken view', 'tdBrokenView', [
      { key: 'orientation', kind: 'enum', ko: '방향', en: 'Orientation', value: 'Front', options: ['Front', 'Top', 'Right'].map((o) => ({ value: o, ko: { Front: '정면', Top: '평면 (위)', Right: '우측면' }[o], en: o })) },
      { key: 'direction', kind: 'enum', ko: '끊는 방향', en: 'Break direction', value: 'Horizontal', options: [{ value: 'Horizontal', ko: '가로로 줄이기', en: 'Shorten across' }, { value: 'Vertical', ko: '세로로 줄이기', en: 'Shorten up and down' }] },
      { key: 'start', kind: 'float', ko: '끊기 시작 (뷰 중심에서, mm)', en: 'Break start (from the centre, mm)', value: -20 },
      { key: 'end', kind: 'float', ko: '끊기 끝 (뷰 중심에서, mm)', en: 'Break end (from the centre, mm)', value: 20 },
    ]);
    if (!v) return null;
    return onPage(app, 'td.brokenView', (doc, page) => {
      const [W, H] = pageDims(page);
      return addToPage(doc, page, 'td.brokenView', { Source: sources, Orientation: v.orientation, BreakDirection: v.direction, BreakStart: num(v.start, -20), BreakEnd: num(v.end, 20), X: W * 0.4, Y: H * 0.5 });
    });
  },
});

defineCommand('td.complexSection', {
  icon: 'tdComplexSection', ko: '계단 단면도', en: 'Offset section view', tipKo: '선택한 뷰를 꺾인(계단식) 절단선으로 잘라 여러 곳의 단면을 한 뷰로 보여 줍니다.', tipEn: 'Cuts the selected view along a stepped cutting line so several features show in one section.',
  enabled: (app) => app.hasDoc() && Boolean(activeView(app, new Set(['td.view', 'td.projGroup']))),
  run: async (app) => {
    const base = activeView(app, new Set(['td.view', 'td.projGroup']));
    const { sub, box } = viewInfo(app, base);
    const cx = (box.x0 + box.x1) / 2; const w = box.x1 - box.x0; const pad = (box.y1 - box.y0) * 0.2 + 2;
    const profile = [[cx - w / 6, box.y1 + pad], [cx - w / 6, (box.y0 + box.y1) / 2], [cx + w / 6, (box.y0 + box.y1) / 2], [cx + w / 6, box.y0 - pad]];
    const used = app.doc().list().filter((o) => o.type === 'td.section' || o.type === 'td.complexSection').map((s) => s.props.SectionLabel);
    const letter = 'ABCDEFGHJKLMNPRSTUVWXYZ'.split('').find((c) => !used.includes(c)) ?? 'A';
    const v = await ask(app, '계단 단면도', 'Offset section view', 'tdComplexSection', [
      { key: 'profile', kind: 'string', ko: '절단선 점 (u, v; u, v; …)', en: 'Cutting line points (u, v; u, v; …)', value: pointsText(profile) },
      { key: 'direction', kind: 'enum', ko: '보는 방향', en: 'Looking', value: 'Right', options: [{ value: 'Right', ko: '오른쪽', en: 'Right' }, { value: 'Left', ko: '왼쪽', en: 'Left' }, { value: 'Up', ko: '위', en: 'Up' }, { value: 'Down', ko: '아래', en: 'Down' }] },
      { key: 'label', kind: 'string', ko: '단면 기호', en: 'Label', value: letter },
    ]);
    if (!v) return null;
    const pts = parsePoints(v.profile);
    if (pts.length < 2) { report(app, 'warning', '절단선에는 점이 두 개 이상 필요합니다.', 'A cutting line needs two or more points.'); return null; }
    return onPage(app, 'td.complexSection', (doc, page) => {
      const [W, H] = pageDims(page);
      return addToPage(doc, page, 'td.complexSection', { BaseView: base.name, BaseSub: sub, Profile: pts, Direction: v.direction, SectionLabel: v.label || letter, X: Math.min(W - 60, num(base.props.X) + W * 0.35), Y: num(base.props.Y, H / 2) });
    });
  },
});

defineCommand('td.draftView', {
  icon: 'tdDraftView', ko: '2D 도형 뷰', en: 'Draft view', tipKo: '선택한 스케치·2D 도형을 도면에 옮긴 뷰를 넣습니다.', tipEn: 'Puts the selected sketches and 2D drafting objects on the page as a view.',
  enabled: (app) => app.hasDoc() && (app.selectedObjects?.() ?? []).some((n) => { const r = app.result(n); return r && (r.shape || r.lines?.length) && !app.doc().get(n)?.type.startsWith('td.'); }),
  run: async (app) => {
    const names = (app.selectedObjects?.() ?? []).filter((n) => { const r = app.result(n); return r && (r.shape || r.lines?.length) && !app.doc().get(n)?.type.startsWith('td.'); });
    return onPage(app, 'td.draftView', (doc, page) => { const [W, H] = pageDims(page); return addToPage(doc, page, 'td.draftView', { Source: names, X: W * 0.5, Y: H * 0.5 }); });
  },
});

defineCommand('td.archView', {
  icon: 'tdArchView', ko: 'BIM 단면 뷰', en: 'BIM section view', tipKo: '선택한 BIM 단면 평면이 자른 선(평면도·단면도)을 페이지에 넣습니다.', tipEn: 'Puts the cut lines of the selected BIM section plane (a plan or section) on the page.',
  enabled: (app) => app.hasDoc() && (app.selectedObjects?.() ?? []).some((n) => app.doc().get(n)?.type === 'arch.sectionPlane'),
  run: async (app) => {
    const plane = (app.selectedObjects?.() ?? []).find((n) => app.doc().get(n)?.type === 'arch.sectionPlane');
    return onPage(app, 'td.archView', (doc, page) => { const [W, H] = pageDims(page); return addToPage(doc, page, 'td.archView', { SectionPlane: plane, ScaleType: 'Automatic', X: W * 0.5, Y: H * 0.55 }); });
  },
});

defineCommand('td.sheetView', {
  icon: 'tdSheetView', ko: '표 뷰', en: 'Spreadsheet view', tipKo: '선택한 스프레드시트의 셀 범위를 페이지에 표로 넣습니다.', tipEn: 'Puts a cell range of the selected spreadsheet on the page as a table.',
  enabled: (app) => app.hasDoc() && (app.selectedObjects?.() ?? []).some((n) => app.doc().get(n)?.type === 'spreadsheet.sheet'),
  run: async (app) => {
    const sheet = (app.selectedObjects?.() ?? []).find((n) => app.doc().get(n)?.type === 'spreadsheet.sheet');
    const v = await ask(app, '표 뷰', 'Spreadsheet view', 'tdSheetView', [{ key: 'range', kind: 'string', ko: '셀 범위', en: 'Cell range', value: 'A1:C5' }]);
    if (!v) return null;
    return onPage(app, 'td.sheetView', (doc, page) => { const [, H] = pageDims(page); return addToPage(doc, page, 'td.sheetView', { Sheet: sheet, Range: v.range || 'A1:C5', X: 20, Y: H - 20 }); });
  },
});

defineCommand('td.image', {
  icon: 'tdImage', ko: '그림 넣기', en: 'Insert image', tipKo: 'PNG·JPEG·SVG 그림 파일을 페이지에 넣습니다.', tipEn: 'Puts a PNG, JPEG or SVG picture file on the page.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles?.({ accept: '.png,.jpg,.jpeg,.svg,.gif,.webp', multiple: false });
    const f = files?.[0];
    if (!f) return null;
    const bytes = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes ?? []);
    const ext = String(f.name).split('.').pop().toLowerCase();
    const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;
    let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const data = `data:${mime};base64,${btoa(bin)}`;
    return onPage(app, 'td.image', (doc, page) => { const [W, H] = pageDims(page); return addToPage(doc, page, 'td.image', { ImageData: data, File: f.name, X: W * 0.3, Y: H * 0.6 }); }, { open: !pageFocus.view });
  },
});

itemCommand('td.svgSymbol', {
  icon: 'tdSvgSymbol', ko: 'SVG 기호 넣기', en: 'Insert SVG symbol', tipKo: 'SVG 파일(없으면 예제 기호)의 선 그림을 도면 선으로 넣습니다.', tipEn: 'Puts the line drawing of an SVG file (or a sample symbol) on the page as drawing lines.',
  make: Object.assign((doc, page, v, app, pre) => { const [W, H] = pageDims(page); return addToPage(doc, page, 'td.svgSymbol', { Svg: pre.svg, X: W * 0.6, Y: H * 0.6 }); }, {
    prepare: async (app) => {
      const files = await app.openFiles?.({ accept: '.svg', multiple: false }).catch(() => null);
      const f = files?.[0];
      const svg = f ? (typeof f.text === 'function' ? await f.text() : new TextDecoder().decode(f.bytes)) : SAMPLE_SYMBOL;
      return { svg };
    },
  }),
});

itemCommand('td.clip', {
  icon: 'tdClip', ko: '잘라 보기 틀', en: 'Clip group', tipKo: '선택한 뷰(없으면 페이지의 첫 뷰)를 사각형 틀 안쪽만 보이게 자릅니다.', tipEn: 'Shows the selected views (or the page\'s first view) only inside a rectangle.',
  fields: () => [{ key: 'w', kind: 'length', ko: '너비 (용지 mm)', en: 'Width (page mm)', value: 80 }, { key: 'h', kind: 'length', ko: '높이 (용지 mm)', en: 'Height (page mm)', value: 60 }],
  make: (doc, page, v, app) => {
    const views = (app.selectedObjects?.() ?? []).filter((n) => VIEW_TYPES.has(doc.get(n)?.type));
    const list = views.length ? views : pageItems(doc, page).filter((o) => VIEW_TYPES.has(o.type)).slice(0, 1).map((o) => o.name);
    const first = doc.get(list[0]);
    const w = num(v.w, 80); const h = num(v.h, 60);
    return addToPage(doc, page, 'td.clip', { Views: list, Width: w, Height: h, X: num(first?.props.X, 100) - w / 2, Y: num(first?.props.Y, 100) + h / 2 });
  },
});

// Annotations

itemCommand('td.richText', {
  icon: 'tdRichText', ko: '서식 있는 글', en: 'Rich text', tipKo: '제목(#)·글머리표(-)·굵게(**글**)·기울임(*글*)을 쓸 수 있는 주석 글을 넣습니다.', tipEn: 'Puts a note with headings (#), bullets (-), **bold** and *italic* words on the page.',
  needs: () => true,
  fields: () => [{ key: 'text', kind: 'text', rows: 6, ko: '글', en: 'Text', value: '# Notes\n- **Break** all sharp edges\n- Tolerances *ISO 2768-m*' }],
  make: (doc, page, v) => { const [, H] = pageDims(page); return addToPage(doc, page, 'td.richText', { Text: v.text ?? '', X: 20, Y: H * 0.45 }); },
});

itemCommand('td.gdt', {
  icon: 'tdGdt', ko: '기하 공차', en: 'Geometric tolerance', tipKo: '형상·자세·위치·흔들림 공차의 기입 틀을 넣습니다(뷰를 고르면 그 가운데를 가리킵니다).', tipEn: 'Puts a feature control frame on the page (pointing at the centre of the selected view).',
  needs: () => true,
  fields: () => [
    { key: 'kind', kind: 'enum', ko: '공차 종류', en: 'Characteristic', value: 'Position', options: GDT_KINDS.map((k) => ({ value: k, ...GDT_LABELS[k] })) },
    { key: 'tol', kind: 'string', ko: '공차 값', en: 'Tolerance', value: '0.05' },
    { key: 'dia', kind: 'bool', ko: '지름 공차역 (⌀)', en: 'Diameter zone (⌀)', value: true },
    { key: 'datums', kind: 'string', ko: '데이텀 (| 로 나눔)', en: 'Datums (split by |)', value: 'A|B' },
  ],
  make: (doc, page, v, app) => {
    const view = viewOf(app); const [W, H] = pageDims(page);
    const info = view ? viewInfo(app, view) : null;
    const c = info ? [(info.box.x0 + info.box.x1) / 2, info.box.y1] : [0, 0];
    return addToPage(doc, page, 'td.gdt', { Characteristic: v.kind, Tolerance: v.tol ?? '', DiameterZone: Boolean(v.dia), Datums: gdtNeedsDatum(v.kind) ? (v.datums || 'A') : '', View: view?.name ?? null, SubView: info?.sub ?? '', Target: [c[0], c[1], 0], X: W * 0.6, Y: H * 0.8 });
  },
});

const needsView = (app) => Boolean(viewOf(app));

/** A cosmetic item on the selected (or the first) view. */
function cosmeticCommand(id, icon, ko, en, tipKo, tipEn, kind, fieldsOf, propsOf) {
  itemCommand(id, {
    icon, ko, en, tipKo, tipEn, needs: needsView,
    fields: (app) => fieldsOf(viewInfo(app, viewOf(app)).box),
    make: (doc, page, v, app) => { const view = viewOf(app); const { sub } = viewInfo(app, view); return addToPage(doc, page, 'td.cosmetic', { Kind: kind, View: view.name, SubView: sub, ...propsOf(v) }); },
  });
}

const centre = (b) => [r2((b.x0 + b.x1) / 2), r2((b.y0 + b.y1) / 2)];
cosmeticCommand('td.cosVertex', 'tdCosVertex', '보조 점', 'Cosmetic vertex', '뷰 위에 모델에 없는 점(치수의 기준 등)을 찍습니다.', 'Puts a point the model does not have on a view (e.g. for dimensions).', 'Vertex',
  (b) => [{ key: 'p', kind: 'string', ko: '점 (u, v)', en: 'Point (u, v)', value: centre(b).join(', ') }], (v) => ({ Points: parsePoints(v.p) }));
cosmeticCommand('td.cosLine', 'tdCosmeticLine', '보조 선', 'Cosmetic line', '뷰 위에 두 점을 잇는 선을 덧그립니다.', 'Draws a line through two points on a view.', 'Line',
  (b) => [{ key: 'p', kind: 'string', ko: '점 (u, v; u, v)', en: 'Points (u, v; u, v)', value: pointsText([[b.x0, b.y0], [b.x1, b.y1]]) }, { key: 'style', kind: 'enum', ko: '선 모양', en: 'Line style', value: 'Solid', options: [{ value: 'Solid', ko: '실선', en: 'Solid' }, { value: 'Dashed', ko: '파선', en: 'Dashed' }, { value: 'Center', ko: '1점 쇄선', en: 'Centre' }] }],
  (v) => ({ Points: parsePoints(v.p), Style: v.style ?? 'Solid' }));
cosmeticCommand('td.cosCircle', 'tdCosCircle', '보조 원', 'Cosmetic circle', '뷰 위에 원을 덧그립니다(중심과 반지름).', 'Draws a circle (centre and radius) on a view.', 'Circle',
  (b) => [{ key: 'c', kind: 'string', ko: '중심 (u, v)', en: 'Centre (u, v)', value: centre(b).join(', ') }, { key: 'r', kind: 'length', ko: '반지름', en: 'Radius', value: r2(Math.max(1, (b.x1 - b.x0) / 6)) }],
  (v) => ({ Points: parsePoints(v.c), Radius: num(v.r, 5) }));
cosmeticCommand('td.cosArc', 'tdCosArc', '보조 호', 'Cosmetic arc', '뷰 위에 호를 덧그립니다(중심·반지름·시작·끝 각).', 'Draws an arc (centre, radius, start and end angles) on a view.', 'Arc',
  (b) => [{ key: 'c', kind: 'string', ko: '중심 (u, v)', en: 'Centre (u, v)', value: centre(b).join(', ') }, { key: 'r', kind: 'length', ko: '반지름', en: 'Radius', value: r2(Math.max(1, (b.x1 - b.x0) / 6)) }, { key: 'a0', kind: 'angle', ko: '시작 각', en: 'Start angle', value: 0 }, { key: 'a1', kind: 'angle', ko: '끝 각', en: 'End angle', value: 90 }],
  (v) => ({ Points: parsePoints(v.c), Radius: num(v.r, 5), StartAngle: num(v.a0), EndAngle: num(v.a1, 90) }));

/** Points at the middles of a view's straight edges, or the quadrants of its circles. */
export function midAndQuadrantPoints(proj, which) {
  const out = [];
  const add = (p) => { if (!out.some((q) => dist2(q, p) < 1e-6)) out.push(p); };
  if (which === 'mid') for (const l of proj.lines ?? []) add([(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2]);
  else for (const c of proj.circles ?? []) if (c.full) for (const a of [0, 90, 180, 270]) add([c.c[0] + c.r * Math.cos((a * Math.PI) / 180), c.c[1] + c.r * Math.sin((a * Math.PI) / 180)]);
  return out.map((p) => [p[0], p[1], 0]);
}

for (const [id, icon, ko, en, tipKo, tipEn, which] of [
  ['td.midVertices', 'tdMidVertices', '중간점 표시', 'Midpoint vertices', '뷰의 직선 모서리마다 가운데에 보조 점을 찍습니다.', 'Puts a cosmetic vertex at the middle of every straight edge of the view.', 'mid'],
  ['td.quadVertices', 'tdQuadVertices', '사분점 표시', 'Quadrant vertices', '뷰의 원마다 0°·90°·180°·270° 자리에 보조 점을 찍습니다.', 'Puts cosmetic vertices at 0°, 90°, 180° and 270° of every circle of the view.', 'quad'],
]) {
  itemCommand(id, {
    icon, ko, en, tipKo, tipEn, needs: needsView,
    make: (doc, page, v, app) => {
      const view = viewOf(app); const { sub, bp } = viewInfo(app, view);
      const pts = bp ? midAndQuadrantPoints(bp, which) : [];
      if (!pts.length) throw new Error(which === 'mid' ? 'the view has no straight edges' : 'the view has no circles');
      return addToPage(doc, page, 'td.cosmetic', { Kind: 'Vertex', View: view.name, SubView: sub, Points: pts });
    },
  });
}

defineCommand('td.centerLine2Pt', {
  icon: 'tdCenterLine2Pt', ko: '두 점 중심선', en: '2-point centre line', tipKo: '두 점을 지나는 중심선: 3D 보기에서 꼭짓점 두 개를 고르거나 뷰 안의 두 점(u, v)을 적습니다.', tipEn: 'A centre line through two points: pick two vertices in the 3D view, or type two view points (u, v).',
  enabled: (app) => app.hasDoc() && (pickedRefs(app, /^Vertex\d+$/).length > 0 || needsView(app)),
  run: async (app) => {
    const refs = pickedRefs(app, /^Vertex\d+$/);
    const count = refs.reduce((a, r) => a + r.subs.length, 0);
    const shown = refs.length ? viewShowing(app, refs[0].obj) : null;
    if (shown && count >= 2) return onPage(app, 'td.centerLine', (doc, page) => addToPage(doc, page, 'td.centerLine', { Mode: 'Points', View: shown.view.name, SubView: shown.sub, References: refs }));
    const view = viewOf(app);
    if (!view) return null;
    const { sub, box } = viewInfo(app, view);
    const v = await ask(app, '두 점 중심선', '2-point centre line', 'tdCenterLine2Pt', [{ key: 'p', kind: 'string', ko: '점 (u, v; u, v)', en: 'Points (u, v; u, v)', value: pointsText([[(box.x0 + box.x1) / 2, box.y0], [(box.x0 + box.x1) / 2, box.y1]]) }]);
    if (!v) return null;
    return onPage(app, 'td.centerLine', (doc, page) => addToPage(doc, page, 'td.centerLine', { Mode: 'Points', View: view.name, SubView: sub, Points: parsePoints(v.p).slice(0, 2) }));
  },
});

/** The first full circle of a view (for threads seen end on), else two parallel lines (seen from the side). */
function threadPoints(bp) {
  const c = (bp.circles ?? []).find((x) => x.full);
  if (c) return [[c.c[0], c.c[1], 0], [c.c[0] + c.r, c.c[1], 0]];
  const ls = bp.lines ?? [];
  for (let i = 0; i < ls.length; i++) {
    for (let j = i + 1; j < ls.length; j++) {
      const d1 = unit2(sub2(ls[i].b, ls[i].a)); const d2 = unit2(sub2(ls[j].b, ls[j].a));
      if (Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) > 1e-6) continue;
      const same = d1[0] * d2[0] + d1[1] * d2[1] > 0;
      const b0 = same ? ls[j].a : ls[j].b; const b1 = same ? ls[j].b : ls[j].a;
      if (dist2(ls[i].a, b0) < 1e-6) continue;
      return [ls[i].a, ls[i].b, b0, b1].map((p) => [p[0], p[1], 0]);
    }
  }
  return null;
}

for (const [id, icon, ko, en, tipKo, tipEn, side] of [
  ['td.threadHole', 'tdThreadHole', '구멍 나사 표시', 'Thread hole', '뷰의 구멍(원, 없으면 평행한 두 선)에 암나사를 가는 선으로 표시합니다.', 'Marks an internal thread on a hole of the view (a circle, or two parallel lines) with thin lines.', 'Hole'],
  ['td.threadBolt', 'tdThreadBolt', '볼트 나사 표시', 'Thread bolt', '뷰의 축(원, 없으면 평행한 두 선)에 수나사를 가는 선으로 표시합니다.', 'Marks an external thread on a shaft of the view (a circle, or two parallel lines) with thin lines.', 'Bolt'],
]) {
  itemCommand(id, {
    icon, ko, en, tipKo, tipEn, needs: needsView,
    make: (doc, page, v, app) => {
      const view = viewOf(app); const { sub, bp } = viewInfo(app, view);
      const pts = bp ? threadPoints(bp) : null;
      if (!pts) throw new Error('the view has no circle or parallel lines');
      return addToPage(doc, page, 'td.cosThread', { Side: side, View: view.name, SubView: sub, Points: pts });
    },
  });
}

defineCommand('td.geomHatch', {
  icon: 'tdGeomHatch', ko: '무늬 해치', en: 'Geometric hatch', tipKo: '3D 보기에서 고른 면(없으면 뷰 전체 윤곽)에 재료 무늬 해치를 넣습니다.', tipEn: 'Fills the faces picked in the 3D view (or the view\'s outline) with a material pattern.',
  enabled: (app) => app.hasDoc() && (pickedRefs(app, /^Face\d+$/).length > 0 || needsView(app)),
  run: async (app) => {
    const v = await ask(app, '무늬 해치', 'Geometric hatch', 'tdGeomHatch', [
      { key: 'pattern', kind: 'enum', ko: '무늬', en: 'Pattern', value: 'Cross', options: HATCH_PATTERNS.map((p) => ({ value: p, ko: { Lines: '사선', Cross: '교차 사선', Grid: '격자', Steel: '강철 (겹선)', Brick: '벽돌', Dots: '점' }[p], en: p })) },
      { key: 'spacing', kind: 'length', ko: '간격 (용지 mm)', en: 'Spacing (page mm)', value: 3 },
    ]);
    if (!v) return null;
    const refs = pickedRefs(app, /^Face\d+$/);
    const shown = refs.length ? viewShowing(app, refs[0].obj) : null;
    if (shown) return onPage(app, 'td.geomHatch', (doc, page) => addToPage(doc, page, 'td.geomHatch', { View: shown.view.name, SubView: shown.sub, References: refs, Pattern: v.pattern, Spacing: num(v.spacing, 3) }));
    const view = viewOf(app); const { sub, box } = viewInfo(app, view);
    const pts = [[box.x0, box.y0, 0], [box.x1, box.y0, 0], [box.x1, box.y1, 0], [box.x0, box.y1, 0]];
    return onPage(app, 'td.geomHatch', (doc, page) => addToPage(doc, page, 'td.geomHatch', { View: view.name, SubView: sub, Points: pts, Pattern: v.pattern, Spacing: num(v.spacing, 3) }));
  },
});

itemCommand('td.highlight', {
  icon: 'tdHighlight', ko: '강조 표시', en: 'Highlight', tipKo: '선택한 뷰의 한 곳을 굵은 색 테두리와 기호로 강조합니다.', tipEn: 'Marks a spot of the selected view with a bold coloured outline and a letter.',
  needs: needsView,
  fields: (app) => { const b = viewInfo(app, viewOf(app)).box; return [{ key: 'c', kind: 'string', ko: '중심 (u, v)', en: 'Centre (u, v)', value: [r2(b.x1 - (b.x1 - b.x0) / 4), r2(b.y1 - (b.y1 - b.y0) / 4)].join(', ') }, { key: 'ref', kind: 'string', ko: '기호', en: 'Reference', value: 'X' }]; },
  make: (doc, page, v, app) => {
    const view = viewOf(app); const { sub, box } = viewInfo(app, view); const c = parsePoints(v.c)[0] ?? [0, 0];
    return addToPage(doc, page, 'td.highlight', { View: view.name, SubView: sub, AnchorU: c[0], AnchorV: c[1], Width: r2(Math.max(2, (box.x1 - box.x0) / 3)), Height: r2(Math.max(2, (box.y1 - box.y0) / 3)), Reference: v.ref || 'X' });
  },
});

defineCommand('td.area', {
  icon: 'tdArea', ko: '면적 표시', en: 'Area annotation', tipKo: '3D 보기에서 고른 면의 면적을 뷰에 적습니다.', tipEn: 'Writes the area of the faces picked in the 3D view on the view.',
  enabled: (app) => app.hasDoc() && pickedRefs(app, /^Face\d+$/).length > 0,
  run: async (app) => {
    const refs = pickedRefs(app, /^Face\d+$/);
    const shown = refs.length ? viewShowing(app, refs[0].obj) : null;
    if (!shown) { report(app, 'warning', '고른 면을 보여 주는 뷰가 페이지에 없습니다.', 'No view on the page shows the picked faces.'); return null; }
    return onPage(app, 'td.area', (doc, page) => addToPage(doc, page, 'td.area', { View: shown.view.name, SubView: shown.sub, References: refs }));
  },
});

// Dimensions

for (const [id, type, icon, ko, en, tipKo, tipEn] of [
  ['td.dimAngle3Pt', 'Angle3', 'tdDimAngle3Pt', '세 점 각도 치수', '3-point angle dimension', '세 점(한쪽 다리·꼭짓점·다른 다리)으로 재는 각도', 'The angle of three points: one leg, the vertex, the other leg'],
  ['td.dimArcLength', 'ArcLength', 'tdDimArcLength', '호 길이 치수', 'Arc length dimension', '호 모서리(또는 시작·가운데·끝 세 점)의 길이', 'The length of an arc edge (or of three points: start, middle, end)'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo: `${tipKo}. 페이지 편집기에서 차례로 누르고, 3D 보기에서는 ${type === 'ArcLength' ? '호 모서리' : '꼭짓점 세 개'}를 고른 뒤 실행합니다.`, tipEn: `${tipEn}. Click them in the page editor, or pick ${type === 'ArcLength' ? 'an arc edge' : 'three vertices'} in the 3D view first.`,
    enabled: (app) => app.hasDoc() && (Boolean(pageFocus.view) || pickedRefs(app, type === 'ArcLength' ? /^Edge\d+$/ : /^Vertex\d+$/).length > 0),
    run: async (app) => {
      const refs = pickedRefs(app, type === 'ArcLength' ? /^Edge\d+$/ : /^Vertex\d+$/);
      if (pageFocus.view && !refs.length) { pageFocus.view.startTool({ kind: 'dim', type }); return null; }
      const shown = refs.length ? viewShowing(app, refs[0].obj) : null;
      if (!shown) { report(app, 'warning', '고른 객체를 보여 주는 뷰가 페이지에 없습니다.', 'No view on the page shows the picked object.'); return null; }
      return onPage(app, id, (doc, page) => addToPage(doc, page, 'td.dimension', { DimType: type, View: shown.view.name, SubView: shown.sub, References: refs, Offset: 6 }));
    },
  });
}

for (const [id, type, icon, ko, en, tipKo, tipEn] of [
  ['td.dimExtentH', 'ExtentX', 'tdDimExtentH', '가로 전체 치수', 'Horizontal extent dimension', '선택한 뷰가 보여 주는 것 전체의 가로 크기를 잽니다(모델을 따라 바뀝니다).', 'Measures the overall width of what the selected view shows (it follows the model).'],
  ['td.dimExtentV', 'ExtentY', 'tdDimExtentV', '세로 전체 치수', 'Vertical extent dimension', '선택한 뷰가 보여 주는 것 전체의 세로 크기를 잽니다(모델을 따라 바뀝니다).', 'Measures the overall height of what the selected view shows (it follows the model).'],
]) {
  itemCommand(id, {
    icon, ko, en, tipKo, tipEn, needs: needsView,
    make: (doc, page, v, app) => { const view = viewOf(app); const { sub } = viewInfo(app, view); return addToPage(doc, page, 'td.dimension', { DimType: type, View: view.name, SubView: sub, Offset: 10 }); },
  });
}

/** The vertices picked in the 3D view as one reference list per vertex, in their view's order along an axis. */
function pickedVertexRefs(app, axis) {
  const refs = pickedRefs(app, /^Vertex\d+$/).flatMap((r) => r.subs.map((s) => ({ obj: r.obj, subs: [s] })));
  if (refs.length < 2) return null;
  const shown = viewShowing(app, refs[0].obj);
  if (!shown) return null;
  const bp = baseProjection(app.result(shown.view.name), shown.sub);
  const at = (ref) => bp?.verts?.find((v) => v.obj === ref.obj && v.sub === ref.subs[0])?.uv ?? [0, 0];
  refs.sort((a, b) => at(a)[axis] - at(b)[axis]);
  return { refs, shown };
}

for (const [id, icon, ko, en, tipKo, tipEn, chain] of [
  ['td.dimChain', 'tdDimChain', '연속 치수', 'Chain dimensions', '3D 보기에서 고른 꼭짓점들 사이를 하나씩 이어 가로(또는 세로) 치수를 넣습니다.', 'Dimensions the vertices picked in the 3D view one after the other, horizontally (or vertically).', true],
  ['td.dimCoordinate', 'tdDimCoordinate', '누진 치수', 'Coordinate dimensions', '3D 보기에서 고른 첫 꼭짓점에서 나머지 각각까지의 치수를 층층이 넣습니다.', 'Dimensions every vertex picked in the 3D view from the first one, stacked.', false],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc() && pickedRefs(app, /^Vertex\d+$/).reduce((a, r) => a + r.subs.length, 0) >= 2,
    run: async (app) => {
      const v = await ask(app, ko, en, icon, [{ key: 'dir', kind: 'enum', ko: '방향', en: 'Direction', value: 'Horizontal', options: [{ value: 'Horizontal', ko: '가로', en: 'Horizontal' }, { value: 'Vertical', ko: '세로', en: 'Vertical' }] }]);
      if (!v) return null;
      const axis = v.dir === 'Vertical' ? 1 : 0;
      const got = pickedVertexRefs(app, axis);
      if (!got) { report(app, 'warning', '고른 꼭짓점을 보여 주는 뷰가 페이지에 없습니다.', 'No view on the page shows the picked vertices.'); return null; }
      const { refs, shown } = got;
      const type = axis ? 'DistanceY' : 'DistanceX';
      const made = await onPage(app, id, (doc, page) => refs.slice(1).map((r, i) => addToPage(doc, page, 'td.dimension', {
        DimType: type, View: shown.view.name, SubView: shown.sub, References: chain ? [refs[i], r] : [refs[0], r], Offset: chain ? 8 : 8 + i * 7,
      })));
      return (made ?? []).map((o) => o.name);
    },
  });
}

// Stacking

for (const [id, icon, ko, en, tipKo, tipEn, how] of [
  ['td.stackTop', 'tdStackTop', '맨 앞으로', 'Bring to front', '선택한 페이지 항목을 다른 모든 항목 위에 그립니다.', 'Draws the selected page items over every other item.', 'top'],
  ['td.stackBottom', 'tdStackBottom', '맨 뒤로', 'Send to back', '선택한 페이지 항목을 다른 모든 항목 아래에 그립니다.', 'Draws the selected page items under every other item.', 'bottom'],
  ['td.stackUp', 'tdStackUp', '한 단계 앞으로', 'Bring forward', '선택한 페이지 항목을 한 단계 위로 올립니다.', 'Moves the selected page items one step up.', 'up'],
  ['td.stackDown', 'tdStackDown', '한 단계 뒤로', 'Send backward', '선택한 페이지 항목을 한 단계 아래로 내립니다.', 'Moves the selected page items one step down.', 'down'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => hasPage(app) && (app.selectedObjects?.() ?? []).some((n) => (activePage(app)?.props.Items ?? []).includes(n)),
    run: async (app) => {
      const page = activePage(app); const names = app.selectedObjects?.() ?? [];
      let out;
      app.transact(id, (doc) => { out = restack(doc, doc.get(page.name), names, how); });
      await app.recompute?.();
      pageFocus.view?.render?.();
      return out;
    },
  });
}

// Pages

defineCommand('td.toggleFrames', {
  icon: 'tdToggleFrames', ko: '뷰 틀 켜기/끄기', en: 'Toggle view frames', tipKo: '페이지 편집기에서 뷰마다 둘레에 점선 틀을 보이거나 감춥니다(인쇄·내보내기에는 나가지 않음).', tipEn: 'Shows or hides a dashed frame round every view in the page editor (not printed or exported).',
  enabled: hasPage,
  checked: (app) => Boolean(activePage(app)?.props.ShowFrames),
  run: async (app) => {
    const page = activePage(app); const on = !page.props.ShowFrames;
    app.transact('td.toggleFrames', (doc) => doc.setProp(page.name, 'ShowFrames', on));
    await app.recompute?.();
    pageFocus.view?.render?.();
    return on;
  },
});

defineCommand('td.printAll', {
  icon: 'tdPrintAll', ko: '모든 페이지 인쇄', en: 'Print all pages', tipKo: '문서의 도면 페이지를 모두 인쇄 창에서 한꺼번에 인쇄합니다(한 장에 한 페이지).', tipEn: 'Prints every drawing page of the document at once in the print window (one page per sheet).',
  enabled: (app) => app.hasDoc() && app.doc().ofType('td.page').length > 0,
  run: async (app) => {
    await app.recompute?.();
    const { html, count } = allPagesHtml(app.doc(), { lang: app.lang?.() ?? 'en' });
    if (!count) return null;
    return app.popups?.open('print', { title: String(app.doc()?.label ?? 'Drawing'), html, setup: { orientation: 'landscape' } });
  },
});

// ───────────────────────── hole and shaft fits (ISO 286)

const FIT_SIZES = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500];
const IT = { 6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40], 7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63], 8: [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97] };
// Fundamental deviations (µm) by size range: shafts f, g (upper, negative), k, p (lower, positive).
const FUND = { f: [-6, -10, -13, -16, -20, -25, -30, -36, -43, -50, -56, -62, -68], g: [-2, -4, -5, -6, -7, -9, -10, -12, -14, -15, -17, -18, -20], k: [0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5], p: [6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68] };
export const FITS = ['H7', 'H8', 'h6', 'h7', 'g6', 'f7', 'k6', 'p6'];

/** The limits of an ISO fit for a nominal size (mm): { upper, lower } in mm (holes capital letters, shafts small). */
export function isoFit(size, fit) {
  const i = FIT_SIZES.findIndex((s) => size <= s);
  if (i < 0 || !(size > 0)) throw new Error('size out of the table (0 to 500 mm)');
  const letter = fit[0]; const it = IT[Number(fit.slice(1))][i];
  let upper; let lower;
  if (letter === 'H') { lower = 0; upper = it; } else if (letter === 'h') { upper = 0; lower = -it; } else if (letter === 'f' || letter === 'g') { upper = FUND[letter][i]; lower = upper - it; } else { lower = FUND[letter][i]; upper = lower + it; }
  return { upper: upper / 1000, lower: lower / 1000 };
}
defineCommand('td.holeShaftFit', {
  icon: 'tdHoleShaftFit', ko: '구멍·축 끼워맞춤', en: 'Hole / shaft fit', tipKo: '선택한 치수에 ISO 끼워맞춤(H7, g6 …)을 골라 위·아래 공차를 채우고 기호를 붙입니다.', tipEn: 'Gives the selected dimension an ISO fit (H7, g6 …): fills its upper and lower tolerances and adds the symbol.',
  enabled: (app) => app.hasDoc() && (app.selectedObjects?.() ?? []).some((n) => app.doc().get(n)?.type === 'td.dimension'),
  run: async (app) => {
    const dim = (app.selectedObjects?.() ?? []).find((n) => app.doc().get(n)?.type === 'td.dimension');
    const v = await app.form({ ko: '구멍·축 끼워맞춤', en: 'Hole / shaft fit', icon: 'tdHoleShaftFit', fields: [{ key: 'fit', ko: '끼워맞춤', en: 'Fit', kind: 'enum', value: 'H7', options: FITS }] });
    if (!v) return null;
    const size = Math.abs(Number(app.result(dim)?.value ?? 0));
    let lim;
    try { lim = isoFit(size, v.fit); } catch (error) { app.notify?.('error', error.message); return null; }
    app.transact('td.holeShaftFit', () => { const d = app.doc(); d.setProp(dim, 'TolerancePlus', lim.upper); d.setProp(dim, 'ToleranceMinus', lim.lower); d.setProp(dim, 'Suffix', ` ${v.fit}`); });
    await app.recompute?.();
    return lim;
  },
});

// ───────────────────────── toolbars and menus

const wb = WORKBENCHES.get('techdraw');
if (wb && !wb.parityAdded) {
  wb.parityAdded = true;
  const bar = (id) => wb.toolbars.find((t) => t.id === id);
  bar('td.pages')?.items.push('td.toggleFrames', 'td.printAll');
  bar('td.views')?.items.push({ flyout: ['td.activeView', 'td.brokenView', 'td.complexSection', 'td.clip'], icon: 'tdBrokenView', ko: '특수 뷰', en: 'Special views' }, { flyout: ['td.draftView', 'td.archView', 'td.sheetView', 'td.image', 'td.svgSymbol'], icon: 'tdDraftView', ko: '다른 뷰', en: 'Other views' });
  bar('td.dimensions')?.items.push({ flyout: ['td.dimAngle3Pt', 'td.dimArcLength', 'td.dimExtentH', 'td.dimExtentV', 'td.dimChain', 'td.dimCoordinate', 'td.holeShaftFit'], icon: 'tdDimChain', ko: '더 많은 치수', en: 'More dimensions' });
  bar('td.annotations')?.items.push('td.richText', 'td.gdt', { flyout: ['td.cosVertex', 'td.midVertices', 'td.quadVertices', 'td.cosLine', 'td.cosCircle', 'td.cosArc', 'td.centerLine2Pt'], icon: 'tdCosmeticLine', ko: '보조 도형', en: 'Cosmetic geometry' }, { flyout: ['td.threadHole', 'td.threadBolt', 'td.geomHatch', 'td.highlight', 'td.area'], icon: 'tdGeomHatch', ko: '표시', en: 'Marks' });
  wb.toolbars.push({ id: 'td.stacking', ko: '겹침 순서', en: 'Stacking', items: [{ flyout: ['td.stackTop', 'td.stackUp', 'td.stackDown', 'td.stackBottom'], icon: 'tdStackTop', ko: '겹침 순서', en: 'Stacking order' }] });
  const menu = wb.menus.find((m) => m.id === 'techdraw');
  if (menu) {
    const sub = (en) => menu.items.find((i) => i.sub?.en === en)?.sub;
    sub('Views')?.items.push('-', 'td.activeView', 'td.brokenView', 'td.complexSection', 'td.clip', '-', 'td.draftView', 'td.archView', 'td.sheetView', 'td.image', 'td.svgSymbol');
    sub('Dimensions')?.items.push('-', 'td.dimAngle3Pt', 'td.dimArcLength', 'td.dimExtentH', 'td.dimExtentV', 'td.dimChain', 'td.dimCoordinate', 'td.holeShaftFit');
    sub('Annotations')?.items.push('-', 'td.richText', 'td.gdt', '-', 'td.cosVertex', 'td.midVertices', 'td.quadVertices', 'td.cosLine', 'td.cosCircle', 'td.cosArc', 'td.centerLine2Pt', '-', 'td.threadHole', 'td.threadBolt', 'td.geomHatch', 'td.highlight', 'td.area');
    const at = menu.items.indexOf('td.print');
    menu.items.splice(at + 1, 0, 'td.printAll', '-', { sub: { ko: '겹침 순서', en: 'Stacking', icon: 'tdStackTop', items: ['td.stackTop', 'td.stackUp', 'td.stackDown', 'td.stackBottom'] } }, 'td.toggleFrames');
  }
}

export const TECHDRAW_MORE_LOADED = true;
