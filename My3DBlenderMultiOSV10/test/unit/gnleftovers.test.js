// Geometry nodes: what was left over from the comparison with the reference, each with its own cases, and pins read from a .blend file.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { importBlendScene } from '../../src/core/blendscene.js';
import { createDocument, evaluatedMesh } from '../../src/core/doc.js';
import { meshFromLists } from '../../src/core/gn/geometry.js';
import { gizmoShown } from '../../src/core/gn/gizmos.js';
import { wholeHull } from '../../src/core/gn/hull.js';
import { lastRun } from '../../src/core/gn/scene.js';
import { distanceBlock } from '../../src/core/gn/volumes.js';
import { blackbody } from '../../src/core/nodes-shade.js';
import { parseFont, registerFont } from '../../src/core/ttf.js';
import { differs, digest, runCase, stage } from './gnwitness.js';
import data from './gnleftovers.data.js';
import { pins } from './gnpins.data.js';

const LOOSE = /ConvexHull|FillCurve|VolumeToMesh/;
const there = stage(data); const byId = new Map(data.cases.map((c) => [c.id, c]));
const check = (re) => {
  const list = data.cases.filter((c) => re.test(c.id)); assert.ok(list.length, String(re)); const wrong = [];
  for (const c of list) { const loose = LOOSE.test(c.node ?? ''); const d = differs(runCase(there, c).map((x) => digest(x, loose)), c.want); if (d) wrong.push(`${c.id}: ${d}`); }
  assert.deepEqual(wrong, []);
};

describe('geometry nodes: what was left over', () => {
  test('a matrix hashes to the same whole number as in the reference, to its last bit', () => check(/hash_/));
  test('circles and stars have the reference\'s single precision places', () => check(/^(ci|st)\d/));
  test('curves filled with holes, crossings, open lines and loose points', () => check(/^(h\dN|h\dT|l\w[NT]|fill|fc)/));
  test('convex hulls of up to 1500 points have the reference\'s faces', () => check(/^hu/));
  test('grease pencil to curves: layers chosen, and their values in the order they come out', () => check(/^g2cs/));
  test('splitting grease pencil into instances is refused with a warning', () => check(/^gps/));
  test('points merged inside instances round byte colours down', () => check(/^nest_pmerge/));
  test('a filleted curve is drawn as the reference draws it', () => check(/^pf_/));
  test('meshes as distances: every voxel of bands 2 to 8 wide', () => check(/^(Base|Cube)0|^ms_base/));
  test('spheres as distances: no voxel keeps the distance of a far triangle', () => check(/^sp/));
  test('normals given freely, as long as they are, and the ways old files ask for', () => check(/^(ln|nn|ld)_/));
  test('distances joined with a grid of other voxels', () => check(/^bo_/));
  test('volumes to meshes with blocks joined: adaptivity 0.01 to 1', () => check(/^(n_|s1|s\.|r_|vm_)/));
  test('black bodies glow in the reference\'s colours', () => {
    check(/^bb/);
    for (const [k, want] of [[500, [5.413265, 0, 0]], [20000, [0.826289, 0.994509, 1.566308]]]) blackbody(k).forEach((x, i) => assert.ok(Math.abs(x - want[i]) < 1e-5, `${k} K: ${blackbody(k)}`));
  });

  const arial = 'C:/Windows/Fonts/arial.ttf';
  test('text as curves, with the same font file as the reference had', { skip: !existsSync(arial) && 'needs Arial' }, () => {
    registerFont('Arial', parseFont(new Uint8Array(readFileSync(arial)))); check(/^txt/);
  });

  test('a hull holds every point, and its faces close up', () => {
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const points = Array.from({ length: 600 }, () => [rnd() * 2 - 1, rnd() * 3, rnd() - 0.5]); const hull = wholeHull(points); const sides = new Map();
    for (const f of hull.faces) f.forEach((a, i) => { const b = f[(i + 1) % f.length]; sides.set(`${a},${b}`, (sides.get(`${a},${b}`) ?? 0) + 1); });
    for (const [k, n] of sides) { assert.equal(n, 1, k); assert.ok(sides.has(k.split(',').reverse().join()), k); }
    assert.equal(hull.verts.length - sides.size / 2 + hull.faces.length, 2);
    assert.equal(wholeHull([[0, 0, 0], [1, 0, 0], [0, 1, 0]]), null, 'flat points have none');
  });

  test('distances of a ball: close everywhere in a wide band, none lost, none kept from a far triangle', () => {
    const [n, r] = [48, 9.3]; const p = []; const faces = []; // a ball of rings
    for (let i = 0; i <= n; i++) for (let j = 0; j < n; j++) { const [a, b] = [(i / n) * Math.PI, (j / n) * 2 * Math.PI]; p.push(r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r * Math.cos(a)); if (i < n) faces.push([i * n + j, (i + 1) * n + j, (i + 1) * n + ((j + 1) % n), i * n + ((j + 1) % n)]); }
    const b = distanceBlock(meshFromLists(p, faces, []), Float64Array.from(p), 5, 5); let [worst, active] = [0, 0];
    for (let z = 0, c = 0; z < b.n[2]; z++) for (let y = 0; y < b.n[1]; y++) for (let x = 0; x < b.n[0]; x++, c++) { const want = Math.hypot(x + b.min[0], y + b.min[1], z + b.min[2]) - r; if (b.mask[c]) { active++; worst = Math.max(worst, Math.abs(b.data[c] - want)); } else assert.ok(Math.abs(want) > 4, `${want} is inside the band`); }
    assert.ok(active > 9000 && worst < 0.06, `${active} cells, worst ${worst}`);
  });
});

test('pins on gizmo values are read from a .blend file, and show the gizmo when nothing is picked', () => {
  const doc = createDocument(); importBlendScene(doc, new Uint8Array(gunzipSync(Buffer.from(pins, 'base64'))));
  const obj = doc.objects.find((o) => o.name === 'O'); const mod = obj.modifiers.find((m) => m.graph); const gizmos = mod.graph.nodes.filter((n) => n.type.startsWith('GIZMO_'));
  assert.deepEqual(gizmos.map((n) => [n.type, n.values.pinned === true]), ['LINEAR', 'DIAL', 'TRANSFORM'].flatMap((k) => [[`GIZMO_${k}`, false], [`GIZMO_${k}`, true]]));
  const saved = JSON.parse(JSON.stringify(mod.graph)).nodes.filter((n) => n.values.pinned).length; assert.equal(saved, 3);
  evaluatedMesh(doc, obj); const shown = lastRun(mod).gizmos.filter((g) => gizmoShown(g, mod, { active: false, picked: new Set() }));
  assert.deepEqual(shown.map((g) => g.node).sort(), gizmos.filter((n) => n.values.pinned).map((n) => n.id).sort());
});
