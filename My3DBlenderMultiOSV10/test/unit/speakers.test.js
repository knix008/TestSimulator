// Speakers and the listening camera, standing and moving, against levels and pitches measured in the reference (a 440 Hz tone, 24 frames a second).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { insertKey } from '../../src/core/anim.js';
import { addSlot, assignSlot, newAction } from '../../src/core/animlink.js';
import { addObject, createDocument, deserialize, serialize, setFrame } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { runPython } from '../../src/core/python.js';
import { newScene, switchScene } from '../../src/core/scenes.js';
import { atSceneVolume, mixSpeakers, sceneAudio, speakersKey } from '../../src/core/speakersound.js';
import { SPEAKERS } from '../../src/core/stripsound.js';

const RATE = 48000;
const DEG = 180 / Math.PI;
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} instead of ${b}`);
const tone = Float32Array.from({ length: RATE * 3 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / RATE));
const sounds = new Map([['s', { rate: RATE, channels: [tone] }]]);

function stage({ at = [0, 0, -5], camera = [0, 0, 0], turned = [0, 0, 0], data = {}, audio = {}, rot = [0, 0, 0], moves = {} } = {}) {
  const doc = createDocument();
  doc.objects.length = 0;
  Object.assign(doc, { fps: 24, frameEnd: 48, clips: [{ id: 's', name: 'Tone', kind: 'SOUND', dataUrl: 'data:,' }] });
  Object.assign(doc.audio, audio);
  const cam = addObject(doc, { type: 'CAMERA', name: 'C', location: camera, rotation: turned.map((x) => x * DEG) });
  doc.activeCamera = cam.id;
  const speaker = addObject(doc, { type: 'SPEAKER', name: 'S', location: at, rotation: rot.map((x) => x * DEG) });
  speaker.data = { sound: 's', volume: 1, volumeMin: 0, volumeMax: 1, pitch: 1, attenuation: 1, distanceReference: 1, ...data };
  for (const [who, [axis, keys]] of Object.entries(moves)) for (const [f, v] of keys) { const o = { speaker, cam }[who]; insertKey(o, `location.${axis}`, f, v); for (const k of o.anim.fcurves[`location.${axis}`]) k.interp = 'LINEAR'; }
  return { doc, speaker, cam };
}
const mixOf = (doc, { layout = 'STEREO', first = 1, seconds = 2 } = {}) => mixSpeakers(doc, sounds, first, { rate: RATE, channels: SPEAKERS[layout].map(() => new Float32Array(RATE * seconds)) }, layout).channels;
/** The height of the wave around a second, and how often it swings. */
const level = (c, second) => { const i = Math.round(second * RATE); let sum = 0; for (let k = i - 600; k < i + 600; k++) sum += c[k] * c[k]; return Math.sqrt(sum / 600); };
const pitch = (c, second) => { const z = []; for (let i = Math.round((second - 0.05) * RATE); i < (second + 0.05) * RATE; i++) if (c[i] <= 0 && c[i + 1] > 0) z.push(i + c[i] / (c[i] - c[i + 1])); return (RATE * (z.length - 1)) / (z.at(-1) - z[0]); };

describe('speakers that stand still', () => {
  const STEREO = {
    'to the right': [{ at: [5, 0, 0] }, 0, 0.2], 'in front': [{}, 0.1414, 0.1414], 'behind': [{ at: [0, 0, 5] }, 0.1414, 0.1414], 'ahead to the right': [{ at: [3, 0, -4] }, 0.0894, 0.1789],
    'above to the right': [{ at: [3, 4, 0] }, 0, 0.2], 'closer than the reference distance': [{ at: [0.2, 0, 0] }, 0, 1], 'beside a turned camera': [{ at: [3, 0, -4], turned: [0.3, 0.5, 0.2] }, 0.0384, 0.1963],
    'half inside its cones': [{ at: [0, 0, -2], rot: [2.2, 0, 0], data: { coneAngleInner: 60, coneAngleOuter: 180, coneVolumeOuter: 0.2 } }, 0.2407, 0.2407],
    'limited above': [{ at: [0, 0, -2], data: { volume: 0.6, volumeMax: 0.4 } }, 0.1697, 0.1697], 'limited below': [{ at: [0, 0, -20], data: { volume: 0.6, volumeMin: 0.3 } }, 0.1273, 0.1273],
  };
  for (const [name, [set, left, right]] of Object.entries(STEREO)) test(`a speaker ${name} is as loud on both sides as in the reference`, () => {
    const [l, r] = mixOf(stage(set).doc);
    near(level(l, 0.5), left, 2e-4, 'left');
    near(level(r, 0.5), right, 2e-4, 'right');
  });
  // 5, 1 and 30 away with attenuation 0.5, reference distance 2 and greatest distance 20.
  const MODELS = { NONE: [0.7071, 0.7071, 0.7071], INVERSE: [0.4041, 0.7071, 0.0884], INVERSE_CLAMPED: [0.4041, 0.7071, 0.1286], LINEAR: [0.6482, 0.7071, 0.1571], LINEAR_CLAMPED: [0.6482, 0.7071, 0.3536], EXPONENT: [0.4472, 0.7071, 0.1826], EXPONENT_CLAMPED: [0.4472, 0.7071, 0.2236] };
  for (const [model, want] of Object.entries(MODELS)) test(`distance model ${model} fades like the reference`, () => {
    [5, 1, 30].forEach((far, i) => near(level(mixOf(stage({ at: [0, 0, -far], audio: { model }, data: { attenuation: 0.5, distanceReference: 2, distanceMax: 20 } }).doc)[0], 0.5), want[i], 2e-4, `${far} away`));
  });
  test('each channel of a 5.1 mix gets its share', () => {
    const want = { '5,0,0': [0, 0.0765, 0, 0, 0, 0.1848], '0,0,-5': [0, 0, 0.2, 0, 0, 0], '0,0,5': [0, 0, 0, 0, 0.1414, 0.1414], '3,0,-4': [0, 0.1982, 0, 0, 0, 0.0269], '-3,0,4': [0, 0, 0, 0, 0.1863, 0.0726] };
    for (const [at, list] of Object.entries(want)) mixOf(stage({ at: at.split(',').map(Number) }).doc, { layout: 'SURROUND51' }).forEach((c, i) => near(level(c, 0.5), list[i], 2e-4, `${at} channel ${i}`));
    near(level(mixOf(stage({ at: [5, 0, 0] }).doc, { layout: 'MONO' })[0], 0.5), 0.2, 2e-4, 'mono');
  });
});

describe('speakers and cameras that move', () => {
  const come = [2, [[1, -60], [49, -10]]];
  const HIGHER = {
    'a speaker coming at 25 m/s': [{ at: [0, 0, -60], moves: { speaker: come } }, 474.56], 'a camera going there at 25 m/s': [{ at: [0, 0, -60], moves: { cam: [2, [[1, 0], [49, -50]]] } }, 472.04],
    'both': [{ at: [0, 0, -60], moves: { speaker: [2, [[1, -60], [49, -30]]], cam: [2, [[1, 0], [49, -20]]] } }, 473.51],
    'a Doppler factor of 2': [{ at: [0, 0, -60], moves: { speaker: come }, audio: { doppler: 2 } }, 515.01], 'no Doppler': [{ at: [0, 0, -60], moves: { speaker: come }, audio: { doppler: 0 } }, 440],
    'sound at 100 m/s': [{ at: [0, 0, -60], moves: { speaker: come }, audio: { speed: 100 } }, 586.67],
  };
  for (const [name, [set, want]] of Object.entries(HIGHER)) test(`the pitch of ${name} is the reference's`, () => { const [l] = mixOf(stage(set).doc); for (const s of [0.5, 1, 1.5]) near(pitch(l, s), want, 0.05, `after ${s} s`); });

  test('a speaker going past the camera crosses from left to right, loudest in the middle and lower behind', () => {
    const [l, r] = mixOf(stage({ at: [-40, 0, -3], moves: { speaker: [0, [[1, -40], [49, 40]]] } }).doc);
    assert.ok(level(l, 0.5) > 10 * level(r, 0.5), 'left first');
    assert.ok(level(r, 1.5) > 10 * level(l, 1.5), 'then right');
    assert.ok(level(l, 1) + level(r, 1) > 5 * (level(l, 0.5) + level(r, 1.5)) / 2, 'loudest in the middle');
    near(pitch(l, 0.5), 497.4, 0.5, 'coming');
    near(pitch(r, 1.5), 394.6, 0.5, 'going');
  });
  test('a speaker hears of its parent, and a cut to another camera is heard at once', () => {
    const { doc, speaker } = stage({ at: [0, 0, -5] });
    const parent = addObject(doc, { type: 'EMPTY', name: 'P', data: {}, location: [0, 0, 0] });
    speaker.parent = parent.id;
    insertKey(parent, 'location.2', 1, 0);
    insertKey(parent, 'location.2', 48, -45);
    const [l] = mixOf(doc);
    near(level(l, 0.02), 0.1414, 3e-3, 'near');
    near(level(l, 1.98), 0.7071 / 50, 1e-3, 'far');
    const cut = stage({ at: [5, 0, 0] });
    const other = addObject(cut.doc, { type: 'CAMERA', name: 'B', location: [10, 0, 0] });
    cut.doc.markers = [{ id: 'a', frame: 1, name: 'A', camera: cut.cam.id }, { id: 'b', frame: 25, name: 'B', camera: other.id }];
    const [left, right] = mixOf(cut.doc);
    near(level(right, 0.9), 0.2, 2e-3, 'on the right');
    near(level(left, 1.1), 0.2, 2e-3, 'then on the left');
  });
  test('a mix from the middle goes on where the whole one is, and leaves the scene at its frame', () => {
    const { doc, speaker } = stage({ at: [-40, 0, -3], moves: { speaker: [0, [[1, -40], [49, 40]]] } });
    setFrame(doc, 7);
    const was = [...speaker.location];
    const whole = mixOf(doc);
    const rest = mixOf(doc, { first: 25, seconds: 1 });
    for (const c of [0, 1]) for (const s of [0.1, 0.5, 0.9]) near(level(rest[c], s), level(whole[c], s + 1), 1e-4, `channel ${c} after ${s} s`);
    let worst = 0;
    for (let i = 0; i < RATE * 0.9; i++) worst = Math.max(worst, Math.abs(rest[0][i] - whole[0][i + RATE]));
    assert.ok(worst < 0.01, `the same samples: ${worst}`);
    assert.equal(doc.frame, 7);
    assert.deepEqual(speaker.location, was);
  });
  test('animated volume and pitch of a speaker, and the volume of the scene', () => {
    const { doc, speaker } = stage();
    for (const [f, v] of [[1, 1], [49, 0]]) insertKey(speaker.data, 'volume', f, v);
    for (const k of speaker.data.anim.fcurves.volume) k.interp = 'LINEAR';
    const [l] = mixOf(doc);
    near(level(l, 1), 0.0707, 2e-3, 'half way down');
    doc.audio.volume = 0.5;
    near(level(atSceneVolume(doc, { rate: RATE, channels: [l] }, 1).channels[0], 1), 0.0354, 1e-3, 'the scene at half');
    delete speaker.data.anim;
    speaker.data.volume = 1;
    insertKey(doc, 'audio.volume', 1, 0);
    insertKey(doc, 'audio.volume', 49, 1);
    for (const k of doc.anim.fcurves['audio.volume']) k.interp = 'LINEAR';
    near(level(atSceneVolume(doc, { rate: RATE, channels: mixOf(doc) }, 1).channels[0], 1.5), 0.1414 * 0.75, 2e-3, 'fading in');
  });
  test('a player starts over when the way changes, not when the frame does', () => {
    const { doc, speaker } = stage({ at: [0, 0, -60], moves: { speaker: come } });
    const key = speakersKey(doc);
    setFrame(doc, 20);
    assert.equal(speakersKey(doc), key);
    speaker.anim.fcurves['location.2'][1].v = -20;
    assert.notEqual(speakersKey(doc), key);
    const still = stage();
    const before = speakersKey(still.doc);
    still.speaker.location[0] = 3;
    assert.notEqual(speakersKey(still.doc), before);
  });
});

describe('what a scene says of its sound', () => {
  test('it is kept in the file and by each scene, scripts read and set it, and old documents have the usual one', () => {
    const doc = createDocument();
    const r = runPython({ doc }, ['import bpy', 's = bpy.context.scene', 'print(s.audio_volume, s.audio_distance_model, s.audio_doppler_speed, s.audio_doppler_factor)', 's.audio_doppler_factor = 2', 's.audio_distance_model = "LINEAR"'].join('\n'));
    assert.ok(r.ok, r.error);
    assert.match(JSON.stringify(r), /INVERSE_CLAMPED 343\.3/);
    assert.deepEqual(deserialize(serialize(doc)).audio, { volume: 1, model: 'LINEAR', speed: 343.3, doppler: 2 });
    const first = doc.activeScene;
    newScene(doc, { name: 'Two' });
    doc.audio.doppler = 0;
    switchScene(doc, first);
    assert.equal(doc.audio.doppler, 2);
    const old = JSON.parse(serialize(doc));
    delete old.audio;
    assert.deepEqual(sceneAudio(deserialize(JSON.stringify(old))), { volume: 1, model: 'INVERSE_CLAMPED', speed: 343.3, doppler: 1 });
  });
});

describe('slots to an action of their own', () => {
  const setup = () => {
    const doc = createDocument();
    doc.objects.length = 0;
    const [a, b] = ['A', 'B'].map((name) => addObject(doc, { type: 'EMPTY', name, data: {} }));
    const action = newAction(doc, 'Act');
    for (const o of [a, b]) { assignSlot(doc, o, action, addSlot(action, o.name, 'OBJECT')); insertKey(o, 'location.0', 1, 0); }
    doc.activeId = a.id;
    doc.selected = [a.id];
    return { doc, a, b, names: () => Object.fromEntries(doc.actions.map((x) => [x.name, x.slots.map((s) => s.name)])) };
  };
  test('only the selected ones move; without one nothing happens', () => {
    const none = setup();
    const said = [];
    assert.equal(run({ doc: none.doc, report: (...x) => said.push(x) }, 'anim.slot_channels_move_to_new_action'), 'CANCELLED');
    assert.equal(said.length, 1);
    assert.deepEqual(none.names(), { Act: ['A', 'B'] });
    const other = setup();
    other.doc.actions[0].slots[1].sel = true;
    run({ doc: other.doc }, 'anim.slot_channels_move_to_new_action');
    assert.deepEqual(other.names(), { Act: ['A'], BAction: ['B'] });
    assert.equal(other.b.anim.action, other.doc.actions.find((x) => x.name === 'BAction').id);
    const both = setup();
    for (const s of both.doc.actions[0].slots) s.sel = true;
    run({ doc: both.doc }, 'anim.slot_channels_move_to_new_action');
    assert.deepEqual(both.names(), { Act: [], CombinedAction: ['A', 'B'] });
    const row = setup();
    row.a.anim.sel = true;
    run({ doc: row.doc }, 'anim.slot_channels_move_to_new_action');
    assert.deepEqual(row.names(), { Act: ['B'], AAction: ['A'] });
  });
});
