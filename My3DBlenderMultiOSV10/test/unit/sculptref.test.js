// Sculpt-mode operators and strokes against the reference's own numbers (sculptref.data.js): masks, face sets, hiding, filters, trims, slices,
// extracting, projecting, the slide brush and cloth.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Matrix4 } from 'three';
import { ESSENTIAL_BRUSHES, paintOf, setBrushValue } from '../../src/core/brushes.js';
import { localView } from '../../src/core/brushview.js';
import { createDefaultScene } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { ClothSheet } from '../../src/core/clothsheet.js';
import { LiveMesh } from '../../src/core/sculptmesh.js';
import { JOBS, MESHES, STROKES, VIEW } from './sculptref.data.js';
import { measure, runJob, viewOf } from './sculptref.run.js';
import { VIEW as GROUND } from './paint2.data.js';

const view = viewOf(VIEW);
function check(pattern) {
  const jobs = JOBS.filter((j) => pattern.test(j.name));
  assert.ok(jobs.length > 0);
  for (const job of jobs) {
    const mesh = MESHES[job.mesh];
    const got = measure(job, mesh, runJob(job, mesh, view));
    assert.equal(got.failed, 0, `${job.name}: an operator failed`);
    for (const [key, room] of Object.entries(job.tol)) assert.ok(got[key] <= room + 1e-9, `${job.name} ${key}: ${got[key]} (may be ${room})`);
  }
  return jobs.length;
}

describe('sculpt operators as the reference', () => {
  test('masks: box, line, lasso and polyline gestures, flood fill, mask filters, boundary and cavity masks as in the reference', () => {
    assert.ok(check(/^(mask|cube|flood|filter|bound(?!set)|cavity)/) >= 30);
  });
  test('face sets: drawn by gestures, made from mask or visibility, set up by loose parts, normals or borders, and edited as in the reference', () => {
    assert.ok(check(/^(fs|create|init|edit|boundset)/) >= 20);
  });
  test('hiding by box and line, by mask, growing, shrinking, inverting and showing as in the reference', () => {
    assert.ok(check(/^(hide|vis3)/) >= 9);
  });
  test('mesh filters of every kind, with masks, axes and shape preservation, as in the reference', () => {
    assert.ok(check(/^mf/) >= 25);
  });
  test('trims, slices, extracting, projecting and symmetrizing leave the reference\'s shapes', () => {
    assert.ok(check(/^(trim|slice|extract|proj|symm)/) >= 18);
  });
});

describe('sculpt strokes as the reference', () => {
  const matrix = (rows) => new Matrix4().set(...rows.flat());
  const world = matrix(GROUND.world);
  const e = world.clone().invert().elements;
  const z = GROUND.V[2].slice(0, 3);
  const way = [0, 1, 2].map((k) => e[k] * z[0] + e[4 + k] * z[1] + e[8 + k] * z[2]);
  const l = Math.hypot(...way);
  const seen = localView(matrix(GROUND.P).multiply(world), GROUND.width, GROUND.height, way.map((x) => x / l));
  const N = GROUND.N;
  const ground = { verts: [], faces: [] };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const [x, y] = [-1 + (2 * i) / (N - 1), -1 + (2 * j) / (N - 1)]; ground.verts.push([x, y, 0.12 * Math.sin(4 * x + 1) * Math.cos(3 * y)]); }
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) { const q = j * N + i; ground.faces.push([q, q + 1, q + N + 1, q + N]); }
  const stroke = (c) => {
    const doc = createDefaultScene();
    const obj = doc.objects.find((o) => o.type === 'MESH');
    Object.assign(obj.data, { uvs: null, faceMat: null, loose: [], smooth: true }, structuredClone(ground));
    Object.assign(obj, { loc: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], modifiers: [] });
    doc.activeId = obj.id;
    doc.selected = [obj.id];
    doc.mode = 'SCULPT';
    Object.assign(paintOf(doc).unified, { useSize: false, useStrength: false, useColor: false, useWeight: false });
    paintOf(doc).active.SCULPT = ESSENTIAL_BRUSHES.find((b) => b.mode === 'SCULPT' && b.values.type === c.type).id;
    const values = { direction: 'ADD', strength: 0.5, pressureStrength: false, pressureSize: false, hardness: 0, autoSmooth: 0, normalRadius: 0.5, areaRadius: 0.5, curvePreset: 'SMOOTH', tipRoundness: 0.5, accumulate: false, strokeMethod: 'DOTS', adjustStrength: false, inputSamples: 1, size: c.size, lockSize: 'VIEW', ...c.set };
    for (const [key, value] of Object.entries(values)) setBrushValue(doc, 'SCULPT', key, value);
    run({ doc, images: {}, paintView: () => seen }, 'sculpt.brush_stroke', { stroke: c.mouse.map((mouse) => ({ mouse, pressure: 1 })), override_location: true });
    return obj.data;
  };
  const near = (pattern, least) => {
    const cases = STROKES.filter((c) => pattern.test(c.name));
    assert.ok(cases.length >= least);
    for (const c of cases) {
      const mesh = stroke(c);
      const err = Math.max(...c.at.map(([v, ...p]) => Math.max(...p.map((x, k) => Math.abs(x - mesh.verts[v][k])))));
      assert.ok(err <= c.most * c.room + 1e-5, `${c.name}: ${err} of ${c.most}`);
    }
  };
  test('the slide brush drags, pinches and expands as the reference, dab after dab', () => near(/^c25 /, 9));
  test('cloth: every way to deform, mass, damping, plasticity, falloff, size and simulation area as in the reference', () => near(/^c1[67] /, 25));
});

test('cloth works only on what moves, and comes out as when it works on everything', () => {
  const n = 40;
  const verts = [];
  const faces = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) verts.push([i / n, j / n, 0.05 * Math.sin(i / 5)]);
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const q = j * n + i; faces.push([q, q + 1, q + n + 1, q + n]); }
  const sheets = [0, 1].map(() => {
    const live = new LiveMesh({ verts, faces, smooth: true });
    const sheet = new ClothSheet(live, { damping: 0.05 });
    sheet.take(verts.map((_, v) => v), () => 1, (v) => Math.max(0, 1 - Math.hypot(verts[v][0] - 0.5, verts[v][1] - 0.5) * 2));
    return { live, sheet };
  });
  // The second works on every vertex all the time, as before.
  const all = sheets[1].sheet;
  all.trace = -1;
  verts.forEach((_, v) => all.stir(v));
  for (let step = 0; step < 8; step++) {
    for (const { sheet } of sheets) {
      for (let v = 0; v < verts.length; v++) if (Math.hypot(verts[v][0] - 0.5, verts[v][1] - 0.5) < 0.1) sheet.push(v, 0.3, 0, 0.2);
      if (step === 3) sheet.stretch(820, 0.01);
      sheet.step();
    }
  }
  let most = 0;
  for (let i = 0; i < verts.length * 3; i++) most = Math.max(most, Math.abs(sheets[0].sheet.pos[i] - all.pos[i]));
  assert.ok(most < 1e-7, `apart by ${most}`);
  assert.ok(sheets[0].sheet.moving.size < verts.length, 'what lies still is left alone');
});
