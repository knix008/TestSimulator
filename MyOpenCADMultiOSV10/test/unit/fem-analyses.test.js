// FEM analyses through the workbench (document objects → gathered study → solver → stored result) against known
// answers: column buckling (Euler), beam and shell elements, second-order tetrahedra, transient conduction (erf),
// thermal stress, elastic–plastic yield, parallel-plate capacitance, Poiseuille flow in 2D, plate buckling of shells,
// the post-processing objects (solids, shells, 2D), mesh quality, the mesh / result file exchange and imported fields.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { makeAnalysis, addMember, membersOf, storeResult, importMeshResult, qualityLines } from '../../src/wb/fem.js';
import { gatherStudy, solveStudy } from '../../src/wb/fem-solve.js';
import { meshStudy, modelMeshData, resultMeshData } from '../../src/wb/fem-run.js';
import { summaryLines, availableTypes, resultDisplay, headline, resultTypeOptions } from '../../src/wb/fem-results.js';
import { lineValues, lineChart, combineResults, volumeScalar } from '../../src/wb/fem-post.js';
import { meshQuality } from '../../src/cad/fem/quality.js';
import { writeVtk, readVtk, writeVtu, readVtu, writeInp, readInp } from '../../src/cad/fem/meshio.js';

before(async () => { await loadKernel(); });

const within = (value, expected, rel, what) => assert.ok(Math.abs(value - expected) <= rel * Math.abs(expected), `${what}: ${value} vs ${expected} (±${rel * 100}%)`);
const pct = (v, e) => `${(((v - e) / e) * 100).toFixed(2)} %`;
const steel = { Source: 'Custom', YoungsModulus: 200000, PoissonRatio: 0.3, Density: 7850, YieldStrength: 250, ThermalConductivity: 50, SpecificHeat: 486, ThermalExpansion: 12 };

function newDoc(name) { const doc = new CadDocument({ name }); doc.kernel = rep; doc.language = 'en'; return doc; }
const shapeOf = (doc) => (n) => doc.results.get(n)?.shape ?? null;
const solve = (doc, a) => solveStudy(gatherStudy(doc, a, shapeOf(doc), rep()));

/** A box analysis: { doc, box, a } with the material set (steel by default). */
async function boxAnalysis({ L = 100, W = 10, H = 10, solver = 'Static', size = 5, order2 = true, material = steel } = {}) {
  const doc = newDoc('Box');
  const box = doc.addObject('part.box', { props: { Length: L, Width: W, Height: H } }).name;
  await doc.recompute();
  const a = makeAnalysis(doc, { shapes: [box], solver });
  const m = membersOf(doc, a).materials[0];
  for (const [k, v] of Object.entries(material)) doc.setProp(m.name, k, v);
  const mesh = membersOf(doc, a).meshes[0].name;
  doc.setProp(mesh, 'ElementSize', size);
  doc.setProp(mesh, 'SecondOrder', order2);
  await doc.recompute();
  return { doc, box, a, mesh };
}

/** The faces of a box by side: x0, x1, y0, y1, z0, z1 → 'FaceN'. */
function boxFaces(doc, box) {
  const shape = doc.results.get(box).shape;
  const out = {};
  shape.faces.forEach((f, i) => {
    const [lo, hi] = f.boundingBox.bounds;
    for (let c = 0; c < 3; c++) if (Math.abs(hi[c] - lo[c]) < 1e-9) out[`${'xyz'[c]}${lo[c] < 1e-9 ? 0 : 1}`] = `Face${i + 1}`;
  });
  return out;
}

/** erf by Abramowitz–Stegun 7.1.26 (|error| < 1.5e-7). */
function erf(x) {
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}

test('buckling: a solid clamped–free column and a beam pinned column vs Euler', async () => {
  const t0 = Date.now();
  const { doc, box, a } = await boxAnalysis({ L: 10, W: 10, H: 200, solver: 'Buckling', size: 5 });
  const f = boxFaces(doc, box);
  addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: [f.z0] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: [f.z1] }], Force: 1000, Direction: [0, 0, -1] });
  doc.setProp(membersOf(doc, a).solvers[0].name, 'Modes', 2);
  await doc.recompute();
  const out = solve(doc, a);
  const I = 10 ** 4 / 12;
  const exact = (Math.PI ** 2 * 200000 * I) / (4 * 200 ** 2) / 1000;
  within(out.summary.loadFactors[0], exact, 0.03, 'solid clamped-free column load factor');
  assert.equal(out.data.kind, 'buckling');
  assert.equal(out.data.modes.length, 2);
  assert.ok(availableTypes(out.data).includes('Buckling mode'));
  assert.match(headline(out.summary, false), /buckling load factor/);
  const solidMs = Date.now() - t0;

  // A 1 m beam on a line, pinned at both ends (the top free to slide down), as beam elements.
  const d2 = newDoc('Column');
  const line = d2.addObject('part.line', { props: { Start: [0, 0, 0], End: [0, 0, 1000] } }).name;
  await d2.recompute();
  const a2 = makeAnalysis(d2, { shapes: [], solver: 'Buckling' });
  const mat = addMember(d2, a2, 'fem.material', {});
  for (const [k, v] of Object.entries(steel)) d2.setProp(mat, k, v);
  addMember(d2, a2, 'fem.beamSection', { References: [{ obj: line, subs: ['Edge1'] }], SectionType: 'Rectangle', Width: 20, Height: 30, ElementSize: 25 });
  addMember(d2, a2, 'fem.displacement', { References: [{ obj: line, subs: ['Vertex1'] }], FixX: true, FixY: true, FixZ: true });
  addMember(d2, a2, 'fem.displacement', { References: [{ obj: line, subs: ['Vertex2'] }], FixX: true, FixY: true, FixZ: false });
  addMember(d2, a2, 'fem.force', { References: [{ obj: line, subs: ['Vertex2'] }], Force: 1, Direction: [0, 0, -1] });
  await d2.recompute();
  const study = gatherStudy(d2, a2, shapeOf(d2), rep());
  const top = study.structure.fixtures.find((x) => x.points?.[0]?.[2] > 500);
  assert.ok(top, 'a fixture at the top');
  const out2 = solveStudy(study);
  const euler = (Math.PI ** 2 * 200000 * Math.min((20 * 30 ** 3) / 12, (30 * 20 ** 3) / 12)) / 1000 ** 2;
  assert.ok(!top.dofs.includes(2), 'the top slides along the axis');
  within(out2.summary.loadFactors[0], euler, 0.01, 'beam pinned column load factor');
  assert.equal(out2.data.dim, 'structure');
  assert.ok(out2.data.lines.length >= 2);
  console.log(`  buckling: solid ${out.summary.loadFactors[0]} vs ${exact.toFixed(4)} (${pct(out.summary.loadFactors[0], exact)}, ${solidMs} ms); beam ${out2.summary.loadFactors[0]} N vs ${euler.toFixed(2)} N (${pct(out2.summary.loadFactors[0], euler)})`);
});

test('beam cantilever vs Euler–Bernoulli and a shell plate vs Kirchhoff', async () => {
  const doc = newDoc('Frame');
  const line = doc.addObject('part.line', { props: { Start: [0, 0, 0], End: [500, 0, 0] } }).name;
  await doc.recompute();
  const a = makeAnalysis(doc, { shapes: [], solver: 'Static' });
  const mat = addMember(doc, a, 'fem.material', {});
  for (const [k, v] of Object.entries(steel)) doc.setProp(mat, k, v);
  addMember(doc, a, 'fem.beamSection', { References: [{ obj: line, subs: [] }], SectionType: 'Circle', Diameter: 20, ElementSize: 25 });
  const shape = doc.results.get(line).shape;
  const v0 = shape.edges[0].pointAt(0).x < 1 ? 'Vertex1' : 'Vertex2';
  const v1 = v0 === 'Vertex1' ? 'Vertex2' : 'Vertex1';
  addMember(doc, a, 'fem.fixed', { References: [{ obj: line, subs: [v0] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: line, subs: [v1] }], Force: 100, Direction: [0, 0, -1] });
  await doc.recompute();
  const out = solve(doc, a);
  const I = (Math.PI * 20 ** 4) / 64;
  const exact = (100 * 500 ** 3) / (3 * 200000 * I);
  within(out.summary.maxDisplacement, exact, 0.01, 'beam cantilever tip deflection');
  const name = storeResult(doc, a, out);
  await doc.recompute();
  const pic = doc.results.get(name);
  assert.ok(pic.mesh.triangles.length > 0, 'beams drawn as bars');

  // A 1000 × 1000 plate (a face), 10 mm thick, simply supported, 0.01 MPa.
  const d2 = newDoc('Plate');
  const plate = d2.addObject('part.plane', { props: { Length: 1000, Width: 1000 } }).name;
  await d2.recompute();
  const a2 = makeAnalysis(d2, { shapes: [], solver: 'Static' });
  const m2 = addMember(d2, a2, 'fem.material', {});
  for (const [k, v] of Object.entries(steel)) d2.setProp(m2, k, v);
  addMember(d2, a2, 'fem.shellThickness', { References: [{ obj: plate, subs: ['Face1'] }], Thickness: 10, ElementSize: 50 });
  const edges = d2.results.get(plate).shape.edges.map((_, i) => `Edge${i + 1}`);
  addMember(d2, a2, 'fem.displacement', { References: [{ obj: plate, subs: edges }], FixX: true, FixY: true, FixZ: true });
  addMember(d2, a2, 'fem.pressure', { References: [{ obj: plate, subs: ['Face1'] }], Pressure: 0.01 });
  await d2.recompute();
  const o2 = solve(d2, a2);
  const D = (200000 * 10 ** 3) / (12 * (1 - 0.09));
  const w = (0.00406 * 0.01 * 1000 ** 4) / D;
  within(o2.summary.maxDisplacement, w, 0.05, 'plate centre deflection');
  console.log(`  beam: ${out.summary.maxDisplacement} mm vs ${exact.toFixed(4)} mm (${pct(out.summary.maxDisplacement, exact)}); plate: ${o2.summary.maxDisplacement} mm vs ${w.toFixed(4)} mm (${pct(o2.summary.maxDisplacement, w)})`);
});

test('second-order tetrahedra are closer to the cantilever answer than linear ones', async () => {
  const errs = {};
  for (const order2 of [false, true]) {
    const { doc, box, a } = await boxAnalysis({ size: 5, order2 });
    const f = boxFaces(doc, box);
    addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: [f.x0] }] });
    addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: [f.x1] }], Force: 100, Direction: [0, 0, -1] });
    await doc.recompute();
    const s = solve(doc, a).summary;
    const exact = (100 * 100 ** 3) / (3 * 200000 * (10 ** 4 / 12));
    errs[order2 ? 'tet10' : 'tet4'] = Math.abs(s.maxDisplacement - exact) / exact;
  }
  assert.ok(errs.tet10 < errs.tet4, `Tet10 ${errs.tet10} vs Tet4 ${errs.tet4}`);
  assert.ok(errs.tet10 < 0.03);
  console.log(`  cantilever error: Tet4 ${(errs.tet4 * 100).toFixed(2)} %, Tet10 ${(errs.tet10 * 100).toFixed(2)} %`);
});

test('a mesh boundary layer object builds prism layers on its face; steady conduction through them stays exact', async () => {
  const { doc, box, a } = await boxAnalysis({ L: 20, W: 10, H: 10, solver: 'Thermal', size: 2.5 });
  const f = boxFaces(doc, box);
  addMember(doc, a, 'fem.temperature', { References: [{ obj: box, subs: [f.x0] }], Temperature: 100 });
  addMember(doc, a, 'fem.temperature', { References: [{ obj: box, subs: [f.x1] }], Temperature: 0 });
  const plain = solve(doc, a);
  addMember(doc, a, 'fem.meshBoundaryLayer', { References: [{ obj: box, subs: [f.x0] }], FirstThickness: 0.1, Growth: 1.5, Layers: 4 });
  await doc.recompute();
  const out = solve(doc, a);
  const bl = out.summary.mesh.boundaryLayers;
  assert.equal(bl.length, 1);
  assert.equal(bl[0].layers, 4); within(bl[0].total, 0.1 * (1 + 1.5 + 2.25 + 3.375), 1e-6, 'total thickness');
  assert.ok(out.summary.mesh.elements > plain.summary.mesh.elements + 3 * bl[0].prisms - 1, 'three tetrahedra per prism added');
  // Layer nodes at the cumulative thicknesses from x = 0.
  const xs = new Set(); for (let i = 0; i < out.data.nodes.length / 3; i++) if (out.data.nodes[3 * i] < 0.9) xs.add(Number(out.data.nodes[3 * i].toFixed(6)));
  for (const x of [0, 0.1, 0.25, 0.475, 0.8125]) assert.ok(xs.has(x), `nodes at x = ${x}`);
  assert.ok(summaryLines(out.data, 'en').some((l) => /Boundary layer: 4 layers/.test(l)) && summaryLines(out.data, 'ko').some((l) => /경계층: 4층/.test(l)), 'reported');
  within(out.summary.max, 100, 1e-6, 'max'); within(out.summary.min, 0, 1, 'min');
});

test('3D eddy currents (Magnetodynamic 3D): a conducting sphere in an alternating field loses P = πσω²B₀²a⁵/15', async () => {
  // Low frequency (skin depth 71 mm ≫ radius 8 mm): the applied field passes through and the loss is classical.
  const { doc, box, a } = await boxAnalysis({ L: 40, W: 40, H: 40, solver: 'Magnetodynamic 3D', size: 4, order2: false });
  const solver = membersOf(doc, a).solvers[0].name;
  doc.setProp(solver, 'Frequency', 50);
  assert.throws(() => solve(doc, a), (e) => e.detail === 'no-eddy-source', 'no drive');
  addMember(doc, a, 'fem.eddyRegion', { References: [{ obj: box, subs: [] }], Shape: 'Sphere', Center: [20, 20, 20], Radius: 8, Conductivity: 1e6 });
  addMember(doc, a, 'fem.appliedMagneticField', { Field: [0, 0, 0.1] });
  await doc.recompute();
  const out = solve(doc, a);
  const s = out.summary;
  assert.equal(s.kind, 'magnetodynamic3d');
  const w = 2 * Math.PI * 50, aEff = Math.cbrt((3 * s.conductorVolume * 1e-9) / (4 * Math.PI));
  within(s.conductorVolume, (4 / 3) * Math.PI * 512, 0.15, 'the sphere region’s volume');
  within(s.loss, (Math.PI * 1e6 * w * w * 0.01 * aEff ** 5) / 15, 0.03, 'eddy loss');
  within(s.maxB, 0.1, 0.01, 'the field passes through');
  within(s.skinDepth, 1e3 / Math.sqrt(Math.PI * 50 * 4e-7 * Math.PI * 1e6), 1e-6, 'skin depth (mm)');
  assert.ok(availableTypes(out.data).some((t) => /Eddy current density/.test(t.key ?? t)), 'eddy current field shown');
  assert.ok(summaryLines(out.data, 'en').some((l) => /Eddy-current loss/.test(l)) && summaryLines(out.data, 'ko').some((l) => /와전류 손실/.test(l)));
  console.log(`  eddy sphere: loss ${s.loss} W, ${pct(s.loss, (Math.PI * 1e6 * w * w * 0.01 * aEff ** 5) / 15)} from exact, ${s.edges} edges`);
});

test('a recombined FEM mesh: hexahedra reported and exported, the answer like the tetrahedral mesh', async () => {
  const { doc, box, a } = await boxAnalysis({ L: 100, W: 10, H: 10, solver: 'Static', size: 2.5 });
  const f = boxFaces(doc, box);
  addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: [f.x0] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: [f.x1] }], Force: 100, Direction: [0, 0, -1] });
  await doc.recompute();
  const tet = solve(doc, a);
  doc.setProp(membersOf(doc, a).meshes[0].name, 'Recombine', true);
  await doc.recompute();
  const study = gatherStudy(doc, a, shapeOf(doc), rep());
  assert.equal(study.meshOptions.recombine, true);
  const out = solveStudy(study);
  const rc = out.summary.mesh.recombined;
  assert.equal(rc.type, 'hex20'); assert.ok(rc.count > 100 && rc.quality > 0, JSON.stringify(rc));
  within(out.summary.maxDisplacement, tet.summary.maxDisplacement, 0.03, 'same deflection');
  assert.ok(summaryLines(out.data, 'en').some((l) => /Recombined: \d+ hexahedra \(hex20\)/.test(l)) && summaryLines(out.data, 'ko').some((l) => /육면체 \d+개/.test(l)));
  const model = meshStudy(study);
  const data = modelMeshData(model);
  assert.equal(data.cells.length, 1); assert.equal(data.cells[0].type, 'hex20'); assert.equal(data.cells[0].conn.length, 20 * rc.count);
  const back = readInp(writeInp(data));
  assert.equal(back.cells[0].type, 'hex20');
});

test('transient conduction in a bar vs the erf solution', async () => {
  const { doc, box, a } = await boxAnalysis({ L: 100, W: 5, H: 5, solver: 'Transient thermal', size: 2.5 });
  const f = boxFaces(doc, box);
  addMember(doc, a, 'fem.temperature', { References: [{ obj: box, subs: [f.x0] }], Temperature: 100 });
  addMember(doc, a, 'fem.initialTemperature', { Temperature: 0 });
  const solver = membersOf(doc, a).solvers[0].name;
  doc.setProp(solver, 'Duration', 60); doc.setProp(solver, 'TimeSteps', 60);
  await doc.recompute();
  const out = solve(doc, a);
  assert.equal(out.data.kind, 'transient');
  assert.ok(out.data.frames.length >= 10);
  const alpha = 50 / (7850 * 486) * 1e6; // mm²/s
  const last = out.data.frames.at(-1);
  const t = last.time;
  let worst = 0, n = 0;
  for (let i = 0; i < out.data.nodes.length / 3; i++) {
    const x = out.data.nodes[3 * i];
    if (x < 10 || x > 40) continue;
    const exact = 100 * (1 - erf(x / (2 * Math.sqrt(alpha * t))));
    worst = Math.max(worst, Math.abs(last.T[i] - exact) / 100);
    n++;
  }
  assert.ok(n > 10);
  assert.ok(worst < 0.03, `worst ${worst * 100} % of the step`);
  console.log(`  transient: t = ${t} s, worst error ${(worst * 100).toFixed(2)} % of ΔT over ${n} nodes, ${out.summary.ms} ms`);
});

test('thermo-mechanical: a bar held between rollers takes σ = −E α ΔT', async () => {
  const { doc, box, a } = await boxAnalysis({ L: 50, W: 10, H: 10, solver: 'Thermo-mechanical', size: 5 });
  const f = boxFaces(doc, box);
  for (const face of [f.x0, f.x1, f.y0, f.z0]) addMember(doc, a, 'fem.symmetry', { References: [{ obj: box, subs: [face] }] });
  addMember(doc, a, 'fem.temperature', { References: [{ obj: box, subs: [f.x0, f.x1] }], Temperature: 120 });
  addMember(doc, a, 'fem.initialTemperature', { Temperature: 20 });
  await doc.recompute();
  const out = solve(doc, a);
  const sigma = 200000 * 12e-6 * 100;
  let lo = Infinity; for (const x of out.data.p3) lo = Math.min(lo, x);
  within(-lo, sigma, 0.02, 'thermal stress');
  within(out.summary.maxStress, sigma, 0.02, 'von Mises');
  assert.ok(summaryLines(out.data, 'en').some((l) => /reference 20/.test(l)));
  console.log(`  thermal stress: ${lo.toFixed(2)} MPa vs ${-sigma} MPa (${pct(-lo, sigma)})`);
});

test('elastic–plastic bar: elastic below the yield load, the bilinear curve above it', async () => {
  const run = async (F) => {
    const { doc, box, a } = await boxAnalysis({ L: 50, W: 10, H: 10, solver: 'Nonlinear', size: 5, material: { ...steel, TangentModulus: 10000 } });
    const f = boxFaces(doc, box);
    for (const face of [f.x0, f.y0, f.z0]) addMember(doc, a, 'fem.symmetry', { References: [{ obj: box, subs: [face] }] });
    addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: [f.x1] }], Force: F, Direction: [1, 0, 0] });
    const s = membersOf(doc, a).solvers[0].name;
    doc.setProp(s, 'LargeDeflection', false); doc.setProp(s, 'LoadSteps', 6);
    await doc.recompute();
    return solve(doc, a);
  };
  const A = 100, L = 50, sy = 250, E = 200000, Et = 10000;
  const below = await run(0.8 * sy * A);
  within(below.summary.maxDisplacement, (0.8 * sy * L) / E, 0.01, 'elastic stretch');
  assert.equal(below.summary.yieldedElements, 0);
  const above = await run(1.2 * sy * A);
  const eps = sy / E + (0.2 * sy) / Et;
  within(above.summary.maxDisplacement, eps * L, 0.03, 'plastic stretch');
  assert.ok(above.summary.yieldedElements > 0);
  within(above.summary.maxStress, 1.2 * sy, 0.03, 'stress after yield');
  assert.ok(availableTypes(above.data).includes('Equivalent plastic strain'));
  console.log(`  elastic–plastic: ${above.summary.maxDisplacement} mm vs ${(eps * L).toFixed(4)} mm (${pct(above.summary.maxDisplacement, eps * L)}), ${above.summary.yieldedElements} yielded`);
});

test('electrostatics: parallel-plate capacitance; current flow: a bar’s resistance', async () => {
  const { doc, box, a } = await boxAnalysis({ L: 50, W: 50, H: 2, solver: 'Electrostatic', size: 5, material: { ...steel, RelativePermittivity: 4 } });
  const f = boxFaces(doc, box);
  addMember(doc, a, 'fem.electricPotential', { References: [{ obj: box, subs: [f.z0] }], Potential: 0 });
  addMember(doc, a, 'fem.electricPotential', { References: [{ obj: box, subs: [f.z1] }], Potential: 10 });
  await doc.recompute();
  const out = solve(doc, a);
  const C = (8.854187817e-15 * 4 * 50 * 50) / 2;
  within(out.summary.capacitance, C, 0.02, 'capacitance');
  within(out.summary.maxField, 5, 0.02, 'field V/mm');
  assert.match(headline(out.summary, false), /Capacitance/);
  // The same box as a conductor: R = L / (σ A) with L = 2 mm.
  doc.setProp(membersOf(doc, a).solvers[0].name, 'AnalysisType', 'Current flow');
  doc.setProp(membersOf(doc, a).materials[0].name, 'ElectricalConductivity', 1e6);
  await doc.recompute();
  const o2 = solve(doc, a);
  const R = 2e-3 / (1e6 * 50e-3 * 50e-3);
  within(o2.summary.resistance, R, 0.02, 'resistance');
  assert.ok(availableTypes(o2.data).includes('Current density'));
  console.log(`  capacitance ${out.summary.capacitance} F vs ${C.toExponential(4)} F (${pct(out.summary.capacitance, C)}); resistance ${o2.summary.resistance} Ω vs ${R.toExponential(4)} Ω`);
});

test('2D viscous flow between plates (Poiseuille) and a 2D plane-stress plate', async () => {
  const doc = newDoc('Channel');
  const plate = doc.addObject('part.plane', { props: { Length: 100, Width: 10 } }).name;
  await doc.recompute();
  const a = makeAnalysis(doc, { shapes: [], solver: 'Flow' });
  addMember(doc, a, 'fem.mesh2d', { Source: { obj: plate, subs: ['Face1'] }, ElementSize: 1.25 });
  addMember(doc, a, 'fem.fluid', { Viscosity: 1, Density: 1000 });
  const edges = doc.results.get(plate).shape.edges.map((e, i) => ({ i, a: e.pointAt(0), b: e.pointAt(1) }));
  const edgeAt = (test) => `Edge${edges.find((e) => test(e.a) && test(e.b)).i + 1}`;
  const inlet = edgeAt((p) => Math.abs(p.x) < 1e-9), outlet = edgeAt((p) => Math.abs(p.x - 100) < 1e-9);
  const walls = [edgeAt((p) => Math.abs(p.y) < 1e-9), edgeAt((p) => Math.abs(p.y - 10) < 1e-9)];
  addMember(doc, a, 'fem.flowPressure', { References: [{ obj: plate, subs: [inlet] }], Pressure: 80 });
  addMember(doc, a, 'fem.flowPressure', { References: [{ obj: plate, subs: [outlet] }], Pressure: 0 });
  addMember(doc, a, 'fem.flowWall', { References: [{ obj: plate, subs: walls }] });
  await doc.recompute();
  const out = solve(doc, a);
  const umax = (80 * 10 ** 2) / (8 * 1 * 100);
  within(out.summary.maxVelocity, umax, 0.05, 'Poiseuille max velocity');
  assert.equal(out.data.dim, 'plane');
  assert.ok(availableTypes(out.data).includes('Velocity'));
  assert.equal(out.summary.inertia, false);
  // Inertia on (Navier–Stokes): at this Reynolds number (≪ 1) the same answer, and the summary says it was included.
  doc.setProp(membersOf(doc, a).solvers[0].name, 'Inertia', true);
  await doc.recompute();
  const ns = solve(doc, a);
  assert.equal(ns.summary.inertia, true);
  assert.ok(ns.summary.picard >= 1 && ns.summary.converged, `Picard ${ns.summary.picard}`);
  within(ns.summary.maxVelocity, out.summary.maxVelocity, 0.005, 'creeping answer kept');
  assert.ok(summaryLines({ ...ns.data, summary: ns.data.summary ?? ns.summary }, 'en').some((l) => /Inertia included \(Navier–Stokes\)/.test(l)), 'summary line');
  assert.ok(summaryLines({ ...ns.data, summary: ns.data.summary ?? ns.summary }, 'ko').some((l) => /관성 포함/.test(l)), 'Korean summary line');

  // The same face as a plane-stress strip pulled along x: δ = F L / (E A).
  const d2 = newDoc('Strip');
  const p2 = d2.addObject('part.plane', { props: { Length: 100, Width: 10 } }).name;
  await d2.recompute();
  const a2 = makeAnalysis(d2, { shapes: [], solver: 'Static' });
  const m2 = addMember(d2, a2, 'fem.material', {});
  for (const [k, v] of Object.entries(steel)) d2.setProp(m2, k, v);
  addMember(d2, a2, 'fem.mesh2d', { Source: { obj: p2, subs: ['Face1'] }, Mode: 'Plane stress', Thickness: 2, ElementSize: 2.5 });
  addMember(d2, a2, 'fem.symmetry', { References: [{ obj: p2, subs: [inlet, walls[0]] }] });
  addMember(d2, a2, 'fem.force', { References: [{ obj: p2, subs: [outlet] }], Force: 1000, Direction: [1, 0, 0] });
  await d2.recompute();
  const o2 = solve(d2, a2);
  within(o2.summary.maxDisplacement, (1000 * 100) / (200000 * 20), 0.01, 'plane-stress stretch');
  // Recombined into quadrilaterals: reported, the same stretch.
  d2.setProp(membersOf(d2, a2).meshes.find((x) => x.type === 'fem.mesh2d')?.name ?? d2.list().find((o) => o.type === 'fem.mesh2d').name, 'Recombine', true);
  await d2.recompute();
  const o3 = solve(d2, a2);
  assert.equal(o3.summary.mesh.recombined?.type, 'quad8');
  within(o3.summary.maxDisplacement, o2.summary.maxDisplacement, 0.005, 'quad mesh stretch');
  console.log(`  Poiseuille: ${out.summary.maxVelocity} mm/s vs ${umax} mm/s (${pct(out.summary.maxVelocity, umax)}); strip ${o2.summary.maxDisplacement} mm`);
});

test('post-processing objects, mesh quality and VTK, VTU and INP exchange', async () => {
  const { doc, box, a } = await boxAnalysis({ size: 5 });
  const f = boxFaces(doc, box);
  addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: [f.x0] }] });
  addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: [f.x1] }], Force: 100, Direction: [0, 0, -1] });
  await doc.recompute();
  const out = solve(doc, a);
  const r = storeResult(doc, a, out);
  const data = doc.get(r).props.Data;
  assert.ok(data.volume.tets.length > 0);
  const posts = {
    clip: addMember(doc, a, 'fem.postClip', { Result: r, Point: [50, 5, 5], Normal: [1, 0, 0] }),
    clipScalar: addMember(doc, a, 'fem.postClipScalar', { Result: r, Threshold: 20 }),
    cut: addMember(doc, a, 'fem.postCut', { Result: r, Point: [50, 5, 5], Normal: [1, 0, 0] }),
    contours: addMember(doc, a, 'fem.postContours', { Result: r, Levels: 4 }),
    glyph: addMember(doc, a, 'fem.postGlyph', { Result: r, MaxArrows: 50 }),
    warp: addMember(doc, a, 'fem.postWarp', { Result: r, Scale: 100 }),
    line: addMember(doc, a, 'fem.postLine', { Result: r, Start: [0, 5, 10], End: [100, 5, 10], Samples: 21 }),
    probe: addMember(doc, a, 'fem.postProbe', { Result: r, Point: [100, 5, 5] }),
    calc: addMember(doc, a, 'fem.postCalc', { Result: r, Expression: 'vm / 250' }),
    combo: addMember(doc, a, 'fem.resultCombination', { Results: [r, r], Factors: [1, 2], ResultType: 'Displacement Z' }),
  };
  await doc.recompute();
  for (const [k, n] of Object.entries(posts)) assert.ok(!doc.results.get(n)?.error, `${k}: ${doc.results.get(n)?.error?.message ?? ''}`);
  // The cut at mid-span is the 10 × 10 section.
  within(doc.results.get(posts.cut).info.area, 100, 1e-6, 'cut area');
  assert.ok(doc.results.get(posts.glyph).lines[0].segments.length > 0);
  const probe = doc.results.get(posts.probe).info.values;
  within(Math.abs(probe['Displacement Z'] ?? 0), out.summary.maxDisplacement, 0.05, 'probe at the tip');
  // The bending stress along the top fibre falls linearly to the tip.
  const line = lineValues(data, doc.get(posts.line).props);
  assert.ok(line.series[0].y[2] > line.series[0].y[18]);
  assert.match(lineChart(data, doc.get(posts.line).props), /^<svg/);
  const combo = combineResults([data, data], [1, 2], 'Linear', 'Displacement Z');
  let zmin = Infinity; for (const v of combo) zmin = Math.min(zmin, v);
  within(-zmin, 3 * out.summary.maxDisplacement, 0.02, 'linear combination');
  // The volume fields agree with the display ones.
  const vm = volumeScalar(data, 'von Mises stress');
  let hi = 0; for (const v of vm.values) hi = Math.max(hi, v);
  within(hi, out.summary.maxStress, 0.05, 'volume von Mises');
  // Animation phase moves the deformed picture.
  const p1 = resultDisplay(data, { AnimationPhase: 1 }).mesh.vertices, p0 = resultDisplay(data, { AnimationPhase: 0 }).mesh.vertices;
  assert.ok(p1.some((v, i) => Math.abs(v - p0[i]) > 1e-6));

  // Mesh quality and exchange.
  const study = gatherStudy(doc, a, shapeOf(doc), rep());
  const model = meshStudy(study);
  const q = meshQuality({ nodes: model.nodes, elements: model.elements, npe: model.npe });
  assert.equal(q.inverted, 0);
  assert.equal(q.count, model.ne);
  assert.equal(qualityLines(q, false).length, 4);
  const md = modelMeshData(model, [{ name: 'Tip', faces: [{ body: 0, faceId: Number(f.x1.slice(4)) - 1 }] }]);
  const inp = readInp(writeInp(md));
  assert.equal(inp.nodes.length, md.nodes.length);
  assert.ok(inp.groups.some((g) => g.name === 'Tip'));
  const vtk = readVtk(writeVtk(resultMeshData(data)));
  assert.equal(vtk.nodes.length, data.volume.nodes.length);
  assert.ok(vtk.pointData.von_Mises_stress && vtk.pointData.Displacement.components === 3);
  const vtu = readVtu(writeVtu(resultMeshData(data)));
  assert.equal(vtu.cells[0].conn.length, data.volume.tets.length);
  // A VTK file read back as a result object.
  const imported = importMeshResult(doc, 'back.vtk', writeVtk(resultMeshData(data)));
  await doc.recompute();
  assert.ok(!doc.results.get(imported).error);
  assert.ok(doc.results.get(imported).mesh.triangles.length > 0);
  console.log(`  post: cut ${doc.results.get(posts.cut).info.area} mm², ${doc.results.get(posts.glyph).info.arrows} arrows; quality: aspect max ${q.aspect.max.toFixed(2)}, Jacobian min ${q.jacobian.min.toFixed(3)}`);
});

test('a shell plate buckles through the workbench, and post objects work on shell and 2D results', async () => {
  const t0 = Date.now();
  const doc = newDoc('Plate buckling');
  const plate = doc.addObject('part.plane', { props: { Length: 100, Width: 100 } }).name;
  await doc.recompute();
  const a = makeAnalysis(doc, { shapes: [], solver: 'Buckling' });
  const m = addMember(doc, a, 'fem.material', {});
  for (const [k, v] of Object.entries(steel)) doc.setProp(m, k, v);
  addMember(doc, a, 'fem.shellThickness', { References: [{ obj: plate, subs: ['Face1'] }], Thickness: 1, ElementSize: 6.25 });
  const shape = doc.results.get(plate).shape;
  const edges = shape.edges.map((e, i) => ({ sub: `Edge${i + 1}`, a: e.pointAt(0), b: e.pointAt(1) }));
  const edge = (test) => edges.find((e) => test(e.a) && test(e.b)).sub;
  const x0 = edge((p) => Math.abs(p.x) < 1e-9), x1 = edge((p) => Math.abs(p.x - 100) < 1e-9);
  addMember(doc, a, 'fem.displacement', { References: [{ obj: plate, subs: edges.map((e) => e.sub) }], FixX: false, FixY: false, FixZ: true });
  addMember(doc, a, 'fem.displacement', { References: [{ obj: plate, subs: [x0] }], FixX: true, FixY: false, FixZ: true });
  addMember(doc, a, 'fem.displacement', { References: [{ obj: plate, subs: [edge((p) => Math.abs(p.y) < 1e-9)] }], FixX: false, FixY: true, FixZ: true });
  addMember(doc, a, 'fem.force', { References: [{ obj: plate, subs: [x1] }], Force: 1000, Direction: [-1, 0, 0] });
  doc.setProp(membersOf(doc, a).solvers[0].name, 'Modes', 2);
  await doc.recompute();
  const out = solve(doc, a);
  const scr = (4 * Math.PI ** 2 * 200000) / (12 * (1 - 0.09)) * (1 / 100) ** 2, exact = (scr * 100) / 1000;
  within(out.summary.loadFactor, exact, 0.05, 'plate buckling load factor through the workbench');
  assert.equal(out.data.dim, 'structure');

  // Post objects on the shell result (no volume): a cut gives a curve, the probe reads the plate.
  const r = storeResult(doc, a, out);
  const posts = {
    clip: addMember(doc, a, 'fem.postClip', { Result: r, ResultType: 'Buckling mode', Point: [50, 0, 0], Normal: [1, 0, 0] }),
    clipScalar: addMember(doc, a, 'fem.postClipScalar', { Result: r, ResultType: 'Buckling mode', Threshold: 0.5 }),
    cut: addMember(doc, a, 'fem.postCut', { Result: r, ResultType: 'Buckling mode', Point: [50, 0, 0], Normal: [1, 0, 0] }),
    contours: addMember(doc, a, 'fem.postContours', { Result: r, ResultType: 'Buckling mode', Levels: 4 }),
    glyph: addMember(doc, a, 'fem.postGlyph', { Result: r, Vector: 'Mode shape', MaxArrows: 50 }),
    warp: addMember(doc, a, 'fem.postWarp', { Result: r, ResultType: 'Buckling mode', Vector: 'Mode shape', Scale: 10 }),
    line: addMember(doc, a, 'fem.postLine', { Result: r, ResultType: 'Buckling mode', Start: [0, 50, 0], End: [100, 50, 0], Samples: 21 }),
    probe: addMember(doc, a, 'fem.postProbe', { Result: r, Point: [50, 50, 0] }),
  };
  await doc.recompute();
  for (const [k, n] of Object.entries(posts)) assert.ok(!doc.results.get(n)?.error, `shell ${k}: ${doc.results.get(n)?.error?.message ?? ''}`);
  const cut = doc.results.get(posts.cut);
  within(cut.info.length, 100, 1e-6, 'the cut across the plate is 100 mm long');
  assert.ok(cut.lines.length > 0, 'drawn as coloured curves');
  // The first mode is one half wave each way: largest in the middle of the plate.
  within(doc.results.get(posts.probe).info.values['Buckling mode'], 1, 0.05, 'mode value at the centre');
  const line = lineValues(doc.get(r).props.Data, doc.get(posts.line).props);
  assert.ok(line.series[0].y.every((v) => v != null), 'the line lies on the plate');
  within(line.series[0].y[10], 1, 0.05, 'mid-line');
  assert.ok(line.series[0].y[0] < 0.05 && line.series[0].y[20] < 0.05, 'zero at the supported edges');
  assert.ok(doc.results.get(posts.contours).lines.length > 0 && doc.results.get(posts.glyph).lines[0].segments.length > 0);
  assert.ok(doc.results.get(posts.clip).mesh.triangles.length > 0);

  // A 2D plane-stress result: the posts read the 2D field.
  const d2 = newDoc('Strip');
  const p2 = d2.addObject('part.plane', { props: { Length: 100, Width: 10 } }).name;
  await d2.recompute();
  const a2 = makeAnalysis(d2, { shapes: [], solver: 'Static' });
  const m2 = addMember(d2, a2, 'fem.material', {});
  for (const [k, v] of Object.entries(steel)) d2.setProp(m2, k, v);
  addMember(d2, a2, 'fem.mesh2d', { Source: { obj: p2, subs: ['Face1'] }, Mode: 'Plane stress', Thickness: 2, ElementSize: 2.5 });
  const e2 = d2.results.get(p2).shape.edges.map((e, i) => ({ sub: `Edge${i + 1}`, a: e.pointAt(0), b: e.pointAt(1) }));
  const ed = (test) => e2.find((e) => test(e.a) && test(e.b)).sub;
  addMember(d2, a2, 'fem.symmetry', { References: [{ obj: p2, subs: [ed((p) => Math.abs(p.x) < 1e-9), ed((p) => Math.abs(p.y) < 1e-9)] }] });
  addMember(d2, a2, 'fem.force', { References: [{ obj: p2, subs: [ed((p) => Math.abs(p.x - 100) < 1e-9)] }], Force: 1000, Direction: [1, 0, 0] });
  await d2.recompute();
  const r2 = storeResult(d2, a2, solve(d2, a2));
  const probe2 = addMember(d2, a2, 'fem.postProbe', { Result: r2, Point: [100, 5, 0] });
  const cut2 = addMember(d2, a2, 'fem.postCut', { Result: r2, ResultType: 'von Mises stress', Point: [40, 0, 0], Normal: [1, 0, 0] });
  await d2.recompute();
  within(d2.results.get(probe2).info.values['Displacement X'], (1000 * 100) / (200000 * 20), 0.02, '2D probe: the strip end moves FL/EA');
  within(d2.results.get(cut2).info.length, 10, 1e-6, '2D cut across the strip');
  console.log(`  plate buckling (workbench): λ ${out.summary.loadFactor} vs ${exact.toFixed(4)} (${pct(out.summary.loadFactor, exact)}); shell cut ${cut.info.length} mm, 2D probe ${d2.results.get(probe2).info.values['Displacement X']} mm, ${Date.now() - t0} ms`);
});

test('an imported mesh with several point-data fields offers every field as its result type', async () => {
  const doc = newDoc('Imported');
  const vtk = writeVtk({
    nodes: Float64Array.from([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]), cells: [{ type: 'tet4', conn: Int32Array.from([0, 1, 2, 3]) }], groups: [],
    pointData: { Pressure_head: { components: 1, values: Float64Array.from([1, 2, 3, 4]) }, Wall_shear: { components: 1, values: Float64Array.from([40, 30, 20, 10]) }, Flow: { components: 3, values: Float64Array.from([1, 0, 0, 0, 2, 0, 0, 0, 3, 1, 1, 1]) } },
  });
  const r = importMeshResult(doc, 'fields.vtk', vtk);
  await doc.recompute();
  const opts = resultTypeOptions(doc.get(r), doc);
  for (const f of ['Pressure_head', 'Wall_shear', 'Flow magnitude']) assert.ok(opts.includes(f), `${f} in ${opts.join(', ')}`);
  // Each choice sticks and colours the mesh by that field.
  for (const [f, max] of [['Wall_shear', 40], ['Pressure_head', 4], ['Flow magnitude', 3]]) {
    doc.setProp(r, 'ResultType', f);
    assert.equal(doc.get(r).props.ResultType, f, 'kept as chosen');
    await doc.recompute();
    const info = doc.results.get(r).info;
    assert.equal(info.type, f);
    within(info.max, max, 1e-9, `${f} max`);
  }
  // Post objects linked to it list the same fields.
  const probe = doc.addObject('fem.postProbe', { props: { Result: r, Point: [1, 1, 0] } }).name;
  await doc.recompute();
  assert.ok(!doc.results.get(probe).error, doc.results.get(probe).error?.message);
  assert.ok(Object.keys(doc.results.get(probe).info.values).includes('Wall_shear'));
});

test('2D magnetostatics through the workbench: a conductor region in air gives B = μ0·I/(2πr)', async () => {
  const t0 = Date.now();
  const doc = newDoc('Wire');
  const air = doc.addObject('part.cylinder', { props: { Radius: 100, Height: 10 } }).name;
  const wire = doc.addObject('part.cylinder', { props: { Radius: 5, Height: 10 } }).name;
  await doc.recompute();
  const topOf = (n) => `Face${doc.results.get(n).shape.faces.findIndex((f) => Math.abs(f.center.z - 10) < 1e-6 && Math.abs(f.normalAt(f.center).z) > 0.99) + 1}`;
  const a = makeAnalysis(doc, { shapes: [], solver: 'Magnetostatic' });
  addMember(doc, a, 'fem.mesh2d', { Source: { obj: air, subs: [topOf(air)] }, ElementSize: 4 });
  const rim = doc.results.get(air).shape.edges.map((e, i) => ({ i, p: e.pointAt(0.5) })).filter((e) => Math.abs(e.p.z - 10) < 1e-6).map((e) => `Edge${e.i + 1}`);
  addMember(doc, a, 'fem.magneticPotential', { References: [{ obj: air, subs: rim }], Potential: 0 });
  addMember(doc, a, 'fem.magneticRegion', { References: [{ obj: wire, subs: [topOf(wire)] }], CurrentDensity: 10 });
  await doc.recompute();
  const study = gatherStudy(doc, a, shapeOf(doc), rep());
  assert.equal(study.plane.potentialFixtures.length, 1, 'the vector potential is its own boundary condition');
  assert.equal(study.plane.magneticRegions.length, 1);
  const out = solveStudy(study);
  assert.equal(out.summary.regions[0].elements > 10, true, `conductor elements ${out.summary.regions[0].elements}`);
  // The conductor's area as meshed (its outline polygon) times J is the current.
  const P = study.plane.magneticRegions[0].points;
  let area = 0; for (let i = 0; i < P.length; i++) { const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % P.length]; area += (x0 * y1 - x1 * y0) / 2; }
  const I = 10 * Math.abs(area);
  const B = out.data.fields['Magnetic flux density'], X = out.data.nodes, errs = [];
  for (const R of [15, 30, 60]) {
    let s = 0, c = 0;
    for (let n = 0; n < B.length; n++) if (Math.abs(Math.hypot(X[3 * n], X[3 * n + 1]) - R) < 2) { s += B[n]; c++; }
    const exact = (4e-7 * Math.PI * I) / (2 * Math.PI * R * 1e-3);
    within(s / c, exact, 0.03, `B at r = ${R} mm`);
    errs.push(pct(s / c, exact));
  }
  console.log(`  conductor (workbench): I ${I.toFixed(1)} A, B errors at r = 15, 30, 60 mm: ${errs.join(', ')}, ${Date.now() - t0} ms`);
});
