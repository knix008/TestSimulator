//! Statistical functions and the special functions (gamma, beta, normal …) behind them.

use super::criteria::Criteria;
use super::{arity, to_num, Arr, Ctx, NumOpts, V};
use crate::formula::Expr;
use crate::tri;
use crate::value::ErrKind;
use std::f64::consts::PI;

pub const NAMES: &[&str] = &[
    "AVERAGE", "AVERAGEA", "AVERAGEIF", "AVERAGEIFS", "COUNT", "COUNTA", "COUNTBLANK", "COUNTIF", "COUNTIFS", "MAX", "MAXA",
    "MAXIFS", "MIN", "MINA", "MINIFS", "MEDIAN", "MODE", "MODE.SNGL", "MODE.MULT", "STDEV", "STDEV.S", "STDEV.P", "STDEVP",
    "STDEVA", "STDEVPA", "VAR", "VAR.S", "VAR.P", "VARP", "VARA", "VARPA", "LARGE", "SMALL", "RANK", "RANK.EQ", "RANK.AVG",
    "PERCENTILE", "PERCENTILE.INC", "PERCENTILE.EXC", "QUARTILE", "QUARTILE.INC", "QUARTILE.EXC", "PERCENTRANK",
    "PERCENTRANK.INC", "PERCENTRANK.EXC", "CORREL", "PEARSON", "COVAR", "COVARIANCE.S", "COVARIANCE.P", "SLOPE", "INTERCEPT",
    "RSQ", "STEYX", "FORECAST", "FORECAST.LINEAR", "TREND", "GROWTH", "LINEST", "LOGEST", "GEOMEAN", "HARMEAN", "AVEDEV", "DEVSQ",
    "KURT", "SKEW", "SKEW.P", "STANDARDIZE", "NORM.DIST", "NORM.INV", "NORM.S.DIST", "NORM.S.INV", "NORMDIST", "NORMINV",
    "NORMSDIST", "NORMSINV", "LOGNORM.DIST", "LOGNORM.INV", "LOGNORMDIST", "LOGINV", "BINOM.DIST", "BINOMDIST", "BINOM.INV",
    "CRITBINOM", "BINOM.DIST.RANGE", "POISSON.DIST", "POISSON", "EXPON.DIST", "EXPONDIST", "GAMMA", "GAMMALN",
    "GAMMALN.PRECISE", "GAMMA.DIST", "GAMMADIST", "GAMMA.INV", "GAMMAINV", "BETA.DIST", "BETADIST", "BETA.INV", "BETAINV",
    "T.DIST", "T.DIST.2T", "T.DIST.RT", "TDIST", "T.INV", "T.INV.2T", "TINV", "T.TEST", "TTEST", "CHISQ.DIST", "CHISQ.DIST.RT",
    "CHIDIST", "CHISQ.INV", "CHISQ.INV.RT", "CHIINV", "CHISQ.TEST", "CHITEST", "F.DIST", "F.DIST.RT", "FDIST", "F.INV",
    "F.INV.RT", "FINV", "F.TEST", "FTEST", "Z.TEST", "ZTEST", "CONFIDENCE", "CONFIDENCE.NORM", "CONFIDENCE.T", "FISHER",
    "FISHERINV", "PHI", "GAUSS", "PERMUTATIONA", "PROB", "TRIMMEAN", "FREQUENCY", "WEIBULL.DIST", "WEIBULL", "HYPGEOM.DIST",
    "HYPGEOMDIST", "NEGBINOM.DIST", "NEGBINOMDIST",
];

type R = Result<f64, ErrKind>;

const A: NumOpts = NumOpts { a_mode: true, skip_errors: false, skip_hidden: false, skip_filtered: false };
const N: NumOpts = NumOpts { a_mode: false, skip_errors: false, skip_hidden: false, skip_filtered: false };

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    Some(dispatch(ctx, name, args))
}

fn dispatch(ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    match name {
        "AVERAGE" => agg(ctx, args, N, |x| mean(x).ok_or(ErrKind::Div0)),
        "AVERAGEA" => agg(ctx, args, A, |x| mean(x).ok_or(ErrKind::Div0)),
        "COUNT" => count(ctx, args),
        "COUNTA" => counta(ctx, args),
        "COUNTBLANK" => countblank(ctx, args),
        "MAX" => agg(ctx, args, N, |x| Ok(x.iter().copied().fold(None, |m: Option<f64>, v| Some(m.map_or(v, |m| m.max(v)))).unwrap_or(0.0))),
        "MAXA" => agg(ctx, args, A, |x| Ok(x.iter().copied().fold(None, |m: Option<f64>, v| Some(m.map_or(v, |m| m.max(v)))).unwrap_or(0.0))),
        "MIN" => agg(ctx, args, N, |x| Ok(x.iter().copied().fold(None, |m: Option<f64>, v| Some(m.map_or(v, |m| m.min(v)))).unwrap_or(0.0))),
        "MINA" => agg(ctx, args, A, |x| Ok(x.iter().copied().fold(None, |m: Option<f64>, v| Some(m.map_or(v, |m| m.min(v)))).unwrap_or(0.0))),
        "MEDIAN" => agg(ctx, args, N, median),
        "MODE" | "MODE.SNGL" => agg(ctx, args, N, |x| modes(x).first().copied().ok_or(ErrKind::NA)),
        "MODE.MULT" => {
            let x = tri!(ctx.numbers(args, N));
            let m = modes(&x);
            if m.is_empty() {
                V::Err(ErrKind::NA)
            } else {
                V::arr(Arr::column(m.into_iter().map(V::Num).collect()))
            }
        }
        "STDEV" | "STDEV.S" => agg(ctx, args, N, |x| var(x, true).map(f64::sqrt)),
        "STDEVA" => agg(ctx, args, A, |x| var(x, true).map(f64::sqrt)),
        "STDEV.P" | "STDEVP" => agg(ctx, args, N, |x| var(x, false).map(f64::sqrt)),
        "STDEVPA" => agg(ctx, args, A, |x| var(x, false).map(f64::sqrt)),
        "VAR" | "VAR.S" => agg(ctx, args, N, |x| var(x, true)),
        "VARA" => agg(ctx, args, A, |x| var(x, true)),
        "VAR.P" | "VARP" => agg(ctx, args, N, |x| var(x, false)),
        "VARPA" => agg(ctx, args, A, |x| var(x, false)),
        "GEOMEAN" => agg(ctx, args, N, |x| {
            if x.is_empty() || x.iter().any(|v| *v <= 0.0) {
                return Err(ErrKind::Num);
            }
            Ok((x.iter().map(|v| v.ln()).sum::<f64>() / x.len() as f64).exp())
        }),
        "HARMEAN" => agg(ctx, args, N, |x| {
            if x.is_empty() || x.iter().any(|v| *v <= 0.0) {
                return Err(ErrKind::Num);
            }
            Ok(x.len() as f64 / x.iter().map(|v| 1.0 / v).sum::<f64>())
        }),
        "AVEDEV" => agg(ctx, args, N, |x| {
            let m = mean(x).ok_or(ErrKind::Num)?;
            Ok(x.iter().map(|v| (v - m).abs()).sum::<f64>() / x.len() as f64)
        }),
        "DEVSQ" => agg(ctx, args, N, |x| {
            let m = mean(x).ok_or(ErrKind::Num)?;
            Ok(x.iter().map(|v| (v - m).powi(2)).sum())
        }),
        "KURT" => agg(ctx, args, N, kurt),
        "SKEW" => agg(ctx, args, N, |x| skew(x, true)),
        "SKEW.P" => agg(ctx, args, N, |x| skew(x, false)),
        "LARGE" | "SMALL" => large_small(ctx, args, name == "LARGE"),
        "RANK" | "RANK.EQ" | "RANK.AVG" => rank(ctx, args, name == "RANK.AVG"),
        "PERCENTILE" | "PERCENTILE.INC" => pct_fn(ctx, args, percentile_inc),
        "PERCENTILE.EXC" => pct_fn(ctx, args, percentile_exc),
        "QUARTILE" | "QUARTILE.INC" => pct_fn(ctx, args, |x, q| {
            let q = q.trunc();
            if !(0.0..=4.0).contains(&q) {
                return Err(ErrKind::Num);
            }
            percentile_inc(x, q / 4.0)
        }),
        "QUARTILE.EXC" => pct_fn(ctx, args, |x, q| {
            let q = q.trunc();
            if !(1.0..=3.0).contains(&q) {
                return Err(ErrKind::Num);
            }
            percentile_exc(x, q / 4.0)
        }),
        "PERCENTRANK" | "PERCENTRANK.INC" => percentrank(ctx, args, false),
        "PERCENTRANK.EXC" => percentrank(ctx, args, true),
        "TRIMMEAN" => {
            if let Some(e) = arity(args, 2, 2) {
                return e;
            }
            let mut x = tri!(ctx.numbers_of(&ctx.eval(&args[0]), N));
            let p = tri!(ctx.num(&args[1]));
            if !(0.0..1.0).contains(&p) || x.is_empty() {
                return V::Err(ErrKind::Num);
            }
            sort(&mut x);
            let k = ((x.len() as f64 * p) / 2.0).floor() as usize;
            let kept = &x[k..x.len() - k];
            V::from_result(mean(kept).ok_or(ErrKind::Num))
        }
        "CORREL" | "PEARSON" => pairs(ctx, args, correl),
        "RSQ" => pairs(ctx, args, |x, y| correl(x, y).map(|r| r * r)),
        "COVAR" | "COVARIANCE.P" => pairs(ctx, args, |x, y| covar(x, y, false)),
        "COVARIANCE.S" => pairs(ctx, args, |x, y| covar(x, y, true)),
        // known_y first, known_x second.
        "SLOPE" => pairs(ctx, args, |y, x| regress(x, y).map(|r| r.0)),
        "INTERCEPT" => pairs(ctx, args, |y, x| regress(x, y).map(|r| r.1)),
        "STEYX" => pairs(ctx, args, |y, x| {
            let n = x.len();
            if n < 3 {
                return Err(ErrKind::Div0);
            }
            let (b, a) = regress(x, y)?;
            let ss: f64 = x.iter().zip(y).map(|(xi, yi)| (yi - (a + b * xi)).powi(2)).sum();
            Ok((ss / (n as f64 - 2.0)).sqrt())
        }),
        "FORECAST" | "FORECAST.LINEAR" => forecast(ctx, args),
        "TREND" => trend(ctx, args, false),
        "GROWTH" => trend(ctx, args, true),
        "LINEST" => linest(ctx, args, false),
        "LOGEST" => linest(ctx, args, true),
        "FREQUENCY" => frequency(ctx, args),
        "PROB" => prob(ctx, args),
        "COUNTIF" => ifs(ctx, args, Ifs::Count, false),
        "COUNTIFS" => ifs(ctx, args, Ifs::Count, true),
        "AVERAGEIF" => ifs(ctx, args, Ifs::Average, false),
        "AVERAGEIFS" => ifs(ctx, args, Ifs::Average, true),
        "MAXIFS" => ifs(ctx, args, Ifs::Max, true),
        "MINIFS" => ifs(ctx, args, Ifs::Min, true),
        "T.TEST" | "TTEST" => ttest(ctx, args),
        "F.TEST" | "FTEST" => {
            if let Some(e) = arity(args, 2, 2) {
                return e;
            }
            let x = tri!(ctx.numbers_of(&ctx.eval(&args[0]), N));
            let y = tri!(ctx.numbers_of(&ctx.eval(&args[1]), N));
            let (vx, vy) = (tri!(var(&x, true)), tri!(var(&y, true)));
            if vx == 0.0 || vy == 0.0 {
                return V::Err(ErrKind::Div0);
            }
            let f = vx / vy;
            let (d1, d2) = (x.len() as f64 - 1.0, y.len() as f64 - 1.0);
            let p = f_cdf(f, d1, d2);
            V::num(2.0 * p.min(1.0 - p))
        }
        "Z.TEST" | "ZTEST" => {
            if let Some(e) = arity(args, 2, 3) {
                return e;
            }
            let x = tri!(ctx.numbers_of(&ctx.eval(&args[0]), N));
            let mu = tri!(ctx.num(&args[1]));
            let n = x.len() as f64;
            let sigma = match args.get(2) {
                Some(e) if !matches!(e, Expr::Missing) => tri!(ctx.num(e)),
                _ => tri!(var(&x, true)).sqrt(),
            };
            if sigma == 0.0 || n == 0.0 {
                return V::Err(ErrKind::Div0);
            }
            let m = x.iter().sum::<f64>() / n;
            V::num(1.0 - norm_s_cdf((m - mu) / (sigma / n.sqrt())))
        }
        "CHISQ.TEST" | "CHITEST" => chisq_test(ctx, args),
        _ => scalar(ctx, name, args).unwrap_or(V::Err(ErrKind::Name)),
    }
}

// ───────────────────────── scalar (liftable) functions

fn opt(x: &[f64], i: usize, d: f64) -> f64 {
    match x.get(i) {
        Some(v) if !v.is_nan() => *v,
        _ => d,
    }
}

/// Lifts a numeric scalar function over its arguments; omitted arguments arrive as NaN.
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

fn cum(x: f64) -> bool {
    x != 0.0
}

fn scalar(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    let v = match name {
        "STANDARDIZE" => lift_nums(ctx, args, 3, 3, &|x| {
            if x[2] <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok((x[0] - x[1]) / x[2])
        }),
        "NORM.DIST" | "NORMDIST" => lift_nums(ctx, args, 4, 4, &|x| {
            let (v, m, s) = (x[0], x[1], x[2]);
            if s <= 0.0 {
                return Err(ErrKind::Num);
            }
            let z = (v - m) / s;
            Ok(if cum(x[3]) { norm_s_cdf(z) } else { norm_pdf(z) / s })
        }),
        "NORM.INV" | "NORMINV" => lift_nums(ctx, args, 3, 3, &|x| {
            if x[0] <= 0.0 || x[0] >= 1.0 || x[2] <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(x[1] + x[2] * norm_s_inv(x[0]))
        }),
        "NORM.S.DIST" => lift_nums(ctx, args, 2, 2, &|x| Ok(if cum(x[1]) { norm_s_cdf(x[0]) } else { norm_pdf(x[0]) })),
        "NORMSDIST" => lift_nums(ctx, args, 1, 1, &|x| Ok(norm_s_cdf(x[0]))),
        "NORM.S.INV" | "NORMSINV" => lift_nums(ctx, args, 1, 1, &|x| {
            if x[0] <= 0.0 || x[0] >= 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(norm_s_inv(x[0]))
        }),
        "PHI" => lift_nums(ctx, args, 1, 1, &|x| Ok(norm_pdf(x[0]))),
        "GAUSS" => lift_nums(ctx, args, 1, 1, &|x| Ok(norm_s_cdf(x[0]) - 0.5)),
        "LOGNORM.DIST" | "LOGNORMDIST" => {
            let legacy = name == "LOGNORMDIST";
            lift_nums(ctx, args, if legacy { 3 } else { 4 }, if legacy { 3 } else { 4 }, &move |x| {
                let (v, m, s) = (x[0], x[1], x[2]);
                if v <= 0.0 || s <= 0.0 {
                    return Err(ErrKind::Num);
                }
                let z = (v.ln() - m) / s;
                Ok(if legacy || cum(x[3]) { norm_s_cdf(z) } else { norm_pdf(z) / (s * v) })
            })
        }
        "LOGNORM.INV" | "LOGINV" => lift_nums(ctx, args, 3, 3, &|x| {
            if x[0] <= 0.0 || x[0] >= 1.0 || x[2] <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok((x[1] + x[2] * norm_s_inv(x[0])).exp())
        }),
        "BINOM.DIST" | "BINOMDIST" => lift_nums(ctx, args, 4, 4, &|x| {
            let (k, n, p) = (x[0].trunc(), x[1].trunc(), x[2]);
            if k < 0.0 || k > n || !(0.0..=1.0).contains(&p) {
                return Err(ErrKind::Num);
            }
            Ok(if cum(x[3]) { (0..=k as i64).map(|i| binom_pmf(i as f64, n, p)).sum::<f64>().min(1.0) } else { binom_pmf(k, n, p) })
        }),
        "BINOM.DIST.RANGE" => lift_nums(ctx, args, 3, 4, &|x| {
            let (n, p, s1) = (x[0].trunc(), x[1], x[2].trunc());
            let s2 = opt(x, 3, s1).trunc();
            if !(0.0..=1.0).contains(&p) || s1 < 0.0 || s1 > n || s2 < s1 || s2 > n {
                return Err(ErrKind::Num);
            }
            Ok((s1 as i64..=s2 as i64).map(|i| binom_pmf(i as f64, n, p)).sum())
        }),
        "BINOM.INV" | "CRITBINOM" => lift_nums(ctx, args, 3, 3, &|x| {
            let (n, p, a) = (x[0].trunc(), x[1], x[2]);
            if n < 0.0 || !(0.0..=1.0).contains(&p) || !(0.0..=1.0).contains(&a) {
                return Err(ErrKind::Num);
            }
            let mut c = 0.0;
            for k in 0..=n as i64 {
                c += binom_pmf(k as f64, n, p);
                if c >= a - 1e-12 {
                    return Ok(k as f64);
                }
            }
            Ok(n)
        }),
        "POISSON.DIST" | "POISSON" => lift_nums(ctx, args, 3, 3, &|x| {
            let (k, l) = (x[0].trunc(), x[1]);
            if k < 0.0 || l < 0.0 {
                return Err(ErrKind::Num);
            }
            if cum(x[2]) {
                Ok(if l == 0.0 { 1.0 } else { gamma_q(k + 1.0, l) })
            } else {
                Ok(if l == 0.0 {
                    if k == 0.0 {
                        1.0
                    } else {
                        0.0
                    }
                } else {
                    (-l + k * l.ln() - ln_gamma(k + 1.0)).exp()
                })
            }
        }),
        "EXPON.DIST" | "EXPONDIST" => lift_nums(ctx, args, 3, 3, &|x| {
            let (v, l) = (x[0], x[1]);
            if v < 0.0 || l <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(if cum(x[2]) { 1.0 - (-l * v).exp() } else { l * (-l * v).exp() })
        }),
        "GAMMA" => lift_nums(ctx, args, 1, 1, &|x| {
            let v = x[0];
            if v <= 0.0 && v.fract() == 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(gamma(v))
        }),
        "GAMMALN" | "GAMMALN.PRECISE" => lift_nums(ctx, args, 1, 1, &|x| {
            if x[0] <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(ln_gamma(x[0]))
        }),
        "GAMMA.DIST" | "GAMMADIST" => lift_nums(ctx, args, 4, 4, &|x| {
            let (v, a, b) = (x[0], x[1], x[2]);
            if v < 0.0 || a <= 0.0 || b <= 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(if cum(x[3]) { gamma_p(a, v / b) } else { gamma_pdf(v, a, b) })
        }),
        "GAMMA.INV" | "GAMMAINV" => lift_nums(ctx, args, 3, 3, &|x| {
            let (p, a, b) = (x[0], x[1], x[2]);
            if !(0.0..=1.0).contains(&p) || a <= 0.0 || b <= 0.0 {
                return Err(ErrKind::Num);
            }
            if p == 0.0 {
                return Ok(0.0);
            }
            invert(|v| gamma_p(a, v / b), p, 0.0, a * b * 2.0 + 10.0 * b, true)
        }),
        "BETA.DIST" | "BETADIST" => {
            let legacy = name == "BETADIST";
            lift_nums(ctx, args, if legacy { 3 } else { 4 }, 6, &move |x| {
                let (v, a, b) = (x[0], x[1], x[2]);
                let (c, lo, hi) = if legacy { (1.0, opt(x, 3, 0.0), opt(x, 4, 1.0)) } else { (x[3], opt(x, 4, 0.0), opt(x, 5, 1.0)) };
                if a <= 0.0 || b <= 0.0 || v < lo || v > hi || lo == hi {
                    return Err(ErrKind::Num);
                }
                let t = (v - lo) / (hi - lo);
                if cum(c) {
                    Ok(beta_inc(a, b, t))
                } else {
                    let ln = (a - 1.0) * t.ln() + (b - 1.0) * (1.0 - t).ln() - ln_beta(a, b);
                    Ok(ln.exp() / (hi - lo))
                }
            })
        }
        "BETA.INV" | "BETAINV" => lift_nums(ctx, args, 3, 5, &|x| {
            let (p, a, b) = (x[0], x[1], x[2]);
            let (lo, hi) = (opt(x, 3, 0.0), opt(x, 4, 1.0));
            if !(0.0..=1.0).contains(&p) || a <= 0.0 || b <= 0.0 || lo >= hi {
                return Err(ErrKind::Num);
            }
            let t = invert(|t| beta_inc(a, b, t), p, 0.0, 1.0, false)?;
            Ok(lo + t * (hi - lo))
        }),
        "T.DIST" => lift_nums(ctx, args, 3, 3, &|x| {
            let (t, df) = (x[0], x[1].trunc());
            if df < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(if cum(x[2]) { t_cdf(t, df) } else { t_pdf(t, df) })
        }),
        "T.DIST.2T" => lift_nums(ctx, args, 2, 2, &|x| {
            let (t, df) = (x[0], x[1].trunc());
            if t < 0.0 || df < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(2.0 * (1.0 - t_cdf(t, df)))
        }),
        "T.DIST.RT" => lift_nums(ctx, args, 2, 2, &|x| {
            let df = x[1].trunc();
            if df < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(1.0 - t_cdf(x[0], df))
        }),
        "TDIST" => lift_nums(ctx, args, 3, 3, &|x| {
            let (t, df, tails) = (x[0], x[1].trunc(), x[2].trunc());
            if t < 0.0 || df < 1.0 || !(tails == 1.0 || tails == 2.0) {
                return Err(ErrKind::Num);
            }
            Ok(tails * (1.0 - t_cdf(t, df)))
        }),
        "T.INV" => lift_nums(ctx, args, 2, 2, &|x| {
            let (p, df) = (x[0], x[1].trunc());
            if p <= 0.0 || p >= 1.0 || df < 1.0 {
                return Err(ErrKind::Num);
            }
            t_inv(p, df)
        }),
        "T.INV.2T" | "TINV" => lift_nums(ctx, args, 2, 2, &|x| {
            let (p, df) = (x[0], x[1].trunc());
            if p <= 0.0 || p > 1.0 || df < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(t_inv(1.0 - p / 2.0, df)?.abs())
        }),
        "CHISQ.DIST" => lift_nums(ctx, args, 3, 3, &|x| {
            let (v, df) = (x[0], x[1].trunc());
            if v < 0.0 || df < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(if cum(x[2]) { gamma_p(df / 2.0, v / 2.0) } else { gamma_pdf(v, df / 2.0, 2.0) })
        }),
        "CHISQ.DIST.RT" | "CHIDIST" => lift_nums(ctx, args, 2, 2, &|x| {
            let (v, df) = (x[0], x[1].trunc());
            if v < 0.0 || df < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(gamma_q(df / 2.0, v / 2.0))
        }),
        "CHISQ.INV" => lift_nums(ctx, args, 2, 2, &|x| {
            let (p, df) = (x[0], x[1].trunc());
            if !(0.0..1.0).contains(&p) || df < 1.0 {
                return Err(ErrKind::Num);
            }
            if p == 0.0 {
                return Ok(0.0);
            }
            invert(|v| gamma_p(df / 2.0, v / 2.0), p, 0.0, df + 10.0, true)
        }),
        "CHISQ.INV.RT" | "CHIINV" => lift_nums(ctx, args, 2, 2, &|x| {
            let (p, df) = (x[0], x[1].trunc());
            if p <= 0.0 || p > 1.0 || df < 1.0 {
                return Err(ErrKind::Num);
            }
            if p == 1.0 {
                return Ok(0.0);
            }
            invert(|v| gamma_p(df / 2.0, v / 2.0), 1.0 - p, 0.0, df + 10.0, true)
        }),
        "F.DIST" => lift_nums(ctx, args, 4, 4, &|x| {
            let (v, d1, d2) = (x[0], x[1].trunc(), x[2].trunc());
            if v < 0.0 || d1 < 1.0 || d2 < 1.0 {
                return Err(ErrKind::Num);
            }
            if cum(x[3]) {
                Ok(f_cdf(v, d1, d2))
            } else {
                if v == 0.0 {
                    return Ok(if d1 < 2.0 { f64::INFINITY } else if d1 == 2.0 { 1.0 } else { 0.0 });
                }
                let ln = 0.5 * (d1 * (d1 * v).ln() + d2 * d2.ln() - (d1 + d2) * (d1 * v + d2).ln()) - v.ln() - ln_beta(d1 / 2.0, d2 / 2.0);
                Ok(ln.exp())
            }
        }),
        "F.DIST.RT" | "FDIST" => lift_nums(ctx, args, 3, 3, &|x| {
            let (v, d1, d2) = (x[0], x[1].trunc(), x[2].trunc());
            if v < 0.0 || d1 < 1.0 || d2 < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(1.0 - f_cdf(v, d1, d2))
        }),
        "F.INV" => lift_nums(ctx, args, 3, 3, &|x| {
            let (p, d1, d2) = (x[0], x[1].trunc(), x[2].trunc());
            if !(0.0..1.0).contains(&p) || d1 < 1.0 || d2 < 1.0 {
                return Err(ErrKind::Num);
            }
            if p == 0.0 {
                return Ok(0.0);
            }
            invert(|v| f_cdf(v, d1, d2), p, 0.0, 10.0, true)
        }),
        "F.INV.RT" | "FINV" => lift_nums(ctx, args, 3, 3, &|x| {
            let (p, d1, d2) = (x[0], x[1].trunc(), x[2].trunc());
            if p <= 0.0 || p > 1.0 || d1 < 1.0 || d2 < 1.0 {
                return Err(ErrKind::Num);
            }
            if p == 1.0 {
                return Ok(0.0);
            }
            invert(|v| f_cdf(v, d1, d2), 1.0 - p, 0.0, 10.0, true)
        }),
        "CONFIDENCE" | "CONFIDENCE.NORM" => lift_nums(ctx, args, 3, 3, &|x| {
            let (a, s, n) = (x[0], x[1], x[2].trunc());
            if a <= 0.0 || a >= 1.0 || s <= 0.0 || n < 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(norm_s_inv(1.0 - a / 2.0) * s / n.sqrt())
        }),
        "CONFIDENCE.T" => lift_nums(ctx, args, 3, 3, &|x| {
            let (a, s, n) = (x[0], x[1], x[2].trunc());
            if a <= 0.0 || a >= 1.0 || s <= 0.0 || n < 1.0 {
                return Err(ErrKind::Num);
            }
            if n == 1.0 {
                return Err(ErrKind::Div0);
            }
            Ok(t_inv(1.0 - a / 2.0, n - 1.0)? * s / n.sqrt())
        }),
        "FISHER" => lift_nums(ctx, args, 1, 1, &|x| {
            if x[0] <= -1.0 || x[0] >= 1.0 {
                return Err(ErrKind::Num);
            }
            Ok(x[0].atanh())
        }),
        "FISHERINV" => lift_nums(ctx, args, 1, 1, &|x| Ok(x[0].tanh())),
        "PERMUTATIONA" => lift_nums(ctx, args, 2, 2, &|x| {
            let (n, k) = (x[0].trunc(), x[1].trunc());
            if n < 0.0 || k < 0.0 {
                return Err(ErrKind::Num);
            }
            Ok(n.powf(k))
        }),
        "WEIBULL.DIST" | "WEIBULL" => lift_nums(ctx, args, 4, 4, &|x| {
            let (v, a, b) = (x[0], x[1], x[2]);
            if v < 0.0 || a <= 0.0 || b <= 0.0 {
                return Err(ErrKind::Num);
            }
            let e = (-(v / b).powf(a)).exp();
            Ok(if cum(x[3]) { 1.0 - e } else { a / b.powf(a) * v.powf(a - 1.0) * e })
        }),
        "HYPGEOM.DIST" | "HYPGEOMDIST" => {
            let legacy = name == "HYPGEOMDIST";
            lift_nums(ctx, args, 4, if legacy { 4 } else { 5 }, &move |x| {
                let (k, n, big_k, big_n) = (x[0].trunc(), x[1].trunc(), x[2].trunc(), x[3].trunc());
                if k < 0.0 || n <= 0.0 || big_k <= 0.0 || big_n <= 0.0 || n > big_n || big_k > big_n || k > n || k > big_k || n - k > big_n - big_k {
                    return Err(ErrKind::Num);
                }
                let pmf = |i: f64| (ln_comb(big_k, i) + ln_comb(big_n - big_k, n - i) - ln_comb(big_n, n)).exp();
                let lo = (n - (big_n - big_k)).max(0.0);
                if !legacy && cum(opt(x, 4, 0.0)) {
                    Ok((lo as i64..=k as i64).map(|i| pmf(i as f64)).sum::<f64>().min(1.0))
                } else {
                    Ok(pmf(k))
                }
            })
        }
        "NEGBINOM.DIST" | "NEGBINOMDIST" => {
            let legacy = name == "NEGBINOMDIST";
            lift_nums(ctx, args, 3, if legacy { 3 } else { 4 }, &move |x| {
                let (f, s, p) = (x[0].trunc(), x[1].trunc(), x[2]);
                if f < 0.0 || s < 1.0 || !(0.0..=1.0).contains(&p) {
                    return Err(ErrKind::Num);
                }
                let pmf = |i: f64| (ln_comb(i + s - 1.0, s - 1.0) + s * p.ln() + i * (1.0 - p).ln()).exp();
                if !legacy && cum(opt(x, 3, 0.0)) {
                    Ok(beta_inc(s, f + 1.0, p))
                } else {
                    Ok(pmf(f))
                }
            })
        }
        _ => return None,
    };
    Some(v)
}

// ───────────────────────── aggregates

fn agg(ctx: &Ctx, args: &[Expr], opts: NumOpts, f: impl Fn(&[f64]) -> R) -> V {
    if args.is_empty() {
        return V::Err(ErrKind::Value);
    }
    let x = tri!(ctx.numbers(args, opts));
    V::from_result(f(&x))
}

pub(crate) fn mean(x: &[f64]) -> Option<f64> {
    if x.is_empty() {
        None
    } else {
        Some(x.iter().sum::<f64>() / x.len() as f64)
    }
}

pub(crate) fn var(x: &[f64], sample: bool) -> R {
    let n = x.len() as f64;
    if n < if sample { 2.0 } else { 1.0 } {
        return Err(ErrKind::Div0);
    }
    let m = x.iter().sum::<f64>() / n;
    let ss: f64 = x.iter().map(|v| (v - m).powi(2)).sum();
    Ok(ss / if sample { n - 1.0 } else { n })
}

pub(crate) fn sort(x: &mut [f64]) {
    x.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
}

pub(crate) fn median(x: &[f64]) -> R {
    if x.is_empty() {
        return Err(ErrKind::Num);
    }
    let mut s = x.to_vec();
    sort(&mut s);
    let n = s.len();
    Ok(if n % 2 == 1 { s[n / 2] } else { (s[n / 2 - 1] + s[n / 2]) / 2.0 })
}

/// Most frequent values (in order of first appearance); empty when nothing repeats.
pub(crate) fn modes(x: &[f64]) -> Vec<f64> {
    let mut counts: Vec<(f64, usize)> = Vec::new();
    for &v in x {
        match counts.iter_mut().find(|(k, _)| *k == v) {
            Some(e) => e.1 += 1,
            None => counts.push((v, 1)),
        }
    }
    let best = counts.iter().map(|c| c.1).max().unwrap_or(0);
    if best < 2 {
        return Vec::new();
    }
    counts.into_iter().filter(|c| c.1 == best).map(|c| c.0).collect()
}

fn kurt(x: &[f64]) -> R {
    let n = x.len() as f64;
    if n < 4.0 {
        return Err(ErrKind::Div0);
    }
    let m = x.iter().sum::<f64>() / n;
    let s = var(x, true)?.sqrt();
    if s == 0.0 {
        return Err(ErrKind::Div0);
    }
    let sum4: f64 = x.iter().map(|v| ((v - m) / s).powi(4)).sum();
    Ok(n * (n + 1.0) / ((n - 1.0) * (n - 2.0) * (n - 3.0)) * sum4 - 3.0 * (n - 1.0).powi(2) / ((n - 2.0) * (n - 3.0)))
}

fn skew(x: &[f64], sample: bool) -> R {
    let n = x.len() as f64;
    if sample && n < 3.0 || n < 1.0 {
        return Err(ErrKind::Div0);
    }
    let m = x.iter().sum::<f64>() / n;
    let s = var(x, sample)?.sqrt();
    if s == 0.0 {
        return Err(ErrKind::Div0);
    }
    let sum3: f64 = x.iter().map(|v| ((v - m) / s).powi(3)).sum();
    Ok(if sample { n / ((n - 1.0) * (n - 2.0)) * sum3 } else { sum3 / n })
}

fn count(ctx: &Ctx, args: &[Expr]) -> V {
    let mut n = 0.0;
    let r = ctx.visit(args, N, &mut |v, direct| {
        match v {
            V::Num(_) => n += 1.0,
            V::Bool(_) if direct => n += 1.0,
            V::Str(s) if direct && to_num(&V::Str(s.clone())).is_ok() => n += 1.0,
            _ => {}
        }
        Ok(())
    });
    match r {
        Ok(()) => V::Num(n),
        Err(e) => V::Err(e),
    }
}

fn counta(ctx: &Ctx, args: &[Expr]) -> V {
    let mut n = 0.0;
    for a in args {
        if matches!(a, Expr::Missing) {
            n += 1.0;
            continue;
        }
        let v = ctx.eval(a);
        let _ = ctx.visit_value(&v, N, &mut |x, direct| {
            if direct || !x.is_empty() {
                n += 1.0;
            }
            Ok(())
        });
    }
    V::Num(n)
}

fn countblank(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 1, 1) {
        return e;
    }
    match ctx.eval(&args[0]) {
        V::Ref(r) => {
            let Some(s) = ctx.doc.sheets.get(r.sheet) else { return V::Err(ErrKind::Ref) };
            let filled = s
                .cells_in(r.rect)
                .filter(|(_, _, c)| !c.value.is_empty() && !matches!(&c.value, crate::value::Value::Str(t) if t.is_empty()))
                .count();
            V::Num(r.rect.area() as f64 - filled as f64)
        }
        V::Arr(a) => V::Num(a.data.iter().filter(|v| v.is_empty() || matches!(v, V::Str(s) if s.is_empty())).count() as f64),
        V::Err(e) => V::Err(e),
        _ => V::Err(ErrKind::Value),
    }
}

fn large_small(ctx: &Ctx, args: &[Expr], large: bool) -> V {
    if let Some(e) = arity(args, 2, 2) {
        return e;
    }
    let mut x = tri!(ctx.numbers_of(&ctx.eval(&args[0]), N));
    sort(&mut x);
    let k = ctx.eval(&args[1]);
    ctx.lift(vec![k], &|k| {
        let k = match to_num(&k[0]) {
            Ok(k) => k.ceil(),
            Err(e) => return V::Err(e),
        };
        if k < 1.0 || k as usize > x.len() {
            return V::Err(ErrKind::Num);
        }
        let i = k as usize - 1;
        V::Num(if large { x[x.len() - 1 - i] } else { x[i] })
    })
}

fn rank(ctx: &Ctx, args: &[Expr], avg: bool) -> V {
    if let Some(e) = arity(args, 2, 3) {
        return e;
    }
    let x = tri!(ctx.numbers_of(&ctx.eval(&args[1]), N));
    let asc = tri!(ctx.opt_num(args, 2, 0.0)) != 0.0;
    let v = ctx.eval(&args[0]);
    ctx.lift(vec![v], &|v| {
        let n = match to_num(&v[0]) {
            Ok(n) => n,
            Err(e) => return V::Err(e),
        };
        let ties = x.iter().filter(|&&y| y == n).count();
        if ties == 0 {
            return V::Err(ErrKind::NA);
        }
        let before = x.iter().filter(|&&y| if asc { y < n } else { y > n }).count();
        let r = before as f64 + 1.0;
        V::Num(if avg { r + (ties as f64 - 1.0) / 2.0 } else { r })
    })
}

fn pct_fn(ctx: &Ctx, args: &[Expr], f: impl Fn(&[f64], f64) -> R) -> V {
    if let Some(e) = arity(args, 2, 2) {
        return e;
    }
    let mut x = tri!(ctx.numbers_of(&ctx.eval(&args[0]), N));
    if x.is_empty() {
        return V::Err(ErrKind::Num);
    }
    sort(&mut x);
    let k = ctx.eval(&args[1]);
    ctx.lift(vec![k], &|k| match to_num(&k[0]) {
        Ok(k) => V::from_result(f(&x, k)),
        Err(e) => V::Err(e),
    })
}

/// `x` sorted.
pub(crate) fn percentile_inc(x: &[f64], k: f64) -> R {
    if !(0.0..=1.0).contains(&k) || x.is_empty() {
        return Err(ErrKind::Num);
    }
    let h = k * (x.len() - 1) as f64;
    let i = h.floor() as usize;
    let f = h - i as f64;
    Ok(if i + 1 < x.len() { x[i] + f * (x[i + 1] - x[i]) } else { x[i] })
}

pub(crate) fn percentile_exc(x: &[f64], k: f64) -> R {
    let n = x.len() as f64;
    let h = k * (n + 1.0);
    if k <= 0.0 || k >= 1.0 || h < 1.0 || h > n {
        return Err(ErrKind::Num);
    }
    let i = h.floor() as usize - 1;
    let f = h - h.floor();
    Ok(if i + 1 < x.len() { x[i] + f * (x[i + 1] - x[i]) } else { x[i] })
}

fn percentrank(ctx: &Ctx, args: &[Expr], exc: bool) -> V {
    if let Some(e) = arity(args, 2, 3) {
        return e;
    }
    let mut x = tri!(ctx.numbers_of(&ctx.eval(&args[0]), N));
    let sig = tri!(ctx.opt_num(args, 2, 3.0)).trunc();
    if x.is_empty() || sig < 1.0 {
        return V::Err(ErrKind::Num);
    }
    sort(&mut x);
    let v = ctx.eval(&args[1]);
    ctx.lift(vec![v], &|v| {
        let t = match to_num(&v[0]) {
            Ok(t) => t,
            Err(e) => return V::Err(e),
        };
        let n = x.len();
        if t < x[0] || t > x[n - 1] {
            return V::Err(ErrKind::NA);
        }
        // Rank position of t (fractional between neighbours).
        let rank_of = |val: f64| -> f64 {
            let less = x.iter().filter(|&&y| y < val).count();
            if x.contains(&val) {
                less as f64
            } else {
                let lo = x[less - 1];
                let hi = x[less];
                (less - 1) as f64 + (val - lo) / (hi - lo)
            }
        };
        let r = rank_of(t);
        let p = if exc {
            (r + 1.0) / (n as f64 + 1.0)
        } else if n == 1 {
            1.0
        } else {
            r / (n as f64 - 1.0)
        };
        let m = 10f64.powi(sig as i32);
        V::num(((p * m) + 1e-9).floor() / m)
    })
}

/// Paired numbers of two arrays of equal size (pairs with a non-number are dropped).
fn pair_values(ctx: &Ctx, a: &Expr, b: &Expr) -> Result<(Vec<f64>, Vec<f64>), ErrKind> {
    let x = ctx.to_arr(ctx.eval(a));
    let y = ctx.to_arr(ctx.eval(b));
    if x.data.len() != y.data.len() {
        return Err(ErrKind::NA);
    }
    let (mut xs, mut ys) = (Vec::new(), Vec::new());
    for (p, q) in x.data.iter().zip(&y.data) {
        if let V::Err(e) = p {
            return Err(*e);
        }
        if let V::Err(e) = q {
            return Err(*e);
        }
        if let (V::Num(p), V::Num(q)) = (p, q) {
            xs.push(*p);
            ys.push(*q);
        }
    }
    Ok((xs, ys))
}

fn pairs(ctx: &Ctx, args: &[Expr], f: impl Fn(&[f64], &[f64]) -> R) -> V {
    if let Some(e) = arity(args, 2, 2) {
        return e;
    }
    let (x, y) = tri!(pair_values(ctx, &args[0], &args[1]));
    V::from_result(f(&x, &y))
}

fn correl(x: &[f64], y: &[f64]) -> R {
    let n = x.len() as f64;
    if n < 1.0 {
        return Err(ErrKind::Div0);
    }
    let (mx, my) = (x.iter().sum::<f64>() / n, y.iter().sum::<f64>() / n);
    let sxy: f64 = x.iter().zip(y).map(|(a, b)| (a - mx) * (b - my)).sum();
    let sxx: f64 = x.iter().map(|a| (a - mx).powi(2)).sum();
    let syy: f64 = y.iter().map(|b| (b - my).powi(2)).sum();
    if sxx == 0.0 || syy == 0.0 {
        return Err(ErrKind::Div0);
    }
    Ok(sxy / (sxx * syy).sqrt())
}

fn covar(x: &[f64], y: &[f64], sample: bool) -> R {
    let n = x.len() as f64;
    if n < if sample { 2.0 } else { 1.0 } {
        return Err(ErrKind::Div0);
    }
    let (mx, my) = (x.iter().sum::<f64>() / n, y.iter().sum::<f64>() / n);
    let s: f64 = x.iter().zip(y).map(|(a, b)| (a - mx) * (b - my)).sum();
    Ok(s / if sample { n - 1.0 } else { n })
}

/// Least squares y = a + b x: (slope, intercept).
fn regress(x: &[f64], y: &[f64]) -> Result<(f64, f64), ErrKind> {
    let n = x.len() as f64;
    if n < 1.0 {
        return Err(ErrKind::Div0);
    }
    let (mx, my) = (x.iter().sum::<f64>() / n, y.iter().sum::<f64>() / n);
    let sxy: f64 = x.iter().zip(y).map(|(a, b)| (a - mx) * (b - my)).sum();
    let sxx: f64 = x.iter().map(|a| (a - mx).powi(2)).sum();
    if sxx == 0.0 {
        return Err(ErrKind::Div0);
    }
    let b = sxy / sxx;
    Ok((b, my - b * mx))
}

fn forecast(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 3, 3) {
        return e;
    }
    let (y, x) = tri!(pair_values(ctx, &args[1], &args[2]));
    let (b, a) = tri!(regress(&x, &y));
    let v = ctx.eval(&args[0]);
    ctx.lift(vec![v], &|v| match to_num(&v[0]) {
        Ok(t) => V::num(a + b * t),
        Err(e) => V::Err(e),
    })
}

/// Known y / x for TREND, GROWTH, LINEST (x defaults to 1..n); `log` fits ln(y).
fn known(ctx: &Ctx, args: &[Expr], log: bool) -> Result<(Vec<f64>, Vec<f64>, Arr), ErrKind> {
    let ya = ctx.to_arr(ctx.eval(&args[0]));
    let xa = match args.get(1) {
        Some(e) if !matches!(e, Expr::Missing) => ctx.to_arr(ctx.eval(e)),
        _ => Arr::new(ya.rows, ya.cols, (1..=ya.data.len()).map(|i| V::Num(i as f64)).collect()),
    };
    if xa.data.len() != ya.data.len() {
        return Err(ErrKind::Ref);
    }
    let mut xs = Vec::new();
    let mut ys = Vec::new();
    for (p, q) in xa.data.iter().zip(&ya.data) {
        let (p, q) = (to_num(p).map_err(|_| ErrKind::Value)?, to_num(q).map_err(|_| ErrKind::Value)?);
        if log && q <= 0.0 {
            return Err(ErrKind::Num);
        }
        xs.push(p);
        ys.push(if log { q.ln() } else { q });
    }
    Ok((xs, ys, xa))
}

fn fit(x: &[f64], y: &[f64], with_const: bool) -> Result<(f64, f64), ErrKind> {
    if with_const {
        regress(x, y)
    } else {
        let sxx: f64 = x.iter().map(|a| a * a).sum();
        if sxx == 0.0 {
            return Err(ErrKind::Div0);
        }
        Ok((x.iter().zip(y).map(|(a, b)| a * b).sum::<f64>() / sxx, 0.0))
    }
}

fn trend(ctx: &Ctx, args: &[Expr], log: bool) -> V {
    if let Some(e) = arity(args, 1, 4) {
        return e;
    }
    let (x, y, xa) = tri!(known(ctx, args, log));
    let with_const = tri!(ctx.opt_bool(args, 3, true));
    let (b, a) = tri!(fit(&x, &y, with_const));
    let new = match args.get(2) {
        Some(e) if !matches!(e, Expr::Missing) => ctx.to_arr(ctx.eval(e)),
        _ => xa,
    };
    let data = new
        .data
        .iter()
        .map(|v| match to_num(v) {
            Ok(t) => {
                let r = a + b * t;
                V::num(if log { r.exp() } else { r })
            }
            Err(e) => V::Err(e),
        })
        .collect();
    V::arr(Arr::new(new.rows, new.cols, data))
}

fn linest(ctx: &Ctx, args: &[Expr], log: bool) -> V {
    if let Some(e) = arity(args, 1, 4) {
        return e;
    }
    let (x, y, _) = tri!(known(ctx, args, log));
    let with_const = tri!(ctx.opt_bool(args, 2, true));
    let stats = tri!(ctx.opt_bool(args, 3, false));
    let (b, a) = tri!(fit(&x, &y, with_const));
    let (sb, sa) = if log { (b.exp(), a.exp()) } else { (b, a) };
    if !stats {
        return V::arr(Arr::row_of(vec![V::num(sb), V::num(sa)]));
    }
    let n = x.len() as f64;
    let df = n - if with_const { 2.0 } else { 1.0 };
    let my = if with_const { y.iter().sum::<f64>() / n } else { 0.0 };
    let ss_res: f64 = x.iter().zip(&y).map(|(xi, yi)| (yi - (a + b * xi)).powi(2)).sum();
    let ss_tot: f64 = y.iter().map(|yi| (yi - my).powi(2)).sum();
    let ss_reg = ss_tot - ss_res;
    let r2 = if ss_tot == 0.0 { 1.0 } else { ss_reg / ss_tot };
    let se_y = if df > 0.0 { (ss_res / df).sqrt() } else { 0.0 };
    let mx = if with_const { x.iter().sum::<f64>() / n } else { 0.0 };
    let sxx: f64 = x.iter().map(|xi| (xi - mx).powi(2)).sum();
    let se_b = se_y / sxx.sqrt();
    let se_a = if with_const { se_y * (1.0 / n + mx * mx / sxx).sqrt() } else { 0.0 };
    let f = if ss_res == 0.0 || df <= 0.0 { V::Err(ErrKind::Num) } else { V::num(ss_reg / (ss_res / df)) };
    let na = V::Err(ErrKind::NA);
    let second = if with_const { V::num(se_a) } else { na.clone() };
    V::arr(Arr::new(
        5,
        2,
        vec![V::num(sb), V::num(sa), V::num(se_b), second, V::num(r2), V::num(se_y), f, V::num(df), V::num(ss_reg), V::num(ss_res)],
    ))
}

fn frequency(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 2, 2) {
        return e;
    }
    let data = tri!(ctx.numbers_of(&ctx.eval(&args[0]), N));
    let bins = tri!(ctx.numbers_of(&ctx.eval(&args[1]), N));
    let mut order: Vec<usize> = (0..bins.len()).collect();
    order.sort_by(|&a, &b| bins[a].partial_cmp(&bins[b]).unwrap_or(std::cmp::Ordering::Equal));
    let mut counts = vec![0.0; bins.len() + 1];
    for v in data {
        match order.iter().find(|&&i| v <= bins[i]) {
            Some(&i) => counts[i] += 1.0,
            None => counts[bins.len()] += 1.0,
        }
    }
    V::arr(Arr::column(counts.into_iter().map(V::Num).collect()))
}

fn prob(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 3, 4) {
        return e;
    }
    let (x, p) = tri!(pair_values(ctx, &args[0], &args[1]));
    if p.iter().any(|v| *v < 0.0 || *v > 1.0) || (p.iter().sum::<f64>() - 1.0).abs() > 1e-9 {
        return V::Err(ErrKind::Num);
    }
    let lo = tri!(ctx.num(&args[2]));
    let hi = tri!(ctx.opt_num(args, 3, lo));
    V::num(x.iter().zip(&p).filter(|(v, _)| **v >= lo && **v <= hi).map(|(_, q)| q).sum())
}

fn ttest(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 4, 4) {
        return e;
    }
    let tails = tri!(ctx.num(&args[2])).trunc();
    let kind = tri!(ctx.num(&args[3])).trunc();
    if !(tails == 1.0 || tails == 2.0) || !(1.0..=3.0).contains(&kind) {
        return V::Err(ErrKind::Num);
    }
    let (t, df) = if kind == 1.0 {
        let (x, y) = tri!(pair_values(ctx, &args[0], &args[1]));
        let d: Vec<f64> = x.iter().zip(&y).map(|(a, b)| a - b).collect();
        let n = d.len() as f64;
        let v = tri!(var(&d, true));
        if v == 0.0 {
            return V::Err(ErrKind::Div0);
        }
        ((d.iter().sum::<f64>() / n) / (v / n).sqrt(), n - 1.0)
    } else {
        let x = tri!(ctx.numbers_of(&ctx.eval(&args[0]), N));
        let y = tri!(ctx.numbers_of(&ctx.eval(&args[1]), N));
        let (n1, n2) = (x.len() as f64, y.len() as f64);
        let (v1, v2) = (tri!(var(&x, true)), tri!(var(&y, true)));
        let (m1, m2) = (x.iter().sum::<f64>() / n1, y.iter().sum::<f64>() / n2);
        if kind == 2.0 {
            let sp = ((n1 - 1.0) * v1 + (n2 - 1.0) * v2) / (n1 + n2 - 2.0);
            let se = (sp * (1.0 / n1 + 1.0 / n2)).sqrt();
            if se == 0.0 {
                return V::Err(ErrKind::Div0);
            }
            ((m1 - m2) / se, n1 + n2 - 2.0)
        } else {
            let (a, b) = (v1 / n1, v2 / n2);
            if a + b == 0.0 {
                return V::Err(ErrKind::Div0);
            }
            let df = (a + b).powi(2) / (a * a / (n1 - 1.0) + b * b / (n2 - 1.0));
            ((m1 - m2) / (a + b).sqrt(), df)
        }
    };
    V::num(tails * (1.0 - t_cdf(t.abs(), df)))
}

fn chisq_test(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 2, 2) {
        return e;
    }
    let a = ctx.to_arr(ctx.eval(&args[0]));
    let e = ctx.to_arr(ctx.eval(&args[1]));
    if a.rows != e.rows || a.cols != e.cols {
        return V::Err(ErrKind::NA);
    }
    let mut stat = 0.0;
    for (o, x) in a.data.iter().zip(&e.data) {
        if let (V::Num(o), V::Num(x)) = (o, x) {
            if *x == 0.0 {
                return V::Err(ErrKind::Div0);
            }
            stat += (o - x).powi(2) / x;
        }
    }
    let df = if a.rows > 1 && a.cols > 1 { ((a.rows - 1) * (a.cols - 1)) as f64 } else { (a.rows * a.cols) as f64 - 1.0 };
    if df < 1.0 {
        return V::Err(ErrKind::NA);
    }
    V::num(gamma_q(df / 2.0, stat / 2.0))
}

// ───────────────────────── *IF / *IFS

enum Ifs {
    Sum,
    Count,
    Average,
    Max,
    Min,
}

/// A range argument read by offset.
enum Src {
    Ref(usize, u32, u32),
    Arr(Arr),
}

impl Src {
    fn get(&self, ctx: &Ctx, i: u32, j: u32) -> V {
        match self {
            Src::Ref(s, r, c) => ctx.cell(*s, r + i, c + j),
            Src::Arr(a) => {
                if (i as usize) < a.rows && (j as usize) < a.cols {
                    a.get(i as usize, j as usize).clone()
                } else {
                    V::Empty
                }
            }
        }
    }
}

/// (source, full rows, full cols, rows worth reading, cols worth reading)
fn source(ctx: &Ctx, v: V) -> Result<(Src, u32, u32, u32, u32), ErrKind> {
    match v {
        V::Ref(r) => {
            let clip = ctx.clip(&r);
            Ok((Src::Ref(r.sheet, r.rect.r1, r.rect.c1), r.rect.rows(), r.rect.cols(), clip.rows(), clip.cols()))
        }
        V::Err(e) => Err(e),
        other => {
            let a = ctx.to_arr(other);
            let (h, w) = (a.rows as u32, a.cols as u32);
            Ok((Src::Arr(a), h, w, h, w))
        }
    }
}

/// COUNTIF(S), AVERAGEIF(S), MAXIFS, MINIFS. `multi`: the *IFS argument order.
fn ifs(ctx: &Ctx, args: &[Expr], kind: Ifs, multi: bool) -> V {
    // (value range, [(criteria range, criteria)])
    let (value_arg, pairs): (Option<&Expr>, Vec<(&Expr, &Expr)>) = match (&kind, multi) {
        (Ifs::Count, false) => {
            if let Some(e) = arity(args, 2, 2) {
                return e;
            }
            (None, vec![(&args[0], &args[1])])
        }
        (Ifs::Count, true) => {
            if args.len() < 2 || !args.len().is_multiple_of(2) {
                return V::Err(ErrKind::Value);
            }
            (None, args.chunks(2).map(|c| (&c[0], &c[1])).collect())
        }
        (_, false) => {
            if let Some(e) = arity(args, 2, 3) {
                return e;
            }
            let v = match args.get(2) {
                Some(e) if !matches!(e, Expr::Missing) => e,
                _ => &args[0],
            };
            (Some(v), vec![(&args[0], &args[1])])
        }
        (_, true) => {
            if args.len() < 3 || args.len().is_multiple_of(2) {
                return V::Err(ErrKind::Value);
            }
            (Some(&args[0]), args[1..].chunks(2).map(|c| (&c[0], &c[1])).collect())
        }
    };
    let mut srcs = Vec::new();
    let mut shape: Option<(u32, u32)> = None;
    let (mut rows, mut cols) = (0u32, 0u32);
    for (range, crit) in &pairs {
        let (src, h, w, ch, cw) = tri!(source(ctx, ctx.eval(range)));
        match shape {
            None => shape = Some((h, w)),
            Some(s) if s != (h, w) => return V::Err(ErrKind::Value),
            _ => {}
        }
        rows = rows.max(ch);
        cols = cols.max(cw);
        let c = Criteria::parse(&ctx.scalar(crit));
        srcs.push((src, c));
    }
    let (full_h, full_w) = shape.unwrap_or((0, 0));
    // AVERAGEIF's value range takes its size from the criteria range; *IFS need the same size.
    let value_src = match value_arg {
        Some(e) => {
            let (src, h, w, ch, cw) = tri!(source(ctx, ctx.eval(e)));
            if multi && (h, w) != (full_h, full_w) {
                return V::Err(ErrKind::Value);
            }
            rows = rows.max(ch.min(full_h));
            cols = cols.max(cw.min(full_w));
            Some(src)
        }
        None => None,
    };
    let rows = rows.min(full_h);
    let cols = cols.min(full_w);
    let mut n = 0.0;
    let mut sum = 0.0;
    let mut best: Option<f64> = None;
    for i in 0..rows {
        for j in 0..cols {
            if !srcs.iter().all(|(s, c)| c.matches(&s.get(ctx, i, j))) {
                continue;
            }
            match &value_src {
                None => n += 1.0,
                Some(vs) => match vs.get(ctx, i, j) {
                    V::Num(x) => {
                        n += 1.0;
                        sum += x;
                        best = Some(match (&kind, best) {
                            (Ifs::Max, Some(b)) => b.max(x),
                            (Ifs::Min, Some(b)) => b.min(x),
                            _ => x,
                        });
                    }
                    V::Err(e) => return V::Err(e),
                    _ => {}
                },
            }
        }
    }
    // Cells past the used area are empty in every range.
    if value_src.is_none() {
        let outside = full_h as f64 * full_w as f64 - rows as f64 * cols as f64;
        if outside > 0.0 && srcs.iter().all(|(_, c)| c.matches(&V::Empty)) {
            n += outside;
        }
    }
    match kind {
        Ifs::Count => V::Num(n),
        Ifs::Average => {
            if n == 0.0 {
                V::Err(ErrKind::Div0)
            } else {
                V::num(sum / n)
            }
        }
        Ifs::Max | Ifs::Min => V::Num(best.unwrap_or(0.0)),
        Ifs::Sum => V::num(sum),
    }
}

/// SUMIF (`multi` false) and SUMIFS.
pub(crate) fn sumifs(ctx: &Ctx, args: &[Expr], multi: bool) -> V {
    ifs(ctx, args, Ifs::Sum, multi)
}

// ───────────────────────── special functions

/// ln Γ(x) for x > 0 (Lanczos, g = 7).
pub fn ln_gamma(x: f64) -> f64 {
    const G: [f64; 9] = [
        0.999_999_999_999_809_9,
        676.520_368_121_885_1,
        -1_259.139_216_722_402_8,
        771.323_428_777_653_1,
        -176.615_029_162_140_6,
        12.507_343_278_686_905,
        -0.138_571_095_265_720_12,
        9.984_369_578_019_572e-6,
        1.505_632_735_149_311_6e-7,
    ];
    if x < 0.5 {
        return (PI / (PI * x).sin()).abs().ln() - ln_gamma(1.0 - x);
    }
    let x = x - 1.0;
    let mut a = G[0];
    let t = x + 7.5;
    for (i, g) in G.iter().enumerate().skip(1) {
        a += g / (x + i as f64);
    }
    0.5 * (2.0 * PI).ln() + (x + 0.5) * t.ln() - t + a.ln()
}

pub fn gamma(x: f64) -> f64 {
    if x < 0.5 {
        return PI / ((PI * x).sin() * gamma(1.0 - x));
    }
    if x.fract() == 0.0 && x <= 171.0 {
        return (1..x as u64).map(|i| i as f64).product();
    }
    ln_gamma(x).exp()
}

fn ln_beta(a: f64, b: f64) -> f64 {
    ln_gamma(a) + ln_gamma(b) - ln_gamma(a + b)
}

fn ln_comb(n: f64, k: f64) -> f64 {
    ln_gamma(n + 1.0) - ln_gamma(k + 1.0) - ln_gamma(n - k + 1.0)
}

fn binom_pmf(k: f64, n: f64, p: f64) -> f64 {
    if p == 0.0 {
        return if k == 0.0 { 1.0 } else { 0.0 };
    }
    if p == 1.0 {
        return if k == n { 1.0 } else { 0.0 };
    }
    (ln_comb(n, k) + k * p.ln() + (n - k) * (1.0 - p).ln()).exp()
}

/// Regularized lower incomplete gamma P(a, x).
pub fn gamma_p(a: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x < a + 1.0 {
        gamma_series(a, x)
    } else {
        1.0 - gamma_cf(a, x)
    }
}

/// Regularized upper incomplete gamma Q(a, x).
pub fn gamma_q(a: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 1.0;
    }
    if x < a + 1.0 {
        1.0 - gamma_series(a, x)
    } else {
        gamma_cf(a, x)
    }
}

fn gamma_series(a: f64, x: f64) -> f64 {
    let mut ap = a;
    let mut sum = 1.0 / a;
    let mut del = sum;
    for _ in 0..1000 {
        ap += 1.0;
        del *= x / ap;
        sum += del;
        if del.abs() < sum.abs() * 1e-16 {
            break;
        }
    }
    sum * (-x + a * x.ln() - ln_gamma(a)).exp()
}

fn gamma_cf(a: f64, x: f64) -> f64 {
    let tiny = 1e-300;
    let mut b = x + 1.0 - a;
    let mut c = 1.0 / tiny;
    let mut d = 1.0 / b;
    let mut h = d;
    for i in 1..1000 {
        let an = -(i as f64) * (i as f64 - a);
        b += 2.0;
        d = an * d + b;
        if d.abs() < tiny {
            d = tiny;
        }
        c = b + an / c;
        if c.abs() < tiny {
            c = tiny;
        }
        d = 1.0 / d;
        let del = d * c;
        h *= del;
        if (del - 1.0).abs() < 1e-16 {
            break;
        }
    }
    (-x + a * x.ln() - ln_gamma(a)).exp() * h
}

fn gamma_pdf(x: f64, a: f64, b: f64) -> f64 {
    if x == 0.0 {
        return if a < 1.0 {
            f64::INFINITY
        } else if a == 1.0 {
            1.0 / b
        } else {
            0.0
        };
    }
    ((a - 1.0) * x.ln() - x / b - a * b.ln() - ln_gamma(a)).exp()
}

/// Regularized incomplete beta I_x(a, b).
pub fn beta_inc(a: f64, b: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    let front = (a * x.ln() + b * (1.0 - x).ln() - ln_beta(a, b)).exp();
    if x < (a + 1.0) / (a + b + 2.0) {
        front * beta_cf(a, b, x) / a
    } else {
        1.0 - front * beta_cf(b, a, 1.0 - x) / b
    }
}

fn beta_cf(a: f64, b: f64, x: f64) -> f64 {
    let tiny = 1e-300;
    let (qab, qap, qam) = (a + b, a + 1.0, a - 1.0);
    let mut c = 1.0;
    let mut d = 1.0 - qab * x / qap;
    if d.abs() < tiny {
        d = tiny;
    }
    d = 1.0 / d;
    let mut h = d;
    for m in 1..1000 {
        let m = m as f64;
        let m2 = 2.0 * m;
        let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
        d = 1.0 + aa * d;
        if d.abs() < tiny {
            d = tiny;
        }
        c = 1.0 + aa / c;
        if c.abs() < tiny {
            c = tiny;
        }
        d = 1.0 / d;
        h *= d * c;
        let aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
        d = 1.0 + aa * d;
        if d.abs() < tiny {
            d = tiny;
        }
        c = 1.0 + aa / c;
        if c.abs() < tiny {
            c = tiny;
        }
        d = 1.0 / d;
        let del = d * c;
        h *= del;
        if (del - 1.0).abs() < 1e-16 {
            break;
        }
    }
    h
}

pub fn norm_pdf(z: f64) -> f64 {
    (-0.5 * z * z).exp() / (2.0 * PI).sqrt()
}

/// erfc for x ≥ 0 via the incomplete gamma.
fn erfc_pos(x: f64) -> f64 {
    gamma_q(0.5, x * x)
}

pub fn norm_s_cdf(z: f64) -> f64 {
    let x = z / std::f64::consts::SQRT_2;
    if x >= 0.0 {
        1.0 - 0.5 * erfc_pos(x)
    } else {
        0.5 * erfc_pos(-x)
    }
}

/// Inverse standard normal (Acklam with one Halley refinement).
pub fn norm_s_inv(p: f64) -> f64 {
    const A: [f64; 6] = [-3.969_683_028_665_376e1, 2.209_460_984_245_205e2, -2.759_285_104_469_687e2, 1.383_577_518_672_69e2, -3.066_479_806_614_716e1, 2.506_628_277_459_239];
    const B: [f64; 5] = [-5.447_609_879_822_406e1, 1.615_858_368_580_409e2, -1.556_989_798_598_866e2, 6.680_131_188_771_972e1, -1.328_068_155_288_572e1];
    const C: [f64; 6] = [-7.784_894_002_430_293e-3, -3.223_964_580_411_365e-1, -2.400_758_277_161_838, -2.549_732_539_343_734, 4.374_664_141_464_968, 2.938_163_982_698_783];
    const D: [f64; 4] = [7.784_695_709_041_462e-3, 3.224_671_290_700_398e-1, 2.445_134_137_142_996, 3.754_408_661_907_416];
    let pl = 0.02425;
    let x = if p < pl {
        let q = (-2.0 * p.ln()).sqrt();
        (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1.0)
    } else if p <= 1.0 - pl {
        let q = p - 0.5;
        let r = q * q;
        (((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q
            / (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1.0)
    } else {
        let q = (-2.0 * (1.0 - p).ln()).sqrt();
        -(((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1.0)
    };
    // Halley step.
    let e = norm_s_cdf(x) - p;
    let u = e * (2.0 * PI).sqrt() * (x * x / 2.0).exp();
    x - u / (1.0 + x * u / 2.0)
}

pub fn t_cdf(t: f64, df: f64) -> f64 {
    let x = df / (df + t * t);
    let tail = 0.5 * beta_inc(df / 2.0, 0.5, x);
    if t >= 0.0 {
        1.0 - tail
    } else {
        tail
    }
}

fn t_pdf(t: f64, df: f64) -> f64 {
    (ln_gamma((df + 1.0) / 2.0) - ln_gamma(df / 2.0) - 0.5 * (df * PI).ln() - (df + 1.0) / 2.0 * (1.0 + t * t / df).ln()).exp()
}

fn t_inv(p: f64, df: f64) -> R {
    if p == 0.5 {
        return Ok(0.0);
    }
    let x = invert(|t| t_cdf(t, df), p.max(1.0 - p), 0.0, 10.0, true)?;
    Ok(if p < 0.5 { -x } else { x })
}

fn f_cdf(f: f64, d1: f64, d2: f64) -> f64 {
    if f <= 0.0 {
        return 0.0;
    }
    beta_inc(d1 / 2.0, d2 / 2.0, d1 * f / (d1 * f + d2))
}

/// Inverts an increasing cdf by bisection (growing `hi` when `grow`).
fn invert(cdf: impl Fn(f64) -> f64, p: f64, lo: f64, hi: f64, grow: bool) -> R {
    let (mut lo, mut hi) = (lo, hi);
    if grow {
        let mut n = 0;
        while cdf(hi) < p {
            lo = hi;
            hi *= 2.0;
            n += 1;
            if n > 200 {
                return Err(ErrKind::Num);
            }
        }
    }
    for _ in 0..300 {
        let mid = 0.5 * (lo + hi);
        if cdf(mid) < p {
            lo = mid;
        } else {
            hi = mid;
        }
        if hi - lo <= 1e-15 * hi.abs().max(1e-300) {
            break;
        }
    }
    Ok(0.5 * (lo + hi))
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

    fn data() -> crate::workbook::Workbook {
        doc(&[
            ("A1", "2"),
            ("A2", "4"),
            ("A3", "4"),
            ("A4", "5"),
            ("A5", "7"),
            ("A6", "9"),
            ("A7", "text"),
            ("A8", "TRUE"),
            ("B1", "1"),
            ("B2", "3"),
            ("B3", "5"),
            ("B4", "6"),
            ("B5", "8"),
            ("B6", "12"),
            ("C1", "apple"),
            ("C2", "banana"),
            ("C3", "apple"),
            ("C4", "cherry"),
            ("C5", "apple"),
            ("C6", "banana"),
        ])
    }

    #[test]
    fn basic_aggregates() {
        let wb = data();
        near(eval(&wb, "=AVERAGE(A1:A8)"), 31.0 / 6.0, 1e-12);
        near(eval(&wb, "=AVERAGEA(A1:A8)"), 32.0 / 8.0, 1e-12);
        assert_eq!(eval(&wb, "=COUNT(A1:A8)"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=COUNT(A1:A8,1,\"2\",\"x\",TRUE)"), Value::Num(9.0));
        assert_eq!(eval(&wb, "=COUNTA(A1:A10)"), Value::Num(8.0));
        assert_eq!(eval(&wb, "=COUNTBLANK(A1:A10)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=MAX(A1:A8)"), Value::Num(9.0));
        assert_eq!(eval(&wb, "=MIN(A1:A8)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=MINA(A1:A8)"), Value::Num(0.0));
        assert_eq!(eval(&wb, "=MAX(D1:D5)"), Value::Num(0.0));
        assert_eq!(eval(&wb, "=MEDIAN(A1:A6)"), Value::Num(4.5));
        assert_eq!(eval(&wb, "=MODE(A1:A6)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=MODE.SNGL(B1:B6)"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=AVERAGE(D1:D3)"), Value::Err(ErrKind::Div0));
        assert_eq!(eval(&wb, "=AVERAGE(1,\"x\")"), Value::Err(ErrKind::Value));
    }

    #[test]
    fn dispersion() {
        let wb = data();
        near(eval(&wb, "=STDEV.S(A1:A6)"), 2.4832774042911, 1e-12);
        near(eval(&wb, "=STDEV.P(A1:A6)"), 2.2669117514559, 1e-12);
        near(eval(&wb, "=VAR.S(A1:A6)"), 6.166666666666667, 1e-12);
        near(eval(&wb, "=VARP(A1:A6)"), 5.138888888888889, 1e-12);
        assert_eq!(eval(&wb, "=STDEV(1)"), Value::Err(ErrKind::Div0));
        near(eval(&wb, "=DEVSQ(A1:A6)"), 30.83333333333333, 1e-10);
        near(eval(&wb, "=AVEDEV(A1:A6)"), 1.888888888888889, 1e-12);
        near(eval(&wb, "=GEOMEAN(A1:A6)"), 4.647757089726809, 1e-9);
        near(eval(&wb, "=HARMEAN(A1:A6)"), 4.1266375545851535, 1e-9);
        near(eval(&wb, "=KURT(A1:A6)"), -0.14813732651570666, 1e-9);
        near(eval(&wb, "=SKEW(A1:A6)"), 0.5398271406261986, 1e-9);
        near(eval(&wb, "=STANDARDIZE(42,40,1.5)"), 1.333333333333333, 1e-12);
    }

    #[test]
    fn order_statistics() {
        let wb = data();
        assert_eq!(eval(&wb, "=LARGE(A1:A6,2)"), Value::Num(7.0));
        assert_eq!(eval(&wb, "=SMALL(A1:A6,1)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=SMALL(A1:A6,7)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=RANK(4,A1:A6)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=RANK.EQ(4,A1:A6,1)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=RANK.AVG(4,A1:A6,1)"), Value::Num(2.5));
        assert_eq!(eval(&wb, "=RANK(3,A1:A6)"), Value::Err(ErrKind::NA));
        near(eval(&wb, "=PERCENTILE(A1:A6,0.3)"), 4.0, 1e-12);
        near(eval(&wb, "=PERCENTILE.INC(B1:B6,0.4)"), 5.0, 1e-12);
        near(eval(&wb, "=PERCENTILE.EXC(B1:B6,0.25)"), 2.5, 1e-12);
        near(eval(&wb, "=QUARTILE(B1:B6,1)"), 3.5, 1e-12);
        near(eval(&wb, "=QUARTILE.EXC(B1:B6,3)"), 9.0, 1e-12);
        near(eval(&wb, "=PERCENTRANK.INC(B1:B6,5)"), 0.4, 1e-12);
        near(eval(&wb, "=PERCENTRANK(B1:B6,4)"), 0.3, 1e-12);
        near(eval(&wb, "=PERCENTRANK.EXC(B1:B6,5)"), 0.428, 1e-12);
        near(eval(&wb, "=TRIMMEAN(B1:B6,0.4)"), 5.5, 1e-12);
    }

    #[test]
    fn regression() {
        let wb = data();
        near(eval(&wb, "=CORREL(A1:A6,B1:B6)"), 0.9819229276717993, 1e-9);
        near(eval(&wb, "=PEARSON(A1:A6,B1:B6)"), 0.9819229276717993, 1e-9);
        near(eval(&wb, "=RSQ(B1:B6,A1:A6)"), 0.9641726358875576, 1e-9);
        near(eval(&wb, "=COVARIANCE.S(A1:A6,B1:B6)"), 9.433333333333334, 1e-9);
        near(eval(&wb, "=COVAR(A1:A6,B1:B6)"), 7.861111111111111, 1e-9);
        near(eval(&wb, "=SLOPE(B1:B6,A1:A6)"), 1.5297297297297294, 1e-9);
        near(eval(&wb, "=INTERCEPT(B1:B6,A1:A6)"), -2.070270270270269, 1e-9);
        near(eval(&wb, "=FORECAST(10,B1:B6,A1:A6)"), 13.227027027027026, 1e-9);
        near(eval(&wb, "=STEYX(B1:B6,A1:A6)"), 0.8187003543850891, 1e-12);
        near(eval(&wb, "=TREND(B1:B6,A1:A6,10)"), 13.227027027027026, 1e-9);
        near(eval(&wb, "=LINEST(B1:B6,A1:A6)"), 1.5297297297297294, 1e-9);
        assert_eq!(eval(&wb, "=CORREL(A1:A6,B1:B5)"), Value::Err(ErrKind::NA));
        near(eval(&wb, "=GROWTH({2,4,8},{1,2,3},4)"), 16.0, 1e-9);
    }

    #[test]
    fn conditional() {
        let wb = data();
        assert_eq!(eval(&wb, "=COUNTIF(C1:C6,\"apple\")"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=COUNTIF(C1:C6,\"b*\")"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=COUNTIF(A1:A6,\">4\")"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=COUNTIF(A:A,\"\")"), Value::Num(1048576.0 - 8.0));
        assert_eq!(eval(&wb, "=COUNTIFS(C1:C6,\"apple\",A1:A6,\">=4\")"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=AVERAGEIF(C1:C6,\"apple\",B1:B6)"), Value::Num(14.0 / 3.0));
        assert_eq!(eval(&wb, "=AVERAGEIF(A1:A6,\">4\")"), Value::Num(7.0));
        assert_eq!(eval(&wb, "=AVERAGEIFS(B1:B6,C1:C6,\"banana\")"), Value::Num(7.5));
        assert_eq!(eval(&wb, "=MAXIFS(B1:B6,C1:C6,\"apple\")"), Value::Num(8.0));
        assert_eq!(eval(&wb, "=MINIFS(B1:B6,C1:C6,\"banana\",A1:A6,\">5\")"), Value::Num(12.0));
        assert_eq!(eval(&wb, "=COUNTIFS(C1:C6,\"apple\",A1:A5,\">=4\")"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=AVERAGEIF(C1:C6,\"zzz\",B1:B6)"), Value::Err(ErrKind::Div0));
    }

    #[test]
    fn distributions() {
        let wb = doc(&[]);
        near(eval(&wb, "=NORM.S.DIST(1,TRUE)"), 0.841344746068543, 1e-14);
        near(eval(&wb, "=NORM.S.DIST(-2.5,TRUE)"), 0.00620966532577614, 1e-15);
        near(eval(&wb, "=NORM.S.DIST(0,FALSE)"), 0.398942280401433, 1e-14);
        near(eval(&wb, "=NORM.DIST(42,40,1.5,TRUE)"), 0.908788780274132, 1e-13);
        near(eval(&wb, "=NORM.DIST(42,40,1.5,FALSE)"), 0.109340049783996, 1e-13);
        near(eval(&wb, "=NORM.S.INV(0.908789)"), 1.3333346735153, 1e-9);
        near(eval(&wb, "=NORM.INV(0.908789,40,1.5)"), 42.000002, 1e-5);
        near(eval(&wb, "=NORMSINV(0.001)"), -3.09023230616781, 1e-12);
        near(eval(&wb, "=LOGNORM.DIST(4,3.5,1.2,TRUE)"), 0.03908355570680047, 1e-12);
        near(eval(&wb, "=LOGNORM.INV(0.039084,3.5,1.2)"), 4.000025218680635, 1e-8);
        near(eval(&wb, "=BINOM.DIST(6,10,0.5,FALSE)"), 0.205078125, 1e-14);
        near(eval(&wb, "=BINOM.DIST(6,10,0.5,TRUE)"), 0.828125, 1e-14);
        assert_eq!(eval(&wb, "=BINOM.INV(6,0.5,0.75)"), Value::Num(4.0));
        near(eval(&wb, "=POISSON.DIST(2,5,FALSE)"), 0.08422433748856832, 1e-13);
        near(eval(&wb, "=POISSON.DIST(2,5,TRUE)"), 0.12465201948308108, 1e-13);
        near(eval(&wb, "=EXPON.DIST(0.2,10,TRUE)"), 0.864664716763387, 1e-14);
        near(eval(&wb, "=EXPON.DIST(0.2,10,FALSE)"), 1.35335283236613, 1e-13);
        near(eval(&wb, "=GAMMA(2.5)"), 1.32934038817914, 1e-12);
        near(eval(&wb, "=GAMMA(-0.75)"), -4.83414654429588, 1e-10);
        assert_eq!(eval(&wb, "=GAMMA(-1)"), Value::Err(ErrKind::Num));
        near(eval(&wb, "=GAMMALN(4)"), 6.0f64.ln(), 1e-13);
        near(eval(&wb, "=GAMMA.DIST(10.00001131,9,2,TRUE)"), 0.0680940038697872, 1e-11);
        near(eval(&wb, "=GAMMA.DIST(10.00001131,9,2,FALSE)"), 0.03263913041829396, 1e-11);
        near(eval(&wb, "=GAMMA.INV(0.068094,9,2)"), 10.000011191437181, 1e-7);
        near(eval(&wb, "=BETA.DIST(2,8,10,TRUE,1,3)"), 0.685470581054687, 1e-12);
        near(eval(&wb, "=BETA.DIST(2,8,10,FALSE,1,3)"), 1.4837646484375, 1e-10);
        near(eval(&wb, "=BETA.INV(0.685470581,8,10,1,3)"), 2.0, 1e-8);
        near(eval(&wb, "=T.DIST(60,1,TRUE)"), 0.994695326367377, 1e-12);
        near(eval(&wb, "=T.DIST(8,3,FALSE)"), 0.0007369065214, 1e-12);
        near(eval(&wb, "=T.DIST.2T(1.959999998,60)"), 0.0546449299751, 1e-10);
        near(eval(&wb, "=T.DIST.RT(1.959999998,60)"), 0.0273224649876, 1e-10);
        near(eval(&wb, "=TDIST(1.959999998,60,2)"), 0.0546449299751, 1e-10);
        near(eval(&wb, "=T.INV(0.75,2)"), 0.816496580927726, 1e-10);
        near(eval(&wb, "=T.INV.2T(0.546449,60)"), 0.6065330758259, 1e-8);
        near(eval(&wb, "=CHISQ.DIST(0.5,1,TRUE)"), 0.520499877813047, 1e-12);
        near(eval(&wb, "=CHISQ.DIST(2,3,FALSE)"), 0.207553748710297, 1e-12);
        near(eval(&wb, "=CHISQ.DIST.RT(18.307,10)"), 0.0500005895, 1e-9);
        near(eval(&wb, "=CHISQ.INV(0.93,1)"), 3.283020286759539, 1e-9);
        near(eval(&wb, "=CHISQ.INV.RT(0.050001,10)"), 18.30697345696106, 1e-6);
        near(eval(&wb, "=F.DIST(15.2069,6,4,TRUE)"), 0.9900000430027627, 1e-11);
        near(eval(&wb, "=F.DIST(15.2069,6,4,FALSE)"), 0.00122379170878318, 1e-12);
        near(eval(&wb, "=F.DIST.RT(15.2069,6,4)"), 0.009999956997237314, 1e-12);
        near(eval(&wb, "=F.INV(0.01,6,4)"), 0.10930991412457855, 1e-9);
        near(eval(&wb, "=F.INV.RT(0.01,6,4)"), 15.206864861157523, 1e-6);
        near(eval(&wb, "=CONFIDENCE.NORM(0.05,2.5,50)"), 0.692951912174839, 1e-12);
        near(eval(&wb, "=CONFIDENCE.T(0.05,1,50)"), 0.28419685549572987, 1e-9);
        near(eval(&wb, "=FISHER(0.75)"), 0.972955074527657, 1e-14);
        near(eval(&wb, "=FISHERINV(0.972955)"), 0.7499999676, 1e-9);
        near(eval(&wb, "=PHI(0.75)"), 0.301137432154804, 1e-14);
        near(eval(&wb, "=GAUSS(2)"), 0.477249868051821, 1e-14);
        assert_eq!(eval(&wb, "=PERMUTATIONA(3,2)"), Value::Num(9.0));
        near(eval(&wb, "=WEIBULL.DIST(105,20,100,TRUE)"), 0.9295813900692769, 1e-12);
        near(eval(&wb, "=WEIBULL.DIST(105,20,100,FALSE)"), 0.03558886402450433, 1e-12);
        near(eval(&wb, "=HYPGEOM.DIST(1,4,8,20,TRUE)"), 0.465428276573787, 1e-12);
        near(eval(&wb, "=HYPGEOM.DIST(1,4,8,20,FALSE)"), 0.363261093911249, 1e-12);
        near(eval(&wb, "=NEGBINOM.DIST(10,5,0.25,TRUE)"), 0.3135140584781766, 1e-12);
        near(eval(&wb, "=NEGBINOM.DIST(10,5,0.25,FALSE)"), 0.05504866037517787, 1e-12);
        assert_eq!(eval(&wb, "=NORM.DIST(1,0,0,TRUE)"), Value::Err(ErrKind::Num));
    }

    #[test]
    fn tests_and_arrays() {
        let wb = doc(&[
            ("A1", "3"),
            ("A2", "4"),
            ("A3", "5"),
            ("A4", "8"),
            ("A5", "9"),
            ("A6", "1"),
            ("A7", "2"),
            ("A8", "4"),
            ("A9", "5"),
            ("B1", "6"),
            ("B2", "19"),
            ("B3", "3"),
            ("B4", "2"),
            ("B5", "14"),
            ("B6", "4"),
            ("B7", "5"),
            ("B8", "17"),
            ("B9", "1"),
            ("C1", "=FREQUENCY(A1:A9,{2,5,8})"),
            ("D1", "=MODE.MULT({1,2,2,3,3})"),
        ]);
        near(eval(&wb, "=T.TEST(A1:A9,B1:B9,2,1)"), 0.196015784925282, 1e-10);
        near(eval(&wb, "=T.TEST(A1:A9,B1:B9,2,2)"), 0.1919958867603962, 1e-10);
        near(eval(&wb, "=T.TEST(A1:A9,B1:B9,2,3)"), 0.20229392336867796, 1e-8);
        near(eval(&wb, "=F.TEST(A1:A9,B1:B9)"), 0.0127634047517474, 1e-10);
        let s = &wb.doc.sheets[0];
        assert_eq!(s.value(0, 2), &Value::Num(2.0));
        assert_eq!(s.value(1, 2), &Value::Num(5.0));
        assert_eq!(s.value(2, 2), &Value::Num(1.0));
        assert_eq!(s.value(3, 2), &Value::Num(1.0));
        assert_eq!(s.value(0, 3), &Value::Num(2.0));
        assert_eq!(s.value(1, 3), &Value::Num(3.0));
        near(eval(&wb, "=PROB({0,1,2,3},{0.2,0.3,0.1,0.4},2)"), 0.1, 1e-12);
        near(eval(&wb, "=PROB({0,1,2,3},{0.2,0.3,0.1,0.4},1,3)"), 0.8, 1e-12);
        near(eval(&wb, "=CHISQ.TEST({58,35;11,25;10,23},{45.35,47.65;17.56,18.44;16.09,16.91})"), 0.0003081920177, 1e-9);
        near(eval(&wb, "=Z.TEST({3,6,7,8,6,5,4,2,1,9},4)"), 0.09057419685136381, 1e-10);
    }
}
