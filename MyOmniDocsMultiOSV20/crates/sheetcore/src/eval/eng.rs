//! Engineering functions: unit conversion, number bases, bits, error function, complex numbers.

use super::{to_num, to_str, Ctx, V};
use crate::formula::Expr;
use crate::value::{num_text, ErrKind};

pub const NAMES: &[&str] = &[
    "BESSELI",
    "BESSELJ",
    "BESSELK",
    "BESSELY",
    "BIN2DEC",
    "BIN2HEX",
    "BIN2OCT",
    "BITAND",
    "BITLSHIFT",
    "BITOR",
    "BITRSHIFT",
    "BITXOR",
    "COMPLEX",
    "CONVERT",
    "DEC2BIN",
    "DEC2HEX",
    "DEC2OCT",
    "DELTA",
    "ERF",
    "ERF.PRECISE",
    "ERFC",
    "ERFC.PRECISE",
    "GESTEP",
    "HEX2BIN",
    "HEX2DEC",
    "HEX2OCT",
    "IMABS",
    "IMAGINARY",
    "IMARGUMENT",
    "IMCONJUGATE",
    "IMCOS",
    "IMCOSH",
    "IMCOT",
    "IMCSC",
    "IMCSCH",
    "IMDIV",
    "IMEXP",
    "IMLN",
    "IMLOG10",
    "IMLOG2",
    "IMPOWER",
    "IMPRODUCT",
    "IMREAL",
    "IMSEC",
    "IMSECH",
    "IMSIN",
    "IMSINH",
    "IMSQRT",
    "IMSUB",
    "IMSUM",
    "IMTAN",
    "OCT2BIN",
    "OCT2DEC",
    "OCT2HEX",
];

type R<T> = Result<T, ErrKind>;

fn wrong(args: &[Expr], min: usize, max: usize) -> bool {
    args.len() < min || args.len() > max
}

fn opt(v: &[V], i: usize) -> Option<&V> {
    v.get(i).filter(|x| !x.is_empty())
}

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    let bad = || Some(V::Err(ErrKind::Value));
    let v = match name {
        "CONVERT" => {
            if wrong(args, 3, 3) {
                return bad();
            }
            ctx.lift_args(args, &|a| V::from_result((|| convert(to_num(&a[0])?, &to_str(&a[1])?, &to_str(&a[2])?))()))
        }
        "DEC2BIN" | "DEC2OCT" | "DEC2HEX" => {
            if wrong(args, 1, 2) {
                return bad();
            }
            let radix = radix_of(&name[4..]);
            ctx.lift_args(args, &|a| {
                str_result((|| {
                    let n = to_num(&a[0])?.trunc();
                    let places = places_arg(opt(a, 1))?;
                    from_dec(n as i64, radix, places)
                })())
            })
        }
        "BIN2DEC" | "OCT2DEC" | "HEX2DEC" => {
            if wrong(args, 1, 1) {
                return bad();
            }
            let radix = radix_of(&name[..3]);
            ctx.lift_args(args, &|a| V::from_result((|| Ok(to_dec(&base_text(&a[0])?, radix)? as f64))()))
        }
        "BIN2OCT" | "BIN2HEX" | "OCT2BIN" | "OCT2HEX" | "HEX2BIN" | "HEX2OCT" => {
            if wrong(args, 1, 2) {
                return bad();
            }
            let from = radix_of(&name[..3]);
            let to = radix_of(&name[4..]);
            ctx.lift_args(args, &|a| {
                str_result((|| {
                    let n = to_dec(&base_text(&a[0])?, from)?;
                    let places = places_arg(opt(a, 1))?;
                    from_dec(n, to, places)
                })())
            })
        }
        "BITAND" | "BITOR" | "BITXOR" => {
            if wrong(args, 2, 2) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let (x, y) = (bit_arg(&a[0])?, bit_arg(&a[1])?);
                    Ok(match name {
                        "BITAND" => x & y,
                        "BITOR" => x | y,
                        _ => x ^ y,
                    } as f64)
                })())
            })
        }
        "BITLSHIFT" | "BITRSHIFT" => {
            if wrong(args, 2, 2) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let x = bit_arg(&a[0])?;
                    let mut s = to_num(&a[1])?.trunc() as i64;
                    if s.abs() > 53 {
                        return Err(ErrKind::Num);
                    }
                    if name == "BITRSHIFT" {
                        s = -s;
                    }
                    let r = if s >= 0 { (x as u128) << s } else { (x >> (-s)) as u128 };
                    if r >= 1u128 << 48 {
                        return Err(ErrKind::Num);
                    }
                    Ok(r as f64)
                })())
            })
        }
        "DELTA" => {
            if wrong(args, 1, 2) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let x = to_num(&a[0])?;
                    let y = match opt(a, 1) {
                        Some(v) => to_num(v)?,
                        None => 0.0,
                    };
                    Ok(if x == y { 1.0 } else { 0.0 })
                })())
            })
        }
        "GESTEP" => {
            if wrong(args, 1, 2) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let x = to_num(&a[0])?;
                    let y = match opt(a, 1) {
                        Some(v) => to_num(v)?,
                        None => 0.0,
                    };
                    Ok(if x >= y { 1.0 } else { 0.0 })
                })())
            })
        }
        "ERF" => {
            if wrong(args, 1, 2) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let lo = to_num(&a[0])?;
                    Ok(match opt(a, 1) {
                        Some(v) => erf(to_num(v)?) - erf(lo),
                        None => erf(lo),
                    })
                })())
            })
        }
        "ERF.PRECISE" | "ERFC" | "ERFC.PRECISE" => {
            if wrong(args, 1, 1) {
                return bad();
            }
            let c = name.starts_with("ERFC");
            ctx.lift_args(args, &|a| V::from_result(to_num(&a[0]).map(|x| if c { erfc(x) } else { erf(x) })))
        }
        "BESSELJ" | "BESSELI" => {
            if wrong(args, 2, 2) {
                return bad();
            }
            let modified = name == "BESSELI";
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let x = to_num(&a[0])?;
                    let n = to_num(&a[1])?.trunc();
                    if n < 0.0 {
                        return Err(ErrKind::Num);
                    }
                    Ok(bessel(x, n as i32, modified))
                })())
            })
        }
        "BESSELK" | "BESSELY" => {
            if wrong(args, 2, 2) {
                return bad();
            }
            let k = name == "BESSELK";
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let x = to_num(&a[0])?;
                    let n = to_num(&a[1])?.trunc();
                    if n < 0.0 || x <= 0.0 {
                        return Err(ErrKind::Num);
                    }
                    let r = if k { bessel_k(x, n as i32) } else { bessel_y(x, n as i32) };
                    if r.is_finite() {
                        Ok(r)
                    } else {
                        Err(ErrKind::Num)
                    }
                })())
            })
        }
        "IMSIN" | "IMCOS" | "IMTAN" | "IMCOT" | "IMSEC" | "IMCSC" | "IMSINH" | "IMCOSH" | "IMSECH" | "IMCSCH" | "IMLOG10" | "IMLOG2" => {
            if wrong(args, 1, 1) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                str_result((|| {
                    let (z, j) = complex_arg(&a[0])?;
                    Ok(fmt_complex(im_func(name, z)?, j))
                })())
            })
        }
        "COMPLEX" => {
            if wrong(args, 2, 3) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                str_result((|| {
                    let re = to_num(&a[0])?;
                    let im = to_num(&a[1])?;
                    let suffix = match opt(a, 2) {
                        Some(v) => to_str(v)?,
                        None => "i".into(),
                    };
                    if suffix != "i" && suffix != "j" {
                        return Err(ErrKind::Value);
                    }
                    Ok(fmt_complex(C { re, im }, suffix.starts_with('j')))
                })())
            })
        }
        "IMREAL" | "IMAGINARY" | "IMABS" | "IMARGUMENT" => {
            if wrong(args, 1, 1) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let (z, _) = complex_arg(&a[0])?;
                    Ok(match name {
                        "IMREAL" => z.re,
                        "IMAGINARY" => z.im,
                        "IMABS" => z.re.hypot(z.im),
                        _ => {
                            if z.re == 0.0 && z.im == 0.0 {
                                return Err(ErrKind::Div0);
                            }
                            z.im.atan2(z.re)
                        }
                    })
                })())
            })
        }
        "IMCONJUGATE" | "IMSQRT" | "IMEXP" | "IMLN" => {
            if wrong(args, 1, 1) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                str_result((|| {
                    let (z, j) = complex_arg(&a[0])?;
                    let r = match name {
                        "IMCONJUGATE" => C { re: z.re, im: -z.im },
                        "IMSQRT" => z.powf(0.5),
                        "IMEXP" => {
                            let e = z.re.exp();
                            C { re: e * z.im.cos(), im: e * z.im.sin() }
                        }
                        _ => {
                            if z.re == 0.0 && z.im == 0.0 {
                                return Err(ErrKind::Num);
                            }
                            C { re: z.re.hypot(z.im).ln(), im: z.im.atan2(z.re) }
                        }
                    };
                    Ok(fmt_complex(r, j))
                })())
            })
        }
        "IMPOWER" => {
            if wrong(args, 2, 2) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                str_result((|| {
                    let (z, j) = complex_arg(&a[0])?;
                    let p = to_num(&a[1])?;
                    if z.re == 0.0 && z.im == 0.0 && p <= 0.0 {
                        return Err(ErrKind::Num);
                    }
                    Ok(fmt_complex(z.powf(p), j))
                })())
            })
        }
        "IMSUB" | "IMDIV" => {
            if wrong(args, 2, 2) {
                return bad();
            }
            ctx.lift_args(args, &|a| {
                str_result((|| {
                    let (x, j1) = complex_arg(&a[0])?;
                    let (y, j2) = complex_arg(&a[1])?;
                    let r = if name == "IMSUB" {
                        C { re: x.re - y.re, im: x.im - y.im }
                    } else {
                        let d = y.re * y.re + y.im * y.im;
                        if d == 0.0 {
                            return Err(ErrKind::Num);
                        }
                        C { re: (x.re * y.re + x.im * y.im) / d, im: (x.im * y.re - x.re * y.im) / d }
                    };
                    Ok(fmt_complex(r, j1 || j2))
                })())
            })
        }
        "IMSUM" | "IMPRODUCT" => {
            if args.is_empty() {
                return bad();
            }
            let product = name == "IMPRODUCT";
            str_result((|| {
                let mut acc = if product { C { re: 1.0, im: 0.0 } } else { C { re: 0.0, im: 0.0 } };
                let mut j = false;
                let mut err = None;
                ctx.visit(args, super::NumOpts::default(), &mut |v, _| {
                    if err.is_some() || v.is_empty() {
                        return Ok(());
                    }
                    match complex_arg(v) {
                        Ok((z, jj)) => {
                            j |= jj;
                            acc = if product { acc.mul(z) } else { C { re: acc.re + z.re, im: acc.im + z.im } };
                        }
                        Err(e) => err = Some(e),
                    }
                    Ok(())
                })?;
                if let Some(e) = err {
                    return Err(e);
                }
                Ok(fmt_complex(acc, j))
            })())
        }
        _ => return None,
    };
    Some(v)
}

fn str_result(r: R<String>) -> V {
    match r {
        Ok(s) => V::Str(s),
        Err(e) => V::Err(e),
    }
}

// ───────────────────────── number bases

fn radix_of(s: &str) -> u32 {
    match s {
        "BIN" => 2,
        "OCT" => 8,
        "DEC" => 10,
        _ => 16,
    }
}

/// Valid range of a 10-digit two's complement number in this radix.
fn range(radix: u32) -> (i64, i64) {
    let half = (radix as i64).pow(10) / 2;
    (-half, half - 1)
}

fn places_arg(v: Option<&V>) -> R<Option<usize>> {
    match v {
        None => Ok(None),
        Some(v) => {
            let p = to_num(v)?.trunc();
            if !(0.0..=10.0).contains(&p) {
                return Err(ErrKind::Num);
            }
            Ok(Some(p as usize))
        }
    }
}

fn from_dec(n: i64, radix: u32, places: Option<usize>) -> R<String> {
    let (lo, hi) = range(radix);
    if n < lo || n > hi {
        return Err(ErrKind::Num);
    }
    if n < 0 {
        let full = (radix as i64).pow(10) + n;
        return Ok(to_radix(full as u64, radix));
    }
    let s = to_radix(n as u64, radix);
    match places {
        Some(p) if p < s.len() => Err(ErrKind::Num),
        Some(p) => Ok(format!("{s:0>p$}")),
        None => Ok(s),
    }
}

fn to_radix(mut n: u64, radix: u32) -> String {
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(std::char::from_digit((n % radix as u64) as u32, radix).unwrap().to_ascii_uppercase());
        n /= radix as u64;
    }
    out.iter().rev().collect()
}

fn base_text(v: &V) -> R<String> {
    match v {
        V::Num(n) => {
            if *n < 0.0 || n.fract() != 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(format!("{}", *n as u64))
        }
        V::Bool(_) => Err(ErrKind::Value),
        other => Ok(to_str(other)?.trim().to_string()),
    }
}

fn to_dec(s: &str, radix: u32) -> R<i64> {
    if s.len() > 10 {
        return Err(ErrKind::Num);
    }
    if s.is_empty() {
        return Ok(0);
    }
    let n = u64::from_str_radix(s, radix).map_err(|_| ErrKind::Num)? as i64;
    let full = (radix as i64).pow(10);
    Ok(if s.len() == 10 && n >= full / 2 { n - full } else { n })
}

fn bit_arg(v: &V) -> R<u64> {
    let n = to_num(v)?;
    if n < 0.0 || n.fract() != 0.0 || n >= 281_474_976_710_656.0 {
        return Err(ErrKind::Num);
    }
    Ok(n as u64)
}

// ───────────────────────── error function, Bessel

/// erf with ~1e-15 accuracy: series near zero, continued fraction for the tail.
pub fn erf(x: f64) -> f64 {
    if x.abs() < 2.5 {
        let mut sum = x;
        let mut term = x;
        let x2 = x * x;
        let mut n = 0.0;
        loop {
            n += 1.0;
            term *= -x2 / n;
            let t = term / (2.0 * n + 1.0);
            sum += t;
            if t.abs() <= 1e-17 * sum.abs() || n > 300.0 {
                break;
            }
        }
        sum * 2.0 / std::f64::consts::PI.sqrt()
    } else {
        let c = erfc(x.abs());
        if x > 0.0 {
            1.0 - c
        } else {
            c - 1.0
        }
    }
}

pub fn erfc(x: f64) -> f64 {
    if x < 2.5 {
        return 1.0 - erf(x);
    }
    // Lentz continued fraction: erfc(x) = exp(-x²)/√π · 1/(x + 1/2/(x + 1/(x + 3/2/(x + …)))).
    let tiny = 1e-300;
    let mut f = x;
    let mut c = x;
    let mut d = 0.0;
    for k in 1..300 {
        let a = k as f64 / 2.0;
        d = x + a * d;
        if d.abs() < tiny {
            d = tiny;
        }
        c = x + a / c;
        if c.abs() < tiny {
            c = tiny;
        }
        d = 1.0 / d;
        let delta = c * d;
        f *= delta;
        if (delta - 1.0).abs() < 1e-16 {
            break;
        }
    }
    (-x * x).exp() / std::f64::consts::PI.sqrt() / f
}

fn bessel(x: f64, n: i32, modified: bool) -> f64 {
    let half = x / 2.0;
    let mut fact_k = 1.0;
    let mut fact_kn: f64 = (1..=n).map(|i| i as f64).product();
    let mut sum = 0.0;
    for k in 0..200 {
        if k > 0 {
            fact_k *= k as f64;
            fact_kn *= (k + n) as f64;
        }
        let sign = if !modified && k % 2 == 1 { -1.0 } else { 1.0 };
        let term = sign * half.powi(2 * k + n) / (fact_k * fact_kn);
        sum += term;
        if term.abs() < 1e-17 * sum.abs().max(1e-300) && k > 2 {
            break;
        }
    }
    sum
}

/// Bessel function of the second kind Y_n (polynomial approximations for
/// Y0 and Y1, then upward recurrence).
fn bessel_y(x: f64, n: i32) -> f64 {
    let y0 = || {
        if x < 8.0 {
            let y = x * x;
            let a = -2957821389.0 + y * (7062834065.0 + y * (-512359803.6 + y * (10879881.29 + y * (-86327.92757 + y * 228.4622733))));
            let b = 40076544269.0 + y * (745249964.8 + y * (7189466.438 + y * (47447.26470 + y * (226.1030244 + y))));
            a / b + 0.636619772 * bessel(x, 0, false) * x.ln()
        } else {
            let z = 8.0 / x;
            let y = z * z;
            let xx = x - 0.785398164;
            let a = 1.0 + y * (-0.1098628627e-2 + y * (0.2734510407e-4 + y * (-0.2073370639e-5 + y * 0.2093887211e-6)));
            let b = -0.1562499995e-1 + y * (0.1430488765e-3 + y * (-0.6911147651e-5 + y * (0.7621095161e-6 + y * -0.934945152e-7)));
            (0.636619772 / x).sqrt() * (xx.sin() * a + z * xx.cos() * b)
        }
    };
    let y1 = || {
        if x < 8.0 {
            let y = x * x;
            let a = x * (-0.4900604943e13 + y * (0.1275274390e13 + y * (-0.5153438139e11 + y * (0.7349264551e9 + y * (-0.4237922726e7 + y * 0.8511937935e4)))));
            let b = 0.2499580570e14 + y * (0.4244419664e12 + y * (0.3733650367e10 + y * (0.2245904002e8 + y * (0.1020426050e6 + y * (0.3549632885e3 + y)))));
            a / b + 0.636619772 * (bessel(x, 1, false) * x.ln() - 1.0 / x)
        } else {
            let z = 8.0 / x;
            let y = z * z;
            let xx = x - 2.356194491;
            let a = 1.0 + y * (0.183105e-2 + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * -0.240337019e-6)));
            let b = 0.04687499995 + y * (-0.2002690873e-3 + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)));
            (0.636619772 / x).sqrt() * (xx.sin() * a + z * xx.cos() * b)
        }
    };
    match n {
        0 => y0(),
        1 => y1(),
        _ => {
            let tox = 2.0 / x;
            let (mut bym, mut by) = (y0(), y1());
            for j in 1..n {
                let byp = j as f64 * tox * by - bym;
                bym = by;
                by = byp;
            }
            by
        }
    }
}

/// Modified Bessel function of the second kind K_n (polynomial
/// approximations for K0 and K1, then upward recurrence).
fn bessel_k(x: f64, n: i32) -> f64 {
    let k0 = || {
        if x <= 2.0 {
            let y = x * x / 4.0;
            -(x / 2.0).ln() * bessel(x, 0, true) + (-0.57721566 + y * (0.42278420 + y * (0.23069756 + y * (0.3488590e-1 + y * (0.262698e-2 + y * (0.10750e-3 + y * 0.74e-5))))))
        } else {
            let y = 2.0 / x;
            (-x).exp() / x.sqrt() * (1.25331414 + y * (-0.7832358e-1 + y * (0.2189568e-1 + y * (-0.1062446e-1 + y * (0.587872e-2 + y * (-0.251540e-2 + y * 0.53208e-3))))))
        }
    };
    let k1 = || {
        if x <= 2.0 {
            let y = x * x / 4.0;
            (x / 2.0).ln() * bessel(x, 1, true) + (1.0 / x) * (1.0 + y * (0.15443144 + y * (-0.67278579 + y * (-0.18156897 + y * (-0.1919402e-1 + y * (-0.110404e-2 + y * -0.4686e-4))))))
        } else {
            let y = 2.0 / x;
            (-x).exp() / x.sqrt() * (1.25331414 + y * (0.23498619 + y * (-0.3655620e-1 + y * (0.1504268e-1 + y * (-0.780353e-2 + y * (0.325614e-2 + y * -0.68245e-3))))))
        }
    };
    match n {
        0 => k0(),
        1 => k1(),
        _ => {
            let tox = 2.0 / x;
            let (mut bkm, mut bk) = (k0(), k1());
            for j in 1..n {
                let bkp = bkm + j as f64 * tox * bk;
                bkm = bk;
                bk = bkp;
            }
            bk
        }
    }
}

/// Complex trigonometric, hyperbolic and logarithm functions.
fn im_func(name: &str, z: C) -> R<C> {
    let (a, b) = (z.re, z.im);
    let sin = C { re: a.sin() * b.cosh(), im: a.cos() * b.sinh() };
    let cos = C { re: a.cos() * b.cosh(), im: -a.sin() * b.sinh() };
    let sinh = C { re: a.sinh() * b.cos(), im: a.cosh() * b.sin() };
    let cosh = C { re: a.cosh() * b.cos(), im: a.sinh() * b.sin() };
    let one = C { re: 1.0, im: 0.0 };
    let r = match name {
        "IMSIN" => sin,
        "IMCOS" => cos,
        "IMTAN" => sin.div(cos)?,
        "IMCOT" => cos.div(sin)?,
        "IMSEC" => one.div(cos)?,
        "IMCSC" => one.div(sin)?,
        "IMSINH" => sinh,
        "IMCOSH" => cosh,
        "IMSECH" => one.div(cosh)?,
        "IMCSCH" => one.div(sinh)?,
        _ => {
            if a == 0.0 && b == 0.0 {
                return Err(ErrKind::Num);
            }
            let base = if name == "IMLOG10" { std::f64::consts::LN_10 } else { std::f64::consts::LN_2 };
            C { re: a.hypot(b).ln() / base, im: b.atan2(a) / base }
        }
    };
    if r.re.is_finite() && r.im.is_finite() {
        Ok(r)
    } else {
        Err(ErrKind::Num)
    }
}

// ───────────────────────── complex numbers

#[derive(Clone, Copy, Debug)]
struct C {
    re: f64,
    im: f64,
}

impl C {
    fn div(self, o: C) -> R<C> {
        let d = o.re * o.re + o.im * o.im;
        if d == 0.0 {
            return Err(ErrKind::Num);
        }
        Ok(C { re: (self.re * o.re + self.im * o.im) / d, im: (self.im * o.re - self.re * o.im) / d })
    }
    fn mul(self, o: C) -> C {
        C { re: self.re * o.re - self.im * o.im, im: self.re * o.im + self.im * o.re }
    }
    fn powf(self, p: f64) -> C {
        let r = self.re.hypot(self.im);
        if r == 0.0 {
            return C { re: 0.0, im: 0.0 };
        }
        let t = self.im.atan2(self.re);
        let rp = r.powf(p);
        C { re: rp * (t * p).cos(), im: rp * (t * p).sin() }
    }
}

/// Parses "3+4i", "-2.5j", "i", "1e3-i", "7". Returns (number, uses j).
fn parse_complex(s: &str) -> R<(C, bool)> {
    let s = s.trim();
    if s.is_empty() {
        return Ok((C { re: 0.0, im: 0.0 }, false));
    }
    let (body, j) = match s.chars().last() {
        Some('i') => (&s[..s.len() - 1], Some(false)),
        Some('j') => (&s[..s.len() - 1], Some(true)),
        _ => (s, None),
    };
    let num = |t: &str| -> R<f64> {
        match t {
            "" | "+" => Ok(1.0),
            "-" => Ok(-1.0),
            _ => {
                if t.contains(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '+' | '-' | 'e' | 'E'))) {
                    return Err(ErrKind::Num);
                }
                t.parse().map_err(|_| ErrKind::Num)
            }
        }
    };
    match j {
        None => Ok((C { re: num_strict(body)?, im: 0.0 }, false)),
        Some(j) => {
            // Split at the last sign that is not part of an exponent.
            let bytes = body.as_bytes();
            let mut split = None;
            for i in (1..bytes.len()).rev() {
                if (bytes[i] == b'+' || bytes[i] == b'-') && !matches!(bytes[i - 1], b'e' | b'E') {
                    split = Some(i);
                    break;
                }
            }
            match split {
                Some(i) => Ok((C { re: num_strict(&body[..i])?, im: num(&body[i..])? }, j)),
                None => Ok((C { re: 0.0, im: num(body)? }, j)),
            }
        }
    }
}

fn num_strict(t: &str) -> R<f64> {
    if t.is_empty() || t.contains(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '+' | '-' | 'e' | 'E'))) {
        return Err(ErrKind::Num);
    }
    t.parse().map_err(|_| ErrKind::Num)
}

fn complex_arg(v: &V) -> R<(C, bool)> {
    match v {
        V::Num(n) => Ok((C { re: *n, im: 0.0 }, false)),
        V::Empty => Ok((C { re: 0.0, im: 0.0 }, false)),
        V::Bool(_) => Err(ErrKind::Value),
        V::Err(e) => Err(*e),
        other => parse_complex(&to_str(other)?),
    }
}

fn fmt_complex(z: C, j: bool) -> String {
    let clean = |x: f64| if x.abs() < 1e-15 { 0.0 } else { x };
    let (re, im) = (clean(z.re), clean(z.im));
    let unit = if j { "j" } else { "i" };
    if im == 0.0 {
        return num_text(re);
    }
    let im_text = match im {
        1.0 => unit.to_string(),
        -1.0 => format!("-{unit}"),
        _ => format!("{}{unit}", num_text(im)),
    };
    if re == 0.0 {
        return im_text;
    }
    let sign = if im > 0.0 { "+" } else { "" };
    format!("{}{sign}{im_text}", num_text(re))
}

// ───────────────────────── units

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Mass,
    Distance,
    Time,
    Pressure,
    Force,
    Energy,
    Power,
    Volume,
    Area,
    Speed,
    Information,
}

/// (name, kind, factor to the base unit, prefix power: 0 none, 1 plain, 2 squared, 3 cubed).
const UNITS: &[(&str, Kind, f64, i32)] = &[
    // Mass (gram).
    ("g", Kind::Mass, 1.0, 1),
    ("lbm", Kind::Mass, 453.59237, 0),
    ("ozm", Kind::Mass, 28.349523125, 0),
    ("ton", Kind::Mass, 907184.74, 0),
    ("stone", Kind::Mass, 6350.29318, 0),
    ("grain", Kind::Mass, 0.06479891, 0),
    ("sg", Kind::Mass, 14593.9029372064, 0),
    ("uk_ton", Kind::Mass, 1016046.9088, 0),
    // Distance (metre).
    ("m", Kind::Distance, 1.0, 1),
    ("mi", Kind::Distance, 1609.344, 0),
    ("Nmi", Kind::Distance, 1852.0, 0),
    ("in", Kind::Distance, 0.0254, 0),
    ("ft", Kind::Distance, 0.3048, 0),
    ("yd", Kind::Distance, 0.9144, 0),
    ("ang", Kind::Distance, 1e-10, 1),
    ("ly", Kind::Distance, 9460730472580800.0, 0),
    ("Pica", Kind::Distance, 0.0254 / 72.0, 0),
    ("pica", Kind::Distance, 0.0254 / 6.0, 0),
    ("survey_mi", Kind::Distance, 1609.34721869444, 0),
    // Time (second).
    ("yr", Kind::Time, 31557600.0, 0),
    ("day", Kind::Time, 86400.0, 0),
    ("d", Kind::Time, 86400.0, 0),
    ("hr", Kind::Time, 3600.0, 0),
    ("mn", Kind::Time, 60.0, 0),
    ("min", Kind::Time, 60.0, 0),
    ("sec", Kind::Time, 1.0, 1),
    ("s", Kind::Time, 1.0, 1),
    // Pressure (pascal).
    ("Pa", Kind::Pressure, 1.0, 1),
    ("p", Kind::Pressure, 1.0, 1),
    ("atm", Kind::Pressure, 101325.0, 1),
    ("at", Kind::Pressure, 101325.0, 1),
    ("mmHg", Kind::Pressure, 133.322368421, 1),
    ("Torr", Kind::Pressure, 133.322368421, 0),
    ("psi", Kind::Pressure, 6894.75729316836, 0),
    // Force (newton).
    ("N", Kind::Force, 1.0, 1),
    ("dyn", Kind::Force, 1e-5, 1),
    ("dy", Kind::Force, 1e-5, 1),
    ("lbf", Kind::Force, 4.4482216152605, 0),
    ("pond", Kind::Force, 0.00980665, 1),
    // Energy (joule).
    ("J", Kind::Energy, 1.0, 1),
    ("e", Kind::Energy, 1e-7, 1),
    ("c", Kind::Energy, 4.184, 1),
    ("cal", Kind::Energy, 4.1868, 1),
    ("eV", Kind::Energy, 1.602176487e-19, 1),
    ("ev", Kind::Energy, 1.602176487e-19, 1),
    ("HPh", Kind::Energy, 2684519.53769617, 0),
    ("hh", Kind::Energy, 2684519.53769617, 0),
    ("Wh", Kind::Energy, 3600.0, 1),
    ("wh", Kind::Energy, 3600.0, 1),
    ("flb", Kind::Energy, 1.3558179483314, 0),
    ("BTU", Kind::Energy, 1055.05585262, 0),
    ("btu", Kind::Energy, 1055.05585262, 0),
    // Power (watt).
    ("W", Kind::Power, 1.0, 1),
    ("w", Kind::Power, 1.0, 1),
    ("HP", Kind::Power, 745.69987158227, 0),
    ("h", Kind::Power, 745.69987158227, 0),
    ("PS", Kind::Power, 735.49875, 0),
    // Volume (cubic metre).
    ("m3", Kind::Volume, 1.0, 3),
    ("l", Kind::Volume, 0.001, 1),
    ("L", Kind::Volume, 0.001, 1),
    ("lt", Kind::Volume, 0.001, 1),
    ("tsp", Kind::Volume, 4.92892159375e-6, 0),
    ("tbs", Kind::Volume, 1.478676478125e-5, 0),
    ("oz", Kind::Volume, 2.95735295625e-5, 0),
    ("cup", Kind::Volume, 2.365882365e-4, 0),
    ("pt", Kind::Volume, 4.73176473e-4, 0),
    ("us_pt", Kind::Volume, 4.73176473e-4, 0),
    ("uk_pt", Kind::Volume, 5.6826125e-4, 0),
    ("qt", Kind::Volume, 9.46352946e-4, 0),
    ("uk_qt", Kind::Volume, 1.1365225e-3, 0),
    ("gal", Kind::Volume, 3.785411784e-3, 0),
    ("uk_gal", Kind::Volume, 4.54609e-3, 0),
    ("ft3", Kind::Volume, 0.028316846592, 0),
    ("in3", Kind::Volume, 1.6387064e-5, 0),
    ("yd3", Kind::Volume, 0.764554857984, 0),
    ("barrel", Kind::Volume, 0.158987294928, 0),
    // Area (square metre).
    ("m2", Kind::Area, 1.0, 2),
    ("ha", Kind::Area, 10000.0, 0),
    ("ar", Kind::Area, 100.0, 1),
    ("uk_acre", Kind::Area, 4046.8564224, 0),
    ("us_acre", Kind::Area, 4046.87260987425, 0),
    ("ft2", Kind::Area, 0.09290304, 0),
    ("in2", Kind::Area, 6.4516e-4, 0),
    ("yd2", Kind::Area, 0.83612736, 0),
    ("mi2", Kind::Area, 2589988.110336, 0),
    // Speed (metre per second).
    ("m/s", Kind::Speed, 1.0, 1),
    ("m/sec", Kind::Speed, 1.0, 1),
    ("m/h", Kind::Speed, 1.0 / 3600.0, 1),
    ("m/hr", Kind::Speed, 1.0 / 3600.0, 1),
    ("mph", Kind::Speed, 0.44704, 0),
    ("kn", Kind::Speed, 1852.0 / 3600.0, 0),
    ("admkn", Kind::Speed, 0.514773333333333, 0),
    // Information (bit).
    ("bit", Kind::Information, 1.0, 1),
    ("byte", Kind::Information, 8.0, 1),
];

const PREFIXES: &[(&str, f64)] = &[
    ("Y", 1e24),
    ("Z", 1e21),
    ("E", 1e18),
    ("P", 1e15),
    ("T", 1e12),
    ("G", 1e9),
    ("M", 1e6),
    ("k", 1e3),
    ("h", 1e2),
    ("da", 1e1),
    ("e", 1e1),
    ("d", 1e-1),
    ("c", 1e-2),
    ("m", 1e-3),
    ("u", 1e-6),
    ("n", 1e-9),
    ("p", 1e-12),
    ("f", 1e-15),
    ("a", 1e-18),
    ("z", 1e-21),
    ("y", 1e-24),
];

const BINARY_PREFIXES: &[(&str, f64)] = &[
    ("ki", 1024.0),
    ("Mi", 1048576.0),
    ("Gi", 1073741824.0),
    ("Ti", 1099511627776.0),
    ("Pi", 1125899906842624.0),
    ("Ei", 1152921504606846976.0),
    ("Zi", 1180591620717411303424.0),
    ("Yi", 1208925819614629174706176.0),
];

#[derive(Clone, Copy, PartialEq)]
enum Temp {
    C,
    F,
    K,
    Rank,
    Reau,
}

enum Unit {
    Linear(Kind, f64),
    Temp(Temp, f64),
}

fn temp_unit(s: &str) -> Option<Temp> {
    Some(match s {
        "C" | "cel" => Temp::C,
        "F" | "fah" => Temp::F,
        "K" | "kel" => Temp::K,
        "Rank" => Temp::Rank,
        "Reau" => Temp::Reau,
        _ => return None,
    })
}

fn lookup_unit(s: &str) -> Option<Unit> {
    if let Some(t) = temp_unit(s) {
        return Some(Unit::Temp(t, 1.0));
    }
    if let Some(&(_, k, f, _)) = UNITS.iter().find(|u| u.0 == s) {
        return Some(Unit::Linear(k, f));
    }
    for &(p, pf) in BINARY_PREFIXES {
        if let Some(rest) = s.strip_prefix(p) {
            if let Some(&(_, k, f, _)) = UNITS.iter().find(|u| u.0 == rest && u.1 == Kind::Information) {
                return Some(Unit::Linear(k, f * pf));
            }
        }
    }
    for &(p, pf) in PREFIXES {
        if let Some(rest) = s.strip_prefix(p) {
            if rest.is_empty() {
                continue;
            }
            if rest == "K" || rest == "kel" {
                return Some(Unit::Temp(Temp::K, pf));
            }
            if let Some(&(_, k, f, pow)) = UNITS.iter().find(|u| u.0 == rest && u.3 > 0) {
                return Some(Unit::Linear(k, f * pf.powi(pow)));
            }
        }
    }
    None
}

fn to_kelvin(x: f64, t: Temp) -> f64 {
    match t {
        Temp::C => x + 273.15,
        Temp::F => (x - 32.0) * 5.0 / 9.0 + 273.15,
        Temp::K => x,
        Temp::Rank => x * 5.0 / 9.0,
        Temp::Reau => x * 1.25 + 273.15,
    }
}

fn from_kelvin(k: f64, t: Temp) -> f64 {
    match t {
        Temp::C => k - 273.15,
        Temp::F => (k - 273.15) * 9.0 / 5.0 + 32.0,
        Temp::K => k,
        Temp::Rank => k * 9.0 / 5.0,
        Temp::Reau => (k - 273.15) * 0.8,
    }
}

fn convert(x: f64, from: &str, to: &str) -> R<f64> {
    let (Some(a), Some(b)) = (lookup_unit(from), lookup_unit(to)) else { return Err(ErrKind::NA) };
    match (a, b) {
        (Unit::Linear(ka, fa), Unit::Linear(kb, fb)) if ka == kb => Ok(x * fa / fb),
        (Unit::Temp(ta, fa), Unit::Temp(tb, fb)) => Ok(from_kelvin(to_kelvin(x * fa, ta), tb) / fb),
        _ => Err(ErrKind::NA),
    }
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn near(wb: &crate::workbook::Workbook, f: &str, want: f64) {
        match eval(wb, f) {
            Value::Num(x) => assert!((x - want).abs() <= 1e-8 * want.abs().max(1.0), "{f}: {x} != {want}"),
            other => panic!("{f}: {other:?}"),
        }
    }

    fn s(wb: &crate::workbook::Workbook, f: &str, want: &str) {
        assert_eq!(eval(wb, f), Value::Str(want.into()), "{f}");
    }

    #[test]
    fn convert() {
        let wb = doc(&[]);
        near(&wb, "=CONVERT(1,\"lbm\",\"kg\")", 0.45359237);
        near(&wb, "=CONVERT(68,\"F\",\"C\")", 20.0);
        near(&wb, "=CONVERT(100,\"C\",\"K\")", 373.15);
        near(&wb, "=CONVERT(0,\"C\",\"Rank\")", 491.67);
        near(&wb, "=CONVERT(1,\"mi\",\"km\")", 1.609344);
        near(&wb, "=CONVERT(1,\"in\",\"cm\")", 2.54);
        assert_eq!(eval(&wb, "=CONVERT(2.5,\"ft\",\"sec\")"), Value::Err(ErrKind::NA));
        near(&wb, "=CONVERT(1,\"hr\",\"mn\")", 60.0);
        near(&wb, "=CONVERT(1,\"day\",\"sec\")", 86400.0);
        near(&wb, "=CONVERT(1,\"atm\",\"Pa\")", 101325.0);
        near(&wb, "=CONVERT(1,\"atm\",\"mmHg\")", 760.0);
        near(&wb, "=CONVERT(1,\"kWh\",\"J\")", 3_600_000.0);
        near(&wb, "=CONVERT(1,\"HP\",\"W\")", 745.69987158227);
        near(&wb, "=CONVERT(1,\"gal\",\"l\")", 3.785411784);
        near(&wb, "=CONVERT(1,\"m3\",\"l\")", 1000.0);
        near(&wb, "=CONVERT(1,\"km2\",\"m2\")", 1_000_000.0);
        near(&wb, "=CONVERT(1,\"ha\",\"m2\")", 10000.0);
        near(&wb, "=CONVERT(1,\"kn\",\"m/s\")", 0.514444444444);
        near(&wb, "=CONVERT(1,\"byte\",\"bit\")", 8.0);
        near(&wb, "=CONVERT(1,\"kibyte\",\"byte\")", 1024.0);
        near(&wb, "=CONVERT(1,\"Gbit\",\"Mbit\")", 1000.0);
        near(&wb, "=CONVERT(1,\"cal\",\"J\")", 4.1868);
        near(&wb, "=CONVERT(1,\"lbf\",\"N\")", 4.4482216152605);
        assert_eq!(eval(&wb, "=CONVERT(1,\"m\",\"kg\")"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=CONVERT(1,\"xyz\",\"m\")"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=CONVERT(1,\"klbm\",\"g\")"), Value::Err(ErrKind::NA));
    }

    #[test]
    fn bases() {
        let wb = doc(&[]);
        s(&wb, "=DEC2BIN(9)", "1001");
        s(&wb, "=DEC2BIN(9,8)", "00001001");
        s(&wb, "=DEC2BIN(-100)", "1110011100");
        assert_eq!(eval(&wb, "=DEC2BIN(512)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=DEC2BIN(9,2)"), Value::Err(ErrKind::Num));
        s(&wb, "=DEC2HEX(255)", "FF");
        s(&wb, "=DEC2HEX(-1)", "FFFFFFFFFF");
        s(&wb, "=DEC2OCT(58,3)", "072");
        s(&wb, "=DEC2OCT(-100)", "7777777634");
        near(&wb, "=BIN2DEC(1100100)", 100.0);
        near(&wb, "=BIN2DEC(\"1111111111\")", -1.0);
        near(&wb, "=HEX2DEC(\"A5\")", 165.0);
        near(&wb, "=HEX2DEC(\"FFFFFFFF5B\")", -165.0);
        near(&wb, "=OCT2DEC(54)", 44.0);
        near(&wb, "=OCT2DEC(\"7777777533\")", -165.0);
        assert_eq!(eval(&wb, "=BIN2DEC(102)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=HEX2DEC(\"12345678901\")"), Value::Err(ErrKind::Num));
        s(&wb, "=BIN2HEX(11111011,4)", "00FB");
        s(&wb, "=BIN2OCT(1001,3)", "011");
        s(&wb, "=HEX2BIN(\"F\",8)", "00001111");
        s(&wb, "=HEX2BIN(\"FFFFFFFE00\")", "1000000000");
        assert_eq!(eval(&wb, "=HEX2BIN(\"200\")"), Value::Err(ErrKind::Num));
        s(&wb, "=OCT2HEX(100,4)", "0040");
        s(&wb, "=OCT2BIN(3,3)", "011");
        s(&wb, "=HEX2OCT(\"F\",3)", "017");
    }

    #[test]
    fn bits_and_steps() {
        let wb = doc(&[]);
        near(&wb, "=BITAND(13,25)", 9.0);
        near(&wb, "=BITOR(23,10)", 31.0);
        near(&wb, "=BITXOR(5,3)", 6.0);
        near(&wb, "=BITLSHIFT(4,2)", 16.0);
        near(&wb, "=BITRSHIFT(13,2)", 3.0);
        near(&wb, "=BITLSHIFT(16,-2)", 4.0);
        assert_eq!(eval(&wb, "=BITAND(-1,2)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=BITAND(1.5,2)"), Value::Err(ErrKind::Num));
        near(&wb, "=DELTA(5,4)", 0.0);
        near(&wb, "=DELTA(5,5)", 1.0);
        near(&wb, "=DELTA(0)", 1.0);
        near(&wb, "=GESTEP(5,4)", 1.0);
        near(&wb, "=GESTEP(-4,-3)", 0.0);
        near(&wb, "=GESTEP(0)", 1.0);
    }

    #[test]
    fn erf_and_bessel() {
        let wb = doc(&[]);
        near(&wb, "=ERF(0.745)", 0.707928920);
        near(&wb, "=ERF(1)", 0.842700792949715);
        near(&wb, "=ERF(0,1)", 0.842700792949715);
        near(&wb, "=ERF(3)", 0.999977909503001);
        near(&wb, "=ERF(-0.5)", -0.520499877813047);
        near(&wb, "=ERF.PRECISE(1)", 0.842700792949715);
        near(&wb, "=ERFC(1)", 0.157299207050285);
        near(&wb, "=ERFC(3)", 2.20904969985854e-5);
        near(&wb, "=ERFC.PRECISE(0)", 1.0);
        near(&wb, "=BESSELJ(1.9,2)", 0.329925728);
        near(&wb, "=BESSELI(1.5,1)", 0.981666428);
    }

    fn near7(wb: &crate::workbook::Workbook, f: &str, want: f64) {
        match eval(wb, f) {
            Value::Num(x) => assert!((x - want).abs() <= 1e-6 * want.abs().max(1.0), "{f}: {x} != {want}"),
            other => panic!("{f}: {other:?}"),
        }
    }

    #[test]
    fn bessel_second_kind() {
        let wb = doc(&[]);
        near7(&wb, "=BESSELK(1.5,1)", 0.277387804);
        near7(&wb, "=BESSELY(2.5,1)", 0.145918138);
        near7(&wb, "=BESSELK(1,0)", 0.421024438);
        near7(&wb, "=BESSELK(3,2)", 0.061510458);
        near7(&wb, "=BESSELY(1,0)", 0.088256964);
        near7(&wb, "=BESSELY(10,2)", -0.005868083);
        assert_eq!(eval(&wb, "=BESSELK(0,1)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=BESSELY(1,-1)"), Value::Err(ErrKind::Num));
    }

    #[test]
    fn complex_trig_and_log() {
        let wb = doc(&[]);
        // sin(4+3i) = -7.61923172032141 - 6.548120040911i
        near(&wb, "=IMREAL(IMSIN(\"4+3i\"))", -7.61923172032141);
        near(&wb, "=IMAGINARY(IMSIN(\"4+3i\"))", -6.548120040911);
        near(&wb, "=IMREAL(IMCOS(\"1+i\"))", 0.833730025131149);
        near(&wb, "=IMAGINARY(IMCOS(\"1+i\"))", -0.988897705762865);
        near(&wb, "=IMREAL(IMTAN(\"4+3i\"))", 0.00490825806749606);
        near(&wb, "=IMAGINARY(IMTAN(\"4+3i\"))", 1.00070953606723);
        near(&wb, "=IMREAL(IMCOT(\"4+3i\"))", 0.0049011823943045);
        near(&wb, "=IMAGINARY(IMCOT(\"4+3i\"))", -0.999266927805902);
        near(&wb, "=IMREAL(IMSEC(\"4+3i\"))", -0.0652940278579471);
        near(&wb, "=IMAGINARY(IMSEC(\"4+3i\"))", -0.0752249603027732);
        near(&wb, "=IMREAL(IMCSC(\"4+3i\"))", -0.0754898329158637);
        near(&wb, "=IMAGINARY(IMCSC(\"4+3i\"))", 0.0648774713706355);
        near(&wb, "=IMREAL(IMSINH(\"4+3i\"))", -27.0168132580039);
        near(&wb, "=IMAGINARY(IMSINH(\"4+3i\"))", 3.85373803791938);
        near(&wb, "=IMREAL(IMCOSH(\"4+3i\"))", -27.0349456030742);
        near(&wb, "=IMAGINARY(IMCOSH(\"4+3i\"))", 3.85115333481178);
        near(&wb, "=IMREAL(IMSECH(\"4+3i\"))", -0.0362534969158689);
        near(&wb, "=IMAGINARY(IMSECH(\"4+3i\"))", -0.00516434460775318);
        near(&wb, "=IMREAL(IMCSCH(\"4+3i\"))", -0.036275889628626);
        near(&wb, "=IMAGINARY(IMCSCH(\"4+3i\"))", -0.0051744731840194);
        near(&wb, "=IMREAL(IMLOG10(\"3+4i\"))", 0.698970004336019);
        near(&wb, "=IMAGINARY(IMLOG10(\"3+4i\"))", 0.402719196273373);
        near(&wb, "=IMREAL(IMLOG2(\"3+4i\"))", 2.32192809488736);
        near(&wb, "=IMAGINARY(IMLOG2(\"3+4i\"))", 1.33780421245098);
        s(&wb, "=IMSIN(\"0\")", "0");
        assert_eq!(eval(&wb, "=IMLOG2(\"0\")"), Value::Err(ErrKind::Num));
    }

    #[test]
    fn complex() {
        let wb = doc(&[]);
        s(&wb, "=COMPLEX(3,4)", "3+4i");
        s(&wb, "=COMPLEX(3,4,\"j\")", "3+4j");
        s(&wb, "=COMPLEX(0,1)", "i");
        s(&wb, "=COMPLEX(0,-1)", "-i");
        s(&wb, "=COMPLEX(2,0)", "2");
        s(&wb, "=COMPLEX(1.5,-2)", "1.5-2i");
        assert_eq!(eval(&wb, "=COMPLEX(1,1,\"k\")"), Value::Err(ErrKind::Value));
        near(&wb, "=IMREAL(\"6-9i\")", 6.0);
        near(&wb, "=IMAGINARY(\"3+4i\")", 4.0);
        near(&wb, "=IMAGINARY(\"-i\")", -1.0);
        near(&wb, "=IMAGINARY(\"4\")", 0.0);
        near(&wb, "=IMABS(\"5+12i\")", 13.0);
        near(&wb, "=IMARGUMENT(\"3+4i\")", 0.92729521800161);
        s(&wb, "=IMCONJUGATE(\"3+4i\")", "3-4i");
        s(&wb, "=IMSUM(\"3+4i\",\"5-3i\")", "8+i");
        s(&wb, "=IMSUB(\"13+4i\",\"5+3i\")", "8+i");
        s(&wb, "=IMPRODUCT(\"3+4i\",\"5-3i\")", "27+11i");
        s(&wb, "=IMPRODUCT(\"1+2i\",30)", "30+60i");
        s(&wb, "=IMDIV(\"-238+240i\",\"10+24i\")", "5+12i");
        assert_eq!(eval(&wb, "=IMDIV(\"1\",\"0\")"), Value::Err(ErrKind::Num));
        s(&wb, "=IMSQRT(\"-4\")", "2i");
        s(&wb, "=IMPOWER(\"2+3i\",2)", "-5+12i");
        s(&wb, "=IMSUM(\"1e1+2j\",\"1j\")", "10+3j");
        assert_eq!(eval(&wb, "=IMREAL(\"abc\")"), Value::Err(ErrKind::Num));
    }
}
