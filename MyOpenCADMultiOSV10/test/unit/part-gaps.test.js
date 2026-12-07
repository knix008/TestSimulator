// The last Part commands (src/wb/part-gaps.js, src/cad/part-gaps.js): shape info of faces, edges and vertices,
// Set tolerance closing a gap, the persistent section cut, curve networks, and where the commands are.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { brepText } from '../../src/core/geom.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { subShapeInfo, maxTolerance } from '../../src/cad/part-gaps.js';
import { shapeInfoLines } from '../../src/wb/part-gaps.js';

before(async () => { await loadKernel(); });
const newDoc = () => { const d = new CadDocument({ name: 'Gaps' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);

test('shape info: a plane face, a line edge, a circle edge, a cylinder face and a vertex', () => {
  const R = rep();
  const box = R.makeBox([0, 0, 0], [10, 20, 30]);
  const f = subShapeInfo(R, box, 'Face1');
  assert.equal(f.type, 'PLANE'); near(f.area, 600); assert.deepEqual(f.normal, [-1, 0, 0]);
  const e = subShapeInfo(R, box, 'Edge1');
  assert.equal(e.type, 'LINE'); near(e.length, 30);
  const v = subShapeInfo(R, box, 'Vertex1');
  assert.equal(v.point.length, 3);
  const cyl = R.makeCylinder(5, 10);
  const c = subShapeInfo(R, cyl, 'Edge1');
  assert.equal(c.type, 'CIRCLE'); near(c.radius, 5); assert.deepEqual(c.axis.map(Math.abs), [0, 0, 1]);
  const side = subShapeInfo(R, cyl, 'Face1');
  near(side.radius, 5); near(Math.hypot(...side.normal), 1);
  assert.equal(subShapeInfo(R, box, 'Face99'), null);
  const lines = shapeInfoLines({ ...f, obj: 'Box' }, 'en');
  assert.match(lines[0], /^Box\.Face1: Face \(PLANE\)/);
  assert.ok(lines.some((l) => l.startsWith('Normal: (-1, 0, 0)')));
  assert.match(shapeInfoLines(v, 'ko')[0], /꼭짓점/);
});

test('set tolerance: a gap of 0.01 stays open at 0.0001 and closes into a solid at 0.05', async () => {
  const R = rep();
  const box = R.makeBox([0, 0, 0], [10, 10, 10]);
  const faces = box.faces.map((fc) => { const c = fc.center; const z = Array.isArray(c) ? c[2] : c.z; return Math.abs(z - 10) < 1e-9 ? fc.clone().translate([0, 0, 0.01]) : fc.clone(); });
  const doc = newDoc();
  const loose = doc.addObject('part.feature', { props: { Brep: brepText(R, R.makeCompound(faces)) } });
  const t = doc.addObject('part.tolerance', { props: { Base: loose.name, Tolerance: 0.0001 } });
  let r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  assert.equal(doc.results.get(t.name).shape.solids?.length ?? 0, 0, 'still open');
  doc.setProp(t.name, 'Tolerance', 0.05);
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  const out = doc.results.get(t.name).shape;
  assert.equal(out.solids.length, 1, 'closed into a solid');
  near(R.measureVolume(out), 1000, 0.01);
  const tol = doc.get(t.name).props.EdgeTolerance;
  assert.ok(tol >= 0.005 && tol <= 0.05, `edge tolerance ${tol}`);
  near(maxTolerance(R, out, 'edge'), tol);
});

test('set tolerance: Set writes the value to the chosen sub-shapes, Limit lowers and raises into the range', async () => {
  const R = rep();
  const doc = newDoc();
  const box = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  const t = doc.addObject('part.tolerance', { props: { Base: box.name, Mode: 'Set', SubShapes: 'All', Tolerance: 0.05 } });
  let r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  let o = doc.get(t.name).props;
  near(o.VertexTolerance, 0.05); near(o.EdgeTolerance, 0.05); near(o.FaceTolerance, 0.05);
  near(R.measureVolume(doc.results.get(t.name).shape), 1000, 1e-6);
  // Only the edges.
  doc.setProp(t.name, 'SubShapes', 'Edge'); doc.setProp(t.name, 'Tolerance', 0.02);
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  o = doc.get(t.name).props;
  near(o.EdgeTolerance, 0.02); assert.ok(o.VertexTolerance < 1e-6 && o.FaceTolerance < 1e-6, 'vertices and faces untouched');
  // Limit: a shape at 0.05 everywhere brought down to at most 0.01 (lowering is what sewing cannot do).
  const loose = doc.addObject('part.tolerance', { props: { Base: box.name, Mode: 'Set', Tolerance: 0.05 } });
  const lim = doc.addObject('part.tolerance', { props: { Base: loose.name, Mode: 'Limit', MinTolerance: 0.001, Tolerance: 0.01 } });
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  o = doc.get(lim.name).props;
  near(o.VertexTolerance, 0.01); near(o.EdgeTolerance, 0.01); near(o.FaceTolerance, 0.01);
  // … and a tight one raised to the minimum.
  doc.setProp(lim.name, 'Base', box.name);
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  near(doc.get(lim.name).props.EdgeTolerance, 0.001);
});

test('section cut: X and flipped Z planes take away what lies beyond; turning planes off and on', async () => {
  const doc = newDoc();
  const b = doc.addObject('part.box', { props: { Length: 10, Width: 20, Height: 30 } });
  const c = doc.addObject('part.sectionCut', { props: { Objects: [b.name], CutX: true, X: 5, CutZ: true, Z: 10, FlipZ: true } });
  let r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  let bb = doc.shapeInfo(c.name).BoundBox;
  near(bb.XMax, 5); near(bb.ZMin, 10); near(bb.ZMax, 30);
  near(doc.shapeInfo(c.name).Volume, 5 * 20 * 20);
  doc.setProp(c.name, 'CutX', false); doc.setProp(c.name, 'CutZ', false);
  r = await doc.recompute();
  assert.ok(r.errors.length, 'no plane is an error');
  doc.setProp(c.name, 'CutY', true); doc.setProp(c.name, 'Y', 15); doc.setProp(c.name, 'FlipY', true);
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  bb = doc.shapeInfo(c.name).BoundBox;
  near(bb.YMin, 15); near(bb.YMax, 20);
});

test('curve network: the chosen edges of a box, following it', async () => {
  const doc = newDoc();
  const b = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  const n = doc.addObject('part.curveNet', { props: { Edges: [{ obj: b.name, subs: ['Edge1', 'Edge2', 'Edge3'] }] } });
  let r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  const s = doc.results.get(n.name).shape;
  assert.equal(s.edges.length, 3); assert.equal(s.faces?.length ?? 0, 0);
  doc.setProp(b.name, 'Height', 40);
  r = await doc.recompute();
  near(doc.shapeInfo(n.name).BoundBox.ZMax, 40);
});

test('the commands are in the Part workbench: selection filter toolbar and menu', () => {
  const wb = WORKBENCHES.get('part');
  const bar = wb.toolbars.find((t) => t.id === 'part.selFilter');
  assert.deepEqual(bar.items, ['part.selFilter.vertex', 'part.selFilter.edge', 'part.selFilter.face', 'part.selFilter.none', 'part.boxSelection']);
  const inMenus = new Set();
  const walk = (items) => { for (const it of items ?? []) { if (typeof it === 'string') inMenus.add(it); else if (it?.sub) walk(it.sub.items); } };
  for (const m of wb.menus) walk(m.items);
  for (const id of ['part.selFilter.vertex', 'part.selFilter.none', 'part.boxSelection', 'part.shapeInfo', 'part.toleranceSet', 'part.sectionCutBox', 'part.pickCurveNet', 'part.importCurveNet']) {
    const c = COMMANDS.get(id);
    assert.ok(c?.ko && c.en && c.tipKo && c.tipEn, `${id} labelled`);
    assert.ok(inMenus.has(id), `${id} in the Part menu`);
  }
});
