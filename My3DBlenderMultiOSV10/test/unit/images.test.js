// Pictures of a document: turning, resizing, inverting, test grids, tiles, the rendered region, curves of the view, sequences and pictures as planes.
// Numbers marked as the reference's were read from Blender 4.5 in background mode with the same pictures.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultScene, deserialize, getObject, newId, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { canRun, run } from '../../src/core/ops.js';
import { flipPicture, generatedPicture, histogramOf, resizePicture, rotatePicture, sampleColour, sampleLine } from '../../src/core/imageedit.js';
import { activeTile, addImage, isChanged, keepMark, userFrame } from '../../src/core/imageops.js';
import { regionPicture, regionPixels } from '../../src/core/renderregion.js';
import { bendTable, plainViewCurves, viewBend } from '../../src/core/viewcurves.js';
import { toDisplay } from '../../src/core/pathtracer.js';

/** Three by two, its first pixel lower left, as the reference made it. */
const small = () => { const rgba = new Uint8ClampedArray(24); for (let i = 0; i < 6; i++) rgba.set([i * 20, 200 - i * 10, i * i * 3, i % 3 ? 255 : 100], ((1 - Math.floor(i / 3)) * 3 + (i % 3)) * 4); return { width: 3, height: 2, rgba }; };
/** The values from the lower left, as bytes. */
const fromBelow = ({ width, height, rgba }) => { const out = []; for (let y = height - 1; y >= 0; y--) out.push(...rgba.subarray(y * width * 4, (y + 1) * width * 4)); return out; };
const reds = (p) => Array.from({ length: p.width * p.height }, (_, i) => p.rgba[i * 4]);
function setup() {
  const doc = createDefaultScene();
  const ctx = { doc, images: {}, history: new History() };
  const add = (picture = small(), name = 'Pic', more = {}) => addImage(ctx, name, { ...picture, rgba: new Uint8ClampedArray(picture.rgba) }, more);
  return { ctx, doc, add, op: (id, p) => run(ctx, id, p) };
}

describe('pictures', () => {
  test('flip and quarter turns put each pixel where it belongs', () => {
    const p = { width: 3, height: 2, rgba: new Uint8ClampedArray([1, 2, 3, 4, 5, 6].flatMap((x) => [x, 0, 0, 255])) };
    assert.deepEqual(reds(flipPicture(p, true, false)), [3, 2, 1, 6, 5, 4]);
    assert.deepEqual(reds(flipPicture(p, false, true)), [4, 5, 6, 1, 2, 3]);
    const right = rotatePicture(p, 90);
    assert.deepEqual([right.width, right.height, ...reds(right)], [2, 3, 4, 1, 5, 2, 6, 3]);
    assert.deepEqual(reds(rotatePicture(p, 270)), [3, 6, 2, 5, 1, 4]);
    assert.deepEqual(reds(rotatePicture(p, 180)), [6, 5, 4, 3, 2, 1]);
    assert.deepEqual(reds(rotatePicture(right, 270)), reds(p), 'and back');
  });
  test('resizing gives the reference\'s colours to one level of 255', () => {
    const seen = {
      '2,2': [0.0275, 0.7725, 0.0039, 0.5922, 0.1294, 0.7176, 0.0353, 1, 0.2627, 0.6549, 0.1333, 0.5922, 0.3647, 0.6, 0.2588, 1],
      '3,1': [0.1176, 0.7255, 0.051, 0.3922, 0.1961, 0.6863, 0.098, 1, 0.2745, 0.6471, 0.1686, 1],
      '1,1': [0.1961, 0.6863, 0.1059, 0.7961],
      '5,3': [0, 0.7843, 0, 0.3922, 0.0314, 0.7686, 0.0039, 0.6353, 0.0784, 0.7451, 0.0118, 1, 0.1255, 0.7216, 0.0314, 1, 0.1569, 0.7059, 0.0471, 1, 0.1176, 0.7255, 0.051, 0.3922, 0.149, 0.7098, 0.0706, 0.6353, 0.1961, 0.6863, 0.098, 1],
    };
    for (const [size, want] of Object.entries(seen)) {
      const got = fromBelow(resizePicture(small(), ...size.split(',').map(Number)));
      want.forEach((v, i) => assert.ok(Math.abs(got[i] - v * 255) <= 1.05, `${size} [${i}]: ${got[i]} and ${(v * 255).toFixed(1)}`));
    }
  });
  test('a new picture can be a UV grid or a colour grid, and knows what it was made of', () => {
    const { ctx, doc, op } = setup();
    op('image.new', { name: 'Grid', width: 64, height: 32, generated_type: 'UV_GRID' });
    const [image] = doc.images;
    assert.deepEqual([image.generated.type, image.width, image.height, ctx.newImage], ['UV_GRID', 64, 32, image.id]);
    assert.deepEqual(reds(generatedPicture('UV_GRID', 64, 32, [0, 0, 0, 1])), reds(ctx.images[image.id]));
    assert.ok(new Set(reds(generatedPicture('COLOR_GRID', 256, 256, [0, 0, 0, 1]))).size > 8, 'colours');
    assert.deepEqual([...generatedPicture('BLANK', 2, 1, [1, 0, 0.5, 0.5]).rgba.subarray(0, 4)], [255, 0, 128, 128]);
  });
  test('operators work on the named picture, undo, and leave others alone', () => {
    const { ctx, doc, add, op } = setup();
    const [a, b] = [add(), add(small(), 'Other')];
    ctx.history.reset(doc);
    const was = [...ctx.images[b.id].rgba];
    op('image.invert', { image: a.id, invert_r: true });
    assert.equal(ctx.images[a.id].rgba[0], 255 - small().rgba[0]);
    assert.equal(ctx.images[a.id].rgba[1], small().rgba[1]);
    assert.deepEqual([...ctx.images[b.id].rgba], was);
    op('image.resize', { image: a.id, size: [6, 4] });
    assert.deepEqual([doc.images[0].width, doc.images[0].height, ctx.images[a.id].width], [6, 4, 6]);
    assert.equal(run(ctx, 'image.invert', { image: a.id }), 'CANCELLED', 'no channel chosen');
    const before = deserialize(ctx.history.undo());
    assert.equal(before.images[0].width, 3);
  });
  test('a picture that was changed since it was kept says so', () => {
    const { add, op } = setup();
    const image = add();
    assert.equal(isChanged(image), false);
    op('image.flip', { use_flip_x: true });
    assert.equal(isChanged(image), true);
    keepMark(image);
    assert.equal(isChanged(image), false);
  });
  test('an image can be deleted', () => { const { doc, add, op } = setup(); add(); add(small(), 'Two'); op('image.remove', { image: 'Pic' }); assert.deepEqual(doc.images.map((i) => i.name), ['Two']); });
});

describe('tiles', () => {
  test('tiles are added in order, filled, worked on one by one, and the next becomes the first', () => {
    const { ctx, doc, add, op } = setup();
    const image = add();
    op('image.use_tiles', { on: true });
    op('image.tile_add', { number: 1003, width: 4, height: 4, color: [1, 0, 0], label: 'far' });
    op('image.tile_add', { number: 1002, count: 2, width: 2, height: 2, color: [0, 1, 0] });
    assert.deepEqual(image.tiles.map((t) => t.number), [1001, 1002, 1003], '1003 was there');
    assert.deepEqual([image.tiles[2].label, image.tiles[2].width, activeTile(image)], ['far', 4, 1002]);
    op('image.invert', { invert_g: true });
    assert.deepEqual([...ctx.images[image.id].tiles[1002].rgba.subarray(0, 4)], [0, 0, 0, 255]);
    assert.deepEqual([...ctx.images[image.id].tiles[1003].rgba.subarray(0, 4)], [255, 0, 0, 255]);
    op('image.resize', { size: [8, 8], all_udims: true });
    assert.deepEqual(image.tiles.map((t) => t.width), [8, 8, 8]);
    image.activeTile = 1001;
    op('image.tile_remove');
    assert.deepEqual([image.tiles.map((t) => t.number).join(), image.tiles[0].dataUrl, image.width], ['1002,1003', undefined, 8]);
    assert.deepEqual([...ctx.images[image.id].rgba.subarray(0, 4)], [0, 0, 0, 255], 'its pixels are the picture\'s now');
    op('image.tile_fill', { color: [0, 0, 1], width: 2, height: 2 });
    assert.deepEqual([...ctx.images[image.id].rgba.subarray(0, 4)], [0, 0, 255, 255]);
    const again = deserialize(serialize(doc)).images[0];
    assert.deepEqual(again.tiles.map((t) => t.number), [1002, 1003], 'saved and loaded');
    op('image.use_tiles', { on: false });
    assert.equal(image.tiles, undefined);
    assert.equal(canRun(ctx, 'image.tile_add'), false);
  });
});

describe('what is shown and rendered', () => {
  test('the region in pixels and a picture cut down to it', () => {
    const render = { useBorder: true, border: { x0: 0.25, y0: 0.5, x1: 0.75, y1: 1 } };
    assert.deepEqual(regionPixels(render, 8, 4), [2, 0, 6, 2]);
    assert.equal(regionPixels({ ...render, useBorder: false }, 8, 4), null);
    const picture = { width: 8, height: 4, data: Float32Array.from({ length: 8 * 4 * 4 }, (_, i) => Math.floor(i / 4) + 1) };
    const cut = regionPicture(picture, [2, 0, 6, 2], true);
    assert.deepEqual([cut.width, cut.height, cut.data[0], cut.data[4 * 4]], [4, 2, 3, 11]);
    const kept = regionPicture(picture, [2, 0, 6, 2], false);
    assert.deepEqual([kept.width, kept.data[0], kept.data[2 * 4], kept.data[6 * 4]], [8, 0, 3, 0]);
  });
  test('the region is set from shares or pixels, and cleared', () => {
    const { ctx, doc, op } = setup();
    op('image.render_border', { border: [0.1, 0.2, 0.5, 0.6] });
    assert.deepEqual([doc.render.useBorder, doc.render.border], [true, { x0: 0.1, y0: 0.2, x1: 0.5, y1: 0.6 }]);
    Object.assign(doc.render, { width: 200, height: 100 });
    op('image.render_border', { xmin: 50, xmax: 100, ymin: 10, ymax: 60 });
    assert.deepEqual(doc.render.border, { x0: 0.25, y0: 0.1, x1: 0.5, y1: 0.6 });
    op('image.clear_render_border');
    assert.equal(doc.render.useBorder, false);
    assert.equal(run(ctx, 'image.render_border', {}), 'CANCELLED', 'without an editor nothing can be drawn');
  });
  test('black and white points spread the light between them, and a straight curve changes nothing', () => {
    const curves = plainViewCurves();
    assert.equal(viewBend(curves), null);
    assert.equal(viewBend({ ...curves, use: false, white: [0.5, 0.5, 0.5] }), null);
    const bend = viewBend({ ...curves, black: [0.2, 0, 0], white: [0.6, 1, 2] });
    assert.ok(Math.abs(bend(0.4, 0) - 0.5) < 1e-9 && bend(0.3, 1) === 0.3 && Math.abs(bend(1, 2) - 0.5) < 1e-9);
    const light = { width: 1, height: 1, data: Float32Array.from([0.4, 0.3, 1, 1]) };
    const plain = toDisplay(light, { exposure: 0, gamma: 1, viewTransform: 'STANDARD' });
    const same = toDisplay(light, { exposure: 0, gamma: 1, viewTransform: 'STANDARD', viewCurves: curves });
    assert.deepEqual([...plain], [...same]);
    assert.ok(Math.abs(toDisplay(light, { exposure: 0, gamma: 1, viewTransform: 'STANDARD', viewCurves: { ...curves, white: [0.4, 1, 1] } })[0] - 255) <= 1);
  });
  test('reading a pixel, a patch and a line, and counting brightness', () => {
    const p = small();
    const hit = sampleColour(p, [0.5, 0.25]);
    assert.deepEqual([hit.x, hit.y, Math.round(hit.value[0] * 255), Math.round(hit.value[1] * 255)], [1, 0, 20, 190]);
    assert.equal(sampleColour(p, [1.1, 0.5]), null);
    assert.equal(Math.round(sampleColour(p, [0.5, 0.25], 3).value[0] * 255), 50, 'the mean of all six');
    const line = sampleLine({ width: 2, height: 1, data: Float32Array.from([0, 0, 0, 1, 1, 1, 1, 1]) }, [0.25, 0.5], [0.75, 0.5], 3);
    assert.deepEqual(line.map((c) => c[0]), [0, 0.5, 1]);
    assert.equal(sampleLine(p, [-1, 0.5], [0.5, 0.5], 3)[0], null);
    const counts = histogramOf(p, p.rgba);
    assert.deepEqual([counts.r[0], counts.r[100], counts.r.reduce((a, b) => a + b)], [1, 1, 6]);
  });
});

describe('sequences', () => {
  test('which frame of a sequence the scene shows', () => {
    const at = (user, frame, count = 5) => userFrame(user, count, frame);
    assert.deepEqual([0, 1, 3, 5, 9].map((f) => at({ frames: 5, start: 1 }, f)), [0, 0, 2, 4, 4], 'held at the ends');
    assert.deepEqual([0, 1, 6, 7].map((f) => at({ frames: 5, start: 1, cyclic: true }, f)), [4, 0, 0, 1]);
    assert.deepEqual([10, 11].map((f) => at({ frames: 2, start: 10, offset: 2 }, f)), [2, 3]);
    assert.equal(at({ frames: 9, start: 1, offset: 3 }, 4), null, 'past the files there is nothing');
  });
  test('the number of frames follows the movie', () => {
    const { doc, op } = setup();
    doc.clips = [{ id: 'c', name: 'run', kind: 'IMAGES', frames: [{}, {}, {}], length: 3, fps: 24, start: 1, tracks: [] }];
    doc.images.push({ id: newId('img'), name: 'run', source: 'SEQUENCE', clip: 'c', dataUrl: '', user: { frames: 1 } });
    op('image.match_movie_length');
    assert.equal(doc.images[0].user.frames, 3);
  });
});

describe('pictures as planes', () => {
  const near = (a, b, e = 1e-3) => a.every((x, i) => Math.abs(x - b[i]) < e);
  function planes() {
    const s = setup();
    const camera = getObject(s.doc, s.doc.activeCamera);
    Object.assign(camera, { location: [7.358891, -6.925791, 4.958309], rotation: [63.559319, 0, 46.691939], rotationMode: 'XYZ' });
    Object.assign(camera.data, { kind: 'PERSP', lens: 50, sensorWidth: 36, sensorFit: 'AUTO', shiftX: 0, shiftY: 0 });
    Object.assign(s.doc.render, { width: 1920, height: 1080, percent: 100 });
    s.doc.cursor = [0, 0, 0];
    const wide = s.add({ width: 40, height: 10, rgba: new Uint8ClampedArray(1600).fill(255) }, 'wide.png');
    const make = (p = {}, n = 1) => { s.op('image.import_as_mesh_planes', { images: Array(n).fill(wide.id), ...p }); return s.doc.selected.map((id) => getObject(s.doc, id)); };
    return { ...s, make, wide, half: (o) => [0, 1].map((k) => Math.max(...o.data.verts.map((v) => v[k]))) };
  }
  test('a plane one high, of the picture\'s shape, faces the camera\'s main axis as the reference\'s does', () => {
    const { make, half } = planes();
    const [o] = make();
    assert.ok(near(half(o), [2, 0.5]) && near(o.rotation, [90, 0, 90]), JSON.stringify([half(o), o.rotation]));
    assert.deepEqual([o.data.faces, o.data.uvs.map((x) => [...x]).flat(3)], [[[0, 1, 3, 2]], [0, 0, 1, 0, 1, 1, 0, 1]]);
  });
  test('each axis turns it as in the reference', () => {
    const { make } = planes();
    for (const [axis, turn] of Object.entries({ '+X': [90, 0, 90], '-X': [90, 0, -90], '+Y': [90, 0, 180], '-Y': [90, 0, 0], '+Z': [0, 0, 0], '-Z': [0, 180, 0] })) assert.ok(near(make({ align_axis: axis })[0].rotation, turn), axis);
    assert.ok(near(make({ align_axis: 'CAM' })[0].rotation, [63.559, 0, 46.692]));
  });
  test('it fills or fits the camera\'s picture as the reference\'s does', () => {
    const { make, half } = planes();
    const [a] = make({ size_mode: 'CAMERA', align_axis: 'CAM' });
    assert.ok(near(half(a), [9.1175, 2.2794], 2e-3) && near(a.location, [0.0194, -0.0183, -0.0537], 2e-3), JSON.stringify([half(a), a.location]));
    assert.ok(near(half(make({ size_mode: 'CAMERA', align_axis: 'CAM', fill_mode: 'FIT' })[0]), [4.0522, 1.0131], 2e-3));
    assert.ok(near(half(make({ size_mode: 'DPBU', factor: 20 })[0]), [1, 0.25]));
    assert.ok(near(half(make({ size_mode: 'DPI', factor: 300 })[0]), [0.0016933, 0.0004233], 1e-6));
  });
  test('several stand beside each other, and tracking adds the constraint', () => {
    const { make } = planes();
    const two = make({}, 2);
    assert.ok(near(two[1].location, [0, 4.1, 0]), JSON.stringify(two[1].location));
    assert.ok(near(make({ align_axis: '+Z', offset_axis: '+Y', offset_amount: 0.5 }, 2)[1].location, [0, 1.5, 0]));
    assert.deepEqual(make({ offset: false }, 2)[1].location, [0, 0, 0]);
    const [c] = make({ align_axis: 'CAM', align_track: true })[0].constraints;
    assert.equal(c.type, 'COPY_ROTATION');
    const [l] = make({ align_track: true })[0].constraints;
    assert.deepEqual([l.type, l.axis, l.lock], ['LOCKED_TRACK', 'Z', 'Y']);
  });
  test('the material follows the settings, and alpha can be left out', () => {
    const { make, doc, wide } = planes();
    const material = (p) => { const id = make(p)[0].materials[0]; return doc.materials.find((m) => m.id === id); };
    const m = material({ shader: 'EMISSION', emit_strength: 2, render_method: 'BLENDED', use_backface_culling: true });
    const shader = m.nodes.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
    assert.deepEqual([shader.values['Emission Strength'], m.renderMethod, m.backfaceCulling], [2, 'BLENDED', true]);
    assert.ok(m.nodes.links.some((l) => l.in === 'Alpha') && m.nodes.links.some((l) => l.in === 'Emission'));
    material({ shader: 'SHADELESS' });
    assert.ok(doc.nodeGroups.some((g) => g.name === 'IAP_SHADELESS'));
    material({ use_transparency: false });
    assert.equal(wide.alphaMode, 'NONE');
  });
  test('an empty that shows a picture becomes a plane in its place', () => {
    const { doc, op, wide, half } = planes();
    op('object.empty_add');
    const empty = getObject(doc, doc.activeId);
    Object.assign(empty, { location: [1, 2, 3], name: 'Ref' });
    Object.assign(empty.data, { display: 'IMAGE', image: wide.id, size: 5 });
    delete empty.data.offset;
    op('image.convert_to_mesh_plane');
    const made = getObject(doc, doc.activeId);
    assert.ok(made.type === 'MESH' && made.name === 'Ref' && near(made.location, [1, 2, 3]) && near(half(made), [2.5, 0.625]), JSON.stringify([made.type, made.name, half(made)]));
    assert.equal(getObject(doc, empty.id), null);
  });
});

describe('texture slots of particles', () => {
  test('copy, paste and move', () => {
    const { ctx, doc, op } = setup();
    const obj = doc.objects.find((o) => o.type === 'MESH');
    doc.activeId = obj.id;
    obj.particles = [{ textures: [{ id: 'a', texture: 'one', strength: 0.5 }, { id: 'b', texture: 'two', strength: 1 }], activeTexture: 0 }];
    op('texture.slot_copy');
    obj.particles[0].activeTexture = 1;
    op('texture.slot_paste');
    assert.deepEqual(obj.particles[0].textures[1], { id: 'b', texture: 'one', strength: 0.5 });
    obj.particles[0].textures[1].texture = 'three';
    op('texture.slot_move', { type: 'UP' });
    assert.deepEqual([obj.particles[0].textures.map((x) => x.texture).join(), obj.particles[0].activeTexture], ['three,one', 0]);
    assert.equal(run(ctx, 'texture.slot_move', { type: 'UP' }), 'CANCELLED');
  });
});

describe('the colour grid and the curves of the view', () => {
  /** The reference's colour grid of 300 by 200: what each 25 by 25 pixels come to on average, from the lower left. */
  const GRID = [84.36,77.87,82.59,90.34,80.36,72.47,65.67,63.6,66.52,55.45,84.93,89.14,82.05,93.22,101.8,99.07,94.06,74.18,83.16,88.04,87.11,66.79,88.73,103.24,87.83,103.21,105.98,110.96,100.03,82.07,89.81,104.46,103.48,70.36,96.82,106.28,95.58,95.97,108.49,113.42,103.63,91.43,91.57,93.23,97.9,71.61,105.85,116.79,89.93,96.41,103.63,111.03,116.09,90.07,91.58,88.77,75.53,81.65,106.85,118.33,87.72,82.8,93.88,109.35,101.19,117.85,115.68,111.07,106.8,97.83,111.85,112.24,85.46,91.07,105.81,112.86,110.63,123.09,125.73,125.3,112.33,109.43,115.78,119.17,88.89,100.22,117.17,119.51,118.56,129.15,120.14,122.86,127.91,115,122.55,113.18];
  test('the colour grid, its letters with it, is the reference’s', () => {
    const [w, h] = [300, 200]; const { rgba } = generatedPicture('COLOR_GRID', w, h); let worst = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) {
      let sum = 0;
      for (let j = 0; j < 25; j++) for (let i = 0; i < 25; i++) for (let c = 0; c < 3; c++) sum += rgba[((h - 1 - y * 25 - j) * w + x * 25 + i) * 4 + c];
      worst = Math.max(worst, Math.abs(sum / 1875 - GRID[y * 12 + x]));
    }
    assert.ok(worst < 0.05, `${worst}`);
  });
  test('as light the grids are the same pictures, finer', () => {
    for (const type of ['UV_GRID', 'COLOR_GRID']) {
      const [bytes, light] = [generatedPicture(type, 160, 140), generatedPicture(type, 160, 140, undefined, true)];
      const shown = (x) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
      let worst = 0; for (let i = 0; i < light.data.length; i++) if (i % 4 < 3) worst = Math.max(worst, Math.abs(shown(light.data[i]) - bytes.rgba[i]));
      assert.ok(worst < 5, `${type}: ${worst}`);
    }
  });
  test('the table the 3D view reads bends like the render’s curves, inside and outside 0 to 1', () => {
    const curves = { use: true, values: { curve: '~ 0,0 0.5,0.8 1,1', curveR: '~ 0,1 1,0', curveG: '~ 0,0 1,1', curveB: '~ 0,0 0.3,0.6 1,0.9' }, black: [0.01, 0, 0], white: [0.9, 1, 1] };
    const bend = viewBend(curves); const b = bendTable(curves); const steps = b.table.length / 4 - 1;
    const read = (x, k) => { if (x < 0) return b.table[k] + x * b.below[k]; if (x > 1) return b.table[steps * 4 + k] + (x - 1) * b.above[k]; const i = Math.min(steps - 1, Math.floor(x * steps)); const f = x * steps - i; return b.table[i * 4 + k] * (1 - f) + b.table[(i + 1) * 4 + k] * f; };
    for (let c = 0; c < 3; c++) for (let x = -0.5; x < 1.6; x += 0.037) assert.ok(Math.abs(read(read((x - b.black[c]) * b.scale[c], 3), c) - bend(x, c)) < 0.003, `${c} ${x}`);
    assert.equal(bendTable(plainViewCurves()), null);
  });
});
