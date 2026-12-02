// Media package model helpers (DOM-free, testable in Node): defaults of the media / camera /
// model3d elements, the document soundtrack and slide recordings (Architecture.md §1
// "Extension: media"), WebVTT parsing, bookmarks, click-sequence media animations and the
// timing a slide takes in a movie / GIF export.
import { masterElementLists } from '../core/masters.js';   // package master

export const VOLUME_LEVELS = { low: 0.25, medium: 0.5, high: 1, mute: 0 };
export const START_MODES = ['sequence', 'auto', 'click'];
export const MEDIA_ANIM_EFFECTS = ['play', 'pause', 'stop'];
export const MODEL_FORMATS = ['glb', 'gltf', 'obj', 'stl', 'fbx'];
export const SOUNDTRACK_MODES = ['off', 'once', 'loop'];
/** Video / camera frame shapes offered in the inspector (OOXML preset names, null = rectangle). */
export const MEDIA_SHAPES = [null, 'roundRect', 'ellipse', 'triangle', 'diamond', 'hexagon', 'octagon', 'star5', 'heart', 'cloud', 'snip2SameRect', 'round2SameRect'];

/** PowerPoint "3D Model Views" gallery: rotations in degrees (applied Y, then X, then Z). */
export const VIEW_PRESETS = [
  { id: 'front', ko: '정면', en: 'Front', rot: { x: 0, y: 0, z: 0 } },
  { id: 'back', ko: '뒷면', en: 'Back', rot: { x: 0, y: 180, z: 0 } },
  { id: 'left', ko: '왼쪽', en: 'Left', rot: { x: 0, y: 90, z: 0 } },
  { id: 'right', ko: '오른쪽', en: 'Right', rot: { x: 0, y: -90, z: 0 } },
  { id: 'top', ko: '위쪽', en: 'Top', rot: { x: 90, y: 0, z: 0 } },
  { id: 'bottom', ko: '아래쪽', en: 'Bottom', rot: { x: -90, y: 0, z: 0 } },
  { id: 'aboveFrontLeft', ko: '왼쪽 앞 위', en: 'Above Front Left', rot: { x: 25, y: 35, z: 0 } },
  { id: 'aboveFrontRight', ko: '오른쪽 앞 위', en: 'Above Front Right', rot: { x: 25, y: -35, z: 0 } },
  { id: 'belowFrontLeft', ko: '왼쪽 앞 아래', en: 'Below Front Left', rot: { x: -25, y: 35, z: 0 } },
  { id: 'belowFrontRight', ko: '오른쪽 앞 아래', en: 'Below Front Right', rot: { x: -25, y: -35, z: 0 } },
  { id: 'aboveBackLeft', ko: '왼쪽 뒤 위', en: 'Above Back Left', rot: { x: 25, y: 145, z: 0 } },
  { id: 'aboveBackRight', ko: '오른쪽 뒤 위', en: 'Above Back Right', rot: { x: 25, y: -145, z: 0 } },
  { id: 'isoLeft', ko: '등각 왼쪽', en: 'Isometric Left', rot: { x: 35.26, y: 45, z: 0 } },
  { id: 'isoRight', ko: '등각 오른쪽', en: 'Isometric Right', rot: { x: 35.26, y: -45, z: 0 } },
  { id: 'tiltLeft', ko: '왼쪽 기울기', en: 'Tilt Left', rot: { x: 10, y: 20, z: 12 } },
  { id: 'tiltRight', ko: '오른쪽 기울기', en: 'Tilt Right', rot: { x: 10, y: -20, z: -12 } },
];

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Defaults of a new media element (video / audio). */
export function mediaDefaults(kind = 'video') {
  return {
    media: null, kind, poster: null, captions: null,
    start: 0, end: null,                   // trim (s); end null = to the end
    autoplay: false, startMode: 'click',   // 'sequence' | 'auto' | 'click'  (autoplay mirrors 'auto')
    loop: false, muted: false, volume: 1,
    fadeIn: 0, fadeOut: 0,                 // s
    fullScreen: false, hideWhenNotPlaying: false, rewind: false,
    acrossSlides: false, hideIcon: false,  // audio: keep playing on the next slides / no icon in the show
    bookmarks: [],                         // [{ id, time (s), name }]
    mask: null, radius: 0, line: { color: '#000000', width: 0, dash: 'solid' },
  };
}
export function cameraDefaults() {
  return { w: 320, h: 240, deviceId: '', mirror: true, mask: 'ellipse', radius: 0, line: { color: '#ffffff', width: 4, dash: 'solid' }, poster: null };
}
export function model3dDefaults() {
  return { w: 400, h: 400, media: null, format: 'glb', orbit: { x: 15, y: -30, z: 0 }, zoom: 1, pan: { x: 0, y: 0 }, view: 'custom', poster: null, color: '#b8c2cf', animation: { play: true, loop: true, clip: 0, speed: 1 } };
}

/** Fill missing media fields in place (old files, imports). */
export function normalizeMediaElement(e) {
  if (!e || typeof e !== 'object') return e;
  if (e.type === 'media') {
    const d = mediaDefaults(e.kind === 'audio' ? 'audio' : 'video');
    for (const [k, v] of Object.entries(d)) if (e[k] === undefined) e[k] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
    if (!START_MODES.includes(e.startMode)) e.startMode = e.autoplay ? 'auto' : 'click';
    e.autoplay = e.startMode === 'auto';
    e.start = Math.max(0, num(e.start, 0));
    e.end = e.end == null || !Number.isFinite(e.end) ? null : Math.max(e.start, e.end);
    e.volume = Math.min(1, Math.max(0, num(e.volume, 1)));
    e.fadeIn = Math.max(0, num(e.fadeIn, 0)); e.fadeOut = Math.max(0, num(e.fadeOut, 0));
    if (!Array.isArray(e.bookmarks)) e.bookmarks = [];
  } else if (e.type === 'camera') {
    const d = cameraDefaults();
    for (const k of ['deviceId', 'mirror', 'mask', 'radius', 'line', 'poster']) if (e[k] === undefined) e[k] = d[k];
  } else if (e.type === 'model3d') {
    const d = model3dDefaults();
    // early files kept the 3D orientation in `rot` (an object); `rot` is the frame's rotation
    if (e.rot && typeof e.rot === 'object') { if (!e.orbit) e.orbit = e.rot; e.rot = 0; }
    for (const k of ['media', 'format', 'orbit', 'zoom', 'pan', 'view', 'poster', 'color', 'animation']) if (e[k] === undefined) e[k] = JSON.parse(JSON.stringify(d[k]));
    e.orbit = { x: num(e.orbit?.x, 0), y: num(e.orbit?.y, 0), z: num(e.orbit?.z, 0) };
    if (typeof e.rot !== 'number' || !Number.isFinite(e.rot)) e.rot = 0;   // `rot` is the frame's 2D rotation
    e.pan = { x: num(e.pan?.x, 0), y: num(e.pan?.y, 0) };
    e.zoom = Math.min(8, Math.max(0.1, num(e.zoom, 1)));
  }
  return e;
}

export function soundtrackDefaults() { return { mode: 'off', items: [], volume: 1 }; }

/** Document level: soundtrack, recording settings, slide recordings, element defaults. */
export function normalizeMediaDoc(d) {
  d.soundtrack = { ...soundtrackDefaults(), ...(d.soundtrack || {}) };
  if (!SOUNDTRACK_MODES.includes(d.soundtrack.mode)) d.soundtrack.mode = 'off';
  d.soundtrack.items = (d.soundtrack.items || []).filter((x) => typeof x === 'string');
  d.settings ||= {};
  if (d.settings.useRecordings === undefined) d.settings.useRecordings = true;
  if (d.settings.playNarrations === undefined) d.settings.playNarrations = true;
  const visit = (list) => { for (const e of list || []) { normalizeMediaElement(e); if (e.type === 'group') visit(e.children); } };
  for (const s of d.slides || []) {
    visit(s.elements);
    if (s.recording) s.recording = normalizeRecording(s.recording);
  }
  for (const list of d.masters ? masterElementLists(d) : [d.master?.elements]) visit(list);   // package master
  return d;
}

export function normalizeRecording(r) {
  if (!r || typeof r !== 'object') return null;
  return {
    media: r.media || null, video: r.video || null,
    duration: Math.max(0, num(r.duration, 0)),
    steps: Array.isArray(r.steps) ? r.steps.filter((x) => Number.isFinite(x)).sort((a, b) => a - b) : [],
    ink: Array.isArray(r.ink) ? r.ink : [],
    cameo: { x: 0.76, y: 0.72, w: 0.2, shape: 'ellipse', ...(r.cameo || {}) },
  };
}

/** Media ids used by this package's fields (the bundle keeps them). */
export function mediaPackageIds(doc) {
  const ids = new Set();
  const visit = (list) => { for (const e of list || []) { if (e.poster) ids.add(e.poster); if (e.captions) ids.add(e.captions); if (e.type === 'group') visit(e.children); } };
  for (const s of doc.slides || []) {
    visit(s.elements);
    if (s.recording?.media) ids.add(s.recording.media);
    if (s.recording?.video) ids.add(s.recording.video);
  }
  for (const list of doc.masters ? masterElementLists(doc) : [doc.master?.elements]) visit(list);   // package master
  for (const id of doc.soundtrack?.items || []) ids.add(id);
  return ids;
}

export function volumeLevel(v, muted = false) {
  if (muted || v <= 0) return 'mute';
  if (v <= 0.3) return 'low';
  if (v <= 0.6) return 'medium';
  return 'high';
}

/** Trimmed play range in seconds for a clip of `duration` s. */
export function trimRange(e, duration = Infinity) {
  const start = Math.min(Math.max(0, e.start || 0), Number.isFinite(duration) ? duration : Infinity);
  let end = e.end == null ? duration : Math.min(e.end, duration);
  if (!(end > start)) end = Number.isFinite(duration) ? duration : start;
  return { start, end, length: Math.max(0, end - start) };
}

/** Volume factor at clip time `t` (s, absolute) with fades applied. */
export function fadeGain(e, t, range) {
  let g = e.muted ? 0 : (e.volume ?? 1);
  if (e.fadeIn > 0 && t < range.start + e.fadeIn) g *= Math.max(0, (t - range.start) / e.fadeIn);
  if (e.fadeOut > 0 && Number.isFinite(range.end) && t > range.end - e.fadeOut) g *= Math.max(0, (range.end - t) / e.fadeOut);
  return Math.max(0, Math.min(1, g));
}

let _bm = 0;
export function addBookmark(e, time, name = '') {
  e.bookmarks ||= [];
  const t = Math.round(Math.max(0, time) * 100) / 100;
  if (e.bookmarks.some((b) => Math.abs(b.time - t) < 0.05)) return null;
  const b = { id: `bm${Date.now().toString(36)}${(++_bm).toString(36)}`, time: t, name: name || `Bookmark ${e.bookmarks.length + 1}` };
  e.bookmarks.push(b);
  e.bookmarks.sort((a, c) => a.time - c.time);
  return b;
}
export function removeBookmark(e, id) {
  const n = (e.bookmarks || []).length;
  e.bookmarks = (e.bookmarks || []).filter((b) => b.id !== id);
  return e.bookmarks.length !== n;
}
/** Bookmarks crossed when playback moved from `t0` to `t1` (s). */
export function crossedBookmarks(e, t0, t1) {
  if (!(t1 > t0)) return [];
  return (e.bookmarks || []).filter((b) => b.time > t0 && b.time <= t1);
}

/** "In click sequence" media get a 'media' / 'play' animation (PowerPoint keeps them in the
 *  animation list the same way); others lose it. Run inside a store change. */
export function syncMediaSequence(slide, newId = () => `a${Math.random().toString(36).slice(2, 10)}`) {
  const want = new Map();
  const visit = (list) => { for (const e of list || []) { if (e.type === 'media' && e.startMode === 'sequence') want.set(e.id, e); if (e.type === 'group') visit(e.children); } };
  visit(slide.elements);
  slide.animations = (slide.animations || []).filter((a) => a.kind !== 'media' || a.effect !== 'play' || want.has(a.target));
  for (const id of want.keys()) {
    if (!slide.animations.some((a) => a.kind === 'media' && a.effect === 'play' && a.target === id)) {
      slide.animations.push({ id: newId(), target: id, kind: 'media', effect: 'play', start: 'click', duration: 0, delay: 0, repeat: 1 });
    }
  }
  return slide.animations;
}

/** "Play in Background" (PowerPoint audio preset). */
export function applyBackgroundPreset(e) {
  e.startMode = 'auto'; e.autoplay = true; e.acrossSlides = true; e.loop = true; e.hideIcon = true; e.rewind = false;
  return e;
}
export function applyNoStylePreset(e) {
  e.startMode = 'click'; e.autoplay = false; e.acrossSlides = false; e.loop = false; e.hideIcon = false;
  return e;
}

/** Captions: WebVTT text → [{ start, end, text }] (s). */
export function parseVtt(text) {
  const out = [];
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const ts = (s) => { const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(s.trim()); return m ? (Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000) : NaN; };
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)/.exec(lines[i]);
    if (!m) continue;
    const start = ts(m[1]), end = ts(m[2]);
    const txt = [];
    for (i++; i < lines.length && lines[i].trim() !== ''; i++) txt.push(lines[i].replace(/<[^>]+>/g, ''));
    if (Number.isFinite(start) && Number.isFinite(end)) out.push({ start, end, text: txt.join('\n') });
  }
  return out;
}
/** SRT → WebVTT (captions are stored as WebVTT). */
export function srtToVtt(text) {
  return `WEBVTT\n\n${String(text || '').replace(/\r\n?/g, '\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2').replace(/^\d+\n(?=\d{2}:)/gm, '')}`;
}
export function cueAt(cues, t) { return cues.find((c) => t >= c.start && t < c.end) || null; }

const EXT_MIME = {
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', obj: 'model/obj', stl: 'model/stl', fbx: 'application/vnd.autodesk.fbx',
  vtt: 'text/vtt', srt: 'text/vtt',
};
export function modelFormatOf(name) {
  const ext = String(name || '').toLowerCase().split('.').pop();
  return MODEL_FORMATS.includes(ext) ? ext : null;
}
export function mediaMimeOfName(name) {
  const ext = String(name || '').toLowerCase().split('.').pop();
  return EXT_MIME[ext] || null;
}

/** Seconds a slide is shown in a movie / GIF: the recording, the timing, or the default. */
export function slideSeconds(slide, doc, fallback = 5) {
  const useRec = doc?.settings?.useRecordings !== false;
  if (useRec && slide.recording?.duration > 0) return slide.recording.duration;
  const after = slide.transition?.advance?.after;
  if (after != null && after > 0) return after;
  return fallback;
}

/** Visible state of every animated element after build step `upTo` (like ShowEngine.prepare). */
export function buildStates(slide, upTo) {
  const steps = [[]];
  for (const a of slide.animations || []) { if (a.start === 'click') steps.push([a]); else steps.at(-1).push(a); }
  const state = new Map();
  steps.forEach((st, i) => {
    for (const a of st) {
      if (a.kind === 'media') continue;
      if (!state.has(a.target)) state.set(a.target, a.kind === 'entrance' ? 'hidden' : 'shown');
      if (i <= upTo) state.set(a.target, a.kind === 'exit' ? 'hidden' : 'shown');
    }
  });
  return { steps, state };
}

/** A slide copy showing what the audience sees after build step `upTo` (Export → Images). */
export function slideAtStep(slide, upTo) {
  const { state } = buildStates(slide, upTo);
  const copy = JSON.parse(JSON.stringify(slide));
  const drop = (list) => list.filter((e) => state.get(e.id) !== 'hidden').map((e) => (e.type === 'group' ? { ...e, children: drop(e.children || []) } : e));
  copy.elements = drop(copy.elements);
  return copy;
}
export function buildStepCount(slide) { return buildStates(slide, 0).steps.length; }
