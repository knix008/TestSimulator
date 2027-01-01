//! Securities: coupon dates, accrued interest, prices, yields and durations of bonds, discounted and
//! interest-at-maturity securities, odd first / last periods, and the French depreciation functions.
//!
//! Day counts follow the bases 0 (US 30/360), 1 (actual/actual), 2 (actual/360), 3 (actual/365) and
//! 4 (European 30/360). Coupon dates are counted back from maturity in steps of 12/frequency months; a
//! maturity on the last day of a month keeps every coupon date on the last day of its month.

use super::date::{days360, yearfrac};
use super::{to_num, Ctx, V};
use crate::dates;
use crate::formula::Expr;
use crate::value::ErrKind;

pub const NAMES: &[&str] = &[
    "ACCRINT", "ACCRINTM", "AMORDEGRC", "AMORLINC", "COUPDAYBS", "COUPDAYS", "COUPDAYSNC", "COUPNCD", "COUPNUM", "COUPPCD", "DISC",
    "DURATION", "INTRATE", "MDURATION", "ODDFPRICE", "ODDFYIELD", "ODDLPRICE", "ODDLYIELD", "PRICE", "PRICEDISC", "PRICEMAT", "RECEIVED",
    "YIELD", "YIELDDISC", "YIELDMAT",
];

type R = Result<f64, ErrKind>;

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    let (min, max) = match name {
        "ACCRINT" => (6, 8),
        "ACCRINTM" => (4, 5),
        "AMORDEGRC" | "AMORLINC" => (6, 7),
        "COUPDAYBS" | "COUPDAYS" | "COUPDAYSNC" | "COUPNCD" | "COUPNUM" | "COUPPCD" => (3, 4),
        "DISC" | "INTRATE" | "PRICEDISC" | "RECEIVED" | "YIELDDISC" => (4, 5),
        "DURATION" | "MDURATION" => (5, 6),
        "ODDFPRICE" | "ODDFYIELD" => (8, 9),
        "ODDLPRICE" | "ODDLYIELD" => (7, 8),
        "PRICE" | "YIELD" => (6, 7),
        _ => (5, 6), // PRICEMAT, YIELDMAT
    };
    if args.len() < min || args.len() > max {
        return Some(V::Err(ErrKind::Value));
    }
    let vals: Vec<V> = args.iter().map(|a| if matches!(a, Expr::Missing) { V::Num(f64::NAN) } else { ctx.eval(a) }).collect();
    Some(ctx.lift(vals, &|v| {
        let mut x = Vec::with_capacity(v.len());
        for (i, item) in v.iter().enumerate() {
            match item {
                V::Num(n) if n.is_nan() => x.push(f64::NAN),
                // ACCRINT's calc_method is a truth value.
                V::Bool(b) if name == "ACCRINT" && i == 7 => x.push(if *b { 1.0 } else { 0.0 }),
                other => match to_num(other) {
                    Ok(n) => x.push(n),
                    Err(e) => return V::Err(e),
                },
            }
        }
        V::from_result(eval(name, &x))
    }))
}

fn opt(x: &[f64], i: usize, d: f64) -> f64 {
    match x.get(i) {
        Some(v) if !v.is_nan() => *v,
        _ => d,
    }
}

fn basis_of(x: &[f64], i: usize) -> Result<i64, ErrKind> {
    let b = opt(x, i, 0.0).trunc() as i64;
    if (0..=4).contains(&b) {
        Ok(b)
    } else {
        Err(ErrKind::Num)
    }
}

fn freq_of(f: f64) -> Result<f64, ErrKind> {
    let f = f.trunc();
    if f == 1.0 || f == 2.0 || f == 4.0 {
        Ok(f)
    } else {
        Err(ErrKind::Num)
    }
}

fn day(x: f64) -> f64 {
    x.trunc()
}

fn eval(name: &str, x: &[f64]) -> R {
    match name {
        "COUPDAYBS" | "COUPDAYS" | "COUPDAYSNC" | "COUPNCD" | "COUPNUM" | "COUPPCD" => {
            let (s, m, f, b) = (day(x[0]), day(x[1]), freq_of(x[2])?, basis_of(x, 3)?);
            if s >= m {
                return Err(ErrKind::Num);
            }
            let c = Coupons::new(s, m, f);
            Ok(match name {
                "COUPDAYBS" => c.daybs(b),
                "COUPDAYS" => c.days(b),
                "COUPDAYSNC" => c.daysnc(b),
                "COUPNCD" => c.ncd,
                "COUPNUM" => c.num as f64,
                _ => c.pcd,
            })
        }
        "ACCRINT" => {
            let (issue, first, settle, rate, par, f) = (day(x[0]), day(x[1]), day(x[2]), x[3], x[4], freq_of(x[5])?);
            let b = basis_of(x, 6)?;
            let from_issue = opt(x, 7, 1.0) != 0.0;
            if rate <= 0.0 || par <= 0.0 || issue >= settle {
                return Err(ErrKind::Num);
            }
            let start = if from_issue || settle <= first {
                issue
            } else {
                // The latest coupon date on the first-interest schedule on or before settlement.
                let step = (12.0 / f) as i64;
                let mut k = 0;
                let mut d = first;
                loop {
                    let next = shift_months(first, step * (k + 1), is_eom(first));
                    if next > settle {
                        break;
                    }
                    d = next;
                    k += 1;
                }
                d
            };
            Ok(par * rate * yearfrac(start, settle, b)?)
        }
        "ACCRINTM" => {
            let (issue, settle, rate, par, b) = (day(x[0]), day(x[1]), x[2], x[3], basis_of(x, 4)?);
            if rate <= 0.0 || par <= 0.0 || issue >= settle {
                return Err(ErrKind::Num);
            }
            Ok(par * rate * yearfrac(issue, settle, b)?)
        }
        "DISC" | "INTRATE" | "PRICEDISC" | "RECEIVED" | "YIELDDISC" => {
            let (s, m, a, c, b) = (day(x[0]), day(x[1]), x[2], x[3], basis_of(x, 4)?);
            if s >= m || a <= 0.0 || c <= 0.0 {
                return Err(ErrKind::Num);
            }
            let t = yearfrac(s, m, b)?;
            Ok(match name {
                "DISC" => (c - a) / c / t,
                "INTRATE" => (c - a) / a / t,
                "PRICEDISC" => c * (1.0 - a * t),
                "RECEIVED" => {
                    let d = 1.0 - c * t;
                    if d <= 0.0 {
                        return Err(ErrKind::Num);
                    }
                    a / d
                }
                _ => (c / a - 1.0) / t,
            })
        }
        "PRICEMAT" | "YIELDMAT" => {
            let (s, m, issue, rate, y, b) = (day(x[0]), day(x[1]), day(x[2]), x[3], x[4], basis_of(x, 5)?);
            if s >= m || rate < 0.0 || y < 0.0 {
                return Err(ErrKind::Num);
            }
            let im = yearfrac(issue, m, b)?;
            let is = yearfrac(issue, s, b)?;
            let sm = yearfrac(s, m, b)?;
            Ok(if name == "PRICEMAT" {
                100.0 * (1.0 + im * rate) / (1.0 + sm * y) - 100.0 * is * rate
            } else {
                ((1.0 + im * rate) / (y / 100.0 + is * rate) - 1.0) / sm
            })
        }
        "PRICE" => {
            let (s, m, rate, y, red, f, b) = (day(x[0]), day(x[1]), x[2], x[3], x[4], freq_of(x[5])?, basis_of(x, 6)?);
            if s >= m || rate < 0.0 || y < 0.0 || red <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(price(s, m, rate, y, red, f, b))
        }
        "YIELD" => {
            let (s, m, rate, pr, red, f, b) = (day(x[0]), day(x[1]), x[2], x[3], x[4], freq_of(x[5])?, basis_of(x, 6)?);
            if s >= m || rate < 0.0 || pr <= 0.0 || red <= 0.0 {
                return Err(ErrKind::Num);
            }
            let c = Coupons::new(s, m, f);
            if c.num <= 1 {
                let (a, e, dsr) = (c.daybs(b), c.days(b), c.daysnc(b));
                let coupon = rate / f;
                let p = pr / 100.0 + a / e * coupon;
                return Ok((red / 100.0 + coupon - p) / p * (f * e / dsr));
            }
            solve(|y| price(s, m, rate, y, red, f, b) - pr)
        }
        "DURATION" | "MDURATION" => {
            let (s, m, coupon, y, f, b) = (day(x[0]), day(x[1]), x[2], x[3], freq_of(x[4])?, basis_of(x, 5)?);
            if s >= m || coupon < 0.0 || y < 0.0 {
                return Err(ErrKind::Num);
            }
            let d = duration(s, m, coupon, y, f, b)?;
            Ok(if name == "MDURATION" { d / (1.0 + y / f) } else { d })
        }
        "ODDFPRICE" | "ODDFYIELD" => {
            let (s, m, issue, first, rate, v, red, f) = (day(x[0]), day(x[1]), day(x[2]), day(x[3]), x[4], x[5], x[6], freq_of(x[7])?);
            let b = basis_of(x, 8)?;
            if !(m > first && first > s && s > issue) || rate < 0.0 || v < 0.0 || red <= 0.0 {
                return Err(ErrKind::Num);
            }
            if name == "ODDFPRICE" {
                Ok(oddf_price(s, m, issue, first, rate, v, red, f, b))
            } else {
                solve(|y| oddf_price(s, m, issue, first, rate, y, red, f, b) - v)
            }
        }
        "ODDLPRICE" | "ODDLYIELD" => {
            let (s, m, last, rate, v, red, f) = (day(x[0]), day(x[1]), day(x[2]), x[3], x[4], x[5], freq_of(x[6])?);
            let b = basis_of(x, 7)?;
            if !(m > s && s > last) || rate < 0.0 || v < 0.0 || red <= 0.0 {
                return Err(ErrKind::Num);
            }
            let (dc, a, dsc) = oddl_parts(s, m, last, f, b);
            let coupon = 100.0 * rate / f;
            Ok(if name == "ODDLPRICE" {
                (red + dc * coupon) / (1.0 + dsc * v / f) - a * coupon
            } else {
                let p = v + a * coupon;
                ((red + dc * coupon) - p) / p * (f / dsc)
            })
        }
        "AMORLINC" | "AMORDEGRC" => {
            let (cost, bought, first, salvage, period, rate) = (x[0], day(x[1]), day(x[2]), x[3], x[4].trunc(), x[5]);
            let b = basis_of(x, 6)?;
            if cost < 0.0 || salvage < 0.0 || salvage > cost || period < 0.0 || rate <= 0.0 || b == 2 || first < bought {
                return Err(ErrKind::Num);
            }
            let frac = yearfrac(bought, first, b)?;
            if name == "AMORLINC" {
                let one = cost * rate;
                let first_rate = frac * rate * cost;
                let full = ((cost - salvage - first_rate) / one).max(0.0).trunc();
                Ok(if period == 0.0 {
                    first_rate
                } else if period <= full {
                    one
                } else if period == full + 1.0 {
                    (cost - salvage) - one * full - first_rate
                } else {
                    0.0
                })
            } else {
                let life = 1.0 / rate;
                let coeff = if life < 3.0 {
                    1.0
                } else if life < 5.0 {
                    1.5
                } else if life <= 6.0 {
                    2.0
                } else {
                    2.5
                };
                let rate = rate * coeff;
                let mut n_rate = (frac * rate * cost).round();
                let mut cost = cost - n_rate;
                let mut rest = cost - salvage;
                let per = period as i64;
                for n in 0..per {
                    n_rate = (rate * cost).round();
                    rest -= n_rate;
                    if rest < 0.0 {
                        return Ok(match per - n {
                            0 | 1 => (cost * 0.5).round(),
                            _ => 0.0,
                        });
                    }
                    cost -= n_rate;
                }
                Ok(n_rate)
            }
        }
        _ => Err(ErrKind::Name),
    }
}

// ───────────────────────── dates and day counts

fn is_eom(d: f64) -> bool {
    let (y, m, dd) = dates::ymd(d);
    dd == dates::days_in_month(y, m)
}

/// `d` moved by `months`; with `eom` the day is the last of the month, else the day of `d` (capped).
fn shift_months(d: f64, months: i64, eom: bool) -> f64 {
    let (y, m, dd) = dates::ymd(d);
    let idx = y * 12 + (m - 1) + months;
    let (ny, nm) = (idx.div_euclid(12), idx.rem_euclid(12) + 1);
    let dim = dates::days_in_month(ny, nm);
    let nd = if eom { dim } else { dd.min(dim) };
    dates::serial(ny, nm, nd).unwrap_or(d)
}

/// Days from `a` to `b` in the basis' day count.
fn diff(a: f64, b: f64, basis: i64) -> f64 {
    match basis {
        0 => days360(a, b, false, false) as f64,
        4 => days360(a, b, true, false) as f64,
        _ => b - a,
    }
}

/// Length in days of the coupon period from `a` to `b` (actual for basis 1).
fn period_len(a: f64, b: f64, f: f64, basis: i64) -> f64 {
    match basis {
        1 => b - a,
        3 => 365.0 / f,
        _ => 360.0 / f,
    }
}

struct Coupons {
    pcd: f64,
    ncd: f64,
    num: i64,
    settle: f64,
    freq: f64,
}

impl Coupons {
    fn new(settle: f64, mat: f64, freq: f64) -> Coupons {
        let step = (12.0 / freq) as i64;
        let eom = is_eom(mat);
        let mut k = 1;
        let mut pcd = shift_months(mat, -step, eom);
        while pcd > settle && k < 100_000 {
            k += 1;
            pcd = shift_months(mat, -step * k, eom);
        }
        let ncd = shift_months(mat, -step * (k - 1), eom);
        Coupons { pcd, ncd, num: k, settle, freq }
    }
    fn days(&self, basis: i64) -> f64 {
        period_len(self.pcd, self.ncd, self.freq, basis)
    }
    fn daybs(&self, basis: i64) -> f64 {
        diff(self.pcd, self.settle, basis)
    }
    fn daysnc(&self, basis: i64) -> f64 {
        if basis == 0 || basis == 4 {
            self.days(basis) - self.daybs(basis)
        } else {
            self.ncd - self.settle
        }
    }
}

fn price(s: f64, m: f64, rate: f64, y: f64, red: f64, f: f64, b: i64) -> f64 {
    let c = Coupons::new(s, m, f);
    let e = c.days(b);
    let dsc_e = c.daysnc(b) / e;
    let n = c.num as f64;
    let a = c.daybs(b);
    let coupon = 100.0 * rate / f;
    let base = 1.0 + y / f;
    let mut p = red / base.powf(n - 1.0 + dsc_e) - coupon * a / e;
    for k in 0..c.num {
        p += coupon / base.powf(k as f64 + dsc_e);
    }
    p
}

/// Macaulay duration: cash flows at (k - 1 + DSC/E) coupon periods from settlement.
fn duration(s: f64, m: f64, coupon: f64, y: f64, f: f64, b: i64) -> R {
    let cp = Coupons::new(s, m, f);
    let n = cp.num as f64;
    let c = coupon * 100.0 / f;
    let base = 1.0 + y / f;
    let shift = cp.daysnc(b) / cp.days(b) - 1.0;
    let (mut dur, mut p) = (0.0, 0.0);
    let mut t = 1.0;
    while t < n {
        dur += (t + shift) * c / base.powf(t + shift);
        p += c / base.powf(t + shift);
        t += 1.0;
    }
    dur += (n + shift) * (c + 100.0) / base.powf(n + shift);
    p += (c + 100.0) / base.powf(n + shift);
    Ok(dur / p / f)
}

/// Odd last period, split in quasi-coupon periods from the last coupon: (Σ DC/NL, Σ A/NL, Σ DSC/NL).
fn oddl_parts(s: f64, m: f64, last: f64, f: f64, b: i64) -> (f64, f64, f64) {
    let step = (12.0 / f) as i64;
    let eom = is_eom(last);
    let (mut dc, mut a, mut dsc) = (0.0, 0.0, 0.0);
    let mut k = 0;
    loop {
        let start = shift_months(last, step * k, eom);
        if start >= m || k > 10_000 {
            break;
        }
        let end = shift_months(last, step * (k + 1), eom);
        let nl = period_len(start, end, f, b);
        let stop = end.min(m);
        dc += diff(start, stop, b) / nl;
        if s > start {
            a += diff(start, s.min(stop), b) / nl;
        }
        if s < stop {
            dsc += diff(s.max(start), stop, b) / nl;
        }
        k += 1;
    }
    (dc, a, dsc)
}

#[allow(clippy::too_many_arguments)]
fn oddf_price(s: f64, m: f64, issue: f64, first: f64, rate: f64, y: f64, red: f64, f: f64, b: i64) -> f64 {
    let step = (12.0 / f) as i64;
    let eom = is_eom(first);
    let coupon = 100.0 * rate / f;
    let base = 1.0 + y / f;
    // Coupons after the first one up to maturity.
    let mut after = 0i64;
    while shift_months(first, step * (after + 1), eom) <= m && after < 100_000 {
        after += 1;
    }
    let q = |i: i64| shift_months(first, -step * i, eom);
    let e_first = period_len(q(1), first, f, b);
    let dfc = diff(issue, first, b);
    if dfc <= e_first {
        // A short (or regular) first period.
        let a = diff(issue, s, b);
        let dsc = diff(s, first, b);
        let n = (after + 1) as f64;
        let mut p = red / base.powf(n - 1.0 + dsc / e_first) + coupon * dfc / e_first / base.powf(dsc / e_first) - coupon * a / e_first;
        for k in 2..=(after + 1) {
            p += coupon / base.powf(k as f64 - 1.0 + dsc / e_first);
        }
        p
    } else {
        // A long first period: quasi-coupon periods q(i)..q(i-1) back to the issue date.
        let mut nc = 1;
        while q(nc) > issue && nc < 100_000 {
            nc += 1;
        }
        let (mut dc_sum, mut a_sum) = (0.0, 0.0);
        for i in 1..=nc {
            let (start, end) = (q(i), q(i - 1));
            let nl = period_len(start, end, f, b);
            let from = start.max(issue);
            dc_sum += diff(from, end, b) / nl;
            if s > from {
                a_sum += diff(from, s.min(end), b) / nl;
            }
        }
        // The quasi-coupon date after settlement, and how many whole quasi periods lie between it and the first coupon.
        let mut iq = 0;
        while iq + 1 <= nc && q(iq + 1) > s {
            iq += 1;
        }
        let nq = iq as f64;
        let nl = period_len(q(iq + 1), q(iq), f, b);
        let dsc = diff(s, q(iq), b);
        let x = nq + dsc / nl;
        let n = after as f64;
        let mut p = red / base.powf(n + x) + coupon * dc_sum / base.powf(x) - coupon * a_sum;
        for k in 1..=after {
            p += coupon / base.powf(k as f64 + x);
        }
        p
    }
}

/// The yield where `g` is zero: Newton steps from 5 %, then bisection when they fail.
fn solve(g: impl Fn(f64) -> f64) -> R {
    let mut y = 0.05;
    for _ in 0..100 {
        let v = g(y);
        if v.abs() < 1e-12 {
            return Ok(y);
        }
        let h = 1e-7;
        let d = (g(y + h) - v) / h;
        if d == 0.0 || !d.is_finite() {
            break;
        }
        let next = y - v / d;
        if !next.is_finite() || next <= -0.999 {
            break;
        }
        if (next - y).abs() < 1e-13 {
            return Ok(next);
        }
        y = next;
    }
    // Bisection between a low and a high yield (price falls as the yield rises).
    let (mut lo, mut hi) = (-0.99, 10.0);
    let (glo, ghi) = (g(lo), g(hi));
    if !(glo.is_finite() && ghi.is_finite()) || glo.signum() == ghi.signum() {
        return Err(ErrKind::Num);
    }
    for _ in 0..300 {
        let mid = (lo + hi) / 2.0;
        let gm = g(mid);
        if gm.signum() == glo.signum() {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    Ok((lo + hi) / 2.0)
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::Value;

    fn near(f: &str, want: f64, tol: f64) {
        let wb = doc(&[]);
        match eval(&wb, f) {
            Value::Num(x) => assert!((x - want).abs() <= tol * want.abs().max(1.0), "{f}: {x} want {want}"),
            other => panic!("{f}: {other:?}"),
        }
    }

    // Reference values: the worked examples published for these functions.
    #[test]
    fn coupons() {
        near("=COUPDAYBS(DATE(2011,1,25),DATE(2011,11,15),2,1)", 71.0, 0.0);
        near("=COUPDAYS(DATE(2011,1,25),DATE(2011,11,15),2,1)", 181.0, 0.0);
        near("=COUPDAYSNC(DATE(2011,1,25),DATE(2011,11,15),2,1)", 110.0, 0.0);
        near("=COUPNCD(DATE(2011,1,25),DATE(2011,11,15),2,1)", 40678.0, 0.0);
        near("=COUPPCD(DATE(2011,1,25),DATE(2011,11,15),2,1)", 40497.0, 0.0);
        near("=COUPNUM(DATE(2007,1,25),DATE(2008,11,15),2,1)", 4.0, 0.0);
        near("=COUPDAYS(DATE(2011,1,25),DATE(2011,11,15),2,0)", 180.0, 0.0);
        near("=COUPDAYSNC(DATE(2011,1,25),DATE(2011,11,15),2,0)", 110.0, 0.0);
    }

    #[test]
    fn discounted_and_at_maturity() {
        near("=ACCRINT(DATE(2008,3,1),DATE(2008,8,31),DATE(2008,5,1),0.1,1000,2,0)", 16.666666667, 1e-9);
        near("=ACCRINTM(DATE(2008,4,1),DATE(2008,6,15),0.1,1000,3)", 20.547945205, 1e-9);
        near("=DISC(DATE(2007,1,25),DATE(2007,6,15),97.975,100,1)", 0.052420213, 1e-7);
        near("=INTRATE(DATE(2008,2,15),DATE(2008,5,15),1000000,1014420,2)", 0.05768, 1e-9);
        near("=RECEIVED(DATE(2008,2,15),DATE(2008,5,15),1000000,0.0575,2)", 1014584.654, 1e-9);
        near("=PRICEDISC(DATE(2008,2,16),DATE(2008,3,1),0.0525,100,2)", 99.795833333, 1e-9);
        near("=YIELDDISC(DATE(2008,2,16),DATE(2008,3,1),99.795,100,2)", 0.052822572, 1e-6);
        near("=PRICEMAT(DATE(2008,2,15),DATE(2008,4,13),DATE(2007,11,11),0.061,0.061,0)", 99.98449888, 1e-8);
        near("=YIELDMAT(DATE(2008,3,15),DATE(2008,11,3),DATE(2007,11,8),0.0625,100.0123,0)", 0.060954334, 1e-6);
    }

    #[test]
    fn bonds() {
        near("=PRICE(DATE(2008,2,15),DATE(2017,11,15),0.0575,0.065,100,2,0)", 94.63436162, 1e-8);
        near("=YIELD(DATE(2008,2,15),DATE(2016,11,15),0.0575,95.04287,100,2,0)", 0.065, 1e-6);
        near("=DURATION(DATE(2018,7,1),DATE(2048,1,1),0.08,0.09,2,1)", 10.9191453, 1e-7);
        near("=MDURATION(DATE(2008,1,1),DATE(2016,1,1),0.08,0.09,2,1)", 5.73566981, 1e-7);
    }

    #[test]
    fn odd_periods() {
        near("=ODDLPRICE(DATE(2008,2,7),DATE(2008,6,15),DATE(2007,10,15),0.0375,0.0405,100,2,0)", 99.87828601, 1e-7);
        near("=ODDLYIELD(DATE(2008,4,20),DATE(2008,6,15),DATE(2007,12,24),0.0375,99.875,100,2,0)", 0.045192, 1e-4);
        near("=ODDFPRICE(DATE(2008,11,11),DATE(2021,3,1),DATE(2008,10,15),DATE(2009,3,1),0.0785,0.0625,100,2,1)", 113.597717, 1e-6);
        near("=ODDFYIELD(DATE(2008,11,11),DATE(2021,3,1),DATE(2008,10,15),DATE(2009,3,1),0.0575,84.5,100,2,0)", 0.077198, 1e-3);
    }

    #[test]
    fn depreciation() {
        near("=AMORLINC(2400,DATE(2008,8,19),DATE(2008,12,31),300,1,0.15,1)", 360.0, 0.0);
        near("=AMORDEGRC(2400,DATE(2008,8,19),DATE(2008,12,31),300,1,0.15,1)", 776.0, 0.0);
        // Period 0: YEARFRAC(bought, first period end, 1) × rate × cost = 134/366 × 0.15 × 2400.
        near("=AMORLINC(2400,DATE(2008,8,19),DATE(2008,12,31),300,0,0.15,1)", 131.80327869, 1e-8);
    }
}
