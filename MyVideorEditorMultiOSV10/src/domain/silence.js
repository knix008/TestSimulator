// Silence removal: finds the quiet stretches of a clip's sound and cuts them out of the timeline.
// Pure functions: the sound comes in as planar Float32 channels, the cuts go out as timeline ranges.

import { clipById, clipEnd } from './project.js';
import { deleteClips, splitAt } from './timeline.js';

export const SILENCE_DEFAULTS = Object.freeze({ threshold: -40, minDuration: 0.6, padding: 0.12, window: 0.02 });

/** Loudness per window in dBFS (RMS over all channels). Returns { db: Float32Array, hop } with `hop` seconds per value. */
export function loudness(channels, rate, window = SILENCE_DEFAULTS.window) {
  const size = Math.max(1, Math.round(rate * window));
  const frames = channels.length ? Math.min(...channels.map((c) => c.length)) : 0;
  const count = Math.ceil(frames / size);
  const db = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const from = i * size;
    const to = Math.min(frames, from + size);
    let sum = 0;
    for (const ch of channels) for (let j = from; j < to; j += 1) sum += ch[j] * ch[j];
    const rms = Math.sqrt(sum / Math.max(1, (to - from) * channels.length));
    db[i] = rms > 1e-9 ? 20 * Math.log10(rms) : -180;
  }
  return { db, hop: size / rate };
}

/**
 * The silent ranges of a loudness curve, in source seconds: stretches below `threshold` dB that last at least
 * `minDuration`, shrunk by `padding` on each side so the words keep a little breath.
 */
export function findSilences({ db, hop }, { threshold = SILENCE_DEFAULTS.threshold, minDuration = SILENCE_DEFAULTS.minDuration, padding = SILENCE_DEFAULTS.padding } = {}) {
  const out = [];
  const total = db.length * hop;
  let start = -1;
  const close = (end) => {
    const from = start === 0 ? 0 : start * hop + padding;
    const to = end >= db.length ? total : end * hop - padding;
    if ((end - start) * hop >= minDuration && to - from > 0.05) out.push({ start: from, end: to });
  };
  for (let i = 0; i < db.length; i += 1) {
    if (db[i] < threshold) { if (start < 0) start = i; } else if (start >= 0) { close(i); start = -1; }
  }
  if (start >= 0) close(db.length);
  return out;
}

/** Maps source-time silences into timeline ranges of a clip (clipped to the part the clip plays). */
export function silencesOnTimeline(clip, silences) {
  const ranges = [];
  for (const s of silences) {
    let a;
    let b;
    if (clip.reverse) {
      a = clip.start + (clip.out - s.end) / clip.speed;
      b = clip.start + (clip.out - s.start) / clip.speed;
    } else {
      a = clip.start + (s.start - clip.in) / clip.speed;
      b = clip.start + (s.end - clip.in) / clip.speed;
    }
    a = Math.max(a, clip.start);
    b = Math.min(b, clipEnd(clip));
    if (b - a > 0.05) ranges.push({ start: a, end: b });
  }
  return ranges.sort((x, y) => x.start - y.start);
}

/**
 * Cuts timeline ranges out of a clip (and the clips linked to it), closing each hole so what follows on the
 * track moves up. Works from the last range back so earlier times stay valid. Returns the seconds removed.
 */
export function removeRanges(project, clipId, ranges) {
  const clip = clipById(project, clipId);
  if (!clip) return 0;
  let removed = 0;
  const linked = clip.linkId;
  const owners = () => project.clips.filter((c) => c.id === clipId || (linked && c.linkId === linked)).map((c) => c.id);
  for (const r of [...ranges].sort((x, y) => y.start - x.start)) {
    splitAt(project, r.end, owners());
    const middle = splitAt(project, r.start, owners()).filter((c) => clipEnd(c) <= r.end + 1e-6);
    if (!middle.length) continue;
    deleteClips(project, middle.map((c) => c.id), { ripple: true, linked: false });
    removed += r.end - r.start;
  }
  return removed;
}
