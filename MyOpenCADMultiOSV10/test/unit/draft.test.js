import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { TYPES, typeOf } from '../../src/core/types.js';
import { normalizePlacement, applyPoint } from '../../src/core/placement.js';
import { COMMANDS, command, workbench } from '../../src/wb/registry.js';
import '../../src/wb/part.js';
import '../../src/wb/sketcher.js';
import { layerStyle, workingPlane } from '../../src/wb/draft.js';
import { arrayTransforms } from '../../src/wb/draft-arrays.js';
import { hatchRings, formatLength } from '../../src/wb/draft-annot.js';
import { offsetPolyline } from '../../src/wb/draft-edit.js';
import { edgesOf } from '../../src/wb/draft-geom.js';
import '../../src/wb/draft-cmds.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'T' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const add = (doc, type, props = {}) => doc.addObject(type, { props }).name;
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); return r; }
const area = (doc, n) => doc.shapeInfo(n).Area;
const edgeLength = (doc, n) => edgesOf(doc.results.get(n).shape).reduce((s, e) => s + rep().measureLength(e), 0);

/** A stand-in for the app: the methods the draft commands call. */
function fakeApp(doc, { selection = [], form = {} } = {}) {
  const app = {
    sel: selection.map((s) => (typeof s === 'string' ? { obj: s } : s)),
    formValues: form, forms: [], notes: [], created: [],
    hasDoc: () => true, doc: () => doc, lang: () => 'en',
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))],
    selection: () => app.sel,
    selectionLink: (kind) => { const s = app.sel.filter((x) => x.sub?.startsWith(kind)); return s.length ? { obj: s[0].obj, subs: s.map((x) => x.sub) } : null; },
    hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    transact: (label, fn) => doc.transact(label, fn),
    recompute: () => doc.recompute(),
    notify: (kind, text) => app.notes.push([kind, text]),
    select: (list) => { app.sel = list.map((obj) => ({ obj })); },
    form: async ({ title, fields }) => { app.forms.push({ title, fields }); return { ...Object.fromEntries(fields.map((f) => [f.key, f.value])), ...app.formValues }; },
    create: (type, { props }) => { const o = doc.addObject(type, { props }); app.created.push(o.name); return o; },
  };
  return app;
}

test('every draft type and command has Korean and English names; the workbench lists only defined commands', () => {
  const types = [...TYPES.values()].filter((t) => t.id.startsWith('draft.'));
  assert.ok(types.length >= 24, `only ${types.length} draft types`);
  for (const t of types) {
    assert.ok(t.ko && t.en, `${t.id} names`);
    for (const p of t.props) assert.ok(p.ko && p.en, `${t.id}.${p.key} labels`);
  }
  const wb = workbench('draft');
  assert.equal(wb.ko, '드래프트'); assert.equal(wb.en, 'Draft'); assert.equal(wb.order, 30);
  assert.deepEqual(wb.toolbars.map((t) => t.id), ['draft.drafting', 'draft.annotation', 'draft.modification', 'draft.arrays', 'draft.utility', 'draft.snap']);
  const ids = (items) => items.flatMap((i) => (typeof i === 'string' ? (i === '-' ? [] : [i]) : i.flyout ?? ids(i.sub?.items ?? [])));
  for (const id of [...wb.toolbars.flatMap((t) => ids(t.items)), ...wb.menus.flatMap((m) => ids(m.items))]) {
    assert.ok(command(id), `command ${id}`);
    assert.ok(command(id).ko && command(id).en, `${id} names`);
    assert.match(command(id).icon, /^draft/, `${id} icon`);
  }
  assert.ok([...COMMANDS.keys()].filter((k) => k.startsWith('draft.')).length >= 45);
});

test('wires: length, closed face area, fillet and chamfer corners, bulge arcs', async () => {
  const doc = newDoc();
  const open = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0], [10, 5, 0]], MakeFace: false });
  const sq = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], Closed: true });
  const round = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], Closed: true, FilletRadius: 2 });
  const cut = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], Closed: true, ChamferSize: 1 });
  // A half disc: a straight diameter closed by a bulge of 1 (180°).
  const half = add(doc, 'draft.wire', { Points: [[-5, 0, 0], [5, 0, 0]], Closed: true, Bulges: [0, 1] });
  const sub = add(doc, 'draft.wire', { Points: [[0, 0, 0], [9, 0, 0]], Subdivisions: 2, MakeFace: false });
  await build(doc);
  near(doc.results.get(open).length, 15);
  near(area(doc, sq), 100);
  near(area(doc, round), 100 - (4 - Math.PI) * 4, 1e-6);
  near(area(doc, cut), 100 - 4 * 0.5, 1e-6);
  near(area(doc, half), (Math.PI * 25) / 2, 1e-6);
  assert.equal(edgesOf(doc.results.get(sub).shape).length, 3);
  assert.equal(typeof doc.results.get(sq).faces, 'function');
});

test('circles, arcs, ellipses, rectangles and polygons measure as expected', async () => {
  const doc = newDoc();
  const c = add(doc, 'draft.circle', { Radius: 5 });
  const arc = add(doc, 'draft.circle', { Radius: 5, FirstAngle: 30, LastAngle: 120, MakeFace: false });
  const e = add(doc, 'draft.ellipse', { MajorRadius: 6, MinorRadius: 2 });
  const et = add(doc, 'draft.ellipse', { MajorRadius: 2, MinorRadius: 6 });
  const r = add(doc, 'draft.rectangle', { Length: 20, Height: 10, FilletRadius: 3 });
  const grid = add(doc, 'draft.rectangle', { Length: 20, Height: 10, Rows: 2, Columns: 4 });
  const pi = add(doc, 'draft.polygon', { FacesNumber: 6, Radius: 5, DrawMode: 'inscribed' });
  const pc = add(doc, 'draft.polygon', { FacesNumber: 6, Radius: 5, DrawMode: 'circumscribed' });
  await build(doc);
  near(area(doc, c), Math.PI * 25);
  near(doc.shapeInfo(arc).Length, (5 * Math.PI * 90) / 180);
  near(area(doc, e), Math.PI * 12, 1e-6);
  const bb = doc.shapeInfo(et).BoundBox; near(bb.YLength, 12); near(bb.XLength, 4);
  near(area(doc, r), 200 - (4 - Math.PI) * 9, 1e-6);
  near(area(doc, grid), 200, 1e-9);
  assert.equal(doc.results.get(grid).shape.faces.length, 8);
  near(area(doc, pi), 1.5 * Math.sqrt(3) * 25, 1e-9);
  near(area(doc, pc), 6 * 25 * Math.tan(Math.PI / 6), 1e-9);
});

test('B-splines pass through their points, Bézier curves split by degree, points and placements', async () => {
  const doc = newDoc();
  const pts = [[0, 0, 0], [10, 10, 0], [20, 0, 0], [30, 10, 0]];
  const bs = add(doc, 'draft.bspline', { Points: pts, MakeFace: false });
  const closed = add(doc, 'draft.bspline', { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], Closed: true });
  const bz = add(doc, 'draft.bezcurve', { Points: [[0, 0, 0], [5, 10, 0], [15, 10, 0], [20, 0, 0], [25, -10, 0], [35, -10, 0], [40, 0, 0]], Degree: 3 });
  const pt = add(doc, 'draft.point', { X: 1, Y: 2, Z: 3, Placement: { base: [10, 0, 0], axis: [0, 0, 1], angle: 90 } });
  await build(doc);
  const s = doc.results.get(bs).shape;
  near(s.startPoint.x, 0, 1e-6); near(s.endPoint.x, 30, 1e-6);
  assert.ok(area(doc, closed) > 80);
  assert.equal(edgesOf(doc.results.get(bz).shape).length, 2);
  assert.deepEqual(doc.results.get(bz).continuity, [1]);
  const p = doc.results.get(pt).points[0];
  near(p[0], 8); near(p[1], 1); near(p[2], 3);
});

test('a shape string is made of glyph faces and can be centred', async () => {
  const doc = newDoc();
  const ss = add(doc, 'draft.shapeString', { String: 'Ab', Size: 10, Justification: 'Middle-Center' });
  const wires = add(doc, 'draft.shapeString', { String: 'Ab', Size: 10, MakeFace: false, Tracking: 3 });
  await build(doc);
  const shape = doc.results.get(ss).shape;
  assert.ok(shape.faces.length >= 2);
  assert.ok(area(doc, ss) > 10);
  const bb = doc.shapeInfo(ss).BoundBox;
  near((bb.XMin + bb.XMax) / 2, 0, 1e-6); near((bb.YMin + bb.YMax) / 2, 0, 1e-6);
  assert.equal(doc.results.get(wires).shape.faces.length, 0);
  assert.ok(doc.shapeInfo(wires).BoundBox.XLength > bb.XLength);
});

test('dimensions measure distances, radii and angles; labels and texts carry their text', async () => {
  const doc = newDoc();
  const dim = add(doc, 'draft.dimension', { Start: [0, 0, 0], End: [30, 40, 0], Dimline: [0, 10, 0], Decimals: 1 });
  const proj = add(doc, 'draft.dimension', { Start: [0, 0, 0], End: [30, 40, 0], Dimline: [0, -5, 0], Direction: [1, 0, 0], Unit: 'cm', Decimals: 2 });
  const sq = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0]], Closed: false, MakeFace: false });
  const linked = add(doc, 'draft.dimension', { LinkedGeometry: { obj: sq, subs: ['Edge1'] }, Dimline: [5, -3, 0] });
  const circle = add(doc, 'draft.circle', { Radius: 4, Placement: { base: [1, 2, 0], axis: [0, 0, 1], angle: 0 } });
  const rad = add(doc, 'draft.radialDimension', { LinkedGeometry: { obj: circle, subs: ['Edge1'] }, Diameter: true });
  const ang = add(doc, 'draft.angularDimension', { LinkedGeometry: { obj: sq, subs: ['Edge1', 'Edge2'] } });
  const ang2 = add(doc, 'draft.angularDimension', { FirstAngle: 10, LastAngle: 55 });
  const label = add(doc, 'draft.label', { Target: { obj: circle, subs: [] }, LabelType: 'Area', Decimals: 3, TargetPoint: [1, 2, 0], Placement: { base: [20, 20, 0], axis: [0, 0, 1], angle: 0 } });
  const text = add(doc, 'draft.text', { Text: ['First', 'Second'], FontSize: 4 });
  await build(doc);
  const d = doc.results.get(dim);
  near(d.value, 50); assert.equal(d.labels[0].text, '50.0 mm');
  assert.ok(d.lines.length >= 3);
  near(doc.results.get(proj).value, 30); assert.equal(doc.results.get(proj).labels[0].text, '3.00 cm');
  near(doc.results.get(linked).value, 10);
  near(doc.results.get(rad).value, 8); assert.match(doc.results.get(rad).labels[0].text, /^⌀8\.00 mm$/);
  near(doc.results.get(ang).value, 90, 1e-9);
  near(doc.results.get(ang2).value, 45);
  assert.equal(doc.results.get(label).labels[0].text, `${(Math.PI * 16).toFixed(3)} mm²`);
  assert.deepEqual(doc.results.get(text).labels.map((l) => l.text), ['First', 'Second']);
  near(doc.results.get(text).labels[1].at[1], -5.6);
  assert.equal(formatLength(12.345, { decimals: 1, unit: 'mm', showUnit: false }), '12.3');
});

test('hatching fills a face with lines inside its outline (holes left out)', async () => {
  // Pure: a 10 × 10 square with a 4 × 4 hole, horizontal lines 1 apart.
  const segs = hatchRings([[[0, 0], [10, 0], [10, 10], [0, 10]], [[3, 3], [7, 3], [7, 7], [3, 7]]], 1, 0, 0.5);
  const total = segs.reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
  near(total, 100 - 16, 1e-9);
  const doc = newDoc();
  const r = add(doc, 'draft.rectangle', { Length: 20, Height: 10 });
  const h = add(doc, 'draft.hatch', { Base: r, Spacing: 1, Angle: 0, Offset: 0.5 });
  const x = add(doc, 'draft.hatch', { Base: r, Spacing: 2, Angle: 45, Pattern: 'Cross' });
  await build(doc);
  const hr = doc.results.get(h);
  assert.equal(hr.lines.length, 10);
  for (const l of hr.lines) near(Math.hypot(l.points[1][0] - l.points[0][0], l.points[1][1] - l.points[0][1]), 20, 1e-9);
  for (const l of doc.results.get(x).lines) for (const p of l.points) assert.ok(p[0] > -1e-6 && p[0] < 20 + 1e-6 && p[1] > -1e-6 && p[1] < 10 + 1e-6);
});

test('arrays: ortho, polar and circular counts and volumes; path and point arrays', async () => {
  assert.equal(arrayTransforms({ ArrayType: 'ortho', NumberX: 3, NumberY: 2, NumberZ: 2, IntervalX: [1, 0, 0], IntervalY: [0, 1, 0], IntervalZ: [0, 0, 1] }).length, 12);
  assert.equal(arrayTransforms({ ArrayType: 'circular', NumberCircles: 3, RadialDistance: 20, TangentialDistance: 20, Symmetry: 4, Axis: [0, 0, 1], Center: [0, 0, 0] }).length, 1 + 4 + 12);
  const doc = newDoc();
  const box = add(doc, 'part.box', { Length: 2, Width: 2, Height: 2 });
  const ortho = add(doc, 'draft.array', { Base: box, ArrayType: 'ortho', NumberX: 3, NumberY: 2, IntervalX: [5, 0, 0], IntervalY: [0, 5, 0] });
  const fused = add(doc, 'draft.array', { Base: box, ArrayType: 'ortho', NumberX: 3, IntervalX: [1, 0, 0], Fuse: true });
  const polar = add(doc, 'draft.array', { Base: box, ArrayType: 'polar', NumberPolar: 6, Center: [-10, 0, 0], Axis: [0, 0, 1] });
  const half = add(doc, 'draft.array', { Base: box, ArrayType: 'polar', NumberPolar: 3, Angle: 180, Center: [-10, 0, 0] });
  const circ = add(doc, 'draft.array', { Base: box, ArrayType: 'circular', NumberCircles: 2, RadialDistance: 10, TangentialDistance: 10 });
  const path = add(doc, 'draft.wire', { Points: [[0, 0, 0], [30, 0, 0], [30, 30, 0]], MakeFace: false });
  const pa = add(doc, 'draft.pathArray', { Base: box, PathObject: { obj: path, subs: [] }, Count: 7, Align: true });
  const pts = add(doc, 'draft.wire', { Points: [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0]], Closed: true, MakeFace: false });
  const pta = add(doc, 'draft.pointArray', { Base: box, PointObject: pts });
  await build(doc);
  assert.equal(doc.results.get(ortho).count, 6); near(doc.shapeInfo(ortho).Volume, 48);
  near(doc.shapeInfo(fused).Volume, 8 * 2, 1e-6); assert.equal(doc.results.get(fused).shape.solids.length, 1);
  assert.equal(doc.results.get(polar).count, 6); near(doc.shapeInfo(polar).Volume, 48);
  assert.equal(doc.results.get(half).count, 3);
  const hbb = doc.shapeInfo(half).BoundBox; near(hbb.XMin, -22, 1e-6);
  assert.equal(doc.results.get(circ).count, 1 + 6);
  assert.equal(doc.results.get(pa).count, 7);
  const last = doc.results.get(pa).points.at(-1); near(last[0], 30); near(last[1], 30);
  assert.equal(doc.results.get(pta).count, 4); near(doc.shapeInfo(pta).Volume, 32);
});

test('clones scale, mirrors flip, 2D views project and layers style their members', async () => {
  const doc = newDoc();
  const box = add(doc, 'part.box', { Length: 10, Width: 20, Height: 30 });
  const clone = add(doc, 'draft.clone', { Objects: [box], Scale: [2, 2, 2], Placement: { base: [100, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const rect = add(doc, 'draft.rectangle', { Length: 10, Height: 5 });
  const mir = add(doc, 'draft.mirror', { Source: rect, Base: [-1, 0, 0], Normal: [1, 0, 0] });
  const top = add(doc, 'draft.shape2DView', { Base: box, Projection: [0, 0, 1] });
  const iso = add(doc, 'draft.shape2DView', { Base: box, Projection: [1, 1, 1], HiddenLines: true });
  const cut = add(doc, 'draft.shape2DView', { Base: box, Projection: [0, 0, 1], ProjectionMode: 'Cutfaces' });
  const layer = doc.addObject('draft.layer', { props: { Group: [rect], LineColor: '#ff0000', LineWidth: 4 }, label: 'Walls' }).name;
  const wpp = add(doc, 'draft.workingPlaneProxy', { Placement: { base: [0, 0, 5], axis: [1, 0, 0], angle: 90 } });
  await build(doc);
  near(doc.shapeInfo(clone).Volume, 6000 * 8);
  near(doc.shapeInfo(clone).BoundBox.XMin, 100);
  const mb = doc.shapeInfo(mir).BoundBox; near(mb.XMin, -12); near(mb.XMax, -2);
  near(doc.shapeInfo(top).Length, 60, 1e-6);
  near(doc.shapeInfo(top).BoundBox.ZLength, 0, 1e-9);
  assert.ok(doc.results.get(iso).hidden > 0);
  near(area(doc, cut), 200, 1e-6);
  const st = layerStyle(doc, rect);
  assert.equal(st.label, 'Walls'); assert.equal(st.lineColor, '#ff0000'); assert.equal(st.lineWidth, 4);
  assert.equal(layerStyle(doc, box), null);
  assert.deepEqual(doc.childrenOf(doc.get(layer)), [rect]);
  const wp = doc.results.get(wpp).workingPlane; near(wp.normal[1], -1); near(wp.origin[2], 5);
});

test('facebinder keeps picked faces and can thicken them', async () => {
  const doc = newDoc();
  const box = add(doc, 'part.box', { Length: 10, Width: 10, Height: 10 });
  const fb = add(doc, 'draft.facebinder', { Faces: [{ obj: box, subs: ['Face1', 'Face2'] }] });
  const thick = add(doc, 'draft.facebinder', { Faces: [{ obj: box, subs: ['Face1'] }], Extrusion: 2 });
  await build(doc);
  near(area(doc, fb), 200);
  near(doc.shapeInfo(thick).Volume, 200);
});

test('move, rotate and scale commands: one undo step each, copies on request', async () => {
  const doc = newDoc();
  const c = add(doc, 'draft.circle', { Radius: 5 });
  const dim = add(doc, 'draft.dimension', { Start: [0, 0, 0], End: [10, 0, 0], Dimline: [5, 5, 0] });
  await build(doc);
  let app = fakeApp(doc, { selection: [c, dim], form: { vector: [10, 0, 0] } });
  const steps = doc.undoStack.length;
  await command('draft.move').run(app);
  assert.equal(doc.undoStack.length, steps + 1);
  assert.deepEqual(normalizePlacement(doc.get(c).props.Placement).base, [10, 0, 0]);
  assert.deepEqual(doc.get(dim).props.End, [20, 0, 0]);
  assert.equal(app.forms[0].fields.find((f) => f.key === 'vector').kind, 'vector');
  app = fakeApp(doc, { selection: [c], form: { center: [0, 0, 0], axis: [0, 0, 1], angle: 90, copy: true } });
  const before = doc.list().length;
  await command('draft.rotate').run(app);
  assert.equal(doc.list().length, before + 1);
  const copy = doc.list().at(-1).name;
  const base = normalizePlacement(doc.get(copy).props.Placement).base; near(base[0], 0, 1e-9); near(base[1], 10, 1e-9);
  app = fakeApp(doc, { selection: [c], form: { factor: 2, center: [10, 0, 0] } });
  await command('draft.scale').run(app);
  assert.equal(doc.get(c).props.Radius, 10);
  near(area(doc, c), Math.PI * 100, 1e-6);
  // A part gets a scaled clone around the centre.
  const box = add(doc, 'part.box', { Length: 1, Width: 1, Height: 1 });
  await build(doc);
  app = fakeApp(doc, { selection: [box], form: { factor: 3, center: [1, 1, 1] } });
  const [scaled] = await command('draft.scale').run(app);
  await build(doc);
  near(doc.shapeInfo(scaled).Volume, 27, 1e-9); near(doc.shapeInfo(scaled).BoundBox.XMin, -2, 1e-9);
  doc.undo();
  assert.equal(doc.get(scaled), null);
});

test('offset, mirror and stretch commands', async () => {
  const doc = newDoc();
  const r = add(doc, 'draft.rectangle', { Length: 10, Height: 6 });
  const w = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], Closed: true });
  await build(doc);
  let app = fakeApp(doc, { selection: [r], form: { distance: 1, copy: true } });
  const off = await command('draft.offset').run(app);
  near(area(doc, off), 12 * 8);
  near(doc.shapeInfo(off).BoundBox.XMin, -1);
  app = fakeApp(doc, { selection: [w], form: { distance: -2, copy: false } });
  await command('draft.offset').run(app);
  near(area(doc, w), 36, 1e-9);
  assert.deepEqual(offsetPolyline([[0, 0, 0], [10, 0, 0]], 1, false), [[0, -1, 0], [10, -1, 0]]);
  app = fakeApp(doc, { selection: [r], form: { base: [0, 0, 0], normal: [0, 1, 0] } });
  const [m] = await command('draft.mirror').run(app);
  near(doc.shapeInfo(m).BoundBox.YMin, -6);
  // Stretch: the right side of the wire moves 5 to the right.
  app = fakeApp(doc, { selection: [w], form: { min: [5, -10, -1], max: [20, 20, 1], vector: [5, 0, 0] } });
  await command('draft.stretch').run(app);
  near(doc.shapeInfo(w).BoundBox.XLength, 11);
  // A rectangle partly inside becomes a wire.
  app = fakeApp(doc, { selection: [r], form: { min: [5, -10, -1], max: [20, 20, 1], vector: [5, 0, 0] } });
  const [stretched] = await command('draft.stretch').run(app);
  assert.equal(doc.get(stretched).type, 'draft.wire');
  near(area(doc, stretched), 15 * 6);
});

test('join, split, upgrade, downgrade and wire to B-spline', async () => {
  const doc = newDoc();
  const a = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0]], MakeFace: false });
  const b = add(doc, 'draft.wire', { Points: [[10, 10, 0], [10, 0, 0]], MakeFace: false });
  const c = add(doc, 'draft.wire', { Points: [[10, 10, 0], [0, 10, 0], [0, 0, 0]], MakeFace: false });
  await build(doc);
  let app = fakeApp(doc, { selection: [a, b, c] });
  const joined = await command('draft.join').run(app);
  assert.equal(joined.length, 1);
  const j = doc.get(joined[0]);
  assert.equal(j.props.Closed, true); assert.equal(j.props.Points.length, 4);
  near(area(doc, j.name), 100);
  // Downgrade: face off → edges.
  app = fakeApp(doc, { selection: [j.name] });
  let r = await command('draft.downgrade').run(app);
  assert.equal(r.action, 'unface');
  r = await command('draft.downgrade').run(app);
  assert.equal(r.action, 'edges'); assert.equal(r.names.length, 4);
  // Upgrade: edges join into a closed wire, then it gets its face.
  app = fakeApp(doc, { selection: r.names });
  r = await command('draft.upgrade').run(app);
  assert.equal(r.action, 'join');
  const back = r.names[0];
  assert.equal(doc.get(back).props.Closed, true);
  doc.setProp(back, 'MakeFace', false); await build(doc);
  app = fakeApp(doc, { selection: [back] });
  r = await command('draft.upgrade').run(app);
  assert.equal(r.action, 'face');
  // Split the closed wire open at point 2, then split the open one in two.
  app = fakeApp(doc, { selection: [back], form: { index: 2 } });
  await command('draft.split').run(app);
  assert.equal(doc.get(back).props.Closed, false); assert.equal(doc.get(back).props.Points.length, 5);
  app = fakeApp(doc, { selection: [back], form: { index: 2 } });
  const parts = await command('draft.split').run(app);
  assert.equal(parts.length, 2);
  near(doc.shapeInfo(parts[0]).Length + doc.shapeInfo(parts[1]).Length, 40, 1e-9);
  // Wire ↔ B-spline.
  app = fakeApp(doc, { selection: [parts[0]] });
  const [bs] = await command('draft.wireToBSpline').run(app);
  assert.equal(doc.get(bs).type, 'draft.bspline');
  app = fakeApp(doc, { selection: [bs] });
  const [w] = await command('draft.wireToBSpline').run(app);
  assert.equal(doc.get(w).type, 'draft.wire');
  // Upgrade of two faces: a fused clone.
  const s1 = add(doc, 'draft.rectangle', { Length: 10, Height: 10 });
  const s2 = add(doc, 'draft.rectangle', { Length: 10, Height: 10, Placement: { base: [5, 0, 0], axis: [0, 0, 1], angle: 0 } });
  await build(doc);
  app = fakeApp(doc, { selection: [s1, s2] });
  r = await command('draft.upgrade').run(app);
  assert.equal(r.action, 'fuse');
  near(area(doc, r.names[0]), 150, 1e-6);
});

test('draft to sketch and back keeps the geometry', async () => {
  const doc = newDoc();
  const pl = { base: [0, 0, 5], axis: [0, 0, 1], angle: 0 };
  const w = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], Closed: true, Placement: pl });
  const c = add(doc, 'draft.circle', { Radius: 2, Placement: pl });
  await build(doc);
  let app = fakeApp(doc, { selection: [w, c] });
  const [sk] = await command('draft.draftToSketch').run(app);
  assert.equal(doc.get(sk).type, 'sketch');
  const res = doc.results.get(sk);
  assert.equal(res.regions >= 1, true);
  near(doc.shapeInfo(sk).BoundBox.ZMin, 5, 1e-9);
  app = fakeApp(doc, { selection: [sk] });
  const made = await command('draft.sketchToDraft').run(app);
  assert.equal(made.length, 5);
  const total = made.reduce((s, n) => s + doc.shapeInfo(n).Length, 0);
  near(total, 40 + 4 * Math.PI, 1e-6);
  const circle = made.map((n) => doc.get(n)).find((o) => o.type === 'draft.circle');
  near(normalizePlacement(circle.props.Placement).base[2], 5);
});

test('2D fillet, apply style, select group and working plane commands', async () => {
  const doc = newDoc();
  const a = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0]], MakeFace: false });
  const b = add(doc, 'draft.wire', { Points: [[10, 2, 0], [10, 10, 0]], MakeFace: false });
  await build(doc);
  let app = fakeApp(doc, { selection: [a, b], form: { radius: 2, deleteOriginals: true } });
  const f = await command('draft.fillet').run(app);
  assert.equal(doc.get(a), null);
  near(doc.shapeInfo(f).Length, 8 + 8 + Math.PI, 1e-6);
  app = fakeApp(doc, { selection: [f], form: { LineColor: '#00ff00', LineWidth: 3, ShapeColor: '#0000ff' } });
  await command('draft.applyStyle').run(app);
  assert.equal(doc.get(f).view.LineColor, '#00ff00'); assert.equal(doc.get(f).view.LineWidth, 3);
  const layer = add(doc, 'draft.layer', { Group: [f] });
  app = fakeApp(doc, { selection: [layer] });
  await command('draft.selectGroup').run(app);
  assert.deepEqual(app.selectedObjects(), [f]);
  // Working plane: XZ, then new objects lie on it.
  app = fakeApp(doc);
  await command('draft.wpXZ').run(app);
  assert.deepEqual(workingPlane(doc).normal, [0, -1, 0]);
  assert.equal(command('draft.wpXZ').checked(app), true);
  const made = await command('draft.rectangle').run(app);
  await build(doc);
  const bb = doc.shapeInfo(made.name).BoundBox; near(bb.YLength, 0, 1e-9); near(bb.ZLength, 10);
  // Align to the top face of a box.
  const box = add(doc, 'part.box', { Length: 4, Width: 4, Height: 4 });
  await build(doc);
  const top = doc.results.get(box).shape.faces.findIndex((x) => Math.abs(x.center.z - 4) < 1e-9) + 1;
  app = fakeApp(doc, { selection: [{ obj: box, sub: `Face${top}` }] });
  await command('draft.wpFace').run(app);
  near(workingPlane(doc).origin[2], 4); near(workingPlane(doc).normal[2], 1);
  doc.undo();
  assert.deepEqual(workingPlane(doc).normal, [0, -1, 0]);
  const p = applyPoint(doc.get(made.name).props.Placement, [0, 1, 0]); near(p[2], 1);
});

test('creation commands take their inputs from the selection', async () => {
  const doc = newDoc();
  const box = add(doc, 'part.box', {});
  const path = add(doc, 'draft.wire', { Points: [[0, 0, 0], [50, 0, 0]], MakeFace: false });
  await build(doc);
  let app = fakeApp(doc, { selection: [box] });
  const arr = await command('draft.polarArray').run(app);
  assert.equal(arr.props.Base, box); assert.equal(arr.props.ArrayType, 'polar');
  app = fakeApp(doc, { selection: [box, path] });
  const pa = await command('draft.pathArray').run(app);
  assert.equal(pa.props.PathObject.obj, path);
  app = fakeApp(doc, { selection: [{ obj: box, sub: 'Face1' }, { obj: box, sub: 'Face3' }] });
  const fb = await command('draft.facebinder').run(app);
  assert.deepEqual(fb.props.Faces, [{ obj: box, subs: ['Face1', 'Face3'] }]);
  app = fakeApp(doc, { selection: [{ obj: path, sub: 'Edge1' }] });
  const dim = await command('draft.dimension').run(app);
  await build(doc);
  near(doc.results.get(dim.name).value, 50);
  assert.equal(typeOf('draft.dimension').kind, 'annotation');
});
