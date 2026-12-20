// Cameras whose lens is a script, against pictures the reference makes through the same one.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { customRay, lensParameters, lensProblem, updateLens } from '../../src/core/customcamera.js';
import { addObject, createDocument, defaultCamera } from '../../src/core/doc.js';
import { cameraDescription, cameraRay } from '../../src/core/lens.js';
import { beyondTheCard } from '../../src/core/lightlink.js';
import { run } from '../../src/core/ops.js';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { createMesh } from '../../src/core/mesh.js';

const ref = JSON.parse(readFileSync(new URL('./objects.camera.json', import.meta.url)));
const [low, high] = [[-9, -8, -7], [11, 12, 13]];
const wall = ([p, d]) => { const t = Math.min(...[0, 1, 2].map((k) => ((d[k] > 0 ? high[k] : low[k]) - p[k]) / d[k])); return p.map((x, k) => x + d[k] * t + 20); };
const WIDE = { Spread: 1.2, Tint: [1, 1, 1], Way: [0, -0.2, 0.4] };
const CASES = {
  plain: [{}], wide: [WIDE], scaled: [WIDE, {}, [2, 2, 3]], mode1: [{ Mode: 1 }], mode2: [{ Mode: 2 }], mode3: [{ Mode: 3 }], mode4: [{ Mode: 4 }],
  vertical: [{ Mode: 1 }, { fit: 'VERTICAL', sensorHeight: 20 }], auto: [{ Mode: 1 }, { sensor: 30 }], dof: [{ Mode: 3 }, { dofEnabled: true, dofFocus: 3, fstop: 2, apertureRatio: 1.5, lens: 80 }], none: [{ Mode: 5 }], clear: [{ Mode: 5 }],
};

test('Rays of a camera written as a script go where the reference sends them, and weigh as much', () => {
  for (const [name, [values, more, scale = [1, 1, 1]]] of Object.entries(CASES)) {
    const data = { ...defaultCamera(), kind: 'CUSTOM', lens: 50, sensor: 36, fit: 'AUTO', ...more };
    updateLens(data, { id: 't', body: ref.source });
    data.script.values = values;
    const turn = new Quaternion().setFromEuler(new Euler(1.1, 0.2, 0.4, 'ZYX'));
    const cam = cameraDescription(data, new Matrix4().compose(new Vector3(0.5, 0.2, 0.1), turn, new Vector3(...scale)), 24, 12);
    for (const [x, y, r, g, b] of ref.pictures[name]) {
      const ray = cameraRay(cam, x + 0.5, y + 0.5, 24, 12, () => 0.5);
      const got = !ray ? [0, 0, 0] : values.Mode ? ray[2] : wall(ray).map((v, k) => v * ray[2][k]);
      got.forEach((v, k) => assert.ok(Math.abs(v - [r, g, b][k]) < 1e-4 * (1 + Math.abs(v)), `${name} ${x} ${y}: ${got} and ${[r, g, b]}`));
    }
  }
});

test('A script is read from its text, keeps the values that are still its parameters, and says what is wrong', () => {
  const doc = createDocument();
  const cam = addObject(doc, { type: 'CAMERA', name: 'Cam', data: defaultCamera() });
  doc.selected = [cam.id]; doc.activeId = cam.id;
  assert.equal(run({ doc }, 'object.camera_custom_update'), 'CANCELLED');
  assert.equal(run({ doc }, 'object.camera_custom_update', { create: true }), 'FINISHED');
  assert.deepEqual([cam.data.kind, doc.texts.length, lensParameters(cam.data.script).map((s) => s.name), lensProblem(cam.data.script)], ['CUSTOM', 1, ['FocalLength', 'Bend'], null]);
  cam.data.script.values = { FocalLength: 80, Bend: 0.1 };
  doc.texts[0].body = doc.texts[0].body.replace('Bend', 'Curve').replace('Bend', 'Curve');
  assert.equal(cam.data.script.source.includes('Curve'), false);
  run({ doc }, 'object.camera_custom_update');
  assert.deepEqual(cam.data.script.values, { FocalLength: 80 });
  doc.texts[0].body = 'shader x(output vector direction = 0) { direction = }';
  run({ doc }, 'object.camera_custom_update');
  assert.match(lensProblem(cam.data.script), /^Line 1: /);
  assert.equal(customRay({ script: cam.data.script }, 0.5, 0.5, Math.random), null);
});

test('A render goes through the script, and the graphics card leaves it to the processor', () => {
  const doc = createDocument();
  doc.objects = [];
  const cam = addObject(doc, { type: 'CAMERA', name: 'Cam', location: [0, 0, 5], data: defaultCamera() });
  addObject(doc, { type: 'MESH', name: 'Floor', data: createMesh([[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], [[0, 1, 2, 3]]) });
  doc.activeCamera = cam.id; doc.world.color = [1, 1, 1]; doc.render.filmTransparent = true;
  updateLens(cam.data, { id: 't', body: 'shader flat(output point position = 0, output vector direction = 0, output color throughput = 1) { point p = camera_shader_raster_position(); position = point(p[0] * 4 - 2, p[1] * 4 - 2, 0); direction = vector(0, 0, 1); throughput = color(1, 0.5, 0); }' });
  cam.data.kind = 'CUSTOM';
  assert.deepEqual(beyondTheCard(doc)[0], 'a camera written as a script');
  const img = renderImage(buildRenderScene(doc, { width: 16, height: 16 }), { samples: 8 }).data;
  const at = (x, y) => [...img.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
  assert.ok(at(8, 8)[3] > 0.99 && at(1, 8)[3] < 0.01);
  const [r, g, b] = at(8, 8);
  assert.ok(r > 0.1 && Math.abs(g / r - 0.5) < 0.02 && b === 0, `${[r, g, b]}`);
});
