// Grease pencil: filling, painting colours and weights, the newer modifiers. Painting: stencils, cloning over a surface, layers, selections.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, activeObject } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { applyGPModifiers, createGPModifier, fillStrokes, gpencilMeshes, paintStrokes, weightStrokes } from '../../src/core/gpencil.js';
import { createImageBuffer, flattenLayers, paintDabImage, selectionTest, stencilOf, surfaceReader, texturePaintDab } from '../../src/core/paint.js';
import { surfaceIndex } from '../../src/core/modifiers-more.js';
import { cubeMesh, faceArea } from '../../src/core/mesh.js';

const circle = (r, from = 0, to = 2 * Math.PI, n = 64, at = [0, 0]) => Array.from({ length: n + 1 }, (_, i) => { const a = from + ((to - from) * i) / n; return [at[0] + r * Math.cos(a), 0, at[1] + r * Math.sin(a)]; });
const data = (...strokes) => ({ layers: [{ name: 'L', color: [0, 0, 0], strokes: strokes.map((points) => ({ points, width: 2, frame: 1 })) }] });
const area = (mesh) => mesh.faces.reduce((s, f) => s + faceArea(mesh, f), 0);
const areaOf = (stroke) => area(gpencilMeshes({ layers: [{ color: [0, 0, 0], strokes: [stroke] }] }, 1)[0].fills);
const line = (n = 11) => ({ points: Array.from({ length: n }, (_, i) => [i / (n - 1), 0, 0]), width: 2 });

describe('grease pencil: fill', () => {
  test('a click inside a circle fills it; outside, or on the line, nothing', () => {
    const d = data(circle(1));
    const s = fillStrokes(d, 1, [0.2, 0, 0.1], [0, -1, 0], { color: [1, 0, 0] });
    assert.ok(Math.abs(areaOf(s) - Math.PI) < 0.08, String(areaOf(s)));
    assert.ok(s.points.every((p) => Math.abs(p[1]) < 1e-9 && Math.abs(Math.hypot(p[0], p[2]) - 1) < 0.02));
    assert.deepEqual(gpencilMeshes({ layers: [{ color: [0, 0, 0], strokes: [s] }] }, 1)[0].fillColor, [1, 0, 0]);
    assert.equal(fillStrokes(d, 1, [3, 0, 0], [0, -1, 0]), null);
    assert.equal(fillStrokes(d, 1, [1, 0, 0], [0, -1, 0]), null);
  });
  test('a gap is closed when it is no wider than allowed, and lines of several strokes and layers hold together', () => {
    const open = data(circle(1, 0.05, 2 * Math.PI - 0.05));
    assert.equal(fillStrokes(open, 1, [0, 0, 0], [0, -1, 0], { gap: 0.02 }), null);
    assert.ok(Math.abs(areaOf(fillStrokes(open, 1, [0, 0, 0], [0, -1, 0], { gap: 0.2 })) - Math.PI) < 0.12);
    const d = data([[-1, 0, -1], [1, 0, -1]], [[1, 0, -1], [1, 0, 1]], [[1, 0, 1], [-1, 0, 1]]);
    d.layers.push({ name: 'M', color: [0, 0, 0], strokes: [{ points: [[-1, 0, 1], [-1, 0, -1]], width: 2 }] });
    assert.ok(Math.abs(areaOf(fillStrokes(d, 1, [0.5, 0, 0.5], [0, 1, 0])) - 4) < 0.12, 'seen from the other side');
    d.layers[1].hide = true;
    assert.equal(fillStrokes(d, 1, [0.5, 0, 0.5], [0, 1, 0]), null);
  });
  test('the operator puts it under the lines, as one step', () => {
    const ctx = { doc: createDocument(), notify() {} };
    run(ctx, 'object.gpencil_add');
    run(ctx, 'gpencil.stroke_add', { points: circle(1) });
    run(ctx, 'gpencil.fill', { point: [0, 0, 0] });
    const { strokes } = activeObject(ctx.doc).data.layers[0];
    assert.deepEqual([strokes.length, strokes[0].area, strokes[1].area], [2, true, undefined]);
    assert.equal(run(ctx, 'gpencil.fill', { point: [5, 0, 0] }), 'CANCELLED');
    run(ctx, 'gpencil.vertex_paint', { points: [[0, 0, 0]], color: [0, 1, 0], strength: 1 });
    assert.deepEqual(strokes[0].fillColor, [0, 1, 0], 'painting a filled area colours it');
  });
});

describe('grease pencil: colours and weights on points', () => {
  test('paint colours only near the brush, in parts that together cover the stroke', () => {
    const s = line(41);
    assert.ok(paintStrokes([s], [[0.5, 0, 0]], { color: [1, 0, 0], radius: 0.2, strength: 1 }) > 0);
    const parts = gpencilMeshes({ layers: [{ color: [0, 0, 1], strokes: [s] }] }, 1).filter((p) => p.lines.faces.length);
    const at = (x) => parts.find((p) => p.lines.faces.some((f) => Math.min(...f.map((i) => p.lines.verts[i][0])) <= x && Math.max(...f.map((i) => p.lines.verts[i][0])) >= x)).color;
    assert.ok(at(0.5)[0] > 0.9 && at(0.5)[2] < 0.1);
    assert.deepEqual(at(0.1), [0, 0, 1]);
    assert.ok(Math.abs(parts.reduce((t, p) => t + area(p.lines), 0) - 0.02) < 1e-6);
    paintStrokes([s], [[0.5, 0, 0]], { radius: 5, strength: 1, mode: 'ERASE' });
    paintStrokes([s], [[0.5, 0, 0]], { radius: 5, strength: 1, mode: 'ERASE' });
    assert.ok(s.colors[20][3] < 0.01);
  });
  test('a modifier with a group moves points by their weight', () => {
    const s = line();
    weightStrokes([s], [[1, 0, 0]], { group: 'G', radius: 0.5, strength: 1 });
    const m = { ...createGPModifier('OFFSET'), location: [0, 0, 1], group: 'G' };
    const [r] = applyGPModifiers({ modifiers: [m] }, { name: 'L' }, [s], 1).strokes;
    assert.ok(r.points[0][2] === 0 && Math.abs(r.points[10][2] - 1) < 1e-9 && r.points[8][2] > 0 && r.points[8][2] < 1);
  });
});

describe('grease pencil: more modifiers', () => {
  const after = (type, props, strokes = [line()], layer = { name: 'L', color: [1, 0, 0], keyed: true, strokes }) => applyGPModifiers({ modifiers: [{ ...createGPModifier(type), ...props }] }, layer, strokes, 5);
  test('length, dashes and several strokes at once', () => {
    const ends = (r) => [r.strokes[0].points[0][0], r.strokes[0].points.at(-1)[0]];
    ends(after('LENGTH', { startFactor: 0.5, endFactor: 0.25 })).forEach((x, i) => assert.ok(Math.abs(x - [-0.5, 1.25][i]) < 1e-9));
    ends(after('LENGTH', { startFactor: -0.25, endFactor: -0.5 })).forEach((x, i) => assert.ok(Math.abs(x - [0.125, 0.5][i]) < 0.13));
    const dashes = after('DASH', { dash: 2, gap: 2 }).strokes;
    assert.deepEqual(dashes.map((s) => s.points.map((p) => Math.round(p[0] * 10))), [[0, 1, 2], [4, 5, 6], [8, 9, 10]]);
    const many = after('MULTIPLE', { count: 3, distance: 0.1, fade: 1 }).strokes;
    assert.equal(many.length, 3);
    assert.ok(Math.abs(Math.hypot(...many[0].points[3].map((x, k) => x - many[2].points[3][k])) - 0.2) < 1e-9);
    assert.deepEqual(many.map((s) => s.strength[0]), [0, 1, 0]);
  });
  test('time, colour and envelope', () => {
    const keyed = [{ ...line(), frame: 1 }, { ...line(5), frame: 10 }];
    assert.equal(after('TIME', { frames: 6 }, keyed).strokes[0].points.length, 5);
    const r = after('HUE_SATURATION', { hue: 1 / 3 });
    assert.ok(r.color[1] > 0.99 && r.color[0] < 0.01);
    const zigzag = { points: Array.from({ length: 41 }, (_, i) => [i / 40, i % 2 ? 0.05 : -0.05, 0]), width: 1 };
    const [e] = after('ENVELOPE', { spread: 4 }, [zigzag]).strokes;
    assert.ok(e.points.slice(5, 35).every((p) => Math.abs(p[1]) < 0.02) && e.pressure[20] > 5, 'a smooth line as wide as the zigzag');
  });
  test('what is drawn stays as it was', () => {
    const s = { ...line(), colors: line().points.map(() => [1, 1, 1, 1]), weights: { G: line().points.map(() => 1) } };
    const before = JSON.stringify(s);
    for (const type of ['LENGTH', 'DASH', 'MULTIPLE', 'HUE_SATURATION', 'ENVELOPE', 'SUBDIVIDE', 'TINT']) after(type, { group: 'G' }, [s]);
    assert.equal(JSON.stringify(s), before);
  });
});

describe('painting: stencils, selections, layers, surfaces', () => {
  const checker = { width: 2, height: 2, rgba: Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 255]) };
  const px = (image, x, y) => [...image.rgba.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
  test('a stencil repeats under the brush, as colour or as mask, and turns', () => {
    const s = stencilOf(checker, { size: 8 });
    assert.deepEqual([s(1, 1).color, s(5, 1).color, s(9, 1).color, s(-1, 1).color], [[1, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, 1]]);
    assert.deepEqual(stencilOf(checker, { size: 8, angle: 90 })(1, 1).color, [0, 0, 1]);
    const image = createImageBuffer(16, 16, [1, 1, 1, 1]);
    paintDabImage(image, 0.5, 0.5, { radius: 1000, stencil: s });
    assert.ok(px(image, 1, 1)[0] > 250 && px(image, 1, 1)[2] < 5 && px(image, 5, 1)[2] > 250);
    const masked = createImageBuffer(16, 16, [1, 1, 1, 1]);
    const white = { width: 2, height: 1, rgba: Uint8ClampedArray.from([255, 255, 255, 255, 0, 0, 0, 255]) };
    paintDabImage(masked, 0.5, 0.5, { radius: 1000, color: [0, 1, 0], stencil: stencilOf(white, { size: 16, mode: 'MASK' }) });
    assert.ok(px(masked, 2, 8)[0] < 5 && px(masked, 12, 8)[0] === 255);
  });
  test('paint on an empty layer keeps its colour to its edge', () => {
    const layer = createImageBuffer(32, 32, [0, 0, 0, 0]);
    paintDabImage(layer, 0.5, 0.5, { radius: 12, strength: 0.5, color: [1, 0.2, 0] });
    for (let i = 0; i < layer.rgba.length; i += 4) if (layer.rgba[i + 3] > 8) assert.ok(layer.rgba[i] > 250 && Math.abs(layer.rgba[i + 1] - 51) < 4, String(layer.rgba.slice(i, i + 4)));
  });
  test('a selection keeps paint inside it', () => {
    const image = createImageBuffer(20, 20, [1, 1, 1, 1]);
    const inside = selectionTest([[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]], 20, 20);
    paintDabImage(image, 0.5, 0.5, { radius: 1000, color: [0, 0, 0], inside });
    let painted = 0;
    for (let i = 0; i < image.rgba.length; i += 4) if (image.rgba[i] < 128) painted++;
    assert.equal(painted, 100);
  });
  test('layers: order, opacity, blending, and a see-through place shows what is below', () => {
    const solid = (c) => createImageBuffer(2, 1, c).rgba;
    const top = solid([0, 0, 1, 1]);
    top[7] = 0;
    const out = createImageBuffer(2, 1);
    const go = (extra) => { flattenLayers([{ rgba: solid([1, 0.5, 0, 1]) }, { rgba: top, ...extra }], out); return [px(out, 0, 0), px(out, 1, 0)]; };
    assert.deepEqual(go({}), [[0, 0, 255, 255], [255, 128, 0, 255]]);
    assert.deepEqual(go({ opacity: 0.5 })[0], [128, 64, 128, 255]);
    assert.deepEqual(go({ blend: 'ADD' })[0], [255, 128, 255, 255]);
    assert.deepEqual(go({ blend: 'MULTIPLY' })[0], [0, 0, 0, 255]);
    assert.deepEqual(go({ hide: true })[0], [255, 128, 0, 255]);
    flattenLayers([{ rgba: top, opacity: 0.5 }], out);
    assert.deepEqual(px(out, 0, 0), [0, 0, 255, 128]);
  });
  test('layer operators: the first one keeps the picture, removing and moving change it, flattening leaves one picture', () => {
    const ctx = { doc: createDocument(), notify() {}, images: {} };
    run(ctx, 'image.new', { name: 'P', width: 4, height: 4, color: [1, 0, 0] });
    const image = ctx.doc.images[0];
    run(ctx, 'image.layer_add', { image: image.id });
    const entry = ctx.images[image.id];
    assert.deepEqual([image.layers.length, image.activeLayer, image.layers[0].name], [2, 1, 'Base']);
    entry.layers[image.layers[1].id].rgba.set([0, 255, 0, 255], 0);
    run(ctx, 'image.layer_move', { image: image.id, index: 1, by: -1 });
    assert.deepEqual(px(entry, 0, 0), [255, 0, 0, 255]);
    run(ctx, 'image.layer_move', { image: image.id, index: 0, by: 1 });
    assert.deepEqual([px(entry, 0, 0), px(entry, 1, 0)], [[0, 255, 0, 255], [255, 0, 0, 255]]);
    const { dataUrl } = image;
    run(ctx, 'image.layer_flatten', { image: image.id });
    assert.ok(!image.layers && !entry.layers && image.dataUrl === dataUrl);
  });
  test('cloning, smearing and softening over a surface read from where it really is, across UV islands', () => {
    // Two halves whose UVs lie apart and turned round, so that neighbours on the surface are not neighbours in the picture.
    const cube = cubeMesh(2);
    cube.uvs = cube.faces.map((f, i) => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => [(u * 0.9 + 0.05 + (i % 3)) / 3, (v * 0.9 + 0.05 + Math.floor(i / 3)) / 2]));
    const image = createImageBuffer(96, 64, [1, 1, 1, 1]);
    texturePaintDab(cube, image, [1, 0, 0], { radius: 0.6, color: [1, 0, 0] });
    const nearest = surfaceIndex(cube);
    const read = surfaceReader(cube, { ...image, rgba: image.rgba.slice() }, nearest);
    assert.ok(read([1, 0, 0])[1] < 0.2 && read([-1, 0, 0])[1] === 1);
    const box = {};
    texturePaintDab(cube, image, [0, 0, 1], { radius: 0.5, tool: 'CLONE', read: (p) => read(p), offset: [1, 0, -1], box });
    const look = surfaceReader(cube, image, nearest);
    assert.ok(look([0, 0, 1])[1] < 0.35 && look([0, 0, -1])[1] === 1, String(look([0, 0, 1])));
    assert.ok(box.x1 > box.x0 && box.y1 > box.y0);
    const before = look([0.55, 0, 1])[1];
    texturePaintDab(cube, image, [0.5, 0, 1], { radius: 0.4, tool: 'SMEAR', from: [0, 0, 1], read: surfaceReader(cube, { ...image, rgba: image.rgba.slice() }, nearest) });
    assert.ok(look([0.5, 0, 1])[1] < before);
  });
});
