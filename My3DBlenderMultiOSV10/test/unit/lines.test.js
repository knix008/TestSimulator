// Grease pencil modifiers that follow other objects, line art from the camera, lines drawn over a render, shadows of volumes, the multicam strip.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeObject, addObject, createDocument, defaultCamera, defaultMaterial, setFrame, strokeDeformer } from '../../src/core/doc.js';
import { getOp, run } from '../../src/core/ops.js';
import { applyGPModifiers, createGPModifier, gpencilMeshes } from '../../src/core/gpencil.js';
import { createArmature, deformByArmature } from '../../src/core/armature.js';
import { createMesh, cubeMesh, planeMesh } from '../../src/core/mesh.js';
import { chainEdges, createLineSet, defaultFreestyle, drawFreestyle, featureEdges, lineCoverage, visibleLines } from '../../src/core/freestyle.js';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { addStrip, compositeFrame, createStrip, switchCamera } from '../../src/core/sequencer.js';
import { Matrix4 } from 'three';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
const empty = () => { const doc = createDocument(); doc.objects = doc.objects.filter((o) => o.type === 'CAMERA' || o.type === 'LIGHT'); return doc; };
const pencil = (doc, points) => { run({ doc }, 'object.gpencil_add'); const o = activeObject(doc); o.location = [0, 0, 0]; o.data.layers = [{ name: 'L', hide: false, color: [0, 0, 0], strokes: [{ points, width: 2, frame: 1 }] }]; return o; };
const shown = (doc, o) => applyGPModifiers(o.data, o.data.layers[0], o.data.layers[0].strokes, doc.frame, strokeDeformer(doc, o)).strokes;
const line = [[0, 0, 0], [0.5, 0, 0], [1, 0, 0]];

describe('grease pencil: following other objects', () => {
  test('a hook carries points with its object, nearer ones more', () => {
    const doc = empty();
    const hand = addObject(doc, { type: 'EMPTY', name: 'Hand', location: [1, 0, 0] });
    const o = pencil(doc, line);
    doc.activeId = o.id;
    run({ doc }, 'gpencil.modifier_add', { type: 'HOOK', object: hand.id });
    assert.deepEqual(shown(doc, o)[0].points, line, 'nothing moves before its object does');
    o.data.modifiers[0].strength = 1;
    hand.location = [1, 0, 2];
    const p = shown(doc, o)[0].points;
    for (const [i, q] of p.entries()) near(q[2], 2, 1e-6, i);
    o.data.modifiers[0].radius = 0.8;
    const held = shown(doc, o)[0].points;
    near(held[0][2], 0); near(held[2][2], 2); assert.ok(held[1][2] > 0 && held[1][2] < 2);
    assert.deepEqual(o.data.layers[0].strokes[0].points, line, 'the drawing itself stays');
  });
  test('a lattice and a shrinkwrap bend it', () => {
    const doc = empty();
    run({ doc }, 'object.lattice_add');
    const cage = activeObject(doc);
    cage.location = [0.5, 0, 0]; cage.scale = [4, 4, 4];
    cage.data.points = cage.data.points.map((q) => [q[0], q[1], q[2] + 0.25]);
    const o = pencil(doc, line);
    o.data.modifiers = [{ ...createGPModifier('LATTICE'), object: cage.id }];
    for (const q of shown(doc, o)[0].points) near(q[2], 1);
    const wall = addObject(doc, { type: 'MESH', name: 'Floor', data: planeMesh(10), location: [0, 0, -3] });
    o.data.modifiers = [{ ...createGPModifier('SHRINKWRAP'), object: wall.id, offset: 0.1 }];
    for (const q of shown(doc, o)[0].points) near(q[2], -2.9);
  });
  test('an armature moves points by weights named after its bones, or by the nearest bone without any', () => {
    const doc = empty();
    const arm = addObject(doc, { type: 'ARMATURE', name: 'Rig', data: createArmature() });
    arm.data.bones[0].pose.location = [0, 0, 0];
    arm.data.bones[0].pose.rotation = [90, 0, 0];
    const bone = arm.data.bones[0].name;
    const o = pencil(doc, [[0, 0, 0.2], [0, 0, 0.9]]);
    o.data.modifiers = [{ ...createGPModifier('ARMATURE'), object: arm.id }];
    const free = shown(doc, o)[0].points;
    assert.ok(Math.hypot(free[1][0], free[1][1], free[1][2] - 0.9) > 0.5, 'the far point swings');
    // Other groups standing before the bone's do not matter.
    o.data.layers[0].strokes[0].weights = { Other: [1, 1], [bone]: [0, 1] };
    const held = shown(doc, o)[0].points;
    assert.deepEqual(held[0], [0, 0, 0.2]);
    held[1].forEach((x, i) => near(x, free[1][i], 1e-6));
  });
  test('vertex groups find their bone by name, in any order; unknown names fall back to the order', () => {
    const up = new Matrix4().makeTranslation(0, 0, 1);
    const side = new Matrix4().makeTranslation(1, 0, 0);
    const world = new Matrix4();
    const mesh = (groups) => ({ ...createMesh([[0, 0, 0]], []), vgroups: groups });
    assert.deepEqual(deformByArmature(mesh([{ name: 'B', w: { 0: 1 } }, { name: 'A', w: {} }]), [up, side], world, world, ['A', 'B']).verts[0], [1, 0, 0]);
    assert.deepEqual(deformByArmature(mesh([{ name: 'x', w: { 0: 1 } }]), [up, side], world, world, ['A', 'B']).verts[0], [0, 0, 1]);
  });
  test('an outline goes round the stroke, and modifiers without their object change nothing', () => {
    const doc = empty();
    const o = pencil(doc, line);
    o.data.modifiers = [createGPModifier('OUTLINE')];
    const [s] = shown(doc, o);
    assert.equal(s.points.length, 7);
    assert.deepEqual(s.points[0], s.points.at(-1));
    for (const q of s.points) near(Math.abs(q[1]), 0.01);
    o.data.modifiers = ['ARMATURE', 'LATTICE', 'HOOK', 'SHRINKWRAP'].map(createGPModifier);
    assert.deepEqual(shown(doc, o)[0].points, line);
    assert.equal(gpencilMeshes(o.data, 1).length, 1);
  });
});

describe('lines from the camera', () => {
  const scene = () => {
    const doc = empty();
    addObject(doc, { type: 'MESH', name: 'Cube', data: cubeMesh(2) });
    doc.activeCamera = addObject(doc, { type: 'CAMERA', name: 'Camera', location: [7.36, -6.93, 4.96], rotation: [63.6, 0, 46.7], data: defaultCamera() }).id;
    doc.render.width = 96; doc.render.height = 96; doc.render.percent = 100;
    return doc;
  };
  test('line art draws what the camera sees, and again replaces it', () => {
    const doc = scene();
    const o = pencil(doc, line);
    o.location = [0, 0, 1];
    doc.activeId = o.id;
    run({ doc }, 'gpencil.line_art', { width: 3 });
    const l = o.data.layers.find((x) => x.name === 'Line Art');
    const length = (strokes) => strokes.reduce((sum, s) => sum + s.points.slice(1).reduce((a, p, i) => a + Math.hypot(...p.map((x, k) => x - s.points[i][k])), 0), 0);
    // A cube seen from a corner: nine of its twelve edges, each 2 long.
    near(length(l.strokes), 18, 0.5);
    for (const s of l.strokes) for (const p of s.points) near(Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2] + 1)), 1, 1e-3);
    const before = l.strokes.length;
    run({ doc }, 'gpencil.line_art', { width: 3 });
    assert.equal(l.strokes.length, before);
    assert.equal(o.data.layers[0].strokes.length, 1, 'the drawing stays');
    assert.ok(getOp('gpencil.line_art'));
  });
  test('edges are joined into lines, rings and forks apart', () => {
    const e = (a, b) => ({ a, b });
    const [p, q, r, s] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]];
    const open = chainEdges([e(q, r), e(p, q), e(r, s)]);
    assert.equal(open.length, 1);
    assert.equal(open[0].points.length, 4);
    const ring = chainEdges([e(p, q), e(q, r), e(r, s), e(s, p)]);
    assert.deepEqual([ring.length, ring[0].closed, ring[0].points.length], [1, true, 5]);
    assert.equal(chainEdges([e(p, q), e(p, r), e(p, s)]).length, 3);
    assert.equal(chainEdges([]).length, 0);
  });
  test('dashes, thinner ends and a wobble change a line', () => {
    const doc = scene();
    const s = buildRenderScene(doc);
    const edges = featureEdges(doc, s.camera.position, defaultFreestyle());
    const ink = (o) => lineCoverage(s, edges, { thickness: 2, ...o }).reduce((a, b) => a + b, 0);
    const full = ink({});
    const dashed = ink({ dash: 5, gap: 5 });
    assert.ok(dashed < full * 0.75 && dashed > full * 0.35, `${dashed} of ${full}`);
    assert.ok(ink({ taperStart: 0.5, taperEnd: 0.5 }) < full * 0.8);
    const a = lineCoverage(s, edges, { thickness: 2 });
    const b = lineCoverage(s, edges, { thickness: 2, wobble: 4 });
    assert.ok(a.some((x, i) => Math.abs(x - b[i]) > 0.5));
    assert.ok(visibleLines(s, edges).length > 0);
  });
  test('a second set of lines goes over the first with its own colour', () => {
    const doc = scene();
    const s = buildRenderScene(doc);
    const image = { width: 96, height: 96, data: new Float32Array(96 * 96 * 4).fill(1) };
    const count = (img, c) => { let n = 0; for (let i = 0; i < img.data.length; i += 4) if (c.every((x, k) => Math.abs(img.data[i + k] - x) < 0.05)) n++; return n; };
    const settings = { ...defaultFreestyle(), enabled: true, thickness: 2, silhouette: false, color: [1, 0, 0], sets: [{ ...createLineSet('Outer'), color: [0, 0, 1] }] };
    const both = drawFreestyle(doc, s, image, settings);
    assert.ok(count(both, [1, 0, 0]) > 10 && count(both, [0, 0, 1]) > 10);
    settings.sets[0].show = false;
    assert.equal(count(drawFreestyle(doc, s, image, settings), [0, 0, 1]), 0);
  });
});

describe('shadows of volumes', () => {
  // A floor under a lamp, with a box of something between them.
  const floor = (change, tune) => {
    const doc = empty();
    doc.objects = [];
    doc.world.color = [0, 0, 0]; doc.world.strength = 0;
    const white = { ...defaultMaterial('White'), baseColor: [1, 1, 1], roughness: 1, specular: 0 };
    doc.materials.push(white);
    addObject(doc, { type: 'MESH', name: 'Floor', data: planeMesh(2), materials: [white.id] });
    addObject(doc, { type: 'LIGHT', name: 'Sun', data: { kind: 'SUN', color: [1, 1, 1], energy: 3, radius: 0, castShadow: true }, location: [0, 0, 10], rotation: [0, 0, 0] });
    const cam = addObject(doc, { type: 'CAMERA', name: 'Camera', location: [3.5, 0, 1], rotation: [74, 0, 90], data: { lens: 50, clipStart: 0.1, clipEnd: 100, sensor: 36, type: 'PERSP', orthoScale: 6 } });
    doc.activeCamera = cam.id;
    change?.(doc);
    doc.render = { ...doc.render, width: 16, height: 16, percent: 100, samples: 64, bounces: 1 };
    const scene = buildRenderScene(doc);
    tune?.(scene);
    const { data } = renderImage(scene, { samples: 64 });
    const i = (8 * 16 + 8) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const fog = (doc) => {
    run({ doc }, 'object.volume_add', { kind: 'CONSTANT' });
    const v = activeObject(doc);
    v.location = [0, 0, 5]; v.scale = [2, 2, 1];
    Object.assign(v.data, { density: 1, colour: [0, 0, 0] });
  };
  test('fog between a lamp and the floor darkens the floor', () => {
    const open = floor();
    const under = floor(fog);
    assert.ok(open[0] > 0.2, String(open));
    // Two units of density one: Beer-Lambert leaves e^-2 of the light (the box is as tall as it says).
    const passed = under[0] / open[0];
    assert.ok(passed < 0.45 && passed > 0.05, `${under} against ${open}`);
  });
  test('a coloured absorbing volume throws a shadow of its colour', () => {
    const [r, g, b] = floor(fog, (scene) => { Object.assign(scene.volumes[0], { absorb: true, albedo: [1, 0.2, 0.2] }); });
    const open = floor();
    near(r, open[0], 0.02);
    assert.ok(g < open[1] * 0.6 && Math.abs(g - b) < 0.03, `${r} ${g} ${b}`);
  });
});

describe('the multicam strip', () => {
  const at = (seq, frame) => [...compositeFrame(seq, frame, 2, 2).slice(0, 3)];
  test('shows the channel it looks at, and is cut where the camera changes', () => {
    const seq = { channels: 8, strips: [] };
    addStrip(seq, createStrip('COLOR', { channel: 1, start: 1, length: 20, color: [1, 0, 0] }));
    addStrip(seq, createStrip('COLOR', { channel: 2, start: 1, length: 20, color: [0, 1, 0] }));
    const cam = addStrip(seq, createStrip('MULTICAM', { channel: 3, start: 1, length: 20, source: 1 }));
    assert.deepEqual(at(seq, 5), [255, 0, 0]);
    const next = switchCamera(seq, cam, 10, 2);
    assert.deepEqual([at(seq, 9), at(seq, 10)], [[255, 0, 0], [0, 255, 0]]);
    assert.equal(seq.strips.filter((s) => s.type === 'MULTICAM').length, 2);
    // At its first frame there is nothing to cut.
    assert.equal(switchCamera(seq, next, 10, 1), next);
    assert.deepEqual(at(seq, 10), [255, 0, 0]);
    assert.equal(switchCamera(seq, next, 50, 1), null);
    next.source = 7;
    assert.deepEqual(at(seq, 12), [0, 255, 0], 'an empty channel hides nothing');
  });
});
void setFrame;
