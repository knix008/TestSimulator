// Transforms, views, regions, copies and presets against numbers measured in the reference program.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Euler, Quaternion } from 'three';
import { activeObject, addObject, createDocument, getObject, worldMatrix } from '../../src/core/doc.js';
import { readExr } from '../../src/core/exr.js';
import { exr } from '../../src/core/comp/files.js';
import { denoiseRender, mergeRenders } from '../../src/core/exrjoin.js';
import * as M from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';
import { presetOfNow } from '../../src/core/scenepresets.js';
import { startSlide } from '../../src/core/slides.js';
import { boxed, edgeSpeed, panned, stepped } from '../../src/core/view2dops.js';
import * as V from '../../src/core/viewmath.js';
import { viewWhite } from '../../src/core/whiteview.js';
import { orientationAxes, startTransform } from '../../src/core/xform.js';
import REF from './viewtools.data.js';

const DEG = 180 / Math.PI;
const faces = []; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) faces.push([y * 5 + x, y * 5 + x + 1, (y + 1) * 5 + x + 1, (y + 1) * 5 + x]);
const near = (a, b, e, what) => assert.ok(Math.abs(a - b) <= e, `${what}: ${a} is not ${b}`);
const nearAll = (a, b, e, what) => b.forEach((v, i) => near(a[i], v, e, `${what}[${i}]`));

function select(mesh, mode, sel) {
  mesh.selMode = mode; mesh.selV = [...sel];
  const on = new Set(sel);
  if (mode === 'face') M.setFaceSelection(mesh, mesh.faces.flatMap((f, i) => (f.every((v) => on.has(v)) ? [i] : [])));
  if (mode === 'edge') M.setEdgeSelection(mesh, [...M.edgeMap(mesh)].filter(([, e]) => on.has(e.a) && on.has(e.b)).map(([k]) => k));
}
function grid(sel, mode = 'vert') {
  const doc = createDocument();
  const obj = addObject(doc, { type: 'MESH', name: 'grid', data: M.createMesh(REF.before.map((v) => [...v]), faces.map((f) => [...f])), location: [0.4, -0.3, 0.7], rotation: [0.3, -0.5, 0.8].map((a) => a * DEG), scale: [1.5, 0.8, 1.1] });
  Object.assign(doc, { selected: [obj.id], activeId: obj.id, mode: 'EDIT', cursor: [0.2, 0.1, -0.3] });
  select(obj.data, mode, sel);
  return { doc, obj };
}
const gridIs = (mesh, name, e = 3e-5) => mesh.verts.forEach((v, i) => nearAll(v, REF.grid[name].moved[i] ?? REF.before[i], e, `${name}, vertex ${i}`));
function places(name) {
  const d = REF.objects[name];
  const doc = createDocument();
  const at = {};
  for (const [k, [l, r, s]] of Object.entries(REF.places)) at[k] = addObject(doc, { name: k, location: [...l], rotation: r.map((a) => a * DEG), scale: [...s] });
  if (d.parent) at.c.parent = at.b.id;
  Object.assign(doc, { selected: d.sel.map((k) => at[k].id), activeId: at[d.active].id, cursor: [0.2, 0.1, -0.3], cursorRotation: [0.1, 0.2, 0.3].map((a) => a * DEG), pivot: d.pivot });
  return { doc, at };
}
const placesAre = (doc, at, name) => { for (const k of Object.keys(at)) { const e = worldMatrix(doc, at[k]).elements; REF.objects[name].world[k].forEach((row, r) => row.forEach((v, c) => near(e[c * 4 + r], v, 4e-5, `${name}, ${k}`))); } };

test('mesh transforms follow the reference in every mode, orientation and falloff', () => {
  const t = (name, mode, values, opts = {}, set = {}, sel = 'vert', e) => { const { doc, obj } = grid(REF.grid[name].sel, sel); startTransform(doc, { view: REF.view, ...set }).apply(mode, values, opts); gridIs(obj.data, name, e); };
  const prop = (falloff = 'SMOOTH', more = {}) => ({ proportional: { enabled: true, size: 1, falloff, ...more } });
  t('translate', 'TRANSLATION', [0.3, 0.2, -0.1]);
  t('translate_local', 'TRANSLATION', [0.3, 0.2, -0.1], {}, { orientation: 'LOCAL' });
  t('translate_local_x', 'TRANSLATION', [0.3, 0.2, -0.1], { constraint: [true, false, false] }, { orientation: 'LOCAL' });
  t('translate_prop', 'TRANSLATION', [0.3, 0.2, 0.5], {}, prop());
  for (const f of ['SPHERE', 'ROOT', 'INVERSE_SQUARE', 'SHARP', 'LINEAR', 'CONSTANT']) t(`prop_${f}`, 'TRANSLATION', [0, 0, 0.5], {}, prop(f));
  t('prop_connected', 'TRANSLATION', [0, 0, 0.5], {}, prop('SMOOTH', { connected: true }), 'vert', 3e-4);
  t('rotate_prop', 'ROTATION', [-0.7], {}, prop()); t('resize_prop', 'RESIZE', [1.5, 0.5, 2], {}, prop());
  t('rotate_z', 'ROTATION', [-0.7]); t('rotate_x_local', 'ROTATION', [-0.7], { axis: 'X' }, { orientation: 'LOCAL' });
  t('rotate_normal_orient', 'ROTATION', [-0.7], {}, { orientation: 'NORMAL' }, 'face');
  t('translate_normal_orient', 'TRANSLATION', [0.1, 0.2, 0.3], {}, { orientation: 'NORMAL' }, 'face');
  t('translate_normal_vert', 'TRANSLATION', [0.1, 0.2, 0.3], {}, { orientation: 'NORMAL' });
  t('translate_normal_edge', 'TRANSLATION', [0.1, 0.2, 0.3], {}, { orientation: 'NORMAL' }, 'edge');
  t('resize', 'RESIZE', [1.5, 0.5, 2]); t('resize_local', 'RESIZE', [1.5, 0.5, 2], {}, { orientation: 'LOCAL' });
  for (const [n, v, axis, ortho] of [['shear_zx', 0.4, 'Z', 'X'], ['shear_xy', 0.4, 'X', 'Y'], ['shear_xz', 0.4, 'X', 'Z'], ['shear_zy', -0.3, 'Z', 'Y']]) t(n, 'SHEAR', [v], { axis, ortho });
  t('tosphere', 'TOSPHERE', [0.6]); t('tosphere_prop', 'TOSPHERE', [0.6], {}, prop()); t('push', 'PUSHPULL', [0.2]); t('trackball', 'TRACKBALL', [0.4, 0.3]);
  t('shrink', 'SHRINKFATTEN', [0.3]); t('shrink_even', 'SHRINKFATTEN', [0.3], { even: true }); t('shrink_face', 'SHRINKFATTEN', [0.3], {}, {}, 'face');
  t('pivot_cursor', 'RESIZE', [2, 2, 2], {}, { pivot: 'CURSOR' }); t('pivot_bbox', 'RESIZE', [2, 2, 2], {}, { pivot: 'BOUNDING_BOX_CENTER' });
  t('pivot_ind_face', 'RESIZE', [0.5, 0.5, 0.5], {}, { pivot: 'INDIVIDUAL_ORIGINS' }, 'face'); t('pivot_ind_edge', 'RESIZE', [0.5, 0.5, 0.5], {}, { pivot: 'INDIVIDUAL_ORIGINS' }, 'edge');
  t('pivot_ind_rot', 'ROTATION', [-0.5], {}, { pivot: 'INDIVIDUAL_ORIGINS', orientation: 'NORMAL' }, 'face');
});

test('object transforms follow the reference for every orientation and pivot', () => {
  const t = (name, mode, values, opts = {}, set = {}) => { const { doc, at } = places(name); startTransform(doc, { view: REF.view, pivot: REF.objects[name].pivot, ...set }).apply(mode, values, opts); placesAre(doc, at, name); };
  for (const orientation of ['GLOBAL', 'LOCAL', 'GIMBAL', 'VIEW', 'CURSOR', 'PARENT', 'NORMAL']) { t(`o_move_${orientation}`, 'TRANSLATION', [0.5, 0.2, 0.1], {}, { orientation }); t(`o_rot_${orientation}`, 'ROTATION', [-0.6], {}, { orientation }); t(`o_size_${orientation}`, 'RESIZE', [2, 1, 0.5], {}, { orientation }); }
  for (const p of ['BOUNDING_BOX_CENTER', 'CURSOR', 'INDIVIDUAL_ORIGINS', 'MEDIAN_POINT', 'ACTIVE_ELEMENT']) { t(`o_pivrot_${p}`, 'ROTATION', [-0.6], { axis: 'Y' }); t(`o_pivsize_${p}`, 'RESIZE', [2, 1, 0.5]); t(`o_local_${p}`, 'ROTATION', [-0.6], { axis: 'X' }, { orientation: 'LOCAL' }); }
  t('o_local_size_con', 'RESIZE', [2, 1, 1], { constraint: [true, false, false] }, { orientation: 'LOCAL' }); t('o_local_move_con', 'TRANSLATION', [1, 0, 0], { constraint: [true, false, false] }, { orientation: 'LOCAL' });
  t('o_parent', 'ROTATION', [-0.6]); t('o_parent_move', 'TRANSLATION', [0.5, 0.2, 0.1]); t('o_parent_size', 'RESIZE', [2, 1, 0.5]);
  const proportional = { enabled: true, size: 3 };
  t('o_prop', 'TRANSLATION', [0.5, 0.2, 0.1], {}, { proportional }); t('o_prop_rot', 'ROTATION', [-0.6], {}, { proportional }); t('o_prop_size', 'RESIZE', [2, 1, 0.5], {}, { proportional });
  t('o_shear', 'SHEAR', [0.4]); t('o_sphere', 'TOSPHERE', [0.6]); t('o_push', 'PUSHPULL', [0.2]); t('o_track', 'TRACKBALL', [0.4, 0.3]); t('o_only_loc', 'ROTATION', [-0.6], {}, { alignOnly: true });
});

test('the normal orientation of a vertex, an edge and a face is the reference one', () => {
  for (const [name, mode] of [['vert', 'vert'], ['edge', 'edge'], ['face', 'face'], ['v2', 'vert'], ['v3', 'vert']]) { const { doc } = grid(REF.normals[name].sel, mode); orientationAxes(doc, 'NORMAL').forEach((axis, c) => axis.forEach((v, r) => near(v, REF.normals[name].m[r][c], 1e-4, `${name} axis ${c}`))); }
});

test('edge and vertex slides follow the reference, clamped, unclamped and even', () => {
  const t = (name, kind, value, opts = {}) => {
    const leads = opts.even ? REF.grid[name].sel : [null];
    const off = leads.map((lead) => { const { obj } = grid(REF.grid[name].sel, kind === 'EDGE' ? 'edge' : 'vert'); const s = startSlide(obj.data, kind); if (lead !== null) s.lead = lead; s.apply(value, opts); return Math.max(...obj.data.verts.flatMap((v, i) => v.map((c, k) => Math.abs(c - (REF.grid[name].moved[i] ?? REF.before[i])[k])))); });
    assert.ok(Math.min(...off) < 3e-5, `${name}: off by ${Math.min(...off)}`);
  };
  for (const [n, v] of [['slide_mid', 0.5], ['slide_neg', -0.3], ['slide_row', 0.5], ['slide_part', 0.5], ['slide_one', 0.5], ['slide_L', 0.5]]) t(n, 'EDGE', v);
  t('slide_even', 'EDGE', 0.5, { even: true }); t('slide_even_flip', 'EDGE', 0.5, { even: true, flipped: true }); t('slide_noclamp', 'EDGE', 1, { clamp: false });
  t('vslide', 'VERT', 0.5); t('vslide_neg', 'VERT', -0.5); t('vslide_two', 'VERT', 0.5); t('vslide_even', 'VERT', 0.5, { even: true });
});

test('transform operators take the parameters of scripts and give the reference places', () => {
  const t = (name, id, props, mode = 'vert') => { const { doc, obj } = grid(REF.grid[name].sel, mode); run({ doc, viewAxes: () => REF.view }, id, props); gridIs(obj.data, name); };
  const viewmat = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  t('random', 'transform.vertex_random', { offset: 0.3, uniform: 0.2, normal: 0.4, seed: 3 }); t('random0', 'transform.vertex_random', { offset: 0.3 });
  t('warp', 'transform.vertex_warp', { warp_angle: 2 * DEG, min: -1, max: 1, viewmat, center: [0.1, 0.2, 0.3] }); t('warp_default', 'transform.vertex_warp', { viewmat, center: [0, 0, 0] });
  t('warp_off', 'transform.vertex_warp', { warp_angle: 1.5 * DEG, offset_angle: 0.5 * DEG, min: -0.5, max: 0.8, viewmat, center: [0.1, 0.2, 0.3] });
  t('translate', 'transform.translate', { value: [0.3, 0.2, -0.1] }); t('rotate_z', 'transform.rotate', { angle: -0.7 * DEG });
  t('shear_xy', 'transform.shear', { value: 0.4, orient_axis: 'X', orient_axis_ortho: 'Y' }); t('tosphere', 'transform.tosphere', { value: 0.6 }); t('push', 'transform.push_pull', { value: 0.2 });
  t('shrink_even', 'transform.shrink_fatten', { value: 0.3, use_even_offset: true }); t('trackball', 'transform.trackball', { value: [0.4 * DEG, 0.3 * DEG] });
  for (const [name, id, mode] of [['snap_sel_active', 'view3d.snap_selected_to_active'], ['snap_sel_cursor', 'view3d.snap_selected_to_cursor'], ['snap_sel_cursor_off', 'view3d.snap_selected_to_cursor', { use_offset: true }], ['snap_sel_grid', 'view3d.snap_selected_to_grid']]) { const { doc, at } = places(name); run({ doc }, id, { use_offset: false, ...mode }); placesAre(doc, at, name); }
});

test('the 3D cursor goes to the active object, the selection and the grid', () => {
  const t = (id, want, pivot = 'MEDIAN_POINT') => { const { doc } = places('snap_sel_grid'); doc.pivot = pivot; run({ doc }, id); nearAll(doc.cursor, want, 3e-5, id); };
  t('view3d.snap_cursor_to_active', REF.cursor.active); t('view3d.snap_cursor_to_selected', REF.cursor.selected); t('view3d.snap_cursor_to_selected', REF.cursor.box, 'BOUNDING_BOX_CENTER'); t('view3d.snap_cursor_to_grid', REF.cursor.grid);
});

test('orientations of the user are made, chosen and deleted with undoable document data', () => {
  const { doc } = grid(REF.normals.face.sel, 'face');
  run({ doc }, 'transform.create_orientation', { name: 'Slope', use: true });
  assert.equal(doc.orientation, 'Slope');
  const kept = JSON.parse(JSON.stringify(doc));
  nearAll(orientationAxes(kept, 'Slope')[2], REF.normals.face.m.map((row) => row[2]), 1e-4, 'the kept normal');
  run({ doc }, 'transform.create_orientation', { name: 'Slope', use: false });
  assert.deepEqual(doc.orientations.map((o) => o.name), ['Slope', 'Slope.001']);
  run({ doc }, 'transform.delete_orientation');
  assert.deepEqual([doc.orientations.length, doc.orientation], [1, 'GLOBAL']);
});

test('view steps, axis views and dollying follow the reference', () => {
  const q = (r) => new Quaternion(r[1], r[2], r[3], r[0]);
  const s = REF.views.start;
  const v0 = { target: s.loc, dist: s.dist, persp: true, ...V.anglesOf(q(s.rot)) };
  const t = (name, v) => { const r = REF.views[name]; near(Math.abs(V.viewQuat(v).dot(q(r.rot))), 1, 1e-5, `${name} turn`); nearAll(v.target, r.loc, 1e-3, `${name} place`); near(v.dist, r.dist, 1e-2, `${name} distance`); assert.equal(v.persp ? 'PERSP' : 'ORTHO', r.persp, name); };
  for (const d of ['LEFT', 'RIGHT', 'UP', 'DOWN']) t(`orbit_ORBIT${d}`, V.orbitStep(v0, `ORBIT${d}`));
  t('roll_ANGLE', V.rollStep(v0, 15)); t('roll_LEFT', V.rollStep(v0, -15));
  for (const a of ['LEFT', 'RIGHT', 'BOTTOM', 'TOP', 'FRONT', 'BACK']) { t(`axis_${a}`, V.axisView(v0, a)); t(`axisrel_${a}`, V.axisView(v0, a, { relative: true })); }
  const own = new Quaternion().setFromEuler(new Euler(0.3, 0.4, 0.5, 'ZYX'));
  for (const a of ['TOP', 'FRONT', 'RIGHT']) t(`axisact_${a}`, V.axisView(v0, a, { own }));
  t('dolly1', V.dollyBy(v0, 1)); t('dolly-1', V.dollyBy(v0, -1));
});

test('the camera is fitted around points as the reference fits it', () => {
  const cube = Array.from({ length: 8 }, (_, i) => [1 + (i & 1 ? 2 : -2), 2 + (i & 2 ? 0.5 : -0.5), 3 + (i & 4 ? 1 : -1)]);
  const turn = new Quaternion().setFromEuler(new Euler(1.1, 0, 0.8, 'ZYX'));
  const t = (name, data, w = 1920, h = 1080) => { const r = V.cameraAround({ lens: 50, sensor: 36, fit: 'AUTO', ...data }, turn, cube, w, h); nearAll(r.position, REF.camera[name].loc, 2e-3, name); if (data.kind === 'ORTHO') near(r.scale, REF.camera[name].scale, 2e-3, `${name} scale`); };
  t('persp', {}); t('tall', {}, 1000, 1500); t('shift', { shiftX: 0.2, shiftY: -0.1 }); t('ortho', { kind: 'ORTHO', orthoScale: 7 });
});

test('objects are copied, pasted with new names and pasted into another document', () => {
  const { doc } = places('snap_sel_grid');
  const ctx = { doc };
  const count = doc.objects.length;
  run(ctx, 'view3d.copybuffer'); run(ctx, 'view3d.pastebuffer');
  assert.equal(doc.objects.length, count + 3); assert.equal(doc.selected.length, 3);
  assert.equal(new Set(doc.objects.map((o) => o.name)).size, doc.objects.length);
  nearAll(getObject(doc, doc.selected[0]).location, REF.places.a[0], 1e-9, 'pasted place');
  const other = { doc: createDocument(), idClipboard: ctx.idClipboard };
  run(other, 'view3d.pastebuffer', { autoselect: false });
  assert.deepEqual(other.doc.objects.map((o) => o.name).sort(), ['a', 'b', 'c']); assert.equal(other.doc.selected.length, 0);
});

test('render regions, rulers and the object looked through are kept in the document', () => {
  const { doc, at } = places('snap_sel_grid');
  run({ doc }, 'view3d.render_border', { border: [0.25, 0.1, 1.4, 0.6] });
  assert.deepEqual([doc.render.useBorder, doc.render.border], [true, { x0: 0.25, y0: 0.1, x1: 1, y1: 0.6 }]);
  run({ doc }, 'view3d.clear_render_border'); assert.equal(doc.render.useBorder, false);
  run({ doc }, 'view3d.ruler_add', { start: [0, 0, 0], end: [3, 4, 0] }); run({ doc }, 'view3d.ruler_add');
  assert.deepEqual(doc.rulers[0].points, [[0, 0, 0], [3, 4, 0]]);
  run({ doc }, 'view3d.ruler_remove', { index: 0 }); assert.equal(doc.rulers.length, 1);
  run({ doc }, 'view3d.object_as_camera'); assert.equal(doc.activeCamera, at.b.id);
});

test('a solid is added where it is drawn, with its size and direction', () => {
  const doc = createDocument();
  run({ doc }, 'view3d.interactive_add', { primitive_type: 'CUBE', wait_for_input: false, center: [1, 2, 3], size: [2, 4, 6], axes: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]] });
  const obj = activeObject(doc);
  const world = worldMatrix(doc, obj);
  const pts = obj.data.verts.map((v) => { const e = world.elements; return [0, 1, 2].map((k) => e[k] * v[0] + e[4 + k] * v[1] + e[8 + k] * v[2] + e[12 + k]); });
  nearAll([0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k]))), [3, 3, 6], 1e-6, 'far corner'); nearAll([0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k]))), [-1, 1, 0], 1e-6, 'near corner');
});

test('flat views pan, zoom by steps and to a region, and speed up at the edges', () => {
  const r = { x0: 0, x1: 100, y0: 0, y1: 50 };
  const size = { w: 200, h: 100 };
  assert.deepEqual(panned(r, size, 40, -10), { x0: 20, x1: 120, y0: -5, y1: 45 });
  const closer = stepped(r, 0.0375, 0.0375); nearAll([closer.x0, closer.x1, closer.y0, closer.y1], [3.75, 96.25, 1.875, 48.125], 1e-9, 'one step closer');
  const back = stepped(closer, -0.0375, -0.0375); nearAll([back.x0, back.x1, back.y0, back.y1], [0, 100, 0, 50], 1e-9, 'one step back');
  const kept = stepped(r, 0.1, 0.1, [0.2, 0.5]); near(kept.x0 + 0.2 * (kept.x1 - kept.x0), 20, 1e-9, 'what is under the pointer stays');
  assert.deepEqual(boxed(r, size, { x0: 50, x1: 100, y0: 0, y1: 50 }), { x0: 25, x1: 50, y0: 0, y1: 25 });
  const out = boxed(r, size, { x0: 50, x1: 150, y0: 25, y1: 75 }, true); nearAll([out.x0, out.x1, out.y0, out.y1], [-50, 150, -25, 75], 1e-9, 'all of it in the box');
  assert.equal(edgeSpeed(-1, 5), 0); assert.equal(edgeSpeed(40, 5), 500); near(edgeSpeed(10, 5), 250, 1e-9, 'half way'); near(edgeSpeed(40, 0.5), 250, 1e-9, 'half the delay');
  let seen = r; const view2d = { get: () => seen, set: (x) => { seen = x; }, size: () => size };
  run({ doc: createDocument(), view2d }, 'view2d.scroll_right'); assert.equal(seen.x0, 20);
  run({ doc: createDocument(), view2d }, 'view2d.zoom', { deltax: 10, deltay: 5 }); assert.deepEqual(seen, { x0: 30, x1: 110, y0: 5, y1: 45 });
});

test('presets of the scene and the camera are kept, used, found again and removed', () => {
  const doc = createDocument();
  let saved = 0; const ctx = { doc, store: {}, saveStore: () => { saved++; } };
  run(ctx, 'render.preset_apply', { kind: 'render', name: '4K UHD' });
  assert.deepEqual([doc.render.width, doc.render.height, doc.fps], [3840, 2160, 24]); assert.equal(presetOfNow(ctx, 'render').name, '4K UHD');
  doc.render.width = 777; assert.equal(presetOfNow(ctx, 'render'), null);
  run(ctx, 'render.preset_add', { name: 'Mine' }); assert.deepEqual([ctx.store.scenePresets.render.Mine.width, saved], [777, 1]);
  doc.render.width = 10; run(ctx, 'render.preset_apply', { kind: 'render', name: 'Mine' }); assert.equal(doc.render.width, 777);
  run(ctx, 'render.preset_add', { remove_active: true }); assert.deepEqual(ctx.store.scenePresets.render, {});
  run(ctx, 'render.preset_apply', { kind: 'white', name: 'Halogen' }); assert.deepEqual(doc.render.whiteBalance, { use: true, temperature: 3200, tint: 10 });
  run(ctx, 'render.preset_apply', { kind: 'sampling', name: 'Final' }); assert.deepEqual([doc.render.samples, doc.render.denoising.quality], [1024, 'HIGH']);
});

test('the white balance of the view gives the colours of the reference', () => {
  const srgb = (c) => Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
  const seen = (w) => { const m = viewWhite({ use: true, ...w }); const c = [0.5, 0.3, 0.1]; return [0, 1, 2].map((r) => srgb(m[r * 3] * c[0] + m[r * 3 + 1] * c[1] + m[r * 3 + 2] * c[2])); };
  assert.equal(viewWhite({ use: false, temperature: 3200 }), null); assert.equal(viewWhite(undefined), null);
  nearAll(seen({ temperature: 6500, tint: 10 }), [188, 149, 89], 1, 'plain'); nearAll(seen({ temperature: 3200, tint: 10 }), [146, 158, 160], 1, 'halogen'); nearAll(seen({ temperature: 9000, tint: -20 }), [187, 151, 71], 1, 'shade');
});

test('two layered renders are merged by their samples and a kept one is denoised', async () => {
  const file = (value, samples, extra = {}) => exr(2, 1, Object.fromEntries(Object.entries({ 'ViewLayer.Combined.R': value, 'ViewLayer.Combined.G': value, 'ViewLayer.Combined.B': value, 'ViewLayer.Combined.A': 1, 'ViewLayer.Depth.Z': value * 10, ...extra }).map(([k, v]) => [k, { data: new Float32Array([v, 0, 0, 0, v, 0, 0, 0]), at: 0, full: true }])), { depth: '16', codec: 'ZIP', notes: { 'cycles.ViewLayer.samples': String(samples) } });
  const read = (bytes) => { const f = readExr(bytes).parts[0]; return { of: (n) => f.channels.find((c) => c.name === n).data[0], notes: f.attributes }; };
  const one = read(await mergeRenders(await file(1, 30), await file(3, 10)));
  near(one.of('ViewLayer.Combined.R'), 1.5, 1e-6, 'weighted by samples'); near(one.of('ViewLayer.Depth.Z'), 10, 1e-6, 'depth of the first'); assert.equal(one.notes['cycles.ViewLayer.samples'], '40');
  await assert.rejects(mergeRenders(await file(1, 1), await file(1, 1, { 'ViewLayer.Mist.Z': 1 })), /Only one of the files/);
  await assert.rejects(denoiseRender(await file(1, 1), () => null), /no denoising data/);
  const data = Object.fromEntries(['Albedo.R', 'Albedo.G', 'Albedo.B', 'Normal.X', 'Normal.Y', 'Normal.Z'].map((n) => [`ViewLayer.Denoising ${n}`, 0.5]));
  const clean = read(await denoiseRender(await file(1, 1, data), ({ color, albedo, normal, hdr }) => { assert.deepEqual([color.data[0], albedo.data[1], normal.data[2], hdr], [1, 0.5, 0.5, true]); return { data: new Float32Array(8).fill(0.25) }; }));
  near(clean.of('ViewLayer.Combined.G'), 0.25, 1e-6, 'the clean picture'); near(clean.of('ViewLayer.Depth.Z'), 10, 1e-6, 'the rest is kept');
});
