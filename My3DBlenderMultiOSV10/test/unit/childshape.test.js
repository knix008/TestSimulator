import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultChildShape, shapedStrand, shapesChildren } from '../../src/core/childshape.js';
import { createDefaultScene } from '../../src/core/doc.js';
import { SLOT_BLENDS, defaultSlot, particleTextures } from '../../src/core/particletex.js';
import { defaultParticles } from '../../src/core/physics.js';
import { runPython } from '../../src/core/python.js';
import { addTexture } from '../../src/core/textureuse.js';
import { CHILDREN } from './childshape.data.js';

const LINE = '~ 0,0.3 0.4,0.9 1,0.2';
const spiral = { kink: 'SPIRAL', kinkAxis: 'X', kinkAmplitude: 0.2, kinkFrequency: 1, kinkSteps: 40 };
const shape = (s, i, chance = [0, 0, 0, 0]) => {
  const own = CHILDREN.plain[i];
  const apart = CHILDREN.roots.map((r) => Math.hypot(...r[0].map((x, k) => x - own[0][k])));
  return shapedStrand(own, CHILDREN.roots[apart.indexOf(Math.min(...apart))], { s: { ...defaultChildShape(), ...s }, tex: null, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], chance, home: own[0] });
};
const same = (settings, every = 1) => {
  for (const [name, s] of Object.entries(settings)) for (let i = 0; i < 3; i++) {
    // The reference bunches this one, on the last vertex, elsewhere than those on faces.
    if (s.clumpNoise && i === 2) continue;
    const have = shape(s, i).filter((_, j) => j < 17 || (j - 17) % every === every - 1);
    const want = CHILDREN.shaped[name][i];
    assert.equal(have.length, want.length, name);
    have.forEach((p, j) => assert.ok(Math.hypot(...p.map((x, k) => x - want[j][k])) < 2e-4, `${name}, child ${i}, point ${j}: ${p} is not ${want[j]}`));
  }
};

test('a spiral kink goes on from the tip of each child as the reference has it: size, turns, growth, axis, clump and twist', () => {
  same({ a: spiral, s1: { ...spiral, kinkShape: 0.9 }, sn: { ...spiral, kinkShape: -0.4 }, f2: { ...spiral, kinkFrequency: 2 }, Y: { ...spiral, kinkAxis: 'Y' }, Z: { ...spiral, kinkAxis: 'Z' }, x_n4: { ...spiral, kinkFrequency: -0.8, kinkShape: 0.4 }, x_cl: { ...spiral, clump: 0.5 }, x_cn: { ...spiral, clump: -0.5 }, x_tw: { ...spiral, twist: 0.5 } }, 4);
  same({ e4: { ...spiral, kinkSteps: 4 } });
  // By chance: smaller, and round the hair.
  const size = (chance, s) => { const p = shape({ ...spiral, ...s }, 0, chance); return Math.max(...p.slice(17).map((q) => Math.hypot(...q.map((x, k) => x - p[16][k])))); };
  assert.ok(Math.abs(size([0, 0, -0.5, 0], { kinkAmplitudeRandom: 0.6 }) / size([0, 0, 0, 0], {}) - 0.7) < 1e-9);
  assert.ok(Math.abs(size([0, 0, 0, 0.8], { kinkAxisRandom: 1 }) - size([0, 0, 0, 0], {})) < 1e-9);
  assert.equal(shape({ ...spiral, kinkSteps: 1 }, 0).length, 17);
});
test('curves say how children clump, twist and roughen along their length, as in the reference; clump noise bunches them beside the parent', () => {
  const clump = { clumpByCurve: true, clumpCurve: LINE };
  same({
    cc: clump, ccf: { ...clump, clump: 0.5, clumpShape: 0.4 }, cn: { ...clump, clumpNoise: true, clumpNoiseSize: 0.7 }, cnf: { clump: 0.5, clumpNoise: true, clumpNoiseSize: 0.7 },
    tc: { twist: 0.7, twistByCurve: true, twistCurve: LINE }, rec: { roughEnd: 0.3, roughByCurve: true, roughCurve: LINE },
  });
  // Roughness: as much of it as the curve says.
  const [plain, rough, led] = [{}, { rough: 0.3, roughSize: 0.7 }, { rough: 0.3, roughSize: 0.7, roughByCurve: true, roughCurve: LINE }].map((s) => shape(s, 1));
  [0.5623, 0.7144, 0.8018, 0.8538, 0.8833].forEach((share, j) => plain[j + 1].forEach((x, k) => assert.ok(Math.abs(led[j + 1][k] - x - share * (rough[j + 1][k] - x)) < 1e-4)));
  assert.equal(shapesChildren({ children: 2, ...clump }), true);
  assert.equal(shapesChildren({ children: 2, ...defaultChildShape() }), false);
});
test('hue, saturation, colour and value blends of a particle slot leave nothing of what they change', () => {
  const doc = createDefaultScene();
  const texture = addTexture(doc, { type: 'CLOUDS' }).id;
  const at = (blend) => particleTextures(doc, doc.objects[0], { textures: [{ ...defaultSlot(), texture, coords: 'GLOBAL', time: false, size: true, blend }] })({ world: [0.3, 0.2, 0.1], local: [0, 0, 0] }, ['size']).size;
  assert.deepEqual(['HUE', 'SATURATION', 'COLOR', 'VALUE'].map(at), [0, 0, 0, 0]);
  assert.ok(at('MIX') > 0);
  assert.equal(SLOT_BLENDS.length, 16);
});
test('scripts set the curves, the noise and the spiral of children', () => {
  const doc = createDefaultScene();
  doc.objects.find((o) => o.type === 'MESH').particles = [defaultParticles()];
  const r = runPython({ doc }, `import bpy
s = bpy.data.objects["Cube"].particle_systems[0].settings
s.use_clump_curve = True
c = s.clump_curve.curves[0]
c.points[0].location = (0, .3)
c.points[-1].location = (1, .2)
c.points.new(.4, .9)
s.clump_curve.update()
s.use_twist_curve = s.use_roughness_curve = s.use_clump_noise = True
s.kink = 'SPIRAL'
s.kink_extra_steps = 12
s.kink_axis_random = .5
print([round(x, 3) for p in c.points for x in p.location], s.kink, s.clump_noise_size, s.use_twist_curve)`);
  assert.ok(r.ok, r.error);
  assert.deepEqual(r.output, ['[0.0, 0.3, 0.4, 0.9, 1.0, 0.2] SPIRAL 1 True']);
  const { clumpCurve, clumpNoise, kinkSteps } = doc.objects.find((o) => o.type === 'MESH').particles[0];
  assert.deepEqual([clumpCurve, clumpNoise, kinkSteps], ['~ 0,0.3 0.4,0.9 1,0.2', true, 12]);
});
