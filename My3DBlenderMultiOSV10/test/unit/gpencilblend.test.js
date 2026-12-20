// Layers of drawings that light, darken or colour what is below them (blend modes), against pixels of the reference; and notes drawn over flat editors.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addObject, createDocument, defaultMaterial, deserialize, serialize } from '../../src/core/doc.js';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { withDrawings, withoutDrawings } from '../../src/ui/effectspass.js';
import { BLEND_IDS, hasBlends, layOn, layerSets } from '../../src/core/gpencilblend.js';
import { annotate, notesOf, useNotes } from '../../src/core/annotations.js';

const reference = JSON.parse(fs.readFileSync(new URL('./gpencilblend.reference.json', import.meta.url), 'utf8'));
// The reference's scenes: 64 × 32 pixels, a camera looking down from above on boxes of colour, layer by layer.
const box = (x0, y0, x1, y1, z, c) => ({ p: [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], c });
const COLOURS = [[0.8, 0.3, 0.1], [0.1, 0.6, 1], [0.5, 0.5, 0.5], [0, 0, 0], [1, 1, 1], [0.25, 0.75, 0.4]];
const scenes = {};
const one = (name, mode, alpha, { order = '2D', z2 = 0, film = false, opacity = 1 } = {}) => {
  const tops = COLOURS.map((c, i) => box(-4 + i, -2, -3 + i, 2, z2, [...c, alpha]));
  tops.push(box(2, -2, 4, 2, z2, [0.8, 0.4, 0.2, alpha]), box(3, -2, 4, 2, z2, [0.2, 0.6, 0.9, alpha]));
  scenes[name] = { order, film, layers: [{ name: 'base', b: [box(-4, -2, 4, 0, 0, [0.9, 0.5, 0.25, 1])] }, { name: 'top', blend: mode, opacity, b: tops }] };
};
for (const m of ['HARDLIGHT', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE']) { one(`${m} 1`, m, 1); one(`${m} 0.5`, m, 0.5); one(`${m} op.6`, m, 1, { opacity: 0.6 }); one(`${m} film`, m, 0.5, { film: true }); one(`${m} back`, m, 1, { order: '3D', z2: -1 }); one(`${m} 3d`, m, 0.5, { order: '3D', z2: 1 }); }
const stack = (name, layers, { order = '2D', film = false } = {}) => { scenes[name] = { order, film, layers: layers.map(([blend, z, opacity, boxes], i) => ({ name: String(i), blend, opacity, b: boxes.map(([x0, x1, c]) => box(x0, -2, x1, 2, z, c)) })) }; };
const [W, H, C, R] = [[1, 1, 1, 1], [0.5, 0.5, 0.5, 1], [0.9, 0.5, 0.25, 1], 'REGULAR'];
stack('subadd', [[R, 0, 1, [[-4, 0, C]]], ['SUBTRACT', 0, 1, [[-4, 4, W]]], ['ADD', 0, 1, [[-3, -1, H], [1, 3, H]]]]);
stack('hladd', [[R, 0, 1, [[-4, 0, C]]], ['HARDLIGHT', 0, 1, [[-4, 4, [0, 0, 0, 1]]]], ['ADD', 0, 1, [[-3, -1, H], [1, 3, H]]]]);
stack('semifront', [[R, 0, 1, [[-4, 0, [0.9, 0.5, 0.25, 0.5]]]], ['MULTIPLY', -1, 1, [[-4, 4, H]]]], { order: '3D' });
stack('multfront', [['MULTIPLY', 1, 1, [[-4, 0, H]]], [R, 0, 1, [[-4, 4, C]]]], { order: '3D' });
stack('within', [['MULTIPLY', 0, 1, [[-4, 0, H], [-2, 2, [0.8, 0.4, 0.2, 0.5]]]]]);

function sceneDoc(s) {
  const doc = createDocument();
  doc.objects = [];
  doc.world = { ...doc.world, color: [0.2, 0.45, 0.8], strength: 1, useNodes: false };
  Object.assign(doc.render, { width: 64, height: 32, percent: 100, samples: 8, viewTransform: 'STANDARD', filmTransparent: s.film, denoise: false, bounces: 2, engine: 'PATH' });
  const cam = addObject(doc, { type: 'CAMERA', name: 'C', location: [0, 0, 10], data: { kind: 'ORTHO', orthoScale: 8, lens: 50, clipStart: 0.1, clipEnd: 100 } });
  doc.activeCamera = cam.id;
  const materials = [];
  const layers = s.layers.map((l) => ({ name: l.name, hide: false, color: [0, 0, 0], opacity: l.opacity ?? 1, ...(l.blend && l.blend !== 'REGULAR' ? { blend: l.blend } : {}), strokes: l.b.map(({ p, c }) => {
    const mat = defaultMaterial(`M${materials.length}`);
    mat.gp = { showStroke: false, showFill: true, fillColor: c.slice(0, 3), fillAlpha: c[3] };
    doc.materials.push(mat);
    materials.push(mat.id);
    return { points: p, cyclic: true, width: 1, material: materials.length - 1 };
  }) }));
  addObject(doc, { type: 'GPENCIL', name: 'G', data: { pointOpacity: true, depthOrder: s.order, layers, activeLayer: 0 }, materials });
  return doc;
}
const SPOTS = [8, 24].flatMap((y) => Array.from({ length: 8 }, (_, i) => [4 + 8 * i, y]));
const trace = (doc) => renderImage(buildRenderScene(doc));

describe('Layers that blend', () => {
  test('each way of laying a colour on another', () => {
    const on = (mode, ink, cover = 1, opacity = 1, below = 0.4) => { const [added, left] = layOn(mode, opacity, 0, 1, ink, cover); return below * left + added; };
    assert.equal(on('ADD', 0.3), 0.7);
    assert.ok(Math.abs(on('SUBTRACT', 0.3) - 0.1) < 1e-12);
    assert.ok(Math.abs(on('MULTIPLY', 0.5) - 0.2) < 1e-12);
    assert.ok(Math.abs(on('DIVIDE', 0.5) - 0.8) < 1e-12);
    // As the reference does it: a dark colour takes twice its darkness away, a light one adds twice its lightness.
    assert.ok(Math.abs(on('HARDLIGHT', 0.25) - 0.1) < 1e-12);
    assert.ok(Math.abs(on('HARDLIGHT', 0.75) - 0.6) < 1e-12);
    // Colours come times their cover.
    assert.ok(Math.abs(on('MULTIPLY', 0.25, 0.5) - 0.3) < 1e-12, 'half covered: half way');
    assert.ok(Math.abs(on('REGULAR', 0.5, 1, 0.6) - 0.46) < 1e-12);
    assert.ok(on('DIVIDE', 1) > 1000, 'by next to nothing');
  });
  test('layers that only cover are one picture, the others each one of their own', () => {
    const data = { layers: [{ name: 'a', strokes: [] }, { name: 'b', strokes: [] }, { name: 'c', blend: 'ADD', opacity: 0.5, strokes: [] }, { name: 'd', strokes: [] }] };
    assert.deepEqual(layerSets(data).map((s) => [s.layers, s.mode, s.opacity]), [[['a', 'b'], 'REGULAR', 1], [['c'], 'ADD', 0.5], [['d'], 'REGULAR', 1]]);
    assert.ok(!hasBlends({ type: 'GPENCIL', data }), 'nothing drawn in it');
    data.layers[2].strokes.push({ points: [[0, 0, 0]] });
    assert.ok(hasBlends({ type: 'GPENCIL', data }));
  });
  test('the way is kept in the project file, and every way has a name', () => {
    const doc = sceneDoc(scenes['ADD 1']);
    const back = deserialize(serialize(doc));
    assert.equal(back.objects.find((o) => o.type === 'GPENCIL').data.layers[1].blend, 'ADD');
    assert.deepEqual(BLEND_IDS, ['REGULAR', 'HARDLIGHT', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE']);
  });
  for (const name of Object.keys(reference)) {
    test(`rendered as the reference: ${name}`, async () => {
      const doc = sceneDoc(scenes[name]);
      const start = withoutDrawings(doc);
      const img = await withDrawings(start, trace(start), trace);
      SPOTS.forEach(([x, y], i) => {
        const at = ((31 - y) * 64 + x) * 4;
        reference[name][i].forEach((want, k) => {
          const got = img.data[at + k];
          assert.ok(Math.abs(Math.min(want, 50) - Math.min(got, 50)) / Math.max(1, Math.abs(Math.min(want, 50))) <= 0.006, `spot ${i} channel ${k}: ${got} is not ${want}`);
        });
      });
    });
  }
});

describe('Notes over flat editors', () => {
  const plane = (where, k = 2) => ({ where, width: 400, height: 300, project: ([x, y]) => [100 + x * k, 200 - y * k], back: (x, y) => [(x - 100) / k, (200 - y) / k] });
  test('drawn in the editor\'s own places, kept for it alone, moved and grown with it', () => {
    const doc = createDocument();
    const ctx = { doc, notePlane: plane('node:SHADER:m1') };
    // From the bottom left, as the pointer gives them.
    assert.ok(annotate(ctx, [[100, 100], [140, 100], [180, 120]].map((mouse) => ({ mouse }))));
    const set = notesOf(doc, 'node:SHADER:m1');
    assert.ok(set, 'a set of its own');
    assert.equal(notesOf(doc, ''), null, 'not the 3D view\'s');
    assert.equal(notesOf(doc, 'image'), null, 'nor the image editor\'s');
    const stroke = set.layers[0].strokes[0];
    assert.ok(stroke.plane);
    assert.deepEqual(stroke.points[0], [0, 0, 0]);
    assert.deepEqual(stroke.points[2], [40, 10, 0]);
    // The same set may be shown in another editor too.
    useNotes(doc, 'image', set.id);
    assert.equal(notesOf(doc, 'image'), set);
    useNotes(doc, 'image', null);
    assert.equal(notesOf(doc, 'image'), null);
  });
  test('rubbed out where the editor shows them now, cut in two, and the 3D view\'s are left alone', () => {
    const doc = createDocument();
    const ctx = { doc, notePlane: plane('clip:c1') };
    annotate(ctx, Array.from({ length: 21 }, (_, i) => ({ mouse: [100 + i * 10, 100] })));
    annotate({ doc }, [{ mouse: [100, 100] }, { mouse: [300, 100] }]);
    // Zoomed out by two: the line is now half as long on the screen.
    const zoomed = { doc, notePlane: plane('clip:c1', 1) };
    assert.ok(annotate(zoomed, [{ mouse: [150, 150] }, { mouse: [150, 50] }], { mode: 'ERASER', radius: 5 }));
    const strokes = notesOf(doc, 'clip:c1').layers[0].strokes;
    assert.equal(strokes.length, 2);
    assert.ok(strokes[0].points.at(-1)[0] < 50 && strokes[1].points[0][0] > 50);
    assert.equal(notesOf(doc, '').layers[0].strokes.length, 1);
  });
});
