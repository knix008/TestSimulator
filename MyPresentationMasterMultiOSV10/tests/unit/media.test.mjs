// Media package: element defaults / migration, trim / fade / bookmarks, click-sequence media
// animations, captions, build stages, soundtrack + recordings in usedMedia, 3D effects, GIF encoder.
import assert from 'node:assert/strict';
import { newDoc, makeElement, normalizeDoc } from '../../src/js/core/model.js';
import { usedMedia } from '../../src/js/io/document.js';
import * as M from '../../src/js/media/mediaModel.js';
import { frames3d, EFFECTS_3D, is3dEffect } from '../../src/js/media/effects3d.js';
import { GifWriter, lzwEncode, lzwDecode, quantize } from '../../src/js/media/gifEncoder.js';
import { STRINGS } from '../../src/js/core/strings.js';

export const tests = [
  { name: 'media / camera / model3d elements get every playback field', run: () => {
    const v = makeElement('media', { kind: 'video', media: 'm1' });
    for (const k of ['start', 'end', 'startMode', 'volume', 'fadeIn', 'fadeOut', 'fullScreen', 'hideWhenNotPlaying', 'loop', 'rewind', 'bookmarks', 'poster', 'captions', 'mask']) assert.ok(k in v, k);
    assert.equal(v.startMode, 'click');
    const a = makeElement('media', { kind: 'audio', autoplay: true });
    assert.equal(a.startMode, 'auto'); assert.equal(a.acrossSlides, false);
    const c = makeElement('camera');
    assert.equal(c.mirror, true); assert.equal(c.mask, 'ellipse');
    const m = makeElement('model3d', { media: 'x' });
    assert.equal(typeof m.rot, 'number');
    assert.deepEqual(Object.keys(m.orbit), ['x', 'y', 'z']);
  } },
  { name: 'old model3d files with an object rot move it to orbit', run: () => {
    const d = newDoc();
    d.slides[0].elements.push({ id: 'q', type: 'model3d', x: 0, y: 0, w: 10, h: 10, rot: { x: 10, y: 20, z: 30 } });
    normalizeDoc(d);
    const e = d.slides[0].elements.at(-1);
    assert.equal(e.rot, 0);
    assert.deepEqual(e.orbit, { x: 10, y: 20, z: 30 });
  } },
  { name: 'normalizeDoc adds soundtrack and recording settings', run: () => {
    const d = normalizeDoc(newDoc());
    assert.deepEqual(d.soundtrack, { mode: 'off', items: [], volume: 1 });
    assert.equal(d.settings.useRecordings, true);
    assert.equal(d.settings.playNarrations, true);
  } },
  { name: 'trim range and fades', run: () => {
    const e = { start: 2, end: 8, volume: 0.5, fadeIn: 2, fadeOut: 2 };
    const r = M.trimRange(e, 10);
    assert.deepEqual(r, { start: 2, end: 8, length: 6 });
    assert.equal(M.fadeGain(e, 2, r), 0);
    assert.equal(M.fadeGain(e, 3, r), 0.25);
    assert.equal(M.fadeGain(e, 5, r), 0.5);
    assert.equal(M.fadeGain(e, 8, r), 0);
    assert.deepEqual(M.trimRange({ start: 0, end: null }, 4), { start: 0, end: 4, length: 4 });
    assert.equal(M.volumeLevel(0.25), 'low'); assert.equal(M.volumeLevel(1), 'high'); assert.equal(M.volumeLevel(1, true), 'mute');
  } },
  { name: 'bookmarks: add sorted, no duplicates, crossing, remove', run: () => {
    const e = { bookmarks: [] };
    const b2 = M.addBookmark(e, 5);
    M.addBookmark(e, 1.5);
    assert.equal(M.addBookmark(e, 5.01), null);
    assert.deepEqual(e.bookmarks.map((b) => b.time), [1.5, 5]);
    assert.deepEqual(M.crossedBookmarks(e, 1, 4).map((b) => b.time), [1.5]);
    assert.deepEqual(M.crossedBookmarks(e, 4, 4), []);
    assert.ok(M.removeBookmark(e, b2.id));
    assert.equal(e.bookmarks.length, 1);
  } },
  { name: 'click-sequence media get one play animation, others none', run: () => {
    const slide = { elements: [{ id: 'v', type: 'media', startMode: 'sequence' }, { id: 'w', type: 'media', startMode: 'auto' }], animations: [{ id: 'x', target: 'w', kind: 'media', effect: 'play' }] };
    M.syncMediaSequence(slide);
    assert.deepEqual(slide.animations.map((a) => a.target), ['v']);
    M.syncMediaSequence(slide);
    assert.equal(slide.animations.length, 1);
    assert.equal(slide.animations[0].start, 'click');
  } },
  { name: 'Play in Background preset', run: () => {
    const e = M.applyBackgroundPreset({});
    assert.deepEqual([e.startMode, e.acrossSlides, e.loop, e.hideIcon], ['auto', true, true, true]);
  } },
  { name: 'WebVTT / SRT captions parse', run: () => {
    const cues = M.parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHello <b>world</b>\n\n00:03.000 --> 00:04.000\nTwo\nlines\n');
    assert.equal(cues.length, 2);
    assert.deepEqual(cues[0], { start: 1, end: 2.5, text: 'Hello world' });
    assert.equal(cues[1].text, 'Two\nlines');
    assert.equal(M.cueAt(cues, 3.5).text, 'Two\nlines');
    const vtt = M.srtToVtt('1\n00:00:01,000 --> 00:00:02,000\nHi\n');
    assert.ok(vtt.startsWith('WEBVTT'));
    assert.equal(M.parseVtt(vtt)[0].text, 'Hi');
  } },
  { name: 'build stages for image export', run: () => {
    const slide = { elements: [{ id: 'a', type: 'shape' }, { id: 'b', type: 'shape' }, { id: 'c', type: 'shape' }],
      animations: [{ target: 'a', kind: 'entrance', start: 'click' }, { target: 'b', kind: 'entrance', start: 'click' }, { target: 'c', kind: 'exit', start: 'click' }] };
    assert.equal(M.buildStepCount(slide), 4);
    assert.deepEqual(M.slideAtStep(slide, 0).elements.map((e) => e.id), ['c']);
    assert.deepEqual(M.slideAtStep(slide, 2).elements.map((e) => e.id), ['a', 'b', 'c']);
    assert.deepEqual(M.slideAtStep(slide, 3).elements.map((e) => e.id), ['a', 'b']);
  } },
  { name: 'slide seconds: recording, timing, default', run: () => {
    const doc = { settings: {} };
    assert.equal(M.slideSeconds({ recording: { duration: 7 } }, doc), 7);
    assert.equal(M.slideSeconds({ recording: { duration: 7 } }, { settings: { useRecordings: false } }, 4), 4);
    assert.equal(M.slideSeconds({ transition: { advance: { after: 3 } } }, doc), 3);
    assert.equal(M.slideSeconds({}, doc, 6), 6);
  } },
  { name: 'saved bundles keep posters, captions, recordings and the soundtrack', run: () => {
    const d = newDoc();
    d.slides[0].elements.push(makeElement('media', { media: 'v1', poster: 'p1', captions: 'c1' }));
    d.slides[0].recording = M.normalizeRecording({ media: 'n1', video: 'cam1', duration: 3 });
    d.soundtrack = { mode: 'loop', items: ['s1', 's2'], volume: 1 };
    const ids = usedMedia(d);
    for (const id of ['v1', 'p1', 'c1', 'n1', 'cam1', 's1', 's2']) assert.ok(ids.has(id), id);
  } },
  { name: '3D effects: keyframes for model3d drive the custom properties, others CSS 3D', run: () => {
    for (const kind of Object.keys(EFFECTS_3D)) for (const fx of EFFECTS_3D[kind]) {
      assert.ok(is3dEffect(fx));
      assert.ok(STRINGS[`fx.${fx}`], `name ${fx}`);
      const m = frames3d({ kind, effect: fx, duration: 1 }, { type: 'model3d', w: 100, h: 100 });
      assert.ok(m.frames.length >= 2 && '--m3d-yaw' in m.frames[0], fx);
      const c = frames3d({ kind, effect: fx, duration: 1 }, { type: 'shape', w: 100, h: 100 });
      assert.ok(/perspective/.test(c.frames[0].transform), fx);
    }
    const tt = frames3d({ kind: 'emphasis', effect: 'turntable3d' }, { type: 'model3d' });
    assert.equal(tt.frames.at(-1)['--m3d-yaw'], 360);
  } },
  { name: 'GIF LZW round trip and file structure', run: () => {
    for (const n of [1, 7, 4097, 30000]) {
      const idx = new Uint8Array(n).map((_, i) => (i * 13 + (i >> 4)) & 255);
      assert.deepEqual(lzwDecode(lzwEncode(idx, 8), 8, n), idx);
    }
    const w = 32, h = 16, px = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) { px[i * 4] = i % 3 ? 255 : 0; px[i * 4 + 1] = 40; px[i * 4 + 2] = (i % w) * 8; px[i * 4 + 3] = 255; }
    const q = quantize(px, 256);
    assert.ok(q.size <= 256 && q.indices.length === w * h);
    const g = new GifWriter(w, h, { loop: 0 });
    g.addFrame(px, 10); g.addFrame(px, 25, { dither: true });
    const b = g.finish();
    assert.equal(String.fromCharCode(...b.slice(0, 6)), 'GIF89a');
    assert.equal(b[6] | (b[7] << 8), w);
    assert.equal(b.at(-1), 0x3b);
    assert.ok(new TextDecoder().decode(b).includes('NETSCAPE2.0'));
  } },
];
