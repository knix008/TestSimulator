// Drawings as they are drawn: fills and lines in order, light, depth, ghosts of other frames, new drawings, traced pictures, annotations and presets.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeObject, addObject, createDefaultScene, createDocument, defaultCamera, defaultMaterial, getMaterial, selectOnly, strokeDeformer, worldMatrix } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { gpencilMeshes, levelled, middleOf } from '../../src/core/gpencil.js';
import { gpencilGhosts, ghostFrames, onionOf, withGhosts } from '../../src/core/gpencilghosts.js';
import { brushOf, openBrush, setBrush } from '../../src/core/gpencilbrush.js';
import { buildRenderScene, intersect, buildBVH, renderImage } from '../../src/core/pathtracer.js';
import { packSceneForGPU } from '../../src/ui/gpuscene.js';
import { pageOf } from '../../src/core/gpexport.js';
import { beginTransform } from '../../src/core/transformkinds.js';
import { setStage } from '../../src/core/gpenciledit.js';
import { Matrix4 } from 'three';

const near = (a, b, e = 1e-6, what = '') => [a].flat(4).forEach((x, i) => assert.ok(Math.abs(x - [b].flat(4)[i]) <= e, `${what} [${i}] ${x} is not near ${[b].flat(4)[i]}`));
const square = (size = 1, at = 0) => [[-size, at, -size], [size, at, -size], [size, at, size], [-size, at, size]];
/** A document with one drawing whose materials have these looks. */
function drawing(strokes, looks = [], more = {}) {
  const doc = createDocument();
  doc.objects = [];
  const materials = looks.map((gp, i) => { const m = { ...defaultMaterial(`M${i}`), gp }; doc.materials.push(m); return m.id; });
  const obj = addObject(doc, { type: 'GPENCIL', name: 'Drawing', data: { layers: [{ name: 'Layer', hide: false, color: [0, 0, 0], strokes, ...more }], activeLayer: 0 }, materials });
  selectOnly(doc, obj);
  return { doc, obj };
}
const meshes = (doc, obj, frame = 1) => gpencilMeshes(obj.data, frame, strokeDeformer(doc, obj));
function camera(doc, location, rotation, data = {}) {
  const cam = addObject(doc, { type: 'CAMERA', name: 'Cam', data: { ...defaultCamera(), ...data }, location, rotation });
  doc.activeCamera = cam.id;
  return cam;
}

describe('What a drawing is made of', () => {
  test('A filled stroke and then an outlined one are each drawn in the look of their material', () => {
    const { doc, obj } = drawing([{ points: square(), cyclic: true, width: 4, material: 0 }, { points: square(0.5), cyclic: true, width: 4, material: 1 }], [
      { showStroke: false, showFill: true, fillColor: [0, 1, 0] }, { showStroke: true, color: [1, 0, 0], showFill: false }]);
    const parts = meshes(doc, obj);
    assert.deepEqual(parts.map((p) => [p.fills.faces.length > 0, p.lines.faces.length > 0]), [[true, false], [false, true]]);
    assert.deepEqual(parts[0].fillColor, [0, 1, 0]);
    assert.deepEqual(parts[1].color, [1, 0, 0]);
    assert.ok(Math.max(...parts[0].fills.order) < Math.min(...parts[1].lines.order), 'the outline comes after the fill');
  });
  test('A stroke with both a fill and a line has the line on top, and the next stroke on top of that', () => {
    const both = { showStroke: true, color: [1, 0, 0], showFill: true, fillColor: [0, 1, 0] };
    const { doc, obj } = drawing([{ points: square(), cyclic: true, width: 4, material: 0 }, { points: square(0.9), cyclic: true, width: 4, material: 0 }], [both]);
    const parts = meshes(doc, obj);
    levelled(parts);
    const levels = { fills: new Set(), lines: new Set() };
    for (const p of parts) for (const k of ['fills', 'lines']) for (const x of p[k].level ?? []) levels[k].add(x);
    assert.deepEqual([...levels.fills], [0, 2]);
    assert.deepEqual([...levels.lines], [1, 3]);
  });
});

describe('Path-traced drawings', () => {
  const RED = [1, 0, 0];
  const scene = (fill, engine = {}) => {
    const { doc, obj } = drawing([{ points: square(), cyclic: true, width: 30, material: 0 }], [{ showStroke: true, color: RED, showFill: fill, fillColor: [0, 1, 0] }]);
    camera(doc, [4, -6, 3], [64, 0, 33.69]);
    Object.assign(doc.render, { width: 96, height: 72, percent: 100, filmTransparent: false, ...engine });
    doc.world.color = [0, 0, 0];
    return { doc, obj };
  };
  for (const samples of [1, 16]) test(`The outline of a filled stroke has no speckles at ${samples} sample${samples > 1 ? 's' : ''}`, () => {
    const [alone, filled] = [false, true].map((fill) => renderImage(buildRenderScene(scene(fill).doc), { samples }).data);
    let line = 0;
    for (let i = 0; i < alone.length; i += 4) {
      if (alone[i] < 0.999) continue;
      line++;
      near([filled[i], filled[i + 1]], [1, 0], 1e-6, `pixel ${i / 4}`);
    }
    assert.ok(line > 200, `${line} pixels lie wholly in the line`);
  });
  test('In the data of the GPU tracer, too, every place of the outline is met before the fill', () => {
    const { doc } = scene(true);
    const s = buildRenderScene(doc);
    const pack = packSceneForGPU(s);
    const line = s.materials.findIndex((m) => m.emission[0] === 1);
    const count = s.positions.length / 9;
    const tri = (i) => [0, 1, 2].map((k) => [...pack.tris.subarray(i * 12 + k * 4, i * 12 + k * 4 + 3)]);
    const at = s.camera.position ?? s.camera.origin;
    const flat = new Float32Array(count * 9);
    const mats = [];
    for (let i = 0; i < count; i++) { flat.set(tri(i).flat(), i * 9); mats.push(s.triMat[pack.order[i]]); }
    const bvh = buildBVH(flat);
    let tried = 0;
    for (let i = 0; i < count; i++) {
      if (mats[i] !== line) continue;
      const t = tri(i);
      for (const w of [[1 / 3, 1 / 3, 1 / 3], [0.8, 0.1, 0.1], [0.1, 0.8, 0.1]]) {
        const p = [0, 1, 2].map((c) => w[0] * t[0][c] + w[1] * t[1][c] + w[2] * t[2][c]);
        const d = p.map((x, c) => x - at[c]);
        const l = Math.hypot(...d);
        const hit = intersect({ positions: flat }, bvh, ...at, ...d.map((x) => x / l), Infinity);
        assert.equal(mats[hit.tri], line);
        tried++;
      }
    }
    assert.ok(tried >= 24, `${tried} places`);
  });
  test('A layer takes light only when it says so, a drawing in front hides what stands before it', () => {
    const { doc, obj } = scene(true);
    assert.deepEqual(buildRenderScene(doc).materials.map((m) => m.emission.some(Boolean)).filter(Boolean).length, 2);
    obj.data.layers[0].lights = true;
    const lit = buildRenderScene(doc).materials;
    assert.ok(lit.every((m) => !m.emission.some(Boolean)));
    assert.ok(lit.some((m) => m.baseColor.join() === '0,1,0'));
    delete obj.data.layers[0].lights;
    const far = (s) => { const at = s.camera.position ?? s.camera.origin; return Math.hypot(...[0, 1, 2].map((k) => s.positions[k] - at[k])); };
    const was = far(buildRenderScene(doc));
    obj.inFront = true;
    near(far(buildRenderScene(doc)) / was, 0.02, 1e-3);
  });
  test('With 2D depth a stroke drawn later hides an earlier one that lies nearer', () => {
    const { doc, obj } = drawing([{ points: square(1, -1), cyclic: true, width: 1, material: 0 }, { points: square(1, 1), cyclic: true, width: 1, material: 1 }], [
      { showStroke: false, showFill: true, fillColor: [1, 0, 0] }, { showStroke: false, showFill: true, fillColor: [0, 1, 0] }]);
    camera(doc, [0, -10, 0], [90, 0, 0]);
    Object.assign(doc.render, { width: 16, height: 16, percent: 100 });
    const middle = () => { const { data } = renderImage(buildRenderScene(doc), { samples: 1 }); const i = (8 * 16 + 8) * 4; return [...data.slice(i, i + 2)].map((x) => Math.round(x)); };
    assert.deepEqual(middle(), [1, 0]);
    obj.data.depthOrder = '2D';
    assert.deepEqual(middle(), [0, 1]);
  });
});

describe('Ghosts of other frames', () => {
  const layer = { name: 'L', keyed: true, strokes: [1, 5, 9, 13].map((frame) => ({ frame, points: [[0, 0, 0], [1, 0, frame]], width: 2 })) };
  const onion = (more) => onionOf({ onion: { on: true, ...more } });
  test('They are the drawings before and after by number, by frames, by selection or round a loop', () => {
    const at = (more, frame = 6) => ghostFrames(layer, frame, onion(more)).map((g) => [g.frame, g.away]).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(at({}), [[1, -1], [9, 1]]);
    assert.deepEqual(at({ before: 0, after: 2 }), [[9, 1], [13, 2]]);
    assert.deepEqual(at({ mode: 'ABSOLUTE', before: 10, after: 3 }), [[1, -1], [9, 1]]);
    assert.deepEqual(ghostFrames({ ...layer, selFrames: [13] }, 6, onion({ mode: 'SELECTED' })), [{ frame: 13, away: 2 }]);
    assert.deepEqual(at({ loop: true }, 13), [[1, 1], [9, -1]]);
    assert.deepEqual(ghostFrames({ ...layer, breakdowns: [9] }, 6, onion({ filter: 'BREAKDOWN' })), [{ frame: 9, away: 1 }]);
    assert.deepEqual(ghostFrames({ ...layer, keyed: false }, 6, onion({})), []);
  });
  test('They fade with distance, take their own colours, lie under the drawing and are in no render', () => {
    const { doc, obj } = drawing([], [], { ...layer, strokes: structuredClone(layer.strokes) });
    assert.deepEqual(gpencilGhosts(obj.data, 9), [], 'none without asking for them');
    obj.data.onion = { on: true, before: 2, opacity: 0.8, beforeColor: [0, 0, 1], afterColor: [1, 0, 0] };
    const ghosts = gpencilGhosts(obj.data, 9, strokeDeformer(doc, obj));
    assert.deepEqual(ghosts.map((g) => [g.ghost, Math.round(g.opacity * 1000) / 1000, g.color]), [[-2, 0.4, [0, 0, 1]], [-1, 0.8, [0, 0, 1]], [1, 0.8, [1, 0, 0]]]);
    const own = gpencilMeshes(obj.data, 9);
    const all = withGhosts(own, obj.data, 9);
    assert.ok(Math.max(...all.slice(0, 3).flatMap((p) => p.lines.order)) < Math.min(...all[3].lines.order));
    obj.data.layers[0].noGhosts = true;
    assert.equal(gpencilGhosts(obj.data, 9).length, 0);
    delete obj.data.layers[0].noGhosts;
    camera(doc, [0, -10, 0], [90, 0, 0]);
    doc.frame = 9;
    const [a, b] = [true, false].map((on) => { obj.data.onion.on = on; return buildRenderScene(doc).positions.length; });
    assert.equal(a, b);
  });
  test('A material can be left out of them', () => {
    const { doc, obj } = drawing([1, 5].map((frame) => ({ frame, points: [[0, 0, 0], [1, 0, 0]], width: 2, material: 0 })), [{ showStroke: true, color: [0, 0, 0] }], { keyed: true });
    obj.data.onion = { on: true };
    const count = () => gpencilGhosts(obj.data, 5, strokeDeformer(doc, obj)).length;
    assert.equal(count(), 1);
    getMaterial(doc, obj.materials[0]).gp.ghost = true;
    assert.equal(count(), 0);
  });
});

describe('New drawings, traced pictures, annotations, presets', () => {
  test('Every kind of new drawing is made, and all but the blank one draw something', () => {
    for (const type of ['EMPTY', 'STROKE', 'MONKEY', 'LINEART_SCENE', 'LINEART_COLLECTION', 'LINEART_OBJECT']) {
      const ctx = { doc: createDefaultScene() };
      selectOnly(ctx.doc, ctx.doc.objects.find((o) => o.type === 'MESH'));
      run(ctx, 'object.grease_pencil_add', { type });
      const obj = activeObject(ctx.doc);
      const faces = meshes(ctx.doc, obj).reduce((n, p) => n + p.lines.faces.length + p.fills.faces.length, 0);
      assert.equal(faces > 0, type !== 'EMPTY', type);
      assert.ok(obj.inFront && obj.data.layers.every((l) => l.lights), type);
    }
  });
  test('A ring in a picture is traced as its outline and the hole in it, standing where the picture stands', () => {
    const ctx = { doc: createDefaultScene() };
    const rgba = new Uint8Array(64 * 64 * 4).fill(255);
    for (let y = 16; y < 48; y++) for (let x = 16; x < 48; x++) if (x < 26 || x >= 38 || y < 26 || y >= 38) rgba.set([0, 0, 0, 255], (y * 64 + x) * 4);
    ctx.doc.images.push({ id: 'im1', name: 'Ring', width: 64, height: 64 });
    ctx.images = { im1: { width: 64, height: 64, rgba } };
    const empty = addObject(ctx.doc, { type: 'EMPTY', name: 'E', data: { display: 'IMAGE', image: 'im1', size: 4, offset: [-0.5, -0.5] }, location: [1, 2, 3], rotation: [90, 0, 0] });
    selectOnly(ctx.doc, empty);
    run(ctx, 'grease_pencil.trace_image');
    const made = activeObject(ctx.doc);
    const { strokes } = made.data.layers[0];
    assert.deepEqual(strokes.map((s) => getMaterial(ctx.doc, made.materials[s.material]).name), ['Stroke', 'Holdout']);
    near(made.location, [1, 2, 3]);
    const box = (s) => [0, 1].map((k) => [Math.min(...s.points.map((p) => p[k])), Math.max(...s.points.map((p) => p[k]))]);
    near(box(strokes[0]), [[-1, 1], [-1, 1]], 0.04);
    near(box(strokes[1]), [[-0.375, 0.375], [-0.375, 0.375]], 0.04);
  });
  test('Annotations are drawn, pointed with an arrow, rubbed out, and kept in the document', () => {
    const ctx = { doc: createDefaultScene() };
    run(ctx, 'gpencil.annotate', { stroke: [[100, 100], [200, 200], [300, 150]] });
    run(ctx, 'gpencil.annotate', { mode: 'DRAW_STRAIGHT', arrowstyle_end: 'ARROW', stroke: [[100, 100], [400, 100]] });
    const { notes } = ctx.doc;
    const count = notes.sets[0].layers[0].strokes.length;
    assert.ok(count >= 2);
    const kept = JSON.parse(JSON.stringify(ctx.doc)).notes;
    assert.deepEqual(kept, notes);
    const strokes = () => ctx.doc.notes.sets[0].layers[0].strokes;
    run(ctx, 'gpencil.annotate', { mode: 'ERASER', stroke: [[250, 100]] });
    assert.equal(strokes().length, count - 1, 'a straight line rubbed out between its ends is gone');
    run(ctx, 'gpencil.annotate', { stroke: Array.from({ length: 21 }, (_, i) => [100 + i * 20, 300]) });
    assert.equal(strokes().length, count);
    run(ctx, 'gpencil.annotate', { mode: 'ERASER', stroke: [[300, 300]] });
    assert.deepEqual(strokes().slice(count - 1).map((s) => s.points.length), [9, 9], 'the line is in two');
    run(ctx, 'gpencil.layer_annotation_add');
    assert.equal(ctx.doc.notes.sets[0].layers.length, 2);
    run(ctx, 'gpencil.layer_annotation_remove');
    assert.equal(ctx.doc.notes.sets[0].layers.length, 1);
  });
  test('Brushes and materials of drawings are kept as presets and taken up again', () => {
    const ctx = { doc: createDefaultScene(), store: {} };
    run(ctx, 'object.grease_pencil_add', { type: 'STROKE' });
    run(ctx, 'grease_pencil.paintmode_toggle');
    assert.equal(ctx.doc.mode, 'PAINT_GPENCIL');
    setBrush(ctx.doc, 'PAINT', 'DRAW', { size: 77, softness: 0.3 });
    run(ctx, 'scene.gpencil_brush_preset_add', { name: 'mine' });
    setBrush(ctx.doc, 'PAINT', 'DRAW', { size: 5, softness: 0 });
    run(ctx, 'render.preset_apply', { kind: 'drawingBrush', name: 'mine' });
    assert.deepEqual([brushOf(ctx.doc, 'PAINT', 'DRAW').size, brushOf(ctx.doc, 'PAINT', 'DRAW').softness], [77, 0.3]);
    run(ctx, 'render.preset_apply', { kind: 'drawingMaterial', name: 'Fill Only' });
    const { gp } = getMaterial(ctx.doc, activeObject(ctx.doc).materials[0]);
    assert.deepEqual([gp.showStroke, gp.showFill], [false, true]);
  });
});

describe('Strokes among the other tools', () => {
  test('Moving, bending and sizing the points of a stroke goes by the transform tools, and cancelling takes it back', () => {
    const { doc, obj } = drawing([{ points: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], width: 2, sel: [0, 1, 1] }]);
    doc.mode = 'EDIT';
    setStage(doc);
    const before = JSON.stringify(obj.data);
    const points = () => obj.data.layers[0].strokes[0].points;
    const change = (mode, v) => { const x = beginTransform(doc, mode, {}); assert.ok(!x.error, `${mode} ${x.error}`); x.apply(v); const out = structuredClone(obj.data.layers[0].strokes[0]); x.cancel(); assert.equal(JSON.stringify(obj.data), before); return out; };
    near(change('TRANSLATION', [0, 0, 1]).points, [[0, 0, 0], [1, 0, 1], [2, 0, 1]]);
    near(change('RESIZE', [2, 2, 2]).points, [[0, 0, 0], [0.5, 0, 0], [2.5, 0, 0]]);
    near(change('CURVE_SHRINKFATTEN', [2]).pressure, [1, 2, 2]);
    const bent = change('BEND', [90]).points;
    near(bent[0], [0, 0, 0]);
    assert.ok(Math.abs(bent[2][1]) > 0.5);
    assert.equal(points().length, 3);
  });
  test('Selected keyframes are edited together with the drawing shown, by commands, tools and brushes, weaker further away', () => {
    const strokes = () => [1, 5, 9].map((frame) => ({ frame, points: [[-1, 0, 0], [0, 0, 0], [1, 0, 0]], width: 2, sel: [1, 1, 1] }));
    const make = (more) => { const x = drawing(strokes(), [], { keyed: true, selFrames: [9] }); Object.assign(x.obj.data, more); x.doc.frame = 1; x.doc.mode = 'EDIT'; setStage(x.doc); return x; };
    const opacity = (more) => { const { doc, obj } = make(more); run({ doc }, 'grease_pencil.set_uniform_opacity', { opacity_stroke: 0.25 }); return obj.data.layers[0].strokes.map((s) => s.strength?.[0] ?? 1); };
    assert.deepEqual(opacity({}), [0.25, 1, 1]);
    assert.deepEqual(opacity({ multiFrame: true }), [0.25, 1, 0.25]);
    const { doc, obj } = make({ multiFrame: true });
    const x = beginTransform(doc, 'TRANSLATION', {});
    x.apply([0, 0, 2]);
    assert.deepEqual(obj.data.layers[0].strokes.map((s) => s.points[0][2]), [2, 0, 2]);
    x.cancel();
    const brushed = (more) => {
      const y = make({ multiFrame: true, ...more });
      y.doc.mode = 'SCULPT_GPENCIL';
      camera(y.doc, [0, -10, 0], [90, 0, 0]);
      const ctx = { doc: y.doc };
      const b = openBrush(ctx, { mode: 'SCULPT', tool: 'THICKNESS', given: { size: 2000, strength: 1 } });
      b.add({ x: 400, y: 300, pressure: 1 });
      b.finish();
      return y.obj.data.layers[0].strokes.map((s) => (s.pressure?.[1] ?? 1) - 1);
    };
    const [even, less] = [brushed({}), brushed({ multiFalloff: true })];
    assert.ok(even[0] > 0 && even[1] === 0);
    near(even[2], even[0]);
    assert.ok(less[2] > 0 && less[2] < less[0] * 0.5);
    assert.deepEqual(gpencilGhosts(obj.data, 1, null, true).map((g) => [g.ghost, g.opacity]), [[2, 1]]);
    assert.deepEqual(gpencilGhosts(obj.data, 1), []);
  });
  test('A page of vectors has the tint, the fill colour and the radius the layer gives', () => {
    const { doc, obj } = drawing([{ points: square(), width: 2, cyclic: true, fillTint: [1, 1, 1, 0.25] }], [], { color: [1, 0, 0], fill: true, fillColor: [0, 1, 0], tintColor: [0, 0, 1], tintFactor: 0.5, radiusOffset: 0.01 });
    const matrix = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1);
    const [fill, line] = pageOf(doc, [obj], { matrix, width: 100, height: 100 })[0].layers[0].shapes;
    near(fill.color, [0.125, 0.5, 0.625]);
    near(line.color, [0.5, 0, 0.5]);
    near(line.radii[0], 1);
  });
  test('The middle of a drawing is the middle of all that is drawn', () => {
    const { doc, obj } = drawing([{ points: [[0, 0, 0], [4, 0, 2]], width: 0.001 }]);
    near(middleOf(meshes(doc, obj)), [2, 0, 1], 1e-3);
    assert.ok(worldMatrix(doc, obj));
  });
});
