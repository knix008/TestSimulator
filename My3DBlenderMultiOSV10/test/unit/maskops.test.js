// The operators of masks: drawing, choosing, copying, turning and keying curves. The numbers are the ones the reference program gives for the
// same curves on a picture of 200 × 100 pixels, in its square: 1 is the longer side, the middle is (0.5, 0.5), and up is up.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createDocument, deserialize, serialize } from '../../src/core/doc.js';
import { createMask, createMaskLayer, maskFeatherAt, maskPolyline, maskShapeAt, rasterizeMask } from '../../src/core/mask.js';
import { fromMaskSquare, toMaskSquare } from '../../src/core/maskops.js';
import { canRun, run } from '../../src/core/ops.js';

const SIZE = [200, 100];
const near = (a, b, e = 1e-6, message = '') => assert.ok(Math.abs(a - b) <= e, `${message} ${a} is not within ${e} of ${b}`);
const ours = (p) => fromMaskSquare(SIZE, p);
const P = (x, y, hl = [x, y], hr = [x, y], more = {}) => ({ co: ours([x, y]), hl: ours(hl), hr: ours(hr), type: 'FREE', feather: 0, sel: false, ...more });
const OPEN = () => [P(0.2, 0.2, [0.15, 0.2], [0.25, 0.2]), P(0.4, 0.5, [0.35, 0.45], [0.45, 0.55]), P(0.6, 0.5, [0.55, 0.55], [0.65, 0.45]), P(0.8, 0.2, [0.75, 0.2], [0.85, 0.2]), P(0.9, 0.3, [0.88, 0.28], [0.92, 0.32])];
const setup = (chosen = [], { cyclic = false, points = OPEN() } = {}) => {
  const doc = createDocument();
  doc.clips = [{ id: 'c', name: 'clip', kind: 'VIDEO', length: 40, width: SIZE[0], height: SIZE[1], start: 1, tracks: [] }];
  doc.activeClip = 'c';
  doc.frame = 1;
  const mask = createMask(doc);
  doc.activeMask = mask.id;
  const [layer] = mask.layers;
  mask.active = layer.id;
  layer.splines.push({ id: 's0', cyclic, points, parent: null });
  for (const i of chosen) points[i].sel = true;
  return { ctx: { doc }, doc, mask, layer, spline: layer.splines[0] };
};
const marks = (spline) => spline.points.map((p) => (p.sel ? 1 : 0)).join('');
const shape = (spline) => spline.points.map((p) => ['co', 'hl', 'hr'].map((k) => toMaskSquare(SIZE, p[k])));
const same = (spline, rows, e = 6e-5) => { assert.equal(spline.points.length, rows.length); shape(spline).forEach((p, i) => rows[i].forEach((q, k) => q && q.forEach((v, a) => near(p[k][a], v, e, `point ${i}, ${['place', 'left', 'right'][k]}`)))); };

describe('drawing masks', () => {
  test('Add Mask Point goes on from a chosen end, goes in behind a chosen middle point, and closes on the other end', () => {
    const end = setup([4]);
    run(end.ctx, 'mask.add_vertex', { location: [0.95, 0.6] });
    assert.deepEqual([marks(end.spline), end.spline.points[5].type], ['000001', 'FREE']);
    const start = setup([0]);
    run(start.ctx, 'mask.add_vertex', { location: [0.05, 0.6] });
    assert.equal(marks(start.spline), '100000');
    const middle = setup([2]);
    run(middle.ctx, 'mask.add_vertex', { location: [0.05, 0.7] });
    same(middle.spline, [[[0.2, 0.2]], [[0.4, 0.5]], [[0.6, 0.5]], [[0.05, 0.7], [0.05, 0.7], [0.05, 0.7]], [[0.8, 0.2]], [[0.9, 0.3]]]);
    const close = setup([4]);
    run(close.ctx, 'mask.add_vertex', { location: [0.21, 0.2] });
    assert.deepEqual([close.spline.cyclic, close.spline.points.length], [true, 5]);
    const apart = setup([]);
    run(apart.ctx, 'mask.add_vertex', { location: [0.5, 0.72] });
    assert.deepEqual([apart.layer.splines.length, apart.layer.splines[1].points[0].type], [2, 'AUTO']);
    const on = setup([]);
    run(on.ctx, 'mask.add_vertex', { location: [0.5, 0.5375] });
    assert.deepEqual([on.layer.splines.length, on.spline.points.length, marks(on.spline)], [1, 6, '001000']);
    near(toMaskSquare(SIZE, on.spline.points[2].co)[0], 0.5, 1e-3);
  });
  test('the first point makes a mask and a layer, and a script can add and go on', () => {
    const doc = createDocument();
    const ctx = { doc };
    run(ctx, 'mask.add_vertex_slide', { MASK_OT_add_vertex: { location: [0.5, 0.5] }, MASK_OT_slide_point: { offset: [0.1, 0] } });
    const [s] = doc.masks[0].layers[0].splines;
    near(s.points[0].co[0], 0.6);
  });
  test('circles and squares are placed in pixels from the lower left corner', () => {
    const { ctx, layer } = setup();
    run(ctx, 'mask.primitive_circle_add', { size: 100, location: [0, 0] });
    run(ctx, 'mask.primitive_square_add', { size: 50, location: [10, 20] });
    const places = (s) => shape(s).map((p) => p[0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const close = (s, want) => places(s).forEach((p, i) => p.forEach((v, k) => near(v, want[i][k], 1e-9)));
    close(layer.splines[1], [[-0.25, 0.25], [0, 0], [0, 0.5], [0.25, 0.25]]);
    close(layer.splines[2], [[-0.075, 0.225], [-0.075, 0.475], [0.175, 0.225], [0.175, 0.475]]);
    const [top] = shape(layer.splines[1]).filter(([p]) => p[1] === Math.max(...places(layer.splines[1]).map((q) => q[1])));
    near(Math.abs(top[1][0] - top[0][0]), 0.138, 2e-4, 'handles of a circle');
    assert.deepEqual([marks(layer.splines[1]), marks(layer.splines[2]), layer.splines[2].points[0].type], ['0000', '1111', 'VECTOR']);
  });
  test('a feather point is added on the feather\'s line, is slid, shapes the mask between two points, and is deleted alone', () => {
    const points = [P(0.3, 0.3), P(0.7, 0.3), P(0.7, 0.7), P(0.3, 0.7)].map((p) => ({ ...p, feather: 0.1 }));
    const { ctx, mask, spline } = setup([], { cyclic: true, points });
    assert.equal(run(ctx, 'mask.add_feather_vertex', { location: [0.5, 0.5] }), 'CANCELLED');
    run(ctx, 'mask.add_feather_vertex', { location: [0.5, 0.2] });
    const [feather] = spline.points[0].feathers;
    assert.deepEqual([feather.sel, feather.w], [true, 1]);
    near(feather.u, 0.5, 0.03);
    run(ctx, 'mask.slide_point', { slide_feather: true, offset: [0, 0.1] });
    const [a, b] = spline.points;
    near(maskFeatherAt(spline, a, b, feather.u), 0.2, 1e-9, 'twice as wide there');
    near(maskFeatherAt(spline, a, b, 0), 0.1, 1e-9);
    const value = (x, y) => { const { data } = rasterizeMask(mask, 200, 200, 1, {}); return data[y * 200 + x]; };
    assert.ok(value(100, 197) > 0.2 && value(64, 197) < value(100, 197), 'wider in the middle of the side');
    run(ctx, 'mask.delete');
    assert.deepEqual([spline.points.length, spline.points[0].feathers], [4, undefined]);
  });
  test('Slide Curvature bends a curve so that it goes through the place dragged to', () => {
    const { ctx, spline } = setup();
    run(ctx, 'mask.slide_spline_curvature', { location: [0.48, 0.5375], offset: [0, 0.05] });
    const line = maskPolyline(spline, 200, 100, 0.5).map(([x, y]) => [x / 200, 1 - (y / 100 - 0.5) / 2 - 0.5]);
    assert.ok(Math.min(...line.map((p) => Math.hypot(p[0] - 0.48, p[1] - 0.5875))) < 0.004);
    same(spline, [[[0.2, 0.2]], [[0.4, 0.5]], [[0.6, 0.5], [0.55, 0.55]], [[0.8, 0.2]], [[0.9, 0.3]]]);
  });
});

describe('choosing points of masks', () => {
  test('more and less go along the curve; an open curve\'s ends do not count as a border', () => {
    for (const [cyclic, more, less] of [[false, ['11000', '11100', '11000', '10000'], '11000'], [true, ['11001', '11111', '11111', '11111'], '01000']]) {
      const a = setup([0], { cyclic });
      for (const [i, id] of ['select_more', 'select_more', 'select_less', 'select_less'].entries()) { run(a.ctx, `mask.${id}`); assert.equal(marks(a.spline), more[i], `${cyclic} ${i}`); }
      run(a.ctx, 'mask.select_linked');
      assert.equal(marks(a.spline), '11111');
      const b = setup([0, 1, 2], { cyclic });
      run(b.ctx, 'mask.select_less');
      assert.equal(marks(b.spline), less);
    }
  });
  test('by place, by the curve under it, by box, circle and loop', () => {
    const { ctx, spline, layer, mask } = setup([]);
    run(ctx, 'mask.select', { location: [0.41, 0.5] });
    assert.equal(marks(spline), '01000');
    run(ctx, 'mask.select', { location: [0.8, 0.2], extend: true });
    run(ctx, 'mask.select', { location: [0.4, 0.5], toggle: true });
    assert.equal(marks(spline), '00010');
    run(ctx, 'mask.select', { location: [0.5, 0.95], deselect_all: true });
    assert.equal(marks(spline), '00000');
    run(ctx, 'mask.select_linked_pick', { location: [0.5, 0.54] });
    assert.equal(marks(spline), '11111');
    run(ctx, 'mask.select_box', { xmin: 70, xmax: 130, ymin: 40, ymax: 60, wait_for_input: false });
    assert.equal(marks(spline), '01100');
    run(ctx, 'mask.select_circle', { x: 160, y: -10, radius: 5, mode: 'ADD' });
    assert.equal(marks(spline), '01110');
    run(ctx, 'mask.select_lasso', { path: [[70, 40], [90, 40], [90, 60], [70, 60]].map((loc) => ({ loc })), mode: 'SUB' });
    assert.equal(marks(spline), '00110');
    // Every layer in sight takes part, and what is under the pointer becomes the active one.
    const other = createMaskLayer(mask, 'Other');
    other.splines.push({ id: 's1', cyclic: false, parent: null, points: [P(0.5, 0.7), P(0.6, 0.7)] });
    run(ctx, 'mask.select', { location: [0.5, 0.7] });
    assert.deepEqual([marks(spline), marks(other.splines[0]), mask.active], ['00000', '10', other.id]);
    other.lock = true;
    run(ctx, 'mask.select_all', { action: 'SELECT' });
    assert.deepEqual([marks(layer.splines[0]), marks(other.splines[0])], ['11111', '10']);
  });
  test('layers hide with what is chosen or not, and come back chosen or not', () => {
    const { ctx, mask } = setup([1]);
    for (const name of ['M', 'N']) createMaskLayer(mask, name).splines.push({ id: name, cyclic: false, parent: null, points: OPEN() });
    const now = () => mask.layers.map((l) => (l.hide ? '-' : marks(l.splines[0]))).join(' ');
    run(ctx, 'mask.hide_view_set', { unselected: true });
    assert.equal(now(), '01000 - -');
    run(ctx, 'mask.hide_view_clear');
    assert.equal(now(), '01000 11111 11111');
    run(ctx, 'mask.hide_view_set');
    assert.equal(now(), '- - -');
    run(ctx, 'mask.hide_view_clear', { select: false });
    assert.equal(now(), '00000 00000 00000');
    run(ctx, 'mask.layer_new', { name: 'Top' });
    run(ctx, 'mask.layer_new');
    assert.deepEqual([mask.layers.slice(-2).map((l) => l.name), mask.active], [['Top', 'MaskLayer'], mask.layers.at(-1).id]);
  });
});

describe('editing masks', () => {
  test('Duplicate copies each run of chosen points as an open curve, and a whole closed curve closed', () => {
    const runs = (chosen, cyclic) => { const { ctx, layer } = setup(chosen, { cyclic }); run(ctx, 'mask.duplicate'); return layer.splines.map((s) => `${s.cyclic ? 'c' : 'o'}${marks(s)}`).join(' '); };
    assert.equal(runs([1, 2], false), 'o00000 o11');
    assert.equal(runs([0, 2, 3], true), 'c00000 o1 o11');
    assert.equal(runs([0, 4], true), 'c00000 o1 o1');
    assert.equal(runs([0, 1, 2, 3, 4], true), 'c00000 c11111');
    const { ctx, layer } = setup([1]);
    run(ctx, 'mask.duplicate_move', { TRANSFORM_OT_translate: { value: [20, 10, 0] } });
    same(layer.splines[1], [[[0.5, 0.55], [0.45, 0.5], [0.55, 0.6]]]);
  });
  test('Switch Direction turns points and handles round, and what they look like stays', () => {
    const { ctx, spline, mask } = setup([1], { cyclic: true, points: OPEN().map((p, i) => ({ ...p, feather: i === 2 ? 0.06 : 0, feathers: i === 1 ? [{ u: 0.25, w: 2 }] : undefined })) });
    const before = rasterizeMask(mask, 100, 50, 1, {}).data;
    run(ctx, 'mask.switch_direction');
    same(spline, [[[0.9, 0.3], [0.92, 0.32], [0.88, 0.28]], [[0.8, 0.2], [0.85, 0.2], [0.75, 0.2]], [[0.6, 0.5], [0.65, 0.45], [0.55, 0.55]], [[0.4, 0.5], [0.45, 0.55], [0.35, 0.45]], [[0.2, 0.2], [0.25, 0.2], [0.15, 0.2]]]);
    assert.deepEqual([marks(spline), spline.points[2].feather, spline.points[2].feathers[0].u], ['00010', -0.06, 0.75]);
    assert.notDeepEqual(rasterizeMask(mask, 100, 50, 1, {}).data, before, 'the feather lies on the other side');
    run(ctx, 'mask.switch_direction');
    rasterizeMask(mask, 100, 50, 1, {}).data.forEach((v, i) => near(v, before[i], 1e-6));
  });
  test('Recalculate Handles lays the handles along the curve, each as long as it was', () => {
    const { ctx, spline } = setup([1, 2]);
    run(ctx, 'mask.normals_make_consistent');
    same(spline, [[[0.2, 0.2], [0.15, 0.2], [0.25, 0.2]], [[0.4, 0.5], [0.3377, 0.4666], [0.4623, 0.5334]], [[0.6, 0.5], [0.5377, 0.5334], [0.6623, 0.4666]], [[0.8, 0.2]], [[0.9, 0.3]]]);
  });
  test('straight handles point a third of the way to the neighbours, and deleting takes the chosen points', () => {
    const { ctx, spline, layer, doc } = setup([1, 2]);
    run(ctx, 'mask.handle_type_set', { type: 'VECTOR' });
    same(spline, [[[0.2, 0.2]], [[0.4, 0.5], [0.3333, 0.4], [0.4667, 0.5]], [[0.6, 0.5], [0.5333, 0.5], [0.6667, 0.4]], [[0.8, 0.2]], [[0.9, 0.3]]]);
    run(ctx, 'mask.delete');
    same(spline, [[[0.2, 0.2]], [[0.8, 0.2]], [[0.9, 0.3]]]);
    assert.equal(canRun(ctx, 'mask.delete'), false);
    run(ctx, 'mask.select_all', { action: 'SELECT' });
    run(ctx, 'mask.copy_splines');
    run(ctx, 'mask.paste_splines');
    assert.deepEqual(layer.splines.map(marks), ['000', '111']);
    run(ctx, 'mask.remove');
    assert.equal(doc.masks.length, 0);
  });
  test('Slide Mask Point moves points, one handle or a feather by the mask\'s square', () => {
    const { ctx, spline } = setup([1]);
    run(ctx, 'mask.slide_point', { offset: [0.1, 0.05] });
    same(spline, [[[0.2, 0.2]], [[0.5, 0.55], [0.45, 0.5], [0.55, 0.6]], [[0.6, 0.5]], [[0.8, 0.2]], [[0.9, 0.3]]]);
    run(ctx, 'mask.slide_point', { offset: [0, 0.05], side: 'RIGHT' });
    same(spline, [[[0.2, 0.2]], [[0.5, 0.55], [0.45, 0.5], [0.55, 0.65]], [[0.6, 0.5]], [[0.8, 0.2]], [[0.9, 0.3]]]);
    run(ctx, 'mask.slide_point', { offset: [0, 0.05], slide_feather: true });
    near(spline.points[1].feather, 0.05);
  });
});

describe('shape keys of masks', () => {
  const keyed = (changes, points, chosen) => {
    const made = setup(chosen, { points });
    for (const [f, change] of changes) { made.doc.frame = f; const at = maskShapeAt(made.layer, f); made.layer.splines.forEach((s, i) => { s.points = at[i].points; change?.(s.points); }); made.layer.keys.push({ f, interp: 'LINEAR', shape: [made.layer.splines[0].points.flatMap((p) => [...p.co, ...p.hl, ...p.hr, p.feather])] }); }
    made.doc.frame = 11;
    return made;
  };
  const up = (p, dy) => { const [x, y] = toMaskSquare(SIZE, p.co); p.co = ours([x, dy(y)]); };
  test('Reset Feather Animation gives the chosen points the feather of now in every key', () => {
    const { ctx, layer } = keyed([[1], [11, (ps) => { for (const p of ps) p.feather = 0.5; }], [21, (ps) => { for (const p of ps) p.feather = 0.1; }]], OPEN(), [1]);
    run(ctx, 'mask.shape_key_feather_reset');
    const look = (f) => maskShapeAt(layer, f)[0].points.map((p) => p.feather);
    [[1, [0, 0.5, 0, 0, 0]], [6, [0.25, 0.5, 0.25, 0.25, 0.25]], [16, [0.3, 0.5, 0.3, 0.3, 0.3]], [21, [0.1, 0.5, 0.1, 0.1, 0.1]]].forEach(([f, want]) => look(f).forEach((v, i) => near(v, want[i], 1e-9, `${f}`)));
  });
  test('Re-Key works the chosen points out anew from the keys that are not picked', () => {
    const film = () => keyed([[1], ...[[11, 0.2], [21, 0.3], [31, 0.05]].map(([f, d]) => [f, (ps) => ps.forEach((p, i) => { up(p, () => d + i * 0.1); p.feather = d; })])], [P(0.2, 0.2), P(0.4, 0.5), P(0.6, 0.5)], [1]);
    const look = (layer, f) => maskShapeAt(layer, f)[0].points.map((p) => [toMaskSquare(SIZE, p.co)[1], p.feather]);
    for (const [frames, props, want] of [[[11], {}, { 11: [0.45, 0.15] }], [[11, 21], {}, { 11: [0.383333, 0.016667], 21: [0.266667, 0.033333] }], [[1, 11, 21, 31], {}, { 1: [0.3, 0.2], 31: [0.3, 0.2] }], [[1, 31], {}, { 1: [0.3, 0.2], 31: [0.4, 0.3] }], [[11], { feather: false }, { 11: [0.45, 0.2] }]]) {
      const { ctx, layer } = film();
      for (const key of layer.keys) key.sel = frames.includes(key.f);
      const beside = look(layer, 11)[0];
      run(ctx, 'mask.shape_key_rekey', props);
      for (const [f, w] of Object.entries(want)) look(layer, Number(f))[1].forEach((v, k) => near(v, w[k], 2e-6, `${frames} at ${f}`));
      assert.deepEqual(look(layer, 11)[0], beside, 'a point that is not chosen stays');
    }
    const { ctx } = film();
    assert.equal(run(ctx, 'mask.shape_key_rekey'), 'CANCELLED');
    assert.ok(deserialize(serialize(ctx.doc)).masks[0].layers[0].keys.length === 4);
  });
});
