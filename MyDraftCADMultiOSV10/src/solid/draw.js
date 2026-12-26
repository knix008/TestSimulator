// Drawing in a sketch: click by click, with a preview from the engine under the pointer. A table
// tells what each tool waits for; places snap to points, curves, level and upright, and round steps.
import { L } from '../i18n.js';
import { add, mul } from './math.js';

const W = { start: ['시작점을 누르세요.', 'Click the start.'], end: ['끝점을 누르세요.', 'Click the end.'], next: ['다음 점을 누르세요. Enter 로 끝냅니다.', 'Click the next point. Enter ends it.'], center: ['중심을 누르세요.', 'Click the centre.'], corner: ['모서리를 누르세요.', 'Click a corner.'], other: ['맞은편 모서리를 누르세요.', 'Click the opposite corner.'], size: ['크기를 정하는 점을 누르거나 반지름을 치세요.', 'Click for the size, or type a radius.'], through: ['지나는 점을 누르세요.', 'Click a point it passes.'], mid: ['가운데를 누르세요.', 'Click the middle.'], place: ['놓을 자리를 누르세요.', 'Click a place.'], top: ['꼭대기를 누르세요.', 'Click the top.'], width: ['너비를 정하는 점을 누르세요.', 'Click for the width.'] };
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const round = (n) => +n.toFixed(6);
const radius = (name) => (p) => ({ [name]: p[0].snap ?? p[0].uv, radius: round(far(p[0].uv, p[1].uv)) });
const polygon = (p, o) => ({ center: p[0].uv, radius: round(far(p[0].uv, p[1].uv)), sides: Number(o.sides) || 6, angle: round((Math.atan2(p[1].uv[1] - p[0].uv[1], p[1].uv[0] - p[0].uv[0]) * 180) / Math.PI) });

/** id → [the words for each point, their names (or how to make the parameters)]. A name with ! takes
 * plain places only, one with ~ also a place on a curve, the others any point there is. */
const D = (steps, keys) => ({ steps: steps.split(' '), keys: typeof keys === 'string' ? keys.split(' ') : null, make: typeof keys === 'function' ? keys : null });
export const DRAW = {
  'sketch.line': { ...D('start next', ''), chain: true },
  'sketch.line.midpoint': D('mid end', 'mid end!'),
  'sketch.point': D('place', 'point~'),
  'sketch.rectangle.two_point': D('corner other', 'p0~ p1~'), 'sketch.rectangle.center': D('center corner', 'center~ corner~'), 'sketch.rectangle.three_point': D('start end width', 'p0! p1! p2!'), 'sketch.rectangle.rounded': D('corner other', 'p0! p1!'), 'sketch.rectangle.edge_center': D('mid corner', 'anchor corner!'),
  'sketch.circle.center': D('center size', radius('center')), 'sketch.circle.two_point': D('start end', 'p0! p1!'), 'sketch.circle.three_point': D('through through through', 'p0 p1 p2'),
  'sketch.ellipse': D('center end width', 'center! major! minor!'),
  'sketch.arc.three_point': D('start end through', 'start end through'), 'sketch.arc.center_point': D('center start end', 'center start end'), 'sketch.arc.tangent': D('start end', 'start end'), 'sketch.conic': D('start end top', 'start end apex'),
  'sketch.polygon.inscribed': D('center size', polygon), 'sketch.polygon.circumscribed': D('center size', polygon), 'sketch.polygon.edge': D('start end', 'p0! p1!'),
  'sketch.slot.center_to_center': D('start end', 'p0! p1!'), 'sketch.slot.overall': D('start end', 'p0! p1!'), 'sketch.slot.center_point': D('center end', 'center! end!'), 'sketch.slot.arc_three_point': D('start end through', 'start! end! through!'), 'sketch.slot.arc_center': D('center start end', 'center! start! end!'),
  'sketch.spline.fit_point': { ...D('start next', ''), many: true }, 'sketch.spline.control_point': { ...D('start next', ''), many: true, least: 3 }, 'sketch.spline.control_point_5': { ...D('start next', ''), many: true, least: 6 }, 'sketch.spline.fit_tolerance': { ...D('start next', ''), many: true, bare: true },
  'sketch.construction_line': D('start through', 'at! through!'), 'sketch.construction_line.horizontal': D('place', 'at!'), 'sketch.construction_line.vertical': D('place', 'at!'), 'sketch.construction_line.angle': D('place', 'at!'),
};
/** Tools that work on what is touched: a curve and where, or a corner. */
export const TOUCH = {
  'sketch.trim': ['curve', (i, p) => ({ curve: i.id, at: p }), '잘라 낼 부분을 누르세요.', 'Click the part to cut away.'], 'sketch.extend': ['curve', (i, p) => ({ curve: i.id, at: p }), '늘일 끝 가까이를 누르세요.', 'Click near the end to lengthen.'], 'sketch.break': ['curve', (i, p) => ({ curve: i.id, at: p }), '끊을 자리를 누르세요.', 'Click where to break.'],
  'sketch.fillet': ['point', (i) => ({ point: i.id }), '둥글게 할 모서리의 점을 누르세요.', 'Click the point of the corner to round.'], 'sketch.chamfer.equal_distance': ['point', (i) => ({ point: i.id }), '깎을 모서리의 점을 누르세요.', 'Click the point of the corner to cut.'], 'sketch.chamfer.two_distance': ['point', (i) => ({ point: i.id }), '깎을 모서리의 점을 누르세요.', 'Click the point of the corner to cut.'], 'sketch.chamfer.distance_angle': ['point', (i) => ({ point: i.id }), '깎을 모서리의 점을 누르세요.', 'Click the point of the corner to cut.'],
  'sketch.centerline': ['curve', (i) => ({ curves: [i.id] }), '중심선으로 만들 선을 누르세요.', 'Click a line to make it a centre line.'], 'sketch.construction': ['curve', (i) => ({ curves: [i.id] }), '보조선으로 바꿀 곡선을 누르세요.', 'Click a curve to make it a helper line.'],
};
/** Rules between curves and points: the engine tells when what was picked is enough. */
export const RULE = /^sketch\.constraint\./;
/** The fields shown in the row under the tools while drawing. */
export const OPTIONS = {
  'sketch.rectangle.rounded': ['radius'], 'sketch.polygon.inscribed': ['sides'], 'sketch.polygon.circumscribed': ['sides'], 'sketch.polygon.edge': ['sides'], 'sketch.slot.center_to_center': ['width'], 'sketch.slot.overall': ['width'], 'sketch.slot.center_point': ['width'], 'sketch.slot.arc_three_point': ['width'], 'sketch.slot.arc_center': ['width'],
  'sketch.fillet': ['radius'], 'sketch.chamfer.equal_distance': ['distance'], 'sketch.chamfer.two_distance': ['distance', 'distance2'], 'sketch.chamfer.distance_angle': ['distance', 'angle'], 'sketch.construction_line.angle': ['angle'], 'sketch.conic': ['rho'], 'sketch.spline.fit_point': ['periodic'], 'sketch.spline.fit_tolerance': ['tolerance'],
};
export const FIRST = { radius: 3, sides: 6, width: 8, distance: 3, distance2: 5, angle: 45, rho: 0.5, tolerance: 0.1 };
const HELPERS = new Set(['line', 'rectangle', 'circle', 'arc', 'polygon', 'ellipse', 'conic', 'slot', 'spline']);

export const draws = (id) => id in DRAW || id in TOUCH || RULE.test(id) || id === 'sketch.dimension';

/** One tool at work. `m` is the controller (model.js). */
export class Drawing {
  constructor(m, id) {
    this.m = m;
    this.id = id;
    this.spec = DRAW[id];
    this.pts = [];
    this.items = [];
    this.opts = {};
    for (const k of OPTIONS[id] ?? []) this.opts[k] = m.app.s.tools3?.[id]?.[k] ?? FIRST[k];
    this.turn = 0;
    m.view.wants = new Set(id in TOUCH ? [TOUCH[id][0]] : ['curve', 'point', ...(RULE.test(id) || id === 'sketch.dimension' || this.spec ? ['axis'] : [])]);
  }
  words() {
    if (this.id === 'sketch.dimension') return !this.items.length ? L('치수를 넣을 선·원·점을 누르세요.', 'Click a line, a circle or a point to measure.') : L('다른 것을 더 누르거나, 빈 자리를 눌러 치수를 놓으세요.', 'Click another one, or an empty place to put the dimension.');
    if (this.id in TOUCH) return L(TOUCH[this.id][2], TOUCH[this.id][3]);
    if (!this.spec) return this.items.length ? L('짝이 되는 것을 누르세요.', 'Click the one it goes with.') : L('구속할 선이나 점을 누르세요.', 'Click the lines or points to tie.');
    const { steps } = this.spec;
    return L(...W[steps[Math.min(this.pts.length, steps.length - 1)]]);
  }
  /** Enough points to end by Enter. */
  get ready() { return Boolean(this.spec?.many && this.pts.length >= (this.spec.least ?? 2)); }

  /** Where a pixel is in the sketch, and what it snaps to. */
  place(item, [x, y], e) {
    const uv = this.m.view.onPlane(x, y, this.m.plane);
    if (!uv) return null;
    if (item?.type === 'point') return { uv: item.uv, snap: item.id };
    if (item?.type === 'curve' && item.sketch === this.m.sketch && !e?.ctrlKey) return { uv: uv.map(round), snap: `on:${item.id}:${round(uv[0])},${round(uv[1])}` };
    const from = this.pts.at(-1)?.uv;
    const { far: high } = this.m.view.cam;
    const step = 10 ** Math.floor(Math.log10(high / 40));
    if (e?.ctrlKey) return { uv: uv.map(round) };
    const p = this.m.app.s.step3 === false ? uv : uv.map((v) => Math.round(v / step) * step);
    // Close to level or upright counts as it.
    if (from) for (const i of [0, 1]) if (Math.abs(uv[i] - from[i]) < high * 0.012) p[i] = from[i];
    return { uv: p.map(round) };
  }
  value(name, p) { return name.endsWith('!') || name.endsWith('~') && !p.snap?.startsWith('on:') ? p.uv : p.snap ?? p.uv; }
  params(pts) {
    const s = this.spec;
    let out;
    if (s.make) out = s.make(pts, this.opts);
    else if (s.chain) out = { points: pts.map((p) => p.snap ?? p.uv), infer: true };
    else if (s.many) out = { points: pts.map((p) => (s.bare ? p.uv : p.snap ?? p.uv)) };
    else out = Object.fromEntries(s.keys.map((k, i) => [k.replace(/[!~]$/, ''), this.value(k, pts[i])]));
    for (const [k, v] of Object.entries(this.opts)) if (v !== undefined && v !== '' && !(k in out)) out[k] = typeof v === 'boolean' ? v : Number.isFinite(Number(v)) ? Number(v) : v;
    if (this.m.app.s.helper3 && HELPERS.has(this.id.split('.')[1])) out.construction = true;
    return out;
  }
  /** The pointer moved: shows what a click would make. */
  async hover(item, at, e) {
    const { m } = this;
    if (this.id in TOUCH) { const [kind, make] = TOUCH[this.id]; const p = m.view.onPlane(...at, m.plane); if (item?.type === kind && p) this.preview({ ...make(item, p), ...this.opts }); else m.ghost(null); return; }
    if (!this.spec) return;
    const p = this.place(item, at, e);
    if (!p) return;
    this.under = p;
    m.told(p.uv, this.pts.at(-1)?.uv);
    const pts = [...this.pts, p];
    const { steps, chain, many } = this.spec;
    const [o, x, y] = m.plane;
    const space = (q) => add(o, add(mul(x, q[0]), mul(y, q[1])));
    m.view.rubber(pts.length > 1 ? [pts.map((q) => space(q.uv))] : [], undefined);
    if (chain || pts.length < (many ? this.spec.least ?? 2 : steps.length)) return;
    if (far(pts.at(-1).uv, pts.at(-2)?.uv ?? [Infinity, 0]) < 1e-9 && steps.length > 1) return;
    this.preview(this.params(pts), true);
  }
  preview(params, bare = false) { this.m.preview(this.id, params, () => { if (bare) this.m.view.rubber([]); }); }

  async click(item, at, e) {
    const { m } = this;
    if (this.id in TOUCH) {
      const [kind, make] = TOUCH[this.id];
      const p = m.view.onPlane(...at, m.plane);
      if (item?.type === kind && p) await m.act(this.id, { ...make(item, p.map(round)), ...this.opts });
      return;
    }
    if (this.id === 'sketch.dimension') { await this.measure(item, at); return; }
    if (!this.spec) { await this.rule(item); return; }
    const p = this.place(item, at, e);
    if (p) await this.put(p);
  }
  async put(p) {
    const { m } = this;
    const s = this.spec;
    const last = this.pts.at(-1);
    if (last && far(last.uv, p.uv) < 1e-9) { if (s.many) await this.finish(); return; }
    this.pts.push(p);
    if (s.chain && this.pts.length === 2) {
      const first = this.begin ??= this.pts[0];
      const r = await m.act(this.id, this.params(this.pts), true);
      if (!r) { this.pts.pop(); return; }
      const ends = r.created?.points ?? r.points ?? [];
      const id = p.snap && !p.snap.startsWith('on:') ? p.snap : ends.at(-1);
      // Back at the beginning the outline is closed.
      const closed = first.snap && p.snap === first.snap || far(first.uv, p.uv) < 1e-6;
      if (!this.pts[0].snap && ends[0]) first.snap ??= ends[0];
      this.pts = closed ? [] : [{ uv: m.where(id) ?? p.uv, snap: id }];
      if (closed) this.begin = null;
    } else if (!s.many && this.pts.length === s.steps.length) {
      const pts = this.pts;
      this.pts = [];
      const params = this.params(pts);
      const r = await m.act(this.id, params, true);
      // A point that was only told as a place is tied to the one it was put on.
      if (r) for (const q of pts) if (q.snap && !q.snap.startsWith('on:') && !Object.values(params).includes(q.snap)) {
        const mine = r.created?.points?.find((k) => k !== q.snap && far(m.where(k) ?? [Infinity, 0], q.uv) < 1e-6);
        if (mine) await m.act('sketch.constraint.coincident', { a: mine, b: q.snap }, true);
      }
    }
    m.view.rubber([]);
    m.ghost(null);
    m.prompt();
  }
  async finish() {
    const { m } = this;
    if (this.ready) { const pts = this.pts; this.pts = []; await m.act(this.id, this.params(pts), true); m.view.rubber([]); m.ghost(null); m.prompt(); return; }
    if (this.pts.length) { this.back(); return; }
    m.stop();
  }
  /** One step back; false when there is nothing to take back. */
  back() {
    if (this.items.length) { this.items = []; this.m.view.choose([]); this.m.prompt(); return true; }
    if (!this.pts.length) return false;
    if (this.spec.many && this.pts.length > 1) this.pts.pop(); else { this.pts = []; this.begin = null; }
    this.m.view.rubber([]); this.m.ghost(null); this.m.prompt();
    return true;
  }
  /** A typed place: 10,20 · @5,0 · @30<45 · a length along the way to the pointer. */
  async typed(t) {
    if (!this.spec) return false;
    const last = this.pts.at(-1)?.uv ?? [0, 0];
    return this.number(t, last, (v) => (v.trim() ? Number(v) : NaN));
  }
  async number(t, last, n) {
    const polar = /^(@?)([^<]+)<(.+)$/.exec(t);
    const pair = /^(@?)([^,]+),([^,]+)$/.exec(t);
    let uv;
    if (polar) { const [r, a] = [n(polar[2]), (n(polar[3]) * Math.PI) / 180]; const b = polar[1] ? last : [0, 0]; uv = [b[0] + r * Math.cos(a), b[1] + r * Math.sin(a)]; } else if (pair) { const b = pair[1] ? last : [0, 0]; uv = [b[0] + n(pair[2]), b[1] + n(pair[3])]; } else if (this.pts.length && Number.isFinite(n(t))) { const to = this.under?.uv ?? [last[0] + 1, last[1]]; const d = far(last, to) || 1; const r = n(t); uv = [last[0] + ((to[0] - last[0]) / d) * r || last[0], last[1] + ((to[1] - last[1]) / d) * r]; if (d === 1 && far(last, to) === 0) uv = [last[0] + r, last[1]]; }
    if (!uv || !uv.every(Number.isFinite)) return false;
    await this.put({ uv: uv.map(round) });
    return true;
  }
  /** Constraints: each pick is offered to the engine until it takes them. */
  async rule(item) {
    const { m } = this;
    if (!item) { this.items = []; m.view.choose([]); m.prompt(); return; }
    this.items.push(item);
    m.view.choose(this.items);
    await this.tie();
  }
  async tie() {
    const { m } = this;
    const p = await m.suggest(this.id, this.items);
    if (p) { const r = await m.act(this.id, p, true); this.items = []; m.view.choose([]); if (!r) m.view.draw(); } else if (this.items.length > 3) { this.items = []; m.view.choose([]); }
    m.prompt();
  }
  async measure(item, at) {
    const { m } = this;
    if (item && this.items.length < 2 && ['curve', 'point'].includes(item.type) && !this.items.some((i) => i.id === item.id)) { this.items.push(item); m.view.choose(this.items); m.prompt(); return; }
    if (!this.items.length) return;
    const text = m.view.onPlane(...at, m.plane);
    const r = await m.act('sketch.dimension', { entities: this.items.map((i) => i.id), ...(text ? { text_at: text.map(round) } : {}) }, true);
    this.items = [];
    m.view.choose([]);
    m.prompt();
    if (r?.param) m.edit(r.created?.dimensions?.[0]);
  }
}
