// Operators of the action library: saving, assigning and deleting actions, their slots, and markers kept with an action.
import { addActionStrip, assignAction, storeAction } from './anim.js';
import { targetOf } from './animchannels.js';
import { hidden } from './animops.js';
import { BAG, actionById, actionUsers, actionView, addSlot, assignSlot, convertAction, ensureAction, everyTarget, idTypeOf, linkActions, newAction, slotBag, targetName } from './animlink.js';
import { activeObject, getMaterial, selectedObjects, setFrame } from './doc.js';
import { actionTarget, sortMarkers } from './markers.js';
import { activeStrip } from './nlaops.js';
import { bool, int, text } from './opprops.js';

const curvesOf = (bag) => Object.keys(bag?.fcurves ?? {}).length;
const isEmpty = (action) => (action.slots ?? [action]).every((s) => !curvesOf(s) && !Object.keys(s.samples ?? {}).length);
const onBones = (action) => Object.keys(action?.fcurves ?? {}).some((k) => k.startsWith('bones.'));
const boneNames = (obj) => (obj?.type === 'ARMATURE' ? obj.data.bones.map((b) => b.name) : null);
/** The slot of an action that suits a target: one of its name and kind, or the first of its kind. */
export function suitableSlot(doc, target, action) {
  if (!action.slots) return null;
  const same = action.slots.filter((s) => s.idType === idTypeOf(doc, target) || s.idType === 'UNSPECIFIED');
  return same.find((s) => s.name === targetName(doc, target)) ?? same[0] ?? null;
}
/** A thing, its data and its materials. */
const related = (doc, obj) => [obj, obj.data, ...(obj.materials ?? []).map((id) => getMaterial(doc, id))].filter((t) => t && typeof t === 'object');
/** Moves slots, with everyone who plays them, into another action. */
export function moveSlots(doc, from, slots, to) {
  for (const slot of slots) {
    const users = actionUsers(doc, from.id, slot.handle);
    from.slots.splice(from.slots.indexOf(slot), 1);
    const { handle, name, idType, ...bag } = slot;
    void handle;
    const moved = addSlot(to, name, idType, bag);
    for (const u of users) u.set(to.id, moved.handle);
    for (const { c } of actionConstraints(doc)) if (c.action === from.id && Number(c.slot) === handle) { c.action = to.id; c.slot = moved.handle; }
  }
}
/** Every constraint that reads an action. */
export function* actionConstraints(doc) {
  for (const { target: o } of everyTarget(doc)) {
    for (const [index, c] of (Array.isArray(o.constraints) ? o.constraints : []).entries()) if (c.type === 'ACTION') yield { owner: o, bone: -1, index, c };
    for (const [bone, b] of (o.type === 'ARMATURE' ? o.data.bones : []).entries()) for (const [index, c] of (b.constraints ?? []).entries()) if (c.type === 'ACTION') yield { owner: o, bone, index, c };
  }
}
/** Takes an action out of the library; whoever played it keeps what it had as its own. */
export function removeAction(doc, action) {
  for (const u of actionUsers(doc, action.id)) u.clear();
  doc.actions = doc.actions.filter((a) => a !== action);
  for (const { c } of actionConstraints(doc)) if (c.action === action.id) { c.action = ''; if (c.slot) c.slot = ''; }
}

export function registerSlotOps(register) {
  const done = (n) => (n ? undefined : 'CANCELLED');
  const refresh = (ctx) => { linkActions(ctx.doc); setFrame(ctx.doc, ctx.doc.frame); };
  const op = (id, en, ko, icon, poll, exec, props = []) => register({ id, en, ko, icon, poll, props, exec: (ctx, p) => { const r = exec(ctx, p); if (r !== 'CANCELLED') refresh(ctx); return r; } });
  const REF = hidden('ref');
  const meant = (ctx, p = {}) => (p.ref ? targetOf(ctx.doc, p.ref) : actionTarget(ctx.doc));
  const library = (ctx) => (ctx.doc.actions?.length ?? 0) > 0;
  const withActive = (ctx) => library(ctx) && Boolean(activeObject(ctx.doc));
  const INDEX = int('index', 'Action', '액션', 0, 0);

  op('action.new', 'Save as Action', '액션으로 저장', 'save', (ctx) => curvesOf(actionTarget(ctx.doc)?.anim) > 0, ({ doc }, p) => {
    const target = actionTarget(doc);
    const stored = storeAction(doc, target, p.name || 'Action', target.bones ? target.bones.map((b) => b.name) : boneNames(activeObject(doc)));
    for (const f of BAG) if (f !== 'fcurves' && target.anim[f] && Object.keys(target.anim[f]).length) stored[f] = JSON.parse(JSON.stringify(target.anim[f]));
  }, [text('name', 'Name', '이름', 'Action')]);
  op('action.assign', 'Assign Action', '액션 지정', 'link', withActive, ({ doc }, p) => {
    const action = doc.actions[p.index];
    const obj = activeObject(doc);
    if (!action) return 'CANCELLED';
    const view = actionView(action, p.slot);
    // An action of bones belongs on the armature data, the rest on the object.
    const bones = obj.type === 'ARMATURE' && (onBones(view) || action.slots?.some((s) => s.idType === 'ARMATURE' && s !== view && !curvesOf(view)));
    const target = p.ref ? targetOf(doc, p.ref) : bones ? obj.data : obj;
    if (target.anim?.tweak) return 'CANCELLED';
    const same = !bones || !view.bones || JSON.stringify(view.bones) === JSON.stringify(boneNames(obj));
    if (p.linked && same) { const slot = action.slots ? action.slots.find((s) => s.handle === Number(p.slot)) ?? suitableSlot(doc, target, action) ?? (action.slots.length ? null : addSlot(action, targetName(doc, target), idTypeOf(doc, target))) : null; assignSlot(doc, target, action, slot); } else {
      // A copy, or one whose bones had to be matched by name: changing it leaves the library as it is.
      if (target.anim) { delete target.anim.action; delete target.anim.slot; for (const f of BAG) delete target.anim[f]; }
      assignAction(target, view, bones ? boneNames(obj) : null);
      for (const f of BAG) if (f !== 'fcurves' && view[f] && (!bones || same)) target.anim[f] = JSON.parse(JSON.stringify(view[f]));
    }
    return undefined;
  }, [INDEX, hidden('slot'), bool('linked', 'Share with Library', '라이브러리와 함께 쓰기'), REF]);
  op('action.strip_add', 'Add Action Strip', '액션 스트립 추가', 'ed-nla', withActive, ({ doc }, p) => {
    const obj = activeObject(doc);
    const view = actionView(doc.actions[p.index], p.slot);
    if (!view) return 'CANCELLED';
    const bones = obj.type === 'ARMATURE' && onBones(view);
    // On the object either way, so that the NLA editor shows it; a strip of bones reaches them through the data.
    addActionStrip(obj, view, doc.frame, bones ? boneNames(obj) : null, bones ? 'data.' : '');
    return undefined;
  }, [INDEX, hidden('slot')]);
  op('action.remove', 'Delete Action', '액션 삭제', 'delete', library, ({ doc }, p) => { const action = doc.actions[p.index]; if (!action) return 'CANCELLED'; removeAction(doc, action); return undefined; }, [INDEX]);
  op('action.rename', 'Rename Action', '액션 이름 바꾸기', 'rename', library, ({ doc }, p) => {
    const action = doc.actions[p.index];
    const bag = p.slot == null ? action : action?.slots?.find((s) => s.handle === Number(p.slot));
    const name = p.name.trim();
    if (!bag || !name) return 'CANCELLED';
    const taken = (p.slot == null ? doc.actions : action.slots).filter((x) => x !== bag).map((x) => x.name);
    let free = name;
    for (let i = 1; taken.includes(free); i++) free = `${name}.${String(i).padStart(3, '0')}`;
    bag.name = free;
    return undefined;
  }, [INDEX, hidden('slot'), text('name', 'Name', '이름')]);

  // ─────────────── slots
  const slotted = (ctx) => { const t = actionTarget(ctx.doc); return Boolean(t?.anim && (t.anim.action || curvesOf(t.anim))) && !t.anim.tweak; };
  op('anim.slot_new_for_id', 'New Slot', '새 슬롯', 'add', slotted, ({ doc }, p) => {
    const target = meant({ doc }, p);
    const now = actionById(doc, target?.anim?.action);
    // A thing that is on no slot gets a first one; otherwise the new one is called like the old.
    const was = now?.slots && slotBag(now, target.anim.slot);
    const action = target && ensureAction(doc, target);
    if (!action) return 'CANCELLED';
    assignSlot(doc, target, action, addSlot(action, was?.name ?? targetName(doc, target), idTypeOf(doc, target), target.bones ? { bones: target.bones.map((b) => b.name) } : {}));
    return undefined;
  }, [REF]);
  op('anim.slot_unassign_from_id', 'Unassign Slot', '슬롯 떼기', 'close', (ctx) => slotted(ctx), ({ doc }, p) => {
    const target = meant({ doc }, p);
    const action = target && ensureAction(doc, target);
    if (!action || target.anim.slot == null) return 'CANCELLED';
    assignSlot(doc, target, action, null);
    return undefined;
  }, [REF]);
  op('action.slot_assign', 'Assign Slot', '슬롯 지정', 'link', (ctx) => Boolean(actionById(ctx.doc, actionTarget(ctx.doc)?.anim?.action)), ({ doc }, p) => {
    const target = meant({ doc }, p);
    const action = actionById(doc, target?.anim?.action);
    const slot = action?.slots?.find((s) => s.handle === Number(p.slot));
    if (!slot) return 'CANCELLED';
    assignSlot(doc, target, action, slot);
    return undefined;
  }, [hidden('slot'), REF]);
  op('anim.slot_unassign_from_constraint', 'Unassign Slot from Constraint', '컨스트레인트에서 슬롯 떼기', 'close', (ctx) => [...actionConstraints(ctx.doc)].some((x) => x.owner === activeObject(ctx.doc) && x.c.action), ({ doc }, p) => {
    const x = [...actionConstraints(doc)].find((y) => y.owner === activeObject(doc) && y.c.action && (p.index == null || (y.index === p.index && y.bone === p.bone)));
    if (!x || x.c.slot === 0) return 'CANCELLED';
    x.c.slot = 0;
    return undefined;
  }, [hidden('index'), hidden('bone', -1)]);
  op('anim.slot_unassign_from_nla_strip', 'Unassign Slot from Strip', '스트립에서 슬롯 떼기', 'close', (ctx) => Boolean(activeStrip(ctx.doc)?.strip.linked), ({ doc }) => {
    const { strip } = activeStrip(doc);
    if (strip.slot === 0) return 'CANCELLED';
    const action = actionById(doc, strip.source);
    if (action && !action.slots) convertAction(doc, action);
    Object.assign(strip, { slot: 0, action: {} });
    delete strip.bag;
    return undefined;
  });
  op('anim.slot_channels_move_to_new_action', 'Move Slots to New Action', '슬롯을 새 액션으로', 'new', slotted, ({ doc, report }, p) => {
    const target = meant({ doc }, p);
    const action = target && ensureAction(doc, target);
    if (!action) return 'CANCELLED';
    // A slot is chosen in the list of slots, or with the row of something that is on it.
    const rows = new Set([...everyTarget(doc)].filter((x) => x.target.anim?.sel && x.target.anim.action === action.id).map((x) => x.target.anim.slot));
    const slots = action.slots.filter((s) => (p.slots ? p.slots.includes(s.handle) : s.sel || rows.has(s.handle)));
    if (!slots.length) { report?.('INFO', 'Select the slots first', '먼저 슬롯을 선택하세요'); return 'CANCELLED'; }
    for (const s of slots) delete s.sel;
    moveSlots(doc, action, slots, newAction(doc, slots.length === 1 ? `${slots[0].name}Action` : 'CombinedAction'));
    return undefined;
  }, [hidden('slots'), REF]);
  op('anim.separate_slots', 'Separate Slots', '슬롯마다 액션으로 나누기', 'ungroup', (ctx) => actionById(ctx.doc, actionTarget(ctx.doc)?.anim?.action)?.slots?.length > 0, ({ doc }, p) => {
    const action = actionById(doc, meant({ doc }, p)?.anim?.action);
    if (!action?.slots?.length) return 'CANCELLED';
    for (const slot of [...action.slots]) moveSlots(doc, action, [slot], newAction(doc, `${slot.name}Action`));
    return undefined;
  }, [REF]);
  op('anim.merge_animation', 'Merge Animation', '애니메이션 합치기', 'join', (ctx) => ctx.doc.selected.length > 1 && slotted(ctx), ({ doc }) => {
    const into = ensureAction(doc, actionTarget(doc));
    let n = 0;
    for (const obj of selectedObjects(doc)) for (const target of related(doc, obj)) {
      if (!target.anim || target.anim.tweak || (!target.anim.action && !curvesOf(target.anim))) continue;
      const from = ensureAction(doc, target);
      const slot = from === into ? null : slotBag(from, target.anim.slot);
      if (slot) { moveSlots(doc, from, [slot], into); n++; }
    }
    return done(n);
  });
  op('anim.convert_legacy_action', 'Convert Legacy Action', '옛 액션 바꾸기', 'refresh', (ctx) => { const t = actionTarget(ctx.doc); return Boolean(t?.anim) && (t.anim.action ? !actionById(ctx.doc, t.anim.action)?.slots : curvesOf(t.anim) > 0); }, ({ doc }, p) => {
    const target = meant({ doc }, p);
    const action = actionById(doc, target?.anim?.action);
    if (action) convertAction(doc, action, targetName(doc, target)); else if (target) ensureAction(doc, target); else return 'CANCELLED';
    return undefined;
  }, [REF]);
  op('anim.clear_useless_actions', 'Clear Useless Actions', '쓸모없는 액션 지우기', 'delete', library, ({ doc }, p) => {
    const list = doc.actions.filter((a) => isEmpty(a) && (!p.only_unused || !actionUsers(doc, a.id).length));
    for (const a of list) removeAction(doc, a);
    return done(list.length);
  }, [bool('only_unused', 'Only Unused', '쓰지 않는 것만', true)]);

  // ─────────────── markers of an action
  op('action.markers_make_local', 'Make Markers Local', '마커를 액션 안으로', 'marker', (ctx) => (ctx.doc.markers ?? []).some((m) => m.sel) && slotted(ctx), ({ doc }) => {
    const target = actionTarget(doc);
    const action = ensureAction(doc, target);
    const moving = doc.markers.filter((m) => m.sel);
    if (!moving.length) return 'CANCELLED';
    doc.markers = doc.markers.filter((m) => !m.sel);
    action.markers = sortMarkers({ markers: [...(action.markers ?? []), ...moving] });
    // They are shown right away, or they would seem to be gone.
    doc.animView = { ...doc.animView, poseMarkers: true };
    return undefined;
  });
}

