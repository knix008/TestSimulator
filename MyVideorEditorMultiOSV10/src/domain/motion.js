// What motion tracking, reframing, scene detection and beats do to a project. Pure: positions are
// fractions of the frame, times seconds of the clip.
import { contentSize } from '../render/compositor.js';
import { animatedTransform, setKeyframe } from './keyframes.js';
import { clipEnd, clipsOfTrack, maxDurationOf, MIN_CLIP } from './project.js';
import { addTrack, isFree, splitAt } from './timeline.js';
import { smooth, thin } from './track.js';

/** A track in front of the clip's own with room for [start, end); a new one when there is none. */
export function trackAbove(project, clip, start, end) {
  const own = project.tracks.findIndex((tr) => tr.id === clip.trackId);
  for (let i = own - 1; i >= 0; i -= 1) { const tr = project.tracks[i]; if (tr.kind === 'visual' && !tr.locked && !tr.hidden && isFree(project, tr.id, start, end)) return tr; }
  return addTrack(project, 'visual', Math.max(0, own));
}

/**
 * Between a media clip's picture and the frame at clip time `t`: `toFrame(u, v)` and `toPicture(x, y)`,
 * all in fractions, and `scale`, how many frame pixels one picture width takes.
 */
export function pictureMap(project, clip, picture, t) {
  const { width: W, height: H } = project;
  const { crop } = clip.transform;
  const tr = animatedTransform(clip, t);
  const size = contentSize(null, project, clip, picture);
  const [w, h] = [size.w * tr.scale, size.h * tr.scale];
  const a = (tr.rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  const [fw, fh] = [1 - crop.l - crop.r, 1 - crop.t - crop.b];
  return {
    width: w / fw, height: h / fh,
    toFrame(u, v) {
      const x = ((u - crop.l) / fw - 0.5) * w * (tr.flipH ? -1 : 1);
      const y = ((v - crop.t) / fh - 0.5) * h * (tr.flipV ? -1 : 1);
      return { x: tr.x + (x * cos - y * sin) / W, y: tr.y + (x * sin + y * cos) / H };
    },
    toPicture(fx, fy) {
      const [dx, dy] = [(fx - tr.x) * W, (fy - tr.y) * H];
      const x = (dx * cos + dy * sin) * (tr.flipH ? -1 : 1);
      const y = (dy * cos - dx * sin) * (tr.flipV ? -1 : 1);
      return { u: (x / w + 0.5) * fw + crop.l, v: (y / h + 0.5) * fh + crop.t };
    },
  };
}

/** Puts a path on a clip as keys: `points` [{ t, x?, y?, scale? }] in clip time; keys a straight line replaces are left out. */
export function setPath(clip, points, { tolerance = 0.0015 } = {}) {
  for (const prop of ['x', 'y', 'scale']) {
    const list = points.filter((p) => Number.isFinite(p[prop])).map((p) => ({ t: p.t, v: p[prop] }));
    if (!list.length) continue;
    if (clip.keyframes) delete clip.keyframes[prop];
    const keys = thin(list, prop === 'scale' ? tolerance * 5 : tolerance);
    if (keys.length === 1 || Math.max(...keys.map((k) => k.v)) - Math.min(...keys.map((k) => k.v)) < tolerance) { clip.transform[prop] = keys[0].v; continue; }
    for (const k of keys) setKeyframe(clip, prop, k.t, k.v);
  }
}

/**
 * Keeps what matters in the frame: the clip fills it at `zoom` and moves so that the points (places in
 * the picture, { t, u, v, cut? }) stay in the middle, never past the picture's edge. After a `cut` the
 * view jumps instead of sliding.
 */
export function reframe(project, clip, picture, points, { zoom = 1, radius = 6 } = {}) {
  clip.transform = { ...clip.transform, fit: 'fill', rotation: 0, scale: zoom, x: 0.5, y: 0.5 };
  if (clip.keyframes) for (const prop of ['x', 'y', 'scale', 'rotation']) delete clip.keyframes[prop];
  const size = contentSize(null, project, clip, picture);
  const { crop } = clip.transform;
  const side = (at, low, span, content, frame) => { const room = Math.max(0, (content * zoom - frame) / 2 / frame); return 0.5 + Math.min(room, Math.max(-room, (0.5 - (at - low) / span) * ((content * zoom) / frame))); };
  const shots = [];
  for (const p of points) { if (!shots.length || p.cut) shots.push([]); shots[shots.length - 1].push(p); }
  const path = shots.flatMap((shot, s) => {
    const us = smooth(shot.map((p) => p.u), radius);
    const vs = smooth(shot.map((p) => p.v), radius);
    const keys = shot.map((p, i) => ({ t: p.t, x: side(clip.transform.flipH ? 1 - us[i] : us[i], crop.l, 1 - crop.l - crop.r, size.w, project.width), y: side(clip.transform.flipV ? 1 - vs[i] : vs[i], crop.t, 1 - crop.t - crop.b, size.h, project.height) }));
    // The end of a shot is held up to the cut.
    if (shots[s + 1]) keys.push({ ...keys[keys.length - 1], t: Math.max(keys[keys.length - 1].t, shots[s + 1][0].t - 0.01) });
    return keys;
  });
  setPath(clip, path, { tolerance: 0.004 });
}

/** Seconds of a media file → seconds on the timeline, those the clip plays. */
export function onTimeline(clip, times) {
  return times.filter((s) => s > clip.in + 1e-3 && s < clip.out - 1e-3).map((s) => clip.start + (clip.reverse ? clip.out - s : s - clip.in) / clip.speed).sort((a, b) => a - b);
}

/** Splits a clip (and what is linked to it) at each of the times; answers how many cuts were made. */
export function splitAtTimes(project, id, times, least = 0.3) {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip) return 0;
  let last = clip.start;
  let current = [id];
  let made = 0;
  const end = clipEnd(clip);
  for (const t of times) {
    if (t - last < least || end - t < least) continue;
    const right = splitAt(project, t, current);
    if (!right.length) continue;
    current = right.map((c) => c.id);
    last = t;
    made += 1;
  }
  return made;
}

/**
 * Lets the cuts of clips that follow each other fall on beats: every clip ends on the beat nearest to
 * where it ended (at least `least` seconds long, never past its source), the next one starts there.
 */
export function cutToBeats(project, ids, beats, least = 0.4) {
  const clips = project.clips.filter((c) => ids.includes(c.id));
  let changed = 0;
  for (const trackId of new Set(clips.map((c) => c.trackId))) {
    const list = clipsOfTrack(project, trackId);
    let shift = 0;
    for (const clip of list) {
      clip.start = Math.max(0, clip.start + shift);
      if (!ids.includes(clip.id)) continue;
      const end = clipEnd(clip);
      const most = clip.start + maxDurationOf(project, clip);
      const fits = beats.filter((b) => b >= clip.start + Math.max(MIN_CLIP, least) && b <= most + 1e-6);
      if (!fits.length) continue;
      const to = fits.reduce((best, b) => (Math.abs(b - end) < Math.abs(best - end) ? b : best));
      if (Math.abs(to - end) < 1e-4) continue;
      clip.duration = to - clip.start;
      if (clip.reverse) clip.in = Math.max(0, clip.out - clip.duration * clip.speed); else clip.out = clip.in + clip.duration * clip.speed;
      shift += to - end;
      changed += 1;
    }
  }
  return changed;
}

/** The look of a clip (what "copy style" takes), and how it goes onto another one. */
const LOOK = ['filter', 'filterAmount', 'adjust', 'effects', 'lut', 'lutAmount', 'fadeIn', 'fadeOut', 'animIn', 'animOut', 'animDuration', 'motion'];
const SOUND = ['volume', 'enhance', 'audioFx', 'audioFadeIn', 'audioFadeOut'];
export function copyStyle(clip) {
  const take = (keys) => JSON.parse(JSON.stringify(Object.fromEntries(keys.map((k) => [k, clip[k] ?? null]))));
  const style = { look: null, sound: null, text: null, shape: null };
  if (clip.type !== 'audio') { style.look = take(LOOK); style.look.opacity = clip.transform.opacity; }
  if (clip.type === 'audio' || clip.type === 'video') style.sound = take(SOUND);
  if (clip.text) { style.text = JSON.parse(JSON.stringify(clip.text)); delete style.text.content; }
  if (clip.shape) { const { kind, w, h, ...rest } = clip.shape; style.shape = { ...rest }; }
  return style;
}
export function pasteStyle(clip, style, what = 'look') {
  const copy = JSON.parse(JSON.stringify(style));
  if (what === 'sound') {
    if (!copy.sound || (clip.type !== 'audio' && clip.type !== 'video')) return false;
    Object.assign(clip, copy.sound);
  } else {
    if (!copy.look || clip.type === 'audio') return false;
    const { opacity, ...look } = copy.look;
    Object.assign(clip, look);
    clip.transform.opacity = opacity;
    if (copy.text && clip.text) clip.text = { ...copy.text, content: clip.text.content };
    if (copy.shape && clip.shape) Object.assign(clip.shape, copy.shape);
  }
  for (const key of ['fadeIn', 'fadeOut', 'audioFadeIn', 'audioFadeOut']) clip[key] = Math.min(clip[key], clip.duration);
  return true;
}
