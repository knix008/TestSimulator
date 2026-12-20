// Editing strips on the timeline: selecting, trimming, splitting, moving with the ways of settling overlaps, gaps, copying, snapping and fading.
// Everything works on one sequence (or the meta strip that is open) and on lists of its strips.
import { newId } from './doc.js';
import { insertKey } from './anim.js';
import { MAX_CHANNEL, addStrip, cutStrip, isEffect, inputsOf, stripEnd } from './sequencer.js';
import { contentTime, shiftRetime } from './striptime.js';

export const OVERLAP_MODES = ['SHUFFLE', 'OVERWRITE', 'EXPAND'];
export const STRIP_TAGS = ['NONE', 'COLOR_01', 'COLOR_02', 'COLOR_03', 'COLOR_04', 'COLOR_05', 'COLOR_06', 'COLOR_07', 'COLOR_08', 'COLOR_09'];

/** Whether a strip may be moved: neither it nor its channel is locked. */
export const isLocked = (seq, s) => Boolean(s.lock || seq.lanes?.[s.channel]?.lock);
export const selectedStrips = (seq) => seq.strips.filter((s) => s.sel);
export const activeStrip = (seq) => seq.strips.find((s) => s.id === seq.active && s.sel) ?? null;

/** Selects strips: { extend } adds, { toggle } turns round what is picked already. Those joined to them come along unless `alone`. */
export function selectStrips(seq, list, { extend = false, toggle = false, alone = false } = {}) {
  const links = new Set(alone ? [] : list.map((s) => s.link).filter(Boolean));
  const all = new Set([...list, ...seq.strips.filter((s) => links.has(s.link))]);
  const off = toggle && list.length && list.every((s) => s.sel);
  for (const s of seq.strips) {
    if (all.has(s)) s.sel = !off;
    else if (!extend && !toggle) s.sel = false;
    if (!s.sel || !all.has(s)) { delete s.selL; delete s.selR; }
  }
  seq.active = off ? seq.strips.find((s) => s.sel)?.id ?? null : list.at(-1)?.id ?? (extend ? seq.active ?? null : null);
}

// ─────────────── Effects follow what they work on

/** Puts every effect where its inputs are: as long as one, or over what two share (the gap between them when they share nothing). */
export function followInputs(seq) {
  for (let n = 0; n < 8; n++) {
    let moved = false;
    for (const s of seq.strips) {
      if (s.v !== 2) continue;
      const inputs = inputsOf(s).map((id) => seq.strips.find((x) => x.id === id));
      if (!inputs.length || inputs.some((x) => !x)) continue;
      let start = Math.max(...inputs.map((x) => x.start));
      let end = Math.min(...inputs.map(stripEnd));
      if (end < start) [start, end] = [end, start];
      end = Math.max(start + 1, end);
      if (s.start !== start || s.length !== end - start) { s.start = start; s.length = end - start; moved = true; }
    }
    if (!moved) return;
  }
}

// ─────────────── Handles, slipping and splitting

/** The left end to a frame: what is under it stays where it is. */
export function setStart(s, frame) {
  const to = Math.min(stripEnd(s) - 1, Math.round(frame));
  const by = to - s.start;
  if (!by) return;
  s.offset = (s.offset ?? 0) + by * (s.speed ?? 1);
  s.start = to;
  s.length -= by;
  shiftRetime(s, by);
  if (s.anim || s.animOffset) s.animOffset = (s.animOffset ?? 0) + by;
}
/** The right end to a frame (the first one it no longer covers). */
export const setEnd = (s, frame) => { s.length = Math.max(1, Math.round(frame) - s.start); };

/** Moves the content under a strip that stays where it is. `keys`: its animation goes along. */
export function slipStrip(s, by, { keys = false } = {}) {
  if (isEffect(s) || !by) return false;
  if (s.retime) shiftRetime(s, -by);
  else s.offset = (s.offset ?? 0) - by * (s.speed ?? 1);
  if (keys && s.anim) s.animOffset = (s.animOffset ?? 0) - by;
  return true;
}
/** The content from the strip's two ends on again. */
export function clearOffsets(s) {
  if (!s.total) return false;
  if (s.retime) { const [a, b] = [s.retime[0].f, s.retime.at(-1).f]; s.start += Math.round(a); shiftRetime(s, a); s.length = Math.round(b - a) + 1; return true; }
  const speed = s.speed || 1;
  s.start -= Math.round((s.offset ?? 0) / speed);
  s.offset = 0;
  s.length = Math.max(1, Math.round(s.total / speed));
  return true;
}

/**
 * Splits strips at a frame, effects on them along. HARD leaves out what each side no longer shows, so its handles cannot bring it back.
 * `side` says what stays selected: LEFT, RIGHT, BOTH; `keep` leaves both halves as they were. Connected strips are split along unless `alone`. Returns the right halves.
 */
export function splitStrips(seq, list, frame, { type = 'SOFT', side = 'RIGHT', alone = false, keep = false } = {}) {
  const links0 = new Set(alone ? [] : list.map((s) => s.link).filter(Boolean));
  const chosen = new Set([...list, ...seq.strips.filter((s) => links0.has(s.link))].filter((s) => !isLocked(seq, s)));
  for (let n = -1; n !== chosen.size;) {
    n = chosen.size;
    const ids = new Set([...chosen].map((s) => s.id));
    for (const s of seq.strips) if (inputsOf(s).some((id) => ids.has(id)) || (chosen.has(s) && isEffect(s))) { chosen.add(s); for (const id of inputsOf(s)) { const x = seq.strips.find((q) => q.id === id); if (x) chosen.add(x); } }
  }
  const rights = new Map();
  const none = !list.some((s) => s.sel);
  const links = new Map();
  for (const s of chosen) {
    const right = cutStrip(seq, s, frame);
    if (!right) continue;
    rights.set(s.id, right);
    if (s.link) { if (!links.has(s.link)) links.set(s.link, newId('lk')); if (alone) delete right.link; else right.link = links.get(s.link); }
    if (type === 'HARD' && !isEffect(s) && s.total && !s.retime && (s.speed ?? 1) === 1 && !s.reverse) {
      const at = Math.max(0, Math.min(s.total, Math.round(right.offset ?? 0)));
      right.skip = (s.skip ?? 0) + at; right.total = s.total - at; right.offset = 0;
      const first = Math.max(0, Math.round(s.offset ?? 0));
      s.skip = (s.skip ?? 0) + first; s.total = Math.max(1, at - first); s.offset = 0;
    }
    for (const x of [s, right]) { delete x.selL; delete x.selR; }
    if (!keep && (s.sel || (none && list.includes(s)))) { s.sel = side === 'LEFT' || side === 'BOTH'; right.sel = side !== 'LEFT'; }
  }
  for (const right of rights.values()) for (const k of ['a', 'b']) if (right[k] && rights.has(right[k])) right[k] = rights.get(right[k]).id;
  if (rights.size) { const first = rights.get(seq.active) ?? [...rights.values()][0]; seq.active = side === 'LEFT' ? [...rights.keys()][0] : first.id; }
  return [...rights.values()];
}

// ─────────────── Moving

const clash = (a, b) => a !== b && a.channel === b.channel && a.start < stripEnd(b) && b.start < stripEnd(a);
/** The nearest shift in time at which none of `list` lies on another strip; `way`: only later (1) or earlier (-1). */
function freeShift(seq, list, way = 0) {
  const moved = new Set(list);
  const others = seq.strips.filter((s) => !moved.has(s));
  const walk = (dir) => {
    let by = 0;
    for (let n = 0; n < 10000; n++) {
      let more = 0;
      for (const s of list) for (const o of others) {
        if (o.channel !== s.channel || s.start + by >= stripEnd(o) || o.start >= stripEnd(s) + by) continue;
        more = dir > 0 ? Math.max(more, stripEnd(o) - s.start - by) : Math.min(more, o.start - stripEnd(s) - by);
      }
      if (!more) return by;
      by += more;
    }
    return null;
  };
  if (way) return walk(way) ?? 0;
  const [left, right] = [walk(-1), walk(1)];
  return left !== null && (right === null || -left < right) ? left : right ?? 0;
}

/**
 * After strips were moved or added: no two may lie on each other. SHUFFLE moves them to the nearest free time, OVERWRITE trims or splits what they
 * lie on, EXPAND moves them behind what reaches in and moves what begins later out of the way, PUSH only ever later.
 */
export function settleOverlap(seq, list, mode = 'SHUFFLE') {
  const moved = list.filter((s) => seq.strips.includes(s) && !(s.v === 2 && isEffect(s)));
  const own = new Set(list);
  if (mode === 'OVERWRITE') {
    for (const s of moved) for (const o of [...seq.strips]) {
      if (own.has(o) || !clash(s, o) || isLocked(seq, o)) continue;
      if (s.start <= o.start && stripEnd(s) >= stripEnd(o)) { removeStrips(seq, [o]); continue; }
      if (s.start > o.start && stripEnd(s) < stripEnd(o)) { const right = cutStrip(seq, o, s.start); setStart(right, stripEnd(s)); } else if (s.start > o.start) setEnd(o, s.start); else setStart(o, stripEnd(s));
    }
  } else if (mode === 'EXPAND' || mode === 'PUSH') {
    // What begins later gives way; from what begins before and reaches in, the moved strips go to the nearest free time themselves.
    const from = Math.min(...moved.map((s) => s.start));
    const later = new Set(seq.strips.filter((o) => !own.has(o) && o.start >= from && !(o.v === 2 && isEffect(o))));
    const early = { strips: seq.strips.filter((o) => !later.has(o)) };
    const by = freeShift(early, moved);
    for (const s of moved) s.start += by;
    const push = freeShift({ strips: seq.strips.filter((o) => !isEffect(o) || own.has(o)) }, [...later], mode === 'PUSH' ? 1 : 0);
    for (const o of later) o.start += push;
  } else if (moved.some((s) => seq.strips.some((o) => !own.has(o) && clash(s, o)))) {
    const by = freeShift(seq, moved);
    for (const s of moved) s.start += by;
  }
  followInputs(seq);
  // Effects have no time of their own to give way in: they go up.
  for (const s of seq.strips) if (isEffect(s)) liftClear(seq, s);
  seq.channels = Math.max(seq.channels ?? 8, ...seq.strips.map((s) => s.channel));
}
const liftClear = (seq, s) => { while (s.channel < MAX_CHANNEL && seq.strips.some((o) => clash(s, o))) s.channel++; };

/** Strips that lie on others go up to the next channel with room, one after the other; locked and muted channels are passed over with `skip`. */
export function liftStrips(seq, list, { skip = false } = {}) {
  const barred = (c) => skip && (seq.lanes?.[c]?.lock || seq.lanes?.[c]?.mute);
  for (const s of list) while (s.channel < MAX_CHANNEL && (barred(s.channel) || seq.strips.some((o) => clash(s, o)))) s.channel++;
  followInputs(seq);
  for (const s of seq.strips) if (isEffect(s) && !list.includes(s)) liftClear(seq, s);
  seq.channels = Math.max(seq.channels ?? 8, ...seq.strips.map((s) => s.channel));
}

/** Whether a text stands anywhere in a piece of the document. */
const mentions = (value, id) => (typeof value === 'string' ? value === id : value && typeof value === 'object' && !ArrayBuffer.isView(value) ? Object.values(value).some((v) => mentions(v, id)) : false);
/** Takes the pictures, movies and sounds of removed strips out of the document, where nothing else uses them. */
export function deleteSources(doc, strips) {
  let n = 0;
  const walk = (list) => { for (const s of list) { for (const [key, box] of [['image', 'images'], ['clip', 'clips']]) {
    const id = s[key];
    if (!id || !doc[box]?.some((x) => x.id === id) || Object.entries(doc).some(([k, v]) => k !== box && mentions(v, id)) || doc[box].some((x) => x.id !== id && mentions(x, id))) continue;
    doc[box] = doc[box].filter((x) => x.id !== id);
    n++;
  } if (s.strips) walk(s.strips); } };
  walk(strips);
  return n;
}

/** Everything that goes along when `list` is moved in time: inputs of effects. */
export function movedAlong(seq, list) {
  const out = new Set(list);
  for (let n = -1; n !== out.size;) { n = out.size; for (const s of [...out]) for (const id of inputsOf(s)) { const x = seq.strips.find((o) => o.id === id); if (x) out.add(x); } }
  return [...out].filter((s) => !isLocked(seq, s));
}

export function removeStrips(seq, list) {
  const gone = new Set(list.map((s) => s.id));
  // An effect cannot do without what it works on.
  for (let n = -1; n !== gone.size;) { n = gone.size; for (const s of seq.strips) if (inputsOf(s).some((id) => gone.has(id))) gone.add(s.id); }
  seq.strips = seq.strips.filter((s) => !gone.has(s.id));
  for (const s of seq.strips) for (const m of s.modifiers ?? []) if (gone.has(m.maskStrip)) m.maskStrip = null;
  if (gone.has(seq.active)) seq.active = null;
  return gone.size;
}

/** Takes strips out and closes the time they leave on their channels. */
export function rippleDelete(seq, list) {
  const spans = new Map();
  for (const s of list) if (!isEffect(s)) { if (!spans.has(s.channel)) spans.set(s.channel, []); spans.get(s.channel).push([s.start, stripEnd(s)]); }
  const n = removeStrips(seq, list);
  for (const [channel, holes] of spans) {
    for (const [from, to] of holes.sort((a, b) => b[0] - a[0])) for (const s of seq.strips) if (s.channel === channel && s.start >= to && !isLocked(seq, s) && !isEffect(s)) s.start -= to - from;
  }
  followInputs(seq);
  return n;
}

// ─────────────── Gaps

/** The stretches where nothing is, from `from` on, as [start, end]. */
export function gapsAfter(seq, from = 1) {
  const spans = seq.strips.map((s) => [s.start, stripEnd(s)]).sort((a, b) => a[0] - b[0]);
  const out = [];
  let at = from;
  for (const [a, b] of spans) { if (a > at) out.push([at, a]); at = Math.max(at, b); }
  return out;
}
/** Closes the gap at or after a frame, or `all` from there on. Returns how many frames went. */
export function removeGaps(seq, frame, all = false, first = 1) {
  const inside = gapsAfter(seq, first).filter(([, b]) => b > frame);
  const gaps = all ? inside : inside.slice(0, 1);
  let sum = 0;
  for (const [a, b] of gaps.reverse()) { for (const s of seq.strips) if (s.start >= b) s.start -= b - a; sum += b - a; }
  return sum;
}
/** Makes room at a frame: what starts there or later moves on. */
export function insertGap(seq, frame, length) {
  let n = 0;
  for (const s of seq.strips) if (s.start >= frame) { s.start += length; n++; }
  followInputs(seq);
  return n;
}

/** Changes places with the next strip on a side of the same channel, keeping the gap between them. */
export function swapWith(seq, s, side) {
  const row = seq.strips.filter((o) => o !== s && o.channel === s.channel && !isEffect(o));
  const other = side === 'LEFT' ? row.filter((o) => stripEnd(o) <= s.start).sort((a, b) => b.start - a.start)[0] : row.filter((o) => o.start >= stripEnd(s)).sort((a, b) => a.start - b.start)[0];
  if (!other || isLocked(seq, s)) return false;
  const [a, b] = other.start < s.start ? [other, s] : [s, other];
  const gap = b.start - stripEnd(a);
  b.start = a.start;
  a.start = stripEnd(b) + gap;
  followInputs(seq);
  return true;
}

// ─────────────── Copies

/** Copies as plain data, with what their effects need: 'missing' says that something an effect works on was left out. */
export function copyStrips(seq, list) {
  const ids = new Set(list.map((s) => s.id));
  const kept = list.filter((s) => inputsOf(s).every((id) => ids.has(id)));
  return structuredClone(kept);
}
/** Puts copies in, the first at `frame` (or where they were when null). Returns them. */
export function pasteStrips(seq, copies, frame = null, { mode = null } = {}) {
  const fresh = structuredClone(copies);
  if (!fresh.length) return [];
  const ids = new Map();
  const links = new Map();
  const renew = (list) => { for (const s of list) { const id = newId('st'); ids.set(s.id, id); s.id = id; if (s.strips) renew(s.strips); } };
  renew(fresh);
  const relink = (list) => { for (const s of list) { for (const k of ['a', 'b']) if (ids.has(s[k])) s[k] = ids.get(s[k]); for (const m of s.modifiers ?? []) if (ids.has(m.maskStrip)) m.maskStrip = ids.get(m.maskStrip); if (s.link) { if (!links.has(s.link)) links.set(s.link, newId('lk')); s.link = links.get(s.link); } if (s.strips) relink(s.strips); } };
  relink(fresh);
  const by = frame === null ? 0 : frame - Math.min(...fresh.map((s) => s.start));
  for (const s of seq.strips) { s.sel = false; delete s.selL; delete s.selR; }
  for (const s of fresh.sort((a, b) => a.channel - b.channel)) { s.start += by; s.sel = true; if (mode) seq.strips.push(s); else addStrip(seq, s); }
  if (mode) settleOverlap(seq, fresh, mode);
  seq.active = fresh[0].id;
  return fresh;
}

// ─────────────── Snapping

/** The frames things may stick to. `what`: { strips, frame, markers, range, hold, retime, ignoreMuted, ignoreSound }, `skip` the strips being moved. */
export function snapFrames(seq, what, { frame = null, markers = [], range = null, skip = [] } = {}) {
  const out = [];
  const own = new Set(skip);
  for (const s of seq.strips) {
    if (own.has(s) || (what.ignoreMuted && (s.mute || seq.lanes?.[s.channel]?.mute)) || (what.ignoreSound && s.type === 'SOUND')) continue;
    if (what.strips !== false) out.push(s.start, stripEnd(s));
    if (what.hold && s.total && !s.retime) { const first = s.start - Math.round((s.offset ?? 0) / (s.speed || 1)); const last = first + Math.round(s.total / (s.speed || 1)); if (first > s.start) out.push(first); if (last < stripEnd(s)) out.push(last); }
    if (what.retime) for (const k of s.retime ?? []) out.push(s.start + Math.round(k.f));
  }
  if (what.frame && frame !== null) out.push(frame);
  if (what.markers) for (const m of markers) out.push(m.frame);
  if (what.range && range) out.push(range[0], range[1] + 1);
  return out;
}
/** How far to move so that one of `points` lands on one of `frames` within `reach`: { by, frame } or null. */
export function snapBy(points, frames, reach) {
  let best = null;
  for (const p of points) for (const f of frames) { const d = f - p; if (Math.abs(d) <= reach && (!best || Math.abs(d) < Math.abs(best.by))) best = { by: d, frame: f }; }
  return best;
}

// ─────────────── Fades and keys

/** What a fade works on: a sound's volume, everything else's opacity. */
export const fadePath = (s) => (s.type === 'SOUND' ? 'volume' : 'opacity');
/** Keys that bring a strip in, out, or both. `how`: IN_OUT, IN, OUT, CURSOR_FROM (from the playhead to the end), CURSOR_TO (from the start to the playhead). */
export function addFades(s, frames, how = 'IN_OUT', frame = null) {
  const path = fadePath(s);
  const base = s.anim?.fcurves?.[path]?.length ? Math.max(...s.anim.fcurves[path].map((k) => k.v)) : s[path] ?? 1;
  const last = s.length;
  const from = s.animOffset ?? 0;
  const pairs = [];
  if (how === 'CURSOR_FROM' || how === 'CURSOR_TO') {
    const at = frame - s.start;
    if (at <= 0 || at >= last) return false;
    pairs.push(how === 'CURSOR_FROM' ? [[at, base], [last, 0]] : [[0, 0], [at, base]]);
  } else {
    const n = Math.max(1, Math.min(frames, how === 'IN_OUT' ? Math.floor(last / 2) : last));
    if (how !== 'OUT') pairs.push([[0, 0], [n, base]]);
    if (how !== 'IN') pairs.push([[last - n, base], [last, 0]]);
  }
  const curve = s.anim?.fcurves?.[path];
  for (const pair of pairs) {
    const [a, b] = [pair[0][0] + from, pair[1][0] + from];
    if (curve) s.anim.fcurves[path] = s.anim.fcurves[path].filter((k) => k.f < a || k.f > b);
    for (const [f, v] of pair) insertKey(s, path, f + from, v, 'BEZIER');
  }
  return true;
}
export function clearFades(s) {
  const path = fadePath(s);
  const keys = s.anim?.fcurves?.[path];
  const had = Boolean(keys?.length) || s.fadeIn > 0 || s.fadeOut > 0;
  if (keys?.length) s[path] = 1;
  if (s.anim) delete s.anim.fcurves[path];
  s.fadeIn = 0; s.fadeOut = 0;
  return had;
}

/** The last frame of a strip's content that it shows, for the labels at its ends. */
export const shownContent = (s) => [Math.round(contentTime(s, s.start)), Math.round(contentTime(s, stripEnd(s) - 1))];
