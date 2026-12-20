// More operators of the Movie Clip Editor: choosing tracks, adding and dragging markers, copies, averages and cleaning, tracking objects,
// the size of solves, from tracks to the scene, stabilization lists, settings and presets, the graph, the dopesheet and the view.
//
// `location` counts from 0 to 1 over the picture, from its lower left corner up; boxes, circles and loops are in the pixels of the editor, from
// its lower left corner, and with no editor (ctx.clipView, see clipview.js) a pixel of the picture stands for each.
import { Matrix4, Quaternion, Vector3 } from 'three';
import * as anim from './anim.js';
import { activeTrack, clipById, clipFrameAt, clipLength, clipsOf, reprojectTrack, selectedTracks, solvedPoint, transformSolve, poseSolve } from './clipops.js';
import { boxRound, centreView, curvesOf, dopeRows, frameAll, frameSelected, setViewScale, viewScale } from './clipview.js';
import { addObject, createConstraint, getObject, newId, rotationFromQuat, selectOnly, setFrame, worldMatrix } from './doc.js';
import { clipCamera, isDistorted } from './lensdist.js';
import { AREAS, SELECT_MODES, maskFinder, maskPicture, steadyOf } from './maskops.js';
import { maskById } from './clipops.js';
import { bool, choice, freeName, given, int, num } from './opprops.js';
import { CAMERA_OBJECT, activeTrackingObject, addTrackingObject, solvedSpace, trackingObject, wholeClip } from './trackobjects.js';
import { createMarkerTrack, deleteMarker, markerAt, patternAt, setMarker, setPattern, setPlaneCorners, solvePlane, stabilizationSettings, switchMarker, trackDefaults, trackFrames, trackSettings } from './tracktools.js';

export const TRACK_GROUPS = ['KEYFRAMED', 'ESTIMATED', 'TRACKED', 'LOCKED', 'DISABLED', 'COLOR', 'FAILED'];
/** The settings tracks share and presets keep, beside the sizes of their areas. */
const SETTINGS = ['model', 'match', 'minCorrelation', 'margin', 'red', 'green', 'blue', 'weight', 'prepass', 'normalize', 'frameLimit', 'useMask'];

// ─────────────── what tracks are worked into

const onAt = (track, f) => track.points[f] && !track.off?.[f];
/** The stretches of frames a track has markers for, one after another: [[first, last]…]. */
export function trackSegments(track) {
  const out = [];
  for (const f of trackFrames(track)) { if (!onAt(track, f)) continue; if (out.length && out.at(-1)[1] === f - 1) out.at(-1)[1] = f; else out.push([f, f]); }
  return out;
}
/** The middle of several tracks: before one begins it is led on back, over its gaps straight across, and after its end it no longer counts. */
export function averageOf(tracks) {
  const sides = tracks.map((track) => ({ track, frames: trackFrames(track).filter((f) => onAt(track, f)) })).filter((s) => s.frames.length);
  if (!sides.length) return null;
  const [from, to] = [Math.min(...sides.map((s) => s.frames[0])), Math.max(...sides.map((s) => s.frames.at(-1)))];
  const [points, keys] = [{}, {}];
  const mix = (a, b, k) => [0, 1].map((i) => a[i] + (b[i] - a[i]) * k);
  for (let f = from; f <= to; f++) {
    const all = [];
    let keyed = false;
    for (const { track, frames } of sides) {
      const has = track.points;
      if (f > frames.at(-1)) continue;
      if (onAt(track, f)) { all.push(has[f]); keyed ||= Boolean(track.keys?.[f]); continue; }
      keyed = true;
      const next = frames.findIndex((x) => x > f);
      if (next > 0) { const [a, b] = [frames[next - 1], frames[next]]; all.push(mix(has[a], has[b], (f - a) / (b - a))); } else { const [a, b] = [frames[0], frames[1] ?? frames[0]]; all.push(a === b ? has[a] : mix(has[a], has[b], (f - a) / (b - a))); }
    }
    if (!all.length) continue;
    points[f] = [0, 1].map((k) => all.reduce((s, p) => s + p[k], 0) / all.length);
    if (keyed) keys[f] = true;
  }
  return { points, keys };
}
/** Takes tracks out of a clip, and out of what uses them. */
export function dropTracks(clip, gone) {
  const ids = new Set(gone.map((t) => t.id));
  clip.tracks = clip.tracks.filter((t) => !ids.has(t.id));
  for (const plane of clip.planes ?? []) plane.tracks = plane.tracks.filter((id) => !ids.has(id));
  for (const list of ['tracks', 'rotationTracks']) if (clip.stabilization?.[list]) clip.stabilization[list] = clip.stabilization[list].filter((id) => !ids.has(id));
}
export const trackError = (clip, track) => { const i = clip.solve?.trackIds?.indexOf(track.id) ?? -1; return i < 0 ? null : clip.solve.trackErrors?.[i] ?? null; };
/** Finds tracks that were followed only briefly or that the solve cannot explain, and selects or deletes them, or only their short stretches. */
export function cleanTracks(clip, { frames = 0, error = 0, action = 'SELECT' } = {}) {
  let count = 0;
  const gone = [];
  for (const track of clip.tracks) {
    if (track.hide || track.lock) continue;
    const brief = frames > 0 ? trackSegments(track).filter(([a, b]) => b - a + 1 < frames) : [];
    const wrong = error > 0 && solvedPoint(clip, track) && (trackError(clip, track) ?? 0) > error;
    if (!brief.length && !wrong) continue;
    count++;
    if (action === 'SELECT') track.sel = true;
    else if (action === 'DELETE_TRACK' || wrong) gone.push(track);
    else {
      for (const f of trackFrames(track)) if (brief.some(([a, b]) => f >= a && f <= b)) deleteMarker(track, f);
      if (!Object.keys(track.points).some((f) => onAt(track, f))) gone.push(track);
    }
  }
  if (gone.length) dropTracks(clip, gone);
  return count;
}
/** Selects tracks that at some frame move unlike the others do: by more than `threshold` pixels from the middle of how all move. */
export function filterTracks(clip, threshold, from, to) {
  const before = clip.tracks.length;
  cleanTracks(clip, { frames: 10, action: 'DELETE_TRACK' });
  const odd = new Set();
  for (let f = from; f <= to; f++) {
    const moving = clip.tracks.filter((t) => onAt(t, f) && onAt(t, f - 1)).map((t) => [t, [0, 1].map((k) => t.points[f][k] - t.points[f - 1][k])]);
    if (!moving.length) continue;
    const mean = [0, 1].map((k) => moving.reduce((s, [, v]) => s + v[k], 0) / moving.length);
    for (const [t] of moving) t.sel = false;
    for (const [t, v] of moving) if (Math.hypot(v[0] - mean[0], v[1] - mean[1]) > threshold) odd.add(t);
  }
  for (const t of odd) t.sel = true;
  return { odd: odd.size, deleted: before - clip.tracks.length };
}
/** The tracks of a group: how their marker at a frame came to be, or what they are. */
export function trackGroup(clip, group, frame) {
  const active = activeTrack(clip);
  const same = (a, b) => Boolean(a) && Boolean(b) && a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
  const is = {
    KEYFRAMED: (t) => t.points[frame] && t.keys?.[frame], ESTIMATED: (t) => !t.points[frame], TRACKED: (t) => t.points[frame] && !t.keys?.[frame], LOCKED: (t) => t.lock, DISABLED: (t) => t.off?.[frame],
    COLOR: (t) => t === active || same(t.color, active?.color), FAILED: (t) => !solvedPoint(clip, t),
  }[group];
  return is ? clip.tracks.filter(is) : [];
}

/** The picture inside four corners of another, seen straight on: as wide and high as its lower and left sides are long. */
export function planePicture({ width, height, rgba }, corners) {
  const far = (a, b) => Math.hypot(corners[a][0] - corners[b][0], corners[a][1] - corners[b][1]);
  const [w, h] = [far(3, 2), far(3, 0)].map((x) => Math.max(1, Math.min(16384, Math.floor(x + 1e-4))));
  const H = homography(w, h, corners);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = H[6] * (x + 0.5) + H[7] * (y + 0.5) + H[8];
    const u = Math.max(0, Math.min(width - 1, (H[0] * (x + 0.5) + H[1] * (y + 0.5) + H[2]) / d - 0.5));
    const v = Math.max(0, Math.min(height - 1, (H[3] * (x + 0.5) + H[4] * (y + 0.5) + H[5]) / d - 0.5));
    const [a, b] = [Math.min(Math.floor(u), Math.max(0, width - 2)), Math.min(Math.floor(v), Math.max(0, height - 2))];
    const [p, q] = [u - a, v - b];
    const s = (b * width + a) * 4;
    const [right, down] = [width > 1 ? 4 : 0, height > 1 ? width * 4 : 0];
    for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = (rgba[s + c] * (1 - p) + rgba[s + right + c] * p) * (1 - q) + (rgba[s + down + c] * (1 - p) + rgba[s + down + right + c] * p) * q;
  }
  return { width: w, height: h, rgba: out };
}
/** From a rectangle w × h to four corners. */
function homography(w, h, [a, b, c, d]) {
  const [dx1, dy1, dx2, dy2] = [b[0] - c[0], b[1] - c[1], d[0] - c[0], d[1] - c[1]];
  const [sx, sy] = [a[0] - b[0] + c[0] - d[0], a[1] - b[1] + c[1] - d[1]];
  const det = dx1 * dy2 - dx2 * dy1 || 1e-12;
  const [g, k] = [(sx * dy2 - dx2 * sy) / det, (dx1 * sy - sx * dy1) / det];
  return [(b[0] - a[0] + g * b[0]) / w, (d[0] - a[0] + k * d[0]) / h, a[0], (b[1] - a[1] + g * b[1]) / w, (d[1] - a[1] + k * d[1]) / h, a[1], g / w, k / h, 1];
}

/**
 * Moves, sizes or turns markers at a frame: `change` is { move } in pixels, or { scale, angle } of the pattern and search areas round each
 * marker, and of the places themselves about `about`.
 */
export function transformMarkers(tracks, frame, { move = null, scale = 1, angle = 0, about = null }) {
  const [c, s] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
  const turn = ([x, y]) => [c * x - s * y, s * x + c * y];
  for (const t of tracks) {
    const p = t.points[frame];
    if (move) { setMarker(t, frame, [p[0] + move[0], p[1] + move[1]]); continue; }
    if (about) { const q = turn([p[0] - about[0], p[1] - about[1]]); setMarker(t, frame, [about[0] + q[0], about[1] + q[1]]); }
    const quad = patternAt(t, frame).map(turn);
    if (angle) (t.shapes ??= {})[frame] ??= quad; // The pattern turns from this frame on, not where it was set.
    t.search = trackSettings(t).search.map((x) => x * scale);
    setPattern(t, frame, quad);
  }
}
/** Remembers markers at a frame; the function it gives puts them back. */
export function holdMarkers(tracks, frame) {
  const maps = ['points', 'keys', 'off', 'shapes', 'scores'];
  const held = tracks.map((t) => [t, structuredClone(t.pattern), structuredClone(t.search), maps.map((m) => [m, Boolean(t[m]), structuredClone(t[m]?.[frame])])]);
  const put = (t, key, v) => { if (v === undefined) delete t[key]; else t[key] = structuredClone(v); };
  return () => { for (const [t, pattern, search, at] of held) { put(t, 'pattern', pattern); put(t, 'search', search); for (const [m, had, v] of at) if (!had) delete t[m]; else put(t[m], frame, v); } };
}

/** Bakes what an object's place is, frame by frame, into keys of its location and rotation. */
function bakeObject(doc, obj, from, to) {
  const curves = [[], [], [], [], [], []];
  const was = doc.frame;
  let last = null;
  const mode = /^(QUATERNION|AXIS_ANGLE)$/.test(obj.rotationMode ?? 'XYZ') ? 'XYZ' : obj.rotationMode ?? 'XYZ';
  for (let f = from; f <= to; f++) {
    setFrame(doc, f);
    // What its parent and itself at rest do is taken off: the keys are its own.
    const rest = worldMatrix(doc, { ...obj, constraints: [], location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], rotationMode: 'XYZ', rotationDelta: undefined });
    const m = rest.invert().multiply(worldMatrix(doc, obj));
    const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
    m.decompose(p, q, s);
    let turn = rotationFromQuat(q, mode);
    if (last) turn = turn.map((x, k) => x + 360 * Math.round((last[k] - x) / 360));
    last = turn;
    [...p.toArray(), ...turn].forEach((v, k) => curves[k].push({ f, v, interp: 'LINEAR' }));
  }
  obj.rotationMode = mode;
  obj.anim ??= { fcurves: {}, nla: [] };
  curves.forEach((keys, k) => { obj.anim.fcurves[k < 3 ? `location.${k}` : `rotation.${k - 3}`] = anim.autoHandles(keys); });
  setFrame(doc, was);
}

let kept = null; // Tracks that were copied.

/** The lists of settings someone kept, by kind: ctx.clipPresets = { CAMERA, TRACKING, COLOR }, each [{ name, … }], written down by ctx.keepClipPresets. */
export const CLIP_PRESETS = {
  CAMERA: [
    { name: '1 inch', sensor: 13.2 }, { name: '1/1.8 inch', sensor: 7.18 }, { name: '1/2.3 inch', sensor: 6.17 }, { name: '1/2.5 inch', sensor: 5.76 }, { name: '1/2.7 inch', sensor: 5.37 }, { name: '1/3.2 inch', sensor: 4.54 }, { name: '2/3 inch', sensor: 8.8 },
    { name: 'APS-C', sensor: 23.6 }, { name: 'APS-C (1.6x)', sensor: 22.3 }, { name: 'APS-H (1.3x)', sensor: 27.9 }, { name: 'Four Thirds', sensor: 17.3 }, { name: 'Super 16', sensor: 12.52 }, { name: 'Super 35', sensor: 24.89 }, { name: 'Full Frame', sensor: 36 },
  ],
  TRACKING: [
    { name: 'Default', pattern: 21, search: 71, model: 'LOCATION', match: 'KEYFRAME', minCorrelation: 0.75 }, { name: 'Blurry Footage', pattern: 31, search: 91, model: 'LOCATION', match: 'PREVIOUS', minCorrelation: 0.6 },
    { name: 'Fast Motion', pattern: 31, search: 151, model: 'LOCATION_ROTATION', match: 'PREVIOUS', minCorrelation: 0.6 }, { name: 'Planar', pattern: 41, search: 91, model: 'PERSPECTIVE', match: 'KEYFRAME', minCorrelation: 0.75 },
  ],
  COLOR: [{ name: 'Default', color: null }, { name: 'Far Plane', color: [0, 0, 1] }, { name: 'Near Plane', color: [0, 1, 0] }, { name: 'Object', color: [1, 0, 1] }],
};
export const presetList = (ctx, kind) => [...CLIP_PRESETS[kind], ...(ctx.clipPresets?.[kind] ?? [])];
const square = (half) => [[-half, -half], [half, -half], [half, half], [-half, half]];
const widthOf = (quad) => Math.max(...quad.map((p) => p[0])) - Math.min(...quad.map((p) => p[0]));
/** What a preset of each kind keeps of a clip, and puts into it. */
const PRESET_OF = {
  CAMERA: {
    read: (clip, p) => { const { lens, sensor, aspect, model, cx, cy, k1, k2, k3, k4, p1, p2 } = clipCamera(clip); return { sensor, aspect, ...(p.use_focal_length ? { lens } : {}), model, cx, cy, k1, k2, k3, k4, p1, p2 }; },
    write: (clip, { name: _name, ...values }) => { clip.camera = { ...clipCamera(clip), ...values }; },
  },
  TRACKING: {
    read: (clip) => { const s = { ...trackDefaults(), ...clip.trackDefaults }; return { pattern: widthOf(s.pattern), search: s.search[2] - s.search[0], ...Object.fromEntries(SETTINGS.map((k) => [k, s[k]])) }; },
    write: (clip, { name: _name, pattern, search, ...values }) => { clip.trackDefaults = { ...trackDefaults(), ...clip.trackDefaults, ...values, pattern: square(pattern / 2), search: [-search / 2, -search / 2, search / 2, search / 2] }; },
  },
  COLOR: { read: (clip) => ({ color: activeTrack(clip)?.color ?? null }), write: (clip, { color }) => { for (const t of selectedTracks(clip)) if (!t.lock) t.color = color && [...color]; } },
};
/** Uses a preset, by its name. */
export function applyClipPreset(ctx, clip, kind, name) {
  const preset = presetList(ctx, kind).find((x) => x.name === name);
  if (preset) PRESET_OF[kind].write(clip, structuredClone(preset));
  return Boolean(preset);
}

/** The places that are chosen at the frame, in the picture's pixels: points of the mask, or markers. */
export const chosenPlaces = (view, ctx) => {
  if (view.state.mode === 'MASK') { const [w, h] = maskPicture(ctx.doc); const { splines } = maskFinder(ctx, maskById(ctx.doc)); return splines.flatMap((s) => s.seen.points.filter((q) => q.sel).map((q) => [q.co[0] * w, q.co[1] * h])); }
  const clip = clipById(ctx.doc);
  return clip ? selectedTracks(clip).map((t) => t.points[clipFrameAt(clip, ctx.doc.frame)]).filter(Boolean) : [];
};

export function registerTrackOps(register) {
  const CLIP = given('clip', null, 'string');
  const LOCATION = given('location', null, 'vec2');
  const clips = (need) => (ctx) => clipsOf(ctx.doc).some(need);
  const here = (ctx) => Boolean(clipById(ctx.doc));
  const tracked = clips((c) => c.tracks?.length > 0);
  const chosen = (n = 1) => clips((c) => selectedTracks(c).length >= n);
  const solved = clips((c) => c.solve?.camera?.length > 0);
  const free = (clip) => selectedTracks(clip).filter((t) => !t.lock);
  /** `exec(clip, p, ctx, frame)` gives false where it did nothing. */
  const op = (id, en, ko, icon, poll, exec, props = [], more = {}) => register({ id, en, ko, icon, poll, props: [CLIP, ...props], ...more, exec: (ctx, p) => { const clip = clipById(ctx.doc, p.clip); return clip && exec(clip, p, ctx, clipFrameAt(clip, ctx.doc.frame)) !== false ? undefined : 'CANCELLED'; } });
  const CHOOSE = { undo: false };
  const say = (ctx, code, en, ko) => { ctx.problem = { code, en, ko }; return false; };
  const viewOf = (ctx) => ctx.clipView?.() ?? null;
  const toPixels = (clip, [x, y]) => [x * clip.width, (1 - y) * clip.height];
  const placeOf = (ctx, clip, p) => (p.location ? toPixels(clip, p.location) : viewOf(ctx)?.pointer?.() ?? null);
  const inRegion = (ctx, clip) => viewOf(ctx)?.toRegion ?? (([x, y]) => [x, clip.height - y]);

  // ─────────────── choosing tracks
  const deselect = (clip) => { for (const t of [...clip.tracks, ...(clip.planes ?? [])]) t.sel = false; };
  const take = (clip, track) => { for (const plane of clip.planes ?? []) plane.sel = false; track.sel = true; clip.activeTrack = track.id; };
  op('clip.select', 'Select Track', '트랙 선택', 'tool-select', tracked, (clip, p, ctx, frame) => {
    const place = placeOf(ctx, clip, p);
    if (!place) return false;
    const show = inRegion(ctx, clip);
    const to = show(place);
    let best = null;
    for (const t of clip.tracks) {
      const at = !t.hide && t.points[frame];
      if (!at) continue;
      const quad = patternAt(t, frame).map((q) => [at[0] + q[0], at[1] + q[1]]);
      const d = Math.min(...[at, ...quad].map((q) => { const s = show(q); return Math.hypot(s[0] - to[0], s[1] - to[1]); }));
      if (!best || d < best.d) best = { t, d };
    }
    if (!best || best.d > 12) { if (!p.deselect_all) return false; deselect(clip); return true; }
    if (p.extend && best.t.sel) { best.t.sel = false; return true; }
    if (!p.extend) deselect(clip);
    take(clip, best.t);
    return true;
  }, [bool('extend', 'Extend', '추가'), bool('deselect_all', 'Deselect on Nothing', '빈 곳이면 모두 해제'), LOCATION], CHOOSE);
  for (const [kind, icon, props, area] of AREAS) {
    const id = `clip.select_${kind.toLowerCase()}`;
    const [en, ko] = { BOX: ['Box Select Tracks', '트랙 박스 선택'], CIRCLE: ['Circle Select Tracks', '트랙 원형 선택'], LASSO: ['Lasso Select Tracks', '트랙 올가미 선택'] }[kind];
    op(id, en, ko, icon, tracked, (clip, p, ctx, frame) => {
      const inside = area(p);
      if (!inside) { viewOf(ctx)?.start?.(kind, { mode: p.mode, id, steady: steadyOf(p) }); return false; }
      const show = inRegion(ctx, clip);
      if (p.mode === 'SET') deselect(clip);
      for (const t of clip.tracks) if (!t.hide && t.points[frame] && inside(...show(t.points[frame]))) { if (p.mode === 'SUB') t.sel = false; else take(clip, t); }
      return true;
    }, [...props, choice('mode', 'Mode', '방식', 'SET', SELECT_MODES)], CHOOSE);
  }
  op('clip.select_grouped', 'Select Grouped', '그룹으로 선택', 'select-similar', tracked, (clip, p, ctx, frame) => { const hit = trackGroup(clip, p.group, frame); for (const t of hit) t.sel = true; return hit.length > 0; }, [choice('group', 'Group', '그룹', 'ESTIMATED', TRACK_GROUPS)], CHOOSE);

  // ─────────────── areas drawn over the clip, or round a marker
  const AREA_OF = choice('to', 'Belongs To', '대상', 'TRACK', ['TRACK', 'CLIP']);
  op('clip.area_draw', 'Draw Area', '영역 그리기', 'tool-lasso', (ctx) => here(ctx), (clip, p, ctx, frame) => {
    const to = p.mode ?? p.to; // The gesture hands back what it was started for.
    const tracks = to === 'TRACK' ? free(clip).filter((t) => t.points[frame]) : [];
    if (to === 'TRACK' && !tracks.length) return say(ctx, 'MARKER', 'Select a track with a marker at this frame', '이 프레임에 마커가 있는 트랙을 선택하세요');
    const path = (p.path ?? []).map((q) => (viewOf(ctx)?.fromRegion ? viewOf(ctx).fromRegion(q) : [q[0], clip.height - q[1]]));
    if (path.length < 3) { viewOf(ctx)?.start?.('LASSO', { mode: to, id: 'clip.area_draw' }); return false; }
    const round = (v) => Math.round(v * 100) / 100;
    if (to === 'CLIP') clip.areas = [...(clip.areas ?? []), path.map((q) => q.map(round))];
    for (const t of tracks) { t.areas = [...(t.areas ?? []), path.map((q) => q.map((v, k) => round(v - t.points[frame][k])))]; t.useMask = true; }
    return true;
  }, [given('path', null, 'list'), AREA_OF, given('mode', null, 'string')]);
  op('clip.area_clear', 'Clear Areas', '영역 지우기', 'remove', (ctx) => here(ctx), (clip, p) => {
    const from = (p.to === 'CLIP' ? [clip] : free(clip)).filter((x) => x.areas?.length);
    for (const x of from) { delete x.areas; if (p.to === 'TRACK') x.useMask = false; }
    return from.length > 0;
  }, [AREA_OF]);

  // ─────────────── markers
  const addMarker = (clip, place, frame) => {
    deselect(clip);
    const track = createMarkerTrack(clip, frame, place, clip.trackDefaults ?? {});
    take(clip, track);
    return track;
  };
  const adding = (id, en, ko, icon) => op(id, en, ko, icon, here, (clip, p, ctx, frame) => { const place = placeOf(ctx, clip, p); return Boolean(place && addMarker(clip, place, frame)); }, [LOCATION]);
  adding('clip.add_marker', 'Add Marker', '마커 추가', 'marker');
  adding('clip.add_marker_at_click', 'Add Marker at Pointer', '포인터에 마커 추가', 'marker');
  for (const [id, en, ko] of [['clip.add_marker_move', 'Add Marker and Move', '마커 추가 후 이동'], ['clip.add_marker_slide', 'Add Marker and Slide', '마커 추가 후 끌기']]) {
    op(id, en, ko, 'tool-move', here, (clip, p, ctx, frame) => {
      const place = placeOf(ctx, clip, p.CLIP_OT_add_marker ?? {});
      if (!place) return false;
      const track = addMarker(clip, place, frame);
      const by = p.TRANSFORM_OT_translate?.value;
      if (by) transformMarkers([track], frame, { move: [by[0], -by[1]] }); else viewOf(ctx)?.start?.(id.endsWith('slide') ? 'SLIDE' : 'MOVE', { fresh: true });
      return true;
    }, [given('CLIP_OT_add_marker', null, 'map'), given('TRANSFORM_OT_translate', null, 'map')]);
  }
  op('clip.slide_marker', 'Slide Marker', '마커 끌기', 'tool-move', chosen(), (clip, p, ctx, frame) => {
    if (!p.offset || !(p.offset[0] || p.offset[1])) { viewOf(ctx)?.start?.('SLIDE', {}); return false; }
    const hit = free(clip).filter((t) => t.points[frame]);
    const by = [p.offset[0] * clip.width, -p.offset[1] * clip.height];
    if (p.area === 'POINT') transformMarkers(hit, frame, { move: by });
    else for (const t of hit) {
      const i = Math.max(0, Math.min(3, p.corner));
      if (p.area === 'PATTERN') setPattern(t, frame, patternAt(t, frame).map((q, k) => (k === i ? [q[0] + by[0], q[1] + by[1]] : q)));
      else { const s = [...trackSettings(t).search]; const [a, b] = [[0, 1], [2, 1], [2, 3], [0, 3]][i]; s[a] += by[0]; s[b] += by[1]; const box = boxRound(patternAt(t, frame)); t.search = [Math.min(s[0], box[0][0]), Math.min(s[1], box[1][0]), Math.max(s[2], box[0][1]), Math.max(s[3], box[1][1])]; }
    }
    return hit.length > 0;
  }, [given('offset', null, 'vec2'), given('area', 'POINT'), given('corner', 0)]);
  op('clip.slide_plane_marker', 'Slide Plane Corner', '평면 모서리 끌기', 'tool-move', clips((c) => c.planes?.length > 0), (clip, p, ctx, frame) => {
    const plane = clip.planes.find((x) => x.id === (p.plane || clip.activePlane) || x.name === p.plane) ?? clip.planes[0];
    if (!p.offset) { viewOf(ctx)?.start?.('SLIDE_PLANE', {}); return false; }
    if (!plane.corners[frame]) return false;
    setPlaneCorners(clip, plane, frame, plane.corners[frame].map((q, i) => (i === p.corner ? [q[0] + p.offset[0] * clip.width, q[1] - p.offset[1] * clip.height] : q)));
    return true;
  }, [given('offset', null, 'vec2'), given('corner', 0), given('plane', null, 'string')]);

  // ─────────────── copies, averages and cleaning
  op('clip.copy_tracks', 'Copy Tracks', '트랙 복사', 'copy', chosen(), (clip) => { kept = structuredClone(selectedTracks(clip)); return kept.length > 0; }, [], CHOOSE);
  op('clip.paste_tracks', 'Paste Tracks', '트랙 붙여넣기', 'paste', (ctx) => here(ctx) && Boolean(kept?.length), (clip) => {
    deselect(clip);
    for (const t of kept) clip.tracks.push({ ...structuredClone(t), id: newId('trk'), name: freeName(clip.tracks.map((x) => x.name), t.name), sel: true });
  });
  op('clip.average_tracks', 'Average Tracks', '트랙 평균 내기', 'join', chosen(), (clip, p) => {
    const from = selectedTracks(clip);
    const middle = averageOf(from);
    if (!middle) return false;
    const like = activeTrack(clip);
    const settings = Object.fromEntries(['pattern', 'search', ...SETTINGS].filter((k) => like?.[k] !== undefined).map((k) => [k, structuredClone(like[k])]));
    deselect(clip);
    if (!p.keep_original) dropTracks(clip, from);
    const track = { id: newId('trk'), name: freeName(clip.tracks.map((x) => x.name), 'Track'), ...middle, score: 1, ...settings };
    clip.tracks.push(track);
    take(clip, track);
    return true;
  }, [bool('keep_original', 'Keep Original', '원본 유지', true)]);
  op('clip.clean_tracks', 'Clean Tracks', '트랙 정리', 'reset', tracked, (clip, p) => cleanTracks(clip, p) > 0, [int('frames', 'Tracked Frames', '추적한 프레임', 0, 0, 1e6), num('error', 'Reprojection Error', '재투영 오차', 0, 0, 1e6, 0.1), choice('action', 'Action', '동작', 'SELECT', ['SELECT', 'DELETE_TRACK', 'DELETE_SEGMENTS'])]);
  op('clip.filter_tracks', 'Filter Tracks', '튀는 트랙 찾기', 'search', tracked, (clip, p, ctx) => {
    const start = clip.start ?? 1;
    const { odd, deleted } = filterTracks(clip, p.track_threshold, ctx.doc.frameStart - start, ctx.doc.frameEnd - start);
    ctx.said = { en: `${odd} tracks selected, ${deleted} too short and deleted`, ko: `트랙 ${odd}개 선택, 너무 짧은 ${deleted}개 삭제` };
    return odd + deleted > 0;
  }, [num('track_threshold', 'Track Threshold', '트랙 임계값', 5, 0, 1e6, 0.5)]);
  op('clip.track_copy_color', 'Copy Track Color', '트랙 색 복사', 'color', chosen(), (clip) => { const from = activeTrack(clip); if (!from) return false; for (const t of selectedTracks(clip)) if (t !== from) { if (from.color) t.color = [...from.color]; else delete t.color; } return true; });

  // ─────────────── settings and presets
  op('clip.track_settings_as_default', 'Track Settings as Default', '트랙 설정을 기본값으로', 'settings', tracked, (clip) => {
    const t = activeTrack(clip);
    if (!t) return false;
    const s = trackSettings(t);
    clip.trackDefaults = structuredClone({ pattern: s.pattern, search: s.search, ...Object.fromEntries(SETTINGS.map((k) => [k, s[k]])) });
    return true;
  });
  op('clip.track_settings_to_track', 'Copy Track Settings', '트랙 설정 복사', 'copy', chosen(), (clip) => {
    const from = activeTrack(clip);
    const to = from ? free(clip).filter((t) => t !== from) : [];
    for (const t of to) for (const k of SETTINGS) t[k] = trackSettings(from)[k];
    return to.length > 0;
  });
  const NAMES = [{ name: 'name', en: 'Name', ko: '이름', type: 'string', def: '' }, given('remove_name', false), given('remove_active', false)];
  const preset = (id, en, ko, kind, more = []) => op(id, en, ko, 'bookmark', here, (clip, p, ctx) => {
    const all = ctx.clipPresets ?? {};
    const mine = all[kind] ?? [];
    const save = (next) => { ctx.clipPresets = { ...all, [kind]: next }; ctx.keepClipPresets?.(ctx.clipPresets); return true; };
    const name = p.name.trim();
    if (p.remove_name || p.remove_active) return mine.some((x) => x.name === name) && save(mine.filter((x) => x.name !== name));
    if (!name || CLIP_PRESETS[kind].some((x) => x.name === name)) return say(ctx, 'NAME', 'The preset needs a name of its own', '프리셋에는 다른 이름이 필요합니다');
    return save([...mine.filter((x) => x.name !== name), { name, ...structuredClone(PRESET_OF[kind].read(clip, p)) }]);
  }, [...NAMES, ...more], CHOOSE);
  preset('clip.camera_preset_add', 'Add Camera Preset', '카메라 프리셋 추가', 'CAMERA', [bool('use_focal_length', 'Include Focal Length', '초점 거리 포함', true)]);
  preset('clip.tracking_settings_preset_add', 'Add Tracking Settings Preset', '추적 설정 프리셋 추가', 'TRACKING');
  preset('clip.track_color_preset_add', 'Add Track Color Preset', '트랙 색 프리셋 추가', 'COLOR');
  op('clip.preset_apply', 'Use Preset', '프리셋 적용', 'bookmark', here, (clip, p, ctx) => applyClipPreset(ctx, clip, p.kind, p.name), [given('kind', 'TRACKING'), given('name', '')]);

  // ─────────────── tracking objects
  op('clip.tracking_object_new', 'Add Tracking Object', '추적 오브젝트 추가', 'add', here, (clip) => { addTrackingObject(wholeClip(clip)); });
  op('clip.tracking_object_remove', 'Remove Tracking Object', '추적 오브젝트 제거', 'remove', here, (clip, p, ctx) => {
    const whole = wholeClip(clip);
    const object = activeTrackingObject(whole);
    if (!object) return say(ctx, 'CAMERA', 'The camera cannot be removed', '카메라는 제거할 수 없습니다');
    const at = whole.objects.indexOf(object);
    for (const o of ctx.doc.objects.filter((x) => x.trackingObject === object.id)) ctx.doc.objects.splice(ctx.doc.objects.indexOf(o), 1);
    whole.objects.splice(at, 1);
    whole.activeObject = whole.objects[at - 1]?.id ?? null;
    return true;
  });
  op('clip.tracking_object_select', 'Work on Tracking Object', '작업할 추적 오브젝트', 'object', here, (clip, p) => { const whole = wholeClip(clip); const found = trackingObject(whole, p.name); if (!found || whole.activeObject === found.id) return false; whole.activeObject = found.id; return true; }, [given('name', '')], CHOOSE);

  // ─────────────── how large the solve is
  const apart = (clip) => { const p = selectedTracks(clip).map((t) => solvedPoint(clip, t)).filter(Boolean); return p.length >= 2 ? Math.hypot(...[0, 1, 2].map((k) => p[0][k] - p[1][k])) : 0; };
  const pair = (camera) => clips((c) => c.solve?.camera?.length && Boolean(c.trackingObject) !== camera && selectedTracks(c).filter((t) => solvedPoint(c, t)).length >= 2);
  const DISTANCE = num('distance', 'Distance', '거리', 1, 0, 1e6, 0.1);
  op('clip.set_solution_scale', 'Set Solution Scale', '풀이 배율 설정', 'tool-measure', pair(false), (clip, p, ctx) => {
    const now = apart(clip);
    if (!(now > 1e-12) || !(p.distance > 0)) return false;
    clip.trackingObject.scale = p.distance / now;
    setFrame(ctx.doc, ctx.doc.frame);
    return true;
  }, [DISTANCE]);
  op('clip.apply_solution_scale', 'Apply Solution Scale', '풀이에 배율 적용', 'tool-scale', pair(true), (clip, p, ctx) => {
    const now = apart(clip);
    if (!(now > 1e-12) || !(p.distance > 0)) return false;
    transformSolve(clip, { scale: p.distance / now });
    poseSolve(ctx.doc, clip);
    setFrame(ctx.doc, ctx.doc.frame);
    return true;
  }, [DISTANCE]);

  // ─────────────── to the scene
  const cameraOf = (doc, clip) => getObject(doc, wholeClip(clip).solve?.cameraObject) ?? getObject(doc, doc.activeCamera) ?? null;
  op('clip.track_to_empty', 'Link Empty to Track', '트랙에 엠프티 연결', 'empty', chosen(), (clip, p, ctx) => {
    const { doc } = ctx;
    const camera = cameraOf(doc, clip);
    if (!camera) return say(ctx, 'CAMERA', 'The scene needs a camera', '장면에 카메라가 필요합니다');
    // At the scene's middle, whose distance from the camera they keep; from a camera that is there, a little way off.
    const eye = worldMatrix(doc, camera);
    const far = -new Vector3().applyMatrix4(eye.clone().invert()).z;
    const ahead = far > 1e-3 ? [0, 0, 0] : new Vector3(0, 0, -10).applyMatrix4(eye).toArray();
    const made = selectedTracks(clip).map((t) => {
      const c = { ...createConstraint('FOLLOW_TRACK'), clip: clip.id, track: t.name, object: clip.trackingObject?.name ?? '', camera: camera.id, use3D: false, undistorted: isDistorted(clipCamera(clip)) };
      return addObject(doc, { type: 'EMPTY', name: t.name, location: [...ahead], data: { display: 'PLAIN_AXES', size: 1 }, constraints: [c] });
    });
    selectOnly(doc, made.at(-1));
    doc.selected = made.map((o) => o.id);
    return true;
  });
  op('clip.bundles_to_mesh', '3D Markers to Mesh', '3D 마커를 메쉬로', 'mesh', solved, (clip, p, ctx) => {
    const { doc } = ctx;
    const verts = selectedTracks(clip).map((t) => solvedPoint(clip, t)).filter(Boolean).map((v) => [...v]);
    if (!verts.length) return false;
    const camera = cameraOf(doc, clip);
    const at = camera && solvedSpace(wholeClip(clip), clip.trackingObject?.name ?? '', worldMatrix(doc, camera), doc.frame);
    const [l, q, s] = [new Vector3(), new Quaternion(), new Vector3(1, 1, 1)];
    (at ?? new Matrix4()).decompose(l, q, s);
    const obj = addObject(doc, { type: 'MESH', name: 'Tracks', location: l.toArray(), rotation: rotationFromQuat(q, 'XYZ'), scale: s.toArray(), data: { verts, faces: [], edges: [] } });
    selectOnly(doc, obj);
    return true;
  });
  const MOTION = /^(CAMERA_SOLVER|OBJECT_SOLVER|FOLLOW_TRACK)$/;
  const lastMotion = (o) => (o.constraints ?? []).findLast((c) => MOTION.test(c.type));
  register({ id: 'clip.constraint_to_fcurve', en: 'Constraint to F-Curve', ko: '컨스트레인트를 키로 굽기', icon: 'keyframe', poll: (ctx) => ctx.doc.selected.some((id) => lastMotion(getObject(ctx.doc, id) ?? {})), exec: (ctx) => {
    const { doc } = ctx;
    let n = 0;
    // Cameras last: what follows a solved point goes by where its camera is put, which baking the camera changes.
    const chosenOnes = doc.selected.map((id) => getObject(doc, id)).sort((a, b) => (a?.type === 'CAMERA') - (b?.type === 'CAMERA'));
    for (const o of chosenOnes) {
      const c = o && lastMotion(o);
      const clip = c && ((doc.clips ?? []).find((x) => x.id === c.clip) ?? doc.clips?.[0]);
      if (!clip) continue;
      const tracks = trackingObject(clip, c.type === 'CAMERA_SOLVER' ? '' : c.object)?.view.tracks ?? [];
      const frames = tracks.flatMap(trackFrames);
      if (!frames.length) continue;
      const start = clip.start ?? 1;
      const seenBy = getObject(doc, c.camera ?? doc.activeCamera);
      const still = c.type === 'FOLLOW_TRACK' && c.use3D && !c.object && (seenBy?.id === clip.solve?.cameraObject || !Object.keys(seenBy?.anim?.fcurves ?? {}).length);
      bakeObject(doc, o, ...(still ? [doc.frame, doc.frame] : [Math.min(...frames) + start, Math.max(...frames) + start]));
      o.constraints = o.constraints.filter((x) => x !== c);
      if (still) { // A solved point stands still: it is put there, without keys.
        const at = (k) => o.anim.fcurves[k][0].v;
        [o.location, o.rotation] = ['location', 'rotation'].map((k) => [0, 1, 2].map((i) => at(`${k}.${i}`)));
        for (const k of ['location', 'rotation']) for (let i = 0; i < 3; i++) delete o.anim.fcurves[`${k}.${i}`];
      }
      n++;
    }
    setFrame(doc, doc.frame);
    return n ? undefined : 'CANCELLED';
  } });
  op('clip.set_scene_frames', 'Set Scene Frames', '장면 프레임 맞추기', 'clock', here, (clip, p, ctx) => { const { doc } = ctx; doc.frameStart = clip.start ?? 1; doc.frameEnd = doc.frameStart + Math.max(1, clipLength(clip)) - 1; });
  op('clip.set_active_clip', 'Set Active Clip', '활성 클립으로', 'ed-clip', here, (clip, p, ctx) => { const { doc } = ctx; doc.activeClip = clip.id; if (clip.width && clip.height) Object.assign(doc.render, { width: clip.width, height: clip.height }); });
  op('clip.set_viewport_background', 'Set as Camera Background', '카메라 배경으로', 'image', here, (clip, p, ctx) => {
    const { doc } = ctx;
    const camera = getObject(doc, doc.activeCamera);
    if (!camera?.data) return say(ctx, 'CAMERA', 'The scene needs a camera', '장면에 카메라가 필요합니다');
    const list = camera.data.backgrounds ?? [];
    const was = list.find((b) => b.source === 'CLIP');
    const now = { ...(was ?? { alpha: 0.5 }), source: 'CLIP', clip: clip.id, undistorted: isDistorted(clipCamera(clip)) };
    camera.data.backgrounds = was ? list.map((b) => (b === was ? now : b)) : [...list, now];
    camera.data.showBackgrounds = true;
    return true;
  });

  // ─────────────── stabilization
  const ofCamera = (need) => clips((c) => !c.trackingObject && need(c));
  for (const [part, list, index, en, ko] of [['', 'tracks', 'activeTrack', 'Stabilization', '안정화'], ['rotation_', 'rotationTracks', 'activeRotation', 'Rotation Stabilization', '회전 안정화']]) {
    const idsOf = (c) => c.stabilization?.[list] ?? [];
    op(`clip.stabilize_2d_${part}add`, `Add ${en} Tracks`, `${ko} 트랙 추가`, 'add', ofCamera((c) => selectedTracks(c).length > 0), (clip) => {
      const ids = idsOf(clip);
      const more = selectedTracks(clip).map((t) => t.id).filter((id) => !ids.includes(id));
      if (!more.length) return false;
      clip.stabilization = { ...stabilizationSettings(clip), [list]: [...ids, ...more] };
      return true;
    });
    op(`clip.stabilize_2d_${part}remove`, `Remove ${en} Track`, `${ko} 트랙 제거`, 'remove', ofCamera((c) => idsOf(c).length > 0), (clip, p) => {
      const ids = idsOf(clip);
      const at = Math.max(0, Math.min(ids.length - 1, p.index >= 0 ? p.index : clip.stabilization[index] ?? 0));
      const next = ids.filter((_, i) => i !== at);
      clip.stabilization = { ...stabilizationSettings(clip), [list]: next, [index]: Math.max(0, Math.min(next.length - 1, at)) };
      return true;
    }, [given('index', -1)]);
    op(`clip.stabilize_2d_${part}select`, `Select ${en} Tracks`, `${ko} 트랙 선택`, 'select-linked', ofCamera((c) => idsOf(c).length > 0), (clip) => { for (const t of clip.tracks) if (idsOf(clip).includes(t.id)) { t.sel = true; t.hide = false; } }, [], CHOOSE);
  }

  // ─────────────── frames
  op('clip.change_frame', 'Change Frame', '프레임 바꾸기', 'clock', here, (clip, p, ctx) => { if (p.frame == null) { viewOf(ctx)?.start?.('FRAME', {}); return false; } setFrame(ctx.doc, p.frame); return true; }, [given('frame', null, 'int')], CHOOSE);
  op('clip.frame_jump', 'Jump to Frame', '프레임으로 건너뛰기', 'last', here, (clip, p, ctx, frame) => {
    const start = clip.start ?? 1;
    let to = null;
    if (p.position === 'PATHSTART' || p.position === 'PATHEND') {
      const frames = activeTrack(clip) ? trackFrames(activeTrack(clip)) : [];
      to = (p.position === 'PATHSTART' ? frames[0] : frames.at(-1)) ?? null;
    } else if (clip.solve?.camera?.length) {
      const have = new Set(clip.solve.camera.map((c) => c.frame));
      const step = p.position === 'FAILEDPREV' ? -1 : 1;
      for (let f = ctx.doc.frame + step; f >= ctx.doc.frameStart && f <= ctx.doc.frameEnd && f >= start && f < start + clipLength(clip); f += step) if (!have.has(f)) { to = f - start; break; }
    }
    void frame;
    if (to == null) return false;
    setFrame(ctx.doc, to + start);
    return true;
  }, [choice('position', 'Position', '위치', 'PATHSTART', ['PATHSTART', 'PATHEND', 'FAILEDPREV', 'FAILNEXT'])], CHOOSE);

  // ─────────────── the graph: `knots` of a track are its chosen places there, { frame: 1 for X + 2 for Y }
  const errorAt = (clip) => (t, f) => { const p = reprojectTrack(clip, t, f); return p && Math.hypot(p[0] - t.points[f][0], p[1] - t.points[f][1]); };
  const graphed = (clip) => { const list = selectedTracks(clip); return list.length ? list : clip.tracks.filter((t) => !t.hide); };
  const chartSpot = (ctx, clip) => viewOf(ctx)?.chart?.toRegion ?? ((f, v) => [f + (clip.start ?? 1), v]);
  const modeOf = (ctx) => viewOf(ctx)?.state.graphMode ?? 'SPEED';
  const hasActive = clips((c) => Boolean(activeTrack(c)));
  const knotted = clips((c) => { const t = activeTrack(c); return Boolean(t && !t.lock && Object.keys(t.knots ?? {}).length); });
  op('clip.graph_select', 'Select Curve', '커브 선택', 'ed-graph', tracked, (clip, p, ctx) => {
    const spot = chartSpot(ctx, clip);
    const to = p.region ?? (p.location ? spot(p.location[0] - (clip.start ?? 1), p.location[1]) : null);
    if (!to) return false;
    const active = activeTrack(clip);
    let best = null;
    const look = (t, reach, knot) => { for (const { axis, points } of curvesOf(t, modeOf(ctx), errorAt(clip))) for (const [f, v] of points) { const s = spot(f, v); const d = Math.hypot(s[0] - to[0], s[1] - to[1]); if (d <= reach && (!best || d < best.d)) best = { d, t, f, bits: axis < 0 ? 3 : 1 << axis, knot }; } };
    if (active?.sel) look(active, 10, true);
    if (!best) for (const t of graphed(clip)) look(t, 14, false);
    if (!best) { if (p.extend || !active) return false; delete active.knots; return true; }
    if (best.knot) {
      const was = active.knots?.[best.f] ?? 0;
      if (!p.extend) active.knots = { [best.f]: best.bits }; else { const now = was & best.bits ? was & ~best.bits : was | best.bits; active.knots = { ...active.knots, [best.f]: now }; if (!now) delete active.knots[best.f]; }
      return true;
    }
    if (p.extend && best.t.sel) { best.t.sel = false; return true; }
    if (!p.extend) { for (const t of clip.tracks) { t.sel = false; delete t.knots; } }
    take(clip, best.t);
    return true;
  }, [LOCATION, given('region', null, 'vec2'), bool('extend', 'Extend', '추가')], CHOOSE);
  op('clip.graph_select_box', 'Box Select Knots', '지점 박스 선택', 'tool-box', hasActive, (clip, p, ctx) => {
    const inside = AREAS[0][3](p);
    if (!inside) { viewOf(ctx)?.start?.('BOX', { mode: p.deselect ? 'SUB' : p.extend ? 'ADD' : 'SET', id: 'clip.graph_select_box' }); return false; }
    const t = activeTrack(clip);
    const spot = chartSpot(ctx, clip);
    const knots = p.extend || p.deselect ? { ...t.knots } : {};
    for (const { axis, points } of curvesOf(t, modeOf(ctx), errorAt(clip))) for (const [f, v] of points) if (inside(...spot(f, v))) { const bits = axis < 0 ? 3 : 1 << axis; knots[f] = p.deselect ? (knots[f] ?? 0) & ~bits : (knots[f] ?? 0) | bits; if (!knots[f]) delete knots[f]; }
    t.knots = knots;
    return true;
  }, [...AREAS[0][2], given('deselect', false), given('extend', true)], CHOOSE);
  op('clip.graph_select_all_markers', 'Select All Knots', '모든 지점 선택', 'select-all', hasActive, (clip, p) => {
    const t = activeTrack(clip);
    const frames = trackFrames(t);
    const on = p.action === 'SELECT' || (p.action === 'TOGGLE' && !Object.keys(t.knots ?? {}).length);
    t.knots = Object.fromEntries(frames.map((f) => [f, p.action === 'INVERT' ? 3 & ~(t.knots?.[f] ?? 0) : on ? 3 : 0]).filter(([, b]) => b));
  }, [choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])], CHOOSE);
  op('clip.graph_delete_curve', 'Delete Curve', '커브 삭제', 'delete', hasActive, (clip) => { const t = activeTrack(clip); if (t.lock) return false; dropTracks(clip, [t]); return true; }, [given('confirm', true)]);
  const atKnots = (clip, fn) => { const t = activeTrack(clip); const hit = Object.keys(t.knots ?? {}).map(Number).filter((f) => t.points[f]); return hit.map((f) => fn(t, f)).some((x) => x !== false); };
  op('clip.graph_delete_knot', 'Delete Knots', '지점 삭제', 'delete', knotted, (clip) => {
    const t = activeTrack(clip);
    const done = atKnots(clip, deleteMarker);
    delete t.knots;
    if (!Object.keys(t.points).length) dropTracks(clip, [t]);
    for (const plane of clip.planes ?? []) if (plane.tracks.includes(t.id)) solvePlane(clip, plane);
    return done;
  });
  op('clip.graph_disable_markers', 'Enable/Disable Knots', '지점 켜기/끄기', 'eye', knotted, (clip, p) => atKnots(clip, (t, f) => switchMarker(t, f, p.action)), [choice('action', 'Action', '동작', 'DISABLE', ['DISABLE', 'ENABLE', 'TOGGLE'])]);

  // ─────────────── the view
  const looking = (id, en, ko, icon, exec, props = [], need = Boolean) => register({ id, en, ko, icon, undo: false, poll: (ctx) => need(viewOf(ctx)), props, exec: (ctx, p) => { const view = viewOf(ctx); if (exec(view, p, ctx) === false) return 'CANCELLED'; view.refresh?.(); return undefined; } });
  const charted = (kind) => (view) => view?.state.view === kind;
  looking('clip.graph_view_all', 'Frame All Curves', '모든 커브 보기', 'fullscreen', ({ state }) => { state.range = null; state.values = null; }, [], charted('GRAPH'));
  looking('clip.dopesheet_view_all', 'Frame All Channels', '모든 채널 보기', 'fullscreen', ({ state }) => { state.range = null; state.scroll = 0; }, [], charted('DOPESHEET'));
  looking('clip.graph_center_current_frame', 'Center Current Frame', '현재 프레임을 가운데로', 'move4', ({ state }, p, ctx) => {
    const clip = clipById(ctx.doc);
    if (!clip) return false;
    const [a, b] = state.range ?? [-0.5, Math.max(1, clipLength(clip)) - 0.5];
    const f = ctx.doc.frame - (clip.start ?? 1);
    state.range = [f - (b - a) / 2, f + (b - a) / 2];
    return true;
  }, [], (view) => Boolean(view) && view.state.view !== 'CLIP');
  op('clip.dopesheet_select_channel', 'Select Channel', '채널 선택', 'ed-dopesheet', tracked, (clip, p, ctx) => {
    const state = viewOf(ctx)?.state ?? {};
    const rows = dopeRows(clip, { sort: state.dopeSort, invert: state.dopeInvert, selected: state.dopeSelected, hidden: state.dopeHidden });
    // A script's place is down from the first row, 20 to each.
    const t = rows[p.row ?? Math.floor(-(p.location?.[1] ?? 0) / 20)];
    if (!t) return false;
    if (p.extend) t.sel = !t.sel; else { deselect(clip); t.sel = true; }
    if (t.sel) { t.hide = false; clip.activeTrack = t.id; }
    return true;
  }, [LOCATION, given('row', null, 'int'), bool('extend', 'Extend', '추가')], CHOOSE);

  looking('clip.view_all', 'Frame All', '전체 보기', 'fullscreen', (view, p) => frameAll(view, p.fit_view), [bool('fit_view', 'Fit View', '화면에 맞추기')]);
  looking('clip.view_selected', 'Frame Selected', '선택 보기', 'search', (view, p, ctx) => { const places = chosenPlaces(view, ctx); return frameSelected(view, places); });
  looking('clip.view_center_cursor', 'Center View to Cursor', '커서를 가운데로', 'tool-cursor', (view) => centreView(view, view.cursor()));
  looking('clip.view_pan', 'Pan View', '화면 밀기', 'hand', (view, p) => { if (!p.offset) { view.start?.('PAN', {}); return false; } const k = viewScale(view); view.state.pan = [view.state.pan[0] - p.offset[0] * k, view.state.pan[1] + p.offset[1] * k]; return true; }, [given('offset', null, 'vec2')]);
  const about = (view, p) => { if (!p.location) return null; const [x, y] = view.toRegion([p.location[0] * view.picture[0], (1 - p.location[1]) * view.picture[1]]); return [x, view.size[1] - y]; };
  looking('clip.view_zoom', 'View Zoom', '화면 배율', 'search', (view, p) => { if (p.factor == null) { view.start?.('ZOOM', {}); return false; } setViewScale(view, viewScale(view) * (1 + p.factor)); return true; }, [given('factor', null, 'number'), given('use_cursor_init', true)]);
  looking('clip.view_zoom_in', 'Zoom In', '확대', 'add', (view, p) => setViewScale(view, viewScale(view) * 2 ** (1 / 3), about(view, p)), [LOCATION]);
  looking('clip.view_zoom_out', 'Zoom Out', '축소', 'remove', (view, p) => setViewScale(view, viewScale(view) / 2 ** (1 / 3), about(view, p)), [LOCATION]);
  looking('clip.view_zoom_ratio', 'View Zoom Ratio', '배율 지정', 'search', (view, p) => (p.ratio > 0 ? setViewScale(view, p.ratio) : false), [num('ratio', 'Ratio', '배율', 1, 0, 64, 0.25)]);
  looking('clip.cursor_set', 'Set 2D Cursor', '2D 커서 놓기', 'tool-cursor', (view, p) => {
    const at = p.location ? [p.location[0] * view.picture[0], (1 - p.location[1]) * view.picture[1]] : view.pointer?.();
    if (!at) return false;
    view.state.cursor = [at[0] / view.picture[0], at[1] / view.picture[1]];
    return true;
  }, [LOCATION]);
  looking('clip.lock_selection_toggle', 'Lock to Selection', '선택에 고정', 'lock', ({ state }) => { state.lockSelection = !state.lockSelection; state.lockPan = [0, 0]; });
  looking('clip.mode_set', 'Set Clip Mode', '클립 모드 설정', 'mask', (view, p) => { const mode = p.mode === 'MASK' ? 'MASK' : 'TRACK'; if (view.state.mode === mode) return false; view.state.mode = mode; if (mode === 'MASK') view.state.view = 'CLIP'; return true; }, [choice('mode', 'Mode', '모드', 'TRACKING', ['TRACKING', 'MASK'])]);
}
export { CAMERA_OBJECT };
