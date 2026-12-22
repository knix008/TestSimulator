// Node trees of add-ons: their own kind of tree, nodes, sockets and Add menu categories, from Python or JavaScript.
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { BUILTIN_ADDONS, disableAddon, enableAddon } from '../../src/core/addons.js';
import { NODE_CATEGORIES, SOCKET_TYPES, TREE_TYPES, activeCustomTree, categoriesFor, customButtons, customLabel, evaluateCustomTree, newCustomTree, socketColor } from '../../src/core/customnodes.js';
import { createDefaultScene, deserialize, serialize } from '../../src/core/doc.js';
import { NODE_TYPES, addLink, createNode, nodeSockets, nodesForKind } from '../../src/core/nodes.js';
import { run, touch } from '../../src/core/ops.js';
import { runPython } from '../../src/core/python.js';
import { spaceOf } from '../../src/core/treespace.js';

const NUMBER = BUILTIN_ADDONS.find((a) => a.id === 'node_number_tree');
const scene = () => { const doc = createDefaultScene(); return { doc, ctx: { doc } }; };
/** Number → Math (×2) → Set Object on the cube. */
function numberTree(ctx) {
  const tree = newCustomTree(ctx.doc, 'NumberTreeType');
  const [v, m, o] = ['NumberValueNode', 'NumberMathNode', 'NumberObjectNode'].map((type, i) => createNode(type, i * 220, 0));
  tree.graph.nodes.push(v, m, o);
  touch(ctx);
  return { tree, v, m, o };
}
afterEach(() => { for (const a of [NUMBER.id, 'js_nodes']) disableAddon(a); });

describe('Custom node trees', () => {
  test('A Python add-on makes a kind of tree with its nodes, socket and Add menu categories; off, they are gone', () => {
    const { ctx } = scene();
    enableAddon(ctx, NUMBER);
    assert.equal(TREE_TYPES.get('NumberTreeType').label, 'Number Nodes');
    assert.deepEqual(nodesForKind('NumberTreeType').map((n) => n.id), ['NumberValueNode', 'NumberMathNode', 'NumberObjectNode']);
    assert.ok(!nodesForKind('SHADER').some((n) => n.id === 'NumberValueNode'), 'poll keeps them to their tree');
    assert.deepEqual(socketColor('NumberSocketType'), [1, 0.6, 0.2, 1]);
    assert.deepEqual(categoriesFor('NumberTreeType').map((c) => [c.label, c.items]), [['Input', ['NumberValueNode']], ['Math', ['NumberMathNode']], ['Output', ['NumberObjectNode']]]);
    assert.deepEqual(categoriesFor('SHADER'), []);
    disableAddon(NUMBER.id);
    assert.equal(TREE_TYPES.size, 0);
    assert.equal(SOCKET_TYPES.size, 0);
    assert.equal(NODE_CATEGORIES.size, 0);
    assert.equal(NODE_TYPES.NumberValueNode, undefined);
  });

  test('init() makes a node\'s sockets in its tree; update() runs on every change and drives the scene', () => {
    const { doc, ctx } = scene();
    enableAddon(ctx, NUMBER);
    const { tree, v, m, o } = numberTree(ctx);
    assert.deepEqual(nodeSockets(m).inputs.map((s) => [s.name, s.type]), [['A', 'NumberSocketType'], ['B', 'NumberSocketType']]);
    assert.deepEqual(nodeSockets(m).outputs.map((s) => s.name), ['Result']);
    Object.assign(v.values, { value: 3 });
    Object.assign(m.values, { operation: 'MULTIPLY', B: 2 });
    addLink(tree.graph, v.id, 'Value', m.id, 'A');
    addLink(tree.graph, m.id, 'Result', o.id, 'Value');
    touch(ctx);
    const cube = doc.objects.find((x) => x.name === 'Cube');
    assert.deepEqual(cube.scale, [6, 6, 6]);
    o.values.channel = 'HEIGHT';
    v.values.value = 1.5;
    touch(ctx);
    assert.equal(cube.location[2], 3);
    assert.equal(customLabel(m), 'Multiply', 'draw_label');
    const drawn = customButtons(m, tree.graph);
    assert.equal(drawn[0].k, 'prop');
    assert.deepEqual(drawn[0].spec.options, ['ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE', 'POWER', 'SINE']);
    drawn[0].set('ADD');
    assert.equal(m.values.operation, 'ADD', 'what the node draws sets its property');
  });

  test('Scripts see nodes and trees as the add-on\'s classes, and can make them', () => {
    const { doc, ctx } = scene();
    enableAddon(ctx, NUMBER);
    const result = runPython(ctx, [
      'import bpy',
      'tree = bpy.data.node_groups.new("Drive", "NumberTreeType")',
      'v = tree.nodes.new("NumberValueNode")',
      'o = tree.nodes.new("NumberObjectNode")',
      'o.channel = "TURN"',
      'v.value = 90',
      'tree.links.new(v.outputs["Value"], o.inputs["Value"])',
      'print(type(tree).__name__, type(v).__name__, callable(v.read))',
      'tree.update()',
    ].join('\n'));
    assert.ok(result.ok, result.error);
    assert.equal(result.output[0], 'NumberTree ValueNode True');
    assert.ok(Math.abs(doc.objects.find((x) => x.name === 'Cube').rotation[2] - 90) < 1e-9 || Math.abs(doc.objects.find((x) => x.name === 'Cube').rotation[2] - Math.PI / 2) < 1e-9);
    assert.equal(doc.nodeGroups.find((g) => g.name === 'Drive').graph.kind, 'NumberTreeType');
  });

  test('A JavaScript add-on\'s nodes compute with run(); the editor finds the tree, and the file keeps it', () => {
    const { doc, ctx } = scene();
    enableAddon(ctx, {
      id: 'js_nodes', name: 'JS Nodes', language: 'javascript', source: `return { register(bpy, addOperator, ui) {
        ui.addNodeTree({ id: 'SumTree', label: 'Sums' });
        ui.addSocket({ id: 'SumSocket', color: [0, 1, 0, 1], base: 'VALUE', def: 0 });
        ui.addNode({ id: 'SumConst', label: 'Constant', trees: ['SumTree'], outputs: [{ name: 'N', type: 'SumSocket' }], props: { n: 2 }, specs: { n: { type: 'number' } },
          draw: (layout, node) => layout.prop(node.values, 'n'), run: (input, node) => ({ N: node.values.n }) });
        ui.addNode({ id: 'SumAdd', label: 'Add', trees: ['SumTree'], inputs: [{ name: 'A', type: 'SumSocket' }, { name: 'B', type: 'SumSocket', def: 10 }], outputs: [{ name: 'Sum', type: 'SumSocket' }],
          run: (input) => ({ Sum: input('A') + input('B') }) });
        ui.addNodeCategories('SUMS', [{ id: 'ALL', label: 'Sums', items: ['SumConst', 'SumAdd'], poll: (kind) => kind === 'SumTree' }]);
      } };`,
    });
    ctx.nodeSpace = { state: { tree: 'SumTree', groupPath: [] } };
    assert.equal(spaceOf(ctx), null, 'no tree of the kind yet');
    run(ctx, 'node.new_node_tree', { type: 'SumTree' });
    const space = spaceOf(ctx);
    assert.equal(space.kind, 'SumTree');
    const [c, a] = [createNode('SumConst'), createNode('SumAdd')];
    space.graph.nodes.push(c, a);
    addLink(space.graph, c.id, 'N', a.id, 'A');
    assert.equal(evaluateCustomTree(space.graph).get(a.id).Sum, 12);
    assert.equal(customButtons(c, space.graph)[0].name, 'n');
    const back = deserialize(serialize(doc));
    assert.equal(activeCustomTree(back, 'SumTree').graph.nodes.length, 2);
  });
});
