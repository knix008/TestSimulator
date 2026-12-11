// The bundled models run by the program's own engine (ONNX Runtime Web, WebAssembly) on the sample
// pictures, against what Ultralytics itself found on the same pictures (test/fixtures/golden.json,
// made with ultralytics 8.4.33): the same objects and classes, boxes within IoU 0.98, scores within
// 0.02; mask areas, keypoints, rotated boxes and the top-5 classes alike.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { describe } from 'node:test';
import { YoloEngine } from '../../src/yolo/engine.js';
import { iou, maskAreaInput } from '../../src/yolo/postprocess.js';

const root = new URL('../../', import.meta.url);
const disk = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const golden = await (await fetch(new URL('test/fixtures/golden.json', root))).json();
// One engine, like the program: a different model replaces the one before (its worker ends).
const engine = new YoloEngine();

async function engineFor(model) {
  if (engine.name !== `${model}.onnx`) await engine.load(new Uint8Array(fs.readFileSync(path.join(disk, 'models', `${model}.onnx`))), { name: `${model}.onnx` });
  return engine;
}

async function picture(name) {
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([new Uint8Array(fs.readFileSync(path.join(disk, 'samples', 'images', name)))], { type: 'image/jpeg' }));
  await img.decode();
  return img;
}

const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} vs ${b} (±${eps})`);

describe('bundled models against Ultralytics', () => {
  for (const [key, g] of Object.entries(golden)) {
    const [model, image] = key.split('/');
    test(`${model} on ${image}`, { timeout: 120000 }, async () => {
      const engine = await engineFor(model);
      const { result } = await engine.predict(await picture(image), { conf: 0.25, iou: 0.7 });
      if (g.top5) {
        assert.deepEqual(result.top.map((x) => x.cls), g.top5, 'top-5 classes');
        result.top.forEach((x, i) => near(x.score, g.top5conf[i], 0.02, `top-${i + 1} score`));
        return;
      }
      const dets = result.detections;
      assert.equal(dets.length, g.cls.length, `objects found (${dets.map((d) => d.name).join(', ')})`);
      dets.forEach((d, n) => {
        // The reference object this one is: the same box (objects with almost equal scores may swap places).
        const i = g.boxes ? g.boxes.map((b) => iou(b, d.box)).reduce((best, v, k, all) => (v > all[best] ? k : best), 0) : n;
        assert.equal(d.cls, g.cls[i], `class of object ${n + 1}`);
        near(d.score, g.conf[i], 0.02, `score of object ${n + 1}`);
        if (g.obb) {
          const [cx, cy, w, h, angle] = g.obb[i];
          // Centres within 2 px, or 1% of the box for big ones.
          const tol = Math.max(2, 0.01 * Math.max(w, h));
          near(d.obb.cx, cx, tol, `centre x of rotated box ${n + 1}`);
          near(d.obb.cy, cy, tol, `centre y of rotated box ${n + 1}`);
          near(d.obb.w * d.obb.h, w * h, w * h * 0.03, `area of rotated box ${n + 1}`);
          near(d.obb.angle, angle, 0.03, `angle of rotated box ${n + 1}`);
          return;
        }
        const best = iou(g.boxes[i], d.box);
        assert.ok(best >= 0.98, `object ${n + 1} (${d.name}) box IoU ${best.toFixed(3)}`);
        if (g.maskArea) {
          const area = maskAreaInput(d.mask);
          near(area, g.maskArea[i], g.maskArea[i] * 0.05 + 20, `mask area of object ${n + 1}`);
        }
        if (g.kpts) {
          const k = g.kpts[i];
          d.keypoints.forEach(([x, y, s], j) => {
            if (k[j][2] < 0.5) return;
            near(x, k[j][0], 3, `object ${n + 1} keypoint ${j} x`);
            near(y, k[j][1], 3, `object ${n + 1} keypoint ${j} y`);
            assert.ok(s >= 0.4, `object ${n + 1} keypoint ${j} visible (${s.toFixed(2)})`);
          });
        }
      });
    });
  }
});
