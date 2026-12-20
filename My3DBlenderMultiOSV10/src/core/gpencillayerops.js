// Operators of a drawing's layers, groups of layers, masks, materials and frames. What they do is in gpencillayers.js.
import { bool, choice, freeName as freeAmong, int, text } from './opprops.js';
import { drawingOf, inDrawing, inDrawingMode, slotFor } from './gpencileditops.js';
import { GROUP_COLORS, materialStyle, ownStyle, usedSlots } from './gpencildata.js';
import { defaultMaterial } from './doc.js';
import * as E from './gpenciledit.js';
import * as L from './gpencillayers.js';

/** A new material in a document, as a slot of an object. */
export function newSlot(doc, obj, name, style) {
  const mat = defaultMaterial(freeAmong(doc.materials.map((m) => m.name), name));
  mat.baseColor = [...(style.showStroke === false ? style.fillColor : style.color)];
  mat.gp = style;
  doc.materials.push(mat);
  return slotFor(obj, mat.id);
}
/** Names of the layers of the active drawing, for lists to choose from. */
export const layerNames = (obj) => obj.data.layers.map((l) => l.name);

export function registerLayerOps(register) {
  const has = (ctx) => Boolean(drawingOf(ctx));
  const data = (ctx) => drawingOf(ctx).data;
  const layerOf = (ctx) => (has(ctx) ? L.activeLayerOf(data(ctx)) : null);
  const groupOf = (ctx) => (has(ctx) ? L.activeGroup(data(ctx)) : null);
  const aLayer = { poll: (ctx) => Boolean(layerOf(ctx)) };
  const aGroup = { poll: (ctx) => Boolean(groupOf(ctx)) };
  const op = (id, en, ko, icon, props, fn, more = {}) => register({ id: `grease_pencil.${id}`, en, ko, icon, props, poll: has, ...more, exec: (ctx, p) => (fn(data(ctx), p, ctx) === false ? 'CANCELLED' : undefined) });
  const matMaker = (ctx) => (name, style) => newSlot(ctx.doc, drawingOf(ctx), name, style);

  // ─── layers
  op('layer_active', 'Set Active Layer', '활성 레이어 정하기', 'layers', [int('layer', 'Layer', '레이어', 0, 0)], (d, p) => { if (!d.layers[p.layer]) return false; L.activate(d, d.layers[p.layer]); return true; });
  op('layer_add', 'Add New Layer', '새 레이어', 'add', [text('new_layer_name', 'Name', '이름')], (d, p, ctx) => { L.addLayer(d, p.new_layer_name, ctx.doc.frame); });
  op('layer_remove', 'Remove Layer', '레이어 제거', 'remove', [], (d) => { L.removeNode(d, L.activeLayerOf(d)); }, aLayer);
  op('layer_move', 'Reorder Layer', '레이어 순서 바꾸기', 'up', [choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])], (d, p) => { L.moveNode(d, L.activeGroup(d) ?? L.activeLayerOf(d), p.direction === 'UP'); }, { poll: (ctx) => { const what = groupOf(ctx) ?? layerOf(ctx); return Boolean(what) && L.siblings(data(ctx), what) > 1; } });
  op('layer_duplicate', 'Duplicate Layer', '레이어 복제', 'duplicate', [bool('empty_keyframes', 'Empty Keyframes', '빈 키프레임으로')], (d, p) => { L.duplicateLayer(d, L.activeLayerOf(d), p.empty_keyframes); }, aLayer);
  op('layer_merge', 'Merge Layers', '레이어 병합', 'merge', [choice('mode', 'Mode', '방식', 'ACTIVE', ['ACTIVE', 'GROUP', 'ALL'])], (d, p, ctx) => L.mergeInto(d, p.mode, matMaker(ctx)));
  op('layer_hide', 'Hide Layer(s)', '레이어 숨기기', 'hide', [bool('unselected', 'Unselected', '선택 안 한 것을')], (d, p) => L.hideNodes(d, p.unselected));
  op('layer_reveal', 'Show All Layers', '레이어 모두 보이기', 'show', [], (d) => L.setOf([...d.layers, ...(d.layerGroups ?? [])], 'hide', false));
  op('layer_isolate', 'Isolate Layers', '레이어만 남기기', 'layers', [bool('affect_visibility', 'Affect Visibility', '보이기도 함께')], (d, p) => { L.isolateLayer(d, p.affect_visibility); }, aLayer);
  op('layer_lock_all', 'Lock All Layers', '레이어 모두 잠그기', 'lock', [bool('lock', 'Lock Value', '잠금', true)], (d, p) => L.setOf([...d.layers, ...(d.layerGroups ?? [])], 'lock', p.lock));
  op('layer_duplicate_object', 'Duplicate Layer to New Object', '레이어를 선택한 오브젝트로 복제', 'duplicate', [bool('only_active', 'Only Active', '활성 레이어만', true), choice('mode', 'Mode', '프레임', 'ALL', ['ALL', 'ACTIVE'])], (d, p, ctx) => {
    const src = drawingOf(ctx);
    const others = ctx.doc.objects.filter((o) => o !== src && o.type === 'GPENCIL' && ctx.doc.selected.includes(o.id));
    const layers = p.only_active ? [L.activeLayerOf(d)] : d.layers;
    if (!others.length || !layers[0]) return false;
    for (const o of others) {
      for (const l of layers) {
        const copy = structuredClone(l);
        delete copy.group;
        delete copy.masks;
        copy.name = freeAmong([...o.data.layers, ...(o.data.layerGroups ?? [])].map((x) => x.name), l.name);
        if (p.mode === 'ACTIVE' && l.keyed) { const key = L.keyAt(l, ctx.doc.frame); copy.strokes = copy.strokes.filter((s) => (s.frame ?? 0) === key); if (copy.strokes.length || key == null) delete copy.blanks; else copy.blanks = [key]; }
        for (const s of copy.strokes) if (s.material != null) { const id = (src.materials ?? [])[s.material]; if (id == null) delete s.material; else s.material = slotFor(o, id); }
        o.data.layers.push(copy);
        o.data.activeLayer = o.data.layers.length - 1;
        delete o.data.activeGroup;
      }
    }
    return true;
  }, { poll: (ctx) => has(ctx) && ctx.doc.objects.some((o) => o !== drawingOf(ctx) && o.type === 'GPENCIL' && ctx.doc.selected.includes(o.id)) });

  // ─── groups
  op('layer_group_add', 'Add New Layer Group', '새 레이어 그룹', 'collection', [text('new_layer_group_name', 'Name', '이름')], (d, p) => { L.addGroup(d, p.new_layer_group_name); });
  op('layer_group_remove', 'Remove Layer Group', '레이어 그룹 제거', 'remove', [bool('keep_children', 'Keep children nodes', '안에 든 것은 남기기')], (d, p) => { L.removeNode(d, L.activeGroup(d), p.keep_children); }, aGroup);
  op('layer_group_color_tag', 'Group Color Tag', '그룹 색 표시', 'color', [choice('color_tag', 'Color Tag', '색 표시', 'COLOR1', GROUP_COLORS)], (d, p) => { const g = L.activeGroup(d); if (p.color_tag === 'NONE') delete g.color; else g.color = p.color_tag; }, aGroup);

  // ─── masks
  op('layer_mask_add', 'Add New Mask Layer', '마스크 레이어 추가', 'mask', [text('name', 'Layer', '레이어')], (d, p) => {
    const l = L.activeLayerOf(d);
    if (!d.layers.some((x) => x.name === p.name) || l.name === p.name || (l.masks ?? []).some((m) => m.layer === p.name)) return false;
    L.addMask(l, p.name);
    return true;
  }, aLayer);
  op('relative_layer_mask_add', 'Mask with Layer Above/Below', '위/아래 레이어로 가리기', 'mask', [choice('mode', 'Mode', '방식', 'ABOVE', ['ABOVE', 'BELOW'])], (d, p) => {
    const l = L.activeLayerOf(d);
    const { list, at } = L.findNode(L.treeOf(d), l);
    const other = list[at + (p.mode === 'ABOVE' ? 1 : -1)]?.layer;
    if (!other || (l.masks ?? []).some((m) => m.layer === other.name)) return false;
    L.addMask(l, other.name);
    l.useMasks = true;
    return true;
  }, aLayer);
  const aMask = { poll: (ctx) => Boolean(layerOf(ctx)?.masks?.length) };
  op('layer_mask_remove', 'Remove Mask Layer', '마스크 레이어 제거', 'remove', [], (d) => {
    const l = L.activeLayerOf(d);
    const i = Math.min(l.activeMask ?? 0, l.masks.length - 1);
    l.masks.splice(i, 1);
    if (l.masks.length) l.activeMask = Math.max(0, i - 1); else { delete l.masks; delete l.activeMask; }
  }, aMask);
  op('layer_mask_reorder', 'Reorder Layer Mask', '마스크 순서 바꾸기', 'up', [choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])], (d, p) => {
    const l = L.activeLayerOf(d);
    const i = Math.min(l.activeMask ?? 0, l.masks.length - 1);
    const to = i + (p.direction === 'UP' ? -1 : 1);
    if (to < 0 || to >= l.masks.length) return;
    [l.masks[i], l.masks[to]] = [l.masks[to], l.masks[i]];
    l.activeMask = to;
  }, aMask);

  // ─── materials
  const slots = (ctx) => (drawingOf(ctx).materials ?? []).map((id) => ctx.doc.materials.find((m) => m.id === id) ?? null);
  const withSlots = { poll: (ctx) => has(ctx) && slots(ctx).some(Boolean) };
  /** Changes hide/lock of the materials of slots: fn(slot) → { hide?, lock? } or null. */
  const mark = (ctx, fn) => { slots(ctx).forEach((m, i) => { const to = m && fn(i, m); if (!to) return; if (!m.gp && !Object.values(to).some(Boolean)) return; Object.assign(ownStyle(m), to); }); };
  const slotNow = (d) => d.activeMaterial ?? 0;
  op('material_reveal', 'Show All Materials', '재질 모두 보이기', 'show', [], (d, p, ctx) => mark(ctx, () => ({ hide: false })), withSlots);
  op('material_hide', 'Hide Materials', '재질 숨기기', 'hide', [bool('invert', 'Invert', '나머지를')], (d, p, ctx) => mark(ctx, (i) => ((i === slotNow(d)) !== p.invert ? { hide: true } : null)), withSlots);
  op('material_lock_all', 'Lock All Materials', '재질 모두 잠그기', 'lock', [], (d, p, ctx) => mark(ctx, () => ({ lock: true })), withSlots);
  op('material_unlock_all', 'Unlock All Materials', '재질 모두 풀기', 'unlock', [], (d, p, ctx) => mark(ctx, () => ({ lock: false })), withSlots);
  op('material_lock_unused', 'Lock Unused Materials', '안 쓰는 재질 잠그기', 'lock', [], (d, p, ctx) => { const used = usedSlots(d); if (d.layers.some((l) => l.strokes.some((s) => s.material == null))) used.add(0); mark(ctx, (i) => (used.has(i) ? null : { lock: true, hide: true })); }, withSlots);
  op('material_lock_unselected', 'Lock Unselected Materials', '선택하지 않은 재질 잠그기', 'lock', [], (d, p, ctx) => {
    const kept = new Set(E.drawingsOf(ctx, drawingOf(ctx)).flatMap((x) => x.strokes.filter(E.picked).map((s) => s.material ?? 0)));
    return mark(ctx, (i) => (kept.has(i) ? null : { lock: true }));
  }, { poll: (ctx) => inDrawing(ctx) && withSlots.poll(ctx) });
  op('material_isolate', 'Isolate Material', '이 재질만 남기기', 'material', [bool('affect_visibility', 'Affect Visibility', '보이기도 함께')], (d, p, ctx) => {
    const rest = slots(ctx).filter((m, i) => m && i !== slotNow(d));
    const on = rest.some((m) => { const st = materialStyle(m); return !st.lock && !(p.affect_visibility && st.hide); });
    mark(ctx, (i) => (i === slotNow(d) ? { lock: false } : { lock: on, ...(p.affect_visibility ? { hide: on } : {}) }));
  }, withSlots);
  op('material_copy_to_object', 'Copy Materials to Selected Object', '재질을 선택한 오브젝트로 복사', 'copy', [bool('only_active', 'Only Active', '활성 재질만', true)], (d, p, ctx) => {
    const src = drawingOf(ctx);
    const ids = (p.only_active ? [src.materials?.[slotNow(d)]] : src.materials ?? []).filter((id) => id != null);
    const others = ctx.doc.objects.filter((o) => o !== src && o.type === 'GPENCIL' && ctx.doc.selected.includes(o.id));
    if (!ids.length || !others.length) return false;
    for (const o of others) for (const id of ids) slotFor(o, id);
    return true;
  }, withSlots);

  // ─── frames
  const each = (d, all, fn) => { let n = 0; for (const l of all ? d.layers.filter((x) => L.layerOpen(d, x)) : [L.activeLayerOf(d)]) if (l && (all || L.layerOpen(d, l)) && fn(l)) n++; return n > 0; };
  const first = (ctx) => Math.min(1, ctx.doc.frame);
  op('active_frame_delete', 'Delete Active Frame(s)', '현재 프레임 지우기', 'delete', [bool('all', 'Delete all', '모든 레이어에서')], (d, p, ctx) => each(d, p.all, (l) => L.deleteShown(l, ctx.doc.frame)), { poll: has });
  op('delete_frame', 'Delete Frame', '프레임 지우기', 'delete', [choice('type', 'Type', '어디서', 'ACTIVE_FRAME', ['ACTIVE_FRAME', 'ALL_FRAMES'])], (d, p, ctx) => each(d, p.type === 'ALL_FRAMES', (l) => L.deleteShown(l, ctx.doc.frame)), { poll: inDrawingMode });
  op('frame_duplicate', 'Duplicate Active Frame(s)', '현재 프레임 복제', 'duplicate', [bool('all', 'Duplicate all', '모든 레이어에서')], (d, p, ctx) => each(d, p.all, (l) => L.duplicateFrame(l, ctx.doc.frame, first(ctx))));
  op('insert_blank_frame', 'Insert Blank Frame', '빈 프레임 넣기', 'add', [bool('all_layers', 'All Layers', '모든 레이어'), int('duration', 'Duration', '길이', 0, 0, 1048574)], (d, p, ctx) => { each(d, p.all_layers, (l) => L.blankFrame(l, ctx.doc.frame, p.duration, first(ctx))); return true; }, { key: 'Shift+I', poll: inDrawingMode });
  op('frame_clean_duplicate', 'Delete Duplicate Frames', '되풀이되는 프레임 지우기', 'clean', [bool('selected', 'Selected', '선택한 키프레임만')], (d, p) => { for (const l of d.layers) if (L.layerOpen(d, l)) L.dropRepeats(l, p.selected ? l.selFrames ?? [] : null); return true; });
}
