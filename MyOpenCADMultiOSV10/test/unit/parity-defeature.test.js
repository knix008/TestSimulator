// Part features that need the full kernel (loaded on first use): defeaturing removes picked faces and heals the
// gap; projection on surface lays curves onto a shape's faces along their normals. Loading that kernel takes most of
// this file's time (about 8 s, like the IGES and XT tests in cad-formats.test.js); the checks themselves are quick.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'D' }); d.kernel = rep; d.language = 'en'; return d; };
const add = (doc, type, props = {}) => doc.addObject(type, { props }).name;
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, [], JSON.stringify(r.errors)); return r; }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b} (tol ${tol})`);

test('defeaturing removes a drilled hole and heals the block', { timeout: 120000 }, async () => {
  const doc = newDoc();
  const box = add(doc, 'part.box');
  const pin = add(doc, 'part.cylinder', { Radius: 2, Height: 20, Placement: { base: [5, 5, -5], axis: [0, 0, 1], angle: 0 } });
  const cut = add(doc, 'part.cut', { Base: box, Tool: pin });
  await build(doc);
  near(doc.shapeInfo(cut).Volume, 1000 - Math.PI * 40, 1e-6);
  const shape = doc.results.get(cut).shape;
  const hole = shape.faces.findIndex((f) => f.geomType === 'CYLINDRE' || f.geomType === 'CYLINDER');
  assert.ok(hole >= 0, 'the hole face');
  const n = add(doc, 'part.defeaturing', { Faces: { obj: cut, subs: [`Face${hole + 1}`] } });
  await build(doc);
  near(doc.shapeInfo(n).Volume, 1000, 1e-6);
  assert.equal(doc.results.get(n).shape.faces.length, 6);
});

test('projection on surface puts a circle onto the top of a box', async () => {
  const doc = newDoc();
  const box = add(doc, 'part.box');
  const ring = add(doc, 'part.circle', { Radius: 2, Placement: { base: [5, 5, 20], axis: [0, 0, 1], angle: 0 } });
  const n = add(doc, 'part.projectionOnSurface', { Target: box, Curves: [ring], MaxDistance: 10.5 });
  await build(doc);
  const info = doc.shapeInfo(n).BoundBox;
  near(info.ZMin, 10, 1e-5); near(info.ZMax, 10, 1e-5);
  near(rep().measureShapeLinearProperties(doc.results.get(n).shape).length, 4 * Math.PI, 1e-3);
});
