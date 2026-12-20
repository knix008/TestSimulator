// The GPU path tracer's preparation, which needs no graphics card: trees as GLSL, plans, packing. That the pictures agree with the CPU's is for
// test/e2e/gpu-compare.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as docs from '../../src/core/doc.js';
import * as meshes from '../../src/core/mesh.js';
import * as nodes from '../../src/core/nodes.js';
import * as motion from '../../src/core/motion.js';
import { simCache } from '../../src/core/simulation.js';
import * as tracer from '../../src/core/pathtracer.js';
import { LIGHT_PASSES } from '../../src/core/passes.js';
import { GpuUnsupported } from '../../src/ui/gpudevice.js';
import { GLSL_NODES, newBag, untranslated, writeSurface } from '../../src/ui/gpunodes.js';
import '../../src/ui/gpunodetable.js';
import { Picture } from '../../src/ui/gpupicture.js';
import { planPrograms, planScene } from '../../src/ui/gpuplan.js';
import { DataList, cameraRowsAt, packMedia, packPictures, packSceneForGPU, packVolumes } from '../../src/ui/gpuscene.js';
import { SUM_LAYERS } from '../../src/ui/gpushaders.js';
import { surfaceLayout } from '../../src/ui/gpusurface.js';
import { SCENES, caseScene, nodeCases } from '../e2e/gpu-scenes.mjs';

const m = { ...docs, ...nodes, ...meshes, ...tracer, simCache };
const { addLink, createNode } = nodes;
const scene = ({ doc, images }) => { const s = tracer.buildRenderScene(doc, { images }); s.images = images; return s; };
/** A material's tree: each wire as [from, output, to, input]; `nodes` by name. */
function tree(list, wires) {
  const g = { kind: 'SHADER', nodes: [], links: [] };
  const made = Object.fromEntries(Object.entries({ out: ['OUTPUT_MATERIAL'], ...list }).map(([k, [type, values]]) => [k, createNode(type, 0, 0, values)]));
  g.nodes.push(...Object.values(made));
  for (const [a, out, b, input] of wires) addLink(g, made[a].id, out, made[b].id, input);
  return Object.assign(g, { made });
}
const SCENE = { images: {}, layers: {}, places: [], props: {}, clouds: {} };
function written(graph, options = {}) {
  const bag = newBag({ prefix: '', scene: SCENE, ...options });
  assert.equal(writeSurface(bag, graph, 'surface'), true);
  return { bag, text: bag.functions.join('\n') };
}
const balanced = (text) => ['()', '{}', '[]'].every(([a, b]) => text.split(a).length === text.split(b).length);

test('every shader, world and light node has a GLSL translation', () => {
  const missing = Object.entries(nodes.NODE_TYPES).filter(([type, spec]) => spec.kinds.some((k) => k === 'SHADER' || k === 'WORLD') && !spec.output && !['OUTPUT_AOV', 'GROUP', 'NG_INPUT', 'NG_OUTPUT', 'REROUTE', 'FRAME'].includes(type) && !GLSL_NODES[type]).map(([type]) => type);
  assert.deepEqual(missing, []);
});

test('every node and every choice of its menus becomes a program, none of them with holes', () => {
  const cases = nodeCases(m);
  assert.ok(cases.length > 350, `${cases.length} cases`);
  const refused = [];
  for (let i = 0; i < cases.length; i += 40) {
    const list = cases.slice(i, i + 40);
    const s = scene(caseScene(m, list));
    try {
      const plan = planScene(s);
      const programs = planPrograms(s, plan);
      const texts = programs.trees.flatMap((x) => x.surface ?? []).map((x) => x.source ?? x);
      for (const text of texts) { assert.ok(balanced(text)); assert.doesNotMatch(text, /undefined|NaN|\[object/); }
    } catch (error) { if (!(error instanceof GpuUnsupported)) throw error; refused.push(...list.filter((c) => error.message.includes(`${c.label}:`)).map((c) => c.label)); }
  }
  assert.deepEqual(refused, []);
});

test('every comparison scene can be planned for the card', () => {
  for (const [name, build] of Object.entries(SCENES)) {
    const s = scene(build(m));
    const plan = planScene(s);
    const programs = planPrograms(s, plan, { most: 4, guide: true });
    assert.ok(programs.camera && programs.choose && programs.guide, name);
    assert.equal(Boolean(plan.f.media), Boolean(s.volumes?.length || s.worldVolume), name);
  }
});

test('numbers in sockets are uniforms: changing one does not change the program', () => {
  const at = (Roughness) => written(tree({ bsdf: ['BSDF_GLOSSY', { Roughness }] }, [['bsdf', 'BSDF', 'out', 'Surface']]));
  const [a, b] = [at(0.2), at(0.7)];
  assert.equal(a.text, b.text);
  assert.ok(a.bag.slots.flat().length > 0);
  // A tree with more numbers than fit carries them in its text.
  const typed = written(tree({ bsdf: ['BSDF_GLOSSY', { Roughness: 0.7 }] }, [['bsdf', 'BSDF', 'out', 'Surface']]), { literal: true });
  assert.equal(typed.bag.slots.length, 0);
  assert.match(typed.text, /0\.7/);
});

test('muted nodes, reroutes and frames leave no trace, and colour through a number stays gray', () => {
  const build = (extra, wires) => written(tree({ tex: ['TEX_CHECKER'], bsdf: ['BSDF_DIFFUSE'], ...extra }, [...wires, ['bsdf', 'BSDF', 'out', 'Surface']])).text;
  const straight = build({}, [['tex', 'Color', 'bsdf', 'Color']]);
  const round = build({ dot: ['REROUTE', { type: 'COLOR' }], frame: ['FRAME'] }, [['tex', 'Color', 'dot', 'Input'], ['dot', 'Output', 'bsdf', 'Color']]);
  assert.equal(round, straight);
  const muted = tree({ tex: ['TEX_CHECKER'], invert: ['INVERT'], bsdf: ['BSDF_DIFFUSE'] }, [['tex', 'Color', 'invert', 'Color'], ['invert', 'Color', 'bsdf', 'Color'], ['bsdf', 'BSDF', 'out', 'Surface']]);
  assert.notEqual(written(muted).text, straight);
  muted.made.invert.muted = true;
  assert.equal(written(muted).text, straight);
  assert.match(build({ dot: ['REROUTE', { type: 'VALUE' }] }, [['tex', 'Color', 'dot', 'Input'], ['dot', 'Output', 'bsdf', 'Color']]), /lum\(/);
});

test('a group is read through, with its own inputs', () => {
  const g = tree({ noise: ['TEX_NOISE', { Scale: 3 }], mix: ['MIX_RGB'], bsdf: ['BSDF_DIFFUSE'] }, [['noise', 'Fac', 'mix', 'Fac'], ['mix', 'Result', 'bsdf', 'Color'], ['bsdf', 'BSDF', 'out', 'Surface']]);
  nodes.makeGroup(g, [g.made.noise.id, g.made.mix.id], 'Mixer', 'grp_unit');
  assert.equal(g.nodes.some((n) => n.type === 'TEX_NOISE'), false);
  assert.match(written(g).text, /fractalFBM/);
  assert.deepEqual(untranslated(g), []);
});

const script = (source, values = {}) => { const node = createNode('SCRIPT_OSL', 0, 0, { source, ...values }); return [node, nodes.nodeSockets(node).outputs[0].name]; };
function scripted(source, values) {
  const g = tree({ bsdf: ['BSDF_DIFFUSE'] }, [['bsdf', 'BSDF', 'out', 'Surface']]);
  const [node, out] = script(source, values);
  g.nodes.push(node);
  addLink(g, node.id, out, g.made.bsdf.id, 'Color');
  return written(g);
}

test('scripts of numbers and triples become GLSL, whole numbers staying whole', () => {
  const { text } = scripted('shader a(int n = 7, output float o = 0) { int k = n / 2; float f = n / 2.0; o = k + f; for (int i = 0; i < 3; i++) { if (i == 1) continue; o += i; } }');
  assert.match(text, /int o\d+_k = oslDiv\(o\d+_n, 2\)/);
  assert.match(text, /float o\d+_f = oslDiv\(float\(o\d+_n\), 2\.0\)/);
  assert.match(text, /continue;/);
  assert.ok(balanced(text));
  assert.match(scripted('#define TWICE(x) ((x) * 2)\nshader b(output color c = 0) { c = TWICE(u) * N; }').text, /c\.uv\.x/);
  // What noise gives follows what it is for.
  assert.match(scripted('shader c(output color c = 0) { c = noise(P); }').text, /perlin3\(/);
  assert.doesNotMatch(scripted('shader d(output color c = 0) { c = color(noise(P)); }').text, /perlin3\(/);
});

test('a script default runs where nothing is typed or linked', () => {
  assert.match(scripted('shader a(normal D = N, output color c = 0) { c = D; }').text, /vec3 o\d+_D = o\d+_N/);
  assert.match(scripted('shader a(float k = 2, output color c = 0) { c = k; }', { k: 5 }).text, /o\d+_k = i_o\d+_k/);
});

test('scripts that use more than numbers are refused, not drawn differently', () => {
  for (const [source, what] of [
    ['shader a(output closure color c = 0) { c = diffuse(N); }', 'closures'], ['shader a(output color c = 0) { float a[3] = {1, 2, 3}; c = a[1]; }', 'arrays'],
    ['struct S { float x; }; shader a(output color c = 0) { S s; s.x = 1; c = s.x; }', 'structs'], ['float f(float x) { return x * 2; } shader a(output color c = 0) { c = f(u); }', 'functions'],
    ['shader a(output color c = 0) { c = Dx(P); }', 'derivatives'], ['shader a(output color c = 0) { string s = "x"; c = s == "x"; }', 'text'],
    ['shader a(output color c = 0) { float w = 0; getattribute("weight", w); c = w; }', 'attributes'], ['shader a(string file = "", output color c = 0) { c = texture(file, u, v); }', 'pictures'],
    ['shader a(output color c = 0) { c = trace(P, N); }', 'rays'], ['shader a(output color c = 0) { matrix q = 1; c = transform(q, P); }', 'matrices'], ['shader a(output color c = 0) { c = noise("gabor", P); }', 'sparse noise'],
  ]) assert.throws(() => scripted(source), (error) => error.unsupported === true, what);
});

test('a scene with something untranslated names the material, so that the CPU can take it', () => {
  const doc = SCENES.plain(m).doc;
  const g = tree({ bsdf: ['BSDF_DIFFUSE'] }, [['bsdf', 'BSDF', 'out', 'Surface']]);
  const [node, out] = script('shader a(output color c = 0) { c = Dx(P); }');
  g.nodes.push(node);
  addLink(g, node.id, out, g.made.bsdf.id, 'Color');
  Object.assign(doc.materials.find((x) => x.name === 'Matte'), { useNodes: true, nodes: g });
  assert.throws(() => planScene(scene({ doc, images: {} })), (error) => error instanceof GpuUnsupported && error.unsupported && /^Matte: .*Dx/.test(error.message));
});

test('what only the CPU engine reads of a scene sends it there, by name', () => {
  const made = (change) => { const s = scene(SCENES.plain(m)); change(s); return s; };
  planScene(made((s) => { s.lights[0].later = null; s.camera.later = 0; s.later = []; }));
  assert.throws(() => planScene(made((s) => { s.lights[0].later = 'ROUND'; })), (error) => error.unsupported && error.message.includes('later'));
  assert.throws(() => planScene(made((s) => { s.later = { much: 1 }; })), (error) => error.unsupported && error.message.includes('later'));
  assert.throws(() => planScene({ ...scene(SCENES.plain(m)), shutter: { samples: 3, row: [], positions: [], later: 1 } }), (error) => error.unsupported && error.message.includes('later'));
});

test('what moves while the shutter is open is packed with its way, and only then do programs ask for it', () => {
  const { doc, images } = SCENES.shutterMoving(m);
  const s = motion.movingScene(doc, { images });
  s.images = images;
  const { samples, row, positions, cameras } = s.shutter;
  const pack = packSceneForGPU(s);
  const corner = (i, k, moment) => { const r = pack.nodes[pack.at.row * 4 + i]; const at = r < 0 ? pack.at.still + (-1 - r) * 6 : pack.at.sweep + (r * samples + moment) * 6; return [...pack.nodes.subarray((at + k) * 4, (at + k) * 4 + 3)]; };
  let moving = 0;
  pack.order.forEach((t, i) => {
    if (row[t] >= 0) moving++;
    for (const moment of [0, samples - 1]) assert.deepEqual(corner(i, 1, moment), [...(row[t] < 0 ? s.positions.subarray(t * 9 + 3, t * 9 + 6) : positions.subarray((row[t] * samples + moment) * 9 + 3, (row[t] * samples + moment) * 9 + 6))]);
  });
  assert.ok(moving > 100 && moving < pack.order.length, `${moving} of ${pack.order.length}`);
  assert.equal(cameraRowsAt(cameras).length, cameras.length * 16);
  const list = new DataList();
  assert.ok(packMedia(s, list, 2048).rows[7 * 4 + 1] > 0, 'the medium goes along');
  const text = planPrograms(s, planScene(s)).intersect[0];
  assert.ok(text.includes('#define MOVES') && text.includes('#define SWEPT'));
  const still = scene(SCENES.plain(m));
  assert.equal(packSceneForGPU(still).at, undefined);
  assert.ok(!planPrograms(still, planScene(still)).intersect[0].includes('#define MOVES'));
});

test('ways under a surface have a program each, made only where a material goes that way', () => {
  const programs = (method) => {
    const doc = SCENES.plain(m).doc;
    const g = tree({ bsdf: ['BSDF_SSS', { falloff: method }] }, [['bsdf', 'BSSRDF', 'out', 'Surface']]);
    Object.assign(doc.materials.find((x) => x.name === 'Matte'), { useNodes: true, nodes: g });
    const s = scene({ doc, images: {} });
    return planPrograms(s, planScene(s));
  };
  const [walk, burley, skin] = ['RANDOM_WALK', 'BURLEY', 'RANDOM_WALK_SKIN'].map(programs);
  assert.deepEqual([walk, burley, skin].map((p) => Boolean(p.jump)), [false, true, false]);
  assert.deepEqual([walk, burley, skin].map((p) => p.walk[0].includes('vec3 skinReach(')), [false, false, true]);
  assert.equal(planPrograms(...(() => { const s = scene(SCENES.plain(m)); return [s, planScene(s)]; })()).walk, null);
});

test('what is added to a clear surface glows there too', () => {
  const added = written(tree({ clear: ['TRANSPARENT'], glow: ['EMISSION'], add: ['ADD_SHADER'] }, [['clear', 'BSDF', 'add', 'Shader 1'], ['glow', 'Emission', 'add', 'Shader 2'], ['add', 'Shader', 'out', 'Surface']]));
  assert.ok(added.bag.fields.has('glowing'));
  assert.ok(!written(tree({ glow: ['EMISSION'] }, [['glow', 'Emission', 'out', 'Surface']])).bag.fields.has('glowing'));
});

test('the surface of a material takes only the layers that its scene uses', () => {
  const layers = (name) => surfaceLayout(planScene(scene(SCENES[name](m))).f.fields).layers;
  assert.ok(layers('empty') <= layers('plain'));
  assert.ok(layers('plain') < layers('extras'));
});

test('the packed scene holds every triangle once and a tree over them', () => {
  const s = scene(SCENES.plain(m));
  const pack = packSceneForGPU(s);
  const n = s.positions.length / 9;
  assert.equal(pack.order.length, n);
  assert.deepEqual([...pack.order].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
  assert.ok(pack.stack >= 8);
});

test('rows of numbers start on a texel, and pictures are told apart', () => {
  const list = new DataList();
  const a = list.add([1, 2, 3, 4, 5, 6, 7, 8]);
  const b = list.add([9, 10, 11, 12]);
  assert.equal(b, a + 2);
  assert.deepEqual([...list.build().subarray(b * 4, b * 4 + 4)], [9, 10, 11, 12]);
  const picture = (width, height, x) => ({ width, height, rgba: new Uint8Array(width * height * 4).fill(x) });
  const packed = packPictures([picture(4, 3, 10), picture(9, 2, 20)]);
  assert.equal(packed.places.length, 2);
  assert.notDeepEqual(packed.places[0], packed.places[1]);
});

test('media are packed as bytes or as rows of cells', () => {
  const cube = (n, x) => ({ n: [n, n, n], density: new Uint8Array(n ** 3).fill(x), flame: null });
  const grids = packVolumes([cube(4, 100), cube(6, 200)]);
  assert.equal(grids.places.length, 2);
  const s = scene(SCENES.volumes(m));
  const { rows } = packMedia(s, new DataList(), 2048);
  assert.equal(rows.length % s.volumes.length, 0);
  assert.equal(s.volumes.length, 3);
});

test('a finished picture has the passes the CPU engine gives', () => {
  const s = scene(SCENES.plain(m));
  Object.assign(s, { width: 4, height: 2 });
  const picture = new Picture(s, Int32Array.from({ length: s.triMat.length }, (_, i) => i), { guide: true });
  const layers = (n) => Array.from({ length: n }, () => new Float32Array(4 * 2 * 4));
  const read = { stride: 4, sums: layers(SUM_LAYERS.count), first: layers(5), counts: layers(8), guide: layers(2) };
  read.first[0].fill(0).forEach((_, i, a) => { if (i % 4 === 1) a[i] = -1; });
  picture.tile(0, 0, 4, 2, read, 8);
  const out = picture.finish(8);
  assert.deepEqual([out.width, out.height, out.data.length], [4, 2, 32]);
  for (const name of ['depth', 'normal', 'position', 'uv', 'albedo', 'emission', 'materialIndex', 'objectIndex', 'shadow', 'vector', 'denoisingAlbedo', 'denoisingNormal']) assert.equal(out.passes[name]?.data.length, 32, name);
  for (const name of LIGHT_PASSES) assert.equal(out.passes.light[name]?.data.length, 32, name);
  assert.ok('aovs' in out.passes && 'lightGroups' in out.passes && 'cryptoManifest' in out.passes);
});
