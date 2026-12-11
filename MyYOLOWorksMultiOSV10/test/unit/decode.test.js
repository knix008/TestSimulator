// The decoder on made-up outputs of every layout: classic (channels × anchors, NMS), end-to-end
// ([1, 300, 6+]), classification ([1, classes]), pose keypoints and rotated boxes; then the model
// description from names / imgsz / kpt_shape metadata.
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { letterboxGeometry } from '../../src/yolo/preprocess.js';
import { decode, decodeClassify } from '../../src/yolo/postprocess.js';
import { familyOf, parseImgsz, parseKptShape, parseNames } from '../../src/yolo/models.js';

const near = (a, b, eps, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} ≉ ${b}`);
const identity = letterboxGeometry(640, 640, 640, 640);
const names = ['person', 'bicycle', 'car'];

/** A classic output: anchors given as { cx, cy, w, h, scores[], extra[] }. */
function classic(anchors, channels) {
  const n = anchors.length;
  const data = new Float32Array(channels * n);
  anchors.forEach((a, i) => {
    const values = [a.cx, a.cy, a.w, a.h, ...a.scores, ...(a.extra ?? [])];
    values.forEach((v, c) => { data[c * n + i] = v; });
  });
  return { data, dims: [1, channels, n] };
}

function end2end(rows, width = 6) {
  const data = new Float32Array(300 * width);
  rows.forEach((r, i) => r.forEach((v, k) => { data[i * width + k] = v; }));
  return { data, dims: [1, 300, width] };
}

describe('classic layout (NMS)', () => {
  const model = { task: 'detect', layout: 'classic', nc: 3, names, imgsz: [640, 640] };

  test('the best class of each anchor, centre boxes turned into corners', () => {
    const out = classic([{ cx: 100, cy: 100, w: 40, h: 20, scores: [0.1, 0.8, 0.2] }], 7);
    const r = decode([out], model, identity, { conf: 0.25, iou: 0.7 });
    assert.equal(r.detections.length, 1);
    const d = r.detections[0];
    assert.equal(d.cls, 1);
    assert.equal(d.name, 'bicycle');
    near(d.score, 0.8, 1e-6);
    assert.deepEqual(d.box.map(Math.round), [80, 90, 120, 110]);
  });

  test('overlapping anchors of one class become one detection; below the threshold nothing', () => {
    const out = classic([
      { cx: 100, cy: 100, w: 40, h: 40, scores: [0.9, 0, 0] },
      { cx: 102, cy: 101, w: 40, h: 40, scores: [0.7, 0, 0] },
      { cx: 400, cy: 400, w: 40, h: 40, scores: [0.2, 0, 0] },
    ], 7);
    const r = decode([out], model, identity, { conf: 0.25, iou: 0.7 });
    assert.deepEqual(r.detections.map((d) => Math.round(d.score * 10)), [9]);
  });

  test('only the chosen classes are kept', () => {
    const out = classic([{ cx: 100, cy: 100, w: 10, h: 10, scores: [0.9, 0, 0] }, { cx: 300, cy: 300, w: 10, h: 10, scores: [0, 0, 0.9] }], 7);
    const r = decode([out], model, identity, { conf: 0.25, classes: [2] });
    assert.deepEqual(r.detections.map((d) => d.cls), [2]);
  });

  test('boxes map back through the letterbox and are clipped to the picture', () => {
    const g = letterboxGeometry(1280, 720, 640, 640); // r = 0.5, top 140
    const out = classic([{ cx: 320, cy: 320, w: 100, h: 100, scores: [0.9, 0, 0] }, { cx: 5, cy: 320, w: 40, h: 40, scores: [0, 0.9, 0] }], 7);
    const r = decode([out], model, g, { conf: 0.25 });
    const byCls = Object.fromEntries(r.detections.map((d) => [d.cls, d.box.map((v) => Math.round(v))]));
    assert.deepEqual(byCls[0], [540, 260, 740, 460]);
    assert.equal(byCls[1][0], 0, 'clipped at the left edge');
  });

  test('pose: keypoints after the class scores, mapped back', () => {
    const pose = { task: 'pose', layout: 'classic', nc: 1, names: ['person'], imgsz: [640, 640], kptShape: [2, 3] };
    const out = classic([{ cx: 100, cy: 100, w: 50, h: 80, scores: [0.9], extra: [90, 70, 0.95, 110, 72, 0.2] }], 4 + 1 + 6);
    const [d] = decode([out], pose, identity, { conf: 0.25 }).detections;
    assert.deepEqual(d.keypoints.map((k) => k.map((v) => Math.round(v * 100) / 100)), [[90, 70, 0.95], [110, 72, 0.2]]);
  });

  test('OBB: the angle after the class scores; corners and an upright box around them', () => {
    const obb = { task: 'obb', layout: 'classic', nc: 1, names: ['plane'], imgsz: [640, 640] };
    const out = classic([{ cx: 200, cy: 200, w: 100, h: 20, scores: [0.9], extra: [Math.PI / 2] }], 4 + 1 + 1);
    const [d] = decode([out], obb, identity, { conf: 0.25 }).detections;
    near(d.obb.cx, 200, 1e-6);
    near(d.obb.angle, Math.PI / 2, 1e-6);
    assert.equal(d.points.length, 4);
    near(d.box[2] - d.box[0], 20, 1e-4, 'width of the upright box');
    near(d.box[3] - d.box[1], 100, 1e-4, 'height of the upright box');
  });
});

describe('end-to-end layout (no NMS)', () => {
  const model = { task: 'detect', layout: 'end2end', nc: 3, names, imgsz: [640, 640] };

  test('rows above the threshold, best first, already in corners', () => {
    const out = end2end([[10, 10, 50, 60, 0.4, 2], [100, 100, 200, 220, 0.9, 0], [0, 0, 5, 5, 0.1, 1]]);
    const r = decode([out], model, identity, { conf: 0.25 });
    assert.deepEqual(r.detections.map((d) => [d.cls, Math.round(d.score * 10)]), [[0, 9], [2, 4]]);
    assert.deepEqual(r.detections[0].box, [100, 100, 200, 220]);
  });

  test('overlapping rows are all kept (the model has done its own suppression)', () => {
    const out = end2end([[100, 100, 200, 200, 0.9, 0], [101, 101, 201, 201, 0.8, 0]]);
    assert.equal(decode([out], model, identity, { conf: 0.25 }).detections.length, 2);
  });

  test('maximum count', () => {
    const out = end2end(Array.from({ length: 50 }, (_, i) => [i, i, i + 10, i + 10, 0.5 + i / 200, 0]));
    assert.equal(decode([out], model, identity, { conf: 0.25, maxDet: 10 }).detections.length, 10);
  });

  test('OBB rows carry the angle in the seventh value, as given', () => {
    const obb = { task: 'obb', layout: 'end2end', nc: 1, names: ['court'], imgsz: [640, 640] };
    const out = end2end([[300, 300, 80, 40, 0.9, 0, -0.03]], 7);
    const [d] = decode([out], obb, identity, { conf: 0.25 }).detections;
    near(d.obb.angle, -0.03, 1e-6);
    near(d.obb.w, 80, 1e-4);
  });
});

describe('classification', () => {
  const model = { task: 'classify', names: ['cat', 'dog', 'bird', 'fish', 'cow', 'pig'] };

  test('probabilities as given; the five best in order', () => {
    const probs = Float32Array.from([0.05, 0.5, 0.1, 0.2, 0.1, 0.05]);
    const r = decodeClassify({ data: probs, dims: [1, 6] }, model);
    assert.deepEqual(r.top.map((x) => x.name), ['dog', 'fish', 'bird', 'cow', 'cat']);
    near(r.top[0].score, 0.5, 1e-6);
  });

  test('raw scores (logits) go through softmax', () => {
    const r = decodeClassify({ data: Float32Array.from([2, 0, -1, 0, 0, 0]), dims: [1, 6] }, model);
    const sum = Array.from(r.probs).reduce((a, b) => a + b, 0);
    near(sum, 1, 1e-5);
    assert.equal(r.top[0].name, 'cat');
  });
});

describe('model metadata', () => {
  test('names: a Python dict string, quotes inside names, gaps filled', () => {
    assert.deepEqual(parseNames("{0: 'person', 1: 'bicycle'}"), ['person', 'bicycle']);
    assert.deepEqual(parseNames(`{0: "it's", 1: 'say "hi"'}`), ["it's", 'say "hi"']);
    assert.deepEqual(parseNames("{0: 'a', 2: 'c'}"), ['a', 'class1', 'c']);
    assert.deepEqual(parseNames(['x', 'y']), ['x', 'y']);
    assert.deepEqual(parseNames(''), []);
  });

  test('imgsz and kpt_shape strings', () => {
    assert.deepEqual(parseImgsz('[640, 480]'), [640, 480]);
    assert.deepEqual(parseImgsz('320'), [320, 320]);
    assert.deepEqual(parseImgsz(null, [1, 2]), [1, 2]);
    assert.deepEqual(parseKptShape('[17, 3]'), [17, 3]);
    assert.equal(parseKptShape(''), null);
  });

  test('family and scale from file names and descriptions, v8 to 26', () => {
    assert.deepEqual(familyOf('yolov8n.onnx'), { family: 'yolov8', scale: 'n' });
    assert.deepEqual(familyOf('yolov9t.pt'), { family: 'yolov9', scale: 't' });
    assert.deepEqual(familyOf('yolov10s.onnx'), { family: 'yolov10', scale: 's' });
    assert.deepEqual(familyOf('', 'Ultralytics YOLO11m-seg model'), { family: 'yolo11', scale: 'm' });
    assert.deepEqual(familyOf('yolo12x.onnx'), { family: 'yolo12', scale: 'x' });
    assert.deepEqual(familyOf('yolo26n-pose.onnx'), { family: 'yolo26', scale: 'n' });
    assert.deepEqual(familyOf('model.onnx'), { family: '', scale: '' });
  });
});
