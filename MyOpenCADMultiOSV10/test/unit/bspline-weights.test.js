// Weighted (rational) B-splines in the sketcher (src/cad/bspline.js homogeneous form, src/cad/sketch-parity.js
// setPoleWeight, src/wb/sketcher-parity.js "Set control point weight"): a quarter circle made exactly by weights,
// the editing tools keeping the curve and its weights, the profile built by the kernel as a true arc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSketchGeometry, addLine, byId, polyline, profiles, endCurvature, splinePieces } from '../../src/cad/sketch.js';
import { addBSpline, setPoleWeight, poleWeights, insertKnotAt, increaseDegree, decreaseDegree, hsplineOf, joinCurves } from '../../src/cad/sketch-parity.js';
import { bsplineOverlay } from '../../src/cad/sketch-gaps.js';
import { isRational, rationalPieces, evaluateRational, homogeneousOf, toBeziers, splineOf } from '../../src/cad/bspline.js';
import { sketchDrawing } from '../../src/cad/features.js';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const H = Math.SQRT1_2;

/** A quarter of the unit circle: poles (1,0), (1,1), (0,1), the middle one weighted √2/2. */
function quarter() {
  const s = createSketchGeometry();
  const b = addBSpline(s, [[1, 0], [1, 1], [0, 1]], { degree: 2 });
  setPoleWeight(s, b.id, 1, H);
  return { s, b };
}

test('weights: none stored while all are 1; a weight makes the curve rational; 1 again removes them; a weight must be positive', () => {
  const s = createSketchGeometry();
  const b = addBSpline(s, [[0, 0], [5, 8], [10, 0]], { degree: 2 });
  assert.equal(b.bspline.weights, undefined);
  assert.deepEqual(poleWeights(s, b), [1, 1, 1]);
  setPoleWeight(s, b.id, 1, 3);
  assert.deepEqual(b.bspline.weights, [1, 3, 1]);
  assert.ok(isRational(b.bspline));
  setPoleWeight(s, b.id, 1, 1);
  assert.equal(b.bspline.weights, undefined);
  assert.throws(() => setPoleWeight(s, b.id, 0, 0), /positive/);
  assert.equal(setPoleWeight(s, b.id, 7, 2), null, 'no such pole');
});

test('a weighted quadratic is an exact quarter circle (every drawn point on radius 1); a bigger weight pulls the curve to its pole', () => {
  const { s, b } = quarter();
  for (const [x, y] of polyline(s, b)) near(Math.hypot(x, y), 1, 1e-12);
  const pcs = splinePieces(s, b);
  assert.equal(pcs.length, 1);
  assert.deepEqual(pcs[0].w.map((w) => Math.round(w * 1e12) / 1e12), [1, Math.round(H * 1e12) / 1e12, 1]);
  // The curvature at both ends is that of the unit circle (weights included).
  const P = (id) => { const p = byId(s, id); return [p.x, p.y]; };
  near(Math.abs(endCurvature(b, b.pts[0], P)), 1, 1e-12);
  near(Math.abs(endCurvature(b, b.pts.at(-1), P)), 1, 1e-12);
  // The middle of the curve moves towards (1, 1) as the weight grows.
  const mid = (w) => { setPoleWeight(s, b.id, 1, w); const h = hsplineOf(s, b); return evaluateRational(h, 0.5); };
  const d = (p) => Math.hypot(p[0] - 1, p[1] - 1);
  assert.ok(d(mid(4)) < d(mid(H)) && d(mid(H)) < d(mid(0.2)));
});

test('the editing tools keep a weighted curve and its weights: insert knot, raise degree (exact), lower degree (close)', () => {
  const s = createSketchGeometry();
  const b = addBSpline(s, [[0, 0], [4, 9], [9, -3], [14, 6], [20, 0]], { degree: 3 });
  setPoleWeight(s, b.id, 1, 2.5); setPoleWeight(s, b.id, 3, 0.4);
  const along = () => { const h = hsplineOf(s, b); const a = h.knots[h.degree]; const z = h.knots[h.knots.length - 1 - h.degree]; return Array.from({ length: 41 }, (_, i) => evaluateRational(h, a + ((z - a) * i) / 40)); };
  const before = along();
  const same = (pts, tol) => pts.forEach((p, i) => near(Math.hypot(p[0] - before[i][0], p[1] - before[i][1]), 0, tol));
  insertKnotAt(s, b.id, 0.37);
  assert.equal(b.pts.length, 6); assert.equal(b.bspline.weights.length, 6);
  same(along(), 1e-9);
  increaseDegree(s, b.id);
  assert.equal(b.bspline.degree, 4); assert.ok(isRational(b.bspline));
  same(along(), 1e-7);
  decreaseDegree(s, b.id);
  assert.equal(b.bspline.degree, 3); assert.ok(isRational(b.bspline), 'still weighted');
});

test('the information overlay and the Bézier pieces: weights shown per pole; pieces of a weighted spline equal knot-split homogeneous pieces', () => {
  const { s, b } = quarter();
  const info = bsplineOverlay(s, b);
  assert.deepEqual(info.poles.map((p) => p.weight), [1, Number(H.toPrecision(12)), 1]);
  near(Math.hypot(...info.degreeAt), 1, 1e-12);
  // A periodic weighted spline: as many weights as distinct control points, the closing piece weighted too.
  const p = addBSpline(s, [[0, 0], [10, 0], [10, 10], [0, 10]], { degree: 3, periodic: true });
  setPoleWeight(s, p.id, 2, 5);
  assert.equal(p.bspline.weights.length, 4);
  const pcs = splinePieces(s, p);
  assert.equal(pcs.length, 4);
  assert.ok(pcs.some((pc) => pc.w.some((w) => Math.abs(w - 1) > 1e-6)));
  // Unweighted: rationalPieces is the plain Bézier split with weights 1.
  const pts = [[0, 0], [3, 4], [6, 0], [9, 4]];
  const plain = toBeziers(splineOf(pts, { degree: 2 }));
  const rat = rationalPieces(pts, { degree: 2 });
  assert.equal(rat.length, plain.length);
  rat.forEach((pc, i) => { assert.ok(pc.w.every((w) => w === 1)); pc.P.forEach((q, k) => { near(q[0], plain[i][k][0]); near(q[1], plain[i][k][1]); }); });
  assert.equal(homogeneousOf(pts, { degree: 2, weights: [1, 2, 1, 1] }).ctrl[1][2], 2);
});

test('joining a weighted curve to a line keeps the weighted part exact', () => {
  const { s, b } = quarter();
  const l = addLine(s, 0, 1, -2, 1, { from: b.pts.at(-1) });
  const j = joinCurves(s, b.id, l.id);
  assert.ok(j && isRational(j.bspline));
  const pts = polyline(s, j);
  const arc = pts.filter(([x]) => x > 1e-9);
  assert.ok(arc.length > 4);
  for (const [x, y] of arc) near(Math.hypot(x, y), 1, 1e-9);
});

test('a profile closed by a weighted spline is built by the kernel as a true quarter disc (area π/4)', async () => {
  await loadKernel();
  const { s, b } = quarter();
  addLine(s, 0, 1, 0, 0, { from: b.pts.at(-1) });
  const o = s.entities.find((e) => e.type === 'line');
  addLine(s, 0, 0, 1, 0, { from: o.p2, to: b.pts[0] });
  const loops = profiles(s);
  assert.equal(loops.length, 1);
  assert.ok(loops[0].outer.segs.some((g) => g.kind === 'pieces'), 'the spline goes as rational pieces');
  const R = rep();
  const face = sketchDrawing(s).sketchOnPlane('XY').face();
  near(R.measureArea(face), Math.PI / 4, 1e-9);
});

test('Set control point weight: in the B-spline menu and toolbar drop-down, labelled in both languages', () => {
  const c = COMMANDS.get('sk.bsPoleWeight');
  assert.ok(c?.ko && c.en && c.tipKo && c.tipEn && c.icon);
  const wb = WORKBENCHES.get('sketcher');
  const inMenus = new Set();
  const walk = (items) => { for (const it of items ?? []) { if (typeof it === 'string') inMenus.add(it); else if (it?.sub) walk(it.sub.items); } };
  for (const m of wb.menus) walk(m.items);
  assert.ok(inMenus.has('sk.bsPoleWeight'));
  assert.ok(wb.toolbars.flatMap((bar) => bar.items).some((it) => typeof it === 'object' && it.flyout?.includes('sk.bsPoleWeight')));
});
