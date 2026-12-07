// The last TechDraw commands. On the page editor (clicks on the views, the general pick tool of page-view.js):
// aligning a view by two vertices, vertices at an offset or at intersections, parallel / perpendicular lines,
// circles by centre and point or by three points, the bolt-hole circle, decorated (restyled or hidden) view edges,
// chamfer and true-length (axonometric) dimensions and repairing a dimension's references. On selected objects:
// cascading and lining up dimensions, oblique chain and coordinate dimensions, more or fewer decimals, prefixes
// (⌀, □, n×), line attributes and their defaults, extending and shortening lines, the face centre line, clip
// groups, locking a view, moving or sharing a view with another page, filling the title block and pages from an
// SVG template with editable fields.
import { defineCommand, WORKBENCHES } from './registry.js';
import { P, typeOf } from '../core/types.js';
import { addProps } from './parity-util.js';
import { subElement } from '../core/document.js';
import { activePage, activeView, addToPage, onPage, pageDims, pageFocus, viewShowing, pickedRefs, newPage } from './techdraw.js';
import { composePage, PAGE_HOOKS, ITEM_DRAWERS, LINE } from './techdraw-compose.js';
import { baseProjection, VIEW_TYPES } from './techdraw-types.js';
import { toUV, dist2, sub2, add2, unit2, perp2 } from './techdraw-geom.js';
import { svgPolylines } from './techdraw-more.js';

const tr = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const lbl = (ko, en) => ({ ko, en });
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const r4 = (v) => Math.round(v * 1e4) / 1e4 || 0;
const deg = (r) => (r * 180) / Math.PI;
const isView = (o) => Boolean(o && VIEW_TYPES.has(o.type));

// ───────────────────────── geometry (pure: the unit tests use these)

/**
 * The view rotation (degrees) that turns segment a–b (view coordinates) horizontal or vertical on the page, the
 * one closest to the current rotation. (The page shows a view turned counter-clockwise by its Rotation.)
 */
export function alignRotation(a, b, rotation, mode = 'horizontal') {
  const theta = deg(Math.atan2(b[1] - a[1], b[0] - a[0]));
  const target = mode === 'vertical' ? 90 : 0;
  const base = target - theta;
  const k = Math.round((rotation - base) / 180);
  return r4(base + 180 * k);
}

/** Where two picked edges cross: lines (infinite) and circles. → [[u, v], …] */
export function edgeIntersections(p, q) {
  const L = (x) => x.kind === 'line'; const C = (x) => x.kind === 'circle';
  if (L(p) && L(q)) {
    const [a, b] = p.points; const [c, d] = q.points;
    const r = sub2(b, a); const s = sub2(d, c); const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-12) return [];
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
    return [add2(a, r, t)];
  }
  if (L(p) !== L(q)) {
    const line = L(p) ? p : q; const circ = L(p) ? q : p;
    const [a, b] = line.points; const d = unit2(sub2(b, a)); const f = sub2(a, circ.uv);
    const B = f[0] * d[0] + f[1] * d[1]; const Cc = f[0] * f[0] + f[1] * f[1] - circ.r * circ.r;
    const disc = B * B - Cc;
    if (disc < -1e-12) return [];
    const h = Math.sqrt(Math.max(0, disc));
    return (h < 1e-9 ? [-B] : [-B - h, -B + h]).map((t) => add2(a, d, t));
  }
  if (C(p) && C(q)) {
    const dd = dist2(p.uv, q.uv);
    if (dd < 1e-12 || dd > p.r + q.r + 1e-9 || dd < Math.abs(p.r - q.r) - 1e-9) return [];
    const x = (dd * dd + p.r * p.r - q.r * q.r) / (2 * dd); const h = Math.sqrt(Math.max(0, p.r * p.r - x * x));
    const u = unit2(sub2(q.uv, p.uv)); const m = add2(p.uv, u, x); const n = perp2(u);
    return h < 1e-9 ? [m] : [add2(m, n, h), add2(m, n, -h)];
  }
  return [];
}

/** The circle through three points: { c, r } or null when they are in a line. */
export function circleThrough3(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const s = (p) => p[0] * p[0] + p[1] * p[1];
  const x = (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d;
  const y = (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d;
  return { c: [x, y], r: Math.hypot(a[0] - x, a[1] - y) };
}

/** The circle closest to several points (least squares; exact through three). */
export function fitCircle(pts) {
  if (pts.length < 3) return null;
  if (pts.length === 3) return circleThrough3(...pts);
  // Kåsa: x² + y² + D x + E y + F = 0 by normal equations.
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; const v = [0, 0, 0];
  for (const [x, y] of pts) {
    const row = [x, y, 1]; const rhs = -(x * x + y * y);
    for (let i = 0; i < 3; i++) { v[i] += row[i] * rhs; for (let j = 0; j < 3; j++) M[i][j] += row[i] * row[j]; }
  }
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D0 = det(M);
  if (Math.abs(D0) < 1e-12) return null;
  const col = (k) => M.map((row, i) => row.map((x, j) => (j === k ? v[i] : x)));
  const [D, E, F] = [0, 1, 2].map((k) => det(col(k)) / D0);
  const c = [-D / 2, -E / 2];
  return { c, r: Math.sqrt(Math.max(0, c[0] * c[0] + c[1] * c[1] - F)) };
}

/** A line through p parallel (or perpendicular) to segment a–b, as long as it and centred on p. */
export function lineThrough(a, b, p, perpendicular = false) {
  let d = unit2(sub2(b, a));
  if (perpendicular) d = perp2(d);
  const h = dist2(a, b) / 2;
  return [add2(p, d, -h), add2(p, d, h)];
}

/** A segment made longer (delta > 0) or shorter at both ends; never shorter than nothing. */
export function extendSegment(a, b, delta) {
  const L = dist2(a, b);
  const k = Math.max(-L / 2 + 1e-6, delta);
  const d = unit2(sub2(b, a));
  return [add2(a, d, -k), add2(b, d, k)];
}

/** The centre line of a face seen in a view: along the long axis of its projected points, through their middle. */
export function principalSegment(pts) {
  if (pts.length < 2) return null;
  const m = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  let sxx = 0; let syy = 0; let sxy = 0;
  for (const p of pts) { const x = p[0] - m[0]; const y = p[1] - m[1]; sxx += x * x; syy += y * y; sxy += x * y; }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const d = [Math.cos(ang), Math.sin(ang)];
  const ts = pts.map((p) => (p[0] - m[0]) * d[0] + (p[1] - m[1]) * d[1]);
  return [add2(m, d, Math.min(...ts)), add2(m, d, Math.max(...ts))];
}

/** The chamfer angle of an edge against the measured direction: x (horizontal) or y (vertical). */
export function chamferAngle(a, b, axis) {
  const dx = Math.abs(b[0] - a[0]); const dy = Math.abs(b[1] - a[1]);
  return r4(deg(axis === 'y' ? Math.atan2(dx, dy) : Math.atan2(dy, dx)));
}

/**
 * Dimension lines as page coordinates: a horizontal dimension's line is a y, a vertical one's an x, an aligned
 * one's a distance along its normal. `kind` and `ref` come from the page's dimension handles.
 */
const lineAt = (h, off) => (h.kind === 'x' ? h.ref - off : h.kind === 'y' ? h.ref + off : (h.a[0] * h.n[0] + h.a[1] * h.n[1]) + off);
const offsetFor = (h, at) => (h.kind === 'x' ? h.ref - at : h.kind === 'y' ? at - h.ref : at - (h.a[0] * h.n[0] + h.a[1] * h.n[1]));

/** Offsets that put dimensions on one common line (the one of the first). → { name: Offset } */
export function chainOffsets(dims) {
  if (!dims.length) return {};
  const at = lineAt(dims[0].handle, dims[0].offset);
  return Object.fromEntries(dims.map((d) => [d.name, r4(offsetFor(d.handle, at))]));
}

/**
 * Offsets that stack dimensions evenly `step` apart, nearest first, outward from the geometry (the side of the
 * nearest one). → { name: Offset }
 */
export function cascadeOffsets(dims, step = 7) {
  if (!dims.length) return {};
  const sorted = [...dims].sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset));
  const first = sorted[0];
  const sign = Math.sign(first.offset) || 1;
  const start = lineAt(first.handle, first.offset);
  // Away from the geometry: a horizontal dimension's offset grows upward (smaller page y).
  const dir = first.handle.kind === 'x' ? -sign : sign;
  return Object.fromEntries(sorted.map((d, i) => [d.name, r4(offsetFor(d.handle, start + dir * step * i))]));
}

/** A dimension prefix change: '⌀', '□', a count 'n× ' (n from `count`) or '' (remove all three). */
export function withPrefix(prefix, kind, count = 2) {
  const text = String(prefix ?? '');
  const counted = /^(\d+)\s*[×x]\s*/u.exec(text);
  const rest = counted ? text.slice(counted[0].length) : text;
  const plain = rest.replace(/^[⌀□]/u, '');
  const n = counted ? `${counted[1]}× ` : '';
  if (kind === 'remove') return plain;
  if (kind === 'diameter') return `${n}⌀${plain}`;
  if (kind === 'square') return `${n}□${plain}`;
  return `${Math.max(1, Math.round(count))}× ${rest}`;
}

/** The polylines and editable texts of an SVG template scaled onto a W × H page (mm, y down). */
export function svgTemplate(svg, fields, W, H) {
  const text = String(svg ?? '');
  const vb = /viewBox\s*=\s*["']\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)/.exec(text);
  const [x0, y0, vw, vh] = vb ? vb.slice(1).map(Number) : [0, 0, W, H];
  const kx = W / (vw || W); const ky = H / (vh || H);
  const map = (p) => [(p[0] - x0) * kx, (p[1] - y0) * ky];
  const polylines = svgPolylines(text.replace(/<text\b[\s\S]*?<\/text>/gi, '')).map((pl) => pl.map(map));
  const texts = [];
  for (const m of text.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
    const attrs = m[1];
    const a = (name) => { const r = new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(attrs); return r ? r[1] : null; };
    const field = a('data-field') ?? a('freecad:editable') ?? null;
    const inner = m[2].replace(/<[^>]+>/g, '').trim();
    const value = field != null && fields?.[field] != null ? String(fields[field]) : inner;
    const anchor = a('text-anchor') ?? 'start';
    texts.push({ p: map([num(a('x')), num(a('y'))]), text: value, size: num(a('font-size'), 3.5) * ky, anchor: ['middle', 'end'].includes(anchor) ? anchor : 'start', field });
  }
  return { polylines, texts, fields: texts.filter((t) => t.field).map((t) => t.field) };
}

/** Template fields as text (Name=Value per line) ↔ an object. */
export const parseFields = (text) => Object.fromEntries(String(text ?? '').split(/\r?\n/).map((l) => l.split('=')).filter((p) => p.length >= 2 && p[0].trim()).map(([k, ...v]) => [k.trim(), v.join('=').trim()]));
export const fieldsText = (obj) => Object.entries(obj ?? {}).map(([k, v]) => `${k}=${v}`).join('\n');

// ───────────────────────── model additions

for (const id of VIEW_TYPES) {
  addProps(id, P('LockPosition', 'bool', false, { group: 'Position', ko: '위치 고정', en: 'Lock position' }));
  addProps(id, P('EdgeStyles', 'text', '', { group: 'Lines', ko: '꾸민 모서리 (참조=모양,색,굵기,숨김)', en: 'Decorated edges (ref=style,colour,weight,hidden)' }));
}
addProps('td.dimension',
  P('TrueLength', 'bool', false, { group: 'Dimension', ko: '실제 길이 (등각 뷰의 3D 길이)', en: 'True length (3D length in an axonometric view)' }),
  P('Chamfer', 'bool', false, { group: 'Format', ko: '모따기 (길이 × 각도)', en: 'Chamfer (length × angle)' }));
addProps('td.cosmetic', P('LineWidth', 'length', 0, { group: 'Style', min: 0, ko: '선 굵기 (0 = 보통)', en: 'Line width (0 = normal)' }));
addProps('td.page',
  P('TemplateSvg', 'text', '', { group: 'Template', ko: '사용자 양식 (SVG)', en: 'Custom template (SVG)' }),
  P('TemplateFields', 'text', '', { group: 'Template', ko: '양식 칸 (이름=값 줄마다)', en: 'Template fields (Name=Value per line)' }));
{
  const tpl = typeOf('td.page')?.propMap.get('Template');
  if (tpl && !tpl.options.includes('Custom')) tpl.options.push('Custom');
  const mode = typeOf('td.centerLine')?.propMap.get('Mode');
  if (mode && !mode.options.includes('Face')) mode.options.push('Face');
}

// The edge styles of a view: "Obj.EdgeN=Style,#colour,weight,hidden" per line.
export const STYLE_DASH = { Solid: null, Dashed: 'hidden', Center: 'center', Phantom: 'phantom' };
export function parseEdgeStyles(text) {
  const out = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const [key, rest] = line.split('=');
    if (!key?.trim() || rest == null) continue;
    const [style, color, weight, hidden] = rest.split(',').map((s) => s.trim());
    out[key.trim()] = { style: STYLE_DASH[style] !== undefined ? style : 'Solid', color: /^#[0-9a-f]{3,8}$/i.test(color ?? '') ? color : '#000000', weight: num(weight, LINE.visible) || LINE.visible, hidden: hidden === 'hidden' || hidden === 'true' };
  }
  return out;
}
export const edgeStylesText = (map) => Object.entries(map).map(([k, s]) => `${k}=${s.style},${s.color},${s.weight},${s.hidden ? 'hidden' : 'shown'}`).join('\n');

// Decorated edges: the pieces of the view's lines that run along a decorated edge are drawn in its style (or
// not at all); a polyline that follows several edges is split where the style changes.
PAGE_HOOKS.unshift((prims, { frames }) => {
  for (const f of frames.values()) {
    const deco = parseEdgeStyles(f.obj.props.EdgeStyles);
    if (!Object.keys(deco).length) continue;
    const geo = [];
    for (const l of f.proj.lines ?? []) { const k = `${l.obj}.${l.sub}`; if (deco[k]) geo.push({ k, on: (p) => segDist(p, l.a, l.b) < 1e-4 * Math.max(1, dist2(l.a, l.b)) }); }
    for (const c of f.proj.circles ?? []) { const k = `${c.obj}.${c.sub}`; if (deco[k]) geo.push({ k, on: (p) => Math.abs(dist2(p, c.c) - c.r) < 1e-4 * Math.max(1, c.r) }); }
    if (!geo.length) continue;
    const toUVp = f.T.toUV;
    for (let i = prims.length - 1; i >= 0; i--) {
      const pr = prims[i];
      if (pr.owner !== f.name || pr.decorated || pr.t !== 'line' || pr.layer !== 'VISIBLE') continue;
      const pts = pr.closed ? [...pr.pts, pr.pts[0]] : pr.pts;
      const uv = pts.map(toUVp);
      // The decorated edge each segment lies on (its ends and middle), or null.
      const keys = [];
      for (let j = 0; j + 1 < uv.length; j++) { const m = [(uv[j][0] + uv[j + 1][0]) / 2, (uv[j][1] + uv[j + 1][1]) / 2]; keys.push(geo.find((g) => g.on(uv[j]) && g.on(uv[j + 1]) && g.on(m))?.k ?? null); }
      if (!keys.some(Boolean)) continue;
      const out = [];
      let start = 0;
      for (let j = 1; j <= keys.length; j++) {
        if (j < keys.length && keys[j] === keys[start]) continue;
        const run = pts.slice(start, j + 1); const k = keys[start];
        if (!k) out.push({ ...pr, closed: false, pts: run });
        else if (!deco[k].hidden) out.push({ ...pr, closed: false, pts: run, w: deco[k].weight, color: deco[k].color, dash: STYLE_DASH[deco[k].style] ?? null, decorated: true });
        start = j;
      }
      prims.splice(i, 1, ...out);
    }
  }
});
function segDist(p, a, b) {
  const d = sub2(b, a); const l2 = d[0] * d[0] + d[1] * d[1] || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
  return dist2(p, add2(a, d, t));
}

// A page from an SVG template: its lines and texts (editable fields filled in) instead of the built-in frame.
PAGE_HOOKS.unshift((prims, { page, W, H }) => {
  if (page.props.Template !== 'Custom' || !page.props.TemplateSvg) return;
  const t = svgTemplate(page.props.TemplateSvg, parseFields(page.props.TemplateFields), W, H);
  for (const pl of t.polylines) prims.push({ t: 'line', pts: pl, w: LINE.thin, color: '#000000', dash: null, layer: 'FRAME', owner: page.name });
  for (const x of t.texts) prims.push({ t: 'text', p: x.p, text: x.text, size: x.size, anchor: x.anchor, rot: 0, color: '#000000', layer: 'FRAME', owner: page.name, ...(x.field ? { field: x.field } : {}) });
});

// Cosmetic lines with their own width.
{
  const draw = ITEM_DRAWERS.get('td.cosmetic');
  if (draw && !draw.widthAware) {
    const wrapped = (prims, o, r, ctx) => {
      const n = prims.length;
      draw(prims, o, r, ctx);
      const w = num(o.props.LineWidth);
      if (w > 0) for (let i = n; i < prims.length; i++) if (prims[i].t === 'line') prims[i].w = w;
    };
    wrapped.widthAware = true;
    ITEM_DRAWERS.set('td.cosmetic', wrapped);
  }
}

// Dimensions: the true 3D length between two vertices, and chamfers (length × angle).
{
  const def = typeOf('td.dimension');
  if (def && !def.gapsBuild) {
    const base = def.build;
    def.gapsBuild = true;
    def.build = (obj, ctx) => {
      const out = base(obj, ctx);
      if (obj.props.TrueLength && out?.td) {
        const pts = points3d(ctx, obj.props.References);
        if (pts.length >= 2) { const v = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]); out.td.value = v; out.value = v; }
      }
      if (obj.props.Chamfer && out?.td?.points?.length >= 2) {
        const [a, b] = out.td.points;
        out.td.chamfer = chamferAngle(a, b, obj.props.DimType === 'DistanceY' ? 'y' : 'x');
      }
      return out;
    };
  }
}
/** The 3D points of vertex (or line edge end) references, in order. */
function points3d(ctx, refs) {
  const out = [];
  const oc = ctx.R.getOC?.();
  for (const ref of refs ?? []) {
    const shape = ctx.doc.results.get(ref.obj)?.shape;
    if (!shape) continue;
    for (const sub of ref.subs ?? []) {
      const el = subElement(shape, sub);
      if (!el) continue;
      if (/^Vertex/.test(sub) && oc) { const p = oc.BRep_Tool.Pnt(el.wrapped); out.push([p.X(), p.Y(), p.Z()]); p.delete?.(); } else if (/^Edge/.test(sub)) { const a = el.startPoint; const b = el.endPoint; out.push([a.x, a.y, a.z], [b.x, b.y, b.z]); }
    }
  }
  return out;
}

// The face centre line: along the long axis of the face as the view shows it.
{
  const def = typeOf('td.centerLine');
  if (def && !def.gapsBuild) {
    const base = def.build;
    def.gapsBuild = true;
    def.build = (obj, ctx) => {
      if (obj.props.Mode !== 'Face') return base(obj, ctx);
      const bp = baseProjection(ctx.result(obj.props.View), obj.props.SubView);
      if (!bp) throw new Error('the view has no projection');
      const pts = [];
      for (const ref of obj.props.References ?? []) {
        const shape = ctx.doc.results.get(ref.obj)?.shape;
        for (const sub of ref.subs ?? []) {
          const face = shape && /^Face/.test(sub) ? subElement(shape, sub) : null;
          if (!face) continue;
          for (const e of face.edges ?? []) for (let i = 0; i <= 8; i++) { const p = e.pointAt(i / 8); pts.push(toUV([p.x, p.y, p.z], bp.basis)); }
        }
      }
      const seg = principalSegment(pts);
      if (!seg) throw new Error('pick a face');
      return { td: { kind: 'centerLine', segment: seg } };
    };
  }
}

// ───────────────────────── command helpers

const editorOpen = (app) => app.hasDoc() && Boolean(pageFocus.view);
const selectedOf = (app, pred) => (app.selectedObjects?.() ?? []).map((n) => app.doc().get(n)).filter((o) => o && pred(o));
const dims = (app, types = null) => selectedOf(app, (o) => o.type === 'td.dimension' && (!types || types.includes(o.props.DimType)));
const lineDefaults = (app) => ({ style: 'Solid', color: '#000000', width: 0, cascade: 7, delta: 2, ...(app.settings?.().tdLineDefaults ?? {}) });

/** A command that picks on the open page: the tool collects `count` (or, with `min`, any number: Enter) picks. */
function pickCommand(id, { icon, ko, en, tipKo, tipEn, want = 'any', count = null, min = null, status, accept = null, ready = null, done, paper = false }) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn, enabled: editorOpen,
    run: (app) => {
      pageFocus.view.startTool({
        kind: 'picks', want, count, min, paper, ready, status: tr(app, ...status),
        accept: accept ? (s, i) => accept(app, s, i) : null,
        done: (picks, view, sub) => done(app, picks, view, sub),
      });
      return 'picking';
    },
  });
}
const needKind = (kinds, ko, en) => (app, s, i) => (kinds(i).includes(s.kind) ? null : tr(app, ko, en));
const uvOf = (s) => s.uv;
const ptRef = (s) => (s.ref ? [{ obj: s.ref.obj, subs: [s.ref.sub] }] : []);
/** Adds a cosmetic item on the page that holds the view (one undo step). */
async function addCosmetic(app, label, view, sub, props) {
  const d = lineDefaults(app);
  return onPage(app, label, (doc, page) => addToPage(doc, page, 'td.cosmetic', { View: view, SubView: sub, Style: d.style, Color: d.color, LineWidth: d.width, ...props }), { open: false });
}
const P3 = (p) => [r4(p[0]), r4(p[1]), 0];

// ───────────────────────── views on the page

for (const [id, mode, icon, ko, en] of [
  ['td.alignVertsH', 'horizontal', 'tdAlignVertsH', '두 점 가로 맞춤', 'Align vertices horizontally'],
  ['td.alignVertsV', 'vertical', 'tdAlignVertsV', '두 점 세로 맞춤', 'Align vertices vertically'],
]) {
  pickCommand(id, {
    icon, ko, en, tipKo: `뷰를 돌려 누른 두 꼭짓점(또는 모서리 하나)이 ${mode === 'horizontal' ? '가로' : '세로'}로 놓이게 합니다.`, tipEn: `Turns the view so the two clicked vertices (or one edge) lie ${mode}ly.`,
    want: (i) => (i === 0 ? 'any' : 'point'), count: 2, ready: (picks) => picks[0]?.kind === 'line',
    status: ['꼭짓점 두 개 또는 모서리 하나를 누르세요', 'Click two vertices or one edge'],
    accept: (app, s, i) => (i === 0 && s.kind === 'line' ? null : s.kind === 'point' ? null : tr(app, '꼭짓점이나 직선 모서리를 누르세요.', 'Click a vertex or a straight edge.')),
    done: async (app, picks, view) => {
      const o = app.doc().get(view);
      if (!o || !('Rotation' in o.props)) { app.notify?.('info', tr(app, '이 뷰는 돌릴 수 없습니다.', 'This view cannot be turned.')); return null; }
      const [a, b] = picks[0].kind === 'line' ? picks[0].points : [picks[0].uv, picks[1].uv];
      const rot = alignRotation(a, b, num(o.props.Rotation), mode);
      app.transact(id, (doc) => doc.setProp(view, 'Rotation', rot));
      await app.recompute?.();
      pageFocus.view?.render?.();
      return rot;
    },
  });
}

defineCommand('td.lockView', {
  icon: 'tdLockView', ko: '뷰 고정·풀기', en: 'Lock / unlock view', tipKo: '고른 뷰를 끌어도 움직이지 않게 하거나 다시 움직이게 합니다.', tipEn: 'Locks the selected views in place on the page, or unlocks them.',
  enabled: (app) => app.hasDoc() && selectedOf(app, isView).length > 0,
  checked: (app) => { const v = selectedOf(app, isView); return v.length > 0 && v.every((o) => o.props.LockPosition); },
  run: (app) => {
    const views = selectedOf(app, isView);
    const lock = !views.every((o) => o.props.LockPosition);
    app.transact('td.lockView', (doc) => { for (const o of views) doc.setProp(o.name, 'LockPosition', lock); });
    pageFocus.view?.render?.();
    return lock;
  },
});

/** The pages of the document other than those holding the view. */
const otherPages = (app, name) => app.doc().ofType('td.page').filter((p) => !(p.props.Items ?? []).includes(name));
/** What goes along with a view: the items that point at it (dimensions, annotations, cosmetics). */
export function itemsOfView(doc, view) {
  return doc.list().filter((o) => o.type.startsWith('td.') && o.name !== view && [o.props.View, o.props.BaseView, ...(o.props.Views ?? [])].includes(view)).map((o) => o.name);
}
/** Moves (or shares) a view and what goes along with it from its page to another. */
export function moveViewTo(doc, view, target, { share = false } = {}) {
  const along = share ? [] : itemsOfView(doc, view);
  const names = [view, ...along];
  if (!share) for (const p of doc.ofType('td.page')) if (p.name !== target && (p.props.Items ?? []).some((n) => names.includes(n))) doc.setProp(p.name, 'Items', p.props.Items.filter((n) => !names.includes(n)));
  const items = doc.get(target).props.Items ?? [];
  doc.setProp(target, 'Items', [...items, ...names.filter((n) => !items.includes(n))]);
  return names;
}
for (const [id, share, icon, ko, en, tipKo, tipEn] of [
  ['td.moveView', false, 'tdMoveView', '뷰를 다른 페이지로', 'Move view', '고른 뷰를 치수·주석과 함께 다른 페이지로 옮깁니다.', 'Moves the selected view with its dimensions and annotations to another page.'],
  ['td.shareView', true, 'tdShareView', '뷰 함께 쓰기', 'Share view', '고른 뷰를 다른 페이지에도 보여 줍니다(복사가 아니라 같은 뷰).', 'Shows the selected view on another page too (the same view, not a copy).'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc() && selectedOf(app, isView).length === 1 && otherPages(app, selectedOf(app, isView)[0].name).length > 0,
    run: async (app) => {
      const view = selectedOf(app, isView)[0];
      const pages = otherPages(app, view.name);
      const v = await app.form({ ko, en, icon, fields: [{ key: 'page', kind: 'enum', ko: '페이지', en: 'Page', value: pages[0].name, options: pages.map((p) => ({ value: p.name, ko: p.label, en: p.label })) }] });
      if (!v) return null;
      let names;
      app.transact(id, (doc) => { names = moveViewTo(doc, view.name, v.page, { share }); });
      await app.recompute?.();
      pageFocus.view?.render?.();
      return names;
    },
  });
}

// Clip groups: the selected views go in or out of the selected clip.
for (const [id, add, icon, ko, en, tipKo, tipEn] of [
  ['td.clipAdd', true, 'tdClipAdd', '잘라 보기 틀에 넣기', 'Add view to clip group', '고른 뷰를 함께 고른 잘라 보기 틀에 넣습니다.', 'Puts the selected views in the selected clip group.'],
  ['td.clipRemove', false, 'tdClipRemove', '잘라 보기 틀에서 빼기', 'Remove view from clip group', '고른 뷰를 그 뷰가 든 잘라 보기 틀에서 뺍니다.', 'Takes the selected views out of the clip groups that hold them.'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc() && selectedOf(app, isView).length > 0 && (add ? selectedOf(app, (o) => o.type === 'td.clip').length === 1 : app.doc().ofType('td.clip').some((c) => selectedOf(app, isView).some((v) => (c.props.Views ?? []).includes(v.name)))),
    run: async (app) => {
      const views = selectedOf(app, isView).map((o) => o.name);
      const clips = add ? selectedOf(app, (o) => o.type === 'td.clip') : app.doc().ofType('td.clip').filter((c) => views.some((v) => (c.props.Views ?? []).includes(v)));
      app.transact(id, (doc) => {
        for (const c of clips) {
          const cur = doc.get(c.name).props.Views ?? [];
          doc.setProp(c.name, 'Views', add ? [...cur, ...views.filter((v) => !cur.includes(v))] : cur.filter((v) => !views.includes(v)));
        }
      });
      await app.recompute?.();
      pageFocus.view?.render?.();
      return clips.map((c) => c.name);
    },
  });
}

// ───────────────────────── pages: title block and SVG templates

const TITLE_FIELDS = [['Title', '제목', 'Title'], ['DrawingNumber', '도면 번호', 'Drawing number'], ['Author', '작성자', 'Drawn by'], ['Checker', '검토자', 'Checked by'], ['Company', '회사', 'Company'], ['Date', '날짜', 'Date'], ['Revision', '개정', 'Revision'], ['Material', '재료', 'Material'], ['SheetNumber', '장 번호', 'Sheet']];
/** What the title block can be filled with from the document: its name, today, the sheet's place among the pages. */
export function titleDefaults(doc, page, today = new Date()) {
  const pages = doc.ofType('td.page');
  const i = pages.findIndex((p) => p.name === page.name);
  return { Title: page.props.Title || doc.label || '', Date: today.toISOString().slice(0, 10), SheetNumber: `${i + 1}/${pages.length}` };
}
defineCommand('td.fillTemplate', {
  icon: 'tdFillTemplate', ko: '양식 칸 채우기', en: 'Fill template fields', tipKo: '표제란(또는 사용자 양식)의 칸을 한 번에 채웁니다. 문서 이름·오늘 날짜·장 번호를 미리 넣어 둡니다.', tipEn: 'Fills in the title block (or the custom template) fields at once, starting from the document name, today and the sheet number.',
  enabled: (app) => app.hasDoc() && Boolean(activePage(app)),
  run: async (app) => {
    const page = activePage(app); const doc = app.doc();
    const auto = titleDefaults(doc, page);
    const custom = page.props.Template === 'Custom' ? svgTemplate(page.props.TemplateSvg, {}, 1, 1).fields : [];
    const cur = parseFields(page.props.TemplateFields);
    const fields = custom.length
      ? custom.map((f) => ({ key: `f:${f}`, kind: 'string', ko: f, en: f, value: cur[f] ?? (/date/i.test(f) ? auto.Date : /title/i.test(f) ? auto.Title : '') }))
      : TITLE_FIELDS.map(([k, ko, en]) => ({ key: k, kind: 'string', ko, en, value: page.props[k] || auto[k] || '' }));
    const v = await app.form({ ko: '양식 칸 채우기', en: 'Fill template fields', icon: 'tdFillTemplate', fields });
    if (!v) return null;
    app.transact('td.fillTemplate', (d) => {
      if (custom.length) d.setProp(page.name, 'TemplateFields', fieldsText(Object.fromEntries(custom.map((f) => [f, v[`f:${f}`] ?? '']))));
      else for (const [k] of TITLE_FIELDS) d.setProp(page.name, k, v[k] ?? '');
    });
    await app.recompute?.();
    pageFocus.view?.render?.();
    return page.name;
  },
});
defineCommand('td.pageFromTemplate', {
  icon: 'tdPageSvgTemplate', ko: 'SVG 양식으로 새 페이지…', en: 'New page from SVG template…', tipKo: 'SVG 파일을 양식으로 쓰는 페이지를 만듭니다. data-field="이름" 이 붙은 글은 채울 수 있는 칸이 됩니다.', tipEn: 'Makes a page with an SVG file as its template; texts with data-field="Name" become fields you can fill in.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const [f] = await app.openFilesWith({ accept: '.svg' });
    if (!f) return null;
    const svg = typeof f.text === 'string' ? f.text : new TextDecoder().decode(f.bytes);
    if (!/<svg\b/i.test(svg)) { app.notify?.('error', tr(app, 'SVG 파일이 아닙니다.', 'This is not an SVG file.')); return null; }
    const w = /\swidth\s*=\s*["']([\d.]+)\s*mm/i.exec(svg); const h = /\sheight\s*=\s*["']([\d.]+)\s*mm/i.exec(svg);
    const landscape = !(w && h) || Number(w[1]) >= Number(h[1]);
    const paper = w && h ? nearestPaper(Number(w[1]), Number(h[1])) : 'A3';
    const t = svgTemplate(svg, {}, 1, 1);
    let made;
    app.transact('td.pageFromTemplate', (doc) => {
      made = newPage(doc, { paper, orientation: landscape ? 'Landscape' : 'Portrait', template: 'Custom' });
      doc.setProp(made.name, 'TemplateSvg', svg);
      doc.setProp(made.name, 'TemplateFields', fieldsText(Object.fromEntries(t.fields.map((k) => [k, /date/i.test(k) ? new Date().toISOString().slice(0, 10) : '']))));
    });
    await app.recompute?.();
    app.openPage?.(made.name);
    return made.name;
  },
});
const PAPER_MM = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841], Letter: [279.4, 215.9] };
function nearestPaper(w, h) {
  const [a, b] = [Math.max(w, h), Math.min(w, h)];
  let best = 'A3'; let bd = Infinity;
  for (const [k, [x, y]] of Object.entries(PAPER_MM)) { const d = Math.abs(x - a) + Math.abs(y - b); if (d < bd) { bd = d; best = k; } }
  return best;
}

// ───────────────────────── vertices, lines and circles picked on the page

pickCommand('td.cosVertexOffset', {
  icon: 'tdCosVertexOffset', ko: '띄운 보조 점', en: 'Offset vertex', tipKo: '누른 꼭짓점에서 가로·세로로 띄운 곳에 보조 점을 찍습니다.', tipEn: 'Puts a cosmetic vertex at a distance across and up from the clicked vertex.',
  want: 'point', count: 1, status: ['기준 꼭짓점을 누르세요', 'Click the base vertex'],
  done: async (app, [s], view, sub) => {
    const v = await app.form({ ko: '띄운 보조 점', en: 'Offset vertex', icon: 'tdCosVertexOffset', fields: [{ key: 'dx', kind: 'length', ko: '가로 (X)', en: 'Across (X)', value: 10 }, { key: 'dy', kind: 'length', ko: '세로 (Y)', en: 'Up (Y)', value: 10 }] });
    if (!v) return null;
    return addCosmetic(app, 'td.cosVertexOffset', view, sub, { Kind: 'Vertex', Points: [P3(add2(s.uv, [num(v.dx), num(v.dy)]))] });
  },
});
pickCommand('td.vertexAtIntersection', {
  icon: 'tdVertexIntersection', ko: '교차점 보조 점', en: 'Vertex at intersection', tipKo: '누른 두 모서리(직선·원)가 만나는 곳마다 보조 점을 찍습니다.', tipEn: 'Puts cosmetic vertices where the two clicked edges (lines, circles) cross.',
  want: 'line', count: 2, status: ['모서리 두 개를 누르세요', 'Click two edges'],
  accept: needKind(() => ['line', 'circle'], '직선이나 원 모서리를 누르세요.', 'Click a line or a circle.'),
  done: async (app, [p, q], view, sub) => {
    const pts = edgeIntersections(p, q);
    if (!pts.length) { app.notify?.('info', tr(app, '두 모서리가 만나지 않습니다.', 'The two edges do not cross.')); return null; }
    return addCosmetic(app, 'td.vertexAtIntersection', view, sub, { Kind: 'Vertex', Points: pts.map(P3) });
  },
});
for (const [id, perpendicular, icon, ko, en] of [
  ['td.lineParallel', false, 'tdLineParallel', '평행 보조 선', 'Parallel line'],
  ['td.linePerpendicular', true, 'tdLinePerpendicular', '수직 보조 선', 'Perpendicular line'],
]) {
  pickCommand(id, {
    icon, ko, en, tipKo: `먼저 누른 직선에 ${perpendicular ? '수직' : '평행'}하고 다음에 누른 꼭짓점을 지나는 보조 선을 그립니다.`, tipEn: `Draws a cosmetic line ${perpendicular ? 'perpendicular' : 'parallel'} to the first clicked edge through the vertex clicked next.`,
    want: (i) => (i === 0 ? 'line' : 'point'), count: 2, status: ['직선 모서리, 그다음 꼭짓점을 누르세요', 'Click a straight edge, then a vertex'],
    accept: needKind((i) => (i === 0 ? ['line'] : ['point', 'circle']), '직선 모서리, 그다음 점을 누르세요.', 'Click a straight edge, then a point.'),
    done: (app, [l, p], view, sub) => addCosmetic(app, id, view, sub, { Kind: 'Line', Points: lineThrough(l.points[0], l.points[1], p.uv, perpendicular).map(P3) }),
  });
}
pickCommand('td.cosCircle2Pt', {
  icon: 'tdCosCircle2Pt', ko: '중심과 점 보조 원', en: 'Cosmetic circle by centre and point', tipKo: '누른 꼭짓점을 중심으로, 다음에 누른 꼭짓점을 지나는 보조 원을 그립니다.', tipEn: 'Draws a cosmetic circle centred on the first clicked vertex through the second.',
  want: 'point', count: 2, status: ['중심, 그다음 원 위의 점을 누르세요', 'Click the centre, then a point on the circle'],
  done: (app, [c, p], view, sub) => addCosmetic(app, 'td.cosCircle2Pt', view, sub, { Kind: 'Circle', Points: [P3(c.uv)], Radius: r4(dist2(c.uv, p.uv)) }),
});
pickCommand('td.cosCircle3Pt', {
  icon: 'tdCosCircle3Pt', ko: '세 점 보조 원', en: 'Cosmetic circle by 3 points', tipKo: '누른 세 꼭짓점을 지나는 보조 원을 그립니다.', tipEn: 'Draws a cosmetic circle through the three clicked vertices.',
  want: 'point', count: 3, status: ['원 위의 점 세 개를 누르세요', 'Click three points on the circle'],
  done: async (app, picks, view, sub) => {
    const c = circleThrough3(...picks.map(uvOf));
    if (!c) { app.notify?.('info', tr(app, '세 점이 한 줄에 있습니다.', 'The three points are in a line.')); return null; }
    return addCosmetic(app, 'td.cosCircle3Pt', view, sub, { Kind: 'Circle', Points: [P3(c.c)], Radius: r4(c.r) });
  },
});
pickCommand('td.holeCircle', {
  icon: 'tdHoleCircle', ko: '볼트 구멍 원', en: 'Bolt circle centre lines', tipKo: '구멍(원)을 셋 이상 누르고 Enter: 구멍 중심을 지나는 원 중심선과 구멍마다 반지름 방향 중심선을 그립니다.', tipEn: 'Click three or more holes (circles), then Enter: a centre-line circle through their centres and a radial centre line through each hole.',
  want: 'circle', min: 3, status: ['구멍을 셋 이상 누르고 Enter', 'Click three or more holes, then Enter'],
  accept: needKind(() => ['circle'], '원을 누르세요.', 'Click a circle.'),
  done: async (app, picks, view, sub) => {
    const fit = fitCircle(picks.map(uvOf));
    if (!fit) { app.notify?.('info', tr(app, '구멍 중심들이 원 위에 있지 않습니다.', 'The hole centres are not on a circle.')); return null; }
    const made = [];
    await onPage(app, 'td.holeCircle', (doc, page) => {
      made.push(addToPage(doc, page, 'td.cosmetic', { Kind: 'Circle', View: view, SubView: sub, Points: [P3(fit.c)], Radius: r4(fit.r), Style: 'Center' }).name);
      for (const h of picks) {
        const d = unit2(sub2(h.uv, fit.c)); const ext = (h.r ?? 2) + 2;
        made.push(addToPage(doc, page, 'td.cosmetic', { Kind: 'Line', View: view, SubView: sub, Points: [P3(add2(h.uv, d, -ext)), P3(add2(h.uv, d, ext))], Style: 'Center' }).name);
      }
    }, { open: false });
    return made;
  },
});

// Decorate lines: restyle or hide the clicked edges of a view.
pickCommand('td.decorateLine', {
  icon: 'tdDecorateLine', ko: '모서리 꾸미기', en: 'Decorate line', tipKo: '뷰의 모서리를 누르고 Enter: 고른 모서리의 선 모양·색·굵기를 바꾸거나 숨깁니다.', tipEn: 'Click edges of a view, then Enter: changes their line style, colour and width, or hides them.',
  want: 'line', min: 1, status: ['꾸밀 모서리를 누르고 Enter', 'Click the edges to decorate, then Enter'],
  accept: (app, s) => (s.ref && (s.kind === 'line' || s.kind === 'circle') ? null : tr(app, '뷰의 모서리를 누르세요.', 'Click an edge of the view.')),
  done: async (app, picks, view) => {
    const d = lineDefaults(app);
    const v = await app.form({ ko: '모서리 꾸미기', en: 'Decorate line', icon: 'tdDecorateLine', fields: [
      { key: 'style', kind: 'enum', ko: '선 모양', en: 'Line style', value: d.style, options: Object.keys(STYLE_DASH).map((k) => ({ value: k, ...STYLE_LABELS[k] })) },
      { key: 'color', kind: 'color', ko: '색', en: 'Colour', value: d.color },
      { key: 'width', kind: 'length', ko: '굵기', en: 'Width', value: d.width || LINE.visible },
      { key: 'hidden', kind: 'bool', ko: '숨기기', en: 'Hide', value: false },
    ] });
    if (!v) return null;
    const doc = app.doc();
    const map = parseEdgeStyles(doc.get(view).props.EdgeStyles);
    for (const s of picks) map[`${s.ref.obj}.${s.ref.sub}`] = { style: v.style, color: v.color || '#000000', weight: num(v.width, LINE.visible) || LINE.visible, hidden: Boolean(v.hidden) };
    app.transact('td.decorateLine', (dd) => dd.setProp(view, 'EdgeStyles', edgeStylesText(map)));
    await app.recompute?.();
    pageFocus.view?.render?.();
    return Object.keys(map);
  },
});
const STYLE_LABELS = { Solid: lbl('실선', 'Solid'), Dashed: lbl('파선', 'Dashed'), Center: lbl('1점 쇄선', 'Centre'), Phantom: lbl('2점 쇄선', 'Phantom') };

// ───────────────────────── dimensions picked on the page

for (const [id, axis, icon, ko, en] of [
  ['td.dimChamferH', 'x', 'tdChamferH', '가로 모따기 치수', 'Horizontal chamfer dimension'],
  ['td.dimChamferV', 'y', 'tdChamferV', '세로 모따기 치수', 'Vertical chamfer dimension'],
]) {
  pickCommand(id, {
    icon, ko, en, tipKo: `누른 모따기 모서리에 ${axis === 'x' ? '가로' : '세로'} 길이 × 각도 치수를 넣습니다.`, tipEn: `Dimensions the clicked chamfer edge as its ${axis === 'x' ? 'horizontal' : 'vertical'} length × angle.`,
    want: 'line', count: 1, status: ['모따기 모서리를 누르세요', 'Click the chamfer edge'],
    accept: needKind(() => ['line'], '직선 모서리를 누르세요.', 'Click a straight edge.'),
    done: (app, [l], view, sub) => onPage(app, id, (doc, page) => addToPage(doc, page, 'td.dimension', {
      DimType: axis === 'x' ? 'DistanceX' : 'DistanceY', View: view, SubView: sub, Chamfer: true, Offset: 8,
      ...(l.ref ? { References: [{ obj: l.ref.obj, subs: [l.ref.sub] }] } : { Points: l.points.map(P3) }),
    }), { open: false }),
  });
}
pickCommand('td.dimAxoLength', {
  icon: 'tdDimAxoLength', ko: '등각 실제 길이 치수', en: 'Axonometric length dimension', tipKo: '등각 뷰에서 누른 두 꼭짓점 사이의 실제(3D) 길이를 잽니다.', tipEn: 'Measures the true (3D) length between two vertices clicked in an axonometric view.',
  want: 'point', count: 2, status: ['꼭짓점 두 개를 누르세요', 'Click two vertices'],
  accept: (app, s) => (s.kind === 'point' && s.ref ? null : tr(app, '모델의 꼭짓점을 누르세요.', 'Click a vertex of the model.')),
  done: (app, picks, view, sub) => onPage(app, 'td.dimAxoLength', (doc, page) => addToPage(doc, page, 'td.dimension', { DimType: 'Distance', View: view, SubView: sub, TrueLength: true, Offset: 8, References: picks.flatMap(ptRef) }), { open: false }),
});
defineCommand('td.dimRepair', {
  icon: 'tdDimRepair', ko: '치수 참조 고치기', en: 'Repair dimension', tipKo: '고른 치수가 가리킬 꼭짓점·모서리를 페이지에서 다시 누릅니다(값은 새 참조를 따릅니다).', tipEn: 'Click again on the page what the selected dimension should point at (its value follows the new references).',
  enabled: (app) => editorOpen(app) && dims(app).length === 1,
  run: (app) => {
    const dim = dims(app)[0];
    const t = dim.props.DimType;
    const circle = t === 'Radius' || t === 'Diameter';
    const n = circle ? 1 : t === 'Angle' ? 2 : t === 'Angle3' ? 3 : t === 'ArcLength' ? 1 : 2;
    pageFocus.view.startTool({
      kind: 'picks', want: circle || t === 'ArcLength' ? 'circle' : t === 'Angle' ? 'line' : 'point', count: n,
      status: tr(app, `${dim.label}: 새 참조 ${n}개를 누르세요`, `${dim.label}: click ${n} new reference${n > 1 ? 's' : ''}`),
      done: async (picks, view, sub) => {
        const refs = picks.filter((s) => s.ref).map((s) => ({ obj: s.ref.obj, subs: [s.ref.sub] }));
        app.transact('td.dimRepair', (doc) => {
          doc.setProp(dim.name, 'View', view); doc.setProp(dim.name, 'SubView', sub);
          doc.setProp(dim.name, 'References', refs);
          if (refs.length < picks.length) doc.setProp(dim.name, 'Points', picks.map((s) => P3(s.uv)));
        });
        await app.recompute?.();
        pageFocus.view?.render?.();
        return dim.name;
      },
    });
    return 'picking';
  },
});

// ───────────────────────── dimensions: line up, cascade, oblique chains, format

/** The selected dimensions with their page handle (where their line is): [{ name, offset, handle }]. */
function dimsWithHandles(app, kinds) {
  const page = activePage(app);
  if (!page) return [];
  const model = composePage(app.doc(), page.name);
  return dims(app).map((o) => ({ name: o.name, offset: num(o.props.Offset), handle: model.handles.get(o.name) })).filter((d) => d.handle && kinds.includes(d.handle.kind));
}
async function setOffsets(app, label, map) {
  app.transact(label, (doc) => { for (const [n, off] of Object.entries(map)) doc.setProp(n, 'Offset', off); });
  await app.recompute?.();
  pageFocus.view?.render?.();
  return map;
}
for (const [kind, word, wordKo] of [['x', 'Horizontal', '가로'], ['y', 'Vertical', '세로'], ['aligned', 'Oblique', '빗']]) {
  const tag = kind === 'x' ? 'H' : kind === 'y' ? 'V' : 'Oblique';
  defineCommand(`td.posChain${tag}`, {
    icon: `tdPosChain${tag}`, ko: `${wordKo} 치수 한 줄로`, en: `Line up ${word.toLowerCase()} dimensions`, tipKo: `고른 ${wordKo} 치수들을 첫 치수와 같은 치수선 위로 모읍니다.`, tipEn: `Puts the selected ${word.toLowerCase()} dimensions on the dimension line of the first one.`,
    enabled: (app) => app.hasDoc() && dims(app).length >= 2,
    run: (app) => { const d = dimsWithHandles(app, [kind]); return d.length >= 2 ? setOffsets(app, `td.posChain${tag}`, chainOffsets(d)) : null; },
  });
  defineCommand(`td.cascade${tag}`, {
    icon: `tdCascade${tag}`, ko: `${wordKo} 치수 층층이`, en: `Cascade ${word.toLowerCase()} dimensions`, tipKo: `고른 ${wordKo} 치수들을 가까운 것부터 같은 간격으로 층층이 놓습니다(간격은 선 속성 기본값).`, tipEn: `Stacks the selected ${word.toLowerCase()} dimensions evenly, nearest first (the spacing is in the line attribute defaults).`,
    enabled: (app) => app.hasDoc() && dims(app).length >= 2,
    run: (app) => { const d = dimsWithHandles(app, [kind]); return d.length >= 2 ? setOffsets(app, `td.cascade${tag}`, cascadeOffsets(d, num(lineDefaults(app).cascade, 7))) : null; },
  });
}

/** Vertices picked in the 3D view, ordered along the line from the first to the farthest (oblique chains). */
function obliqueRefs(app) {
  const refs = pickedRefs(app, /^Vertex\d+$/).flatMap((r) => r.subs.map((s) => ({ obj: r.obj, subs: [s] })));
  if (refs.length < 2) return null;
  const shown = viewShowing(app, refs[0].obj);
  if (!shown) return null;
  const bp = baseProjection(app.result(shown.view.name), shown.sub);
  const at = (ref) => bp?.verts?.find((v) => v.obj === ref.obj && v.sub === ref.subs[0])?.uv ?? [0, 0];
  const p0 = at(refs[0]);
  const far = refs.reduce((best, r) => (dist2(at(r), p0) > dist2(at(best), p0) ? r : best), refs[0]);
  const d = unit2(sub2(at(far), p0));
  refs.sort((a, b) => (at(a)[0] - p0[0]) * d[0] + (at(a)[1] - p0[1]) * d[1] - ((at(b)[0] - p0[0]) * d[0] + (at(b)[1] - p0[1]) * d[1]));
  return { refs, shown };
}
for (const [id, chain, icon, ko, en, tipKo, tipEn] of [
  ['td.dimChainOblique', true, 'tdDimChainOblique', '빗 연속 치수', 'Oblique chain dimensions', '3D 보기에서 고른 꼭짓점들 사이를 하나씩 이어 빗(정렬) 치수를 넣습니다.', 'Dimensions the vertices picked in the 3D view one after the other along their line (aligned).'],
  ['td.dimCoordOblique', false, 'tdDimCoordOblique', '빗 누진 치수', 'Oblique coordinate dimensions', '3D 보기에서 고른 첫 꼭짓점에서 나머지 각각까지 빗(정렬) 치수를 층층이 넣습니다.', 'Dimensions every vertex picked in the 3D view from the first one along their line (aligned), stacked.'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn,
    enabled: (app) => app.hasDoc() && pickedRefs(app, /^Vertex\d+$/).reduce((a, r) => a + r.subs.length, 0) >= 2,
    run: async (app) => {
      const got = obliqueRefs(app);
      if (!got) { app.notify?.('warning', tr(app, '고른 꼭짓점을 보여 주는 뷰가 페이지에 없습니다.', 'No view on the page shows the picked vertices.')); return null; }
      const { refs, shown } = got;
      const step = num(lineDefaults(app).cascade, 7);
      const made = await onPage(app, id, (doc, page) => refs.slice(1).map((r, i) => addToPage(doc, page, 'td.dimension', {
        DimType: 'Distance', View: shown.view.name, SubView: shown.sub, References: chain ? [refs[i], r] : [refs[0], r], Offset: chain ? 8 : 8 + i * step,
      })));
      return (made ?? []).map((o) => o.name);
    },
  });
}

async function eachDim(app, label, fn) {
  const list = dims(app);
  app.transact(label, (doc) => { for (const o of list) fn(doc, o); });
  await app.recompute?.();
  pageFocus.view?.render?.();
  return list.map((o) => o.name);
}
const hasDims = (app) => app.hasDoc() && dims(app).length > 0;
for (const [id, delta, icon, ko, en] of [['td.decimalsUp', 1, 'tdDecimalsUp', '소수 자릿수 늘리기', 'Increase decimals'], ['td.decimalsDown', -1, 'tdDecimalsDown', '소수 자릿수 줄이기', 'Decrease decimals']]) {
  defineCommand(id, {
    icon, ko, en, tipKo: `고른 치수의 소수 자릿수를 하나 ${delta > 0 ? '늘립' : '줄입'}니다.`, tipEn: `${delta > 0 ? 'Adds' : 'Takes away'} one decimal place on the selected dimensions.`,
    enabled: hasDims,
    run: (app) => eachDim(app, id, (doc, o) => doc.setProp(o.name, 'Decimals', Math.max(0, Math.min(6, num(o.props.Decimals, 2) + delta)))),
  });
}
for (const [id, kind, icon, ko, en, tipKo, tipEn] of [
  ['td.prefixDiameter', 'diameter', 'tdPrefixDiameter', '지름 기호 넣기', 'Insert ⌀ prefix', '고른 치수 앞에 지름 기호 ⌀ 를 붙입니다.', 'Puts the diameter sign ⌀ in front of the selected dimensions.'],
  ['td.prefixSquare', 'square', 'tdPrefixSquare', '정사각 기호 넣기', 'Insert □ prefix', '고른 치수 앞에 정사각 기호 □ 를 붙입니다.', 'Puts the square sign □ in front of the selected dimensions.'],
  ['td.prefixRepeat', 'repeat', 'tdPrefixRepeat', '개수 넣기 (n×)', 'Insert repetition (n×)', '고른 치수 앞에 같은 것의 개수 n× 를 붙입니다.', 'Puts a count of equal features (n×) in front of the selected dimensions.'],
  ['td.prefixRemove', 'remove', 'tdPrefixRemove', '앞 기호 지우기', 'Remove prefix', '고른 치수 앞의 ⌀·□·n× 기호를 지웁니다.', 'Removes the ⌀, □ and n× signs in front of the selected dimensions.'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn, enabled: hasDims,
    run: async (app) => {
      let count = 2;
      if (kind === 'repeat') {
        const v = await app.form({ ko, en, icon, fields: [{ key: 'n', kind: 'int', ko: '개수', en: 'Count', value: 4, min: 1 }] });
        if (!v) return null;
        count = num(v.n, 2);
      }
      return eachDim(app, id, (doc, o) => doc.setProp(o.name, 'Prefix', withPrefix(o.props.Prefix, kind, count)));
    },
  });
}

// ───────────────────────── lines: attributes, defaults, extend and shorten

const lineItems = (app) => selectedOf(app, (o) => (o.type === 'td.cosmetic' && o.props.Kind !== 'Vertex') || o.type === 'td.centerLine');
defineCommand('td.lineAttributes', {
  icon: 'tdLineAttrChange', ko: '선 속성 바꾸기', en: 'Change line attributes', tipKo: '고른 보조 선·원·중심선의 선 모양·색·굵기를 한 번에 바꿉니다.', tipEn: 'Changes the line style, colour and width of the selected cosmetic lines, circles and centre lines at once.',
  enabled: (app) => app.hasDoc() && lineItems(app).length > 0,
  run: async (app) => {
    const d = lineDefaults(app);
    const v = await app.form({ ko: '선 속성 바꾸기', en: 'Change line attributes', icon: 'tdLineAttrChange', fields: [
      { key: 'style', kind: 'enum', ko: '선 모양', en: 'Line style', value: d.style, options: Object.keys(STYLE_DASH).map((k) => ({ value: k, ...STYLE_LABELS[k] })) },
      { key: 'color', kind: 'color', ko: '색', en: 'Colour', value: d.color },
      { key: 'width', kind: 'length', ko: '굵기 (0 = 보통)', en: 'Width (0 = normal)', value: d.width },
    ] });
    if (!v) return null;
    const list = lineItems(app);
    app.transact('td.lineAttributes', (doc) => {
      for (const o of list) {
        doc.setProp(o.name, 'Color', v.color || '#000000');
        if (o.type === 'td.cosmetic') { doc.setProp(o.name, 'Style', v.style); doc.setProp(o.name, 'LineWidth', num(v.width)); }
      }
    });
    await app.recompute?.();
    pageFocus.view?.render?.();
    return list.map((o) => o.name);
  },
});
defineCommand('td.lineDefaults', {
  icon: 'tdLineAttrDefaults', ko: '선 속성 기본값', en: 'Line attribute defaults', tipKo: '새 보조 선의 모양·색·굵기와 층층이 치수 간격, 늘이기·줄이기 길이의 기본값을 정합니다.', tipEn: 'Sets the style, colour and width of new cosmetic lines, the cascade spacing of dimensions and the extend / shorten length.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const d = lineDefaults(app);
    const v = await app.form({ ko: '선 속성 기본값', en: 'Line attribute defaults', icon: 'tdLineAttrDefaults', fields: [
      { key: 'style', kind: 'enum', ko: '선 모양', en: 'Line style', value: d.style, options: Object.keys(STYLE_DASH).map((k) => ({ value: k, ...STYLE_LABELS[k] })) },
      { key: 'color', kind: 'color', ko: '색', en: 'Colour', value: d.color },
      { key: 'width', kind: 'length', ko: '굵기 (0 = 보통)', en: 'Width (0 = normal)', value: d.width },
      { key: 'cascade', kind: 'length', ko: '층층이 치수 간격', en: 'Cascade spacing', value: d.cascade },
      { key: 'delta', kind: 'length', ko: '늘이기·줄이기 길이', en: 'Extend / shorten length', value: d.delta },
    ] });
    if (!v) return null;
    const next = { style: v.style, color: v.color || '#000000', width: Math.max(0, num(v.width)), cascade: Math.max(1, num(v.cascade, 7)), delta: Math.max(0.1, num(v.delta, 2)) };
    app.updateSettings?.({ tdLineDefaults: next });
    return next;
  },
});
for (const [id, sign, icon, ko, en] of [['td.lineExtend', 1, 'tdLineExtend', '선 늘이기', 'Extend line'], ['td.lineShorten', -1, 'tdLineShorten', '선 줄이기', 'Shorten line']]) {
  defineCommand(id, {
    icon, ko, en, tipKo: `고른 보조 선·중심선의 양 끝을 기본 길이만큼 ${sign > 0 ? '늘입' : '줄입'}니다.`, tipEn: `${sign > 0 ? 'Lengthens' : 'Shortens'} both ends of the selected cosmetic lines and centre lines by the default length.`,
    enabled: (app) => app.hasDoc() && selectedOf(app, (o) => (o.type === 'td.cosmetic' && o.props.Kind === 'Line') || o.type === 'td.centerLine').length > 0,
    run: async (app) => {
      const delta = sign * num(lineDefaults(app).delta, 2);
      const list = selectedOf(app, (o) => (o.type === 'td.cosmetic' && o.props.Kind === 'Line') || o.type === 'td.centerLine');
      app.transact(id, (doc) => {
        for (const o of list) {
          if (o.type === 'td.centerLine') { doc.setProp(o.name, 'Extension', Math.max(0, num(o.props.Extension, 3) + delta)); continue; }
          const pts = o.props.Points ?? [];
          if (pts.length < 2) continue;
          const [a, b] = extendSegment(pts[0], pts.at(-1), delta);
          doc.setProp(o.name, 'Points', [P3(a), ...pts.slice(1, -1), P3(b)]);
        }
      });
      await app.recompute?.();
      pageFocus.view?.render?.();
      return list.map((o) => o.name);
    },
  });
}

defineCommand('td.faceCenterLine', {
  icon: 'tdFaceCenterLine', ko: '면 중심선', en: 'Face centre line', tipKo: '3D 보기에서 고른 면(예: 원통 옆면)의 중심선을 그 면을 보여 주는 뷰에 넣습니다.', tipEn: 'Puts the centre line of the faces picked in the 3D view (e.g. a cylinder side) on the view that shows them.',
  enabled: (app) => app.hasDoc() && pickedRefs(app, /^Face\d+$/).length > 0,
  run: async (app) => {
    const refs = pickedRefs(app, /^Face\d+$/);
    const shown = viewShowing(app, refs[0].obj);
    if (!shown) { app.notify?.('warning', tr(app, '고른 면을 보여 주는 뷰가 페이지에 없습니다.', 'No view on the page shows the picked faces.')); return null; }
    return onPage(app, 'td.faceCenterLine', (doc, page) => addToPage(doc, page, 'td.centerLine', { Mode: 'Face', View: shown.view.name, SubView: shown.sub, References: refs }));
  },
});

// ───────────────────────── menus and toolbars

const wb = WORKBENCHES.get('techdraw');
if (wb && !wb.gapsAdded) {
  wb.gapsAdded = true;
  const flyouts = wb.toolbars.flatMap((t) => t.items).filter((it) => typeof it === 'object' && it.flyout);
  const grow = (icon, ids) => { const f = flyouts.find((x) => x.icon === icon); if (f) for (const id of ids) if (!f.flyout.includes(id)) f.flyout.push(id); return Boolean(f); };
  grow('tdBrokenView', ['td.alignVertsH', 'td.alignVertsV', 'td.lockView', 'td.moveView', 'td.shareView', 'td.clipAdd', 'td.clipRemove']);
  grow('tdDimChain', ['td.dimChainOblique', 'td.dimCoordOblique', 'td.dimChamferH', 'td.dimChamferV', 'td.dimAxoLength', 'td.dimRepair']);
  grow('tdCosmeticLine', ['td.cosVertexOffset', 'td.vertexAtIntersection', 'td.lineParallel', 'td.linePerpendicular', 'td.cosCircle2Pt', 'td.cosCircle3Pt', 'td.holeCircle', 'td.faceCenterLine', 'td.decorateLine', 'td.lineAttributes', 'td.lineDefaults', 'td.lineExtend', 'td.lineShorten']);
  const bar = (id) => wb.toolbars.find((t) => t.id === id);
  bar('td.pages')?.items.push({ flyout: ['td.fillTemplate', 'td.pageFromTemplate'], icon: 'tdFillTemplate', ko: '양식', en: 'Template' });
  bar('td.stacking')?.items.push(
    // One drop-down for laying out dimensions and their text (the row must not wrap at 1500 px);
    // the line attribute tools are in the cosmetic geometry drop-down above.
    { flyout: ['td.posChainH', 'td.posChainV', 'td.posChainOblique', 'td.cascadeH', 'td.cascadeV', 'td.cascadeOblique',
      'td.decimalsUp', 'td.decimalsDown', 'td.prefixDiameter', 'td.prefixSquare', 'td.prefixRepeat', 'td.prefixRemove'], icon: 'tdCascadeH', ko: '치수 배치', en: 'Dimension layout' },
  );
  const menu = wb.menus.find((m) => m.id === 'techdraw');
  if (menu) {
    const sub = (en) => menu.items.find((i) => i.sub?.en === en)?.sub;
    sub('Views')?.items.push('-', 'td.alignVertsH', 'td.alignVertsV', 'td.lockView', 'td.moveView', 'td.shareView', 'td.clipAdd', 'td.clipRemove');
    sub('Dimensions')?.items.push('-', 'td.dimChainOblique', 'td.dimCoordOblique', 'td.dimChamferH', 'td.dimChamferV', 'td.dimAxoLength', 'td.dimRepair',
      { sub: { ko: '치수 한 줄로', en: 'Line up dimensions', icon: 'tdPosChainH', items: ['td.posChainH', 'td.posChainV', 'td.posChainOblique'] } },
      { sub: { ko: '치수 층층이', en: 'Cascade dimensions', icon: 'tdCascadeH', items: ['td.cascadeH', 'td.cascadeV', 'td.cascadeOblique'] } },
      { sub: { ko: '소수 자릿수', en: 'Decimals', icon: 'tdDecimalsUp', items: ['td.decimalsUp', 'td.decimalsDown'] } },
      { sub: { ko: '앞 기호', en: 'Prefix', icon: 'tdPrefixDiameter', items: ['td.prefixDiameter', 'td.prefixSquare', 'td.prefixRepeat', 'td.prefixRemove'] } });
    sub('Annotations')?.items.push('-', 'td.cosVertexOffset', 'td.vertexAtIntersection',
      { sub: { ko: '평행·수직 선', en: 'Parallel / perpendicular line', icon: 'tdLineParallel', items: ['td.lineParallel', 'td.linePerpendicular'] } },
      { sub: { ko: '보조 원', en: 'Cosmetic circles', icon: 'tdCosCircle3Pt', items: ['td.cosCircle2Pt', 'td.cosCircle3Pt'] } },
      'td.holeCircle', 'td.faceCenterLine', 'td.decorateLine',
      { sub: { ko: '선 속성', en: 'Line attributes', icon: 'tdLineAttrChange', items: ['td.lineAttributes', 'td.lineDefaults', '-', 'td.lineExtend', 'td.lineShorten'] } });
    const at = menu.items.indexOf('td.printAll');
    menu.items.splice(at + 1, 0, 'td.fillTemplate', 'td.pageFromTemplate');
  }
}

export const TECHDRAW_GAPS_LOADED = true;
void activeView;
