import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clipEnd, createProject } from '../../src/domain/project.js';
import { addMedia, detachAudio } from '../../src/domain/timeline.js';
import { findSilences, loudness, removeRanges, silencesOnTimeline } from '../../src/domain/silence.js';
import { cleanVoice, denoise, fft, normalize } from '../../src/media/audiofx.js';

const RATE = 8000;

/** Speech-like bursts (440 Hz) with quiet gaps: 1 s on, 1 s off, 1 s on. */
function bursty() {
  const x = new Float32Array(RATE * 3);
  for (let i = 0; i < x.length; i += 1) {
    const s = i / RATE;
    x[i] = s < 1 || s >= 2 ? 0.5 * Math.sin(2 * Math.PI * 440 * s) : 0.0005 * Math.sin(2 * Math.PI * 50 * s);
  }
  return x;
}

let seed = 1;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
const rms = (x, from = 0, to = x.length) => { let s = 0; for (let i = from; i < to; i += 1) s += x[i] * x[i]; return Math.sqrt(s / (to - from)); };

test('the FFT and its inverse give back the signal', () => {
  const re = Float64Array.from({ length: 64 }, (_, i) => Math.sin(i / 3));
  const im = new Float64Array(64);
  const copy = re.slice();
  fft(re, im);
  fft(re, im, true);
  for (let i = 0; i < 64; i += 1) assert.ok(Math.abs(re[i] - copy[i]) < 1e-9);
});

test('loudness finds the quiet second in the middle', () => {
  const env = loudness([bursty()], RATE);
  const gaps = findSilences(env, { threshold: -40, minDuration: 0.5, padding: 0.1 });
  assert.equal(gaps.length, 1);
  assert.ok(Math.abs(gaps[0].start - 1.1) < 0.03, `start ${gaps[0].start}`);
  assert.ok(Math.abs(gaps[0].end - 1.9) < 0.03, `end ${gaps[0].end}`);
});

test('short pauses are kept', () => {
  const gaps = findSilences(loudness([bursty()], RATE), { minDuration: 1.5 });
  assert.equal(gaps.length, 0);
});

test('silences map onto the timeline through the clip speed and in point', () => {
  const clip = { start: 10, in: 1, out: 5, speed: 2, duration: 2, reverse: false };
  assert.deepEqual(silencesOnTimeline(clip, [{ start: 2, end: 3 }, { start: 8, end: 9 }]), [{ start: 10.5, end: 11 }]);
});

test('removing silences cuts the clip and its linked sound and closes the holes', () => {
  const p = createProject({ aspect: '16:9', fps: 30 });
  p.media.push({ id: 'mv', kind: 'video', name: 'a.mp4', path: '/a.mp4', duration: 10, width: 1280, height: 720, hasAudio: true });
  const video = addMedia(p, p.media[0]);
  const after = addMedia(p, p.media[0], { at: 10, trackId: video.trackId });
  detachAudio(p, video.id);
  const removed = removeRanges(p, video.id, [{ start: 2, end: 3 }, { start: 6, end: 8 }]);
  assert.equal(removed, 3);
  const pieces = p.clips.filter((c) => c.trackId === video.trackId && c.mediaId === 'mv' && c.id !== after.id).sort((a, b) => a.start - b.start);
  assert.deepEqual(pieces.map((c) => [c.start, c.in, c.duration]), [[0, 0, 2], [2, 3, 3], [5, 8, 2]]);
  assert.equal(p.clips.find((c) => c.id === after.id).start, 7);
  const sound = p.clips.filter((c) => c.type === 'audio');
  assert.equal(sound.length, 3);
  assert.equal(Math.max(...sound.map(clipEnd)), 7);
});

test('noise reduction lowers steady hiss and keeps the tone', () => {
  const x = bursty().map((v) => v + rand() * 0.02);
  const [y] = denoise([x], RATE, { strength: 1 });
  const quietBefore = rms(x, RATE * 1.2, RATE * 1.8);
  const quietAfter = rms(y, RATE * 1.2, RATE * 1.8);
  assert.ok(quietAfter < quietBefore / 4, `hiss ${quietBefore} → ${quietAfter}`);
  const toneBefore = rms(x, RATE * 0.2, RATE * 0.8);
  const toneAfter = rms(y, RATE * 0.2, RATE * 0.8);
  assert.ok(toneAfter > toneBefore * 0.8, `tone ${toneBefore} → ${toneAfter}`);
});

test('voice clean-up normalises to just under full scale', () => {
  const [y] = cleanVoice([bursty()], RATE);
  const peak = y.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak > 0.85 && peak <= 0.9, `peak ${peak}`);
  assert.equal(normalize([new Float32Array(4)])[0].length, 4);
});
