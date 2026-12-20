// Operators on the colours and weights painted onto a drawing's points.
import { bool, choice, freeName, int, num } from './opprops.js';
import { drawingOf, inDrawing } from './gpencileditops.js';
import { evenOut } from './gpencilstroke.js';
import { hsvToRgb, rgbToHsv } from './paintcolor.js';
import * as E from './gpenciledit.js';

export const inVertexMode = (ctx) => ctx.doc.mode === 'VERTEX_GPENCIL' && Boolean(drawingOf(ctx));
export const inWeightMode = (ctx) => ctx.doc.mode === 'WEIGHT_GPENCIL' && Boolean(drawingOf(ctx));
/** The group weights are painted into, if the drawing has it. */
export const activeWeights = (data) => { const g = data.groups ?? []; return g.includes(data.paintGroup) ? data.paintGroup : g[0] ?? null; };
/** Whether painting keeps to what is selected. */
export const maskedBy = (data) => (data.selectedOnly ? (s, i) => E.knotPicked(s, i) : () => true);
const each = (ctx, fn) => { let n = 0; for (const d of E.drawingsOf(ctx, drawingOf(ctx))) for (const s of d.strokes) if (fn(s)) n++; return n ? undefined : 'CANCELLED'; };

export function registerColorOps(register) {
  const mode = () => choice('mode', 'Mode', '대상', 'BOTH', ['STROKE', 'FILL', 'BOTH']);
  const op = (id, en, ko, icon, props, fn) => register({
    id: `grease_pencil.${id}`, en, ko, icon, poll: inVertexMode, props: [mode(), ...props],
    exec: (ctx, p) => {
      const { data } = drawingOf(ctx);
      const on = maskedBy(data);
      const to = fn(p, data, ctx);
      return each(ctx, (s) => {
        const points = s.points.map((_, i) => on(s, i));
        if (!points.some(Boolean)) return false;
        if (p.mode !== 'FILL') { const next = s.points.map((_, i) => { const c = s.colors?.[i] ?? [0, 0, 0, 0]; return points[i] ? to(c) : c; }); if (next.some((c) => c[3] > 0)) s.colors = next; else delete s.colors; }
        if (p.mode !== 'STROKE') { const next = to(s.fillTint ?? [0, 0, 0, 0]); if (next[3] > 0) s.fillTint = next; else delete s.fillTint; }
        return true;
      });
    },
  });
  // Where nothing was painted there is no colour to change.
  const rgb = (fn) => (c) => (c[3] > 0 ? [...fn(c.slice(0, 3)), c[3]] : c);
  op('stroke_reset_vertex_color', 'Reset Vertex Color', '칠한 색 되돌리기', 'refresh', [], () => () => [0, 0, 0, 0]);
  op('vertex_color_set', 'Vertex Paint Set Color', '색으로 채우기', 'color', [num('factor', 'Factor', '정도', 1, 0, 1, 0.05)], (p, data, ctx) => { const to = [...(ctx.doc.drawing?.brushes?.['VERTEX.DRAW']?.color ?? data.brushColor ?? [0.8, 0.2, 0.1]), 1]; return (c) => c.map((x, k) => x + (to[k] - x) * p.factor); });
  op('vertex_color_invert', 'Vertex Paint Invert', '색 반전', 'color', [], () => rgb((c) => c.map((x) => 1 - x)));
  op('vertex_color_levels', 'Vertex Paint Levels', '색 레벨', 'color', [num('offset', 'Offset', '오프셋', 0, -1, 1, 0.05), num('gain', 'Gain', '게인', 1, 0, undefined, 0.05)], (p) => rgb((c) => c.map((x) => x * p.gain + p.offset)));
  op('vertex_color_hsv', 'Vertex Paint Hue/Saturation/Value', '색조/채도/명도', 'color', [num('h', 'Hue', '색조', 0.5, 0, 1, 0.05), num('s', 'Saturation', '채도', 1, 0, 2, 0.05), num('v', 'Value', '명도', 1, 0, 2, 0.05)], (p) => rgb((c) => { const [h, s, v] = rgbToHsv(c); return hsvToRgb([(h + p.h + 0.5) % 1, s * p.s, v * p.v]); }));
  op('vertex_color_brightness_contrast', 'Vertex Paint Brightness/Contrast', '색 밝기/대비', 'color', [num('brightness', 'Brightness', '밝기', 0, -1, 1, 0.05), num('contrast', 'Contrast', '대비', 0, -1, 1, 0.05)], (p) => {
    const half = Math.abs(p.contrast) / 2;
    const gain = p.contrast > 0 ? 1 / Math.max(1e-6, 1 - 2 * half) : Math.max(0, 1 - 2 * half);
    const off = p.contrast > 0 ? gain * (p.brightness - half) : gain * p.brightness + half;
    return rgb((c) => c.map((x) => x * gain + off));
  });

  // ─── weights
  const groups = (ctx) => drawingOf(ctx)?.data.groups ?? [];
  const weights = { poll: (ctx) => inWeightMode(ctx) && groups(ctx).length > 0 };
  const w = (id, en, ko, icon, props, fn, more = weights) => register({ id: `grease_pencil.${id}`, en, ko, icon, props, ...more, exec: fn });
  const locked = (data, g) => data.lockedGroups?.includes(g);
  const active = (fn) => (ctx, p) => { const { data } = drawingOf(ctx); const g = activeWeights(data); if (locked(data, g)) return 'CANCELLED'; return fn(ctx, g, p, data); };
  w('weight_invert', 'Invert Weight', '가중치 반전', 'mod-weight', [], active((ctx, g) => each(ctx, (s) => { write(s, g, read(s, g).map((x) => 1 - x)); return true; })));
  w('vertex_group_normalize', 'Normalize Vertex Group', '꼭짓점 그룹 정규화', 'mod-weight', [], active((ctx, g) => {
    let top = 0;
    each(ctx, (s) => { for (const x of read(s, g)) top = Math.max(top, x); });
    return top > 0 ? each(ctx, (s) => { write(s, g, read(s, g).map((x) => x / top)); return true; }) : 'CANCELLED';
  }));
  w('vertex_group_normalize_all', 'Normalize All Vertex Groups', '꼭짓점 그룹 모두 정규화', 'mod-weight', [bool('lock_active', 'Lock Active', '활성 그룹 고정', true)], (ctx, p) => {
    const { data } = drawingOf(ctx);
    const held = new Set([...(data.lockedGroups ?? []), ...(p.lock_active ? [activeWeights(data)] : [])]);
    const first = p.lock_active && !data.lockedGroups?.includes(activeWeights(data)) ? activeWeights(data) : null;
    return each(ctx, (s) => {
      const free = data.groups.filter((g) => !held.has(g));
      const all = Object.fromEntries(data.groups.map((g) => [g, read(s, g)]));
      s.points.forEach((_, i) => { const left = Math.max(0, 1 - data.groups.filter((g) => held.has(g)).reduce((t, g) => t + all[g][i], 0)); const sum = free.reduce((t, g) => t + all[g][i], 0); if (sum > 0) for (const g of free) all[g][i] *= left / sum;
        // The active group is only left alone where the others can make up the whole.
        if (first && all[first][i] > 0) { const rest = data.groups.filter((g) => g !== first).reduce((t, g) => t + all[g][i], 0); if (Math.abs(rest + all[first][i] - 1) > 1e-6) all[first][i] = Math.max(0, 1 - rest); }
      });
      for (const g of data.groups) if (free.includes(g) || g === first) write(s, g, all[g]);
      return true;
    });
  });
  w('vertex_group_smooth', 'Smooth Vertex Group', '꼭짓점 그룹 부드럽게', 'mod-weight', [num('factor', 'Factor', '정도', 0.5, 0, 1, 0.05), int('repeat', 'Repeat', '반복', 1, 1, 10000)], active((ctx, g, p) => each(ctx, (s) => { if (s.points.length < 2) return false; write(s, g, evenOut(read(s, g), p.repeat, () => p.factor, { ends: true, closed: Boolean(s.cyclic) })); return true; })));
  w('weight_toggle_direction', 'Weight Paint Toggle Direction', '가중치 칠하기 방향 바꾸기', 'flip', [], (ctx) => { const { data } = drawingOf(ctx); if (data.weightSubtract) delete data.weightSubtract; else data.weightSubtract = true; return undefined; }, { poll: inWeightMode, key: 'D' });
}

// ─────────────── the groups themselves
export function addDrawingGroup(data, name = 'Group') { data.groups ??= []; const to = freeName(data.groups, name); data.groups.push(to); data.paintGroup = to; return to; }
export function renameDrawingGroup(data, was, name) {
  if (!name || name === was || !data.groups?.includes(was)) return was;
  const to = freeName(data.groups.filter((g) => g !== was), name);
  data.groups = data.groups.map((g) => (g === was ? to : g));
  if (data.paintGroup === was) data.paintGroup = to;
  if (data.lockedGroups) data.lockedGroups = data.lockedGroups.map((g) => (g === was ? to : g));
  for (const l of data.layers) for (const s of l.strokes) if (s.weights && was in s.weights) { s.weights[to] = s.weights[was]; delete s.weights[was]; }
  for (const m of data.modifiers ?? []) for (const k of ['group', 'vertexGroup', 'targetGroup']) if (m[k] === was) m[k] = to;
  return to;
}
/** The vertex group operators of objects, on a drawing: each one does there what it does on a mesh. */
export function drawingGroups(getOp) {
  const over = (id, fn, poll = (data) => Boolean(data.groups?.length)) => {
    const op = getOp(`object.vertex_group_${id}`);
    if (!op) return;
    const [was, did] = [op.poll, op.exec];
    op.poll = (ctx) => (drawingOf(ctx) ? poll(drawingOf(ctx).data, ctx) : !was || was(ctx));
    op.exec = (ctx, p) => { const obj = drawingOf(ctx); return obj ? (fn(obj.data, p, ctx) === false ? 'CANCELLED' : undefined) : did(ctx, p); };
  };
  const editing = (data, ctx) => inDrawing(ctx) && Boolean(data.groups?.length);
  const picks = (ctx, fn) => { let n = 0; for (const d of E.drawingsOf(ctx, drawingOf(ctx))) for (const s of d.strokes) if (fn(s)) n++; return n > 0; };
  over('add', (data) => { addDrawingGroup(data); }, () => true);
  over('remove', (data, p) => {
    const locked = data.lockedGroups ?? [];
    const gone = p.all ? [...data.groups] : p.all_unlocked ? data.groups.filter((g) => !locked.includes(g)) : [activeWeights(data)].filter((g) => !locked.includes(g));
    if (!gone.length) return false;
    const at = data.groups.indexOf(activeWeights(data));
    data.groups = data.groups.filter((g) => !gone.includes(g));
    data.lockedGroups = locked.filter((g) => !gone.includes(g));
    if (!data.lockedGroups.length) delete data.lockedGroups;
    for (const l of data.layers) for (const s of l.strokes) if (s.weights) { for (const g of gone) delete s.weights[g]; if (!Object.keys(s.weights).length) delete s.weights; }
    data.paintGroup = data.groups[Math.max(0, Math.min(at, data.groups.length - 1))];
    return true;
  });
  const put = (data, ctx, g, w) => picks(ctx, (s) => { if (!E.picked(s)) return false; const list = read(s, g); s.points.forEach((_, i) => { if (E.knotPicked(s, i)) list[i] = w; }); write(s, g, list); return true; });
  over('assign', (data, p, ctx) => { const g = activeWeights(data); return !data.lockedGroups?.includes(g) && put(data, ctx, g, p.weight ?? 1); }, editing);
  over('assign_new', (data, p, ctx) => picks(ctx, E.picked) && put(data, ctx, addDrawingGroup(data), p.weight ?? 1), (data, ctx) => inDrawing(ctx));
  over('remove_from', (data, p, ctx) => {
    const groups = (p.use_all_groups ? data.groups : [activeWeights(data)]).filter((g) => !data.lockedGroups?.includes(g));
    return groups.length > 0 && picks(ctx, (s) => { if (!p.use_all_verts && !E.picked(s)) return false; for (const g of groups) write(s, g, read(s, g).map((w, i) => (p.use_all_verts || E.knotPicked(s, i) ? 0 : w))); return true; });
  }, editing);
  const pick = (on) => (data, p, ctx) => { const g = activeWeights(data); picks(ctx, (s) => { if (!s.weights?.[g]) return false; E.setSel(s, s.points.map((_, i) => (s.weights[g][i] > 0 ? (on ? E.wholeOf(s) : 0) : s.sel?.[i] ?? 0))); return true; }); };
  over('select', pick(true), editing);
  over('deselect', pick(false), editing);
  over('set_active', (data, p) => { const g = data.groups[Number(p.group)] ?? data.groups.find((x) => x === p.group); if (!g) return false; data.paintGroup = g; return true; });
  over('move', (data, p) => { const g = activeWeights(data); const i = data.groups.indexOf(g); const to = i + (p.direction === 'UP' ? -1 : 1); if (to < 0 || to >= data.groups.length) return false; [data.groups[i], data.groups[to]] = [data.groups[to], data.groups[i]]; return true; });
  over('lock', (data, p) => {
    const set = new Set(data.lockedGroups ?? []);
    const g = activeWeights(data);
    const on = { LOCK: () => true, UNLOCK: () => false, INVERT: (x) => !set.has(x), TOGGLE: () => !data.groups.every((x) => set.has(x)) }[p.action ?? 'TOGGLE'] ?? (() => true);
    const among = { ALL: () => true, SELECTED: (x) => x === g, UNSELECTED: (x) => x !== g }[p.mask ?? 'ALL'] ?? (() => true);
    const next = data.groups.filter((x) => (among(x) ? on(x) : set.has(x)));
    if (next.length) data.lockedGroups = next; else delete data.lockedGroups;
  });
}
const read = (s, g) => s.points.map((_, i) => s.weights?.[g]?.[i] ?? 0);
const write = (s, g, list) => { if (list.some((x) => x > 0)) (s.weights ??= {})[g] = list; else if (s.weights) { delete s.weights[g]; if (!Object.keys(s.weights).length) delete s.weights; } };
