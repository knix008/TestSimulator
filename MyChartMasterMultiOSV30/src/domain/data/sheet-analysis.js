// Analysis tools of the data editor (src/sheet.js), as pure functions over the sheet model of ./sheet.js:
// the Solver (linear programs by the simplex method with branch and bound for whole numbers, smooth problems by a
// penalty method with quasi-Newton steps, and an evolutionary search), the Analysis ToolPak's nineteen tools, the
// Forecast Sheet, and slicers / timelines (filters drawn as buttons over the sheet). No DOM.
//   slicers: [{ id, kind: 'slicer' | 'timeline', col, box, x, y, w, h, selected: [texts] | null, from?, to?, level? }]
import { cellText, parseNumber } from './table.js';
import { addressOf, evaluate, parseRange, rangeAddress } from './formula.js';
import { cellKey, cloneSheet, emptySheet, recalcSheet } from './sheet.js';

const empty = (v) => v == null || v === '';
const copy = (cells) => cells.map((row) => [...(row ?? [])]);
const put = (cells, r, c, v) => { while (cells.length <= r) cells.push([]); cells[r][c] = v; };
const numOf = (v) => (typeof v === 'number' ? v : typeof v === 'string' ? parseNumber(v) : typeof v === 'boolean' ? Number(v) : null);
const round = (x, d = 10) => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : x);
/** A worksheet function of numbers (distributions for the tests). */
const fx = (name, ...args) => { const v = evaluate(`=${name}(${args.map((a) => (typeof a === 'boolean' ? (a ? 'TRUE' : 'FALSE') : String(a))).join(',')})`, { get: () => null }); return typeof v === 'number' ? v : NaN; };

// ───────────────────────── Solver

export const SOLVER_METHODS = ['grg', 'simplex', 'evolutionary'];
export const SOLVER_OPS = ['<=', '>=', '=', 'int', 'bin', 'dif'];

/**
 * Data › Solver. `objective` { r, c } (a formula cell), `goal` 'max' | 'min' | 'value' (with `value`), `vars` the
 * changing cells (a box or a list of boxes), `constraints` [{ ref: box, op, value: number | box }], `nonNegative`
 * (unconstrained variables made ≥ 0), `method`. Returns { ok, status, values, objective, cells, sheet } with the
 * solution written in, or { ok: false, status } ('notFormula' | 'varsFormula' | 'infeasible' | 'unbounded' | 'noSolution').
 */
export function solve(cells, sheet, { objective, goal = 'max', value = 0, vars, constraints = [], nonNegative = true, method = 'grg', seed = 1, maxIter = 200 }) {
  const s0 = cloneSheet(sheet) ?? emptySheet();
  if (!s0.formulas[cellKey(objective.r, objective.c)]) return { ok: false, status: 'notFormula' };
  const boxes = Array.isArray(vars) ? vars : [vars];
  const varCells = [];
  for (const b of boxes) for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) varCells.push({ r, c });
  if (!varCells.length) return { ok: false, status: 'noVars' };
  if (varCells.some(({ r, c }) => s0.formulas[cellKey(r, c)])) return { ok: false, status: 'varsFormula' };
  const n = varCells.length;
  const start = varCells.map(({ r, c }) => numOf(cells[r]?.[c]) ?? 0);
  const at = (x) => { const out = copy(cells); varCells.forEach(({ r, c }, i) => put(out, r, c, x[i])); return recalcSheet(out, s0, { force: true }); };
  const read = (out, b) => { const xs = []; for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) xs.push(numOf(out[r]?.[c])); return xs; };
  // Constraints as g(x) ≤ 0 rows (one per cell), plus integer / binary / all-different marks on variables.
  const intVars = new Set(); const binVars = new Set(); const difGroups = [];
  const varIndex = (r, c) => varCells.findIndex((v) => v.r === r && v.c === c);
  const rows = [];
  for (const k of constraints) {
    const b = k.ref;
    if (k.op === 'int' || k.op === 'bin' || k.op === 'dif') {
      const idx = []; for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) { const i = varIndex(r, c); if (i >= 0) idx.push(i); }
      if (k.op === 'int') idx.forEach((i) => intVars.add(i));
      if (k.op === 'bin') idx.forEach((i) => { binVars.add(i); intVars.add(i); });
      if (k.op === 'dif') difGroups.push(idx);
      continue;
    }
    rows.push(k);
  }
  for (const i of binVars) { rows.push({ ref: { r0: varCells[i].r, c0: varCells[i].c, r1: varCells[i].r, c1: varCells[i].c }, op: '<=', value: 1 }); rows.push({ ref: { r0: varCells[i].r, c0: varCells[i].c, r1: varCells[i].r, c1: varCells[i].c }, op: '>=', value: 0 }); }
  /** Objective (to minimise) and constraint violations (g ≤ 0; equalities as two rows) at x. */
  const evalAt = (x) => {
    const out = at(x);
    const obj = numOf(out[objective.r]?.[objective.c]);
    const sign = goal === 'max' ? -1 : 1;
    const f = goal === 'value' ? (obj - value) ** 2 : sign * obj;
    const g = [];
    for (const k of rows) {
      const lhs = read(out, k.ref);
      const rhs = typeof k.value === 'number' ? lhs.map(() => k.value) : read(out, k.value);
      lhs.forEach((v, i) => {
        const w = rhs[i % rhs.length];
        if (v == null || w == null) { g.push(Infinity); return; }
        if (k.op === '<=') g.push(v - w); else if (k.op === '>=') g.push(w - v); else { g.push(v - w); g.push(w - v); }
      });
    }
    if (nonNegative) x.forEach((xi, i) => { if (!binVars.has(i)) g.push(-xi); });
    for (const grp of difGroups) {
      // All different: whole numbers 1…n, each once.
      const vals = grp.map((i) => x[i]);
      const seen = new Set(vals.map((v) => Math.round(v)));
      g.push(seen.size === vals.length && vals.every((v) => v >= 1 && v <= vals.length) ? 0 : 1);
    }
    return { f: obj == null ? Infinity : f, obj, g, out };
  };
  const feasible = (g, tol = 1e-6) => g.every((v) => v <= tol);
  let best = null;
  const consider = (x) => {
    const xx = x.map((v, i) => (intVars.has(i) ? Math.round(v) : v));
    const e = evalAt(xx);
    if (!Number.isFinite(e.f) || !feasible(e.g)) return;
    if (!best || e.f < best.f - 1e-12) best = { ...e, x: xx };
  };
  const linear = method === 'simplex' || (method === 'grg' && isLinear(evalAt, start, n));
  if (difGroups.length) {
    // All-different groups: permutations searched by swaps (small problems).
    const x = [...start];
    for (const grp of difGroups) grp.forEach((i, k) => { x[i] = k + 1; });
    evolve(x, true);
  } else if (linear) {
    const lp = linearProgram(evalAt, start, n, rows.length + (nonNegative ? n : 0));
    if (lp.status === 'unbounded') return { ok: false, status: 'unbounded' };
    if (lp.status === 'optimal') {
      if (intVars.size) branchAndBound(lp.model, intVars).forEach((x) => consider(x));
      else consider(lp.x);
    }
  } else if (method === 'evolutionary') evolve([...start], false);
  else {
    smooth([...start]);
    if (!best) evolve([...start], false);
  }
  if (!best && method !== 'evolutionary' && !linear) evolve([...start], false);
  if (!best) return { ok: false, status: 'infeasible' };
  const values = best.x.map((v) => round(v, 9));
  const finalOut = at(values);
  return { ok: true, status: 'optimal', values, objective: numOf(finalOut[objective.r]?.[objective.c]), cells: finalOut, sheet: s0, vars: varCells };

  /** Penalty method: minimise f + μ·Σmax(0, g)² with quasi-Newton (BFGS) steps, μ growing. */
  function smooth(x) {
    let mu = 10;
    for (let outer = 0; outer < 12; outer++) {
      const P = (y) => { const e = evalAt(y); if (!Number.isFinite(e.f)) return 1e30; return e.f + mu * e.g.reduce((s, v) => s + (v > 0 ? v * v : 0), 0); };
      x = bfgs(P, x, maxIter);
      consider(x);
      mu *= 10;
    }
    if (intVars.size && best) {
      // Whole numbers: try the neighbours of the rounded answer.
      const base = best.x;
      for (const i of intVars) for (const d of [-1, 1]) { const y = [...base]; y[i] += d; consider(y); }
    }
  }
  /** Differential evolution over the box around the start (or the bounds the constraints give). */
  function evolve(x, permutation) {
    let rnd = mulberry(seed);
    const lo = x.map((v) => (nonNegative ? 0 : v - 10 * Math.max(1, Math.abs(v))));
    const hi = x.map((v) => v + 10 * Math.max(1, Math.abs(v)) + 10);
    for (const k of rows) {
      if (typeof k.value !== 'number') continue;
      for (let r = k.ref.r0; r <= k.ref.r1; r++) for (let c = k.ref.c0; c <= k.ref.c1; c++) {
        const i = varIndex(r, c); if (i < 0) continue;
        if (k.op === '<=' || k.op === '=') hi[i] = Math.min(hi[i], k.value);
        if (k.op === '>=' || k.op === '=') lo[i] = Math.max(lo[i], k.value);
      }
    }
    const fit = (y) => { const e = evalAt(y.map((v, i) => (intVars.has(i) || permutation ? Math.round(v) : v))); return Number.isFinite(e.f) ? e.f + 1e6 * e.g.reduce((s, v) => s + Math.max(0, v), 0) : 1e30; };
    if (permutation) {
      let cur = [...x]; let fc = fit(cur);
      for (let it = 0; it < 4000; it++) {
        const grp = difGroups[Math.floor(rnd() * difGroups.length)];
        const a = grp[Math.floor(rnd() * grp.length)]; const b = grp[Math.floor(rnd() * grp.length)];
        const y = [...cur]; [y[a], y[b]] = [y[b], y[a]];
        const fy = fit(y);
        if (fy <= fc) { cur = y; fc = fy; }
      }
      consider(cur);
      return;
    }
    const NP = Math.max(20, 8 * n);
    let pop = Array.from({ length: NP }, (_, k) => (k === 0 ? [...x] : x.map((_, i) => lo[i] + rnd() * (hi[i] - lo[i]))));
    let fits = pop.map(fit);
    for (let gen = 0; gen < 300; gen++) {
      for (let k = 0; k < NP; k++) {
        const [a, b, c] = pick3(NP, k, rnd);
        const jr = Math.floor(rnd() * n);
        const y = pop[k].map((v, i) => (rnd() < 0.9 || i === jr ? Math.min(hi[i], Math.max(lo[i], pop[a][i] + 0.7 * (pop[b][i] - pop[c][i]))) : v));
        const fy = fit(y);
        if (fy <= fits[k]) { pop[k] = y; fits[k] = fy; }
      }
    }
    const order = fits.map((f, i) => [f, i]).sort((p, q) => p[0] - q[0]);
    for (const [, i] of order.slice(0, 5)) consider(pop[i]);
    if (best && !intVars.size) smoothFrom(best.x);
    rnd = null;
  }
  function smoothFrom(x) { const keep = best; smooth(x); if (!best) best = keep; }
}

function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function pick3(n, not, rnd) { const out = []; while (out.length < 3) { const k = Math.floor(rnd() * n); if (k !== not && !out.includes(k)) out.push(k); } return out; }
/** Whether f and every g change linearly around x (three probes per variable). */
function isLinear(evalAt, x, n) {
  const base = evalAt(x);
  if (!Number.isFinite(base.f)) return false;
  for (let i = 0; i < n; i++) {
    const h = Math.max(1, Math.abs(x[i]));
    const a = evalAt(x.map((v, k) => (k === i ? v + h : v)));
    const b = evalAt(x.map((v, k) => (k === i ? v + 2 * h : v)));
    const lin = (p, q, r) => Math.abs(r - 2 * q + p) <= 1e-7 * Math.max(1, Math.abs(p), Math.abs(q), Math.abs(r));
    if (!lin(base.f, a.f, b.f)) return false;
    for (let k = 0; k < base.g.length; k++) if (Number.isFinite(base.g[k]) && !lin(base.g[k], a.g[k], b.g[k])) return false;
  }
  return true;
}
/** min c·x subject to A x ≤ b (linear model read off by unit steps), by the simplex method on x = x⁺ − x⁻. */
function linearProgram(evalAt, x0, n) {
  const zero = x0.map(() => 0);
  const base = evalAt(zero);
  const c = []; const A = base.g.map(() => []);
  for (let i = 0; i < n; i++) {
    const e = evalAt(zero.map((_, k) => (k === i ? 1 : 0)));
    c.push(e.f - base.f);
    e.g.forEach((v, k) => { A[k][i] = v - base.g[k]; });
  }
  const b = base.g.map((v) => -v);
  const model = { c, A, b, n };
  const r = simplex(model, []);
  return { ...r, model };
}
/** Simplex (two phases, Bland's rule) for min c·x, A x ≤ b, x free; `extra` rows [{ a, b }] added (branching). */
function simplex({ c, A, b, n }, extra) {
  const rowsA = [...A.map((a, k) => ({ a, b: b[k] })), ...extra];
  const m = rowsA.length;
  // Variables: x⁺ (n), x⁻ (n), slacks (m), artificials (m).
  const N = 2 * n + m;
  const T = rowsA.map(({ a, b: bk }, k) => {
    const row = Array(N + m + 1).fill(0);
    for (let i = 0; i < n; i++) { row[i] = a[i] ?? 0; row[n + i] = -(a[i] ?? 0); }
    row[2 * n + k] = 1;
    row[N + m] = bk;
    if (bk < 0) for (let j = 0; j <= N + m; j++) row[j] = -row[j];
    row[N + k] = 1;
    return row;
  });
  const basis = rowsA.map((_, k) => N + k);
  const pivot = (pr, pc) => {
    const p = T[pr][pc];
    for (let j = 0; j < T[pr].length; j++) T[pr][j] /= p;
    for (let k = 0; k < T.length; k++) if (k !== pr && T[k][pc]) { const f = T[k][pc]; for (let j = 0; j < T[k].length; j++) T[k][j] -= f * T[pr][j]; }
    basis[pr] = pc;
  };
  const run = (cost, allowed) => {
    for (let it = 0; it < 5000; it++) {
      const red = (j) => cost[j] - basis.reduce((s, bj, k) => s + cost[bj] * T[k][j], 0);
      let pc = -1;
      for (let j = 0; j < allowed; j++) if (!basis.includes(j) && red(j) < -1e-9) { pc = j; break; }
      if (pc < 0) return 'optimal';
      let pr = -1; let best = Infinity;
      for (let k = 0; k < T.length; k++) if (T[k][pc] > 1e-12) { const q = T[k][N + m] / T[k][pc]; if (q < best - 1e-12) { best = q; pr = k; } }
      if (pr < 0) return 'unbounded';
      pivot(pr, pc);
    }
    return 'limit';
  };
  // Phase 1: minimise the artificials.
  const c1 = Array(N + m).fill(0); for (let k = 0; k < m; k++) c1[N + k] = 1;
  run(c1, N + m);
  const art = basis.reduce((s, bj, k) => s + (bj >= N ? T[k][N + m] : 0), 0);
  if (art > 1e-7) return { status: 'infeasible' };
  for (let k = 0; k < m; k++) if (basis[k] >= N) { const j = T[k].findIndex((v, jj) => jj < N && Math.abs(v) > 1e-9); if (j >= 0) pivot(k, j); }
  const c2 = Array(N + m).fill(0); for (let i = 0; i < n; i++) { c2[i] = c[i]; c2[n + i] = -c[i]; }
  const st = run(c2, N);
  if (st === 'unbounded') return { status: 'unbounded' };
  const val = Array(N).fill(0); basis.forEach((bj, k) => { if (bj < N) val[bj] = T[k][N + m]; });
  const x = Array.from({ length: n }, (_, i) => val[i] - val[n + i]);
  return { status: 'optimal', x, f: x.reduce((s, xi, i) => s + c[i] * xi, 0) };
}
/** Branch and bound over the integer variables; returns the whole-number solutions it found (best last). */
function branchAndBound(model, ints) {
  const found = [];
  let bestF = Infinity;
  const stack = [[]];
  let steps = 0;
  while (stack.length && steps++ < 2000) {
    const extra = stack.pop();
    const r = simplex(model, extra);
    if (r.status !== 'optimal' || r.f >= bestF - 1e-9) continue;
    const i = [...ints].find((k) => Math.abs(r.x[k] - Math.round(r.x[k])) > 1e-6);
    if (i == null) { bestF = r.f; found.push(r.x.map((v, k) => (ints.has(k) ? Math.round(v) : v))); continue; }
    const v = r.x[i];
    const unit = (s) => Array.from({ length: model.n }, (_, k) => (k === i ? s : 0));
    stack.push([...extra, { a: unit(1), b: Math.floor(v) }]);
    stack.push([...extra, { a: unit(-1), b: -Math.ceil(v) }]);
  }
  return found;
}
/** Quasi-Newton minimisation with numerical gradients. */
function bfgs(f, x0, maxIter) {
  const n = x0.length;
  let x = [...x0];
  let fx0 = f(x);
  const grad = (y) => y.map((v, i) => { const hh = 1e-6 * Math.max(1, Math.abs(v)); const a = [...y]; const b = [...y]; a[i] += hh; b[i] -= hh; return (f(a) - f(b)) / (2 * hh); });
  let g = grad(x, fx0);
  let H = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let it = 0; it < maxIter; it++) {
    const d = H.map((row) => -row.reduce((s, v, j) => s + v * g[j], 0));
    let step = 1; let xn; let fn;
    for (let k = 0; k < 40; k++) { xn = x.map((v, i) => v + step * d[i]); fn = f(xn); if (fn <= fx0 + 1e-4 * step * d.reduce((s, v, i) => s + v * g[i], 0)) break; step /= 2; }
    if (!(fn < fx0)) break;
    const gn = grad(xn, fn);
    const sv = xn.map((v, i) => v - x[i]); const yv = gn.map((v, i) => v - g[i]);
    const sy = sv.reduce((s, v, i) => s + v * yv[i], 0);
    if (sy > 1e-12) {
      const Hy = H.map((row) => row.reduce((s, v, j) => s + v * yv[j], 0));
      const yHy = yv.reduce((s, v, i) => s + v * Hy[i], 0);
      H = H.map((row, i) => row.map((v, j) => v + ((sy + yHy) * sv[i] * sv[j]) / (sy * sy) - (Hy[i] * sv[j] + sv[i] * Hy[j]) / sy));
    }
    const done = Math.abs(fx0 - fn) < 1e-12 * Math.max(1, Math.abs(fn));
    x = xn; fx0 = fn; g = gn;
    if (done) break;
  }
  return x;
}

// ───────────────────────── Analysis ToolPak

export const TOOLPAK = ['anova1', 'anova2rep', 'anova2', 'correlation', 'covariance', 'descriptive', 'smoothing', 'ftest', 'fourier', 'histogram', 'movingAverage', 'random', 'rank', 'regression', 'sampling', 'ttestPaired', 'ttestEqual', 'ttestUnequal', 'ztest'];
/** English labels of the tables the tools write (the window passes its own language's). */
export const TOOLPAK_LABELS = {
  mean: 'Mean', stdErr: 'Standard Error', median: 'Median', mode: 'Mode', stdev: 'Standard Deviation', variance: 'Sample Variance', kurtosis: 'Kurtosis', skewness: 'Skewness', range: 'Range',
  min: 'Minimum', max: 'Maximum', sum: 'Sum', count: 'Count', confidence: 'Confidence Level(95.0%)', groups: 'Groups', average: 'Average', source: 'Source of Variation', ss: 'SS', df: 'df', ms: 'MS', f: 'F',
  pValue: 'P-value', fCrit: 'F crit', between: 'Between Groups', within: 'Within Groups', total: 'Total', rows: 'Rows', columns: 'Columns', error: 'Error', sample: 'Sample', interaction: 'Interaction',
  summary: 'SUMMARY', anova: 'ANOVA', observations: 'Observations', fStat: 'F', pOne: 'P(F<=f) one-tail', fCritOne: 'F Critical one-tail', pearson: 'Pearson Correlation', hypo: 'Hypothesized Mean Difference',
  tStat: 't Stat', tpOne: 'P(T<=t) one-tail', tCritOne: 't Critical one-tail', tpTwo: 'P(T<=t) two-tail', tCritTwo: 't Critical two-tail', pooled: 'Pooled Variance', knownVar: 'Known Variance', zStat: 'z',
  zpOne: 'P(Z<=z) one-tail', zCritOne: 'z Critical one-tail', zpTwo: 'P(Z<=z) two-tail', zCritTwo: 'z Critical two-tail', bin: 'Bin', frequency: 'Frequency', cumulative: 'Cumulative %', more: 'More',
  regStats: 'Regression Statistics', multipleR: 'Multiple R', rSquare: 'R Square', adjR: 'Adjusted R Square', regression: 'Regression', residual: 'Residual', coefficients: 'Coefficients', tStatC: 't Stat',
  lower: 'Lower 95%', upper: 'Upper 95%', intercept: 'Intercept', significanceF: 'Significance F', point: 'Point', rank: 'Rank', percent: 'Percent', predicted: 'Predicted', residuals: 'Residuals', column: 'Column',
  forecast: 'Forecast', stdErrors: 'Standard Errors', variable: 'Variable', output: 'Output',
};

/** Columns (or rows) of a box as number lists; `labels`: the first cell of each is its name. */
function groupsOf(cells, box, { byRows = false, labels = false } = {}) {
  const out = [];
  const outer = byRows ? [box.r0, box.r1] : [box.c0, box.c1];
  for (let k = outer[0]; k <= outer[1]; k++) {
    const vals = []; let name = null;
    const inner = byRows ? [box.c0, box.c1] : [box.r0, box.r1];
    for (let j = inner[0]; j <= inner[1]; j++) {
      const v = byRows ? cells[k]?.[j] : cells[j]?.[k];
      if (labels && j === inner[0]) { name = cellText(v ?? null); continue; }
      const x = numOf(v);
      if (x != null && !empty(v)) vals.push(x);
    }
    out.push({ name: name || `${byRows ? 'Row' : 'Column'} ${k - outer[0] + 1}`, xs: vals });
  }
  return out;
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => sum(xs) / xs.length;
const sampleVar = (xs) => { const m = mean(xs); return sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1); };

/**
 * Runs one ToolPak tool on the input box. Options per tool (see the window); `L` the labels. Returns
 * { rows: [[…]] } — a table to write at the output (a new sheet, or a cell) — or { error }.
 */
export function runTool(tool, cells, box, opt = {}, L = TOOLPAK_LABELS) {
  const alpha = opt.alpha ?? 0.05;
  const g = () => groupsOf(cells, box, { byRows: opt.byRows, labels: opt.labels });
  switch (tool) {
    case 'descriptive': {
      const groups = g();
      const rows = [];
      const head = [];
      for (const grp of groups) head.push(grp.name, '');
      rows.push(head);
      const stat = (xs) => {
        const n = xs.length; const m = mean(xs); const v = n > 1 ? sampleVar(xs) : NaN; const sd = Math.sqrt(v);
        const sorted = [...xs].sort((a, b) => a - b);
        const med = n % 2 ? sorted[n >> 1] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
        const counts = new Map(); xs.forEach((x) => counts.set(x, (counts.get(x) ?? 0) + 1));
        const top = [...counts].sort((a, b) => b[1] - a[1])[0];
        return [
          [L.mean, m], [L.stdErr, sd / Math.sqrt(n)], [L.median, med], [L.mode, top && top[1] > 1 ? top[0] : '#N/A'], [L.stdev, sd], [L.variance, v],
          [L.kurtosis, fx('KURT', ...xs)], [L.skewness, fx('SKEW', ...xs)], [L.range, sorted[n - 1] - sorted[0]], [L.min, sorted[0]], [L.max, sorted[n - 1]], [L.sum, sum(xs)], [L.count, n],
          ...(opt.confidence !== false ? [[L.confidence, fx('T.INV.2T', alpha, n - 1) * (sd / Math.sqrt(n))]] : []),
        ];
      };
      const per = groups.map((grp) => (grp.xs.length ? stat(grp.xs) : []));
      const len = Math.max(...per.map((p) => p.length));
      for (let i = 0; i < len; i++) rows.push(per.flatMap((p) => (p[i] ? [p[i][0], round(p[i][1])] : ['', ''])));
      return { rows };
    }
    case 'anova1': {
      const groups = g().filter((x) => x.xs.length);
      if (groups.length < 2) return { error: 'needTwo' };
      const all = groups.flatMap((x) => x.xs);
      const gm = mean(all);
      const ssb = sum(groups.map((x) => x.xs.length * (mean(x.xs) - gm) ** 2));
      const ssw = sum(groups.map((x) => sum(x.xs.map((v) => (v - mean(x.xs)) ** 2))));
      const dfb = groups.length - 1; const dfw = all.length - groups.length;
      const F = ssb / dfb / (ssw / dfw);
      return { rows: [
        [`Anova: Single Factor`], [], [L.summary], [L.groups, L.count, L.sum, L.average, L.variance],
        ...groups.map((x) => [x.name, x.xs.length, round(sum(x.xs)), round(mean(x.xs)), round(x.xs.length > 1 ? sampleVar(x.xs) : 0)]),
        [], [], [L.anova], [L.source, L.ss, L.df, L.ms, L.f, L.pValue, L.fCrit],
        [L.between, round(ssb), dfb, round(ssb / dfb), round(F), round(fx('F.DIST.RT', F, dfb, dfw)), round(fx('F.INV.RT', alpha, dfb, dfw))],
        [L.within, round(ssw), dfw, round(ssw / dfw)], [], [L.total, round(ssb + ssw), all.length - 1],
      ] };
    }
    case 'anova2': {
      // Two factors without replication: rows × columns, one value each (labels: first row and column).
      const r0 = box.r0 + (opt.labels ? 1 : 0); const c0 = box.c0 + (opt.labels ? 1 : 0);
      const R = box.r1 - r0 + 1; const C = box.c1 - c0 + 1;
      if (R < 2 || C < 2) return { error: 'needTwo' };
      const X = []; for (let r = r0; r <= box.r1; r++) { const row = []; for (let c = c0; c <= box.c1; c++) row.push(numOf(cells[r]?.[c]) ?? 0); X.push(row); }
      const gm = mean(X.flat());
      const rowM = X.map(mean); const colM = X[0].map((_, j) => mean(X.map((row) => row[j])));
      const ssr = C * sum(rowM.map((m) => (m - gm) ** 2)); const ssc = R * sum(colM.map((m) => (m - gm) ** 2));
      const sst = sum(X.flat().map((v) => (v - gm) ** 2)); const sse = sst - ssr - ssc;
      const dfr = R - 1; const dfc = C - 1; const dfe = dfr * dfc;
      const line = (name, ss, df) => { const ms = ss / df; const F = ms / (sse / dfe); return [name, round(ss), df, round(ms), round(F), round(fx('F.DIST.RT', F, df, dfe)), round(fx('F.INV.RT', alpha, df, dfe))]; };
      const rn = (i) => (opt.labels ? cellText(cells[r0 + i]?.[box.c0] ?? null) : `${L.rows} ${i + 1}`);
      const cn = (j) => (opt.labels ? cellText(cells[box.r0]?.[c0 + j] ?? null) : `${L.column} ${j + 1}`);
      return { rows: [
        ['Anova: Two-Factor Without Replication'], [], [L.summary, L.count, L.sum, L.average, L.variance],
        ...X.map((row, i) => [rn(i), C, round(sum(row)), round(mean(row)), round(sampleVar(row))]), [],
        ...X[0].map((_, j) => { const col = X.map((row) => row[j]); return [cn(j), R, round(sum(col)), round(mean(col)), round(sampleVar(col))]; }),
        [], [], [L.anova], [L.source, L.ss, L.df, L.ms, L.f, L.pValue, L.fCrit], line(L.rows, ssr, dfr), line(L.columns, ssc, dfc), [L.error, round(sse), dfe, round(sse / dfe)], [], [L.total, round(sst), R * C - 1],
      ] };
    }
    case 'anova2rep': {
      // Two factors with replication: `rowsPerSample` rows per level of factor A; columns are factor B.
      const k = Math.max(2, Math.trunc(opt.rowsPerSample ?? 2));
      const r0 = box.r0 + 1; const c0 = box.c0 + 1;
      const C = box.c1 - c0 + 1; const R = Math.floor((box.r1 - r0 + 1) / k);
      if (R < 2 || C < 2) return { error: 'needTwo' };
      const cellAt = (a, b, i) => numOf(cells[r0 + a * k + i]?.[c0 + b]) ?? 0;
      const all = []; for (let a = 0; a < R; a++) for (let b = 0; b < C; b++) for (let i = 0; i < k; i++) all.push(cellAt(a, b, i));
      const gm = mean(all);
      const mA = Array.from({ length: R }, (_, a) => mean(Array.from({ length: C * k }, (_, q) => cellAt(a, Math.floor(q / k), q % k))));
      const mB = Array.from({ length: C }, (_, b) => mean(Array.from({ length: R * k }, (_, q) => cellAt(Math.floor(q / k), b, q % k))));
      const mAB = (a, b) => mean(Array.from({ length: k }, (_, i) => cellAt(a, b, i)));
      const ssA = C * k * sum(mA.map((m) => (m - gm) ** 2)); const ssB = R * k * sum(mB.map((m) => (m - gm) ** 2));
      let ssW = 0; let ssAB = 0;
      for (let a = 0; a < R; a++) for (let b = 0; b < C; b++) { const m = mAB(a, b); ssAB += k * (m - mA[a] - mB[b] + gm) ** 2; for (let i = 0; i < k; i++) ssW += (cellAt(a, b, i) - m) ** 2; }
      const dfA = R - 1; const dfB = C - 1; const dfAB = dfA * dfB; const dfW = R * C * (k - 1);
      const line = (name, ss, df) => { const ms = ss / df; const F = ms / (ssW / dfW); return [name, round(ss), df, round(ms), round(F), round(fx('F.DIST.RT', F, df, dfW)), round(fx('F.INV.RT', alpha, df, dfW))]; };
      return { rows: [['Anova: Two-Factor With Replication'], [], [L.anova], [L.source, L.ss, L.df, L.ms, L.f, L.pValue, L.fCrit],
        line(L.sample, ssA, dfA), line(L.columns, ssB, dfB), line(L.interaction, ssAB, dfAB), [L.within, round(ssW), dfW, round(ssW / dfW)], [], [L.total, round(ssA + ssB + ssAB + ssW), all.length - 1]] };
    }
    case 'correlation': case 'covariance': {
      const groups = g();
      const n = Math.min(...groups.map((x) => x.xs.length));
      const pair = (a, b) => { const ma = mean(a.slice(0, n)); const mb = mean(b.slice(0, n)); let s = 0; for (let i = 0; i < n; i++) s += (a[i] - ma) * (b[i] - mb); return s / n; };
      const rows = [['', ...groups.map((x) => x.name)]];
      groups.forEach((x, i) => rows.push([x.name, ...groups.map((y, j) => (j > i ? '' : round(tool === 'covariance' ? pair(x.xs, y.xs) : pair(x.xs, y.xs) / Math.sqrt(pair(x.xs, x.xs) * pair(y.xs, y.xs)))))]));
      return { rows };
    }
    case 'ftest': case 'ttestPaired': case 'ttestEqual': case 'ttestUnequal': case 'ztest': {
      const [a, b] = twoRanges(cells, opt.box1 ?? box, opt.box2, opt.labels);
      if (!a || !b || a.xs.length < 2 || b.xs.length < 2) return { error: 'needTwo' };
      const n1 = a.xs.length; const n2 = b.xs.length; const m1 = mean(a.xs); const m2 = mean(b.xs); const v1 = sampleVar(a.xs); const v2 = sampleVar(b.xs);
      const head = ['', a.name, b.name];
      if (tool === 'ftest') {
        const F = v1 / v2; const df1 = n1 - 1; const df2 = n2 - 1;
        const p = F > 1 ? fx('F.DIST.RT', F, df1, df2) : fx('F.DIST', F, df1, df2, true);
        const crit = F > 1 ? fx('F.INV.RT', alpha, df1, df2) : fx('F.INV', alpha, df1, df2);
        return { rows: [['F-Test Two-Sample for Variances'], [], head, [L.mean, round(m1), round(m2)], [L.variance, round(v1), round(v2)], [L.observations, n1, n2], [L.df, df1, df2], [L.fStat, round(F)], [L.pOne, round(p)], [L.fCritOne, round(crit)]] };
      }
      const hypo = opt.hypo ?? 0;
      if (tool === 'ztest') {
        const k1 = opt.var1 ?? v1; const k2 = opt.var2 ?? v2;
        const z = (m1 - m2 - hypo) / Math.sqrt(k1 / n1 + k2 / n2);
        const p1 = 1 - fx('NORM.S.DIST', Math.abs(z), true);
        return { rows: [['z-Test: Two Sample for Means'], [], head, [L.mean, round(m1), round(m2)], [L.knownVar, k1, k2], [L.observations, n1, n2], [L.hypo, hypo], [L.zStat, round(z)], [L.zpOne, round(p1)], [L.zCritOne, round(fx('NORM.S.INV', 1 - alpha))], [L.zpTwo, round(2 * p1)], [L.zCritTwo, round(fx('NORM.S.INV', 1 - alpha / 2))]] };
      }
      let t; let df; const extra = [];
      if (tool === 'ttestPaired') {
        if (n1 !== n2) return { error: 'sameSize' };
        const d = a.xs.map((x, i) => x - b.xs[i]);
        t = (mean(d) - hypo) / Math.sqrt(sampleVar(d) / n1); df = n1 - 1;
        const r = fx('PEARSON', `{${a.xs.join(',')}}`, `{${b.xs.join(',')}}`);
        extra.push([L.pearson, round(r)]);
      } else if (tool === 'ttestEqual') {
        const sp = ((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2);
        t = (m1 - m2 - hypo) / Math.sqrt(sp * (1 / n1 + 1 / n2)); df = n1 + n2 - 2;
        extra.push([L.pooled, round(sp)]);
      } else {
        const q1 = v1 / n1; const q2 = v2 / n2;
        t = (m1 - m2 - hypo) / Math.sqrt(q1 + q2);
        df = Math.round((q1 + q2) ** 2 / (q1 ** 2 / (n1 - 1) + q2 ** 2 / (n2 - 1)));
      }
      const p1 = fx('T.DIST.RT', Math.abs(t), df);
      const title = { ttestPaired: 't-Test: Paired Two Sample for Means', ttestEqual: 't-Test: Two-Sample Assuming Equal Variances', ttestUnequal: 't-Test: Two-Sample Assuming Unequal Variances' }[tool];
      return { rows: [[title], [], head, [L.mean, round(m1), round(m2)], [L.variance, round(v1), round(v2)], [L.observations, n1, n2], ...extra, [L.hypo, hypo], [L.df, df], [L.tStat, round(t)],
        [L.tpOne, round(p1)], [L.tCritOne, round(fx('T.INV', 1 - alpha, df))], [L.tpTwo, round(2 * p1)], [L.tCritTwo, round(fx('T.INV.2T', alpha, df))]] };
    }
    case 'histogram': {
      const xs = g().flatMap((x) => x.xs);
      if (!xs.length) return { error: 'noData' };
      // The bin range: a list of numbers, or a box of cells holding them (its label cell skipped with Labels).
      const binList = opt.bins && !Array.isArray(opt.bins) && 'r0' in opt.bins ? groupsOf(cells, opt.bins, { labels: opt.labels }).flatMap((x) => x.xs) : opt.bins;
      let bins = binList?.length ? [...binList].sort((p, q) => p - q) : null;
      if (!bins) {
        const lo = Math.min(...xs); const hi = Math.max(...xs); const k = Math.max(1, Math.ceil(Math.sqrt(xs.length)));
        bins = Array.from({ length: k }, (_, i) => round(lo + ((hi - lo) * (i + 1)) / k, 6));
      }
      const counts = bins.map((b, i) => xs.filter((x) => x <= b && (i === 0 || x > bins[i - 1])).length);
      const more = xs.filter((x) => x > bins[bins.length - 1]).length;
      let list = [...bins.map((b, i) => [b, counts[i]]), [L.more, more]];
      if (opt.pareto) list = [...list].sort((p, q) => q[1] - p[1]);
      let acc = 0;
      const rows = [[L.bin, L.frequency, ...(opt.cumulative ? [L.cumulative] : [])], ...list.map(([b, n]) => { acc += n; return [b, n, ...(opt.cumulative ? [round(acc / xs.length, 6)] : [])]; })];
      return { rows, chart: opt.chart ? 'column' : null };
    }
    case 'movingAverage': {
      const xs = g()[0]?.xs ?? [];
      const k = Math.max(2, Math.trunc(opt.interval ?? 3));
      const rows = [[L.forecast, ...(opt.stdErrors ? [L.stdErrors] : [])]];
      xs.forEach((_, i) => {
        if (i < k - 1) { rows.push(['#N/A', ...(opt.stdErrors ? ['#N/A'] : [])]); return; }
        const w = xs.slice(i - k + 1, i + 1); const m = mean(w);
        let se = '#N/A';
        if (opt.stdErrors && i >= 2 * k - 2) { let s = 0; for (let j = i - k + 1; j <= i; j++) { const mj = mean(xs.slice(j - k + 1, j + 1)); s += (xs[j] - mj) ** 2; } se = round(Math.sqrt(s / k)); }
        rows.push([round(m), ...(opt.stdErrors ? [se] : [])]);
      });
      return { rows };
    }
    case 'smoothing': {
      const xs = g()[0]?.xs ?? [];
      const damping = opt.damping ?? 0.3; const a = 1 - damping;
      const rows = [[L.forecast]]; let f = null;
      xs.forEach((x, i) => { if (i === 0) { rows.push(['#N/A']); f = x; return; } rows.push([round(f)]); f = a * x + (1 - a) * f; });
      return { rows };
    }
    case 'fourier': {
      const vals = [];
      for (let r = box.r0 + (opt.labels ? 1 : 0); r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) vals.push(cells[r]?.[c]);
      const zs = vals.filter((v) => !empty(v)).map((v) => { const re = evaluate(`=IMREAL("${String(v).replace(/"/g, '')}")`, { get: () => null }); const im = evaluate(`=IMAGINARY("${String(v).replace(/"/g, '')}")`, { get: () => null }); return [Number(re) || 0, Number(im) || 0]; });
      const n = zs.length;
      if (n < 2 || (n & (n - 1)) !== 0 || n > 4096) return { error: 'powerOfTwo' };
      const out = fourier(zs, opt.inverse);
      const text = ([re, im]) => evaluate(`=COMPLEX(${round(re, 12)},${round(im, 12)})`, { get: () => null });
      return { rows: [[L.output], ...out.map((z) => [text(z)])] };
    }
    case 'random': {
      const rnd = mulberry(Math.trunc(opt.seed ?? Date.now()));
      const vars = Math.max(1, Math.trunc(opt.variables ?? 1)); const count = Math.max(1, Math.trunc(opt.count ?? 10));
      const p = opt.params ?? {};
      const normal = () => { let u = 0; let v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
      const draw = () => {
        switch (opt.dist) {
          case 'normal': return (p.mean ?? 0) + (p.sd ?? 1) * normal();
          case 'bernoulli': return rnd() < (p.p ?? 0.5) ? 1 : 0;
          case 'binomial': { let k = 0; for (let i = 0; i < (p.n ?? 10); i++) if (rnd() < (p.p ?? 0.5)) k++; return k; }
          case 'poisson': { const L0 = Math.exp(-(p.lambda ?? 1)); let k = 0; let q = 1; do { k++; q *= rnd(); } while (q > L0); return k - 1; }
          default: return (p.from ?? 0) + rnd() * ((p.to ?? 1) - (p.from ?? 0));
        }
      };
      const rows = [];
      if (opt.dist === 'patterned') {
        const from = p.from ?? 1; const to = p.to ?? 10; const step = p.step ?? 1; const rep = Math.max(1, p.repeat ?? 1); const seqRep = Math.max(1, p.repeatSeq ?? 1);
        const seq = []; for (let x = from; x <= to + 1e-9; x += step) for (let i = 0; i < rep; i++) seq.push(round(x));
        for (let i = 0; i < seqRep; i++) seq.forEach((x) => rows.push(Array(vars).fill(x)));
        return { rows };
      }
      if (opt.dist === 'discrete') {
        const vals = opt.values ?? []; const probs = vals.map((x) => x[1]); const tot = sum(probs);
        const pick = () => { let u = rnd() * tot; for (const [v, pr] of vals) { u -= pr; if (u <= 0) return v; } return vals[vals.length - 1]?.[0] ?? 0; };
        for (let i = 0; i < count; i++) rows.push(Array.from({ length: vars }, pick));
        return { rows };
      }
      for (let i = 0; i < count; i++) rows.push(Array.from({ length: vars }, () => round(draw(), 9)));
      return { rows };
    }
    case 'rank': {
      return { rows: g().flatMap((grp, gi) => {
        const list = grp.xs.map((x, i) => ({ point: i + 1, x }));
        const sorted = [...list].sort((p, q) => q.x - p.x);
        const n = list.length;
        const out = [[L.point, grp.name, L.rank, L.percent]];
        sorted.forEach((it) => {
          const rank = sorted.findIndex((q) => q.x === it.x) + 1;
          const below = list.filter((q) => q.x < it.x).length;
          out.push([it.point, it.x, rank, n > 1 ? round(below / (n - 1), 6) : 1]);
        });
        return gi ? [[], ...out] : out;
      }) };
    }
    case 'regression': {
      const yb = opt.y ?? box; const xb = opt.x;
      if (!xb) return { error: 'needX' };
      const lab = opt.labels ? 1 : 0;
      const Y = []; for (let r = yb.r0 + lab; r <= yb.r1; r++) Y.push(numOf(cells[r]?.[yb.c0]));
      const X = []; for (let r = xb.r0 + lab; r <= xb.r1; r++) { const row = []; for (let c = xb.c0; c <= xb.c1; c++) row.push(numOf(cells[r]?.[c])); X.push(row); }
      if (Y.length !== X.length || Y.some((v) => v == null) || X.flat().some((v) => v == null)) return { error: 'badData' };
      const n = Y.length; const k = X[0].length; const zero = Boolean(opt.zero);
      const D = X.map((row) => (zero ? row : [1, ...row]));
      const p = D[0].length;
      if (n <= p) return { error: 'tooFew' };
      const XtX = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => sum(D.map((row) => row[i] * row[j]))));
      const inv = invert(XtX);
      if (!inv) return { error: 'singular' };
      const XtY = Array.from({ length: p }, (_, i) => sum(D.map((row, q) => row[i] * Y[q])));
      const beta = inv.map((row) => sum(row.map((v, j) => v * XtY[j])));
      const fit = D.map((row) => sum(row.map((v, j) => v * beta[j])));
      const res = Y.map((y, i) => y - fit[i]);
      const my = mean(Y);
      const sse = sum(res.map((e) => e * e)); const sst = zero ? sum(Y.map((y) => y * y)) : sum(Y.map((y) => (y - my) ** 2)); const ssr = sst - sse;
      const dfr = zero ? k : k; const dfe = n - p; const mse = sse / dfe;
      const F = ssr / dfr / mse; const r2 = ssr / sst;
      const se = inv.map((row, i) => Math.sqrt(row[i] * mse));
      const tcrit = fx('T.INV.2T', 1 - (opt.confidence ?? 0.95), dfe);
      const xNames = X[0].map((_, j) => (opt.labels ? cellText(cells[xb.r0]?.[xb.c0 + j] ?? null) : `X Variable ${j + 1}`));
      const names = zero ? xNames : [L.intercept, ...xNames];
      const rows = [['SUMMARY OUTPUT'], [], [L.regStats], [L.multipleR, round(Math.sqrt(r2))], [L.rSquare, round(r2)], [L.adjR, round(1 - ((1 - r2) * (n - (zero ? 0 : 1))) / dfe)], [L.stdErr, round(Math.sqrt(mse))], [L.observations, n], [],
        [L.anova], ['', L.df, L.ss, L.ms, L.f, L.significanceF], [L.regression, dfr, round(ssr), round(ssr / dfr), round(F), round(fx('F.DIST.RT', F, dfr, dfe))], [L.residual, dfe, round(sse), round(mse)], [L.total, dfr + dfe, round(sst)], [],
        ['', L.coefficients, L.stdErr, L.tStatC, L.pValue, L.lower, L.upper],
        ...beta.map((b, i) => { const tt = b / se[i]; return [names[i], round(b), round(se[i]), round(tt), round(fx('T.DIST.2T', Math.abs(tt), dfe)), round(b - tcrit * se[i]), round(b + tcrit * se[i])]; })];
      if (opt.residuals) { rows.push([], [], ['RESIDUAL OUTPUT'], [], [L.observations, `${L.predicted} Y`, L.residuals]); fit.forEach((f, i) => rows.push([i + 1, round(f), round(res[i])])); }
      return { rows };
    }
    case 'sampling': {
      const xs = g().flatMap((x) => x.xs);
      if (!xs.length) return { error: 'noData' };
      if (opt.mode === 'periodic') { const k = Math.max(1, Math.trunc(opt.period ?? 2)); const out = []; for (let i = k - 1; i < xs.length; i += k) out.push([xs[i]]); return { rows: out }; }
      const rnd = mulberry(Math.trunc(opt.seed ?? Date.now()));
      return { rows: Array.from({ length: Math.max(1, Math.trunc(opt.count ?? 5)) }, () => [xs[Math.floor(rnd() * xs.length)]]) };
    }
    default: return { error: 'unknown' };
  }
}
function twoRanges(cells, a, b, labels) {
  if (!a || !b) return [];
  return [groupsOf(cells, a, { labels })[0], groupsOf(cells, b, { labels })[0]];
}
function invert(M) {
  const n = M.length;
  const A = M.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]];
    const d = A[i][i]; for (let j = 0; j < 2 * n; j++) A[i][j] /= d;
    for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i]; for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[i][j]; }
  }
  return A.map((row) => row.slice(n));
}
/** Radix-2 FFT of [re, im] pairs (inverse divides by n). */
function fft(zs, inverse = false) {
  const n = zs.length;
  if (n === 1) return [zs[0]];
  const even = fft(zs.filter((_, i) => i % 2 === 0), inverse);
  const odd = fft(zs.filter((_, i) => i % 2 === 1), inverse);
  const out = Array(n);
  for (let k = 0; k < n / 2; k++) {
    const a = ((inverse ? 2 : -2) * Math.PI * k) / n;
    const w = [Math.cos(a), Math.sin(a)];
    const t = [w[0] * odd[k][0] - w[1] * odd[k][1], w[0] * odd[k][1] + w[1] * odd[k][0]];
    out[k] = [even[k][0] + t[0], even[k][1] + t[1]];
    out[k + n / 2] = [even[k][0] - t[0], even[k][1] - t[1]];
  }
  return out;
}
/** Inverse FFT result scaled by 1/n (the ToolPak's "Inverse"). */
export function fourier(zs, inverse = false) { const out = fft(zs, inverse); return inverse ? out.map(([re, im]) => [re / zs.length, im / zs.length]) : out; }

// ───────────────────────── Forecast Sheet

/**
 * Data › Forecast Sheet: a new table of the timeline and values, then `periods` forecast rows with FORECAST.ETS
 * formulas and the lower / upper confidence bounds. Returns { names, rows, formulas } for a new sheet.
 */
export function forecastSheet(cells, box, { periods = 12, confidence = 0.95, seasonality = 1, names = {} } = {}) {
  const has = cellText(cells[box.r0]?.[box.c0] ?? null) !== '' && numOf(cells[box.r0]?.[box.c0 + 1]) == null;
  const r0 = has ? box.r0 + 1 : box.r0;
  const pts = [];
  for (let r = r0; r <= box.r1; r++) { const t = numOf(cells[r]?.[box.c0]); const y = numOf(cells[r]?.[box.c0 + 1]); if (t != null) pts.push([t, y]); }
  if (pts.length < 3) return { error: 'tooFew' };
  pts.sort((a, b) => a[0] - b[0]);
  const step = pts[1][0] - pts[0][0];
  const n = pts.length;
  const head = [names.timeline ?? (has ? cellText(cells[box.r0]?.[box.c0] ?? null) : 'Timeline'), names.values ?? (has ? cellText(cells[box.r0]?.[box.c0 + 1] ?? null) : 'Values'), names.forecast ?? 'Forecast', names.lower ?? 'Lower Confidence Bound', names.upper ?? 'Upper Confidence Bound'];
  const rows = pts.map(([t, y]) => [t, y, null, null, null]);
  const formulas = {};
  const last = n + 1; // sheet row of the last value (row 1 = first data row)
  const vals = `$B$2:$B$${last}`; const tl = `$A$2:$A$${last}`;
  // The last actual point starts the forecast line (so it joins the values).
  rows[n - 1][2] = pts[n - 1][1];
  for (let i = 1; i <= periods; i++) {
    const r = n + i; // model row index (row 0 = names)
    rows.push([round(pts[n - 1][0] + step * i, 10), null, null, null, null]);
    formulas[cellKey(r, 2)] = `=FORECAST.ETS(A${r + 1},${vals},${tl},${seasonality})`;
    formulas[cellKey(r, 3)] = `=C${r + 1}-FORECAST.ETS.CONFINT(A${r + 1},${vals},${tl},${confidence},${seasonality})`;
    formulas[cellKey(r, 4)] = `=C${r + 1}+FORECAST.ETS.CONFINT(A${r + 1},${vals},${tl},${confidence},${seasonality})`;
  }
  return { names: head, rows, formulas };
}

// ───────────────────────── slicers and timelines

/** The distinct values of a column of the box (the buttons of a slicer). */
export function slicerItems(cells, box, col) {
  const seen = new Map();
  for (let r = box.r0 + 1; r <= box.r1; r++) { const v = cells[r]?.[col]; const k = cellText(v ?? null); if (!seen.has(k)) seen.set(k, v); }
  return [...seen.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
/** Adds a slicer (or a timeline) for a column of a table box; returns { sheet, id }. */
export function addSlicer(sheet, { kind = 'slicer', col, box, x = 40, y = 40, name = '' }) {
  const s = cloneSheet(sheet) ?? emptySheet();
  s.slicers = [...(s.slicers ?? [])];
  const id = `sl${Date.now().toString(36)}${s.slicers.length}`;
  s.slicers.push({ id, kind, col, box: { ...box }, x, y, w: kind === 'timeline' ? 360 : 180, h: kind === 'timeline' ? 110 : 220, selected: null, name, ...(kind === 'timeline' ? { level: 'month', from: null, to: null } : {}) });
  return { sheet: s, id };
}
export function updateSlicer(sheet, id, patch) {
  const s = cloneSheet(sheet) ?? emptySheet();
  s.slicers = (s.slicers ?? []).map((x) => (x.id === id ? { ...x, ...patch } : x));
  return s;
}
export function removeSlicer(sheet, id) {
  const s = cloneSheet(sheet) ?? emptySheet();
  s.slicers = (s.slicers ?? []).filter((x) => x.id !== id);
  if (!s.slicers.length) delete s.slicers;
  return s;
}
/** Serial day of a cell value (a date serial number or date text), or null. */
function dayOf(v) {
  if (typeof v === 'number') return v;
  const d = evaluate(`=DATEVALUE("${String(v ?? '').replace(/"/g, '')}")`, { get: () => null });
  return typeof d === 'number' ? d : null;
}
/** Rows the slicers and timelines hide (rows of their boxes whose value is not chosen). */
export function slicerHiddenRows(cells, sheet) {
  const hidden = new Set();
  for (const sl of sheet?.slicers ?? []) {
    for (let r = sl.box.r0 + 1; r <= sl.box.r1; r++) {
      const v = cells[r]?.[sl.col];
      if (sl.kind === 'timeline') {
        if (sl.from == null && sl.to == null) continue;
        const d = dayOf(v);
        if (d == null || (sl.from != null && d < sl.from) || (sl.to != null && d > sl.to)) hidden.add(r);
      } else if (sl.selected && !sl.selected.includes(cellText(v ?? null))) hidden.add(r);
    }
  }
  return hidden;
}
/** The periods of a timeline (months, quarters, years or days) over its column's dates: [{ from, to, label }]. */
export function timelinePeriods(cells, sl) {
  const days = [];
  for (let r = sl.box.r0 + 1; r <= sl.box.r1; r++) { const d = dayOf(cells[r]?.[sl.col]); if (d != null) days.push(Math.floor(d)); }
  if (!days.length) return [];
  const toDate = (s) => new Date(Math.round((s - 25569) * 86400000));
  const ser = (y, m, d) => Date.UTC(y, m, d) / 86400000 + 25569;
  const lo = toDate(Math.min(...days)); const hi = toDate(Math.max(...days));
  const out = [];
  const level = sl.level ?? 'month';
  if (level === 'day') { for (let s = Math.min(...days); s <= Math.max(...days) && out.length < 400; s++) { const d = toDate(s); out.push({ from: s, to: s, label: `${d.getUTCMonth() + 1}/${d.getUTCDate()}` }); } return out; }
  if (level === 'year') { for (let y = lo.getUTCFullYear(); y <= hi.getUTCFullYear(); y++) out.push({ from: ser(y, 0, 1), to: ser(y + 1, 0, 1) - 1, label: String(y) }); return out; }
  const stepM = level === 'quarter' ? 3 : 1;
  let y = lo.getUTCFullYear(); let m = level === 'quarter' ? Math.floor(lo.getUTCMonth() / 3) * 3 : lo.getUTCMonth();
  while (y < hi.getUTCFullYear() || (y === hi.getUTCFullYear() && m <= hi.getUTCMonth()) ) {
    const from = ser(y, m, 1); const to = ser(y, m + stepM, 1) - 1;
    out.push({ from, to, label: level === 'quarter' ? `${y} Q${m / 3 + 1}` : `${y}-${String(m + 1).padStart(2, '0')}` });
    m += stepM; if (m >= 12) { m -= 12; y++; }
    if (out.length > 600) break;
  }
  return out;
}

// ───────────────────────── small helpers for the window

/** A range text (A1:B9) as a box, or null. */
export const boxOf = (text) => { const b = parseRange(String(text ?? '').replace(/\$/g, '').trim()); return b && Number.isFinite(b.r1) && Number.isFinite(b.c1) ? { r0: b.r0, c0: b.c0, r1: b.r1, c1: b.c1 } : null; };
export const addressText = (r, c) => addressOf(r, c);
export { rangeAddress };
