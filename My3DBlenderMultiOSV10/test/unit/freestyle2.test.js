// Line sets and line styles against the strokes the reference program gave for the same scene, styles written in Python, the pass and the SVG file.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { addObject, createDocument, defaultCamera, defaultMaterial } from '../../src/core/doc.js';
import { activeLineStyle, createStyledSet, drawFreestyle, freestyleOptions, freestylePass, freestyleStrokes, freestyleSvg } from '../../src/core/freestyle.js';
import '../../src/core/freestyle-py.js';
import { projectTo } from '../../src/core/lens.js';
import { freestyleOf } from '../../src/core/lineops.js';
import { STYLE_MODIFIERS, createStyleModifier, defaultLineStyle, defaultSelection } from '../../src/core/linestyle.js';
import { cubeMesh, planeMesh, uvSphereMesh } from '../../src/core/mesh.js';
import { getOp, run } from '../../src/core/ops.js';
import { buildRenderScene } from '../../src/core/pathtracer.js';
import '../../src/core/python.js';
import { STYLE_CASES } from './freestyle2.data.js';

/** The scene the reference was asked about: a cube of two materials, a ball in it, a turned cube behind and a plane. */
function scene(kind = 'basic', lens = 50) {
  const doc = createDocument();
  doc.objects = [];
  const mat = (name, baseColor) => { const m = { ...defaultMaterial(name), baseColor }; doc.materials.push(m); return m.id; };
  const [red, green, blue] = [mat('Red', [0.8, 0.1, 0.1]), mat('Green', [0.1, 0.8, 0.1]), mat('Blue', [0.1, 0.1, 0.8])];
  const add = (name, data, location, rotation, materials) => addObject(doc, { type: 'MESH', name, data, location, rotation, materials });
  const cube = cubeMesh(2);
  if (kind === 'basic') {
    cube.faceMat = cube.faces.map((_, i) => i % 2);
    add('Cube', cube, [0, 0, 0], [0, 0, 0], [red, green]);
    const ball = uvSphereMesh(24, 12, 1);
    ball.smooth = true;
    add('Sphere', ball, [-1.6, 1.2, 0.3], [0, 0, 0], [blue]);
    add('Back', cubeMesh(1.5), [-3, 3, 0], [10, 20, 30], [green]);
    add('Plane', planeMesh(2.5), [2.5, -1, -1], [0, 0, 15], [blue]);
  } else add('Cube', cube, [0, 0, 0], [0, 0, 0], [red]);
  const cam = addObject(doc, { type: 'CAMERA', name: 'Camera', data: { ...defaultCamera(), lens }, location: [7.3589, -6.9258, 4.9583], rotation: [63.559, 0, 46.692] });
  doc.activeCamera = cam.id;
  Object.assign(doc.render, { width: 480, height: 270, percent: 100 });
  return doc;
}
const draw = (doc, set, viewMap = {}) => {
  const options = freestyleOptions();
  doc.render.freestyle = { enabled: true, thickness: 1.5, color: [0, 0, 0], crease: 40, ...options, baseLines: false, sets: [set], viewMap: { ...options.viewMap, creaseAngle: 134.43, materialBoundaries: true, ...viewMap } };
  return freestyleStrokes(doc, buildRenderScene(doc), doc.render.freestyle)[0]?.strokes ?? [];
};
const lengthOf = (s) => s.verts.reduce((n, v, i) => (i ? n + Math.hypot(v.p2[0] - s.verts[i - 1].p2[0], v.p2[1] - s.verts[i - 1].p2[1]) : 0), 0);
const sum = (list) => list.reduce((a, b) => a + b, 0);
function answer(c) {
  const doc = scene(c.kind, c.lens);
  const id = (name) => doc.objects.find((o) => o.name === name)?.id;
  const style = { ...defaultLineStyle(), useSorting: false, ...structuredClone(c.style) };
  for (const kind of ['color', 'alpha', 'thickness', 'geometry']) for (const m of style[`${kind}Modifiers`]) if (m.target) m.target = id(m.target);
  const set = { ...createStyledSet('Set'), ...defaultSelection(), ...structuredClone(c.set), style };
  if (set.collection === 'K') { doc.collections.push({ id: 'K', name: 'K', parent: doc.collections[0].id, hide: false, exclude: false }); doc.objects.find((o) => o.name === 'Cube').collection = 'K'; }
  const strokes = draw(doc, set, { faceSmoothness: Boolean(c.smooth), ...c.vm });
  const all = strokes.flatMap((s) => s.verts);
  const mean = (f) => sum(all.map(f)) / (all.length || 1);
  return { count: strokes.length, length: sum(strokes.map(lengthOf)), alpha: mean((v) => v.alpha), color: [0, 1, 2].map((k) => mean((v) => v.color[k])), thickness: mean((v) => v.thickness[0] + v.thickness[1]) };
}
/** Compares the cases whose names begin so with the reference: `slack` is how far the length may be off, as a share. */
function check(names, { slack = 0.004, look = 0.02 } = {}) {
  const cases = STYLE_CASES.filter((c) => names.some((n) => (n.endsWith('*') ? c.name.startsWith(n.slice(0, -1)) : c.name === n)));
  assert.ok(cases.length >= names.length, 'every case is there');
  for (const c of cases) {
    const got = answer(c);
    assert.equal(got.count, c.ref.count, `${c.name}: strokes`);
    assert.ok(Math.abs(got.length - c.ref.length) <= Math.max(0.6, c.ref.length * slack), `${c.name}: length ${got.length} and not ${c.ref.length}`);
    assert.ok(Math.abs(got.alpha - c.ref.alpha) <= look, `${c.name}: alpha ${got.alpha} and not ${c.ref.alpha}`);
    assert.ok(Math.abs(got.thickness - c.ref.thickness) <= look * Math.max(1, c.ref.thickness), `${c.name}: thickness ${got.thickness} and not ${c.ref.thickness}`);
    got.color.forEach((x, k) => assert.ok(Math.abs(x - c.ref.color[k]) <= look, `${c.name}: colour ${got.color} and not ${c.ref.color}`));
  }
}

describe('freestyle: line sets and styles as the reference draws them', () => {
  test('line sets pick edges by type, visibility, image border and collection', () => check(['plain', 'cube', 'hidden', 'range', 't_*', 'ib', 'ib3', 'col', 'colx']));
  test('strokes are chained, split, sorted, cut to length and dashed', () => check(['nochain', 'notsame', 'splitmb', 'splitlen', 'splitpat', 'lmin', 'lmax', 'count', 'sort*', 'dash*', 'pos_*', 'caps_*']));
  test('alpha modifiers follow the stroke, the camera, an object, the material, the tangent and the crease', () => check(['a_blend_*', 'a_along*', 'a_cam', 'a_obj', 'a_mat', 'a_matl', 'a_matd', 'a_tan', 'a_crease']));
  test('thickness modifiers do, and calligraphy follows the pen', () => check(['h_along', 'h_blend', 'h_posmod', 'h_mat', 'h_tan', 'h_call', 'h_crease']));
  test('colour modifiers do', () => check(['c_along', 'c_mult', 'c_cam', 'c_obj', 'c_mat', 'c_matr', 'c_tan', 'c_crease']));
  test('geometry modifiers move, bend and cut strokes', () => check(['g_offset', 'g_tr_*', 'g_back', 'g_guide', 'g_samp', 'g_sin'], { slack: 0.01 }));
  test('noise keeps its own pattern for a seed and gives another for another', () => {
    const at = (seed) => draw(scene('cube'), { ...createStyledSet('S'), style: { ...defaultLineStyle(), geometryModifiers: [{ ...createStyleModifier('geometry', 'PERLIN_NOISE_2D'), seed }] } }).map((s) => s.verts.map((v) => v.p2));
    assert.deepEqual(at(3), at(3));
    assert.notDeepEqual(at(3), at(4));
  });
  test('every modifier of every kind changes the strokes and none breaks them', () => {
    const look = (doc, style) => JSON.stringify(draw(doc, { ...createStyledSet('S'), style }).map((s) => s.verts.map((v) => [v.p2, v.color, v.alpha, v.thickness])));
    const plain = look(scene(), { ...defaultLineStyle(), thickness: 3 });
    for (const kind of Object.keys(STYLE_MODIFIERS)) for (const type of Object.keys(STYLE_MODIFIERS[kind])) {
      const doc = scene();
      const m = createStyleModifier(kind, type);
      if ('target' in m) m.target = doc.objects[1].id;
      if (type === 'DISTANCE_FROM_CAMERA' || type === 'DISTANCE_FROM_OBJECT') Object.assign(m, { rangeMin: 1, rangeMax: 15 });
      if (type === 'MATERIAL') m.attribute = kind === 'color' ? 'DIFF' : 'DIFF_R';
      if (type === '2D_OFFSET') m.x = 5;
      if (type === '2D_TRANSFORM') m.angle = 20;
      if (type === 'SAMPLING') m.sampling = 7;
      const got = look(doc, { ...defaultLineStyle(), thickness: 3, [`${kind}Modifiers`]: [m] });
      assert.ok(!got.includes('null'), `${kind} ${type} gives numbers`);
      assert.notEqual(got, plain, `${kind} ${type} does something`);
    }
  });
});

describe('freestyle: camera, Python, nodes and files', () => {
  test('lines fall on the pixels of the lens, shifted or not, and a panorama has none', () => {
    for (const data of [{}, { shiftX: 0.15, shiftY: -0.1 }, { kind: 'ORTHO', orthoScale: 6, shiftX: 0.1, shiftY: 0.05 }]) {
      const doc = scene('cube');
      Object.assign(doc.objects.find((o) => o.type === 'CAMERA').data, data);
      const render = buildRenderScene(doc);
      const corners = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) corners.push(projectTo(render.camera, [x, y, z], 480, 270));
      const ends = draw(doc, { ...createStyledSet('S'), types: ['SILHOUETTE', 'CREASE'], style: { ...defaultLineStyle(), useChaining: false } }).flatMap((s) => s.verts.map((v) => [v.p2[0], 270 - v.p2[1]]));
      const reached = corners.filter((c) => ends.some((e) => Math.hypot(e[0] - c[0], e[1] - c[1]) < 0.01));
      assert.equal(reached.length, 7, `seven corners of the cube are seen (${JSON.stringify(data)})`);
    }
    const doc = scene('cube');
    Object.assign(doc.objects.find((o) => o.type === 'CAMERA').data, { kind: 'PANO' });
    assert.ok(buildRenderScene(doc).camera.pano);
    assert.deepEqual(draw(doc, createStyledSet('S')), []);
  });
  test('a style written in Python selects, chains, sorts and shades', () => {
    const doc = scene();
    doc.texts = [{ id: 't', name: 'style.py', body: `
from freestyle.chainingiterators import ChainSilhouetteIterator
from freestyle.predicates import (AndUP1D, ContourUP1D, Length2DBP1D, NotUP1D, QuantitativeInvisibilityUP1D, pyHigherLengthUP1D)
from freestyle.shaders import ConstantThicknessShader, IncreasingColorShader, SamplingShader
from freestyle.types import Operators, StrokeShader

class Halve(StrokeShader):
    def shade(self, stroke):
        for it in stroke.stroke_vertices_begin():
            if it.u > 0.5:
                it.attribute.thickness = (1.0, 1.0)

upred = AndUP1D(QuantitativeInvisibilityUP1D(0), ContourUP1D())
Operators.select(upred)
Operators.bidirectional_chain(ChainSilhouetteIterator(), NotUP1D(upred))
Operators.sort(Length2DBP1D())
Operators.create(pyHigherLengthUP1D(60), [SamplingShader(5), ConstantThicknessShader(6), IncreasingColorShader(1, 0, 0, 1, 0, 0, 1, 1), Halve()])
print(Operators.get_strokes_size())
` }];
    doc.render.freestyle = { enabled: true, ...freestyleOptions(), mode: 'SCRIPT', modules: [{ text: 't', use: true }] };
    const [made] = freestyleStrokes(doc, buildRenderScene(doc), doc.render.freestyle);
    assert.equal(made.error ?? null, null);
    assert.ok(made.strokes.length >= 2);
    assert.equal(Number(made.printed.join('').trim()), made.strokes.length);
    const lengths = made.strokes.map(lengthOf);
    for (const [i, l] of lengths.entries()) { assert.ok(l > 60); if (i) assert.ok(l <= lengths[i - 1] + 1, 'longer ones come first'); }
    const { verts } = made.strokes[0];
    assert.deepEqual([...verts[0].color].map(Math.round), [1, 0, 0]);
    assert.deepEqual([...verts.at(-1).color].map(Math.round), [0, 0, 1]);
    assert.equal(verts[0].thickness[0] + verts[0].thickness[1], 6);
    assert.equal(verts.at(-1).thickness[0] + verts.at(-1).thickness[1], 2);
    doc.texts[0].body = 'import nothing_like_this';
    assert.match(String(freestyleStrokes(doc, buildRenderScene(doc), doc.render.freestyle)[0].error), /nothing_like_this/, 'a style that fails says why');
  });
  test('a pass of its own holds the lines alone, and the picture is lined where they are', () => {
    const doc = scene('cube');
    draw(doc, { ...createStyledSet('S'), style: { ...defaultLineStyle(), color: [1, 0, 0], thickness: 4 } });
    const render = buildRenderScene(doc);
    const size = { width: 480, height: 270 };
    const lines = freestylePass(doc, render, size, {}).data;
    const over = drawFreestyle(doc, render, { ...size, data: new Float32Array(480 * 270 * 4).fill(0.5) }).data;
    let [on, off] = [0, 0];
    for (let i = 0; i < lines.length; i += 4) {
      if (lines[i + 3] > 0.99) { on++; assert.ok(Math.abs(over[i] - 1) < 0.02 && over[i + 1] < 0.02); } else if (!lines[i + 3]) { off++; assert.equal(over[i], 0.5); }
    }
    assert.ok(on > 1500 && on < 6000, `${on} pixels of line`);
    assert.ok(off > 100000);
  });
  test('line style nodes colour along the stroke', () => {
    const doc = scene('cube');
    run({ doc }, 'scene.freestyle_lineset_add');
    run({ doc }, 'linestyle.use_nodes');
    const style = activeLineStyle(doc);
    assert.ok(style.useNodes);
    const out = style.nodes.nodes.find((n) => n.type === 'OUTPUT_LINESTYLE');
    out.values = { ...out.values, 'Color Fac': 1 };
    style.nodes = { nodes: [out, { id: 'along', type: 'UV_ALONG_STROKE', x: 0, y: 0, values: {} }], links: [{ from: 'along', out: 'UV', to: out.id, in: 'Color' }] };
    style.thickness = 8;
    Object.assign(doc.render.freestyle, { enabled: true, baseLines: false });
    const { data } = freestylePass(doc, buildRenderScene(doc), { width: 480, height: 270 }, {});
    const tones = new Set();
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0.99) { tones.add(Math.round(data[i] * 10)); assert.ok(data[i + 2] < 1e-3); }
    assert.ok(tones.size >= 10, 'red grows from one end to the other');
  });
  test('strokes are written as an SVG picture', () => {
    const doc = scene('cube');
    draw(doc, { ...createStyledSet('Outlines'), style: { ...defaultLineStyle(), color: [1, 0, 0] } });
    const svg = freestyleSvg(doc, buildRenderScene(doc));
    assert.match(svg, /^<\?xml|^<svg/);
    assert.match(svg, /width="480"/);
    assert.match(svg, /Outlines/);
    assert.match(svg, /<path/);
    assert.match(svg, /#ff0000|rgb\(255,\s*0,\s*0\)/i);
  });
  test('operators add, order, copy and remove line sets, their modifiers and style modules', () => {
    const doc = scene('cube');
    const ctx = { doc };
    run(ctx, 'scene.freestyle_lineset_add');
    run(ctx, 'scene.freestyle_lineset_add', { name: 'Second' });
    const f = freestyleOf(doc);
    assert.deepEqual(f.sets.map((s) => s.name), ['LineSet', 'Second']);
    run(ctx, 'scene.freestyle_lineset_move', { index: 1, direction: 'UP' });
    assert.deepEqual([f.sets[0].name, f.activeSet], ['Second', 0]);
    const style = activeLineStyle(doc);
    const before = style.geometryModifiers.length;
    run(ctx, 'scene.freestyle_thickness_modifier_add', { type: 'CALLIGRAPHY' });
    run(ctx, 'scene.freestyle_geometry_modifier_add', { type: 'SAMPLING' });
    run(ctx, 'scene.freestyle_geometry_modifier_add', { type: 'BLUEPRINT' });
    run(ctx, 'scene.freestyle_modifier_move', { kind: 'geometry', index: before + 1, direction: 'UP' });
    assert.equal(style.thicknessModifiers.at(-1).type, 'CALLIGRAPHY');
    assert.deepEqual(style.geometryModifiers.slice(before).map((m) => m.type), ['BLUEPRINT', 'SAMPLING']);
    run(ctx, 'scene.freestyle_lineset_copy');
    assert.equal(f.sets.length, 3);
    run(ctx, 'scene.freestyle_lineset_remove', { index: 0 });
    assert.equal(f.sets.length, 2);
    run(ctx, 'scene.freestyle_module_add');
    assert.equal(f.mode, 'SCRIPT');
    assert.equal(freestyleStrokes(doc, buildRenderScene(doc), f)[0].error ?? null, null, 'the module to begin with runs');
    for (const id of ['scene.freestyle_lineset_add', 'mesh.mark_freestyle_edge', 'mesh.mark_freestyle_face', 'linestyle.use_nodes']) assert.ok(getOp(id));
  });
  test('marked edges and faces choose lines', () => {
    const doc = scene('cube');
    const cube = doc.objects.find((o) => o.name === 'Cube');
    doc.selected = [cube.id];
    doc.activeId = cube.id;
    run({ doc }, 'object.mode_set', { mode: 'EDIT' });
    run({ doc }, 'mesh.select_all', { action: 'SELECT' });
    run({ doc }, 'mesh.mark_freestyle_edge');
    const total = (set) => sum(draw(doc, set).map(lengthOf));
    const marked = { ...createStyledSet('S'), types: ['EDGE_MARK'] };
    assert.ok(total(marked) > 100);
    run({ doc }, 'mesh.mark_freestyle_edge', { clear: true });
    assert.equal(total(marked), 0);
    const faces = { ...createStyledSet('S'), byFaceMarks: true };
    assert.ok('byFaceMarks' in defaultSelection());
    assert.equal(total(faces), 0, 'no face is marked');
    run({ doc }, 'mesh.mark_freestyle_face');
    assert.ok(total(faces) > 100);
  });
});
