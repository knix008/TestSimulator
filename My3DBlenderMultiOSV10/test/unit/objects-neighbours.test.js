// Operators on objects whose rules live with drawings and node trees: pieces of a dash, caches of simulations, presets of a drawing's material.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addObject, createDocument, evaluatedMesh, setFrame } from '../../src/core/doc.js';
import { addZone } from '../../src/core/gn/items.js';
import { newSegment } from '../../src/core/gpencilmods.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { createModifier } from '../../src/core/modifiers.js';
import { createNode } from '../../src/core/nodes.js';
import { run } from '../../src/core/ops.js';

const ctxOf = (doc) => ({ doc, history: { push() {}, amend() {} }, undo() {}, notify() {} });

for (const [type, id] of [['DASH', 'dash'], ['TIME', 'time']]) {
  test(`Pieces of a ${id} modifier are added after the active one, moved and removed, the active one staying where it stays there`, () => {
    const doc = createDocument();
    const ctx = ctxOf(doc);
    run(ctx, 'object.grease_pencil_add', { type: 'STROKE' });
    const mod = { type, full: true, name: 'D', segments: [newSegment(type, { name: 'a' })], activeSegment: 0 };
    doc.objects.find((o) => o.id === doc.activeId).data.modifiers = [mod];
    const op = (what, props = {}) => { const r = run(ctx, `object.grease_pencil_${id}_modifier_segment_${what}`, { modifier: 'D', ...props }); return [r === 'CANCELLED' ? r : 'FINISHED', mod.segments.length, mod.activeSegment]; };
    assert.deepEqual([1, 2, 3].map(() => op('add')), [['FINISHED', 2, 1], ['FINISHED', 3, 2], ['FINISHED', 4, 3]]);
    mod.segments.forEach((s, i) => { s.name = 'abcd'[i]; });
    mod.activeSegment = 1;
    assert.deepEqual(op('add'), ['FINISHED', 5, 2]);
    assert.deepEqual(mod.segments.map((s) => s.name).filter((n) => n.length === 1), ['a', 'b', 'c', 'd']);
    assert.ok(mod.segments[2].name.length > 1);
    mod.segments[2].name = 'n';
    const names = () => mod.segments.map((s) => s.name).join('');
    assert.deepEqual([op('move', { type: 'UP' }), names()], [['FINISHED', 5, 1], 'anbcd']);
    mod.activeSegment = 0;
    assert.equal(op('move', { type: 'UP' })[0], 'CANCELLED');
    assert.deepEqual([op('move', { type: 'DOWN' }), names()], [['FINISHED', 5, 1], 'nabcd']);
    assert.deepEqual([op('remove', { index: 0 }), names()], [['FINISHED', 4, 1], 'abcd']);
    assert.deepEqual(op('remove', { index: 3 }), ['FINISHED', 3, 1]);
    mod.activeSegment = 2;
    assert.deepEqual([op('remove', { index: 1 }), names()], [['FINISHED', 2, 1], 'ac']);
    assert.deepEqual([op('remove'), names()], [['FINISHED', 1, 0], 'a']);
    assert.deepEqual([op('remove', { index: 0 }), op('remove', { index: 0 })], [['FINISHED', 0, 0], ['CANCELLED', 0, 0]]);
  });
}

test('Simulations of whole objects are worked out up to the frame, baked so that they hold, and their caches deleted', async () => {
  const doc = createDocument();
  doc.objects = [];
  const o = addObject(doc, { type: 'MESH', name: 'A', data: cubeMesh(2), materials: [] });
  const mod = createModifier('NODES');
  const [from, to, step] = [createNode('GROUP_INPUT', 0, 0), createNode('GROUP_OUTPUT', 9, 0), createNode('SET_POSITION', 0, 0, { Offset: [0, 0, 0.5] })];
  const geometry = { name: 'Geometry', type: 'GEOMETRY' };
  const graph = { kind: 'GEOMETRY', engine: 2, interface: { inputs: [geometry], outputs: [geometry] }, nodes: [from, to, step], links: [] };
  from.sockets = graph.interface.inputs; to.sockets = graph.interface.outputs;
  const [a, b] = addZone(graph, 'SIMULATION');
  graph.links = [[from, a], [a, step], [step, b], [b, to]].map(([x, y]) => ({ from: x.id, out: 'Geometry', to: y.id, in: 'Geometry' }));
  mod.graph = graph; o.modifiers = [mod]; doc.activeId = o.id; doc.selected = [o.id];
  doc.frameStart = 1; doc.frameEnd = 6;
  const ctx = ctxOf(doc);
  const at = (f) => { setFrame(doc, f); return evaluatedMesh(doc, o).verts[0][2]; };
  const first = at(1);
  setFrame(doc, 4);
  await run(ctx, 'object.simulation_nodes_cache_calculate_to_frame', {});
  assert.equal(doc.frame, 4);
  assert.equal(at(4), first + 1.5);
  await run(ctx, 'object.simulation_nodes_cache_bake', {});
  const baked = Object.values(mod.bakes ?? {});
  assert.equal(baked.length, 1);
  step.values = { ...step.values, Offset: [0, 0, 9] };
  assert.equal(at(5), first + 2);
  await run(ctx, 'object.simulation_nodes_cache_delete', {});
  assert.equal(Object.values(mod.bakes)[0].frames, undefined);
  assert.equal(at(3) - at(2), 9);
});

test('The look of a drawing material is kept as a preset, taken up by another, and taken away', () => {
  const doc = createDocument();
  const ctx = ctxOf(doc);
  run(ctx, 'object.grease_pencil_add', { type: 'STROKE' });
  const o = doc.objects.find((x) => x.id === doc.activeId);
  const look = () => doc.materials.find((m) => m.id === o.materials[o.activeSlot ?? 0]).gp;
  run(ctx, 'render.preset_apply', { kind: 'drawingMaterial', name: 'Fill Only' });
  assert.deepEqual([look().showStroke, look().showFill], [false, true]);
  run(ctx, 'scene.gpencil_material_preset_add', { name: 'mine' });
  run(ctx, 'render.preset_apply', { kind: 'drawingMaterial', name: 'Stroke Only' });
  assert.deepEqual([look().showStroke, look().showFill], [true, false]);
  run(ctx, 'render.preset_apply', { kind: 'drawingMaterial', name: 'mine' });
  assert.deepEqual([look().showStroke, look().showFill], [false, true]);
  assert.ok(ctx.store.scenePresets.drawingMaterial.mine);
  run(ctx, 'scene.gpencil_material_preset_add', { name: 'mine', remove_name: true });
  assert.equal(ctx.store.scenePresets.drawingMaterial.mine, undefined);
});
