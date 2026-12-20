import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Euler, Quaternion } from 'three';
import { autoHandles, evalFCurve, insertKey, newFModifier, settleEnds } from '../../src/core/anim.js';
import { bonePoseMatrices, createBone, rollFromAxes } from '../../src/core/armature.js';
import { exportBVH, importBVH } from '../../src/core/bvhmotion.js';
import { addObject, createDocument, deserialize, evaluatedArmature, serialize, setFrame } from '../../src/core/doc.js';
import { addStrip, addTrack, nlaTracks, syncStripEnd } from '../../src/core/nla.js';
import { stripOf } from '../../src/core/nlaops.js';
import { keyingSetScript } from '../../src/core/keying.js';
import { getOp, run } from '../../src/core/ops.js';
import { runPython } from '../../src/core/python.js';
import { smoothHandles } from '../../src/core/smoothcurve.js';
import { soundLoudness } from '../../src/core/soundcurve.js';
import { mixSpeakers, speakerVoices } from '../../src/core/speakersound.js';
import { BAKES, BVH, BVH_FILE, KEYING, KEYING_POSE, KEY_BASES, KEY_CASES, SMOOTH, STRIPS } from './anim2.data.js';

const DEG = 180 / Math.PI;
const near = (a, b, within, what = '') => assert.ok(Math.abs(a - b) <= within, `${what}: ${a}, want ${b}`);
const fresh = () => { const doc = createDocument(); doc.objects.length = 0; doc.markers = []; doc.frameStart = 1; doc.frameEnd = 10; return doc; };
const add = (doc, name, location = [0, 0, 0]) => { const o = addObject(doc, { type: 'EMPTY', name, data: {} }); o.location = [...location]; return o; };
const pick = (doc, o, ...more) => { doc.activeId = o.id; doc.selected = [o.id, ...more.map((x) => x.id)]; return o; };
const HANDLES = { AUTO: 'AUTO_FREE', AUTO_CLAMPED: 'AUTO' };
const pathIn = (name) => name.replace('rotation_euler', 'rotation');

// ── The curves of a thing as the reference names them, in its units.
const NAMES = { rotation: 'rotation_euler', deltaLocation: 'delta_location', deltaRotation: 'delta_rotation_euler', deltaScale: 'delta_scale' };
function named(target, bones = null) {
  const out = {};
  for (const [path, keys] of Object.entries(target.anim?.fcurves ?? {})) {
    const bone = path.match(/^bones\.(\d+)\.pose\.(\w+?)(?:\.(\d))?$/);
    const own = path.match(/^(\w+)(?:\.(\w+))?$/);
    const what = bone ? bone[2] : own[1];
    const turn = /otation$|Roll/.test(what) ? 1 / DEG : 1;
    const snake = NAMES[what] ?? (what.startsWith('bbone') ? `bbone_${what.slice(5).toLowerCase()}` : what);
    const name = bone ? `pose.bones["${bones[bone[1]].name}"].${snake}|${bone[3] ?? 0}` : what === 'customProps' ? `["${own[2]}"]|0` : `${snake}|${own[2] ?? 0}`;
    out[name] = keys.map((k) => [k.f, k.v * turn]);
  }
  return out;
}
function sameCurves(mine, want, within = 2e-5) {
  assert.deepEqual(Object.keys(mine).sort(), Object.keys(want).sort());
  for (const [name, keys] of Object.entries(want)) {
    assert.deepEqual(mine[name].map((k) => k[0]), keys.map((k) => k[0]), name);
    keys.forEach((k, i) => near(mine[name][i][1], k[1], within, `${name} at ${k[0]}`));
  }
}
function rig(doc) {
  const bones = [['A', [0, 0, 0], [0, 0, 1], null], ['B', [0, 0, 1], [0, 0.5, 2], 0], ['C', [0, 0.5, 2], [0.3, 1, 2.5], 1], ['Leg.L', [1, 0, 0], [1, 0, -1], null]]
    .map(([name, head, tail, parent]) => ({ ...createBone(name, head, tail, parent), rotationMode: 'XYZ', useRoll: true, ...(name === 'B' ? { connected: true } : {}), ...(['A', 'C'].includes(name) ? { sel: true } : {}) }));
  const o = pick(doc, addObject(doc, { type: 'ARMATURE', name: 'Rig', data: { bones } }));
  doc.mode = 'POSE';
  return o;
}
const smoothAll = (anim) => { anim.meta ??= {}; for (const path of Object.keys(anim.fcurves)) (anim.meta[path] ??= {}).smooth = true; settleEnds(anim); };

describe('keys against the reference', () => {
  const groups = new Map();
  for (const c of KEY_CASES) { const id = c[2][0]?.[0] ?? 'evaluation'; if (!groups.has(id)) groups.set(id, []); groups.get(id).push(c); }
  for (const [id, cases] of groups) test(`${id} gives the same keys and the same curve`, () => {
    for (const [name, base, ops, frame, cursor, marks, sheet, want, at] of cases) {
      const doc = fresh();
      const o = pick(doc, add(doc, 'O'));
      doc.markers = marks.map((m) => ({ name: 'M', ...m }));
      const unit = (p) => (/rotation/.test(p) ? DEG : 1);
      o.anim = { fcurves: {}, nla: [] };
      for (const [p, keys] of Object.entries(KEY_BASES[base])) o.anim.fcurves[pathIn(p)] = autoHandles(keys.map(([f, v, interp = 'LINEAR', sel, type = 'AUTO_CLAMPED', hl, hr]) => ({ f, v: v * unit(p), interp, easing: 'AUTO', handleType: HANDLES[type] ?? type, ...(sel ? { sel: true } : {}), ...(hl ? { hl: [hl[0], hl[1] * unit(p)], hr: [hr[0], hr[1] * unit(p)] } : {}) })));
      doc.frame = frame;
      doc.graphCursor = cursor;
      for (const [op, props = {}, when] of ops) { setFrame(doc, when?.frame ?? doc.frame); run({ doc }, op, { ...props, ...(op.startsWith('anim.channels') ? { area: sheet ? 'DOPESHEET' : 'GRAPH' } : {}) }); }
      assert.deepEqual(Object.keys(o.anim.fcurves).sort(), Object.keys(want).map(pathIn).sort(), name);
      for (const [p, keys] of Object.entries(want)) {
        const mine = o.anim.fcurves[pathIn(p)];
        assert.equal(mine.length, keys.length, `${name} ${p}`);
        keys.forEach((k, i) => { near(mine[i].f, k[0], 2e-3, `${name} ${p} frame`); near(mine[i].v / unit(p), k[1], 2e-3, `${name} ${p} value`); assert.equal(mine[i].interp, k[2], name); assert.equal(Number(Boolean(mine[i].sel)), k[3], `${name} ${p} selected at ${k[0]}`); });
        at[p].forEach((v, i) => near(evalFCurve(o.anim, pathIn(p), i * 2) / unit(p), v, 2e-3, `${name} ${p} at ${i * 2}`));
      }
    }
  });
  test('automatic smoothing gives the same handles, with clamped keys, free neighbours, straight ends and cycles', () => {
    for (const [name, c] of Object.entries(SMOOTH)) {
      const keys = c.keys.map(([f, v], i) => { const t = c.types[i] ?? 'AUTO_CLAMPED'; return { f, v, interp: c.interp[i] ?? 'BEZIER', handleType: HANDLES[t] ?? t, hl: c.h[i].slice(0, 2), hr: c.h[i].slice(2) }; });
      const ends = c.cyc ? 'CYCLIC' : c.ext;
      autoHandles(keys, ends, 1 / 3);
      smoothHandles(keys, ends);
      keys.forEach((k, i) => [...k.hl, ...k.hr].forEach((x, j) => near(x, c.h[i][j], 2e-4, `${name} key ${i}`)));
    }
  });
  test('a smoothed curve stays smooth after an operator, and is as before without it', () => {
    const doc = fresh();
    const o = pick(doc, add(doc, 'O'));
    for (const [f, v] of [[1, 0], [10, 5]]) insertKey(o, 'location.0', f, v);
    const plain = evalFCurve(o.anim, 'location.0', 4);
    smoothAll(o.anim);
    near(evalFCurve(o.anim, 'location.0', 4), 1.296296, 1e-5, 'smoothed');
    for (const k of o.anim.fcurves['location.0']) k.sel = true;
    run({ doc }, 'graph.keys_move', { frames: 10 });
    near(evalFCurve(o.anim, 'location.0', 14), 1.296296, 1e-5, 'after moving');
    delete o.anim.meta;
    autoHandles(o.anim.fcurves['location.0']);
    near(evalFCurve(o.anim, 'location.0', 14), plain, 1e-9, 'not smoothed');
  });
});

describe('strips against the reference', () => {
  const line = (keys) => autoHandles(keys.map(([f, v]) => ({ f, v, interp: 'LINEAR' })));
  const scene = () => {
    const doc = fresh();
    const o = pick(doc, add(doc, 'O'));
    doc.actions = [{ id: 'a', name: 'A', fcurves: { 'location.0': line([[1, 0], [11, 10]]), 'scale.0': line([[1, 1], [11, 2]]) } }, { id: 'b', name: 'B', fcurves: { 'location.0': line([[5, 3], [15, -3]]), 'location.1': line([[5, 1], [15, 2]]) } }];
    const strip = (name, start, n) => { o.anim ??= { fcurves: {} }; o.anim.nla ??= []; let track = nlaTracks(o.anim)[0]; if (!track) { track = addTrack(o.anim, null, 'T1'); track.sel = false; } const s = addStrip(o.anim, stripOf(doc.actions[n], null, start), track); s.name = name; return s; };
    return { doc, o, strip };
  };
  const two = (c) => { c.strip('A', 1, 0); c.strip('B', 20, 1); };
  const scaled = (c) => { const s = c.strip('A', 10, 0); s.scale = 2; syncStripEnd(s); };
  const playing = (c) => { c.o.anim = { fcurves: c.doc.actions[0].fcurves, action: 'a', nla: [] }; c.strip('B', 20, 1); };
  const CASES = { build: [two, []], push2: [playing, ['nla.action_pushdown']], dup: [two, ['nla.duplicate']], meta: [two, ['nla.meta_add']], metaback: [two, ['nla.meta_add', 'nla.meta_remove']], swap: [two, ['nla.swap']], split: [(c) => c.strip('A', 1, 0), ['nla.split'], 5], transition: [two, ['nla.transition_add']], apply_scale: [scaled, ['nla.apply_scale']], clear_scale: [scaled, ['nla.clear_scale']], 'action.stash': [playing, ['action.stash']] };
  for (const [name, [build, ops, frame = 10]] of Object.entries(CASES)) test(`${ops.join(', ') || 'strips as built'}: the same strips and the same motion`, () => {
    const c = scene();
    build(c);
    setFrame(c.doc, frame);
    for (const id of ops) run({ doc: c.doc }, id);
    const tracks = nlaTracks(c.o.anim).map((t) => c.o.anim.nla.filter((s) => s.track === t.id).sort((a, b) => a.start - b.start).map((s) => [s.type ?? 'CLIP', s.start, s.end]));
    const sorted = (list) => list.filter((t) => t.length).map((t) => JSON.stringify(t)).sort();
    assert.deepEqual(sorted(tracks), sorted(STRIPS[name].tracks.map((t) => t.map((s) => s.slice(1)))));
    STRIPS[name].vals.forEach((v, i) => { setFrame(c.doc, i * 3); near(c.o.location[0], v[0], 1e-3, `x at ${i * 3}`); near(c.o.location[1], v[1], 1e-3, `y at ${i * 3}`); near(c.o.scale[0], v[2], 1e-3, `size at ${i * 3}`); });
  });
  test('editing a strip in place writes into its action, and leaving puts the stack back', () => {
    const c = scene();
    c.strip('A', 21, 0);
    run({ doc: c.doc }, 'nla.tweakmode_enter');
    assert.ok(c.o.anim.tweak);
    setFrame(c.doc, 31);
    near(c.o.location[0], 10, 1e-6, 'the end of the strip');
    run({ doc: c.doc }, 'nla.tweakmode_exit');
    assert.ok(!c.o.anim.tweak);
    assert.equal(c.o.anim.nla.length, 1);
    assert.equal(Object.keys(c.o.anim.fcurves).length, 0);
  });
});

describe('baking, keying sets and slots against the reference', () => {
  for (const visual of [0, 1]) for (const clear of [0, 1]) test(`nla.bake of an object${visual ? ', as seen' : ''}${clear ? ', without its parent and constraints' : ''}`, () => {
    const doc = fresh();
    const p = add(doc, 'P', [1, 2, 3]);
    p.rotation = [0.1 * DEG, 0.2 * DEG, 0.3 * DEG];
    const o = add(doc, 'O');
    o.parent = p.id;
    [[1, [0, 0, 0]], [10, [5, 1, 0]]].forEach(([f, v]) => v.forEach((x, i) => insertKey(o, `location.${i}`, f, x)));
    smoothAll(o.anim);
    const t = add(doc, 'T', [3, 0, 1]);
    t.rotation = [0, 0, DEG];
    o.constraints = [{ type: 'COPY_ROTATION', target: t.id, influence: 1 }];
    pick(doc, o);
    run({ doc }, 'nla.bake', { frame_start: 1, frame_end: 10, step: 3, visual_keying: Boolean(visual), clear_constraints: Boolean(clear), clear_parents: Boolean(clear), bake_types: ['OBJECT'] });
    sameCurves(named(o), BAKES[`bakeobj${visual}${clear}`]);
    assert.equal(Boolean(o.parent), !clear);
    assert.equal(o.constraints.length, clear ? 0 : 1);
  });
  for (const visual of [0, 1]) test(`nla.bake of a pose${visual ? ', as seen' : ''}`, () => {
    const doc = fresh();
    const o = rig(doc);
    [[1, [0, 0, 0]], [10, [0.5, 0.2, 0.1]]].forEach(([f, v]) => v.forEach((x, i) => insertKey(o.data, `bones.0.pose.rotation.${i}`, f, x * DEG)));
    o.data.bones[2].constraints = [{ type: 'COPY_ROTATION', target: o.id, subtarget: 'Leg.L', influence: 1 }];
    run({ doc }, 'nla.bake', { frame_start: 1, frame_end: 10, step: 9, visual_keying: Boolean(visual), clear_constraints: Boolean(visual), bake_types: ['POSE'] });
    sameCurves(named(o.data, o.data.bones), BAKES[`bakepose${visual}`]);
  });
  test('every built-in keying set keys the same channels of an object', () => {
    // Keying as seen is compared without a parent: with one, what is written here is what keeps the object where it is.
    for (const [type, want] of Object.entries(KEYING)) {
      const doc = fresh();
      const o = add(doc, 'O', [1, 0, 0]);
      o.scale = [1, 2, 3];
      o.customProps = { cp: 3 };
      const t = add(doc, 'T', [7, 0, 0]);
      o.constraints = [{ type: 'COPY_LOCATION', target: t.id, influence: 1 }];
      pick(doc, o);
      setFrame(doc, 1);
      if (type === 'Available') { insertKey(o, 'location.1', 1, 0); setFrame(doc, 5); }
      run({ doc }, 'anim.keyframe_insert_by_name', { type });
      const expected = structuredClone(want);
      for (const k of Object.keys(expected)) if (/Visual/.test(type) && k === 'rotation_euler|2') expected[k][0][1] = 0;
      sameCurves(named(o), expected);
      if (type === 'Available') continue;
      run({ doc }, 'anim.keyframe_delete_by_name', { type });
      assert.equal(Object.keys(o.anim.fcurves).length, 0, `${type} deleted`);
    }
  });
  test('and of a pose: connected bones get no location, locked channels no key, bendy bones all their values', () => {
    for (const [type, want] of Object.entries(KEYING_POSE)) {
      const doc = fresh();
      const o = rig(doc);
      o.data.bones[1].lockRotation = [true, false, false];
      setFrame(doc, 1);
      run({ doc }, 'anim.keyframe_insert_by_name', { type });
      sameCurves(named(o.data, o.data.bones), want);
    }
  });
  test('bones keyed and baked in the rotation mode they have', () => {
    const doc = fresh();
    const o = rig(doc);
    o.data.bones[0].rotationMode = 'QUATERNION';
    o.data.bones[0].pose.quaternion = [Math.SQRT1_2, Math.SQRT1_2, 0, 0];
    setFrame(doc, 1);
    run({ doc }, 'anim.keyframe_insert_by_name', { type: 'Rotation' });
    assert.deepEqual(Object.keys(o.data.anim.fcurves).filter((p) => p.startsWith('bones.0')), [0, 1, 2, 3].map((i) => `bones.0.pose.quaternion.${i}`));
    run({ doc }, 'nla.bake', { frame_start: 1, frame_end: 3, step: 1, visual_keying: true, bake_types: ['POSE'] });
    near(o.data.anim.fcurves['bones.0.pose.quaternion.1'][2].v, Math.SQRT1_2, 1e-6, 'turned a quarter');
  });
  test('an own keying set: made, filled, used, written as a script', () => {
    const doc = fresh();
    const o = pick(doc, add(doc, 'O'));
    run({ doc }, 'anim.keying_set_add');
    run({ doc }, 'anim.keying_set_path_add');
    const set = doc.keyingSets[0];
    assert.equal(set.name, 'Keying Set');
    Object.assign(set.paths[0], { ref: `obj:${o.id}`, path: 'scale' });
    run({ doc }, 'anim.keyframe_insert_menu', { type: 'DEFAULT' });
    assert.deepEqual(Object.keys(o.anim.fcurves), ['scale.0', 'scale.1', 'scale.2']);
    run({ doc }, 'anim.keying_set_add');
    assert.deepEqual(doc.keyingSets.map((s) => s.name), ['Keying Set', 'Keying Set.001']);
    run({ doc }, 'anim.keying_set_remove');
    assert.equal(doc.keyingSets.length, 1);
    assert.equal(deserialize(serialize(doc)).keyingSets[0].paths[0].path, 'scale');
  });
  test('a keying set written as a script makes the same set again, bones and all', () => {
    const doc = fresh();
    const o = rig(doc);
    run({ doc }, 'anim.keying_set_add');
    const set = doc.keyingSets[0];
    set.needed = true;
    set.paths = [{ ref: `obj:${o.id}`, path: 'rotation', index: 2, whole: false, group: 'NAMED', groupName: 'Mine' }, { ref: `data:${o.id}`, path: 'bones.2.pose.scale', index: 0, whole: true, group: 'KEYINGSET', groupName: '' }];
    const r = runPython({ doc }, keyingSetScript(doc, set));
    assert.ok(r.ok, r.error);
    const again = doc.keyingSets[1];
    assert.deepEqual(again.paths, set.paths);
    assert.equal(again.needed, true);
  });
  test('scripts read and set handle types, handles and smoothing', () => {
    const doc = fresh();
    const o = pick(doc, add(doc, 'O'));
    for (const [f, v] of [[1, 0], [10, 5]]) insertKey(o, 'location.0', f, v);
    const r = runPython({ doc }, ['import bpy', 'fc = bpy.context.object.animation_data.action.fcurves[0]', 'print(fc.keyframe_points[0].handle_left_type, fc.auto_smoothing)', 'fc.auto_smoothing = "CONT_ACCEL"', 'print(round(fc.keyframe_points[1].handle_left[0], 3))', 'fc.keyframe_points[1].handle_left_type = "VECTOR"', 'fc.update()'].join('\n'));
    assert.ok(r.ok, r.error);
    assert.match(JSON.stringify(r), /AUTO_CLAMPED NONE/);
    assert.match(JSON.stringify(r), /7\.0/);
    assert.equal(o.anim.fcurves['location.0'][1].typeL, 'VECTOR');
  });
  test('merging animation into one action and separating its slots', () => {
    const doc = fresh();
    const [o, q] = [add(doc, 'O'), add(doc, 'Q')];
    pick(doc, o, q);
    [0, 1, 2].forEach((i) => { insertKey(o, `location.${i}`, 1, 0); insertKey(q, `scale.${i}`, 1, 1); });
    run({ doc }, 'anim.merge_animation');
    const played = (x) => doc.actions.find((a) => a.id === x.anim.action);
    assert.equal(played(o), played(q));
    assert.deepEqual(played(o).slots.map((s) => s.name), ['O', 'Q']);
    run({ doc }, 'anim.separate_slots');
    assert.deepEqual([played(o).name, played(q).name], ['OAction.001', 'QAction.001']);
    assert.deepEqual([o, q].map((x) => Object.keys(x.anim.fcurves)[0]), ['location.0', 'scale.0']);
  });
});

describe('motion capture files', () => {
  test('a BVH file gives the same bones and the same pose', () => {
    const doc = fresh();
    const [o] = importBVH(doc, BVH_FILE, 'own', {});
    BVH.bones.forEach(([name, head, tail], i) => { const b = o.data.bones[i]; assert.equal(b.name, name); for (let k = 0; k < 3; k++) { near(b.head[k], head[k], 1e-4, name); near(b.tail[k], tail[k], 1e-4, name); } });
    for (const [f, poses] of Object.entries(BVH.pose)) {
      setFrame(doc, Number(f));
      const at = bonePoseMatrices(evaluatedArmature(doc, o));
      o.data.bones.forEach((b, i) => poses[b.name].forEach((row, r) => row.forEach((v, c) => near(at[i].elements[c * 4 + r], v, 2e-4, `${b.name} at ${f}`))));
    }
  });
  test('the bones turn the way that was asked for', () => {
    for (const [rotateMode, want] of [['NATIVE', ['ZXY', 'ZXY', 'XYZ', 'YXZ', 'YXZ', 'ZXY']], ['QUATERNION', Array(6).fill('QUATERNION')], ['XYZ', Array(6).fill('XYZ')]]) {
      const doc = fresh();
      const [o] = importBVH(doc, BVH_FILE, 'own', { rotateMode });
      assert.deepEqual(o.data.bones.map((b) => b.rotationMode), want);
      for (const [f, poses] of Object.entries(BVH.pose)) {
        setFrame(doc, Number(f));
        const at = bonePoseMatrices(evaluatedArmature(doc, o));
        o.data.bones.forEach((b, i) => poses[b.name].forEach((row, r) => row.forEach((v, c) => near(at[i].elements[c * 4 + r], v, 2e-4, `${rotateMode} ${b.name} at ${f}`))));
      }
    }
  });
  test('writing one gives the same file', () => {
    const { bones: source, pose } = BVH.source;
    const doc = fresh();
    const bones = source.map(([name, head, tail, parent, connected, x]) => ({ ...createBone(name, head, tail, parent ? source.findIndex((b) => b[0] === parent) : null), useRoll: true, roll: rollFromAxes(head, tail, x), ...(connected ? { connected } : {}) }));
    const o = addObject(doc, { type: 'ARMATURE', name: 'Rig', data: { bones } });
    const numbers = (text, row) => text.slice(text.indexOf('MOTION')).split('\n')[3 + row].trim().split(/\s+/).map(Number);
    const head = (text) => text.slice(0, text.indexOf('MOTION')).replace(/-0\.000000/g, '0.000000');
    for (const f of [1, 3, 6, 9]) {
      for (const b of bones) { const [location, r] = pose[`${f}b`][b.name]; const e = new Euler().setFromQuaternion(new Quaternion().setFromEuler(new Euler(...r, 'ZYX')), 'XYZ'); b.pose.location = [...location]; b.pose.rotation = [e.x * DEG, e.y * DEG, e.z * DEG]; }
      const text = exportBVH(doc, o, { rotateMode: 'ZYX', scale: 2, frameStart: f, frameEnd: f });
      assert.equal(head(text), head(BVH.export));
      const want = numbers(BVH.export, f - 1);
      numbers(text, 0).forEach((v, i) => near(v, want[i], 1e-3, `frame ${f} column ${i}`));
    }
  });
});

describe('animation around the curves', () => {
  test('a built-in function modifier has the name the reference gives it, and old ones still work', () => {
    const doc = fresh();
    const o = pick(doc, add(doc, 'O'));
    insertKey(o, 'location.0', 1, 0);
    run({ doc }, 'graph.fmodifier_add', { type: 'FNGENERATOR', only_active: false });
    assert.equal(o.anim.modifiers['location.0'][0].type, 'FNGENERATOR');
    near(evalFCurve(o.anim, 'location.0', 2), Math.sin(2), 1e-6, 'sine');
    const m = newFModifier('FNGENERATOR');
    Object.assign(m, { fn: 'COS', amplitude: 2, valueOffset: 1 });
    o.anim.modifiers['location.0'] = [m];
    near(evalFCurve(o.anim, 'location.0', 3), 2 * Math.cos(3) + 1, 1e-6, 'cosine');
  });
  test('markers: several picked, moved, duplicated, joined to a camera, made to jump to', () => {
    const doc = fresh();
    const cam = pick(doc, addObject(doc, { type: 'CAMERA', name: 'Cam' }));
    const ctx = { doc };
    for (const f of [5, 10]) { setFrame(doc, f); run(ctx, 'marker.add'); }
    run(ctx, 'marker.select_all', { action: 'SELECT' });
    run(ctx, 'marker.move', { frames: 3 });
    assert.deepEqual(doc.markers.map((m) => m.frame).sort((a, b) => a - b), [8, 13]);
    run(ctx, 'marker.duplicate', { frames: 10 });
    assert.deepEqual(doc.markers.map((m) => m.frame).sort((a, b) => a - b), [8, 13, 18, 23]);
    setFrame(doc, 8);
    run(ctx, 'marker.camera_bind');
    assert.ok(doc.markers.some((m) => m.camera === cam.id));
    run(ctx, 'marker.delete');
    assert.deepEqual(doc.markers.map((m) => m.frame).sort((a, b) => a - b).slice(0, 1), [8]);
  });
  test('a sound becomes a curve: loud while it plays, nothing in silence', () => {
    const rate = 8000;
    const channel = Float32Array.from({ length: rate }, (_, i) => (i > rate / 2 ? Math.sin((i * 2 * Math.PI * 440) / rate) * 0.5 : 0));
    const loud = soundLoudness({ rate, channels: [channel] }, 24, {});
    assert.equal(loud.length, 24);
    near(loud[4], 0, 1e-9, 'silence');
    assert.ok(loud[18] > 0.2, `loud: ${loud[18]}`);
    const filtered = soundLoudness({ rate, channels: [channel] }, 24, { low: 2000 });
    assert.ok(filtered[18] < loud[18] / 5, 'a filter keeps the tone out');
  });
  test('a speaker sounds through its strip only, half as loud at twice the distance and to its side', () => {
    const doc = fresh();
    doc.fps = 10;
    doc.activeCamera = addObject(doc, { type: 'CAMERA', name: 'Cam' }).id;
    const speaker = addObject(doc, { type: 'SPEAKER', name: 'Speaker' });
    doc.clips = [{ id: 's1', name: 'Tone', kind: 'sound', dataUrl: 'data:,' }];
    speaker.data = { ...speaker.data, sound: 's1', volume: 1, distanceReference: 1, attenuation: 1 };
    const track = addTrack((speaker.anim = { fcurves: {}, nla: [] }), null, 'Sound');
    speaker.anim.nla.push({ id: 'n1', type: 'SOUND', name: 'Sound', start: 5, end: 15, track: track.id });
    assert.equal(speakerVoices(doc).length, 1);
    const hear = (location) => {
      speaker.location = location;
      const mix = { rate: 100, channels: [new Float32Array(300), new Float32Array(300)] };
      return mixSpeakers(doc, new Map([['s1', { rate: 100, channels: [new Float32Array(400).fill(0.4)] }]]), 1, mix).channels.map((c) => [c[20], c[90], c[160]]);
    };
    const [left, right] = hear([0, 0, -1]);
    near(left[0], 0, 1e-9, 'before the strip');
    near(left[1], 0.4 * Math.SQRT1_2, 1e-5, 'in it');
    near(left[2], 0, 1e-9, 'after it');
    near(right[1], 0.4 * Math.SQRT1_2, 1e-5, 'both sides');
    near(hear([0, 0, -2])[0][1], 0.2 * Math.SQRT1_2, 1e-5, 'twice as far');
    const side = hear([1, 0, 0]);
    near(side[0][1], 0, 1e-5, 'nothing on the left');
    near(side[1][1], 0.4, 1e-5, 'all on the right');
    run({ doc: Object.assign(doc, { activeId: speaker.id, selected: [speaker.id] }) }, 'nla.select_all', { action: 'SELECT' });
    run({ doc }, 'nla.mute_toggle');
    assert.equal(speakerVoices(doc).length, 0, 'muted');
  });
  test('channels: groups, mute and filter are kept in the file', () => {
    const doc = fresh();
    const o = pick(doc, add(doc, 'O'));
    [0, 1, 2].forEach((i) => insertKey(o, `location.${i}`, 1, i));
    run({ doc }, 'anim.channels_select_all', { action: 'SELECT', area: 'DOPESHEET' });
    run({ doc }, 'anim.channels_group', { name: 'Mine', area: 'DOPESHEET' });
    assert.equal(o.anim.meta['location.1'].group, 'Mine');
    run({ doc }, 'anim.channels_setting_enable', { type: 'MUTE', area: 'DOPESHEET' });
    const back = deserialize(serialize(doc));
    assert.equal(back.objects[0].anim.meta['location.1'].mute, true);
  });
  test('every operator of the animation editors that the core offers is registered', () => {
    for (const id of ['action.bake_keys', 'action.clean', 'action.layer_next', 'anim.change_frame', 'anim.channels_bake', 'anim.driver_button_add', 'anim.keyframe_insert_button', 'anim.keying_set_path_add', 'anim.merge_animation', 'anim.previewrange_set', 'anim.slot_new_for_id', 'graph.blend_to_ease', 'graph.butterworth_smooth', 'graph.driver_variables_copy', 'graph.gaussian_smooth', 'graph.ghost_curves_create', 'graph.keys_to_samples', 'graph.sound_to_samples', 'marker.make_links_scene', 'nla.bake', 'nla.meta_add', 'nla.soundclip_add', 'nla.transition_add']) assert.ok(getOp(id), id);
  });
});
