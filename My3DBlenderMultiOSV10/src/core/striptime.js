// Which frame of its own a strip shows at a frame of the timeline: its speed, its retiming keys, playing backwards, and holding frames.
//
// strip.retime = [{ f, c, ease }…]: at `f` frames after the strip's start the strip is at frame `c` of its content (from 0); between keys it goes
// evenly. `ease` (frames) bends the corner at a key: the speed goes over from one side to the other from `ease` frames before to as many after.
// strip.total is the length of its content, where it has one.

/** A content of one picture, or none at all, lasts as long as it is asked to. */
export const contentLength = (s) => s.total ?? null;

const easeOf = (keys, i) => (i > 0 && i < keys.length - 1 ? Math.max(0, Math.min(keys[i].ease ?? 0, keys[i].f - keys[i - 1].f - (i > 1 ? keys[i - 1].ease ?? 0 : 0), keys[i + 1].f - keys[i].f)) : 0);

/** The content frame, broken ones too, at a time after the strip's start. */
export function retimeAt(keys, t) {
  const n = keys.length;
  if (!n) return t;
  if (n === 1 || t <= keys[0].f) return keys[0].c + (n > 1 ? Math.min(0, t - keys[0].f) : t - keys[0].f);
  if (t >= keys[n - 1].f) return keys[n - 1].c;
  let i = 0;
  while (keys[i + 1].f < t) i++;
  const slope = (k) => (keys[k + 1].c - keys[k].c) / Math.max(1e-9, keys[k + 1].f - keys[k].f);
  for (const k of [i, i + 1]) {
    const d = easeOf(keys, k);
    if (d > 0 && Math.abs(t - keys[k].f) < d) {
      const [s0, s1] = [slope(k - 1), slope(k)];
      const u = t - (keys[k].f - d);
      return keys[k].c - s0 * d + s0 * u + ((s1 - s0) * u * u) / (4 * d);
    }
  }
  return keys[i].c + slope(i) * (t - keys[i].f);
}

/** The content frame, broken ones too, at a frame of the timeline, before playing backwards and holding. */
export const contentTime = (s, frame) => (s.retime?.length ? retimeAt(s.retime, frame - s.start) : (frame - s.start) * (s.speed ?? 1) + (s.offset ?? 0));

/** The content frame a strip shows. */
export function contentFrame(s, frame) {
  let i = Math.round(contentTime(s, frame) + 1e-9);
  const total = s.total;
  if (total) i = Math.max(0, Math.min(total - 1, i));
  if (s.reverse && total) i = total - 1 - i;
  if (s.strobe > 1) i -= i % s.strobe;
  return i;
}

/** The speed of the stretch after key i. */
export const segmentSpeed = (keys, i) => (keys[i + 1] ? (keys[i + 1].c - keys[i].c) / Math.max(1e-9, keys[i + 1].f - keys[i].f) : 0);

/** A strip's keys, made when it has none: one at each end of its content. */
export function ensureRetime(s) {
  if (s.retime?.length) return s.retime;
  const speed = s.speed || 1;
  const lead = (s.offset ?? 0) / speed;
  const total = s.total ?? Math.max(2, Math.round(s.length * speed + (s.offset ?? 0)));
  s.total ??= total;
  s.retime = [{ f: 0 - lead, c: 0 }, { f: -lead + (total - 1) / speed, c: total - 1 }];
  return s.retime;
}

/** A new key at a frame of the timeline; the picture stays as it is. Returns it, or null where there is one or outside the content. */
export function addRetimeKey(s, frame) {
  const keys = ensureRetime(s);
  const t = frame - s.start;
  if (t <= keys[0].f || t >= keys.at(-1).f || keys.some((k) => Math.abs(k.f - t) < 0.5)) return null;
  const key = { f: t, c: retimeAt(keys, t) };
  keys.push(key);
  keys.sort((a, b) => a.f - b.f);
  return key;
}

/** The strip ends where its last key does, unless it was cut shorter than that. */
const follow = (s, before) => { const end = Math.round(s.retime.at(-1).f) + 1; if (Math.abs(s.length - (Math.round(before) + 1)) <= 1 || s.length > end) s.length = Math.max(1, end); };

/** Sets how fast the stretch after key i goes; what follows moves along, or stays where it is when `keep` is false. */
export function setSegmentSpeed(s, i, speed, keep = true) {
  const keys = ensureRetime(s);
  if (!keys[i + 1] || !(speed > 0)) return false;
  const before = keys.at(-1).f;
  const whole = i === keys.length - 2 ? 1 : 0;
  // The last frame of the content lasts as long as the others.
  const span = (keys[i + 1].c - keys[i].c + whole) / speed - whole;
  const shift = Math.round(span) - (keys[i + 1].f - keys[i].f);
  if (!keep && keys[i + 2]) { keys[i + 1].f = Math.min(keys[i + 1].f + shift, keys[i + 2].f - 1); return true; }
  for (let k = i + 1; k < keys.length; k++) keys[k].f += shift;
  follow(s, before);
  return true;
}

/** Stands still at key i for `duration` frames. In the middle what follows is hurried along; at the end the strip grows. */
export function addFreeze(s, i, duration) {
  const keys = ensureRetime(s);
  const key = keys[i];
  if (!key || duration < 1) return false;
  const before = keys.at(-1).f;
  const room = keys[i + 1] ? keys[i + 1].f - key.f - 1 : Infinity;
  if (room < 1) return false;
  keys.splice(i + 1, 0, { f: key.f + Math.min(duration, room), c: key.c });
  delete key.ease;
  follow(s, before);
  return true;
}

/** A gradual change of speed around key i. */
export function addRetimeTransition(s, i, duration) {
  const keys = ensureRetime(s);
  if (i <= 0 || i >= keys.length - 1) return false;
  const room = Math.min(keys[i].f - keys[i - 1].f - (keys[i - 1].ease ?? 0), keys[i + 1].f - keys[i].f - (keys[i + 1].ease ?? 0)) - 1;
  if (room < 1) return false;
  keys[i].ease = Math.min(duration, Math.floor(room));
  return true;
}

/** Moves key i to another time after the start: the speed before and after it changes. The last key takes the end of the strip with it. */
export function moveRetimeKey(s, i, t) {
  const keys = ensureRetime(s);
  const before = keys.at(-1).f;
  const low = i > 0 ? keys[i - 1].f + 1 : -Infinity;
  const high = i < keys.length - 1 ? keys[i + 1].f - 1 : Infinity;
  keys[i].f = Math.max(low, Math.min(high, Math.round(t)));
  follow(s, before);
}

export function deleteRetimeKey(s, i) {
  const keys = s.retime;
  if (!keys || i <= 0 || i >= keys.length - 1) return false;
  if (keys[i].ease) delete keys[i].ease; else keys.splice(i, 1);
  return true;
}

/** Back to plain speed. */
export function resetRetime(s) {
  const keys = s.retime;
  if (!keys) return false;
  const lead = Math.max(0, Math.round(retimeAt(keys, 0)));
  const last = Math.round(retimeAt(keys, s.length - 1));
  delete s.retime;
  s.speed = 1;
  s.offset = lead;
  s.length = Math.max(1, last - lead + 1);
  return true;
}

/** Keys seen from a new start: `by` frames later. */
export const shiftRetime = (s, by) => { for (const k of s.retime ?? []) k.f -= by; };
