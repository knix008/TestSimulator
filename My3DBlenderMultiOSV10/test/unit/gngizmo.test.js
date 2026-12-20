// Gizmos of geometry nodes: which handles they show, what a drag makes of a value, and where that value is written.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addObject, createDocument, evaluatedMesh } from '../../src/core/doc.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { createModifier } from '../../src/core/modifiers.js';
import { createNode, nodeSockets } from '../../src/core/nodes.js';
import { idOf, syncZones } from '../../src/core/gn/index.js';
import { lastRun } from '../../src/core/gn/scene.js';
import { angleAbout, dragAmount, gizmoEdits, gizmoGoal, gizmoHandles, gizmoShown, gizmoValue, nearestAlong } from '../../src/core/gn/gizmos.js';
import { eulerOfQuat, IDENTITY, matOf, matParts, quatOfAxis } from '../../src/core/gn/types.js';

const near = (got, want, by = 1e-9, what = '') => { assert.equal([got].flat().length, [want].flat().length); [got].flat().forEach((x, k) => assert.ok(Math.abs(x - [want].flat()[k]) <= by, `${what} ${got} for ${want}`)); };
const turn = (axis, a) => quatOfAxis(axis, a);

/** A modifier with a height (linear, half of it), an angle (dial), a place (transform) and a value of the tree's own (linear, pinned when told). */
function stage({ pinned = false, after = null } = {}) {
  const doc = createDocument(); const obj = addObject(doc, { type: 'MESH', name: 'G', data: cubeMesh(1), materials: [], location: [0, 0, 0] });
  const mod = createModifier('NODES'); const inn = createNode('GROUP_INPUT', 0, 0); const out = createNode('GROUP_OUTPUT', 900, 0);
  const geometry = { name: 'Geometry', type: 'GEOMETRY' };
  const g = { kind: 'GEOMETRY', engine: 2, interface: { inputs: [geometry, { name: 'Height', type: 'VALUE', def: 2 }, { name: 'Angle', type: 'VALUE', def: 0.2 }, { name: 'Where', type: 'VECTOR', def: [0, 0, 0] }], outputs: [geometry] }, nodes: [inn, out], links: [] };
  inn.sockets = structuredClone(g.interface.inputs); out.sockets = [geometry];
  const add = (type, values) => { const n = createNode(type, 0, 0, values); g.nodes.push(n); return n; };
  const link = (a, o, b, i) => g.links.push({ from: a.id, out: o, to: b.id, in: i });
  const gizmo = (kind, values) => add(idOf.get(`GeometryNodeGizmo${kind}`), values);
  const half = add('MATH', { operation: 'MULTIPLY', B: 0.5 }); link(inn, 'Height', half, 'A');
  const linear = gizmo('Linear', { Direction: [0, 0, 1] }); link(half, 'Value', linear, 'Value');
  const dial = gizmo('Dial', { Up: [0, 0, 1] }); link(inn, 'Angle', dial, 'Value');
  const put = add('COMBINE_TRANSFORM', {}); link(inn, 'Where', put, 'Translation'); const whole = gizmo('Transform', {}); link(put, 'Transform', whole, 'Value');
  const own = add('VALUE', { value: 0.5 }); const pin = gizmo('Linear', { Direction: [1, 0, 0], pinned }); link(own, 'Value', pin, 'Value');
  let end = [inn, 'Geometry'];
  if (after) { const join = add('JOIN_GEOMETRY'); link(inn, 'Geometry', join, 'Geometry'); link(linear, nodeSockets(linear).outputs[0].name, join, 'Geometry'); const move = add('TRANSFORM_GEOMETRY', { Translation: after }); link(join, 'Geometry', move, 'Geometry'); end = [move, 'Geometry']; }
  link(end[0], end[1], out, 'Geometry'); mod.graph = syncZones(g); obj.modifiers.push(mod);
  const run = () => { evaluatedMesh(doc, obj); return lastRun(mod).gizmos; };
  return { doc, obj, mod, run, ids: { linear: linear.id, dial: dial.id, whole: whole.id, pin: pin.id, own } };
}
const of = (list, id) => list.find((g) => g.node === id);

test('gizmo nodes give their value, and where a drag writes it: back through a sum, to the modifier or the node', () => {
  const { run, ids } = stage(); const all = run();
  near(of(all, ids.linear).value, 1); near(of(all, ids.dial).value, 0.2);
  assert.deepEqual(gizmoEdits(of(all, ids.linear).target, 1.5).map((e) => [e.input, e.value]), [['Height', 3]]);
  assert.deepEqual(gizmoEdits(of(all, ids.dial).target, 0.7).map((e) => [e.input, e.value]), [['Angle', 0.7]]);
  const moved = gizmoEdits(of(all, ids.whole).target, matOf([1, 2, 3], [1, 0, 0, 0], [1, 1, 1])).find((e) => e.input === 'Where'); near(moved.value, [1, 2, 3], 1e-6);
  const [to] = gizmoEdits(of(all, ids.pin).target, 0.75); assert.equal(to.node.id, ids.own.id); assert.equal(to.value, 0.75);
});
test('the active modifier shows what leads to its inputs; a pinned or picked node shows its own', () => {
  const { run, mod, ids } = stage(); const all = run(); const shown = (how) => all.filter((g) => gizmoShown(g, mod, how)).map((g) => g.node);
  assert.deepEqual(shown({ active: true }).sort(), [ids.linear, ids.dial, ids.whole].sort()); assert.deepEqual(shown({}), []);
  assert.deepEqual(shown({ picked: new Set([ids.own.id]) }), [ids.pin]); assert.equal(gizmoGoal(of(all, ids.pin), mod), 'NODE');
  const held = stage({ pinned: true }); assert.deepEqual(held.run().filter((g) => gizmoShown(g, held.mod)).map((g) => g.node), [held.ids.pin]);
  mod.inputs = { Height: { attribute: 'h' } }; assert.equal(gizmoGoal(of(all, ids.linear), mod), null);
});
test('a gizmo joined to geometry moves with it', () => {
  const { run, ids } = stage({ after: [3, 0, 1] }); const [arrow] = gizmoHandles(of(run(), ids.linear)); near(arrow.origin, [3, 0, 1], 1e-6); near(arrow.dir, [0, 0, 1], 1e-6);
});
test('handles lie in the world: lengths follow the scale, rings stay at right angles', () => {
  const world = matOf([1, 0, 0], turn([0, 0, 1], Math.PI / 2), [2, 1, 1]);
  const [arrow] = gizmoHandles({ kind: 'LINEAR', value: 1, position: [1, 0, 0], direction: [5, 0, 0], style: 'BOX', color: 'PRIMARY' }, world);
  near(arrow.origin, [1, 2, 0]); near(arrow.dir, [0, 1, 0]); near(arrow.per, 2); assert.equal(arrow.shape, 'BOX');
  near(gizmoValue({ value: 1 }, arrow, 3), 2.5, 1e-9, 'three in the world are one and a half there');
  const [dial] = gizmoHandles({ kind: 'DIAL', value: 0, position: [0, 0, 0], up: [1, 1, 0], radius: 1 }, matOf([0, 0, 0], [1, 0, 0, 0], [2, 1, 1]));
  near(dial.dir, [1 / Math.sqrt(5), 2 / Math.sqrt(5), 0]); near(gizmoValue({ value: 0.5 }, dial, 0.25), 0.75);
  assert.deepEqual(gizmoHandles({ kind: 'LINEAR', value: 0, position: [0, 0, 0], direction: [0, 0, 0] }), []);
});
test('the transform gizmo moves, turns and scales along its own axes, by the parts that are on', () => {
  const g = { kind: 'TRANSFORM', value: matOf([0, 0, 0], [1, 0, 0, 0], [1, 2, 1]), position: [0, 0, 0], rotation: turn([0, 0, 1], Math.PI / 2), use: { use_translation_z: false, use_scale_x: false, use_scale_y: false, use_scale_z: false } };
  const all = gizmoHandles(g, IDENTITY); assert.deepEqual(all.map((h) => `${h.part}${h.axis}`).sort(), ['ROTATE0', 'ROTATE1', 'ROTATE2', 'TRANSLATE0', 'TRANSLATE1']);
  const part = (what, axis) => all.find((h) => h.part === what && h.axis === axis);
  near(matParts(gizmoValue(g, part('TRANSLATE', 0), 2)).t, [0, 2, 0]);
  near(eulerOfQuat(matParts(gizmoValue(g, part('ROTATE', 2), 0.3)).q), [0, 0, 0.3], 1e-6);
  const free = { ...g, use: {} }; const grow = gizmoHandles(free).find((h) => h.part === 'SCALE' && h.axis === 0); near(matParts(gizmoValue(free, grow, 3)).s, [1, 6, 1], 1e-6, 'the axis it points along');
});
test('a ray gives the place along an arrow and the angle on a ring', () => {
  near(nearestAlong([0, 0, 0], [0, 0, 1], [5, 0, 2], [-1, 0, 0]), 2); near(nearestAlong([0, 0, 1], [0, 0, 1], [5, 1, 2], [-3, 0, 0]), 1);
  assert.equal(nearestAlong([0, 0, 0], [0, 0, 1], [0, 0, 9], [0, 0, -1]), null);
  const at = (a) => angleAbout([0, 0, 0], [0, 0, 1], [Math.cos(a), Math.sin(a), 5], [0, 0, -1]); near(at(0.9) - at(0.4), 0.5);
  assert.equal(angleAbout([0, 0, 0], [0, 0, 1], [5, 0, 0], [-1, 0, 0]), null);
});

test('Ctrl keeps a drag to whole steps, Shift to finer ones, and a factor never reaches nothing', () => {
  const arrow = { shape: 'ARROW', part: null, per: 2 }; const dial = { shape: 'DIAL', part: 'ROTATE', per: 1 }; const box = { shape: 'BOX', part: 'SCALE', per: 1 }; const deg = Math.PI / 180;
  near(dragAmount(arrow, 1.23456, 1), 1.23456); near(dragAmount(arrow, 1.23456, 1, { ctrl: true }) / 2, 0.6, 1e-9, 'tenths of its own unit'); near(dragAmount(arrow, 1.23456, 1, { ctrl: true, shift: true }) / 2, 0.62);
  near(dragAmount(dial, 23 * deg, 1, { ctrl: true }) / deg, 25); near(dragAmount(dial, 23.4 * deg, 1, { ctrl: true, shift: true }) / deg, 23); near(dragAmount(dial, -23 * deg, 1, { ctrl: true }) / deg, -25);
  near(dragAmount(box, 30, 60), 1.5); near(dragAmount(box, 33, 60, { ctrl: true }), 1.6, 1e-9); near(dragAmount(box, -90, 60), 0.001); near(dragAmount(box, -60, 60, { ctrl: true }), 0.001);
});
