// Nonlinear animation: strips on tracks, worked out into values that the curves being edited go on top of.
//
// A strip: { id, track, name, type ('CLIP' when missing, 'TRANSITION', 'META', 'SOUND'), action: { path: keys }, bag: { modifiers, extrapolation, meta, groups, samples },
//   source, slot (the library action it plays; animlink.js keeps the curves one list), linked, start, end, actionStart, actionEnd, scale, repeat, reverse,
//   influence, blendIn, blendOut, autoBlend, blend, extrapolate, mute, sel, modifiers: [F-modifier…], syncLength,
//   useInfluenceCurve, useTimeCurve, cyclicTime, curves: { influence: keys, stripTime: keys }, strips: [strip…] (META) }
// anim.nla holds the strips of all tracks, anim.nlaTracks the tracks from the bottom up. A file from before tracks gets one per strip.
import { autoHandles, curveMuted, evalCurve, evalFCurve, getPath, modifiedTime, modifiedValue, setPath } from './anim.js';

export const STRIP_BLENDS = ['REPLACE', 'COMBINE', 'ADD', 'SUBTRACT', 'MULTIPLY'];
export const STRIP_HOLDS = ['NOTHING', 'HOLD', 'HOLD_FORWARD'];

const nextId = (list, prefix) => {
  let n = 0;
  for (const x of list) { const m = /(\d+)$/.exec(x?.id ?? ''); if (m) n = Math.max(n, Number(m[1])); }
  return `${prefix}${n + 1}`;
};
const everyStrip = (list) => list.flatMap((s) => [s, ...(s.strips ? everyStrip(s.strips) : [])]);
export const allStrips = (anim) => everyStrip(anim?.nla ?? []);
export const uniqueName = (taken, name) => {
  const set = new Set(taken);
  if (!set.has(name)) return name;
  const base = name.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) { const next = `${base}.${String(i).padStart(3, '0')}`; if (!set.has(next)) return next; }
};

/** The tracks, bottom first, with every strip on one and every strip named by an id. */
export function nlaTracks(anim) {
  const strips = anim.nla ?? [];
  const tracks = (anim.nlaTracks ??= []);
  const known = new Set(tracks.map((t) => t.id));
  let before = null;
  for (const s of strips) {
    if (!s.track || !known.has(s.track)) {
      // A transition belongs between its neighbours; the rest get a track each, so that nothing that overlapped is lost.
      if (before && (s.type === 'TRANSITION' || before.type === 'TRANSITION')) s.track = before.track;
      else { const t = { id: nextId(tracks, 'trk'), name: uniqueName(tracks.map((x) => x.name), 'NlaTrack') }; tracks.push(t); known.add(t.id); s.track = t.id; }
    }
    before = s;
  }
  const ids = new Set();
  for (const s of everyStrip(strips)) { if (!s.id || ids.has(s.id)) s.id = nextId([...ids].map((id) => ({ id })).concat(everyStrip(strips)), 'st'); ids.add(s.id); }
  return tracks;
}
export const stripsOn = (anim, track) => (anim.nla ?? []).filter((s) => s.track === track.id).sort((a, b) => a.start - b.start);
export const stripById = (anim, id) => everyStrip(anim.nla ?? []).find((s) => s.id === id) ?? null;

/** Is there room on a track from one frame to another (not counting some strips)? */
export const trackHasRoom = (anim, track, start, end, except = []) => !stripsOn(anim, track).some((s) => !except.includes(s) && s.end > start && s.start < end);
/** A new track: above everything, or above another. */
export function addTrack(anim, above = null, name = 'NlaTrack') {
  const tracks = nlaTracks(anim);
  const t = { id: nextId(tracks, 'trk'), name: uniqueName(tracks.map((x) => x.name), name) };
  tracks.splice(above ? tracks.indexOf(above) + 1 : tracks.length, 0, t);
  return t;
}
/** Puts a strip on a track, or on a new one above when it would lie over another. */
export function addStrip(anim, strip, track = null) {
  anim.nla ??= [];
  const tracks = nlaTracks(anim);
  let t = track ?? tracks.at(-1);
  if (!t || t.lock || !trackHasRoom(anim, t, strip.start, strip.end)) t = addTrack(anim, t ?? null);
  strip.track = t.id;
  strip.name = uniqueName(allStrips(anim).map((s) => s.name), strip.name ?? 'Strip');
  strip.id = nextId(allStrips(anim), 'st');
  anim.nla.push(strip);
  sortStrips(anim);
  return strip;
}
/** The flat list in the order things are worked out: by track from the bottom, then by time. */
export function sortStrips(anim) {
  const order = new Map(nlaTracks(anim).map((t, i) => [t.id, i]));
  anim.nla.sort((a, b) => order.get(a.track) - order.get(b.track) || a.start - b.start);
}

/** The frames a strip's action covers. */
export function stripActionRange(strip) {
  let [from, to] = [Infinity, -Infinity];
  for (const keys of Object.values(strip.action ?? {})) for (const k of keys) { if (k.f < from) from = k.f; if (k.f > to) to = k.f; }
  for (const s of Object.values(strip.bag?.samples ?? {})) { from = Math.min(from, s.start); to = Math.max(to, s.start + s.values.length - 1); }
  return from <= to ? [from, to] : [0, 0];
}
/** The part of the action a strip plays. */
export function stripRange(strip) {
  const [from, to] = stripActionRange(strip);
  return [strip.actionStart ?? from, strip.actionEnd ?? to];
}

/** A strip's length follows its action, scale and repeats. */
export function syncStripEnd(strip) {
  if (strip.type === 'TRANSITION' || strip.type === 'SOUND') return strip;
  if (strip.type === 'META') return strip;
  const [from, to] = strip.actionEnd != null ? stripRange(strip) : stripActionRange(strip);
  strip.end = strip.start + (to - from) * (strip.scale || 1) * (strip.repeat || 1);
  return strip;
}
/** The strip plays all of its action again, whatever has been done to the action since. */
export function syncActionLength(strip) {
  if (strip.type && strip.type !== 'CLIP') return strip;
  [strip.actionStart, strip.actionEnd] = stripActionRange(strip);
  return syncStripEnd(strip);
}

/** Moves a strip in time; a meta strip takes what is in it along. */
export function moveStrip(strip, by) {
  strip.start += by;
  strip.end += by;
  for (const s of strip.strips ?? []) moveStrip(s, by);
}
/** Puts a strip from one frame to another. A clip is played slower or faster; a meta strip stretches what it holds. */
export function resizeStrip(strip, start, end) {
  const [a, b] = [strip.start, strip.end];
  const k = b > a ? (end - start) / (b - a) : 1;
  if (strip.strips) for (const s of strip.strips) resizeStrip(s, start + (s.start - a) * k, start + (s.end - a) * k);
  if (!strip.type || strip.type === 'CLIP') strip.scale = (strip.scale || 1) * k;
  strip.start = start;
  strip.end = end;
}

/** Scene time to the strip's own action time: scale, repeats, reversal, or its own time curve. */
export function stripTime(strip, frame) {
  const scale = strip.scale || 1;
  const [start, to] = stripRange(strip);
  const len = to - start;
  if (strip.useTimeCurve && strip.curves?.stripTime?.length) {
    const t = evalCurve(strip.curves.stripTime, frame);
    return strip.cyclicTime && len > 0 ? start + ((((t - start) % len) + len) % len) : t;
  }
  let t = (frame - strip.start) / scale;
  const repeat = strip.repeat ?? 1;
  if (repeat !== 1 && len > 0) {
    // The very end of the last repeat is the end of the action, not its start again.
    const clamped = Math.min(t, len * repeat);
    t = clamped >= len * repeat - 1e-9 && Math.abs(repeat - Math.round(repeat)) < 1e-6 ? len : clamped % len;
  }
  return strip.reverse ? to - t : start + t;
}
/** The scene frame at which a strip shows one of its action's frames (its first time round). */
export function stripSceneTime(strip, frame) {
  const [from, to] = stripRange(strip);
  const t = strip.reverse ? to - frame : frame - from;
  return strip.start + t * (strip.scale || 1);
}

const stripValue = (strip, path, time) => evalFCurve({ fcurves: strip.action ?? {}, ...strip.bag }, path, time);

/** How much a strip counts at a frame: its influence, faded by its blend in and out, or its own curve. */
export function stripWeight(strip, frame) {
  if (strip.useInfluenceCurve && strip.curves?.influence?.length) return Math.max(0, Math.min(1, evalCurve(strip.curves.influence, frame)));
  let w = strip.influence ?? 1;
  if (strip.blendIn > 0 && frame < strip.start + strip.blendIn) w *= Math.max(0, (frame - strip.start) / strip.blendIn);
  if (strip.blendOut > 0 && frame > strip.end - strip.blendOut) w *= Math.max(0, (strip.end - frame) / strip.blendOut);
  return w;
}

/** The strip of a track that counts at a frame, and the frame it is read at: the one there, or the one held from before (or, for the first, after). */
export function stripAt(strips, frame) {
  for (let i = 0; i < strips.length; i++) {
    const s = strips[i];
    if (frame >= s.start && frame <= s.end) return { strip: s, at: frame, index: i };
    if (frame < s.start) {
      if (i === 0) return s.extrapolate === 'HOLD' ? { strip: s, at: s.start, index: 0, held: true } : null;
      const p = strips[i - 1];
      return (p.extrapolate ?? 'NOTHING') !== 'NOTHING' ? { strip: p, at: p.end, index: i - 1, held: true } : null;
    }
  }
  const last = strips.at(-1);
  return last && (last.extrapolate ?? 'NOTHING') !== 'NOTHING' ? { strip: last, at: last.end, index: strips.length - 1, held: true } : null;
}

/** What a property is without any animation: what the bottom strips blend with. Properties without a known one keep what they were when first animated here. */
export function restValue(target, path) {
  const m = /(?:^|\.)(location|rotation|scale|deltaLocation|deltaRotation|deltaScale)\.\d$/.exec(path);
  if (m) return /scale$/i.test(m[1]) ? 1 : 0;
  const base = (target.anim.nlaBase ??= {});
  if (base[path] === undefined) { const v = getPath(target, path); if (typeof v !== 'number') return null; base[path] = v; }
  return base[path];
}

/** One value going on top of another. */
export function blendValue(mode, lower, value, weight, path) {
  if (mode === 'ADD') return lower + value * weight;
  if (mode === 'SUBTRACT') return lower - value * weight;
  if (mode === 'MULTIPLY') return lower + (lower * value - lower) * weight;
  if (mode === 'COMBINE') {
    // Scales multiply, the rest add up, from where they rest.
    if (/scale\.\d$/i.test(path)) return value > 0 ? lower * value ** weight : lower + (lower * value - lower) * weight;
    return lower + value * weight;
  }
  return lower + (value - lower) * weight;
}

const evalStrips = (strips, frame, ctx, outer, weight) => {
  const found = stripAt(strips, frame);
  if (!found || found.strip.mute) return;
  evalStrip(strips, found, ctx, outer, weight);
};
function evalStrip(strips, { strip, at, index, held }, ctx, outer, weight = 1) {
  if (strip.type === 'SOUND') return;
  const mods = [...(strip.modifiers ?? []).filter((m) => !m.mute), ...outer];
  if (strip.type === 'META') { evalStrips([...(strip.strips ?? [])].sort((a, b) => a.start - b.start), at, ctx, mods, weight * stripWeight(strip, at)); return; }
  if (strip.type === 'TRANSITION') {
    // Between the strips on either side: from where one ends to where the other begins.
    const before = strips.slice(0, index).reverse().find((x) => x.type !== 'TRANSITION');
    const after = strips.slice(index + 1).find((x) => x.type !== 'TRANSITION');
    if (!before || !after) return;
    let k = strip.end > strip.start ? (at - strip.start) / (strip.end - strip.start) : 1;
    if (strip.reverse) k = 1 - k;
    const side = (s, frame) => { const own = { values: new Map(ctx.values), target: ctx.target }; evalStrip([s], { strip: s, at: frame, index: 0, held: false }, own, mods); return own.values; };
    const [a, b] = [side(before, before.end), side(after, after.start)];
    for (const path of new Set([...a.keys(), ...b.keys()])) {
      const [x, y] = [a.get(path) ?? read(ctx, path), b.get(path) ?? read(ctx, path)];
      if (x == null || y == null) continue;
      const lower = read(ctx, path) ?? 0;
      const v = x + (y - x) * k;
      ctx.values.set(path, lower + (v - lower) * weight);
    }
    return;
  }
  const w = weight * (held ? (strip.useInfluenceCurve ? stripWeight(strip, at) : strip.influence ?? 1) : stripWeight(strip, at));
  if (!w) return;
  const local = stripTime(strip, at);
  const { time } = modifiedTime(mods, null, local);
  const holder = { anim: { meta: strip.bag?.meta, groups: strip.bag?.groups } };
  for (const path of Object.keys(strip.action ?? {})) {
    if (curveMuted(holder, path)) continue;
    const lower = read(ctx, path);
    if (lower == null) continue;
    const value = modifiedValue(mods, stripValue(strip, path, time), local);
    ctx.values.set(path, blendValue(strip.blend ?? 'REPLACE', lower, value, w, path));
  }
}
const read = (ctx, path) => ctx.values.get(path) ?? (typeof getPath(ctx.target, path) === 'number' ? restValue(ctx.target, path) : null);

/** Works out the strips at a frame into { path: value }, the curves being edited in their place in the stack. */
export function nlaValues(target, frame, below = Infinity) {
  const { anim } = target;
  const ctx = { target, values: new Map() };
  const tracks = nlaTracks(anim);
  const solo = tracks.some((t) => t.solo);
  const tweaked = anim.tweak ? stripById(anim, anim.tweak.strip) : null;
  const top = tweaked && !anim.tweak.upper ? tracks.findIndex((t) => t.id === tweaked.track) : Infinity;
  tracks.forEach((t, i) => {
    if (t.mute || (solo && !t.solo) || i > top || i >= below) return;
    let strips = stripsOn(anim, t);
    if (tweaked && i === top) {
      // Only what is being edited counts on its own track; it shows even where it is muted.
      const shown = { ...tweaked, mute: false };
      strips = strips.includes(tweaked) ? strips.map((s) => (s === tweaked ? shown : s)) : strips;
    }
    evalStrips(strips, frame, ctx, [], 1);
  });
  // What some strip animates is at rest where none of them says anything, whichever frame was shown before.
  if (below === Infinity) tracks.forEach((t) => { if (!t.mute && (!solo || t.solo)) for (const path of stripPaths(stripsOn(anim, t))) if (!ctx.values.has(path)) { const v = read(ctx, path); if (v != null) ctx.values.set(path, v); } });
  return { values: ctx.values, solo };
}
function* stripPaths(strips) {
  for (const s of strips) {
    if (s.strips) yield* stripPaths(s.strips);
    const holder = { anim: { meta: s.bag?.meta, groups: s.bag?.groups } };
    for (const path of Object.keys(s.action ?? {})) if (!curveMuted(holder, path)) yield path;
  }
}

/** Strips, then the curves on top of them as their blending says. */
export function applyNla(target, frame) {
  const { anim } = target;
  const { values, solo } = nlaValues(target, frame);
  if (!anim.tweak && !solo) {
    const own = Object.keys(anim.fcurves ?? {}).filter((path) => !curveMuted(target, path) && (anim.fcurves[path].length || anim.samples?.[path]));
    const weight = anim.actionInfluence ?? 1;
    let at = frame;
    let counts = weight > 0;
    const hold = anim.actionExtrapolation ?? 'HOLD';
    if (own.length && hold !== 'HOLD') { const [a, b] = stripActionRange({ action: anim.fcurves, bag: { samples: anim.samples } }); if (frame < a || (frame > b && hold === 'NOTHING')) counts = false; at = frame; }
    if (counts) for (const path of own) {
      const value = evalFCurve(anim, path, at);
      const mode = anim.actionBlend ?? 'REPLACE';
      if (mode === 'REPLACE' && weight === 1) { values.set(path, value); continue; }
      const lower = read({ target, values }, path);
      if (lower != null) values.set(path, blendValue(mode, lower, value, weight, path));
    }
  }
  for (const [path, v] of values) setPath(target, path, v);
}

/** The value a key has to have for the property to come out as `value` with the strips under it; null when no key could do that. */
export function keyedValue(target, path, value, frame) {
  const { anim } = target;
  if (!anim?.nla?.length) return value;
  const strip = anim.tweak ? stripById(anim, anim.tweak.strip) : null;
  const [mode, weight] = strip ? [strip.blend ?? 'REPLACE', stripWeight(strip, frame)] : [anim.actionBlend ?? 'REPLACE', anim.actionInfluence ?? 1];
  if (mode === 'REPLACE' && weight === 1) return value;
  if (!weight) return null;
  const { values } = nlaValues(target, frame, strip ? nlaTracks(anim).findIndex((t) => t.id === strip.track) : Infinity);
  const lower = values.get(path) ?? restValue(target, path) ?? 0;
  if (mode === 'ADD') return (value - lower) / weight;
  if (mode === 'SUBTRACT') return (lower - value) / weight;
  if (mode === 'MULTIPLY') return lower ? ((value - lower) / weight + lower) / lower : null;
  if (mode === 'COMBINE') return !/scale\.\d$/i.test(path) ? (value - lower) / weight : !lower ? null : value / lower > 0 ? (value / lower) ** (1 / weight) : ((value - lower) / weight + lower) / lower;
  return lower + (value - lower) / weight;
}

/** Which frame of the curves being edited is at a scene frame: not the same while a strip is edited in place. */
export function actionFrame(anim, frame) {
  const strip = anim?.tweak ? stripById(anim, anim.tweak.strip) : null;
  return strip ? stripTime(strip, frame) : frame;
}
export function sceneFrame(anim, frame) {
  const strip = anim?.tweak ? stripById(anim, anim.tweak.strip) : null;
  return strip ? stripSceneTime(strip, frame) : frame;
}

/** Blends as long as the strip lies over those on the tracks next to its own. */
export function autoBlends(anim) {
  const tracks = nlaTracks(anim);
  for (const s of anim.nla ?? []) {
    if (!s.autoBlend) continue;
    const i = tracks.findIndex((t) => t.id === s.track);
    let [before, after] = [0, 0];
    for (const t of [tracks[i - 1], tracks[i + 1]]) {
      if (!t) continue;
      for (const o of stripsOn(anim, t)) {
        if (o.start < s.start && o.end > s.start && o.end < s.end) before = Math.max(before, o.end - s.start);
        if (o.end > s.end && o.start < s.end && o.start > s.start) after = Math.max(after, s.end - o.start);
      }
    }
    const len = s.end - s.start;
    s.blendIn = Math.min(before, len);
    s.blendOut = Math.min(after, len - s.blendIn);
  }
}

/** A transition strip in the gap after strip `index`, up to the next one. */
export function addTransition(target, index) {
  const strips = target.anim?.nla ?? [];
  const before = strips[index];
  const after = strips.slice(index + 1).find((x) => x.type !== 'TRANSITION');
  if (!before || before.type === 'TRANSITION' || !after || after.start <= before.end) return null;
  const strip = { type: 'TRANSITION', name: 'Transition', start: before.end, end: after.start, mute: false };
  strips.splice(index + 1, 0, strip);
  if (target.anim.nlaTracks?.length && before.track) {
    // Both ends on one track: the later strip comes down to it when it has a track of its own.
    strip.track = before.track;
    const old = after.track;
    after.track = before.track;
    if (old !== before.track && !strips.some((s) => s.track === old)) target.anim.nlaTracks = target.anim.nlaTracks.filter((t) => t.id !== old);
  }
  return strip;
}

/** Splits a strip at a scene frame into two that play the same together. */
export function splitStrip(target, index, frame) {
  const strips = target.anim?.nla ?? [];
  const strip = strips[index];
  if (!strip || (strip.type && strip.type !== 'CLIP') || frame <= strip.start || frame >= strip.end || (strip.repeat ?? 1) > 1) return null;
  const local = stripTime(strip, frame);
  if (strip.linked) {
    // A library action is not cut: each half plays its part of it.
    const [from, to] = stripRange(strip);
    const { id: gone, strips: none, modifiers, ...more } = strip;
    void gone; void none;
    const half = { ...more, ...(modifiers ? { modifiers: JSON.parse(JSON.stringify(modifiers)) } : {}), name: `${strip.name}.001`, start: frame, blendIn: 0, actionStart: strip.reverse ? from : local, actionEnd: strip.reverse ? local : to };
    Object.assign(strip, { end: frame, blendOut: 0, actionStart: strip.reverse ? local : from, actionEnd: strip.reverse ? to : local });
    for (const s of [strip, half]) delete s.syncLength;
    strips.splice(index + 1, 0, half);
    return half;
  }
  const pick = (test) => Object.fromEntries(Object.entries(strip.action).map(([path, keys]) => {
    const kept = keys.filter(test).map((k) => ({ ...k }));
    // Each part keeps a key at the cut, so that it ends and begins on the right value.
    const atCut = { f: local, v: evalCurve(keys, local), interp: 'LINEAR' };
    return [path, autoHandles([...kept, atCut].sort((p, q) => p.f - q.f))];
  }));
  const [from, to] = stripRange(strip);
  const { id, linked, source, slot, ...rest } = strip;
  void id; void linked; void source; void slot;
  const [early, late] = [pick((k) => k.f < local), pick((k) => k.f > local)];
  const second = { ...rest, name: `${strip.name}.001`, action: strip.reverse ? early : late, start: frame, actionStart: strip.reverse ? from : local };
  strip.action = strip.reverse ? late : early;
  if (strip.reverse) strip.actionStart = local;
  if (strip.actionEnd != null || strip.reverse) { second.actionEnd = strip.reverse ? local : to; strip.actionEnd = strip.reverse ? to : local; }
  strip.end = frame;
  strip.blendOut = 0;
  second.blendIn = 0;
  // The halves are no longer the library's action.
  for (const key of ['linked', 'source', 'slot']) delete strip[key];
  strips.splice(index + 1, 0, second);
  return second;
}
