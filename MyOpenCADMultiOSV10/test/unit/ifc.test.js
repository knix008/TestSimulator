// IFC: values (GlobalIds, strings, reals), the STEP reader, and the round trip of a small building through
// IFC4 and IFC2X3 files — walls come back as editable walls (axis, width, alignment) still cut by their doors
// and windows, slabs and spaces from their extrusions, other elements as shapes, levels with their members.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/draft.js';
import '../../src/wb/part.js';
import '../../src/wb/arch.js';
import { FORMATS, importerFor, exporterFor } from '../../src/io/formats.js';
import { placementOnWall } from '../../src/wb/arch-types.js';
import { ifcGuid, stepString, stepReal, parseStep, readIfc, writeIfc, importIfc } from '../../src/io/ifc.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'T' }); d.kernel = rep; d.language = 'en'; return d; };
const add = (doc, type, props = {}, label = undefined) => doc.addObject(type, { props, label }).name;
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);

test('IFC is a registered format, written and read', () => {
  assert.ok(FORMATS.get('ifc')?.import && FORMATS.get('ifc')?.export);
  assert.equal(importerFor('house.IFC').id, 'ifc');
  assert.equal(exporterFor('ifc').id, 'ifc');
});

test('GlobalIds, strings and reals in STEP form', () => {
  const g = ifcGuid('a');
  assert.equal(g.length, 22); assert.match(g, /^[0-3][0-9A-Za-z_$]{21}$/);
  assert.equal(ifcGuid('a'), g); assert.notEqual(ifcGuid('b'), g);
  assert.equal(stepString("It's"), "'It''s'");
  assert.equal(stepString('벽'), "'\\X2\\BCBD\\X0\\'");
  assert.equal(stepReal(3), '3.'); assert.equal(stepReal(0.5), '0.5'); assert.equal(stepReal(1e-7), '1.E-7'); assert.equal(stepReal(-2.25), '-2.25');
  const { schema, entities } = parseStep("ISO-10303-21;\nHEADER;FILE_SCHEMA(('IFC4'));ENDSEC;\nDATA;\n#1=IFCWALL('x',#2,'\\X2\\BCBD\\X0\\ A',$,*,(1.5,-2.E-1,.T.),IFCLENGTHMEASURE(3.));\n/* note */ #2=IFCDIRECTION((0.,0.,1.));\nENDSEC;\nEND-ISO-10303-21;\n");
  assert.equal(schema, 'IFC4');
  const w = entities.get(1);
  assert.equal(w.type, 'IFCWALL'); assert.deepEqual(w.args[1], { ref: 2 }); assert.equal(w.args[2], '벽 A'); assert.equal(w.args[3], null); assert.equal(w.args[4], '*');
  assert.deepEqual(w.args[5], [1.5, -0.2, { enum: 'T' }]); assert.deepEqual(w.args[6], { type: 'IFCLENGTHMEASURE', args: [3] });
  assert.deepEqual(entities.get(2).args[0], [0, 0, 1]);
});

/** A small building: a closed ring of walls with a door, a free wall with a window, a slab, a space, a column, a table, a box. */
async function building() {
  const doc = newDoc();
  const wire = add(doc, 'draft.wire', { Points: [[0, 0, 0], [6000, 0, 0], [6000, 4000, 0], [0, 4000, 0]], Closed: true, MakeFace: false });
  const ring = add(doc, 'arch.wall', { Base: wire, Width: 200, Height: 3000, Align: 'Left' }, 'Ring');
  const free = add(doc, 'arch.wall', { Length: 5000, Width: 250, Height: 2800, Align: 'Right', Placement: { base: [10000, 0, 0], axis: [0, 0, 1], angle: 30 } }, 'Free');
  const slab = add(doc, 'arch.floor', { Base: wire, Thickness: 200 }, 'Floor');
  const space = add(doc, 'arch.space', { Base: wire, Height: 2700, Usage: 'Office' }, 'Office');
  const column = add(doc, 'arch.structure', { Profile: 'Round', Width: 300, Length: 3000, Placement: { base: [3000, 2000, 0], axis: [0, 0, 1], angle: 0 } }, 'Column');
  const table = add(doc, 'arch.equipment', { Preset: 'Table', Placement: { base: [1000, 1000, 0], axis: [0, 0, 1], angle: 0 } }, 'Table');
  const box = add(doc, 'part.box', { Length: 100, Width: 100, Height: 100, Placement: { base: [-500, -500, 0], axis: [0, 0, 1], angle: 0 } }, 'Block');
  await build(doc);
  const door = add(doc, 'arch.door', { Preset: 'Double', Width: 1600, Hosts: [ring], Placement: placementOnWall(doc, ring, 0.5, 0) }, 'Entrance');
  const window = add(doc, 'arch.window', { Preset: 'Sliding', Width: 1200, Height: 1000, Hosts: [free], Placement: placementOnWall(doc, free, 0.4, 1000) }, 'View');
  const level = add(doc, 'arch.level', { Group: [ring, free, slab, space, column, table, door, window], Elevation: 0 }, 'Ground floor');
  await build(doc);
  return { doc, ring, free, slab, space, column, table, box, door, window, level };
}

for (const schema of ['IFC4', 'IFC2X3']) {
  test(`a building goes through an ${schema} file and comes back`, async () => {
    const b = await building();
    const { text, count } = writeIfc(b.doc, [], { schema, timestamp: 0 });
    assert.equal(count, 9, 'walls, slab, space, column, table, door, window, the block');
    assert.match(text, new RegExp(`FILE_SCHEMA\\(\\('${schema}'\\)\\);`));
    assert.match(text, schema === 'IFC4' ? /IFCWALL\(/ : /IFCWALLSTANDARDCASE\(/);
    for (const k of ['IFCPROJECT', 'IFCSITE', 'IFCBUILDING(', 'IFCBUILDINGSTOREY', 'IFCSLAB', 'IFCSPACE', 'IFCDOOR', 'IFCWINDOW', 'IFCOPENINGELEMENT', 'IFCRELVOIDSELEMENT', 'IFCRELFILLSELEMENT', 'IFCEXTRUDEDAREASOLID', 'IFCFACETEDBREP', 'IFCCOLUMN', 'IFCFURNISHINGELEMENT', 'IFCBUILDINGELEMENTPROXY', 'IFCRELCONTAINEDINSPATIALSTRUCTURE']) assert.ok(text.includes(k), k);
    // Entities are numbered in order and every reference points at one.
    const model = parseStep(text);
    for (const e of model.entities.values()) JSON.stringify(e.args, (k, v) => { if (v && typeof v === 'object' && 'ref' in v) assert.ok(model.entities.has(v.ref), `#${v.ref}`); return v; });
    // Attribute counts the schema asks for.
    const arity = { IFCDOOR: schema === 'IFC4' ? 13 : 10, IFCWINDOW: schema === 'IFC4' ? 13 : 10, IFCSPACE: 11, IFCBUILDINGSTOREY: 10, IFCSITE: 14, IFCBUILDING: 12, IFCPROJECT: 9, IFCSLAB: 9, IFCOPENINGELEMENT: schema === 'IFC4' ? 9 : 8, IFCCOLUMN: schema === 'IFC4' ? 9 : 8 };
    for (const e of model.entities.values()) if (arity[e.type]) assert.equal(e.args.length, arity[e.type], e.type);

    const back = newDoc();
    const made = importIfc(back, rep(), text, { name: 'house' });
    await build(back);
    const byLabel = (l) => back.list().find((o) => o.label === l);
    const ring = byLabel('Ring'); const free = byLabel('Free');
    assert.equal(ring.type, 'arch.wall'); assert.equal(free.type, 'arch.wall');
    near(ring.props.Width, 200); near(ring.props.Height, 3000); assert.equal(ring.props.Align, 'Left'); assert.equal(ring.props.Closed, true);
    near(free.props.Width, 250); near(free.props.Height, 2800); assert.equal(free.props.Align, 'Right');
    const vol = (d, n) => d.results.get(n).info.volume;
    for (const [orig, copy] of [[b.ring, ring.name], [b.free, free.name]]) near(vol(back, copy), vol(b.doc, orig), 1e-6);
    const door = byLabel('Entrance'); const win = byLabel('View');
    assert.equal(door.type, 'arch.door'); assert.equal(door.props.Preset, 'Double'); near(door.props.Width, 1600); assert.deepEqual(door.props.Hosts, [ring.name]);
    assert.equal(win.type, 'arch.window'); assert.equal(win.props.Preset, 'Sliding'); near(win.props.Height, 1000); assert.deepEqual(win.props.Hosts, [free.name]);
    near(back.results.get(win.name).info.box.min[2], 1000, 1e-6);
    const slab = byLabel('Floor'); const space = byLabel('Office');
    assert.equal(slab.type, 'arch.floor'); near(vol(back, slab.name), vol(b.doc, b.slab));
    assert.equal(space.type, 'arch.space'); assert.equal(space.props.Area, 24); assert.equal(space.props.Usage, 'Office');
    for (const [label, orig] of [['Column', b.column], ['Table', b.table], ['Block', b.box]]) {
      const o = byLabel(label); assert.equal(o.type, 'arch.element', label);
      near(vol(back, o.name), b.doc.shapeInfo(orig).Volume ?? vol(b.doc, orig), 2e-2);
    }
    assert.equal(byLabel('Column').props.IfcClass, 'IfcColumn');
    const level = byLabel('Ground floor');
    assert.equal(level.type, 'arch.level');
    assert.ok(level.props.Group.includes(ring.name) && level.props.Group.includes(space.name) && level.props.Group.includes(door.name));
    assert.ok(back.list().some((o) => o.type === 'arch.building') && back.list().some((o) => o.type === 'arch.site'));
    assert.ok(made.length >= 12);
    const info = readIfc(text);
    assert.equal(info.scale, 1);
  });
}

test('the selection only, and lengths in metres are scaled', async () => {
  const b = await building();
  const { text, count } = writeIfc(b.doc, [b.level], { schema: 'IFC4', timestamp: 0 });
  assert.equal(count, 8, 'the level brings its members, not the loose block');
  const metres = text.replace("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)", "IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");
  assert.equal(readIfc(metres).scale, 1000);
  assert.throws(() => parseStep('not a step file'), /notIfc|STEP/);
});
