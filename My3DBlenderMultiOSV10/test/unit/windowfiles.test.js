// Files read and written with settings, the list of workspaces, the cuts of a screen, and the window's small helpers.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { evalDriver } from '../../src/core/anim.js';
import { axesOf, boxPlanes, followView, quadOptions, sharedBox } from '../../src/core/quadsync.js';
import { parseXML } from '../../src/core/svg.js';
import { cutAt, leaves, plainScreen, quadAbove, quadBack, quadOf } from '../../src/core/areas.js';
import { createDefaultScene, deserialize } from '../../src/core/doc.js';
import { nextFileName } from '../../src/core/filenames.js';
import { drawingOf, exportFrames, outlineOf, readDrawing, writePDF, writeSVG } from '../../src/core/gpexport.js';
import { History } from '../../src/core/history.js';
import { materialFiles, readMTL, readOBJ, readPLY, settledAxes, writeOBJ, writePLY, writeSTL } from '../../src/core/ioopts.js';
import { importSTL } from '../../src/core/io.js';
import { createMesh } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';
import '../../src/core/windowops.js';
import { redrawTimes } from '../../src/core/redrawtimer.js';
import { createWorkspaces } from '../../src/ui/workspaces.js';

const context = () => { const doc = createDefaultScene(); const history = new History(32); history.reset(doc); const ctx = { doc, history, lastOp: null }; ctx.undo = () => { const s = history.undo(); if (s != null) ctx.doc = deserialize(s); }; return ctx; };
const near = (a, b, eps, what) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= eps, `${what ?? ''}${i}: ${x} / ${b[i]}`));

// A cube turned, stretched and mirrored, and what the reference writes of it.
const BOX = { name: 'Box one', matrix: [0.9751703143119812, 0.09784339368343353, -0.19866932928562164, 0, -0.03695701062679291, 0.9564250707626343, 0.2896294891834259, 0, 0.21835066378116608, -0.2750958502292633, 0.936293363571167, 0, 1, 2, 3, 1],
  verts: [[-1, -2, 0.5], [-1, -2, -0.5], [-1, 2, 0.5], [-1, 2, -0.5], [1, -2, 0.5], [1, -2, -0.5], [1, 2, 0.5], [1, 2, -0.5]], faces: [[0, 1, 3, 2], [2, 3, 7, 6], [6, 7, 5, 4], [4, 5, 1, 0], [2, 6, 4, 0], [7, 3, 1, 5]] };
const CUBE = BOX.verts.map((v) => v.map(Math.sign));
const VERTS = [[0.207919, 3.087557, 0.148242], [-0.010432, 2.151264, -0.126854], [0.060091, 4.246075, -3.677459], [-0.15826, 3.309782, -3.952555], [2.15826, 2.690218, -0.047445], [1.939909, 1.753925, -0.322541], [2.010432, 3.848736, -3.873146], [1.792081, 2.912443, -4.148242]];
const box = () => ({ name: BOX.name, matrix: BOX.matrix, mesh: createMesh(BOX.verts, BOX.faces), materials: [{ name: 'Red mat', baseColor: [0.8, 0.1, 0.2], roughness: 0.3, metallic: 0.25 }] });
const rows = (text, kind) => text.split('\n').filter((l) => l.startsWith(`${kind} `)).map((l) => l.trim().split(/\s+/).slice(1));
const firsts = (text) => rows(text, 'f').map((f) => f.map((x) => Number(x.split('/')[0])));

describe('files with settings', () => {
  test('OBJ: places, faces turned round when mirrored, normals and materials as the reference writes them', () => {
    const { obj, mtl } = writeOBJ([box()], { name: 'a0' });
    near(rows(obj, 'v').flat().map(Number), VERTS.flat(), 1.5e-6);
    assert.deepEqual(firsts(obj), [[1, 2, 4, 3], [3, 4, 8, 7], [7, 8, 6, 5], [5, 6, 2, 1], [3, 7, 5, 1], [8, 4, 2, 6]]);
    const normals = rows(obj, 'vn').map((n) => n.join(' ')).sort();
    assert.deepEqual(normals, ['0.9752 -0.1987 -0.0978', '0.0370 -0.2896 0.9564', '-0.9752 0.1987 0.0978', '-0.0370 0.2896 -0.9564', '-0.2184 -0.9363 -0.2751', '0.2184 0.9363 0.2751'].sort());
    assert.match(obj, /^mtllib a0\.mtl$/m); assert.match(obj, /^o Box_one$/m); assert.match(obj, /^usemtl Red_mat$/m);
    const grouped = writeOBJ([{ ...box(), dataName: 'Cube' }, { name: 'Two', dataName: 'Tri', mesh: createMesh([[5, 0, 0], [6, 0, 0], [5, 1, 0]], [[0, 1, 2]]), materials: [] }], { export_object_groups: true, export_material_groups: true });
    assert.deepEqual(grouped.obj.split('\n').filter((l) => /^[go] /.test(l)), ['g Box_one_Cube', 'g Box_one_Red_mat', 'g Two_Tri']);
    for (const line of ['newmtl Red_mat', 'Ns 490.000000', 'Ka 0.250000 0.250000 0.250000', 'Kd 0.800000 0.100000 0.200000', 'Ni 1.500000', 'illum 3']) assert.ok(mtl.includes(line), line);
  });
  test('cut into triangles: where the reference cuts, the second halves after all the first', () => {
    const { obj } = writeOBJ([{ name: 'b', mesh: createMesh(BOX.verts, BOX.faces) }], { export_triangulated_mesh: true });
    assert.deepEqual(firsts(obj).map((f) => f.map((i) => i - 1)), [[1, 2, 0], [3, 6, 2], [7, 4, 6], [5, 0, 4], [6, 0, 2], [3, 5, 7], [1, 3, 2], [3, 7, 6], [7, 5, 4], [5, 1, 0], [6, 4, 0], [3, 1, 5]]);
    const flat = writeOBJ([{ name: 'k', mesh: createMesh([[0, 0, 0], [2, -1, 0], [4, 0, 0], [2, 1, 0]], [[0, 1, 2, 3]]) }], { export_triangulated_mesh: true });
    assert.deepEqual(firsts(flat.obj), [[2, 4, 1], [2, 3, 4]]);
  });
  test('an OBJ read again is the mesh it was; split by object or in one; clamped to a size', () => {
    const { obj, mtl } = writeOBJ([box(), { name: 'Two', mesh: createMesh([[5, 0, 0], [6, 0, 0], [5, 1, 0]], [[0, 1, 2]]) }], { name: 'a0' });
    assert.deepEqual(materialFiles(obj), ['a0.mtl']);
    const materials = new Map(readMTL(mtl));
    near(materials.get('Red_mat').baseColor, [0.8, 0.1, 0.2], 1e-6);
    const two = readOBJ(obj, { materials, name: 'f' });
    assert.deepEqual(two.map((x) => [x.name, x.mesh.verts.length, x.mesh.faces.length]), [['Box_one', 8, 6], ['Two', 3, 1]]);
    assert.equal(readOBJ(obj, { name: 'f', use_split_objects: false })[0].mesh.verts.length, 11);
    const small = readOBJ(obj, { name: 'f', use_split_objects: false, clamp_size: 1 })[0];
    const scale = Math.hypot(...small.matrix.elements.slice(0, 3));
    assert.ok(scale < 1 && scale > 0.05, String(scale));
  });
  test('STL: binary and text say the same; axes and size', () => {
    const cube = { name: 'c', mesh: createMesh(CUBE, BOX.faces) };
    const bytes = writeSTL([cube], { global_scale: 2 });
    assert.equal(bytes.length, 84 + 12 * 50);
    const top = (list) => Math.max(...list.map((v) => v[2]));
    assert.equal(top(importSTL(bytes)[0].mesh.verts), 2);
    const text = new TextDecoder().decode(writeSTL([cube], { ascii_format: true, global_scale: 2 }));
    assert.equal(text.match(/facet normal/g).length, 12);
    assert.equal(importSTL(new TextEncoder().encode(text))[0].mesh.verts.length, 8);
    assert.deepEqual(settledAxes('Y', 'NEGATIVE_Y'), ['Y', 'Z']);
  });
  test('PLY keeps colours and values of vertices, as text and as bytes', () => {
    const mesh = createMesh([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 2]], { colors: [[1, 0, 0], [0, 0.5, 0], [0, 0, 0.25]] });
    for (const ascii_format of [false, true]) {
      const back = readPLY(writePLY([{ name: 'p', mesh }], { ascii_format, export_colors: 'SRGB', export_uv: false }));
      assert.deepEqual(back.mesh.faces, [[0, 1, 2]]);
      back.mesh.colors.forEach((c, i) => near(c, mesh.colors[i], 0.005));
    }
  });
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><g id="one"><path d="M10 10 H60 V40 Z" fill="#ff0000"/><path d="M80 20 C100 0 140 60 160 30" fill="none" stroke="#0080ff" stroke-width="3"/></g><circle cx="50" cy="70" r="20" fill="#00ff00" stroke="#000000" stroke-width="2"/></svg>';
describe('drawings as files', () => {
  test('SVG into a drawing: places, widths and layers of the reference', () => {
    const { data, materials } = drawingOf(readDrawing(SVG, { resolution: 10 }), { scale: 10 });
    assert.deepEqual(data.layers.map((l) => [l.name, l.strokes.length]), [['one', 2], ['Layer_002', 1]]);
    const [[a, b], [c]] = data.layers.map((l) => l.strokes);
    near(a.points.flat(), [-0.199760, 0, 0.106495, -0.067469, 0, 0.106495, -0.067469, 0, 0.0271198], 1e-6, 'a ');
    near([b.points[0][0], b.points[0][2], b.points.at(-1)[0], b.points.at(-1)[2]], [-0.0146, 0.0800, 0.1971, 0.0536], 6e-5, 'b ');
    near([c.points[0][0], c.points[0][2], c.points[10][0], c.points[10][2]], [-0.0410, -0.0523, -0.0939, -0.1052], 6e-5, 'c ');
    near([a, b, c].map((s) => s.width / 200), [0.00132292, 0.00396875, 0.00264583], 1e-7);
    assert.deepEqual([a.cyclic, b.cyclic, c.cyclic, b.points.length, c.points.length], [true, false, true, 11, 40]);
    assert.deepEqual(materials.map((m) => [m.name, m.gp.showStroke, m.gp.showFill]), [['Fill', false, true], ['Stroke', true, false], ['Both', true, true]]);
    assert.deepEqual([a, b, c].map((s) => s.material), [0, 1, 2]);
    assert.deepEqual([a.fillTint, a.colors, b.fillTint, c.fillTint, c.colors[0]], [[1, 0, 0, 1], undefined, undefined, [0, 1, 0, 1], [0, 0, 0, 1]]);
    near(b.colors[0], [0, 0.2158606, 1, 1], 1e-6);
    const thin = drawingOf(readDrawing('<svg><path d="M0 0H9V9" stroke="#123456" stroke-opacity="0.5" fill="red" fill-opacity="0.25"/></svg>')).data.layers[0].strokes[0];
    assert.deepEqual([thin.strength, thin.fillOpacity], [[0.5, 0.5, 0.5], 0.25]);
  });
  test('a picture box laid into a size in millimetres, stretched only when the file asks for it', () => {
    const size = (more) => { const [s] = readDrawing(`<svg width="100mm" height="80mm" viewBox="0 0 200 100" ${more}><rect width="50" height="30"/></svg>`); const [x, y] = [0, 1].map((k) => s.points.map((p) => p[k])); return [Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)]; };
    near(size(''), [25, 15], 1e-9);
    near(size('preserveAspectRatio="none"'), [25, 24], 1e-9);
  });
  const page = [{ name: 'A & B', layers: [{ name: 'L', shapes: [{ kind: 'fill', points: [[0, 0], [10, 0], [10, 10]], closed: true, color: [1, 0, 0], alpha: 0.5 }, { kind: 'line', points: [[0, 0], [100, 0]], radii: [2, 2], closed: false, color: [0, 0, 0], alpha: 1 }] }] }];
  test('SVG out: fills, lines with their width as outlines or as strokes, names made safe, and read back', () => {
    const text = writeSVG(page, { width: 200, height: 100 });
    assert.match(text, /<g id="A &amp; B">/);
    assert.match(text, /<polygon fill="#ff0000" fill-opacity="0.5" stroke="none" points="0,0 10,0 10,10"\/>/);
    assert.match(writeSVG(page, { width: 200, height: 100, use_uniform_width: true, clip: true }), /stroke-width="4"[^>]*points="0,0 100,0"/);
    const ys = outlineOf([[0, 0], [100, 0]], [2, 2]).map((p) => p[1]);
    near([Math.min(...ys), Math.max(...ys)], [-2, 2], 1e-9);
    // Read by the XML parser: a tree that closes, its page as large as the picture, and the shapes where they were.
    const svg = parseXML(text); const root = svg.tag === 'svg' ? svg : svg.children.find((x) => x.tag === 'svg');
    assert.deepEqual([root.attrs.width, root.attrs.height, root.attrs.viewBox], ['200px', '100px', '0 0 200 100']);
    const [fill, line] = readDrawing(text);
    const wide = (s) => [0, 1].map((k) => Math.max(...s.points.map((p) => p[k])) - Math.min(...s.points.map((p) => p[k])));
    near([...wide(fill), ...wide(line)], [10, 10, 103.7, 4].map((x) => x * 25.4 / 96), 0.08);
    near([...fill.fill, fill.fillAlpha, ...line.fill], [1, 0, 0, 0.5, 0, 0, 0], 1e-6);
  });
  test('PDF out: a page for each frame, its table of places right', () => {
    const text = new TextDecoder('latin1').decode(writePDF([page, page], { width: 200, height: 100 }));
    assert.match(text, /\/Count 2 /);
    assert.equal(text.match(/\/MediaBox \[0 0 200 100\]/g).length, 2);
    const start = Number(/startxref\n(\d+)/.exec(text)[1]);
    assert.equal(text.slice(start, start + 4), 'xref');
    // Every stream is as long as it says, and what it draws starts on the page, y counted from below.
    const streams = [...text.matchAll(/\/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)];
    assert.deepEqual(streams.map((m) => m[2].length), streams.map((m) => Number(m[1])));
    assert.match(streams[0][2], /1 0 0 rg 0 100 m 10 100 l 10 90 l h f\*/);
    for (const [, x, y] of streams[0][2].matchAll(/(-?[\d.]+) (-?[\d.]+) [ml]/g)) assert.ok(x >= -2.01 && x <= 102.01 && y >= 89.9 && y <= 102.01, `${x} ${y}`);
    [...text.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => assert.ok(text.startsWith(`${i + 1} 0 obj`, Number(m[1]))));
  });
  test('the frames written: the one shown, those with keys, or the whole scene', () => {
    const doc = createDefaultScene(); Object.assign(doc, { frameStart: 1, frameEnd: 12, frame: 5 });
    const obj = { data: { layers: [{ strokes: [{ frame: 1, points: [] }, { frame: 8, points: [] }, { frame: 40, points: [] }] }] } };
    assert.deepEqual(exportFrames(doc, obj), [5]);
    assert.deepEqual(exportFrames(doc, obj, 'SELECTED'), [1, 8]);
    assert.equal(exportFrames(doc, obj, 'SCENE').length, 12);
  });
});

describe('workspaces', () => {
  const EDITORS = ['view3d', 'outliner', 'properties', 'timeline', 'text', 'console', 'nodes', 'image', 'uv', 'graph', 'dopesheet', 'nla', 'sequencer', 'clip', 'files', 'assets', 'info', 'spreadsheet', 'preferences', 'drivers'];
  test('added, copied, put elsewhere and removed; the last one stays', () => {
    const w = createWorkspaces();
    const n = w.list.length;
    assert.equal(w.changed(), false);
    const b = w.add('modeling', w.byId('layout'));
    assert.deepEqual([b.id, w.label(b), w.list.indexOf(b)], ['modeling-2', 'Modeling.001', 1]);
    assert.equal(w.changed(), true);
    w.tree(b).ratio = 0.5;
    const c = w.duplicate(b);
    c.screens[0].ratio = 0.3;
    assert.deepEqual([w.label(c), b.screens[0].ratio], ['Modeling.002', 0.5]);
    assert.equal(w.reorder(b, 0), true);
    assert.equal(w.next(b, -1), w.list.at(-1));
    assert.equal(w.remove(b), w.list[0]);
    assert.equal(w.list.length, n + 1);
    while (w.list.length > 1) w.remove(w.list[0]);
    assert.equal(w.remove(w.list[0]), null);
  });
  test('screens of one; kept in a file and taken back; a broken file changes nothing', () => {
    const w = createWorkspaces();
    const a = w.byId('layout');
    w.tree(a); w.newScreen(a); a.screens[1].ratio = 0.4;
    assert.deepEqual([a.at, a.screens.length, w.cycleScreen(a, 1), a.at], [1, 2, true, 0]);
    a.name = 'Mine';
    const text = JSON.stringify(w.plain('layout'));
    const x = createWorkspaces();
    assert.equal(x.restore(JSON.parse(text), EDITORS), true);
    assert.deepEqual([x.label(x.byId('layout')), x.byId('layout').screens[1].ratio], ['Mine', 0.4]);
    assert.equal(JSON.stringify(x.plain('layout')), text);
    assert.equal(x.restore({ list: 'no' }, EDITORS), false);
    assert.equal(x.restore({ list: [{ id: 'q', kind: 'layout', screens: [{ editor: 'nothing like it' }] }] }, EDITORS), true);
    assert.deepEqual(x.list[0].screens, [null]);
  });
  test('the cut under the pointer, nearest inside first; none in the middle of an area', () => {
    const tree = { split: 'h', ratio: 0.75, a: { split: 'v', ratio: 0.5, a: { editor: 'view3d' }, b: { editor: 'timeline' } }, b: { editor: 'outliner' } };
    assert.equal(cutAt(tree, 0.752, 0.2, [0.01, 0.01]).node, tree);
    const inner = cutAt(tree, 0.3, 0.505, [0.01, 0.01]);
    assert.deepEqual([inner.node, inner.size], [tree.a, 1]);
    assert.equal(cutAt(tree, 0.9, 0.5, [0.01, 0.01]), null);
  });
  test('four views of one and back: above, its own, front, right', () => {
    const tree = { split: 'h', ratio: 0.7, a: { editor: 'view3d', state: { yaw: 30, pitch: 20, persp: true } }, b: { editor: 'outliner' } };
    const own = quadOf(tree.a);
    const quad = tree.a;
    assert.deepEqual(leaves(quad).map((x) => [x.state.yaw, Math.round(x.state.pitch), x.state.persp]), [[0, 90, false], [30, 20, true], [0, 0, false], [90, 0, false]]);
    assert.equal(quadAbove(tree, own), quad);
    assert.equal(quadAbove(tree, tree.b), null);
    quadBack(quad);
    assert.deepEqual([tree.a.editor, tree.a.state.yaw, tree.a.split], ['view3d', 30, undefined]);
  });
});

describe('four views together', () => {
  const view = (yaw, pitch, target, dist = 10) => ({ yaw, pitch, target, dist, persp: false });
  test('moving one carries the axes it shares with the others, and how near it is', () => {
    const [top, front, right] = [view(0, 89.99, [1, 2, 9], 5), view(0, 0, [0, 7, 3]), view(90, 0, [8, 0, 4])];
    followView(top, [front, right]);
    assert.deepEqual([front.target, right.target, front.dist, right.dist], [[1, 7, 3], [8, 2, 4], 5, 5]);
    followView(front, [top, right]);
    assert.deepEqual([top.target, right.target], [[1, 2, 9], [8, 2, 3]]);
    const askew = view(30, 20, [5, 5, 5]);
    assert.equal(axesOf(askew), null);
    followView(askew, [top]);
    assert.deepEqual(top.target, [1, 2, 9]);
  });
  test('the room all of them see, and the planes that cut off the rest', () => {
    const half = 10 * Math.tan(Math.PI / 8);
    const sees = (state) => ({ state, w: 200, h: 100 });
    const one = sharedBox([sees(view(0, 90, [1, 0, 0]))]);
    near([one.min[0], one.max[0], one.min[1], one.max[1]], [1 - 2 * half, 1 + 2 * half, -half, half], 1e-9);
    assert.deepEqual([one.min[2], one.max[2], boxPlanes(one).length], [-Infinity, Infinity, 4]);
    const all = sharedBox([sees(view(0, 90, [0, 0, 0])), sees(view(0, 0, [0, 0, 1])), sees(view(90, 0, [0, 0, 1]))]);
    near([all.min[2], all.max[2], all.max[1]], [1 - half, 1 + half, half], 1e-9);
    const inside = (p) => boxPlanes(all).every(([x, y, z, d]) => p[0] * x + p[1] * y + p[2] * z + d >= 0);
    assert.deepEqual([inside([0, 0, 0]), inside([0, half + 0.1, 0]), inside([0, 0, 1 - half - 0.1])], [true, false, false]);
  });
  test('what a quad view does is kept in the file; older ones only lock', () => {
    assert.deepEqual(quadOptions(true), { lock: true, sync: false, clip: false });
    const tree = { editor: 'view3d', state: { yaw: 5, pitch: 5 } };
    quadOf(tree);
    tree.quad = { lock: true, sync: true, clip: true };
    const back = JSON.parse(JSON.stringify(plainScreen(tree)));
    assert.deepEqual([back.quad, back.b.b.state.straight], [{ lock: true, sync: true, clip: true }, [90, 0]]);
    quadBack(back);
    assert.equal(back.state.straight, undefined);
  });
});

describe('small helpers of the window', () => {
  test('a driver may call its variables anything: words of the language, names of functions, other alphabets', () => {
    for (const name of ['var', 'class', 'new', 'return', 'if', 'min', 'PI', 'value_1', '길이', 'größe']) assert.equal(evalDriver(`${name} * 2 + max(1, 3)`, { [name]: 4 }), 11, name);
    assert.equal(evalDriver('var2 + var', { var: 1, var2: 10 }), 11);
    for (const bad of ['1..constructor', 'var.constructor', '(1).x', 'alert(1)', 'a;b', 'this', 'a[0]']) assert.equal(evalDriver(bad, { var: 1, a: 1, b: 1 }), null, bad);
    assert.equal(evalDriver('1', { 'x=alert()': 1 }), 1);
  });
  test('the next number for a file', () => {
    assert.deepEqual(['a.my3d', 'a09.my3d', 'C:\\x1\\shot_099_b.my3d', '/d.1/no'].map(nextFileName), ['a1.my3d', 'a10.my3d', 'C:\\x1\\shot_100_b.my3d', '/d.1/no1']);
  });
  test('how long drawing takes: by number or by time; the frame is left as it was', () => {
    const ctx = context(); ctx.doc.frame = ctx.doc.frameEnd;
    let [clock, drawn] = [0, 0];
    const draw = { one: () => { clock += 5; drawn++; }, all: () => { clock += 20; } };
    assert.deepEqual(redrawTimes({ ctx }, { type: 'DRAW', iterations: 4 }, draw, () => clock), { count: 4, ms: 20 });
    assert.equal(drawn, 4);
    assert.deepEqual(redrawTimes({ ctx }, { type: 'ANIM_PLAY', time_limit: 0.1 }, draw, () => clock), { count: 5, ms: 100 });
    assert.equal(ctx.doc.frame, ctx.doc.frameEnd);
  });
  test('a stereo picture is set only where there are two; it is a step that can be undone', () => {
    const ctx = context();
    assert.throws(() => run(ctx, 'wm.set_stereo_3d', {}), /cannot run/);
    ctx.doc.render.multiview = { ...ctx.doc.render.multiview, enabled: true };
    ctx.history.reset(ctx.doc);
    run(ctx, 'wm.set_stereo_3d', { display_mode: 'INTERLACE', interlace_type: 'CHECKERBOARD_INTERLEAVED', use_interlace_swap: true });
    const s = ctx.doc.render.multiview.stereo;
    assert.deepEqual([s.display, s.interlace, s.swap], ['INTERLACE', 'CHECKERBOARD_INTERLEAVED', true]);
    run(ctx, 'ed.undo');
    assert.notEqual(ctx.doc.render.multiview.stereo?.display, 'INTERLACE');
  });
  test('the lists of earlier steps are asked for when no place is named', () => {
    const ctx = context();
    run(ctx, 'mesh.primitive_cube_add');
    let asked = 0;
    ctx.openRepeatHistory = () => { asked++; return true; };
    run(ctx, 'screen.repeat_history');
    assert.deepEqual([asked, ctx.doc.objects.length], [1, 4]);
    run(ctx, 'ed.undo_history');
    assert.equal(ctx.doc.objects.length, 4);
  });
});
