// Surface reconstruction from point clouds: normals (PCA + spanning-tree orientation), ball pivoting, the closed
// Poisson-style implicit surface (sphere and torus: small error, every edge on exactly two triangles, the right
// genus), statistical outlier removal, voxel downsampling, a 50k-point timing guard and the workbench objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/mesh.js';
import '../../src/wb/points.js';
import '../../src/wb/reverse.js';
import { packPoints } from '../../src/wb/points.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { toneOf } from '../../src/icon-tones.js';
import { KdTree, estimateNormals, ballPivot, poissonReconstruct, removeOutliers, voxelDownsample, reconJob, meanSpacing } from '../../src/wb/reverse-recon.js';

let seed = 11;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const NOISE = 0.1;
const C = [3, -2, 1];
const R = 20;

/** n points on a sphere of radius R around C, radial noise NOISE. */
function sphereCloud(n, noise = NOISE) {
  const P = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const z = 2 * rnd() - 1; const a = 2 * Math.PI * rnd(); const s = Math.sqrt(1 - z * z); const r = R + noise * gauss();
    P.set([C[0] + r * s * Math.cos(a), C[1] + r * s * Math.sin(a), C[2] + r * z], 3 * i);
  }
  return P;
}
/** n points on a torus (ring 20, tube 6) about the z axis, evenly by area. */
function torusCloud(n, noise = NOISE) {
  const P = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    let u; let v;
    do { u = 2 * Math.PI * rnd(); v = 2 * Math.PI * rnd(); } while (rnd() > (20 + 6 * Math.cos(v)) / 26);
    const r = 6 + noise * gauss();
    P.set([(20 + r * Math.cos(v)) * Math.cos(u), (20 + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v)], 3 * i);
  }
  return P;
}
const sphereDistance = (x, y, z) => Math.abs(Math.hypot(x - C[0], y - C[1], z - C[2]) - R);
const torusDistance = (x, y, z) => Math.abs(Math.hypot(Math.hypot(x, y) - 20, z) - 6);

/** Mean distance of a mesh's vertices and of its triangle centres to a true surface. */
function meanDistance(mesh, dist) {
  const V = mesh.vertices; const T = mesh.triangles;
  let s = 0;
  for (let i = 0; i < V.length; i += 3) s += dist(V[i], V[i + 1], V[i + 2]);
  let t = 0;
  for (let k = 0; k < T.length; k += 3) {
    const a = 3 * T[k]; const b = 3 * T[k + 1]; const c = 3 * T[k + 2];
    t += dist((V[a] + V[b] + V[c]) / 3, (V[a + 1] + V[b + 1] + V[c + 1]) / 3, (V[a + 2] + V[b + 2] + V[c + 2]) / 3);
  }
  return { vertices: s / (V.length / 3), centres: t / (T.length / 3) };
}
/** Edge use counts: { edges, notTwo (edges not on exactly two triangles), sameWay (edges used twice the same way) }. */
function edgeUse(T) {
  const m = new Map(); let sameWay = 0;
  for (let k = 0; k < T.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = T[k + j]; const b = T[k + ((j + 1) % 3)];
    const key = Math.min(a, b) * 4294967296 + Math.max(a, b);
    const e = m.get(key) ?? { n: 0, fwd: 0 };
    e.n++; if (a < b) e.fwd++;
    m.set(key, e);
  }
  let notTwo = 0;
  for (const e of m.values()) { if (e.n !== 2) notTwo++; else if (e.fwd !== 1) sameWay++; }
  return { edges: m.size, notTwo, sameWay };
}
function volume(mesh) {
  const V = mesh.vertices; const T = mesh.triangles; let s = 0;
  for (let k = 0; k < T.length; k += 3) {
    const a = 3 * T[k]; const b = 3 * T[k + 1]; const c = 3 * T[k + 2];
    s += V[a] * (V[b + 1] * V[c + 2] - V[b + 2] * V[c + 1]) - V[a + 1] * (V[b] * V[c + 2] - V[b + 2] * V[c]) + V[a + 2] * (V[b] * V[c + 1] - V[b + 1] * V[c]);
  }
  return s / 6;
}
const used = (T) => new Set(T).size;

test('k-d tree: nearest neighbours and radius queries agree with brute force', () => {
  const P = sphereCloud(2000);
  const tree = new KdTree(P);
  const I = new Int32Array(8); const D = new Float64Array(8);
  for (const q of [0, 17, 999, 1500]) {
    const x = P[3 * q]; const y = P[3 * q + 1]; const z = P[3 * q + 2];
    const all = Array.from({ length: 2000 }, (_, i) => [(P[3 * i] - x) ** 2 + (P[3 * i + 1] - y) ** 2 + (P[3 * i + 2] - z) ** 2, i]).filter(([, i]) => i !== q).sort((a, b) => a[0] - b[0]);
    const c = tree.knn(x, y, z, 8, I, D, q);
    assert.equal(c, 8);
    assert.deepEqual([...I].sort((a, b) => a - b), all.slice(0, 8).map(([, i]) => i).sort((a, b) => a - b));
    const within = tree.radius(x, y, z, 3).slice().sort((a, b) => a - b);
    assert.deepEqual(within, all.filter(([d]) => d <= 9).map(([, i]) => i).concat(q).sort((a, b) => a - b));
  }
});

test('normals of a noisy sphere: square to the surface, all outward; flip turns them inward', () => {
  const P = sphereCloud(5000);
  const est = estimateNormals(P, { k: 12 });
  let out = 0; let align = 0;
  for (let i = 0; i < 5000; i++) {
    const d = [P[3 * i] - C[0], P[3 * i + 1] - C[1], P[3 * i + 2] - C[2]]; const l = Math.hypot(...d);
    const c = (d[0] * est.normals[3 * i] + d[1] * est.normals[3 * i + 1] + d[2] * est.normals[3 * i + 2]) / l;
    if (c > 0) out++;
    align += Math.abs(c);
  }
  assert.equal(out, 5000, `${5000 - out} normals point inward`);
  assert.ok(align / 5000 > 0.98, `mean |cos| ${align / 5000}`);
  assert.equal(est.parts, 1);
  near(est.spacing, meanSpacing(P), 0.05 * est.spacing);
  const inward = estimateNormals(P, { k: 12, flip: true });
  for (let i = 0; i < 30; i++) assert.ok(inward.normals[3 * i] * est.normals[3 * i] + inward.normals[3 * i + 1] * est.normals[3 * i + 1] + inward.normals[3 * i + 2] * est.normals[3 * i + 2] < -0.999);
});

function near(a, b, tol) { assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (± ${tol})`); }

test('a noisy sphere (r 20, 5000 points): ball pivoting and the closed Poisson-style surface', () => {
  const P = sphereCloud(5000);
  const est = estimateNormals(P);
  const bp = ballPivot(P, est.normals, { tree: est.tree, spacing: est.spacing });
  const bpErr = meanDistance(bp, sphereDistance);
  assert.ok(bp.triangles.length / 3 > 8000, `${bp.triangles.length / 3} ball-pivoting triangles`);
  assert.ok(bpErr.vertices < 0.3 && bpErr.centres < 0.3, `ball pivoting mean distance ${JSON.stringify(bpErr)}`);
  const bpEdges = edgeUse(bp.triangles);
  assert.equal(bpEdges.sameWay, 0, 'ball pivoting: neighbouring triangles face the same way');
  assert.ok(bp.openEdges > 0 && bp.openEdges < 0.1 * bpEdges.edges, `${bp.openEdges} open edges of ${bpEdges.edges}`);
  const ps = poissonReconstruct(P, est.normals, { depth: 6, area: est.area, spacing: est.spacing });
  const psErr = meanDistance(ps, sphereDistance);
  assert.ok(psErr.vertices < 0.3 && psErr.centres < 0.3, `Poisson mean distance ${JSON.stringify(psErr)}`);
  const e = edgeUse(ps.triangles);
  assert.equal(e.notTwo, 0, 'watertight: every edge on exactly two triangles');
  assert.equal(e.sameWay, 0, 'consistently oriented');
  // A sphere: Euler characteristic 2, the volume of the ball, facing outward.
  assert.equal(used(ps.triangles) - e.edges + ps.triangles.length / 3, 2);
  near(volume(ps), (4 / 3) * Math.PI * R ** 3, 0.02 * (4 / 3) * Math.PI * R ** 3);
});

test('a torus (implicit surface): closed, genus one, close to the true surface', () => {
  const P = torusCloud(6000);
  const est = estimateNormals(P);
  const ps = poissonReconstruct(P, est.normals, { depth: 6, area: est.area, spacing: est.spacing });
  const err = meanDistance(ps, torusDistance);
  assert.ok(err.vertices < 0.3 && err.centres < 0.3, `mean distance ${JSON.stringify(err)}`);
  const e = edgeUse(ps.triangles);
  assert.equal(e.notTwo, 0, 'every edge on exactly two triangles');
  assert.equal(e.sameWay, 0);
  assert.equal(used(ps.triangles) - e.edges + ps.triangles.length / 3, 0, 'Euler characteristic of a torus');
  const exact = 2 * Math.PI ** 2 * 20 * 36;
  near(volume(ps), exact, 0.03 * exact);
});

test('trimming opens the implicit surface where there are no points (a half sphere)', () => {
  const P = sphereCloud(5000);
  const half = [];
  for (let i = 0; i < P.length; i += 3) if (P[i + 2] > C[2]) half.push(P[i], P[i + 1], P[i + 2]);
  const H = Float32Array.from(half);
  const est = estimateNormals(H);
  const closed = poissonReconstruct(H, est.normals, { depth: 5, area: est.area, spacing: est.spacing });
  assert.equal(edgeUse(closed.triangles).notTwo, 0, 'closed without trimming');
  const open = poissonReconstruct(H, est.normals, { depth: 5, area: est.area, spacing: est.spacing, trim: 0.25 });
  assert.ok(open.trimmed > 0 && edgeUse(open.triangles).notTwo > 0, 'trimmed: open');
  let low = 0;
  for (let i = 2; i < open.vertices.length; i += 3) if (open.vertices[i] < C[2] - 5) low++;
  assert.equal(low, 0, 'nothing left far below the points');
});

test('statistical outlier removal drops injected far points and keeps the surface', () => {
  const S = sphereCloud(3000);
  const far = [];
  for (let i = 0; i < 40; i++) { const d = [gauss(), gauss(), gauss()]; const l = Math.hypot(...d); const r = 30 + 30 * rnd(); far.push(C[0] + (r * d[0]) / l, C[1] + (r * d[1]) / l, C[2] + (r * d[2]) / l); }
  const P = new Float32Array(S.length + far.length); P.set(S); P.set(far, S.length);
  const out = removeOutliers(P, { k: 16, ratio: 2 });
  for (let i = 3000; i < 3040; i++) assert.equal(out.keep[i], 0, `far point ${i - 3000} kept`);
  const lost = 3000 - out.keep.slice(0, 3000).reduce((s, v) => s + v, 0);
  assert.ok(lost < 0.02 * 3000, `${lost} surface points removed`);
  assert.equal(out.points.length / 3, 3040 - out.removed);
});

test('voxel downsampling: one averaged point (and colour) per occupied cube', () => {
  const P = Float32Array.from([0.1, 0.1, 0.1, 0.3, 0.3, 0.3, 5.1, 0, 0, 5.4, 0.2, 0, 9, 9, 9]);
  const colors = Uint8Array.from([0, 0, 0, 200, 100, 50, 10, 10, 10, 30, 30, 30, 255, 255, 255]);
  const out = voxelDownsample(P, 1, colors);
  assert.equal(out.count, 3);
  const pts = Array.from({ length: 3 }, (_, i) => [...out.points.slice(3 * i, 3 * i + 3)].map((v) => Math.round(v * 100) / 100));
  assert.deepEqual(pts, [[0.2, 0.2, 0.2], [5.25, 0.1, 0], [9, 9, 9]]);
  assert.deepEqual([...out.colors.slice(0, 3)], [100, 50, 25]);
  const big = sphereCloud(20000);
  const d = voxelDownsample(big, 2);
  assert.ok(d.count < 4000 && d.count > 800, `${d.count} points`);
});

test('timing: 50 000 points — normals, ball pivoting and the implicit surface each well under 10 s', () => {
  const P = sphereCloud(50000, 0.03);
  let t = Date.now();
  const bp = reconJob({ kind: 'ballPivot', points: P });
  const tb = Date.now() - t;
  t = Date.now();
  const ps = reconJob({ kind: 'poisson', points: P, options: { depth: 6 } });
  const tp = Date.now() - t;
  assert.ok(tb < 10000, `ball pivoting took ${tb} ms`);
  assert.ok(tp < 10000, `Poisson-style surface took ${tp} ms`);
  assert.ok(bp.triangles.length / 3 > 50000, `${bp.triangles.length / 3} triangles`);
  assert.equal(edgeUse(ps.triangles).notTwo, 0);
  assert.ok(meanDistance(ps, sphereDistance).vertices < 0.1);
});

const newDoc = () => { const d = new CadDocument({ name: 'T' }); d.language = 'en'; return d; };

test('workbench objects: clean, downsample, normals, ball pivoting and Poisson from a cloud', async () => {
  const doc = newDoc();
  const S = sphereCloud(3000);
  const P = new Float32Array(S.length + 30); P.set(S);
  for (let i = 0; i < 10; i++) P.set([60 + i, -60, 40 - i], S.length + 3 * i);
  const pc = doc.addObject('points.feature', { props: packPoints(P) }).name;
  const clean = doc.addObject('rev.outliers', { props: { Source: pc } }).name;
  const thin = doc.addObject('rev.downsample', { props: { Source: clean, VoxelSize: 1 } }).name;
  const nrm = doc.addObject('rev.normals', { props: { Source: clean } }).name;
  const bp = doc.addObject('rev.ballPivot', { props: { Source: nrm } }).name;
  const ps = doc.addObject('rev.poisson', { props: { Source: nrm, Depth: 5 } }).name;
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  assert.equal(doc.get(clean).props.Removed, 10);
  assert.ok(doc.results.get(thin).info.count < 3000);
  const n = doc.results.get(nrm);
  assert.equal(n.normals.length, n.pointsFlat.length);
  assert.ok(n.lines[0].segments.length > 0);
  const m = doc.results.get(bp);
  assert.ok(m.mesh.triangles.length / 3 > 4000);
  assert.equal(doc.get(bp).props.OpenEdges, m.reconstruction.openEdges);
  const q = doc.results.get(ps);
  assert.equal(edgeUse(q.mesh.triangles).notTwo, 0);
  assert.ok(meanDistance(q.mesh, sphereDistance).vertices < 0.3);
  assert.equal(q.reconstruction.method, 'poisson');
  // Flipping the normals turns the closed surface inside out.
  doc.setProp(ps, 'Flip', true);
  await doc.recompute();
  assert.ok(volume(doc.results.get(ps).mesh) < 0);
});

test('the new commands have their own pictures in distinct colours', () => {
  const ids = ['rev.normals', 'rev.ballPivot', 'rev.poisson', 'rev.outliers', 'rev.downsample'];
  const icons = ids.map((id) => COMMANDS.get(id)?.icon);
  assert.equal(new Set(icons).size, ids.length);
  assert.equal(new Set(icons.map(toneOf)).size, ids.length, icons.map((i) => `${i}:${toneOf(i)}`).join(' '));
  for (const id of ids) { const c = COMMANDS.get(id); assert.ok(/[가-힣]/.test(c.ko) && !/[가-힣]/.test(c.en) && c.tipKo && c.tipEn, id); }
});
