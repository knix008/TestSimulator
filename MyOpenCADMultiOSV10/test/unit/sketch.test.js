import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { addRectangle, addCircle, createSketchGeometry } from '../../src/cad/sketch.js';
import '../../src/wb/part.js';
import '../../src/wb/sketcher.js';

before(async () => { await loadKernel(); });
const newDoc = () => { const d = new CadDocument({ name: 'T' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);

test('a rectangle with a hole on the XZ plane extrudes along −Y', async () => {
  const doc = newDoc();
  const g = createSketchGeometry();
  addRectangle(g, 0, 0, 10, 6);
  addCircle(g, 5, 3, 1);
  const sk = doc.addObject('sketch', { props: { MapMode: 'XZ', Geometry: g } });
  const ex = doc.addObject('part.extrude', { props: { Base: sk.name, LengthFwd: 4 } });
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  near(doc.shapeInfo(ex.name).Volume, (60 - Math.PI) * 4, 1e-4);
  const bb = doc.shapeInfo(ex.name).BoundBox;
  near(bb.YMin, -4); near(bb.YMax, 0); near(bb.ZMax, 6);
  const res = doc.results.get(sk.name);
  assert.equal(res.lines.length, 5);
  assert.equal(res.regions, 1);
});

test('a sketch attached to a face of a box sits on that face', async () => {
  const doc = newDoc();
  const box = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  await doc.recompute();
  // The top face (z = 10).
  const faces = doc.results.get(box.name).shape.faces;
  const top = faces.findIndex((f) => Math.abs(f.center.z - 10) < 1e-9) + 1;
  const g = createSketchGeometry();
  addCircle(g, 0, 0, 2);
  const sk = doc.addObject('sketch', { props: { MapMode: 'FlatFace', Support: { obj: box.name, subs: [`Face${top}`] }, Geometry: g } });
  const ex = doc.addObject('part.extrude', { props: { Base: sk.name, LengthFwd: 3 } });
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  const bb = doc.shapeInfo(ex.name).BoundBox;
  near(bb.ZMin, 10); near(bb.ZMax, 13); near((bb.XMin + bb.XMax) / 2, 5);
});
