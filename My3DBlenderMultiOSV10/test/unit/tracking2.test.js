// Motion tracking in full: the perspective solve, lens distortion, following markers, planes, stabilization, masks, and the
// compositor's footage nodes.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { solvePerspective } from '../../src/core/camsolve.js';
import { clipFrameAt, reprojectTrack, solveClip, solvedPoint } from '../../src/core/clipops.js';
import { createDefaultScene, createDocument, deserialize, serialize, setFrame, worldMatrix } from '../../src/core/doc.js';
import { clipCamera, clipPlace, defaultClipCamera, distortImage, distortPoint, undistortPoint } from '../../src/core/lensdist.js';
import { addMaskCircle, addMaskSquare, bakeMaskParent, createMask, createMaskLayer, createMaskSpline, deleteMaskPoints, editMaskShape, extendMaskSpline, fillCoverage, insertMaskKey, insertMaskPoint, maskPlaceBeforeParent, maskPolyline, maskShapeAt, maskSplinesAt, nearestOnMask, rasterizeMask } from '../../src/core/mask.js';
import { NODE_TYPES, addLink, createNode, evalCompositor } from '../../src/core/nodes.js';
import { clipFramesFor } from '../../src/core/nodes-clip.js';
import { getOp, run } from '../../src/core/ops.js';
import { buildRenderScene } from '../../src/core/pathtracer.js';
import { box, clearTrackPath, createMarkerTrack, createPlane, detectFeatures, followTrack, markerAt, moveImage, patternAt, refineMarker, setMarker, setPattern, setPlaneCorners, stabilizationAt, stabilizationPath, switchMarker, trackFrames, warpToCorners } from '../../src/core/tracktools.js';

const near = (a, b, tolerance = 1e-6, message = '') => assert.ok(Math.abs(a - b) <= tolerance, `${message} ${a} is not within ${tolerance} of ${b}`);
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const context = (doc = createDocument()) => ({ doc });
const DEG = 180 / Math.PI;

// ─────────────── a filmed scene whose camera is known
const [W, H] = [1280, 720];
/** Points seen by a camera that moves (or only turns), with noise, wrong places, and a lens that bends. */
function filmed({ frames = 40, points = 40, lens = 50, noise = 0.3, wrong = 0, camera = {}, tripod = false, seed = 1 } = {}) {
  const r = random(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const cam = { ...defaultClipCamera(), lens, ...camera };
  const places = Array.from({ length: points }, () => [r() * 8 - 4, r() * 6, r() * 4]);
  const tracks = places.map((_, i) => ({ id: `t${i}`, name: `T${i}`, points: {} }));
  const poses = [];
  for (let f = 0; f < frames; f++) {
    const k = f / (frames - 1);
    const eye = tripod ? new Vector3(0, -9, 2) : new Vector3(-2 + 4 * k, -9 + 1.5 * k, 2 + Math.sin(k * 3));
    const aim = tripod ? new Vector3(-1.5 + 3 * k, 3, 2 + 0.5 * Math.sin(4 * k)) : new Vector3(0.5 * k, 3, 2);
    const m = new Matrix4().lookAt(eye, aim, new Vector3(0, 0, 1)).setPosition(eye);
    poses.push(m);
    const inverse = m.clone().invert();
    places.forEach((p, i) => {
      const c = new Vector3(...p).applyMatrix4(inverse);
      const focal = (lens * W) / 36;
      const at = distortPoint(cam, W, H, [(c.x / -c.z) * focal + W / 2, (-c.y / -c.z) * focal + H / 2]);
      if (at[0] < 0 || at[1] < 0 || at[0] > W || at[1] > H) return;
      const off = r() < wrong;
      tracks[i].points[f] = [0, 1].map((n) => at[n] + gauss() * noise + (off ? (r() - 0.5) * 80 : 0));
    });
  }
  return { tracks, places, poses, camera: cam };
}
/** How far a solve's camera turns and moves from the real one, the first frame laid on the first, and sizes matched. */
function compare(solve, poses, tripod = false) {
  const turn = (m) => new Quaternion().setFromRotationMatrix(m);
  const at = (m) => new Vector3().setFromMatrixPosition(m);
  const first = poses[solve.frames[0]];
  const [real, own] = [turn(first).invert(), new Quaternion(...solve.camera[0].quaternion).invert()];
  const want = (f) => at(poses[f]).sub(at(first)).applyQuaternion(real);
  const got = (c) => new Vector3(...c.location).sub(new Vector3(...solve.camera[0].location)).applyQuaternion(own);
  const size = tripod ? 1 : want(solve.frames.at(-1)).length() / got(solve.camera.at(-1)).length();
  let [angle, move] = [0, 0];
  for (const c of solve.camera) {
    angle = Math.max(angle, real.clone().multiply(turn(poses[c.frame])).angleTo(own.clone().multiply(new Quaternion(...c.quaternion))) * DEG);
    move = Math.max(move, got(c).multiplyScalar(size).sub(want(c.frame)).length());
  }
  return { angle, move };
}
const solveShot = (shot, refine = {}, camera = {}, options = {}) => solvePerspective(shot.tracks, { width: W, height: H, camera: { ...shot.camera, ...camera }, refine, ...options });
const clipOf = (shot, more = {}) => ({ id: 'c', name: 'Shot', kind: 'IMAGES', frames: Array.from({ length: shot.poses.length }, () => ({})), width: W, height: H, fps: 24, start: 1, tracks: structuredClone(shot.tracks), ...more });
/** Where the scene's own camera puts a place of the world in a picture of the clip's size. */
function throughCamera(doc, camera, place, width = W, height = H) {
  const p = new Vector3(...place).applyMatrix4(worldMatrix(doc, camera).clone().invert());
  if (camera.data.kind === 'ORTHO') { const k = width / camera.data.orthoScale; return [width / 2 + p.x * k, height / 2 - p.y * k]; }
  const focal = (camera.data.lens * width) / camera.data.sensor;
  return [width / 2 + (p.x / -p.z) * focal, height / 2 - (p.y / -p.z) * focal];
}

describe('perspective camera solve', () => {
  test('exact places give back the camera exactly', () => {
    const shot = filmed({ noise: 0 });
    const solve = solveShot(shot);
    assert.ok(solve.error < 0.01, `error ${solve.error}`);
    const { angle, move } = compare(solve, shot.poses);
    assert.ok(angle < 0.01 && move < 0.002, `${angle}° ${move}`);
    assert.equal(solve.frames.length, 40);
  });
  test('with noise of 0.3 px the rotations, the path and the focal length are recovered, from a wrong lens', () => {
    const shot = filmed();
    for (const lens of [35, 85]) {
      const solve = solveShot(shot, { focal: true }, { lens });
      assert.ok(solve.error < 0.5, `error ${solve.error}`);
      near(solve.lens.lens, 50, 0.6, `from ${lens} mm`);
      const { angle, move } = compare(solve, shot.poses);
      assert.ok(angle < 0.3 && move < 0.08, `${angle}° ${move}`);
    }
  });
  test('wrong places are set aside, and do not bend the result', () => {
    const shot = filmed({ wrong: 0.05, frames: 60 });
    const solve = solveShot(shot, { focal: true }, { lens: 40 });
    assert.ok(solve.error < 0.6, `error ${solve.error}`);
    assert.ok(solve.outliers > 40, `${solve.outliers} set aside`);
    near(solve.lens.lens, 50, 1);
  });
  test('distortion is found for every lens model, with the optical center when asked', () => {
    for (const [model, k1] of [['POLYNOMIAL', -0.15], ['DIVISION', -0.1], ['BROWN', -0.1]]) {
      const shot = filmed({ noise: 0.2, lens: 28, camera: { model, k1 } });
      const solve = solveShot(shot, { focal: true, k1: true }, { lens: 35, k1: 0 });
      near(solve.lens.k1, k1, 0.012, model);
      near(solve.lens.lens, 28, 0.4, model);
      assert.ok(solve.error < 0.4, `${model} ${solve.error}`);
    }
    const shot = filmed({ noise: 0.1, lens: 28, camera: { cx: 660, cy: 340 } });
    const solve = solveShot(shot, { focal: true, principal: true }, { lens: 30, cx: null, cy: null });
    near(solve.lens.cx, 660, 8);
    near(solve.lens.cy, 340, 8);
  });
  test('a tripod is solved as turns from one place, and a tripod shot is not taken for a moving one', () => {
    const shot = filmed({ tripod: true, noise: 0.2 });
    const solve = solveShot(shot, { focal: true }, { lens: 35 }, { tripod: true });
    assert.equal(solve.kind, 'TRIPOD');
    assert.ok(solve.error < 0.4, `error ${solve.error}`);
    near(solve.lens.lens, 50, 1);
    assert.ok(compare(solve, shot.poses, true).angle < 0.3);
    assert.ok(solve.camera.every((c) => c.location.every((x) => x === 0)));
    assert.throws(() => solveShot(shot), /Tripod/);
  });
  test('keyframes can be given, each track tells its own error, and weight 0 leaves a track out', () => {
    const shot = filmed({ noise: 0.1 });
    for (const f in shot.tracks[3].points) shot.tracks[3].points[f][0] += 25 * Math.sin(Number(f));
    const solve = solveShot(shot, {}, {}, { keyframes: [2, 33] });
    assert.deepEqual(solve.keyframes, [2, 33]);
    const worst = solve.trackErrors.indexOf(Math.max(...solve.trackErrors.filter((e) => e != null)));
    assert.equal(worst, 3);
    shot.tracks[3].weight = 0;
    const without = solveShot(shot);
    assert.equal(without.points[3], null);
    assert.ok(without.error < 0.15, `error ${without.error}`);
  });
  test('too little to go on says what is missing', () => {
    const shot = filmed();
    assert.throws(() => solvePerspective(shot.tracks.slice(0, 5), { width: W, height: H }), /track/i);
    assert.throws(() => solveShot({ ...shot, tracks: shot.tracks.map((t) => ({ ...t, points: { 0: t.points[0] } })) }), Error);
  });
});

describe('the solve in the scene', () => {
  const solvedScene = (shot, more) => { const ctx = context(); ctx.doc.clips = [clipOf(shot, more)]; run(ctx, 'clip.solve'); const clip = ctx.doc.clips[0]; return { ctx, doc: ctx.doc, clip, camera: ctx.doc.objects.find((o) => o.id === clip.solve.cameraObject) }; };
  /** The largest distance between what the scene's camera sees of the empties and the tracks, over all frames. */
  const worstMiss = (doc, clip, camera) => {
    let sum = 0;
    let n = 0;
    for (const f of clip.solve.frames) {
      setFrame(doc, f + clip.start);
      clip.tracks.forEach((track, i) => {
        const empty = doc.objects.find((o) => o.id === clip.solve.empties[i]);
        if (!empty || !track.points[f]) return;
        const at = throughCamera(doc, camera, empty.location);
        const want = undistortPoint(clipCamera(clip), W, H, track.points[f]);
        sum += Math.hypot(at[0] - want[0], at[1] - want[1]) ** 2;
        n++;
      });
    }
    return Math.sqrt(sum / n);
  };
  test('the scene camera, with the solved lens, sees the points under their tracks within a pixel at every frame', () => {
    const { doc, clip, camera } = solvedScene(filmed(), { start: 11, camera: { lens: 35 }, solveSettings: { model: 'PERSPECTIVE', refine: { focal: true } } });
    assert.equal(clip.solve.kind, 'PERSPECTIVE');
    near(camera.data.lens, 50, 0.6);
    assert.equal(doc.activeCamera, camera.id);
    assert.equal(camera.anim.fcurves['location.0'][0].f, 11, 'the clip\'s start counts');
    const miss = worstMiss(doc, clip, camera);
    assert.ok(miss < 0.6, `${miss} px`);
    near(miss, clip.solve.error, 0.05, 'the shown error is the true one');
    // The renderer's own camera is at the same place, with the same view.
    setFrame(doc, 20);
    const eye = buildRenderScene(doc, { width: W, height: H }).camera;
    const dot = (a, b) => a.reduce((t, x, k) => t + x * b[k], 0);
    clip.tracks.forEach((track, i) => {
      const empty = doc.objects.find((o) => o.id === clip.solve.empties[i]);
      const want = track.points[9];
      if (!empty || !want) return;
      const d = empty.location.map((x, k) => x - eye.position[k]);
      const reach = dot(d, eye.forward) * eye.tanHalf;
      near(W / 2 + (dot(d, eye.right) / reach) * (W / 2), want[0], 2);
      near(H / 2 - (dot(d, eye.up) / reach) * (W / 2), want[1], 2);
    });
  });
  test('with a bent lens the points lie under the undistorted tracks, and reproject onto the filmed ones', () => {
    const { doc, clip, camera } = solvedScene(filmed({ noise: 0.1, lens: 28, camera: { k1: -0.12, cx: 655 } }), { camera: { lens: 30 }, solveSettings: { model: 'PERSPECTIVE', refine: { focal: true, k1: true, principal: true } } });
    const miss = worstMiss(doc, clip, camera);
    assert.ok(miss < 0.3, `${miss} px`);
    const track = clip.tracks.find((t) => t.points[10] && solvedPoint(clip, t));
    const back = reprojectTrack(clip, track, 10);
    assert.ok(Math.hypot(back[0] - track.points[10][0], back[1] - track.points[10][1]) < 1);
  });
  test('choosing by itself takes the far camera for far data, the near one for near data, and the tripod for a tripod', () => {
    const tracks = Array.from({ length: 10 }, (_, i) => ({ id: `f${i}`, name: `F${i}`, points: {} }));
    const r = random(4);
    const shape = tracks.map(() => [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1]);
    for (let f = 0; f < 20; f++) { const a = f * 0.04; shape.forEach(([x, y, z], i) => { tracks[i].points[f] = [400 + f + 90 * (Math.cos(a) * x + Math.sin(a) * z), 300 - 2 * f + 90 * (Math.cos(0.3) * y - Math.sin(0.3) * (Math.cos(a) * z - Math.sin(a) * x))]; }); }
    const clip = { id: 'f', name: 'Far', kind: 'IMAGES', frames: Array(20).fill({}), width: W, height: H, start: 1, tracks };
    assert.equal(solveClip(clip).kind, 'ORTHO');
    assert.equal(solveClip(clipOf(filmed())).kind, 'PERSPECTIVE');
    assert.equal(solveClip(clipOf(filmed({ tripod: true }))).kind, 'TRIPOD');
    // The far camera stands where the picture shows the points, off the middle and all.
    const ctx = context();
    ctx.doc.clips = [clip];
    run(ctx, 'clip.solve');
    const camera = ctx.doc.objects.find((o) => o.id === clip.solve.cameraObject);
    assert.equal(camera.data.kind, 'ORTHO');
    assert.ok(worstMiss(ctx.doc, clip, camera) < 1e-3);
    clip.tracks.forEach((t, i) => { t.sel = i < 2; });
    run(ctx, 'clip.set_scale', { distance: 3 });
    assert.ok(worstMiss(ctx.doc, clip, camera) < 1e-3, 'a resized far solve still fits');
  });
  test('origin, floor, axis and scale put the scene where they say, and the camera still sees it the same', () => {
    const shot = filmed({ noise: 0 });
    // Four tracks on a real floor, at known places, go with the rest.
    const floor = [[0, 1, -1], [3, 1, -1], [0, 4, -1], [-2, 2, -1]];
    floor.forEach((p, i) => { const track = { id: `g${i}`, name: `G${i}`, points: {} }; shot.poses.forEach((m, f) => { const c = new Vector3(...p).applyMatrix4(m.clone().invert()); const k = (50 * W) / 36 / -c.z; track.points[f] = [W / 2 + c.x * k, H / 2 - c.y * k]; }); shot.tracks.push(track); });
    const { ctx, doc, clip, camera } = solvedScene(shot, { camera: { lens: 50 }, solveSettings: { model: 'PERSPECTIVE', refine: {} } });
    const choose = (...names) => clip.tracks.forEach((t) => { t.sel = names.includes(t.name); });
    const place = (name) => solvedPoint(clip, clip.tracks.find((t) => t.name === name));
    choose('G0', 'G1', 'G2', 'G3');
    run(ctx, 'clip.set_plane', { plane: 'GROUND' });
    for (const n of ['G0', 'G1', 'G2', 'G3']) near(place(n)[2], 0, 1e-3, n);
    assert.ok(clip.solve.camera.every((c) => c.location[2] > 0), 'the camera is above the floor');
    choose('G0');
    run(ctx, 'clip.set_origin');
    choose('G1');
    run(ctx, 'clip.set_axis', { axis: 'X' });
    choose('G0', 'G1');
    run(ctx, 'clip.set_scale', { distance: 3 });
    [['G0', 0, 0], ['G1', 3, 0], ['G2', 0, 3], ['G3', -2, 1]].forEach(([n, x, y]) => { const p = place(n); near(p[0], x, 0.01, n); near(p[1], y, 0.01, n); near(p[2], 0, 0.01, n); });
    // The real camera, with the floor's first track as origin: every axis is as it was filmed.
    const real = new Vector3().setFromMatrixPosition(shot.poses[0]).sub(new Vector3(0, 1, -1));
    clip.solve.camera[0].location.forEach((x, k) => near(x, real.getComponent(k), 0.02));
    assert.ok(worstMiss(doc, clip, camera) < 0.05);
    choose('G1', 'G0', 'G2');
    run(ctx, 'clip.set_plane', { plane: 'WALL' });
    for (const n of ['G0', 'G1', 'G2']) near(place(n)[1], 0, 1e-3, `${n} on the wall`);
    assert.ok(worstMiss(doc, clip, camera) < 0.05);
    choose('G0');
    assert.throws(() => run(ctx, 'clip.set_plane', { plane: 'GROUND' }));
  });
  test('setting up the tracking scene gives the render the clip\'s size and range, its picture behind, and a floor for shadows', () => {
    const { ctx, doc, clip } = solvedScene(filmed({ camera: { k1: -0.1 } }), { camera: { lens: 50, k1: -0.1 }, start: 5, solveSettings: { model: 'PERSPECTIVE', refine: {} } });
    run(ctx, 'clip.setup_tracking_scene');
    assert.deepEqual([doc.render.width, doc.render.height, doc.frameStart, doc.frameEnd, doc.fps, doc.render.filmTransparent], [W, H, 5, 44, 24, true]);
    assert.equal(doc.compositorEnabled, true);
    assert.deepEqual(doc.compositor.nodes.map((n) => n.type).sort(), ['CMP_ALPHA_OVER', 'CMP_MOVIE_CLIP', 'CMP_MOVIE_DISTORTION', 'CMP_OUTPUT', 'CMP_RENDER_LAYERS', 'CMP_SCALE']);
    const ground = doc.objects.find((o) => o.name === 'Tracking Ground');
    assert.equal(ground.shadowCatcher, true);
    near(ground.location[2], Math.min(...clip.solve.points.filter(Boolean).map((p) => p[2])), 1e-9, 'under the lowest point');
    const count = doc.objects.length;
    run(ctx, 'clip.setup_tracking_scene');
    assert.equal(doc.objects.length, count, 'a second time adds nothing');
    // Solving again keeps the floor, and clearing takes away only the solve.
    run(ctx, 'clip.solve');
    assert.equal(doc.objects.length, count);
    run(ctx, 'clip.solve_clear');
    assert.ok(doc.objects.some((o) => o.name === 'Tracking Cube') && !doc.objects.some((o) => o.type === 'CAMERA'));
  });
  test('a document from before clips had cameras, masks and planes opens and solves', () => {
    const doc = createDefaultScene();
    delete doc.masks;
    doc.clips = [{ id: 'old', name: 'Old', kind: 'IMAGES', frames: [{}], width: 100, height: 80, fps: 24, start: 1, tracks: [{ id: 'a', name: 'A', points: { 0: [5, 5] }, score: 1 }] }];
    const back = deserialize(serialize(doc));
    assert.deepEqual(clipCamera(back.clips[0]), defaultClipCamera());
    run(context(back), 'mask.new');
    assert.equal(back.masks.length, 1);
    assert.deepEqual(patternAt(back.clips[0].tracks[0], 0), box(8));
    near(clipPlace(back.clips[0], [100, 40])[0], 1);
    near(clipPlace(back.clips[0], [50, 0])[1], 0.8);
  });
});

describe('lens distortion', () => {
  const LENSES = [{ k1: -0.2, k2: 0.05, k3: -0.01 }, { model: 'DIVISION', k1: -0.12, k2: 0.02 }, { model: 'BROWN', k1: -0.15, k2: 0.03, k3: 0.001, k4: -0.001, p1: 0.004, p2: -0.003 }].map((x) => ({ ...defaultClipCamera(), lens: 30, cx: 650, cy: 352, aspect: 1.1, ...x }));
  test('every model has an inverse: places come back within a thousandth of a pixel', () => {
    for (const camera of LENSES) for (const p of [[10, 12], [640, 360], [1270, 30], [300, 700], [900, 100]]) {
      const there = undistortPoint(camera, W, H, p);
      const back = distortPoint(camera, W, H, there);
      assert.ok(Math.hypot(back[0] - p[0], back[1] - p[1]) < 1e-3, `${camera.model} ${p} ${back}`);
    }
  });
  test('the models do what their formulas say', () => {
    const at = (camera, r) => { const [x] = distortPoint({ ...defaultClipCamera(), lens: 36, ...camera }, 1000, 1000, [500 + r * 1000, 500]); return (x - 500) / 1000; };
    near(at({ k1: -0.2, k2: 0.1 }, 0.4), 0.4 * (1 - 0.2 * 0.16 + 0.1 * 0.0256), 1e-9);
    const [r, k] = [0.4, (x) => 1 + 0.1 * x + 2 * x ** 4];
    near(at({ model: 'BROWN', k1: 0.1, k4: 2, p1: 0, p2: 0 }, r), r * k(r * r), 1e-9);
    const d = at({ model: 'DIVISION', k1: -0.3 }, 0.4);
    near(d / (1 - 0.3 * d * d), 0.4, 1e-9, 'the bent place, divided, is the straight one');
  });
  test('a picture undistorted and distorted again is the picture, and a bent line comes out straight', () => {
    const [w, h] = [240, 160];
    const camera = { ...defaultClipCamera(), lens: 30, k1: -0.25 };
    const data = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; data[o] = 0.5 + 0.3 * Math.sin(x / 9) * Math.cos(y / 11); data[o + 1] = x / w; data[o + 2] = y / h; data[o + 3] = 1; }
    const straight = distortImage({ width: w, height: h, data }, camera, 'UNDISTORT');
    const back = distortImage(straight, camera, 'DISTORT');
    let worst = 0;
    for (let y = 30; y < h - 30; y++) for (let x = 40; x < w - 40; x++) worst = Math.max(worst, Math.abs(back.data[(y * w + x) * 4] - data[(y * w + x) * 4]));
    assert.ok(worst < 0.01, `${worst}`);
    // The line y = 130 of the world, as the lens bends it, drawn and undone.
    const bent = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = undistortPoint(camera, w, h, [x + 0.5, y + 0.5]); bent[(y * w + x) * 4] = 255 * Math.max(0, 1 - Math.abs(u[1] - 130) / 3); }
    const flat = distortImage({ width: w, height: h, data: bent }, camera, 'UNDISTORT').data;
    for (const x of [20, 70, 120, 170, 220]) { let [sum, mass] = [0, 0]; for (let y = 0; y < h; y++) { sum += flat[(y * w + x) * 4] * (y + 0.5); mass += flat[(y * w + x) * 4]; } near(sum / mass, 130, 0.1, `at ${x}`); }
  });
});

// ─────────────── pictures to follow
const hash = (x, y) => { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const smooth = (x, y) => { const [i, j] = [Math.floor(x), Math.floor(y)]; let [a, b] = [x - i, y - j]; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); return (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) + (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b; };
const texture = (x, y) => 255 * (0.6 * smooth(x / 5 + 100, y / 5 + 100) + 0.4 * smooth(x / 2.3 + 50, y / 2.3 + 80));
/** A picture whose place p shows what `from(p)` has in the texture. */
const picture = (from, width = 160, height = 130) => { const luma = new Float32Array(width * height); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) luma[y * width + x] = texture(...from(x + 0.5, y + 0.5)); return { width, height, luma }; };
/** Frames that move by (1.37, −0.61) a frame, turning and growing about (80, 65). */
const moving = (count, turn = 0, grow = 1) => Array.from({ length: count }, (_, f) => picture((x, y) => { const [k, a] = [grow ** f, turn * f]; const [dx, dy] = [x - 80 - f * 1.37, y - 65 + f * 0.61]; return [80 + (Math.cos(a) * dx + Math.sin(a) * dy) / k, 65 + (-Math.sin(a) * dx + Math.cos(a) * dy) / k]; }));

describe('following markers', () => {
  test('every motion model follows its own kind of movement to a tenth of a pixel, shape and all', () => {
    for (const [model, turn, grow] of [['LOCATION', 0, 1], ['LOCATION_ROTATION', 0.04, 1], ['LOCATION_SCALE', 0, 1.02], ['LOCATION_ROTATION_SCALE', 0.04, 1.02], ['AFFINE', 0.04, 1.02], ['PERSPECTIVE', 0.04, 1.02]]) {
      const frames = moving(8, turn, grow);
      const track = createMarkerTrack({ tracks: [] }, 0, [80, 65], { model });
      assert.equal(followTrack(track, (f) => frames[f], 0, 7), 7, model);
      const [x, y] = track.points[7];
      assert.ok(Math.hypot(x - 80 - 7 * 1.37, y - 65 + 7 * 0.61) < 0.1, `${model} ${x} ${y}`);
      const [c, s] = [Math.cos(turn * 7) * grow ** 7, Math.sin(turn * 7) * grow ** 7];
      const corner = patternAt(track, 7)[0];
      near(corner[0], -8 * c + 8 * s, 0.25, `${model} shape`);
      near(corner[1], -8 * s - 8 * c, 0.25, `${model} shape`);
      assert.ok(track.scores[7] > 0.98);
    }
  });
  test('backwards too, and tracking stops where a marker was set by hand', () => {
    const frames = moving(8);
    const track = createMarkerTrack({ tracks: [] }, 7, [80 + 7 * 1.37, 65 - 7 * 0.61]);
    assert.equal(followTrack(track, (f) => frames[f], 7, 0), 7);
    assert.ok(Math.hypot(track.points[0][0] - 80, track.points[0][1] - 65) < 0.1);
    setMarker(track, 3, [84, 63]);
    const again = { ...structuredClone(track) };
    clearTrackPath(again, 7, 'UPTO');
    setMarker(again, 3, [84, 63]);
    followTrack(again, (f) => frames[f], 7, 0);
    assert.deepEqual(again.points[3], [84, 63], 'the hand-set marker stays');
    assert.equal(again.points[2], undefined);
    assert.ok(again.points[4], 'and all before it is followed');
  });
  test('a marker lost, off the margin, or below its correlation is not guessed', () => {
    const frames = moving(4);
    frames[2] = { ...frames[2], luma: Float32Array.from(frames[2].luma, (_, i) => texture((i % 160) * 1.7 + 400, Math.floor(i / 160) * 1.3 + 900)) };
    const lost = createMarkerTrack({ tracks: [] }, 0, [80, 65], { minCorrelation: 0.8 });
    assert.equal(followTrack(lost, (f) => frames[f], 0, 3), 1);
    assert.deepEqual(trackFrames(lost), [0, 1]);
    const edge = createMarkerTrack({ tracks: [] }, 0, [80, 65], { margin: 80 });
    assert.equal(followTrack(edge, (f) => moving(3)[f], 0, 2), 0);
  });
  test('channels choose which colours are compared', () => {
    const colour = (f) => { const p = picture((x, y) => [x - f * 2, y]); const rgba = new Uint8ClampedArray(160 * 130 * 4); for (let i = 0; i < p.luma.length; i++) { rgba[i * 4] = 255 * hash(i, f + 1); rgba[i * 4 + 1] = p.luma[i]; rgba[i * 4 + 3] = 255; } return { width: 160, height: 130, rgba }; };
    const frames = [0, 1, 2, 3].map(colour);
    const green = createMarkerTrack({ tracks: [] }, 0, [80, 65], { red: false, blue: false });
    assert.equal(followTrack(green, (f) => frames[f], 0, 3), 3);
    near(green.points[3][0], 86, 0.15);
    const red = createMarkerTrack({ tracks: [] }, 0, [80, 65], { green: false, blue: false });
    assert.equal(followTrack(red, (f) => frames[f], 0, 3), 0, 'red is only noise here');
  });
  test('refining lays a marker on what its keyframe shows', () => {
    const frames = moving(5);
    const track = createMarkerTrack({ tracks: [] }, 0, [80, 65]);
    track.points[4] = [80 + 4 * 1.37 + 2.2, 65 - 4 * 0.61 - 1.7];
    assert.ok(refineMarker(track, (f) => frames[f], 4) > 0.98);
    assert.ok(Math.hypot(track.points[4][0] - 80 - 4 * 1.37, track.points[4][1] - 65 + 4 * 0.61) < 0.1);
    assert.equal(refineMarker(track, (f) => frames[f], 0), null, 'nothing before it');
  });
  test('features are found on corners, strongest first, apart from each other, the edge and the markers there are', () => {
    const squares = [[40, 40], [100, 40], [40, 90], [100, 90]];
    const luma = new Float32Array(160 * 130).fill(40);
    for (const [x, y] of squares) for (let j = 0; j < 14; j++) for (let i = 0; i < 14; i++) luma[(y + j) * 160 + x + i] = 220;
    const frame = { width: 160, height: 130, luma };
    const found = detectFeatures(frame, { distance: 8, margin: 10, count: 50, threshold: 0.2 });
    assert.equal(found.length, 16);
    for (const [x, y] of found) assert.ok(squares.some(([a, b]) => [a, a + 14].some((u) => [b, b + 14].some((v) => Math.hypot(x - u, y - v) < 4))), `${x},${y}`);
    assert.equal(detectFeatures(frame, { distance: 30, margin: 10, count: 50, threshold: 0.2 }).length, 4);
    assert.equal(detectFeatures(frame, { distance: 30, margin: 10, count: 50, threshold: 0.2, taken: [[47, 47]] }).length, 3);
    assert.equal(detectFeatures({ ...frame, luma: new Float32Array(160 * 130) }).length, 0);
  });
});

describe('editing tracks', () => {
  const scene = () => { const ctx = context(); const track = (id, x, frames, more = {}) => ({ id, name: id, points: Object.fromEntries(frames.map((f) => [f, [x + f, 50]])), score: 1, sel: true, ...more }); ctx.doc.clips = [{ id: 'c', name: 'C', kind: 'IMAGES', frames: Array(10).fill({}), width: 200, height: 100, fps: 24, start: 1, tracks: [track('A', 10, [0, 1, 2, 3, 4, 5]), track('B', 12, [4, 5, 6, 7])] }]; ctx.doc.frame = 4; return { ctx, clip: ctx.doc.clips[0] }; };
  test('paths are cleared before, after or all round the frame, and locked tracks are left alone', () => {
    for (const [action, left] of [['UPTO', [3, 4, 5]], ['REMAINED', [0, 1, 2, 3]], ['ALL', [3]]]) {
      const { ctx, clip } = scene();
      run(ctx, 'clip.clear_track_path', { action });
      assert.deepEqual(trackFrames(clip.tracks[0]), left, action);
    }
    const { ctx, clip } = scene();
    clip.tracks.forEach((t) => { t.lock = true; });
    assert.equal(run(ctx, 'clip.clear_track_path', { action: 'ALL' }), 'CANCELLED');
    assert.equal(run(ctx, 'clip.delete_track'), 'CANCELLED');
    assert.equal(trackFrames(clip.tracks[0]).length, 6);
  });
  test('joined tracks become one, going over from one to the other where they overlap', () => {
    const { ctx, clip } = scene();
    run(ctx, 'clip.join_tracks', { active: 'A' });
    assert.deepEqual(clip.tracks.map((t) => t.name), ['A']);
    assert.deepEqual(trackFrames(clip.tracks[0]), [0, 1, 2, 3, 4, 5, 6, 7]);
    near(clip.tracks[0].points[0][0], 10);
    near(clip.tracks[0].points[7][0], 19);
    near(clip.tracks[0].points[4][0], 14);
    near(clip.tracks[0].points[5][0], 17);
  });
  test('markers are keyed, unkeyed, switched off and deleted at the frame; tracks hidden, shown, locked and selected', () => {
    const { ctx, clip } = scene();
    const [a, b] = clip.tracks;
    run(ctx, 'clip.keyframe_insert');
    assert.equal(a.keys[3], true);
    run(ctx, 'clip.keyframe_delete');
    assert.equal(a.keys[3], undefined);
    run(ctx, 'clip.disable_markers');
    assert.equal(markerAt(a, 3), null);
    assert.equal(switchMarker(a, 3), true);
    assert.ok(markerAt(a, 3));
    run(ctx, 'clip.delete_marker');
    assert.equal(a.points[3], undefined);
    run(ctx, 'clip.hide_tracks');
    assert.ok(a.hide && b.hide && !a.sel);
    run(ctx, 'clip.hide_tracks_clear');
    assert.ok(!a.hide && a.sel);
    run(ctx, 'clip.select_all', { action: 'DESELECT' });
    b.sel = true;
    run(ctx, 'clip.lock_tracks', { action: 'LOCK' });
    assert.ok(b.lock && !a.lock);
    run(ctx, 'clip.lock_tracks', { action: 'UNLOCK' });
    run(ctx, 'clip.delete_track');
    assert.deepEqual(clip.tracks.map((t) => t.name), ['A']);
    assert.equal(clipFrameAt(clip, 99), 9);
  });
  test('a pattern set by hand grows its search area with it', () => {
    const { clip } = scene();
    setPattern(clip.tracks[0], 2, box(40));
    assert.deepEqual(patternAt(clip.tracks[0], 2)[2], [40, 40]);
    assert.deepEqual(clip.tracks[0].search, [-40, -40, 40, 40]);
  });
});

describe('plane tracks', () => {
  /** Corners of a sheet that turns in perspective, and points on it. */
  const sheet = (f, u, v) => { const a = f * 0.05; const [x, y] = [u * 2 - 1, v * 2 - 1]; const z = 5 + Math.sin(a) * x; return [160 + (Math.cos(a) * x * 300) / z + f * 2, 120 + (y * 300) / z]; };
  const planeClip = () => { const clip = { id: 'p', name: 'P', kind: 'IMAGES', frames: Array(12).fill({}), width: 320, height: 240, start: 1, tracks: [] }; [[0, 0], [1, 0], [1, 1], [0, 1], [0.4, 0.6]].forEach(([u, v], i) => { const track = createMarkerTrack(clip, 0, sheet(0, u, v)); for (let f = 1; f < 12; f++) track.points[f] = sheet(f, u, v); track.sel = true; track.name = `P${i}`; }); return clip; };
  test('the corners follow the sheet in perspective, also when a track ends and another is wrong', () => {
    const clip = planeClip();
    const plane = createPlane(clip, clip.tracks, 0);
    for (const f of [0, 5, 11]) [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => { const p = sheet(f, u, v); near(plane.corners[f][i][0], p[0], 1e-3); near(plane.corners[f][i][1], p[1], 1e-3); });
    // Corners moved by hand at one frame carry to the others, and between two such frames they blend.
    const half = [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]];
    setPlaneCorners(clip, plane, 0, half.map(([u, v]) => sheet(0, u, v)));
    near(plane.corners[11][2][0], sheet(11, 0.75, 0.75)[0], 1e-3);
    assert.equal(createPlane(clip, clip.tracks.slice(0, 3), 0), null);
  });
  test('a picture is laid on four corners in perspective, with soft edges and no colour of its own outside', () => {
    const image = { width: 2, height: 2, data: Float32Array.from([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1]) };
    const { image: laid, plane } = warpToCorners(image, [[10, 10], [50.5, 10], [50.5, 40], [10, 40]], 80, 60);
    const at = (x, y) => [...laid.data.slice((y * 80 + x) * 4, (y * 80 + x) * 4 + 4)];
    assert.deepEqual(at(12, 12), [1, 0, 0, 1]);
    assert.deepEqual(at(5, 5), [0, 0, 0, 0]);
    near(plane[20 * 80 + 50], 0.5, 1e-6, 'a half-covered pixel');
    near(plane.reduce((a, b) => a + b, 0), 40.5 * 30, 1e-3);
  });
});

describe('stabilization', () => {
  /** Two marks on a picture that moves, turns and grows about a wandering middle. */
  const shaky = () => {
    const clip = { id: 's', name: 'S', kind: 'IMAGES', frames: Array(10).fill({}), width: 400, height: 300, start: 1, tracks: [] };
    const at = (f, [x, y]) => { const [a, k] = [0.03 * Math.sin(f), 1 + 0.02 * f]; const [dx, dy] = [(x - 200) * k, (y - 150) * k]; return [200 + f * 3 + Math.cos(a) * dx - Math.sin(a) * dy, 150 - f * 2 + Math.sin(a) * dx + Math.cos(a) * dy]; };
    for (const p of [[100, 100], [300, 120], [180, 220]]) { const track = createMarkerTrack(clip, 0, p); for (let f = 1; f < 10; f++) track.points[f] = at(f, p); }
    return { clip, at };
  };
  const shown = (clip, f, p) => { const m = stabilizationAt(clip, f).matrix; return [m[0] * p[0] + m[1] * p[1] + m[2], m[3] * p[0] + m[4] * p[1] + m[5]]; };
  // A hundredth of the picture's height is added to every distance, as the reference does, so the size is held to about a fifth of a percent.
  test('with rotation and scale every place of the picture stays where it was at the anchor', () => {
    const { clip, at } = shaky();
    clip.stabilization = { useRotation: true, useScale: true };
    for (let f = 0; f < 10; f++) for (const p of [[100, 100], [20, 280]]) { const q = shown(clip, f, at(f, p)); near(q[0], p[0], 0.8, `frame ${f}`); near(q[1], p[1], 0.8, `frame ${f}`); }
    near(stabilizationAt(clip, 4).scale, 1 / 1.08, 0.004);
    near(stabilizationAt(clip, 4).angle, -0.03 * Math.sin(4), 1e-6);
  });
  test('without them only the place is held; strengths, offset and a target angle and scale do their part', () => {
    const { clip, at } = shaky();
    clip.stabilization = {};
    const mean = (f, how) => [0, 1].map((k) => [[100, 100], [300, 120], [180, 220]].reduce((s, p) => s + how(f, at(f, p))[k], 0) / 3);
    const held = mean(6, (f, p) => shown(clip, f, p));
    near(held[0], 580 / 3, 0.01);
    near(held[1], 440 / 3, 0.01);
    assert.equal(stabilizationAt(clip, 6).angle, 0);
    clip.stabilization = { influenceLocation: 0 };
    assert.deepEqual(stabilizationAt(clip, 6).matrix.map((x) => Math.round(x * 1e6) / 1e6 + 0), [1, 0, 0, 0, 1, 0]);
    clip.stabilization = { influenceLocation: 0, offsetX: 12, angle: 0.5, scale: 2 };
    const middle = shown(clip, 0, [200, 150]);
    near(middle[0], 212, 1e-6);
    near(stabilizationAt(clip, 0).scale, 2, 1e-9);
    near(stabilizationAt(clip, 0).angle, 0.5, 1e-9);
  });
  test('hiding the edges scales up just enough, and no more than allowed', () => {
    const { clip } = shaky();
    clip.stabilization = { useRotation: true, useScale: true, autoscale: true, maxScale: 5 };
    const uncovered = () => { let least = Infinity; for (const { matrix: m } of stabilizationPath(clip).values()) { const det = m[0] * m[4] - m[1] * m[3]; for (const [x, y] of [[0, 0], [400, 0], [400, 300], [0, 300]]) { const [u, v] = [x - m[2], y - m[5]]; const q = [(m[4] * u - m[1] * v) / det, (m[0] * v - m[3] * u) / det]; least = Math.min(least, q[0], q[1], 400 - q[0], 300 - q[1]); } } return least; };
    near(uncovered(), 0, 1e-6, 'the worst corner just touches the edge');
    clip.stabilization.maxScale = 1.02;
    assert.ok(uncovered() < -1);
  });
  test('moving a picture there and back gives it again', () => {
    const [w, h] = [60, 40];
    const data = Float32Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 1 : 0.5 + 0.4 * Math.sin((i >> 2) % w / 6)));
    const m = [1.1, -0.1, 3, 0.1, 1.1, -2];
    const back = moveImage(moveImage({ width: w, height: h, data }, m), m, { invert: true });
    near(back.data[(20 * w + 30) * 4], data[(20 * w + 30) * 4], 0.01);
  });
});

describe('masks', () => {
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const masked = (make) => { const doc = {}; const mask = createMask(doc); make(mask.layers[0], mask); return mask; };
  test('coverage is exact: a circle has its area, and a triangle off the picture only the part inside', () => {
    near(sum(rasterizeMask(masked((l) => addMaskCircle(l, [0.5, 0.5], 0.25, 2)), 400, 200).data), Math.PI * 1e4, 12);
    near(sum(rasterizeMask(masked((l) => addMaskSquare(l, [0.5, 0.5], 0.2501, 1)), 100, 100).data), 50.02 ** 2, 0.01);
    near(sum(fillCoverage([[[-10, 5], [10, 5], [10, 15], [-10, 15]]], 40, 20)), 100, 1e-4);
    const half = rasterizeMask(masked((l) => createMaskSpline(l, [[0, 0], [0.505, 0], [0.505, 1], [0, 1]], { cyclic: true, type: 'VECTOR' })), 100, 10).data;
    near(half[50], 0.5, 1e-5, 'an edge through the middle of a pixel covers half of it');
  });
  test('feather fades outwards when positive and inwards when negative, by the falloff', () => {
    const line = (feather, falloff) => { const data = rasterizeMask(masked((l) => { l.falloff = falloff; addMaskSquare(l, [0.5, 0.5], 0.25); for (const p of l.splines[0].points) p.feather = feather; }), 200, 200).data; return (x) => data[100 * 200 + x]; };
    const out = line(0.1, 'LINEAR');
    assert.equal(out(100), 1);
    near(out(159), 0.525, 0.01, 'half way out');
    assert.equal(out(171), 0);
    const inside = line(-0.1, 'LINEAR');
    near(inside(140), 0.475, 0.01);
    assert.equal(inside(152), 0);
    assert.equal(inside(100), 1);
    near(line(0.1, 'SMOOTH')(154), 3 * 0.775 ** 2 - 2 * 0.775 ** 3, 0.01);
  });
  test('layers combine by their blend, opacity and inversion, and hidden ones do not count', () => {
    const at = (blend, more = {}) => { const mask = masked((l) => addMaskSquare(l, [0.4, 0.5], 0.3)); const top = Object.assign(createMaskLayer(mask), { blend, ...more }); addMaskSquare(top, [0.6, 0.5], 0.3); const d = rasterizeMask(mask, 100, 100).data; return [20, 50, 80, 97].map((x) => Math.round(d[50 * 100 + x] * 100) / 100); };
    assert.deepEqual(at('MERGE_ADD'), [1, 1, 1, 0]);
    assert.deepEqual(at('MERGE_SUBTRACT'), [1, 0, 0, 0]);
    assert.deepEqual(at('MULTIPLY'), [0, 1, 0, 0]);
    assert.deepEqual(at('DIFFERENCE'), [1, 0, 1, 0]);
    assert.deepEqual(at('REPLACE'), [0, 1, 1, 0]);
    assert.deepEqual(at('SUBTRACT', { opacity: 0.5 }), [1, 0.5, 0, 0]);
    assert.deepEqual(at('ADD', { invert: true }), [1, 1, 0, 1]);
    assert.deepEqual(at('MERGE_ADD', { hide: true }), [1, 1, 0, 0]);
  });
  test('shape keys move the shape between frames, held outside them, and editing at a frame keys it', () => {
    const mask = masked((l) => addMaskSquare(l, [0.25, 0.5], 0.1));
    const [layer] = mask.layers;
    insertMaskKey(layer, 1);
    editMaskShape(layer, 11, ([s]) => { for (const p of s.points) for (const k of ['co', 'hl', 'hr']) p[k] = [p[k][0] + 0.5, p[k][1]]; });
    assert.equal(layer.keys.length, 2);
    const left = (f) => Math.min(...maskShapeAt(layer, f)[0].points.map((p) => p.co[0]));
    near(left(1), 0.15);
    near(left(6), 0.4);
    near(left(99), 0.65);
    layer.keys[0].interp = 'CONSTANT';
    near(left(10), 0.15);
    const middle = (f) => { const d = rasterizeMask(mask, 100, 100, f).data; return d[50 * 100 + 75]; };
    assert.deepEqual([middle(1), middle(11)], [0, 1]);
  });
  test('a point put on a curve, also a moving one, leaves its shape alone; ends are extended and points deleted in every key', () => {
    const mask = masked((l) => addMaskCircle(l, [0.4, 0.5], 0.2));
    const [layer] = mask.layers;
    insertMaskKey(layer, 1);
    editMaskShape(layer, 9, ([s]) => { s.points[1].co[0] += 0.2; });
    const before = [1, 5, 9].map((f) => rasterizeMask(mask, 120, 120, f).data);
    const hit = nearestOnMask(maskShapeAt(layer, 9), [0.55, 0.36], 120, 120);
    insertMaskPoint(layer, layer.splines[0], hit.segment, hit.t);
    assert.equal(layer.splines[0].points.length, 5);
    [1, 9].forEach((f) => { const now = rasterizeMask(mask, 120, 120, f).data; const was = before[f === 1 ? 0 : 2]; assert.ok(Math.max(...now.map((x, i) => Math.abs(x - was[i]))) < 0.03, `frame ${f}`); });
    assert.equal(deleteMaskPoints(layer, (p, s) => s.points.indexOf(p) === 0), 1);
    assert.equal(layer.keys[0].shape[0].length, 4 * 7);
    const open = createMaskSpline(layer, [[0.1, 0.1], [0.2, 0.1]]);
    extendMaskSpline(layer, open, [0.3, 0.1]);
    extendMaskSpline(layer, open, [0, 0.1], { atStart: true });
    assert.deepEqual(open.points.map((p) => p.co[0]), [0, 0.1, 0.2, 0.3]);
    assert.equal(sum(rasterizeMask({ layers: [{ ...layer, splines: [open], keys: [] }] }, 50, 50).data), 0, 'an open curve covers nothing');
    assert.ok(maskPolyline(open, 100, 100).length > 6);
  });
  test('a curve follows its track or plane, can be edited while it does, and stays in place when let go', () => {
    const ctx = context();
    const track = { id: 't', name: 'T', points: Object.fromEntries(Array.from({ length: 10 }, (_, f) => [f, [50 + f * 4, 50 + f]])), score: 1, sel: true };
    ctx.doc.clips = [{ id: 'c', name: 'C', kind: 'IMAGES', frames: Array(10).fill({}), width: 200, height: 100, start: 1, tracks: [track] }];
    run(ctx, 'mask.new');
    run(ctx, 'mask.primitive_add', { shape: 'SQUARE', x: 0.25, y: 0.5, size: 0.1 });
    run(ctx, 'mask.parent_set', {});
    const [layer] = ctx.doc.masks[0].layers;
    const left = (f) => Math.min(...maskSplinesAt(layer, f, ctx.doc.clips)[0].points.map((p) => p.co[0]));
    near(left(1), 0.2);
    near(left(6), 0.2 + 20 / 200);
    near(left(50), 0.2 + 36 / 200, 1e-9, 'after the track ends it stays');
    const back = maskPlaceBeforeParent(layer.splines[0], 6, ctx.doc.clips, [0.5, 0.5]);
    near(back[0], 0.4);
    near(back[1], 0.45);
    ctx.doc.frame = 6;
    run(ctx, 'mask.parent_clear');
    assert.equal(layer.splines[0].parent, null);
    near(left(6), 0.3);
    near(left(1), 0.3);
    bakeMaskParent(layer, layer.splines[0], 6, ctx.doc.clips);
    near(left(6), 0.3);
  });
  test('the operators draw, close, select, delete, and set handles and layers', () => {
    const ctx = context();
    run(ctx, 'mask.new');
    run(ctx, 'mask.primitive_add', { shape: 'CIRCLE', x: 0.5, y: 0.5, size: 0.4 });
    const mask = ctx.doc.masks[0];
    const [layer] = mask.layers;
    assert.equal(layer.splines[0].points.filter((p) => p.sel).length, 4);
    run(ctx, 'mask.cyclic_toggle');
    assert.equal(layer.splines[0].cyclic, false);
    run(ctx, 'mask.cyclic_toggle');
    run(ctx, 'mask.handle_type_set', { type: 'VECTOR' });
    const diamond = sum(rasterizeMask(mask, 200, 200).data);
    const ratio = ctx.doc.render.width / ctx.doc.render.height;
    near(diamond / (2 * 40 * 40 * ratio), 1, 0.01, 'straight handles make a diamond');
    run(ctx, 'mask.shape_key_insert');
    assert.equal(layer.keys.length, 1);
    run(ctx, 'mask.shape_key_clear');
    assert.equal(layer.keys.length, 0);
    run(ctx, 'mask.layer_add');
    assert.equal(mask.active, mask.layers[1].id);
    run(ctx, 'mask.layer_move', { direction: 'DOWN' });
    assert.equal(mask.layers[0].id, mask.active);
    run(ctx, 'mask.layer_remove');
    run(ctx, 'mask.select_all', { action: 'SELECT' });
    run(ctx, 'mask.point_delete');
    assert.equal(mask.layers[0].splines.length, 0);
    run(ctx, 'mask.remove');
    assert.equal(ctx.doc.masks.length, 0);
    const back = deserialize(serialize(ctx.doc));
    assert.deepEqual(back.masks, []);
  });
});

describe('compositor nodes for footage', () => {
  const [w, h] = [40, 20];
  const flat = (r, g, b, a = 1, width = w, height = h) => { const data = new Float32Array(width * height * 4); for (let i = 0; i < data.length; i += 4) data.set([r, g, b, a], i); return { width, height, data }; };
  const footage = (width = w, height = h, colour = () => [255, 0, 0]) => { const rgba = new Uint8ClampedArray(width * height * 4); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set([...colour(x, y), 255], (y * width + x) * 4); return { width, height, rgba }; };
  const setup = () => { const doc = createDocument(); doc.frame = 3; doc.clips = [{ id: 'c', name: 'C', kind: 'IMAGES', frames: Array(6).fill({}), width: w, height: h, fps: 24, start: 1, tracks: [{ id: 't', name: 'T', points: { 0: [10, 10], 1: [11, 10], 2: [14, 12], 3: [18, 12] }, score: 1 }] }]; return doc; };
  /** One node's answer, with what it is given. */
  const through = (doc, type, values, { image = flat(0, 0, 0, 0), out, frames } = {}) => {
    const graph = { kind: 'COMPOSITOR', nodes: [], links: [] };
    const add = (t, v) => { const n = createNode(t, 0, 0, v); graph.nodes.push(n); return n; };
    const node = add(type, values);
    const output = add('CMP_OUTPUT');
    if (NODE_TYPES[type].inputs.some((s) => s.name === 'Image')) addLink(graph, add('CMP_RENDER_LAYERS').id, 'Image', node.id, 'Image');
    addLink(graph, node.id, out ?? NODE_TYPES[type].outputs[0].name, output.id, 'Image');
    return evalCompositor(graph, image, null, { doc, clipFrame: frames ?? (() => footage()) });
  };
  const at = (img, x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)].map((v) => Math.round(v * 1000) / 1000);
  test('Movie Clip gives the frame in linear colour, at the render\'s size, and says which frames it needs', () => {
    const doc = setup();
    const asked = [];
    const image = through(doc, 'CMP_MOVIE_CLIP_V1', { clip: 'c', fit: 'STRETCH' }, { frames: (clip, n) => { asked.push(n); return footage(80, 40, (x) => (x < 40 ? [188, 188, 188] : [0, 0, 255])); } });
    assert.deepEqual([image.width, image.height, asked[0]], [w, h, 2]);
    near(at(image, 5, 5)[0], 0.503, 0.002);
    assert.deepEqual(at(image, 30, 5), [0, 0, 1, 1]);
    const fitted = through(doc, 'CMP_MOVIE_CLIP_V1', { clip: 'c', fit: 'FIT' }, { frames: () => footage(20, 20) });
    assert.deepEqual([at(fitted, 2, 10)[3], at(fitted, 20, 10)], [0, [1, 0, 0, 1]]);
    doc.compositor = { nodes: [createNode('CMP_MOVIE_CLIP_V1', 0, 0, { clip: 'c' })], links: [] };
    assert.deepEqual(clipFramesFor(doc).map(([c, n]) => [c.id, n]), [['c', 2]]);
    const missing = through(doc, 'CMP_MOVIE_CLIP_V1', { clip: 'c' }, { frames: () => null });
    assert.deepEqual(at(missing, 5, 5), [0, 0, 0, 0]);
  });
  test('Mask gives the mask at the frame, and steps through the shutter when it moves', () => {
    const doc = setup();
    const mask = createMask(doc);
    addMaskSquare(mask.layers[0], [0.25, 0.5], 0.125, w / h);
    const still = through(doc, 'CMP_MASK_V1', { mask: mask.id });
    assert.deepEqual([at(still, 10, 10), at(still, 30, 10)], [[1, 1, 1, 1], [0, 0, 0, 1]]);
    insertMaskKey(mask.layers[0], 1);
    editMaskShape(mask.layers[0], 5, ([s]) => { for (const p of s.points) for (const k of ['co', 'hl', 'hr']) p[k] = [p[k][0] + 0.5, p[k][1]]; });
    const moved = through(doc, 'CMP_MASK_V1', { mask: mask.id });
    near(at(moved, 20, 10)[0], 1, 1e-6, 'half way');
    const blurred = through(doc, 'CMP_MASK_V1', { mask: mask.id, samples: 16, shutter: 0.5 });
    assert.ok(at(blurred, 15, 10)[0] > 0.3 && at(blurred, 15, 10)[0] < 0.9, `${at(blurred, 15, 10)}`);
    near(blurred.data.filter((_, i) => i % 4 === 0).reduce((a, b) => a + b), moved.data.filter((_, i) => i % 4 === 0).reduce((a, b) => a + b), 1, 'the same amount, spread');
  });
  test('Stabilize 2D moves the picture as the tracks ask, and back', () => {
    const doc = setup();
    const image = flat(0, 0, 0);
    image.data[(12 * w + 14) * 4] = 1;
    const held = through(doc, 'CMP_STABILIZE_V1', { clip: 'c' }, { image });
    near(at(held, 10, 10)[0], 1, 1e-5, 'the mark at (14, 12) is back at (10, 10)');
    const away = through(doc, 'CMP_STABILIZE_V1', { clip: 'c', direction: 'INVERT' }, { image });
    near(at(away, 18, 14)[0], 1, 1e-5);
  });
  test('Movie Distortion bends and unbends by the clip\'s lens', () => {
    const doc = setup();
    doc.clips[0].camera = { lens: 30, k1: -0.3 };
    const image = flat(0, 0, 0);
    for (let y = 0; y < h; y++) image.data[(y * w + 35) * 4] = 1;
    const peak = (img, y) => { let [s, m] = [0, 0]; for (let x = 0; x < w; x++) { s += x * img.data[(y * w + x) * 4]; m += img.data[(y * w + x) * 4]; } return s / m; };
    const straight = through(doc, 'CMP_MOVIE_DISTORTION_V1', { clip: 'c', direction: 'UNDISTORT' }, { image });
    const want = undistortPoint({ ...defaultClipCamera(), lens: 30, k1: -0.3 }, w, h, [35.5, 10.5])[0] - 0.5;
    near(peak(straight, 10), want, 0.15);
    assert.ok(want > 36);
    const bent = through(doc, 'CMP_MOVIE_DISTORTION_V1', { clip: 'c', direction: 'DISTORT' }, { image });
    assert.ok(peak(bent, 10) < 35);
  });
  test('Plane Track Deform lays the picture on the plane, with its matte', () => {
    const doc = setup();
    doc.clips[0].planes = [{ id: 'p', name: 'P', tracks: [], keys: {}, corners: { 2: [[10, 5], [20, 5], [20, 15], [10, 15]] }, image: null }];
    const laid = through(doc, 'CMP_PLANE_TRACK_DEFORM_V1', { clip: 'c', plane: 'p' }, { image: flat(0.5, 0.25, 1) });
    assert.deepEqual([at(laid, 15, 10), at(laid, 25, 10)], [[0.5, 0.25, 1, 1], [0, 0, 0, 0]]);
    const matte = through(doc, 'CMP_PLANE_TRACK_DEFORM_V1', { clip: 'c' }, { image: flat(0.5, 0.25, 1), out: 'Plane' });
    near(matte.data.filter((_, i) => i % 4 === 0).reduce((a, b) => a + b), 100, 1e-3);
  });
  test('Track Position is counted from the middle, the start or a frame, and gives the speed', () => {
    const doc = setup();
    const value = (values, out) => { const node = createNode('CMP_TRACK_POS_V1', 0, 0, { clip: 'c', track: 't', ...values }); return NODE_TYPES.CMP_TRACK_POS_V1.run(() => null, node, { doc, frame: 3, render: flat(0, 0, 0) })[out]; };
    near(value({}, 'X'), -6);
    near(value({}, 'Y'), 2);
    near(value({ position: 'RELATIVE_START' }, 'X'), 4);
    near(value({ position: 'RELATIVE_START' }, 'Y'), 2);
    near(value({ position: 'RELATIVE_FRAME', frameRelative: 2 }, 'X'), 3);
    near(value({ position: 'ABSOLUTE_FRAME', frameRelative: 1 }, 'X'), -10);
    assert.deepEqual([...value({}, 'Speed').data.slice(0, 4)], [3, -2, 4, 0]);
    // Through Transform, a mark in the picture's middle lands on the track.
    const image = flat(0, 0, 0);
    for (const [x, y] of [[19, 9], [20, 9], [19, 10], [20, 10]]) image.data[(y * w + x) * 4] = 1;
    const node = createNode('CMP_TRANSFORM_V1', 0, 0);
    const { Image: put } = NODE_TYPES.CMP_TRANSFORM_V1.run((name, def) => ({ Image: image, X: value({}, 'X'), Y: value({}, 'Y'), Angle: 0, Scale: 1 })[name] ?? def, node, { doc });
    let [sx, sy, m] = [0, 0, 0];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = put.data[(y * w + x) * 4]; sx += v * (x + 0.5); sy += v * (y + 0.5); m += v; }
    near(sx / m, 14, 0.01);
    near(sy / m, 12, 0.01);
  });
  test('Keying Screen spreads the colours under the markers over the picture', () => {
    const doc = setup();
    doc.clips[0].tracks.push({ id: 'u', name: 'U', points: { 2: [34, 12] }, score: 1 });
    const screen = through(doc, 'CMP_KEYING_SCREEN_V1', { clip: 'c' }, { frames: () => footage(w, h, (x) => (x < 24 ? [0, 255, 0] : [0, 0, 255])) });
    assert.ok(at(screen, 14, 12)[1] > 0.99 && at(screen, 34, 12)[2] > 0.99);
    near(at(screen, 23, 12)[1], at(screen, 24, 12)[2], 0.06, 'even half way');
    for (const p of [[0, 0], [39, 19]]) near(at(screen, ...p)[1] + at(screen, ...p)[2], 1, 0.002);
  });
  test('every operator of the clip editor is there, with a name in both languages', () => {
    for (const id of ['clip.solve', 'clip.solve_clear', 'clip.set_solver_keyframe', 'clip.set_origin', 'clip.set_plane', 'clip.set_axis', 'clip.set_scale', 'clip.setup_tracking_scene', 'clip.create_plane_track', 'clip.delete_plane_track', 'clip.stabilize_2d_set', 'mask.new', 'mask.primitive_add', 'mask.parent_set', 'mask.shape_key_insert', 'mask.handle_type_set', 'mask.feather_weight_clear']) assert.ok(getOp(id)?.en && getOp(id)?.ko, id);
  });
});
