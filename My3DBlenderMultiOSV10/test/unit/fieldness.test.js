// What a socket of a geometry tree can carry, and that every setting of every geometry node has a field in the editor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NODE_TYPES } from '../../src/core/nodes.js';
import { FIELDNESS, fieldShapes } from '../../src/core/gn/fieldness.js';
import { changeItem, ITEM_LISTS } from '../../src/core/gn/items.js';
import { idOf } from '../../src/core/gn/index.js';
import { socketsOf } from '../../src/core/gn/sockets.js';
import { TABLE } from '../../src/core/gn/table.js';

const node = (id, bl, values = {}) => { const type = idOf.get(bl) ?? bl; return { id, type, values: { ...structuredClone(NODE_TYPES[type].props ?? {}), ...values } }; };
const link = (from, out, to, into) => ({ from, out, to, in: into });
const V = [{ name: 'V', type: 'VECTOR' }];
const shapes = (nodes, links = [], given) => fieldShapes({ nodes, links }, given);

test('sockets: one value, a field, or either, as the reference draws them', () => {
  const s = shapes([node('p', 'GeometryNodeInputPosition'), node('cube', 'GeometryNodeMeshCube'), node('set', 'GeometryNodeSetPosition'), node('m', 'VECTOR_MATH'), node('xyz', 'COMBINE_XYZ'), node('cap', 'GeometryNodeCaptureAttribute', { capture_items: V })], [link('p', 'Position', 'm', 'A'), link('xyz', 'Vector', 'cube', 'Size')]);
  assert.equal(s.shape('p', 'out', 'Position'), 'field');
  assert.equal(s.shape('cube', 'in', 'Size'), 'one');
  assert.equal(s.shape('cube', 'out', 'Mesh'), 'one');
  assert.equal(s.shape('cube', 'out', 'UV Map'), 'field');
  assert.equal(s.shape('set', 'in', 'Position'), 'field', 'stands for the position with nothing wired in');
  assert.equal(s.shape('set', 'in', 'Offset'), 'either');
  assert.deepEqual([s.shape('m', 'in', 'A'), s.shape('m', 'in', 'B'), s.shape('m', 'out', 'Vector')], ['field', 'either', 'field']);
  assert.deepEqual([s.shape('xyz', 'in', 'X'), s.shape('xyz', 'out', 'Vector')], ['one', 'one'], 'it leads to where one value is asked for');
  assert.deepEqual([s.shape('cap', 'in', 'V'), s.shape('cap', 'out', 'V')], ['either', 'field']);
});

test('switches, bundles, closures and baked items follow their settings', () => {
  const s = shapes([node('a', 'GeometryNodeSwitch', { input_type: 'GEOMETRY' }), node('b', 'GeometryNodeSwitch', { input_type: 'FLOAT' }), node('c', 'GeometryNodeCombineBundle', { bundle_items: V }), node('e', 'GeometryNodeEvaluateClosure', { input_items: V, output_items: V }), node('k', 'GeometryNodeBake', { bake_items: V })]);
  assert.equal(s.shape('a', 'in', 'Switch'), 'one'); assert.equal(s.shape('b', 'in', 'Switch'), 'either');
  assert.equal(s.shape('c', 'in', 'V'), 'one'); assert.equal(s.shape('e', 'in', 'V'), 'one'); assert.equal(s.shape('e', 'out', 'V'), 'one');
  assert.deepEqual([s.shape('k', 'in', 'V'), s.shape('k', 'out', 'V')], ['either', 'either']);
});

test('a zone’s items are fields when one goes in at either end', () => {
  for (const [start, end, key] of [['GeometryNodeRepeatInput', 'GeometryNodeRepeatOutput', 'repeat_items'], ['GeometryNodeSimulationInput', 'GeometryNodeSimulationOutput', 'state_items']]) {
    const nodes = [node('p', 'GeometryNodeInputPosition'), node('s', start, { [key]: V, paired_output: 'e' }), node('e', end, { [key]: V })];
    const ask = (links) => { const x = shapes(nodes, links); return [x.shape('s', 'in', 'V'), x.shape('s', 'out', 'V'), x.shape('e', 'in', 'V'), x.shape('e', 'out', 'V')]; };
    assert.deepEqual(ask([]), ['either', 'either', 'either', 'either']);
    assert.deepEqual(ask([link('p', 'Position', 's', 'V')]), ['field', 'field', 'either', 'field']);
    assert.deepEqual(ask([link('p', 'Position', 'e', 'V')]), ['either', 'field', 'field', 'field']);
  }
});

test('a group’s sockets say what its tree does with them', () => {
  const F = (name) => ({ name, type: 'VALUE' });
  const inside = { nodes: [{ id: 'i', type: 'GROUP_INPUT', values: {}, sockets: [F('A'), F('B'), F('C')] }, { id: 'o', type: 'GROUP_OUTPUT', values: {}, sockets: [F('F'), F('S')] }, node('m', 'MATH'), node('x', 'COMBINE_XYZ'), node('c', 'GeometryNodeMeshCube')], links: [link('i', 'A', 'm', 'A'), link('m', 'Value', 'o', 'F'), link('i', 'B', 'x', 'X'), link('x', 'Vector', 'c', 'Size')] };
  const inner = fieldShapes(inside);
  assert.deepEqual(['A', 'B', 'C'].map((n) => inner.shape('i', 'out', n)), ['field', 'one', 'field']);
  assert.deepEqual(['F', 'S'].map((n) => inner.shape('o', 'in', n)), ['field', 'either']);
  const group = { id: 'g', type: 'GROUP', values: {}, group: { id: 'G', graph: inside, inputs: [F('A'), F('B'), F('C')], outputs: [F('F'), F('S')] } };
  const ask = (links) => { const s = shapes([group, node('p', 'GeometryNodeInputIndex')], links); return [...['A', 'B', 'C'].map((n) => s.shape('g', 'in', n)), ...['F', 'S'].map((n) => s.shape('g', 'out', n))]; };
  assert.deepEqual(ask([]), ['either', 'one', 'either', 'either', 'one']);
  assert.deepEqual(ask([link('p', 'Index', 'g', 'A'), link('p', 'Index', 'g', 'B')]), ['field', 'field', 'either', 'field', 'one'], 'a field wired where one value is asked for still shows as a field');
});

test('the list of exceptions names sockets that are there', () => {
  const wrong = [];
  for (const [bl, lists] of Object.entries(FIELDNESS)) {
    const row = TABLE[bl]; if (!row) continue;
    const spec = NODE_TYPES[idOf.get(bl)]; const has = [new Set(row[3].map((s) => s[0])), new Set(row[4].map((s) => s[0]))];
    // Some are there with one of a choice only.
    for (const [k, list] of Object.entries(spec.options)) for (const v of list) { const s = socketsOf(bl, { ...spec.props, [k]: v }); s.inputs.forEach((x) => has[0].add(x.name)); s.outputs.forEach((x) => has[1].add(x.name)); }
    lists.forEach((text, i) => { for (const name of text ? text.split('|') : []) if (!has[i < 2 ? 0 : 1].has(name)) wrong.push(`${bl}.${name}`); });
  }
  assert.deepEqual(wrong, []);
});

test('every setting of every geometry node is of a kind the editor has a field for', () => {
  const KINDS = new Set(['set', 'image', 'object', 'material', 'collection', 'font', 'int', 'float', 'vector', 'color', 'text']); const wrong = [];
  for (const [bl, id] of idOf) {
    const spec = NODE_TYPES[id]; const listed = ITEM_LISTS[id]?.map((l) => l.key) ?? [];
    for (const key of Object.keys(spec.props)) if (!spec.options[key]?.length && !spec.flags.includes(key) && !KINDS.has(spec.fields[key]?.kind) && !listed.includes(key)) wrong.push(`${bl}.${key}`);
    for (const key of spec.flags) if (typeof spec.props[key] !== 'boolean') wrong.push(`${bl}.${key} is no switch`);
    for (const key of Object.keys(spec.options)) for (const v of spec.options[key]) { const { inputs, outputs } = socketsOf(bl, { ...spec.props, [key]: v }); if (new Set(inputs.map((s) => s.name)).size !== inputs.length || new Set(outputs.map((s) => s.name)).size !== outputs.length) wrong.push(`${bl} ${key}=${v}: a socket twice`); }
  }
  assert.deepEqual(wrong, []);
});

test('an entry of a menu can say what it is for', () => {
  const graph = { nodes: [node('m', 'GeometryNodeMenuSwitch')], links: [] };
  assert.equal(changeItem(graph, graph.nodes[0], 'enum_items', 1, { description: 'the second' }), true);
  assert.deepEqual(graph.nodes[0].values.enum_items, [{ name: 'A' }, { name: 'B', description: 'the second' }]);
  changeItem(graph, graph.nodes[0], 'enum_items', 1, { description: '' });
  assert.deepEqual(graph.nodes[0].values.enum_items[1], { name: 'B' });
});

test('every socket type of the geometry nodes has a colour of its own in the node editor', async () => {
  const fs = await import('node:fs'); const css = fs.readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8'); const editor = fs.readFileSync(new URL('../../src/ui/editors/nodes.js', import.meta.url), 'utf8');
  const types = new Set();
  for (const [bl, id] of idOf) { const spec = NODE_TYPES[id]; const states = [{}, ...Object.entries(spec.options).flatMap(([k, list]) => list.map((v) => ({ [k]: v })))]; for (const st of states) { const s = socketsOf(bl, { ...spec.props, ...st }); for (const x of [...s.inputs, ...s.outputs]) types.add(x.type); } }
  assert.ok(types.size >= 15, [...types].join());
  for (const type of types) { assert.match(css, new RegExp(`\\.sock-${type} \\{ background: #`), type); assert.match(editor.slice(editor.indexOf('SOCKET_COLOR')), new RegExp(`\\b${type}: '#`), type); }
});

test('a closure’s items stay one value even with a field wired in (measured on an unpaired output, as the reference draws it)', () => {
  const F = [{ name: 'W', type: 'FLOAT' }];
  const s = shapes([node('p', 'GeometryNodeInputPosition'), node('sx', 'SEPARATE_XYZ'), node('o', 'GeometryNodeClosureOutput', { input_items: F, output_items: F }), node('e', 'GeometryNodeEvaluateClosure', { input_items: [{ name: 'V', type: 'FLOAT' }], output_items: F }), node('m', 'MATH')],
    [link('p', 'Position', 'sx', 'Vector'), link('sx', 'X', 'o', 'W'), link('o', 'Closure', 'e', 'Closure'), link('sx', 'Y', 'e', 'V'), link('e', 'W', 'm', 'A')]);
  assert.deepEqual([s.shape('o', 'in', 'W'), s.shape('o', 'out', 'Closure'), s.shape('e', 'in', 'Closure'), s.shape('e', 'in', 'V'), s.shape('e', 'out', 'W')], ['one', 'one', 'one', 'one', 'one']);
  assert.equal(s.shape('m', 'out', 'Value'), 'either');
  assert.deepEqual([s.shape('sx', 'in', 'Vector'), s.shape('sx', 'out', 'X')], ['field', 'field']);
});

test('a field shows as a field even where one value is asked for; an empty input there is one value (measured)', () => {
  const s = shapes([node('p', 'GeometryNodeInputPosition'), node('sx', 'SEPARATE_XYZ'), node('m', 'MATH'), node('xyz', 'COMBINE_XYZ'), node('c', 'GeometryNodeMeshCube'), node('m2', 'MATH')],
    [link('p', 'Position', 'sx', 'Vector'), link('sx', 'X', 'm', 'A'), link('m', 'Value', 'xyz', 'X'), link('xyz', 'Vector', 'c', 'Size'), link('m2', 'Value', 'c', 'Vertices X')]);
  assert.deepEqual([s.shape('m', 'in', 'A'), s.shape('m', 'out', 'Value'), s.shape('xyz', 'in', 'X'), s.shape('xyz', 'in', 'Y'), s.shape('xyz', 'out', 'Vector'), s.shape('c', 'in', 'Size')], ['field', 'field', 'field', 'one', 'field', 'one']);
  assert.deepEqual([s.shape('m2', 'in', 'A'), s.shape('m2', 'out', 'Value')], ['one', 'one']);
});
