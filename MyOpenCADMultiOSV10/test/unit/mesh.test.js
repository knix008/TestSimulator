// Mesh workbench: stored meshes, primitives, conversion to and from kernel solids, booleans, decimation, smoothing,
// repair tools, cross-sections, curvature and the commands.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { isValidShape } from '../../src/core/geom.js';
import '../../src/wb/part.js';
import '../../src/wb/mesh.js';
import '../../src/wb/mesh-more.js';
import '../../src/io/mesh-formats.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { TYPES } from '../../src/core/types.js';
import {
  packMesh, unpackMesh, meshVolume, analyseMesh, sphereMesh, boxMesh, torusMesh, subMesh, concatMeshes,
  boundaryLoops, fillHoles, repairMesh, harmonizeMesh, flipTriangles, splitComponents, curvatures,
} from '../../src/wb/mesh-kit.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'Test' }); d.kernel = rep; d.language = 'en'; return d; };
const close = (a, b, rel, what = '') => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${what} ${a} vs ${b} (±${rel * 100}%)`);
async function built(doc, name) {
  await doc.recompute();
  const r = doc.results.get(name);
  assert.ok(r && !r.error, `${name}: ${r?.error}`);
  return r;
}
const feature = (doc, mesh, props = {}) => doc.addObject('mesh.feature', { props: { Mesh: packMesh(mesh), ...props } });

test('base64 storage keeps the mesh exactly', () => {
  const m = sphereMesh(3, 16);
  const back = unpackMesh(JSON.parse(JSON.stringify(packMesh(m))));
  assert.deepEqual(Array.from(back.vertices), Array.from(m.vertices));
  assert.deepEqual(Array.from(back.triangles), Array.from(m.triangles));
});

test('mesh.feature: placement and scale; analysis of a closed mesh', async () => {
  const doc = newDoc();
  const o = feature(doc, boxMesh(1, 2, 3), { Scale: [2, 1, 1], Placement: { base: [5, 0, 0], axis: [0, 0, 1], angle: 90 } });
  const r = await built(doc, o.name);
  close(meshVolume(r.mesh), 12, 1e-6, 'volume');
  assert.equal(r.info.watertight, true); assert.equal(r.info.boundaryEdges, 0); assert.equal(r.info.components, 1);
  assert.equal(r.info.facets, 12); assert.equal(r.info.points, 8);
  close(r.info.BoundBox.XMin, 3, 1e-6, 'rotated'); close(r.info.BoundBox.YLength, 2, 1e-6, 'scaled X became Y');
});

test('primitives: volumes approach the exact ones', async () => {
  const doc = newDoc();
  const list = [
    ['mesh.cube', { Length: 2, Width: 3, Height: 4 }, 24, 1e-9],
    ['mesh.cylinder', { Radius: 2, Length: 5, Sampling: 128 }, Math.PI * 4 * 5, 0.002],
    ['mesh.cone', { Radius1: 2, Radius2: 0, Length: 6, Sampling: 128 }, Math.PI * 4 * 6 / 3, 0.002],
    ['mesh.sphere', { Radius: 3, Sampling: 128 }, (4 / 3) * Math.PI * 27, 0.003],
    ['mesh.ellipsoid', { Radius1: 1, Radius2: 2, Sampling: 128 }, (4 / 3) * Math.PI * 4, 0.003],
    ['mesh.torus', { Radius1: 5, Radius2: 1, Sampling: 128, SamplingTube: 64 }, 2 * Math.PI * Math.PI * 5, 0.003],
  ];
  for (const [type, props, exact, tol] of list) {
    const o = doc.addObject(type, { props });
    const r = await built(doc, o.name);
    close(meshVolume(r.mesh), exact, tol, type);
    assert.equal(r.info.watertight, true, `${type} closed`);
    assert.equal(r.info.orientationErrors, 0, `${type} oriented`);
  }
});

test('from shape: tessellation volume near the shape volume; back to a valid solid', async () => {
  const doc = newDoc();
  const cyl = doc.addObject('part.cylinder', { props: { Radius: 3, Height: 7 } });
  const m = doc.addObject('mesh.fromShape', { props: { Source: cyl.name, LinearDeflection: 0.01, AngularDeflection: 5 } });
  const r = await built(doc, m.name);
  close(meshVolume(r.mesh), Math.PI * 9 * 7, 0.005, 'tessellated volume');
  assert.equal(r.info.watertight, true);
  const s = doc.addObject('mesh.shapeFromMesh', { props: { Source: m.name } });
  const rs = await built(doc, s.name);
  assert.ok(isValidShape(rep(), rs.shape), 'valid solid');
  close(Math.abs(rep().measureVolume(rs.shape)), meshVolume(r.mesh), 1e-4, 'solid = mesh volume');
  // A part boolean on the converted solid works.
  const box = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 3, Placement: { base: [-5, -5, 0], axis: [0, 0, 1], angle: 0 } } });
  const cut = doc.addObject('part.cut', { props: { Base: s.name, Tool: box.name } });
  const rc = await built(doc, cut.name);
  close(Math.abs(rep().measureVolume(rc.shape)), meshVolume(r.mesh) * 4 / 7, 0.01, 'cut of converted solid');
});

test('booleans of meshes', async () => {
  const doc = newDoc();
  const a = doc.addObject('mesh.cube', { props: { Length: 10, Width: 10, Height: 10 } });
  const b = doc.addObject('mesh.cube', { props: { Length: 10, Width: 10, Height: 10, Placement: { base: [5, 5, 5], axis: [0, 0, 1], angle: 0 } } });
  const expect = { Union: 2000 - 125, Difference: 1000 - 125, Intersection: 125 };
  for (const [op, v] of Object.entries(expect)) {
    const o = doc.addObject('mesh.boolean', { props: { Operation: op, Base: a.name, Tools: [b.name] } });
    const r = await built(doc, o.name);
    close(meshVolume(r.mesh), v, 1e-5, op);
    assert.equal(r.info.watertight, true, op);
  }
  // A kernel shape as a tool (tessellated on the way).
  const sph = doc.addObject('part.sphere', { props: { Radius: 4 } });
  const o = doc.addObject('mesh.boolean', { props: { Operation: 'Difference', Base: a.name, Tools: [sph.name] } });
  const r = await built(doc, o.name);
  close(meshVolume(r.mesh), 1000 - (1 / 8) * (4 / 3) * Math.PI * 64, 0.01, 'box minus a sphere at its corner');
});

test('decimate: fewer facets, volume kept within a few percent (closed and open meshes)', async () => {
  const doc = newDoc();
  const s = doc.addObject('mesh.sphere', { props: { Radius: 10, Sampling: 96 } });
  const d = doc.addObject('mesh.decimate', { props: { Source: s.name, Reduction: 70 } });
  const rs = await built(doc, s.name); const rd = await built(doc, d.name);
  assert.ok(rd.info.facets <= rs.info.facets * 0.31, `${rd.info.facets} of ${rs.info.facets}`);
  assert.ok(rd.info.facets >= rs.info.facets * 0.2, `not too far: ${rd.info.facets}`);
  close(meshVolume(rd.mesh), meshVolume(rs.mesh), 0.03, 'decimated volume');
  assert.equal(rd.info.watertight, true);
  // An open mesh (the sphere without its top facets) goes through grid clustering.
  const open = subMesh(rs.mesh, (t) => t % 50 !== 0);
  const o = feature(doc, open);
  const od = doc.addObject('mesh.decimate', { props: { Source: o.name, Reduction: 50 } });
  const ro = await built(doc, od.name);
  assert.ok(ro.info.facets < open.triangles.length / 3 * 0.75, `open decimated ${ro.info.facets}`);
});

test('smooth: points and facets kept, a noisy sphere gets rounder; Taubin keeps the size', async () => {
  const doc = newDoc();
  const sph = sphereMesh(10, 48);
  const noisy = { ...sph, vertices: sph.vertices.map((v, i) => v + Math.sin(i * 12.9898) * 0.3) };
  const o = feature(doc, noisy);
  const rough = (m) => { let s = 0; for (let i = 0; i < m.vertices.length; i += 3) s += Math.abs(Math.hypot(m.vertices[i], m.vertices[i + 1], m.vertices[i + 2]) - 10); return s; };
  for (const method of ['Laplace', 'Taubin']) {
    const sm = doc.addObject('mesh.smooth', { props: { Source: o.name, Method: method, Iterations: 5 } });
    const r = await built(doc, sm.name);
    assert.equal(r.mesh.vertices.length, noisy.vertices.length, `${method} keeps points`);
    assert.equal(r.mesh.triangles.length, noisy.triangles.length, `${method} keeps facets`);
    if (method === 'Taubin') { assert.ok(rough(r.mesh) < rough(noisy) * 0.7, 'smoother'); close(meshVolume(r.mesh), meshVolume(sph), 0.05, 'Taubin volume'); }
  }
});

test('holes, harmonize, flip, repair, split, small pieces', async () => {
  const sph = sphereMesh(5, 32);
  // Holes: drop two facets far apart; two loops; filling closes it.
  const holed = subMesh(sph, (t) => t !== 10 && t !== 400);
  assert.equal(boundaryLoops(holed).length, 2);
  const { mesh: filled, filled: n } = fillHoles(holed);
  assert.equal(n, 2);
  const fi = analyseMesh(filled);
  assert.equal(fi.watertight, true); assert.equal(fi.orientationErrors, 0);
  close(meshVolume(filled), meshVolume(sph), 0.01, 'filled volume');
  // Harmonize: some facets turned over, all turned back and outward.
  const T = new Uint32Array(sph.triangles); for (let t = 0; t < T.length / 3; t += 3) { const x = T[3 * t + 1]; T[3 * t + 1] = T[3 * t + 2]; T[3 * t + 2] = x; }
  const messy = { ...sph, triangles: T };
  assert.ok(analyseMesh(messy).orientationErrors > 0);
  const h = harmonizeMesh(messy);
  assert.equal(analyseMesh(h).orientationErrors, 0); close(meshVolume(h), meshVolume(sph), 1e-9, 'outward');
  const inside = harmonizeMesh({ ...sph, triangles: flipTriangles(sph.triangles) });
  assert.ok(meshVolume(inside) > 0, 'inside-out mesh turned outward');
  // Repair: an unwelded facet soup with a duplicate and a degenerate facet.
  const V = []; const S = [];
  for (let i = 0; i < sph.triangles.length; i++) { const v = sph.triangles[i]; V.push(sph.vertices[3 * v], sph.vertices[3 * v + 1], sph.vertices[3 * v + 2]); S.push(i); }
  S.push(0, 1, 2, 0, 0, 1);
  const soup = { vertices: Float32Array.from(V), triangles: Uint32Array.from(S) };
  assert.ok(analyseMesh(soup).duplicatePoints > 0);
  const fixed = repairMesh(soup);
  assert.equal(fixed.mesh.triangles.length, sph.triangles.length);
  assert.equal(fixed.mesh.vertices.length, sph.vertices.length);
  assert.equal(analyseMesh(fixed.mesh).watertight, true);
  // Pieces.
  const two = concatMeshes([sph, boxMesh(1, 1, 1)]);
  const parts = splitComponents(two);
  assert.equal(parts.length, 2);
  const doc = newDoc();
  const o = feature(doc, two);
  const rc = doc.addObject('mesh.removeComponents', { props: { Source: o.name, MinFacets: 20 } });
  const r = await built(doc, rc.name);
  assert.equal(r.info.components, 1); assert.equal(r.info.facets, sph.triangles.length / 3);
  const fl = doc.addObject('mesh.flip', { props: { Source: o.name } });
  const rf = await built(doc, fl.name);
  close(meshVolume(rf.mesh), -meshVolume(two), 1e-9, 'flipped');
  const hm = doc.addObject('mesh.harmonize', { props: { Source: fl.name } });
  close(meshVolume((await built(doc, hm.name)).mesh), meshVolume(two), 1e-9, 'harmonized back');
  const fh = doc.addObject('mesh.fillHoles', { props: { Source: feature(doc, holed).name } });
  assert.equal((await built(doc, fh.name)).info.watertight, true);
});

test('cross-sections: circles of a sphere; curvature of a sphere is 1/r', async () => {
  const doc = newDoc();
  const s = doc.addObject('mesh.sphere', { props: { Radius: 5, Sampling: 96 } });
  const cs = doc.addObject('mesh.crossSections', { props: { Source: s.name, Axis: 'Z', Count: 5 } });
  const r = await built(doc, cs.name);
  assert.equal(r.lines.length, 5);
  for (const [i, l] of r.lines.entries()) {
    assert.equal(l.closed, true);
    const z = r.positions[i]; const radius = Math.sqrt(25 - z * z);
    for (const p of l.points) close(Math.hypot(p[0], p[1]), radius, 0.01, 'section radius');
  }
  const fixed = doc.addObject('mesh.crossSections', { props: { Source: s.name, Axis: 'X', Count: 3, Start: -2, End: 2 } });
  assert.deepEqual((await built(doc, fixed.name)).positions, [-2, 0, 2]);
  const cv = doc.addObject('mesh.curvature', { props: { Source: s.name, Type: 'Mean' } });
  const rc = await built(doc, cv.name);
  assert.equal(rc.mesh.colors.length, rc.mesh.vertices.length);
  close(rc.curvature.mean, 0.2, 0.03, 'mean curvature 1/r');
  close(rc.curvature.gaussianValues.reduce((a, b) => a + b, 0) / rc.curvature.gaussianValues.length, 0.04, 0.05, 'Gaussian 1/r²');
  // A torus has positive and negative Gaussian curvature.
  const k = curvatures(torusMesh(5, 1, 96, 48)).gaussian;
  assert.ok(Math.min(...k) < 0 && Math.max(...k) > 0);
});

test('commands: import, export, analyse, repair, split', async () => {
  const doc = newDoc();
  const reports = []; const saved = []; let selection = [];
  const ball = sphereMesh(1, 16);
  const moved = { ...ball, vertices: ball.vertices.map((v, i) => (i % 3 === 0 ? v + 5 : v)) };
  const stl = (await import('../../src/io/mesh-formats.js')).stlAscii([concatMeshes([boxMesh(1, 1, 1), moved])]);
  const app = {
    hasDoc: () => true, doc: () => doc, lang: () => 'en', selectedObjects: () => selection, hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    openFiles: async () => [{ name: 'parts.stl', bytes: new TextEncoder().encode(stl), text: () => stl }],
    saveFile: async (name, data, mime) => saved.push({ name, data, mime }), report: (t) => reports.push(t), notify: () => {},
    form: async ({ fields }) => ({ format: fields[0].options.find((o) => o.value === 'obj').value }),
    transact: (l, fn) => doc.transact(l, fn), recompute: () => doc.recompute(), select: (l) => { selection = l; },
    create: (type, { props }) => doc.addObject(type, { props }).name,
  };
  const made = await COMMANDS.get('mesh.import').run(app);
  assert.equal(made.length, 1);
  selection = made;
  const text = await COMMANDS.get('mesh.analyse').run(app);
  assert.match(text, /Components\s+2/); assert.match(text, /Watertight\s+yes/);
  const pieces = await COMMANDS.get('mesh.split').run(app);
  assert.equal(pieces.length, 2);
  assert.equal(doc.get(made[0]).view.Visibility, false);
  selection = [pieces[0]];
  await COMMANDS.get('mesh.export').run(app);
  assert.equal(saved[0].name.endsWith('.obj'), true); assert.match(saved[0].data, /^o /m);
  await COMMANDS.get('mesh.repair').run(app);
  assert.match(reports.at(-1), /removed/);
  // Undo takes the import back in one step.
  assert.ok(doc.undoStack.some((s) => /Import parts\.stl/.test(s.label)));
});

test('the workbench: types, commands and labels in both languages', () => {
  const wb = WORKBENCHES.get('mesh');
  assert.equal(wb.order, 50); assert.equal(wb.icon, 'wbMesh');
  for (const [id, t] of TYPES) if (id.startsWith('mesh.')) { assert.ok(t.ko && t.en, id); for (const p of t.props) assert.ok(p.ko && p.en, `${id}.${p.key}`); }
  for (const [id, c] of COMMANDS) if (id.startsWith('mesh.')) assert.ok(c.ko && c.en && c.icon, id);
  const used = wb.toolbars.flatMap((t) => t.items.flatMap((i) => (typeof i === 'string' ? [i] : i.flyout ?? []))).concat(wb.menus.flatMap((m) => m.items.flatMap((i) => (typeof i === 'string' ? [i] : i.sub?.items ?? [])))).filter((i) => i !== '-');
  for (const i of used) assert.ok(COMMANDS.has(i), i);
});
