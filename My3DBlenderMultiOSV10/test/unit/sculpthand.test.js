// What the reference cannot be run for without a window (weight strokes, expand, mask by colour, pivots, the cloth filter), checked against its
// formulas worked out by hand on small meshes.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Matrix4 } from 'three';
import { ESSENTIAL_BRUSHES, paintOf, setBrushValue } from '../../src/core/brushes.js';
import { localView } from '../../src/core/brushview.js';
import { createDefaultScene } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';

/** A flat grid of n × n points `h` apart around the origin. */
function grid(n, h) {
  const verts = [];
  const faces = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) verts.push([(i - (n - 1) / 2) * h, (j - (n - 1) / 2) * h, 0]);
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const q = j * n + i; faces.push([q, q + 1, q + n + 1, q + n]); }
  return { verts, faces };
}
function scene(mesh, mode = 'SCULPT') {
  const doc = createDefaultScene();
  const obj = doc.objects.find((o) => o.type === 'MESH');
  Object.assign(obj.data, { uvs: null, faceMat: null, loose: [], smooth: true }, structuredClone(mesh));
  Object.assign(obj, { loc: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], modifiers: [] });
  doc.activeId = obj.id;
  doc.selected = [obj.id];
  doc.mode = mode;
  const view = localView(new Matrix4().makeOrthographic(-1.5, 1.5, 1.5, -1.5, -10, 10), 600, 600);
  return { ctx: { doc, images: {}, paintView: () => view }, doc, obj, mesh: obj.data, view };
}
const near = (a, b, what, room = 1e-6) => assert.ok(Math.abs(a - b) <= room, `${what}: ${a}, by hand ${b}`);
const pointer = (view, p) => { const [x, y] = view.project(p); return [x, view.height - y]; };

describe('weight strokes by the reference\'s formulas', () => {
  // Two quads side by side: 0 1 2 below, 3 4 5 above; one dab over all of it at half strength with an even falloff.
  const strip = { verts: [[-0.1, 0, 0], [0, 0, 0], [0.1, 0, 0], [-0.1, 0.1, 0], [0, 0.1, 0], [0.1, 0.1, 0]], faces: [[0, 1, 4, 3], [1, 2, 5, 4]] };
  const dab = (type, weights, values = {}) => {
    const { ctx, doc, mesh, view } = scene({ ...strip, vgroups: [{ name: 'A', w: Object.fromEntries(weights.map((w, v) => [v, w])) }], activeGroup: 0 }, 'WEIGHT_PAINT');
    Object.assign(paintOf(doc).unified, { useSize: false, useStrength: false, useWeight: false });
    paintOf(doc).active.WEIGHT = ESSENTIAL_BRUSHES.find((b) => b.mode === 'WEIGHT' && b.values.type === type).id;
    for (const [key, value] of Object.entries({ strength: 0.5, weight: 0.8, curvePreset: 'CONSTANT', radius: 2, lockSize: 'SCENE', adjustStrength: false, pressureStrength: false, accumulate: false, ...values })) setBrushValue(doc, 'WEIGHT', key, value);
    run(ctx, 'paint.weight_paint', { stroke: [{ mouse: pointer(view, [0, 0.05, 0]), pressure: 1 }], override_location: true });
    return mesh.verts.map((_, v) => mesh.vgroups[0].w[v] ?? 0);
  };

  test('drawing blends the weight in: mix, add, subtract, multiply, lighten and darken', () => {
    // w' = w + (blend(w, 0.8) − w) · 0.5, from w = 0.4.
    const by = { MIX: 0.6, ADD: 0.8, SUB: 0, MUL: 0.36, LIGHTEN: 0.6, DARKEN: 0.4 };
    for (const [blend, want] of Object.entries(by)) near(dab('DRAW', [0.4, 0.4, 0.4, 0.4, 0.4, 0.4], { blend })[1], want, blend);
  });
  test('blur takes the mean over the corners of the faces around each vertex, from the weights before the dab', () => {
    // Weights 0 1 0 / 0 1 0. Vertex 0: corners of its face 0,1,1,0 → ½; vertex 1: both faces, 4 of 8 corners at 1 → ½. Halfway there.
    const w = dab('BLUR', [0, 1, 0, 0, 1, 0]);
    [0.25, 0.75, 0.25, 0.25, 0.75, 0.25].forEach((want, v) => near(w[v], want, `vertex ${v}`));
  });
  test('average draws every weight halfway to the mean under the brush', () => {
    // Mean ⅓: 0 → ⅙, 1 → ⅔.
    const w = dab('AVERAGE', [0, 1, 0, 0, 1, 0]);
    [1 / 6, 2 / 3, 1 / 6, 1 / 6, 2 / 3, 1 / 6].forEach((want, v) => near(w[v], want, `vertex ${v}`));
  });
});

describe('expand by the reference\'s formulas', () => {
  // 11 × 11 points 0.1 apart; the middle is vertex 60, a point (i, j) steps away lies √(i² + j²) · 0.1 off.
  const lattice = [];
  for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) lattice.push([i, j]);
  const grow = (p) => { const s = scene(grid(11, 0.1)); run(s.ctx, 'sculpt.expand', { target: 'MASK', vertex: 60, ...p }); return s; };
  const count = (mask) => mask.filter((x) => x > 0.5).length;

  test('spherical and geodesic reach take in what lies within the distance, along the surface for geodesic', () => {
    const within = lattice.filter(([i, j]) => i * i + j * j <= 6.25).length;
    assert.equal(within, 21);
    for (const falloff_type of ['SPHERICAL', 'GEODESIC']) {
      const { mesh } = grow({ falloff_type, distance: 0.25 });
      assert.equal(count(mesh.mask), within, falloff_type);
      lattice.forEach(([i, j], v) => assert.equal(mesh.mask[v], i * i + j * j <= 6.25 ? 1 : 0, `${falloff_type} (${i}, ${j})`));
    }
  });
  test('a gradient falls from 1 at the start to 0 at the distance: 1 − d / distance', () => {
    const { mesh } = grow({ falloff_type: 'GEODESIC', distance: 0.25, use_falloff_gradient: true });
    const at = (i, j) => mesh.mask[(j + 5) * 11 + i + 5];
    near(at(0, 0), 1, 'start');
    near(at(1, 0), 0.6, '(1, 0)', 1e-6);
    near(at(2, 0), 0.2, '(2, 0)', 1e-6);
    near(at(1, 1), 1 - Math.SQRT2 * 0.1 / 0.25, '(1, 1)', 1e-6);
    near(at(2, 1), 1 - Math.sqrt(5) * 0.1 / 0.25, '(2, 1)', 1e-6);
    near(at(2, 2), 0, '(2, 2)');
  });
  test('steps along edges, with or without the diagonals of faces', () => {
    assert.equal(count(grow({ falloff_type: 'TOPOLOGY', distance: 2 }).mesh.mask), 13); // |i| + |j| ≤ 2
    assert.equal(count(grow({ falloff_type: 'TOPOLOGY_DIAGONALS', distance: 2 }).mesh.mask), 25); // both ≤ 2
  });
  test('inverted, in waves, into a face set, and the pivot goes to the rim', () => {
    const inverted = grow({ falloff_type: 'SPHERICAL', distance: 0.25, invert: true }).mesh.mask;
    assert.equal(count(inverted), 121 - 21);
    // Two waves: the farthest corner is √50 · 0.1 off, so a wave is half that long; taken: d mod wave ≤ 0.1.
    const wave = Math.sqrt(50) * 0.1 / 2;
    const waves = lattice.filter(([i, j]) => (Math.hypot(i, j) * 0.1) % wave <= 0.1 + 1e-9).length;
    assert.equal(waves, 41); // 5 within 0.1, 32 between 0.354 and 0.454 (i² + j² = 13, 16, 17, 18, 20), the 4 far corners where the second wave ends
    assert.equal(count(grow({ falloff_type: 'SPHERICAL', distance: 0.1, loop_count: 2 }).mesh.mask), waves);
    // Faces whose four corners are all within reach: the 4 in the middle and 2 on each side.
    const { mesh } = grow({ target: 'FACE_SETS', falloff_type: 'SPHERICAL', distance: 0.25 });
    assert.equal(mesh.faceSets.filter((s) => s !== 1).length, 12);
    const { obj } = grow({ falloff_type: 'SPHERICAL', distance: 0.25, vertex: 62 });
    obj.sculptPivot.forEach((x, k) => near(x, [0.2, 0, 0][k], 'pivot'));
  });
});

describe('mask by colour, pivots and the cloth filter by the reference\'s formulas', () => {
  test('mask by colour: 1 − colour distance / threshold, only what is connected with Contiguous, inverted, kept', () => {
    // Colours along x: red = x + 0.5, so 0.1 apart per column; picked in the middle (red 0.5); threshold 0.35.
    const base = grid(5, 0.1);
    const colors = base.verts.map(([x]) => [x + 0.5, 0, 0]);
    const pick = (p, change = null, mask = null) => {
      const s = scene({ ...base, colors: colors.map((c, v) => (change?.(v) ? [1, 1, 1] : c)), mask }, 'SCULPT');
      run(s.ctx, 'sculpt.mask_by_color', { location: pointer(s.view, [0, 0, 0]), threshold: 0.35, ...p });
      return s.mesh.mask;
    };
    const plain = pick({});
    [0.4286, 0.7143, 1, 0.7143, 0.4286].forEach((want, i) => near(plain[10 + i], want, `column ${i}`, 1e-4));
    // A white column at x = 0.1 is too far off; behind it nothing is reached when only what is connected counts.
    const wall = (v) => v % 5 === 3;
    assert.equal(pick({ contiguous: true }, wall)[14], 0);
    near(pick({}, wall)[14], 0.4286, 'not contiguous', 1e-4);
    near(pick({ invert: true })[11], 1 - 0.7143, 'inverted', 1e-4);
    near(pick({ preserve_previous_mask: true }, null, base.verts.map(() => 0.9))[11], 0.9, 'kept', 1e-9);
  });
  test('pivots: the origin, the middle of what is not masked weighted by how little, and the middle of the mask\'s border', () => {
    const base = grid(5, 0.1);
    // Mask by column x = −0.2 … 0.2: 1, 1, ½, ¼, 0.
    const mask = base.verts.map(([x]) => ({ '-0.2': 1, '-0.1': 1, 0: 0.5, 0.1: 0.25, 0.2: 0 })[String(Math.round(x * 10) / 10)]);
    const pivot = (mode) => { const s = scene({ ...base, mask }); run(s.ctx, 'sculpt.set_pivot_position', { mode }); return s.obj.sculptPivot; };
    pivot('ORIGIN').forEach((x) => near(x, 0, 'origin'));
    // Σ x(1 − m) / Σ (1 − m) = (0·½ + 0.1·¾ + 0.2·1) / (½ + ¾ + 1) = 0.275 / 2.25.
    pivot('UNMASKED').forEach((x, k) => near(x, [0.275 / 2.25, 0, 0][k], 'unmasked', 1e-9));
    // The border: what is partly masked, the columns at 0 and 0.1.
    pivot('BORDER').forEach((x, k) => near(x, [0.05, 0, 0][k], 'border', 1e-9));
  });
  test('cloth filter gravity: each step the speed loses its damping share and gains 0.01 · strength / mass', () => {
    for (const [n, mass, damping] of [[1, 1, 0], [3, 1, 0], [1, 0.5, 0], [3, 1, 0.5]]) {
      let speed = 0;
      let fall = 0;
      for (let k = 0; k < n; k++) { speed = speed * (1 - damping) + (0.01 * 0.5) / mass; fall += speed; }
      const { ctx, mesh } = scene(grid(5, 0.1));
      run(ctx, 'sculpt.cloth_filter', { type: 'GRAVITY', strength: 0.5, iteration_count: n, cloth_mass: mass, cloth_damping: damping });
      for (const p of mesh.verts) near(p[2], -fall, `${n} steps, mass ${mass}, damping ${damping}`, 1e-9);
    }
  });
});
