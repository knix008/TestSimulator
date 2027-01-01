//! Financial functions.

use super::{arity, to_num, Ctx, NumOpts, V};
use crate::formula::Expr;
use crate::tri;
use crate::value::ErrKind;

pub const NAMES: &[&str] = &[
    "PMT", "IPMT", "PPMT", "PV", "FV", "NPV", "XNPV", "IRR", "XIRR", "MIRR", "RATE", "NPER", "SLN", "SYD", "DB", "DDB", "VDB",
    "EFFECT", "NOMINAL", "CUMIPMT", "CUMPRINC", "FVSCHEDULE", "PDURATION", "RRI", "ISPMT", "DOLLARDE", "DOLLARFR", "TBILLEQ",
    "TBILLPRICE", "TBILLYIELD",
];

type R = Result<f64, ErrKind>;

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    Some(dispatch(ctx, name, args))
}

fn opt(x: &[f64], i: usize, d: f64) -> f64 {
    match x.get(i) {
        Some(v) if !v.is_nan() => *v,
        _ => d,
    }
}

/// Lifts a numeric function over its arguments; omitted arguments arrive as NaN.
fn lift_nums(ctx: &Ctx, args: &[Expr], min: usize, max: usize, f: &dyn Fn(&[f64]) -> R) -> V {
    if let Some(e) = arity(args, min, max) {
        return e;
    }
    let vals: Vec<V> = args.iter().map(|a| if matches!(a, Expr::Missing) { V::Num(f64::NAN) } else { ctx.eval(a) }).collect();
    ctx.lift(vals, &|v| {
        let mut xs = Vec::with_capacity(v.len());
        for x in v {
            match x {
                V::Num(n) if n.is_nan() => xs.push(f64::NAN),
                other => match to_num(other) {
                    Ok(n) => xs.push(n),
                    Err(e) => return V::Err(e),
                },
            }
        }
        V::from_result(f(&xs))
    })
}

fn pmt(r: f64, n: f64, pv: f64, fv: f64, t: f64) -> R {
    if n == 0.0 {
        return Err(ErrKind::Num);
    }
    if r == 0.0 {
        return Ok(-(pv + fv) / n);
    }
    let f = (1.0 + r).powf(n);
    Ok(-(r * (fv + pv * f)) / ((1.0 + r * t) * (f - 1.0)))
}

fn fv(r: f64, n: f64, pmt: f64, pv: f64, t: f64) -> f64 {
    if r == 0.0 {
        return -(pv + pmt * n);
    }
    let f = (1.0 + r).powf(n);
    -(pv * f + pmt * (1.0 + r * t) * (f - 1.0) / r)
}

fn pv(r: f64, n: f64, pmt: f64, fv: f64, t: f64) -> f64 {
    if r == 0.0 {
        return -(fv + pmt * n);
    }
    let f = (1.0 + r).powf(n);
    -(fv + pmt * (1.0 + r * t) * (f - 1.0) / r) / f
}

fn ipmt(r: f64, per: f64, n: f64, pv_: f64, fv_: f64, t: f64) -> R {
    if per < 1.0 || per > n {
        return Err(ErrKind::Num);
    }
    let p = pmt(r, n, pv_, fv_, t)?;
    if t != 0.0 && per == 1.0 {
        return Ok(0.0);
    }
    let mut i = fv(r, per - 1.0, p, pv_, t) * r;
    if t != 0.0 {
        i /= 1.0 + r;
    }
    Ok(i)
}

fn ttype(x: &[f64], i: usize) -> f64 {
    if opt(x, i, 0.0) != 0.0 {
        1.0
    } else {
        0.0
    }
}

/// Newton's method with a bisection-free fallback over several starting points.
fn solve(f: impl Fn(f64) -> f64, guess: f64) -> R {
    for start in [guess, 0.1, 0.01, -0.5, 0.5, 1.0, -0.9, 5.0] {
        let mut x = start;
        for _ in 0..100 {
            let y = f(x);
            if !y.is_finite() {
                break;
            }
            let h = 1e-7 * x.abs().max(1e-4);
            let d = (f(x + h) - f(x - h)) / (2.0 * h);
            if d == 0.0 || !d.is_finite() {
                break;
            }
            let nx = x - y / d;
            if !nx.is_finite() || nx <= -1.0 {
                break;
            }
            if (nx - x).abs() < 1e-12 * nx.abs().max(1.0) {
                if f(nx).abs() < 1e-6 {
                    return Ok(nx);
                }
                break;
            }
            x = nx;
        }
    }
    Err(ErrKind::Num)
}

/// Double-declining balance for one (1-based) period.
fn ddb(cost: f64, salvage: f64, life: f64, period: f64, factor: f64) -> f64 {
    let mut rate = factor / life;
    let old = if rate >= 1.0 {
        rate = 1.0;
        if period == 1.0 {
            cost
        } else {
            0.0
        }
    } else {
        cost * (1.0 - rate).powf(period - 1.0)
    };
    let new = cost * (1.0 - rate).powf(period);
    let d = if new < salvage { old - salvage } else { old - new };
    d.max(0.0)
}

/// Declining balance switching to straight line, up to `period`.
fn inter_vdb(cost: f64, salvage: f64, life: f64, life1: f64, period: f64, factor: f64) -> f64 {
    let mut vdb = 0.0;
    let int_end = period.ceil();
    let n = int_end as i64;
    let mut sln = 0.0;
    let mut rest = cost - salvage;
    let mut now_sln = false;
    for i in 1..=n {
        let mut term;
        if !now_sln {
            let d = ddb(cost, salvage, life, i as f64, factor);
            sln = rest / (life1 - (i - 1) as f64);
            if sln > d {
                term = sln;
                now_sln = true;
            } else {
                term = d;
                rest -= d;
            }
        } else {
            term = sln;
        }
        if i == n {
            term *= period + 1.0 - int_end;
        }
        vdb += term;
    }
    vdb
}

fn vdb(cost: f64, salvage: f64, life: f64, start: f64, end: f64, factor: f64, no_switch: bool) -> f64 {
    let int_start = start.floor();
    let int_end = end.ceil();
    if no_switch {
        let mut v = 0.0;
        let mut i = int_start + 1.0;
        while i <= int_end {
            let mut term = ddb(cost, salvage, life, i, factor);
            if i == int_start + 1.0 {
                term *= end.min(int_start + 1.0) - start;
            } else if i == int_end {
                term *= end + 1.0 - int_end;
            }
            v += term;
            i += 1.0;
        }
        return v;
    }
    let mut part = 0.0;
    if start > int_start {
        let temp_end = int_start + 1.0;
        let value = cost - inter_vdb(cost, salvage, life, life, int_start, factor);
        part += (start - int_start) * inter_vdb(value, salvage, life, life - int_start, temp_end - int_start, factor);
    }
    if end < int_end {
        let temp_start = int_end - 1.0;
        let value = cost - inter_vdb(cost, salvage, life, life, temp_start, factor);
        part += (int_end - end) * inter_vdb(value, salvage, life, life - temp_start, int_end - temp_start, factor);
    }
    let cost = cost - inter_vdb(cost, salvage, life, life, int_start, factor);
    inter_vdb(cost, salvage, life, life - int_start, int_end - int_start, factor) - part
}

/// Values and dates of XNPV / XIRR.
fn value_dates(ctx: &Ctx, a: &Expr, b: &Expr) -> Result<(Vec<f64>, Vec<f64>), ErrKind> {
    let va = ctx.to_arr(ctx.eval(a));
    let da = ctx.to_arr(ctx.eval(b));
    if va.data.len() != da.data.len() || va.data.is_empty() {
        return Err(ErrKind::Num);
    }
    let mut vs = Vec::new();
    let mut ds = Vec::new();
    for (v, d) in va.data.iter().zip(&da.data) {
        match (v, d) {
            (V::Err(e), _) | (_, V::Err(e)) => return Err(*e),
            (V::Num(v), V::Num(d)) => {
                vs.push(*v);
                ds.push(d.trunc());
            }
            _ => return Err(ErrKind::Value),
        }
    }
    if ds.iter().any(|d| *d < ds[0]) {
        return Err(ErrKind::Num);
    }
    Ok((vs, ds))
}

fn xnpv(r: f64, v: &[f64], d: &[f64]) -> f64 {
    v.iter().zip(d).map(|(x, t)| x / (1.0 + r).powf((t - d[0]) / 365.0)).sum()
}

fn dispatch(ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    match name {
        "PMT" => lift_nums(ctx, args, 3, 5, &|x| pmt(x[0], x[1], x[2], opt(x, 3, 0.0), ttype(x, 4))),
        "FV" => lift_nums(ctx, args, 3, 5, &|x| Ok(fv(x[0], x[1], x[2], opt(x, 3, 0.0), ttype(x, 4)))),
        "PV" => lift_nums(ctx, args, 3, 5, &|x| Ok(pv(x[0], x[1], x[2], opt(x, 3, 0.0), ttype(x, 4)))),
        "NPER" => lift_nums(ctx, args, 3, 5, &|x| {
            let (r, p, pv, fv, t) = (x[0], x[1], x[2], opt(x, 3, 0.0), ttype(x, 4));
            if r == 0.0 {
                if p == 0.0 {
                    return Err(ErrKind::Num);
                }
                return Ok(-(pv + fv) / p);
            }
            let num = p * (1.0 + r * t) - fv * r;
            let den = p * (1.0 + r * t) + pv * r;
            if num / den <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok((num / den).ln() / (1.0 + r).ln())
        }),
        "IPMT" => lift_nums(ctx, args, 4, 6, &|x| ipmt(x[0], x[1], x[2], x[3], opt(x, 4, 0.0), ttype(x, 5))),
        "PPMT" => lift_nums(ctx, args, 4, 6, &|x| {
            let (fv, t) = (opt(x, 4, 0.0), ttype(x, 5));
            Ok(pmt(x[0], x[2], x[3], fv, t)? - ipmt(x[0], x[1], x[2], x[3], fv, t)?)
        }),
        "CUMIPMT" | "CUMPRINC" => {
            let interest = name == "CUMIPMT";
            lift_nums(ctx, args, 6, 6, &move |x| {
                let (r, n, pv, s, e, t) = (x[0], x[1].trunc(), x[2], x[3].trunc(), x[4].trunc(), x[5]);
                if r <= 0.0 || n <= 0.0 || pv <= 0.0 || s < 1.0 || e < s || e > n || !(t == 0.0 || t == 1.0) {
                    return Err(ErrKind::Num);
                }
                let p = pmt(r, n, pv, 0.0, t)?;
                let mut sum = 0.0;
                let mut k = s;
                while k <= e {
                    let i = ipmt(r, k, n, pv, 0.0, t)?;
                    sum += if interest { i } else { p - i };
                    k += 1.0;
                }
                Ok(sum)
            })
        }
        "RATE" => lift_nums(ctx, args, 3, 6, &|x| {
            let (n, p, pv, fv, t) = (x[0], x[1], x[2], opt(x, 3, 0.0), ttype(x, 4));
            let guess = opt(x, 5, 0.1);
            if n <= 0.0 {
                return Err(ErrKind::Num);
            }
            solve(
                |r| {
                    if r.abs() < 1e-12 {
                        pv + p * n + fv
                    } else {
                        let f = (1.0 + r).powf(n);
                        pv * f + p * (1.0 + r * t) * (f - 1.0) / r + fv
                    }
                },
                guess,
            )
        }),
        "NPV" => {
            if args.len() < 2 {
                return V::Err(ErrKind::Value);
            }
            let r = tri!(ctx.num(&args[0]));
            if r == -1.0 {
                return V::Err(ErrKind::Div0);
            }
            let vals = tri!(ctx.numbers(&args[1..], NumOpts::default()));
            V::num(vals.iter().enumerate().map(|(i, v)| v / (1.0 + r).powi(i as i32 + 1)).sum())
        }
        "XNPV" => {
            if let Some(e) = arity(args, 3, 3) {
                return e;
            }
            let r = tri!(ctx.num(&args[0]));
            let (v, d) = tri!(value_dates(ctx, &args[1], &args[2]));
            if r <= -1.0 {
                return V::Err(ErrKind::Num);
            }
            V::num(xnpv(r, &v, &d))
        }
        "IRR" => {
            if let Some(e) = arity(args, 1, 2) {
                return e;
            }
            let v = tri!(ctx.numbers_of(&ctx.eval(&args[0]), NumOpts::default()));
            let guess = tri!(ctx.opt_num(args, 1, 0.1));
            if !v.iter().any(|x| *x > 0.0) || !v.iter().any(|x| *x < 0.0) {
                return V::Err(ErrKind::Num);
            }
            V::from_result(solve(|r| v.iter().enumerate().map(|(i, x)| x / (1.0 + r).powi(i as i32)).sum(), guess))
        }
        "XIRR" => {
            if let Some(e) = arity(args, 2, 3) {
                return e;
            }
            let (v, d) = tri!(value_dates(ctx, &args[0], &args[1]));
            let guess = tri!(ctx.opt_num(args, 2, 0.1));
            if !v.iter().any(|x| *x > 0.0) || !v.iter().any(|x| *x < 0.0) {
                return V::Err(ErrKind::Num);
            }
            V::from_result(solve(|r| xnpv(r, &v, &d), guess))
        }
        "MIRR" => {
            if let Some(e) = arity(args, 3, 3) {
                return e;
            }
            let v = tri!(ctx.numbers_of(&ctx.eval(&args[0]), NumOpts::default()));
            let fr = tri!(ctx.num(&args[1]));
            let rr = tri!(ctx.num(&args[2]));
            let n = v.len() as f64;
            let pos: f64 = v.iter().enumerate().filter(|(_, x)| **x > 0.0).map(|(i, x)| x * (1.0 + rr).powf(n - 1.0 - i as f64)).sum();
            let neg: f64 = v.iter().enumerate().filter(|(_, x)| **x < 0.0).map(|(i, x)| x / (1.0 + fr).powi(i as i32)).sum();
            if pos == 0.0 || neg == 0.0 || n < 2.0 {
                return V::Err(ErrKind::Div0);
            }
            V::num((-pos / neg).powf(1.0 / (n - 1.0)) - 1.0)
        }
        "SLN" => lift_nums(ctx, args, 3, 3, &|x| {
            if x[2] == 0.0 {
                return Err(ErrKind::Div0);
            }
            Ok((x[0] - x[1]) / x[2])
        }),
        "SYD" => lift_nums(ctx, args, 4, 4, &|x| {
            let (c, s, l, p) = (x[0], x[1], x[2], x[3]);
            if l <= 0.0 || p <= 0.0 || p > l {
                return Err(ErrKind::Num);
            }
            Ok((c - s) * (l - p + 1.0) * 2.0 / (l * (l + 1.0)))
        }),
        "DB" => lift_nums(ctx, args, 4, 5, &|x| {
            let (c, s, l, p, m) = (x[0], x[1], x[2], x[3].trunc(), opt(x, 4, 12.0).trunc());
            if c < 0.0 || s < 0.0 || l <= 0.0 || p <= 0.0 || !(1.0..=12.0).contains(&m) || p > l + 1.0 || (p > l && m == 12.0) {
                return Err(ErrKind::Num);
            }
            if c == 0.0 {
                return Ok(0.0);
            }
            let rate = ((1.0 - (s / c).powf(1.0 / l)) * 1000.0).round() / 1000.0;
            let mut total = c * rate * m / 12.0;
            if p == 1.0 {
                return Ok(total);
            }
            let mut k = 2.0;
            loop {
                let d = if k > l { (c - total) * rate * (12.0 - m) / 12.0 } else { (c - total) * rate };
                if k == p {
                    return Ok(d);
                }
                total += d;
                k += 1.0;
            }
        }),
        "DDB" => lift_nums(ctx, args, 4, 5, &|x| {
            let (c, s, l, p, f) = (x[0], x[1], x[2], x[3], opt(x, 4, 2.0));
            if c < 0.0 || s < 0.0 || l <= 0.0 || p <= 0.0 || p > l || f <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(ddb(c, s, l, p, f))
        }),
        "VDB" => lift_nums(ctx, args, 5, 7, &|x| {
            let (c, s, l, st, en, f) = (x[0], x[1], x[2], x[3], x[4], opt(x, 5, 2.0));
            let no_switch = opt(x, 6, 0.0) != 0.0;
            if c < 0.0 || s < 0.0 || l <= 0.0 || st < 0.0 || en < st || en > l || f <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(vdb(c, s, l, st, en, f, no_switch))
        }),
        "EFFECT" => lift_nums(ctx, args, 2, 2, &|x| {
            let (r, p) = (x[0], x[1].trunc());
            if r <= 0.0 || p < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok((1.0 + r / p).powf(p) - 1.0)
        }),
        "NOMINAL" => lift_nums(ctx, args, 2, 2, &|x| {
            let (r, p) = (x[0], x[1].trunc());
            if r <= 0.0 || p < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(p * ((1.0 + r).powf(1.0 / p) - 1.0))
        }),
        "FVSCHEDULE" => {
            if let Some(e) = arity(args, 2, 2) {
                return e;
            }
            let p = tri!(ctx.num(&args[0]));
            let a = ctx.to_arr(ctx.eval(&args[1]));
            let mut v = p;
            for x in &a.data {
                let r = match x {
                    V::Empty => 0.0,
                    V::Str(_) => return V::Err(ErrKind::Value),
                    other => tri!(to_num(other)),
                };
                v *= 1.0 + r;
            }
            V::num(v)
        }
        "PDURATION" => lift_nums(ctx, args, 3, 3, &|x| {
            if x[0] <= 0.0 || x[1] <= 0.0 || x[2] <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok((x[2].ln() - x[1].ln()) / (1.0 + x[0]).ln())
        }),
        "RRI" => lift_nums(ctx, args, 3, 3, &|x| {
            if x[0] <= 0.0 || x[1] == 0.0 {
                return Err(ErrKind::Num);
            }
            Ok((x[2] / x[1]).powf(1.0 / x[0]) - 1.0)
        }),
        "ISPMT" => lift_nums(ctx, args, 4, 4, &|x| {
            if x[2] == 0.0 {
                return Err(ErrKind::Div0);
            }
            Ok(x[3] * x[0] * (x[1] / x[2] - 1.0))
        }),
        "DOLLARDE" | "DOLLARFR" => {
            let de = name == "DOLLARDE";
            lift_nums(ctx, args, 2, 2, &move |x| {
                let (d, f) = (x[0], x[1].trunc());
                if f < 0.0 {
                    return Err(ErrKind::Num);
                }
                if f == 0.0 {
                    return Err(ErrKind::Div0);
                }
                let digits = 10f64.powf(f.log10().ceil());
                let int = d.trunc();
                let frac = d - int;
                Ok(if de { int + frac * digits / f } else { int + frac * f / digits })
            })
        }
        "TBILLPRICE" | "TBILLYIELD" | "TBILLEQ" => lift_nums(ctx, args, 3, 3, &|x| {
            let (s, m, v) = (x[0].trunc(), x[1].trunc(), x[2]);
            let dsm = m - s;
            if dsm <= 0.0 || dsm > 365.0 || v <= 0.0 {
                return Err(ErrKind::Num);
            }
            match name {
                "TBILLPRICE" => {
                    let p = 100.0 * (1.0 - v * dsm / 360.0);
                    if p <= 0.0 {
                        Err(ErrKind::Num)
                    } else {
                        Ok(p)
                    }
                }
                "TBILLYIELD" => Ok((100.0 - v) / v * 360.0 / dsm),
                _ => {
                    if dsm <= 182.0 {
                        Ok(365.0 * v / (360.0 - v * dsm))
                    } else {
                        let price = 100.0 * (1.0 - v * dsm / 360.0);
                        let a = dsm / 730.0 - 0.25;
                        let b = dsm / 365.0;
                        let c = (price - 100.0) / price;
                        Ok((-b + (b * b - 4.0 * a * c).sqrt()) / (2.0 * a))
                    }
                }
            }
        }),
        _ => V::Err(ErrKind::Name),
    }
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn near(v: Value, want: f64, tol: f64) {
        match v {
            Value::Num(n) => assert!((n - want).abs() <= tol, "got {n}, want {want}"),
            other => panic!("got {other:?}, want {want}"),
        }
    }

    #[test]
    fn annuities() {
        let wb = doc(&[]);
        near(eval(&wb, "=PMT(0.08/12,10,10000)"), -1037.032089359164, 1e-9);
        near(eval(&wb, "=PMT(0.08/12,10,10000,0,1)"), -1030.1643271779772, 1e-9);
        near(eval(&wb, "=PMT(0,10,1000)"), -100.0, 1e-12);
        near(eval(&wb, "=FV(0.06/12,10,-200,-500,1)"), 2581.403374060136, 1e-8);
        near(eval(&wb, "=FV(0.12/12,12,-1000)"), 12682.5030131969, 1e-8);
        near(eval(&wb, "=PV(0.08/12,12*20,500)"), -59777.1458511878, 1e-7);
        near(eval(&wb, "=NPER(0.12/12,-100,-1000,10000,1)"), 59.6738656742946, 1e-9);
        near(eval(&wb, "=NPER(0.12/12,-100,-1000)"), -9.57859403981317, 1e-9);
        near(eval(&wb, "=IPMT(0.1/12,1,36,8000)"), -66.6666666666667, 1e-9);
        near(eval(&wb, "=IPMT(0.1,3,3,8000)"), -292.4471299093656, 1e-9);
        near(eval(&wb, "=PPMT(0.1/12,1,24,2000)"), -75.6231860083669, 1e-9);
        near(eval(&wb, "=PPMT(0.08,10,10,200000)"), -27598.0534624211, 1e-7);
        near(eval(&wb, "=CUMIPMT(0.09/12,30*12,125000,13,24,0)"), -11135.2321307509, 1e-6);
        near(eval(&wb, "=CUMIPMT(0.09/12,30*12,125000,1,1,0)"), -937.5, 1e-9);
        near(eval(&wb, "=CUMPRINC(0.09/12,30*12,125000,13,24,0)"), -934.10712342086, 1e-6);
        near(eval(&wb, "=RATE(4*12,-200,8000)"), 0.007701472488201, 1e-12);
        near(eval(&wb, "=RATE(10,-100,500)"), 0.15098414477086775, 1e-10);
        near(eval(&wb, "=ISPMT(0.1/12,1,36,8000000)"), -64814.8148148148, 1e-6);
        near(eval(&wb, "=PDURATION(0.025,2000,2200)"), 3.8598661626223, 1e-10);
        near(eval(&wb, "=RRI(96,10000,11000)"), 0.0009933073762913303, 1e-12);
        assert_eq!(eval(&wb, "=PMT(0.1,0,100)"), Value::Err(ErrKind::Num));
    }

    #[test]
    fn cash_flows() {
        let wb = doc(&[
            ("A1", "-70000"),
            ("A2", "12000"),
            ("A3", "15000"),
            ("A4", "18000"),
            ("A5", "21000"),
            ("A6", "26000"),
            ("B1", "-10000"),
            ("B2", "2750"),
            ("B3", "4250"),
            ("B4", "3250"),
            ("B5", "2750"),
            ("C1", "2008-01-01"),
            ("C2", "2008-03-01"),
            ("C3", "2008-10-30"),
            ("C4", "2009-02-15"),
            ("C5", "2009-04-01"),
        ]);
        near(eval(&wb, "=NPV(0.1,-10000,3000,4200,6800)"), 1188.443412335221, 1e-8);
        near(eval(&wb, "=IRR(A1:A5)"), -0.021244848273386675, 1e-9);
        near(eval(&wb, "=IRR(A1:A6)"), 0.0866309480367, 1e-9);
        near(eval(&wb, "=XNPV(0.09,B1:B5,C1:C5)"), 2086.6476020312, 1e-6);
        near(eval(&wb, "=XIRR(B1:B5,C1:C5)"), 0.3733625335188678, 1e-8);
        near(eval(&wb, "=MIRR({-120000,39000,30000,21000,37000,46000},0.1,0.12)"), 0.1260941303651, 1e-9);
        near(eval(&wb, "=FVSCHEDULE(1,{0.09,0.11,0.1})"), 1.33089, 1e-12);
        assert_eq!(eval(&wb, "=IRR({1,2,3})"), Value::Err(ErrKind::Num));
    }

    #[test]
    fn depreciation() {
        let wb = doc(&[]);
        near(eval(&wb, "=SLN(30000,7500,10)"), 2250.0, 1e-12);
        near(eval(&wb, "=SYD(30000,7500,10,1)"), 4090.90909090909, 1e-8);
        near(eval(&wb, "=SYD(30000,7500,10,10)"), 409.090909090909, 1e-9);
        near(eval(&wb, "=DB(1000000,100000,6,1,7)"), 186083.333333333, 1e-6);
        near(eval(&wb, "=DB(1000000,100000,6,2,7)"), 259639.416666667, 1e-6);
        near(eval(&wb, "=DB(1000000,100000,6,7,7)"), 15845.0984738485, 1e-6);
        near(eval(&wb, "=DDB(2400,300,10*365,1)"), 1.31506849315068, 1e-12);
        near(eval(&wb, "=DDB(2400,300,10*12,1,2)"), 40.0, 1e-12);
        near(eval(&wb, "=DDB(2400,300,10,1,2)"), 480.0, 1e-12);
        near(eval(&wb, "=DDB(2400,300,10,2,1.5)"), 306.0, 1e-12);
        near(eval(&wb, "=DDB(2400,300,10,10)"), 22.1225472000001, 1e-9);
        near(eval(&wb, "=VDB(2400,300,10*365,0,1)"), 1.31506849315068, 1e-12);
        near(eval(&wb, "=VDB(2400,300,10*12,0,1)"), 40.0, 1e-12);
        near(eval(&wb, "=VDB(2400,300,10,0,1)"), 480.0, 1e-12);
        near(eval(&wb, "=VDB(2400,300,10*12,6,18)"), 396.306053264751, 1e-8);
        near(eval(&wb, "=VDB(2400,300,10*12,6,18,1.5)"), 311.808936658234, 1e-8);
        near(eval(&wb, "=VDB(2400,300,10,0,0.875,1.5)"), 315.0, 1e-9);
    }

    #[test]
    fn rates_and_bills() {
        let wb = doc(&[]);
        near(eval(&wb, "=EFFECT(0.0525,4)"), 0.053542667370758, 1e-12);
        near(eval(&wb, "=NOMINAL(0.053543,4)"), 0.052500319868356, 1e-12);
        near(eval(&wb, "=DOLLARDE(1.02,16)"), 1.125, 1e-12);
        near(eval(&wb, "=DOLLARDE(1.1,32)"), 1.3125, 1e-12);
        near(eval(&wb, "=DOLLARFR(1.125,16)"), 1.02, 1e-12);
        near(eval(&wb, "=DOLLARFR(1.125,32)"), 1.04, 1e-12);
        assert_eq!(eval(&wb, "=DOLLARDE(1.02,0)"), Value::Err(ErrKind::Div0));
        near(eval(&wb, "=TBILLPRICE(\"2008-03-31\",\"2008-06-01\",0.09)"), 98.45, 1e-9);
        near(eval(&wb, "=TBILLYIELD(\"2008-03-31\",\"2008-06-01\",98.45)"), 0.09141696292534264, 1e-12);
        near(eval(&wb, "=TBILLEQ(\"2008-03-31\",\"2008-06-01\",0.0914)"), 0.094151493565943, 1e-12);
        assert_eq!(eval(&wb, "=EFFECT(-1,4)"), Value::Err(ErrKind::Num));
    }
}
