// The last BIM commands (src/wb/arch-gaps.js): structures on axis crossings, closing holes, box elements back to
// parameters, bars along a sketch, cutting by a plane, what goes into IFC files (classes, BREP flag, classification,
// material, quantities), comparing IFC texts, chaining edges, nudging, the preflight checks on the tutorial
// building, IFC properties in a spreadsheet, the library, and where the commands are.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { brepText } from '../../src/core/geom.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { writeIfc, readIfc, importIfc } from '../../src/io/ifc.js';
import { typeOf } from '../../src/core/types.js';
import {
  convertToIfc, lineIntersections, axisLines, closeShellHoles, parametricOfBox, ifcDiff, chainSegments, nudgeVector, turnPlacement, preflight, tutorialStep, TUTORIAL_STEPS,
  ifcPropertyRows, ifcPropertiesFromCells, LIBRARY, libraryShape, parseClassification, elementQuantities, BIM_GAP_COMMANDS, NUDGE_COMMANDS,
} from '../../src/wb/arch-gaps.js';
import ICONS from '../../src/icons-wb/arch-gaps.js';

before(async () => { await loadKernel(); });
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const newDoc = () => { const d = new CadDocument({ name: 'bim' }); d.kernel = rep; d.language = 'en'; return d; };
const vol = (doc, n) => doc.results.get(n).info.volume;

test('structural system: a column on every crossing of an axis system', async () => {
  const doc = newDoc();
  const grid = doc.addObject('arch.grid', { props: { XSpacings: [5000, 5000, 5000], YSpacings: [4000, 4000] } }).name;
  const col = doc.addObject('arch.structure', { props: { Role: 'Column', Width: 300, Depth: 300, Length: 3000 } }).name;
  const sys = doc.addObject('arch.structuralSystem', { props: { Structure: col, Axes: [grid] } }).name;
  await doc.recompute();
  assert.equal(lineIntersections(axisLines(doc.results.get(grid))).length, 4 * 3);
  const r = doc.results.get(sys);
  assert.ok(!r.error, r.error?.message);
  assert.equal(r.info.count, 12);
  near(r.info.volume, 12 * 300 * 300 * 3000, 1);
  assert.equal(r.ifc.cls, 'IfcColumn');
});

test('closing holes: a box with a face missing becomes the whole solid again', async () => {
  const R = rep();
  const box = R.makeBox([0, 0, 0], [100, 60, 40]);
  const oc = R.getOC();
  const sew = new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false);
  box.faces.slice(1).forEach((f) => sew.Add(f.wrapped));
  sew.Perform(new oc.Message_ProgressRange());
  const open = R.cast(sew.SewedShape()); sew.delete();
  const out = closeShellHoles(R, open);
  assert.equal(out.closed, 1);
  near(R.measureVolume(out.solid), 100 * 60 * 40, 1e-3);
  assert.equal(closeShellHoles(R, box), null, 'a closed solid has nothing to close');
});

test('remove shape: a box element becomes a wall (or a column) of the same size and place', async () => {
  const doc = newDoc(); const R = rep();
  const spec = parametricOfBox({ min: [100, 200, 0], size: [4000, 250, 2800] }, 4000 * 250 * 2800, 'IfcWall');
  assert.equal(spec.type, 'arch.wall');
  const w = doc.addObject(spec.type, { props: spec.props }).name;
  const c = parametricOfBox({ min: [0, 0, 0], size: [400, 300, 3000] }, 400 * 300 * 3000, 'IfcColumn');
  assert.equal(c.type, 'arch.structure');
  const s = doc.addObject(c.type, { props: c.props }).name;
  await doc.recompute();
  const b = doc.results.get(w).info.box;
  near(b.min[0], 100, 1e-6); near(b.min[1], 200, 1e-6); near(b.size[1], 250, 1e-6); near(b.size[2], 2800, 1e-6);
  const cb = doc.results.get(s).info.box;
  near(cb.min[0], 0, 1e-6); near(cb.max[1], 300, 1e-6); near(cb.size[2], 3000, 1e-6);
  assert.equal(parametricOfBox({ min: [0, 0, 0], size: [10, 10, 10] }, 500, 'IfcWall'), null, 'not a box');
  void R;
});

test('custom rebar: bars of a sketched shape copied along the host column', async () => {
  const doc = newDoc();
  const col = doc.addObject('arch.structure', { props: { Role: 'Column', Width: 400, Depth: 400, Length: 3000 } }).name;
  const ring = doc.addObject('draft.wire', { props: { Points: [[-150, -150, 100], [150, -150, 100], [150, 150, 100], [-150, 150, 100]], Closed: true } }).name;
  const bar = doc.addObject('arch.rebar', { props: { Shape: 'Custom', Base: ring, Host: col, Direction: 'Z', Distribution: 'Spacing', Spacing: 500, Cover: 40, Diameter: 10 } }).name;
  await doc.recompute();
  const r = doc.results.get(bar);
  assert.ok(!r.error, r.error?.message);
  assert.equal(r.info.count, Math.floor((3000 - 80 - 10) / 500) + 1);
  assert.equal(r.ifc.cls, 'IfcReinforcingBar');
  near(r.info.box.max[2] - r.info.box.min[2], 500 * (r.info.count - 1) + 10, 1);
});

test('cut by a plane: the half of a wall above the plane goes', async () => {
  const doc = newDoc();
  const w = doc.addObject('arch.wall', { props: { Length: 4000, Width: 200, Height: 3000 } }).name;
  await doc.recompute();
  const full = vol(doc, w);
  const cut = doc.addObject('arch.cutPlane', { props: { Origin: [0, 0, 1500], Normal: [0, 0, 1], Side: 'Front', Size: 20000 } }).name;
  doc.setProp(w, 'Subtractions', [cut]);
  await doc.recompute();
  near(vol(doc, w), full / 2, 1);
});

test('IFC: class override, BREP flag, classification, material and quantities are written; the file reads back', async () => {
  const doc = newDoc();
  const a = doc.addObject('arch.wall', { label: 'W1', props: { Length: 4000, Width: 200, Height: 3000, Material: 'Concrete', Classification: 'Uniclass 2015: EF_25_10 Walls', IfcQuantities: ['Length', 'Volume'] } }).name;
  const b = doc.addObject('arch.wall', { label: 'W2', props: { Length: 2000, Width: 200, Height: 3000, IfcBrep: true, Placement: { base: [0, 2000, 0], axis: [0, 0, 1], angle: 0 } } }).name;
  const box = doc.addObject('part.box', { props: { Length: 500, Width: 500, Height: 500 } }).name;
  const c = doc.addObject('arch.component', { label: 'Plinth', props: { Base: box, IfcClass: 'IfcFooting' } }).name;
  doc.addObject('arch.structure', { label: 'C1', props: { IfcClass: 'IfcMember', Placement: { base: [5000, 0, 0], axis: [0, 0, 1], angle: 0 } } });
  await doc.recompute();
  void a; void b; void c;
  const { text } = writeIfc(doc, [], { schema: 'IFC4' });
  assert.match(text, /IFCCLASSIFICATION\(\$,\$,\$,'Uniclass 2015'/);
  assert.match(text, /IFCCLASSIFICATIONREFERENCE\(\$,'EF_25_10','Walls'/);
  assert.match(text, /IFCMATERIAL\('Concrete'/);
  assert.match(text, /IFCQUANTITYLENGTH\('Length',\$,\$,4000\.?0*,\$\)/);
  assert.match(text, /IFCQUANTITYVOLUME\('Volume'/);
  assert.match(text, /IFCRELASSOCIATESMATERIAL/);
  const r = readIfc(text);
  const byName = new Map([...r.products.values()].map((p) => [p.name, p]));
  assert.equal(byName.get('W1').geometry.body[0].kind, 'extrusion', 'a normal wall is an extrusion');
  assert.equal(byName.get('W2').cls, 'IFCWALL'); assert.equal(byName.get('W2').geometry.body[0].kind, 'brep', 'the flagged wall is a BREP');
  assert.equal(byName.get('C1').cls, 'IFCBUILDINGELEMENTPROXY', 'IfcMember is not a known class: a proxy');
  assert.equal(byName.get('Plinth').cls, 'IFCBUILDINGELEMENTPROXY');
  assert.deepEqual(parseClassification('MasterFormat: 03 30 00 Cast-in-place concrete'), { system: 'MasterFormat', code: '03 30 00', name: 'Cast-in-place concrete' });
  const q = elementQuantities(doc.results.get(a)); near(q.Length, 4000); near(q.Volume, 4 * 0.2 * 3, 1e-9);
});

test('IFC diff: a lengthened wall is changed, a new one added, a deleted one removed', async () => {
  const doc = newDoc();
  const a = doc.addObject('arch.wall', { label: 'A', props: { Length: 4000 } }).name;
  const b = doc.addObject('arch.wall', { label: 'B', props: { Length: 3000, Placement: { base: [0, 3000, 0], axis: [0, 0, 1], angle: 0 } } }).name;
  await doc.recompute();
  const before = writeIfc(doc, []).text;
  doc.setProp(a, 'Length', 5000);
  doc.removeObjects([b]);
  doc.addObject('arch.wall', { name: 'Cnew', label: 'C', props: { Length: 1000, Placement: { base: [0, 6000, 0], axis: [0, 0, 1], angle: 0 } } });
  await doc.recompute();
  const d = ifcDiff(before, writeIfc(doc, []).text);
  assert.deepEqual(d.added.map((p) => p.name), ['C']);
  assert.deepEqual(d.removed.map((p) => p.name), ['B']);
  assert.deepEqual(d.changed.map((p) => [p.name, p.what]), [['A', ['shape']]]);
  assert.deepEqual(ifcDiff(before, before), { added: [], removed: [], changed: [] });
});

test('an IFC document: elements carry their IFC attributes, edited ones are written, an import keeps the GlobalIds', async () => {
  const doc = newDoc();
  const wall = doc.addObject('arch.wall', { label: 'North wall', props: { Length: 4000 } }).name;
  const slab = doc.addObject('arch.structure', { label: 'Beam', props: { Role: 'Beam', Width: 200, Depth: 400, Length: 3000, Placement: { base: [0, 2000, 0], axis: [0, 0, 1], angle: 0 } } }).name;
  await doc.recompute();
  const attr = typeOf('arch.wall').propMap.get('IfcGlobalId');
  assert.ok(attr && attr.hidden(doc.get(wall), doc), 'hidden in a plain document');
  const ids = convertToIfc(doc, 'IFC4');
  assert.deepEqual(ids.sort(), [wall, slab].sort());
  assert.ok(!attr.hidden(doc.get(wall), doc), 'shown in an IFC document');
  const gid = doc.get(wall).props.IfcGlobalId;
  assert.match(gid, /^[0-3][0-9A-Za-z_$]{21}$/);
  assert.ok(readIfc(doc.meta.ifc.base).products.size >= 2);
  // A renamed element keeps its entity (same GlobalId): the diff says "name", not removed + added.
  doc.get(wall).label = 'Front wall';
  let d = ifcDiff(doc.meta.ifc.base, writeIfc(doc, []).text);
  assert.deepEqual([d.added.length, d.removed.length], [0, 0]);
  assert.deepEqual(d.changed.map((p) => p.what), [['name']]);
  // Edited attributes go to the file.
  doc.setProp(wall, 'IfcObjectType', 'Load-bearing'); doc.setProp(wall, 'IfcTag', 'W-01'); doc.setProp(wall, 'IfcPredefinedType', 'solidwall'); doc.setProp(wall, 'Description', 'Outer leaf');
  doc.setProp(slab, 'IfcGlobalId', '1abcdefghijklmnopqrstu');
  await doc.recompute();
  const text = writeIfc(doc, []).text;
  const prods = [...readIfc(text).products.values()];
  const w = prods.find((p) => p.args[0] === gid);
  assert.ok(w, 'the wall keeps its GlobalId');
  assert.deepEqual([w.objectType, w.tag, w.args[3], w.args.at(-1)?.enum], ['Load-bearing', 'W-01', 'Outer leaf', 'SOLIDWALL']);
  assert.ok(prods.some((p) => p.args[0] === '1abcdefghijklmnopqrstu'), 'an edited GlobalId');
  d = ifcDiff(doc.meta.ifc.base, text);
  assert.ok(d.changed.find((p) => p.id === gid).what.includes('attributes'));
  // Importing the file and writing it again keeps every GlobalId and the attributes.
  const back = newDoc();
  importIfc(back, rep(), text);
  await back.recompute();
  const again = [...readIfc(writeIfc(back, []).text).products.values()];
  for (const p of prods) assert.ok(again.some((q) => q.args[0] === p.args[0]), `GlobalId ${p.args[0]} kept`);
  const w2 = again.find((p) => p.args[0] === gid);
  assert.deepEqual([w2.objectType, w2.tag, w2.args[3]], ['Load-bearing', 'W-01', 'Outer leaf']);
});

test('chaining edges, nudge directions and quarter turns', () => {
  const sq = [[[0, 0, 0], [10, 0, 0]], [[10, 10, 0], [0, 10, 0]], [[10, 0, 0], [10, 10, 0]], [[0, 10, 0], [0, 0, 0]], [[20, 0, 0], [30, 0, 0]]];
  const ch = chainSegments(sq);
  assert.equal(ch.length, 2);
  assert.equal(ch[0].closed, true); assert.equal(ch[0].points.length, 4);
  assert.deepEqual(ch[1], { points: [[20, 0, 0], [30, 0, 0]], closed: false });
  const wp = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
  // Looking from the front (eye along −Y, up Z): right is +X, up is +Z — the nearest plane axis is the normal.
  const front = { dir: [0, -1, 0], up: [0, 0, 1] };
  assert.deepEqual(nudgeVector('right', front, wp, 10), [10, 0, 0]);
  assert.deepEqual(nudgeVector('up', front, wp, 10), [0, 0, 10]);
  assert.deepEqual(nudgeVector('up', front, wp, 10, 'plane'), [0, 10, 0], 'plane mode: the plane’s own Y');
  const top = { dir: [0, 0, 1], up: [0, 1, 0] };
  assert.deepEqual(nudgeVector('left', top, wp, 5).map((x) => x + 0), [-5, 0, 0]);
  const t = turnPlacement({ base: [5, 6, 0], axis: [0, 0, 1], angle: 30 }, [0, 0, 1], 1);
  assert.deepEqual(t.base, [5, 6, 0]); near(t.angle, 120, 1e-9);
});

test('the tutorial building passes the solid, level and class checks', async () => {
  const doc = newDoc(); const state = {};
  for (const s of TUTORIAL_STEPS) { tutorialStep(doc, s.run, state); await doc.recompute(); }
  const errors = doc.list().map((o) => [o.name, doc.results.get(o.name)?.error?.message]).filter(([, e]) => e);
  assert.deepEqual(errors, []);
  const checks = Object.fromEntries(preflight(doc).map((c) => [c.id, c.failed]));
  for (const id of ['site', 'levels', 'inLevel', 'solid', 'errors', 'class', 'quantities']) assert.deepEqual(checks[id], [], id);
  assert.ok(checks.classification.length > 0, 'nothing classified yet');
  assert.ok(doc.results.get(doc.list().find((o) => o.type === 'arch.structuralSystem').name).info.count === 6, 'six crossings of 3 × 2 axes');
  const ifc = writeIfc(doc, []);
  assert.ok(ifc.count >= 9, `${ifc.count} IFC elements`);
});

test('IFC properties in a spreadsheet read back; the library components are solids', async () => {
  const doc = newDoc();
  const w = doc.addObject('arch.wall', { props: { IfcProperties: 'Pset_WallCommon.FireRating=60\nColour=Red' } }).name;
  const rows = ifcPropertyRows(doc, [w]);
  assert.deepEqual(rows, [[w, 'Pset_WallCommon.FireRating', '60'], [w, 'Colour', 'Red']]);
  const cells = { A1: { content: 'Object' }, B1: { content: 'Property' }, C1: { content: 'Value' } };
  rows.forEach(([o, k, v], i) => { cells[`A${i + 2}`] = { content: o }; cells[`B${i + 2}`] = { content: k }; cells[`C${i + 2}`] = { content: i === 0 ? '90' : v }; });
  assert.equal(ifcPropertiesFromCells(cells).get(w), 'Pset_WallCommon.FireRating=90\nColour=Red');
  const R = rep();
  for (const id of Object.keys(LIBRARY)) {
    const s = libraryShape(R, id);
    assert.ok(R.measureVolume(s) > 1e5, `${id} has a volume`);
    assert.ok(brepText(R, s).length > 100);
  }
});

test('the commands are labelled, have their own icons and are in the BIM menus and drop-downs', () => {
  const wb = WORKBENCHES.get('arch');
  const inMenus = new Set();
  const walk = (items) => { for (const it of items ?? []) { if (typeof it === 'string') inMenus.add(it); else if (it?.sub) walk(it.sub.items); } };
  for (const m of wb.menus) walk(m.items);
  const inBars = new Set(wb.toolbars.flatMap((b) => b.items).flatMap((it) => (typeof it === 'string' ? [it] : it?.flyout ?? [])));
  const icons = new Set();
  for (const id of [...BIM_GAP_COMMANDS, ...NUDGE_COMMANDS]) {
    const c = COMMANDS.get(id);
    assert.ok(c?.ko && c.en && c.tipKo && c.tipEn, `${id} labelled`);
    assert.ok(/[가-힣]/.test(c.ko) && !/[가-힣]/.test(c.en), `${id} languages`);
    assert.ok(ICONS[c.icon], `${id}: icon ${c.icon} in arch-gaps icons`);
    assert.ok(!icons.has(c.icon), `${id}: icon ${c.icon} used once`); icons.add(c.icon);
    assert.ok(inMenus.has(id), `${id} in a menu`);
    if (!NUDGE_COMMANDS.includes(id)) assert.ok(inBars.has(id), `${id} in a toolbar drop-down`);
  }
  for (const id of NUDGE_COMMANDS) assert.ok(COMMANDS.get(id).key, `${id} has a shortcut`);
  assert.equal(Object.keys(ICONS).length, icons.size, 'no unused icons');
});
