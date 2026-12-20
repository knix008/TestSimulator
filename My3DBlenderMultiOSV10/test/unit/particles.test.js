// Particles that act on each other, hair that swings, and normals edited corner by corner.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { activeObject, addObject, createDefaultScene, setFrame } from '../../src/core/doc.js';
import { insertKey } from '../../src/core/anim.js';
import { run } from '../../src/core/ops.js';
import { cubeMesh, faceNormal, planeMesh, v3 } from '../../src/core/mesh.js';
import { bakeParticles, defaultParticles, particlesAt } from '../../src/core/physics.js';

const scene = () => { const doc = createDefaultScene(); doc.objects = []; return doc; };
const emitterOf = (doc, sys, extra = {}) => { const o = addObject(doc, { type: 'MESH', name: 'E', data: planeMesh(1), ...extra }); o.particles = [sys]; return o; };

describe('particles together', () => {
  test('keyed ones pass through each target in turn, at any frame', () => {
    const doc = scene();
    const a = addObject(doc, { type: 'EMPTY', name: 'A', location: [5, 0, 0] });
    const b = addObject(doc, { type: 'MESH', name: 'B', data: cubeMesh(1), location: [5, 5, 0] });
    const sys = { ...defaultParticles(), physics: 'KEYED', keys: [a.id, b.id], count: 20, frameStart: 1, frameEnd: 1, lifetime: 40 };
    const emitter = emitterOf(doc, sys);
    assert.ok(particlesAt(doc, emitter, sys, 1).every((p) => Math.hypot(p[0], p[1]) < 1));
    assert.ok(particlesAt(doc, emitter, sys, 21).every((p) => v3.dist(p, [5, 0, 0]) < 1e-6));
    const last = particlesAt(doc, emitter, sys, 41);
    assert.ok(last.every((p) => Math.max(Math.abs(p[0] - 5), Math.abs(p[1] - 5), Math.abs(p[2])) < 0.5001));
    assert.ok(new Set(last.map(String)).size > 15, 'each at its own place on the surface');
  });
  test('a flock keeps apart, comes to fly one way, and goes to its goal', () => {
    const doc = scene();
    const sys = { ...defaultParticles(), physics: 'BOIDS', count: 40, frameStart: 1, frameEnd: 1, lifetime: 500, velocity: 1, randomVelocity: 2, boidDistance: 1.5 };
    const emitter = emitterOf(doc, sys);
    assert.deepEqual(particlesAt(doc, emitter, sys, 50), particlesAt(doc, emitter, sys, 1), 'not baked: they wait');
    const agree = (frame) => {
      const [p, q] = [particlesAt(doc, emitter, sys, frame), particlesAt(doc, emitter, sys, frame + 1)];
      const ways = p.map((x, i) => v3.norm(v3.sub(q[i], x)));
      return v3.len(v3.mul(ways.reduce((s, w) => v3.add(s, w), [0, 0, 0]), 1 / ways.length));
    };
    bakeParticles(doc, emitter, sys, { end: 100 });
    assert.ok(agree(90) > 0.8 && agree(90) > agree(2), `${agree(2)} then ${agree(90)}`);
    const late = particlesAt(doc, emitter, sys, 90);
    let least = Infinity;
    late.forEach((p, i) => late.forEach((q, j) => { if (i < j) least = Math.min(least, v3.dist(p, q)); }));
    assert.ok(least > 0.05, `nearest two: ${least}`);
    const goal = addObject(doc, { type: 'EMPTY', name: 'G', location: [0, 12, 0] });
    sys.goal = goal.id;
    bakeParticles(doc, emitter, sys, { end: 200 });
    const there = particlesAt(doc, emitter, sys, 200);
    assert.ok(v3.dist(v3.mul(there.reduce((s, p) => v3.add(s, p), [0, 0, 0]), 1 / there.length), [0, 12, 0]) < 3);
  });
  test('in a corner every wall holds, not only the first', () => {
    const doc = scene();
    const side = (location, rotation) => { const o = addObject(doc, { type: 'MESH', name: 'W', data: planeMesh(6), location, rotation }); o.collision = { friction: 0, bounce: 0 }; };
    side([0, 0, 0], [0, 0, 0]); side([1, 0, 0], [0, -90, 0]);
    doc.gravity = [5, 0, -9.8];
    const sys = { ...defaultParticles(), count: 30, frameStart: 1, frameEnd: 1, lifetime: 500, velocity: 0, randomVelocity: 0, size: 0.02, bounce: 0 };
    const emitter = emitterOf(doc, sys, { location: [0, 0, 0.3] });
    bakeParticles(doc, emitter, sys, { end: 120 });
    assert.ok(particlesAt(doc, emitter, sys, 120).every((p) => p[2] > 0 && p[0] < 1 && p[0] > 0.9));
  });
  test('liquid fills a box instead of lying in one layer', () => {
    const doc = scene();
    // A pit of five walls, facing in.
    const wall = (location, rotation) => { const o = addObject(doc, { type: 'MESH', name: 'W', data: planeMesh(6), location, rotation }); o.collision = { friction: 0, bounce: 0 }; };
    wall([0, 0, 0], [0, 0, 0]); wall([0.6, 0, 0], [0, -90, 0]); wall([-0.6, 0, 0], [0, 90, 0]); wall([0, 0.6, 0], [90, 0, 0]); wall([0, -0.6, 0], [-90, 0, 0]);
    const height = (physics) => {
      const sys = { ...defaultParticles(), physics, count: 300, frameStart: 1, frameEnd: 20, lifetime: 500, velocity: 0, randomVelocity: 0.1, size: 0.02, bounce: 0, fluidRadius: 0.25 };
      const emitter = emitterOf(doc, sys, { location: [0, 0, 1] });
      bakeParticles(doc, emitter, sys, { end: 80 });
      const list = particlesAt(doc, emitter, sys, 80);
      assert.equal(list.length, 300);
      assert.ok(list.every((p) => p[2] > -0.05 && Math.abs(p[0]) < 0.7 && Math.abs(p[1]) < 0.7), 'kept inside');
      doc.objects.splice(doc.objects.indexOf(emitter), 1);
      return list.map((p) => p[2]).sort((x, y) => x - y)[270];
    };
    const [dry, wet] = [height('NEWTON'), height('FLUID')];
    assert.ok(dry < 0.05 && wet > 0.12, `${dry} against ${wet}`);
  });
  test('hair swings behind a moving head and keeps its length', () => {
    const doc = scene();
    const sys = { ...defaultParticles(), kind: 'HAIR', hairDynamics: true, hairStiffness: 0.05, count: 10, hairLength: 1, hairSegments: 5, gravity: 0 };
    const head = emitterOf(doc, sys);
    insertKey(head, 'location.0', 1, 0, 'LINEAR');
    insertKey(head, 'location.0', 20, 6, 'LINEAR');
    setFrame(doc, 1);
    bakeParticles(doc, head, sys, { start: 1, end: 40, setFrame });
    assert.equal(doc.frame, 1, 'the frame is put back');
    const strand = (frame) => particlesAt(doc, head, sys, frame)[0];
    const lean = (frame) => strand(frame).at(-1)[0] - strand(frame)[0][0];
    assert.ok(Math.abs(lean(1)) < 1e-6 && lean(12) < -0.2, `${lean(12)}`);
    assert.ok(Math.abs(strand(20)[0][0] - strand(1)[0][0] - 6) < 1e-6, 'the root stays on the head');
    for (const f of [5, 20, 40]) for (let i = 1; i <= 5; i++) assert.ok(Math.abs(v3.dist(strand(f)[i], strand(f)[i - 1]) - 0.2) < 0.03);
  });
});

describe('normals', () => {
  const edit = () => { const ctx = { doc: createDefaultScene(), notify() {} }; run(ctx, 'object.editmode_toggle'); return { ctx, mesh: activeObject(ctx.doc).data }; };
  const pick = (mesh, f) => { mesh.selMode = 'face'; mesh.selF = [f]; mesh.selV = [...mesh.faces[f]]; };
  test('corner by corner: only the corners of the chosen faces change', () => {
    const { ctx, mesh } = edit();
    pick(mesh, 0);
    run(ctx, 'mesh.normals_set', { corners: 'FACE', direction: [1, 2, 2] });
    mesh.cornerNormals.forEach((list, f) => list.forEach((n) => assert.ok(v3.dist(n, f === 0 ? [1 / 3, 2 / 3, 2 / 3] : faceNormal(mesh, mesh.faces[f])) < 1e-9)));
    run(ctx, 'mesh.normals_set', { corners: 'VERTEX', direction: [0, 0, 1] });
    const there = new Set(mesh.faces[0]);
    mesh.faces.forEach((face, f) => face.forEach((v, k) => assert.equal(v3.dist(mesh.cornerNormals[f][k], [0, 0, 1]) < 1e-9, there.has(v) || faceNormal(mesh, face)[2] === 1)));
    run(ctx, 'mesh.normals_rotate', { corners: 'FACE', axis: 'X', angle: 90 });
    assert.ok(v3.dist(mesh.cornerNormals[0][0], [0, -1, 0]) < 1e-9);
  });
  test('merging, splitting, smoothing and resetting', () => {
    const { ctx, mesh } = edit();
    mesh.selMode = 'vert'; mesh.selV = mesh.verts.map((_, i) => i);
    run(ctx, 'mesh.normals_average', {});
    mesh.faces.forEach((face, f) => face.forEach((v, k) => assert.ok(v3.dist(mesh.cornerNormals[f][k], v3.norm(mesh.verts[v])) < 1e-9, 'a cube\'s corners point outward')));
    run(ctx, 'mesh.normals_split', {});
    assert.ok(v3.dist(mesh.cornerNormals[2][1], faceNormal(mesh, mesh.faces[2])) < 1e-9);
    run(ctx, 'mesh.normals_smooth', { factor: 1 });
    assert.ok(v3.dist(mesh.cornerNormals[2][1], faceNormal(mesh, mesh.faces[2])) > 0.1);
    run(ctx, 'mesh.normals_reset', {});
    assert.ok(v3.dist(mesh.cornerNormals[2][1], faceNormal(mesh, mesh.faces[2])) < 1e-9);
  });
});
