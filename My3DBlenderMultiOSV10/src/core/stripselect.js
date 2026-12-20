// Which strips and handles get picked: by a point on the timeline, by a box, by what touches, by a side, and by what strips have in common.
import { inputsOf, isEffect, stripEnd } from './sequencer.js';
import { activeStrip, selectedStrips } from './stripedit.js';

/** How near to its end (in frames) counts as a strip's handle when nothing else is said. */
export const HANDLE_FRAMES = 8;
const FACING = { L: 'R', R: 'L' };
const row = (seq, s) => seq.strips.filter((o) => o !== s && o.channel === s.channel);
/** The strip that ends (L) or begins (R) where one does, on its channel. */
export const touching = (seq, s, side) => row(seq, s).find((o) => (side === 'L' ? stripEnd(o) === s.start : o.start === stripEnd(s))) ?? null;
const mates = (seq, s) => ['L', 'R'].map((side) => touching(seq, s, side)).filter(Boolean);
export const dropHandles = (s) => { delete s.selL; delete s.selR; };
export const clearSelection = (seq) => { for (const s of seq.strips) { s.sel = false; dropHandles(s); } };
/** Everything joined to `s` by a connection, itself first. */
const joined = (seq, s, alone) => [s, ...(alone || !s.link ? [] : seq.strips.filter((o) => o !== s && o.link === s.link))];
/** Picks a strip, whole or by some of its handles. */
const pick = (s, handles = '') => { s.sel = true; if (!handles) dropHandles(s); for (const side of handles) s[`sel${side}`] = true; };
const drop = (s) => { s.sel = false; dropHandles(s); };
const ensureActive = (seq) => { if (!activeStrip(seq)) seq.active = seq.strips.find((s) => s.sel)?.id ?? seq.active ?? null; };

/** What lies at a frame and channel: { strip, side } – side when a handle (no wider than a third of the strip) is meant. `reach` is in frames. */
export function stripAtPoint(seq, { frame, channel, reach = HANDLE_FRAMES }) {
  const list = seq.strips.filter((s) => s.channel === Math.floor(channel) && frame >= s.start && frame <= stripEnd(s));
  const strip = list.find((s) => frame < stripEnd(s)) ?? list[0] ?? null;
  if (!strip) return { strip: null, side: null };
  const near = Math.min(reach, strip.length / 3);
  return { strip, side: frame - strip.start <= near ? 'L' : stripEnd(strip) - frame <= near ? 'R' : null };
}

/**
 * Picks what is at a point. `at`: { strip, side } or { frame, channel, reach }; `o`: extend, deselect, toggle, deselect_all, linked_handle, linked_time,
 * side_of_frame, ignore_connections. `now` is the playhead. False when nothing is there to pick.
 */
export function selectAt(seq, at, o = {}, now = 1) {
  if (o.side_of_frame) { const right = at.frame > now; if (!o.extend) clearSelection(seq); for (const s of seq.strips) if (right ? s.start >= now : stripEnd(s) <= now) pick(s); return true; }
  const { strip, side } = at.strip !== undefined ? { side: null, ...at } : stripAtPoint(seq, at);
  if (!strip) { if (!o.deselect_all) return false; clearSelection(seq); return true; }
  const alone = Boolean(o.ignore_connections);
  const mate = side && touching(seq, strip, side);
  const chosen = new Map(); // strip → its handles, '' for all of it
  const want = (s, handles) => { for (const x of joined(seq, s, alone)) chosen.set(x, `${chosen.get(x) ?? ''}${handles}`); };
  if (o.linked_handle && !mate) {
    want(strip, '');
    if (side) for (const s of row(seq, strip)) { if (side === 'L' ? stripEnd(s) <= strip.start : s.start >= stripEnd(strip)) want(s, ''); } else for (const d of ['L', 'R']) { const m = touching(seq, strip, d); if (m) want(m, FACING[d]); }
  } else if (side && !isEffect(strip)) {
    want(strip, side);
    if (mate && !isEffect(mate)) want(mate, FACING[side]);
    if (o.linked_time) for (const s of seq.strips) if (s.channel !== strip.channel && (side === 'L' ? s.start === strip.start : stripEnd(s) === stripEnd(strip))) want(s, side);
  } else want(strip, '');
  const whole = (s) => s.sel && !s.selL && !s.selR;
  const same = (s, handles) => (handles ? s.sel && [...handles].every((d) => s[`sel${d}`]) : whole(s) || s.sel);
  if (o.deselect || (o.toggle && [...chosen].every(([s, handles]) => same(s, handles)))) for (const s of joined(seq, strip, alone)) drop(s);
  else {
    if (!o.extend && !o.toggle) clearSelection(seq);
    for (const [s, handles] of chosen) { if (handles) dropHandles(s); pick(s, handles); }
  }
  seq.active = strip.id;
  return true;
}

/** Picks what a box { x0, x1 (frames), y0, y1 (channels) } touches. `mode`: SET, ADD, SUB. With `handles` only the handles in it. False when nothing changes. */
export function selectInBox(seq, box, { mode = 'SET', handles = false, alone = false, reach = HANDLE_FRAMES } = {}) {
  const [x0, x1] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)];
  const [y0, y1] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)];
  const hit = seq.strips.filter((s) => s.start < x1 && stripEnd(s) > x0 && s.channel < y1 && s.channel + 1 > y0);
  if (mode === 'SET') clearSelection(seq); else if (!hit.length) return false;
  for (const s of hit) {
    if (handles && !isEffect(s)) {
      const near = Math.min(reach, s.length / 3 > 1 ? reach : s.length);
      const sides = `${x0 < s.start + near ? 'L' : ''}${x1 > stripEnd(s) - near ? 'R' : ''}`;
      for (const x of joined(seq, s, alone)) if (mode === 'SUB') for (const d of sides) delete x[`sel${d}`]; else if (sides) pick(x, sides);
    } else for (const x of joined(seq, s, alone)) if (mode === 'SUB') drop(x); else pick(x);
  }
  ensureActive(seq);
  return true;
}

/** Strips and their handles beside the picked ones. `side`: LEFT, RIGHT, BOTH set those handles, …_NEIGHBOR(S) the facing handles of what touches there. */
export function selectHandles(seq, side) {
  const picked = selectedStrips(seq);
  const beside = side.includes('NEIGHBOR');
  for (const s of picked) dropHandles(s);
  for (const s of picked) for (const d of side.startsWith('BOTH') ? ['L', 'R'] : [side[0]]) {
    if (!beside) { if (!isEffect(s)) s[`sel${d}`] = true; continue; }
    const m = touching(seq, s, d);
    if (m && !picked.includes(m)) pick(m, FACING[d]);
  }
  return picked.length > 0;
}

const CHAIN = (seq, from) => { const all = new Set(from); for (const s of all) for (const o of mates(seq, s)) all.add(o); return all; };
/** Adds what touches the picked ones; false when there is nothing more. */
export function selectMore(seq) {
  const more = new Set(selectedStrips(seq).flatMap((s) => mates(seq, s)).filter((s) => !s.sel));
  for (const s of more) pick(s);
  return more.size > 0;
}
/** Lets go of the picked ones beside something that is not picked; false when there is none. */
export function selectLess(seq) {
  const rim = selectedStrips(seq).filter((s) => mates(seq, s).some((o) => !o.sel));
  for (const s of rim) drop(s);
  return rim.length > 0;
}
export function selectChain(seq, from, extend = true) {
  const chain = CHAIN(seq, from);
  if (!extend) clearSelection(seq);
  for (const s of chain) pick(s);
  return chain.size > 0;
}

/** Adds everything to one side of the picked ones, channel by channel. `at`: the frame MOUSE stands for. */
export function selectSide(seq, side, at = null) {
  const picked = selectedStrips(seq);
  if (!picked.length || side === 'NO_CHANGE') return false;
  for (const channel of new Set(picked.map((s) => s.channel))) {
    const own = picked.filter((s) => s.channel === channel);
    const [first, last] = [Math.min(...own.map((s) => s.start)), Math.max(...own.map(stripEnd))];
    const way = side !== 'MOUSE' ? side : at !== null && at < (first + last) / 2 ? 'LEFT' : 'RIGHT';
    for (const s of seq.strips) if (s.channel === channel && ((way !== 'RIGHT' && stripEnd(s) <= last) || (way !== 'LEFT' && s.start >= first))) pick(s);
  }
  return true;
}
/** Everything before (LEFT), after (RIGHT) or under (CURRENT) a frame. */
export function selectSideOfFrame(seq, side, frame, extend = false) {
  if (!extend) clearSelection(seq);
  for (const s of seq.strips) if (side === 'LEFT' ? stripEnd(s) <= frame : side === 'RIGHT' ? s.start >= frame : s.start <= frame && frame < stripEnd(s)) pick(s);
  ensureActive(seq);
}

const EFFECTS = new Set(['ADJUSTMENT', 'MULTICAM', 'COLOR', 'TEXT']);
const isMade = (s) => isEffect(s) || EFFECTS.has(s.type);
const sourceOf = (s) => s.image ?? s.clip ?? s.scene ?? s.mask ?? null;
const overlaps = (a, b) => a.start < stripEnd(b) && b.start < stripEnd(a);
/** The strips that have something in common with the active one. CHANNEL is this program's own. */
export function groupedStrips(seq, act, type, { extend = false, sameChannel = false } = {}) {
  const inChannel = (s) => !sameChannel || s.channel === act.channel;
  switch (type) {
    case 'TYPE': return seq.strips.filter((s) => s.type === act.type && inChannel(s));
    case 'TYPE_BASIC': return seq.strips.filter((s) => (s.type === 'SOUND') === (act.type === 'SOUND') && inChannel(s));
    case 'TYPE_EFFECT': return seq.strips.filter((s) => isMade(s) === isMade(act) && inChannel(s));
    case 'DATA': return sourceOf(act) === null ? [] : seq.strips.filter((s) => sourceOf(s) === sourceOf(act) && inChannel(s));
    case 'EFFECT': {
      // What the effects on the active strip, and all others of their kinds, work on.
      const kinds = new Set(seq.strips.filter((s) => inputsOf(s).includes(act.id)).map((s) => s.type));
      const ids = new Set(seq.strips.filter((s) => kinds.has(s.type) && inChannel(s)).flatMap(inputsOf));
      return seq.strips.filter((s) => ids.has(s.id) && inChannel(s));
    }
    case 'EFFECT_LINK': {
      const from = extend ? selectedStrips(seq) : [act];
      const all = new Set([act, ...from]);
      for (const s of seq.strips) if (from.some((o) => s.channel < o.channel && overlaps(s, o))) all.add(s);
      for (const s of all) for (const o of seq.strips) if (inputsOf(s).includes(o.id) || inputsOf(o).includes(s.id)) all.add(o);
      return [...all];
    }
    case 'OVERLAP': return seq.strips.filter((s) => overlaps(s, act));
    case 'CHANNEL': return seq.strips.filter((s) => s.channel === act.channel);
    default: return [];
  }
}
/** False when an extended selection finds nothing. */
export function selectGrouped(seq, act, type, { extend = false, sameChannel = false } = {}) {
  const found = groupedStrips(seq, act, type, { extend, sameChannel });
  if (!extend) clearSelection(seq);
  for (const s of found) pick(s);
  return !extend || found.length > (type === 'EFFECT_LINK' ? 1 : 0);
}
export function selectAllStrips(seq, action = 'TOGGLE') {
  const on = action === 'SELECT' || (action === 'TOGGLE' && !seq.strips.some((s) => s.sel));
  for (const s of seq.strips) if (action === 'INVERT' ? !s.sel : on) pick(s); else drop(s);
  ensureActive(seq);
}

// ─────────────── retiming keys
export const pickedKeys = (seq) => seq.strips.flatMap((s) => (s.retime ?? []).map((k, i) => ({ strip: s, key: k, index: i }))).filter((x) => x.key.sel);
export const clearKeys = (seq) => { for (const s of seq.strips) for (const k of s.retime ?? []) delete k.sel; };
