// Smart factory: products with routes and times, changeover tables, production plans with due dates, OEE and takt,
// vehicles on an aisle network with batteries, workers that walk and are trained, energy and payback —
// each against numbers worked out by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLink, checkModel, createModel, makeBlock, normalizeModel, renameBlock, serializeModel, parseModel } from '../../src/sim/model.js';
import { runModel, resultValue, Simulation } from '../../src/sim/engine.js';

const C = (value) => ({ type: 'constant', value });
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const colors = (names) => names.map((name) => ({ name, color: '#888888', weight: 1 }));
/** A model from [name, type, x, y, props, extra] rows and "A>B" links ("A:1>B" = second output). */
function build(rows, links, settings = {}) {
  const m = createModel('t'); Object.assign(m.settings, settings);
  for (const [name, type, x, y, props = {}, extra = {}] of rows) m.blocks.push(makeBlock(m, type, x, y, { name, props, ...extra }));
  const id = (s) => { const [n, p] = s.split(':'); return { block: m.blocks.find((b) => b.name === n).id, port: Number(p) || 0 }; };
  for (const l of links) { const [a, b] = l.split('>'); addLink(m, id(a), id(b)); }
  return m;
}
const plan = (rows) => ({ arrivalMode: 'plan', plan: rows });

test('routes: each product visits its own stations in its own order, even twice', () => {
  const m = build([
    ['S', 'source', 0, 0, { ...plan([{ time: 0, type: 'A', qty: 3 }, { time: 0, type: 'B', qty: 2 }]), types: colors(['A', 'B']), routes: [{ type: 'A', route: 'Cut > Drill > Cut' }, { type: 'B', route: 'Drill' }] }],
    ['Q', 'queue', 5, 0], ['Go', 'select', 10, 0, { mode: 'route', outputs: 3 }], ['QC', 'queue', 14, -4], ['Cut', 'process', 20, -4, { time: C(1) }], ['QD', 'queue', 14, 0], ['Drill', 'process', 20, 0, { time: C(1) }], ['End', 'sink', 20, 6],
  ], ['S>Q', 'Q>Go', 'Go:0>QC', 'QC>Cut', 'Go:1>QD', 'QD>Drill', 'Go:2>End', 'Cut>Q', 'Drill>Q'], { duration: 100 });
  assert.deepEqual(checkModel(m).filter((p) => p.severity === 'error'), []);
  const { results: r } = runModel(m);
  assert.deepEqual(r.errors, []);
  assert.equal(r.kpi.completed, 5); assert.equal(r.blocks.Cut.in, 6); assert.equal(r.blocks.Drill.in, 5);
  renameBlock(m, m.blocks.find((b) => b.name === 'Drill').id, 'Bore');
  assert.equal(m.blocks[0].props.routes[0].route, 'Cut > Bore > Cut');
  m.blocks[0].props.routes[0].route = 'Cut > Nowhere';
  assert.ok(checkModel(m).some((p) => p.key === 'routeStation'));
});

test('a time per product and a changeover table', () => {
  const rows = (props) => [['S', 'source', 0, 0, { ...plan([{ time: 0, type: 'A', qty: 1 }, { time: 0, type: 'B', qty: 1 }, { time: 0, type: 'C', qty: 1 }]), types: colors(['A', 'B', 'C']) }], ['Q', 'queue', 5, 0], ['P', 'process', 10, 0, props], ['E', 'sink', 20, 0]];
  const go = (props) => { const sim = new Simulation(build(rows(props), ['S>Q', 'Q>P', 'P>E'], { duration: 1000 })); let last = 0; const destroy = sim.destroy.bind(sim); sim.destroy = (e, why) => { last = sim.now; destroy(e, why); }; sim.runToEnd(); return last; };
  close(go({ time: C(10), typeTimes: [{ type: 'B', time: 4 }] }), 24);
  // A→B from the table (7), B→C by the wildcard row (2).
  close(go({ time: C(10), setup: 50, setupMatrix: [{ from: '*', to: 'C', time: 2 }, { from: 'A', to: 'B', time: 7 }] }), 39);
});

test('plan with due dates: on time, late and still open', () => {
  const m = build([['S', 'source', 0, 0, plan([{ time: 0, type: 'A', qty: 4, due: 25 }, { time: 50, type: 'A', qty: 3, due: 60 }])], ['Q', 'queue', 5, 0], ['P', 'process', 10, 0, { time: C(10) }], ['E', 'sink', 20, 0]], ['S>Q', 'Q>P', 'P>E'], { duration: 65 });
  const { results: r } = runModel(m);
  assert.equal(r.blocks.E.onTime, 3); assert.equal(r.blocks.E.late, 2); assert.equal(r.kpi.late, 4); close(r.kpi.onTimeRate, 3 / 7);
});

test('queues can send the earliest due date first, or the same product to save changeovers', () => {
  const order = (discipline) => { const m = build([['S', 'source', 0, 0, plan([{ time: 0, type: 'A', qty: 1, due: 90 }, { time: 0, type: 'B', qty: 1, due: 50 }, { time: 0, type: 'A', qty: 1, due: 70 }, { time: 0, type: 'B', qty: 1, due: 20 }])], ['Q', 'queue', 5, 0, { discipline }], ['P', 'process', 10, 0, { time: C(10), setup: 3 }], ['E', 'sink', 20, 0]], ['S>Q', 'Q>P', 'P>E'], { duration: 100 }); const sim = new Simulation(m); const out = []; const destroy = sim.destroy.bind(sim); sim.destroy = (e, why) => { out.push(`${e.type}${e.due}`); destroy(e, why); }; sim.runToEnd(); return out.join(' '); };
  assert.equal(order('fifo'), 'A90 B50 A70 B20'); assert.equal(order('due'), 'A90 B20 B50 A70'); assert.equal(order('sameType'), 'A90 A70 B50 B20');
});

test('OEE = availability × performance × quality; takt and line balance', () => {
  // Always work waiting; 100 min, 2 min per item, ideal 1.5: availability 1, performance 0.75.
  const m = build([['S', 'source', 0, 0, plan([{ time: 0, type: 'A', qty: 500 }])], ['Q', 'queue', 5, 0], ['P', 'process', 10, 0, { time: C(2), idealTime: 1.5 }], ['R', 'process', 16, 0, { time: C(1) }], ['E', 'sink', 20, 0]], ['S>Q', 'Q>P', 'P>R', 'R>E'], { duration: 1000, demand: 400 });
  const { results: r } = runModel(m); const p = r.blocks.P;
  close(p.availability, 1); close(p.performance, 0.75, 0.02); close(p.quality, 1); close(p.oee, p.availability * p.performance * p.quality);
  close(r.kpi.takt, 2.5); close(p.taktLoad, 0.8, 0.03); close(r.kpi.lineBalance, 0.75, 0.02);
  // Changeovers every item: 1 of every 3 minutes.
  const m2 = build([['S', 'source', 0, 0, plan(Array.from({ length: 60 }, (_, i) => ({ time: 0, type: i % 2 ? 'A' : 'B', qty: 1 })))], ['Q', 'queue', 5, 0], ['P', 'process', 10, 0, { time: C(2), setup: 1 }], ['E', 'sink', 20, 0]], ['S>Q', 'Q>P', 'P>E'], { duration: 90 });
  close(runModel(m2).results.blocks.P.availability, 2 / 3, 0.02);
});

const site = (props, aisles, settings = {}, n = 200) => build([
  ['S', 'source', -20, 0, plan([{ time: 0, type: 'A', qty: n }])], ['T', 'transporter', -10, 0, { speed: 60, loadTime: 0.1, unloadTime: 0.1, routing: 'network', ...props }], ['E', 'sink', 30, 0],
  ...aisles.map(([name, points, p = {}]) => [name, 'aisle', 0, 0, p, { points }]),
], ['S>T', 'T>E'], { duration: 60, ...settings });
const LOOP = [['A1', [[-14, 4], [25, 4]]], ['A2', [[25, 4], [25, -6], [-14, -6], [-14, 4]]]];

test('vehicles on the aisles never share a place, wait for each other and keep delivering', () => {
  for (const direction of ['both', 'oneway']) for (const fleet of [1, 4, 14]) {
    const sim = new Simulation(site({ fleet, unloadTime: 0.3 }, LOOP.map(([n, pts]) => [n, pts, { direction }]), {}, 2000));
    let worst = Infinity;
    const T = sim.byName.get('T');
    for (let t = 0; t < 60; t += 0.05) {
      sim.runUntil(t);
      const on = T.vehicles.filter((v) => v.keys.size).map((v) => ({ v, at: T.where(v) }));
      // Every pair on the aisles, driving or waiting; crossing lanes of one junction are the closest case.
      for (let i = 0; i < on.length; i++) for (let j = 0; j < i; j++) worst = Math.min(worst, Math.hypot(on[i].at[0] - on[j].at[0], on[i].at[1] - on[j].at[1]));
    }
    sim.runUntil(60); const r = sim.results();
    assert.deepEqual(r.errors, []); assert.ok(worst > 1.1 && !r.blocks.T.gridlocks, `${direction} ${fleet}: ${worst}`);
    assert.ok(r.kpi.completed >= 20, `${direction} ${fleet}: ${r.kpi.completed}`);
    if (fleet === 14) assert.ok(r.blocks.T.trafficShare > 0.05, 'no waiting in a crowded fleet');
    if (fleet === 1) assert.equal(r.blocks.T.trafficShare, 0);
  }
});

test('more vehicles than the aisles can take stop helping', () => {
  const done = (fleet, routing) => runModel(site({ fleet, routing }, LOOP, {}, 2000)).results.kpi.completed;
  assert.ok(done(20, 'straight') > done(20, 'network') * 1.5);
  assert.ok(done(3, 'network') > done(1, 'network') * 1.5);
});

test('aisles that do not connect are reported; none at all is a model error', () => {
  const m = site({ fleet: 1 }, [['A1', [[-10, 4], [0, 4]]], ['A2', [[20, 4], [28, 4]]]]);
  assert.match(runModel(m).results.errors.join(), /aisles do not connect/);
  assert.ok(checkModel(site({}, [])).some((p) => p.key === 'noAisle'));
});

test('batteries: charging takes its share of the time and limits the fleet', () => {
  const run = (p) => runModel(site({ fleet: 2, routing: 'straight', ...p }, [], { duration: 600 }, 5000)).results;
  const full = run({}); const r = run({ battery: true, batteryTime: 30, chargeTime: 30, chargeAt: 20, chargers: 2 });
  assert.ok(r.kpi.completed < full.kpi.completed * 0.65 && r.kpi.completed > full.kpi.completed * 0.4, `${r.kpi.completed} of ${full.kpi.completed}`);
  assert.ok(Math.abs(r.blocks.T.chargingShare - 0.5) < 0.08, r.blocks.T.chargingShare);
  assert.ok(run({ battery: true, batteryTime: 30, chargeTime: 30, chargers: 1 }).kpi.completed < r.kpi.completed);
});

test('workers walk between stations; training sets their speed and what they may do', () => {
  const m = (pool, x = 40) => build([['S', 'source', 0, 0, plan([{ time: 0, type: 'A', qty: 1 }])], ['P1', 'process', 10, 0, { time: C(5), pool: 'W' }], ['P2', 'process', x, 0, { time: C(5), pool: 'W' }], ['E', 'sink', 60, 0], ['W', 'resourcePool', 10, 10, { capacity: 1, ...pool }]], ['S>P1', 'P1>P2', 'P2>E'], { duration: 100 });
  close(runModel(m({})).results.kpi.cycleMean, 10);
  const walked = runModel(m({ walkSpeed: 10 })).results;
  // 30 m between the stations at 10 m/min = 3 min, plus the first walk from the pool.
  const first = Math.hypot(10 - (10 - 1.8), 10 - (-1.1 + 0.5)) / 10;
  close(walked.kpi.cycleMean, 13 + first, 1e-6);
  close(runModel(m({ skills: [{ worker: 1, block: 'P2', factor: 2 }] })).results.kpi.cycleMean, 7.5);
  const barred = m({ skills: [{ worker: 1, block: 'P2', factor: 0 }] });
  assert.ok(checkModel(barred).some((p) => p.key === 'noSkill')); assert.equal(runModel(barred).results.kpi.completed, 0);
});

test('energy, CO₂, cost, yearly profit and payback', () => {
  // Busy 50 of 100 h at 10 kW, idle 50 h at 2 kW = 600 kWh.
  const m = build([['S', 'source', 0, 0, plan([{ time: 0, type: 'A', qty: 50 }])], ['Q', 'queue', 5, 0], ['P', 'process', 10, 0, { time: C(1), power: 10, idlePower: 2, invest: 90000 }], ['E', 'sink', 20, 0]], ['S>Q', 'Q>P', 'P>E'], { duration: 100, timeUnit: 'h', energyPrice: 0.5, co2Factor: 0.4, marginPerItem: 20, hoursPerYear: 1000 });
  const { results: r } = runModel(m); const k = r.kpi;
  close(k.energy, 600); close(k.energyCost, 300); close(k.co2, 240); close(k.energyPerItem, 12); close(k.cost, 300);
  close(k.profitYear, (50 * 20 - 300) * 10); close(k.payback, 90000 / 7000); close(resultValue(r, 'P.energy'), 600);
});

test('the robot check: neighbours beyond its reach', () => {
  const m = (reach) => build([['S', 'source', 0, 0], ['R', 'robot', 6, 0, { reach }], ['E', 'sink', 9, 0]], ['S>R', 'R>E']);
  assert.ok(checkModel(m(2.5)).some((p) => p.key === 'robotReach' && p.params.other === 'S'));
  assert.ok(!checkModel(m(6)).some((p) => p.key === 'robotReach'));
});

test('old files open with the new properties switched off, and new ones survive a round trip', () => {
  const old = normalizeModel({ format: 'myproductionflow', blocks: [{ id: 'a', type: 'transporter', name: 'T' }, { id: 'p', type: 'process', name: 'P' }] });
  assert.equal(old.blocks[0].props.battery, false); assert.deepEqual(old.blocks[1].props.typeTimes, []);
  const m = site({ battery: true }, LOOP); const again = parseModel(serializeModel(m));
  assert.deepEqual(again.blocks, m.blocks); assert.deepEqual(again.settings, m.settings);
});
