// The mouse table: presets, the user's own cells, what a press means, the hints, lasso geometry.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createDefaultScene, worldPosition } from '../../src/core/doc.js';
import { orbitCenter } from '../../src/core/orbit.js';
import { run } from '../../src/core/ops.js';
import {
  BUTTONS, MODIFIERS, MOUSE_PRESETS, actionsFor, applyControlStyle, applyMousePreset, bindingKey, bindingsOf, clickRole, combine, controlStyle, createAxisLock, dragAction,
  emptyDragAction, flatAction, insideLasso, migrateMouse, mouseHints, nearAxisView, objectDragAction, option, setBinding, setSelectButton, toolDragAction, wheelAction,
} from '../../src/core/mouse.js';

const ev = (button, mods = '') => ({ button, shiftKey: mods.includes('S'), ctrlKey: mods.includes('C'), altKey: mods.includes('A'), deltaY: 120, deltaMode: 0 });
const settings = (preset = 'standard') => { const s = {}; applyMousePreset(s, preset); return s; };

describe('mouse table', () => {
  test('every preset fills every cell with an action that button can do, and has names and a tip in both languages', () => {
    for (const [id, p] of Object.entries(MOUSE_PRESETS)) {
      for (const b of BUTTONS) for (const m of MODIFIERS) assert.ok(actionsFor(b)[p.bindings[bindingKey(b, m)]], `${id} ${m}+${b}`);
      assert.ok(p.en && p.ko && p.tipEn && p.tipKo, id);
    }
  });
  test('with every preset the view can be turned, moved and zoomed, and things can be selected by a drag', () => {
    for (const id of Object.keys(MOUSE_PRESETS)) {
      const values = Object.values(bindingsOf(settings(id)));
      for (const need of ['orbit', 'zoom', 'select']) assert.ok(values.includes(need), `${id}: ${need}`);
      assert.ok(values.some((v) => v.startsWith('pan')), `${id}: pan`);
    }
  });
  test('standard: right drag orbits, Shift pans, Ctrl zooms; Blender: the right button is left to the menu', () => {
    const s = settings();
    assert.deepEqual([ev(2), ev(2, 'S'), ev(2, 'C'), ev(1), ev(0), ev(0, 'S'), ev(0, 'C')].map((e) => dragAction(s, e)), ['orbit', 'pan', 'zoom', 'orbit', 'select', 'select-add', 'select-sub']);
    const b = settings('classic');
    assert.equal(dragAction(b, ev(2)), 'none');
    assert.equal(dragAction(b, ev(1)), 'orbit');
  });
  test('Alt + left stands in for the middle button, with Shift and Ctrl as well', () => {
    const s = settings();
    assert.deepEqual([ev(0, 'A'), ev(0, 'AS'), ev(0, 'AC')].map((e) => dragAction(s, e)), ['orbit', 'pan', 'zoom']);
  });
  test('a left drag on nothing turns the view, with Ctrl moves it; Shift, a table of one\'s own and other modes still select', () => {
    const at = (s, mods = '', mode = 'OBJECT', button = 0) => emptyDragAction(s, ev(button, mods), mode);
    assert.deepEqual([at({}), at({}, 'C'), at({}, 'S'), at({}, 'A'), at({}, '', 'EDIT'), at({}, '', 'OBJECT', 2)], ['orbit', 'pan', null, null, null, null]);
    assert.deepEqual([at({ emptyDrag: 'all' }, '', 'EDIT'), at({ emptyDrag: 'all' }, 'C', 'POSE'), at({ emptyDrag: 'select' }), at({ selectShape: 'lasso' })], ['orbit', 'pan', null, null]);
    const own = settings();
    setBinding(own, 'LEFT', '', 'lasso');
    assert.equal(at(own), null);
  });
  test('control styles: MyCAD\'s way by default; Blender\'s sets everything at once; one changed option is neither; and back again', () => {
    assert.equal(controlStyle({}), 'direct');
    assert.equal(controlStyle(migrateMouse({})), 'direct');
    const s = { language: 'ko', orbitSpeed: 150, orbitAround: 'pointer' };
    assert.equal(controlStyle(s), 'custom');
    applyControlStyle(s, 'blender');
    assert.equal(controlStyle(s), 'blender');
    // The left button selects, on nothing and on an object alike; the middle one is for the view; the right one for the menu.
    assert.deepEqual([ev(0), ev(0, 'S'), ev(0, 'C'), ev(0, 'A'), ev(1), ev(1, 'S'), ev(1, 'C'), ev(1, 'A'), ev(2), ev(2, 'C')].map((e) => dragAction(s, e)), ['select', 'select-add', 'select-sub', 'none', 'orbit', 'pan', 'zoom', 'axis', 'none', 'lasso']);
    assert.deepEqual([emptyDragAction(s, ev(0), 'OBJECT'), objectDragAction(s, ev(0), 'OBJECT')], [null, null]);
    assert.deepEqual(['orbitAround', 'orbitStyle', 'zoomToPointer', 'autoPersp', 'shiftRightCursor'].map((k) => option(s, k)), ['view', 'turntable', false, true, true]);
    s.orbitAround = 'selection';
    assert.equal(controlStyle(s), 'custom');
    applyControlStyle(s, 'direct');
    assert.equal(controlStyle(s), 'direct');
    assert.deepEqual([emptyDragAction(s, ev(0), 'OBJECT'), objectDragAction(s, ev(0), 'OBJECT'), objectDragAction(s, ev(0, 'C'), 'OBJECT'), option(s, 'orbitAround')], ['orbit', 'move', 'rotate', 'selection']);
    assert.deepEqual([s.language, s.orbitSpeed], ['ko', 150], 'speeds and the rest stay');
  });
  test('the Move, Rotate and Scale tools work from anywhere in the Blender style only, and with no key held', () => {
    const s = {};
    assert.equal(toolDragAction(s, ev(0), 'move'), null);
    applyControlStyle(s, 'blender');
    assert.deepEqual(['move', 'rotate', 'scale', 'select', 'cursor'].map((x) => toolDragAction(s, ev(0), x)), ['G', 'R', 'S', null, null]);
    assert.deepEqual([ev(0, 'S'), ev(0, 'C'), ev(0, 'A'), ev(1)].map((e) => toolDragAction(s, e, 'move')), [null, null, null, null]);
  });
  test('a held turn stays on straight and diagonal views within 15 degrees, and keeps the turns made before', () => {
    assert.deepEqual(nearAxisView(4, -6), { yaw: 0, pitch: 0 });
    assert.deepEqual(nearAxisView(364, 3), { yaw: 360, pitch: 0 });
    assert.deepEqual(nearAxisView(-88, 5), { yaw: -90, pitch: 0 });
    assert.deepEqual(nearAxisView(33, 83), { yaw: 0, pitch: 90 });
    assert.deepEqual(nearAxisView(2, 47), { yaw: 0, pitch: 45 });
    const corner = nearAxisView(43, 33);
    assert.equal(corner.yaw, 45);
    assert.ok(Math.abs(corner.pitch - 35.264) < 0.001);
    assert.equal(nearAxisView(20, 22), null, 'too far from all');
  });
  test('the axis lock goes the way the drag first goes, loses nothing, and starts afresh', () => {
    const lock = createAxisLock(4);
    assert.deepEqual(lock(3, 2, false), [3, 2]);
    assert.deepEqual([lock(2, 1, true), lock(3, 1, true), lock(1, 9, true)], [[0, 0], [5, 0], [1, 0]]);
    assert.deepEqual(lock(1, 9, false), [1, 9]);
    assert.deepEqual(lock(1, -9, true), [0, -9]);
  });
  test('changing a cell makes the table the user\'s own; changing it back makes it the preset again', () => {
    const s = settings();
    setBinding(s, 'MIDDLE', '', 'pan');
    assert.equal(s.mousePreset, 'custom');
    assert.equal(dragAction(s, ev(1)), 'pan');
    assert.equal(dragAction(s, ev(2)), 'orbit', 'the other cells stay');
    setBinding(s, 'MIDDLE', '', 'orbit');
    assert.equal(s.mousePreset, 'standard');
    assert.equal(s.mouseBindings, null);
    assert.equal(setBinding(s, 'MIDDLE', '', 'explode'), false);
  });
  test('the old switches become a table once', () => {
    const a = migrateMouse({ rightDragNav: false });
    assert.equal(a.mousePreset, 'classic');
    const b = migrateMouse({ leftDrag: 'orbit', emulate3: false });
    assert.equal(b.mousePreset, 'custom');
    assert.equal(dragAction(b, ev(0)), 'orbit');
    assert.equal(dragAction(b, ev(0, 'A')), 'none');
    assert.ok(!('leftDrag' in b) && !('emulate3' in b));
    const c = migrateMouse({ mousePreset: 'cad', leftDrag: 'orbit' });
    assert.equal(c.mousePreset, 'cad', 'never twice');
  });
  test('clicks: the select button selects, the other opens the menu or places the cursor', () => {
    const s = settings();
    assert.deepEqual([ev(0), ev(2), ev(2, 'S')].map((e) => clickRole(s, e)), ['select', 'menu', 'cursor']);
    setSelectButton(s, 'right');
    assert.deepEqual([ev(0), ev(2)].map((e) => clickRole(s, e)), ['cursor', 'select']);
    s.selectButton = 'left';
    s.shiftRightCursor = false;
    assert.equal(clickRole(s, ev(2, 'S')), 'menu');
  });
  test('the wheel follows its row, and a pinch always zooms', () => {
    const s = settings('touchpad');
    assert.deepEqual([ev(0), ev(0, 'S'), ev(0, 'C')].map((e) => wheelAction(s, e)), ['orbit', 'pan', 'zoom']);
    setBinding(s, 'WHEEL', 'CTRL', 'none');
    assert.equal(wheelAction(s, { ctrlKey: true, deltaY: 2.5, deltaMode: 0 }), 'zoom');
  });
  test('flat editors move with whatever turns the 3D view, and always with the middle button', () => {
    const s = settings();
    assert.deepEqual([ev(1), ev(0, 'A'), ev(2), ev(0), ev(1, 'C')].map((e) => flatAction(s, e)), ['pan', 'pan', 'pan', null, 'zoom']);
    setBinding(s, 'MIDDLE', '', 'none');
    assert.equal(flatAction(s, ev(1)), 'pan');
    assert.equal(flatAction(settings('classic'), ev(2)), null, 'the menu keeps the right button');
  });
  test('the hints say what the table does', () => {
    const find = (s, role) => { const g = mouseHints(s).find((x) => x.role === role); return g && [g.modifier, g.button].filter(Boolean).join('+'); };
    assert.deepEqual(['select', 'orbit', 'pan', 'menu'].map((r) => find(settings(), r)), ['LEFT', 'RIGHT', 'Shift+RIGHT', 'RIGHT']);
    assert.deepEqual(['orbit', 'pan'].map((r) => find(settings('classic'), r)), ['MIDDLE', 'Shift+MIDDLE']);
    assert.deepEqual(['orbit', 'pan'].map((r) => find(settings('cad'), r)), ['Shift+MIDDLE', 'MIDDLE']);
    assert.equal(find(settings('rightselect'), 'select'), 'RIGHT');
    assert.equal(find(settings('rightselect'), 'menu'), undefined);
  });
  test('a lasso holds what it goes round; selections are set, added to and taken from', () => {
    const l = [[0, 0], [10, 0], [10, 10], [5, 5], [0, 10]];
    assert.ok(insideLasso(l, 2, 5));
    assert.ok(!insideLasso(l, 5, 8), 'the notch is outside');
    assert.ok(!insideLasso(l, 20, 5));
    assert.deepEqual(combine([1, 2], [2, 3], 'set'), [2, 3]);
    assert.deepEqual(combine([1, 2], [2, 3], 'add'), [1, 2, 3]);
    assert.deepEqual(combine([1, 2], [2, 3], 'sub'), [1]);
  });
});

test('Turning goes round the selection unless Preferences say otherwise, and round nothing when nothing seen is selected', () => {
  assert.equal(option({}, 'orbitAround'), 'selection');
  for (const other of ['view', 'pointer']) assert.equal(option({ orbitAround: other }, 'orbitAround'), other);
  const doc = createDefaultScene();
  const ctx = { doc };
  const cube = doc.objects.find((o) => o.type === 'MESH');
  const light = doc.objects.find((o) => o.type === 'LIGHT');
  cube.location = [4, 0, 2];
  doc.selected = [cube.id]; doc.activeId = cube.id;
  assert.deepEqual(orbitCenter(doc), [4, 0, 2]);
  doc.selected = [cube.id, light.id];
  const l = worldPosition(doc, light);
  orbitCenter(doc).forEach((c, i) => assert.ok(Math.abs(c - ([4, 0, 2][i] + l[i]) / 2) < 1e-9));
  light.hide = true;
  assert.deepEqual(orbitCenter(doc), [4, 0, 2], 'what is hidden does not count');
  doc.selected = [];
  assert.equal(orbitCenter(doc), null);
  // In Edit Mode it is what is selected of the mesh, and nothing there means the middle of the view.
  doc.selected = [cube.id];
  doc.mode = 'EDIT';
  cube.data.selV = [0];
  orbitCenter(doc).forEach((c, i) => assert.ok(Math.abs(c - ([4, 0, 2][i] + cube.data.verts[0][i])) < 1e-9));
  cube.data.selV = [];
  assert.equal(orbitCenter(doc), null);
  // Bones: the selected one, posed or not.
  doc.mode = 'OBJECT';
  run(ctx, 'object.armature_add');
  const rig = doc.objects.find((o) => o.type === 'ARMATURE');
  for (const mode of ['POSE', 'EDIT']) {
    doc.mode = mode;
    for (const b of rig.data.bones) { delete b.selHead; delete b.selTail; b.sel = true; }
    assert.ok(orbitCenter(doc)?.every(Number.isFinite), mode);
    for (const b of rig.data.bones) b.sel = false;
    assert.equal(orbitCenter(doc), null, mode);
  }
});

test('A left drag on an object moves it, with Ctrl turns it, in Object Mode and where the table leaves the left button to selecting', () => {
  const keys = (more = {}) => ({ button: 0, altKey: false, ctrlKey: false, shiftKey: false, ...more });
  const s = settings();
  assert.equal(objectDragAction(s, keys(), 'OBJECT'), 'move');
  assert.equal(objectDragAction(s, keys({ ctrlKey: true }), 'OBJECT'), 'rotate');
  assert.equal(objectDragAction(s, keys({ shiftKey: true }), 'OBJECT'), 'move');
  for (const more of [{ shiftKey: true, ctrlKey: true }, { altKey: true }, { button: 2 }]) assert.equal(objectDragAction(s, keys(more), 'OBJECT'), null);
  assert.equal(objectDragAction(s, keys(), 'EDIT'), null);
  assert.equal(objectDragAction({ ...s, objectDrag: 'select' }, keys(), 'OBJECT'), null);
  assert.equal(objectDragAction({ ...s, selectShape: 'lasso' }, keys(), 'OBJECT'), null);
  setBinding(s, 'LEFT', '', 'orbit');
  assert.equal(objectDragAction(s, keys(), 'OBJECT'), null);
});
