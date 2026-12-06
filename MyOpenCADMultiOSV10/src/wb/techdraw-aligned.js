// Aligned (revolved) section views of the technical drawing workbench: the cutting line has a bend — two legs
// from a pivot point — and the material on the second leg's side is turned about the line of sight of the base
// view, through the pivot, into the first leg's plane before the section is taken (cad/drawing.js alignedShape).
// Features on a bolt circle or on the arms of a part at an angle so show at their true distance from the centre.
//
// The base view's plane holds the cutting line as three points: the end of leg 1, the pivot, the end of leg 2.
import { defineType, P } from '../core/types.js';
import { defineCommand, WORKBENCHES } from './registry.js';
import { ITEM_TYPES, VIEW_TYPES, projectParts, baseProjection } from './techdraw-types.js';
import { activeView, addToPage, onPage, pageDims } from './techdraw.js';
import { PAGE_HOOKS, frameOf, LINE } from './techdraw-compose.js';
import { alignedShape } from '../cad/drawing.js';
import { add2, sub2, unit2, perp2 } from './techdraw-geom.js';

const T = (app, k, e) => ((app.lang?.() ?? 'ko') === 'ko' ? k : e);
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const lin3 = (basis, u, v, w = 0) => [0, 1, 2].map((i) => basis.x[i] * u + basis.y[i] * v + basis.dir[i] * w);
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
const rot2 = (v, a) => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];

VIEW_TYPES.add('td.alignedSection');
ITEM_TYPES.add('td.alignedSection');

/**
 * The geometry of an aligned cutting line in its base view's plane (uv points [end1, pivot, end2]): the legs'
 * directions, the bend angle (deg, from leg 1's extension to leg 2, about the line of sight), the looking direction
 * of leg 1 (the arrows) and of leg 2 (the same side, turned with it). null when the legs are too short or overlap.
 */
export function alignedLine(profile, flip = false) {
  if (!Array.isArray(profile) || profile.length < 3) return null;
  const [e1, c, e2] = profile.map((p) => [num(p[0]), num(p[1])]);
  if (Math.hypot(...sub2(e1, c)) < 1e-6 || Math.hypot(...sub2(e2, c)) < 1e-6) return null;
  const d1 = unit2(sub2(e1, c)); const d2 = unit2(sub2(e2, c));
  // The turn that lays leg 2 onto leg 1's extension (−d1): leg 2 at +angle from −d1.
  const angle = Math.atan2(-d1[0] * d2[1] + d1[1] * d2[0], -dot2(d1, d2));
  if (Math.abs(Math.abs(angle) - Math.PI) < 1e-3) return null; // both legs the same way
  let look1 = perp2(d1);
  if (dot2(look1, d2) > 0) look1 = look1.map((v) => -v); // by default the arrows look away from the bend
  if (flip) look1 = look1.map((v) => -v);
  const look2 = rot2(look1, angle); // leg 2's arrows: leg 1's turned back with leg 2
  return { e1, c, e2, d1, d2, angle: (angle * 180) / Math.PI, look1, look2 };
}

/** The 3D aligned-section view (drawing.js) of a cutting line in a base view of basis `b`. */
export function alignedView(line, b) {
  const pivot = lin3(b, line.c[0], line.c[1]);
  const along = lin3(b, line.d1[0], line.d1[1]);
  const look = lin3(b, line.look1[0], line.look1[1]);
  // The kept material is on the far side of the plane as seen along the arrows: the plane's normal faces back.
  return { kind: 'section', type: 'custom', plane: { point: pivot, normal: look.map((v) => -v) }, aligned: { axis: [...b.dir], along, angle: line.angle } };
}

/** Area of cut triangles ([x0, y0, x1, y1, x2, y2]). */
export const cutArea = (tris) => tris.reduce((s, t) => s + Math.abs((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) / 2, 0);

defineType('td.alignedSection', {
  wb: 'techdraw', icon: 'tdAlignedSection', ko: '회전 단면도', en: 'Aligned section view', base: 'AlignedSection', kind: 'data', placement: false,
  tipKo: '꺾인 절단선(두 다리)으로 자르고, 둘째 다리 쪽을 회전시켜 첫째 다리의 평면에 펼친 단면도입니다. 잘린 면은 해치됩니다.', tipEn: 'Cuts along a bent cutting line (two legs) and turns the second leg’s side into the first leg’s plane; cut faces are hatched.',
  props: [
    P('BaseView', 'link', null, { group: 'Section', ko: '기준 뷰', en: 'Base view', linkTypes: ['td.view', 'td.projGroup'] }),
    P('BaseSub', 'string', '', { group: 'Section', ko: '기준 하위 뷰', en: 'Base sub-view' }),
    P('Profile', 'vectorList', [], { group: 'Section', ko: '절단선 점 (끝 1, 꺾인 점, 끝 2)', en: 'Cutting line points (end 1, bend, end 2)' }),
    P('Flip', 'bool', false, { group: 'Section', ko: '보는 방향 뒤집기', en: 'Flip the looking direction' }),
    P('SectionLabel', 'string', 'A', { group: 'Section', ko: '단면 기호', en: 'Section label' }),
    P('HatchSpacing', 'length', 2.5, { group: 'Hatch', min: 0.2, ko: '해치 간격', en: 'Hatch spacing' }),
    P('HatchAngle', 'angle', 45, { group: 'Hatch', ko: '해치 각도', en: 'Hatch angle' }),
    P('ShowCutLine', 'bool', true, { group: 'Section', ko: '절단선 보이기', en: 'Show cutting line' }),
    P('ScaleType', 'enum', 'Page', { group: 'Drawing view', options: ['Page', 'Custom', 'Automatic'], ko: '축척 방식', en: 'Scale type' }),
    P('Scale', 'float', 1, { group: 'Drawing view', min: 0.001, max: 1000, step: 0.1, ko: '축척', en: 'Scale' }),
    P('X', 'length', 250, { group: 'Position', ko: 'X (용지)', en: 'X (page)' }),
    P('Y', 'length', 100, { group: 'Position', ko: 'Y (용지)', en: 'Y (page)' }),
    P('HardHidden', 'bool', false, { group: 'Lines', ko: '숨은선 보이기', en: 'Show hidden lines' }),
  ],
  onOpen: (obj, app) => {
    const page = app.doc()?.list().find((o) => o.type === 'td.page' && (o.props.Items ?? []).includes(obj.name));
    return page ? app.openPage(page.name) : app.openTask(obj.name);
  },
  extraDeps: (obj, doc) => doc.get(obj.props.BaseView)?.props.Source ?? [],
  build: (obj, ctx) => {
    const base = ctx.doc.get(obj.props.BaseView);
    if (!base) throw new Error('no base view');
    const bp = baseProjection(ctx.result(base.name), obj.props.BaseSub);
    if (!bp?.basis) throw new Error('the base view has no projection');
    const line = alignedLine(obj.props.Profile, obj.props.Flip);
    if (!line) throw new Error('an aligned cutting line needs three points: two legs from the bend');
    const shapes = [];
    const seen = new Set();
    const visit = (n) => {
      if (!n || seen.has(n)) return;
      seen.add(n);
      const r = ctx.doc.results.get(n);
      if (r?.shape && !r.error) { shapes.push(r.shape.clone()); return; }
      const o = ctx.doc.get(n);
      for (const c of o ? ctx.doc.childrenOf(o) : []) visit(c);
    };
    for (const n of base.props.Source ?? []) visit(n);
    if (!shapes.length) throw new Error('no shapes to cut');
    const whole = shapes.length === 1 ? shapes[0] : ctx.R.makeCompound(shapes);
    const view = alignedView(line, bp.basis);
    const folded = alignedShape(whole, view);
    const proj = projectParts(ctx.R, [{ name: base.props.Source?.[0] ?? base.name, shape: folded }], { dir: view.plane.normal }, { section: view.plane, refs: false });
    const area = cutArea(proj.cut ?? []);
    if (!area) ctx.warn?.('the cutting line misses the part');
    return { td: { kind: 'section', views: { Main: proj }, base: base.name, profile: [line.e1, line.c, line.e2], line }, value: area, info: { bend: Math.round(line.angle * 1000) / 1000, cutArea: Math.round(area * 1000) / 1000 } };
  },
});

/** The bent cutting line on the base view: a chain line, thick marks at the ends and the bend, an arrow and letter per leg. */
PAGE_HOOKS.push((prims, { doc, items, frames }) => {
  for (const o of items) {
    if (o.type !== 'td.alignedSection' || !o.props.ShowCutLine) continue;
    const r = doc.results.get(o.name)?.td;
    const bf = r?.line ? frameOf(frames, r.base, o.props.BaseSub) : null;
    if (!bf) continue;
    const { e1, c, e2 } = r.line;
    const P1 = bf.T.toPage(e1); const C = bf.T.toPage(c); const P2 = bf.T.toPage(e2);
    const color = '#000000'; const owner = o.name;
    prims.push({ t: 'line', pts: [P1, C, P2], w: LINE.thin, color, dash: 'center', layer: 'CENTER', owner });
    prims.push({ t: 'line', pts: [add2(C, unit2(sub2(P1, C)), 4), C, add2(C, unit2(sub2(P2, C)), 4)], w: LINE.cut, color, dash: null, layer: 'ANNOTATION', owner });
    for (const [end, pageEnd, look] of [[e1, P1, r.line.look1], [e2, P2, r.line.look2]]) {
      prims.push({ t: 'line', pts: [pageEnd, add2(pageEnd, unit2(sub2(C, pageEnd)), 4)], w: LINE.cut, color, dash: null, layer: 'ANNOTATION', owner });
      const dir = unit2(sub2(bf.T.toPage(add2(end, look, 1)), pageEnd));
      const to = add2(pageEnd, dir, 8);
      prims.push({ t: 'line', pts: [pageEnd, to], w: LINE.thin, color, dash: null, layer: 'ANNOTATION', owner });
      const n = perp2(dir); const back = add2(to, dir, -3);
      prims.push({ t: 'fill', pts: [to, add2(back, n, 0.45), add2(back, n, -0.45)], color, layer: 'ANNOTATION', owner });
      prims.push({ t: 'text', p: add2(to, dir, 3), text: String(o.props.SectionLabel ?? ''), size: 4.5, anchor: 'middle', rot: 0, color, layer: 'ANNOTATION', owner, bold: true });
    }
  }
});

const r2 = (v) => Math.round(v * 100) / 100;
const parsePoints = (text) => String(text ?? '').split(/[;\n]+/).map((s) => s.split(/[\s,]+/).filter(Boolean).map(Number)).filter((p) => p.length >= 2 && p.every(Number.isFinite)).map((p) => [p[0], p[1], 0]);
const BASE_TYPES = new Set(['td.view', 'td.projGroup']);

defineCommand('td.alignedSection', {
  icon: 'tdAlignedSection', ko: '회전 단면도', en: 'Aligned section view',
  tipKo: '선택한 뷰를 꺾인 절단선(꺾인 점에서 나가는 두 다리)으로 자르고, 둘째 다리 쪽을 회전시켜 한 평면에 펼친 단면도를 넣습니다(원주 위 구멍·비스듬한 팔).',
  tipEn: 'Cuts the selected view along a bent cutting line (two legs from a bend) and turns the second leg’s side into one plane (holes on a bolt circle, arms at an angle).',
  enabled: (app) => app.hasDoc() && Boolean(activeView(app, BASE_TYPES)),
  run: async (app) => {
    const base = activeView(app, BASE_TYPES);
    const sub = base.type === 'td.projGroup' ? 'Front' : '';
    const box = baseProjection(app.result(base.name), sub)?.box ?? { x0: -10, y0: -10, x1: 10, y1: 10 };
    const cx = (box.x0 + box.x1) / 2; const cy = (box.y0 + box.y1) / 2;
    const reach = Math.max(box.x1 - box.x0, box.y1 - box.y0) * 0.6 + 2;
    const profile = [[cx + reach, cy], [cx, cy], [cx + reach * Math.cos((2 * Math.PI) / 3), cy + reach * Math.sin((2 * Math.PI) / 3)]];
    const used = app.doc().list().filter((o) => ['td.section', 'td.complexSection', 'td.alignedSection'].includes(o.type)).map((s) => s.props.SectionLabel);
    const letter = 'ABCDEFGHJKLMNPRSTUVWXYZ'.split('').find((ch) => !used.includes(ch)) ?? 'A';
    const v = await app.form({ ko: '회전 단면도', en: 'Aligned section view', icon: 'tdAlignedSection', fields: [
      { key: 'profile', kind: 'string', ko: '절단선 점: 끝 1; 꺾인 점; 끝 2 (u, v)', en: 'Cutting line: end 1; bend; end 2 (u, v)', value: profile.map((p) => `${r2(p[0])}, ${r2(p[1])}`).join('; ') },
      { key: 'flip', kind: 'bool', ko: '보는 방향 뒤집기', en: 'Flip the looking direction', value: false },
      { key: 'label', kind: 'string', ko: '단면 기호', en: 'Label', value: letter },
    ] });
    if (!v) return null;
    const pts = parsePoints(v.profile);
    if (!alignedLine(pts)) { app.notify?.('warning', T(app, '절단선에는 꺾인 점에서 서로 다른 방향으로 나가는 두 다리(점 세 개)가 필요합니다.', 'The cutting line needs three points: two legs going different ways from the bend.')); return null; }
    return onPage(app, 'td.alignedSection', (doc, page) => {
      const [W, H] = pageDims(page);
      return addToPage(doc, page, 'td.alignedSection', { BaseView: base.name, BaseSub: sub, Profile: pts.slice(0, 3), Flip: Boolean(v.flip), SectionLabel: v.label || letter, X: Math.min(W - 60, num(base.props.X) + W * 0.35), Y: num(base.props.Y, H / 2) });
    });
  },
});

// In the "Special views" flyout and the Views menu, next to the offset section.
{
  const wb = WORKBENCHES.get('techdraw');
  const fly = wb?.toolbars.flatMap((t) => t.items).find((it) => it?.flyout?.includes('td.complexSection'));
  if (fly && !fly.flyout.includes('td.alignedSection')) fly.flyout.splice(fly.flyout.indexOf('td.complexSection') + 1, 0, 'td.alignedSection');
  const views = wb?.menus.find((m) => m.id === 'techdraw')?.items.find((i) => i.sub?.en === 'Views')?.sub;
  if (views && !views.items.includes('td.alignedSection')) views.items.splice(views.items.indexOf('td.complexSection') + 1, 0, 'td.alignedSection');
}

export const TECHDRAW_ALIGNED_LOADED = true;
