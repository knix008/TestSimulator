// Keyframes: values that change over a clip's time. Pure data and pure functions (no DOM).
//
//   clip.keyframes = { [prop]: [{ t, v, ease }] }   (sorted by t; at least one key per listed prop)
//
// `t` is seconds from the clip's start on the timeline (clip-local time: it does not depend on the
// source speed). `ease` shapes the way from this key to the next: 'linear', 'easeInOut' or 'hold'.
// A prop without keys uses the clip's own (static) value. Before the first key the value is the
// first key's, after the last key the last key's.

/** The values that can change over time: where each lives on the clip, and its range. */
export const KEYFRAME_PROPS = Object.freeze({
  x: { path: 'transform.x', min: -2, max: 3 },
  y: { path: 'transform.y', min: -2, max: 3 },
  scale: { path: 'transform.scale', min: 0.02, max: 20 },
  rotation: { path: 'transform.rotation', min: -3600, max: 3600 },
  opacity: { path: 'transform.opacity', min: 0, max: 1 },
  volume: { path: 'volume', min: 0, max: 4 },
  yaw: { path: 'sphere.yaw', min: -720, max: 720 },
  pitch: { path: 'sphere.pitch', min: -90, max: 90 },
  fov: { path: 'sphere.fov', min: 30, max: 150 },
});
export const KEYFRAME_PROP_IDS = Object.keys(KEYFRAME_PROPS);
export const VISUAL_KEYFRAME_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity'];
/** Where a 360° clip looks. */
export const SPHERE_KEYFRAME_PROPS = ['yaw', 'pitch', 'fov'];
/** The prop of a clip field path ('transform.x' → 'x'), or undefined. */
export const PATH_PROP = Object.freeze(Object.fromEntries(KEYFRAME_PROP_IDS.map((id) => [KEYFRAME_PROPS[id].path, id])));
export const EASES = ['linear', 'easeInOut', 'hold'];
/** Two keys closer than this (seconds) are at the same time (half a frame at 60 fps). */
export const KEY_TOLERANCE = 0.008;

const clampTo = (prop, v) => Math.min(KEYFRAME_PROPS[prop].max, Math.max(KEYFRAME_PROPS[prop].min, v));
const easeInOut = (u) => (u < 0.5 ? 2 * u * u : 1 - ((-2 * u + 2) ** 2) / 2);

/** The clip's own value of a prop (no keyframes). */
export function staticValue(clip, prop) {
  return KEYFRAME_PROPS[prop].path.split('.').reduce((o, key) => o?.[key], clip);
}

function setStatic(clip, prop, v) {
  const keys = KEYFRAME_PROPS[prop].path.split('.');
  const last = keys.pop();
  const at = keys.reduce((o, key) => o?.[key], clip);
  if (at) at[last] = v;
}

/** The keys of a prop ([] when it has none). */
export const keysOf = (clip, prop) => clip?.keyframes?.[prop] ?? [];

/** Does the clip have keys for `prop` (or, with no prop, for any)? */
export function hasKeyframes(clip, prop = null) {
  if (!clip?.keyframes) return false;
  if (prop) return keysOf(clip, prop).length > 0;
  return KEYFRAME_PROP_IDS.some((id) => keysOf(clip, id).length > 0);
}

/** The value of a sorted key list at clip-local time `t`. */
export function evaluate(keys, t) {
  if (!keys.length) return undefined;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].t <= t) i += 1;
  const a = keys[i];
  const b = keys[i + 1];
  if (a.ease === 'hold') return a.v;
  const span = b.t - a.t;
  const u = span > 0 ? (t - a.t) / span : 1;
  return a.v + (b.v - a.v) * (a.ease === 'easeInOut' ? easeInOut(u) : u);
}

/** A prop's value at clip-local time `t` (its keys, else the clip's own value). */
export function valueAt(clip, prop, t) {
  const keys = keysOf(clip, prop);
  return keys.length ? evaluate(keys, t) : staticValue(clip, prop);
}

/** The clip's transform at clip-local time `t` (the same object when nothing is keyed). */
export function animatedTransform(clip, t) {
  if (!clip.keyframes) return clip.transform;
  let out = null;
  for (const prop of VISUAL_KEYFRAME_PROPS) {
    const keys = keysOf(clip, prop);
    if (!keys.length) continue;
    out ??= { ...clip.transform };
    out[prop] = evaluate(keys, t);
  }
  return out ?? clip.transform;
}

/** The 360° view at clip-local time `t`. */
export function animatedSphere(clip, t) {
  if (!clip.sphere || !clip.keyframes) return clip.sphere;
  return { ...clip.sphere, ...Object.fromEntries(SPHERE_KEYFRAME_PROPS.map((prop) => [prop, valueAt(clip, prop, t)])) };
}

/** The clip's volume at clip-local time `t`. */
export const volumeAt = (clip, t) => valueAt(clip, 'volume', t);

/** The key of `prop` at time `t` (within the tolerance), or null. */
export function keyAt(clip, prop, t, tolerance = KEY_TOLERANCE) {
  return keysOf(clip, prop).find((k) => Math.abs(k.t - t) <= tolerance) ?? null;
}

function store(clip, prop, keys) {
  if (keys.length) {
    clip.keyframes ??= {};
    clip.keyframes[prop] = keys.sort((a, b) => a.t - b.t);
  } else if (clip.keyframes) {
    delete clip.keyframes[prop];
    if (!Object.keys(clip.keyframes).length) delete clip.keyframes;
  }
}

/** Adds a key (or replaces the one at that time). Returns the key. */
export function setKeyframe(clip, prop, t, v, ease = null, tolerance = KEY_TOLERANCE) {
  const keys = [...keysOf(clip, prop)];
  const time = Math.max(0, Number(t) || 0);
  const value = clampTo(prop, Number(v));
  const found = keys.find((k) => Math.abs(k.t - time) <= tolerance);
  if (found) {
    found.v = value;
    if (ease) found.ease = ease;
    store(clip, prop, keys);
    return found;
  }
  const key = { t: time, v: value, ease: EASES.includes(ease) ? ease : 'linear' };
  keys.push(key);
  store(clip, prop, keys);
  return key;
}

/**
 * Removes the key of `prop` at `t`. When it was the last one, the clip keeps the value it had there
 * (no jump). Returns true when a key went.
 */
export function removeKeyframe(clip, prop, t, tolerance = KEY_TOLERANCE) {
  const keys = keysOf(clip, prop);
  const kept = keys.filter((k) => Math.abs(k.t - t) > tolerance);
  if (kept.length === keys.length) return false;
  if (!kept.length) setStatic(clip, prop, valueAt(clip, prop, t));
  store(clip, prop, kept);
  return true;
}

/** A key at `t` when there is none (with the value shown there), else removes it. Returns true when added. */
export function toggleKeyframe(clip, prop, t, tolerance = KEY_TOLERANCE) {
  if (keyAt(clip, prop, t, tolerance)) { removeKeyframe(clip, prop, t, tolerance); return false; }
  setKeyframe(clip, prop, t, valueAt(clip, prop, t), null, tolerance);
  return true;
}

/** Sets a value at clip-local `t`: a key when the prop is keyed, else the clip's own value. */
export function setAnimatedValue(clip, prop, t, v) {
  if (hasKeyframes(clip, prop)) setKeyframe(clip, prop, Math.min(clip.duration, Math.max(0, t)), v);
  else setStatic(clip, prop, clampTo(prop, Number(v)));
}

/** Sets the ease of every key at time `t`. Returns how many changed. */
export function setEaseAt(clip, t, ease, props = KEYFRAME_PROP_IDS, tolerance = KEY_TOLERANCE) {
  if (!EASES.includes(ease)) return 0;
  let n = 0;
  for (const prop of props) { const k = keyAt(clip, prop, t, tolerance); if (k) { k.ease = ease; n += 1; } }
  return n;
}

/** The ease of the keys at `t` (the first found), or null. */
export function easeAt(clip, t, props = KEYFRAME_PROP_IDS, tolerance = KEY_TOLERANCE) {
  for (const prop of props) { const k = keyAt(clip, prop, t, tolerance); if (k) return k.ease; }
  return null;
}

/** Removes every key (of `props`); each value stays what it was at `t`. */
export function clearKeyframes(clip, t = 0, props = KEYFRAME_PROP_IDS) {
  for (const prop of props) {
    if (!hasKeyframes(clip, prop)) continue;
    setStatic(clip, prop, valueAt(clip, prop, t));
    store(clip, prop, []);
  }
}

/** The times of the keys (of `props`) inside the clip, sorted, without repeats. */
export function keyframeTimes(clip, props = KEYFRAME_PROP_IDS) {
  const times = [];
  for (const prop of props) {
    for (const k of keysOf(clip, prop)) {
      if (k.t < -KEY_TOLERANCE || k.t > clip.duration + KEY_TOLERANCE) continue;
      if (!times.some((x) => Math.abs(x - k.t) <= KEY_TOLERANCE)) times.push(k.t);
    }
  }
  return times.sort((a, b) => a - b);
}

/** The first key time after `t` (of `props`), or null. */
export function nextKeyframeTime(clip, t, props = KEYFRAME_PROP_IDS) {
  return keyframeTimes(clip, props).find((x) => x > t + KEY_TOLERANCE) ?? null;
}

/** The last key time before `t` (of `props`), or null. */
export function previousKeyframeTime(clip, t, props = KEYFRAME_PROP_IDS) {
  const before = keyframeTimes(clip, props).filter((x) => x < t - KEY_TOLERANCE);
  return before.length ? before[before.length - 1] : null;
}

/**
 * The keys of a list moved by −`shift` and kept to [0, `length`]. Where keys fall outside, a key
 * with the value at the edge takes their place, so the part keeps its look.
 */
export function cropKeys(keys, shift, length) {
  if (!keys.length) return [];
  const moved = keys.map((k) => ({ ...k, t: k.t - shift }));
  const inside = moved.filter((k) => k.t >= -KEY_TOLERANCE && k.t <= length + KEY_TOLERANCE).map((k) => ({ ...k, t: Math.min(length, Math.max(0, k.t)) }));
  const out = [...inside];
  const near = (t) => out.some((k) => Math.abs(k.t - t) <= KEY_TOLERANCE);
  if (moved.some((k) => k.t < -KEY_TOLERANCE) && !near(0)) {
    const before = [...moved].reverse().find((k) => k.t < 0);
    out.push({ t: 0, v: evaluate(moved, 0), ease: before?.ease ?? 'linear' });
  }
  if (moved.some((k) => k.t > length + KEY_TOLERANCE) && !near(length)) out.push({ t: length, v: evaluate(moved, length), ease: 'linear' });
  return out.sort((a, b) => a.t - b.t);
}

/** After a trim: the clip's start moved by `shift` seconds (its new length is clip.duration). */
export function trimKeyframes(clip, shift) {
  if (!clip.keyframes) return;
  for (const prop of Object.keys(clip.keyframes)) store(clip, prop, cropKeys(clip.keyframes[prop], shift, clip.duration));
}

/**
 * After a split at clip-local `cut`: `left` (already `cut` long) and `right` (a copy of the clip
 * before the split, its duration already the rest) each keep the keys in their range, and both get
 * a key with the value at the cut.
 */
export function splitKeyframes(left, right, cut) {
  const source = left.keyframes ? JSON.parse(JSON.stringify(left.keyframes)) : null;
  delete left.keyframes;
  delete right.keyframes;
  if (!source) return;
  for (const prop of Object.keys(source)) {
    const keys = source[prop];
    if (!keys?.length) continue;
    const value = evaluate(keys, cut);
    const ease = [...keys].reverse().find((k) => k.t <= cut)?.ease ?? 'linear';
    const l = cropKeys(keys, 0, cut).filter((k) => Math.abs(k.t - cut) > KEY_TOLERANCE);
    l.push({ t: cut, v: value, ease: 'linear' });
    const r = cropKeys(keys, cut, right.duration).filter((k) => Math.abs(k.t) > KEY_TOLERANCE);
    r.unshift({ t: 0, v: value, ease });
    store(left, prop, l);
    store(right, prop, r);
  }
}

/** After a speed change: the clip's length was multiplied by `factor`; keys keep their place in the content. */
export function scaleKeyframes(clip, factor) {
  if (!clip.keyframes || !(factor > 0) || factor === 1) return;
  for (const prop of Object.keys(clip.keyframes)) for (const k of clip.keyframes[prop]) k.t *= factor;
}

/** Keys read from a file: known props only, numbers in range, sorted, one key per time. Null when none. */
export function normalizeKeyframes(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const prop of KEYFRAME_PROP_IDS) {
    if (!Array.isArray(raw[prop])) continue;
    const keys = [];
    for (const k of raw[prop]) {
      const t = Number(k?.t);
      const v = Number(k?.v);
      if (!Number.isFinite(t) || !Number.isFinite(v) || t < 0 || t > 86400) continue;
      if (keys.some((x) => Math.abs(x.t - t) <= KEY_TOLERANCE / 4)) continue;
      keys.push({ t, v: clampTo(prop, v), ease: EASES.includes(k.ease) ? k.ease : 'linear' });
    }
    if (keys.length) out[prop] = keys.sort((a, b) => a.t - b.t).slice(0, 2000);
  }
  return Object.keys(out).length ? out : null;
}
