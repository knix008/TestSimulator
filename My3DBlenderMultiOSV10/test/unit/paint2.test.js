// Sculpting and painting: strokes against the reference, what brushes keep, palettes, paint curves, pictures, UV brushes. The reference's numbers are in
// paint2.data.js.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Matrix4 } from 'three';
import { BRUSH_SETTINGS, BRUSH_TYPES, ESSENTIAL_BRUSHES, activeBrush, activeBrushId, brushesOf, modeValue, paintOf, setActiveBrush, setBrushValue, setModeValue } from '../../src/core/brushes.js';
import { paintCurveOf, paletteOf } from '../../src/core/brushops.js';
import { localView } from '../../src/core/brushview.js';
import { SECTIONS, settingFits } from '../../src/core/brushfit.js';
import { createDefaultScene, deserialize, evaluatedMesh, serialize } from '../../src/core/doc.js';
import { uvGrid } from '../../src/core/imagepatterns.js';
import { createModifier } from '../../src/core/modifiers.js';
import { allOps, run } from '../../src/core/ops.js';
import { runPython } from '../../src/core/python.js';
import { urlName } from '../../src/core/latepictures.js';
import { openFlatStroke, openStroke } from '../../src/core/strokerun.js';
import { StrokePath, dabsOf } from '../../src/core/strokepath.js';
import { uvOverlap } from '../../src/core/unwrap.js';
import { COLOR, COLOR_STROKES, IMAGE, IMAGE_STROKES, STROKES, VIEW } from './paint2.data.js';

const matrix = (rows) => new Matrix4().set(...rows.flat());
const gridMesh = (n, z = () => 0) => {
  const verts = [];
  const faces = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const [x, y] = [-1 + (2 * i) / (n - 1), -1 + (2 * j) / (n - 1)]; verts.push([x, y, z(x, y, j * n + i)]); }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const q = j * n + i; faces.push([q, q + 1, q + n + 1, q + n]); }
  return { verts, faces };
};
/** A document with one mesh in a mode, seen straight from above unless a view is given. */
function scene(mesh, mode, view = null) {
  const doc = createDefaultScene();
  const obj = doc.objects.find((o) => o.type === 'MESH');
  Object.assign(obj.data, { uvs: null, faceMat: null, loose: [], smooth: true }, structuredClone(mesh));
  Object.assign(obj, { loc: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], modifiers: [] });
  doc.activeId = obj.id;
  doc.selected = [obj.id];
  doc.mode = mode;
  const seen = view ?? localView(new Matrix4().makeOrthographic(-1.5, 1.5, 1.5, -1.5, -10, 10), 600, 600);
  return { ctx: { doc, images: {}, paintView: () => seen }, doc, obj, mesh: obj.data, view: seen };
}
/** Screen points as scripts give them, from places on the object. */
const samples = (view, places) => places.map((p) => { const [x, y] = view.project(p); return { mouse: [x, view.height - y], pressure: 1 }; });
const set = (doc, mode, values) => { for (const [key, value] of Object.entries(values)) setBrushValue(doc, mode, key, value); };
const own = (doc) => Object.assign(paintOf(doc).unified, { useSize: false, useStrength: false, useColor: false, useWeight: false });
const apart = (a, b) => Math.max(...a.map((x, k) => Math.abs(x - b[k])));
const shown = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
const light = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const KEYS = { strength: 'strength', curve_preset: 'curvePreset', use_accumulate: 'accumulate', blend: 'blend', use_frontface: 'frontface', use_frontface_falloff: 'falloffAngleOn', falloff_shape: 'falloffShape', use_alpha: 'alpha' };
const take = (doc, mode, type) => { paintOf(doc).active[mode] = ESSENTIAL_BRUSHES.find((b) => b.mode === mode && b.values.type === type).id; };

describe('sculpt and paint strokes', () => {
  test('every kind of brush of the reference is there, each with a brush to take up', () => {
    const counts = Object.fromEntries(Object.entries(BRUSH_TYPES).map(([mode, types]) => [mode, Object.keys(types).length]));
    assert.deepEqual([counts.SCULPT, counts.VERTEX, counts.WEIGHT, counts.IMAGE, counts.UV], [30, 4, 4, 6, 3]);
    for (const [mode, types] of Object.entries(BRUSH_TYPES)) for (const type of Object.keys(types)) assert.ok(ESSENTIAL_BRUSHES.some((b) => b.mode === mode && b.values.type === type), `${mode} ${type}`);
  });

  test('sculpt strokes move the vertices as the reference does', () => {
    const world = matrix(VIEW.world);
    const e = world.clone().invert().elements;
    const z = VIEW.V[2].slice(0, 3);
    const way = [0, 1, 2].map((k) => e[k] * z[0] + e[4 + k] * z[1] + e[8 + k] * z[2]);
    const l = Math.hypot(...way);
    const view = localView(matrix(VIEW.P).multiply(world), VIEW.width, VIEW.height, way.map((x) => x / l));
    const ground = gridMesh(VIEW.N, (x, y) => 0.12 * Math.sin(4 * x + 1) * Math.cos(3 * y));
    for (const c of STROKES) {
      const { ctx, doc, mesh } = scene(ground, 'SCULPT', view);
      own(doc);
      take(doc, 'SCULPT', c.type);
      set(doc, 'SCULPT', { direction: 'ADD', strength: 0.5, pressureStrength: false, pressureSize: false, hardness: 0, autoSmooth: 0, normalRadius: 0.5, areaRadius: 0.5, curvePreset: 'SMOOTH', tipRoundness: 0.5, accumulate: false, strokeMethod: 'SPACE', adjustStrength: false, height: 0.05, pinchFactor: 0.5, rakeFactor: 0, scrapeDynamic: false, volumePreservation: 0, elasticType: 'GRAB', inputSamples: 1, size: c.size, lockSize: 'VIEW', ...c.set });
      run(ctx, 'sculpt.brush_stroke', { stroke: c.mouse.map((mouse) => ({ mouse, pressure: 1 })), override_location: true });
      if (c.type === 'MASK') { for (const [v, m] of c.at) assert.ok(Math.abs(mesh.mask[v] - m) < 0.004, `mask at ${v}: ${mesh.mask[v]} for ${m}`); continue; }
      const err = Math.max(...c.at.map(([v, ...p]) => apart(mesh.verts[v], p)));
      // The reference, run without a window, does not bring its normals up to date between dabs; brushes that follow them differ by that.
      assert.ok(err <= c.most * (['DRAW_SHARP', 'INFLATE'].includes(c.type) ? 0.12 : 0.045) + 1e-5, `${c.type}: ${err} of ${c.most}`);
    }
  });

  test('vertex strokes give the colours of the reference in every way to blend', () => {
    const view = localView(new Matrix4().fromArray(COLOR.clip), COLOR.width, COLOR.height, COLOR.toward);
    const colour = (v) => [0.5 + 0.4 * Math.sin(v * 0.37), 0.5 + 0.4 * Math.cos(v * 0.21), 0.3 + 0.3 * Math.sin(v * 0.11), 0.4 + 0.5 * (v % 2)];
    const ground = gridMesh(13, (x, y, i) => COLOR.z[i]);
    // Where ours is another way on purpose, or the reference looks from another side: how far.
    const room = { VbCOLORDODGE: 0.05, VbSOFTLIGHT: 0.2, Vangle: 0.05, VBLURfull: 0.1, VAVGfull: 0.1, VAVERAGE1: 0.05, VAVERAGE2: 0.05, VAVERAGE4: 0.05, VAVERAGEacc: 0.05 };
    for (const c of COLOR_STROKES) {
      const { ctx, doc, mesh } = scene({ ...ground, attributes: { Col: { domain: 'POINT', type: 'FLOAT_COLOR', values: ground.verts.map((_, v) => colour(v)) } }, activeColor: 'Col' }, 'VERTEX_PAINT', view);
      own(doc);
      take(doc, 'VERTEX', c.type);
      set(doc, 'VERTEX', { strength: 0.5, curvePreset: 'SMOOTH', pressureStrength: false, adjustStrength: false, color: [0.8, 0.2, 0.1].map(light), secondaryColor: [0.1, 0.3, 0.9].map(light), blend: 'MIX', accumulate: false, size: 42, lockSize: 'VIEW' });
      for (const [key, value] of Object.entries(c.set)) setBrushValue(doc, 'VERTEX', key === 'falloff_angle' ? 'falloffAngle' : KEYS[key], key === 'falloff_angle' ? (value * 180) / Math.PI : value);
      run(ctx, 'paint.vertex_paint', { stroke: c.mouse.map((mouse) => ({ mouse, pressure: 1 })), mode: c.inv, override_location: true });
      const parts = c.name === 'VbSATURATION' ? 3 : 4;
      for (const [v, ...want] of c.at) { const err = apart(want.slice(0, parts), mesh.attributes.Col.values[v]); assert.ok(err <= (room[c.name] ?? 0.012), `${c.name} at ${v}: ${err}`); }
    }
  });

  test('image strokes on a mesh change the texels the reference changes, to the same colours', () => {
    const { size: N } = IMAGE;
    const ground = gridMesh(9, (x) => 0.15 * Math.sin(3 * x));
    ground.uvs = ground.faces.map((f) => f.map((v) => [((ground.verts[v][0] + 1) / 2) * 0.9 + 0.05, ((ground.verts[v][1] + 1) / 2) * 0.9 + 0.05]));
    const view = localView(new Matrix4().fromArray(IMAGE.clip), IMAGE.width, IMAGE.height, IMAGE.toward);
    for (const c of IMAGE_STROKES) {
      const { ctx, doc, mesh } = scene(ground, 'TEXTURE_PAINT', view);
      mesh.smooth = false;
      run(ctx, 'paint.add_texture_paint_slot', { width: N, height: N });
      const image = doc.images.at(-1);
      const { rgba } = ctx.images[image.id];
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) rgba.set([0.5 + 0.4 * Math.sin(x * 0.05), 0.5 + 0.4 * Math.cos(y * 0.07), 0.3 + 0.2 * Math.sin((x + y) * 0.03), 1].map((k) => k * 255), ((N - 1 - y) * N + x) * 4);
      own(doc);
      take(doc, 'IMAGE', c.tool);
      const { kw } = c;
      set(doc, 'IMAGE', { strength: kw.strength, curvePreset: kw.curve_preset, pressureStrength: false, adjustStrength: false, accumulate: kw.use_accumulate ?? false, blend: kw.blend, color: kw.color.map(light), secondaryColor: kw.secondary_color.map(light), size: c.size, lockSize: 'VIEW', ...(kw.blur_kernel_radius ? { blurKernel: kw.blur_kernel_radius } : {}), ...(kw.blur_mode ? { blurMode: kw.blur_mode } : {}) });
      setModeValue(doc, 'IMAGE', 'seamBleed', 0);
      setModeValue(doc, 'IMAGE', 'normalFalloff', c.name === 'nf');
      run(ctx, 'paint.image_paint', { stroke: c.mouse.map((mouse) => ({ mouse, pressure: 1 })), mode: c.mode });
      for (const [x, y, ...want] of c.at) { const o = ((N - 1 - y) * N + x) * 4; const got = [...ctx.images[image.id].rgba.slice(o, o + 4)]; assert.ok(apart(want, got) <= 4, `${c.name} at ${x},${y}: ${got} for ${want}`); }
      // The picture in the document is the painted one.
      assert.equal(urlName(image), ctx.images[image.id].src);
      assert.ok(image.dataUrl.startsWith('data:image/png'));
    }
  });

  test('weight strokes: the strongest dab counts, Ctrl takes away, normalizing makes room', () => {
    const ground = gridMesh(21);
    const { ctx, doc, mesh, view } = scene({ ...ground, vgroups: [{ name: 'A', w: {} }, { name: 'B', w: Object.fromEntries(ground.verts.map((_, v) => [v, 1])) }], activeGroup: 0 }, 'WEIGHT_PAINT');
    own(doc);
    set(doc, 'WEIGHT', { strength: 0.5, weight: 1, curvePreset: 'CONSTANT', radius: 0.35, lockSize: 'SCENE', adjustStrength: false });
    const stroke = samples(view, [[0, 0, 0], [0, 0, 0], [0.05, 0, 0]]);
    const middle = 10 * 21 + 10;
    run(ctx, 'paint.weight_paint', { stroke, override_location: true });
    assert.ok(Math.abs(mesh.vgroups[0].w[middle] - 0.5) < 1e-6);
    assert.equal(mesh.vgroups[0].w[0], undefined);
    run(ctx, 'paint.weight_paint', { stroke, override_location: true, mode: 'INVERT' });
    assert.ok(Math.abs(mesh.vgroups[0].w[middle] - 0.25) < 1e-6);
    setModeValue(doc, 'WEIGHT', 'autoNormalize', true);
    set(doc, 'WEIGHT', { strength: 1, weight: 0.7 });
    run(ctx, 'paint.weight_paint', { stroke, override_location: true });
    assert.ok(Math.abs(mesh.vgroups[0].w[middle] - 0.7) < 1e-6 && Math.abs(mesh.vgroups[1].w[middle] - 0.3) < 1e-6);
    assert.equal(mesh.vgroups[1].w[0], 1);
  });

  test('a stroke that is called off leaves nothing behind, in every mode', () => {
    for (const [mode, name] of [['SCULPT', 'SCULPT'], ['VERTEX', 'VERTEX_PAINT'], ['WEIGHT', 'WEIGHT_PAINT'], ['IMAGE', 'TEXTURE_PAINT']]) {
      const { ctx, doc, obj, view } = scene({ ...gridMesh(21), vgroups: [{ name: 'A', w: { 3: 0.4 } }], activeGroup: 0 }, name);
      if (mode === 'IMAGE') run(ctx, 'paint.add_texture_paint_slot', { width: 64, height: 64, color: [0.2, 0.4, 0.6, 1] });
      const before = structuredClone(obj.data.verts);
      const picture = mode === 'IMAGE' ? ctx.images[doc.images.at(-1).id] : null;
      const pixels = picture?.rgba.slice();
      for (const brush of brushesOf(doc, mode)) {
        setActiveBrush(doc, mode, brush.id);
        const stroke = openStroke(ctx, obj, mode, { view, seed: 1 });
        stroke.begin({ x: 280, y: 300 });
        for (let k = 1; k < 6; k++) stroke.move({ x: 280 + k * 12, y: 300 + k * 5, time: k * 0.05 });
        assert.equal(stroke.cancel(), true, brush.id);
        assert.deepEqual(obj.data.verts, before, brush.id);
        assert.ok(apart([...stroke.live.pos], before.flat()) === 0, brush.id);
        if (pixels) assert.deepEqual([...picture.rgba], [...pixels], brush.id);
      }
      assert.deepEqual(obj.data.vgroups, [{ name: 'A', w: { 3: 0.4 } }]);
    }
  });

  test('textures colour what is painted and shape what is sculpted', () => {
    const { ctx, doc, mesh, view } = scene(gridMesh(41), 'VERTEX_PAINT');
    run(ctx, 'texture.new', { type: 'BLEND', name: 'Ramp' });
    own(doc);
    const { id } = doc.textures[0];
    set(doc, 'VERTEX', { texture: id, textureMapping: '3D', strength: 1, curvePreset: 'CONSTANT', color: [1, 0.5, 0.25], blend: 'ADD', radius: 0.6, lockSize: 'SCENE', adjustStrength: false });
    mesh.colors = mesh.verts.map(() => [0, 0, 0]);
    run(ctx, 'paint.vertex_paint', { stroke: samples(view, [[0, 0, 0]]), override_location: true });
    const at = (x, y) => mesh.colors[Math.round((y + 1) * 20) * 41 + Math.round((x + 1) * 20)];
    // A blend runs from 0 at −1 to 1 at +1.
    assert.ok(apart(at(0, 0), [0.5, 0.25, 0.125]) < 1e-6 && apart(at(0.4, 0), [0.7, 0.35, 0.175]) < 1e-6, String(at(0, 0)));
    doc.mode = 'SCULPT';
    set(doc, 'SCULPT', { texture: id, textureMapping: '3D', curvePreset: 'CONSTANT', radius: 0.6, lockSize: 'SCENE' });
    run(ctx, 'sculpt.brush_stroke', { stroke: samples(view, [[0, 0, 0]]), override_location: true });
    const z = (x) => mesh.verts[20 * 41 + Math.round((x + 1) * 20)][2];
    assert.ok(z(0) > 0 && Math.abs(z(0.4) / z(0) - 1.4) < 1e-3, `${z(0.4) / z(0)}`);
  });

  test('dynamic topology splits under a stroke and leaves the rest of the mesh alone', () => {
    const { ctx, doc, mesh, view } = scene(gridMesh(9), 'SCULPT');
    setModeValue(doc, 'SCULPT', 'dyntopo', true);
    setModeValue(doc, 'SCULPT', 'detail', 0.06);
    run(ctx, 'sculpt.brush_stroke', { stroke: samples(view, [[-0.1, 0, 0], [0, 0, 0], [0.1, 0, 0]]), override_location: true });
    const near = mesh.faces.filter((f) => f.every((v) => Math.hypot(mesh.verts[v][0], mesh.verts[v][1]) < 0.35));
    assert.ok(near.length > 100, String(near.length));
    assert.ok(mesh.verts.filter(([x, y]) => x < -0.8 && y < -0.8).length <= 2);
    for (const f of mesh.faces) assert.ok(f.every((v) => mesh.verts[v]?.every(Number.isFinite)));
  });

  test('symmetry, radial symmetry and tiling repeat a dab', () => {
    const tops = (modes, at = [0.5, 0.2, 0]) => {
      const { ctx, doc, mesh, view } = scene(gridMesh(41), 'SCULPT');
      own(doc);
      set(doc, 'SCULPT', { radius: 0.15, lockSize: 'SCENE', curvePreset: 'CONSTANT' });
      for (const [key, value] of Object.entries(modes)) setModeValue(doc, 'SCULPT', key, value);
      run(ctx, 'sculpt.brush_stroke', { stroke: samples(view, [at]), override_location: true });
      return (x, y) => mesh.verts[Math.round((y + 1) * 20) * 41 + Math.round((x + 1) * 20)][2] > 1e-4;
    };
    const plain = tops({});
    assert.deepEqual([plain(0.5, 0.2), plain(-0.5, 0.2)], [true, false]);
    const both = tops({ symmetryX: true, symmetryY: true });
    assert.deepEqual([both(-0.5, 0.2), both(-0.5, -0.2), both(0.5, -0.2)], [true, true, true]);
    const round = tops({ radialZ: 4 }, [0.5, 0, 0]);
    assert.deepEqual([round(0, 0.5), round(-0.5, 0), round(0, -0.5), round(0.35, 0.35)], [true, true, true, false]);
    const tiled = tops({ tileX: true, tileOffset: [0.6, 1, 1] });
    assert.deepEqual([tiled(-0.1, 0.2), tiled(-0.7, 0.2), tiled(0.2, 0.2)], [true, true, false]);
  });

  test('a mesh bent by modifiers is sculpted and painted where it is seen, and the mesh itself changes to match', () => {
    const { ctx, doc, obj, mesh, view } = scene({ ...gridMesh(21), vgroups: [{ name: 'A', w: {} }], activeGroup: 0 }, 'SCULPT');
    const held = { mesh: null };
    Object.assign(ctx, { heldMesh: () => held.mesh, keepMesh: (_, kept) => { held.mesh = kept; } });
    obj.modifiers.push(Object.assign(createModifier('SIMPLE_DEFORM'), { mode: 'BEND', angle: 90, axis: 'Z' }));
    const seen = () => evaluatedMesh(doc, obj).verts;
    const [plain, bent] = [mesh.verts.map((v) => [...v]), seen().map((v) => [...v])];
    assert.ok(apart(plain.flat(), bent.flat()) > 0.2);
    const top = 10 * 21 + 10; // the middle
    set(doc, 'SCULPT', { radius: 0.4, lockSize: 'SCENE' });
    for (let k = 0; k < 2; k++) run(ctx, 'sculpt.brush_stroke', { stroke: samples(view, [bent[top]]), override_location: true });
    const now = seen();
    assert.ok(apart(now[top], bent[top]) > 0.02, 'it moved');
    assert.ok(apart(now.flat(), [...held.mesh.live.pos]) < 0.004, `what is seen is what was sculpted: ${apart(now.flat(), [...held.mesh.live.pos])}`);
    doc.mode = 'WEIGHT_PAINT';
    set(doc, 'WEIGHT', { radius: 0.2, lockSize: 'SCENE' });
    run(ctx, 'paint.weight_paint', { stroke: samples(view, [now[top]]), override_location: true });
    assert.ok(mesh.vgroups[0].w[top] > 0.1);
  });

  test('a stroke given by its places on the object hits the same spot as one given by the pointer', () => {
    const z = [true, false].map((byMouse) => {
      const { ctx, mesh, view } = scene(gridMesh(21), 'SCULPT');
      run(ctx, 'sculpt.brush_stroke', { stroke: byMouse ? samples(view, [[0.2, 0.1, 0]]) : [{ location: [0.2, 0.1, 0], pressure: 1 }], override_location: byMouse });
      return mesh.verts.map((v) => v[2]);
    });
    assert.ok(apart(z[0], z[1]) < 1e-6 && Math.max(...z[0]) > 0.01);
  });

  test('Shift smooths: the surface in Sculpt Mode, the colours in Vertex Paint', () => {
    const { ctx, doc, mesh, view } = scene(gridMesh(21, (x, y, i) => (i % 2 ? 0.03 : -0.03)), 'SCULPT');
    const spread = () => Math.max(...mesh.verts.filter(([x, y]) => Math.hypot(x, y) < 0.2).map((v) => Math.abs(v[2])));
    run(ctx, 'sculpt.brush_stroke', { stroke: samples(view, [[0, 0, 0], [0, 0, 0], [0, 0, 0]]), mode: 'SMOOTH', override_location: true });
    assert.ok(spread() < 0.02, String(spread()));
    assert.equal(activeBrushId(doc, 'SCULPT'), 'draw');
    mesh.colors = mesh.verts.map((_, v) => (v % 2 ? [1, 1, 1] : [0, 0, 0]));
    doc.mode = 'VERTEX_PAINT';
    run(ctx, 'paint.vertex_paint', { stroke: samples(view, [[0, 0, 0], [0, 0, 0]]), mode: 'SMOOTH', override_location: true });
    const c = mesh.colors[10 * 21 + 10][0];
    assert.ok(c > 0.15 && c < 0.9, String(c));
  });
});

describe('the way of the pointer', () => {
  const values = { ...Object.fromEntries(Object.entries(BRUSH_SETTINGS).map(([k, s]) => [k, s.def])), size: 20, spacing: 50 };
  const line = [{ x: 0, y: 0, time: 0 }, { x: 35, y: 0, time: 0.1 }, { x: 100, y: 0, time: 0.2 }];
  test('dabs are spaced by the size of the brush, dashes leave gaps, jitter stays in its reach', () => {
    assert.deepEqual(dabsOf(line, values).map((d) => Math.round(d.x * 1e6) / 1e6), [0, 20, 40, 60, 80, 100]);
    assert.deepEqual(dabsOf(line, { ...values, dashRatio: 0.5, dashSamples: 2 }).map((d) => Math.round(d.x)), [0, 40, 80]);
    const spread = dabsOf(line, { ...values, spacing: 5, jitter: 0.5 }, { seed: 4 });
    assert.ok(spread.every((d) => Math.abs(d.y) <= 10) && spread.some((d) => Math.abs(d.y) > 4));
    assert.deepEqual(spread, dabsOf(line, { ...values, spacing: 5, jitter: 0.5 }, { seed: 4 }));
  });
  test('line, curve, dots, airbrush, anchored and drag dot each lay their own dabs', () => {
    assert.deepEqual(dabsOf(line, { ...values, strokeMethod: 'LINE', spacing: 100 }).map((d) => Math.round(d.x)), [0, 40, 80]);
    assert.equal(dabsOf(line, { ...values, strokeMethod: 'DOTS' }).length, 3);
    assert.equal(dabsOf(line, { ...values, strokeMethod: 'AIRBRUSH', rate: 0.05 }).length, 5);
    const anchored = dabsOf(line, { ...values, strokeMethod: 'ANCHORED' });
    assert.deepEqual([anchored.at(-1).x, anchored.at(-1).size, anchored.at(-1).alone], [0, 100, true]);
    const edge = dabsOf(line, { ...values, strokeMethod: 'ANCHORED', edgeToEdge: true }).at(-1);
    assert.deepEqual([edge.x, edge.size], [50, 50]);
    assert.ok(dabsOf(line, { ...values, strokeMethod: 'DRAG_DOT' }).slice(1).every((d) => d.alone));
    const arch = dabsOf([], { ...values, strokeMethod: 'CURVE', spacing: 25 }, {}, [{ co: [0, 0], left: [0, 0], right: [0, 60], pressure: 1 }, { co: [100, 0], left: [100, 60], right: [100, 0], pressure: 0 }]);
    assert.ok(Math.abs(Math.max(...arch.map((d) => d.y)) - 45) < 1.5 && arch.at(-1).pressure < 0.1);
  });
  test('a steadied stroke lags behind the pointer and the mean of the readings takes out a jump', () => {
    const steady = dabsOf(line, { ...values, smoothStroke: true, smoothRadius: 30, smoothFactor: 0.5, spacing: 10 });
    assert.ok(Math.max(...steady.map((d) => d.x)) < 70);
    const jump = [0, 10, 20, 30, 40].map((x, k) => ({ x, y: k === 2 ? 40 : 0, time: 0 }));
    const path = new StrokePath({ ...values, strokeMethod: 'DOTS', inputSamples: 4 });
    path.begin(jump[0]);
    assert.ok(Math.max(...jump.slice(1).flatMap((s) => path.move(s)).map((d) => d.y)) <= 40 / 3 + 1e-9);
  });
});

describe('brushes, palettes and paint curves', () => {
  test('a brush is changed, saved under a name, saved again, reverted, described and deleted', () => {
    const { ctx, doc } = scene(gridMesh(5), 'SCULPT');
    run(ctx, 'brush.asset_activate', { relative_asset_identifier: 'brushes\\essentials_brushes-mesh_sculpt.blend\\Brush\\Clay Strips' });
    assert.equal(activeBrushId(doc, 'SCULPT'), 'clay_strips');
    run(ctx, 'brush.asset_activate', { relative_asset_identifier: 'clay_strips', use_toggle: true });
    assert.equal(activeBrushId(doc, 'SCULPT'), 'draw');
    setBrushValue(doc, 'SCULPT', 'hardness', 0.4);
    assert.throws(() => run(ctx, 'brush.asset_delete'));
    run(ctx, 'brush.asset_save_as', { name: 'Mine', catalog_path: 'Own/Soft' });
    const [mine] = doc.brushes;
    assert.deepEqual([mine.name, mine.values.hardness, mine.meta.catalog, activeBrushId(doc, 'SCULPT')], ['Mine', 0.4, 'Own/Soft', mine.id]);
    setBrushValue(doc, 'SCULPT', 'hardness', 0.9);
    run(ctx, 'brush.asset_revert');
    assert.equal(activeBrush(doc, 'SCULPT').values.hardness, 0.4);
    setBrushValue(doc, 'SCULPT', 'hardness', 0.7);
    run(ctx, 'brush.asset_save');
    run(ctx, 'brush.asset_edit_metadata', { catalog_path: 'Own', author: 'A', description: 'B' });
    const back = deserialize(serialize(doc));
    assert.deepEqual([back.brushes[0].values.hardness, back.brushes[0].meta], [0.7, { catalog: 'Own', author: 'A', description: 'B' }]);
    run(ctx, 'brush.asset_delete');
    assert.deepEqual([doc.brushes.length, activeBrushId(doc, 'SCULPT'), activeBrush(doc, 'SCULPT').values.hardness], [0, 'draw', 0]);
  });

  test('scaling a brush, its falloff curve and its stencil go by the reference\'s numbers', () => {
    const { ctx, doc } = scene(gridMesh(5), 'SCULPT');
    const scaled = (from, scalar) => { setBrushValue(doc, 'SCULPT', 'size', from); run(ctx, 'brush.scale_size', { scalar }); return activeBrush(doc, 'SCULPT').values.size; };
    assert.deepEqual([scaled(50, 1.1), scaled(50, 0.9), scaled(50, 0.5), scaled(50, 2), scaled(50, 1.01), scaled(50, 0.99), scaled(3, 1.05), scaled(400, 2)], [55, 45, 25, 100, 51, 49, 4, 500]);
    run(ctx, 'brush.curve_preset', { shape: 'ROUND' });
    assert.deepEqual(activeBrush(doc, 'SCULPT').values.curve, [[0, 1], [0.5, 0.9], [0.86, 0.5], [1, 0]]);
    doc.images.push({ id: 'im', name: 'Wide', dataUrl: '', width: 200, height: 100 });
    run(ctx, 'texture.new', { type: 'IMAGE', name: 'T' });
    doc.textures[0].image = 'im';
    set(doc, 'SCULPT', { texture: doc.textures[0].id, textureMapping: 'STENCIL', stencilSize: [30, 40], textureAngle: 12 });
    run(ctx, 'brush.stencil_fit_image_aspect');
    const fitted = activeBrush(doc, 'SCULPT').values.stencilSize;
    assert.ok(Math.abs(fitted[0] / fitted[1] - 2) < 1e-9 && Math.abs(fitted[0] * fitted[1] - 1200) < 1e-6);
    run(ctx, 'brush.stencil_control', { mode: 'TRANSLATION', delta: [5, -3] });
    assert.deepEqual(activeBrush(doc, 'SCULPT').values.stencilPosition, [261, 253]);
    run(ctx, 'brush.stencil_reset_transform');
    const { stencilSize, stencilPosition, textureAngle } = activeBrush(doc, 'SCULPT').values;
    assert.deepEqual([stencilSize, stencilPosition, textureAngle], [[256, 256], [300, 300], 0]);
  });

  test('palettes: colours are added, sorted, moved, deleted, joined and taken from a picture as in the reference', () => {
    const { ctx, doc } = scene(gridMesh(5), 'SCULPT');
    run(ctx, 'palette.new');
    const palette = () => paletteOf(doc, 'SCULPT');
    const [R, G, B, M, Y, P, K, W, S] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0.5], [1, 1, 0], [0.2, 0.1, 0.6], [0, 0, 0], [1, 1, 1], [0.8, 0.3, 0.3]].map((c) => c.map(light));
    const all = [R, G, B, M, Y, P, K, W, S];
    for (const c of all) { setBrushValue(doc, 'SCULPT', 'color', c); run(ctx, 'palette.color_add'); }
    const now = () => palette().colors.map((c) => c.color);
    assert.deepEqual(now(), all);
    for (const [type, want] of [['HSV', [W, M, K, S, R, Y, G, B, P]], ['SVH', [W, M, K, S, P, R, Y, G, B]], ['VHS', [W, R, Y, G, B, S, P, M, K]]]) {
      palette().colors = all.map((color) => ({ color, weight: 0 }));
      run(ctx, 'palette.sort', { type });
      assert.deepEqual(now(), want, type);
    }
    run(ctx, 'palette.sort', { type: 'LUMINANCE' });
    // Red, green and blue are as light as each other there; any order of them will do.
    assert.deepEqual(now().filter((c) => ![R, G, B].some((x) => apart(x, c) === 0)), [W, Y, M, S, P, K]);
    palette().active = 3;
    run(ctx, 'palette.color_move', { type: 'UP' });
    assert.deepEqual([now()[2], palette().active], [S, 2]);
    run(ctx, 'palette.color_move', { type: 'DOWN' });
    run(ctx, 'palette.color_delete');
    assert.deepEqual([now().length, palette().active, now()[2]], [8, 2, M]);
    const px = [34, 216, 195, 255, 65, 126, 115, 255, 166, 201, 24, 255, 7, 213, 110, 255, 194, 1, 114, 255, 184, 58, 241, 255, 230, 8, 6, 255, 138, 239, 97, 255, 55, 108, 7, 255, 57, 112, 126, 255, 59, 59, 56, 255, 117, 74, 5, 255, 214, 142, 164, 255, 47, 253, 219, 255, 31, 85, 184, 255, 181, 239, 108, 255];
    doc.images.push({ id: 'src', name: 'src', dataUrl: '' });
    ctx.images.src = { width: 4, height: 4, rgba: Uint8ClampedArray.from(px) };
    run(ctx, 'palette.extract_from_image', { image: 'src' });
    const want = [[0.2, 0.2, 0.2], [0.898, 0, 0], [0.4, 0.2, 0], [0.6, 0.698, 0], [0.698, 0.898, 0.4], [0.2, 0.4, 0], [0.498, 0.898, 0.298], [0, 0.8, 0.4], [0.098, 0.8, 0.698], [0.098, 0.898, 0.8], [0.2, 0.4, 0.4], [0.098, 0.298, 0.698], [0.698, 0.2, 0.898], [0.698, 0, 0.4], [0.8, 0.498, 0.6]];
    assert.equal(now().length, want.length);
    now().forEach((c, i) => assert.ok(apart(c.map(shown), want[i]) < 6e-4, `${i}: ${c}`));
    const [first] = doc.palettes;
    run(ctx, 'palette.join', { palette: first.name });
    assert.equal(now().length, want.length + first.colors.length);
  });

  test('a paint curve is drawn point by point, changed, and painted along', () => {
    const { ctx, doc, mesh } = scene(gridMesh(41), 'SCULPT');
    own(doc);
    set(doc, 'SCULPT', { strokeMethod: 'CURVE', radius: 0.1, lockSize: 'SCENE' });
    const curve = () => paintCurveOf(doc, 'SCULPT');
    run(ctx, 'paintcurve.add_point_slide', { location: [200, 300], slide: [0, 60] });
    run(ctx, 'paintcurve.add_point', { location: [400, 300] });
    assert.deepEqual(curve().points.map((p) => [p.co, p.left, p.right, p.sel]), [[[200, 300], [200, 240], [200, 360], 0], [[400, 300], [400, 300], [400, 300], 7]]);
    // With the first point chosen new ones go in front of it.
    run(ctx, 'paintcurve.select', { location: [200, 300] });
    run(ctx, 'paintcurve.add_point', { location: [150, 250] });
    assert.deepEqual(curve().points.map((p) => p.co[0]), [150, 200, 400]);
    run(ctx, 'paintcurve.delete_point');
    run(ctx, 'paintcurve.slide', { location: [401, 301], delta: [0, 20] });
    assert.deepEqual(curve().points.map((p) => p.co), [[200, 300], [400, 320]]);
    run(ctx, 'paintcurve.draw');
    const z = (x, y) => mesh.verts[Math.round((y + 1) * 20) * 41 + Math.round((x + 1) * 20)][2];
    assert.ok(z(-0.5, 0) > 0.001 && z(0.5, 0.1) > 0.001 && Math.abs(z(0, -0.4)) < 1e-9);
    run(ctx, 'paintcurve.select', { toggle: true });
    run(ctx, 'paintcurve.select', { toggle: true });
    run(ctx, 'paintcurve.delete_point');
    assert.equal(curve().points.length, 0);
  });
});

describe('pictures of a mesh', () => {
  test('simple UVs fit the unit square and no two faces share a place', () => {
    const doc = createDefaultScene();
    const obj = doc.objects.find((o) => o.type === 'MESH');
    doc.activeId = obj.id;
    doc.mode = 'TEXTURE_PAINT';
    obj.data.uvs = null;
    run({ doc, images: {} }, 'paint.add_simple_uvs');
    assert.ok(obj.data.uvs.flat().every(([u, v]) => u >= 0 && v >= 0 && u <= 1 && v <= 1));
    assert.ok(uvOverlap(obj.data) < 0.01);
  });

  test('a slot to paint joins its picture to the part of the material it is for', () => {
    const joins = { BASE_COLOR: ['BSDF_PRINCIPLED', 'Base Color'], SPECULAR: ['BSDF_PRINCIPLED', 'Specular'], ROUGHNESS: ['BSDF_PRINCIPLED', 'Roughness'], METALLIC: ['BSDF_PRINCIPLED', 'Metallic'], NORMAL: ['NORMAL_MAP', 'Color'], BUMP: ['BUMP', 'Height'], DISPLACEMENT: ['OUTPUT_MATERIAL', 'Displacement'] };
    for (const [type, [node, input]] of Object.entries(joins)) {
      const { ctx, doc, obj } = scene(gridMesh(3), 'TEXTURE_PAINT');
      run(ctx, 'paint.add_texture_paint_slot', { type, name: `N${type}`, width: 64, height: 32 });
      const { nodes } = doc.materials.find((m) => m.id === obj.materials[0]);
      const image = nodes.nodes.find((n) => n.type === 'TEX_IMAGE');
      const link = nodes.links.find((l) => l.from === image.id);
      assert.deepEqual([nodes.nodes.find((n) => n.id === link.to).type, link.in, image.values.colorspace === 'Non-Color'], [node, input, type !== 'BASE_COLOR']);
      const picture = doc.images.at(-1);
      assert.deepEqual([picture.name, picture.width, picture.height], [`N${type}`, 64, 32]);
    }
    const { ctx, mesh } = scene(gridMesh(3), 'TEXTURE_PAINT');
    run(ctx, 'paint.add_texture_paint_slot', { slot_type: 'COLOR_ATTRIBUTE', name: 'Paint', domain: 'CORNER', data_type: 'BYTE_COLOR', color: [0.1, 0.2, 0.3, 1] });
    assert.deepEqual([mesh.activeColor, mesh.attributes.Paint.values.length, mesh.attributes.Paint.values[0]], ['Paint', 16, [0.1, 0.2, 0.3, 1]]);
  });

  test('the UV grid is that of the reference', () => {
    const { rgba } = uvGrid(1024, 1024);
    const at = (x, y) => [...rgba.slice(((1023 - y) * 1024 + x) * 4, ((1023 - y) * 1024 + x) * 4 + 3)];
    assert.deepEqual([at(0, 0), at(40, 0), at(16, 16), at(48, 16), at(16, 48), at(80, 16)], [[150, 150, 150], [64, 64, 64], [229, 22, 22], [229, 177, 22], [229, 177, 22], [126, 229, 22]]);
    const counts = {};
    for (let i = 0; i < rgba.length; i += 4) { const key = `${rgba[i]},${rgba[i + 1]},${rgba[i + 2]}`; counts[key] = (counts[key] ?? 0) + 1; }
    assert.deepEqual([counts['229,177,22'], counts['229,22,22'], counts['229,22,177']], [1976, 1664, 1352]);
  });

  test('a picture is laid back onto the surface it was taken of, and not onto what was hidden', () => {
    const { ctx, doc, view } = scene({ verts: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0], [-0.5, -0.5, 1], [0.5, -0.5, 1], [0.5, 0.5, 1], [-0.5, 0.5, 1]], faces: [[0, 1, 2, 3], [4, 5, 6, 7]], uvs: [[[0, 0], [0.5, 0], [0.5, 1], [0, 1]], [[0.5, 0], [1, 0], [1, 1], [0.5, 1]]] }, 'TEXTURE_PAINT');
    run(ctx, 'paint.add_texture_paint_slot', { width: 128, height: 64, color: [0, 0, 0, 1] });
    const target = ctx.images[doc.images.at(-1).id];
    // Left half red, right half green, as large as the view.
    const rgba = new Uint8ClampedArray(60 * 60 * 4);
    for (let i = 0; i < 3600; i++) rgba.set(i % 60 < 30 ? [255, 0, 0, 255] : [0, 255, 0, 255], i * 4);
    ctx.grabView = (width, height) => { assert.deepEqual([width, height], [1024, 1024]); return { width: 60, height: 60, rgba, clip: view.clip.elements }; };
    run(ctx, 'paint.image_from_view', { filepath: 'C:\\x\\Shot.png' });
    assert.equal(doc.images.at(-1).name, 'Shot');
    run(ctx, 'paint.project_image', {});
    const at = (u, v) => { const o = (Math.floor((1 - v) * 64) * 128 + Math.floor(u * 128)) * 4; return [...target.rgba.slice(o, o + 3)]; };
    assert.deepEqual([at(0.55, 0.5), at(0.95, 0.5), at(0.05, 0.1), at(0.45, 0.1), at(0.25, 0.5)], [[255, 0, 0], [0, 255, 0], [255, 0, 0], [0, 255, 0], [0, 0, 0]]);
  });

  test('a colour is picked from what is painted, into the brush or the palette', () => {
    const { ctx, doc, mesh, view } = scene(gridMesh(3), 'VERTEX_PAINT');
    mesh.colors = mesh.verts.map(([x]) => [(x + 1) / 2, 0.5, 0]);
    run(ctx, 'paint.sample_color', { location: samples(view, [[0.5, 0.2, 0]])[0].mouse });
    assert.ok(apart(activeBrush(doc, 'VERTEX').values.color, [0.75, 0.5, 0]) < 1e-6);
    run(ctx, 'paint.sample_color', { location: samples(view, [[-0.5, 0.2, 0]])[0].mouse, palette: true });
    assert.ok(apart(paletteOf(doc, 'VERTEX').colors[0].color, [0.25, 0.5, 0]) < 1e-6);
    doc.mode = 'TEXTURE_PAINT';
    run(ctx, 'paint.add_texture_paint_slot', { width: 16, height: 16, color: [0.2, 0.4, 0.6, 1] });
    run(ctx, 'paint.sample_color', { location: samples(view, [[0.5, 0.2, 0]])[0].mouse });
    assert.ok(apart(activeBrush(doc, 'IMAGE').values.color, [0.2, 0.4, 0.6]) < 0.005);
    ctx.screenColor = () => [0.9, 0.8, 0.7];
    run(ctx, 'paint.sample_color', { merged: true });
    assert.deepEqual(activeBrush(doc, 'IMAGE').values.color, [0.9, 0.8, 0.7]);
    setModeValue(doc, 'IMAGE', 'cloneImage', doc.images[0].id);
    run(ctx, 'paint.grab_clone', { delta: [0.1, -0.2] });
    assert.deepEqual(modeValue(doc, 'IMAGE', 'cloneOffset'), [0.1, -0.2]);
  });
});

describe('UV brushes', () => {
  const open = (bump) => {
    const mesh = gridMesh(9);
    mesh.uvs = mesh.faces.map((f) => f.map((v) => [(mesh.verts[v][0] + 1) / 2, (mesh.verts[v][1] + 1) / 2].map((x, k) => x + (v === 40 ? bump[k] : 0))));
    const { ctx, doc, mesh: data } = scene(mesh, 'EDIT');
    const uv = (v) => { const f = data.faces.findIndex((face) => face.includes(v)); return data.uvs[f][data.faces[f].indexOf(v)]; };
    return { ctx, doc, data, uv };
  };
  test('grab moves what is under the brush, all corners of a point together', () => {
    const { ctx, doc, data, uv } = open([0, 0]);
    set(doc, 'UV', { curvePreset: 'CONSTANT' });
    run(ctx, 'sculpt.uv_sculpt_grab', { radius: 0.2, path: [[0.5, 0.5], [0.6, 0.5], [0.7, 0.55]] });
    assert.ok(apart(uv(40), [0.7, 0.55]) < 1e-9 && apart(uv(0), [0, 0]) < 1e-9);
    assert.equal(new Set(data.faces.flatMap((f, k) => f.flatMap((v, i) => (v === 40 ? [data.uvs[k][i].join()] : [])))).size, 1);
  });
  test('relax brings a point back among its neighbours in all three ways, and pinch draws together', () => {
    for (const relax_method of ['LAPLACIAN', 'HC', 'COTAN']) {
      const { ctx, doc, uv } = open([0.06, 0.04]);
      set(doc, 'UV', { strength: 1, curvePreset: 'CONSTANT' });
      run(ctx, 'sculpt.uv_sculpt_relax', { radius: 0.05, relax_method, path: Array(8).fill([0.56, 0.54]) });
      assert.ok(apart(uv(40), [0.5, 0.5]) < 0.035, `${relax_method}: ${uv(40)}`);
    }
    const { ctx, uv } = open([0, 0]);
    run(ctx, 'sculpt.uv_sculpt_pinch', { radius: 0.3, path: Array(10).fill([0.5, 0.5]) });
    const near = uv(41)[0];
    assert.ok(near < 0.62 && near > 0.5);
    run(ctx, 'sculpt.uv_sculpt_pinch', { radius: 0.3, use_invert: true, path: Array(10).fill([0.5, 0.5]) });
    assert.ok(uv(41)[0] > near);
  });
  test('borders stay when they are locked', () => {
    const { ctx, doc, uv } = open([0, 0]);
    set(doc, 'UV', { curvePreset: 'CONSTANT' });
    setModeValue(doc, 'UV', 'uvLockBorders', true);
    run(ctx, 'sculpt.uv_sculpt_grab', { radius: 0.2, path: [[0.05, 0.05], [0.15, 0.05]] });
    assert.ok(apart(uv(0), [0, 0]) < 1e-9 && apart(uv(10), [0.225, 0.125]) < 1e-9);
  });
});

describe('strokes in the Image Editor', () => {
  const picture = (w, h) => ({ width: w, height: h, rgba: new Uint8ClampedArray(w * h * 4).fill(255) });
  const board = () => { const s = scene(gridMesh(3), 'OBJECT'); own(s.doc); const image = { id: 901, name: 'Sheet', width: 80, height: 60 }; s.doc.images.push(image); s.ctx.images[901] = picture(80, 60); s.ctx.encodeImage = () => 'data:image/png;base64,'; return { ...s, image, entry: s.ctx.images[901] }; };
  const draw = (run, points) => { points.forEach(([x, y], i) => (i ? run.move({ x, y, pressure: 1, time: i }) : run.begin({ x, y, pressure: 1, time: 0 }))); return run.finish(); };
  const inked = ({ rgba, width }) => { const out = []; for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 1] < 250) out.push([(i / 4) % width, Math.floor(i / 4 / width)]); return out; };

  test('a brush of 5 pixels leaves a line 10 pixels wide, inside a selection only', () => {
    const { ctx, doc, image, entry } = board();
    take(doc, 'IMAGE', 'DRAW');
    set(doc, 'IMAGE', { size: 5, curvePreset: 'CONSTANT', color: [1, 0, 0], spacing: 10, antialiasing: false });
    assert.ok(draw(openFlatStroke(ctx, image), [[20, 30], [60, 30]]));
    const all = inked(entry);
    const column = all.filter(([x]) => x === 40).map(([, y]) => y);
    assert.deepEqual([Math.min(...column), Math.max(...column)], [25, 34]);
    assert.deepEqual([Math.min(...all.map(([x]) => x)), Math.max(...all.map(([x]) => x))], [15, 64]);
    entry.rgba.fill(255);
    draw(openFlatStroke(ctx, image, { inside: (x) => x > 40 }), [[20, 30], [60, 30]]);
    assert.equal(Math.min(...inked(entry).map(([x]) => x)), 40);
  });

  test('one stroke paints over the border of two tiles as if they were one picture', () => {
    const { ctx, doc, image } = board();
    take(doc, 'IMAGE', 'DRAW');
    set(doc, 'IMAGE', { size: 6, color: [0, 0, 0], spacing: 20 });
    const points = [[65, 30], [78, 33], [95, 28]];
    const whole = { ...picture(160, 60), done() {}, store() {} };
    draw(openFlatStroke(ctx, image, { canvas: whole, seed: 7 }), points);
    const [left, right] = [0, 80].map((from) => { const tile = { ...picture(80, 60), done() {}, store() {} }; draw(openFlatStroke(ctx, image, { canvas: tile, seed: 7 }), points.map(([x, y]) => [x - from, y])); return tile; });
    for (let y = 0; y < 60; y++) for (let x = 0; x < 160; x++) { const part = x < 80 ? left : right; assert.equal(part.rgba[(y * 80 + (x % 80)) * 4], whole.rgba[(y * 160 + x) * 4], `${x} ${y}`); }
    assert.ok(inked(left).length > 50 && inked(right).length > 50);
  });

  test('a paint curve of the picture is painted along by its operator', () => {
    const { ctx, doc, image, entry } = board();
    take(doc, 'IMAGE', 'DRAW');
    set(doc, 'IMAGE', { size: 3, color: [0, 0, 0] });
    Object.assign(ctx, { paintMode: 'IMAGE', picture: { image, points: (curve) => curve.points.map((p) => ({ ...p, co: [p.co[0], 60 - p.co[1]], left: [p.left[0], 60 - p.left[1]], right: [p.right[0], 60 - p.right[1]] })) } });
    for (const location of [[10, 50], [70, 50]]) run(ctx, 'paintcurve.add_point', { location });
    assert.notEqual(run(ctx, 'paintcurve.draw'), 'CANCELLED');
    const rows = inked(entry).map(([, y]) => y);
    assert.ok(rows.length > 120 && Math.min(...rows) >= 6 && Math.max(...rows) <= 13, `${rows.length} ${Math.min(...rows)} ${Math.max(...rows)}`);
  });
});

describe('settings and strength', () => {
  test('closer dabs do not weaken colours and weights: one stroke at full strength gives the colour itself', () => {
    const { ctx, doc, obj, view } = scene(gridMesh(21), 'VERTEX_PAINT');
    own(doc);
    take(doc, 'VERTEX', 'DRAW');
    set(doc, 'VERTEX', { size: 60, lockSize: 'VIEW', strength: 1, spacing: 10, color: [1, 0, 0] });
    const stroke = openStroke(ctx, obj, 'VERTEX', { view });
    stroke.begin({ x: 240, y: 300, pressure: 1, time: 0 });
    stroke.move({ x: 360, y: 300, pressure: 1, time: 1 });
    stroke.finish();
    const middle = obj.data.colors[10 * 21 + 10];
    assert.ok(middle[1] < 0.02, `${middle}`);
  });

  test('only the settings a brush goes by are offered', () => {
    const of = (mode, type, more = {}) => { const { values } = ESSENTIAL_BRUSHES.find((b) => b.mode === mode && b.values.type === type); return { ...activeBrush(createDefaultScene(), mode).values, ...values, ...more }; };
    const fits = (mode, type, key, more, flat) => settingFits(mode, key, of(mode, type, more), { flat });
    assert.deepEqual([fits('SCULPT', 'CLAY_STRIPS', 'tipRoundness'), fits('SCULPT', 'DRAW', 'tipRoundness'), fits('SCULPT', 'CLOTH', 'clothType'), fits('SCULPT', 'DRAW', 'clothType')], [true, false, true, false]);
    assert.deepEqual([fits('VERTEX', 'DRAW', 'adjustStrength', { strokeMethod: 'SPACE' }), fits('IMAGE', 'DRAW', 'antialiasing'), fits('IMAGE', 'DRAW', 'antialiasing', {}, true), fits('IMAGE', 'DRAW', 'radius', { lockSize: 'SCENE' }, true)], [false, false, true, false]);
    assert.deepEqual([fits('WEIGHT', 'DRAW', 'weight'), fits('WEIGHT', 'BLUR', 'weight'), fits('SCULPT', 'DRAW', 'curve', { curvePreset: 'CUSTOM' }), fits('SCULPT', 'DRAW', 'curve', { curvePreset: 'SMOOTH' })], [true, false, true, false]);
    const listed = SECTIONS.flatMap(([, , keys]) => keys);
    assert.equal(new Set(listed).size, listed.length, 'each setting has one place');
  });
});

describe('old documents and scripts', () => {
  test('a document from before brushes were kept opens and gets them', () => {
    const doc = createDefaultScene();
    for (const key of ['paint', 'brushes', 'palettes', 'paintCurves']) delete doc[key];
    const back = deserialize(serialize(doc));
    assert.equal(activeBrushId(back, 'SCULPT'), 'draw');
    assert.equal(activeBrush(back, 'SCULPT').values.radius, 0.5);
  });
  test('a script sculpts with bpy.ops.sculpt.brush_stroke', () => {
    const { ctx, mesh } = scene(gridMesh(21), 'SCULPT');
    const result = runPython(ctx, 'import bpy\nbpy.ops.sculpt.brush_stroke(stroke=[{"name":"","mouse":(300,300),"location":(0,0,0),"pressure":1.0,"size":50,"pen_flip":False,"time":0.0,"is_start":True}], override_location=True)');
    assert.ok(result.ok, result.error);
    assert.ok(mesh.verts[10 * 21 + 10][2] > 0.01);
  });
  test('each operator of the area names itself in both languages and has an icon', () => {
    const mine = allOps().filter((op) => /^(sculpt|paint|brush|palette|paintcurve)\./.test(op.id));
    assert.ok(mine.length >= 121, String(mine.length));
    for (const op of mine) { assert.ok(op.en && op.ko && op.icon, op.id); for (const p of op.props ?? []) if (!p.hidden) assert.ok(p.en && p.ko, `${op.id} ${p.name}`); }
  });
});
