// Operators of drawings that go by what is seen: strokes put onto a plane, their outlines, and where their textures lie.
import { bool, choice, given, int, num, vec } from './opprops.js';
import { drawingOf, inDrawing } from './gpencileditops.js';
import { nextSurface } from './gpencilsurface.js';
import { Matrix4 } from 'three';
import { PLACES, along, planeOf, projectStrokes, sight, through } from './gpencilplane.js';
import { outlineOf } from './gpencilmods.js';
import { fillLine } from './gpencillook.js';
import { eyeOnto } from './gpencildata.js';
import { v3 } from './mesh.js';
import { getObject, worldMatrix } from './doc.js';
import * as E from './gpenciledit.js';

export function registerPlaceOps(register) {
  const some = (ctx) => inDrawing(ctx) && E.anyPicked(E.drawingsOf(ctx, drawingOf(ctx)));
  register({
    id: 'grease_pencil.reproject', en: 'Reproject Strokes', ko: '스트로크 다시 투영', icon: 'snap', poll: some,
    props: [choice('type', 'Projection Type', '투영', 'VIEW', PLACES), bool('keep_original', 'Keep Original', '원래 것도 남기기'), num('offset', 'Surface Offset', '표면에서 띄우기', 0, 0, 10, 0.01)],
    exec: (ctx, p) => {
      const obj = drawingOf(ctx);
      const view = sight(ctx, obj);
      const plane = planeOf(ctx, { obj, type: p.type === 'SURFACE' ? 'VIEW' : p.type, view });
      const land = p.type === 'SURFACE' ? nextSurface(ctx, obj, view, p.offset) : null;
      const eye = ctx.view?.()?.eye ?? null;
      for (const d of E.drawingsOf(ctx, obj)) {
        if (p.keep_original) {
          const left = E.cutOut(d.strokes, false);
          for (const s of d.strokes) delete s.sel;
          for (const s of left) E.pickWhole(s);
          if (left.length) { const made = left.map((s) => ({ ...s, frame: E.drawingFrame(d.layer, ctx.doc.frame) })); d.layer.strokes.push(...made); projectStrokes(made, plane, { view, land, eye }); E.settleStrokes(made); }
          continue;
        }
        const on = d.strokes.filter(E.picked);
        projectStrokes(on, plane, { view, which: (s, i) => E.knotPicked(s, i), land, eye });
        E.settleStrokes(on);
      }
      return undefined;
    },
  });
  register({
    id: 'grease_pencil.outline', en: 'Outline', ko: '윤곽선으로', icon: 'outline', poll: some,
    props: [choice('type', 'Projection Mode', '투영', 'VIEW', ['VIEW', 'FRONT', 'SIDE', 'TOP', 'CURSOR', 'CAMERA']), num('radius', 'Radius', '반지름', 0.01, 0, 10, 0.01), num('offset_factor', 'Offset Factor', '띄우는 정도', -1, -1, 1, 0.1), int('corner_subdivisions', 'Corner Subdivisions', '모서리 세분', 2, 0, 10)],
    exec: (ctx, p) => {
      const obj = drawingOf(ctx);
      const eye = eyeOf(ctx, obj, p.type);
      if (!eye) return 'CANCELLED';
      const m = worldMatrix(ctx.doc, obj);
      const back = m.clone().invert();
      const put = (s, to) => ({ ...s, points: s.points.map((q) => through(to, q)) });
      for (const d of E.drawingsOf(ctx, obj)) {
        const on = d.strokes.filter((s) => E.picked(s) && s.points.length > 1);
        const made = on.map((s) => { return put(outlineOf(put(s.kind ? E.walked(s) : s, m), { line: p.radius, offset: p.offset_factor * p.radius, subdivision: p.corner_subdivisions, sampleLength: 0, caps: true }, { size: 1, deform: { viewer: eye } }), back); });
        E.replaceStrokes(d.layer, on, made);
      }
      return undefined;
    },
  });
  register({
    id: 'grease_pencil.texture_gradient', en: 'Texture Gradient', ko: '텍스처 그라디언트', icon: 'gradient', poll: some,
    props: [...['xstart', 'xend', 'ystart', 'yend'].map((n) => given(n, 0)), given('flip', false), vec('from', 'Start', '시작', [0, 0, 0]), vec('to', 'End', '끝', [1, 0, 0])].map((q) => (q.type === 'vec3' ? { ...q, def: null, hidden: true } : q)),
    exec: (ctx, p) => {
      const obj = drawingOf(ctx);
      const view = sight(ctx, obj);
      const pixels = p.from && p.to ? null : [[p.xstart, view.height - p.ystart], [p.xend, view.height - p.yend]];
      let hit = 0;
      for (const d of E.drawingsOf(ctx, obj)) for (const s of d.strokes) {
        if (!E.picked(s) || s.points.length < 2) continue;
        const ends = pixels ? pixels.map(([x, y]) => view.onPlane(x, y, s.points[0])) : [p.from, p.to];
        const at = fillLine(s.points, ...(p.flip ? [ends[1], ends[0]] : ends));
        if (!at) continue;
        s.fillAt = at;
        hit++;
      }
      return hit ? undefined : 'CANCELLED';
    },
  });
  register({
    id: 'grease_pencil.reset_uvs', en: 'Reset UVs', ko: 'UV 되돌리기', icon: 'refresh', poll: some,
    exec: (ctx) => { for (const d of E.drawingsOf(ctx, drawingOf(ctx))) for (const s of d.strokes) if (E.picked(s)) { delete s.fillAt; delete s.turns; } return undefined; },
  });
}
/** Who looks, for what depends on it, in the world: along one of its axes, or as the view, the cursor or the camera do. */
export function eyeOf(ctx, obj, type) {
  const m = worldMatrix(ctx.doc, obj);
  const turn = (v) => v3.norm(along(m, v));
  if (type === 'CAMERA') {
    const camera = getObject(ctx.doc, ctx.doc.activeCamera);
    if (!camera) return null;
    const e = worldMatrix(ctx.doc, camera).elements;
    return eyeOnto([e[8], e[9], e[10]]);
  }
  if (type === 'CURSOR') return eyeOnto(planeOf(ctx, { type, matrix: new Matrix4() }).normal);
  const own = { FRONT: [0, -1, 0], SIDE: [-1, 0, 0], TOP: [0, 0, 1] }[type];
  return eyeOnto(own ?? ctx.view?.()?.turn?.slice(6, 9) ?? turn(sight(ctx, obj).toward));
}
