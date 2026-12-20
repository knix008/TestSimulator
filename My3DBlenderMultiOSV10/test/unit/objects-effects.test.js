// What a drawing goes through once it is a picture: its effects.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { insertKey } from '../../src/core/anim.js';
import { importBlendScene } from '../../src/core/blendscene.js';
import { addObject, createDocument, deserialize, serialize, setFrame } from '../../src/core/doc.js';
import { EFFECTS, EFFECT_TYPES, applyEffects, bpyName, effectFrame, effectFrom, newEffect, onto, projector, shownEffects, toEffects } from '../../src/core/gpencilfx.js';
import { run } from '../../src/core/ops.js';
import { runPython } from '../../src/core/python.js';

const R = JSON.parse(readFileSync(new URL('./objects.effects.json', import.meta.url), 'utf8'));
const [W, H] = [64, 48];
const bytes = gunzipSync(Buffer.from(R.pictures, 'base64'));
const numbers = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
const picture = (name) => { const i = R.names.indexOf(name); return { width: W, height: H, data: Float32Array.from(numbers.subarray(i * W * H * 4, (i + 1) * W * H * 4), (v) => v / 1000) }; };
const cover = (pic, i) => 1 - (pic.reveal[i * 3] + pic.reveal[i * 3 + 1] + pic.reveal[i * 3 + 2]) / 3;
function apart(pic, want) {
  let sum = 0;
  for (let i = 0; i < W * H; i++) sum += Math.max(...[0, 1, 2].map((k) => Math.abs(pic.color[i * 3 + k] - want.data[i * 4 + k])), Math.abs(cover(pic, i) - want.data[i * 4 + 3]));
  return sum / (W * H);
}
const drawing = (doc, name = 'Pencil') => addObject(doc, { type: 'GPENCIL', name, data: { layers: [{ name: 'Lines', color: [1, 0.5, 0.2], strokes: [{ points: [[0, 0, 0], [1, 0, 0]], width: 0.1 }] }], activeLayer: 0, modifiers: [] } });
const withDrawing = () => { const doc = createDocument(); const obj = drawing(doc); doc.activeId = obj.id; doc.selected = [obj.id]; return { doc, obj, ctx: { doc } }; };

describe('Effects of drawings', () => {
  const f = 60 / 18;
  const eye = new Matrix4().compose(new Vector3(1, -1.5, 8), new Quaternion().setFromEuler(new Euler(0.2, 0.1, 0.1, 'ZYX')), new Vector3(1, 1, 1));
  const views = [
    ['', 0.0102, new Matrix4().makeOrthographic(-3.2, 3.2, 2.4, -2.4, 0.1, 100), new Matrix4().makeTranslation(0, 0, -10), new Matrix4()],
    ['far ', 0.0138, new Matrix4().set(f, 0, 0, 0, 0, (f * W) / H, 0, 0, 0, 0, -1.002, -0.2002, 0, 0, -1, 0), eye.clone().invert(), new Matrix4().compose(new Vector3(-0.2, 0.1, 0.3), new Quaternion(), new Vector3(1.5, 1.2, 1))],
  ];
  for (const [tag, most, projection, view, matrix] of views) test(`The nine effects give the pictures they give there, ${tag ? 'through a lens from aside' : 'seen straight on'}`, () => {
    const plain = toEffects(picture(`${tag}plain`));
    const project = projector(view, projection, W, H);
    const frame = effectFrame(project, matrix, W, H, { blur: 0, placeOf: () => project([0.5, 0.3, 0]) });
    const seen = new Set();
    for (const [name, list] of R.cases) {
      const effects = [];
      for (let i = 0; i < list.length; i += 2) { seen.add(list[i]); effects.push(effectFrom(list[i].slice(3), list[i + 1])); }
      const off = apart(applyEffects(plain, effects, frame), picture(tag + name));
      assert.ok(off < most, `${name}: ${off} apart`);
    }
    assert.equal(seen.size, EFFECT_TYPES.length);
  });

  test('A drawing without effects laid over a picture is the plain mix of both', () => {
    const under = { width: 2, height: 1, data: new Float32Array([0.2, 0.4, 0.6, 1, 0.2, 0.4, 0.6, 1]) };
    const ink = { width: 2, height: 1, data: new Float32Array([0.5, 0, 0, 0.5, 0, 0, 0, 0]) };
    const got = [...onto(under, toEffects(ink)).data].map((v) => Math.round(v * 1e4) / 1e4);
    assert.deepEqual(got, [0.6, 0.2, 0.3, 1, 0.2, 0.4, 0.6, 1]);
  });

  test('What is seen goes by the eye, the camera and the edit switch, and what does nothing is left out', () => {
    const { doc, obj } = withDrawing();
    obj.effects = ['GLOW', 'FLIP', 'SWIRL'].map((t) => newEffect(t));
    obj.effects[0].viewport = false; obj.effects[1].render = false;
    const types = (more) => shownEffects(doc, obj, more).map((e) => e.type).join();
    assert.equal(types(), 'FLIP');
    assert.equal(types({ render: true }), 'GLOW');
    doc.mode = 'GPENCIL_EDIT';
    assert.equal(types(), '');
    obj.effects[1].editmode = true;
    assert.equal(types(), 'FLIP');
  });

  test('Effects are added, copied, moved and removed, their keys with them', () => {
    const { doc, obj, ctx } = withDrawing();
    for (const type of ['BLUR', 'WAVE', 'WAVE']) run(ctx, 'object.shaderfx_add', { type });
    const names = () => obj.effects.map((e) => e.name).join();
    assert.equal(names(), 'Blur,Wave Distortion,Wave Distortion.001');
    obj.effects[1].phase = 0; insertKey(obj, 'effects.1.phase', 1); obj.effects[1].phase = 2; insertKey(obj, 'effects.1.phase', 11);
    run(ctx, 'object.shaderfx_move_up', { shaderfx: 'Wave Distortion' });
    assert.equal(names(), 'Wave Distortion,Blur,Wave Distortion.001');
    run(ctx, 'object.shaderfx_move_to_index', { shaderfx: 'Wave Distortion', index: 2 });
    assert.deepEqual(Object.keys(obj.anim.fcurves), ['effects.2.phase']);
    run(ctx, 'object.shaderfx_remove', { shaderfx: 'Blur' });
    assert.deepEqual(Object.keys(obj.anim.fcurves), ['effects.1.phase']);
    setFrame(doc, 11);
    assert.equal(obj.effects[1].phase, 2);
    run(ctx, 'object.shaderfx_copy', { shaderfx: 'Wave Distortion.001' });
    assert.equal(names(), 'Wave Distortion.001,Wave Distortion.002,Wave Distortion');
    assert.equal(new Set(obj.effects.map((e) => e.id)).size, 3);
    run(ctx, 'object.shaderfx_move_down', { shaderfx: 'Wave Distortion.001' });
    assert.equal(names(), 'Wave Distortion.002,Wave Distortion.001,Wave Distortion');
    assert.equal(deserialize(serialize(doc)).objects.at(-1).effects.length, 3);
    run(ctx, 'object.shaderfx_remove', { shaderfx: 'Wave Distortion' });
    assert.deepEqual(Object.keys(obj.anim.fcurves), []);
  });

  test('A .blend brings every setting of the nine and the keys on them', () => {
    const doc = createDocument();
    doc.objects = [];
    importBlendScene(doc, new Uint8Array(Buffer.from(R.blend, 'base64')));
    const obj = doc.objects.find((o) => o.type === 'GPENCIL');
    const empty = doc.objects.find((o) => o.name === 'Empty');
    assert.equal(obj.effects.length, 9);
    obj.effects.forEach((e, i) => {
      const want = R.values[i];
      assert.equal(`FX_${e.type}`, want.type);
      assert.equal(e.name, want.name);
      for (const [key, p] of Object.entries(EFFECTS[e.type].props)) {
        const there = want[bpyName(key)];
        if (p.kind === 'object') assert.equal(e[key], there ? empty.id : null);
        else if (typeof there === 'number' || Array.isArray(there)) [e[key]].flat().forEach((v, k) => assert.ok(Math.abs((p.angle ? (v * Math.PI) / 180 : v) - [there].flat()[k]) < 2e-5, `${e.type} ${key}`));
        else assert.equal(e[key], there, `${e.type} ${key}`);
      }
    });
    assert.deepEqual(Object.keys(obj.anim.fcurves).sort(), ['effects.0.size.0', 'effects.0.size.1', 'effects.7.angle']);
    assert.equal(obj.anim.fcurves['effects.0.size.0'][1].v, 9);
  });

  test('Scripts add effects, set and key them, and take them away', () => {
    const { doc, obj } = withDrawing();
    const out = runPython({ doc }, `import bpy
o = bpy.context.object
b = o.shader_effects.new('Soft', 'FX_BLUR')
b.size = (12, 34)
b.rotation = 3.141592653589793 / 2
b.use_dof_mode = True
b.keyframe_insert('size', frame=3)
s = o.shader_effects.new(name='Turn', type='FX_SWIRL')
s.object = o
print(len(o.shader_effects), o.shader_effects['Soft'].type, round(b.rotation, 4), s.object.name, b.show_in_editmode)
o.shader_effects.new('Gone', 'FX_RIM')
o.shader_effects.remove(o.shader_effects['Gone'])
try:
    o.shader_effects.new('No', 'FX_NONE')
except TypeError:
    print('refused')
`);
    const text = typeof out === 'string' ? out : out.output ?? JSON.stringify(out);
    assert.match(String(text), /2 FX_BLUR 1\.5708 Pencil False/);
    assert.match(String(text), /refused/);
    assert.deepEqual([obj.effects[0].size, obj.effects[0].rotation, obj.effects[0].useDof, obj.effects.length], [[12, 34], 90, true, 2]);
    assert.deepEqual(Object.keys(obj.anim.fcurves), ['effects.0.size.0', 'effects.0.size.1']);
  });

  test('Copies of several objects point to each other as the first ones do', () => {
    const { doc, obj, ctx } = withDrawing();
    const hub = addObject(doc, { type: 'EMPTY', name: 'Hub' });
    obj.effects = [{ ...newEffect('SWIRL'), object: hub.id }];
    doc.selected = [obj.id, hub.id];
    const arm = addObject(doc, { type: 'EMPTY', name: 'Arm', parent: hub.id });
    doc.selected.push(arm.id);
    run(ctx, 'object.duplicate');
    const copies = doc.objects.filter((o) => doc.selected.includes(o.id));
    assert.equal(copies.length, 3);
    const hub2 = copies.find((o) => o.name.startsWith('Hub'));
    assert.equal(copies.find((o) => o.type === 'GPENCIL').effects[0].object, hub2.id);
    assert.equal(copies.find((o) => o.name.startsWith('Arm')).parent, hub2.id);
    assert.equal(obj.effects[0].object, hub.id);
  });
});
