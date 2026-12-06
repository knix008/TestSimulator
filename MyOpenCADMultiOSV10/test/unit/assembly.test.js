// Assembly workbench: the joint solver on real parts (pin in a hole, a slider on a rail), grounding, exploded
// views, the bill of materials, interference volumes and the commands and workbench.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { normalizePlacement } from '../../src/core/placement.js';
import { COMMANDS, workbench, command } from '../../src/wb/registry.js';
import { hasIcon } from '../../src/icons.js';
import '../../src/wb/part.js';
import {
  insertParts, addJoint, solveDocument, bomRows, bomCsv, autoExplodeSteps, readPartFile, insertShape, assemblyOf,
} from '../../src/wb/assembly.js';
import { solveAssembly, jointResiduals, worldFeature, poseOf, rankOf } from '../../src/wb/assembly-solver.js';
import { featureOf, massProperties, symmetricEigen3 } from '../../src/wb/assembly-geom.js';
import { brepText } from '../../src/core/geom.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'A' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-5) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); return r; }
const faceIndex = (doc, name, type) => `Face${doc.results.get(name).shape.faces.findIndex((f) => f.geomType === type) + 1}`;
const feature = (doc, name, sub) => featureOf(rep(), doc.results.get(name).shape, sub);

/** A block with a hole (radius 3 through its middle) and a pin (radius 3, length 20). */
async function pinAndBlock() {
  const doc = newDoc();
  const box = doc.addObject('part.box', { props: { Length: 20, Width: 20, Height: 10 } }).name;
  const drill = doc.addObject('part.cylinder', { props: { Radius: 3, Height: 30, Placement: { base: [10, 10, -10], axis: [0, 0, 1], angle: 0 } } }).name;
  const block = doc.addObject('part.cut', { props: { Base: box, Tool: drill } }).name;
  const pin = doc.addObject('part.cylinder', { props: { Radius: 3, Height: 20 } }).name;
  await build(doc);
  const { assembly, parts } = insertParts(doc, [block, pin]);
  // The pin instance starts somewhere else, tilted.
  doc.setProp(parts[1], 'Placement', { base: [40, -15, 7], axis: [1, 0.3, 0], angle: 35 });
  await build(doc);
  return { doc, assembly, blockPart: parts[0], pinPart: parts[1] };
}

test('revolute joint: a pin goes into the hole, coaxial and centred, and can still turn', async () => {
  const { doc, assembly, blockPart, pinPart } = await pinAndBlock();
  const hole = faceIndex(doc, blockPart, 'CYLINDRE');
  const pinFace = faceIndex(doc, pinPart, 'CYLINDRE');
  const j = addJoint(doc, 'revolute', { obj: blockPart, sub: hole }, { obj: pinPart, sub: pinFace });
  assert.equal(assemblyOf(doc, j).name, assembly);
  await build(doc);
  assert.ok(doc.results.get(j).residual > 1, 'not holding before the solve');
  const out = solveDocument(doc, rep(), assembly);
  assert.ok(out.ok, `residual ${out.residual}`);
  assert.deepEqual(out.moved, [pinPart], 'only the pin moves (the first part is the ground)');
  assert.equal(out.dof, 1, 'the turn about the axis is left');
  await build(doc);
  near(doc.results.get(j).residual, 0, 1e-6);
  const f = feature(doc, pinPart, pinFace);
  near(Math.abs(f.dir[2]), 1, 1e-7);
  near(f.point[0], 10, 1e-6); near(f.point[1], 10, 1e-6); near(f.point[2], 5, 1e-6);
  // The block did not move.
  assert.deepEqual(normalizePlacement(doc.get(blockPart).props.Placement).base, [0, 0, 0]);
  // An axial offset moves the pin along the axis.
  doc.setProp(j, 'Offset', 4);
  await build(doc);
  assert.ok(solveDocument(doc, rep(), assembly).ok);
  await build(doc);
  near(Math.abs(feature(doc, pinPart, pinFace).point[2] - 5), 4, 1e-6);
});

test('revolute joint driven by an angle turns the pin to that angle', async () => {
  const { doc, assembly, blockPart, pinPart } = await pinAndBlock();
  const j = addJoint(doc, 'revolute', { obj: blockPart, sub: faceIndex(doc, blockPart, 'CYLINDRE') }, { obj: pinPart, sub: faceIndex(doc, pinPart, 'CYLINDRE') }, { drive: true, angle: 0 });
  await build(doc);
  assert.ok(solveDocument(doc, rep(), assembly).ok);
  await build(doc);
  const x0 = doc.results.get(j).features.b.xdir;
  doc.setProp(j, 'Angle', 90);
  await build(doc);
  const out = solveDocument(doc, rep(), assembly);
  assert.ok(out.ok);
  assert.equal(out.dof, 0, 'the drive takes the last freedom');
  await build(doc);
  const x1 = doc.results.get(j).features.b.xdir;
  near(x0[0] * x1[0] + x0[1] * x1[1] + x0[2] * x1[2], 0, 1e-6);
});

test('slider joint: a carriage lines up with a rail edge and keeps only the slide', async () => {
  const doc = newDoc();
  const rail = doc.addObject('part.box', { props: { Length: 100, Width: 10, Height: 10 } }).name;
  const cart = doc.addObject('part.box', { props: { Length: 12, Width: 8, Height: 6 } }).name;
  await build(doc);
  const { assembly, parts: [railPart, cartPart] } = insertParts(doc, [rail, cart]);
  doc.setProp(cartPart, 'Placement', { base: [30, 25, 18], axis: [0.2, 1, 0.4], angle: 50 });
  await build(doc);
  // A straight edge along X on each.
  const xEdge = (name) => `Edge${doc.results.get(name).shape.edges.findIndex((e) => e.geomType === 'LINE' && Math.abs(e.endPoint.x - e.startPoint.x) > 1) + 1}`;
  const railEdge = xEdge(railPart);
  const cartEdge = `Edge${doc.results.get(cartPart).shape.edges.findIndex((e) => e.geomType === 'LINE' && Math.abs(e.length - 12) < 1e-9) + 1}`;
  addJoint(doc, 'slider', { obj: railPart, sub: railEdge }, { obj: cartPart, sub: cartEdge });
  await build(doc);
  const out = solveDocument(doc, rep(), assembly);
  assert.ok(out.ok, `residual ${out.residual}`);
  assert.equal(out.dof, 1, 'one slide left');
  await build(doc);
  const A = feature(doc, railPart, railEdge); const B = feature(doc, cartPart, cartEdge);
  near(Math.abs(B.dir[0]), 1, 1e-7);
  // Collinear: the carriage edge's middle lies on the rail edge's line.
  const d = B.point.map((v, i) => v - A.point[i]);
  near(Math.hypot(d[1], d[2]), 0, 1e-6);
  // Rotation locked: the x directions agree.
  near(Math.abs(A.xdir[0] * B.xdir[0] + A.xdir[1] * B.xdir[1] + A.xdir[2] * B.xdir[2]), 1, 1e-6);
});

test('fixed, planar, distance, ball, parallel, perpendicular and angle joints hold after solving', async () => {
  const cases = [
    ['fixed', 'PLANE', 'PLANE', {}],
    ['planar', 'PLANE', 'PLANE', { offset: 2 }],
    ['distance', 'PLANE', 'PLANE', { offset: 7 }],
    ['parallel', 'PLANE', 'PLANE', {}],
    ['perpendicular', 'PLANE', 'PLANE', {}],
    ['angle', 'PLANE', 'PLANE', { angle: 30 }],
  ];
  for (const [type, t1, t2, opts] of cases) {
    const doc = newDoc();
    const a = doc.addObject('part.box', { props: { Length: 20, Width: 20, Height: 5 } }).name;
    const b = doc.addObject('part.box', { props: { Length: 6, Width: 6, Height: 6 } }).name;
    await build(doc);
    const { assembly, parts } = insertParts(doc, [a, b]);
    doc.setProp(parts[1], 'Placement', { base: [12, -8, 20], axis: [1, 1, 0.2], angle: 25 });
    await build(doc);
    const j = addJoint(doc, type, { obj: parts[0], sub: faceIndex(doc, parts[0], t1) }, { obj: parts[1], sub: faceIndex(doc, parts[1], t2) }, opts);
    await build(doc);
    const out = solveDocument(doc, rep(), assembly);
    assert.ok(out.ok, `${type}: residual ${out.residual}`);
    await build(doc);
    near(doc.results.get(j).residual, 0, 1e-6);
  }
  // Ball: two vertices meet.
  const doc = newDoc();
  const s1 = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } }).name;
  const s2 = doc.addObject('part.sphere', { props: { Radius: 3 } }).name;
  await build(doc);
  const { assembly, parts } = insertParts(doc, [s1, s2]);
  doc.setProp(parts[1], 'Placement', { base: [30, 30, 30], axis: [0, 0, 1], angle: 0 });
  await build(doc);
  addJoint(doc, 'ball', { obj: parts[0], sub: 'Vertex1' }, { obj: parts[1], sub: faceIndex(doc, parts[1], 'SPHERE') });
  await build(doc);
  const out = solveDocument(doc, rep(), assembly);
  assert.ok(out.ok);
  assert.equal(out.dof, 3, 'three turns left');
});

test('a grounded part stays put; the solver moves the other one', async () => {
  const { doc, assembly, blockPart, pinPart } = await pinAndBlock();
  doc.setProp(assembly, 'Ground', pinPart);
  addJoint(doc, 'revolute', { obj: blockPart, sub: faceIndex(doc, blockPart, 'CYLINDRE') }, { obj: pinPart, sub: faceIndex(doc, pinPart, 'CYLINDRE') });
  await build(doc);
  const pinBefore = normalizePlacement(doc.get(pinPart).props.Placement);
  const out = solveDocument(doc, rep(), assembly);
  assert.ok(out.ok);
  assert.deepEqual(out.moved, [blockPart]);
  assert.deepEqual(normalizePlacement(doc.get(pinPart).props.Placement), pinBefore);
});

test('the pure solver: residuals, rank and an over-constrained case', () => {
  const plane = { kind: 'plane', point: [0, 0, 0], dir: [0, 0, 1], xdir: [1, 0, 0] };
  const r = jointResiduals('planar', plane, { ...plane, point: [3, 4, 2] }, { offset: 2 });
  assert.ok(r.every((v) => Math.abs(v) < 1e-12));
  assert.equal(rankOf([[1, 0], [2, 0], [0, 0]]), 1);
  const parts = [{ name: 'a', placement: null, fixed: true }, { name: 'b', placement: { base: [5, 5, 5], axis: [0, 0, 1], angle: 0 } }];
  const point = { kind: 'point', point: [0, 0, 0], dir: [0, 0, 1], xdir: [1, 0, 0] };
  // Two distances from one point that cannot both hold.
  const bad = solveAssembly(parts, [
    { type: 'distance', a: { part: 'a', feature: point }, b: { part: 'b', feature: point }, offset: 5 },
    { type: 'ball', a: { part: 'a', feature: point }, b: { part: 'b', feature: point } },
  ]);
  assert.equal(bad.ok, false);
  const good = solveAssembly(parts, [{ type: 'ball', a: { part: 'a', feature: point }, b: { part: 'b', feature: point } }]);
  assert.ok(good.ok);
  const w = worldFeature(point, poseOf(good.placements.b));
  near(Math.hypot(...w.point), 0, 1e-9);
});

test('exploded view, bill of materials, CSV and interference', async () => {
  const doc = newDoc();
  const a = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } }).name;
  const b = doc.addObject('part.cylinder', { props: { Radius: 2, Height: 5 } }).name;
  await build(doc);
  const { assembly, parts } = insertParts(doc, [a, a, b]);
  assert.equal(parts.length, 3);
  await build(doc);
  // The second copy of the box sits beside the first.
  assert.ok(normalizePlacement(doc.get(parts[1]).props.Placement).base[0] >= 10);
  // The cylinder (at the origin) overlaps a quarter of itself with the first box: 2² π × 5 / 4.
  const inter = doc.addObject('asm.interference', { props: { Parts: parts } }).name;
  await build(doc);
  const pairs = doc.results.get(inter).pairs;
  assert.equal(pairs.length, 1);
  near(pairs[0].volume, (Math.PI * 4 * 5) / 4, 1e-3);
  // BOM: the box twice, the cylinder once.
  const rows = bomRows(doc, assembly);
  assert.deepEqual(rows.map((r) => r.quantity), [2, 1]);
  near(rows[0].volume, 1000, 1e-6);
  const csv = bomCsv(rows, 'en');
  assert.match(csv, /^Item,Name,Source,Kind,Quantity,Volume \(mm³\),Instances\r\n1,Cube,Box,part\.box,2,1000,/);
  assert.match(bomCsv(rows, 'ko'), /^번호,이름/);
  // Exploded view: the parts move apart, and the factor scales it.
  const steps = autoExplodeSteps(doc, assembly);
  assert.ok(steps.length >= 2);
  const ev = doc.addObject('asm.explodedView', { props: { Assembly: assembly, Steps: steps } }).name;
  await build(doc);
  const exploded = doc.shapeInfo(ev).BoundBox;
  doc.setProp(ev, 'Factor', 0);
  await build(doc);
  const together = doc.shapeInfo(ev).BoundBox;
  assert.ok(exploded.DiagonalLength > together.DiagonalLength + 5);
  assert.ok(doc.results.get(ev).lines.length === 0);
});

test('a part from a BREP file and a sub-assembly as a part', async () => {
  const doc = newDoc();
  const R = rep();
  const text = brepText(R, R.makeBox([0, 0, 0], [3, 4, 5]));
  const shape = await readPartFile(R, 'block.brep', new TextEncoder().encode(text));
  const p = insertShape(doc, R, shape, { label: 'block', file: 'C:/parts/block.brep' });
  await build(doc);
  near(doc.shapeInfo(p).Volume, 60, 1e-6);
  const asm = assemblyOf(doc, p).name;
  const rows = bomRows(doc, asm);
  assert.equal(rows[0].name, 'block.brep');
  assert.equal(rows[0].kind, 'file');
  // The assembly inserted into another assembly: one instance holding all of it.
  const { parts } = insertParts(doc, [asm], { assembly: null });
  await build(doc);
  near(doc.shapeInfo(parts[0]).Volume, 60, 1e-6);
});

test('mass properties: a box has the textbook inertia', () => {
  const R = rep();
  const m = massProperties(R, R.makeBox([0, 0, 0], [2, 4, 6]));
  near(m.volume, 48, 1e-9);
  assert.deepEqual(m.com.map((v) => Math.round(v * 1e9) / 1e9), [1, 2, 3]);
  near(m.inertia[0][0], (48 * (16 + 36)) / 12, 1e-6);
  near(m.inertia[0][1], 0, 1e-6);
  const e = symmetricEigen3([[2, 1, 0], [1, 2, 0], [0, 0, 5]]);
  e.values.forEach((v, i) => near(v, [1, 3, 5][i], 1e-9));
});

test('the assembly workbench: commands, icons and texts', () => {
  const wb = workbench('assembly');
  assert.ok(wb);
  assert.equal(wb.order, 65);
  assert.equal(wb.icon, 'asmWorkbench');
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('asm.'));
  assert.ok(ids.length >= 20, `${ids.length} commands`);
  for (const id of ids) {
    const c = command(id);
    assert.ok(c.icon.startsWith('asm') && hasIcon(c.icon), `${id}: ${c.icon}`);
    assert.ok(/[가-힣]/.test(c.ko) && c.en && !/[가-힣]/.test(c.en), `${id}: names`);
  }
  assert.equal(new Set(ids.map((id) => command(id).icon)).size, ids.length, 'one icon per command');
});

test('planar joint from faces at exactly right angles (a start with no slope) still solves', async () => {
  const doc = newDoc();
  const a = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } }).name;
  const b = doc.addObject('part.box', { props: { Length: 4, Width: 4, Height: 4 } }).name;
  await build(doc);
  const { assembly, parts } = insertParts(doc, [a, b]);
  await build(doc);
  const faces = (n) => doc.results.get(n).shape.faces.map((f) => f.normalAt(f.center).toTuple());
  const top = `Face${faces(parts[0]).findIndex((v) => v[2] > 0.9) + 1}`;
  const side = `Face${faces(parts[1]).findIndex((v) => v[0] < -0.9) + 1}`;
  const j = addJoint(doc, 'planar', { obj: parts[0], sub: top }, { obj: parts[1], sub: side });
  await build(doc);
  const out = solveDocument(doc, rep(), assembly);
  assert.ok(out.ok, `residual ${out.residual}`);
  await build(doc);
  near(doc.results.get(j).residual, 0, 1e-6);
  // The faces now face each other.
  const fb = feature(doc, parts[1], side);
  near(fb.dir[2], -1, 1e-7);
  near(fb.point[2], 10, 1e-6);
});

test('joint and part commands through a stand-in app', async () => {
  const doc = newDoc();
  const box = doc.addObject('part.box', {}).name;
  const cyl = doc.addObject('part.cylinder', {}).name;
  await build(doc);
  const reports = []; const notes = [];
  const app = {
    sel: [{ obj: box }, { obj: cyl }],
    hasDoc: () => true, doc: () => doc, lang: () => 'en', R: rep,
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))], selection: () => app.sel,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    transact: (label, fn) => doc.transact(label, fn), recompute: () => doc.recompute(),
    select: (list) => { app.sel = list.map((s) => (typeof s === 'string' ? { obj: s } : s)); },
    report: (t) => reports.push(t), notify: (k, t) => notes.push([k, t]), form: async ({ fields }) => Object.fromEntries(fields.map((f) => [f.key, f.value])),
    saveFile: async (name, data) => ({ name, data }),
  };
  const inserted = await command('asm.insertPart').run(app);
  assert.equal(inserted.parts.length, 2);
  const [p1, p2] = inserted.parts;
  const plane = (n, z) => `Face${doc.results.get(n).shape.faces.findIndex((f) => f.geomType === 'PLANE' && Math.abs(f.normalAt(f.center).z - z) < 1e-9) + 1}`;
  app.sel = [{ obj: p1, sub: plane(p1, 1) }, { obj: p2, sub: plane(p2, -1) }];
  assert.ok(command('asm.joint.planar').enabled(app));
  const j = await command('asm.joint.planar').run(app);
  assert.equal(doc.get(j).type, 'asm.joint');
  near(doc.results.get(j).residual, 0, 1e-6);
  app.sel = [{ obj: p1 }];
  const rows = command('asm.bom').run(app);
  assert.equal(rows.length, 2);
  assert.ok(reports.some((t) => /Bill of materials/.test(t)));
  const saved = await command('asm.bomCsv').run(app);
  assert.match(saved.name, /BOM\.csv$/);
  const inter = await command('asm.interference').run(app);
  assert.ok(Array.isArray(inter.pairs));
  const ev = await command('asm.explodedView').run(app);
  assert.equal(doc.get(ev).type, 'asm.explodedView');
  app.sel = [{ obj: ev }];
  assert.equal(command('asm.explodeToggle').run(app), false, 'hidden: the parts come back');
});
