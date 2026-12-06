// Python scripting, the program's side without Python: the calls the Python modules make (src/py/host.js),
// the script type names (src/py/typemap.js) and the macro recorder's Python lines (src/py/record.js).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { TYPES } from '../../src/core/types.js';
import { headlessEnv } from './python-helpers.mjs';
import { createPyHost, geometryList } from '../../src/py/host.js';
import { typeTable, resolveTypeName, scriptTypeName, genericTypeName, NAMED_TYPES } from '../../src/py/typemap.js';
import { pyCreate, pySetProp, pyValue, pyLiteral, pyMacro, pyCommand } from '../../src/py/record.js';
import { loadKernel } from '../../src/cad/kernel.js';

before(async () => { await loadKernel(); });

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);

/** A host over a headless program; c(op, args) returns the value or throws the reported error. */
function setup() {
  const env = headlessEnv();
  const host = createPyHost(env);
  const c = async (op, args = {}) => {
    const r = await host.call(op, args);
    if (!r.ok) { const e = new Error(r.error); e.kind = r.kind; throw e; }
    return r.value;
  };
  return { env, host, c };
}

test('type names: every type of the program has a unique script name that maps back to it', () => {
  const ids = [...TYPES.keys()];
  const table = typeTable(ids);
  const names = table.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, 'names are unique');
  const covered = new Set(table.map((t) => t.id));
  assert.deepEqual(ids.filter((id) => !covered.has(id)), [], 'every type has a name');
  for (const { name, id } of table) assert.equal(resolveTypeName(name, ids), id, name);
  for (const id of ids) assert.equal(resolveTypeName(scriptTypeName(id), ids), id, `round trip ${id}`);
  for (const [name, id] of [['Part::Box', 'part.box'], ['Part::Extrusion', 'part.extrude'], ['Part::MultiFuse', 'part.fuse'], ['PartDesign::Pad', 'pd.pad'],
    ['PartDesign::Plane', 'pd.datumPlane'], ['Sketcher::SketchObject', 'sketch'], ['Spreadsheet::Sheet', 'spreadsheet.sheet'], ['Mesh::Feature', 'mesh.feature'],
    ['Points::Feature', 'points.feature'], ['App::DocumentObjectGroup', 'app.group'], ['Arch::Wall', 'arch.wall'], ['Draft::Rectangle', 'draft.rectangle']]) {
    assert.equal(resolveTypeName(name, ids), id, name);
  }
  assert.equal(resolveTypeName('part.box', ids), 'part.box', 'the program\'s own ids work too');
  assert.equal(resolveTypeName('part::box', ids), 'part.box', 'case does not matter');
  assert.equal(resolveTypeName('Part::NoSuchThing', ids), null);
  assert.equal(genericTypeName('pd.additiveBox'), 'PartDesign::AdditiveBox');
  for (const [, id] of NAMED_TYPES) assert.ok(TYPES.has(id), `named type ${id} exists`);
});

test('documents: new, list, find, objects, labels, close and the active one', async () => {
  const { env, c } = setup();
  const d1 = await c('document.new', { name: 'First' });
  const d2 = await c('document.new', { name: 'Second' });
  assert.notEqual(d1, d2);
  assert.equal(await c('document.active'), d2);
  assert.deepEqual((await c('document.list')).map((d) => d.name), ['First', 'Second']);
  assert.equal(await c('document.find', { name: 'First' }), d1);
  await c('document.setActive', { id: d1 });
  assert.equal(env.state.active.name, 'First');
  const box = await c('document.add', { id: d1, type: 'Part::Box', name: 'Box' });
  assert.equal(box, 'Box');
  assert.equal(await c('document.add', { id: d1, type: 'Part::Box', name: 'Box' }), 'Box001', 'names stay unique');
  assert.deepEqual(await c('document.objects', { id: d1 }), ['Box', 'Box001']);
  await c('obj.set', { id: d1, name: 'Box', key: 'Label', value: 'Base block' });
  assert.deepEqual(await c('document.byLabel', { id: d1, label: 'Base block' }), ['Box']);
  assert.deepEqual(await c('document.byType', { id: d1, type: 'Part::Box' }), ['Box', 'Box001']);
  await c('document.remove', { id: d1, name: 'Box001' });
  assert.deepEqual(await c('document.objects', { id: d1 }), ['Box']);
  await c('document.close', { id: d2 });
  await assert.rejects(c('document.info', { id: d2 }), /closed/);
  await assert.rejects(c('document.add', { id: d1, type: 'Part::Nothing' }), (e) => e.kind === 'ValueError');
  assert.ok((await c('document.supportedTypes')).includes('Sketcher::SketchObject'));
});

test('properties: units, vectors, placements, links, enums, colours and read errors', async () => {
  const { c } = setup();
  const d = await c('document.new', { name: 'P' });
  await c('document.add', { id: d, type: 'Part::Box', name: 'Box' });
  await c('obj.set', { id: d, name: 'Box', key: 'Length', value: 25 });
  assert.deepEqual(await c('obj.get', { id: d, name: 'Box', key: 'Length' }), { $q: [25, 'mm'] });
  await c('obj.set', { id: d, name: 'Box', key: 'Width', value: '2 cm' });
  assert.deepEqual(await c('obj.get', { id: d, name: 'Box', key: 'Width' }), { $q: [20, 'mm'] });
  await c('obj.set', { id: d, name: 'Box', key: 'Height', value: { $q: [1, 'in'] } });
  assert.equal((await c('obj.get', { id: d, name: 'Box', key: 'Height' })).$q[0], 1, 'a tagged quantity keeps the value given (mm)');
  await c('obj.set', { id: d, name: 'Box', key: 'Placement', value: { $p: { base: [1, 2, 3], axis: [0, 0, 1], angle: 90 } } });
  const p = (await c('obj.get', { id: d, name: 'Box', key: 'Placement' })).$p;
  assert.deepEqual(p.base, [1, 2, 3]);
  near(p.angle, 90);
  await c('document.add', { id: d, type: 'Part::Cylinder', name: 'Cyl' });
  await c('document.add', { id: d, type: 'Part::Cut', name: 'Cut' });
  await c('obj.set', { id: d, name: 'Cut', key: 'Base', value: { $o: [d, 'Box'] } });
  await c('obj.set', { id: d, name: 'Cut', key: 'Tool', value: 'Cyl' });
  assert.deepEqual(await c('obj.get', { id: d, name: 'Cut', key: 'Tool' }), { $o: [d, 'Cyl'] });
  await c('document.add', { id: d, type: 'Part::Fillet', name: 'Fillet' });
  await c('obj.set', { id: d, name: 'Fillet', key: 'Base', value: [{ $o: [d, 'Box'] }, ['Edge1', 'Edge2']] });
  assert.deepEqual(await c('obj.get', { id: d, name: 'Fillet', key: 'Base' }), [{ $o: [d, 'Box'] }, ['Edge1', 'Edge2']]);
  await c('document.add', { id: d, type: 'Part::Extrusion', name: 'Ext' });
  await c('obj.set', { id: d, name: 'Ext', key: 'Dir', value: { $v: [0, 0, 5] } });
  assert.deepEqual(await c('obj.get', { id: d, name: 'Ext', key: 'Dir' }), { $v: [0, 0, 5] });
  await assert.rejects(c('obj.set', { id: d, name: 'Ext', key: 'DirMode', value: 'Sideways' }), (e) => e.kind === 'ValueError');
  await c('obj.viewSet', { id: d, name: 'Box', key: 'ShapeColor', value: [1, 0, 0] });
  assert.deepEqual(await c('obj.viewGet', { id: d, name: 'Box', key: 'ShapeColor' }), [1, 0, 0]);
  await c('obj.viewSet', { id: d, name: 'Box', key: 'ShapeColor', value: [0, 128, 255] });
  assert.deepEqual(await c('obj.viewGet', { id: d, name: 'Box', key: 'ShapeColor' }), [0, 0.502, 1], '0–255 colours work too');
  await c('obj.viewSet', { id: d, name: 'Box', key: 'Transparency', value: 40 });
  await c('obj.viewSet', { id: d, name: 'Box', key: 'Visibility', value: false });
  assert.equal(await c('obj.viewGet', { id: d, name: 'Box', key: 'Transparency' }), 40);
  assert.equal(await c('obj.viewGet', { id: d, name: 'Box', key: 'Visibility' }), false);
  await assert.rejects(c('obj.get', { id: d, name: 'Box', key: 'Radius' }), (e) => e.kind === 'AttributeError');
  await assert.rejects(c('obj.set', { id: d, name: 'Nope', key: 'Length', value: 1 }), (e) => e.kind === 'NameError');
  const info = await c('obj.info', { id: d, name: 'Box' });
  assert.equal(info.typeId, 'Part::Box');
  assert.ok(info.props.some((x) => x.key === 'Length' && x.kind === 'length'));
});

test('recompute, shapes of objects, expressions and transactions with undo and redo', async () => {
  const { c, host } = setup();
  const d = await c('document.new', { name: 'R' });
  await c('document.tx', { id: d, action: 'open', label: 'make' });
  await c('document.add', { id: d, type: 'Part::Box', name: 'Box' });
  await c('obj.set', { id: d, name: 'Box', key: 'Length', value: 20 });
  await c('document.add', { id: d, type: 'Part::Cylinder', name: 'Cyl' });
  await c('obj.set', { id: d, name: 'Cyl', key: 'Radius', value: 2 });
  await c('obj.set', { id: d, name: 'Cyl', key: 'Height', value: 30 });
  await c('obj.set', { id: d, name: 'Cyl', key: 'Placement', value: { $p: { base: [5, 5, -5], axis: [0, 0, 1], angle: 0 } } });
  await c('document.add', { id: d, type: 'Part::Cut', name: 'Cut', props: { Base: { $o: [d, 'Box'] }, Tool: { $o: [d, 'Cyl'] } } });
  await c('document.tx', { id: d, action: 'commit' });
  const built = await c('document.recompute', { id: d });
  assert.equal(built, 3);
  const s = await c('obj.shape', { id: d, name: 'Cut' });
  assert.equal(s.t, 'Solid');
  near(await c('shape.prop', { ref: s, prop: 'Volume' }), 2000 - Math.PI * 4 * 10, 1e-6);
  assert.ok(host.shapes.size >= 1);
  await c('shape.free', { ids: [s.$s] });
  await assert.rejects(c('shape.prop', { ref: s, prop: 'Volume' }), (e) => e.kind === 'ReferenceError');
  // An expression drives Width from Length.
  await c('obj.setExpression', { id: d, name: 'Box', key: 'Width', expr: 'Box.Length / 2' });
  await c('document.recompute', { id: d });
  assert.equal((await c('obj.get', { id: d, name: 'Box', key: 'Width' })).$q[0], 10);
  assert.deepEqual(await c('obj.expressions', { id: d, name: 'Box' }), [['Width', 'Box.Length / 2']]);
  // The transaction was one undo step: undo removes all three objects.
  const info = await c('document.info', { id: d });
  assert.ok(info.undoNames.includes('make'));
  await c('document.tx', { id: d, action: 'undo' });
  await c('document.tx', { id: d, action: 'undo' });
  assert.deepEqual(await c('document.objects', { id: d }), []);
  await c('document.tx', { id: d, action: 'redo' });
  assert.deepEqual(await c('document.objects', { id: d }), ['Box', 'Cyl', 'Cut']);
});

test('Part shapes: primitives, booleans, fillets, extrude, revolve, moves, topology and measurements', async () => {
  const { c, env } = setup();
  const box = await c('shape.make', { kind: 'box', args: { l: 10, w: 20, h: 30 } });
  near(await c('shape.prop', { ref: box, prop: 'Volume' }), 6000);
  near(await c('shape.prop', { ref: box, prop: 'Area' }), 2 * (200 + 300 + 600));
  assert.equal((await c('shape.prop', { ref: box, prop: 'Faces' })).length, 6);
  assert.equal((await c('shape.prop', { ref: box, prop: 'Edges' })).length, 12);
  assert.equal((await c('shape.prop', { ref: box, prop: 'Vertexes' })).length, 8);
  const bb = await c('shape.prop', { ref: box, prop: 'BoundBox' });
  near(bb.XLength, 10); near(bb.ZMax, 30);
  const moved = await c('shape.make', { kind: 'box', args: { l: 10, w: 10, h: 10, pnt: { $v: [5, 0, 0] } } });
  near((await c('shape.prop', { ref: moved, prop: 'BoundBox' })).XMin, 5);
  const cyl = await c('shape.make', { kind: 'cylinder', args: { r: 2, h: 40, pnt: { $v: [5, 10, -5] } } });
  const cut = await c('shape.call', { ref: box, method: 'cut', args: { other: [cyl] } });
  near(await c('shape.prop', { ref: cut, prop: 'Volume' }), 6000 - Math.PI * 4 * 30, 1e-6);
  const fused = await c('shape.call', { ref: box, method: 'fuse', args: { other: [moved] } });
  near(await c('shape.prop', { ref: fused, prop: 'Volume' }), 6000 + 500, 1e-6);
  const common = await c('shape.call', { ref: box, method: 'common', args: { other: [moved] } });
  near(await c('shape.prop', { ref: common, prop: 'Volume' }), 500, 1e-6);
  const edges = await c('shape.prop', { ref: box, prop: 'Edges' });
  const filleted = await c('shape.call', { ref: box, method: 'fillet', args: { radius: 1, edges: [edges[0]] } });
  assert.ok(await c('shape.prop', { ref: filleted, prop: 'Volume' }) < 6000);
  const all = await c('shape.call', { ref: box, method: 'chamfer', args: { size: 1 } });
  assert.ok(await c('shape.prop', { ref: all, prop: 'Volume' }) < await c('shape.prop', { ref: filleted, prop: 'Volume' }));
  // A square wire → face → extrusion; a profile revolved.
  const wire = await c('shape.make', { kind: 'polygon', args: { points: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]], closed: true } });
  assert.equal(wire.t, 'Wire');
  const face = await c('shape.make', { kind: 'face', args: { wire } });
  near(await c('shape.prop', { ref: face, prop: 'Area' }), 16);
  const prismed = await c('shape.call', { ref: face, method: 'extrude', args: { vector: { $v: [0, 0, 5] } } });
  near(await c('shape.prop', { ref: prismed, prop: 'Volume' }), 80);
  const ring = await c('shape.call', { ref: face, method: 'revolve', args: { base: [10, 0, 0], dir: [0, 1, 0], angle: 360 } });
  assert.ok(await c('shape.prop', { ref: ring, prop: 'Volume' }) > 0);
  // translate changes the shape in place (the same handle).
  const t = await c('shape.call', { ref: prismed, method: 'translate', args: { vector: [0, 0, 100] } });
  assert.equal(t.$s, prismed.$s);
  near((await c('shape.prop', { ref: prismed, prop: 'BoundBox' })).ZMin, 100);
  const rotated = await c('shape.call', { ref: moved, method: 'rotate', args: { base: [0, 0, 0], dir: [0, 0, 1], angle: 90 } });
  near((await c('shape.prop', { ref: rotated, prop: 'BoundBox' })).YMin, 5, 1e-6);
  const v = (await c('shape.prop', { ref: box, prop: 'Vertexes' }))[0];
  assert.ok((await c('shape.prop', { ref: v, prop: 'Point' })).$v.length === 3);
  for (const [kind, args, check] of [
    ['sphere', { r: 3 }, (x) => near(x, (4 / 3) * Math.PI * 27, 1e-4)],
    ['cone', { r1: 2, r2: 0, h: 6 }, (x) => near(x, (Math.PI * 4 * 6) / 3, 1e-4)],
    ['torus', { r1: 10, r2: 2 }, (x) => near(x, 2 * Math.PI * Math.PI * 10 * 4, 1e-4)],
  ]) check(await c('shape.prop', { ref: await c('shape.make', { kind, args }), prop: 'Volume' }));
  near(await c('shape.prop', { ref: await c('shape.make', { kind: 'circle', args: { r: 5 } }), prop: 'Length' }), 10 * Math.PI, 1e-6);
  near(await c('shape.prop', { ref: await c('shape.make', { kind: 'line', args: { p1: [0, 0, 0], p2: [3, 4, 0] } }), prop: 'Length' }), 5);
  near(await c('shape.prop', { ref: await c('shape.make', { kind: 'plane', args: { l: 3, w: 4 } }), prop: 'Area' }), 12);
  assert.equal(await c('shape.call', { ref: box, method: 'isInside', args: { point: [5, 5, 5] } }), true);
  near(await c('shape.call', { ref: box, method: 'distToShape', args: { other: await c('shape.make', { kind: 'box', args: { l: 1, w: 1, h: 1, pnt: [20, 0, 0] } }) } }), 10);
  assert.equal(await c('shape.call', { ref: box, method: 'isInside', args: { point: [50, 5, 5] } }), false);
  assert.equal(await c('shape.call', { ref: box, method: 'isInside', args: { point: [0, 5, 5] } }), false, 'on a face');
  assert.equal(await c('shape.call', { ref: box, method: 'isInside', args: { point: [0, 5, 5], checkFace: true } }), true);
  // Part.show adds a shape object; exports write files.
  const d = await c('document.new', { name: 'S' });
  const name = await c('shape.show', { ref: cut, id: d, name: 'Result' });
  await c('document.recompute', { id: d });
  near(await c('shape.prop', { ref: await c('obj.shape', { id: d, name }), prop: 'Volume' }), 6000 - Math.PI * 4 * 30, 1e-6);
  await c('shape.call', { ref: cut, method: 'exportStep', args: { path: 'out.step' } });
  const step = env.state.files.get('out.step');
  assert.match(typeof step === 'string' ? step : new TextDecoder().decode(step), /ISO-10303-21/);
  await c('shape.call', { ref: cut, method: 'exportStl', args: { path: 'out.stl' } });
  assert.ok(env.state.files.get('out.stl')?.length > 100);
  await c('shape.call', { ref: cut, method: 'exportBrep', args: { path: 'out.brep' } });
  const back = await c('shape.read', { path: 'out.brep' });
  near(await c('shape.prop', { ref: back, prop: 'Volume' }), 6000 - Math.PI * 4 * 30, 1e-6);
});

test('sketches: geometry indices, constraints with positions, dimensions and solving into a pad', async () => {
  const { c } = setup();
  const d = await c('document.new', { name: 'K' });
  const sk = await c('document.add', { id: d, type: 'Sketcher::SketchObject', name: 'Sketch' });
  const idx = await c('sketch.addGeometry', { id: d, name: sk, geos: [
    { type: 'line', p1: [0, 0], p2: [10, 0] }, { type: 'line', p1: [10, 0], p2: [10, 5] }, { type: 'line', p1: [10, 5], p2: [0, 5] }, { type: 'line', p1: [0, 5], p2: [0, 0] },
  ] });
  assert.deepEqual(idx, [0, 1, 2, 3]);
  const cons = [
    { type: 'Coincident', args: [0, 2, 1, 1] }, { type: 'Coincident', args: [1, 2, 2, 1] }, { type: 'Coincident', args: [2, 2, 3, 1] }, { type: 'Coincident', args: [3, 2, 0, 1] },
    { type: 'Horizontal', args: [0] }, { type: 'Horizontal', args: [2] }, { type: 'Vertical', args: [1] }, { type: 'Vertical', args: [3] },
    { type: 'Coincident', args: [0, 1, -1, 1] }, { type: 'DistanceX', args: [0, 30] }, { type: 'DistanceY', args: [1, 12] },
  ];
  const ci = await c('sketch.addConstraint', { id: d, name: sk, list: cons });
  assert.equal(ci.length, cons.length);
  const info = await c('sketch.info', { id: d, name: sk });
  assert.equal(info.geometry.length, 4);
  assert.equal(info.dof, 0, 'fully constrained');
  const pad = await c('document.add', { id: d, type: 'PartDesign::Pad', name: 'Pad', props: { Profile: { $o: [d, sk] }, Length: 4 } });
  await c('document.recompute', { id: d });
  near(await c('shape.prop', { ref: await c('obj.shape', { id: d, name: pad }), prop: 'Volume' }), 30 * 12 * 4, 1e-6);
  // A circle with a radius, an arc, and a dimension changed afterwards.
  const [circle] = await c('sketch.addGeometry', { id: d, name: sk, geos: [{ type: 'circle', center: [15, 6], radius: 2 }] });
  assert.equal(circle, 4);
  const [ri] = await c('sketch.addConstraint', { id: d, name: sk, list: [{ type: 'Radius', args: [4, 3] }] });
  await c('sketch.setDatum', { id: d, name: sk, index: ri, value: 2.5 });
  const g = (await c('sketch.info', { id: d, name: sk })).constraints[ri];
  assert.equal(g.type, 'radius'); near(g.value, 2.5);
  await c('sketch.addGeometry', { id: d, name: sk, geos: [{ type: 'arc', center: [0, 0], radius: 3, a0: 0, a1: Math.PI / 2, construction: true }] });
  assert.equal((await c('sketch.info', { id: d, name: sk })).geometry.length, 6);
  await assert.rejects(c('sketch.addConstraint', { id: d, name: sk, list: [{ type: 'Coincident', args: [99, 1, 0, 1] }] }), (e) => e.kind === 'IndexError');
  await assert.rejects(c('sketch.addConstraint', { id: d, name: sk, list: [{ type: 'Bogus', args: [] }] }), (e) => e.kind === 'ValueError');
});

test('sketch geometry list: curves and the points that stand alone, not the origin', () => {
  const sketch = { entities: [{ id: 'O', type: 'point', x: 0, y: 0, origin: true }, { id: 'a', type: 'point', x: 0, y: 0 }, { id: 'b', type: 'point', x: 1, y: 0 }, { id: 'l', type: 'line', p1: 'a', p2: 'b' }, { id: 'p', type: 'point', x: 5, y: 5 }], constraints: [] };
  assert.deepEqual(geometryList(sketch).map((e) => e.id), ['l', 'p']);
});

test('spreadsheets: cells, aliases, values and expressions that read them', async () => {
  const { c } = setup();
  const d = await c('document.new', { name: 'Sh' });
  const sh = await c('document.add', { id: d, type: 'Spreadsheet::Sheet', name: 'Sheet' });
  await c('sheet.set', { id: d, name: sh, cell: 'a1', content: 'Width' });
  await c('sheet.set', { id: d, name: sh, cell: 'B1', content: '25' });
  await c('sheet.setAlias', { id: d, name: sh, cell: 'B1', alias: 'width' });
  await c('sheet.set', { id: d, name: sh, cell: 'B2', content: '=width * 2' });
  await c('document.recompute', { id: d });
  assert.equal(await c('sheet.get', { id: d, name: sh, cell: 'B2' }), 50);
  assert.equal(await c('sheet.get', { id: d, name: sh, cell: 'width' }), 25);
  assert.equal(await c('sheet.content', { id: d, name: sh, cell: 'B2' }), '=width * 2');
  assert.equal(await c('obj.get', { id: d, name: sh, key: 'width' }), 25, 'an alias reads like a property');
  await c('document.add', { id: d, type: 'Part::Box', name: 'Box' });
  await c('obj.setExpression', { id: d, name: 'Box', key: 'Length', expr: 'Sheet.width' });
  await c('document.recompute', { id: d });
  assert.equal((await c('obj.get', { id: d, name: 'Box', key: 'Length' })).$q[0], 25);
});

test('meshes: from a shape, measured, shown as a mesh object and read back', async () => {
  const { c } = setup();
  const d = await c('document.new', { name: 'M' });
  const box = await c('shape.make', { kind: 'box', args: { l: 2, w: 3, h: 4 } });
  const m = await c('mesh.fromShape', { ref: box, deflection: 0.1 });
  assert.equal(m.triangles.length / 3, 12);
  const meas = await c('mesh.measure', { mesh: m });
  near(meas.volume, 24, 1e-5); near(meas.area, 2 * (6 + 8 + 12), 1e-5);
  const name = await c('mesh.show', { id: d, mesh: m, name: 'Brick' });
  await c('document.recompute', { id: d });
  const back = await c('obj.mesh', { id: d, name });
  assert.equal(back.triangles.length, m.triangles.length);
  assert.equal((await c('obj.info', { id: d, name })).typeId, 'Mesh::Feature');
});

test('Gui: selection, view actions, commands by script names and add-on commands', async () => {
  const { c, env } = setup();
  const d = await c('document.new', { name: 'G' });
  await c('document.add', { id: d, type: 'Part::Box', name: 'Box' });
  await c('document.recompute', { id: d });
  await c('gui.addSelection', { id: d, name: 'Box', sub: 'Face1' });
  await c('gui.addSelection', { id: d, name: 'Box', sub: '' });
  assert.deepEqual((await c('gui.selection')).map((s) => [s.obj, s.sub]), [['Box', 'Face1'], ['Box', '']]);
  const face = await c('gui.subShape', { id: d, name: 'Box', sub: 'Face1' });
  assert.equal(face.t, 'Face');
  await c('gui.removeSelection', { name: 'Box', sub: 'Face1' });
  assert.equal((await c('gui.selection')).length, 1);
  await c('gui.clearSelection');
  assert.deepEqual(await c('gui.selection'), []);
  await c('gui.view', { action: 'iso' });
  await c('gui.view', { action: 'fit' });
  assert.deepEqual(env.state.views.map((v) => v.action), ['iso', 'fit']);
  for (const [name, id] of [['Std_ViewFitAll', 'view.fit'], ['Std_ViewTop', 'view.top'], ['Std_Undo', 'std.undo'], ['Part_Box', 'part.box'], ['Part_Cylinder', 'part.cylinder'], ['view.iso', 'view.iso']]) {
    assert.equal(await c('gui.commandId', { name }), id, name);
  }
  await c('gui.runCommand', { name: 'Std_ViewIsometric' });
  assert.deepEqual(env.state.commands, ['view.iso']);
  await assert.rejects(c('gui.runCommand', { name: 'Nope_Nothing' }), (e) => e.kind === 'NameError');
  assert.equal(await c('gui.addCommand', { spec: { name: 'My_Hello', menuText: 'Hello' } }), 'py.My_Hello');
  assert.equal(env.state.defined[0].menuText, 'Hello');
  assert.equal(await c('gui.addWorkbench', { spec: { name: 'MyBench', menuText: 'Mine', toolbars: [{ name: 'T', items: ['My_Hello'] }], menus: [] } }), 'py.MyBench');
});

test('macro recording as Python: values by kind, object creation and whole macros', () => {
  assert.equal(pyLiteral({ a: [1, true, null, 'x\'y'] }), "{'a': [1, True, None, 'x\\'y']}");
  assert.equal(pyValue({ kind: 'vector' }, [1, 2, 3]), 'App.Vector(1, 2, 3)');
  assert.equal(pyValue({ kind: 'placement' }, { base: [1, 0, 0], axis: [0, 0, 1], angle: 45 }), 'App.Placement(App.Vector(1, 0, 0), App.Rotation(App.Vector(0, 0, 1), 45))');
  assert.equal(pyValue({ kind: 'link' }, 'Box'), "App.ActiveDocument.getObject('Box')");
  assert.equal(pyValue({ kind: 'linkSub' }, { obj: 'Box', subs: ['Edge1'] }), "(App.ActiveDocument.getObject('Box'), ['Edge1'])");
  assert.equal(pyValue({ kind: 'bool' }, false), 'False');
  const lines = pyCreate('part.box', { Length: 20, Width: 10 }, 'Box');
  assert.equal(lines, "_obj = App.ActiveDocument.addObject('Part::Box', 'Box')\n_obj.Length = 20\nApp.ActiveDocument.recompute()");
  assert.ok(!lines.includes('Width'), 'default values are left out');
  assert.equal(pySetProp('part.box', 'Box', 'Height', 7), "App.ActiveDocument.getObject('Box').Height = 7\nApp.ActiveDocument.recompute()");
  assert.equal(pySetProp('part.box', 'Box', 'ShapeColor', '#ff0000', { view: true }), "App.ActiveDocument.getObject('Box').ViewObject.ShapeColor = '#ff0000'");
  assert.equal(pyCommand('view.fit'), "Gui.runCommand('view.fit')");
  assert.match(pyMacro(['a = 1'], { date: 'today' }), /^# MyOpenCAD macro — today\n.*import App\nimport Gui\n\na = 1\n$/s);
});
