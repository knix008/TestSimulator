// What was baked survives saving and opening, in the project's text or in files beside it, and costs the steps of undo nothing.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openText, packText, packValue, openValue } from '../../src/core/cachepack.js';
import { cachePlaces, cacheFile, projectText, settleStored, takeStored, unwritten } from '../../src/core/cachestore.js';
import { addObject, appendDocument, createDocument, deserialize, evaluatedMesh, setFrame } from '../../src/core/doc.js';
import { canvasSurfaces, paintKey } from '../../src/core/dynpaint.js';
import { bakeParts, freePart, partState } from '../../src/core/fluidparts.js';
import { putFile, whenFileWanted } from '../../src/core/gn/files.js';
import { History } from '../../src/core/history.js';
import { createMesh, cubeMesh } from '../../src/core/mesh.js';
import { bakeParticles, defaultCloth, defaultParticles, defaultRigidBody, defaultSoftBody, particlesAt } from '../../src/core/physics.js';
import { bakeEverything } from '../../src/core/physicsops.js';
import { activeCacheOf, addCache, cachedOf, runCache, settleCaches } from '../../src/core/pointcaches.js';
import { defaultDynamicPaint, defaultLiquidDomain, defaultLiquidFlow, defaultSmokeDomain, defaultSmokeFlow, guideCache, liquidMeshAt, simCache } from '../../src/core/simulation.js';

const near = (a, b, limit = 1e-5, at = '') => {
  if (typeof a === 'number' && typeof b === 'number') { assert.ok(Math.abs(a - b) <= limit * Math.max(1, Math.abs(a)) || Object.is(a, b), `${at}: ${a} / ${b}`); return; }
  if (a === null || typeof a !== 'object') { assert.equal(a, b, at); return; }
  if (a instanceof Map) { near([...a], [...b], limit, at); return; }
  assert.equal(a.constructor, b?.constructor, at);
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), at);
  for (const k of Object.keys(a)) near(a[k], b[k], limit, `${at}.${k}`);
};
const scene = (end = 6) => { const doc = createDocument(); doc.frameStart = 1; doc.frameEnd = end; doc.frame = 1; return doc; };
const open = (text) => { const doc = deserialize(text); takeStored(doc); settleCaches(doc); return doc; };
const grid = (n = 5) => createMesh(Array.from({ length: n * n }, (_, i) => [(i % n) / (n - 1) * 2 - 1, Math.floor(i / n) / (n - 1) * 2 - 1, 0]), Array.from({ length: (n - 1) ** 2 }, (_, i) => { const a = Math.floor(i / (n - 1)) * n + (i % (n - 1)); return [a, a + 1, a + n + 1, a + n]; }));
const entry = (doc, obj, kind) => cachedOf(doc, obj).find((e) => e.kind === kind);
const sheet = (doc, more) => addObject(doc, { type: 'MESH', name: 'Sheet', data: grid(), location: [0, 0, 2], ...more });

describe('caches in a file', () => {
  test('cache pack: any value comes back as it was, numbers in single precision', () => {
    const value = { a: [1, 2, 3], b: Array.from({ length: 20 }, (_, i) => i * 0.1), c: Array.from({ length: 20 }, (_, i) => Object.assign([i, i / 3, -i], { index: i, velocity: [0.5, i, 1], age: i ? undefined : 2 })), d: new Map([[3, new Float32Array([1.5, 2])], ['x', null]]), e: [NaN, Infinity, -0], f: new Uint8Array(100), g: [], h: {}, big: Array.from({ length: 9 }, (_, i) => 2 ** 40 + i), under: [-70000, 1, 2, 3, 4, 5, 6, 7, 8], t: 'ㄱ"\\', u: undefined, v: [[], [1], [1, 2], [], [], [], [], [], []] };
    near(value, openText(packText(value)), 1e-6);
    assert.throws(() => openValue(packValue([1, 2, 3]).slice(0, 12)));
    assert.throws(() => openText(btoa('not a cache at all')));
  });

  test('cache save: cloth, soft body, particles, paint and rigid bodies come back baked, the inactive caches too', () => {
    const doc = scene();
    const cloth = sheet(doc, { cloth: defaultCloth() });
    const soft = sheet(doc, { name: 'Soft', softBody: defaultSoftBody(), location: [4, 0, 2] });
    const source = sheet(doc, { name: 'Source', location: [8, 0, 1], particles: [{ ...defaultParticles(), count: 40, start: 1, end: 4 }] });
    const body = addObject(doc, { type: 'MESH', name: 'Body', data: cubeMesh(), location: [12, 0, 5], rigidBody: { ...defaultRigidBody(), type: 'ACTIVE' } });
    const canvas = sheet(doc, { name: 'Canvas', location: [0, 8, 0], dynamicPaint: { ...defaultDynamicPaint('CANVAS'), name: 'Surface' } });
    addObject(doc, { type: 'MESH', name: 'Brush', data: cubeMesh(), location: [0, 8, 0], dynamicPaint: defaultDynamicPaint('BRUSH') });
    const all = [[cloth, 'CLOTH'], [soft, 'SOFT_BODY'], [source, 'PARTICLES'], [body, 'RIGID_BODY'], [canvas, 'DYNAMIC_PAINT']];
    for (const [o, kind] of all) {
      runCache(entry(doc, o, kind), { bake: true });
      addCache(entry(doc, o, kind));
      const second = activeCacheOf(entry(doc, o, kind));
      second.start = 2; second.end = 4;
      runCache(entry(doc, o, kind), { bake: true });
    }
    const looks = (d) => [1, 3, 5].map((f) => { setFrame(d, f); settleCaches(d); const by = (name) => d.objects.find((o) => o.name === name); return { cloth: evaluatedMesh(d, by('Sheet')).verts, soft: evaluatedMesh(d, by('Soft')).verts, points: particlesAt(d, by('Source'), by('Source').particles[0], f), body: by('Body').cache.transform[Math.min(4, f)], paint: simCache.get(paintKey(by('Canvas'), 0)).frames[Math.min(4, Math.max(2, f))] }; });
    const second = looks(doc);
    const choose = (d, i) => { for (const [o, kind] of all) entry(d, d.objects.find((x) => x.id === o.id), kind).holder.activeCache = i; settleCaches(d); };
    choose(doc, 0);
    const first = [1, 3, 5].map((f) => { setFrame(doc, f); return evaluatedMesh(doc, cloth).verts; });
    choose(doc, 1);
    const { text, left } = projectText(doc);
    assert.deepEqual(left, []);
    assert.ok(!text.includes('"cloth":{"1":[['));
    const back = open(text);
    assert.equal(back.simCaches, undefined);
    near(second, looks(back));
    choose(back, 0);
    near(first, [1, 3, 5].map((f) => { setFrame(back, f); return evaluatedMesh(back, back.objects[0]).verts; }));
    // Saved once more without having looked at them, and again.
    const again = open(projectText(open(projectText(back).text)).text);
    near(second, (choose(again, 1), looks(again)));
    for (const [o, kind] of all) assert.ok(entry(again, again.objects.find((x) => x.id === o.id), kind).holder.caches.every((c) => c.baked));
  });

  test('cache save: what Bake All Simulations made is kept without a list of caches', () => {
    const doc = scene();
    sheet(doc, { cloth: defaultCloth() });
    const source = sheet(doc, { name: 'Source', location: [8, 0, 1], particles: [{ ...defaultParticles(), count: 40, start: 1, end: 4 }] });
    addObject(doc, { type: 'MESH', name: 'Body', data: cubeMesh(), location: [12, 0, 5], rigidBody: { ...defaultRigidBody(), type: 'ACTIVE' } });
    bakeEverything(doc);
    const back = open(projectText(doc).text);
    near(doc.objects[0].cache.cloth, back.objects[0].cache.cloth);
    near(doc.objects[2].cache.transform, back.objects[2].cache.transform);
    near(source.cache.particles.get(source.particles[0]).frames, back.objects[1].cache.particles.get(back.objects[1].particles[0]).frames);
  });

  test('cache save: fluids come back piece by piece, and go on from there', () => {
    const doc = scene(4);
    const flow = { type: 'MESH', data: cubeMesh(), scale: [0.4, 0.4, 0.4] };
    const smoke = addObject(doc, { type: 'MESH', name: 'Smoke', data: cubeMesh(), scale: [2, 2, 2], smoke: { ...defaultSmokeDomain(), res: 12, noise: true, cacheType: 'MODULAR' } });
    addObject(doc, { ...flow, name: 'Flow', smokeFlow: defaultSmokeFlow() });
    const liquid = addObject(doc, { type: 'MESH', name: 'Liquid', data: cubeMesh(), location: [10, 0, 0], scale: [2, 2, 2], fluid: { ...defaultLiquidDomain(), res: 10, foam: true, cacheType: 'MODULAR' } });
    addObject(doc, { ...flow, name: 'Drop', location: [10, 0, 0], fluidFlow: { ...defaultLiquidFlow(), kind: 'GEOMETRY' } });
    bakeParts(doc, smoke);
    bakeParts(doc, liquid, ['data']);
    const held = { smoke: simCache.get(smoke.id), liquid: simCache.get(liquid.id) };
    const { text } = projectText(doc);
    const back = open(text);
    const [s, l] = [back.objects.find((o) => o.name === 'Smoke'), back.objects.find((o) => o.name === 'Liquid')];
    assert.notEqual(simCache.get(s.id), held.smoke);
    near(held.smoke, simCache.get(s.id));
    assert.deepEqual([partState(l, 'data'), partState(l, 'mesh')], ['DONE', 'NONE']);
    assert.ok(freePart(s, 'noise'));
    assert.deepEqual(simCache.get(s.id).n, [12, 12, 12]);
    bakeParts(back, l);
    assert.equal(partState(l, 'mesh'), 'DONE');
    const mesh = liquidMeshAt(back, l, 3);
    const third = open(projectText(back).text);
    near(mesh, simCache.get(l.id).meshes.get(3));
    assert.equal(partState(third.objects.find((o) => o.name === 'Smoke'), 'noise'), 'NONE');
    // A file without them opens without them, whatever this session still had.
    const bare = JSON.parse(text); bare.simCaches = [];
    open(JSON.stringify(bare));
    assert.ok(!simCache.has(s.id) && !guideCache.has(s.id));
  });

  test('cache save: appended objects bring their caches under their new names', () => {
    const doc = scene(4);
    sheet(doc, { cloth: defaultCloth() });
    const smoke = addObject(doc, { type: 'MESH', name: 'Smoke', data: cubeMesh(), scale: [2, 2, 2], smoke: { ...defaultSmokeDomain(), res: 10 } });
    bakeEverything(doc);
    const was = simCache.get(smoke.id);
    const other = deserialize(projectText(doc).text);
    const baked = other.simCaches; delete other.simCaches;
    const into = scene(4);
    const added = appendDocument(into, other, { placed: (remap) => takeStored(into, baked, (id) => remap.get(id)) });
    assert.notEqual(added[1].id, smoke.id);
    near(was.frames[4].density ?? was.frames[4], simCache.get(added[1].id).frames[4].density ?? simCache.get(added[1].id).frames[4]);
    near(doc.objects[0].cache.cloth, added[0].cache.cloth);
    assert.equal(simCache.get(smoke.id), was);
  });

  test('cache on disk: files beside the project, read when they are there, the project kept when they are not', async () => {
    const disk = new Map();
    let project = 'C:/one/';
    cachePlaces((p) => (p.startsWith('//') ? project + p.slice(2) : p));
    const real = (p) => (p.startsWith('//') ? project + p.slice(2) : p);
    let reads = true;
    const asked = new Set();
    whenFileWanted(() => setTimeout(async () => { const { wantedPaths } = await import('../../src/core/gn/files.js'); for (const p of [...wantedPaths]) { asked.add(p); const bytes = reads && disk.get(real(p)); putFile(p, bytes || null, bytes ? null : 'not there'); } }));
    try {
      const doc = scene();
      const cloth = sheet(doc, { cloth: defaultCloth() });
      runCache(entry(doc, cloth, 'CLOTH'), { bake: true });
      Object.assign(activeCacheOf(entry(doc, cloth, 'CLOTH')), { target: 'DISK', directory: '//caches' });
      // Before the files are written the text holds the frames itself.
      assert.ok(!Array.isArray(JSON.parse(projectText(doc).text).simCaches[0].frames));
      const work = unwritten(doc);
      assert.equal(work[0].files.length, 6);
      assert.match(work[0].files[0][0], /^\/\/caches\/Sheet_cloth_\w+_000001\.simcache$/);
      for (const [path, bytes] of work[0].files) disk.set(real(path), bytes);
      work[0].written();
      assert.equal(unwritten(doc).length, 0);
      const { text } = projectText(doc);
      const record = JSON.parse(text).simCaches[0];
      assert.deepEqual(record.frames, [1, 2, 3, 4, 5, 6]);
      assert.ok(disk.has(real(cacheFile(record, 3))));
      const back = open(text);
      assert.equal(back.objects[0].cache?.cloth, undefined);
      assert.ok(activeCacheOf(entry(back, back.objects[0], 'CLOTH')).baked);
      await settleStored(back);
      near(cloth.cache.cloth, back.objects[0].cache.cloth);
      assert.equal(unwritten(back).length, 0);
      project = 'C:/two/';
      assert.equal(unwritten(back)[0].files.length, 6);
      // Files that cannot be read: nothing is shown, and nothing is lost from the project.
      reads = false;
      const lost = open(text);
      await settleStored(lost);
      settleCaches(lost);
      assert.equal(lost.objects[0].cache?.cloth, undefined);
      near(JSON.parse(text).simCaches, JSON.parse(projectText(lost).text).simCaches);
    } finally { cachePlaces((p) => p); whenFileWanted(null); }
  });

  test('cache undo: a step holds none of the frames, and brings the right ones back', () => {
    const doc = scene(40);
    const cloth = sheet(doc, { cloth: defaultCloth() });
    bakeEverything(doc);
    const held = cloth.cache.cloth;
    const history = new History();
    history.reset(doc);
    assert.ok(history.current.text.length < 20000, String(history.current.text.length));
    doc.objects[0].location = [1, 1, 1];
    history.push(doc, 'Move');
    cloth.cache = {};
    history.push(doc, 'Free');
    history.back();
    assert.equal(history.document().objects[0].cache.cloth, held);
    history.back();
    assert.equal(history.document({ trust: true }).objects[0].cache.cloth, held);
    near(held, JSON.parse(history.textNow()).objects[0].cache.cloth, 1e-12);
    for (let i = 0; i < 70; i++) { doc.objects[0].location = [i, 0, 0]; history.push(doc, 'Move'); }
    assert.equal(history.baked.size, 0);
  });
});
