// How a marker is followed: looking over the whole search area first or not, making up for light, areas that say what counts, a limit of frames;
// finding features by areas; tracks that go over into one; and how much each track counts in stabilization. The pictures are made by the same
// formulas for both programs, 320 × 240 pixels, and the numbers are the ones the reference program gives for them.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { clipById } from '../../src/core/clipops.js';
import { createDocument, deserialize, serialize } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { box, createMarkerTrack, createPlane, detectFeatures, followTrack, joinTracks, stabilizationPath, trackFrames } from '../../src/core/tracktools.js';

const [W, H] = [320, 240];
const near = (a, b, e = 1e-6, message = '') => assert.ok(Math.abs(a - b) <= e, `${message} ${a} is not within ${e} of ${b}`);
const ripple = (u, v) => 128 + 40 * Math.sin(0.31 * u + 0.17 * v) + 35 * Math.sin(-0.13 * u + 0.37 * v + 1) + 20 * Math.sin(0.53 * u - 0.23 * v + 2);
const other = (u, v) => 120 + 45 * Math.sin(0.41 * u - 0.22 * v + 0.5) + 30 * Math.sin(0.19 * u + 0.45 * v) + 20 * Math.sin(-0.6 * u + 0.1 * v + 1);
const SCENES = {
  moving: (x, y, f) => ripple(x - 2.3 * f, y - 1.1 * f),
  halves: (x, y, f) => (x < 160 + 2.3 * f ? ripple(x - 2.3 * f, y - 1.1 * f) : other(x + 1.7 * f, y + 0.8 * f)),
  darker: (x, y, f) => ripple(x - 2.3 * f, y - 1.1 * f) * (1 - 0.05 * f) + 4 * f,
  leaping: (x, y, f) => 60 + 150 * Math.exp(-((x - 100 - 17 * f) ** 2 + (y - 100 - 9 * f) ** 2) / 30) + 60 * Math.exp(-((x - 106 - 17 * f) ** 2 + (y - 97 - 9 * f) ** 2) / 12),
};
const made = new Map();
const frame = (name, f) => {
  const key = `${name}${f}`;
  if (!made.has(key)) { const luma = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) luma[y * W + x] = Math.max(0, Math.min(255, Math.floor(SCENES[name](x + 0.5, y + 0.5, f) + 0.5))); made.set(key, { width: W, height: H, luma }); }
  return made.get(key);
};
const follow = (name, at, count, settings) => { const track = createMarkerTrack({ tracks: [] }, 0, at, { minCorrelation: 0, pattern: box(15.5), search: [-20, -20, 20, 20], ...settings }); followTrack(track, (f) => frame(name, f), 0, count - 1); return track; };
const close = (track, f, [x, y], e, message) => { const p = track.points[f]; assert.ok(p, `${message}: no marker`); assert.ok(Math.hypot(p[0] - x, p[1] - y) < e, `${message}: ${p} is not within ${e} of ${x},${y}`); };

describe('following by settings', () => {
  test('each way of following ends where the reference does', () => {
    for (const prepass of [true, false]) {
      close(follow('moving', [150, 120], 10, { prepass }), 9, [170.703, 129.8982], 0.01, 'moving');
      close(follow('darker', [150, 120], 10, { prepass }), 9, [170.7166, 129.8973], 0.02, 'darker, normalized');
      close(follow('darker', [150, 120], 10, { prepass, normalize: false }), 9, [170.8581, 129.8502], 0.1, 'darker, as it is');
    }
  });
  test('a leap needs the prepass; without it only what is near is looked at', () => {
    const settings = { pattern: box(10.5) };
    close(follow('leaping', [102, 99], 6, settings), 5, [187, 144], 0.01, 'with it');
    assert.equal(follow('leaping', [102, 99], 6, { ...settings, prepass: false }).points[5], undefined);
  });
  test('areas say what of a pattern counts: half of it goes another way', () => {
    const areas = [[[-15.5, -15.5], [-1, -15.5], [-1, 15.5], [-15.5, 15.5]]];
    for (const prepass of [true, false]) close(follow('halves', [160, 120], 10, { prepass, useMask: true, areas }), 9, [180.6969, 129.8937], 0.01, 'with the area');
    const loose = follow('halves', [160, 120], 10, { areas }).points[9];
    assert.ok(Math.hypot(loose[0] - 180.7, loose[1] - 129.9) > 5, 'areas count only when they are used');
  });
});

describe('areas', () => {
  const setup = () => {
    const doc = createDocument();
    const clip = { id: 'c', name: 'clip', kind: 'IMAGES', frames: Array(10).fill({}), width: W, height: H, start: 1, tracks: [] };
    doc.clips = [clip];
    doc.activeClip = 'c';
    doc.frame = 1;
    return { ctx: { doc, selectionMode: 'OBJECT' }, clip };
  };
  test('features are looked for inside or outside of them', () => {
    const luma = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 40; for (let j = 0; j < 4; j++) for (let i = 0; i < 5; i++) v += 170 * Math.exp(-((x + 0.5 - 40 - 60 * i) ** 2 + (y + 0.5 - 40 - 50 * j) ** 2) / 8); luma[y * W + x] = v; }
    const areas = [[[3.2, 2.4], [160, 2.4], [160, 120], [3.2, 120]]];
    const find = (placement) => detectFeatures({ width: W, height: H, luma }, { threshold: 0.1, distance: 20, margin: 16, placement, areas }).length;
    assert.equal(find('FRAME'), 20);
    const inside = find('INSIDE');
    assert.ok(inside === 4 || inside === 5 || inside === 6, `${inside}`); // Two lie on the area's edge.
    assert.equal(inside + find('OUTSIDE'), 20);
  });
  test('Draw Area belongs to the selected markers, or to the clip, and is kept with the document', () => {
    const { ctx, clip } = setup();
    clip.tracks.push({ ...createMarkerTrack({ tracks: [] }, 0, [100, 100]), sel: true });
    const path = [[90, 150], [110, 150], [110, 130]];
    run(ctx, 'clip.area_draw', { path });
    assert.deepEqual(clip.tracks[0].areas, [[[-10, -10], [10, -10], [10, 10]]]);
    assert.equal(clip.tracks[0].useMask, true);
    run(ctx, 'clip.area_draw', { path, to: 'CLIP' });
    assert.deepEqual(clipById(deserialize(serialize(ctx.doc))).areas, [[[90, 90], [110, 90], [110, 110]]]);
    run(ctx, 'clip.area_clear', { to: 'TRACK' });
    assert.deepEqual([clip.tracks[0].areas, clip.tracks[0].useMask, clip.areas.length], [undefined, false, 1]);
    run(ctx, 'clip.area_clear', { to: 'CLIP' });
    assert.equal(clip.areas, undefined);
    assert.equal(run(ctx, 'clip.area_clear', { to: 'CLIP' }), 'CANCELLED');
  });
  test('a new plane is selected, until a track is', () => {
    const { ctx, clip } = setup();
    for (const p of [[10, 10], [90, 10], [90, 90], [10, 90]]) createMarkerTrack(clip, 0, p).sel = true;
    run(ctx, 'clip.create_plane_track');
    assert.equal(clip.planes[0].sel, true);
    run(ctx, 'clip.select', { location: [10 / W, 1 - 10 / H] });
    assert.equal(clip.planes[0].sel, false);
  });
});

describe('tracks together', () => {
  test('new tracks are called Track, Track.001 and so on, and planes alike', () => {
    const clip = { tracks: [] };
    for (const p of [[0, 0], [9, 0], [9, 9], [0, 9]]) createMarkerTrack(clip, 0, p);
    assert.deepEqual(clip.tracks.map((t) => t.name), ['Track', 'Track.001', 'Track.002', 'Track.003']);
    clip.tracks.splice(1, 1);
    assert.equal(createMarkerTrack(clip, 0, [0, 0]).name, 'Track.001');
    assert.deepEqual([createPlane(clip, clip.tracks, 0).name, createPlane(clip, clip.tracks, 0).name], ['Plane Track', 'Plane Track.001']);
  });
  test('joining goes over from one to the other along the frames both have', () => {
    const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
    const joined = (ra, rb, active = 0) => {
      const tracks = [[ra, 0.5], [rb, 0.6]].map(([frames, y], i) => ({ id: `${i}`, name: 'AB'[i], points: Object.fromEntries(frames.map((f) => [f, [f, y]])) }));
      const clip = { tracks };
      joinTracks(clip, tracks, tracks[active]);
      assert.equal(clip.tracks.length, 1);
      assert.equal(clip.tracks[0].name, 'AB'[active]);
      return trackFrames(clip.tracks[0]).map((f) => Math.round(clip.tracks[0].points[f][1] * 1e5) / 1e5);
    };
    const over = [0.5, 0.5, 0.5, 0.5, 0.5, 0.53333, 0.56667, 0.6, 0.6, 0.6, 0.6, 0.6];
    assert.deepEqual(joined(range(1, 9), range(5, 13)), over);
    assert.deepEqual(joined(range(1, 9), range(5, 13), 1), over);
    assert.deepEqual(joined(range(1, 12), range(4, 8)), [0.5, 0.5, 0.5, 0.5, 0.53333, 0.56667, 0.6, 0.5, 0.5, 0.5, 0.5]);
    assert.deepEqual(joined(range(1, 4), range(6, 9)), [0.5, 0.5, 0.5, 0.6, 0.6, 0.6]);
    assert.deepEqual(joined(range(1, 6), range(1, 6)), [0.6, 0.575, 0.55, 0.525, 0.5]);
    assert.deepEqual(joined(range(5, 13), range(1, 9)), [0.6, 0.6, 0.6, 0.6, 0.6, 0.56667, 0.53333, 0.5, 0.5, 0.5, 0.5, 0.5]);
    assert.deepEqual(joined(range(1, 5), range(4, 9)), [0.5, 0.5, 0.5, 0.55, 0.6, 0.6, 0.6, 0.6]);
  });
});

describe('stabilization by weights', () => {
  const PLACES = [[[100, 80], [110, 86], [124, 90]], [[220, 90], [226, 92], [236, 98]], [[150, 170], [163, 171], [170, 180]]];
  const path = (weights, { turning = null, ...more } = {}) => {
    const tracks = PLACES.map((points, i) => ({ id: `${i}`, points: { ...points }, ...(weights[i] === 1 ? {} : { steadyWeight: weights[i] }) }));
    const ids = (list) => list.map(String);
    return stabilizationPath({ width: W, height: H, tracks, stabilization: { tracks: ids(turning ? [0, 1, 2].filter((i) => !turning.includes(i)) : [0, 1, 2]), rotationTracks: ids(turning ?? [0, 1, 2]), ...more } });
  };
  /** A move of the corners of the picture, to compare whole matrices in pixels. */
  const same = (got, want, message) => { for (const [x, y] of [[0, 0], [W, 0], [0, H], [W, H]]) for (const k of [0, 3]) near(got[k] * x + got[k + 1] * y + got[k + 2], want[k] * x + want[k + 1] * y + want[k + 2], 0.003, message); };
  test('a track counts by its weight, and for turn and size the more the farther it is from the middle', () => {
    same(path([1, 0.3, 0.1], {}).get(1).matrix, [1, 0, -9.357147, 0, 1, -4.78572], 'loc_w 2');
    same(path([1, 0.3, 0.1], {}).get(2).matrix, [1, 0, -22, 0, 1, -9.571427], 'loc_w 3');
    same(path([1, 0.3, 0.1], { useRotation: true, useScale: true }).get(1).matrix, [1.033842, -0.037051, -10.590234, 0.037051, 1.033842, -13.081948], 'rs_w 2');
    same(path([1, 0.3, 0.1], { useRotation: true, useScale: true }).get(2).matrix, [1.054978, -0.004494, -29.876307, 0.004494, 1.054978, -15.646913], 'rs_w 3');
    same(path([1, 1, 1], { useRotation: true, useScale: true }).get(1).matrix, [1.036318, -0.042957, -10.710235, 0.042957, 1.036318, -14.370248], 'rs_eq 2');
    same(path([1, 1, 1], { useRotation: true, useScale: true }).get(2).matrix, [1.033867, -0.007618, -25.048659, 0.007618, 1.033867, -14.833563], 'rs_eq 3');
    same(path([1, 0.2, 1], { turning: [1, 2], useRotation: true, useScale: true }).get(1).matrix, [1.027865, -0.047842, -8.950718, 0.047842, 1.027865, -13.658967], 'rot2w 2');
    same(path([1, 0.2, 1], { turning: [1, 2], useRotation: true, useScale: true }).get(2).matrix, [1.027913, 0.026275, -29.825933, -0.026275, 1.027913, -9.254025], 'rot2w 3');
  });
  test('with no weight at all the tracks count alike', () => {
    assert.deepEqual(path([0, 0, 0]).get(1).matrix, path([1, 1, 1]).get(1).matrix);
  });
});
