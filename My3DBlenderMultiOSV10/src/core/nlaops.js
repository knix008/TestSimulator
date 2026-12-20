// Operators of the NLA editor: strips, tracks, metas, transitions, sound clips and editing a strip's action in place (tweak mode).
// A strip is picked by `sel`; the active one, which the panel shows, is named by doc.nlaActive: { ref, strip }.
import { FCURVE_MODIFIERS, autoHandles, newFModifier } from './anim.js';
import { nlaTargets, refOf, shownTargets } from './animchannels.js';
import { BAG, actionById, actionView, copyBag, ensureAction, ensureStripAction, idTypeOf, singleUser } from './animlink.js';
import { SELECT, SELECT_MODES, hidden, modifierClip } from './animops.js';
import { dropTrack } from './channelops.js';
import { activeObject, newId, selectedObjects, setFrame } from './doc.js';
import { addStrip, addTrack, allStrips, autoBlends, moveStrip, nlaTracks, resizeStrip, sortStrips, splitStrip, stripActionRange, stripById, stripRange, stripSceneTime, stripsOn, syncActionLength, syncStripEnd, trackHasRoom, uniqueName } from './nla.js';
import { bool, choice, int, text } from './opprops.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const done = (any) => (any ? undefined : 'CANCELLED');
const isClip = (s) => !s.type || s.type === 'CLIP';

/** The strips meant: [{ target, anim, strip }]. `index` is a place in the active object's flat list, as the first operators here had it. */
export function chosenStrips(doc, { index = null, active = false } = {}) {
  const all = nlaTargets(doc).flatMap(({ target, anim }) => (anim.nla ?? []).map((strip) => ({ target, anim, strip })));
  if (index !== null && index >= 0) { const target = activeObject(doc); const strip = target?.anim?.nla?.[index]; return strip ? [{ target, anim: target.anim, strip }] : []; }
  if (active) { const a = activeStrip(doc); return a ? [a] : []; }
  return all.filter((x) => x.strip.sel);
}
/** The strip the panel is about: the one last clicked, or the first selected. */
export function activeStrip(doc) {
  const a = doc.nlaActive;
  const list = nlaTargets(doc);
  if (a) for (const { target, anim, ref } of list) if (ref === a.ref) { const strip = stripById(anim, a.strip); if (strip) return { target, anim, strip }; }
  for (const { target, anim } of list) { const strip = anim.nla?.find((s) => s.sel); if (strip) return { target, anim, strip }; }
  return null;
}
export const setActiveStrip = (doc, target, strip) => { doc.nlaActive = { ref: refOf(doc, target), strip: strip.id }; };
const selectStrip = (s, on = true) => { if (on) s.sel = true; else delete s.sel; };

/** A strip that plays a library action, not yet on a track. `bones`: the names of the target's bones, when the action was made for others. */
export function stripOf(action, slot, start) {
  const view = actionView(action, slot?.handle ?? null);
  const strip = { name: action.name, action: view.fcurves ?? {}, start, end: start, scale: 1, influence: 1, blend: 'REPLACE', extrapolate: 'HOLD', mute: false, syncLength: true, source: action.id, linked: true, sel: true, ...(slot ? { slot: slot.handle } : {}) };
  const bag = Object.fromEntries(BAG.filter((f) => f !== 'fcurves' && view[f]).map((f) => [f, view[f]]));
  if (Object.keys(bag).length) strip.bag = bag;
  const range = action.useFrameRange ? [action.frameStart, action.frameEnd] : stripActionRange(strip);
  [strip.actionStart, strip.actionEnd] = range;
  return syncStripEnd(strip);
}
/** The slot of an action that suits a target: one of its name and kind, or the only one of its kind. */
export function suitableSlot(doc, target, action) {
  if (!action.slots) return null;
  const type = idTypeOf(doc, target);
  const same = action.slots.filter((s) => s.idType === type);
  return same.find((s) => s.name === target.name) ?? (same.length === 1 ? same[0] : null) ?? (action.slots.length === 1 && same.length ? same[0] : same[0] ?? null);
}

/** Moves what is being edited onto the NLA as a strip on the top track, or on a new one when there is no room. */
export function pushDown(doc, target) {
  const { anim } = target;
  if (!anim || anim.tweak || !Object.keys(anim.fcurves ?? {}).length) return null;
  const action = ensureAction(doc, target);
  const strip = stripOf(action, action.slots?.find((s) => s.handle === anim.slot) ?? null, 0);
  strip.start = strip.actionStart;
  syncStripEnd(strip);
  Object.assign(strip, { blend: anim.actionBlend ?? 'REPLACE', influence: anim.actionInfluence ?? 1, extrapolate: anim.actionExtrapolation ?? 'HOLD' });
  const count = nlaTracks(anim).length;
  addStrip(anim, strip);
  if (anim.nlaTracks.length > count) { const t = anim.nlaTracks.at(-1); t.name = uniqueName(anim.nlaTracks.filter((x) => x !== t).map((x) => x.name), action.name); t.sel = true; }
  clearEdited(anim);
  return strip;
}
/** Nothing is being edited any more; the library still has it. */
export function clearEdited(anim) { for (const f of BAG) delete anim[f]; anim.fcurves = {}; delete anim.action; delete anim.slot; }

/** Puts the action away on a muted, locked track at the bottom, for later. */
export function stashAction(doc, target) {
  const { anim } = target;
  if (!anim || anim.tweak || !Object.keys(anim.fcurves ?? {}).length) return null;
  const action = ensureAction(doc, target);
  const slot = action.slots?.find((s) => s.handle === anim.slot) ?? null;
  // The same one is not put away twice.
  if (nlaTracks(anim).some((t) => t.name.startsWith('[Action Stash]') && stripsOn(anim, t).some((s) => s.source === action.id && (s.slot ?? null) === (slot?.handle ?? null)))) { clearEdited(anim); return action; }
  const strip = stripOf(action, slot, 0);
  strip.start = strip.actionStart;
  syncStripEnd(strip);
  anim.nla ??= [];
  const track = addTrack(anim, null, '[Action Stash]');
  anim.nlaTracks = [track, ...anim.nlaTracks.filter((t) => t !== track)];
  Object.assign(track, { mute: true, sel: true });
  addStrip(anim, strip, Object.assign(track, { lock: false }));
  track.lock = true;
  delete strip.sel;
  clearEdited(anim);
  return action;
}

// ─────────────── tweak mode

const anyTweak = (doc) => [doc, doc.world, ...doc.materials, ...doc.objects.flatMap((o) => [o, o.data])].some((t) => t?.anim?.tweak);
/** The curves of a strip take the place of those being edited, which wait. */
export function enterTweak(doc, target, strip, { isolate = false, upper = false } = {}) {
  const { anim } = target;
  if (!isClip(strip) || !anim.nla?.includes(strip)) return false;
  if (anim.tweak) leaveTweak(doc, target);
  const stored = Object.fromEntries([...BAG, 'action', 'slot'].filter((f) => anim[f] !== undefined).map((f) => [f, anim[f]]));
  clearEdited(anim);
  anim.fcurves = strip.action ??= {};
  for (const f of BAG) if (f !== 'fcurves' && strip.bag?.[f]) anim[f] = strip.bag[f];
  if (strip.linked && strip.source) { anim.action = strip.source; if (strip.slot != null) anim.slot = strip.slot; }
  anim.tweak = { strip: strip.id, upper, isolate, stored };
  if (isolate) { const track = anim.nlaTracks.find((t) => t.id === strip.track); if (track && !track.solo) { for (const t of anim.nlaTracks) delete t.solo; track.solo = true; } }
  doc.tweaking = true;
  return true;
}
export function leaveTweak(doc, target, isolate = false) {
  const { anim } = target;
  if (!anim?.tweak) return false;
  const { stored, strip: id, isolate: isolated } = anim.tweak;
  const strip = stripById(anim, id);
  if (strip) {
    strip.action = anim.fcurves ?? {};
    for (const f of BAG) if (f !== 'fcurves') { if (anim[f] !== undefined) (strip.bag ??= {})[f] = anim[f]; else if (strip.bag) delete strip.bag[f]; }
    if (strip.syncLength) syncActionLength(strip);
    if (isolate || isolated) { const track = anim.nlaTracks?.find((t) => t.id === strip.track); if (track) delete track.solo; }
  }
  clearEdited(anim);
  Object.assign(anim, stored);
  delete anim.tweak;
  if (!anyTweak(doc)) delete doc.tweaking;
  return true;
}

export function registerNlaOps(register) {
  const quiet = { undo: false };
  const refresh = (ctx) => { for (const { anim } of nlaTargets(ctx.doc)) if (anim.nla?.some((s) => s.autoBlend)) autoBlends(anim); setFrame(ctx.doc, ctx.doc.frame); };
  const editing = (ctx) => Boolean(ctx.doc.tweaking);
  const any = (ctx) => nlaTargets(ctx.doc).some((x) => x.anim.nla?.length);
  const some = (ctx) => chosenStrips(ctx.doc).length > 0;
  const act = (ctx) => Boolean(activeStrip(ctx.doc));
  const op = (id, en, ko, icon, poll, exec, props = [], more = {}) => register({ id: `nla.${id}`, en, ko, icon, poll, props, exec: (ctx, p) => { const r = exec(ctx, p); if (r !== 'CANCELLED' && more.undo !== false) refresh(ctx); return r; }, ...more });
  const INDEX = hidden('index', null);
  const locked = ({ anim, strip }) => Boolean(anim.nlaTracks?.find((t) => t.id === strip.track)?.lock);
  const free = (ctx, p = {}) => chosenStrips(ctx.doc, p).filter((x) => !locked(x));
  const trackAt = (anim, strip) => nlaTracks(anim).find((t) => t.id === strip.track);

  // ─────────────── selecting
  op('select_all', 'Select All Strips', '스트립 모두 선택', 'tool-select', any, (ctx, p) => {
    const strips = nlaTargets(ctx.doc).flatMap((x) => x.anim.nla ?? []);
    const action = p.action === 'TOGGLE' ? (strips.some((s) => s.sel) ? 'DESELECT' : 'SELECT') : p.action;
    for (const s of strips) selectStrip(s, action === 'SELECT' || (action === 'INVERT' && !s.sel));
  }, [choice('action', 'Action', '동작', 'TOGGLE', SELECT)], quiet);
  op('click_select', 'Select Strip', '스트립 선택', 'tool-select', any, (ctx, p) => {
    const everyone = nlaTargets(ctx.doc).flatMap(({ target, anim, ref }) => (anim.nla ?? []).map((strip) => ({ target, anim, ref, strip })));
    const hit = everyone.find((x) => (p.strip ? x.strip.id === p.strip && (!p.ref || x.ref === p.ref) : p.track && x.strip.track === p.track && (!p.ref || x.ref === p.ref) && p.frame >= x.strip.start && p.frame <= x.strip.end));
    if (!hit) { if (!p.deselect_all) return 'CANCELLED'; for (const x of everyone) delete x.strip.sel; return undefined; }
    const on = p.extend ? !hit.strip.sel : true;
    if (!p.extend) for (const x of everyone) delete x.strip.sel;
    selectStrip(hit.strip, on);
    if (on) setActiveStrip(ctx.doc, hit.target, hit.strip);
    return undefined;
  }, [hidden('ref'), hidden('strip'), hidden('track'), hidden('frame', 0), bool('extend', 'Extend Select', '더하기'), bool('deselect_all', 'Deselect On Nothing', '빈 곳은 선택 해제')], quiet);
  // ymin and ymax count the rows of the NLA from the top; `rows` gives the track of each.
  op('select_box', 'Box Select Strips', '스트립 상자 선택', 'tool-box', any, (ctx, p) => {
    const [x0, x1, y0, y1] = [Math.min(p.xmin, p.xmax), Math.max(p.xmin, p.xmax), Math.min(p.ymin, p.ymax), Math.max(p.ymin, p.ymax)];
    const rows = ctx.nlaRowsShown?.() ?? null;
    let row = 0;
    for (const { anim, target } of nlaTargets(ctx.doc)) {
      row++;
      if (Object.keys(anim.fcurves ?? {}).length || anim.action) row++;
      for (const t of [...nlaTracks(anim)].reverse()) {
        const at = rows ? rows.findIndex((r) => r.track === t && r.target === target) : row;
        row++;
        const inRow = p.axis_range || (at >= 0 && at + 1 > y0 && at < y1);
        for (const s of stripsOn(anim, t)) { const inside = inRow && s.end >= x0 && s.start <= x1; if (p.mode === 'SET') selectStrip(s, inside); else if (inside) selectStrip(s, p.mode === 'ADD'); }
      }
    }
  }, [bool('axis_range', 'Axis Range', '프레임 범위만'), hidden('tweak'), hidden('xmin', 0), hidden('xmax', 0), hidden('ymin', 0), hidden('ymax', 0), hidden('wait_for_input', true), choice('mode', 'Mode', '방식', 'SET', SELECT_MODES)], quiet);
  op('select_leftright', 'Select Left/Right', '왼쪽/오른쪽 선택', 'tool-select', any, (ctx, p) => {
    const { frame } = ctx.doc;
    const mode = p.mode === 'CHECK' ? (p.frame == null ? null : p.frame < frame ? 'LEFT' : 'RIGHT') : p.mode;
    if (!mode) return 'CANCELLED';
    for (const { anim } of nlaTargets(ctx.doc)) for (const s of anim.nla ?? []) if (mode === 'LEFT' ? s.end < frame + 0.1 || s.start < frame : s.start > frame - 0.1 || s.end > frame) selectStrip(s, !p.extend || !s.sel); else if (!p.extend) selectStrip(s, false);
    return undefined;
  }, [choice('mode', 'Mode', '방식', 'CHECK', ['CHECK', 'LEFT', 'RIGHT']), bool('extend', 'Extend Select', '더하기'), hidden('frame')], quiet);
  op('previewrange_set', 'Set Preview Range to Selected', '선택한 스트립으로 미리보기 범위', 'seq-range', some, (ctx) => { const list = chosenStrips(ctx.doc).map((x) => x.strip); ctx.doc.previewRange = [Math.round(Math.min(...list.map((s) => s.start))), Math.round(Math.max(...list.map((s) => s.end)))]; });

  // ─────────────── the action and the stack
  const actives = (ctx) => { const obj = activeObject(ctx.doc); return [obj, obj?.data].filter((t) => t && typeof t === 'object' && Object.keys(t.anim?.fcurves ?? {}).length); };
  const pushPoll = (ctx) => actives(ctx).some((t) => !t.anim.tweak);
  op('action_pushdown', 'Push Down Action', '액션 내려놓기', 'down', (ctx) => pushPoll(ctx) || shownTargets(ctx.doc).some(({ target }) => Object.keys(target.anim?.fcurves ?? {}).length), (ctx, p) => {
    const target = p.ref ? shownTargets(ctx.doc).map((x) => x.target).find((t) => refOf(ctx.doc, t) === p.ref) : actives(ctx)[0] ?? shownTargets(ctx.doc).map((x) => x.target).find((t) => Object.keys(t.anim?.fcurves ?? {}).length);
    const strip = target && pushDown(ctx.doc, target);
    if (strip) setActiveStrip(ctx.doc, target, strip);
    return done(strip);
  }, [hidden('track_index', -1), hidden('ref')]);
  register({ id: 'action.push_down', en: 'Push Down Action', ko: '액션 내려놓기', icon: 'down', poll: pushPoll, exec: (ctx) => { let n = 0; for (const t of actives(ctx)) if (pushDown(ctx.doc, t)) n++; refresh(ctx); return done(n); } });
  const stash = (ctx, fresh) => {
    let n = 0;
    for (const t of actives(ctx)) if (stashAction(ctx.doc, t)) { n++; if (fresh) { t.anim.fcurves = {}; const a = ensureAction(ctx.doc, t); a.name = uniqueName(ctx.doc.actions.filter((x) => x !== a).map((x) => x.name), 'Action'); } }
    refresh(ctx);
    return done(n);
  };
  register({ id: 'action.stash', en: 'Stash Action', ko: '액션 보관', icon: 'save', poll: pushPoll, props: [bool('create_new', 'Create New Action', '새 액션 만들기', true)], exec: (ctx) => stash(ctx, false) });
  register({ id: 'action.stash_and_create', en: 'Stash and Start a New Action', ko: '보관하고 새 액션 시작', icon: 'new', poll: pushPoll, exec: (ctx) => stash(ctx, true) });
  const unlink = (ctx, p) => {
    let n = 0;
    const obj = activeObject(ctx.doc);
    for (const t of [obj, obj?.data]) {
      if (!t?.anim) continue;
      if (t.anim.tweak) { leaveTweak(ctx.doc, t); n++; continue; }
      if (!Object.keys(t.anim.fcurves ?? {}).length && !t.anim.action) continue;
      // What it was stays in the library, unless it is to go for good.
      const action = ensureAction(ctx.doc, t);
      clearEdited(t.anim);
      if (p.force_delete) ctx.doc.actions = ctx.doc.actions.filter((a) => a !== action || shownTargets(ctx.doc).some(({ target }) => target.anim?.action === a.id || allStrips(target.anim).some((s) => s.source === a.id)));
      n++;
    }
    refresh(ctx);
    return done(n);
  };
  const unlinkPoll = (ctx) => { const obj = activeObject(ctx.doc); return [obj, obj?.data].some((t) => t?.anim && (t.anim.tweak || t.anim.action || Object.keys(t.anim.fcurves ?? {}).length)); };
  for (const area of ['action', 'nla']) register({ id: area === 'nla' ? 'nla.action_unlink' : 'action.unlink', en: 'Unlink Action', ko: '액션 떼기', icon: 'close', poll: unlinkPoll, props: [bool('force_delete', 'Delete for Good', '완전히 삭제')], exec: unlink });
  // Stepping through the stack: the strip at this frame on the track above or below, and past the top what is edited on top of all.
  const layer = (up) => (ctx) => {
    const { doc } = ctx;
    let n = 0;
    for (const { target, anim } of nlaTargets(doc)) {
      if (!anim.nla?.length) continue;
      const tracks = nlaTracks(anim);
      const now = anim.tweak ? tracks.findIndex((t) => t.id === stripById(anim, anim.tweak.strip)?.track) : tracks.length;
      if (up && !anim.tweak) continue;
      const step = up ? 1 : -1;
      let found = null;
      for (let i = now + step; i >= 0 && i < tracks.length && !found; i += step) found = stripsOn(anim, tracks[i]).find((s) => isClip(s) && doc.frame >= s.start && doc.frame <= s.end) ?? null;
      if (!found && !up) continue;
      leaveTweak(doc, target, true);
      for (const s of anim.nla) delete s.sel;
      for (const t of anim.nlaTracks) delete t.sel;
      if (found) { found.sel = true; trackAt(anim, found).sel = true; setActiveStrip(doc, target, found); enterTweak(doc, target, found); }
      n++;
    }
    if (n) refresh(ctx);
    return done(n);
  };
  register({ id: 'action.layer_next', en: 'Next Layer', ko: '위 레이어로', icon: 'up', poll: editing, exec: layer(true) });
  register({ id: 'action.layer_prev', en: 'Previous Layer', ko: '아래 레이어로', icon: 'down', poll: any, exec: layer(false) });

  op('tweakmode_enter', 'Start Tweaking Strip Actions', '스트립 액션 편집 시작', 'pencil', (ctx) => !editing(ctx) && chosenStrips(ctx.doc).concat(activeStrip(ctx.doc) ?? []).some((x) => isClip(x.strip)), (ctx, p) => {
    const list = chosenStrips(ctx.doc);
    const first = activeStrip(ctx.doc);
    const seen = new Set();
    for (const { target, strip } of [...(first ? [first] : []), ...list]) if (!seen.has(target) && enterTweak(ctx.doc, target, strip, { isolate: p.isolate_action, upper: p.use_upper_stack_evaluation })) seen.add(target);
    return done(seen.size);
  }, [bool('isolate_action', 'Isolate Action', '이 액션만 보기'), bool('use_upper_stack_evaluation', 'Evaluate Upper Stack', '위 트랙도 계산')]);
  op('tweakmode_exit', 'Stop Tweaking Strip Actions', '스트립 액션 편집 끝', 'check', editing, (ctx, p) => { let n = 0; for (const t of [ctx.doc, ctx.doc.world, ...ctx.doc.materials, ...ctx.doc.objects.flatMap((o) => [o, o.data])]) if (t && leaveTweak(ctx.doc, t, p.isolate_action)) n++; return done(n); }, [bool('isolate_action', 'Isolate Action', '이 액션만 보기 끄기')]);

  // ─────────────── adding
  const objectAnim = (ctx) => { const o = activeObject(ctx.doc); return o ? (o.anim ??= { fcurves: {}, nla: [] }) : null; };
  op('actionclip_add', 'Add Action Strip', '액션 스트립 추가', 'ed-nla', (ctx) => Boolean(ctx.doc.actions?.length) && !editing(ctx), (ctx, p) => {
    const { doc } = ctx;
    const action = doc.actions.find((a) => a.id === p.action || a.name === p.action) ?? (p.action ? null : doc.actions[0]);
    if (!action) return 'CANCELLED';
    const places = nlaTargets(doc).flatMap(({ target, anim }) => nlaTracks(anim).filter((t) => t.sel && !t.lock).map((track) => ({ target, anim, track })));
    if (!places.length) { const anim = objectAnim(ctx); if (!anim) return 'CANCELLED'; places.push({ target: activeObject(doc), anim, track: null }); }
    let n = 0;
    for (const { target, anim, track } of places) {
      const bones = target.type === 'ARMATURE' && Object.keys(actionView(action).fcurves ?? {}).some((path) => path.startsWith('bones.'));
      const strip = stripOf(action, bones ? null : suitableSlot(doc, target, action), doc.frame);
      // An armature object's strip moves its bones through the data, by name, so it has curves of its own.
      if (bones) boneStrip(strip, actionView(action), target);
      const count = nlaTracks(anim).length;
      addStrip(anim, strip, track);
      if (anim.nlaTracks.length > count) trackAt(anim, strip).sel = true;
      setActiveStrip(doc, target, strip);
      n++;
    }
    return done(n);
  }, [text('action', 'Action', '액션')]);
  const pairs = (ctx) => nlaTargets(ctx.doc).flatMap(({ target, anim }) => nlaTracks(anim).filter((t) => !t.lock).flatMap((track) => { const list = stripsOn(anim, track); return list.slice(0, -1).map((a, i) => [a, list[i + 1]]).filter(([a, b]) => a.sel && b.sel && a.type !== 'TRANSITION' && b.type !== 'TRANSITION' && b.start > a.end).map(([a, b]) => ({ target, anim, track, a, b })); }));
  op('transition_add', 'Add Transition', '전환 추가', 'seq-fade', any, (ctx, p) => {
    const { doc } = ctx;
    const put = (anim, target, a, b) => { const strip = { type: 'TRANSITION', name: uniqueName(allStrips(anim).map((s) => s.name), 'Transition'), id: newId('st'), track: a.track, start: a.end, end: b.start, mute: false, sel: true }; anim.nla.push(strip); sortStrips(anim); setActiveStrip(doc, target, strip); };
    const list = p.index == null ? pairs(ctx) : [];
    for (const { target, anim, a, b } of list) put(anim, target, a, b);
    if (list.length) return undefined;
    // With no pair selected: from the strip given (or the first) to the next one after it.
    const x = chosenStrips(doc, { index: p.index ?? 0 })[0];
    if (!x || x.strip.type === 'TRANSITION') return 'CANCELLED';
    const next = x.anim.nla.filter((s) => s !== x.strip && s.type !== 'TRANSITION' && s.start > x.strip.end).sort((a, b) => a.start - b.start)[0];
    if (!next || x.anim.nla.some((s) => s.type === 'TRANSITION' && s.start === x.strip.end)) return 'CANCELLED';
    nlaTracks(x.anim);
    if (next.track !== x.strip.track) { if (!trackHasRoom(x.anim, trackAt(x.anim, x.strip), next.start, next.end, [next])) return 'CANCELLED'; const old = trackAt(x.anim, next); next.track = x.strip.track; if (!stripsOn(x.anim, old).length) x.anim.nlaTracks = x.anim.nlaTracks.filter((t) => t !== old); }
    put(x.anim, x.target, x.strip, next);
    return undefined;
  }, [INDEX]);
  op('soundclip_add', 'Add Sound Clip', '소리 클립 추가', 'sound', (ctx) => selectedObjects(ctx.doc).some((o) => o.type === 'SPEAKER'), (ctx) => {
    for (const o of selectedObjects(ctx.doc)) {
      if (o.type !== 'SPEAKER') continue;
      const anim = (o.anim ??= { fcurves: {}, nla: [] });
      const clip = ctx.doc.clips?.find((c) => c.id === o.data.sound);
      const seconds = clip?.seconds ?? clip?.duration ?? (clip?.length ? clip.length / (clip.fps || 24) : 0);
      const start = ctx.doc.frame;
      const strip = { type: 'SOUND', name: 'SoundClip', start, end: start + Math.max(1, Math.round(seconds * (ctx.doc.fps || 24)) || 10), mute: false, sel: true };
      const track = nlaTracks(anim).find((t) => t.sel && !t.lock) ?? null;
      addStrip(anim, strip, track);
      setActiveStrip(ctx.doc, o, strip);
    }
  });
  op('selected_objects_add', 'Include Selected Objects', '선택한 오브젝트 넣기', 'add', (ctx) => selectedObjects(ctx.doc).some((o) => !o.anim), (ctx) => { for (const o of selectedObjects(ctx.doc)) o.anim ??= { fcurves: {}, nla: [] }; });

  // ─────────────── copies
  const duplicate = (ctx, linked, frames) => {
    const list = chosenStrips(ctx.doc);
    for (const { target, anim, strip } of list) {
      const copy = clone({ ...strip, action: undefined, bag: undefined, strips: undefined });
      if (strip.strips) copy.strips = clone(strip.strips);
      if (isClip(strip)) {
        if (linked) { ensureStripAction(ctx.doc, target, strip); Object.assign(copy, { action: strip.action, ...(strip.bag ? { bag: strip.bag } : {}), source: strip.source, linked: true, ...(strip.slot == null ? {} : { slot: strip.slot }) }); } else {
          const { fcurves, ...bag } = copyBag({ fcurves: strip.action ?? {}, ...strip.bag });
          Object.assign(copy, { action: fcurves ?? {} }, Object.keys(bag).length ? { bag } : {});
          for (const k of ['source', 'linked', 'slot']) delete copy[k];
        }
      }
      copy.id = newId('st');
      copy.name = uniqueName(allStrips(anim).map((s) => s.name), strip.name);
      if (frames) moveStrip(copy, frames);
      delete strip.sel;
      copy.sel = true;
      // On the track above when there is room, else on a new one above that; from the top track it goes to the bottom, so that what shows stays what it was.
      const tracks = nlaTracks(anim);
      const at = tracks.findIndex((t) => t.id === strip.track);
      let track = frames && trackHasRoom(anim, tracks[at], copy.start, copy.end) ? tracks[at] : tracks[at + 1];
      if (!track || track.lock || !trackHasRoom(anim, track, copy.start, copy.end)) { const next = tracks[at + 1]; track = addTrack(anim); anim.nlaTracks = anim.nlaTracks.filter((t) => t !== track); anim.nlaTracks.splice(next ? anim.nlaTracks.indexOf(next) + 1 : 0, 0, track); track.sel = true; }
      copy.track = track.id;
      anim.nla.push(copy);
      sortStrips(anim);
      if (isClip(copy) && !linked) { const action = ensureStripAction(ctx.doc, target, copy); const was = actionById(ctx.doc, strip.source)?.name; if (was) action.name = uniqueName(ctx.doc.actions.filter((a) => a !== action).map((a) => a.name), was); }
      setActiveStrip(ctx.doc, target, copy);
    }
    return done(list.length);
  };
  const moved = (p) => p.TRANSFORM_OT_translate?.value?.[0] ?? p.frames;
  const MOVE = [int('frames', 'Frames', '프레임', 0), hidden('NLA_OT_duplicate'), hidden('TRANSFORM_OT_translate')];
  op('duplicate', 'Duplicate Strips', '스트립 복제', 'duplicate', some, (ctx, p) => duplicate(ctx, p.linked, 0), [bool('linked', 'Linked', '액션 함께 쓰기')]);
  op('duplicate_move', 'Duplicate', '복제', 'duplicate', some, (ctx, p) => duplicate(ctx, Boolean(p.NLA_OT_duplicate?.linked), moved(p)), MOVE);
  op('duplicate_linked_move', 'Duplicate Linked', '연결 복제', 'link', some, (ctx, p) => duplicate(ctx, p.NLA_OT_duplicate?.linked ?? true, moved(p)), MOVE);
  op('make_single_user', 'Make Single User', '독립 액션으로', 'seq-unlink', (ctx) => chosenStrips(ctx.doc).some((x) => x.strip.linked), (ctx) => { const list = free(ctx).filter((x) => x.strip.linked); for (const { target, strip } of list) { singleUser(strip); ensureStripAction(ctx.doc, target, strip); } return done(list.length); }, [hidden('confirm', true)]);

  // ─────────────── taking apart and away
  op('delete', 'Delete Strips', '스트립 삭제', 'delete', any, (ctx, p) => {
    const list = p.index == null && some(ctx) ? free(ctx) : chosenStrips(ctx.doc, { index: p.index ?? 0 });
    for (const { target, anim, strip } of list) {
      if (anim.tweak?.strip === strip.id) leaveTweak(ctx.doc, target);
      // A transition has nothing to go between any more.
      const mates = stripsOn(anim, trackAt(anim, strip));
      const i = mates.indexOf(strip);
      const gone = new Set([strip, ...(strip.type === 'TRANSITION' ? [] : [mates[i - 1], mates[i + 1]].filter((s) => s?.type === 'TRANSITION'))]);
      anim.nla = anim.nla.filter((s) => !gone.has(s));
    }
    return done(list.length);
  }, [INDEX]);
  op('split', 'Split Strips', '스트립 나누기', 'tool-knife', any, (ctx, p) => {
    const list = p.index == null && some(ctx) ? free(ctx) : chosenStrips(ctx.doc, { index: p.index ?? 0 });
    let n = 0;
    for (const { target, anim, strip } of list) {
      const second = splitStrip(target, anim.nla.indexOf(strip), ctx.doc.frame);
      if (!second) continue;
      second.id = newId('st');
      second.name = uniqueName(allStrips(anim).filter((s) => s !== second).map((s) => s.name), strip.name);
      n++;
    }
    return done(n);
  }, [INDEX]);
  op('strip_sync', 'Update Strip Length', '스트립 길이 갱신', 'refresh', any, (ctx, p) => { const [x] = chosenStrips(ctx.doc, { index: p.index ?? 0 }); if (!x) return 'CANCELLED'; syncStripEnd(x.strip); return undefined; }, [INDEX], quiet);
  op('push_down', 'Push Down Action', '액션 내려놓기', 'down', pushPoll, (ctx) => { const t = actives(ctx).includes(activeObject(ctx.doc)) ? activeObject(ctx.doc) : actives(ctx)[0]; const strip = pushDown(ctx.doc, t); if (strip) setActiveStrip(ctx.doc, t, strip); return done(strip); });

  // ─────────────── metas
  op('meta_add', 'Make Meta', '메타로 묶기', 'group', some, (ctx) => {
    let n = 0;
    for (const { target, anim } of nlaTargets(ctx.doc)) for (const track of nlaTracks(anim)) {
      if (track.lock) continue;
      let run = [];
      const close = () => {
        while (run[0]?.type === 'TRANSITION') run.shift();
        while (run.at(-1)?.type === 'TRANSITION') run.pop();
        if (run.length) {
          const meta = { type: 'META', name: uniqueName(allStrips(anim).map((s) => s.name), 'Meta'), id: newId('st'), track: track.id, start: run[0].start, end: run.at(-1).end, influence: 1, blend: 'REPLACE', extrapolate: 'HOLD', mute: false, sel: true, strips: run };
          anim.nla = [...anim.nla.filter((s) => !run.includes(s)), meta];
          setActiveStrip(ctx.doc, target, meta);
          n++;
        }
        run = [];
      };
      for (const s of stripsOn(anim, track)) if (s.sel) run.push(s); else close();
      close();
      sortStrips(anim);
    }
    return done(n);
  });
  op('meta_remove', 'Remove Meta', '메타 풀기', 'ungroup', (ctx) => chosenStrips(ctx.doc).some((x) => x.strip.type === 'META'), (ctx) => {
    for (const { target, anim, strip } of free(ctx)) {
      if (strip.type !== 'META') continue;
      for (const s of strip.strips) { s.track = strip.track; s.sel = true; }
      anim.nla = [...anim.nla.filter((s) => s !== strip), ...strip.strips];
      sortStrips(anim);
      if (strip.strips[0]) setActiveStrip(ctx.doc, target, strip.strips[0]);
    }
  });

  // ─────────────── where strips are
  const shiftTrack = (step) => (ctx) => {
    let n = 0;
    for (const { anim } of nlaTargets(ctx.doc)) {
      const tracks = nlaTracks(anim);
      const order = step > 0 ? [...tracks].reverse() : tracks;
      for (const t of order) {
        const to = tracks[tracks.indexOf(t) + step];
        if (!to || t.lock || to.lock) continue;
        for (const s of stripsOn(anim, t)) if (s.sel && trackHasRoom(anim, to, s.start, s.end)) { s.track = to.id; n++; }
      }
      if (n) sortStrips(anim);
    }
    return done(n);
  };
  op('move_up', 'Move Strips Up', '스트립 위로', 'up', some, shiftTrack(1));
  op('move_down', 'Move Strips Down', '스트립 아래로', 'down', some, shiftTrack(-1));
  op('move', 'Move Strips', '스트립 이동', 'tool-move', some, (ctx, p) => {
    if (!p.frames && !p.tracks) return 'CANCELLED';
    const list = free(ctx);
    for (const { strip } of list) moveStrip(strip, p.frames);
    for (const anim of new Set(list.map((x) => x.anim))) settleTracks(anim, list.filter((x) => x.anim === anim).map((x) => x.strip), p.tracks);
    return done(list.length);
  }, [int('frames', 'Frames', '프레임', 0), int('tracks', 'Tracks', '트랙', 0)]);
  op('scale', 'Scale Strips', '스트립 크기 조절', 'tool-scale', some, (ctx, p) => {
    const list = free(ctx).filter((x) => x.strip.type !== 'TRANSITION');
    const at = ctx.doc.frame;
    for (const { strip } of list) resizeStrip(strip, at + (strip.start - at) * p.factor, at + (strip.end - at) * p.factor);
    for (const anim of new Set(list.map((x) => x.anim))) settleTracks(anim, list.filter((x) => x.anim === anim).map((x) => x.strip), 0);
    return done(list.length);
  }, [{ name: 'factor', en: 'Factor', ko: '비율', type: 'number', def: 1, min: 0.01, step: 0.1 }]);
  op('swap', 'Swap Strips', '스트립 맞바꾸기', 'seq-swap', some, (ctx) => {
    let n = 0;
    for (const { anim } of nlaTargets(ctx.doc)) for (const track of nlaTracks(anim)) {
      if (track.lock) continue;
      const list = stripsOn(anim, track);
      // Two selected strips, or two runs of them, change places; each starts where the other did.
      const runs = [];
      list.forEach((s, i) => { if (!s.sel) return; const last = runs.at(-1); if (last && last.to === i - 1 && !(list.filter((x) => x.sel).length === 2)) { last.to = i; last.strips.push(s); } else runs.push({ to: i, strips: [s] }); });
      if (runs.length !== 2) continue;
      const [a, b] = runs.map((r) => ({ strips: r.strips, start: r.strips[0].start, end: r.strips.at(-1).end }));
      const both = [...a.strips, ...b.strips];
      const [toA, toB] = [b.start, a.start];
      if (!trackHasRoom(anim, track, toA, toA + (a.end - a.start), both) || !trackHasRoom(anim, track, toB, toB + (b.end - b.start), both)) continue;
      for (const s of a.strips) moveStrip(s, toA - a.start);
      for (const s of b.strips) moveStrip(s, toB - b.start);
      sortStrips(anim);
      n++;
    }
    return done(n);
  });
  op('snap', 'Snap Strips', '스트립 맞추기', 'snap', some, (ctx, p) => {
    const { doc } = ctx;
    const fps = doc.fps || 24;
    let n = 0;
    const to = (f) => {
      if (p.type === 'CFRA') return doc.frame;
      if (p.type === 'NEAREST_FRAME') return Math.floor(f + 0.5);
      if (p.type === 'NEAREST_SECOND') return Math.floor(f / fps + 0.5) * fps;
      return doc.markers.length ? doc.markers.reduce((b, m) => (Math.abs(m.frame - f) < Math.abs(b - f) ? m.frame : b), doc.markers[0].frame) : f;
    };
    for (const { anim } of nlaTargets(doc)) for (const track of [...nlaTracks(anim)]) {
      if (track.lock) continue;
      let run = [];
      const close = () => { if (run.length) { const by = to(run[0].start) - run[0].start; for (const s of run) moveStrip(s, by); settleTracks(anim, run, 0); n++; } run = []; };
      for (const s of stripsOn(anim, track)) if (s.sel) run.push(s); else close();
      close();
    }
    return done(n);
  }, [choice('type', 'Type', '종류', 'CFRA', ['CFRA', 'NEAREST_FRAME', 'NEAREST_SECOND', 'NEAREST_MARKER'])]);

  // ─────────────── what strips are
  op('mute_toggle', 'Toggle Muting', '음소거 전환', 'eye-off', some, (ctx) => { for (const { strip } of free(ctx)) strip.mute = !strip.mute; });
  op('apply_scale', 'Apply Scale', '크기 적용', 'tool-scale', some, (ctx) => {
    const list = free(ctx).filter((x) => isClip(x.strip) && (x.strip.scale ?? 1) !== 1);
    for (const { target, strip } of list) {
      // Others who play the same action keep it as it was.
      if (strip.linked && usersOf(ctx.doc, strip.source, strip.slot) > 1) { const { source } = strip; singleUser(strip); const action = ensureStripAction(ctx.doc, target, strip); action.name = uniqueName(ctx.doc.actions.filter((a) => a !== action).map((a) => a.name), actionById(ctx.doc, source)?.name ?? action.name); }
      const at = (f) => stripSceneTime({ ...strip, reverse: false }, f);
      const [from, to] = stripRange(strip);
      const range = [at(from), at(to)];
      for (const keys of Object.values(strip.action)) { for (const k of keys) { if (k.hl) k.hl[0] = at(k.hl[0]); if (k.hr) k.hr[0] = at(k.hr[0]); k.f = at(k.f); } autoHandles(keys); }
      strip.scale = 1;
      [strip.actionStart, strip.actionEnd] = range;
      syncStripEnd(strip);
    }
    return done(list.length);
  });
  op('clear_scale', 'Clear Scale', '크기 지우기', 'reset', some, (ctx) => { const list = free(ctx).filter((x) => isClip(x.strip)); for (const { strip } of list) { strip.scale = 1; syncStripEnd(strip); } return done(list.length); });
  op('action_sync_length', 'Sync Action Length', '액션 길이에 맞추기', 'sync', act, (ctx, p) => { const list = chosenStrips(ctx.doc, { active: p.active }).filter((x) => isClip(x.strip)); for (const { strip } of list) syncActionLength(strip); return done(list.length); }, [bool('active', 'Active Strip Only', '활성 스트립만', true)]);

  const meant = (ctx, p) => (p.only_active ? chosenStrips(ctx.doc, { active: true }) : chosenStrips(ctx.doc));
  const onlyActive = bool('only_active', 'Only Active', '활성 스트립만', true);
  op('fmodifier_add', 'Add F-Modifier', 'F-모디파이어 추가', 'modifier', act, (ctx, p) => { const list = meant(ctx, p); for (const { strip } of list) (strip.modifiers ??= []).push(newFModifier(p.type)); return done(list.length); }, [choice('type', 'Type', '종류', 'NOISE', Object.keys(FCURVE_MODIFIERS)), onlyActive]);
  op('fmodifier_copy', 'Copy F-Modifiers', 'F-모디파이어 복사', 'copy', (ctx) => activeStrip(ctx.doc)?.strip.modifiers?.length > 0, (ctx) => { modifierClip.set(activeStrip(ctx.doc).strip.modifiers); }, [], quiet);
  op('fmodifier_paste', 'Paste F-Modifiers', 'F-모디파이어 붙여넣기', 'paste', (ctx) => Boolean(modifierClip.get()) && act(ctx), (ctx, p) => { const list = meant(ctx, p); for (const { strip } of list) strip.modifiers = [...(p.replace ? [] : strip.modifiers ?? []), ...modifierClip.get()]; return done(list.length); }, [onlyActive, bool('replace', 'Replace Existing', '있던 것 대신')]);

  // ─────────────── tracks
  const withAnim = (ctx) => nlaTargets(ctx.doc).length > 0 || Boolean(activeObject(ctx.doc));
  op('tracks_add', 'Add Tracks', '트랙 추가', 'add', withAnim, (ctx, p) => {
    if (!nlaTargets(ctx.doc).length) objectAnim(ctx);
    let n = 0;
    for (const { anim } of nlaTargets(ctx.doc)) {
      const picked = nlaTracks(anim).filter((t) => t.sel);
      if (p.above_selected) { for (const t of picked) { addTrack(anim, t).sel = true; n++; } } else if (picked.length) { addTrack(anim).sel = true; n++; }
    }
    // With no track to go by, the active object gets one.
    if (!n) { const anim = objectAnim(ctx); if (!anim) return 'CANCELLED'; addTrack(anim).sel = true; n++; }
    return done(n);
  }, [bool('above_selected', 'Above Selected', '선택한 트랙 바로 위')]);
  op('tracks_delete', 'Delete Tracks', '트랙 삭제', 'delete', (ctx) => nlaTargets(ctx.doc).some((x) => x.anim.nlaTracks?.some((t) => t.sel)), (ctx) => {
    for (const { target, anim } of nlaTargets(ctx.doc)) for (const t of nlaTracks(anim).filter((x) => x.sel)) { if (anim.tweak && stripById(anim, anim.tweak.strip)?.track === t.id) leaveTweak(ctx.doc, target); dropTrack(anim, t); }
  });
}

/** Strips that were moved go to a track with room for them: theirs, the nearest above, or a new one. */
export function settleTracks(anim, strips, by = 0) {
  const tracks = nlaTracks(anim);
  for (const s of strips) {
    const at = tracks.findIndex((t) => t.id === s.track);
    let to = tracks[Math.max(0, Math.min(tracks.length - 1, at + by))];
    if (!trackHasRoom(anim, to, s.start, s.end, [s])) to = tracks.slice(tracks.indexOf(to) + 1).find((t) => !t.lock && trackHasRoom(anim, t, s.start, s.end, [s])) ?? addTrack(anim, to);
    s.track = to.id;
  }
  sortStrips(anim);
}
function usersOf(doc, id, slot) {
  let n = 0;
  for (const t of [doc, doc.world, ...doc.materials, ...doc.objects.flatMap((o) => [o, o.data])]) { if (!t?.anim) continue; if (t.anim.action === id && (t.anim.slot ?? null) === (slot ?? null)) n++; for (const s of allStrips(t.anim)) if (s.linked && s.source === id && (s.slot ?? null) === (slot ?? null)) n++; }
  return n;
}
/** A strip of a bone action for an armature object: the bones matched by name, the paths going through its data. */
export function boneStrip(strip, view, obj) {
  const names = obj.data.bones.map((b) => b.name);
  const curves = {};
  for (const [path, keys] of Object.entries(view.fcurves ?? {})) {
    const m = /^bones\.(\d+)\.(.*)$/.exec(path);
    const index = m ? (view.bones ? names.indexOf(view.bones[Number(m[1])]) : Number(m[1])) : -1;
    if (index >= 0) curves[`data.bones.${index}.${m[2]}`] = clone(keys);
  }
  strip.action = curves;
  for (const k of ['linked', 'slot', 'bag']) delete strip[k];
}
export const speakerOf = (doc, strip) => doc.objects.find((o) => o.type === 'SPEAKER' && allStrips(o.anim).includes(strip)) ?? null;
