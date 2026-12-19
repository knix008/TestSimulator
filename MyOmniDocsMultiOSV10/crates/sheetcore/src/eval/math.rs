//! Math and trigonometry functions, SUBTOTAL / AGGREGATE, matrices and SEQUENCE.

use super::stats;
use super::{arity, to_num, Arr, Ctx, NumOpts, V};
use crate::formula::Expr;
use crate::tri;
use crate::value::{round15, ErrKind};
use std::f64::consts::PI;

pub const NAMES: &[&str] = &[
    "SUM", "SUMIF", "SUMIFS", "SUMPRODUCT", "SUMSQ", "SUMX2MY2", "SUMX2PY2", "SUMXMY2", "PRODUCT", "ABS", "ROUND", "ROUNDUP", "ROUNDDOWN",
    "MROUND", "CEILING", "CEILING.MATH", "CEILING.PRECISE", "ISO.CEILING", "FLOOR", "FLOOR.MATH", "FLOOR.PRECISE", "INT", "TRUNC", "MOD",
    "QUOTIENT", "POWER", "SQRT", "SQRTPI", "EXP", "LN", "LOG", "LOG10", "PI", "SIN", "COS", "TAN", "ASIN", "ACOS", "ATAN", "ATAN2", "SINH",
    "COSH", "TANH", "ASINH", "ACOSH", "ATANH", "COT", "COTH", "CSC", "CSCH", "SEC", "SECH", "ACOT", "ACOTH", "DEGREES", "RADIANS", "SIGN",
    "FACT", "FACTDOUBLE", "COMBIN", "COMBINA", "PERMUT", "MULTINOMIAL", "GCD", "LCM", "RAND", "RANDBETWEEN", "RANDARRAY", "EVEN", "ODD",
    "SUBTOTAL", "AGGREGATE", "ROMAN", "ARABIC", "BASE", "DECIMAL", "MMULT", "MDETERM", "MINVERSE", "MUNIT", "TRANSPOSE", "SEQUENCE",
    "SERIESSUM",
];

type R = Result<f64, ErrKind>;

/// A numeric function of fixed arity, lifted over arrays; trailing arguments may be optional.
fn numeric(ctx: &Ctx, args: &[Expr], min: usize, defaults: &[f64], f: &dyn Fn(&[f64]) -> R) -> V {
    let max = min + defaults.len();
    if let Some(e) = arity(args, min, max) {
        return e;
    }
    let vals: Vec<V> = args.iter().map(|a| if matches!(a, Expr::Missing) { V::Empty } else { ctx.eval(a) }).collect();
    ctx.lift(vals, &|v| {
        let mut xs = Vec::with_capacity(max);
        for i in 0..max {
            let x = match v.get(i) {
                Some(V::Empty) if i >= min => defaults[i - min],
                Some(x) => match to_num(x) {
                    Ok(n) => n,
                    Err(e) => return V::Err(e),
                },
                None => defaults[i - min],
            };
            xs.push(x);
        }
        V::from_result(f(&xs))
    })
}

fn one(ctx: &Ctx, args: &[Expr], f: fn(f64) -> R) -> V {
    numeric(ctx, args, 1, &[], &|x| f(x[0]))
}

fn ok(x: f64) -> R {
    if x.is_finite() {
        Ok(x)
    } else {
        Err(ErrKind::Num)
    }
}

/// Rounds half away from zero at `d` decimals.
pub fn round_to(x: f64, d: f64) -> f64 {
    let d = d.trunc() as i32;
    if d > 15 {
        return x;
    }
    let m = 10f64.powi(d);
    let y = round15(x * m);
    let r = y.abs().round() * y.signum();
    round15(r / m)
}

fn round_dir(x: f64, d: f64, up: bool) -> f64 {
    let d = d.trunc() as i32;
    let m = 10f64.powi(d);
    let y = round15(x * m);
    let r = if up { y.abs().ceil() } else { y.abs().floor() } * y.signum();
    round15(r / m)
}

fn fact(n: f64) -> R {
    if n < 0.0 {
        return Err(ErrKind::Num);
    }
    let n = n.trunc();
    if n > 170.0 {
        return Err(ErrKind::Num);
    }
    Ok((1..=n as u64).fold(1.0, |a, k| a * k as f64))
}

fn combin(n: f64, k: f64) -> R {
    let (n, k) = (n.trunc(), k.trunc());
    if n < 0.0 || k < 0.0 || k > n {
        return Err(ErrKind::Num);
    }
    let k = k.min(n - k);
    let mut r = 1.0;
    for i in 0..k as u64 {
        r = r * (n - i as f64) / (i as f64 + 1.0);
    }
    ok(r.round())
}

fn gcd(a: f64, b: f64) -> f64 {
    let (mut a, mut b) = (a, b);
    while b > 0.5 {
        let t = a % b;
        a = b;
        b = t;
    }
    a
}

fn ceiling_math(x: f64, s: f64, mode: f64) -> f64 {
    let s = s.abs();
    if s == 0.0 {
        return 0.0;
    }
    let q = round15(x / s);
    if x < 0.0 && mode != 0.0 {
        q.floor() * s
    } else {
        q.ceil() * s
    }
}

fn floor_math(x: f64, s: f64, mode: f64) -> f64 {
    let s = s.abs();
    if s == 0.0 {
        return 0.0;
    }
    let q = round15(x / s);
    if x < 0.0 && mode != 0.0 {
        q.ceil() * s
    } else {
        q.floor() * s
    }
}

/// Numbers from one value (ranges and arrays: numbers only).
fn nums_of(ctx: &Ctx, v: &V) -> Result<Vec<f64>, ErrKind> {
    ctx.numbers_of(v, NumOpts::default())
}

/// Arrays for SUMPRODUCT-like functions: same shape; non-numbers count as 0.
fn arrays(ctx: &Ctx, args: &[Expr]) -> Result<Vec<Arr>, ErrKind> {
    let arrs: Vec<Arr> = args.iter().map(|a| ctx.to_arr(ctx.eval(a))).collect();
    if let Some(first) = arrs.first() {
        if arrs.iter().any(|a| a.rows != first.rows || a.cols != first.cols) {
            return Err(ErrKind::Value);
        }
    }
    Ok(arrs)
}

fn cell_num(v: &V) -> Result<f64, ErrKind> {
    match v {
        V::Num(n) => Ok(*n),
        V::Err(e) => Err(*e),
        _ => Ok(0.0),
    }
}

fn pair_sum(ctx: &Ctx, args: &[Expr], f: fn(f64, f64) -> f64) -> V {
    if let Some(e) = arity(args, 2, 2) {
        return e;
    }
    let a = ctx.to_arr(ctx.eval(&args[0]));
    let b = ctx.to_arr(ctx.eval(&args[1]));
    if a.data.len() != b.data.len() {
        return V::Err(ErrKind::NA);
    }
    let mut s = 0.0;
    for (x, y) in a.data.iter().zip(&b.data) {
        if let (V::Num(x), V::Num(y)) = (x, y) {
            s += f(*x, *y);
        } else if let Some(e) = x.err().or(y.err()) {
            return V::Err(e);
        }
    }
    V::num(s)
}

/// SUBTOTAL / AGGREGATE function numbers 1–11 over collected numbers.
fn aggregate_basic(f: i64, x: &[f64], counta: usize) -> R {
    match f {
        1 => stats::mean(x).ok_or(ErrKind::Div0),
        2 => Ok(x.len() as f64),
        3 => Ok(counta as f64),
        4 => Ok(x.iter().cloned().fold(f64::NEG_INFINITY, f64::max)).map(|m| if m.is_finite() { m } else { 0.0 }),
        5 => Ok(x.iter().cloned().fold(f64::INFINITY, f64::min)).map(|m| if m.is_finite() { m } else { 0.0 }),
        6 => Ok(if x.is_empty() { 0.0 } else { x.iter().product() }),
        7 => stats::var(x, true).map(f64::sqrt),
        8 => stats::var(x, false).map(f64::sqrt),
        9 => Ok(x.iter().sum()),
        10 => stats::var(x, true),
        11 => stats::var(x, false),
        12 => stats::median(x),
        13 => stats::modes(x).first().copied().ok_or(ErrKind::NA),
        _ => Err(ErrKind::Value),
    }
}

/// Counts non-empty items (COUNTA-style) of a value with the given options.
fn count_nonempty(ctx: &Ctx, v: &V, opts: NumOpts) -> Result<usize, ErrKind> {
    let mut n = 0;
    ctx.visit_value(v, opts, &mut |x, _| {
        if !(x.is_empty() || opts.skip_errors && x.err().is_some()) {
            n += 1;
        }
        Ok(())
    })?;
    Ok(n)
}

fn subtotal(ctx: &Ctx, args: &[Expr]) -> V {
    if args.len() < 2 {
        return V::Err(ErrKind::Value);
    }
    let f = tri!(ctx.int(&args[0]));
    let base = if f > 100 { f - 100 } else { f };
    if !(1..=11).contains(&base) {
        return V::Err(ErrKind::Value);
    }
    let opts = NumOpts { skip_filtered: true, skip_hidden: f > 100, ..Default::default() };
    let mut x = Vec::new();
    let mut counta = 0;
    for a in &args[1..] {
        let v = ctx.eval(a);
        if !matches!(v, V::Ref(_) | V::Refs(_)) {
            if let V::Err(e) = v {
                return V::Err(e);
            }
            return V::Err(ErrKind::Value);
        }
        x.extend(tri!(ctx.numbers_of(&v, opts)));
        counta += tri!(count_nonempty(ctx, &v, opts));
    }
    V::from_result(aggregate_basic(base, &x, counta))
}

fn aggregate(ctx: &Ctx, args: &[Expr]) -> V {
    if args.len() < 3 {
        return V::Err(ErrKind::Value);
    }
    let f = tri!(ctx.int(&args[0]));
    let o = tri!(ctx.int(&args[1]));
    if !(0..=7).contains(&o) || !(1..=19).contains(&f) {
        return V::Err(ErrKind::Value);
    }
    let opts = NumOpts {
        skip_filtered: o <= 3 || o == 5 || o == 7,
        skip_hidden: matches!(o, 1 | 3 | 5 | 7),
        skip_errors: matches!(o, 2 | 3 | 6 | 7),
        ..Default::default()
    };
    let (data_args, k) = if f >= 14 {
        (&args[2..3], Some(tri!(ctx.num(&args[3.min(args.len() - 1)]))))
    } else {
        (&args[2..], None)
    };
    let mut x = Vec::new();
    let mut counta = 0;
    for a in data_args {
        let v = ctx.eval(a);
        x.extend(tri!(ctx.numbers_of(&v, opts)));
        counta += tri!(count_nonempty(ctx, &v, opts));
    }
    let mut sorted = x.clone();
    stats::sort(&mut sorted);
    let r = match (f, k) {
        (14, Some(k)) | (15, Some(k)) => {
            let mut s = x.clone();
            stats::sort(&mut s);
            let k = k.ceil() as usize;
            if k == 0 || k > s.len() {
                Err(ErrKind::Num)
            } else if f == 14 {
                Ok(s[s.len() - k])
            } else {
                Ok(s[k - 1])
            }
        }
        (16, Some(k)) => stats::percentile_inc(&sorted, k),
        (17, Some(k)) => stats::percentile_inc(&sorted, k.trunc() / 4.0),
        (18, Some(k)) => stats::percentile_exc(&sorted, k),
        (19, Some(k)) => stats::percentile_exc(&sorted, k.trunc() / 4.0),
        _ => aggregate_basic(f, &x, counta),
    };
    V::from_result(r)
}

fn roman(n: f64) -> Result<String, ErrKind> {
    if !(0.0..4000.0).contains(&n) {
        return Err(ErrKind::Value);
    }
    let mut n = n.trunc() as u32;
    const T: [(u32, &str); 13] =
        [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")];
    let mut out = String::new();
    for (v, s) in T {
        while n >= v {
            out.push_str(s);
            n -= v;
        }
    }
    Ok(out)
}

fn arabic(s: &str) -> R {
    let t = s.trim().to_uppercase();
    let (neg, t) = match t.strip_prefix('-') {
        Some(r) => (true, r.to_string()),
        None => (false, t),
    };
    let val = |c: char| match c {
        'I' => Some(1),
        'V' => Some(5),
        'X' => Some(10),
        'L' => Some(50),
        'C' => Some(100),
        'D' => Some(500),
        'M' => Some(1000),
        _ => None,
    };
    let mut total = 0i64;
    let chars: Vec<char> = t.chars().collect();
    for i in 0..chars.len() {
        let v = val(chars[i]).ok_or(ErrKind::Value)?;
        let next = chars.get(i + 1).and_then(|c| val(*c)).unwrap_or(0);
        if v < next {
            total -= v;
        } else {
            total += v;
        }
    }
    Ok(if neg { -total as f64 } else { total as f64 })
}

fn matrix(ctx: &Ctx, e: &Expr) -> Result<(usize, usize, Vec<f64>), ErrKind> {
    let a = ctx.to_arr(ctx.eval(e));
    let mut data = Vec::with_capacity(a.data.len());
    for v in &a.data {
        match v {
            V::Num(n) => data.push(*n),
            V::Err(e) => return Err(*e),
            _ => return Err(ErrKind::Value),
        }
    }
    Ok((a.rows, a.cols, data))
}

/// Gaussian elimination with partial pivoting: (determinant, inverse).
fn lu(n: usize, m: &[f64], want_inverse: bool) -> (f64, Option<Vec<f64>>) {
    let mut a = m.to_vec();
    let mut inv: Vec<f64> = (0..n * n).map(|i| if i / n == i % n { 1.0 } else { 0.0 }).collect();
    let mut det = 1.0;
    for col in 0..n {
        let piv = (col..n).max_by(|&i, &j| a[i * n + col].abs().partial_cmp(&a[j * n + col].abs()).unwrap()).unwrap();
        if a[piv * n + col].abs() < 1e-300 {
            return (0.0, None);
        }
        if piv != col {
            for k in 0..n {
                a.swap(piv * n + k, col * n + k);
                inv.swap(piv * n + k, col * n + k);
            }
            det = -det;
        }
        let p = a[col * n + col];
        det *= p;
        for k in 0..n {
            a[col * n + k] /= p;
            inv[col * n + k] /= p;
        }
        for i in 0..n {
            if i != col {
                let f = a[i * n + col];
                if f != 0.0 {
                    for k in 0..n {
                        a[i * n + k] -= f * a[col * n + k];
                        inv[i * n + k] -= f * inv[col * n + k];
                    }
                }
            }
        }
    }
    (det, if want_inverse { Some(inv) } else { None })
}

fn num_arr(rows: usize, cols: usize, data: Vec<f64>) -> V {
    V::arr(Arr::new(rows, cols, data.into_iter().map(V::num).collect()))
}

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    Some(dispatch(ctx, name, args))
}

fn dispatch(ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    match name {
        "SUM" => match ctx.numbers(args, NumOpts::default()) {
            Ok(x) => V::num(x.iter().sum()),
            Err(e) => V::Err(e),
        },
        "PRODUCT" => match ctx.numbers(args, NumOpts::default()) {
            Ok(x) if x.is_empty() => V::Num(0.0),
            Ok(x) => V::num(x.iter().product()),
            Err(e) => V::Err(e),
        },
        "SUMSQ" => match ctx.numbers(args, NumOpts::default()) {
            Ok(x) => V::num(x.iter().map(|v| v * v).sum()),
            Err(e) => V::Err(e),
        },
        "SUMIF" => stats::sumifs(ctx, args, false),
        "SUMIFS" => stats::sumifs(ctx, args, true),
        "SUMPRODUCT" => {
            if args.is_empty() {
                return V::Err(ErrKind::Value);
            }
            let arrs = tri!(arrays(ctx, args));
            let n = arrs[0].data.len();
            let mut s = 0.0;
            for i in 0..n {
                let mut p = 1.0;
                for a in &arrs {
                    p *= tri!(cell_num(&a.data[i]));
                }
                s += p;
            }
            V::num(s)
        }
        "SUMX2MY2" => pair_sum(ctx, args, |x, y| x * x - y * y),
        "SUMX2PY2" => pair_sum(ctx, args, |x, y| x * x + y * y),
        "SUMXMY2" => pair_sum(ctx, args, |x, y| (x - y) * (x - y)),
        "ABS" => one(ctx, args, |x| Ok(x.abs())),
        "ROUND" => numeric(ctx, args, 2, &[], &|x| Ok(round_to(x[0], x[1]))),
        "ROUNDUP" => numeric(ctx, args, 2, &[], &|x| Ok(round_dir(x[0], x[1], true))),
        "ROUNDDOWN" => numeric(ctx, args, 2, &[], &|x| Ok(round_dir(x[0], x[1], false))),
        "MROUND" => numeric(ctx, args, 2, &[], &|x| {
            if x[1] == 0.0 {
                return Ok(0.0);
            }
            if x[0] * x[1] < 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(round15(round_to(x[0] / x[1], 0.0) * x[1]))
        }),
        "CEILING" => numeric(ctx, args, 1, &[1.0], &|x| {
            let (n, s) = (x[0], x[1]);
            if s == 0.0 {
                return Ok(0.0);
            }
            if n > 0.0 && s < 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(round15(round15(n / s).ceil() * s))
        }),
        "FLOOR" => numeric(ctx, args, 1, &[1.0], &|x| {
            let (n, s) = (x[0], x[1]);
            if s == 0.0 {
                return if n == 0.0 { Ok(0.0) } else { Err(ErrKind::Div0) };
            }
            if n > 0.0 && s < 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(round15(round15(n / s).floor() * s))
        }),
        "CEILING.MATH" => numeric(ctx, args, 1, &[1.0, 0.0], &|x| Ok(round15(ceiling_math(x[0], x[1], x[2])))),
        "CEILING.PRECISE" | "ISO.CEILING" => numeric(ctx, args, 1, &[1.0], &|x| Ok(round15(ceiling_math(x[0], x[1], 0.0)))),
        "FLOOR.MATH" => numeric(ctx, args, 1, &[1.0, 0.0], &|x| Ok(round15(floor_math(x[0], x[1], x[2])))),
        "FLOOR.PRECISE" => numeric(ctx, args, 1, &[1.0], &|x| Ok(round15(floor_math(x[0], x[1], 0.0)))),
        "INT" => one(ctx, args, |x| Ok(round15(x).floor())),
        "TRUNC" => numeric(ctx, args, 1, &[0.0], &|x| Ok(round_dir(x[0], x[1], false))),
        "MOD" => numeric(ctx, args, 2, &[], &|x| {
            if x[1] == 0.0 {
                return Err(ErrKind::Div0);
            }
            let m = x[0] - x[1] * (x[0] / x[1]).floor();
            Ok(round15(m))
        }),
        "QUOTIENT" => numeric(ctx, args, 2, &[], &|x| if x[1] == 0.0 { Err(ErrKind::Div0) } else { Ok((x[0] / x[1]).trunc()) }),
        "POWER" => numeric(ctx, args, 2, &[], &|x| {
            if x[0] == 0.0 && x[1] == 0.0 {
                return Err(ErrKind::Num);
            }
            if x[0] == 0.0 && x[1] < 0.0 {
                return Err(ErrKind::Div0);
            }
            ok(x[0].powf(x[1]))
        }),
        "SQRT" => one(ctx, args, |x| if x < 0.0 { Err(ErrKind::Num) } else { Ok(x.sqrt()) }),
        "SQRTPI" => one(ctx, args, |x| if x < 0.0 { Err(ErrKind::Num) } else { Ok((x * PI).sqrt()) }),
        "EXP" => one(ctx, args, |x| ok(x.exp())),
        "LN" => one(ctx, args, |x| if x <= 0.0 { Err(ErrKind::Num) } else { Ok(x.ln()) }),
        "LOG10" => one(ctx, args, |x| if x <= 0.0 { Err(ErrKind::Num) } else { Ok(x.log10()) }),
        "LOG" => numeric(ctx, args, 1, &[10.0], &|x| {
            if x[0] <= 0.0 || x[1] <= 0.0 {
                return Err(ErrKind::Num);
            }
            if x[1] == 1.0 {
                return Err(ErrKind::Div0);
            }
            Ok(round15(x[0].ln() / x[1].ln()))
        }),
        "PI" => V::Num(PI),
        "SIN" => one(ctx, args, |x| Ok(x.sin())),
        "COS" => one(ctx, args, |x| Ok(x.cos())),
        "TAN" => one(ctx, args, |x| Ok(x.tan())),
        "ASIN" => one(ctx, args, |x| if x.abs() > 1.0 { Err(ErrKind::Num) } else { Ok(x.asin()) }),
        "ACOS" => one(ctx, args, |x| if x.abs() > 1.0 { Err(ErrKind::Num) } else { Ok(x.acos()) }),
        "ATAN" => one(ctx, args, |x| Ok(x.atan())),
        "ATAN2" => numeric(ctx, args, 2, &[], &|x| if x[0] == 0.0 && x[1] == 0.0 { Err(ErrKind::Div0) } else { Ok(x[1].atan2(x[0])) }),
        "SINH" => one(ctx, args, |x| ok(x.sinh())),
        "COSH" => one(ctx, args, |x| ok(x.cosh())),
        "TANH" => one(ctx, args, |x| Ok(x.tanh())),
        "ASINH" => one(ctx, args, |x| Ok(x.asinh())),
        "ACOSH" => one(ctx, args, |x| if x < 1.0 { Err(ErrKind::Num) } else { Ok(x.acosh()) }),
        "ATANH" => one(ctx, args, |x| if x.abs() >= 1.0 { Err(ErrKind::Num) } else { Ok(x.atanh()) }),
        "COT" => one(ctx, args, |x| if x == 0.0 { Err(ErrKind::Div0) } else { Ok(1.0 / x.tan()) }),
        "COTH" => one(ctx, args, |x| if x == 0.0 { Err(ErrKind::Div0) } else { Ok(1.0 / x.tanh()) }),
        "CSC" => one(ctx, args, |x| if x == 0.0 { Err(ErrKind::Div0) } else { Ok(1.0 / x.sin()) }),
        "CSCH" => one(ctx, args, |x| if x == 0.0 { Err(ErrKind::Div0) } else { Ok(1.0 / x.sinh()) }),
        "SEC" => one(ctx, args, |x| Ok(1.0 / x.cos())),
        "SECH" => one(ctx, args, |x| Ok(1.0 / x.cosh())),
        "ACOT" => one(ctx, args, |x| Ok(PI / 2.0 - x.atan())),
        "ACOTH" => one(ctx, args, |x| if x.abs() <= 1.0 { Err(ErrKind::Num) } else { Ok(0.5 * ((x + 1.0) / (x - 1.0)).ln()) }),
        "DEGREES" => one(ctx, args, |x| Ok(x.to_degrees())),
        "RADIANS" => one(ctx, args, |x| Ok(x.to_radians())),
        "SIGN" => one(ctx, args, |x| Ok(if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { 0.0 })),
        "FACT" => one(ctx, args, fact),
        "FACTDOUBLE" => one(ctx, args, |x| {
            if x < -1.0 {
                return Err(ErrKind::Num);
            }
            let mut n = x.trunc();
            let mut r = 1.0;
            while n > 1.0 {
                r *= n;
                n -= 2.0;
            }
            ok(r)
        }),
        "COMBIN" => numeric(ctx, args, 2, &[], &|x| combin(x[0], x[1])),
        "COMBINA" => numeric(ctx, args, 2, &[], &|x| {
            if x[0] < 0.0 || x[1] < 0.0 {
                return Err(ErrKind::Num);
            }
            if x[0] == 0.0 && x[1] == 0.0 {
                return Ok(1.0);
            }
            combin(x[0].trunc() + x[1].trunc() - 1.0, x[1])
        }),
        "PERMUT" => numeric(ctx, args, 2, &[], &|x| {
            let (n, k) = (x[0].trunc(), x[1].trunc());
            if n < 0.0 || k < 0.0 || k > n {
                return Err(ErrKind::Num);
            }
            ok((0..k as u64).fold(1.0, |a, i| a * (n - i as f64)))
        }),
        "MULTINOMIAL" => {
            let x = tri!(ctx.numbers(args, NumOpts::default()));
            if x.iter().any(|v| *v < 0.0) {
                return V::Err(ErrKind::Num);
            }
            let total: f64 = x.iter().map(|v| v.trunc()).sum();
            let mut r = tri!(fact(total));
            for v in &x {
                r /= tri!(fact(*v));
            }
            V::num(r.round())
        }
        "GCD" | "LCM" => {
            let x = tri!(ctx.numbers(args, NumOpts::default()));
            if x.iter().any(|v| *v < 0.0) {
                return V::Err(ErrKind::Num);
            }
            let x: Vec<f64> = x.iter().map(|v| v.trunc()).collect();
            if name == "GCD" {
                V::Num(x.iter().fold(0.0, |a, b| gcd(a, *b)))
            } else if x.contains(&0.0) {
                V::Num(0.0)
            } else {
                V::num(x.iter().fold(1.0, |a, b| a * b / gcd(a, *b)))
            }
        }
        "RAND" => V::Num(ctx.random()),
        "RANDBETWEEN" => {
            let lo = tri!(ctx.num(&args[0])).ceil();
            let hi = tri!(args.get(1).map(|a| ctx.num(a)).unwrap_or(Err(ErrKind::Value))).floor();
            if lo > hi {
                return V::Err(ErrKind::Num);
            }
            V::Num(lo + (ctx.random() * (hi - lo + 1.0)).floor())
        }
        "RANDARRAY" => {
            let rows = tri!(ctx.opt_num(args, 0, 1.0)) as i64;
            let cols = tri!(ctx.opt_num(args, 1, 1.0)) as i64;
            let lo = tri!(ctx.opt_num(args, 2, 0.0));
            let hi = tri!(ctx.opt_num(args, 3, 1.0));
            let whole = tri!(ctx.opt_bool(args, 4, false));
            if rows < 1 || cols < 1 || lo > hi || rows * cols > 1_000_000 {
                return V::Err(ErrKind::Value);
            }
            let data = (0..rows * cols)
                .map(|_| {
                    let r = ctx.random();
                    V::Num(if whole { lo.ceil() + (r * (hi.floor() - lo.ceil() + 1.0)).floor() } else { lo + r * (hi - lo) })
                })
                .collect();
            V::arr(Arr::new(rows as usize, cols as usize, data))
        }
        "EVEN" | "ODD" => {
            let even = name == "EVEN";
            one(ctx, args, if even { even_fn } else { odd_fn })
        }
        "SUBTOTAL" => subtotal(ctx, args),
        "AGGREGATE" => aggregate(ctx, args),
        "ROMAN" => {
            let n = tri!(ctx.num(&args[0]));
            match roman(n) {
                Ok(s) => V::Str(s),
                Err(e) => V::Err(e),
            }
        }
        "ARABIC" => V::from_result(arabic(&tri!(ctx.text(&args[0])))),
        "BASE" => {
            if let Some(e) = arity(args, 2, 3) {
                return e;
            }
            let n = tri!(ctx.num(&args[0]));
            let radix = tri!(ctx.num(&args[1])) as u32;
            let min_len = tri!(ctx.opt_num(args, 2, 0.0)) as usize;
            if n < 0.0 || !(2..=36).contains(&radix) || n >= 2f64.powi(53) {
                return V::Err(ErrKind::Num);
            }
            let mut v = n.trunc() as u64;
            let mut s = Vec::new();
            loop {
                s.push(std::char::from_digit((v % radix as u64) as u32, radix).unwrap().to_ascii_uppercase());
                v /= radix as u64;
                if v == 0 {
                    break;
                }
            }
            while s.len() < min_len {
                s.push('0');
            }
            V::Str(s.iter().rev().collect())
        }
        "DECIMAL" => {
            if let Some(e) = arity(args, 2, 2) {
                return e;
            }
            let t = tri!(ctx.text(&args[0]));
            let radix = tri!(ctx.num(&args[1])) as u32;
            if !(2..=36).contains(&radix) {
                return V::Err(ErrKind::Num);
            }
            match u64::from_str_radix(t.trim(), radix) {
                Ok(v) => V::Num(v as f64),
                Err(_) => V::Err(ErrKind::Num),
            }
        }
        "MMULT" => {
            if let Some(e) = arity(args, 2, 2) {
                return e;
            }
            let (r1, c1, a) = tri!(matrix(ctx, &args[0]));
            let (r2, c2, b) = tri!(matrix(ctx, &args[1]));
            if c1 != r2 {
                return V::Err(ErrKind::Value);
            }
            let mut out = vec![0.0; r1 * c2];
            for i in 0..r1 {
                for j in 0..c2 {
                    out[i * c2 + j] = (0..c1).map(|k| a[i * c1 + k] * b[k * c2 + j]).sum();
                }
            }
            num_arr(r1, c2, out)
        }
        "MDETERM" | "MINVERSE" => {
            let (r, c, m) = tri!(matrix(ctx, &args[0]));
            if r != c {
                return V::Err(ErrKind::Value);
            }
            let (det, inv) = lu(r, &m, name == "MINVERSE");
            if name == "MDETERM" {
                V::num(round15(det))
            } else {
                match inv {
                    Some(inv) => num_arr(r, r, inv.into_iter().map(round15).collect()),
                    None => V::Err(ErrKind::Num),
                }
            }
        }
        "MUNIT" => {
            let n = tri!(ctx.num(&args[0])) as i64;
            if !(1..=1000).contains(&n) {
                return V::Err(ErrKind::Value);
            }
            let n = n as usize;
            num_arr(n, n, (0..n * n).map(|i| if i / n == i % n { 1.0 } else { 0.0 }).collect())
        }
        "TRANSPOSE" => {
            if let Some(e) = arity(args, 1, 1) {
                return e;
            }
            let a = ctx.to_arr(ctx.eval(&args[0]));
            V::arr(a.transpose())
        }
        "SEQUENCE" => {
            if let Some(e) = arity(args, 1, 4) {
                return e;
            }
            let rows = tri!(ctx.opt_num(args, 0, 1.0)).trunc() as i64;
            let cols = tri!(ctx.opt_num(args, 1, 1.0)).trunc() as i64;
            let start = tri!(ctx.opt_num(args, 2, 1.0));
            let step = tri!(ctx.opt_num(args, 3, 1.0));
            if rows < 1 || cols < 1 {
                return V::Err(ErrKind::Calc);
            }
            if rows * cols > 1_048_576 {
                return V::Err(ErrKind::Num);
            }
            let data = (0..rows * cols).map(|i| V::num(start + step * i as f64)).collect();
            V::arr(Arr::new(rows as usize, cols as usize, data))
        }
        "SERIESSUM" => {
            if let Some(e) = arity(args, 4, 4) {
                return e;
            }
            let x = tri!(ctx.num(&args[0]));
            let n = tri!(ctx.num(&args[1]));
            let m = tri!(ctx.num(&args[2]));
            let coeffs = tri!(nums_of(ctx, &ctx.eval(&args[3])));
            let s: f64 = coeffs.iter().enumerate().map(|(i, a)| a * x.powf(n + m * i as f64)).sum();
            V::num(s)
        }
        _ => V::Err(ErrKind::Name),
    }
}

fn even_fn(x: f64) -> R {
    let a = (x.abs() / 2.0).ceil() * 2.0;
    Ok(if x < 0.0 { -a } else { a })
}

fn odd_fn(x: f64) -> R {
    let mut a = x.abs().ceil();
    if a % 2.0 == 0.0 {
        a += 1.0;
    }
    Ok(if x < 0.0 { -a } else { a })
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn n(v: Value) -> f64 {
        match v {
            Value::Num(n) => n,
            other => panic!("{other:?}"),
        }
    }
    fn close(a: Value, b: f64) {
        let x = n(a);
        assert!((x - b).abs() < 1e-9 * b.abs().max(1.0), "{x} vs {b}");
    }

    #[test]
    fn sums() {
        let wb = doc(&[("A1", "1"), ("A2", "2"), ("A3", "3"), ("A4", "x"), ("B1", "10"), ("B2", "20"), ("B3", "30"), ("C1", "a"), ("C2", "b"), ("C3", "a")]);
        assert_eq!(eval(&wb, "=SUM(A1:A4)"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=SUM(A1:A3,10,\"5\",TRUE)"), Value::Num(22.0));
        assert_eq!(eval(&wb, "=SUM(A:A)"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=SUM(1,\"x\")"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=SUMIF(A1:A3,\">1\")"), Value::Num(5.0));
        assert_eq!(eval(&wb, "=SUMIF(C1:C3,\"a\",B1:B3)"), Value::Num(40.0));
        assert_eq!(eval(&wb, "=SUMIFS(B1:B3,C1:C3,\"a\",A1:A3,\">1\")"), Value::Num(30.0));
        assert_eq!(eval(&wb, "=SUMPRODUCT(A1:A3,B1:B3)"), Value::Num(140.0));
        assert_eq!(eval(&wb, "=SUMPRODUCT((C1:C3=\"a\")*B1:B3)"), Value::Num(40.0));
        assert_eq!(eval(&wb, "=SUMPRODUCT(A1:A3,B1:B2)"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=SUMSQ(A1:A3)"), Value::Num(14.0));
        assert_eq!(eval(&wb, "=SUMX2MY2(A1:A3,A1:A3)"), Value::Num(0.0));
        assert_eq!(eval(&wb, "=SUMXMY2({1,2},{3,5})"), Value::Num(13.0));
        assert_eq!(eval(&wb, "=PRODUCT(A1:A3,2)"), Value::Num(12.0));
        assert_eq!(eval(&wb, "=SUBTOTAL(9,A1:A3)"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=SUBTOTAL(1,A1:A3)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=SUBTOTAL(3,A1:A4)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=AGGREGATE(14,6,A1:A3,2)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=AGGREGATE(9,4,A1:A3)"), Value::Num(6.0));
    }

    #[test]
    fn rounding() {
        let wb = doc(&[]);
        assert_eq!(eval(&wb, "=ROUND(2.5,0)"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=ROUND(-2.5,0)"), Value::Num(-3.0));
        assert_eq!(eval(&wb, "=ROUND(1.005,2)"), Value::Num(1.01));
        assert_eq!(eval(&wb, "=ROUND(1234.567,-2)"), Value::Num(1200.0));
        assert_eq!(eval(&wb, "=ROUNDUP(3.2,0)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=ROUNDUP(-3.2,0)"), Value::Num(-4.0));
        assert_eq!(eval(&wb, "=ROUNDDOWN(3.99,1)"), Value::Num(3.9));
        assert_eq!(eval(&wb, "=MROUND(10,3)"), Value::Num(9.0));
        assert_eq!(eval(&wb, "=MROUND(-10,3)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=CEILING(2.5,1)"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=CEILING(-2.5,-2)"), Value::Num(-4.0));
        assert_eq!(eval(&wb, "=CEILING(2.5,-1)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=CEILING.MATH(-5.5,2,1)"), Value::Num(-6.0));
        assert_eq!(eval(&wb, "=CEILING.MATH(-5.5,2)"), Value::Num(-4.0));
        assert_eq!(eval(&wb, "=FLOOR(2.5,1)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=FLOOR(-2.5,-2)"), Value::Num(-2.0));
        assert_eq!(eval(&wb, "=FLOOR.MATH(-5.5,2)"), Value::Num(-6.0));
        assert_eq!(eval(&wb, "=FLOOR.MATH(-5.5,2,1)"), Value::Num(-4.0));
        assert_eq!(eval(&wb, "=CEILING(0.3,0.1)"), Value::Num(0.3));
        assert_eq!(eval(&wb, "=INT(-3.5)"), Value::Num(-4.0));
        assert_eq!(eval(&wb, "=TRUNC(-3.57,1)"), Value::Num(-3.5));
        assert_eq!(eval(&wb, "=MOD(-3,2)"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=MOD(3,-2)"), Value::Num(-1.0));
        assert_eq!(eval(&wb, "=MOD(1,0)"), Value::Err(ErrKind::Div0));
        assert_eq!(eval(&wb, "=QUOTIENT(-7,2)"), Value::Num(-3.0));
        assert_eq!(eval(&wb, "=EVEN(1.5)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=EVEN(-1)"), Value::Num(-2.0));
        assert_eq!(eval(&wb, "=ODD(2)"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=ODD(-0.5)"), Value::Num(-1.0));
    }

    #[test]
    fn functions() {
        let wb = doc(&[]);
        assert_eq!(eval(&wb, "=POWER(2,10)"), Value::Num(1024.0));
        assert_eq!(eval(&wb, "=2^-1"), Value::Num(0.5));
        assert_eq!(eval(&wb, "=SQRT(-1)"), Value::Err(ErrKind::Num));
        close(eval(&wb, "=EXP(1)"), std::f64::consts::E);
        close(eval(&wb, "=LN(EXP(2))"), 2.0);
        assert_eq!(eval(&wb, "=LOG(8,2)"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=LOG10(1000)"), Value::Num(3.0));
        close(eval(&wb, "=SIN(PI()/2)"), 1.0);
        close(eval(&wb, "=ATAN2(1,1)"), std::f64::consts::FRAC_PI_4);
        close(eval(&wb, "=DEGREES(PI())"), 180.0);
        assert_eq!(eval(&wb, "=SIGN(-4)"), Value::Num(-1.0));
        assert_eq!(eval(&wb, "=ABS(-4)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=FACT(5)"), Value::Num(120.0));
        assert_eq!(eval(&wb, "=FACTDOUBLE(7)"), Value::Num(105.0));
        assert_eq!(eval(&wb, "=COMBIN(8,2)"), Value::Num(28.0));
        assert_eq!(eval(&wb, "=COMBINA(4,3)"), Value::Num(20.0));
        assert_eq!(eval(&wb, "=PERMUT(10,3)"), Value::Num(720.0));
        assert_eq!(eval(&wb, "=MULTINOMIAL(2,3,4)"), Value::Num(1260.0));
        assert_eq!(eval(&wb, "=GCD(24,36,48)"), Value::Num(12.0));
        assert_eq!(eval(&wb, "=LCM(4,6)"), Value::Num(12.0));
        assert_eq!(eval(&wb, "=ROMAN(1999)"), Value::Str("MCMXCIX".into()));
        assert_eq!(eval(&wb, "=ARABIC(\"MCMXCIX\")"), Value::Num(1999.0));
        assert_eq!(eval(&wb, "=BASE(255,16,4)"), Value::Str("00FF".into()));
        assert_eq!(eval(&wb, "=DECIMAL(\"FF\",16)"), Value::Num(255.0));
        assert_eq!(eval(&wb, "=MDETERM({1,2;3,4})"), Value::Num(-2.0));
        assert_eq!(eval(&wb, "=INDEX(MINVERSE({4,7;2,6}),1,1)"), Value::Num(0.6));
        assert_eq!(eval(&wb, "=SUM(MMULT({1,2;3,4},{5;6}))"), Value::Num(56.0));
        assert_eq!(eval(&wb, "=SUM(MUNIT(3))"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=INDEX(TRANSPOSE({1,2,3}),3,1)"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=SUM(SEQUENCE(3,2,10,5))"), Value::Num(135.0));
        assert_eq!(eval(&wb, "=SERIESSUM(2,0,1,{1,1,1})"), Value::Num(7.0));
        let r = n(eval(&wb, "=RAND()"));
        assert!((0.0..1.0).contains(&r));
        let r = n(eval(&wb, "=RANDBETWEEN(5,7)"));
        assert!((5.0..=7.0).contains(&r) && r.fract() == 0.0);
        assert_eq!(eval(&wb, "=ROWS(RANDARRAY(4,2))"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=SUM(ABS({-1,2,-3}))"), Value::Num(6.0));
    }
}
