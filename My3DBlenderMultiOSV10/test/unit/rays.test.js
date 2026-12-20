// Which rays meet an object, and lamps that bounced rays meet as well as they are looked for: against the reference, room by room, and in numbers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { cpus } from 'node:os';
import { importBlendScene } from '../../src/core/blendscene.js';
import { addObject, createDocument, defaultLight, defaultMaterial, deserialize, serialize } from '../../src/core/doc.js';
import { lobeDraw, lobeValue, makeLobes } from '../../src/core/lobes.js';
import { cubeMesh, v3 } from '../../src/core/mesh.js';
import { buildRenderScene, mulberry, renderImage } from '../../src/core/pathtracer.js';
import { runPython } from '../../src/core/python.js';
import { ALL_RAYS, RAY, bitsOf, lampSeen, meetsRay, rayBits, readRays, setMeetsRay, shareOf } from '../../src/core/rays.js';
import { setLayerFlag } from '../../src/core/viewlayers.js';
import { ROOMS, apart } from './raysroom.js';

const R = JSON.parse(readFileSync(new URL('./rays.reference.json', import.meta.url), 'utf8'));
const bright = (img) => { let sum = 0; for (let i = 0; i < img.data.length; i += 4) sum += img.data[i] + img.data[i + 1] + img.data[i + 2]; return (sum / img.data.length) * 4 / 3; };

/** The rooms, some at a time: name → a promise of its blocks. */
function drawRooms(samples) {
  const [left, done] = [Object.keys(ROOMS).filter((name) => !NOISY.has(name)), {}];
  const drawn = Object.fromEntries(left.map((name) => [name, new Promise((resolve) => { done[name] = resolve; })]));
  for (let i = 0; i < Math.min(8, Math.max(1, cpus().length - 2)); i++) {
    const worker = new Worker(new URL('./raysworker.js', import.meta.url));
    const next = () => { const name = left.shift(); if (name) worker.postMessage([name, samples]); else worker.terminate(); };
    worker.on('message', ([name, blocks]) => { done[name](blocks); next(); });
    next();
  }
  return drawn;
}
// Looser where bright specks are rare but strong, and for rooms with little light, or lit through a window only.
const LOOSE = { no_mis: [0.14, 0.12], no_mis_mirror: [0.08, 0.06], lamps_diffuse: [0.15, 0.1], receive: [0.11, 0.05], bounces0: [0.07, 0.05], fog_bounces0: [0.08, 0.05], window: [0.15, 0.08], window_portal: [0.1, 0.05], window_small_portal: [0.12, 0.05] };
// A speck that glows is a few blocks' noise at so few samples: lightsampling.test.js weighs those rooms whole, with many.
const NOISY = new Set(['small_auto', 'small_none', 'small_front', 'small_back', 'small_mirror', 'small_fog', 'small_off']);
describe('rays: a room as bright as in the reference, block by block', () => {
  const rooms = drawRooms(32);
  for (const [name, [title]] of Object.entries(ROOMS)) {
    if (NOISY.has(name)) continue;
    test(title, async () => {
      const [off, more] = LOOSE[name] ?? [0.06, 0.035];
      const got = apart(await rooms[name], R.rooms[name]);
      assert.ok(got.off < off, `${(got.off * 100).toFixed(1)} % of the light is elsewhere`);
      assert.ok(Math.abs(got.more) < more, `${(got.more * 100).toFixed(1)} % too much light`);
      assert.ok(got.alpha < 0.05, `cover off by ${got.alpha}`);
    });
  }
});

/** A grey ceiling looked at from below, lit by a wide lamp near it. */
function wall(change = () => {}, roughness = 0.3) {
  const doc = createDocument();
  const m = { ...defaultMaterial('m'), baseColor: [0.6, 0.6, 0.6], metallic: 0.5, roughness };
  doc.materials.push(m);
  const floor = addObject(doc, { type: 'MESH', name: 'Floor', location: [0, 0, -0.5], scale: [20, 20, 1], data: cubeMesh(1), materials: [m.id] });
  const lamp = addObject(doc, { type: 'LIGHT', name: 'Lamp', location: [0, 1, 1], data: { ...defaultLight('AREA'), energy: 20, size: 2 } });
  const cam = addObject(doc, { type: 'CAMERA', name: 'Cam', location: [0, -2, 2], rotation: [45, 0, 0], data: { kind: 'PERSP', lens: 50, sensor: 36 } });
  doc.activeCamera = cam.id;
  Object.assign(doc.world, { color: [0, 0, 0], strength: 0 });
  Object.assign(doc.render, { width: 12, height: 12, percent: 100, bounces: 3 });
  change({ doc, floor, lamp });
  return doc;
}
const shot = (doc, samples) => renderImage(buildRenderScene(doc, {}), { samples });

describe('rays: lamps found in two ways', () => {
  test('A lamp that rays meet as well is as bright as one that is only looked for', () => {
    const both = bright(shot(wall(), 250));
    const one = bright(shot(wall(({ lamp }) => { lamp.data.multipleImportance = false; }), 1200));
    assert.ok(both > 0.1 && Math.abs(both / one - 1) < 0.02, `${both} and ${one}`);
  });
  test('Meeting lamps takes most of the noise out of a smooth surface', () => {
    const spread = (change) => { const doc = wall(change, 0.12); const a = shot(doc, 24).data; doc.render.seed = 77; const b = shot(doc, 24).data; return Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length); };
    const [both, one] = [spread(() => {}), spread(({ lamp }) => { lamp.data.multipleImportance = false; })];
    assert.ok(both * 2 < one, `${both} and ${one}`);
  });
  test('The two ways share every direction between them, and one that goes nowhere else has it all', () => {
    for (const [a, b] of [[1, 2], [0.01, 5], [3, 3], [1e-9, 1]]) assert.ok(Math.abs(shareOf(a, b) + shareOf(b, a) - 1) < 1e-12);
    assert.deepEqual([shareOf(3, 3), shareOf(Infinity, 5), shareOf(5, Infinity), shareOf(2, 0), shareOf(0, 2)], [0.5, 1, 0, 1, 0]);
  });
  test('Every kind of surface draws its ways as often as it says', () => {
    const n = [0, 0, 1];
    const view = v3.norm([0.5, 0.2, 0.8]);
    const plain = { baseColor: [0.7, 0.5, 0.3], metallic: 0, transmission: 0, specular: 0.5, roughness: 0.5, ior: 1.45 };
    const kinds = {
      plain, metal: { ...plain, metallic: 1 }, long: { ...plain, metallic: 1, anisotropic: 0.7 }, glass: { ...plain, transmission: 1, specular: 0, roughness: 0.8 }, coat: { ...plain, coat: 1, coatRoughness: 0.4, coatIor: 1.5 }, sheen: { ...plain, sheen: 1, sheenTint: [1, 1, 1], sheenRoughness: 0.4 }, thin: { ...plain, translucent: 0.6 },
      beckmann: { ...plain, metallic: 1, distribution: 'BECKMANN' }, shirley: { ...plain, metallic: 1, distribution: 'ASHIKHMIN_SHIRLEY' }, toon: { ...plain, toon: { size: 0.5, smooth: 0.3 } },
    };
    for (const [name, surf] of Object.entries(kinds)) {
      const random = mulberry(5);
      const set = makeLobes(surf, n, view);
      // Octants of where the ways go: counted, and added up over directions picked evenly.
      const [seen, said] = [new Float64Array(8), new Float64Array(8)];
      const part = (d) => (d[0] > 0 ? 1 : 0) + (d[1] > 0 ? 2 : 0) + (d[2] > 0 ? 4 : 0);
      const N = 40000;
      for (let i = 0; i < N; i++) {
        const s = lobeDraw(set, random);
        if (s?.d) { seen[part(s.d)] += 1 / N; assert.ok(s.chance > 0, `${name}: a way drawn with no chance`); }
        const z = 1 - 2 * random(); const a = 2 * Math.PI * random(); const q = Math.sqrt(1 - z * z);
        const d = [q * Math.cos(a), q * Math.sin(a), z];
        for (const lobe of set.lobes) if (lobe.at(d)?.some((x) => x > 0)) said[part(d)] += ((lobe.pick / set.pick) * lobe.chance(d) * 4 * Math.PI) / N;
      }
      seen.forEach((x, i) => assert.ok(Math.abs(x - said[i]) < 0.02 + 0.08 * x, `${name}, octant ${i}: ${x} and ${said[i]}`));
    }
  });
  test('Light looked for where a mirror would find it too counts for less, what is even keeps its share', () => {
    const set = makeLobes({ baseColor: [1, 1, 1], metallic: 1, roughness: 0.2 }, [0, 0, 1], [0, 0, 1]);
    const alone = lobeValue(set, [0, 0, 1]).spec[0];
    const little = lobeValue(set, [0, 0, 1], { chance: 1e-3 }).spec[0];
    assert.ok(alone > 1 && little < alone * 1e-3);
    assert.equal(lobeValue(set, [0, 0, 1], { rays: RAY.DIFFUSE }).spec[0], 0);
  });
  test('No bounce at all still has the light straight from a lamp', () => {
    const doc = wall(({ doc: d }) => { d.render.bounces = 0; });
    assert.ok(bright(shot(doc, 40)) > 0.1);
  });
});

describe('rays: what is kept, and where it comes from', () => {
  test('Things are met by every ray, lamps by all but the camera’s, and only what differs is kept', () => {
    const [box, lamp] = [{ type: 'MESH' }, { type: 'LIGHT' }];
    assert.deepEqual([rayBits(box), rayBits(lamp)], [ALL_RAYS, ALL_RAYS & ~RAY.CAMERA]);
    setMeetsRay(box, 'glossy', false);
    setMeetsRay(lamp, 'camera', true);
    assert.deepEqual([box.rays, lamp.rays, meetsRay(box, 'glossy')], [{ glossy: false }, { camera: true }, false]);
    setMeetsRay(box, 'glossy', true);
    assert.ok(!('rays' in box));
  });
  test('Light through a thin sheet is of two kinds: a thing is met by either, a lamp only by both', () => {
    const bits = bitsOf('DIFFUSE', true);
    assert.equal(bits, RAY.DIFFUSE | RAY.TRANSMISSION);
    assert.deepEqual([lampSeen(ALL_RAYS, bits), lampSeen(ALL_RAYS & ~RAY.TRANSMISSION, bits), bitsOf('TRANSMISSION', true)], [true, false, RAY.TRANSMISSION]);
  });
  test('A scene in which every ray meets everything carries no list of it, and a document saves what was set', () => {
    const doc = wall();
    assert.equal(buildRenderScene(doc, {}).triRays, null);
    setMeetsRay(doc.objects[0], 'shadow', false);
    const again = deserialize(serialize(doc));
    assert.deepEqual(again.objects[0].rays, { shadow: false });
    assert.deepEqual([...new Set(buildRenderScene(again, {}).triRays)], [ALL_RAYS & ~RAY.SHADOW]);
  });
  test('A copy is met by what meets both it and the one that makes it; indirect only leaves out the camera', () => {
    const doc = createDocument();
    doc.collections.push({ id: 'C', name: 'C', parent: 'col_root' });
    const a = addObject(doc, { type: 'MESH', name: 'A', data: cubeMesh(1), materials: [] });
    setMeetsRay(a, 'glossy', false);
    const p = addObject(doc, { type: 'MESH', name: 'P', data: cubeMesh(1), materials: [], instancing: { mode: 'VERTS' } });
    setMeetsRay(p, 'diffuse', false);
    a.parent = p.id;
    const bits = new Set(buildRenderScene(doc, {}).triRays);
    assert.ok(bits.has(ALL_RAYS & ~RAY.GLOSSY & ~RAY.DIFFUSE), [...bits].join());
    const other = wall(({ doc: d, floor }) => { setLayerFlag(d, floor.collection ?? 'col_root', 'indirectOnly', true); });
    assert.deepEqual([...new Set(buildRenderScene(other, {}).triRays)], [ALL_RAYS & ~RAY.CAMERA]);
  });
  test('Scripts read and set the kinds, and a light’s bounces', () => {
    const doc = wall();
    const r = runPython({ doc }, ['import bpy', 'o = bpy.data.objects["Floor"]', 'l = bpy.data.objects["Lamp"]', 'print(o.visible_glossy, l.visible_camera, l.data.cycles.max_bounces)', 'o.visible_glossy = False', 'o.visible_volume_scatter = False', 'l.visible_camera = True', 'l.data.cycles.max_bounces = 2', 'l.data.cycles.use_multiple_importance_sampling = False'].join('\n'));
    assert.equal(r.error ?? null, null);
    assert.match(String(r.output ?? r.out ?? ''), /True False 1024/);
    const [floor, lamp] = ['Floor', 'Lamp'].map((x) => doc.objects.find((o) => o.name === x));
    assert.deepEqual([floor.rays, lamp.rays, lamp.data.maxBounces, lamp.data.multipleImportance], [{ glossy: false, volume: false }, { camera: true }, 2, false]);
  });
  test('A .blend brings them along', () => {
    const doc = createDocument();
    doc.objects = [];
    importBlendScene(doc, new Uint8Array(gunzipSync(Buffer.from(R.file, 'base64'))));
    const of = (name) => doc.objects.find((o) => o.name === name);
    assert.deepEqual([of('Box').rays, of('Lamp').rays, of('Usual').rays], [{ camera: false, volume: false, shadow: false }, { camera: true, glossy: false }, undefined]);
    assert.deepEqual([of('Lamp').data.maxBounces, of('Lamp').data.multipleImportance, of('Usual').data.maxBounces ?? 1024], [3, false, 1024]);
  });
  test('Files from before 3.00 keep the kinds in settings of the renderer', () => {
    const [box, lamp, now] = [{ type: 'MESH' }, { type: 'LIGHT' }, { type: 'LIGHT' }];
    readRays(box, 8 | 16, 293, new Map([['glossy', 0], ['scatter', 0], ['camera', 1]]));
    readRays(lamp, 0, 293, null);
    readRays(now, 0, 405, null);
    assert.deepEqual([box.rays, lamp.rays, now.rays], [{ glossy: false, volume: false }, undefined, { camera: true }]);
  });
});
