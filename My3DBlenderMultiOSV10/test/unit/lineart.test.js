// Line art and the looks of drawings: lines against the reference program's, following the scene, baking, textures, gradients, dots and weights.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { addObject, createDocument, defaultCamera, defaultLight, defaultMaterial, setFrame, strokeDeformer } from '../../src/core/doc.js';
import { insertKey } from '../../src/core/anim.js';
import { DRAWING_LINE_MAPS, collectionLineArt, materialLineArt, materialLook, objectLineArt } from '../../src/core/blendlineart.js';
import { GP_MODIFIERS, applyGPModifiers, createGPModifier, gpencilMeshes } from '../../src/core/gpencil.js';
import { lookNodes, lookPicture } from '../../src/core/gpencillook.js';
import { lineArtStrokes } from '../../src/core/lineart.js';
import { LINE_ART_PROPS } from '../../src/core/lineartprops.js';
import { createMesh, cubeMesh, edgeKey } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { LINE_ART_CASES } from './lineart.data.js';

const DEG = 180 / Math.PI;
const near = (a, b, e = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= e, `${what} ${a} is not near ${b}`);
/** The reference's names for the settings, as the import of its files has them. */
const OURS = Object.fromEntries(Object.entries(DRAWING_LINE_MAPS.LINEART[1]).filter(([, v]) => typeof v === 'string').map(([ours, theirs]) => [theirs, ours]));

function sceneOf({ scene: s, set }) {
  const doc = createDocument();
  Object.assign(doc.render, { width: 800, height: 600, percent: 100 });
  const root = doc.collections[0].id;
  for (const [name, c] of Object.entries(s.cols)) doc.collections.push({ id: `c_${name}`, name, parent: root, hide: false, exclude: false, lineArt: { usage: c.usage, ...(c.mask ? { intersectionMask: c.mask } : {}) } });
  const ids = {};
  for (const o of s.objs) {
    const materials = o.mats.map((m) => { const x = { ...defaultMaterial(m.name), lineArt: { maskOn: m.on, mask: m.mask, occlusion: m.occ } }; doc.materials.push(x); return x.id; });
    const data = createMesh(o.verts, o.faces, { loose: o.loose, smooth: o.smooth, faceMat: o.mat });
    const keys = (list) => Object.fromEntries(list.map(([a, b]) => [edgeKey(a, b), true]));
    if (o.sharp.length || o.marks.length) data.marks = { sharp: keys(o.sharp), freestyle: keys(o.marks) };
    if (o.fmarks.length) data.faceMarks = o.faces.map((_, i) => o.fmarks.includes(i));
    data.vgroups = Object.entries(o.vg).map(([name, w]) => ({ name, w: Object.fromEntries(w.map((x, i) => [i, x])) }));
    const obj = addObject(doc, { type: 'MESH', name: o.name, data, materials });
    obj.collection = `c_${o.col}`;
    obj.lineArt = { usage: o.usage };
    ids[o.name] = obj.id;
  }
  const turned = (r) => r.map((x) => x * DEG);
  const cam = addObject(doc, { type: 'CAMERA', name: 'Cam', data: { ...defaultCamera(), kind: s.cam.kind, lens: s.cam.lens, orthoScale: s.cam.ortho, clipStart: s.cam.cs, clipEnd: s.cam.ce }, location: s.cam.loc, rotation: turned(s.cam.rot) });
  doc.activeCamera = cam.id;
  if (s.light) ids.Light = addObject(doc, { type: 'LIGHT', name: 'Light', data: defaultLight(s.light.kind), location: s.light.loc, rotation: turned(s.light.rot) }).id;
  const drawing = addObject(doc, { type: 'GPENCIL', name: 'gp', data: { layers: [], modifiers: [] } });
  const m = { ...Object.fromEntries(Object.entries(LINE_ART_PROPS).map(([k, p]) => [k, p.def])), contour: false, crease: false, intersection: false, edgeMark: false, loose: false, depthOffset: 0 };
  for (const [k, v] of Object.entries(set)) m[k === 'light_contour_object' ? 'lightObject' : OURS[k]] = typeof v === 'string' && v[0] === '@' ? ids[v.slice(1)] : k === 'crease_threshold' ? v * DEG : v;
  return { doc, drawing, m };
}
const lengthOf = (lines) => lines.reduce((n, s) => n + s.reduce((x, p, i) => x + (i ? Math.hypot(...p.map((y, k) => y - s[i - 1][k])) : 0), 0), 0);
/** How much of the lines `a` has no line of `b` where it lies. */
function apart(a, b) {
  const pieces = b.flatMap((s) => s.slice(1).map((p, i) => [s[i], p]));
  const close = (p) => pieces.some(([c, d]) => {
    const e = d.map((x, j) => x - c[j]);
    const u = Math.max(0, Math.min(1, e.reduce((z, x, j) => z + x * (p[j] - c[j]), 0) / (e.reduce((z, x) => z + x * x, 0) || 1e-12)));
    return Math.hypot(...p.map((x, j) => x - c[j] - e[j] * u)) < 0.01;
  });
  let miss = 0;
  for (const s of a) for (let i = 1; i < s.length; i++) {
    const [from, to] = [s[i - 1], s[i]];
    const l = Math.hypot(...from.map((x, k) => x - to[k]));
    const n = Math.max(1, Math.ceil(l / 0.05));
    for (let k = 0; k < n; k++) if (!close(from.map((x, j) => x + (to[j] - x) * ((k + 0.5) / n)))) miss += l / n;
  }
  return miss;
}
const compare = (tags) => {
  for (const tag of tags) {
    const c = LINE_ART_CASES.find((x) => x.tag === tag);
    assert.ok(c, `the case ${tag} is there`);
    const { doc, drawing, m } = sceneOf(c);
    const lines = lineArtStrokes(doc, drawing, m, 1).map((s) => s.points);
    near(lengthOf(lines), lengthOf(c.lines), 0.01 + lengthOf(c.lines) * 0.002, `${tag}: length`);
    assert.ok(apart(c.lines, lines) < 0.02 && apart(lines, c.lines) < 0.02, `${tag}: the lines lie where the reference has them`);
  }
};

const plainScene = () => {
  const doc = createDocument();
  doc.objects = [];
  doc.images = [{ id: 'i', name: 'Two pixels' }];
  const cam = addObject(doc, { type: 'CAMERA', name: 'Cam', data: { ...defaultCamera(), kind: 'ORTHO', orthoScale: 2 }, location: [0, 0, 5] });
  doc.activeCamera = cam.id;
  Object.assign(doc.world, { color: [0, 0, 0], strength: 0, useNodes: false });
  return doc;
};
const sheet = (doc, layer, stroke, modifiers = []) => addObject(doc, { type: 'GPENCIL', name: 'D', data: { activeLayer: 0, modifiers, layers: [{ name: 'L', hide: false, color: [0, 1, 0], fillColor: [0, 0, 0], strokes: [{ frame: 1, ...stroke }], ...layer }] } });
const SQUARE = { points: [[-0.8, -0.8, 0], [0.8, -0.8, 0], [0.8, 0.8, 0], [-0.8, 0.8, 0], [-0.8, -0.8, 0]], width: 0.001 };
const WHOLE = { textureOffset: [-0.8, -0.8], textureScale: [1.6, 1.6] };
const PICTURE = { width: 2, height: 1, rgba: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 128]) };
function pixels(doc, places, samples = 16) {
  const size = 16;
  const scene = buildRenderScene(doc, { width: size, height: size, images: { i: PICTURE } });
  scene.images = { i: PICTURE };
  const { data } = renderImage(scene, { samples });
  return places.map(([x, y]) => { const i = (Math.floor(((1 - y) / 2) * size) * size + Math.floor(((x + 1) / 2) * size)) * 4; return [...data.slice(i, i + 3)]; });
}

describe('line art: the lines of the reference', () => {
  test('contours, creases and what stands in front, by level', () => compare(['cube contour', 'cube crease', 'cube both', 'cube both overlap', 'cube level 1', 'two contour', 'two both', 'two level 1', 'two level 3']));
  test('silhouettes of a group and of each object', () => compare(['two GROUP False', 'two GROUP True', 'two INDIVIDUAL False']));
  test('where objects run through each other', () => compare(['inter 0-10', 'inter all', 'floor']));
  test('where light ends, shadows fall and which side of them is drawn', () => compare(['sun two lc', 'sun two shadow 0-9', 'sun two ILLUMINATED', 'point two lc', 'point two shadow 0-9']));
  test('marks, faces that choose, material borders and masks', () => compare(['marks', 'marks+crease', 'fm {"use_face_mark_invert": true}', 'fm {"use_face_mark_boundaries": true}', 'mat border', 'mat border+', 'mask (0,) False', 'mask (0,) True', 'occ2 lv0-2']));
});

describe('line art: a modifier that keeps itself up to date', () => {
  const made = () => {
    const doc = createDocument();
    doc.objects = [];
    doc.activeCamera = addObject(doc, { type: 'CAMERA', name: 'Cam', data: defaultCamera(), location: [7.3589, -6.9258, 4.9583], rotation: [63.559, 0, 46.692] }).id;
    const cube = addObject(doc, { type: 'MESH', name: 'Cube', data: cubeMesh(2) });
    const layer = (name) => ({ name, hide: false, color: [0, 0, 0], strokes: [] });
    const obj = addObject(doc, { type: 'GPENCIL', name: 'Lines', data: { activeLayer: 0, layers: [layer('A'), layer('B')] } });
    doc.activeId = obj.id;
    doc.selected = [obj.id];
    return { doc, cube, obj };
  };
  const points = (doc, obj) => gpencilMeshes(obj.data, doc.frame, strokeDeformer(doc, obj)).map((p) => [p.layer.name, p.lines.verts]);
  test('it draws on the layer in hand and follows what moves', () => {
    const { doc, cube, obj } = made();
    obj.data.activeLayer = 1;
    run({ doc }, 'gpencil.modifier_add', { type: 'LINEART' });
    const first = points(doc, obj);
    assert.deepEqual(first.map(([name]) => name), ['B']);
    assert.ok(first[0][1].length > 10);
    cube.location = [1, 0, 0];
    doc._rev = (doc._rev ?? 0) + 1;
    const second = points(doc, obj);
    const middle = (v) => v.reduce((n, p) => n + p[0], 0) / v.length;
    near(middle(second[0][1]) - middle(first[0][1]), 1, 0.15);
    assert.equal(obj.data.layers[1].strokes.length, 0, 'the drawing itself holds nothing');
    Object.assign(cube, { hide: true, hideRender: true });
    doc._rev++;
    assert.deepEqual(points(doc, obj), []);
  });
  test('baked, it stays with its frames until it is cleared', () => {
    const { doc, cube, obj } = made();
    Object.assign(doc, { frameStart: 1, frameEnd: 3 });
    insertKey(cube, 'location.0', 1);
    cube.location = [2, 0, 0];
    insertKey(cube, 'location.0', 3);
    setFrame(doc, 2);
    run({ doc }, 'gpencil.modifier_add', { type: 'LINEART' });
    run({ doc }, 'object.lineart_bake_strokes');
    assert.equal(doc.frame, 2);
    const [m] = obj.data.modifiers;
    assert.deepEqual(Object.keys(m.baked), ['1', '2', '3']);
    const at2 = points(doc, obj)[0][1];
    Object.assign(cube, { hide: true, hideRender: true });
    assert.deepEqual(points(doc, obj)[0][1], at2, 'the scene no longer matters');
    setFrame(doc, 3);
    assert.notDeepEqual(points(doc, obj)[0][1], at2);
    run({ doc }, 'object.lineart_clear', { clear_all: true });
    assert.equal(m.baked, undefined);
    assert.deepEqual(points(doc, obj), []);
  });
  test('modifiers are ordered, copied and applied', () => {
    const { doc, obj } = made();
    const ctx = { doc };
    run(ctx, 'gpencil.modifier_add', { type: 'LINEART' });
    run(ctx, 'gpencil.modifier_add', { type: 'OFFSET' });
    obj.data.modifiers[1].location = [0, 0, 1];
    run(ctx, 'gpencil.modifier_copy', { index: 1 });
    assert.deepEqual(obj.data.modifiers.map((m) => m.type), ['LINEART', 'OFFSET', 'OFFSET']);
    assert.notEqual(obj.data.modifiers[1].location, obj.data.modifiers[2].location);
    run(ctx, 'gpencil.modifier_move', { index: 0, direction: 'DOWN' });
    assert.deepEqual(obj.data.modifiers.map((m) => m.type), ['OFFSET', 'LINEART', 'OFFSET']);
    run(ctx, 'gpencil.modifier_remove', { index: 0 });
    const before = points(doc, obj)[0][1];
    run(ctx, 'gpencil.modifier_apply', { index: 0 });
    assert.ok(obj.data.layers[0].strokes.length > 0, 'the lines are the drawing\'s own now');
    const after = points(doc, obj)[0][1];
    assert.equal(after.length, before.length);
    after.forEach((p, i) => p.forEach((x, k) => near(x, before[i][k], 1e-6)));
  });
});

describe('drawings: textures, gradients, dots and weights', () => {
  test('a plain layer is drawn as it always was', () => {
    const doc = plainScene();
    const obj = sheet(doc, { fill: true }, { ...SQUARE, width: 2 });
    const [part] = gpencilMeshes(obj.data, 1, strokeDeformer(doc, obj));
    assert.equal(part.lineLook, null);
    assert.equal(part.fillLook, null);
    assert.equal(part.lines.uvs ?? null, null);
    assert.equal(part.fills.uvs ?? null, null);
    assert.deepEqual(part.lines, gpencilMeshes(obj.data, 1)[0].lines);
    assert.ok(buildRenderScene(doc).materials.every((m) => !m.nodes));
  });
  test('gradients and pictures fill areas in a render, with their own opacity', () => {
    const at = [[-0.6, 0.01], [0.2, 0.01], [0.6, 0.01]];
    const shot = (layer, samples) => { const doc = plainScene(); sheet(doc, { fill: true, ...WHOLE, ...layer }, SQUARE); return pixels(doc, at, samples); };
    const middle = (x) => (Math.floor(((x + 1) / 2) * 16) + 0.5) / 8 - 1;
    const share = at.map(([x]) => (middle(x) + 0.8) / 1.6);
    const gradient = { fillColor: [1, 0, 0], fillStyle: 'GRADIENT', fillColor2: [0, 0, 1] };
    shot(gradient).forEach((c, i) => { near(c[0], 1 - share[i], 0.02, 'red'); near(c[2], share[i], 0.02, 'blue'); });
    shot({ ...gradient, flipFill: true, fillMix: 0.5 }).forEach((c, i) => { near(c[2], 1 - share[i] / 2, 0.02, 'turned blue'); near(c[0], share[i] / 2, 0.02, 'turned red'); });
    shot({ ...gradient, fillOpacity2: 0 }, 400).forEach((c, i) => { near(c[0], (1 - share[i]) ** 2, 0.06, 'fading red'); near(c[2], share[i] * (1 - share[i]), 0.06, 'fading blue'); });
    shot({ ...gradient, gradientType: 'RADIAL' }).forEach((c, i) => near(c[2], Math.min(1, Math.hypot(2 * share[i] - 1, 0.02)), 0.03, 'round blue'));
    const [left, , right] = shot({ fillStyle: 'TEXTURE', fillImage: 'i', textureClamp: true, fillColor: [0, 1, 0] }, 400);
    left.forEach((x, k) => near(x, k ? 0 : 1, 0.01));
    near(right[2], 128 / 255, 0.06, 'the half clear half');
    const [mixed] = shot({ fillStyle: 'TEXTURE', fillImage: 'i', textureClamp: true, fillColor: [0, 1, 0], fillMix: 0.25 });
    near(mixed[0], 0.75, 0.01);
    near(mixed[1], 0.25, 0.01);
  });
  test('the viewport\'s picture of a look says what the renderers\' shader says', () => {
    const line = { kind: 'LINEAR', from: [1, 0, 0, 1], to: [0, 0, 1, 0.5], reach: 0.5 };
    const p = lookPicture(line, {});
    const last = (p.width - 1) * 4;
    const toLinear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    near(toLinear(p.rgba[0]), 1, 0.01);
    near(toLinear(p.rgba[last]), 0.5, 0.01);
    near(toLinear(p.rgba[last + 2]), 0.5, 0.01);
    near(p.rgba[last + 3] / 255, 0.75, 0.01);
    assert.equal(lookPicture({ kind: 'IMAGE', image: 'gone', mix: 0 }, {}), null);
    assert.deepEqual([...lookPicture({ kind: 'IMAGE', image: 'i', mix: 0, color: [0, 0, 0] }, { i: PICTURE }).rgba], [...PICTURE.rgba]);
    assert.ok(lookNodes(line, 1).nodes.some((n) => n.type === 'OUTPUT_MATERIAL'));
  });
  test('a picture runs along strokes by length or once for all, and the modifier moves it', () => {
    const spots = (modifier) => {
      const doc = plainScene();
      const obj = sheet(doc, { strokeStyle: 'TEXTURE', strokeImage: 'i' }, { points: [[0, 0, 0], [1, 0, 0], [3, 0, 0]], width: 2 }, modifier ? [{ ...createGPModifier('TEXTURE'), ...modifier }] : []);
      const [{ lines }] = gpencilMeshes(obj.data, 1, strokeDeformer(doc, obj));
      const at = new Map();
      lines.faces.forEach((f, i) => f.forEach((v, k) => at.set(Number(lines.verts[v][0].toFixed(4)), lines.uvs[i][k][0])));
      return at.get(1);
    };
    near(spots(null), 5);
    near(spots({ uvScale: 2, uvOffset: 0.1 }), 10.5);
    near(spots({ fitMethod: 'FIT_STROKE' }), 5 / 3);
  });
  test('dots and squares stand on the points, turned by the path or not at all', () => {
    const stand = (layer) => { const doc = plainScene(); const obj = sheet(doc, layer, { points: [[0, 0, 0], [1, 1, 0]], width: 20 }); return gpencilMeshes(obj.data, 1, strokeDeformer(doc, obj))[0].lines; };
    const reach = (m) => Math.max(...m.verts.slice(0, 4).map((v) => v[0]));
    const still = stand({ lineType: 'SQUARES', alignment: 'FIXED' });
    const turned = stand({ lineType: 'SQUARES', alignment: 'PATH' });
    assert.equal(still.faces.length, 2);
    near(reach(turned) / reach(still), Math.SQRT2, 1e-6, 'a square turned by 45 degrees');
    assert.ok(stand({ lineType: 'DOTS' }).verts.length > 16, 'dots are round');
  });
  test('weights by angle and by distance are the reference\'s', () => {
    const bend = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1], [2, 2, 1], [2, 1.5, 3]];
    const weights = (type, set, points, home) => {
      const doc = plainScene();
      const mark = addObject(doc, { type: 'EMPTY', name: 'Mark', data: {} });
      const obj = sheet(doc, {}, { points, width: 1 });
      if (home) obj.location = home;
      const m = createGPModifier(type);
      obj.data.modifiers = [{ ...m, ...('object' in m ? { object: mark.id } : {}), ...set }];
      return applyGPModifiers(obj.data, obj.data.layers[0], obj.data.layers[0].strokes, 1, strokeDeformer(doc, obj)).strokes[0].weights.Group;
    };
    const told = (got, want) => got.forEach((w, i) => near(w, want[i], 5e-4));
    told(weights('WEIGHT_ANGLE', { axis: 'X' }, bend), [0.134, 0.134, 0, 1, 0, 0.7575]);
    told(weights('WEIGHT_ANGLE', { axis: 'Y', angle: 30 }, bend), [0.5, 0.5, 0.134, 0.134, 0.5, 0.134]);
    told(weights('WEIGHT_ANGLE', { axis: 'Y', invertOutput: true, minimumWeight: 0.3 }, bend), [0.3, 0.3, 0.866, 1, 0.3, 1]);
    const row = Array.from({ length: 9 }, (_, i) => [i * 0.5, 0, 0]);
    const far = weights('WEIGHT_PROXIMITY', { distanceStart: 1, distanceEnd: 3 }, row, [0, 1, 0]);
    const steps = far.map((w, i) => [w, Math.max(0, Math.min(1, (Math.hypot(i * 0.5, 1) - 1) / 2))]);
    for (const [w, want] of steps) near(w, want, 1e-6);
    weights('WEIGHT_PROXIMITY', { distanceStart: 1, distanceEnd: 3, invertOutput: true, minimumWeight: 0.3 }, row, [0, 1, 0]).forEach((w, i) => near(w, Math.max(0.3, 1 - far[i]), 1e-6));
  });
  test('every modifier of drawings runs with its first settings', () => {
    for (const type of Object.keys(GP_MODIFIERS)) {
      const doc = plainScene();
      const obj = sheet(doc, {}, { points: [[0, 0, 0], [0.5, 0.2, 0], [1, 0, 0]], width: 2 }, [createGPModifier(type)]);
      for (const part of gpencilMeshes(obj.data, 1, strokeDeformer(doc, obj))) assert.ok(part.lines.verts.flat().every(Number.isFinite), type);
    }
  });
  test('a file\'s line art settings and drawing materials are read', () => {
    const rec = (values, subs = {}) => ({ get: (n) => values[n], has: (n) => n in values, sub: (n) => subs[n] ?? null });
    assert.deepEqual(objectLineArt(rec({}, { lineart: rec({ usage: 16, flags: 3, crease_threshold: 1, intersection_priority: 9 }) })), { usage: 'NO_INTERSECTION', creaseOn: true, crease: 57.29578, intersectionPriority: 9 });
    assert.equal(objectLineArt(rec({}, { lineart: rec({ usage: 0, flags: 0, crease_threshold: 2.44 }) })), null);
    assert.deepEqual(collectionLineArt(rec({ lineart_usage: 1, lineart_flags: 3, lineart_intersection_mask: 2, lineart_intersection_priority: 4 })), { usage: 'OCCLUSION_ONLY', intersectionMask: [false, true, false, false, false, false, false, false], intersectionPriority: 4 });
    assert.deepEqual(materialLineArt(rec({}, { lineart: rec({ flags: 5, transparency_mask: 4, mat_occlusion: 3, intersection_priority: 7 }) })), { maskOn: true, mask: [false, false, true, false, false, false, false, false], occlusion: 3, intersectionPriority: 7 });
    const look = materialLook(rec({ flag: 576, fill_style: 1, gradient_type: 1, mix_rgba: [1, 0.5, 0, 0.4], mix_factor: 0.3, texture_angle: Math.PI / 6, texture_scale: [2, 3], texture_offset: [0.1, 0.2], mode: 1, alignment_mode: 1 }), () => null);
    assert.deepEqual(look, { lineType: 'DOTS', alignment: 'OBJECT', fillStyle: 'GRADIENT', gradientType: 'RADIAL', fillColor2: [1, 0.5, 0], fillOpacity2: 0.4, flipFill: true, fillMix: 0.3, textureOffset: [0.1, 0.2], textureScale: [2, 3], textureAngle: 30 });
  });
});
