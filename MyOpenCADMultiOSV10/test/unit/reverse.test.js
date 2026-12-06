// Reverse engineering: least-squares fits recover the parameters of noisy synthetic planes, spheres, cylinders and
// cones (residuals near the noise), B-spline surfaces approximate a wavy patch, Delaunay reconstruction, and the
// workbench's objects (fits from clouds and mesh regions, mesh to solid, segmentation, sections, points).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/part.js';
import '../../src/wb/mesh.js';
import '../../src/wb/points.js';
import '../../src/wb/reverse.js';
import { packPoints } from '../../src/wb/points.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { fitPlane, fitSphere, fitCylinder, fitCone, fitBSplineSurface, delaunay2, reconstructSurface, basis, unit, add, mul, dot, sub, len } from '../../src/wb/reverse-fit.js';
import ICONS from '../../src/icons-wb/arch.js';

before(async () => { await loadKernel(); });

// A repeatable random source and Gaussian noise.
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const NOISE = 0.02;
const noisy = (p) => p.map((v) => v + NOISE * gauss());
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (± ${tol})`);
const parallel = (a, b, tol = 1e-3) => near(Math.abs(dot(unit(a), unit(b))), 1, tol);

test('a noisy plane: its normal and the residuals', () => {
  const n = unit([1, -2, 4]); const [u, v] = basis(n); const o = [3, 4, 5];
  const pts = Array.from({ length: 800 }, () => noisy(add(o, add(mul(u, 40 * rnd() - 20), mul(v, 30 * rnd() - 15)))));
  const f = fitPlane(pts);
  parallel(f.normal, n, 1e-5);
  near(dot(sub(f.origin, o), n), 0, 0.01);
  near(f.rms, NOISE, 0.004); assert.ok(f.max < 6 * NOISE);
});

test('a noisy part of a sphere', () => {
  const c = [10, -5, 2]; const r = 25;
  const pts = Array.from({ length: 1500 }, () => { const z = rnd() * 1.2 - 0.2; const a = rnd() * 2 * Math.PI; const s = Math.sqrt(1 - z * z); return noisy(add(c, [r * s * Math.cos(a), r * s * Math.sin(a), r * z])); });
  const f = fitSphere(pts);
  near(f.radius, r, 0.01); for (let k = 0; k < 3; k++) near(f.center[k], c[k], 0.01);
  near(f.rms, NOISE, 0.004);
});

test('a noisy 200° arc of a tilted cylinder', () => {
  const axis = unit([1, 2, 3]); const [u, v] = basis(axis); const b = [5, -3, 2]; const r = 7;
  const pts = Array.from({ length: 2000 }, () => { const a = rnd() * 3.5; const t = rnd() * 30; return noisy(add(add(b, mul(axis, t)), add(mul(u, r * Math.cos(a)), mul(v, r * Math.sin(a))))); });
  const f = fitCylinder(pts);
  near(f.radius, r, 0.01); parallel(f.axis, axis, 1e-5); near(f.length, 30, 0.1);
  // The fitted axis passes through the true one.
  const w = sub(f.base, b); near(len(sub(w, mul(axis, dot(w, axis)))), 0, 0.01);
  near(f.rms, NOISE, 0.004);
});

test('a noisy cone: apex, axis and half angle', () => {
  const axis = unit([0, 1, 1]); const [u, v] = basis(axis); const apex = [1, 1, 1]; const alpha = (20 * Math.PI) / 180;
  const pts = Array.from({ length: 2000 }, () => { const t = 5 + rnd() * 20; const a = rnd() * 2 * Math.PI; const r = t * Math.tan(alpha); return noisy(add(add(apex, mul(axis, t)), add(mul(u, r * Math.cos(a)), mul(v, r * Math.sin(a))))); });
  const f = fitCone(pts);
  near(f.angle, 20, 0.05); parallel(f.axis, axis, 1e-4); near(dot(f.axis, axis), 1, 1e-3);
  for (let k = 0; k < 3; k++) near(f.apex[k], apex[k], 0.05);
  near(f.radius2, 25 * Math.tan(alpha), 0.05);
  near(f.rms, NOISE, 0.004);
});

test('a B-spline surface approximates a wavy patch to the noise', () => {
  const pts = Array.from({ length: 2000 }, () => { const x = rnd() * 100; const y = rnd() * 80; return noisy([x, y, 5 * Math.sin(x / 20) * Math.cos(y / 25)]); });
  const f = fitBSplineSurface(pts, { nu: 8, nv: 8, degree: 3 });
  assert.ok(f.rms < 2 * NOISE, `rms ${f.rms}`);
  assert.equal(f.poles.length, 8); assert.equal(f.poles[0].length, 8);
  const coarse = fitBSplineSurface(pts, { nu: 2, nv: 2, degree: 1 });
  assert.ok(coarse.rms > 1, 'a flat patch cannot follow the waves');
});

test('Delaunay triangles and a reconstructed height-field surface', () => {
  const grid = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) grid.push([i, j]);
  const tris = delaunay2(grid);
  assert.equal(tris.length, 2 * 4 * 3);
  const pts = Array.from({ length: 900 }, () => { const x = rnd() * 50; const y = rnd() * 50; return [x, y, Math.sin(x / 10)]; });
  const m = reconstructSurface(pts);
  assert.ok(m.triangles.length / 3 > 1600, `${m.triangles.length / 3} triangles`);
});

const newDoc = () => { const d = new CadDocument({ name: 'T' }); d.kernel = rep; d.language = 'en'; return d; };
const addObj = (doc, type, props = {}) => doc.addObject(type, { props }).name;
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); }

test('fits of a cloud and of a mesh region become shapes with their residuals', async () => {
  const doc = newDoc();
  const cloud = [];
  for (let i = 0; i < 3000; i++) { const a = rnd() * 2 * Math.PI; const z = rnd() * 20; cloud.push(...noisy([5 * Math.cos(a), 5 * Math.sin(a), z])); }
  const pc = addObj(doc, 'points.feature', packPoints(Float32Array.from(cloud)));
  const cyl = addObj(doc, 'rev.fit', { Source: pc, Kind: 'Cylinder' });
  const sphere = addObj(doc, 'part.sphere', { Radius: 8, Placement: { base: [50, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const box = addObj(doc, 'part.box', { Length: 10, Width: 10, Height: 10, Placement: { base: [100, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const sph = addObj(doc, 'rev.fit', { Source: sphere, Kind: 'Sphere' });
  // The top face of the box only: a region around its middle.
  const top = addObj(doc, 'rev.fit', { Source: box, Kind: 'Plane', RegionCenter: [105, 5, 10], RegionRadius: 4 });
  const surf = addObj(doc, 'rev.bspline', { Source: pc, RegionCenter: [5, 0, 10], RegionRadius: 4, PolesU: 4, PolesV: 4 });
  await build(doc);
  const c = doc.get(cyl).props;
  near(c.Radius, 5, 0.01); parallel(c.Axis, [0, 0, 1], 1e-4); near(c.Rms, NOISE, 0.005);
  near(doc.results.get(cyl).info.rms, c.Rms, 1e-6);
  const s = doc.get(sph).props;
  near(s.Radius, 8, 0.05); near(s.Center[0], 50, 0.05);
  const t = doc.get(top).props;
  parallel(t.Axis, [0, 0, 1], 1e-9); near(t.Center[2], 10, 1e-6); near(t.Rms, 0, 1e-6);
  assert.ok(rep().measureArea(doc.results.get(top).shape) > 0);
  assert.ok(doc.results.get(surf).shape.faces.length === 1);
  assert.ok(doc.get(surf).props.Rms < 0.1);
});

test('mesh to solid, segmentation, sections and points of a mesh', async () => {
  const doc = newDoc();
  const box = addObj(doc, 'part.box', { Length: 20, Width: 10, Height: 5 });
  const hole = addObj(doc, 'part.cylinder', { Radius: 2, Height: 10, Placement: { base: [10, 5, -1], axis: [0, 0, 1], angle: 0 } });
  const cut = addObj(doc, 'part.cut', { Base: box, Tool: hole });
  const solid = addObj(doc, 'rev.meshToShape', { Source: cut });
  const seg = addObj(doc, 'rev.segment', { Source: cut });
  const sec = addObj(doc, 'rev.section', { Source: cut, Axis: 'Z', Count: 3 });
  const pts = addObj(doc, 'rev.points', { Source: cut, Mode: 'Centroids' });
  await build(doc);
  const exact = 20 * 10 * 5 - Math.PI * 4 * 5;
  near(rep().measureVolume(doc.results.get(solid).shape), exact, 0.01 * exact);
  const info = doc.results.get(solid).info;
  assert.equal(info.planes, 6); assert.equal(info.cylinders, 1); assert.equal(info.exactCylinders, 1);
  const sr = doc.results.get(seg);
  assert.equal(sr.segments.planes, 6); assert.equal(sr.segments.cylinders, 1);
  assert.equal(sr.mesh.colors.length, sr.mesh.vertices.length);
  const sc = doc.results.get(sec);
  // Each of the three cuts: the outline and the hole.
  assert.equal(sc.info.curves, 6); assert.equal(sc.info.closed, 6);
  near(sc.info.length, 3 * (60 + 2 * Math.PI * 2), 0.5);
  assert.equal(doc.results.get(pts).info.count, doc.results.get(seg).mesh.triangles.length / 3);
});

test('the reverse engineering workbench: commands with their own icons', () => {
  const wb = WORKBENCHES.get('reverse');
  assert.equal(wb.order, 57); assert.equal(wb.icon, 'revWorkbench');
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('rev.'));
  assert.ok(ids.length >= 11);
  const icons = ids.map((id) => COMMANDS.get(id).icon);
  assert.equal(new Set(icons).size, icons.length);
  for (const id of ids) { const c = COMMANDS.get(id); assert.ok(c.icon.startsWith('rev') && ICONS[c.icon], id); assert.ok(/[가-힣]/.test(c.ko) && !/[가-힣]/.test(c.en), id); }
});
