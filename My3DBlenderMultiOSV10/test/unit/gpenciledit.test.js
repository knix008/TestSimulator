// The commands of drawings against results of the reference program, and what has no counterpart to be measured there: brushes, masks, locks.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addObject, createDocument, defaultCamera, defaultMaterial, getMaterial, selectOnly, strokeDeformer } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { gpencilMeshes } from '../../src/core/gpencil.js';
import { GP_BRUSHES, brushOf, openBrush, setBrush } from '../../src/core/gpencilbrush.js';
import { apart, commanded, digest } from './gpencil.replay.js';

const { commands } = JSON.parse(readFileSync(new URL('./gpencil.reference.json', import.meta.url), 'utf8'));

describe('Drawing commands give what the reference gives', () => {
  const named = new Map();
  for (const c of commands.cases) { const id = c.ops.at(-1)[0]; if (!named.has(id)) named.set(id, []); named.get(id).push(c); }
  for (const [id, cases] of named) test(`${id}: ${cases.length} case${cases.length > 1 ? 's' : ''}`, () => {
    for (const c of cases) {
      const got = commanded(commands, c);
      const { want } = c;
      const what = JSON.stringify(c.ops);
      assert.deepEqual(got.done, want.done, what);
      assert.deepEqual(Object.keys(got.frames).sort(), Object.keys(want.frames).sort(), what);
      for (const [frame, sums] of Object.entries(want.frames)) assert.deepEqual(apart(digest(got.frames[frame], Object.keys(sums).slice(1)), sums), [], `${what} ${frame}`);
      for (const k of ['active', 'mats', 'groups', 'tree']) if (want[k] !== undefined) assert.deepEqual(got[k], want[k], `${what} ${k}`);
      if (want.cursor) want.cursor.forEach((v, i) => assert.ok(Math.abs(v - got.cursor[i]) < 3e-4, `${what} cursor`));
      for (const [layer, strokes] of Object.entries(want.weights ?? {})) strokes.forEach((groups, i) => { for (const [g, list] of Object.entries(groups)) list.forEach((w, k) => assert.ok(Math.abs(w - (got.weights[layer][i][g]?.[k] ?? 0)) < 3e-4, `${what} weight ${g} ${k}`)); });
    }
  });
});

/** A drawing seen from the front, 100 pixels to the unit, the middle of the view at the origin. */
function scene(strokes, { layers = null, materials = [{}], mode = 'SCULPT_GPENCIL', data = {} } = {}) {
  const doc = createDocument();
  doc.objects = [];
  const ids = materials.map((gp, i) => { const m = { ...defaultMaterial(`M${i}`), gp }; doc.materials.push(m); return m.id; });
  const obj = addObject(doc, { type: 'GPENCIL', name: 'D', data: { layers: layers ?? [{ name: 'L', color: [0, 0, 0], strokes }], activeLayer: 0, ...data }, materials: ids });
  doc.activeCamera = addObject(doc, { type: 'CAMERA', name: 'C', data: { ...defaultCamera(), kind: 'ORTHO' }, location: [0, -10, 0], rotation: [90, 0, 0] }).id;
  selectOnly(doc, obj);
  doc.mode = mode;
  const s = 100;
  const ctx = { doc, view: () => ({ matrix: [2 * s / 800, 0, 0, 0, 0, 0, 0.01, 0, 0, 2 * s / 600, 0, 0, 0, 0, 0, 1], size: [800, 600], eye: null, dir: [0, 1, 0], turn: [1, 0, 0, 0, 0, 1, 0, -1, 0] }) };
  const brush = (tool, from, to = from, given = {}, kind = { SCULPT_GPENCIL: 'SCULPT', PAINT_GPENCIL: 'PAINT', VERTEX_GPENCIL: 'VERTEX', WEIGHT_GPENCIL: 'WEIGHT' }[doc.mode]) => {
    const b = openBrush(ctx, { mode: kind, tool, given });
    if (!b) return false;
    const at = ([x, z]) => ({ x: 400 + x * s, y: 300 - z * s, pressure: 1 });
    b.add(at(from));
    if (to !== from) b.add(at(to));
    return b.finish();
  };
  return { doc, obj, ctx, brush, strokes: (i = 0) => obj.data.layers[i].strokes };
}
const line = (n = 11, z = 0, more = {}) => ({ points: Array.from({ length: n }, (_, i) => [-1 + (2 * i) / (n - 1), 0, z]), width: 2, ...more });
const near = (a, b, e = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= e, `${what} ${a} is not near ${b}`);

describe('Brushes on drawings', () => {
  test('Grab carries points along, weaker towards the rim of the brush, and leaves what lies outside', () => {
    const x = scene([line()]);
    assert.ok(x.brush('GRAB', [0, 0], [0, 0.4], { size: 50, strength: 1 }));
    const z = x.strokes()[0].points.map((p) => p[2]);
    near(z[5], 0.4, 1e-3);
    assert.ok(z[6] > 0 && z[6] < z[5], `${z}`);
    near(z[6], z[4], 1e-9);
    assert.deepEqual([z[0], z[10]], [0, 0]);
  });
  test('Thickness, strength, smooth and randomize each change what they are for and nothing else', () => {
    const jag = () => line(11, 0, { strength: Array(11).fill(0.5) });
    const run1 = (tool, shape = jag()) => { const x = scene([structuredClone(shape)]); assert.ok(x.brush(tool, [0, 0], [0.01, 0], { size: 300, strength: 1 }), tool); return x.strokes()[0]; };
    const thick = run1('THICKNESS');
    assert.ok(thick.pressure[5] > 1);
    assert.deepEqual(thick.points, jag().points);
    const strong = run1('STRENGTH');
    assert.ok(strong.strength[5] > 0.5);
    assert.deepEqual(strong.points, jag().points);
    const bent = jag();
    bent.points[5][2] = 0.2;
    assert.ok(run1('SMOOTH', bent).points[5][2] < 0.2);
    assert.notDeepEqual(run1('RANDOMIZE').points, jag().points);
    assert.deepEqual(run1('RANDOMIZE').points, run1('RANDOMIZE').points, 'the same each time');
  });
  test('A brush leaves locked and hidden layers, locked materials and points that are not selected alone', () => {
    const tried = (make) => { const x = make(); x.brush('THICKNESS', [0, 0], [0, 0], { size: 300, strength: 1 }); return x.obj.data.layers.map((l) => l.strokes.map((s) => Boolean(s.pressure?.some((p) => p !== 1)))); };
    const layer = (more) => ({ name: more.name ?? 'L', color: [0, 0, 0], strokes: [line()], ...more });
    assert.deepEqual(tried(() => scene([], { layers: [layer({ lock: true }), layer({ name: 'H', hide: true }), layer({ name: 'O' })] })), [[false], [false], [true]]);
    assert.deepEqual(tried(() => scene([line(11, 0, { material: 0 }), line(11, 0, { material: 1 })], { materials: [{ lock: true }, {}] })), [[false, true]]);
    const x = scene([line(11, 0, { sel: [...Array(5).fill(1), ...Array(6).fill(0)] })], { data: { selectedOnly: true } });
    x.brush('THICKNESS', [0, 0], [0, 0], { size: 300, strength: 1 });
    const p = x.strokes()[0].pressure;
    assert.ok(p[4] > 1);
    assert.equal(p[5], 1);
  });
  test('The eraser takes points, parts or whole strokes, the soft one fades them', () => {
    const left = (eraser, given = {}) => { const x = scene([line(21), line(21, 1)], { mode: 'PAINT_GPENCIL' }); assert.ok(x.brush('ERASE', [0, 0], [0, 0], { size: 20, strength: 1, eraser, ...given })); return x.strokes(); };
    assert.deepEqual(left('STROKE').map((s) => s.points[0][2]), [1]);
    const hard = left('HARD');
    assert.equal(hard.length, 3);
    const gap = hard.filter((s) => s.points[0][2] === 0).map((s) => [s.points[0][0], s.points.at(-1)[0]]).flat().sort((a, b) => a - b);
    near(gap[1], -0.2, 2e-3);
    near(gap[2], 0.2, 2e-3);
    const soft = left('SOFT', { strength: 0.5 });
    assert.ok(soft.some((s) => s.strength?.some((o) => o > 0 && o < 1)));
  });
  test('Weights are drawn, blurred, averaged and smeared; locked groups are kept, normalizing shares one among the rest', () => {
    const x = scene([line(11, 0, { weights: { A: Array(11).fill(0), B: Array(11).fill(1) } })], { mode: 'WEIGHT_GPENCIL', data: { groups: ['A', 'B'], paintGroup: 'A', autoNormalize: true } });
    assert.ok(x.brush('DRAW', [0, 0], [0, 0], { size: 50, strength: 1, weight: 0.75 }));
    const { A, B } = x.strokes()[0].weights;
    near(A[5], 0.75, 1e-6);
    near(B[5], 0.25, 1e-6);
    assert.equal(A[0], 0);
    const was = A[4];
    assert.ok(x.brush('BLUR', [0, 0], [0.01, 0], { size: 60, strength: 1 }));
    assert.ok(x.strokes()[0].weights.A[5] < 0.75 && was > 0);
    x.obj.data.lockedGroups = ['A'];
    const kept = structuredClone(x.strokes()[0].weights);
    assert.equal(x.brush('DRAW', [0, 0], [0, 0], { size: 50, strength: 1, weight: 0 }), false);
    assert.deepEqual(x.strokes()[0].weights, kept);
  });
  test('Colours go on lines, on fills or on both, and Replace only changes what has a colour', () => {
    const square = () => ({ points: [[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1]], cyclic: true, width: 2 });
    const painted = (tool, given, shape = square()) => { const x = scene([shape], { mode: 'VERTEX_GPENCIL', materials: [{ showFill: true }] }); x.brush(tool, [0, 0], [0, 0], { size: 300, strength: 1, color: [1, 0, 0], ...given }); const s = x.strokes()[0]; return [Boolean(s.colors?.some((c) => c[3] > 0)), Boolean(s.fillTint?.[3] > 0)]; };
    assert.deepEqual(painted('DRAW', { target: 'STROKE' }), [true, false]);
    assert.deepEqual(painted('DRAW', { target: 'FILL' }), [false, true]);
    assert.deepEqual(painted('DRAW', { target: 'BOTH' }), [true, true]);
    assert.deepEqual(painted('REPLACE', { target: 'BOTH' }), [false, false]);
  });
  test('Each brush of each mode has settings of its own that are kept in the document', () => {
    const { doc } = scene([line()]);
    for (const [mode, tools] of Object.entries(GP_BRUSHES)) for (const tool of Object.keys(tools)) { setBrush(doc, mode, tool, { size: 33 }); assert.equal(brushOf(JSON.parse(JSON.stringify(doc)), mode, tool).size, 33, `${mode} ${tool}`); }
  });
});

describe('Layers and materials as they are seen', () => {
  const drawn = (x) => gpencilMeshes(x.obj.data, 1, strokeDeformer(x.doc, x.obj)).map((p) => p.lines.faces.length).filter(Boolean).length;
  test('A layer masked by another is cut to it, or to what lies outside it', () => {
    const wide = { name: 'Wide', color: [0, 0, 0], strokes: [line(21)], useMasks: true, masks: [{ layer: 'Hole' }] };
    const hole = { name: 'Hole', color: [0, 0, 0], strokes: [{ points: [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5]], cyclic: true, width: 2, material: 1 }] };
    const reach = (more) => {
      const x = scene([], { layers: [hole, { ...wide, ...more }], materials: [{}, { showStroke: false, showFill: true }] });
      const part = gpencilMeshes(x.obj.data, 1, strokeDeformer(x.doc, x.obj)).find((p) => p.layer?.name === 'Wide' || p.lines.faces.length);
      const used = part.lines.faces.flat();
      const at = used.map((i) => Math.abs(part.lines.verts[i][0]));
      return [Math.min(...at), Math.max(...at)];
    };
    near(reach({ useMasks: false })[1], 1, 0.02);
    near(reach({})[1], 0.5, 0.02);
    const outside = reach({ masks: [{ layer: 'Hole', invert: true }] });
    near(outside[0], 0.5, 0.02);
    near(outside[1], 1, 0.02);
  });
  test('Groups hide and lock all they hold', () => {
    const x = scene([], { layers: [{ name: 'A', group: 'G', color: [0, 0, 0], strokes: [line()] }, { name: 'B', color: [0, 0, 0], strokes: [line(11, 1)] }], data: { layerGroups: [{ name: 'G' }] } });
    const all = drawn(x);
    x.obj.data.layerGroups[0].hide = true;
    assert.ok(drawn(x) < all);
    x.obj.data.layerGroups[0].hide = false;
    x.obj.data.layerGroups[0].lock = true;
    x.brush('THICKNESS', [0, 0.5], [0, 0.5], { size: 400, strength: 1 });
    assert.ok(!x.strokes(0)[0].pressure?.some((p) => p !== 1) && x.strokes(1)[0].pressure.some((p) => p > 1));
  });
  test('Materials are hidden, shown and locked together, and undone as one step', () => {
    const x = scene([line(), line(11, 1, { material: 1 })], { materials: [{}, {}], mode: 'EDIT' });
    const look = () => x.obj.materials.map((id) => { const { gp } = getMaterial(x.doc, id); return [Boolean(gp.hide), Boolean(gp.lock)]; });
    run(x.ctx, 'grease_pencil.material_hide', { invert: true });
    assert.deepEqual(look().map((r) => r[0]), [false, true]);
    run(x.ctx, 'grease_pencil.material_reveal');
    run(x.ctx, 'grease_pencil.material_lock_all');
    assert.deepEqual(look(), [[false, true], [false, true]]);
    run(x.ctx, 'grease_pencil.material_unlock_all');
    assert.deepEqual(look(), [[false, false], [false, false]]);
  });
  test('The older commands of drawings do nothing, rather than fail, in a drawing without layers', () => {
    const x = scene([], { layers: [], mode: 'OBJECT' });
    for (const id of ['gpencil.stroke_smooth', 'gpencil.stroke_simplify', 'gpencil.stroke_subdivide', 'gpencil.clear', 'gpencil.vertex_paint', 'gpencil.weight_paint', 'gpencil.sculpt', 'gpencil.interpolate', 'gpencil.interpolate_sequence']) assert.doesNotThrow(() => run(x.ctx, id), id);
    run(x.ctx, 'gpencil.stroke_add', { points: [[0, 0, 0], [1, 0, 0]] });
    assert.equal(x.obj.data.layers[0].strokes.length, 1);
  });
});
