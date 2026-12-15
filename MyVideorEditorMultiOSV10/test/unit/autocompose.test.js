import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clipEnd, normalizeProject, parseProjectText, projectDuration, serializeProject } from '../../src/domain/project.js';
import { transitionPartner } from '../../src/domain/timeline.js';
import { MUSIC } from '../../src/domain/presets.js';
import { AUTO_LENGTHS, AUTO_STYLES, autoCompose, beatOf, EDGE_SKIP, planShots, usableSpan } from '../../src/domain/autocompose.js';

const near = (a, b, msg = '', eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${msg} ${a} ≠ ${b}`);

const MEDIA = [
  { id: 'v1', kind: 'video', name: 'beach.mp4', path: '/beach.mp4', duration: 20, width: 1920, height: 1080, hasAudio: true },
  { id: 'i1', kind: 'image', name: 'sunset.jpg', path: '/sunset.jpg', duration: 5, width: 1600, height: 1200, hasAudio: false },
  { id: 'v2', kind: 'video', name: 'city.mp4', path: '/city.mp4', duration: 8, width: 1280, height: 720, hasAudio: false },
  { id: 'a1', kind: 'audio', name: 'voice.m4a', path: '/voice.m4a', duration: 30, width: 0, height: 0, hasAudio: true },
  { id: 'i2', kind: 'image', name: 'map.png', path: '/map.png', duration: 5, width: 800, height: 800, hasAudio: false },
  { id: 'v3', kind: 'video', name: 'short.mp4', path: '/short.mp4', duration: 1.2, width: 640, height: 360, hasAudio: true },
];
const visualOf = (p) => p.clips.filter((c) => ['video', 'image', 'background'].includes(c.type)).sort((a, b) => a.start - b.start);
const onGrid = (t, beat) => Math.abs(t / beat - Math.round(t / beat)) < 1e-6;

/** Every clip is one the file format keeps as it is, media clips stay inside their sources. */
function assertValid(p) {
  const again = normalizeProject(JSON.parse(JSON.stringify(p)));
  assert.equal(again.clips.length, p.clips.length, 'no clip dropped by the file format');
  for (const c of p.clips) {
    assert.ok(c.duration >= 0.1 - 1e-9, `${c.type} at ${c.start} is ${c.duration} s`);
    assert.ok(p.tracks.some((tr) => tr.id === c.trackId), 'on a track of the project');
    if (c.mediaId) {
      const m = p.media.find((x) => x.id === c.mediaId);
      assert.ok(m, 'its media is in the project');
      if (c.type === 'video') {
        const span = usableSpan(m);
        assert.ok(c.in >= span.from - 1e-6 && c.out <= span.to + 1e-6, `video ${m.name} ${c.in}–${c.out} inside ${span.from}–${span.to}`);
        near(c.out - c.in, c.duration, 'speed 1');
      }
    }
  }
  // Pictures never overlap on one track (transitions blend neighbours, they do not overlap).
  for (const tr of p.tracks) {
    const list = p.clips.filter((c) => c.trackId === tr.id).sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i += 1) assert.ok(list[i].start >= clipEnd(list[i - 1]) - 1e-6, 'no overlap');
  }
  const back = parseProjectText(serializeProject(p)).project;
  assert.equal(back.clips.length, p.clips.length);
}

test('choices offered', () => {
  assert.deepEqual(AUTO_STYLES.map((s) => s.id), ['lively', 'calm', 'story']);
  assert.deepEqual(AUTO_LENGTHS, [15, 30, 60, 0]);
  near(beatOf('upbeat'), 60 / 118);
  near(beatOf(null), 0.5, 'the plain grid');
});

for (const style of ['lively', 'calm', 'story']) {
  for (const length of [15, 30, 60]) {
    for (const musicId of ['upbeat', 'ambient', null]) {
      test(`${style}, ${length} s, ${musicId ?? 'no music'}: length, beat grid, valid clips`, () => {
        const p = autoCompose(MEDIA, { style, length, musicId, name: 'Trip', title: 'Trip', endText: 'The end' });
        assert.ok(p);
        near(projectDuration(p), length, 'the length asked for');
        const beat = beatOf(musicId);
        const shots = visualOf(p);
        // Every cut but the very end falls on the beat.
        for (const c of shots) assert.ok(onGrid(c.start, beat), `cut at ${c.start} is on the ${beat} s grid`);
        // Shots follow one another without gaps on the main track.
        for (let i = 1; i < shots.length; i += 1) near(shots[i].start, clipEnd(shots[i - 1]), 'no gap');
        near(shots[0].start, 0);
        near(clipEnd(shots[shots.length - 1]), length);
        assert.ok(shots[0].fadeIn > 0 && shots[shots.length - 1].fadeOut > 0, 'fades at the start and the end');
        assert.ok(p.clips.some((c) => c.type === 'text' && c.text.content === 'Trip'), 'a title');
        // Audio files are not shots; the short clip (1.2 s) only plays inside its source.
        assert.ok(!p.clips.some((c) => c.mediaId === 'a1'));
        const music = p.clips.filter((c) => c.type === 'audio');
        if (musicId) {
          near(music.reduce((s, c) => s + c.duration, 0), length, 'music for the whole video');
          near(music[0].start, 0);
          assert.ok(music[music.length - 1].audioFadeOut > 0, 'the music fades out');
          const def = MUSIC.find((m) => m.id === musicId);
          for (const c of music) assert.ok(c.out <= def.seconds + 1e-6, 'inside the piece');
          for (const c of music) assert.ok(onGrid(c.start, beat * 4), 'repeats start on a bar');
        } else assert.equal(music.length, 0);
        if (style === 'story') {
          assert.equal(shots[0].type, 'background', 'a title card');
          assert.equal(shots[shots.length - 1].type, 'background', 'an end card');
          assert.ok(p.clips.some((c) => c.type === 'text' && c.text.content === 'The end'));
        }
        if (style === 'calm') {
          const blended = shots.filter((c) => c.transition?.kind === 'crossfade');
          assert.equal(blended.length, shots.length - 1, 'every cut cross-fades');
          for (const c of blended) assert.ok(transitionPartner(p, c), 'with a partner');
        }
        assertValid(p);
      });
    }
  }
}

test('lively cuts are shorter than calm ones', () => {
  const avg = (p) => { const s = visualOf(p); return s.reduce((x, c) => x + c.duration, 0) / s.length; };
  const lively = autoCompose(MEDIA, { style: 'lively', length: 30, musicId: 'upbeat' });
  const calm = autoCompose(MEDIA, { style: 'calm', length: 30, musicId: 'upbeat' });
  assert.ok(avg(lively) < 2.5, `lively ${avg(lively)}`);
  assert.ok(avg(calm) > 2 * avg(lively), `calm ${avg(calm)}`);
});

test('segments are spread evenly over each video, skipping the edges', () => {
  const p = autoCompose([MEDIA[0]], { style: 'lively', length: 15, musicId: null });
  const segs = p.clips.filter((c) => c.type === 'video').sort((a, b) => a.start - b.start);
  assert.ok(segs.length >= 5);
  near(segs[0].in, 20 * EDGE_SKIP, 'the first starts after the first 5 %');
  near(segs[segs.length - 1].out, 20 * (1 - EDGE_SKIP), 'the last ends before the last 5 %');
  const gaps = segs.slice(1).map((c, i) => c.in - segs[i].in);
  for (const g of gaps) near(g, gaps[0], 'even steps', 1e-6);
});

test('fit everything: each media item at least once, deterministic', () => {
  const a = autoCompose(MEDIA, { style: 'story', length: 0, musicId: 'piano', title: 'All' });
  const b = autoCompose(MEDIA, { style: 'story', length: 0, musicId: 'piano', title: 'All' });
  const strip = (p) => p.clips.map((c) => [c.type, c.mediaId ? p.media.find((m) => m.id === c.mediaId).name : '', +c.start.toFixed(6), +c.duration.toFixed(6), +c.in.toFixed(6)]);
  assert.deepEqual(strip(a), strip(b), 'the same choices give the same video');
  for (const id of ['v1', 'i1', 'v2', 'i2', 'v3']) assert.ok(a.clips.some((c) => c.mediaId === id), `${id} is used`);
  assert.ok(a.clips.filter((c) => c.mediaId === 'v1').length > a.clips.filter((c) => c.mediaId === 'v2').length, 'a longer video gives more shots');
  assertValid(a);
});

test('pictures only, and nothing to show', () => {
  const p = autoCompose(MEDIA.filter((m) => m.kind === 'image'), { style: 'calm', length: 15, musicId: 'chill' });
  near(projectDuration(p), 15);
  assert.ok(visualOf(p).every((c) => c.motion !== 'none'), 'pictures move slowly');
  assertValid(p);
  assert.equal(autoCompose([MEDIA[3]], { style: 'calm', length: 15 }), null);
  assert.deepEqual(planShots([], { beat: 0.5, bodyLength: 10 }), []);
});
