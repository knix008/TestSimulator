// Automatic video: a finished project from a handful of media, in a style, at a length, with music.
// Pure (no DOM): the same media and choices always give the same clips (ids aside).
//
//   - Videos give segments spread evenly over the file (the first and last 5 % are skipped).
//   - Pictures show for a few seconds each, with a slow camera move.
//   - With music every cut falls on its beat grid (the grid of 120 BPM without music).
//   - The style picks the shot length, the transitions and the title: lively (short cuts on the
//     beat), calm (long shots, cross fades), story (a title card, the clips, an end card).
//   - The music is laid to the length (looped on whole bars when the piece is shorter) and fades out.
import { createProject, makeClip, MIN_CLIP, newId } from './project.js';
import { backgroundById, MUSIC } from './presets.js';

export const AUTO_STYLES = [
  { id: 'lively', icon: 'fxPulse' },
  { id: 'calm', icon: 'trCross' },
  { id: 'story', icon: 'textTitle' },
];
/** Target lengths in seconds; 0 = as long as the media need. */
export const AUTO_LENGTHS = [15, 30, 60, 0];
/** The part of each video left out at the start and at the end. */
export const EDGE_SKIP = 0.05;

const STYLE = {
  lively: { shot: 1.2, image: 1.6, group: 2, titleSeconds: 2.5, fadeIn: 0.3, fadeOut: 0.6, transitions: ['zoomIn', 'flash', 'glitch'], every: 3, transitionSeconds: 0.4, motion: ['zoomIn', 'zoomOut'] },
  calm: { shot: 4.5, image: 4, group: 4, titleSeconds: 3.5, fadeIn: 1, fadeOut: 1.5, transitions: ['crossfade'], every: 1, transitionSeconds: 1.2, motion: ['kenBurns', 'panRight', 'panLeft'] },
  story: { shot: 3, image: 3, group: 2, titleSeconds: 3, fadeIn: 0.8, fadeOut: 1, transitions: ['crossfade'], every: 1, transitionSeconds: 0.8, motion: ['zoomIn', 'panRight', 'kenBurns'] },
};
const CARD_SECONDS = 3;
const NO_MUSIC_BPM = 120;
const EPS = 1e-6;

/** The beat (seconds) of a music preset, or of the plain grid without music. */
export function beatOf(musicId) {
  const def = MUSIC.find((m) => m.id === musicId);
  return 60 / (def?.bpm ?? NO_MUSIC_BPM);
}

/** A length in whole groups of `group` beats (at least one group). */
const beats = (seconds, beat, group = 1) => Math.max(1, Math.round(seconds / (beat * group))) * group * beat;
const floorTo = (seconds, beat) => Math.floor(seconds / beat + EPS) * beat;

/** The span of a video that may be used: [from, to] in source seconds. */
export function usableSpan(media) {
  const d = Math.max(0, Number(media.duration) || 0);
  return { from: d * EDGE_SKIP, to: d * (1 - EDGE_SKIP) };
}

/** The media an automatic video can show: videos with a length and pictures. */
export const composableMedia = (media) => media.filter((m) => (m.kind === 'video' && m.duration > MIN_CLIP) || m.kind === 'image');

/**
 * The plan of shots: [{ media, duration }] in order. `bodyLength` null: every media item gets its
 * share (fit everything); else the shots fill exactly `bodyLength` seconds.
 */
export function planShots(media, { style = 'lively', beat, bodyLength = null }) {
  const s = STYLE[style] ?? STYLE.lively;
  const shot = beats(s.shot, beat, s.group);
  const imageShot = beats(s.image, beat, s.group);
  // The longest shot a media item can give (on the grid when it can).
  const longest = (m) => {
    if (m.kind === 'image') return Infinity;
    const span = usableSpan(m);
    return span.to - span.from;
  };
  const wanted = (m) => {
    const own = m.kind === 'image' ? imageShot : shot;
    const max = longest(m);
    if (own <= max + EPS) return own;
    const grid = floorTo(max, beat);
    return grid >= beat - EPS ? grid : max;
  };
  const items = composableMedia(media).filter((m) => wanted(m) >= MIN_CLIP);
  if (!items.length) return [];
  const plan = [];
  if (bodyLength === null) {
    // Fit everything: each video a share of its length (one shot in every two and a half), each picture once.
    const picks = items.map((m) => {
      if (m.kind === 'image') return 1;
      const max = longest(m);
      return Math.max(1, Math.min(Math.floor(max / wanted(m) + EPS), Math.round(max / (wanted(m) * 2.5))));
    });
    const left = [...picks];
    while (left.some((n) => n > 0)) {
      items.forEach((m, i) => { if (left[i] > 0) { plan.push({ media: m, duration: wanted(m) }); left[i] -= 1; } });
    }
    return plan;
  }
  // A set length: the media take turns until it is full; the last shot ends exactly at the end.
  let t = 0;
  let i = 0;
  let guard = 0;
  while (bodyLength - t > EPS && guard < 10000) {
    guard += 1;
    const m = items[i % items.length];
    i += 1;
    const remaining = bodyLength - t;
    let d = wanted(m);
    // What would be left after this shot, when shorter than most of a shot, is taken by it.
    if (remaining - d < Math.max(MIN_CLIP, Math.min(shot, imageShot) * 0.75)) d = remaining;
    if (d > longest(m) + EPS) {
      // This video is too short for the end: a picture or a longer video takes it.
      const other = items.find((x) => longest(x) >= remaining - EPS);
      if (other) { plan.push({ media: other, duration: remaining }); t = bodyLength; break; }
      d = Math.min(d, longest(m));
    }
    plan.push({ media: m, duration: d });
    t += d;
  }
  return plan;
}

/**
 * A new project made of `media` (the project's media records). Options: style ('lively', 'calm',
 * 'story'), length (seconds, 0 = fit everything), musicId (a MUSIC id or null), name, aspect, fps,
 * title (the title text), endText (the end card of a story), language ('ko' or 'en').
 */
export function autoCompose(media, {
  style = 'lively', length = 30, musicId = null, name = '', aspect = '16:9', fps = 30, title = '', endText = '', language = 'en',
} = {}) {
  const s = STYLE[style] ?? STYLE.lively;
  const kind = STYLE[style] ? style : 'lively';
  const music = MUSIC.find((m) => m.id === musicId) ?? null;
  const beat = beatOf(music?.id);
  const p = createProject({ name, aspect, fps });
  const main = p.tracks.find((tr) => tr.kind === 'visual');
  const audio = p.tracks.find((tr) => tr.kind === 'audio');
  const front = { id: newId('t'), kind: 'visual', name: '', muted: false, hidden: false, locked: false, volume: 1 };
  p.tracks.unshift(front);

  const story = kind === 'story';
  const titleCard = story ? Math.ceil(CARD_SECONDS / (4 * beat) - EPS) * 4 * beat : 0;
  let total = length > 0 ? length : null;
  let bodyLength = null;
  if (total !== null) {
    // A story keeps room for its end card; the body ends on the grid.
    const bodyEnd = story ? Math.max(titleCard + beat, floorTo(total - CARD_SECONDS, beat)) : total;
    bodyLength = Math.max(beat, bodyEnd - titleCard);
  }
  const plan = planShots(media, { style: kind, beat, bodyLength });
  if (!plan.length) return null;
  const bodyEnd = titleCard + plan.reduce((sum, x) => sum + x.duration, 0);
  if (total === null) total = story ? bodyEnd + CARD_SECONDS : bodyEnd;
  total = Math.max(total, bodyEnd);

  // Each video's shots spread evenly over its usable span.
  const counts = new Map();
  for (const shot of plan) if (shot.media.kind === 'video') counts.set(shot.media.id, (counts.get(shot.media.id) ?? 0) + 1);
  const seen = new Map();
  const used = new Map();
  const visual = [];
  const put = (clip, track = main) => { clip.trackId = track.id; p.clips.push(clip); return clip; };

  if (story) {
    const bg = backgroundById('aurora') ?? backgroundById('gradient0');
    visual.push(put(makeClip('background', { start: 0, duration: titleCard, generator: { ...bg.generator }, name: title })));
  }
  let at = titleCard;
  let cut = 0;
  for (const shot of plan) {
    const m = shot.media;
    used.set(m.id, m);
    let clip;
    if (m.kind === 'video') {
      const span = usableSpan(m);
      const k = counts.get(m.id);
      const j = seen.get(m.id) ?? 0;
      seen.set(m.id, j + 1);
      const free = Math.max(0, span.to - span.from - shot.duration);
      const from = Math.max(0, span.from + free * (k === 1 ? 0.5 : j / (k - 1)));
      clip = makeClip('video', { mediaId: m.id, in: from, out: Math.min(m.duration, from + shot.duration), duration: shot.duration, name: m.name, volume: music ? 0.2 : 1, transform: { fit: 'fill' } });
    } else {
      clip = makeClip('image', { mediaId: m.id, in: 0, out: shot.duration, duration: shot.duration, name: m.name, motion: s.motion[cut % s.motion.length], transform: { fit: 'fill' } });
    }
    clip.start = at;
    // Transitions that suit the style, on every n-th cut (never on the first shot of a plain video).
    if (visual.length && (cut % s.every === 0 || story)) {
      const kindOf = story && cut === 0 ? 'fadeBlack' : s.transitions[Math.floor(cut / s.every) % s.transitions.length];
      clip.transition = { kind: kindOf, duration: Math.min(s.transitionSeconds, beat * 2) };
    }
    visual.push(put(clip));
    at += shot.duration;
    cut += 1;
  }
  if (story) {
    const bg = backgroundById('aurora') ?? backgroundById('gradient0');
    const card = put(makeClip('background', { start: at, duration: Math.max(MIN_CLIP, total - at), generator: { ...bg.generator }, name: endText }));
    card.transition = { kind: 'fadeBlack', duration: 1 };
    visual.push(card);
    if (endText) put(makeClip('text', { start: at, duration: card.duration, name: endText, text: { content: endText, size: 96, weight: 700 }, animIn: 'fade', animOut: 'fade' }), front);
  }
  // The title: over the first shots, or on the title card of a story.
  if (title) {
    const d = story ? titleCard : Math.min(total, beats(s.titleSeconds, beat));
    put(makeClip('text', {
      start: 0, duration: d, name: title, text: { content: title, size: kind === 'lively' ? 132 : 112, weight: 800, letterSpacing: kind === 'calm' ? 4 : 0 },
      animIn: kind === 'lively' ? 'pop' : 'fade', animOut: 'fade', animDuration: Math.min(0.6, d / 3),
    }), front);
  }
  // Fades at the start and at the end of the picture.
  const first = visual[0];
  const last = visual[visual.length - 1];
  first.fadeIn = Math.min(s.fadeIn, first.duration / 2);
  last.fadeOut = Math.min(s.fadeOut, last.duration / 2);
  for (const c of visual) if (c.type === 'video') { c.audioFadeIn = c === first ? first.fadeIn : 0; c.audioFadeOut = c === last ? last.fadeOut : 0; }

  // The media the clips use, then the music laid to the length.
  p.media = [...used.values()].map((m) => ({ ...m }));
  if (music) {
    const item = { id: newId('m'), kind: 'audio', name: language === 'ko' ? music.ko : music.en, path: null, webId: null, duration: music.seconds, width: 0, height: 0, hasAudio: true, size: 0, thumb: null, generated: `music:${music.id}`, recorded: false };
    p.media.push(item);
    // A piece shorter than the video repeats on whole bars, so the beat goes on across the joins.
    const loop = total <= music.seconds + EPS ? music.seconds : Math.max(4 * beat, floorTo(music.seconds, 4 * beat));
    const pieces = [];
    for (let start = 0; total - start > EPS; start += loop) {
      const d = Math.min(loop, total - start);
      if (d < MIN_CLIP) { pieces[pieces.length - 1].duration += d; pieces[pieces.length - 1].out += d; break; }
      pieces.push(put(makeClip('audio', { mediaId: item.id, start, duration: d, in: 0, out: d, name: item.name, volume: kind === 'calm' ? 0.5 : 0.65 }), audio));
    }
    const end = pieces[pieces.length - 1];
    end.audioFadeOut = Math.min(2, end.duration / 2);
    pieces[0].audioFadeIn = Math.min(0.3, pieces[0].duration / 2);
  }
  return p;
}
