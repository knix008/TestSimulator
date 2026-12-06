// Sheet metal workbench: walls (flanges), bend allowances and the flat pattern, DXF / SVG of the flat pattern,
// hems, solids turned into sheet metal, and the document types built from sketches and picked edges.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { isValidShape, measureShape } from '../../src/core/geom.js';
import { createSketchGeometry, addRectangle, addCircle, addLine } from '../../src/cad/sketch.js';
import '../../src/wb/index.js';
import { COMMANDS, workbench } from '../../src/wb/registry.js';
import { WORKBENCH_IDS } from '../../src/domain/settings.js';
import * as SM from '../../src/cad/sheetmetal.js';
import { buildSheet, flatEntities, flatSvg } from '../../src/cad/sheetmetal-build.js';
import { sheetEdgeName, sheetFaceName, sheetFromSolid, ripEdges } from '../../src/wb/sheetmetal.js';
import { writeDxf } from '../../src/io/draft-formats.js';
import { readDxf } from '../../src/cad/dxf-read.js';

before(async () => { await loadKernel(); });

const XY = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
const near = (a, b, tol = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${what} ${a} != ${b}`);
const BA = (theta, R, T, K) => (Math.PI / 180) * theta * (R + K * T);
const plate = (L = 100, W = 60, defaults = {}) => SM.plateModel([SM.rectLoop(0, 0, L, W)], XY, { thickness: 2, radius: 2, k: 0.44, ...defaults });
const size = (shape) => measureShape(rep(), shape).box.size;
/** The area of the largest face square to the sheet (the flat blank). */
function blankArea(shape, n = [0, 0, 1]) {
  let best = 0;
  for (const f of shape.faces) {
    if (f.geomType !== 'PLANE') continue;
    const m = f.normalAt(f.center).toTuple();
    if (Math.abs(m[0] * n[0] + m[1] * n[1] + m[2] * n[2]) < 0.9999) continue;
    best = Math.max(best, rep().measureArea(f.clone()));
  }
  return best;
}

test('a wall on an edge: the volume is the plate, the bend ring sector and the straight wall', () => {
  const T = 2; const R = 2;
  const m = plate();
  const bend = SM.addWall(m, 1, 0, { length: 30, angle: 90, radius: R, position: 'materialOutside', up: true });
  const { shape } = buildSheet(rep(), m);
  assert.ok(isValidShape(rep(), shape), 'a valid solid');
  assert.equal(shape.solids.length, 1, 'one solid');
  const expected = 100 * 60 * T + (Math.PI / 4) * ((R + T) ** 2 - R ** 2) * 100 + 30 * T * 100;
  near(measureShape(rep(), shape).volume, expected, 1e-6, 'volume');
  // Material outside: the wall stands outside the plate's edge (y from −(R + T)), up to T + R + 30.
  const box = measureShape(rep(), shape).box;
  near(box.min[1], -(R + T), 1e-6, 'outer face'); near(box.max[2], T + R + 30, 1e-6, 'height');
  assert.equal(bend.kind, 'wall');
  // Material inside keeps the plate's outer size: the plate is trimmed back by R + T.
  const m2 = plate();
  SM.addWall(m2, 1, 0, { length: 30, angle: 90, radius: R, position: 'materialInside', lengthType: 'outer', up: true });
  const b2 = measureShape(rep(), buildSheet(rep(), m2).shape).box;
  near(b2.min[1], 0, 1e-6, 'flush with the edge'); near(b2.max[2], 30, 1e-6, 'outer height = length');
});

test('the flat length is the straight parts plus the bend allowances π/180·θ·(R + K·T)', () => {
  const T = 2; const R = 2; const K = 0.44;
  const m = plate(100, 60);
  SM.addWall(m, 1, 0, { length: 30, angle: 90, radius: R, up: true });
  SM.addWall(m, 1, 2, { length: 20, angle: 120, radius: 3, up: false });
  const flat = buildSheet(rep(), m, { flat: true }).shape;
  const expected = 30 + BA(90, R, T, K) + 60 + BA(120, 3, T, K) + 20;
  near(size(flat)[1], expected, 1e-6, 'flat length');
  near(size(flat)[0], 100, 1e-6, 'flat width');
  near(size(flat)[2], T, 1e-9, 'flat thickness');
  near(SM.flatExtent(m).size[1], expected, 1e-9, 'model extent');
  // A bent profile from an open polyline: the sides less their setbacks, plus the bend allowances.
  const p = SM.profileModel([[0, 0], [50, 0], [50, 30], [90, 30]], XY, { thickness: 1.5, radius: 1, k: 0.4 }, { width: 25 });
  const flatP = buildSheet(rep(), p, { flat: true }).shape;
  // Turning left with the material on the left is an "up" bend (outside setback R + T), then right ("down", R).
  const ossb = 2.5; const issb = 1;
  const straight = (50 - ossb) + (30 - ossb - issb) + (40 - issb);
  near(size(flatP)[0], straight + BA(90, 1, 1.5, 0.4) * 2, 1e-6, 'profile flat length');
  near(size(buildSheet(rep(), p).shape)[0], 90, 1e-6, 'the formed profile keeps the sketch size');
});

test('K-factor by material and from the r/T table', () => {
  const alu = plate(100, 60, { kMode: 'material', material: 'aluminum' });
  near(SM.bendAllowance(alu, 90, 2), BA(90, 2, 2, 0.43), 1e-12, 'aluminium K');
  const table = plate(100, 60, { kMode: 'table', kTable: '0.5:0.3, 1:0.4, 2:0.5' });
  near(SM.kFactorOf(table, 90, 2), 0.4, 1e-12, 'r/T = 1');
  near(SM.kFactorOf(table, 90, 3), 0.45, 1e-12, 'r/T = 1.5 between rows');
  SM.addWall(table, 1, 0, { length: 30, angle: 90, radius: 3, up: true });
  near(size(buildSheet(rep(), table, { flat: true }).shape)[1], 60 + 30 + BA(90, 3, 2, 0.45), 1e-6, 'flat length with the table');
});

test('the flat pattern area is the blank: walls, bend strips, less the holes', () => {
  const T = 2; const R = 2; const K = 0.44;
  const hole = (cx, cy, r) => [{ a: [cx + r, cy], b: [cx - r, cy], m: [cx, cy + r] }, { a: [cx - r, cy], b: [cx + r, cy], m: [cx, cy - r] }];
  const m = SM.plateModel([SM.rectLoop(0, 0, 100, 60), hole(50, 30, 5)], XY, { thickness: T, radius: R, k: K });
  SM.addWall(m, 1, 0, { length: 30, angle: 90, radius: R, up: true, gap1: 10, gap2: 10, relief: 'rect', reliefWidth: 2, reliefDepth: 3 });
  const flat = buildSheet(rep(), m, { flat: true }).shape;
  const reliefs = 2 * 2 * 3; // two reliefs 2 wide, 3 deep into the plate
  const expected = 100 * 60 - Math.PI * 25 + 80 * (BA(90, R, T, K) + 30) - reliefs;
  near(blankArea(flat), expected, 1e-6, 'blank area');
  near(SM.flatAreaEstimate(m), 100 * 60 - Math.PI * 25 + 80 * (BA(90, R, T, K) + 30), 1e-3, 'estimate (no cuts)');
});

test('the flat pattern as DXF: outline, bend up and down lines and notes on their own layers; SVG too', () => {
  const m = plate();
  SM.addWall(m, 1, 0, { length: 30, angle: 90, up: true });
  SM.addWall(m, 1, 2, { length: 20, angle: 45, up: false });
  SM.addForm(m, 1, { type: 'dimple', x: 50, y: 30, rotation: 0, length: 10, width: 10, depth: 2 });
  const { shape, frames } = buildSheet(rep(), m, { flat: true });
  const out = flatEntities(rep(), m, shape, frames);
  const byLayer = (l) => out.entities.filter((e) => e.layerName === l);
  assert.ok(byLayer('OUTLINE').length >= 4, 'outline edges');
  assert.equal(byLayer('BEND_UP').length, 1, 'one up bend line');
  assert.equal(byLayer('BEND_DOWN').length, 1, 'one down bend line');
  assert.equal(byLayer('BEND_NOTES').length, 2, 'a note per bend');
  assert.equal(byLayer('FORMS').length, 1, 'the dimple mark');
  assert.match(byLayer('BEND_NOTES')[0].text, /^UP 90° R2 BA4\.52$/);
  // Bend lines run across the blank, in the middle of the bend strips.
  const up = byLayer('BEND_UP')[0];
  near(Math.hypot(up.end[0] - up.start[0], up.end[1] - up.start[1]), 100, 1e-9, 'bend line length');
  const text = writeDxf({ entities: out.entities, layers: out.layers });
  for (const layer of ['OUTLINE', 'BEND_UP', 'BEND_DOWN', 'BEND_NOTES', 'FORMS']) assert.ok(text.includes(`\n${layer}\n`), `layer ${layer} in the DXF`);
  const back = readDxf(text);
  const layers = new Set(back.modelSpace.map((e) => e.layerName ?? e.layer));
  for (const layer of ['OUTLINE', 'BEND_UP', 'BEND_DOWN', 'BEND_NOTES']) assert.ok(layers.has(layer), `${layer} read back`);
  const svg = flatSvg(out.entities);
  assert.match(svg, /^<\?xml/);
  for (const layer of ['OUTLINE', 'BEND_UP', 'BEND_DOWN', 'BEND_NOTES']) assert.match(svg, new RegExp(`<g id="${layer}"`));
  assert.match(svg, /viewBox="0 0 [\d.]+ [\d.]+"/);
});

test('hems: open (gap), closed and teardrop', () => {
  const T = 2;
  const open = plate(100, 60);
  SM.addHem(open, 1, 0, { type: 'open', length: 8, gap: 3, up: true });
  const so = buildSheet(rep(), open).shape;
  assert.ok(isValidShape(rep(), so) && so.solids.length === 1, 'open hem is one valid solid');
  near(size(so)[2], 2 * T + 3, 1e-6, 'open hem: two sheets and the gap');
  near(measureShape(rep(), so).box.min[1], -(1.5 + T), 1e-6, 'the hem rounds out past the edge by R + T');
  // The folded part lies flat over the sheet, 8 long.
  const fr = SM.panelFrames(open).get(open.bends[0].child).formed;
  near(fr.n[2], -1, 1e-9, 'folded back face down');
  near(fr.o[2], 2 * T + 3, 1e-9, 'its outer face at 2T + gap');
  const closed = plate(100, 60);
  SM.addHem(closed, 1, 0, { type: 'closed', length: 8 });
  const sc = buildSheet(rep(), closed).shape;
  assert.ok(isValidShape(rep(), sc));
  assert.ok(size(sc)[2] < 2 * T + 0.25 * T, `closed hem lies on the sheet (${size(sc)[2]})`);
  const tear = plate(100, 60);
  const b = SM.addHem(tear, 1, 0, { type: 'teardrop', length: 6, radius: 2 });
  assert.ok(b.theta > 180 && b.theta < 270, `teardrop turns past 180° (${b.theta})`);
  const st = buildSheet(rep(), tear).shape;
  assert.ok(isValidShape(rep(), st) && st.solids.length === 1, 'teardrop is one valid solid');
  // Its tip comes back to just above the sheet (a small gap of 5 % of the thickness).
  const F = SM.panelFrames(tear).get(b.child).formed;
  const tip = SM.toWorld(F, [6, 50, T]);
  near(tip[2], T + 0.05 * T, 1e-6, 'tip height');
  // Flat, each hem is its strip and its straight part.
  near(size(buildSheet(rep(), open, { flat: true }).shape)[1], 60 + BA(180, 1.5, T, 0.44) + 8, 1e-6, 'open hem flat length');
});

test('a shelled box turns into sheet metal: valid, same outer size, a bend on each side', () => {
  const R = rep();
  const outer = R.makeBox([0, 0, 0], [80, 50, 30]); const inner = R.makeBox([2, 2, 2], [78, 48, 40]);
  const box = outer.cut(inner);
  const bottom = box.faces.find((f) => f.geomType === 'PLANE' && Math.abs(f.center.z) < 1e-9);
  const m = sheetFromSolid(R, box, bottom, { thickness: 0, radius: 1, k: 0.44 });
  near(m.T, 2, 1e-9, 'thickness measured');
  assert.equal(m.bends.length, 4);
  const { shape } = buildSheet(R, m);
  assert.ok(isValidShape(R, shape), 'valid');
  assert.equal(shape.solids.length, 1, 'one solid');
  const s = size(shape);
  near(s[0], 80, 1e-6); near(s[1], 50, 1e-6); near(s[2], 30, 1e-6);
  // Picking the inside bottom face gives the same part.
  const insideFace = box.faces.find((f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 2) < 1e-9);
  assert.equal(sheetFromSolid(R, box, insideFace, { thickness: 0, radius: 1, k: 0.44 }).bends.length, 4);
  // Flat: the base less its trims, two walls each way with their bends.
  const flat = buildSheet(R, m, { flat: true }).shape;
  const wall = 30 - (1 + 2); const ba = BA(90, 1, 2, 0.44);
  near(size(flat)[0], 80 - 2 * 3 + 2 * (ba + wall), 1e-6, 'flat length');
  // A ripped corner still converts (the narrow slot leaves no wall on its short edges).
  const corner = box.edges.find((e) => e.geomType === 'LINE' && Math.hypot(e.startPoint.x, e.startPoint.y) < 1e-9 && Math.hypot(e.endPoint.x, e.endPoint.y) < 1e-9);
  const ripped = ripEdges(R, box, [corner], 0.5);
  assert.ok(isValidShape(R, ripped));
  assert.ok(measureShape(R, ripped).volume < measureShape(R, box).volume - 1, 'material taken out along the edge');
});

test('corners, corner reliefs, folds, jogs and form tools keep one valid solid', () => {
  const R = rep();
  const box = plate(100, 60, { thickness: 1, radius: 1 });
  for (let i = 0; i < 4; i++) SM.addWall(box, 1, i, { length: 25, angle: 90, radius: 1, position: 'materialInside', lengthType: 'outer', up: true });
  assert.equal(SM.closeCorners(box, { type: 'closed', gap: 0.2 }), 4);
  SM.addForm(box, 1, { type: 'louver', x: 50, y: 30, rotation: 0, length: 20, width: 6, depth: 3 });
  SM.addForm(box, 1, { type: 'emboss', x: 20, y: 20, rotation: 30, length: 15, width: 10, depth: 2 });
  let s = buildSheet(R, box).shape;
  assert.ok(isValidShape(R, s) && s.solids.length === 1, 'closed corners and forms');
  near(size(s)[0], 100, 1e-6);
  const relief = plate(100, 60, { thickness: 1, radius: 1 });
  for (let i = 0; i < 4; i++) SM.addWall(relief, 1, i, { length: 25, angle: 90, radius: 1, up: true });
  assert.equal(SM.addCornerReliefs(relief, { shape: 'round', size: 5 }), 4);
  s = buildSheet(R, relief, { flat: true }).shape;
  assert.ok(isValidShape(R, s) && s.solids.length === 1, 'flat with corner reliefs');
  const jog = plate(120, 40);
  SM.addJog(jog, 1, [60, 0], [0, 1], { offset: 10, angle: 90, radius: 2, up: true });
  s = buildSheet(R, jog).shape;
  assert.ok(isValidShape(R, s) && s.solids.length === 1, 'jog');
  near(size(s)[2], 10 + 2, 1e-6, 'the far side steps up by the offset');
  const fold = plate(120, 40);
  SM.foldPanel(fold, 1, [60, 0], [0, 1], { angle: 90, radius: 2, up: true, position: 'center' });
  near(size(buildSheet(R, fold, { flat: true }).shape)[0], 120, 1e-6, 'a fold on a line keeps the flat length (the strip replaces material)');
});

test('the document types: base wall from a sketch, a wall on a picked edge, extend, unfold and its sketch', async () => {
  const doc = new CadDocument({ name: 'S' }); doc.kernel = rep; doc.language = 'en';
  const g = createSketchGeometry(); addRectangle(g, 0, 0, 100, 60); addCircle(g, 50, 30, 5);
  const sk = doc.addObject('sketch', { props: { MapMode: 'XY', Geometry: g } }).name;
  const base = doc.addObject('sm.baseWall', { props: { Sketch: sk, Thickness: 2, Radius: 2 } }).name;
  let r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  const edge = sheetEdgeName(doc.results.get(base), 1, 0, true);
  assert.match(edge, /^Edge\d+$/);
  const wall = doc.addObject('sm.wall', { props: { Base: base, Edges: { obj: base, subs: [edge] }, Length: 30 } }).name;
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  const ext = doc.addObject('sm.extend', { props: { Base: wall, Edges: { obj: wall, subs: [sheetEdgeName(doc.results.get(wall), doc.results.get(wall).sheet.bends[0].child, 1, true)] }, Length: 5 } }).name;
  const unfold = doc.addObject('sm.unfold', { props: { Base: ext } }).name;
  const flatSketch = doc.addObject('sm.flatSketch', { props: { Source: unfold } }).name;
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  const flat = doc.results.get(unfold).flat;
  near(flat.length, 60 + BA(90, 2, 2, 0.44) + 35, 1e-6, 'flat length');
  near(flat.area, 100 * (60 + BA(90, 2, 2, 0.44) + 35) - Math.PI * 25, 1e-6, 'flat area');
  assert.ok(doc.results.get(flatSketch).lines.length >= 6, 'outline, hole and bend lines');
  // A bottom edge bends down; a face of the top takes a form tool.
  const down = doc.addObject('sm.wall', { props: { Base: ext, Edges: { obj: ext, subs: [sheetEdgeName(doc.results.get(ext), 1, 2, false)] }, Length: 10 } }).name;
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  assert.equal(doc.results.get(down).sheet.bends.at(-1).up, false);
  const face = sheetFaceName(doc.results.get(down), 1, true);
  const form = doc.addObject('sm.form', { props: { Base: down, Face: { obj: down, subs: [face] }, Tool: 'dimple', Width: 12, OffsetU: 20 } }).name;
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  assert.ok(isValidShape(rep(), doc.results.get(form).shape));
  // Changing the wall's length recomputes the chain.
  doc.setProp(wall, 'Length', 40);
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  near(doc.results.get(unfold).flat.length, 60 + BA(90, 2, 2, 0.44) + 45, 1e-6, 'after the edit');
});

test('the workbench: listed in the settings, every command with words in both languages', () => {
  assert.ok(WORKBENCH_IDS.includes('sheetmetal'));
  const wb = workbench('sheetmetal');
  assert.ok(wb && wb.ko && wb.en);
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('sm.'));
  for (const id of ['sm.baseWall', 'sm.wall', 'sm.extend', 'sm.foldLine', 'sm.jog', 'sm.hem', 'sm.cornerRelief', 'sm.corner', 'sm.form', 'sm.junction', 'sm.fromSolid', 'sm.unfold', 'sm.flatSketch', 'sm.exportDxf', 'sm.exportSvg', 'sm.bendTable']) {
    assert.ok(ids.includes(id), id);
    const c = COMMANDS.get(id);
    assert.ok(c.ko && c.en && c.tipKo && c.tipEn, `${id}: names and tips`);
    assert.ok(/[가-힣]/.test(c.ko) && !/[가-힣]/.test(c.en), `${id}: Korean and English`);
  }
});
