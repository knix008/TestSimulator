// The quick part of the 3D view's context menu: what it says is selected, what it asks the AI, and the operators it runs on everything selected.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { aiRequests, kindName, selectionOf, selectionTitle, selectionWords } from '../../src/ai/requests.js';
import { addObject, createDefaultScene, defaultLight, defaultMaterial } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { getOp, run } from '../../src/core/ops.js';

const scene = () => {
  const doc = createDefaultScene();
  const [cube, light, camera] = doc.objects;
  return { doc, cube, light, camera };
};
const ids = (list) => list.map((r) => r.id);

describe('selection menu: what it says and asks', () => {
  test('the head names the one selected thing and its kind, or how many there are', () => {
    const { doc, cube, light } = scene();
    doc.selected = []; doc.activeId = null;
    assert.equal(selectionTitle(doc), 'Nothing selected');
    assert.equal(selectionTitle(doc, true), '선택한 것 없음');
    doc.selected = [cube.id]; doc.activeId = cube.id;
    assert.equal(selectionTitle(doc), 'Cube · Mesh');
    assert.equal(selectionTitle(doc, true), 'Cube · 메시');
    doc.selected = [cube.id, light.id]; doc.activeId = light.id;
    assert.equal(selectionTitle(doc), '2 objects · Light', 'the active one is named');
    assert.deepEqual(selectionOf(doc).map((o) => o.name), ['Light', 'Cube'], 'active first');
    assert.equal(kindName('GPENCIL'), 'drawing');
    assert.equal(kindName('SOMETHING_NEW'), 'something_new', 'an unknown kind is still named');
  });
  test('the AI is told the names exactly, quoted, with their kinds, and how many more there are', () => {
    const { doc, cube, light, camera } = scene();
    doc.selected = [cube.id]; doc.activeId = cube.id;
    assert.equal(selectionWords(doc), '"Cube" (mesh)');
    doc.selected = [cube.id, light.id, camera.id];
    assert.equal(selectionWords(doc), '"Cube" (mesh), "Light" (light) and "Camera" (camera)');
    assert.equal(selectionWords(doc, 2), '"Cube" (mesh) and "Light" (light) and 1 more selected object');
    doc.selected = [];
    assert.equal(selectionWords(doc), '');
  });
  test('the requests fit what is selected: the scene, a mesh, a light, a camera, several, edit mode', () => {
    const { doc, cube, light, camera } = scene();
    doc.selected = []; doc.activeId = null;
    assert.deepEqual(ids(aiRequests(doc)), ['scene-explain', 'scene-stage', 'scene-ground', 'scene-make']);
    doc.selected = [cube.id]; doc.activeId = cube.id;
    assert.deepEqual(ids(aiRequests(doc)), ['explain', 'material', 'detail', 'variations', 'animate', 'ask']);
    doc.selected = [light.id]; doc.activeId = light.id;
    assert.deepEqual(ids(aiRequests(doc)), ['explain', 'light-mood', 'animate', 'ask']);
    doc.selected = [camera.id]; doc.activeId = camera.id;
    assert.deepEqual(ids(aiRequests(doc)), ['explain', 'camera-frame', 'animate', 'ask']);
    doc.selected = [cube.id, light.id]; doc.activeId = cube.id;
    assert.ok(ids(aiRequests(doc)).includes('arrange'), 'several are arranged');
    doc.selected = [cube.id]; doc.mode = 'EDIT';
    assert.deepEqual(ids(aiRequests(doc)), ['edit-explain', 'edit-detail', 'edit-ask']);
  });
  test('a request names the selection and the frame range; questions say not to change anything; "..." ones are only written', () => {
    const { doc, cube } = scene();
    doc.selected = [cube.id]; doc.activeId = cube.id; doc.frameStart = 1; doc.frameEnd = 48;
    const by = Object.fromEntries(aiRequests(doc).map((r) => [r.id, r]));
    assert.match(by.material.text, /"Cube" \(mesh\)/);
    assert.match(by.animate.text, /frame 1 to 48/);
    assert.equal(by.explain.question, true);
    assert.match(by.explain.text, /Do not change anything/);
    assert.equal(by.ask.send, false);
    assert.match(by.ask.label[0], /\.\.\.$/);
    for (const r of aiRequests(doc)) assert.equal(r.send, !r.label[0].endsWith('...'), `${r.id}: only the open ones wait for words`);
  });
  test('in Korean the requests are Korean, and particles follow 오브젝트 rather than the names', () => {
    const { doc, cube } = scene();
    doc.selected = [cube.id]; doc.activeId = cube.id;
    const list = aiRequests(doc, true);
    for (const r of list) assert.match(r.text, /[가-힣]/, `${r.id} is Korean`);
    const explain = list.find((r) => r.id === 'explain');
    assert.match(explain.text, /^선택한 오브젝트\("Cube" \(mesh\)\)는 /);
    assert.ok(list.every((r) => !/\)\)[은을이]/.test(r.text)), 'no particle that only fits a final consonant');
  });
});

describe('selection menu: operators on everything selected', () => {
  test('a material goes to every selected object that has slots, as one step that undo takes back', () => {
    const { doc, cube, light } = scene();
    const other = addObject(doc, { type: 'MESH', name: 'Bare', data: cubeMesh(1) });
    const red = { ...defaultMaterial('Red'), baseColor: [1, 0, 0] };
    doc.materials.push(red);
    doc.selected = [cube.id, other.id, light.id]; doc.activeId = cube.id;
    const history = new History();
    history.reset(doc);
    const ctx = { doc, history };
    assert.equal(run(ctx, 'object.material_assign_selected', { material: red.id }), 'FINISHED');
    assert.deepEqual(cube.materials, [red.id], 'the slot it had');
    assert.deepEqual(other.materials, [red.id], 'a slot made');
    assert.deepEqual(light.materials, [], 'a light has none');
    assert.equal(history.undoStack.length, 1);
    assert.equal(run(ctx, 'object.material_assign_selected', { material: 'no such material' }), 'CANCELLED');
    doc.selected = [light.id];
    assert.equal(getOp('object.material_assign_selected').poll(ctx), false, 'nothing selected takes one');
  });
  test('the type and power of every selected light change; other objects are left alone', () => {
    const { doc, cube, light } = scene();
    const second = addObject(doc, { type: 'LIGHT', name: 'Second', data: { ...defaultLight('SPOT'), energy: 10 } });
    light.data.energy = 100;
    doc.selected = [cube.id, light.id, second.id]; doc.activeId = light.id;
    const ctx = { doc };
    run(ctx, 'object.light_type_set', { type: 'AREA' });
    assert.deepEqual([light.data.kind, second.data.kind], ['AREA', 'AREA']);
    assert.equal(run(ctx, 'object.light_type_set', { type: 'AREA' }), 'CANCELLED', 'no step when nothing changes');
    run(ctx, 'object.light_power_scale', { factor: 0.5 });
    assert.deepEqual([light.data.energy, second.data.energy], [50, 5]);
    assert.equal(cube.data.kind, undefined);
    doc.selected = [cube.id];
    assert.equal(getOp('object.light_type_set').poll(ctx), false);
    assert.equal(getOp('object.light_power_scale').poll(ctx), false);
    doc.selected = [light.id]; doc.mode = 'EDIT';
    assert.equal(getOp('object.light_power_scale').poll(ctx), false, 'only in object mode');
  });
});
