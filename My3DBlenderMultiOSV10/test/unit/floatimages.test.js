// Pictures in floating point: new ones, tiles, painting on them, keeping them in the document and in files.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4 } from 'three';
import { createDefaultScene, deserialize, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { run } from '../../src/core/ops.js';
import { ESSENTIAL_BRUSHES, activeBrush, paintOf, setBrushValue, setModeValue } from '../../src/core/brushes.js';
import { localView } from '../../src/core/brushview.js';
import { encodePicture } from '../../src/core/comp/files.js';
import { isChanged } from '../../src/core/imageops.js';
import { keepFrame, plainAgain } from '../../src/core/lightpixels.js';
import { toLight } from '../../src/core/paintcolor.js';
import { stencilOf } from '../../src/core/paint.js';
import { holdsFile, readPicture, withLight } from '../../src/core/picturefile.js';
import { canvasOf, openFlatStroke } from '../../src/core/strokerun.js';
import { fromBytes } from '../../src/core/bytes64.js';

const near = (a, b, e = 1e-5, what = '') => assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= e), `${what} ${a} ≠ ${b}`);
function setup(props = {}) {
  const doc = createDefaultScene();
  const ctx = { doc, images: {}, history: new History() };
  run(ctx, 'image.new', { name: 'Light', width: 64, height: 48, color: [0.5, 0.25, 0, 1], float: true, ...props });
  const image = doc.images.at(-1);
  return { doc, ctx, image, entry: () => ctx.images[image.id], op: (id, p) => run(ctx, id, p) };
}
const pixel = ({ width, data }, x, y) => Array.from(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
const brush = (doc, type, values) => {
  paintOf(doc).active.IMAGE = ESSENTIAL_BRUSHES.find((b) => b.mode === 'IMAGE' && b.values.type === type).id;
  for (const [key, value] of Object.entries({ strength: 1, pressureStrength: false, pressureSize: false, adjustStrength: false, antialiasing: false, curvePreset: 'CONSTANT', ...values })) setBrushValue(doc, 'IMAGE', key, value);
};
const draw = (stroke, points) => { points.forEach(([x, y], i) => { const s = { x, y, pressure: 1, time: i }; if (i) stroke.move(s); else stroke.begin(s); }); return stroke.finish(); };
/** What opening the document anew gives for a picture. */
const reread = (holder) => withLight(holder, {});

describe('pictures in floating point', () => {
  test('a new one keeps its numbers in the document beside a preview', () => {
    const { image, entry } = setup();
    near(pixel(entry(), 3, 3), [toLight(0.5), toLight(0.25), 0, 1], 1e-6);
    assert.deepEqual([image.file.kind, holdsFile(image), image.generated.float, entry().straight, isChanged(image)], ['EXR', true, true, true, false]);
    near(Array.from(entry().rgba.subarray(0, 4)), [128, 64, 0, 255], 1);
    assert.deepEqual(reread(image).data, entry().data);
    const plain = setup({ float: false });
    assert.deepEqual([plain.image.file, plain.entry().data], [undefined, undefined]);
  });

  test('paint brighter than 1 lies on it, is kept, and is undone', () => {
    const { doc, ctx, image, entry } = setup();
    ctx.history.reset(doc);
    const was = entry().data.slice();
    const text = serialize(doc);
    brush(doc, 'DRAW', { size: 6, color: [4, 2, 0.5], spacing: 10 });
    assert.ok(draw(openFlatStroke(ctx, image), [[20, 20], [40, 20]]));
    near(pixel(entry(), 30, 20), [4, 2, 0.5, 1], 1e-4);
    near(pixel(entry(), 30, 40), [toLight(0.5), toLight(0.25), 0, 1], 1e-6);
    assert.deepEqual(reread(image).data, entry().data, 'the file holds what was painted');
    assert.ok(isChanged(image) && holdsFile(image));
    ctx.history.push(doc, 'Paint');
    assert.ok(ctx.history.current.text.length < 60000 && !/"data":"[^"@]{2000}/.test(ctx.history.current.text), 'undo holds the numbers once');
    const back = deserialize(ctx.history.undo());
    assert.deepEqual(reread(back.images[0]).data, was);
    assert.equal(back.images[0].dataUrl, deserialize(text).images[0].dataUrl);
    // A second stroke writes only the rows it changed anew, and they read the same.
    const now = deserialize(ctx.history.redo()).images[0];
    assert.deepEqual(reread(now).data, entry().data);
    draw(openFlatStroke(ctx, image), [[10, 40], [50, 40]]);
    assert.deepEqual(reread(image).data, entry().data);
  });

  test('half a coat mixes light, not what a screen shows', () => {
    const { doc, ctx, image, entry } = setup({ color: [0, 0, 0, 1] });
    brush(doc, 'DRAW', { size: 8, strength: 0.5, color: [2, 1, 0], spacing: 100, accumulate: false });
    draw(openFlatStroke(ctx, image), [[30, 20]]);
    near(pixel(entry(), 30, 20), [1, 0.5, 0, 1], 1e-4);
    setBrushValue(doc, 'IMAGE', 'blend', 'ADD');
    setBrushValue(doc, 'IMAGE', 'strength', 1);
    draw(openFlatStroke(ctx, image), [[30, 20]]);
    near(pixel(entry(), 30, 20), [3, 1.5, 0, 1], 1e-4);
  });

  test('softening, smearing, cloning, filling and masks work on light above 1', () => {
    const start = () => { const s = setup({ color: [0, 0, 0, 1] }); const { data } = s.entry(); for (let y = 0; y < 48; y++) for (let x = 32; x < 64; x++) data.set([8, 8, 8, 1], (y * 64 + x) * 4); return s; };
    let s = start();
    brush(s.doc, 'SOFTEN', { size: 10, blurKernel: 3, blurMode: 'BOX', spacing: 100 });
    draw(openFlatStroke(s.ctx, s.image), [[32, 20]]);
    const row = Array.from({ length: 8 }, (_, i) => pixel(s.entry(), 28 + i, 20)[0]);
    near(row, [0, 8 / 7, 16 / 7, 24 / 7, 32 / 7, 40 / 7, 48 / 7, 8], 1e-3);
    s = start();
    brush(s.doc, 'SMEAR', { size: 8, spacing: 10 });
    draw(openFlatStroke(s.ctx, s.image), [[40, 20], [24, 20]]);
    assert.ok(pixel(s.entry(), 28, 20)[0] > 4);
    s = start();
    brush(s.doc, 'CLONE', { size: 5, spacing: 100 });
    draw(openFlatStroke(s.ctx, s.image, { clone: [50, 20] }), [[12, 20]]);
    near(pixel(s.entry(), 12, 20), [8, 8, 8, 1], 1e-3);
    s = start();
    brush(s.doc, 'FILL', { color: [3, 0, 0], fillThreshold: 0.1, colorType: 'COLOR' });
    draw(openFlatStroke(s.ctx, s.image), [[50, 20]]);
    near([...pixel(s.entry(), 60, 2), ...pixel(s.entry(), 10, 2)], [3, 0, 0, 1, 0, 0, 0, 1], 1e-4);
    s = start();
    brush(s.doc, 'DRAW', { size: 6, color: [2, 2, 2], spacing: 100 });
    draw(openFlatStroke(s.ctx, s.image, { inside: (x) => x > 12 }), [[12, 20]]);
    near([pixel(s.entry(), 10, 20)[0], pixel(s.entry(), 14, 20)[0]], [0, 2], 1e-4);
  });

  test('a stencil in floating point keeps its light, and lays shown colours on bytes', () => {
    const cover = setup({ color: [0, 0, 0, 1], width: 8, height: 8 });
    cover.entry().data.fill(5);
    for (let i = 3; i < 256; i += 4) cover.entry().data[i] = 1;
    const stencil = stencilOf(cover.entry(), { mode: 'COLOR', size: 8 });
    for (const float of [true, false]) {
      const s = setup({ color: [0, 0, 0, 1], float });
      brush(s.doc, 'DRAW', { size: 6, spacing: 100 });
      draw(openFlatStroke(s.ctx, s.image, { stencil }), [[20, 20]]);
      if (float) near(pixel(s.entry(), 20, 20), [5, 5, 5, 1], 1e-4); else assert.deepEqual(Array.from(s.entry().rgba.subarray((20 * 64 + 20) * 4, (20 * 64 + 20) * 4 + 4)), [255, 255, 255, 255]);
    }
  });

  test('on a mesh: a float slot, a stroke through the UVs, and the colour picked up again', () => {
    const doc = createDefaultScene();
    const obj = doc.objects.find((o) => o.type === 'MESH');
    Object.assign(obj.data, { verts: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], faces: [[0, 1, 2, 3]], uvs: [[[0, 0], [1, 0], [1, 1], [0, 1]]], faceMat: null, loose: [], smooth: false });
    Object.assign(obj, { loc: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], modifiers: [] });
    Object.assign(doc, { activeId: obj.id, selected: [obj.id], mode: 'TEXTURE_PAINT' });
    const view = localView(new Matrix4().makeOrthographic(-1, 1, 1, -1, -10, 10), 200, 200);
    const ctx = { doc, images: {}, history: new History(), paintView: () => view };
    paintOf(doc).unified = { ...paintOf(doc).unified, useSize: false, useStrength: false, useColor: false };
    run(ctx, 'paint.add_texture_paint_slot', { width: 64, height: 64, color: [0.1, 0.1, 0.1, 1], float: true });
    const image = doc.images.at(-1);
    near(pixel(ctx.images[image.id], 5, 5), [0.1, 0.1, 0.1, 1], 1e-6);
    assert.ok(image.file);
    brush(doc, 'DRAW', { size: 40, color: [6, 3, 1], spacing: 100, lockSize: 'VIEW' });
    run(ctx, 'paint.image_paint', { stroke: [{ mouse: [100, 100], pressure: 1 }] });
    near(pixel(ctx.images[image.id], 32, 32), [6, 3, 1, 1], 1e-3);
    near(pixel(ctx.images[image.id], 5, 5), [0.1, 0.1, 0.1, 1], 1e-6);
    assert.deepEqual(reread(image).data, ctx.images[image.id].data);
    run(ctx, 'paint.sample_color', { location: [100, 100] });
    near(activeBrush(doc, 'IMAGE').values.color, [6, 3, 1], 1e-3);
    // A picture of light laid over the surface from the view keeps its light too.
    run(ctx, 'image.new', { name: 'Seen', width: 200, height: 200, color: [0, 0, 1, 1], float: true });
    const seen = doc.images.at(-1);
    ctx.images[seen.id].data.forEach((x, i, d) => { if (i % 4 === 2) d[i] = 20; });
    setModeValue(doc, 'IMAGE', 'paintMode', 'IMAGE');
    setModeValue(doc, 'IMAGE', 'canvas', image.id);
    run(ctx, 'paint.project_image', { image: seen.id });
    near(pixel(ctx.images[image.id], 20, 40), [0, 0, 20, 1], 1e-3);
  });

  test('tiles: in floating point each by itself, painted, filled, removed, read back', () => {
    const { doc, ctx, image, entry, op } = setup({ tiled: true, float: false });
    op('image.tile_add', { number: 1002, width: 32, height: 32, color: [1, 1, 1], float: true });
    assert.deepEqual([image.file, image.tiles[1].file.kind, entry().data], [undefined, 'EXR', undefined]);
    brush(doc, 'DRAW', { size: 6, color: [7, 1, 0], spacing: 100 });
    draw(openFlatStroke(ctx, image, { canvas: canvasOf(ctx, image, 1002) }), [[10, 10]]);
    near(pixel(entry().tiles[1002], 10, 10), [7, 1, 0, 1], 1e-3);
    assert.deepEqual(reread(image.tiles[1]).data, entry().tiles[1002].data);
    draw(openFlatStroke(ctx, image, { canvas: canvasOf(ctx, image, 1001) }), [[10, 10]]);
    assert.deepEqual([entry().data, Array.from(entry().rgba.subarray(2600, 2604))], [undefined, [255, 255, 0, 255]]);
    op('image.flip', { use_flip_x: true });
    near(pixel(entry().tiles[1002], 21, 10), [7, 1, 0, 1], 1e-3);
    image.activeTile = 1001;
    op('image.tile_remove');
    assert.deepEqual([image.tiles.length, image.file.kind, image.tiles[0].file, holdsFile(image)], [1, 'EXR', undefined, true]);
    near(pixel(entry(), 21, 10), [7, 1, 0, 1], 1e-3);
    op('image.tile_fill', { width: 8, height: 8, color: [1, 0, 0] });
    assert.deepEqual([image.file, entry().data, image.width], [undefined, undefined, 8]);
  });

  test('flipping, turning and resizing keep the numbers; inverting gives 1 less them', () => {
    const { image, entry, op } = setup({ generated_type: 'UV_GRID' });
    const was = entry().data.slice();
    op('image.flip', { use_flip_y: true });
    assert.deepEqual(pixel(entry(), 5, 0), Array.from(was.subarray((47 * 64 + 5) * 4, (47 * 64 + 5) * 4 + 4)));
    op('image.rotate_orthogonal', { degrees: '90' });
    op('image.resize', { size: [20, 30] });
    assert.deepEqual([image.width, image.height, entry().data.length], [20, 30, 2400]);
    const [r] = pixel(entry(), 3, 3);
    op('image.invert', { invert_r: true });
    near([pixel(entry(), 3, 3)[0]], [1 - r], 1e-6);
    assert.deepEqual(reread(image).data, entry().data);
  });

  test('a painted frame of a sequence in floating point keeps its numbers', () => {
    const { doc, ctx } = setup();
    const data = new Float32Array(16 * 16 * 4).fill(2); for (let i = 3; i < data.length; i += 4) data[i] = 1;
    doc.clips = [{ id: 'c', kind: 'IMAGES', frames: [{}, {}], length: 2 }];
    const image = { id: 'run', name: 'Run', source: 'SEQUENCE', clip: 'c', dataUrl: '', user: { frames: 2, start: 1, offset: 0 } };
    doc.images.push(image);
    doc.frame = 2;
    ctx.images.run = { width: 16, height: 16, rgba: new Uint8ClampedArray(16 * 16 * 4), data, straight: true, version: 0 };
    brush(doc, 'DRAW', { size: 4, color: [9, 0, 0], spacing: 100 });
    draw(openFlatStroke(ctx, image), [[8, 8]]);
    assert.deepEqual([Object.keys(image.edits), image.dataUrl, data[0], data[(8 * 16 + 8) * 4]], [['1'], '', 2, 2], 'the frame held for others stays');
    near(pixel({ width: 16, ...reread(image.edits[1]) }, 8, 8), [9, 0, 0, 1], 1e-3);
    assert.equal(keepFrame({ doc, images: {} }, image), false);
    // The scene went on while the stroke was drawn, and the other frame came in: the stroke stays with the frame it was drawn on.
    for (const light of [true, false]) {
      delete image.edits; doc.frame = 1;
      const held = { width: 16, height: 16, rgba: new Uint8ClampedArray(16 * 16 * 4).fill(255), ...(light ? { data: data.slice(), straight: true } : {}), frame: 0, version: 0 };
      const next = { ...held, rgba: held.rgba.slice(), ...(light ? { data: data.slice() } : {}), frame: 1 };
      ctx.images.run = held;
      const run = openFlatStroke(ctx, image);
      run.dab({ x: 8, y: 8 });
      doc.frame = 2; ctx.images.run = next;
      run.finish();
      assert.deepEqual([Object.keys(image.edits), next.rgba[(8 * 16 + 8) * 4 + 1]], [['0'], 255]);
    }
  });

  test('saved as EXR and HDR its numbers come back', async () => {
    const { entry } = setup({ color: [0, 0, 0, 1] });
    const { width, height, data } = entry();
    for (let i = 0; i < data.length; i += 4) data.set([(i / 4) % 64, 0.25, 12.5], i);
    for (const [format, color_mode, error] of [['OPEN_EXR', 'RGBA', 0], ['HDR', 'RGB', 0.3]]) {
      const bytes = await encodePicture({ width, height, data }, { format, color_mode, color_depth: '32' });
      const back = readPicture(new Uint8Array(await new Blob([bytes]).arrayBuffer()));
      assert.deepEqual([back.width, back.height], [width, height]);
      const light = back.data ?? back.light;
      near(Array.from(light.subarray(0, 400)), Array.from(data.subarray(0, 400)), error, format);
    }
  });

  test('paint layers, which hold bytes, refuse it; bytes painted over it leave no numbers behind', () => {
    const { ctx, image, entry, op } = setup();
    assert.throws(() => op('image.layer_add', { image: image.id }), /floating point/);
    assert.deepEqual([ctx.problem.code, image.layers], ['LIGHT', undefined]);
    plainAgain(image, entry());
    assert.deepEqual([image.file, entry().data], [undefined, undefined]);
    op('image.layer_add', { image: image.id });
    assert.equal(image.layers.length, 2);
    assert.ok(fromBytes(image.dataUrl.split(',')[1]).length);
  });
});
