// The operators of the Movie Clip Editor that need no pictures: from tracks to the scene, the solved scene's place, what is done to
// tracks, planes and stabilization, and masks. The ones that read frames are in src/ui/editors/cliptrack.js.
import { Matrix4, Quaternion, Vector3 } from 'three';
import * as anim from './anim.js';
import { solvePerspective } from './camsolve.js';
import { addObject, defaultCamera, newId, removeObject, rotationFromQuat, setFrame } from './doc.js';
import { clipCamera, distortPoint, intrinsicsOf, isDistorted } from './lensdist.js';
import { MASK_HANDLES, addMaskCircle, addMaskSquare, bakeMaskParent, createMask, createMaskLayer, deleteMaskKey, deleteMaskPoints, editMaskShape, fixMaskHandles, insertMaskKey, maskShapeAt, poseMaskLayer } from './mask.js';
import { cubeMesh, planeMesh } from './mesh.js';
import { addLink, createNode } from './nodes.js';
import { eigenSymmetric, solveCamera } from './tracking.js';
import { clearTrackPath, createPlane, deleteMarker, joinTracks, markerAt, setMarker, stabilizationSettings, switchMarker } from './tracktools.js';

export const SOLVE_MODELS = ['AUTO', 'PERSPECTIVE', 'TRIPOD', 'ORTHO'];
export const defaultSolveSettings = () => ({ model: 'AUTO', refine: { focal: true }, keyframeA: null, keyframeB: null });
export const solveSettings = (clip) => ({ ...defaultSolveSettings(), ...(clip?.solveSettings ?? {}) });

const isClip = (c) => c.kind !== 'SOUND';
/** A clip by its id; without one, the clip being worked on. */
export const clipById = (doc, id) => { const clips = (doc.clips ?? []).filter(isClip); return clips.find((c) => c.id === (id || doc.activeClip)) ?? clips[0] ?? null; };
export const maskById = (doc, id) => { const masks = doc.masks ?? []; return masks.find((m) => m.id === (id || doc.activeMask)) ?? masks[0] ?? null; };
export const activeMaskLayer = (mask) => mask?.layers.find((l) => l.id === mask.active) ?? mask?.layers.at(-1) ?? null;
export const selectedTracks = (clip) => (clip?.tracks ?? []).filter((t) => t.sel && !t.hide);
export const clipLength = (clip) => (clip.kind === 'IMAGES' ? clip.frames.length : clip.length ?? 0);
export const clipFrameAt = (clip, frame) => Math.max(0, Math.min(clipLength(clip) - 1, Math.round(frame) - (clip.start ?? 1)));

/** A far camera's solve, sized so that the points fit a box of about 4, in the shape the perspective solve gives. */
function solveFar(tracks, width, height) {
  const solve = solveCamera(tracks);
  const unit = 2 / Math.max(1e-6, ...solve.points.flat().map(Math.abs));
  return {
    kind: 'ORTHO', error: solve.error, frames: solve.frames, points: solve.points.map((p) => p.map((x) => x * unit)), outliers: 0, keyframes: null, lens: null, orthoScale: ((width || 1) / (solve.scales[0] || 1)) * unit,
    // The points' middle is the origin: the camera stands aside by as much as the picture shows it off centre, and sees more as they shrink.
    camera: solve.frames.map((frame, i) => {
      const perPixel = unit / (solve.scales[i] || 1);
      const [x, y] = width && height ? [(width / 2 - solve.means[i][0]) * perPixel, (solve.means[i][1] - height / 2) * perPixel] : [0, 0];
      return { frame, location: new Vector3(x, y, 8).applyQuaternion(new Quaternion().fromArray(solve.rotations[i])).toArray(), quaternion: [...solve.rotations[i]], scale: (width || 1) * perPixel };
    }),
    raw: solve,
  };
}

/** Solves a clip by its settings. 'AUTO' takes the far camera where it explains the tracks as well as the nearer, harder one. */
export function solveClip(clip, model = null) {
  const s = solveSettings(clip);
  const kind = model ?? s.model;
  const tracks = clip.tracks;
  const keyframes = s.keyframeA != null && s.keyframeB != null && s.keyframeA !== s.keyframeB ? [s.keyframeA, s.keyframeB] : null;
  // The points' middle goes to the scene's origin, so the camera stands before what is there rather than in it.
  const placed = (solve) => {
    const points = solve.points.filter(Boolean);
    const mid = [0, 1, 2].map((k) => points.map((p) => p[k]).sort((a, b) => a - b)[points.length >> 1]);
    const at = (p) => p.map((x, k) => x - mid[k]);
    return { ...solve, points: solve.points.map((p) => p && at(p)), camera: solve.camera.map((c) => ({ ...c, location: at(c.location) })) };
  };
  const real = (tripod) => placed(solvePerspective(tracks, { width: clip.width, height: clip.height, camera: clip.camera, refine: s.refine ?? {}, keyframes, tripod }));
  if (kind === 'ORTHO') return solveFar(tracks, clip.width, clip.height);
  if (kind === 'PERSPECTIVE') return real(false);
  if (kind === 'TRIPOD') return real(true);
  let far = null;
  let farProblem = null;
  try { far = solveFar(tracks, clip.width, clip.height); } catch (error) { farProblem = error; }
  if (far?.error < 1e-3) return far;
  if (tracks.length < 8) { if (far) return far; throw farProblem; }
  let near = null;
  try { near = real(false); } catch (error) { if (/Tripod/.test(error.message)) near = real(true); else if (!far) throw error; }
  return far && (!near || far.error <= near.error * 1.1) ? far : near;
}

function trackingCollection(doc) {
  let collection = doc.collections.find((c) => c.name === 'Tracking');
  if (!collection) { collection = { id: newId('col'), name: 'Tracking', parent: 'col_root', hide: false, exclude: false }; doc.collections.push(collection); }
  return collection;
}
/** Keys the solved camera's path on its object, and puts each point's empty where the point is. */
function poseSolve(doc, clip) {
  const camera = doc.objects.find((o) => o.id === clip.solve.cameraObject);
  if (camera) {
    if (camera.anim?.fcurves) for (const path of Object.keys(camera.anim.fcurves)) if (/^(location|rotation)\.\d$/.test(path)) delete camera.anim.fcurves[path];
    camera.rotationMode = 'XYZ';
    const curves = [[], [], [], [], [], []];
    let last = null;
    for (const { frame, location, quaternion } of clip.solve.camera) {
      let turn = rotationFromQuat(new Quaternion().fromArray(quaternion), 'XYZ');
      if (last) {
        // The same turn can be written in several ways: the one nearest the frame before keeps the curves smooth.
        const near = (list) => list.map((x, k) => x + 360 * Math.round((last[k] - x) / 360));
        const [a, b] = [near(turn), near([turn[0] + 180, 180 - turn[1], turn[2] + 180])];
        const far = (list) => list.reduce((s, x, k) => s + Math.abs(x - last[k]), 0);
        turn = far(b) < far(a) ? b : a;
      }
      last = turn;
      [...location, ...turn].forEach((v, k) => curves[k].push({ f: frame, v, interp: 'LINEAR' }));
    }
    camera.anim ??= { fcurves: {}, nla: [] };
    if (clip.solve.kind === 'ORTHO') {
      camera.data.orthoScale = clip.solve.orthoScale;
      camera.data.anim ??= { fcurves: {}, nla: [] };
      camera.data.anim.fcurves.orthoScale = anim.autoHandles(clip.solve.camera.map((c) => ({ f: c.frame, v: c.scale ?? clip.solve.orthoScale, interp: 'LINEAR' })));
    }
    curves.forEach((keys, k) => { camera.anim.fcurves[k < 3 ? `location.${k}` : `rotation.${k - 3}`] = anim.autoHandles(keys); });
  }
  (clip.solve.empties ?? []).forEach((id, i) => { const empty = id && doc.objects.find((o) => o.id === id); if (empty && clip.solve.points[i]) empty.location = [...clip.solve.points[i]]; });
}
/** Keeps a solve with its clip and shows it in the scene: an animated camera, and an empty for every point. */
export function solveToScene(doc, clip, solve) {
  const start = clip.start ?? 1;
  const collection = trackingCollection(doc);
  for (const o of doc.objects.filter((x) => x.collection === collection.id && (x.trackingClip ? x.trackingClip === clip.id : ['EMPTY', 'CAMERA'].includes(x.type)))) removeObject(doc, o.id);
  clip.solve = {
    kind: solve.kind, error: solve.error, frames: solve.frames, points: solve.points, trackIds: clip.tracks.map((t) => t.id), trackErrors: solve.trackErrors ?? null, frameErrors: solve.frameErrors ?? null,
    outliers: solve.outliers, keyframes: solve.keyframes, orthoScale: solve.orthoScale ?? null, camera: solve.camera.map((c) => ({ ...c, frame: c.frame + start })), empties: [], cameraObject: null,
  };
  if (solve.lens) clip.camera = solve.lens;
  clip.solve.empties = solve.points.map((point, i) => (point ? addObject(doc, { type: 'EMPTY', name: clip.tracks[i].name, collection: collection.id, trackingClip: clip.id, location: [...point], data: { display: 'PLAIN_AXES', size: 0.1 } }).id : null));
  const lens = solve.lens ? { lens: solve.lens.lens, sensor: solve.lens.sensor } : { kind: 'ORTHO', orthoScale: solve.orthoScale };
  const camera = addObject(doc, { type: 'CAMERA', name: `${clip.name} Camera`, collection: collection.id, trackingClip: clip.id, data: { ...defaultCamera(), ...lens } });
  clip.solve.cameraObject = camera.id;
  poseSolve(doc, clip);
  doc.activeCamera = camera.id;
  setFrame(doc, doc.frame);
  return camera;
}

/** Turns, grows and moves a whole solve - its points and its camera's path - about the scene's origin. */
export function transformSolve(clip, { rotation = new Quaternion(), scale = 1, move = [0, 0, 0] }) {
  const at = (p) => new Vector3(...p).applyQuaternion(rotation).multiplyScalar(scale).add(new Vector3(...move)).toArray();
  clip.solve.points = clip.solve.points.map((p) => p && at(p));
  if (clip.solve.orthoScale) clip.solve.orthoScale *= scale;
  clip.solve.camera = clip.solve.camera.map((c) => ({ ...c, ...(c.scale ? { scale: c.scale * scale } : {}), location: at(c.location), quaternion: rotation.clone().multiply(new Quaternion().fromArray(c.quaternion)).toArray() }));
}
/** The solved place of a track, or null. */
export const solvedPoint = (clip, track) => { const ids = clip.solve?.trackIds; const i = ids ? ids.indexOf(track.id) : clip.tracks.indexOf(track); return clip.solve?.points?.[i] ?? null; };
/** Where the solved camera sees a solved track, in pixels of the clip as it was filmed; null behind it or at a frame without one. `n` counts from the clip's first frame. */
export function reprojectTrack(clip, track, n) {
  const point = clip.solve && solvedPoint(clip, track);
  const pose = point && clip.solve.camera.find((c) => c.frame === n + (clip.start ?? 1));
  if (!pose) return null;
  const p = new Vector3(...point).sub(new Vector3(...pose.location)).applyQuaternion(new Quaternion().fromArray(pose.quaternion).conjugate());
  const { width: w, height: h } = clip;
  if (clip.solve.kind === 'ORTHO') { const k = w / (pose.scale || clip.solve.orthoScale || 1); return [w / 2 + p.x * k, h / 2 - p.y * k]; }
  if (p.z >= 0) return null;
  const { f, fy } = intrinsicsOf(clipCamera(clip), w, h);
  return distortPoint(clipCamera(clip), w, h, [w / 2 + (p.x / -p.z) * f, h / 2 - (p.y / -p.z) * fy]);
}
/** The plane nearest to some points: its middle, and its normal, on the camera's side. */
function planeOf(points, eye) {
  const mid = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length);
  const m = [0, 1, 2].map((r) => [0, 1, 2].map((c) => points.reduce((s, p) => s + (p[r] - mid[r]) * (p[c] - mid[c]), 0)));
  const { values, vectors } = eigenSymmetric(m);
  if (values[1] < values[0] * 1e-8) return null;
  const normal = new Vector3(...vectors[2]).normalize();
  if (normal.dot(new Vector3(...eye).sub(new Vector3(...mid))) < 0) normal.negate();
  return { mid, normal };
}

export function registerClipOps(register) {
  const hidden = (name, def = null) => ({ name, type: 'string', def, hidden: true });
  const CLIP = hidden('clip');
  const choice = (name, en, ko, def, options) => ({ name, en, ko, type: 'enum', def, options });
  const op = (id, en, ko, icon, poll, exec, props = []) => register({ id, en, ko, ...(icon ? { icon } : {}), poll, props: [CLIP, ...props], exec });
  const tracksOf = (ctx) => (ctx.doc.clips ?? []).some((c) => isClip(c) && c.tracks?.length);
  const selected = (n) => (ctx) => (ctx.doc.clips ?? []).some((c) => isClip(c) && selectedTracks(c).length >= n);
  const solvedClip = (ctx) => (ctx.doc.clips ?? []).some((c) => c.solve?.camera?.length);
  const edit = (ctx, p, fn) => { const clip = clipById(ctx.doc, p.clip); const free = selectedTracks(clip).filter((t) => !t.lock); return clip && free.length && fn(clip, free, clipFrameAt(clip, ctx.doc.frame)) !== false ? undefined : 'CANCELLED'; };

  // ─────────────── the solve
  register({ id: 'clip.solve', en: 'Solve Camera', ko: '카메라 풀기', icon: 'camera', poll: (ctx) => (ctx.doc.clips ?? []).some((c) => c.tracks?.length >= 2), props: [CLIP, hidden('model')],
    exec: (ctx, p) => {
      const clip = ctx.doc.clips.find((c) => c.id === (p.clip || ctx.doc.activeClip) && c.tracks?.length >= 2) ?? ctx.doc.clips.find((c) => c.tracks?.length >= 4) ?? ctx.doc.clips.find((c) => c.tracks?.length >= 2);
      const solve = solveClip(clip, SOLVE_MODELS.includes(p.model) ? p.model : null);
      solveToScene(ctx.doc, clip, solve);
      ctx.lastSolve = solve.raw ?? solve;
    } });
  op('clip.solve_clear', 'Clear Solution', '풀이 지우기', 'delete', solvedClip, (ctx, p) => {
    const clip = clipById(ctx.doc, p.clip);
    if (!clip?.solve) return 'CANCELLED';
    for (const o of ctx.doc.objects.filter((x) => x.trackingClip === clip.id)) removeObject(ctx.doc, o.id);
    clip.solve = null;
    return undefined;
  });
  op('clip.set_solver_keyframe', 'Set Solver Keyframe', '풀이 키프레임 설정', 'keyframe', tracksOf, (ctx, p) => { const clip = clipById(ctx.doc, p.clip); clip.solveSettings = { ...solveSettings(clip), [p.which === 'B' ? 'keyframeB' : 'keyframeA']: clipFrameAt(clip, ctx.doc.frame) }; }, [choice('which', 'Keyframe', '키프레임', 'A', ['A', 'B'])]);

  // ─────────────── where the solved scene is
  const orient = (id, en, ko, need, exec, props = [], icon = null) => op(id, en, ko, icon, (ctx) => (ctx.doc.clips ?? []).some((c) => c.solve?.camera?.length && selectedTracks(c).filter((t) => solvedPoint(c, t)).length >= need), (ctx, p) => {
    const clip = ctx.doc.clips.find((c) => c.id === (p.clip || ctx.doc.activeClip) && c.solve) ?? ctx.doc.clips.find((c) => c.solve?.camera?.length);
    const points = selectedTracks(clip).map((t) => solvedPoint(clip, t)).filter(Boolean);
    if (points.length < need) throw new Error(`Select ${need} solved ${need > 1 ? 'tracks' : 'track'}`);
    if (clip.solve.kind === 'TRIPOD' && id !== 'clip.set_axis') throw new Error('A tripod solve has directions but no distances: only an axis can be set');
    const change = exec(clip, points, p);
    if (!change) return 'CANCELLED';
    transformSolve(clip, change);
    if (id === 'clip.set_origin' || p.plane === 'GROUND') clip.solve.placed = true;
    poseSolve(ctx.doc, clip);
    setFrame(ctx.doc, ctx.doc.frame);
    return undefined;
  }, props);
  const Z = new Vector3(0, 0, 1);
  orient('clip.set_origin', 'Set Origin', '원점 설정', 1, (clip, points) => ({ move: [0, 1, 2].map((k) => -points.reduce((s, q) => s + q[k], 0) / points.length) }), [], 'tool-cursor');
  orient('clip.set_plane', 'Set Floor', '바닥 설정', 3, (clip, points, p) => {
    const plane = planeOf(points, clip.solve.camera[0].location);
    if (!plane) throw new Error('These tracks lie on one line: a plane needs three that do not');
    // A wall stands up facing the camera's side: along Y, whichever way is nearer.
    const goal = p.plane === 'WALL' ? new Vector3(0, plane.normal.y > 0 ? 1 : -1, 0) : Z;
    const rotation = new Quaternion().setFromUnitVectors(plane.normal, goal);
    const mid = new Vector3(...plane.mid).applyQuaternion(rotation);
    return { rotation, move: p.plane === 'WALL' ? [0, -mid.y, 0] : [0, 0, -mid.z] };
  }, [choice('plane', 'Plane', '평면', 'GROUND', ['GROUND', 'WALL'])], 'prim-plane');
  orient('clip.set_axis', 'Set Axis', '축 설정', 1, (clip, points, p) => {
    const eye = clip.solve.kind === 'TRIPOD' ? clip.solve.camera[0].location : [0, 0, 0]; // A tripod's points are directions from it.
    const [x, y] = [0, 1].map((k) => points[0][k] - eye[k]);
    if (Math.hypot(x, y) < 1e-9) throw new Error('This track is on the vertical axis: choose one away from the origin');
    return { rotation: new Quaternion().setFromAxisAngle(Z, (p.axis === 'Y' ? Math.PI / 2 : 0) - Math.atan2(y, x)) };
  }, [choice('axis', 'Axis', '축', 'X', ['X', 'Y'])], 'empty');
  orient('clip.set_scale', 'Set Scale', '크기 설정', 2, (clip, points, p) => {
    const far = Math.hypot(...[0, 1, 2].map((k) => points[0][k] - points[1][k]));
    if (far < 1e-9) throw new Error('These two tracks are at the same place');
    return { scale: p.distance / far };
  }, [{ name: 'distance', en: 'Distance', ko: '거리', type: 'number', def: 1, min: 0.0001, max: 100000, step: 0.1 }], 'tool-measure');

  op('clip.setup_tracking_scene', 'Set Up Tracking Scene', '트래킹 장면 설정', 'scene', (ctx) => (ctx.doc.clips ?? []).some(isClip), (ctx, p) => {
    const { doc } = ctx;
    const clip = doc.clips.find((c) => c.id === (p.clip || doc.activeClip)) ?? doc.clips.find((c) => c.solve?.camera?.length) ?? clipById(doc);
    const lens = clipCamera(clip);
    Object.assign(doc.render, { width: clip.width, height: Math.max(1, Math.round(clip.height / (lens.aspect || 1))), percent: 100, filmTransparent: true, viewTransform: 'STANDARD' }); // The footage is to come out as it was filmed.
    if (clip.fps) doc.fps = clip.fps;
    doc.frameStart = clip.start ?? 1;
    doc.frameEnd = doc.frameStart + Math.max(1, clipLength(clip)) - 1;
    if (clip.solve?.camera?.length) {
      let camera = doc.objects.find((o) => o.id === clip.solve.cameraObject);
      if (!camera) {
        camera = addObject(doc, { type: 'CAMERA', name: `${clip.name} Camera`, collection: trackingCollection(doc).id, trackingClip: clip.id, data: { ...defaultCamera(), fit: 'HORIZONTAL', lens: lens.lens, sensor: lens.sensor } });
        clip.solve.cameraObject = camera.id;
        poseSolve(doc, clip);
      }
      doc.activeCamera = camera.id;
      const behind = { source: 'CLIP', clip: clip.id, alpha: 1, undistorted: true };
      if (!camera.data.backgrounds?.some((b) => b.clip === clip.id)) camera.data.backgrounds = [...(camera.data.backgrounds ?? []), behind];
    }
    // The clip behind the render, without its lens's bend, as the camera sees it. A tree someone made is left alone.
    if (!doc.compositor || doc.compositor.nodes.length <= 2) {
      const graph = { kind: 'COMPOSITOR', nodes: [], links: [] };
      const add = (type, x, y, values) => { const node = createNode(type, x, y, values); graph.nodes.push(node); return node; };
      const movie = add('CMP_MOVIE_CLIP', 40, 40, { clip: clip.id, fit: 'STRETCH' });
      let back = movie;
      if (isDistorted(lens) || lens.cx != null || lens.cy != null) { back = add('CMP_MOVIE_DISTORTION', 280, 40, { clip: clip.id, direction: 'UNDISTORT' }); addLink(graph, movie.id, 'Image', back.id, 'Image'); }
      const layers = add('CMP_RENDER_LAYERS', 40, 320);
      const over = add('CMP_ALPHA_OVER', 520, 120);
      const out = add('CMP_OUTPUT', 760, 120);
      addLink(graph, back.id, 'Image', over.id, 'Image');
      addLink(graph, layers.id, 'Image', over.id, 'Foreground');
      addLink(graph, over.id, 'Image', out.id, 'Image');
      doc.compositor = graph;
    }
    doc.compositorEnabled = true;
    if (!doc.objects.some((o) => o.name === 'Tracking Ground')) {
      const collection = trackingCollection(doc).id;
      // Until someone says where the floor is, it goes under the lowest points.
      const low = clip.solve?.points && !clip.solve.placed ? Math.min(...clip.solve.points.filter(Boolean).map((p) => p[2])) : 0;
      addObject(doc, { type: 'MESH', name: 'Tracking Ground', collection, trackingClip: 'scene', shadowCatcher: true, location: [0, 0, low], data: planeMesh(20) });
      addObject(doc, { type: 'MESH', name: 'Tracking Cube', collection, trackingClip: 'scene', location: [0, 0, low + 1], data: cubeMesh(2) });
    }
    setFrame(doc, Math.max(doc.frameStart, Math.min(doc.frameEnd, doc.frame)));
  });

  // ─────────────── tracks
  op('clip.select_all', 'Select All Tracks', '모든 트랙 선택', 'tool-select', tracksOf, (ctx, p) => {
    const tracks = clipById(ctx.doc, p.clip).tracks.filter((t) => !t.hide);
    const all = tracks.every((t) => t.sel);
    for (const t of tracks) t.sel = p.action === 'TOGGLE' ? !all : p.action === 'INVERT' ? !t.sel : p.action === 'SELECT';
  }, [choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])]);
  op('clip.delete_track', 'Delete Track', '트랙 삭제', 'delete', selected(1), (ctx, p) => edit(ctx, p, (clip, tracks) => {
    const gone = new Set(tracks);
    const ids = new Set(tracks.map((t) => t.id));
    clip.tracks = clip.tracks.filter((t) => !gone.has(t));
    for (const plane of clip.planes ?? []) plane.tracks = plane.tracks.filter((id) => !ids.has(id));
    for (const list of ['tracks', 'rotationTracks']) if (clip.stabilization?.[list]) clip.stabilization[list] = clip.stabilization[list].filter((id) => !ids.has(id));
  }));
  op('clip.delete_marker', 'Delete Marker', '마커 삭제', 'delete', selected(1), (ctx, p) => edit(ctx, p, (clip, tracks, frame) => {
    const hit = tracks.filter((t) => t.points[frame]);
    for (const t of hit) deleteMarker(t, frame);
    clip.tracks = clip.tracks.filter((t) => Object.keys(t.points).length);
    return hit.length > 0;
  }));
  op('clip.disable_markers', 'Enable/Disable Markers', '마커 켜기/끄기', 'eye', selected(1), (ctx, p) => edit(ctx, p, (clip, tracks, frame) => tracks.map((t) => switchMarker(t, frame)).some(Boolean)));
  op('clip.clear_track_path', 'Clear Track Path', '트랙 경로 지우기', 'remove', selected(1), (ctx, p) => edit(ctx, p, (clip, tracks, frame) => tracks.reduce((s, t) => s + clearTrackPath(t, frame, p.action), 0) > 0), [choice('action', 'Action', '동작', 'REMAINED', ['UPTO', 'REMAINED', 'ALL'])]);
  op('clip.join_tracks', 'Join Tracks', '트랙 합치기', 'join', selected(2), (ctx, p) => edit(ctx, p, (clip, tracks) => Boolean(joinTracks(clip, tracks, tracks.find((t) => t.id === p.active) ?? tracks[0]))), [hidden('active')]);
  op('clip.keyframe_insert', 'Insert Marker Keyframe', '마커 키프레임 삽입', 'keyframe', selected(1), (ctx, p) => edit(ctx, p, (clip, tracks, frame) => { const hit = tracks.filter((t) => markerAt(t, frame)); for (const t of hit) setMarker(t, frame, t.points[frame]); return hit.length > 0; }));
  op('clip.keyframe_delete', 'Delete Marker Keyframe', '마커 키프레임 삭제', 'keyframe', selected(1), (ctx, p) => edit(ctx, p, (clip, tracks, frame) => { const hit = tracks.filter((t) => t.keys?.[frame]); for (const t of hit) delete t.keys[frame]; return hit.length > 0; }));
  op('clip.hide_tracks', 'Hide Tracks', '트랙 숨기기', 'eye-off', tracksOf, (ctx, p) => {
    const hit = clipById(ctx.doc, p.clip).tracks.filter((t) => !t.hide && Boolean(t.sel) !== p.unselected);
    for (const t of hit) { t.hide = true; t.sel = false; }
    return hit.length ? undefined : 'CANCELLED';
  }, [{ name: 'unselected', en: 'Unselected', ko: '선택 안 한 것', type: 'bool', def: false }]);
  op('clip.hide_tracks_clear', 'Show Hidden Tracks', '숨긴 트랙 표시', 'eye', (ctx) => (ctx.doc.clips ?? []).some((c) => c.tracks?.some((t) => t.hide)), (ctx, p) => { for (const t of clipById(ctx.doc, p.clip).tracks) if (t.hide) { t.hide = false; t.sel = true; } });
  op('clip.lock_tracks', 'Lock Tracks', '트랙 잠금', 'check', tracksOf, (ctx, p) => { for (const t of clipById(ctx.doc, p.clip).tracks) if (t.sel) t.lock = p.action === 'TOGGLE' ? !t.lock : p.action === 'LOCK'; }, [choice('action', 'Action', '동작', 'LOCK', ['LOCK', 'UNLOCK', 'TOGGLE'])]);

  // ─────────────── planes and stabilization
  op('clip.create_plane_track', 'Create Plane Track', '평면 트랙 만들기', 'prim-plane', selected(4), (ctx, p) => {
    const clip = clipById(ctx.doc, p.clip);
    const plane = createPlane(clip, selectedTracks(clip), clipFrameAt(clip, ctx.doc.frame));
    if (!plane) throw new Error('A plane track needs 4 tracks with markers at this frame');
    clip.activePlane = plane.id;
  });
  op('clip.delete_plane_track', 'Delete Plane Track', '평면 트랙 삭제', 'delete', (ctx) => (ctx.doc.clips ?? []).some((c) => c.planes?.length), (ctx, p) => { const clip = clipById(ctx.doc, p.clip); const n = clip.planes?.length ?? 0; clip.planes = (clip.planes ?? []).filter((x) => x.id !== (p.plane || clip.activePlane || clip.planes[0]?.id)); clip.activePlane = clip.planes[0]?.id ?? null; return clip.planes.length < n ? undefined : 'CANCELLED'; }, [hidden('plane')]);
  op('clip.stabilize_2d_set', 'Set Stabilization Tracks', '안정화 트랙 지정', 'check', selected(1), (ctx, p) => { const clip = clipById(ctx.doc, p.clip); clip.stabilization = { ...stabilizationSettings(clip), [p.use === 'ROTATION' ? 'rotationTracks' : 'tracks']: selectedTracks(clip).map((t) => t.id) }; }, [choice('use', 'For', '용도', 'LOCATION', ['LOCATION', 'ROTATION'])]);

  // ─────────────── masks
  const MASK = hidden('mask');
  const [maskOf, layerOf] = [maskById, activeMaskLayer];
  const points = (layer) => layer.splines.flatMap((s) => s.points);
  const maskOp = (id, en, ko, icon, exec, props = [], need = (layer) => Boolean(layer)) => register({ id, en, ko, ...(icon ? { icon } : {}), props: [MASK, ...props], poll: (ctx) => (ctx.doc.masks ?? []).some((m) => need(layerOf(m))),
    exec: (ctx, p) => { const mask = maskOf(ctx.doc, p.mask); const layer = layerOf(mask); if (!layer || (layer.lock && !/^mask\.(layer_|delete$)/.test(id))) return 'CANCELLED'; return exec(layer, p, mask, ctx) === false ? 'CANCELLED' : undefined; } });
  const hasSelection = (layer) => Boolean(layer && points(layer).some((p) => p.sel));
  const onSelected = (layer, ctx, fn) => { let n = 0; editMaskShape(layer, ctx.doc.frame, (splines) => { for (const s of splines) { const hit = s.points.filter((p) => p.sel); if (!hit.length) continue; n += hit.length; for (const p of hit) fn(p, s); fixMaskHandles(s); } }); return n > 0; };
  register({ id: 'mask.new', en: 'New Mask', ko: '새 마스크', icon: 'add', exec: (ctx) => { const mask = createMask(ctx.doc); mask.active = mask.layers[0].id; ctx.doc.activeMask = mask.id; } });
  maskOp('mask.delete', 'Delete Mask', '마스크 삭제', 'delete', (layer, p, mask, ctx) => { ctx.doc.masks = ctx.doc.masks.filter((m) => m !== mask); });
  register({ id: 'mask.layer_add', en: 'Add Mask Layer', ko: '마스크 레이어 추가', icon: 'add', props: [MASK], poll: (ctx) => Boolean(ctx.doc.masks?.length), exec: (ctx, p) => { const mask = maskOf(ctx.doc, p.mask); mask.active = createMaskLayer(mask).id; } });
  maskOp('mask.layer_remove', 'Remove Mask Layer', '마스크 레이어 제거', 'remove', (layer, p, mask) => { mask.layers = mask.layers.filter((l) => l !== layer); mask.active = mask.layers.at(-1)?.id ?? null; });
  maskOp('mask.layer_move', 'Move Mask Layer', '마스크 레이어 이동', null, (layer, p, mask) => { const i = mask.layers.indexOf(layer); const j = Math.max(0, Math.min(mask.layers.length - 1, i + (p.direction === 'UP' ? 1 : -1))); if (i === j) return false; mask.layers.splice(i, 1); mask.layers.splice(j, 0, layer); return true; }, [choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])]);
  const aspectOf = (doc, id) => { const clip = clipById(doc, id); return clip?.width && clip.height ? clip.width / clip.height : doc.render.width / doc.render.height; };
  maskOp('mask.primitive_add', 'Add Mask Shape', '마스크 도형 추가', 'prim-circle', (layer, p, mask, ctx) => {
    for (const q of points(layer)) q.sel = false;
    const spline = (p.shape === 'SQUARE' ? addMaskSquare : addMaskCircle)(layer, [p.x, p.y], p.size / 2, aspectOf(ctx.doc, p.clip));
    for (const q of spline.points) q.sel = true;
  }, [CLIP, choice('shape', 'Shape', '모양', 'CIRCLE', ['CIRCLE', 'SQUARE']), ...[['x', 'X', 0.5], ['y', 'Y', 0.5], ['size', 'Size', 0.25]].map(([name, en, def]) => ({ name, en, ko: name === 'size' ? '크기' : en, type: 'number', def, min: 0, max: 1, step: 0.05 }))]);
  maskOp('mask.select_all', 'Select All Mask Points', '마스크 점 모두 선택', 'tool-select', (layer, p) => { const all = points(layer); const on = p.action === 'SELECT' || (p.action === 'TOGGLE' && !all.every((q) => q.sel)); for (const q of all) q.sel = p.action === 'INVERT' ? !q.sel : on; }, [choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])]);
  maskOp('mask.point_delete', 'Delete Mask Points', '마스크 점 삭제', 'delete', (layer) => deleteMaskPoints(layer, (q) => q.sel) > 0, [], hasSelection);
  maskOp('mask.cyclic_toggle', 'Toggle Cyclic', '닫힘 전환', 'sync', (layer) => { for (const s of layer.splines) if (s.points.some((q) => q.sel)) { s.cyclic = !s.cyclic; fixMaskHandles(s); } }, [], hasSelection);
  maskOp('mask.handle_type_set', 'Set Handle Type', '핸들 종류 설정', 'curve', (layer, p, mask, ctx) => onSelected(layer, ctx, (q) => { if (q.type === 'VECTOR' && p.type === 'ALIGNED') q.hl = [2 * q.co[0] - q.hr[0], 2 * q.co[1] - q.hr[1]]; q.type = p.type; }), [choice('type', 'Type', '종류', 'AUTO', MASK_HANDLES)], hasSelection);
  maskOp('mask.feather_weight_clear', 'Clear Feather', '페더 지우기', 'remove', (layer, p, mask, ctx) => onSelected(layer, ctx, (q) => { q.feather = 0; }), [], hasSelection);
  maskOp('mask.shape_key_insert', 'Insert Shape Key', '모양 키 삽입', 'keyframe', (layer, p, mask, ctx) => { const seen = maskShapeAt(layer, ctx.doc.frame); layer.splines.forEach((s, i) => { s.points = seen[i].points; }); insertMaskKey(layer, ctx.doc.frame); });
  maskOp('mask.shape_key_clear', 'Clear Shape Key', '모양 키 지우기', 'remove', (layer, p, mask, ctx) => { poseMaskLayer(layer, ctx.doc.frame); return deleteMaskKey(layer, ctx.doc.frame); }, [], (layer) => Boolean(layer?.keys?.length));
  maskOp('mask.parent_set', 'Parent to Track', '트랙에 연결', 'constraint', (layer, p, mask, ctx) => {
    const clip = clipById(ctx.doc, p.clip);
    const frame = clip && clipFrameAt(clip, ctx.doc.frame);
    const plane = p.plane && clip?.planes?.find((x) => x.id === p.plane);
    const track = !plane && (clip?.tracks.find((t) => t.id === p.track) ?? selectedTracks(clip)[0]);
    if (plane ? !plane.corners[frame] : !markerAt(track ?? { points: {} }, frame)) throw new Error('Select a track with a marker at this frame');
    let n = 0;
    for (const s of layer.splines) if (s.points.some((q) => q.sel)) { bakeMaskParent(layer, s, ctx.doc.frame, ctx.doc.clips); s.parent = { clip: clip.id, track: track?.id ?? null, plane: plane?.id ?? null, frame }; n++; }
    return n > 0;
  }, [CLIP, hidden('track'), hidden('plane')], hasSelection);
  maskOp('mask.parent_clear', 'Clear Parent', '연결 해제', 'close', (layer, p, mask, ctx) => { let n = 0; for (const s of layer.splines) if (s.parent && s.points.some((q) => q.sel)) { bakeMaskParent(layer, s, ctx.doc.frame, ctx.doc.clips); s.parent = null; n++; } return n > 0; }, [], hasSelection);
}
