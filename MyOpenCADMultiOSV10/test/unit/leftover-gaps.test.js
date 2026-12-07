// The last parity commands (src/wb/leftover-gaps.js, src/cad/leftover-gaps.js): the active assembly, Draft
// construction group / auto-group / sub-element moves, the deviation at a point, an object's look, mesh facet info,
// polygon segments and remeshing, the CSG tree tools (colour code, expand placements, explode, tolerance, remove
// with inputs, replace an input), polynomial surfaces, border wires, hand-picked segments, grid triangulation,
// a tool shape on the robot and programs in the robot controller language — and where every command sits.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { brepText } from '../../src/core/geom.js';
import '../../src/wb/index.js';
import '../../src/wb/parity-more.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { packMesh, boxMesh, cylinderMesh, sphereMesh, makeMesh, meshVolume, boundaryLoops, meshBounds } from '../../src/wb/mesh-kit.js';
import { packPoints } from '../../src/wb/points.js';
import { poseMatrix, placementOfMatrix, position } from '../../src/wb/robot-kin.js';
import {
  raiseBrepTolerance, brepTolerances, shapeKind, KIND_COLORS, facetInfo, nearestFacet, remeshIsotropic, edgeStats, growPrimitiveSegment, fitPolynomialSurface,
  gridTriangulation, facetsInPolygon, krlProgram, parseKrl,
} from '../../src/cad/leftover-gaps.js';
import {
  LEFTOVER_COMMANDS, autoGroupOf, setAutoGroup, subPointTargets, deviationAt, appearanceOf, facetAt, colorCodeShapes, expandPlacements, explodeGroup,
  subtreeOf, replaceInput, replaceRoles, trajectoryKrl, withToolShape,
} from '../../src/wb/leftover-gaps.js';
import { triangleTree } from '../../src/wb/inspection-geom.js';
import ICONS from '../../src/icons-wb/leftover-gaps.js';
import { hasIcon } from '../../src/icons.js';

before(async () => { await loadKernel(); });
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const newDoc = () => { const d = new CadDocument({ name: 'gaps' }); d.kernel = rep; d.language = 'en'; return d; };
const add = (doc, type, props = {}, extra = {}) => doc.addObject(type, { props, ...extra }).name;
const meshObj = (doc, mesh) => add(doc, 'mesh.feature', { Mesh: packMesh(mesh) });

function fakeApp(doc, { selection = [], form = {} } = {}) {
  const app = {
    sel: selection.map((s) => (typeof s === 'string' ? { obj: s, sub: '' } : s)), notes: [], reports: [], saved: [],
    hasDoc: () => true, doc: () => doc, lang: () => 'en', R: () => rep(),
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))], selection: () => app.sel,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    transact: (label, fn) => doc.transact(label, fn), recompute: () => doc.recompute(),
    notify: (kind, text) => app.notes.push([kind, text]), report: (text, kind) => app.reports.push([text, kind]),
    select: (list) => { app.sel = list.map((s) => (typeof s === 'string' ? { obj: s, sub: '' } : { sub: '', ...s })); },
    form: async ({ fields }) => ({ ...Object.fromEntries(fields.filter((f) => f.key).map((f) => [f.key, f.value])), ...form }),
    create: async (t, { props }) => { const o = doc.addObject(t, { props }); await doc.recompute(); return o.name; },
    saveFile: async (name, text) => { app.saved.push({ name, text }); return name; },
    syncScene: () => {},
  };
  return app;
}

// ───────────────────────── CSG tree tools

test('increase tolerance: the BREP tolerances rise (vertex ≥ edge ≥ face) and the solid stays the same', async () => {
  const R = rep();
  const text = brepText(R, R.makeBox([0, 0, 0], [10, 20, 30]));
  const before = brepTolerances(text);
  assert.ok(before.vertex < 1e-6 && before.edge < 1e-6);
  const up = raiseBrepTolerance(text, { vertex: 0.001, edge: 0.01, face: 0.0001 });
  assert.deepEqual(up.max, { vertex: 0.01, edge: 0.01, face: 0.0001 }, 'a vertex is never tighter than its edges');
  assert.ok(up.changed >= 8 + 12 + 6);
  const doc = newDoc();
  const box = add(doc, 'part.box', { Length: 10, Width: 20, Height: 30 });
  const tol = add(doc, 'scad.increaseTolerance', { Base: box, Vertex: 0.02, Edge: 0.005, Face: 0.001 });
  await doc.recompute();
  const r = doc.results.get(tol);
  assert.ok(!r.error, r.error?.message);
  near(r.info.vertexTolerance, 0.02); near(r.info.edgeTolerance, 0.005); near(r.info.faceTolerance, 0.001);
  near(r.info.volume, 6000, 1e-3);
  // A fuse of two boxes 0.002 apart works on the tolerant shapes.
  const b2 = add(doc, 'part.box', { Length: 10, Width: 20, Height: 30, Placement: { base: [10.002, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const t2 = add(doc, 'scad.increaseTolerance', { Base: b2, Vertex: 0.01, Edge: 0.01, Face: 0.001 });
  const fuse = add(doc, 'part.fuse', { Shapes: [tol, t2] });
  await doc.recompute();
  assert.ok(!doc.results.get(fuse).error);
});

test('colour by shape kind: solid green, faces blue, wires violet, several solids teal', async () => {
  const doc = newDoc(); const R = rep();
  const box = add(doc, 'part.box');
  const plane = add(doc, 'part.plane', { Length: 10, Width: 10 });
  const wire = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0]] });
  const b1 = add(doc, 'part.box'); const b2 = add(doc, 'part.box', { Placement: { base: [50, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const comp = add(doc, 'part.compound', { Links: [b1, b2] });
  await doc.recompute();
  assert.equal(shapeKind(R, doc.results.get(box).shape), 'solid');
  const kinds = colorCodeShapes(doc, R, [box, plane, wire, comp]);
  assert.deepEqual(kinds, { [box]: 'solid', [plane]: 'face', [wire]: 'wire', [comp]: 'solids' });
  assert.equal(doc.get(box).view.ShapeColor, KIND_COLORS.solid);
  assert.equal(doc.get(wire).view.LineColor, KIND_COLORS.wire);
  const app = fakeApp(doc, { selection: [plane] });
  await COMMANDS.get('scad.colorCodeShape').run(app);
  assert.match(app.reports[0][0], /Faces 1/);
});

test('explode group: a union dissolves into its coloured members, which take its place in the parent', async () => {
  const doc = newDoc();
  const a = add(doc, 'part.box'); const b = add(doc, 'part.cylinder', { Placement: { base: [20, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const fuse = add(doc, 'part.fuse', { Shapes: [a, b] });
  const other = add(doc, 'part.sphere', { Placement: { base: [-30, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const comp = add(doc, 'part.compound', { Links: [fuse, other] });
  await doc.recompute();
  const vol = doc.shapeInfo(comp).Volume;
  const app = fakeApp(doc, { selection: [fuse] });
  const kids = await COMMANDS.get('scad.explodeGroup').run(app);
  assert.deepEqual(kids, [a, b]);
  assert.equal(doc.get(fuse), null);
  assert.deepEqual(doc.get(comp).props.Links, [a, b, other]);
  assert.notEqual(doc.get(a).view.ShapeColor, doc.get(b).view.ShapeColor);
  near(doc.shapeInfo(comp).Volume, vol, 1e-3);
  // A single link (a cut's base) cannot take two members.
  const c1 = add(doc, 'part.box'); const c2 = add(doc, 'part.box', { Placement: { base: [5, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const f2 = add(doc, 'part.fuse', { Shapes: [c1, c2] }); const tool = add(doc, 'part.sphere', { Radius: 2 });
  add(doc, 'part.cut', { Base: f2, Tool: tool });
  await doc.recompute();
  assert.throws(() => explodeGroup(doc, f2), /takes one input/);
});

test('expand placements: a link group\'s placement moves down into its members and the shapes stay', async () => {
  const doc = newDoc();
  const box = add(doc, 'part.box', { Placement: { base: [1, 2, 3], axis: [0, 0, 1], angle: 0 } });
  const cyl = add(doc, 'part.cylinder');
  const inner = add(doc, 'app.linkGroup', { Group: [cyl], Placement: { base: [0, 0, 5], axis: [1, 0, 0], angle: 90 } });
  const group = add(doc, 'app.linkGroup', { Group: [box, inner], Placement: { base: [100, 0, 0], axis: [0, 0, 1], angle: 90 } });
  await doc.recompute();
  const before = doc.shapeInfo(group).BoundBox;
  const changed = expandPlacements(doc, group);
  await doc.recompute();
  assert.deepEqual(new Set(changed), new Set([group, inner, box, cyl]));
  for (const g of [group, inner]) assert.ok(doc.get(g).props.Placement.base.every((v) => Math.abs(v) < 1e-9) && Math.abs(doc.get(g).props.Placement.angle) < 1e-9);
  const after = doc.shapeInfo(group).BoundBox;
  for (const k of ['XMin', 'XMax', 'YMin', 'YMax', 'ZMin', 'ZMax']) near(after[k], before[k], 1e-6);
  // A member used elsewhere is refused.
  const shared = add(doc, 'part.box');
  const g2 = add(doc, 'app.linkGroup', { Group: [shared], Placement: { base: [5, 0, 0], axis: [0, 0, 1], angle: 0 } });
  add(doc, 'part.fuse', { Shapes: [shared, cyl] });
  await doc.recompute();
  assert.throws(() => expandPlacements(doc, g2), /used outside/);
});

test('remove with inputs: the inputs nothing else uses go too; groups do not keep anything', async () => {
  const doc = newDoc();
  const a = add(doc, 'part.box'); const b = add(doc, 'part.sphere'); const c = add(doc, 'part.cylinder');
  const cut = add(doc, 'part.cut', { Base: a, Tool: b });
  add(doc, 'part.fuse', { Shapes: [b, c] });
  const folder = add(doc, 'app.group', { Group: [a] });
  await doc.recompute();
  assert.deepEqual(new Set(subtreeOf(doc, [cut])), new Set([cut, a]), 'the sphere is used by the fuse');
  const app = fakeApp(doc, { selection: [cut] });
  await COMMANDS.get('scad.removeSubtree').run(app);
  assert.equal(doc.get(cut), null); assert.equal(doc.get(a), null); assert.ok(doc.get(b));
  assert.deepEqual(doc.get(folder).props.Group, []);
});

test('replace object: the parent takes the new object instead of the old input (roles found from the links)', async () => {
  const doc = newDoc();
  const a = add(doc, 'part.box'); const b = add(doc, 'part.sphere', { Radius: 3 }); const n = add(doc, 'part.cylinder', { Radius: 1, Height: 4 });
  const fuse = add(doc, 'part.fuse', { Shapes: [a, b] });
  await doc.recompute();
  assert.deepEqual(replaceRoles(doc, [n, fuse, b]), { parent: fuse, old: b, replacement: n });
  const app = fakeApp(doc, { selection: [b, n, fuse] });
  const r = await COMMANDS.get('scad.replaceObject').run(app);
  assert.deepEqual(r, { parent: fuse, old: b, replacement: n });
  assert.deepEqual(doc.get(fuse).props.Shapes, [a, n]);
  assert.equal(doc.get(n).view.Visibility, false); assert.equal(doc.get(b).view.Visibility, true);
  assert.throws(() => replaceInput(doc, a, b, fuse), /does not use|uses/);
});

// ───────────────────────── mesh

test('remesh: a box of 12 facets becomes even facets near the target, closed, the same volume, sharp edges kept', async () => {
  const out = remeshIsotropic(boxMesh(10, 10, 10), { target: 2, iterations: 5 });
  assert.ok(out.info.facets > 150, `${out.info.facets} facets`);
  near(out.info.mean, 2, 0.4);
  near(meshVolume(out.mesh), 1000, 1e-3);
  assert.equal(boundaryLoops(out.mesh).length, 0, 'still closed');
  const s = edgeStats(out.mesh); assert.ok(s.max < 2 * 2 && s.min > 2 / 4, `edges ${s.min} … ${s.max}`);
  // A sphere's points stay on its (faceted) input surface.
  const input = sphereMesh(10, 24);
  const sph = remeshIsotropic(input, { target: 1.5, iterations: 4 });
  const onInput = triangleTree(input); const V = sph.mesh.vertices;
  for (let i = 0; i < V.length; i += 3) assert.ok(onInput.nearest([V[i], V[i + 1], V[i + 2]]).unsigned < 1e-5);
  assert.ok(sph.info.facets > input.triangles.length / 3);
  // Through the document.
  const doc = newDoc();
  const cube = add(doc, 'mesh.cube');
  const rm = add(doc, 'mesh.remesh', { Source: cube, TargetLength: 2.5 });
  await doc.recompute();
  const r = doc.results.get(rm);
  assert.ok(!r.error, r.error?.message);
  assert.ok(r.info.facets > 100 && Math.abs(r.info.meanEdge - 2.5) < 0.5, JSON.stringify(r.info));
});

test('facet info: the facet under a point, its corners, normal, area and neighbours', async () => {
  const m = boxMesh(10, 10, 10);
  const hit = nearestFacet(m, [7, 3, 10.2]);
  const f = facetInfo(m, hit.facet);
  assert.deepEqual(f.normal.map((v) => Math.round(v)), [0, 0, 1]);
  near(f.area, 50);
  assert.equal(f.neighbours.length, 3);
  assert.ok(f.points.every((p) => Math.abs(p.point[2] - 10) < 1e-9));
  const doc = newDoc();
  const cube = add(doc, 'mesh.cube');
  await doc.recompute();
  const g = facetAt(doc, cube, [5, 5, 0]);
  assert.equal(g.name, cube); assert.deepEqual(g.normal.map((v) => Math.round(v)), [0, 0, -1]);
});

test('segment by polygon: the facets a closed wire encloses become a named, coloured segment', async () => {
  const doc = newDoc();
  const m = meshObj(doc, makeMesh(Array.from({ length: 11 * 11 }, (_, i) => [i % 11, Math.floor(i / 11), 0]), (() => { const t = []; for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) { const a = y * 11 + x; t.push([a, a + 1, a + 12], [a, a + 12, a + 11]); } return t; })()));
  const wire = add(doc, 'draft.wire', { Points: [[2, 2, 0], [6, 2, 0], [6, 6, 0], [2, 6, 0]], Closed: true });
  const seg = add(doc, 'mesh.polySegment', { Source: m, Polygon: wire, SegmentName: 'Pocket' });
  await doc.recompute();
  const r = doc.results.get(seg);
  assert.ok(!r.error, r.error?.message);
  assert.equal(r.info.facets, 4 * 4 * 2);
  assert.equal(r.segments[0].name, 'Pocket');
  assert.equal(r.mesh.triangles.length / 3, 200, 'the whole mesh, painted');
  const painted = new Set(); for (let i = 0; i < r.mesh.colors.length; i += 9) painted.add(r.mesh.colors.slice(i, i + 3).join());
  assert.equal(painted.size, 2);
  doc.setProp(seg, 'Output', 'SegmentOnly');
  await doc.recompute();
  assert.equal(doc.results.get(seg).mesh.triangles.length / 3, 32);
  assert.equal(facetsInPolygon(boxMesh(10, 10, 10), [[-1, -1, 20], [11, -1, 20], [11, 11, 20], [-1, 11, 20]], { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0] }).length, 12);
});

// ───────────────────────── reverse engineering

test('manual segment: the facets on the cylinder around a picked point, not the caps', async () => {
  const cyl = cylinderMesh(5, 20, 48);
  const seg = growPrimitiveSegment(cyl, [5, 0, 10], { kind: 'Cylinder' });
  near(seg.fit.radius, 5, 1e-3);
  const W = seg.welded; let side = 0;
  for (let t = 0; t < W.triangles.length / 3; t++) if ([0, 1, 2].every((k) => { const v = W.triangles[3 * t + k]; return Math.abs(Math.hypot(W.vertices[3 * v], W.vertices[3 * v + 1]) - 5) < 1e-3; })) side++;
  assert.equal(seg.facets.length, side);
  const doc = newDoc();
  const mc = add(doc, 'mesh.cube');
  const s = add(doc, 'rev.manualSegment', { Source: mc, Seed: [5, 5, 10], Kind: 'Plane' });
  await doc.recompute();
  const r = doc.results.get(s);
  assert.ok(!r.error, r.error?.message);
  assert.equal(doc.get(s).props.Facets, 2);
  assert.ok(r.mesh.vertices.every((v, i) => i % 3 !== 2 || v > 10), 'lifted off the top face');
});

test('polynomial surface: a quadratic height field is met exactly and becomes a face', async () => {
  const pts = []; for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) pts.push([i, j, 0.05 * i * i - 0.02 * j * j + 0.01 * i * j + 3]);
  const fit = fitPolynomialSurface(pts, 2);
  assert.ok(fit.rms < 1e-9, `rms ${fit.rms}`);
  near(fit.evaluate(0.5, 0.5)[2], 3, 1e-9);
  const lin = fitPolynomialSurface(pts, 1);
  assert.ok(lin.rms > 0.1, 'a plane cannot follow it');
  const doc = newDoc();
  const n = 21; const V = pts.flat(); const T = [];
  for (let y = 0; y + 1 < n; y++) for (let x = 0; x + 1 < n; x++) { const a = y * n + x; T.push(a, a + 1, a + n + 1, a, a + n + 1, a + n); }
  const m = meshObj(doc, makeMesh(V, T));
  const s = add(doc, 'rev.polynomial', { Source: m, Degree: 2 });
  await doc.recompute();
  const r = doc.results.get(s);
  assert.ok(!r.error, r.error?.message);
  assert.ok(doc.get(s).props.Rms < 1e-6 && r.shape.faces.length === 1);
  // The border of the same (open) mesh is one closed wire around the 20 × 20 square.
  const b = add(doc, 'rev.meshBoundary', { Source: m });
  await doc.recompute();
  const rb = doc.results.get(b);
  assert.ok(!rb.error, rb.error?.message);
  assert.equal(rb.info.loops, 1); assert.equal(rb.info.points, 80);
  assert.ok(rb.info.length > 80 && rb.info.length < 90, `${rb.info.length}`);
});

test('grid triangulation: a structured cloud becomes a mesh, missing points and far jumps left open', async () => {
  const flat = []; for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) flat.push(x, y, x === 2 && y === 2 ? NaN : x >= 4 ? 50 : 0);
  const g = gridTriangulation(Float32Array.from(flat), 6, 5);
  assert.equal(g.skipped, 4 + 4, 'the four cells around the missing point and the four across the jump');
  assert.equal(g.cells, 20 - 8);
  const doc = newDoc();
  const P = []; for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) P.push(x * 2, y * 2, Math.sin(x / 3));
  const pts = add(doc, 'points.feature', { ...packPoints(Float32Array.from(P)), Structured: true, Width: 10, Height: 8 });
  const gm = add(doc, 'rev.gridMesh', { Source: pts });
  await doc.recompute();
  const r = doc.results.get(gm);
  assert.ok(!r.error, r.error?.message);
  assert.equal(r.info.cells, 9 * 7); assert.equal(r.mesh.triangles.length / 3, 2 * 9 * 7);
});

// ───────────────────────── inspection, material

test('inspect element: the deviation at a point of the analysis, blended over the facet', async () => {
  const doc = newDoc();
  const ms = meshObj(doc, sphereMesh(10, 48));
  const ref = add(doc, 'part.sphere', { Radius: 10.5 });
  const dev = add(doc, 'ins.deviation', { Source: ms, Reference: ref, Tolerance: 0.1 });
  await doc.recompute();
  const v = deviationAt(doc, dev, [0, 0, 10.2]);
  assert.ok(v && Math.abs(v.value + 0.5) < 0.05, JSON.stringify(v));
  assert.equal(v.within, false);
  const onMesh = deviationAt(doc, ms, [0, 0, 10]);
  assert.ok(onMesh && Math.abs(onMesh.value + 0.5) < 0.05, 'a hit on the measured mesh reads its analysis');
  assert.equal(deviationAt(doc, ref, [0, 0, 10.5]), null, 'nothing on an object no analysis measures');
});

test('inspect appearance: colours, transparency, the material\'s finish and the nearest look', async () => {
  const doc = newDoc();
  const box = add(doc, 'part.box', {}, { view: { ShapeColor: '#d4a838', Transparency: 0 } });
  await doc.recompute();
  const a = appearanceOf(doc, box);
  assert.equal(a.color, '#d4a838'); assert.equal(a.preset, 'Gold'); assert.equal(a.material, null);
  const app = fakeApp(doc, { selection: [box] });
  await COMMANDS.get('mat.inspectAppearance').run(app);
  assert.ok(app.reports.some(([t]) => /Nearest look: Gold/.test(t)));
});

// ───────────────────────── draft

test('draft: add to construction group, auto-group into a group or a layer, sub-element moves', async () => {
  const doc = newDoc();
  const w = add(doc, 'draft.wire', { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0]] });
  await doc.recompute();
  let app = fakeApp(doc, { selection: [w] });
  const layer = await COMMANDS.get('draft.addConstruction').run(app);
  assert.ok(doc.get(layer).props.Group.includes(w) && doc.get(layer).props.Construction);
  assert.equal(doc.get(w).view.DrawStyle, 'Dashed');
  // Auto-group: a group, then a layer, then none.
  const g = add(doc, 'app.group', { Group: [] });
  app = fakeApp(doc, { form: { target: g } });
  await COMMANDS.get('draft.autoGroup').run(app);
  assert.deepEqual(autoGroupOf(doc), { name: g, kind: 'group' });
  const c = add(doc, 'draft.circle', { Radius: 3 });
  const wall = add(doc, 'arch.wall', { Length: 1000 });
  assert.deepEqual(doc.get(g).props.Group, [c, wall]);
  assert.equal(setAutoGroup(doc, layer).kind, 'layer');
  const c2 = add(doc, 'draft.circle', { Radius: 4 });
  assert.ok(doc.get(layer).props.Group.includes(c2) && !doc.get(g).props.Group.includes(c2));
  assert.equal(setAutoGroup(doc, null), null);
  // Sub-elements: the highlight selects every vertex and edge; then Move moves the picked vertex only.
  await doc.recompute();
  app = fakeApp(doc, { selection: [w] });
  assert.equal(await COMMANDS.get('draft.subelementHighlight').run(app), true);
  assert.equal(app.sel.filter((s) => s.sub.startsWith('Vertex')).length, 3);
  assert.equal(app.sel.filter((s) => s.sub.startsWith('Edge')).length, 2);
  const vtx = app.sel.find((s) => s.sub.startsWith('Vertex') && subPointTargets(doc, [s]).get(w)?.has(2));
  app.sel = [vtx];
  app.form = async ({ fields }) => ({ ...Object.fromEntries(fields.map((f) => [f.key, f.value])), vector: [0, 5, 0] });
  assert.equal(await COMMANDS.get('draft.move').run(app), 1);
  assert.deepEqual(doc.get(w).props.Points, [[0, 0, 0], [10, 0, 0], [10, 15, 0]]);
  // An edge stands for both its ends: scale them about the first point.
  await doc.recompute();
  const edge = [{ obj: w, sub: 'Edge1' }, { obj: w, sub: 'Edge2' }].find((s) => { const t = subPointTargets(doc, [s]).get(w); return t?.has(0) && t?.has(1); });
  app.sel = [edge];
  app.form = async () => ({ factor: 2, center: [0, 0, 0] });
  assert.equal(await COMMANDS.get('draft.scale').run(app), 2);
  assert.deepEqual(doc.get(w).props.Points, [[0, 0, 0], [20, 0, 0], [10, 15, 0]]);
  assert.equal(await COMMANDS.get('draft.subelementHighlight').run(app), false);
  assert.deepEqual(app.sel, [{ obj: w, sub: '' }]);
});

// ───────────────────────── assembly

test('activate assembly: inserted parts go into the active one, shown in the tree', async () => {
  const doc = newDoc();
  const a1 = add(doc, 'asm.assembly', { Group: [] }); const a2 = add(doc, 'asm.assembly', { Group: [] });
  const box = add(doc, 'part.box');
  await doc.recompute();
  let app = fakeApp(doc, { selection: [a2] });
  assert.equal(COMMANDS.get('asm.activate').run(app), a2);
  assert.equal(doc.meta.activeAssembly, a2);
  assert.equal(COMMANDS.get('asm.activate').checked(app), true);
  app = fakeApp(doc, { selection: [box] });
  await COMMANDS.get('asm.insertPart').run(app);
  assert.equal(doc.get(a1).props.Group.length, 0);
  assert.ok(doc.get(a2).props.Group.length >= 1);
  const { treeHtml } = await import('../../src/ui/tree.js');
  assert.match(treeHtml(doc, { expanded: new Set(), L: 'en' }), new RegExp(`active-body[^>]*data-tree-obj="${a2}"`));
  app = fakeApp(doc, { selection: [a2] });
  assert.equal(COMMANDS.get('asm.activate').run(app), null, 'pressed again: off');
});

// ───────────────────────── robot

async function robotDoc() {
  const doc = newDoc();
  doc.addObject('rob.robot', { name: 'Robot', props: { J5: 45, ToolLength: 80 } });
  const A = poseMatrix([900, -150, 500], [0, 180, 0]); const B = poseMatrix([900, 150, 500], [0, 180, 0]); const C = poseMatrix([800, 150, 600], [0, 180, 0]);
  doc.addObject('rob.waypoint', { name: 'W1', label: 'Start', props: { Placement: placementOfMatrix(A), MoveType: 'joint', Speed: 90 } });
  doc.addObject('rob.waypoint', { name: 'W2', props: { Placement: placementOfMatrix(B), MoveType: 'linear', Speed: 300 } });
  doc.addObject('rob.waypoint', { name: 'W3', props: { Placement: placementOfMatrix(C), MoveType: 'joint', Speed: 45 } });
  doc.addObject('rob.trajectory', { name: 'Traj', props: { Robot: 'Robot', Waypoints: ['W1', 'W2', 'W3'] } });
  await doc.recompute();
  return doc;
}

test('tool shape: a shape on the flange, its tip at the tool centre, also during playback', async () => {
  const doc = await robotDoc();
  const before = doc.results.get('Robot').mesh.vertices.length;
  const tool = add(doc, 'part.box', { Length: 10, Width: 10, Height: 80, Placement: { base: [-5, -5, 0], axis: [0, 0, 1], angle: 0 } });
  await doc.recompute();
  const app = fakeApp(doc, { selection: ['Robot', tool] });
  assert.equal(await COMMANDS.get('rob.addToolShape').run(app), tool);
  const r = doc.results.get('Robot');
  assert.ok(!r.error && r.mesh.vertices.length > before && r.toolShape === tool);
  assert.equal(doc.get('Robot').props.ToolLength, 80);
  assert.equal(doc.get(tool).view.Visibility, false);
  // The tool's top corners sit around the TCP (√50 away).
  const tcp = position(r.tcp); const V = r.mesh.vertices; let best = Infinity;
  for (let i = before; i < V.length; i += 3) best = Math.min(best, Math.hypot(V[i] - tcp[0], V[i + 1] - tcp[1], V[i + 2] - tcp[2]));
  near(best, Math.sqrt(50), 1e-3);
  // Playback draws it through the hook too.
  const res = withToolShape({ ...r, mesh: { vertices: new Float32Array(3), triangles: new Uint32Array(0) } }, doc.get('Robot').props, doc);
  assert.ok(res.mesh.vertices.length > 3);
});

test('controller-language programs: compact and full subroutines that read back to the trajectory', async () => {
  const doc = await robotDoc();
  const r = doc.results.get('Traj');
  assert.ok(!r.error, r.error);
  const compact = trajectoryKrl(doc, 'Traj');
  assert.match(compact, /^DEF Trajectory\( \)/);
  assert.match(compact, /BAS \(#INITMOV, 0\)/);
  assert.match(compact, /\r\nEND\r\n$/);
  const moves = parseKrl(compact);
  assert.deepEqual(moves.map((m) => m.type), ['joint', 'linear', 'joint']);
  moves[0].axes.forEach((v, i) => near(v, r.plan.samples[0].q[i], 1e-3));
  const [x, y, z] = moves[1].frame;
  near(x, 900, 1e-3); near(y, 150, 1e-3); near(z, 500, 1e-3);
  assert.match(compact, /\$VEL\.CP = 0\.3000/);
  const full = trajectoryKrl(doc, 'Traj', { full: true });
  assert.match(full, /DECL E6POS XP2 = \{X 900\.000, Y 150\.000, Z 500\.000/);
  assert.match(full, /DECL INT I/);
  assert.match(full, /PTP XHOME_Trajectory ; home\r\nEND/);
  assert.deepEqual(parseKrl(full).map((m) => m.type), ['joint', 'joint', 'linear', 'joint', 'joint']);
  assert.ok(!/kuka/i.test(compact + full), 'no vendor names');
  const app = fakeApp(doc, { selection: ['Traj'] });
  assert.equal(await COMMANDS.get('rob.exportKrlFull').run(app), 'Trajectory.src');
  assert.equal(await COMMANDS.get('rob.exportKrlCompact').run(app), 'Trajectory_compact.src');
  assert.equal(app.saved.length, 2);
  // A long name becomes a valid identifier.
  assert.match(krlProgram('3 axes / test', r.waypoints, r.plan, { base: r.base, tcp: r.tcp }), /^DEF _3_axes_test\( \)/);
});

// ───────────────────────── where the commands are

test('every command has its own registered icon, a toolbar drop-down (no wider rows) and a menu entry', () => {
  const icons = LEFTOVER_COMMANDS.map((id) => COMMANDS.get(id)?.icon);
  assert.equal(new Set(icons).size, LEFTOVER_COMMANDS.length, 'distinct icons');
  for (const [id, ic] of LEFTOVER_COMMANDS.map((x, i) => [x, icons[i]])) {
    assert.ok(COMMANDS.get(id), id);
    assert.ok(ICONS[ic] && hasIcon(ic), `${id}: ${ic}`);
    const bars = [...WORKBENCHES.values()].flatMap((w) => w.toolbars.flatMap((t) => t.items));
    assert.ok(bars.some((it) => it?.flyout?.includes(id)), `${id} is in a drop-down`);
    assert.ok(!bars.includes(id), `${id} does not widen a row`);
    assert.ok(JSON.stringify([...WORKBENCHES.values()].map((w) => w.menus)).includes(`"${id}"`), `${id} is in a menu`);
  }
  for (const k of Object.keys(ICONS)) assert.ok(icons.includes(k), `${k} is used`);
  void meshBounds;
});
