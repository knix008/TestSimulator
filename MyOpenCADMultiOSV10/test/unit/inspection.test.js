// Inspection workbench: deviations of clouds, meshes and shapes from a reference (checked against known
// geometry and a brute-force search), statistics and colours, the detailed geometry check, section and inertia
// properties, and the commands.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { COMMANDS, workbench, command } from '../../src/wb/registry.js';
import { hasIcon } from '../../src/icons.js';
import '../../src/wb/std.js';
import '../../src/wb/part.js';
import '../../src/wb/mesh.js';
import { packPoints } from '../../src/wb/points.js';
import { deviationCsv } from '../../src/wb/inspection.js';
import { triangleTree, deviationStats, deviationColor, checkShape, sectionProperties } from '../../src/wb/inspection-geom.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'I' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); return r; }
const add = (doc, type, props = {}) => doc.addObject(type, { props }).name;

/** Points on spheres of the given radii (Fibonacci spiral). */
function spherePoints(radii, each = 200) {
  const out = [];
  for (const r of radii) for (let i = 0; i < each; i++) {
    const z = 1 - (2 * (i + 0.5)) / each; const s = Math.sqrt(1 - z * z); const a = i * 2.399963;
    out.push(r * s * Math.cos(a), r * s * Math.sin(a), r * z);
  }
  return Float32Array.from(out);
}

function fakeApp(doc, { selection = [], form = {} } = {}) {
  const app = {
    sel: selection.map((s) => (typeof s === 'string' ? { obj: s, sub: '' } : s)), reports: [], saved: [],
    hasDoc: () => true, doc: () => doc, lang: () => 'en', R: rep,
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))], selection: () => app.sel,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    transact: (label, fn) => doc.transact(label, fn), recompute: () => doc.recompute(),
    report: (t, k) => app.reports.push([t, k]), notify: () => {},
    form: async ({ fields }) => ({ ...Object.fromEntries(fields.map((f) => [f.key, f.value])), ...form }),
    create: async (type, { props }) => doc.addObject(type, { props }).name,
    saveFile: async (name, data) => { app.saved.push({ name, data }); return name; },
  };
  return app;
}

test('point cloud against a sphere: signed distances, statistics and colours', async () => {
  const doc = newDoc();
  const ref = add(doc, 'part.sphere', { Radius: 10 });
  const cloud = add(doc, 'points.feature', packPoints(spherePoints([10.5, 9.7])));
  const dev = add(doc, 'ins.deviation', { Source: cloud, Reference: ref, Tolerance: 0.05 });
  await build(doc);
  const r = doc.results.get(dev);
  assert.equal(r.deviations.length, 400);
  for (let i = 0; i < 200; i++) near(r.deviations[i], 0.5, 0.02);
  for (let i = 200; i < 400; i++) near(r.deviations[i], -0.3, 0.02);
  near(r.stats.max, 0.5, 0.02); near(r.stats.min, -0.3, 0.02); near(r.stats.mean, 0.1, 0.02);
  assert.equal(r.stats.inTolerance, 0);
  // Markers: 6 corners per point, coloured red outside and blue inside.
  assert.equal(r.mesh.vertices.length, 400 * 18);
  assert.equal(r.mesh.colors.length, r.mesh.vertices.length);
  assert.ok(r.mesh.colors[0] > 0.8 && r.mesh.colors[2] < 0.3, 'outside is red');
  assert.ok(r.mesh.colors[200 * 18 + 2] > 0.5, 'inside is blue');
  assert.equal(doc.get(cloud).view.Visibility, true);
  // Unsigned: everything positive.
  doc.setProp(dev, 'Signed', false);
  await build(doc);
  assert.ok(doc.results.get(dev).stats.min > 0.25);
});

test('mesh against a shape: the vertices carry colours; a shape against itself is near zero', async () => {
  const doc = newDoc();
  const mesh = add(doc, 'mesh.cube', { Length: 10, Width: 10, Height: 10 });
  const lower = add(doc, 'part.box', { Length: 10, Width: 10, Height: 9 });
  const dev = add(doc, 'ins.deviation', { Source: mesh, Reference: lower });
  const s1 = add(doc, 'part.sphere', { Radius: 10 });
  const s2 = add(doc, 'part.sphere', { Radius: 10 });
  const self = add(doc, 'ins.deviation', { Source: s1, Reference: s2 });
  await build(doc);
  const r = doc.results.get(dev);
  assert.equal(r.mesh.colors.length, r.mesh.vertices.length);
  assert.deepEqual([...r.mesh.triangles], [...doc.results.get(mesh).mesh.triangles]);
  near(r.stats.max, 1, 1e-6); near(r.stats.min, 0, 1e-6);
  assert.ok(doc.results.get(self).stats.absMax < 0.05);
});

test('the triangle tree finds the same nearest distance as a brute-force search', () => {
  const R = rep();
  const shape = R.makeCylinder(4, 9).fuse(R.makeBox([-2, -2, 6], [6, 3, 12]));
  const m = shape.mesh({ tolerance: 0.1, angularTolerance: 0.3 });
  const tree = triangleTree(m);
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 60; k++) {
    const p = [rnd() * 24 - 12, rnd() * 24 - 12, rnd() * 24 - 6];
    let best = Infinity;
    // Brute force: sample each triangle densely enough for a loose comparison, plus the tree result as a bound.
    const T = m.triangles; const V = m.vertices;
    for (let t = 0; t < T.length; t += 3) {
      for (const [a, b, c] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]]) {
        const q = [0, 1, 2].map((i) => a * V[3 * T[t] + i] + b * V[3 * T[t + 1] + i] + c * V[3 * T[t + 2] + i]);
        best = Math.min(best, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
      }
    }
    const got = tree.nearest(p).unsigned;
    assert.ok(got <= best + 1e-9, `tree ${got} > sampled ${best}`);
    assert.ok(got >= best - 3, 'close to the sampled distance');
  }
  // Inside the solid the sign is negative.
  assert.ok(tree.nearest([0, 0, 3]).distance < 0);
  assert.ok(tree.nearest([20, 0, 3]).distance > 0);
});

test('statistics, histogram and the colour map', () => {
  const s = deviationStats([-1, 0, 0.5, 1, 2], { tolerance: 0.6, bins: 3 });
  assert.equal(s.count, 5); assert.equal(s.min, -1); assert.equal(s.max, 2); near(s.mean, 0.5);
  near(s.inTolerance, 0.4);
  assert.deepEqual(s.histogram.map((h) => h.count), [1, 2, 2]);
  assert.deepEqual(deviationColor(0.01, 1, 0.05), [0.2, 0.75, 0.3]);
  assert.ok(deviationColor(1, 1)[0] > 0.9 && deviationColor(-1, 1)[2] > 0.9);
  assert.match(deviationCsv([1, 2, 3], [0.25]), /^x,y,z,deviation\r\n1,2,3,0\.25\r\n$/);
});

test('geometry check: solids have no free edges, an open face has its boundary free, small edges are found', () => {
  const R = rep();
  const box = checkShape(R, R.makeBox([0, 0, 0], [10, 10, 10]));
  assert.ok(box.valid);
  assert.deepEqual([box.solids, box.faces, box.edges, box.vertices, box.freeEdges.length], [1, 6, 12, 8, 0]);
  const cyl = checkShape(R, R.makeCylinder(3, 5));
  assert.equal(cyl.freeEdges.length, 0, 'the seam is used twice');
  const face = checkShape(R, R.makeBox([0, 0, 0], [10, 10, 10]).faces[0]);
  assert.equal(face.freeEdges.length, 4);
  const tiny = checkShape(R, R.makeBox([0, 0, 0], [10, 10, 0.005]), { smallEdge: 0.01 });
  assert.equal(tiny.smallEdges.length, 4);
});

test('section properties of a rectangle and inertia of a solid', () => {
  const R = rep();
  const face = R.makeBox([0, 0, 0], [20, 10, 1]).faces.find((f) => f.normalAt(f.center).z > 0.9);
  const p = sectionProperties(R, face, [1, 0, 0], [0, 1, 0]);
  near(p.area, 200, 1e-9);
  assert.deepEqual(p.centroid.map((v) => Math.round(v * 1e9) / 1e9), [10, 5, 1]);
  near(p.Iu, (20 * 10 ** 3) / 12, 1e-6);
  near(p.Iv, (10 * 20 ** 3) / 12, 1e-6);
  near(p.Iuv, 0, 1e-6);
  near(p.polar, p.Iu + p.Iv, 1e-9);
});

test('inspection commands through a stand-in app', async () => {
  const doc = newDoc();
  const ref = add(doc, 'part.sphere', { Radius: 10 });
  const cloud = add(doc, 'points.feature', packPoints(spherePoints([10.2], 50)));
  const plate = add(doc, 'part.box', { Length: 20, Width: 10, Height: 2 });
  await build(doc);
  const app = fakeApp(doc, { selection: [cloud, ref] });
  assert.ok(command('ins.deviation').enabled(app));
  const dev = await command('ins.deviation').run(app);
  assert.deepEqual([doc.get(dev).props.Source, doc.get(dev).props.Reference], [cloud, ref]);
  await build(doc);
  app.sel = [{ obj: dev, sub: '' }];
  const stats = command('ins.stats').run(app);
  near(stats[0].mean, 0.2, 0.02);
  assert.ok(app.reports.some(([t]) => /RMS/.test(t)));
  await command('ins.exportCsv').run(app);
  assert.equal(app.saved[0].data.split('\r\n').length, 52);
  app.sel = [{ obj: plate, sub: '' }];
  const inertia = await command('ins.inertia').run(app);
  near(inertia[0].mass, 400 * 7850e-9, 1e-12);
  near(inertia[0].principal[0], (inertia[0].mass * (10 ** 2 + 2 ** 2)) / 12, 1e-9);
  const checks = await command('ins.check').run(app);
  assert.equal(doc.results.get(checks[0]).check.freeEdges.length, 0);
  const top = `Face${doc.results.get(plate).shape.faces.findIndex((f) => f.normalAt(f.center).z > 0.9) + 1}`;
  app.sel = [{ obj: plate, sub: top }];
  const sec = command('ins.sectionProps').run(app);
  near(sec[0].area, 200, 1e-9);
  near(Math.max(sec[0].Iu, sec[0].Iv), (10 * 20 ** 3) / 12, 1e-6);
});

test('the inspection workbench: commands, icons and texts', () => {
  const wb = workbench('inspection');
  assert.equal(wb.order, 90);
  assert.equal(wb.icon, 'insWorkbench');
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('ins.'));
  assert.equal(ids.length, 6);
  for (const id of ids) {
    const c = command(id);
    assert.ok(c.icon.startsWith('ins') && hasIcon(c.icon), `${id}: ${c.icon}`);
    assert.ok(/[가-힣]/.test(c.ko) && c.en && c.tipKo && c.tipEn, `${id}: texts`);
  }
  // Measuring stays in the standard tools (not repeated here).
  assert.ok(COMMANDS.has('tools.measure') && COMMANDS.has('tools.massProps'));
});
