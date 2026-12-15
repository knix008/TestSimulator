// The video project: canvas size and frame rate, the media it uses, its tracks and their clips,
// markers. Pure data (JSON) and pure functions — no DOM. Times are seconds on the timeline.
import { normalizeKeyframes } from './keyframes.js';
import { normalizeCredit } from './credits.js';
import { normalizeLuts } from './lut.js';
import { normalizeSound } from '../media/soundfx.js';
//
//   project = { id, name, width, height, fps, aspect, background, media: [], tracks: [], clips: [], markers: [], luts: [], brand? }
//   media   = { id, kind: 'video'|'audio'|'image', name, path?|webId?, duration, width, height, hasAudio, size, thumb?, generated? }
//   track   = { id, kind: 'visual'|'audio', name, muted, hidden, locked, volume }
//   clip    = { id, trackId, type, start, duration, ... }  (see CLIP_DEFAULTS)

export const FORMAT = 'myvideoeditor';
export const FORMAT_VERSION = 1;
export const PROJECT_EXT = 'myvideo';
export const PACKAGE_EXT = 'myvideoz';

/** Canvas sizes for each aspect ratio (the long side 1920, as most videos are made). */
export const ASPECTS = {
  '16:9': { width: 1920, height: 1080, icon: 'aspectWide' },
  '9:16': { width: 1080, height: 1920, icon: 'aspectTall' },
  '1:1': { width: 1080, height: 1080, icon: 'aspectSquare' },
  '4:5': { width: 1080, height: 1350, icon: 'aspectPortrait' },
  '4:3': { width: 1440, height: 1080, icon: 'aspectClassic' },
  '21:9': { width: 2560, height: 1080, icon: 'aspectCinema' },
  '2:3': { width: 1080, height: 1620, icon: 'aspectPhoto' },
};
export const ASPECT_IDS = Object.keys(ASPECTS);
export const FRAME_RATES = [24, 25, 30, 50, 60];
export const CLIP_TYPES = ['video', 'image', 'audio', 'text', 'shape', 'sticker', 'background', 'caption'];
/** Clip types drawn on the picture (everything but sound). */
export const VISUAL_TYPES = new Set(['video', 'image', 'text', 'shape', 'sticker', 'background', 'caption']);
export const MIN_CLIP = 0.1;
export const MAX_SPEED = 100;
export const MIN_SPEED = 0.1;

let counter = 0;
/** A new id: short, unique within the run and across runs. */
export function newId(prefix = 'c') {
  counter = (counter + 1) % 1679616;
  return `${prefix}${Date.now().toString(36).slice(-6)}${counter.toString(36).padStart(4, '0')}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
}

export class FormatError extends Error {
  constructor(code, detail = '') {
    super(detail || code);
    this.code = code;
  }
}

export const DEFAULT_TRANSFORM = Object.freeze({ x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false, fit: 'fit', crop: Object.freeze({ l: 0, t: 0, r: 0, b: 0 }) });
/** Colour adjustments (all 0 = unchanged; ranges −100…100 unless noted). */
export const DEFAULT_ADJUST = Object.freeze({ brightness: 0, contrast: 0, saturation: 0, exposure: 0, temperature: 0, tint: 0, hue: 0, highlights: 0, shadows: 0, vignette: 0, grain: 0, sharpen: 0, fade: 0 });
export const DEFAULT_TEXT = Object.freeze({
  content: '', font: '', size: 96, weight: 700, italic: false, underline: false, color: '#ffffff', align: 'center', lineHeight: 1.2, letterSpacing: 0,
  stroke: '', strokeWidth: 0, shadow: true, shadowColor: 'rgba(0,0,0,0.55)', box: '', boxPadding: 0.4, boxRadius: 0.25, boxOpacity: 1, width: 0.86, style: 'plain', upper: false,
});

/** Everything a clip may carry, with the values a new clip gets. */
export const CLIP_DEFAULTS = Object.freeze({
  name: '', mediaId: null, in: 0, out: 0, speed: 1, volume: 1, muted: false, fadeIn: 0, fadeOut: 0, audioFadeIn: 0, audioFadeOut: 0,
  transform: DEFAULT_TRANSFORM, adjust: DEFAULT_ADJUST, filter: 'none', filterAmount: 1, effects: [], chroma: null,
  transition: null, animIn: 'none', animOut: 'none', animDuration: 0.5, motion: 'none', text: null, shape: null, sticker: null, generator: null,
  enhance: false, reverse: false, color: '', linkId: null, locked: false,
  // Background removal (person cut-out, render/mask.js): the masks are made by the AI pack and cached.
  removeBg: false,
  // A colour table of the project (luts[].id), the view into a 360° video, sound effects (media/soundfx.js).
  lut: '', lutAmount: 1, sphere: null, audioFx: null,
});
/** The view into a 360° picture: where it looks (degrees), how wide, flat or as a little planet. */
export const DEFAULT_SPHERE = Object.freeze({ yaw: 0, pitch: 0, roll: 0, fov: 90, mode: 'flat' });

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const num = (value, fallback, min = -Infinity, max = Infinity) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const str = (value, fallback = '') => (typeof value === 'string' ? value : fallback);
const bool = (value, fallback = false) => (typeof value === 'boolean' ? value : fallback);

/** A new, empty project. */
export function createProject({ name = '', aspect = '16:9', fps = 30, background = '#000000' } = {}) {
  const size = ASPECTS[aspect] ?? ASPECTS['16:9'];
  return {
    id: newId('p'),
    name,
    aspect: ASPECTS[aspect] ? aspect : '16:9',
    width: size.width,
    height: size.height,
    fps: FRAME_RATES.includes(Number(fps)) ? Number(fps) : 30,
    background,
    media: [],
    tracks: [
      { id: newId('t'), kind: 'visual', name: '', muted: false, hidden: false, locked: false, volume: 1 },
      { id: newId('t'), kind: 'audio', name: '', muted: false, hidden: false, locked: false, volume: 1 },
    ],
    clips: [],
    markers: [],
    luts: [],
    created: Date.now(),
  };
}

/** A clip of `type` with every field filled (`fields` win). */
export function makeClip(type, fields = {}) {
  const clip = { id: newId('c'), type, trackId: null, start: 0, duration: 5, ...clone(CLIP_DEFAULTS), ...clone(fields) };
  clip.transform = { ...clone(DEFAULT_TRANSFORM), ...(fields.transform ?? {}) };
  clip.transform.crop = { ...DEFAULT_TRANSFORM.crop, ...(fields.transform?.crop ?? {}) };
  clip.adjust = { ...DEFAULT_ADJUST, ...(fields.adjust ?? {}) };
  if (type === 'text' || type === 'caption') clip.text = { ...DEFAULT_TEXT, ...(type === 'caption' ? { size: 56, weight: 600, box: '#000000', boxOpacity: 0.6, shadow: false, style: 'caption' } : {}), ...(fields.text ?? {}) };
  return clip;
}

function normalizeTransform(raw = {}) {
  const t = { ...DEFAULT_TRANSFORM, ...(raw && typeof raw === 'object' ? raw : {}) };
  return {
    x: num(t.x, 0.5, -2, 3), y: num(t.y, 0.5, -2, 3), scale: num(t.scale, 1, 0.02, 20), rotation: num(t.rotation, 0, -3600, 3600), opacity: num(t.opacity, 1, 0, 1),
    flipH: bool(t.flipH), flipV: bool(t.flipV), fit: ['fit', 'fill', 'stretch'].includes(t.fit) ? t.fit : 'fit',
    crop: Object.fromEntries(['l', 't', 'r', 'b'].map((k) => [k, num(t.crop?.[k], 0, 0, 0.45)])),
  };
}

function normalizeClip(raw, trackIds, mediaIds, lutIds) {
  if (!raw || typeof raw !== 'object' || !CLIP_TYPES.includes(raw.type)) return null;
  const clip = makeClip(raw.type, { ...raw, id: str(raw.id) || newId('c') });
  clip.id = str(raw.id) || newId('c');
  clip.trackId = trackIds.has(raw.trackId) ? raw.trackId : null;
  clip.start = num(raw.start, 0, 0, 86400);
  clip.duration = num(raw.duration, 5, MIN_CLIP, 86400);
  clip.speed = num(raw.speed, 1, MIN_SPEED, MAX_SPEED);
  clip.in = num(raw.in, 0, 0, 86400);
  clip.out = num(raw.out, clip.in + clip.duration * clip.speed, clip.in, 86400);
  clip.volume = num(raw.volume, 1, 0, 4);
  for (const key of ['fadeIn', 'fadeOut', 'audioFadeIn', 'audioFadeOut']) clip[key] = num(raw[key], 0, 0, clip.duration);
  clip.animDuration = num(raw.animDuration, 0.5, 0.1, 5);
  clip.muted = bool(raw.muted);
  clip.enhance = bool(raw.enhance);
  clip.removeBg = (clip.type === 'video' || clip.type === 'image') && bool(raw.removeBg);
  clip.reverse = bool(raw.reverse);
  clip.locked = bool(raw.locked);
  clip.name = str(raw.name);
  clip.filter = str(raw.filter, 'none') || 'none';
  clip.filterAmount = num(raw.filterAmount, 1, 0, 1);
  clip.transform = normalizeTransform(raw.transform);
  clip.adjust = Object.fromEntries(Object.keys(DEFAULT_ADJUST).map((k) => [k, num(raw.adjust?.[k], 0, -100, 100)]));
  clip.effects = Array.isArray(raw.effects) ? raw.effects.filter((e) => e && typeof e.id === 'string').map((e) => ({ id: e.id, amount: num(e.amount, 0.5, 0, 1) })).slice(0, 8) : [];
  clip.chroma = raw.chroma && typeof raw.chroma === 'object' ? { color: str(raw.chroma.color, '#00ff00'), similarity: num(raw.chroma.similarity, 0.4, 0, 1), smoothness: num(raw.chroma.smoothness, 0.1, 0, 1), spill: num(raw.chroma.spill, 0.3, 0, 1) } : null;
  clip.transition = raw.transition && typeof raw.transition.kind === 'string' ? { kind: raw.transition.kind, duration: num(raw.transition.duration, 1, 0.1, 5) } : null;
  clip.mediaId = raw.mediaId && mediaIds.has(raw.mediaId) ? raw.mediaId : null;
  if ((clip.type === 'video' || clip.type === 'audio' || clip.type === 'image') && !clip.mediaId) return null;
  clip.lut = lutIds.has(raw.lut) ? raw.lut : '';
  clip.lutAmount = num(raw.lutAmount, 1, 0, 1);
  clip.audioFx = normalizeSound(raw.audioFx);
  const s = raw.sphere;
  clip.sphere = s && typeof s === 'object' && (clip.type === 'video' || clip.type === 'image') ? { yaw: num(s.yaw, 0, -720, 720), pitch: num(s.pitch, 0, -90, 90), roll: num(s.roll, 0, -180, 180), fov: num(s.fov, 90, 30, 150), mode: s.mode === 'planet' ? 'planet' : 'flat' } : null;
  const keyframes = normalizeKeyframes(raw.keyframes);
  if (keyframes) clip.keyframes = keyframes; else delete clip.keyframes;
  if (clip.text) clip.text = { ...DEFAULT_TEXT, ...clip.text, content: str(clip.text.content), size: num(clip.text.size, 96, 6, 600), width: num(clip.text.width, 0.86, 0.05, 1.5) };
  return clip;
}

/** Repairs anything read from a file: fills gaps, drops what cannot be used, re-links clips to tracks. */
export function normalizeProject(raw) {
  if (!raw || typeof raw !== 'object') throw new FormatError('format.notProject');
  const base = createProject({ aspect: ASPECTS[raw.aspect] ? raw.aspect : '16:9' });
  const p = {
    ...base,
    id: str(raw.id) || base.id,
    name: str(raw.name),
    aspect: ASPECTS[raw.aspect] ? raw.aspect : 'custom',
    width: Math.round(num(raw.width, base.width, 16, 7680) / 2) * 2,
    height: Math.round(num(raw.height, base.height, 16, 7680) / 2) * 2,
    fps: FRAME_RATES.includes(Number(raw.fps)) ? Number(raw.fps) : 30,
    background: /^#[0-9a-f]{6}$/i.test(raw.background ?? '') ? raw.background : '#000000',
    created: num(raw.created, Date.now()),
  };
  if (p.aspect === 'custom') {
    const match = ASPECT_IDS.find((id) => ASPECTS[id].width === p.width && ASPECTS[id].height === p.height);
    if (match) p.aspect = match;
  }
  p.media = (Array.isArray(raw.media) ? raw.media : []).filter((m) => m && typeof m.id === 'string' && ['video', 'audio', 'image'].includes(m.kind)).map((m) => ({
    id: m.id, kind: m.kind, name: str(m.name, m.id), path: str(m.path) || null, webId: str(m.webId) || null, duration: num(m.duration, m.kind === 'image' ? 5 : 0, 0, 86400),
    width: num(m.width, 0, 0, 16384), height: num(m.height, 0, 0, 16384), hasAudio: bool(m.hasAudio, m.kind !== 'image'), size: num(m.size, 0, 0), thumb: str(m.thumb) || null,
    generated: str(m.generated) || null, recorded: bool(m.recorded), credit: normalizeCredit(m.credit),
  }));
  const seenMedia = new Set();
  p.media = p.media.filter((m) => (seenMedia.has(m.id) ? false : seenMedia.add(m.id)));
  p.tracks = (Array.isArray(raw.tracks) ? raw.tracks : []).filter((tr) => tr && typeof tr.id === 'string').map((tr) => ({
    id: tr.id, kind: tr.kind === 'audio' ? 'audio' : 'visual', name: str(tr.name), muted: bool(tr.muted), hidden: bool(tr.hidden), locked: bool(tr.locked), volume: num(tr.volume, 1, 0, 2),
  }));
  if (!p.tracks.some((tr) => tr.kind === 'visual')) p.tracks.unshift(base.tracks[0]);
  if (!p.tracks.some((tr) => tr.kind === 'audio')) p.tracks.push(base.tracks[1]);
  p.luts = normalizeLuts(raw.luts);
  const lutIds = new Set(p.luts.map((l) => l.id));
  const trackIds = new Set(p.tracks.map((tr) => tr.id));
  const mediaIds = new Set(p.media.map((m) => m.id));
  const seenClips = new Set();
  p.clips = (Array.isArray(raw.clips) ? raw.clips : []).map((c) => normalizeClip(c, trackIds, mediaIds, lutIds)).filter((c) => {
    if (!c || seenClips.has(c.id)) return false;
    seenClips.add(c.id);
    return true;
  });
  // A clip on a missing track, or on a track of the wrong kind, goes to the first track of its kind.
  for (const clip of p.clips) {
    const track = p.tracks.find((tr) => tr.id === clip.trackId);
    const kind = clip.type === 'audio' ? 'audio' : 'visual';
    if (!track || track.kind !== kind) clip.trackId = p.tracks.find((tr) => tr.kind === kind).id;
  }
  p.markers = (Array.isArray(raw.markers) ? raw.markers : []).filter((m) => m && Number.isFinite(Number(m.time))).map((m) => ({ id: str(m.id) || newId('m'), time: num(m.time, 0, 0), label: str(m.label), color: /^#[0-9a-f]{6}$/i.test(m.color ?? '') ? m.color : '#f5a623' }));
  return p;
}

/** The file text of a project (`.myvideo`). */
export function serializeProject(project, { kind = 'project' } = {}) {
  return `${JSON.stringify({ format: FORMAT, version: FORMAT_VERSION, kind, saved: new Date().toISOString(), project }, null, 1)}\n`;
}

/** A project from file text. */
export function parseProjectText(text) {
  let data;
  try {
    data = JSON.parse(String(text ?? '').replace(/^﻿/, ''));
  } catch {
    throw new FormatError('format.notJson');
  }
  if (data?.format === FORMAT) {
    if (Number(data.version) > FORMAT_VERSION) throw new FormatError('format.newer');
    return { project: normalizeProject(data.project), kind: data.kind === 'template' ? 'template' : 'project' };
  }
  if (data && Array.isArray(data.clips) && Array.isArray(data.tracks)) return { project: normalizeProject(data), kind: 'project' };
  throw new FormatError('format.notProject');
}

// ───────────────────────── lookups

export const clipEnd = (clip) => clip.start + clip.duration;
export const trackOf = (project, clip) => project.tracks.find((tr) => tr.id === clip.trackId) ?? null;
export const mediaOf = (project, clip) => (clip.mediaId ? project.media.find((m) => m.id === clip.mediaId) ?? null : null);
export const clipById = (project, id) => project.clips.find((c) => c.id === id) ?? null;
export const trackById = (project, id) => project.tracks.find((tr) => tr.id === id) ?? null;
export const clipsOfTrack = (project, trackId) => project.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
export const isVisual = (clip) => VISUAL_TYPES.has(clip.type);
export const hasSound = (project, clip) => clip.type === 'audio' || (clip.type === 'video' && Boolean(mediaOf(project, clip)?.hasAudio));
/** Can a clip of this type sit on this track? */
export const fitsTrack = (clip, track) => (clip.type === 'audio' ? track.kind === 'audio' : track.kind === 'visual');

/** The project's length: the end of its last clip. */
export function projectDuration(project) {
  return project.clips.reduce((end, clip) => Math.max(end, clipEnd(clip)), 0);
}

/** Where in its source a clip is at timeline time `t` (seconds in the media). */
export function sourceTime(clip, t) {
  const local = Math.max(0, Math.min(clip.duration, t - clip.start));
  if (clip.reverse) return Math.max(clip.in, clip.out - local * clip.speed);
  return Math.min(clip.out, clip.in + local * clip.speed);
}

/** A time snapped to the project's frames. */
export const frameTime = (project, t) => Math.round(Math.max(0, t) * project.fps) / project.fps;

/** The longest a media clip can be at its speed, from its in point (images and generated clips: no limit). */
export function maxDurationOf(project, clip) {
  const media = mediaOf(project, clip);
  if (!media || media.kind === 'image' || !media.duration) return Infinity;
  return Math.max(MIN_CLIP, (media.duration - clip.in) / clip.speed);
}

/** Display name of a clip: its own, its media's, or its text. */
export function clipLabel(project, clip) {
  if (clip.name) return clip.name;
  if (clip.text?.content) return clip.text.content.split('\n')[0];
  return mediaOf(project, clip)?.name ?? '';
}

/** A deep copy (projects are plain JSON). */
export const cloneProject = (project) => JSON.parse(JSON.stringify(project));
