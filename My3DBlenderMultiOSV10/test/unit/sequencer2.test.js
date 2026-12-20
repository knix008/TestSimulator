// The sequencer in full: frames, numbers and timeline tools beside what Blender 4.5 gives for the same strips, and that older strips look as they did.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { addStrip, addTransition, compositeFrame, createStrip, isNewSequence, makeMeta, newStrip, stripEnd } from '../../src/core/sequencer.js';
import { STRIP_MODIFIERS, createStripModifier, mixSound } from '../../src/core/stripfx.js';
import { deinterlace, upgradeStrip } from '../../src/core/stripcomp.js';
import { contentFrame, contentTime, segmentSpeed } from '../../src/core/striptime.js';
import { insertKey } from '../../src/core/anim.js';
import { gapsAfter, settleOverlap, snapBy, snapFrames } from '../../src/core/stripedit.js';
import { caretAt, editText, indexAt, layoutText, paintText } from '../../src/core/striptext.js';
import { codedLength, codedMoment, pickProxy, pictureTimes, proxyPath, proxySize, readAVI } from '../../src/core/stripproxy.js';
import { histogramOf, vectorscopeOf, waveformOf, zebraInto } from '../../src/core/stripscopes.js';
import { encodeWAV, paceOf, subtitleText, subtitlesOf } from '../../src/core/stripfiles.js';
import { muxAVI, muxMP4 } from '../../src/core/videofile.js';
import { parseFont, registerFont } from '../../src/core/ttf.js';
import { createDocument, deserialize, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { run } from '../../src/core/ops.js';
import { FRAMES, MASKS } from './sequencer2.data.js';

const close = (a, b, e, what = '') => assert.ok(Math.abs(a - b) <= e, `${what} ${a} is not ${b}`);

// The pictures Blender was given.
const rng = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const image = (w, h, fn) => { const rgba = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(fn(x, y), (y * w + x) * 4); return { width: w, height: h, rgba }; };
const [r1, r2, r3] = [1, 2, 3].map(rng);
const any = (r) => Math.floor(r() * 256);
const PICTURES = {
  A: image(64, 48, () => [any(r1), any(r1), any(r1), 255]),
  B: image(64, 48, () => [any(r2), any(r2), any(r2), 255]),
  AA: image(64, 48, () => [any(r3), any(r3), any(r3), any(r3)]),
  BB: image(64, 48, () => [any(r3), any(r3), any(r3), any(r3)]),
  S: image(64, 48, (x, y) => [x * 4, y * 5, (x + y) * 2, 255]),
  T: image(40, 30, (x, y) => [x * 6, y * 8, (((x >> 2) + (y >> 2)) % 2) * 255, 255]),
  C: image(40, 30, (x, y) => [x * 6, y * 8, (((x >> 2) + (y >> 2)) % 2) * 255, Math.hypot(x - 20, y - 15) < 12 ? 255 : Math.max(0, 255 - x * 5)]),
};
const filled = (strips) => strips.map(({ type, ...rest }) => ({ ...newStrip(type, rest), ...(rest.strips ? { strips: filled(rest.strips) } : {}) }));
const pictureOf = (s, f) => (s.files ? PICTURES[s.files[Math.min(f, s.files.length - 1)]] : null);
/** The cases whose name fits, against the pixels Blender made. Returns how many there were. */
function compare(fits) {
  const wrong = [];
  let n = 0;
  for (const [name, frame, w, h, strips, points] of FRAMES) {
    if (!fits(name)) continue;
    n++;
    const out = compositeFrame({ strips: filled(strips), channels: 8 }, frame, w, h, pictureOf, true, { full: [w, h], masks: MASKS });
    for (let p = 0; p < points.length; p += 5) {
      const [at, ...want] = points.slice(p, p + 5);
      // Colour counts for as much as can be seen of it.
      const off = want.map((v, c) => Math.abs(v - out[at * 4 + c]) * (c === 3 ? 1 : want[3] / 255));
      if (Math.max(...off) > 3) wrong.push(`${name} at frame ${frame}, pixel ${at}: ${[...out.subarray(at * 4, at * 4 + 4)]} is not ${want}`);
    }
  }
  assert.deepEqual(wrong, []);
  return n;
}
const is = (start) => (name) => name.startsWith(start);

describe('sequencer 2: pictures beside Blender', () => {
  test('every blend mode mixes strips as Blender does, solid and see-through', () => { assert.ok(compare((n) => /^b[a-z]_/.test(n)) >= 50); });
  test('wipes go over at each moment as in Blender: single, double, iris and clock, in and out, turned and soft', () => { assert.ok(compare(is('w_')) >= 60); });
  test('placing, turning, cropping and every filter give the pixels Blender gives, at the rim too', () => { assert.ok(compare((n) => /^(x\d|cr|n_mtr)/.test(n)) >= 20); });
  test('strip modifiers, with and without masks, change colours as in Blender', () => { assert.ok(compare((n) => /^(md|mf|ml|n_m[sb]|n_mi)/.test(n)) >= 120); });
  test('effect strips and all the rest match Blender: glow, blur, transform, color mix, multicam, adjustment, metas, flips, multiply alpha', () => {
    assert.ok(compare((n) => !/^(b[a-z]_|w_|x\d|cr|n_mtr|md|mf|ml|n_m[sb]|n_mi)/.test(n)) >= 30);
  });
  test('color spaces turn values the way Blender does, and a linear sequence mixes light', () => {
    const of = (init, more = {}) => [...compositeFrame({ strips: [newStrip('IMAGE', { files: ['S'], fit: 'ORIGINAL', total: 1, ...init })], ...more }, 2, 64, 48, pictureOf, true).slice((20 * 64 + 30) * 4, (20 * 64 + 30) * 4 + 3)];
    assert.deepEqual(of({}), [120, 100, 100]);
    // Linear values become sRGB ones: 12.92·x, or 1.055·x^(1/2.4) − 0.055.
    of({ colorSpace: 'Linear Rec.709' }).forEach((v, i) => close(v, 255 * (1.055 * ([120, 100, 100][i] / 255) ** (1 / 2.4) - 0.055), 1));
    assert.deepEqual(of({ colorSpace: 'Non-Color' }), [120, 100, 100]);
    const half = (colorSpace) => compositeFrame({ colorSpace, strips: [newStrip('COLOR', { color: [0, 0, 0] }), newStrip('COLOR', { color: [1, 1, 1], channel: 2, opacity: 0.5 })] }, 2, 2, 2, () => null, true)[0];
    close(half('sRGB'), 128, 1);
    close(half('Linear Rec.709'), 188, 1);
  });
  test('strobe, reverse and mirrored pictures, and interlaced lines made one', () => {
    const s = newStrip('MOVIE', { total: 20, length: 20 });
    const shown = (o) => [1, 2, 3, 4, 5, 6].map((f) => contentFrame({ ...s, ...o }, f));
    assert.deepEqual(shown({}), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(shown({ strobe: 3 }), [0, 0, 0, 3, 3, 3]);
    assert.deepEqual(shown({ reverse: true }), [19, 18, 17, 16, 15, 14]);
    const comb = deinterlace(image(4, 6, (x, y) => (y % 2 ? [200, 200, 200, 255] : [40, 40, 40, 255])));
    assert.deepEqual([...new Set(comb.rgba)].sort((a, b) => a - b), [255, 40].sort((a, b) => a - b));
    const ramp = image(4, 6, (x, y) => [y * 20, y * 20, y * 20, 255]);
    assert.deepEqual([...deinterlace(ramp).rgba.subarray(0, 80)], [...ramp.rgba.subarray(0, 80)], 'a still picture keeps its lines');
  });
});

const ramp = (s, f) => { const v = Math.max(0, Math.min(49, f)); return { width: 2, height: 2, rgba: new Uint8ClampedArray(16).map((_, i) => (i % 4 === 3 ? 255 : v)) }; };
const shows = (seq, frames) => frames.map((f) => compositeFrame(seq, f, 2, 2, ramp, true)[0]);
const range = (a, b, step = 1) => Array.from({ length: Math.ceil((b - a) / step) }, (_, i) => a + i * step);

describe('sequencer 2: time', () => {
  test('a Speed strip shows the frames Blender shows in each of its modes', () => {
    const make = (length, init, offset = 0) => ({ strips: [newStrip('IMAGE', { id: 'a', total: 50, offset, start: 1 + offset, length: length - offset, fit: 'ORIGINAL' }), newStrip('SPEED', { a: 'a', start: 1, length, channel: 2, ...init })] });
    assert.deepEqual(shows(make(25, {}), range(1, 26)), range(0, 49, 2));
    assert.deepEqual(shows(make(80, {}), range(1, 81, 4)), [0, 2, 5, 7, 10, 12, 15, 17, 20, 22, 25, 27, 30, 32, 35, 37, 40, 42, 45, 47]);
    assert.deepEqual(shows(make(50, { speedControl: 'MULTIPLY', speedFactor: 2 }), range(1, 51, 6)), [0, 12, 24, 36, 48, 49, 49, 49, 49]);
    assert.deepEqual(shows(make(50, { speedControl: 'MULTIPLY', speedFactor: 0.5, interpolate: true }), range(1, 10)), [0, 0, 1, 2, 2, 2, 3, 4, 4]);
    assert.deepEqual(shows(make(50, { speedControl: 'FRAME_NUMBER', speedFrame: 7.5 }), [1, 2, 3]), [7, 7, 7]);
    assert.deepEqual(shows(make(50, { speedControl: 'LENGTH', speedLength: 50 }), [1, 2, 3]), [25, 25, 25]);
  });
  test('retiming keys change the speed of a stretch, hold a picture, and go over gradually', () => {
    const { ctx, strip } = scene([1, 100]);
    strip.total = 100; strip.type = 'MOVIE';
    run(ctx, 'sequencer.retiming_segment_speed_set', { speed: 50 });
    assert.equal(stripEnd(strip), 201, 'half as fast is twice as long');
    assert.deepEqual([1, 3, 101, 200].map((f) => contentFrame(strip, f)), [0, 1, 50, 99]);
    run(ctx, 'sequencer.retiming_reset');
    assert.deepEqual([strip.length, strip.retime], [100, undefined]);
    run(ctx, 'sequencer.retiming_key_add', { timeline_frame: 41 });
    run(ctx, 'sequencer.retiming_segment_speed_set', { speed: 200, key: 1 });
    assert.deepEqual([1, 41, 51, strip.start + strip.length - 1].map((f) => contentFrame(strip, f)), [0, 40, 60, 99]);
    close(segmentSpeed(strip.retime, 0), 1, 1e-9); close(segmentSpeed(strip.retime, 1), 2, 0.05);
    run(ctx, 'sequencer.retiming_transition_add', { key: 1, duration: 10 });
    const steps = range(26, 60).map((f) => contentTime(strip, f + 1) - contentTime(strip, f));
    steps.forEach((x, i) => close(x, i < 5 ? 1 : i >= 25 ? 59 / 29 : 1 + ((30 / 29) * (i - 4.5)) / 20, 1e-6, `frame ${26 + i}`));
    assert.equal(contentFrame(strip, 31), 30); assert.equal(contentFrame(strip, 51), 60);
    const still = scene([1, 100]); still.strip.total = 100; still.strip.type = 'MOVIE'; still.ctx.doc.frame = 13;
    run(still.ctx, 'sequencer.retiming_freeze_frame_add', { duration: 12 });
    assert.deepEqual(range(13, 26).map((f) => contentFrame(still.strip, f)), Array(13).fill(12));
    run(still.ctx, 'sequencer.retiming_reset');
    assert.equal(contentFrame(still.strip, 20), 19);
  });
});

/** A document with color strips [start, end (the first frame after), channel]; the first one is chosen. */
function scene(...spans) {
  const doc = createDocument();
  doc.sequence = { strips: [], channels: 8 };
  const list = spans.map(([start, end, channel = 1]) => { const s = newStrip('COLOR', { start, length: spans.length === 1 && start === 1 ? end : end - start, channel }); doc.sequence.strips.push(s); return s; });
  list[0].sel = true; doc.sequence.active = list[0].id;
  const ctx = { doc, history: new History() };
  const pick = (...chosen) => { for (const s of doc.sequence.strips) s.sel = chosen.includes(s); doc.sequence.active = chosen[0]?.id; };
  return { ctx, doc, seq: doc.sequence, list, strip: list[0], pick, spans: () => doc.sequence.strips.map((s) => [s.channel, s.start, stripEnd(s)]) };
}
const three = (frame) => { const s = scene([5, 15], [20, 30], [40, 50, 2]); s.doc.frame = frame; return s; };

describe('sequencer 2: editing', () => {
  test('gaps close and open where Blender closes and opens them', () => {
    const after = (frame, id, props) => { const s = three(frame); run(s.ctx, id, props); return s.spans(); };
    assert.deepEqual(gapsAfter(three(1).seq), [[1, 5], [15, 20], [30, 40]]);
    assert.deepEqual(after(1, 'sequencer.gap_remove', {}), [[1, 1, 11], [1, 16, 26], [2, 36, 46]]);
    for (const f of [10, 17]) assert.deepEqual(after(f, 'sequencer.gap_remove', {}), [[1, 5, 15], [1, 15, 25], [2, 35, 45]]);
    assert.deepEqual(after(10, 'sequencer.gap_remove', { all: true }), [[1, 5, 15], [1, 15, 25], [2, 25, 35]]);
    for (const f of [17, 20]) assert.deepEqual(after(f, 'sequencer.gap_insert', { frames: 10 }), [[1, 5, 15], [1, 30, 40], [2, 50, 60]]);
    assert.deepEqual(after(25, 'sequencer.gap_insert', { frames: 10 }), [[1, 5, 15], [1, 20, 30], [2, 50, 60]]);
  });
  test('splitting soft keeps what lies past the cut, splitting hard forgets it', () => {
    for (const type of ['SOFT', 'HARD']) {
      const { ctx, seq, strip } = scene([1, 40]);
      Object.assign(strip, { type: 'MOVIE', total: 60, offset: 10 });
      const before = range(1, 41).map((f) => contentFrame(strip, f));
      run(ctx, 'sequencer.split', { type, frame: 21 });
      const [left, right] = seq.strips;
      assert.deepEqual([stripEnd(left), right.start, left.sel, right.sel], [21, 21, false, true]);
      const at = (f) => { const s = f < 21 ? left : right; return contentFrame(s, f) + (s.skip ?? 0); };
      assert.deepEqual(range(1, 41).map(at), before);
      assert.deepEqual([left.total, right.total], type === 'SOFT' ? [60, 60] : [20, 30]);
      left.length += 10;
      assert.equal(contentFrame(left, 30) + (left.skip ?? 0), type === 'SOFT' ? 39 : 29, 'drawn out again');
    }
  });
  test('swap, slip, ripple delete, connections and locks', () => {
    let s = three(1);
    run(s.ctx, 'sequencer.swap', { side: 'RIGHT' });
    assert.deepEqual(s.spans(), [[1, 20, 30], [1, 5, 15], [2, 40, 50]]);
    s = three(1);
    run(s.ctx, 'sequencer.ripple_delete');
    assert.deepEqual(s.spans(), [[1, 10, 20], [2, 40, 50]]);
    s = scene([1, 40]);
    Object.assign(s.strip, { type: 'MOVIE', total: 60, offset: 10 });
    run(s.ctx, 'sequencer.slip', { offset: 4 });
    assert.deepEqual([s.strip.start, s.strip.length, contentFrame(s.strip, 5)], [1, 40, 10]);
    s = three(1);
    s.pick(s.list[0], s.list[2]);
    run(s.ctx, 'sequencer.connect');
    assert.equal(s.list[0].link, s.list[2].link);
    run(s.ctx, 'sequencer.disconnect');
    assert.equal(s.list[0].link, undefined);
    s = three(1); s.strip.lock = true;
    assert.equal(run(s.ctx, 'sequencer.delete'), 'CANCELLED');
    s = three(1); s.seq.lanes = { 1: { name: 'Titles', lock: true } };
    assert.equal(run(s.ctx, 'sequencer.move', { frames: 5 }), 'CANCELLED');
  });
  test('strips that land on others move aside, cut in, or push on', () => {
    const land = (mode) => { const s = scene([1, 11], [20, 40]); s.strip.start = 22; settleOverlap(s.seq, [s.strip], mode); return s.spans().sort((a, b) => a[1] - b[1]); };
    assert.deepEqual(land('SHUFFLE'), [[1, 10, 20], [1, 20, 40]]);
    assert.deepEqual(land('OVERWRITE'), [[1, 20, 22], [1, 22, 32], [1, 32, 40]]);
    assert.deepEqual(land('EXPAND'), [[1, 10, 20], [1, 20, 40]]);
  });
  test('fades are keys at the frames and values Blender sets, and go away again', () => {
    const keys = (type, seconds = 0.5) => { const s = scene([10, 60], [100, 110]); s.strip.opacity = 0.8; s.doc.fps = 24; s.doc.frame = 30; run(s.ctx, 'sequencer.fades_add', { type, duration_seconds: seconds }); return s; };
    const at = (s) => s.strip.anim.fcurves.opacity.map((k) => [k.f + s.strip.start, k.v]);
    assert.deepEqual(at(keys('IN_OUT')), [[10, 0], [22, 0.8], [48, 0.8], [60, 0]]);
    assert.deepEqual(at(keys('IN')), [[10, 0], [22, 0.8]]);
    assert.deepEqual(at(keys('OUT')), [[48, 0.8], [60, 0]]);
    assert.deepEqual(at(keys('CURSOR_FROM')), [[30, 0.8], [60, 0]]);
    assert.deepEqual(at(keys('CURSOR_TO')), [[10, 0], [30, 0.8]]);
    const long = keys('IN_OUT', 3);
    assert.deepEqual(at(long), [[10, 0], [35, 0.8], [60, 0]]);
    run(long.ctx, 'sequencer.fades_clear');
    assert.deepEqual([long.strip.opacity, long.strip.anim?.fcurves?.opacity], [1, undefined]);
    const moving = keys('IN');
    const seen = (f) => compositeFrame({ strips: [{ ...moving.strip, color: [1, 1, 1] }] }, f, 1, 1, () => null)[0];
    assert.equal(seen(10), 0); close(seen(16), 0.4 * 255, 1); close(seen(30), 0.8 * 255, 1);
  });
  test('copies keep effects with what they work on, and channels can be turned off', () => {
    const s = scene([1, 11], [5, 15, 2]);
    const cross = addTransition(s.seq, s.list[0], s.list[1]);
    s.pick(s.list[0], s.list[1], cross);
    run(s.ctx, 'sequencer.copy');
    s.doc.frame = 101;
    run(s.ctx, 'sequencer.paste');
    const fresh = s.seq.strips.slice(3);
    const again = fresh.find((x) => x.type === 'CROSS');
    assert.equal(fresh.length, 3);
    assert.ok(fresh.some((x) => x.id === again.a) && fresh.some((x) => x.id === again.b) && again.a !== cross.a);
    assert.equal(Math.min(...fresh.map((x) => x.start)), 101);
    const one = { strips: [newStrip('COLOR', { color: [1, 0, 0] }), newStrip('COLOR', { color: [0, 1, 0], channel: 2 })], lanes: { 2: { mute: true } } };
    assert.deepEqual([...compositeFrame(one, 1, 1, 1, () => null)], [255, 0, 0, 255]);
  });
  test('snapping finds strips, playhead, markers, held frames and retiming keys within reach', () => {
    const s = three(1);
    s.seq.strips[2].mute = true;
    const all = { strips: true, frame: true, markers: true, ignoreMuted: true };
    assert.deepEqual(snapFrames(s.seq, all, { frame: 7, markers: [{ frame: 33 }], skip: [s.strip] }), [20, 30, 7, 33]);
    assert.deepEqual(snapBy([12, 18], [20, 30], 4), { by: 2, frame: 20 });
    assert.equal(snapBy([12], [20], 4), null);
    const held = { strips: [newStrip('MOVIE', { start: 1, length: 50, total: 30 })] };
    assert.deepEqual(snapFrames(held, { hold: true }), [1, 51, 31]);
  });
  test('a sequence takes part in saving and undo, and new documents render it', () => {
    const s = three(1);
    s.ctx.history.push(s.doc, 'start');
    run(s.ctx, 'sequencer.swap', { side: 'RIGHT' });
    assert.deepEqual(deserialize(serialize(s.doc)).sequence, s.doc.sequence);
    assert.equal(createDocument().render.useSequencer, true);
    const old = JSON.parse(serialize(createDocument()));
    const render = (old.doc ?? old).render;
    delete render.useSequencer;
    assert.ok(!deserialize(JSON.stringify(old)).render.useSequencer, 'an older document renders as it did');
  });
});

describe('sequencer 2: text', () => {
  const base = { ...newStrip('TEXT', { text: 'Hello big world' }), size: 40 };
  const ink = ({ width: w, height: h, rgba }, fits = (r, g, b, a) => a > 127) => { const b = [w, h, -1, -1]; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (fits(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3])) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } } return b; };
  test('text wraps, lines up and stands by its anchor', () => {
    const wide = layoutText(base, 640, 360);
    assert.equal(wide.lines.length, 1);
    const narrow = layoutText({ ...base, wrapWidth: 0.3 }, 640, 360);
    assert.ok(narrow.lines.length > 1 && narrow.lines.every((l) => l.width <= 192));
    const two = (o) => layoutText({ ...base, text: 'wide line\nii', ...o }, 640, 360);
    assert.equal(two({ alignX: 'LEFT' }).lines[0].x, two({ alignX: 'LEFT' }).lines[1].x);
    const right = two({ alignX: 'RIGHT' }).lines;
    close(right[0].x + right[0].width, right[1].x + right[1].width, 1);
    close(two({ lineSpacing: 2 }).lines[1].y - two({ lineSpacing: 2 }).lines[0].y, 2 * two({}).lineHeight, 1);
    for (const [anchorX, anchorY, x, y] of [['LEFT', 'TOP', 0, 1], ['RIGHT', 'BOTTOM', 2, 3]]) { const { box } = layoutText({ ...base, anchorX, anchorY }, 640, 360); close(box[x], 320, 1); close(box[y], 180, 1); }
  });
  test('shadow, outline, box, bold and italic each show where they should', () => {
    const red = [1, 0, 0];
    const plain = ink(paintText(base, 640, 360));
    const reds = (o) => ink(paintText({ ...base, ...o }, 640, 360), (r, g, b, a) => r > g + 50 && a > 20);
    assert.deepEqual(reds({}), [640, 360, -1, -1]);
    const shadow = reds({ shadow: true, shadowColor: red, shadowAlpha: 1, shadowAngle: 0, shadowOffset: 0.5 });
    const { lineHeight } = layoutText(base, 640, 360);
    close(shadow[2], plain[2] + lineHeight / 2, 1.5); close(shadow[3], plain[3], 1);
    const soft = reds({ shadow: true, shadowColor: red, shadowAlpha: 1, shadowAngle: 0, shadowOffset: 0.5, shadowBlur: 0.5 });
    assert.ok(soft[2] > shadow[2] + 2 && soft[3] > shadow[3] + 2);
    const outline = reds({ outline: true, outlineColor: red, outlineAlpha: 1, outlineWidth: 0.2 });
    close(outline[0], plain[0] - lineHeight * 0.1, 1.5); close(outline[3], plain[3] + lineHeight * 0.1, 1.5);
    const { box } = layoutText(base, 640, 360);
    assert.deepEqual(reds({ box: true, boxColor: red, boxAlpha: 1, boxMargin: 0.05 }), [box[0] - 32, box[1] - 32, box[2] + 31, box[3] + 31]);
    const corner = (boxRoundness) => { const p = paintText({ ...base, box: true, boxColor: red, boxAlpha: 1, boxMargin: 0.05, boxRoundness }, 640, 360); return p.rgba[((box[1] - 31) * 640 + box[0] - 31) * 4 + 3]; };
    assert.deepEqual([corner(0), corner(1)], [255, 0]);
    const width = (o) => layoutText({ ...base, ...o }, 640, 360).lines[0].width;
    assert.ok(width({ bold: true }) > width({})); assert.equal(width({ italic: true }), width({}));
    assert.ok(ink(paintText({ ...base, text: 'H', italic: true }, 640, 360))[2] > ink(paintText({ ...base, text: 'H' }, 640, 360))[2] + 4);
  });
  test('writing in the preview: caret, selection, words and lines', () => {
    const text = 'one two\nthree';
    const layout = layoutText({ ...base, text }, 640, 360);
    for (const i of [0, 3, 7, 8, 13]) { const [x, top, bottom] = caretAt(layout, i); assert.equal(indexAt(layout, x, (top + bottom) / 2), i); }
    const step = (edit, what) => { const r = editText(text, edit, what, layout); return [r.text, r.at, r.from]; };
    assert.deepEqual(step({ at: 3 }, { insert: '한' }), ['one한 two\nthree', 4, 4]);
    assert.deepEqual(step({ at: 7, from: 4 }, { insert: 'x' }), ['one x\nthree', 5, 5]);
    assert.deepEqual(step({ at: 7 }, { erase: 'word-left' }), ['one \nthree', 4, 4]);
    assert.deepEqual(step({ at: 0 }, { erase: 'right' }), ['ne two\nthree', 0, 0]);
    assert.deepEqual(step({ at: 2 }, { move: 'end', select: true }), [text, 7, 2]);
    assert.deepEqual(step({ at: 2 }, { all: true }), [text, 13, 0]);
    assert.ok(step({ at: 2 }, { move: 'down' })[1] >= 8);
  });
  const arial = 'C:/Windows/Fonts/arial.ttf';
  test('a chosen font file gives letters in the places Blender puts them', { skip: !existsSync(arial) && 'the font of the comparison is not on this computer' }, () => {
    registerFont('Witness Sans', parseFont(readFileSync(arial)));
    const box = (o) => ink(paintText({ ...newStrip('TEXT', { text: 'H', font: 'Witness Sans', size: 60 }), ...o }, 320, 180), (r, g, b, a) => g > 100 && a > 127);
    const want = [
      [{}, [144, 68, 177, 110]], [{ size: 30 }, [151, 78, 167, 99]], [{ text: 'HHHH' }, [79, 68, 241, 110]], [{ text: 'H\nH' }, [144, 34, 177, 145]], [{ text: 'g' }, [146, 79, 172, 123]],
      [{ anchorX: 'LEFT' }, [165, 68, 198, 110]], [{ anchorX: 'RIGHT' }, [122, 68, 155, 110]], [{ anchorY: 'TOP' }, [144, 103, 177, 145]], [{ anchorY: 'BOTTOM' }, [144, 34, 177, 76]], [{ place: [0.25, 0.75] }, [64, 23, 97, 65]],
      [{ text: 'HH HH HH', size: 40, wrapWidth: 0.5 }, [100, 53, 220, 126]], [{ bold: true }, [143, 68, 180, 110]], [{ italic: true }, [144, 68, 184, 110]], [{ text: 'Hamburg 123', size: 36 }, [54, 76, 266, 108]],
    ];
    for (const [o, b] of want) box(o).forEach((v, i) => close(v, b[i], 1, JSON.stringify(o)));
  });
});

describe('sequencer 2: sound', () => {
  const rate = 48000;
  const tone = (hz, amp = 0.5) => Float32Array.from({ length: rate * 2 }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
  const sounds = new Map([['a', { rate, channels: [tone(440)] }], ['low', { rate, channels: [tone(200, 0.05)] }], ['high', { rate, channels: [tone(12000, 0.05)] }]]);
  const mix = (init, change) => { const s = newStrip('SOUND', { clip: 'a', length: 48, total: 48, ...init }); change?.(s); return mixSound({ strips: [s] }, sounds, 24, 1, 48).channels; };
  const level = (c, at) => { let q = 0; for (let i = at; i < at + 4800; i++) q += c[i] ** 2; return Math.sqrt((q / 4800) * 2); };
  const pitch = (c, at) => { let n = 0; for (let i = at; i < at + 9600; i++) if (c[i] <= 0 && c[i + 1] > 0) n++; return n * 5; };
  test('volume, pan, pitch and speed of a sound, and keys on its volume', () => {
    const plain = mix({});
    close(level(plain[0], 24000), 0.5 * Math.SQRT1_2, 0.002, 'a mono sound in the middle');
    close(level(mix({ volume: 0.5 })[0], 24000), 0.25 * Math.SQRT1_2, 0.002);
    const left = mix({ pan: -1 });
    close(level(left[0], 24000), 0.5, 0.002); close(level(left[1], 24000), 0, 0.002);
    assert.equal(pitch(plain[0], 24000), 440);
    close(pitch(mix({ pitch: 1.5 })[0], 24000), 660, 5);
    const fast = mix({ speed: 2, length: 24 });
    close(pitch(fast[0], 9600), 880, 5); close(level(fast[0], 60000), 0, 0.001);
    const slow = { speed: 0.5, length: 48 };
    close(pitch(mix(slow)[0], 24000), 220, 5); close(pitch(mix({ ...slow, keepPitch: true })[0], 24000), 440, 5);
    const keyed = mix({}, (s) => { insertKey(s, 'volume', 0, 0, 'LINEAR'); insertKey(s, 'volume', 24, 1, 'LINEAR'); })[0];
    assert.ok(level(keyed, 0) < 0.05); close(level(keyed, 21600), 0.5 * Math.SQRT1_2 * 0.5, 0.04); close(level(keyed, 60000), 0.5 * Math.SQRT1_2, 0.002);
  });
  test('the equalizer raises and lowers frequencies by the decibels its curve says', () => {
    const gain = (clip, a, b) => 20 * Math.log10(level(mix({ clip, modifiers: [{ type: 'SOUND_EQUALIZER', v: 2, eq: `0,${0.5 + a / 70} 1,${0.5 + b / 70}` }] })[0], 48000) / level(mix({ clip })[0], 48000));
    close(gain('low', 12, 12), 12, 0.3); close(gain('high', -20, -20), -20, 0.3);
    close(gain('low', 20, -20), 19.7, 0.4); assert.ok(gain('high', 20, -20) < -3);
  });
  test('sound inside a meta strip follows its time, volume and speed', () => {
    const seq = { strips: [newStrip('SOUND', { clip: 'a', start: 5, length: 40, total: 48 })] };
    const meta = makeMeta(seq, [seq.strips[0].id]);
    Object.assign(meta, { start: 11, volume: 0.5, speed: 2, length: 20 });
    const [c] = mixSound(seq, sounds, 24, 1, 48).channels;
    close(level(c, 10000), 0, 0.001); close(level(c, 30000), 0.25 * Math.SQRT1_2, 0.002); close(pitch(c, 30000), 880, 5); close(level(c, 66000), 0, 0.001);
  });
});

describe('sequencer 2: proxies and files', () => {
  test('proxies have a place by project or strip, and the fitting size is picked', () => {
    const movie = newStrip('MOVIE', { id: 's1', clip: 'c1' });
    assert.equal(proxyPath(movie, 'My: movie', 50), 'My_ movie_c1/proxy_50.avi');
    assert.equal(proxyPath(movie, 'My: movie', 50, 'PER_STRIP'), 's1/My_ movie_c1_50.avi');
    assert.equal(proxyPath(newStrip('COLOR'), 'x', 50), null);
    assert.deepEqual([pickProxy([25, 75], 50), pickProxy([25], 50), pickProxy([25, 50], 0), pickProxy([100, 25], 25)], [75, null, null, 25]);
    assert.deepEqual(proxySize(1920, 1080, 25), [480, 270]);
  });
  test('a proxy file comes back as the pictures that went in', () => {
    const pictures = [1, 2, 3].map((n) => Uint8Array.from({ length: 10 + n }, (_, i) => i * n));
    const back = readAVI(muxAVI({ pictures, width: 160, height: 90, fps: 23.976 }));
    assert.deepEqual([back.width, back.height, back.fps, back.pictures.map((p) => [...p])], [160, 90, 23.976, pictures.map((p) => [...p])]);
    assert.throws(() => readAVI(new Uint8Array(40)), /not an AVI/);
  });
  test('time codes say when each picture of a movie is shown', () => {
    const file = muxMP4({ samples: Array.from({ length: 30 }, (_, i) => ({ data: new Uint8Array(4), key: i === 0 })), width: 16, height: 16, fps: 29.97, description: new Uint8Array(8) });
    const index = pictureTimes(file);
    assert.equal(index.times.length, 30);
    close(index.times[29], 29 / 29.97, 1e-6); close(paceOf(index), 30000 / 1001, 0.001);
    const uneven = { times: [0, 0.1, 0.5, 0.6], end: 1 };
    assert.deepEqual(['NONE', 'RECORD_RUN', 'RECORD_RUN_NO_GAPS'].map((c) => codedLength(uneven, c, 10, 7)), [7, 10, 4]);
    const shown = (code, n) => { const at = codedMoment(uneven, code, 10, n); return uneven.times.findLastIndex((t) => t <= at); };
    assert.deepEqual(range(0, 10).map((n) => shown('RECORD_RUN', n)), [0, 1, 1, 1, 1, 2, 3, 3, 3, 3]);
    assert.deepEqual(range(0, 4).map((n) => shown('RECORD_RUN_NO_GAPS', n)), [0, 1, 2, 3]);
  });
  test('subtitles and sound come out as files other programs read', () => {
    const seq = { strips: [newStrip('TEXT', { text: 'Second', start: 49, length: 12 }), newStrip('TEXT', { text: 'First', start: 1, length: 24 }), newStrip('TEXT', { text: 'Not me', mute: true })] };
    assert.equal(subtitleText(subtitlesOf(seq, 1, 60), 24), '1\n00:00:00,000 --> 00:00:01,000\nFirst\n\n2\n00:00:02,000 --> 00:00:02,500\nSecond\n');
    const wav = encodeWAV({ rate: 48000, channels: [Float32Array.of(0, 1, -2), Float32Array.of(0.5, 0, 0)] });
    const v = new DataView(wav.buffer);
    assert.deepEqual([wav.length, v.getUint16(22, true), v.getUint32(24, true), v.getInt16(46, true), v.getInt16(48, true), v.getInt16(52, true)], [56, 2, 48000, 16384, 32767, -32767]);
  });
  test('histogram, waveform, vectorscope and zebra measure the picture', () => {
    const half = image(64, 32, (x) => (x < 32 ? [255, 0, 0, 255] : [128, 128, 128, 255]));
    const [r, g] = histogramOf(half);
    assert.deepEqual([r[255], r[128], g[0], g[128]], [1024, 1024, 1024, 1024]);
    const wave = waveformOf(half);
    const lit = (p, x) => range(0, p.height).filter((y) => p.rgba[(y * p.width + x) * 4] > 60);
    assert.deepEqual([lit(wave, 5), lit(wave, 50)], [[255 - 54], [255 - 128]]);
    const scope = vectorscopeOf(half, 101);
    const on = range(0, 101 * 101).filter((i) => scope.rgba[i * 4] + scope.rgba[i * 4 + 1] + scope.rgba[i * 4 + 2] > 40).map((i) => [i % 101, Math.floor(i / 101)]);
    assert.equal(on.length, 2, 'one place for grey, one for red');
    assert.ok(on.some(([x, y]) => x === 50 && y === 50) && on.some(([x, y]) => x < 50 && y < 10));
    const copy = half.rgba.slice();
    assert.equal(zebraInto(copy, 64, 90), 1024);
    assert.equal(copy[40 * 4], 128);
  });
});

describe('sequencer 2: strips of older documents', () => {
  const pic = (n) => image(16, 12, (x, y) => [x * 16, y * 20 + n * 9, ((x + y) * 37 + n * 60) % 256, n ? 255 - x * 9 : 255]);
  const provider = (s) => (s.type === 'IMAGE' || s.type === 'MOVIE' ? pic(s.pic ?? 0) : null);
  const hash = (...parts) => { const h = createHash('sha1'); for (const p of parts) h.update(p); return h.digest('hex').slice(0, 12); };
  const seqOf = (...strips) => { const q = { strips: [], channels: 8 }; strips.forEach(([type, init], i) => addStrip(q, createStrip(type, { id: `o${i}`, ...init }))); return q; };
  const look = (q) => { assert.ok(!isNewSequence(q)); return hash(...[1, 5, 8].map((f) => compositeFrame(q, f, 24, 16, provider))); };
  // What the version before this one gave.
  test('they look exactly as before: blends, places, fades, transitions and modifiers', () => {
    const blends = { ALPHA: '591d6b33da6f', ADD: '24c1e8cfd282', SUBTRACT: '679882e4a2b9', MULTIPLY: '57895ad99cd1', SCREEN: '2cfa0141d107', OVERLAY: 'b7a73e034b34', DARKEN: 'd928f9bfcb22', LIGHTEN: '642d41262398', DIFFERENCE: 'e22f0d33c284' };
    for (const [blend, want] of Object.entries(blends)) assert.equal(look(seqOf(['IMAGE', {}], ['IMAGE', { pic: 1, channel: 2, blend, opacity: 0.7 }])), want, blend);
    assert.equal(look(seqOf(['IMAGE', { pic: 1, x: 0.1, y: -0.2, scale: 0.6 }], ['COLOR', { channel: 2, opacity: 0.3, color: [1, 0.2, 0.1] }])), 'dc1ee465d1f7');
    assert.equal(look(seqOf(['IMAGE', { fadeIn: 10, fadeOut: 5 }])), '456ecde94d3e');
    assert.equal(look(seqOf(['MOVIE', { speed: 2, offset: 3, pic: 1 }])), '845767a83593');
    const cross = seqOf(['IMAGE', { length: 10 }], ['IMAGE', { pic: 1, start: 4, length: 10, channel: 2 }]);
    addTransition(cross, ...cross.strips);
    assert.equal(look(cross), '6279cb0ef774');
    const mods = { BRIGHT_CONTRAST: 'fe93d73b8469', COLOR_BALANCE: '3d25cc5a88e7', CURVES: 'b8c308b045f4', HUE_SATURATION: '161966aab1e0', WHITE_BALANCE: 'b8c308b045f4', TONEMAP: '445bd3a2713b', BLUR: '8d4b5670b867', SHARPEN: 'd3118c6cd347', GLOW: 'c2e57d6b40bb' };
    for (const [type, want] of Object.entries(mods)) {
      const m = createStripModifier(type);
      for (const [k, p] of Object.entries(STRIP_MODIFIERS[type].props ?? {})) if (typeof p.def === 'number') m[k] = p.def + (p.step ?? 0.1) * 3;
      assert.equal(look(seqOf(['IMAGE', { modifiers: [m] }])), want, type);
    }
  });
  test('they sound exactly as before', () => {
    const sounds = new Map([['c', { rate: 48000, channels: [Float32Array.from({ length: 48000 }, (_, i) => Math.sin(i / 20) * 0.5)] }]]);
    const sound = (init) => hash(...mixSound(seqOf(['SOUND', { clip: 'c', ...init }]), sounds, 24, 1, 25).channels.map((c) => new Uint8Array(c.buffer)));
    assert.deepEqual([sound({}), sound({ volume: 0.5, fadeIn: 8 }), sound({ speed: 2, offset: 4 }), sound({ start: 9, length: 6 })], ['b220a0e0b605', '3eb049b8a770', '74d782d17df0', 'a507aebd50e4']);
  });
  test('a picture strip brought up to date keeps its place and time', () => {
    const old = createStrip('IMAGE', { x: 0.1, y: 0.2, scale: 0.6, speed: 2, offset: 3, fadeIn: 4 });
    const now = upgradeStrip(structuredClone(old));
    assert.equal(now.v, 2);
    assert.deepEqual([now.start, now.length, now.fit], [old.start, old.length, 'FIT']);
    const at = (s) => { const o = compositeFrame({ strips: [s] }, 10, 64, 48, () => PICTURES.S, true); const b = [64, 48, -1, -1]; for (let i = 0; i < 64 * 48; i++) if (o[i * 4 + 3] > 127) { const [x, y] = [i % 64, Math.floor(i / 64)]; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } return b; };
    at(now).forEach((v, i) => close(v, at(old)[i], 1));
  });
});
