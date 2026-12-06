// FEM workbench: the solvers against known answers (cantilever tip deflection PL³/3EI, self weight wL⁴/8EI, a
// cantilever's first natural frequency, 1D conduction), the analysis objects and commands, the result picture
// (colours, legend, deformation), the summary and CSV, and that recomputing never solves again.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { TYPES } from '../../src/core/types.js';
import { hasIcon } from '../../src/icons.js';
import '../../src/wb/index.js';
import { COMMANDS, command, workbench } from '../../src/wb/registry.js';
import { makeAnalysis, addMember, solveAnalysis, storeResult, meshPreview, membersOf } from '../../src/wb/fem.js';
import { resultDisplay, resultCsv, summaryLines, fieldOf, colorOf, availableTypes } from '../../src/wb/fem-results.js';
import { boundaryOf } from '../../src/wb/fem-solve.js';
import { addMaterial } from '../../src/wb/material.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
before(async () => { await loadKernel(); });

const L = 100; const B = 10; const H = 10; const E = 200000; const I = (B * H ** 3) / 12;
const within = (value, expected, rel, what) => assert.ok(Math.abs(value - expected) <= rel * Math.abs(expected), `${what}: ${value} vs ${expected} (±${rel * 100}%)`);

/** A document with a 100 × 10 × 10 bar (Face1 at x = 0, Face2 at x = 100) and an analysis of it. */
async function beam({ solver = 'Static', material = { Source: 'Custom', YoungsModulus: E, PoissonRatio: 0.3, Density: 7850, YieldStrength: 250, ThermalConductivity: 50 } } = {}) {
  const doc = new CadDocument({ name: 'Beam' }); doc.kernel = rep; doc.language = 'en';
  const bar = doc.addObject('part.box', { props: { Length: L, Width: B, Height: H } }).name;
  await doc.recompute();
  const a = makeAnalysis(doc, { shapes: [bar], solver });
  const m = membersOf(doc, a).materials[0];
  for (const [k, v] of Object.entries(material)) doc.setProp(m.name, k, v);
  doc.setProp(membersOf(doc, a).meshes[0].name, 'ElementSize', 5);
  await doc.recompute();
  return { doc, bar, a };
}

const shapeOf = (doc) => (n) => doc.results.get(n)?.shape ?? null;
const solve = (doc, a) => solveAnalysis(doc, a, { shapeOf: shapeOf(doc) });

test('static: cantilever tip deflection PL³/3EI and root stress', async () => {
  const { doc, bar, a } = await beam();
  addMember(doc, a, 'fem.fixed', { References: [{ obj: bar, subs: ['Face1'] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: bar, subs: ['Face2'] }], Force: 100, Direction: [0, 0, -1] });
  await doc.recompute();
  const out = solve(doc, a);
  const s = out.summary;
  const exact = (100 * L ** 3) / (3 * E * I);
  within(s.maxDisplacement, exact, 0.03, 'tip deflection');
  // Bending stress at the root M c / I = 60 MPa (the corner of a clamped root runs a little under / over it).
  within(s.maxStress, (100 * L * (H / 2)) / I, 0.15, 'root stress');
  within(-s.appliedForce[2], 100, 1e-6, 'applied load');
  within(s.reaction[2], 100, 0.01, 'reaction balances the load');
  assert.ok(s.minSafetyFactor > 3.5 && s.minSafetyFactor < 5, `safety factor ${s.minSafetyFactor}`);
  assert.equal(out.data.mesh.order, 2);
  console.log(`  cantilever: ${s.maxDisplacement} mm vs ${exact.toFixed(5)} mm (${(((s.maxDisplacement - exact) / exact) * 100).toFixed(2)} %), ${s.maxStress} MPa vs 60 MPa, ${s.mesh.nodes} nodes, ${s.ms} ms`);
});

test('static: a force on edges and self weight wL⁴/8EI', async () => {
  const { doc, bar, a } = await beam();
  addMember(doc, a, 'fem.fixed', { References: [{ obj: bar, subs: ['Face1'] }] });
  // The four edges of the tip face (Face2 at x = 100).
  const shape = doc.results.get(bar).shape;
  const tipEdges = shape.edges.map((e, i) => [e, i]).filter(([e]) => Math.abs(e.pointAt(0).x - L) < 1e-6 && Math.abs(e.pointAt(1).x - L) < 1e-6).map(([, i]) => `Edge${i + 1}`);
  assert.equal(tipEdges.length, 4);
  const force = addMember(doc, a, 'fem.force', { References: [{ obj: bar, subs: tipEdges }], Force: 100, Direction: [0, 0, -1] });
  await doc.recompute();
  const r1 = solve(doc, a).summary;
  within(r1.maxDisplacement, (100 * L ** 3) / (3 * E * I), 0.05, 'edge-loaded tip deflection');
  within(-r1.appliedForce[2], 100, 1e-6, 'edge load total');
  // Self weight only.
  doc.removeObjects([force]);
  doc.setProp(a, 'Group', doc.get(a).props.Group.filter((n) => doc.get(n)));
  addMember(doc, a, 'fem.gravity', {});
  await doc.recompute();
  const r2 = solve(doc, a).summary;
  const w = 7850e-9 * 9.81 * B * H;
  within(r2.maxDisplacement, (w * L ** 4) / (8 * E * I), 0.04, 'self-weight deflection');
  console.log(`  edge load: ${r1.maxDisplacement} mm; self weight: ${r2.maxDisplacement} mm vs ${((w * L ** 4) / (8 * E * I)).toExponential(4)} mm`);
});

test('frequency: a cantilever bar’s first natural frequency', async () => {
  const { doc, bar, a } = await beam({ solver: 'Frequency' });
  addMember(doc, a, 'fem.fixed', { References: [{ obj: bar, subs: ['Face1'] }] });
  await doc.recompute();
  const out = solve(doc, a);
  const rhoA = 7850e-12 * B * H;
  const f1 = ((1.875104 ** 2) / (2 * Math.PI)) * Math.sqrt((E * I) / (rhoA * L ** 4));
  within(out.summary.frequencies[0], f1, 0.03, 'first bending frequency');
  within(out.summary.frequencies[1], f1, 0.03, 'the other bending direction (square section)');
  assert.equal(out.data.modes.length, 4);
  assert.equal(out.data.modes[0].shape.length, out.data.nodes.length);
  console.log(`  frequency: ${out.summary.frequencies[0]} Hz vs ${f1.toFixed(2)} Hz (${(((out.summary.frequencies[0] - f1) / f1) * 100).toFixed(2)} %)`);
});

test('thermal: 1D conduction (fixed temperatures, then heat flux)', async () => {
  const { doc, bar, a } = await beam({ solver: 'Thermal' });
  const hot = addMember(doc, a, 'fem.temperature', { References: [{ obj: bar, subs: ['Face1'] }], Temperature: 100 });
  addMember(doc, a, 'fem.temperature', { References: [{ obj: bar, subs: ['Face2'] }], Temperature: 20 });
  await doc.recompute();
  const out = solve(doc, a);
  within(out.summary.max, 100, 1e-6, 'hot end'); within(out.summary.min, 20, 1e-6, 'cold end');
  // Linear in x, heat flow k A ΔT / L = 50e-3 W/(mm·K) × 100 mm² × 80 K / 100 mm = 4 W.
  const n = out.data.nodes.length / 3;
  let worst = 0;
  for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(out.data.T[i] - (100 - 0.8 * out.data.nodes[3 * i])));
  assert.ok(worst < 1e-3, `linear profile (worst ${worst} K)`);
  within(out.summary.heatOut, 4, 0.01, 'heat flow');
  // 4 W into Face1 instead of 100 °C: the hot end climbs to 20 + q L / (k A) = 100 °C.
  doc.removeObjects([hot]);
  doc.setProp(a, 'Group', doc.get(a).props.Group.filter((x) => doc.get(x)));
  addMember(doc, a, 'fem.heatFlux', { References: [{ obj: bar, subs: ['Face1'] }], HeatFlow: 4 });
  await doc.recompute();
  const r2 = solve(doc, a).summary;
  within(r2.max, 100, 0.01, 'heat-flux end temperature');
  console.log(`  thermal: profile error ${worst.toExponential(2)} K, heat flow ${out.summary.heatOut} W; flux end ${r2.max} °C`);
});

test('the material comes from a material object assigned to the shape', async () => {
  const { doc, bar, a } = await beam();
  // Remove the analysis's own material: the body then takes its assigned aluminium.
  const own = membersOf(doc, a).materials.map((m) => m.name);
  doc.removeObjects(own);
  doc.setProp(a, 'Group', doc.get(a).props.Group.filter((x) => doc.get(x)));
  addMaterial(doc, { libraryId: 'al-6061', objects: [bar] });
  addMember(doc, a, 'fem.fixed', { References: [{ obj: bar, subs: ['Face1'] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: bar, subs: ['Face2'] }], Force: 100 });
  await doc.recompute();
  const out = solve(doc, a);
  assert.equal(out.summary.materials[0].E, 69000);
  within(out.summary.maxDisplacement, (100 * L ** 3) / (3 * 69000 * I), 0.03, 'aluminium deflection');
  assert.deepEqual(out.warnings, []);
});

test('the result object: stored data, coloured mesh, legend, deformation; recompute does not solve again', async () => {
  const { doc, bar, a } = await beam();
  addMember(doc, a, 'fem.fixed', { References: [{ obj: bar, subs: ['Face1'] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: bar, subs: ['Face2'] }], Force: 100 });
  await doc.recompute();
  const out = solve(doc, a);
  const name = doc.transact('solve', (d) => storeResult(d, a, out));
  let t0 = Date.now();
  let rr = await doc.recompute();
  assert.deepEqual(rr.errors, []);
  const r = doc.results.get(name);
  assert.equal(r.mesh.colors.length, r.mesh.vertices.length);
  assert.ok(r.labels.length >= 6, 'legend ticks, title and min / max');
  assert.equal(doc.get(bar).view.Visibility, false, 'the solid is hidden under the result');
  assert.equal(r.info.type, 'von Mises stress');
  // Switch to displacement Z: only recolours (no solver: fast), and the extremes follow.
  doc.setProp(name, 'ResultType', 'Displacement Z');
  t0 = Date.now();
  rr = await doc.recompute();
  assert.ok(Date.now() - t0 < 1000, 'recolouring is quick');
  const r2 = doc.results.get(name);
  within(-r2.info.min, out.summary.maxDisplacement, 0.01, 'displacement Z min = tip deflection');
  assert.ok(r2.info.scale > 0, 'automatic deformation scale');
  // The deformed picture moves the tip down by scale × deflection.
  const und = resultDisplay(out.data, { ResultType: 'Displacement Z', ShowDeformed: false, ShowLegend: false });
  const def = resultDisplay(out.data, { ResultType: 'Displacement Z', DeformationScale: 100, ShowLegend: false });
  const zmin = (m) => { let z = Infinity; for (let i = 2; i < m.vertices.length; i += 3) z = Math.min(z, m.vertices[i]); return z; };
  within(zmin(und.mesh) - zmin(def.mesh), 100 * out.summary.maxDisplacement, 0.05, 'deformation scale');
  // Every available result type draws.
  for (const t of availableTypes(out.data)) assert.equal(resultDisplay(out.data, { ResultType: t }).info.type, t);
  assert.ok(fieldOf(out.data, 'Safety factor').values.every((v) => v > 0));
  // Fixed colour range: values outside are clamped to the end colours.
  const fixed = resultDisplay(out.data, { ResultType: 'von Mises stress', AutoRange: false, RangeMin: 0, RangeMax: 1, ShowLegend: false });
  assert.ok(fixed.mesh.colors.length > 0);
  assert.deepEqual(colorOf(2), colorOf(1));
});

test('the boundary is closed, outward and as large as the part', async () => {
  const { doc, bar, a } = await beam();
  addMember(doc, a, 'fem.fixed', { References: [{ obj: bar, subs: ['Face1'] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: bar, subs: ['Face2'] }], Force: 1 });
  await doc.recompute();
  const out = solve(doc, a);
  const b = boundaryOf(out.model);
  const V = b.nodes; const T = b.tris;
  let vol = 0; let area = 0;
  for (let t = 0; t < T.length; t += 3) {
    const p = [0, 1, 2].map((k) => [V[3 * T[t + k]], V[3 * T[t + k] + 1], V[3 * T[t + k] + 2]]);
    vol += (p[0][0] * (p[1][1] * p[2][2] - p[1][2] * p[2][1]) - p[0][1] * (p[1][0] * p[2][2] - p[1][2] * p[2][0]) + p[0][2] * (p[1][0] * p[2][1] - p[1][1] * p[2][0])) / 6;
    const u = [0, 1, 2].map((k) => p[1][k] - p[0][k]); const v = [0, 1, 2].map((k) => p[2][k] - p[0][k]);
    area += 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
  }
  within(vol, L * B * H, 1e-3, 'enclosed volume (outward triangles)');
  within(area, 2 * (L * B + L * H + B * H), 1e-3, 'surface area');
});

test('summary, CSV and mesh preview', async () => {
  const { doc, bar, a } = await beam();
  addMember(doc, a, 'fem.fixed', { References: [{ obj: bar, subs: ['Face1'] }] });
  addMember(doc, a, 'fem.pressure', { References: [{ obj: bar, subs: ['Face6'] }], Pressure: 0.1 });
  await doc.recompute();
  const out = solve(doc, a);
  // A pressure of 0.1 MPa on the 100 × 10 top face is 100 N.
  within(-out.summary.appliedForce[2], 100, 1e-3, 'pressure resultant');
  const en = summaryLines(out.data, 'en'); const ko = summaryLines(out.data, 'ko');
  assert.ok(en.some((l) => l.startsWith('Max von Mises stress')) && ko.some((l) => l.startsWith('최대 폰 미제스 응력')));
  assert.equal(en.length, ko.length);
  const csv = resultCsv(out.data).split('\r\n');
  assert.equal(csv[0], 'node,x,y,z,ux,uy,uz,u,von_mises,principal_max,principal_min,safety_factor');
  assert.equal(csv.length - 1, out.data.nodes.length / 3);
  assert.equal(csv[1].split(',').length, 12);
  const mesh = membersOf(doc, a).meshes[0].name;
  const pv = meshPreview(doc, mesh, rep());
  assert.ok(pv.info.elements > 100 && pv.preview.segments.length % 6 === 0);
  doc.setProp(mesh, 'Preview', pv.preview);
  await doc.recompute();
  assert.ok(doc.results.get(mesh).lines.length > 50, 'mesh lines drawn');
  // The shape changes: the preview is out of date and not drawn.
  doc.setProp(bar, 'Length', 120);
  await doc.recompute();
  assert.equal(doc.results.get(mesh).lines, undefined);
});

/** A stand-in for the app: the methods the commands call. */
function fakeApp(doc, { selection = [], form = null } = {}) {
  const app = {
    sel: selection, notes: [], reports: [], saved: [],
    hasDoc: () => true, doc: () => doc, lang: () => 'en', R: rep,
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))],
    selection: () => app.sel,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    transact: (label, fn) => doc.transact(label, fn),
    recompute: () => doc.recompute(),
    notify: (kind, text) => app.notes.push([kind, text]),
    report: (text, kind) => app.reports.push([text, kind]),
    select: (list) => { app.sel = list.map((obj) => ({ obj, sub: '' })); },
    form: async (spec) => (form ? { ...Object.fromEntries(spec.fields.filter((f) => f.key).map((f) => [f.key, f.value])), ...form } : null),
    create: async (type, { props }) => { const o = doc.addObject(type, { props }); await doc.recompute(); return o.name; },
    openTask: () => {},
    saveFile: async (name, data) => { app.saved.push([name, data]); return name; },
  };
  return app;
}

test('commands: analysis, constraints, solve, results, purge', async () => {
  const doc = new CadDocument({ name: 'Cmd' }); doc.kernel = rep; doc.language = 'en';
  const bar = doc.addObject('part.box', { props: { Length: L, Width: B, Height: H } }).name;
  await doc.recompute();
  let app = fakeApp(doc, { selection: [{ obj: bar, sub: '' }] });
  const a = await command('fem.analysis').run(app);
  assert.equal(doc.get(a).type, 'fem.analysis');
  const m = membersOf(doc, a);
  assert.equal(m.meshes.length, 1); assert.equal(m.solvers.length, 1); assert.equal(m.materials.length, 1);
  app = fakeApp(doc, { selection: [{ obj: bar, sub: 'Face1' }] });
  const fixed = await command('fem.fixed').run(app);
  assert.deepEqual(doc.get(fixed).props.References, [{ obj: bar, subs: ['Face1'] }]);
  assert.ok(doc.get(a).props.Group.includes(fixed));
  assert.ok(doc.results.get(fixed).lines.length > 0, 'the constraint draws a symbol');
  app = fakeApp(doc, { selection: [{ obj: bar, sub: 'Face2' }] });
  const force = await command('fem.force').run(app);
  assert.ok(doc.results.get(force).labels[0].text.includes('100 N'));
  app = fakeApp(doc, { selection: [{ obj: a, sub: '' }] });
  assert.ok(command('fem.solve').enabled(app));
  const result = await command('fem.solve').run(app);
  assert.ok(result, JSON.stringify(app.notes));
  assert.equal(doc.get(result).type, 'fem.result');
  assert.ok(app.reports.some(([t]) => t.startsWith('Max displacement')));
  assert.equal(app.notes.at(-1)[0], 'success');
  // Results: show (form), summary, CSV.
  app = fakeApp(doc, { selection: [{ obj: result, sub: '' }], form: { ResultType: 'Displacement' } });
  await command('fem.resultShow').run(app);
  assert.equal(doc.get(result).props.ResultType, 'Displacement');
  const lines = command('fem.resultSummary').run(app);
  assert.ok(lines.some((l) => l.includes('Safety factor')));
  await command('fem.exportCsv').run(app);
  assert.ok(app.saved[0][0].endsWith('.csv') && app.saved[0][1].startsWith('node,'));
  // Switching to frequency analysis and solving again makes a second result kind.
  await command('fem.solverFrequency').run(app);
  assert.ok(command('fem.solverFrequency').checked(app));
  app = fakeApp(doc, { selection: [{ obj: a, sub: '' }] });
  const modal = await command('fem.solve').run(app);
  assert.equal(doc.get(modal).props.Data.kind, 'modal');
  // Solving without constraints reports a clear error.
  await command('fem.purgeResults').run(app);
  assert.equal(membersOf(doc, a).results.length, 0);
  assert.equal(doc.get(bar).view.Visibility, true);
  doc.setProp(fixed, 'Suppressed', true);
  await command('fem.solve').run(app);
  assert.equal(app.notes.at(-1)[0], 'error');
  assert.match(app.notes.at(-1)[1], /no fixed/);
});

test('every FEM type and command has Korean and English names, its own icon, and the workbench lists them', () => {
  const types = [...TYPES.values()].filter((t) => t.id.startsWith('fem.'));
  assert.ok(types.length >= 14, `${types.length} types`);
  for (const t of types) {
    assert.ok(t.ko && t.en && hasIcon(t.icon), t.id);
    for (const p of t.props) assert.ok(p.ko && p.en, `${t.id}.${p.key}`);
  }
  const cmds = [...COMMANDS.values()].filter((c) => c.id.startsWith('fem.'));
  assert.ok(cmds.length >= 20, `${cmds.length} commands`);
  for (const c of cmds) {
    assert.ok(c.ko && c.en && c.tipKo && c.tipEn, c.id);
    assert.ok(/[가-힣]/.test(c.ko) || /^FEM/.test(c.ko), `${c.id} Korean`);
    assert.ok(c.icon.startsWith('fem') && hasIcon(c.icon), `${c.id} icon`);
  }
  assert.equal(new Set(cmds.map((c) => c.icon)).size, cmds.length, 'one icon per command');
  const wb = workbench('fem');
  assert.equal(wb.order, 80); assert.equal(wb.icon, 'femWorkbench');
  const listed = new Set();
  const visit = (items) => { for (const it of items) { if (typeof it === 'string') listed.add(it); else if (it.flyout) visit(it.flyout); else if (it.sub) visit(it.sub.items); } };
  for (const bar of wb.toolbars) visit(bar.items);
  for (const c of cmds) assert.ok(listed.has(c.id), `${c.id} on a toolbar`);
});

test('no third-party product names in the FEM and material sources', () => {
  const files = ['src/wb/fem.js', 'src/wb/fem-types.js', 'src/wb/fem-solve.js', 'src/wb/fem-results.js', 'src/wb/fem-more-types.js', 'src/wb/fem-post.js', 'src/wb/fem-run.js', 'src/workers/fem-worker.js', 'src/wb/material.js', 'src/wb/material-lib.js', 'src/icons-wb/fem.js', ...fs.readdirSync(path.join(root, 'src/cad/fem')).map((f) => `src/cad/fem/${f}`)];
  const banned = new RegExp(['free' + 'cad', 'open' + 'scad', 'solid' + 'works', 'aba' + 'qus', 'an' + 'sys', 'calcu' + 'lix', 'nas' + 'tran', 'com' + 'sol'].join('|'), 'i');
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(root, f), 'utf8'), banned, f);
});
