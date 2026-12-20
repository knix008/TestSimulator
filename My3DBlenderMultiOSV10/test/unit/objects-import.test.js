// Objects, collections, view layers, light linking and the two eyes of a .blend, against what the program that wrote it says of them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { importBlendScene } from '../../src/core/blendscene.js';
import { createDocument, isVisible, worldMatrix } from '../../src/core/doc.js';
import { activeLayer, collectionShows, layerFlag, layerLook, objectCollections, parentIds } from '../../src/core/viewlayers.js';

const ref = JSON.parse(readFileSync(new URL('./objects.blend.json', import.meta.url)));
function open(change = () => {}) {
  const doc = createDocument();
  doc.objects = [];
  change(doc);
  const left = importBlendScene(doc, new Uint8Array(Buffer.from(ref.file, 'base64'))).left;
  return { doc, left, of: (name) => doc.objects.find((o) => o.name === name), col: (name) => doc.collections.find((c) => c.name === name) };
}

test('Deltas, children of bones and of one or three vertices stand where the reference has them', () => {
  const { doc, of, left } = open();
  for (const [name, rows] of Object.entries(ref.world)) {
    const e = worldMatrix(doc, of(name)).elements;
    rows.forEach((row, r) => row.forEach((x, c) => assert.ok(Math.abs(e[c * 4 + r] - x) < 2e-6, `${name} ${r} ${c}: ${e[c * 4 + r]} and ${x}`)));
  }
  assert.deepEqual([of('OnBone').parentType, of('OnBone').parentBone, of('OnVert').parentVerts, of('OnThree').parentVerts], ['BONE', 'Fore', [2], [0, 2, 3]]);
  assert.deepEqual([of('Three').deltaLocation, of('Three').deltaScale], [[1, 0, 0.5], [2, 1, 0.5]]);
  assert.deepEqual(left, []);
});

test('Objects and collections that are in several places are in all of them, with their switches', () => {
  const { of, col, doc } = open();
  assert.deepEqual(objectCollections(of('One')).map((id) => doc.collections.find((c) => c.id === id).name).sort(), ['Alpha', 'Beta', 'Quiet']);
  assert.deepEqual(parentIds(col('Gamma')).map((id) => doc.collections.find((c) => c.id === id).name).sort(), ['Alpha', 'Beta']);
  assert.deepEqual([col('Alpha').colorTag, col('Hid').hideViewport, col('Quiet').hideRender, col('Beta').hideSelect], ['COLOR_03', true, true, true]);
  assert.deepEqual([of('Two').hideViewport, of('Two').holdout, of('Five').hide, isVisible(doc, of('Two')), isVisible(doc, of('Five'))], [true, true, true, false, false]);
});

test('View layers come with what they leave out, hide and cut, their material, world, samples and passes', () => {
  const { doc, col, of } = open();
  const [main, second] = doc.viewLayers;
  assert.deepEqual([main.name, second.name, activeLayer(doc) === main], ['Main', 'Second', true]);
  assert.equal(collectionShows(doc, col('Quiet').id, false), false);
  assert.deepEqual(['Alpha', 'Gamma', 'Beta'].map((n) => layerFlag(second, col(n).id, 'exclude')), [true, true, false]);
  assert.deepEqual([layerLook(doc, of('Four'), second).holdout, layerLook(doc, of('One'), second).indirectOnly, layerLook(doc, of('Four'), main).holdout], [true, true, false]);
  assert.deepEqual([second.use, second.samples, second.usePass.mist, main.usePass.mist, second.aovs, second.lightGroups], [false, 7, true, false, [{ name: 'Mine', type: 'COLOR' }, { name: 'Val', type: 'VALUE' }], [{ name: 'Key' }]]);
  assert.equal(doc.materials.find((m) => m.id === second.materialOverride).name, 'Over');
  assert.equal(doc.worlds.find((w) => w.id === second.worldOverride).name, 'Sky2');
});

test('A document with view layers of its own keeps them, and its active one takes what the file hides', () => {
  const { doc, col } = open((d) => { d.viewLayers[0].name = 'Mine'; });
  assert.deepEqual(doc.viewLayers.map((l) => l.name), ['Mine']);
  assert.equal(layerFlag(doc.viewLayers[0], col('Quiet').id, 'hide'), true);
});

test('Light linking, the views of a render and the eyes of a camera come along', () => {
  const { doc, of, col } = open();
  const list = (id) => doc.lightCollections.find((l) => l.id === id);
  const { receivers, blockers } = of('Lamp').lightLinking;
  assert.deepEqual(list(receivers).items, [{ object: of('One').id, state: 'INCLUDE' }, { object: of('Three').id, state: 'EXCLUDE' }, { collection: col('Gamma').id, state: 'INCLUDE' }]);
  assert.deepEqual([list(blockers).name, list(blockers).items], ['Blockers', [{ object: of('Four').id, state: 'INCLUDE' }]]);
  assert.equal(col('Receivers'), undefined);
  const m = doc.render.multiview;
  assert.deepEqual([m.enabled, m.format, m.output, m.views], [true, 'MULTIVIEW', 'STEREO_3D', [{ name: 'left', suffix: '_L', use: false }, { name: 'right', suffix: '_R', use: true }, { name: 'mid', suffix: '_M', use: true }]]);
  const s = of('Cam').data.stereo;
  assert.deepEqual([s.mode, s.pivot, s.distance, s.plane, s.spherical, s.poleMerge, s.poleFrom, s.poleTo], ['PARALLEL', 'RIGHT', 0.08, 2.5, true, true, 57.2958, 68.7549]);
});

test('A lens written as a script comes with its text and what its parameters are set to', () => {
  const { doc, of } = open();
  const { kind, script } = of('Scripted').data;
  assert.deepEqual([kind, script.values, doc.texts.map((x) => x.name), doc.texts[0].id === script.text, doc.texts[0].body === script.source], ['CUSTOM', { Wide: 2.5, Tint: [1, 0.5, 0.25] }, ['lens.osl'], true, true]);
});
