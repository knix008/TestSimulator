// Surface workbench: every surface type builds the right geometry on the kernel, and the commands take their
// references from the selection.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { COMMANDS, workbench, command } from '../../src/wb/registry.js';
import { hasIcon } from '../../src/icons.js';
import '../../src/wb/part.js';
import '../../src/wb/surface.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'S' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); return r; }
const add = (doc, type, props = {}) => doc.addObject(type, { props }).name;
const area = (doc, n) => rep().measureArea(doc.results.get(n).shape);
const whole = (obj) => ({ obj, subs: [] });
const at = (z) => ({ base: [0, 0, z], axis: [0, 0, 1], angle: 0 });

test('filling: a patch inside four lines, a G1 patch tangent to a sphere, and a fallback when tangency cannot hold', async () => {
  const doc = newDoc();
  const pts = [[0, 0, 0], [10, 0, 0], [10, 10, 3], [0, 10, 0]];
  const lines = pts.map((p, i) => add(doc, 'part.line', { Start: p, End: pts[(i + 1) % 4] }));
  const f = add(doc, 'srf.filling', { Boundary: lines.map(whole) });
  await build(doc);
  assert.equal(doc.results.get(f).shape.faces.length, 1);
  assert.ok(area(doc, f) > 100 && area(doc, f) < 110, `area ${area(doc, f)}`);
  // A sphere with its top cut off: the circle closed by a flat patch (C0) and by one tangent to the sphere (G1).
  const ball = add(doc, 'part.sphere', { Radius: 10 });
  const lid = add(doc, 'part.box', { Length: 40, Width: 40, Height: 20, Placement: { base: [-20, -20, 5], axis: [0, 0, 1], angle: 0 } });
  const cut = add(doc, 'part.cut', { Base: ball, Tool: lid });
  await build(doc);
  const rim = doc.results.get(cut).shape.edges.findIndex((e) => e.geomType === 'CIRCLE' && Math.abs(e.startPoint.z - 5) < 1e-6) + 1;
  const flat = add(doc, 'srf.filling', { Boundary: [{ obj: cut, subs: [`Edge${rim}`] }] });
  const round = add(doc, 'srf.filling', { Boundary: [{ obj: cut, subs: [`Edge${rim}`] }], Continuity: 'G1' });
  await build(doc);
  near(area(doc, flat), Math.PI * 75, 1e-3);
  assert.ok(area(doc, round) > Math.PI * 75 * 1.2, `G1 bulges: ${area(doc, round)}`);
  // Tangency that cannot be met (walls at right angles all round) falls back to a plain patch with a warning.
  const box = add(doc, 'part.box', {});
  await build(doc);
  const shape = doc.results.get(box).shape;
  const top = shape.faces.find((fc) => fc.normalAt(fc.center).z > 0.9);
  const subs = top.edges.map((e) => `Edge${shape.edges.findIndex((x) => x.wrapped.IsSame(e.wrapped)) + 1}`);
  const patch = add(doc, 'srf.filling', { Boundary: [{ obj: box, subs }], Continuity: 'G2' });
  await build(doc);
  near(area(doc, patch), 100, 1e-4);
});

test('sections and ruled: frustum skins through two circles and straight between two lines', async () => {
  const doc = newDoc();
  const c1 = add(doc, 'part.circle', { Radius: 5, Placement: at(0) });
  const c2 = add(doc, 'part.circle', { Radius: 3, Placement: at(10) });
  const s = add(doc, 'srf.sections', { Sections: [whole(c1), whole(c2)], Ruled: true });
  await build(doc);
  near(area(doc, s), Math.PI * 8 * Math.hypot(10, 2), 1e-4);
  assert.equal(doc.get(c1).view.Visibility, true, 'adding by property does not hide (the command does)');
  const l1 = add(doc, 'part.line', { Start: [0, 0, 0], End: [10, 0, 0] });
  const l2 = add(doc, 'part.line', { Start: [0, 4, 3], End: [10, 4, 3] });
  const r = add(doc, 'srf.ruled', { Curve1: whole(l1), Curve2: whole(l2) });
  await build(doc);
  near(area(doc, r), 50, 1e-6);
});

test('extend face grows a square on every side; blend curve leaves both edges along their tangents', async () => {
  const doc = newDoc();
  const plane = add(doc, 'part.plane', { Length: 10, Width: 10 });
  const ext = add(doc, 'srf.extend', { Face: { obj: plane, subs: ['Face1'] }, Length: 2 });
  await build(doc);
  near(area(doc, ext), 196, 1e-6);
  doc.setProp(ext, 'ExtendVMax', false);
  doc.setProp(ext, 'ExtendVMin', false);
  await build(doc);
  near(area(doc, ext), 140, 1e-6);
  const a = add(doc, 'part.line', { Start: [0, 0, 0], End: [10, 0, 0] });
  const b = add(doc, 'part.line', { Start: [20, 5, 0], End: [30, 5, 0] });
  const bl = add(doc, 'srf.blendCurve', { Edge1: { obj: a, subs: ['Edge1'] }, Edge2: { obj: b, subs: ['Edge1'] } });
  await build(doc);
  const e = doc.results.get(bl).shape;
  assert.deepEqual(e.startPoint.toTuple().map(Math.round), [10, 0, 0]);
  assert.deepEqual(e.endPoint.toTuple().map(Math.round), [20, 5, 0]);
  const t0 = e.tangentAt(0).toTuple(); const t1 = e.tangentAt(1).toTuple();
  near(Math.abs(t0[1]) + Math.abs(t0[2]), 0, 1e-9);
  near(Math.abs(t1[1]) + Math.abs(t1[2]), 0, 1e-9);
});

test('sew: two planes share an edge; the faces of a box make a solid again', async () => {
  const doc = newDoc();
  const p1 = add(doc, 'part.plane', { Length: 10, Width: 10 });
  const p2 = add(doc, 'part.plane', { Length: 10, Width: 10, Placement: { base: [10, 0, 0], axis: [0, 1, 0], angle: -30 } });
  const sewn = add(doc, 'srf.sew', { Shapes: [p1, p2] });
  await build(doc);
  assert.equal(doc.results.get(sewn).freeEdges, 6);
  assert.equal(doc.results.get(sewn).shape.faces.length, 2);
  const box = add(doc, 'part.box', {});
  const solid = add(doc, 'srf.sew', { Shapes: [box], MakeSolid: true });
  await build(doc);
  near(rep().measureVolume(doc.results.get(solid).shape), 1000, 1e-6);
});

test('curve on surface: a line projected onto a sphere lies on it', async () => {
  const doc = newDoc();
  const sphere = add(doc, 'part.sphere', { Radius: 10 });
  const line = add(doc, 'part.line', { Start: [-5, -2, 20], End: [5, 3, 20] });
  const c = add(doc, 'srf.curveOnSurface', { Curve: whole(line), Surface: { obj: sphere, subs: ['Face1'] }, Samples: 30 });
  await build(doc);
  const e = doc.results.get(c).shape;
  for (const t of [0, 0.25, 0.5, 0.75, 1]) near(Math.hypot(...e.pointAt(t).toTuple()), 10, 1e-3);
  assert.ok(doc.results.get(c).value > 9, 'the reported projection distance');
});

test('cut faces: a square split by a cylinder, keeping all, the inside or the outside', async () => {
  const doc = newDoc();
  const plane = add(doc, 'part.plane', { Length: 10, Width: 10 });
  const cyl = add(doc, 'part.cylinder', { Radius: 3, Height: 10, Placement: { base: [5, 5, -5], axis: [0, 0, 1], angle: 0 } });
  const all = add(doc, 'srf.cutFaces', { Faces: plane, Tool: cyl });
  const inside = add(doc, 'srf.cutFaces', { Faces: plane, Tool: cyl, Keep: 'Inside' });
  const outside = add(doc, 'srf.cutFaces', { Faces: plane, Tool: cyl, Keep: 'Outside' });
  await build(doc);
  assert.equal(doc.results.get(all).shape.faces.length, 2);
  near(area(doc, inside), Math.PI * 9, 1e-4);
  near(area(doc, outside), 100 - Math.PI * 9, 1e-4);
});

test('surface commands take their references from the selection', async () => {
  const doc = newDoc();
  const a = add(doc, 'part.line', { Start: [0, 0, 0], End: [10, 0, 0] });
  const b = add(doc, 'part.line', { Start: [0, 5, 2], End: [10, 5, 2] });
  await build(doc);
  const created = [];
  const app = {
    sel: [{ obj: a, sub: '' }, { obj: b, sub: '' }],
    hasDoc: () => true, doc: () => doc, lang: () => 'en',
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))], selection: () => app.sel,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    create: async (type, { props }) => { const o = doc.addObject(type, { props }); created.push(o.name); return o.name; },
  };
  assert.ok(command('srf.ruled').enabled(app));
  const r = await command('srf.ruled').run(app);
  assert.deepEqual(doc.get(r).props.Curve1, { obj: a, subs: [] });
  assert.ok(command('srf.blendCurve').enabled(app));
  assert.ok(!command('srf.extend').enabled(app), 'needs a face');
  app.sel = [{ obj: a, sub: 'Edge1' }, { obj: b, sub: 'Edge1' }];
  const s = await command('srf.sections').run(app);
  assert.deepEqual(doc.get(s).props.Sections, [{ obj: a, subs: ['Edge1'] }, { obj: b, subs: ['Edge1'] }]);
  await build(doc);
  near(area(doc, s), 10 * Math.hypot(5, 2), 1e-6);
});

test('the surface workbench: commands, icons and texts', () => {
  const wb = workbench('surface');
  assert.equal(wb.order, 25);
  assert.equal(wb.icon, 'srfWorkbench');
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('srf.'));
  assert.equal(ids.length, 8);
  for (const id of ids) {
    const c = command(id);
    assert.ok(c.icon.startsWith('srf') && hasIcon(c.icon), `${id}: ${c.icon}`);
    assert.ok(/[가-힣]/.test(c.ko) && c.en && c.tipKo && c.tipEn, `${id}: texts`);
  }
});
