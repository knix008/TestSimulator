// What the graphics card's side of the compositor and the real-time renderer keep to when there is no card: the same pictures from the CPU, settings
// that leave old documents as they were, and light probes as data. Drawing itself is checked in test/e2e/realtime-check.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addObject, createDefaultScene, createDocument, defaultMaterial, deserialize, serialize } from '../../src/core/doc.js';
import { PROBE_KINDS, REALTIME_DEFAULTS, bakedLight, defaultLightProbe, freeBakes, packBake, probeBake, probeData, realtimeSettings, toHalf } from '../../src/core/lightprobes.js';
import { NODE_TYPES, addLink, createNode, defaultShaderGraph, evalCompositor, nodeSockets } from '../../src/core/nodes.js';
import { run } from '../../src/core/ops.js';
import { CPU_NODES, GPU_NODES, evalCompositorGPU, gpuCompositorReport } from '../../src/ui/gpucomp.js';
import { isVaried } from '../../src/ui/realtime-nodes.js';
import { realtimeWanted } from '../../src/ui/realtime.js';

const picture = (width, height) => ({ width, height, data: Float32Array.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 1 : ((i * 37) % 101) / 70)) });
const chain = (...types) => {
  const nodes = types.map((type) => (Array.isArray(type) ? createNode(type[0], 0, 0, type[1]) : createNode(type)));
  return { kind: 'COMPOSITOR', nodes, links: nodes.slice(1).map((to, i) => ({ from: nodes[i].id, out: 'Image', to: to.id, in: 'Image' })) };
};

test('every compositor node is either drawn on the card or named, with the reason, as one for the CPU', () => {
  const types = Object.keys(NODE_TYPES).filter((type) => NODE_TYPES[type].kinds?.includes('COMPOSITOR') && type.startsWith('CMP_'));
  assert.ok(types.length > 60, String(types.length));
  const card = new Set(Object.keys(GPU_NODES));
  for (const type of types) {
    const cpu = CPU_NODES[type];
    assert.ok(card.has(type) !== Boolean(cpu), `${type}: card ${card.has(type)}, CPU ${cpu}`);
    if (cpu) assert.ok(String(cpu).length > 10, `${type} has no reason`);
  }
});

test('without a graphics card the GPU compositor gives the CPU picture, to the bit, and leaves the nodes as they were', () => {
  const before = Object.fromEntries(Object.entries(NODE_TYPES).map(([k, v]) => [k, v.run]));
  const graph = chain('CMP_RENDER_LAYERS', ['CMP_BLUR', { Size: [3, 3, 0] }], 'CMP_GLARE', 'CMP_OUTPUT');
  const source = picture(24, 16);
  const [cpu, gpu] = [evalCompositor(graph, source), evalCompositorGPU(graph, source)];
  assert.deepEqual([gpu.width, gpu.height], [24, 16]);
  assert.deepEqual(gpu.data, cpu.data);
  assert.ok(cpu.data.some((v, i) => Math.abs(v - source.data[i]) > 0.05), 'the tree does something');
  assert.ok(gpuCompositorReport().unavailable, 'it says why the card is not used');
  for (const [k, run] of Object.entries(before)) assert.equal(NODE_TYPES[k].run, run, k);
});

test('a document has its real-time settings off and its compositor on the CPU, also one saved before there were any', () => {
  const doc = createDefaultScene();
  assert.equal(doc.render.compositorDevice, 'CPU');
  for (const key of ['reflections', 'ambientOcclusion', 'contactShadows', 'worldLight']) assert.equal(doc.render.realtime[key], false, key);
  assert.equal(realtimeWanted(doc), false, 'the view draws as it always did');
  const old = JSON.parse(serialize(doc));
  delete old.render.realtime; delete old.render.compositorDevice;
  const opened = deserialize(JSON.stringify(old));
  assert.deepEqual(realtimeSettings(opened), REALTIME_DEFAULTS);
  assert.equal(realtimeWanted(opened), false);
  assert.equal(realtimeWanted(opened, { rendering: true }), false);
});

test('the full real-time renderer is asked for by each thing that needs it, and only by that', () => {
  const wanted = (change) => { const doc = createDefaultScene(); change(doc); return [realtimeWanted(doc), realtimeWanted(doc, { rendering: true })]; };
  for (const key of ['reflections', 'ambientOcclusion', 'contactShadows', 'worldLight']) assert.deepEqual(wanted((doc) => { doc.render.realtime[key] = true; }), [true, true], key);
  assert.deepEqual(wanted((doc) => { doc.render.realtime.samples = 8; }), [false, true], 'samples are for renders');
  assert.deepEqual(wanted((doc) => addObject(doc, { type: 'LIGHT_PROBE', name: 'P', data: defaultLightProbe('PLANE') })), [true, true], 'a probe');
  const nodes = (varied) => (doc) => {
    const graph = defaultShaderGraph();
    if (varied) { const tex = createNode('TEX_NOISE'); graph.nodes.push(tex); addLink(graph, tex.id, 'Color', graph.nodes.find((n) => n.type === 'BSDF_PRINCIPLED').id, 'Base Color'); }
    const m = { ...defaultMaterial(), useNodes: true, nodes: graph };
    doc.materials.push(m);
    doc.objects[0].materials = [m.id];
  };
  assert.deepEqual(wanted(nodes(true)), [true, true], 'a tree that changes over the surface');
  assert.deepEqual(wanted(nodes(false)), [false, false], 'a tree with one answer everywhere');
  assert.deepEqual(wanted((doc) => { nodes(true)(doc); doc.render.realtime.nodeDetail = 'BAKED'; }), [false, false], 'node detail set to baked');
  assert.equal(isVaried(defaultShaderGraph()), false);
  const picture = defaultShaderGraph();
  const [tex, bend] = [createNode('TEX_IMAGE'), createNode('REROUTE')];
  const bsdf = picture.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
  picture.nodes.push(tex);
  addLink(picture, tex.id, 'Color', bsdf.id, 'Base Color');
  assert.equal(isVaried(picture), false, 'a plain picture is drawn as one');
  tex.muted = true;
  assert.equal(isVaried(picture), false, 'a muted picture is none');
  tex.muted = false;
  picture.nodes.push(bend);
  picture.links = picture.links.filter((l) => l.in !== 'Base Color');
  addLink(picture, tex.id, 'Color', bend.id, nodeSockets(bend).inputs[0].name);
  addLink(picture, bend.id, nodeSockets(bend).outputs[0].name, bsdf.id, 'Base Color');
  assert.equal(isVaried(picture), true, 'one through a reroute is worked out');
});

test('real-time settings and probe data are kept in bounds, and wrong values fall back', () => {
  const doc = createDocument();
  doc.render.realtime = { samples: 99999, steps: 1, edgeFade: 3, thickness: NaN, maxRoughness: 'x', reflections: true };
  const s = realtimeSettings(doc);
  assert.deepEqual([s.samples, s.steps, s.edgeFade, s.thickness, s.maxRoughness, s.reflections, s.aoDistance], [1024, 8, 0.5, 0.2, 0.5, true, 0.5]);
  const v = probeData({ kind: 'VOLUME', resolution: [0, 2.6, 900], bounces: 3.4, clipStart: 5, clipEnd: 1 });
  assert.deepEqual([v.resolution, v.bounces, v.clipEnd > v.clipStart, v.bake], [[4, 3, 64], 3, true, null]);
  assert.equal(probeData({}).kind, 'SPHERE');
  for (const kind of PROBE_KINDS) assert.deepEqual(probeData({ kind }), defaultLightProbe(kind), kind);
});

test('baked light survives packing, saving and opening, to the precision of half floats', () => {
  const half = [[0, 0], [1, 0x3c00], [-2, 0xc000], [65504, 0x7bff], [1e9, 0x7bff], [2 ** -24, 1], [2 ** -14, 0x400], [1.9999, 0x4000]];
  for (const [x, bits] of half) assert.equal(toHalf(x), bits, String(x));
  const res = [2, 3, 2];
  const data = Float32Array.from({ length: 12 * 16 }, (_, i) => Math.sin(i) * 3);
  const doc = createDocument();
  const probe = addObject(doc, { type: 'LIGHT_PROBE', name: 'V', data: { ...defaultLightProbe('VOLUME'), resolution: res, bake: packBake({ res, data }) } });
  const back = probeBake(deserialize(serialize(doc)).objects.find((o) => o.id === probe.id).data);
  assert.deepEqual(back.res, res);
  back.data.forEach((v, i) => assert.ok(Math.abs(v - data[i]) <= Math.abs(data[i]) / 2048 + 1e-7, `${i}: ${v} for ${data[i]}`));
  assert.equal(probeBake({ bake: { res, light: 'AAAA' } }), null, 'a broken bake is none');
  assert.equal(freeBakes(doc.objects), 1);
  assert.equal(probeBake(probe.data), null);
});

test('light from one side comes out of the harmonics with its cosine', () => {
  // Radiance 1 + z over the sphere: a surface facing z gathers π · (1 + 2/3), one facing away π · (1 − 2/3), one on its side π.
  const data = new Float32Array(16);
  const y0 = 0.282095, y1 = 0.488603;
  for (let c = 0; c < 3; c++) { data[c] = y0 * 4 * Math.PI; data[12 + c] = (y1 * 4 * Math.PI) / 3; }
  const at = (n) => bakedLight({ res: [1, 1, 1], data }, [0, 0, 0], n)[0] / Math.PI;
  for (const [n, want] of [[[0, 0, 1], 5 / 3], [[0, 0, -1], 1 / 3], [[1, 0, 0], 1]]) assert.ok(Math.abs(at(n) - want) < 1e-4, `${n}: ${at(n)} for ${want}`);
});

test('light probes are added at the cursor from an operator, and baked light is freed for the subset asked', () => {
  const ctx = { doc: createDefaultScene(), clipboard: null };
  ctx.doc.cursor = [1, 2, 3];
  for (const type of PROBE_KINDS) {
    run(ctx, 'object.lightprobe_add', { type, radius: 2 });
    const o = ctx.doc.objects.at(-1);
    assert.deepEqual([o.type, o.data.kind, o.location, o.scale, ctx.doc.activeId === o.id], ['LIGHT_PROBE', type, [1, 2, 3], [2, 2, 2], true]);
  }
  run(ctx, 'object.lightprobe_add', { type: 'VOLUME' });
  const volumes = ctx.doc.objects.filter((o) => o.data.kind === 'VOLUME');
  const bake = () => packBake({ res: [1, 1, 1], data: new Float32Array(16) });
  for (const o of volumes) o.data.bake = bake();
  run(ctx, 'object.lightprobe_cache_free', { subset: 'ACTIVE' });
  assert.deepEqual(volumes.map((o) => Boolean(o.data.bake)), [true, false]);
  run(ctx, 'object.lightprobe_cache_free', { subset: 'ALL' });
  assert.deepEqual(volumes.map((o) => Boolean(o.data.bake)), [false, false]);
});
