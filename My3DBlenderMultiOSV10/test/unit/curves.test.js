// Editing curves, surfaces, texts, lattices, metaballs, hair curves and point clouds, and the named values of a geometry.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { activeObject, addObject, createDocument, deserialize, evaluatedMesh, selectOnly, serialize, worldMatrix } from '../../src/core/doc.js';
import { allOps, canRun, getOp, run } from '../../src/core/ops.js';
import { runPython } from '../../src/core/python.js';
import { curveLength } from '../../src/core/gn/curves.js';
import { hairData, partOf, picked } from '../../src/core/haircurves.js';
import { hairMesh } from '../../src/core/hairmesh.js';
import { curvesBrush } from '../../src/core/hairsculpt.js';
import { latticePoints } from '../../src/core/latticedata.js';
import { resizeLattice } from '../../src/core/latticeops.js';
import { activeColor, getValue, listValues } from '../../src/core/namedvalues.js';
import { activePoint, editLines, selectedBox, valueMover } from '../../src/core/pointedit.js';
import { sheetSet, sheetTable } from '../../src/core/sheetops.js';
import { layoutText } from '../../src/core/text3d.js';
import * as data from './curves.data.js';
import { playCurve, playHair, playLattice, playMeta, playPatch, playText } from './curves.replay.js';

const near = (a, b, e = 1e-6, text = '') => (Array.isArray(b) ? b.forEach((x, i) => near(a[i], x, e, `${text}[${i}]`)) : assert.ok(Math.abs(a - b) <= e, `${text} ${a} is not ${b}`));
const scene = () => ({ doc: createDocument() });
const editing = (ctx) => { ctx.doc.mode = 'EDIT'; return activeObject(ctx.doc); };
/** Plays the recorded edits of one kind, and fails on the first that comes out another way. */
const replay = (list, play) => { for (const c of list) assert.deepEqual(play(structuredClone(c)), [], `${c.op ?? JSON.stringify(c.ops)} ${JSON.stringify(c.p ?? '')}`); };

describe('edits against reference results', () => {
  const groups = { 'selection on curves': /^select|^de_select/, 'handles, types and closing': /handle|spline_type|normals|cyclic|switch/, 'adding, cutting and removing': /delete|dissolve|duplicate|extrude|split|separate|subdivide|segment|vertex_add|hide|reveal/, 'radius, tilt, weight, smoothing and shading': /radius|tilt|weight|smooth|flat/ };
  for (const [name, has] of Object.entries(groups)) test(`curves: ${name}`, () => { const list = data.curve.filter((c) => has.test(c.op)); assert.ok(list.length > 5); replay(list, playCurve); });
  test('hair curves and point clouds', () => { assert.ok(data.hair.length > 80); replay(data.hair, playHair); });
  test('lattices', () => replay(data.lattice, playLattice));
  test('surfaces', () => { assert.ok(data.patch.length > 100); replay(data.patch, playPatch); });
  test('metaballs, hidden ones with them', () => { assert.ok(data.meta.length > 30); replay(data.meta, playMeta); });
  test('typing, moving and styling in a text', () => { assert.ok(data.text.length > 150); replay(data.text, playText); });
});

describe('operators', () => {
  test('every operator of the area is there, with both names and an icon', () => {
    const want = fs.readFileSync(new URL('./curves.names.txt', import.meta.url), 'utf8').trim().split(/\s+/); assert.equal(want.length, 140);
    for (const id of want) { const op = getOp(id); assert.ok(op, id); assert.ok(op.en && op.ko, id); assert.ok(op.icon, `${id} icon`); }
    assert.equal(new Set(allOps().map((o) => o.id)).size, allOps().length);
  });
  test('an edit of a curve can be done on every selected point and leaves the rest alone', () => {
    const ctx = scene(); run(ctx, 'object.curve_add', { kind: 'BEZIER' }); const o = editing(ctx); const was = structuredClone(o.data.splines[0].points);
    run(ctx, 'curve.select_all', { action: 'DESELECT' }); run(ctx, 'curve.de_select_first'); assert.ok(canRun(ctx, 'curve.extrude')); run(ctx, 'curve.extrude_move', { offset: [0, 0, 1] }); const p = activeObject(ctx.doc).data.splines[0].points;
    assert.equal(p.length, was.length + 1); near(p[0], [was[0][0], was[0][1], was[0][2] + 1]); near(p.slice(1).flat(), was.flat());
  });
  test('NURBS surfaces start from the control points of the reference', () => {
    const size = { curve: [4, 1], circle: [8, 1], surface: [4, 4], cylinder: [8, 2], sphere: [8, 5], torus: [8, 8] };
    for (const [id, [u, v]] of Object.entries(size)) { const ctx = scene(); run(ctx, `surface.primitive_nurbs_surface_${id}_add`, {}); const d = activeObject(ctx.doc).data; assert.deepEqual([d.pointsU, d.pointsV], [u, v], id); assert.equal(d.points.length, u * v, id); }
    const ctx = scene(); run(ctx, 'surface.primitive_nurbs_surface_sphere_add', { radius: 2 }); const mesh = evaluatedMesh(ctx.doc, activeObject(ctx.doc)); for (const q of mesh.verts) near(Math.hypot(...q), 2, 0.02);
  });
  test('a surface grows a row when it is extruded, and spins into a closed one', () => {
    const ctx = scene(); run(ctx, 'surface.primitive_nurbs_surface_curve_add', {}); editing(ctx); run(ctx, 'curve.select_all', { action: 'SELECT' }); run(ctx, 'curve.extrude'); const d = activeObject(ctx.doc).data; assert.deepEqual([d.pointsU, d.pointsV], [4, 2]);
    const other = scene(); run(other, 'surface.primitive_nurbs_surface_curve_add', { location: [0, 3, 0] }); editing(other); run(other, 'curve.select_all', { action: 'SELECT' }); run(other, 'curve.spin', { center: [0, 0, 0], axis: [1, 0, 0] }); const s = activeObject(other.doc).data; assert.equal(s.pointsV, 8); assert.ok(s.cyclicV);
  });
  test('a drawn line becomes a Bézier curve that stays within the error', () => {
    const ctx = scene(); run(ctx, 'object.curve_add', { kind: 'BEZIER' }); editing(ctx); run(ctx, 'curve.select_all', { action: 'SELECT' }); run(ctx, 'curve.delete', { type: 'VERT' });
    const stroke = Array.from({ length: 60 }, (_, i) => ({ location: [i / 10, Math.sin(i / 10), 0], pressure: 1 })); run(ctx, 'curve.draw', { stroke, error_threshold: 0.02, use_cyclic: false });
    const s = activeObject(ctx.doc).data.splines[0]; assert.equal(s.kind, 'BEZIER'); assert.ok(s.points.length < 12 && s.points.length > 2, `${s.points.length}`); near(s.points[0].slice(0, 3), [0, 0, 0], 1e-3); near(s.points.at(-1).slice(0, 3), [5.9, Math.sin(5.9), 0], 1e-3);
    const mesh = evaluatedMesh(ctx.doc, activeObject(ctx.doc)); for (const q of mesh.verts) assert.ok(Math.abs(q[1] - Math.sin(q[0])) < 0.03, `${q}`);
  });
  test('the pen adds, closes and takes away points', () => {
    const ctx = scene(); run(ctx, 'object.curve_add', { kind: 'BEZIER' }); editing(ctx); run(ctx, 'curve.select_all', { action: 'SELECT' }); run(ctx, 'curve.delete', { type: 'VERT' }); const at = (location, more) => run(ctx, 'curve.pen', { location, extrude_point: true, select_point: true, close_spline: true, close_spline_method: 'ON_CLICK', reach: 0.1, ...more });
    at([0, 0, 0]); at([2, 0, 0], { offset: [0.5, 0, 0] }); at([2, 2, 0]); const s = () => activeObject(ctx.doc).data.splines[0]; assert.equal(s().points.length, 3); near(s().handles[1], [[1.5, 0, 0], [2.5, 0, 0]]); at([0, 0, 0]); assert.ok(s().cyclic);
    at([2, 0, 0], { extrude_point: false, select_point: false, delete_point: true }); assert.equal(s().points.length, 2);
  });
  test('objects of points are joined, applied and centred', () => {
    const ctx = scene(); run(ctx, 'object.curve_add', { kind: 'BEZIER' }); const a = activeObject(ctx.doc); run(ctx, 'object.curve_add', { kind: 'PATH' }); const b = activeObject(ctx.doc); b.location = [3, 0, 0]; const first = b.data.splines[0].points[0][0] + 3; Object.assign(ctx.doc, { selected: [a.id, b.id], activeId: a.id }); run(ctx, 'object.join');
    const o = activeObject(ctx.doc); assert.equal(o.data.splines.length, 2); near(o.data.splines[1].points[0][0], first); o.scale = [2, 2, 2]; run(ctx, 'object.transform_apply', {}); const q = activeObject(ctx.doc); near(q.data.splines[1].points[0][0], first * 2); near(q.scale, [1, 1, 1]);
  });
});

describe('texts', () => {
  test('the lines keep their distance when letters get looks of their own', () => {
    const ctx = scene(); run(ctx, 'object.text_add', {}); editing(ctx); run(ctx, 'font.text_insert', { text: '\nab' }); const second = () => layoutText(activeObject(ctx.doc).data).chars.at(-1).y; const was = second(); assert.ok(was < -1);
    run(ctx, 'font.select_all'); run(ctx, 'font.style_toggle', { style: 'UNDERLINE' }); near(second(), was, 1e-4); run(ctx, 'font.textbox_add'); near(second(), was, 1e-4);
  });
  test('copied letters keep their looks, and a character can be given by its number', () => {
    const ctx = scene(); run(ctx, 'object.text_add', {}); editing(ctx); run(ctx, 'font.select_all'); run(ctx, 'font.style_set', { style: 'BOLD' }); run(ctx, 'font.text_copy'); run(ctx, 'font.move', { type: 'TEXT_END' }); run(ctx, 'font.text_insert_unicode', { code: 'U+41' }); run(ctx, 'font.text_paste'); const d = activeObject(ctx.doc).data;
    assert.equal(d.body, 'TextAText'); assert.ok(d.chars[0].b && d.chars[5].b); assert.throws(() => run(ctx, 'font.text_insert_unicode', { code: 'zz' }));
  });
});

describe('lattices and metaballs', () => {
  test('a lattice takes another size over the same box and keeps its bend', () => {
    const ctx = scene(); run(ctx, 'object.lattice_add', {}); const d = activeObject(ctx.doc).data; d.points[7] = [1.5, 0.5, 0.5]; resizeLattice(d, [3, 2, 2]); assert.deepEqual(d.res, [3, 2, 2]); assert.equal(d.points.length, 12); near(d.points[11], [1.5, 0.5, 0.5]); near(d.points[10], [0.5, 0.5, 0.5]); near(d.rest[10], [0, 0.5, 0.5]);
  });
  test('the points within follow the shell when only the outside counts, and a group holds points back', () => {
    const rest = []; for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) rest.push([i, j, k]); const points = rest.map((p) => [...p]); points[13] = [9, 9, 9]; points[14] = [5, 1, 1];
    near(latticePoints({ res: [3, 3, 3], rest, points, outside: true })[13], [(2.5 + 1 + 1) / 3, 1, 1]); near(latticePoints({ res: [3, 3, 3], rest, points })[13], [9, 9, 9]); near(latticePoints({ res: [3, 3, 3], rest, points, vertexGroup: 'G', vgroups: [{ name: 'G', w: { 14: 0.25 } }] })[14], [2.75, 1, 1]);
  });
  test('elements of every kind are added while editing, and hidden ones are not drawn', () => {
    const ctx = scene(); run(ctx, 'object.metaball_add', { type: 'BALL' }); const o = editing(ctx); o.data.elements[0].sel = 1; ctx.doc.cursor = [3, 0, 0]; run(ctx, 'object.metaball_add', { type: 'CUBE' }); const d = () => activeObject(ctx.doc).data; assert.deepEqual(d().elements.map((e) => e.kind ?? 'BALL'), ['BALL', 'CUBE']); const all = evaluatedMesh(ctx.doc, activeObject(ctx.doc)).verts.length;
    run(ctx, 'mball.hide_metaelems', {}); assert.ok(d().elements[1].hide); assert.ok(evaluatedMesh(ctx.doc, activeObject(ctx.doc)).verts.length < all); run(ctx, 'mball.reveal_metaelems', {}); assert.equal(evaluatedMesh(ctx.doc, activeObject(ctx.doc)).verts.length, all);
  });
});

/** A ball with hair curves that grow on it. */
function furry(ctx) {
  run(ctx, 'mesh.primitive_uv_sphere_add', { radius: 1 }); const host = activeObject(ctx.doc); const hair = addObject(ctx.doc, { type: 'CURVES', name: 'Hair', data: hairData([]) }); Object.assign(ctx.doc, { selected: [hair.id, host.id], activeId: host.id }); run(ctx, 'curves.surface_set'); selectOnly(ctx.doc, hair); run(ctx, 'curves.sculptmode_toggle'); return { host, hair };
}
const brush = (ctx, tool, stroke, set = {}, more = {}) => { Object.assign(curvesBrush(ctx.doc, tool), set); run(ctx, 'sculpt_curves.brush_stroke', { tool, stroke, ...more }); };
const mean = (o, at) => { const part = partOf(o); const p = part.attrs.get('position').data; const n = part.start.length - 1; const out = [0, 0, 0]; for (let c = 0; c < n; c++) { const i = at === 'tip' ? part.start[c + 1] - 1 : part.start[c]; for (let k = 0; k < 3; k++) out[k] += p[i * 3 + k] / n; } return out; };

describe('hair curves', () => {
  test('the brushes add, comb, lengthen, hook and cut strands on the surface', () => {
    const ctx = scene(); furry(ctx); const o = () => activeObject(ctx.doc); assert.equal(ctx.doc.mode, 'SCULPT_CURVES'); brush(ctx, 'ADD', [[0, 0, 1]], { count: 40 }); const n = o().data.sizes.length; assert.ok(n > 25, `${n}`);
    const part = partOf(o()); const p = part.attrs.get('position').data; for (let c = 0; c < n; c++) { const r = part.start[c] * 3; near(Math.hypot(p[r], p[r + 1], p[r + 2]), 1, 0.02); near(curveLength(part, c), 0.3, 0.01); }
    const length = () => { const q = partOf(o()); let s = 0; for (let c = 0; c < q.start.length - 1; c++) s += curveLength(q, c) / (q.start.length - 1); return s; }; const roots = mean(o(), 'root'); const tips = mean(o(), 'tip');
    const line = (a, b) => Array.from({ length: 6 }, (_, i) => a.map((x, k) => x + ((b[k] - x) * i) / 5)); brush(ctx, 'COMB', line([-0.4, 0, 1.3], [0.4, 0, 1.3])); assert.ok(mean(o(), 'tip')[0] > tips[0] + 0.02); near(mean(o(), 'root'), roots, 1e-6); near(length(), 0.3, 0.01);
    brush(ctx, 'GROW_SHRINK', line([0, 0, 1.2], [0.2, 0, 1.2])); assert.ok(length() > 0.31); const before = o().data.sizes.length; brush(ctx, 'DELETE', [[0, 0, 1.1]], {}, { radius: 0.15 }); assert.ok(o().data.sizes.length < before);
  });
  test('strands stay where they grew when the surface moves, and turn into particles and back', () => {
    const ctx = scene(); const { host } = furry(ctx); brush(ctx, 'ADD', [[0, 0, 1]], { count: 20 }); const o = () => activeObject(ctx.doc); const roots = mean(o(), 'root'); const h = ctx.doc.objects.find((x) => x.id === host.id); h.data.verts = h.data.verts.map(([x, y, z]) => [x, y, z + 0.5]); ctx.doc.mode = 'OBJECT'; run(ctx, 'curves.snap_curves_to_surface', { attach_mode: 'DEFORM' }); near(mean(o(), 'root'), [roots[0], roots[1], roots[2] + 0.5], 1e-3);
    const n = o().data.sizes.length; run(ctx, 'curves.convert_to_particle_system'); const mesh = ctx.doc.objects.find((x) => x.id === host.id); assert.equal(mesh.particles[0].hair.strands.length, n); selectOnly(ctx.doc, mesh); run(ctx, 'curves.convert_from_particle_system'); assert.equal(activeObject(ctx.doc).type, 'CURVES'); assert.equal(activeObject(ctx.doc).data.sizes.length, n);
  });
  test('the drawn strands are kept until something changes them', () => {
    const o = { type: 'CURVES', materials: [], data: hairData([{ points: [[0, 0, 0], [0, 0, 1]] }, { points: [[1, 0, 0], [1, 0, 1], [1, 0, 2]] }]) }; const a = hairMesh(o); const b = hairMesh(o); assert.equal(a.verts, b.verts); assert.ok(b._parts && b._strands); o.data.attributes.position = { ...o.data.attributes.position, values: o.data.attributes.position.values.map((p) => p.map((x) => x + 1)) }; assert.notEqual(hairMesh(o).verts, a.verts);
  });
  test('hair and point clouds go through a saved file', () => {
    const ctx = scene(); furry(ctx); brush(ctx, 'ADD', [[0, 0, 1]], { count: 10 }); run(ctx, 'geometry.attribute_add', { name: 'heat', domain: 'CURVE', data_type: 'FLOAT' }); const was = activeObject(ctx.doc).data; const back = deserialize(serialize(ctx.doc)); assert.deepEqual(JSON.parse(JSON.stringify(activeObject(back).data)), JSON.parse(JSON.stringify(was))); assert.equal(back.curvesSculpt.tool, ctx.doc.curvesSculpt.tool);
  });
  test('a Bézier curve shows no straight lines between its points; the others do', () => {
    const ctx = scene(); run(ctx, 'object.curve_add', { kind: 'BEZIER' }); assert.equal(editLines(activeObject(ctx.doc)).line.length, 0); const path = scene(); run(path, 'object.curve_add', { kind: 'PATH' }); const l = editLines(activeObject(path.doc)); assert.ok(l.line.length + l.chosen.length > 0);
  });
});

describe('values under the pointer', () => {
  test('radius and tilt follow a factor, and come back when that is cancelled', () => {
    const ctx = scene(); run(ctx, 'object.curve_add', { kind: 'BEZIER' }); const o = editing(ctx); run(ctx, 'curve.select_all', { action: 'DESELECT' }); run(ctx, 'curve.de_select_first'); const r = valueMover(o, 'radius'); assert.equal(r.count, 1); assert.equal(r.first, 1); r.apply((x) => x * 3); assert.equal(o.data.splines[0].radius[0], 3); assert.equal(o.data.splines[0].radius[1], 1); r.cancel(); assert.ok(!o.data.splines[0].radius || o.data.splines[0].radius.every((x) => x === 1));
    const { spline, point } = activePoint(o); assert.deepEqual([spline, point], [0, 0]); const box = selectedBox(o); assert.ok(box.min[0] <= o.data.splines[0].points[0][0] && box.max[0] < o.data.splines[0].points.at(-1)[0]);
  });
});

describe('named values', () => {
  test('attributes are added, converted, renamed and removed', () => {
    const ctx = scene(); run(ctx, 'mesh.primitive_cube_add', { size: 2 }); const o = () => activeObject(ctx.doc); run(ctx, 'geometry.attribute_add', { name: 'heat', domain: 'FACE', data_type: 'FLOAT' }); assert.equal(getValue(o(), 'heat').values.length, 6); o().data.attributes.heat.values = [6, 0, 0, 0, 0, 0];
    run(ctx, 'geometry.attribute_convert', { domain: 'POINT', data_type: 'FLOAT' }); const v = getValue(o(), 'heat').values; assert.equal(v.length, 8); near(v.reduce((a, b) => a + b, 0), 8); run(ctx, 'geometry.attribute_rename', { name: 'heat', to: 'cold' }); assert.deepEqual(listValues(o()).map((a) => a.name), ['cold']);
    run(ctx, 'geometry.attribute_convert', { mode: 'VERTEX_GROUP' }); assert.equal(o().data.vgroups.at(-1).name, 'cold'); assert.equal(listValues(o()).length, 0); assert.ok(!canRun(ctx, 'geometry.attribute_remove'));
  });
  test('colors live on vertices or corners, and one of them is rendered', () => {
    const ctx = scene(); run(ctx, 'mesh.primitive_cube_add', { size: 2 }); const o = () => activeObject(ctx.doc); run(ctx, 'geometry.color_attribute_add', { name: 'A', color: [1, 0, 0, 1] }); run(ctx, 'geometry.color_attribute_add', { name: 'B', domain: 'CORNER', data_type: 'BYTE_COLOR', color: [0, 1, 0, 1] }); assert.equal(activeColor(o()).name, 'B'); assert.equal(getValue(o(), 'B').values.length, 24); near(getValue(o(), 'A').values[0].slice(0, 3), [1, 0, 0], 1e-3);
    run(ctx, 'geometry.color_attribute_render_set', { name: 'A' }); run(ctx, 'geometry.color_attribute_convert', { domain: 'POINT', data_type: 'FLOAT_COLOR' }); const b = getValue(o(), 'B'); assert.equal(b.domain, 'POINT'); near(b.values[3].slice(0, 3), [0, 1, 0], 1e-3); assert.equal(o().data.renderColor, 'A'); run(ctx, 'geometry.color_attribute_duplicate'); assert.equal(listValues(o()).length, 3);
  });
  test('the spreadsheet has a column for each value of a domain', () => {
    const ctx = scene(); run(ctx, 'mesh.primitive_cube_add', { size: 2 }); run(ctx, 'geometry.attribute_add', { name: 'heat', domain: 'FACE', data_type: 'FLOAT_VECTOR' }); const set = sheetSet(ctx.doc, activeObject(ctx.doc)); assert.deepEqual(['POINT', 'EDGE', 'FACE', 'CORNER'].map((d) => sheetTable(ctx.doc, set, 'mesh', d).rows), [8, 12, 6, 24]); const c = sheetTable(ctx.doc, set, 'mesh', 'FACE').columns.find((x) => x.name === 'heat'); assert.equal(c.width, 3); assert.deepEqual(c.at(5), [0, 0, 0]);
    const hair = addObject(ctx.doc, { type: 'CURVES', name: 'H', data: hairData([{ points: [[0, 0, 0], [0, 0, 1]] }, { points: [[1, 0, 0], [1, 0, 1], [1, 0, 2]] }]) }); const h = sheetSet(ctx.doc, hair); assert.deepEqual(['POINT', 'CURVE'].map((d) => sheetTable(ctx.doc, h, 'curves', d).rows), [5, 2]); assert.deepEqual(sheetTable(ctx.doc, h, 'curves', 'POINT').columns[0].at(4), [1, 0, 2]);
  });
  test('scripts reach the points, the handles and the values', () => {
    const ctx = scene(); run(ctx, 'object.curve_add', { kind: 'BEZIER' }); const script = ['import bpy', 'c = bpy.context.object.data', 's = c.splines[0]', 's.bezier_points[0].co = (5, 6, 7)', 's.bezier_points[0].radius = 2.5', 'print(len(s.bezier_points), s.type)', 'bpy.ops.object.curves_random_add()', 'h = bpy.context.object.data', 'h.attributes["radius"].data[0].value = 0.5', 'print(len(h.curves), len(h.points), h.curves[0].points_length)'].join('\n');
    const text = JSON.stringify(runPython(ctx, script)); assert.ok(text.includes('500 4000 8'), text.slice(0, 400)); const curve = ctx.doc.objects[0].data.splines[0]; near(curve.points[0].slice(0, 3), [5, 6, 7]); assert.equal(curve.radius[0], 2.5); assert.equal(activeObject(ctx.doc).data.attributes.radius.values[0], 0.5);
  });
});

test('hair moves with its object in the world', () => {
  const ctx = scene(); const o = addObject(ctx.doc, { type: 'CURVES', name: 'H', location: [1, 2, 3], data: hairData([{ points: [[0, 0, 0], [0, 0, 1]] }]) }); selectOnly(ctx.doc, o); ctx.doc.mode = 'EDIT'; run(ctx, 'curves.select_all', { action: 'SELECT' }); assert.equal([...picked(partOf(o))].join(''), '11'); run(ctx, 'curves.duplicate_move', { offset: [0, 1, 0] }); const d = activeObject(ctx.doc).data; assert.deepEqual(d.sizes, [2, 2]); near(d.attributes.position.values[2], [0, 1, 0]); near([...worldMatrix(ctx.doc, activeObject(ctx.doc)).elements].slice(12, 15), [1, 2, 3]);
});
