// The physics that reach further: field shapes and curve guides, boid brains, hair shaped by hand, smoke and liquid in boxes that follow them,
// guided and pushed, and every kind of paint brush. Numbers marked "Blender" were measured in Blender 4.5.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { defaultBoidRule, defaultBoidState, defaultBoids } from '../../src/core/boids.js';
import { activeObject, addObject, createDocument, deserialize, evaluatedMesh, serialize, setFrame } from '../../src/core/doc.js';
import { brushPaint, encodeGreyPNG, paintSequence, rampAt } from '../../src/core/dynpaint.js';
import { FIELD_KINDS, defaultField, defaultFieldWeights, fieldForce, fieldsForce, prepareFields, setFieldImages } from '../../src/core/fields.js';
import { readZipEntries } from '../../src/core/formats.js';
import { editedStrands, localStrands } from '../../src/core/hairedit.js';
import { History } from '../../src/core/history.js';
import { importPLYAny } from '../../src/core/io.js';
import { insertKey } from '../../src/core/anim.js';
import { boundingBox, cubeMesh, gridMesh, planeMesh, uvSphereMesh, v3 } from '../../src/core/mesh.js';
import { canRun, run } from '../../src/core/ops.js';
import { bakeParticles, defaultParticles, particlesAt } from '../../src/core/physics.js';
import { cloudSequence, meshSequence, particleSequence, zipFiles } from '../../src/core/simexport.js';
import {
  addLiquidBox, bakeDynamicPaint, bakeLiquid, bakeSmoke, clearSimCache, createLiquid, defaultDynamicPaint, defaultLiquidDomain, defaultLiquidFlow, defaultSmokeDomain, defaultSmokeFlow,
  domainParticles, dynamicPaintImages, liquidMeshAt, liquidStep, sceneVolumes, simCache,
} from '../../src/core/simulation.js';

const near = (a, b, eps = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} is not near ${b} (±${eps})`);
const nearAll = (a, b, eps = 1e-6) => { assert.equal(a.length, b.length); a.forEach((x, k) => near(x, b[k], eps, `[${k}]`)); };
const total = (list) => list.reduce((s, x) => s + x, 0);
const stage = (frames = 24) => Object.assign(createDocument(), { frameStart: 1, frameEnd: frames, fps: 24, gravity: [0, 0, -9.81] });
const context = (doc) => { const history = new History(); history.reset(doc); return { doc, history, undo() { const text = this.history.undo(); if (text) this.doc = deserialize(text); return Boolean(text); } }; };
const field = (doc, kind, more = {}, where = {}) => addObject(doc, { type: 'EMPTY', name: kind, ...where, field: { ...defaultField(kind), ...more } });
const line = (doc, points) => addObject(doc, { type: 'CURVE', name: 'Path', data: { resolution: 1, splines: [{ kind: 'POLY', cyclic: false, points }] } });
const move = (doc, obj, from, to, frames, axis = 0) => { insertKey(obj, `location.${axis}`, 1, from, 'LINEAR'); insertKey(obj, `location.${axis}`, frames, to, 'LINEAR'); setFrame(doc, 1); };

describe('force fields', () => {
  const at = (more, p) => { const doc = stage(); return v3.len(fieldForce(doc, field(doc, 'FORCE', { strength: 1, ...more }), p)); };
  test('falloff shapes and distances weaken a field as Blender measures them', () => {
    near(at({ falloff: 2 }, [2, 0, 0]), 1 / 9);
    near(at({ falloff: 1, useMin: true, minDistance: 1 }, [3, 0, 0]), 1 / 3);
    near(at({ falloff: 1, useMax: true, maxDistance: 1.5 }, [2, 0, 0]), 0);
    near(at({ falloffShape: 'TUBE', falloff: 1, radialFalloff: 2 }, [2, 0, 3]), 1 / 36);
    near(at({ falloffShape: 'CONE', falloff: 1, radialFalloff: 1 }, [2, 0, 3]), 1 / 4 / (1 + (Math.atan2(2, 3) * 180) / Math.PI));
    near(at({ zDirection: 'POSITIVE' }, [2, 0, -3]), 0);
    near(at({ zDirection: 'NEGATIVE' }, [2, 0, -3]), 1);
  });
  test('a tube or cone is cut off by its radial distance and angle', () => {
    near(at({ falloffShape: 'TUBE', useRadialMax: true, radialMax: 1 }, [0.9, 0, 5]), 1);
    near(at({ falloffShape: 'TUBE', useRadialMax: true, radialMax: 1 }, [1.1, 0, 5]), 0);
    near(at({ falloffShape: 'CONE', useRadialMax: true, radialMax: 30 }, [1, 0, 2]), 1);
    near(at({ falloffShape: 'CONE', useRadialMax: true, radialMax: 25 }, [1, 0, 2]), 0);
  });
  test('a plane pushes along its axis and a line away from it', () => {
    const doc = stage();
    nearAll(fieldForce(doc, field(doc, 'FORCE', { strength: 5, shape: 'PLANE' }), [2, 0, 3]), [0, 0, 5]);
    nearAll(fieldForce(doc, field(doc, 'FORCE', { strength: 5, shape: 'LINE' }), [2, 0, 3]), [5, 0, 0]);
  });
  test('old fields keep their plain power of the distance', () => {
    const doc = stage();
    const o = addObject(doc, { type: 'EMPTY', name: 'Old', field: { kind: 'FORCE', strength: 4, falloff: 2 } });
    nearAll(fieldForce(doc, o, [2, 0, 0]), [1, 0, 0]);
    o.field.falloffShape = 'POWER';
    nearAll(fieldForce(doc, o, [2, 0, 0]), [1, 0, 0]);
  });
  test('noise changes the strength from place to place and is repeatable', () => {
    const doc = stage();
    const o = field(doc, 'WIND', { strength: 5, noise: 3 });
    const look = () => Array.from({ length: 400 }, (_, i) => fieldForce(doc, o, [i * 0.13, 0.2, 0.4])[2]);
    const list = look();
    assert.ok(list.every((x) => x >= 2 - 1e-9 && x <= 8 + 1e-9));
    near(total(list) / 400, 5, 0.3);
    assert.ok(Math.max(...list) - Math.min(...list) > 5);
    assert.deepEqual(list, look());
  });
  test('a texture field pushes by the colour, up its brightness, or around its curl', () => {
    const doc = stage();
    const blend = field(doc, 'TEXTURE', { strength: 2, texture: 'BLEND' });
    nearAll(fieldForce(doc, blend, [0.5, 0, 0]), [0.5, 0.5, 0.5]); // (0.75 − 0.5) · 2
    blend.field.textureMode = 'GRADIENT';
    nearAll(fieldForce(doc, blend, [0.2, 0, 0]), [1, 0, 0], 1e-6); // brightness rises by ½ a unit along X
    const clouds = field(doc, 'TEXTURE', { strength: 1, texture: 'CLOUDS', textureMode: 'CURL' });
    // A curl has no sources: its divergence is nothing next to how fast it changes.
    const h = 0.01;
    const d = (p, k, c) => { const [a, b] = [[...p], [...p]]; a[k] += h; b[k] -= h; return (fieldForce(doc, clouds, a)[c] - fieldForce(doc, clouds, b)[c]) / (2 * h); };
    let [div, size] = [0, 0];
    for (let i = 0; i < 60; i++) { const p = [i * 0.31 + 0.05, i * 0.17 + 0.4, i * 0.23 + 0.2]; const g = [0, 1, 2].map((k) => d(p, k, k)); div += Math.abs(g[0] + g[1] + g[2]); size += total(g.map(Math.abs)); }
    assert.ok(div < size * 0.15, `${div} of ${size}`);
  });
  test('a texture field reads a picture over its object and stays in its plane in 2D', () => {
    const doc = stage();
    const rgba = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < 16; i++) rgba.set(i % 4 < 2 ? [255, 0, 128, 255] : [0, 255, 128, 255], i * 4);
    setFieldImages({ pic: { width: 4, height: 4, rgba } });
    const o = field(doc, 'TEXTURE', { strength: 1, texture: 'IMAGE', image: 'pic', objectCoords: true, use2d: true }, { location: [10, 0, 0] });
    nearAll(fieldForce(doc, o, [9.5, 0.1, 3]), [0.5, -0.5, 0]);
    nearAll(fieldForce(doc, o, [10.5, 0.1, 3]), [-0.5, 0.5, 0]);
    setFieldImages(null);
  });
  test('absorbing colliders shade what is behind them', () => {
    const doc = stage();
    field(doc, 'FORCE', { strength: 4, absorption: true });
    const wall = addObject(doc, { type: 'MESH', name: 'Wall', data: cubeMesh(1), location: [3, 0.1, 0.2], collision: { friction: 0, absorption: 0.75 } });
    const push = (p) => v3.len(fieldsForce(prepareFields(doc), p, [0, 0, 0]));
    near(push([6, 0, 0]), 1, 1e-9);
    near(push([1, 0, 0]), 4, 1e-9);
    wall.collision.absorption = 0;
    near(push([6, 0, 0]), 4, 1e-9);
  });
  test('effector weights of a system scale each kind of field and gravity', () => {
    const doc = stage();
    field(doc, 'WIND', { strength: 6, flow: 0 });
    const emit = addObject(doc, { type: 'MESH', name: 'E', data: planeMesh(1) });
    const speed = (weights) => {
      const system = { ...defaultParticles(), count: 1, frameEnd: 1, velocity: 0, randomVelocity: 0, fieldWeights: { ...defaultFieldWeights(), gravity: 0, ...weights } };
      emit.particles = [system];
      bakeParticles(doc, emit, system);
      const list = emit.cache.particles.get(system).frames;
      return (list[2][0][2] - list[1][0][2]) * 24;
    };
    const full = speed({});
    near(speed({ WIND: 0.5 }), full / 2, 1e-6);
    near(speed({ all: 0 }), 0);
    near(speed({ all: 0, gravity: 1 }) / full, -9.81 / 6, 1e-6);
    assert.ok(FIELD_KINDS.every((k) => defaultFieldWeights()[k] === 1));
  });
});

describe('curve guides', () => {
  const led = (more = {}, system = {}, life = 40) => {
    const doc = stage(60);
    doc.gravity = [0, 0, 0];
    const path = line(doc, [[0, 0, 0], [5, 0, 0], [5, 5, 0]]);
    field(doc, 'GUIDE', { strength: 1, curve: path.id, ...more });
    const emit = addObject(doc, { type: 'MESH', name: 'E', data: planeMesh(0.0001), location: [0.2, 1, 0.3], particles: [{ ...defaultParticles(), count: 1, frameStart: 1, frameEnd: 1, lifetime: life, velocity: 0, randomVelocity: 0, gravity: 0, ...system }] });
    bakeParticles(doc, emit, emit.particles[0]);
    return (f) => emit.cache.particles.get(emit.particles[0]).frames[f - 1][0];
  };
  test('particles end where the curve ends, as far off it as they started (Blender)', () => {
    const at = led();
    nearAll(at(41), [4, 5.2, 0.3], 1e-3);
    nearAll(at(11), [2.7, 1, 0.3], 0.02); // a quarter of the life, a quarter of the way
  });
  test('a free end lets them go before, with the speed they have', () => {
    const at = led({ guideFree: 0.5 });
    nearAll(at(21), [4, 5.2, 0.3], 1e-3);
    near((at(31)[1] - at(30)[1]) * 24, 10 / (20 / 24), 0.3); // ten units of path in twenty frames
  });
  test('clumping draws them onto the path, and none is moved from beyond the distance', () => {
    nearAll(led({ guideClump: 1 })(41), [5, 5, 0], 1e-3);
    nearAll(led({ useMax: true, maxDistance: 0.5 })(41), [0.2, 1, 0.3], 1e-4);
  });
  test('additive guides add to a flight of its own', () => {
    nearAll(led({ guideAdditive: true })(41), [4, 5.2, 0.3], 1e-3);
  });
  test('a curl kink goes round the path and a wave crosses it', () => {
    // Fully clumped at the end: what is left is the circle of the kink.
    near(v3.dist(led({ guideKink: 'CURL', guideKinkAmplitude: 0.5, guideKinkFrequency: 2, guideClump: 1 })(41), [5, 5, 0]), 0.5, 1e-3);
    const [plain, wave] = [led(), led({ guideKink: 'WAVE', guideKinkAxis: 'Z', guideKinkAmplitude: 0.5, guideKinkFrequency: 2 })];
    near(Math.max(...Array.from({ length: 40 }, (_, i) => wave(i + 1)[2] - plain(i + 1)[2])), 0.5, 0.05);
  });
  test('an old guide without a mode still pushes as a force', () => {
    const doc = stage();
    const path = line(doc, [[0, 0, 0], [5, 0, 0]]);
    const o = addObject(doc, { type: 'EMPTY', name: 'G', field: { kind: 'GUIDE', strength: 2, falloff: 0, curve: path.id, guideMinDistance: 0, guideFree: 0.5, damping: 0 } });
    nearAll(fieldForce(doc, o, [2, 0, 0]), [2, 0, 0], 1e-9);
  });
});

/** A crowd whose boids start at the points given, with a brain. */
function crowd(doc, points, boids, more = {}) {
  const mesh = { ...planeMesh(1), verts: points.flatMap((p) => [[p[0], p[1], p[2]], [p[0] + 1e-5, p[1], p[2]], [p[0], p[1] + 1e-5, p[2]]]), faces: points.map((_, i) => [i * 3, i * 3 + 1, i * 3 + 2]), uvs: null };
  const system = { ...defaultParticles(), physics: 'BOIDS', count: points.length, frameStart: 1, frameEnd: 1, lifetime: 1000, velocity: 0, randomVelocity: 0, size: 0.05, boids: { ...defaultBoids(), ...boids }, relations: [], ...more };
  // Births fall on random faces: a seed is looked for that gives every face one.
  const o = addObject(doc, { type: 'MESH', name: 'Boids', data: mesh, particles: [system] });
  for (let seed = 1; seed < 200000; seed++) {
    system.seed = seed;
    const starts = particlesAt(doc, o, { ...system, physics: 'NEWTON', boids: null }, 1);
    if (starts.every((p, i) => v3.dist(p, points[i]) < 1e-3)) return o;
  }
  return o;
}
const brain = (...rules) => ({ states: [{ ...defaultBoidState('S', []), rules: rules.map(([type, more]) => ({ ...defaultBoidRule(type), ...more })) }] });
const frames = (o) => o.cache.particles.get(o.particles[0]).frames;
const bake = (doc, o) => bakeParticles(doc, o, o.particles[0], { setFrame });
const spot = (doc, location) => addObject(doc, { type: 'EMPTY', name: 'Spot', location });

describe('boid brains', () => {
  test('a goal is sought at half the top speed more each second (Blender)', () => {
    const doc = stage(30);
    const o = crowd(doc, [[0, 0, 0]], brain(['GOAL', { object: spot(doc, [200, 0, 0]).id }]));
    bake(doc, o);
    const f = frames(o);
    near((f[11][0][0] - f[10][0][0]) * 24, 5 * (11 / 24), 0.15);
    near(f[11][0][1], 0, 1e-3);
  });
  test('boids reach their goal and stay by it', () => {
    const doc = stage(160);
    const o = crowd(doc, [[0, 0, 0]], brain(['GOAL', { object: spot(doc, [6, 3, 1]).id }]));
    bake(doc, o);
    assert.ok(v3.dist(frames(o)[159][0], [6, 3, 1]) < 0.5, String(frames(o)[159][0]));
  });
  const scattered = (seed, size) => ({ count: 12, seed, frameEnd: 1, size });
  test('separating boids keep their personal space and flocking ones gather', () => {
    const nearest = (list) => Math.min(...list.map((p, i) => Math.min(...list.filter((_, j) => j !== i).map((q) => v3.dist(p, q)))));
    const extent = (list) => { const b = boundingBox(list); return v3.dist(b.min, b.max); };
    const doc = stage(96);
    const some = (size, rule) => { const o = addObject(doc, { type: 'MESH', name: 'S', data: planeMesh(size), particles: [{ ...defaultParticles(), physics: 'BOIDS', lifetime: 1000, velocity: 0, randomVelocity: 0, ...scattered(3, 0.05), boids: { ...defaultBoids(), ...brain([rule]) } }] }); bake(doc, o); return frames(o); };
    const a = some(0.8, 'SEPARATE');
    assert.ok(nearest(a[0]) < 0.25 && nearest(a[95]) > 0.5, `${nearest(a[0])} → ${nearest(a[95])}`);
    const b = some(30, 'FLOCK');
    assert.ok(extent(b[95]) < extent(b[0]) * 0.5, `${extent(b[0])} → ${extent(b[95])}`);
  });
  test('the order of the rules decides: what comes first is heard first', () => {
    const end = (rules) => { const doc = stage(40); const where = { GOAL: spot(doc, [20, 0, 0]).id, AVOID: spot(doc, [2, 0, 0]).id }; const o = crowd(doc, [[0, 0, 0]], brain(...rules.map((r) => [r, { object: where[r] }]))); bake(doc, o); return frames(o)[39][0][0]; };
    assert.ok(end(['GOAL', 'AVOID']) > 3);
    assert.ok(end(['AVOID', 'GOAL']) < -3);
  });
  test('avoiding collisions turns a boid before a wall it would fly into', () => {
    const thrownBack = (rules) => {
      const doc = stage(72);
      const goal = spot(doc, [20, 0, 0]);
      addObject(doc, { type: 'MESH', name: 'Wall', data: cubeMesh(3), location: [8, 0, 0], collision: { friction: 0 } });
      const o = crowd(doc, [[0, 0, 0]], { ...brain(...rules.map((r) => [r, r === 'GOAL' ? { object: goal.id } : {}])), airTurn: 1 });
      bake(doc, o);
      assert.ok(frames(o).every(([p]) => [0, 1, 2].some((k) => Math.abs(p[k] - [8, 0, 0][k]) > 1.5)), 'none flies through it');
      return Math.min(...frames(o).slice(1).map(([p], i) => p[0] - frames(o)[i][0][0])) < -0.01;
    };
    assert.equal(thrownBack(['GOAL']), true, 'runs into the wall');
    assert.equal(thrownBack(['AVOID_COLLISION', 'GOAL']), false, 'goes round it');
  });
  test('followers keep their distance behind a leader, in a line when asked', () => {
    const doc = stage(120);
    const lead = spot(doc, [0, 0, 0]);
    move(doc, lead, 0, 20, 120);
    const o = crowd(doc, [[-2, 1, 0], [-3, -1, 0], [-4, 1, 0]], brain(['FOLLOW_LEADER', { object: lead.id, distance: 1, line: true }]));
    bake(doc, o);
    const last = frames(o)[119];
    near(20 - last[0][0], 1, 0.4); near(20 - last[1][0], 2, 0.6); near(20 - last[2][0], 3, 0.8);
    assert.ok(last.every((p) => Math.abs(p[1]) < 0.5), JSON.stringify(last));
  });
  test('average speed holds a share of the top speed, level when asked', () => {
    const doc = stage(96);
    const o = crowd(doc, [[0, 0, 0], [3, 0, 0], [6, 0, 0]], brain(['AVERAGE_SPEED', { speed: 0.3, wander: 0.2, level: 1 }]));
    bake(doc, o);
    const f = frames(o);
    f[95].forEach((p, i) => { near(v3.dist(p, f[94][i]) * 24, 3, 0.15); near(p[2] - f[60][i][2], 0, 0.35); });
  });
  test('hunters chase and kill what is weaker, and the hunted flee (two systems)', () => {
    const doc = stage(120);
    const prey = crowd(doc, [[4, 0, 0], [5, 1, 0]], { ...brain(['AVOID', {}]), airSpeedMax: 1, strength: 0.01 });
    const hunter = crowd(doc, [[0, 0, 0], [0, 1, 0]], { ...brain(['FIGHT']), airSpeedMax: 6, airTurn: 2, strength: 2, range: 1 });
    hunter.particles[0].relations = [{ object: prey.id, system: 1, mode: 'ENEMY' }];
    prey.particles[0].relations = [{ object: hunter.id, system: 1, mode: 'ENEMY' }];
    const done = new Set();
    bakeParticles(doc, hunter, hunter.particles[0], { setFrame, done });
    assert.equal(done.size, 2, 'both systems are baked at once');
    const f = frames(prey);
    assert.ok(f[20][0][0] > 4.1 && f[20][1][0] > 5.05, 'the prey runs away from the hunters');
    assert.equal(f[0].length, 2);
    assert.equal(f[119].length, 0, 'and is caught');
    assert.equal(frames(hunter)[119].length, 2);
  });
  test('the aggression decides whether a boid fights or flees a stronger foe', () => {
    const end = (aggression) => {
      const doc = stage(24);
      const foe = crowd(doc, [[4, 0, 0]], { ...brain(), strength: 0.3 });
      const o = crowd(doc, [[0, 0, 0]], { ...brain(['FIGHT']), strength: 0.1, aggression });
      o.particles[0].relations = [{ object: foe.id, system: 1, mode: 'ENEMY' }];
      bake(doc, o);
      return frames(o)[23][0][0];
    };
    assert.ok(end(2) < -0.5, String(end(2))); // 0.3 > 0.1 · 2: away
    assert.ok(end(4) > 0.5, String(end(4))); // 0.3 ≤ 0.1 · 4: at it
  });
  test('the last state whose condition holds takes over', () => {
    const doc = stage(72);
    const [a, b] = [spot(doc, [10, 0, 0]), spot(doc, [0, 10, 0])];
    const o = crowd(doc, [[0, 0, 0]], { states: [{ ...defaultBoidState('One', []), rules: [{ ...defaultBoidRule('GOAL'), object: a.id }] }, { ...defaultBoidState('Two', []), when: 'AFTER', value: 1, rules: [{ ...defaultBoidRule('GOAL'), object: b.id }] }] });
    bake(doc, o);
    const f = frames(o);
    assert.ok(f[24][0][0] > 1 && Math.abs(f[24][0][1]) < 0.2, String(f[24][0]));
    assert.ok(f[71][0][1] > 3, String(f[71][0]));
  });
  test('land boids walk on the ground at their own speed and climb walls only when they may', () => {
    const go = (climb) => {
      const doc = stage(140);
      addObject(doc, { type: 'MESH', name: 'Floor', data: planeMesh(20), collision: { friction: 0 } });
      addObject(doc, { type: 'MESH', name: 'Block', data: cubeMesh(2), location: [4, 0, 1], collision: { friction: 0 } });
      const o = crowd(doc, [[0, 0, 0.3]], { ...brain(['GOAL', { object: spot(doc, [4, 0, 2.05]).id }]), flight: false, land: true, climb, landSpeedMax: 2 }, { gravity: 1 });
      bake(doc, o);
      return frames(o).map(([p]) => p);
    };
    const walk = go(false);
    near(walk[30][2], 0.05, 1e-3);
    assert.ok(Math.max(...walk.slice(20).map((p, i) => v3.dist(p, walk[i + 19]) * 24)) <= 2.05);
    assert.ok(walk.every((p) => p[2] < 0.5), 'cannot climb');
    assert.ok(go(true)[139][2] > 1.9, `climbs onto the block: ${go(true)[139]}`);
  });
  test('boid fields with a negative strength draw boids and positive ones frighten them', () => {
    const x = (strength, rule) => { const doc = stage(30); field(doc, 'BOID', { strength }, { location: [5, 0, 0] }); const o = crowd(doc, [[0, 0, 0]], brain([rule, {}])); bake(doc, o); return frames(o)[29][0][0]; };
    assert.ok(x(-1, 'GOAL') > 1);
    assert.ok(x(1, 'AVOID') < -1);
    near(x(1, 'GOAL'), 0, 1e-3);
  });
  test('a crowd without a brain still flocks, and one with a brain is the same twice', () => {
    const doc = stage(24);
    const o = crowd(doc, [[0, 0, 0], [1, 0, 0]], {});
    o.particles[0].boids = null;
    assert.equal(bake(doc, o), 24);
    const p = crowd(doc, [[0, 0, 0], [1, 0, 0]], brain(['AVERAGE_SPEED', { wander: 1 }]));
    bake(doc, p);
    const first = JSON.stringify(frames(p));
    bake(doc, p);
    assert.equal(JSON.stringify(frames(p)), first);
  });
  test('operators give a system a brain, rules in order, states and relations', () => {
    const doc = stage();
    const o = addObject(doc, { type: 'MESH', name: 'B', data: planeMesh(1), particles: [defaultParticles()] });
    doc.activeId = o.id;
    const ctx = context(doc);
    const brainOf = () => activeObject(ctx.doc).particles[0].boids;
    const types = () => brainOf().states[0].rules.map((r) => r.type).join();
    run(ctx, 'boid.rules_toggle');
    assert.equal(activeObject(ctx.doc).particles[0].physics, 'BOIDS');
    assert.equal(types(), 'SEPARATE,FLOCK');
    run(ctx, 'boid.rule_add', { type: 'FIGHT' });
    run(ctx, 'boid.rule_move', { rule: 2, to: 0 });
    run(ctx, 'boid.rule_del', { rule: 1 });
    assert.equal(types(), 'FIGHT,FLOCK');
    ctx.undo();
    assert.equal(types(), 'FIGHT,SEPARATE,FLOCK');
    run(ctx, 'boid.state_add');
    run(ctx, 'boid.state_move', { state: 1, to: 0 });
    assert.equal(brainOf().states[0].name, 'State 2');
    run(ctx, 'boid.state_del', { state: 0 });
    assert.equal(run(ctx, 'boid.state_del', { state: 0 }), 'CANCELLED', 'one state is always left');
    run(ctx, 'boid.relation_add', { mode: 'FRIEND' });
    assert.equal(activeObject(ctx.doc).particles[0].relations[0].mode, 'FRIEND');
    run(ctx, 'boid.relation_del');
    run(ctx, 'boid.rules_toggle');
    assert.equal(brainOf(), null);
  });
});

/** A square of skin with straight hair, and the operators at hand. */
function furry(count = 40, more = {}, mesh = planeMesh(4)) {
  const doc = stage();
  doc.gravity = [0, 0, 0];
  const o = addObject(doc, { type: 'MESH', name: 'Skin', data: mesh, particles: [{ ...defaultParticles(), kind: 'HAIR', count, hairLength: 1, hairSegments: 4, ...more }] });
  doc.activeId = o.id;
  doc.selected = [o.id];
  const ctx = context(doc);
  return {
    ctx, get obj() { return activeObject(ctx.doc); }, get system() { return this.obj.particles[0]; }, get strands() { return localStrands(ctx.doc, this.obj, this.system); },
    brush(tool, props = {}) { return run(ctx, 'particle.brush_edit', { tool, center: [0, 0, 0.5], radius: 8, strength: 1, ...props }); },
  };
}
const lengthOf = (s) => s.slice(1).reduce((sum, p, i) => sum + v3.dist(p, s[i]), 0);

describe('hair shaped by hand', () => {
  test('entering Particle Edit changes nothing to see', () => {
    const h = furry(30);
    const before = particlesAt(h.ctx.doc, h.obj, h.system);
    run(h.ctx, 'object.mode_set', { mode: 'PARTICLE_EDIT' });
    assert.equal(h.ctx.doc.mode, 'PARTICLE_EDIT');
    const after = editedStrands(h.ctx.doc, h.obj, h.system);
    assert.equal(after.length, 30);
    after.forEach((s, i) => s.forEach((p, k) => nearAll(p, before[i][k], 2e-5)));
    run(h.ctx, 'particle.particle_edit_toggle');
    assert.equal(h.ctx.doc.mode, 'OBJECT');
  });
  test('combing leans the hair inside the brush, with roots and lengths kept', () => {
    const h = furry();
    h.brush('COMB', { center: [0, 0, 1], radius: 1.2, delta: [0.6, 0, 0] });
    let leaned = 0;
    for (const s of h.strands) {
      near(lengthOf(s), 1, 2e-4); near(s[0][2], 0, 1e-5);
      const [off, lean] = [Math.hypot(s[0][0], s[0][1]), s[4][0] - s[0][0]];
      if (off < 0.5) { leaned++; assert.ok(lean > 0.15, String(lean)); } else if (off > 1.3) near(lean, 0, 1e-4);
    }
    assert.ok(leaned > 0);
  });
  test('without Keep Lengths hair stretches, and without Keep Roots it wanders over the skin', () => {
    const a = furry();
    a.brush('COMB', { center: [0, 0, 1], radius: 1.2, delta: [0.6, 0, 0], keepLengths: false });
    assert.ok(a.strands.some((s) => lengthOf(s) > 1.05));
    const b = furry();
    const still = b.strands.length && particlesAt(b.ctx.doc, b.obj, b.system).map((s) => s[0][0]);
    b.brush('COMB', { center: [0, 0, 0], radius: 1.2, delta: [0.3, 0, 0], keepRoots: false });
    assert.ok(b.strands.every((s) => Math.abs(s[0][2]) < 1e-4));
    assert.ok(b.strands.some((s) => !(still || []).some((x) => Math.abs(x - s[0][0]) < 0.02)));
  });
  test('cutting shortens to the brush, length grows, and delete removes', () => {
    const h = furry();
    h.brush('CUT', { center: [0, 0, 1], radius: 0.5 });
    const inside = h.strands.filter((s) => Math.hypot(s[0][0], s[0][1]) < 0.3);
    assert.ok(inside.length > 0 && inside.every((s) => lengthOf(s) < 0.65 && lengthOf(s) > 0.45 && s.length === 5), inside.map(lengthOf).join());
    near(Math.max(...h.strands.map(lengthOf)), 1, 1e-3);
    h.brush('LENGTH');
    assert.ok(Math.max(...h.strands.map(lengthOf)) > 1.05);
    h.brush('LENGTH', { invert: true });
    near(Math.max(...h.strands.map(lengthOf)), 1, 0.01);
    h.brush('DELETE', { center: [0, 0, 0], radius: 1 });
    assert.ok(h.strands.length < 40 && h.strands.length > 0 && h.strands.every((s) => v3.len(s[0]) >= 1));
  });
  test('puff raises hair that lies down, and smooth makes neighbours alike', () => {
    const h = furry();
    for (let i = 0; i < 8; i++) h.brush('COMB', { delta: [0.5, 0, 0] });
    const height = () => total(h.strands.map((s) => s[4][2])) / h.strands.length;
    const low = height();
    for (let i = 0; i < 10; i++) h.brush('PUFF', { center: [0, 0, 0] });
    assert.ok(height() > low + 0.2, `${low} → ${height()}`);
    const g = furry();
    for (const [x, y] of [[-1, 0], [1, 0], [0, 1]]) g.brush('COMB', { center: [x, y, 1], radius: 1, delta: [x * 0.5, 0.4, 0] });
    const spread = () => { const d = g.strands.map((s) => v3.norm(v3.sub(s[4], s[0]))); const m = v3.norm(d.reduce((a, b) => v3.add(a, b), [0, 0, 0])); return total(d.map((x) => 1 - v3.dot(x, m))); };
    const rough = spread();
    for (let i = 0; i < 6; i++) g.brush('SMOOTH');
    assert.ok(spread() < rough * 0.5, `${rough} → ${spread()}`);
  });
  test('adding sets strands on the skin under the brush, like those beside them, on both sides with Mirror X', () => {
    const h = furry();
    for (let i = 0; i < 4; i++) h.brush('COMB', { delta: [0, 0.4, 0] });
    h.brush('ADD', { center: [1, 0.5, 0], radius: 0.3, count: 6, mirrorX: true });
    const made = h.strands.slice(40);
    assert.equal(made.length, 12);
    assert.equal(made.filter((s) => s[0][0] > 0).length, 6);
    for (const s of made) { near(s[0][2], 0, 1e-6); near(Math.abs(s[0][0]), 1, 0.31); near(lengthOf(s), 1, 0.08); assert.ok(s[4][1] - s[0][1] > 0.15); }
  });
  test('mirrored strokes are mirror images', () => {
    const h = furry(0);
    h.brush('ADD', { center: [1, 0, 0], radius: 0.3, count: 5, mirrorX: true });
    h.brush('COMB', { center: [1, 0, 0.8], radius: 0.8, delta: [0.4, 0.2, 0], mirrorX: true });
    const [r, l] = [h.strands.slice(0, 5), h.strands.slice(5)];
    for (const s of r) { const twin = l.find((q) => v3.dist(q[0], [-s[0][0], s[0][1], s[0][2]]) < 1e-3); assert.ok(twin); nearAll(twin[4], [-s[4][0], s[4][1], s[4][2]], 1e-3); assert.ok(s[4][0] - s[0][0] > 0.05); }
  });
  test('an edit is saved, undone and deleted', () => {
    const h = furry();
    run(h.ctx, 'object.mode_set', { mode: 'PARTICLE_EDIT' });
    const straight = h.strands;
    h.brush('COMB', { delta: [0.5, 0, 0] });
    const combed = h.strands;
    const back = deserialize(serialize(h.ctx.doc));
    assert.deepEqual(localStrands(back, activeObject(back), activeObject(back).particles[0]), combed);
    h.ctx.undo();
    assert.deepEqual(h.strands, straight);
    run(h.ctx, 'particle.edited_clear');
    assert.equal(h.system.hair, null);
    assert.equal(h.ctx.doc.mode, 'OBJECT');
    assert.equal(particlesAt(h.ctx.doc, h.obj, h.system).length, 40);
    assert.equal(canRun(h.ctx, 'particle.edited_clear'), false);
  });
  test('hair stays on a surface that bends', () => {
    const h = furry(30, {}, gridMesh(16, 16, 4));
    run(h.ctx, 'object.mode_set', { mode: 'PARTICLE_EDIT' });
    h.obj.data.verts = h.obj.data.verts.map(([x, y, z]) => [x, y, z + 0.3 * x * x]);
    for (const s of h.strands) { const [x, , z] = s[0]; near(z, 0.3 * x * x, 0.03); near(v3.norm(v3.sub(s[4], s[0]))[0], v3.norm([-0.6 * x, 0, 1])[0], 0.1); }
  });
  test('combed hair swings about its combed shape, and its weight holds it', () => {
    const h = furry(20, { hairDynamics: true, hairStiffness: 0.1, gravity: 1 });
    h.ctx.doc.gravity = [0, 0, -9.81];
    h.brush('COMB', { delta: [0.5, 0, 0] });
    const baked = () => h.obj.cache.particles.get(h.system).frames;
    const droop = () => { h.obj.cache = {}; bakeParticles(h.ctx.doc, h.obj, h.system); const last = baked().at(-1); return total(last.map((s) => s[4][2])) / last.length; };
    const held = droop();
    nearAll(baked()[0][0][4], editedStrands(h.ctx.doc, h.obj, h.system)[0][4], 1e-9);
    h.brush('WEIGHT', { center: [0, 0, 0], radius: 50, weight: 0.05 });
    assert.ok(!h.obj.cache?.particles?.has?.(h.system), 'an edit asks for a new bake');
    const loose = droop();
    assert.ok(loose < held - 0.05, `${held} → ${loose}`);
  });
  test('rekeying keeps the shape and mirroring copies one side', () => {
    const h = furry();
    h.brush('COMB', { center: [1, 0, 1], radius: 1.5, delta: [0.5, 0, 0] });
    const ends = h.strands.map((s) => s.at(-1));
    run(h.ctx, 'particle.rekey', { keys: 9 });
    h.strands.forEach((s, i) => { assert.equal(s.length, 9); nearAll(s.at(-1), ends[i], 1e-4); });
    assert.equal(h.system.hairSegments, 8);
    run(h.ctx, 'particle.mirror', { from: 'POSITIVE' });
    assert.equal(h.strands.filter((s) => s[0][0] < -1e-6).length, h.strands.filter((s) => s[0][0] > 1e-6).length);
  });
  test('a curve guide leads hair along it', () => {
    const doc = stage();
    doc.gravity = [0, 0, 0];
    const path = line(doc, [[0, 0, 0], [0, 0, 2], [2, 0, 2]]);
    field(doc, 'GUIDE', { strength: 1, curve: path.id, guideClump: 1 });
    const o = addObject(doc, { type: 'MESH', name: 'S', data: planeMesh(0.2), particles: [{ ...defaultParticles(), kind: 'HAIR', count: 5, hairLength: 1, hairSegments: 8 }] });
    for (const s of particlesAt(doc, o, o.particles[0])) { nearAll(s[8], [2, 0, 2], 1e-6); near(s[4][2], 2, 0.1); }
  });
});

describe('facts about particles', () => {
  test('a particle knows its number, birth, life, speed and chance, baked or not', () => {
    const doc = stage(30);
    doc.gravity = [0, 0, 0];
    const o = addObject(doc, { type: 'MESH', name: 'E', data: planeMesh(1), particles: [{ ...defaultParticles(), count: 12, frameStart: 1, frameEnd: 13, lifetime: 50, velocity: 3, randomVelocity: 0, children: 1 }] });
    const look = () => particlesAt(doc, o, o.particles[0], 10);
    const check = (list) => {
      const parents = list.slice(0, list.length / 2);
      parents.forEach((p, i) => { assert.equal(p.index, i); near(p.birth, 1 + i, 1e-9); assert.equal(p.life, 50); nearAll(p.velocity, [0, 0, 3], 1e-6); assert.ok(p.random >= 0 && p.random < 1); });
      assert.equal(new Set(parents.map((p) => p.random)).size, parents.length);
      assert.equal(list[parents.length].index, 0, 'children copy their parent');
    };
    check(look());
    const was = look().map((p) => p.random);
    bakeParticles(doc, o, o.particles[0]);
    check(look());
    assert.deepEqual(look().map((p) => p.random), was);
  });
});

/** A box of smoke with a ball that gives it off. */
function smoky(settings = {}, { frames: count = 24, flow = {}, at = [0, 0, 0.8], size = [2, 2, 4] } = {}) {
  const doc = stage(count);
  const box = cubeMesh(1);
  box.verts = box.verts.map((v) => v.map((x, k) => x * size[k]));
  const domain = addObject(doc, { type: 'MESH', name: 'Domain', data: box, location: [0, 0, size[2] / 2], smoke: { ...defaultSmokeDomain(), ...settings } });
  const source = addObject(doc, { type: 'MESH', name: 'Flow', data: uvSphereMesh(12, 8, 0.25), location: at, smokeFlow: { ...defaultSmokeFlow(), ...flow } });
  return { doc, domain, source, bake: () => bakeSmoke(doc, domain) };
}
/** What a frame holds: how much, where its middle is, and how much stands at each place. */
function smokeOf(data, f) {
  const d = data.frames[f];
  const [nx, ny] = d.n;
  const cell = d.n.map((n, k) => (d.max[k] - d.min[k]) / n);
  const out = { sum: 0, middle: [0, 0, 0], at: new Map(), cells: d.cells ?? d.density.length };
  d.density.forEach((x, c) => {
    if (!x) return;
    const p = [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))].map((i, k) => d.min[k] + (i + 0.5) * cell[k]);
    out.sum += x; p.forEach((v, k) => { out.middle[k] += v * x; }); out.at.set(p.map((v) => Math.round(v * 1000)).join(), x);
  });
  out.middle = out.middle.map((v) => v / Math.max(1, out.sum));
  return out;
}

describe('smoke that is followed, guided and pushed', () => {
  test('an adaptive box gives the smoke of the fixed one from far fewer cells', () => {
    const [fixed, follow] = [{}, { adaptive: true, adaptiveThreshold: 0.002, adaptiveMargin: 5 }].map((s) => { const b = smoky({ res: 40, ...s }, { size: [4, 4, 4], frames: 16 }).bake(); return [4, 10, 16].map((f) => smokeOf(b, f)); });
    fixed.forEach((a, i) => {
      const b = follow[i];
      near(b.sum / a.sum, 1, 0.05); near(b.middle[2], a.middle[2], 0.05);
      let off = 0;
      for (const [p, x] of a.at) off += Math.abs(x - (b.at.get(p) ?? 0));
      assert.ok(off / a.sum < 0.15, `differs by ${off / a.sum}`);
      assert.ok(b.cells < a.cells * 0.5, `${b.cells} of ${a.cells} cells`);
    });
    assert.ok(follow[2].cells > follow[0].cells, 'the box grows with the smoke');
  });
  test('the box may leave the domain by the cells it is allowed', () => {
    const top = (grow) => smoky({ res: 24, adaptive: true, adaptiveGrow: grow, buoyancy: 6 }, { at: [0, 0, 1.4], size: [2, 2, 2], frames: 30 }).bake().frames[30].max[2];
    assert.ok(top(0) <= 2 + 1e-6);
    assert.ok(top(8) > 2.1);
  });
  test('smoke that dissolves is gone in the time it is given', () => {
    const left = (more) => { const b = smoky({ res: 20, ...more }, { flow: { end: 4 }, frames: 24 }).bake(); return smokeOf(b, 24).sum / smokeOf(b, 4).sum; };
    assert.ok(left({}) > 0.5);
    near(left({ dissolve: true, dissolveSpeed: 10, dissolveLog: false }), 0, 0.02);
    const slow = left({ dissolve: true, dissolveSpeed: 10, dissolveLog: true });
    assert.ok(slow > 0.02 && slow < 0.35, String(slow));
  });
  test('the time scale makes smoke rise faster and slower', () => {
    const high = (timeScale) => smokeOf(smoky({ res: 24, timeScale }, { flow: { end: 3 }, frames: 16 }).bake(), 16).middle[2];
    const [slow, plain, fast] = [0.5, 1, 2].map(high);
    assert.ok(slow < plain - 0.03 && fast > plain + 0.05, [slow, plain, fast].join());
    near(smokeOf(smoky({ res: 16, timeScale: 0 }, { frames: 6 }).bake(), 6).sum, 0);
  });
  test('noise carries a finer grid with the same smoke in it and more detail', () => {
    const detail = (d) => { const [nx] = d.n; let [s, a] = [0, 0]; d.density.forEach((x, c) => { if ((c % nx) + 1 < nx) { s += Math.abs(x - d.density[c + 1]); a += x; } }); return s / a; };
    const [plain, still, fine] = [{}, { noise: true, noiseScale: 2, noiseStrength: 0 }, { noise: true, noiseScale: 2, noiseStrength: 2 }].map((s) => smoky({ res: 36, ...s }, { frames: 16 }).bake());
    assert.deepEqual(fine.frames[16].n, plain.frames[16].n.map((x) => x * 2));
    const per = (b) => smokeOf(b, 16).sum / b.frames[16].density.length;
    near(per(fine) / per(still), 1, 0.1, 'swirls neither make nor lose smoke');
    near(per(fine) / per(plain), 1, 0.35, 'a finer source is a little thinner');
    assert.ok(detail(fine.frames[16]) > detail(still.frames[16]) * 1.05, `${detail(still.frames[16])} → ${detail(fine.frames[16])}`);
  });
  test('something that moves through still air pushes it along', () => {
    const air = (moves) => {
      const s = smoky({ res: 24, buoyancy: 0, vorticity: 0 }, { flow: { amount: 0.5, temperature: 0 }, at: [0.3, 0, 1], size: [4, 2, 2], frames: 10 });
      const paddle = addObject(s.doc, { type: 'MESH', name: 'Paddle', data: cubeMesh(0.6), location: [-1, 0, 1], collision: { friction: 0 } });
      if (moves) move(s.doc, paddle, -1, 0, 10);
      // Something that reads the air makes the bake keep it; with no strength it moves nothing.
      field(s.doc, 'FLUIDFLOW', { source: s.domain.id, strength: 0 });
      const d = s.bake().frames[10];
      const [nx, ny] = d.air.n;
      const at = [0.6, 0, 1].map((x, k) => Math.floor((x - d.air.min[k]) / d.air.cell[k]));
      return { ahead: d.air.velocity[(at[0] + at[1] * nx + at[2] * nx * ny) * 3], middle: smokeOf({ frames: { 1: d } }, 1).middle[0] };
    };
    const [rest, pushed] = [air(false), air(true)];
    near(rest.ahead, 0, 1e-3);
    assert.ok(pushed.ahead > 0.2, `the air ahead moves at ${pushed.ahead}`);
    assert.ok(pushed.middle > rest.middle + 0.02, 'and takes the smoke along');
  });
  test('a moving flow hands on its own speed when asked', () => {
    const drift = (useVelocity) => {
      const s = smoky({ res: 24, buoyancy: 0 }, { flow: { temperature: 0, useVelocity, end: 8 }, at: [-1.2, 0, 1], size: [4, 2, 2], frames: 20 });
      move(s.doc, s.source, -1.2, 0, 8);
      const b = s.bake();
      return smokeOf(b, 20).middle[0] - smokeOf(b, 8).middle[0];
    };
    const [left, taken] = [drift(false), drift(true)];
    assert.ok(taken > left + 0.05, `${left} → ${taken}`);
  });
  test('a guide steers the smoke, the more the smaller its weight, and another domain can guide', () => {
    const drift = (settings, prepare = null) => {
      const s = smoky({ res: 20, buoyancy: 0, vorticity: 0, ...settings }, { flow: { temperature: 0, end: 3 }, at: [-0.6, 0, 1], size: [4, 2, 2], frames: 14 });
      const block = addObject(s.doc, { type: 'MESH', name: 'Guide', data: cubeMesh(1.2), location: [-0.8, 0, 1], fluidGuide: { factor: 1, mode: 'OVERRIDE' } });
      move(s.doc, block, -0.8, 0.8, 14);
      prepare?.(s);
      return smokeOf(s.bake(), 14).middle[0];
    };
    const [none, weak, strong] = [drift({}), drift({ guiding: true, guideAlpha: 20, guideFactor: 1 }), drift({ guiding: true, guideAlpha: 1, guideFactor: 1 })];
    near(none, -0.6, 0.05);
    assert.ok(strong > weak && weak > none && strong > none + 0.3, `${none} ${weak} ${strong}`);
    const byDomain = drift({ guiding: true, guideSource: 'DOMAIN', guideAlpha: 0, guideFactor: 1 }, (s) => {
      const lead = addObject(s.doc, { type: 'MESH', name: 'Lead', data: s.domain.data, location: [...s.domain.location], smoke: { ...defaultSmokeDomain(), res: 12, buoyancy: 0, guiding: true, guideAlpha: 0, guideFactor: 1 } });
      s.domain.smoke.guideParent = lead.id;
      bakeSmoke(s.doc, lead);
    });
    assert.ok(byDomain > none + 0.2, String(byDomain));
  });
  test('baking everything bakes a guiding domain before the one it guides', () => {
    const doc = stage(3);
    const b = addObject(doc, { type: 'MESH', name: 'B', data: cubeMesh(2), smoke: { ...defaultSmokeDomain(), res: 8, guiding: true, guideSource: 'DOMAIN' } });
    const a = addObject(doc, { type: 'MESH', name: 'A', data: cubeMesh(2), smoke: { ...defaultSmokeDomain(), res: 8 } });
    b.smoke.guideParent = a.id;
    clearSimCache();
    run(context(doc), 'ptcache.bake_all');
    assert.deepEqual([...simCache.keys()], [a.id, b.id]);
    assert.ok(simCache.get(a.id).frames[2].air);
  });
  test('a fluid-flow field carries particles with the smoke', () => {
    const s = smoky({ res: 20, buoyancy: 4 }, { frames: 24 });
    const emit = addObject(s.doc, { type: 'MESH', name: 'E', data: planeMesh(0.2), location: [0, 0, 1], particles: [{ ...defaultParticles(), count: 20, frameEnd: 1, velocity: 0, randomVelocity: 0, gravity: 0 }] });
    field(s.doc, 'FLUIDFLOW', { source: s.domain.id, strength: 10, flow: 1 });
    s.bake();
    bakeParticles(s.doc, emit, emit.particles[0], { setFrame });
    const high = total(frames(emit)[23].map((p) => p[2])) / 20;
    assert.ok(high > 1.15, String(high));
  });
  test('what a renderer reads fits the box of the frame', () => {
    const s = smoky({ res: 20, adaptive: true }, { frames: 8 });
    s.bake();
    const [v] = sceneVolumes(s.doc, { frame: 8 });
    const d = simCache.get(s.domain.id).frames[8];
    nearAll(v.min, d.min); nearAll(v.max, d.max);
    assert.ok(d.max[2] - d.min[2] < 3.9);
  });
});

describe('liquids that are followed, guided and given away', () => {
  const pool = (settings = {}, { frames: count = 12, size = 2, location = [-0.5, 0, 0.5] } = {}) => {
    const doc = stage(count);
    const domain = addObject(doc, { type: 'MESH', name: 'Tank', data: cubeMesh(size), location: [0, 0, size / 2], fluid: { ...defaultLiquidDomain(), res: 20, ...settings } });
    addObject(doc, { type: 'MESH', name: 'Water', data: cubeMesh(0.8), location, fluidFlow: defaultLiquidFlow() });
    doc.activeId = domain.id;
    return { doc, domain };
  };
  const middleOf = (ps, k = 0) => total(ps.map((q) => q[k])) / ps.length;
  test('an adaptive liquid is the fixed one to the last digit, in fewer cells', () => {
    const [a, b] = [false, true].map((adaptive) => { const p = pool({ adaptive }); return bakeLiquid(p.doc, p.domain); });
    for (const f of [1, 6, 12]) assert.deepEqual(b.frames[f].particles, a.frames[f].particles);
    assert.ok(b.frames[1].cells < a.frames[1].cells * 0.6, `${b.frames[1].cells} of ${a.frames[1].cells}`);
  });
  test('its surface is the same mesh for less work', () => {
    const [a, b] = [false, true].map((adaptive) => { const p = pool({ adaptive }, { frames: 4 }); bakeLiquid(p.doc, p.domain); return liquidMeshAt(p.doc, p.domain, 4); });
    const sorted = (m) => m.verts.map((v) => v.map((x) => x.toFixed(5)).join()).sort();
    assert.deepEqual(sorted(b), sorted(a));
    assert.equal(b.faces.length, a.faces.length);
  });
  test('no liquid is lost, and a paddle that moves pushes it', () => {
    const middle = (moves) => {
      const p = pool({}, { frames: 16, location: [0.1, 0, 0.45] });
      const paddle = addObject(p.doc, { type: 'MESH', name: 'Paddle', data: cubeMesh(0.6), location: [-0.65, 0, 0.35], collision: { friction: 0 } });
      if (moves) move(p.doc, paddle, -0.65, 0.2, 16);
      const b = bakeLiquid(p.doc, p.domain);
      const ps = b.frames[16].particles;
      assert.equal(ps.length, b.frames[1].particles.length);
      if (moves) assert.ok(ps.filter((q) => Math.abs(q[0] - 0.2) < 0.2 && Math.abs(q[1]) < 0.2 && q[2] < 0.55 && q[2] > 0.15).length < ps.length * 0.01, 'none is left inside it');
      return middleOf(ps);
    };
    const [rest, pushed] = [middle(false), middle(true)];
    assert.ok(pushed > rest + 0.1, `${rest} → ${pushed}`);
  });
  test('a guide drives a liquid', () => {
    const middle = (guiding) => {
      const p = pool({ guiding, guideAlpha: 0, guideFactor: 1 }, { frames: 10, location: [-0.4, 0, 0.5] });
      const block = addObject(p.doc, { type: 'MESH', name: 'Guide', data: cubeMesh(1.9), location: [-0.4, 0, 0.95] });
      p.doc.activeId = block.id;
      run(context(p.doc), 'object.fluid_guide_toggle');
      assert.equal(block.fluidGuide.mode, 'OVERRIDE');
      move(p.doc, block, -0.4, 0.4, 10);
      return middleOf(bakeLiquid(p.doc, p.domain).frames[10].particles);
    };
    const [free, led] = [middle(false), middle(true)];
    assert.ok(led > free + 0.1, `${free} → ${led}`);
  });
  test('force fields and gravity weights act on liquids that have weights, and not on old ones', () => {
    const end = (fieldWeights) => { const p = pool({ fieldWeights }, { frames: 5, location: [0, 0, 1] }); field(p.doc, 'WIND', { strength: 20 }, { rotation: [0, 90, 0] }); const ps = bakeLiquid(p.doc, p.domain).frames[5].particles; return [middleOf(ps), middleOf(ps, 2)]; };
    const [old, blown, floating] = [end(null), end(defaultFieldWeights()), end({ ...defaultFieldWeights(), gravity: 0, all: 0 })];
    near(old[0], 0, 0.02);
    assert.ok(blown[0] > 0.2, String(blown[0]));
    near(floating[1], 1, 0.03);
  });
  test('a fluid particle system shows the liquid, a part of it, or its foam', () => {
    const p = pool({ foam: true, foamThreshold: 0.5 }, { frames: 16, location: [-0.5, 0, 1.2] });
    const ctx = context(p.doc);
    clearSimCache();
    run(ctx, 'object.fluid_particles_add', { type: 'LIQUID' });
    run(ctx, 'object.fluid_particles_add', { type: 'ALL' });
    const o = activeObject(ctx.doc);
    const shown = (i) => particlesAt(ctx.doc, o, o.particles[i], 16).map((q) => [...q]);
    assert.equal(shown(0).length, 0, 'nothing before the bake');
    run(ctx, 'ptcache.bake_all');
    const b = simCache.get(o.id);
    const all = b.frames[16].particles;
    assert.deepEqual(shown(0), all);
    nearAll(particlesAt(ctx.doc, o, o.particles[0], 16)[5].velocity, [...b.frames[16].speeds.subarray(15, 18)]);
    o.particles[0].fluidShare = 0.25;
    near(shown(0).length / all.length, 0.25, 0.01);
    assert.equal(shown(1).length, all.length + b.frames[16].foam.length);
    assert.ok(b.frames[16].foam.length > 0);
    assert.equal(['SPRAY', 'FOAM', 'BUBBLE'].reduce((n, k) => n + domainParticles(ctx.doc, o, k, 16).length, 0), b.frames[16].foam.length);
    o.particles[0].fluidShare = 1;
    ctx.doc.frame = 16;
    run(ctx, 'object.particles_to_mesh', { system: 0 });
    assert.deepEqual(activeObject(ctx.doc).data.verts, all);
  });
  test('particles and surfaces are written as numbered files that read back', () => {
    const p = pool({}, { frames: 3 });
    const b = bakeLiquid(p.doc, p.domain);
    const clouds = cloudSequence(p.domain);
    assert.deepEqual(clouds.map((f) => f.name), ['Tank_particles_0001.ply', 'Tank_particles_0002.ply', 'Tank_particles_0003.ply']);
    const cloud = importPLYAny(clouds[2].bytes)[0].mesh;
    assert.equal(cloud.verts.length, b.frames[3].particles.length);
    nearAll(cloud.verts[7], b.frames[3].particles[7], 1e-6);
    assert.ok(new TextDecoder('latin1').decode(clouds[2].bytes.subarray(0, 400)).includes('property float vz\nproperty uchar kind'));
    for (const format of ['PLY', 'OBJ', 'STL']) { const files = meshSequence(p.doc, p.domain, { format }); assert.equal(files.length, 3); assert.equal(files[0].name, `Tank_mesh_0001.${format.toLowerCase()}`); assert.ok(files[2].bytes.length > 1000); }
    const surface = importPLYAny(meshSequence(p.doc, p.domain)[1].bytes)[0].mesh;
    assert.equal(surface.verts.length, liquidMeshAt(p.doc, p.domain, 2).verts.length);
    const entries = readZipEntries(zipFiles(clouds));
    assert.deepEqual(entries.map((e) => e.name), clouds.map((f) => f.name));
    assert.deepEqual(entries[1].bytes, clouds[1].bytes);
  });
  test('any object and any emitter give a sequence, in world space', () => {
    const doc = stage(3);
    const o = addObject(doc, { type: 'MESH', name: 'Box', data: cubeMesh(1), particles: [{ ...defaultParticles(), count: 9, frameEnd: 1 }] });
    move(doc, o, 0, 2, 3);
    nearAll(meshSequence(doc, o).map((f) => Math.max(...importPLYAny(f.bytes)[0].mesh.verts.map((v) => v[0]))), [0.5, 1.5, 2.5], 1e-6);
    const points = particleSequence(doc, o, 0);
    assert.equal(points.length, 3);
    assert.equal(importPLYAny(points[2].bytes)[0].mesh.verts.length, 9);
    assert.equal(doc.frame, 1);
  });
  test('a liquid made without the new settings is the liquid it was', () => {
    const l = createLiquid([0, 0, 0], [1, 1, 1], 12);
    addLiquidBox(l, [0.1, 0.1, 0.4], [0.5, 0.5, 0.9]);
    const n = l.particles.length;
    for (let i = 0; i < 10; i++) liquidStep(l);
    assert.equal(l.particles.length, n);
    assert.equal(l.cells, 12 ** 3);
    assert.ok(l.particles.every((p) => p.every((x) => x >= 0 && x <= 1)));
  });
});

describe('dynamic paint brushes and maps', () => {
  const painted = (brush, { canvas = {}, frames: count = 1, shape = uvSphereMesh(24, 16, 0.5), particles = null } = {}) => {
    const doc = stage(count);
    const o = addObject(doc, { type: 'MESH', name: 'Canvas', data: gridMesh(40, 40, 4), dynamicPaint: { ...defaultDynamicPaint('CANVAS'), imageSize: 32, ...canvas } });
    addObject(doc, { type: 'MESH', name: 'Brush', data: shape, ...(particles ? { particles } : {}), dynamicPaint: { ...defaultDynamicPaint('BRUSH'), color: [1, 0, 0], ...brush } });
    const c = bakeDynamicPaint(doc, o);
    /** The least and most of the vertices between two distances from the middle. */
    const ring = (from, to, what = 'wet') => { const list = o.data.verts.map((v, i) => [Math.hypot(v[0], v[1]), what === 'wet' ? c.frames[count].wet[i] : c.frames[count].color[i * 3 + 1]]).filter(([r]) => r >= from && r <= to).map(([, w]) => w); return [Math.min(...list), Math.max(...list)]; };
    return { doc, o, c, ring };
  };
  test('a volume paints its inside, a proximity brush its surroundings, and both together all', () => {
    const inside = painted({ source: 'VOLUME' });
    nearAll(inside.ring(0, 0.45), [1, 1]); nearAll(inside.ring(0.52, 3), [0, 0]);
    const ring = painted({ source: 'DISTANCE', radius: 0.2 });
    near(ring.ring(0, 0.28)[1], 0); assert.ok(ring.ring(0.49, 0.51)[0] > 0.9); near(ring.ring(0.72, 3)[1], 0);
    const both = painted({ source: 'VOLUME_DISTANCE', radius: 0.2 });
    nearAll(both.ring(0, 0.45), [1, 1]);
    for (const w of both.ring(0.59, 0.61)) near(w, 0.5, 0.1);
  });
  test('an old brush still measures from its bounding box', () => {
    const p = painted({ source: undefined, radius: 0.2 });
    const at = (x, y) => p.c.frames[1].wet[p.o.data.verts.findIndex((v) => Math.abs(v[0] - x) < 1e-6 && Math.abs(v[1] - y) < 1e-6)];
    near(at(0.5, 0.5), 1, 0.05); near(at(0.6, 0), 0.5, 0.05);
  });
  test('the falloff may be smooth, constant or a colour ramp', () => {
    near(brushPaint({ color: [1, 0, 0], falloff: 'SMOOTH' }, 0.25)[3], 0.84375);
    near(brushPaint({ color: [1, 0, 0], falloff: 'CONSTANT' }, 0.9)[3], 1);
    const ramp = [{ pos: 0, color: [0, 1, 0], alpha: 1 }, { pos: 0.5, color: [0, 0, 1], alpha: 0.5 }, { pos: 1, color: [0, 0, 1], alpha: 0 }];
    nearAll(rampAt(ramp, 0.25), [0, 0.5, 0.5, 0.75]); nearAll(rampAt(ramp, 0.75), [0, 0, 1, 0.25]);
    const p = painted({ falloff: 'RAMP', ramp, radius: 0.4 });
    near(p.ring(0, 0.3, 'color')[0], 1); // green inside
    near(p.ring(0.69, 0.71)[0], 0.5, 0.06);
  });
  test('particles paint where they are', () => {
    const p = painted({ source: 'PARTICLES', system: 1, particleRadius: 0.3, particleSmooth: 0.2 }, { shape: planeMesh(0.0001), particles: [{ ...defaultParticles(), count: 1, frameEnd: 1, velocity: 0, randomVelocity: 0, gravity: 0 }] });
    nearAll(p.ring(0, 0.29), [1, 1], 1e-3); near(p.ring(0.39, 0.41)[0], 0.5, 0.06); near(p.ring(0.51, 3)[1], 0);
  });
  test('a smudging brush drags paint along and makes none', () => {
    const doc = stage(12);
    const o = addObject(doc, { type: 'MESH', name: 'Canvas', data: gridMesh(40, 40, 4), dynamicPaint: defaultDynamicPaint('CANVAS') });
    addObject(doc, { type: 'MESH', name: 'Spot', data: uvSphereMesh(12, 8, 0.4), location: [-0.8, 0, 0], dynamicPaint: { ...defaultDynamicPaint('BRUSH'), source: 'VOLUME', color: [1, 0, 0], strength: 1 } });
    const finger = addObject(doc, { type: 'MESH', name: 'Finger', data: uvSphereMesh(12, 8, 0.3), dynamicPaint: { ...defaultDynamicPaint('BRUSH'), source: 'VOLUME', strength: 0, smudge: 1 } });
    move(doc, finger, -0.8, 0.8, 12);
    const red = () => { const c = bakeDynamicPaint(doc, o).frames[12].color; return total(o.data.verts.map((v, i) => (v[0] > 0.1 ? 1 - c[i * 3 + 1] : 0))); };
    const dragged = red();
    finger.dynamicPaint.smudge = 0;
    near(red(), 0, 1e-6);
    assert.ok(dragged > 1, String(dragged));
  });
  test('displacement and waves are written as grey pictures of 16 bits, half grey at rest', () => {
    const p = painted({ source: 'VOLUME' }, { canvas: { displace: -0.25, imageRange: 0.5 } });
    const files = paintSequence(p.o);
    assert.deepEqual(files.map((f) => f.name), ['paintmap0001.png', 'wetmap0001.png', 'displacemap0001.png']);
    const { grey16, width } = files[2].image;
    near(grey16[16 * width + 16] / 65535, 0.5 - 0.25 / (2 * 0.5), 1e-4); near(grey16[0] / 65535, 0.5, 1e-4);
    p.o.dynamicPaint.imageMaps = { paint: false, wet: true, displace: false };
    assert.deepEqual(paintSequence(p.o).map((f) => f.name), ['wetmap0001.png']);
    const w = painted({ source: 'VOLUME' }, { canvas: { surface: 'WAVE', imageRange: 0.3 }, frames: 3 });
    const waves = paintSequence(w.o);
    assert.deepEqual(waves.map((f) => f.name), ['wavemap0001.png', 'wavemap0002.png', 'wavemap0003.png']);
    near(waves[0].image.grey16[16 * 32 + 16] / 65535, 0, 1e-3); // held down by waveStrength, 0.3
    assert.equal(dynamicPaintImages(p.o, { map: 'wavemap' }).length, 0);
  });
  test('the 16-bit writer makes a PNG that holds the numbers', () => {
    const png = encodeGreyPNG({ width: 3, height: 2, grey16: Uint16Array.of(0, 1, 256, 65535, 32768, 4660) });
    const view = new DataView(png.buffer);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(view.getUint32(16), 3); assert.equal(png[24], 16); assert.equal(png[25], 0);
    // After the header chunk (33 bytes), the IDAT header, the zlib header and that of one stored block.
    const raw = png.subarray(33 + 8 + 2 + 5);
    assert.deepEqual([...raw.subarray(0, 14)], [0, 0, 0, 0, 1, 1, 0, 0, 255, 255, 128, 0, 0x12, 0x34]);
  });
  test('the canvas keeps its old results and its mesh', () => {
    const p = painted({}, { canvas: { displace: 0.1 } });
    const mesh = evaluatedMesh(p.doc, p.o, { frame: 1 });
    near(Math.max(...mesh.verts.map((v) => v[2])), 0.1, 1e-6);
    assert.equal(mesh.colors.length, p.o.data.verts.length);
  });
});
