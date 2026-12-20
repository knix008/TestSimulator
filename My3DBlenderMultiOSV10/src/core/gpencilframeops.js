// Operators for drawings over time: those in between others, and what an object's movement makes of them.
import { Matrix4 } from 'three';
import { bool, choice, freeName, int, num } from './opprops.js';
import { drawingOf, inDrawing, inDrawingMode } from './gpencileditops.js';
import { EASE_TYPES, around, drawBetween, wayAt } from './gpencilinter.js';
import { addObject, selectOnly, setFrame, worldMatrix } from './doc.js';
import { keysOf, strokesAt } from './gpencil.js';
import { layerOpen } from './gpencildata.js';
import { dropFrame, activeLayerOf } from './gpencillayers.js';
import { moveDrawing } from './gpenciledit.js';
import { PLACES, planeOf, projectStrokes, sight } from './gpencilplane.js';

export function registerFrameOps(register) {
  const shared = () => [choice('layers', 'Layer', '레이어', 'ACTIVE', ['ACTIVE', 'ALL']), bool('exclude_breakdowns', 'Exclude Breakdowns', '사이 그림은 빼기'), bool('use_selection', 'Use Selection', '선택한 것만'), choice('flip', 'Flip Mode', '방향 뒤집기', 'AUTO', ['NONE', 'FLIP', 'AUTO']), int('smooth_steps', 'Iterations', '다듬기 반복', 1, 1, 3), num('smooth_factor', 'Smooth', '다듬기', 0, 0, 2, 0.05)];
  const layersOf = (ctx, p) => { const { data } = drawingOf(ctx); const list = p.layers === 'ALL' ? data.layers : [activeLayerOf(data)]; return list.filter((l) => l && layerOpen(data, l)); };
  const how = (ctx, p) => ({ bySelection: p.use_selection && inDrawing(ctx), flip: p.flip, smooth: p.smooth_factor, rounds: p.smooth_steps });
  register({
    id: 'grease_pencil.interpolate', en: 'Interpolate', ko: '보간', icon: 'keyframe', poll: inDrawingMode, key: 'Ctrl+E',
    props: [{ ...num('shift', 'Shift', '치우침', 0, -1, 1, 0.05) }, ...shared()],
    exec: (ctx, p) => {
      let n = 0;
      for (const l of layersOf(ctx, p)) {
        const ends = around(l, ctx.doc.frame, p.exclude_breakdowns);
        if (!ends || ends.before === ctx.doc.frame) continue;
        const t = (ctx.doc.frame - ends.before) / (ends.after - ends.before) + p.shift;
        drawBetween(l, ctx.doc.frame, ends, Math.max(0, Math.min(1, t)), how(ctx, p));
        n++;
      }
      return n ? undefined : 'CANCELLED';
    },
  });
  const swings = (...types) => (p) => types.includes(p.type);
  register({
    id: 'grease_pencil.interpolate_sequence', en: 'Interpolate Sequence', ko: '시퀀스 보간', icon: 'keyframe', poll: inDrawingMode, key: 'Shift+Ctrl+E',
    props: [int('step', 'Step', '간격', 1, 1), ...shared(), choice('type', 'Type', '종류', 'LINEAR', EASE_TYPES), choice('easing', 'Easing', '가감속', 'EASE_IN', ['AUTO', 'EASE_IN', 'EASE_OUT', 'EASE_IN_OUT']),
      { ...num('back', 'Back', '되돌아감', 1.702, 0, undefined, 0.1), when: swings('BACK') }, { ...num('amplitude', 'Amplitude', '진폭', 0.15, 0, undefined, 0.05), when: swings('ELASTIC') }, { ...num('period', 'Period', '주기', 0.15, undefined, undefined, 0.05), when: swings('ELASTIC') }],
    exec: (ctx, p) => {
      let n = 0;
      const { data } = drawingOf(ctx);
      for (const l of layersOf(ctx, p)) {
        const ends = around(l, ctx.doc.frame, p.exclude_breakdowns);
        if (!ends) continue;
        for (let f = ends.before + p.step; f < ends.after; f += p.step) { drawBetween(l, f, ends, wayAt((f - ends.before) / (ends.after - ends.before), p, data.betweenCurve), how(ctx, p)); n++; }
      }
      return n ? undefined : 'CANCELLED';
    },
  });
  register({
    id: 'grease_pencil.delete_breakdown', en: 'Delete Breakdown Frames', ko: '사이 그림 지우기', icon: 'delete', poll: inDrawingMode,
    exec: (ctx) => { const { data } = drawingOf(ctx); let n = 0; for (const l of data.layers) if (layerOpen(data, l)) for (const f of [...(l.breakdowns ?? [])]) { dropFrame(l, f); n++; } return n ? undefined : 'CANCELLED'; },
  });
  register({
    id: 'grease_pencil.bake_grease_pencil_animation', en: 'Bake Object Transform to Grease Pencil', ko: '오브젝트 움직임을 그림으로 굽기', icon: 'bake',
    poll: (ctx) => ctx.doc.mode === 'OBJECT' && Boolean(drawingOf(ctx)),
    props: [int('frame_start', 'Start Frame', '시작 프레임', 1, 1, 100000), int('frame_end', 'End Frame', '끝 프레임', 250, 1, 100000), int('step', 'Step', '간격', 1, 1, 100), bool('only_selected', 'Only Selected Keyframes', '선택한 키프레임만'), int('frame_target', 'Target Frame', '놓을 프레임', 1, 1, 100000), choice('project_type', 'Projection Type', '투영', 'KEEP', ['KEEP', ...PLACES.filter((x) => x !== 'SURFACE')])],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const sources = doc.objects.filter((o) => o.type === 'GPENCIL' && (doc.selected.includes(o.id) || o.id === doc.active));
      const frames = [];
      for (let f = p.frame_start; f <= p.frame_end; f += p.step) frames.push(f);
      if (frames.at(-1) !== p.frame_end && p.frame_end >= p.frame_start) frames.push(p.frame_end);
      const wanted = p.only_selected ? new Set(sources.flatMap((o) => o.data.layers.flatMap((l) => l.selFrames ?? []))) : null;
      const taken = wanted ? frames.filter((f) => wanted.has(f)) : frames;
      if (!taken.length) return 'CANCELLED';
      const layers = new Map();
      const materials = [];
      const back = doc.frame;
      for (const f of taken) {
        setFrame(doc, f);
        for (const o of sources) {
          const m = worldMatrix(doc, o).clone();
          for (const l of o.data.layers) {
            const key = l.keyed ? keysOf(l).findLast((k) => k <= f) : f;
            if (key == null) continue;
            if (!layers.has(l)) { const { strokes, blanks, breakdowns, selFrames, masks, group, useMasks, activeMask, ...rest } = l; layers.set(l, { ...structuredClone(rest), name: freeName([...layers.values()].map((x) => x.name), `${o.name}_${l.name}`), keyed: true, strokes: [] }); }
            const to = layers.get(l);
            const made = structuredClone(strokesAt(l, f)).map((s) => { const id = (o.materials ?? [])[s.material]; const { material, ...rest } = s; const out = { ...rest, frame: f - p.frame_start + p.frame_target }; if (id != null) { let i = materials.indexOf(id); if (i < 0) i = materials.push(id) - 1; out.material = i; } return out; });
            moveDrawing({ layers: [{ strokes: made }] }, m);
            if (p.project_type !== 'KEEP') projectStrokes(made, planeOf(ctx, { type: p.project_type, matrix: new Matrix4() }), { view: sight(ctx, null, new Matrix4()) });
            if (made.length) to.strokes.push(...made); else (to.blanks ??= []).push(f - p.frame_start + p.frame_target);
          }
        }
      }
      setFrame(doc, back);
      const obj = addObject(doc, { type: 'GPENCIL', name: 'GreasePencil', data: { layers: [...layers.values()], activeLayer: 0, modifiers: [] }, materials });
      selectOnly(doc, obj);
      return undefined;
    },
  });
}
