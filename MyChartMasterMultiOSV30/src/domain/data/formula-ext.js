// The last part of the spreadsheet function library for formula.js: bond and security functions (coupons,
// PRICE / YIELD, odd periods, T-bills, French depreciation), complex numbers (IM…), Bessel functions, double-byte
// text (LENB …, ASC / JIS), BAHTTEXT, EUROCONVERT, exponential-smoothing forecasts (FORECAST.ETS …), XML
// (FILTERXML), pictures in cells (IMAGE), sheet information (SHEET / SHEETS), pivot lookups (GETPIVOTDATA),
// the data-model functions (CUBE…), and the functions that read outside the file (WEBSERVICE, STOCKHISTORY,
// TRANSLATE, RTD) through a host hook. Pure, no DOM. formula.js calls install() with its helpers.

import { parseXml, localName } from './xml.js';
import { createModel, DaxError } from './dax.js';
import { memberKey } from './xlsx-model.js';

/** A picture in a cell (IMAGE): the cell value is this prefix + JSON { src, alt, sizing, height, width }. */
export const IMAGE_PREFIX = '\u0001img\u0001';
export const isImageValue = (v) => typeof v === 'string' && v.startsWith(IMAGE_PREFIX);
export function imageOf(v) { try { return isImageValue(v) ? JSON.parse(v.slice(IMAGE_PREFIX.length)) : null; } catch { return null; } }
/** The text a picture value stands for (copying, saving to formats without pictures). */
export const imageText = (v) => (isImageValue(v) ? imageOf(v)?.alt ?? '' : v);

/** The built-in real-time data server for RTD. */
export const RTD_SERVER = 'mychartmaster.rtd';
/** The connection name of the file's own data model (CUBE functions). */
export const MODEL_CONNECTION = 'ThisWorkbookDataModel';

export function install(F, h) {
  const { num, text, bool, scalar, cells, grid, arrayOf, err, isError, blank } = h;
  const NUM = () => err('#NUM!');
  const VAL = () => err('#VALUE!');
  const NA = () => err('#N/A');
  const missing = (a) => a == null || a.missing;
  const optNum = (a, d) => (missing(a) ? d : num(scalar(a)));
  /** A function of numbers: missing arguments take `defaults` (undefined = required), errors pass through. */
  const fnum = (fn, defaults = []) => (args, ctx) => {
    const n = Math.max(args.length, defaults.length);
    const xs = [];
    for (let i = 0; i < n; i++) {
      const a = args[i];
      const v = missing(a) ? defaults[i] : num(scalar(a));
      if (v === undefined) return VAL();
      if (isError(v)) return v;
      xs.push(v);
    }
    const out = fn(...xs, ctx);
    return typeof out === 'number' && !Number.isFinite(out) ? NUM() : out;
  };
  const D = {};

  // ───────────────────────── dates and day counts

  const ymd = (s) => { const d = new Date(Math.round((s - 25569) * 86400000)); return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]; };
  const ser = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000 + 25569;
  const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const isMonthEnd = (s) => { const [y, m, d] = ymd(s); return d === lastDay(y, m); };
  function days360(a, b, euro) {
    let [y1, m1, d1] = ymd(a);
    let [y2, m2, d2] = ymd(b);
    if (euro) { if (d1 === 31) d1 = 30; if (d2 === 31) d2 = 30; } else {
      const febEnd = (y, m, d) => m === 2 && d === lastDay(y, 2);
      if (febEnd(y1, m1, d1) && febEnd(y2, m2, d2)) d2 = 30;
      if (febEnd(y1, m1, d1)) d1 = 30;
      if (d2 === 31 && d1 >= 30) d2 = 30;
      if (d1 === 31) d1 = 30;
    }
    return (y2 - y1) * 360 + (m2 - m1) * 30 + (d2 - d1);
  }
  const dayCount = (a, b, basis) => (basis === 0 ? days360(a, b, false) : basis === 4 ? days360(a, b, true) : b - a);
  function yearFrac(a, b, basis) {
    if (a > b) [a, b] = [b, a];
    switch (basis) {
      case 0: return days360(a, b, false) / 360;
      case 4: return days360(a, b, true) / 360;
      case 2: return (b - a) / 360;
      case 3: return (b - a) / 365;
      default: {
        const [y1, m1, d1] = ymd(a);
        const [y2, m2, d2] = ymd(b);
        if (y1 === y2 || (y2 === y1 + 1 && (m1 > m2 || (m1 === m2 && d1 >= d2)))) {
          let den = 365;
          if (y1 === y2 && isLeap(y1)) den = 366;
          else if (y1 !== y2 && ((isLeap(y1) && a <= ser(y1, 2, 29)) || (isLeap(y2) && b >= ser(y2, 2, 29)))) den = 366;
          return (b - a) / den;
        }
        const years = y2 - y1 + 1;
        return (b - a) / ((ser(y2 + 1, 1, 1) - ser(y1, 1, 1)) / years);
      }
    }
  }
  /** The year length for a basis (A/D securities): 360, 365, or the actual year of `at`. */
  const yearDays = (basis, at) => (basis === 3 ? 365 : basis === 1 ? (isLeap(ymd(at)[0]) ? 366 : 365) : 360);
  function addMonths(s, n, eom) {
    const [y, m, d] = ymd(s);
    const t = y * 12 + (m - 1) + n;
    const ny = Math.floor(t / 12);
    const nm = (t % 12 + 12) % 12 + 1;
    const ld = lastDay(ny, nm);
    return ser(ny, nm, eom ? ld : Math.min(d, ld));
  }
  const okFreq = (f) => f === 1 || f === 2 || f === 4;
  const okBasis = (b) => Number.isInteger(b) && b >= 0 && b <= 4;
  /** The coupon schedule around `settle`: previous and next coupon dates and the number of coupons left. */
  function coupons(settle, mat, freq) {
    const step = 12 / freq;
    const eom = isMonthEnd(mat);
    let k = 1;
    let pcd = addMonths(mat, -step, eom);
    while (pcd > settle) { k++; pcd = addMonths(mat, -step * k, eom); }
    return { pcd, ncd: addMonths(mat, -step * (k - 1), eom), num: k };
  }
  /** Normal coupon period length in days for a basis (E). */
  const periodDays = (basis, pcd, ncd, freq) => (basis === 1 ? ncd - pcd : basis === 3 ? 365 / freq : 360 / freq);
  /** Common checks of the coupon functions: dates as whole serials, settle < maturity, frequency and basis. */
  function bond(settle, mat, freq, basis) {
    const s = Math.trunc(settle); const m = Math.trunc(mat); const f = Math.trunc(freq); const b = Math.trunc(basis);
    if (s >= m || !okFreq(f) || !okBasis(b)) return null;
    const c = coupons(s, m, f);
    const E = periodDays(b, c.pcd, c.ncd, f);
    const A = dayCount(c.pcd, s, b);
    const DSC = b === 0 || b === 4 ? E - A : c.ncd - s;
    return { s, m, f, b, ...c, E, A, DSC };
  }
  const withBond = (fn) => (settle, mat, freq, basis, ...rest) => { const x = bond(settle, mat, freq, basis); return x ? fn(x, ...rest) : NUM(); };

  Object.assign(D, {
    YEARFRAC: fnum((a, b, basis) => (okBasis(Math.trunc(basis)) ? yearFrac(Math.trunc(a), Math.trunc(b), Math.trunc(basis)) : NUM()), [undefined, undefined, 0]),
    COUPPCD: fnum(withBond((x) => x.pcd), [undefined, undefined, undefined, 0]),
    COUPNCD: fnum(withBond((x) => x.ncd), [undefined, undefined, undefined, 0]),
    COUPNUM: fnum(withBond((x) => x.num), [undefined, undefined, undefined, 0]),
    COUPDAYBS: fnum(withBond((x) => x.A), [undefined, undefined, undefined, 0]),
    COUPDAYS: fnum(withBond((x) => x.E), [undefined, undefined, undefined, 0]),
    COUPDAYSNC: fnum(withBond((x) => x.DSC), [undefined, undefined, undefined, 0]),
  });

  /** The clean price per 100 of a bond (PRICE). */
  function price(x, rate, yld, red) {
    const { f, E, A, DSC, num: N } = x;
    const c = (100 * rate) / f;
    if (N === 1) return (red + c) / (1 + (DSC / E) * (yld / f)) - c * (A / E);
    const v = 1 + yld / f;
    let p = red / v ** (N - 1 + DSC / E);
    for (let k = 1; k <= N; k++) p += c / v ** (k - 1 + DSC / E);
    return p - c * (A / E);
  }
  /** Solves fn(y) = target for y (Newton steps, then bisection). */
  function solve(fn, target, guess = 0.05, lo = -0.999, hi = 100) {
    let y = guess;
    for (let i = 0; i < 100; i++) {
      const v = fn(y) - target;
      if (Math.abs(v) < 1e-10) return y;
      const d = (fn(y + 1e-7) - fn(y)) / 1e-7;
      if (!d || !Number.isFinite(d)) break;
      const next = y - v / d;
      if (!Number.isFinite(next) || next <= lo) break;
      if (Math.abs(next - y) < 1e-13) return next;
      y = next;
    }
    let a = lo; let b = hi;
    let fa = fn(a) - target;
    const fb = fn(b) - target;
    if (!Number.isFinite(fa) || !Number.isFinite(fb) || fa * fb > 0) return NaN;
    for (let i = 0; i < 300; i++) {
      const mid = (a + b) / 2;
      const fm = fn(mid) - target;
      if (Math.abs(fm) < 1e-10 || b - a < 1e-14) return mid;
      if (fa * fm < 0) b = mid; else { a = mid; fa = fm; }
    }
    return (a + b) / 2;
  }
  function duration(x, cpn, yld) {
    const { f, E, DSC, num: N } = x;
    const c = (100 * cpn) / f;
    const v = 1 + yld / f;
    let top = 0; let bottom = 0;
    for (let k = 1; k <= N; k++) {
      const t = k - 1 + DSC / E;
      const cf = c + (k === N ? 100 : 0);
      top += (t * cf) / v ** t;
      bottom += cf / v ** t;
    }
    return top / bottom / f;
  }
  Object.assign(D, {
    PRICE: fnum((s, m, rate, yld, red, freq, basis) => (rate < 0 || yld < 0 || red <= 0 ? NUM() : withBond((x) => price(x, rate, yld, red))(s, m, freq, basis)), [undefined, undefined, undefined, undefined, undefined, undefined, 0]),
    YIELD: fnum((s, m, rate, pr, red, freq, basis) => {
      if (rate < 0 || pr <= 0 || red <= 0) return NUM();
      return withBond((x) => {
        if (x.num === 1) {
          const { f, E, A, DSC } = x;
          const lead = pr / 100 + (A / E) * (rate / f);
          return ((red / 100 + rate / f - lead) / lead) * ((f * E) / DSC);
        }
        return solve((y) => price(x, rate, y, red), pr, rate || 0.05);
      })(s, m, freq, basis);
    }, [undefined, undefined, undefined, undefined, undefined, undefined, 0]),
    DURATION: fnum((s, m, cpn, yld, freq, basis) => (cpn < 0 || yld < 0 ? NUM() : withBond((x) => duration(x, cpn, yld))(s, m, freq, basis)), [undefined, undefined, undefined, undefined, undefined, 0]),
    MDURATION: fnum((s, m, cpn, yld, freq, basis) => (cpn < 0 || yld < 0 ? NUM() : withBond((x) => duration(x, cpn, yld) / (1 + yld / x.f))(s, m, freq, basis)), [undefined, undefined, undefined, undefined, undefined, 0]),
  });

  /** Discounted and interest-at-maturity securities: days and year length of a basis. */
  const span = (s, m, basis) => { const b = Math.trunc(basis); const a = Math.trunc(s); const z = Math.trunc(m); if (a >= z || !okBasis(b)) return null; return { b, yf: yearFrac(a, z, b), a, z }; };
  Object.assign(D, {
    DISC: fnum((s, m, pr, red, basis) => { const x = span(s, m, basis); return !x || pr <= 0 || red <= 0 ? NUM() : ((red - pr) / red) / x.yf; }, [undefined, undefined, undefined, undefined, 0]),
    INTRATE: fnum((s, m, inv, red, basis) => { const x = span(s, m, basis); return !x || inv <= 0 || red <= 0 ? NUM() : ((red - inv) / inv) / x.yf; }, [undefined, undefined, undefined, undefined, 0]),
    RECEIVED: fnum((s, m, inv, disc, basis) => { const x = span(s, m, basis); if (!x || inv <= 0 || disc <= 0) return NUM(); const d = 1 - disc * x.yf; return d <= 0 ? NUM() : inv / d; }, [undefined, undefined, undefined, undefined, 0]),
    PRICEDISC: fnum((s, m, disc, red, basis) => { const x = span(s, m, basis); return !x || disc <= 0 || red <= 0 ? NUM() : red - disc * red * x.yf; }, [undefined, undefined, undefined, undefined, 0]),
    YIELDDISC: fnum((s, m, pr, red, basis) => { const x = span(s, m, basis); return !x || pr <= 0 || red <= 0 ? NUM() : ((red - pr) / pr) / x.yf; }, [undefined, undefined, undefined, undefined, 0]),
    PRICEMAT: fnum((s, m, iss, rate, yld, basis) => {
      const x = span(s, m, basis); const i = Math.trunc(iss);
      if (!x || rate < 0 || yld < 0 || i >= x.a) return NUM();
      const B = yearDays(x.b, i);
      const dsm = dayCount(x.a, x.z, x.b); const dim = dayCount(i, x.z, x.b); const a = dayCount(i, x.a, x.b);
      return (100 + (dim / B) * rate * 100) / (1 + (dsm / B) * yld) - (a / B) * rate * 100;
    }, [undefined, undefined, undefined, undefined, undefined, 0]),
    YIELDMAT: fnum((s, m, iss, rate, pr, basis) => {
      const x = span(s, m, basis); const i = Math.trunc(iss);
      if (!x || rate < 0 || pr <= 0 || i >= x.a) return NUM();
      const B = yearDays(x.b, i);
      const dsm = dayCount(x.a, x.z, x.b); const dim = dayCount(i, x.z, x.b); const a = dayCount(i, x.a, x.b);
      const lead = pr / 100 + (a / B) * rate;
      return ((1 + (dim / B) * rate - lead) / lead) * (B / dsm);
    }, [undefined, undefined, undefined, undefined, undefined, 0]),
    ACCRINTM: fnum((iss, s, rate, par, basis) => { const x = span(iss, s, basis); return !x || rate <= 0 || par <= 0 ? NUM() : par * rate * x.yf; }, [undefined, undefined, undefined, 1000, 0]),
    ACCRINT: (args) => {
      const [iss, first, s, rate, par, freq, basis] = [0, 1, 2, 3, 4, 5, 6].map((i) => (i === 4 ? optNum(args[i], 1000) : i === 6 ? optNum(args[i], 0) : missing(args[i]) ? undefined : num(scalar(args[i]))));
      const all = [iss, first, s, rate, par, freq, basis];
      if (all.some((v) => v === undefined)) return VAL();
      const e = all.find(isError); if (e) return e;
      const calc = missing(args[7]) ? true : bool(scalar(args[7]));
      if (isError(calc)) return calc;
      const f = Math.trunc(freq); const b = Math.trunc(basis); const i0 = Math.trunc(iss); const fi = Math.trunc(first); const st = Math.trunc(s);
      if (rate <= 0 || par <= 0 || !okFreq(f) || !okBasis(b) || i0 >= st) return NUM();
      const start = !calc && st > fi ? fi : i0;
      const step = 12 / f; const eom = isMonthEnd(fi);
      let k = 0;
      while (addMonths(fi, -step * k, eom) > start) k++;
      let total = 0;
      for (;; k--) {
        const q = addMonths(fi, -step * k, eom); const qn = addMonths(fi, -step * (k - 1), eom);
        const lo = Math.max(start, q); const hi = Math.min(st, qn);
        if (hi > lo) total += dayCount(lo, hi, b) / periodDays(b, q, qn, f);
        if (qn >= st) break;
      }
      return ((par * rate) / f) * total;
    },
    TBILLPRICE: fnum((s, m, disc) => { const a = Math.trunc(s); const z = Math.trunc(m); const dsm = z - a; if (dsm <= 0 || dsm > 366 || disc <= 0) return NUM(); const p = 100 * (1 - (disc * dsm) / 360); return p <= 0 ? NUM() : p; }),
    TBILLYIELD: fnum((s, m, pr) => { const dsm = Math.trunc(m) - Math.trunc(s); if (dsm <= 0 || dsm > 366 || pr <= 0) return NUM(); return ((100 - pr) / pr) * (360 / dsm); }),
    TBILLEQ: fnum((s, m, disc) => {
      const dsm = Math.trunc(m) - Math.trunc(s);
      if (dsm <= 0 || dsm > 366 || disc <= 0) return NUM();
      if (dsm <= 182) return (365 * disc) / (360 - disc * dsm);
      const p = 100 * (1 - (disc * dsm) / 360);
      const t = dsm / 365;
      return (-t + Math.sqrt(t * t - (2 * t - 1) * (1 - 100 / p))) / (t - 0.5);
    }),
    AMORLINC: fnum((cost, bought, first, salvage, period, rate, basis) => {
      const b = Math.trunc(basis); const per = Math.trunc(period);
      if (!okBasis(b) || cost < 0 || salvage < 0 || salvage > cost || rate <= 0 || per < 0) return NUM();
      const one = cost * rate;
      const f0 = yearFrac(Math.trunc(bought), Math.trunc(first), b) * rate * cost;
      const full = Math.trunc((cost - salvage - f0) / one);
      if (per === 0) return f0;
      if (per <= full) return one;
      if (per === full + 1) return Math.max(0, cost - salvage - one * full - f0);
      return 0;
    }, [undefined, undefined, undefined, undefined, undefined, undefined, 0]),
    AMORDEGRC: fnum((cost, bought, first, salvage, period, rate, basis) => {
      const b = Math.trunc(basis); const per = Math.trunc(period);
      if (!okBasis(b) || cost < 0 || salvage < 0 || salvage > cost || rate <= 0 || per < 0) return NUM();
      const life = 1 / rate;
      const coef = life < 3 ? 1 : life < 5 ? 1.5 : life <= 6 ? 2 : 2.5;
      const r = rate * coef;
      let dep = Math.round(yearFrac(Math.trunc(bought), Math.trunc(first), b) * r * cost);
      if (per === 0) return dep;
      let c = cost - dep;
      let rest = c - salvage;
      for (let n = 0; n < per; n++) {
        dep = Math.round(r * c);
        rest -= dep;
        if (rest < 0) return per - n <= 1 ? Math.round(c * 0.5) : 0;
        c -= dep;
      }
      return dep;
    }, [undefined, undefined, undefined, undefined, undefined, undefined, 0]),
  });

  // Odd first and last periods: quasi-coupon periods, as the published formulas define them.
  function oddFirst(s, m, iss, first, rate, yld, red, f, b) {
    const step = 12 / f; const eom = isMonthEnd(first);
    const q = [first];
    while (q[q.length - 1] > iss) q.push(addMonths(first, -step * q.length, eom));
    let dcSum = 0; let aSum = 0; let nq = 0; let dsc = 0; let e = 0;
    for (let i = 0; i + 1 < q.length; i++) {
      const hi = q[i]; const lo = q[i + 1];
      const nl = periodDays(b, lo, hi, f);
      dcSum += dayCount(Math.max(iss, lo), hi, b) / nl;
      const a0 = Math.max(iss, lo); const a1 = Math.min(s, hi);
      if (a1 > a0) aSum += dayCount(a0, a1, b) / nl;
      if (s >= lo && s < hi) { nq = i; dsc = dayCount(s, hi, b); e = nl; }
    }
    let n = 0;
    while (addMonths(first, step * (n + 1), eom) <= m + 0.5) n++;
    const c = (100 * rate) / f;
    const v = 1 + yld / f;
    const x = nq + dsc / e;
    let p = red / v ** (n + x) + (c * dcSum) / v ** x - c * aSum;
    for (let k = 1; k <= n; k++) p += c / v ** (k + x);
    return p;
  }
  function oddLastParts(s, m, last, f, b) {
    const step = 12 / f; const eom = isMonthEnd(last);
    let dc = 0; let a = 0; let dsc = 0;
    for (let i = 0; ; i++) {
      const lo = addMonths(last, step * i, eom); const hi = addMonths(last, step * (i + 1), eom);
      if (lo >= m) break;
      const nl = periodDays(b, lo, hi, f);
      dc += dayCount(lo, Math.min(m, hi), b) / nl;
      if (s > lo) a += dayCount(lo, Math.min(s, hi, m), b) / nl;
      const d0 = Math.max(s, lo); const d1 = Math.min(m, hi);
      if (d1 > d0) dsc += dayCount(d0, d1, b) / nl;
    }
    return { dc, a, dsc };
  }
  const oddArgs = (vals, order) => { const t = vals.map((v) => Math.trunc(v)); return order(t); };
  Object.assign(D, {
    ODDFPRICE: fnum((s, m, iss, first, rate, yld, red, freq, basis) => {
      const [S, M, I, Fc] = oddArgs([s, m, iss, first], (t) => t); const f = Math.trunc(freq); const b = Math.trunc(basis);
      if (!(M > Fc && Fc > S && S > I) || rate < 0 || yld < 0 || red <= 0 || !okFreq(f) || !okBasis(b)) return NUM();
      return oddFirst(S, M, I, Fc, rate, yld, red, f, b);
    }, [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 0]),
    ODDFYIELD: fnum((s, m, iss, first, rate, pr, red, freq, basis) => {
      const [S, M, I, Fc] = oddArgs([s, m, iss, first], (t) => t); const f = Math.trunc(freq); const b = Math.trunc(basis);
      if (!(M > Fc && Fc > S && S > I) || rate < 0 || pr <= 0 || red <= 0 || !okFreq(f) || !okBasis(b)) return NUM();
      return solve((y) => oddFirst(S, M, I, Fc, rate, y, red, f, b), pr, rate || 0.05);
    }, [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 0]),
    ODDLPRICE: fnum((s, m, last, rate, yld, red, freq, basis) => {
      const [S, M, L] = oddArgs([s, m, last], (t) => t); const f = Math.trunc(freq); const b = Math.trunc(basis);
      if (!(M > S && S > L) || rate < 0 || yld < 0 || red <= 0 || !okFreq(f) || !okBasis(b)) return NUM();
      const { dc, a, dsc } = oddLastParts(S, M, L, f, b);
      const c = (100 * rate) / f;
      return (red + dc * c) / (1 + dsc * (yld / f)) - a * c;
    }, [undefined, undefined, undefined, undefined, undefined, undefined, undefined, 0]),
    ODDLYIELD: fnum((s, m, last, rate, pr, red, freq, basis) => {
      const [S, M, L] = oddArgs([s, m, last], (t) => t); const f = Math.trunc(freq); const b = Math.trunc(basis);
      if (!(M > S && S > L) || rate < 0 || pr <= 0 || red <= 0 || !okFreq(f) || !okBasis(b)) return NUM();
      const { dc, a, dsc } = oddLastParts(S, M, L, f, b);
      const c = (100 * rate) / f;
      const lead = pr + a * c;
      return ((red + dc * c - lead) / lead) * (f / dsc);
    }, [undefined, undefined, undefined, undefined, undefined, undefined, undefined, 0]),
  });

  // ───────────────────────── Bessel functions (numerical integrals of their integral forms)

  /** Composite Simpson over [a, b] with n (even) steps. */
  function simpson(fn, a, b, n) {
    const hh = (b - a) / n;
    let s = fn(a) + fn(b);
    for (let i = 1; i < n; i++) s += fn(a + i * hh) * (i % 2 ? 4 : 2);
    return (s * hh) / 3;
  }
  /** Trapezoid over [0, π] (spectrally accurate for these even periodic integrands). */
  function trap(fn, n) {
    const hh = Math.PI / n;
    let s = (fn(0) + fn(Math.PI)) / 2;
    for (let i = 1; i < n; i++) s += fn(i * hh);
    return s * hh;
  }
  const besselJ = (x, n) => trap((t) => Math.cos(n * t - x * Math.sin(t)), Math.max(400, Math.ceil(4 * Math.abs(x) + 8 * n + 64))) / Math.PI;
  const besselI = (x, n) => trap((t) => Math.exp(x * Math.cos(t)) * Math.cos(n * t), Math.max(400, Math.ceil(4 * Math.abs(x) + 8 * n + 64))) / Math.PI;
  /** Where e^(n t − x sinh t) (or e^(n t − x cosh t)) has fallen below e^−60. */
  const tailEnd = (x, n, fn) => { let t = 1; while (n * t - x * fn(t) > -60 && t < 50) t += 0.5; return t; };
  function besselY(x, n) {
    const a = simpson((t) => Math.sin(x * Math.sin(t) - n * t), 0, Math.PI, 4000) / Math.PI;
    const T = tailEnd(x, n, Math.sinh);
    const sign = n % 2 ? -1 : 1;
    const b = simpson((t) => (Math.exp(n * t) + sign * Math.exp(-n * t)) * Math.exp(-x * Math.sinh(t)), 0, T, 8000) / Math.PI;
    return a - b;
  }
  const besselK = (x, n) => simpson((t) => Math.exp(-x * Math.cosh(t)) * Math.cosh(n * t), 0, tailEnd(x, n, Math.cosh), 8000);
  Object.assign(D, {
    BESSELJ: fnum((x, n) => { const k = Math.trunc(n); return k < 0 ? NUM() : besselJ(x, k); }),
    BESSELI: fnum((x, n) => { const k = Math.trunc(n); return k < 0 ? NUM() : besselI(x, k); }),
    BESSELY: fnum((x, n) => { const k = Math.trunc(n); return k < 0 || x <= 0 ? NUM() : besselY(x, k); }),
    BESSELK: fnum((x, n) => { const k = Math.trunc(n); return k < 0 || x <= 0 ? NUM() : besselK(x, k); }),
  });

  // ───────────────────────── complex numbers ("3+4i" text)

  const fmt15 = (x) => { const r = Number(x.toPrecision(15)); return Object.is(r, -0) ? '0' : String(r).toUpperCase(); };
  /** Parses a complex number (text "a+bi" / "a-bj", or a number) → { re, im, unit } or an error. */
  function cplx(v) {
    if (isError(v)) return v;
    if (typeof v === 'number') return { re: v, im: 0, unit: null };
    if (typeof v === 'boolean') return VAL();
    const s = String(v ?? '').trim();
    if (s === '') return { re: 0, im: 0, unit: null };
    const nm = '(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
    let m = new RegExp(`^([+-]?${nm})$`).exec(s);
    if (m) return { re: Number(m[1]), im: 0, unit: null };
    m = new RegExp(`^([+-]?(?:${nm})?)([ij])$`).exec(s);
    if (m) return { re: 0, im: m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : Number(m[1]), unit: m[2] };
    m = new RegExp(`^([+-]?${nm})([+-](?:${nm})?)([ij])$`).exec(s);
    if (m) return { re: Number(m[1]), im: m[2] === '+' ? 1 : m[2] === '-' ? -1 : Number(m[2]), unit: m[3] };
    return NUM();
  }
  function cplxText(re, im, unit = 'i') {
    if (!Number.isFinite(re) || !Number.isFinite(im)) return NUM();
    const r = Number(re.toPrecision(15)); const i = Number(im.toPrecision(15));
    if (i === 0) return fmt15(r);
    const coef = i === 1 ? '' : i === -1 ? '-' : fmt15(i);
    if (r === 0) return `${coef}${unit}`;
    return `${fmt15(r)}${i > 0 ? '+' : ''}${coef}${unit}`;
  }
  /** The unit of the inputs ("i" unless one says "j"; mixed → error). */
  function unitOf(zs) {
    const units = new Set(zs.map((z) => z.unit).filter(Boolean));
    if (units.size > 1) return null;
    return [...units][0] ?? 'i';
  }
  const cmul = (a, b) => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
  const cdiv = (a, b) => { const d = b.re * b.re + b.im * b.im; return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d }; };
  const cexp = (z) => ({ re: Math.exp(z.re) * Math.cos(z.im), im: Math.exp(z.re) * Math.sin(z.im) });
  const cln = (z) => ({ re: Math.log(Math.hypot(z.re, z.im)), im: Math.atan2(z.im, z.re) });
  const csin = (z) => ({ re: Math.sin(z.re) * Math.cosh(z.im), im: Math.cos(z.re) * Math.sinh(z.im) });
  const ccos = (z) => ({ re: Math.cos(z.re) * Math.cosh(z.im), im: -Math.sin(z.re) * Math.sinh(z.im) });
  const csinh = (z) => ({ re: Math.sinh(z.re) * Math.cos(z.im), im: Math.cosh(z.re) * Math.sin(z.im) });
  const ccosh = (z) => ({ re: Math.cosh(z.re) * Math.cos(z.im), im: Math.sinh(z.re) * Math.sin(z.im) });
  const ONE = { re: 1, im: 0 };
  const isZero = (z) => z.re === 0 && z.im === 0;
  /** A complex function of one argument; `fn` gets { re, im } and returns one, a number, or an error. */
  const c1 = (fn, { zeroError = null } = {}) => ([a]) => {
    const z = cplx(scalar(a));
    if (isError(z)) return z;
    if (zeroError && isZero(z)) return err(zeroError);
    const out = fn(z);
    if (isError(out)) return out;
    return typeof out === 'number' ? (Number.isFinite(out) ? out : NUM()) : cplxText(out.re, out.im, z.unit ?? 'i');
  };
  Object.assign(D, {
    COMPLEX: ([a, b, suffix]) => {
      const re = num(scalar(a)); const im = num(scalar(b));
      if (isError(re)) return re; if (isError(im)) return im;
      const u = missing(suffix) ? 'i' : text(scalar(suffix));
      if (isError(u)) return u;
      if (u !== 'i' && u !== 'j' && u !== '') return VAL();
      return cplxText(re, im, u || 'i');
    },
    IMREAL: c1((z) => z.re),
    IMAGINARY: c1((z) => z.im),
    IMABS: c1((z) => Math.hypot(z.re, z.im)),
    IMARGUMENT: c1((z) => Math.atan2(z.im, z.re), { zeroError: '#DIV/0!' }),
    IMCONJUGATE: c1((z) => ({ re: z.re, im: -z.im })),
    IMEXP: c1(cexp),
    IMLN: c1(cln, { zeroError: '#NUM!' }),
    IMLOG10: c1((z) => { const l = cln(z); return { re: l.re / Math.LN10, im: l.im / Math.LN10 }; }, { zeroError: '#NUM!' }),
    IMLOG2: c1((z) => { const l = cln(z); return { re: l.re / Math.LN2, im: l.im / Math.LN2 }; }, { zeroError: '#NUM!' }),
    IMSQRT: c1((z) => { const r = Math.sqrt(Math.hypot(z.re, z.im)); const t = Math.atan2(z.im, z.re) / 2; return { re: r * Math.cos(t), im: r * Math.sin(t) }; }),
    IMSIN: c1(csin),
    IMCOS: c1(ccos),
    IMTAN: c1((z) => { const d = Math.cos(2 * z.re) + Math.cosh(2 * z.im); return { re: Math.sin(2 * z.re) / d, im: Math.sinh(2 * z.im) / d }; }),
    IMCOT: c1((z) => cdiv(ccos(z), csin(z)), { zeroError: '#NUM!' }),
    IMSEC: c1((z) => cdiv(ONE, ccos(z))),
    IMCSC: c1((z) => cdiv(ONE, csin(z)), { zeroError: '#NUM!' }),
    IMSINH: c1(csinh),
    IMCOSH: c1(ccosh),
    IMSECH: c1((z) => cdiv(ONE, ccosh(z))),
    IMCSCH: c1((z) => cdiv(ONE, csinh(z)), { zeroError: '#NUM!' }),
    IMPOWER: ([a, p]) => {
      const z = cplx(scalar(a)); if (isError(z)) return z;
      const n = num(scalar(p)); if (isError(n)) return n;
      if (isZero(z)) return n > 0 ? '0' : NUM();
      const r = Math.hypot(z.re, z.im) ** n; const t = Math.atan2(z.im, z.re) * n;
      return cplxText(r * Math.cos(t), r * Math.sin(t), z.unit ?? 'i');
    },
    IMSUB: ([a, b]) => { const x = cplx(scalar(a)); const y = cplx(scalar(b)); if (isError(x)) return x; if (isError(y)) return y; const u = unitOf([x, y]); return u ? cplxText(x.re - y.re, x.im - y.im, u) : VAL(); },
    IMDIV: ([a, b]) => { const x = cplx(scalar(a)); const y = cplx(scalar(b)); if (isError(x)) return x; if (isError(y)) return y; if (isZero(y)) return NUM(); const u = unitOf([x, y]); if (!u) return VAL(); const q = cdiv(x, y); return cplxText(q.re, q.im, u); },
    IMSUM: (args) => { const zs = []; for (const a of args) for (const v of cells(a)) { if (blank(v) && a?.range) continue; const z = cplx(v); if (isError(z)) return z; zs.push(z); } const u = unitOf(zs); if (!u) return VAL(); return cplxText(zs.reduce((s, z) => s + z.re, 0), zs.reduce((s, z) => s + z.im, 0), u); },
    IMPRODUCT: (args) => { const zs = []; for (const a of args) for (const v of cells(a)) { if (blank(v) && a?.range) continue; const z = cplx(v); if (isError(z)) return z; zs.push(z); } const u = unitOf(zs); if (!u) return VAL(); const p = zs.reduce(cmul, ONE); return cplxText(p.re, p.im, u); },
  });

  // ───────────────────────── double-byte text

  const chars = (s) => Array.from(s);
  /** Bytes of a character in a double-byte character set: 2 for wide characters, 1 for ASCII and half-width kana. */
  const bytesOf = (ch) => { const c = ch.codePointAt(0); return c <= 0x7f || (c >= 0xff61 && c <= 0xff9f) ? 1 : 2; };
  const lenB = (s) => chars(s).reduce((n, ch) => n + bytesOf(ch), 0);
  /** The bytes [from, to) of a text as characters; a character cut in half becomes a space. */
  function sliceB(s, from, to) {
    let out = ''; let pos = 0;
    for (const ch of chars(s)) {
      const w = bytesOf(ch); const end = pos + w;
      if (pos >= from && end <= to) out += ch;
      else if (end > from && pos < to) out += ' ';
      pos = end;
      if (pos >= to) break;
    }
    return out;
  }
  const charToByte = (s, idx) => lenB(chars(s).slice(0, idx).join(''));
  function byteToChar(s, b) { let pos = 0; const cs = chars(s); for (let i = 0; i < cs.length; i++) { if (pos >= b) return i; pos += bytesOf(cs[i]); } return cs.length; }
  const tx = (a) => text(scalar(a));
  Object.assign(D, {
    LENB: ([a]) => { const s = tx(a); return isError(s) ? s : lenB(s); },
    LEFTB: ([a, n]) => { const s = tx(a); const k = optNum(n, 1); if (isError(s)) return s; if (isError(k)) return k; return k < 0 ? VAL() : sliceB(s, 0, Math.trunc(k)); },
    RIGHTB: ([a, n]) => { const s = tx(a); const k = optNum(n, 1); if (isError(s)) return s; if (isError(k)) return k; if (k < 0) return VAL(); const L = lenB(s); return sliceB(s, Math.max(0, L - Math.trunc(k)), L); },
    MIDB: ([a, st, n]) => { const s = tx(a); const b = num(scalar(st)); const k = num(scalar(n)); if (isError(s)) return s; if (isError(b)) return b; if (isError(k)) return k; if (b < 1 || k < 0) return VAL(); return sliceB(s, Math.trunc(b) - 1, Math.trunc(b) - 1 + Math.trunc(k)); },
    REPLACEB: ([a, st, n, nw]) => { const s = tx(a); const b = num(scalar(st)); const k = num(scalar(n)); const t = tx(nw); const e = [s, b, k, t].find(isError); if (e) return e; if (b < 1 || k < 0) return VAL(); const L = lenB(s); return sliceB(s, 0, Math.trunc(b) - 1) + t + sliceB(s, Math.trunc(b) - 1 + Math.trunc(k), L); },
    FINDB: ([f, w, st]) => { const within = tx(w); if (isError(within)) return within; const b = optNum(st, 1); if (isError(b)) return b; if (b < 1 || b > lenB(within) + 1) return VAL(); const pos = F.FIND([f, w, byteToChar(within, Math.trunc(b) - 1) + 1]); return isError(pos) ? pos : charToByte(within, pos - 1) + 1; },
    SEARCHB: ([f, w, st]) => { const within = tx(w); if (isError(within)) return within; const b = optNum(st, 1); if (isError(b)) return b; if (b < 1 || b > lenB(within) + 1) return VAL(); const pos = F.SEARCH([f, w, byteToChar(within, Math.trunc(b) - 1) + 1]); return isError(pos) ? pos : charToByte(within, pos - 1) + 1; },
  });

  // Full-width ↔ half-width (ASC / JIS / DBCS).
  const KANA_HALF = new Map();
  for (let c = 0xff61; c <= 0xff9f; c++) {
    const hch = String.fromCharCode(c);
    const full = hch.normalize('NFKC');
    if (full !== hch && full.length === 1) KANA_HALF.set(full, hch);
    for (const mark of ['ﾞ', 'ﾟ']) { const v = (hch + mark).normalize('NFKC'); if (v.length === 1 && v !== hch) KANA_HALF.set(v, hch + mark); }
  }
  const toHalf = (s) => chars(s).map((ch) => { const c = ch.codePointAt(0); if (c >= 0xff01 && c <= 0xff5e) return String.fromCharCode(c - 0xfee0); if (c === 0x3000) return ' '; return KANA_HALF.get(ch) ?? ch; }).join('');
  const toFull = (s) => {
    let out = '';
    const cs = chars(s);
    for (let i = 0; i < cs.length; i++) {
      const ch = cs[i]; const c = ch.codePointAt(0);
      if (c >= 0x21 && c <= 0x7e) out += String.fromCharCode(c + 0xfee0);
      else if (c === 0x20) out += '　';
      else if (c >= 0xff61 && c <= 0xff9f) {
        const next = cs[i + 1];
        const both = next === 'ﾞ' || next === 'ﾟ' ? (ch + next).normalize('NFKC') : '';
        if (both.length === 1) { out += both; i++; } else out += ch.normalize('NFKC');
      } else out += ch;
    }
    return out;
  };
  Object.assign(D, {
    ASC: ([a]) => { const s = tx(a); return isError(s) ? s : toHalf(s); },
    JIS: ([a]) => { const s = tx(a); return isError(s) ? s : toFull(s); },
    DBCS: ([a]) => { const s = tx(a); return isError(s) ? s : toFull(s); },
    PHONETIC: ([a]) => { const v = a && a.range ? a.values[0]?.[0] : a; return isError(v) ? v : text(v ?? ''); },
  });

  // BAHTTEXT: a number as Thai words with "baht" (and satang).
  const TH = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
  const TH_POS = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
  function thaiBelowMillion(n) {
    const ds = String(n).split('').map(Number).reverse();
    let out = '';
    for (let p = ds.length - 1; p >= 0; p--) {
      const d = ds[p];
      if (d === 0) continue;
      if (p === 1 && d === 1) out += 'สิบ';
      else if (p === 1 && d === 2) out += 'ยี่สิบ';
      else if (p === 0 && d === 1 && ds.length > 1 && ds.slice(1).some((x) => x)) out += 'เอ็ด';
      else out += TH[d] + TH_POS[p];
    }
    return out;
  }
  function thaiNumber(n) {
    if (n === 0) return TH[0];
    const parts = [];
    let rest = n;
    while (rest > 0) { parts.push(rest % 1000000); rest = Math.floor(rest / 1000000); }
    let out = '';
    for (let i = parts.length - 1; i >= 0; i--) {
      if (parts[i]) out += thaiBelowMillion(parts[i]);
      if (i > 0) out += 'ล้าน';
    }
    return out;
  }
  D.BAHTTEXT = fnum((x) => {
    const neg = x < 0;
    const cents = Math.round(Math.abs(x) * 100);
    const baht = Math.floor(cents / 100); const satang = cents % 100;
    let out = '';
    if (baht > 0) out += `${thaiNumber(baht)}บาท`;
    if (satang > 0) out += `${thaiNumber(satang)}สตางค์`;
    else out += baht > 0 ? 'ถ้วน' : 'ศูนย์บาทถ้วน';
    return (neg ? 'ลบ' : '') + out;
  });

  // EUROCONVERT: the fixed conversion rates of the currencies the euro replaced.
  const EURO = { EUR: [1, 2], BEF: [40.3399, 0], LUF: [40.3399, 0], DEM: [1.95583, 2], ESP: [166.386, 0], FRF: [6.55957, 2], IEP: [0.787564, 2], ITL: [1936.27, 0], NLG: [2.20371, 2], ATS: [13.7603, 2], PTE: [200.482, 2], FIM: [5.94573, 2], GRD: [340.75, 2], SIT: [239.64, 2], CYP: [0.585274, 2], MTL: [0.4293, 2], SKK: [30.126, 2], EEK: [15.6466, 2], LVL: [0.702804, 2], LTL: [3.4528, 2], HRK: [7.5345, 2] };
  D.EUROCONVERT = ([n, src, dst, full, tri]) => {
    const x = num(scalar(n)); if (isError(x)) return x;
    const a = tx(src); const b = tx(dst); if (isError(a)) return a; if (isError(b)) return b;
    const from = EURO[a.toUpperCase()]; const to = EURO[b.toUpperCase()];
    if (!from || !to) return VAL();
    const fullP = missing(full) ? false : bool(scalar(full));
    if (isError(fullP)) return fullP;
    let eur = x / from[0];
    if (!missing(tri)) { const t = num(scalar(tri)); if (isError(t)) return t; if (t < 3) return VAL(); eur = Number(eur.toFixed(Math.trunc(t))); }
    const out = eur * to[0];
    return fullP ? out : Number(out.toFixed(to[1]));
  };

  // ───────────────────────── exponential-smoothing forecasts (additive error, trend and season)

  /** A timeline and its values as a regular series (step = the smallest gap; missing points filled). */
  function series(values, timeline, completion = 1, aggregation = 1) {
    const ys = cells(values); const ts = cells(timeline);
    if (ys.length !== ts.length || ys.length < 3) return NUM();
    const pts = [];
    for (let i = 0; i < ts.length; i++) {
      if (blank(ts[i])) continue;
      const t = num(ts[i]); if (isError(t)) return VAL();
      const y = blank(ys[i]) ? null : num(ys[i]); if (isError(y)) return VAL();
      pts.push([t, y]);
    }
    pts.sort((p, q) => p[0] - q[0]);
    const groups = new Map();
    for (const [t, y] of pts) { if (!groups.has(t)) groups.set(t, []); if (y != null) groups.get(t).push(y); }
    const agg = (xs) => {
      if (!xs.length) return null;
      switch (aggregation) {
        case 2: case 3: return xs.length;
        case 4: return Math.max(...xs);
        case 5: { const s = [...xs].sort((p, q) => p - q); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
        case 6: return Math.min(...xs);
        case 7: return xs.reduce((p, q) => p + q, 0);
        default: return xs.reduce((p, q) => p + q, 0) / xs.length;
      }
    };
    const keys = [...groups.keys()];
    let step = Infinity;
    for (let i = 1; i < keys.length; i++) step = Math.min(step, keys[i] - keys[i - 1]);
    if (!Number.isFinite(step) || step <= 0) return NUM();
    const start = keys[0];
    const n = Math.round((keys[keys.length - 1] - start) / step) + 1;
    if (n > 10000) return NUM();
    const out = Array(n).fill(null);
    for (const k of keys) { const i = Math.round((k - start) / step); if (Math.abs(start + i * step - k) > step * 1e-6) return NUM(); out[i] = agg(groups.get(k)); }
    for (let i = 0; i < n; i++) {
      if (out[i] != null) continue;
      if (completion === 0) { out[i] = 0; continue; }
      let a = i - 1; while (a >= 0 && out[a] == null) a--;
      let b = i + 1; while (b < n && out[b] == null) b++;
      out[i] = a < 0 ? out[b] : b >= n ? out[a] : out[a] + ((out[b] - out[a]) * (i - a)) / (b - a);
    }
    return { ys: out, start, step };
  }
  /** The season length that best explains the series (autocorrelation peak), 1 for none. */
  function detectSeason(ys) {
    const n = ys.length;
    const m = ys.reduce((a, b) => a + b, 0) / n;
    // Detrended (linear) values.
    let sx = 0; let sxy = 0;
    for (let i = 0; i < n; i++) { sx += (i - (n - 1) / 2) ** 2; sxy += (i - (n - 1) / 2) * (ys[i] - m); }
    const slope = sx ? sxy / sx : 0;
    const d = ys.map((y, i) => y - m - slope * (i - (n - 1) / 2));
    const v = d.reduce((a, b) => a + b * b, 0);
    if (!v) return 1;
    let best = 1; let bestR = 0.3;
    for (let lag = 2; lag <= Math.floor(n / 2); lag++) {
      let s = 0; for (let i = lag; i < n; i++) s += d[i] * d[i - lag];
      const r = s / v;
      if (r > bestR + 1e-9) { best = lag; bestR = r; }
    }
    return best;
  }
  /** Fits additive Holt-Winters to `ys` with season `L` (1 = none): parameters by search, one-step errors. */
  function fitEts(ys, L) {
    const n = ys.length;
    const run = (alpha, beta, gamma) => {
      let level; let trend; const season = Array(Math.max(L, 1)).fill(0);
      if (L > 1 && n >= 2 * L) {
        const m1 = ys.slice(0, L).reduce((a, b) => a + b, 0) / L;
        const m2 = ys.slice(L, 2 * L).reduce((a, b) => a + b, 0) / L;
        // The first season's mean sits at its middle: the level just before the first point is one step earlier.
        trend = (m2 - m1) / L; level = m1 - ((L + 1) / 2) * trend;
        for (let i = 0; i < L; i++) season[i] = ys[i] - (m1 + (i - (L - 1) / 2) * trend);
      } else { trend = ys[1] - ys[0]; level = ys[0] - trend; }
      let sse = 0; let sae = 0; let sape = 0; const errs = [];
      for (let t = 0; t < n; t++) {
        const s = L > 1 ? season[t % L] : 0;
        const f = level + trend + s;
        const e = ys[t] - f;
        if (t > 0) { sse += e * e; sae += Math.abs(e); sape += Math.abs(ys[t]) + Math.abs(f) ? (2 * Math.abs(e)) / (Math.abs(ys[t]) + Math.abs(f)) : 0; errs.push(e); }
        const prev = level;
        level = alpha * (ys[t] - s) + (1 - alpha) * (level + trend);
        trend = beta * (level - prev) + (1 - beta) * trend;
        if (L > 1) season[t % L] = gamma * (ys[t] - level) + (1 - gamma) * s;
      }
      return { alpha, beta, gamma, level, trend, season, sse, sae, sape, errs };
    };
    let best = null;
    const grid9 = [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 0.95];
    for (const a of grid9) for (const b of [0.001, 0.05, 0.1, 0.2, 0.4]) for (const g of L > 1 ? [0.001, 0.1, 0.25, 0.5] : [0]) {
      const r = run(a, b, g);
      if (!best || r.sse < best.sse) best = r;
    }
    // Refine around the best point.
    let step = 0.05;
    for (let it = 0; it < 40; it++) {
      let moved = false;
      for (const [da, db, dg] of [[step, 0, 0], [-step, 0, 0], [0, step, 0], [0, -step, 0], [0, 0, step], [0, 0, -step]]) {
        const a = Math.min(0.999, Math.max(0.001, best.alpha + da)); const b = Math.min(0.999, Math.max(0.001, best.beta + db)); const g = L > 1 ? Math.min(0.999, Math.max(0.001, best.gamma + dg)) : 0;
        const r = run(a, b, g);
        if (r.sse < best.sse - 1e-12) { best = r; moved = true; }
      }
      if (!moved) step /= 2;
      if (step < 1e-4) break;
    }
    return { ...best, L, n };
  }
  const forecastAt = (fit, h) => fit.level + h * fit.trend + (fit.L > 1 ? fit.season[(fit.n + h - 1) % fit.L] : 0);
  /** Reads the common arguments of the FORECAST.ETS functions → { fit, start, step } or an error. */
  function etsArgs(values, timeline, seasonality, completion, aggregation) {
    const comp = optNum(completion, 1); const ag = optNum(aggregation, 1); const sea = optNum(seasonality, 1);
    const e = [comp, ag, sea].find(isError); if (e) return e;
    const s = series(values, timeline, Math.trunc(comp), Math.trunc(ag));
    if (isError(s)) return s;
    if (sea < 0 || sea > 8760) return NUM();
    const L = Math.trunc(sea) === 1 ? detectSeason(s.ys) : Math.trunc(sea) === 0 ? 1 : Math.trunc(sea);
    if (L > s.ys.length / 2 && L > 1) return NUM();
    return { fit: fitEts(s.ys, L), start: s.start, step: s.step };
  }
  Object.assign(D, {
    'FORECAST.ETS': ([target, values, timeline, seasonality, completion, aggregation]) => {
      const x = etsArgs(values, timeline, seasonality, completion, aggregation); if (isError(x)) return x;
      const t = num(scalar(target)); if (isError(t)) return t;
      const last = x.start + (x.fit.n - 1) * x.step;
      if (t < x.start) return NUM();
      const hh = (t - last) / x.step;
      if (hh <= 0) { const i = Math.round((t - x.start) / x.step); return i < x.fit.n ? cells(values)[i] ?? forecastAt(x.fit, hh) : forecastAt(x.fit, 1); }
      // Between steps: interpolate the forecasts of the steps around.
      const lo = Math.floor(hh); const hi = Math.ceil(hh);
      const a = lo === 0 ? x.fit.level + (x.fit.L > 1 ? x.fit.season[(x.fit.n - 1) % x.fit.L] : 0) : forecastAt(x.fit, lo);
      return lo === hi ? forecastAt(x.fit, hi) : a + (forecastAt(x.fit, hi) - a) * (hh - lo);
    },
    'FORECAST.ETS.CONFINT': ([target, values, timeline, conf, seasonality, completion, aggregation]) => {
      const x = etsArgs(values, timeline, seasonality, completion, aggregation); if (isError(x)) return x;
      const t = num(scalar(target)); if (isError(t)) return t;
      const c = optNum(conf, 0.95); if (isError(c)) return c;
      if (c <= 0 || c >= 1) return NUM();
      const hh = Math.max(1, Math.ceil((t - (x.start + (x.fit.n - 1) * x.step)) / x.step));
      const sigma = Math.sqrt(x.fit.sse / Math.max(1, x.fit.errs.length));
      const z = F['NORM.S.INV']([(1 + c) / 2]);
      const { alpha, beta, gamma, L } = x.fit;
      let vsum = 1;
      for (let j = 1; j < hh; j++) vsum += (alpha + alpha * beta * j + (L > 1 && j % L === 0 ? gamma * (1 - alpha) : 0)) ** 2;
      return z * sigma * Math.sqrt(vsum);
    },
    'FORECAST.ETS.SEASONALITY': ([values, timeline, completion, aggregation]) => {
      const comp = optNum(completion, 1); const ag = optNum(aggregation, 1);
      const e = [comp, ag].find(isError); if (e) return e;
      const s = series(values, timeline, Math.trunc(comp), Math.trunc(ag));
      return isError(s) ? s : detectSeason(s.ys);
    },
    'FORECAST.ETS.STAT': ([values, timeline, type, seasonality, completion, aggregation]) => {
      const x = etsArgs(values, timeline, seasonality, completion, aggregation); if (isError(x)) return x;
      const k = num(scalar(type)); if (isError(k)) return k;
      const f = x.fit; const m = Math.max(1, f.errs.length);
      const naive = f.n > 1 ? cells(values).slice(1).reduce((s, v, i) => s + Math.abs(num(v) - num(cells(values)[i])), 0) / (f.n - 1) : 1;
      switch (Math.trunc(k)) {
        case 1: return f.alpha;
        case 2: return f.beta;
        case 3: return f.gamma;
        case 4: return naive ? f.sae / m / naive : 0;
        case 5: return f.sape / m;
        case 6: return f.sae / m;
        case 7: return Math.sqrt(f.sse / m);
        case 8: return x.step;
        default: return NUM();
      }
    },
  });

  // Old names of the standard normal functions.
  D.NORMSDIST = ([z]) => F['NORM.S.DIST']([z, true]);
  D.NORMSINV = ([p]) => F['NORM.S.INV']([p]);

  // ───────────────────────── XML (FILTERXML)

  /** Evaluates an XPath subset — /a/b, //b, *, @attr, text(), [n], [last()], [@a='v'], [name='v'] — on a tree. */
  function xpath(root, path) {
    const steps = [];
    const re = /(\/\/?)([^/[]+)((?:\[[^\]]*\])*)/g;
    let m; let p = path.trim();
    if (!p.startsWith('/')) p = `/${p}`;
    let consumed = 0;
    while ((m = re.exec(p))) {
      if (m.index !== consumed) return null;
      consumed = re.lastIndex;
      const preds = [...m[3].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1].trim());
      steps.push({ deep: m[1] === '//', test: m[2].trim(), preds });
    }
    if (consumed !== p.length || !steps.length) return null;
    const elems = (n) => (n.children ?? []).filter((c) => c.name);
    const descendants = (n, out = []) => { for (const c of elems(n)) { out.push(c); descendants(c, out); } return out; };
    const nodeText = (n) => (n.attrValue != null ? n.attrValue : n.text != null ? n.text : (n.children ?? []).map(nodeText).join(''));
    let set = [root];
    for (const st of steps) {
      const next = [];
      for (const n of set) {
        if (st.test.startsWith('@')) {
          const name = st.test.slice(1);
          const pool = st.deep ? [n, ...descendants(n)] : [n];
          for (const e of pool) for (const [k, v] of Object.entries(e.attrs ?? {})) if (name === '*' || localName(k) === name) next.push({ attrValue: v });
          continue;
        }
        if (st.test === 'text()') { for (const c of n.children ?? []) if (c.text != null && c.text.trim() !== '') next.push({ text: c.text }); continue; }
        const pool = st.deep ? descendants(n) : elems(n);
        // Predicates apply per parent for a positional index.
        const byParent = st.deep ? groupByParent(n, st.test) : [pool.filter((e) => st.test === '*' || localName(e.name) === st.test)];
        for (const group of byParent) next.push(...applyPreds(group, st.preds, nodeText));
      }
      set = next;
    }
    return set.map(nodeText);
    function groupByParent(top, test) {
      const out = [];
      const walk = (n) => { const kids = elems(n).filter((e) => test === '*' || localName(e.name) === test); if (kids.length) out.push(kids); for (const c of elems(n)) walk(c); };
      walk(top);
      return out;
    }
  }
  function applyPreds(list, preds, nodeText) {
    let out = list;
    for (const pr of preds) {
      if (/^\d+$/.test(pr)) { out = out[Number(pr) - 1] ? [out[Number(pr) - 1]] : []; continue; }
      if (pr === 'last()') { out = out.length ? [out[out.length - 1]] : []; continue; }
      const m = /^(@?)([\w:.-]+)\s*(=|!=)\s*(['"])(.*)\4$/.exec(pr);
      if (m) {
        out = out.filter((e) => {
          const v = m[1] ? Object.entries(e.attrs ?? {}).find(([k]) => localName(k) === m[2])?.[1] : (e.children ?? []).filter((c) => c.name && localName(c.name) === m[2]).map(nodeText)[0];
          return m[3] === '=' ? v === m[5] : v !== m[5];
        });
        continue;
      }
      const has = /^(@?)([\w:.-]+)$/.exec(pr);
      if (has) { out = out.filter((e) => (has[1] ? Object.keys(e.attrs ?? {}).some((k) => localName(k) === has[2]) : (e.children ?? []).some((c) => c.name && localName(c.name) === has[2]))); continue; }
      return [];
    }
    return out;
  }
  D.FILTERXML = ([xml, path]) => {
    const s = tx(xml); const p = tx(path);
    if (isError(s)) return s; if (isError(p)) return p;
    if (!/^\s*</.test(s)) return VAL();
    let root;
    try { root = parseXml(s); } catch { return VAL(); }
    const found = xpath(root, p);
    if (!found) return VAL();
    if (!found.length) return VAL();
    const vals = found.map((v) => { const n = Number(v); return v.trim() !== '' && Number.isFinite(n) ? n : v; });
    return vals.length === 1 ? vals[0] : arrayOf(vals.map((v) => [v]));
  };

  // ───────────────────────── pictures in cells

  D.IMAGE = ([src, alt, sizing, height, width]) => {
    const s = tx(src); if (isError(s)) return s;
    if (!/^(https?:|data:image\/)/i.test(s.trim())) return VAL();
    const a = missing(alt) ? '' : tx(alt); if (isError(a)) return a;
    const z = optNum(sizing, 0); if (isError(z)) return z;
    const k = Math.trunc(z);
    if (k < 0 || k > 3) return VAL();
    const hh = optNum(height, null); const w = optNum(width, null);
    if (isError(hh)) return hh; if (isError(w)) return w;
    if (k === 3 && (hh == null || hh <= 0) && (w == null || w <= 0)) return VAL();
    return IMAGE_PREFIX + JSON.stringify({ src: s.trim(), alt: a, sizing: k, height: hh, width: w });
  };

  // ───────────────────────── sheet information

  D.SHEET = ([v], ctx) => {
    const info = h.bookInfo();
    const names = info.names ?? [];
    if (missing(v)) { const i = names.findIndex((n) => n.toUpperCase() === String(info.current ?? '').toUpperCase()); return i >= 0 ? i + 1 : 1; }
    if (v && v.range) { const name = v.sheet ?? info.current; const i = names.findIndex((n) => n.toUpperCase() === String(name ?? '').toUpperCase()); return i >= 0 ? i + 1 : 1; }
    const s = text(v); if (isError(s)) return s;
    const i = names.findIndex((n) => n.toUpperCase() === s.toUpperCase());
    return i >= 0 ? i + 1 : NA();
  };
  D.SHEETS = ([v]) => {
    if (missing(v)) return Math.max(1, (h.bookInfo().names ?? []).length);
    if (v && v.range) return v.sheets ?? 1;
    return isError(v) ? v : VAL();
  };

  // ───────────────────────── pivot tables (GETPIVOTDATA)

  /** Reads a whole sheet (own or other) as a get(r, c) and its size. */
  function sheetReader(ref, ctx) {
    if (ref.sheet) { const s = ctx.book?.(ref.sheet); return s ? { get: s.get, rows: s.rows, cols: s.cols } : null; }
    const b = ctx.bounds?.() ?? { rows: 0, cols: 0 };
    return { get: ctx.get, rows: b.rows, cols: b.cols };
  }
  /** The block of filled cells around (r, c): { r0, c0, r1, c1 }. */
  function regionAround(s, r, c) {
    const filled = (y, x) => y >= 0 && x >= 0 && !blank(s.get(y, x));
    let r0 = r; let r1 = r; let c0 = c; let c1 = c;
    for (let grown = true; grown;) {
      grown = false;
      const rowHas = (y) => { for (let x = c0; x <= c1; x++) if (filled(y, x)) return true; return false; };
      const colHas = (x) => { for (let y = r0; y <= r1; y++) if (filled(y, x)) return true; return false; };
      if (r0 > 0 && rowHas(r0 - 1)) { r0--; grown = true; }
      if (r1 + 1 < s.rows && rowHas(r1 + 1)) { r1++; grown = true; }
      if (c0 > 0 && colHas(c0 - 1)) { c0--; grown = true; }
      if (c1 + 1 < s.cols && colHas(c1 + 1)) { c1++; grown = true; }
    }
    return { r0, c0, r1, c1 };
  }
  const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase() || (typeof a === 'number' && Number(b) === a) || (typeof b === 'number' && Number(a) === b);
  D.GETPIVOTDATA = (args, ctx) => {
    const [field, ref, ...pairs] = args;
    if (!ref || !ref.range) return err('#REF!');
    const name = tx(field); if (isError(name)) return name;
    const s = sheetReader(ref, ctx); if (!s) return err('#REF!');
    const box = regionAround(s, ref.r0, ref.c0);
    const head = []; for (let c = box.c0; c <= box.c1; c++) head.push(s.get(box.r0, c));
    const rowField = head[0];
    const lastRow = box.r1; const lastCol = box.c1;
    const isTotal = (v) => /^(total|grand total|합계|총합계|총계)$/i.test(String(v ?? '').trim());
    const hasColField = head.length > 2 && isTotal(head[head.length - 1]);
    let row = lastRow; let col = hasColField ? lastCol : box.c0 + 1;
    if (!hasColField && head.length > 1 && !same(head[1], name) && !isTotal(head[1])) {
      // A single value column must be the field asked for.
      if (!head.slice(1).some((v) => same(v, name))) return err('#REF!');
      col = box.c0 + head.slice(1).findIndex((v) => same(v, name)) + 1;
    }
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      const f = scalar(pairs[i]); const item = scalar(pairs[i + 1]);
      if (isError(f)) return f; if (isError(item)) return item;
      if (same(f, rowField)) {
        let found = -1;
        for (let r = box.r0 + 1; r <= box.r1; r++) if (same(s.get(r, box.c0), item)) { found = r; break; }
        if (found < 0) return err('#REF!');
        row = found;
      } else if (hasColField) {
        const j = head.findIndex((v, k) => k > 0 && same(v, item));
        if (j < 0) return err('#REF!');
        col = box.c0 + j;
      } else return err('#REF!');
    }
    const v = s.get(row, col);
    return v == null || v === '' ? err('#REF!') : v;
  };

  // ───────────────────────── the data model (CUBE…)

  /** Splits "[Table].[Column].&[Value]" → ['Table', 'Column', 'Value'] (or null). */
  function memberParts(expr) {
    const s = String(expr ?? '').trim();
    const parts = [...s.matchAll(/&?\[((?:[^\]]|\]\])*)\]/g)].map((m) => m[1].replace(/\]\]/g, ']'));
    const rebuilt = parts.length ? s.replace(/&?\[((?:[^\]]|\]\])*)\]/g, '').replace(/\./g, '').trim() : s;
    return parts.length && (rebuilt === '' || /^(children|members|allmembers)$/i.test(rebuilt)) ? parts : null;
  }
  /** A table of the model with its calculated columns (the model's formulas work them out). */
  function modelTable(ctx, name) {
    const model = h.bookInfo().model;
    if (!(model?.columns ?? []).some((c) => String(c.table).toUpperCase() === String(name).toUpperCase())) return sheetTable(ctx, name);
    try { return modelOf(ctx).table(name); } catch { return sheetTable(ctx, name); }
  }
  /** The model's formulas over the sheets (measures, calculated columns, relationships). */
  const modelOf = (ctx) => createModel(h.bookInfo().model ?? {}, (n) => sheetTable(ctx, n));
  /** A model table's sheet: the table itself, or the sheet a table of another program's model is on. */
  const sheetOfTable = (name) => (h.bookInfo().model?.tables ?? []).find((x) => String(x.name).toUpperCase() === String(name).toUpperCase())?.sheet ?? name;
  /** A table of the model: { names, rows } read from its sheet (row 0 = names). */
  function sheetTable(ctx, name) {
    const info = h.bookInfo();
    const sheet = sheetOfTable(name);
    const own = String(info.current ?? '').toUpperCase() === String(sheet).toUpperCase();
    const s = own ? (() => { const b = ctx.bounds?.() ?? { rows: 0, cols: 0 }; return { get: ctx.get, rows: b.rows, cols: b.cols }; })() : ctx.book?.(sheet);
    if (!s) return null;
    const names = []; for (let c = 0; c < s.cols; c++) names.push(String(s.get(0, c) ?? ''));
    const rows = []; for (let r = 1; r < s.rows; r++) { const row = []; let any = false; for (let c = 0; c < s.cols; c++) { const v = s.get(r, c); row.push(v); if (!blank(v)) any = true; } if (any) rows.push(row); }
    return { name, names, rows, col: (n) => names.findIndex((x) => x.toUpperCase() === String(n).toUpperCase()) };
  }
  const MEASURE_RE = /^(sum|count|average|avg|max|min|distinct count)\s+of\s+(.+)$/i;
  function measureOf(ctx, name) {
    const model = h.bookInfo().model ?? {};
    const def = (model.measures ?? []).find((m) => String(m.name).toUpperCase() === String(name).toUpperCase());
    if (def) return def;
    // A measure of another program's model: its name only (the values it last worked out are in the file).
    if ((model.fileMeasures ?? []).some((n) => String(n).toUpperCase() === String(name).toUpperCase())) return { name, file: true };
    const m = MEASURE_RE.exec(String(name));
    if (!m) return null;
    // An implicit measure: find the column in the model's tables.
    for (const t of [...(model.tables ?? []).map((x) => x.name), ...(h.bookInfo().names ?? [])]) {
      const tab = modelTable(ctx, t);
      if (tab && tab.col(m[2]) >= 0) return { name, table: t, column: m[2], agg: m[1].toLowerCase().replace('avg', 'average') };
    }
    return null;
  }
  /** Rows of `fact` that pass a member filter [T].[C].[V], following relationships to other tables. */
  function filterRows(ctx, fact, rows, [t, c, v]) {
    // [T].[C].[All]: the column's every member (no filter), as a grand total row uses it.
    if (/^all$/i.test(String(v))) return rows;
    if (String(t).toUpperCase() === fact.name.toUpperCase()) { const k = fact.col(c); return k < 0 ? null : rows.filter((r) => same(r[k], v)); }
    const rels = h.bookInfo().model?.relationships ?? [];
    // Breadth-first path from the fact table to table t (many → one).
    const queue = [[fact.name, []]]; const seen = new Set([fact.name.toUpperCase()]);
    let path = null;
    while (queue.length && !path) {
      const [at, via] = queue.shift();
      for (const rel of rels) {
        if (String(rel.from?.table).toUpperCase() !== at.toUpperCase()) continue;
        const to = String(rel.to?.table);
        if (seen.has(to.toUpperCase())) continue;
        seen.add(to.toUpperCase());
        const next = [...via, rel];
        if (to.toUpperCase() === String(t).toUpperCase()) { path = next; break; }
        queue.push([to, next]);
      }
    }
    if (!path) return null;
    const tables = path.map((rel) => ({ rel, from: modelTable(ctx, rel.from.table), to: modelTable(ctx, rel.to.table) }));
    if (tables.some((x) => !x.from || !x.to)) return null;
    const last = tables[tables.length - 1].to;
    const kc = last.col(c); if (kc < 0) return null;
    return rows.filter((row) => {
      let cur = row; let curTab = fact;
      for (const { rel, to } of tables) {
        const key = cur[curTab.col(rel.from.column)];
        const kTo = to.col(rel.to.column);
        cur = to.rows.find((r) => same(r[kTo], key));
        if (!cur) return false;
        curTab = to;
      }
      return same(cur[kc], v);
    });
  }
  /** A CUBE argument as member expressions: text, or a cell holding a CUBE formula (its expression). */
  function cubeExprs(a, ctx) {
    if (a && a.range && a.values.length === 1 && a.values[0].length === 1 && !a.sheet) {
      const f = ctx.formulaAt?.(a.r0, a.c0);
      if (f && /^=\s*CUBE/i.test(f)) { const raw = h.evaluateRaw(f, ctx, { r: a.r0, c: a.c0 }); if (typeof raw === 'string' && raw.startsWith(CUBE_RAW)) return JSON.parse(raw.slice(CUBE_RAW.length)); }
    }
    const v = scalar(a);
    if (isError(v)) return v;
    if (typeof v === 'string' && v.startsWith(CUBE_RAW)) return JSON.parse(v.slice(CUBE_RAW.length));
    const s = text(v);
    if (/^\{.*\}$/.test(s.trim())) return s.trim().slice(1, -1).split(/,(?![^[]*\])/).map((x) => x.trim()).filter(Boolean);
    return [s];
  }
  /** The members of a set expression: "{a, b}", "[T].[C].Children" / ".Members", or one member. */
  function setMembers(ctx, expr) {
    const s = String(expr).trim();
    if (/^\{.*\}$/.test(s)) return s.slice(1, -1).split(/,(?![^[]*\])/).map((x) => x.trim()).filter(Boolean);
    const m = /^(.*)\.(children|members|allmembers)$/i.exec(s);
    if (m) {
      const p = memberParts(m[1]);
      if (!p || p.length < 2) return null;
      const tab = modelTable(ctx, p[0]); if (!tab) return null;
      const k = tab.col(p[1]); if (k < 0) return null;
      const vals = [...new Set(tab.rows.map((r) => r[k]).filter((v) => !blank(v)).map((v) => text(v)))];
      return vals.map((v) => `[${p[0]}].[${p[1]}].[${v}]`);
    }
    return [s];
  }
  function cubeValue(ctx, exprs) {
    let measure = null; const filters = [];
    for (const e of exprs) {
      const p = memberParts(e);
      if (!p) return null;
      if (p[0].toUpperCase() === 'MEASURES') { measure = measureOf(ctx, p[1]); if (!measure) return null; }
      else if (p.length >= 3) filters.push(p);
      else return null;
    }
    if (!measure) return null;
    // A measure only the other program can work out: the value it saved for these members, if it saved one.
    if (measure.file) {
      const key = exprs.map(memberKey).sort().join('|');
      const hit = (h.bookInfo().model?.fileValues ?? []).find((x) => (x.m ?? []).join('|') === key);
      return hit ? hit.v : null;
    }
    // A measure of the model (a formula, or an aggregate of a column): worked out in the filter the members make.
    if ((h.bookInfo().model?.measures ?? []).some((m) => String(m.name).toUpperCase() === String(measure.name).toUpperCase())) {
      try {
        const v = modelOf(ctx).measureValue(measure.name, filters.map((p) => [p[0], p[1], p[2]]));
        return v == null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v;
      } catch (e) {
        return e instanceof DaxError ? err(/divZero/.test(e.message) ? '#DIV/0!' : '#VALUE!') : null;
      }
    }
    const fact = modelTable(ctx, measure.table); if (!fact) return null;
    let rows = fact.rows;
    for (const f of filters) { rows = filterRows(ctx, fact, rows, f); if (!rows) return null; }
    const k = fact.col(measure.column); if (k < 0) return null;
    const vals = rows.map((r) => r[k]);
    const xs = vals.map((v) => (typeof v === 'number' ? v : Number(v))).filter((x) => Number.isFinite(x) && !blank(x));
    switch (measure.agg) {
      case 'count': return vals.filter((v) => !blank(v)).length;
      case 'distinct count': return new Set(vals.filter((v) => !blank(v)).map((v) => text(v))).size;
      case 'average': return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : err('#DIV/0!');
      case 'max': return xs.length ? Math.max(...xs) : 0;
      case 'min': return xs.length ? Math.min(...xs) : 0;
      default: return xs.reduce((a, b) => a + b, 0);
    }
  }
  const CUBE_RAW = '\u0002cube\u0002';
  const raw = (ctx, exprs, shown) => (ctx.cubeRaw ? CUBE_RAW + JSON.stringify(exprs) : shown);
  const conn = (a) => { const s = tx(a); return isError(s) ? s : s.trim() === '' ? err('#NAME?') : s; };
  Object.assign(D, {
    CUBEMEMBER: ([c, member, caption], ctx) => {
      const k = conn(c); if (isError(k)) return k;
      const exprs = cubeExprs(member, ctx); if (isError(exprs)) return exprs;
      for (const e of exprs) {
        const p = memberParts(e); if (!p) return NA();
        if (p[0].toUpperCase() === 'MEASURES') { if (!measureOf(ctx, p[1])) return NA(); continue; }
        if (p.length < 3) return NA();
        const tab = modelTable(ctx, p[0]); if (!tab) return NA();
        const col = tab.col(p[1]); if (col < 0 || (!/^all$/i.test(String(p[2])) && !tab.rows.some((r) => same(r[col], p[2])))) return NA();
      }
      const last = memberParts(exprs[exprs.length - 1]);
      const shown = missing(caption) ? last[last.length - 1] : tx(caption);
      return raw(ctx, exprs, shown);
    },
    CUBEVALUE: ([c, ...members], ctx) => {
      const k = conn(c); if (isError(k)) return k;
      const exprs = [];
      for (const m of members) { const e = cubeExprs(m, ctx); if (isError(e)) return e; exprs.push(...e); }
      const v = cubeValue(ctx, exprs);
      return v == null ? NA() : v;
    },
    CUBESET: ([c, setExpr, caption], ctx) => {
      const k = conn(c); if (isError(k)) return k;
      const exprs = cubeExprs(setExpr, ctx); if (isError(exprs)) return exprs;
      const members = exprs.flatMap((e) => setMembers(ctx, e) ?? []);
      if (!members.length) return NA();
      return raw(ctx, members, missing(caption) ? '' : tx(caption));
    },
    CUBESETCOUNT: ([set], ctx) => { const exprs = cubeExprs(set, ctx); if (isError(exprs)) return exprs; return exprs.flatMap((e) => setMembers(ctx, e) ?? []).length; },
    CUBERANKEDMEMBER: ([c, set, rank, caption], ctx) => {
      const k = conn(c); if (isError(k)) return k;
      const exprs = cubeExprs(set, ctx); if (isError(exprs)) return exprs;
      const members = exprs.flatMap((e) => setMembers(ctx, e) ?? []);
      const n = num(scalar(rank)); if (isError(n)) return n;
      const m = members[Math.trunc(n) - 1];
      if (!m) return NA();
      const p = memberParts(m);
      return raw(ctx, [m], missing(caption) ? p?.[p.length - 1] ?? m : tx(caption));
    },
    CUBEMEMBERPROPERTY: ([c, member, property], ctx) => {
      const k = conn(c); if (isError(k)) return k;
      const exprs = cubeExprs(member, ctx); if (isError(exprs)) return exprs;
      const p = memberParts(exprs[0]); if (!p || p.length < 3) return NA();
      const tab = modelTable(ctx, p[0]); if (!tab) return NA();
      const col = tab.col(p[1]); const prop = tab.col(tx(property));
      if (col < 0 || prop < 0) return NA();
      const row = tab.rows.find((r) => same(r[col], p[2]));
      return row ? row[prop] ?? '' : NA();
    },
    CUBEKPIMEMBER: ([c, kpi, property, caption], ctx) => {
      const k = conn(c); if (isError(k)) return k;
      const name = tx(kpi); if (isError(name)) return name;
      const def = (h.bookInfo().model?.kpis ?? []).find((x) => String(x.name).toUpperCase() === name.toUpperCase());
      if (!def) return NA();
      const prop = num(scalar(property)); if (isError(prop)) return prop;
      const value = cubeValue(ctx, [`[Measures].[${def.measure}]`]);
      const goal = Number(def.goal);
      const values = { 1: value, 2: goal, 3: value == null || !Number.isFinite(goal) ? 0 : value >= goal ? 1 : value >= goal * 0.8 ? 0 : -1, 4: 0, 5: 1, 6: '' };
      const v = values[Math.trunc(prop)];
      if (v === undefined || v == null) return NA();
      return ctx.cubeRaw ? raw(ctx, [`[Measures].[${def.measure}]`], v) : missing(caption) ? v : tx(caption);
    },
  });

  // ───────────────────────── outside the file: web, quotes, translation, real-time data, add-in calls

  /** A value the host fetches (WEBSERVICE …): undefined while it is on its way (#BUSY!), or an error. */
  const fetched = (kind, key) => { const v = h.external(kind, key); return v === undefined ? err('#BUSY!') : v; };
  // Python in a cell: =PY("code", type). xl("A1:B3") in the code reads cells (with headers=True, the first row as
  // the column names); the host runs it and gives back a value or rows (#BUSY! while it runs, #PYTHON! on an error).
  D.PY = ([code, type], ctx) => {
    const src = tx(code); if (isError(src)) return src;
    if (!src.trim()) return VAL();
    const data = {};
    for (const m of src.matchAll(/\bxl\(\s*(["'])([^"']+)\1/g)) {
      if (data[m[2]]) continue;
      const v = h.evaluateArray(`=${m[2]}`, ctx, { r: ctx.r ?? 0, c: ctx.c ?? 0 });
      if (isError(v)) return v;
      const g = v && Array.isArray(v.values) ? v.values : [[v]];
      data[m[2]] = g.map((row) => row.map((x) => (isError(x) ? null : x)));
    }
    const kind = missing(type) ? 0 : num(scalar(type)); if (isError(kind)) return kind;
    const out = fetched('py', JSON.stringify({ code: src, data }));
    if (isError(out)) return out;
    return Array.isArray(out) ? arrayOf(out.map((row) => (Array.isArray(row) ? row : [row]))) : out;
  };
  // A language model on this computer: =COPILOT("Sort these by type", A2:A9, "and give reasons"). Text and
  // cells alternate in the request; a multi-line answer spills down.
  D.COPILOT = (args) => {
    const parts = [];
    for (const a of args) {
      if (missing(a)) continue;
      if (a && a.range) parts.push(a.values.map((row) => row.map((x) => (isError(x) ? x.error : x ?? '')).join('\t')).join('\n'));
      else { const s = tx(a); if (isError(s)) return s; parts.push(s); }
    }
    const prompt = parts.join('\n').trim();
    if (!prompt) return VAL();
    const out = fetched('ai', prompt);
    if (isError(out)) return out;
    const lines = String(out).trim().split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
    if (lines.length <= 1) return lines[0] ?? '';
    const cells = lines.map((l) => (l.includes('\t') ? l.split('\t') : l.includes('|') ? l.split('|').map((x) => x.trim()).filter((x, i, all) => !(x === '' && (i === 0 || i === all.length - 1))) : [l]));
    const w = Math.max(...cells.map((r) => r.length));
    return arrayOf(cells.filter((r) => !r.every((x) => /^:?-{2,}:?$/.test(x))).map((r) => Array.from({ length: w }, (_, i) => r[i] ?? '')));
  };
  D.WEBSERVICE = ([url]) => {
    const u = tx(url); if (isError(u)) return u;
    if (!/^https?:\/\//i.test(u.trim()) || u.length > 2048) return VAL();
    const v = fetched('web', u.trim());
    if (isError(v)) return v;
    const s = String(v);
    return s.length > 32767 ? VAL() : s;
  };
  const STOCK_FIELDS = ['Date', 'Close', 'Open', 'High', 'Low', 'Volume'];
  D.STOCKHISTORY = ([stock, start, end, interval, headers, ...props]) => {
    const sym = tx(stock); if (isError(sym)) return sym;
    if (!sym.trim()) return VAL();
    const a = num(scalar(start)); if (isError(a)) return a;
    const b = missing(end) ? a : num(scalar(end)); if (isError(b)) return b;
    const iv = optNum(interval, 0); const hd = optNum(headers, 1);
    if (isError(iv)) return iv; if (isError(hd)) return hd;
    if (![0, 1, 2].includes(Math.trunc(iv)) || ![0, 1, 2].includes(Math.trunc(hd))) return VAL();
    const fields = props.filter((p) => !missing(p)).map((p) => num(scalar(p)));
    const e = fields.find(isError); if (e) return e;
    const cols = fields.length ? fields.map((f) => Math.trunc(f)) : [0, 1];
    if (cols.some((c) => c < 0 || c > 5)) return VAL();
    const data = fetched('stock', JSON.stringify({ symbol: sym.trim().toUpperCase(), start: Math.trunc(Math.min(a, b)), end: Math.trunc(Math.max(a, b)), interval: Math.trunc(iv) }));
    if (isError(data)) return data;
    const rows = (data?.rows ?? []).map((r) => cols.map((c) => r[c] ?? ''));
    if (!rows.length) return err('#CALC!');
    const out = [];
    if (Math.trunc(hd) === 2) out.push([data.name ?? sym.toUpperCase(), ...cols.slice(1).map(() => '')]);
    if (Math.trunc(hd) >= 1) out.push(cols.map((c) => STOCK_FIELDS[c]));
    return arrayOf([...out, ...rows]);
  };
  D.TRANSLATE = ([t, src, dst]) => {
    const s = tx(t); if (isError(s)) return s;
    if (s.trim() === '') return '';
    const from = missing(src) ? 'auto' : tx(src); const to = missing(dst) ? h.bookInfo().language ?? 'en' : tx(dst);
    if (isError(from)) return from; if (isError(to)) return to;
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i.test(to) || !(from === 'auto' || /^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i.test(from))) return VAL();
    if (from.toLowerCase() === to.toLowerCase()) return s;
    return fetched('translate', JSON.stringify({ text: s, from: from.toLowerCase(), to: to.toLowerCase() }));
  };
  D.DETECTLANGUAGE = ([t]) => { const s = tx(t); if (isError(s)) return s; return s.trim() ? detectLanguage(s) : VAL(); };
  D.RTD = ([prog, server, ...topics]) => {
    const p = tx(prog); if (isError(p)) return p;
    const ts = topics.filter((x) => !missing(x)).map((x) => tx(x));
    const e = ts.find(isError); if (e) return e;
    if (p.trim().toLowerCase() !== RTD_SERVER) return NA();
    const topic = String(ts[0] ?? '').toLowerCase();
    switch (topic) {
      case 'time': case 'now': return Date.now() / 86400000 + 25569 - new Date().getTimezoneOffset() / 1440;
      case 'random': return Math.random();
      case 'counter': return Math.floor(Date.now() / 1000);
      case 'quote': case 'price': return ts[1] ? fetched('quote', String(ts[1]).trim().toUpperCase()) : VAL();
      default: return NA();
    }
  };
  // REGISTER.ID / CALL: the "procedures" are the file's own LAMBDA names (no outside code runs).
  const regIds = new Map();
  const regId = (proc) => { const k = String(proc).toUpperCase(); if (!regIds.has(k)) regIds.set(k, 1000 + regIds.size + 1); return regIds.get(k); };
  const procByIdOrName = (v) => { if (typeof v === 'number') { for (const [k, id] of regIds) if (id === v) return k; return null; } return String(v).toUpperCase(); };
  D['REGISTER.ID'] = ([module, proc], ctx) => {
    const m = tx(module); const p = tx(proc);
    if (isError(m)) return m; if (isError(p)) return p;
    if (m.trim() !== '' && !/^thisworkbook$/i.test(m.trim())) return VAL();
    const fn = ctx.evalName?.(p);
    return fn && fn.lambda ? regId(p) : VAL();
  };
  D.CALL = (args, ctx) => {
    if (!args.length) return VAL();
    let name; let rest;
    const first = scalar(args[0]);
    if (typeof first === 'number') { name = procByIdOrName(first); rest = args.slice(1); } else {
      const m = text(first);
      if (isError(m)) return m;
      if (m.trim() !== '' && !/^thisworkbook$/i.test(m.trim())) return VAL();
      name = tx(args[1]); rest = args.slice(3);
    }
    if (!name || isError(name)) return VAL();
    const fn = ctx.evalName?.(name);
    if (!fn || !fn.lambda) return VAL();
    return ctx.call(fn, rest);
  };

  for (const [name, fn] of Object.entries(D)) F[name] = fn;

  const categories = {
    financial: ['ACCRINT', 'ACCRINTM', 'AMORDEGRC', 'AMORLINC', 'COUPDAYBS', 'COUPDAYS', 'COUPDAYSNC', 'COUPNCD', 'COUPNUM', 'COUPPCD', 'DISC', 'DURATION', 'INTRATE', 'MDURATION', 'ODDFPRICE', 'ODDFYIELD',
      'ODDLPRICE', 'ODDLYIELD', 'PRICE', 'PRICEDISC', 'PRICEMAT', 'RECEIVED', 'TBILLEQ', 'TBILLPRICE', 'TBILLYIELD', 'YIELD', 'YIELDDISC', 'YIELDMAT', 'EUROCONVERT'],
    engineering: ['BESSELI', 'BESSELJ', 'BESSELK', 'BESSELY', 'COMPLEX', 'IMABS', 'IMAGINARY', 'IMARGUMENT', 'IMCONJUGATE', 'IMCOS', 'IMCOSH', 'IMCOT', 'IMCSC', 'IMCSCH', 'IMDIV', 'IMEXP', 'IMLN', 'IMLOG10', 'IMLOG2',
      'IMPOWER', 'IMPRODUCT', 'IMREAL', 'IMSEC', 'IMSECH', 'IMSIN', 'IMSINH', 'IMSQRT', 'IMSUB', 'IMSUM', 'IMTAN'],
    text: ['ASC', 'BAHTTEXT', 'DBCS', 'FINDB', 'JIS', 'LEFTB', 'LENB', 'MIDB', 'PHONETIC', 'REPLACEB', 'RIGHTB', 'SEARCHB', 'TRANSLATE', 'DETECTLANGUAGE'],
    statistical: ['FORECAST.ETS', 'FORECAST.ETS.CONFINT', 'FORECAST.ETS.SEASONALITY', 'FORECAST.ETS.STAT'],
    compatibility: ['NORMSDIST', 'NORMSINV'],
    lookup: ['GETPIVOTDATA', 'IMAGE', 'RTD'],
    information: ['SHEET', 'SHEETS'],
    web: ['FILTERXML', 'WEBSERVICE', 'STOCKHISTORY', 'PY', 'COPILOT'],
    cube: ['CUBEKPIMEMBER', 'CUBEMEMBER', 'CUBEMEMBERPROPERTY', 'CUBERANKEDMEMBER', 'CUBESET', 'CUBESETCOUNT', 'CUBEVALUE'],
    addin: ['CALL', 'REGISTER.ID'],
  };
  const lifted = ['COMPLEX', 'IMABS', 'IMAGINARY', 'IMARGUMENT', 'IMCONJUGATE', 'IMCOS', 'IMCOSH', 'IMCOT', 'IMCSC', 'IMCSCH', 'IMEXP', 'IMLN', 'IMLOG10', 'IMLOG2', 'IMREAL', 'IMSEC', 'IMSECH', 'IMSIN', 'IMSINH', 'IMSQRT', 'IMTAN',
    'IMPOWER', 'IMSUB', 'IMDIV', 'BESSELI', 'BESSELJ', 'BESSELK', 'BESSELY', 'ASC', 'DBCS', 'JIS', 'LENB', 'LEFTB', 'RIGHTB', 'MIDB', 'BAHTTEXT', 'NORMSDIST', 'NORMSINV', 'COUPPCD', 'COUPNCD', 'COUPNUM', 'COUPDAYBS', 'COUPDAYS', 'COUPDAYSNC',
    'TBILLPRICE', 'TBILLYIELD', 'TBILLEQ', 'DISC', 'INTRATE', 'RECEIVED', 'PRICEDISC', 'YIELDDISC', 'YEARFRAC', 'DETECTLANGUAGE'];
  return { categories, lifted, replaced: ['YEARFRAC'] };
}

// ───────────────────────── language detection (offline: scripts, then common words)

const SCRIPTS = [
  [/[가-힣ᄀ-ᇿ㄰-㆏]/g, 'ko'], [/[぀-ヿ]/g, 'ja'], [/[一-鿿]/g, 'zh'], [/[Ѐ-ӿ]/g, 'ru'], [/[؀-ۿ]/g, 'ar'],
  [/[֐-׿]/g, 'he'], [/[฀-๿]/g, 'th'], [/[Ͱ-Ͽ]/g, 'el'], [/[ऀ-ॿ]/g, 'hi'],
];
const WORDS = {
  en: 'the and is are of to in that it for with as was on this be have not you they at by from or',
  fr: 'le la les et est des une un du que dans pour pas sur au avec il elle ce qui sont',
  de: 'der die das und ist nicht ein eine zu den mit von dem sich auf für ich sie es',
  es: 'el la los las y es de que en un una por con para no se del al como más',
  it: 'il lo la gli le e è di che un una per non con del della sono come più',
  pt: 'o a os as e é de que um uma para com não do da em por mais como são',
  nl: 'de het een en is van dat niet in op te met voor zijn er ook als bij',
  sv: 'och att det som en är på för med inte av till den har jag de ett',
  pl: 'i w nie na się z do że to jest jak po co ale tak od za',
  tr: 've bir bu da de için ile ne çok olarak gibi daha var mı ben sen',
  vi: 'và của là có không được những một các cho trong với người này đã',
  id: 'dan yang di ini itu dengan untuk dari tidak ada ke akan pada juga',
};
export function detectLanguage(s) {
  let best = null; let bestN = 0;
  // Japanese text mixes kana with Han characters: any kana means Japanese.
  if (/[぀-ヿ]/.test(s)) return 'ja';
  for (const [re, code] of SCRIPTS) { const n = (s.match(re) ?? []).length; if (n > bestN) { best = code; bestN = n; } }
  const letters = (s.match(/\p{L}/gu) ?? []).length;
  if (best && bestN >= letters * 0.3) return best;
  const words = s.toLowerCase().match(/\p{L}+/gu) ?? [];
  let lang = 'en'; let score = 0;
  for (const [code, list] of Object.entries(WORDS)) {
    const set = new Set(list.split(' '));
    const n = words.filter((w) => set.has(w)).length;
    if (n > score) { lang = code; score = n; }
  }
  return lang;
}
