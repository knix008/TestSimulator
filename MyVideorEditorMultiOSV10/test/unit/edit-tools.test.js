import test from 'node:test';
import assert from 'node:assert/strict';
import { focusOf, greyOf, smooth, thin, Tracker } from '../../src/domain/track.js';
import { findBeats } from '../../src/domain/beats.js';
import { LUT_SIDE, lookUp, normalizeLuts, packLut, parseLut, unpackLut } from '../../src/domain/lut.js';
import { normalizeSound, stretch } from '../../src/media/soundfx.js';

/** A noisy picture with a textured square at (cx, cy). */
function scene(cx, cy, size, light = 0, seed = 5) {
  const [w, h] = [320, 180];
  const data = new Uint8ClampedArray(w * h * 4);
  let a = seed;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff;
    let v = 90 + 30 * Math.sin(x / 17) + 25 * Math.cos(y / 13) + (a % 9);
    const [u, q] = [(x - cx) / size, (y - cy) / size];
    if (Math.abs(u) < 0.5 && Math.abs(q) < 0.5) v = 40 + (((Math.floor(u * 5 + 9) + Math.floor(q * 4 + 9) * 2) % 3) * 80);
    data.set([v + light, v + light, v + light, 255], (y * w + x) * 4);
  }
  return { data, width: w, height: h };
}

test('tracker: follows a moving, growing object through changing light', () => {
  const tracker = new Tracker(greyOf(scene(60, 60, 30)), { x: 45 / 320, y: 45 / 180, w: 30 / 320, h: 30 / 180 });
  let worst = 0;
  for (let i = 1; i <= 50; i += 1) {
    const [x, y, s] = [60 + i * 3.6, 60 + 35 * Math.sin(i / 9), 30 * (1 + i * 0.008)];
    const now = tracker.next(greyOf(scene(x, y, s, i / 2, 5 + i)));
    assert.ok(now.found, `frame ${i}: ${now.score}`);
    worst = Math.max(worst, Math.hypot((now.x + now.w / 2) * 320 - x, (now.y + now.h / 2) * 180 - y));
  }
  assert.ok(worst < 4, `off by ${worst}`);
  assert.ok(Math.abs(tracker.scale - 1.4) < 0.15, `scale ${tracker.scale}`);
});

test('tracker: says when the object is gone', () => {
  const tracker = new Tracker(greyOf(scene(60, 60, 30)), { x: 45 / 320, y: 45 / 180, w: 30 / 320, h: 30 / 180 });
  assert.equal(tracker.next(greyOf(scene(-100, 60, 30))).found, false);
});

test('smooth and thin: fewer keys, the same path', () => {
  const points = Array.from({ length: 101 }, (x, i) => ({ t: i / 10, v: i < 50 ? i / 50 : 1 }));
  assert.equal(thin(points, 0.001).length, 3);
  assert.deepEqual(smooth([2, 2, 2], 2).map((v) => Math.round(v * 1e6) / 1e6), [2, 2, 2]);
});

test('focus: goes to what moves', () => {
  const first = focusOf(scene(60, 90, 30));
  assert.ok(focusOf(scene(260, 90, 34), first.grey).x > 0.55);
});

test('beats: the clicks of a 100 bpm track', () => {
  const rate = 22050;
  const x = new Float32Array(rate * 12);
  for (let b = 0; b < 19; b += 1) for (let i = 0; i < 900; i += 1) x[Math.round((0.3 + b * 0.6) * rate) + i] += Math.sin(i * 0.35) * Math.exp(-i / 180);
  for (let i = 0; i < x.length; i += 1) x[i] += 0.02 * Math.sin(i * 0.06);
  const { beats, bpm } = findBeats([x], rate);
  assert.ok(Math.abs(bpm - 100) < 3, `bpm ${bpm}`);
  assert.ok(beats.length >= 17 && beats.length <= 21, `${beats.length} beats`);
  for (const t of beats.slice(1, -1)) { const off = Math.abs((t % 0.6) - 0.3); assert.ok(off < 0.05, `${t} is ${off} off`); }
});

test('LUT: .cube and .3dl are read, kept and looked up', () => {
  const rows = [];
  for (let b = 0; b < 2; b += 1) for (let g = 0; g < 2; g += 1) for (let r = 0; r < 2; r += 1) rows.push(`${1 - r} ${g} ${b}`);
  const table = parseLut(`TITLE "Swap"\nLUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n# note\n${rows.join('\n')}`, 'a.cube');
  assert.equal(table.title, 'Swap');
  assert.deepEqual(lookUp(table, 0.25, 0.5, 1).map((v) => Number(v.toFixed(3))), [0.75, 0.5, 1]);
  const kept = packLut(table, { id: 'l1', name: 'Swap' });
  const bytes = unpackLut(kept.data);
  assert.equal(bytes.length, LUT_SIDE ** 3 * 3);
  assert.deepEqual([...bytes.slice(0, 3)], [255, 0, 0]);
  assert.equal(normalizeLuts([kept, { id: 'x', data: 'bad' }, kept]).length, 1);
  const other = [];
  for (let r = 0; r < 2; r += 1) for (let g = 0; g < 2; g += 1) for (let b = 0; b < 2; b += 1) other.push(`${r * 1023} ${g * 1023} ${b * 1023}`);
  assert.deepEqual(lookUp(parseLut(`0 341 682 1023\n${other.join('\n')}`, 'a.3dl'), 1, 0, 0.5).map((v) => Number(v.toFixed(2))), [1, 0, 0.5]);
  assert.throws(() => parseLut('LUT_3D_SIZE 4\n0 0 0', 'b.cube'));
});

test('sound: stretched at its own pitch', () => {
  const rate = 24000;
  const tone = Float32Array.from({ length: rate * 2 }, (x, i) => Math.sin((2 * Math.PI * 440 * i) / rate));
  const pitch = (x) => { let n = 0; for (let i = 1; i < x.length; i += 1) if (x[i - 1] < 0 && x[i] >= 0) n += 1; return n / (x.length / rate); };
  for (const speed of [0.5, 1.5, 2]) {
    const [out] = stretch([tone], rate, speed);
    assert.equal(out.length, Math.round(tone.length / speed));
    assert.ok(Math.abs(pitch(out) - 440) < 12, `${speed}×: ${pitch(out)} Hz`);
    const top = Math.max(...out.subarray(rate / 4, rate / 2));
    assert.ok(top < 1.15 && top > 0.8, `${speed}×: level ${top}`);
  }
});

test('sound effects: kept in range, nothing when nothing is set', () => {
  assert.equal(normalizeSound({ eq: [], voice: 'none' }), null);
  const s = normalizeSound({ eq: [50], voice: 'robot', pitch: -40, echo: 'x' });
  assert.deepEqual([s.eq[0], s.voice, s.pitch, s.echo, s.eq.length], [12, 'robot', -12, 0, 10]);
});
