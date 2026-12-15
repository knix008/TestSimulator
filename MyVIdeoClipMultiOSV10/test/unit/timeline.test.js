import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clipById, clipEnd, createProject, FormatError, makeClip, normalizeProject, parseProjectText, projectDuration, serializeProject, sourceTime,
} from '../../src/domain/project.js';
import {
  addMarker, addMedia, addTrack, closeGaps, deleteClips, detachAudio, duplicateClips, frameAt, gapsOf, isFree, moveClips, pasteClips, placeClip,
  removeEmptyTracks, setSpeed, snap, snapPoints, splitAt, splitClip, transitionPartner, transitionSpan, trimClip,
} from '../../src/domain/timeline.js';
import { VideoDocument } from '../../src/domain/document.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} ${a} ≠ ${b}`);

/** A project with one 10 s video (with sound) and a 4 s picture. */
function sample() {
  const p = createProject({ name: 'Test', aspect: '16:9', fps: 30 });
  p.media.push({ id: 'mv', kind: 'video', name: 'a.mp4', path: '/a.mp4', duration: 10, width: 1280, height: 720, hasAudio: true });
  p.media.push({ id: 'mi', kind: 'image', name: 'b.png', path: '/b.png', duration: 5, width: 800, height: 600, hasAudio: false });
  const video = addMedia(p, p.media[0]);
  const image = addMedia(p, p.media[1], { imageSeconds: 4 });
  return { p, video, image };
}

const noOverlaps = (p) => {
  for (const tr of p.tracks) {
    const clips = p.clips.filter((c) => c.trackId === tr.id).sort((a, b) => a.start - b.start);
    for (let i = 1; i < clips.length; i += 1) assert.ok(clips[i].start >= clipEnd(clips[i - 1]) - 1e-6, `overlap on ${tr.id}: ${clips[i - 1].id} / ${clips[i].id}`);
  }
};

test('a new project has a size for its aspect ratio and one track of each kind', () => {
  const p = createProject({ aspect: '9:16', fps: 25 });
  assert.equal(p.width, 1080);
  assert.equal(p.height, 1920);
  assert.equal(p.fps, 25);
  assert.deepEqual(p.tracks.map((t) => t.kind).sort(), ['audio', 'visual']);
  assert.equal(projectDuration(p), 0);
});

test('media go one after another on their track', () => {
  const { p, video, image } = sample();
  assert.equal(video.start, 0);
  assert.equal(image.start, 10);
  assert.equal(video.trackId, image.trackId);
  assert.equal(projectDuration(p), 14);
  noOverlaps(p);
});

test('a clip placed over another goes to a free track', () => {
  const { p, video } = sample();
  const text = placeClip(p, makeClip('text', { duration: 3 }), { at: 2, trackId: video.trackId });
  assert.notEqual(text.trackId, video.trackId);
  assert.ok(isFree(p, video.trackId, 10.5, 11) === false);
  noOverlaps(p);
});

test('split keeps the source times continuous', () => {
  const { p, video } = sample();
  const right = splitClip(p, video.id, 4);
  near(video.duration, 4);
  near(video.out, 4);
  near(right.start, 4);
  near(right.in, 4);
  near(right.duration, 6);
  near(sourceTime(right, 5), 5);
  assert.equal(splitClip(p, video.id, 0.01), null, 'no split at the very edge');
  assert.equal(splitAt(p, 12).length, 1, 'splitAt splits what is under the time');
  noOverlaps(p);
});

test('split at double speed maps the source span', () => {
  const { p, video } = sample();
  setSpeed(p, video.id, 2);
  near(video.duration, 5);
  const right = splitClip(p, video.id, 2);
  near(video.out, 4);
  near(right.in, 4);
  near(right.out, 10);
  near(sourceTime(right, 3), 6);
  noOverlaps(p);
});

test('trimming a media clip stops at the source and at neighbours', () => {
  const { p, video, image } = sample();
  assert.ok(trimClip(p, video.id, 'start', 3));
  near(video.start, 3);
  near(video.in, 3);
  near(video.duration, 7);
  trimClip(p, video.id, 'start', -5);
  near(video.start, 0, 'cannot reach before the source start');
  trimClip(p, video.id, 'end', 20);
  near(clipEnd(video), 10, 'stops at the next clip / the source end');
  trimClip(p, image.id, 'end', 30);
  near(clipEnd(image), 30, 'a picture can be any length');
});

test('ripple trim moves the clips after it', () => {
  const { p, video, image } = sample();
  trimClip(p, video.id, 'end', 6, { ripple: true });
  near(image.start, 6);
});

test('move goes to a free track on a collision; locked tracks do not move', () => {
  const { p, video, image } = sample();
  moveClips(p, [image.id], -8);
  near(image.start, 2);
  assert.notEqual(image.trackId, video.trackId);
  noOverlaps(p);
  p.tracks.find((t) => t.id === video.trackId).locked = true;
  assert.equal(moveClips(p, [video.id], 3), false);
});

test('delete with ripple closes the gap; gaps can be closed later', () => {
  const { p, video, image } = sample();
  deleteClips(p, [video.id], { ripple: true });
  near(image.start, 0);
  image.start = 3;
  assert.deepEqual(gapsOf(p, image.trackId), [{ start: 0, end: 3 }]);
  assert.equal(closeGaps(p, image.trackId), 1);
  near(image.start, 0);
});

test('duplicate and paste keep links pairwise and avoid overlaps', () => {
  const { p, video } = sample();
  const audio = detachAudio(p, video.id);
  assert.ok(audio && video.muted && audio.linkId === video.linkId);
  const copies = duplicateClips(p, [video.id]);
  assert.equal(copies.length, 2, 'the linked sound comes along');
  assert.equal(copies[0].linkId, copies[1].linkId);
  assert.notEqual(copies[0].linkId, video.linkId);
  const pasted = pasteClips(p, [video, audio].map((c) => JSON.parse(JSON.stringify(c))), 30);
  near(pasted[0].start, 30);
  noOverlaps(p);
});

test('snapping picks the nearest point within the tolerance', () => {
  const { p } = sample();
  addMarker(p, 7.5);
  const points = snapPoints(p, { playhead: 3.2 });
  assert.ok(points.includes(7.5) && points.includes(3.2) && points.includes(10));
  assert.equal(snap(7.45, points, 0.1), 7.5);
  assert.equal(snap(6, points, 0.1), 6);
});

test('transitions blend from the clip that ends where they start', () => {
  const { p, video, image } = sample();
  image.transition = { kind: 'crossfade', duration: 1 };
  assert.equal(transitionPartner(p, image), video);
  const span = transitionSpan(video, image);
  near(span.from, 9.5);
  near(span.to, 10.5);
  const hit = frameAt(p, 10).find((f) => f.clip === image);
  near(hit.progress, 0.5);
  assert.equal(hit.partner, video);
});

test('frameAt lists the back-most track first; hidden tracks are left out', () => {
  const { p, video } = sample();
  const front = addTrack(p, 'visual', 0);
  const text = placeClip(p, makeClip('text', { duration: 2 }), { at: 1, trackId: front.id });
  assert.deepEqual(frameAt(p, 1.5).map((f) => f.clip.id), [video.id, text.id]);
  front.hidden = true;
  assert.deepEqual(frameAt(p, 1.5).map((f) => f.clip.id), [video.id]);
});

test('empty tracks go, but one of each kind stays', () => {
  const { p } = sample();
  addTrack(p, 'visual'); addTrack(p, 'audio'); addTrack(p, 'audio');
  removeEmptyTracks(p);
  assert.equal(p.tracks.filter((t) => t.kind === 'visual').length, 1);
  assert.equal(p.tracks.filter((t) => t.kind === 'audio').length, 1);
});

test('the file format round-trips and rejects other files', () => {
  const { p } = sample();
  addMarker(p, 2, 'Intro');
  const text = serializeProject(p);
  const { project: back, kind } = parseProjectText(text);
  assert.equal(kind, 'project');
  assert.deepEqual(back, normalizeProject(JSON.parse(JSON.stringify(p))));
  assert.equal(parseProjectText(serializeProject(p, { kind: 'template' })).kind, 'template');
  assert.throws(() => parseProjectText('{"format":"something-else"}'), FormatError);
  assert.throws(() => parseProjectText('not json'), FormatError);
});

test('normalize repairs missing fields and drops clips of unknown media', () => {
  const { p, video } = sample();
  const raw = JSON.parse(serializeProject(p));
  const c = raw.project.clips;
  delete c[0].transform;
  c.push({ ...c[0], id: 'ghost', mediaId: 'nope' });
  const { project: fixed } = parseProjectText(JSON.stringify(raw));
  assert.ok(clipById(fixed, video.id).transform, 'transform restored');
  assert.equal(clipById(fixed, 'ghost'), null);
});

test('the document undoes, redoes and knows when it is dirty', () => {
  const { p, video } = sample();
  const d = new VideoDocument(p);
  assert.equal(d.dirty, false);
  d.apply('split', (proj) => splitClip(proj, video.id, 5));
  assert.equal(d.project.clips.length, 3);
  assert.ok(d.dirty);
  d.undo();
  assert.equal(d.project.clips.length, 2);
  assert.equal(d.dirty, false);
  d.redo();
  assert.equal(d.project.clips.length, 3);
  // A live change is one step.
  d.begin('move');
  for (let i = 0; i < 5; i += 1) { d.project.clips[0].start += 1; d.touch(); }
  assert.ok(d.commit());
  d.undo();
  assert.equal(d.project.clips[0].start, 0);
});
