// Timeline editing: adding, moving, trimming, splitting and deleting clips, tracks, gaps, snapping,
// what is on screen at a time and the transitions between neighbours. Pure: each function changes
// the project it is given (the app runs it inside one undo step) and returns what it made.
import {
  clipById, clipEnd, clipsOfTrack, fitsTrack, makeClip, maxDurationOf, mediaOf, MIN_CLIP, MAX_SPEED, MIN_SPEED, newId, trackById,
} from './project.js';
import { keysOf, scaleKeyframes, splitKeyframes, trimKeyframes } from './keyframes.js';

const EPS = 1e-6;
const overlaps = (a0, a1, b0, b1) => a0 < b1 - EPS && b0 < a1 - EPS;

/** A new track of `kind` at `index` in the list (visual tracks: index 0 is the front-most). */
export function addTrack(project, kind = 'visual', index = null) {
  const track = { id: newId('t'), kind, name: '', muted: false, hidden: false, locked: false, volume: 1 };
  const list = project.tracks;
  if (index === null) {
    // Visual tracks before audio tracks: a new visual track goes on top, a new audio track at the bottom.
    if (kind === 'visual') list.splice(0, 0, track); else list.push(track);
  } else list.splice(Math.max(0, Math.min(list.length, index)), 0, track);
  return track;
}

/** Is the span free on that track (ignoring `except` clip ids)? */
export function isFree(project, trackId, start, end, except = []) {
  return !project.clips.some((c) => c.trackId === trackId && !except.includes(c.id) && overlaps(start, end, c.start, clipEnd(c)));
}

/** A track of `kind` where [start, end) is free — the first one, else a new one. */
export function freeTrack(project, kind, start, end, { preferId = null, except = [] } = {}) {
  const prefer = preferId ? trackById(project, preferId) : null;
  if (prefer && prefer.kind === kind && !prefer.locked && isFree(project, prefer.id, start, end, except)) return prefer;
  const found = project.tracks.find((tr) => tr.kind === kind && !tr.locked && isFree(project, tr.id, start, end, except));
  if (found) return found;
  // A visual clip that does not fit goes on a new track just above the one asked for.
  const index = prefer ? project.tracks.indexOf(prefer) + (kind === 'audio' ? 1 : 0) : null;
  return addTrack(project, kind, index);
}

/** The end of the clips on one track (where the next clip goes when appended). */
export const trackEnd = (project, trackId) => clipsOfTrack(project, trackId).reduce((end, c) => Math.max(end, clipEnd(c)), 0);

/**
 * Puts a clip on the timeline. `at` = timeline time (default: the end of the track asked for, or of
 * the first track of its kind); `trackId` = the track wanted (a busy track sends it to a free one).
 */
export function placeClip(project, clip, { at = null, trackId = null } = {}) {
  const kind = clip.type === 'audio' ? 'audio' : 'visual';
  const wanted = trackId ? trackById(project, trackId) : null;
  const first = wanted && wanted.kind === kind ? wanted : project.tracks.find((tr) => tr.kind === kind) ?? addTrack(project, kind);
  clip.start = Math.max(0, at ?? trackEnd(project, first.id));
  clip.trackId = freeTrack(project, kind, clip.start, clip.start + clip.duration, { preferId: first.id }).id;
  project.clips.push(clip);
  return clip;
}

/** A clip for one media item: its whole length (pictures: `imageSeconds`). */
export function clipForMedia(media, { imageSeconds = 5 } = {}) {
  if (media.kind === 'image') return makeClip('image', { mediaId: media.id, duration: imageSeconds, in: 0, out: imageSeconds, transform: { fit: 'fit' } });
  const length = Math.max(MIN_CLIP, media.duration || 5);
  return makeClip(media.kind === 'audio' ? 'audio' : 'video', { mediaId: media.id, duration: length, in: 0, out: length });
}

/** Adds one media item to the timeline; a video with sound keeps its sound in the clip. */
export function addMedia(project, media, options = {}) {
  return placeClip(project, clipForMedia(media, options), options);
}

/** Splits a clip at timeline time `t`: the clip keeps the left part, the new one (returned) is the right part. */
export function splitClip(project, id, t) {
  const clip = clipById(project, id);
  if (!clip || t <= clip.start + MIN_CLIP / 2 || t >= clipEnd(clip) - MIN_CLIP / 2) return null;
  const left = t - clip.start;
  const right = JSON.parse(JSON.stringify(clip));
  right.id = newId('c');
  right.start = t;
  right.duration = clip.duration - left;
  right.transition = null;
  right.fadeIn = 0;
  right.audioFadeIn = 0;
  if (clip.reverse) {
    right.out = clip.out - left * clip.speed;
    clip.in = right.out;
  } else {
    right.in = clip.in + left * clip.speed;
    clip.out = right.in;
  }
  clip.duration = left;
  clip.fadeOut = 0;
  clip.audioFadeOut = 0;
  if (clip.animOut !== 'none') clip.animOut = 'none';
  right.animIn = 'none';
  if (clip.linkId) right.linkId = `${clip.linkId}-r`;
  splitKeyframes(clip, right, left);
  project.clips.push(right);
  return right;
}

/** Splits every clip under `t` (only `ids` when given, and the clips linked to them). Returns the new right parts. */
export function splitAt(project, t, ids = null) {
  const chosen = ids?.length ? withLinked(project, ids) : null;
  const under = project.clips.filter((c) => (!chosen || chosen.includes(c.id)) && !trackById(project, c.trackId)?.locked && t > c.start + EPS && t < clipEnd(c) - EPS);
  return under.map((c) => splitClip(project, c.id, t)).filter(Boolean);
}

/** The ids plus the clips linked to them (a video and its detached sound move together). */
export function withLinked(project, ids) {
  const set = new Set(ids);
  const links = new Set(project.clips.filter((c) => set.has(c.id) && c.linkId).map((c) => c.linkId));
  for (const c of project.clips) if (c.linkId && links.has(c.linkId)) set.add(c.id);
  return [...set];
}

/**
 * Trims a clip edge to timeline time `t`: 'start' moves the start and the in point, 'end' the duration.
 * Media clips cannot reach past their source. With `ripple` the clips after it on the track follow.
 */
export function trimClip(project, id, edge, t, { ripple = false } = {}) {
  const clip = clipById(project, id);
  if (!clip) return false;
  const end = clipEnd(clip);
  const neighbours = clipsOfTrack(project, clip.trackId).filter((c) => c.id !== clip.id);
  const media = mediaOf(project, clip);
  const limited = media && media.kind !== 'image';
  if (edge === 'start') {
    const prevEnd = neighbours.filter((c) => clipEnd(c) <= clip.start + EPS).reduce((m, c) => Math.max(m, clipEnd(c)), 0);
    let start = Math.max(ripple ? 0 : prevEnd, Math.min(end - MIN_CLIP, t));
    if (limited && !clip.reverse) start = Math.max(start, clip.start - clip.in / clip.speed);
    if (limited && clip.reverse) start = Math.max(start, end - (media.duration - clip.in) / clip.speed);
    const delta = start - clip.start;
    if (Math.abs(delta) < EPS) return false;
    if (clip.reverse) clip.out = Math.max(clip.in + MIN_CLIP, clip.out - delta * clip.speed); else clip.in = Math.max(0, clip.in + delta * clip.speed);
    clip.start = start;
    clip.duration = end - start;
    trimKeyframes(clip, delta);
    if (ripple) for (const c of neighbours.filter((n) => n.start >= end - EPS)) c.start = Math.max(0, c.start - delta);
  } else {
    const nextStart = neighbours.filter((c) => c.start >= end - EPS).reduce((m, c) => Math.min(m, c.start), Infinity);
    let newEnd = Math.max(clip.start + MIN_CLIP, t);
    if (!ripple) newEnd = Math.min(newEnd, nextStart);
    if (limited) newEnd = Math.min(newEnd, clip.start + (clip.reverse ? (clip.out) / clip.speed : maxDurationOf(project, clip)));
    const delta = newEnd - end;
    if (Math.abs(delta) < EPS) return false;
    clip.duration = newEnd - clip.start;
    if (clip.reverse) clip.in = Math.max(0, clip.out - clip.duration * clip.speed); else clip.out = clip.in + clip.duration * clip.speed;
    trimKeyframes(clip, 0);
    if (ripple) for (const c of neighbours.filter((n) => n.start >= end - EPS)) c.start += delta;
  }
  clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
  clip.fadeOut = Math.min(clip.fadeOut, clip.duration);
  return true;
}

/**
 * Moves clips by `dt` seconds and `trackStep` tracks (of their own kind). A clip that would land on
 * another one goes to a free track instead. Returns false when nothing moved.
 */
export function moveClips(project, ids, dt, { trackId = null } = {}) {
  const moving = withLinked(project, ids).map((id) => clipById(project, id)).filter((c) => c && !trackById(project, c.trackId)?.locked);
  if (!moving.length) return false;
  const minStart = Math.min(...moving.map((c) => c.start));
  const shift = Math.max(-minStart, dt);
  const target = trackId ? trackById(project, trackId) : null;
  const except = moving.map((c) => c.id);
  for (const clip of moving) {
    clip.start = Math.max(0, clip.start + shift);
    // Only the dragged clip changes track (its linked partner stays on its own kind of track).
    const wanted = target && ids.includes(clip.id) && fitsTrack(clip, target) ? target : trackById(project, clip.trackId);
    const kind = clip.type === 'audio' ? 'audio' : 'visual';
    clip.trackId = freeTrack(project, kind, clip.start, clipEnd(clip), { preferId: wanted?.id, except }).id;
  }
  return true;
}

/** Deletes clips (and their linked partners); with `ripple` the gaps they leave close up. */
export function deleteClips(project, ids, { ripple = false, linked = true } = {}) {
  const all = linked ? withLinked(project, ids) : ids;
  const gone = project.clips.filter((c) => all.includes(c.id) && !trackById(project, c.trackId)?.locked);
  project.clips = project.clips.filter((c) => !gone.includes(c));
  if (ripple) {
    for (const clip of gone.sort((a, b) => b.start - a.start)) {
      for (const c of project.clips) if (c.trackId === clip.trackId && c.start >= clip.start - EPS) c.start = Math.max(0, c.start - clip.duration);
    }
  }
  return gone.length;
}

/** The empty spans of a track before its last clip: [{ start, end }]. */
export function gapsOf(project, trackId) {
  const gaps = [];
  let at = 0;
  for (const c of clipsOfTrack(project, trackId)) {
    if (c.start > at + EPS) gaps.push({ start: at, end: c.start });
    at = Math.max(at, clipEnd(c));
  }
  return gaps;
}

/** Closes the gap of a track that contains time `t` (or all gaps of that track when `t` is null). */
export function closeGaps(project, trackId, t = null) {
  let closed = 0;
  for (const gap of gapsOf(project, trackId).reverse()) {
    if (t !== null && (t < gap.start || t > gap.end)) continue;
    const size = gap.end - gap.start;
    for (const c of project.clips) if (c.trackId === trackId && c.start >= gap.end - EPS) c.start -= size;
    closed += 1;
  }
  return closed;
}

/** Copies of clips, placed right after the last of them (each on a free track of its kind). */
export function duplicateClips(project, ids) {
  const source = withLinked(project, ids).map((id) => clipById(project, id)).filter(Boolean);
  if (!source.length) return [];
  const from = Math.min(...source.map((c) => c.start));
  const to = Math.max(...source.map(clipEnd));
  const links = new Map();
  return source.map((c) => {
    const copy = JSON.parse(JSON.stringify(c));
    copy.id = newId('c');
    if (c.linkId) { if (!links.has(c.linkId)) links.set(c.linkId, newId('l')); copy.linkId = links.get(c.linkId); }
    copy.start = to + (c.start - from);
    const kind = c.type === 'audio' ? 'audio' : 'visual';
    copy.trackId = freeTrack(project, kind, copy.start, clipEnd(copy), { preferId: c.trackId }).id;
    project.clips.push(copy);
    return copy;
  });
}

/** Clips copied to the clipboard, pasted with their first one at `at`. */
export function pasteClips(project, clips, at) {
  if (!clips?.length) return [];
  const from = Math.min(...clips.map((c) => c.start));
  const mediaIds = new Set(project.media.map((m) => m.id));
  const links = new Map();
  const pasted = [];
  for (const c of clips) {
    if (c.mediaId && !mediaIds.has(c.mediaId)) continue;
    const copy = JSON.parse(JSON.stringify(c));
    copy.id = newId('c');
    if (c.linkId) { if (!links.has(c.linkId)) links.set(c.linkId, newId('l')); copy.linkId = links.get(c.linkId); }
    copy.start = Math.max(0, at + (c.start - from));
    const kind = c.type === 'audio' ? 'audio' : 'visual';
    copy.trackId = freeTrack(project, kind, copy.start, clipEnd(copy), { preferId: trackById(project, c.trackId) ? c.trackId : null }).id;
    project.clips.push(copy);
    pasted.push(copy);
  }
  return pasted;
}

/** Changes a clip's speed; its length on the timeline follows (the source span stays). */
export function setSpeed(project, id, speed) {
  const clip = clipById(project, id);
  if (!clip) return false;
  const value = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Number(speed) || 1));
  if (clip.type === 'video' || clip.type === 'audio') {
    const span = clip.out - clip.in;
    const before = clip.duration;
    clip.speed = value;
    clip.duration = Math.max(MIN_CLIP, span / value);
    scaleKeyframes(clip, clip.duration / before);
    // The new length may now run into the next clip: then it moves to a free track.
    const kind = clip.type === 'audio' ? 'audio' : 'visual';
    clip.trackId = freeTrack(project, kind, clip.start, clipEnd(clip), { preferId: clip.trackId, except: [clip.id] }).id;
  } else clip.speed = value;
  return true;
}

/** A video's sound as an audio clip of its own (linked to it); the video clip goes quiet. */
export function detachAudio(project, id) {
  const clip = clipById(project, id);
  const media = clip && mediaOf(project, clip);
  if (!clip || clip.type !== 'video' || !media?.hasAudio || clip.muted) return null;
  const link = clip.linkId ?? newId('l');
  clip.linkId = link;
  const audio = makeClip('audio', {
    mediaId: clip.mediaId, in: clip.in, out: clip.out, speed: clip.speed, duration: clip.duration, volume: clip.volume, reverse: clip.reverse,
    audioFadeIn: clip.audioFadeIn, audioFadeOut: clip.audioFadeOut, enhance: clip.enhance, linkId: link, name: clip.name,
  });
  if (keysOf(clip, 'volume').length) audio.keyframes = { volume: JSON.parse(JSON.stringify(keysOf(clip, 'volume'))) };
  audio.start = clip.start;
  audio.trackId = freeTrack(project, 'audio', audio.start, clipEnd(audio)).id;
  project.clips.push(audio);
  clip.muted = true;
  return audio;
}

/** Times a moved edge may snap to: 0, the playhead, markers and the clip edges (except the moving clips). */
export function snapPoints(project, { exclude = [], playhead = null } = {}) {
  const points = new Set([0]);
  if (playhead !== null) points.add(playhead);
  for (const m of project.markers) points.add(m.time);
  for (const c of project.clips) if (!exclude.includes(c.id)) { points.add(c.start); points.add(clipEnd(c)); }
  return [...points].sort((a, b) => a - b);
}

/** The nearest snap point within `tolerance` seconds of `t`, or `t`. */
export function snap(t, points, tolerance) {
  let best = t;
  let distance = tolerance;
  for (const p of points) {
    const d = Math.abs(p - t);
    if (d <= distance) { distance = d; best = p; }
  }
  return best;
}

/** Tracks that hold nothing go (at least one track of each kind stays). */
export function removeEmptyTracks(project) {
  const used = new Set(project.clips.map((c) => c.trackId));
  for (const kind of ['visual', 'audio']) {
    const tracks = project.tracks.filter((tr) => tr.kind === kind);
    const empty = tracks.filter((tr) => !used.has(tr.id));
    const keep = empty.length === tracks.length ? empty[empty.length - 1] : null;
    project.tracks = project.tracks.filter((tr) => tr.kind !== kind || used.has(tr.id) || tr === keep);
  }
}

/**
 * The previous clip a clip's transition blends from: the clip on the same track that ends where it
 * starts (within one frame). Null when the clip has no neighbour there.
 */
export function transitionPartner(project, clip, fps = project.fps) {
  if (!clip.transition) return null;
  const tolerance = 1.5 / fps;
  return project.clips.find((c) => c.trackId === clip.trackId && c.id !== clip.id && Math.abs(clipEnd(c) - clip.start) <= tolerance) ?? null;
}

/** The span a transition covers: centred on the cut, never longer than half of either clip. */
export function transitionSpan(prev, clip) {
  const d = Math.min(clip.transition.duration, prev.duration / 2 + clip.duration / 2, prev.duration, clip.duration);
  return { from: clip.start - d / 2, to: clip.start + d / 2, duration: d };
}

/**
 * What a visual track shows at time `t`: { clip, partner?, progress? } — `partner` is the outgoing
 * clip while a transition runs (progress 0 → 1 from it to `clip`).
 */
export function trackFrame(project, track, t) {
  const clips = clipsOfTrack(project, track.id);
  for (const clip of clips) {
    if (!clip.transition) continue;
    const prev = transitionPartner(project, clip);
    if (!prev) continue;
    const span = transitionSpan(prev, clip);
    if (t >= span.from && t < span.to) return { clip, partner: prev, progress: (t - span.from) / span.duration };
  }
  const clip = clips.find((c) => t >= c.start - EPS && t < clipEnd(c) - EPS);
  return clip ? { clip } : null;
}

/** Everything visible at `t`, back to front: [{ track, clip, partner?, progress? }]. */
export function frameAt(project, t) {
  const out = [];
  if (!project) return out; // a tab being closed
  const visual = project.tracks.filter((tr) => tr.kind === 'visual' && !tr.hidden);
  for (let i = visual.length - 1; i >= 0; i -= 1) {
    const hit = trackFrame(project, visual[i], t);
    if (hit) out.push({ track: visual[i], ...hit });
  }
  return out;
}

/** The clips that sound at `t` (not muted, on tracks not muted). */
export function soundingAt(project, t) {
  return project.clips.filter((c) => (c.type === 'audio' || c.type === 'video') && !c.muted && !trackById(project, c.trackId)?.muted && t >= c.start && t < clipEnd(c));
}

/** Adds a marker (returns it); markers stay sorted by time. */
export function addMarker(project, time, label = '') {
  const marker = { id: newId('m'), time: Math.max(0, time), label, color: '#f5a623' };
  project.markers.push(marker);
  project.markers.sort((a, b) => a.time - b.time);
  return marker;
}

/** Fade lengths kept inside the clip (in + out never longer than the clip). */
export function clampFades(clip) {
  for (const [a, b] of [['fadeIn', 'fadeOut'], ['audioFadeIn', 'audioFadeOut']]) {
    clip[a] = Math.max(0, Math.min(clip.duration, Number(clip[a]) || 0));
    clip[b] = Math.max(0, Math.min(clip.duration - clip[a], Number(clip[b]) || 0));
  }
}

/** The clips that cover time `t` on unlocked tracks, front-most first. */
export function clipsAt(project, t) {
  const order = new Map(project.tracks.map((tr, i) => [tr.id, i]));
  return project.clips.filter((c) => t >= c.start && t < clipEnd(c)).sort((a, b) => order.get(a.trackId) - order.get(b.trackId));
}
