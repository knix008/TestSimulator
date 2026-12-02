// package charts: the layout math behind the charts (pure functions, unit tested): stacking,
// histogram bins, box & whisker statistics, waterfall running totals, Pareto, trendline
// regression and error-bar amounts.

const finite = (v) => v != null && v !== '' && Number.isFinite(+v);

/**
 * Stack series values per category. grouping: 'stacked' | 'percent'.
 * values: number[][] (series × category, null = gap) → [{ a, b }] per series/category (from a to b),
 * plus per-category totals. Negative values stack downward separately (Excel).
 */
export function stackValues(values, grouping = 'stacked') {
  const nC = Math.max(0, ...values.map((v) => v.length));
  const pos = new Array(nC).fill(0), neg = new Array(nC).fill(0);
  const totPos = new Array(nC).fill(0), totNeg = new Array(nC).fill(0);
  for (const s of values) for (let i = 0; i < nC; i++) { const v = s[i]; if (finite(v)) { if (+v >= 0) totPos[i] += +v; else totNeg[i] += -v; } }
  const out = values.map((s) => {
    const row = [];
    for (let i = 0; i < nC; i++) {
      const v = s[i];
      if (!finite(v)) { row.push(null); continue; }
      let x = +v;
      if (grouping === 'percent') { const t = totPos[i] + totNeg[i]; x = t ? (x / t) * 100 : 0; }
      if (x >= 0) { row.push({ a: pos[i], b: pos[i] + x, v: +v }); pos[i] += x; } else { row.push({ a: neg[i], b: neg[i] + x, v: +v }); neg[i] += x; }
    }
    return row;
  });
  return { rows: out, max: Math.max(0, ...pos), min: Math.min(0, ...neg), totals: totPos.map((p, i) => p - totNeg[i]) };
}

/** Area / line stacking (running sum, negatives included like Excel's stacked line). */
export function stackRunning(values, grouping = 'stacked') {
  const nC = Math.max(0, ...values.map((v) => v.length));
  const base = new Array(nC).fill(0);
  const tot = new Array(nC).fill(0);
  for (const s of values) for (let i = 0; i < nC; i++) if (finite(s[i])) tot[i] += Math.abs(+s[i]);
  let lo = 0, hi = 0;
  const rows = values.map((s) => {
    const r = [];
    for (let i = 0; i < nC; i++) {
      let x = finite(s[i]) ? +s[i] : 0;
      if (grouping === 'percent') x = tot[i] ? (x / tot[i]) * 100 : 0;
      r.push({ a: base[i], b: base[i] + x, v: finite(s[i]) ? +s[i] : null });
      base[i] += x;
      lo = Math.min(lo, base[i]); hi = Math.max(hi, base[i]);
    }
    return r;
  });
  return { rows, min: lo, max: hi };
}

// ── statistics ──
export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
export function stdev(a, sample = true) {
  if (a.length < (sample ? 2 : 1)) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - (sample ? 1 : 0)));
}

/** Quartile of sorted data. method 'inclusive' (QUARTILE.INC) | 'exclusive' (QUARTILE.EXC). */
export function quartile(sorted, q, method = 'exclusive') {
  const n = sorted.length;
  if (!n) return NaN;
  if (n === 1) return sorted[0];
  let h = method === 'inclusive' ? (n - 1) * q : (n + 1) * q - 1;
  h = Math.min(n - 1, Math.max(0, h));
  const lo = Math.floor(h), f = h - lo;
  return sorted[lo] + (lo + 1 < n ? (sorted[lo + 1] - sorted[lo]) * f : 0);
}

/** Box & whisker statistics (Excel): quartiles, whiskers within 1.5 × IQR, outliers, mean. */
export function boxStats(values, method = 'exclusive') {
  const a = values.filter(finite).map(Number).sort((x, y) => x - y);
  if (!a.length) return null;
  const q1 = quartile(a, 0.25, method), med = quartile(a, 0.5, method), q3 = quartile(a, 0.75, method);
  const iqr = q3 - q1;
  const lf = q1 - 1.5 * iqr, uf = q3 + 1.5 * iqr;
  const inside = a.filter((v) => v >= lf - 1e-12 && v <= uf + 1e-12);
  return {
    n: a.length, min: a[0], max: a[a.length - 1], q1, median: med, q3, mean: mean(a),
    lo: inside.length ? inside[0] : q1, hi: inside.length ? inside[inside.length - 1] : q3,
    outliers: a.filter((v) => v < lf - 1e-12 || v > uf + 1e-12), points: a,
  };
}

/**
 * Histogram bins (Excel): mode 'auto' (Scott's rule), 'width', 'count'; overflow / underflow
 * cut-offs (null = none). Bins are (a, b] except the first which is [a, b].
 * → [{ lo, hi, count, label, kind: 'under'|'bin'|'over' }]
 */
export function histogramBins(values, opt = {}) {
  const a = values.filter(finite).map(Number).sort((x, y) => x - y);
  if (!a.length) return [];
  const under = finite(opt.underflow) ? +opt.underflow : null, over = finite(opt.overflow) ? +opt.overflow : null;
  const inner = a.filter((v) => (under == null || v > under) && (over == null || v <= over));
  const lo = under != null ? under : a[0];
  const hiData = inner.length ? inner[inner.length - 1] : lo;
  const hi = over != null ? over : hiData;
  let width;
  if (opt.mode === 'width' && +opt.width > 0) width = +opt.width;
  else if (opt.mode === 'count' && +opt.count >= 1) width = (hi - lo) / Math.round(+opt.count) || 1;
  else {
    const sd = stdev(a, false);
    width = sd > 0 ? (3.5 * sd) / Math.cbrt(a.length) : 1;
  }
  if (!(width > 0)) width = 1;
  let n = Math.max(1, Math.ceil((hi - lo) / width - 1e-9));
  if (opt.mode === 'count' && +opt.count >= 1) n = Math.round(+opt.count);
  n = Math.min(n, 500);
  const fmt = opt.fmt || ((v) => String(+v.toPrecision(6)));
  const bins = [];
  if (under != null) bins.push({ lo: -Infinity, hi: under, count: a.filter((v) => v <= under).length, label: `≤${fmt(under)}`, kind: 'under' });
  for (let i = 0; i < n; i++) {
    const b0 = lo + i * width, b1 = i === n - 1 && over != null ? over : lo + (i + 1) * width;
    const first = i === 0 && under == null;
    const count = inner.filter((v) => (first ? v >= b0 - 1e-12 : v > b0 + 1e-12) && v <= b1 + 1e-12).length;
    bins.push({ lo: b0, hi: b1, count, label: `${first ? '[' : '('}${fmt(b0)}, ${fmt(b1)}]`, kind: 'bin' });
  }
  if (over != null) bins.push({ lo: over, hi: Infinity, count: a.filter((v) => v > over).length, label: `>${fmt(over)}`, kind: 'over' });
  return bins;
}

/** Pareto: (label, value) pairs sorted descending with the cumulative percentage. */
export function paretoOf(labels, values) {
  const m = new Map();
  labels.forEach((l, i) => { if (finite(values[i])) m.set(String(l), (m.get(String(l)) || 0) + +values[i]); });
  const rows = [...m.entries()].map(([label, value]) => ({ label, value })).sort((x, y) => y.value - x.value);
  const total = rows.reduce((s, r) => s + r.value, 0);
  let acc = 0;
  for (const r of rows) { acc += r.value; r.cum = total ? (acc / total) * 100 : 0; }
  return rows;
}

/**
 * Waterfall: running total; totals = indices that are "set as total" (bar from 0 to the value).
 * → [{ a, b, v, kind: 'inc'|'dec'|'total' }]
 */
export function waterfallSteps(values, totals = []) {
  const tset = new Set((totals || []).map(Number));
  let run = 0;
  return values.map((v, i) => {
    const x = finite(v) ? +v : 0;
    if (tset.has(i)) { run = x; return { a: 0, b: x, v: x, kind: 'total' }; }
    const a = run; run += x;
    return { a, b: run, v: x, kind: x >= 0 ? 'inc' : 'dec' };
  });
}

// ── trendlines ──

function solve(A, b) {   // Gaussian elimination with partial pivoting
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-300) return null;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** Polynomial least squares of the given order (optionally with a fixed intercept) → coefficients c0..cn. */
export function polyFit(xs, ys, order, intercept = null) {
  const fixed = intercept != null && Number.isFinite(+intercept);
  const k0 = fixed ? 1 : 0;
  const m = order + 1 - k0;
  const A = Array.from({ length: m }, () => new Array(m).fill(0)), b = new Array(m).fill(0);
  for (let i = 0; i < xs.length; i++) {
    const y = fixed ? ys[i] - +intercept : ys[i];
    for (let r = 0; r < m; r++) {
      b[r] += y * xs[i] ** (r + k0);
      for (let c = 0; c < m; c++) A[r][c] += xs[i] ** (r + k0 + c + k0);
    }
  }
  const s = solve(A, b);
  if (!s) return null;
  return fixed ? [+intercept, ...s] : s;
}

/**
 * Fit a trendline. type: 'linear'|'exp'|'log'|'poly'|'power'|'movingAvg'.
 * → { f(x), coef, r2, eq } or for movingAvg { points: [[x, y]] }; null when it cannot be fitted.
 */
export function fitTrend(xs0, ys0, t = {}) {
  const pts = [];
  for (let i = 0; i < xs0.length; i++) if (finite(xs0[i]) && finite(ys0[i])) pts.push([+xs0[i], +ys0[i]]);
  const type = t.type || 'linear';
  if (type === 'movingAvg') {
    const p = Math.max(2, Math.round(+t.period || 2));
    const out = [];
    for (let i = p - 1; i < pts.length; i++) { let s = 0; for (let k = 0; k < p; k++) s += pts[i - k][1]; out.push([pts[i][0], s / p]); }
    return { points: out, eq: '', r2: null };
  }
  let xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  if (pts.length < 2) return null;
  const icp = t.intercept != null && t.intercept !== '' && Number.isFinite(+t.intercept) ? +t.intercept : null;
  let f, coef, eq;
  const fx = (v) => fmtCoef(v);
  if (type === 'linear' || type === 'poly') {
    const order = type === 'poly' ? Math.min(6, Math.max(2, Math.round(+t.order || 2))) : 1;
    if (pts.length <= order) return null;
    coef = polyFit(xs, ys, order, icp);
    if (!coef) return null;
    f = (x) => coef.reduce((s, c, i) => s + c * x ** i, 0);
    eq = `y = ${polyEq(coef)}`;
  } else if (type === 'exp') {
    if (ys.some((y) => y <= 0)) return null;
    const ly = ys.map(Math.log);
    const c = polyFit(xs, ly, 1, icp != null && icp > 0 ? Math.log(icp) : null);
    if (!c) return null;
    const A = Math.exp(c[0]), B = c[1];
    coef = [A, B]; f = (x) => A * Math.exp(B * x); eq = `y = ${fx(A)}e^${fx(B)}x`;
    return withR2({ f, coef, eq }, xs, ys, (x) => Math.log(f(x)), ly);
  } else if (type === 'log') {
    if (xs.some((x) => x <= 0)) return null;
    const lx = xs.map(Math.log);
    const c = polyFit(lx, ys, 1);
    if (!c) return null;
    coef = c; f = (x) => (x > 0 ? c[0] + c[1] * Math.log(x) : NaN); eq = `y = ${fx(c[1])}ln(x) ${c[0] < 0 ? '-' : '+'} ${fx(Math.abs(c[0]))}`;
  } else if (type === 'power') {
    if (xs.some((x) => x <= 0) || ys.some((y) => y <= 0)) return null;
    const lx = xs.map(Math.log), ly = ys.map(Math.log);
    const c = polyFit(lx, ly, 1);
    if (!c) return null;
    const A = Math.exp(c[0]), B = c[1];
    coef = [A, B]; f = (x) => (x > 0 ? A * x ** B : NaN); eq = `y = ${fx(A)}x^${fx(B)}`;
    return withR2({ f, coef, eq }, lx, ly, (lxv) => Math.log(A) + B * lxv, ly);
  } else return null;
  return withR2({ f, coef, eq }, xs, ys, f, ys);
}
function withR2(r, xs, ys, g, yt) {
  const m = mean(yt);
  let ssr = 0, sst = 0;
  for (let i = 0; i < xs.length; i++) { ssr += (yt[i] - g(xs[i])) ** 2; sst += (yt[i] - m) ** 2; }
  r.r2 = sst > 0 ? 1 - ssr / sst : 1;
  return r;
}
function fmtCoef(v) {
  if (!Number.isFinite(v)) return '0';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e6)) return v.toExponential(3).replace(/\.?0+e/, 'E');
  return String(+v.toPrecision(5));
}
function polyEq(c) {
  const terms = [];
  for (let i = c.length - 1; i >= 0; i--) {
    const v = c[i];
    if (Math.abs(v) < 1e-12 && i !== 0) continue;
    const mag = fmtCoef(Math.abs(v));
    const x = i === 0 ? '' : i === 1 ? 'x' : `x${superscript(i)}`;
    terms.push({ s: v < 0 ? '-' : '+', t: `${i && mag === '1' ? '' : mag}${x}` });
  }
  if (!terms.length) return '0';
  return terms.map((t, i) => (i === 0 ? (t.s === '-' ? `-${t.t}` : t.t) : ` ${t.s} ${t.t}`)).join('');
}
const superscript = (n) => String(n).split('').map((d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+d]).join('');

/**
 * Error-bar amounts for one series. e = { type: 'fixed'|'percent'|'stdDev'|'stdErr'|'custom', value, plus[], minus[] }.
 * → per point { plus, minus, center } (center = the bar's centre: the point, or the mean for stdDev).
 */
export function errorAmounts(values, e = {}) {
  const v = values.map((x) => (finite(x) ? +x : null));
  const data = v.filter((x) => x != null);
  const val = finite(e.value) ? +e.value : e.type === 'percent' ? 5 : 1;
  const m = mean(data);
  const sd = stdev(data, true);
  const se = data.length ? sd / Math.sqrt(data.length) : 0;
  return v.map((y, i) => {
    if (y == null) return null;
    switch (e.type) {
      case 'percent': return { plus: Math.abs(y) * val / 100, minus: Math.abs(y) * val / 100, center: y };
      case 'stdDev': return { plus: sd * val, minus: sd * val, center: m };
      case 'stdErr': return { plus: se, minus: se, center: y };
      case 'custom': return { plus: finite(e.plus?.[i]) ? +e.plus[i] : 0, minus: finite(e.minus?.[i]) ? +e.minus[i] : 0, center: y };
      default: return { plus: val, minus: val, center: y };
    }
  });
}
