// Mesh and CSG script file formats: every mesh format exports and imports back with the same triangles and
// volume; shapes are tessellated on export; SCAD / CSG files become CSG script objects and SCAD export runs back.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/part.js';
import '../../src/io/mesh-formats.js';
import { readStl, stlAscii, readSmf, writeSmf } from '../../src/io/mesh-formats.js';
import { FORMATS, importerFor, exporterFor } from '../../src/io/formats.js';
import { packMesh, meshVolume, sphereMesh, concatMeshes, boxMesh } from '../../src/wb/mesh-kit.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'Test' }); d.kernel = rep; d.language = 'en'; return d; };
const close = (a, b, rel, what = '') => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${what} ${a} vs ${b}`);

async function roundTrip(doc, names, ext, options = {}) {
  const out = await exporterFor(ext).export(names, { doc, R: rep(), name: `model.${ext}`, options });
  const fmt = importerFor(`model.${ext}`);
  const data = fmt.binary ? (typeof out === 'string' ? new TextEncoder().encode(out) : out) : (typeof out === 'string' ? out : new TextDecoder().decode(out));
  const made = await fmt.import(data, { doc, R: rep(), name: `model.${ext}` });
  await doc.recompute();
  return made.map((n) => doc.results.get(n));
}

const MESH_EXTS = ['stl', 'obj', 'ply', 'off', 'amf', '3mf', 'gltf', 'glb', 'wrl', 'smf'];

test('every mesh format: export then import keeps triangle count and volume', async () => {
  const doc = newDoc();
  const m = sphereMesh(7, 40);
  const o = doc.addObject('mesh.feature', { props: { Mesh: packMesh(m), Placement: { base: [3, -2, 1], axis: [1, 1, 0], angle: 30 } } });
  await doc.recompute();
  const v0 = meshVolume(doc.results.get(o.name).mesh);
  for (const ext of MESH_EXTS) {
    const res = await roundTrip(doc, [o.name], ext);
    assert.equal(res.length, 1, ext);
    assert.ok(!res[0].error, `${ext}: ${res[0].error}`);
    assert.equal(res[0].mesh.triangles.length, m.triangles.length, `${ext} triangles`);
    close(meshVolume(res[0].mesh), v0, 1e-5, `${ext} volume`);
    assert.equal(res[0].info.watertight, true, `${ext} closed`);
  }
  // ASCII STL too.
  const res = await roundTrip(doc, [o.name], 'stl', { ascii: true });
  assert.equal(res[0].mesh.triangles.length, m.triangles.length);
});

test('several objects: one body per object where the format keeps objects; shapes tessellated', async () => {
  const doc = newDoc();
  const a = doc.addObject('part.box', { props: { Length: 2, Width: 3, Height: 4 } });
  const b = doc.addObject('part.cylinder', { props: { Radius: 1, Height: 5, Placement: { base: [10, 0, 0], axis: [0, 0, 1], angle: 0 } } });
  await doc.recompute();
  for (const ext of ['obj', '3mf', 'amf', 'glb', 'gltf', 'wrl']) {
    const res = await roundTrip(doc, [a.name, b.name], ext);
    assert.equal(res.length, 2, `${ext} keeps two objects`);
    close(meshVolume(res[0].mesh), 24, 1e-5, `${ext} box`);
    close(meshVolume(res[1].mesh), Math.PI * 5, 0.01, `${ext} cylinder`);
  }
  for (const ext of ['stl', 'off', 'ply', 'smf']) {
    const res = await roundTrip(doc, [a.name, b.name], ext);
    const total = res.reduce((s, r) => s + meshVolume(r.mesh), 0);
    close(total, 24 + Math.PI * 5, 0.01, `${ext} total`);
  }
});

test('codecs: STL binary and ASCII, SMF', () => {
  const m = concatMeshes([boxMesh(1, 2, 3), sphereMesh(1, 12)]);
  const items = [{ name: 'x', vertices: m.vertices, triangles: m.triangles }];
  const a = readStl(stlAscii(items));
  assert.equal(a.triangles.length, m.triangles.length); close(meshVolume(a), meshVolume(m), 1e-6, 'ascii');
  const s = readSmf(writeSmf(items));
  assert.equal(s.triangles.length, m.triangles.length); close(meshVolume(s), meshVolume(m), 1e-6, 'smf');
  assert.deepEqual(Array.from(readSmf('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n').triangles), [0, 1, 2, 0, 2, 3]);
});

test('SCAD and CSG files: import makes a script object, export runs back to the same volume', async () => {
  const doc = newDoc();
  const [n] = await importerFor('part.scad').import(new TextEncoder().encode('cube([2, 3, 4]);'), { doc, R: rep(), name: 'part.scad' });
  assert.equal(doc.get(n).type, 'scad.code'); assert.equal(doc.get(n).label, 'part');
  const [c] = await importerFor('tree.csg').import(new TextEncoder().encode('multmatrix([[1, 0, 0, 5], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]) { cube(size = [1, 1, 1], center = false); }'), { doc, R: rep(), name: 'tree.csg' });
  await doc.recompute();
  close(meshVolume(doc.results.get(n).mesh), 24, 1e-9, 'scad');
  close(doc.results.get(c).info.BoundBox.XMin, 5, 1e-9, 'csg');
  const res = await roundTrip(doc, [n, c], 'scad');
  close(meshVolume(res[0].mesh), 25, 1e-6, 'export as SCAD and back');
  const res2 = await roundTrip(doc, [n], 'csg');
  close(meshVolume(res2[0].mesh), 24, 1e-6, 'CSG');
});

test('format table: names in both languages, extensions, no product names', () => {
  const ids = ['stl', 'obj', 'ply', 'off', 'amf', '3mf', 'gltf', 'glb', 'wrl', 'smf', 'scad', 'csg', 'asc', 'pcd'];
  for (const id of ids) {
    const f = FORMATS.get(id);
    assert.ok(f && f.ko && f.en && f.import && f.export, id);
  }
  assert.equal(importerFor('a.vrml').id, 'wrl'); assert.equal(importerFor('a.xyz').id, 'asc');
});
