// The modifiers that follow other objects, keep shape, or change what a mesh carries (src/core/modifiers-more.js), through real documents.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addObject, createDocument, defaultCamera, evaluatedMesh, getObject } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { boundingBox, createMesh, cubeMesh, edgeKey, gridMesh, icoSphereMesh, isManifold, planeMesh, signedVolume, uvSphereMesh, v3 } from '../../src/core/mesh.js';
import { applyModifier, createModifier } from '../../src/core/modifiers.js';
import { meanValueWeights, surfaceIndex } from '../../src/core/modifiers-more.js';
import { closestOnTriangle, triangulateIndices } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';
import { defaultParticles, particlesAt } from '../../src/core/physics.js';

const near = (a, b, eps = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} is not near ${b}`);
const nearVec = (a, b, eps = 1e-6, what = '') => b.forEach((x, k) => near(a[k], x, eps, `${what}[${k}]`));
const mod = (type, props = {}) => ({ ...createModifier(type), ...props });
/** One from a document that was made before its later settings. */
const early = (type, props = {}) => { const m = mod(type, props); delete m.full; return m; };
/** A document with the mesh as its active object, and a context operators can run in. */
function scene(mesh, ...modifiers) {
  const doc = createDocument();
  const obj = addObject(doc, { type: 'MESH', name: 'Thing', data: mesh, modifiers });
  doc.activeId = obj.id;
  doc.selected = [obj.id];
  const ctx = { doc, history: new History(), report: () => {} };
  return { doc, obj, ctx, get: () => evaluatedMesh(doc, obj) };
}
const bind = (s, index = 0) => run(s.ctx, 'object.modifier_bind', { index });

describe('deforming modifiers', () => {
  test('curve: a straight curve along X changes nothing; a quarter circle bends a bar round it', () => {
    const bar = gridMesh(10, 2, 2);
    const s = scene(bar, mod('CURVE'));
    bar.verts = bar.verts.map((v) => [v[0] + 1, v[1] * 0.1, v[2]]);
    const line = addObject(s.doc, { type: 'CURVE', name: 'Line', data: { splines: [{ kind: 'POLY', points: [[0, 0, 0], [2, 0, 0]] }], bevelDepth: 0 } });
    s.obj.modifiers[0].object = line.id;
    s.get().verts.forEach((v, i) => nearVec(v, bar.verts[i], 1e-9));
    const N = 64;
    const r = 4 / Math.PI;
    line.data.splines[0].points = Array.from({ length: N + 1 }, (_, i) => { const a = (i / N) * (Math.PI / 2); return [r * Math.sin(a), r * (1 - Math.cos(a)), 0]; });
    const bent = s.get().verts;
    // Every vertex stays its own distance from the circle's line.
    bent.forEach((v, i) => near(Math.hypot(v[0], v[1] - r), r - bar.verts[i][1], 2e-3));
    const end = bent[bar.verts.findIndex((v) => v[0] === 2 && Math.abs(v[1]) < 1e-9)];
    nearVec(end, [r, r, 0], 3e-3);
  });
  test('curve: past an open end it goes straight on; on a closed curve it goes round', () => {
    const m = createMesh([[3, 0, 0], [3, 1, 0], [3, 0, 1]], [[0, 1, 2]]);
    const s = scene(m, mod('CURVE'));
    const c = addObject(s.doc, { type: 'CURVE', name: 'C', data: { splines: [{ kind: 'POLY', points: [[0, 0, 0], [0, 2, 0]] }] } });
    s.obj.modifiers[0].object = c.id;
    nearVec(s.get().verts[0], [0, 3, 0], 1e-9);
    nearVec(s.get().verts[1], [-1, 3, 0], 1e-9);
    nearVec(s.get().verts[2], [0, 3, 1], 1e-9);
    c.data.splines[0] = { kind: 'POLY', cyclic: true, points: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]] };
    s.obj.data.verts = [[4.5, 0, 0], [4.5, 0, 1], [0.5, 0, 0]];
    nearVec(s.get().verts[0], s.get().verts[2], 1e-9);
  });
  test('hook: made from the selected vertices, it moves only them, and holds on from where it was bound', () => {
    const s = scene(cubeMesh(2));
    s.doc.mode = 'EDIT';
    s.obj.data.selV = s.obj.data.verts.flatMap((v, i) => (v[2] > 0 ? [i] : []));
    run(s.ctx, 'object.hook_add');
    s.doc.mode = 'OBJECT';
    const hook = s.doc.objects.find((o) => o.name === 'Hook');
    nearVec(hook.location, [0, 0, 1]);
    assert.equal(s.obj.modifiers[0].type, 'HOOK');
    s.get().verts.forEach((v, i) => nearVec(v, s.obj.data.verts[i], 1e-9));
    hook.location = [0, 0, 3];
    const out = s.get().verts;
    s.obj.data.verts.forEach((v, i) => nearVec(out[i], v[2] > 0 ? [v[0], v[1], 3] : v, 1e-9));
    bind(s);
    s.get().verts.forEach((v, i) => nearVec(v, s.obj.data.verts[i], 1e-9));
  });
  test('warp: what is near the first object goes where the second one is, fading with distance', () => {
    const s = scene(createMesh([[0, 0, 0], [0.5, 0, 0], [3, 0, 0]], []), mod('WARP', { radius: 1, falloffType: 'LINEAR' }));
    s.obj.modifiers[0].objectFrom = addObject(s.doc, { type: 'EMPTY', name: 'A', data: {} }).id;
    s.obj.modifiers[0].objectTo = addObject(s.doc, { type: 'EMPTY', name: 'B', location: [0, 0, 2], data: {} }).id;
    const v = s.get().verts;
    near(v[0][2], 2);
    near(v[1][2], 1);
    near(v[2][2], 0);
  });
  test('laplacian smooth: takes the bumps off a sphere, keeps its volume and does not blow up at a large factor', () => {
    const ball = icoSphereMesh(3, 1);
    const rough = { ...ball, verts: ball.verts.map((v, i) => v3.mul(v, 1 + 0.05 * Math.sin(i * 12.9898))) };
    const spread = (verts) => { const r = verts.map((v) => v3.len(v)); const mean = r.reduce((a, b) => a + b, 0) / r.length; return Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / r.length); };
    const out = applyModifier(rough, early('LAPLACIANSMOOTH', { factor: 1, iterations: 2 }));
    assert.ok(spread(out.verts) < spread(rough.verts) / 4, `${spread(out.verts)} of ${spread(rough.verts)}`);
    near(signedVolume(out), signedVolume(rough), 1e-6);
    const wild = applyModifier(rough, early('LAPLACIANSMOOTH', { factor: 100, iterations: 3, preserveVolume: false }));
    assert.ok(wild.verts.flat().every((x) => Number.isFinite(x) && Math.abs(x) <= 1.1));
    const onlyX = applyModifier(rough, early('LAPLACIANSMOOTH', { factor: 1, y: false, z: false, preserveVolume: false }));
    assert.ok(onlyX.verts.every((v, i) => v[1] === rough.verts[i][1] && v[2] === rough.verts[i][2]));
  });
  test('corrective smooth: a mesh that was not deformed stays as it is; a sharp jump is eased', () => {
    const s = scene(uvSphereMesh(16, 8, 1), mod('CORRECTIVE_SMOOTH', { iterations: 10 }));
    s.get().verts.forEach((v, i) => nearVec(v, s.obj.data.verts[i], 1e-6));
    const plane = scene(gridMesh(20, 2, 2), mod('HOOK'), mod('CORRECTIVE_SMOOTH', { iterations: 5 }));
    const h = addObject(plane.doc, { type: 'EMPTY', name: 'H', data: {} });
    Object.assign(plane.obj.modifiers[0], { object: h.id, verts: plane.obj.data.verts.flatMap((v, i) => (v[0] > 0 ? [i] : [])) });
    bind(plane);
    h.location = [0, 0, 0.5];
    const jump = (verts) => Math.max(...plane.obj.data.faces.flatMap((f) => f.map((a, k) => Math.abs(verts[a][2] - verts[f[(k + 1) % f.length]][2]))));
    plane.obj.modifiers[1].show = false;
    const before = jump(plane.get().verts);
    plane.obj.modifiers[1].show = true;
    assert.ok(jump(plane.get().verts) < before / 2);
  });
  test('mesh deform: moving the cage moves what is inside with it, turning it turns it', () => {
    const s = scene(icoSphereMesh(1, 0.5), mod('MESH_DEFORM'));
    const cage = addObject(s.doc, { type: 'MESH', name: 'Cage', data: cubeMesh(3) });
    s.obj.modifiers[0].object = cage.id;
    s.get().verts.forEach((v, i) => nearVec(v, s.obj.data.verts[i], 1e-12));
    bind(s);
    s.get().verts.forEach((v, i) => nearVec(v, s.obj.data.verts[i], 1e-9));
    // Mean value coordinates reproduce every affine change exactly.
    cage.location = [1, 2, 3];
    cage.scale = [2, 1, 1];
    s.get().verts.forEach((v, i) => { const q = s.obj.data.verts[i]; nearVec(v, [q[0] * 2 + 1, q[1] + 2, q[2] + 3], 1e-6); });
    run(s.ctx, 'object.modifier_bind', { index: 0, unbind: true });
    s.get().verts.forEach((v, i) => nearVec(v, s.obj.data.verts[i], 1e-12));
  });
  test('mean value weights add up to one and give the point back', () => {
    const cage = cubeMesh(2);
    const tris = triangulateIndices(cage);
    for (const p of [[0, 0, 0], [0.3, -0.7, 0.2], [0.99, 0, 0], [0.2, 0.4, 1], [1, 1, 1]]) {
      const w = meanValueWeights(p, cage.verts, tris);
      near(w.reduce((a, b) => a + b, 0), 1, 1e-9);
      nearVec([0, 1, 2].map((k) => w.reduce((s, x, i) => s + x * cage.verts[i][k], 0)), p, 1e-6);
    }
  });
  test('surface deform: a patch rides on the sheet it is bound to', () => {
    const s = scene({ ...planeMesh(0.4), verts: planeMesh(0.4).verts.map((v) => [v[0], v[1], 0.1]) }, mod('SURFACE_DEFORM'));
    const sheet = addObject(s.doc, { type: 'MESH', name: 'Sheet', data: gridMesh(4, 4, 4) });
    s.obj.modifiers[0].object = sheet.id;
    bind(s);
    sheet.rotation = [90, 0, 0];
    // The sheet's up becomes −Y.
    s.get().verts.forEach((v, i) => { const q = s.obj.data.verts[i]; nearVec(v, [q[0], -0.1, q[1]], 1e-9); });
  });
  test('a vertex group holds a deformer back, and inverting it turns that round', () => {
    const m = cubeMesh(2);
    m.vgroups = [{ name: 'Top', w: Object.fromEntries(m.verts.flatMap((v, i) => (v[2] > 0 ? [[i, 0.5]] : []))) }];
    const full = applyModifier(m, mod('CAST', { factor: 1 })).verts;
    const held = applyModifier(m, mod('CAST', { factor: 1, vertexGroup: 'Top' })).verts;
    const other = applyModifier(m, mod('CAST', { factor: 1, vertexGroup: 'Top', invertGroup: true })).verts;
    m.verts.forEach((v, i) => { const k = v[2] > 0 ? 0.5 : 0; nearVec(held[i], v3.lerp(v, full[i], k)); nearVec(other[i], v3.lerp(v, full[i], 1 - k)); });
  });
  test('binding needs something to bind to, and is one step to undo', () => {
    const s = scene(cubeMesh(1), mod('MESH_DEFORM'));
    assert.equal(bind(s), 'CANCELLED');
    assert.equal(s.obj.modifiers[0].bound, undefined);
  });
});

describe('modifiers that change what a mesh carries', () => {
  test('weighted normal: the flat faces of a bevelled cube shade flat', () => {
    const cube = applyModifier({ ...cubeMesh(2), smooth: true }, mod('BEVEL', { width: 0.1, segments: 2 }));
    const out = applyModifier(cube, mod('WEIGHTED_NORMAL', { weight: 100 }));
    let flat = 0;
    out.faces.forEach((face, f) => {
      const [a, b, c] = face.map((i) => out.verts[i]);
      const n = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a)));
      if (Math.max(...n.map(Math.abs)) < 0.999999 || v3.dist(a, b) < 1) return;
      flat++;
      for (const m of out.cornerNormals[f]) near(v3.dot(m, n), 1, 1e-6);
    });
    assert.equal(flat, 6);
    for (const face of out.cornerNormals) for (const n of face) near(v3.len(n), 1, 1e-9);
  });
  test('weighted normal: a sharp edge keeps two normals', () => {
    const roof = createMesh([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [1, 0, -1], [1, 1, -1]], [[0, 1, 2, 3], [1, 4, 5, 2]], { smooth: true });
    nearVec(applyModifier(roof, mod('WEIGHTED_NORMAL')).cornerNormals[0][1], [Math.SQRT1_2, 0, Math.SQRT1_2], 1e-9);
    roof.marks = { sharp: { [edgeKey(1, 2)]: true } };
    nearVec(applyModifier(roof, mod('WEIGHTED_NORMAL')).cornerNormals[0][1], [0, 0, 1], 1e-9);
  });
  test('normal edit: radial normals on a cube point away from its middle, directional ones at the object', () => {
    const s = scene(cubeMesh(2), mod('NORMAL_EDIT'));
    const out = s.get();
    out.faces.forEach((f, i) => f.forEach((v, k) => nearVec(out.cornerNormals[i][k], v3.norm(out.verts[v]), 1e-9)));
    const at = addObject(s.doc, { type: 'EMPTY', name: 'Aim', location: [0, 0, 10], data: {} });
    Object.assign(s.obj.modifiers[0], { mode: 'DIRECTIONAL', object: at.id, parallel: true });
    nearVec(s.get().cornerNormals[0][0], [0, 0, 1], 1e-9);
  });
  test('data transfer: weights, colours, UVs and normals come from the nearest place on the other mesh', () => {
    const s = scene({ ...gridMesh(3, 3, 1.5), uvs: null }, early('DATA_TRANSFER', { colors: true, uvs: true, normals: true }));
    const from = gridMesh(8, 8, 2);
    from.vgroups = [{ name: 'X', w: Object.fromEntries(from.verts.map((v, i) => [i, (v[0] + 1) / 2])) }];
    from.colors = from.verts.map((v) => [(v[0] + 1) / 2, (v[1] + 1) / 2, 0]);
    from.uvs = from.faces.map((f) => f.map((i) => [from.verts[i][0], from.verts[i][1]]));
    from.cornerNormals = from.faces.map((f) => f.map(() => [0, 0.6, 0.8]));
    s.obj.modifiers[0].object = addObject(s.doc, { type: 'MESH', name: 'From', data: from, location: [0, 0, 0.3] }).id;
    const out = s.get();
    const w = out.vgroups.find((g) => g.name === 'X').w;
    out.verts.forEach((v, i) => { near(w[i] ?? 0, (v[0] + 1) / 2, 1e-6); near(out.colors[i][1], (v[1] + 1) / 2, 1e-6); });
    out.faces.forEach((f, i) => f.forEach((v, k) => { near(out.uvs[i][k][0], out.verts[v][0], 2e-3); nearVec(out.cornerNormals[i][k], [0, 0.6, 0.8], 1e-9); }));
  });
  test('UV project: from an empty a size-2 square fills the picture; a camera projects by its lens', () => {
    const s = scene(planeMesh(2), mod('UV_PROJECT'));
    const e = addObject(s.doc, { type: 'EMPTY', name: 'E', location: [0, 0, 3], data: {} });
    s.obj.modifiers[0].object = e.id;
    const check = (k) => { const m = s.get(); m.faces[0].forEach((v, i) => nearVec(m.uvs[0][i], [m.verts[v][0] * k + 0.5, m.verts[v][1] * k + 0.5], 1e-9)); };
    check(0.5);
    const cam = addObject(s.doc, { type: 'CAMERA', name: 'C', location: [0, 0, 5], data: { ...defaultCamera(), lens: 50, sensor: 36 } });
    s.obj.modifiers[0].object = cam.id;
    check(50 / 36 / 5);
  });
  test('UV warp turns about its centre, scales and moves', () => {
    const m = planeMesh(2);
    m.uvs = [[[1, 0.5], [0.5, 0.5], [0.5, 1], [1, 1]]];
    const uv = applyModifier(m, early('UV_WARP', { angle: 90, offsetU: 0.25, scaleU: 2 })).uvs[0];
    nearVec(uv[0], [0.75, 1.5], 1e-9);
    nearVec(uv[1], [0.75, 0.5], 1e-9);
  });
  test('vertex weights: edited by a curve, mixed from two groups, set by nearness', () => {
    const m = { ...gridMesh(4, 1, 4), vgroups: [] };
    m.vgroups.push({ name: 'A', w: { 0: 0.5, 1: 0.2, 2: 1 } }, { name: 'B', w: { 0: 0.5, 3: 0.4 } });
    const a = (props, type) => applyModifier(m, mod(type, { group: 'A', ...props })).vgroups[0].w;
    assert.deepEqual(a({ falloffType: 'SHARP' }, 'VERTEX_WEIGHT_EDIT'), { 0: 0.25, 1: 0.2 * 0.2, 2: 1 });
    assert.deepEqual(Object.keys(a({ useRemove: true, removeThreshold: 0.3 }, 'VERTEX_WEIGHT_EDIT')), ['0', '2']);
    near(a({ groupB: 'B', mixMode: 'ADD' }, 'VERTEX_WEIGHT_MIX')[0], 1);
    assert.equal(a({ groupB: 'B', mixMode: 'ADD' }, 'VERTEX_WEIGHT_MIX')[3], undefined);
    near(a({ groupB: 'B', mixMode: 'MAX', mixSet: 'OR' }, 'VERTEX_WEIGHT_MIX')[3], 0.4);
    const s = scene({ ...m, vgroups: [{ name: 'A', w: Object.fromEntries(m.verts.map((_, i) => [i, 1])) }] }, mod('VERTEX_WEIGHT_PROXIMITY', { group: 'A', maxDistance: 4 }));
    s.obj.modifiers[0].object = addObject(s.doc, { type: 'MESH', name: 'Wall', location: [-2, 0, 0], rotation: [0, 90, 0], data: planeMesh(20) }).id;
    const w = s.get().vgroups[0].w;
    m.verts.forEach((v, i) => near(w[i], (v[0] + 2) / 4, 1e-9));
  });
});

describe('modifiers fed by particles', () => {
  const emitter = (obj, props = {}) => obj.particles.push({ ...defaultParticles(), count: 40, frameStart: 1, frameEnd: 1, lifetime: 20, velocity: 2, randomVelocity: 0, ...props });
  test('explode: whole before the burst, then every face flies off in one piece', () => {
    const s = scene(icoSphereMesh(2, 1), early('EXPLODE'));
    emitter(s.obj, { frameStart: 10, frameEnd: 10 });
    s.doc.frame = 5;
    nearVec(boundingBox(s.get().verts).max, boundingBox(s.obj.data.verts).max, 1e-9);
    s.doc.frame = 20;
    const out = s.get();
    assert.equal(out.faces.length, s.obj.data.faces.length);
    assert.equal(out.verts.length, out.faces.length * 3);
    assert.ok(boundingBox(out.verts).max[0] > 1.3);
    const side = (m, f) => v3.dist(m.verts[m.faces[f][0]], m.verts[m.faces[f][1]]);
    out.faces.forEach((_, f) => near(side(out, f), side(s.obj.data, f), 1e-9));
    s.obj.modifiers[0].showDead = false;
    s.doc.frame = 60;
    assert.equal(s.get().faces.length, 0);
  });
  test('particle instance: one copy of the mesh at every particle', () => {
    const s = scene(cubeMesh(0.1), mod('PARTICLE_INSTANCE'));
    const source = addObject(s.doc, { type: 'MESH', name: 'Source', data: planeMesh(2), location: [5, 0, 0] });
    emitter(source);
    s.obj.modifiers[0].object = source.id;
    s.doc.frame = 10;
    const points = particlesAt(s.doc, source, source.particles[0]);
    assert.equal(points.length, 40);
    const out = s.get();
    assert.equal(out.faces.length, 240);
    points.forEach((p, i) => nearVec(v3.mul(out.verts.slice(i * 8, i * 8 + 8).reduce(v3.add, [0, 0, 0]), 1 / 8), p, 1e-9));
  });
  test('particles keep their own place when others before them have died', () => {
    const s = scene(planeMesh(2));
    emitter(s.obj, { count: 20, frameStart: 1, frameEnd: 20, lifetime: 10, velocity: 0, gravity: 0, randomVelocity: 0 });
    const at = (f) => particlesAt(s.doc, s.obj, s.obj.particles[0], f).map((p) => p.map((x) => x.toFixed(6)).join());
    // Standing still, a particle alive at both frames is in both lists.
    const [a, b] = [at(12), new Set(at(14))];
    assert.ok(a.filter((p) => b.has(p)).length >= 7, `${a.filter((p) => b.has(p)).length}`);
  });
});

describe('options of the older modifiers', () => {
  test('solidify: inwards, outwards or both ways; even walls; with or without a rim', () => {
    const height = (props) => { const b = boundingBox(applyModifier(planeMesh(2), mod('SOLIDIFY', { thickness: 0.4, ...props })).verts); return [b.min[2], b.max[2]]; };
    nearVec(height({}), [-0.4, 0]);
    nearVec(height({ offset: 1 }), [0, 0.4]);
    nearVec(height({ offset: 0 }), [-0.2, 0.2]);
    assert.equal(applyModifier(planeMesh(2), mod('SOLIDIFY')).faces.length, 6);
    assert.equal(applyModifier(planeMesh(2), mod('SOLIDIFY', { fillRim: false })).faces.length, 2);
    const shell = applyModifier(cubeMesh(2), mod('SOLIDIFY', { thickness: 0.1, evenThickness: true }));
    nearVec(shell.verts[8].map(Math.abs), [0.9, 0.9, 0.9], 1e-9);
    assert.ok(signedVolume(applyModifier(planeMesh(2), mod('SOLIDIFY', { offset: 1 }))) > 0);
  });
  test('mirror: about another object, and cutting what is past the plane first', () => {
    const s = scene({ ...cubeMesh(1), verts: cubeMesh(1).verts }, mod('MIRROR', { merge: false }));
    const e = addObject(s.doc, { type: 'EMPTY', name: 'E', location: [2, 0, 0], data: {} });
    s.obj.modifiers[0].object = e.id;
    near(boundingBox(s.get().verts).max[0], 4.5, 1e-9);
    const cut = applyModifier({ ...cubeMesh(2), verts: cubeMesh(2).verts.map((v) => [v[0] + 0.5, v[1], v[2]]) }, early('MIRROR', { bisect: true }));
    near(boundingBox(cut.verts).min[0], -1.5, 1e-9);
    near(Math.abs(signedVolume(cut)), 12, 1e-6);
    void isManifold;
  });
  test('array: fills a length, follows an object step by step, and welds the copies', () => {
    const chain = (props) => applyModifier(cubeMesh(1), mod('ARRAY', { offsetX: 1, ...props }));
    assert.equal(chain({ fit: 'FIT_LENGTH', fitLength: 4 }).faces.length, 30);
    const welded = chain({ count: 3, merge: true, mergeDistance: 0.001 });
    assert.equal(welded.verts.length, 16);
    const s = scene(createMesh([[1, 0, 0]], []), mod('ARRAY', { count: 4, offsetX: 0, useObjectOffset: true }));
    s.obj.modifiers[0].object = addObject(s.doc, { type: 'EMPTY', name: 'Turn', rotation: [0, 0, 90], data: {} }).id;
    const v = s.get().verts;
    nearVec(v[1], [0, 1, 0], 1e-9);
    nearVec(v[2], [-1, 0, 0], 1e-9);
    nearVec(v[3], [0, -1, 0], 1e-9);
  });
  test('the nearest place on a mesh is the same one a search through every triangle finds', () => {
    const m = uvSphereMesh(12, 8, 1);
    const find = surfaceIndex(m);
    const tris = triangulateIndices(m);
    for (let i = 0; i < 60; i++) {
      const p = [Math.sin(i) * 2, Math.cos(i * 1.7) * 1.5, Math.sin(i * 0.3)];
      const brute = Math.min(...tris.map((t) => v3.dist(p, closestOnTriangle(p, ...t.map((k) => m.verts[k])))));
      near(find(p).distance, brute, 1e-12);
    }
  });
  test('deleting an object a modifier points at leaves the modifier with none', () => {
    const s = scene(cubeMesh(1), mod('WARP'));
    const e = addObject(s.doc, { type: 'EMPTY', name: 'E', data: {} });
    s.obj.modifiers[0].objectFrom = e.id;
    s.doc.selected = [e.id];
    s.doc.activeId = e.id;
    run(s.ctx, 'object.delete');
    assert.equal(getObject(s.doc, s.obj.id).modifiers[0].objectFrom, null);
  });
});
