import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { typeOf } from '../../src/core/types.js';
import { addRectangle, addCircle, addArc, createSketchGeometry } from '../../src/cad/sketch.js';
import { COMMANDS, workbench } from '../../src/wb/registry.js';
import '../../src/wb/part.js';
import '../../src/wb/sketcher.js';
import { addFeature, addToBody, createBody, activeBody, setActiveBody, bodyFeatures, holeSection, threadSpec, PRIMITIVES } from '../../src/wb/partdesign.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'PD' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b} (tol ${tol})`);
const vol = (doc, n) => doc.shapeInfo(n).Volume;
const box = (doc, n) => doc.shapeInfo(n).BoundBox;
const PI = Math.PI;

/** A sketch made by `draw(geometry)`, put into the active body. */
function sketch(doc, draw, props = {}) {
  const g = createSketchGeometry();
  draw(g);
  const s = doc.addObject('sketch', { props: { MapMode: 'XY', ...props, Geometry: g } });
  addToBody(doc, s.name);
  return s.name;
}
const at = (z) => ({ AttachmentOffset: { base: [0, 0, z], axis: [0, 0, 1], angle: 0 } });

/** Recomputes and fails on any error. */
async function build(doc) {
  const r = await doc.recompute();
  assert.deepEqual(r.errors, [], JSON.stringify(r.errors));
  return r;
}

/** A body with a pad of a rectangle (x0..x1, y0..y1) of height h. */
function block(doc, [x0, y0, x1, y1], h) {
  if (!activeBody(doc)) createBody(doc);
  const s = sketch(doc, (g) => addRectangle(g, x0, y0, x1, y1));
  return addFeature(doc, 'pd.pad', { Profile: s, Length: h }).name;
}

/** The index (1-based, as 'EdgeN') of the straight edge whose ends both satisfy `pred`. */
function edgeWhere(shape, pred) {
  const i = shape.edges.findIndex((e) => [e.startPoint, e.endPoint].every((p) => pred([p.x, p.y, p.z])));
  assert.ok(i >= 0, 'edge not found');
  return `Edge${i + 1}`;
}
function faceWhere(shape, pred) {
  const i = shape.faces.findIndex((f) => pred([f.center.x, f.center.y, f.center.z], f));
  assert.ok(i >= 0, 'face not found');
  return `Face${i + 1}`;
}
const eq = (a, b) => Math.abs(a - b) < 1e-6;

test('pad a rectangle: body, tip, chain and visibility', async () => {
  const doc = newDoc();
  const pad = block(doc, [0, 0, 20, 10], 10);
  const body = activeBody(doc);
  await build(doc);
  near(vol(doc, pad), 2000);
  const bb = box(doc, pad);
  near(bb.ZMin, 0); near(bb.ZMax, 10); near(bb.XLength, 20); near(bb.YLength, 10);
  assert.equal(doc.get(body).props.Tip, pad);
  near(vol(doc, body), 2000);
  const sk = doc.get(pad).props.Profile;
  assert.equal(doc.get(sk).view.Visibility, false);
  assert.deepEqual(doc.get(body).props.Group, [sk, pad]);
  // The sketch shows under the pad, the pad under the body, the body at the root.
  assert.deepEqual(doc.childrenOf(doc.get(body)), [pad]);
  assert.deepEqual(doc.childrenOf(doc.get(pad)), [sk]);
  assert.deepEqual(doc.roots().map((o) => o.name), [body]);
  // A second pad chains on the first and hides it.
  const s2 = sketch(doc, (g) => addRectangle(g, 0, 0, 5, 5), at(10));
  const pad2 = addFeature(doc, 'pd.pad', { Profile: s2, Length: 2, Midplane: true }).name;
  await build(doc);
  assert.equal(doc.get(pad2).props.BaseFeature, pad);
  assert.equal(doc.get(pad).view.Visibility, false);
  near(vol(doc, body), 2000 + 25);
  assert.deepEqual(bodyFeatures(doc, body), [pad, pad2]);
});

test('pad types: two lengths, reversed, taper, custom direction', async () => {
  const doc = newDoc();
  createBody(doc);
  const s = sketch(doc, (g) => addRectangle(g, 0, 0, 10, 10));
  const pad = addFeature(doc, 'pd.pad', { Profile: s, Type: 'TwoLengths', Length: 4, Length2: 6 }).name;
  await build(doc);
  near(vol(doc, pad), 1000);
  near(box(doc, pad).ZMin, -6); near(box(doc, pad).ZMax, 4);
  doc.setProp(pad, 'Type', 'Length'); doc.setProp(pad, 'Reversed', true);
  await build(doc);
  near(box(doc, pad).ZMax, 0); near(box(doc, pad).ZMin, -4);
  doc.setProp(pad, 'Reversed', false); doc.setProp(pad, 'TaperAngle', 10);
  await build(doc);
  const top = 10 - 2 * 4 * Math.tan(10 * PI / 180);
  near(vol(doc, pad), (4 / 3) * (100 + top * top + 10 * top), 1e-5);
  doc.setProp(pad, 'TaperAngle', 0); doc.setProp(pad, 'UseCustomVector', true); doc.setProp(pad, 'Direction', [1, 0, 1]);
  await build(doc);
  // A slanted prism keeps the volume (base × length along the vector × cos).
  near(vol(doc, pad), 100 * 4 * Math.cos(PI / 4), 1e-6);
  near(box(doc, pad).XMax, 10 + 4 * Math.cos(PI / 4));
});

test('pocket a circle through all; up to face and up to first', async () => {
  const doc = newDoc();
  const pad = block(doc, [0, 0, 20, 10], 10);
  const s = sketch(doc, (g) => addCircle(g, 10, 5, 3), at(10));
  const pocket = addFeature(doc, 'pd.pocket', { Profile: s, Type: 'ThroughAll' }).name;
  await build(doc);
  near(vol(doc, pocket), 2000 - PI * 9 * 10, 1e-6);
  assert.equal(doc.results.get(pocket).additive, false);
  near(rep().measureVolume(doc.results.get(pocket).tool) > 0 ? 1 : 0, 1);
  // A pad from z = 20 back down to the block's top face (picked), then the same up to the first face.
  const top = faceWhere(doc.results.get(pad).shape, (c) => eq(c[2], 10));
  const s2 = sketch(doc, (g) => addCircle(g, 3, 3, 2), at(20));
  const up = addFeature(doc, 'pd.pad', { Profile: s2, Type: 'UpToFace', Reversed: true, UpToFace: { obj: pad, subs: [top] } }).name;
  await build(doc);
  near(vol(doc, up), 2000 - PI * 90 + PI * 4 * 10, 1e-6);
  doc.setProp(up, 'Type', 'UpToFirst');
  await build(doc);
  near(vol(doc, up), 2000 - PI * 90 + PI * 4 * 10, 1e-6);
  // A pocket up to the first face from the block's top stops at the bottom (it leaves the material there).
  const s3 = sketch(doc, (g) => addRectangle(g, 15, 2, 18, 8), at(10));
  const p3 = addFeature(doc, 'pd.pocket', { Profile: s3, Type: 'UpToFirst' }).name;
  await build(doc);
  near(vol(doc, p3), 2000 - PI * 90 + PI * 4 * 10 - 18 * 10, 1e-6);
});

test('revolution about the sketch V axis and a groove', async () => {
  const doc = newDoc();
  createBody(doc);
  const s = sketch(doc, (g) => addRectangle(g, 5, 0, 10, 10), { MapMode: 'XZ' });
  const rev = addFeature(doc, 'pd.revolution', { Profile: s, ReferenceAxis: 'V_Axis', Angle: 360 }).name;
  await build(doc);
  near(vol(doc, rev), PI * (100 - 25) * 10, 1e-6);
  doc.setProp(rev, 'Angle', 90); doc.setProp(rev, 'Midplane', true);
  await build(doc);
  near(vol(doc, rev), PI * 75 * 10 / 4, 1e-6);
  near(box(doc, rev).YMin, -box(doc, rev).YMax, 1e-6);
  doc.setProp(rev, 'Angle', 360); doc.setProp(rev, 'Midplane', false);
  const g = sketch(doc, (q) => addRectangle(q, 8, 4, 10, 6), { MapMode: 'XZ' });
  const groove = addFeature(doc, 'pd.groove', { Profile: g, ReferenceAxis: 'Z' }).name;
  await build(doc);
  near(vol(doc, groove), PI * 75 * 10 - PI * (100 - 64) * 2, 1e-6);
});

test('hole: counterbore through all, angled point, cosmetic thread', async () => {
  const doc = newDoc();
  block(doc, [0, 0, 20, 20], 10);
  const s = sketch(doc, (g) => addCircle(g, 10, 10, 1), at(10));
  const hole = addFeature(doc, 'pd.hole', { Profile: s, Diameter: 6, DepthType: 'ThroughAll', DrillPoint: 'Flat', HoleCutType: 'Counterbore', HoleCutDiameter: 10, HoleCutDepth: 3 }).name;
  await build(doc);
  near(vol(doc, hole), 4000 - (PI * 25 * 3 + PI * 9 * 7), 1e-6);
  // Blind 5 mm with a 118° point.
  doc.setProp(hole, 'HoleCutType', 'None'); doc.setProp(hole, 'DepthType', 'Dimension'); doc.setProp(hole, 'Depth', 5); doc.setProp(hole, 'DrillPoint', 'Angled');
  await build(doc);
  const tip = 3 / Math.tan(59 * PI / 180);
  near(vol(doc, hole), 4000 - (PI * 9 * 5 + PI * 9 * tip / 3), 1e-5);
  // Countersink 90°: a cone from 10 to 6 mm over 2 mm.
  doc.setProp(hole, 'DrillPoint', 'Flat'); doc.setProp(hole, 'HoleCutType', 'Countersink'); doc.setProp(hole, 'HoleCutDiameter', 10);
  await build(doc);
  near(vol(doc, hole), 4000 - (PI * 2 / 3 * (25 + 9 + 15) + PI * 9 * 3), 1e-5);
  // M6 cosmetic thread: drilled at the minor diameter, the thread kept in the result.
  doc.setProp(hole, 'HoleCutType', 'None'); doc.setProp(hole, 'Threaded', true); doc.setProp(hole, 'ThreadSize', 'M6'); doc.setProp(hole, 'DepthType', 'ThroughAll');
  await build(doc);
  const t = threadSpec('M6');
  near(vol(doc, hole), 4000 - PI * (t.minor / 2) ** 2 * 10, 1e-5);
  assert.equal(doc.results.get(hole).threads.length, 1);
  near(doc.results.get(hole).threads[0].major, 6);
  assert.deepEqual(holeSection({ HoleCutType: 'None', DrillPoint: 'Flat', DepthType: 'Dimension', Tapered: false }, 4, 1), [[0, 0], [1, 0], [1, -4], [0, -4]]);
});

test('fillet and chamfer on picked edges', async () => {
  const doc = newDoc();
  const pad = block(doc, [0, 0, 20, 10], 10);
  await build(doc);
  const edge = edgeWhere(doc.results.get(pad).shape, ([x, y]) => eq(x, 20) && eq(y, 10));
  const fillet = addFeature(doc, 'pd.fillet', { Base: { obj: pad, subs: [edge] }, Radius: 2 }).name;
  await build(doc);
  near(vol(doc, fillet), 2000 - (4 - PI) * 10, 1e-5);
  assert.equal(doc.get(fillet).props.BaseFeature, pad);
  const edge2 = edgeWhere(doc.results.get(fillet).shape, ([x, y]) => eq(x, 0) && eq(y, 0));
  const chamfer = addFeature(doc, 'pd.chamfer', { Base: { obj: fillet, subs: [edge2] }, Size: 2 }).name;
  await build(doc);
  near(vol(doc, chamfer), 2000 - (4 - PI) * 10 - 20, 1e-5);
  doc.setProp(chamfer, 'ChamferType', 'TwoDistances'); doc.setProp(chamfer, 'Size', 1); doc.setProp(chamfer, 'Size2', 2);
  await build(doc);
  near(vol(doc, chamfer), 2000 - (4 - PI) * 10 - 10, 1e-5);
  doc.setProp(chamfer, 'ChamferType', 'DistanceAndAngle'); doc.setProp(chamfer, 'Size', 2); doc.setProp(chamfer, 'Angle', 45);
  await build(doc);
  near(vol(doc, chamfer), 2000 - (4 - PI) * 10 - 20, 1e-5);
});

test('draft and thickness', async () => {
  const doc = newDoc();
  createBody(doc);
  const cube = addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10 }).name;
  await build(doc);
  const s = doc.results.get(cube).shape;
  const sides = s.faces.map((f, i) => [f, i]).filter(([f]) => Math.abs(f.normalAt(f.center).z) < 0.5).map(([, i]) => `Face${i + 1}`);
  assert.equal(sides.length, 4);
  const draft = addFeature(doc, 'pd.draft', { Base: { obj: cube, subs: sides }, Angle: 5 }).name;
  await build(doc);
  const a = 10 - 2 * 10 * Math.tan(5 * PI / 180);
  near(vol(doc, draft), (10 / 3) * (100 + a * a + 10 * a), 1e-6);
  // Thickness on the undrafted cube: delete the draft, open the top face.
  doc.removeObjects([draft]);
  assert.equal(doc.get(activeBody(doc)).props.Tip, cube);
  const top = faceWhere(doc.results.get(cube).shape, (c) => eq(c[2], 10));
  const shell = addFeature(doc, 'pd.thickness', { Base: { obj: cube, subs: [top] }, Value: 1, Join: 'Intersection' }).name;
  await build(doc);
  near(vol(doc, shell), 1000 - 8 * 8 * 9, 1e-6);
});

test('linear and polar patterns repeat the tool', async () => {
  const doc = newDoc();
  block(doc, [0, 0, 60, 20], 5);
  const s = sketch(doc, (g) => addCircle(g, 5, 10, 2), at(5));
  const boss = addFeature(doc, 'pd.pad', { Profile: s, Length: 5 }).name;
  const lin = addFeature(doc, 'pd.linearPattern', { Originals: [boss], Direction: 'X', Length: 40, Occurrences: 3 }).name;
  await build(doc);
  const tool = PI * 4 * 5;
  near(vol(doc, lin), 6000 + 3 * tool, 1e-5);
  near(box(doc, lin).ZMax, 10);
  // The H axis of the boss's sketch is X too.
  doc.setProp(lin, 'Direction', 'H_Axis');
  await build(doc);
  near(vol(doc, lin), 6000 + 3 * tool, 1e-5);

  const doc2 = newDoc();
  createBody(doc2);
  const disk = sketch(doc2, (g) => addCircle(g, 0, 0, 30));
  addFeature(doc2, 'pd.pad', { Profile: disk, Length: 5 });
  const hs = sketch(doc2, (g) => addCircle(g, 20, 0, 2), at(5));
  const pocket = addFeature(doc2, 'pd.pocket', { Profile: hs, Type: 'ThroughAll' }).name;
  const polar = addFeature(doc2, 'pd.polarPattern', { Originals: [pocket], Axis: 'Z', Angle: 360, Occurrences: 6 }).name;
  await build(doc2);
  near(vol(doc2, polar), PI * 900 * 5 - 6 * PI * 4 * 5, 1e-5);
});

test('mirrored and multi-transform', async () => {
  const doc = newDoc();
  block(doc, [-20, -10, 20, 10], 5);
  const s = sketch(doc, (g) => addCircle(g, 10, 0, 2), at(5));
  const boss = addFeature(doc, 'pd.pad', { Profile: s, Length: 5 }).name;
  const mir = addFeature(doc, 'pd.mirrored', { Originals: [boss], MirrorPlane: 'YZ' }).name;
  await build(doc);
  near(vol(doc, mir), 4000 + 2 * PI * 20, 1e-5);
  // The sketch's V axis is the same plane.
  doc.setProp(mir, 'MirrorPlane', 'V_Axis');
  await build(doc);
  near(vol(doc, mir), 4000 + 2 * PI * 20, 1e-5);

  const doc2 = newDoc();
  block(doc2, [0, 0, 40, 40], 5);
  const s2 = sketch(doc2, (g) => addCircle(g, 5, 5, 2), at(5));
  const b2 = addFeature(doc2, 'pd.pad', { Profile: s2, Length: 5 }).name;
  const mt = addFeature(doc2, 'pd.multiTransform', { Originals: [b2], Transformations: [{ type: 'linear', direction: 'X', length: 20, occurrences: 2 }, { type: 'linear', direction: 'Y', length: 20, occurrences: 2 }] }).name;
  await build(doc2);
  near(vol(doc2, mt), 8000 + 4 * PI * 20, 1e-5);
  assert.equal(doc2.results.get(mt).occurrences, 4);
});

test('additive and subtractive primitives', async () => {
  const doc = newDoc();
  createBody(doc);
  const cube = addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10 }).name;
  const cyl = addFeature(doc, 'pd.subtractiveCylinder', { Radius: 2, Height: 20, Placement: { base: [5, 5, -5], axis: [0, 0, 1], angle: 0 } }).name;
  const cone = addFeature(doc, 'pd.additiveCone', { Radius1: 3, Radius2: 0, Height: 4, Placement: { base: [5, 5, 10], axis: [0, 0, 1], angle: 0 } }).name;
  await build(doc);
  near(vol(doc, cube), 1000);
  near(vol(doc, cyl), 1000 - PI * 40, 1e-5);
  near(vol(doc, cone), 1000 - PI * 40 + PI * 12, 1e-4);
  // Every primitive builds, both ways, each on a fresh cube.
  for (const [kind] of PRIMITIVES) {
    const d = newDoc();
    createBody(d);
    const base = addFeature(d, 'pd.additiveBox', { Length: 30, Width: 30, Height: 30, Placement: { base: [-15, -15, -15], axis: [0, 0, 1], angle: 0 } }).name;
    const add = addFeature(d, `pd.additive${kind}`, { Placement: { base: [20, 0, 0], axis: [0, 0, 1], angle: 0 } }).name;
    const sub = addFeature(d, `pd.subtractive${kind}`).name;
    await build(d);
    assert.ok(vol(d, add) > vol(d, base), `${kind} adds`);
    assert.ok(vol(d, sub) < vol(d, add), `${kind} removes`);
  }
  // A subtractive primitive with nothing before it is an error.
  const empty = newDoc();
  createBody(empty);
  const lone = addFeature(empty, 'pd.subtractiveSphere').name;
  await empty.recompute();
  assert.match(empty.results.get(lone).error, /noBaseSolid/);
});

test('loft between squares, pipe along an arc, helix', async () => {
  const doc = newDoc();
  createBody(doc);
  const a = sketch(doc, (g) => addRectangle(g, -5, -5, 5, 5));
  const b = sketch(doc, (g) => addRectangle(g, -3, -3, 3, 3), at(10));
  const loft = addFeature(doc, 'pd.additiveLoft', { Profile: a, Sections: [b], Ruled: true }).name;
  await build(doc);
  near(vol(doc, loft), (10 / 3) * (100 + 36 + 60), 1e-6);

  const doc2 = newDoc();
  createBody(doc2);
  const prof = sketch(doc2, (g) => addCircle(g, 0, 0, 2));
  const path = sketch(doc2, (g) => addArc(g, 20, 0, 20, PI / 2, PI), { MapMode: 'XZ' });
  const pipe = addFeature(doc2, 'pd.additivePipe', { Profile: prof, Spine: { obj: path, subs: [] } }).name;
  await build(doc2);
  near(vol(doc2, pipe), PI * 4 * (PI / 2) * 20, 1e-4);

  const doc3 = newDoc();
  createBody(doc3);
  const ring = sketch(doc3, (g) => addCircle(g, 5, 0, 1), { MapMode: 'XZ' });
  const helix = addFeature(doc3, 'pd.additiveHelix', { Profile: ring, ReferenceAxis: 'V_Axis', Pitch: 5, Height: 10 }).name;
  await build(doc3);
  // The section lies in a plane through the axis: volume = area × the centre's turn length (2 turns of radius 5).
  near(vol(doc3, helix), PI * 1 * 2 * PI * 5 * 2, 1e-2);
  near(box(doc3, helix).ZMax, 11, 1e-3);
});

test('datum plane: a sketch mapped on it pads from there', async () => {
  const doc = newDoc();
  createBody(doc);
  const plane = addFeature(doc, 'pd.datumPlane', { MapMode: 'XY', AttachmentOffset: { base: [0, 0, 15], axis: [0, 0, 1], angle: 0 } }).name;
  const s = sketch(doc, (g) => addCircle(g, 0, 0, 2), { MapMode: 'FlatFace', Support: { obj: plane, subs: ['Face1'] } });
  const pad = addFeature(doc, 'pd.pad', { Profile: s, Length: 5 }).name;
  await build(doc);
  near(vol(doc, pad), PI * 20, 1e-6);
  near(box(doc, pad).ZMin, 15); near(box(doc, pad).ZMax, 20);
  // Datums are in the body's group but never the tip.
  assert.ok(doc.get(activeBody(doc)).props.Group.includes(plane));
  assert.equal(doc.get(activeBody(doc)).props.Tip, pad);
  assert.equal(doc.get(pad).props.BaseFeature, null);
  // A datum line on X used as a polar axis; a datum point at a vertex; a local coordinate system.
  const line = addFeature(doc, 'pd.datumLine', { MapMode: 'X' }).name;
  const pt = addFeature(doc, 'pd.datumPoint', { MapMode: 'Center', Support: [{ obj: pad, subs: [] }] }).name;
  const cs = addFeature(doc, 'pd.localCS', { MapMode: 'XZ' }).name;
  await build(doc);
  assert.deepEqual(doc.results.get(line).axis.dir.map((v) => Math.round(v)), [1, 0, 0]);
  near(doc.results.get(pt).points[0][2], 17.5);
  near(doc.results.get(cs).frame.normal[1], -1);
});

test('shape binder, clone and body boolean', async () => {
  const doc = newDoc();
  const a = createBody(doc).name;
  addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10 });
  const b = createBody(doc).name;
  addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10, Placement: { base: [5, 0, 0], axis: [0, 0, 1], angle: 0 } });
  setActiveBody(doc, a);
  const bool = addFeature(doc, 'pd.boolean', { Type: 'Cut', Bodies: [b] }).name;
  await build(doc);
  near(vol(doc, bool), 500);
  near(vol(doc, a), 500);
  const clone = doc.addObject('pd.clone', { props: { Source: a, Placement: { base: [0, 0, 50], axis: [0, 0, 1], angle: 0 } } }).name;
  const c = createBody(doc, { base: clone }).name;
  const binder = addFeature(doc, 'pd.shapeBinder', { Support: [{ obj: b, subs: [] }] }).name;
  await build(doc);
  near(vol(doc, c), 500);
  near(box(doc, c).ZMin, 50);
  near(vol(doc, binder), 1000);
});

test('undo and redo of addFeature; deleting a feature relinks the chain', async () => {
  const doc = newDoc();
  const pad = block(doc, [0, 0, 10, 10], 10);
  const body = activeBody(doc);
  await build(doc);
  const s = sketch(doc, (g) => addCircle(g, 5, 5, 2), at(10));
  const steps = doc.undoStack.length;
  const pocket = addFeature(doc, 'pd.pocket', { Profile: s, Length: 4 }).name;
  assert.equal(doc.undoStack.length, steps + 1, 'one undo step');
  await build(doc);
  near(vol(doc, body), 1000 - PI * 16, 1e-6);
  doc.undo();
  assert.equal(doc.get(pocket), null);
  assert.equal(doc.get(body).props.Tip, pad);
  assert.equal(doc.get(pad).view.Visibility, true);
  await build(doc);
  near(vol(doc, body), 1000);
  doc.redo();
  assert.equal(doc.get(body).props.Tip, pocket);
  await build(doc);
  near(vol(doc, body), 1000 - PI * 16, 1e-6);
  // A fillet after the pocket; deleting the pocket links the fillet to the pad.
  const edge = edgeWhere(doc.results.get(pocket).shape, ([x, y]) => eq(x, 0) && eq(y, 0));
  const fillet = addFeature(doc, 'pd.fillet', { Base: { obj: pocket, subs: [edge] }, Radius: 1 }).name;
  doc.removeObjects([pocket]);
  assert.equal(doc.get(fillet).props.BaseFeature, pad);
  assert.equal(doc.get(body).props.Tip, fillet);
  assert.ok(!doc.get(body).props.Group.includes(pocket));
});

test('save and load keeps the body, its chain and the active body', async () => {
  const doc = newDoc();
  block(doc, [0, 0, 20, 10], 10);
  const s = sketch(doc, (g) => addCircle(g, 10, 5, 3), at(10));
  addFeature(doc, 'pd.pocket', { Profile: s, Type: 'ThroughAll' });
  await build(doc);
  const body = activeBody(doc);
  const copy = CadDocument.fromJSON(JSON.parse(JSON.stringify(doc.toJSON())), { language: 'en' });
  copy.kernel = rep;
  await build(copy);
  assert.equal(activeBody(copy), body);
  assert.deepEqual(copy.get(body).props.Group, doc.get(body).props.Group);
  near(vol(copy, body), 2000 - PI * 90, 1e-6);
});

test('commands run through the app API; the workbench lists only known commands', async () => {
  const doc = newDoc();
  let selection = [];
  const app = {
    hasDoc: () => true, doc: () => doc, selection: () => selection, selectedObjects: () => [...new Set(selection.map((s) => s.obj))],
    selectionLink: (kind) => { const s = selection.filter((x) => (x.sub ?? '').startsWith(kind)); return s.length ? { obj: s[0].obj, subs: s.map((x) => x.sub) } : null; },
    hasShape: (n) => Boolean(doc.results.get(n)?.shape), transact: (label, fn) => doc.transact(label, fn), recompute: () => doc.recompute(),
    select: (list) => { selection = list.map((x) => ({ obj: x.obj, sub: x.sub ?? null })); }, openTask: () => {}, notify: () => {}, lang: () => 'en',
  };
  await COMMANDS.get('pd.body').run(app);
  const body = activeBody(doc);
  const s = sketch(doc, (g) => addRectangle(g, 0, 0, 10, 10));
  selection = [{ obj: s }];
  assert.equal(COMMANDS.get('pd.pocket').enabled(app), false, 'no solid to pocket yet');
  assert.equal(COMMANDS.get('pd.pad').enabled(app), true);
  const pad = await COMMANDS.get('pd.pad').run(app);
  assert.equal(doc.get(pad).type, 'pd.pad');
  assert.deepEqual(app.selectedObjects(), [pad]);
  near(vol(doc, body), 1000);
  const edge = edgeWhere(doc.results.get(pad).shape, ([x, y]) => eq(x, 10) && eq(y, 10));
  selection = [{ obj: pad, sub: edge }];
  const fillet = await COMMANDS.get('pd.fillet').run(app);
  assert.equal(doc.state.get(fillet), 'ok', doc.results.get(fillet)?.error);
  selection = [{ obj: body }];
  COMMANDS.get('pd.setActive').run(app);
  assert.equal(activeBody(doc), null);
  // Every toolbar and menu entry is a defined command with Korean and English names.
  const wb = workbench('partdesign');
  const ids = [];
  const walk = (items) => { for (const it of items) { if (typeof it === 'string') { if (it !== '-') ids.push(it); } else if (it.flyout) ids.push(...it.flyout); else if (it.sub) walk(it.sub.items); } };
  for (const tb of wb.toolbars) walk(tb.items);
  for (const m of wb.menus) walk(m.items);
  for (const id of ids) { const c = COMMANDS.get(id); assert.ok(c, `command ${id}`); assert.ok(c.ko && c.en, `labels of ${id}`); }
  // Every pd type has labels on itself and its properties.
  for (const id of ids.filter((x) => x.startsWith('pd.') && typeOf(x))) for (const p of typeOf(id).props) assert.ok(p.ko && p.en, `${id}.${p.key}`);
});
