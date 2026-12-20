// The compositor's nodes against the reference renderer, and what is around them: view layers and scenes, tracked objects, older documents, files.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { NODE_TYPES, createNode, evalCompositor, nodeSockets } from '../../src/core/nodes.js';
import { addObject, createDocument, deserialize, serialize } from '../../src/core/doc.js';
import { newScene, switchScene } from '../../src/core/scenes.js';
import { encodeLayers, encodePicture, exr, fileName, outputFiles } from '../../src/core/comp/files.js';
import { imageLayers, imageMattes, imagePass, layersHeld, mattePasses, showPart, shownPart, syncImageNode } from '../../src/core/comp/imagelayers.js';
import { touch } from '../../src/core/ops.js';
import { keepPicture, withLight } from '../../src/core/picturefile.js';
import { runPython } from '../../src/core/python.js';
import { scenesRead } from '../../src/core/comp/renderlayers.js';
import { cryptoHash, murmur3, syncRenderLayers } from '../../src/core/passes.js';
import { matteAt } from '../../src/ui/nodebackdrop.js';
import { recomposite } from '../../src/ui/render.js';
import { isPlain, joinLayers, renderPlan } from '../../src/ui/renderparts.js';
import { CASES, PICTURES, SPOTS } from './compnodes-reference.js';

const filled = (w, h, c) => ({ width: w, height: h, data: Float32Array.from({ length: w * h * 4 }, (_, i) => c[i % 4]) });
const pixel = (p, x, y) => [...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];
const near = (a, b, e, what = '') => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= e * Math.max(1, Math.abs(b[i])), `${what}: ${a.map((x) => +x.toPrecision(5))} is not ${b}`));
/** Runs a tree with a File Output on each of `ends`: the pictures that come out. */
function results(nodes, links, ends, { render = filled(48, 32, [0, 0, 0, 0]), passes = null, ...extra } = {}) {
  const slots = ends.map((_, i) => ({ name: `S${i}` }));
  const graph = { kind: 'COMPOSITOR', nodes: [...nodes, createNode('CMP_OUTPUT', 0, 0), { ...createNode('CMP_FILE_OUTPUT', 0, 0), id: 'out' }], links: [...links, ...ends.map(([from, out], i) => ({ from, out, to: 'out', in: `S${i}` }))] };
  graph.nodes.at(-1).values.slots = slots;
  const sinks = { files: [], viewer: null };
  evalCompositor(graph, render, passes, { sinks, ...extra });
  return sinks.files[0].slots.map((s) => s.image);
}
const node = (id, type, values = {}) => { const n = createNode(type, 0, 0); return { ...n, id, values: { ...n.values, ...structuredClone(values) } }; };
const shown = (id) => ({ ...node(id, 'CMP_IMAGE', { image: id, frame_duration: 1 }) });

/** An object of a kind as a new document holds it. */
const plain = (type) => addObject(createDocument(), { type, name: type, data: null });

const wired = (values = {}) => ({ kind: 'COMPOSITOR', nodes: [node('r', 'CMP_RENDER_LAYERS', values), node('o', 'CMP_OUTPUT')], links: [{ from: 'r', out: 'Image', to: 'o', in: 'Image' }] });

describe('compositor nodes', () => {
  test('a tree for every node, and every choice of it, gives the colours and sizes of the reference', () => {
    const wrong = [];
    for (const [name, set, nodes, links, ends, pics] of CASES) {
      const [w, h] = (set.size ?? [48, 32]).map((x) => Math.floor((x * (set.percent ?? 100)) / 100));
      const used = [...new Set([...links, ...ends].map(([id]) => id).filter((id) => PICTURES[id]))];
      const doc = { frame: set.frame ?? 1, fps: 24, images: [], render: { width: 48, height: 32, percent: set.percent ?? 100 } };
      try {
        const out = results([...used.map(shown), ...nodes.map(([id, type, values]) => node(id, type, values))], links.map(([from, o, to, i]) => ({ from, out: o, to, in: i })), ends, { render: filled(w, h, [0, 0, 0, 0]), doc, frame: doc.frame, images: PICTURES });
        pics.forEach(([pw, ph, ...colours], k) => {
          assert.deepEqual([out[k].width, out[k].height], [pw, ph], name);
          colours.forEach((c, j) => near(pixel(out[k], Math.floor(pw * SPOTS[j][0]), Math.floor(ph * SPOTS[j][1])), c, 1e-3, name));
        });
      } catch (error) { wrong.push(error.message.slice(0, 200)); }
    }
    assert.deepEqual(wrong, []);
    assert.ok(CASES.length > 400);
  });

  test('every node in the Add menu is in those trees, or among the few that need a render, footage or a file', () => {
    const there = new Set(CASES.flatMap(([, , nodes]) => nodes.map(([, type]) => type)));
    const elsewhere = new Set(['VALUE', 'RGB', 'GROUP', 'NG_INPUT', 'NG_OUTPUT', 'REROUTE', 'FRAME', 'BLACKBODY', 'CMP_IMAGE', 'CMP_RENDER_LAYERS', 'CMP_OUTPUT', 'CMP_VIEWER', 'CMP_FILE_OUTPUT', 'CMP_TEXTURE', 'CMP_DENOISE', 'CMP_CRYPTOMATTE', 'CMP_CRYPTOMATTE_LEGACY',
      'CMP_MOVIE_CLIP', 'CMP_MASK', 'CMP_STABILIZE', 'CMP_MOVIE_DISTORTION', 'CMP_PLANE_TRACK_DEFORM', 'CMP_TRACK_POS', 'CMP_KEYING_SCREEN', 'CMP_VIGNETTE', 'CMP_SHARPEN']);
    const left = Object.entries(NODE_TYPES).filter(([type, s]) => s.kinds?.includes('COMPOSITOR') && !s.hidden && !s.unlisted?.includes('COMPOSITOR') && !there.has(type) && !elsewhere.has(type)).map(([type]) => type);
    assert.deepEqual(left, []);
  });

  test('a reroute hands a colour on as it is, and a number wired to a colour is grey', () => {
    const colour = [0.2, 0.6, 0.9, 0.5];
    const [through] = results([node('r', 'REROUTE'), node('e', 'CMP_EXPOSURE'), shown('T')], [{ from: 'T', out: 'Image', to: 'r', in: 'Input' }, { from: 'r', out: 'Output', to: 'e', in: 'Image' }], [['e', 'Image']], { images: { T: filled(4, 3, colour) } });
    near(pixel(through, 1, 1), colour, 1e-6);
    const [grey] = results([node('e', 'CMP_EXPOSURE'), node('v', 'VALUE', { value: 0.25 }), shown('T'), node('m', 'CMP_MIX', { Fac: 1 })], [{ from: 'T', out: 'Image', to: 'm', in: 'A' }, { from: 'v', out: 'Value', to: 'm', in: 'B' }], [['m', 'Image']], { images: { T: filled(4, 3, colour) } });
    near(pixel(grey, 0, 0).slice(0, 3), [0.25, 0.25, 0.25], 1e-6);
  });

  test('a moved picture is whole in a file, and where it was moved to in the viewer and the result', () => {
    const T = { width: 8, height: 8, data: new Float32Array(256) };
    T.data.set([1, 0, 0, 1], 0);
    const graph = { kind: 'COMPOSITOR', nodes: [shown('T'), node('t', 'CMP_TRANSLATE', { X: 3, Y: -2 }), node('v', 'CMP_VIEWER'), node('f', 'CMP_FILE_OUTPUT'), node('o', 'CMP_OUTPUT')], links: [{ from: 'T', out: 'Image', to: 't', in: 'Image' }, ...['v', 'f', 'o'].map((to) => ({ from: 't', out: 'Image', to, in: 'Image' }))] };
    const sinks = { files: [], viewer: null };
    const out = evalCompositor(graph, filled(8, 8, [0, 0, 0, 0]), null, { sinks, images: { T } });
    assert.deepEqual(pixel(sinks.files[0].slots[0].image, 0, 0), [1, 0, 0, 1]);
    assert.deepEqual(pixel(sinks.viewer.image, 3, 2), [1, 0, 0, 1]);
    assert.deepEqual(pixel(out, 3, 2), [1, 0, 0, 1]);
    assert.deepEqual(pixel(out, 0, 0), [0, 0, 0, 0]);
  });

  test('a socket that a choice hides still counts with its start value, and shows again with the choice', () => {
    const glare = node('g', 'CMP_GLARE', { glare_type: 'BLOOM' });
    const names = () => nodeSockets(glare).inputs.map((s) => s.name);
    assert.ok(!names().includes('Streaks'));
    glare.values.glare_type = 'STREAKS';
    assert.ok(names().includes('Streaks'));
    const dilate = node('d', 'CMP_DILATE');
    assert.ok(!nodeSockets(dilate).inputs.some((s) => s.name === 'Falloff Size'));
  });

  test('a node of an older document keeps its old way of working under its older type, a new one does not', () => {
    const doc = createDocument();
    doc.compositor = { kind: 'COMPOSITOR', nodes: [{ id: 'a', type: 'CMP_BLUR', x: 0, y: 0, values: { Size: 4 } }, { ...node('b', 'CMP_BLUR') }, { id: 'c', type: 'CMP_SEPARATE', x: 0, y: 0, values: {} }], links: [] };
    const { nodes } = deserialize(serialize(doc)).compositor;
    assert.deepEqual(nodes.map((n) => n.type), ['CMP_BLUR_V1', 'CMP_BLUR', 'CMP_SEPARATE_RGBA']);
    assert.deepEqual(deserialize(serialize({ ...doc, compositor: { kind: 'COMPOSITOR', nodes, links: [] } })).compositor.nodes.map((n) => n.type), nodes.map((n) => n.type));
    for (const [type, spec] of Object.entries(NODE_TYPES)) if (/_V1$/.test(type) && spec.kinds.includes('COMPOSITOR')) assert.ok(spec.hidden && NODE_TYPES[type.slice(0, -3)], type);
  });
});

describe('compositor: what is rendered', () => {
  test('Render Layers gives the alpha of the render as a picture, and that of the layer it names', () => {
    const render = filled(4, 2, [0.4, 0.2, 0.1, 0.5]);
    const layers = { one: { image: render }, two: { image: filled(4, 2, [0, 0, 1, 0.25]), passes: { depth: filled(4, 2, [7, 7, 7, 1]) } } };
    const read = (values, outs) => results([node('r', 'CMP_RENDER_LAYERS', values)], [], outs.map((o) => ['r', o]), { render, passes: { layers }, doc: { activeViewLayer: 'one', objects: [] } });
    near(pixel(read({}, ['Alpha'])[0], 1, 1), [0.5, 0.5, 0.5, 1], 1e-6);
    const [image, alpha, depth] = read({ layer: 'two' }, ['Image', 'Alpha', 'Depth']);
    near(pixel(image, 0, 0), [0, 0, 1, 0.25], 1e-6);
    near(pixel(alpha, 3, 1), [0.25, 0.25, 0.25, 1], 1e-6);
    near(pixel(depth, 3, 1), [7, 7, 7, 1], 1e-6);
  });

  test('a Render Layers node that names another scene has it drawn too, at the size and frame of this one', () => {
    const doc = createDocument();
    const first = doc.activeScene;
    doc.render.width = 320;
    doc.activeCamera = addObject(doc, { type: 'CAMERA', name: 'Eye', data: { lens: 50, sensor: 36 } }).id;
    const made = newScene(doc, { name: 'Other', copy: true });
    const other = made?.id ?? doc.scenes.find((s) => s.id !== first).id;
    if (doc.activeScene !== first) switchScene(doc, first);
    doc.scenes.find((s) => s.id === other).state.render.width = 999;
    doc.frame = 12;
    Object.assign(doc, { compositorEnabled: true, compositor: wired() });
    assert.ok(isPlain(renderPlan(doc)));
    doc.compositor = wired({ scene: other });
    assert.equal(scenesRead(doc).length, 1);
    const [{ layers }] = renderPlan(doc);
    assert.equal(layers.length, 2);
    assert.deepEqual([layers[1].activeScene, layers[1].render.width, layers[1].frame, layers[1].compositorEnabled], [other, 320, 12, false]);
    const joined = joinLayers(layers, [{ linear: filled(4, 2, [1, 0, 0, 1]), passes: {} }, { linear: filled(4, 2, [0, 1, 0, 1]), passes: {} }]);
    near(pixel(evalCompositor(doc.compositor, joined.image, joined.passes, { doc, images: {} }), 0, 0), [0, 1, 0, 1], 1e-6);
    assert.equal(doc.scenes.find((s) => s.id === other).state.render.width, 999);
    // A scene that is gone, and a muted node, draw nothing more.
    doc.compositor = wired({ scene: 'gone' });
    assert.ok(isPlain(renderPlan(doc)));
    doc.compositor = wired({ scene: other });
    doc.compositor.nodes[0].muted = true;
    assert.ok(isPlain(renderPlan(doc)));
  });

  test('the sockets of a Render Layers node follow the passes of the scene and layer it names', () => {
    const doc = createDocument();
    newScene(doc, { copy: true });
    const other = doc.scenes.find((s) => s.id !== doc.activeScene);
    other.state.viewLayers[0].usePass = { emit: true };
    doc.compositor = wired({ scene: other.id });
    syncRenderLayers(doc);
    assert.deepEqual(doc.compositor.nodes[0].values.passes, ['Emit']);
    doc.compositor.nodes[0].values.scene = '';
    syncRenderLayers(doc);
    assert.ok(!doc.compositor.nodes[0].values.passes.includes('Emit'));
  });

  test('Defocus is sharp where the camera of the scene it names is, also when that camera follows an object', () => {
    const dot = { width: 33, height: 33, data: new Float32Array(33 * 33 * 4) };
    dot.data.set([1, 1, 1, 1], (16 * 33 + 16) * 4);
    const camera = (dofFocus, more = {}) => Object.assign(plain('CAMERA'), { id: 'cam', data: { lens: 50, sensor: 36, fit: 'AUTO', dofFocus, ...more } });
    const aim = Object.assign(plain('EMPTY'), { id: 'aim', location: [0, 0, -2] });
    const doc = { activeScene: 'a', activeCamera: 'cam', objects: [camera(2)], scenes: [{ id: 'a', state: null }, { id: 'b', state: { activeCamera: 'cam', objects: [camera(40)] } }, { id: 'c', state: { activeCamera: 'cam', objects: [camera(40, { dofObject: 'aim' }), aim] } }] };
    const sharp = (scene) => pixel(results([shown('D'), node('d', 'CMP_DEFOCUS', { scene, use_zbuffer: true, f_stop: 0.2, Z: 2 })], [{ from: 'D', out: 'Image', to: 'd', in: 'Image' }], [['d', 'Image']], { images: { D: dot }, render: filled(33, 33, [0, 0, 0, 0]), doc })[0], 16, 16)[0];
    assert.equal(sharp(''), 1);
    assert.ok(sharp('b') < 0.9, `${sharp('b')}`);
    assert.equal(sharp('c'), 1);
  });

  test('Track Position and Plane Track Deform read the tracked object they name', () => {
    const track = (id, x) => ({ id, name: 'T', points: { 0: [x, 50], 1: [x + 2, 50] } });
    const clip = { id: 'c', kind: 'VIDEO', width: 100, height: 100, start: 1, length: 2, tracks: [track('a', 10)], planes: [], objects: [{ id: 'o', name: 'Object', tracks: [track('b', 60)], planes: [] }] };
    const x = (object) => { const [p] = results([node('t', 'CMP_TRACK_POS', { clip: 'c', object }), node('e', 'CMP_MIX', { Fac: 1, blend_type: 'ADD', A: [0, 0, 0, 1] })], [{ from: 't', out: 'X', to: 'e', in: 'B' }], [['e', 'Image']], { doc: { frame: 1, clips: [clip] }, frame: 1 }); return pixel(p, 0, 0)[0]; };
    assert.equal(Math.round(x('o') - x('')), 50);
    assert.equal(x('Object'), x('o'));
    assert.equal(x('gone'), 0);
  });
});

test('Convert Colorspace: a picture with a view look on it goes back to light and forth again', () => {
  for (const look of ['Khronos PBR Neutral sRGB', 'AgX Base sRGB', 'Filmic sRGB']) for (const c of [[0.8, 0.4, 0.2], [0.5, 0.5, 0.5], [0.2, 0.3, 0.6]]) {
    const convert = (from_color_space, to_color_space) => ({ from_color_space, to_color_space });
    const [back, forth] = results([node('a', 'CMP_CONVERT_COLOR_SPACE', { ...convert(look, 'Linear Rec.709'), Image: [...c, 1] }), node('b', 'CMP_CONVERT_COLOR_SPACE', convert('Linear Rec.709', look))], [{ from: 'a', out: 'Image', to: 'b', in: 'Image' }], [['a', 'Image'], ['b', 'Image']]);
    near(pixel(forth, 0, 0), [...c, 1], look.startsWith('AgX') ? 0.01 : 0.004, look);
    assert.ok(Math.abs(pixel(back, 0, 0)[0] - c[0]) > 0.005, look);
  }
});

describe('compositor: what an image file holds', () => {
  const names = { CryptoObject: { Cube: murmur3('Cube').toString(16).padStart(8, '0'), Ball: murmur3('Ball').toString(16).padStart(8, '0') } };
  const depth = { ...filled(4, 2, [5, 5, 5, 1]), grey: true };
  /** Two views, the second darker; the cube covers the left half and a quarter of the rest. */
  async function layered() {
    const ids = filled(4, 2, [0, 0, 0, 0]);
    for (let i = 0; i < 8; i++) ids.data.set(i % 4 < 2 ? [cryptoHash('Cube'), 1, 0, 0] : [cryptoHash('Ball'), 0.75, cryptoHash('Cube'), 0.25], i * 4);
    const slots = [['Near.Combined', filled(4, 2, [0.5, 0.25, 0, 0.5])], ['Near.Depth', depth], ['Near.CryptoObject00', ids], ['Far.Combined', filled(4, 2, [0, 0, 1, 1])]].map(([name, image]) => ({ name, image }));
    return { id: 'x', name: 'x.exr', ...keepPicture(await encodeLayers(slots, { format: 'OPEN_EXR_MULTILAYER', color_mode: 'RGBA', color_depth: '16', exr_codec: 'ZIP' }, names)) };
  }
  const run = (image, type, values, outs) => {
    const doc = { frame: 1, images: [image] };
    const it = node('n', type, { image: 'x', ...values });
    if (type === 'CMP_IMAGE') syncImageNode(doc, { links: [] }, it);
    return results([it], [], outs.map((o) => ['n', o]), { doc, images: {}, render: filled(4, 2, [0, 0, 0, 0]) });
  };

  test('an Image node has an output for each pass of the layer it shows, and its wires stay', async () => {
    const image = await layered();
    assert.deepEqual(imageLayers(image).layers, ['Far', 'Near']);
    const it = node('n', 'CMP_IMAGE', { image: 'x' });
    const graph = { links: [{ from: 'n', out: 'Image', to: 'o', in: 'Image' }] };
    syncImageNode({ images: [image] }, graph, it);
    assert.deepEqual([it.values.layer, graph.links[0].out, nodeSockets(it).outputs.map((s) => s.name)], ['Far', 'Combined', ['Combined', 'Alpha']]);
    it.values.layer = 'Near';
    syncImageNode({ images: [image] }, graph, it);
    assert.deepEqual(nodeSockets(it).outputs.map((s) => [s.name, s.type]), [['Combined', 'IMAGE'], ['Alpha', 'VALUE'], ['CryptoObject00', 'IMAGE'], ['Depth', 'VALUE']]);
    const [combined, alpha, far] = run(image, 'CMP_IMAGE', { layer: 'Near' }, ['Combined', 'Alpha', 'Depth']);
    near(pixel(combined, 1, 1), [0.5, 0.25, 0, 0.5], 1e-6);
    near(pixel(alpha, 1, 1), [0.5, 0.5, 0.5, 1], 1e-6);
    near(pixel(far, 1, 1), [5, 5, 5, 1], 1e-6);
    near(pixel(run(image, 'CMP_IMAGE', { layer: 'Near', use_straight_alpha_output: true }, ['Combined'])[0], 0, 0), [1, 0.5, 0, 0.5], 1e-6);
    it.values.image = 'plain';
    syncImageNode({ images: [image, { id: 'plain' }] }, graph, it);
    assert.deepEqual([graph.links[0].out, nodeSockets(it).outputs.map((s) => s.name)], ['Image', ['Image', 'Alpha']]);
  });

  test('a file with views gives the one named, or the one being rendered', async () => {
    // Channels are named layer.pass.view.channel.
    const part = (image, at = 0) => ({ data: image.data, at });
    const [left, right] = [filled(2, 2, [1, 0, 0, 1]), filled(2, 2, [0, 1, 0, 1])];
    const channels = Object.fromEntries([['left', left], ['right', right]].flatMap(([view, image]) => [...'RGBA'].map((c, i) => [`L.Combined.${view}.${c}`, part(image, i)])));
    const image = { id: 'x', ...keepPicture(await exr(2, 2, channels, { depth: '32', codec: 'NONE', notes: { multiView: ['left', 'right'] } })) };
    assert.deepEqual(imageLayers(image).views, ['left', 'right']);
    const seen = (view, rendered) => { const it = node('n', 'CMP_IMAGE', { image: 'x', view }); syncImageNode({ images: [image] }, null, it); return pixel(results([it], [], [['n', 'Combined']], { doc: { images: [image] }, images: {}, view: rendered, render: filled(2, 2, [0, 0, 0, 0]) })[0], 0, 0); };
    assert.deepEqual([seen('ALL'), seen('ALL', 'right'), seen('right'), seen('left', 'right')], [[1, 0, 0, 1], [0, 1, 0, 1], [0, 1, 0, 1], [1, 0, 0, 1]]);
  });

  test('a Cryptomatte node reads the mattes of an image file, names and all', async () => {
    const image = await layered();
    assert.deepEqual(imageMattes(image), [{ name: 'Near.CryptoObject', manifest: names.CryptoObject }]);
    const values = { from: 'IMAGE', matte: 'Near.CryptoObject', matteId: 'Cube' };
    const [matte, inside] = run(image, 'CMP_CRYPTOMATTE', values, ['Matte', 'Image']);
    near([0, 3].map((x) => pixel(matte, x, 0)[0]), [1, 0.25], 1e-6);
    // Without a wire it masks the picture of the same layer.
    near(pixel(inside, 3, 1), [0.125, 0.0625, 0, 0.125], 1e-6);
    near(pixel(run(image, 'CMP_CRYPTOMATTE', { ...values, Image: [1, 1, 1, 1] }, ['Image'])[0], 0, 1), [1, 1, 1, 1], 1e-6);
    const { passes, kind } = mattePasses(node('n', 'CMP_CRYPTOMATTE', { image: 'x', ...values }), { doc: { images: [image] } });
    assert.deepEqual([matteAt(passes, kind, [0.1, 0.5]), matteAt(passes, kind, [0.9, 0.5])], ['Cube', 'Ball']);
  });

  test('a Cryptomatte node reads the view layer it names', () => {
    const ids = filled(2, 2, [cryptoHash('Cube'), 1, 0, 0]);
    const render = filled(2, 2, [1, 1, 1, 1]);
    const passes = { light: {}, layers: { a: { image: render, passes: { light: {} } }, b: { image: filled(2, 2, [0, 0.5, 0, 1]), passes: { light: { CryptoObject00: ids } } } } };
    const read = (layer) => results([node('n', 'CMP_CRYPTOMATTE', { layer, matteId: 'Cube' })], [], [['n', 'Matte'], ['n', 'Image']], { render, passes, doc: { activeViewLayer: 'a', objects: [] } }).map((p) => pixel(p, 0, 0)[1]);
    assert.deepEqual([read('')[0], read('b')], [0, [1, 0.5]]);
  });

  test('a film without auto refresh stays at the picture it showed, until its own settings change', () => {
    const it = node('n', 'CMP_IMAGE', { clip: 'c', frame_duration: 50, use_auto_refresh: false });
    const doc = { frame: 7, clips: [{ id: 'c', kind: 'VIDEO', width: 2, height: 2, start: 1, length: 50 }] };
    const at = (frame) => { doc.frame = frame; syncImageNode(doc, null, it); let asked = null; results([it], [], [['n', 'Image']], { doc, frame, images: {}, clipFrame: (clip, n) => { asked = n; return { width: 2, height: 2, rgba: new Uint8ClampedArray(16) }; } }); return asked; };
    assert.deepEqual([at(7), at(20)], [6, 6]);
    it.values.frame_offset = 3;
    assert.equal(at(20), 22);
    it.values.use_auto_refresh = true;
    assert.equal(at(9), 11);
  });

  /** A film of three pictures, each a little brighter; the second has the depth 2. */
  async function film(make) { const frames = []; for (const n of [1, 2, 3]) frames.push({ name: `a_000${n}`, ...keepPicture(await make(n)) }); return { id: 'c', name: 'a', kind: 'IMAGES', width: 4, height: 2, start: 1, length: 3, frames, tracks: [] }; }
  const layersOf = (n) => encodeLayers([['Near.Combined', filled(4, 2, [n, 0, 0, 1])], ['Near.Depth', { ...filled(4, 2, [n * 1000, n * 1000, n * 1000, 1]), grey: true }], ['Near.CryptoObject00', filled(4, 2, [cryptoHash('Cube'), n / 4, 0, 0])], ['Far.Combined', filled(4, 2, [0, n * 10, 0, 1])]].map(([name, image]) => ({ name, image })), { format: 'OPEN_EXR_MULTILAYER', color_mode: 'RGBA', color_depth: '32', exr_codec: 'ZIP' }, names);
  const running = (more = {}) => ({ id: 'x', name: 'x', source: 'SEQUENCE', clip: 'c', dataUrl: '', user: { frames: 3, start: 1 }, ...more });

  test('a numbered series of layered files gives the layers, passes and mattes of each frame, beyond white', async () => {
    const clip = await film(layersOf);
    const at = (frame, type, values, out, extra = {}) => {
      const doc = { frame, images: [running(extra.image)], clips: [clip] };
      const it = node('n', type, values);
      if (type === 'CMP_IMAGE') syncImageNode(doc, null, it);
      return pixel(results([it], [], [['n', out]], { doc, frame, images: { x: { frame: 0 } }, render: filled(4, 2, [0, 0, 0, 0]) })[0], 0, 0)[out === 'Combined' ? 1 : 0];
    };
    assert.deepEqual([1, 2, 3].map((f) => at(f, 'CMP_IMAGE', { clip: 'c', layer: 'Far', frame_duration: 3 }, 'Combined')), [10, 20, 30]);
    assert.deepEqual([1, 2, 3].map((f) => at(f, 'CMP_IMAGE', { image: 'x', layer: 'Near' }, 'Depth')), [1000, 2000, 3000]);
    assert.deepEqual([1, 2, 3].map((f) => at(f, 'CMP_CRYPTOMATTE', { from: 'IMAGE', image: 'x', matteId: 'Cube' }, 'Matte')), [0.25, 0.5, 0.75]);
    // An image without auto refresh stays at the picture it was read at; a frame that was painted on has no layers left.
    assert.equal(at(3, 'CMP_IMAGE', { image: 'x', layer: 'Near' }, 'Depth', { image: { user: { frames: 3, start: 1, autoRefresh: false } } }), 1000);
    assert.equal(at(2, 'CMP_IMAGE', { image: 'x', layer: 'Near' }, 'Depth', { image: { edits: { 1: { dataUrl: 'x' } } } }), 0);
  });

  test('read layers of a long series are let go when there is no more room', async () => {
    const big = 1024;
    const bytes = await encodeLayers([{ name: 'L.Combined', image: filled(big, big, [1, 2, 3, 1]) }], { format: 'OPEN_EXR_MULTILAYER', color_mode: 'RGBA', color_depth: '16', exr_codec: 'ZIP' });
    const one = keepPicture(bytes);
    for (let n = 0; n < 40; n++) assert.equal(imagePass({ dataUrl: one.dataUrl, file: { ...one.file } }, { layer: 'L' }, 'Combined').data[1], 2);
    const { size, reads } = layersHeld();
    assert.ok(size <= 512 * 1024 * 1024 && reads >= 30 && reads <= 32, `${size} ${reads}`);
  });

  test('a 16-bit PNG keeps its numbers, an 8-bit one goes to the window', async () => {
    const image = filled(5, 3, [0.001, 0.5, 0.25, 1]);
    for (let i = 0; i < 15; i++) image.data[i * 4 + 3] = (i + 1) / 15;
    for (let i = 0; i < 15; i++) for (let c = 0; c < 3; c++) image.data[i * 4 + c] *= image.data[i * 4 + 3];
    const kept = keepPicture(await encodePicture(image, { format: 'PNG', color_mode: 'RGBA', color_depth: '16' }));
    assert.equal(kept.file.kind, 'PNG');
    const entry = withLight(kept, {});
    for (const i of [0, 7, 14]) near([...entry.data.slice(i * 4, i * 4 + 4)], [0.001, 0.5, 0.25, (i + 1) / 15], 4e-5);
    const plain = keepPicture(await encodePicture(image, { format: 'PNG', color_mode: 'RGBA', color_depth: '8' }));
    assert.ok(!plain.file && plain.dataUrl.startsWith('data:image/png'));
  });

  test('an image set to show a pass hands that pass to whatever uses it', async () => {
    const image = { ...(await layered()), show: { layer: 'Near', pass: 'Depth' } };
    const entry = showPart(image, image, {});
    assert.deepEqual([entry.width, ...entry.data.slice(0, 4)], [4, 5, 5, 5, 1]);
    assert.notEqual(shownPart(image), shownPart({}));
    assert.deepEqual([...showPart(image, { show: { layer: 'Near', pass: 'Combined' } }, {}).data.slice(0, 4)], [1, 0.5, 0, 0.5]);
  });

  test('a script that changes the layer, the image or the film of an Image node finds its new outputs at once', async () => {
    const doc = createDocument();
    const clip = await film(layersOf);
    Object.assign(doc, { compositorEnabled: true, images: [await layered(), running({ id: 'run' })], clips: [clip], compositor: { kind: 'COMPOSITOR', nodes: [node('i', 'CMP_IMAGE'), node('o', 'CMP_OUTPUT')], links: [{ from: 'i', out: 'Image', to: 'o', in: 'Image' }] } });
    const ctx = { doc, history: { push() {}, amend() {} } };
    const outs = () => nodeSockets(doc.compositor.nodes[0]).outputs.map((s) => s.name);
    const it = doc.compositor.nodes[0].values;
    it.image = 'x';
    touch(ctx);
    assert.deepEqual([outs(), doc.compositor.links[0].out], [['Combined', 'Alpha'], 'Combined']);
    it.layer = 'Near';
    touch(ctx);
    assert.deepEqual(outs(), ['Combined', 'Alpha', 'CryptoObject00', 'Depth']);
    const said = runPython(ctx, "import bpy\nn = bpy.context.scene.node_tree.nodes[0]\nn.layer = 'Far'\na = len(n.outputs)\nn.layer = 'Near'\nn.outputs['Depth']\nassert a == 2, a");
    assert.ok(!said.error, JSON.stringify(said.error));
    const anew = runPython(ctx, "import bpy\ns = bpy.context.scene\ns.use_nodes = True\nt = s.node_tree\nn = t.nodes.new('CompositorNodeImage')\nn.image = bpy.data.images[0]\nn.layer = 'Near'\nb = t.nodes.new('CompositorNodeBlur')\nt.links.new(n.outputs['Depth'], b.inputs['Image'])\nprint([o.name for o in n.outputs])");
    assert.ok(!anew.error && JSON.stringify(anew.output).includes('Depth'), JSON.stringify(anew));
    assert.equal(doc.compositor.links.at(-1).out, 'Depth');
    Object.assign(it, { image: 'run', layer: '' });
    touch(ctx);
    assert.deepEqual(it.layer, 'Far');
    it.image = null;
    touch(ctx);
    assert.deepEqual([outs(), doc.compositor.links[0].out], [['Image', 'Alpha'], 'Image']);
  });

  test('Keying Screen: the mean colour under each marker, spread by distance as the smoothness says', () => {
    const [w, h] = [20, 10];
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) rgba.set(i % w < 10 ? [0, 255, 0, 255] : [0, 0, 255, 255], i * 4);
    const track = (x, y) => ({ id: `${x}`, points: { 0: [x, y] }, pattern: [[-2, -2], [2, -2], [2, 2], [-2, 2]] });
    const clip = { id: 'c', kind: 'VIDEO', width: w, height: h, start: 1, length: 1, tracks: [track(5, 5), track(15, 5)] };
    for (const smoothness of [0, 0.5, 1]) {
      const [screen] = results([node('k', 'CMP_KEYING_SCREEN', { clip: 'c', Smoothness: smoothness })], [], [['k', 'Screen']], { doc: { frame: 1, clips: [clip] }, frame: 1, images: {}, clipFrame: () => ({ width: w, height: h, rgba }) });
      for (const [x, y] of [[0, 0], [7, 5], [12, 9]]) {
        // Places from 0 to 1 both ways; each weighs exp(−(d / r)²), r from 0.15 to 1.
        const weigh = (cx) => Math.exp(-(((x + 0.5) / w - cx) ** 2 + ((y + 0.5) / h - 0.5) ** 2) / (0.15 + 0.85 * smoothness) ** 2);
        const [a, b] = [weigh(0.25), weigh(0.75)];
        near(pixel(screen, x, y), [0, a / (a + b), b / (a + b), 1], 1e-5, `${smoothness} ${x},${y}`);
      }
    }
  });

  test('a render of several view layers and views is put together again after a change to the tree', async () => {
    const doc = createDocument();
    Object.assign(doc, { compositorEnabled: true, compositor: wired({ layer: 'b' }) });
    doc.render.multiview = { enabled: true, format: 'MULTIVIEW', views: [{ name: 'left', suffix: '_L' }, { name: 'right', suffix: '_R' }] };
    const raw = (c) => ({ image: filled(2, 2, [0, 0, 0, 1]), passes: { layers: { a: { image: filled(2, 2, [0, 0, 0, 1]), passes: {} }, b: { image: filled(2, 2, c), passes: {} } } } });
    const known = renderPlan(doc).map((p) => p.view).filter(Boolean);
    assert.equal(known.length, 2);
    const result = { views: known.map(({ name, suffix }, i) => ({ name, suffix, result: { raw: raw([i, 0.5, 0, 1]) } })) };
    const again = await recomposite(doc, result);
    assert.deepEqual(again.views.map((v) => pixel(v.result.linear, 0, 0)), [[0, 0.5, 0, 1], [1, 0.5, 0, 1]]);
    near(pixel((await recomposite(doc, { raw: raw([0.25, 0, 0, 1]) })).linear, 1, 1), [0.25, 0, 0, 1], 1e-6);
  });
});

describe('compositor: files', () => {
  const image = filled(5, 4, [0.25, 0.5, 1, 1]);
  const slots = [{ name: 'Image', image }, { name: 'Depth', path: 'passes/depth_', own_format: true, format: 'OPEN_EXR', color_depth: '32', color_mode: 'RGBA', exr_codec: 'NONE', image }];

  test('a File Output makes one file an input, named by its path and the frame, or one file of layers', async () => {
    const one = { node: { values: { ...NODE_TYPES.CMP_FILE_OUTPUT.props } }, slots };
    const files = await outputFiles([one], 7);
    assert.deepEqual(files.map((f) => f.name), ['Image0007.png', 'passes/depth_0007.exr']);
    assert.deepEqual([...files[0].bytes.slice(0, 4)], [137, 80, 78, 71]);
    const layered = await outputFiles([{ ...one, node: { values: { ...one.node.values, format: 'OPEN_EXR_MULTILAYER', layers_path: 'all##' } } }], 7);
    assert.deepEqual(layered.map((f) => f.name), ['all07.exr']);
    const text = Buffer.from(layered[0].bytes).toString('latin1');
    assert.ok(text.includes('Image.') && text.includes('Depth.'));
    assert.equal(fileName('a###b', 12, 'BMP'), 'a012b.bmp');
  });

  test('every format is written with its own signature, and one that the window must help with says so', async () => {
    const signs = { PNG: '\x89PNG', BMP: 'BM', TARGA: '\x00\x00\x02', TIFF: 'II', HDR: '#?RADIANCE', OPEN_EXR: '\x76\x2f\x31\x01' };
    for (const [format, sign] of Object.entries(signs)) {
      const bytes = await encodePicture(image, { format, color_mode: 'RGB', color_depth: format === 'OPEN_EXR' ? '16' : '8' });
      assert.equal(Buffer.from(bytes.slice(0, sign.length)).toString('latin1'), sign, format);
    }
    const said = [];
    const files = await outputFiles([{ node: { values: { ...NODE_TYPES.CMP_FILE_OUTPUT.props, format: 'JPEG' } }, slots: [slots[0]] }], 1, { problem: (text) => said.push(text) });
    assert.equal(files.length + said.length, 1);
    assert.ok((await exr(2, 1, { R: { data: [1, 0, 0, 0, 0, 0, 0, 0], at: 0 } }, { codec: 'NONE' })).length > 100);
  });
});
