// The rest of the Movie Clip Editor's operators: choosing, averaging, cleaning and copying tracks, tracking objects, solves in the scene,
// stabilization lists, presets, the graph, the dopesheet and the view. Numbers are the ones the reference program gives for the same clips.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { clipById, solveToScene } from '../../src/core/clipops.js';
import { dopeRows, fitScale, viewScale } from '../../src/core/clipview.js';
import { createConstraint, createDefaultScene, createDocument, addObject, deserialize, getObject, serialize, setFrame, worldMatrix } from '../../src/core/doc.js';
import { maskParentAt } from '../../src/core/mask.js';
import { canRun, getOp, run } from '../../src/core/ops.js';
import { addTrackingObject, everyTrack, trackingObject } from '../../src/core/trackobjects.js';
import { planePicture } from '../../src/core/trackops.js';
import { patternAt } from '../../src/core/tracktools.js';

const [W, H] = [200, 100];
const near = (a, b, e = 1e-6, message = '') => assert.ok(Math.abs(a - b) <= e, `${message} ${a} is not within ${e} of ${b}`);
const all = (a, b, e, message) => { assert.equal(a.length, b.length, message); a.forEach((x, i) => near(x, b[i], e, `${message ?? ''} [${i}]`)); };
/** Places from the lower left corner, 0 to 1, over frames counted from 1. */
const line = (a, b, f) => Object.fromEntries(Array.from({ length: b - a + 1 }, (_, i) => [a + i, f(a + i)]));
const track = (name, places, keys = [], more = {}) => ({ id: name, name, points: Object.fromEntries(Object.entries(places).map(([f, [x, y]]) => [f - 1, [x * W, (1 - y) * H]])), keys: Object.fromEntries(keys.map((f) => [f - 1, true])), ...more });
const setup = (tracks, { frame = 1, start = 1, active = null, length = 40 } = {}) => {
  const doc = createDocument();
  const clip = { id: 'c', name: 'clip', kind: 'VIDEO', dataUrl: '', length, width: W, height: H, fps: 24, start, tracks, activeTrack: active };
  doc.clips = [clip];
  doc.activeClip = 'c';
  doc.frame = frame;
  return { ctx: { doc }, doc, clip };
};
const place = (t, f) => { const p = t.points[f - 1]; return p && [p[0] / W, 1 - p[1] / H]; };
const framesOf = (o) => Object.keys(o ?? {}).map((f) => Number(f) + 1).sort((a, b) => a - b);
const names = (clip, need = (t) => t.sel) => clip.tracks.filter(need).map((t) => t.name);
const A = (more) => track('A', line(1, 20, (f) => [0.1 + f * 0.01, 0.2]), [1], { sel: true, ...more });
const B = (more) => track('B', line(5, 30, (f) => [0.5, 0.3 + f * 0.01]), [5, 12], { sel: true, ...more });
const G = (more) => track('G', { ...line(1, 4, (f) => [0.2, 0.2 + f * 0.01]), ...line(10, 20, (f) => [0.2, 0.2 + f * 0.01]), ...line(25, 26, () => [0.2, 0.5]) }, [1], more);
const C = (more) => track(more?.name ?? 'C', line(3, 7, () => [0.7, 0.7]), [3], more);

describe('choosing tracks', () => {
  test('Select takes the nearest marker, adds or drops with Extend, and lets go on nothing', () => {
    const { ctx, clip } = setup([A({ sel: false }), B({ sel: false })], { frame: 10 });
    run(ctx, 'clip.select', { location: [0.2, 0.2] });
    assert.deepEqual([names(clip), clip.activeTrack], [['A'], 'A']);
    run(ctx, 'clip.select', { location: [0.5, 0.4], extend: true });
    assert.deepEqual([names(clip), clip.activeTrack], [['A', 'B'], 'B']);
    run(ctx, 'clip.select', { location: [0.2, 0.2], extend: true });
    assert.deepEqual(names(clip), ['B']);
    assert.equal(run(ctx, 'clip.select', { location: [0.9, 0.9] }), 'CANCELLED');
    run(ctx, 'clip.select', { location: [0.9, 0.9], deselect_all: true });
    assert.deepEqual(names(clip), []);
  });
  test('Box, Circle and Lasso choose by where markers are, in the region\'s pixels from the lower left', () => {
    const { ctx, clip } = setup([A({ sel: false }), B({ sel: false }), C({ name: 'H', hide: true })], { frame: 5 });
    run(ctx, 'clip.select_box', { xmin: 20, xmax: 50, ymin: 10, ymax: 30, wait_for_input: false });
    assert.deepEqual(names(clip), ['A']);
    run(ctx, 'clip.select_circle', { x: 100, y: 35, radius: 4, mode: 'ADD' });
    assert.deepEqual(names(clip), ['A', 'B']);
    run(ctx, 'clip.select_lasso', { path: [{ loc: [20, 10] }, { loc: [50, 10] }, { loc: [50, 30] }, { loc: [20, 30] }], mode: 'SUB' });
    assert.deepEqual(names(clip), ['B']);
    run(ctx, 'clip.select_circle', { x: 0, y: 0, radius: 3 });
    assert.deepEqual(names(clip), []);
  });
  test('Select Grouped adds the tracks of a group, hidden and locked ones too', () => {
    const want = { KEYFRAMED: ['A', 'B', 'H'], ESTIMATED: ['A', 'C', 'L'], TRACKED: ['A', 'G'], LOCKED: ['A', 'L'], DISABLED: ['A', 'G'], COLOR: ['A', 'L'], FAILED: ['A', 'B', 'G', 'C', 'L', 'H'] };
    for (const [group, expected] of Object.entries(want)) {
      const { ctx, clip } = setup([A({ color: [1, 0, 0] }), B({ sel: false }), G({ off: { 11: true } }), C(), C({ name: 'L', lock: true, color: [1, 0, 0] }), track('H', { 12: [0.5, 0.5] }, [12], { hide: true })], { frame: 12, active: 'A' });
      run(ctx, 'clip.select_grouped', { group });
      assert.deepEqual(names(clip), expected, group);
    }
  });
});

describe('averaging, cleaning and copying tracks', () => {
  const Q = (more) => track('A', line(3, 12, (f) => [0.1 + f * f * 0.001, 0.2 + 0.05 * Math.sin(f)]), [3], { sel: true, ...more });
  const R = (more) => track('B', { ...line(6, 8, (f) => [0.5 + 0.01 * f * f * 0.2, 0.3]), ...line(14, 17, (f) => [0.6, 0.3 + f * f * 0.001]) }, [6], { sel: true, ...more });
  test('Average Tracks leads a late track back, crosses gaps and forgets ended tracks, as the reference does', () => {
    const { ctx, clip } = setup([Q(), R()], { active: 'A' });
    run(ctx, 'clip.average_tracks');
    const made = clip.tracks.at(-1);
    assert.deepEqual([made.name, names(clip), clip.activeTrack, clip.tracks.length], ['Track', ['Track'], made.id, 3]);
    assert.deepEqual(framesOf(made.points), Array.from({ length: 15 }, (_, i) => i + 3));
    assert.deepEqual(framesOf(made.keys), [3, 4, 5, 6, 9, 10, 11, 12, 13]);
    all(place(made, 3), [0.3015, 0.2535], 6e-5);
    all(place(made, 10), [0.4093, 0.2691], 6e-5);
  });
  test('Average Tracks without Keep Original puts the average in their place, locked ones too, and leaves turned off markers out', () => {
    const { ctx, clip } = setup([Q(), R({ lock: true }), track('C', line(5, 16, () => [0.7, 0.7]), [5], { sel: true, off: { 8: true, 9: true } })], { active: 'A' });
    run(ctx, 'clip.average_tracks', { keep_original: false });
    assert.equal(clip.tracks.length, 1);
    all(place(clip.tracks[0], 3), [0.4343, 0.4024], 6e-5);
    all(place(clip.tracks[0], 10), [0.5062, 0.4127], 6e-5);
    assert.deepEqual(framesOf(clip.tracks[0].keys), [3, 4, 5, 6, 9, 10, 11, 12, 13]);
  });
  test('Clean Tracks selects, deletes or cuts what was followed only briefly, and spares locked and hidden tracks', () => {
    const tracks = () => [A({ sel: false }), B(), G(), C(), C({ name: 'L', lock: true }), C({ name: 'H', hide: true })];
    const clean = (action) => { const { ctx, clip } = setup(tracks()); run(ctx, 'clip.clean_tracks', { frames: 6, action }); return clip; };
    assert.deepEqual(names(clean('SELECT')), ['B', 'G', 'C']);
    assert.deepEqual(names(clean('DELETE_TRACK'), Boolean), ['A', 'B', 'L', 'H']);
    const cut = clean('DELETE_SEGMENTS');
    assert.deepEqual(names(cut, Boolean), ['A', 'B', 'G', 'L', 'H']);
    assert.deepEqual(framesOf(cut.tracks[2].points), [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  });
  test('Filter Tracks drops short tracks and selects those that move unlike the others', () => {
    const { ctx, clip, doc } = setup([track('A', line(1, 30, (f) => [0.1 + f * 0.01, 0.2])), track('A2', line(1, 30, (f) => [0.2 + f * 0.01, 0.2])), track('A3', line(1, 30, (f) => [0.2 + f * 0.01, 0.25])), track('S', line(1, 30, (f) => [0.3 + f * 0.01 + (f === 15 ? 0.2 : 0), 0.4])), C()]);
    doc.frameEnd = 30;
    run(ctx, 'clip.filter_tracks');
    assert.deepEqual([names(clip), names(clip, Boolean)], [['A', 'A2', 'A3', 'S'], ['A', 'A2', 'A3', 'S']]);
    run(ctx, 'clip.filter_tracks', { track_threshold: 20 });
    assert.deepEqual(names(clip), ['S']);
  });
  test('Copy and Paste give new names, select what was pasted, and work from one tracking object to another', () => {
    const { ctx, clip } = setup([A(), B(), C()]);
    run(ctx, 'clip.copy_tracks');
    run(ctx, 'clip.paste_tracks');
    assert.deepEqual([names(clip, Boolean), names(clip)], [['A', 'B', 'C', 'A.001', 'B.001'], ['A.001', 'B.001']]);
    run(ctx, 'clip.tracking_object_new');
    run(ctx, 'clip.paste_tracks');
    assert.deepEqual(clip.objects[0].tracks.map((t) => t.name), ['A', 'B']);
    assert.equal(new Set(everyTrack(clip).map((t) => t.id)).size, 7);
  });
  test('settings go from the active track to the selected ones and to new markers; its colour to the selected', () => {
    const { ctx, clip } = setup([A({ model: 'AFFINE', match: 'PREVIOUS', margin: 7, minCorrelation: 0.4, weight: 0.3, color: [1, 0, 0.5] }), B(), C()], { active: 'A' });
    run(ctx, 'clip.track_settings_as_default');
    run(ctx, 'clip.track_settings_to_track');
    run(ctx, 'clip.track_copy_color');
    const settings = (t) => [t.model, t.match, t.margin, t.minCorrelation, t.weight];
    assert.deepEqual(settings(clip.trackDefaults), ['AFFINE', 'PREVIOUS', 7, 0.4, 0.3]);
    assert.deepEqual([settings(clip.tracks[1]), clip.tracks[1].color], [['AFFINE', 'PREVIOUS', 7, 0.4, 0.3], [1, 0, 0.5]]);
    assert.deepEqual([clip.tracks[2].model, clip.tracks[2].color], [undefined, undefined]);
  });
});

describe('markers', () => {
  test('Add Marker puts a selected, active, keyed track at a place; with a move it ends up farther on', () => {
    const { ctx, clip } = setup([A()], { frame: 12 });
    run(ctx, 'clip.add_marker', { location: [0.25, 0.75] });
    assert.deepEqual([names(clip), clip.tracks[1].points, clip.tracks[1].keys, clip.activeTrack], [['Track'], { 11: [50, 25] }, { 11: true }, clip.tracks[1].id]);
    run(ctx, 'clip.add_marker_at_click', { location: [0.5, 0.5] });
    run(ctx, 'clip.add_marker_move', { CLIP_OT_add_marker: { location: [0.5, 0.5] }, TRANSFORM_OT_translate: { value: [10, 5, 0] } });
    assert.deepEqual(clip.tracks.at(-1).points[11], [110, 45]);
    assert.equal(run(ctx, 'clip.add_marker'), 'CANCELLED', 'no place, no pointer');
  });
  test('Slide Marker moves the markers, a corner of the pattern or of the search area; Slide Plane Corner moves a corner', () => {
    const { ctx, clip } = setup([A(), B({ lock: true })], { frame: 5 });
    run(ctx, 'clip.slide_marker', { offset: [0.1, 0.1] });
    all(clip.tracks[0].points[4], [50, 70]);
    all(clip.tracks[1].points[4], [100, 65], 1e-9, 'locked');
    const was = patternAt(clip.tracks[0], 4)[2].slice();
    run(ctx, 'clip.slide_marker', { offset: [0.05, -0.05], area: 'PATTERN', corner: 2 });
    all(patternAt(clip.tracks[0], 4)[2], [was[0] + 10, was[1] + 5]);
    clip.planes = [{ id: 'p', name: 'P', tracks: [], corners: { 4: [[0, 0], [10, 0], [10, 10], [0, 10]] }, keys: {} }];
    run(ctx, 'clip.slide_plane_marker', { corner: 1, offset: [0.01, 0.02] });
    all(clip.planes[0].corners[4][1], [12, -2]);
  });
});

describe('tracking objects', () => {
  test('an object has its own tracks; operators work in the active one; removing goes back to the one before, never the camera', () => {
    const { ctx, clip, doc } = setup([A(), B()], { frame: 5 });
    assert.equal(run(ctx, 'clip.tracking_object_remove'), 'CANCELLED');
    run(ctx, 'clip.tracking_object_new');
    run(ctx, 'clip.tracking_object_new');
    assert.deepEqual([clip.objects.map((o) => o.name), clip.activeObject], [['Object', 'Object.001'], clip.objects[1].id]);
    run(ctx, 'clip.add_marker', { location: [0.3, 0.3] });
    assert.deepEqual([clip.tracks.length, clip.objects[1].tracks.length], [2, 1]);
    run(ctx, 'clip.tracking_object_select', { name: 'Camera' });
    assert.equal(clipById(doc), clip);
    run(ctx, 'clip.tracking_object_select', { name: 'Object.001' });
    const back = deserialize(serialize(doc));
    assert.deepEqual([back.clips[0].objects[1].tracks.length, clipById(back).tracks.length], [1, 1]);
    run(ctx, 'clip.tracking_object_remove');
    assert.deepEqual([clip.objects.map((o) => o.name), clip.activeObject], [['Object'], clip.objects[0].id]);
    run(ctx, 'clip.tracking_object_remove');
    assert.deepEqual([clip.objects, clip.activeObject], [[], null]);
  });

  // A camera that passes by still points, and something that turns and moves on its own, as solves know them.
  const pose = (at, f) => ({ frame: f, location: at.slice(0, 3), quaternion: new Quaternion().setFromAxisAngle(new Vector3(...at.slice(3, 6)).normalize(), at[6]).toArray() });
  const film = () => {
    const { ctx, doc, clip } = setup([A(), B()], { frame: 20 });
    const camera = addObject(doc, { type: 'CAMERA', name: 'Cam', data: { kind: 'PERSP', lens: 35, sensor: 36 } });
    doc.activeCamera = camera.id;
    const path = (shift) => Array.from({ length: 40 }, (_, i) => pose([0.1 * i + shift, 1, -2, 0.2, 1, 0.3, 0.02 * i], i + 1));
    clip.solve = { kind: 'PERSPECTIVE', error: 0.1, camera: path(0), points: [[0, 0, -5], [3, 4, -5]], trackIds: ['A', 'B'], trackErrors: [0.1, 2] };
    const object = addTrackingObject(clip);
    object.tracks = [A({ id: 'a' }), B({ id: 'b', name: 'O' })];
    object.solve = { kind: 'PERSPECTIVE', error: 0.1, camera: path(0.5), points: [[-0.17, 0.09, -1.89], [-0.03, -0.19, -1.98]], trackIds: ['a', 'b'], trackErrors: [0.1, 0.1] };
    camera.constraints = [{ ...createConstraint('CAMERA_SOLVER'), clip: 'c' }];
    return { ctx, doc, clip, object, camera };
  };
  test('Object Solver and Follow Track go with an object of the clip: camera, scale and the pose undone', () => {
    const { doc, object, camera } = film();
    object.scale = 2;
    const solver = addObject(doc, { name: 'E', constraints: [{ ...createConstraint('OBJECT_SOLVER'), clip: 'c', object: 'Object' }] });
    const on = addObject(doc, { name: 'F', location: [1, 2, 3], rotation: [10, 20, 30], constraints: [{ ...createConstraint('FOLLOW_TRACK'), clip: 'c', object: 'Object', track: 'O', use3D: true }] });
    const seen = object.solve.camera.find((c) => c.frame === 20);
    const space = worldMatrix(doc, camera).multiply(new Matrix4().makeScale(2, 2, 2)).multiply(new Matrix4().compose(new Vector3(...seen.location), new Quaternion(...seen.quaternion), new Vector3(1, 1, 1)).invert());
    all(worldMatrix(doc, solver).toArray(), space.toArray(), 1e-9, 'solver');
    const own = new Matrix4().copy(worldMatrix(doc, { ...on, constraints: [] }));
    all(worldMatrix(doc, on).toArray(), own.multiply(space).multiply(new Matrix4().makeTranslation(-0.03, -0.19, -1.98)).toArray(), 1e-9, 'follower');
    on.constraints[0].object = '';
    on.constraints[0].track = 'B';
    const base = worldMatrix(doc, { ...camera, constraints: [] });
    all(worldMatrix(doc, on).toArray(), new Matrix4().copy(worldMatrix(doc, { ...on, constraints: [] })).multiply(base).multiply(new Matrix4().makeTranslation(3, 4, -5)).toArray(), 1e-9, 'a track of the camera');
  });
  test('Set Solution Scale sizes an object so that two tracks are a distance apart; Apply scales the camera\'s points and path', () => {
    const { ctx, clip, object } = film();
    const bundles = structuredClone(object.solve.points);
    assert.equal(canRun(ctx, 'clip.apply_solution_scale'), false);
    run(ctx, 'clip.set_solution_scale', { distance: 5 });
    near(object.scale, 5 / Math.hypot(0.14, 0.28, 0.09), 1e-9);
    assert.deepEqual(object.solve.points, bundles);
    run(ctx, 'clip.tracking_object_select', { name: 'Camera' });
    assert.equal(canRun(ctx, 'clip.set_solution_scale'), false);
    const x = clip.solve.camera[10].location[0];
    run(ctx, 'clip.apply_solution_scale', { distance: 10 });
    all(clip.solve.points[1], [6, 8, -10]);
    near(clip.solve.camera[10].location[0], 2 * x);
  });
  test('3D Markers to Mesh makes a point of each solved track, standing where the object does', () => {
    const { ctx, doc, object, camera } = film();
    object.scale = 3;
    run(ctx, 'clip.bundles_to_mesh');
    const made = doc.objects.at(-1);
    assert.deepEqual([made.name, made.data.verts], ['Tracks', object.solve.points]);
    const solver = addObject(doc, { constraints: [{ ...createConstraint('OBJECT_SOLVER'), clip: 'c', object: 'Object', camera: camera.id }] });
    all(worldMatrix(doc, made).toArray(), worldMatrix(doc, solver).toArray(), 1e-6);
    run(ctx, 'clip.clear_solution');
    assert.deepEqual([object.solve ?? null, doc.clips[0].solve.points.length], [null, 2]);
  });
  test('Link Empty to Track makes an empty that follows each selected track in the picture', () => {
    const { ctx, doc } = film();
    run(ctx, 'clip.track_to_empty');
    const made = doc.objects.slice(-2);
    assert.deepEqual(made.map((o) => [o.name, o.type, o.constraints[0].type, o.constraints[0].object, o.constraints[0].track, o.constraints[0].use3D]), [['A', 'EMPTY', 'FOLLOW_TRACK', 'Object', 'A', false], ['O', 'EMPTY', 'FOLLOW_TRACK', 'Object', 'O', false]]);
    assert.deepEqual(doc.selected, made.map((o) => o.id));
  });
  test('Constraint to F-Curve keeps where the object is at every frame, and puts an object at a still point there', () => {
    const { ctx, doc, camera } = film();
    const parent = addObject(doc, { name: 'P', location: [1, 0, 2], rotation: [0, 30, 0] });
    const follower = addObject(doc, { name: 'F', parent: parent.id, constraints: [{ ...createConstraint('OBJECT_SOLVER'), clip: 'c', object: 'Object' }] });
    const still = addObject(doc, { name: 'S', constraints: [{ ...createConstraint('FOLLOW_TRACK'), clip: 'c', track: 'B', use3D: true }] });
    const look = () => [2, 9, 20, 30].map((f) => { setFrame(doc, f); return [camera, follower, still].flatMap((o) => worldMatrix(doc, o).toArray()); });
    const before = look();
    doc.selected = [camera.id, follower.id, still.id];
    run(ctx, 'clip.constraint_to_fcurve');
    assert.deepEqual([camera, follower, still].map((o) => o.constraints.length), [0, 0, 0]);
    look().forEach((m, i) => all(m, before[i], 1e-5, `sample ${i}`));
    assert.deepEqual([camera.anim.fcurves['location.0'].length, still.location], [30, [3, 4, -5]]);
  });
  test('a solved object gets an empty that moves with it when it is laid into the scene, and solving the camera leaves it be', () => {
    const { doc, clip, object } = film();
    solveToScene(doc, trackingObject(clip, 'Object').view, { ...object.solve, camera: object.solve.camera.map((c) => ({ ...c, frame: c.frame - 1 })) });
    const holder = doc.objects.find((o) => o.constraints?.some((c) => c.type === 'OBJECT_SOLVER'));
    assert.equal(holder.constraints[0].object, 'Object');
    const children = doc.objects.filter((o) => o.parent === holder.id);
    assert.equal(children.length, object.solve.points.length);
    all(new Vector3().setFromMatrixPosition(worldMatrix(doc, children[1])).toArray(), new Vector3(...object.solve.points[1]).applyMatrix4(worldMatrix(doc, holder)).toArray(), 1e-9);
  });
  test('a mask can follow a track of an object', () => {
    const { clip } = film();
    all(maskParentAt({ parent: { clip: 'c', track: 'b', plane: null, frame: 19 } }, 25, [clip])([0.5, 0.5]), [0.5, 0.45]);
  });
});

describe('clip and scene', () => {
  test('frames: Set Scene Frames, Jump to Frame and Change Frame', () => {
    const { ctx, doc } = setup([A(), B()], { start: 5, active: 'B' });
    run(ctx, 'clip.set_scene_frames');
    assert.deepEqual([doc.frameStart, doc.frameEnd], [5, 44]);
    run(ctx, 'clip.frame_jump', { position: 'PATHEND' });
    assert.equal(doc.frame, 34);
    run(ctx, 'clip.frame_jump', { position: 'PATHSTART' });
    assert.equal(doc.frame, 9);
    assert.equal(run(ctx, 'clip.frame_jump', { position: 'FAILNEXT' }), 'CANCELLED');
    doc.clips[0].solve = { camera: [...Array(40).keys()].filter((i) => i !== 14 && i !== 2).map((i) => ({ frame: i + 5, location: [0, 0, 0], quaternion: [0, 0, 0, 1] })) };
    run(ctx, 'clip.frame_jump', { position: 'FAILNEXT' });
    assert.equal(doc.frame, 19);
    run(ctx, 'clip.frame_jump', { position: 'FAILEDPREV' });
    assert.equal(doc.frame, 7);
    run(ctx, 'clip.change_frame', { frame: 21 });
    assert.equal(doc.frame, 21);
  });
  test('Set Active Clip takes the size; the clip goes behind the camera once, undistorted when its lens bends', () => {
    const doc = createDefaultScene();
    const { clip } = setup([]);
    doc.clips = [clip];
    const ctx = { doc };
    run(ctx, 'clip.set_active_clip');
    assert.deepEqual([doc.render.width, doc.render.height, doc.activeClip], [200, 100, 'c']);
    run(ctx, 'clip.set_viewport_background');
    clip.camera = { k1: 0.1 };
    run(ctx, 'clip.set_viewport_background');
    const { data } = getObject(doc, doc.activeCamera);
    assert.deepEqual([data.backgrounds, data.showBackgrounds], [[{ alpha: 0.5, source: 'CLIP', clip: 'c', undistorted: true }], true]);
  });
  test('the lists of stabilization tracks: added once, removed at the active place, and selected again', () => {
    const { ctx, clip } = setup([A(), B(), C({ sel: true })]);
    run(ctx, 'clip.stabilize_2d_add');
    assert.deepEqual(clip.stabilization.tracks, ['A', 'B', 'C']);
    assert.equal(run(ctx, 'clip.stabilize_2d_add'), 'CANCELLED');
    run(ctx, 'clip.stabilize_2d_remove');
    run(ctx, 'clip.stabilize_2d_rotation_add');
    run(ctx, 'clip.stabilize_2d_rotation_remove');
    run(ctx, 'clip.stabilize_2d_remove');
    assert.deepEqual([clip.stabilization.tracks, clip.stabilization.rotationTracks], [['C'], ['B', 'C']]);
    run(ctx, 'clip.select_all', { action: 'DESELECT' });
    run(ctx, 'clip.stabilize_2d_select');
    assert.deepEqual(names(clip), ['C']);
    run(ctx, 'clip.stabilize_2d_rotation_select');
    assert.deepEqual(names(clip), ['B', 'C']);
    run(ctx, 'clip.tracking_object_new');
    assert.equal(canRun(ctx, 'clip.stabilize_2d_select'), false);
  });
  test('presets are kept, replaced, used and removed, and the ones that come with the program stay', () => {
    const { ctx, clip } = setup([A({ color: [0.2, 0.3, 0.4] }), B()], { active: 'A' });
    let written = null;
    ctx.keepClipPresets = (all_) => { written = all_; };
    clip.camera = { lens: 40, sensor: 22, k1: 0.1 };
    run(ctx, 'clip.camera_preset_add', { name: 'Mine', use_focal_length: false });
    run(ctx, 'clip.track_color_preset_add', { name: 'Tone' });
    clip.trackDefaults = { ...clip.trackDefaults, margin: 9, pattern: [[-8, -8], [8, -8], [8, 8], [-8, 8]], search: [-30, -30, 30, 30] };
    run(ctx, 'clip.tracking_settings_preset_add', { name: 'Wide' });
    assert.deepEqual([written.CAMERA[0].sensor, written.CAMERA[0].lens, written.COLOR[0].color, written.TRACKING[0].pattern, written.TRACKING[0].search, written.TRACKING[0].margin], [22, undefined, [0.2, 0.3, 0.4], 16, 60, 9]);
    run(ctx, 'clip.preset_apply', { kind: 'COLOR', name: 'Far Plane' });
    assert.deepEqual(clip.tracks.map((t) => t.color), [[0, 0, 1], [0, 0, 1]]);
    run(ctx, 'clip.preset_apply', { kind: 'TRACKING', name: 'Fast Motion' });
    assert.deepEqual([clip.trackDefaults.model, clip.trackDefaults.match, clip.trackDefaults.search[2], clip.trackDefaults.minCorrelation, clip.trackDefaults.margin], ['LOCATION_ROTATION', 'PREVIOUS', 75.5, 0.6, 9]);
    clip.camera.lens = 12;
    run(ctx, 'clip.preset_apply', { kind: 'CAMERA', name: 'Mine' });
    assert.deepEqual([clip.camera.sensor, clip.camera.lens], [22, 12]);
    assert.equal(run(ctx, 'clip.track_color_preset_add', { name: 'Default', remove_name: true }), 'CANCELLED');
    run(ctx, 'clip.track_color_preset_add', { name: 'Tone', remove_name: true });
    assert.deepEqual(written.COLOR, []);
  });
  test('the picture on a plane is cut out straight, as large as its sides are long', () => {
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgba.set([x, y, 0, 255], (y * W + x) * 4);
    const corners = [[0.1525, 0.095], [0.7575, 0.095], [0.7575, 0.905], [0.1525, 0.905]].map(([x, y]) => [x * W, (1 - y) * H]).reverse();
    const cut = planePicture({ width: W, height: H, rgba }, corners);
    assert.deepEqual([cut.width, cut.height], [121, 81]);
    const at = (x, y) => [...cut.rgba.slice((y * cut.width + x) * 4, (y * cut.width + x) * 4 + 2)];
    all(at(0, 0), [30.5, 9.5], 1.01);
    all(at(120, 80), [150.5, 89.5], 1.01);
  });
});

describe('the graph, the dopesheet and the view', () => {
  test('knots of the active track: chosen by place, by box and all at once, deleted and turned off', () => {
    const { ctx, clip } = setup([A(), B({ sel: false })], { active: 'A' });
    const t = clip.tracks[0];
    run(ctx, 'clip.graph_select', { location: [5, 2] });
    assert.deepEqual(t.knots, { 4: 1 }, 'the speed in X is 2 pixels a frame');
    run(ctx, 'clip.graph_select_box', { xmin: 10, xmax: 12, ymin: -1, ymax: 3, wait_for_input: false, extend: true });
    assert.deepEqual(t.knots, { 4: 1, 9: 3, 10: 3, 11: 3 });
    run(ctx, 'clip.graph_select_box', { xmin: 10, xmax: 11, ymin: 1, ymax: 3, wait_for_input: false, deselect: true });
    assert.deepEqual(t.knots, { 4: 1, 9: 2, 10: 2, 11: 3 });
    run(ctx, 'clip.graph_disable_markers');
    assert.deepEqual(framesOf(t.off), [5, 10, 11, 12]);
    run(ctx, 'clip.graph_disable_markers', { action: 'ENABLE' });
    run(ctx, 'clip.graph_delete_knot');
    assert.deepEqual(framesOf(t.points).length, 16);
    run(ctx, 'clip.graph_select_all_markers', { action: 'SELECT' });
    assert.equal(Object.keys(t.knots).length, 16);
    run(ctx, 'clip.graph_select_all_markers', { action: 'INVERT' });
    assert.deepEqual(t.knots, {});
    run(ctx, 'clip.graph_delete_curve');
    assert.deepEqual(names(clip, Boolean), ['B']);
  });
  test('the dopesheet sorts by start and end, backwards and with only what is asked for, and picks channels', () => {
    const { ctx, clip } = setup([A(), B({ sel: false }), C({ hide: true })]);
    const rows = (how) => dopeRows(clip, how).map((t) => t.name);
    assert.deepEqual([rows(), rows({ sort: 'START' }), rows({ sort: 'END' }), rows({ sort: 'END', invert: true }), rows({ selected: true }), rows({ hidden: true })], [['A', 'B'], ['A', 'B'], ['A', 'B'], ['B', 'A'], ['A'], ['A', 'B', 'C']]);
    run(ctx, 'clip.dopesheet_select_channel', { location: [0, -25] });
    assert.deepEqual([names(clip), clip.activeTrack], [['B'], 'B']);
    run(ctx, 'clip.dopesheet_select_channel', { location: [0, -5], extend: true });
    assert.deepEqual(names(clip), ['A', 'B']);
  });
  test('the view: all, fitted, what is selected, zooms, pans and the 2D cursor', () => {
    const { ctx } = setup([A(), B()], { frame: 10 });
    const state = { zoom: 1, pan: [0, 0], cursor: [0.5, 0.5], mode: 'TRACK', view: 'CLIP' };
    const view = { state, size: [500, 300], picture: [W, H], aspect: 1, cursor: () => [state.cursor[0] * W, state.cursor[1] * H] };
    view.toRegion = ([x, y]) => { const k = viewScale(view); return [250 + state.pan[0] + (x - W / 2) * k, 150 - state.pan[1] - (y - H / 2) * k]; };
    ctx.clipView = () => view;
    near(fitScale(view), 2.5);
    run(ctx, 'clip.view_all');
    near(viewScale(view), 1, 1e-9, 'no larger than it is');
    run(ctx, 'clip.view_all', { fit_view: true });
    near(viewScale(view), 2.5);
    view.size = [90, 300];
    run(ctx, 'clip.view_all');
    near(viewScale(view), 0.25, 1e-9, 'by halves');
    view.size = [500, 300];
    run(ctx, 'clip.view_zoom_ratio', { ratio: 2 });
    near(viewScale(view), 2);
    const before = view.toRegion([50, 25]);
    run(ctx, 'clip.view_zoom_in', { location: [0.25, 0.75] });
    near(viewScale(view), 2 * 2 ** (1 / 3));
    all(view.toRegion([50, 25]), before, 1e-9, 'the place stays');
    run(ctx, 'clip.view_zoom_out', { location: [0.25, 0.75] });
    run(ctx, 'clip.view_zoom', { factor: 0.5 });
    near(viewScale(view), 3);
    run(ctx, 'clip.view_selected');
    near(viewScale(view), 8, 1e-9, '60 × 20 pixels');
    all(view.toRegion([70, 70]), [250, 150], 1e-9);
    run(ctx, 'clip.cursor_set', { location: [0.1, 0.2] });
    all(state.cursor, [0.1, 0.8]);
    run(ctx, 'clip.view_center_cursor');
    all(view.toRegion([20, 80]), [250, 150], 1e-9);
    run(ctx, 'clip.view_pan', { offset: [10, 10] });
    all(view.toRegion([30, 70]), [250, 150], 1e-9);
    run(ctx, 'clip.mode_set', { mode: 'MASK' });
    assert.equal(state.mode, 'MASK');
    run(ctx, 'clip.lock_selection_toggle');
    assert.equal(state.lockSelection, true);
    state.view = 'GRAPH';
    state.range = [0, 10];
    run(ctx, 'clip.graph_center_current_frame');
    assert.deepEqual(state.range, [4, 14]);
    run(ctx, 'clip.graph_view_all');
    assert.equal(state.range, null);
  });
  test('without an editor the view\'s operators say no, and a gesture is asked of the editor', () => {
    const { ctx } = setup([A()], { frame: 5 });
    assert.equal(canRun(ctx, 'clip.view_all'), false);
    const asked = [];
    ctx.clipView = () => ({ state: {}, size: [W, H], picture: [W, H], start: (...a) => asked.push(a) });
    run(ctx, 'clip.select_box');
    run(ctx, 'clip.slide_marker');
    assert.deepEqual(asked.map(([k]) => k), ['BOX', 'SLIDE']);
    assert.ok(getOp('clip.select_circle').undo === false);
  });
});
