// More things done to clips, as pure functions on the project: playing there and back, repeating,
// several clips on one screen, black bars, colours put right, even loudness, music that steps back
// while someone speaks, a copy of a clip behind it.
import { cellScale } from './blocks.js';
import { coverPart, placeCells } from './collage.js';
import { clipById, clipEnd, clipsOfTrack, newId, trackById } from './project.js';
import { addTrack, isFree, withLinked } from './timeline.js';

const EPS = 1e-6;
const copyOf = (value) => JSON.parse(JSON.stringify(value));

/** Moves what starts at `at` or later on a track back by `seconds`. */
function makeRoom(project, trackId, at, seconds) { for (const c of clipsOfTrack(project, trackId)) if (c.start >= at - EPS) c.start += seconds; }

/** Copies of a clip and the clips linked to it, one after another behind it; `change(copy, n)` before each is placed. */
function appendCopies(project, id, count, change = () => {}) {
  const owners = withLinked(project, [id]).map((x) => clipById(project, x)).filter((c) => c && !trackById(project, c.trackId)?.locked);
  const links = Array.from({ length: count }, () => newId('l'));
  const made = [];
  for (const clip of owners) {
    const at = clipEnd(clip);
    makeRoom(project, clip.trackId, at, clip.duration * count);
    for (let n = 0; n < count; n += 1) {
      const copy = { ...copyOf(clip), id: newId('c'), start: at + n * clip.duration, transition: null, animIn: 'none', linkId: clip.linkId ? links[n] : null };
      change(copy, n);
      project.clips.push(copy);
      made.push(copy);
    }
    clip.animOut = 'none';
    clip.fadeOut = 0;
    clip.audioFadeOut = 0;
  }
  return made;
}

/** The clip plays, then plays backwards, `times` times. */
export const boomerang = (project, id, times = 1) => appendCopies(project, id, times * 2 - 1, (copy, n) => {
  if (n % 2) return;
  copy.reverse = !copy.reverse;
  if (copy.keyframes) for (const keys of Object.values(copy.keyframes)) { for (const k of keys) k.t = copy.duration - k.t; keys.reverse(); }
});
/** The clip plays `times` times in all. */
export const repeatClip = (project, id, times) => appendCopies(project, id, Math.max(0, Math.min(100, Math.round(times)) - 1));

/** Puts the clips on one screen at the same time, one in each of the `cells` (fractions of the frame). */
export function splitScreen(project, ids, cells, { gap = 0.01, together = true } = {}) {
  const clips = ids.map((id) => clipById(project, id)).filter(Boolean).slice(0, cells.length);
  if (!clips.length) return 0;
  const { width: W, height: H } = project;
  const start = Math.min(...clips.map((c) => c.start));
  const boxes = placeCells(cells, W, H, gap);
  clips.forEach((clip, i) => {
    const media = project.media.find((m) => m.id === clip.mediaId);
    const size = media?.width && media?.height ? media : { width: W, height: H };
    const part = coverPart(size, boxes[i]);
    const l = Math.min(0.45, part.x / size.width);
    const t = Math.min(0.45, part.y / size.height);
    const crop = { l, r: l, t, b: t };
    const b = boxes[i];
    clip.transform = { ...clip.transform, x: (b.x + b.w / 2) / W, y: (b.y + b.h / 2) / H, rotation: 0, crop, ...cellScale(size, crop, b, W, H) };
    if (clip.keyframes) for (const key of ['x', 'y', 'scale', 'rotation']) delete clip.keyframes[key];
    if (!together) return;
    const dt = start - clip.start;
    const linked = withLinked(project, [clip.id]).map((id) => clipById(project, id)).filter((c) => c && c.id !== clip.id);
    for (const c of [clip, ...linked]) {
      c.start = Math.max(0, c.start + dt);
      c.transition = null;
      if (isFree(project, c.trackId, c.start, clipEnd(c), [c.id])) continue;
      const kind = c.type === 'audio' ? 'audio' : 'visual';
      const free = project.tracks.find((tr) => tr.kind === kind && !tr.locked && isFree(project, tr.id, c.start, clipEnd(c), [c.id]));
      c.trackId = (free ?? addTrack(project, kind, kind === 'visual' ? 0 : null)).id;
    }
  });
  return clips.length;
}

/** A free visual track under a clip (visual tracks are listed front first), made when there is none. */
export function trackBelow(project, clip) {
  const own = project.tracks.findIndex((tr) => tr.id === clip.trackId);
  for (let i = own + 1; i < project.tracks.length; i += 1) { const tr = project.tracks[i]; if (tr.kind === 'visual' && !tr.locked && !tr.hidden && isFree(project, tr.id, clip.start, clipEnd(clip))) return tr; }
  return addTrack(project, 'visual', own + 1);
}

/** A second copy of a clip behind it, silent, filling the frame and blurred: for a picture whose background is cut out, or that leaves bars. */
export function blurredBehind(project, clip, amount = 0.7) {
  const copy = { ...copyOf(clip), id: newId('c'), linkId: null, muted: true, removeBg: false, chroma: null, animIn: 'none', animOut: 'none', transition: null };
  copy.transform.fit = 'fill';
  copy.effects = [...copy.effects.filter((x) => x.id !== 'blur'), { id: 'blur', amount }];
  copy.trackId = trackBelow(project, clip).id;
  project.clips.push(copy);
  return copy;
}

/**
 * The black bars round a picture, from several frames of grey values: the share of each side that is
 * dark in all of them, { l, t, r, b }. Bars narrower than 1 % are left; a dark scene counts as none.
 */
export function blackBars(frames, { dark = 26 } = {}) {
  if (!frames.length) return { l: 0, t: 0, r: 0, b: 0 };
  const { width: w, height: h } = frames[0];
  const rows = new Float32Array(h);
  const columns = new Float32Array(w);
  // The bright end of a line (its 95th percentile), so noise in a bar does not hide it.
  const bright = (pick, n) => { const v = Array.from({ length: n }, (x, i) => pick(i)).sort((a, b) => a - b); return v[Math.floor(n * 0.95)]; };
  for (const { data } of frames) {
    for (let y = 0; y < h; y += 1) rows[y] = Math.max(rows[y], bright((x) => data[y * w + x], w));
    for (let x = 0; x < w; x += 1) columns[x] = Math.max(columns[x], bright((y) => data[y * w + x], h));
  }
  const from = (list) => { let i = 0; while (i < list.length && list[i] < dark) i += 1; return i / list.length; };
  const out = { t: from(rows), b: from([...rows].reverse()), l: from(columns), r: from([...columns].reverse()) };
  if (out.t >= 0.45 || out.l >= 0.45) return { l: 0, t: 0, r: 0, b: 0 };
  for (const key of Object.keys(out)) out[key] = out[key] < 0.01 ? 0 : Math.min(0.45, out[key]);
  return out;
}

/** Colour adjustments that put a picture right, from its pixels (RGBA of several frames). */
export function autoAdjust(frames) {
  const light = new Uint32Array(256);
  const sums = [0, 0, 0];
  let spread = 0;
  let n = 0;
  for (const { data } of frames) {
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      light[l] += 1;
      // The light parts and deep shadows say little about the cast.
      if (l > 20 && l < 235) { sums[0] += r; sums[1] += g; sums[2] += b; }
      spread += Math.max(r, g, b) - Math.min(r, g, b);
      n += 1;
    }
  }
  if (!n) return {};
  const at = (share) => { let left = n * share; let v = 0; while (v < 255 && left > light[v]) { left -= light[v]; v += 1; } return v; };
  const [low, middle, high] = [at(0.01), at(0.5), at(0.99)];
  const limit = (v, most) => Math.round(Math.max(-most, Math.min(most, v)));
  const total = (sums[0] + sums[1] + sums[2]) / 3 || 1;
  const [r, g, b] = sums.map((v) => v / total);
  const colour = spread / n;
  return {
    exposure: limit((118 - middle) * 0.28, 30),
    contrast: limit((215 - (high - low)) * 0.25, 28),
    highlights: limit((244 - high) * 0.1, 12) * (high > 250 ? 0 : 1) - (high > 250 ? 10 : 0),
    shadows: limit((14 - low) * -0.1 + (middle < 90 ? 14 : 0), 20),
    temperature: limit((b - r) * 55, 24),
    tint: limit(((r + b) / 2 - g) * 55, 18),
    saturation: limit((52 - colour) * 0.5, 22),
    sharpen: 12,
  };
}

/** Loudness of a stretch: the mean level of its louder half, in dB below full scale (−180: silence). */
export function levelOf(db, from = 0, to = db.length) {
  const list = Array.from(db.subarray(Math.max(0, from), Math.max(0, to))).filter((v) => v > -60).sort((a, b) => b - a);
  if (!list.length) return -180;
  const half = list.slice(0, Math.max(1, Math.ceil(list.length / 2)));
  return 10 * Math.log10(half.reduce((s, v) => s + 10 ** (v / 10), 0) / half.length);
}

/** The volume that brings a sound of level `db` (with the peak `peak`, 0…1) to `target` dB without clipping much. */
export const volumeFor = (db, peak, target = -18) => (db <= -100 ? 1 : Math.max(0.05, Math.min(4, Math.min(10 ** ((target - db) / 20), 1.25 / Math.max(0.01, peak)))));

/** Joins ranges closer than `gap` seconds. */
export function joinRanges(ranges, gap = 0.6) {
  const out = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) { const last = out[out.length - 1]; if (last && r.start - last.end <= gap) last.end = Math.max(last.end, r.end); else out.push({ ...r }); }
  return out;
}

/** Volume keyframes of a music clip: `low` × its volume during the ranges (timeline seconds), full between them. */
export function duck(clip, ranges, { low = 0.25, fall = 0.25, rise = 0.6 } = {}) {
  const full = clip.volume;
  const keys = [];
  const put = (t, v) => { const at = Math.max(0, Math.min(clip.duration, t)); const last = keys[keys.length - 1]; if (last && at - last.t < 0.01) last.v = Math.min(last.v, v); else keys.push({ t: at, v, ease: 'easeInOut' }); };
  for (const r of joinRanges(ranges, fall + rise + 0.2)) {
    const [a, b] = [r.start - clip.start, r.end - clip.start];
    if (b <= 0 || a >= clip.duration) continue;
    if (a > 0) { put(a - fall, full); put(a, full * low); } else put(0, full * low);
    if (b < clip.duration) { put(b, full * low); put(b + rise, full); } else put(clip.duration, full * low);
  }
  clip.keyframes = { ...(clip.keyframes ?? {}) };
  if (keys.length) clip.keyframes.volume = keys; else delete clip.keyframes.volume;
  return keys.length;
}
