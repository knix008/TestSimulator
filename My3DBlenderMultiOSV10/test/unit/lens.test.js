// The camera's lens: shift, sensor fit, the opening's shape, panoramas, and how cameras travel through files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { PANORAMAS, cameraDescription, cameraRay, lensOf, lensPoint, panoDirection, panoPlace, projectTo } from '../../src/core/lens.js';
import { addObject, cameraData, createDocument, defaultCamera } from '../../src/core/doc.js';
import { cameraFor } from '../../src/ui/viewrender.js';
import { cameraKind, setLens } from '../../src/ui/lens3.js';
import { exportGLTFScene, importGLTFScene } from '../../src/core/gltf.js';

const near = (a, b, e = 1e-6) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < e, `${a} is not ${b}`));
const place = new Matrix4().makeRotationFromEuler({ isEuler: true, x: 1.1, y: 0.2, z: 0.7, order: 'XYZ' }).setPosition(3, -4, 2);

test('lens: the sensor spans the side it is fitted to', () => {
  const cam = { ...defaultCamera(), lens: 50, sensor: 36 };
  assert.ok(Math.abs(lensOf(cam, 200, 100).half - 0.36) < 1e-12);
  assert.ok(Math.abs(lensOf(cam, 100, 200).half - 0.18) < 1e-12, 'a tall picture has it along its height');
  assert.ok(Math.abs(lensOf({ ...cam, fit: 'HORIZONTAL' }, 100, 200).half - 0.36) < 1e-12);
  assert.ok(Math.abs(lensOf({ ...cam, fit: 'VERTICAL', sensorHeight: 24 }, 200, 100).half - 0.48) < 1e-12);
});

test('lens: a ray leads back to the pixel it came from, shifted or not', () => {
  for (const kind of ['PERSP', 'ORTHO']) {
    const cam = cameraDescription({ ...defaultCamera(), kind, shiftX: 0.3, shiftY: -0.2 }, place, 320, 180);
    for (const [x, y] of [[0, 0], [160, 90], [311, 17]]) {
      const [o, d] = cameraRay(cam, x, y, 320, 180, Math.random);
      near(projectTo(cam, o.map((v, i) => v + d[i] * 7), 320, 180), [x, y], 1e-6);
    }
  }
});

test('lens: every panorama finds a direction again', () => {
  for (const panorama of PANORAMAS) {
    const { pano } = cameraDescription({ ...defaultCamera(), kind: 'PANO', panorama, shiftX: 0.05 }, place, 200, 100);
    let seen = 0;
    for (const u of [0.22, 0.41, 0.53, 0.7]) for (const v of [0.3, 0.45, 0.66]) {
      const d = panoDirection(pano, u, v);
      if (!d) continue;
      seen++;
      near([Math.hypot(...d)], [1], 1e-6);
      near(panoPlace(pano, d), [u, v], 1e-4);
    }
    assert.ok(seen >= 6, `${panorama} shows something`);
  }
});

test('lens: a fisheye shows nothing outside its circle', () => {
  const cam = cameraDescription({ ...defaultCamera(), kind: 'PANO', panorama: 'FISHEYE_EQUIDISTANT' }, place, 100, 100);
  assert.equal(cameraRay(cam, 1, 1, 100, 100, Math.random), null);
  assert.ok(cameraRay(cam, 50, 50, 100, 100, Math.random));
});

test('lens: an opening with blades is a polygon', () => {
  const cam = { aperture: 1, blades: 6, bladeTurn: 0, ratio: 1 };
  const inner = Math.cos(Math.PI / 6);
  let far = 0;
  for (let i = 0; i < 3000; i++) {
    const [x, y] = lensPoint(cam, Math.random(), Math.random());
    const a = Math.atan2(y, x);
    const part = ((((a + Math.PI / 6) % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3)) - Math.PI / 6;
    assert.ok(Math.hypot(x, y) * Math.cos(part) <= inner + 1e-9);
    far = Math.max(far, Math.hypot(x, y));
  }
  assert.ok(far > 0.95);
});

test('lens: the viewport sees what the renderer sees', () => {
  for (const kind of ['PERSP', 'ORTHO']) {
    const data = { ...defaultCamera(), kind, shiftX: 0.2, shiftY: 0.1 };
    const camera = new (cameraKind(data))();
    assert.ok(kind === 'ORTHO' ? camera instanceof OrthographicCamera : camera instanceof PerspectiveCamera);
    setLens(camera, data, 320, 180);
    camera.matrixWorld.copy(place);
    camera.matrixWorldInverse.copy(place).invert();
    const exact = cameraDescription(data, place, 320, 180);
    const [o, d] = cameraRay(exact, 40, 130, 320, 180, Math.random);
    const p = o.map((v, i) => v + d[i] * 9);
    const at = new Vector3(...p).project(camera);
    near([((at.x + 1) / 2) * 320, ((1 - at.y) / 2) * 180], [40, 130], 1e-3);
    near(projectTo(cameraFor(camera, data), p, 320, 180), [40, 130], 1e-3);
  }
});

test('lens: what is kept sharp may be an object, as far as it is ahead', () => {
  const doc = createDocument();
  doc.objects = [];
  const target = addObject(doc, { type: 'EMPTY', location: [1, 5, 0] });
  const camera = addObject(doc, { type: 'CAMERA', data: { ...defaultCamera(), dofObject: target.id }, rotation: [90, 0, 0] });
  assert.ok(Math.abs(cameraData(doc, camera).dofFocus - 5) < 1e-9);
  target.location = [1, 8, 0];
  assert.ok(Math.abs(cameraData(doc, camera).dofFocus - 8) < 1e-9);
  assert.equal(cameraData(doc, { ...camera, data: { ...camera.data, dofObject: 'gone' } }).dofFocus, 10);
});

test('lens: the frame takes its share of the view', () => {
  const camera = new PerspectiveCamera();
  near(setLens(camera, defaultCamera(), 200, 100, 1), [1, 0.5]);
  near(setLens(camera, defaultCamera(), 200, 100, 4, 1.25), [0.4, 0.8]);
});

test('lens: an orthographic camera survives glTF', () => {
  const doc = createDocument();
  doc.objects = [];
  addObject(doc, { type: 'CAMERA', name: 'Flat', data: { ...defaultCamera(), kind: 'ORTHO', orthoScale: 4 } });
  const other = createDocument();
  other.objects = [];
  importGLTFScene(other, exportGLTFScene(doc));
  const back = other.objects.find((o) => o.type === 'CAMERA');
  assert.equal(back.data.kind, 'ORTHO');
  assert.ok(Math.abs(lensOf(back.data, doc.render.width, doc.render.height).half - 2) < 1e-6);
});
