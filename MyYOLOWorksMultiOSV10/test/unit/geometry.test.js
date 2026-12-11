// Letterbox and centre-crop geometry, box overlap (IoU, probabilistic IoU), NMS and rotated boxes:
// the numbers Ultralytics uses, checked by hand.
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { centerCropGeometry, letterboxGeometry, resizeLinear, rgbaToChw, toSource } from '../../src/yolo/preprocess.js';
import { iou, nms, probiou, rboxCorners, regularizeRbox } from '../../src/yolo/postprocess.js';

const near = (a, b, eps = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} ≉ ${b}`);

describe('letterbox', () => {
  test('a tall picture is scaled to the height and centred across', () => {
    const g = letterboxGeometry(810, 1080, 640, 640);
    near(g.r, 640 / 1080);
    assert.equal(g.w, 480);
    assert.equal(g.h, 640);
    assert.equal(g.left, 80);
    assert.equal(g.top, 0);
  });

  test('a wide picture is scaled to the width and centred down', () => {
    const g = letterboxGeometry(1280, 720, 640, 640);
    assert.equal(g.w, 640);
    assert.equal(g.h, 360);
    assert.equal(g.top, 140);
    assert.equal(g.left, 0);
  });

  test('odd padding rounds like Ultralytics (round(dw - 0.1))', () => {
    const g = letterboxGeometry(641, 640, 640, 640);
    // 641 → 640 wide, 639 high: 0.5 px each side → top 0 (round(0.4))
    assert.equal(g.h, 639);
    assert.equal(g.top, 0);
  });

  test('small pictures are scaled up', () => {
    const g = letterboxGeometry(320, 320, 640, 640);
    near(g.r, 2);
    assert.deepEqual([g.left, g.top, g.w, g.h], [0, 0, 640, 640]);
  });

  test('model input points map back onto the picture', () => {
    const g = letterboxGeometry(810, 1080, 640, 640);
    const [x, y] = toSource(g, 80 + 240, 320);
    near(x, 405, 1e-9);
    near(y, 540, 1e-9);
  });
});

describe('classification crop', () => {
  test('the shorter side becomes the input size, the middle is cut out', () => {
    const g = centerCropGeometry(810, 1080, 224, 224);
    assert.equal(g.w, 224);
    assert.equal(g.h, Math.trunc((224 * 1080) / 810));
    assert.equal(g.left, 0);
    assert.equal(g.top, -Math.round((g.h - 224) / 2));
  });
});

describe('resize (OpenCV INTER_LINEAR)', () => {
  const grey = (values) => new Uint8ClampedArray(values.flatMap((v) => [v, v, v, 255]));
  const reds = (rgba) => Array.from(rgba).filter((_, i) => i % 4 === 0);

  test('the same size keeps every pixel', () => {
    const src = grey([3, 77, 140, 255, 0, 19]);
    assert.deepEqual(reds(resizeLinear(src, 3, 2, 3, 2)), [3, 77, 140, 255, 0, 19]);
  });

  test('halving averages pixel pairs, rounding half up like OpenCV', () => {
    assert.deepEqual(reds(resizeLinear(grey([10, 20, 30, 40]), 4, 1, 2, 1)), [15, 35]);
    assert.deepEqual(reds(resizeLinear(grey([0, 255]), 2, 1, 1, 1)), [128]);
  });

  test('doubling interpolates between pixels and clamps at the edges', () => {
    // Output centres at 0.25 px steps before/after each pixel: edges copy, inside 1/4–3/4 blends.
    assert.deepEqual(reds(resizeLinear(grey([0, 100]), 2, 1, 4, 1)), [0, 25, 75, 100]);
  });
});

describe('tensor layout', () => {
  test('RGBA becomes RGB planes in 0–1', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 51, 102, 153, 255]);
    const chw = rgbaToChw(rgba, 2, 2);
    assert.equal(chw.length, 12);
    assert.deepEqual(Array.from(chw.slice(0, 4), (v) => Math.round(v * 255)), [255, 0, 0, 51]);
    assert.deepEqual(Array.from(chw.slice(4, 8), (v) => Math.round(v * 255)), [0, 255, 0, 102]);
    assert.deepEqual(Array.from(chw.slice(8, 12), (v) => Math.round(v * 255)), [0, 0, 255, 153]);
  });
});

describe('overlap', () => {
  test('IoU of equal, disjoint and half-covering boxes', () => {
    near(iou([0, 0, 10, 10], [0, 0, 10, 10]), 1);
    assert.equal(iou([0, 0, 10, 10], [20, 20, 30, 30]), 0);
    assert.equal(iou([0, 0, 10, 10], [10, 0, 20, 10]), 0, 'touching edges do not overlap');
    near(iou([0, 0, 10, 10], [5, 0, 15, 10]), 50 / 150);
  });

  test('probabilistic IoU: same box ≈ 1, far boxes ≈ 0, symmetric', () => {
    const a = [100, 100, 40, 20, 0.3];
    assert.ok(probiou(a, a) > 0.99);
    assert.ok(probiou(a, [400, 400, 40, 20, 0.3]) < 0.01);
    near(probiou(a, [110, 95, 30, 25, 0.1]), probiou([110, 95, 30, 25, 0.1], a), 1e-9);
  });
});

describe('NMS', () => {
  const box = (x, score, cls = 0) => ({ box: [x, 0, x + 10, 10], score, cls });
  const overlap = (a, b) => iou(a.box, b.box);

  test('keeps the best of overlapping boxes of a class', () => {
    const kept = nms([box(0, 0.6), box(1, 0.9), box(50, 0.5)], 0.5, 300, false, overlap);
    assert.deepEqual(kept.map((k) => k.score), [0.9, 0.5]);
  });

  test('different classes do not suppress each other unless agnostic', () => {
    const cands = [box(0, 0.9, 0), box(1, 0.8, 1)];
    assert.equal(nms(cands, 0.5, 300, false, overlap).length, 2);
    assert.equal(nms(cands, 0.5, 300, true, overlap).length, 1);
  });

  test('stops at the maximum count', () => {
    const cands = Array.from({ length: 20 }, (_, i) => box(i * 20, 1 - i / 100));
    assert.equal(nms(cands, 0.5, 7, false, overlap).length, 7);
  });
});

describe('rotated boxes', () => {
  test('regularize: a tall box turns into a wide one, the angle in [0, π/2)', () => {
    const [, , w, h, a] = regularizeRbox(0, 0, 10, 40, Math.PI / 2 + 0.1);
    assert.equal(w, 40);
    assert.equal(h, 10);
    near(a, 0.1, 1e-9);
  });

  test('the corners of an unrotated box are its rectangle', () => {
    const pts = rboxCorners(50, 50, 20, 10, 0).map((p) => p.map((v) => Math.round(v * 1e6) / 1e6));
    const xs = pts.map((p) => p[0]).sort((a, b) => a - b);
    const ys = pts.map((p) => p[1]).sort((a, b) => a - b);
    assert.deepEqual([xs[0], xs[3], ys[0], ys[3]], [40, 60, 45, 55]);
  });

  test('a quarter turn swaps the extents', () => {
    const pts = rboxCorners(0, 0, 20, 10, Math.PI / 2);
    const xs = pts.map((p) => p[0]);
    near(Math.max(...xs) - Math.min(...xs), 10, 1e-9);
  });
});
