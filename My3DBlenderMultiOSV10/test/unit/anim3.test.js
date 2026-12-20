// Curves in detail against the reference: handles, smoothing, decimating, filtering, easing, groups, visual keying, baking.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { TRANSFORMS, autoHandles, curveGroup, evalCurve, evalFCurve, insertKey, newFModifier, setInterp, setNewCurveSmoothing, settleEnds } from '../../src/core/anim.js';
import { animRows } from '../../src/core/animchannels.js';
import { addObject, createDocument, setFrame } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { scriptModifier } from '../../src/core/fmodnames.js';
import { CURVES, EASE, VISUAL } from './anim3.data.js';

const DEG = 180 / Math.PI;
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} instead of ${b}`);
const INTERP = { L: 'LINEAR', B: 'BEZIER', C: 'CONSTANT' };
const HANDLE = { F: 'FREE', L: 'ALIGNED', V: 'VECTOR', a: 'AUTO_FREE', A: 'AUTO' };
const typed = (k, a, b) => Object.assign(k, { handleType: HANDLE[a] }, a === b ? {} : { typeL: HANDLE[a], typeR: HANDLE[b] });
const keyOf = ([f, v, kind, lx, ly, rx, ry]) => typed({ f, v, interp: INTERP[kind[0]], ...(kind[3] ? { sel: true } : {}), ...(lx === undefined ? {} : { hl: [lx, ly], hr: [rx, ry] }) }, kind[1], kind[2]);
const fresh = () => { const doc = createDocument(); doc.objects.length = 0; return doc; };
const empty = (doc, more = {}) => { const o = addObject(doc, { type: 'EMPTY', name: 'O', data: {}, ...more }); doc.activeId = o.id; doc.selected = [o.id]; return o; };
const scene = (c) => {
  const doc = fresh();
  const o = empty(doc);
  o.anim = { fcurves: { 'location.0': c.keys.map(keyOf) }, nla: [] };
  if (c.smooth) o.anim.meta = { 'location.0': { smooth: true } }; else autoHandles(o.anim.fcurves['location.0']);
  settleEnds(o.anim);
  return { doc, o };
};
const same = (c, o) => {
  const mine = o.anim.fcurves['location.0'];
  assert.deepEqual(mine.map((k) => Math.round(k.f * 1e3) / 1e3), c.want.map((k) => k[0]), c.name);
  const name = (t) => HANDLE[t];
  c.want.forEach(([f, v, types, lx, ly, rx, ry], i) => {
    const k = mine[i];
    near(k.v, v, 1.5e-3, `${c.name}, key at ${f}`);
    assert.deepEqual([k.typeL ?? k.handleType, k.typeR ?? k.handleType], [...types].map(name), `${c.name}, handles at ${f}`);
    if (i) { near(k.hl[0], lx, 0.02, `${c.name}, left at ${f}`); near(k.hl[1], ly, 0.02, `${c.name}, left at ${f}`); }
    if (i < mine.length - 1) { near(k.hr[0], rx, 0.02, `${c.name}, right at ${f}`); near(k.hr[1], ry, 0.02, `${c.name}, right at ${f}`); }
  });
  c.at.forEach((v, i) => near(evalFCurve(o.anim, 'location.0', i * 2), v, 5e-3, `${c.name} at ${i * 2}`));
};

describe('curves as in the reference', () => {
  const all = (head) => CURVES.filter((c) => c.name.startsWith(head));
  test('Decimate leaves the same keys with the same handles, by ratio and by error, for each run of selected keys', () => {
    for (const c of all('dec')) { const { doc, o } = scene(c); run({ doc }, c.op, c.props); same(c, o); }
    assert.equal(all('dec').length, 64);
  });
  test('Butterworth Smooth gives the same values at every rate, order, border and key spacing', () => {
    for (const c of [...all('bw'), ...all('bx')]) { const { doc, o } = scene(c); run({ doc }, c.op, c.props); same(c, o); }
  });
  test('smoothing works out the same handles beside every other kind of handle', () => {
    for (const c of [...all('smooth'), ...all('mix ')]) same(c, scene(c).o);
  });
  test('handles of mixed kinds settle the same without smoothing', () => { for (const c of all('mixplain')) same(c, scene(c).o); });
  test('the Noise modifier with its legacy noise gives the same curve in every blend mode', () => {
    for (const c of all('legacy')) {
      const { o } = scene(c);
      const { type, ...settings } = c.mod;
      const m = newFModifier(type);
      Object.assign(scriptModifier(m), settings);
      assert.equal(m.legacyNoise, true);
      o.anim.modifiers = { 'location.0': [m] };
      c.at.forEach((v, i) => near(evalFCurve(o.anim, 'location.0', i * 2), v, 2e-4, `${c.name} at ${i * 2}`));
    }
  });
  test('Back, Elastic and Bounce give the same curve with every easing, as keyed and with settings', () => {
    const [back, amplitude, period] = EASE.default;
    const key = setInterp({}, 'ELASTIC');
    near(key.amplitude, amplitude, 1e-6, 'amplitude of a new key');
    near(key.period, period, 1e-6, 'period of a new key');
    near(setInterp({}, 'BACK').back, back, 1e-6, 'back of a new key');
    for (const [name, want] of Object.entries(EASE)) {
      const m = /^(\w+) (AUTO|EASE_\w+) (.*)$/.exec(name);
      if (!m) continue;
      const set = m[3] === 'None' ? [back, amplitude, period] : m[3].match(/\d+/g).map(Number);
      const keys = autoHandles([{ f: 1, v: 1, interp: m[1], easing: m[2].replace('EASE_', ''), back: set[0], amplitude: set[1], period: set[2] }, { f: 21, v: 5, interp: 'BEZIER' }]);
      want.forEach((v, i) => near(evalCurve(keys, 1 + 2 * i), v, 2e-4, `${name} at ${1 + 2 * i}`));
    }
  });
  test('keys from before, without settings for their swing, keep their curve', () => {
    const keys = autoHandles([{ f: 0, v: 0, interp: 'ELASTIC', easing: 'OUT' }, { f: 10, v: 1 }]);
    near(evalCurve(keys, 1), 1 + 2 ** -1 * Math.sin(((0.1 - 0.075) * 2 * Math.PI) / 0.3), 1e-9, 'elastic');
  });
  test('samples become keys up to the one before the end', () => {
    const doc = fresh();
    const o = empty(doc);
    for (const [f, v] of [[1, 0], [20, 4]]) insertKey(o, 'location.0', f, v);
    [doc.frameStart, doc.frameEnd] = [1, 30];
    run({ doc }, 'graph.keys_to_samples');
    assert.equal(o.anim.samples['location.0'].values.length, 30);
    run({ doc }, 'graph.samples_to_keys');
    const keys = o.anim.fcurves['location.0'];
    assert.deepEqual([keys.length, keys[0].f, keys.at(-1).f, keys[3].interp, keys[3].sel], [29, 1, 29, 'LINEAR', true]);
  });
});

describe('new curves', () => {
  afterEach(() => setNewCurveSmoothing('NONE'));
  test('are smoothed when the preference says so; curves there already are left alone', () => {
    const doc = fresh();
    const o = empty(doc);
    insertKey(o, 'location.0', 1, 0);
    setNewCurveSmoothing('CONT_ACCEL');
    for (const p of ['location.0', 'location.1']) { insertKey(o, p, 1, 0); insertKey(o, p, 10, 5); insertKey(o, p, 14, 6); }
    assert.deepEqual([o.anim.meta['location.0']?.smooth, o.anim.meta['location.1']?.smooth], [undefined, true]);
    assert.notEqual(evalFCurve(o.anim, 'location.0', 5), evalFCurve(o.anim, 'location.1', 5));
    const k = o.anim.fcurves['location.1'][1];
    near(k.hl[0], 7, 1e-9, 'a third of the way');
    setNewCurveSmoothing('NONE');
    insertKey(o, 'location.2', 1, 0);
    assert.equal(o.anim.meta['location.2'], undefined);
  });
  test('of an object are in Object Transforms, other properties in no group, those of a bone in its own', () => {
    const doc = fresh();
    const o = empty(doc, { customProps: { heat: 1 } });
    for (const p of ['location.0', 'rotation.1', 'scale.2', 'hide', 'customProps.heat']) { insertKey(o, p, 1, 0); insertKey(o, p, 5, 1); }
    assert.deepEqual(['location.0', 'rotation.1', 'scale.2', 'quaternion.3', 'deltaLocation.0'].map((p) => curveGroup(o, p)), Array(5).fill(TRANSFORMS));
    assert.deepEqual(['hide', 'customProps.heat'].map((p) => curveGroup(o, p)), [null, null]);
    assert.equal(curveGroup({ bones: [{ name: 'Arm' }] }, 'bones.0.customProps.x'), 'Arm');
    assert.deepEqual(animRows(doc, {}).filter((r) => r.type === 'group').map((r) => [r.label, r.paths.length]), [[TRANSFORMS, 3]]);
    // A document that muted the group of one property before keeps that.
    o.anim.groups = { Location: { mute: true } };
    assert.equal(curveGroup(o, 'location.0'), 'Location');
  });
});

describe('keys of what is seen', () => {
  for (const [name, c] of Object.entries(VISUAL)) test(`a parented object keyed as seen gets its place in the world: ${name}`, () => {
    const doc = fresh();
    const parent = addObject(doc, { type: 'EMPTY', name: 'P', data: {}, location: [1, 2, 3], rotation: [0.3, 0.2, 0.5].map((x) => x * DEG), scale: c.ps });
    const quat = c.mode === 'QUATERNION';
    const o = empty(doc, { location: [0.5, -1, 2], rotation: quat ? [0, 0, 0] : c.own.map((x) => x * DEG), ...(quat ? { quaternion: c.own } : {}), scale: c.cs, parent: parent.id, rotationMode: c.mode });
    run({ doc }, 'anim.keyframe_insert_by_name', { type: 'BUILTIN_KSI_VisualLocRotScale' });
    for (const [path, i, v] of c.keys) {
      const mine = { location: 'location', rotation_euler: 'rotation', rotation_quaternion: 'quaternion', scale: 'scale' }[path];
      near(o.anim.fcurves[`${mine}.${i}`][0].v / (mine === 'rotation' ? DEG : 1), v, 2e-5, `${path} ${i}`);
    }
  });
  test('baked values of one\'s own ease between frames only when they are real numbers', () => {
    const doc = fresh();
    const o = empty(doc, { customProps: { real: 1.5, whole: 2, flag: true }, customPropsUI: { whole: { type: 'INT' } } });
    run({ doc }, 'nla.bake', { frame_start: 1, frame_end: 3, bake_types: ['OBJECT'], channel_types: ['LOCATION', 'PROPS'] });
    assert.deepEqual(['customProps.real', 'customProps.whole', 'customProps.flag', 'location.0'].map((p) => o.anim.fcurves[p][0].interp), ['BEZIER', 'LINEAR', 'CONSTANT', 'LINEAR']);
    assert.equal(curveGroup(o, 'customProps.real'), 'Action Bake');
    setFrame(doc, 2);
    near(o.customProps.real, 1.5, 1e-9, 'the value stays');
  });
});
