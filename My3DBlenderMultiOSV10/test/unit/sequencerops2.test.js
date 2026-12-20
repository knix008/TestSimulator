import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultScene, createDocument } from '../../src/core/doc.js';
import { getOp, run } from '../../src/core/ops.js';
import { newStrip, stripEnd } from '../../src/core/sequencer.js';
import { equalize } from '../../src/core/stripsound.js';
import { ADDING, EQUALIZER, OVERLAPS, PITCHES, RETIMING, TEXT, TYPING } from './sequencerops2.data.js';

const seqWith = (doc, ...strips) => { doc.sequence = { strips, channels: 12, lanes: {} }; return { doc }; };
const close = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not ${b}`);

describe('sequencer operators: writing, retiming, adding and modifiers', () => {
  test('writing in a text goes where Blender goes: lines, words, marked letters, line breaks', () => {
    const wrong = [];
    for (const [ahead, steps, want] of TYPING) {
      const s = newStrip('TEXT', { name: 't', start: 1, length: 50, text: TEXT, size: 40, sel: true });
      const ctx = seqWith(createDocument(), s);
      ctx.doc.sequence.active = s.id;
      ctx.doc.frame = 5;
      const go = (id, p) => run(ctx, `sequencer.text_${id}`, p);
      go('edit_mode_toggle');
      go('cursor_move', { type: 'TEXT_BEGIN' });
      for (let i = 0; i < ahead; i++) go('cursor_move', { type: 'NEXT_CHARACTER' });
      for (const [id, p] of steps) go(id, p);
      go('insert', { string: '#' });
      go('edit_mode_toggle');
      // The caret goes down to the nearest letter, which hangs on how wide the letters of the font are: one letter more or less.
      const near = steps.at(-1)[1].type === 'NEXT_LINE' && Math.abs(s.text.indexOf('#') - want.indexOf('#')) <= 1 && Math.abs(s.text.length - want.length) <= 1;
      if (s.text !== want && !near) wrong.push([ahead, steps, s.text, want]);
    }
    assert.deepEqual(wrong, []);
  });
  test('cut, copy and paste in a text; a cursor place past the end is the end', () => {
    const s = newStrip('TEXT', { text: 'abc', start: 1, length: 9, sel: true });
    const ctx = seqWith(createDocument(), s);
    ctx.doc.sequence.active = s.id;
    const go = (id, p) => run(ctx, `sequencer.text_${id}`, p);
    assert.equal(getOp('sequencer.text_insert').poll(ctx), false);
    go('edit_mode_toggle'); go('cursor_set', { position: 1 }); go('cursor_set', { position: 99, select_text: true });
    go('edit_cut'); assert.equal(s.text, 'a');
    go('edit_paste'); go('edit_paste'); assert.equal(s.text, 'abcbc');
    assert.equal(go('edit_copy'), 'CANCELLED');
    go('edit_mode_toggle');
  });
  test('retiming operators put keys where Blender puts them; showing keys makes the first two', () => {
    for (const [id, props, end, keys] of RETIMING) {
      for (const name of [id, { freeze_frame_add: 'add_freeze_frame_slide', transition_add: 'add_transition_slide' }[id]].filter(Boolean)) {
        const s = newStrip('IMAGE', { start: 1, length: 100, total: 100, sel: true });
        const ctx = seqWith(createDocument(), s);
        run(ctx, 'sequencer.retiming_key_add', { timeline_frame: 41 });
        run(ctx, `sequencer.retiming_${name}`, props);
        assert.deepEqual([stripEnd(s), (s.retime ?? []).map((k) => [k.f, k.c, ...(k.ease ? [k.ease] : [])])], [end, keys], name);
      }
    }
    const s = newStrip('IMAGE', { start: 1, length: 100, total: 100, sel: true });
    const ctx = seqWith(createDocument(), s);
    run(ctx, 'sequencer.retiming_show'); assert.deepEqual([s.showRetime, s.retime.map((k) => k.f)], [true, [0, 99]]);
    run(ctx, 'sequencer.retiming_show'); assert.equal(s.showRetime, false);
  });
  test('a new strip goes where Blender puts it: past others, locked channels, overlapping when asked', () => {
    const wrong = [];
    for (const [id, props, locked, want] of ADDING) {
      const ctx = seqWith(createDefaultScene(), ...[['A', 1, 1, 21], ['B', 1, 41, 61], ['C', 2, 11, 31], ['D', 4, 1, 101]].map(([name, channel, start, end]) => newStrip('COLOR', { name, channel, start, length: end - start, sel: name === 'A' })));
      const { sequence } = ctx.doc;
      for (const c of locked) sequence.lanes[c] = { lock: true };
      ctx.doc.frame = 15;
      run(ctx, `sequencer.${id}`, props);
      const got = sequence.strips.map((s) => `${s.type} ${s.channel} ${s.start} ${stripEnd(s)} ${s.sel ? 's' : ''}`).sort().join('|');
      if (got !== want) wrong.push([id, props, got, want]);
    }
    assert.deepEqual(wrong, []);
  });
  test('a new strip may push others aside, cut them or move them on, by the choice of the editor', () => {
    const wrong = [];
    for (const [mode, there, start, end, want] of OVERLAPS) {
      const ctx = { ...seqWith(createDocument(), ...there.map(([channel, from, to]) => newStrip('COLOR', { channel, start: from, length: to - from }))), overlapMode: () => mode };
      run(ctx, 'sequencer.strip_add', { type: 'COLOR', frame_start: start, length: end - start, channel: 1, overlap_shuffle_override: true });
      const got = ctx.doc.sequence.strips.map((s) => [s.channel, s.start, stripEnd(s), Boolean(s.sel)]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push([mode, there, start, end, got, want]);
    }
    assert.deepEqual(wrong, []);
  });
  test('a strip with a new scene: empty, with its settings, or with its objects; and changed for another scene', () => {
    const ctx = seqWith(createDefaultScene());
    const { doc } = ctx;
    const { sequence } = doc;
    Object.assign(doc, { frameEnd: 80 });
    doc.render.width = 640;
    const objects = doc.objects.length;
    const made = {};
    for (const type of ['NEW', 'EMPTY', 'FULL_COPY']) {
      run(ctx, 'sequencer.scene_strip_add_new', { type, frame_start: 1 });
      const s = sequence.strips.at(-1);
      const { state } = doc.scenes.find((x) => x.id === s.scene);
      made[type] = [state.objects.length, state.render.width, s.length];
    }
    assert.deepEqual(made, { NEW: [0, 1920, 250], EMPTY: [0, 640, 80], FULL_COPY: [objects, 640, 80] });
    assert.deepEqual([doc.objects.length, sequence.strips.length, doc.sequence === sequence], [objects, 3, true]);
    const s = sequence.strips[0];
    for (const x of sequence.strips) x.sel = x === s;
    sequence.active = s.id;
    run(ctx, 'sequencer.change_scene', { scene: sequence.strips[1].scene });
    assert.deepEqual([s.scene, s.length], [sequence.strips[1].scene, 80]);
  });
  test('removing a strip with its data takes what nothing else shows; a copy is moved along by frames and channels', () => {
    const doc = createDocument();
    doc.images.push({ id: 'a', name: 'a' }, { id: 'b', name: 'b' });
    const ctx = seqWith(doc, newStrip('IMAGE', { image: 'a', start: 1, length: 10, sel: true }), newStrip('IMAGE', { image: 'b', start: 21, length: 10, sel: true }), newStrip('IMAGE', { image: 'b', start: 41, length: 10 }));
    run(ctx, 'sequencer.duplicate_move', { frames: 60, channels: 2 });
    assert.deepEqual(doc.sequence.strips.map((s) => [s.image, s.channel, s.start, Boolean(s.sel)]), [['a', 1, 1, false], ['b', 1, 21, false], ['b', 1, 41, false], ['a', 3, 61, true], ['b', 3, 81, true]]);
    run(ctx, 'sequencer.delete', { delete_data: true });
    assert.deepEqual([doc.sequence.strips.length, doc.images.map((i) => i.id)], [3, ['a', 'b']]);
    doc.sequence.strips[0].sel = true;
    run(ctx, 'sequencer.delete', { delete_data: true });
    assert.deepEqual(doc.images.map((i) => i.id), ['b']);
  });
  test('strip modifiers by name or number: moved, removed, and the equalizer split in graphs', () => {
    const s = newStrip('SOUND', { clip: 'c', length: 10, total: 10, sel: true });
    const ctx = seqWith(createDocument(), s);
    ctx.doc.sequence.active = s.id;
    for (const name of ['A', 'B', 'C']) { run(ctx, 'sequencer.strip_modifier_add', { type: 'SOUND_EQUALIZER' }); s.modifiers.at(-1).name = name; }
    const names = () => s.modifiers.map((m) => m.name).join('');
    run(ctx, 'sequencer.strip_modifier_move', { name: 'C', direction: 'UP' }); assert.equal(names(), 'ACB');
    assert.equal(run(ctx, 'sequencer.strip_modifier_move', { name: 'A', direction: 'UP' }), 'CANCELLED');
    run(ctx, 'sequencer.strip_modifier_remove', { index: 0 }); assert.equal(names(), 'CB');
    run(ctx, 'sequencer.strip_modifier_equalizer_redefine', { name: 'B', graphs: 'TRIPLE' });
    assert.deepEqual(s.modifiers.map((m) => (m.bands ?? []).map((b) => [b.low, b.high])), [[], [[30, 1000], [1000, 5000], [5000, 20000]]]);
    run(ctx, 'sequencer.strip_modifier_equalizer_redefine', { name: 'B', graphs: 'SIMPLE' }); assert.equal(s.modifiers[1].bands, undefined);
  });
  test('an equalizer of one, two or three graphs makes each pitch as loud as Blender does', () => {
    const rate = 48000;
    const N = 4096;
    let seed = 7;
    const noise = Float32Array.from({ length: rate }, () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed / 2 ** 32 - 0.5) * 0.5; });
    // Loudness around a pitch, over pieces of the sound.
    const loud = (x, hz) => { let sum = 0; for (let o = 8192; o + N < x.length - 8192; o += N / 2) for (const f of [0.96, 1, 1.04]) { let [re, im] = [0, 0]; for (let i = 0; i < N; i++) { const w = (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)) * x[o + i]; const a = (2 * Math.PI * hz * f * i) / rate; re += w * Math.cos(a); im += w * Math.sin(a); } sum += re * re + im * im; } return 10 * Math.log10(sum); };
    const before = PITCHES.map((hz) => loud(noise, hz));
    for (const [graphs, levels, want] of EQUALIZER) {
      const s = newStrip('SOUND', { clip: 'c', length: 24, total: 24, sel: true });
      const ctx = seqWith(createDocument(), s);
      ctx.doc.sequence.active = s.id;
      run(ctx, 'sequencer.strip_modifier_add', { type: 'SOUND_EQUALIZER' });
      run(ctx, 'sequencer.strip_modifier_equalizer_redefine', { graphs });
      const [m] = s.modifiers;
      const flat = (db) => `0,${0.5 + db / 70} 1,${0.5 + db / 70}`;
      if (m.bands) m.bands.forEach((b, i) => { b.eq = flat(levels[i]); }); else m.eq = flat(levels[0]);
      const after = equalize(noise, m, rate);
      PITCHES.forEach((hz, i) => close(loud(after, hz) - before[i], want[i], 0.35, `${graphs} at ${hz} Hz`));
    }
  });
});
