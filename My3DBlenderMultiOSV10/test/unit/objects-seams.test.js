// Corners taken over from another mesh across its seams, beside the reference.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { transferData } from '../../src/core/datatransfer.js';
import { addObject, createDocument, evaluatedMesh } from '../../src/core/doc.js';
import { createMesh, edgeKey } from '../../src/core/mesh.js';
import { createModifier } from '../../src/core/modifiers.js';
import { getOp } from '../../src/core/ops.js';
import { waySteps } from '../../src/core/seamways.js';

const R = JSON.parse(gunzipSync(Buffer.from(JSON.parse(readFileSync(new URL('./objects.seams.json', import.meta.url), 'utf8')).gz, 'base64')).toString());
const meshOf = ([verts, faces], more = {}) => Object.assign(createMesh(), structuredClone({ verts, faces }), { smooth: false }, more);
/** What each corner took: the face, and where in it along x and y. */
function taken(c) {
  const out = [];
  for (const axis of [0, 1]) {
    const from = meshOf(R.A, { marks: { seam: Object.fromEntries(c.seams.map(([a, b]) => [edgeKey(a, b), true])) } });
    from.uvs = from.faces.map((f, i) => f.map((v) => [i, from.verts[v][axis]]));
    const to = meshOf(R.B);
    transferData(to, from, { data_type: 'UV', loop_mapping: c.mode, islands_precision: c.ip });
    out.push(to.uvs.flat());
  }
  return out[0].map((a, i) => [a[0], a[1], out[1][i][1]]);
}
const off = (a, b) => Math.max(...a.map((v, k) => Math.abs(v - b[k])));

describe('Corners across seams', () => {
  for (const mode of ['NEAREST_NORMAL', 'NEAREST_POLYNOR']) test(`${mode}: all 1042 corners take what they take there, at four precisions and with two sets of seams`, () => {
    for (const c of R.cases.filter((x) => x.mode === mode)) taken(c).forEach((got, i) => assert.ok(off(got, c.got[i]) < 2e-3, `${c.ip}: corner ${i} ${got} is not ${c.got[i]}`));
  });
  for (const mode of ['NEAREST_POLY', 'POLYINTERP_NEAREST', 'POLYINTERP_LNORPROJ']) test(`${mode}: all but the few corners that are as near to two faces at once take what they take there`, () => {
    for (const c of R.cases.filter((x) => x.mode === mode)) {
      const bad = taken(c).filter((got, i) => off(got, c.got[i]) >= 2e-3).length;
      assert.ok(bad <= (mode === 'POLYINTERP_LNORPROJ' ? 5 : 23), `${c.ip}: ${bad} apart`);
    }
  });
  test('The precision says how many faces far is looked: 64 for one, at least one, none at zero', () => {
    assert.deepEqual([0, 0.001, 0.0233, 0.0235, 0.05, 0.1, 0.2, 0.5, 0.55].map(waySteps), [0, 1, 1, 2, 3, 6, 13, 32, 35]);
  });
  test('The operator and the modifier have the precision, and both use it', () => {
    assert.equal(getOp('object.data_transfer').props.find((p) => p.name === 'islands_precision').def, 0.1);
    const c = R.cases.find((x) => x.mode === 'NEAREST_POLYNOR' && x.ip === 1);
    const doc = createDocument();
    const from = meshOf(R.A, { marks: { seam: Object.fromEntries(c.seams.map(([a, b]) => [edgeKey(a, b), true])) } });
    from.uvs = from.faces.map((f, i) => f.map((v) => [i, from.verts[v][0]]));
    const source = addObject(doc, { type: 'MESH', name: 'A', data: from });
    const target = addObject(doc, { type: 'MESH', name: 'B', data: meshOf(R.B, { uvs: R.B[1].map((f) => f.map(() => [0, 0])) }) });
    const mod = { ...createModifier('DATA_TRANSFER'), object: source.id, vertexGroups: false, uvs: true, cornerMapping: 'NEAREST_POLYNOR', layersTo: 'INDEX' };
    target.modifiers.push(mod);
    const wrong = () => evaluatedMesh(doc, target).uvs.flat().filter((g, i) => Math.abs(g[0] - c.got[i][0]) > 1e-3).length;
    assert.equal(mod.islandsPrecision, 0.1);
    assert.ok(wrong() > 0);
    mod.islandsPrecision = 1; doc._rev = (doc._rev ?? 0) + 1;
    assert.equal(wrong(), 0);
  });
});
