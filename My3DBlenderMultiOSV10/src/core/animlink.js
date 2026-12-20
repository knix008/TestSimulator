// The action library: actions with slots, and who uses them.
//
// An action is { id, name, fcurves, … } as it was first (one list of curves, "legacy"), or { id, name, slots: [{ handle, name, idType, fcurves, modifiers, … }] }: one
// layer, one list of curves per slot. Several things may use one slot: their `anim` and the action then hold the very same lists, so an edit anywhere is seen
// everywhere. A file holds a copy for each, and so does the text an undo step is; linkActions and relinkActions make them one again.
import { allStrips, stripActionRange, stripById, uniqueName } from './nla.js';

export const BAG = ['fcurves', 'modifiers', 'extrapolation', 'meta', 'groups', 'samples'];

/** What kind of thing a target is, as slots name it. */
export function idTypeOf(doc, target) {
  if (target === doc) return 'SCENE';
  if (target === doc.world) return 'WORLD';
  if (doc.materials?.includes(target)) return 'MATERIAL';
  const owner = doc.objects.find((o) => o.data === target);
  return owner ? (owner.type === 'ARMATURE' ? 'ARMATURE' : owner.type) : 'OBJECT';
}
export function targetName(doc, target) {
  if (target === doc) return doc.scenes?.find((s) => s.id === doc.activeScene)?.name ?? 'Scene';
  if (target === doc.world) return 'World';
  return target.name ?? doc.objects.find((o) => o.data === target)?.name ?? 'Data';
}

const scenesOf = (doc) => [doc, ...(doc.scenes ?? []).map((s) => s.state).filter(Boolean)];
/** Everything that can be animated, in every scene: [{ target, obj }]. */
export function* everyTarget(doc, here = false) {
  for (const scene of here ? [doc] : scenesOf(doc)) {
    yield { target: scene, obj: null };
    if (scene.world) yield { target: scene.world, obj: null };
    const seen = new Set();
    for (const obj of scene.objects ?? []) {
      yield { target: obj, obj };
      if (obj.data && typeof obj.data === 'object' && !seen.has(obj.data)) { seen.add(obj.data); yield { target: obj.data, obj }; }
    }
  }
  for (const m of doc.materials ?? []) yield { target: m, obj: null };
}

const animUser = (target, anim) => ({ kind: 'anim', target, anim, id: anim.action, slot: anim.slot, read: (f) => anim[f], write: (f, v) => { if (v === undefined) delete anim[f]; else anim[f] = v; }, clear: () => { delete anim.action; delete anim.slot; }, set: (id, slot) => { anim.action = id; if (slot == null) delete anim.slot; else anim.slot = slot; } });
const stripUser = (target, strip) => ({
  kind: 'strip', target, strip, id: strip.source, slot: strip.slot,
  read: (f) => (f === 'fcurves' ? strip.action : strip.bag?.[f]),
  write: (f, v) => { if (f === 'fcurves') strip.action = v ?? {}; else if (v === undefined) { if (strip.bag) delete strip.bag[f]; } else (strip.bag ??= {})[f] = v; },
  clear: () => { delete strip.source; delete strip.slot; delete strip.linked; },
  set: (id, slot) => { strip.source = id; strip.linked = true; if (slot == null) delete strip.slot; else strip.slot = slot; },
});
/** Who plays library actions: what is being edited, and linked strips. */
export function actionUsers(doc, id = null, slot = undefined) {
  const out = [];
  const take = (u) => { if (u.id && (id == null || u.id === id) && (slot === undefined || (u.slot ?? null) === (slot ?? null))) out.push(u); };
  for (const { target } of everyTarget(doc)) {
    const { anim } = target;
    if (!anim) continue;
    if (anim.action) take(animUser(target, anim));
    if (anim.tweak?.stored?.action) { const s = anim.tweak.stored; take({ ...animUser(target, s), kind: 'stored' }); }
    if (anim.nla?.length) for (const s of allStrips(anim)) if (s.linked && s.source) take(stripUser(target, s));
  }
  return out;
}

export const actionById = (doc, id) => (id ? doc.actions?.find((a) => a.id === id) ?? null : null);
/** Where an action keeps the curves of one slot: the slot, or an action without slots itself. */
export const slotBag = (action, slot) => (action?.slots ? action.slots.find((s) => s.handle === slot) ?? null : action);
/** An action as one list of curves, for what reads it: those of a slot, or of its first. */
export function actionView(action, slot = null) {
  if (!action?.slots) return action ?? null;
  const bag = (slot == null || slot === '' ? action.slots[0] : action.slots.find((s) => s.handle === Number(slot))) ?? null;
  return bag ? { ...action, ...bag, id: action.id, name: action.name, bones: bag.bones ?? action.bones ?? null, slots: undefined } : { ...action, fcurves: {}, slots: undefined };
}

/** Makes shared curves one list again after something replaced its own: whoever no longer holds what the action holds has changed it. */
export function linkActions(doc) {
  const tweaks = doc.tweaking ? tweakPairs(doc) : [];
  if (!doc.actions?.length && !tweaks.length) return;
  // A strip edited in place is the curves being edited.
  for (const { anim, strip } of tweaks) { const u = stripUser(null, strip); for (const f of BAG) if (u.read(f) !== anim[f]) u.write(f, anim[f]); }
  if (!doc.actions?.length) return;
  const groups = new Map();
  for (const u of actionUsers(doc)) { const key = `${u.id}|${u.slot ?? ''}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(u); }
  for (const users of groups.values()) {
    const bag = slotBag(actionById(doc, users[0].id), users[0].slot);
    if (!bag) continue;
    for (const f of BAG) {
      const old = bag[f];
      const changer = users.find((u) => u.read(f) !== old);
      if (!changer) continue;
      const now = changer.read(f);
      if (now === undefined) delete bag[f]; else bag[f] = now;
      for (const u of users) if (u.read(f) !== now) u.write(f, now);
    }
  }
}
/** After reading a file or an undo step: the library's lists are the ones everyone gets. */
export function relinkActions(doc) {
  if (doc.actions?.length) for (const u of actionUsers(doc)) {
    const bag = slotBag(actionById(doc, u.id), u.slot);
    // An action without that slot still is the one it uses, only not on any slot.
    if (!bag) { if (!actionById(doc, u.id)) u.clear(); continue; }
    for (const f of BAG) u.write(f, bag[f]);
  }
  if (doc.tweaking) for (const { anim, strip } of tweakPairs(doc)) { const u = stripUser(null, strip); for (const f of BAG) u.write(f, anim[f]); }
}
function tweakPairs(doc) {
  const out = [];
  for (const { target } of everyTarget(doc)) if (target.anim?.tweak) { const strip = stripById(target.anim, target.anim.tweak.strip); if (strip) out.push({ anim: target.anim, strip }); }
  return out;
}

const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
export const copyBag = (bag) => Object.fromEntries(BAG.filter((f) => bag?.[f] !== undefined).map((f) => [f, copy(bag[f])]));
const pickBag = (bag) => Object.fromEntries(BAG.filter((f) => bag?.[f] !== undefined).map((f) => [f, bag[f]]));

export function newAction(doc, name = 'Action', slots = []) {
  doc.actions ??= [];
  let n = doc.actions.length;
  while (doc.actions.some((a) => a.id === `act_${n}`)) n++;
  const action = { id: `act_${n}`, name: uniqueName(doc.actions.map((a) => a.name), name), slots };
  doc.actions.push(action);
  return action;
}
export function addSlot(action, name, idType, bag = {}) {
  const handle = Math.max(0, ...action.slots.map((s) => s.handle)) + 1;
  const slot = { handle, name: uniqueName(action.slots.map((s) => s.name), name), idType, fcurves: {}, ...bag };
  action.slots.push(slot);
  return slot;
}

/** A legacy action becomes one with a slot; everyone who used it uses that slot. */
export function convertAction(doc, action, name = 'Legacy Slot') {
  if (action.slots) return action.slots[0];
  const users = actionUsers(doc, action.id);
  action.slots = [];
  const slot = addSlot(action, name, users[0] ? idTypeOf(doc, users[0].target) : Object.keys(action.fcurves ?? {}).some((p) => p.startsWith('bones.')) ? 'ARMATURE' : 'OBJECT', { ...pickBag(action), ...(action.bones ? { bones: action.bones } : {}) });
  for (const f of [...BAG, 'bones']) delete action[f];
  for (const u of users) u.set(action.id, slot.handle);
  return slot;
}

/** Puts a target on a slot: from now on it plays what is there. With no slot it plays nothing. */
export function assignSlot(doc, target, action, slot) {
  target.anim ??= { fcurves: {}, nla: [] };
  const u = animUser(target, target.anim);
  u.set(action.id, slot?.handle ?? null);
  const bag = slot ?? (action.slots ? null : action);
  for (const f of BAG) u.write(f, bag ? bag[f] : undefined);
  if (!bag) { target.anim.fcurves = {}; target.anim.unassigned = true; } else delete target.anim.unassigned;
}
/** The library action a target's curves are in, made now if they were only its own. */
export function ensureAction(doc, target) {
  const { anim } = target;
  if (!anim) return null;
  const now = actionById(doc, anim.action);
  if (now) { if (!now.slots) convertAction(doc, now, targetName(doc, target)); return now; }
  const name = targetName(doc, target);
  const action = newAction(doc, `${name}Action`);
  const arm = target.bones ? { bones: target.bones.map((b) => b.name) } : {};
  assignSlot(doc, target, action, addSlot(action, name, idTypeOf(doc, target), { ...pickBag(anim), ...arm }));
  return action;
}
/** The library action a strip plays, made now if the strip had its own curves. */
export function ensureStripAction(doc, target, strip) {
  const now = strip.linked ? actionById(doc, strip.source) : null;
  if (now) return now;
  const action = newAction(doc, strip.name.replace(/\.\d{3}$/, '') || 'Action');
  const bag = { fcurves: strip.action ?? {}, ...strip.bag };
  const slot = addSlot(action, targetName(doc, target), idTypeOf(doc, target), bag);
  stripUser(target, strip).set(action.id, slot.handle);
  return action;
}
/** Curves of one's own again: nobody else's change with them. The library keeps the action when others use it or it is kept. */
export function unlinkTarget(target) {
  const { anim } = target;
  if (!anim?.action) return false;
  const bag = copyBag(anim);
  for (const f of BAG) if (bag[f] !== undefined) anim[f] = bag[f]; else delete anim[f];
  delete anim.action;
  delete anim.slot;
  return true;
}
/** What a copied object plays is its own: the actions it used are copied for it. */
export function ownCopies(doc, obj) {
  for (const target of [obj, obj.data]) {
    if (!target?.anim) continue;
    if (target.anim.action) unlinkTarget(target);
    for (const s of allStrips(target.anim)) if (s.linked) singleUser(s);
    if (target.anim.tweak) { delete target.anim.tweak; }
  }
}
/** A strip with curves of its own. */
export function singleUser(strip) {
  const bag = copyBag({ fcurves: strip.action, ...strip.bag });
  strip.action = bag.fcurves ?? {};
  delete bag.fcurves;
  if (Object.keys(bag).length) strip.bag = bag;
  for (const k of ['linked', 'source', 'slot']) delete strip[k];
}
export const bagRange = (bag) => stripActionRange({ action: bag?.fcurves, bag: { samples: bag?.samples } });
/** The frames an action plays: those set by hand, or where its keys are. */
export function playRange(action, slot = null) {
  if (action.useFrameRange) return [action.frameStart ?? 1, action.frameEnd ?? 250];
  const view = actionView(action, slot);
  return bagRange(view);
}
