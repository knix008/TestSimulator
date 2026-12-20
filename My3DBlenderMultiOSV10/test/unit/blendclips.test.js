// Movie clips, masks and the constraints that go by them, read from .blend files and compared with what Blender says of the same files
// (blendclips.data.js); how such clips get their files; and the settings that came with them. Nothing here needs Blender.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { importBlendScene } from '../../src/core/blendscene.js';
import { readFootage, runNames } from '../../src/core/blendclips.js';
import { openBlend } from '../../src/core/blendfile.js';
import { clipFolders, missingFiles, placeFiles, resizeClip } from '../../src/core/clipfiles.js';
import { reprojectTrack } from '../../src/core/clipops.js';
import { createDocument, deserialize, serialize, setFrame, worldMatrix } from '../../src/core/doc.js';
import { DISTORTION_MODELS, distortPoint, undistortPoint } from '../../src/core/lensdist.js';
import { maskSplinesAt, rasterizeMask } from '../../src/core/mask.js';
import { registerMaskOps, toMaskSquare } from '../../src/core/maskops.js';
import { stabilizationPath } from '../../src/core/tracktools.js';
import * as data from './blendclips.data.js';

const [W, H] = [320, 240];
const near = (a, b, eps, what = '') => {
  if (Array.isArray(a) || Array.isArray(b)) { assert.equal(a.length, b.length, what); a.forEach((x, i) => near(x, b[i], eps, `${what}[${i}]`)); return; }
  assert.ok(Math.abs(a - b) <= eps, `${what} ${a} is not near ${b} (±${eps})`);
};
const bytesOf = (name) => gunzipSync(Buffer.from(data[name].file, 'base64'));
const open = (name, frame, doc = createDocument()) => {
  Object.assign(doc.render, { width: W, height: H });
  const made = importBlendScene(doc, bytesOf(name));
  setFrame(doc, frame);
  return { doc, made, of: Object.fromEntries(made.map((o) => [o.name, o])) };
};
const rowsOf = (m) => [0, 1, 2].map((r) => [0, 1, 2, 3].map((c) => m.elements[c * 4 + r]));
const upward = ([x, y]) => [x / W, 1 - y / H];
/** How far a mask is from Blender's picture of it: the most any block of 16 by 16 differs. */
const apart = (doc, name, theirs, frame) => {
  const { data: value } = rasterizeMask(doc.masks.find((m) => m.name === name), W, H, frame, { clips: doc.clips });
  let most = 0;
  theirs.forEach((row, y) => row.forEach((v, x) => { let sum = 0; for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) sum += value[(y * 16 + j) * W + x * 16 + i]; most = Math.max(most, Math.abs(sum / 256 - v / 1000)); }));
  return most;
};

describe('movie clips in .blend files', () => {
  const { doc, made, of } = open('tracked', 6);
  const [clip] = doc.clips;
  test('the clip comes with its frames named, not filled, and is the one being worked on', () => {
    assert.deepEqual([clip.name, clip.kind, clip.width, clip.height, clip.start, clip.frames.length, doc.activeClip], ['Shot', 'IMAGES', W, H, 3, 10, clip.id]);
    assert.deepEqual([clip.frames[0], clip.frames[9].name, missingFiles(clip)], [{ name: 'f0001.png' }, 'f0010.png', 10]);
    assert.match(clip.missing, /move.f0001\.png$/);
    assert.deepEqual([made.left, made.clips.map((c) => c.id)], [[], [clip.id]]);
  });
  test('every marker is where it was, set by hand or found, on or off', () => {
    for (const { name, tracks } of data.tracked.tracking) {
      const view = name === 'Camera' ? clip : clip.objects.find((o) => o.name === name);
      assert.deepEqual(view.tracks.map((t) => t.name), tracks.map((t) => t.name));
      tracks.forEach((t, i) => {
        const ours = view.tracks[i];
        assert.equal(Object.keys(ours.points).length, t.markers.length);
        for (const [f, co, keyed, off] of t.markers) { near(upward(ours.points[f - 1]), co, 2e-6, `${t.name} at ${f}`); assert.deepEqual([Boolean(ours.keys[f - 1]), Boolean(ours.off?.[f - 1])], [keyed, off]); }
      });
    }
  });
  test("a track's settings, and what new ones start with", () => {
    const { model, match, minCorrelation, margin, frameLimit, weight, steadyWeight, red, green, blue, prepass, normalize, useMask, lock, color, pattern, search } = clip.tracks[0];
    assert.deepEqual({ model, match, minCorrelation, margin, frameLimit, weight, steadyWeight, red, green, blue, prepass, normalize, useMask, lock, color }, { model: 'AFFINE', match: 'PREVIOUS', minCorrelation: 0.6, margin: 7, frameLimit: 12, weight: 0.5, steadyWeight: 0.25, red: true, green: true, blue: false, prepass: false, normalize: true, useMask: true, lock: true, color: [0.2, 0.4, 0.6] });
    near(pattern, [[-12.8, -14.4], [19.2, -12], [16, 12], [-16, 14.4]], 1e-4);
    near(search, [-32, -31.2, 35.2, 28.8], 1e-4);
    assert.deepEqual([clip.tracks[1].hide, clip.tracks[1].prepass, clip.tracks[1].normalize], [true, true, false]);
    const s = clip.trackDefaults;
    assert.deepEqual([s.model, s.minCorrelation, s.frameLimit, s.prepass, s.pattern[2], s.search], ['LOCATION_ROTATION', 0.8, 5, false, [12.5, 12.5], [-40.5, -40.5, 40.5, 40.5]]);
    assert.deepEqual(clip.solveSettings, { model: 'PERSPECTIVE', refine: { focal: true }, keyframeA: 0, keyframeB: 9 });
  });
  test('solves: points, errors and the path of the camera, seen where the markers are', () => {
    for (const { name, scale, error, tracks } of data.tracked.tracking) {
      const view = name === 'Camera' ? clip : clip.objects.find((o) => o.name === name);
      near(view.solve.error, error, 1e-9);
      tracks.forEach((t, i) => { near(view.solve.points[i], t.solved, 1e-6); near(view.solve.trackErrors[i], t.error, 1e-9); });
      assert.deepEqual(view.solve.camera.map((c) => c.frame), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      if (name !== 'Camera') assert.equal(view.scale, scale);
    }
    // The lens was bent after the solve: without that the solved points fall on the markers.
    const plain = { ...clip, camera: { ...clip.camera, k1: 0, k2: 0, k3: 0 } };
    for (const t of clip.tracks) for (const f of [0, 9]) near(reprojectTrack(plain, t, f), t.points[f], 0.01);
  });
  test('the lens, the plane with its tracks, and stabilization', () => {
    const [focal, centre, sensor, k1, k2, k3] = data.tracked.camera;
    near([(clip.camera.lens * W) / clip.camera.sensor, clip.camera.cx, H - clip.camera.cy, clip.camera.sensor, clip.camera.k1, clip.camera.k2, clip.camera.k3], [focal, ...centre, sensor, k1, k2, k3], 1e-4);
    const [plane] = clip.planes;
    assert.deepEqual([plane.name, plane.opacity, plane.tracks], ['Wall', 0.6, clip.tracks.slice(3, 7).map((t) => t.id)]);
    near(upward(plane.corners[5][0]), [0.280756, 0.742304], 2e-6);
    const s = clip.stabilization;
    assert.deepEqual([s.use, s.useRotation, s.useScale, s.autoscale, s.maxScale, s.anchor, s.influenceLocation, s.influenceRotation, s.influenceScale, s.scale], [true, true, true, false, 3, 1, 0.9, 0.8, 0.7, 1.5]);
    near([s.offsetX, s.offsetY, s.angle], [32, 12, -0.2], 1e-5);
    assert.deepEqual([s.tracks, s.rotationTracks], [[7, 8, 9], [8, 10]].map((list) => list.map((i) => clip.tracks[i].id)));
  });
  test('what follows tracks and solves stands where it did', () => {
    for (const [name, rows] of Object.entries(data.tracked.objects)) {
      // This one sees the clip through a shifted camera: Blender takes the shift up and down by the picture's height instead of its width.
      near(rowsOf(worldMatrix(doc, of[name])), rows.slice(0, 3), name === 'Follow2D' ? 0.012 : 2e-6, name);
    }
    const [c] = of.Follow2D.constraints;
    assert.deepEqual([c.clip, c.track, c.camera, c.depthObject, c.frameMethod, c.undistorted, c.use3D, c.influence], ['', 'Left', of.Cam.id, of.WallMesh.id, 'FIT', true, false, 0.75]);
    assert.deepEqual([of.ToyPlace.constraints[0].type, of.ToyPlace.constraints[0].clip, of.ToyPlace.constraints[0].object], ['OBJECT_SOLVER', clip.id, 'Toy']);
  });
  test('nodes of the compositor read the clip and the mask', () => {
    const nodes = Object.fromEntries(doc.compositor.nodes.map((n) => [n.type, n.values]));
    assert.deepEqual([nodes.CMP_MOVIE_CLIP.clip, nodes.CMP_MASK.mask], [clip.id, doc.masks[0].id]);
  });
  test('beside a clip that is worked on already, the constraints keep to their own', () => {
    const other = createDocument();
    other.clips = [{ id: 'mine', name: 'Shot', kind: 'IMAGES', frames: [{ name: 'a', dataUrl: 'x' }], width: 10, height: 10, tracks: [] }];
    other.activeClip = 'mine';
    const second = open('tracked', 6, other);
    const theirs = second.doc.clips[1];
    assert.deepEqual([second.doc.activeClip, theirs.name, second.of.Cam.constraints[0].clip], ['mine', 'Shot.001', theirs.id]);
    near(rowsOf(worldMatrix(second.doc, second.of.Cam)), data.tracked.objects.Cam.slice(0, 3), 2e-6);
  });
  test('it all stays when the document is kept and opened again', () => {
    const again = deserialize(serialize(doc));
    assert.deepEqual([again.clips, again.masks], JSON.parse(JSON.stringify([doc.clips, doc.masks])));
  });
  test('a movie keeps its length and waits for its file', () => {
    const bytes = new Uint8Array(bytesOf('tracked'));
    const file = openBlend(bytes);
    const block = file.blocks.find((b) => b.code === 'MC');
    file.view.setInt32(block.data + file.structByName.get('MovieClip').fields.get('source').offset, 2, true);
    const movie = createDocument();
    readFootage(file, movie, { size: [W, H] });
    assert.deepEqual([movie.clips[0].kind, movie.clips[0].length, movie.clips[0].dataUrl, missingFiles(movie.clips[0]), movie.clips[0].tracks.length], ['VIDEO', 10, '', 1, 14]);
  });
});

describe('lenses, annotations and cameras', () => {
  const { doc, made, of } = open('drawn', 5);
  const clipOf = (name) => doc.clips.find((c) => c.name === name);
  test('whatever bends the picture, what follows a marker without the bend is where Blender has it', () => {
    assert.deepEqual(made.left, []);
    for (const [name, rows] of Object.entries(data.drawn.objects)) near(rowsOf(worldMatrix(doc, of[name])), rows.slice(0, 3), 3e-6, name);
    assert.deepEqual(['Nuked', 'Browned', 'Divided'].map((n) => clipOf(n).camera.model), ['DIVISION', 'BROWN', 'DIVISION_INVERSE']);
  });
  test('each way of undoing the lens sends places where Blender does, and back', () => {
    const places = [[0.5, 0.5], [0.9, 0.5], [0.5, 0.9], [0.85, 0.8], [0.2, 0.3]];
    const cameras = {
      none: {}, poly: { k1: 0.2 }, polypp: { k1: 0.2, off: [0.1, -0.2] }, pp: { off: [0.1, -0.2] }, div: { model: 'DIVISION_INVERSE', k1: -0.3 }, 'div+': { model: 'DIVISION_INVERSE', k1: 0.3 }, divpp: { model: 'DIVISION_INVERSE', k1: -0.3, off: [0.1, -0.2] },
      nuke: { model: 'DIVISION', k1: 0.1 * (300 / 160) ** 2 }, br: { model: 'BROWN', k1: 0.2 }, brp1: { model: 'BROWN', p2: 0.1 }, brp2: { model: 'BROWN', p1: -0.1 },
    };
    for (const [name, theirs] of Object.entries(data.straightened)) {
      const { off = [0, 0], ...more } = cameras[name];
      const camera = { sensor: 36, lens: (300 * 36) / W, aspect: 1, model: 'POLYNOMIAL', still: true, cx: 160 * (1 + off[0]), cy: H - 120 * (1 + off[1]), ...more };
      places.forEach(([x, y], i) => {
        const at = [x * W, H - y * H];
        const p = undistortPoint(camera, W, H, at);
        near([p[0], H - p[1]], theirs[i], 0.002, name);
        near(distortPoint(camera, W, H, p), at, 1e-6, name);
      });
    }
    assert.ok(DISTORTION_MODELS.includes('DIVISION_INVERSE'));
    // Without `still` the optical centre goes to the middle, as it always did here.
    near(undistortPoint({ sensor: 36, lens: 35, cx: 170, cy: 100, model: 'POLYNOMIAL' }, W, H, [170, 100]), [160, 120], 1e-9);
  });
  test('annotations are areas, over the clip or round a marker, and a marker aimed beside its pattern is where it aims', () => {
    const clip = clipOf('Nuked');
    near(clip.areas, [[[32, 216], [192, 204], [160, 72], [48, 96]]], 1e-4);
    near(clip.tracks[0].areas[0], [[-9.6, 7.2], [9.6, 7.2], [9.6, -7.2], [-9.6, -7.2]], 1e-4);
    const q = clip.tracks[1];
    near(upward(q.points[0]), [0.23, 0.35], 1e-6);
    near([0, 1].map((k) => q.pattern.reduce((s, p) => s + p[k], 0) / 4), [-0.03 * W, 0.05 * H], 1e-4);
  });
  test('the footage behind a camera is the clip named, or that of the scene', () => {
    assert.deepEqual(of.Cam.data.backgrounds.map((b) => [b.source, b.clip]), [['CLIP', clipOf('Nuked').id], ['CLIP', clipOf('Plane').id]]);
  });
});

describe('masks in .blend files', () => {
  test('curves with their kinds, settings and keys', () => {
    const { doc } = open('tracked', 2);
    const [body, hole] = doc.masks[0].layers;
    assert.deepEqual([body.name, body.falloff, body.blend, body.opacity, body.invert, body.holes, body.overlap, hole.hide], ['Body', 'SPHERE', 'SUBTRACT', 0.8, true, true, false, true]);
    const [s] = body.splines;
    assert.deepEqual([s.cyclic, s.fill, s.ease, s.featherOffset, s.points.map((p) => p.type)], [true, true, true, 'SMOOTH', ['AUTO', 'VECTOR', 'ALIGNED_DOUBLESIDE', 'FREE']]);
    const square = (p) => toMaskSquare([W, H], p);
    s.points.forEach((p, i) => { const [co, hl, hr, , feather] = data.tracked.mask[0][1][0].pts[i]; near([square(p.co), square(p.hl), square(p.hr), [p.feather]], [co, hl, hr, [feather]], 2e-6); });
    assert.deepEqual([s.parent, s.points[0].parent, s.points[1].parent.track], [null, undefined, doc.clips[0].tracks[2].id]);
    assert.deepEqual(hole.keys.map((k) => k.f), [2, 8]);
    for (const [f, x] of [[2, 0.1], [5, 0.15], [8, 0.2]]) near(square(maskSplinesAt(hole, f, doc.clips)[0].points[0].co), [x, 0.1], 1e-6);
  });
  test('points with tracks of their own, and a curve on a plane, go along as they do there', () => {
    const { doc } = open('drawn', 5);
    for (const [f, theirs] of Object.entries(data.drawn.masks.ByPoints)) assert.ok(apart(doc, 'ByPoints', theirs, Number(f)) < 0.0035, `points at ${f}`);
    // Blender looks a plane up by the scene's frame, not the clip's: it is a frame ahead here, where the clip begins at 2.
    for (const [f, theirs] of Object.entries(data.drawn.masks.OnPlane)) assert.ok(apart(doc, 'OnPlane', theirs, Number(f) + 1) < 0.002, `plane at ${f}`);
  });
  test('a closed curve that goes round the other way has no feather, and layers left out of the picture are only seen', () => {
    const { doc } = open('drawn', 4);
    assert.ok(apart(doc, 'Reversed', data.drawn.masks.Reversed[4], 4) < 0.01);
    assert.ok(apart(doc, 'Layers', data.drawn.masks.Layers[4], 4) < 0.045); // Blender's edge without a feather is a pixel wide.
    assert.deepEqual(doc.masks.find((m) => m.name === 'Layers').layers.map((l) => [l.name, l.hide, l.hideRender]), [['L', false, undefined], ['Seen', false, true], ['Unseen', true, false]]);
  });
  test('following belongs to the chosen points, and letting go leaves each where it is seen', () => {
    const { doc } = open('drawn', 4);
    doc.frame = 4;
    const mask = doc.masks.find((m) => m.name === 'ByPoints');
    doc.activeMask = mask.id;
    const ops = {};
    registerMaskOps((op) => { ops[op.id] = op; });
    const [layer] = mask.layers;
    const [spline] = layer.splines;
    const seen = () => maskSplinesAt(layer, 4, doc.clips)[0].points.map((p) => p.co);
    const before = seen();
    const plane = doc.clips.find((c) => c.name === 'Plane');
    const run = (id, chosen, props = {}) => { spline.points.forEach((p, i) => { p.sel = chosen.includes(i); }); return ops[id].exec({ doc }, { mask: mask.id, ...props }); };
    run('mask.parent_set', [1], { clip: plane.id, track: plane.tracks[1].id });
    assert.deepEqual(spline.points.map((p) => plane.tracks.findIndex((t) => t.id === p.parent?.track)), [0, 1, 2, -1]);
    near(seen(), before, 1e-9);
    run('mask.parent_clear', [0, 1]);
    assert.deepEqual(spline.points.map((p) => plane.tracks.findIndex((t) => t.id === p.parent?.track)), [-1, -1, 2, -1]);
    near(seen(), before, 1e-9);
    run('mask.parent_set', [0, 1, 2, 3], { clip: plane.id, track: plane.tracks[3].id });
    assert.deepEqual([spline.parent.track, spline.points.some((p) => p.parent)], [plane.tracks[3].id, false]);
    near(seen(), before, 1e-9);
  });
});

describe('the added move, turn and scale of a stabilized picture', () => {
  test('go round the place the tracks are held at, and hiding the edges settles the scale', () => {
    const tracks = data.steadied.markers.map((points, i) => ({ id: `t${i}`, points: Object.fromEntries(Object.entries(points).map(([f, p]) => [f - 1, p])) }));
    for (const { name, settings: s, turn, grow, shown } of data.steadied.cases) {
      const [x, y] = s.target_position ?? [0, 0];
      const path = stabilizationPath({ width: W, height: H, tracks, stabilization: { around: 'TRACKS', useRotation: turn, useScale: grow, anchor: (s.anchor_frame ?? 1) - 1, offsetX: x * W, offsetY: -y * H, angle: -(s.target_rotation ?? 0), scale: s.target_scale ?? 1, influenceLocation: s.influence_location ?? 1, influenceRotation: s.influence_rotation ?? 1, influenceScale: s.influence_scale ?? 1, autoscale: Boolean(s.use_autoscale), maxScale: s.scale_max ?? 2 } });
      for (const [f, theirs] of Object.entries(shown)) near(path.get(f - 1).matrix, theirs, 3e-4, `${name} at ${f}`);
    }
  });
  test('a document that does not say turns round the middle of the picture, and one switched off is left alone', () => {
    const tracks = [{ id: 'a', points: { 0: [40, 50] } }];
    const { matrix } = stabilizationPath({ width: W, height: H, tracks, stabilization: { scale: 2 } }).get(0);
    near(matrix, [2, 0, -160, 0, 2, -120], 1e-9);
    assert.equal(stabilizationPath({ width: W, height: H, tracks, stabilization: { use: false, scale: 2 } }).size, 0);
  });
});

describe('the files of clips that came without them', () => {
  test('a run is counted on from its first name', () => {
    assert.deepEqual(runNames('//shots\\take2_0099.exr', 3), ['take2_0099.exr', 'take2_0100.exr', 'take2_0101.exr']);
    assert.deepEqual([runNames('/a/b7.v1.png', 2, 3), runNames('still.png', 2)], [['b7.v4.png', 'b7.v5.png'], ['still.png', 'still.png']]);
  });
  test('they are looked for where the clip says and beside its file, but never on a computer the file names', () => {
    const at = (missing, file) => clipFolders({ missing }, file);
    assert.deepEqual(at('//shots\\a1.png', 'D:\\work\\x.blend'), ['D:\\work\\shots\\', 'D:\\work\\']);
    assert.deepEqual(at('//a1.png', '/home/me/x.blend'), ['/home/me/']);
    assert.deepEqual(at('E:/film/a1.png', 'D:/work/x.blend'), ['E:/film/', 'D:/work/']);
    for (const path of ['\\\\evil\\share\\a1.png', '\\\\?\\UNC\\evil\\share\\a1.png', '\\\\.\\pipe\\a1.png']) assert.deepEqual(at(path, 'D:\\work\\x.blend'), ['D:\\work\\'], path);
    assert.deepEqual(at('//a1.png', null), []);
    assert.deepEqual(at('\\\\host\\film\\a1.png', '\\\\host\\work\\x.blend'), ['\\\\host\\film\\', '\\\\host\\work\\']);
  });
  test('files go to the frames that name them, or in the order of their numbers', () => {
    const clip = { kind: 'IMAGES', frames: [{ name: 'f1.png' }, { name: 'f2.png' }, { name: 'f3.png' }] };
    assert.deepEqual(placeFiles(clip, ['F3.PNG', 'f1.png']), [[0, 1], [2, 0]]);
    assert.deepEqual(placeFiles(clip, ['g10.png', 'g9.png', 'g11.png', 'g12.png']), [[0, 1], [1, 0], [2, 2]]);
  });
  test('pictures of another size take what was tracked along', () => {
    const { doc } = open('tracked', 6);
    const [clip] = doc.clips;
    const was = structuredClone(clip);
    resizeClip(clip, 640, 360);
    const doubled = ([x, y]) => [x * 2, y * 1.5];
    near(clip.tracks[3].points[4], doubled(was.tracks[3].points[4]), 1e-9);
    near(clip.objects[0].tracks[0].pattern[0], doubled(was.objects[0].tracks[0].pattern[0]), 1e-9);
    near(clip.planes[0].corners[5][2], doubled(was.planes[0].corners[5][2]), 1e-9);
    near([clip.camera.cx, clip.camera.cy, clip.stabilization.offsetX], [was.camera.cx * 2, was.camera.cy * 1.5, was.stabilization.offsetX * 2], 1e-9);
  });
});
