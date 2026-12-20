// The shape of masks: automatic and aligned handles, feathers that keep their width or run smoothly, curves that are not filled, and holes.
// The handles and the coverage are the ones the reference program gives for the same curves. Coverage is measured on 200 × 200 pixels, as the
// mean of each of 5 × 5 blocks, row by row from the top.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createDocument } from '../../src/core/doc.js';
import { createMask, createMaskSpline, fixMaskHandles, maskFeatherLine, rasterizeMask } from '../../src/core/mask.js';
import { fromMaskSquare, pullMaskHandle, toMaskSquare } from '../../src/core/maskops.js';

const near = (a, b, e = 1e-5, message = '') => assert.ok(Math.abs(a - b) <= e, `${message} ${a} is not within ${e} of ${b}`);
const PLACES = [[0.2, 0.3], [0.5, 0.7], [0.8, 0.5], [0.6, 0.1]];
const splineOf = (places, { size = [100, 100], type = 'AUTO', ...more } = {}) => ({ points: places.map((p) => ({ co: fromMaskSquare(size, p), hl: fromMaskSquare(size, p), hr: fromMaskSquare(size, p), type })), aspect: size[0] / size[1], ...more });
const handles = (spline, size = [100, 100]) => spline.points.map((p) => [...toMaskSquare(size, p.hl), ...toMaskSquare(size, p.hr)]);
const same = (got, want, e = 2e-6) => got.forEach((row, i) => row.forEach((v, k) => near(v, want[i][k], e, `point ${i}`)));

describe('mask handles', () => {
  const AUTO_OPEN = [[0.082877, 0.143835, 0.317123, 0.456165], [0.307597, 0.667043, 0.638744, 0.723766], [0.76387, 0.636049, 0.844814, 0.331252], [0.678082, 0.256165, 0.521918, -0.056165]];
  test('automatic handles lie between the ways to both neighbours, on a picture of any shape', () => {
    for (const size of [[100, 100], [200, 100], [90, 160]]) {
      same(handles(fixMaskHandles(splineOf(PLACES, { size })), size), AUTO_OPEN);
      same(handles(fixMaskHandles(splineOf(PLACES, { size, cyclic: true })), size), [[0.240114, 0.130073, 0.155151, 0.489984], AUTO_OPEN[1], AUTO_OPEN[2], [0.765638, 0.155213, 0.434362, 0.044787]]);
    }
  });
  test('straight handles go a third of the way, and past an end', () => {
    same(handles(fixMaskHandles(splineOf(PLACES, { type: 'VECTOR' }))), [[0.1, 0.166667, 0.3, 0.433333], [0.4, 0.566667, 0.6, 0.633333], [0.7, 0.566667, 0.733333, 0.366667], [0.666667, 0.233333, 0.533333, -0.033333]]);
  });
  test('where the curve turns straight back there is no way between, and the handles stay', () => {
    const s = splineOf([[0.1, 0.5], [0.6, 0.5], [0.2, 0.5]]);
    Object.assign(s.points[1], { hl: [0.55, 0.52], hr: [0.7, 0.48] });
    const [first, middle, last] = handles(fixMaskHandles(s));
    same([first, middle, last], [[-0.095206, 0.5, 0.295206, 0.5], [0.55, 0.48, 0.7, 0.52], [0.356165, 0.5, 0.043835, 0.5]]);
  });
  test('aligned handles stay in line: as one they are alike in length, else each keeps its own', () => {
    for (const [type, other] of [['ALIGNED', [0.4, 0.3]], ['ALIGNED_DOUBLESIDE', [0.5 - Math.SQRT1_2 * 0.1, 0.5 - Math.SQRT1_2 * 0.1]]]) {
      const s = { points: [{ co: [0.5, 0.5], hl: [0.4, 0.5], hr: [0.55, 0.5], type }] };
      if (type === 'ALIGNED') pullMaskHandle(s, s.points[0], 'hr', [0.05, 0.2]); else pullMaskHandle(s, s.points[0], 'hr', [0.15, 0.2]);
      s.points[0].hl.forEach((v, k) => near(v, other[k], 1e-9, type));
    }
  });
});

describe('mask feathers and filling', () => {
  const N = 200;
  const draw = (splines, layer = {}) => {
    const mask = createMask(createDocument());
    Object.assign(mask.layers[0], { falloff: 'LINEAR' }, layer);
    mask.layers[0].splines = splines;
    const { data } = rasterizeMask(mask, N, N, 0);
    return Array.from({ length: 25 }, (_, n) => { let s = 0; for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) s += data[((Math.floor(n / 5) * 40) + y) * N + (n % 5) * 40 + x]; return s / 1600; });
  };
  const curve = (points, more = {}) => ({ id: 's', parent: null, cyclic: true, fill: true, points: points.map(([co, hl, hr, feather]) => ({ ...Object.fromEntries(Object.entries({ co, hl, hr }).map(([k, [x, y]]) => [k, [x, 1 - y]])), feather, type: 'FREE' })), ...more });
  const matches = (got, want, e) => got.forEach((v, i) => near(v, want[i], e, `block ${i}`));
  const BLOB = [[[0.3, 0.5], [0.3, 0.4], [0.3, 0.65], 0.1], [[0.5, 0.7], [0.4, 0.75], [0.6, 0.65], 0.05], [[0.7, 0.45], [0.72, 0.6], [0.68, 0.35], 0.12], [[0.5, 0.3], [0.6, 0.28], [0.4, 0.32], 0.08]];
  const ARC = [[[0.2, 0.4], [0.15, 0.4], [0.3, 0.6], 0.08], [[0.5, 0.6], [0.4, 0.7], [0.6, 0.5], 0.04], [[0.8, 0.5], [0.7, 0.3], [0.9, 0.7], 0.1]];

  test('an even feather of a square that widens from corner to corner', () => {
    const square = [[[0.35, 0.35], [0.45, 0.35], [0.35, 0.45], 0.05], [[0.35, 0.65], [0.35, 0.55], [0.45, 0.65], 0.15], [[0.65, 0.65], [0.55, 0.65], [0.65, 0.55], 0.05], [[0.65, 0.35], [0.65, 0.45], [0.55, 0.35], 0.15]];
    matches(draw([curve(square)]), [0, 0, 0, 0, 0, 0, 0.354, 0.5, 0.148, 0, 0, 0.5, 1, 0.5, 0, 0, 0.148, 0.5, 0.354, 0, 0, 0, 0, 0, 0], 0.006);
  });
  test('a smooth feather is a curve of its own through the points moved out', () => {
    matches(draw([curve(BLOB, { featherOffset: 'SMOOTH' })]), [0, 0, 0, 0, 0, 0, 0.314, 0.6, 0.139, 0, 0, 0.712, 1, 0.751, 0.005, 0, 0.203, 0.671, 0.351, 0, 0, 0, 0, 0, 0], 0.003);
  });
  test('an open curve that is not filled has only its feather', () => {
    const open = { cyclic: false, fill: false };
    matches(draw([curve(ARC, open)]), [0, 0, 0, 0, 0, 0, 0.11, 0.127, 0, 0, 0.059, 0.374, 0.196, 0.427, 0.143, 0.041, 0.042, 0, 0.087, 0.004, 0, 0, 0, 0, 0], 0.004);
    matches(draw([curve(ARC, { ...open, featherOffset: 'SMOOTH' })]), [0, 0, 0, 0, 0, 0, 0.07, 0.108, 0, 0, 0.041, 0.206, 0.144, 0.389, 0.146, 0.041, 0.013, 0, 0.071, 0.006, 0, 0, 0, 0, 0], 0.004);
  });
  test('the edge that is drawn over the picture is the one the feather ends at', () => {
    const line = maskFeatherLine(curve(BLOB, { featherOffset: 'SMOOTH' }), N, N);
    near(line[0].p[0], (0.3 - 0.1) * N, 1e-6);
    near(line[0].p[1], 0.5 * N, 1e-6);
    assert.deepEqual([...new Set(line.map((q) => q.segment))], [0, 1, 2, 3]);
  });
  test('curves in others are holes when the layer says so, and crossing oneself can take away', () => {
    const square = (r, more) => ({ ...curve([[0.5 - r, 0.5 - r], [0.5 - r, 0.5 + r], [0.5 + r, 0.5 + r], [0.5 + r, 0.5 - r]].map((p) => [p, p, p, 0])), ...more });
    const both = () => [square(0.4), square(0.1)];
    assert.equal(draw(both())[12], 1);
    assert.equal(draw(both(), { holes: true })[12], 0);
    assert.equal(draw(both(), { holes: true })[6], 1);
    const twice = square(0.4);
    twice.points.push(...square(0.1).points.map((p) => ({ ...p })), { ...twice.points[0] });
    near(draw([twice])[12], 1, 1e-6);
    near(draw([twice], { overlap: false })[12], 0, 1e-6);
  });
  test('documents from before these settings look as they did: only closed curves are filled', () => {
    const { fill: _none, ...old } = curve(ARC.map(([co, hl, hr]) => [co, hl, hr, 0]), { cyclic: false });
    assert.ok(draw([old]).every((v) => v === 0));
    assert.equal(draw([{ ...old, cyclic: true }])[12] > 0, true);
    const mask = createMask(createDocument());
    assert.equal(createMaskSpline(mask.layers[0], PLACES).fill, true);
  });
});
