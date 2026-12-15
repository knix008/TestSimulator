import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoEnhance, boxBlur, bulge, deblur, denoise, findScratches, grey, inpaint, maskBox, push, redEye, restoreOld, smoothSkin, tintWith, whiten, withColours } from '../../src/domain/photo-ops.js';

const image = (w, h, paint) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) data.set([...paint(x, y), 255], (y * w + x) * 4);
  return { data, width: w, height: h };
};
const at = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
const noise = (x, y) => ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) * 20;
const spread = (img) => { const g = grey(img); const mean = g.reduce((a, b) => a + b) / g.length; return Math.sqrt(g.reduce((a, b) => a + (b - mean) ** 2, 0) / g.length); };
const error = (a, b) => { let sum = 0; for (let i = 0; i < a.data.length; i += 1) sum += Math.abs(a.data[i] - b.data[i]); return sum / a.data.length; };

test('a box blur keeps the mean and flattens', () => {
  const src = Float32Array.from({ length: 400 }, (x, i) => (i % 2 ? 100 : 0));
  const out = boxBlur(src, 20, 20, 3);
  assert.ok(out.every((v) => v > 35 && v < 65));
  assert.deepEqual([...boxBlur(new Float32Array(9).fill(5), 3, 3, 5)], new Array(9).fill(5));
});

test('auto enhance stretches a flat picture and leaves a good one nearly alone', () => {
  const flat = image(64, 64, (x, y) => [90 + x * 0.8, 92 + x * 0.8, 88 + y * 0.8]);
  assert.ok(spread(autoEnhance(flat)) > spread(flat) * 1.5);
  const good = image(64, 64, (x) => [x * 4, x * 4, x * 4]);
  assert.ok(error(autoEnhance(good), good) < 12);
});

test('noise goes and an edge stays', () => {
  const clean = image(80, 60, (x) => (x < 40 ? [60, 60, 60] : [190, 190, 190]));
  const noisy = image(80, 60, (x, y) => [0, 1, 2].map((c) => (x < 40 ? 60 : 190) + noise(x + c * 50, y)));
  const out = denoise(noisy, { strength: 60 });
  assert.ok(error(out, clean) < error(noisy, clean) * 0.55, `${error(out, clean)} / ${error(noisy, clean)}`);
  assert.ok(at(out, 44, 30)[0] - at(out, 35, 30)[0] > 110);
});

test('sharpening makes a soft edge steeper', () => {
  const soft = image(60, 40, (x) => { const v = 60 + 130 / (1 + Math.exp(-(x - 30) / 2.2)); return [v, v, v]; });
  const out = deblur(soft, { strength: 80 });
  assert.ok(at(out, 32, 20)[0] - at(out, 27, 20)[0] > (at(soft, 32, 20)[0] - at(soft, 27, 20)[0]) * 1.2);
});

test('an object is filled with the texture around it', () => {
  const stripes = (x) => (Math.floor(x / 6) % 2 ? [200, 180, 60] : [40, 90, 160]);
  const clean = image(150, 110, stripes);
  const mask = new Uint8ClampedArray(150 * 110);
  const dirty = image(150, 110, (x, y) => (Math.hypot(x - 75, y - 55) < 16 ? [255, 0, 0] : stripes(x)));
  for (let y = 0; y < 110; y += 1) for (let x = 0; x < 150; x += 1) if (Math.hypot(x - 75, y - 55) < 18) mask[y * 150 + x] = 255;
  const out = inpaint(dirty, mask);
  assert.ok(error(out, clean) < 4, String(error(out, clean)));
  assert.deepEqual(at(out, 5, 5), at(dirty, 5, 5));
  assert.deepEqual(maskBox(mask, 150, 110), { x: 58, y: 38, w: 35, h: 35 });
  assert.equal(maskBox(new Uint8ClampedArray(4), 2, 2), null);
});

test('scratches are found and filled, shapes are not', () => {
  const clean = image(240, 180, (x, y) => { const v = 90 + x * 0.2 + y * 0.1; return Math.hypot(x - 60, y - 90) < 25 ? [200, 200, 200] : [v, v, v]; });
  const old = { ...clean, data: new Uint8ClampedArray(clean.data) };
  for (let y = 10; y < 170; y += 1) for (const x of [160, 161]) old.data.set([250, 250, 250, 255], (y * 240 + x) * 4);
  const mask = findScratches(old);
  assert.ok(mask[90 * 240 + 160] === 255);
  assert.equal(mask[90 * 240 + 60], 0);
  const out = restoreOld(old, { noise: 0, colour: false });
  assert.ok(out.found > 200);
  assert.ok(Math.abs(at(out, 160, 90)[0] - at(clean, 160, 90)[0]) < 12);
  assert.equal(restoreOld(clean, { noise: 0, colour: false }).found, 0);
});

test('retouching stays inside the mask', () => {
  const img = image(40, 40, (x, y) => [200 + noise(x, y), 190, 120]);
  const mask = new Uint8ClampedArray(1600).fill(0);
  mask.fill(255, 0, 800);
  const white = whiten(img, mask, { strength: 100 });
  assert.ok(white.data[10 * 160 + 2] > img.data[10 * 160 + 2] + 25);
  assert.deepEqual(at(white, 5, 30), at(img, 5, 30));
  const eye = redEye(image(10, 10, () => [210, 40, 50]), new Uint8ClampedArray(100).fill(255));
  assert.ok(at(eye, 5, 5)[0] < 60);
  const lips = tintWith(image(10, 10, () => [180, 130, 120]), new Uint8ClampedArray(100).fill(255), { color: '#c02040', strength: 80 });
  assert.ok(at(lips, 5, 5)[0] - at(lips, 5, 5)[1] > 80);
  const skin = smoothSkin(image(60, 60, (x, y) => [0, 1, 2].map((c) => 170 + noise(x, y + c))), new Uint8ClampedArray(3600).fill(255), { strength: 100 });
  assert.ok(spread(skin) < 4);
});

test('reshaping moves what is in the circle only', () => {
  const img = image(60, 60, (x) => (x < 30 ? [0, 0, 0] : [255, 255, 255]));
  const moved = push(img, { x: 30, y: 30, dx: 8, dy: 0, radius: 20 });
  assert.equal(at(moved, 33, 30)[0], 0);
  assert.deepEqual(at(moved, 33, 5), at(img, 33, 5));
  const big = bulge(image(60, 60, (x, y) => (Math.hypot(x - 30, y - 30) < 8 ? [0, 0, 0] : [255, 255, 255])), { x: 30, y: 30, radius: 25, amount: 0.4 });
  assert.equal(at(big, 39, 30)[0], 0);
});

test('colours from a small picture keep the light of the large one', () => {
  const light = image(40, 20, (x) => [x * 5, x * 5, x * 5]);
  const out = withColours(light, image(8, 4, () => [200, 100, 60]));
  const [r, , b] = at(out, 25, 10);
  assert.ok(r > b + 100);
  assert.ok(Math.abs(grey(out)[10 * 40 + 25] - 125) < 2);
});
