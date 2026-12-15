import test from 'node:test';
import assert from 'node:assert/strict';
import { stitchPlan } from '../../src/domain/stitch.js';

const W = 160;
const H = 200;
/** A tall page with rows of "text", and a view of it at `scroll` with a fixed bar on top and one below. */
const page = (y, x) => (y % 14 < 8 && ((x * 7 + Math.floor(y / 14) * 53) % 29) < 14 + (Math.floor(y / 14) * 5) % 9 ? 30 : 250);
function view(scroll, { bars = true } = {}) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const v = bars && y < 20 ? (x < 60 ? 90 : 120) : bars && y >= H - 10 ? (x > 100 ? 40 : 200) : page(y + scroll, x);
    data.set([v, v, v, 255], (y * W + x) * 4);
  }
  return { data, width: W, height: H };
}

test('scrolled pictures are joined into the whole page, fixed bars used once', () => {
  const scrolls = [0, 37, 37, 90, 151, 199];
  const { parts, height } = stitchPlan(scrolls.map((s) => view(s)));
  assert.equal(height, H + 199);
  assert.equal(parts.filter((p) => p.index === 2).length, 0, 'a picture without movement adds nothing');
  // Every row of the result is the right row of the page.
  for (const part of parts.filter((p) => p.from >= 20 && p.from + p.rows <= H - 10)) assert.equal(part.from + scrolls[part.index], part.at, JSON.stringify(part));
});

test('a page without bars, and a picture that does not belong', () => {
  const other = view(0); for (let i = 0; i < other.data.length; i += 1) other.data[i] = (i * 31) % 255;
  const { height } = stitchPlan([view(0, { bars: false }), view(60, { bars: false }), other, view(110, { bars: false })]);
  assert.equal(height, H + 110);
});
