// The thinking of the tools and the editor's helpers that needs no page: paths on the frame, beats and
// cuts, scenes, playback, playlists, discs, screen input, crops, clocks and collages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyStyle, cutToBeats, onTimeline, pasteStyle, pictureMap, reframe, setPath, splitAtTimes, trackAbove } from '../../src/domain/motion.js';
import { animatedTransform } from '../../src/domain/keyframes.js';
import { createProject, makeClip } from '../../src/domain/project.js';
import { readScenes, sceneRanges, sceneThreshold } from '../../src/domain/scenes.js';
import { cueAt, EQ_BANDS, EQ_PRESETS, nextIndex, playArgs, playPlan, readM3u, toM3u } from '../../src/domain/playback.js';
import { coverPart, LAYOUTS, layoutsFor, placeCells } from '../../src/domain/collage.js';
import { BD_PICTURES, bdArgs, bdBitrate, bdMenuArgs, bdPictureFor, DISC_BYTES, dvdArgs, dvdBitrate } from '../../src/convert/disc.js';
import { turnMatrix } from '../../src/render/sphere.js';
import { clock, parseClock } from '../../src/tools/kit.js';
import { dragCrop } from '../../src/tools/converter.js';
import { grabInputArgs } from '../../src/tools/recorder.js';
import { speedText } from '../../src/tools/burner.js';

const near = (a, b, by = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not ${b}`);
const PICTURE = { width: 640, height: 360 };

/** A project with `count` two-second pieces of a 60 s video one after the other. */
function pieces(count, aspect = '16:9') {
  const p = createProject({ aspect });
  p.media.push({ id: 'm', kind: 'video', name: 'a.mp4', duration: 60, width: 640, height: 360, hasAudio: true });
  const track = p.tracks.find((t) => t.kind === 'visual');
  for (let i = 0; i < count; i += 1) p.clips.push(makeClip('video', { mediaId: 'm', trackId: track.id, start: i * 2, duration: 2, in: i * 5, out: i * 5 + 2 }));
  return p;
}

test('motion: a place in the picture and on the frame, there and back, whatever the clip does', () => {
  const p = pieces(1);
  const [clip] = p.clips;
  Object.assign(clip.transform, { x: 0.4, y: 0.6, scale: 0.7, rotation: 30, flipH: true, crop: { l: 0.1, r: 0.2, t: 0.05, b: 0 } });
  const map = pictureMap(p, clip, PICTURE, 0);
  for (const [u, v] of [[0.2, 0.3], [0.5, 0.5], [0.75, 0.9]]) {
    const at = map.toFrame(u, v);
    const back = map.toPicture(at.x, at.y);
    near(back.u, u);
    near(back.v, v);
  }
});

test('motion: a path becomes few keys, a still one none', () => {
  const clip = makeClip('shape', { start: 0, duration: 4 });
  setPath(clip, Array.from({ length: 41 }, (x, i) => ({ t: i / 10, x: 0.2 + i * 0.01, y: 0.5 })));
  assert.equal(clip.keyframes.x.length, 2);
  assert.equal(clip.keyframes?.y, undefined);
  near(animatedTransform(clip, 2).x, 0.4, 0.002);
});

test('motion: reframing keeps the frame full and jumps at a cut', () => {
  const p = pieces(1, '9:16');
  const [clip] = p.clips;
  const points = Array.from({ length: 21 }, (x, i) => ({ t: i / 10, u: i < 10 ? 0.1 : 0.9, v: 0.5, cut: i === 10 }));
  reframe(p, clip, PICTURE, points);
  for (let t = 0; t <= 2; t += 0.1) {
    const map = pictureMap(p, clip, PICTURE, t);
    const [a, b] = [map.toPicture(0, 0), map.toPicture(1, 1)];
    assert.ok(a.u >= -1e-3 && b.u <= 1.001 && a.v >= -1e-3 && b.v <= 1.001, `no empty edge at ${t}`);
  }
  assert.ok(animatedTransform(clip, 0.95).x > 0.5 && animatedTransform(clip, 1.01).x < 0.5, 'the view jumps');
});

test('motion: times of the file on the timeline, splitting and cutting to beats', () => {
  const p = pieces(3);
  const [a] = p.clips;
  a.speed = 2; a.out = 4;
  assert.deepEqual(onTimeline(a, [1, 3, 9]), [0.5, 1.5]);
  a.reverse = true;
  assert.deepEqual(onTimeline(a, [1, 3, 9]), [0.5, 1.5]);
  const q = pieces(1);
  assert.equal(splitAtTimes(q, q.clips[0].id, [0.1, 0.5, 0.6, 1.2, 1.9]), 2);
  assert.deepEqual(q.clips.map((c) => Number(c.start.toFixed(3))).sort(), [0, 0.5, 1.2]);
  const r = pieces(3);
  assert.equal(cutToBeats(r, r.clips.map((c) => c.id), Array.from({ length: 20 }, (x, i) => i * 0.75)), 3);
  let end = 0;
  for (const c of r.clips) { near(c.start, end); end = c.start + c.duration; near((end / 0.75) % 1, 0, 1e-6, 'on a beat'); near(c.out - c.in, c.duration); }
});

test('motion: something in front gets a free track above; styles are copied without the content', () => {
  const p = pieces(1);
  const own = p.clips[0].trackId;
  const above = trackAbove(p, p.clips[0], 0, 2);
  assert.ok(p.tracks.findIndex((t) => t.id === above.id) < p.tracks.findIndex((t) => t.id === own));
  const [x, y] = ['one', 'two'].map((content) => makeClip('text', { start: 0, duration: 3, text: { content, size: 30 } }));
  x.text.size = 90; x.transform.opacity = 0.5; x.fadeIn = 2; y.duration = 1;
  assert.ok(pasteStyle(y, copyStyle(x)));
  assert.deepEqual([y.text.content, y.text.size, y.transform.opacity, y.fadeIn], ['two', 90, 0.5, 1]);
  assert.equal(pasteStyle(makeClip('audio', {}), copyStyle(x)), false);
});

test('scenes: read from the log, not too close together', () => {
  const log = 'frame:1 pts:5 pts_time:2.04\nlavfi.scene_score=0.5\nframe:2 pts:9 pts_time:2.3\nframe:3 pts_time:6';
  assert.deepEqual(readScenes(log), [2.04, 2.3, 6]);
  assert.deepEqual(sceneRanges(readScenes(log), 10), [{ from: 0, to: 2.04 }, { from: 2.04, to: 6 }, { from: 6, to: 0 }]);
  assert.ok(sceneThreshold(100) < sceneThreshold(1));
});

test('playback: plays itself, is repackaged, or converted', () => {
  const can = (type) => /avc1|vp8|vp09|av01/.test(type);
  const facts = (vcodec, acodec) => ({ hasVideo: Boolean(vcodec), hasAudio: Boolean(acodec), vcodec, acodec });
  assert.equal(playPlan(facts('h264', 'aac'), 'a.mp4', can), 'direct');
  assert.equal(playPlan(facts('h264', 'ac3'), 'a.mkv', can), 'remux');
  assert.equal(playPlan(facts('mpeg2video', 'mp2'), 'a.vob', can), 'convert');
  assert.equal(playPlan(facts('', 'pcm_s16le'), 'a.wav', can), 'direct');
  assert.ok(playArgs({ input: 'i', output: 'o', facts: facts('h264', 'ac3'), plan: 'remux' }).join(' ').includes('-c:v copy'));
});

test('playback: playlists go round, shuffle never repeats, M3U comes back, subtitles shift', () => {
  assert.equal(nextIndex(3, 2), null);
  assert.equal(nextIndex(3, 2, { repeat: 'all' }), 0);
  assert.equal(nextIndex(3, 0, { by: -1, repeat: 'all' }), 2);
  assert.equal(nextIndex(3, 1, { repeat: 'one', by: 0 }), 1);
  for (let k = 0; k < 10; k += 1) assert.notEqual(nextIndex(4, 2, { shuffle: true, random: () => k / 10 }), 2);
  const items = [{ path: 'C:\\v\\가.mp4', name: '가', seconds: 12 }, { path: 'C:/v/sub/b.mkv', name: 'b', seconds: 0 }];
  assert.deepEqual(readM3u(toM3u(items)), items);
  assert.equal(readM3u('x/y.mp3', '/music/')[0].path, '/music/x/y.mp3');
  const cues = [{ start: 1, end: 2, text: 'a' }, { start: 3, end: 4, text: 'b' }];
  assert.deepEqual([cueAt(cues, 1.5), cueAt(cues, 2.5), cueAt(cues, 2.5, -1), cueAt(cues, 4)], ['a', '', 'b', '']);
  for (const [id, gains] of Object.entries(EQ_PRESETS)) assert.equal(gains.length, EQ_BANDS.length, id);
});

test('discs: the bit rate fits the disc, the arguments the standard', () => {
  assert.equal(dvdBitrate(1800), 8000);
  const twoHours = dvdBitrate(7200 * 1.5);
  assert.ok(((twoHours + 192) * 1000 * 7200 * 1.5) / 8 < DISC_BYTES.dvd5);
  const args = (o) => dvdArgs({ input: 'i', output: 'o', pal: true, wide: true, bitrate: 5000, ...o }).join(' ');
  assert.match(args({ source: { kind: 'video', hasVideo: true, hasAudio: true } }), /scale=720:576,setdar=16\/9.*-g 15/);
  assert.match(args({ source: { kind: 'image', hasVideo: true, hasAudio: false } }), /-loop 1 .*anullsrc/);
  assert.match(args({ source: { kind: 'audio', hasVideo: false, hasAudio: true } }), /color=black/);
  assert.deepEqual([speedText(600), speedText(5440, 'DVD-R'), speedText(8780, 'BD-R')], ['8x', '8x', '4x']);
});

test('burner: Blu-ray pictures, bit rates and streams', () => {
  assert.deepEqual([23.976, 24, 25, 30, 50, 60, 0].map((f) => bdPictureFor(f)), ['1080p23', '1080p24', '1080i25', '1080i29', '720p50', '720p59', '1080i29']);
  assert.equal(bdBitrate(3600), 25000);
  const long = bdBitrate(5 * 3600);
  assert.ok(((long + 448) * 1000 * 5 * 3600) / 8 < DISC_BYTES.bd25);
  const args = (o) => bdArgs({ input: 'i', output: 'o', picture: '1080i25', bitrate: 9000, source: { kind: 'video', hasVideo: true, hasAudio: true }, ...o }).join(' ');
  assert.match(args({}), /fps=25,scale=1920:1080.*fake-interlaced=1.*-ac 2 -b:a 448k.*-mpegts_m2ts_mode 1 o$/);
  assert.match(args({ picture: '720p59', surround: true }), /fps=60000\/1001,scale=1280:720.*-g 60.*-ac 6 -b:a 640k/);
  assert.doesNotMatch(args({ picture: '1080p24' }), /interlaced/);
  assert.match(args({ source: { kind: 'image', hasVideo: true, hasAudio: false } }), /-loop 1 .*anullsrc/);
  assert.match(bdMenuArgs({ input: 'p', music: 'm', output: 'o', picture: '1080p24', seconds: 20 }).join(' '), /-i m -t 20 .*afade=t=out:st=18.5/);
  assert.equal(Object.keys(BD_PICTURES).length, 6);
});

test('recorder: the screen input of each system', () => {
  const area = { x: -100, y: 20, width: 640, height: 360, crop: { x: 0.1, y: 0, w: 0.5, h: 0.5 } };
  assert.ok(grabInputArgs('windows', area, 30).args.join(' ').includes('gdigrab -framerate 30 -offset_x -100 -offset_y 20 -video_size 640x360'));
  assert.match(grabInputArgs('macos', area, 30).filter, /^crop=iw\*0\.5000/);
  assert.ok(grabInputArgs('linux', area, 30).args.includes(':0.0+0,20'));
});

test('crop boxes stay in the picture and in shape; clocks are read and written', () => {
  const start = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
  assert.deepEqual(dragCrop(start, '', 2, -2), { x: 0.6, y: 0, w: 0.4, h: 0.4 });
  for (const corner of ['nw', 'ne', 'sw', 'se']) for (const ratio of [0, 1, 2]) for (const by of [-0.9, -0.1, 0.3, 0.9]) {
    const c = dragCrop(start, corner, by, by, ratio);
    assert.ok(c.x > -1e-9 && c.y > -1e-9 && c.x + c.w < 1 + 1e-9 && c.y + c.h < 1 + 1e-9, `${corner} ${ratio} ${by}`);
    if (ratio) near(c.w / c.h, ratio);
  }
  assert.deepEqual(['1:15.4', '75', '0:01:15', '1:2:3:4', 'x', ''].map(parseClock), [75.4, 75, 75, null, null, null]);
  assert.deepEqual([clock(75.4), clock(75.4, true), clock(3725)], ['1:15', '1:15.4', '1:02:05']);
});

test('collages: every layout covers the sheet once; pictures fill their cells', () => {
  for (const [count, list] of Object.entries(LAYOUTS)) for (const cells of list) {
    assert.equal(cells.length, Number(count));
    near(cells.reduce((sum, [, , w, h]) => sum + w * h, 0), 1, 1e-9, `layout of ${count}`);
  }
  assert.equal(layoutsFor(40), LAYOUTS[9]);
  for (const c of placeCells(LAYOUTS[4][0], 1000, 800)) assert.ok(c.x >= 16 && c.x + c.w <= 984.01 && c.y + c.h <= 784.01);
  const part = coverPart({ width: 400, height: 100 }, { w: 50, h: 50 }, { dx: 1 });
  assert.deepEqual(part, { x: 300, y: 0, w: 100, h: 100 });
});

test('360°: the view turns and stays a rotation', () => {
  const m = turnMatrix({ yaw: 90 });
  [[6, 1], [7, 0], [8, 0]].forEach(([i, v]) => near(m[i], v));
  const n = turnMatrix({ yaw: 33, pitch: -20, roll: 75 });
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) near(n[i * 3] * n[j * 3] + n[i * 3 + 1] * n[j * 3 + 1] + n[i * 3 + 2] * n[j * 3 + 2], i === j ? 1 : 0);
});
