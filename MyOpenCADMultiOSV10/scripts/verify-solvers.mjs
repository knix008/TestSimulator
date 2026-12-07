// Runs the packaged solver programs (Settings › Packages: the structural, multiphysics, bulk data and compact deck
// solvers) on the decks MyOpenCAD writes and compares their answers with the built-in solve. Opt-in: the programs
// are downloaded executables, so this runs only when asked:
//
//   npm run verify:solvers -- [packages folder]
//
// The folder is laid out as the app installs this system's builds (default: the MYOPENCAD_SOLVER_PACKAGES variable):
// on Windows solver-inp/ccx.exe, solver-sif/bin/ElmerSolver.exe (+ lib, share), solver-bdf/mystran.exe and
// solver-z88/z88r.exe; on Linux and macOS solver-inp/bin/ccx, solver-sif/ElmerSolver (the Flatpak script),
// solver-bdf/bin/mystran and solver-z88/z88r. A missing program is skipped. Each job runs in a new temporary folder
// that is deleted afterwards.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadKernel, rep } from '../src/cad/kernel.js';
import { CadDocument } from '../src/core/document.js';
import '../src/wb/index.js';
import { makeAnalysis, addMember, membersOf } from '../src/wb/fem.js';
import { gatherStudy, solveStudy } from '../src/wb/fem-solve.js';
import { writeDecks, readAnswer, DECK_KINDS } from '../src/wb/fem-external.js';

const root = process.argv[2] || process.env.MYOPENCAD_SOLVER_PACKAGES || '';
if (!root || !fs.existsSync(root)) { console.error('usage: npm run verify:solvers -- <packages folder>'); process.exit(2); }
const WINDOWS = process.platform === 'win32';
const PROGRAMS = WINDOWS ? {
  inp: { exe: path.join(root, 'solver-inp', 'ccx.exe') },
  sif: { exe: path.join(root, 'solver-sif', 'bin', 'ElmerSolver.exe'), env: { ELMER_HOME: path.join(root, 'solver-sif') } },
  bdf: { exe: path.join(root, 'solver-bdf', 'mystran.exe') },
  // A window program that ends with a message box: the app runs it out of sight (solver_gui.rs); here the job
  // ends once its answer file is complete.
  z88: { exe: path.join(root, 'solver-z88', 'z88r.exe'), doneWhen: 'z88o2.txt' },
} : {
  inp: { exe: path.join(root, 'solver-inp', 'bin', 'ccx') },
  sif: { exe: path.join(root, 'solver-sif', 'ElmerSolver') },
  bdf: { exe: path.join(root, 'solver-bdf', 'bin', 'mystran') },
  z88: { exe: path.join(root, 'solver-z88', 'z88r') },
};

await loadKernel();
const steel = { Source: 'Custom', YoungsModulus: 200000, PoissonRatio: 0.3, Density: 7850, YieldStrength: 250, ThermalConductivity: 50, SpecificHeat: 486, ThermalExpansion: 12 };

async function boxCase(solver, setup) {
  const doc = new CadDocument({ name: 'verify' }); doc.kernel = rep; doc.language = 'en';
  const box = doc.addObject('part.box', { props: { Length: 100, Width: 10, Height: 10 } }).name;
  await doc.recompute();
  const a = makeAnalysis(doc, { shapes: [box], solver });
  const M = membersOf(doc, a);
  for (const [k, v] of Object.entries(steel)) doc.setProp(M.materials[0].name, k, v);
  doc.setProp(M.meshes[0].name, 'ElementSize', 4);
  const faces = {};
  doc.results.get(box).shape.faces.forEach((f, i) => { const [lo, hi] = f.boundingBox.bounds; for (let c = 0; c < 3; c++) if (Math.abs(hi[c] - lo[c]) < 1e-9) faces[`${'xyz'[c]}${lo[c] < 1e-9 ? 0 : 1}`] = `Face${i + 1}`; });
  setup(doc, a, box, faces);
  await doc.recompute();
  return { doc, a };
}

const CASES = [
  {
    name: 'static cantilever', solver: 'Static', formats: ['inp', 'sif', 'bdf', 'z88'], field: 'Displacement', tol: 0.03,
    setup: (doc, a, box, f) => {
      addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: [f.x0] }] });
      addMember(doc, a, 'fem.force', { References: [{ obj: box, subs: [f.x1] }], Force: 100, Direction: [0, 0, -1] });
    },
    builtIn: (s) => s.maxDisplacement,
  },
  {
    name: 'natural frequencies (first mode)', solver: 'Frequency', formats: ['inp', 'bdf'], tol: 0.01,
    setup: (doc, a, box, f) => { addMember(doc, a, 'fem.fixed', { References: [{ obj: box, subs: [f.x0] }] }); },
    builtIn: (s) => s.frequencies[0], answer: (ans) => ans.frequencies?.[0] ?? null,
  },
  {
    // 5 W through 100 mm² of steel over 100 mm: the far end is 20 + 5·0.1 / (50·1e-4) = 120 °C (not prescribed).
    name: 'steady conduction with a heat flux', solver: 'Thermal', formats: ['inp', 'sif'], field: 'Temperature', tol: 0.01,
    setup: (doc, a, box, f) => {
      addMember(doc, a, 'fem.temperature', { References: [{ obj: box, subs: [f.x0] }], Temperature: 20 });
      addMember(doc, a, 'fem.heatFlux', { References: [{ obj: box, subs: [f.x1] }], HeatFlow: 5 });
    },
    builtIn: (s) => s.max,
  },
  {
    // Convection on the far end too: the peak lies between the fixed end and the ambient air.
    name: 'conduction with convection', solver: 'Thermal', formats: ['inp', 'sif'], field: 'Temperature', tol: 0.01,
    setup: (doc, a, box, f) => {
      addMember(doc, a, 'fem.temperature', { References: [{ obj: box, subs: [f.x0] }], Temperature: 200 });
      addMember(doc, a, 'fem.convection', { References: [{ obj: box, subs: [f.x1, f.y0, f.y1, f.z0, f.z1] }], FilmCoefficient: 25, AmbientTemperature: 20 });
    },
    builtIn: (s) => s.min, peak: 'min',
  },
  {
    name: 'electrostatics between two faces', solver: 'Electrostatic', formats: ['sif'], field: 'Electric field', tol: 0.02,
    setup: (doc, a, box, f) => {
      addMember(doc, a, 'fem.electricPotential', { References: [{ obj: box, subs: [f.x0] }], Potential: 0 });
      addMember(doc, a, 'fem.electricPotential', { References: [{ obj: box, subs: [f.x1] }], Potential: 1000 });
    },
    builtIn: (s) => s.maxField,
  },
];

/** Runs a program to its end (or until `doneWhen` is written and stays the same size for a second). */
function run(exe, args, { cwd, env, doneWhen }) {
  return new Promise((resolve) => {
    const child = spawn(exe, args, { cwd, env, windowsHide: true });
    let stdout = '', stderr = '', last = -1, still = 0, error = null;
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { error = e; });
    const timer = setInterval(() => {
      if (!doneWhen) return;
      const file = fs.readdirSync(cwd).find((n) => n.toLowerCase() === doneWhen);
      const size = file ? fs.statSync(path.join(cwd, file)).size : -1;
      still = size > 0 && size === last ? still + 1 : 0;
      last = size;
      if (still >= 4) child.kill();
    }, 250);
    const limit = setTimeout(() => child.kill(), 600000);
    child.on('close', (code) => { clearInterval(timer); clearTimeout(limit); resolve({ status: doneWhen && still >= 4 ? 0 : code, error, stdout, stderr }); });
  });
}

async function runJob(format, files) {
  const p = PROGRAMS[format];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `myopencad-${format}-`));
  try {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    const env = { ...process.env, ...(p.env ?? {}) };
    if (p.env) env.PATH = `${path.dirname(p.exe)}${path.delimiter}${env.PATH ?? env.Path ?? ''}`;
    const t0 = Date.now();
    const r = await run(p.exe, DECK_KINDS[format].args.split(' '), { cwd: dir, env, doneWhen: p.doneWhen });
    const out = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const full = path.join(d, e.name); if (e.isDirectory()) walk(full); else out.push({ name: e.name, text: fs.statSync(full).size < 200 << 20 ? fs.readFileSync(full, 'utf8') : null }); } };
    walk(dir);
    return { code: r.status, error: r.error, stdout: r.stdout ?? '', stderr: r.stderr ?? '', files: out, seconds: (Date.now() - t0) / 1000 };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** The largest (or smallest) value of a field; vectors by their length. */
const peak = (mesh, field, mode = 'max') => {
  const f = mesh?.pointData?.[field];
  if (!f) return null;
  let m = mode === 'min' ? Infinity : -Infinity;
  for (let i = 0; i < f.values.length / f.components; i++) {
    const v = f.components === 3 ? Math.hypot(f.values[3 * i], f.values[3 * i + 1], f.values[3 * i + 2]) : f.values[i];
    m = mode === 'min' ? Math.min(m, v) : Math.max(m, v);
  }
  return m;
};

let failed = 0, ran = 0;
const pad = (s, n) => String(s).padEnd(n);
console.log(`${pad('case', 38)}${pad('format', 8)}${pad('built-in', 14)}${pad('program', 14)}${pad('diff', 10)}time`);
for (const c of CASES) {
  const { doc, a } = await boxCase(c.solver, c.setup);
  const ref = c.builtIn(solveStudy(gatherStudy(doc, a, (n) => doc.results.get(n)?.shape ?? null, rep())).summary);
  for (const format of c.formats) {
    if (!fs.existsSync(PROGRAMS[format].exe)) { console.log(`${pad(c.name, 38)}${pad(format, 8)}skipped (no program)`); continue; }
    ran++;
    const deck = writeDecks(doc, a, rep(), { format });
    const r = await runJob(format, deck.files);
    let ans = null, why = '';
    try { ans = readAnswer(format, r.files, deck.deck); } catch (e) { why = e.message; }
    const v = !ans ? null : c.answer ? c.answer(ans) : peak(ans.mesh, c.field, c.peak);
    const diff = v != null ? (v - ref) / ref : NaN;
    const ok = Number.isFinite(diff) && Math.abs(diff) <= c.tol;
    if (!ok) failed++;
    console.log(`${pad(c.name, 38)}${pad(format, 8)}${pad(ref.toPrecision(6), 14)}${pad(v == null ? '—' : v.toPrecision(6), 14)}${pad(Number.isFinite(diff) ? `${(diff * 100).toFixed(2)} %` : '—', 10)}${r.seconds.toFixed(1)} s ${ok ? 'ok' : 'FAILED'}`);
    if (!ok) {
      console.log(`  exit ${r.code} ${r.error ? r.error.message : ''} ${why} · files: ${r.files.map((f) => f.name).join(', ')}`);
      console.log(`  ${(r.stdout + r.stderr).split(/\r?\n/).filter(Boolean).slice(-25).join('\n  ')}`);
    }
  }
}
console.log(failed ? `\n${failed} of ${ran} runs failed` : `\nall ${ran} runs agree with the built-in solve`);
process.exit(failed ? 1 : 0);
