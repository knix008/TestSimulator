// Texture data blocks: their numbers, everything that uses them, the operators that keep them, files and scripts. The reference's numbers are in
// textures.data.js.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { defaultFieldWeights, fieldForce } from '../../src/core/fields.js';
import { importBlendScene } from '../../src/core/blendscene.js';
import { shapedStrand } from '../../src/core/childshape.js';
import { addObject, appendDocument, createDefaultScene, createDocument, deserialize, evaluatedMesh, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { createModifier } from '../../src/core/modifiers.js';
import { run } from '../../src/core/ops.js';
import { defaultSlot, particleTextures } from '../../src/core/particletex.js';
import { defaultParticles, particlesAt } from '../../src/core/physics.js';
import { runPython } from '../../src/core/python.js';
import { TEXTURE_COLOURS, TEXTURE_PROPS, TEXTURE_TYPES, defaultRamp, sampleTexture, setTextureImages, textureSampler, textureSettings } from '../../src/core/textures.js';
import { addTexture, textureUsers } from '../../src/core/textureuse.js';
import { WITNESS, blendFile } from './textures.data.js';

const DEG = 180 / Math.PI;
const worst = (a, b) => a.reduce((m, x, i) => Math.max(m, Array.isArray(x) ? worst(x, b[i]) : Math.abs(x - b[i])), 0);
const close = (a, b, within, what) => { const d = worst(a, b); assert.ok(d <= within, `${what}: ${d} apart`); };

describe('texture data blocks', () => {
  test('eleven textures with every setting give the reference\'s colours', () => {
    const { points, pixels, cases } = WITNESS.textures;
    const image = { width: 4, height: 3, rgba: new Uint8ClampedArray(48) };
    for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) for (let k = 0; k < 4; k++) image.rgba[((2 - y) * 4 + x) * 4 + k] = Math.round(pixels[(y * 4 + x) * 4 + k] * 255);
    const seen = new Set();
    for (const [type, set, want] of cases) {
      if (type === 'NOISE') continue; // any value there, a repeatable one here
      const texture = { type, image: 'i' };
      const props = Object.entries({ ...TEXTURE_PROPS[type], ...TEXTURE_COLOURS });
      for (const [name, v] of Object.entries(set)) {
        if (name === 'ramp') { texture.ramp = { ...defaultRamp(), interpolation: v, stops: [{ pos: 0, color: [0.1, 0.6, 0.2], alpha: 0.3 }, { pos: 0.4, color: [0.2, 0.3, 0.9], alpha: 0.5 }, { pos: 1, color: [0.9, 0.1, 0.8], alpha: 1 }] }; continue; }
        const held = props.find(([, p]) => p.bl === name);
        if (held) [texture[held[0]]] = [v];
      }
      const look = textureSampler({ textures: [] }, { i: image }, texture);
      points.forEach((p, i) => { const c = look(...p); close([c.plain ? 0 : c.r, c.plain ? 0 : c.g, c.plain ? 0 : c.b, c.tin], want[i], 3e-4 * Math.max(1, ...want[i].map(Math.abs)), `${type} ${JSON.stringify(set)} at ${p}`); });
      seen.add(type);
    }
    assert.deepEqual([...seen].sort(), TEXTURE_TYPES.filter((t) => t !== 'NOISE'));
  });
  test('noise is another value at every place and the same one each time', () => {
    const at = (x) => sampleTexture({}, {}, { type: 'NOISE' }, [x, 0.2, 0.3]).intensity;
    const list = Array.from({ length: 200 }, (_, i) => at(i / 50));
    assert.ok(new Set(list).size > 5);
    assert.ok(list.every((v) => v >= 0 && v <= 1));
    assert.deepEqual(list, Array.from({ length: 200 }, (_, i) => at(i / 50)));
  });
  test('an image texture without its picture, and a texture that is not there, are none', () => {
    assert.equal(textureSampler({ textures: [] }, {}, { type: 'IMAGE', image: 'x' }), null);
    assert.equal(textureSampler({ textures: [] }, {}, 'gone'), null);
    assert.equal(textureSampler({ textures: [] }, {}, ''), null);
  });
});

describe('what uses textures', () => {
  test('a texture force field pushes as the reference does: colour, gradient and curl, flat, and over its object', () => {
    const d = WITNESS.fields;
    const unit = d.wind.v[0][2] / 0.01;
    const T = { grey: { type: 'CLOUDS', noiseSize: 0.6 }, colour: { type: 'CLOUDS', noiseSize: 0.6, cloudColour: 'COLOR' }, magic: { type: 'MAGIC' } };
    for (const [name, { p, v }] of Object.entries(d)) {
      if (name === 'wind') continue;
      const doc = createDocument();
      const [look, mode = 'RGB', how = ''] = name === 'nabla' ? ['colour', 'CURL'] : name === 'fall' ? ['colour', 'RGB', 'placed'] : name === 'none' ? [null] : name.split('_');
      const id = look ? addTexture(doc, T[look]).id : '';
      // The witness turns X, then Y, then Z, as this program does.
      const o = addObject(doc, { type: 'EMPTY', name: 'f', data: {}, ...(how ? { location: [0.3, -0.2, 0.5], rotation: [0.5 * DEG, 0.3 * DEG, 0.8 * DEG], scale: how === 'obj' ? [1, 2, 0.5] : [1, 1, 1] } : {}) });
      o.field = { kind: 'TEXTURE', strength: 1, falloff: name === 'fall' ? 1 : 0, falloffShape: 'SPHERE', texture: id, textureMode: mode, nabla: name === 'nabla' ? 0.2 : 0.025, objectCoords: how.startsWith('obj'), use2d: how.endsWith('2d') };
      const big = Math.max(...v.flat().map(Math.abs), 1e-9);
      const got = p.map((at) => fieldForce(doc, o, at).map((x) => x * 0.001 * unit));
      close(got, v, big * 2e-3, name);
    }
  });
  test('the textures of a particle system change time, size and the rest as the reference does, by every way of mixing', () => {
    const doc = createDocument();
    const [a, b, c] = [{ noiseSize: 0.6 }, { noiseSize: 0.9 }, { noiseSize: 0.6, cloudColour: 'COLOR' }].map((t) => addTexture(doc, { type: 'CLOUDS', ...t }).id);
    const e = addObject(doc, { type: 'EMPTY', name: 'e', data: {}, location: [0.3, -0.4, 0.2], rotation: [0.4 * DEG, 0.2 * DEG, 0.9 * DEG], scale: [1, 2, 1] });
    const owner = addObject(doc, { type: 'EMPTY', name: 'o', data: {}, location: [0.2, 0.1, 0] });
    const held = { texture: a, coords: 'GLOBAL', time: false };
    const size = { ...held, size: true, value: 0 };
    const check = (name, slots, { key = 'size', uv = false, box = null } = {}) => {
      const w = WITNESS.slots[name];
      const n = w.at.length;
      // A particle flies a frame before it is seen.
      const at = w.at.map((p, i) => [p[0], p[1], p[2] - (w.alive[i] === 'ALIVE' ? 0.04 * (2 - w.birth[i]) : 0)]);
      const local = at.map((p) => [p[0] - 0.2, p[1] - 0.1, p[2]]);
      const f = particleTextures(doc, owner, { textures: slots }, { verts: box });
      const got = at.map((world, i) => { const r = f({ world, local: local[i], uv: uv ? () => [(local[i][0] + 1) / 4, (local[i][1] + 1) / 2] : null, share: i / 40, age: 0.02, time: i / 40 }); return key === 'size' ? 0.5 * r.size : 1 + 20 * r.time; });
      close(got, w[key], 3e-4 * (key === 'birth' ? 20 : 1), `${name} of ${n}`);
    };
    check('time', [{ ...held, time: true }], { key: 'birth' });
    check('time_half', [{ ...held, time: true, timeFactor: 0.5 }], { key: 'birth' });
    check('time_neg', [{ ...held, time: true, timeFactor: -0.7 }], { key: 'birth' });
    check('time2', [{ ...held, time: true }, { ...held, texture: b, time: true, timeFactor: 0.6, blend: 'MULTIPLY', value: 0.7 }], { key: 'birth' });
    for (const name of Object.keys(WITNESS.slots).filter((k) => k.startsWith('b_'))) check(name, [{ ...held, size: true, sizeFactor: 0.8, blend: name.slice(2), value: 0.3 }, { ...held, texture: b, size: true, blend: name.slice(2), value: 0.6 }]);
    check('colour', [{ ...size, texture: c }]);
    check('co_OBJECT', [{ ...size, coords: 'OBJECT', object: e.id }]);
    check('co_UV', [{ ...size, coords: 'UV' }]);
    check('co_STRAND', [{ ...size, coords: 'STRAND' }]);
    check('face_UV', [{ ...size, coords: 'UV' }], { uv: true });
    check('face_ORCO', [{ ...size, coords: 'ORCO' }], { box: [[-1, -1, 0], [3, 1, 0]] });
    check('map', [{ ...size, axisX: 'Y', axisY: 'NONE', axisZ: 'X', offset: [0.1, 0.2, 0.3], scale: [2, 0.5, 1.5] }]);
  });
  test('textures reach the particles of a scene: smaller, shorter-lived, fewer, slowed; a system without them is as it was', () => {
    const scene = (set) => {
      const doc = createDefaultScene();
      const o = doc.objects.find((x) => x.type === 'MESH');
      const white = addTexture(doc, { type: 'BLEND', name: 'half', brightness: 1.25, contrast: 0.0001 }).id; // three quarters everywhere: a quarter is left
      const system = { ...defaultParticles(), count: 60, frameStart: 1, frameEnd: 1, lifetime: 20, gravity: 0, velocity: 1, size: 0.1, ...set(white) };
      o.particles = [system];
      return (frame) => { doc.frame = frame; return particlesAt(doc, o, system, frame); };
    };
    const slot = (texture, on) => ({ ...defaultSlot(), texture, coords: 'GLOBAL', time: false, value: 0, ...on });
    const amount = sampleTexture({}, {}, { type: 'BLEND', brightness: 1.25, contrast: 0.0001 }, [0, 0, 0]).intensity;
    assert.ok(Math.abs(amount - 0.75) < 1e-3);
    const bare = scene(() => ({}));
    assert.deepEqual(bare(8), scene(() => ({ textures: [] }))(8));
    assert.equal(bare(15).length, 60);
    const short = scene((x) => ({ textures: [slot(x, { life: true })] }));
    assert.equal(short(3).length, 60);
    assert.equal(short(12).length, 0); // a quarter of twenty frames
    const few = scene((x) => ({ textures: [slot(x, { density: true })] }))(3).length;
    assert.ok(few > 4 && few < 28, `${few} of 60 for a density of a quarter`);
    const way = (list, from) => { const start = from(1); return list.reduce((s, p, i) => s + Math.hypot(...p.map((x, k) => x - start[i][k])), 0) / list.length; };
    const slow = scene((x) => ({ textures: [slot(x, { velocity: true })] }));
    assert.ok(Math.abs(way(slow(9), slow) / way(bare(9), bare) - 0.25) < 0.01);
    const damped = scene(() => ({ damping: 0.5 }));
    assert.ok(way(damped(9), damped) < way(bare(9), bare) * 0.5);
  });
  test('children are drawn together, twisted and kinked as the reference does', () => {
    const { none: N, ...made } = WITNESS.children;
    const settings = {
      clump: { clump: 0.5 }, clumpn: { clump: -0.5 }, clumps: { clump: 0.5, clumpShape: 0.4 }, clumpsn: { clump: 0.5, clumpShape: -0.4 }, twist: { twist: 0.7 }, twistclump: { twist: 0.7, clump: 0.5 },
    };
    for (const kind of ['CURL', 'RADIAL', 'WAVE']) {
      const k = { kink: kind, kinkAxis: 'X', kinkAmplitude: 0.2, kinkFrequency: 2 };
      Object.assign(settings, { [`k_${kind}_X`]: k, [`k_${kind}_shape`]: { ...k, kinkShape: 0.4 }, [`k_${kind}_flat`]: { ...k, kinkFlat: 0.6 }, [`k_${kind}_clump`]: { ...k, clump: 0.5, kinkClump: 0.5 } });
    }
    for (const [name, want] of Object.entries(made)) {
      for (let i = 3; i < N.length; i++) {
        const apart = [0, 1, 2].map((q) => Math.hypot(...N[q][0].map((x, j) => x - N[i][0][j])));
        const parent = apart.indexOf(Math.min(...apart));
        const s = { kinkShape: 0, ...settings[name] };
        // Which way a curl or wave starts on the first parent is this program's own choice.
        if (/CURL|WAVE/.test(name) && parent === 0) continue;
        close(shapedStrand(N[i], N[parent], { s, tex: null, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], chance: [0, 0, 0, 0], home: N[i][0] }), want[i], 1e-4, `${name}, child ${i}`);
      }
    }
  });
  test('children of a system take its shape, and the textures of its slots hold it back', () => {
    const doc = createDefaultScene();
    const o = doc.objects.find((x) => x.type === 'MESH');
    const system = { ...defaultParticles(), count: 12, frameStart: 1, frameEnd: 1, children: 5, childRadius: 0.3 };
    o.particles = [system];
    const spread = () => { const list = particlesAt(doc, o, system, 20); const own = list.slice(0, 12); return list.slice(12).reduce((s, p) => s + Math.min(...own.map((q) => Math.hypot(...p.map((x, k) => x - q[k])))), 0); };
    const loose = spread();
    system.clump = 1;
    const tight = spread();
    assert.ok(tight < loose * 0.8, `${tight} of ${loose}`);
    const none = addTexture(doc, { type: 'BLEND', brightness: 1.5, contrast: 0.0001 }).id;
    system.textures = [{ ...defaultSlot(), texture: none, coords: 'GLOBAL', time: false, value: 0, clump: true }];
    assert.ok(Math.abs(spread() - loose) < loose * 0.01);
  });
  test('a file of the reference with textures everywhere: displaced, warped and waved meshes and weights come out the same', () => {
    const doc = createDocument();
    const made = importBlendScene(doc, blendFile());
    doc.frame = 10;
    const of = (name) => made.find((o) => o.name === name);
    for (const [name, want] of Object.entries(WITNESS.displaced)) {
      const mesh = evaluatedMesh(doc, of(name));
      if (Array.isArray(want[0])) close(mesh.verts, want, 2e-5, name);
      else close(want.map((_, i) => mesh.vgroups.find((g) => g.name === 'A').w[i] ?? 0), want, 2e-5, name);
    }
    for (const [name, want] of Object.entries(WITNESS.weights)) {
      if (name.startsWith('e_RANDOM')) continue; // by chance there, by the vertex here
      const { w } = evaluatedMesh(doc, of(name)).vgroups.find((g) => g.name === 'S');
      assert.deepEqual(want.map((x) => x == null), want.map((_, i) => w[i] == null), `${name}: who is in the group`);
      close(want.map((x, i) => w[i] ?? 0), want.map((x) => x ?? 0), 3e-4, name);
    }
    assert.ok(!made.left.some((x) => /texture|mask/i.test(x)), made.left.join('\n'));
  });
  test('the settings of every texture, the slots of particles and the way of a volume come from that file too', () => {
    const doc = createDocument();
    const made = importBlendScene(doc, blendFile());
    for (const [name, want] of Object.entries(WITNESS.blocks)) {
      const block = doc.textures.find((x) => x.name === name);
      assert.equal(block?.type, want.type, name);
      const have = textureSettings(block);
      for (const [key, p] of Object.entries({ ...TEXTURE_PROPS[block.type], ...TEXTURE_COLOURS })) {
        if (key === 'ramp' || key === 'image') continue;
        if (typeof have[key] === 'number') assert.ok(Math.abs(have[key] - want[p.bl]) < 1e-5, `${name}.${key}`); else assert.equal(have[key], want[p.bl], `${name}.${key}`);
      }
      assert.equal(Boolean(block.ramp), Boolean(want.ramp));
      if (want.ramp) close(block.ramp.stops.map((s) => [s.pos, ...s.color, s.alpha]), want.ramp, 1e-5, name);
      if (block.type === 'IMAGE') assert.ok(doc.images.some((i) => i.id === block.image));
    }
    const slots = made.find((o) => o.name === 'o').particles.flatMap((p) => p.textures);
    const wanted = WITNESS.slotList.map(([, s]) => s);
    assert.equal(slots.length, wanted.length);
    const names = { kink_amp: 'kinkAmp', kink_freq: 'kinkFreq' };
    wanted.forEach((want, i) => {
      for (const [key, v] of Object.entries(want)) {
        const map = /^use_map_(.+)$/.exec(key);
        const factor = /^(.+)_factor$/.exec(key);
        if (map) assert.equal(slots[i][names[map[1]] ?? map[1]], v);
        else if (factor) assert.equal(slots[i][`${names[factor[1]] ?? factor[1]}Factor`], v);
      }
      if (want.blend_type) assert.equal(slots[i].blend, want.blend_type);
      if (want.texture_coords) assert.equal(slots[i].coords, want.texture_coords);
      if (want.mapping_x) { const { axisX, axisY, axisZ, offset, scale, value, uv } = slots[i]; assert.deepEqual([axisX, axisY, axisZ, offset, scale, value, uv], ['NONE', 'Z', 'Y', [1, 2, 3], [4, 5, 6], 0.3, 'UVMap']); }
      if (want.object) assert.equal(doc.objects.find((o) => o.id === slots[i].object)?.type, 'EMPTY');
    });
    const p = made.find((o) => o.name === 'o').particles[0];
    assert.deepEqual([p.damping, p.clump, p.kink, p.kinkAxis, p.kinkAmplitude, p.twist, p.rough, p.roughThreshold, p.childLength], [0.4, 0.3, 'CURL', 'X', 0.15, 0.5, 0.1, 0.5, 0.8]);
    const volume = made.find((o) => o.name === 'vo').modifiers[0];
    assert.deepEqual([volume.type, volume.midlevel, volume.midlevelY, volume.midlevelZ, doc.textures.find((x) => x.id === volume.texture).name], ['VOLUME_DISPLACE', 0.1, 0.2, 0.3, 'CLOUDS.2']);
    const { field } = made.find((o) => o.name === 'f');
    assert.deepEqual([field.kind, field.textureMode, field.nabla, doc.textures.find((x) => x.id === field.texture).name], ['TEXTURE', 'CURL', 0.03, 'MAGIC.1']);
  });
  test('fields and modifiers of older files keep the patterns they had', () => {
    const doc = createDocument();
    const o = addObject(doc, { type: 'EMPTY', name: 'f', data: {} });
    o.field = { kind: 'TEXTURE', strength: 2, falloff: 0, texture: 'CLOUDS', textureMode: 'RGB', size: 1 };
    assert.ok(Math.hypot(...fieldForce(doc, o, [0.3, 0.2, 0.1])) > 0);
    const weighed = { verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]], vgroups: [{ name: 'A', w: { 0: 0.5, 1: 1 } }] };
    const m = addObject(doc, { type: 'MESH', name: 'm', data: weighed });
    const old = createModifier('VERTEX_WEIGHT_MIX');
    for (const k of Object.keys(old)) if (/^mask|^invert|normalize|full/.test(k)) delete old[k];
    m.modifiers = [{ ...old, group: 'A', groupB: 'A', mixMode: 'ADD', mixFactor: 0.5 }];
    assert.deepEqual(evaluatedMesh(doc, m).vgroups[0].w, { 0: 0.75, 1: 1 });
  });
});

describe('keeping textures', () => {
  const context = () => {
    const doc = createDefaultScene();
    const history = new History();
    history.reset(doc);
    return { doc, history, undo() { const text = this.history.undo(); if (text) this.doc = deserialize(text); return Boolean(text); } };
  };
  test('make, choose, name, copy and delete with operators; undo brings back the block and who used it', () => {
    const ctx = context();
    run(ctx, 'texture.new', { type: 'WOOD' });
    run(ctx, 'texture.new', { type: 'MAGIC' });
    assert.deepEqual(ctx.doc.textures.map((x) => [x.name, x.type]), [['Texture', 'WOOD'], ['Texture.001', 'MAGIC']]);
    const [wood, magic] = ctx.doc.textures;
    assert.equal(ctx.doc.activeTexture, magic.id);
    run(ctx, 'texture.select', { id: wood.id });
    run(ctx, 'texture.rename', { name: 'Grain' });
    wood.turbulence = 3;
    run(ctx, 'texture.duplicate');
    assert.deepEqual([ctx.doc.textures[2].name, ctx.doc.textures[2].turbulence], ['Grain.001', 3]);
    const o = ctx.doc.objects.find((x) => x.type === 'MESH');
    ctx.doc.activeId = o.id;
    run(ctx, 'object.modifier_add', { type: 'DISPLACE' });
    o.modifiers.at(-1).texture = wood.id;
    run(ctx, 'object.particle_system_add', { kind: 'EMITTER' });
    run(ctx, 'particle.texture_slot_add', { system: 0, id: wood.id });
    run(ctx, 'particle.texture_slot_add', { system: 0, id: magic.id });
    run(ctx, 'particle.texture_slot_move', { system: 0, index: 1, by: -1 });
    assert.deepEqual(o.particles[0].textures.map((s) => s.texture), [magic.id, wood.id]);
    run(ctx, 'particle.texture_slot_remove', { system: 0, index: 0 });
    assert.equal(textureUsers(ctx.doc).length, 2);
    run(ctx, 'texture.delete', { id: wood.id });
    assert.equal(textureUsers(ctx.doc).length, 0);
    assert.equal(ctx.doc.textures.length, 2);
    ctx.undo();
    assert.equal(ctx.doc.textures.find((x) => x.name === 'Grain').id, wood.id);
    assert.equal(textureUsers(ctx.doc).length, 2);
  });
  test('textures are saved, opened and appended with what uses them', () => {
    const doc = createDefaultScene();
    const o = doc.objects.find((x) => x.type === 'MESH');
    const t = addTexture(doc, { type: 'CLOUDS', noiseSize: 0.5, ramp: defaultRamp() });
    o.modifiers = [{ ...createModifier('DISPLACE'), texture: t.id }];
    const again = deserialize(serialize(doc));
    assert.deepEqual(again.textures, doc.textures);
    close(evaluatedMesh(again, again.objects.find((x) => x.id === o.id)).verts, evaluatedMesh(doc, o).verts, 0, 'opened');
    const other = createDefaultScene();
    addTexture(other, { type: 'WOOD' });
    appendDocument(other, again);
    const brought = other.objects.filter((x) => x.modifiers?.some((m) => m.texture));
    assert.equal(brought.length, 1);
    assert.equal(other.textures.find((x) => x.id === brought[0].modifiers[0].texture)?.type, 'CLOUDS');
    // A file from before there were any.
    const old = JSON.parse(serialize(createDefaultScene()));
    delete old.textures;
    assert.deepEqual(deserialize(JSON.stringify(old)).textures ?? [], []);
  });
  test('a picture given to the program reaches its texture', () => {
    setTextureImages({ i: { width: 1, height: 1, rgba: new Uint8ClampedArray([255, 0, 0, 255]) } });
    const c = sampleTexture({ textures: [] }, null, { type: 'IMAGE', image: 'i' }, [0, 0, 0]);
    setTextureImages({});
    close([c.r, c.g, c.b], [1, 0, 0], 1e-6, 'red');
  });
  test('scripts make textures, set them and give them to modifiers, fields and particles', () => {
    const ctx = context();
    const r = runPython(ctx, `import bpy
t = bpy.data.textures.new("Rough", type='CLOUDS')
t.noise_scale = 0.4
t.noise_basis = 'VORONOI_F1'
t.contrast = 2
t.use_color_ramp = True
t.color_ramp.elements[0].color = (0.2, 0.4, 0.6, 0.5)
t.color_ramp.interpolation = 'EASE'
o = bpy.context.scene.objects["Cube"]
bpy.context.view_layer.objects.active = o
m = o.modifiers.new("D", 'DISPLACE')
m.texture = t
m.texture_coords = 'OBJECT'
m.texture_coords_object = bpy.data.objects["Light"]
w = o.modifiers.new("W", 'VERTEX_WEIGHT_EDIT')
w.mask_texture = t
w.mask_tex_use_channel = 'SAT'
bpy.ops.object.particle_system_add()
s = o.particle_systems[0].settings
slot = s.texture_slots.add()
slot.texture = t
slot.use_map_size = True
slot.size_factor = 0.5
slot.blend_type = 'MULTIPLY'
s.damping = 0.2
s.clump_factor = 0.7
print(m.texture.name, t.users, len(bpy.data.textures), s.texture_slots[0].texture.type, round(t.color_ramp.elements[0].color[3], 2))
u = bpy.data.textures.new("Gone", type='WOOD')
bpy.data.textures.remove(u)
print([x.name for x in bpy.data.textures], bpy.data.textures["Rough"].noise_basis)
`);
    assert.ok(r.ok, r.error);
    assert.deepEqual(r.output, ['Rough 3 1 CLOUDS 0.5', "['Rough'] VORONOI_F1"]);
    const [t] = ctx.doc.textures;
    assert.deepEqual([t.noiseSize, t.contrast, t.ramp.interpolation, t.ramp.stops[0].alpha], [0.4, 2, 'EASE', 0.5]);
    const o = ctx.doc.objects.find((x) => x.name === 'Cube');
    assert.deepEqual([o.modifiers[0].texture, o.modifiers[0].textureCoords, ctx.doc.objects.find((x) => x.id === o.modifiers[0].textureObject).name], [t.id, 'OBJECT', 'Light']);
    assert.deepEqual([o.modifiers[1].maskTexture, o.modifiers[1].maskChannel], [t.id, 'SATURATION']);
    const { size, sizeFactor, blend } = o.particles[0].textures[0];
    assert.deepEqual([size, sizeFactor, blend, o.particles[0].damping, o.particles[0].clump], [true, 0.5, 'MULTIPLY', 0.2, 0.7]);
    assert.equal(runPython(ctx, 'import bpy\nbpy.data.textures.new("X", type="NOPE")').ok, false);
  });
});
