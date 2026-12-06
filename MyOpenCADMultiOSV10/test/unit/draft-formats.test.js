import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { FORMATS, importerFor, exporterFor } from '../../src/io/formats.js';
import { readDxf } from '../../src/cad/dxf-read.js';
import { readDwg } from '../../src/cad/dwg/read.js';
import '../../src/wb/part.js';
import '../../src/io/draft-formats.js';
import { svgItems, parsePathData, parseTransform, nearestAci } from '../../src/io/draft-formats.js';
import { edgesOf, sampleEdge, polylineLength } from '../../src/wb/draft-geom.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'T' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const add = (doc, type, props = {}, extra = {}) => doc.addObject(type, { props, ...extra }).name;
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); }
const ctx = (doc, options = {}) => ({ doc, R: rep(), name: 'drawing', language: 'en', options });
const drawn = (doc, names) => names.filter((n) => !['draft.layer'].includes(doc.get(n).type));
/** Total edge length of objects with shapes (free-form curves measured along dense points of the curve itself). */
const edgeLength = (e) => (['LINE', 'CIRCLE'].includes(e.geomType) ? rep().measureLength(e) : polylineLength(sampleEdge(e, 20000)));
const totalLength = (doc, names) => names.reduce((s, n) => s + edgesOf(doc.results.get(n)?.shape).reduce((t, e) => t + edgeLength(e), 0), 0);

/** A document with one of each kind of 2D geometry (on two layers). */
async function sampleDoc() {
  const doc = newDoc();
  const names = [
    add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0]], MakeFace: false }),
    add(doc, 'draft.wire', { Points: [[0, 20, 0], [20, 20, 0], [20, 30, 0], [0, 30, 0]], Closed: true, FilletRadius: 2 }),
    add(doc, 'draft.wire', { Points: [[40, 0, 0], [50, 0, 0], [55, 5, 0]], MakeFace: false }),
    add(doc, 'draft.circle', { Radius: 5, Placement: { base: [30, 10, 0], axis: [0, 0, 1], angle: 0 } }),
    add(doc, 'draft.circle', { Radius: 4, FirstAngle: 10, LastAngle: 200, MakeFace: false, Placement: { base: [60, 10, 0], axis: [0, 0, 1], angle: 0 } }),
    add(doc, 'draft.ellipse', { MajorRadius: 8, MinorRadius: 3, Placement: { base: [80, 10, 0], axis: [0, 0, 1], angle: 30 } }),
    add(doc, 'draft.bspline', { Points: [[0, 50, 0], [10, 60, 0], [20, 50, 0], [30, 60, 0]], MakeFace: false }),
    add(doc, 'draft.point', { X: 5, Y: 5, Z: 0 }),
    add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 10, 10]], MakeFace: false }),
  ];
  const layer = doc.addObject('draft.layer', { props: { Group: names.slice(0, 3), LineColor: '#ff0000' }, label: 'Outline' }).name;
  await build(doc);
  return { doc, names, layer };
}

test('the draft formats are registered for DXF, DWG and SVG', () => {
  for (const id of ['dxf', 'dwg', 'svg']) { assert.ok(FORMATS.get(id)?.import && FORMATS.get(id)?.export, id); assert.equal(FORMATS.get(id).kind, '2d'); }
  assert.equal(importerFor('plan.DXF').id, 'dxf'); assert.equal(exporterFor('svg').id, 'svg');
  assert.equal(FORMATS.get('dwg').binary, true);
  assert.equal(nearestAci('#ff0000'), 1); assert.equal(nearestAci('#000000'), 7);
});

for (const version of ['AC1015', 'R12']) {
  test(`DXF ${version}: export then import gives the same entities and lengths`, async () => {
    const { doc, names } = await sampleDoc();
    const text = await FORMATS.get('dxf').export(names, ctx(doc, { version }));
    const model = readDxf(text);
    assert.equal(model.release, version === 'R12' ? 'AC1009' : 'AC1015');
    const kinds = model.modelSpace.map((e) => e.name).sort();
    if (version === 'AC1015') assert.deepEqual(kinds, ['ARC', 'CIRCLE', 'ELLIPSE', 'LINE', 'LINE', 'LWPOLYLINE', 'LWPOLYLINE', 'LWPOLYLINE', 'POINT', ].sort());
    assert.equal(model.modelSpace.length, names.length);
    assert.ok(model.layers.has('Outline'));
    const back = newDoc();
    const made = await FORMATS.get('dxf').import(text, ctx(back));
    await build(back);
    assert.equal(drawn(back, made).length, model.modelSpace.length);
    near(totalLength(back, drawn(back, made)), totalLength(doc, names), 1e-4);
    // The rounded rectangle came back as one closed wire with bulges, the same area.
    const rounded = drawn(back, made).map((n) => back.get(n)).find((o) => o.type === 'draft.wire' && o.props.Closed);
    assert.ok(rounded.props.Bulges.some((b) => Math.abs(b) > 0.1));
    near(back.shapeInfo(rounded.name).Length, 2 * (20 + 10) - 8 * 2 + 4 * Math.PI, 1e-6);
    // The 3D line keeps its height; the layer holds its members.
    assert.ok(back.list().some((o) => o.type === 'draft.wire' && o.props.Points.some((p) => Math.abs(p[2] - 10) < 1e-9)));
    const layer = back.list().find((o) => o.type === 'draft.layer' && o.label === 'Outline');
    assert.equal(layer.props.Group.length, 3); assert.equal(layer.props.LineColor, '#ff0000');
  });
}

test('DXF annotations: dimensions and texts are written as lines and texts', async () => {
  const doc = newDoc();
  const dim = add(doc, 'draft.dimension', { Start: [0, 0, 0], End: [40, 0, 0], Dimline: [20, 10, 0] });
  const text = add(doc, 'draft.text', { Text: ['Hello'], FontSize: 5, Placement: { base: [1, 2, 0], axis: [0, 0, 1], angle: 90 } });
  await build(doc);
  const out = await FORMATS.get('dxf').export([dim, text], ctx(doc));
  const model = readDxf(out);
  const texts = model.modelSpace.filter((e) => e.name === 'TEXT');
  assert.deepEqual(texts.map((t) => t.text).sort(), ['40.00 mm', 'Hello']);
  const hello = texts.find((t) => t.text === 'Hello');
  near(hello.rotation, Math.PI / 2); near(hello.height, 5);
  assert.ok(model.modelSpace.filter((e) => e.name === 'LINE').length >= 3);
  const back = newDoc();
  const made = await FORMATS.get('dxf').import(out, ctx(back));
  const t = made.map((n) => back.get(n)).find((o) => o.type === 'draft.text' && o.props.Text[0] === 'Hello');
  near(t.props.Placement.angle, 90); near(t.props.FontSize, 5);
});

test('DXF import: blocks, inserts, bulges, splines, ellipses, units and layers', async () => {
  const lines = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '5', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '2',
    '0', 'LAYER', '2', 'WALLS', '70', '0', '62', '3', '6', 'CONTINUOUS',
    '0', 'LAYER', '2', 'HOLES', '70', '0', '62', '5', '6', 'CONTINUOUS', '0', 'ENDTAB', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'BLOCKS',
    '0', 'BLOCK', '2', 'HOLE', '70', '0', '10', '0', '20', '0', '30', '0',
    '0', 'CIRCLE', '8', 'HOLES', '10', '0', '20', '0', '30', '0', '40', '1',
    '0', 'ENDBLK', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LWPOLYLINE', '8', 'WALLS', '90', '2', '70', '1', '10', '0', '20', '0', '42', '1', '10', '10', '20', '0', '42', '1',
    '0', 'INSERT', '8', 'HOLES', '2', 'HOLE', '10', '5', '20', '5', '30', '0', '41', '2', '42', '2', '50', '0',
    '0', 'INSERT', '8', 'HOLES', '2', 'HOLE', '10', '20', '20', '5', '30', '0',
    '0', 'ELLIPSE', '8', 'WALLS', '10', '0', '20', '0', '30', '0', '11', '4', '21', '0', '31', '0', '40', '0.5', '41', '0', '42', '3.14159265358979',
    '0', 'SPLINE', '8', 'WALLS', '70', '8', '71', '3', '11', '0', '21', '0', '31', '0', '11', '1', '21', '1', '31', '0', '11', '2', '21', '0', '31', '0',
    '0', 'TEXT', '8', 'WALLS', '10', '0', '20', '0', '30', '0', '40', '0.25', '1', 'Room',
    '0', 'ENDSEC', '0', 'EOF',
  ];
  const doc = newDoc();
  const made = await FORMATS.get('dxf').import(lines.join('\n'), ctx(doc));
  await build(doc);
  const objs = made.map((n) => doc.get(n));
  const circles = objs.filter((o) => o.type === 'draft.circle');
  // Centimetres: the inserted unit circles are 20 mm and 10 mm across, at (50, 50) and (200, 50).
  assert.deepEqual(circles.map((o) => o.props.Radius).sort((a, b) => a - b), [10, 20]);
  near(circles.find((o) => o.props.Radius === 20).props.Placement.base[0], 50);
  const disc = objs.find((o) => o.type === 'draft.wire');
  near(doc.shapeInfo(disc.name).Length, Math.PI * 100, 1e-9);
  assert.ok(objs.some((o) => o.type === 'draft.bspline'));
  assert.equal(objs.find((o) => o.type === 'draft.text').props.FontSize, 2.5);
  const layers = objs.filter((o) => o.type === 'draft.layer');
  assert.deepEqual(layers.map((l) => l.label).sort(), ['HOLES', 'WALLS']);
  assert.equal(layers.find((l) => l.label === 'HOLES').props.Group.length, 2);
  assert.equal(layers.find((l) => l.label === 'WALLS').props.LineColor, '#00ff00');
});

for (const version of ['R2000', 'R2018']) {
  test(`DWG ${version}: export then import gives the same entities and lengths`, async () => {
    const { doc, names } = await sampleDoc();
    const bytes = await FORMATS.get('dwg').export(names, ctx(doc, { version }));
    assert.ok(bytes instanceof Uint8Array);
    const model = readDwg(bytes);
    assert.equal(model.modelSpace.length, names.length);
    const back = newDoc();
    const made = await FORMATS.get('dwg').import(bytes, ctx(back));
    await build(back);
    assert.equal(drawn(back, made).length, names.length);
    near(totalLength(back, drawn(back, made)), totalLength(doc, names), 1e-4);
    assert.ok(back.list().some((o) => o.type === 'draft.layer' && o.label === 'Outline'));
  });
}

test('SVG export then import: same paths, lengths within tolerance', async () => {
  const { doc, names } = await sampleDoc();
  const shapes = names.filter((n) => doc.get(n).type !== 'draft.point');
  const svg = await FORMATS.get('svg').export(shapes, ctx(doc));
  assert.match(svg, /<svg [^>]*width="[\d.]+mm"/);
  assert.match(svg, /stroke="#ff0000"/);
  const back = newDoc();
  const made = await FORMATS.get('svg').import(svg, ctx(back));
  await build(back);
  assert.equal(made.length, shapes.length);
  // The 3D line comes back flat (a top view); everything else keeps its length.
  const flat = totalLength(doc, shapes) - Math.hypot(10, 10, 10) + Math.hypot(10, 10);
  near(totalLength(back, made), flat, 1e-3);
  const circle = made.map((n) => back.get(n)).find((o) => o.type === 'draft.bezcurve' && Math.abs(back.shapeInfo(o.name).BoundBox.XLength - 10) < 1e-6);
  assert.ok(circle);
  near(back.shapeInfo(circle.name).BoundBox.XMin, 25, 1e-6);
  near(back.shapeInfo(circle.name).BoundBox.YMin, 5, 1e-6);
});

test('SVG import: shapes, path commands, transforms and units', async () => {
  const svg = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 200 100">
  <defs><path d="M0 0 L 999 999"/></defs>
  <rect x="10" y="10" width="40" height="20" stroke="#0000ff"/>
  <rect x="60" y="10" width="40" height="20" rx="5"/>
  <circle cx="20" cy="70" r="10"/>
  <ellipse cx="60" cy="70" rx="20" ry="10"/>
  <line x1="0" y1="0" x2="30" y2="40"/>
  <polyline points="0,0 10,0 10,10"/>
  <polygon points="0,0 10,0 10,10"/>
  <g transform="translate(100,0) scale(2)"><path d="M0,0 h10 v10 H0 Z m20,0 q5,10 10,0 t10,0 c0,5 5,5 5,0 s5,-5 5,0 a5,5 0 0 1 10,0"/></g>
  <g transform="matrix(1,0,0,1,150,50) rotate(90)"><circle cx="0" cy="0" r="4"/></g>
  <circle cx="0" cy="0" r="2" transform="scale(2,1)"/>
</svg>`;
  const items = svgItems(svg);
  const kinds = items.map((i) => i.kind);
  assert.deepEqual(kinds, ['poly', 'bezier', 'circle', 'ellipse', 'line', 'poly', 'poly', 'poly', 'bezier', 'circle', 'bezier']);
  // 2 user units per mm, y flipped about the user-space origin.
  const rect = items[0]; assert.deepEqual(rect.pts[0], [5, -5, 0]); assert.equal(rect.color, '#0000ff'); assert.equal(rect.closed, true);
  assert.equal(items[2].r, 5); assert.deepEqual(items[2].c, [10, -35, 0]);
  // On the page: the lower left corner of the 100-unit high view box at the origin.
  assert.deepEqual(svgItems(svg, { page: true })[0].pts[0], [5, 45, 0]);
  near(items[3].rx, 10); near(items[3].ry, 5);
  assert.equal(items[5].closed, false); assert.equal(items[6].closed, true);
  const doc = newDoc();
  const made = await FORMATS.get('svg').import(svg, ctx(doc));
  await build(doc);
  assert.equal(made.length, items.length);
  // The rounded rectangle: 2 × (20 + 10) − 8 × 2.5 + 2π × 2.5 mm.
  near(doc.shapeInfo(made[1]).Length, 60 - 20 + 5 * Math.PI, 1e-3);
  near(doc.shapeInfo(made[4]).Length, 25);
  // The square in the scaled group: 4 × 10 user units × 2 (scale) / 2 (units per mm).
  near(doc.shapeInfo(made[7]).Length, 40);
  // The rotated circle stays a circle of radius 2 mm at (75, −25).
  near(doc.get(made[9]).props.Radius, 2); near(doc.get(made[9]).props.Placement.base[0], 75); near(doc.get(made[9]).props.Placement.base[1], -25);
  // Default units: 96 per inch.
  const px = svgItems('<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="96" y2="0"/></svg>');
  near(px[0].b[0] - px[0].a[0], 25.4, 1e-4);
  assert.equal(parsePathData('M0 0 L10 0 Z M5 5 l1 1').length, 2);
  const m = parseTransform('translate(10 20) rotate(90)'); near(m[4], 10); near(m[1], 1);
});
