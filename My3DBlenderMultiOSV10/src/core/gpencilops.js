// Operators for a drawing's modifiers and its line art: add, order, copy, apply, and the keeping of line art as strokes.
import { activeObject, getObject, setFrame, strokeDeformer } from './doc.js';
import { GP_MODIFIERS, applyGPModifiers, createGPModifier, keysOf, strokesAt } from './gpencil.js';
import { SEGMENTS, centreHook, newSegment } from './gpencilmods.js';
import { lineArtStrokes } from './lineart.js';

const drawing = (ctx) => activeObject(ctx.doc)?.type === 'GPENCIL';
const modifiers = (ctx) => activeObject(ctx.doc).data.modifiers ?? [];
const index = { name: 'index', en: 'Index', ko: '순서', type: 'int', def: 0, min: 0, step: 1 };
/** A name none of a list has yet. */
const freeName = (list, wanted) => { const base = wanted.replace(/\.\d{3}$/, ''); let name = wanted; for (let n = 1; list.some((m) => m.name === name); n++) name = `${base}.${String(n).padStart(3, '0')}`; return name; };
const round = (x) => Math.round(x * 1e5) / 1e5;
const slim = (strokes) => strokes.map((s) => ({ ...s, points: s.points.map((p) => p.map(round)) }));

/** Works out the line art of the given modifiers at every frame of the scene, and keeps it with them. */
export function bakeLineArt(doc, pairs) {
  const back = doc.frame;
  for (const [, m] of pairs) delete m.baked;
  const made = pairs.map(() => ({}));
  for (let f = doc.frameStart; f <= doc.frameEnd; f += Math.max(1, doc.frameStep ?? 1)) {
    setFrame(doc, f);
    pairs.forEach(([obj, m], i) => { made[i][f] = slim(lineArtStrokes(doc, obj, m, f)); });
  }
  setFrame(doc, back);
  pairs.forEach(([, m], i) => { m.baked = made[i]; });
}
const lineArts = (doc, objects) => objects.flatMap((o) => (o?.type === 'GPENCIL' ? (o.data.modifiers ?? []).filter((m) => m.type === 'LINEART').map((m) => [o, m]) : []));
const chosen = (ctx, all) => lineArts(ctx.doc, all ? ctx.doc.objects : [activeObject(ctx.doc)]);

export function registerGPencilOps(register, bindNow) {
  const types = Object.keys(GP_MODIFIERS);
  register({
    id: 'gpencil.modifier_add', en: 'Add Grease Pencil Modifier', ko: '그리스 펜슬 모디파이어 추가', poll: drawing,
    props: [{ name: 'type', en: 'Type', ko: '종류', type: 'enum', def: 'THICKNESS', options: types }, { name: 'object', type: 'string', def: '', hidden: true }],
    exec: (ctx, p) => {
      const obj = activeObject(ctx.doc);
      const m = createGPModifier(p.type, p.type !== 'LINEART');
      m.name = freeName(modifiers(ctx), m.name);
      if (p.object && 'object' in m) { if (!getObject(ctx.doc, p.object)) return 'CANCELLED'; m.object = p.object; if (p.type === 'HOOK') { bindNow(ctx.doc, obj, m); centreHook(m); } if (p.type === 'TINT') m.tintMode = 'GRADIENT'; if (p.type === 'ARRAY') m.useObject = true; }
      // Line art draws on one layer: the one in hand.
      if (p.type === 'LINEART') m.layer = obj.data.layers[obj.data.activeLayer ?? 0]?.name ?? '';
      (obj.data.modifiers ??= []).push(m);
      return undefined;
    },
  });
  register({
    id: 'gpencil.modifier_remove', en: 'Remove Grease Pencil Modifier', ko: '그리스 펜슬 모디파이어 제거', poll: (ctx) => drawing(ctx) && modifiers(ctx).length > 0, props: [index],
    exec: (ctx, p) => (modifiers(ctx).splice(p.index, 1).length ? undefined : 'CANCELLED'),
  });
  register({
    id: 'gpencil.modifier_move', en: 'Move Grease Pencil Modifier', ko: '그리스 펜슬 모디파이어 옮기기', poll: (ctx) => drawing(ctx) && modifiers(ctx).length > 1,
    props: [index, { name: 'direction', en: 'Direction', ko: '방향', type: 'enum', def: 'UP', options: ['UP', 'DOWN'] }],
    exec: (ctx, p) => {
      const list = modifiers(ctx);
      const to = p.index + (p.direction === 'UP' ? -1 : 1);
      if (!list[p.index] || !list[to]) return 'CANCELLED';
      [list[p.index], list[to]] = [list[to], list[p.index]];
      return undefined;
    },
  });
  register({
    id: 'gpencil.modifier_copy', en: 'Duplicate Grease Pencil Modifier', ko: '그리스 펜슬 모디파이어 복제', poll: (ctx) => drawing(ctx) && modifiers(ctx).length > 0, props: [index],
    exec: (ctx, p) => {
      const list = modifiers(ctx);
      if (!list[p.index]) return 'CANCELLED';
      list.splice(p.index + 1, 0, { ...structuredClone(list[p.index]), name: freeName(list, list[p.index].name ?? GP_MODIFIERS[list[p.index].type].en) });
      return undefined;
    },
  });
  register({
    id: 'gpencil.modifier_apply', en: 'Apply Grease Pencil Modifier', ko: '그리스 펜슬 모디파이어 적용', poll: (ctx) => drawing(ctx) && modifiers(ctx).length > 0,
    props: [index, { name: 'all_keyframes', en: 'Apply to All Keyframes', ko: '모든 키프레임에 적용', type: 'bool', def: false }],
    exec: (ctx, p) => {
      // What the modifier makes of the drawing shown now, or of every one, becomes the drawing; the other modifiers stay as they are.
      const obj = activeObject(ctx.doc);
      const { data } = obj;
      const m = modifiers(ctx)[p.index];
      if (!m) return 'CANCELLED';
      const { frame } = ctx.doc;
      const alone = { ...data, modifiers: [{ ...m, enabled: true }] };
      if (p.all_keyframes) {
        const keys = [...new Set(data.layers.filter((l) => l.keyed).flatMap(keysOf))].sort((a, b) => a - b);
        const made = data.layers.map(() => new Map());
        for (const f of [...new Set([frame, ...keys])]) {
          setFrame(ctx.doc, f);
          const deform = strokeDeformer(ctx.doc, obj, f);
          data.layers.forEach((layer, i) => { if (layer.keyed ? keysOf(layer).includes(f) : f === frame) made[i].set(f, applyGPModifiers(alone, layer, strokesAt(layer, f), f, deform).strokes); });
        }
        setFrame(ctx.doc, frame);
        data.layers.forEach((layer, i) => { layer.strokes = [...made[i]].flatMap(([f, strokes]) => structuredClone(strokes).map((s) => ({ ...s, frame: layer.keyed ? f : s.frame ?? f }))); });
        data.modifiers.splice(p.index, 1);
        return undefined;
      }
      const deform = strokeDeformer(ctx.doc, obj, frame);
      const made = data.layers.map((layer) => {
        const shown = strokesAt(layer, frame);
        return { shown, done: applyGPModifiers(alone, layer, shown, frame, deform) };
      });
      data.layers.forEach((layer, i) => {
        const { shown, done } = made[i];
        const gone = new Set(shown);
        const at = layer.keyed ? shown[0]?.frame ?? frame : frame;
        layer.strokes = [...layer.strokes.filter((s) => !gone.has(s)), ...structuredClone(done.strokes).map((s) => ({ ...s, frame: s.frame ?? at }))];
        if (m.full || (m.layer && m.layer !== layer.name)) return;
        // Changes of the whole layer's look go to the layer.
        layer.color = done.color;
        if (done.opacity !== (layer.opacity ?? 1)) layer.opacity = done.opacity;
        if (layer.fillColor) layer.fillColor = done.fillColor;
      });
      data.modifiers.splice(p.index, 1);
      return undefined;
    },
  });

  // ─── the pieces of a dash or a time modifier
  for (const [type, id, en, ko] of [['DASH', 'dash', 'Dash', '점선'], ['TIME', 'time', 'Time', '시간']]) {
    const found = (ctx, p) => { const list = modifiers(ctx).filter((m) => m.type === type && m.full); const m = p.at >= 0 ? modifiers(ctx)[p.at] : p.modifier ? list.find((x) => x.name === p.modifier) : list[0]; return m?.type === type && m.full ? m : null; };
    const which = [{ name: 'modifier', en: 'Modifier', ko: '모디파이어', type: 'string', def: '' }, { name: 'at', type: 'int', def: -1, hidden: true }];
    const part = { name: 'index', en: 'Index', ko: '순서', type: 'int', def: -1, min: -1, step: 1 };
    const poll = (ctx) => drawing(ctx) && modifiers(ctx).some((m) => m.type === type && m.full);
    register({
      id: `object.grease_pencil_${id}_modifier_segment_add`, en: `Add ${en} Segment`, ko: `${ko} 구간 추가`, icon: 'add', poll, props: which,
      exec: (ctx, p) => {
        const m = found(ctx, p);
        if (!m) return 'CANCELLED';
        // After the active one.
        const at = Math.min(m.segments.length, (m.activeSegment ?? 0) + 1);
        m.segments.splice(at, 0, newSegment(type, { name: freeName(m.segments, SEGMENTS[type].name.def) }));
        m.activeSegment = at;
        return undefined;
      },
    });
    register({
      id: `object.grease_pencil_${id}_modifier_segment_remove`, en: `Remove ${en} Segment`, ko: `${ko} 구간 제거`, icon: 'close', poll, props: [...which, part],
      exec: (ctx, p) => {
        const m = found(ctx, p);
        const i = p.index < 0 ? m?.activeSegment ?? 0 : p.index;
        if (!m?.segments[i]) return 'CANCELLED';
        m.segments.splice(i, 1);
        m.activeSegment = Math.max(0, Math.min(m.segments.length - 1, m.activeSegment ?? 0));
        return undefined;
      },
    });
    register({
      id: `object.grease_pencil_${id}_modifier_segment_move`, en: `Move ${en} Segment`, ko: `${ko} 구간 옮기기`, poll, props: [...which, part, { name: 'type', en: 'Type', ko: '종류', type: 'enum', def: 'UP', options: ['UP', 'DOWN'] }],
      exec: (ctx, p) => {
        const m = found(ctx, p);
        const i = p.index < 0 ? m?.activeSegment ?? 0 : p.index;
        const to = i + (p.type === 'UP' ? -1 : 1);
        if (!m?.segments[i] || !m.segments[to]) return 'CANCELLED';
        [m.segments[i], m.segments[to]] = [m.segments[to], m.segments[i]];
        m.activeSegment = to;
        return undefined;
      },
    });
  }
  register({
    id: 'gpencil.hook_reset', en: 'Reset Hook', ko: '훅 다시 맞추기', icon: 'refresh', poll: (ctx) => drawing(ctx) && modifiers(ctx).some((m) => m.type === 'HOOK' && m.object != null), props: [index],
    exec: (ctx, p) => { const m = modifiers(ctx)[p.index]; return m?.type === 'HOOK' && bindNow(ctx.doc, activeObject(ctx.doc), m) ? undefined : 'CANCELLED'; },
  });

  const all = (name, en, ko) => [{ name, en, ko, type: 'bool', def: false }];
  register({
    id: 'object.lineart_bake_strokes', en: 'Bake Line Art', ko: '라인 아트 베이크', icon: 'physics', poll: (ctx) => lineArts(ctx.doc, ctx.doc.objects).length > 0, props: all('bake_all', 'Bake All', '모두 베이크'),
    exec: (ctx, p) => { const pairs = chosen(ctx, p.bake_all); if (!pairs.length) return 'CANCELLED'; bakeLineArt(ctx.doc, pairs); return undefined; },
  });
  register({
    id: 'object.lineart_clear', en: 'Clear Baked Line Art', ko: '베이크한 라인 아트 지우기', poll: (ctx) => lineArts(ctx.doc, ctx.doc.objects).some(([, m]) => m.baked), props: all('clear_all', 'Clear All', '모두 지우기'),
    exec: (ctx, p) => { const held = chosen(ctx, p.clear_all).filter(([, m]) => m.baked); for (const [, m] of held) delete m.baked; return held.length ? undefined : 'CANCELLED'; },
  });
}
