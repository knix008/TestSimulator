// The operators of sculpting hair curves (hairsculpt.js). In a script a brush is a ball in the scene; the view gives it the shape of the pointer.
import { Matrix3, Vector3 } from 'three';
import { dice } from './curveops.js';
import { activeObject, worldMatrix } from './doc.js';
import { partOf, storePart } from './haircurves.js';
import { CURVES_BRUSHES, curvesBrush, curvesSculpt, growSelection, randomSelection, sculptHair } from './hairsculpt.js';
import { surfaceFinder, surfaceOf } from './hairsurface.js';

/** What a brush needs to know of the object that is sculpted; kept for a whole stroke. */
export function sculptScene(doc, o) { const s = surfaceOf(doc, o); return { surface: s && surfaceFinder(s), next: dice(o.data.sizes.length + 1), symmetry: curvesSculpt(doc).symmetry, collision: o.data.surfaceCollision ? o.data.surfaceCollisionDistance ?? 0.005 : null, stroke: {} }; }

export function registerHairSculptOps(register, { num, int, bool, choice }) {
  const on = (ctx) => ctx.doc.mode === 'SCULPT_CURVES' && activeObject(ctx.doc)?.type === 'CURVES'; const any = (name, def) => ({ name, type: 'any', def, hidden: true });
  const change = (fn) => (ctx, p) => { const o = activeObject(ctx.doc); const out = fn(partOf(o), p); if (!out) return 'CANCELLED'; storePart(o, out); return undefined; };
  register({ id: 'sculpt_curves.brush_stroke', en: 'Stroke Curves Sculpt', ko: '커브 스컬프트 획', icon: 'hair-comb', category: 'sculpt', poll: on,
    props: [any('stroke', []), choice('mode', 'Stroke Mode', '획 방식', 'NORMAL', ['NORMAL', 'INVERT', 'SMOOTH', 'ERASE']), { ...bool('pen_flip', 'Pen Flip', '펜 뒤집기'), hidden: true }, any('tool', null), { ...num('radius', 'Radius', '반지름', 0.5, 0.0001, 1000), hidden: true }],
    exec: (ctx, p) => {
      const o = activeObject(ctx.doc); const list = (p.stroke ?? []).map((s) => ({ at: s.location ?? s.co ?? s, size: s.radius ?? p.radius, pressure: s.pressure ?? 1 })); if (!list.length) return 'CANCELLED';
      const tool = p.mode === 'SMOOTH' ? 'SMOOTH' : p.mode === 'ERASE' || p.pen_flip ? 'DELETE' : p.tool in CURVES_BRUSHES ? p.tool : curvesSculpt(ctx.doc).tool; const own = curvesBrush(ctx.doc, tool); const settings = { ...own, tool, invert: own.invert !== (p.mode === 'INVERT') };
      const m = worldMatrix(ctx.doc, o).clone(); const inv = m.clone().invert(); const turn = new Matrix3().setFromMatrix4(inv); const v = new Vector3(); const local = (q) => v.set(q[0], q[1], q[2]).applyMatrix4(inv).toArray(); const scene = sculptScene(ctx.doc, o); let part = partOf(o); let hit = false;
      list.forEach((dab, i) => {
        const middle = local(dab.at); const prev = list[i - 1]?.at ?? dab.at; const delta = v.set(dab.at[0] - prev[0], dab.at[1] - prev[1], dab.at[2] - prev[2]).applyMatrix3(turn).toArray(); const r = Math.max(1e-9, dab.size); const under = scene.surface?.closest(middle);
        const near = (q) => { v.set(q[0], q[1], q[2]).applyMatrix4(m); return Math.hypot(v.x - prev[0], v.y - prev[1], v.z - prev[2]) / r; };
        const out = sculptHair(part, { ...settings, strength: settings.strength * dab.pressure }, { ...scene, near, delta, middle, hit: under && { point: under.point, normal: under.normal }, reach: r / Math.cbrt(Math.abs(m.determinant()) || 1) });
        if (out) { part = out; hit = true; }
      });
      if (!hit) return 'CANCELLED'; storePart(o, part); return undefined;
    } });
  register({ id: 'sculpt_curves.min_distance_edit', en: 'Edit Minimum Distance', ko: '최소 거리 조절', icon: 'hair-density', key: 'Shift+R', category: 'sculpt', undo: false, poll: (ctx) => on(ctx) && curvesSculpt(ctx.doc).tool === 'DENSITY', props: [num('min_distance', 'Minimum Distance', '최소 거리', 0.1, 0.0001, 1000, 0.01)], exec: (ctx, p) => { curvesBrush(ctx.doc, 'DENSITY').minDistance = p.min_distance; } });
  register({ id: 'sculpt_curves.select_grow', en: 'Select Grow', ko: '선택 넓히기', icon: 'select-more', key: 'Ctrl+Num+', category: 'select', undo: false, poll: on, props: [num('distance', 'Distance', '거리', 0.1, -10, 10, 0.01)], exec: change((part, p) => growSelection(part, p.distance)) });
  register({ id: 'sculpt_curves.select_random', en: 'Select Random', ko: '무작위 선택', icon: 'select-random', category: 'select', undo: false, poll: on, props: [int('seed', 'Seed', '시드', 0, 0, 1000000), bool('partial', 'Partial', '부분 선택'), { ...num('probability', 'Probability', '확률', 0.5, 0, 1, 0.05), when: (v) => !v.partial }, { ...num('min', 'Min', '최솟값', 0, 0, 1, 0.05), when: (v) => v.partial }, bool('constant_per_curve', 'Constant per Curve', '커브마다 같은 값', true)], exec: change((part, p) => randomSelection(part, p, dice(p.seed))) });
}
