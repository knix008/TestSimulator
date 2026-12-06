import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { FORMATS, importerFor, exporterFor } from '../../src/io/formats.js';
import { brepText } from '../../src/core/geom.js';
import '../../src/wb/part.js';
import { parseXml } from '../../src/io/cad-formats.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'Test' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const volume = (doc, name) => doc.shapeInfo(name).Volume;

/** A document with three solids: a box, a placed cylinder and a sphere. */
async function threeShapes() {
  const doc = newDoc();
  const box = doc.addObject('part.box', { props: { Length: 10, Width: 20, Height: 30 }, label: 'Block' });
  const cyl = doc.addObject('part.cylinder', { props: { Radius: 3, Height: 12, Placement: { base: [40, 0, 0], axis: [1, 0, 0], angle: 30 } } });
  const sph = doc.addObject('part.sphere', { props: { Radius: 4, Placement: { base: [0, 50, 0], axis: [0, 0, 1], angle: 0 } } });
  doc.setView(sph.name, 'ShapeColor', '#ff8000');
  doc.setView(cyl.name, 'Visibility', false);
  await doc.recompute();
  return { doc, names: [box.name, cyl.name, sph.name] };
}

/** Exports with a format, imports into a new document; returns the new document and the imported names. */
async function roundTrip(ext, src, names, fileName = `parts.${ext}`) {
  const f = exporterFor(ext);
  assert.ok(f, `an exporter for .${ext}`);
  const data = await f.export(names, { doc: src, R: rep(), name: fileName, options: {} });
  const imp = importerFor(fileName);
  assert.ok(imp, `an importer for ${fileName}`);
  const doc = newDoc();
  const input = imp.binary ? (typeof data === 'string' ? strToU8(data) : data) : (typeof data === 'string' ? data : strFromU8(data));
  const made = await imp.import(input, { doc, R: rep(), name: fileName, language: 'en', options: {} });
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  return { doc, made, data };
}

const volumesOf = (doc, names) => names.map((n) => volume(doc, n)).sort((a, b) => a - b);

test('the formats are registered with their extensions', () => {
  for (const id of ['step', 'iges', 'brep', 'xt', 'fcstd']) assert.ok(FORMATS.has(id), id);
  assert.equal(importerFor('a.STP').id, 'step');
  assert.equal(importerFor('a.igs').id, 'iges');
  assert.equal(importerFor('a.brp').id, 'brep');
  assert.equal(importerFor('a.x_b').id, 'xt');
  assert.equal(importerFor('a.FCStd').id, 'fcstd');
});

test('STEP round trip: one object per solid with the same volumes', async () => {
  const { doc: src, names } = await threeShapes();
  const { doc, made } = await roundTrip('step', src, names);
  assert.equal(made.length, 3);
  for (const n of made) assert.equal(doc.get(n).type, 'part.feature');
  const want = volumesOf(src, names);
  volumesOf(doc, made).forEach((v, i) => near(v, want[i]));
  assert.equal(doc.get(made[0]).label, 'parts 1');
});

test('BREP round trip (one object, and a compound split into its solids)', async () => {
  const { doc: src, names } = await threeShapes();
  const one = await roundTrip('brep', src, [names[0]], 'block.brep');
  assert.equal(one.made.length, 1);
  assert.equal(one.doc.get(one.made[0]).label, 'block');
  near(volume(one.doc, one.made[0]), 6000);
  const all = await roundTrip('brep', src, names, 'all.brp');
  assert.equal(all.made.length, 3);
  const want = volumesOf(src, names);
  volumesOf(all.doc, all.made).forEach((v, i) => near(v, want[i]));
});

test('IGES round trip', { timeout: 120000 }, async () => {
  const { doc: src, names } = await threeShapes();
  const { doc, made, data } = await roundTrip('iges', src, names);
  assert.match(typeof data === 'string' ? data : strFromU8(data), /^ {72}S0000001\r?\n/, 'an IGES start section');
  assert.equal(made.length, 3);
  const want = volumesOf(src, names);
  volumesOf(doc, made).forEach((v, i) => near(v, want[i]));
});

test('XT round trip, text and binary', { timeout: 120000 }, async () => {
  const { doc: src, names } = await threeShapes();
  const want = volumesOf(src, [names[0], names[1]]);
  const text = await roundTrip('x_t', src, [names[0], names[1]]);
  assert.equal(typeof text.data, 'string');
  assert.equal(text.made.length, 2);
  volumesOf(text.doc, text.made).forEach((v, i) => near(v, want[i]));
  const bin = await roundTrip('x_b', src, [names[0]], 'block.x_b');
  assert.ok(bin.data instanceof Uint8Array);
  near(volume(bin.doc, bin.made[0]), 6000);
});

test('FCStd round trip: three shapes, labels, visibility and colours', async () => {
  const { doc: src, names } = await threeShapes();
  const { doc, made, data } = await roundTrip('fcstd', src, []);
  const files = unzipSync(data);
  assert.ok(files['Document.xml'] && files['GuiDocument.xml'] && files['PartShape.brp']);
  const xml = parseXml(strFromU8(files['Document.xml']));
  const docNode = xml.children.find((c) => c.name === 'Document');
  assert.equal(docNode.attrs.SchemaVersion, '4');
  assert.equal(made.length, 3);
  const want = volumesOf(src, names);
  volumesOf(doc, made).forEach((v, i) => near(v, want[i]));
  assert.deepEqual(made.map((n) => doc.get(n).label).sort(), names.map((n) => src.get(n).label).sort());
  const byLabel = (d, label) => d.list().find((o) => o.label === label);
  assert.equal(byLabel(doc, src.get(names[1]).label).view.Visibility, false);
  assert.equal(byLabel(doc, src.get(names[2]).label).view.ShapeColor, '#ff8000');
});

/** A hand-made FCStd document with primitives, booleans, an extrusion and a shape-only object. */
function sampleFcstd() {
  const R = rep();
  const loose = R.makeBox([0, 0, 0], [2, 2, 2]).translate([100, 0, 0]);
  const prop = (name, type, inner) => `<Property name="${name}" type="${type}">${inner}</Property>`;
  const label = (v) => prop('Label', 'App::PropertyString', `<String value="${v}"/>`);
  const placement = (x, y, z, angleRad = 0, axis = [0, 0, 1]) => prop('Placement', 'App::PropertyPlacement', `<PropertyPlacement Px="${x}" Py="${y}" Pz="${z}" Q0="${axis[0] * Math.sin(angleRad / 2)}" Q1="${axis[1] * Math.sin(angleRad / 2)}" Q2="${axis[2] * Math.sin(angleRad / 2)}" Q3="${Math.cos(angleRad / 2)}"/>`);
  const len = (n, v) => prop(n, 'App::PropertyLength', `<Float value="${v}"/>`);
  const objects = [
    ['Box', 'Part::Box', [label('Big box'), placement(0, 0, 0), len('Length', 10), len('Width', 10), len('Height', 10)]],
    ['Cylinder', 'Part::Cylinder', [label('Hole'), placement(5, 5, -1), len('Radius', 2), len('Height', 12), prop('Angle', 'App::PropertyAngle', '<Float value="360"/>')]],
    ['Cut', 'Part::Cut', [label('Drilled'), prop('Base', 'App::PropertyLink', '<Link value="Box"/>'), prop('Tool', 'App::PropertyLink', '<Link value="Cylinder"/>')]],
    ['Sphere', 'Part::Sphere', [label('Ball'), placement(30, 0, 0), len('Radius', 3)]],
    ['Cone', 'Part::Cone', [label('Cone'), placement(0, 30, 0, Math.PI / 2, [1, 0, 0]), len('Radius1', 2), len('Radius2', 1), len('Height', 5)]],
    ['Torus', 'Part::Torus', [label('Ring'), placement(0, -30, 0), len('Radius1', 6), len('Radius2', 1)]],
    ['Fusion', 'Part::MultiFuse', [label('Pair'), prop('Shapes', 'App::PropertyLinkList', '<LinkList count="2"><Link value="Sphere"/><Link value="Cone"/></LinkList>')]],
    ['Plane', 'Part::Plane', [label('Sheet'), len('Length', 4), len('Width', 3)]],
    ['Extrude', 'Part::Extrusion', [label('Slab'), prop('Base', 'App::PropertyLink', '<Link value="Plane"/>'), prop('Dir', 'App::PropertyVector', '<PropertyVector valueX="0" valueY="0" valueZ="1"/>'), prop('DirMode', 'App::PropertyEnumeration', '<Integer value="0"/>'), len('LengthFwd', 2), len('LengthRev', 0), prop('Solid', 'App::PropertyBool', '<Bool value="true"/>')]],
    ['Imported', 'Part::Feature', [label('Loose &amp; free'), prop('Shape', 'Part::PropertyPartShape', '<Part file="PartShape7.brp"/>')]],
    ['Origin', 'App::Origin', [label('Origin')]],
  ];
  const planeShape = R.makePolygon([[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]]);
  let xml = '<?xml version=\'1.0\' encoding=\'utf-8\'?>\n<Document SchemaVersion="4" FileVersion="1">\n<Objects Count="11">\n';
  xml += objects.map(([n, t], i) => `<Object type="${t}" name="${n}" id="${i + 1}"/>`).join('\n');
  xml += '\n</Objects>\n<ObjectData Count="11">\n';
  xml += objects.map(([n, , props]) => `<Object name="${n}"><Properties Count="${props.length}">${props.join('')}${n === 'Plane' ? prop('Shape', 'Part::PropertyPartShape', '<Part file="PartShape8.brp"/>') : ''}</Properties></Object>`).join('\n');
  xml += '\n</ObjectData>\n</Document>\n';
  const gui = '<?xml version=\'1.0\' encoding=\'utf-8\'?>\n<Document SchemaVersion="1"><ViewProviderData Count="2">'
    + '<ViewProvider name="Box"><Properties Count="1"><Property name="Visibility" type="App::PropertyBool"><Bool value="false"/></Property></Properties></ViewProvider>'
    + '<ViewProvider name="Cut"><Properties Count="1"><Property name="ShapeColor" type="App::PropertyColor"><PropertyColor value="4278190080"/></Property></Properties></ViewProvider>'
    + '</ViewProviderData></Document>';
  return zipSync({ 'Document.xml': strToU8(xml), 'GuiDocument.xml': strToU8(gui), 'PartShape7.brp': strToU8(brepText(R, loose)), 'PartShape8.brp': strToU8(brepText(R, planeShape)) });
}

test('FCStd import maps primitives, booleans and extrusions to parametric objects', async () => {
  const doc = newDoc();
  const made = await importerFor('sample.FCStd').import(sampleFcstd(), { doc, R: rep(), name: 'sample.FCStd', language: 'en', options: {} });
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  assert.equal(made.length, 10, 'App::Origin has no shape and is left out');
  const byLabel = (label) => doc.list().find((o) => o.label === label);
  assert.equal(byLabel('Big box').type, 'part.box');
  assert.equal(byLabel('Big box').view.Visibility, false);
  const cut = byLabel('Drilled');
  assert.equal(cut.type, 'part.cut');
  assert.equal(cut.props.Base, byLabel('Big box').name);
  assert.equal(cut.view.ShapeColor, '#ff0000');
  near(volume(doc, cut.name), 1000 - Math.PI * 4 * 10, 1e-6);
  const fusion = byLabel('Pair');
  assert.equal(fusion.type, 'part.fuse');
  near(volume(doc, fusion.name), (4 / 3) * Math.PI * 27 + (Math.PI * 5 * (4 + 2 + 1)) / 3, 1e-6);
  // The cone was turned about X by 90°: it runs along −Y from its base.
  const [lo, hi] = doc.results.get(byLabel('Cone').name).shape.boundingBox.bounds;
  near(lo[1], 25, 1e-6); near(hi[1], 30, 1e-6);
  near(volume(doc, byLabel('Ring').name), 2 * Math.PI ** 2 * 6 * 1, 1e-6);
  const slab = byLabel('Slab');
  assert.equal(slab.type, 'part.extrude');
  near(volume(doc, slab.name), 24, 1e-6);
  assert.equal(byLabel('Sheet').type, 'part.feature');
  const loose = byLabel('Loose & free');
  assert.equal(loose.type, 'part.feature');
  near(volume(doc, loose.name), 8, 1e-6);
});
