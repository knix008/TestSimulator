// Movie clips and masks of a .blend file: tracks with their markers, tracking objects, plane tracks, the lens, solved cameras, stabilization,
// annotations as areas, and curves with their shape keys and what they follow. The pictures of a clip are always outside files: the clip comes
// without them and says in `missing` where they were; src/ui/editors/clipfiles.js finds them or asks for them.
//
// There places go up from the lower left corner, 0 to 1 over the picture (for masks over a square as wide as its longer side), and a clip's
// frames count from 1; here they are pixels from the upper left corner, and frames from 0.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { follow, listOf, record } from './blendfile.js';
import { recordAt, tidy } from './blendsettings.js';
import { newId } from './doc.js';
import { DISTORTION_TERMS, defaultClipCamera } from './lensdist.js';
import { MASK_BLENDS, createMask, createMaskLayer, flatten } from './mask.js';
import { fromMaskSquare } from './maskops.js';
import { freeName } from './opprops.js';
import { CAMERA_OBJECT, objectView } from './trackobjects.js';
import { MOTION_MODELS, box, trackDefaults } from './tracktools.js';

const MOVIE = 2;
const TRACK = { SOLVED: 2, NO_RED: 4, NO_GREEN: 8, NO_BLUE: 16, HIDDEN: 32, LOCKED: 64, COLORED: 128, STEADY: 256, STEADY_TURN: 4096 };
const FOLLOW = { PREPASS: 1, NORMALIZE: 4, MASKED: 8 };
const MARKER = { OFF: 1, FOUND: 2 };
const CAMERA_FLAG = 1;
const STEADY = { ON: 1, AUTOSCALE: 2, TURN: 4, SCALE: 8 };
const LENSES = ['POLYNOMIAL', 'DIVISION_INVERSE', 'HALF_PICTURE', 'BROWN'];
const REFINE = { 1: ['focal'], 2: ['principal'], 4: ['k1', 'k2'], 8: ['p1', 'p2'] };
const BLENDS = ['ADD', 'SUBTRACT', 'LIGHTEN', 'DARKEN', 'MULTIPLY', 'REPLACE', 'DIFFERENCE', 'MERGE_ADD', 'MERGE_SUBTRACT'];
const FALLOFFS = { 0: 'SMOOTH', 1: 'SPHERE', 2: 'ROOT', 3: 'SHARP', 4: 'LINEAR', 7: 'INVERSE_SQUARE' };
const HANDLES = { 0: 'FREE', 1: 'AUTO', 2: 'VECTOR', 3: 'ALIGNED', 4: 'AUTO', 5: 'ALIGNED_DOUBLESIDE' };
const PLANE_PARENT = 1;
const KEY_NUMBERS = 8;
/** Ours ← theirs: the corners of a pattern or a plane go round from the lower left there, from the upper left here. */
const CORNERS = [3, 2, 1, 0];

const nameOf = (id, def) => (id.sub('id')?.get('name') ?? '').slice(2) || def;
const bare = (path) => path.split(/[\\/]/).pop();
/** The rows of an array a pointer leads to. */
function rows(file, pointer, count) {
  const block = follow(file, pointer);
  if (!block) return [];
  const struct = file.structs[block.index];
  return Array.from({ length: Math.min(count, Math.floor(block.size / struct.size)) }, (_, i) => record(file, struct, block.data + i * struct.size));
}

/** The files of a run of pictures: the number in the first one's name goes on. */
export function runNames(path, count, offset = 0) {
  const first = bare(path);
  const m = /^(.*?)(\d+)(\D*)$/.exec(first);
  return Array.from({ length: count }, (_, i) => (m ? `${m[1]}${String(Math.max(0, Number(m[2]) + i + offset)).padStart(m[2].length, '0')}${m[3]}` : first));
}

/** Outlines drawn as an annotation: each stroke of what each layer shows first, as [[x, y]…] there. */
function strokes(file, pointer) {
  const note = recordAt(file, pointer);
  if (!note) return [];
  return listOf(file, note.sub('layers')).flatMap((layer) => {
    const sheet = recordAt(file, layer.get('actframe')) ?? listOf(file, layer.sub('frames'))[0];
    return listOf(file, sheet?.sub('strokes')).map((s) => rows(file, s.get('points'), s.get('totpoints') ?? 0).map((p) => [p.get('x'), p.get('y')])).filter((path) => path.length > 2);
  });
}

function readLens(camera, w, h) {
  const out = { ...defaultClipCamera(), still: true };
  if (!camera) return out;
  const focal = camera.get('focal') || (35 / 36) * w;
  out.sensor = tidy(camera.get('sensor_width') || 36);
  out.lens = tidy((focal * out.sensor) / w);
  out.aspect = tidy(camera.get('pixel_aspect') || 1);
  const off = camera.has('principal_point') ? (camera.get('principal_point') ?? [0, 0]).map((v, k) => (v * [w, h][k]) / 2) : (camera.get('principal') ?? [w / 2, h / 2]).map((v, k) => v - [w, h][k] / 2);
  if (Math.abs(off[0]) > 1e-4) out.cx = tidy(w / 2 + off[0]);
  if (Math.abs(off[1]) > 1e-4) out.cy = tidy(h / 2 - off[1]);
  const model = LENSES[camera.get('distortion_model') ?? 0] ?? 'POLYNOMIAL';
  if (model === 'HALF_PICTURE') {
    // The division model with its radius counted in halves of the picture's longer side instead of focal lengths.
    const k = (focal / (Math.max(w, h) / 2)) ** 2;
    Object.assign(out, { model: 'DIVISION', k1: (camera.get('nuke_k1') ?? 0) * k, k2: (camera.get('nuke_k2') ?? 0) * k * k });
    return out;
  }
  out.model = model;
  const prefix = { POLYNOMIAL: '', DIVISION_INVERSE: 'division_', BROWN: 'brown_' }[model];
  for (const term of DISTORTION_TERMS[model]) out[term] = tidy(camera.get(`${prefix}${term}`) ?? 0);
  // The two that lean the picture go by the other axis each, and up is up there.
  if (model === 'BROWN') [out.p1, out.p2] = [-out.p2 || 0, out.p1];
  return out;
}

function readTrack(file, t, w, h) {
  const flag = t.get('flag') ?? 0;
  const follows = t.get('algorithm_flag') ?? 0;
  // What is aimed at may lie beside the pattern: the marker is put there, and the pattern stays where it is.
  const aside = [(t.get('offset')?.[0] ?? 0) * w, -(t.get('offset')?.[1] ?? 0) * h];
  const round = ([x, y]) => [tidy(x * w - aside[0]), tidy(-y * h - aside[1])];
  const track = {
    id: newId('trk'), name: t.get('name') || 'Track', points: {}, keys: {}, score: 1, model: MOTION_MODELS[t.get('motion_model') ?? 0] ?? 'LOCATION', match: t.get('pattern_match') ? 'PREVIOUS' : 'KEYFRAME',
    minCorrelation: tidy(t.get('minimum_correlation') ?? 0.75), margin: t.get('margin') ?? 0, frameLimit: t.get('frames_limit') ?? 0, weight: tidy(t.get('weight') ?? 1), steadyWeight: tidy(t.get('weight_stab') ?? 1),
    red: !(flag & TRACK.NO_RED), green: !(flag & TRACK.NO_GREEN), blue: !(flag & TRACK.NO_BLUE), prepass: Boolean(follows & FOLLOW.PREPASS), normalize: Boolean(follows & FOLLOW.NORMALIZE), useMask: Boolean(follows & FOLLOW.MASKED),
    ...(flag & TRACK.HIDDEN ? { hide: true } : {}), ...(flag & TRACK.LOCKED ? { lock: true } : {}), ...(flag & 1 ? { sel: true } : {}), ...(flag & TRACK.COLORED ? { color: tidy([...t.get('color')]) } : {}),
  };
  const shapes = {};
  for (const m of rows(file, t.get('markers'), t.get('markersnr') ?? 0)) {
    const f = m.get('framenr') - 1;
    const [x, y] = m.get('pos');
    track.points[f] = [tidy(x * w + aside[0]), tidy((1 - y) * h + aside[1])];
    if (!((m.get('flag') ?? 0) & MARKER.FOUND)) track.keys[f] = true;
    if ((m.get('flag') ?? 0) & MARKER.OFF) (track.off ??= {})[f] = true;
    const corners = m.get('pattern_corners');
    const [low, high] = [m.get('pat_min') ?? t.get('pat_min'), m.get('pat_max') ?? t.get('pat_max')];
    shapes[f] = corners ? CORNERS.map((i) => round([corners[i * 2], corners[i * 2 + 1]])) : [[low[0], high[1]], high, [high[0], low[1]], low].map(round);
    const [from, to] = [m.get('search_min') ?? t.get('search_min'), m.get('search_max') ?? t.get('search_max')];
    if (!track.search && to?.[0] > from?.[0]) { const [a, b] = [round([from[0], to[1]]), round([to[0], from[1]])]; track.search = [...a, ...b]; }
  }
  const frames = Object.keys(shapes).map(Number).sort((a, b) => a - b);
  if (frames.length) {
    track.pattern = shapes[frames[0]];
    const other = frames.filter((f) => shapes[f].some((p, i) => p.some((v, k) => Math.abs(v - track.pattern[i][k]) > 1e-3)));
    if (other.length) track.shapes = Object.fromEntries(frames.map((f) => [f, shapes[f]]));
  }
  track.search ??= [...trackDefaults().search];
  const areas = strokes(file, t.get('gpd')).map((path) => path.map(round));
  if (areas.length) track.areas = areas;
  return track;
}

function readPlane(file, p, w, h, length, byPointer, image) {
  const plane = { id: newId('pln'), name: p.get('name') || 'Plane Track', tracks: [], keys: {}, corners: {}, image: image?.(p.get('image')) ?? null, opacity: tidy(p.get('image_opacity') ?? 1), hide: Boolean((p.get('flag') ?? 0) & 2), ...((p.get('flag') ?? 0) & 1 ? { sel: true } : {}) };
  const list = follow(file, p.get('point_tracks'));
  for (let i = 0; list && i < (p.get('point_tracksnr') ?? 0); i++) { const track = byPointer.get(file.ptr(list.data + i * file.pointer)); if (track) plane.tracks.push(track.id); }
  const markers = rows(file, p.get('markers'), p.get('markersnr') ?? 0).map((m) => ({ f: m.get('framenr') - 1, flag: m.get('flag') ?? 0, corners: CORNERS.map((i) => { const [x, y] = m.get('corners').slice(i * 2, i * 2 + 2); return [tidy(x * w), tidy((1 - y) * h)]; }) })).sort((a, b) => a.f - b.f);
  // What it was last holds to the next marker, and what it is first before that.
  for (let f = 0; f < length; f++) { const m = markers.findLast((x) => x.f <= f) ?? markers[0]; if (m && !(m.flag & MARKER.OFF)) plane.corners[f] = m.corners.map((c) => [...c]); }
  for (const m of markers) if (!(m.flag & MARKER.FOUND) && m.f >= 0) plane.keys[m.f] = m.corners.map((c) => [...c]);
  if (!Object.keys(plane.keys).length && markers.length) plane.keys[Math.max(0, markers[0].f)] = markers[0].corners.map((c) => [...c]);
  return plane;
}

/** A solve as clip.solve keeps one. The scene's objects that follow it do so by their own constraints. */
function readSolve(file, how, tracks, records, start, tripod) {
  if (!how || !((how.get('flag') ?? 0) & 1)) return null;
  const cameras = rows(file, how.get('cameras'), how.get('camnr') ?? 0);
  if (!cameras.length) return null;
  const path = cameras.map((c) => {
    const [location, turn, size] = [new Vector3(), new Quaternion(), new Vector3()];
    new Matrix4().fromArray(c.get('mat').flat()).decompose(location, turn, size);
    return { frame: c.get('framenr') - 1 + start, location: location.toArray(), quaternion: turn.toArray() };
  });
  return {
    kind: tripod ? 'TRIPOD' : 'PERSPECTIVE', error: how.get('error') ?? 0, frames: path.map((c) => c.frame - start), points: records.map((t) => ((t.get('flag') ?? 0) & TRACK.SOLVED ? [...t.get('bundle_pos')] : null)), trackIds: tracks.map((t) => t.id),
    trackErrors: records.map((t) => t.get('error') ?? 0), frameErrors: cameras.map((c) => c.get('error') ?? 0), outliers: 0, keyframes: null, orthoScale: null, camera: path, empties: [], cameraObject: null,
  };
}

function readStabilization(s, tracks, records, w, h) {
  if (!s) return null;
  const flag = s.get('flag') ?? 0;
  const withFlag = (bit) => tracks.filter((_, i) => (records[i].get('flag') ?? 0) & bit).map((t) => t.id);
  const [place, turn] = [withFlag(TRACK.STEADY), withFlag(TRACK.STEADY_TURN)];
  if (!(flag & STEADY.ON) && !place.length && !turn.length) return null;
  const target = s.get('target_pos') ?? [0, 0];
  return {
    use: Boolean(flag & STEADY.ON), around: 'TRACKS', tracks: place.length ? place : null, rotationTracks: turn.length ? turn : null, anchor: (s.get('anchor_frame') ?? 1) - 1, useRotation: Boolean(flag & STEADY.TURN), useScale: Boolean(flag & STEADY.SCALE),
    autoscale: Boolean(flag & STEADY.AUTOSCALE), maxScale: tidy(s.get('maxscale') || 2), influenceLocation: tidy(s.get('locinf') ?? 1), influenceRotation: tidy(s.get('rotinf') ?? 1), influenceScale: tidy(s.get('scaleinf') ?? 1),
    offsetX: tidy(target[0] * w), offsetY: tidy(-target[1] * h) || 0, angle: tidy(-(s.get('target_rot') ?? 0)) || 0, scale: tidy(s.get('scale') || 1),
  };
}

function readClip(file, doc, b, { size, image, say }) {
  const path = b.get('name') ?? b.get('filepath') ?? '';
  const [w, h] = (b.get('lastsize') ?? []).every((v) => v > 0) ? b.get('lastsize') : size;
  const start = b.get('start_frame') ?? 1;
  const tracking = b.sub('tracking');
  const settings = tracking?.sub('settings');
  const clip = { id: newId('clip'), name: freeName((doc.clips ??= []).map((c) => c.name), nameOf(b, 'Clip')), kind: b.get('source') === MOVIE ? 'VIDEO' : 'IMAGES', width: w, height: h, fps: doc.fps || 24, start, tracks: [], missing: path };
  const space = b.sub('colorspace_settings')?.get('name');
  if (space && !/^(sRGB|Linear Rec\.709|Non-Color)$/.test(space)) say(`Clip ${clip.name}: its colours are in the space "${space}", they are taken as sRGB`);
  const tripod = Boolean((settings?.get('motion_flag') ?? 0) & 1);

  const objects = tracking ? listOf(file, tracking.sub('objects')) : [];
  const isCamera = (o) => (o.get('flag') ?? 0) & CAMERA_FLAG || (o.get('name') === CAMERA_OBJECT && !objects.some((x) => (x.get('flag') ?? 0) & CAMERA_FLAG));
  const own = objects.find(isCamera);
  const ids = new Map(); // a track or plane of the file → ours
  const listsOf = (o) => { const records = o ? listOf(file, o.sub('tracks')) : []; return { records, planes: o ? listOf(file, o.sub('plane_tracks')) : [], how: o?.sub('reconstruction') }; };
  let main = listsOf(own);
  // Older files keep what belongs to the camera beside the objects.
  if (tracking && !main.records.length) main = { records: listOf(file, tracking.sub('tracks')), planes: listOf(file, tracking.sub('plane_tracks')), how: tracking.sub('reconstruction') };
  const others = objects.filter((o) => !isCamera(o));
  let length = b.get('len') ?? 0;
  if (!(length > 0)) for (const t of [main, ...others.map(listsOf)].flatMap((l) => l.records)) for (const m of rows(file, t.get('markers'), t.get('markersnr') ?? 0)) length = Math.max(length, m.get('framenr'));
  length = Math.max(1, length);
  if (clip.kind === 'VIDEO') Object.assign(clip, { dataUrl: '', length }); else clip.frames = runNames(path, length, b.get('frame_offset') ?? 0).map((name) => ({ name }));

  const fill = (to, { records, planes, how }) => {
    to.tracks = records.map((t) => { const track = readTrack(file, t, w, h); ids.set(t.address, track); return track; });
    to.planes = planes.map((p) => { const plane = readPlane(file, p, w, h, length, ids, image); ids.set(p.address, plane); return plane; });
    to.solve = readSolve(file, how, to.tracks, records, start, tripod);
  };
  const solving = (o) => {
    const bits = settings?.get('refine_camera_intrinsics') ?? settings?.get('refine_intrinsics') ?? 0;
    const chosen = Boolean((settings?.get('reconstruction_flag') ?? 0) & 2);
    const at = (k) => { const f = (o?.get(`keyframe${k}`) || settings?.get(`keyframe${k}`)) ?? 0; return chosen || !f ? null : f - 1; };
    return { model: tripod ? 'TRIPOD' : 'PERSPECTIVE', refine: Object.fromEntries(Object.entries(REFINE).flatMap(([bit, names]) => (bits & bit ? names.map((n) => [n, true]) : []))), keyframeA: at(1), keyframeB: at(2) };
  };
  const activeOf = (o, kind) => ids.get(o?.get(`active_${kind}`) ?? tracking?.get(kind === 'track' ? 'act_track' : 'act_plane_track'))?.id ?? null;
  fill(clip, main);
  clip.solveSettings = solving(own);
  clip.camera = readLens(tracking?.sub('camera'), w, h);
  Object.assign(clip, { activeTrack: activeOf(own, 'track'), activePlane: activeOf(own, 'plane_track') });
  clip.objects = others.map((o) => {
    const object = { id: newId('trkobj'), name: o.get('name') || 'Object', scale: tidy(o.get('scale') || 1) };
    fill(object, listsOf(o));
    return Object.assign(object, { solveSettings: solving(o), activeTrack: activeOf(o, 'track'), activePlane: activeOf(o, 'plane_track') });
  });
  for (const o of clip.objects) objectView(clip, o);
  const steady = readStabilization(tracking?.sub('stabilization'), clip.tracks, main.records, w, h);
  if (steady) clip.stabilization = steady;
  const areas = strokes(file, b.get('gpd')).map((p) => p.map(([x, y]) => [tidy(x * w), tidy((1 - y) * h)]));
  if (areas.length) clip.areas = areas;
  if (settings) {
    const [flag, follows] = [settings.get('default_flag') ?? 0, settings.get('default_algorithm_flag') ?? 0];
    const [pattern, search] = [(settings.get('default_pattern_size') || 21) / 2, (settings.get('default_search_size') || 71) / 2];
    clip.trackDefaults = {
      ...trackDefaults(), model: MOTION_MODELS[settings.get('default_motion_model') ?? 0] ?? 'LOCATION', match: settings.get('default_pattern_match') ? 'PREVIOUS' : 'KEYFRAME', pattern: box(pattern), search: [-search, -search, search, search],
      minCorrelation: tidy(settings.get('default_minimum_correlation') ?? 0.75), margin: settings.get('default_margin') ?? 0, frameLimit: settings.get('default_frames_limit') ?? 0, weight: tidy(settings.get('default_weight') ?? 1),
      red: !(flag & TRACK.NO_RED), green: !(flag & TRACK.NO_GREEN), blue: !(flag & TRACK.NO_BLUE), prepass: Boolean(follows & FOLLOW.PREPASS), normalize: Boolean(follows & FOLLOW.NORMALIZE), useMask: Boolean(follows & FOLLOW.MASKED),
    };
  }
  doc.clips.push(clip);
  return clip;
}

// ─────────────── masks

function readMask(file, doc, b, { size, clipOf, say }) {
  const name = nameOf(b, 'Mask');
  const mask = createMask(doc, name);
  mask.layers = [];
  const layers = listOf(file, b.sub('masklayers'));
  // Over which picture it was drawn, only what it follows says; else it is the one being rendered.
  const splinesOf = (l) => listOf(file, l.sub('splines')).map((s) => ({ s, points: rows(file, s.get('points'), s.get('tot_point') ?? 0) }));
  const all = layers.map(splinesOf);
  const followed = all.flat().flatMap(({ points }) => points.map((p) => p.sub('parent')?.get('id'))).map((p) => p && clipOf(p)).find(Boolean);
  const picture = followed ? [followed.width, followed.height] : size;
  const at = (p) => tidy(fromMaskSquare(picture, p));
  const wide = Math.max(...picture) / picture[0];
  const parentOf = (p) => {
    const parent = p.sub('parent');
    const clip = parent?.get('id') && parent.get('sub_parent') ? clipOf(parent.get('id')) : null;
    if (!clip) return null;
    const of = !parent.get('parent') || parent.get('parent') === CAMERA_OBJECT ? clip : clip.objects.find((o) => o.name === parent.get('parent'));
    const plane = parent.get('type') === PLANE_PARENT;
    const target = (plane ? of?.planes : of?.tracks)?.find((x) => x.name === parent.get('sub_parent'));
    if (!target) { say(`Mask ${name}: it follows ${parent.get('sub_parent')}, which is not there`); return null; }
    const corners = parent.get('parent_corners_orig');
    return { clip: clip.id, track: plane ? null : target.id, plane: plane ? target.id : null, frame: 0, orig: plane ? CORNERS.map((i) => tidy([corners[i * 2], 1 - corners[i * 2 + 1]])) : at(parent.get('parent_orig')) };
  };
  layers.forEach((l, n) => {
    const layer = createMaskLayer(mask, l.get('name') || 'Layer');
    const flag = l.get('flag') ?? 0;
    const hidden = l.get('restrictflag') ?? 0;
    const blend = BLENDS[l.get('blend') ?? 0];
    Object.assign(layer, { hide: Boolean(hidden & 1), lock: Boolean(hidden & 2 || flag & 16), opacity: tidy(l.get('alpha') ?? 1), blend: MASK_BLENDS.includes(blend) ? blend : 'MERGE_ADD', invert: Boolean((l.get('blend_flag') ?? 0) & 1), falloff: FALLOFFS[l.get('falloff') ?? 0] ?? 'SMOOTH' });
    if (Boolean(hidden & 4) !== layer.hide) layer.hideRender = Boolean(hidden & 4);
    if (!(flag & 64)) layer.holes = true;
    if (!(flag & 128)) layer.overlap = false;
    const [w, h] = picture;
    for (const { s, points } of all[n]) {
      const spline = {
        id: newId('msp'), cyclic: Boolean((s.get('flag') ?? 0) & 2), fill: !((s.get('flag') ?? 0) & 4), ...(Math.abs(w / h - 1) > 1e-9 ? { aspect: w / h } : {}), parent: null, ...(s.get('weight_interp') === 2 ? { ease: true } : {}), ...(s.get('offset_mode') === 1 ? { featherOffset: 'SMOOTH' } : {}),
        points: points.map((p) => {
          const z = p.sub('bezt');
          const vec = z.get('vec').flat();
          const more = rows(file, p.get('uw'), p.get('tot_uw') ?? 0).map((x) => ({ u: tidy(x.get('u')), w: tidy(x.get('w')) })).sort((x, y) => x.u - y.u);
          return { co: at(vec.slice(3, 5)), hl: at(vec.slice(0, 2)), hr: at(vec.slice(6, 8)), type: HANDLES[z.get('h1')] ?? 'FREE', feather: tidy((z.get('weight') ?? 0) * wide), sel: false, ...(more.length ? { feathers: more } : {}) };
        }),
      };
      const parents = points.map(parentOf);
      if (parents.length && parents.every((p) => p && JSON.stringify(p) === JSON.stringify(parents[0]))) spline.parent = parents[0]; else parents.forEach((p, i) => { if (p) spline.points[i].parent = p; });
      layer.splines.push(spline);
    }
    // A key has the points of all its curves in a row, eight numbers each.
    for (const key of listOf(file, l.sub('splines_shapes'))) {
      const block = follow(file, key.get('data'));
      if (!block || key.get('tot_vert') !== all[n].reduce((sum, x) => sum + x.points.length, 0)) continue;
      const number = (i) => file.view.getFloat32(block.data + i * 4, file.little);
      let o = 0;
      const shape = layer.splines.map((s) => flatten({ points: s.points.map(() => { const v = Array.from({ length: KEY_NUMBERS }, (_, i) => number(o + i)); o += KEY_NUMBERS; return { hl: at(v.slice(0, 2)), co: at(v.slice(2, 4)), hr: at(v.slice(4, 6)), feather: tidy(v[6] * wide) }; }) }));
      layer.keys.push({ f: key.get('frame'), interp: 'LINEAR', shape });
    }
    layer.keys.sort((x, y) => x.f - y.f);
    // A closed curve that goes round the other way shows no feather there.
    layer.splines.forEach((s, i) => {
      if (!s.cyclic || s.points.reduce((sum, p, k) => { const q = s.points[(k + 1) % s.points.length]; return sum + p.co[0] * q.co[1] - q.co[0] * p.co[1]; }, 0) >= 0) return;
      for (const p of s.points) { p.feather = 0; delete p.feathers; }
      for (const key of layer.keys) key.shape[i] = key.shape[i].map((v, k) => (k % 7 === 6 ? 0 : v));
    });
  });
  mask.active = mask.layers[b.get('masklay_act') ?? 0]?.id ?? mask.layers.at(-1)?.id ?? null;
  return mask;
}

/**
 * Reads the movie clips and masks of a file into the document. `scene` is the scene shown there, `size` what it renders, `image(pointer)` gives the id
 * of a picture. Returns { clip, mask, scene, active, clips }: ids by pointer, the id of the scene's own clip ('' when it is the one being worked on here,
 * 'none' without one), and the clips that were read.
 */
export function readFootage(file, doc, { scene = null, size = null, image = null, say = () => {} } = {}) {
  const [clips, masks] = [new Map(), new Map()];
  const shown = size?.every((v) => v > 0) ? size : [doc.render.width, doc.render.height];
  const each = (code, struct, fn) => { for (const b of file.blocks) if (b.code === code && file.structs[b.index].name === struct) fn(b.old, record(file, file.structs[b.index], b.data)); };
  each('MC', 'MovieClip', (old, b) => clips.set(old, readClip(file, doc, b, { size: shown, image, say })));
  const own = clips.get(scene?.get('clip'));
  const clipOf = (pointer) => clips.get(pointer) ?? null;
  each('MS', 'Mask', (old, b) => masks.set(old, readMask(file, doc, b, { size: own ? [own.width, own.height] : shown, clipOf, say })));
  if (own && !doc.clips.some((c) => c.id === doc.activeClip && c.kind !== 'SOUND')) doc.activeClip = own.id;
  return { clip: (pointer) => clips.get(pointer)?.id ?? null, mask: (pointer) => masks.get(pointer)?.id ?? null, scene: !own ? 'none' : doc.activeClip === own.id ? '' : own.id, active: own?.id ?? null, clips: [...clips.values()] };
}
