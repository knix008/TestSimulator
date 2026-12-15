// The later clip tools: there and back, repeating, split screen, black bars, colours, levels, ducking, ready-made blocks.
import assert from 'node:assert/strict';
import test from 'node:test';
import { languageOptions, SPEECH_LANGUAGES } from '../../src/ai/languages.js';
import { audioFilters, optionsWith } from '../../src/convert/args.js';
import { BLOCK_GROUPS, makeReadyBlock, READY_BLOCKS } from '../../src/domain/blocks.js';
import { autoAdjust, blackBars, blurredBehind, boomerang, duck, joinRanges, levelOf, repeatClip, splitScreen, volumeFor } from '../../src/domain/clip-more.js';
import { layoutsFor } from '../../src/domain/collage.js';
import { clipEnd, createProject, makeClip, newId } from '../../src/domain/project.js';
import { FORM_POPUPS } from '../../src/popup-form.js';

function project(count = 2) {
  const p = createProject({ width: 1920, height: 1080 });
  const track = p.tracks.find((tr) => tr.kind === 'visual');
  for (let i = 0; i < count; i += 1) {
    const m = { id: `m${i}`, name: `${i}.mp4`, kind: 'video', width: 1280, height: 720, duration: 10, hasAudio: true };
    p.media.push(m);
    p.clips.push({ ...makeClip('video', { start: i * 4, duration: 4, mediaId: m.id, in: 1, out: 5 }), id: `c${i}`, trackId: track.id });
  }
  return p;
}
const byStart = (p) => [...p.clips].sort((a, b) => a.start - b.start);

test('a boomerang adds a copy that plays backwards, and moves the rest back', () => {
  const p = project();
  boomerang(p, 'c0');
  const [a, b, c] = byStart(p);
  assert.deepEqual([a.start, b.start, c.start], [0, 4, 8]);
  assert.deepEqual([a.reverse, b.reverse, c.id], [false, true, 'c1']);
});

test('repeating takes linked sound along and never overlaps', () => {
  const p = project();
  const link = newId('l');
  p.clips[0].linkId = link;
  p.clips.push({ ...makeClip('audio', { start: 0, duration: 4, mediaId: 'm0', in: 1, out: 5 }), id: 'a0', linkId: link, trackId: p.tracks.find((tr) => tr.kind === 'audio').id });
  repeatClip(p, 'c0', 3);
  assert.equal(p.clips.length, 3 + 4);
  const video = byStart(p).filter((c) => c.type === 'video');
  assert.deepEqual(video.map((c) => c.start), [0, 4, 8, 12]);
  assert.equal(new Set(p.clips.filter((c) => c.linkId).map((c) => c.linkId)).size, 3);
});

test('split screen: each clip in its cell, at the same time, on tracks of their own', () => {
  const p = project(4);
  for (const cells of layoutsFor(4)) {
    const q = structuredClone(p);
    assert.equal(splitScreen(q, ['c0', 'c1', 'c2', 'c3'], cells, {}), 4);
    assert.deepEqual(q.clips.map((c) => c.start), [0, 0, 0, 0]);
    assert.equal(new Set(q.clips.map((c) => c.trackId)).size, 4);
    for (const c of q.clips) assert.ok(c.transform.x > 0 && c.transform.x < 1 && c.transform.scale > 0);
  }
});

test('a blurred copy lies behind, silent', () => {
  const p = project(1);
  const copy = blurredBehind(p, p.clips[0], 0.5);
  const at = (c) => p.tracks.findIndex((tr) => tr.id === c.trackId);
  assert.ok(at(copy) > at(p.clips[0]));
  assert.ok(copy.muted && copy.effects.some((e) => e.id === 'blur'));
});

const grey = (w, h, fn) => ({ width: w, height: h, data: Uint8ClampedArray.from({ length: w * h }, (x, i) => fn(i % w, Math.floor(i / w))) });
test('black bars are measured; a dark scene has none', () => {
  const bars = blackBars([grey(160, 90, (x, y) => (y < 12 || y >= 78 ? 4 : 120)), grey(160, 90, (x, y) => (y < 12 || y >= 78 ? 6 : 30 + x))]);
  assert.ok(Math.abs(bars.t - 12 / 90) < 0.01 && Math.abs(bars.b - 12 / 90) < 0.01 && bars.l === 0 && bars.r === 0, JSON.stringify(bars));
  assert.deepEqual(blackBars([grey(160, 90, () => 8)]), { l: 0, t: 0, r: 0, b: 0 });
});

test('automatic colours brighten what is dark and take a cast away', () => {
  const data = new Uint8ClampedArray(4 * 4000);
  for (let i = 0; i < 4000; i += 1) data.set([30 + (i % 40), 30 + (i % 40), 70 + (i % 40), 255], i * 4);
  const a = autoAdjust([{ data }]);
  assert.ok(a.exposure > 10 && a.contrast > 10 && a.temperature > 5, JSON.stringify(a));
});

test('levels: loud and quiet sounds meet; no volume clips far', () => {
  const db = Float32Array.from({ length: 100 }, (x, i) => (i % 2 ? -30 : -80));
  assert.ok(Math.abs(levelOf(db) + 30) < 0.01);
  assert.ok(Math.abs(volumeFor(-24, 0.2, -18) - 2) < 0.01);
  assert.ok(volumeFor(-30, 0.9, -13) <= 1.4);
  assert.equal(volumeFor(-180, 0, -18), 1);
});

test('music steps back during speech and comes back', () => {
  const music = { start: 2, duration: 20, volume: 0.8 };
  duck(music, [{ start: 5, end: 7 }, { start: 7.2, end: 9 }, { start: 15, end: 30 }], { low: 0.25, fall: 0.3, rise: 0.8 });
  const keys = music.keyframes.volume;
  for (let i = 1; i < keys.length; i += 1) assert.ok(keys[i].t > keys[i - 1].t);
  assert.ok(keys.some((k) => k.t === 3 && Math.abs(k.v - 0.2) < 1e-9), JSON.stringify(keys));
  assert.equal(keys.at(-1).t, 20);
  assert.equal(joinRanges([{ start: 3, end: 4 }, { start: 0, end: 2.9 }]).length, 1);
});

test('every ready-made block gives clips in any shape, with and without media', () => {
  assert.equal(new Set(READY_BLOCKS.map((b) => b.id)).size, READY_BLOCKS.length);
  for (const g of BLOCK_GROUPS) assert.ok(READY_BLOCKS.some((b) => b.group === g.id), g.id);
  const media = [{ id: 'm', name: 'a.mp4', kind: 'video', width: 1080, height: 1920, duration: 3 }, { id: 'n', name: 'b.jpg', kind: 'image', width: 800, height: 600, duration: 0 }];
  for (const b of READY_BLOCKS) for (const [width, height] of [[1920, 1080], [1080, 1920], [1080, 1080]]) for (const list of [[], media]) for (const language of ['ko', 'en']) {
    const made = makeReadyBlock(b.id, { language, width, height, media: list });
    assert.ok(made.clips.length && made.duration > 0.5, b.id);
    for (const c of made.clips) {
      assert.ok(Number.isFinite(c.transform.x) && Number.isFinite(c.transform.scale) && c.duration > 0 && clipEnd(c) <= made.duration + 1e-6, `${b.id} ${c.type}`);
      if (language === 'en' && c.text) assert.doesNotMatch(c.text.content, /[가-힣]/, b.id);
    }
  }
});

test('speech in 99 languages, each with a name', () => {
  assert.equal(new Set(SPEECH_LANGUAGES).size, 99);
  for (const language of ['ko', 'en']) for (const [code, name] of languageOptions(language)) assert.ok(name && (name !== code), `${language} ${code}`);
});

test('the noise model goes to FFmpeg as a filter', () => {
  assert.ok(audioFilters(optionsWith({ noiseModel: '/in/in1.rnnn' })).some((f) => f.includes('arnndn')));
});

test('a form keeps the kinds of its values and waits for what is required', () => {
  const closed = [];
  const root = { querySelector: () => null, innerHTML: '' };
  const h = {
    state: {}, root, P: () => ({ fields: [{ key: 'n', type: 'select', options: [[1, 'a'], [2, 'b']] }, { key: 'name', type: 'text', required: true, value: '' }] }),
    render: () => {}, close: (v) => closed.push(v), escapeHtml: String, t: String, icon: () => '', row: (a, b, c) => c, frame: (f) => f.body + f.foot, button: () => '', fitHeight() {}, ready() {}, numberField: () => '',
  };
  FORM_POPUPS.form.render(h);
  FORM_POPUPS.form.change({ dataset: { videoField: 'n' }, value: '2' }, {}, h);
  FORM_POPUPS.form.click({ dataset: { video: 'go' } }, {}, h);
  assert.equal(closed.length, 0);
  FORM_POPUPS.form.input({ dataset: { videoField: 'name' }, value: 'x' }, {}, h);
  FORM_POPUPS.form.click({ dataset: { video: 'go' } }, {}, h);
  assert.deepEqual(closed, [{ n: 2, name: 'x' }]);
});
