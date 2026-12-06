import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { evaluate, parseExpression, references } from '../../src/core/expr.js';
import { parseQuantity } from '../../src/core/units.js';
import { compose, inverse, placementMatrix, fromEuler, toEuler, applyPoint } from '../../src/core/placement.js';
import '../../src/wb/part.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'Test' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);

test('units: lengths and angles in base units', () => {
  near(parseQuantity('2.5 cm'), 25);
  near(parseQuantity('1in'), 25.4);
  near(parseQuantity('1 ft 3 in'), 381);
  near(parseQuantity('90°', 'angle'), 90);
  near(parseQuantity('3.14159265358979 rad', 'angle'), 180, 1e-9);
  assert.ok(Number.isNaN(parseQuantity('3 kg', 'length')));
});

test('expressions: arithmetic, units, functions, conditionals', () => {
  near(evaluate('2 + 3 * 4'), 14);
  near(evaluate('(2 + 3) * 4'), 20);
  near(evaluate('2^3^2'), 512);
  near(evaluate('10 mm + 1 cm'), 20);
  near(evaluate('sin(30)'), 0.5);
  near(evaluate('atan2(1, 1)'), 45);
  near(evaluate('max(1, 5, 3) + min(4, 2)'), 7);
  near(evaluate('3 > 2 ? 10 : 20'), 10);
  near(evaluate('-2 ^ 2'), -4);
  near(evaluate('=pi'), Math.PI);
  assert.throws(() => parseExpression('2 +'), /unexpected end/);
  assert.deepEqual(references('Box.Length + <<My box>>.Width * Sheet.A1'), [{ name: 'Box' }, { label: 'My box' }, { name: 'Sheet' }]);
});

test('placement math: compose, inverse, Euler angles', () => {
  const a = { base: [10, 0, 0], axis: [0, 0, 1], angle: 90 };
  const p = applyPoint(a, [1, 0, 0]);
  near(p[0], 10); near(p[1], 1); near(p[2], 0);
  const back = compose(inverse(a), a);
  near(back.angle, 0); near(back.base[0], 0);
  const e = fromEuler(30, 20, 10);
  const r = toEuler(e);
  near(r.yaw, 30); near(r.pitch, 20); near(r.roll, 10);
  assert.equal(placementMatrix(a).length, 16);
});

test('a box: volume, placement and an expression bound to another object', async () => {
  const doc = newDoc();
  const box = doc.addObject('part.box', { props: { Length: 10, Width: 20, Height: 30 } });
  const cyl = doc.addObject('part.cylinder', { props: { Radius: 2 } });
  doc.setExpression(cyl.name, 'Height', `${box.name}.Height * 2`);
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  near(doc.shapeInfo(box.name).Volume, 6000, 1e-6);
  near(cyl.props.Height, 60);
  near(doc.shapeInfo(cyl.name).Volume, Math.PI * 4 * 60, 1e-4);
  // Changing the box rebuilds the cylinder through the expression.
  doc.setProp(box.name, 'Height', 5);
  await doc.recompute();
  near(cyl.props.Height, 10);
});

test('booleans, fillet on picked edges, undo/redo', async () => {
  const doc = newDoc();
  const box = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  const cyl = doc.addObject('part.cylinder', { props: { Radius: 2, Height: 20, Placement: { base: [5, 5, -5], axis: [0, 0, 1], angle: 0 } } });
  const cut = doc.addObject('part.cut', { props: { Base: box.name, Tool: cyl.name } });
  await doc.recompute();
  near(doc.shapeInfo(cut.name).Volume, 1000 - Math.PI * 4 * 10, 1e-4);
  assert.deepEqual(doc.roots().map((o) => o.name), [cut.name]);
  const fillet = doc.addObject('part.fillet', { props: { Base: { obj: box.name, subs: ['Edge1'] }, Radius: 1 } });
  await doc.recompute();
  assert.equal(doc.state.get(fillet.name), 'ok', doc.results.get(fillet.name)?.error);
  near(doc.shapeInfo(fillet.name).Volume, 1000 - (1 - Math.PI / 4) * 10, 1e-3);
  doc.undo();
  assert.equal(doc.get(fillet.name), null);
  doc.redo();
  assert.ok(doc.get(fillet.name));
});

test('primitives all build', async () => {
  const doc = newDoc();
  for (const t of ['part.sphere', 'part.cone', 'part.torus', 'part.tube', 'part.prism', 'part.wedge', 'part.ellipsoid', 'part.plane', 'part.regularPolygon', 'part.circle', 'part.ellipse', 'part.line', 'part.point', 'part.helix', 'part.spiral']) doc.addObject(t);
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  near(doc.shapeInfo('Cone').Volume, (Math.PI * 10 / 3) * (4 + 8 + 16), 1e-3);
  near(doc.shapeInfo('Tube').Volume, Math.PI * (25 - 4) * 10, 1e-4);
  near(doc.shapeInfo('Prism').Volume, (6 * 4 * Math.sin(Math.PI / 3) / 2) * 10, 1e-4);
});

test('extrude and revolve a face; loft between two circles', async () => {
  const doc = newDoc();
  const plane = doc.addObject('part.plane', { props: { Length: 4, Width: 5 } });
  const ex = doc.addObject('part.extrude', { props: { Base: plane.name, LengthFwd: 3 } });
  const c1 = doc.addObject('part.circle', { props: { Radius: 2 } });
  const c2 = doc.addObject('part.circle', { props: { Radius: 2, Placement: { base: [0, 0, 10], axis: [0, 0, 1], angle: 0 } } });
  const loft = doc.addObject('part.loft', { props: { Sections: [c1.name, c2.name] } });
  const tapered = doc.addObject('part.extrude', { props: { Base: plane.name, LengthFwd: 2, TaperAngle: 10 } });
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  near(doc.shapeInfo(ex.name).Volume, 60);
  near(doc.shapeInfo(loft.name).Volume, Math.PI * 4 * 10, 1e-3);
  assert.ok(doc.shapeInfo(tapered.name).Volume < 40);
});

test('saving and loading keeps objects, links and expressions', async () => {
  const doc = newDoc();
  const box = doc.addObject('part.box');
  const cyl = doc.addObject('part.cylinder');
  doc.setExpression(cyl.name, 'Radius', `${box.name}.Length / 4`);
  doc.addObject('part.fuse', { props: { Shapes: [box.name, cyl.name] } });
  const text = JSON.stringify(doc.toJSON());
  const copy = CadDocument.fromJSON(JSON.parse(text));
  copy.kernel = rep;
  const r = await copy.recompute();
  assert.deepEqual(r.errors, []);
  assert.equal(copy.get(cyl.name).props.Radius, 2.5);
  assert.deepEqual(copy.get('Fusion').props.Shapes, [box.name, cyl.name]);
});

test('renaming an object rewrites links and expressions', () => {
  const doc = newDoc();
  const box = doc.addObject('part.box');
  const cyl = doc.addObject('part.cylinder');
  doc.setExpression(cyl.name, 'Radius', `${box.name}.Length / 4`);
  doc.addObject('part.cut', { props: { Base: box.name, Tool: cyl.name } });
  doc.renameObject(box.name, 'Block');
  assert.equal(doc.get('Cut').props.Base, 'Block');
  assert.equal(doc.get(cyl.name).expr.Radius, 'Block.Length / 4');
});
