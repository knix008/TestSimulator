// Validation numbers (Ultralytics ap_per_class, the confusion matrix, OKS), tracking across frames,
// line and zone counting, and the dataset files: data.yaml and YOLO label rows of every task.
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { ConfusionMatrix, computeAp, oks, Validator } from '../../src/yolo/metrics.js';
import { LineCounter, pointInPolygon, Tracker, zoneCounts } from '../../src/yolo/tracker.js';
import { trailShown } from '../../src/yolo/draw.js';
import { describeDataYaml, labelPathOf, parseLabels, parseYaml, taskFromLabels } from '../../src/yolo/dataset.js';

const near = (a, b, eps, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} ≉ ${b}`);

describe('average precision', () => {
  test('a perfect curve has AP 1, an empty one 0', () => {
    near(computeAp([0, 0.5, 1], [1, 1, 1]), 1, 0.011);
    near(computeAp([0], [0]), 0, 1e-9);
  });

  test('half the objects found with no mistakes: AP = 0.75 (the curve is closed to recall 1, precision 0, as Ultralytics does)', () => {
    near(computeAp([0.25, 0.5], [1, 1]), 0.75, 0.01);
  });

  test('validator: every object found exactly gives mAP50 = mAP50-95 = 1', () => {
    const v = new Validator('detect', ['a', 'b']);
    v.addImage('x.jpg', [{ cls: 0, score: 0.9, box: [0, 0, 10, 10] }, { cls: 1, score: 0.8, box: [20, 20, 40, 40] }], [{ cls: 0, box: [0, 0, 10, 10] }, { cls: 1, box: [20, 20, 40, 40] }]);
    const s = v.summary();
    near(s.box.map50, 1, 0.011);
    near(s.box.map, 1, 0.011);
    assert.equal(s.instances, 2);
  });

  test('validator: a box that overlaps only 0.6 counts at IoU 0.5 but not at 0.95', () => {
    const v = new Validator('detect', ['a']);
    v.addImage('x.jpg', [{ cls: 0, score: 0.9, box: [0, 0, 10, 10] }], [{ cls: 0, box: [0, 0, 10, 16.7] }]);
    const s = v.summary();
    near(s.box.map50, 1, 0.011);
    assert.ok(s.box.map < 0.5, `mAP50-95 ${s.box.map}`);
  });

  test('validator: a wrong class is a miss', () => {
    const v = new Validator('detect', ['a', 'b']);
    v.addImage('x.jpg', [{ cls: 1, score: 0.9, box: [0, 0, 10, 10] }], [{ cls: 0, box: [0, 0, 10, 10] }]);
    near(v.summary().box.map50, 0, 1e-9);
  });
});

describe('confusion matrix', () => {
  test('matches, misses (background column) and false alarms (background row)', () => {
    const m = new ConfusionMatrix(2);
    m.add([{ cls: 0, score: 0.9 }, { cls: 1, score: 0.9 }], [{ cls: 0 }, { cls: 1 }], [[0.9, 0], [0, 0.1]]);
    assert.equal(m.matrix[0][0], 1, 'class 0 found');
    assert.equal(m.matrix[2][1], 1, 'class 1 missed');
    assert.equal(m.matrix[1][2], 1, 'a class 1 box where there is nothing');
  });

  test('predictions below its confidence are not counted', () => {
    const m = new ConfusionMatrix(1);
    m.add([{ cls: 0, score: 0.1 }], [{ cls: 0 }], [[0.9]]);
    assert.equal(m.matrix[1][0], 1);
    assert.equal(m.matrix[0][0], 0);
  });
});

describe('keypoint similarity', () => {
  test('the same keypoints are 1, far ones near 0', () => {
    const gt = Array.from({ length: 17 }, (_, i) => [i * 10, i * 5, 2]);
    near(oks(gt, gt, 1000), 1, 1e-9);
    assert.ok(oks(gt.map(([x, y]) => [x + 200, y + 200, 2]), gt, 1000) < 0.01);
  });
});

describe('tracking', () => {
  const det = (x, cls = 0, score = 0.9) => ({ cls, name: 'p', score, box: [x, 100, x + 40, 180] });

  test('an object moving across frames keeps its number', () => {
    const tr = new Tracker();
    let ids = [];
    for (let f = 0; f < 6; f += 1) ids.push(tr.step([det(100 + f * 8)]).map((t) => t.id)[0]);
    ids = ids.filter((id) => id != null);
    assert.ok(ids.length >= 5, `visible in most frames: ${ids}`);
    assert.equal(new Set(ids).size, 1, `one number: ${ids}`);
  });

  test('two objects get two numbers; a short gap keeps the number', () => {
    const tr = new Tracker({ buffer: 5 });
    tr.step([det(100), det(400)]);
    const second = tr.step([det(104), det(404)]);
    assert.equal(new Set(second.map((t) => t.id)).size, 2);
    const id = second.find((t) => t.box[0] < 200).id;
    tr.step([det(408)]);
    tr.step([det(412)]);
    const back = tr.step([det(120), det(416)]);
    assert.ok(back.some((t) => t.id === id), 'the first object is recognised again');
  });

  test('trails: a moving object draws one, a still box that only shakes and a new noise box draw none', () => {
    const moving = new Tracker();
    let tracks = [];
    for (let f = 0; f < 10; f += 1) tracks = moving.step([det(100 + f * 12)]);
    assert.equal(trailShown(tracks[0]), true, 'moving across: a trail');
    const still = new Tracker();
    // Its box flickers by a few pixels each frame: the centre shakes but the object stays put.
    for (let f = 0; f < 10; f += 1) tracks = still.step([{ cls: 0, name: 'p', score: 0.9, box: [100 + (f % 2) * 3, 100, 140 - (f % 2) * 4, 180] }]);
    assert.equal(trailShown(tracks[0]), false, 'shaking in place: no trail');
    const noise = new Tracker();
    tracks = noise.step([det(100)]);
    tracks = noise.step([det(130)]);
    assert.equal(tracks.some(trailShown), false, 'seen once or twice: no trail');
    // A jump much further than the box is another object taken for this one: the trail starts again.
    const jump = new Tracker({ matchIou: 0 });
    for (let f = 0; f < 5; f += 1) tracks = jump.step([det(100 + f * 10)]);
    const t = jump.tracks[0];
    jump.update(t, det(900));
    assert.equal(t.trail.length, 1, 'no straight line across the picture');
  });

  test('crossing a line counts once per direction', () => {
    const counter = new LineCounter([200, 0, 200, 400]);
    const at = (x) => [{ id: 1, cls: 0, name: 'p', box: [x - 10, 100, x + 10, 120] }];
    for (const x of [150, 180, 220, 260, 230, 180, 150, 230]) counter.step(at(x));
    assert.equal(counter.in + counter.out, 2, `in ${counter.in} out ${counter.out}`);
  });

  test('zones: points in polygons, counts by class', () => {
    const square = [[0, 0], [100, 0], [100, 100], [0, 100]];
    assert.ok(pointInPolygon([50, 50], square));
    assert.ok(!pointInPolygon([150, 50], square));
    const z = zoneCounts([{ cls: 0, name: 'person', box: [40, 40, 60, 60] }, { cls: 2, name: 'car', box: [300, 300, 320, 320] }], square);
    assert.equal(z.total, 1);
    assert.equal(z.byClass.person, 1);
  });
});

describe('datasets', () => {
  test('data.yaml: names as a map or a list, splits, keypoints', () => {
    const y = describeDataYaml('path: ../datasets/coco8 # root\ntrain: images/train\nval: images/val\nnames:\n  0: person\n  1: bicycle\nkpt_shape: [17, 3]\n');
    assert.deepEqual(y.names, ['person', 'bicycle']);
    assert.equal(y.val, 'images/val');
    assert.equal(y.task, 'pose');
    assert.deepEqual(y.kptShape, [17, 3]);
    assert.deepEqual(describeDataYaml('names: [cat, dog]\n').names, ['cat', 'dog']);
    assert.deepEqual(parseYaml('a:\n  - 1\n  - two\n').a, [1, 'two']);
  });

  test('the task from a label file', () => {
    assert.equal(taskFromLabels('0 0.5 0.5 0.2 0.2\n'), 'detect');
    assert.equal(taskFromLabels('0 0.1 0.1 0.2 0.1 0.2 0.2 0.1 0.2\n'), 'obb');
    assert.equal(taskFromLabels('0 0.1 0.1 0.2 0.1 0.2 0.2 0.15 0.3 0.1 0.2\n'), 'segment');
  });

  test('images/… ↔ labels/… .txt', () => {
    assert.equal(labelPathOf('data/images/train/a.jpg'), 'data/labels/train/a.txt');
  });

  test('label rows of every task in pixels', () => {
    const [d] = parseLabels('1 0.5 0.5 0.2 0.4', 'detect', 100, 200, ['a', 'b']);
    assert.equal(d.name, 'b');
    assert.deepEqual(d.box.map((v) => Math.round(v)), [40, 60, 60, 140]);
    const [s] = parseLabels('0 0.1 0.1 0.5 0.1 0.5 0.5', 'segment', 100, 100);
    assert.equal(s.polygon.length, 3);
    assert.deepEqual(s.box.map(Math.round), [10, 10, 50, 50]);
    const [p] = parseLabels('0 0.5 0.5 0.2 0.2 0.45 0.45 2 0.55 0.55 1', 'pose', 100, 100, [], [2, 3]);
    assert.deepEqual(p.keypoints.map((k) => k.map(Math.round)), [[45, 45, 2], [55, 55, 1]]);
    const [o] = parseLabels('0 0.1 0.1 0.3 0.1 0.3 0.2 0.1 0.2', 'obb', 100, 100);
    near(o.obb.w * o.obb.h, 200, 1e-6, 'area of the rotated box');
    assert.equal(parseLabels('garbage\n\n0 1 2', 'detect', 10, 10).length, 0);
  });
});
