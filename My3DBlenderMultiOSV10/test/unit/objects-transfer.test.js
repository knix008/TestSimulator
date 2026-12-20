// Data of one mesh put on another, against reference numbers: two uneven grids that lie askew of each other.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { Matrix4 } from 'three';
import { bestFit, transferData } from '../../src/core/datatransfer.js';
import { addObject, createDocument } from '../../src/core/doc.js';
import { createMesh, edgeKey } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';

const R = JSON.parse(readFileSync(new URL('./objects.reference.json', import.meta.url), 'utf8')).transfer;
const world = new Matrix4().fromArray(R.world);
const marksOf = (x) => Object.fromEntries(['crease', 'bevel', 'seam', 'sharp'].map((k) => [k, Object.fromEntries(x.edges.flatMap((e, i) => (x[k][i] ? [[edgeKey(...e), k === 'seam' || k === 'sharp' ? true : x[k][i]]] : [])))]));
const perCorner = (x, list) => { let n = 0; return x.faces.map((f) => f.map(() => [...list[n++]])); };
const mesh = (x) => createMesh(structuredClone(x.verts), structuredClone(x.faces), {
  uvs: perCorner(x, Object.values(x.uvs)[0]), marks: marksOf(x), faceSmooth: x.smooth.map(Boolean), vgroups: Object.entries(x.groups).map(([name, w]) => ({ name, w: { ...w } })), activeGroup: 1,
  attributes: { bevel_weight_vert: { domain: 'POINT', type: 'FLOAT', values: [...x.bevelv] }, Col: { domain: 'CORNER', type: 'FLOAT_COLOR', values: x.cols.Col.map((c) => [...c, 1]) }, VCol: { domain: 'POINT', type: 'FLOAT_COLOR', values: x.cols.VCol.map((c) => [...c, 1]) } }, activeColor: 'Col',
  ...(x.cn ? { cornerNormals: perCorner(x, x.cn) } : {}),
});
const read = (m, x, type) => {
  const keys = x.edges.map((e) => edgeKey(...e));
  const marks = { CREASE: 'crease', BEVEL_WEIGHT_EDGE: 'bevel', SEAM: 'seam', SHARP_EDGE: 'sharp' };
  if (marks[type]) return keys.map((k) => [Number(m.marks[marks[type]]?.[k] ?? 0)]);
  if (type === 'BEVEL_WEIGHT_VERT') return m.attributes.bevel_weight_vert.values.map((v) => [v]);
  if (type === 'COLOR_CORNER') return m.attributes.Col.values.map((c) => c.slice(0, 3));
  if (type === 'COLOR_VERTEX') return m.attributes.VCol.values.map((c) => c.slice(0, 3));
  if (type === 'UV') return m.uvs.flat();
  if (type === 'SMOOTH') return m.faces.map((_, f) => [Number(m.faceSmooth ? m.faceSmooth[f] : m.smooth)]);
  return m.verts.flatMap((_, v) => m.vgroups.map((g) => [g.w[v] ?? 0]));
};
/** How many elements differ, and by how much at most. */
const apart = (got, want) => { assert.equal(got.length, want.length); const d = got.map((g, i) => Math.max(...g.map((x, k) => Math.abs(x - want[i][k])))); return [d.filter((x) => x > 2e-4).length, Math.max(...d)]; };
// How many differ where the reference goes by a rule of its own for the corners of a face that would take from both sides of a seam's end.
const LOOSE = { 'u NEAREST_NORMAL': 6, 'u NEAREST_POLYNOR': 6, 'u NEAREST_POLY': 1, 'u POLYINTERP_NEAREST': 2, 'u POLYINTERP_LNORPROJ': 2 };

describe('Transfer Mesh Data', () => {
  for (const [name, [type, size, settings, want]] of Object.entries(R.cases)) test(`${name} gives the reference's values`, () => {
    const x = size === 4 ? R.T : R.B;
    const [from, to] = [mesh(R.A), mesh(x)];
    const toSource = settings.use_auto_transform ? new Matrix4().fromArray(bestFit(to, from)) : settings.use_object_transform === false ? null : world;
    transferData(to, from, { data_type: type, ...settings }, { toSource });
    const list = type === 'VGROUP_WEIGHTS' ? to.verts.flatMap((_, v) => Object.keys(want).map((g) => [want[g][v] ?? 0])) : want.map((v) => [v].flat());
    const [count, most] = apart(read(to, x, type), list);
    assert.ok(count <= (LOOSE[name] ?? 0), `${count} of ${list.length} differ, by up to ${most}`);
  });
  test('Custom normals come over turned into the space of the other mesh', () => {
    const from = createMesh(R.A.verts, R.A.faces, { cornerNormals: perCorner(R.A, R.normals.from) });
    const to = createMesh(structuredClone(R.B.verts), structuredClone(R.B.faces), { cornerNormals: perCorner(R.B, R.normals.before) });
    transferData(to, from, { data_type: 'CUSTOM_NORMAL', loop_mapping: 'POLYINTERP_NEAREST' }, { toSource: world });
    const [, most] = apart(to.cornerNormals.flat(), R.normals.after);
    assert.ok(most < 2e-3, `up to ${most}`);
  });
  test('Weights of the target scale how much comes over', () => {
    const [from, whole, half, none] = [mesh(R.A), mesh(R.B), mesh(R.B), mesh(R.B)];
    const old = read(none, R.B, 'BEVEL_WEIGHT_VERT');
    const go = (m, w) => { transferData(m, from, { data_type: 'BEVEL_WEIGHT_VERT' }, { toSource: world, weights: w === null ? null : new Float64Array(m.verts.length).fill(w) }); return read(m, R.B, 'BEVEL_WEIGHT_VERT'); };
    const [a, b, c] = [go(whole, null), go(half, 0.5), go(none, 0)];
    assert.deepEqual(c, old);
    b.forEach(([x], i) => assert.ok(Math.abs(x - (a[i][0] + old[i][0]) / 2) < 1e-9));
  });
  test('Rays across a face take what most of it looks at', () => {
    const plate = (smooth) => createMesh([[-1, -1, 0], [0, -1, 0], [1, -1, 0], [-1, 1, 0], [0, 1, 0], [1, 1, 0]], [[0, 1, 4, 3], [1, 2, 5, 4]], { faceSmooth: smooth });
    const over = createMesh([[-0.9, -0.5, 1], [0.3, -0.5, 1], [0.3, 0.5, 1], [-0.9, 0.5, 1]], [[0, 1, 2, 3]]);
    transferData(over, plate([true, false]), { data_type: 'SMOOTH', poly_mapping: 'POLYINTERP_PNORPROJ' });
    assert.equal(over.smooth, true);
    transferData(over, plate([false, true]), { data_type: 'SMOOTH', poly_mapping: 'POLYINTERP_PNORPROJ' });
    assert.equal(over.smooth, false);
  });
  test('The operator gives to the others, takes from one, and lays out layers', () => {
    const doc = createDocument();
    const [a, b] = [R.A, R.B].map((x, i) => addObject(doc, { type: 'MESH', name: 'AB'[i], data: mesh(x) }));
    const ctx = { doc };
    Object.assign(doc, { selected: [a.id, b.id], activeId: a.id });
    run(ctx, 'object.data_transfer', { data_type: 'VGROUP_WEIGHTS', layers_select_src: 'ALL', layers_select_dst: 'NAME', vert_mapping: 'TOPOLOGY', use_object_transform: false });
    for (const g of a.data.vgroups) for (let v = 0; v < b.data.verts.length; v++) if (g.w[v] !== undefined) assert.equal(b.data.vgroups.find((x) => x.name === g.name).w[v], g.w[v]);
    a.data.vgroups[0].name = 'New';
    run(ctx, 'object.datalayout_transfer', { data_type: 'VGROUP_WEIGHTS', layers_select_src: 'ALL', layers_select_dst: 'NAME' });
    assert.deepEqual(b.data.vgroups.map((g) => g.name), ['A', 'B', 'New']);
    run(ctx, 'object.datalayout_transfer', { data_type: 'VGROUP_WEIGHTS', layers_select_src: 'ALL', layers_select_dst: 'NAME', use_delete: true });
    assert.deepEqual(b.data.vgroups.map((g) => g.name).sort(), ['B', 'New']);
    run(ctx, 'object.datalayout_transfer', { data_type: 'UV', layers_select_src: 'ALL', layers_select_dst: 'NAME' });
    assert.ok(b.data.uvs);
    const crease = { ...b.data.marks.crease };
    run(ctx, 'object.data_transfer', { data_type: 'CREASE', use_reverse_transfer: true, edge_mapping: 'TOPOLOGY' });
    assert.deepEqual(b.data.marks.crease, crease);
    assert.notDeepEqual(a.data.marks.crease, marksOf(R.A).crease);
  });
});
