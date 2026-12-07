// The last FEM commands (src/wb/fem-gaps.js and its kernels): gear, belt and rigid-body loads, multilinear and
// hyperelastic materials, a reinforced material, boundary layers, regions and implicit functions, stress
// linearisation and histograms, 1D pipe networks against Hagen–Poiseuille, the electric force on a capacitor plate
// against ½ε₀E²A, 2D eddy currents against the skin depth, a 3D magnet and a transient flow; the external solver
// decks (written from an analysis) and their answer readers on sample text; the gathering hooks; the commands (labels,
// own icons, menus and drop-downs), job control, the pipe network command and the examples browser. No external
// program is ever run.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { TYPES } from '../../src/core/types.js';
import '../../src/wb/index.js';
import { COMMANDS, command, workbench } from '../../src/wb/registry.js';
import { makeAnalysis, addMember, solveAnalysis, storeResult, membersOf } from '../../src/wb/fem.js';
import { gatherStudy, solveStudy } from '../../src/wb/fem-solve.js';
import { summaryLines } from '../../src/wb/fem-results.js';
import { FEM_GAP_GROUPS, gatherNetwork, reinforcedMaterial, cylinderOfFace, linearizedValues, histogramOf, tableRows, tableCsv, functionDef } from '../../src/wb/fem-gaps.js';
import { writeDecks, readAnswer, caseEquations, fromCaseUnits, DECK_KINDS } from '../../src/wb/fem-external.js';
import { FEM_EXAMPLES, buildExample } from '../../src/wb/fem-examples.js';
import ICONS from '../../src/icons-wb/fem-gaps.js';
import { gearForces, gearLoad, beltTensions, pulleyLoad, parseYieldPoints, curveYield, reinforcedValues, boundaryLayer, regionTest, implicitFunction, linearize, histogram, histogramSvg } from '../../src/cad/fem/gaps.js';
import { neoHookeanUpdate } from '../../src/cad/fem/hyperelastic.js';
import { solveNetwork, frictionFactor } from '../../src/cad/fem/network.js';
import { readFrd, readF06, readF06Frequencies, readCompactDisplacements, writeCase } from '../../src/cad/fem/decks.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
before(async () => { await loadKernel(); });

const near = (v, e, rel, what) => assert.ok(Math.abs(v - e) <= rel * Math.abs(e) + 1e-12, `${what}: ${v} vs ${e} (±${rel * 100}%)`);
const shapeOf = (doc) => (n) => doc.results.get(n)?.shape ?? null;

/** A document with a box and an analysis of it. */
async function boxDoc({ L = 100, W = 10, H = 10, solver = 'Static', size = 10, material = { Source: 'Custom', YoungsModulus: 200000, PoissonRatio: 0.3 } } = {}) {
  const doc = new CadDocument({ name: 'Box' }); doc.kernel = rep; doc.language = 'en';
  const box = doc.addObject('part.box', { props: { Length: L, Width: W, Height: H } }).name;
  await doc.recompute();
  const a = makeAnalysis(doc, { shapes: [box], solver });
  const M = membersOf(doc, a);
  for (const [k, v] of Object.entries(material)) doc.setProp(M.materials[0].name, k, v);
  doc.setProp(M.meshes[0].name, 'ElementSize', size);
  await doc.recompute();
  return { doc, box, a };
}

// ───────────────────────── kernels

test('gear and belt forces: Ft = 2T/d, Fr = Ft tan α / cos β, Fa = Ft tan β; T1 − T2 = 2T/D and T1 = T2 e^{μθ}', () => {
  const g = gearForces({ torque: 50000, diameter: 100, pressureAngle: 20, helixAngle: 15 });
  near(g.tangential, 1000, 1e-12, 'Ft'); near(g.radial, (1000 * Math.tan(Math.PI / 9)) / Math.cos(Math.PI / 12), 1e-12, 'Fr'); near(g.axial, 1000 * Math.tan(Math.PI / 12), 1e-12, 'Fa');
  const load = gearLoad({ center: [0, 0, 0], axis: [0, 0, 1], toward: [1, 0, 0], torque: 50000, diameter: 100, pressureAngle: 20 });
  assert.deepEqual(load.point, [50, 0, 0]);
  near(load.moment[2], 50000, 1e-9, 'the tooth force turns the gear by T');
  near(load.force[0], -1000 * Math.tan(Math.PI / 9), 1e-9, 'radial part toward the centre');
  const b = beltTensions({ torque: 20000, diameter: 100, otherDiameter: 100, centerDistance: 400, friction: 0.3 });
  near(b.tight - b.slack, 400, 1e-9, 'T1 − T2'); near(b.tight / b.slack, Math.exp(0.3 * Math.PI), 1e-9, 'Euler–Eytelwein'); near(b.wrap, Math.PI, 1e-12, 'equal pulleys wrap π');
  const p = pulleyLoad({ center: [0, 0, 0], axis: [0, 0, 1], toward: [1, 0, 0], torque: 20000, diameter: 100, otherDiameter: 100, centerDistance: 400, friction: 0.3 });
  near(p.force[0], b.tight + b.slack, 1e-9, 'both strands pull toward the other pulley'); near(p.moment[2], 20000, 1e-12, 'torque');
});

test('multilinear yield curves, a reinforced mix and boundary-layer sizes', () => {
  const c = parseYieldPoints('300, 0.02\n250, 0\n# note\n330, 0.06');
  assert.deepEqual(c, [[0, 250], [0.02, 300], [0.06, 330]]);
  near(curveYield(c, 0.01).s, 275, 1e-12, 'interpolated'); near(curveYield(c, 0.01).h, 2500, 1e-12, 'slope');
  near(curveYield(c, 0.1).s, 330 + 750 * 0.04, 1e-9, 'extended with the last slope');
  const r = reinforcedValues({ matrix: { E: 30000, yield: 30 }, rebar: { E: 200000, yield: 500 }, ratios: [0.03, 0, 0] });
  near(r.ratio, 0.01, 1e-12, 'mean ratio'); near(r.E, 0.99 * 30000 + 0.01 * 200000, 1e-12, 'rule of mixtures'); near(r.yield, 35, 1e-12, 'strength');
  const rm = reinforcedMaterial({ Matrix: 'concrete', MatrixStrength: 30, RebarModulus: 200000, RebarYield: 500, RatioX: 0.02, RatioY: 0.02, RatioZ: 0.02 });
  assert.ok(rm.E > 30000 && rm.E < 40000 && /reinforcement/.test(rm.name), `${rm.E} ${rm.name}`);
  const bl = boundaryLayer({ first: 0.5, growth: 2, layers: 3 });
  assert.deepEqual(bl.thicknesses, [0.5, 1, 2]); near(bl.total, 3.5, 1e-12, 'total');
});

test('regions, implicit functions, linearisation and histograms', () => {
  const poly = regionTest({ mode: 'Polygon', points: [[0, 0, 5], [10, 0, 5], [10, 10, 5], [0, 10, 5]], direction: [0, 0, 1] });
  assert.ok(poly([5, 5, -100]) && !poly([15, 5, 0]), 'a polygon swept along the view');
  assert.ok(regionTest({ mode: 'Sphere', center: [0, 0, 0], radius: 2 })([1, 1, 1]));
  assert.ok(regionTest({ mode: 'Box', min: [0, 0, 0], max: [1, 1, 1] })([0.5, 0.5, 0.5]));
  assert.ok(implicitFunction({ kind: 'Sphere', center: [0, 0, 0], radius: 1 })([0, 0, 0]) < 0);
  assert.ok(implicitFunction({ kind: 'Cylinder', center: [0, 0, 0], axis: [0, 0, 1], radius: 1 })([0.5, 0, 100]) < 0);
  near(implicitFunction({ kind: 'Box', min: [0, 0, 0], max: [2, 2, 2] })([3, 1, 1]), 1, 1e-12, 'box distance');
  const s = Array.from({ length: 21 }, (_, i) => i / 20), lin = linearize(s, s.map((x) => 100 - 50 * x));
  near(lin.membrane, 75, 1e-9, 'membrane = mean'); near(Math.abs(lin.bending), 25, 1e-6, 'bending = half the linear span'); assert.ok(lin.peak < 1e-6, 'a linear profile has no peak');
  const h = histogram([1, 2, 2, 3, 3, 3, 4], 3);
  assert.equal(h.counts.reduce((x, y) => x + y, 0), 7); assert.equal(h.n, 7);
  assert.match(histogramSvg(h, { title: 'T' }), /^<svg[\s\S]*<rect/);
});

test('neo-Hookean: small strains give the linear law, J = det F', () => {
  const lambda = 1000, mu = 400, out = { S: new Float64Array(6), D: new Float64Array(36) };
  neoHookeanUpdate([1e-6, 0, 0, 0, 0, 0], { lambda, mu }, out);
  near(out.S[0], (lambda + 2 * mu) * 1e-6, 1e-4, 'S11'); near(out.S[1], lambda * 1e-6, 1e-4, 'S22');
  near(out.D[0], lambda + 2 * mu, 1e-4, 'tangent'); near(out.D[21], mu, 1e-4, 'shear tangent');
  neoHookeanUpdate([0.105, 0, 0, 0, 0, 0], { lambda, mu }, out);
  near(out.J, Math.sqrt(1.21), 1e-12, 'J');
});

test('1D pipe network: laminar Hagen–Poiseuille, turbulent friction and mass balance at a tee', () => {
  const D = 10, L = 1000, dp = 20, mu = 1e-3;
  const r = solveNetwork({ junctions: [[0, 0, 0], [L, 0, 0]], sections: [{ a: 0, b: 1, kind: 'Pipe', diameter: D }], boundaries: [{ junction: 0, pressure: dp }, { junction: 1, pressure: 0 }], fluid: { density: 1000, viscosity: mu } });
  near(r.flows[0], (Math.PI * (D * 1e-3) ** 4 * dp) / (128 * mu * L * 1e-3), 1e-4, 'Q = πD⁴Δp/128μL');
  assert.ok(r.ok && r.reynolds[0] < 2300);
  near(frictionFactor(1e5, 0), 0.0180, 0.02, 'smooth pipe at Re 1e5');
  const t = solveNetwork({ junctions: [[0, 0, 0], [1000, 0, 0], [1000, 800, 0], [1000, -600, 0]], sections: [{ a: 0, b: 1, kind: 'Pipe', diameter: 25 }, { a: 1, b: 2, kind: 'Valve', diameter: 20, opening: 0.6 }, { a: 1, b: 3, kind: 'Pipe', diameter: 20 }],
    boundaries: [{ junction: 0, pressure: 200000 }, { junction: 2, pressure: 100000 }, { junction: 3, pressure: 100000 }], fluid: { density: 1000, viscosity: 1e-3 } });
  assert.ok(t.ok, `converged (${t.residual})`);
  near(t.flows[0], t.flows[1] + t.flows[2], 1e-6, 'what comes in leaves');
  near(t.losses[0] + t.losses[1], 100000, 1e-3, 'losses add up to the pressure drop');
  assert.equal(solveNetwork({ junctions: [[0, 0, 0], [1, 0, 0]], sections: [{ a: 0, b: 1 }], boundaries: [] }).error, 'no-pressure');
});

// ───────────────────────── decks and answers

const frdText = () => {
  const f = (x) => x.toExponential(5).padStart(12);
  const node = (id, v) => ` -1${String(id).padStart(10)}${v.map(f).join('')}`;
  return ['    1C', '    2C                             4                                     1', node(1, [0, 0, 0]), node(2, [1, 0, 0]), node(3, [0, 1, 0]), node(4, [0, 0, 1]), ' -3',
    '    3C                             1                                     1', ' -1         1    3    0    1', ' -2         1         2         3         4', ' -3',
    '  100CL  101 0.00000E+00         4                     0    1           1', '  -4  DISP        4    1', ' -5  D1          1    2    1    0', node(1, [0, 0, 0]), node(2, [0.001, 0, 0]), node(3, [0, 0.002, 0]), node(4, [0, 0, 0.003]), ' -3', '9999'].join('\n');
};

test('answers as the packaged solvers write them: coordinate-system listings, eigenvalues, modal result sets, SI case output', () => {
  // The bulk data program prints "grid  coord-sys  T1 T2 T3 R1 R2 R3" (after echoing the case control's DISPLACEMENT request).
  const f06 = ['DISPLACEMENT(PRINT) = ALL', 'STRESS(PRINT) = ALL', '                                                       D I S P L A C E M E N T S',
    '           GRID     COORD      T1            T2            T3            R1            R2            R3', '                     SYS',
    '              1        0  0.0           0.0           0.0           0.0           0.0           0.0', '              2        0 -1.140242E-03 -3.760688E-04 -5.259526E-04  0.0           0.0           0.0',
    '                MAX* :    1.493826E-02  3.993632E-04  1.999154E-01  0.0           0.0           0.0'].join('\n');
  const t = readF06(f06);
  assert.equal(t.size, 2); assert.deepEqual(t.get(2), [-1.140242e-3, -3.760688e-4, -5.259526e-4]);
  // A frequency run: the eigenvalue table and mode 1's eigenvector.
  const modal = ['                                            R E A L   E I G E N V A L U E S', '    MODE  EXTRACTION      EIGENVALUE           RADIANS              CYCLES            GENERALIZED         GENERALIZED', '   NUMBER   ORDER                                                                        MASS              STIFFNESS', '',
    '        1       1        2.595004E+07        5.094118E+03        8.107541E+02        1.000000E+00        2.595004E+07', '        2       2        2.595895E+07        5.094992E+03        8.108932E+02        1.000000E+00        2.595895E+07', '',
    '                                                         E I G E N V E C T O R', '              2        0  1.455285E-07 -1.618212E-01  1.618213E-01  0.0           0.0           0.0',
    '                                                         E I G E N V E C T O R', '              2        0  9.0  9.0  9.0  0.0  0.0  0.0'].join('\n');
  assert.deepEqual(readF06Frequencies(modal), [810.7541, 810.8932]);
  assert.deepEqual(readF06(modal).get(2), [1.455285e-7, -0.1618212, 0.1618213], 'mode 1’s shape');
  const deck = { nodes: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], elements: [0, 1, 2, 3], npe: 4 };
  assert.deepEqual(readAnswer('bdf', [{ name: 'job.F06', text: modal }], deck).frequencies, [810.7541, 810.8932]);
  // The structural result file of a frequency step: one result set per mode, its frequency in the set header.
  const frd = frdText().split('\n');
  const at = frd.findIndex((l) => l.startsWith('  100CL'));
  const set = (k, f) => [`  100CL  10${k} ${f.toFixed(7)}         4                     2    ${k}MODAL      1`, ...frd.slice(at + 1, frd.length - 1)];
  const two = [...frd.slice(0, at), ...set(1, 810.7540608), ...set(2, 4863.676)].join('\n') + '\n9999';
  const m = readFrd(two.replace(/(\n\s+100CL\s+102[^\n]*\n(?:[^\n]*\n){2})( -1\s+2\s+)1\.00000e-3/, '$1$29.00000e+0'));
  assert.deepEqual(m.frequencies, [810.7540608, 4863.676]);
  assert.equal(m.pointData.Displacement.values[3], 0.001, 'mode 1’s shape kept');
  // The multiphysics case answers in SI: back to mm, °C, MPa.
  const si = fromCaseUnits({ nodes: Float64Array.from([0.1, 0, 0]), cells: [], groups: [], pointData: { displacement: { components: 3, values: Float64Array.from([0, 0, -2e-4]) }, temperature: { components: 1, values: Float64Array.from([393.15]) }, vonmises: { components: 1, values: Float64Array.from([5e7]) } } });
  assert.deepEqual([si.nodes[0], si.pointData.Displacement.values[2], si.pointData.Temperature.values[0], si.pointData['von Mises stress'].values[0]].map((x) => Number(x.toFixed(9))), [100, -0.2, 120, 50]);
});

test('structural heat deck: flux and convection as element face loads in mW (mm, N, s)', async () => {
  const { doc, box, a } = await boxDoc({ size: 10 });
  doc.setProp(membersOf(doc, a).solvers[0].name, 'AnalysisType', 'Thermal');
  addMember(doc, a, 'fem.temperature', { References: [{ obj: box, subs: ['Face1'] }], Temperature: 20 });
  addMember(doc, a, 'fem.heatFlux', { References: [{ obj: box, subs: ['Face2'] }], HeatFlow: 5 });
  addMember(doc, a, 'fem.convection', { References: [{ obj: box, subs: ['Face3'] }], FilmCoefficient: 25, AmbientTemperature: 30 });
  await doc.recompute();
  const text = writeDecks(doc, a, rep(), { format: 'inp' }).files['job.inp'];
  const flux = [...text.split('*DFLUX')[1].split('*')[0].matchAll(/^(\d+), S([1-4]), (\S+)$/gm)];
  assert.ok(flux.length > 0);
  assert.ok(flux.every((m) => Math.abs(Number(m[3]) - 50) < 1e-6), '5 W over the 10 × 10 mm end: 0.05 W/mm² = 50 mW/mm²');
  const film = [...text.split('*FILM')[1].split('*')[0].matchAll(/^(\d+), F([1-4]), (\S+), (\S+)$/gm)];
  assert.ok(film.length > 0 && film.every((m) => Number(m[3]) === 30 && Math.abs(Number(m[4]) - 0.025) < 1e-12), 'ambient 30 °C, h 0.025 mW/(mm²·K)');
  assert.doesNotMatch(text, /\*CFLUX/);
});

test('answer readers: result file, listing and compact answers on sample text', () => {
  const m = readFrd(frdText());
  assert.equal(m.nodes.length, 12); assert.equal(m.cells[0].type, 'tet4');
  assert.deepEqual(Array.from(m.pointData.Displacement.values.slice(3, 6)), [0.001, 0, 0]);
  const f06 = ['                                             D I S P L A C E M E N T   V E C T O R', '      POINT ID.   TYPE          T1             T2             T3', '             1      G      1.000000E-03   0.0            -2.500000E-03', '             2      G      0.0            0.0             0.0', '1    MSC'].join('\n');
  const t = readF06(f06);
  assert.deepEqual(t.get(1), [0.001, 0, -0.0025]); assert.equal(t.size, 2);
  const z = readCompactDisplacements('Displacements\n  1  0.1  0.2  0.3\n  2 0 0 0\n');
  assert.deepEqual(z.get(1), [0.1, 0.2, 0.3]);
  const deck = { nodes: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], elements: [0, 1, 2, 3], npe: 4 };
  const ans = readAnswer('bdf', [{ name: 'job.f06', text: f06 }], deck);
  assert.equal(ans.mesh.pointData.Displacement.values[2], -0.0025);
  assert.equal(readAnswer('inp', [{ name: 'job.frd', text: frdText() }]).mesh.cells[0].conn.length, 4);
  assert.equal(readAnswer('z88', [{ name: 'other.txt', text: '' }], deck), null, 'no answer file');
  assert.match(writeCase({ equations: ['magnetodynamic'], frequency: 50 }), /Angular Frequency = 314\.159/);
  assert.deepEqual(caseEquations('electricforce', { flux: true }), ['electrostatic', 'electricforce', 'flux']);
});

test('decks of an analysis: structural, bulk data, compact and multiphysics, with sets and erased elements', async () => {
  const { doc, box, a } = await boxDoc({ size: 10 });
  addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: ['Face1'] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: ['Face2'] }], Force: 100, Direction: [0, 0, -1] });
  addMember(doc, a, 'fem.nodeSet', { Mode: 'Box', BoxMin: [-1, -1, -1], BoxMax: [1, 11, 11] });
  addMember(doc, a, 'fem.elementSet', { Mode: 'Sphere', Center: [50, 5, 5], Radius: 6, Erase: true });
  await doc.recompute();
  const inp = writeDecks(doc, a, rep(), { format: 'inp' });
  const text = inp.files[DECK_KINDS.inp.input];
  assert.match(text, /\*NODE, NSET=NALL/); assert.match(text, /TYPE=C3D10/); assert.match(text, /\*NSET, NSET=Node_set/); assert.match(text, /\*BOUNDARY/); assert.match(text, /\*STATIC/);
  const fz = [...text.split('*CLOAD')[1].split('*NODE FILE')[0].matchAll(/^\d+, 3, (\S+)$/gm)].reduce((s, m) => s + Number(m[1]), 0);
  near(fz, -100, 1e-6, 'nodal loads add up to the force');
  const full = (await boxDoc({ size: 10 }));
  addMember(full.doc, full.a, 'fem.fixed', { References: [{ obj: full.box, subs: ['Face1'] }] });
  await full.doc.recompute();
  const all = writeDecks(full.doc, full.a, rep(), { format: 'inp' });
  assert.ok(inp.elements < all.elements, `erased elements leave the deck (${inp.elements} < ${all.elements})`);
  const bdf = writeDecks(doc, a, rep(), { format: 'bdf' }).files['job.bdf'];
  assert.match(bdf, /^SOL 101/m); assert.match(bdf, /^CTETRA,1,1,/m); assert.match(bdf, /^SPC1,1,123,/m); assert.match(bdf, /^FORCE,2,/m);
  const z = writeDecks(doc, a, rep(), { format: 'z88' }).files;
  assert.ok(z['z88i1.txt'].startsWith('3 ') && z['z88i2.txt'] && z['51.txt']);
  // The compact decks' 10-node tetrahedron orders the edges to the fourth corner 2-4, 3-4, 4-1.
  const d10 = writeDecks(doc, a, rep(), { format: 'z88' }).deck;
  const lines = z['z88i1.txt'].split('\n');
  const first = lines.findIndex((l) => /^1 16$/.test(l));
  assert.ok(first > 0, 'element 1 is a 10-node tetrahedron');
  const ours = Array.from(d10.elements.slice(0, 10), (n) => n + 1);
  assert.deepEqual(lines[first + 1].split(' ').map(Number), [0, 1, 2, 3, 4, 5, 6, 8, 9, 7].map((k) => ours[k]));
  const sif = writeDecks(doc, a, rep(), { format: 'sif' });
  assert.match(sif.files['case.sif'], /Displacement 1 = 0/); assert.match(sif.files['case.sif'], /Force 3 = /); assert.match(sif.files['case.sif'], /Linear elasticity/);
  assert.ok(sif.files['mesh.boundary'].split('\n').filter(Boolean).length > 0 && sif.files['mesh.header'] && sif.files['mesh.nodes']);
  doc.setProp(membersOf(doc, a).solvers[0].name, 'AnalysisType', 'Frequency');
  assert.match(writeDecks(doc, a, rep(), { format: 'inp' }).files['job.inp'], /\*FREQUENCY/);
});

// ───────────────────────── gathering and solving

test('gathering: bearing, gear (pitch-point remote load), rigid body, magnetisation, ε₀, initial flow and mesher presets', async () => {
  const doc = new CadDocument({ name: 'Shaft' }); doc.kernel = rep; doc.language = 'en';
  const shaft = doc.addObject('part.cylinder', { props: { Radius: 10, Height: 100 } }).name;
  await doc.recompute();
  const face = doc.results.get(shaft).shape.faces.findIndex((f) => f.geomType === 'CYLINDRE');
  const cyl = cylinderOfFace(doc.results.get(shaft).shape.faces[face]);
  near(cyl.radius, 10, 1e-3, 'radius from normals'); near(Math.abs(cyl.axis[2]), 1, 1e-6, 'axis'); near(Math.hypot(cyl.center[0], cyl.center[1]), 1e-9, 1e3, 'centre on the axis');
  const a = makeAnalysis(doc, { shapes: [shaft] });
  const mesh = membersOf(doc, a).meshes[0].name;
  doc.setProp(mesh, 'Fineness', 'Fine'); doc.setProp(mesh, 'CurvatureSegments', 16);
  const sub = `Face${face + 1}`;
  addMember(doc, a, 'fem.bearing', { References: [{ obj: shaft, subs: [sub] }], AxialFree: true });
  addMember(doc, a, 'fem.gear', { References: [{ obj: shaft, subs: [sub] }], Torque: 10000, Diameter: 40, Toward: [1, 0, 0] });
  addMember(doc, a, 'fem.rigidBody', { References: [{ obj: shaft, subs: ['Face2'] }], Mode: 'Motion', Rotation: [0, 0, 1] });
  addMember(doc, a, 'fem.magnetization', { References: [{ obj: shaft, subs: [] }], Magnetization: 1000, Direction: [0, 0, 2], RelativePermeability: 3 });
  addMember(doc, a, 'fem.constantVacuumPermittivity', { Value: 9e-12 });
  addMember(doc, a, 'fem.initialFlowVelocity', { Velocity: [1, 2, 3] });
  addMember(doc, a, 'fem.initialPressure', { Pressure: 7 });
  await doc.recompute();
  const s = gatherStudy(doc, a, shapeOf(doc), rep());
  const bearing = s.fixtures.find((f) => f.type === 'cylindrical');
  assert.ok(bearing && bearing.radial === 0 && bearing.axial === null && bearing.circumferential === null, 'bearing: radial held, axial free');
  const g = s.loads.find((l) => l.remote && !l.bearing);
  near(Math.hypot(g.remote.point[0], g.remote.point[1]), 20, 1e-3, 'pitch point at d/2'); near(Math.abs(g.remote.force[1]), 500, 1e-3, 'Ft = 2T/d, tangential');
  const rig = s.fixtures.find((f) => f.type === 'rigidMotion');
  near(rig.rotation[2], Math.PI / 180, 1e-12, 'rotation in radians');
  assert.deepEqual(s.magnetization[0], [0, 0, 1000]); assert.equal(s.bodies[0].material.mur, 3);
  assert.equal(s.eps0, 9e-12); assert.deepEqual(s.flow.initialVelocity, [1, 2, 3]); assert.equal(s.flow.initialPressure, 7);
  assert.equal(s.bodies[0].meshOptions.resolution, 18, 'the fine preset'); assert.ok(s.bodies[0].meshOptions.refine?.some((r) => r.faceIds?.includes(face)), 'curved faces refined');
});

test('electric force on a capacitor plate: F = ½ ε₀ E² A', async () => {
  const { doc, box, a } = await boxDoc({ L: 20, W: 20, H: 1, solver: 'Electric force', size: 2, material: { Source: 'Custom', RelativePermittivity: 1 } });
  addMember(doc, a, 'fem.constantVacuumPermittivity', {});
  addMember(doc, a, 'fem.electricPotential', { References: [{ obj: box, subs: ['Face5'] }], Potential: 0 });
  addMember(doc, a, 'fem.electricPotential', { References: [{ obj: box, subs: ['Face6'] }], Potential: 1000 });
  await doc.recompute();
  const out = solveAnalysis(doc, a, { shapeOf: shapeOf(doc) });
  const exact = 0.5 * 8.8541878128e-12 * 1e6 ** 2 * 400e-6;
  assert.equal(out.summary.electricForces.length, 2);
  for (const f of out.summary.electricForces) near(f.magnitude, exact, 0.03, `force on ${f.name}`);
  assert.ok(summaryLines(out.data, 'en').some((l) => /Electric force/.test(l)));
  console.log(`  capacitor plate: ${out.summary.electricForces[0].magnitude} N vs ${exact.toExponential(4)} N`);
});

test('2D eddy currents: the skin depth √(2/ωμσ) and a positive loss', async () => {
  const doc = new CadDocument({ name: 'Eddy' }); doc.kernel = rep; doc.language = 'en';
  const face = doc.addObject('part.plane', { props: { Length: 40, Width: 20 } }).name;
  await doc.recompute();
  const a = makeAnalysis(doc, { solver: 'Magnetodynamic 2D' });
  addMember(doc, a, 'fem.mesh2d', { Source: { obj: face, subs: ['Face1'] }, ElementSize: 2 });
  addMember(doc, a, 'fem.magneticRegion', { References: [{ obj: face, subs: ['Face1'] }], CurrentDensity: 1, Conductivity: 5.8e7 });
  const s = membersOf(doc, a).solvers[0].name;
  doc.setProp(s, 'Frequency', 50); doc.setProp(s, 'BackgroundConductivity', 5.8e7);
  await doc.recompute();
  const out = solveAnalysis(doc, a, { shapeOf: shapeOf(doc) });
  near(out.summary.skinDepth, Math.sqrt(2 / (2 * Math.PI * 50 * 4e-7 * Math.PI * 5.8e7)) * 1e3, 0.01, 'skin depth (mm)');
  assert.ok(out.summary.loss > 0 && out.summary.maxB > 0, `loss ${out.summary.loss} W`);
});

test('a 3D magnet field and a transient flow solve', async () => {
  const doc = new CadDocument({ name: 'Magnet' }); doc.kernel = rep; doc.language = 'en';
  await buildExample(doc, 'magnet-3d', rep());
  const a = doc.ofType('fem.analysis')[0].name;
  for (const m of membersOf(doc, a).meshes) doc.setProp(m.name, 'ElementSize', 5);
  await doc.recompute();
  const out = solveAnalysis(doc, a, { shapeOf: shapeOf(doc) });
  assert.ok(out.summary.maxB > 0.15 && out.summary.maxB < 1.3, `max B ${out.summary.maxB} T (Br ≈ 1 T)`);
  const flow = new CadDocument({ name: 'Flow' }); flow.kernel = rep; flow.language = 'en';
  await buildExample(flow, 'transient-channel', rep());
  const fa = flow.ofType('fem.analysis')[0].name;
  const sv = membersOf(flow, fa).solvers[0].name;
  flow.setProp(sv, 'TimeSteps', 3); flow.setProp(membersOf(flow, fa).meshes[0].name, 'ElementSize', 6);
  await flow.recompute();
  const fo = solveAnalysis(flow, fa, { shapeOf: shapeOf(flow) });
  assert.ok(fo.summary.maxVelocity > 5, `max velocity ${fo.summary.maxVelocity} mm/s`);
  assert.ok(fo.summary.history?.length >= 3, 'a history over time');
});

test('a multilinear plastic bar yields along its curve', async () => {
  const { doc, box, a } = await boxDoc({ solver: 'Nonlinear', size: 5, material: { Source: 'Custom', YoungsModulus: 200000, PoissonRatio: 0.3, YieldStrength: 250 } });
  addMember(doc, a, 'fem.materialNonlinear', { LinkedMaterial: membersOf(doc, a).materials[0].name, Model: 'Multilinear', YieldPoints: '250, 0\n300, 0.01\n330, 0.05' });
  addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: ['Face1'] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: ['Face2'] }], Force: 28000, Direction: [1, 0, 0] });
  await doc.recompute();
  const s = gatherStudy(doc, a, shapeOf(doc), rep());
  assert.deepEqual(s.bodies[0].material.curve, [[0, 250], [0.01, 300], [0.05, 330]]);
  const out = solveAnalysis(doc, a, { shapeOf: shapeOf(doc) });
  assert.ok(out.summary.maxStress > 250 && out.summary.maxStress < 340, `max stress ${out.summary.maxStress} MPa`);
});

test('post objects on a result: branch, region clip, function cut, linearisation, histogram, table and flux', async () => {
  const { doc, box, a } = await boxDoc({ size: 5 });
  addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: ['Face1'] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: ['Face2'] }], Force: 100, Direction: [0, 0, -1] });
  await doc.recompute();
  const result = storeResult(doc, a, solveAnalysis(doc, a, { shapeOf: shapeOf(doc) }));
  const branch = addMember(doc, a, 'fem.postBranch', { Result: result });
  const clip = addMember(doc, a, 'fem.postClipRegion', { Result: branch, Function: 'Sphere', Center: [0, 5, 5], Radius: 30 });
  const cut = addMember(doc, a, 'fem.postCutFunction', { Result: branch, Function: 'Cylinder', Center: [0, 5, 5], Axis: [1, 0, 0], Radius: 3 });
  const lin = addMember(doc, a, 'fem.postLinearized', { Result: branch, ResultType: 'Max principal stress', Start: [5, 5, 0], End: [5, 5, 10] });
  const hist = addMember(doc, a, 'fem.postHistogram', { Result: branch, ResultType: 'von Mises stress', Bins: 10 });
  const table = addMember(doc, a, 'fem.postTable', { Result: result, ResultType: 'von Mises stress', Rows: 5 });
  const fn = addMember(doc, a, 'fem.postFunction', { Function: 'Box', BoxMin: [0, 0, 0], BoxMax: [20, 10, 10] });
  const clip2 = addMember(doc, a, 'fem.postClipRegion', { Result: result, FunctionObject: fn });
  await doc.recompute();
  for (const n of [branch, clip, cut, lin, hist, table, fn, clip2]) assert.ok(!doc.errors?.get?.(n), `${n} builds`);
  assert.ok(doc.results.get(clip).mesh?.triangles?.length > 0, 'region clip draws');
  assert.ok(doc.results.get(cut).mesh?.triangles?.length > 0, 'function cut draws');
  assert.ok(doc.results.get(clip2).mesh?.triangles?.length > 0, 'a function object is used');
  assert.equal(functionDef(doc.get(clip2).props, doc).kind, 'Box');
  const data = doc.get(result).props.Data;
  const L = linearizedValues(data, doc.get(lin).props);
  near(L.thickness, 10, 1e-6, 'through the wall'); assert.ok(Math.abs(L.bending) > 0.2 * Math.abs(L.membrane) && L.membranePlusBending >= L.membrane, `bending across the root of a cantilever (m ${L.membrane}, b ${L.bending})`);
  assert.equal(histogramOf(data, doc.get(hist).props).h.counts.length, 10);
  const t = tableRows(data, doc.get(table).props);
  assert.equal(t.rows.length, 5); assert.ok(t.rows[0][4] >= t.rows[4][4], 'largest first');
  assert.equal(tableCsv(data, doc.get(table).props).split('\r\n').length, 6);
});

// ───────────────────────── commands

/** A stand-in for the app (forms answered from a queue). */
function fakeApp(doc, { selection = [], answers = [], files = [] } = {}) {
  const app = {
    sel: selection, notes: [], reports: [], saved: [], forms: [],
    hasDoc: () => true, doc: () => doc, lang: () => 'en', R: rep,
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))], selection: () => app.sel,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    transact: (label, fn) => doc.transact(label, fn), recompute: () => doc.recompute(),
    notify: (kind, text) => app.notes.push([kind, text]), report: (text, kind) => app.reports.push([text, kind]),
    select: (list) => { app.sel = list.map((obj) => ({ obj, sub: '' })); },
    form: async (spec) => { app.forms.push(spec); const a = answers.shift(); return a === null ? null : { ...Object.fromEntries((spec.fields ?? []).filter((f) => f.key).map((f) => [f.key, f.value])), ...(a ?? {}) }; },
    create: async (type, { props }) => { const o = doc.addObject(type, { props }); await doc.recompute(); return o.name; },
    openTask: () => {}, saveFile: async (name, data) => { app.saved.push([name, data]); return name; },
    openFiles: async () => files,
  };
  return app;
}

test('every new command is labelled, has its own icon and sits in the FEM menus and drop-downs', () => {
  const wb = workbench('fem');
  const listed = new Set(), inMenu = new Set();
  const visit = (items, set) => { for (const it of items ?? []) { if (typeof it === 'string') set.add(it); else if (it.flyout) visit(it.flyout, set); else if (it.sub) visit(it.sub.items, set); } };
  for (const bar of wb.toolbars) visit(bar.items, listed);
  for (const m of wb.menus) visit(m.items, inMenu);
  assert.ok(wb.toolbars.every((bar) => bar.items.length <= 9), 'no toolbar grew wider');
  const icons = new Set();
  const ids = Object.values(FEM_GAP_GROUPS).flat();
  assert.ok(ids.length >= 45, `${ids.length} commands`);
  for (const id of ids) {
    const c = COMMANDS.get(id);
    assert.ok(c, `${id} exists`);
    assert.ok(c.ko && c.en && c.tipKo && c.tipEn && /[가-힣]/.test(c.ko) && !/[가-힣]/.test(c.en), `${id}: ko/en`);
    assert.ok(ICONS[c.icon], `${id}: icon ${c.icon} in fem-gaps icons`);
    assert.ok(!icons.has(c.icon), `${id}: icon used once`); icons.add(c.icon);
    assert.ok(listed.has(id), `${id} in a drop-down`); assert.ok(inMenu.has(id), `${id} in the FEM menu`);
  }
  for (const t of TYPES.values()) if (ICONS[t.icon] && t.id.startsWith('fem.')) icons.add(t.icon);
  assert.deepEqual(Object.keys(ICONS).filter((k) => !icons.has(k)), [], 'no unused icons');
});

test('commands: bearing and gear from a picked cylinder, analysis types, mesh clear and FEM mesh to mesh', async () => {
  const doc = new CadDocument({ name: 'Cmd' }); doc.kernel = rep; doc.language = 'en';
  const shaft = doc.addObject('part.cylinder', { props: { Radius: 8, Height: 60 } }).name;
  await doc.recompute();
  const face = `Face${doc.results.get(shaft).shape.faces.findIndex((f) => f.geomType === 'CYLINDRE') + 1}`;
  let app = fakeApp(doc, { selection: [{ obj: shaft, sub: '' }] });
  const a = await command('fem.analysis').run(app);
  app = fakeApp(doc, { selection: [{ obj: shaft, sub: face }] });
  const gear = await command('fem.gear').run(app);
  near(doc.get(gear).props.Diameter, 16, 1e-3, 'diameter from the face'); assert.equal(doc.get(a).props.Group.includes(gear), true);
  assert.ok(await command('fem.bearing').run(app));
  for (const [id, kind] of [['fem.solverElectricForce', 'Electric force'], ['fem.solverMagnetic3d', 'Magnetostatic 3D'], ['fem.solverMagnetodynamic2d', 'Magnetodynamic 2D'], ['fem.solverTransientFlow', 'Transient flow']]) {
    await command(id).run(app);
    assert.equal(membersOf(doc, a).solvers.at(-1).props.AnalysisType, kind); assert.ok(command(id).checked(app));
  }
  await command('fem.solverDeformation').run(app);
  assert.ok(membersOf(doc, a).materials.some((m) => m.type === 'fem.materialNonlinear' && m.props.Model === 'Neo-Hookean'));
  await command('fem.solverStatic').run(app);
  await command('fem.meshGenerate').run(app);
  assert.ok(membersOf(doc, a).meshes[0].props.Preview);
  await command('fem.meshClear').run(app);
  assert.equal(membersOf(doc, a).meshes[0].props.Preview, null);
  app = fakeApp(doc);
  const m = await command('fem.mesh2mesh').run(app);
  assert.equal(doc.get(m).type, 'mesh.feature'); assert.ok(app.notes.at(-1)[1].includes('triangles'));
});

test('external solvers: decks by command, job control (save, read an answer) and no program run on the web', async () => {
  const { doc, box, a } = await boxDoc({ size: 10 });
  addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: ['Face1'] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: ['Face2'] }], Force: 100, Direction: [0, 0, -1] });
  await doc.recompute();
  let app = fakeApp(doc);
  const ext = await command('fem.solverExtBulk').run(app);
  assert.equal(doc.get(ext).props.Format, 'Bulk data deck (.bdf)');
  const f06 = '   D I S P L A C E M E N T   V E C T O R\n             2      G      1.0E-02   0.0   -3.0E-02\n';
  app = fakeApp(doc, { selection: [{ obj: ext, sub: '' }], answers: [{ step: 'save' }, { step: 'read' }, { step: 'close' }], files: [{ name: 'job.f06', text: async () => f06 }] });
  assert.equal(await command('fem.solverControl').run(app), ext);
  assert.deepEqual(app.saved.map(([n]) => n), ['job.bdf']);
  assert.ok(app.forms[0].fields.find((f) => f.key === 'text').value.startsWith('$ '), 'the deck is shown');
  const result = doc.ofType('fem.result').at(-1);
  assert.ok(result && result.props.Data.vectors.Displacement, 'the answer came back as a result');
  app = fakeApp(doc);
  await command('fem.solverExtTools').run(app);
  assert.ok(app.saved.some(([n]) => n === 'job.inp'), 'on the web the one-step command saves the deck');
  await command('fem.solverMagnetodynamic').run(app);
  assert.equal(membersOf(doc, doc.ofType('fem.analysis')[0].name).solvers.at(-1).props.AnalysisType, 'Magnetodynamic 3D', 'the built-in 3D eddy-current analysis');
  assert.deepEqual(caseEquations('magnetodynamic3d'), ['magnetodynamic'], 'and its multiphysics case');
});

test('the pipe network command writes flow rates to the sections (mass balance)', async () => {
  const doc = new CadDocument({ name: 'Net' }); doc.kernel = rep; doc.language = 'en';
  await buildExample(doc, 'pipe-network', rep());
  const app = fakeApp(doc);
  const net = gatherNetwork(doc, doc.ofType('fem.analysis')[0].name, rep());
  assert.equal(net.junctions.length, 4); assert.equal(net.boundaries.length, 3);
  const r = await command('fem.solveNetwork').run(app);
  assert.ok(r.ok);
  const [main, b1, b2] = doc.ofType('fem.fluidSection');
  near(main.props.FlowRate, b1.props.FlowRate + b2.props.FlowRate, 1e-5, 'Q main = Q1 + Q2');
  assert.ok(main.props.FlowRate > 0 && main.props.Reynolds > 0);
});

test('the examples browser builds every example', async () => {
  assert.ok(FEM_EXAMPLES.length >= 20);
  assert.equal(new Set(FEM_EXAMPLES.map((e) => e.id)).size, FEM_EXAMPLES.length);
  for (const ex of FEM_EXAMPLES) {
    assert.ok(ex.ko[0] && ex.en[0] && /[가-힣]/.test(ex.ko[1]), ex.id);
    const doc = new CadDocument({ name: ex.id }); doc.kernel = rep; doc.language = 'ko';
    const a = await buildExample(doc, ex.id, rep());
    assert.equal(doc.get(a)?.type, 'fem.analysis', ex.id);
    assert.ok(membersOf(doc, a).constraints.length + membersOf(doc, a).materials.length >= 1, `${ex.id}: members`);
    if (ex.id === 'eddy-sphere-3d') {
      await doc.recompute();
      const out = solveStudy(gatherStudy(doc, a, (n) => doc.results.get(n)?.shape ?? null, rep()));
      assert.equal(out.summary.kind, 'magnetodynamic3d');
      assert.ok(out.summary.loss > 0 && out.summary.skinDepth > 10, JSON.stringify(out.summary.headline));
    }
  }
});

test('no third-party product names in the new FEM sources', () => {
  const files = ['src/wb/fem-gaps.js', 'src/wb/fem-external.js', 'src/wb/fem-examples.js', 'src/cad/fem/gaps.js', 'src/cad/fem/decks.js', 'src/cad/fem/network.js', 'src/cad/fem/hyperelastic.js', 'src/icons-wb/fem-gaps.js', 'src-tauri/src/solver.rs'];
  const banned = new RegExp(['free' + 'cad', 'open' + 'scad', 'solid' + 'works', 'aba' + 'qus', 'an' + 'sys', 'calcu' + 'lix', 'nas' + 'tran', 'com' + 'sol', 'el' + 'mer', 'mys' + 'tran', 'gm' + 'sh', 'net' + 'gen', 'para' + 'view'].join('|'), 'i');
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(root, f), 'utf8'), banned, f);
});
