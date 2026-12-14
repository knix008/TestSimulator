// More of the spreadsheet function library for formula.js: matrices, engineering (number bases, bits, CONVERT, ERF),
// probability distributions and tests, regression (LINEST, TREND, GROWTH, LOGEST), database functions (DSUM …),
// regular expressions, TEXTSPLIT, GROUPBY / PIVOTBY, the .INTL work-day functions, DAYS360 and the rest of the
// financial functions. Pure, no DOM. formula.js calls install() with its own helpers, so there is no import cycle.

/**
 * Adds the functions to `F` (formula.js's FUNCTIONS) and returns { categories, lifted }:
 * categories — name lists to merge into FUNCTION_CATEGORIES; lifted — functions of single values.
 */
export function install(F, h) {
  const { num, text, bool, scalar, numbers, cells, grid, arrayOf, opt, firstError, err, isError, blank, criterion, toDate, isoDate, holidaySet, transpose } = h;

  /** A function of numbers: missing arguments take `defaults` (undefined = required), errors pass through. */
  const fnum = (fn, defaults = []) => (args) => {
    const n = Math.max(args.length, defaults.length);
    const xs = [];
    for (let i = 0; i < n; i++) {
      const a = args[i];
      const v = a == null || a.missing ? defaults[i] : num(scalar(a));
      if (v === undefined) return err('#VALUE!');
      if (isError(v)) return v;
      xs.push(v);
    }
    const out = fn(...xs);
    return typeof out === 'number' && !Number.isFinite(out) ? err('#NUM!') : out;
  };
  const NUM = () => err('#NUM!');
  const VAL = () => err('#VALUE!');
  const NA = () => err('#N/A');
  /** A matrix argument as numbers (any text or blank → #VALUE!). */
  const matrix = (a) => {
    const m = grid(a);
    if (isError(m)) return m;
    for (const row of m) for (const v of row) { if (isError(v)) return v; if (typeof v !== 'number') return VAL(); }
    return m;
  };
  const numsOf = (a) => cells(a).filter((v) => typeof v === 'number');
  const sum = (xs) => xs.reduce((s, x) => s + x, 0);
  const mean = (xs) => sum(xs) / xs.length;
  const fact = (n) => { let p = 1; for (let i = 2; i <= n; i++) p *= i; return p; };
  const combin = (n, k) => { if (k < 0 || k > n) return 0; let p = 1; for (let i = 1; i <= k; i++) p = (p * (n - k + i)) / i; return Math.round(p) === p || p > 1e15 ? p : Math.round(p * 1e9) / 1e9; };

  // ───────────────────────── special functions

  /** ln Γ(x), Lanczos (g = 7). */
  function gammaLn(x) {
    const g = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - gammaLn(1 - x);
    x -= 1;
    let a = g[0];
    const t = x + 7.5;
    for (let i = 1; i < 9; i++) a += g[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }
  function gammaFn(x) {
    if (Number.isInteger(x) && x <= 0) return NaN;
    if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gammaFn(1 - x));
    if (Number.isInteger(x) && x <= 171) return fact(x - 1);
    return Math.exp(gammaLn(x));
  }
  /** Regularized lower incomplete gamma P(a, x). */
  function gammaP(a, x) {
    if (x <= 0) return 0;
    if (x < a + 1) {
      let sumv = 1 / a; let del = sumv; let ap = a;
      for (let n = 0; n < 1000; n++) { ap += 1; del *= x / ap; sumv += del; if (Math.abs(del) < Math.abs(sumv) * 1e-15) break; }
      return sumv * Math.exp(-x + a * Math.log(x) - gammaLn(a));
    }
    let b = x + 1 - a; let c = 1 / 1e-300; let d = 1 / b; let hh = d;
    for (let i = 1; i < 1000; i++) {
      const an = -i * (i - a); b += 2;
      d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
      c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
      d = 1 / d; const del = d * c; hh *= del;
      if (Math.abs(del - 1) < 1e-15) break;
    }
    return 1 - Math.exp(-x + a * Math.log(x) - gammaLn(a)) * hh;
  }
  /** Regularized incomplete beta I_x(a, b). */
  function betaI(x, a, b) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const bt = Math.exp(gammaLn(a + b) - gammaLn(a) - gammaLn(b) + a * Math.log(x) + b * Math.log(1 - x));
    const cf = (xx, aa, bb) => {
      let c = 1; let d = 1 - ((aa + bb) * xx) / (aa + 1); if (Math.abs(d) < 1e-300) d = 1e-300; d = 1 / d; let hh = d;
      for (let m = 1; m <= 1000; m++) {
        const m2 = 2 * m;
        let aa2 = (m * (bb - m) * xx) / ((aa + m2 - 1) * (aa + m2));
        d = 1 + aa2 * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa2 / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; hh *= d * c;
        aa2 = (-(aa + m) * (aa + bb + m) * xx) / ((aa + m2) * (aa + m2 + 1));
        d = 1 + aa2 * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa2 / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d;
        const del = d * c; hh *= del;
        if (Math.abs(del - 1) < 1e-15) break;
      }
      return hh;
    };
    return x < (a + 1) / (a + b + 2) ? (bt * cf(x, a, b)) / a : 1 - (bt * cf(1 - x, b, a)) / b;
  }
  const erf = (x) => (x >= 0 ? gammaP(0.5, x * x) : -gammaP(0.5, x * x));
  const normCdf = (z) => 0.5 * (1 + erf(z / Math.SQRT2));
  const normPdf = (z) => Math.exp(-(z * z) / 2) / Math.sqrt(2 * Math.PI);
  /** The x where a rising cdf reaches p, by bisection inside [lo, hi] (hi grows until it is past p). */
  function invert(cdf, p, lo = 0, hi = 1, grow = true) {
    if (!(p >= 0 && p <= 1)) return NaN;
    if (grow) { let k = 0; while (cdf(hi) < p && k++ < 200) { lo = hi; hi *= 2; } }
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (cdf(mid) < p) lo = mid; else hi = mid; if (hi - lo < 1e-14 * Math.max(1, Math.abs(mid))) break; }
    return (lo + hi) / 2;
  }
  const tCdf = (t, df) => { const x = df / (df + t * t); const tail = 0.5 * betaI(x, df / 2, 0.5); return t >= 0 ? 1 - tail : tail; };
  const tPdf = (t, df) => Math.exp(gammaLn((df + 1) / 2) - gammaLn(df / 2)) / Math.sqrt(df * Math.PI) * (1 + (t * t) / df) ** (-(df + 1) / 2);
  const tInv = (p, df) => { if (p === 0.5) return 0; const s = p < 0.5 ? -1 : 1; const q = p < 0.5 ? 1 - p : p; return s * invert((x) => tCdf(x, df), q, 0, 1); };
  const chiCdf = (x, k) => gammaP(k / 2, x / 2);
  const chiPdf = (x, k) => (x < 0 ? 0 : x === 0 ? (k === 2 ? 0.5 : k < 2 ? Infinity : 0) : Math.exp((k / 2 - 1) * Math.log(x) - x / 2 - (k / 2) * Math.LN2 - gammaLn(k / 2)));
  const fCdf = (x, a, b) => (x <= 0 ? 0 : betaI((a * x) / (a * x + b), a / 2, b / 2));
  const fPdf = (x, a, b) => (x <= 0 ? 0 : Math.exp(0.5 * (a * Math.log(a * x) + b * Math.log(b) - (a + b) * Math.log(a * x + b)) - Math.log(x) - (gammaLn(a / 2) + gammaLn(b / 2) - gammaLn((a + b) / 2))));
  const gammaPdf = (x, a, b) => (x < 0 ? 0 : x === 0 ? (a === 1 ? 1 / b : a < 1 ? Infinity : 0) : Math.exp((a - 1) * Math.log(x) - x / b - gammaLn(a) - a * Math.log(b)));
  const betaPdf = (x, a, b) => (x <= 0 || x >= 1 ? 0 : Math.exp((a - 1) * Math.log(x) + (b - 1) * Math.log(1 - x) - (gammaLn(a) + gammaLn(b) - gammaLn(a + b))));
  const binomPmf = (k, n, p) => combin(n, k) * p ** k * (1 - p) ** (n - k);

  // ───────────────────────── linear algebra

  /** (a | b) solved by Gauss–Jordan with partial pivoting; null when singular. Returns the inverse when b is null. */
  function solve(a, b = null) {
    const n = a.length;
    const m = a.map((row, i) => [...row, ...(b ? (Array.isArray(b[i]) ? b[i] : [b[i]]) : Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)))]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
      if (Math.abs(m[p][c]) < 1e-12) return null;
      [m[c], m[p]] = [m[p], m[c]];
      const d = m[c][c];
      for (let j = 0; j < m[c].length; j++) m[c][j] /= d;
      for (let r = 0; r < n; r++) if (r !== c) { const f = m[r][c]; if (f) for (let j = 0; j < m[r].length; j++) m[r][j] -= f * m[c][j]; }
    }
    return m.map((row) => row.slice(n));
  }
  function det(a) {
    const m = a.map((row) => [...row]);
    const n = m.length;
    let d = 1;
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
      if (m[p][c] === 0) return 0;
      if (p !== c) { [m[c], m[p]] = [m[p], m[c]]; d = -d; }
      d *= m[c][c];
      for (let r = c + 1; r < n; r++) { const f = m[r][c] / m[c][c]; for (let j = c; j < n; j++) m[r][j] -= f * m[c][j]; }
    }
    return d;
  }
  const mul = (a, b) => a.map((row) => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)));

  /**
   * Least squares for LINEST / TREND / GROWTH / LOGEST: y and the x columns as spreadsheets take them (x omitted → 1, 2, 3 …;
   * one x per column when y is a column, per row when y is a row). Returns { coef: [m1 … mk], b, X, n, k, fit } or an error.
   */
  function regression(yArg, xArg, withConst, ln = false) {
    const ym = grid(yArg);
    if (isError(ym)) return ym;
    const byRow = ym.length === 1 && ym[0].length > 1;
    let y = ym.flat();
    if (y.some((v) => typeof v !== 'number')) return VAL();
    if (ln) { if (y.some((v) => v <= 0)) return NUM(); y = y.map(Math.log); }
    const n = y.length;
    let X;
    if (xArg == null || xArg.missing) X = y.map((_, i) => [i + 1]);
    else {
      const xm = grid(xArg);
      if (isError(xm)) return xm;
      if (xm.flat().some((v) => typeof v !== 'number')) return VAL();
      if (xm.flat().length === n) X = xm.length * xm[0].length === n && (xm.length === 1 || xm[0].length === 1) ? xm.flat().map((v) => [v]) : byRow ? transpose(xm) : xm;
      else if (!byRow && xm.length === n) X = xm;
      else if (byRow && xm[0].length === n) X = transpose(xm);
      else return err('#REF!');
    }
    const k = X[0].length;
    const A = X.map((row) => (withConst ? [...row, 1] : [...row]));
    const At = transpose(A);
    const inv = solve(mul(At, A));
    if (!inv) return NUM();
    const beta = mul(inv, At.map((row) => [row.reduce((s, v, i) => s + v * y[i], 0)])).map((r) => r[0]);
    const coef = beta.slice(0, k);
    const b = withConst ? beta[k] : 0;
    const fit = (xs) => xs.reduce((s, v, j) => s + v * coef[j], b);
    return { coef, b, X, y, n, k, inv, fit, A, byRow };
  }
  function regressionStats(R, withConst) {
    const { y, n, k, inv, fit, X } = R;
    const yh = X.map(fit);
    const ssresid = sum(y.map((v, i) => (v - yh[i]) ** 2));
    const ym = mean(y);
    const sstot = withConst ? sum(y.map((v) => (v - ym) ** 2)) : sum(y.map((v) => v * v));
    const ssreg = sstot - ssresid;
    const df = n - k - (withConst ? 1 : 0);
    const r2 = sstot === 0 ? 1 : ssreg / sstot;
    const sey = df > 0 ? Math.sqrt(ssresid / df) : err('#NUM!');
    const se = inv.map((row, i) => (df > 0 ? Math.sqrt(Math.max(0, row[i]) * (ssresid / df)) : err('#NUM!')));
    const F = df > 0 && ssresid > 0 ? (ssreg / k) / (ssresid / df) : df > 0 ? err('#NUM!') : err('#NUM!');
    return { se, r2, sey, F, df, ssreg, ssresid };
  }
  function linestOut(R, withConst, stats, map = (x) => x) {
    const width = R.k + 1;
    const top = [...R.coef.slice().reverse().map(map), withConst ? map(R.b) : map(0)];
    if (!stats) return arrayOf([top]);
    const s = regressionStats(R, withConst);
    const se = [...s.se.slice(0, R.k).reverse(), withConst ? s.se[R.k] : NA()];
    const pad = (row) => [...row, ...Array.from({ length: width - row.length }, NA)];
    return arrayOf([top, se, pad([s.r2, s.sey]), pad([s.F, s.df]), pad([s.ssreg, s.ssresid])]);
  }
  /** New x values for TREND / GROWTH as rows of x's (same layout as the known x). */
  function newXs(R, newArg) {
    if (newArg == null || newArg.missing) return { rows: R.X, shape: null };
    const m = grid(newArg);
    if (isError(m)) return m;
    if (m.flat().some((v) => typeof v !== 'number')) return VAL();
    if (R.k === 1) return { rows: m.flat().map((v) => [v]), shape: m };
    return { rows: R.byRow ? transpose(m) : m, shape: R.byRow ? 'row' : 'col' };
  }
  function predict(yArg, xArg, newArg, c, exp) {
    const withConst = c == null || c.missing ? true : bool(scalar(c)) === true;
    const R = regression(yArg, xArg, withConst, exp);
    if (isError(R)) return R;
    const nx = newXs(R, newArg);
    if (isError(nx)) return nx;
    const out = nx.rows.map((xs) => (exp ? Math.exp(R.fit(xs)) : R.fit(xs)));
    if (nx.shape && Array.isArray(nx.shape)) { let i = 0; return arrayOf(nx.shape.map((row) => row.map(() => out[i++]))); }
    if (nx.shape === 'row' || (!nx.shape && R.byRow)) return arrayOf([out]);
    return arrayOf(out.map((v) => [v]));
  }

  // ───────────────────────── engineering

  const BASES = { BIN: [2, 10], OCT: [8, 10], HEX: [16, 10] };
  const LIMITS = { 2: 512, 8: 536870912, 16: 549755813888 };
  /** Text in a base (10 digits, two's complement) → number. */
  function fromBase(v, radix) {
    const s = text(scalar(v)).trim().toUpperCase();
    if (isError(s)) return s;
    if (s === '') return 0;
    if (s.length > 10 || !new RegExp(`^[${'0123456789ABCDEF'.slice(0, radix)}]+$`).test(s)) return NUM();
    const n = parseInt(s, radix);
    const full = radix ** 10;
    return s.length === 10 && n >= full / 2 ? n - full : n;
  }
  function toBase(n, radix, places) {
    if (isError(n)) return n;
    n = Math.trunc(n);
    const lim = LIMITS[radix];
    if (n < -lim || n >= lim) return NUM();
    if (n < 0) return (radix ** 10 + n).toString(radix).toUpperCase();
    const s = n.toString(radix).toUpperCase();
    if (places == null || places.missing) return s;
    const p = num(scalar(places));
    if (isError(p)) return p;
    if (p < s.length || p > 10) return NUM();
    return s.padStart(Math.trunc(p), '0');
  }
  const conv = {};
  for (const [from, [rf]] of Object.entries(BASES)) {
    conv[`${from}2DEC`] = ([v]) => fromBase(v, rf);
    for (const [to, [rt]] of Object.entries({ ...BASES, DEC: [10] })) {
      if (to === from || to === 'DEC') continue;
      conv[`${from}2${to}`] = ([v, places]) => toBase(fromBase(v, rf), rt, places);
    }
    conv[`DEC2${from}`] = ([v, places]) => { const n = num(scalar(v)); return isError(n) ? n : toBase(n, rf, places); };
  }
  const bits = (fn) => fnum((a, b) => {
    if (a < 0 || b < 0 || !Number.isInteger(a) || !Number.isInteger(b) || a >= 2 ** 48 || b >= 2 ** 48) return NUM();
    return Number(fn(BigInt(a), BigInt(b)));
  });
  const shift = (left) => fnum((a, s) => {
    if (a < 0 || !Number.isInteger(a) || a >= 2 ** 48 || Math.abs(s) > 53) return NUM();
    const k = Math.trunc(left ? s : -s);
    const out = k >= 0 ? BigInt(a) << BigInt(k) : BigInt(a) >> BigInt(-k);
    return out >= 2n ** 48n ? NUM() : Number(out);
  });

  /** CONVERT units: [group, factor to the group's base unit, metric prefixes allowed]. Temperature is separate. */
  const UNITS = {
    m: ['len', 1, 1], mi: ['len', 1609.344], Nmi: ['len', 1852], in: ['len', 0.0254], ft: ['len', 0.3048], yd: ['len', 0.9144], ang: ['len', 1e-10, 1], ell: ['len', 1.143], ly: ['len', 9.4607304725808e15], pica: ['len', 0.0254 / 6], Pica: ['len', 0.0254 / 72], survey_mi: ['len', 1609.347219],
    g: ['mass', 1, 1], lbm: ['mass', 453.59237], ozm: ['mass', 28.349523125], stone: ['mass', 6350.29318], ton: ['mass', 907184.74], uk_ton: ['mass', 1016046.9088], LTON: ['mass', 1016046.9088], u: ['mass', 1.66053906660e-24, 1], grain: ['mass', 0.06479891], cwt: ['mass', 45359.237], shweight: ['mass', 45359.237], uk_cwt: ['mass', 50802.34544], lcwt: ['mass', 50802.34544], sg: ['mass', 14593.90294],
    yr: ['time', 31557600], day: ['time', 86400], d: ['time', 86400], hr: ['time', 3600], mn: ['time', 60], min: ['time', 60], sec: ['time', 1, 1], s: ['time', 1, 1],
    Pa: ['pres', 1, 1], p: ['pres', 1, 1], atm: ['pres', 101325, 1], at: ['pres', 101325, 1], mmHg: ['pres', 133.322, 1], psi: ['pres', 6894.757293168], Torr: ['pres', 133.322368421],
    N: ['force', 1, 1], dyn: ['force', 1e-5, 1], dy: ['force', 1e-5, 1], lbf: ['force', 4.4482216152605], pond: ['force', 0.00980665, 1],
    J: ['energy', 1, 1], e: ['energy', 1e-7, 1], c: ['energy', 4.184, 1], cal: ['energy', 4.1868, 1], eV: ['energy', 1.602176634e-19, 1], ev: ['energy', 1.602176634e-19, 1], HPh: ['energy', 2684519.537696], hh: ['energy', 2684519.537696], Wh: ['energy', 3600, 1], wh: ['energy', 3600, 1], flb: ['energy', 0.0421401100938048], BTU: ['energy', 1055.05585262], btu: ['energy', 1055.05585262],
    W: ['power', 1, 1], w: ['power', 1, 1], HP: ['power', 745.69987158227], h: ['power', 745.69987158227], PS: ['power', 735.49875],
    T: ['mag', 1, 1], ga: ['mag', 1e-4, 1],
    l: ['vol', 1e-3, 1], L: ['vol', 1e-3, 1], lt: ['vol', 1e-3, 1], m3: ['vol', 1, 1], tsp: ['vol', 4.92892159375e-6], tspm: ['vol', 5e-6], tbs: ['vol', 1.478676478125e-5], oz: ['vol', 2.95735295625e-5], cup: ['vol', 2.365882365e-4], pt: ['vol', 4.73176473e-4], us_pt: ['vol', 4.73176473e-4], uk_pt: ['vol', 5.6826125e-4], qt: ['vol', 9.46352946e-4], uk_qt: ['vol', 1.1365225e-3], gal: ['vol', 3.785411784e-3], uk_gal: ['vol', 4.54609e-3], ft3: ['vol', 0.028316846592], in3: ['vol', 1.6387064e-5], yd3: ['vol', 0.764554857984], barrel: ['vol', 0.158987294928],
    m2: ['area', 1, 1], ha: ['area', 1e4], ft2: ['area', 0.09290304], in2: ['area', 6.4516e-4], yd2: ['area', 0.83612736], mi2: ['area', 2589988.110336], us_acre: ['area', 4046.87260987425], uk_acre: ['area', 4046.8564224], ar: ['area', 100, 1], Morgen: ['area', 2500],
    'm/s': ['speed', 1, 1], 'm/sec': ['speed', 1, 1], 'm/h': ['speed', 1 / 3600, 1], 'm/hr': ['speed', 1 / 3600, 1], mph: ['speed', 0.44704], kn: ['speed', 1852 / 3600], admkn: ['speed', 0.514773333],
    bit: ['info', 1, 2], byte: ['info', 8, 2],
  };
  const PREFIX = { Y: 1e24, Z: 1e21, E: 1e18, P: 1e15, T: 1e12, G: 1e9, M: 1e6, k: 1e3, h: 1e2, da: 1e1, e: 1e1, d: 1e-1, c: 1e-2, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15, a: 1e-18, z: 1e-21, y: 1e-24 };
  const BIN_PREFIX = { Yi: 2 ** 80, Zi: 2 ** 70, Ei: 2 ** 60, Pi: 2 ** 50, Ti: 2 ** 40, Gi: 2 ** 30, Mi: 2 ** 20, ki: 2 ** 10 };
  function unitOf(name) {
    if (UNITS[name]) return { group: UNITS[name][0], f: UNITS[name][1] };
    for (const [p, k] of Object.entries({ ...BIN_PREFIX, ...PREFIX })) {
      if (!name.startsWith(p)) continue;
      const base = UNITS[name.slice(p.length)];
      if (!base || !base[2] || (p.endsWith('i') && base[2] !== 2)) continue;
      const power = /^(m2|m3|ft2|in2)$/.test(name.slice(p.length)) ? Number(name.slice(-1)) : 1;
      return { group: base[0], f: base[1] * k ** power };
    }
    return null;
  }
  const TEMPS = { C: 'C', cel: 'C', F: 'F', fah: 'F', K: 'K', kel: 'K', Rank: 'R', Reau: 'Re' };
  const toKelvin = { C: (x) => x + 273.15, F: (x) => ((x - 32) * 5) / 9 + 273.15, K: (x) => x, R: (x) => (x * 5) / 9, Re: (x) => x * 1.25 + 273.15 };
  const fromKelvin = { C: (k) => k - 273.15, F: (k) => ((k - 273.15) * 9) / 5 + 32, K: (k) => k, R: (k) => (k * 9) / 5, Re: (k) => (k - 273.15) * 0.8 };

  // ───────────────────────── dates

  /** The weekend days (0 = Sunday) of a NETWORKDAYS.INTL / WORKDAY.INTL weekend argument, or an error. */
  function weekendOf(w) {
    if (w == null || w.missing) return new Set([0, 6]);
    const v = scalar(w);
    if (typeof v === 'string' && /^[01]{7}$/.test(v)) { if (v === '1111111') return VAL(); return new Set([...v].map((ch, i) => (ch === '1' ? (i + 1) % 7 : -1)).filter((d) => d >= 0)); }
    const n = num(v);
    if (isError(n)) return n;
    if (n >= 1 && n <= 7) return new Set([(n + 5) % 7, (n + 6) % 7]);
    if (n >= 11 && n <= 17) return new Set([n - 11]);
    return NUM();
  }
  const dayMs = 86400000;
  const serialOf = (d) => d.getTime() / dayMs + 25569;
  const isLastOfFeb = (d) => d.getUTCMonth() === 1 && new Date(d.getTime() + dayMs).getUTCMonth() === 2;

  // ───────────────────────── finance

  const pmtOf = (r, n, pv, fv, type) => (r === 0 ? -(pv + fv) / n : (-(pv * (1 + r) ** n + fv) * r) / ((1 + r * type) * ((1 + r) ** n - 1)));
  const balance = (r, k, pmt, pv, type) => (r === 0 ? pv + pmt * k : pv * (1 + r) ** k + (pmt * (1 + r * type) * ((1 + r) ** k - 1)) / r);
  const ipmtOf = (r, per, n, pv, type) => {
    const pmt = pmtOf(r, n, pv, 0, type);
    if (type === 1 && per === 1) return 0;
    const b = balance(r, per - 1, pmt, pv, type);
    return -(b + (type === 1 ? pmt : 0)) * r;
  };
  /** The yearly depreciation of VDB: declining balance switching to straight line (unless noSwitch). */
  function vdbSchedule(cost, salvage, life, factor, noSwitch) {
    const out = [];
    let total = 0;
    for (let i = 0; i < Math.ceil(life); i++) {
      const left = cost - salvage - total;
      const ddb = Math.min(((cost - total) * factor) / life, left);
      const sl = left / (life - i);
      const d = Math.max(0, noSwitch ? ddb : Math.max(ddb, sl));
      out.push(Math.min(d, left));
      total += out[i];
    }
    return out;
  }
  function solveRate(f, guess) {
    let r = guess;
    for (let i = 0; i < 200; i++) {
      const y = f(r);
      const d = (f(r + 1e-7) - y) / 1e-7;
      if (!d || !Number.isFinite(d)) break;
      const next = r - y / d;
      if (!Number.isFinite(next)) break;
      if (Math.abs(next - r) < 1e-12) return next;
      r = next <= -1 ? (r - 1) / 2 : next;
    }
    // Fall back to bisection over (−0.9999, 10).
    let lo = -0.9999; let hi = 10;
    if (Math.sign(f(lo)) === Math.sign(f(hi))) return NaN;
    for (let i = 0; i < 300; i++) { const mid = (lo + hi) / 2; if (Math.sign(f(mid)) === Math.sign(f(lo))) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }

  // ───────────────────────── database (DSUM …)

  /** The values of `field` in the rows of `database` that meet `criteria` (both with a header row). */
  function dbValues(database, field, criteria) {
    const db = grid(database);
    const cr = grid(criteria);
    if (isError(db)) return db;
    if (isError(cr)) return cr;
    const heads = db[0].map((v) => String(v ?? '').trim().toLowerCase());
    let col = null;
    if (field != null && !field.missing) {
      const f = scalar(field);
      if (typeof f === 'number') col = Math.trunc(f) - 1;
      else col = heads.indexOf(String(f ?? '').trim().toLowerCase());
      if (col < 0 || col >= heads.length) return VAL();
    }
    const tests = cr.slice(1).map((row) => row.map((c, j) => {
      if (blank(c)) return null;
      const at = heads.indexOf(String(cr[0][j] ?? '').trim().toLowerCase());
      if (at < 0) return () => false;
      const pass = criterion(c);
      return (r) => pass(r[at] ?? null);
    }).filter(Boolean));
    const rows = db.slice(1).filter((r) => !tests.length || tests.some((all) => all.every((tst) => tst(r))));
    return { rows, col };
  }
  const dbFn = (pick) => ([database, field, criteria]) => {
    const got = dbValues(database, field, criteria);
    if (isError(got)) return got;
    return pick(got.col == null ? got.rows.map(() => null) : got.rows.map((r) => r[got.col] ?? null), got);
  };
  const dbNums = (vs) => vs.filter((v) => typeof v === 'number');
  const sampleVar = (xs) => (xs.length < 2 ? err('#DIV/0!') : sum(xs.map((x) => (x - mean(xs)) ** 2)) / (xs.length - 1));
  const popVar = (xs) => (!xs.length ? err('#DIV/0!') : sum(xs.map((x) => (x - mean(xs)) ** 2)) / xs.length);
  const sqrtOr = (v) => (isError(v) ? v : Math.sqrt(v));

  // ───────────────────────── grouping

  const aggregateWith = (fn, values, ctx) => {
    const v = ctx.call(fn, [arrayOf(values.length ? values.map((x) => [x]) : [[null]])]);
    return scalar(v);
  };
  const keyOf = (row) => JSON.stringify(row.map((v) => (v == null ? '' : v)));
  const order = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true }));

  /** Ones (data rows) of a "field_headers" argument: 0 none, 1 yes not shown, 2 none but made up, 3 yes and shown. */
  function headerMode(hdr, valueRows) {
    if (hdr != null && !hdr.missing) return Math.trunc(num(scalar(hdr)));
    const first = valueRows[0] ?? [];
    const second = valueRows[1] ?? [];
    return first.length && first.every((v) => typeof v === 'string') && second.some((v) => typeof v === 'number') ? 3 : 0;
  }

  // ───────────────────────── the functions

  const D = {
    // ── math and matrices
    MMULT: ([a, b]) => { const x = matrix(a); const y = matrix(b); return firstError(x, y) ?? (x[0].length !== y.length ? VAL() : arrayOf(mul(x, y))); },
    MINVERSE: ([a]) => { const m = matrix(a); if (isError(m)) return m; if (m.length !== m[0].length) return VAL(); const inv = solve(m); return inv ? arrayOf(inv.map((r) => r.map((v) => (Math.abs(v) < 1e-15 ? 0 : v)))) : NUM(); },
    MDETERM: ([a]) => { const m = matrix(a); if (isError(m)) return m; return m.length !== m[0].length ? VAL() : det(m); },
    MUNIT: fnum((n) => (n < 1 ? VAL() : arrayOf(Array.from({ length: Math.trunc(n) }, (_, i) => Array.from({ length: Math.trunc(n) }, (_, j) => (i === j ? 1 : 0)))))),
    ROMAN: fnum((n, form) => {
      n = Math.trunc(n);
      if (n < 0 || n > 3999) return VAL();
      if (n === 0) return '';
      const table = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
      let s = '';
      for (const [v, r] of table) while (n >= v) { s += r; n -= v; }
      return s;
    }, [undefined, 0]),
    ARABIC: ([t]) => {
      const s = text(scalar(t)).trim().toUpperCase();
      if (isError(s)) return s;
      const neg = s.startsWith('-');
      const body = neg ? s.slice(1) : s;
      if (!/^[MDCLXVI]*$/.test(body)) return VAL();
      const val = { M: 1000, D: 500, C: 100, L: 50, X: 10, V: 5, I: 1 };
      let n = 0;
      for (let i = 0; i < body.length; i++) { const v = val[body[i]]; n += v < (val[body[i + 1]] ?? 0) ? -v : v; }
      return neg ? -n : n;
    },
    BASE: fnum((n, radix, len) => {
      if (n < 0 || n >= 2 ** 53 || radix < 2 || radix > 36) return NUM();
      return Math.trunc(n).toString(Math.trunc(radix)).toUpperCase().padStart(Math.trunc(len), '0');
    }, [undefined, undefined, 0]),
    DECIMAL: ([t, radix]) => {
      const s = text(scalar(t)).trim();
      const r = num(scalar(radix));
      const e = firstError(s, r);
      if (e) return e;
      if (r < 2 || r > 36) return NUM();
      const digits = '0123456789abcdefghijklmnopqrstuvwxyz'.slice(0, Math.trunc(r));
      if (!s || ![...s.toLowerCase()].every((ch) => digits.includes(ch))) return NUM();
      return parseInt(s, Math.trunc(r));
    },
    SQRTPI: fnum((x) => (x < 0 ? NUM() : Math.sqrt(x * Math.PI))),
    FACTDOUBLE: fnum((n) => { n = Math.trunc(n); if (n < -1) return NUM(); let p = 1; for (let i = n; i > 1; i -= 2) p *= i; return p; }),
    COMBINA: fnum((n, k) => { n = Math.trunc(n); k = Math.trunc(k); return n < 0 || k < 0 ? NUM() : n === 0 && k === 0 ? 1 : combin(n + k - 1, k); }),
    PERMUTATIONA: fnum((n, k) => (n < 0 || k < 0 ? NUM() : Math.trunc(n) ** Math.trunc(k))),
    MULTINOMIAL: (args) => { const xs = numbers(args); if (isError(xs)) return xs; if (xs.some((x) => x < 0)) return NUM(); const ks = xs.map(Math.trunc); return Math.round(Math.exp(gammaLn(sum(ks) + 1) - sum(ks.map((k) => gammaLn(k + 1))))); },
    SERIESSUM: ([x, n, m, coeffs]) => { const a = num(scalar(x)); const b = num(scalar(n)); const c = num(scalar(m)); const e = firstError(a, b, c); if (e) return e; const cs = cells(coeffs); if (cs.some((v) => typeof v !== 'number')) return VAL(); return cs.reduce((s, k, i) => s + k * a ** (b + i * c), 0); },
    SUMX2MY2: ([a, b]) => { const x = cells(a); const y = cells(b); if (x.length !== y.length) return NA(); let s = 0; for (let i = 0; i < x.length; i++) if (typeof x[i] === 'number' && typeof y[i] === 'number') s += x[i] ** 2 - y[i] ** 2; return s; },
    SUMXMY2: ([a, b]) => { const x = cells(a); const y = cells(b); if (x.length !== y.length) return NA(); let s = 0; for (let i = 0; i < x.length; i++) if (typeof x[i] === 'number' && typeof y[i] === 'number') s += (x[i] - y[i]) ** 2; return s; },
    COT: fnum((x) => (x === 0 ? err('#DIV/0!') : 1 / Math.tan(x))),
    CSC: fnum((x) => (x === 0 ? err('#DIV/0!') : 1 / Math.sin(x))),
    SEC: fnum((x) => 1 / Math.cos(x)),
    ACOT: fnum((x) => Math.PI / 2 - Math.atan(x)),
    ASINH: fnum((x) => Math.asinh(x)),
    ACOSH: fnum((x) => (x < 1 ? NUM() : Math.acosh(x))),
    ATANH: fnum((x) => (x <= -1 || x >= 1 ? NUM() : Math.atanh(x))),
    ACOTH: fnum((x) => (Math.abs(x) <= 1 ? NUM() : 0.5 * Math.log((x + 1) / (x - 1)))),
    COTH: fnum((x) => (x === 0 ? err('#DIV/0!') : 1 / Math.tanh(x))),
    CSCH: fnum((x) => (x === 0 ? err('#DIV/0!') : 1 / Math.sinh(x))),
    SECH: fnum((x) => 1 / Math.cosh(x)),
    'CEILING.PRECISE': fnum((x, s) => (s === 0 ? 0 : Math.ceil(x / Math.abs(s)) * Math.abs(s)), [undefined, 1]),
    'ISO.CEILING': fnum((x, s) => (s === 0 ? 0 : Math.ceil(x / Math.abs(s)) * Math.abs(s)), [undefined, 1]),
    'FLOOR.PRECISE': fnum((x, s) => (s === 0 ? 0 : Math.floor(x / Math.abs(s)) * Math.abs(s)), [undefined, 1]),
    AGGREGATE: ([which, options, ...refs], ctx) => {
      const f = num(scalar(which));
      const o = opt(options, 0);
      const e = firstError(f, o);
      if (e) return e;
      const names = [null, 'AVERAGE', 'COUNT', 'COUNTA', 'MAX', 'MIN', 'PRODUCT', 'STDEV.S', 'STDEV.P', 'SUM', 'VAR.S', 'VAR.P', 'MEDIAN', 'MODE.SNGL', 'LARGE', 'SMALL', 'PERCENTILE.INC', 'QUARTILE.INC', 'PERCENTILE.EXC', 'QUARTILE.EXC'];
      const name = names[Math.trunc(f)];
      if (!name || !refs.length) return VAL();
      const skipErrors = [2, 3, 6, 7].includes(Math.trunc(o));
      const clean = (a) => (a && a.range ? { ...a, values: a.values.map((row) => row.map((v) => (skipErrors && isError(v) ? null : v))) } : a);
      if (f >= 14) return F[name]([clean(refs[0]), refs[1]], ctx);
      return F[name](refs.map(clean), ctx);
    },

    // ── engineering
    ...conv,
    BITAND: bits((a, b) => a & b),
    BITOR: bits((a, b) => a | b),
    BITXOR: bits((a, b) => a ^ b),
    BITLSHIFT: shift(true),
    BITRSHIFT: shift(false),
    DELTA: fnum((a, b) => (a === b ? 1 : 0), [undefined, 0]),
    GESTEP: fnum((a, b) => (a >= b ? 1 : 0), [undefined, 0]),
    ERF: ([a, b]) => { const x = num(scalar(a)); if (isError(x)) return x; if (b == null || b.missing) return erf(x); const y = num(scalar(b)); return isError(y) ? y : erf(y) - erf(x); },
    'ERF.PRECISE': fnum((x) => erf(x)),
    ERFC: fnum((x) => 1 - erf(x)),
    'ERFC.PRECISE': fnum((x) => 1 - erf(x)),
    CONVERT: ([v, a, b]) => {
      const x = num(scalar(v));
      if (isError(x)) return x;
      const from = text(scalar(a));
      const to = text(scalar(b));
      if (TEMPS[from] || TEMPS[to]) return TEMPS[from] && TEMPS[to] ? fromKelvin[TEMPS[to]](toKelvin[TEMPS[from]](x)) : NA();
      const p = unitOf(from);
      const q = unitOf(to);
      if (!p || !q || p.group !== q.group) return NA();
      return (x * p.f) / q.f;
    },

    // ── statistics
    FREQUENCY: ([data, binsArg]) => {
      const xs = numsOf(data);
      const bins = numsOf(binsArg);
      const sortedBins = [...bins].sort((a, b) => a - b);
      const counts = Array(sortedBins.length + 1).fill(0);
      for (const x of xs) { let i = sortedBins.findIndex((b) => x <= b); if (i < 0) i = sortedBins.length; counts[i]++; }
      // Back in the order the bins were given.
      const out = bins.map((b) => counts[sortedBins.indexOf(b)]);
      out.push(counts[sortedBins.length]);
      return arrayOf(out.map((v) => [v]));
    },
    LINEST: ([y, x, c, s]) => { const withConst = c == null || c.missing ? true : bool(scalar(c)) === true; const R = regression(y, x, withConst); return isError(R) ? R : linestOut(R, withConst, s != null && !s.missing && bool(scalar(s)) === true); },
    LOGEST: ([y, x, c, s]) => {
      const withConst = c == null || c.missing ? true : bool(scalar(c)) === true;
      const R = regression(y, x, withConst, true);
      if (isError(R)) return R;
      const out = linestOut(R, withConst, s != null && !s.missing && bool(scalar(s)) === true);
      out.values[0] = out.values[0].map((v, i) => (i < R.k || withConst ? Math.exp(v) : 1));
      return out;
    },
    TREND: ([y, x, nx, c]) => predict(y, x, nx, c, false),
    GROWTH: ([y, x, nx, c]) => predict(y, x, nx, c, true),
    'MODE.MULT': (a) => {
      const xs = numbers(a);
      if (isError(xs)) return xs;
      const counts = new Map();
      for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
      const most = Math.max(0, ...counts.values());
      if (most < 2) return NA();
      return arrayOf([...counts].filter(([, n]) => n === most).map(([v]) => [v]));
    },
    'PERCENTILE.EXC': ([r, p]) => { const xs = numsOf(r).sort((a, b) => a - b); const q = num(scalar(p)); if (isError(q)) return q; const n = xs.length; const at = q * (n + 1) - 1; if (!n || at < 0 || at > n - 1) return NUM(); const lo = Math.floor(at); return xs[lo] + ((xs[Math.ceil(at)] ?? xs[lo]) - xs[lo]) * (at - lo); },
    'QUARTILE.EXC': ([r, q]) => { const n = num(scalar(q)); if (isError(n)) return n; if (n <= 0 || n >= 4) return NUM(); return D['PERCENTILE.EXC']([r, Math.trunc(n) / 4]); },
    'PERCENTRANK.EXC': ([r, x, sig]) => {
      const xs = numsOf(r).sort((a, b) => a - b);
      const v = num(scalar(x));
      const digits = opt(sig, 3);
      const e = firstError(v, digits);
      if (e) return e;
      if (!xs.length || v < xs[0] || v > xs[xs.length - 1]) return NA();
      let i = xs.findIndex((y) => y >= v);
      let pos = i + 1;
      if (xs[i] !== v) pos = i + (v - xs[i - 1]) / (xs[i] - xs[i - 1]);
      else { while (xs[i + 1] === v) i++; pos = xs.indexOf(v) + 1; }
      const f = 10 ** Math.trunc(digits);
      return Math.floor((pos / (xs.length + 1)) * f) / f;
    },
    KURT: (a) => { const xs = numbers(a); if (isError(xs)) return xs; const n = xs.length; if (n < 4) return err('#DIV/0!'); const m = mean(xs); const s = Math.sqrt(sampleVar(xs)); if (!s) return err('#DIV/0!'); const k = sum(xs.map((x) => ((x - m) / s) ** 4)); return ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * k - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3)); },
    SKEW: (a) => { const xs = numbers(a); if (isError(xs)) return xs; const n = xs.length; if (n < 3) return err('#DIV/0!'); const m = mean(xs); const s = Math.sqrt(sampleVar(xs)); if (!s) return err('#DIV/0!'); return (n / ((n - 1) * (n - 2))) * sum(xs.map((x) => ((x - m) / s) ** 3)); },
    'SKEW.P': (a) => { const xs = numbers(a); if (isError(xs)) return xs; const n = xs.length; if (n < 1) return err('#DIV/0!'); const m = mean(xs); const s = Math.sqrt(popVar(xs)); if (!s) return err('#DIV/0!'); return sum(xs.map((x) => ((x - m) / s) ** 3)) / n; },
    STDEVA: (a) => sqrtOr(sampleVar(aValues(a))),
    STDEVPA: (a) => sqrtOr(popVar(aValues(a))),
    VARA: (a) => sampleVar(aValues(a)),
    VARPA: (a) => popVar(aValues(a)),
    STEYX: ([ya, xa]) => {
      const ys = cells(ya); const xs = cells(xa);
      if (ys.length !== xs.length) return NA();
      const pts = ys.map((y, i) => [xs[i], y]).filter(([x, y]) => typeof x === 'number' && typeof y === 'number');
      const n = pts.length;
      if (n < 3) return err('#DIV/0!');
      const mx = mean(pts.map((p) => p[0])); const my = mean(pts.map((p) => p[1]));
      let sxy = 0; let sxx = 0; let syy = 0;
      for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
      return sxx === 0 ? err('#DIV/0!') : Math.sqrt((syy - (sxy * sxy) / sxx) / (n - 2));
    },
    PROB: ([xr, pr, lo, hi]) => {
      const xs = cells(xr); const ps = cells(pr);
      if (xs.length !== ps.length) return NA();
      const a = num(scalar(lo)); const b = hi == null || hi.missing ? a : num(scalar(hi));
      const e = firstError(a, b);
      if (e) return e;
      if (ps.some((p) => typeof p === 'number' && (p < 0 || p > 1)) || Math.abs(sum(ps.filter((p) => typeof p === 'number')) - 1) > 1e-9) return NUM();
      return sum(xs.map((x, i) => (typeof x === 'number' && x >= a && x <= b ? ps[i] : 0)));
    },
    FISHER: fnum((x) => (x <= -1 || x >= 1 ? NUM() : 0.5 * Math.log((1 + x) / (1 - x)))),
    FISHERINV: fnum((y) => Math.tanh(y)),
    PHI: fnum((x) => normPdf(x)),
    GAUSS: fnum((x) => normCdf(x) - 0.5),
    GAMMA: fnum((x) => (x <= 0 && Number.isInteger(x) ? NUM() : gammaFn(x))),
    GAMMALN: fnum((x) => (x <= 0 ? NUM() : gammaLn(x))),
    'GAMMALN.PRECISE': fnum((x) => (x <= 0 ? NUM() : gammaLn(x))),
    'GAMMA.DIST': fnum((x, a, b, c) => (x < 0 || a <= 0 || b <= 0 ? NUM() : c ? gammaP(a, x / b) : gammaPdf(x, a, b))),
    'GAMMA.INV': fnum((p, a, b) => (p < 0 || p > 1 || a <= 0 || b <= 0 ? NUM() : invert((x) => gammaP(a, x / b), p, 0, Math.max(1, a * b)))),
    'BETA.DIST': fnum((x, a, b, c, lo, hi) => { if (a <= 0 || b <= 0 || x < lo || x > hi || lo === hi) return NUM(); const z = (x - lo) / (hi - lo); return c ? betaI(z, a, b) : betaPdf(z, a, b) / (hi - lo); }, [undefined, undefined, undefined, undefined, 0, 1]),
    'BETA.INV': fnum((p, a, b, lo, hi) => (p < 0 || p > 1 || a <= 0 || b <= 0 || lo >= hi ? NUM() : lo + (hi - lo) * invert((z) => betaI(z, a, b), p, 0, 1, false)), [undefined, undefined, undefined, 0, 1]),
    'BINOM.DIST': fnum((k, n, p, c) => { k = Math.trunc(k); n = Math.trunc(n); if (k < 0 || k > n || p < 0 || p > 1) return NUM(); if (!c) return binomPmf(k, n, p); let s = 0; for (let i = 0; i <= k; i++) s += binomPmf(i, n, p); return Math.min(1, s); }),
    'BINOM.DIST.RANGE': fnum((n, p, a, b) => { n = Math.trunc(n); a = Math.trunc(a); b = Math.trunc(b); if (p < 0 || p > 1 || a < 0 || a > n || b < a || b > n) return NUM(); let s = 0; for (let i = a; i <= b; i++) s += binomPmf(i, n, p); return s; }, [undefined, undefined, undefined, -1]),
    'BINOM.INV': fnum((n, p, alpha) => { n = Math.trunc(n); if (n < 0 || p < 0 || p > 1 || alpha <= 0 || alpha >= 1) return NUM(); let s = 0; for (let k = 0; k <= n; k++) { s += binomPmf(k, n, p); if (s >= alpha - 1e-12) return k; } return n; }),
    'NEGBINOM.DIST': fnum((f, s, p, c) => { f = Math.trunc(f); s = Math.trunc(s); if (f < 0 || s < 1 || p < 0 || p > 1) return NUM(); const pmf = (k) => combin(k + s - 1, s - 1) * p ** s * (1 - p) ** k; if (!c) return pmf(f); let t = 0; for (let i = 0; i <= f; i++) t += pmf(i); return t; }),
    'HYPGEOM.DIST': fnum((k, n, K, N, c) => { k = Math.trunc(k); n = Math.trunc(n); K = Math.trunc(K); N = Math.trunc(N); if (k < 0 || n > N || K > N || k > n || k > K) return NUM(); const pmf = (i) => (combin(K, i) * combin(N - K, n - i)) / combin(N, n); if (!c) return pmf(k); let t = 0; for (let i = 0; i <= k; i++) t += pmf(i); return t; }),
    'POISSON.DIST': fnum((x, m, c) => { x = Math.trunc(x); if (x < 0 || m < 0) return NUM(); const pmf = (k) => Math.exp(k * Math.log(m || 1e-300) - m - gammaLn(k + 1)); if (!c) return m === 0 ? (x === 0 ? 1 : 0) : pmf(x); return m === 0 ? 1 : 1 - gammaP(x + 1, m); }),
    'EXPON.DIST': fnum((x, l, c) => (x < 0 || l <= 0 ? NUM() : c ? 1 - Math.exp(-l * x) : l * Math.exp(-l * x))),
    'WEIBULL.DIST': fnum((x, a, b, c) => (x < 0 || a <= 0 || b <= 0 ? NUM() : c ? 1 - Math.exp(-((x / b) ** a)) : (a / b ** a) * x ** (a - 1) * Math.exp(-((x / b) ** a)))),
    'LOGNORM.DIST': fnum((x, m, s, c) => (x <= 0 || s <= 0 ? NUM() : c ? normCdf((Math.log(x) - m) / s) : normPdf((Math.log(x) - m) / s) / (x * s))),
    'LOGNORM.INV': fnum((p, m, s) => (p <= 0 || p >= 1 || s <= 0 ? NUM() : Math.exp(m + s * invertNorm(p)))),
    'CHISQ.DIST': fnum((x, k, c) => (x < 0 || k < 1 ? NUM() : c ? chiCdf(x, Math.trunc(k)) : chiPdf(x, Math.trunc(k)))),
    'CHISQ.DIST.RT': fnum((x, k) => (x < 0 || k < 1 ? NUM() : 1 - chiCdf(x, Math.trunc(k)))),
    'CHISQ.INV': fnum((p, k) => (p < 0 || p > 1 || k < 1 ? NUM() : invert((x) => chiCdf(x, Math.trunc(k)), p, 0, Math.max(1, k)))),
    'CHISQ.INV.RT': fnum((p, k) => (p < 0 || p > 1 || k < 1 ? NUM() : invert((x) => chiCdf(x, Math.trunc(k)), 1 - p, 0, Math.max(1, k)))),
    'CHISQ.TEST': ([obs, expd]) => {
      const o = grid(obs); const e = grid(expd);
      if (isError(o) || isError(e)) return firstError(o, e);
      if (o.length !== e.length || o[0].length !== e[0].length) return NA();
      let chi = 0;
      for (let i = 0; i < o.length; i++) for (let j = 0; j < o[0].length; j++) { if (typeof o[i][j] !== 'number' || typeof e[i][j] !== 'number') continue; if (e[i][j] === 0) return err('#DIV/0!'); chi += (o[i][j] - e[i][j]) ** 2 / e[i][j]; }
      const df = o.length > 1 && o[0].length > 1 ? (o.length - 1) * (o[0].length - 1) : o.length * o[0].length - 1;
      return df < 1 ? NA() : 1 - chiCdf(chi, df);
    },
    'T.DIST': fnum((x, df, c) => (df < 1 ? NUM() : c ? tCdf(x, df) : tPdf(x, df))),
    'T.DIST.2T': fnum((x, df) => (x < 0 || df < 1 ? NUM() : 2 * (1 - tCdf(x, df)))),
    'T.DIST.RT': fnum((x, df) => (df < 1 ? NUM() : 1 - tCdf(x, df))),
    'T.INV': fnum((p, df) => (p <= 0 || p >= 1 || df < 1 ? NUM() : tInv(p, df))),
    'T.INV.2T': fnum((p, df) => (p <= 0 || p > 1 || df < 1 ? NUM() : Math.abs(tInv(p / 2, df)))),
    'T.TEST': ([a, b, tails, type]) => {
      const t2 = num(scalar(tails)); const ty = num(scalar(type));
      const e = firstError(t2, ty);
      if (e) return e;
      if (![1, 2].includes(Math.trunc(t2)) || ![1, 2, 3].includes(Math.trunc(ty))) return NUM();
      const xa = cells(a); const xb = cells(b);
      let t; let df;
      if (Math.trunc(ty) === 1) {
        if (xa.length !== xb.length) return NA();
        const d = xa.map((x, i) => (typeof x === 'number' && typeof xb[i] === 'number' ? x - xb[i] : null)).filter((v) => v != null);
        if (d.length < 2) return err('#DIV/0!');
        t = mean(d) / Math.sqrt(sampleVar(d) / d.length); df = d.length - 1;
      } else {
        const x = xa.filter((v) => typeof v === 'number'); const y = xb.filter((v) => typeof v === 'number');
        if (x.length < 2 || y.length < 2) return err('#DIV/0!');
        const vx = sampleVar(x); const vy = sampleVar(y);
        if (Math.trunc(ty) === 2) { df = x.length + y.length - 2; const sp = ((x.length - 1) * vx + (y.length - 1) * vy) / df; t = (mean(x) - mean(y)) / Math.sqrt(sp * (1 / x.length + 1 / y.length)); }
        else { const qa = vx / x.length; const qb = vy / y.length; t = (mean(x) - mean(y)) / Math.sqrt(qa + qb); df = (qa + qb) ** 2 / (qa ** 2 / (x.length - 1) + qb ** 2 / (y.length - 1)); }
      }
      if (!Number.isFinite(t)) return err('#DIV/0!');
      const one = 1 - tCdf(Math.abs(t), df);
      return Math.trunc(t2) === 1 ? one : 2 * one;
    },
    'F.DIST': fnum((x, a, b, c) => (x < 0 || a < 1 || b < 1 ? NUM() : c ? fCdf(x, Math.trunc(a), Math.trunc(b)) : fPdf(x, Math.trunc(a), Math.trunc(b)))),
    'F.DIST.RT': fnum((x, a, b) => (x < 0 || a < 1 || b < 1 ? NUM() : 1 - fCdf(x, Math.trunc(a), Math.trunc(b)))),
    'F.INV': fnum((p, a, b) => (p < 0 || p > 1 || a < 1 || b < 1 ? NUM() : invert((x) => fCdf(x, Math.trunc(a), Math.trunc(b)), p, 0, 1))),
    'F.INV.RT': fnum((p, a, b) => (p < 0 || p > 1 || a < 1 || b < 1 ? NUM() : invert((x) => fCdf(x, Math.trunc(a), Math.trunc(b)), 1 - p, 0, 1))),
    'F.TEST': ([a, b]) => {
      const x = numsOf(a); const y = numsOf(b);
      if (x.length < 2 || y.length < 2) return err('#DIV/0!');
      const vx = sampleVar(x); const vy = sampleVar(y);
      if (!vx || !vy) return err('#DIV/0!');
      const f = vx / vy;
      const p = fCdf(f, x.length - 1, y.length - 1);
      return 2 * Math.min(p, 1 - p);
    },
    'Z.TEST': ([a, x, sigma]) => {
      const xs = numsOf(a);
      const v = num(scalar(x));
      if (isError(v)) return v;
      if (!xs.length) return NA();
      const s = sigma == null || sigma.missing ? Math.sqrt(sampleVar(xs)) : num(scalar(sigma));
      if (isError(s)) return s;
      return 1 - normCdf((mean(xs) - v) / (s / Math.sqrt(xs.length)));
    },
    'CONFIDENCE.NORM': fnum((alpha, s, n) => (alpha <= 0 || alpha >= 1 || s <= 0 || n < 1 ? NUM() : (invertNorm(1 - alpha / 2) * s) / Math.sqrt(Math.trunc(n)))),
    'CONFIDENCE.T': fnum((alpha, s, n) => (alpha <= 0 || alpha >= 1 || s <= 0 || n < 2 ? (n === 1 ? err('#DIV/0!') : NUM()) : (Math.abs(tInv(alpha / 2, Math.trunc(n) - 1)) * s) / Math.sqrt(Math.trunc(n)))),

    // ── text
    TEXTSPLIT: ([t, colDelim, rowDelim, ignore, mode, pad]) => {
      const s = text(scalar(t));
      if (isError(s)) return s;
      const flags = opt(mode, 0) === 1 ? 'gi' : 'g';
      const reOf = (d) => { if (d == null || d.missing) return null; const list = cells(d).map((v) => text(v)).filter((v) => v !== ''); return list.length ? new RegExp(list.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), flags) : null; };
      const cre = reOf(colDelim);
      const rre = reOf(rowDelim);
      if (!cre && !rre) return VAL();
      const skip = ignore != null && !ignore.missing && bool(scalar(ignore)) === true;
      let rows = (rre ? s.split(rre) : [s]).map((line) => (cre ? line.split(cre) : [line]));
      if (skip) rows = rows.map((r) => r.filter((v) => v !== '')).filter((r) => r.length);
      if (!rows.length) return err('#CALC!');
      const w = Math.max(...rows.map((r) => r.length));
      const fill = pad == null || pad.missing ? NA() : scalar(pad);
      return arrayOf(rows.map((r) => [...r, ...Array.from({ length: w - r.length }, () => fill)]));
    },
    REGEXTEST: ([t, p, cs]) => { const re = regexOf(p, cs, ''); if (isError(re)) return re; const s = text(scalar(t)); return isError(s) ? s : re.test(s); },
    REGEXEXTRACT: ([t, p, mode, cs]) => {
      const s = text(scalar(t));
      if (isError(s)) return s;
      const m = Math.trunc(opt(mode, 0));
      const re = regexOf(p, cs, m === 1 ? 'g' : '');
      if (isError(re)) return re;
      if (m === 1) { const all = [...s.matchAll(re)].map((x) => [x[0]]); return all.length ? arrayOf(all) : NA(); }
      const one = re.exec(s);
      if (!one) return NA();
      if (m === 2) return one.length > 1 ? arrayOf([one.slice(1).map((v) => v ?? '')]) : NA();
      return one[0];
    },
    REGEXREPLACE: ([t, p, rep, occ, cs]) => {
      const s = text(scalar(t));
      const r = text(scalar(rep));
      const e = firstError(s, r);
      if (e) return e;
      const re = regexOf(p, cs, 'g');
      if (isError(re)) return re;
      const n = Math.trunc(opt(occ, 0));
      if (n === 0) return s.replace(re, r);
      const hits = [...s.matchAll(re)];
      const hit = hits[n > 0 ? n - 1 : hits.length + n];
      if (!hit) return s;
      const single = new RegExp(re.source, re.flags.replace('g', ''));
      return s.slice(0, hit.index) + hit[0].replace(single, r) + s.slice(hit.index + hit[0].length);
    },
    VALUETOTEXT: ([v, fmt]) => { const x = scalar(v); const strict = opt(fmt, 0) === 1; return isError(x) ? x.error : strict && typeof x === 'string' ? `"${x}"` : text(x); },
    ENCODEURL: ([v]) => { const s = text(scalar(v)); return isError(s) ? s : encodeURIComponent(s); },

    // ── date and time
    DAYS360: ([a, b, method]) => {
      const x = toDate(scalar(a)); const y = toDate(scalar(b));
      if (!x || !y) return VAL();
      const eu = method != null && !method.missing && bool(scalar(method)) === true;
      let d1 = x.getUTCDate(); let d2 = y.getUTCDate();
      if (eu) { if (d1 === 31) d1 = 30; if (d2 === 31) d2 = 30; }
      else {
        const febEnd1 = isLastOfFeb(x);
        if (febEnd1 && isLastOfFeb(y)) d2 = 30;
        if (d1 === 31 || febEnd1) d1 = 30;
        if (d2 === 31 && d1 >= 30) d2 = 30;
      }
      return (y.getUTCFullYear() - x.getUTCFullYear()) * 360 + (y.getUTCMonth() - x.getUTCMonth()) * 30 + d2 - d1;
    },
    'NETWORKDAYS.INTL': ([a, b, w, holidays]) => {
      const x = toDate(scalar(a)); const y = toDate(scalar(b));
      if (!x || !y) return VAL();
      const off = weekendOf(w);
      if (isError(off)) return off;
      const hol = holidaySet(holidays);
      const step = x <= y ? 1 : -1;
      let n = 0;
      for (let t = x.getTime(); step > 0 ? t <= y.getTime() : t >= y.getTime(); t += step * dayMs) { const d = new Date(t); if (!off.has(d.getUTCDay()) && !hol.has(isoDate(d))) n++; }
      return n * step;
    },
    'WORKDAY.INTL': ([a, k, w, holidays]) => {
      const x = toDate(scalar(a)); const n = num(scalar(k));
      if (!x || isError(n)) return VAL();
      const off = weekendOf(w);
      if (isError(off)) return off;
      const hol = holidaySet(holidays);
      const step = n >= 0 ? 1 : -1;
      let left = Math.abs(Math.trunc(n));
      const d = new Date(x.getTime());
      while (left > 0) { d.setUTCDate(d.getUTCDate() + step); if (!off.has(d.getUTCDay()) && !hol.has(isoDate(d))) left--; }
      return isoDate(d);
    },

    // ── financial
    XNPV: ([rate, vals, dates]) => {
      const r = num(scalar(rate));
      if (isError(r)) return r;
      const vs = cells(vals); const ds = cells(dates).map((v) => toDate(v));
      if (vs.length !== ds.length || ds.some((d) => !d) || vs.some((v) => typeof v !== 'number')) return VAL();
      return sum(vs.map((v, i) => v / (1 + r) ** ((ds[i] - ds[0]) / dayMs / 365)));
    },
    XIRR: ([vals, dates, guess]) => {
      const vs = cells(vals); const ds = cells(dates).map((v) => toDate(v));
      if (vs.length !== ds.length || ds.some((d) => !d) || vs.some((v) => typeof v !== 'number')) return VAL();
      if (!vs.some((v) => v > 0) || !vs.some((v) => v < 0)) return NUM();
      const f = (r) => sum(vs.map((v, i) => v / (1 + r) ** ((ds[i] - ds[0]) / dayMs / 365)));
      const g = opt(guess, 0.1);
      const out = solveRate(f, isError(g) ? 0.1 : g);
      return Number.isFinite(out) ? out : NUM();
    },
    MIRR: ([vals, fr, rr]) => {
      const vs = numsOf(vals);
      const f = num(scalar(fr)); const r = num(scalar(rr));
      const e = firstError(f, r);
      if (e) return e;
      const n = vs.length;
      const pos = sum(vs.map((v, i) => (v > 0 ? v * (1 + r) ** (n - 1 - i) : 0)));
      const neg = sum(vs.map((v, i) => (v < 0 ? v / (1 + f) ** i : 0)));
      if (!pos || !neg) return err('#DIV/0!');
      return (pos / -neg) ** (1 / (n - 1)) - 1;
    },
    EFFECT: fnum((n, p) => (n <= 0 || p < 1 ? NUM() : (1 + n / Math.trunc(p)) ** Math.trunc(p) - 1)),
    NOMINAL: fnum((e, p) => (e <= 0 || p < 1 ? NUM() : Math.trunc(p) * ((1 + e) ** (1 / Math.trunc(p)) - 1))),
    DB: fnum((cost, salvage, life, period, month) => {
      if (cost < 0 || salvage < 0 || life <= 0 || period <= 0 || month < 1 || month > 12 || period > life + 1) return NUM();
      const rate = Math.round((1 - (salvage / cost) ** (1 / life)) * 1000) / 1000;
      let total = 0; let dep = 0;
      for (let p = 1; p <= Math.trunc(period); p++) {
        if (p === 1) dep = (cost * rate * month) / 12;
        else if (p === Math.trunc(life) + 1) dep = ((cost - total) * rate * (12 - month)) / 12;
        else dep = (cost - total) * rate;
        total += dep;
      }
      return dep;
    }, [undefined, undefined, undefined, undefined, 12]),
    DDB: fnum((cost, salvage, life, period, factor) => {
      if (cost < 0 || salvage < 0 || life <= 0 || period <= 0 || factor <= 0 || period > life) return NUM();
      let total = 0; let dep = 0;
      for (let p = 1; p <= Math.ceil(period); p++) { dep = Math.max(0, Math.min(((cost - total) * factor) / life, cost - salvage - total)); total += dep; }
      return dep;
    }, [undefined, undefined, undefined, undefined, 2]),
    VDB: fnum((cost, salvage, life, start, end, factor, noSwitch) => {
      if (cost < 0 || salvage < 0 || life <= 0 || start < 0 || end < start || end > life || factor <= 0) return NUM();
      const plan = vdbSchedule(cost, salvage, life, factor, Boolean(noSwitch));
      let s = 0;
      for (let i = 0; i < plan.length; i++) { const overlap = Math.max(0, Math.min(end, i + 1) - Math.max(start, i)); s += plan[i] * overlap; }
      return s;
    }, [undefined, undefined, undefined, undefined, undefined, 2, 0]),
    CUMIPMT: fnum((r, n, pv, a, b, type) => {
      if (r <= 0 || n <= 0 || pv <= 0 || a < 1 || b < a || b > n || (type !== 0 && type !== 1)) return NUM();
      let s = 0;
      for (let p = Math.trunc(a); p <= Math.trunc(b); p++) s += ipmtOf(r, p, n, pv, type);
      return s;
    }),
    CUMPRINC: fnum((r, n, pv, a, b, type) => {
      if (r <= 0 || n <= 0 || pv <= 0 || a < 1 || b < a || b > n || (type !== 0 && type !== 1)) return NUM();
      const pmt = pmtOf(r, n, pv, 0, type);
      let s = 0;
      for (let p = Math.trunc(a); p <= Math.trunc(b); p++) s += pmt - ipmtOf(r, p, n, pv, type);
      return s;
    }),
    FVSCHEDULE: ([p, rates]) => { const x = num(scalar(p)); if (isError(x)) return x; const rs = cells(rates); let v = x; for (const r of rs) { const q = num(r); if (isError(q)) return q; v *= 1 + q; } return v; },
    PDURATION: fnum((r, pv, fv) => (r <= 0 || pv <= 0 || fv <= 0 ? NUM() : (Math.log(fv) - Math.log(pv)) / Math.log(1 + r))),
    RRI: fnum((n, pv, fv) => (n <= 0 || pv === 0 ? NUM() : (fv / pv) ** (1 / n) - 1)),
    ISPMT: fnum((r, per, n, pv) => (n === 0 ? err('#DIV/0!') : pv * r * (per / n - 1))),
    DOLLARDE: fnum((x, f) => { f = Math.trunc(f); if (f < 0) return NUM(); if (f === 0) return err('#DIV/0!'); const i = Math.trunc(x); const p = 10 ** Math.ceil(Math.log10(f)); return i + ((x - i) * p) / f; }),
    DOLLARFR: fnum((x, f) => { f = Math.trunc(f); if (f < 0) return NUM(); if (f === 0) return err('#DIV/0!'); const i = Math.trunc(x); const p = 10 ** Math.ceil(Math.log10(f)); return i + ((x - i) * f) / p; }),

    // ── lookup and reference
    FORMULATEXT: ([r], ctx) => { if (!r?.range || r.r0 == null || r.sheet) return NA(); return ctx.formulaAt?.(r.r0, r.c0) ?? NA(); },
    AREAS: ([r]) => (r && r.union ? r.areas.length : r && r.range && r.r0 != null ? 1 : VAL()),
    TRIMRANGE: ([a, tr, tc]) => {
      let m = grid(a);
      if (isError(m)) return m;
      const rowsMode = Math.trunc(opt(tr, 3)); const colsMode = Math.trunc(opt(tc, 3));
      const emptyRow = (row) => row.every(blank);
      if (rowsMode & 1) while (m.length && emptyRow(m[0])) m = m.slice(1);
      if (rowsMode & 2) while (m.length && emptyRow(m[m.length - 1])) m = m.slice(0, -1);
      if (!m.length) return err('#REF!');
      const emptyCol = (j) => m.every((row) => blank(row[j]));
      let c0 = 0; let c1 = m[0].length - 1;
      if (colsMode & 1) while (c0 <= c1 && emptyCol(c0)) c0++;
      if (colsMode & 2) while (c1 >= c0 && emptyCol(c1)) c1--;
      if (c0 > c1) return err('#REF!');
      return arrayOf(m.map((row) => row.slice(c0, c1 + 1)));
    },
    PERCENTOF: ([part, whole]) => { const a = numbers([part]); const b = numbers([whole]); const e = firstError(a, b); if (e) return e; const t = sum(b); return t === 0 ? err('#DIV/0!') : sum(a) / t; },
    GROUPBY: ([rowFields, values, fn, hdr, totalDepth, sortOrder, filterArr], ctx) => {
      const keys = grid(rowFields); const vals = grid(values);
      if (isError(keys)) return keys;
      if (isError(vals)) return vals;
      if (keys.length !== vals.length) return VAL();
      if (!fn?.lambda) return VAL();
      const mode = headerMode(hdr, vals);
      const hasHead = mode === 1 || mode === 3;
      const showHead = mode === 2 || mode === 3;
      const keep = filterArr == null || filterArr.missing ? null : cells(filterArr);
      const groups = new Map();
      for (let i = hasHead ? 1 : 0; i < keys.length; i++) {
        if (keep && bool(keep[i]) !== true) continue;
        const k = keyOf(keys[i]);
        if (!groups.has(k)) groups.set(k, { key: keys[i], rows: [] });
        groups.get(k).rows.push(vals[i]);
      }
      const nv = vals[0].length;
      let rows = [...groups.values()].map((g) => [...g.key, ...Array.from({ length: nv }, (_, j) => aggregateWith(fn, g.rows.map((r) => r[j]), ctx))]);
      const by = Math.trunc(opt(sortOrder, 1));
      if (by) { const col = Math.abs(by) - 1; rows.sort((a, b) => order(a[col], b[col]) * (by < 0 ? -1 : 1)); }
      const depth = Math.trunc(opt(totalDepth, 1));
      if (depth !== 0) {
        const all = vals.slice(hasHead ? 1 : 0).filter((_, i) => !keep || bool(keep[i + (hasHead ? 1 : 0)]) === true);
        const total = ['Total', ...Array.from({ length: keys[0].length - 1 }, () => ''), ...Array.from({ length: nv }, (_, j) => aggregateWith(fn, all.map((r) => r[j]), ctx))];
        rows = depth < 0 ? [total, ...rows] : [...rows, total];
      }
      if (showHead) rows.unshift([...(hasHead ? keys[0] : keys[0].map((_, j) => `Row Field ${j + 1}`)), ...(hasHead ? vals[0] : vals[0].map((_, j) => `Value ${j + 1}`))]);
      return rows.length ? arrayOf(rows) : err('#CALC!');
    },
    PIVOTBY: ([rowFields, colFields, values, fn, hdr], ctx) => {
      const rk = grid(rowFields); const ck = grid(colFields); const vs = grid(values);
      const e = firstError(rk, ck, vs);
      if (e) return e;
      if (rk.length !== vs.length || ck.length !== vs.length) return VAL();
      if (!fn?.lambda) return VAL();
      const mode = headerMode(hdr, vs);
      const start = mode === 1 || mode === 3 ? 1 : 0;
      const rowKeys = new Map(); const colKeys = new Map(); const cellsAt = new Map();
      for (let i = start; i < vs.length; i++) {
        const r = keyOf(rk[i]); const c = keyOf(ck[i]);
        if (!rowKeys.has(r)) rowKeys.set(r, rk[i]);
        if (!colKeys.has(c)) colKeys.set(c, ck[i]);
        const at = `${r}\u0000${c}`;
        if (!cellsAt.has(at)) cellsAt.set(at, []);
        cellsAt.get(at).push(vs[i][0]);
      }
      const rs = [...rowKeys].sort((a, b) => order(a[1][0], b[1][0]));
      const cs = [...colKeys].sort((a, b) => order(a[1][0], b[1][0]));
      const pick = (rFilter, cFilter) => { const out = []; for (let i = start; i < vs.length; i++) if (rFilter(keyOf(rk[i])) && cFilter(keyOf(ck[i]))) out.push(vs[i][0]); return out; };
      const lead = rk[0].length;
      const head = [...Array.from({ length: lead }, () => ''), ...cs.map(([, k]) => k.map((v) => text(v)).join(' / ')), 'Total'];
      const body = rs.map(([rkey, k]) => [...k, ...cs.map(([ckey]) => (cellsAt.has(`${rkey}\u0000${ckey}`) ? aggregateWith(fn, cellsAt.get(`${rkey}\u0000${ckey}`), ctx) : '')), aggregateWith(fn, pick((x) => x === rkey, () => true), ctx)]);
      const foot = ['Total', ...Array.from({ length: lead - 1 }, () => ''), ...cs.map(([ckey]) => aggregateWith(fn, pick(() => true, (x) => x === ckey), ctx)), aggregateWith(fn, pick(() => true, () => true), ctx)];
      return arrayOf([head, ...body, foot]);
    },

    // ── information
    ISREF: ([x]) => Boolean(x && x.range && x.r0 != null),
    CELL: ([info, ref], ctx) => {
      const what = text(scalar(info)).toLowerCase();
      const has = ref && ref.range && ref.r0 != null;
      const r = has ? ref.r0 : ctx.r;
      const c = has ? ref.c0 : ctx.c;
      const v = has ? ref.values[0]?.[0] ?? null : ctx.get(r, c);
      const col = (n) => { let s = ''; n += 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
      switch (what) {
        case 'address': return `$${col(c)}$${r + 1}`;
        case 'col': return c + 1;
        case 'row': return r + 1;
        case 'contents': return v ?? 0;
        case 'type': return blank(v) ? 'b' : typeof v === 'string' ? 'l' : 'v';
        case 'filename': return '';
        case 'sheet': return has && ref.sheet ? ref.sheet : '';
        case 'prefix': return typeof v === 'string' ? "'" : '';
        case 'width': return 8;
        default: return VAL();
      }
    },
    INFO: ([what]) => {
      const k = text(scalar(what)).toLowerCase();
      return { recalc: 'Automatic', release: '16.0', system: 'pcdos', numfile: 1, origin: '$A:$A$1', directory: '', osversion: 'Windows' }[k] ?? NA();
    },
  };

  /** Numbers of STDEVA / VARA: text and FALSE count 0, TRUE 1 (inside ranges too); blanks are skipped. */
  function aValues(args) {
    const out = [];
    for (const a of args) for (const v of cells(a)) {
      if (v == null || v === '' || (v && v.missing)) continue;
      out.push(typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : a && a.range ? 0 : num(v));
    }
    return out.find(isError) ?? out;
  }
  function invertNorm(p) { return invert(normCdf, p, -40, 40, false); }
  function regexOf(p, cs, flags) {
    const src = text(scalar(p));
    if (isError(src)) return src;
    const insensitive = cs != null && !cs.missing && num(scalar(cs)) === 1;
    try { return new RegExp(src, `${flags}${insensitive ? 'i' : ''}u`); } catch { try { return new RegExp(src, `${flags}${insensitive ? 'i' : ''}`); } catch { return VAL(); } }
  }

  // Old names (older spreadsheet versions) that the newer ones replaced.
  const ALIAS = {
    BINOMDIST: 'BINOM.DIST', CRITBINOM: 'BINOM.INV', NEGBINOMDIST: 'NEGBINOM.DIST', HYPGEOMDIST: null, POISSON: 'POISSON.DIST', EXPONDIST: 'EXPON.DIST', WEIBULL: 'WEIBULL.DIST',
    GAMMADIST: 'GAMMA.DIST', GAMMAINV: 'GAMMA.INV', BETAINV: 'BETA.INV', CHIINV: 'CHISQ.INV.RT', CHITEST: 'CHISQ.TEST', FINV: 'F.INV.RT', FTEST: 'F.TEST', TTEST: 'T.TEST',
    ZTEST: 'Z.TEST', CONFIDENCE: 'CONFIDENCE.NORM', LOGINV: 'LOGNORM.INV',
  };
  for (const [old, now] of Object.entries(ALIAS)) if (now) D[old] = (args, ctx) => D[now](args, ctx);
  D.HYPGEOMDIST = (args) => D['HYPGEOM.DIST']([...args.slice(0, 4), false]);
  D.CHIDIST = fnum((x, k) => (x < 0 || k < 1 ? NUM() : 1 - chiCdf(x, Math.trunc(k))));
  D.FDIST = fnum((x, a, b) => (x < 0 || a < 1 || b < 1 ? NUM() : 1 - fCdf(x, Math.trunc(a), Math.trunc(b))));
  D.TDIST = fnum((x, df, tails) => (x < 0 || df < 1 || (tails !== 1 && tails !== 2) ? NUM() : tails * (1 - tCdf(x, df))));
  D.TINV = fnum((p, df) => (p <= 0 || p > 1 || df < 1 ? NUM() : Math.abs(tInv(p / 2, df))));
  D.BETADIST = fnum((x, a, b, lo, hi) => D['BETA.DIST']([x, a, b, true, lo, hi]), [undefined, undefined, undefined, 0, 1]);
  D.LOGNORMDIST = fnum((x, m, s) => (x <= 0 || s <= 0 ? NUM() : normCdf((Math.log(x) - m) / s)));

  // Database functions.
  Object.assign(D, {
    DSUM: dbFn((vs) => sum(dbNums(vs))),
    DAVERAGE: dbFn((vs) => { const xs = dbNums(vs); return xs.length ? mean(xs) : err('#DIV/0!'); }),
    DCOUNT: dbFn((vs, got) => (got.col == null ? got.rows.length : dbNums(vs).length)),
    DCOUNTA: dbFn((vs, got) => (got.col == null ? got.rows.length : vs.filter((v) => !blank(v)).length)),
    DMAX: dbFn((vs) => { const xs = dbNums(vs); return xs.length ? Math.max(...xs) : 0; }),
    DMIN: dbFn((vs) => { const xs = dbNums(vs); return xs.length ? Math.min(...xs) : 0; }),
    DPRODUCT: dbFn((vs) => dbNums(vs).reduce((p, x) => p * x, 1)),
    DGET: dbFn((vs) => (vs.length === 0 ? VAL() : vs.length > 1 ? NUM() : vs[0])),
    DSTDEV: dbFn((vs) => sqrtOr(sampleVar(dbNums(vs)))),
    DSTDEVP: dbFn((vs) => sqrtOr(popVar(dbNums(vs)))),
    DVAR: dbFn((vs) => sampleVar(dbNums(vs))),
    DVARP: dbFn((vs) => popVar(dbNums(vs))),
  });

  for (const [name, fn] of Object.entries(D)) F[name] = fn;

  const categories = {
    math: ['MMULT', 'MINVERSE', 'MDETERM', 'MUNIT', 'ROMAN', 'ARABIC', 'BASE', 'DECIMAL', 'SQRTPI', 'FACTDOUBLE', 'COMBINA', 'PERMUTATIONA', 'MULTINOMIAL', 'SERIESSUM', 'SUMX2MY2', 'SUMXMY2',
      'COT', 'CSC', 'SEC', 'ACOT', 'ASINH', 'ACOSH', 'ATANH', 'ACOTH', 'COTH', 'CSCH', 'SECH', 'CEILING.PRECISE', 'ISO.CEILING', 'FLOOR.PRECISE', 'AGGREGATE'],
    statistical: ['FREQUENCY', 'LINEST', 'LOGEST', 'TREND', 'GROWTH', 'MODE.MULT', 'PERCENTILE.EXC', 'QUARTILE.EXC', 'PERCENTRANK.EXC', 'KURT', 'SKEW', 'SKEW.P', 'STDEVA', 'STDEVPA', 'VARA', 'VARPA', 'STEYX', 'PROB',
      'FISHER', 'FISHERINV', 'PHI', 'GAUSS', 'GAMMA', 'GAMMALN', 'GAMMALN.PRECISE', 'GAMMA.DIST', 'GAMMA.INV', 'BETA.DIST', 'BETA.INV', 'BINOM.DIST', 'BINOM.DIST.RANGE', 'BINOM.INV', 'NEGBINOM.DIST', 'HYPGEOM.DIST',
      'POISSON.DIST', 'EXPON.DIST', 'WEIBULL.DIST', 'LOGNORM.DIST', 'LOGNORM.INV', 'CHISQ.DIST', 'CHISQ.DIST.RT', 'CHISQ.INV', 'CHISQ.INV.RT', 'CHISQ.TEST', 'T.DIST', 'T.DIST.2T', 'T.DIST.RT', 'T.INV', 'T.INV.2T', 'T.TEST',
      'F.DIST', 'F.DIST.RT', 'F.INV', 'F.INV.RT', 'F.TEST', 'Z.TEST', 'CONFIDENCE.NORM', 'CONFIDENCE.T'],
    compatibility: ['BINOMDIST', 'CRITBINOM', 'NEGBINOMDIST', 'HYPGEOMDIST', 'POISSON', 'EXPONDIST', 'WEIBULL', 'GAMMADIST', 'GAMMAINV', 'BETADIST', 'BETAINV', 'CHIDIST', 'CHIINV', 'CHITEST', 'FDIST', 'FINV', 'FTEST',
      'TDIST', 'TINV', 'TTEST', 'ZTEST', 'CONFIDENCE', 'LOGINV', 'LOGNORMDIST'],
    text: ['TEXTSPLIT', 'REGEXTEST', 'REGEXEXTRACT', 'REGEXREPLACE', 'VALUETOTEXT'],
    date: ['DAYS360', 'NETWORKDAYS.INTL', 'WORKDAY.INTL'],
    financial: ['XNPV', 'XIRR', 'MIRR', 'EFFECT', 'NOMINAL', 'DB', 'DDB', 'VDB', 'CUMIPMT', 'CUMPRINC', 'FVSCHEDULE', 'PDURATION', 'RRI', 'ISPMT', 'DOLLARDE', 'DOLLARFR'],
    lookup: ['FORMULATEXT', 'AREAS', 'TRIMRANGE', 'GROUPBY', 'PIVOTBY', 'PERCENTOF'],
    information: ['ISREF', 'CELL', 'INFO'],
    engineering: [...Object.keys(conv), 'BITAND', 'BITOR', 'BITXOR', 'BITLSHIFT', 'BITRSHIFT', 'DELTA', 'GESTEP', 'ERF', 'ERF.PRECISE', 'ERFC', 'ERFC.PRECISE', 'CONVERT'],
    database: ['DAVERAGE', 'DCOUNT', 'DCOUNTA', 'DGET', 'DMAX', 'DMIN', 'DPRODUCT', 'DSTDEV', 'DSTDEVP', 'DSUM', 'DVAR', 'DVARP'],
    web: ['ENCODEURL'],
  };
  const lifted = ['ROMAN', 'ARABIC', 'BASE', 'DECIMAL', 'SQRTPI', 'FACTDOUBLE', 'COMBINA', 'PERMUTATIONA', 'COT', 'CSC', 'SEC', 'ACOT', 'ASINH', 'ACOSH', 'ATANH', 'ACOTH', 'COTH', 'CSCH', 'SECH', 'CEILING.PRECISE', 'ISO.CEILING', 'FLOOR.PRECISE',
    ...Object.keys(conv), 'BITAND', 'BITOR', 'BITXOR', 'BITLSHIFT', 'BITRSHIFT', 'DELTA', 'GESTEP', 'ERF', 'ERF.PRECISE', 'ERFC', 'ERFC.PRECISE', 'CONVERT',
    'FISHER', 'FISHERINV', 'PHI', 'GAUSS', 'GAMMA', 'GAMMALN', 'GAMMALN.PRECISE', 'GAMMA.DIST', 'GAMMA.INV', 'BETA.DIST', 'BETA.INV', 'BINOM.DIST', 'BINOM.INV', 'NEGBINOM.DIST', 'HYPGEOM.DIST', 'POISSON.DIST', 'EXPON.DIST', 'WEIBULL.DIST',
    'LOGNORM.DIST', 'LOGNORM.INV', 'CHISQ.DIST', 'CHISQ.DIST.RT', 'CHISQ.INV', 'CHISQ.INV.RT', 'T.DIST', 'T.DIST.2T', 'T.DIST.RT', 'T.INV', 'T.INV.2T', 'F.DIST', 'F.DIST.RT', 'F.INV', 'F.INV.RT',
    'REGEXTEST', 'REGEXREPLACE', 'VALUETOTEXT', 'ENCODEURL', 'DAYS360', 'EFFECT', 'NOMINAL', 'PDURATION', 'RRI', 'ISPMT', 'DOLLARDE', 'DOLLARFR'];
  return { categories, lifted };
}
