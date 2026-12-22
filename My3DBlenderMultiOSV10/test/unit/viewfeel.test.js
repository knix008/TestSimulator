import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { sharedEdges, topologyOf } from '../../src/core/edgecache.js';
import { createDefaultScene, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { uvSphereMesh } from '../../src/core/mesh.js';
import { MOUSE_PRESETS, bindingsOf, wheelAction } from '../../src/core/mouse.js';
import { run, touch } from '../../src/core/ops.js';
import { createEndless, wrapped } from '../../src/ui/endless.js';
import { quickRaycast } from '../../src/ui/quickray.js';
import { createSteps, readWheel } from '../../src/ui/viewwheel.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);

test('The quick ray finds what the plain one finds on a sphere of 20,000 triangles', () => {
  const geometry = new THREE.SphereGeometry(1, 100, 100);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.position.set(0.2, -0.1, 0.4);
  mesh.rotation.set(0.3, 0.8, 0.1);
  mesh.scale.set(1, 1.6, 0.7);
  mesh.updateMatrixWorld();
  const rc = new THREE.Raycaster();
  let hits = 0;
  for (let i = 0; i < 400; i++) {
    const a = i * 2.399963;
    const from = new THREE.Vector3(4 * Math.cos(a), 4 * Math.sin(a), ((i % 21) - 10) / 4);
    const to = new THREE.Vector3(((i * 7) % 11) / 5 - 1, ((i * 5) % 13) / 6 - 1, ((i * 3) % 17) / 8 - 1);
    rc.set(from, to.sub(from).normalize());
    const [plain, quick] = [[], []];
    THREE.Mesh.prototype.raycast.call(mesh, rc, plain);
    quickRaycast.call(mesh, rc, quick);
    const order = (l) => l.sort((x, y) => x.distance - y.distance || x.faceIndex - y.faceIndex).map((h) => [h.faceIndex, +h.distance.toFixed(9)]);
    assert.deepEqual(order(quick), order(plain));
    hits += plain.length;
  }
  assert.ok(hits > 200, `${hits} hits`);
});

test('Edges are shared as long as the faces are the same, and made again when one changes', () => {
  const mesh = uvSphereMesh(12, 8);
  const one = sharedEdges(mesh);
  assert.equal(mesh.verts.length - one.list.length + mesh.faces.length, 2, 'a closed sphere');
  mesh.verts[3][0] += 0.5;
  assert.equal(sharedEdges(mesh), one, 'moving a vertex keeps them');
  const print = topologyOf(mesh);
  const gone = mesh.faces[0].length;
  mesh.faces = mesh.faces.slice(1);
  assert.notEqual(topologyOf(mesh), print);
  assert.equal(sharedEdges(mesh).list.filter((e) => e.faces.length === 1).length, gone, 'an edge for every side of the hole');
});

test('A wheel goes by its notches: tenths of them add up, lines and pages count too', () => {
  const e = (o) => readWheel({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, ...o });
  near(e({ deltaY: 100 }).notches, 1);
  near(e({ deltaY: -10 }).notches, -0.1);
  near(e({ deltaY: 3, deltaMode: 1 }).notches, 1);
  near(readWheel({ deltaX: 0, deltaY: 100 / 1.5 }, { ratio: 1.5 }).notches, 1, 1e-9);
  near(e({ deltaX: 100 }).along, 100);
  assert.equal(e({ deltaY: 9999 }).notches, 8, 'no leap from one event');
});

test('A pinch is told from a wheel with Ctrl held', () => {
  const pinch = { deltaX: 0, deltaY: -4, deltaMode: 0, ctrlKey: true };
  assert.equal(readWheel(pinch, { ctrlHeld: false }).pinch, true);
  assert.equal(readWheel(pinch, { ctrlHeld: true }).pinch, false);
  assert.equal(readWheel({ ...pinch, deltaY: 100 }, { ctrlHeld: false }).pinch, false);
  assert.equal(readWheel({ ...pinch, deltaY: -4.25 }).pinch, true);
  assert.equal(readWheel({ ...pinch, ctrlKey: false }, { ctrlHeld: false }).pinch, false);
  const settings = { mousePreset: 'touchpad' };
  assert.equal(wheelAction(settings, pinch, true), 'zoom');
  assert.equal(wheelAction(settings, { ...pinch, ctrlKey: false }, false), bindingsOf(settings).WHEEL);
  assert.equal(MOUSE_PRESETS.touchpad.bindings.WHEEL, 'orbit');
});

test('Whole steps out of small turns: the first at once, then one for each notch', () => {
  const steps = createSteps(250);
  let sum = steps(0.1, 0);
  assert.equal(sum, 1);
  for (let i = 1; i <= 20; i++) sum += steps(0.1, i * 10);
  assert.equal(sum, 3);
  assert.equal(steps(-0.1, 215), -1, 'the other way counts at once');
  assert.equal(steps(3, 1000), 3);
});

test('At the edge the pointer goes on from the other side, and what follows it does not jump', async () => {
  assert.equal(wrapped(400, 800), null);
  assert.ok(wrapped(799, 800) < 20 && wrapped(0, 800) > 780);
  const warps = [];
  const endless = createEndless({ size: () => ({ w: 800, h: 600 }), warp: async (x, y) => { warps.push([x, y]); return true; } });
  let at = endless.follow({ x: 790, y: 300 }, true);
  assert.deepEqual(at, { x: 790, y: 300 });
  at = endless.follow({ x: 799, y: 300 }, true);
  assert.equal(at.x, 799);
  await null;
  near(endless.follow({ x: 799, y: 301 }, true).x, 799);
  assert.equal(warps.length, 1);
  for (let i = 1; i < 100; i++) near(endless.follow({ x: warps[0][0] + i, y: 301 }, true).x, 799 + i);
  assert.deepEqual(endless.follow({ x: 50, y: 60 }, false), { x: 50, y: 60 });
  const barred = createEndless({ size: () => ({ w: 800, h: 600 }), warp: async () => false });
  barred.follow({ x: 799, y: 300 }, true);
  await new Promise((r) => setTimeout(r));
  assert.equal(barred.follow({ x: 5, y: 300 }, true).x, 5, 'where the pointer cannot be put it just goes on');
});

test('Selecting says that only places and selection changed, so shapes are not looked through again', () => {
  const doc = createDefaultScene();
  const ctx = { doc };
  const id = doc.objects[0].id;
  run(ctx, 'object.select_set', { id });
  assert.ok(doc._placesFrom != null);
  run(ctx, 'mesh.primitive_cube_add');
  assert.ok(doc._placesFrom == null || doc._placesFrom >= doc._rev, `${doc._placesFrom} of ${doc._rev}`);
});

test('Select all, none and invert change only what can be seen and selected; a hidden object keeps its selection', () => {
  const doc = createDefaultScene();
  const ctx = { doc };
  const [cube, light, camera] = doc.objects;
  run(ctx, 'object.select_all', { action: 'SELECT' });
  assert.deepEqual(doc.selected, [cube.id, light.id, camera.id]);
  light.hide = true;
  run(ctx, 'object.select_all', { action: 'DESELECT' });
  assert.deepEqual(doc.selected, [light.id], 'the hidden one stays selected');
  run(ctx, 'object.select_all', { action: 'INVERT' });
  assert.deepEqual(doc.selected, [light.id, cube.id, camera.id], 'invert turns over only the seen ones');
  run(ctx, 'object.select_all', { action: 'INVERT' });
  assert.deepEqual(doc.selected, [light.id]);
  light.hide = false;
  run(ctx, 'object.select_all', { action: 'SELECT' });
  assert.deepEqual(doc.selected, [light.id, cube.id, camera.id], 'nothing twice, order kept');
  camera.hide = true;
  run(ctx, 'object.select_set', { id: '' });
  assert.deepEqual(doc.selected, [camera.id], 'a click on nothing leaves the hidden one too');
});

test('Selecting is a light undo step: undo and redo across select, move, select, delete give back every state exactly', () => {
  const doc = createDefaultScene();
  // The default scene starts with the cube selected: nothing is, so that selecting it is a change. Select All leaves the camera, which cannot be
  // clicked, so that the delete leaves something to select afterwards.
  doc.selected = [];
  doc.activeId = null;
  const [cube, light, camera] = doc.objects;
  camera.hideSelect = true;
  const history = new History();
  const ctx = { doc, history };
  history.reset(doc);
  const states = [serialize(doc)];
  const step = (id, props) => { run(ctx, id, props); states.push(serialize(ctx.doc)); };
  step('object.select_set', { id: cube.id });
  assert.equal(history.current.text, history.undoStack.at(-1).text, 'a selection keeps the text it had');
  step('transform.translate', { value: [1, 2, 3] });
  step('object.select_set', { id: light.id, extend: true });
  run(ctx, 'object.select_all', { action: 'SELECT' });
  states[states.length - 1] = serialize(ctx.doc);
  step('object.delete');
  step('object.select_set', { id: camera.id });
  assert.equal(states.length, 6);
  const same = (text, i, how) => assert.deepEqual(JSON.parse(text), JSON.parse(states[i]), `${how} to state ${i}`);
  for (let i = states.length - 2; i >= 0; i--) { assert.ok(history.back()); same(serialize(ctx.doc = history.document()), i, 'undo'); same(history.textNow(), i, 'undo text'); }
  assert.equal(history.back(), false);
  for (let i = 1; i < states.length; i++) { same(history.redo(), i, 'redo'); ctx.doc = history.document(); same(serialize(ctx.doc), i, 'redo document'); }
  // Back to the move, then another selection: a new branch made from there.
  history.go(2);
  ctx.doc = history.document();
  run(ctx, 'object.select_set', { id: camera.id });
  assert.deepEqual(ctx.doc.selected, [camera.id]);
  assert.equal(history.canRedo, false);
  assert.ok(history.back());
  same(serialize(history.document()), 2, 'undo of the branch');
  // An edit that was no step of its own (the frame) is not lost by the next selection.
  ctx.doc = history.document();
  ctx.doc.frame = 17;
  touch(ctx);
  const before = history.current.text;
  run(ctx, 'object.select_set', { id: cube.id });
  assert.notEqual(history.current.text, before, 'a full step when more than the selection changed');
  run(ctx, 'transform.translate', { value: [0, 0, 1] });
  history.back();
  const back = history.document();
  assert.equal(back.frame, 17);
  assert.deepEqual([back.selected, back.activeId], [[cube.id], cube.id]);
});
