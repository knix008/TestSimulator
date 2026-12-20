// The mesh algorithms: booleans, quad and sharp remeshing, multiresolution levels, skins, local dynamic topology, trimmed surfaces.
// Volumes and counts called "reference" were measured with the reference program on the same input.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { booleanMesh } from '../../src/core/boolean.js';
import { activeObject, createDocument, deserialize, evaluatedMesh, serialize } from '../../src/core/doc.js';
import {
  cloneMesh, createMesh, cubeMesh, cylinderMesh, gridMesh, icoSphereMesh, isManifold, setFaceSelection, signedVolume, torusMesh, uvSphereMesh, v3,
} from '../../src/core/mesh.js';
import { catmullClark, createModifier, evaluateMesh } from '../../src/core/modifiers.js';
import { monkeyMesh } from '../../src/core/monkey.js';
import { multiresAddLevel, multiresApplyBase, multiresDeleteHigher, multiresEvaluate, multiresLevel, multiresRebuild, multiresReshapeFrom, multiresSculpt, multiresTotal } from '../../src/core/multires.js';
import { nurbsPrimitive, surfaceToMesh } from '../../src/core/nurbs.js';
import { projectOnSurface, trimShape } from '../../src/core/nurbstrim.js';
import { run } from '../../src/core/ops.js';
import { fieldQuadRemesh, quadRemeshProblem } from '../../src/core/quadremesh.js';
import { quadRemesh } from '../../src/core/remesh.js';
import { sculptDab } from '../../src/core/sculpt.js';
import { LiveMesh, detailFloodFill, dyntopoDetail } from '../../src/core/sculptmesh.js';
import { equalizeSkin, markSkinRoots, resizeSkin, skinArmature, skinHull } from '../../src/core/skin.js';

const near = (a, b, e, text) => assert.ok(Math.abs(a - b) <= e, `${text ?? ''} ${a} is not ${b} ± ${e}`);
const placed = (mesh, by) => { mesh.verts = mesh.verts.map((v) => v3.add(v, by)); return mesh; };
const apart = (a, b) => { assert.equal(a.length, b.length); return a.reduce((m, v, i) => Math.max(m, v3.dist(v, b[i])), 0); };
const areaOf = (mesh) => mesh.faces.reduce((sum, f) => { let n = [0, 0, 0]; for (let i = 1; i + 1 < f.length; i++) n = v3.add(n, v3.cross(v3.sub(mesh.verts[f[i]], mesh.verts[f[0]]), v3.sub(mesh.verts[f[i + 1]], mesh.verts[f[0]]))); return sum + v3.len(n) / 2; }, 0);
const longestEdge = (mesh) => mesh.faces.reduce((m, f) => Math.max(m, ...f.map((v, i) => v3.dist(mesh.verts[v], mesh.verts[f[(i + 1) % f.length]]))), 0);
const missed = (mesh, corners) => Math.max(...corners.map((c) => Math.min(...mesh.verts.map((v) => v3.dist(v, c)))));
const ctxWith = (op, props) => { const doc = createDocument(); doc.objects.length = 0; doc.selected = []; doc.activeId = null; const ctx = { doc }; run(ctx, op, props); return ctx; };
const refuses = (ctx, id, code, props) => { assert.throws(() => run(ctx, id, props)); assert.equal(ctx.problem?.code, code); assert.ok(ctx.problem.ko); };

describe('exact boolean', () => {
  const REFERENCE = [
    ['cubes that overlap', () => [cubeMesh(2), placed(cubeMesh(2), [1, 0.7, 0.4])], [13.92, 5.92, 2.08], [12, 9, 6]],
    ['cubes with faces in one plane', () => [cubeMesh(2), placed(cubeMesh(2), [1, 0, 0])], [12, 4, 4], null],
    ['cubes that only touch', () => [cubeMesh(2), placed(cubeMesh(2), [2, 0, 0])], [16, 8, 0], null],
    ['a cube within a cube', () => [cubeMesh(2), cubeMesh(1)], [8, 7, 1], [6, 12, 6]],
    ['a cylinder through a cube', () => [cubeMesh(2), cylinderMesh(32, 0.6, 3)], [9.12372, 5.752559, 2.247441], [74, 40, 34]],
    ['two rings', () => [torusMesh(48, 12, 1, 0.25), placed(torusMesh(48, 12, 1, 0.25), [0.8, 0.2, 0.1])], [2.171747, 0.997011, 0.177725], [1062, 646, 230]],
    ['a monkey and a ball', () => [monkeyMesh(2, 3), placed(uvSphereMesh(32, 16, 0.8), [0.3, 0.4, 0.2])], [3.060767, 0.950333, 1.18955], [5397, 5147, 2871]],
  ];
  for (const [name, make, volumes, counts] of REFERENCE) {
    test(`boolean: ${name} give the reference volumes and closed meshes`, () => {
      const [a, b] = make();
      ['UNION', 'DIFFERENCE', 'INTERSECT'].forEach((op, i) => {
        const out = booleanMesh(a, b, op);
        near(signedVolume(out), volumes[i], 2e-6, op);
        assert.ok(isManifold(out), op);
        if (counts) assert.equal(out.faces.length, counts[i], `${op} faces`);
      });
    });
  }
  test('boolean: two meshes of 81,920 triangles take seconds', () => {
    const [a, b] = [icoSphereMesh(7, 1), placed(icoSphereMesh(7, 1), [0.5, 0.3, 0.2])];
    const start = performance.now();
    const out = booleanMesh(a, b, 'DIFFERENCE');
    const took = performance.now() - start;
    assert.ok(took < 15000, `${took.toFixed(0)} ms`);
    assert.ok(isManifold(out));
    near(signedVolume(out) + signedVolume(booleanMesh(a, b, 'INTERSECT')), signedVolume(a), 1e-8);
  });
  test('boolean: faces that are not cut stay as they were, and materials and UVs come along', () => {
    const a = cubeMesh(2);
    a.faceMat = a.faces.map((_, i) => i);
    const b = placed(cubeMesh(1), [1, 0, 0]);
    b.faceMat = b.faces.map(() => 7);
    const out = booleanMesh(a, b, 'DIFFERENCE');
    const same = a.faces.filter((face, f) => out.faces.some((g, k) => g.length === 4 && out.faceMat[k] === f && face.every((v) => g.some((w) => v3.dist(a.verts[v], out.verts[w]) === 0))));
    assert.equal(same.length, 5, 'all but the pierced face');
    assert.equal(out.faceMat.filter((m) => m === 7).length, 5, 'the dent has the other mesh’s material');
    assert.ok(!out.uvs || out.uvs.every((uv, f) => !uv || uv.length === out.faces[f].length));
  });
  test('boolean: a mesh that overlaps itself is resolved when asked to', () => {
    const doubled = cubeMesh(2);
    const more = placed(cubeMesh(2), [1, 0, 0]);
    doubled.faces.push(...more.faces.map((f) => f.map((v) => v + doubled.verts.length)));
    doubled.verts.push(...more.verts);
    doubled.uvs = null;
    near(signedVolume(booleanMesh(doubled, placed(cubeMesh(1), [9, 0, 0]), 'DIFFERENCE', { self: true })), 12, 1e-8);
  });
  test('boolean: in edit mode the selected faces cut the others', () => {
    const ctx = ctxWith('mesh.primitive_cube_add', { location: [0, 0, 0] });
    const obj = activeObject(ctx.doc);
    run(ctx, 'object.mode_set', { mode: 'EDIT' });
    run(ctx, 'mesh.primitive_cube_add', { location: [1, 0.7, 0.4] });
    obj.data.selMode = 'face';
    setFaceSelection(obj.data, obj.data.faces.map((_, f) => f));
    refuses(ctx, 'mesh.intersect_boolean', 'SELECTION', {});
    setFaceSelection(obj.data, [6, 7, 8, 9, 10, 11]);
    const before = cloneMesh(obj.data);
    run(ctx, 'mesh.intersect_boolean', { operation: 'DIFFERENCE' });
    near(signedVolume(obj.data), 5.92, 1e-8);
    assert.equal(obj.data.selV.length, 6, 'the new corners are selected');
    obj.data = before;
    run(ctx, 'mesh.intersect_boolean', { operation: 'UNION', swap: true });
    near(signedVolume(obj.data), 13.92, 1e-8);
  });
});

describe('remeshing', () => {
  test('quad remesh: a ball and a ring become quads only, closed, about as many as asked for', () => {
    for (const mesh of [uvSphereMesh(32, 16, 1), torusMesh(48, 24, 1, 0.35)]) {
      const out = fieldQuadRemesh(mesh, { faces: 1000 });
      assert.ok(out.faces.every((f) => f.length === 4));
      assert.ok(isManifold(out));
      near(out.faces.length, 1000, 120);
      near(signedVolume(out), signedVolume(mesh), signedVolume(mesh) * 0.03);
    }
  });
  test('quad remesh: preserve sharp keeps a cube a cube', () => {
    const out = fieldQuadRemesh(cubeMesh(2), { faces: 600, preserveSharp: true });
    near(signedVolume(out), 8, 1e-6);
    assert.ok(out.faces.every((f) => f.length === 4) && isManifold(out));
    assert.ok(missed(out, cubeMesh(2).verts) < 1e-6);
  });
  test('quad remesh: symmetry gives halves that mirror exactly', () => {
    const out = fieldQuadRemesh(monkeyMesh(2, 1), { faces: 800, symmetry: [true, false, false] });
    const key = (v) => v.map((x) => Math.round(x * 1e7) / 1e7 + 0).join();
    const places = new Set(out.verts.map(key));
    assert.ok(out.verts.every(([x, y, z]) => places.has(key([-x, y, z]))));
  });
  test('quad remesh: an open sheet keeps its border, a ratio sets the count, the same seed gives the same mesh', () => {
    const sheet = gridMesh(10, 10, 2);
    const options = { mode: 'RATIO', ratio: 4, preserveBoundary: true };
    const out = fieldQuadRemesh(sheet, options);
    near(areaOf(out), 4, 1e-6);
    near(out.faces.length, sheet.faces.length * 4, sheet.faces.length * 0.6);
    assert.deepEqual(fieldQuadRemesh(sheet, options).verts, out.verts);
  });
  test('quad remesh: the operator replaces the mesh, and says why it cannot', () => {
    const ctx = ctxWith('mesh.primitive_uv_sphere_add', {});
    run(ctx, 'object.quadriflow_remesh', { mode: 'FACES', faces: 500 });
    near(activeObject(ctx.doc).data.faces.length, 500, 80);
    const wing = createMesh([[0, 0, 0], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0]], [[0, 1, 2], [1, 0, 3], [0, 1, 4]]);
    assert.equal(quadRemeshProblem(wing), 'NON_MANIFOLD');
    activeObject(ctx.doc).data = wing;
    refuses(ctx, 'object.quadriflow_remesh', 'NON_MANIFOLD', {});
    activeObject(ctx.doc).data = createMesh();
    refuses(ctx, 'object.quadriflow_remesh', 'EMPTY', {});
  });
  test('sharp remesh: a cube keeps its corners, edges and volume', () => {
    for (const depth of [3, 4, 5]) {
      const out = quadRemesh(cubeMesh(2), { voxel: 2 / 0.9 / 2 ** depth, mode: 'SHARP', sharpness: 1 });
      near(signedVolume(out), 8, 1e-9);
      assert.ok(isManifold(out));
      assert.ok(missed(out, cubeMesh(2).verts) < 1e-9);
    }
    assert.ok(signedVolume(quadRemesh(cubeMesh(2), { voxel: 2 / 0.9 / 16, mode: 'SMOOTH' })) < 7.99, 'the smooth mode rounds them');
  });
});

describe('multiresolution', () => {
  const levels = (n, mesh = cubeMesh(2)) => { const mod = { type: 'MULTIRES', total: 0, levels: null, sculptLevels: null, renderLevels: null }; for (let i = 0; i < n; i++) multiresAddLevel(mesh, mod, catmullClark); return [mesh, mod]; };
  const shown = (mesh, mod, use) => multiresEvaluate(mesh, mod, catmullClark, use).verts;
  const bump = (at, by) => (mesh) => { const far = mesh.verts.map((v) => v3.dist(v, at)); const i = far.indexOf(Math.min(...far)); mesh.verts[i] = v3.add(mesh.verts[i], by); };
  test('multires: without detail each level is the subdivision surface', () => {
    const [mesh, mod] = levels(3);
    let plain = mesh;
    for (let i = 0; i < 3; i++) plain = catmullClark(plain, 1);
    assert.ok(apart(shown(mesh, mod), plain.verts) < 1e-12);
  });
  test('multires: detail on a high level turns with a change on a low one', () => {
    const [mesh, mod] = levels(3);
    const flat = shown(mesh, mod);
    multiresSculpt(mesh, mod, catmullClark, bump([0, 0, 2], [0, 0, 0.1]), 3);
    const high = shown(mesh, mod);
    assert.ok(apart(high, flat) > 0.09);
    const turn = ([x, y, z]) => [x, -z, y];
    multiresSculpt(mesh, mod, catmullClark, (m) => { m.verts = m.verts.map(turn); }, 1);
    assert.ok(apart(shown(mesh, mod), high.map(turn)) < 1e-6);
  });
  test('multires: a stroke on a high level shows on the lower ones', () => {
    const [mesh, mod] = levels(3);
    const low = () => shown(mesh, { ...mod, levels: 1 });
    const before = low();
    multiresSculpt(mesh, mod, catmullClark, (m) => { m.verts = m.verts.map(([x, y, z]) => [x, y, z > 0 ? z + 0.3 : z]); }, 3);
    assert.ok(apart(low(), before) > 0.1);
  });
  test('multires: view, sculpt and render have levels of their own', () => {
    const [mesh, mod] = levels(3);
    Object.assign(mod, { levels: 1, sculptLevels: 2, renderLevels: 3 });
    assert.deepEqual(['VIEW', 'SCULPT', 'RENDER'].map((use) => multiresLevel(mod, use)), [1, 2, 3]);
    assert.equal(evaluateMesh(mesh, [mod], {}).verts.length, 26);
    assert.equal(evaluateMesh(mesh, [mod], {}, { render: true }).verts.length, 386);
  });
  test('multires: delete higher keeps the shape of what is left', () => {
    const [mesh, mod] = levels(3);
    multiresSculpt(mesh, mod, catmullClark, bump([0, 0, 2], [0, 0, 0.2]), 3);
    mod.sculptLevels = 2;
    const seen = shown(mesh, mod, 'SCULPT');
    assert.ok(multiresDeleteHigher(mesh, mod));
    assert.equal(multiresTotal(mod), 2);
    assert.ok(apart(shown(mesh, mod, 'SCULPT'), seen) < 1e-9);
  });
  test('multires: apply base moves the base mesh and not the surface', () => {
    const [mesh, mod] = levels(3);
    multiresSculpt(mesh, mod, catmullClark, (m) => { m.verts = m.verts.map(([x, y, z]) => [x * 1.4, y, z]); }, 3);
    const [seen, base] = [shown(mesh, mod), mesh.verts];
    multiresApplyBase(mesh, mod);
    assert.ok(apart(mesh.verts, base) > 0.01);
    assert.ok(apart(shown(mesh, mod), seen) < 1e-5);
  });
  test('multires: reshape takes the shape of a mesh with as many vertices', () => {
    const [mesh, mod] = levels(2);
    const other = multiresEvaluate(mesh, mod, catmullClark);
    other.verts = other.verts.map(([x, y, z]) => [x + 0.2 * z, y, z]);
    assert.equal(multiresReshapeFrom(mesh, mod, other), 2);
    assert.ok(apart(shown(mesh, mod), other.verts) < 1e-6);
    assert.equal(multiresReshapeFrom(mesh, mod, icoSphereMesh(1, 1)), -1);
  });
  test('multires: rebuild finds the levels of a mesh that was subdivided before', () => {
    const fine = catmullClark(catmullClark(torusMesh(7, 5, 1, 0.3), 1), 1);
    const mod = { type: 'MULTIRES', total: 0, levels: 0 };
    const base = multiresRebuild(fine, mod);
    assert.equal(base.verts.length, 35);
    assert.equal(multiresTotal(mod), 2);
    const again = shown(base, { ...mod, levels: 2 });
    assert.equal(again.length, fine.verts.length);
    assert.ok(again.every((v) => fine.verts.some((w) => v3.dist(v, w) < 1e-5)));
    assert.equal(multiresRebuild(monkeyMesh(2, 1), { type: 'MULTIRES', total: 0, levels: 0 }), null);
  });
  test('multires: files with the old kind of offsets open with the same shape', () => {
    const mesh = cubeMesh(2);
    const smooth = catmullClark(mesh, 1).verts;
    const old = { type: 'MULTIRES', levels: 1, total: 1, disp: smooth.map((_, i) => (i === 3 ? [0, 0, 0.25] : [0, 0, 0])) };
    const seen = shown(mesh, old);
    assert.equal(seen.filter((v, i) => v3.dist(v, smooth[i]) > 0.2).length, 1);
    multiresSculpt(mesh, old, catmullClark, () => {}, 1);
    assert.ok(apart(shown(mesh, old), seen) < 1e-6, 'and keep it when they are sculpted on');
  });
  test('multires: the operators work on the active object', () => {
    const ctx = ctxWith('mesh.primitive_cube_add', {});
    run(ctx, 'object.modifier_add', { type: 'MULTIRES' });
    const [mod] = activeObject(ctx.doc).modifiers;
    const start = multiresTotal(mod);
    run(ctx, 'object.multires_subdivide', { mode: 'SIMPLE' });
    assert.equal(mod.total, start + 1);
    refuses(ctx, 'object.multires_reshape', 'RESHAPE_PICK', {});
    refuses(ctx, 'object.multires_unsubdivide', 'NOT_SUBDIVIDED', {});
    refuses(ctx, 'object.quadriflow_remesh', 'MULTIRES', {});
    mod.sculptLevels = 1;
    run(ctx, 'object.multires_higher_levels_delete');
    assert.equal(mod.total, 1);
    for (let i = 1; i < 6; i++) run(ctx, 'object.multires_subdivide');
    refuses(ctx, 'object.multires_subdivide', 'MAX_LEVEL', {});
  });
});

describe('skin topology', () => {
  const star = (...ends) => createMesh([[0, 0, 0], ...ends], [], { loose: ends.map((_, i) => [0, i + 1]) });
  const s = Math.sin((2 * Math.PI) / 3) * 1.2;
  const REFERENCE = [ // vertices, faces, volume
    ['Y', [[0, 0, -1.2], [s, 0, 0.6], [-s, 0, 0.6]], 36, 36, 0.8883],
    ['T', [[0, 0, -1.2], [1.2, 0, 0], [-1.2, 0, 0]], 32, 30, 0.8788],
    ['X', [[1.2, 0, 0], [-1.2, 0, 0], [0, 0, 1.2], [0, 0, -1.2]], 40, 38, 1.1575],
    ['diagonal X', [[1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1]], 48, 50, 1.3382],
    ['six-way', [[1.2, 0, 0], [-1.2, 0, 0], [0, 1.2, 0], [0, -1.2, 0], [0, 0, 1.2], [0, 0, -1.2]], 56, 54, 1.7253],
  ];
  for (const [name, ends, verts, faces, volume] of REFERENCE) {
    test(`skin: a ${name} branch has the reference counts and volume`, () => {
      const out = skinHull(Object.assign(star(...ends), { skinRoot: { 0: 1 } }));
      assert.deepEqual([out.verts.length, out.faces.length], [verts, faces]);
      near(signedVolume(out), volume, 1e-4);
      assert.ok(isManifold(out));
    });
  }
  test('skin: a loose branch, branch smoothing and another root change the surface as in the reference', () => {
    const y = () => Object.assign(star(...REFERENCE[0][1]), { skinRoot: { 0: 1 } });
    near(signedVolume(skinHull(Object.assign(y(), { skinLoose: { 0: 1 } }))), 1.5697, 1e-4);
    near(signedVolume(skinHull(y(), { branchSmoothing: 1 })), 0.7309, 1e-4);
    const bent = (root) => createMesh([[0, 0, 0], [0, 0, 1], [1, 0, 1]], [], { loose: [[0, 1], [1, 2]], skinRoot: { [root]: 1 } });
    assert.equal(skinHull(bent(0)).faces.length, 26);
    assert.equal(skinHull(bent(1)).faces.length, 30);
  });
  test('skin: one root to a piece, and radii that are resized and equalized', () => {
    const mesh = star([1, 0, 0], [0, 1, 0]);
    markSkinRoots(mesh, [1, 2]);
    assert.deepEqual(mesh.skinRoot, { 1: 1 });
    markSkinRoots(mesh, [2]);
    assert.deepEqual(mesh.skinRoot, { 2: 1 });
    resizeSkin(mesh, [0], 0.25, 2, 1);
    assert.deepEqual(mesh.skin[0], [0.5, 0.25]);
    equalizeSkin(mesh, [0], 0.25);
    assert.equal(mesh.skin[0], 0.375);
  });
  test('skin: an armature follows the skeleton from its root and moves the surface', () => {
    const { armature, groups } = skinArmature(createMesh([[0, 0, 0], [0, 0, 1], [0, 0, 2], [1, 0, 2]], [], { loose: [[0, 1], [1, 2], [1, 3]], skinRoot: { 0: 1 } }), new Set(['Bone']));
    assert.deepEqual(armature.bones.map((b) => [b.name, b.parent]), [['Bone.001', null], ['Bone.002', 0], ['Bone.003', 0]]);
    assert.deepEqual(groups.map((g) => Object.keys(g.w).map(Number)), [[0, 1], [1, 2], [1, 3]]);
    const ctx = ctxWith('mesh.primitive_plane_add', {});
    const obj = activeObject(ctx.doc);
    obj.data = createMesh([[0, 0, 0], [0, 0, 1], [0, 0, 2]], [], { loose: [[0, 1], [1, 2]], skinRoot: { 0: 1 } });
    run(ctx, 'object.modifier_add', { type: 'SKIN' });
    run(ctx, 'object.skin_armature_create');
    const rig = activeObject(ctx.doc);
    assert.equal(rig.type, 'ARMATURE');
    assert.deepEqual(obj.modifiers.map((m) => [m.type, m.object ?? null]), [['SKIN', null], ['ARMATURE', rig.id]]);
    const still = evaluatedMesh(ctx.doc, obj).verts;
    rig.data.bones[1].pose.quaternion = [Math.cos(Math.PI / 6), 0.5, 0, 0];
    const by = evaluatedMesh(ctx.doc, obj).verts.map((v, i) => v3.dist(v, still[i]));
    assert.ok(Math.max(...by) > 0.4 && Math.min(...by) < 1e-9, 'the tip moves and the foot stays');
  });
  test('skin: the edit mode operators mark the chosen vertices', () => {
    const ctx = ctxWith('mesh.primitive_plane_add', {});
    const obj = activeObject(ctx.doc);
    obj.data = star([1, 0, 0], [-1, 0, 0], [0, 1, 0]);
    run(ctx, 'object.modifier_add', { type: 'SKIN' });
    run(ctx, 'object.mode_set', { mode: 'EDIT' });
    obj.data.selV = [0];
    run(ctx, 'mesh.skin_root_mark');
    run(ctx, 'mesh.skin_loose_mark_clear', { action: 'MARK' });
    assert.deepEqual([obj.data.skinRoot, obj.data.skinLoose], [{ 0: 1 }, { 0: 1 }]);
    run(ctx, 'mesh.skin_loose_mark_clear', { action: 'CLEAR' });
    run(ctx, 'transform.skin_resize', { x: 2, y: 1 });
    assert.deepEqual([obj.data.skinLoose, obj.data.skin[0]], [{}, [0.5, 0.25]]);
  });
});

describe('local dynamic topology', () => {
  const stroke = { radius: 0.3, strength: 0.5 };
  test('dyntopo: a dab takes as long on a big mesh as on a small one', () => {
    const time = (subdivisions) => {
      const live = new LiveMesh(icoSphereMesh(subdivisions, 1));
      const dabs = [];
      for (let i = 0; i < 24; i++) {
        const center = [Math.cos(i * 0.7) * 0.8, Math.sin(i * 0.7) * 0.8, 0.6];
        const start = performance.now();
        live.refine(center, 0.08, 0.02, {});
        live.dab('DRAW', center, { radius: 0.08, strength: 0.3 });
        dabs.push(performance.now() - start);
      }
      return dabs.sort((x, y) => x - y)[12];
    };
    time(5);
    const [small, big] = [time(6), time(8)]; // 20,480 and 327,680 triangles
    assert.ok(big < small * 4 + 10, `${small.toFixed(1)} ms, and ${big.toFixed(1)} ms with 16 times the triangles`);
  });
  test('dyntopo: splits near the brush, leaves the rest, and stays closed', () => {
    const mesh = icoSphereMesh(3, 1);
    const [faces, far] = [mesh.faces.length, mesh.verts.filter((v) => v[2] < 0).map((v) => v.join())];
    const live = new LiveMesh(mesh);
    for (let i = 0; i < 5; i++) { live.refine([0, 0, 1], 0.3, 0.05, {}); live.dab('DRAW', [0, 0, 1], stroke); }
    live.begin();
    live.store();
    assert.ok(mesh.faces.length > faces && isManifold(mesh));
    const now = new Set(mesh.verts.map((v) => v.join()));
    assert.ok(far.every((v) => now.has(v)));
  });
  test('dyntopo: subdivide only never removes, collapse only never adds', () => {
    const plain = icoSphereMesh(4, 1).faces.length;
    const count = (subdivide, collapse, detail) => { const live = new LiveMesh(icoSphereMesh(4, 1)); live.refine([0, 0, 1], 0.5, detail, { subdivide, collapse }); live.begin(); live.store(); return live.mesh.faces.length; };
    assert.ok(count(true, false, 0.05) > plain);
    assert.equal(count(true, false, 1), plain);
    assert.ok(count(false, true, 0.4) < plain);
    assert.equal(count(false, true, 0.001), plain);
  });
  test('dyntopo: detail from a length, from the screen and from the brush', () => {
    const settings = { detail: 0.1, detailPixels: 12, detailPercent: 50 };
    near(dyntopoDetail({ ...settings, detailMode: 'CONSTANT' }, 0.4, 0.01), 0.1, 1e-12);
    near(dyntopoDetail({ ...settings, detailMode: 'RELATIVE' }, 0.4, 0.01), 0.12, 1e-12);
    near(dyntopoDetail({ ...settings, detailMode: 'BRUSH' }, 0.4, 0.01), 0.2, 1e-12);
  });
  test('dyntopo: flood fill brings the whole mesh to one size', () => {
    const mesh = cubeMesh(2);
    detailFloodFill(mesh, 0.25);
    assert.ok(longestEdge(mesh) <= 0.25 + 1e-9 && isManifold(mesh));
    near(signedVolume(mesh), 8, 1e-9);
    const ctx = ctxWith('mesh.primitive_cube_add', {});
    run(ctx, 'object.mode_set', { mode: 'SCULPT' });
    run(ctx, 'sculpt.detail_flood_fill', { size: 0.5 });
    assert.ok(longestEdge(activeObject(ctx.doc).data) <= 0.5 + 1e-9);
  });
  test('dyntopo: the live mesh brushes as the plain one does', () => {
    for (const brush of ['DRAW', 'CLAY', 'SMOOTH', 'INFLATE', 'FLATTEN']) {
      const plain = icoSphereMesh(4, 1);
      const live = new LiveMesh(cloneMesh(plain));
      for (const x of [-0.1, 0, 0.1]) { const at = v3.norm([x, 0, 1]); sculptDab(plain, brush, at, stroke); live.dab(brush, at, stroke); }
      live.begin();
      live.store();
      assert.ok(apart(plain.verts, live.mesh.verts) < 2e-3, brush);
    }
  });
});

describe('trimmed NURBS surfaces', () => {
  const flat = () => { const d = nurbsPrimitive('PATCH'); d.points = d.points.map(([x, y, , ...w]) => [x, y, 0, ...w]); return d; };
  const full = areaOf(surfaceToMesh(flat()));
  const square = (size, center = [0.5, 0.5]) => trimShape('SQUARE', center, [size, size]);
  const cut = (...trims) => areaOf(surfaceToMesh({ ...flat(), trims }));
  test('trim: a hole, what it takes out and an island add up', () => {
    const [hole, keep] = [cut({ kind: 'HOLE', points: square(0.25) }), cut({ kind: 'KEEP', points: square(0.25) })];
    assert.ok(hole < full && keep < full);
    near(hole + keep, full, 1e-9);
    near(cut({ kind: 'HOLE', points: square(0.25) }, { kind: 'ISLAND', points: square(0.1) }), hole + cut({ kind: 'KEEP', points: square(0.1) }), 1e-9);
    near(cut({ kind: 'HOLE', points: square(0.25), show: false }), full, 1e-9);
  });
  test('trim: the border follows the curve and nothing hangs loose', () => {
    const mesh = surfaceToMesh({ ...flat(), trims: [{ kind: 'HOLE', points: trimShape('CIRCLE', [0.5, 0.5], [0.2, 0.2], 48) }] });
    const uses = new Map();
    for (const f of mesh.faces) f.forEach((a, i) => { const b = f[(i + 1) % f.length]; const k = a < b ? `${a}_${b}` : `${b}_${a}`; uses.set(k, (uses.get(k) ?? 0) + 1); });
    const ends = new Map();
    for (const [k, n] of uses) { assert.ok(n <= 2); if (n === 1) for (const v of k.split('_')) ends.set(v, (ends.get(v) ?? 0) + 1); }
    assert.ok([...ends.values()].every((n) => n === 2), 'every border is a closed line');
    for (const uv of mesh.uvs) for (const [u, v] of uv) assert.ok(Math.hypot(u - 0.5, v - 0.5) > 0.2 * Math.cos(Math.PI / 48) - 1e-6, 'no corner inside the hole');
  });
  test('trim: a curve over the seam of a closed surface cuts as it does elsewhere', () => {
    const at = (u) => areaOf(surfaceToMesh({ ...nurbsPrimitive('CYLINDER'), trims: [{ kind: 'HOLE', points: trimShape('SQUARE', [u, 0.5], [0.125, 0.2]) }] }));
    near(at(0), at(0.5), 1e-6);
  });
  test('trim: a circle laid on a flat surface cuts a circle', () => {
    const line = Array.from({ length: 64 }, (_, i) => { const a = (i / 64) * Math.PI * 2; return [Math.cos(a) * 0.4, Math.sin(a) * 0.4, 1]; });
    const uv = projectOnSurface(flat(), line, [0, 0, 1]);
    near(full - cut({ kind: 'HOLE', points: uv }), 32 * 0.4 ** 2 * Math.sin(Math.PI / 32), 1e-3);
    assert.equal(projectOnSurface(flat(), line.map(([x, y, z]) => [x + 50, y, z]), [0, 0, 1]), null, 'beside the surface there is nothing to meet');
  });
  test('trim: made from a curve object, kept in the file, and gone when removed', () => {
    const ctx = ctxWith('mesh.primitive_nurbs_surface_add', { kind: 'PATCH' });
    const obj = activeObject(ctx.doc);
    Object.assign(obj, { location: [3, 1, 0], rotation: [0, 0, 30], scale: [2, 1, 1] });
    const whole = evaluatedMesh(ctx.doc, obj);
    run(ctx, 'object.curve_add', { kind: 'CIRCLE' });
    const curve = activeObject(ctx.doc);
    Object.assign(curve, { location: [3, 1, 4], scale: [0.3, 0.3, 0.3] });
    ctx.doc.activeId = obj.id;
    ctx.doc.selected = [curve.id, obj.id];
    for (const method of ['NEAREST', 'PROJECT']) run(ctx, 'surface.trim_from_curve', { method, kind: 'HOLE' });
    assert.equal(obj.data.trims.length, 2);
    const again = deserialize(serialize(ctx.doc));
    const loaded = again.objects.find((o) => o.id === obj.id);
    apart(loaded.data.trims[1].points.map((p) => [...p, 0]), obj.data.trims[1].points.map((p) => [...p, 0]));
    assert.ok(areaOf(evaluatedMesh(again, loaded)) < areaOf(whole) - 0.05);
    run(ctx, 'surface.trim_remove', { index: 0 });
    run(ctx, 'surface.trim_remove');
    assert.deepEqual(evaluatedMesh(ctx.doc, obj).verts, whole.verts);
    curve.data.splines[0].cyclic = false;
    refuses(ctx, 'surface.trim_from_curve', 'TRIM_OPEN', {});
    ctx.doc.selected = [obj.id];
    refuses(ctx, 'surface.trim_from_curve', 'TRIM_PICK', {});
    run(ctx, 'surface.trim_add', { shape: 'SQUARE', kind: 'KEEP' });
    assert.equal(obj.data.trims[0].kind, 'KEEP');
  });
});
