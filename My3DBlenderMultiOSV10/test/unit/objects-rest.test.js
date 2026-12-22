// What a collection is written to, and what goes into files of whole scenes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { insertKey } from '../../src/core/anim.js';
import { importABCScene } from '../../src/core/abcscene.js';
import { importBlendScene } from '../../src/core/blendscene.js';
import { importDAEScene } from '../../src/core/daescene.js';
import { addObject, createDocument, defaultCamera, defaultLight, defaultMaterial, setFrame, worldMatrix } from '../../src/core/doc.js';
import { exporterId, exporterStem, exporterValues, EXPORTERS } from '../../src/core/exporters.js';
import { importFBXScene } from '../../src/core/fbxscene.js';
import { importGLTFScene } from '../../src/core/gltf.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { createModifier } from '../../src/core/modifiers.js';
import { runPython } from '../../src/core/python.js';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { setLayerPart } from '../../src/core/layerparts.js';
import { shadowRow, shadowTree } from '../../src/core/shadowpass.js';
import { activeLayer, layerDocument } from '../../src/core/viewlayers.js';
import { SCENE_FILES, writeSceneFile } from '../../src/core/sceneexport.js';
import { importUSDScene } from '../../src/core/usdscene.js';

const R = JSON.parse(readFileSync(new URL('./objects.rest.json', import.meta.url), 'utf8'));
const near = (a, b, eps, what = '') => { assert.equal(a.length, b.length, what); a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= eps, `${what}: ${a} is not ${b}`)); };
const READ = { 'export_scene.gltf': importGLTFScene, 'export_scene.fbx': importFBXScene, 'wm.usd_export': importUSDScene, 'wm.usdc_export': importUSDScene, 'wm.usdz_export': importUSDScene, 'wm.alembic_export': importABCScene, 'wm.collada_export': (doc, bytes) => importDAEScene(doc, new TextDecoder().decode(bytes)) };
const defaults = (file) => Object.fromEntries(file.props.map((p) => [p.name, structuredClone(p.def)]));
function scene() {
  const doc = createDocument();
  const mat = { ...defaultMaterial('Red'), baseColor: [0.8, 0.1, 0.1] };
  doc.materials.push(mat);
  const box = addObject(doc, { type: 'MESH', name: 'Box', location: [2, 0, 1], data: cubeMesh(2), materials: [mat.id], modifiers: [{ ...createModifier('ARRAY'), count: 2 }] });
  insertKey(box, 'location.0', 1); box.location[0] = 4; insertKey(box, 'location.0', 5);
  addObject(doc, { type: 'CAMERA', name: 'Eye', location: [0, -8, 0], rotation: [90, 0, 0], data: defaultCamera() });
  addObject(doc, { type: 'LIGHT', name: 'Lamp', location: [0, 0, 5], data: defaultLight('POINT') });
  setFrame(doc, 1);
  return { doc, box };
}
const write = (doc, id, values = {}, ids = null) => { const file = SCENE_FILES.find((f) => f.id === id); return writeSceneFile(doc, file, { ...defaults(file), ...values }, ids); };
const read = (id, bytes) => { const doc = createDocument(); READ[id](doc, typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes); return doc; };
const meshes = (doc) => doc.objects.filter((o) => o.type === 'MESH');
const moves = (doc) => doc.objects.some((o) => Object.keys(o.anim?.fcurves ?? {}).length);

describe('objects: files of collections and scenes', () => {
  test('Every scene format leaves out lamps, cameras, movement and materials when told to, and cuts faces into triangles', () => {
    const off = {
      'export_scene.gltf': { export_cameras: false, export_lights: false, export_animations: false, export_materials: 'NONE', export_texcoords: false },
      'export_scene.fbx': { object_types: ['MESH'], bake_anim: false, use_triangles: true }, 'wm.alembic_export': { uvs: false, triangulate: true, init_scene_frame_range: false, start: 1, end: 1 },
      'wm.collada_export': { apply_modifiers: true, triangulate: true, include_animations: false },
    };
    for (const file of SCENE_FILES) {
      const { doc } = scene();
      const before = JSON.stringify(doc);
      // Some formats leave lamps, cameras, modifiers and movement (USD, as in the reference) out until they are asked for.
      const whole = read(file.id, write(doc, file.id, { 'export_scene.gltf': { export_cameras: true, export_lights: true, export_apply: true }, 'wm.collada_export': { apply_modifiers: true, triangulate: false }, 'wm.usd_export': { export_animation: true }, 'wm.usdc_export': { export_animation: true }, 'wm.usdz_export': { export_animation: true } }[file.id] ?? {}));
      const less = read(file.id, write(doc, file.id, off[file.id] ?? { export_cameras: false, export_lights: false, export_animation: false, export_materials: false, export_uvmaps: false, triangulate_meshes: true }));
      assert.equal(JSON.stringify(doc), before, `${file.id} leaves the scene as it was`);
      assert.ok(whole.objects.some((o) => o.type === 'CAMERA') && moves(whole), `${file.id} whole`);
      // Collada and Alembic have no setting for kinds of objects, nor Collada one for materials and UVs.
      if (!['wm.alembic_export', 'wm.collada_export'].includes(file.id)) assert.deepEqual(less.objects.map((o) => o.type), ['MESH'], file.id);
      assert.ok(!moves(less), `${file.id} stands still`);
      if (file.id !== 'export_scene.gltf') assert.deepEqual([meshes(whole)[0].data.faces.length, meshes(less)[0].data.faces.length], [12, 24], file.id);
      if (!['export_scene.fbx', 'wm.alembic_export', 'wm.collada_export'].includes(file.id)) assert.deepEqual([meshes(whole)[0].materials.filter(Boolean).length, meshes(less)[0].materials.filter(Boolean).length], [1, 0], `${file.id} materials`);
      if (!['export_scene.fbx', 'wm.collada_export'].includes(file.id)) assert.ok(meshes(whole)[0].data.uvs?.some(Boolean) && !meshes(less)[0].data.uvs?.some((f) => f?.some((c) => c.some(Boolean))), `${file.id} UVs`);
    }
  });
  test('Scale goes for the place and the size, modifiers are left off, and only what is asked for is written', () => {
    const { doc, box } = scene();
    for (const id of ['export_scene.fbx', 'wm.alembic_export']) {
      const back = read(id, write(doc, id, { global_scale: 2 }));
      const m = worldMatrix(back, meshes(back)[0]).elements;
      near([m[12], m[13], m[14]], [worldMatrix(doc, box).elements[12] * 2, 0, 2], 1e-5, id);
      near([Math.hypot(m[0], m[1], m[2])], [2], 1e-5, id);
    }
    assert.equal(meshes(read('export_scene.fbx', write(doc, 'export_scene.fbx', { use_mesh_modifiers: false })))[0].data.verts.length, 8);
    const lamp = doc.objects.find((o) => o.name === 'Lamp');
    assert.deepEqual(read('wm.usd_export', write(doc, 'wm.usd_export', {}, new Set([lamp.id]))).objects.map((o) => o.name), ['Lamp']);
    doc.selected = [box.id];
    assert.deepEqual(read('export_scene.gltf', write(doc, 'export_scene.gltf', { use_selection: true })).objects.map((o) => o.name), ['Box']);
    doc.selected = [];
    assert.equal(write(doc, 'export_scene.gltf', { use_selection: true }), null);
  });
  test('The names files get hold no folder, whatever the document says', () => {
    const c = { name: 'My/Parts' };
    assert.deepEqual([{}, { name: 'C:\\Windows\\x.glb' }, { name: '//../../a.b.glb' }, { name: '..' }, { name: 'plain' }].map((e) => exporterStem(c, { op: 'export_scene.gltf', ...e })), ['My_Parts', 'x', 'a.b', 'My_Parts', 'plain']);
    assert.deepEqual(['IO_FH_gltf2', 'IO_FH_usd', 'wm.usdz_export', 'IO_FH_nothing', ''].map(exporterId), ['export_scene.gltf', 'wm.usd_export', 'wm.usdz_export', null, null]);
  });
  test('Exporters come from a .blend with their settings, and scripts read and change them', () => {
    const doc = createDocument();
    importBlendScene(doc, new Uint8Array(gunzipSync(Buffer.from(R.exporters, 'base64'))));
    const c = doc.collections.find((x) => x.name === 'Out');
    assert.deepEqual(c.exporters.map((e) => EXPORTERS[e.op][2]), ['IO_FH_gltf2', 'IO_FH_fbx', 'IO_FH_obj', 'IO_FH_usd', 'IO_FH_alembic', 'IO_FH_stl', 'IO_FH_ply']);
    assert.deepEqual([c.exporter, c.exporters[0].name, c.exporters[2].props.global_scale, c.exporters[2].props.forward_axis, exporterValues(SCENE_FILES.find((f) => f.id === 'wm.usd_export'), c.exporters[3]).export_lights], [2, 'thing.glb', 2, 'Y', false]);
    const r = runPython({ doc }, `import bpy
e = bpy.data.collections['Out'].exporters
e[0].filepath = '//far/away/new.glb'
print(len(e), e[0].name, e[0].filepath, bpy.data.collections['Out'].active_exporter_index)`);
    assert.equal(r.error ?? null, null);
    assert.equal(c.exporters[0].name, 'new.glb');
  });
});

describe('objects: what a view layer leaves out, against the reference', () => {
  const dull = (name, color = [0.5, 0.5, 0.5], more = {}) => ({ ...defaultMaterial(name), baseColor: color, specular: 0, roughness: 1, ...more });
  /** The scene the reference drew: a box, fog in a box, a hair, all in a grey-blue world with a sun from the front. */
  function row() {
    const doc = createDocument();
    Object.assign(doc.world, { color: [0.4, 0.5, 0.6], strength: 1 });
    Object.assign(doc.render, { width: 48, height: 16, percent: 100, samples: 32, denoise: false, motionBlur: { enabled: true, shutter: 0.5, position: 'CENTER' } });
    const grey = dull('D');
    const fog = { ...dull('V'), useNodes: true, nodes: { nodes: [{ id: 'a', type: 'VOLUME_ABSORPTION', x: 0, y: 0, values: { Color: [0, 0, 0, 1], Density: 0.5 } }, { id: 'o', type: 'OUTPUT_MATERIAL', x: 200, y: 0, values: {} }], links: [{ id: 'l', from: 'a', out: 'Volume', to: 'o', in: 'Volume' }] } };
    doc.materials.push(grey, fog);
    const eye = addObject(doc, { type: 'CAMERA', name: 'C', location: [0, -10, 0], rotation: [90, 0, 0], data: { ...defaultCamera(), kind: 'ORTHO', orthoScale: 12 } });
    doc.activeCamera = eye.id;
    addObject(doc, { type: 'LIGHT', name: 'L', rotation: [90, 0, 0], data: { ...defaultLight('SUN'), energy: 2, radius: 0 } });
    addObject(doc, { type: 'MESH', name: 'box', location: [-4.5, 0, 0], data: cubeMesh(1.5), materials: [grey.id] });
    addObject(doc, { type: 'MESH', name: 'air', location: [-1.5, 0, 0], data: cubeMesh(1.5), materials: [fog.id] });
    const hair = addObject(doc, { type: 'CURVES', name: 'H', materials: [grey.id], data: { sizes: [2], attributes: { position: { domain: 'POINT', type: 'FLOAT_VECTOR', values: [[1.5, 0, -0.75], [1.5, 0, 0.75]] }, radius: { domain: 'POINT', type: 'FLOAT', values: [0.7, 0.7] } } } });
    return { doc, hair };
  }
  const spots = (doc) => { const img = renderImage(buildRenderScene(layerDocument(doc, activeLayer(doc)))); return [5, 17, 29, 23].map((x) => [0, 1, 2, 3].map((c) => { let sum = 0; for (let y = 6; y < 10; y++) for (let i = x; i < x + 3; i++) sum += img.data[(y * 48 + i) * 4 + c]; return sum / 12; })); };
  test('The world, the surfaces with the fog in them, and the hair go from the picture as they do there', () => {
    for (const [film, part, name] of [[false, null, 'all'], [false, 'sky', 'use_sky'], [false, 'solid', 'use_solid'], [false, 'strand', 'use_strand'], [false, 'volumes', 'use_volumes'], [true, null, 'all'], [true, 'sky', 'use_sky']]) {
      const { doc } = row();
      doc.render.filmTransparent = film;
      if (part) setLayerPart(activeLayer(doc), part, false);
      const want = R.parts[`CYCLES ${film ? 'True' : 'False'} ${name}`];
      const got = spots(doc);
      [0, 1, 2, 4].forEach((i, k) => near(got[k], want[i], i === 2 ? 0.06 : 0.025, `${film} ${name} ${i}`));
    }
  });
  test('A layer goes without motion blur, volume objects and drawings by itself, and says nothing of it in the file until then', () => {
    const { doc } = row();
    const layer = activeLayer(doc);
    assert.ok(!('without' in layer) && layerDocument(doc, layer).render.motionBlur.enabled);
    for (const part of ['motionBlur', 'pencil', 'volumes']) setLayerPart(layer, part, false);
    assert.equal(layerDocument(doc, layer).render.motionBlur.enabled, false);
    assert.equal(doc.render.motionBlur.enabled, true);
    const cloud = addObject(doc, { type: 'VOLUME', name: 'Cloud', data: { kind: 'CONSTANT', density: 1, res: 4, colour: [0, 0, 0], emission: [0, 0, 0] } });
    const ids = () => buildRenderScene(layerDocument(doc, layer)).volumes.map((v) => v.id);
    assert.ok(!ids().includes(cloud.id));
    for (const part of ['motionBlur', 'pencil', 'volumes']) setLayerPart(layer, part, true);
    assert.ok(!('without' in layer) && ids().includes(cloud.id));
  });
  test('The switches come from a .blend, and scripts read and turn them', () => {
    const doc = createDocument();
    importBlendScene(doc, new Uint8Array(gunzipSync(Buffer.from(R.layers, 'base64'))));
    const layers = Object.fromEntries(doc.viewLayers.map((l) => [l.name, [Object.keys(l.without ?? {}).join(), Boolean(l.usePass?.shadow)]]));
    for (const [name, part] of [['no use_solid', 'solid'], ['no use_sky', 'sky'], ['no use_strand', 'strand'], ['no use_volumes', 'volumes'], ['no use_motion_blur', 'motionBlur'], ['no use_grease_pencil', 'pencil']]) assert.deepEqual(layers[name], [part, false], name);
    assert.deepEqual(layers['no use_pass_shadow'], ['', true]);
    const r = runPython({ doc }, `import bpy
a = bpy.context.scene.view_layers['no use_sky']
was = a.use_sky
a.use_sky = True
a.use_volumes = False
a.use_pass_shadow = True
print(was, a.use_sky, a.use_volumes, a.use_solid, a.use_pass_shadow)`);
    assert.equal(r.error ?? null, null);
    const layer = doc.viewLayers.find((l) => l.name === 'no use_sky');
    assert.deepEqual([layer.without, layer.usePass.shadow], [{ volumes: true }, true]);
  });
  test('The Shadow pass is the share of the light that gets there, colour by colour', () => {
    const scene = (lamps) => {
      const doc = createDocument();
      Object.assign(doc.render, { width: 32, height: 24, percent: 100 });
      const eye = addObject(doc, { type: 'CAMERA', name: 'C', location: [0, 0, 10], data: { ...defaultCamera(), kind: 'ORTHO', orthoScale: 10 } });
      doc.activeCamera = eye.id;
      const flat = cubeMesh(8);
      addObject(doc, { type: 'MESH', name: 'P', data: { ...flat, verts: [[-4, -4, 0], [4, -4, 0], [4, 4, 0], [-4, 4, 0]], faces: [[0, 1, 2, 3]], uvs: undefined } });
      addObject(doc, { type: 'MESH', name: 'Q', location: [0, 0, 0.75], data: cubeMesh(1.5) });
      for (const [kind, energy, location, rotation, color, more] of lamps) addObject(doc, { type: 'LIGHT', name: 'L', location, rotation: rotation.map((x) => x * 180 / Math.PI), data: { ...defaultLight(kind), energy, color, ...more } });
      return buildRenderScene(doc);
    };
    const white = [1, 1, 1];
    const suns = [['SUN', 2, [0, 0, 5], [0, 0.8, 0], white, { radius: 0 }], ['SUN', 1, [0, 0, 5], [-0.9, 0, 0], [1, 0, 0], { radius: 0 }]];
    const cases = { sun: suns.slice(0, 1), two: suns, point: [['POINT', 300, [-3, 0, 3], [0, 0, 0], white, { radius: 0 }]] };
    for (const [name, lamps] of Object.entries(cases)) {
      const s = scene(lamps);
      const tree = shadowTree(s);
      const want = R.shadow[name];
      const rows = want.map((_, y) => shadowRow(s, tree, y, { samples: 8 }));
      let [checked, off] = [0, 0];
      // Not at the edges, which the reference blurs over a pixel and a half.
      for (let y = 2; y < 22; y++) for (let x = 2; x < 30; x++) {
        const around = [-2, -1, 0, 1, 2].flatMap((j) => [-2, -1, 0, 1, 2].map((i) => want[y + j][x + i]));
        if (Math.max(...around) - Math.min(...around) > 0.06) continue;
        checked++;
        if (Math.abs(rows[y][x] - want[y][x]) > 0.04) off++;
      }
      assert.ok(checked > 250 && off === 0, `${name}: ${off} of ${checked}`);
    }
    assert.ok(Math.abs(shadowRow(scene([['SUN', 2, [0, 0, 5], [0, 0.8, 0], [1, 0, 0], { radius: 0 }]]), shadowTree(scene([])), 2)[16] - 1 / 3) < 0.01, 'a red lamp leaves two colours dark');
    assert.equal(shadowRow(scene([]), shadowTree(scene([])), 12)[16], 0);
  });
});
