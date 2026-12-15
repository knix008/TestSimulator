import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clipEnd, createProject, fitsTrack, parseProjectText, serializeProject, trackById } from '../../src/domain/project.js';
import { addCaptions, captionCues, cuesFromScript, formatTimestamp, parseCaptions, parseTimestamp, toSrt, toVtt } from '../../src/domain/captions.js';
import {
  ANIMATIONS, BACKGROUNDS, EFFECTS, FILTERS, LAYOUTS, MOTIONS, MUSIC, OVERLAYS, SHAPES, SOUNDS, STICKERS, TEXT_STYLES, TRANSITIONS,
} from '../../src/domain/presets.js';
import { buildSample, SAMPLE_MEDIA, SAMPLE_PREFIX, SAMPLE_PROJECTS } from '../../src/domain/samples.js';
import { buildTemplate, TEMPLATES } from '../../src/domain/templates.js';
import { CTRL_SHORTCUTS, PLAIN_SHORTCUTS } from '../../src/domain/shortcuts.js';

const ids = (list) => new Set(list.map((x) => (Array.isArray(x) ? x[0] : x.id)));
const unique = (name, list) => {
  const seen = new Set();
  for (const id of list.map((x) => (Array.isArray(x) ? x[0] : x.id))) {
    assert.ok(!seen.has(id), `${name}: duplicate id ${id}`);
    seen.add(id);
  }
};

test('preset ids are unique within each list and every preset has both names', () => {
  for (const [name, list] of Object.entries({ ANIMATIONS, BACKGROUNDS, EFFECTS, FILTERS, LAYOUTS, MOTIONS, MUSIC, OVERLAYS, SHAPES, SOUNDS, STICKERS, TEXT_STYLES, TRANSITIONS })) {
    unique(name, list);
    for (const item of list) if (!Array.isArray(item) && typeof item === 'object') assert.ok(item.ko && item.en, `${name}.${item.id}: a Korean and an English name`);
  }
});

const KNOWN = {
  transition: ids(TRANSITIONS), effect: new Set([...ids(EFFECTS), ...ids(FILTERS)]), sticker: ids(STICKERS), shape: ids(SHAPES),
  anim: new Set(['none', ...ids(ANIMATIONS)]), motion: new Set(['none', ...ids(MOTIONS)]),
};

/** Checks a built project: valid tracks, no overlaps, known presets, media present, and it saves and loads. */
function checkProject(label, p) {
  assert.ok(p.width > 0 && p.height > 0, `${label}: size`);
  const media = new Set(p.media.map((m) => m.id));
  for (const c of p.clips) {
    const where = `${label} clip ${c.id} (${c.type})`;
    const track = trackById(p, c.trackId);
    assert.ok(track, `${where}: track`);
    assert.ok(fitsTrack(c, track), `${where}: on a ${track.kind} track`);
    assert.ok(c.duration > 0 && c.start >= 0, `${where}: timing ${c.start}+${c.duration}`);
    if (c.mediaId) assert.ok(media.has(c.mediaId), `${where}: media ${c.mediaId}`);
    if (c.transition) assert.ok(KNOWN.transition.has(c.transition.kind), `${where}: transition ${c.transition.kind}`);
    for (const e of c.effects ?? []) assert.ok(KNOWN.effect.has(e.id), `${where}: effect ${e.id}`);
    if (c.sticker) assert.ok(KNOWN.sticker.has(c.sticker.kind), `${where}: sticker ${c.sticker.kind}`);
    if (c.shape) assert.ok(KNOWN.shape.has(c.shape.kind), `${where}: shape ${c.shape.kind}`);
    for (const key of ['animIn', 'animOut']) if (c[key]) assert.ok(KNOWN.anim.has(c[key]), `${where}: ${key} ${c[key]}`);
    if (c.motion) assert.ok(KNOWN.motion.has(c.motion), `${where}: motion ${c.motion}`);
  }
  for (const tr of p.tracks) {
    const clips = p.clips.filter((c) => c.trackId === tr.id).sort((a, b) => a.start - b.start);
    for (let i = 1; i < clips.length; i += 1) assert.ok(clips[i].start >= clipEnd(clips[i - 1]) - 1e-6, `${label}: overlap on track ${tr.name || tr.id}`);
  }
  const { project: back } = parseProjectText(serializeProject(p));
  assert.equal(back.clips.length, p.clips.length, `${label}: every clip survives save + open`);
}

test('every template builds into a valid project in both languages', () => {
  for (const [id] of TEMPLATES) {
    for (const language of ['ko', 'en']) {
      const p = buildTemplate(id, { language });
      assert.ok(p, `template ${id}`);
      checkProject(`template ${id}/${language}`, p);
    }
  }
});

test('every sample builds, uses only files of samples/media, and is valid', () => {
  const files = new Set(SAMPLE_MEDIA.map((m) => m[0]));
  for (const sample of SAMPLE_PROJECTS) {
    for (const language of ['ko', 'en']) {
      const p = buildSample(sample.id, { language });
      checkProject(`sample ${sample.id}/${language}`, p);
      assert.ok(p.clips.length > 0, `sample ${sample.id}: not empty`);
      for (const m of p.media) if (m.path?.startsWith(SAMPLE_PREFIX)) assert.ok(files.has(m.path.slice(SAMPLE_PREFIX.length)), `sample ${sample.id}: file ${m.path}`);
    }
  }
});

test('SRT and VTT parse, keep line breaks and round-trip', () => {
  const srt = '1\r\n00:00:01,000 --> 00:00:02,500\r\nHello\r\nworld\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\n<i>A &amp; B</i>\r\n';
  const cues = parseCaptions(srt);
  assert.deepEqual(cues, [{ start: 1, end: 2.5, text: 'Hello\nworld' }, { start: 3, end: 4, text: 'A & B' }]);
  assert.deepEqual(parseCaptions(toSrt(cues)), cues);
  assert.deepEqual(parseCaptions(toVtt(cues)), cues);
  assert.ok(toVtt(cues).startsWith('WEBVTT'));
  assert.equal(formatTimestamp(3723.456), '01:02:03,456');
  assert.equal(parseTimestamp('02:03.5'), 123.5);
  assert.deepEqual(parseCaptions('1\n00:00:05,000 --> 00:00:04,000\nbackwards\n'), [], 'a cue that ends before it starts is skipped');
});

test('captions become clips on a new front track and read back as cues', () => {
  const p = createProject();
  const track = addCaptions(p, [{ start: 1, end: 2, text: 'One' }, { start: 2, end: 3.5, text: 'Two' }], { offset: 0.5 });
  assert.equal(p.tracks[0], track, 'the caption track is in front');
  assert.deepEqual(captionCues(p).map(({ start, end, text }) => [start, end, text]), [[1.5, 2.5, 'One'], [2.5, 4, 'Two']]);
});

test('a script is cut into cues that fill the span in order', () => {
  const cues = cuesFromScript('First sentence here. Second one is a little longer than the first! Third?', 10, 20, { words: 5 });
  assert.ok(cues.length >= 3);
  assert.equal(cues[0].start, 10);
  assert.ok(Math.abs(cues.at(-1).end - 20) < 1e-6);
  for (let i = 1; i < cues.length; i += 1) assert.ok(Math.abs(cues[i].start - cues[i - 1].end) < 1e-6);
  assert.deepEqual(cuesFromScript('', 0, 5), []);
});

test('no two shortcuts share a key', () => {
  const seen = new Set();
  for (const [key, shift, command] of CTRL_SHORTCUTS) {
    const id = `ctrl+${shift ? 'shift+' : ''}${key}`;
    assert.ok(!seen.has(id), `${id} → ${command} is taken`);
    seen.add(id);
  }
  for (const [key, shift, command] of PLAIN_SHORTCUTS) {
    const id = `${shift ? 'shift+' : ''}${key}`;
    assert.ok(!seen.has(id), `${id} → ${command} is taken`);
    seen.add(id);
  }
});
