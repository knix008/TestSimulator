// Feature parity of the 2D drafting, mesh, point cloud and spreadsheet workbenches with the reference open-source
// CAD program's 1.0 release: one entry per command or format of its lists. Each entry checks that the item
// exists (a command with Korean and English names and its own icon, an object type or a file format) and runs
// a short check of what it does.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { TYPES } from '../../src/core/types.js';
import { hasIcon } from '../../src/icons.js';
import '../../src/wb/index.js';
import '../../src/io/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { FORMATS } from '../../src/io/formats.js';
import { SNAP, SNAP_KINDS, snapPoint, snapGeometry, resetSnaps } from '../../src/wb/draft-snap.js';
import { WORKING_PLANES, workingPlane } from '../../src/wb/draft-geom.js';
import {
  moveObjects, rotateObjects, scaleObjects, offsetObject, mirrorObjects, stretchObjects, joinWires, splitWire, upgrade, downgrade, wireToBSpline,
  draftToSketch, filletLines, applyStyle, setWorkingPlane,
} from '../../src/wb/draft-edit.js';
import {
  arcThrough3, trimExtendWire, trimExtendTo, chainedDimensions, healObjects, flipDimensions, addPointToWire, removePointFromWire, saveAnnotationStyle,
  applyAnnotationStyle, addLayer, updateLayers, setActiveLayer, setConstructionMode, setDefaultStyle, addGroup, addNamedView, changeWorkingPlane,
  previousWorkingPlane, viewWorkingPlane, setSlope, setAnnotationScale,
} from '../../src/wb/draft-more.js';
import { DRAFT_MODES } from '../../src/wb/draft-cmds.js';
import { hatchPattern } from '../../src/wb/draft-annot.js';
import { packMesh, boxMesh, makeMesh, meshVolume, weldMesh, analyseMesh, flipTriangles, concatMeshes, countFacets } from '../../src/wb/mesh-kit.js';
import {
  evaluateMesh, repairWith, holesOf, closeHole, addTriangle, removeComponentAt, trimByPlane, sectionByPlane, polygonCut, planeFrame, refineMesh,
  segmentByCurvature, segmentBestFit, unwrapMesh, mergeMeshes, evaluateSolid, curvatureAt,
} from '../../src/wb/mesh-tools.js';
import { readXyz, writeXyz, readPcd, writePcd, readPlyData, writePlyData, packPoints } from '../../src/wb/points.js';
import { polygonKeep } from '../../src/wb/points-more.js';
import { readE57, writeE57 } from '../../src/wb/points-e57.js';
import {
  setCell, setCells, setAlias, setStyle, evaluateSheet, insertRows, removeRows, insertColumns, removeColumns, csvToCells, cellsToCsv, cellDisplay,
} from '../../src/wb/spreadsheet.js';
import {
  mergeCells, splitCells, coveredCells, setBorders, fillCells, shiftFormula, configurationTable, setConfiguration, bindProperty, writeXlsx, readXlsx,
  sheetZoom, setSheetZoom,
} from '../../src/wb/sheet-more.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'P' }); d.kernel = rep; d.language = 'en'; return d; };
const add = (doc, type, props = {}) => doc.addObject(type, { props }).name;
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); return r; }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const cube = (s = 10) => weldMesh(boxMesh(s, s, s), 0);

/** A command with Korean and English names, tips and an icon that exists. */
function command(id) {
  const c = COMMANDS.get(id);
  assert.ok(c, `no command ${id}`);
  assert.ok(c.ko && c.en, `${id}: names`);
  assert.ok(c.icon && hasIcon(c.icon), `${id}: icon ${c.icon}`);
  return c;
}
const type = (id) => { const t = TYPES.get(id); assert.ok(t, `no type ${id}`); assert.ok(t.ko && t.en, `${id}: names`); return t; };
const format = (id, { read = true, write = true } = {}) => {
  const f = FORMATS.get(id);
  assert.ok(f, `no format ${id}`);
  if (read) assert.equal(typeof f.import, 'function', `${id} reads`);
  if (write) assert.equal(typeof f.export, 'function', `${id} writes`);
  return f;
};
/** A stand-in for the app (the methods commands call). */
function fakeApp(doc, { selection = [], form = {} } = {}) {
  const app = {
    sel: selection.map((obj) => ({ obj })), notes: [], forms: [],
    hasDoc: () => true, doc: () => doc, lang: () => 'en',
    selectedObjects: () => app.sel.map((s) => s.obj), selection: () => app.sel,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    transact: (label, fn) => doc.transact(label, fn), recompute: () => doc.recompute(),
    notify: (kind, text) => app.notes.push([kind, text]), report: (kind, text) => app.notes.push([kind, text]),
    select: (list) => { app.sel = list.map((obj) => ({ obj })); },
    form: async ({ fields }) => { app.forms.push(fields); return { ...Object.fromEntries(fields.map((f) => [f.key, f.value])), ...form }; },
    prompt: async ({ value }) => value,
    create: (t, { props }) => doc.addObject(t, { props }),
  };
  return app;
}

const ITEMS = [];
const item = (area, name, run) => ITEMS.push({ area, name, run });

// ───────────────────────── Draft: drafting

const wire = (doc, pts, extra = {}) => add(doc, 'draft.wire', { Points: pts, ...extra });
item('Draft', 'Line', async () => {
  command('draft.line');
  const doc = newDoc(); const w = wire(doc, [[0, 0, 0], [10, 0, 0]]); await build(doc);
  near(rep().measureLength(doc.results.get(w).shape), 10);
});
item('Draft', 'Polyline', async () => {
  command('draft.wire');
  const doc = newDoc(); const w = wire(doc, [[0, 0, 0], [10, 0, 0], [10, 10, 0]], { Closed: true, MakeFace: true }); await build(doc);
  near(doc.shapeInfo(w).Area, 50);
});
item('Draft', 'Fillet', async () => {
  command('draft.fillet');
  const doc = newDoc(); const a = wire(doc, [[0, 0, 0], [10, 0, 0]]); const b = wire(doc, [[10, 0, 0], [10, 10, 0]]); await build(doc);
  const made = filletLines(doc, a, b, 2); await build(doc);
  assert.ok(made);
});
item('Draft', 'Arc', async () => {
  command('draft.arc');
  const doc = newDoc(); const c = add(doc, 'draft.circle', { Radius: 5, FirstAngle: 0, LastAngle: 90 }); await build(doc);
  near(doc.shapeInfo(c).Length ?? rep().measureLength(doc.results.get(c).shape), (Math.PI * 10) / 4, 1e-4);
});
item('Draft', 'Arc by 3 points', async () => {
  command('draft.arc3Points');
  const p = arcThrough3([10, 0, 0], [0, 10, 0], [-10, 0, 0]);
  near(p.Radius, 10); near(p.FirstAngle, 0); near(p.LastAngle, 180);
});
item('Draft', 'Circle', async () => {
  command('draft.circle');
  const doc = newDoc(); const c = add(doc, 'draft.circle', { Radius: 4, MakeFace: true }); await build(doc);
  near(doc.shapeInfo(c).Area, Math.PI * 16, 1e-4);
});
item('Draft', 'Ellipse', async () => {
  command('draft.ellipse');
  const doc = newDoc(); const e = add(doc, 'draft.ellipse', { MajorRadius: 6, MinorRadius: 3, MakeFace: true }); await build(doc);
  near(doc.shapeInfo(e).Area, Math.PI * 18, 1e-4);
});
item('Draft', 'Rectangle', async () => {
  command('draft.rectangle');
  const doc = newDoc(); const r = add(doc, 'draft.rectangle', { Length: 4, Height: 3, MakeFace: true }); await build(doc);
  near(doc.shapeInfo(r).Area, 12);
});
item('Draft', 'Polygon', async () => {
  command('draft.polygon');
  const doc = newDoc(); const p = add(doc, 'draft.polygon', { FacesNumber: 6, Radius: 10, MakeFace: true }); await build(doc);
  near(doc.shapeInfo(p).Area, (3 * Math.sqrt(3) / 2) * 100, 1e-4);
});
item('Draft', 'B-spline', async () => {
  command('draft.bspline');
  const doc = newDoc(); const b = add(doc, 'draft.bspline', { Points: [[0, 0, 0], [5, 5, 0], [10, 0, 0]] }); await build(doc);
  assert.ok(doc.results.get(b).shape);
});
item('Draft', 'Cubic Bezier curve', async () => {
  command('draft.cubicBezCurve');
  const doc = newDoc(); const b = add(doc, 'draft.bezcurve', { Points: [[0, 0, 0], [3, 6, 0], [7, 6, 0], [10, 0, 0]], Degree: 3 }); await build(doc);
  assert.ok(doc.results.get(b).shape);
});
item('Draft', 'Bezier curve', async () => {
  command('draft.bezcurve');
  const doc = newDoc(); const b = add(doc, 'draft.bezcurve', { Points: [[0, 0, 0], [5, 8, 0], [10, 0, 0]], Degree: 2 }); await build(doc);
  assert.ok(doc.results.get(b).shape);
});
item('Draft', 'Point', async () => {
  command('draft.point');
  const doc = newDoc(); const p = add(doc, 'draft.point', { X: 1, Y: 2, Z: 3 }); await build(doc);
  assert.ok(doc.results.get(p).shape);
});
item('Draft', 'Facebinder', async () => {
  command('draft.facebinder');
  const doc = newDoc(); const box = add(doc, 'part.box', { Length: 10, Width: 10, Height: 10 });
  const fb = add(doc, 'draft.facebinder', { Faces: [{ obj: box, subs: ['Face1'] }] }); await build(doc);
  near(doc.shapeInfo(fb).Area, 100);
});
item('Draft', 'Shape from text', async () => {
  command('draft.shapeString');
  const doc = newDoc(); const s = add(doc, 'draft.shapeString', { String: 'A', Size: 10 }); await build(doc);
  assert.ok(doc.shapeInfo(s).Area > 1);
});
item('Draft', 'Hatch', async () => {
  command('draft.hatch');
  const ring = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const lines = hatchPattern([ring], 'Cross', 2, 0);
  const single = hatchPattern([ring], 'Lines', 2, 0);
  assert.ok(lines.length > single.length);
});

// ───────────────────────── Draft: annotation

item('Draft', 'Text', async () => {
  command('draft.text'); type('draft.text');
  const doc = newDoc(); add(doc, 'draft.text', { Text: ['Hello'] }); await build(doc);
});
item('Draft', 'Dimension', async () => {
  command('draft.dimension');
  const doc = newDoc(); const d = add(doc, 'draft.dimension', { Start: [0, 0, 0], End: [10, 0, 0], Dimline: [5, 5, 0] }); await build(doc);
  assert.ok(doc.results.get(d));
});
item('Draft', 'Radial dimension', async () => {
  command('draft.radialDimension');
  const doc = newDoc(); add(doc, 'draft.radialDimension', { Center: [0, 0, 0], Radius: 5 }); await build(doc);
});
item('Draft', 'Angular dimension', async () => {
  command('draft.angularDimension');
  const doc = newDoc(); add(doc, 'draft.angularDimension', { FirstAngle: 0, LastAngle: 60, Radius: 5 }); await build(doc);
});
item('Draft', 'Chained dimension', async () => {
  command('draft.chainDimension');
  const doc = newDoc(); const made = chainedDimensions(doc, [[0, 0, 0], [5, 0, 0], [12, 0, 0]]);
  assert.equal(made.length, 2);
  assert.equal(doc.get(made[1]).props.Dimline[1], doc.get(made[0]).props.Dimline[1], 'on one line');
});
item('Draft', 'Label', async () => {
  command('draft.label');
  const doc = newDoc(); add(doc, 'draft.label', { TargetPoint: [0, 0, 0], CustomText: ['Note'] }); await build(doc);
});
item('Draft', 'Annotation styles', async () => {
  command('draft.annotationStyles');
  const doc = newDoc(); const t = add(doc, 'draft.text', { Text: ['A'] });
  saveAnnotationStyle(doc, 'Big', { FontSize: 9 });
  applyAnnotationStyle(doc, [t], 'Big');
  assert.equal(doc.get(t).props.FontSize, 9); assert.equal(doc.get(t).props.AnnotationStyle, 'Big');
});
item('Draft', 'Annotation scale', async () => {
  command('draft.annotationScale');
  const doc = newDoc(); const plain = add(doc, 'draft.text', { Text: ['A'], FontSize: 2 });
  setAnnotationScale(doc, 50);
  const scaled = add(doc, 'draft.text', { Text: ['A'], FontSize: 2 });
  assert.equal(doc.get(plain).props.FontSize, 2); assert.equal(doc.get(scaled).props.FontSize, 100);
});

// ───────────────────────── Draft: modification

const oneWire = () => { const doc = newDoc(); const w = wire(doc, [[0, 0, 0], [10, 0, 0], [10, 5, 0]]); return { doc, w }; };
const firstWorld = (doc, n) => { const o = doc.get(n); return [o.props.Placement.base[0] + o.props.Points[0][0], o.props.Placement.base[1] + o.props.Points[0][1]]; };
item('Draft', 'Move', async () => {
  command('draft.move');
  const { doc, w } = oneWire(); moveObjects(doc, [w], [5, 0, 0]);
  near(firstWorld(doc, w)[0], 5);
});
item('Draft', 'Rotate', async () => {
  command('draft.rotate');
  const { doc, w } = oneWire(); rotateObjects(doc, [w], { angle: 90 }); await build(doc);
  const bb = doc.shapeInfo(w).BoundBox; assert.ok(bb.XMin < -4 || bb.YMax > 9, JSON.stringify(bb));
});
item('Draft', 'Scale', async () => {
  command('draft.scale');
  const { doc, w } = oneWire(); scaleObjects(doc, [w], { factor: 2 }); await build(doc);
  near(rep().measureLength(doc.results.get(w).shape), 30, 1e-4);
});
item('Draft', 'Mirror', async () => {
  command('draft.mirror');
  const { doc, w } = oneWire(); const m = mirrorObjects(doc, [w], { normal: [1, 0, 0] }); await build(doc);
  assert.ok([].concat(m).length >= 1);
});
item('Draft', 'Offset', async () => {
  command('draft.offset');
  const { doc, w } = oneWire(); const o = offsetObject(doc, w, 1); await build(doc);
  assert.ok(o && doc.get([].concat(o)[0]));
});
item('Draft', 'Trim and extend', async () => {
  command('draft.trimex');
  const { doc, w } = oneWire(); trimExtendWire(doc, w, { end: 'end', distance: 5 });
  near(doc.get(w).props.Points.at(-1)[1], 10);
  const doc2 = newDoc(); const a = wire(doc2, [[0, 0, 0], [5, 0, 0]]); const b = wire(doc2, [[20, -5, 0], [20, 5, 0]]); await build(doc2);
  trimExtendTo(doc2, a, b); near(doc2.get(a).props.Points.at(-1)[0], 20, 1e-6);
});
item('Draft', 'Stretch', async () => {
  command('draft.stretch');
  const { doc, w } = oneWire(); stretchObjects(doc, [w], { min: [9, -1, -1], max: [11, 6, 1], vector: [5, 0, 0] });
  near(doc.get(w).props.Points[1][0], 15);
});
item('Draft', 'Join', async () => {
  command('draft.join');
  const doc = newDoc(); const a = wire(doc, [[0, 0, 0], [5, 0, 0]]); const b = wire(doc, [[5, 0, 0], [5, 5, 0]]);
  joinWires(doc, [a, b]); assert.equal(doc.list().filter((o) => o.type === 'draft.wire').length, 1);
});
item('Draft', 'Split', async () => {
  command('draft.split');
  const { doc, w } = oneWire(); splitWire(doc, w, 1);
  assert.equal(doc.list().filter((o) => o.type === 'draft.wire').length, 2);
});
item('Draft', 'Upgrade', async () => {
  command('draft.upgrade');
  const doc = newDoc(); const w = wire(doc, [[0, 0, 0], [10, 0, 0], [10, 10, 0]], { Closed: true }); await build(doc);
  const out = upgrade(doc, [w]); assert.ok(out);
});
item('Draft', 'Downgrade', async () => {
  command('draft.downgrade');
  const doc = newDoc(); const w = wire(doc, [[0, 0, 0], [10, 0, 0], [10, 10, 0]], { Closed: true }); await build(doc);
  const out = downgrade(doc, [w]); assert.ok(out);
});
item('Draft', 'Wire to B-spline', async () => {
  command('draft.wireToBSpline');
  const { doc, w } = oneWire(); wireToBSpline(doc, [w]);
  assert.ok(doc.list().some((o) => o.type === 'draft.bspline'));
});
item('Draft', 'Draft to sketch', async () => {
  command('draft.draftToSketch'); command('draft.sketchToDraft');
  const { doc, w } = oneWire(); await build(doc); draftToSketch(doc, [w]);
  assert.ok(doc.list().some((o) => o.type === 'sketch.sketch' || o.type.startsWith('sketch')));
});
item('Draft', 'Set slope', async () => {
  command('draft.setSlope');
  const { doc, w } = oneWire(); setSlope(doc, w, 10);
  near(doc.get(w).props.Points.at(-1)[2], 1.5);
});
item('Draft', 'Flip dimension', async () => {
  command('draft.flipDimension');
  const doc = newDoc(); const d = add(doc, 'draft.dimension', { Start: [0, 0, 0], End: [10, 0, 0], Dimline: [5, 5, 0] });
  flipDimensions(doc, [d]); near(doc.get(d).props.Dimline[1], -5);
});
item('Draft', 'Add point', async () => {
  command('draft.addPoint');
  const { doc, w } = oneWire(); addPointToWire(doc, w, [5, 0, 0]);
  assert.equal(doc.get(w).props.Points.length, 4); near(doc.get(w).props.Points[1][0], 5);
});
item('Draft', 'Delete point', async () => {
  command('draft.removePoint');
  const { doc, w } = oneWire(); removePointFromWire(doc, w, 1);
  assert.equal(doc.get(w).props.Points.length, 2);
});
item('Draft', 'Heal', async () => {
  command('draft.heal');
  const doc = newDoc(); const w = wire(doc, [[0, 0, 0], [0, 0, 0], [5, 0, 0]]);
  const fixed = healObjects(doc, [w]);
  assert.equal(fixed.length, 1); assert.equal(doc.get(w).props.Points.length, 2);
});
item('Draft', 'Edit', async () => {
  const c = command('draft.edit');
  const { doc, w } = oneWire();
  await c.run(fakeApp(doc, { selection: [w], form: { Points: [[0, 0, 0], [3, 0, 0]] } }));
  assert.deepEqual(doc.get(w).props.Points, [[0, 0, 0], [3, 0, 0]]);
});
item('Draft', 'Clone', async () => {
  command('draft.clone');
  const doc = newDoc(); const box = add(doc, 'part.box', {}); const c = add(doc, 'draft.clone', { Objects: [box], Scale: [2, 2, 2] }); await build(doc);
  near(doc.shapeInfo(c).Volume, 8000, 1e-4);
});
item('Draft', 'Shape 2D view', async () => {
  command('draft.shape2DView');
  const doc = newDoc(); const box = add(doc, 'part.box', {}); const v = add(doc, 'draft.shape2DView', { Base: box }); await build(doc);
  assert.ok(doc.results.get(v).shape);
});

// ───────────────────────── Draft: arrays

const arrayDoc = async (props) => { const doc = newDoc(); const box = add(doc, 'part.box', { Length: 2, Width: 2, Height: 2 }); const a = add(doc, 'draft.array', { Base: box, ...props }); await build(doc); return { doc, a }; };
for (const [name, id, props, count] of [
  ['Ortho array', 'draft.orthoArray', { ArrayType: 'ortho', NumberX: 3, NumberY: 2, NumberZ: 1 }, 6],
  ['Polar array', 'draft.polarArray', { ArrayType: 'polar', NumberPolar: 4, Angle: 360, Center: [20, 0, 0] }, 4],
]) {
  item('Draft', name, async () => {
    command(id);
    const { doc, a } = await arrayDoc(props);
    near(doc.shapeInfo(a).Volume, 8 * count, 1e-4);
  });
}
item('Draft', 'Circular array', async () => {
  command('draft.circularArray');
  const { doc, a } = await arrayDoc({ ArrayType: 'circular', NumberCircles: 2, RadialDistance: 10, TangentialDistance: 10 });
  assert.ok(doc.shapeInfo(a).Volume > 8);
});
for (const [name, id] of [['Ortho link array', 'draft.orthoLinkArray'], ['Polar link array', 'draft.polarLinkArray'], ['Circular link array', 'draft.circularLinkArray']]) {
  item('Draft', name, async () => {
    command(id);
    const { doc, a } = await arrayDoc({ ArrayType: 'ortho', NumberX: 3, NumberY: 1, NumberZ: 1, Link: true });
    const r = doc.results.get(a);
    assert.equal(r.link, true); assert.equal(r.instances, 3);
  });
}
const pathDoc = async (t, props = {}) => {
  const doc = newDoc(); const box = add(doc, 'part.box', { Length: 1, Width: 1, Height: 1 }); const path = wire(doc, [[0, 0, 0], [30, 0, 0]]);
  const a = add(doc, t, { Base: box, PathObject: { obj: path, subs: [] }, Count: 4, ...props }); await build(doc); return { doc, a };
};
item('Draft', 'Path array', async () => { command('draft.pathArray'); const { doc, a } = await pathDoc('draft.pathArray'); near(doc.shapeInfo(a).Volume, 4, 1e-4); });
item('Draft', 'Path link array', async () => { command('draft.pathLinkArray'); const { doc, a } = await pathDoc('draft.pathArray', { Link: true }); assert.equal(doc.results.get(a).link, true); });
item('Draft', 'Path twisted array', async () => { command('draft.pathTwistedArray'); type('draft.pathTwistedArray'); const { doc, a } = await pathDoc('draft.pathTwistedArray'); assert.ok(doc.results.get(a).shape); });
item('Draft', 'Path twisted link array', async () => { command('draft.pathTwistedLinkArray'); const { doc, a } = await pathDoc('draft.pathTwistedArray', { Link: true }); assert.equal(doc.results.get(a).link, true); });
const pointDoc = async (link) => {
  const doc = newDoc(); const box = add(doc, 'part.box', { Length: 1, Width: 1, Height: 1 }); const pts = wire(doc, [[0, 0, 0], [10, 0, 0], [10, 10, 0]]);
  const a = add(doc, 'draft.pointArray', { Base: box, PointObject: pts, Link: link }); await build(doc); return { doc, a };
};
item('Draft', 'Point array', async () => { command('draft.pointArray'); const { doc, a } = await pointDoc(false); near(doc.shapeInfo(a).Volume, 3, 1e-4); });
item('Draft', 'Point link array', async () => { command('draft.pointLinkArray'); const { doc, a } = await pointDoc(true); assert.equal(doc.results.get(a).instances, 3); });

// ───────────────────────── Draft: utility and working plane

item('Draft', 'Layer', async () => {
  command('draft.layer');
  const doc = newDoc(); const l = addLayer(doc, 'Walls'); assert.equal(doc.get(l).type, 'draft.layer');
});
item('Draft', 'Layer manager', async () => {
  command('draft.layerManager');
  const doc = newDoc(); const l = addLayer(doc, 'Walls'); const w = wire(doc, [[0, 0, 0], [1, 0, 0]]);
  setActiveLayer(doc, l); const w2 = wire(doc, [[0, 0, 0], [2, 0, 0]]);
  assert.ok(doc.get(l).props.Group.includes(w2) && !doc.get(l).props.Group.includes(w));
  updateLayers(doc, [{ name: l, LineColor: '#ff0000' }]); assert.equal(doc.get(l).props.LineColor, '#ff0000');
});
item('Draft', 'Construction mode', async () => {
  command('draft.toggleConstruction');
  const doc = newDoc(); setConstructionMode(doc, true); const w = wire(doc, [[0, 0, 0], [1, 0, 0]]);
  assert.ok(doc.list().some((o) => o.type === 'draft.layer' && o.props.Group.includes(w)));
});
item('Draft', 'Continue mode', async () => {
  const c = command('draft.toggleContinueMode');
  const was = DRAFT_MODES.continue; await c.run(fakeApp(newDoc())); assert.equal(DRAFT_MODES.continue, !was); await c.run(fakeApp(newDoc()));
});
item('Draft', 'Set style', async () => {
  command('draft.setStyle');
  const doc = newDoc(); setDefaultStyle(doc, { LineColor: '#123456', LineWidth: 3 }); const w = wire(doc, [[0, 0, 0], [1, 0, 0]]);
  assert.equal(doc.get(w).view.LineColor, '#123456');
});
item('Draft', 'Apply style', async () => {
  command('draft.applyStyle');
  const { doc, w } = oneWire(); applyStyle(doc, [w], { LineWidth: 4 }); assert.equal(doc.get(w).view.LineWidth, 4);
});
item('Draft', 'Toggle display mode', async () => {
  const c = command('draft.toggleDisplayMode');
  const { doc, w } = oneWire(); await c.run(fakeApp(doc, { selection: [w] }));
  assert.equal(doc.get(w).view.DisplayMode, 'Wireframe');
});
item('Draft', 'Add to group', async () => {
  command('draft.addToGroup'); command('draft.selectGroup');
  const { doc, w } = oneWire(); const g = addGroup(doc, 'G', [w]); assert.deepEqual(doc.get(g).props.Group, [w]);
});
item('Draft', 'Working plane', async () => {
  for (const id of ['draft.wpXY', 'draft.wpXZ', 'draft.wpYZ', 'draft.wpFace']) command(id);
  const doc = newDoc(); setWorkingPlane(doc, WORKING_PLANES.XZ); near(workingPlane(doc).normal[1], WORKING_PLANES.XZ.normal[1]);
});
item('Draft', 'Previous working plane', async () => {
  command('draft.wpPrevious');
  const doc = newDoc(); changeWorkingPlane(doc, WORKING_PLANES.YZ); previousWorkingPlane(doc);
  near(workingPlane(doc).normal[2], 1);
});
item('Draft', 'Working plane facing the view', async () => {
  command('draft.wpView');
  const wp = viewWorkingPlane({ dir: [1, 0, 0], up: [0, 0, 1] }); near(wp.normal[0], 1);
});
item('Draft', 'Working plane proxy', async () => {
  command('draft.workingPlaneProxy'); command('draft.wpFromProxy');
  const doc = newDoc(); add(doc, 'draft.workingPlaneProxy', {}); await build(doc);
});
item('Draft', 'Named view', async () => {
  command('draft.addNamedView');
  const doc = newDoc(); const v = addNamedView(doc, 'Front', { position: [0, -10, 0], target: [0, 0, 0] });
  assert.deepEqual(doc.get(v).props.View.position, [0, -10, 0]);
});
item('Draft', 'Toggle grid', async () => {
  const c = command('draft.toggleGrid');
  const before = SNAP.showGrid; await c.run(fakeApp(newDoc())); assert.equal(SNAP.showGrid, !before); await c.run(fakeApp(newDoc()));
});
item('Draft', 'Grid spacing', async () => {
  const c = command('draft.gridSpacing');
  const before = SNAP.gridSize; await c.run(fakeApp(newDoc(), { form: { size: 7 } })); assert.equal(SNAP.gridSize, 7); SNAP.gridSize = before;
});

// ───────────────────────── Draft: snaps

const snapDoc = async () => { const doc = newDoc(); wire(doc, [[0, 0, 0], [10, 0, 0]]); wire(doc, [[5, -5, 0], [5, 5, 0]]); add(doc, 'draft.circle', { Radius: 3, Placement: { base: [30, 0, 0] } }); await build(doc); return doc; };
const SNAP_CASES = {
  endpoint: [[10.3, 0.2, 0], [10, 0, 0], 'endpoint'],
  midpoint: [[5.3, 0.2, 0], [5, 0, 0], 'midpoint'],
  center: [[30.2, 0.2, 0], [30, 0, 0], 'center'],
  intersection: [[5.2, 0.2, 0], [5, 0, 0], 'intersection'],
  near: [[7.3, 0.3, 0], [7.3, 0, 0], 'near'],
  angle: [[33.1, 0.1, 0], [33, 0, 0], null],
  grid: [[41.2, 40.9, 0], [41, 41, 0], 'grid'],
};
for (const k of SNAP_KINDS) {
  item('Draft', `Snap ${k}`, async () => {
    command(`draft.snap.${k}`);
    const doc = await snapDoc(); const geometry = snapGeometry(doc); const wp = WORKING_PLANES.XY;
    resetSnaps();
    SNAP.lock = true; SNAP[k] = true;
    try {
      const c = SNAP_CASES[k];
      if (c) {
        for (const other of SNAP_KINDS) if (!['lock', 'workingPlane', 'dimensions', k].includes(other)) SNAP[other] = false;
        SNAP.gridSize = 1;
        const s = snapPoint(c[0], { geometry, wp, tol: 1 });
        near(s.point[0], c[1][0], 1e-6); near(s.point[1], c[1][1], 1e-6);
        if (c[2]) assert.equal(s.kind, c[2]);
      } else if (k === 'lock') {
        SNAP.lock = false; SNAP.grid = false; const s = snapPoint([10.3, 0.2, 0], { geometry, wp, tol: 1 }); near(s.point[0], 10.3);
      } else if (k === 'ortho') {
        for (const other of SNAP_KINDS) if (!['lock', 'ortho'].includes(other)) SNAP[other] = false;
        const s = snapPoint([20, 1, 0], { geometry, wp, tol: 0.1, last: [0, 0, 0] }); near(s.point[1], 0);
      } else if (k === 'perpendicular' || k === 'parallel' || k === 'extension') {
        for (const other of SNAP_KINDS) if (!['lock', 'workingPlane', k].includes(other)) SNAP[other] = false;
        const at = { perpendicular: [5.2, 0.4, 0], parallel: [8, 1.3, 0], extension: [15, 0.3, 0] }[k];
        const last = { perpendicular: [5, 8, 0], parallel: [0, 1, 0], extension: null }[k];
        const s = snapPoint(at, { geometry, wp, tol: 1, last });
        assert.equal(s.kind, k);
      } else if (k === 'special') {
        const d2 = newDoc(); add(d2, 'draft.point', { X: 3, Y: 4, Z: 0 }); await build(d2);
        for (const other of SNAP_KINDS) if (!['lock', 'special'].includes(other)) SNAP[other] = false;
        const s = snapPoint([3.2, 4.1, 0], { geometry: snapGeometry(d2), wp, tol: 1 }); near(s.point[0], 3);
      } else if (k === 'workingPlane') {
        const s = snapPoint([10.3, 0.2, 5], { geometry, wp, tol: 1 }); near(s.point[2], 0);
      } else if (k === 'dimensions') {
        assert.equal(typeof SNAP.dimensions, 'boolean');
      }
    } finally { resetSnaps(); }
  });
}

// ───────────────────────── Draft: formats

const roundTrip = async (id, doc, names, ext) => {
  const f = format(id);
  const data = await f.export(names, { doc, R: rep(), name: `t.${ext}`, language: 'en', options: {} });
  const doc2 = newDoc();
  const made = await f.import(data, { doc: doc2, R: rep(), name: `t.${ext}`, language: 'en', options: {} });
  return { doc2, made };
};
for (const [id, ext] of [['dxf', 'dxf'], ['dwg', 'dwg'], ['svg', 'svg'], ['oca', 'oca']]) {
  item('Draft', `${id.toUpperCase()} import and export`, async () => {
    const doc = newDoc(); const w = wire(doc, [[0, 0, 0], [10, 0, 0], [10, 10, 0]]); await build(doc);
    const { made } = await roundTrip(id, doc, [w], ext);
    assert.ok([].concat(made).length >= 1);
  });
}
item('Draft', 'Airfoil DAT import', async () => {
  const f = format('airfoil', { write: false });
  const doc = newDoc();
  const made = await f.import('TEST\n1.0 0.0\n0.5 0.06\n0.0 0.0\n0.5 -0.06\n1.0 0.0\n', { doc, name: 'naca.dat' });
  assert.equal(made.length, 1); near(Math.max(...doc.get(made[0]).props.Points.map((p) => p[0])), 100);
});

// ───────────────────────── Mesh

item('Mesh', 'Import mesh', async () => { command('mesh.import'); format('stl'); format('obj'); format('off'); format('ply'); format('amf'); format('3mf'); format('smf'); format('wrl'); });
item('Mesh', 'Export mesh', async () => { command('mesh.export'); format('stla', { read: false }); format('gltf'); format('glb'); });
for (const [id, ext] of [['x3d', 'x3d'], ['x3dz', 'x3dz'], ['nas', 'nas']]) {
  item('Mesh', `${id.toUpperCase()} import and export`, async () => {
    const doc = newDoc(); const m = add(doc, 'mesh.cube', { Length: 2, Width: 2, Height: 2 }); await build(doc);
    const { doc2, made } = await roundTrip(id, doc, [m], ext); await build(doc2);
    near(Math.abs(meshVolume(doc2.results.get(made[0]).mesh)), 8, 1e-3);
  });
}
for (const [id, word] of [['asy', 'draw'], ['meshpy', 'vertices']]) {
  item('Mesh', `${id === 'asy' ? 'Asymptote' : 'Python'} export`, async () => {
    const doc = newDoc(); const m = add(doc, 'mesh.cube', {}); await build(doc);
    const text = await format(id, { read: false }).export([m], { doc, name: 't' });
    assert.ok(String(text).includes(word));
  });
}
for (const [name, id, t, props, volume] of [
  ['Regular solid: cube', 'mesh.cube', 'mesh.cube', { Length: 2, Width: 3, Height: 4 }, 24],
  ['Regular solid: cylinder', 'mesh.cylinder', 'mesh.cylinder', {}, null],
  ['Regular solid: cone', 'mesh.cone', 'mesh.cone', {}, null],
  ['Regular solid: sphere', 'mesh.sphere', 'mesh.sphere', {}, null],
  ['Regular solid: ellipsoid', 'mesh.ellipsoid', 'mesh.ellipsoid', {}, null],
  ['Regular solid: torus', 'mesh.torus', 'mesh.torus', {}, null],
]) {
  item('Mesh', name, async () => {
    command(id);
    const doc = newDoc(); const m = add(doc, t, props); await build(doc);
    const v = Math.abs(meshVolume(doc.results.get(m).mesh));
    if (volume) near(v, volume, 1e-4); else assert.ok(v > 0);
  });
}
item('Mesh', 'Mesh from shape', async () => {
  command('mesh.fromShape');
  const doc = newDoc(); const box = add(doc, 'part.box', {}); const m = add(doc, 'mesh.fromShape', { Source: box }); await build(doc);
  near(Math.abs(meshVolume(doc.results.get(m).mesh)), 1000, 1e-3);
});
item('Mesh', 'Mesher modes (maximum edge length, fineness)', async () => {
  const doc = newDoc(); const box = add(doc, 'part.box', {});
  const a = add(doc, 'mesh.fromShape', { Source: box }); const b = add(doc, 'mesh.fromShape', { Source: box, Mode: 'MaxLength', MaxLength: 2 });
  const c = add(doc, 'mesh.fromShape', { Source: box, Mode: 'Fineness', Fineness: 'VeryFine' }); await build(doc);
  const n = (x) => countFacets(doc.results.get(x).mesh);
  assert.ok(n(b) > n(a) && n(c) >= n(a), `${n(a)} ${n(b)} ${n(c)}`);
});
item('Mesh', 'Part from mesh', async () => {
  command('mesh.toShape');
  const doc = newDoc(); const m = add(doc, 'mesh.cube', {}); const s = add(doc, 'mesh.shapeFromMesh', { Source: m }); await build(doc);
  near(doc.shapeInfo(s).Volume, 1000, 1e-3);
});
for (const [name, id, volume] of [['Union', 'mesh.union', 1500], ['Intersection', 'mesh.intersection', 500], ['Difference', 'mesh.difference', 500]]) {
  item('Mesh', name, async () => {
    command(id);
    const doc = newDoc(); const a = add(doc, 'mesh.cube', {}); const b = add(doc, 'mesh.cube', { Placement: { base: [5, 0, 0] } });
    const r = add(doc, 'mesh.boolean', { Operation: name, Base: a, Tools: [b] }); await build(doc);
    near(Math.abs(meshVolume(doc.results.get(r).mesh)), volume, 1e-3);
  });
}
/** A mesh operation type built on a source mesh object. */
async function meshOp(t, props, source = { type: 'mesh.cube', props: {} }) {
  const doc = newDoc(); const src = source.mesh ? add(doc, 'mesh.feature', { Mesh: packMesh(source.mesh) }) : add(doc, source.type, source.props);
  const o = add(doc, t, { Source: src, ...props }); await build(doc);
  return { doc, src, r: doc.results.get(o), before: doc.results.get(src).mesh };
}
item('Mesh', 'Evaluate and repair', async () => {
  command('mesh.evaluateRepair');
  const m = cube(); const bad = makeMesh(m.vertices, Uint32Array.from([...m.triangles, m.triangles[0], m.triangles[1], m.triangles[2]]));
  assert.equal(evaluateMesh(bad).duplicatedFacets, 1);
  assert.equal(evaluateMesh(repairWith(bad, ['duplicatedFacets'])).duplicatedFacets, 0);
});
item('Mesh', 'Analyse', async () => {
  const c = command('mesh.analyse');
  const doc = newDoc(); const m = add(doc, 'mesh.cube', {}); await build(doc);
  const text = await c.run(fakeApp(doc, { selection: [m] }));
  assert.match(text, /1000/); assert.ok(analyseMesh(cube()));
});
item('Mesh', 'Repair', async () => {
  const c = command('mesh.repair');
  const m = cube(); const bad = makeMesh(m.vertices, Uint32Array.from([...m.triangles, 0, 0, 0]));
  const doc = newDoc(); const f = add(doc, 'mesh.feature', { Mesh: packMesh(bad) }); await build(doc);
  await c.run(fakeApp(doc, { selection: [f] }));
  assert.equal(countFacets(doc.results.get(f).mesh), 12);
});
item('Mesh', 'Harmonize normals', async () => {
  command('mesh.harmonize');
  const m = cube(); const T = Uint32Array.from(m.triangles); [T[0], T[1]] = [T[1], T[0]];
  const { r } = await meshOp('mesh.harmonize', {}, { mesh: makeMesh(m.vertices, T) });
  assert.equal(evaluateMesh(r.mesh).orientationErrors, 0); near(meshVolume(r.mesh), 1000, 1e-4);
});
item('Mesh', 'Flip normals', async () => {
  command('mesh.flip');
  const m = cube(); near(meshVolume(makeMesh(m.vertices, flipTriangles(m.triangles))), -meshVolume(m));
});
item('Mesh', 'Fill holes', async () => {
  command('mesh.fillHoles');
  const m = cube(); const { r } = await meshOp('mesh.fillHoles', {}, { mesh: makeMesh(m.vertices, m.triangles.slice(6)) });
  assert.equal(evaluateSolid(r.mesh).closed, true);
});
const openCube = () => { const m = cube(); return makeMesh(m.vertices, m.triangles.slice(6)); };
item('Mesh', 'Close hole', async () => {
  command('mesh.closeHole');
  const m = openCube(); assert.equal(holesOf(m).length, 1);
  assert.equal(holesOf(closeHole(m, 0)).length, 0);
});
item('Mesh', 'Add triangle', async () => {
  command('mesh.addTriangle');
  const m = openCube(); const loop = holesOf(m)[0]; const V = weldMesh(m, 0).vertices;
  const p = (i) => [V[3 * loop[i]], V[3 * loop[i] + 1], V[3 * loop[i] + 2]];
  assert.equal(countFacets(addTriangle(m, p(0), p(1), p(2))), countFacets(m) + 1);
});
item('Mesh', 'Remove components', async () => {
  command('mesh.removeComponents');
  const big = refineMesh(cube(), 3); const small = cube(1);
  const { r } = await meshOp('mesh.removeComponents', { MinFacets: 13 }, { mesh: concatMeshes([big, makeMesh(Float32Array.from(small.vertices, (v) => v + 20), small.triangles)]) });
  assert.equal(countFacets(r.mesh), countFacets(big));
});
item('Mesh', 'Remove components by hand', async () => {
  command('mesh.removeComponentAt');
  const a = cube(2); const b = cube(2); const moved = makeMesh(Float32Array.from(b.vertices, (v, i) => (i % 3 === 0 ? v + 10 : v)), b.triangles);
  const both = concatMeshes([a, moved]);
  assert.equal(countFacets(removeComponentAt(both, [11, 1, 1])), countFacets(a));
});
item('Mesh', 'Split by components', async () => {
  const c = command('mesh.split');
  const a = cube(1); const doc = newDoc();
  const f = add(doc, 'mesh.feature', { Mesh: packMesh(concatMeshes([a, makeMesh(Float32Array.from(a.vertices, (v) => v + 5), a.triangles)])) }); await build(doc);
  const app = fakeApp(doc, { selection: [f] }); app.create = undefined;
  const made = await c.run(app);
  assert.equal(made.length, 2);
});
item('Mesh', 'Smooth', async () => {
  command('mesh.smooth');
  const { r, before } = await meshOp('mesh.smooth', { Iterations: 3 }, { type: 'mesh.sphere', props: { Radius: 5, Sampling: 16 } });
  assert.equal(r.mesh.vertices.length, before.vertices.length);
  assert.ok(r.mesh.vertices.some((v, i) => Math.abs(v - before.vertices[i]) > 1e-6));
});
item('Mesh', 'Decimate', async () => {
  command('mesh.decimate');
  const { r, before } = await meshOp('mesh.decimate', { Reduction: 50 }, { type: 'mesh.sphere', props: { Radius: 5, Sampling: 24 } });
  assert.ok(countFacets(r.mesh) < countFacets(before));
});
item('Mesh', 'Refine', async () => {
  command('mesh.refine'); type('mesh.refine');
  const m = cube(); const r = refineMesh(m, 3);
  assert.ok(countFacets(r) > countFacets(m)); near(meshVolume(r), meshVolume(m), 1e-4);
});
item('Mesh', 'Scale', async () => {
  command('mesh.scale');
  const { r } = await meshOp('mesh.scale', { Factors: [2, 2, 2] });
  near(meshVolume(r.mesh), 8000, 1e-4);
});
item('Mesh', 'Cut mesh with a polygon', async () => {
  command('mesh.cutPolygon'); type('mesh.polygonCut');
  const m = refineMesh(cube(), 2); const f = planeFrame([5, 5, 20], [0, 0, 1]);
  const out = polygonCut(m, [[3, 3, 20], [7, 3, 20], [7, 7, 20], [3, 7, 20]], f, { mode: 'cut', keep: 'outside' });
  assert.ok(countFacets(out) < countFacets(m));
});
item('Mesh', 'Trim mesh with a polygon', async () => {
  command('mesh.trimPolygon');
  const m = cube(); const f = planeFrame([5, 5, 20], [0, 0, 1]);
  const out = polygonCut(m, [[3, 3, 20], [7, 3, 20], [7, 7, 20], [3, 7, 20]], f, { mode: 'trim', keep: 'inside' });
  assert.ok(countFacets(out) > 0 && countFacets(out) !== countFacets(m));
});
item('Mesh', 'Trim with plane', async () => {
  command('mesh.trimPlane'); type('mesh.trimPlane');
  const out = trimByPlane(cube(), [0, 0, 5], [0, 0, 1], 'back');
  for (let i = 2; i < out.vertices.length; i += 3) assert.ok(out.vertices[i] <= 5 + 1e-6);
});
item('Mesh', 'Section from plane', async () => {
  command('mesh.sectionPlane'); type('mesh.sectionPlane');
  const s = sectionByPlane(cube(), [0, 0, 5], [0, 0, 1]);
  const pts = (s.lines ?? s).flatMap((l) => l.points ?? l);
  assert.ok(pts.length >= 4); for (const p of pts) near(p[2], 5);
});
item('Mesh', 'Cross-sections', async () => {
  command('mesh.crossSections');
  const { r } = await meshOp('mesh.crossSections', { Count: 3 });
  assert.ok(r.shape || r.lines?.length);
});
item('Mesh', 'Curvature plot', async () => {
  command('mesh.curvature');
  const { r } = await meshOp('mesh.curvature', {}, { type: 'mesh.sphere', props: { Radius: 5, Sampling: 16 } });
  assert.ok(r.mesh.colors?.length > 0);
});
item('Mesh', 'Curvature info', async () => {
  command('mesh.curvatureInfo');
  const doc = newDoc(); const s = add(doc, 'mesh.sphere', { Radius: 5 }); await build(doc);
  const c = curvatureAt(doc.results.get(s).mesh, [5, 0, 0]);
  near(Math.abs(c.mean), 0.2, 0.15);
});
item('Mesh', 'Segmentation by curvature', async () => {
  command('mesh.segmentCurvature'); type('mesh.segmentation');
  const r = segmentByCurvature(refineMesh(cube(), 4), { tolerance: 0.01 });
  assert.ok(r.segments.length >= 2);
});
item('Mesh', 'Segmentation by best-fit surfaces', async () => {
  command('mesh.segmentBestFit');
  const r = segmentBestFit(cube(), { angle: 20 });
  assert.equal(r.segments.length, 6);
});
item('Mesh', 'Unwrap mesh', async () => {
  command('mesh.unwrap'); type('mesh.unwrap');
  const doc = newDoc(); const c = add(doc, 'mesh.cylinder', { Radius: 5, Height: 10 }); await build(doc);
  const r = unwrapMesh(trimByPlane(doc.results.get(c).mesh, [0, 0, 9.9], [0, 0, 1], 'back'));
  assert.ok(r.mesh.triangles.length > 0);
  for (let i = 2; i < r.mesh.vertices.length; i += 3) near(r.mesh.vertices[i], 0);
});
item('Mesh', 'Unwrap face', async () => {
  command('mesh.unwrapFace');
  const doc = newDoc(); const cyl = add(doc, 'part.cylinder', { Radius: 5, Height: 10 });
  const u = add(doc, 'mesh.unwrap', { Face: { obj: cyl, subs: ['Face1'] } }); await build(doc);
  const V = doc.results.get(u).mesh.vertices; let w = 0;
  for (let i = 0; i < V.length; i += 3) w = Math.max(w, Math.abs(V[i]), Math.abs(V[i + 1]));
  assert.ok(w > 10, `flat width ${w}`);
});
item('Mesh', 'Merge', async () => {
  command('mesh.merge');
  assert.equal(countFacets(mergeMeshes([cube(), cube()])), 24);
});
item('Mesh', 'Bounding box info', async () => {
  const c = command('mesh.boundingBox');
  const doc = newDoc(); const m = add(doc, 'mesh.cube', { Length: 4 }); await build(doc);
  const [line] = await c.run(fakeApp(doc, { selection: [m] }));
  assert.match(line, /4 × 10 × 10/);
});
item('Mesh', 'Check solid', async () => {
  command('mesh.evaluateSolid');
  assert.equal(evaluateSolid(cube()).solid, true); assert.equal(evaluateSolid(openCube()).solid, false);
});

// ───────────────────────── Points

item('Points', 'Import points', async () => { command('points.import'); format('asc'); format('pcd'); format('ply'); });
item('Points', 'Export points', async () => {
  command('points.export');
  const doc = newDoc(); const box = add(doc, 'part.box', {}); const p = add(doc, 'points.fromShape', { Source: box }); await build(doc);
  const text = await format('asc').export([p], { doc, name: 't.xyz', options: {} });
  assert.ok(String(text).trim().split(/\r?\n/).length > 3);
});
item('Points', 'ASC / XYZ text', async () => {
  const text = writeXyz(Float32Array.from([1, 2, 3, 4, 5, 6]));
  assert.equal(readXyz(text).points.length ?? readXyz(text).length, 6);
});
item('Points', 'PCD', async () => {
  const data = writePcd(Float32Array.from([1, 2, 3, 4, 5, 6]));
  const r = readPcd(data); assert.equal((r.points ?? r).length, 6);
});
item('Points', 'PLY', async () => {
  const data = writePlyData({ vertices: Float32Array.from([1, 2, 3, 4, 5, 6]) });
  const r = readPlyData(data); assert.equal(r.vertices.length, 6);
});
item('Points', 'E57', async () => {
  format('e57');
  const bytes = writeE57([{ name: 'scan', points: Float32Array.from([1, 2, 3, 400, 500, 600]), colors: Uint8Array.from([255, 0, 0, 0, 255, 0]) }]);
  const [s] = readE57(bytes);
  near(s.points[3], 400, 1e-6); assert.equal(s.colors[4], 255);
});
item('Points', 'Convert to points', async () => {
  command('points.convert'); type('points.fromShape');
  const doc = newDoc(); const box = add(doc, 'part.box', {}); const p = add(doc, 'points.fromShape', { Source: box }); await build(doc);
  assert.ok(doc.results.get(p).pointsFlat.length > 0);
});
item('Points', 'Merge', async () => {
  command('points.merge');
  const doc = newDoc(); const a = add(doc, 'points.feature', packPoints(Float32Array.from([0, 0, 0, 1, 1, 1])));
  const b = add(doc, 'points.feature', packPoints(Float32Array.from([2, 2, 2])));
  const m = add(doc, 'points.merge', { Sources: [a, b] }); await build(doc);
  assert.equal(doc.results.get(m).pointsFlat.length, 9);
});
item('Points', 'Structure', async () => {
  const c = command('points.structure');
  const doc = newDoc(); const a = add(doc, 'points.feature', packPoints(Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]))); await build(doc);
  await c.run(fakeApp(doc, { selection: [a] }));
  assert.equal(doc.get(a).props.Structured, true); assert.equal(doc.get(a).props.Width * doc.get(a).props.Height, 4);
});
item('Points', 'Polygon cut', async () => {
  command('points.polygonCut'); type('points.polygonCut');
  const P3 = Float32Array.from([0, 0, 0, 5, 5, 0, 20, 20, 0]);
  assert.deepEqual(polygonKeep(P3, [[2, 2, 0], [8, 2, 0], [8, 8, 0], [2, 8, 0]], 'outside'), [0, 2]);
  assert.deepEqual(polygonKeep(P3, [[2, 2, 0], [8, 2, 0], [8, 8, 0], [2, 8, 0]], 'inside'), [1]);
});

// ───────────────────────── Spreadsheet

const sheetDoc = () => { const doc = newDoc(); const s = doc.addObject('spreadsheet.sheet', {}).name; return { doc, s }; };
item('Spreadsheet', 'Create spreadsheet', async () => { command('sheet.create'); command('sheet.open'); type('spreadsheet.sheet'); });
item('Spreadsheet', 'Cells with expressions and units', async () => {
  const { doc, s } = sheetDoc(); setCells(doc, s, { A1: '10 mm', A2: '2 cm', A3: '=A1+A2' });
  near(evaluateSheet(doc, doc.get(s)).values.A3, 30);
});
item('Spreadsheet', 'Set alias', async () => {
  command('sheet.setAlias');
  const { doc, s } = sheetDoc(); setCell(doc, s, 'B2', '5'); setAlias(doc, s, 'B2', 'width'); setCell(doc, s, 'C1', '=width*2');
  near(evaluateSheet(doc, doc.get(s)).values.C1, 10);
});
item('Spreadsheet', 'Cells read by document objects', async () => {
  const { doc, s } = sheetDoc(); setCell(doc, s, 'A1', '25'); setAlias(doc, s, 'A1', 'len');
  const box = add(doc, 'part.box', {}); doc.setExpression(box, 'Length', `${s}.len`); await build(doc);
  near(doc.get(box).props.Length, 25);
});
item('Spreadsheet', 'Bind property', async () => {
  command('sheet.bindProperty');
  const { doc, s } = sheetDoc(); setCell(doc, s, 'A1', '12'); const box = add(doc, 'part.box', {});
  bindProperty(doc, s, 'A1', box, 'Height'); await build(doc);
  near(doc.get(box).props.Height, 12);
});
item('Spreadsheet', 'Configuration table', async () => {
  command('sheet.configurationTable');
  const { doc, s } = sheetDoc();
  setCells(doc, s, { A1: '', B1: 'width', C1: 'height', A2: 'Small', B2: '10', C2: '5', A3: 'Large', B3: '40', C3: '20' });
  assert.deepEqual(configurationTable(doc.get(s).props.Cells, 'A1:C3').variants.map((v) => v.name), ['Small', 'Large']);
  setConfiguration(doc, s, 'A1:C3', 'Large'); setCell(doc, s, 'E1', '=width+height');
  near(evaluateSheet(doc, doc.get(s)).values.E1, 60);
  setConfiguration(doc, s, 'A1:C3', 'Small');
  near(evaluateSheet(doc, doc.get(s)).values.E1, 15);
});
item('Spreadsheet', 'Merge cells', async () => {
  command('sheet.mergeCells');
  const { doc, s } = sheetDoc(); mergeCells(doc, s, ['A1', 'B1', 'A2', 'B2']);
  const c = doc.get(s).props.Cells;
  assert.equal(c.A1.style.colspan, 2); assert.equal(c.A1.style.rowspan, 2);
  assert.deepEqual([...coveredCells(c).keys()].sort(), ['A2', 'B1', 'B2']);
});
item('Spreadsheet', 'Split cells', async () => {
  command('sheet.splitCells');
  const { doc, s } = sheetDoc(); mergeCells(doc, s, ['A1', 'C1']); splitCells(doc, s, ['B1']);
  assert.equal(coveredCells(doc.get(s).props.Cells).size, 0);
});
for (const [name, id, key, value] of [
  ['Bold', 'sheet.bold', 'bold', true], ['Italic', 'sheet.italic', 'italic', true], ['Underline', 'sheet.underline', 'underline', true],
  ['Align left', 'sheet.alignLeft', 'align', 'left'], ['Align center', 'sheet.alignCenter', 'align', 'center'], ['Align right', 'sheet.alignRight', 'align', 'right'],
  ['Align top', 'sheet.alignTop', 'valign', 'top'], ['Align middle', 'sheet.alignMiddle', 'valign', 'middle'], ['Align bottom', 'sheet.alignBottom', 'valign', 'bottom'],
  ['Text colour', 'sheet.textColor', 'color', '#ff0000'], ['Background colour', 'sheet.backgroundColor', 'background', '#ffff00'],
]) {
  item('Spreadsheet', name, async () => {
    command(id);
    const { doc, s } = sheetDoc(); setStyle(doc, s, ['A1', 'B1'], { [key]: value });
    assert.equal(doc.get(s).props.Cells.B1.style[key], value);
  });
}
item('Spreadsheet', 'Borders', async () => {
  command('sheet.borders');
  const { doc, s } = sheetDoc(); setBorders(doc, s, ['A1', 'B1', 'A2', 'B2'], 'outline');
  const c = doc.get(s).props.Cells;
  assert.equal(c.A1.style.border, 'tl'); assert.equal(c.B2.style.border, 'br');
  setBorders(doc, s, ['A1', 'B2'], 'none'); assert.equal(doc.get(s).props.Cells.A1, undefined);
});
item('Spreadsheet', 'Display units', async () => {
  command('sheet.units');
  assert.equal(cellDisplay(25.4, { unit: 'in' }), '1 in');
});
item('Spreadsheet', 'Insert and remove rows', async () => {
  command('sheet.insertRows'); command('sheet.removeRows');
  const { doc, s } = sheetDoc(); setCells(doc, s, { A1: '1', A2: '=A1*3' }); insertRows(doc, s, 1, 1);
  assert.equal(doc.get(s).props.Cells.A3.content, '=A2*3');
  removeRows(doc, s, 1, 1); assert.equal(doc.get(s).props.Cells.A2.content, '=A1*3');
});
item('Spreadsheet', 'Insert and remove columns', async () => {
  command('sheet.insertColumns'); command('sheet.removeColumns');
  const { doc, s } = sheetDoc(); setCells(doc, s, { A1: '1', B1: '=A1+1' }); insertColumns(doc, s, 'A', 1);
  assert.equal(doc.get(s).props.Cells.C1.content, '=B1+1');
  removeColumns(doc, s, 'A', 1); assert.equal(doc.get(s).props.Cells.B1.content, '=A1+1');
});
item('Spreadsheet', 'Fill down', async () => {
  command('sheet.fillDown');
  const { doc, s } = sheetDoc(); setCells(doc, s, { A1: '1', A2: '2', A3: '3', B1: '=A1*$A$1*2' }); fillCells(doc, s, ['B1', 'B3'], 'down');
  assert.equal(doc.get(s).props.Cells.B3.content, '=A3*$A$1*2');
  near(evaluateSheet(doc, doc.get(s)).values.B3, 6);
});
item('Spreadsheet', 'Fill right', async () => {
  command('sheet.fillRight');
  assert.equal(shiftFormula('=A1+"B2"+$C$3', 2, 0), '=C1+"B2"+$C$3');
});
item('Spreadsheet', 'Copy and paste ranges', async () => {
  const { doc, s } = sheetDoc(); setCells(doc, s, { A1: '1', B1: '2' });
  const text = cellsToCsv(doc.get(s).props.Cells, { delimiter: '\t' });
  assert.deepEqual(csvToCells(text, { delimiter: '\t', origin: 'C5' }), { C5: { content: '1' }, D5: { content: '2' } });
});
item('Spreadsheet', 'CSV import and export', async () => {
  command('sheet.importCsv'); command('sheet.exportCsv');
  assert.equal(cellsToCsv(csvToCells('a,"b,c"\n1,2')), 'a,"b,c"\r\n1,2');
});
item('Spreadsheet', 'XLSX import and export', async () => {
  command('sheet.importXlsx'); command('sheet.exportXlsx');
  const { doc, s } = sheetDoc(); setCells(doc, s, { A1: 'Name', B1: '3', B2: '=B1*2' }); mergeCells(doc, s, ['A2', 'A3']);
  const bytes = writeXlsx(doc.get(s).props.Cells, { values: evaluateSheet(doc, doc.get(s)).values, widths: { A: 140 } });
  const back = readXlsx(bytes);
  assert.equal(back.cells.A1.content, 'Name'); assert.equal(back.cells.B2.content, '=B1*2'); assert.equal(back.cells.A2.style.rowspan, 2);
  assert.equal(back.widths.A, 140);
});
item('Spreadsheet', 'Zoom', async () => {
  command('sheet.zoomIn'); command('sheet.zoomOut'); command('sheet.zoomReset');
  const before = sheetZoom.value; setSheetZoom(1);
  await COMMANDS.get('sheet.zoomIn').run(fakeApp(newDoc())); near(sheetZoom.value, 1.25);
  await COMMANDS.get('sheet.zoomReset').run(fakeApp(newDoc())); near(sheetZoom.value, 1);
  setSheetZoom(before);
});

// ───────────────────────── the checklist

test('the parity checklist covers every listed item once', () => {
  const names = ITEMS.map((i) => `${i.area}: ${i.name}`);
  assert.equal(new Set(names).size, names.length);
  assert.ok(ITEMS.length >= 150, `${ITEMS.length} items`);
});
for (const it of ITEMS) test(`${it.area}: ${it.name}`, it.run);
