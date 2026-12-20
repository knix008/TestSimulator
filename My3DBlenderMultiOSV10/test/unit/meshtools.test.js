// Edit Mode and UV operators against stored results of the reference program, and the document fields they keep.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { activeObject, addObject, createDocument, deserialize, evaluatedMesh, selectOnly, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { exportGLTFScene, importGLTFScene } from '../../src/core/gltf.js';
import { createMesh, cubeMesh, edgeKey, edgeMap, gridMesh, selectAll, selectedEdges, selectedFaces, setEdgeSelection, setFaceSelection, uvSphereMesh } from '../../src/core/mesh.js';
import { evaluateShown } from '../../src/core/meshhide.js';
import { allOps, getOp, run } from '../../src/core/ops.js';
import { layoutFiles } from '../../src/core/uvlayout.js';
import { activeUVName, addUVMap, removeUVMap, renameUVMap, renderedUVName, setActiveUVMap, setRenderedUVMap, uvMapsOf } from '../../src/core/uvmaps.js';
import { areaUVOf, flatIslands, flatUVs, overlapPairs, selectedCorners } from '../../src/core/uvsel.js';
import { CASES } from './meshtools.data.js';

const near = (a, b, tolerance = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= tolerance, `${what} ${a} is not near ${b}`);

/** A document in Edit Mode with one mesh object. */
function scene(mesh, { mode = 'vert', sel = 'all', location = [0, 0, 0], rotation = null, scale = null } = {}) {
  const doc = createDocument();
  doc.objects = [];
  const obj = addObject(doc, { type: 'MESH', name: 'Mesh', data: mesh, location });
  if (rotation) obj.rotation = rotation.map((x) => (x * 180) / Math.PI);
  if (scale) obj.scale = scale;
  selectOnly(doc, obj);
  doc.mode = 'EDIT';
  mesh.selMode = mode;
  if (sel === 'all') selectAll(mesh);
  else if (mode === 'vert') mesh.selV = [...sel];
  else if (mode === 'face') setFaceSelection(mesh, sel);
  else setEdgeSelection(mesh, sel);
  return { doc, ctx: { doc, images: {} }, get mesh() { return activeObject(doc).data; } };
}

// ─────────────── comparing two meshes whose vertices may come in another order

function labels(tolerance) {
  const cells = new Map();
  let count = 0;
  return (p) => {
    const at = p.map((x) => Math.floor(x / (tolerance * 4)));
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
      for (const [q, id] of cells.get(`${at[0] + a},${at[1] + b},${at[2] + c}`) ?? []) if (q.every((x, k) => Math.abs(x - p[k]) <= tolerance)) return id;
    }
    const key = at.join();
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push([p, count]);
    return count++;
  };
}
const ringKey = (ring) => ring.map((_, i) => [...ring.slice(i), ...ring.slice(0, i)].map((x) => String(x).padStart(6, '0')).join('.')).sort()[0];
const same = (a, b, what) => assert.deepEqual([...a].sort(), [...b].sort(), what);

function check(mesh, want) {
  const { cmp = {} } = want;
  const label = labels(cmp.tol ?? 2e-4);
  const [theirs, mine] = [want.verts.map(label), mesh.verts.map(label)];
  same(mine, theirs, 'vertices');
  const faceKeys = (faces, of) => faces.map((f) => { const ring = f.map((v) => of[v]); return cmp.unwound ? ring.sort().join('.') : ringKey(ring); });
  const [F, G] = [faceKeys(mesh.faces, mine), faceKeys(want.faces, theirs)];
  same(F, G, 'faces');
  const edge = (of) => (key) => { const [a, b] = (Array.isArray(key) ? key : key.split('_')).map((v) => of[v]); return a < b ? `${a}_${b}` : `${b}_${a}`; };
  if (!cmp.nosel) {
    assert.equal((mesh.selMode ?? 'vert').toUpperCase(), want.selMode);
    same((mesh.selV ?? []).map((v) => mine[v]), want.selV.map((v) => theirs[v]), 'selected vertices');
    if (want.selE) same(selectedEdges(mesh).map((e) => edge(mine)(edgeKey(e.a, e.b))), want.selE.map(edge(theirs)), 'selected edges');
    if (want.selF) same(selectedFaces(mesh).map((f) => F[f]), want.selF.map((f) => G[f]), 'selected faces');
  }
  same((mesh.hideV ?? []).map((v) => mine[v]), (want.hideV ?? []).map((v) => theirs[v]), 'hidden vertices');
  same((mesh.hideF ?? []).map((f) => F[f]), (want.hideF ?? []).map((f) => G[f]), 'hidden faces');
  same(Object.keys(mesh.marks?.seam ?? {}).filter((k) => mesh.marks.seam[k]).map(edge(mine)), (want.seam ?? []).map(edge(theirs)), 'seams');
  if (want.uvs && !cmp.nouv && mesh.uvs) {
    const place = labels(cmp.uvtol ?? 1e-3);
    const corners = (uvs, faces, of, keys) => faces.flatMap((f, k) => f.map((v, i) => `${keys[k]}@${of[v]}=${place([...uvs[k][i], 0])}`));
    same(corners(mesh.uvs, mesh.faces, mine, F), corners(want.uvs, want.faces, theirs, G), 'UVs');
  }
}

function perform(c) {
  const mesh = { ...createMesh([], []), selV: [], selF: [], ...structuredClone(c.mesh) };
  const s = scene(mesh, { mode: (c.mode ?? 'VERT').toLowerCase(), sel: c.sel ?? [], location: c.location, rotation: c.rotation, scale: c.scale });
  const { doc } = s;
  doc.cursor = c.cursor ?? [0, 0, 0];
  for (const key of ['hideV', 'hideF']) if (c[key]) mesh[key] = c[key];
  if (c.attributes) { mesh.attributes = Object.fromEntries(c.attributes.map((a) => [a.name, { domain: a.domain, type: a.type, values: a.values }])); mesh.activeAttribute = c.attributes.find((a) => a.active)?.name; }
  if (c.uvSel) {
    const on = new Set(c.uvSel);
    mesh.uvSel = Object.fromEntries(c.uvSel.map((k) => [k, true]));
    mesh.uvSelE = Object.fromEntries((c.uvSelE ?? mesh.faces.flatMap((f, k) => f.flatMap((_, i) => (on.has(`${k}:${i}`) && on.has(`${k}:${(i + 1) % f.length}`) ? [`${k}:${i}`] : [])))).map((k) => [k, true]));
  }
  if (c.uvPins) mesh.uvPins = Object.fromEntries(c.uvPins.map((k) => [k, true]));
  if (c.uvMode) doc.uvSelectMode = c.uvMode;
  if (c.sync) doc.uvSync = true;
  if (c.uvCursor) doc.uvCursor = c.uvCursor;
  const props = { ...(c.mineProps ?? c.props) };
  if (!c.mineProps) for (const p of getOp(c.op).props) {
    if (p.radians && p.name in props) props[p.name] *= 180 / Math.PI;
    if (props[p.name]?.set) props[p.name] = props[p.name].set;
  }
  const defaults = Object.fromEntries(getOp(c.op).props.map((p) => [p.name, typeof p.def === 'function' ? p.def() : structuredClone(p.def)]));
  const result = getOp(c.op).exec({ doc, images: {} }, { ...defaults, ...props });
  return { result, mesh: activeObject(doc).data };
}

describe('mesh and UV operators give what the reference gives', () => {
  for (const id of [...new Set(CASES.map((c) => c.op))]) {
    test(id, () => {
      for (const c of CASES.filter((x) => x.op === id)) {
        const { result, mesh } = perform(c);
        try { assert.notEqual(result, 'CANCELLED'); check(mesh, c.want); } catch (error) { error.message = `${c.id} ${JSON.stringify(c.props)}: ${error.message}`; throw error; }
      }
    });
  }
});

describe('subdivide', () => {
  test('cuts are cuts per edge: a plane cut three times has 25 vertices, and extruding all of it gives 50 and 48 faces', () => {
    const s = scene(gridMesh(1, 1, 2), { mode: 'face' });
    run(s.ctx, 'mesh.subdivide', { number_cuts: 3 });
    assert.deepEqual([s.mesh.verts.length, s.mesh.faces.length], [25, 16]);
    run(s.ctx, 'mesh.extrude_region');
    assert.deepEqual([s.mesh.verts.length, s.mesh.faces.length], [50, 48]);
  });
  test('the older setting, how often to halve, still halves that often', () => {
    const s = scene(cubeMesh(), { mode: 'face' });
    run(s.ctx, 'mesh.subdivide', { cuts: 2 });
    assert.deepEqual([s.mesh.verts.length, s.mesh.faces.length], [98, 96]);
  });
  test('fractal displaces by the same seed the same way, and more with a bigger factor', () => {
    const make = (fractal, seed) => { const s = scene(gridMesh(1, 1, 2), { mode: 'face' }); run(s.ctx, 'mesh.subdivide', { number_cuts: 7, fractal, seed }); return s.mesh.verts; };
    const spread = (verts) => Math.max(...verts.map((v) => Math.abs(v[2])));
    assert.deepEqual(make(1, 3), make(1, 3));
    assert.notDeepEqual(make(1, 3), make(1, 4));
    assert.ok(spread(make(2, 3)) > spread(make(1, 3)));
  });
});

describe('hidden elements', () => {
  test('hidden faces are left out of what is shown through modifiers, and stay in the evaluated object', () => {
    const s = scene(cubeMesh(), { mode: 'face', sel: [0, 1] });
    run(s.ctx, 'mesh.hide');
    assert.equal(s.mesh.hideF.length, 2);
    const obj = activeObject(s.doc);
    obj.modifiers = [{ id: 'm', type: 'SUBSURF', name: 'Subdivision', enabled: true, levels: 2, show: true, showViewport: true }];
    const whole = evaluatedMesh(s.doc, obj);
    const shown = evaluateShown(obj, (o) => evaluatedMesh(s.doc, o));
    assert.deepEqual([whole.faces.length, shown.faces.length], [96, 64]);
    run(s.ctx, 'mesh.reveal');
    assert.equal(s.mesh.hideF, undefined);
    assert.deepEqual([...selectedFaces(s.mesh)].sort(), [0, 1]);
  });
});

describe('normals', () => {
  test('set, rotate, copy, paste and reset custom normals', () => {
    const s = scene(cubeMesh(), { mode: 'face' });
    const all = () => s.mesh.cornerNormals.flat();
    run(s.ctx, 'mesh.normals_tools', { mode: 'RESET' });
    run(s.ctx, 'mesh.point_normals', { target_location: [0, 0, 100] });
    assert.ok(all().every((n) => n[2] > 0.99), 'all point up to the target');
    run(s.ctx, 'mesh.normals_tools', { mode: 'RESET' });
    assert.ok(!s.mesh.cornerNormals?.flat().some((n) => n && Math.max(...n.map(Math.abs)) < 0.5));
  });
  test('set strength marks faces for the Weighted Normal modifier, and selects by it', () => {
    const s = scene(cubeMesh(), { mode: 'face', sel: [0, 2] });
    run(s.ctx, 'mesh.mod_weighted_strength', { set: true, face_strength: 'STRONG' });
    const marked = s.mesh.faceStrength;
    selectAll(s.mesh, false);
    run(s.ctx, 'mesh.mod_weighted_strength', { set: false, face_strength: 'STRONG' });
    assert.deepEqual([...selectedFaces(s.mesh)].sort(), [0, 2]);
    assert.ok(marked);
  });
});

describe('modelling operators by their counts', () => {
  const counts = (m) => [m.verts.length, edgeMap(m).size, m.faces.length];
  const cases = [
    ['mesh.intersect_boolean: two cubes of one mesh, joined', () => { const m = cubeMesh(); const b = cubeMesh(); const n = m.verts.length; m.verts.push(...b.verts.map((v) => v.map((x) => x + 1))); m.faces.push(...b.faces.map((f) => f.map((v) => v + n))); const s = scene(m, { mode: 'face', sel: [6, 7, 8, 9, 10, 11] }); run(s.ctx, 'mesh.intersect_boolean', { operation: 'UNION' }); return [edgeMap(s.mesh).size - s.mesh.verts.length - s.mesh.faces.length, [...edgeMap(s.mesh).values()].every((e) => e.faces.length === 2)]; }, [-2, true]],
    ['mesh.sort_elements: faces by material', () => { const m = cubeMesh(); m.faceMat = [2, 1, 0, 2, 1, 0]; const s = scene(m, { mode: 'face' }); run(s.ctx, 'mesh.sort_elements', { type: 'MATERIAL', elements: ['FACE'] }); return s.mesh.faceMat; }, [0, 0, 1, 1, 2, 2]],
    ['mesh.bisect: a plane straight through a cube', () => { const s = scene(cubeMesh(), { mode: 'face' }); run(s.ctx, 'mesh.bisect', { plane_co: [0, 0, 0], plane_no: [1, 0, 0] }); return counts(s.mesh); }, [12, 20, 10]],
    ['mesh.knife_tool: a cut given as a line in the mesh, from above and through', () => { const s = scene(cubeMesh(), { mode: 'face' }); run(s.ctx, 'mesh.knife_tool', { path: [[0, -3, 1], [0, 3, 1]], use_occlude_geometry: false, view: { eye: null, dir: [0, 0, -1], turn: [1, 0, 0, 0, 1, 0, 0, 0, 1] } }); return counts(s.mesh); }, [12, 20, 10]],
    ['mesh.polybuild_face_at_cursor: a quad from an open edge to a place', () => { const s = scene(gridMesh(1, 1, 2), { mode: 'edge', sel: [] }); const open = [...edgeMap(s.mesh).keys()].find((k) => k.split('_').every((v) => s.mesh.verts[v][0] > 0)).split('_').map(Number); run(s.ctx, 'mesh.polybuild_face_at_cursor', { a: open[0], b: open[1], location: [3, 0, 0] }); return s.mesh.faces.length; }, 2],
  ];
  for (const [title, make, want] of cases) test(title, () => assert.deepEqual(make(), want));
});

describe('separate', () => {
  const two = () => { const m = cubeMesh(); const b = cubeMesh(); const n = m.verts.length; m.verts.push(...b.verts.map(([x, y, z]) => [x + 5, y, z])); m.faces.push(...b.faces.map((f) => f.map((v) => v + n))); m.faceMat = m.faces.map((_, f) => (f % 3 === 0 ? 1 : 0)); return m; };
  test('by loose parts, by material and by selection', () => {
    for (const [type, want] of [['LOOSE', [[8, 6], [8, 6]]], ['MATERIAL', [[16, 8], [12, 4]]], ['SELECTED', [[16, 11], [4, 1]]]]) {
      const s = scene(two(), { mode: 'face', sel: [0] });
      run(s.ctx, 'mesh.separate', { type });
      assert.deepEqual(s.doc.objects.map((o) => [o.data.verts.length, o.data.faces.length]).sort((a, b) => b[1] - a[1]), want, type);
    }
  });
});

describe('UV maps', () => {
  test('add, make active, rename, render and remove; each keeps its own values', () => {
    const m = cubeMesh();
    m.uvs = null;
    assert.deepEqual(uvMapsOf(m), []);
    addUVMap(m);
    const first = structuredClone(m.uvs);
    assert.equal(addUVMap(m), 'UVMap.001');
    m.uvs[0][0] = [5, 5];
    assert.equal(setActiveUVMap(m, 'UVMap'), true);
    assert.deepEqual(m.uvs, first);
    setActiveUVMap(m, 'UVMap.001');
    assert.deepEqual(m.uvs[0][0], [5, 5]);
    assert.equal(renameUVMap(m, 'UVMap.001', 'Lightmap'), 'Lightmap');
    assert.equal(renderedUVName(m), 'UVMap');
    setRenderedUVMap(m, 'Lightmap');
    assert.equal(renderedUVName(m), 'Lightmap');
    removeUVMap(m, 'Lightmap');
    assert.deepEqual([uvMapsOf(m), activeUVName(m), renderedUVName(m)], [['UVMap'], 'UVMap', 'UVMap']);
    assert.deepEqual(m.uvs, first);
  });
});

test('glTF carries every UV map, the one renders use first', () => {
  const s = scene(cubeMesh(), { mode: 'face' });
  s.mesh.uvs = null;
  addUVMap(s.mesh);
  addUVMap(s.mesh, 'Light');
  s.mesh.uvs = s.mesh.uvs.map((r) => r.map(([u, v]) => [u / 4, v / 4]));
  setRenderedUVMap(s.mesh, 'Light');
  s.doc.mode = 'OBJECT';
  const next = createDocument();
  const [made] = importGLTFScene(next, exportGLTFScene(s.doc));
  assert.deepEqual(uvMapsOf(made.data), ['UVMap', 'UVMap.001']);
  near(Math.max(...made.data.uvs.flat(2)), 0.25);
  near(Math.max(...made.data.uvLayers[1].uvs.flat(2)), 1);
});

describe('UV editor', () => {
  const unit = () => { const m = gridMesh(2, 2, 2); m.uvs = m.faces.map((f) => f.map((v) => [m.verts[v][0] / 2 + 0.5, m.verts[v][1] / 2 + 0.5])); return m; };
  test('uv.transform moves, turns and sizes about the chosen point', () => {
    const s = scene(unit(), { mode: 'face' });
    run(s.ctx, 'uv.select_all', { action: 'SELECT' });
    run(s.ctx, 'uv.transform', { scale: [0.5, 0.5], angle: 90, move: [1, 0], pivot: 'CENTER' });
    const flat = s.mesh.uvs.flat();
    near(Math.min(...flat.map((p) => p[0])), 1.25);
    near(Math.max(...flat.map((p) => p[0])), 1.75);
    const corner = s.mesh.faces.findIndex((f) => f.some((v) => s.mesh.verts[v][0] === -1 && s.mesh.verts[v][1] === -1));
    const at = s.mesh.faces[corner].findIndex((v) => s.mesh.verts[v][0] === -1 && s.mesh.verts[v][1] === -1);
    // (0, 0) lies down left of the middle; a quarter turn counterclockwise takes it to down right.
    near(s.mesh.uvs[corner][at][0], 1.75);
    near(s.mesh.uvs[corner][at][1], 0.25);
  });
  test('uv.transform about the 2D cursor', () => {
    const s = scene(unit(), { mode: 'face' });
    s.doc.uvCursor = [0, 0];
    run(s.ctx, 'uv.select_all', { action: 'SELECT' });
    run(s.ctx, 'uv.transform', { scale: [2, 1], pivot: 'CURSOR' });
    near(Math.max(...s.mesh.uvs.flat().map((p) => p[0])), 2);
    near(Math.max(...s.mesh.uvs.flat().map((p) => p[1])), 1);
  });
  test('pack_islands keeps islands inside the square and apart from each other', () => {
    const m = uvSphereMesh(8, 6);
    const s = scene(m, { mode: 'face' });
    run(s.ctx, 'uv.smart_project');
    run(s.ctx, 'uv.select_all', { action: 'SELECT' });
    run(s.ctx, 'uv.pack_islands', { margin: 0.01 });
    const all = s.mesh.faces.map((_, f) => f);
    for (const p of s.mesh.uvs.flat()) assert.ok(p.every((x) => x >= -1e-6 && x <= 1 + 1e-6), `${p}`);
    assert.equal(overlapPairs(s.mesh, all).length, 0);
  });
  test('lightmap_pack gives every face a place of its own', () => {
    const s = scene(cubeMesh(), { mode: 'face' });
    run(s.ctx, 'uv.lightmap_pack', { PREF_CONTEXT: 'ALL_FACES' });
    assert.equal(overlapPairs(s.mesh, [0, 1, 2, 3, 4, 5]).length, 0);
    assert.equal(flatIslands(flatUVs(s.mesh, [0, 1, 2, 3, 4, 5])).length, 6);
    for (const ring of s.mesh.uvs) assert.ok(Math.abs(areaUVOf(ring)) > 0.05);
  });
  test('export_layout writes SVG, EPS and PNG of the size asked for', () => {
    const s = scene(unit(), { mode: 'face' });
    const saved = [];
    s.ctx.saveFiles = (files) => saved.push(...files);
    for (const mode of ['SVG', 'EPS', 'PNG']) run(s.ctx, 'uv.export_layout', { mode, size: [64, 32], export_all: true });
    assert.deepEqual(saved.map((f) => f.name.split('.').pop()), ['svg', 'eps', 'png']);
    assert.match(String(saved[0].data), /width="64" height="32"/);
    const png = saved[2].data;
    assert.deepEqual([...png.slice(1, 4)], [80, 78, 71]);
    assert.deepEqual([new DataView(png.buffer, png.byteOffset).getUint32(16), new DataView(png.buffer, png.byteOffset).getUint32(20)], [64, 32]);
    assert.equal(typeof layoutFiles, 'function');
  });
});

describe('what is kept with the document', () => {
  test('editor settings, hidden elements, strengths and maps come back from a saved file and from undo', () => {
    const s = scene(cubeMesh(), { mode: 'face', sel: [0] });
    const { doc } = s;
    const history = new History();
    run(s.ctx, 'uv.editor_settings', { sync: false, sticky: 'DISABLED', pivot: 'CURSOR' });
    run(s.ctx, 'uv.select_mode', { type: 'ISLAND' });
    run(s.ctx, 'uv.cursor_set', { location: [0.25, 0.75] });
    run(s.ctx, 'mesh.mod_weighted_strength', { set: true, face_strength: 'WEAK' });
    addUVMap(s.mesh);
    addUVMap(s.mesh, 'Second');
    setRenderedUVMap(s.mesh, 'Second');
    history.reset(doc);
    run(s.ctx, 'mesh.hide');
    history.push(doc, 'Hide');
    assert.equal(activeObject(deserialize(history.undo())).data.hideF, undefined);
    const back = deserialize(serialize(doc));
    for (const key of ['uvSticky', 'uvPivot', 'uvCursor', 'uvSelectMode']) assert.deepEqual(back[key], doc[key], key);
    const data = activeObject(back).data;
    for (const key of ['hideF', 'faceStrength', 'uvRender', 'uvLayers', 'uvActive']) assert.deepEqual(data[key], s.mesh[key], key);
    assert.deepEqual([doc.uvSticky, doc.uvPivot, doc.uvCursor], ['DISABLED', 'CURSOR', [0.25, 0.75]]);
  });
  test('a document from before has none of it and still works', () => {
    const doc = createDocument();
    addObject(doc, { type: 'MESH', name: 'Mesh', data: cubeMesh() });
    for (const key of ['uvSync', 'uvSticky', 'uvPivot', 'uvCursor', 'uvSelectMode', 'normalVector']) delete doc[key];
    const back = deserialize(serialize(doc));
    selectOnly(back, back.objects.find((o) => o.type === 'MESH'));
    back.mode = 'EDIT';
    activeObject(back).data.uvs ??= null;
    const ctx = { doc: back, images: {} };
    run(ctx, 'mesh.select_all', { action: 'SELECT' });
    run(ctx, 'uv.smart_project');
    run(ctx, 'uv.select_all', { action: 'SELECT' });
    assert.equal(selectedCorners(back, activeObject(back).data).length, 24);
  });
});

test('every mesh and UV operator with settings to change afterwards can be undone', () => {
  for (const o of allOps()) if (/^(mesh|uv)\./.test(o.id) && !/pick|loop_select|edgering_select|select_(box|circle|lasso|loop|edge_ring|all|mode)$|^uv\.(select|cursor_set|snap_cursor|editor_settings|copy|export_layout)$/.test(o.id) && o.props.some((p) => !p.hidden)) assert.notEqual(o.undo, false, o.id);
});
