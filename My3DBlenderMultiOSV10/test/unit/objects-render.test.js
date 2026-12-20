// Light linking, holdouts and what only reflections see in the path tracer; several view layers in one render; the eyes of a stereo camera.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { Matrix4 } from 'three';
import { addObject, createDocument, defaultLight, defaultMaterial } from '../../src/core/doc.js';
import { cameraDescription, cameraRay } from '../../src/core/lens.js';
import { beyondTheCard } from '../../src/core/lightlink.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { addLink, createNode, defaultCompositorGraph, evalCompositor, nodeSockets } from '../../src/core/nodes.js';
import { run } from '../../src/core/ops.js';
import { syncRenderLayers } from '../../src/core/passes.js';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { defaultMultiview } from '../../src/core/sceneops.js';
import { layerDocument, placeObject, setLayerFlag } from '../../src/core/viewlayers.js';
import { eyeCamera, renderedViews, stereoPicture, viewCamera, viewDocument } from '../../src/core/views.js';
import { beyondCard } from '../../src/ui/gpuplan.js';
import { asPair, isPlain, joinLayers, joinViews, outputSize, renderPlan, savedPictures } from '../../src/ui/renderparts.js';

const R = JSON.parse(readFileSync(new URL('./objects.reference.json', import.meta.url), 'utf8'));

/** Two boxes on a floor, a lamp and a box that glows. */
function boxes() {
  const doc = createDocument();
  const mat = (type, color, more = {}) => {
    const m = { ...defaultMaterial(type), useNodes: true };
    const n = createNode(type, 0, 0, { Color: color, ...more });
    const o = createNode('OUTPUT_MATERIAL', 300, 0);
    m.nodes = { kind: 'SHADER', nodes: [n, o], links: [] };
    addLink(m.nodes, n.id, type === 'EMISSION' ? 'Emission' : 'BSDF', o.id, 'Surface');
    doc.materials.push(m);
    return m.id;
  };
  const box = (name, location, scale, m) => addObject(doc, { type: 'MESH', name, location, scale, data: cubeMesh(1), materials: [m] });
  const floor = box('Floor', [0, 0, -0.05], [8, 8, 0.1], mat('BSDF_DIFFUSE', [0.8, 0.8, 0.8]));
  const a = box('A', [-1, 0, 0.5], [1, 1, 1], mat('BSDF_DIFFUSE', [0.8, 0.2, 0.1]));
  const b = box('B', [1, 0, 0.5], [1, 1, 1], mat('BSDF_DIFFUSE', [0.1, 0.3, 0.8]));
  const glow = box('Glow', [0, -2, 1.2], [0.4, 0.4, 0.4], mat('EMISSION', [1, 1, 1], { Strength: 8 }));
  const lamp = addObject(doc, { type: 'LIGHT', name: 'L', location: [0, -1, 4], data: { ...defaultLight('AREA'), energy: 200, size: 0.5 } });
  const cam = addObject(doc, { type: 'CAMERA', name: 'Cam', location: [0, -6, 4], rotation: [60, 0, 0], data: { kind: 'PERSP', lens: 40, sensor: 36, clipStart: 0.1, clipEnd: 100 } });
  doc.activeCamera = cam.id;
  Object.assign(doc.world, { color: [0, 0, 0], strength: 0 });
  Object.assign(doc.render, { width: 48, height: 32, percent: 100, filmTransparent: true, maxBounces: 4 });
  doc.collections.push({ id: 'X', name: 'X', parent: 'col_root', hide: false, exclude: false });
  placeObject(a, ['X']);
  const link = (o, kind, objects, state = 'INCLUDE') => { doc.lightCollections.push({ id: kind, name: kind, items: objects.map((x) => ({ object: x.id, state })) }); (o.lightLinking ??= {})[kind] = kind; };
  const mirror = () => { floor.materials = [mat('BSDF_GLOSSY', [1, 1, 1], { Roughness: 0 })]; };
  return { doc, floor, a, b, glow, lamp, cam, link, mirror };
}
const byLamp = (s) => { s.glow.hide = true; };
const byGlow = (s) => { s.lamp.hide = true; };
const CASES = {
  plain: ['The lamp alone', byLamp],
  receive: ['A lamp shines on its receivers only', (s) => { byLamp(s); s.link(s.lamp, 'receivers', [s.a]); }],
  receiveNot: ['A receiver kept out stays dark, the rest is lit', (s) => { byLamp(s); s.link(s.lamp, 'receivers', [s.a], 'EXCLUDE'); }],
  block: ['What does not block throws no shadow', (s) => { byLamp(s); s.link(s.lamp, 'blockers', [s.a], 'EXCLUDE'); }],
  glow: ['The glowing box alone', byGlow],
  glowReceive: ['What glows shines on its receivers only', (s) => { byGlow(s); s.link(s.glow, 'receivers', [s.b]); }],
  glowBlock: ['The light of what glows goes through what does not block it', (s) => { byGlow(s); s.link(s.glow, 'blockers', [s.a, s.b], 'EXCLUDE'); }],
  holdout: ['A holdout collection is a hole in the picture', (s) => { byLamp(s); setLayerFlag(s.doc, 'X', 'holdout', true); }],
  mirror: ['The glowing box over a mirror', (s) => { byGlow(s); s.mirror(); }],
  indirect: ['An indirect only collection is seen in the mirror, not straight', (s) => { byGlow(s); s.mirror(); setLayerFlag(s.doc, 'X', 'indirectOnly', true); }],
};
const draw = (doc, samples) => renderImage(buildRenderScene(layerDocument(doc, doc.viewLayers[0]), {}), { samples });
function blocks({ data, width, height }, n = 8) {
  const out = [];
  for (let by = 0; by < height / n; by++) for (let bx = 0; bx < width / n; bx++) {
    const c = [0, 0, 0, 0];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let k = 0; k < 4; k++) c[k] += data[((by * n + y) * width + bx * n + x) * 4 + k] / (n * n);
    out.push(c);
  }
  return out;
}

describe('objects: light linking and view layers in the path tracer', () => {
  for (const [name, [title, set]] of Object.entries(CASES)) {
    test(`${title}: as bright as the reference, block by block`, () => {
      const s = boxes();
      set(s);
      const mine = blocks(draw(s.doc, 48));
      const want = R.render.links[name];
      const total = want.reduce((sum, c) => sum + c[0] + c[1] + c[2], 0);
      const off = mine.reduce((sum, c, i) => sum + [0, 1, 2].reduce((t, k) => t + Math.abs(c[k] - want[i][k]), 0), 0);
      assert.ok(off / total < 0.06, `${(100 * off) / total} % off`);
      mine.forEach((c, i) => assert.ok(Math.abs(c[3] - want[i][3]) < 0.03, `alpha of block ${i}: ${c[3]}, ${want[i][3]}`));
    });
  }
  test('A scene without links carries none of it', () => {
    const { doc } = boxes();
    const scene = buildRenderScene(layerDocument(doc, doc.viewLayers[0]), {});
    assert.deepEqual([scene.glowLinks, scene.holdouts, scene.triRays, scene.lights[0].receive ?? null, scene.lights[0].block ?? null], [null, null, null, null, null]);
    assert.equal(beyondTheCard(doc), null);
    assert.doesNotThrow(() => structuredClone(scene));
  });
  test('The graphics card draws links, holdouts and what only reflections see', () => {
    const s = boxes();
    s.link(s.lamp, 'receivers', [s.a]);
    setLayerFlag(s.doc, 'X', 'holdout', true);
    setLayerFlag(s.doc, 'X', 'indirectOnly', true);
    assert.equal(beyondTheCard(s.doc), null);
    assert.deepEqual(beyondCard(buildRenderScene(s.doc, {})), []);
  });
  test('A view layer may put one material on everything, another world behind it, and have samples of its own', () => {
    const s = boxes();
    const [layer] = s.doc.viewLayers;
    s.doc.worlds = [{ ...structuredClone(s.doc.world), id: 'w2', name: 'W2', color: [0, 1, 0], strength: 1, useNodes: false }];
    Object.assign(layer, { materialOverride: s.b.materials[0], worldOverride: 'w2', samples: 7 });
    const scene = buildRenderScene(layerDocument(s.doc, layer), {});
    assert.equal(scene.materials.length, 1);
    assert.equal(scene.settings.samples, 7);
    assert.equal(layerDocument(s.doc, layer).world.id, 'w2');
  });
});

const picture = (width, height, at) => { const data = new Float32Array(width * height * 4); for (let i = 0; i < width * height; i++) data.set(at(i), i * 4); return { width, height, data }; };

describe('objects: several view layers in one render', () => {
  test('Each layer in use is drawn, the first one is the picture, and a lone one when so asked', () => {
    const { doc } = boxes();
    assert.ok(isPlain(renderPlan(doc)));
    run({ doc }, 'scene.view_layer_add', { type: 'NEW' });
    const ids = doc.viewLayers.map((l) => l.id);
    assert.deepEqual(renderPlan(doc)[0].layers.map((d) => [d.activeViewLayer, d.viewLayers.length, d._rendering]), ids.map((id) => [id, 1, true]));
    doc.viewLayers[0].use = false;
    assert.deepEqual(renderPlan(doc)[0].layers.map((d) => d.activeViewLayer), [ids[1]]);
    doc.viewLayers[0].use = true;
    doc.render.singleLayer = true;
    doc.activeViewLayer = ids[1];
    assert.deepEqual(renderPlan(doc)[0].layers.map((d) => d.activeViewLayer), [ids[1]]);
  });
  test('Layers show different objects, and the compositor puts them together by name', () => {
    const s = boxes();
    byLamp(s);
    run({ doc: s.doc }, 'scene.view_layer_add', { type: 'NEW' });
    const [one, two] = s.doc.viewLayers;
    setLayerFlag(s.doc, 'X', 'exclude', true, { layer: two });
    const documents = renderPlan(s.doc)[0].layers;
    const results = documents.map((d) => ({ linear: renderImage(buildRenderScene(d, {}), { samples: 8 }), passes: {} }));
    const joined = joinLayers(documents, results);
    const red = (img) => { let sum = 0; for (let i = 0; i < img.data.length; i += 4) sum += Math.max(0, img.data[i] - img.data[i + 1] * 2); return sum; };
    const take = (layer) => {
      const graph = defaultCompositorGraph();
      graph.nodes.find((n) => n.type === 'CMP_RENDER_LAYERS').values.layer = layer;
      return evalCompositor(graph, joined.image, joined.passes, { doc: s.doc });
    };
    assert.ok(red(take(one.id)) > 5);
    assert.ok(red(take(two.id)) < 0.05 * red(take(one.id)));
    assert.deepEqual(take(undefined).data, take(one.id).data);
    assert.ok(take('gone').data.every((x) => x === 0));
  });
  test('A Render Layers node has the passes of the layer it names', () => {
    const doc = createDocument();
    run({ doc }, 'scene.view_layer_add', { type: 'NEW' });
    run({ doc }, 'scene.view_layer_add_aov');
    doc.compositor = defaultCompositorGraph();
    const node = doc.compositor.nodes.find((n) => n.type === 'CMP_RENDER_LAYERS');
    const outs = () => { syncRenderLayers(doc); return nodeSockets(node).outputs.map((o) => o.name); };
    assert.ok(!outs().includes('AOV AOV'));
    node.values.layer = doc.viewLayers[1].id;
    assert.ok(outs().includes('AOV AOV'));
  });
});

/** Where the middle of a ball is seen in a picture of 120 × 60. */
function middle(data, side, at, r) {
  const e = eyeCamera({ _eye: { side } }, data, new Matrix4());
  const cam = cameraDescription(e.data, e.matrix, 120, 60);
  let [sx, sy, n] = [0, 0, 0];
  for (let y = 0; y < 180; y++) for (let x = 0; x < 360; x++) {
    const [from, way] = cameraRay(cam, (x + 0.5) / 3, (y + 0.5) / 3, 120, 60);
    const o = at.map((v, k) => v - from[k]);
    const along = o[0] * way[0] + o[1] * way[1] + o[2] * way[2];
    if (along > 0 && o[0] ** 2 + o[1] ** 2 + o[2] ** 2 - along * along < r * r) { n++; sx += (x + 0.5) / 3; sy += (y + 0.5) / 3; }
  }
  return [sx / n, sy / n];
}
const near = (a, b, e, text) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < e, `${text}: ${a} ${b}`);

describe('objects: stereo and several cameras', () => {
  test('Both eyes see a ball where the reference has it, for each way to turn them and each pivot', () => {
    for (const [kind, mode, pivot, left, right] of R.stereo.eyes) {
      const cam = { kind, lens: 50, sensor: 36, orthoScale: 4, stereo: { mode, pivot, distance: 0.4, plane: 2.5 } };
      near(middle(cam, -1, [-0.6, 0.1, -4], 0.25), left, 0.35, `${kind} ${mode} ${pivot} left`);
      near(middle(cam, 1, [-0.6, 0.1, -4], 0.25), right, 0.35, `${kind} ${mode} ${pivot} right`);
    }
  });
  test('The eyes of a panorama go round with the way it looks, and meet at the poles when so asked', () => {
    const cam = (mode, more) => ({ kind: 'PANO', stereo: { mode, pivot: 'LEFT', distance: 0.4, plane: 2.5, spherical: true, ...more } });
    const r = [0.25, 0.25, 0.3, 0.4];
    for (const [mode, poleMerge, k, at, left, right] of R.stereo.pano) {
      // A ball on both edges of the picture at once has no middle.
      if (k === 3 && mode === 'PARALLEL' && !poleMerge) continue;
      near(middle(cam(mode, { poleMerge }), -1, at, r[k]), left, 0.3, `${mode} ${poleMerge} ${k} left`);
      near(middle(cam(mode, { poleMerge }), 1, at, r[k]), right, 0.3, `${mode} ${poleMerge} ${k} right`);
    }
    for (const [mode, spherical, left, right] of R.stereo.more) {
      near(middle(cam(mode, { spherical }), -1, [-0.6, 0.1, -4], 0.25), left, 0.3, `${mode} ${spherical} left`);
      near(middle(cam(mode, { spherical }), 1, [-0.6, 0.1, -4], 0.25), right, 0.3, `${mode} ${spherical} right`);
    }
  });
  // The reference's pictures have the lowest row first.
  const upright = ([width, height, px]) => { const rgba = new Uint8ClampedArray(px.length); for (let y = 0; y < height; y++) rgba.set(px.slice((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4); return { width, height, rgba }; };
  test('A pair becomes one picture byte for byte as in the reference: anaglyph, interlaced, side by side, above each other', () => {
    const [l, r] = [upright(R.stereo.left), upright(R.stereo.right)];
    for (const [settings, ...px] of R.stereo.pairs) {
      const [mine, want] = [stereoPicture(l, r, settings), upright(px)];
      assert.deepEqual([mine.width, mine.height], [want.width, want.height], JSON.stringify(settings));
      mine.rgba.forEach((x, i) => assert.ok(Math.abs(x - want.rgba[i]) <= 1, `${JSON.stringify(settings)} at ${i}: ${x} ${want.rgba[i]}`));
    }
  });
  test('Views are the two eyes, or a camera for each ending', () => {
    const doc = createDocument();
    const cams = ['Cam_L', 'Cam_R', 'Cam_top'].map((name, i) => addObject(doc, { type: 'CAMERA', name, location: [i, 0, 0], data: { kind: 'PERSP', lens: 50, sensor: 36 } }));
    doc.activeCamera = cams[0].id;
    assert.deepEqual(renderedViews(doc), [null]);
    const m = (doc.render.multiview = { ...defaultMultiview(), enabled: true });
    assert.deepEqual(renderedViews(doc).map((v) => [v.name, v.side]), [['left', -1], ['right', 1]]);
    m.format = 'MULTIVIEW';
    m.views.push({ name: 'top', suffix: '_top', use: true }, { name: 'none', suffix: '_none', use: true });
    assert.deepEqual(renderedViews(doc).map((v) => viewCamera(doc, v)), [cams[0].id, cams[1].id, cams[2].id, cams[0].id]);
    assert.equal(viewDocument(doc, renderedViews(doc)[1])._eye.name, 'right');
    m.views[1].use = false;
    assert.deepEqual(renderPlan(doc).map((v) => v.view.name), ['left', 'top', 'none']);
  });
  test('A render of two eyes is shown as its pair, and saved as one picture or two', () => {
    const doc = createDocument();
    const m = (doc.render.multiview = { ...defaultMultiview(), enabled: true });
    Object.assign(doc.render, { width: 2, height: 1, percent: 100 });
    const one = (name, suffix, rgba) => ({ name, suffix, result: { width: 2, height: 1, display: new Uint8ClampedArray([...rgba, 255, ...rgba, 255]), linear: picture(2, 1, () => [0, 0, 0, 1]), passes: {}, files: [{ node: {} }] } });
    const joined = joinViews(doc, [one('left', '_L', [10, 20, 30]), one('right', '_R', [40, 50, 60])]);
    assert.deepEqual([...joined.display], [10, 50, 60, 255, 10, 50, 60, 255]);
    assert.deepEqual(joined.files.map((f) => f.suffix), ['_L', '_R']);
    assert.deepEqual(savedPictures(doc, joined).map((p) => p.suffix), ['']);
    m.stereo.display = 'SIDEBYSIDE';
    assert.deepEqual([asPair(joined, m).width, ...outputSize(doc)], [4, 4, 1]);
    m.output = 'INDIVIDUAL';
    assert.deepEqual(savedPictures(doc, joined).map((p) => [p.suffix, p.result.display[0]]), [['_L', 10], ['_R', 40]]);
    Object.assign(m, { output: 'STEREO_3D' });
    m.stereo.display = 'TIMESEQUENTIAL';
    assert.deepEqual([0, 1, 2].map((beat) => savedPictures(doc, joined, beat)[0].result.display[0]), [10, 40, 10]);
  });
});
