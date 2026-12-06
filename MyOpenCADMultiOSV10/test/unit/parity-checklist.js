// The checklist of the Part, Part Design and Sketcher workbenches against the reference open-source parametric CAD
// program's 1.0 release: one entry per command, mode or option of its lists. Each entry checks that the item exists
// (a command with Korean and English names and its own icon, an object type, a mode) and runs a short check of what
// it does (a volume, an area, a solver result). The entries run in parity-part-sketcher.test.js (Part, Sketcher)
// and parity-partdesign.test.js with parity-hole.test.js (Part Design), so each file stays quick. Defeaturing and projection on a surface
// need the full kernel: their working is checked in parity-defeature.test.js.
import assert from 'node:assert/strict';
import { rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { TYPES, typeOf } from '../../src/core/types.js';
import { hasIcon } from '../../src/icons.js';
import '../../src/wb/index.js';
import '../../src/io/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { FORMATS } from '../../src/io/formats.js';
import {
  createSketchGeometry, addLine, addCircle, addArc, addRectangle, addPolygon, addSlot, addRelation, addConstraint, dimensionFor, solveSketch, analyse, byId,
  splineBeziers, polyline, profiles, polygonArea, ORIGIN, measure, addText, addCenterRectangle,
} from '../../src/cad/sketch.js';
import {
  addSpline, addStyleSpline, addEllipse, addEllipseArc, addConic, addParabola, addEquationCurve, sketchFillet, sketchChamfer, offsetEntities, mirrorEntities,
  linearSketchPattern, circularSketchPattern, trimAt, extendAt,
} from '../../src/cad/sketchtools.js';
import { addTangentArc, addRect3, addParallelogram, addCircle3, addArcSlot, splitAt, circleThrough3 } from '../../src/cad/sketch-draw.js';
import { setDriven, diagnoseSketch } from '../../src/cad/sketch-diagnose.js';
import {
  addBSpline, bsplineOf, knotsOf, addRoundedRectangle, addHyperbolaArc, hyperbolaPoint, addEllipseByAxis, polylineSegment, mergeGeometries, mirrorGeometry,
  layerVisible, addInternalAlignment,
} from '../../src/cad/sketch-parity.js';
import { evaluate, domainOf, sample, deviation } from '../../src/cad/bspline.js';
import { ATTACH_MODES } from '../../src/cad/attacher.js';
import { THREAD_TYPES, threadOf, clearanceOf, headCutOf, ALL_THREAD_SIZES, sizesOf } from '../../src/cad/hole-standards.js';
import { checkShape, bopCheck } from '../../src/cad/part-parity.js';
import { chartSvgOf } from '../../src/wb/plot-lib.js';
import { faceColorArray } from '../../src/view/face-colors.js';
import { tessellate } from '../../src/view/scene.js';
import { addFeature, addToBody, createBody, activeBody, bodyFeatures, PRIMITIVES, holeSection } from '../../src/wb/partdesign.js';
import {
  involuteGearPoints, gearFlank, sprocketSize, sprocketToothSpace, CHAINS, shaftSegments, shaftLoads, shaftAnalysis, setTip, moveFeatureAfter, moveFeatureToBody, migrate,
} from '../../src/wb/partdesign-parity.js';
import { holeSpec } from '../../src/wb/partdesign-sketch.js';
import { EXTRA_TOOLS, hyperbolaFrom } from '../../src/view/sketcher-extra.js';
import { projectEdges, intersectionEdges, carbonCopyInto } from '../../src/wb/sketcher-parity.js';

const PI = Math.PI;
const newDoc = () => { const d = new CadDocument({ name: 'P' }); d.kernel = rep; d.language = 'en'; return d; };
const add = (doc, type, props = {}) => doc.addObject(type, { props }).name;
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, [], JSON.stringify(r.errors)); return r; }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b} (tol ${tol})`);
const vol = (doc, n) => doc.shapeInfo(n).Volume;
const area = (doc, n) => doc.shapeInfo(n).Area;
const shapeOf = (doc, n) => doc.results.get(n).shape;

/** A command with Korean and English names and an icon that exists. */
function command(id) {
  const c = COMMANDS.get(id);
  assert.ok(c, `no command ${id}`);
  assert.ok(c.ko && c.en, `${id}: names`);
  assert.ok(c.icon && hasIcon(c.icon), `${id}: icon ${c.icon}`);
  return c;
}
const type = (id) => { const t = TYPES.get(id); assert.ok(t, `no type ${id}`); assert.ok(t.ko && t.en, `${id}: names`); return t; };
const option = (typeId, key, value) => { const p = typeOf(typeId).propMap.get(key); assert.ok(p, `${typeId}.${key}`); assert.ok(p.options.includes(value), `${typeId}.${key} has ${value}`); };

/** An app stand-in for running commands on a document (selection, forms answered with their defaults or `answers`). */
function fakeApp(doc, sel = []) {
  const app = {
    sel: sel.map((s) => (typeof s === 'string' ? { obj: s, sub: '' } : { sub: '', ...s })), reports: [], answers: {}, cfg: {},
    hasDoc: () => true, doc: () => doc, language: () => 'en', lang: () => 'en', kernel: async () => rep(), R: rep,
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))], selection: () => app.sel,
    selectionLink: (kind) => { const s = app.sel.filter((x) => (kind ? new RegExp(`^${kind}\\d+$`).test(x.sub ?? '') : x.sub)); return s.length ? { obj: s[0].obj, subs: s.filter((x) => x.obj === s[0].obj).map((x) => x.sub) } : null; },
    hasShape: (n) => Boolean(doc.results.get(n)?.shape), result: (n) => doc.results.get(n) ?? null,
    transact: (label, fn) => doc.transact(label, fn), recompute: () => doc.recompute(),
    select: (list) => { app.sel = list.map((s) => (typeof s === 'string' ? { obj: s, sub: '' } : { sub: '', ...s })); },
    report: (t) => app.reports.push(t), showReport() {}, notify() {}, openTask() {}, syncScene() {},
    form: async ({ fields }) => Object.fromEntries(fields.map((f) => [f.key, app.answers[f.key] ?? f.value])),
    create: async (t, { props = {}, hide = [] } = {}) => { let n; doc.transact('create', () => { n = doc.addObject(t, { props }).name; for (const h of hide) if (h) doc.setView(h, 'Visibility', false); }); await doc.recompute(); return n; },
    run: (id) => COMMANDS.get(id).run(app), settings: () => app.cfg, updateSettings: (p) => Object.assign(app.cfg, p),
  };
  return app;
}
/** A sketch editor stand-in for the sketch commands. */
function sketchApp(g = createSketchGeometry(), doc = newDoc()) {
  const ed = { sketch: g, selection: [], polygonSides: 6, tool: 'select', frame: { origin: [0, 0, 0], xDir: [1, 0, 0], yDir: [0, 1, 0], normal: [0, 0, 1] }, render() {}, api: { onState() {} } };
  const app = fakeApp(doc);
  Object.assign(app, { isEditingSketch: () => true, sketchEditor: () => ed, sketchEdited: () => solveSketch(g), sketchTool: () => ed.tool, setSketchTool: (t) => { ed.tool = t; } });
  return { app, ed, g };
}
const solved = (g) => { const r = solveSketch(g); assert.ok(r.ok, 'the sketch solves'); return r; };

export const ITEMS = [];
/** One checklist entry: the reference item, then its check. */
const item = (wb, name, fn) => ITEMS.push({ wb, name, fn });

// ═════════════════════════ Part

for (const [id, props, v] of [
  ['part.box', { Length: 2, Width: 3, Height: 4 }, 24], ['part.cylinder', { Radius: 2, Height: 5 }, PI * 20], ['part.sphere', { Radius: 3 }, (4 / 3) * PI * 27],
  ['part.cone', { Radius1: 1, Radius2: 2, Height: 3 }, (PI * 3 * (1 + 2 + 4)) / 3], ['part.torus', { Radius1: 10, Radius2: 2 }, 2 * PI * PI * 10 * 4],
  ['part.tube', { OuterRadius: 5, InnerRadius: 2, Height: 10 }, PI * 21 * 10], ['part.prism', { Polygon: 6, Circumradius: 2, Height: 10 }, ((3 * Math.sqrt(3)) / 2) * 4 * 10],
  ['part.wedge', {}, null], ['part.ellipsoid', { Radius1: 2, Radius2: 4, Radius3: 3 }, (4 / 3) * PI * 24],
]) {
  item('Part', `primitive ${id}`, async () => {
    command(id); const doc = newDoc(); const n = add(doc, id, props); await build(doc);
    if (v != null) near(vol(doc, n), v, 1e-3); else assert.ok(vol(doc, n) > 0);
  });
}
for (const [id, props, check] of [
  ['part.plane', { Length: 4, Width: 5 }, (doc, n) => near(area(doc, n), 20)],
  ['part.regularPolygon', { Polygon: 6, Circumradius: 2 }, (doc, n) => assert.equal(shapeOf(doc, n).edges.length, 6)],
  ['part.circle', { Radius: 2 }, (doc, n) => near(rep().measureShapeLinearProperties(shapeOf(doc, n)).length, 4 * PI, 1e-6)],
  ['part.ellipse', { MajorRadius: 4, MinorRadius: 2 }, (doc, n) => assert.ok(shapeOf(doc, n).edges.length >= 1)],
  ['part.line', { Start: [0, 0, 0], End: [3, 4, 0] }, (doc, n) => near(rep().measureShapeLinearProperties(shapeOf(doc, n)).length, 5)],
  ['part.point', { X: 1, Y: 2, Z: 3 }, (doc, n) => near(doc.shapeInfo(n).BoundBox.ZMax, 3)],
  ['part.helix', { Pitch: 1, Height: 3, Radius: 1 }, (doc, n) => near(doc.shapeInfo(n).BoundBox.ZMax, 3, 1e-3)],
  ['part.spiral', { Growth: 1, Rotations: 2, Radius: 1 }, (doc, n) => near(doc.shapeInfo(n).BoundBox.XMax, 3, 2e-2)],
]) {
  item('Part', `primitive ${id}`, async () => { command(id); const doc = newDoc(); const n = add(doc, id, props); await build(doc); check(doc, n); });
}

/** Two overlapping boxes 10³ (the second shifted 5 in x). */
async function twoBoxes() {
  const doc = newDoc();
  const a = add(doc, 'part.box'); const b = add(doc, 'part.box', { Placement: { base: [5, 0, 0], axis: [0, 0, 1], angle: 0 } });
  await build(doc);
  return { doc, a, b };
}
item('Part', 'shape builder (edge, wire, face, shell, solid)', async () => {
  command('part.shapeBuilder');
  const doc = newDoc(); const sq = add(doc, 'part.regularPolygon', { Polygon: 4, Circumradius: Math.SQRT2 });
  const f = add(doc, 'part.shapeBuilder', { Mode: 'Face', Inputs: [sq] });
  const e = add(doc, 'part.shapeBuilder', { Mode: 'Edge', Point1: [0, 0, 0], Point2: [0, 0, 7] });
  const box = add(doc, 'part.box');
  const sh = add(doc, 'part.shapeBuilder', { Mode: 'Shell', Inputs: [box] });
  const so = add(doc, 'part.shapeBuilder', { Mode: 'Solid', Inputs: [sh] });
  await build(doc);
  near(area(doc, f), 4); near(rep().measureShapeLinearProperties(shapeOf(doc, e)).length, 7); near(vol(doc, so), 1000);
});
for (const [id, tp, props, v] of [['part.cut', 'part.cut', (a, b) => ({ Base: a, Tool: b }), 500], ['part.fuse', 'part.fuse', (a, b) => ({ Shapes: [a, b] }), 1500], ['part.common', 'part.common', (a, b) => ({ Shapes: [a, b] }), 500]]) {
  item('Part', `boolean ${id}`, async () => { command(id); const { doc, a, b } = await twoBoxes(); const n = add(doc, tp, props(a, b)); await build(doc); near(vol(doc, n), v); });
}
item('Part', 'boolean fragments (standard, split, compsolid)', async () => {
  command('part.booleanFragments'); for (const m of ['Standard', 'Split', 'CompSolid']) option('part.booleanFragments', 'Mode', m);
  const { doc, a, b } = await twoBoxes(); const n = add(doc, 'part.booleanFragments', { Objects: [a, b] }); await build(doc);
  assert.equal(shapeOf(doc, n).solids.length, 3); near(vol(doc, n), 1500);
});
item('Part', 'slice to compound', async () => {
  command('part.slice'); const { doc, a, b } = await twoBoxes(); const n = add(doc, 'part.slice', { Base: a, Tools: [b] }); await build(doc);
  assert.equal(shapeOf(doc, n).solids.length, 2); near(vol(doc, n), 1000);
});
item('Part', 'slice apart', async () => {
  command('part.sliceApart'); const { doc, a, b } = await twoBoxes(); const app = fakeApp(doc, [a, b]);
  const pieces = await COMMANDS.get('part.sliceApart').run(app); assert.equal(pieces.length, 2);
  near(pieces.reduce((s, n) => s + vol(doc, n), 0), 1000);
});
item('Part', 'boolean XOR', async () => { command('part.xor'); const { doc, a, b } = await twoBoxes(); const n = add(doc, 'part.xor', { Objects: [a, b] }); await build(doc); near(vol(doc, n), 1000); });
for (const [mode, v] of [['Connect', null], ['Embed', null], ['Cutout', null]]) {
  item('Part', `join feature: ${mode.toLowerCase()}`, async () => {
    command(`part.${mode.toLowerCase()}`);
    const doc = newDoc();
    const wall = add(doc, 'part.box', { Length: 40, Width: 40, Height: 4 });
    const pipe = add(doc, 'part.tube', { OuterRadius: 5, InnerRadius: 3, Height: 20, Placement: { base: [20, 20, -8], axis: [0, 0, 1], angle: 0 } });
    const n = add(doc, 'part.join', { Base: wall, Tool: pipe, Mode: mode }); await build(doc);
    const plate = 40 * 40 * 4; const tube = PI * 16 * 20; const bore = PI * 9 * 4; const outer = PI * 25 * 4;
    const want = mode === 'Cutout' ? plate - outer : mode === 'Embed' ? plate - outer + tube : plate + tube - PI * 16 * 4;
    near(vol(doc, n), v ?? want, 1e-4); void bore;
  });
}
item('Part', 'explode compound', async () => {
  command('part.explodeCompound'); const { doc, a, b } = await twoBoxes(); const c = add(doc, 'part.booleanFragments', { Objects: [a, b] }); await build(doc);
  const made = await COMMANDS.get('part.explodeCompound').run(fakeApp(doc, [c])); assert.equal(made.length, 3); near(vol(doc, made[1]), 500);
});
item('Part', 'compound filter (volume, count, kind)', async () => {
  command('part.compoundFilter'); const doc = newDoc();
  const a = add(doc, 'part.box'); const b = add(doc, 'part.box', { Length: 2, Width: 2, Height: 2, Placement: { base: [20, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const c = add(doc, 'part.compound', { Links: [a, b] });
  const big = add(doc, 'part.compoundFilter', { Base: c, FilterBy: 'Volume', Minimum: 100 });
  const first = add(doc, 'part.compoundFilter', { Base: c, FilterBy: 'Count', Count: 1, Invert: true });
  await build(doc); near(vol(doc, big), 1000); near(vol(doc, first), 8);
});
item('Part', 'check geometry with options (content, boolean check)', async () => {
  command('part.checkGeometry'); const { doc, a } = await twoBoxes();
  const r = await checkShape(rep(), shapeOf(doc, a), { content: true, bop: true });
  assert.ok(r.valid); assert.equal(r.counts.face, 6); assert.equal(r.freeEdges, 0); near(r.volume, 1000); assert.ok(r.bop.ok);
  const plane = add(doc, 'part.plane'); await build(doc); assert.equal((await checkShape(rep(), shapeOf(doc, plane))).freeEdges, 4);
  const app = fakeApp(doc, [a]); app.answers.bop = true; const out = await COMMANDS.get('part.checkGeometry').run(app);
  assert.equal(out.length, 1); assert.ok(app.reports.some((t) => /valid/.test(t) && /boolean check passed/.test(t)));
  assert.ok((await bopCheck(rep(), shapeOf(doc, a))).ok);
});
item('Part', 'defeaturing (type and command)', async () => { command('part.defeaturing'); type('part.defeaturing'); assert.equal(typeof typeOf('part.defeaturing').build, 'function'); });
for (const [id, tp, props, check] of [
  ['part.extrude', 'part.extrude', (s) => ({ Base: s, LengthFwd: 5 }), (doc, n) => near(vol(doc, n), 4 * 5)],
  ['part.revolve', 'part.revolve', (s) => ({ Source: s, Base: [5, 0, 0], Axis: [0, 1, 0], Angle: 360 }), (doc, n) => near(vol(doc, n), 2 * PI * 5 * 4, 1e-4)],
  ['part.mirror', 'part.mirror', (s) => ({ Source: s, Base: [10, 0, 0], Normal: [1, 0, 0] }), (doc, n) => near(doc.shapeInfo(n).BoundBox.XMin, 20 - Math.SQRT2)],
]) {
  item('Part', `shape operation ${id}`, async () => {
    command(id); const doc = newDoc(); const s = add(doc, 'part.regularPolygon', { Polygon: 4, Circumradius: Math.SQRT2 }); const f = add(doc, 'part.face', { Sources: [s] });
    const n = add(doc, tp, props(f)); await build(doc); check(doc, n);
  });
}
item('Part', 'fillet and chamfer', async () => {
  command('part.fillet'); command('part.chamfer'); const doc = newDoc(); const b = add(doc, 'part.box');
  const f = add(doc, 'part.fillet', { Base: { obj: b, subs: [] }, Radius: 1, AllEdges: true }); const c = add(doc, 'part.chamfer', { Base: { obj: b, subs: [] }, Size: 1, AllEdges: true });
  await build(doc); assert.ok(vol(doc, f) < 1000 && vol(doc, f) > 970); assert.ok(vol(doc, c) < vol(doc, f));
});
item('Part', 'make face from wires', async () => { command('part.face'); const doc = newDoc(); const c = add(doc, 'part.circle', { Radius: 2 }); const f = add(doc, 'part.face', { Sources: [c] }); await build(doc); near(area(doc, f), 4 * PI, 1e-5); });
item('Part', 'ruled surface', async () => {
  command('part.ruled'); const doc = newDoc(); const a = add(doc, 'part.line', { Start: [0, 0, 0], End: [4, 0, 0] }); const b = add(doc, 'part.line', { Start: [0, 3, 0], End: [4, 3, 0] });
  const n = add(doc, 'part.ruled', { Curve1: a, Curve2: b }); await build(doc); near(area(doc, n), 12);
});
item('Part', 'loft', async () => {
  command('part.loft'); const doc = newDoc(); const a = add(doc, 'part.circle', { Radius: 2 }); const b = add(doc, 'part.circle', { Radius: 2, Placement: { base: [0, 0, 5], axis: [0, 0, 1], angle: 0 } });
  const n = add(doc, 'part.loft', { Sections: [a, b] }); await build(doc); near(vol(doc, n), PI * 4 * 5, 1e-3);
});
item('Part', 'sweep', async () => {
  command('part.sweep'); const doc = newDoc(); const a = add(doc, 'part.circle', { Radius: 1 }); const p = add(doc, 'part.line', { Start: [0, 0, 0], End: [0, 0, 6] });
  const n = add(doc, 'part.sweep', { Sections: [a], Spine: { obj: p, subs: [] } }); await build(doc); near(vol(doc, n), PI * 6, 1e-3);
});
item('Part', 'section', async () => { command('part.section'); const { doc, a } = await twoBoxes(); const p = add(doc, 'part.plane', { Length: 30, Width: 30, Placement: { base: [-5, -5, 5], axis: [0, 0, 1], angle: 0 } }); const n = add(doc, 'part.section', { Base: a, Tool: p }); await build(doc); near(rep().measureShapeLinearProperties(shapeOf(doc, n)).length, 40, 1e-6); });
item('Part', 'cross-sections', async () => {
  command('part.crossSections'); const doc = newDoc(); const b = add(doc, 'part.box'); const n = add(doc, 'part.crossSections', { Base: b, Start: 2, Step: 3, Count: 3 }); await build(doc);
  near(rep().measureShapeLinearProperties(shapeOf(doc, n)).length, 120, 1e-6);
});
item('Part', 'offset 3D', async () => { command('part.offset'); const doc = newDoc(); const b = add(doc, 'part.box'); const n = add(doc, 'part.offset', { Source: b, Value: 1, Join: 'Intersection' }); await build(doc); near(vol(doc, n), 1728, 1e-3); });
item('Part', 'offset 2D', async () => { command('part.offset2d'); const doc = newDoc(); const s = add(doc, 'part.regularPolygon', { Polygon: 4, Circumradius: Math.SQRT2 }); const f = add(doc, 'part.face', { Sources: [s] }); const n = add(doc, 'part.offset2d', { Source: f, Value: 1, Join: 'Intersection' }); await build(doc); near(area(doc, n), 16, 1e-4); });
item('Part', 'thickness', async () => {
  command('part.thickness'); const doc = newDoc(); const b = add(doc, 'part.box'); await build(doc);
  const top = `Face${shapeOf(doc, b).faces.findIndex((f) => f.center.z > 9.9) + 1}`;
  const n = add(doc, 'part.thickness', { Faces: { obj: b, subs: [top] }, Value: 1 }); await build(doc); assert.ok(vol(doc, n) > 300 && vol(doc, n) < 700); assert.ok(shapeOf(doc, n).faces.length > 6);
});
item('Part', 'projection on surface (type and command)', async () => { command('part.projectionOnSurface'); type('part.projectionOnSurface'); });
item('Part', 'colour per face', async () => {
  command('part.colorPerFace'); const doc = newDoc(); const b = add(doc, 'part.box'); await build(doc);
  const app = fakeApp(doc, [{ obj: b, sub: 'Face1' }]); app.answers.color = '#ff0000'; await COMMANDS.get('part.colorPerFace').run(app);
  assert.deepEqual(doc.get(b).view.FaceColors, { Face1: '#ff0000' });
  const tess = tessellate(shapeOf(doc, b)); const colors = faceColorArray(tess, doc.get(b).view.FaceColors, '#000000');
  assert.equal(colors.length, tess.mesh.vertices.length); assert.ok([...colors].some((v, i) => i % 3 === 0 && v === 1)); assert.ok(colors.includes(0));
});

// ── attachment modes (each one attaches a primitive to references of a box)
const ATTACH_REFS = {
  Translate: ['Vertex1'], ObjectXY: [], ObjectXZ: [], ObjectYZ: [], FlatFace: ['FaceTop'], TangentPlane: ['FaceTop', 'Vertex1'], NormalToEdge: ['Edge1'],
  FrenetNB: ['Edge1'], FrenetTN: ['Edge1'], FrenetTB: ['Edge1'], Concentric: ['CircleEdge'], SectionOfRevolution: ['CircleEdge'],
  ThreePointsPlane: ['Vertex1', 'Vertex2', 'Vertex3'], ThreePointsNormal: ['Vertex1', 'Vertex2', 'Vertex3'], InertialCS: [],
  OZX: ['Vertex1', 'Vertex2', 'Vertex3'], OZY: ['Vertex1', 'Vertex2', 'Vertex3'], OXY: ['Vertex1', 'Vertex2', 'Vertex3'], OXZ: ['Vertex1', 'Vertex2', 'Vertex3'], OYZ: ['Vertex1', 'Vertex2', 'Vertex3'], OYX: ['Vertex1', 'Vertex2', 'Vertex3'],
};
for (const mode of ATTACH_MODES.filter((m) => m !== 'Deactivated')) {
  item('Part', `attachment mode ${mode}`, async () => {
    option('part.box', 'MapMode', mode); option('sketch', 'MapMode', mode);
    const doc = newDoc();
    const base = add(doc, 'part.box', { Length: 20, Width: 20, Height: 20, Placement: { base: [5, 5, 5], axis: [0, 0, 1], angle: 0 } });
    const cyl = add(doc, 'part.cylinder', { Radius: 4, Height: 3 });
    await build(doc);
    const s = shapeOf(doc, mode === 'Concentric' || mode === 'SectionOfRevolution' ? cyl : base);
    const subs = ATTACH_REFS[mode].map((r) => (r === 'FaceTop' ? `Face${s.faces.findIndex((f) => f.center.z > 24.9) + 1}` : r === 'CircleEdge' ? `Edge${s.edges.findIndex((e) => e.geomType === 'CIRCLE') + 1}` : r));
    const n = add(doc, 'part.box', { Length: 1, Width: 1, Height: 1, MapMode: mode, Support: { obj: mode === 'Concentric' || mode === 'SectionOfRevolution' ? cyl : base, subs } });
    await build(doc);
    near(vol(doc, n), 1);
    const bb = doc.shapeInfo(n).BoundBox;
    // Attached somewhere other than the unattached spot (the world origin corner), except where the frame starts there.
    if (mode === 'FlatFace') near(bb.ZMin, 25);
    if (mode === 'InertialCS') assert.ok(Math.abs(bb.XMin + bb.XMax - 30) < 2.5);
    command('part.attachment');
  });
}
item('Part', 'measure linear', async () => {
  command('part.measureLinear'); const { doc, a } = await twoBoxes(); const c = add(doc, 'part.box', { Placement: { base: [0, 0, 15], axis: [0, 0, 1], angle: 0 } });
  const m = add(doc, 'part.measureLinear', { Ref1: { obj: a, subs: [] }, Ref2: { obj: c, subs: [] }, ShowDelta: true }); await build(doc);
  near(doc.results.get(m).measure.value, 5); assert.equal(doc.results.get(m).labels.length, 4);
});
item('Part', 'measure angular', async () => {
  command('part.measureAngular'); const doc = newDoc(); const b = add(doc, 'part.box'); const w = add(doc, 'part.wedge'); await build(doc);
  const m = add(doc, 'part.measureAngular', { Ref1: { obj: b, subs: ['Face1'] }, Ref2: { obj: b, subs: ['Face3'] } }); await build(doc); near(doc.results.get(m).measure.value, 90); void w;
});
item('Part', 'measure: clear all, toggle all, toggle delta', async () => {
  for (const id of ['part.measureClearAll', 'part.measureToggleAll', 'part.measureToggleDelta']) command(id);
  const { doc, a, b } = await twoBoxes(); const m = add(doc, 'part.measureLinear', { Ref1: { obj: a, subs: ['Vertex1'] }, Ref2: { obj: b, subs: ['Vertex1'] } }); await build(doc);
  const app = fakeApp(doc);
  await COMMANDS.get('part.measureToggleDelta').run(app); assert.equal(doc.get(m).props.ShowDelta, true);
  await COMMANDS.get('part.measureToggleAll').run(app); assert.equal(doc.get(m).view.Visibility, false);
  await COMMANDS.get('part.measureClearAll').run(app); assert.ok(!doc.get(m));
});
for (const id of ['part.simpleCopy', 'part.transformedCopy', 'part.elementCopy']) {
  item('Part', `copy: ${id}`, async () => {
    command(id); const doc = newDoc(); const b = add(doc, 'part.box', { Placement: { base: [3, 0, 0], axis: [0, 0, 1], angle: 0 } }); await build(doc);
    if (id === 'part.simpleCopy') { assert.equal(typeof COMMANDS.get(id).run, 'function'); return; }
    const app = fakeApp(doc, id === 'part.elementCopy' ? [{ obj: b, sub: 'Face1' }] : [b]);
    const out = await COMMANDS.get(id).run(app); const n = Array.isArray(out) ? out[0] : out;
    if (id === 'part.transformedCopy') { near(vol(doc, n), 1000); near(doc.shapeInfo(n).BoundBox.XMin, 3); } else near(area(doc, n), 100);
  });
}
item('Part', 'refine shape', async () => { command('part.refine'); const { doc, a, b } = await twoBoxes(); const f = add(doc, 'part.fuse', { Shapes: [a, b] }); const r = add(doc, 'part.refine', { Source: f }); await build(doc); assert.equal(shapeOf(doc, r).faces.length, 6); });
item('Part', 'convert to solid', async () => {
  command('part.convertToSolid'); const doc = newDoc(); const b = add(doc, 'part.box'); const sh = add(doc, 'part.shapeBuilder', { Mode: 'Shell', Inputs: [b] });
  const n = add(doc, 'part.convertToSolid', { Source: sh }); await build(doc); near(vol(doc, n), 1000);
});
item('Part', 'reverse shapes', async () => { command('part.reverse'); const doc = newDoc(); const b = add(doc, 'part.box'); const n = add(doc, 'part.reverse', { Source: b }); await build(doc); near(Math.abs(vol(doc, n)), 1000); });
item('Part', 'scale', async () => { command('part.scale'); const doc = newDoc(); const b = add(doc, 'part.box'); const n = add(doc, 'part.scale', { Base: b, Factor: 2 }); await build(doc); near(vol(doc, n), 8000); });
item('Part', 'shape from mesh', async () => {
  command('mesh.toShape'); const doc = newDoc(); const m = add(doc, 'mesh.cube'); const n = add(doc, 'mesh.shapeFromMesh', { Source: m }); await build(doc); assert.ok(vol(doc, n) > 0);
});
item('Part', 'points from shape', async () => { command('points.convert'); const doc = newDoc(); const b = add(doc, 'part.box'); const n = add(doc, 'points.fromShape', { Source: b, Mode: 'Vertices' }); await build(doc); assert.equal(doc.results.get(n).cloud?.length ?? doc.results.get(n).points?.length, 8); });
item('Part', 'import / export options (STEP, IGES, BREP)', async () => {
  command('part.exportOptions'); for (const f of ['step', 'iges', 'brep']) assert.ok(FORMATS.get(f)?.import && FORMATS.get(f)?.export, f);
  const app = fakeApp(newDoc()); app.answers.unit = 'in'; app.answers.merge = true; await COMMANDS.get('part.exportOptions').run(app);
  assert.equal(app.cfg.exportOptions.unit, 'in'); assert.equal(app.cfg.importOptions.merge, true);
});

// ═════════════════════════ Part Design

/** A sketch in the active body (a new body when there is none). */
function pdSketch(doc, draw, props = {}) {
  if (!activeBody(doc)) createBody(doc);
  const g = createSketchGeometry(); draw(g);
  const s = doc.addObject('sketch', { props: { MapMode: 'XY', ...props, Geometry: g } }); addToBody(doc, s.name); return s.name;
}
const lift = (z) => ({ AttachmentOffset: { base: [0, 0, z], axis: [0, 0, 1], angle: 0 } });
/** A 20 × 20 × 10 block padded in a new body. */
function pdBlock(doc) { createBody(doc); const s = pdSketch(doc, (g) => addRectangle(g, 0, 0, 20, 20)); return addFeature(doc, 'pd.pad', { Profile: s, Length: 10 }).name; }
const faceAt = (doc, n, pred) => { const i = shapeOf(doc, n).faces.findIndex((f) => pred(f.center)); assert.ok(i >= 0, 'face'); return `Face${i + 1}`; };
const pdItem = (name, ids, fn) => item('Part Design', name, async () => { for (const id of ids) command(id); await fn(); });

pdItem('body and active body', ['pd.body', 'pd.setActive'], async () => {
  const doc = newDoc(); const b = createBody(doc).name; assert.equal(activeBody(doc), b);
  const c = addFeature(doc, 'pd.additiveBox', { Length: 2, Width: 2, Height: 2 }).name; await build(doc);
  near(vol(doc, b), 8); assert.deepEqual(bodyFeatures(doc, b), [c]);
});

// ── pad and pocket in every mode
for (const mode of ['Length', 'TwoLengths', 'ThroughAll', 'UpToFirst', 'UpToLast', 'UpToFace', 'UpToShape']) {
  pdItem(`pad: ${mode}`, ['pd.pad'], async () => {
    option('pd.pad', 'Type', mode);
    const doc = newDoc(); const block = pdBlock(doc); await build(doc);
    const top = faceAt(doc, block, (c) => Math.abs(c.z - 10) < 1e-6);
    const high = ['UpToFirst', 'UpToLast', 'UpToFace', 'UpToShape'].includes(mode);
    const s = pdSketch(doc, (g) => addCircle(g, 5, 5, 2), lift(high ? 20 : 10));
    const extra = { Length: { Length: 5 }, TwoLengths: { Length: 5, Length2: 3 }, ThroughAll: {}, UpToFirst: { Reversed: true }, UpToLast: { Reversed: true }, UpToFace: { Reversed: true, UpToFace: { obj: block, subs: [top] } }, UpToShape: { Reversed: true, UpToShape: { obj: block, subs: [top] } } }[mode];
    const n = addFeature(doc, 'pd.pad', { Profile: s, Type: mode, ...extra }).name; await build(doc);
    if (mode === 'ThroughAll') assert.ok(vol(doc, n) > 4000 + 20 * PI); else near(vol(doc, n), 4000 + (high ? 40 : 20) * PI, 1e-5);
  });
}
for (const mode of ['Length', 'TwoLengths', 'ThroughAll', 'UpToFirst', 'UpToLast', 'UpToFace', 'UpToShape']) {
  pdItem(`pocket: ${mode}`, ['pd.pocket'], async () => {
    option('pd.pocket', 'Type', mode);
    const doc = newDoc(); const block = pdBlock(doc); await build(doc);
    const bottom = faceAt(doc, block, (c) => Math.abs(c.z) < 1e-6);
    const s = pdSketch(doc, (g) => addCircle(g, 10, 10, 3), lift(10));
    const extra = { Length: { Length: 4 }, TwoLengths: { Length: 4, Length2: 2 }, ThroughAll: {}, UpToFirst: {}, UpToLast: {}, UpToFace: { UpToFace: { obj: block, subs: [bottom] } }, UpToShape: { UpToShape: { obj: block, subs: [bottom] } } }[mode];
    const n = addFeature(doc, 'pd.pocket', { Profile: s, Type: mode, ...extra }).name; await build(doc);
    near(vol(doc, n), 4000 - (mode === 'Length' || mode === 'TwoLengths' ? 36 : 90) * PI, 1e-5);
  });
}

// ── revolution and groove in every mode
const REV_MODES = { Angle: [{ Angle: 360 }, 1], TwoAngles: [{ Angle: 90, Angle2: 90 }, 0.5], ThroughAll: [{}, 1], UpToFace: [{}, 0.25] };
for (const [mode, [props, part]] of Object.entries(REV_MODES)) {
  pdItem(`revolution: ${mode}`, ['pd.revolution'], async () => {
    option('pd.revolution', 'Type', mode);
    const doc = newDoc(); createBody(doc);
    const stop = mode === 'UpToFace' ? addFeature(doc, 'pd.datumPlane', { MapMode: 'YZ' }).name : null;
    const s = pdSketch(doc, (g) => addRectangle(g, 5, 0, 10, 10), { MapMode: 'XZ' });
    const n = addFeature(doc, 'pd.revolution', { Profile: s, ReferenceAxis: 'V_Axis', Type: mode, ...props, ...(stop ? { UpToFace: { obj: stop, subs: [] } } : {}) }).name;
    await build(doc);
    const v = vol(doc, n) / (PI * 75 * 10);
    if (mode === 'UpToFace') assert.ok(Math.abs(v - 0.25) < 1e-5 || Math.abs(v - 0.75) < 1e-5, String(v)); else near(v, part, 1e-5);
  });
  pdItem(`groove: ${mode}`, ['pd.groove'], async () => {
    option('pd.groove', 'Type', mode);
    const doc = newDoc(); createBody(doc);
    const disc = pdSketch(doc, (g) => addRectangle(g, 0, 0, 10, 10), { MapMode: 'XZ' });
    addFeature(doc, 'pd.revolution', { Profile: disc, ReferenceAxis: 'V_Axis', Angle: 360 });
    const stop = mode === 'UpToFace' ? addFeature(doc, 'pd.datumPlane', { MapMode: 'YZ' }).name : null;
    const s = pdSketch(doc, (g) => addRectangle(g, 8, 4, 10, 6), { MapMode: 'XZ' });
    const n = addFeature(doc, 'pd.groove', { Profile: s, ReferenceAxis: 'V_Axis', Type: mode, ...props, ...(stop ? { UpToFace: { obj: stop, subs: [] } } : {}) }).name;
    await build(doc);
    const removed = (PI * 1000 - vol(doc, n)) / (PI * 36 * 2);
    if (mode === 'UpToFace') assert.ok(Math.abs(removed - 0.25) < 1e-5 || Math.abs(removed - 0.75) < 1e-5, String(removed)); else near(removed, part, 1e-5);
  });
}

// ── loft, pipe, helix
pdItem('additive and subtractive loft', ['pd.additiveLoft', 'pd.subtractiveLoft'], async () => {
  const doc = newDoc(); const block = pdBlock(doc);
  const a = pdSketch(doc, (g) => addRectangle(g, 5, 5, 15, 15), lift(10)); const b = pdSketch(doc, (g) => addRectangle(g, 7, 7, 13, 13), lift(2));
  const n = addFeature(doc, 'pd.subtractiveLoft', { Profile: a, Sections: [b], Ruled: true }).name; await build(doc);
  near(vol(doc, n), 4000 - (8 / 3) * (100 + 36 + 60), 1e-6); void block;
  const c = pdSketch(doc, (g) => addRectangle(g, 0, 0, 20, 20), lift(10)); const d = pdSketch(doc, (g) => addRectangle(g, 5, 5, 15, 15), lift(15));
  const m = addFeature(doc, 'pd.additiveLoft', { Profile: c, Sections: [d], Ruled: true }).name; await build(doc);
  near(vol(doc, m), vol(doc, n) + (5 / 3) * (400 + 100 + 200), 1e-6);
});
/** A circle of radius 2 swept 10 up the Z axis (a straight spine in the XZ plane). */
function pipeDoc(props = {}, subtract = false) {
  const doc = newDoc(); createBody(doc);
  if (subtract) addFeature(doc, 'pd.additiveBox', { Length: 20, Width: 20, Height: 10, Placement: { base: [-10, -10, 0], axis: [0, 0, 1], angle: 0 } });
  const prof = pdSketch(doc, (g) => addCircle(g, 0, 0, 2));
  const spine = pdSketch(doc, (g) => addLine(g, 0, 0, 0, 10), { MapMode: 'XZ' });
  const extra = typeof props === 'function' ? props(doc) : props;
  const n = addFeature(doc, subtract ? 'pd.subtractivePipe' : 'pd.additivePipe', { Profile: prof, Spine: { obj: spine, subs: [] }, ...extra }).name;
  return { doc, n };
}
for (const mode of ['Standard', 'Fixed', 'Frenet', 'Auxiliary', 'Binormal']) {
  pdItem(`pipe mode ${mode}`, ['pd.additivePipe'], async () => {
    option('pd.additivePipe', 'Mode', mode);
    const { doc, n } = pipeDoc((d) => ({ Mode: mode, ...(mode === 'Auxiliary' ? { AuxiliarySpine: { obj: pdSketch(d, (g) => addLine(g, 5, 0, 5, 10), { MapMode: 'XZ' }), subs: [] } } : {}), ...(mode === 'Binormal' ? { Binormal: [1, 0, 0] } : {}) }));
    await build(doc); near(vol(doc, n), PI * 40, 1e-3);
  });
}
pdItem('pipe with a multisection profile change', ['pd.additivePipe'], async () => {
  option('pd.additivePipe', 'Transformation', 'Multisection');
  const { doc, n } = pipeDoc((d) => ({ Transformation: 'Multisection', Sections: [pdSketch(d, (g) => addCircle(g, 0, 0, 1), lift(10))] }));
  await build(doc); near(vol(doc, n), (PI * 10 * (4 + 2 + 1)) / 3, 1e-2);
});
pdItem('subtractive pipe', ['pd.subtractivePipe'], async () => { const { doc, n } = pipeDoc({}, true); await build(doc); near(vol(doc, n), 4000 - PI * 40, 1e-4); });
/** The planar end caps of a swept solid: { z, normal, long } (long: the direction of the cap's longest edge). */
function capsOf(shape) {
  return shape.faces.filter((f) => f.geomType === 'PLANE').map((f) => {
    const c = f.center; const nn = f.normalAt(c);
    const d = f.edges.map((e) => { const a = e.startPoint; const b = e.endPoint; return [b.x - a.x, b.y - a.y, b.z - a.z]; }).sort((p, q) => Math.hypot(...q) - Math.hypot(...p))[0];
    const l = Math.hypot(...d);
    return { z: c.z, normal: [nn.x, nn.y, nn.z], long: d.map((v) => v / l) };
  }).sort((a, b) => a.z - b.z);
}
/** |cos| of the angle between two directions (1: parallel either way). */
const along = (a, b) => Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.hypot(...a) / Math.hypot(...b);
/** A 4 × 1 rectangle on XY at the start (10, 0, 0) of a helix of radius 10, pitch 5 and 4¼ turns, swept along it. */
async function helicalPipe(props) {
  const doc = newDoc(); createBody(doc);
  const prof = pdSketch(doc, (g) => addRectangle(g, 8, -0.5, 12, 0.5));
  const helix = add(doc, 'part.helix', { Pitch: 5, Height: 21.25, Radius: 10 });
  const extra = typeof props === 'function' ? props(doc) : props;
  const n = addFeature(doc, 'pd.additivePipe', { Profile: prof, Spine: { obj: helix, subs: [] }, ...extra }).name;
  await build(doc);
  return { doc, n, caps: capsOf(shapeOf(doc, n)) };
}
pdItem('pipe fixed mode in a given frame keeps the profile orientation on a helix', ['pd.additivePipe'], async () => {
  for (const f of ['Profile frame', 'Custom frame', 'Reference frame']) option('pd.additivePipe', 'FixedFrame', f);
  const diag = [Math.SQRT1_2, Math.SQRT1_2, 0];
  // Given directions: the profile turned 45° in its plane, and still so after 4¼ turns.
  const a = await helicalPipe({ Mode: 'Fixed', FixedFrame: 'Custom frame', FixedNormal: [0, 0, 1], FixedXDirection: [1, 1, 0] });
  near(vol(a.doc, a.n), 4 * 1 * 21.25, 1e-6); assert.equal(a.caps.length, 2);
  for (const c of a.caps) { near(along(c.normal, [0, 0, 1]), 1, 1e-9); near(along(c.long, diag), 1, 1e-9); }
  // A reference frame (a datum plane turned 45° about Z) gives the same orientation.
  const b = await helicalPipe((d) => ({ Mode: 'Fixed', FixedFrame: 'Reference frame', FixedReference: { obj: addFeature(d, 'pd.datumPlane', { MapMode: 'XY', AttachmentOffset: { base: [0, 0, 0], axis: [0, 0, 1], angle: 45 } }).name, subs: [] } }));
  for (const c of b.caps) near(along(c.long, diag), 1, 1e-9);
  // The profile as drawn stays along X at both ends.
  const c0 = await helicalPipe({ Mode: 'Fixed' }); for (const c of c0.caps) near(along(c.long, [1, 0, 0]), 1, 1e-9);
});
pdItem('pipe Frenet mode turns the profile with the helix', ['pd.additivePipe'], async () => {
  const { doc, n, caps } = await helicalPipe({ Mode: 'Frenet' });
  near(vol(doc, n), 85, 1e-4);
  // After 4¼ turns the Frenet frame has turned 90° about Z: the long edge goes from X to Y.
  near(along(caps[0].long, [1, 0, 0]), 1, 1e-6); near(along(caps[1].long, [0, 1, 0]), 1, 1e-6);
});
pdItem('pipe auxiliary mode with and without curvilinear equivalence', ['pd.additivePipe'], async () => {
  // A straight path 10 long; the auxiliary helix (radius 5) turns a quarter over 20, twice the path's length.
  const run = async (curvilinear) => {
    const doc = newDoc(); createBody(doc);
    const prof = pdSketch(doc, (g) => addRectangle(g, -2, -0.5, 2, 0.5));
    const spine = pdSketch(doc, (g) => addLine(g, 0, 0, 0, 10), { MapMode: 'XZ' });
    const aux = add(doc, 'part.helix', { Pitch: 80, Height: 20, Radius: 5 });
    const n = addFeature(doc, 'pd.additivePipe', { Profile: prof, Spine: { obj: spine, subs: [] }, Mode: 'Auxiliary', AuxiliarySpine: { obj: aux, subs: [] }, AuxiliaryCurvilinear: curvilinear }).name;
    await build(doc);
    return { v: vol(doc, n), caps: capsOf(shapeOf(doc, n)) };
  };
  // Curvilinear: the path's end goes with the helix's end (0, 5, 20): the profile points there from (0, 0, 10).
  const cur = await run(true); near(along(cur.caps[0].long, [1, 0, 0]), 1, 1e-6); near(along(cur.caps[1].long, [0, 1, 2]), 1, 1e-3);
  // By plane: with the helix where it crosses each section plane (45° at z = 10); the sections stay flat.
  const flat = await run(false); near(along(flat.caps[1].long, [Math.SQRT1_2, Math.SQRT1_2, 0]), 1, 1e-3); near(flat.v, 40, 1e-3);
});
const HELIX = { 'pitch-height': { Pitch: 5, Height: 10 }, 'pitch-turns': { Pitch: 5, Turns: 2 }, 'height-turns': { Height: 10, Turns: 2 }, 'height-turns-growth': { Height: 10, Turns: 2, Growth: 1 } };
for (const [mode, props] of Object.entries(HELIX)) {
  pdItem(`helix mode ${mode}`, ['pd.additiveHelix'], async () => {
    option('pd.additiveHelix', 'Mode', mode);
    const doc = newDoc(); createBody(doc); const ring = pdSketch(doc, (g) => addCircle(g, 5, 0, 1), { MapMode: 'XZ' });
    const n = addFeature(doc, 'pd.additiveHelix', { Profile: ring, ReferenceAxis: 'V_Axis', Mode: mode, ...props }).name; await build(doc);
    if (mode === 'height-turns-growth') assert.ok(vol(doc, n) > PI * 2 * PI * 5 * 2 * 1.05); else near(vol(doc, n), PI * 2 * PI * 5 * 2, 1e-2);
    near(doc.shapeInfo(n).BoundBox.ZMax, 11, 1e-3);
  });
}
pdItem('subtractive and left-handed helix', ['pd.subtractiveHelix'], async () => {
  const doc = newDoc(); createBody(doc);
  addFeature(doc, 'pd.additiveCylinder', { Radius: 6, Height: 12 });
  const ring = pdSketch(doc, (g) => addCircle(g, 6, 1, 0.5), { MapMode: 'XZ' });
  const n = addFeature(doc, 'pd.subtractiveHelix', { Profile: ring, ReferenceAxis: 'V_Axis', Pitch: 3, Height: 3, LeftHanded: true }).name; await build(doc);
  assert.ok(vol(doc, n) < PI * 36 * 12 - 1);
});

// ── primitives
for (const [kind] of PRIMITIVES) {
  pdItem(`primitive ${kind} (additive and subtractive)`, [`pd.additive${kind}`, `pd.subtractive${kind}`], async () => {
    const d = newDoc(); createBody(d);
    const base = addFeature(d, 'pd.additiveBox', { Length: 30, Width: 30, Height: 30, Placement: { base: [-15, -15, -15], axis: [0, 0, 1], angle: 0 } }).name;
    const a = addFeature(d, `pd.additive${kind}`, { Placement: { base: [20, 0, 0], axis: [0, 0, 1], angle: 0 } }).name;
    const s = addFeature(d, `pd.subtractive${kind}`).name;
    await build(d); assert.ok(vol(d, a) > vol(d, base)); assert.ok(vol(d, s) < vol(d, a));
  });
}

// ── hole
/** A hole at the middle of the 20 × 20 × 10 block, from its top. */
async function holeDoc(props) {
  const doc = newDoc(); pdBlock(doc);
  const s = pdSketch(doc, (g) => addCircle(g, 10, 10, 1), lift(10));
  const n = addFeature(doc, 'pd.hole', { Profile: s, Diameter: 6, DepthType: 'Dimension', Depth: 6, DrillPoint: 'Flat', ...props }).name;
  await build(doc);
  return { doc, n, removed: 4000 - vol(doc, n), threads: doc.results.get(n).threads ?? [] };
}
for (const type of THREAD_TYPES.filter((t) => t !== 'None')) {
  pdItem(`hole thread standard ${type}`, ['pd.hole'], async () => {
    option('pd.hole', 'ThreadType', type);
    const size = sizesOf(type)[Math.min(3, sizesOf(type).length - 1)];
    const { threads, removed } = await holeDoc({ Threaded: true, ThreadType: type, ThreadSize: size });
    const t = threadOf(type, size);
    assert.equal(threads.length, 1); near(threads[0].major, t.major); near(threads[0].pitch, t.pitch);
    if (t.taper) assert.ok(removed < PI * (t.minor / 2) ** 2 * 6, 'the pipe thread tapers'); else near(removed, PI * (t.minor / 2) ** 2 * 6, 1e-5);
  });
}
pdItem('hole clearance fits (close, standard, wide)', ['pd.hole'], async () => {
  const d = ['Close', 'Standard', 'Wide'].map((fit) => holeSpec({ Threaded: false, ThreadType: 'ISOMetricProfile', ThreadSize: 'M6', ThreadFit: fit, Diameter: 1 }).diameter);
  assert.ok(d[0] > 6 && d[0] < d[1] && d[1] < d[2], String(d));
  const { removed } = await holeDoc({ ThreadType: 'ISOMetricProfile', ThreadSize: 'M6', ThreadFit: 'Standard' }); near(removed, PI * (d[1] / 2) ** 2 * 6, 1e-5);
});
for (const [cut, extra, want] of [
  ['Counterbore', { HoleCutDiameter: 10, HoleCutDepth: 3 }, PI * 25 * 3 + PI * 9 * 3],
  ['Countersink', { HoleCutDiameter: 10, CountersinkAngle: 90 }, (PI * 2 / 3) * (25 + 9 + 15) + PI * 9 * 4],
  ['Counterdrill', { HoleCutDiameter: 10, HoleCutDepth: 3, CountersinkAngle: 90 }, null],
]) {
  pdItem(`hole head cut ${cut}`, ['pd.hole'], async () => {
    option('pd.hole', 'HoleCutType', cut); const { removed } = await holeDoc({ HoleCutType: cut, ...extra });
    if (want != null) near(removed, want, 1e-5); else assert.ok(removed > PI * 25 * 3 + PI * 9 * 3 && removed < PI * 25 * 3 + PI * 9 * 3 + PI * 25 * 2, String(removed));
  });
}
for (const preset of ['ISO 4762', 'ISO 7380', 'ISO 10642', 'ISO 2009', 'ASME B18.3.1A']) {
  pdItem(`hole screw head preset ${preset}`, ['pd.hole'], async () => {
    option('pd.hole', 'HoleCutType', preset);
    const size = preset.startsWith('ASME') ? '1/4-20' : 'M6';
    const type = preset.startsWith('ASME') ? 'UNC' : 'ISOMetricProfile';
    const head = headCutOf(preset, size); assert.ok(head && head.diameter > 6, preset);
    const { props } = holeSpec({ HoleCutType: preset, ThreadSize: size }); assert.equal(props.HoleCutType, head.kind);
    const { removed } = await holeDoc({ HoleCutType: preset, ThreadType: type, ThreadSize: size });
    assert.ok(removed > PI * (clearanceOf(type, size, 'Standard') / 2) ** 2 * 6);
  });
}
pdItem('hole drill point angled, depth to the shoulder or the tip', ['pd.hole'], async () => {
  const flat = (await holeDoc({})).removed; const point = (await holeDoc({ DrillPoint: 'Angled', DrillPointAngle: 118 })).removed;
  const tip = 3 / Math.tan((59 * PI) / 180);
  near(point, flat + (PI * 9 * tip) / 3, 1e-5);
  const forDepth = (await holeDoc({ DrillPoint: 'Angled', DrillPointAngle: 118, DrillForDepth: true })).removed;
  assert.ok(Math.abs(forDepth - point) > 1e-3, 'drill for depth changes the depth');
});
pdItem('hole taper', ['pd.hole'], async () => { const { removed } = await holeDoc({ Tapered: true, TaperedAngle: 80 }); assert.ok(removed < PI * 9 * 6 && removed > 0); });
for (const depthType of ['Hole depth', 'Dimension', 'Tapped (DIN 76)']) {
  pdItem(`hole thread depth: ${depthType}`, ['pd.hole'], async () => {
    option('pd.hole', 'ThreadDepthType', depthType);
    const { threads } = await holeDoc({ Threaded: true, ThreadType: 'ISOMetricProfile', ThreadSize: 'M6', ThreadDepthType: depthType, ThreadDepth: 4 });
    near(threads[0].depth, { 'Hole depth': 6, Dimension: 4, 'Tapped (DIN 76)': 6 - 3 * 1 }[depthType]);
  });
}
pdItem('hole left-hand thread', ['pd.hole'], async () => {
  option('pd.hole', 'ThreadDirection', 'Left');
  const { threads } = await holeDoc({ Threaded: true, ThreadType: 'ISOMetricProfile', ThreadSize: 'M6', ThreadDirection: 'Left' }); assert.equal(threads[0].leftHanded, true);
});
pdItem('hole modelled thread', ['pd.hole'], async () => {
  const cosmetic = await holeDoc({ Threaded: true, ThreadType: 'ISOMetricProfile', ThreadSize: 'M6', Depth: 2 });
  const real = await holeDoc({ Threaded: true, ThreadType: 'ISOMetricProfile', ThreadSize: 'M6', Depth: 2, ModelThread: true });
  assert.equal(real.threads[0].modeled, true); assert.ok(real.removed > cosmetic.removed + 1e-3, `${real.removed} > ${cosmetic.removed}`);
});

// ── dress-up
pdItem('fillet and chamfer', ['pd.fillet', 'pd.chamfer'], async () => {
  const doc = newDoc(); const block = pdBlock(doc); await build(doc);
  const s = shapeOf(doc, block); const e = `Edge${s.edges.findIndex((x) => [x.startPoint, x.endPoint].every((p) => Math.abs(p.x - 20) < 1e-6 && Math.abs(p.y - 20) < 1e-6)) + 1}`;
  const f = addFeature(doc, 'pd.fillet', { Base: { obj: block, subs: [e] }, Radius: 2 }).name; await build(doc);
  near(vol(doc, f), 4000 - (4 - PI) * 10, 1e-5);
  const s2 = shapeOf(doc, f); const e2 = `Edge${s2.edges.findIndex((x) => [x.startPoint, x.endPoint].every((p) => Math.abs(p.x) < 1e-6 && Math.abs(p.y) < 1e-6)) + 1}`;
  const c = addFeature(doc, 'pd.chamfer', { Base: { obj: f, subs: [e2] }, Size: 2 }).name; await build(doc);
  near(vol(doc, c), vol(doc, f) - 20, 1e-5);
});
pdItem('draft', ['pd.draft'], async () => {
  const doc = newDoc(); createBody(doc); const cube = addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10 }).name; await build(doc);
  const sides = shapeOf(doc, cube).faces.map((f, i) => [f, i]).filter(([f]) => Math.abs(f.normalAt(f.center).z) < 0.5).map(([, i]) => `Face${i + 1}`);
  const d = addFeature(doc, 'pd.draft', { Base: { obj: cube, subs: sides }, Angle: 5 }).name; await build(doc);
  const a = 10 - 2 * 10 * Math.tan((5 * PI) / 180); near(vol(doc, d), (10 / 3) * (100 + a * a + 10 * a), 1e-6);
});
pdItem('thickness', ['pd.thickness'], async () => {
  const doc = newDoc(); createBody(doc); const cube = addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10 }).name; await build(doc);
  const top = faceAt(doc, cube, (c) => Math.abs(c.z - 10) < 1e-6);
  const t = addFeature(doc, 'pd.thickness', { Base: { obj: cube, subs: [top] }, Value: 1, Join: 'Intersection' }).name; await build(doc);
  near(vol(doc, t), 1000 - 8 * 8 * 9, 1e-6);
});

// ── patterns
async function bossDoc() {
  const doc = newDoc(); createBody(doc); const s0 = pdSketch(doc, (g) => addRectangle(g, -30, -30, 30, 30)); addFeature(doc, 'pd.pad', { Profile: s0, Length: 5 });
  const s = pdSketch(doc, (g) => addCircle(g, 10, 0, 2), lift(5)); const boss = addFeature(doc, 'pd.pad', { Profile: s, Length: 5 }).name;
  return { doc, boss, base: 3600 * 5, tool: PI * 4 * 5 };
}
pdItem('mirrored', ['pd.mirrored'], async () => { const { doc, boss, base, tool } = await bossDoc(); const n = addFeature(doc, 'pd.mirrored', { Originals: [boss], MirrorPlane: 'YZ' }).name; await build(doc); near(vol(doc, n), base + 2 * tool, 1e-5); });
pdItem('linear pattern', ['pd.linearPattern'], async () => { const { doc, boss, base, tool } = await bossDoc(); const n = addFeature(doc, 'pd.linearPattern', { Originals: [boss], Direction: 'Y', Length: 20, Occurrences: 3 }).name; await build(doc); near(vol(doc, n), base + 3 * tool, 1e-5); });
for (const mode of ['OverallAngle', 'Offset']) {
  pdItem(`polar pattern: ${mode}`, ['pd.polarPattern'], async () => {
    option('pd.polarPattern', 'Mode', mode);
    const { doc, boss, base, tool } = await bossDoc();
    const n = addFeature(doc, 'pd.polarPattern', { Originals: [boss], Axis: 'Z', Mode: mode, Angle: 180, OffsetAngle: 90, Occurrences: 3 }).name; await build(doc);
    near(vol(doc, n), base + 3 * tool, 1e-5);
    // Overall angle 180 over 3: 0, 90, 180; offset 90: 0, 90, 180 as well, the last at (−10, 0).
    near(doc.shapeInfo(n).BoundBox.XMin, -30);
  });
}
pdItem('multi-transform', ['pd.multiTransform'], async () => {
  const { doc, boss, base, tool } = await bossDoc();
  const n = addFeature(doc, 'pd.multiTransform', { Originals: [boss], Transformations: [{ type: 'linear', direction: 'Y', length: 10, occurrences: 2 }, { type: 'mirror', plane: 'YZ' }] }).name; await build(doc);
  near(vol(doc, n), base + 4 * tool, 1e-5); assert.equal(doc.results.get(n).occurrences, 4);
});

// ── datums, binders, clone
pdItem('datum plane, line, point and local coordinate system', ['pd.datumPlane', 'pd.datumLine', 'pd.datumPoint', 'pd.localCS'], async () => {
  const doc = newDoc(); createBody(doc);
  const plane = addFeature(doc, 'pd.datumPlane', { MapMode: 'XY', AttachmentOffset: { base: [0, 0, 15], axis: [0, 0, 1], angle: 0 } }).name;
  const s = pdSketch(doc, (g) => addCircle(g, 0, 0, 2), { MapMode: 'FlatFace', Support: { obj: plane, subs: ['Face1'] } });
  const pad = addFeature(doc, 'pd.pad', { Profile: s, Length: 5 }).name;
  const line = addFeature(doc, 'pd.datumLine', { MapMode: 'X' }).name; const pt = addFeature(doc, 'pd.datumPoint', { MapMode: 'Center', Support: [{ obj: pad, subs: [] }] }).name;
  const cs = addFeature(doc, 'pd.localCS', { MapMode: 'XZ' }).name; await build(doc);
  near(doc.shapeInfo(pad).BoundBox.ZMin, 15); assert.deepEqual(doc.results.get(line).axis.dir.map((v) => Math.round(v)), [1, 0, 0]);
  near(doc.results.get(pt).points[0][2], 17.5); near(doc.results.get(cs).frame.normal[1], -1);
});
pdItem('shape binder and sub-shape binder', ['pd.shapeBinder', 'pd.subShapeBinder'], async () => {
  const doc = newDoc(); const a = pdBlock(doc); await build(doc);
  createBody(doc);
  const top = faceAt(doc, a, (c) => Math.abs(c.z - 10) < 1e-6);
  const whole = addFeature(doc, 'pd.shapeBinder', { Support: [{ obj: a, subs: [] }] }).name;
  const app = fakeApp(doc, [{ obj: a, sub: top }]); const sub = await COMMANDS.get('pd.subShapeBinder').run(app); await build(doc);
  near(vol(doc, whole), 4000); near(area(doc, sub), 400); near(doc.results.get(sub).normal[2], 1);
  // A sketch can sit on the bound face.
  const s = pdSketch(doc, (g) => addCircle(g, 5, 5, 1), { MapMode: 'FlatFace', Support: { obj: sub, subs: ['Face1'] } }); await build(doc);
  near(doc.results.get(s).frame.origin[2], 10);
});
pdItem('sub-shape binder: synchronized, frozen, detached and refresh', ['pd.subShapeBinder', 'pd.binderRefresh'], async () => {
  for (const m of ['Synchronized', 'Frozen', 'Detached']) option('pd.subShapeBinder', 'BindMode', m);
  const doc = newDoc(); const box = add(doc, 'part.box'); await build(doc);
  createBody(doc);
  const bind = (mode) => addFeature(doc, 'pd.subShapeBinder', { Support: [{ obj: box, subs: [] }], BindMode: mode }).name;
  const sync = bind('Synchronized'); const frozen = bind('Frozen'); const detached = bind('Detached');
  await build(doc);
  for (const n of [sync, frozen, detached]) near(vol(doc, n), 1000);
  assert.equal(doc.get(detached).props.Support.length, 0, 'detaching drops the links');
  // The source changes: only the synchronized binder follows.
  doc.setProp(box, 'Length', 20); await build(doc);
  near(vol(doc, sync), 2000); near(vol(doc, frozen), 1000); near(vol(doc, detached), 1000);
  // Refresh copies the source into the frozen binder again; the detached one has nothing to refresh.
  const done = await COMMANDS.get('pd.binderRefresh').run(fakeApp(doc, [frozen, detached])); await build(doc);
  assert.deepEqual(done, [frozen]); near(vol(doc, frozen), 2000); near(vol(doc, detached), 1000);
  // Frozen again keeps that copy; back to synchronized follows the source.
  doc.setProp(box, 'Length', 30); await build(doc); near(vol(doc, frozen), 2000);
  doc.setProp(frozen, 'BindMode', 'Synchronized'); await build(doc); near(vol(doc, frozen), 3000);
});
pdItem('sub-shape binder: relative, absolute and trace support placement', ['pd.subShapeBinder'], async () => {
  // A 10³ box turned 90° about Z and lifted 50: it spans x −10…0, y 0…10, z 50…60.
  const doc = newDoc(); const box = add(doc, 'part.box', { Placement: { base: [0, 0, 50], axis: [0, 0, 1], angle: 90 } }); await build(doc);
  createBody(doc);
  const bind = (p) => addFeature(doc, 'pd.subShapeBinder', { Support: [{ obj: box, subs: [] }], ...p }).name;
  const shift = { base: [10, 0, 0], axis: [0, 0, 1], angle: 0 };
  const rel = bind({}); const abs = bind({ Relative: false }); const off = bind({ Offset: shift }); const trace = bind({ Offset: shift, TraceSupport: true });
  await build(doc);
  const min = (n) => { const b = doc.shapeInfo(n).BoundBox; return [b.XMin, b.YMin, b.ZMin]; };
  const same = (a, b) => a.forEach((v, i) => near(v, b[i], 1e-6));
  same(min(rel), [-10, 0, 50]); // where the source is
  same(min(abs), [0, 0, 0]); // the source's own coordinates
  same(min(off), [0, 0, 50]); // offset along world X
  same(min(trace), [-10, 10, 50]); // offset along the source's X (world Y after the turn)
  // Moving the source moves the relative binder, not the absolute one.
  doc.setProp(box, 'Placement', { base: [0, 0, 80], axis: [0, 0, 1], angle: 90 }); await build(doc);
  near(min(rel)[2], 80); near(min(abs)[2], 0);
});
pdItem('clone', ['pd.clone'], async () => {
  const doc = newDoc(); const a = createBody(doc).name; addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10 });
  const clone = doc.addObject('pd.clone', { props: { Source: a, Placement: { base: [0, 0, 50], axis: [0, 0, 1], angle: 0 } } }).name; await build(doc);
  near(vol(doc, clone), 1000); near(doc.shapeInfo(clone).BoundBox.ZMin, 50);
});
pdItem('body boolean (fuse, cut, common)', ['pd.boolean'], async () => {
  for (const [t, v] of [['Fuse', 1500], ['Cut', 500], ['Common', 500]]) {
    const doc = newDoc(); const a = createBody(doc).name; addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10 });
    const b = createBody(doc).name; addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10, Placement: { base: [5, 0, 0], axis: [0, 0, 1], angle: 0 } });
    doc.meta.activeBody = a; const n = addFeature(doc, 'pd.boolean', { Type: t, Bodies: [b] }).name; await build(doc); near(vol(doc, n), v);
  }
});

// ── machine elements
pdItem('involute gear (external and internal)', ['pd.involuteGear'], async () => {
  const g = involuteGearPoints({ teeth: 20, module: 2 });
  near(g.pitchRadius, 20); near(g.baseRadius, 20 * Math.cos((20 * PI) / 180)); near(g.tipRadius, 22); near(g.rootRadius, 17.5);
  const doc = newDoc(); createBody(doc); const app = fakeApp(doc); const n = await COMMANDS.get('pd.involuteGear').run(app);
  doc.setProp(n, 'NumberOfTeeth', 20); doc.setProp(n, 'Modules', 2); await build(doc);
  const a = area(doc, n); assert.ok(a > PI * 17.5 ** 2 && a < PI * 22 ** 2, String(a));
  // About half of the ring between the root and tip circles is tooth.
  const frac = (a - PI * 17.5 ** 2) / (PI * (22 ** 2 - 17.5 ** 2)); assert.ok(frac > 0.35 && frac < 0.65, String(frac));
  const pad = addFeature(doc, 'pd.pad', { Profile: n, Length: 5 }).name; await build(doc); near(vol(doc, pad), a * 5, 1e-6);
  doc.setProp(n, 'ExternalGear', false); await build(doc); assert.ok(area(doc, n) > 0);
});
pdItem('sprocket', ['pd.sprocket'], async () => {
  const s = sprocketSize(20, 12.7, 7.92); near(s.pitchDiameter, 12.7 / Math.sin(PI / 20));
  const doc = newDoc(); createBody(doc); const n = await COMMANDS.get('pd.sprocket').run(fakeApp(doc)); await build(doc);
  const r = doc.results.get(n).sprocket; assert.equal(r.teeth, 20); near(r.pitch, 12.7);
  assert.ok(area(doc, n) < PI * (r.outsideDiameter / 2) ** 2 && area(doc, n) > PI * (r.pitchDiameter / 2 - r.seatRadius) ** 2);
});
pdItem('involute gear root fillet: continuous flank and root diameter with profile shift', ['pd.involuteGear'], async () => {
  for (const x of [-0.2, 0, 0.3, 0.6]) {
    for (const z of [20, 40]) {
      const m = 2; const g = involuteGearPoints({ teeth: z, module: m, shift: x });
      const rmin = Math.min(...g.points.map((p) => Math.hypot(p[0], p[1])));
      near(2 * rmin, m * (z - 2.5) + 2 * x * m, 1e-3 / (m * z)); near(2 * g.rootRadius, m * (z - 2.5) + 2 * x * m, 1e-9);
      near(g.rootFilletRadius, 0.38 * m, 1e-12);
      // G1 where the fillet meets the involute: the same point and the same tangent.
      const f = gearFlank({ teeth: z, module: m, shift: x });
      // Undercut exactly when the rack's straight flank reaches below the interference point (z = 20, x = −0.2).
      const alpha = (20 * PI) / 180; const deep = 1.25 * m - 0.38 * m * (1 - Math.sin(alpha)) - x * m;
      assert.equal(f.undercut, deep > ((m * z) / 2) * Math.sin(alpha) ** 2, `z ${z} x ${x}`);
      if (f.undercut) continue;
      const xy = (R, b) => [R * Math.cos(-b), R * Math.sin(-b)];
      const pf = f.filletAt(f.joinTheta); const pi = xy(f.formRadius, f.involuteBeta(f.formRadius));
      const a = xy(pf.R, pf.beta); near(Math.hypot(a[0] - pi[0], a[1] - pi[1]), 0, 1e-9);
      const h = 1e-6; const f1 = f.filletAt(f.joinTheta - h); const tf = [a[0] - xy(f1.R, f1.beta)[0], a[1] - xy(f1.R, f1.beta)[1]];
      const i1 = xy(f.formRadius + h, f.involuteBeta(f.formRadius + h)); const ti = [i1[0] - pi[0], i1[1] - pi[1]];
      const sin = Math.abs(tf[0] * ti[1] - tf[1] * ti[0]) / Math.hypot(...tf) / Math.hypot(...ti);
      assert.ok(sin < 1e-4, `tangents differ by ${sin}`);
      // The fillet leaves the root circle tangentially (its first point is on the root circle, square to the radius).
      const r0 = f.filletAt(-PI / 2); near(r0.R, g.rootRadius, 1e-9); const r1 = f.filletAt(-PI / 2 + 1e-4); assert.ok(r1.R - r0.R < 1e-6 * m, 'tangent to the root circle');
    }
  }
  // Few teeth: the fillet undercuts the involute, the flank still closes (C0) and the root keeps its diameter.
  const u = gearFlank({ teeth: 8, module: 2 }); assert.equal(u.undercut, true);
  const pu = u.filletAt(u.joinTheta); near(pu.beta, u.involuteBeta(pu.R), 1e-9);
  const g8 = involuteGearPoints({ teeth: 8, module: 2 }); near(2 * Math.min(...g8.points.map((p) => Math.hypot(p[0], p[1]))), 2 * (8 - 2.5), 1e-6);
  // A profile shift of 0.6 avoids it; the gear object warns about the undercut.
  assert.equal(gearFlank({ teeth: 8, module: 2, shift: 0.6 }).undercut, false);
  const doc = newDoc(); createBody(doc); const n = addFeature(doc, 'pd.involuteGear', { NumberOfTeeth: 8, Modules: 2 }).name; await build(doc);
  assert.ok(doc.results.get(n).warnings?.length, 'undercut warning'); assert.ok(area(doc, n) > 0);
  near(doc.results.get(n).gear.rootDiameter, 11);
});
pdItem('involute gear head fillet and internal gear fillets', ['pd.involuteGear'], async () => {
  const m = 2; const z = 30;
  const f = gearFlank({ teeth: z, module: m, headFillet: 0.25 });
  assert.ok(f.head, 'a head fillet'); near(f.headFilletRadius, 0.5);
  // The arc is tangent to the tip circle (its centre at ra − ρ) and to the involute (centre ρ from the flank point).
  const c = f.head.centre; near(Math.hypot(...c), f.tipRadius - 0.5, 1e-9);
  const p = [f.head.R * Math.cos(-f.involuteBeta(f.head.R)), f.head.R * Math.sin(-f.involuteBeta(f.head.R))]; near(Math.hypot(c[0] - p[0], c[1] - p[1]), 0.5, 1e-6);
  const g0 = involuteGearPoints({ teeth: z, module: m }); const g1 = involuteGearPoints({ teeth: z, module: m, headFillet: 0.25 });
  near(Math.max(...g1.points.map((q) => Math.hypot(q[0], q[1]))), f.tipRadius, 1e-9);
  assert.ok(polygonArea(g1.points) < polygonArea(g0.points), 'rounding the tips takes material away');
  // Internal gear: the ring's root and head fillets come from the same parameters.
  const doc = newDoc(); createBody(doc);
  const ring = addFeature(doc, 'pd.involuteGear', { NumberOfTeeth: z, Modules: m, ExternalGear: false, HeadFilletCoefficient: 0.2 }).name; await build(doc);
  const sharp = addFeature(doc, 'pd.involuteGear', { NumberOfTeeth: z, Modules: m, ExternalGear: false, RootFilletCoefficient: 0, HeadFilletCoefficient: 0 }).name; await build(doc);
  assert.ok(area(doc, ring) > 0 && Math.abs(area(doc, ring) - area(doc, sharp)) > 1e-3, 'the fillets change the ring');
  // The ring's root circle is the cutter gear's tip circle: d + 2·1.25 m.
  near(doc.results.get(ring).gear.tipDiameter, m * z + 2 * 1.25 * m);
});
pdItem('sprocket: ANSI chain table and tooth form', ['pd.sprocket'], async () => {
  // The ANSI B29.1 sizes (pitch, roller in inches).
  for (const [k, p, r] of [['ANSI 40', 0.5, 0.312], ['ANSI 60', 0.75, 0.469], ['ANSI 80', 1, 0.625], ['ANSI 160', 2, 1.125], ['ANSI 240', 3, 1.875]]) { near(CHAINS[k][0], p * 25.4); near(CHAINS[k][1], r * 25.4); option('pd.sprocket', 'SprocketReference', k); }
  option('pd.sprocket', 'SprocketReference', 'Custom');
  for (const N of [9, 20, 60]) {
    const P = 12.7; const Dr = 7.9248; const s = sprocketSize(N, P, Dr);
    near(s.seatRadius, 0.5025 * Dr + 0.0015 * 25.4); near(s.workingRadius, 1.3025 * Dr + 0.0015 * 25.4);
    const t = sprocketToothSpace(N, P, Dr);
    // The straight line yz is tangent to the working curve at y and ends on the topping curve (radius F about b).
    near(Math.hypot(t.z[0] - t.b[0], t.z[1] - t.b[1]), s.toppingRadius, 1e-9);
    near(Math.hypot(t.x[0] - t.c[0], t.x[1] - t.c[1]), s.workingRadius, 1e-9); near(Math.hypot(t.x[0] - t.a[0], t.x[1] - t.a[1]), s.seatRadius, 1e-9);
    // The seat bottom is R below the pitch circle, the tips are turned to P(0.6 + cot(180°/N)), and the space spans one pitch angle.
    const radii = t.points.map((q) => Math.hypot(...q));
    near(Math.min(...radii), s.pitchDiameter / 2 - s.seatRadius, 1e-9); near(Math.max(...radii), s.outsideDiameter / 2, 1e-9);
    const ang = (q) => Math.atan2(q[1], q[0]);
    near(ang(t.points.at(-1)) - ang(t.points[0]), (2 * PI) / N, 1e-9);
  }
  const doc = newDoc(); createBody(doc); const n = await COMMANDS.get('pd.sprocket').run(fakeApp(doc));
  doc.setProp(n, 'SprocketReference', 'ANSI 80'); await build(doc);
  near(doc.get(n).props.Pitch, 25.4); near(doc.get(n).props.RollerDiameter, 0.625 * 25.4);
  doc.setProp(n, 'SprocketReference', 'Custom'); doc.setProp(n, 'Pitch', 20); doc.setProp(n, 'RollerDiameter', 12); await build(doc);
  near(doc.results.get(n).sprocket.pitch, 20); near(doc.results.get(n).sprocket.pitchDiameter, 20 / Math.sin(PI / 20));
});
pdItem('shaft wizard: hollow sections, supports, loads, bending moment and deflection charts', ['pd.shaft', 'pd.shaftCharts'], async () => {
  assert.deepEqual(shaftSegments('20x10/4'), [{ length: 20, diameter: 10, inner: 4 }]);
  assert.deepEqual(shaftLoads('35:1000, 50:-200'), [{ at: 35, force: 1000 }, { at: 50, force: -200 }]);
  // A simply supported round bar, load in the middle: M = FL/4, deflection FL³/48EI.
  const E = 210000; const I = (PI * 20 ** 4) / 64;
  const a = shaftAnalysis([{ length: 100, diameter: 20 }], { supports: [0, 100], loads: [{ at: 50, force: 1000 }], E });
  near(a.maxMoment, 25000, 1e-9); near(a.maxDeflection, -(1000 * 100 ** 3) / (48 * E * I), 1e-9); near(a.maxStress, (25000 * 10) / I, 1e-9);
  near(a.reactions[0].force, 500); near(a.reactions[1].force, 500);
  // A cantilever with an end load: deflection FL³/3EI, moment FL at the wall.
  const c = shaftAnalysis([{ length: 100, diameter: 20 }], { supportType: 'Cantilever', loads: [{ at: 100, force: 1000 }], E });
  near(c.maxDeflection, -(1000 * 100 ** 3) / (3 * E * I), 1e-9); near(Math.abs(c.maxMoment), 1e5, 1e-9);
  // Steps: a thicker middle stiffens the shaft.
  const st = shaftAnalysis([{ length: 25, diameter: 20 }, { length: 50, diameter: 30 }, { length: 25, diameter: 20 }], { supports: [0, 100], loads: [{ at: 50, force: 1000 }], E });
  assert.ok(Math.abs(st.maxDeflection) < Math.abs(a.maxDeflection)); near(st.maxMoment, 25000, 1e-9);
  // The feature: a hollow end section, the analysis in its result and the charts.
  const doc = newDoc(); createBody(doc);
  const n = addFeature(doc, 'pd.shaft', { Segments: '20x10, 30x16, 15x12/4', Supports: '5, 60', Loads: '35:1000' }).name; await build(doc);
  near(vol(doc, n), PI * (25 * 20 + 64 * 30 + 36 * 15 - 4 * 15), 1e-6);
  const r = doc.results.get(n).shaft; assert.ok(r && r.maxMoment > 0 && r.maxDeflection < 0);
  near(r.reactions[0].force + r.reactions[1].force, 1000, 1e-9);
  const charts = await COMMANDS.get('pd.shaftCharts').run(fakeApp(doc, [n])); await build(doc);
  for (const k of ['shear', 'moment', 'deflection']) assert.equal(doc.get(charts[k]).type, 'plot.chart');
  const series = doc.get(doc.get(charts.moment).props.Series[0]).props; near(Math.max(...series.YValues), r.maxMoment, 1e-9);
  assert.ok(chartSvgOf(doc, charts.deflection).startsWith('<svg'));
});
pdItem('shaft design wizard', ['pd.shaft'], async () => {
  assert.deepEqual(shaftSegments('20x10, 30x16'), [{ length: 20, diameter: 10 }, { length: 30, diameter: 16 }]);
  const doc = newDoc(); createBody(doc); const n = await COMMANDS.get('pd.shaft').run(fakeApp(doc)); await build(doc);
  near(vol(doc, n), PI * (25 * 20 + 64 * 30 + 36 * 15), 1e-6); near(doc.shapeInfo(n).BoundBox.ZMax, 65);
});

// ── body tools
pdItem('set tip and insert before', ['pd.setTip', 'pd.insertBefore'], async () => {
  const doc = newDoc(); const first = pdBlock(doc); const s = pdSketch(doc, (g) => addCircle(g, 10, 10, 3), lift(10));
  const second = addFeature(doc, 'pd.pocket', { Profile: s, Type: 'ThroughAll' }).name; await build(doc);
  const body = activeBody(doc);
  await COMMANDS.get('pd.insertBefore').run(fakeApp(doc, [second])); assert.equal(doc.get(body).props.Tip, first); near(vol(doc, body), 4000);
  const mid = addFeature(doc, 'pd.additiveBox', { Length: 2, Width: 2, Height: 2, Placement: { base: [0, 0, 10], axis: [0, 0, 1], angle: 0 } }).name;
  assert.equal(doc.get(mid).props.BaseFeature, first); assert.equal(doc.get(second).props.BaseFeature, mid);
  await COMMANDS.get('pd.setTip').run(fakeApp(doc, [second])); await build(doc);
  assert.equal(doc.get(body).props.Tip, second); near(vol(doc, body), 4008 - 90 * PI, 1e-6);
  void setTip;
});
pdItem('move feature after another', ['pd.moveFeatureInTree'], async () => {
  const doc = newDoc(); const first = pdBlock(doc);
  const a = addFeature(doc, 'pd.additiveBox', { Length: 2, Width: 2, Height: 2, Placement: { base: [0, 0, 10], axis: [0, 0, 1], angle: 0 } }).name;
  const b = addFeature(doc, 'pd.additiveBox', { Length: 2, Width: 2, Height: 2, Placement: { base: [5, 0, 10], axis: [0, 0, 1], angle: 0 } }).name;
  assert.ok(moveFeatureAfter(doc, a, b)); await build(doc);
  assert.equal(doc.get(b).props.BaseFeature, first); assert.equal(doc.get(a).props.BaseFeature, b); assert.equal(doc.get(activeBody(doc)).props.Tip, a); near(vol(doc, a), 4016);
});
pdItem('move feature to another body', ['pd.moveFeature'], async () => {
  const doc = newDoc(); const one = createBody(doc).name; addFeature(doc, 'pd.additiveBox', { Length: 10, Width: 10, Height: 10 });
  const extra = addFeature(doc, 'pd.additiveBox', { Length: 2, Width: 2, Height: 2, Placement: { base: [0, 0, 10], axis: [0, 0, 1], angle: 0 } }).name;
  const two = createBody(doc).name; addFeature(doc, 'pd.additiveBox', { Length: 1, Width: 1, Height: 1, Placement: { base: [50, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const app = fakeApp(doc, [extra]); app.answers.body = two; assert.ok(await COMMANDS.get('pd.moveFeature').run(app));
  near(vol(doc, one), 1000); near(vol(doc, two), 9); void moveFeatureToBody;
});
pdItem('migrate features into a body', ['pd.migrate'], async () => {
  const doc = newDoc(); const a = doc.addObject('pd.additiveBox', { props: { Length: 3, Width: 3, Height: 3 } }).name;
  const b = migrate(doc); await build(doc); assert.ok(b); assert.equal(doc.get(b).props.Tip, a); near(vol(doc, b), 27);
});
pdItem('split by a plane (front, back, both)', ['pd.split'], async () => {
  for (const [keep, v] of [['Front', 2400], ['Back', 1600], ['Both', 4000]]) {
    const doc = newDoc(); pdBlock(doc); const plane = addFeature(doc, 'pd.datumPlane', { MapMode: 'XY', AttachmentOffset: { base: [0, 0, 4], axis: [0, 0, 1], angle: 0 } }).name; await build(doc);
    const app = fakeApp(doc, [plane]); const n = await COMMANDS.get('pd.split').run(app); doc.setProp(n, 'Keep', keep); await build(doc);
    near(vol(doc, n), v, 1e-6); if (keep === 'Both') assert.equal(shapeOf(doc, n).solids.length, 2);
  }
});

// ═════════════════════════ Sketcher

const skItem = (name, ids, fn) => item('Sketcher', name, async () => { for (const id of ids) command(id); await fn(); });
const P2 = (g, id) => { const p = byId(g, id); return [p.x, p.y]; };
const lengthOf = (g, l) => { const [a, b] = [P2(g, l.p1), P2(g, l.p2)]; return Math.hypot(b[0] - a[0], b[1] - a[1]); };
/** The area of the sketch's closed regions (holes taken away). */
const regionArea = (g) => profiles(g).reduce((s, r) => s + Math.abs(r.outer.area) - r.holes.reduce((h, x) => h + Math.abs(x.area), 0), 0);
/** Runs a tool command on a fresh sketch editor stand-in and returns the tool it chose. */
const toolOf = (id, setup) => { const { app, ed } = sketchApp(); setup?.(ed); COMMANDS.get(id).run(app); return { tool: ed.tool, ed }; };
/** A sketch editor stand-in for the extra drawing tools (place / finish). */
function toolEditor(g = createSketchGeometry()) {
  let k = 0;
  const ed = {
    sketch: g, pending: [], selection: [], render() {}, solve() { solveSketch(g); }, commit() {},
    pointAt(q) { if (q.kind === 'point') return q.id; const p = { id: `tp${++k}`, type: 'point', x: q.x, y: q.y }; g.entities.push(p); return p.id; },
  };
  ed.click = (tool, x, y) => { ed.pending.push({ x, y }); return EXTRA_TOOLS.get(tool).place(ed, ed.pending, () => { ed.pending = []; return true; }); };
  return ed;
}
const curves = (g, type) => g.entities.filter((e) => e.type === type);

// ── geometry
skItem('point', ['sk.point'], () => { assert.equal(toolOf('sk.point').tool, 'point'); });
skItem('line', ['sk.line'], () => { const g = createSketchGeometry(); const l = addLine(g, 0, 0, 3, 4); solved(g); near(lengthOf(g, l), 5); assert.equal(toolOf('sk.line').tool, 'line'); });
skItem('construction line (centre line)', ['sk.centerline'], () => { const g = createSketchGeometry(); addRectangle(g, 0, 0, 2, 2, { construction: true }); assert.equal(profiles(g).length, 0); });
skItem('arc by three points', ['sk.arc3'], () => { const c = circleThrough3([0, 0], [2, 2], [4, 0]); near(c.cx, 2); near(c.cy, 0); near(c.r, 2); });
skItem('arc by centre', ['sk.centerArc'], () => { const g = createSketchGeometry(); const a = addArc(g, 0, 0, 5, 0, PI / 2); near(measure(g, { type: 'arcLength', a: a.id }), (5 * PI) / 2); });
skItem('tangent arc', ['sk.tangentArc'], () => {
  const g = createSketchGeometry(); const l = addLine(g, 0, 0, 10, 0); const r = addTangentArc(g, l.p2, [10, 10]); solved(g);
  near(measure(g, { type: 'radius', a: r.entity.id }), 5, 1e-6);
});
skItem('circle', ['sk.circle'], () => { const g = createSketchGeometry(); addCircle(g, 1, 1, 3); near(regionArea(g), 9 * PI, 1e-3); });
skItem('circle by three points', ['sk.circle3'], () => { const g = createSketchGeometry(); const c = addCircle3(g, [0, 0], [4, 0], [2, 2]); near((c.entity ?? c).r, 2); });
skItem('ellipse by centre', ['sk.ellipse'], () => { const g = createSketchGeometry(); addEllipse(g, 0, 0, 4, 2); near(regionArea(g), 8 * PI, 1e-2); });
skItem('ellipse by its axis', ['sk.ellipseAxis'], () => {
  const g = createSketchGeometry(); const e = addEllipseByAxis(g, [-4, 0], [4, 0], [0, 2]); near(e.rx, 4); near(e.ry, 2); near(regionArea(g), 8 * PI, 1e-2);
  assert.ok(EXTRA_TOOLS.has('ellipseAxis')); assert.equal(toolOf('sk.ellipseAxis').tool, 'ellipseAxis');
});
skItem('arc of ellipse', ['sk.partialEllipse'], () => {
  const g = createSketchGeometry(); const e = addEllipseArc(g, 0, 0, 4, 2, 0, 0, PI); addLine(g, 0, 0, 0, 0, { from: e.p2, to: e.p1 }); near(regionArea(g), 4 * PI, 1e-2);
});
skItem('arc of hyperbola', ['sk.hyperbolaArc'], () => {
  const g = createSketchGeometry(); const e = addHyperbolaArc(g, [0, 0], 2, 1, 0, -1, 1); assert.ok(e.rho > 0.5);
  const pts = polyline(g, e, undefined, 32); assert.ok(pts.some(([x, y]) => Math.abs(x - 2) < 1e-3 && Math.abs(y) < 1e-3), 'passes the vertex');
  const h = hyperbolaFrom({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2 * Math.cosh(1), y: Math.sinh(1) }); near(h.a, 2); near(h.b, 1, 1e-6);
  near(hyperbolaPoint([0, 0], 2, 1, 0, 1)[1], Math.sinh(1));
});
skItem('arc of parabola', ['sk.parabola'], () => { const g = createSketchGeometry(); const e = addParabola(g, [1, 0], [0, 0], [4, 4], [4, -4]); assert.ok(e && e.parabola !== undefined || e.focus); near(e.rho, 0.5); });
skItem('conic', ['sk.conic'], () => { const g = createSketchGeometry(); const e = addConic(g, [0, 0], [2, 2], [4, 0], 0.3); near(e.rho, 0.3); assert.deepEqual(P2(g, e.p1), [0, 0]); });
skItem('rectangle', ['sk.rect'], () => { const g = createSketchGeometry(); addRectangle(g, 0, 0, 4, 3); solved(g); near(regionArea(g), 12); });
skItem('centred rectangle', ['sk.centerRect'], () => { const g = createSketchGeometry(); addCenterRectangle(g, 0, 0, 2, 3); solved(g); near(regionArea(g), 24); });
skItem('rectangle by three corners', ['sk.rect3'], () => { const g = createSketchGeometry(); addRect3(g, [0, 0], [4, 0], [4, 3]); solved(g); near(regionArea(g), 12, 1e-6); });
skItem('parallelogram', ['sk.parallelogram'], () => { const g = createSketchGeometry(); addParallelogram(g, [0, 0], [4, 0], [5, 3]); solved(g); near(regionArea(g), 12, 1e-6); });
skItem('rounded rectangle', ['sk.roundedRect'], () => {
  const g = createSketchGeometry(); const r = addRoundedRectangle(g, 0, 0, 10, 6, 1); assert.equal(r.arcs.length, 4); solved(g); near(regionArea(g), 60 - (4 - PI), 1e-4);
  const ed = toolEditor(); ed.click('roundedRect', 0, 0); ed.click('roundedRect', 10, 5); assert.equal(curves(ed.sketch, 'arc').length, 4);
});
for (const [name, n] of [['triangle', 3], ['square', 4], ['pentagon', 5], ['hexagon', 6], ['heptagon', 7], ['octagon', 8]]) {
  skItem(`regular ${name}`, [`sk.${name}`], () => {
    const { tool, ed } = toolOf(`sk.${name}`); assert.equal(tool, 'polygon'); assert.equal(ed.polygonSides, n);
    const g = createSketchGeometry(); addPolygon(g, 0, 0, 2, n); solved(g); near(regionArea(g), (n / 2) * 4 * Math.sin((2 * PI) / n), 1e-6);
  });
}
skItem('regular polygon (any sides)', ['sk.polygon'], () => { const g = createSketchGeometry(); const p = addPolygon(g, 0, 0, 3, 12); assert.equal(p.lines.length, 12); });
skItem('slot', ['sk.slot'], () => { const g = createSketchGeometry(); addSlot(g, 0, 0, 10, 0, 2); solved(g); near(regionArea(g), 40 + 4 * PI, 1e-3); });
skItem('arc slot', ['sk.slotArc3'], () => { const g = createSketchGeometry(); addArcSlot(g, { cx: 0, cy: 0, r: 10 }, 0, PI / 2, 2); solved(g); near(regionArea(g), 10 * PI + PI, 1e-3); });
skItem('interpolating spline', ['sk.spline'], () => {
  const g = createSketchGeometry(); const e = addSpline(g, [[0, 0], [1, 1], [2, 0]]);
  assert.ok(splineBeziers(g, e).some((b) => Math.hypot(b.at(-1)[0] - 1, b.at(-1)[1] - 1) < 1e-9), 'through the middle point');
});
skItem('style spline (control polygon)', ['sk.styleSpline'], () => { const g = createSketchGeometry(); const e = addStyleSpline(g, [[0, 0], [1, 2], [3, 2], [4, 0]]); assert.ok(e.style); });
skItem('B-spline by control points', ['sk.bspline'], () => {
  assert.equal(toolOf('sk.bspline').tool, 'bspline');
  const ed = toolEditor(); for (const [x, y] of [[0, 0], [2, 4], [6, 4], [8, 0]]) ed.click('bspline', x, y);
  assert.ok(EXTRA_TOOLS.get('bspline').finish(ed)); const [e] = curves(ed.sketch, 'spline'); assert.equal(e.bspline.degree, 3);
  const s = bsplineOf(ed.sketch, e); const [a, b] = domainOf(s); assert.deepEqual(evaluate(s, a), [0, 0]); assert.deepEqual(evaluate(s, b).map((v) => Math.round(v * 1e9) / 1e9), [8, 0]);
});
skItem('periodic B-spline', ['sk.bsplinePeriodic'], () => {
  const g = createSketchGeometry(); const e = addBSpline(g, [[0, 0], [4, 0], [4, 4], [0, 4]], { periodic: true });
  const s = bsplineOf(g, e); const [a, b] = domainOf(s); const p = evaluate(s, a); const q = evaluate(s, b); near(Math.hypot(p[0] - q[0], p[1] - q[1]), 0, 1e-9);
  assert.ok(regionArea(g) > 4 && regionArea(g) < 16);
});
skItem('polyline with line, tangent arc and perpendicular arc', ['sk.polyline', 'sk.polylineMode'], () => {
  const { app, ed } = sketchApp(); COMMANDS.get('sk.polyline').run(app); assert.equal(ed.tool, 'polyline');
  assert.equal(COMMANDS.get('sk.polylineMode').run(app), 'tangentArc'); assert.equal(COMMANDS.get('sk.polylineMode').run(app), 'perpendicularArc');
  const t = toolEditor(); t.click('polyline', 0, 0); t.click('polyline', 10, 0); t.polylineMode = 'tangentArc'; t.click('polyline', 10, 10);
  t.polylineMode = 'perpendicularArc'; t.click('polyline', 0, 20); EXTRA_TOOLS.get('polyline').finish(t);
  assert.equal(curves(t.sketch, 'line').length, 1); assert.equal(curves(t.sketch, 'arc').length, 2); solved(t.sketch);
});
skItem('equation curve', ['sk.equation'], () => { const g = createSketchGeometry(); const e = addEquationCurve(g, { fy: 'x*x', t0: 0, t1: 2 }); near(byId(g, e.p2).y, 4, 1e-9); });
skItem('text', ['sk.text'], () => { const g = createSketchGeometry(); const t = addText(g, 1, 2, 'AB', 5); assert.equal(t.text, 'AB'); });

// ── sketch tools
skItem('fillet (corner)', ['sk.sketchFillet'], () => { const g = createSketchGeometry(); const ls = addRectangle(g, 0, 0, 4, 3); assert.ok(sketchFillet(g, ls[0].p1, 1)); solved(g); near(regionArea(g), 12 - (1 - PI / 4), 1e-4); });
skItem('chamfer (corner)', ['sk.sketchChamfer'], () => { const g = createSketchGeometry(); const ls = addRectangle(g, 0, 0, 4, 3); assert.ok(sketchChamfer(g, ls[0].p1, 1)); solved(g); near(regionArea(g), 11.5, 1e-6); });
skItem('trim', ['sk.trim'], () => {
  const g = createSketchGeometry(); const l = addLine(g, 0, 0, 10, 0); addLine(g, 5, -5, 5, 5); trimAt(g, l.id, 8, 0);
  const left = curves(g, 'line').filter((x) => Math.abs(P2(g, x.p1)[1]) < 1e-9 && Math.abs(P2(g, x.p2)[1]) < 1e-9); assert.equal(left.length, 1); near(lengthOf(g, left[0]), 5);
});
skItem('extend', ['sk.extend'], () => { const g = createSketchGeometry(); const l = addLine(g, 0, 0, 3, 0); addLine(g, 5, -5, 5, 5); extendAt(g, l.id, 3, 0); near(lengthOf(g, byId(g, l.id)), 5); });
skItem('split', ['sk.split'], () => { const g = createSketchGeometry(); const l = addLine(g, 0, 0, 10, 0); const p = splitAt(g, l.id, 4, 0); assert.ok(p); assert.equal(curves(g, 'line').length, 2); near(byId(g, p).x, 4); });
skItem('offset', ['sk.offset'], () => { const g = createSketchGeometry(); const ls = addRectangle(g, 0, 0, 4, 3); offsetEntities(g, ls.map((l) => l.id), 1); assert.equal(curves(g, 'line').length, 8); });
skItem('mirror elements', ['sk.mirror'], () => {
  const g = createSketchGeometry(); const c = addCircle(g, 3, 1, 1); const axis = addLine(g, 0, -5, 0, 5, { construction: true }); mirrorEntities(g, [c.id], axis.id); solved(g);
  assert.ok(curves(g, 'circle').some((x) => Math.abs(byId(g, x.c).x + 3) < 1e-6));
});
skItem('rectangular array', ['sk.arrayLinear'], () => { const g = createSketchGeometry(); const c = addCircle(g, 0, 0, 1); linearSketchPattern(g, [c.id], { dx: 5, count: 3, count2: 2 }); assert.equal(curves(g, 'circle').length, 6); });
skItem('polar array', ['sk.arrayPolar'], () => { const g = createSketchGeometry(); const c = addCircle(g, 5, 0, 1); circularSketchPattern(g, [c.id], { count: 6 }); assert.equal(curves(g, 'circle').length, 6); });
skItem('construction mode', ['sk.construction'], () => { const g = createSketchGeometry(); addCircle(g, 0, 0, 2, { construction: true }); assert.equal(profiles(g).length, 0); });
skItem('external geometry (projected edges)', ['sk.external'], async () => {
  const doc = newDoc(); add(doc, 'part.box', { Length: 4, Width: 3, Height: 2 }); await build(doc);
  const { app, g } = sketchApp(createSketchGeometry(), doc); const made = await COMMANDS.get('sk.external').run(app);
  assert.equal(made.length, 12); assert.ok(g.entities.some((e) => e.external || byId(g, e.p1 ?? '')?.fixed));
  near(Math.max(...g.entities.filter((e) => e.type === 'point').map((p) => p.x)), 4);
  void projectEdges;
});
skItem('external intersection', ['sk.externalIntersection'], async () => {
  const doc = newDoc(); const b = add(doc, 'part.box', { Length: 4, Width: 3, Height: 2 }); await build(doc);
  const edges = intersectionEdges(rep(), shapeOf(doc, b), { origin: [0, 0, 1], xDir: [1, 0, 0], yDir: [0, 1, 0], normal: [0, 0, 1] }); assert.equal(edges.length, 4);
  const { app, ed, g } = sketchApp(createSketchGeometry(), doc); ed.frame = { origin: [0, 0, 1], xDir: [1, 0, 0], yDir: [0, 1, 0], normal: [0, 0, 1] };
  await COMMANDS.get('sk.externalIntersection').run(app); assert.equal(curves(g, 'line').length, 4);
});
skItem('carbon copy', ['sk.carbonCopy'], () => {
  const src = createSketchGeometry(); addRectangle(src, 0, 0, 4, 3); const dst = createSketchGeometry();
  const frame = { origin: [0, 0, 0], xDir: [1, 0, 0], yDir: [0, 1, 0], normal: [0, 0, 1] };
  carbonCopyInto(dst, frame, src, { ...frame, origin: [0, 0, 10] }); assert.equal(curves(dst, 'line').length, 4); assert.equal(dst.constraints.length, src.constraints.length); near(regionArea(dst), 12);
});

// ── B-spline tools
/** A cubic B-spline in an editor stand-in, selected. */
function splineApp() {
  const g = createSketchGeometry(); const e = addBSpline(g, [[0, 0], [2, 4], [6, 4], [8, 0], [10, 2]]); const { app, ed } = sketchApp(g); ed.selection = [e.id];
  return { app, ed, g, e, before: bsplineOf(g, e) };
}
skItem('B-spline: insert knot (same curve)', ['sk.bsInsertKnot'], async () => {
  const { app, g, e, before } = splineApp(); app.answers.t = 0.3; await COMMANDS.get('sk.bsInsertKnot').run(app);
  const after = bsplineOf(g, byId(g, e.id)); assert.equal(after.ctrl.length, before.ctrl.length + 1); assert.ok(deviation(before, after) < 1e-9);
});
skItem('B-spline: increase degree', ['sk.bsIncreaseDegree'], () => { const { app, g, e, before } = splineApp(); COMMANDS.get('sk.bsIncreaseDegree').run(app); const after = bsplineOf(g, byId(g, e.id)); assert.equal(after.degree, 4); assert.ok(deviation(before, after) < 1e-9); });
skItem('B-spline: decrease degree', ['sk.bsDecreaseDegree'], () => { const { app, g, e } = splineApp(); COMMANDS.get('sk.bsDecreaseDegree').run(app); assert.equal(bsplineOf(g, byId(g, e.id)).degree, 2); });
skItem('B-spline: increase and decrease knot multiplicity', ['sk.bsIncreaseMultiplicity', 'sk.bsDecreaseMultiplicity'], () => {
  const { app, g, e } = splineApp();
  const inner = () => knotsOf(g, e.id).slice(1, -1); assert.ok(inner().every((k) => k.m === 1));
  COMMANDS.get('sk.bsIncreaseMultiplicity').run(app); assert.ok(inner().some((k) => k.m === 2));
  COMMANDS.get('sk.bsDecreaseMultiplicity').run(app); assert.ok(inner().every((k) => k.m === 1));
});
skItem('B-spline: convert a circle', ['sk.bsConvert'], () => {
  const g = createSketchGeometry(); const c = addCircle(g, 1, 2, 3); const { app, ed } = sketchApp(g); ed.selection = [c.id]; const [s] = COMMANDS.get('sk.bsConvert').run(app);
  assert.ok(s.bspline); assert.ok(sample(bsplineOf(g, s), 32).every(([x, y]) => Math.abs(Math.hypot(x - 1, y - 2) - 3) < 3e-3));
});
skItem('B-spline: join curves', ['sk.bsJoin'], () => {
  const g = createSketchGeometry(); const a = addLine(g, 0, 0, 5, 0); const b = addLine(g, 0, 0, 5, 5, { from: a.p2 }); const { app, ed } = sketchApp(g); ed.selection = [a.id, b.id];
  const j = COMMANDS.get('sk.bsJoin').run(app); assert.ok(j?.bspline); assert.equal(curves(g, 'line').length, 0); assert.equal(curves(g, 'spline').length, 1);
});
skItem('B-spline information', ['sk.bsInfo'], () => { const { app } = splineApp(); const [info] = COMMANDS.get('sk.bsInfo').run(app); assert.equal(info.degree, 3); assert.equal(info.poles, 5); assert.ok(app.reports.some((t) => /degree 3/.test(t))); });

// ── constraints
/** Adds a constraint, solves and returns the geometry. */
const constrain = (g, fn) => { const c = fn(g); assert.ok(c, 'constraint added'); solved(g); return c; };
skItem('coincident', ['skc.coincident'], () => { const g = createSketchGeometry(); const a = addLine(g, 0, 0, 1, 0); const b = addLine(g, 1.2, 0.1, 3, 2); constrain(g, () => addRelation(g, 'coincident', [a.p2, b.p1])); near(Math.hypot(...P2(g, a.p2).map((v, i) => v - P2(g, b.p1)[i])), 0, 1e-9); });
skItem('point on object', ['skc.pointOnObject'], () => {
  const g = createSketchGeometry(); const l = addLine(g, 0, 0, 10, 0); addRelation(g, 'fix', [l.p1]); addRelation(g, 'horizontal', [l.id]); const c = addCircle(g, 4, 2, 1);
  constrain(g, () => addRelation(g, 'coincident', [c.c, l.id])); near(byId(g, c.c).y, 0, 1e-9);
});
for (const [t, id] of [['horizontal', 'skc.horizontal'], ['vertical', 'skc.vertical']]) {
  skItem(t, [id], () => { const g = createSketchGeometry(); const l = addLine(g, 0, 0, 5, 4); constrain(g, () => addRelation(g, t, [l.id])); const [a, b] = [P2(g, l.p1), P2(g, l.p2)]; near(t === 'horizontal' ? a[1] - b[1] : a[0] - b[0], 0, 1e-9); });
}
skItem('horizontal or vertical (whichever is closer)', ['skc.horizontalVertical'], () => {
  const g = createSketchGeometry(); const l = addLine(g, 0, 0, 1, 5); const { app, ed } = sketchApp(g); ed.selection = [l.id]; const [c] = COMMANDS.get('skc.horizontalVertical').run(app);
  assert.equal(c.type, 'vertical'); near(P2(g, l.p1)[0], P2(g, l.p2)[0], 1e-9);
});
const dirOf = (g, l) => { const [a, b] = [P2(g, l.p1), P2(g, l.p2)]; const d = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
skItem('parallel', ['skc.parallel'], () => { const g = createSketchGeometry(); const a = addLine(g, 0, 0, 5, 1); const b = addLine(g, 0, 3, 5, 5); constrain(g, () => addRelation(g, 'parallel', [a.id, b.id])); const [u, v] = [dirOf(g, a), dirOf(g, b)]; near(u[0] * v[1] - u[1] * v[0], 0, 1e-9); });
skItem('perpendicular', ['skc.perpendicular'], () => { const g = createSketchGeometry(); const a = addLine(g, 0, 0, 5, 1); const b = addLine(g, 0, 3, 1, 8); constrain(g, () => addRelation(g, 'perpendicular', [a.id, b.id])); const [u, v] = [dirOf(g, a), dirOf(g, b)]; near(u[0] * v[0] + u[1] * v[1], 0, 1e-9); });
skItem('tangent', ['skc.tangent'], () => {
  const g = createSketchGeometry(); const c = addCircle(g, 0, 0, 3); addRelation(g, 'fix', [c.c]); const l = addLine(g, -5, 3.4, 5, 3.6);
  constrain(g, () => addRelation(g, 'tangent', [l.id, c.id])); const [a, b] = [P2(g, l.p1), P2(g, l.p2)]; const o = P2(g, c.c);
  near(Math.abs((b[0] - a[0]) * (a[1] - o[1]) - (a[0] - o[0]) * (b[1] - a[1])) / Math.hypot(b[0] - a[0], b[1] - a[1]), byId(g, c.id).r, 1e-6);
});
skItem('equal', ['skc.equal'], () => { const g = createSketchGeometry(); const a = addCircle(g, 0, 0, 2); const b = addCircle(g, 9, 0, 3); constrain(g, () => addRelation(g, 'equal', [a.id, b.id])); near(byId(g, a.id).r, byId(g, b.id).r, 1e-9); });
skItem('symmetric', ['skc.symmetric'], () => {
  const g = createSketchGeometry(); const axis = addLine(g, 0, -5, 0, 5); addRelation(g, 'fix', [axis.p1]); addRelation(g, 'fix', [axis.p2]); const l = addLine(g, -3, 1, 4, 1.5);
  constrain(g, () => addRelation(g, 'symmetric', [l.p1, l.p2, axis.id])); near(P2(g, l.p1)[0], -P2(g, l.p2)[0], 1e-9); near(P2(g, l.p1)[1], P2(g, l.p2)[1], 1e-9);
});
skItem('concentric', ['skc.concentric'], () => { const g = createSketchGeometry(); const a = addCircle(g, 0, 0, 2); const b = addCircle(g, 1, 1, 3); constrain(g, () => addRelation(g, 'concentric', [a.id, b.id])); assert.deepEqual(P2(g, a.c).map((v) => Math.round(v * 1e9)), P2(g, b.c).map((v) => Math.round(v * 1e9))); });
skItem('midpoint', ['skc.midpoint'], () => { const g = createSketchGeometry(); const l = addLine(g, 0, 0, 10, 0); const c = addCircle(g, 3, 2, 1); constrain(g, () => addRelation(g, 'midpoint', [c.c, l.id])); const [a, b] = [P2(g, l.p1), P2(g, l.p2)]; near(byId(g, c.c).x, (a[0] + b[0]) / 2, 1e-9); });
skItem('collinear', ['skc.collinear'], () => { const g = createSketchGeometry(); const a = addLine(g, 0, 0, 5, 0); const b = addLine(g, 7, 1, 12, 1.5); constrain(g, () => addRelation(g, 'collinear', [a.id, b.id])); const u = dirOf(g, a); const q = P2(g, b.p1); const p = P2(g, a.p1); near(u[0] * (q[1] - p[1]) - u[1] * (q[0] - p[0]), 0, 1e-6); });
skItem('lock (fix a point)', ['skc.fix'], () => { const g = createSketchGeometry(); const l = addLine(g, 1, 2, 5, 2); addRelation(g, 'fix', [l.p1]); addConstraint(g, { type: 'distance', a: l.id, value: 8 }); solved(g); near(P2(g, l.p1)[0], 1, 1e-9); near(P2(g, l.p1)[1], 2, 1e-9); near(lengthOf(g, l), 8, 1e-9); });
skItem('block', ['skc.block'], () => {
  const g = createSketchGeometry(); const l = addLine(g, 1, 1, 5, 3); const m = addLine(g, 6, 6, 9, 9); const { app, ed } = sketchApp(g); ed.selection = [l.id];
  const [c] = COMMANDS.get('skc.block').run(app); assert.equal(c.type, 'block');
  addRelation(g, 'coincident', [m.p1, l.p2]); solved(g); near(P2(g, l.p2)[0], 5, 1e-9); near(P2(g, l.p2)[1], 3, 1e-9); near(P2(g, m.p1)[0], 5, 1e-9);
});
skItem('refraction (Snell’s law)', ['skc.refraction'], async () => {
  const g = createSketchGeometry(); const bnd = addLine(g, -10, 0, 10, 0); addRelation(g, 'fix', [bnd.p1]); addRelation(g, 'fix', [bnd.p2]);
  const a = addLine(g, -5, 5, 0, 0); addRelation(g, 'fix', [a.p1]); addRelation(g, 'fix', [a.p2]); const b = addLine(g, 0, 0, 3, -5, { from: a.p2 });
  addConstraint(g, { type: 'distance', a: b.id, value: 5 });
  const { app, ed } = sketchApp(g); ed.selection = [a.id, b.id, bnd.id]; app.answers.n = 1.5; await COMMANDS.get('skc.refraction').run(app); solved(g);
  const s1 = Math.abs(dirOf(g, a)[0]); const s2 = Math.abs(dirOf(g, b)[0]); const r = s1 / s2; assert.ok(Math.abs(r - 1.5) < 1e-4 || Math.abs(r - 1 / 1.5) < 1e-4, String(r));
});
skItem('internal alignment of an ellipse', ['skc.internalAlignment'], () => {
  const g = createSketchGeometry(); const e = addEllipse(g, 0, 0, 5, 3); const r = constrain(g, () => addInternalAlignment(g, e.id));
  const f = P2(g, r.foci[0].id); near(Math.hypot(f[0], f[1]), 4, 1e-6); assert.ok(byId(g, r.major.id ?? r.major).construction);
});
for (const [kind, id, mk, check] of [
  ['distance', 'skd.distance', (g) => { const l = addLine(g, 0, 0, 3, 1); return [{ type: 'distance', a: l.id, value: 7 }, () => near(lengthOf(g, l), 7, 1e-9)]; }],
  ['horizontal distance', 'skd.hdistance', (g) => { const l = addLine(g, 0, 0, 3, 1); return [{ type: 'hdistance', a: l.p1, b: l.p2, value: 4, sign: 1 }, () => near(P2(g, l.p2)[0] - P2(g, l.p1)[0], 4, 1e-9)]; }],
  ['vertical distance', 'skd.vdistance', (g) => { const l = addLine(g, 0, 0, 3, 1); return [{ type: 'vdistance', a: l.p1, b: l.p2, value: 4, sign: 1 }, () => near(P2(g, l.p2)[1] - P2(g, l.p1)[1], 4, 1e-9)]; }],
  ['radius', 'skd.radius', (g) => { const c = addCircle(g, 0, 0, 2); return [{ type: 'radius', a: c.id, value: 5 }, () => near(byId(g, c.id).r, 5, 1e-9)]; }],
  ['diameter', 'skd.diameter', (g) => { const c = addCircle(g, 0, 0, 2); return [{ type: 'diameter', a: c.id, value: 8 }, () => near(byId(g, c.id).r, 4, 1e-9)]; }],
  ['angle', 'skd.angle', (g) => { const a = addLine(g, 0, 0, 5, 0); addRelation(g, 'horizontal', [a.id]); const b = addLine(g, 0, 0, 4, 1, { from: a.p1 }); return [{ type: 'angle', a: a.id, b: b.id, value: 30, sign: 1 }, () => near(Math.atan2(dirOf(g, b)[1], dirOf(g, b)[0]) * 180 / PI, 30, 1e-6)]; }],
  ['arc length', 'skd.arcLength', (g) => { const a = addArc(g, 0, 0, 2, 0, PI / 2); addRelation(g, 'fix', [a.c]); addConstraint(g, { type: 'radius', a: a.id, value: 2 }); return [{ type: 'arcLength', a: a.id, value: PI }, () => near(measure(g, { type: 'arcLength', a: a.id }), PI, 1e-6)]; }],
]) {
  skItem(`dimension: ${kind}`, [id], () => { const g = createSketchGeometry(); const [c, ok] = mk(g); addConstraint(g, c); solved(g); ok(); });
}
skItem('dimension: radius or diameter', ['skd.radiam'], () => {
  const g = createSketchGeometry(); const c = addCircle(g, 0, 0, 2); const a = addArc(g, 5, 0, 1, 0, PI); const { app, ed } = sketchApp(g); ed.selection = [c.id, a.id];
  const [dc, da] = COMMANDS.get('skd.radiam').run(app); assert.equal(dc.type, 'diameter'); near(dc.value, 4); assert.equal(da.type, 'radius'); near(da.value, 1);
});
skItem('smart dimension', ['sk.dimension'], () => { const g = createSketchGeometry(); const l = addLine(g, 0, 0, 3, 4); const c = dimensionFor(g, [l.id]); assert.equal(c.type, 'distance'); near(c.value, 5); });
skItem('reference (driven) and driving dimensions', ['skc.toggleDriving'], () => {
  const g = createSketchGeometry(); const l = addLine(g, 0, 0, 3, 4); const c = addConstraint(g, { type: 'distance', a: l.id, value: 5 }); const { app, ed } = sketchApp(g); ed.selection = [c.id];
  COMMANDS.get('skc.toggleDriving').run(app); assert.equal(c.driven, true);
  c.value = 9; addRelation(g, 'fix', [l.p1]); byId(g, l.p2).x = 6; byId(g, l.p2).y = 8; solved(g); near(lengthOf(g, l), 10); setDriven(g, c.id, true); near(c.value, 10, 1e-9);
  COMMANDS.get('skc.toggleDriving').run(app); assert.ok(!c.driven); c.value = 5; solved(g); near(lengthOf(g, l), 5, 1e-9);
});
skItem('activate and deactivate constraints', ['skc.toggleActive'], () => {
  const g = createSketchGeometry(); const l = addLine(g, 0, 0, 3, 4); addRelation(g, 'fix', [l.p1]); const c = addConstraint(g, { type: 'distance', a: l.id, value: 8 }); const { app, ed } = sketchApp(g); ed.selection = [c.id];
  COMMANDS.get('skc.toggleActive').run(app); solved(g); near(lengthOf(g, l), 5, 1e-9);
  COMMANDS.get('skc.toggleActive').run(app); solved(g); near(lengthOf(g, l), 8, 1e-9);
});
skItem('dimension driven by an expression', ['sketch.edit'], async () => {
  const doc = newDoc(); const g = createSketchGeometry(); const l = addLine(g, 0, 0, 3, 0); addRelation(g, 'fix', [l.p1]); addRelation(g, 'horizontal', [l.id]);
  addConstraint(g, { type: 'distance', a: l.id, value: 3, name: 'Width' });
  const s = add(doc, 'sketch', { MapMode: 'XY', Geometry: g }); doc.setExpression(s, 'Constraints.Width', '2*5'); await build(doc);
  const r = doc.results.get(s).sketch; near(lengthOf(r, byId(r, l.id)), 10, 1e-9);
});

// ── selection
skItem('select unconstrained, conflicting and redundant', ['sk.selectFree', 'sk.selectConflicting', 'sk.selectRedundant'], () => {
  const g = createSketchGeometry(); const l = addLine(g, 0, 0, 3, 4); const { app, ed } = sketchApp(g);
  assert.ok(COMMANDS.get('sk.selectFree').run(app).includes(l.id));
  const c1 = addConstraint(g, { type: 'distance', a: l.id, value: 5 }); addConstraint(g, { type: 'distance', a: l.id, value: 5 });
  assert.ok(COMMANDS.get('sk.selectRedundant').run(app).length >= 1);
  c1.value = 6; assert.ok(COMMANDS.get('sk.selectConflicting').run(app).length >= 1); void ed;
});
skItem('select origin, associated constraints and geometry', ['sk.selectOrigin', 'sk.selectConstraints', 'sk.selectElements'], () => {
  const g = createSketchGeometry(); const ls = addRectangle(g, 0, 0, 4, 3); const { app, ed } = sketchApp(g);
  assert.deepEqual(COMMANDS.get('sk.selectOrigin').run(app), [ORIGIN]);
  ed.selection = [ls[0].id]; const cs = COMMANDS.get('sk.selectConstraints').run(app); assert.equal(cs.length, 1);
  assert.deepEqual(COMMANDS.get('sk.selectElements').run(app), [ls[0].id]);
});

// ── clean-up
skItem('remove axes alignment', ['sk.removeAxesAlignment'], () => {
  const g = createSketchGeometry(); const ls = addRectangle(g, 0, 0, 4, 3); const { app, ed } = sketchApp(g); ed.selection = ls.map((l) => l.id);
  assert.equal(COMMANDS.get('sk.removeAxesAlignment').run(app), 4); assert.ok(!g.constraints.some((c) => c.type === 'horizontal' || c.type === 'vertical')); solved(g);
});
skItem('delete all geometry and all constraints', ['sk.deleteAllGeometry', 'sk.deleteAllConstraints'], () => {
  const g = createSketchGeometry(); addRectangle(g, 0, 0, 4, 3); const { app } = sketchApp(g);
  assert.equal(COMMANDS.get('sk.deleteAllConstraints').run(app), 4); assert.equal(g.constraints.length, 0); assert.equal(curves(g, 'line').length, 4);
  COMMANDS.get('sk.deleteAllGeometry').run(app); assert.equal(g.entities.filter((e) => e.id !== ORIGIN).length, 0);
});
skItem('remove redundant constraints', ['sk.removeRedundant'], () => {
  const g = createSketchGeometry(); const l = addLine(g, 0, 0, 3, 4); addConstraint(g, { type: 'distance', a: l.id, value: 5 }); addConstraint(g, { type: 'distance', a: l.id, value: 5 });
  const { app } = sketchApp(g); assert.equal(COMMANDS.get('sk.removeRedundant').run(app), 1); assert.equal(g.constraints.length, 1);
});
skItem('auto constraints', ['sk.autoConstrain'], async () => {
  const g = createSketchGeometry(); addLine(g, 0, 0, 5, 0.01); addLine(g, 5.0001, 0.0101, 5.02, 4); const { app } = sketchApp(g); app.answers.tol = 0.01;
  const r = await COMMANDS.get('sk.autoConstrain').run(app); assert.ok(r.merged >= 1); assert.ok(r.relations >= 2 || g.constraints.some((c) => c.type === 'horizontal'));
});

// ── move, copy, clone, rotate, scale
/** A circle at (5, 0) of radius 1, selected. */
const circleApp = () => { const g = createSketchGeometry(); const c = addCircle(g, 5, 0, 1); const { app, ed } = sketchApp(g); ed.selection = [c.id]; return { app, g, c }; };
skItem('move', ['sk.move'], async () => { const { app, g, c } = circleApp(); app.answers.dx = 3; app.answers.dy = 2; await COMMANDS.get('sk.move').run(app); assert.deepEqual(P2(g, c.c), [8, 2]); });
skItem('copy', ['sk.copy'], async () => { const { app, g } = circleApp(); app.answers.count = 2; await COMMANDS.get('sk.copy').run(app); assert.equal(curves(g, 'circle').length, 3); assert.ok(curves(g, 'circle').some((x) => Math.abs(byId(g, x.c).x - 25) < 1e-9)); });
skItem('clone (copies kept equal)', ['sk.clone'], async () => {
  const { app, g, c } = circleApp(); await COMMANDS.get('sk.clone').run(app); assert.equal(curves(g, 'circle').length, 2);
  assert.ok(g.constraints.some((k) => k.type === 'equal')); addConstraint(g, { type: 'radius', a: c.id, value: 3 }); solved(g); assert.ok(curves(g, 'circle').every((x) => Math.abs(x.r - 3) < 1e-9));
});
skItem('rotate / polar transform', ['sk.rotate'], async () => {
  const { app, g, c } = circleApp(); await COMMANDS.get('sk.rotate').run(app); near(P2(g, c.c)[0], 0, 1e-9); near(P2(g, c.c)[1], 5, 1e-9);
  const b = circleApp(); b.app.answers.copies = 3; await COMMANDS.get('sk.rotate').run(b.app); assert.equal(curves(b.g, 'circle').length, 4);
});
skItem('scale', ['sk.scale'], async () => { const { app, g, c } = circleApp(); await COMMANDS.get('sk.scale').run(app); assert.deepEqual(P2(g, c.c), [10, 0]); near(byId(g, c.id).r, 2); });

// ── snapping and layers
skItem('snap to grid and to objects', ['sk.gridSnap', 'sk.objectSnap'], () => {
  const { app, ed } = sketchApp(); assert.equal(COMMANDS.get('sk.gridSnap').run(app), true); assert.equal(app.cfg.snapToGrid, true); assert.equal(COMMANDS.get('sk.gridSnap').run(app), false);
  assert.equal(COMMANDS.get('sk.objectSnap').run(app), false); assert.equal(ed.noObjectSnap, true); assert.equal(COMMANDS.get('sk.objectSnap').run(app), true);
});
skItem('layers: set layer and per-layer visibility', ['sk.setLayer', 'sk.layerVisibility'], async () => {
  const { app, g, c } = circleApp(); await COMMANDS.get('sk.setLayer').run(app); assert.equal(byId(g, c.id).layer, 1);
  assert.equal(layerVisible(g, byId(g, c.id)), true); await COMMANDS.get('sk.layerVisibility').run(app); assert.equal(layerVisible(g, byId(g, c.id)), false);
  await COMMANDS.get('sk.layerVisibility').run(app); assert.equal(layerVisible(g, byId(g, c.id)), true);
});

// ── whole sketches
/** Two sketches on XY: a rectangle and a circle. */
async function twoSketches() {
  const doc = newDoc(); const g1 = createSketchGeometry(); addRectangle(g1, 1, 1, 5, 4); const g2 = createSketchGeometry(); addCircle(g2, 10, 0, 1);
  const a = add(doc, 'sketch', { MapMode: 'XY', Geometry: g1 }); const b = add(doc, 'sketch', { MapMode: 'XY', Geometry: g2 }); await build(doc);
  return { doc, a, b };
}
skItem('merge sketches', ['sketch.merge'], async () => {
  const { doc, a, b } = await twoSketches(); const n = await COMMANDS.get('sketch.merge').run(fakeApp(doc, [a, b])); const g = doc.get(n).props.Geometry;
  assert.equal(curves(g, 'line').length, 4); assert.equal(curves(g, 'circle').length, 1); near(regionArea(g), 12 + PI, 1e-3); void mergeGeometries;
});
skItem('mirror sketch', ['sketch.mirror'], async () => {
  const { doc, a } = await twoSketches(); const app = fakeApp(doc, [a]); app.answers.about = 'y'; const n = await COMMANDS.get('sketch.mirror').run(app);
  const g = doc.get(n).props.Geometry; assert.ok(g.entities.filter((e) => e.type === 'point' && e.id !== ORIGIN).every((p) => p.x <= 0)); near(regionArea(g), 12); void mirrorGeometry;
});
skItem('reorient sketch', ['sketch.reorient'], async () => {
  const { doc, a } = await twoSketches(); const app = fakeApp(doc, [a]); app.answers.plane = 'XZ'; app.answers.offset = 3; await COMMANDS.get('sketch.reorient').run(app);
  assert.equal(doc.get(a).props.MapMode, 'XZ'); near(Math.abs(doc.results.get(a).frame.normal[1]), 1);
});
skItem('map sketch to a face, validate, view section, view sketch', ['sketch.new', 'sketch.edit', 'sketch.leave', 'sketch.map', 'sketch.validate', 'sk.viewSection', 'sk.viewSketch'], async () => {
  const doc = newDoc(); const b = add(doc, 'part.box'); await build(doc); const top = `Face${shapeOf(doc, b).faces.findIndex((f) => f.center.z > 9.9) + 1}`;
  const g = createSketchGeometry(); addCircle(g, 5, 5, 1); const s = add(doc, 'sketch', { MapMode: 'FlatFace', Support: { obj: b, subs: [top] }, Geometry: g }); await build(doc);
  near(doc.results.get(s).frame.origin[2], 10);
});

