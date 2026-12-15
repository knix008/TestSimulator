import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProject, normalizeProject, parseProjectText, serializeProject } from '../../src/domain/project.js';
import { addMedia, detachAudio, setSpeed, splitClip, trimClip } from '../../src/domain/timeline.js';
import {
  animatedTransform, clearKeyframes, cropKeys, easeAt, evaluate, hasKeyframes, keyAt, keyframeTimes, keysOf, nextKeyframeTime, normalizeKeyframes,
  PATH_PROP, previousKeyframeTime, removeKeyframe, setAnimatedValue, setEaseAt, setKeyframe, toggleKeyframe, valueAt, volumeAt,
} from '../../src/domain/keyframes.js';

const near = (a, b, msg = '') => assert.ok(Math.abs(a - b) < 1e-6, `${msg} ${a} ≠ ${b}`);

/** A project with one 10 s video (with sound). */
function sample() {
  const p = createProject({ name: 'Keys', aspect: '16:9', fps: 30 });
  p.media.push({ id: 'mv', kind: 'video', name: 'a.mp4', path: '/a.mp4', duration: 10, width: 1280, height: 720, hasAudio: true });
  const clip = addMedia(p, p.media[0]);
  return { p, clip };
}

test('evaluate: before, between and after the keys', () => {
  const keys = [{ t: 1, v: 0, ease: 'linear' }, { t: 3, v: 10, ease: 'linear' }];
  near(evaluate(keys, 0), 0, 'before');
  near(evaluate(keys, 2), 5, 'middle');
  near(evaluate(keys, 2.5), 7.5);
  near(evaluate(keys, 9), 10, 'after');
  assert.equal(evaluate([], 1), undefined);
});

test('easing: linear, ease-in-out and hold', () => {
  const mk = (ease) => [{ t: 0, v: 0, ease }, { t: 1, v: 1, ease: 'linear' }];
  near(evaluate(mk('linear'), 0.25), 0.25);
  near(evaluate(mk('easeInOut'), 0.25), 0.125, 'slow start');
  near(evaluate(mk('easeInOut'), 0.5), 0.5, 'symmetric');
  near(evaluate(mk('easeInOut'), 0.75), 0.875, 'slow end');
  near(evaluate(mk('hold'), 0.99), 0, 'hold keeps the value');
  near(evaluate(mk('hold'), 1), 1, 'until the next key');
});

test('a clip without keys uses its own values', () => {
  const { clip } = sample();
  assert.equal(hasKeyframes(clip), false);
  assert.equal(animatedTransform(clip, 2), clip.transform, 'same object, no copy');
  near(valueAt(clip, 'opacity', 3), 1);
  near(volumeAt(clip, 3), 1);
  assert.equal(PATH_PROP['transform.x'], 'x');
  assert.equal(PATH_PROP.volume, 'volume');
});

test('add, replace, toggle and remove keys', () => {
  const { clip } = sample();
  setKeyframe(clip, 'x', 0, 0.2);
  setKeyframe(clip, 'x', 4, 0.8);
  near(animatedTransform(clip, 2).x, 0.5);
  near(clip.transform.x, 0.5, 'the own value is not touched');
  setKeyframe(clip, 'x', 4.003, 0.6); // within the tolerance: the same key
  assert.equal(keysOf(clip, 'x').length, 2);
  near(keysOf(clip, 'x')[1].v, 0.6);
  assert.equal(toggleKeyframe(clip, 'x', 2), true, 'added');
  near(keyAt(clip, 'x', 2).v, 0.4, 'with the value shown there');
  assert.equal(toggleKeyframe(clip, 'x', 2), false, 'removed');
  assert.equal(keysOf(clip, 'x').length, 2);
  // Values are kept in range.
  setKeyframe(clip, 'opacity', 1, 5);
  near(keyAt(clip, 'opacity', 1).v, 1);
  // Removing the last key keeps the value there (no jump).
  assert.equal(removeKeyframe(clip, 'opacity', 1), true);
  assert.equal(hasKeyframes(clip, 'opacity'), false);
  assert.equal(removeKeyframe(clip, 'opacity', 1), false);
  removeKeyframe(clip, 'x', 0);
  removeKeyframe(clip, 'x', 4);
  near(clip.transform.x, 0.6);
  assert.equal(clip.keyframes, undefined, 'no empty object left behind');
});

test('setAnimatedValue: a key when keyed, else the own value', () => {
  const { clip } = sample();
  setAnimatedValue(clip, 'scale', 2, 1.5);
  near(clip.transform.scale, 1.5);
  assert.equal(hasKeyframes(clip, 'scale'), false);
  setKeyframe(clip, 'scale', 0, 1);
  setAnimatedValue(clip, 'scale', 3, 2);
  near(keyAt(clip, 'scale', 3).v, 2);
  near(clip.transform.scale, 1.5);
  setAnimatedValue(clip, 'scale', 99, 3);
  near(keyAt(clip, 'scale', clip.duration).v, 3, 'kept inside the clip');
});

test('next and previous key times, ease at a time, clear all', () => {
  const { clip } = sample();
  setKeyframe(clip, 'x', 1, 0.1);
  setKeyframe(clip, 'volume', 3, 0.5);
  setKeyframe(clip, 'y', 3, 0.5);
  setKeyframe(clip, 'rotation', 20, 90); // outside the clip: not listed
  assert.deepEqual(keyframeTimes(clip), [1, 3]);
  assert.equal(nextKeyframeTime(clip, 0), 1);
  assert.equal(nextKeyframeTime(clip, 1), 3);
  assert.equal(nextKeyframeTime(clip, 3), null);
  assert.equal(previousKeyframeTime(clip, 3), 1);
  assert.equal(previousKeyframeTime(clip, 1), null);
  assert.equal(nextKeyframeTime(clip, 0, ['volume']), 3);
  assert.equal(setEaseAt(clip, 3, 'hold'), 2);
  assert.equal(easeAt(clip, 3), 'hold');
  assert.equal(setEaseAt(clip, 3, 'bogus'), 0);
  clearKeyframes(clip, 2);
  assert.equal(hasKeyframes(clip), false);
  near(clip.volume, 0.5);
  near(clip.transform.x, 0.1);
});

test('split: each part keeps its keys and gets the value at the cut', () => {
  const { p, clip } = sample();
  setKeyframe(clip, 'opacity', 0, 0);
  setKeyframe(clip, 'opacity', 2, 1, 'easeInOut');
  setKeyframe(clip, 'opacity', 8, 0.2);
  setKeyframe(clip, 'volume', 1, 0.5);
  const right = splitClip(p, clip.id, 5);
  near(clip.duration, 5);
  near(right.duration, 5);
  const cutValue = evaluate([{ t: 0, v: 0, ease: 'linear' }, { t: 2, v: 1, ease: 'easeInOut' }, { t: 8, v: 0.2, ease: 'linear' }], 5);
  assert.deepEqual(keysOf(clip, 'opacity').map((k) => k.t), [0, 2, 5]);
  near(keysOf(clip, 'opacity')[2].v, cutValue);
  assert.deepEqual(keysOf(right, 'opacity').map((k) => k.t), [0, 3]);
  near(keysOf(right, 'opacity')[0].v, cutValue);
  assert.equal(keysOf(right, 'opacity')[0].ease, 'easeInOut', 'the segment keeps its ease');
  // The look stays what it was at the keys and on linear stretches (an eased stretch cut in two eases each half).
  for (const at of [0.5, 1.5, 2, 5]) near(valueAt(clip, 'opacity', at), evaluate([{ t: 0, v: 0, ease: 'linear' }, { t: 2, v: 1, ease: 'easeInOut' }, { t: 8, v: 0.2, ease: 'linear' }], at), `left ${at}`);
  near(valueAt(right, 'opacity', 3), 0.2, 'right');
  // A prop whose keys are all on the left still holds its value on the right.
  near(volumeAt(right, 2), 0.5);
  assert.equal(keysOf(right, 'volume').length, 1);
  // The parts do not share key objects.
  keysOf(right, 'opacity')[0].v = 0.99;
  near(keysOf(clip, 'opacity')[2].v, cutValue);
});

test('trim: keys move with the start and are cut at the ends', () => {
  const { p, clip } = sample();
  setKeyframe(clip, 'x', 1, 0);
  setKeyframe(clip, 'x', 3, 1);
  setKeyframe(clip, 'x', 9, 0.5);
  trimClip(p, clip.id, 'start', 2);
  near(clip.duration, 8);
  assert.deepEqual(keysOf(clip, 'x').map((k) => k.t), [0, 1, 7]);
  near(keysOf(clip, 'x')[0].v, 0.5, 'the value at the old 2 s');
  trimClip(p, clip.id, 'end', 6);
  near(clip.duration, 4);
  assert.deepEqual(keysOf(clip, 'x').map((k) => k.t), [0, 1, 4]);
  near(keysOf(clip, 'x')[2].v, evaluate([{ t: 1, v: 1, ease: 'linear' }, { t: 7, v: 0.5, ease: 'linear' }], 4));
  // cropKeys on its own.
  assert.deepEqual(cropKeys([], 1, 2), []);
  assert.deepEqual(cropKeys([{ t: 5, v: 2, ease: 'linear' }], 0, 3).map((k) => [k.t, k.v]), [[3, 2]]);
});

test('speed change: keys stay with the content', () => {
  const { p, clip } = sample();
  setKeyframe(clip, 'scale', 5, 2);
  setSpeed(p, clip.id, 2);
  near(clip.duration, 5);
  near(keysOf(clip, 'scale')[0].t, 2.5);
});

test('detached sound keeps its volume keys', () => {
  const { p, clip } = sample();
  setKeyframe(clip, 'volume', 0, 0);
  setKeyframe(clip, 'volume', 2, 1);
  const audio = detachAudio(p, clip.id);
  assert.deepEqual(keysOf(audio, 'volume').map((k) => [k.t, k.v]), [[0, 0], [2, 1]]);
  keysOf(audio, 'volume')[0].v = 0.3;
  near(keysOf(clip, 'volume')[0].v, 0, 'a copy');
});

test('file format: keys survive the round trip, bad keys go, old projects stay valid', () => {
  const { p, clip } = sample();
  setKeyframe(clip, 'x', 0, 0.1, 'hold');
  setKeyframe(clip, 'x', 2, 0.9);
  setKeyframe(clip, 'volume', 1, 2);
  const back = parseProjectText(serializeProject(p)).project;
  assert.deepEqual(back.clips[0].keyframes, clip.keyframes);
  // Old files (no keys) load without a keyframes field.
  const old = JSON.parse(serializeProject(p));
  delete old.project.clips[0].keyframes;
  const plain = parseProjectText(JSON.stringify(old)).project;
  assert.equal('keyframes' in plain.clips[0], false);
  // Repairs.
  const raw = JSON.parse(JSON.stringify(p));
  raw.clips[0].keyframes = { x: [{ t: 3, v: 99 }, { t: 1, v: 0.2, ease: 'weird' }, { t: 'a', v: 1 }, { t: 1, v: 0.3 }], nonsense: [{ t: 0, v: 1 }], opacity: [] };
  const fixed = normalizeProject(raw).clips[0];
  assert.deepEqual(fixed.keyframes, { x: [{ t: 1, v: 0.2, ease: 'linear' }, { t: 3, v: 3, ease: 'linear' }] });
  raw.clips[0].keyframes = 'junk';
  assert.equal('keyframes' in normalizeProject(raw).clips[0], false);
  assert.equal(normalizeKeyframes({ y: [] }), null);
});
