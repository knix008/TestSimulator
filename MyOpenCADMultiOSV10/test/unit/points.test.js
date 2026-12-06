// Points workbench: stored clouds, codecs (ASC / XYZ / CSV text, PCD ascii and binary, PLY), sampling shapes and
// meshes, merging, structured grids and the import / export round trips.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/part.js';
import '../../src/io/mesh-formats.js';
import { importerFor, exporterFor } from '../../src/io/formats.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { TYPES } from '../../src/core/types.js';
import { packPoints, readXyz, writeXyz, readPcd, writePcd, readPlyData, writePlyData, samplePoints } from '../../src/wb/points.js';
import { sphereMesh } from '../../src/wb/mesh-kit.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'Test' }); d.kernel = rep; d.language = 'en'; return d; };
async function built(doc, name) {
  await doc.recompute();
  const r = doc.results.get(name);
  assert.ok(r && !r.error, `${name}: ${r?.error}`);
  return r;
}
const cloud = (n = 50) => {
  const points = new Float32Array(n * 3); const colors = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) { points[3 * i] = i * 0.5; points[3 * i + 1] = Math.sin(i) * 3; points[3 * i + 2] = -i * 0.25; colors.set([i % 256, (i * 7) % 256, 255 - (i % 256)], 3 * i); }
  return { points, colors };
};
const sameCloud = (a, b, tol = 1e-5) => {
  assert.equal(a.points.length, b.points.length, 'point count');
  for (let i = 0; i < a.points.length; i++) assert.ok(Math.abs(a.points[i] - b.points[i]) <= tol, `point value ${i}: ${a.points[i]} vs ${b.points[i]}`);
  if (a.colors) assert.deepEqual(Array.from(b.colors), Array.from(a.colors));
};

test('codecs: XYZ, PCD (ascii and binary), PLY with colours', () => {
  const c = cloud();
  sameCloud(c, readXyz(writeXyz(c.points, c.colors)));
  sameCloud({ points: c.points }, readXyz(writeXyz(c.points)));
  const csv = 'X,Y,Z,Red,Green,Blue\n1,2,3,0.5,0,1\n4,5,6,1,1,0\n';
  const r = readXyz(csv);
  assert.deepEqual(Array.from(r.points), [1, 2, 3, 4, 5, 6]); assert.deepEqual(Array.from(r.colors), [128, 0, 255, 255, 255, 0]);
  sameCloud(c, readPcd(writePcd(c.points, c.colors)));
  // Binary PCD with a float-packed rgb field.
  const n = 3; const head = `VERSION .7\nFIELDS x y z rgb\nSIZE 4 4 4 4\nTYPE F F F F\nCOUNT 1 1 1 1\nWIDTH ${n}\nHEIGHT 1\nPOINTS ${n}\nDATA binary\n`;
  const h = new TextEncoder().encode(head); const buf = new Uint8Array(h.length + n * 16); buf.set(h);
  const dv = new DataView(buf.buffer, h.length);
  for (let i = 0; i < n; i++) { dv.setFloat32(16 * i, i, true); dv.setFloat32(16 * i + 4, 2 * i, true); dv.setFloat32(16 * i + 8, 3 * i, true); dv.setUint32(16 * i + 12, (10 << 16) | (20 << 8) | 30, true); }
  const b = readPcd(buf);
  assert.deepEqual(Array.from(b.points), [0, 0, 0, 1, 2, 3, 2, 4, 6]); assert.deepEqual(Array.from(b.colors.subarray(0, 3)), [10, 20, 30]);
  const ply = readPlyData(writePlyData({ vertices: c.points, colors: c.colors }));
  sameCloud(c, { points: ply.vertices, colors: ply.colors }); assert.equal(ply.triangles.length, 0);
  const ascii = 'ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n1 2 3 4 5 6\n7 8 9 10 11 12\n';
  const pa = readPlyData(ascii);
  assert.deepEqual(Array.from(pa.vertices), [1, 2, 3, 7, 8, 9]); assert.deepEqual(Array.from(pa.colors), [4, 5, 6, 10, 11, 12]);
});

test('import / export round trips through the formats (asc, xyz, pcd, ply)', async () => {
  const doc = newDoc(); const c = cloud(120);
  const src = doc.addObject('points.feature', { props: packPoints(c.points, c.colors) });
  await built(doc, src.name);
  for (const ext of ['asc', 'xyz', 'pcd', 'ply']) {
    const out = await exporterFor(ext).export([src.name], { doc, R: rep(), name: `cloud.${ext}` });
    const fmt = importerFor(`cloud.${ext}`);
    const data = fmt.binary ? (typeof out === 'string' ? new TextEncoder().encode(out) : out) : (typeof out === 'string' ? out : new TextDecoder().decode(out));
    const [name] = await fmt.import(data, { doc, R: rep(), name: `cloud.${ext}` });
    assert.equal(doc.get(name).type, 'points.feature', ext);
    const r = await built(doc, name);
    sameCloud({ points: c.points, colors: c.colors }, { points: r.pointsFlat, colors: Uint8Array.from(r.pointColors, (v) => Math.round(v * 255)) });
    assert.equal(r.points.length, 120); r.points[3].forEach((v, k) => assert.ok(Math.abs(v - c.points[9 + k]) < 1e-5, ext));
  }
});

test('points from a shape (sampled) and from a mesh (vertices); merge; structured grid; placement', async () => {
  const doc = newDoc();
  const box = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  const p = doc.addObject('points.fromShape', { props: { Source: box.name, Distance: 1 } });
  const r = await built(doc, p.name);
  // 6 faces of 11 × 11 grid points, edges and corners shared: 6·121 − 12·11 + 8 = 602.
  assert.ok(Math.abs(r.info.count - 602) <= 30, `sampled ${r.info.count}`);
  for (const q of r.points) assert.ok(q.some((v) => Math.abs(v) < 1e-4 || Math.abs(v - 10) < 1e-4), 'on the surface');
  const ms = doc.addObject('mesh.sphere', { props: { Radius: 2, Sampling: 16 } });
  const pv = doc.addObject('points.fromShape', { props: { Source: ms.name, Mode: 'Vertices' } });
  const rv = await built(doc, pv.name);
  assert.equal(rv.info.count, doc.results.get(ms.name).mesh.vertices.length / 3);
  const m = doc.addObject('points.merge', { props: { Sources: [p.name, pv.name] } });
  assert.equal((await built(doc, m.name)).info.count, r.info.count + rv.info.count);
  const grid = new Float32Array(4 * 3 * 3).map((_, i) => i);
  const g = doc.addObject('points.feature', { props: { ...packPoints(grid), Structured: true, Width: 4, Height: 3, Placement: { base: [100, 0, 0], axis: [0, 0, 1], angle: 0 } } });
  const rg = await built(doc, g.name);
  assert.deepEqual(rg.structured, { width: 4, height: 3 }); assert.equal(rg.points[0][0], 100);
  doc.setProp(g.name, 'Width', 5);
  await doc.recompute();
  assert.match(doc.results.get(g.name).error, /badGrid/);
  assert.ok(samplePoints(sphereMesh(5, 24), 0.5).length / 3 > 300);
});

test('commands and workbench', async () => {
  const doc = newDoc(); let selection = []; const saved = [];
  const text = writeXyz(cloud(10).points);
  const app = {
    hasDoc: () => true, doc: () => doc, lang: () => 'ko', selectedObjects: () => selection, hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    openFiles: async () => [{ name: 'scan.xyz', bytes: new TextEncoder().encode(text), text: () => text }],
    saveFile: async (name, data) => saved.push({ name, data }), notify: () => {}, report: () => {},
    form: async ({ fields }) => Object.fromEntries(fields.map((f) => [f.key, f.key === 'format' ? 'pcd' : f.key === 'width' ? 5 : f.key === 'height' ? 2 : f.value])),
    transact: (l, fn) => doc.transact(l, fn), recompute: () => doc.recompute(), select: (l) => { selection = l; },
    create: (type, { props }) => doc.addObject(type, { props }).name,
  };
  const made = await COMMANDS.get('points.import').run(app);
  assert.equal(made.length, 1); assert.equal(doc.results.get(made[0]).info.count, 10);
  await COMMANDS.get('points.export').run(app);
  assert.match(saved[0].name, /\.pcd$/); assert.match(saved[0].data, /^DATA ascii$/m);
  await COMMANDS.get('points.structure').run(app);
  assert.deepEqual(doc.results.get(made[0]).structured, { width: 5, height: 2 });
  const wb = WORKBENCHES.get('points');
  assert.equal(wb.order, 55);
  for (const [id, t] of TYPES) if (id.startsWith('points.')) { assert.ok(t.ko && t.en, id); for (const p of t.props) assert.ok(p.ko && p.en, `${id}.${p.key}`); }
  for (const [id, c] of COMMANDS) if (id.startsWith('points.')) assert.ok(c.ko && c.en && c.icon, id);
});
