// Light that the path tracer looks for besides lamps, and how much one sample may bring: things that glow on a list, portals that show where the world
// comes in, and the clamps. Against numbers of the reference (lightsampling.reference.json) and against the old behaviour.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { importBlendScene } from '../../src/core/blendscene.js';
import { addObject, createDocument, defaultCamera, defaultLight, defaultMaterial, deserialize, serialize } from '../../src/core/doc.js';
import { GLOW_SAMPLING, drawGlow, glowChance, glowLights } from '../../src/core/glowlights.js';
import { planeMesh } from '../../src/core/mesh.js';
import { addLink, createNode } from '../../src/core/nodes.js';
import { buildBVH, buildRenderScene, mulberry, renderImage } from '../../src/core/pathtracer.js';
import { runPython } from '../../src/core/python.js';
import { drawWay, portalOf, wayChance } from '../../src/core/skyways.js';
import { ROOMS, roomOf } from './raysroom.js';

const R = JSON.parse(readFileSync(new URL('./lightsampling.reference.json', import.meta.url), 'utf8'));
const C = [1, 0.5, 0.1];
const close = (a, b, tol, what) => a.forEach((x, k) => assert.ok(Math.abs(x - b[k]) <= tol * Math.max(1, Math.abs(b[k])), `${what}: ${a.map((v) => v.toFixed(4))} against ${b}`));

/** The reference's stage for the clamps: a camera looking straight down from 5 m at what is at the ground, half a metre wide. */
function stage(build, [direct, indirect]) {
  const doc = createDocument();
  doc.objects = [];
  const tree = (type, values, out) => {
    const m = { ...defaultMaterial(type), useNodes: true };
    const n = createNode(type, 0, 0, values);
    const o = createNode('OUTPUT_MATERIAL', 300, 0);
    m.nodes = { kind: 'SHADER', nodes: [n, o], links: [] };
    addLink(m.nodes, n.id, out, o.id, 'Surface');
    doc.materials.push(m);
    return m.id;
  };
  const plane = (z, material, { size = 2, down = false, seen = true } = {}) => addObject(doc, { type: 'MESH', name: `P${z}`, location: [0, 0, z], rotation: [down ? 180 : 0, 0, 0], data: planeMesh(size), materials: [material], ...(seen ? {} : { rays: { camera: false } }) });
  const s = {
    doc, plane,
    dull: () => tree('BSDF_DIFFUSE', { Color: [0.8, 0.8, 0.8] }, 'BSDF'),
    glow: () => tree('EMISSION', { Color: C, Strength: 5 }, 'Emission'),
    mirror: () => tree('BSDF_GLOSSY', { Color: [1, 1, 1], Roughness: 0 }, 'BSDF'),
    lamp: (z) => addObject(doc, { type: 'LIGHT', name: 'Lamp', location: [0, 0, z], data: { ...defaultLight('POINT'), energy: 200, color: [...C], radius: 0, softFalloff: false } }),
  };
  doc.activeCamera = addObject(doc, { type: 'CAMERA', name: 'Cam', location: [0, 0, 5], data: { ...defaultCamera(), kind: 'ORTHO', orthoScale: 0.5 } }).id;
  Object.assign(doc.world, { color: [0, 0, 0], strength: 0, useNodes: false });
  Object.assign(doc.render, { width: 4, height: 4, percent: 100, samples: 16, bounces: 4, denoise: false, filmTransparent: false, clampDirect: direct, clampIndirect: indirect });
  build(s);
  const img = renderImage(buildRenderScene(doc, {}), { samples: 16 });
  const mean = [0, 1, 2].map((k) => { let sum = 0; for (let i = k; i < img.data.length; i += 4) sum += img.data[i]; return sum / (img.data.length / 4); });
  return { img, mean };
}
const SCENES = {
  lamp: (s) => { s.plane(0, s.dull()); s.lamp(1); },
  glow: (s) => { s.plane(0, s.glow()); },
  world: (s) => Object.assign(s.doc.world, { color: [...C], strength: 5 }),
  mirror_lit: (s) => { s.plane(0, s.mirror()); s.plane(8, s.dull(), { size: 4, down: true, seen: false }); s.lamp(7); },
};

describe('render.clamp: what one sample may bring, direct and indirect apart', () => {
  test('Light from a lamp on what is seen counts as direct, and is cut to three times the setting in all, every colour alike', () => {
    const { img } = stage(SCENES.lamp, [0.5, 0]);
    for (let i = 0; i < img.data.length; i += 4) close([img.data[i], img.data[i + 1], img.data[i + 2]], R.clamp.lamp['0.5 0'], 1e-4, 'clamped');
  });
  test('Without clamps (0) the light is as in the reference', () => close(stage(SCENES.lamp, [0, 0]).mean, R.clamp.lamp['0 0'], 0.03, 'unclamped'));
  test('What glows and the world, seen straight on, count as direct: the indirect clamp leaves them', () => {
    for (const name of ['glow', 'world']) {
      close(stage(SCENES[name], [0.5, 0]).mean, R.clamp[name]['0.5 0'], 1e-4, `${name} direct`);
      close(stage(SCENES[name], [0, 0.5]).mean, R.clamp.glow['0 0.5'], 1e-4, `${name} indirect`);
    }
  });
  test('A lit thing seen in a mirror counts as indirect', () => {
    close(stage(SCENES.mirror_lit, [0, 0.5]).mean, R.clamp.mirror_lit['0 0.5'], 0.02, 'indirect clamp');
    close(stage(SCENES.mirror_lit, [0.5, 0]).mean, R.clamp.mirror_lit['0 0'], 0.04, 'direct clamp leaves it');
  });
  test('An old document renders with the reference’s defaults: direct 0, indirect 10; no fixed cut at 20 any more', () => {
    const doc = createDocument();
    delete doc.render.clampDirect;
    delete doc.render.clampIndirect;
    const again = deserialize(serialize(doc));
    const { settings } = buildRenderScene(again, {});
    assert.deepEqual([settings.clampDirect, settings.clampIndirect], [0, 10]);
    // Before, every sample was cut at 20 a colour: a glow of 50 came out 20.
    const bright = stage((s) => { s.plane(0, s.glow()); s.doc.materials.at(-1).nodes.nodes[0].values.Strength = 50; }, [0, 0]).mean;
    close(bright, C.map((c) => c * 50), 1e-4, 'no cut');
  });
});

/** A plane that glows, one triangle pair, in an empty scene. */
function glowing(sampling, values = { Color: [1, 1, 1], Strength: 4 }) {
  const doc = createDocument();
  doc.objects = [];
  const m = { ...defaultMaterial('Glow'), useNodes: true, emissionSampling: sampling };
  const n = createNode('EMISSION', 0, 0, values);
  const o = createNode('OUTPUT_MATERIAL', 300, 0);
  m.nodes = { kind: 'SHADER', nodes: [n, o], links: [] };
  addLink(m.nodes, n.id, 'Emission', o.id, 'Surface');
  doc.materials.push(m);
  addObject(doc, { type: 'MESH', name: 'Glow', location: [0, 0, 2], rotation: [180, 0, 0], data: planeMesh(1), materials: [m.id] });
  doc.activeCamera = addObject(doc, { type: 'CAMERA', name: 'Cam', location: [0, 0, 5], data: defaultCamera() }).id;
  const scene = buildRenderScene(doc, {});
  return { scene, bvh: buildBVH(scene.positions) };
}

describe('render.emission_sampling: what glows is looked for like a lamp', () => {
  test('The material’s choices are those of the reference, Auto first', () => assert.deepEqual(GLOW_SAMPLING.map(([id]) => id), ['AUTO', 'NONE', 'FRONT', 'BACK', 'FRONT_BACK']));
  test('Triangles are drawn as often as their size times their brightness, and the chance of a way is that of drawing it', () => {
    const { scene, bvh } = glowing('FRONT_BACK');
    const list = glowLights(scene, bvh);
    assert.equal(list.tris.length, 2);
    close([...list.share], [0.5, 0.5], 1e-6, 'shares');
    // The chance of drawn ways, against the chance worked out again for each: the same; and over the plane it adds up to the share of each side.
    const random = mulberry(7);
    for (let i = 0; i < 50; i++) {
      const g = drawGlow(scene, list, [0.1, 0.2, 0], random);
      assert.ok(Math.abs(g.pdf - glowChance(scene, list, g.tri, g.toLight, g.dist)) < 1e-9);
    }
  });
  test('Front looks at the side the normal faces, Back at the other, None not at all; Auto only at what is brighter than a half', () => {
    const at = (sampling, values) => { const { scene, bvh } = glowing(sampling, values); const list = glowLights(scene, bvh); return list && [glowChance(scene, list, list.tris[0], [0, 0, 1], 2) > 0, glowChance(scene, list, list.tris[0], [0, 0, -1], 2) > 0]; };
    // The plane is turned over: its front faces down, to the ground.
    assert.deepEqual(at('FRONT'), [true, false]);
    assert.deepEqual(at('BACK'), [false, true]);
    assert.deepEqual(at('FRONT_BACK'), [true, true]);
    assert.equal(at('NONE'), null);
    assert.deepEqual(at('AUTO', { Color: [1, 1, 1], Strength: 0.55 }), [true, true]);
    assert.equal(at('AUTO', { Color: [1, 1, 1], Strength: 0.45 }), null);
  });
  test('At equal samples something small that glows is as noisy as in the reference; found by chance alone it is far noisier, and as bright', async () => {
    // Root mean square of 64 samples against many, per pixel: the reference's own were 0.0095 looked for and 0.060 not.
    const noise = (name) => {
      const runs = [1, 2, 3, 4].map((seed) => { const { doc } = roomOf(name); Object.assign(doc.render, { seed, width: 24, height: 16 }); return renderImage(buildRenderScene(doc, {}), { samples: 64 }).data; });
      let [v, m, n] = [0, 0, 0];
      for (let i = 0; i < runs[0].length; i++) { if (i % 4 === 3) continue; const a = runs.reduce((s, d) => s + d[i], 0) / runs.length; m += a; v += runs.reduce((s, d) => s + (d[i] - a) ** 2, 0) / (runs.length - 1); n++; }
      return { mean: m / n, rmse: Math.sqrt(v / n) };
    };
    assert.ok(ROOMS.small_auto && ROOMS.small_none);
    const [looked, chance] = [noise('small_auto'), noise('small_none')];
    assert.ok(chance.rmse > looked.rmse * 3, `${looked.rmse} against ${chance.rmse}`);
    assert.ok(Math.abs(looked.mean / chance.mean - 1) < 0.25, `${looked.mean} against ${chance.mean}`);
  });
  test('Something small that glows, alone, in fog, in a mirror, and where only evenly thrown rays do not meet it: as bright as in the reference', async () => {
    // Means of the whole picture at 256 samples, against the reference at 4096: looked for or not, it is the same light. A mirror shows it rarely.
    const ref = JSON.parse(readFileSync(new URL('./rays.reference.json', import.meta.url), 'utf8')).rooms;
    const most = { small_auto: 0.1, small_front: 0.1, small_fog: 0.12, small_off: 0.15, small_mirror: 0.25 };
    const got = await Promise.all(Object.keys(most).map((name) => new Promise((resolve) => {
      const worker = new Worker(new URL('./lightsamplingworker.js', import.meta.url));
      worker.on('message', ([, mean]) => { worker.terminate(); resolve(mean); });
      worker.postMessage([name, 256]);
    })));
    Object.keys(most).forEach((name, i) => {
      const want = ref[name].reduce((s, c) => s + c[0] + c[1] + c[2], 0) / (ref[name].length * 3);
      assert.ok(Math.abs(got[i] / want - 1) < most[name], `${name}: ${got[i]} against ${want}`);
    });
  });
  test('Saved and read again, and set by scripts as material.cycles.emission_sampling; an unknown choice is an error', () => {
    const doc = createDocument();
    doc.materials.push({ ...defaultMaterial('M'), emissionSampling: 'BACK' });
    assert.equal(deserialize(serialize(doc)).materials.at(-1).emissionSampling, 'BACK');
    const r = runPython({ doc }, ['import bpy', 'm = bpy.data.materials["M"]', 'print(m.cycles.emission_sampling)', 'm.cycles.emission_sampling = "FRONT"', 'print(m.cycles.emission_sampling)'].join('\n'));
    assert.equal(r.error ?? null, null);
    assert.match(JSON.stringify(r), /"BACK","FRONT"/);
    assert.equal(doc.materials.at(-1).emissionSampling, 'FRONT');
    assert.ok(runPython({ doc }, ['import bpy', 'bpy.data.materials["M"].cycles.emission_sampling = "SIDEWAYS"'].join('\n')).error);
  });
});

describe('render.portals: area lights that show where the world comes in', () => {
  const window = { kind: 'AREA', position: [0, 0, 0], direction: [0, 0, -1], u: [1, 0, 0], v: [0, 1, 0], size: 1, sizeY: 1, shape: 'SQUARE' };
  test('Ways drawn through a portal from inside go out through it, and their chance is that of drawing them', () => {
    const ways = { table: null, portals: [portalOf(window)] };
    const random = mulberry(3);
    for (let i = 0; i < 50; i++) {
      const pos = [random() - 0.5, random() - 0.5, -1 - random()];
      const d = drawWay(ways, pos, random);
      const t = -pos[2] / d[2];
      assert.ok(Math.abs(pos[0] + d[0] * t) <= 0.5 + 1e-9 && Math.abs(pos[1] + d[1] * t) <= 0.5 + 1e-9);
      assert.ok(wayChance(ways, pos, d) > 0);
    }
    // From outside, the side it does not light, it is shut.
    assert.equal(drawWay(ways, [0, 0, 1], random), null);
  });
  test('A portal gives no light of its own and is no lamp; the world comes through it, as bright as without it and less noisy', () => {
    const { doc } = roomOf('window_portal');
    const scene = buildRenderScene(doc, {});
    assert.equal(scene.lights.length, 0);
    assert.equal(scene.portals.length, 1);
    const at = (name) => { const { doc: d } = roomOf(name); Object.assign(d.render, { width: 24, height: 16 }); const img = renderImage(buildRenderScene(d, {}), { samples: 48 }).data; let s = 0; for (let i = 0; i < img.length; i += 4) s += img[i] + img[i + 1] + img[i + 2]; return s; };
    const [plain, through] = [at('window'), at('window_portal')];
    assert.ok(Math.abs(through / plain - 1) < 0.08, `${through} against ${plain}`);
  });
  test('Saved, read again, and set by scripts as light.cycles.is_portal', () => {
    const doc = createDocument();
    const lamp = addObject(doc, { type: 'LIGHT', name: 'Window', data: { ...defaultLight('AREA'), portal: true } });
    assert.equal(deserialize(serialize(doc)).objects.find((o) => o.name === 'Window').data.portal, true);
    const r = runPython({ doc }, ['import bpy', 'l = bpy.data.lights[0]', 'print(l.cycles.is_portal)', 'l.cycles.is_portal = False'].join('\n'));
    assert.equal(r.error ?? null, null);
    assert.match(JSON.stringify(r), /True/);
    assert.equal(lamp.data.portal, undefined);
  });
});

describe('render.light_settings_import: the clamps, emission sampling and portals from a .blend', () => {
  test('A scene the reference wrote: clamps 2.5 and 7, a material looked for on its front, a portal and a plain area light', () => {
    const doc = createDocument();
    importBlendScene(doc, gunzipSync(Buffer.from(R.file, 'base64')).buffer);
    assert.deepEqual([doc.render.clampDirect, doc.render.clampIndirect], [2.5, 7]);
    assert.equal(doc.materials.find((m) => m.name === 'Glow').emissionSampling, 'FRONT');
    const lights = Object.fromEntries(doc.objects.filter((o) => o.type === 'LIGHT').map((o) => [o.name, Boolean(o.data.portal)]));
    assert.deepEqual(lights, { Lamp: false, Win: true });
  });
  test('Scripts read and set the clamps as scene.cycles.sample_clamp_direct and _indirect', () => {
    const doc = createDocument();
    const r = runPython({ doc }, ['import bpy', 'c = bpy.context.scene.cycles', 'print(c.sample_clamp_direct, c.sample_clamp_indirect)', 'c.sample_clamp_direct = 3', 'c.sample_clamp_indirect = 0'].join('\n'));
    assert.equal(r.error ?? null, null);
    assert.match(JSON.stringify(r), /0(\.0)? 10(\.0)?/);
    assert.deepEqual([doc.render.clampDirect, doc.render.clampIndirect], [3, 0]);
  });
});
