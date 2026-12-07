// The last Sketcher commands (src/cad/sketch-gaps.js, src/wb/sketcher-gaps.js): malformed and partially redundant
// constraints, the axes as elements, internal alignment geometry on and off, the B-spline information overlay,
// copying elements between sketches, the periodic spline by interpolation and where the commands are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSketchGeometry, addLine, addRectangle, addConstraint, analyse, solveSketch, byId, profiles, ORIGIN } from '../../src/cad/sketch.js';
import { addEllipse } from '../../src/cad/sketchtools.js';
import { addBSpline } from '../../src/cad/sketch-parity.js';
import {
  malformedConstraints, partiallyRedundantConstraints, ensureAxis, toggleInternalAlignment, bsplineOverlay, copyElements, pasteElements, parseElements, AXIS_IDS,
} from '../../src/cad/sketch-gaps.js';
import { EXTRA_TOOLS, SKETCH_DISPLAY } from '../../src/view/sketcher-extra.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test('malformed constraints: a missing reference, the wrong kind, the same element twice and no value', () => {
  const s = createSketchGeometry();
  const l1 = addLine(s, 0, 0, 10, 0); const l2 = addLine(s, 0, 5, 10, 5);
  const good = addConstraint(s, { type: 'parallel', a: l1.id, b: l2.id });
  s.constraints.push(
    { id: 'm1', type: 'horizontal', a: 'gone' },
    { id: 'm2', type: 'radius', a: l1.id, value: 3 },
    { id: 'm3', type: 'perpendicular', a: l1.id, b: l1.id },
    { id: 'm4', type: 'distance', a: l1.id, value: 'x' },
    { id: 'm5', type: 'fix', a: l1.p1 },
  );
  assert.deepEqual(malformedConstraints(s), ['m1', 'm2', 'm3', 'm4', 'm5']);
  assert.ok(!malformedConstraints(s).includes(good.id));
});

test('partially redundant: a coincidence partly said by a point-on-line; the point-on-line is fully redundant', () => {
  const s = createSketchGeometry();
  const l = addLine(s, 0, 0, 10, 0);
  addConstraint(s, { type: 'fix', a: l.p1, x: 0, y: 0 }); addConstraint(s, { type: 'fix', a: l.p2, x: 10, y: 0 });
  const q = { id: 'q', type: 'point', x: 10, y: 0, standalone: true }; s.entities.push(q);
  const co = addConstraint(s, { type: 'coincident', a: 'q', b: l.p2 });
  const on = addConstraint(s, { type: 'pointOnLine', a: 'q', b: l.id });
  const part = partiallyRedundantConstraints(s);
  assert.ok(part.includes(co.id), `coincident is partial (${part})`);
  assert.ok(!part.includes(on.id), 'point on line is fully redundant, not partial');
  s.constraints = s.constraints.filter((c) => c.id !== on.id);
  assert.deepEqual(partiallyRedundantConstraints(s), []);
});

test('the axes: fixed helper lines through the origin a point can be put on, not part of any profile', () => {
  const s = createSketchGeometry();
  addRectangle(s, 2, 3, 12, 8);
  const h = ensureAxis(s, 'h'); const v = ensureAxis(s, 'v');
  assert.equal(h.id, AXIS_IDS.h); assert.equal(ensureAxis(s, 'h'), h, 'made once');
  assert.equal(byId(s, h.p1).y, 0); assert.equal(byId(s, v.p2).x, 0);
  const p = { id: 'pp', type: 'point', x: 4, y: 3.5, standalone: true }; s.entities.push(p);
  addConstraint(s, { type: 'pointOnLine', a: 'pp', b: h.id });
  assert.ok(solveSketch(s).ok);
  near(byId(s, 'pp').y, 0);
  near(byId(s, h.p1).y, 0); near(byId(s, h.p2).y, 0);
  const loops = profiles(s);
  assert.equal(loops.length, 1, 'only the rectangle makes a profile');
});

test('internal alignment as a switch: ellipse axes and foci, B-spline pole circles that keep the freedom', () => {
  const s = createSketchGeometry();
  const el = addEllipse(s, 0, 0, 10, 5);
  const n0 = s.entities.length;
  assert.deepEqual(toggleInternalAlignment(s, el.id), { added: 4 });
  assert.equal(s.constraints.filter((c) => c.type === 'internalAlignment').length, 4);
  assert.deepEqual(toggleInternalAlignment(s, el.id), { removed: 4 });
  assert.equal(s.entities.length, n0); assert.equal(s.constraints.length, 0);
  const b = addBSpline(s, [[0, 0], [5, 8], [10, -4], [15, 3]]);
  const dof = analyse(s).dof;
  assert.deepEqual(toggleInternalAlignment(s, b.id), { added: 4 });
  const circles = s.entities.filter((e) => e.type === 'circle');
  assert.equal(circles.length, 4);
  assert.deepEqual(circles.map((c) => c.c), [...new Set(b.pts)], 'centred on the poles');
  assert.equal(analyse(s).dof, dof, 'pole circles add no freedom');
  assert.equal(analyse(s).redundant, 0);
  assert.deepEqual(toggleInternalAlignment(s, b.id), { removed: 4 });
  assert.ok(b.pts.every((id) => byId(s, id)), 'the control points stay');
  assert.equal(s.entities.filter((e) => e.type === 'circle').length, 0);
});

test('B-spline information: degree, end knots with multiplicity degree + 1, poles of weight 1', () => {
  const s = createSketchGeometry();
  const b = addBSpline(s, [[0, 0], [5, 8], [10, -4], [15, 3], [20, 0]]);
  const info = bsplineOverlay(s, b);
  assert.equal(info.degree, 3);
  assert.equal(info.knots[0].m, 4); assert.equal(info.knots.at(-1).m, 4);
  near(info.knots[0].at[0], 0); near(info.knots.at(-1).at[0], 20);
  assert.equal(info.poles.length, 5); assert.ok(info.poles.every((p) => p.weight === 1));
  assert.deepEqual(Object.keys(SKETCH_DISPLAY.bs), ['degree', 'polygon', 'comb', 'knots', 'weights']);
});

test('copy between sketches: a constrained rectangle into another sketch, the same shape with new ids', () => {
  const a = createSketchGeometry();
  const lines = addRectangle(a, 0, 0, 10, 4);
  const ids = (Array.isArray(lines) ? lines : a.entities.filter((e) => e.type === 'line')).map((l) => l.id ?? l);
  addConstraint(a, { type: 'fix', a: byId(a, ids[0]).p1, x: 0, y: 0 });
  const clip = parseElements(JSON.stringify(copyElements(a, ids)));
  assert.ok(clip, 'the clipboard text reads back');
  assert.equal(clip.entities.filter((e) => e.type === 'line').length, 4);
  assert.equal(clip.entities.filter((e) => e.type === 'point').length, 4);
  const b = createSketchGeometry();
  const made = pasteElements(b, clip);
  assert.equal(made.length, 8);
  assert.ok(made.every((id) => !byId(a, id)), 'new ids');
  assert.equal(b.constraints.length, a.constraints.length, 'the constraints come along');
  assert.ok(solveSketch(b).ok);
  assert.equal(profiles(b).length, 1);
  // Pasted with an offset (into the same sketch): moved, and the fix does not come along.
  const before = a.constraints.length;
  pasteElements(a, clip, { dx: 5, dy: 5 });
  assert.equal(a.constraints.length, before * 2 - 1);
  assert.equal(parseElements('{"objects":[]}'), null);
  assert.ok(!copyElements(a, [ORIGIN]).entities.length, 'the origin is never copied');
});

test('periodic spline by interpolation: three clicked points close into one smooth loop', () => {
  const s = createSketchGeometry();
  const tool = EXTRA_TOOLS.get('splinePeriodic');
  let committed = null;
  const ed = {
    sketch: s, pending: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 8 }], selection: [],
    pointAt(q) { const p = { id: `p${q.x}_${q.y}`, type: 'point', x: q.x, y: q.y }; s.entities.push(p); return p.id; },
    solve() {}, commit(label) { committed = label; }, render() {},
  };
  assert.equal(tool.finish(ed), true);
  const sp = s.entities.find((e) => e.type === 'spline');
  assert.equal(sp.pts.length, 4); assert.equal(sp.pts[0], sp.pts.at(-1), 'closed');
  assert.equal(committed, 'op.spline');
  assert.equal(profiles(s).length, 1);
});

test('the commands are in the Sketcher menus and toolbar drop-downs, labelled in both languages', () => {
  const wb = WORKBENCHES.get('sketcher');
  const inMenus = new Set();
  const walk = (items) => { for (const it of items ?? []) { if (typeof it === 'string') inMenus.add(it); else if (it?.sub) walk(it.sub.items); } };
  for (const m of wb.menus) walk(m.items);
  const inBars = new Set(wb.toolbars.flatMap((b) => b.items).flatMap((it) => (typeof it === 'string' ? [it] : it?.flyout ?? [])));
  for (const id of ['sk.arcOverlay', 'sk.bsShowDegree', 'sk.bsShowPolygon', 'sk.bsShowComb', 'sk.bsShowKnots', 'sk.bsShowWeights', 'sk.bsShowAll', 'sk.splinePeriodic', 'sk.renderingOrder',
    'sk.switchVirtualSpace', 'sk.restoreInternalAlignment', 'sk.selectHorizontalAxis', 'sk.selectVerticalAxis', 'sk.selectMalformed', 'sk.selectPartiallyRedundant']) {
    const c = COMMANDS.get(id);
    assert.ok(c?.ko && c.en && c.tipKo && c.tipEn, `${id} labelled`);
    assert.ok(inMenus.has(id), `${id} in a menu`);
    assert.ok(inBars.has(id), `${id} in a toolbar drop-down`);
  }
});
