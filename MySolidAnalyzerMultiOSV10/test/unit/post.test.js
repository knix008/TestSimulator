// Post-processing and mesh controls of the user interface: user expressions over the nodal results,
// results along a path (interpolated in the elements), sizing controls in the solver's job, and local
// refinement on WebAssembly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ExprError, evaluateExpression, expressionVariables, parseExpression } from '../../src/sim/expr.js';
import { sampleAlong } from '../../src/sim/section.js';
import { displayOf, pathChart, resultItems } from '../../src/sim/results.js';
import { addBc, addBody, addSizing, addSystem, buildJob, createProject, sizingsOf, UNIT } from '../../src/sim/project.js';
import { solve } from './wasm-helper.mjs';

const value = (src, env = {}) => parseExpression(src, Object.keys(env)).fn(env);

test('expressions: precedence, functions, constants, comparisons', () => {
  assert.equal(value('1 + 2 * 3'), 7);
  assert.equal(value('(1 + 2) * 3'), 9);
  assert.equal(value('2 ^ 3 ^ 2'), 512, 'power is right associative');
  assert.equal(value('-2 ^ 2'), -4, 'unary minus binds looser than power');
  assert.equal(value('10 % 4'), 2);
  assert.equal(value('2 ** 3'), 8);
  assert.ok(Math.abs(value('sin(pi / 2)') - 1) < 1e-12);
  assert.equal(value('max(1, 5, 3)'), 5);
  assert.equal(value('hypot(3, 4)'), 5);
  assert.equal(value('if(a > 2, 10, 20)', { a: 3 }), 10);
  assert.equal(value('a >= 3 && a < 4', { a: 3 }), 1);
  assert.equal(value('!(a == 3) || 0', { a: 3 }), 0);
  assert.equal(value('clamp(a, 0, 1)', { a: 7 }), 1);
  assert.equal(value('1.5e3 + .5'), 1500.5);
  assert.equal(value('atan2(1, 1) * 180 / pi'), 45);
});

test('expressions: errors name what and where', () => {
  const err = (src, vars = []) => { try { parseExpression(src, vars); } catch (e) { assert.ok(e instanceof ExprError); return e; } return assert.fail(`no error for ${src}`); };
  assert.equal(err('').key, 'expr.empty');
  assert.equal(err('1 + ').key, 'expr.unexpectedEnd');
  const unknown = err('vonMises * 2', ['ux']);
  assert.equal(unknown.key, 'expr.unknownName');
  assert.equal(unknown.detail, 'vonMises');
  assert.equal(unknown.pos, 0);
  assert.equal(err('foo(1)').key, 'expr.unknownFunction');
  assert.equal(err('atan2(1)').key, 'expr.arguments');
  assert.equal(err('(1 + 2').key, 'expr.expected');
  assert.equal(err('1 $ 2').key, 'expr.badChar');
  assert.equal(err('1 2').key, 'expr.unexpected');
  // No way out of the formula: names are only the result's values and the functions here.
  assert.equal(err('constructor').key, 'expr.unknownName');
  assert.equal(err('globalThis.process').key, 'expr.badChar');
});

test('expressions: evaluated at every node, with the coordinates in metres', () => {
  const positions = new Float32Array([0, 0, 0, 10, 0, 0, 0, 20, 0]);
  const fields = { vonMises: new Float32Array([1e6, 2e6, 3e6]), vector: new Float32Array(9) };
  const vars = expressionVariables(fields, positions, UNIT);
  assert.deepEqual(vars.names, ['vonMises', 'x', 'y', 'z'], 'vector fields are not offered, coordinates are');
  const v = evaluateExpression('vonMises / 1e6 + x * 1000 + y', fields, positions, UNIT);
  assert.ok(Math.abs(v[0] - 1) < 1e-6 && Math.abs(v[1] - 12) < 1e-5 && Math.abs(v[2] - 3.02) < 1e-5, String([...v]));
  assert.ok(Number.isNaN(evaluateExpression('sqrt(-vonMises)', fields, positions, UNIT)[0]), 'undefined values are NaN');
});

test('a path samples a field linearly inside the elements and leaves gaps outside', () => {
  // Two tetrahedra of a unit cube's corner (shared face), a field equal to x + 2y + 3z.
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1]);
  const info = { positions, tets: new Uint32Array([0, 1, 2, 3, 1, 2, 3, 4]), tetRegion: new Uint32Array([0, 0]), bodies: [{ id: 'b' }] };
  const f = new Float32Array([0, 1, 2, 3, 6]);
  const r = sampleAlong(info, f, [0.1, 0.1, 0.1], [0.9, 0.9, 0.9], 9);
  assert.equal(r.values.length, 9);
  for (let i = 0; i < 9; i++) { const p = r.points[i]; assert.ok(Math.abs(r.values[i] - (p[0] + 2 * p[1] + 3 * p[2])) < 1e-5, `at ${p}: ${r.values[i]}`); }
  assert.ok(Math.abs(r.s.at(-1) - Math.hypot(0.8, 0.8, 0.8)) < 1e-12);
  const out = sampleAlong(info, f, [-1, 0.1, 0.1], [0.2, 0.1, 0.1], 5);
  assert.ok(Number.isNaN(out.values[0]) && Number.isFinite(out.values.at(-1)), 'outside the elements: no value');
});

test('sizing controls go to the solver in model units, and only when they have something picked', () => {
  const p = createProject('t');
  addBody(p, 'box', { params: { width: 40, depth: 20, height: 10 } });
  const sys = addSystem(p, 'static');
  const face = { body: p.bodies[0].id, c: [20, 0, 0], n: [1, 0, 0], a: 200 };
  const z = addSizing(sys, 'faces');
  z.size = 0.001;
  assert.equal(buildJob(p, sys).mesh.sizings, undefined, 'nothing picked yet');
  z.faces.push(face);
  const e = addSizing(sys, 'edges');
  e.edges.push([face, { ...face, c: [0, 0, 5], n: [0, 0, 1], a: 800 }]);
  e.size = 0.0005;
  const job = buildJob(p, sys);
  assert.deepEqual(job.mesh.sizings, [{ size: 1, faces: [face] }, { size: 0.5, edges: e.edges }]);
  assert.equal(buildJob(p, sys, { analysis: 'mesh', preview: true }).mesh.sizings, undefined, 'not in the preview mesh');
  z.suppressed = true;
  assert.equal(sizingsOf(sys).length, 1);
});

test('a face sizing refines the mesh there (WebAssembly)', () => {
  const p = createProject('t');
  const b = addBody(p, 'box', { params: { width: 40, depth: 20, height: 10 } });
  const sys = addSystem(p, 'static');
  sys.mesh = { size: 0.004, order: 1 };
  const before = solve({ ...buildJob(p, sys), analysis: 'mesh' }).mesh;
  const z = addSizing(sys, 'faces');
  z.size = 0.001;
  // The +x end face of the box (centred at the origin: x = 20 mm).
  z.faces.push({ body: b.id, c: [20, 0, 0], n: [1, 0, 0], a: 200 });
  const after = solve({ ...buildJob(p, sys), analysis: 'mesh' }).mesh;
  assert.ok(after.elements > 1.5 * before.elements, `${before.elements} → ${after.elements}`);
  assert.ok(after.quality.min > 0.05, `quality ${after.quality.min}`);
  // The new nodes crowd at the picked face: more nodes at x > 15 than at x < -15 (both ends had as many).
  const xs = []; for (let i = 0; i < after.positions.length; i += 3) xs.push(after.positions[i]);
  const right = xs.filter((x) => x > 15).length; const left = xs.filter((x) => x < -15).length;
  assert.ok(right > 3 * left, `right ${right}, left ${left}`);
});

test('expressions and paths over a solved result', () => {
  const p = createProject('t');
  const b = addBody(p, 'box', { params: { width: 100, depth: 10, height: 10 } });
  const sys = addSystem(p, 'static');
  sys.mesh = { size: 0.004, order: 1 };
  addBc(sys, 'fixed', { faces: [{ body: b.id, c: [-50, 0, 0], n: [-1, 0, 0], a: 100 }] });
  addBc(sys, 'force', { vector: [0, 0, -100], faces: [{ body: b.id, c: [50, 0, 0], n: [1, 0, 0], a: 100 }] });
  sys.result = solve(buildJob(p, sys));
  sys.expressions = [{ id: 'x1', name: 'MPa', expr: 'vonMises / 1e6', kind: 'ratio' }, { id: 'x2', name: 'bad', expr: 'nope + 1', kind: 'ratio' }];
  const items = resultItems(sys, sys.result);
  const mpa = items.find((i) => i.key === 'expr:x1');
  const bad = items.find((i) => i.key === 'expr:x2');
  assert.ok(mpa && bad);
  const d = displayOf(mpa, sys.result, 100);
  const vm = sys.result.result.fields.vonMises;
  for (let i = 0; i < vm.length; i += 37) assert.ok(Math.abs(d.values[i] - vm[i] / 1e6) < 1e-6 * Math.max(1, vm[i] / 1e6));
  const e = displayOf(bad, sys.result, 100);
  assert.equal(e.values, null);
  assert.equal(e.error.key, 'expr.unknownName');
  // Along the beam's axis the deflection grows towards the loaded end.
  const disp = displayOf(items.find((i) => i.key === 'displacement'), sys.result, 100);
  const chart = pathChart({ id: 'l', name: 'L1', start: [-49, 0, 0], end: [49, 0, 0], points: 25 }, disp, sys.result.mesh, 'Total deformation');
  const y = chart.series[0].y;
  assert.equal(y.length, 25);
  assert.ok(y.every((v) => Number.isFinite(v)), 'the axis lies inside the beam');
  for (let i = 1; i < y.length; i++) assert.ok(y[i] >= y[i - 1] - 1e-12 * Math.abs(y.at(-1)), `not growing at ${i}`);
  assert.ok(Math.abs(chart.series[0].x.at(-1) - 0.098) < 1e-9, 'distance in metres');
  assert.equal(pathChart({ id: 'm', start: [200, 0, 0], end: [300, 0, 0] }, disp, sys.result.mesh, 't'), null, 'a path outside the model has no chart');
});
