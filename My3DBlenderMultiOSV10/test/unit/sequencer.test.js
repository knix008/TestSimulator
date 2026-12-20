// Strip effects and sound: how strips are placed and changed, the mix, and video files with a sound track.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { STRIP_BLENDS, addStrip, addTransition, compositeFrame, createStrip, cutStrip, makeMeta, separateMeta, showingAt, stripFrame } from '../../src/core/sequencer.js';
import { STRIP_MODIFIERS, applyStripModifiers, createStripModifier, mixSound, soundStrips } from '../../src/core/stripfx.js';
import { inspectMP4, muxAVI, muxMP4 } from '../../src/core/videofile.js';

const seq = (...strips) => { const s = { strips: [], channels: 8 }; for (const x of strips) addStrip(s, x); return s; };
const px = (rgba, w, x, y) => [...rgba.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)];
const near = (a, b, e = 1) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= e, `${a} is not ${b}`));
/** Left half red, right half green; the top row blue. */
const flag = { width: 8, height: 8, rgba: Uint8ClampedArray.from({ length: 256 }, (_, i) => { const [x, y, c] = [((i >> 2) % 8), i >> 5, i % 4]; return c === 3 ? 255 : y === 0 ? (c === 2 ? 255 : 0) : c === (x < 4 ? 0 : 1) ? 255 : 0; }) };
const picture = (init) => createStrip('IMAGE', { start: 1, length: 10, ...init });
const show = (strip, frame = 5) => compositeFrame(seq(strip), frame, 8, 8, () => flag);

describe('sequencer: pictures', () => {
  test('a meta strip shows and sounds as the strips it holds, moved, cut and taken apart', () => {
    const make = () => {
      const q = seq(createStrip('COLOR', { color: [1, 0, 0], start: 5, length: 10 }), createStrip('COLOR', { color: [0, 0, 1], start: 11, length: 10, channel: 2 }), createStrip('SOUND', { clip: 'c', start: 8, length: 10, channel: 5, volume: 0.5 }), createStrip('COLOR', { color: [0, 1, 0], start: 1, length: 40, channel: 6, opacity: 0.25 }));
      addTransition(q, q.strips[0], q.strips[1]);
      return q;
    };
    const look = (q, f) => [...compositeFrame(q, f, 2, 2)];
    const plain = make();
    const q = make();
    const cross = q.strips.find((s) => s.type === 'CROSS');
    assert.equal(makeMeta(q, []), null);
    const meta = makeMeta(q, [cross.id, q.strips[2].id]);
    assert.deepEqual([meta.start, meta.length, meta.strips.length, q.strips.length], [5, 16, 4, 2], 'a transition brings what it joins');
    for (const f of [1, 5, 8, 11, 12, 14, 15, 20, 21]) near(look(q, f), look(plain, f));
    assert.equal(showingAt(q, 12).length, 5);
    const places = (x) => soundStrips(x).map((s) => [s.start, s.length, s.offset ?? 0, s.volume]);
    assert.deepEqual(places(q), [[8, 10, 0, 0.5]]);
    meta.start += 10; meta.volume = 0.5;
    near(look(q, 22), look(plain, 12));
    assert.deepEqual(places(q), [[18, 10, 0, 0.25]]);
    const right = cutStrip(q, meta, 20);
    near(look(q, 22), look(plain, 12));
    assert.deepEqual(places(q), [[18, 2, 0, 0.25], [20, 8, 2, 0.25]]);
    q.strips = q.strips.filter((s) => s !== right);
    separateMeta(q, meta);
    assert.ok(!q.strips.some((s) => s.type === 'META'));
    near(look(q, 22), look(plain, 12));
  });
  test('half see-through strips inside a meta strip mix as they do outside', () => {
    const half = () => seq(createStrip('COLOR', { color: [1, 1, 1], start: 1, length: 5 }), createStrip('COLOR', { color: [1, 0, 0], start: 1, length: 5, channel: 2, opacity: 0.5 }));
    const [a, b] = [half(), half()];
    makeMeta(b, [b.strips[1].id]);
    near([...compositeFrame(b, 2, 1, 1)], [...compositeFrame(a, 2, 1, 1)], 2);
  });
  test('strips turn, flip, crop, fade and blend', () => {
    near(px(show(picture()), 8, 0, 4), [255, 0, 0]);
    near(px(show(picture({ flipX: true })), 8, 0, 4), [0, 255, 0]);
    near(px(show(picture({ flipY: true })), 8, 0, 7), [0, 0, 255]);
    // A quarter turn counter-clockwise: the blue top row goes to the left.
    near(px(show(picture({ rotation: 90 })), 8, 0, 4), [0, 0, 255]);
    const cropped = show(picture({ crop: [0.25, 0, 0, 0.5] }));
    near(px(cropped, 8, 1, 2), [0, 0, 0]);
    near(px(cropped, 8, 2, 2), [255, 0, 0]);
    near(px(cropped, 8, 2, 5), [0, 0, 0]);
    const fading = picture({ fadeIn: 4, fadeOut: 4 });
    const red = [1, 2, 3, 5, 6, 9, 10].map((f) => px(show(fading, f), 8, 0, 4)[0]);
    near(red, [51, 102, 153, 255, 255, 102, 51], 1);
    const over = (blend) => px(compositeFrame(seq(createStrip('COLOR', { color: [0.5, 0.5, 0.5], start: 1, length: 5 }), createStrip('COLOR', { color: [0.25, 0.25, 0.25], start: 1, length: 5, channel: 2, blend })), 1, 2, 2), 2, 0, 0)[0];
    const expected = { ALPHA: 64, ADD: 192, SUBTRACT: 64, MULTIPLY: 32, SCREEN: 160, OVERLAY: 65, DARKEN: 64, LIGHTEN: 128, DIFFERENCE: 64 };
    assert.deepEqual(STRIP_BLENDS, Object.keys(expected));
    for (const [k, v] of Object.entries(expected)) assert.ok(Math.abs(over(k) - v) <= 2, `${k}: ${over(k)}`);
  });
  test('speed picks other frames, and a cut in a fast strip does not jump', () => {
    const s = createStrip('MOVIE', { start: 10, length: 20, offset: 3, speed: 2 });
    assert.deepEqual([10, 11, 15].map((f) => stripFrame(s, f)), [3, 5, 13]);
    const whole = [17, 18, 19, 20].map((f) => stripFrame(s, f));
    const line = seq(s);
    const right = cutStrip(line, s, 18);
    assert.deepEqual([stripFrame(s, 17), ...[18, 19, 20].map((f) => stripFrame(right, f))], whole);
  });
  test('wipes: from the side, at an angle, from the middle, as a circle, round like a clock, softly', () => {
    const at = (init, frame, x, y) => {
      const a = createStrip('COLOR', { color: [1, 0, 0], start: 1, length: 11 });
      const b = createStrip('COLOR', { color: [0, 0, 1], start: 1, length: 11, channel: 2 });
      const s = seq(a, b);
      Object.assign(addTransition(s, a, b, 'WIPE'), init);
      return px(compositeFrame(s, frame, 20, 20), 20, x, y);
    };
    const [RED, BLUE] = [[255, 0, 0], [0, 0, 255]];
    near(at({}, 6, 9, 5), BLUE);
    near(at({}, 6, 10, 5), RED);
    near(at({ angle: 90 }, 6, 5, 15), BLUE);
    near(at({ angle: 90 }, 6, 5, 4), RED);
    near(at({ wipe: 'DOUBLE' }, 6, 10, 3), BLUE);
    near(at({ wipe: 'DOUBLE' }, 6, 1, 3), RED);
    near(at({ wipe: 'IRIS' }, 6, 10, 10), BLUE);
    near(at({ wipe: 'IRIS' }, 6, 0, 0), RED);
    near(at({ wipe: 'CLOCK' }, 4, 14, 2), BLUE);
    near(at({ wipe: 'CLOCK' }, 4, 5, 10), RED);
    const soft = at({ soft: 0.5 }, 6, 10, 5);
    assert.ok(soft[0] > 20 && soft[2] > 20, `between the two: ${soft}`);
    for (const wipe of ['SINGLE', 'DOUBLE', 'IRIS', 'CLOCK']) near(at({ wipe, soft: 0.3 }, 11, 0, 19), BLUE);
  });
  test('a gamma cross is brighter in the middle than a plain one', () => {
    const mid = (type) => { const a = createStrip('COLOR', { color: [1, 1, 1], start: 1, length: 11 }); const b = createStrip('COLOR', { color: [0, 0, 0], start: 1, length: 11, channel: 2 }); const s = seq(a, b); addTransition(s, a, b, type); return px(compositeFrame(s, 6, 2, 2), 2, 0, 0)[0]; };
    near([mid('CROSS'), mid('GAMMA_CROSS')], [128, 180], 2);
  });
});

describe('sequencer: modifiers', () => {
  const grey = { width: 4, height: 4, rgba: Uint8ClampedArray.from({ length: 64 }, (_, i) => (i % 4 === 3 ? 255 : [128, 64, 32][i % 4])) };
  test('at rest every one of them leaves the picture, or is meant not to', () => {
    for (const type of Object.keys(STRIP_MODIFIERS)) {
      const p = applyStripModifiers(grey, { modifiers: [createStripModifier(type)] });
      if (type !== 'TONEMAP') near([...p.rgba.slice(0, 4)], [128, 64, 32, 255], 1);
      assert.equal(grey.rgba[0], 128, 'the source is left alone');
    }
  });
  test('a stack of modifiers works in order, and an adjustment strip works on what is below', () => {
    const bright = { ...createStripModifier('BRIGHT_CONTRAST'), bright: 0.25 };
    const flip = { ...createStripModifier('CURVES'), curve: '0,1 1,0' };
    const one = (modifiers) => applyStripModifiers(grey, { modifiers }).rgba[0];
    near([one([bright, flip]), one([flip, bright]), one([{ ...bright, mute: true }, flip])], [63, 191, 127], 2);
    const s = seq(createStrip('COLOR', { color: [0.5, 0.5, 0.5], start: 1, length: 10 }), createStrip('ADJUSTMENT', { start: 1, length: 5, channel: 3, opacity: 0.5, modifiers: [flip, bright] }));
    near([px(compositeFrame(s, 2, 2, 2), 2, 0, 0)[0], px(compositeFrame(s, 8, 2, 2), 2, 0, 0)[0]], [159, 128], 2);
  });
  test('blur spreads without darkening a see-through edge; glow lights the surroundings of what is bright', () => {
    const dot = { width: 9, height: 9, rgba: new Uint8ClampedArray(324) };
    dot.rgba.set([255, 100, 0, 255], (4 * 9 + 4) * 4);
    const soft = applyStripModifiers(dot, { modifiers: [{ ...createStripModifier('BLUR'), size: 1 }] }).rgba;
    const at = (4 * 9 + 5) * 4;
    near([...soft.slice(at, at + 3)], [255, 100, 0], 4);
    assert.ok(soft[at + 3] > 10 && soft[at + 3] < 120);
    const opaque = { ...dot, rgba: dot.rgba.map((v, i) => (i % 4 === 3 ? 255 : v)) };
    assert.ok(applyStripModifiers(opaque, { modifiers: [{ ...createStripModifier('GLOW'), size: 2 }] }).rgba[at] > 5);
  });
});

describe('sequencer: sound', () => {
  const ramp = { rate: 1000, channels: [Float32Array.from({ length: 4000 }, (_, i) => (i % 1000) / 2000)] };
  const sounds = new Map([['c', ramp]]);
  const strip = (init) => createStrip('SOUND', { clip: 'c', start: 11, length: 10, ...init });
  const mix = (init, first = 1, last = 30) => mixSound(seq(strip(init)), sounds, 10, first, last, 1000).channels;
  test('sound: placed in time, louder, panned, faster, faded, held at full scale', () => {
    const [l, r] = mix({});
    assert.equal(l.length, 3000);
    assert.equal(l[999], 0, 'silence before');
    assert.ok(Math.abs(l[1500] - 0.25) < 1e-3 && Math.abs(r[1500] - 0.25) < 1e-3);
    assert.equal(l[2001], 0, 'and after');
    assert.ok(Math.abs(mix({ volume: 0.5 })[0][1500] - 0.125) < 1e-3);
    const panned = mix({ pan: 1 });
    assert.ok(panned[0][1500] === 0 && panned[1][1500] > 0.2);
    assert.ok(Math.abs(mix({ speed: 2 })[0][1250] - 0.25) < 1e-3, 'twice as far along');
    assert.ok(Math.abs(mix({ offset: 5 })[0][1250] - 0.375) < 1e-3, 'starts half a second in');
    assert.ok(mix({ fadeIn: 5 })[0][1100] < l[1100] * 0.6);
    assert.equal(Math.max(...mix({ volume: 10 })[0]), 1);
    assert.equal(Math.max(...mix({ mute: true })[0]), 0);
    assert.ok(Math.abs(mix({}, 16, 20)[0][0] - 0.25) < 1e-3, 'a mix may start in the middle');
  });
  test('MP4 with a sound track: both tracks read back, and the sound lies behind the pictures', () => {
    const samples = [{ data: new Uint8Array([1, 2, 3]), key: true }, { data: new Uint8Array([4, 5]), key: false }];
    for (const codec of ['mp4a', 'Opus']) {
      const bytes = muxMP4({ samples, width: 64, height: 48, fps: 24, description: new Uint8Array(4), audio: { codec, rate: 48000, channels: 2, description: new Uint8Array([0x11, 0x90]), samples: [{ data: new Uint8Array([9, 8]), duration: 1024 }, { data: new Uint8Array([7]), duration: 1024 }, { data: new Uint8Array([6]), duration: 500 }] } });
      const info = inspectMP4(bytes);
      assert.deepEqual([info.count, info.width, info.audio.codec, info.audio.count, info.audio.rate], [2, 64, codec, 3, 48000]);
      assert.ok(Math.abs(info.audio.seconds - 2548 / 48000) < 1e-9);
      assert.deepEqual([...bytes.subarray(info.firstOffset, info.firstOffset + 9)], [1, 2, 3, 4, 5, 9, 8, 7, 6]);
      assert.equal(info.audio.firstOffset, info.firstOffset + 5);
    }
    assert.equal(inspectMP4(muxMP4({ samples, width: 64, height: 48, fps: 24, description: new Uint8Array(4) })).audio, null);
  });
  test('AVI with sound: two streams, each picture followed by its share of the sound, the index points at both', () => {
    const pictures = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6, 7])];
    const bytes = muxAVI({ pictures, width: 8, height: 8, fps: 10, audio: { rate: 1000, channels: [new Float32Array(200).fill(0.5), new Float32Array(200)] } });
    const view = new DataView(bytes.buffer);
    const text = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
    assert.equal(view.getUint32(text.indexOf('avih') + 8 + 24, true), 2);
    assert.ok(text.includes('auds'));
    const movi = text.indexOf('movi');
    const idx = text.indexOf('idx1');
    const entries = [0, 1, 2, 3].map((i) => ({ id: text.slice(idx + 8 + i * 16, idx + 12 + i * 16), at: view.getUint32(idx + 16 + i * 16, true), size: view.getUint32(idx + 20 + i * 16, true) }));
    assert.deepEqual(entries.map((e) => [e.id, e.size]), [['00dc', 3], ['01wb', 400], ['00dc', 4], ['01wb', 400]]);
    for (const e of entries) assert.equal(text.slice(movi + e.at, movi + e.at + 4), e.id);
    assert.equal(view.getInt16(movi + entries[1].at + 8, true), 16384);
  });
});
