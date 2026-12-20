// The compositor's keying, matte, filter and distort nodes.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { NODE_TYPES, createNode } from '../../src/core/nodes.js';
import { curveAt } from '../../src/core/nodes-comp.js';

const image = (w, h, f) => { const data = new Float32Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4); return { width: w, height: h, data }; };
const pixel = (img, x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
const near = (a, b, e = 1e-5) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= e, `${a} is not ${b}`));
const run = (type, values = {}, images = {}, ctx = {}) => {
  const node = createNode(type, 0, 0, values);
  const spec = NODE_TYPES[type];
  return spec.run((name) => images[name] ?? node.values[name] ?? spec.inputs.find((s) => s.name === name)?.def, node, ctx);
};
const total = (img) => { let s = 0; for (let i = 0; i < img.data.length; i += 4) s += img.data[i]; return s; };
const GREEN = [0.05, 0.8, 0.1, 1];
const SKIN = [0.8, 0.45, 0.35, 1];
const screen = image(8, 4, (x) => (x < 4 ? GREEN : SKIN));

describe('compositor: keying and mattes', () => {
  test('every keyer takes a green screen away and leaves the subject', () => {
    const key = GREEN.slice(0, 3);
    const cases = {
      CMP_KEYING_V1: { 'Key Color': key }, CMP_CHROMA_KEY_V1: { 'Key Color': key }, CMP_COLOR_KEY_V1: { 'Key Color': key }, CMP_DISTANCE_KEY_V1: { 'Key Color': key },
      CMP_CHANNEL_KEY_V1: { 'Limit High': 0.5 }, CMP_DIFFERENCE_KEY_V1: {},
    };
    for (const [type, values] of Object.entries(cases)) {
      const out = run(type, values, { Image: screen, 'Key Image': image(8, 4, () => GREEN) });
      near(pixel(out.Image, 1, 1), [0, 0, 0, 0]);
      assert.ok(Math.abs(pixel(out.Image, 6, 1)[3] - 1) < 1e-5, type);
      near(pixel(out.Image, 6, 1), SKIN, 1e-5);
      assert.ok(pixel(out.Matte, 1, 1)[0] < 1e-5 && pixel(out.Matte, 6, 1)[0] > 1 - 1e-5, type);
    }
  });
  test('keying: half the screen colour is half see-through, and its green goes; a garbage matte takes away, a core matte holds', () => {
    const mixed = image(1, 1, () => [0.425, 0.625, 0.225, 1]);
    const out = run('CMP_KEYING_V1', { 'Key Color': GREEN.slice(0, 3) }, { Image: mixed });
    assert.ok(pixel(out.Matte, 0, 0)[0] > 0.3 && pixel(out.Matte, 0, 0)[0] < 0.8);
    const c = pixel(out.Image, 0, 0);
    assert.ok(c[1] <= c[0] + 1e-6, 'no green is left over');
    const all = image(8, 4, () => [1, 1, 1, 1]);
    assert.equal(total(run('CMP_KEYING_V1', {}, { Image: screen, 'Garbage Matte': all }).Matte), 0);
    assert.equal(total(run('CMP_KEYING_V1', {}, { Image: screen, 'Core Matte': all }).Matte), 32);
  });
  test('luminance key goes from the low limit to the high one; colour spill lowers only what stands out', () => {
    const ramp = image(3, 1, (x) => [x / 2, x / 2, x / 2, 1]);
    near([0, 1, 2].map((x) => pixel(run('CMP_LUMA_KEY_V1', { 'Limit Low': 0.25, 'Limit High': 0.75 }, { Image: ramp }).Matte, x, 0)[0]), [0, 0.5, 1]);
    near(pixel(run('CMP_COLOR_SPILL_V1', {}, { Image: image(1, 1, () => [0.3, 0.9, 0.2, 1]) }).Image, 0, 0), [0.3, 0.3, 0.2, 1]);
    near(pixel(run('CMP_COLOR_SPILL_V1', {}, { Image: image(1, 1, () => SKIN) }).Image, 0, 0), SKIN);
  });
  test('mattes: box, ellipse, grown, shrunk and between two edges', () => {
    const base = image(40, 40, () => [0, 0, 0, 1]);
    assert.equal(total(run('CMP_BOX_MASK_V1', { Width: 0.5, Height: 0.25 }, { Mask: base }).Mask), 20 * 10);
    assert.equal(total(run('CMP_BOX_MASK_V1', { Width: 0.5, Height: 0.25, Angle: Math.PI / 2 }, { Mask: base }).Mask), 200);
    assert.ok(Math.abs(total(run('CMP_ELLIPSE_MASK_V1', { Width: 0.5, Height: 0.5 }, { Mask: base }).Mask) - Math.PI * 100) < 8);
    assert.equal(pixel(run('CMP_BOX_MASK_V1', { Y: 0.9, Height: 0.1 }, { Mask: base }).Mask, 20, 4)[0], 1, 'up is up');
    const dot = image(11, 11, (x, y) => (x === 5 && y === 5 ? [1, 1, 1, 1] : [0, 0, 0, 1]));
    const grown = run('CMP_DILATE_V1', { Distance: 1 }, { Mask: dot }).Mask;
    assert.equal(total(grown), 5);
    assert.equal(total(run('CMP_DILATE_V1', { Distance: -1 }, { Mask: grown }).Mask), 1);
    const square = (r) => image(21, 21, (x, y) => (Math.max(Math.abs(x - 10), Math.abs(y - 10)) <= r ? [1, 1, 1, 1] : [0, 0, 0, 1]));
    const between = run('CMP_DOUBLE_EDGE_V1', {}, { 'Inner Mask': square(2), 'Outer Mask': square(8) }).Mask;
    const row = [1, 4, 6, 8, 10].map((x) => pixel(between, x, 10)[0]);
    assert.ok(row[0] === 0 && row[4] === 1 && row[1] > 0 && row[2] > row[1] && row[3] === 1, row.join());
  });
});

describe('compositor: filters, colour, moving pixels', () => {
  const even = image(9, 9, () => [0.5, 0.25, 0.125, 1]);
  const halves = image(9, 9, (x) => (x < 4 ? [0, 0, 0, 1] : [1, 1, 1, 1]));
  test('filters keep an even picture even, and edges show up in the edge ones', () => {
    for (const type of ['CMP_BILATERAL_V1', 'CMP_DIRECTIONAL_BLUR_V1', 'CMP_BOKEH_BLUR_V1', 'CMP_PIXELATE_V1', 'CMP_SUN_BEAMS_V1', 'CMP_DESPECKLE_V1', 'CMP_KUWAHARA_V1', 'CMP_ANTIALIAS_V1', 'CMP_INPAINT_V1']) near(pixel(run(type, {}, { Image: even }).Image, 4, 4), [0.5, 0.25, 0.125, 1], 1e-4);
    for (const type of ['SOFTEN', 'BOX_SHARPEN', 'DIAMOND_SHARPEN', 'SHADOW']) near(pixel(run('CMP_FILTER_V1', { type }, { Image: even }).Image, 4, 4), [0.5, 0.25, 0.125, 1], 1e-4);
    for (const type of ['LAPLACE', 'SOBEL', 'PREWITT', 'KIRSCH']) {
      near(pixel(run('CMP_FILTER_V1', { type }, { Image: even }).Image, 4, 4), [0, 0, 0, 1], 1e-4);
      assert.ok(Math.abs(pixel(run('CMP_FILTER_V1', { type }, { Image: halves }).Image, 4, 4)[0]) > 0.1, type);
    }
  });
  test('a bilateral blur and the painted look keep an edge; a directional blur runs along its angle', () => {
    assert.ok(pixel(run('CMP_BILATERAL_V1', {}, { Image: halves }).Image, 3, 4)[0] < 0.01);
    assert.ok(pixel(run('CMP_KUWAHARA_V1', { Size: 2 }, { Image: halves }).Image, 3, 4)[0] < 0.01);
    const line = image(9, 9, (x, y) => (y === 4 ? [1, 1, 1, 1] : [0, 0, 0, 1]));
    near(pixel(run('CMP_DIRECTIONAL_BLUR_V1', { Distance: 0.3 }, { Image: line }).Image, 4, 4), [1, 1, 1, 1], 1e-4);
    assert.ok(pixel(run('CMP_DIRECTIONAL_BLUR_V1', { Distance: 0.3, Angle: Math.PI / 2 }, { Image: line }).Image, 4, 4)[0] < 0.6);
  });
  test('a speck goes, a hole is filled, steps are softened', () => {
    const speck = image(5, 5, (x, y) => (x === 2 && y === 2 ? [1, 1, 1, 1] : [0.1, 0.1, 0.1, 1]));
    near(pixel(run('CMP_DESPECKLE_V1', {}, { Image: speck }).Image, 2, 2), [0.1, 0.1, 0.1, 1]);
    const hole = image(7, 7, (x, y) => (Math.hypot(x - 3, y - 3) < 2.1 ? [0, 0, 0, 0] : [0.6, 0.2, 0.1, 1]));
    near(pixel(run('CMP_INPAINT_V1', {}, { Image: hole }).Image, 3, 3), [0.6, 0.2, 0.1, 1]);
    assert.equal(pixel(run('CMP_INPAINT_V1', { Distance: 1 }, { Image: hole }).Image, 3, 3)[3], 0);
    const stairs = image(12, 12, (x, y) => (x > y ? [1, 1, 1, 1] : [0, 0, 0, 1]));
    const p = pixel(run('CMP_ANTIALIAS_V1', {}, { Image: stairs }).Image, 6, 6)[0];
    assert.ok(p > 0.05 && p < 0.95, String(p));
  });
  test('pixels that move: displace, corner pin, map UV, vector blur', () => {
    const ramp = image(10, 10, (x, y) => [x, y, 0, 1]);
    const shift = image(10, 10, () => [2, 1, 0, 1]);
    near(pixel(run('CMP_DISPLACE_V1', {}, { Image: ramp, Vector: shift }).Image, 5, 5), [3, 6, 0, 1], 1e-4);
    near(pixel(run('CMP_CORNER_PIN_V1', {}, { Image: ramp }).Image, 5, 5), [5, 5, 0, 1], 1e-3);
    const half = run('CMP_CORNER_PIN_V1', { 'Upper Right X': 0.5, 'Lower Right X': 0.5 }, { Image: ramp });
    assert.equal(total(half.Plane), 50);
    near(pixel(half.Image, 2, 5), [4.5, 5, 0, 1], 1e-3);
    const uv = image(10, 10, (x, y) => [(x + 0.5) / 10, 1 - (y + 0.5) / 10, 0, 1]);
    near(pixel(run('CMP_MAP_UV_V1', {}, { Image: ramp, UV: uv }).Image, 3, 7), [3, 7, 0, 1], 1e-3);
    const dot = image(21, 1, (x) => (x === 10 ? [1, 1, 1, 1] : [0, 0, 0, 1]));
    const blurred = run('CMP_VECTOR_BLUR_V1', { Shutter: 1 }, { Image: dot, Speed: image(21, 1, () => [8, 0, 0, 1]) }).Image;
    assert.ok(pixel(blurred, 13, 0)[0] > 0.05 && pixel(blurred, 16, 0)[0] === 0 && Math.abs(total(blurred) - 1) < 0.05);
    near(pixel(run('CMP_VECTOR_BLUR_V1', {}, { Image: dot, Speed: image(21, 1, () => [0, 0, 0, 1]) }).Image, 10, 0), [1, 1, 1, 1]);
  });
  test('colour: exposure, posterize, curves, correction at rest; HSV there and back', () => {
    const c = [0.4, 0.2, 0.1, 1];
    const img = image(1, 1, () => c);
    near(pixel(run('CMP_EXPOSURE', { Exposure: 1 }, { Image: img }).Image, 0, 0), [0.8, 0.4, 0.2, 1]);
    near(pixel(run('CMP_POSTERIZE', { Steps: 2 }, { Image: image(1, 1, () => [0.6, 0.4, 0, 1]) }).Image, 0, 0), [0.5, 0, 0, 1]);
    near(pixel(run('CMP_CURVES_V1', {}, { Image: img }).Image, 0, 0), c);
    near(pixel(run('CMP_CURVES_V1', { curveR: '0,1 1,0' }, { Image: img }).Image, 0, 0), [0.6, 0.2, 0.1, 1]);
    near(pixel(run('CMP_COLOR_CORRECTION_V1', {}, { Image: img }).Image, 0, 0), c);
    const s = run('CMP_SEPARATE_HSV', {}, { Image: img });
    near(pixel(run('CMP_COMBINE_HSV', {}, s).Image, 0, 0), c);
    const deep = image(3, 1, (x) => [[2, 6, 1e10][x], 0, 0, 1]);
    near([0, 1, 2].map((x) => pixel(run('CMP_NORMALIZE_V1', {}, { Value: deep }).Value, x, 0)[0]), [0, 1, 1]);
  });
  test('a colour curve goes through its points and never swings past them', () => {
    const p = [[0, 0], [0.3, 0.8], [0.6, 0.8], [1, 1]];
    for (const [x, y] of p) assert.ok(Math.abs(curveAt(p, x) - y) < 1e-9);
    for (let x = 0.3; x <= 0.6; x += 0.05) assert.ok(Math.abs(curveAt(p, x) - 0.8) < 1e-9);
    let last = 0;
    for (let x = 0; x <= 1; x += 0.01) { const y = curveAt(p, x); assert.ok(y >= last - 1e-9); last = y; }
  });
});
