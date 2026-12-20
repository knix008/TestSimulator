// Geometry Nodes: which round of a zone a viewer inside it shows.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createNode, NODE_TYPES } from '../../src/core/nodes.js';
import { runTree } from '../../src/core/gn/eval.js';
import { emptySet } from '../../src/core/gn/geometry.js';
import { syncZones } from '../../src/core/gn/index.js';

const tree = (nodes, links) => {
  const made = Object.entries(nodes).map(([id, [type, values]]) => { const n = createNode(type); return { ...n, id, values: { ...n.values, ...values } }; });
  const graph = { engine: 2, nodes: made, links: links.map((l) => { const [from, out, to, into] = l.split('|'); return { from, out, to, in: into }; }) }; syncZones(graph); return graph;
};
const seen = (graph, ctx = {}) => { const { run } = runTree(graph, emptySet(), ctx); return [...(run.viewers?.values() ?? [])].map((v) => v.value); };
const VIEWER = ['VIEWER', { data_type: 'INT' }]; const END = ['GROUP_OUTPUT', {}]; const GEO = { name: 'Geometry', type: 'GEOMETRY' };
const repeat = (index, turns = 5) => tree({
  i: ['REPEAT_INPUT', { paired_output: 'o', Iterations: turns }], o: ['REPEAT_OUTPUT', { repeat_items: [GEO, { name: 'Sum', type: 'INT' }], inspection_index: index }],
  add: ['INTEGER_MATH', { operation: 'ADD' }], v: VIEWER, end: END,
}, ['i|Geometry|o|Geometry', 'i|Sum|add|Value', 'i|Iteration|add|Value_001', 'add|Value|o|Sum', 'add|Value|v|Value', 'o|Geometry|end|Geometry']);

describe('geometry nodes: looking into zones', () => {
  test('a viewer in a repeat zone shows the turn of the Inspection Index, with what the turns before left', () => {
    assert.deepEqual([0, 1, 2, 3, 4].map((k) => seen(repeat(k))), [[0], [1], [3], [6], [10]]);
    assert.deepEqual(seen(repeat(5)), []); assert.deepEqual(seen(repeat(-1)), []);
  });
  test('in a for-each zone it shows that element, and zones inside zones are looked into one by one', () => {
    const grid = (index, round) => tree({
      m: ['GN_MESH_GRID', { 'Vertices X': 3, 'Vertices Y': 2 }], ri: ['REPEAT_INPUT', { paired_output: 'ro', Iterations: 3 }], ro: ['REPEAT_OUTPUT', { repeat_items: [GEO], inspection_index: round }],
      i: ['FOREACH_GEOMETRY_ELEMENT_INPUT', { paired_output: 'o' }], o: ['FOREACH_GEOMETRY_ELEMENT_OUTPUT', { domain: 'POINT', inspection_index: index }],
      ten: ['INTEGER_MATH', { operation: 'MULTIPLY_ADD', Value_001: 10 }], v: VIEWER, end: END,
    }, ['m|Mesh|ri|Geometry', 'ri|Geometry|i|Geometry', 'i|Element|o|Geometry', 'ri|Iteration|ten|Value', 'i|Index|ten|Value_002', 'ten|Value|v|Value', 'o|Geometry|ro|Geometry', 'ro|Geometry|end|Geometry']);
    assert.deepEqual([[0, 0], [4, 0], [5, 2], [1, 1]].map(([a, b]) => seen(grid(a, b))), [[0], [4], [25], [11]]); assert.deepEqual(seen(grid(6, 0)), []);
  });
  test('in a simulation zone it shows the frame at hand', () => {
    const graph = tree({ i: ['SIM_INPUT', { paired_output: 'o' }], o: ['SIM_OUTPUT', { state_items: [GEO, { name: 'N', type: 'INT' }] }], add: ['INTEGER_MATH', { operation: 'ADD', Value_001: 1 }], v: VIEWER, end: END },
      ['i|Geometry|o|Geometry', 'i|N|add|Value', 'add|Value|o|N', 'add|Value|v|Value', 'o|Geometry|end|Geometry']);
    const states = new Map(); const at = (frame) => seen(graph, { frame, states, firstFrame: 1 });
    assert.deepEqual([at(1), at(2), at(7), at(7), at(3)], [[1], [2], [7], [7], [3]]);
  });
  test('the ends of both zones have the Inspection Index as a whole number', () => {
    for (const id of ['REPEAT_OUTPUT', 'FOREACH_GEOMETRY_ELEMENT_OUTPUT']) { assert.equal(NODE_TYPES[id].fields.inspection_index.kind, 'int'); assert.equal(NODE_TYPES[id].props.inspection_index, 0); }
  });
});
