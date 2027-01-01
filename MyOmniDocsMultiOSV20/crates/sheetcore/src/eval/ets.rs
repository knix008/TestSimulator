//! Exponential-smoothing forecasts: FORECAST.ETS, FORECAST.ETS.CONFINT, FORECAST.ETS.SEASONALITY and
//! FORECAST.ETS.STAT.
//!
//! Method (additive error, additive trend, additive season — "AAA" triple exponential smoothing):
//!
//! 1. The timeline must be numeric. Points with the same time are merged with the aggregation
//!    (1 AVERAGE, 2 COUNT, 3 COUNTA, 4 MAX, 5 MEDIAN, 6 MIN, 7 SUM). The points are sorted and the step
//!    is the smallest gap; every gap must be a whole number of steps (#NUM! otherwise). Dates on the
//!    same day of their months (or all at the ends of months) are counted in months instead.
//! 2. Missing steps are filled: data completion 1 (default) interpolates linearly, 0 puts zeros.
//! 3. Seasonality 1 (default) detects the season length: the series is detrended with a straight
//!    line and the autocorrelation is computed for lags 2..n/2; the shortest lag whose correlation
//!    peak reaches 90 % of the highest peak wins, if that peak is significant. 0 means no season.
//! 4. Level, trend and season start from the first season (or the first two points) and are
//!    updated by the Holt-Winters rules. Alpha, beta and gamma are chosen in [0, 1] to minimise the
//!    sum of squared one-step errors (a grid search followed by a shrinking pattern search).
//! 5. A forecast h steps past the last point is level + h × trend + season; a target between steps
//!    is interpolated. The confidence interval is z × RMSE × sqrt(1 + Σ c_j²) with
//!    c_j = alpha × (1 + j × beta) + gamma × [j is a whole number of seasons].

use super::stats::norm_s_inv;
use super::{Ctx, V};
use crate::formula::Expr;
use crate::value::ErrKind;

pub const NAMES: &[&str] = &["FORECAST.ETS", "FORECAST.ETS.CONFINT", "FORECAST.ETS.SEASONALITY", "FORECAST.ETS.STAT"];

type R<T> = Result<T, ErrKind>;

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    let (min, max) = match name {
        "FORECAST.ETS" => (3, 6),
        "FORECAST.ETS.CONFINT" => (3, 7),
        "FORECAST.ETS.SEASONALITY" => (2, 4),
        _ => (3, 6),
    };
    if args.len() < min || args.len() > max {
        return Some(V::Err(ErrKind::Value));
    }
    Some(match run(ctx, name, args) {
        Ok(v) => v,
        Err(e) => V::Err(e),
    })
}

fn opt(ctx: &Ctx, args: &[Expr], i: usize, default: f64) -> R<f64> {
    match args.get(i).map(|a| ctx.scalar(a)) {
        None | Some(V::Empty) => Ok(default),
        Some(v) => super::to_num(&v),
    }
}

fn run(ctx: &Ctx, name: &str, args: &[Expr]) -> R<V> {
    // Positions of (values, timeline, seasonality, completion, aggregation).
    let (vi, ti, si, ci, ai) = match name {
        "FORECAST.ETS" => (1, 2, 3, 4, 5),
        "FORECAST.ETS.CONFINT" => (1, 2, 4, 5, 6),
        "FORECAST.ETS.SEASONALITY" => (0, 1, usize::MAX, 2, 3),
        _ => (0, 1, 3, 4, 5),
    };
    let season_arg = if si == usize::MAX { 1.0 } else { opt(ctx, args, si, 1.0)?.trunc() };
    let completion = opt(ctx, args, ci, 1.0)?.trunc();
    let aggregation = opt(ctx, args, ai, 1.0)?.trunc();
    if !(0.0..=8760.0).contains(&season_arg) || !(completion == 0.0 || completion == 1.0) || !(1.0..=7.0).contains(&aggregation) {
        return Err(ErrKind::Num);
    }
    let vals = ctx.to_arr(ctx.eval(&args[vi]));
    let times = ctx.to_arr(ctx.eval(&args[ti]));
    if vals.data.len() != times.data.len() {
        return Err(ErrKind::NA);
    }
    let series = Series::build(&vals.data, &times.data, completion == 1.0, aggregation as u8)?;
    let m = if season_arg == 1.0 { detect_season(&series.y) } else { season_arg as usize };
    let m = if m >= 2 && series.y.len() >= 2 * m { m } else if season_arg >= 2.0 { return Err(ErrKind::Num) } else { 1 };
    if name == "FORECAST.ETS.SEASONALITY" {
        return Ok(V::Num(m as f64));
    }
    let fit = Fit::optimise(&series.y, m);
    match name {
        "FORECAST.ETS" | "FORECAST.ETS.CONFINT" => {
            let cl = if name == "FORECAST.ETS.CONFINT" { opt(ctx, args, 3, 0.95)? } else { 0.95 };
            if !(cl > 0.0 && cl < 1.0) {
                return Err(ErrKind::Num);
            }
            let targets = ctx.to_arr(ctx.eval(&args[0]));
            let last = series.t0 + series.step * (series.y.len() - 1) as f64;
            let one = |t: &V| -> V {
                let t = match t {
                    V::Num(t) if series.months => month_place(*t),
                    V::Num(t) => *t,
                    V::Err(e) => return V::Err(*e),
                    _ => return V::Err(ErrKind::Value),
                };
                let h = (t - last) / series.step;
                if h < -1e-9 {
                    return V::Err(ErrKind::Num);
                }
                if name == "FORECAST.ETS" {
                    V::Num(fit.forecast(&series.y, h.max(0.0)))
                } else {
                    V::Num(fit.confint(&series.y, h.max(0.0), cl))
                }
            };
            if targets.data.len() == 1 {
                Ok(one(&targets.data[0]))
            } else {
                let data = targets.data.iter().map(one).collect();
                Ok(V::arr(super::Arr::new(targets.rows, targets.cols, data)))
            }
        }
        _ => {
            let k = super::to_num(&ctx.scalar(&args[2]))?.trunc();
            let r = match k as i64 {
                1 => fit.alpha,
                2 => fit.beta,
                3 => fit.gamma,
                4 => fit.mase(&series.y),
                5 => fit.smape(&series.y),
                6 => fit.mae(&series.y),
                7 => fit.rmse_on(&series.y),
                8 => series.step,
                _ => return Err(ErrKind::Num),
            };
            Ok(V::Num(r))
        }
    }
}

struct Series {
    t0: f64,
    step: f64,
    y: Vec<f64>,
    /// Times are counted in months.
    months: bool,
}

/// A date as a number of months: whole on the day all dates of the timeline share, in between by days.
fn month_place(t: f64) -> f64 {
    let (y, m, d) = crate::dates::ymd(t);
    let len = days_in(y, m) as f64;
    // The last day of a month is as far as the 31st of a long one.
    let day = if d as f64 == len { 31.0 } else { d as f64 };
    (y * 12 + m - 1) as f64 + (day + t.fract()) / 31.0
}

fn days_in(y: i64, m: i64) -> i64 {
    let next = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    crate::dates::days_from_civil(next.0, next.1, 1) - crate::dates::days_from_civil(y, m, 1)
}

/// Whether the times are dates a month (or several) apart: one day of the month, or always the last.
fn monthly(times: &[f64]) -> bool {
    let dates: Vec<(i64, i64, i64)> = times.iter().map(|t| crate::dates::ymd(*t)).collect();
    times.iter().all(|t| *t >= 61.0 && *t < 2_958_466.0 && t.fract() == 0.0)
        && times.windows(2).all(|w| w[1] - w[0] >= 28.0)
        && (dates.iter().all(|d| d.2 == dates[0].2) || dates.iter().all(|d| d.2 == days_in(d.0, d.1)))
}

impl Series {
    fn build(vals: &[V], times: &[V], interpolate: bool, agg: u8) -> R<Series> {
        let mut pts: Vec<(f64, V)> = Vec::new();
        for (v, t) in vals.iter().zip(times) {
            match t {
                V::Num(t) => pts.push((*t, v.clone())),
                V::Err(e) => return Err(*e),
                V::Empty => continue,
                _ => return Err(ErrKind::Value),
            }
        }
        if pts.len() < 3 {
            return Err(ErrKind::NA);
        }
        pts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        // Merge equal times.
        let mut merged: Vec<(f64, Option<f64>)> = Vec::new();
        let mut i = 0;
        while i < pts.len() {
            let t = pts[i].0;
            let mut group = Vec::new();
            while i < pts.len() && pts[i].0 == t {
                group.push(pts[i].1.clone());
                i += 1;
            }
            merged.push((t, aggregate(&group, agg)?));
        }
        let times: Vec<f64> = merged.iter().map(|m| m.0).collect();
        let smallest = times.windows(2).map(|w| w[1] - w[0]).fold(f64::INFINITY, f64::min);
        let even = times.iter().all(|t| { let k = (t - times[0]) / smallest; (k - k.round()).abs() <= 1e-6 });
        let months = !even && monthly(&times);
        if months {
            merged.iter_mut().for_each(|m| m.0 = month_place(m.0));
        }
        let step = merged.windows(2).map(|w| w[1].0 - w[0].0).fold(f64::INFINITY, f64::min);
        if !(step > 0.0) || !step.is_finite() {
            return Err(ErrKind::Num);
        }
        let t0 = merged[0].0;
        let len = ((merged.last().unwrap().0 - t0) / step).round() as usize + 1;
        if len > 1_000_000 {
            return Err(ErrKind::Num);
        }
        let mut y: Vec<Option<f64>> = vec![None; len];
        for (t, v) in &merged {
            let k = (t - t0) / step;
            if (k - k.round()).abs() > 1e-6 {
                return Err(ErrKind::Num);
            }
            y[k.round() as usize] = *v;
        }
        // Fill gaps.
        let known: Vec<usize> = (0..len).filter(|&k| y[k].is_some()).collect();
        if known.len() < 2 {
            return Err(ErrKind::NA);
        }
        let mut out = vec![0.0; len];
        for k in 0..len {
            out[k] = match y[k] {
                Some(v) => v,
                None if !interpolate => 0.0,
                None => {
                    let after = known.iter().position(|&j| j > k);
                    match after {
                        Some(a) if a > 0 => {
                            let (j0, j1) = (known[a - 1], known[a]);
                            let (v0, v1) = (y[j0].unwrap(), y[j1].unwrap());
                            v0 + (v1 - v0) * (k - j0) as f64 / (j1 - j0) as f64
                        }
                        Some(a) => y[known[a]].unwrap(),
                        None => y[*known.last().unwrap()].unwrap(),
                    }
                }
            };
        }
        Ok(Series { t0, step, y: out, months })
    }
}

fn aggregate(group: &[V], agg: u8) -> R<Option<f64>> {
    let mut nums = Vec::new();
    let mut nonempty = 0usize;
    for v in group {
        match v {
            V::Num(n) => {
                nums.push(*n);
                nonempty += 1;
            }
            V::Err(e) => return Err(*e),
            V::Empty => {}
            _ => nonempty += 1,
        }
    }
    Ok(match agg {
        2 => Some(nums.len() as f64),
        3 => Some(nonempty as f64),
        _ if nums.is_empty() => None,
        4 => nums.iter().cloned().reduce(f64::max),
        5 => {
            nums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let n = nums.len();
            Some(if n % 2 == 1 { nums[n / 2] } else { (nums[n / 2 - 1] + nums[n / 2]) / 2.0 })
        }
        6 => nums.iter().cloned().reduce(f64::min),
        7 => Some(nums.iter().sum()),
        _ => Some(nums.iter().sum::<f64>() / nums.len() as f64),
    })
}

/// Season length from the autocorrelation of the detrended series; 1 when there is none.
fn detect_season(y: &[f64]) -> usize {
    let n = y.len();
    if n < 4 {
        return 1;
    }
    let nf = n as f64;
    let mx = (nf - 1.0) / 2.0;
    let my = y.iter().sum::<f64>() / nf;
    let sxy: f64 = y.iter().enumerate().map(|(i, v)| (i as f64 - mx) * (v - my)).sum();
    let sxx: f64 = (0..n).map(|i| (i as f64 - mx).powi(2)).sum();
    let slope = if sxx > 0.0 { sxy / sxx } else { 0.0 };
    let d: Vec<f64> = y.iter().enumerate().map(|(i, v)| v - my - slope * (i as f64 - mx)).collect();
    let var: f64 = d.iter().map(|x| x * x).sum();
    if var <= 1e-12 * (my.abs() + 1.0).powi(2) * nf {
        return 1;
    }
    let max_lag = n / 2;
    let acf: Vec<f64> = (0..=max_lag + 1).map(|k| if k >= n { 0.0 } else { (0..n - k).map(|t| d[t] * d[t + k]).sum::<f64>() / var }).collect();
    let mut peaks = Vec::new();
    for k in 2..=max_lag {
        if acf[k] > acf[k - 1] && acf[k] >= acf[k + 1] {
            peaks.push((k, acf[k]));
        }
    }
    let best = peaks.iter().map(|p| p.1).fold(f64::MIN, f64::max);
    let threshold = (1.96 / nf.sqrt()).max(0.2);
    if best < threshold {
        return 1;
    }
    peaks.iter().find(|p| p.1 >= 0.9 * best).map(|p| p.0).unwrap_or(1)
}

struct Fit {
    alpha: f64,
    beta: f64,
    gamma: f64,
    m: usize,
    level: f64,
    trend: f64,
    season: Vec<f64>,
    /// One-step-ahead fitted values (None for the start-up period).
    fitted: Vec<Option<f64>>,
}

impl Fit {
    fn run(y: &[f64], m: usize, alpha: f64, beta: f64, gamma: f64) -> Fit {
        let n = y.len();
        let (mut level, mut trend, mut season, start);
        if m >= 2 {
            let mean1 = y[..m].iter().sum::<f64>() / m as f64;
            let mean2 = y[m..2 * m].iter().sum::<f64>() / m as f64;
            level = mean1;
            trend = (mean2 - mean1) / m as f64;
            season = y[..m].iter().enumerate().map(|(i, v)| v - mean1 - trend * (i as f64 - (m as f64 - 1.0) / 2.0)).collect::<Vec<_>>();
            // Level at the end of the first season.
            level += trend * (m as f64 - 1.0) / 2.0;
            start = m;
        } else {
            level = y[0];
            trend = y[1] - y[0];
            season = vec![0.0];
            start = 1;
        }
        let mut fitted = vec![None; n];
        for t in start..n {
            let si = t % season.len();
            let s = season[si];
            let pred = level + trend + s;
            fitted[t] = Some(pred);
            let new_level = alpha * (y[t] - s) + (1.0 - alpha) * (level + trend);
            trend = beta * (new_level - level) + (1.0 - beta) * trend;
            if m >= 2 {
                season[si] = gamma * (y[t] - new_level) + (1.0 - gamma) * s;
            }
            level = new_level;
        }
        Fit { alpha, beta, gamma: if m >= 2 { gamma } else { 0.0 }, m, level, trend, season, fitted }
    }

    fn sse(&self, y: &[f64]) -> f64 {
        self.fitted.iter().zip(y).filter_map(|(f, v)| f.map(|f| (v - f).powi(2))).sum()
    }

    fn optimise(y: &[f64], m: usize) -> Fit {
        let grid = [0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];
        let gammas: &[f64] = if m >= 2 { &grid } else { &[0.0] };
        let mut best = (f64::INFINITY, 0.5, 0.1, 0.1);
        for &a in &grid {
            for &b in &grid {
                for &g in gammas {
                    let e = Fit::run(y, m, a, b, g).sse(y);
                    if e < best.0 - 1e-12 {
                        best = (e, a, b, g);
                    }
                }
            }
        }
        let (mut e, mut a, mut b, mut g) = best;
        let mut step = 0.05;
        while step > 1e-4 {
            let mut improved = false;
            for (da, db, dg) in [(1.0, 0.0, 0.0), (-1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, -1.0, 0.0), (0.0, 0.0, 1.0), (0.0, 0.0, -1.0)] {
                if m < 2 && dg != 0.0 {
                    continue;
                }
                let (na, nb, ng) = ((a + da * step).clamp(0.0, 1.0), (b + db * step).clamp(0.0, 1.0), (g + dg * step).clamp(0.0, 1.0));
                let ne = Fit::run(y, m, na, nb, ng).sse(y);
                if ne < e - 1e-12 {
                    (e, a, b, g) = (ne, na, nb, ng);
                    improved = true;
                }
            }
            if !improved {
                step /= 2.0;
            }
        }
        Fit::run(y, m, a, b, g)
    }

    fn point(&self, n: usize, h: usize) -> f64 {
        let s = if self.m >= 2 { self.season[(n + h - 1) % self.season.len()] } else { 0.0 };
        self.level + h as f64 * self.trend + s
    }

    fn forecast(&self, y: &[f64], h: f64) -> f64 {
        let n = y.len();
        let lo = h.floor() as usize;
        let frac = h - lo as f64;
        let at = |k: usize| if k == 0 { y[n - 1] } else { self.point(n, k) };
        if frac < 1e-9 {
            at(lo)
        } else {
            at(lo) + (at(lo + 1) - at(lo)) * frac
        }
    }

    fn residuals(&self, y: &[f64]) -> Vec<(f64, f64)> {
        self.fitted.iter().zip(y).filter_map(|(f, v)| f.map(|f| (*v, f))).collect()
    }

    fn rmse_on(&self, y: &[f64]) -> f64 {
        let r = self.residuals(y);
        if r.is_empty() {
            return 0.0;
        }
        (r.iter().map(|(v, f)| (v - f).powi(2)).sum::<f64>() / r.len() as f64).sqrt()
    }

    fn mae(&self, y: &[f64]) -> f64 {
        let r = self.residuals(y);
        if r.is_empty() {
            return 0.0;
        }
        r.iter().map(|(v, f)| (v - f).abs()).sum::<f64>() / r.len() as f64
    }

    fn smape(&self, y: &[f64]) -> f64 {
        let r = self.residuals(y);
        if r.is_empty() {
            return 0.0;
        }
        r.iter()
            .map(|(v, f)| {
                let d = (v.abs() + f.abs()) / 2.0;
                if d == 0.0 {
                    0.0
                } else {
                    (v - f).abs() / d
                }
            })
            .sum::<f64>()
            / r.len() as f64
    }

    /// Mean absolute error scaled by the error of the naive seasonal forecast.
    fn mase(&self, y: &[f64]) -> f64 {
        let lag = self.m.max(1);
        if y.len() <= lag {
            return 0.0;
        }
        let naive = (lag..y.len()).map(|t| (y[t] - y[t - lag]).abs()).sum::<f64>() / (y.len() - lag) as f64;
        if naive == 0.0 {
            0.0
        } else {
            self.mae(y) / naive
        }
    }

    fn confint(&self, y: &[f64], h: f64, cl: f64) -> f64 {
        let steps = h.ceil().max(1.0) as usize;
        let mut v = 1.0;
        for j in 1..steps {
            let seasonal = if self.m >= 2 && j % self.m == 0 { self.gamma } else { 0.0 };
            let c = self.alpha * (1.0 + j as f64 * self.beta) + seasonal;
            v += c * c;
        }
        norm_s_inv((1.0 + cl) / 2.0) * self.rmse_on(y) * v.sqrt()
    }
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn num(wb: &crate::workbook::Workbook, f: &str) -> f64 {
        match eval(wb, f) {
            Value::Num(x) => x,
            other => panic!("{f}: {other:?}"),
        }
    }

    /// 24 months of trend + a 4-step season: y = 100 + 2t + [5, -3, 8, -10][t mod 4].
    fn seasonal() -> crate::workbook::Workbook {
        let season = [5.0, -3.0, 8.0, -10.0];
        let cells: Vec<(String, String)> = (0..24)
            .flat_map(|t| {
                let y = 100.0 + 2.0 * t as f64 + season[t % 4];
                [(format!("A{}", t + 1), format!("{}", t + 1)), (format!("B{}", t + 1), format!("{y}"))]
            })
            .collect();
        let refs: Vec<(&str, &str)> = cells.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        doc(&refs)
    }

    #[test]
    fn seasonal_series() {
        let wb = seasonal();
        assert_eq!(num(&wb, "=FORECAST.ETS.SEASONALITY(B1:B24,A1:A24)"), 4.0);
        // t = 24 (time 25): 100 + 48 + 5 = 153; t = 26 (time 27): 100 + 52 + 8 = 160.
        let f = num(&wb, "=FORECAST.ETS(25,B1:B24,A1:A24)");
        assert!((f - 153.0).abs() < 0.05, "{f}");
        let f = num(&wb, "=FORECAST.ETS(27,B1:B24,A1:A24,4)");
        assert!((f - 160.0).abs() < 0.05, "{f}");
        assert!(num(&wb, "=FORECAST.ETS.STAT(B1:B24,A1:A24,7)") < 0.05);
        assert_eq!(num(&wb, "=FORECAST.ETS.STAT(B1:B24,A1:A24,8)"), 1.0);
        let a = num(&wb, "=FORECAST.ETS.STAT(B1:B24,A1:A24,1)");
        assert!((0.0..=1.0).contains(&a));
        assert!(num(&wb, "=FORECAST.ETS.CONFINT(30,B1:B24,A1:A24)") >= 0.0);
    }

    #[test]
    fn months_of_unlike_lengths() {
        // y = 10 + 3 a month; first days, then last days of the months of a year.
        for (day, first) in [("DATE(2025,ROW(A1:A12),1)", "DATE(2026,2,1)"), ("DATE(2025,ROW(A1:A12)+1,0)", "DATE(2026,3,0)")] {
            let wb = doc(&[]);
            let f = num(&wb, &format!("=FORECAST.ETS({first},10+3*ROW(A1:A12),{day},0)"));
            assert!((f - 52.0).abs() < 1e-6, "{day}: {f}");
        }
        let wb = doc(&[]);
        assert_eq!(eval(&wb, "=FORECAST.ETS(50000,{1;2;3},{45658;45690;45717},0)"), Value::Err(ErrKind::Num));
    }

    #[test]
    fn linear_series_and_errors() {
        // Unsorted timeline with a gap filled by interpolation: y = 10 + 3t.
        let wb = doc(&[
            ("A1", "3"), ("B1", "19"), ("A2", "1"), ("B2", "13"), ("A3", "2"), ("B3", "16"),
            ("A4", "5"), ("B4", "25"), ("A5", "6"), ("B5", "28"), ("A6", "7"), ("B6", "31"),
        ]);
        assert_eq!(num(&wb, "=FORECAST.ETS.SEASONALITY(B1:B6,A1:A6)"), 1.0);
        let f = num(&wb, "=FORECAST.ETS(10,B1:B6,A1:A6,0)");
        assert!((f - 40.0).abs() < 1e-6, "{f}");
        let f = num(&wb, "=FORECAST.ETS(8.5,B1:B6,A1:A6,0)");
        assert!((f - 35.5).abs() < 1e-6, "{f}");
        assert!(num(&wb, "=FORECAST.ETS.CONFINT(10,B1:B6,A1:A6,0.95,0)") < 1e-6);
        assert_eq!(eval(&wb, "=FORECAST.ETS(2,B1:B6,A1:A6)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=FORECAST.ETS(10,B1:B6,A1:A5)"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=FORECAST.ETS.STAT(B1:B6,A1:A6,9)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=FORECAST.ETS.CONFINT(10,B1:B6,A1:A6,1)"), Value::Err(ErrKind::Num));
    }
}
