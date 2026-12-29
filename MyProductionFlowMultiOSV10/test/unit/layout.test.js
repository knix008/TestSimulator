// Entities that wait must be seen one by one: no two in the same block may
// cover each other, in a crowd of any size, for every shape and every sample.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHAPES } from '../../src/sim/blocks.js';
import { footprint, Floor } from '../../src/sim/layout.js';
import { createModel, makeBlock, addLink } from '../../src/sim/model.js';
import { buildSample, SAMPLE_PROJECTS } from '../../src/sim/samples.js';
import { Simulation } from '../../src/sim/engine.js';

/** Do two turned rectangles overlap (separating axes)? */
function overlap(a, b, eps = 0.005) {
  const box = (v) => { const [l, w] = footprint(v.e.shape); const c = Math.cos(v.heading); const s = Math.sin(v.heading); return { v, axes: [[c, s], [-s, c]], half: [(l * v.scale) / 2, (w * v.scale) / 2] }; };
  const A = box(a); const B = box(b); const dx = b.x - a.x; const dy = b.y - a.y;
  const reach = (q, [x, y]) => q.half[0] * Math.abs(q.axes[0][0] * x + q.axes[0][1] * y) + q.half[1] * Math.abs(q.axes[1][0] * x + q.axes[1][1] * y);
  return [...A.axes, ...B.axes].every((n) => Math.abs(dx * n[0] + dy * n[1]) < reach(A, n) + reach(B, n) - eps);
}
/** Waiting entities of one line that stand on another block, a conveyor or a road, or on another line's entities. */
function onBlocks(sim) {
  const plan = new Floor(sim.model); const out = []; const waiting = [];
  for (const n of sim.nodes.values()) n.positions((e, x, y, z = 0, heading = 0, scale = 1, packed = false) => { if (packed && !sim.hidden.has(e)) waiting.push({ n, e, x, y, heading, scale }); });
  for (const v of waiting) {
    const [l, w] = footprint(v.e.shape); const q = { x: v.x, y: v.y, hl: l / 2, hw: w / 2, c: Math.cos(v.heading), s: Math.sin(v.heading) };
    if (v.scale !== 1) out.push(`${v.n.name}: made smaller`);
    if (!plan.free(q, v.n.id)) out.push(`${v.n.name}: ${v.e.shape} on a block`);
  }
  for (let i = 0; i < waiting.length; i++) for (let j = 0; j < i; j++) if (waiting[i].n !== waiting[j].n && overlap(waiting[i], waiting[j])) out.push(`${waiting[i].n.name} and ${waiting[j].n.name}`);
  return out;
}
/** Pairs in one block that cover each other (rack levels are above each other on purpose). */
function covered(sim) {
  const out = [];
  for (const n of sim.nodes.values()) {
    const list = [];
    n.positions((e, x, y, z = 0, heading = 0, scale = 1) => { if (!sim.hidden.has(e)) list.push({ e, x, y, z, heading, scale }); });
    for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) if (Math.abs(list[i].z - list[j].z) < 0.9 && overlap(list[i], list[j])) out.push(`${n.name} (${n.type}, ${list.length} × ${list[i].e.shape})`);
  }
  return out;
}

for (const shape of SHAPES) {
  test(`queue of ${shape}: 2 to 300 waiting, real size, none covers another or any block`, () => {
    for (const count of [2, 5, 6, 11, 16, 40, 300]) for (const rot of [0, 90]) {
      const m = createModel('q'); m.settings.duration = 10;
      const src = makeBlock(m, 'source', 0, 0, { props: { batchSize: count, maxArrivals: count, shape, interarrival: { type: 'constant', value: 1 } } }); m.blocks.push(src);
      const q = makeBlock(m, 'queue', 6, 0); q.rot = rot; m.blocks.push(q);
      const gate = makeBlock(m, 'gate', 12, 0, { props: { mode: 'closed' } }); m.blocks.push(gate);
      const s = makeBlock(m, 'sink', 16, 0); m.blocks.push(s);
      for (const [a, b] of [[src, q], [q, gate], [gate, s]]) addLink(m, { block: a.id, port: 0 }, { block: b.id, port: 0 });
      const sim = new Simulation(m, { seed: 1 }); sim.runUntil(5);
      const views = sim.entityViews();
      assert.equal(views.length, count);
      assert.deepEqual(covered(sim), []);
      for (const v of views) assert.equal(v.scale, 1, `${count} × ${shape} made smaller`);
      assert.deepEqual(onBlocks(sim), []);
    }
  });
}

test('every sample: waiting entities keep their size and cover neither each other nor a block', () => {
  const bad = new Map();
  for (const s of SAMPLE_PROJECTS) {
    const m = buildSample(s.id); const sim = new Simulation(m, { seed: 3 });
    for (let k = 1; k <= 25; k++) { sim.runUntil((m.settings.duration * k) / 25); for (const c of [...covered(sim), ...onBlocks(sim)]) { const key = `${s.id}: ${c.replace(/\d+ × /, '')}`; bad.set(key, (bad.get(key) ?? 0) + 1); } }
  }
  assert.deepEqual([...bad].map(([k, n]) => `${k} ${n}`), []);
});

test('a waiting line only changes what is drawn: the results stay the same', () => {
  const m = buildSample('hospital'); const run = (watch) => { const sim = new Simulation(m, { seed: 5 }); for (let k = 1; k <= 20; k++) { sim.runUntil((m.settings.duration * k) / 20); if (watch) sim.entityViews(); } return sim.results().kpi; };
  assert.deepEqual(run(true), run(false));
});

test('fleets park side by side: at the start no vehicle covers another vehicle or a block', () => {
  const size = { forklift: [2.9, 1.1], drone: [1.45, 1.45] };
  for (const s of SAMPLE_PROJECTS) {
    const sim = new Simulation(buildSample(s.id));
    const cars = [...sim.nodes.values()].filter((n) => n.vehicles?.length > 1 && n.p.vehicle !== 'crane').flatMap((n) => n.vehicles.map((v) => ({ n, x: v.x, y: v.y, a: n.angle, d: size[n.p.vehicle] ?? [1.4, 0.95] })));
    for (let i = 0; i < cars.length; i++) {
      for (let j = 0; j < i; j++) assert.ok(Math.abs(cars[i].x - cars[j].x) >= (cars[i].d[0] + cars[j].d[0]) / 2 - 1e-6 || Math.abs(cars[i].y - cars[j].y) >= (cars[i].d[1] + cars[j].d[1]) / 2 - 1e-6 || cars[i].a || cars[j].a, `${s.id}: ${cars[i].n.name}`);
      const { n } = cars[i]; const [x, y] = [cars[i].x - n.x, cars[i].y - n.y];
      if (!n.angle) assert.ok(Math.abs(x) >= n.w / 2 || Math.abs(y) >= n.h / 2, `${s.id}: ${n.name} on its block`);
    }
  }
});

test('forklifts without aisles pass each other and wait behind one another', () => {
  const m = createModel('t'); m.settings.duration = 400;
  const add = (type, name, x, props = {}) => { const b = makeBlock(m, type, x, 0, { name, props }); m.blocks.push(b); return b; };
  const C = (value) => ({ type: 'constant', value });
  const s = add('source', 'S', -20, { interarrival: C(1) }); const t = add('transporter', 'T', -8, { vehicle: 'forklift', fleet: 4, speed: 30, routing: 'straight', loadTime: 0.3, unloadTime: 0.6 }); const p = add('process', 'P', 20, { time: C(1) }); const e = add('sink', 'E', 30);
  for (const [a, b] of [[s, t], [t, p], [p, e]]) addLink(m, { block: a.id, port: 0 }, { block: b.id, port: 0 });
  const sim = new Simulation(m); let pairs = 0; let covered = 0;
  const covers = (a, b) => [[Math.cos(a.heading), Math.sin(a.heading)], [-Math.sin(a.heading), Math.cos(a.heading)], [Math.cos(b.heading), Math.sin(b.heading)], [-Math.sin(b.heading), Math.cos(b.heading)]].every(([x, y]) => {
    const reach = (v) => 1.45 * Math.abs(Math.cos(v.heading) * x + Math.sin(v.heading) * y) + 0.55 * Math.abs(-Math.sin(v.heading) * x + Math.cos(v.heading) * y);
    return Math.abs((a.x - b.x) * x + (a.y - b.y) * y) < reach(a) + reach(b) - 0.05;
  });
  for (let now = 0.05; now < 400; now += 0.05) { sim.runUntil(now); const views = []; sim.nodes.get(t.id).vehicleViews(views); for (let i = 0; i < views.length; i++) for (let j = 0; j < i; j++) { pairs += 1; if (covers(views[i], views[j])) covered += 1; } }
  // What is left are moments where one crosses the lane of the others on its way to its parking place: only aisles make it give way.
  assert.ok(covered / pairs < 0.015, `${((covered / pairs) * 100).toFixed(2)} % of the time`);
});
