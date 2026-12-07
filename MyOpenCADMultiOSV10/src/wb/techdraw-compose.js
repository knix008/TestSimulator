// A technical drawing page as plain primitives in page millimetres (origin top-left, y down) and the writers that turn
// them into SVG, DXF and a vector PDF. The page editor (src/ui/page-view.js) draws the same SVG, so what is on
// screen is what is exported and printed.
//
// Primitives: { t: 'line', pts, w, color, dash, layer, owner, closed }  { t: 'circle', c, r, w, color, dash, layer, owner }
//             { t: 'fill', pts, color, layer, owner }  { t: 'text', p, text, size, anchor, rot, color, layer, owner, bold }
// dash: null | 'hidden' | 'center' | 'phantom'. rot: degrees, counter-clockwise on the page.
import { hatchSegments } from '../cad/drawing.js';
import { textWidth, DRAWING_FONT } from '../cad/text-metrics.js';
import { writeDxf } from '../io/draft-formats.js';
import {
  pageSize, scaleText, viewTransform, STANDARD_SCALES, sub2, add2, unit2, perp2, dist2, lineIntersection, formatValue, clipSegmentCircle,
  clipSegmentConvex,
} from './techdraw-geom.js';
import { groupCells, ITEM_TYPES, VIEW_TYPES } from './techdraw-types.js';

export const LINE = { visible: 0.5, hidden: 0.3, thin: 0.25, hatch: 0.18, frame: 0.7, cut: 0.7 };
export const DASHES = { hidden: [3, 1.5], center: [10, 1.5, 2, 1.5], phantom: [10, 1.5, 2, 1.5, 2, 1.5] };
const ARROW = 3; const ARROW_W = 0.9;
const LABEL_SIZE = 3.5;

const L10N = {
  title: ['제목', 'Title'], number: ['도면 번호', 'Drawing no.'], company: ['회사', 'Company'], author: ['작성', 'Drawn'], checker: ['검토', 'Checked'],
  date: ['날짜', 'Date'], scale: ['축척', 'Scale'], rev: ['개정', 'Rev.'], material: ['재료', 'Material'], sheet: ['장', 'Sheet'], paper: ['용지', 'Paper'],
  section: ['단면', 'SECTION'], detail: ['상세', 'DETAIL'], item: ['번호', 'Item'], name: ['이름', 'Name'], qty: ['수량', 'Qty'], projection: ['투상', 'Proj.'],
};
const tr = (lang, key) => L10N[key]?.[lang === 'ko' ? 0 : 1] ?? key;

/**
 * Extensions (techdraw-more.js): drawers of more item types, (prims, obj, result, ctx) with ctx { doc, page, frames, W, H,
 * lang, handles, editPoints }, and hooks run over the finished page, (prims, ctx) with ctx.items as well.
 */
export const ITEM_DRAWERS = new Map();
export const PAGE_HOOKS = [];

/** The page objects' items that still exist and belong on a page. */
export const pageItems = (doc, page) => (page?.props.Items ?? []).map((n) => doc.get(n)).filter((o) => o && ITEM_TYPES.has(o.type));

// ───────────────────────── frames (where each view sits on the page)

function boxSize(box, s) { return [(box.x1 - box.x0) * s, (box.y1 - box.y0) * s]; }

function autoScale(sizeAt1, W, H, share = 0.4) {
  const [w, h] = sizeAt1;
  for (const s of STANDARD_SCALES) if (w * s <= W * share && h * s <= H * share) return s;
  return STANDARD_SCALES[STANDARD_SCALES.length - 1];
}

/** The scale a view uses (Page / Custom / Automatic). */
function viewScale(obj, page, sizeAt1, W, H) {
  const t = obj.props.ScaleType;
  if (t === 'Custom') return Number(obj.props.Scale) > 0 ? Number(obj.props.Scale) : 1;
  if (t === 'Automatic') return autoScale(sizeAt1, W, H);
  return Number(page.props.Scale) > 0 ? Number(page.props.Scale) : 1;
}

/** Cell centres of a projection group at scale s: { [name]: [dx, dy] } (page mm, y down) around the front view. */
export function groupLayout(views, cells, s, gap) {
  const colW = new Map(); const rowH = new Map();
  for (const [name, p] of Object.entries(views)) {
    const [c, r] = cells[name] ?? [0, 0]; const [w, h] = boxSize(p.box, s);
    colW.set(c, Math.max(colW.get(c) ?? 0, w)); rowH.set(r, Math.max(rowH.get(r) ?? 0, h));
  }
  const centre = (sizes, k) => {
    if (k === 0) return 0;
    const step = Math.sign(k); let at = 0;
    for (let i = 0; i !== k; i += step) at += step * ((sizes.get(i) ?? 0) / 2 + gap + (sizes.get(i + step) ?? 0) / 2);
    return at;
  };
  const out = {};
  for (const name of Object.keys(views)) { const [c, r] = cells[name] ?? [0, 0]; out[name] = [centre(colW, c), -centre(rowH, r)]; }
  return out;
}

/** Every view frame of a page: Map 'name|sub' → { name, sub, obj, proj, T, scale }. */
export function pageFrames(doc, page) {
  const [W, H] = pageSize(page.props.Paper, page.props.Orientation);
  const frames = new Map();
  const items = pageItems(doc, page);
  const anchorOf = (o) => [Number(o.props.X) || 0, H - (Number(o.props.Y) || 0)];
  const add = (o, sub, proj, scale, anchor, rotation = 0) => frames.set(`${o.name}|${sub}`, { name: o.name, sub, obj: o, proj, scale, T: viewTransform({ anchor, center: proj.center, scale, rotation }) });
  const order = ['td.view', 'td.projGroup', 'td.section', 'td.detail'];
  for (const t of VIEW_TYPES) if (!order.includes(t)) order.push(t);
  for (const type of order) {
    for (const o of items.filter((x) => x.type === type)) {
      const views = doc.results.get(o.name)?.td?.views;
      if (!views) continue;
      if (type === 'td.projGroup') {
        const s0 = (() => {
          // Automatic: the whole group's size at scale 1.
          const lay = groupLayout(views, groupCells(groupType(o, page)), 1, 0);
          let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
          for (const [n, [dx, dy]] of Object.entries(lay)) { const [w, h] = boxSize(views[n].box, 1); x0 = Math.min(x0, dx - w / 2); x1 = Math.max(x1, dx + w / 2); y0 = Math.min(y0, dy - h / 2); y1 = Math.max(y1, dy + h / 2); }
          return viewScale(o, page, [x1 - x0, y1 - y0], W, H * 1.4);
        })();
        const cells = groupCells(groupType(o, page));
        const lay = groupLayout(views, cells, s0, Number(o.props.Spacing) || 0);
        const [ax, ay] = anchorOf(o);
        for (const [n, p] of Object.entries(views)) {
          const off = subOffset(o.props.SubOffsets, n, cells[n]);
          add(o, n, p, s0, [ax + lay[n][0] + off[0], ay + lay[n][1] + off[1]]);
        }
      } else if (type === 'td.detail') {
        const base = [...frames.values()].find((f) => f.name === o.props.BaseView && (!o.props.BaseSub || f.sub === o.props.BaseSub));
        const s = (base?.scale ?? (Number(page.props.Scale) || 1)) * (Number(o.props.ScaleFactor) || 2);
        add(o, 'Main', views.Main, s, anchorOf(o));
      } else {
        const p = views.Main;
        add(o, 'Main', p, viewScale(o, page, boxSize(p.box, 1), W, H), anchorOf(o), Number(o.props.Rotation) || 0);
      }
    }
  }
  // Lone views locked in line with another view follow its X (vertical lock) or Y (horizontal lock).
  for (let pass = 0; pass < 3; pass++) {
    for (const [key, f] of frames) {
      const mode = f.obj.props.AlignMode;
      if (!f.obj.props.AlignTo || (mode !== 'Horizontal' && mode !== 'Vertical') || f.obj.type === 'td.projGroup') continue;
      const b = frameOf(frames, f.obj.props.AlignTo, doc.get(f.obj.props.AlignTo)?.type === 'td.projGroup' ? 'Front' : '');
      if (!b || b.name === f.name) continue;
      const anchor = mode === 'Horizontal' ? [f.T.anchor[0], b.T.anchor[1]] : [b.T.anchor[0], f.T.anchor[1]];
      if (Math.abs(anchor[0] - f.T.anchor[0]) < 1e-9 && Math.abs(anchor[1] - f.T.anchor[1]) < 1e-9) continue;
      frames.set(key, { ...f, T: viewTransform({ anchor, center: f.proj.center, scale: f.scale, rotation: f.T.rotation }) });
    }
  }
  return frames;
}

/**
 * How far a projection group's sub-view is moved from its place (page mm, y down), kept on its projection line: views
 * beside the front move only across, views above or below only up and down (the isometric view anywhere).
 */
export function subOffset(offsets, name, cell = [0, 0]) {
  const v = offsets?.[name];
  if (!Array.isArray(v) || name === 'Front') return [0, 0];
  const dx = Number(v[0]) || 0; const dy = Number(v[1]) || 0;
  const [c, r] = cell ?? [0, 0];
  if (r === 0 && c !== 0) return [dx, 0];
  if (c === 0 && r !== 0) return [0, dy];
  return [dx, dy];
}

const groupType = (o, page) => (o.props.ProjectionType === 'Page' ? page.props.ProjectionType : o.props.ProjectionType);

/** A view frame by name and sub-view ('' = its first). */
export function frameOf(frames, name, sub = '') {
  if (!name) return null;
  return frames.get(`${name}|${sub}`) ?? [...frames.values()].find((f) => f.name === name) ?? null;
}

// ───────────────────────── primitives helpers

function arrowHead(tip, dir, color, owner, layer = 'DIMENSIONS') {
  const d = unit2(dir); const n = perp2(d);
  const back = add2(tip, d, -ARROW);
  return { t: 'fill', pts: [tip, add2(back, n, ARROW_W / 2), add2(back, n, -ARROW_W / 2)], color, owner, layer };
}

/** Text rotation for a direction, kept readable (−90° < angle ≤ 90°). */
function readableAngle(d) {
  let a = (Math.atan2(-d[1], d[0]) * 180) / Math.PI;
  if (a > 90.001) a -= 180; else if (a <= -90) a += 180;
  return a;
}

/** The page offset of text above a line at angle (deg, ccw) by gap. */
const above = (a, gap) => { const r = (a * Math.PI) / 180; return [-Math.sin(r) * gap, -Math.cos(r) * gap]; };

function dimText(obj, value, type) {
  const p = obj.props;
  if (p.Override) return p.Override;
  const auto = type === 'Radius' ? 'R' : type === 'Diameter' ? '⌀' : '';
  let s = `${p.Prefix || auto}${formatValue(value, p.Decimals)}${type === 'Angle' ? '°' : ''}${p.Suffix ?? ''}`;
  const tp = Number(p.TolerancePlus) || 0; const tm = Number(p.ToleranceMinus) || 0;
  if (tp || tm) s += Math.abs(tp - Math.abs(tm)) < 1e-12 && tp > 0 && tm <= 0 ? ` ±${formatValue(tp, p.Decimals)}` : ` +${formatValue(tp, p.Decimals)}/${formatValue(tm, p.Decimals)}`;
  return s;
}

// ───────────────────────── the page

/**
 * Everything on a page: { width, height, prims, boxes: Map owner → box, handles: Map owner → drag info, frames }.
 * Objects without a result yet (or with an error) are skipped; `errors` lists them.
 */
export function composePage(doc, pageName, { lang = 'en' } = {}) {
  const page = doc.get(pageName);
  if (!page || page.type !== 'td.page') throw new Error(`no page ${pageName}`);
  const [W, H] = pageSize(page.props.Paper, page.props.Orientation);
  const prims = [];
  const handles = new Map();
  const editPoints = new Map();
  const errors = [];
  const frames = pageFrames(doc, page);
  const items = pageItems(doc, page);
  for (const o of items) { const r = doc.results.get(o.name); if (r?.error) errors.push({ name: o.name, message: r.error }); }

  template(prims, page, W, H, lang);

  // Views
  for (const f of frames.values()) drawView(prims, f, lang);
  // Cutting lines and detail circles on the base views
  for (const o of items) {
    const r = doc.results.get(o.name)?.td;
    if (!r) continue;
    if (o.type === 'td.section' && o.props.ShowCutLine) {
      const bf = frameOf(frames, r.base, o.props.BaseSub);
      if (bf) cutLine(prims, bf, r.plane, o);
    }
    if (o.type === 'td.detail') {
      const bf = frameOf(frames, r.base, o.props.BaseSub);
      const c = r.views?.Main?.circle; const bound = r.views?.Main?.boundary;
      if (bf && c) {
        const cp = bf.T.toPage(c.c); const rp = c.r * bf.scale;
        prims.push({ t: 'circle', c: cp, r: rp, w: LINE.thin, color: '#000000', dash: 'phantom', layer: 'ANNOTATION', owner: o.name });
        prims.push({ t: 'text', p: [cp[0] + rp * 0.75 + 1, cp[1] - rp * 0.75 - 1], text: String(o.props.Reference ?? ''), size: LABEL_SIZE + 1, anchor: 'start', rot: 0, color: '#000000', layer: 'ANNOTATION', owner: o.name, bold: true });
      } else if (bf && bound?.poly) {
        const pts = bound.poly.map(bf.T.toPage);
        prims.push({ t: 'line', pts, closed: true, w: LINE.thin, color: '#000000', dash: 'phantom', layer: 'ANNOTATION', owner: o.name });
        const corner = pts.reduce((best, p) => (p[0] - p[1] > best[0] - best[1] ? p : best), pts[0]); // the top-right corner on the page
        prims.push({ t: 'text', p: [corner[0] + 1, corner[1] - 1], text: String(o.props.Reference ?? ''), size: LABEL_SIZE + 1, anchor: 'start', rot: 0, color: '#000000', layer: 'ANNOTATION', owner: o.name, bold: true });
      }
    }
  }
  // Dimensions and annotations
  for (const o of items) {
    const r = doc.results.get(o.name)?.td;
    if (!r) continue;
    try {
      switch (o.type) {
        case 'td.dimension': drawDimension(prims, handles, o, r, frames, page, H); break;
        case 'td.text': drawText(prims, o, H); break;
        case 'td.balloon': drawBalloon(prims, o, frames, H); break;
        case 'td.leader': drawLeader(prims, o, frames, H); editPoints.set(o.name, { kind: 'leader', pts: leaderPagePoints(o, frames, H) }); break;
        case 'td.centerLine': { drawCenterLine(prims, o, r, frames); const pts = centerPagePoints(o, r, frames); if (pts) editPoints.set(o.name, { kind: 'center', pts }); break; }
        case 'td.hatch': drawHatch(prims, o, r, frames); break;
        case 'td.symbol': drawSymbol(prims, o, frames, H); break;
        case 'td.bom': drawBom(prims, doc, page, o, H, lang); break;
        default: ITEM_DRAWERS.get(o.type)?.(prims, o, r, { doc, page, frames, W, H, lang, handles, editPoints }); break;
      }
    } catch (error) { errors.push({ name: o.name, message: error.message }); }
  }
  for (const hook of PAGE_HOOKS) {
    try { hook(prims, { doc, page, frames, items, W, H, lang, handles, editPoints }); } catch (error) { errors.push({ name: page.name, message: error.message }); }
  }
  return { width: W, height: H, prims, boxes: ownerBoxes(prims), handles, editPoints, frames, errors, page: page.name };
}

function drawView(prims, f, lang) {
  const { obj, proj, T, scale } = f;
  const owner = obj.name; const color = '#000000';
  const hiddenOn = Boolean(obj.props.HardHidden);
  if (hiddenOn) for (const pl of proj.hidden) prims.push({ t: 'line', pts: pl.map(T.toPage), w: LINE.hidden, color, dash: 'hidden', layer: 'HIDDEN', owner });
  for (const pl of proj.visible) prims.push({ t: 'line', pts: pl.map(T.toPage), w: LINE.visible, color, dash: null, layer: 'VISIBLE', owner });
  // Section hatching (also in a detail of a section, clipped to its circle).
  if (proj.cut?.length && obj.type !== 'td.view' && obj.type !== 'td.projGroup') {
    const tris = proj.cut.map((t) => { const a = T.toPage([t[0], t[1]]); const b = T.toPage([t[2], t[3]]); const c = T.toPage([t[4], t[5]]); return [...a, ...b, ...c]; });
    const base = obj.type === 'td.section' ? obj : null;
    const segs = hatchSegments(tris, Number(base?.props.HatchSpacing) || 2.5, Number(base?.props.HatchAngle) || 45);
    const circle = proj.circle ? { c: T.toPage(proj.circle.c), r: proj.circle.r * scale } : null;
    // The page polygon of a rectangular boundary, counter-clockwise on the page (y down flips the view's order).
    const poly = !circle && proj.boundary?.poly ? proj.boundary.poly.map(T.toPage).reverse() : null;
    for (const [x0, y0, x1, y1] of segs) {
      const seg = circle ? clipSegmentCircle([x0, y0], [x1, y1], circle.c, circle.r) : poly ? clipSegmentConvex([x0, y0], [x1, y1], poly) : [[x0, y0], [x1, y1]];
      if (seg) prims.push({ t: 'line', pts: seg, w: LINE.hatch, color, dash: null, layer: 'HATCH', owner });
    }
  }
  if (obj.props.CenterMarks) {
    const seen = new Set();
    for (const ci of proj.circles ?? []) {
      const key = `${Math.round(ci.c[0] * 100)}|${Math.round(ci.c[1] * 100)}|${Math.round(ci.r * 100)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      centerMark(prims, T.toPage(ci.c), ci.r * scale, 2, color, owner);
    }
  }
  if (proj.circle) prims.push({ t: 'circle', c: T.toPage(proj.circle.c), r: proj.circle.r * scale, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
  else if (proj.boundary?.poly) prims.push({ t: 'line', pts: proj.boundary.poly.map(T.toPage), closed: true, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
  // Caption under the view
  const ys = [...proj.visible, ...proj.hidden].flat().map((p) => T.toPage(p)[1]);
  const bottom = ys.length ? Math.max(...ys) : T.anchor[1];
  let caption = String(obj.props.Caption ?? '');
  if (obj.type === 'td.section') caption = `${tr(lang, 'section')} ${obj.props.SectionLabel}-${obj.props.SectionLabel}`;
  if (obj.type === 'td.detail') caption = `${tr(lang, 'detail')} ${obj.props.Reference} (${scaleText(scale)})`;
  if (obj.type === 'td.projGroup' && f.sub !== 'Front') caption = '';
  if (caption) prims.push({ t: 'text', p: [T.anchor[0], bottom + LABEL_SIZE + 4], text: caption, size: LABEL_SIZE, anchor: 'middle', rot: 0, color, layer: 'ANNOTATION', owner, bold: obj.type !== 'td.view' });
}

function centerMark(prims, c, r, ext, color, owner) {
  const L = r + ext;
  prims.push({ t: 'line', pts: [[c[0] - L, c[1]], [c[0] + L, c[1]]], w: LINE.thin, color, dash: 'center', layer: 'CENTER', owner });
  prims.push({ t: 'line', pts: [[c[0], c[1] - L], [c[0], c[1] + L]], w: LINE.thin, color, dash: 'center', layer: 'CENTER', owner });
}

/** A section's cutting line on its base view: chain line, thick ends, arrows (viewing direction) and letters. */
function cutLine(prims, bf, plane, o) {
  const b = bf.proj.basis; const n = plane.normal;
  const lineDir = [n[1] * b.dir[2] - n[2] * b.dir[1], n[2] * b.dir[0] - n[0] * b.dir[2], n[0] * b.dir[1] - n[1] * b.dir[0]];
  const dUV = [lineDir[0] * b.x[0] + lineDir[1] * b.x[1] + lineDir[2] * b.x[2], lineDir[0] * b.y[0] + lineDir[1] * b.y[1] + lineDir[2] * b.y[2]];
  const pUV = [plane.point[0] * b.x[0] + plane.point[1] * b.x[1] + plane.point[2] * b.x[2], plane.point[0] * b.y[0] + plane.point[1] * b.y[1] + plane.point[2] * b.y[2]];
  const look = [-(n[0] * b.x[0] + n[1] * b.x[1] + n[2] * b.x[2]), -(n[0] * b.y[0] + n[1] * b.y[1] + n[2] * b.y[2])];
  const box = bf.proj.box;
  // Project the box onto the line to find how far it reaches.
  const d = unit2(dUV);
  const t = [[box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1]].map((p) => (p[0] - pUV[0]) * d[0] + (p[1] - pUV[1]) * d[1]);
  const t0 = Math.min(...t) - 3 / bf.scale; const t1 = Math.max(...t) + 3 / bf.scale;
  const A = bf.T.toPage(add2(pUV, d, t0)); const B = bf.T.toPage(add2(pUV, d, t1));
  const color = '#000000'; const owner = o.name;
  prims.push({ t: 'line', pts: [A, B], w: LINE.thin, color, dash: 'center', layer: 'CENTER', owner });
  const dir = unit2(sub2(B, A));
  const lookP = unit2(bf.T.dirToPage(look));
  for (const [end, sgn] of [[A, 1], [B, -1]]) {
    const inner = add2(end, dir, sgn * 6);
    prims.push({ t: 'line', pts: [end, inner], w: LINE.cut, color, dash: null, layer: 'ANNOTATION', owner });
    const mid = add2(end, dir, sgn * 2);
    const from = add2(mid, lookP, 0); const to = add2(mid, lookP, 8);
    prims.push({ t: 'line', pts: [from, to], w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
    prims.push(arrowHead(to, lookP, color, owner, 'ANNOTATION'));
    const label = add2(add2(end, dir, -sgn * 3), lookP, 4);
    prims.push({ t: 'text', p: [label[0], label[1] + LABEL_SIZE / 2], text: String(o.props.SectionLabel ?? ''), size: LABEL_SIZE + 1, anchor: 'middle', rot: 0, color, layer: 'ANNOTATION', owner, bold: true });
  }
}

// ───────────────────────── dimensions

function drawDimension(prims, handles, o, r, frames, page, H) {
  const color = o.props.Color ?? '#000000'; const owner = o.name; const size = Number(o.props.FontSize) || 3.5;
  // Extents draw as horizontal / vertical distances, a three-point angle as an angle.
  const type0 = r.type ?? o.props.DimType; const off = Number(o.props.Offset) || 0;
  const type = { ExtentX: 'DistanceX', ExtentY: 'DistanceY', Angle3: 'Angle' }[type0] ?? type0;
  let toPage; let value = r.value;
  if (r.free) {
    toPage = (p) => [p[0], H - p[1]];
    const pScale = Number(page.props.Scale) || 1;
    const [a, b] = r.points.map(toPage);
    value = (type === 'DistanceX' ? Math.abs(b[0] - a[0]) : type === 'DistanceY' ? Math.abs(b[1] - a[1]) : dist2(a, b)) / pScale;
    if (type === 'Radius' || type === 'Diameter') value = (dist2(a, b) / pScale) * (type === 'Diameter' ? 2 : 1);
  } else {
    const f = frameOf(frames, o.props.View, o.props.SubView);
    if (!f) return;
    toPage = f.T.toPage;
    if (r.circle) r = { ...r, circlePage: { c: toPage(r.circle.c), r: r.circle.r * f.scale } };
  }
  // A chamfer dimension: its length × the chamfer's angle (techdraw-gaps.js).
  const text = dimText(o, value, type) + (r.chamfer != null && !o.props.Override ? ` × ${formatValue(r.chamfer, 0)}°` : '');
  if (type === 'ArcLength' && r.arc) {
    // An arc parallel to the measured one, arrows at its ends, the value with an arc mark over it.
    const f = frameOf(frames, o.props.View, o.props.SubView);
    const c = toPage(r.arc.c); const rad = r.arc.r * (f?.scale ?? 1) + Math.max(off, 2);
    const pts = Array.from({ length: 33 }, (_, i) => { const a = r.arc.start + (r.arc.span * i) / 32; const q = toPage([r.arc.c[0] + Math.cos(a), r.arc.c[1] + Math.sin(a)]); const d = unit2(sub2(q, c)); return add2(c, d, rad); });
    prims.push({ t: 'line', pts, w: LINE.thin, color, dash: null, layer: 'DIMENSIONS', owner });
    for (const end of r.points) { const e = toPage(end); prims.push({ t: 'line', pts: [add2(e, unit2(sub2(e, c)), 1), add2(c, unit2(sub2(e, c)), rad + 2)], w: LINE.thin, color, dash: null, layer: 'DIMENSIONS', owner }); }
    prims.push(arrowHead(pts[0], sub2(pts[0], pts[1]), color, owner)); prims.push(arrowHead(pts[32], sub2(pts[32], pts[31]), color, owner));
    const mid = pts[16]; const out = unit2(sub2(mid, c)); const tp = add2(mid, out, size);
    const tw0 = textWidth(text, size);
    prims.push({ t: 'text', p: [tp[0], tp[1] + size / 3], text, size, anchor: 'middle', rot: 0, color, layer: 'DIMENSIONS', owner });
    prims.push({ t: 'line', pts: Array.from({ length: 9 }, (_, i) => { const a = Math.PI * (i / 8); return [tp[0] - (tw0 / 2) * Math.cos(a), tp[1] - size * 0.8 - (size * 0.35) * Math.sin(a)]; }), w: LINE.thin, color, dash: null, layer: 'DIMENSIONS', owner });
    return;
  }
  const tw = textWidth(text, size);
  const line = (pts, w = LINE.thin) => prims.push({ t: 'line', pts, w, color, dash: null, layer: 'DIMENSIONS', owner });
  const label = (p, rot) => prims.push({ t: 'text', p, text, size, anchor: 'middle', rot, color, layer: 'DIMENSIONS', owner });

  if (type === 'Radius' || type === 'Diameter') {
    const c = r.circlePage?.c ?? toPage(r.points[0]);
    const rad = r.circlePage?.r ?? (r.free ? dist2(toPage(r.points[0]), toPage(r.points[1])) : 0);
    const ang = ((Number(o.props.TextAngle ?? 45)) * Math.PI) / 180;
    const d = [Math.cos(ang), -Math.sin(ang)];
    const edge = add2(c, d, rad); const end = add2(c, d, rad + Math.max(off, 2));
    const shelf = add2(end, [d[0] >= 0 ? 1 : -1, 0], tw + 2);
    if (type === 'Radius') { line([c, end, shelf]); prims.push(arrowHead(edge, d, color, owner)); } else {
      const opp = add2(c, d, -rad);
      line([opp, end, shelf]); prims.push(arrowHead(edge, d, color, owner)); prims.push(arrowHead(opp, [-d[0], -d[1]], color, owner));
    }
    label([(end[0] + shelf[0]) / 2, end[1] - 1], 0);
    if (r.warning) warningMark(prims, [shelf[0] + (d[0] >= 0 ? 3 : -3), end[1] - 2], owner, r.warning);
    handles.set(owner, { kind: 'radius', c, r: rad });
    return;
  }
  if (type === 'Angle') {
    const P = r.points.map(toPage);
    const v = lineIntersection(P[0], P[1], P[2], P[3]) ?? [(P[0][0] + P[2][0]) / 2, (P[0][1] + P[2][1]) / 2];
    const far = (a, b) => (dist2(v, a) > dist2(v, b) ? a : b);
    const d1 = unit2(sub2(far(P[0], P[1]), v)); const d2 = unit2(sub2(far(P[2], P[3]), v));
    const rad = Math.max(3, off);
    let a1 = Math.atan2(d1[1], d1[0]); let a2 = Math.atan2(d2[1], d2[0]);
    let da = a2 - a1; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const pts = Array.from({ length: 25 }, (_, i) => { const a = a1 + (da * i) / 24; return [v[0] + rad * Math.cos(a), v[1] + rad * Math.sin(a)]; });
    line(pts);
    // Extension lines when the arc is past the lines' ends.
    for (const [dd, a, b] of [[d1, P[0], P[1]], [d2, P[2], P[3]]]) { const reach = Math.max(dist2(v, a), dist2(v, b)); if (rad > reach) line([add2(v, dd, reach + 1), add2(v, dd, rad + 2)]); }
    const t1 = [-Math.sin(a1), Math.cos(a1)].map((x) => x * Math.sign(da)); const t2 = [-Math.sin(a2), Math.cos(a2)].map((x) => x * Math.sign(da));
    prims.push(arrowHead(pts[0], [-t1[0], -t1[1]], color, owner)); prims.push(arrowHead(pts[24], t2, color, owner));
    const am = a1 + da / 2; const tp = [v[0] + (rad + 2 + size / 2) * Math.cos(am), v[1] + (rad + 2 + size / 2) * Math.sin(am) + size / 2];
    label(tp, 0);
    handles.set(owner, { kind: 'angle', v });
    return;
  }
  // Linear: Distance (aligned), DistanceX (horizontal), DistanceY (vertical)
  const [a, b] = r.points.map(toPage);
  let n; let la; let lb;
  if (type === 'DistanceX') {
    const y = Math.min(a[1], b[1]) - off; n = [0, -1];
    la = [a[0], y]; lb = [b[0], y];
    line([[a[0], a[1] - Math.sign(a[1] - y || 1) * 1], [a[0], y - Math.sign(a[1] - y || 1) * 2]]);
    line([[b[0], b[1] - Math.sign(b[1] - y || 1) * 1], [b[0], y - Math.sign(b[1] - y || 1) * 2]]);
    handles.set(owner, { kind: 'x', ref: Math.min(a[1], b[1]) });
  } else if (type === 'DistanceY') {
    const x = Math.max(a[0], b[0]) + off; n = [1, 0];
    la = [x, a[1]]; lb = [x, b[1]];
    line([[a[0] + Math.sign(x - a[0] || 1) * 1, a[1]], [x + Math.sign(x - a[0] || 1) * 2, a[1]]]);
    line([[b[0] + Math.sign(x - b[0] || 1) * 1, b[1]], [x + Math.sign(x - b[0] || 1) * 2, b[1]]]);
    handles.set(owner, { kind: 'y', ref: Math.max(a[0], b[0]) });
  } else {
    const d = unit2(sub2(b, a)); n = perp2(d);
    if (n[1] > 1e-9 || (Math.abs(n[1]) <= 1e-9 && n[0] < 0)) n = [-n[0], -n[1]]; // positive offsets go up (or right)
    la = add2(a, n, off); lb = add2(b, n, off);
    const s = Math.sign(off || 1);
    line([add2(a, n, s * 1), add2(a, n, off + s * 2)]); line([add2(b, n, s * 1), add2(b, n, off + s * 2)]);
    handles.set(owner, { kind: 'aligned', a, n });
  }
  const dl = sub2(lb, la); const L = Math.hypot(dl[0], dl[1]);
  const u = unit2(dl);
  if (L > 2 * ARROW + 1) { line([la, lb]); prims.push(arrowHead(la, [-u[0], -u[1]], color, owner)); prims.push(arrowHead(lb, u, color, owner)); } else {
    // Short: arrows outside, pointing in.
    line([add2(la, u, -ARROW - 4), add2(lb, u, ARROW + 4)]); prims.push(arrowHead(la, u, color, owner)); prims.push(arrowHead(lb, [-u[0], -u[1]], color, owner));
  }
  const rot = readableAngle(u);
  const mid = [(la[0] + lb[0]) / 2, (la[1] + lb[1]) / 2];
  const lift = above(rot, 1);
  label(add2(mid, lift), rot);
  if (r.warning) warningMark(prims, add2(add2(mid, lift), above(rot, size + 2)), owner, r.warning);
}

/**
 * A red warning sign next to a dimension that lost its reference (a section's cut edge that is gone). It is shown in
 * the page editor only (screen: true): the writers leave it out.
 */
function warningMark(prims, at, owner, message) {
  const k = 2.2; const color = '#d32f2f';
  prims.push({ t: 'line', pts: [[at[0], at[1] - k], [at[0] + k, at[1] + k * 0.8], [at[0] - k, at[1] + k * 0.8]], closed: true, w: 0.35, color, dash: null, layer: 'ANNOTATION', owner, screen: true });
  prims.push({ t: 'text', p: [at[0], at[1] + k * 0.65], text: '!', size: 2.4, anchor: 'middle', rot: 0, color, layer: 'ANNOTATION', owner, bold: true, screen: true, title: message });
}

/** The Offset (or TextAngle) a dimension gets when its line is dragged to page point p. */
export function dimOffsetFor(handle, p) {
  if (!handle) return null;
  if (handle.kind === 'aligned') return { Offset: (p[0] - handle.a[0]) * handle.n[0] + (p[1] - handle.a[1]) * handle.n[1] };
  if (handle.kind === 'x') return { Offset: handle.ref - p[1] };
  if (handle.kind === 'y') return { Offset: p[0] - handle.ref };
  if (handle.kind === 'radius') { const d = sub2(p, handle.c); return { TextAngle: (Math.atan2(-d[1], d[0]) * 180) / Math.PI, Offset: Math.max(2, Math.hypot(d[0], d[1]) - handle.r) }; }
  if (handle.kind === 'angle') return { Offset: Math.max(3, dist2(p, handle.v)) };
  return null;
}

// ───────────────────────── annotations

function targetPoint(o, frames, H) {
  const t = o.props.Target ?? [0, 0, 0];
  if (o.props.View) { const f = frameOf(frames, o.props.View, o.props.SubView); if (f) return f.T.toPage([t[0], t[1]]); }
  return [t[0], H - t[1]];
}
const posOf = (o, H) => [Number(o.props.X) || 0, H - (Number(o.props.Y) || 0)];

function drawText(prims, o, H) {
  const color = o.props.Color ?? '#000000'; const size = Number(o.props.FontSize) || 5; const rot = Number(o.props.Rotation) || 0;
  const [x, y] = posOf(o, H);
  const lines = String(o.props.Text ?? '').split(/\r?\n/);
  const anchor = o.props.Align === 'Center' ? 'middle' : o.props.Align === 'Right' ? 'end' : 'start';
  const r = (rot * Math.PI) / 180; const down = [Math.sin(r), Math.cos(r)];
  lines.forEach((line, i) => prims.push({ t: 'text', p: add2([x, y], down, i * size * 1.4), text: line, size, anchor, rot, color, layer: 'ANNOTATION', owner: o.name }));
  if (o.props.Frame) {
    const w = Math.max(...lines.map((s) => textWidth(s, size))) + 2; const h = lines.length * size * 1.4;
    const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w + 1 : x - 1;
    prims.push({ t: 'line', pts: [[x0, y - size - 1], [x0 + w, y - size - 1], [x0 + w, y - size + h], [x0, y - size + h]], closed: true, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner: o.name });
  }
}

function endSymbol(prims, kind, tip, from, color, owner) {
  if (kind === 'Arrow') prims.push(arrowHead(tip, sub2(tip, from), color, owner, 'ANNOTATION'));
  else if (kind === 'Dot') prims.push({ t: 'circle', c: tip, r: 0.7, w: 0.1, color, dash: null, layer: 'ANNOTATION', owner, fill: true });
}

function shapeOutline(shape, c, r) {
  const poly = (k, a0) => Array.from({ length: k }, (_, i) => { const a = a0 + (i * 2 * Math.PI) / k; return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]; });
  if (shape === 'Rectangle') return [[c[0] - r * 1.3, c[1] - r], [c[0] + r * 1.3, c[1] - r], [c[0] + r * 1.3, c[1] + r], [c[0] - r * 1.3, c[1] + r]];
  if (shape === 'Triangle') return poly(3, -Math.PI / 2).map(([x, y]) => [x, y + r * 0.3]).map((p) => add2(c, sub2(p, c), 1.3));
  if (shape === 'Hexagon') return poly(6, 0);
  return null;
}

function drawBalloon(prims, o, frames, H) {
  const color = o.props.Color ?? '#000000'; const owner = o.name; const r = Number(o.props.Size) || 5;
  const c = posOf(o, H); const tip = targetPoint(o, frames, H);
  const d = unit2(sub2(tip, c));
  const start = add2(c, d, o.props.Shape === 'None' ? 0 : r);
  if (dist2(tip, c) > r + 0.5) { prims.push({ t: 'line', pts: [start, tip], w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner }); endSymbol(prims, o.props.EndType, tip, start, color, owner); }
  if (o.props.Shape === 'Circle') prims.push({ t: 'circle', c, r, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
  else { const pts = shapeOutline(o.props.Shape, c, r); if (pts) prims.push({ t: 'line', pts, closed: true, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner }); }
  const size = Math.min(r * 1.1, 5);
  prims.push({ t: 'text', p: [c[0], c[1] + size * 0.36], text: String(o.props.Text ?? ''), size, anchor: 'middle', rot: 0, color, layer: 'ANNOTATION', owner });
}

function drawLeader(prims, o, frames, H) {
  const color = o.props.Color ?? '#000000'; const owner = o.name; const size = Number(o.props.FontSize) || 3.5;
  const start = o.props.View ? targetPoint(o, frames, H) : posOf(o, H);
  const pts = (o.props.Points ?? []).map((p) => [start[0] + p[0], start[1] - p[1]]);
  if (!pts.length || dist2(pts[0], start) > 1e-9) pts.unshift(start);
  if (pts.length < 2) return;
  prims.push({ t: 'line', pts, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
  endSymbol(prims, o.props.StartSymbol, pts[0], pts[1], color, owner);
  if (o.props.Text) {
    const last = pts[pts.length - 1]; const prev = pts[pts.length - 2];
    const right = last[0] >= prev[0];
    prims.push({ t: 'text', p: [last[0] + (right ? 1 : -1), last[1] - 1], text: String(o.props.Text), size, anchor: right ? 'start' : 'end', rot: 0, color, layer: 'ANNOTATION', owner });
  }
}

/** The page points of a leader (y down): its start (target) and its bends. */
export function leaderPagePoints(o, frames, H) {
  const start = o.props.View ? targetPoint(o, frames, H) : posOf(o, H);
  const pts = (o.props.Points ?? []).map((p) => [start[0] + p[0], start[1] - p[1]]);
  if (!pts.length || dist2(pts[0], start) > 1e-9) pts.unshift(start);
  return pts;
}

/** The leader properties for edited page points (the first is the start; a leader on a view keeps pointing into it). */
export function leaderPropsFromPage(o, pts, frames, H) {
  const start = pts[0];
  const props = { Points: pts.map((p) => [p[0] - start[0], -(p[1] - start[1]), 0]) };
  const f = o.props.View ? frameOf(frames, o.props.View, o.props.SubView) : null;
  if (f) { const uv = f.T.toUV(start); props.Target = [uv[0], uv[1], 0]; } else { props.X = start[0]; props.Y = H - start[1]; }
  return props;
}

/** The two page points of a centre line drawn between points or lines (null for centre marks on circles). */
export function centerPagePoints(o, r, frames) {
  const f = frameOf(frames, o.props.View, o.props.SubView);
  if (!f || !r?.segment) return null;
  return r.segment.map(f.T.toPage);
}

/** The centre line properties for edited page points: it becomes a line through those points of the view. */
export function centerPropsFromPage(o, pts, frames) {
  const f = frameOf(frames, o.props.View, o.props.SubView);
  if (!f) return null;
  return { Mode: 'Points', References: [], Points: pts.map((p) => { const uv = f.T.toUV(p); return [uv[0], uv[1], 0]; }) };
}

function drawCenterLine(prims, o, r, frames) {
  const f = frameOf(frames, o.props.View, o.props.SubView);
  if (!f) return;
  const color = o.props.Color ?? '#000000'; const ext = Number(o.props.Extension) || 0;
  if (r.circles) for (const ci of r.circles) centerMark(prims, f.T.toPage(ci.c), ci.r * f.scale, ext, color, o.name);
  if (r.segment) {
    const a = f.T.toPage(r.segment[0]); const b = f.T.toPage(r.segment[1]); const d = unit2(sub2(b, a));
    prims.push({ t: 'line', pts: [add2(a, d, -ext), add2(b, d, ext)], w: LINE.thin, color, dash: 'center', layer: 'CENTER', owner: o.name });
  }
}

function drawHatch(prims, o, r, frames) {
  const f = frameOf(frames, o.props.View, o.props.SubView);
  if (!f) return;
  const color = o.props.Color ?? '#000000';
  const tris = r.triangles.map((t) => [...f.T.toPage([t[0], t[1]]), ...f.T.toPage([t[2], t[3]]), ...f.T.toPage([t[4], t[5]])]);
  const sp = Number(o.props.Spacing) || 2; const ang = Number(o.props.Angle) || 0;
  const segs = [...hatchSegments(tris, sp, ang), ...(o.props.Cross ? hatchSegments(tris, sp, ang + 90) : [])];
  for (const [x0, y0, x1, y1] of segs) prims.push({ t: 'line', pts: [[x0, y0], [x1, y1]], w: LINE.hatch, color, dash: null, layer: 'HATCH', owner: o.name });
}

/** A symbol drawn in local coordinates (x right, y up, origin at its point) then rotated and placed. */
function drawSymbol(prims, o, frames, H) {
  const color = o.props.Color ?? '#000000'; const owner = o.name; const s = Number(o.props.Size) || 6;
  const at = posOf(o, H); const rot = ((Number(o.props.Rotation) || 0) * Math.PI) / 180;
  const map = ([x, y]) => [at[0] + x * Math.cos(rot) - y * Math.sin(rot), at[1] - (x * Math.sin(rot) + y * Math.cos(rot))];
  const line = (pts, extra = {}) => prims.push({ t: 'line', pts: pts.map(map), w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner, ...extra });
  const text = (p, t, anchor = 'start', size = s * 0.5) => prims.push({ t: 'text', p: map(p), text: t, size, anchor, rot: Number(o.props.Rotation) || 0, color, layer: 'ANNOTATION', owner });
  const type = o.props.SymbolType;
  const value = String(o.props.Text ?? '');
  if (o.props.View) {
    const tip = targetPoint(o, frames, H);
    if (dist2(tip, at) > 0.5) { prims.push({ t: 'line', pts: [at, tip], w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner }); if (type.startsWith('Weld') || type === 'Datum') endSymbol(prims, type === 'Datum' ? 'None' : 'Arrow', tip, at, color, owner); }
  }
  if (type.startsWith('Surface')) {
    const k = s; const L = [-0.58 * k, k]; const R = [1.15 * k, 2 * k];
    line([L, [0, 0], R]);
    if (type === 'SurfaceMachined') line([L, [0.58 * k, k]]);
    if (type === 'SurfaceNoRemoval') prims.push({ t: 'circle', c: map([0, 0.55 * k]), r: 0.38 * k, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
    line([R, [R[0] + Math.max(k, textWidth(value, s * 0.5) + 1), R[1]]]);
    if (value) text([R[0] + 0.5, R[1] + 0.8], value);
    return;
  }
  if (type === 'Datum') {
    const b = s; line([[-b / 2, 0], [-b / 2, b], [b / 2, b], [b / 2, 0]], { closed: true });
    prims.push({ t: 'fill', pts: [[-b / 3, -b * 0.9], [b / 3, -b * 0.9], [0, -b * 0.45]].map(map), color, layer: 'ANNOTATION', owner });
    line([[0, 0], [0, -b * 0.45]]);
    text([0, b * 0.3], value || 'A', 'middle', b * 0.6);
    return;
  }
  // Welding: a reference line from the point, the symbol under it (arrow side) or over it (other side).
  const len = Math.max(4 * s, textWidth(value, s * 0.5) + 2.5 * s);
  line([[0, 0], [len, 0]]);
  const m = len * 0.55; const side = o.props.OtherSide ? 1 : -1; const h = s * 0.8;
  if (type === 'WeldFillet') line([[m, 0], [m, side * h], [m + h, 0]]);
  else if (type === 'WeldSquare') { line([[m - h / 4, 0], [m - h / 4, side * h]]); line([[m + h / 4, 0], [m + h / 4, side * h]]); } else line([[m - h / 2, side * h], [m, 0], [m + h / 2, side * h]]);
  if (o.props.AllAround) prims.push({ t: 'circle', c: map([0, 0]), r: s / 3, w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
  if (value) text([m - h * 0.6, side > 0 ? h * 0.2 : -h * 0.9], value, 'end');
}

/** The rows of the bill of materials: the objects shown in the page's views, grouped by label and type. */
export function bomRows(doc, page, extra = []) {
  const names = [];
  const visit = (n, seen) => {
    const o = doc.get(n);
    if (!o || seen.has(n)) return;
    seen.add(n);
    const kids = doc.childrenOf(o);
    if (!doc.results.get(n)?.shape && kids.length) { for (const k of kids) visit(k, seen); return; }
    names.push(n);
  };
  const seen = new Set();
  for (const it of pageItems(doc, page)) if (Array.isArray(it.props.Source)) for (const n of it.props.Source) visit(n, seen);
  for (const n of extra ?? []) visit(n, seen);
  const rows = new Map();
  for (const n of names) {
    const o = doc.get(n);
    const label = String(o.label ?? n).replace(/\d{3}$/, '');
    const material = typeof o.props.Material === 'string' ? o.props.Material : '';
    const key = `${label}|${o.type}|${material}`;
    const row = rows.get(key) ?? { name: label, type: o.type, material, qty: 0 };
    row.qty += 1;
    rows.set(key, row);
  }
  return [...rows.values()].map((r, i) => ({ item: i + 1, ...r }));
}

function drawBom(prims, doc, page, o, H, lang) {
  const color = o.props.Color ?? '#000000'; const owner = o.name;
  const rows = bomRows(doc, page, o.props.Extra);
  const size = Number(o.props.FontSize) || 3; const rh = Number(o.props.RowHeight) || 7; const k = size / 3;
  const cols = [[tr(lang, 'item'), 12 * k], [tr(lang, 'name'), 55 * k], [tr(lang, 'qty'), 14 * k], [tr(lang, 'material'), 35 * k]];
  const [x, y] = posOf(o, H);
  const width = cols.reduce((a, c) => a + c[1], 0);
  const n = rows.length + 1;
  const line = (pts, w = LINE.thin) => prims.push({ t: 'line', pts, w, color, dash: null, layer: 'ANNOTATION', owner });
  line([[x, y], [x + width, y], [x + width, y + n * rh], [x, y + n * rh], [x, y]], LINE.visible);
  for (let i = 1; i < n; i++) line([[x, y + i * rh], [x + width, y + i * rh]], i === 1 ? LINE.visible : LINE.thin);
  let cx = x;
  cols.forEach(([head, w], ci) => {
    if (ci) line([[cx, y], [cx, y + n * rh]]);
    prims.push({ t: 'text', p: [cx + w / 2, y + rh / 2 + size * 0.36], text: head, size, anchor: 'middle', rot: 0, color, layer: 'ANNOTATION', owner, bold: true });
    rows.forEach((r, ri) => {
      const v = [r.item, r.name, r.qty, r.material][ci];
      prims.push({ t: 'text', p: [ci === 1 || ci === 3 ? cx + 1.5 : cx + w / 2, y + (ri + 1.5) * rh + size * 0.36], text: String(v ?? ''), size, anchor: ci === 1 || ci === 3 ? 'start' : 'middle', rot: 0, color, layer: 'ANNOTATION', owner });
    });
    cx += w;
  });
}

// ───────────────────────── template

function template(prims, page, W, H, lang) {
  const t = page.props.Template;
  // None, and a custom SVG template (drawn by its page hook in techdraw-gaps.js): no built-in frame.
  if (t === 'None' || t === 'Custom') return;
  const owner = page.name; const color = '#000000';
  const m = 10;
  const line = (pts, w = LINE.thin) => prims.push({ t: 'line', pts, w, color, dash: null, layer: 'FRAME', owner });
  line([[m, m], [W - m, m], [W - m, H - m], [m, H - m], [m, m]], LINE.frame);
  // Centring marks
  for (const [a, b] of [[[W / 2, 0], [W / 2, m]], [[W / 2, H - m], [W / 2, H]], [[0, H / 2], [m, H / 2]], [[W - m, H / 2], [W, H / 2]]]) line([a, b], LINE.frame);
  if (t !== 'Title block') return;
  const bw = Math.min(180, W - 2 * m); const bh = 40;
  const x0 = W - m - bw; const y0 = H - m - bh;
  line([[x0, y0], [x0 + bw, y0], [x0 + bw, y0 + bh], [x0, y0 + bh], [x0, y0]], LINE.frame);
  const p = page.props;
  // Rows: 3 rows of 10, the title row of 10 on top
  const rowY = [y0, y0 + 10, y0 + 20, y0 + 30, y0 + bh];
  for (const yy of rowY.slice(1, -1)) line([[x0, yy], [x0 + bw, yy]]);
  const cell = (cx, cy, w, labelKey, value, big = false) => {
    prims.push({ t: 'text', p: [cx + 1.2, cy + 2.6], text: tr(lang, labelKey), size: 1.8, anchor: 'start', rot: 0, color: '#444444', layer: 'FRAME', owner });
    prims.push({ t: 'text', p: [cx + w / 2, cy + (big ? 8.6 : 8.2)], text: String(value ?? ''), size: big ? 4.5 : 3.2, anchor: 'middle', rot: 0, color, layer: 'FRAME', owner, bold: big });
  };
  const k = bw / 180;
  // Row 1: title (wide) + drawing number
  line([[x0 + 120 * k, y0], [x0 + 120 * k, y0 + 10]]);
  cell(x0, y0, 120 * k, 'title', p.Title, true);
  cell(x0 + 120 * k, y0, 60 * k, 'number', p.DrawingNumber);
  // Row 2: company, material, revision
  for (const xx of [70, 140]) line([[x0 + xx * k, y0 + 10], [x0 + xx * k, y0 + 20]]);
  cell(x0, y0 + 10, 70 * k, 'company', p.Company); cell(x0 + 70 * k, y0 + 10, 70 * k, 'material', p.Material); cell(x0 + 140 * k, y0 + 10, 40 * k, 'rev', p.Revision);
  // Row 3: author, checker, date
  for (const xx of [60, 120]) line([[x0 + xx * k, y0 + 20], [x0 + xx * k, y0 + 30]]);
  cell(x0, y0 + 20, 60 * k, 'author', p.Author); cell(x0 + 60 * k, y0 + 20, 60 * k, 'checker', p.Checker); cell(x0 + 120 * k, y0 + 20, 60 * k, 'date', p.Date);
  // Row 4: scale, paper, sheet, projection symbol
  for (const xx of [45, 90, 135]) line([[x0 + xx * k, y0 + 30], [x0 + xx * k, y0 + 40]]);
  cell(x0, y0 + 30, 45 * k, 'scale', scaleText(Number(p.Scale) || 1)); cell(x0 + 45 * k, y0 + 30, 45 * k, 'paper', `${p.Paper}`); cell(x0 + 90 * k, y0 + 30, 45 * k, 'sheet', p.SheetNumber);
  projectionSymbol(prims, x0 + 157.5 * k, y0 + 35.5, p.ProjectionType === 'First angle', owner);
}

/** The first / third angle symbol: a truncated cone seen from the side and from the end. */
function projectionSymbol(prims, cx, cy, first, owner) {
  const color = '#000000';
  const side = (x) => [[x - 4, cy - 1.5], [x + 4, cy - 3], [x + 4, cy + 3], [x - 4, cy + 1.5], [x - 4, cy - 1.5]];
  const sx = first ? cx + 6 : cx - 6; const ex = first ? cx - 7 : cx + 7;
  prims.push({ t: 'line', pts: side(sx), w: LINE.thin, color, dash: null, layer: 'FRAME', owner });
  prims.push({ t: 'circle', c: [ex, cy], r: 3, w: LINE.thin, color, dash: null, layer: 'FRAME', owner });
  prims.push({ t: 'circle', c: [ex, cy], r: 1.5, w: LINE.thin, color, dash: null, layer: 'FRAME', owner });
}

// ───────────────────────── boxes

function textBox(pr) {
  const w = textWidth(pr.text, pr.size); const h = pr.size;
  const x = pr.anchor === 'middle' ? pr.p[0] - w / 2 : pr.anchor === 'end' ? pr.p[0] - w : pr.p[0];
  if (!pr.rot) return { x0: x, y0: pr.p[1] - h, x1: x + w, y1: pr.p[1] + h * 0.25 };
  const r = Math.max(w, h);
  return { x0: pr.p[0] - r, y0: pr.p[1] - r, x1: pr.p[0] + r, y1: pr.p[1] + r };
}

function primBox(pr) {
  if (pr.t === 'circle') return { x0: pr.c[0] - pr.r, y0: pr.c[1] - pr.r, x1: pr.c[0] + pr.r, y1: pr.c[1] + pr.r };
  if (pr.t === 'text') return textBox(pr);
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const [x, y] of pr.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}

function ownerBoxes(prims) {
  const out = new Map();
  for (const pr of prims) {
    if (!pr.owner) continue;
    const b = primBox(pr);
    if (!Number.isFinite(b.x0)) continue;
    const o = out.get(pr.owner);
    out.set(pr.owner, o ? { x0: Math.min(o.x0, b.x0), y0: Math.min(o.y0, b.y0), x1: Math.max(o.x1, b.x1), y1: Math.max(o.y1, b.y1) } : b);
  }
  return out;
}

/** The owner whose box holds page point p (the smallest one), skipping `skip` (e.g. the page itself). */
export function ownerAt(model, p, { tol = 1, skip = [] } = {}) {
  let best = null; let area = Infinity;
  for (const [owner, b] of model.boxes) {
    if (skip.includes(owner)) continue;
    if (p[0] < b.x0 - tol || p[0] > b.x1 + tol || p[1] < b.y0 - tol || p[1] > b.y1 + tol) continue;
    const a = (b.x1 - b.x0 + 2 * tol) * (b.y1 - b.y0 + 2 * tol);
    if (a < area) { area = a; best = owner; }
  }
  return best;
}

// ───────────────────────── SVG

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const n3 = (v) => String(Math.round(v * 1000) / 1000);

/** One primitive as SVG (page mm). */
export function primSvg(pr) {
  const dash = pr.dash ? ` stroke-dasharray="${DASHES[pr.dash].join(' ')}"` : '';
  if (pr.t === 'line') {
    const tag = pr.closed ? 'polygon' : 'polyline';
    return `<${tag} points="${pr.pts.map((p) => `${n3(p[0])},${n3(p[1])}`).join(' ')}" fill="none" stroke="${pr.color}" stroke-width="${pr.w}"${dash} stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if (pr.t === 'circle') return `<circle cx="${n3(pr.c[0])}" cy="${n3(pr.c[1])}" r="${n3(pr.r)}" fill="${pr.fill ? pr.color : 'none'}" stroke="${pr.color}" stroke-width="${pr.w}"${dash}/>`;
  if (pr.t === 'image') return `<image x="${n3(pr.pts[0][0])}" y="${n3(pr.pts[0][1])}" width="${n3(pr.pts[2][0] - pr.pts[0][0])}" height="${n3(pr.pts[2][1] - pr.pts[0][1])}" href="${esc(pr.href)}" preserveAspectRatio="none"/>`;
  if (pr.t === 'fill') return `<polygon points="${pr.pts.map((p) => `${n3(p[0])},${n3(p[1])}`).join(' ')}" fill="${pr.color}" stroke="none"/>`;
  if (pr.t === 'text') {
    const rot = pr.rot ? ` transform="rotate(${n3(-pr.rot)} ${n3(pr.p[0])} ${n3(pr.p[1])})"` : '';
    return `<text x="${n3(pr.p[0])}" y="${n3(pr.p[1])}" font-size="${n3(pr.size)}" text-anchor="${pr.anchor ?? 'start'}" fill="${pr.color}"${pr.bold ? ' font-weight="bold"' : ''}${rot} xml:space="preserve">${esc(pr.text)}</text>`;
  }
  return '';
}

/** The page as an SVG document; `groups: true` wraps each owner's primitives in <g data-owner>. */
export function pageSvg(model, { groups = false, background = '#ffffff', standalone = true } = {}) {
  const { width: W, height: H } = model;
  const body = [];
  if (groups) {
    const by = new Map();
    for (const pr of model.prims) { if (pr.screen) continue; const k = pr.owner ?? ''; if (!by.has(k)) by.set(k, []); by.get(k).push(pr); }
    for (const [owner, list] of by) body.push(`<g data-owner="${esc(owner)}">${list.map(primSvg).join('')}</g>`);
  } else body.push(...model.prims.filter((pr) => !pr.screen).map(primSvg));
  const head = standalone ? '<?xml version="1.0" encoding="UTF-8"?>\n' : '';
  return `${head}<svg xmlns="http://www.w3.org/2000/svg" width="${n3(W)}mm" height="${n3(H)}mm" viewBox="0 0 ${n3(W)} ${n3(H)}" font-family='${DRAWING_FONT}'>`
    + `${background ? `<rect x="0" y="0" width="${n3(W)}" height="${n3(H)}" fill="${background}"/>` : ''}${body.join('')}</svg>`;
}

// ───────────────────────── DXF

/** A dashed polyline as its dashes (for formats without line types here). */
function dashPolyline(pts, pattern) {
  const out = []; let on = true; let k = 0; let left = pattern[0]; let cur = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    let a = pts[i]; const b = pts[i + 1];
    let seg = dist2(a, b);
    const d = unit2(sub2(b, a));
    while (seg > 1e-9) {
      const step = Math.min(seg, left);
      const p = add2(a, d, step);
      if (on) cur.push(p);
      seg -= step; left -= step; a = p;
      if (left <= 1e-9) {
        if (on && cur.length > 1) out.push(cur);
        on = !on; k = (k + 1) % pattern.length; left = pattern[k]; cur = [p];
      }
    }
  }
  if (on && cur.length > 1) out.push(cur);
  return out;
}

const DXF_LAYERS = [
  { name: 'VISIBLE', color: 7 }, { name: 'HIDDEN', color: 8 }, { name: 'CENTER', color: 1 }, { name: 'HATCH', color: 9 },
  { name: 'DIMENSIONS', color: 3 }, { name: 'ANNOTATION', color: 5 }, { name: 'FRAME', color: 7 },
];

/** The page as DXF (mm, y up, origin at the bottom-left corner of the paper). */
export function pageDxf(model, { version = 'AC1015' } = {}) {
  const H = model.height;
  const P = ([x, y]) => [x, H - y];
  const entities = [];
  for (const pr of model.prims) {
    if (pr.screen) continue;
    const layerName = pr.layer ?? '0';
    if (pr.t === 'line') {
      const pts = pr.closed ? [...pr.pts, pr.pts[0]] : pr.pts;
      const parts = pr.dash ? dashPolyline(pts, DASHES[pr.dash]) : [pts];
      for (const part of parts) entities.push(part.length === 2 ? { name: 'LINE', layerName, start: [...P(part[0]), 0], end: [...P(part[1]), 0] } : { name: 'LWPOLYLINE', layerName, points: part.map(P), closed: false });
    } else if (pr.t === 'circle') {
      if (pr.dash) {
        const pts = Array.from({ length: 73 }, (_, i) => [pr.c[0] + pr.r * Math.cos((i * Math.PI) / 36), pr.c[1] + pr.r * Math.sin((i * Math.PI) / 36)]);
        for (const part of dashPolyline(pts, DASHES[pr.dash])) entities.push({ name: 'LWPOLYLINE', layerName, points: part.map(P), closed: false });
      } else entities.push({ name: 'CIRCLE', layerName, center: [...P(pr.c), 0], radius: pr.r });
    } else if (pr.t === 'fill') entities.push({ name: 'LWPOLYLINE', layerName, points: pr.pts.map(P), closed: true });
    else if (pr.t === 'text' && String(pr.text).trim()) {
      const halign = pr.anchor === 'middle' ? 1 : pr.anchor === 'end' ? 2 : 0;
      const e = { name: 'TEXT', layerName, insert: P(pr.p), height: pr.size, text: pr.text, rotation: ((pr.rot ?? 0) * Math.PI) / 180 };
      if (halign) { e.halign = halign; e.align = P(pr.p); }
      entities.push(e);
    }
  }
  const used = new Set(entities.map((e) => e.layerName));
  return writeDxf({ entities, layers: DXF_LAYERS.filter((l) => used.has(l.name)) }, { version });
}

// ───────────────────────── PDF (vector)

const PT = 72 / 25.4;
const LATIN = /^[ -ÿ⌀°±]*$/;
/** True when every text of the page can be written with the standard PDF fonts (Latin-1 and ⌀). */
export const pdfTextOk = (model) => model.prims.every((pr) => pr.screen || pr.t !== 'text' || LATIN.test(String(pr.text)));

/**
 * PDF path operators of a text drawn as glyph outlines (vector, no font in the file). `outline(text, size)` gives
 * { commands: [{ type: 'M' | 'L' | 'Q' | 'C' | 'Z', x, y, x1, y1, x2, y2 }] (text space: mm, y down, baseline at 0),
 * advance (mm) } — see src/cad/font-outline.js.
 */
function textOutlineOps(pr, outline, model) {
  const { commands, advance } = outline(String(pr.text), pr.size);
  if (!commands.length) return '';
  const shift = pr.anchor === 'middle' ? -advance / 2 : pr.anchor === 'end' ? -advance : 0;
  const a = ((pr.rot ?? 0) * Math.PI) / 180; const cs = Math.cos(a); const sn = Math.sin(a);
  // text space (x right, y down) → page (y down), rotated counter-clockwise on the page → PDF points (y up)
  const map = (x, y) => { const lx = x + shift; const px = pr.p[0] + lx * cs + y * sn; const py = pr.p[1] - lx * sn + y * cs; return `${(px * PT).toFixed(2)} ${((model.height - py) * PT).toFixed(2)}`; };
  const out = []; let last = [0, 0];
  for (const c of commands) {
    if (c.type === 'M') { out.push(`${map(c.x, c.y)} m`); last = [c.x, c.y]; } else if (c.type === 'L') { out.push(`${map(c.x, c.y)} l`); last = [c.x, c.y]; } else if (c.type === 'C') { out.push(`${map(c.x1, c.y1)} ${map(c.x2, c.y2)} ${map(c.x, c.y)} c`); last = [c.x, c.y]; } else if (c.type === 'Q') {
      // a quadratic as a cubic
      const c1 = [last[0] + (2 / 3) * (c.x1 - last[0]), last[1] + (2 / 3) * (c.y1 - last[1])]; const c2 = [c.x + (2 / 3) * (c.x1 - c.x), c.y + (2 / 3) * (c.y1 - c.y)];
      out.push(`${map(c1[0], c1[1])} ${map(c2[0], c2[1])} ${map(c.x, c.y)} c`); last = [c.x, c.y];
    } else if (c.type === 'Z') out.push('h');
  }
  const col = rgb(pr.color);
  return pr.bold ? `${col} rg ${col} RG ${(pr.size * 0.04 * PT).toFixed(2)} w [] 0 d ${out.join(' ')} B` : `${col} rg ${out.join(' ')} f`;
}

function pdfString(s) {
  const bytes = [...String(s)].map((ch) => { const c = ch === '⌀' ? 0xd8 : ch.codePointAt(0); return c <= 0xff ? c : 0x3f; });
  return `(${bytes.map((c) => (c === 0x28 || c === 0x29 || c === 0x5c ? `\\${String.fromCharCode(c)}` : c < 0x20 || c > 0x7e ? `\\${c.toString(8).padStart(3, '0')}` : String.fromCharCode(c))).join('')})`;
}

const rgb = (hex) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex)) ?? [0, '00', '00', '00']; return [1, 2, 3].map((i) => (parseInt(m[i], 16) / 255).toFixed(3)).join(' '); };

/**
 * The page as a one-page vector PDF (Uint8Array). Latin texts use Helvetica; with `outline` (a glyph outline
 * function, see textOutlineOps) any other text — Korean and so on — is drawn as filled glyph outlines, so the whole
 * page stays vector. Without it such text would show as "?" (callers check pdfTextOk first).
 */
export function pagePdf(model, { title = '', outline = null } = {}) {
  const W = model.width * PT; const H = model.height * PT;
  const X = (x) => (x * PT).toFixed(2); const Y = (y) => ((model.height - y) * PT).toFixed(2);
  const ops = ['1 J 1 j'];
  for (const pr of model.prims) {
    if (pr.screen) continue;
    if (pr.t === 'text' && outline && String(pr.text).trim() && !LATIN.test(String(pr.text))) { const o = textOutlineOps(pr, outline, model); if (o) ops.push(o); continue; }
    if (pr.t === 'line' || pr.t === 'circle') {
      const dash = pr.dash ? `[${DASHES[pr.dash].map((v) => (v * PT).toFixed(2)).join(' ')}] 0 d` : '[] 0 d';
      ops.push(`${rgb(pr.color)} RG ${rgb(pr.color)} rg ${(pr.w * PT).toFixed(2)} w ${dash}`);
      if (pr.t === 'line') ops.push(`${pr.pts.map((p, i) => `${X(p[0])} ${Y(p[1])} ${i ? 'l' : 'm'}`).join(' ')} ${pr.closed ? 's' : 'S'}`);
      else {
        const k = 0.5523 * pr.r; const [cx, cy] = pr.c; const r = pr.r;
        const c = (x1, y1, x2, y2, x3, y3) => `${X(x1)} ${Y(y1)} ${X(x2)} ${Y(y2)} ${X(x3)} ${Y(y3)} c`;
        ops.push(`${X(cx + r)} ${Y(cy)} m ${c(cx + r, cy + k, cx + k, cy + r, cx, cy + r)} ${c(cx - k, cy + r, cx - r, cy + k, cx - r, cy)} ${c(cx - r, cy - k, cx - k, cy - r, cx, cy - r)} ${c(cx + k, cy - r, cx + r, cy - k, cx + r, cy)} ${pr.fill ? 'b' : 's'}`);
      }
    } else if (pr.t === 'fill') ops.push(`${rgb(pr.color)} rg ${pr.pts.map((p, i) => `${X(p[0])} ${Y(p[1])} ${i ? 'l' : 'm'}`).join(' ')} f`);
    else if (pr.t === 'text' && String(pr.text).length) {
      const size = pr.size * PT;
      const w = textWidth(pr.text, pr.size) * PT;
      const shift = pr.anchor === 'middle' ? -w / 2 : pr.anchor === 'end' ? -w : 0;
      const a = ((pr.rot ?? 0) * Math.PI) / 180; const cs = Math.cos(a); const sn = Math.sin(a);
      const x = pr.p[0] * PT + shift * cs; const y = (model.height - pr.p[1]) * PT + shift * sn;
      ops.push(`BT /${pr.bold ? 'F2' : 'F1'} ${size.toFixed(2)} Tf ${rgb(pr.color)} rg ${cs.toFixed(4)} ${sn.toFixed(4)} ${(-sn).toFixed(4)} ${cs.toFixed(4)} ${x.toFixed(2)} ${y.toFixed(2)} Tm ${pdfString(pr.text)} Tj ET`);
    }
  }
  const content = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Title ${pdfString(title)} /Producer (MyOpenCAD) >>`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

