// Geometry nodes against the reference program: small trees for every node, evaluated there and here. What came out there is kept as digests.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { NODE_TYPES } from '../../src/core/nodes.js';
import { TABLE } from '../../src/core/gn/table.js';
import { differs, digest, runCase, stage } from './gnwitness.js';
import data from './gnwitness.data.js';

const LOOSE = /MeshBoolean|ConvexHull|FillCurve|VolumeToMesh|GridToMesh/;
const groupOf = (node) => (!node || node === 'nesting' ? 'nested instances' : TABLE[node]?.[2] ?? 'Shader node');
const groups = new Map();
for (const c of data.cases) { const g = groupOf(c.node); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); }
const there = stage(data);

describe('geometry nodes against the reference', () => {
  for (const [group, cases] of groups) {
    test(`${group} nodes give the reference's geometry and attributes`, () => {
      const wrong = [];
      for (const c of cases) {
        const loose = LOOSE.test(c.node ?? '') || /nest_(fillc|hull)/.test(c.id);
        const bad = differs(runCase(there, c).map((r) => digest(r, loose)), c.want);
        if (bad) wrong.push(`${c.node} ${c.id} ${bad}`);
      }
      assert.deepEqual(wrong, []);
    });
  }
  test('every geometry node of the reference is there, by its name and its sockets', () => {
    const have = new Set(Object.values(NODE_TYPES).filter((x) => x.kinds.includes('GEOMETRY')).flatMap((x) => [x.bl].flat()));
    assert.deepEqual(Object.keys(TABLE).filter((bl) => !have.has(bl)), []);
    assert.ok(Object.keys(TABLE).length >= 266, `${Object.keys(TABLE).length} nodes`);
    assert.ok(new Set(data.cases.map((c) => c.node)).size >= 260, 'nodes with a witness');
  });
});
test('a digest that is told apart from a slightly wrong one', () => {
  const c = data.cases.find((x) => x.node === 'GeometryNodeMeshCube');
  const [got] = runCase(there, c); got.mesh.a.position[2][4] += 0.01;
  assert.match(differs([digest(got)], c.want), /position/);
});
