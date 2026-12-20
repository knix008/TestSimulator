// Operators on keys, for the Dope Sheet (action.*) and the Graph Editor (graph.*). What happens to keys is in curvetools.js, what is worked on in animchannels.js; no editor
// has to be open. Frames given to them are scene frames, also while a strip is edited in place.
import { FCURVE_MODIFIERS, INTERPOLATIONS, KEY_TYPES, autoHandles, curveEnds, evalCurve, evalFCurve, getPath, newFModifier, setInterp, startCurve } from './anim.js';
import { activeCurve, animRows, curveBroken, curveMeta, driverRows, selectCurve, shownCurves, shownTargets, tidyMeta, toAction, toScene } from './animchannels.js';
import { BAG } from './animlink.js';
import * as tool from './curvetools.js';
import { setFrame } from './doc.js';
import { selectedMarkers } from './markers.js';
import { restValue, uniqueName } from './nla.js';
import { bool, choice, int, num } from './opprops.js';

const { anySelected, pickKey, handleSelected } = tool;
const clone = (x) => JSON.parse(JSON.stringify(x));
export const hidden = (name, def = null) => ({ name, type: 'any', def, hidden: true });
export const SELECT = ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'];
export const SELECT_MODES = ['SET', 'ADD', 'SUB'];
/** Handle kinds by the names scripts and menus use, as they are kept here. */
export const HANDLE_NAMES = { FREE: 'FREE', ALIGNED: 'ALIGNED', VECTOR: 'VECTOR', AUTO: 'AUTO_FREE', AUTO_CLAMPED: 'AUTO' };
export const EASINGS = { AUTO: 'AUTO', EASE_IN: 'IN', EASE_OUT: 'OUT', EASE_IN_OUT: 'IN_OUT' };

let clipboard = null;
let modifierList = null;
let variableList = null;
/** Copied F-modifiers: curves and strips share them. */
export const modifierClip = { get: () => (modifierList ? clone(modifierList) : null), set: (list) => { modifierList = clone(list); } };

/** Takes a curve away with everything said about it. */
export function dropCurve(anim, path) { for (const f of BAG) if (f !== 'groups' && anim[f]) delete anim[f][path]; }
/** A curve's new list of keys; one left with nothing at all goes. */
export function putKeys(anim, path, keys) {
  if (keys.length || anim.samples?.[path] || anim.modifiers?.[path]?.length) anim.fcurves[path] = keys; else dropCurve(anim, path);
}
/** The lists of keys a row of channels stands for, with the curve each belongs to. */
export const insideRow = (row) => (row.type === 'curve' ? [row] : (row.paths ?? Object.keys(row.target.anim.fcurves)).map((path) => ({ target: row.target, path, keys: row.target.anim.fcurves[path] })));

/** Is a point inside a closed outline of [x, y] points? */
export function insideOutline(outline, x, y) {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [[ax, ay], [bx, by]] = [outline[i], outline[j]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/** Selects the parts of a key: itself and its handles. */
export function setParts(k, { key, L, R }) {
  if (key) k.sel = true; else delete k.sel;
  for (const [side, on] of [['selL', L], ['selR', R]]) if (Boolean(on) === Boolean(key)) delete k[side]; else k[side] = Boolean(on);
}

/**
 * Selects keys by an area. `hit(frame, y)` says what is inside; y is a value in the graph, a row (counted from 0, its middle at .5) elsewhere.
 * `shown(curve)`: how high the graph draws a value, when it does not draw it at its own height. `handles`: in the graph, handles that show are picked on their own. Returns whether anything was inside.
 */
export function selectKeysIn(doc, { graph = false, hit, mode = 'SET', handles = true, shown = null }) {
  const on = mode !== 'SUB';
  let found = false;
  const show = new Set();
  for (const c of shownCurves(doc, graph)) for (const k of c.keys) { if (anySelected(k)) show.add(k); if (mode === 'SET') pickKey(k, false); }
  if (!graph) {
    animRows(doc).forEach((row, i) => { for (const c of insideRow(row)) for (const k of c.keys) if (hit(toScene(c.target, k.f), i + 0.5)) { found = true; pickKey(k, on); } });
    return found;
  }
  for (const c of shownCurves(doc, true)) { const height = shown?.(c) ?? ((v) => v); for (const k of c.keys) {
    const at = (p) => Boolean(p) && hit(toScene(c.target, p[0]), height(p[1]));
    if (at([k.f, k.v])) { found = true; pickKey(k, on); continue; }
    if (!handles || (k.interp ?? 'BEZIER') !== 'BEZIER' || !show.has(k)) continue;
    const [L, R] = [at(k.hl), at(k.hr)];
    if (!L && !R) continue;
    found = true;
    setParts(k, { key: Boolean(k.sel), L: L ? on : handleSelected(k, 'L'), R: R ? on : handleSelected(k, 'R') });
  } }
  return found;
}

/** The scene frames the selected keys are on. */
const selectedFrames = (doc, graph) => shownCurves(doc, graph).flatMap((c) => c.keys.filter((k) => k.sel).map((k) => toScene(c.target, k.f)));

/** Moves the selected parts of keys: `to(f, v)` answers where a point goes, null to leave the key. */
export function moveKeys(keys, to, withHandles = false) {
  let any = false;
  for (const k of keys) {
    if (!anySelected(k)) continue;
    if (k.sel) {
      const at = to(k.f, k.v);
      if (!at) continue;
      any = true;
      if (k.hl) k.hl = to(k.hl[0], k.hl[1]) ?? k.hl;
      if (k.hr) k.hr = to(k.hr[0], k.hr[1]) ?? k.hr;
      [k.f, k.v] = at;
      // Turned round in time, the handles change sides.
      if (k.hl && k.hr && k.hl[0] > k.f && k.hr[0] < k.f) [k.hl, k.hr] = [k.hr, k.hl];
    } else if (withHandles) for (const [side, name] of [['L', 'hl'], ['R', 'hr']]) {
      const at = handleSelected(k, side) && k[name] && to(k[name][0], k[name][1]);
      if (at) { any = true; dragHandle(k, side, at); }
    }
  }
  if (any) tool.settleKeys(keys);
  return any;
}
/** Puts one handle somewhere: an automatic one becomes one made by hand, and an Aligned pair stays in line. */
export function dragHandle(k, side, at) {
  const other = side === 'L' ? 'R' : 'L';
  const own = { L: k.typeL ?? k.handleType ?? 'AUTO', R: k.typeR ?? k.handleType ?? 'AUTO' };
  const auto = (s) => own[s] === 'AUTO' || own[s] === 'AUTO_FREE';
  if (own[side] === 'VECTOR') own[side] = 'FREE';
  if (auto(side)) { own[side] = 'ALIGNED'; if (auto(other)) own[other] = 'ALIGNED'; }
  if (own.L === own.R) { k.handleType = own.L; delete k.typeL; delete k.typeR; } else { k.typeL = own.L; k.typeR = own.R; }
  k[side === 'L' ? 'hl' : 'hr'] = [side === 'L' ? Math.min(k.f, at[0]) : Math.max(k.f, at[0]), at[1]];
  if (own[side] === 'ALIGNED' && own[other] === 'ALIGNED' && k.hl && k.hr) tool.alignHandle(k, other);
}
/** Sets or makes the key at a frame, in the way of the key before it. */
export function putKey(anim, path, frame, value, more = {}) {
  if (!anim.fcurves[path]) startCurve(anim, path);
  const keys = (anim.fcurves[path] ??= []);
  let k = keys.find((x) => Math.abs(x.f - frame) < 0.01);
  if (k) { tool.shiftKey(k, 0, value - k.v); Object.assign(k, more); } else {
    const before = keys.filter((x) => x.f < frame).at(-1);
    k = { f: frame, v: value, interp: before?.interp ?? 'BEZIER', ...more };
    const after = keys.find((x) => x.f > frame);
    // Between handles made by hand the curve is cut there, and the key then moved to its value.
    if (before && after && k.interp === 'BEZIER' && !more.handleType && tool.byHand(before, 'R') && tool.byHand(after, 'L')) {
      tool.cutBezier(before, k, after);
      const by = value - ((k.hl[1] - k.hr[1]) * ((frame - k.hr[0]) / ((k.hl[0] - k.hr[0]) || 1)) + k.hr[1]);
      k.hl[1] += by;
      k.hr[1] += by;
      k.handleType = 'ALIGNED';
    }
    keys.push(k);
    keys.sort((a, b) => a.f - b.f);
  }
  autoHandles(keys);
  return k;
}
const eachSelected = (keys, fn) => { let any = false; for (const k of keys) if (k.sel) { fn(k); any = true; } return any; };
/** A curve without its modifiers as samples, one per frame. */
const sampled = (c, from, to) => ({ start: from, values: Array.from({ length: to - from + 1 }, (_, i) => evalCurve(c.keys, from + i, c.target.anim.extrapolation?.[c.path])) });

// ─────────────── bones by name, and their other side
const boneAt = (c) => { const m = /(?:^|\.)bones\.(\d+)\./.exec(c.path); return m ? (c.target.bones ?? c.target.data?.bones)?.[Number(m[1])]?.name ?? null : null; };
/** The name of the bone on the other side: .L and .R, _l and _r, left and right. */
export function flipName(name) {
  const swap = { l: 'r', r: 'l', L: 'R', R: 'L' };
  let m = /^(.*[ ._-])([lrLR])(\.\d+)?$/.exec(name);
  if (m) return `${m[1]}${swap[m[2]]}${m[3] ?? ''}`;
  m = /^([lrLR])([ ._-].*)$/.exec(name);
  if (m) return `${swap[m[1]]}${m[2]}`;
  m = /left|right/i.exec(name);
  if (!m) return name;
  const word = m[0].toLowerCase() === 'left' ? 'right' : 'left';
  const as = m[0] === m[0].toUpperCase() ? word.toUpperCase() : /^[LR]/.test(m[0]) ? word[0].toUpperCase() + word.slice(1) : word;
  return name.slice(0, m.index) + as + name.slice(m.index + m[0].length);
}
/** What changes sign on the other side: X of a bone's location, Y and Z of its rotation. */
const flipsSign = (path) => /bones\.\d+\.pose\.(location\.0|rotation\.[12]|(?:quaternion|axisAngle)\.[23])$/.test(path);
const stemOf = (path, bone) => (bone ? path.replace(/bones\.\d+\./, `bones[${bone}].`) : path);

/** Pastes what was copied into the curves given. */
function paste(doc, into, p, cursor) {
  const { list, from, to, frame } = clipboard;
  const shift = { START: doc.frame - from, END: doc.frame - to, RELATIVE: doc.frame - frame, NONE: 0 }[p.offset] ?? 0;
  const axis = (path) => /\.(\d+)$/.exec(path)?.[1] ?? '';
  // First the very same curve, then the same property of something else, then the same axis of anything. One curve goes into all.
  const passes = list.length === 1 ? [() => true] : [(b, c, s) => b.ref === c.ref && b.stem === s, (b, c, s) => b.stem === s, (b, c) => axis(b.path) !== '' && axis(b.path) === axis(c.path)];
  for (const same of passes) {
    let any = false;
    for (const c of into) {
      const bone = boneAt(c);
      const source = list.find((b) => same(b, c, stemOf(c.path, bone && p.flipped ? flipName(bone) : bone)));
      if (!source) continue;
      const here = (f) => toAction(c.target, f);
      const mirror = p.flipped && flipsSign(c.path) ? -1 : 1;
      const keys = source.keys.map((k) => { const x = clone(k); if (mirror < 0) for (const h of ['hl', 'hr']) if (x[h]) x[h][1] = -x[h][1]; x.v *= mirror; tool.shiftKey(x, here(x.f + shift) - x.f, 0); return x; });
      const now = here(doc.frame);
      const [head, tail] = [keys[0], keys.at(-1)];
      let rise = 0;
      if (p.value_offset === 'LEFT_KEY') { const left = c.keys.filter((k) => k.f < now - 1e-4).at(-1) ?? c.keys[0]; if (left) rise = left.v - head.v; }
      if (p.value_offset === 'RIGHT_KEY') { const right = c.keys.find((k) => k.f > now + 1e-4) ?? c.keys.at(-1); if (right) rise = right.v - tail.v; }
      if (p.value_offset === 'CURRENT_FRAME' && c.keys.length) rise = evalFCurve(c.target.anim, c.path, now) - head.v;
      if (p.value_offset === 'CURSOR_VALUE') rise = cursor - head.v;
      for (const k of keys) { tool.shiftKey(k, 0, rise); pickKey(k); }
      putKeys(c.target.anim, c.path, tool.pasteKeys(c.keys, keys, { merge: p.merge, range: [head.f, tail.f], allRange: [here(from + shift), here(to + shift)] }));
      any = true;
    }
    if (any) return true;
  }
  return false;
}

export function registerAnimKeyOps(register) {
  const quiet = { undo: false };
  const done = (any) => (any ? undefined : 'CANCELLED');
  const refresh = (ctx) => { setFrame(ctx.doc, ctx.doc.frame); };
  const curves = (ctx, graph) => shownCurves(ctx.doc, graph);
  const free = (ctx, graph) => curves(ctx, graph).filter((c) => !c.lock && !c.samples);
  const has = (graph) => (ctx) => curves(ctx, graph).length > 0;
  const hasKeys = (graph) => (ctx) => curves(ctx, graph).some((c) => c.keys.some(anySelected));
  /** Works on every curve that may be edited; `fn` answers true, or the new list of keys. */
  const edit = (ctx, graph, fn) => {
    let any = false;
    for (const c of free(ctx, graph)) { const r = fn(c.keys, c); if (!r) continue; any = true; if (Array.isArray(r)) putKeys(c.target.anim, c.path, r); }
    if (any) refresh(ctx);
    return done(any);
  };
  const cursor = (ctx) => ctx.doc.graphCursor ?? 0;
  /** One operator under the name of each editor. `props` may depend on which. */
  const both = (id, en, ko, icon, exec, { props = [], poll = hasKeys, more = {} } = {}) => {
    for (const [area, graph] of [['action', false], ['graph', true]]) register({ id: `${area}.${id}`, en, ko, icon, poll: poll(graph), props: typeof props === 'function' ? props(graph) : props, exec: (ctx, p) => exec(ctx, p, graph), ...more });
  };
  const graph = (id, en, ko, icon, exec, props = [], poll = hasKeys(true), more = {}) => register({ id: `graph.${id}`, en, ko, icon, poll, props, exec, ...more });

  // ─────────────── copy, paste, duplicate, delete
  both('copy', 'Copy Keyframes', '키프레임 복사', 'copy', (ctx, p, g) => {
    const list = curves(ctx, g).map((c) => ({ ref: c.ref, path: c.path, stem: stemOf(c.path, boneAt(c)), keys: c.keys.filter((k) => k.sel).map((k) => { const x = clone(k); tool.shiftKey(x, toScene(c.target, k.f) - k.f, 0); return x; }) })).filter((c) => c.keys.length);
    if (!list.length) return 'CANCELLED';
    const frames = list.flatMap((c) => c.keys.map((k) => k.f));
    clipboard = { list, from: Math.min(...frames), to: Math.max(...frames), frame: ctx.doc.frame };
    return undefined;
  }, { more: quiet });
  both('paste', 'Paste Keyframes', '키프레임 붙여넣기', 'paste', (ctx, p, g) => { if (!paste(ctx.doc, free(ctx, g).filter((c) => c.sel), p, cursor(ctx))) return 'CANCELLED'; refresh(ctx); return undefined; }, {
    poll: (g) => (ctx) => Boolean(clipboard) && has(g)(ctx),
    props: (g) => [choice('offset', 'Offset', '오프셋', 'START', ['START', 'END', 'RELATIVE', 'NONE']), ...(g ? [choice('value_offset', 'Value Offset', '값 오프셋', 'NONE', ['LEFT_KEY', 'RIGHT_KEY', 'CURRENT_FRAME', 'CURSOR_VALUE', 'NONE'])] : []), choice('merge', 'Merge', '합치기', 'MIX', ['MIX', 'OVER_ALL', 'OVER_RANGE', 'OVER_RANGE_ALL']), bool('flipped', 'Flipped', '뒤집기')],
  });
  const remove = (ctx, p, g) => edit(ctx, g, (keys) => { const kept = keys.filter((k) => !k.sel); return kept.length === keys.length ? false : autoHandles(kept); });
  both('delete', 'Delete Keyframes', '키프레임 삭제', 'delete', remove, { props: [hidden('confirm', true)] });
  register({ id: 'action.delete_selected', en: 'Delete Selected Keys', ko: '선택 키 삭제', icon: 'delete', poll: hasKeys(false), exec: (ctx, p) => remove(ctx, p, false) });

  const duplicate = (ctx, df, dv, g) => edit(ctx, g, (keys, c) => {
    const picked = keys.filter((k) => k.sel);
    if (!picked.length) return false;
    if (!df && !dv) return true;
    const copies = picked.map((k) => { const x = clone(k); tool.shiftKey(x, toAction(c.target, toScene(c.target, k.f) + df) - k.f, dv); pickKey(x); return x; });
    for (const k of keys) pickKey(k, false);
    return tool.settleKeys([...keys, ...copies]);
  });
  const moved = (p) => ['TRANSFORM_OT_translate', 'TRANSFORM_OT_transform'].map((n) => p[n]?.value).find(Boolean) ?? null;
  const MOVE = [hidden('TRANSFORM_OT_transform'), hidden('TRANSFORM_OT_translate'), hidden('ACTION_OT_duplicate'), hidden('GRAPH_OT_duplicate')];
  const frames = int('frames', 'Frames', '프레임', 0);
  const value = num('value', 'Value', '값', 0);
  register({ id: 'action.duplicate', en: 'Duplicate Selected Keys', ko: '선택 키 복제', icon: 'duplicate', poll: hasKeys(false), props: [int('offset', 'Offset', '이동', 10)], exec: (ctx, p) => duplicate(ctx, p.offset, 0, false) });
  register({ id: 'action.duplicate_move', en: 'Duplicate', ko: '복제', icon: 'duplicate', poll: hasKeys(false), props: [frames, ...MOVE], exec: (ctx, p) => duplicate(ctx, moved(p)?.[0] ?? p.frames, 0, false) });
  graph('duplicate', 'Duplicate Keyframes', '키프레임 복제', 'duplicate', (ctx, p) => duplicate(ctx, p.frames, p.value, true), [frames, value, hidden('mode', 'TRANSLATION')]);
  graph('duplicate_move', 'Duplicate', '복제', 'duplicate', (ctx, p) => duplicate(ctx, moved(p)?.[0] ?? p.frames, moved(p)?.[1] ?? p.value, true), [frames, value, ...MOVE]);

  // Moving, scaling and extending what is selected: what G, S and E do, with numbers instead of the mouse.
  const FRAMES = num('frames', 'Frames', '프레임', 0, undefined, undefined, 1);
  both('keys_move', 'Move Keyframes', '키프레임 이동', 'tool-move', (ctx, p, g) => edit(ctx, g, (keys, c) => moveKeys(keys, (f, v) => [toAction(c.target, toScene(c.target, f) + p.frames), v + (g ? p.value : 0)], g)), { props: (g) => [FRAMES, ...(g ? [value] : [])] });
  const middle = (ctx) => { const list = curves(ctx, true).flatMap((c) => c.keys.filter((k) => k.sel)); const mid = (all) => (Math.min(...all) + Math.max(...all)) / 2; return [mid(list.map((k) => k.f)), mid(list.map((k) => k.v))]; };
  both('keys_scale', 'Scale Keyframes', '키프레임 크기 조절', 'tool-scale', (ctx, p, g) => {
    const mid = g && p.around === 'SELECTION' ? middle(ctx) : null;
    return edit(ctx, g, (keys, c) => {
      const [f0, v0] = mid ?? [toAction(c.target, ctx.doc.frame), cursor(ctx)];
      return moveKeys(keys, (f, v) => [f0 + (f - f0) * p.factor, g ? v0 + (v - v0) * p.value : v], g);
    });
  }, { props: (g) => [num('factor', 'Time', '시간', 1), ...(g ? [num('value', 'Value', '값', 1), choice('around', 'Around', '중심', 'CURSOR', ['CURSOR', 'SELECTION'])] : [])] });
  both('keys_extend', 'Extend Keyframes', '한쪽 키프레임만 이동', 'next', (ctx, p, g) => edit(ctx, g, (keys, c) => {
    const now = toAction(c.target, ctx.doc.frame);
    const going = new Set(keys.filter((k) => k.sel && (p.side === 'RIGHT' ? k.f >= now : k.f <= now)));
    if (!going.size) return false;
    for (const k of going) tool.shiftKey(k, p.frames, g ? p.value : 0);
    return tool.settleKeys(keys);
  }), { props: (g) => [frames, choice('side', 'Side', '쪽', 'RIGHT', ['LEFT', 'RIGHT']), ...(g ? [value] : [])] });

  // ─────────────── selecting
  const pick = { more: quiet, poll: has };
  const MODE = choice('mode', 'Mode', '방식', 'SET', SELECT_MODES);
  both('select_all', 'Select All', '모두 선택', 'tool-select', (ctx, p, g) => {
    const keys = curves(ctx, g).flatMap((c) => c.keys);
    const action = p.action === 'TOGGLE' ? (keys.some(anySelected) ? 'DESELECT' : 'SELECT') : p.action;
    for (const k of keys) pickKey(k, action === 'SELECT' || (action === 'INVERT' && !k.sel));
    // In the graph the curves go along: none but the active one stays chosen, or all are.
    if (g && action !== 'INVERT') { const active = activeCurve(ctx.doc); for (const c of curves(ctx, g)) selectCurve(c.target.anim, c.path, action === 'SELECT' || (c.path === active?.path && c.target === active.target)); }
  }, { ...pick, props: [choice('action', 'Action', '동작', 'TOGGLE', SELECT)] });
  both('select_more', 'Select More', '더 선택', 'tool-select', (ctx, p, g) => { for (const c of curves(ctx, g)) tool.selectMore(c.keys); }, pick);
  both('select_less', 'Select Less', '덜 선택', 'tool-select', (ctx, p, g) => { for (const c of curves(ctx, g)) tool.selectLess(c.keys); }, pick);
  both('select_linked', 'Select Linked', '같은 커브 선택', 'tool-select', (ctx, p, g) => { for (const c of curves(ctx, g)) tool.selectLinked(c.keys); }, pick);
  both('select_leftright', 'Select Left/Right', '왼쪽/오른쪽 선택', 'tool-select', (ctx, p, g) => {
    const { frame } = ctx.doc;
    const mode = p.mode === 'CHECK' ? (p.frame == null ? null : p.frame < frame ? 'LEFT' : 'RIGHT') : p.mode;
    if (!mode) return 'CANCELLED';
    for (const c of curves(ctx, g)) for (const k of c.keys) { const f = toScene(c.target, k.f); if (mode === 'LEFT' ? f < frame + 0.1 : f > frame - 0.1) pickKey(k, !p.extend || !k.sel); else if (!p.extend) pickKey(k, false); }
    return undefined;
  }, { ...pick, props: [choice('mode', 'Mode', '방식', 'CHECK', ['CHECK', 'LEFT', 'RIGHT']), bool('extend', 'Extend Select', '더하기'), hidden('frame')] });
  both('select_column', 'Select Column', '같은 프레임 선택', 'tool-select', (ctx, p, g) => {
    const near = (list) => (f) => list.some((x) => Math.abs(x - f) < 0.5);
    let test;
    if (p.mode === 'KEYS') { const frames = selectedFrames(ctx.doc, g); test = (f) => frames.some((x) => Math.abs(x - f) < 0.01); } else if (p.mode === 'CFRA') test = near([ctx.doc.frame]); else {
      const marks = selectedMarkers(ctx.doc).map((m) => m.frame);
      if (!marks.length) return 'CANCELLED';
      const [a, b] = [Math.min(...marks), Math.max(...marks)];
      test = p.mode === 'MARKERS_COLUMN' ? near(marks) : (f) => f >= a - 0.5 && f <= b + 0.5;
    }
    for (const c of curves(ctx, g)) for (const k of c.keys) if (test(toScene(c.target, k.f))) pickKey(k);
    return undefined;
  }, { ...pick, props: [choice('mode', 'Mode', '방식', 'KEYS', ['KEYS', 'CFRA', 'MARKERS_COLUMN', 'MARKERS_BETWEEN'])] });

  // A click: the frame and the row (or the curve) it was on; `part` is KEY, LEFT or RIGHT.
  both('clickselect', 'Select Keyframe', '키프레임 선택', 'tool-select', (ctx, p, g) => {
    const { doc } = ctx;
    const rows = animRows(doc);
    const row = p.path ? curves(ctx, g).find((c) => c.path === p.path && (!p.ref || c.ref === p.ref)) : rows[p.row];
    const at = (c, k) => p.frame != null && Math.abs(toScene(c.target, k.f) - p.frame) < 0.5;
    const everyone = () => curves(ctx, g).flatMap((c) => c.keys.map((k) => [c, k]));
    const hit = row ? insideRow(row).flatMap((c) => c.keys.filter((k) => at(c, k)).map((k) => [c, k])) : [];
    if (!hit.length) { if (!p.deselect_all) return 'CANCELLED'; for (const [, k] of everyone()) pickKey(k, false); return undefined; }
    const side = g && { LEFT: 'L', RIGHT: 'R' }[p.part];
    const chosen = p.column ? everyone().filter(([c, k]) => at(c, k)) : p.channel || p.curves ? insideRow(row).flatMap((c) => c.keys.map((k) => [c, k])) : hit;
    const off = p.extend && hit.every(([, k]) => (side ? handleSelected(k, side) : k.sel));
    if (!p.extend) for (const [, k] of everyone()) pickKey(k, false);
    for (const [, k] of chosen) {
      if (side) setParts(k, { key: p.extend && k.sel, L: side === 'L' ? !off : p.extend && handleSelected(k, 'L'), R: side === 'R' ? !off : p.extend && handleSelected(k, 'R') }); else pickKey(k, !off);
    }
    if (row.type !== 'curve' || off) return undefined;
    // In the graph the curve clicked is the one worked on from now on.
    if (g && !p.extend) for (const c of curves(ctx, true)) selectCurve(c.target.anim, c.path, c.path === row.path && c.target === row.target); else if (g) selectCurve(row.target.anim, row.path, true);
    doc.animActive = { ref: row.ref, path: row.path };
    return undefined;
  }, { ...pick, props: (g) => [hidden('ref'), hidden('path'), hidden('row', -1), hidden('frame'), hidden('part', 'KEY'), bool('extend', 'Extend Select', '더하기'), bool('deselect_all', 'Deselect On Nothing', '빈 곳은 선택 해제'), bool('column', 'Column Select', '같은 프레임'), g ? bool('curves', 'Only Curves', '커브 전체') : bool('channel', 'Only Channel', '채널 전체')] });

  const HANDLES = [bool('include_handles', 'Include Handles', '핸들 포함', true), bool('use_curve_selection', 'Select Curves', '커브도 선택', true)];
  /** In the graph, an area without a key in it picks the curves that run through it, whole. `crosses` is asked with a way to read the curve. */
  const orCurves = (ctx, p, found, crosses) => {
    if (found || !p.use_curve_selection || p.axis_range) return;
    for (const c of curves(ctx, true)) if (crosses((f) => { const v = evalFCurve(c.target.anim, c.path, toAction(c.target, f)); return ctx.graphHeight?.(c)?.(v) ?? v; })) { selectCurve(c.target.anim, c.path, p.mode !== 'SUB'); for (const k of c.keys) pickKey(k, p.mode !== 'SUB'); }
  };
  const along = (a, b, steps, test) => { for (let i = 0; i <= steps; i++) if (test(a + ((b - a) * i) / steps)) return true; return false; };
  both('select_box', 'Box Select', '상자 선택', 'tool-box', (ctx, p, g) => {
    const [x0, x1, y0, y1] = [Math.min(p.xmin, p.xmax), Math.max(p.xmin, p.xmax), Math.min(p.ymin, p.ymax), Math.max(p.ymin, p.ymax)];
    const found = selectKeysIn(ctx.doc, { graph: g, shown: ctx.graphHeight, mode: p.mode, handles: p.include_handles, hit: (f, y) => f >= x0 && f <= x1 && (p.axis_range || (y >= y0 && y <= y1)) });
    if (g) orCurves(ctx, p, found, (read) => along(x0, x1, 48, (f) => { const v = read(f); return v >= y0 && v <= y1; }));
  }, { ...pick, props: (g) => [bool('axis_range', 'Axis Range', '프레임 범위만'), ...(g ? HANDLES : []), hidden('xmin', 0), hidden('xmax', 0), hidden('ymin', 0), hidden('ymax', 0), MODE, hidden('tweak'), hidden('wait_for_input', true)] });
  // The circle is round on the screen: `scale_x` and `scale_y` say how many frames and how much value (or how many rows) one step of the radius is.
  both('select_circle', 'Circle Select', '원 선택', 'tool-circle', (ctx, p, g) => {
    const inside = (f, y) => ((f - p.x) / p.scale_x) ** 2 + ((y - p.y) / p.scale_y) ** 2 <= p.radius ** 2;
    const found = selectKeysIn(ctx.doc, { graph: g, shown: ctx.graphHeight, mode: p.mode, handles: p.include_handles, hit: inside });
    const reach = p.radius * p.scale_x;
    if (g) orCurves(ctx, p, found, (read) => along(p.x - reach, p.x + reach, 24, (f) => inside(f, read(f))));
  }, { ...pick, props: (g) => [hidden('x', 0), hidden('y', 0), hidden('scale_x', 1), hidden('scale_y', 1), num('radius', 'Radius', '반지름', 25, 0.001, undefined, 1), MODE, ...(g ? HANDLES : []), hidden('wait_for_input', true)] });
  both('select_lasso', 'Lasso Select', '올가미 선택', 'tool-lasso', (ctx, p, g) => {
    const outline = (p.path ?? []).map((q) => (Array.isArray(q) ? q : q.loc ?? [q.x, q.y]));
    if (outline.length < 3) return 'CANCELLED';
    const found = selectKeysIn(ctx.doc, { graph: g, shown: ctx.graphHeight, mode: p.mode, handles: p.include_handles, hit: (f, y) => insideOutline(outline, f, y) });
    const xs = outline.map((q) => q[0]);
    if (g) orCurves(ctx, p, found, (read) => along(Math.min(...xs), Math.max(...xs), 64, (f) => insideOutline(outline, f, read(f))));
    return undefined;
  }, { ...pick, props: (g) => [hidden('path', []), bool('use_smooth_stroke', 'Stabilize Stroke', '선 안정화'), num('smooth_stroke_factor', 'Smooth Stroke Factor', '안정화 세기', 0.75, 0.5, 0.99, 0.01), int('smooth_stroke_radius', 'Smooth Stroke Radius', '안정화 반지름', 35, 10, 200), MODE, ...(g ? HANDLES : [])] });
  const PART = ['SELECT', 'DESELECT', 'KEEP'];
  graph('select_key_handles', 'Select Key / Handles', '키와 핸들 선택', 'tool-select', (ctx, p) => {
    const turn = (now, what) => (what === 'KEEP' ? now : what === 'SELECT');
    for (const c of curves(ctx, true)) for (const k of c.keys) if (anySelected(k)) setParts(k, { key: turn(Boolean(k.sel), p.key_action), L: turn(handleSelected(k, 'L'), p.left_handle_action), R: turn(handleSelected(k, 'R'), p.right_handle_action) });
  }, [choice('left_handle_action', 'Left Handle', '왼쪽 핸들', 'SELECT', PART), choice('right_handle_action', 'Right Handle', '오른쪽 핸들', 'SELECT', PART), choice('key_action', 'Key', '키', 'KEEP', PART)], hasKeys(true), quiet);

  // ─────────────── what keys and curves are
  both('handle_type', 'Set Handle Type', '핸들 종류', 'curve', (ctx, p, g) => edit(ctx, g, (keys) => tool.setHandles(keys, HANDLE_NAMES[p.type])), { props: [choice('type', 'Type', '종류', 'FREE', Object.keys(HANDLE_NAMES))] });
  both('interpolation_type', 'Set Interpolation', '보간 방식', 'curve', (ctx, p, g) => edit(ctx, g, (keys) => eachSelected(keys, (k) => { setInterp(k, p.type); })), { props: [choice('type', 'Type', '종류', 'CONSTANT', INTERPOLATIONS)] });
  both('easing_type', 'Set Easing Type', '가감속 방식', 'curve', (ctx, p, g) => edit(ctx, g, (keys) => eachSelected(keys, (k) => { k.easing = EASINGS[p.type]; })), { props: [choice('type', 'Type', '종류', 'AUTO', Object.keys(EASINGS))] });
  register({ id: 'action.keyframe_type', en: 'Set Keyframe Type', ko: '키프레임 종류', icon: 'keyframe', poll: hasKeys(false), props: [choice('type', 'Type', '종류', 'KEYFRAME', KEY_TYPES)], exec: (ctx, p) => edit(ctx, false, (keys) => eachSelected(keys, (k) => { if (p.type === 'KEYFRAME') delete k.type; else k.type = p.type; })) });
  both('extrapolation_type', 'Set Extrapolation', '외삽 방식', 'curve', (ctx, p, g) => {
    const list = curves(ctx, g).filter((c) => c.sel && !c.lock);
    for (const { target: { anim }, path } of list) {
      const mods = anim.modifiers?.[path] ?? [];
      if (p.type === 'MAKE_CYCLIC') { if (!mods.some((m) => m.type === 'CYCLES')) (anim.modifiers ??= {})[path] = [newFModifier('CYCLES'), ...mods]; } else if (p.type === 'CLEAR_CYCLIC') { const rest = mods.filter((m) => m.type !== 'CYCLES'); if (rest.length) anim.modifiers[path] = rest; else if (anim.modifiers) delete anim.modifiers[path]; } else if (p.type === 'LINEAR') (anim.extrapolation ??= {})[path] = 'LINEAR'; else if (anim.extrapolation) delete anim.extrapolation[path];
      autoHandles(anim.fcurves[path], curveEnds(anim, path));
    }
    if (list.length) refresh(ctx);
    return done(list.length);
  }, { poll: has, props: [choice('type', 'Type', '종류', 'CONSTANT', ['CONSTANT', 'LINEAR', 'MAKE_CYCLIC', 'CLEAR_CYCLIC'])] });

  // ─────────────── more and fewer keys
  both('clean', 'Clean Keyframes', '키프레임 정리', 'mod-decimate', (ctx, p, g) => edit(ctx, g, (keys, c) => {
    const kept = tool.cleanKeys(keys, p.threshold);
    const rest = p.channels && kept.length === 1 ? restValue(c.target, c.path) : null;
    // A curve that only says what the property is anyway goes too, when that is asked for.
    if (rest !== null && Math.abs(kept[0].v - rest) < 1e-4 && !c.target.anim.modifiers?.[c.path]?.length) { dropCurve(c.target.anim, c.path); return true; }
    return kept.length === keys.length ? false : kept;
  }), { poll: has, props: [num('threshold', 'Threshold', '한계값', 0.001, 0, undefined, 0.001), bool('channels', 'Channels', '빈 채널도 삭제')] });
  both('bake_keys', 'Bake Keyframes', '프레임마다 키 만들기', 'keyframe', (ctx, p, g) => edit(ctx, g, (keys) => { const was = clone(keys); return tool.bakeKeys(keys, (f) => evalCurve(was, f)) > 0; }));
  both('mirror', 'Mirror Keys', '키 뒤집기', 'mod-mirror', (ctx, p, g) => {
    const marker = selectedMarkers(ctx.doc)[0];
    if (p.type === 'MARKER' && !marker) return 'CANCELLED';
    return edit(ctx, g, (keys, c) => tool.mirrorKeys(keys, { type: p.type, value: p.type === 'VALUE' ? cursor(ctx) : 0, frame: p.type === 'CFRA' ? toAction(c.target, ctx.doc.frame) : p.type === 'MARKER' ? toAction(c.target, marker.frame) : 0 }));
  }, { props: (g) => [choice('type', 'Type', '종류', 'CFRA', g ? ['CFRA', 'VALUE', 'YAXIS', 'XAXIS', 'MARKER'] : ['CFRA', 'XAXIS', 'MARKER'])] });
  both('snap', 'Snap Keys', '키 맞추기', 'snap', (ctx, p, g) => edit(ctx, g, (keys, c) => tool.snapKeys(keys, { type: p.type, frame: toAction(c.target, ctx.doc.frame), value: cursor(ctx), fps: ctx.doc.fps || 24, markers: ctx.doc.markers.map((m) => toAction(c.target, m.frame)) })), { props: (g) => [choice('type', 'Type', '종류', 'CFRA', g ? ['CFRA', 'VALUE', 'NEAREST_FRAME', 'NEAREST_SECOND', 'NEAREST_MARKER', 'HORIZONTAL'] : ['CFRA', 'NEAREST_FRAME', 'NEAREST_SECOND', 'NEAREST_MARKER'])] });
  const propertyValue = (c) => { const v = getPath(c.target, c.path); return typeof v === 'boolean' ? Number(v) : typeof v === 'number' ? v : 0; };
  both('keyframe_insert', 'Insert Keyframes', '키프레임 삽입', 'keyframe', (ctx, p, g) => {
    const onCursor = p.type.startsWith('CURSOR');
    const active = p.type.endsWith('ACTIVE') ? activeCurve(ctx.doc) : null;
    const list = free(ctx, g).filter((c) => (p.type === 'ALL' ? true : p.type.endsWith('SEL') ? c.sel : p.type === 'GROUP' ? c.group !== null && c.target.anim.groups?.[c.group]?.sel : active?.path === c.path && active.target === c.target));
    if (!list.length && p.type !== 'GROUP') return 'CANCELLED';
    for (const c of curves(ctx, g)) for (const k of c.keys) pickKey(k, false);
    for (const c of list) { pickKey(putKey(c.target.anim, c.path, toAction(c.target, ctx.doc.frame), onCursor ? cursor(ctx) : propertyValue(c))); }
    refresh(ctx);
    return undefined;
  }, { poll: has, props: (g) => [choice('type', 'Type', '종류', 'ALL', g ? ['ALL', 'SEL', 'ACTIVE', 'CURSOR_ACTIVE', 'CURSOR_SEL'] : ['ALL', 'SEL', 'GROUP'])] });

  // ─────────────── frames
  const averageValue = (ctx) => { const v = curves(ctx, true).flatMap((c) => c.keys.filter((k) => k.sel).map((k) => k.v)); return v.reduce((s, x) => s + x, 0) / v.length; };
  both('frame_jump', 'Jump to Selected', '선택한 키로 이동', 'next', (ctx, p, g) => {
    const list = selectedFrames(ctx.doc, g);
    if (!list.length) return 'CANCELLED';
    if (g) ctx.doc.graphCursor = averageValue(ctx);
    setFrame(ctx.doc, Math.round(list.reduce((s, f) => s + f, 0) / list.length));
    return undefined;
  }, { more: quiet });
  both('previewrange_set', 'Set Preview Range to Selected', '선택한 키로 미리보기 범위', 'seq-range', (ctx, p, g) => { const list = selectedFrames(ctx.doc, g); if (!list.length) return 'CANCELLED'; ctx.doc.previewRange = [Math.round(Math.min(...list)), Math.round(Math.max(...list))]; return undefined; });
  graph('snap_cursor_value', 'Snap Cursor Value to Selected', '커서 값을 선택한 키로', 'snap', (ctx) => { const v = averageValue(ctx); if (Number.isNaN(v)) return 'CANCELLED'; ctx.doc.graphCursor = v; return undefined; }, [], hasKeys(true), quiet);
  graph('cursor_set', 'Set Cursor', '커서 지정', 'ed-timeline', (ctx, p) => { ctx.doc.graphCursor = p.value; setFrame(ctx.doc, Math.round(p.frame)); }, [num('frame', 'Frame', '프레임', 0, undefined, undefined, 1), value], () => true, quiet);
  graph('keyframe_jump', 'Jump to Keyframe', '이전/다음 키프레임으로', 'next', (ctx, p) => {
    const { frame } = ctx.doc;
    const list = curves(ctx, true).flatMap((c) => c.keys.map((k) => toScene(c.target, k.f))).filter((f) => (p.next ? f > frame + 1e-4 : f < frame - 1e-4));
    if (!list.length) return 'CANCELLED';
    setFrame(ctx.doc, Math.round(p.next ? Math.min(...list) : Math.max(...list)));
    return undefined;
  }, [bool('next', 'Next Keyframe', '다음 키프레임', true)], has(true), quiet);

  // ─────────────── shaping curves
  const factor = (def) => num('factor', 'Factor', '비율', def, undefined, undefined, 0.05);
  for (const [id, en, ko, def, ...extra] of [
    ['breakdown', 'Breakdown', '중간 포즈', 0], ['blend_to_neighbor', 'Blend to Neighbor', '이웃 값으로', 0], ['blend_to_default', 'Blend to Default Value', '기본값으로', 0], ['blend_to_ease', 'Blend to Ease', '완급 곡선으로', 0], ['blend_offset', 'Blend Offset', '이웃까지 통째로', 0], ['match_slope', 'Match Slope', '기울기 맞추기', 0],
    ['ease', 'Ease', '완급', 0, num('sharpness', 'Sharpness', '날카로움', 2, 0.001, undefined, 0.1)], ['push_pull', 'Push Pull', '밀고 당기기', 1], ['scale_average', 'Scale Average', '평균에서 크기', 1], ['scale_from_neighbor', 'Scale from Neighbor', '이웃에서 크기', 0, choice('anchor', 'Reference Key', '기준 키', 'LEFT', ['LEFT', 'RIGHT'])], ['shear', 'Shear Keyframes', '기울이기', 0, choice('direction', 'Direction', '방향', 'FROM_LEFT', ['FROM_LEFT', 'FROM_RIGHT'])],
  ]) graph(id, en, ko, 'curve', (ctx, p) => edit(ctx, true, (keys, c) => tool.slideKeys(keys, id, p.factor, { ...p, rest: id === 'blend_to_default' ? restValue(c.target, c.path) ?? 0 : 0 })), [factor(def), ...extra]);
  graph('time_offset', 'Time Offset', '시간 밀기', 'ed-timeline', (ctx, p) => edit(ctx, true, (keys) => tool.timeOffset(keys, p.frame_offset)), [num('frame_offset', 'Frame Offset', '프레임 오프셋', 0, undefined, undefined, 1)]);
  graph('smooth', 'Smooth (Legacy)', '부드럽게 (평균)', 'mod-smooth', (ctx) => edit(ctx, true, (keys) => tool.smoothKeys(keys)));
  graph('gaussian_smooth', 'Gaussian Smooth', '가우시안 스무딩', 'mod-smooth', (ctx, p) => edit(ctx, true, (keys) => tool.gaussianSmooth(keys, { factor: p.factor, sigma: p.sigma, width: p.filter_width })), [num('factor', 'Factor', '비율', 1, 0, undefined, 0.05), num('sigma', 'Sigma', '시그마', 0.33, 0.001, undefined, 0.01), int('filter_width', 'Filter Width', '필터 폭', 6, 1, 64)]);
  graph('butterworth_smooth', 'Butterworth Smooth', '버터워스 스무딩', 'mod-smooth', (ctx, p) => edit(ctx, true, (keys) => tool.butterworthSmooth(keys, { cutoff: p.cutoff_frequency, order: p.filter_order, rate: p.samples_per_frame, blend: p.blend, fade: p.blend_in_out, fps: ctx.doc.fps || 24 })), [num('cutoff_frequency', 'Frequency Cutoff (Hz)', '차단 주파수 (Hz)', 3, 0, undefined, 0.1), int('filter_order', 'Filter Order', '필터 차수', 4, 1, 32), int('samples_per_frame', 'Samples per Frame', '프레임당 샘플', 1, 1, 64), num('blend', 'Blend', '섞기', 1, 0, undefined, 0.05), int('blend_in_out', 'Blend In/Out', '끝 섞기', 1, 0)]);
  graph('decimate', 'Decimate Keyframes', '키프레임 줄이기', 'mod-decimate', (ctx, p) => edit(ctx, true, (keys) => { const out = tool.decimateKeys(keys, p.mode === 'RATIO' ? { ratio: p.factor } : { error: p.remove_error_margin }); return out.length === keys.length ? false : out; }), [choice('mode', 'Mode', '방식', 'RATIO', ['RATIO', 'ERROR']), { ...num('factor', 'Remove', '없앨 비율', 1 / 3, 0, 1, 0.05), when: (v) => v.mode === 'RATIO' }, { ...num('remove_error_margin', 'Max Error Margin', '최대 오차', 0, 0, undefined, 0.01), when: (v) => v.mode === 'ERROR' }]);
  graph('equalize_handles', 'Equalize Handles', '핸들 길이 맞추기', 'curve', (ctx, p) => edit(ctx, true, (keys) => tool.equalizeHandles(keys, { side: p.side, length: p.handle_length, flatten: p.flatten })), [choice('side', 'Side', '쪽', 'LEFT', ['LEFT', 'RIGHT', 'BOTH']), num('handle_length', 'Handle Length', '핸들 길이', 5, 0.1, undefined, 0.5), bool('flatten', 'Flatten', '수평으로')]);
  graph('euler_filter', 'Euler Discontinuity Filter', '오일러 각 튐 고치기', 'curve', (ctx) => {
    const sets = new Map();
    for (const c of free(ctx, true)) { const m = /^(.*rotation)\.([012])$/i.exec(c.path); if (!m || !c.sel) continue; const key = `${c.ref}|${m[1]}`; if (!sets.has(key)) sets.set(key, []); sets.get(key)[Number(m[2])] = c.keys; }
    let any = false;
    for (const s of sets.values()) any = tool.filterEuler([s[0], s[1], s[2]]) || any;
    if (any) refresh(ctx);
    return done(any);
  }, [], (ctx) => curves(ctx, true).some((c) => /rotation\.[012]$/i.test(c.path)));
  graph('click_insert', 'Insert Keyframe Here', '누른 곳에 키프레임 넣기', 'keyframe', (ctx, p) => {
    const c = activeCurve(ctx.doc);
    if (!c || c.lock || c.samples) return 'CANCELLED';
    if (!p.extend) for (const x of curves(ctx, true)) for (const k of x.keys) pickKey(k, false);
    pickKey(putKey(c.target.anim, c.path, toAction(c.target, p.frame), p.value));
    refresh(ctx);
    return undefined;
  }, [num('frame', 'Frame Number', '프레임', 1, undefined, undefined, 1), num('value', 'Value', '값', 1), bool('extend', 'Extend', '더하기')], has(true));

  graph('hide', 'Hide Curves', '커브 숨기기', 'eye-off', (ctx, p) => {
    const list = curves(ctx, true).filter((c) => (p.unselected ? !c.sel : c.sel));
    for (const c of list) Object.assign(curveMeta(c.target.anim, c.path), { hide: true, off: true });
    return done(list.length);
  }, [bool('unselected', 'Unselected', '선택하지 않은 것')], has(true));
  const hiddenOnes = (ctx) => shownTargets(ctx.doc).flatMap(({ target: { anim } }) => Object.entries(anim?.meta ?? {}).filter(([, m]) => m.hide).map(([path, m]) => ({ anim, path, m })));
  graph('reveal', 'Reveal Curves', '숨긴 커브 보이기', 'eye', (ctx, p) => {
    const list = hiddenOnes(ctx);
    for (const { anim, path, m } of list) { delete m.hide; if (p.select) delete m.off; tidyMeta(anim, path); }
    return done(list.length);
  }, [bool('select', 'Select', '선택', true)], (ctx) => hiddenOnes(ctx).length > 0);

  graph('keys_to_samples', 'Keys to Samples', '키를 샘플로', 'sound', (ctx) => {
    const list = free(ctx, true).filter((c) => c.sel && c.keys.length);
    for (const c of list) { const { anim } = c.target; (anim.samples ??= {})[c.path] = sampled(c, ctx.doc.frameStart, ctx.doc.frameEnd); anim.fcurves[c.path] = []; }
    if (list.length) refresh(ctx);
    return done(list.length);
  }, [], has(true));
  // The last sample only says where the curve ends; it gets no key.
  graph('samples_to_keys', 'Samples to Keys', '샘플을 키로', 'keyframe', (ctx) => {
    const list = curves(ctx, true).filter((c) => c.sel && !c.lock && c.samples);
    for (const c of list) { const { start, values } = c.samples; delete c.target.anim.samples[c.path]; c.target.anim.fcurves[c.path] = autoHandles((values.length > 1 ? values.slice(0, -1) : values).map((v, i) => ({ f: start + i, v, interp: 'LINEAR', sel: true }))); }
    if (list.length) refresh(ctx);
    return done(list.length);
  }, [], (ctx) => curves(ctx, true).some((c) => c.samples));
  // `amplitudes` is the loudness per frame, which whoever can read the sound works out (soundLoudness in soundcurve.js).
  graph('sound_to_samples', 'Sound to Samples', '소리를 샘플로', 'sound', (ctx, p) => {
    const list = curves(ctx, true).filter((c) => c.sel && !c.lock);
    if (!p.amplitudes?.length) { if (!list.length || !ctx.soundToSamples) return 'CANCELLED'; ctx.soundToSamples(p); return 'CANCELLED'; }
    for (const c of list) { const { anim } = c.target; (anim.samples ??= {})[c.path] = { start: Math.round(p.start ?? ctx.doc.frameStart), values: [...p.amplitudes] }; anim.fcurves[c.path] = []; }
    if (list.length) refresh(ctx);
    return done(list.length);
  }, [hidden('amplitudes'), hidden('start'), hidden('filepath', ''), num('low', 'Lowest Frequency', '가장 낮은 주파수', 0, 0, 100000, 10), num('high', 'Highest Frequency', '가장 높은 주파수', 100000, 0, 100000, 100), num('attack', 'Attack Time', '어택 시간', 0.005, 0, 2, 0.005), num('release', 'Release Time', '릴리스 시간', 0.2, 0, 5, 0.01), num('threshold', 'Threshold', '한계값', 0, 0, 1, 0.01), bool('use_accumulate', 'Accumulate', '누적'), bool('use_additive', 'Additive', '더하기'), bool('use_square', 'Square', '사각파'), num('sthreshold', 'Square Threshold', '사각파 한계값', 0.1, 0, 1, 0.01)], (ctx) => curves(ctx, true).some((c) => c.sel && !c.lock));

  graph('ghost_curves_create', 'Create Ghost Curves', '잔상 커브 만들기', 'curve', (ctx) => {
    const list = curves(ctx, true).filter((c) => c.sel);
    ctx.ghostCurves = list.map((c) => {
      const at = c.keys.map((k) => toScene(c.target, k.f));
      const [a, b] = [Math.min(ctx.doc.frameStart, ...at), Math.max(ctx.doc.frameEnd, ...at)];
      return { ref: c.ref, path: c.path, start: a, values: Array.from({ length: Math.floor(b - a) + 1 }, (_, i) => evalFCurve(c.target.anim, c.path, toAction(c.target, a + i))) };
    });
    return done(list.length);
  }, [], has(true), quiet);
  graph('ghost_curves_clear', 'Clear Ghost Curves', '잔상 커브 지우기', 'delete', (ctx) => { ctx.ghostCurves = []; }, [], (ctx) => ctx.ghostCurves?.length > 0, quiet);

  // ─────────────── F-modifiers and drivers
  const meant = (ctx, p) => (p.path ? curves(ctx, false).filter((c) => c.path === p.path && (!p.ref || c.ref === p.ref)) : p.only_active ? [activeCurve(ctx.doc)].filter(Boolean) : curves(ctx, true).filter((c) => c.sel)).filter((c) => !c.lock);
  const onlyActive = bool('only_active', 'Only Active', '활성 커브만');
  graph('fmodifier_add', 'Add F-Curve Modifier', 'F-커브 모디파이어 추가', 'modifier', (ctx, p) => {
    const list = meant(ctx, p);
    for (const c of list) ((c.target.anim.modifiers ??= {})[c.path] ??= []).push(newFModifier(p.type));
    if (list.length) refresh(ctx);
    return done(list.length);
  }, [choice('type', 'Type', '종류', 'CYCLES', Object.keys(FCURVE_MODIFIERS)), onlyActive, hidden('path'), hidden('ref')], has(true));
  const activeModifiers = (ctx) => { const c = activeCurve(ctx.doc); return c?.target.anim.modifiers?.[c.path] ?? []; };
  graph('fmodifier_copy', 'Copy F-Modifiers', 'F-모디파이어 복사', 'copy', (ctx) => { modifierClip.set(activeModifiers(ctx)); }, [], (ctx) => activeModifiers(ctx).length > 0, quiet);
  graph('fmodifier_paste', 'Paste F-Modifiers', 'F-모디파이어 붙여넣기', 'paste', (ctx, p) => {
    const list = meant(ctx, p);
    for (const c of list) { const mods = (c.target.anim.modifiers ??= {}); mods[c.path] = [...(p.replace ? [] : mods[c.path] ?? []), ...modifierClip.get()]; }
    if (list.length) refresh(ctx);
    return done(list.length);
  }, [onlyActive, bool('replace', 'Replace Existing', '있던 것 대신'), hidden('path'), hidden('ref')], (ctx) => Boolean(modifierList) && has(true)(ctx));

  const drivers = (ctx) => driverRows(ctx.doc).filter((r) => r.driver);
  const activeDriver = (ctx) => { const a = ctx.doc.animActive; const list = drivers(ctx); return ((a?.driver != null && list.find((r) => r.ref === a.ref && r.index === a.driver)) || list[0])?.driver ?? null; };
  graph('driver_delete_invalid', 'Delete Invalid Drivers', '잘못된 드라이버 삭제', 'delete', (ctx) => {
    let n = 0;
    refresh(ctx);
    for (const target of new Set(drivers(ctx).map((r) => r.target))) { const kept = target.drivers.filter((d) => !d._error && !curveBroken(target, d.path)); n += target.drivers.length - kept.length; target.drivers = kept; }
    return done(n);
  }, [], (ctx) => drivers(ctx).length > 0);
  graph('driver_variables_copy', 'Copy Driver Variables', '드라이버 변수 복사', 'copy', (ctx) => { variableList = clone(activeDriver(ctx).variables); }, [], (ctx) => activeDriver(ctx)?.variables?.length > 0, quiet);
  graph('driver_variables_paste', 'Paste Driver Variables', '드라이버 변수 붙여넣기', 'paste', (ctx, p) => {
    const d = activeDriver(ctx);
    d.variables = p.replace ? [] : d.variables ?? [];
    for (const v of clone(variableList)) { v.name = uniqueName(d.variables.map((x) => x.name), v.name); d.variables.push(v); }
    refresh(ctx);
  }, [bool('replace', 'Replace Existing', '있던 것 대신')], (ctx) => Boolean(variableList && activeDriver(ctx)));
}
