//! Date and time functions.

use super::{to_num, to_str, Ctx, NumOpts, V};
use crate::dates;
use crate::formula::Expr;
use crate::numfmt;
use crate::value::ErrKind;

pub const NAMES: &[&str] = &[
    "DATE",
    "DATEDIF",
    "DATEVALUE",
    "DAY",
    "DAYS",
    "DAYS360",
    "EDATE",
    "EOMONTH",
    "HOUR",
    "ISOWEEKNUM",
    "MINUTE",
    "MONTH",
    "NETWORKDAYS",
    "NETWORKDAYS.INTL",
    "NOW",
    "SECOND",
    "TIME",
    "TIMEVALUE",
    "TODAY",
    "WEEKDAY",
    "WEEKNUM",
    "WORKDAY",
    "WORKDAY.INTL",
    "YEAR",
    "YEARFRAC",
];

type R<T> = Result<T, ErrKind>;

fn wrong(args: &[Expr], min: usize, max: usize) -> bool {
    args.len() < min || args.len() > max
}

/// A serial date argument (non-negative).
fn date_arg(v: &V) -> R<f64> {
    let n = to_num(v)?;
    if !(0.0..2_958_466.0).contains(&n) {
        return Err(ErrKind::Num);
    }
    Ok(n)
}

fn opt(v: &[V], i: usize) -> Option<&V> {
    v.get(i).filter(|x| !x.is_empty())
}

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    let v = match name {
        "TODAY" | "NOW" => {
            if !args.is_empty() {
                return Some(V::Err(ErrKind::Value));
            }
            if name == "TODAY" {
                V::num(ctx.now.floor())
            } else {
                V::num(ctx.now)
            }
        }
        "DATE" => {
            if wrong(args, 3, 3) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| V::from_result(date(&a[0], &a[1], &a[2])))
        }
        "TIME" => {
            if wrong(args, 3, 3) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let (h, m, s) = (to_num(&a[0])?.trunc(), to_num(&a[1])?.trunc(), to_num(&a[2])?.trunc());
                    let total = h * 3600.0 + m * 60.0 + s;
                    if total < 0.0 || h > 32767.0 || m > 32767.0 || s > 32767.0 {
                        return Err(ErrKind::Num);
                    }
                    Ok(total.rem_euclid(86400.0) / 86400.0)
                })())
            })
        }
        "DATEVALUE" | "TIMEVALUE" => {
            if wrong(args, 1, 1) {
                return Some(V::Err(ErrKind::Value));
            }
            let year = dates::ymd(ctx.now).0;
            let is_date = name == "DATEVALUE";
            ctx.lift_args(args, &|a| {
                let s = match &a[0] {
                    V::Str(s) => s.clone(),
                    V::Err(e) => return V::Err(*e),
                    _ => return V::Err(ErrKind::Value),
                };
                match numfmt::parse_number_text(&s, year) {
                    Some((n, Some(f))) if numfmt::is_date_format(&f) => {
                        if is_date {
                            V::num(n.floor())
                        } else {
                            V::num(n - n.floor())
                        }
                    }
                    _ => V::Err(ErrKind::Value),
                }
            })
        }
        "YEAR" | "MONTH" | "DAY" | "HOUR" | "MINUTE" | "SECOND" => {
            if wrong(args, 1, 1) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let n = date_arg(&a[0])?;
                    let (y, m, d) = dates::ymd(n);
                    let (h, mi, s, _) = dates::hms(n);
                    Ok(match name {
                        "YEAR" => y,
                        "MONTH" => m,
                        "DAY" => d,
                        "HOUR" => h,
                        "MINUTE" => mi,
                        _ => s,
                    } as f64)
                })())
            })
        }
        "WEEKDAY" => {
            if wrong(args, 1, 2) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let n = date_arg(&a[0])?;
                    let t = match opt(a, 1) {
                        Some(x) => to_num(x)?.trunc() as i64,
                        None => 1,
                    };
                    let w = dates::weekday(n);
                    let start = match t {
                        1 | 17 => 1,
                        2 | 11 => 2,
                        3 => return Ok(((w + 5) % 7) as f64),
                        12..=16 => t - 9,
                        _ => return Err(ErrKind::Num),
                    };
                    Ok(((w - start + 7) % 7 + 1) as f64)
                })())
            })
        }
        "WEEKNUM" => {
            if wrong(args, 1, 2) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let n = date_arg(&a[0])?.floor();
                    let t = match opt(a, 1) {
                        Some(x) => to_num(x)?.trunc() as i64,
                        None => 1,
                    };
                    let start = match t {
                        1 | 17 => 1,
                        2 | 11 => 2,
                        12..=16 => t - 9,
                        21 => return Ok(iso_week(n) as f64),
                        _ => return Err(ErrKind::Num),
                    };
                    let (y, _, _) = dates::ymd(n);
                    let jan1 = dates::serial(y, 1, 1).ok_or(ErrKind::Num)?;
                    let offset = (dates::weekday(jan1) - start + 7) % 7;
                    Ok(((n - jan1) as i64 + offset).div_euclid(7) as f64 + 1.0)
                })())
            })
        }
        "ISOWEEKNUM" => {
            if wrong(args, 1, 1) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| V::from_result(date_arg(&a[0]).map(|n| iso_week(n.floor()) as f64)))
        }
        "EDATE" | "EOMONTH" => {
            if wrong(args, 2, 2) {
                return Some(V::Err(ErrKind::Value));
            }
            let eo = name == "EOMONTH";
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let n = date_arg(&a[0])?;
                    let months = to_num(&a[1])?.trunc() as i64;
                    let (y, m, d) = dates::ymd(n);
                    let total = y * 12 + (m - 1) + months;
                    let (ny, nm) = (total.div_euclid(12), total.rem_euclid(12) + 1);
                    if !(1900..=9999).contains(&ny) {
                        return Err(ErrKind::Num);
                    }
                    let last = dates::days_in_month(ny, nm);
                    let nd = if eo { last } else { d.min(last) };
                    dates::serial(ny, nm, nd).ok_or(ErrKind::Num)
                })())
            })
        }
        "DAYS" => {
            if wrong(args, 2, 2) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| V::from_result((|| Ok(date_arg(&a[0])?.floor() - date_arg(&a[1])?.floor()))()))
        }
        "DAYS360" => {
            if wrong(args, 2, 3) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let s = date_arg(&a[0])?;
                    let e = date_arg(&a[1])?;
                    let eu = match opt(a, 2) {
                        Some(x) => super::to_bool(x)?,
                        None => false,
                    };
                    Ok(days360(s, e, eu, false) as f64)
                })())
            })
        }
        "DATEDIF" => {
            if wrong(args, 3, 3) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let s = date_arg(&a[0])?.floor();
                    let e = date_arg(&a[1])?.floor();
                    let unit = to_str(&a[2])?.to_ascii_uppercase();
                    datedif(s, e, &unit)
                })())
            })
        }
        "NETWORKDAYS" | "NETWORKDAYS.INTL" => {
            let intl = name.ends_with("INTL");
            let max = if intl { 4 } else { 3 };
            if wrong(args, 2, max) {
                return Some(V::Err(ErrKind::Value));
            }
            V::from_result((|| {
                let s = date_arg(&ctx.scalar(&args[0]))?.floor();
                let e = date_arg(&ctx.scalar(&args[1]))?.floor();
                let wk = if intl { weekend_arg(ctx, args.get(2))? } else { weekend_code(1)? };
                let hol = holidays(ctx, args.get(if intl { 3 } else { 2 }))?;
                Ok(networkdays(s, e, &wk, &hol))
            })())
        }
        "WORKDAY" | "WORKDAY.INTL" => {
            let intl = name.ends_with("INTL");
            let max = if intl { 4 } else { 3 };
            if wrong(args, 2, max) {
                return Some(V::Err(ErrKind::Value));
            }
            V::from_result((|| {
                let s = date_arg(&ctx.scalar(&args[0]))?.floor();
                let days = to_num(&ctx.scalar(&args[1]))?.trunc() as i64;
                let wk = if intl { weekend_arg(ctx, args.get(2))? } else { weekend_code(1)? };
                let hol = holidays(ctx, args.get(if intl { 3 } else { 2 }))?;
                workday(s, days, &wk, &hol)
            })())
        }
        "YEARFRAC" => {
            if wrong(args, 2, 3) {
                return Some(V::Err(ErrKind::Value));
            }
            ctx.lift_args(args, &|a| {
                V::from_result((|| {
                    let s = date_arg(&a[0])?.floor();
                    let e = date_arg(&a[1])?.floor();
                    let basis = match opt(a, 2) {
                        Some(x) => to_num(x)?.trunc() as i64,
                        None => 0,
                    };
                    yearfrac(s, e, basis)
                })())
            })
        }
        _ => return None,
    };
    Some(v)
}

fn date(y: &V, m: &V, d: &V) -> R<f64> {
    let mut y = to_num(y)?.trunc() as i64;
    let m = to_num(m)?.trunc() as i64;
    let d = to_num(d)?.trunc() as i64;
    if (0..1900).contains(&y) {
        y += 1900;
    }
    if !(0..10000).contains(&y) {
        return Err(ErrKind::Num);
    }
    let s = dates::serial(y, m, d).ok_or(ErrKind::Num)?;
    if s >= 2_958_466.0 {
        return Err(ErrKind::Num);
    }
    Ok(s)
}

fn iso_week(n: f64) -> i64 {
    let wd = (dates::weekday(n) + 5) % 7 + 1; // Monday = 1
    let thursday = n - wd as f64 + 4.0;
    let (y, _, _) = dates::ymd(thursday);
    let jan1 = dates::serial(y, 1, 1).unwrap_or(1.0);
    ((thursday - jan1) / 7.0).floor() as i64 + 1
}

fn is_last_of_feb(y: i64, m: i64, d: i64) -> bool {
    m == 2 && d == dates::days_in_month(y, 2)
}

/// 30/360 day count. `eu`: European method. `yearfrac`: the US variant YEARFRAC uses.
pub(crate) fn days360(s: f64, e: f64, eu: bool, yearfrac: bool) -> i64 {
    let (sy, sm, mut sd) = dates::ymd(s);
    let (ey, em, mut ed) = dates::ymd(e);
    if eu {
        sd = sd.min(30);
        ed = ed.min(30);
    } else {
        let s_feb = is_last_of_feb(sy, sm, sd);
        if yearfrac && s_feb && is_last_of_feb(ey, em, ed) {
            ed = 30;
        }
        if sd == 31 || s_feb {
            sd = 30;
        }
        if ed == 31 && sd >= 30 {
            ed = 30;
        }
    }
    (ey - sy) * 360 + (em - sm) * 30 + (ed - sd)
}

fn datedif(s: f64, e: f64, unit: &str) -> R<f64> {
    if s > e {
        return Err(ErrKind::Num);
    }
    let (sy, sm, sd) = dates::ymd(s);
    let (ey, em, ed) = dates::ymd(e);
    let mut months = (ey - sy) * 12 + (em - sm);
    if ed < sd {
        months -= 1;
    }
    Ok(match unit {
        "Y" => (months / 12) as f64,
        "M" => months as f64,
        "D" => e - s,
        "YM" => (months % 12) as f64,
        "MD" => {
            if ed >= sd {
                (ed - sd) as f64
            } else {
                let (py, pm) = if em == 1 { (ey - 1, 12) } else { (ey, em - 1) };
                let dim = dates::days_in_month(py, pm);
                (dim - sd).max(0) as f64 + ed as f64
            }
        }
        "YD" => {
            let mut start = dates::serial(ey, sm, sd).ok_or(ErrKind::Num)?;
            if start > e {
                start = dates::serial(ey - 1, sm, sd).ok_or(ErrKind::Num)?;
            }
            e - start
        }
        _ => return Err(ErrKind::Num),
    })
}

/// Weekend mask indexed Monday = 0 … Sunday = 6.
fn weekend_code(code: i64) -> R<[bool; 7]> {
    let mut w = [false; 7];
    match code {
        1..=7 => {
            w[((code + 4) % 7) as usize] = true;
            w[((code + 5) % 7) as usize] = true;
        }
        11..=17 => w[((code - 11 + 6) % 7) as usize] = true,
        _ => return Err(ErrKind::Num),
    }
    Ok(w)
}

fn weekend_arg(ctx: &Ctx, e: Option<&Expr>) -> R<[bool; 7]> {
    let Some(e) = e.filter(|e| !matches!(e, Expr::Missing)) else { return weekend_code(1) };
    match ctx.scalar(e) {
        V::Str(s) => {
            if s.len() != 7 || !s.chars().all(|c| c == '0' || c == '1') || s == "1111111" {
                return Err(ErrKind::Value);
            }
            let mut w = [false; 7];
            for (i, c) in s.chars().enumerate() {
                w[i] = c == '1';
            }
            Ok(w)
        }
        V::Err(e) => Err(e),
        v => weekend_code(to_num(&v)?.trunc() as i64),
    }
}

fn holidays(ctx: &Ctx, e: Option<&Expr>) -> R<Vec<f64>> {
    let Some(e) = e.filter(|e| !matches!(e, Expr::Missing)) else { return Ok(Vec::new()) };
    let v = ctx.eval(e);
    let mut out: Vec<f64> = ctx.numbers_of(&v, NumOpts::default())?.into_iter().map(f64::floor).collect();
    out.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    Ok(out)
}

fn is_workday(n: f64, wk: &[bool; 7], hol: &[f64]) -> bool {
    let idx = ((dates::weekday(n) + 5) % 7) as usize;
    !wk[idx] && hol.binary_search_by(|h| h.partial_cmp(&n).unwrap_or(std::cmp::Ordering::Equal)).is_err()
}

fn networkdays(s: f64, e: f64, wk: &[bool; 7], hol: &[f64]) -> f64 {
    let (lo, hi, sign) = if s <= e { (s, e, 1.0) } else { (e, s, -1.0) };
    let mut n = 0.0;
    let mut d = lo;
    while d <= hi {
        if is_workday(d, wk, hol) {
            n += 1.0;
        }
        d += 1.0;
    }
    n * sign
}

fn workday(s: f64, days: i64, wk: &[bool; 7], hol: &[f64]) -> R<f64> {
    if wk.iter().all(|x| *x) {
        return Err(ErrKind::Value);
    }
    let step = if days >= 0 { 1.0 } else { -1.0 };
    let mut left = days.abs();
    let mut d = s;
    while left > 0 {
        d += step;
        if !(1.0..2_958_466.0).contains(&d) {
            return Err(ErrKind::Num);
        }
        if is_workday(d, wk, hol) {
            left -= 1;
        }
    }
    Ok(d)
}

pub(crate) fn yearfrac(s: f64, e: f64, basis: i64) -> R<f64> {
    let (s, e) = if s <= e { (s, e) } else { (e, s) };
    let days = e - s;
    Ok(match basis {
        0 => days360(s, e, false, true) as f64 / 360.0,
        2 => days / 360.0,
        3 => days / 365.0,
        4 => days360(s, e, true, false) as f64 / 360.0,
        1 => {
            let (sy, sm, sd) = dates::ymd(s);
            let (ey, em, ed) = dates::ymd(e);
            if sy == ey {
                return Ok(days / if dates::is_leap(sy) { 366.0 } else { 365.0 });
            }
            // Within one year: 366 when a Feb 29 lies in the span.
            let within = ey == sy + 1 && (em < sm || (em == sm && ed <= sd));
            if within {
                let mut has_leap = false;
                for y in sy..=ey {
                    if dates::is_leap(y) {
                        if let Some(f) = dates::serial(y, 2, 29) {
                            if f >= s && f <= e {
                                has_leap = true;
                            }
                        }
                    }
                }
                return Ok(days / if has_leap { 366.0 } else { 365.0 });
            }
            let total: f64 = (sy..=ey).map(|y| if dates::is_leap(y) { 366.0 } else { 365.0 }).sum();
            let avg = total / (ey - sy + 1) as f64;
            days / avg
        }
        _ => return Err(ErrKind::Num),
    })
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn n(wb: &crate::workbook::Workbook, f: &str) -> f64 {
        match eval(wb, f) {
            Value::Num(x) => x,
            other => panic!("{f}: {other:?}"),
        }
    }

    fn near(wb: &crate::workbook::Workbook, f: &str, want: f64) {
        let got = n(wb, f);
        assert!((got - want).abs() < 1e-7, "{f}: {got} != {want}");
    }

    #[test]
    fn construction() {
        let wb = doc(&[("A1", "2026-12-18"), ("A2", "2024-02-29"), ("A3", "2020-01-15")]);
        assert_eq!(eval(&wb, "=DATE(2026,12,18)"), Value::Num(46374.0));
        assert_eq!(eval(&wb, "=DATE(2026,13,1)"), Value::Num(46388.0));
        assert_eq!(eval(&wb, "=DATE(2027,1,0)"), Value::Num(46387.0));
        assert_eq!(eval(&wb, "=DATE(126,12,18)"), Value::Num(46374.0));
        assert_eq!(eval(&wb, "=DATE(10000,1,1)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=DATE(1900,3,1)"), Value::Num(61.0));
        near(&wb, "=TIME(14,30,0)", 14.5 / 24.0);
        near(&wb, "=TIME(25,0,0)", 1.0 / 24.0);
        assert_eq!(eval(&wb, "=TIME(-1,0,0)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=DATEVALUE(\"2026-12-18\")"), Value::Num(46374.0));
        assert_eq!(eval(&wb, "=DATEVALUE(\"2026년 12월 18일\")"), Value::Num(46374.0));
        assert_eq!(eval(&wb, "=DATEVALUE(\"12/18/2026\")"), Value::Num(46374.0));
        assert_eq!(eval(&wb, "=DATEVALUE(\"hello\")"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=DATEVALUE(5)"), Value::Err(ErrKind::Value));
        near(&wb, "=TIMEVALUE(\"14:30\")", 14.5 / 24.0);
        near(&wb, "=TIMEVALUE(\"2:30 PM\")", 14.5 / 24.0);
        assert_eq!(eval(&wb, "=TIMEVALUE(\"x\")"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=NOW()-TODAY()<1"), Value::Bool(true));
        assert_eq!(eval(&wb, "=NOW()>=TODAY()"), Value::Bool(true));
        assert_eq!(eval(&wb, "=A1"), Value::Num(46374.0));
    }

    #[test]
    fn parts() {
        let wb = doc(&[("A1", "2026-12-18 14:30"), ("B1", "2026-01-05"), ("B2", "2026-02-10"), ("B3", "2026-03-15")]);
        assert_eq!(eval(&wb, "=YEAR(A1)"), Value::Num(2026.0));
        assert_eq!(eval(&wb, "=MONTH(A1)"), Value::Num(12.0));
        assert_eq!(eval(&wb, "=DAY(A1)"), Value::Num(18.0));
        assert_eq!(eval(&wb, "=HOUR(A1)"), Value::Num(14.0));
        assert_eq!(eval(&wb, "=MINUTE(A1)"), Value::Num(30.0));
        assert_eq!(eval(&wb, "=SECOND(TIME(1,2,3))"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=YEAR(\"2026-05-01\")"), Value::Num(2026.0));
        assert_eq!(eval(&wb, "=YEAR(-1)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=DAY(60)"), Value::Num(29.0));
        // Spills over a range.
        assert_eq!(eval(&wb, "=MONTH(B1:B3)"), Value::Num(1.0));
        let mut wb2 = doc(&[("B1", "2026-01-05"), ("B2", "2026-02-10"), ("B3", "2026-03-15"), ("C1", "=MONTH(B1:B3)")]);
        wb2.recalc_all();
        assert_eq!(wb2.doc.sheets[0].value(2, 2), &Value::Num(3.0));
    }

    #[test]
    fn weekdays_and_weeks() {
        let wb = doc(&[]);
        // 2026-12-18 is a Friday.
        assert_eq!(eval(&wb, "=WEEKDAY(DATE(2026,12,18))"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=WEEKDAY(DATE(2026,12,18),2)"), Value::Num(5.0));
        assert_eq!(eval(&wb, "=WEEKDAY(DATE(2026,12,18),3)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=WEEKDAY(DATE(2026,12,18),11)"), Value::Num(5.0));
        assert_eq!(eval(&wb, "=WEEKDAY(DATE(2026,12,18),15)"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=WEEKDAY(DATE(2026,12,18),16)"), Value::Num(7.0));
        assert_eq!(eval(&wb, "=WEEKDAY(DATE(2026,12,18),17)"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=WEEKDAY(DATE(2026,12,18),9)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=WEEKNUM(DATE(2026,12,18))"), Value::Num(51.0));
        assert_eq!(eval(&wb, "=WEEKNUM(DATE(2026,1,1))"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=WEEKNUM(DATE(2026,1,4))"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=WEEKNUM(DATE(2026,1,4),2)"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=WEEKNUM(DATE(2026,1,5),2)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=WEEKNUM(DATE(2027,1,1),21)"), Value::Num(53.0));
        assert_eq!(eval(&wb, "=ISOWEEKNUM(DATE(2026,12,18))"), Value::Num(51.0));
        assert_eq!(eval(&wb, "=ISOWEEKNUM(DATE(2021,1,3))"), Value::Num(53.0));
        assert_eq!(eval(&wb, "=ISOWEEKNUM(DATE(2024,12,30))"), Value::Num(1.0));
    }

    #[test]
    fn month_math() {
        let wb = doc(&[]);
        assert_eq!(eval(&wb, "=EDATE(DATE(2026,1,31),1)"), Value::Num(46081.0)); // 2026-02-28
        assert_eq!(eval(&wb, "=EDATE(DATE(2026,1,31),1)=DATE(2026,2,28)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=EDATE(DATE(2026,3,15),-3)=DATE(2025,12,15)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=EOMONTH(DATE(2024,1,10),1)=DATE(2024,2,29)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=EOMONTH(DATE(2026,12,18),0)=DATE(2026,12,31)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=EOMONTH(DATE(2026,12,18),-12)=DATE(2025,12,31)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=DAYS(DATE(2026,12,25),DATE(2026,12,18))"), Value::Num(7.0));
        assert_eq!(eval(&wb, "=DAYS(\"2026-01-01\",\"2025-01-01\")"), Value::Num(365.0));
        assert_eq!(eval(&wb, "=DAYS360(DATE(2026,1,30),DATE(2026,2,1))"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=DAYS360(DATE(2026,1,1),DATE(2026,12,31))"), Value::Num(360.0));
        assert_eq!(eval(&wb, "=DAYS360(DATE(2026,1,1),DATE(2026,12,31),TRUE)"), Value::Num(359.0));
        assert_eq!(eval(&wb, "=DAYS360(DATE(2026,2,28),DATE(2026,3,31))"), Value::Num(30.0));
    }

    #[test]
    fn datedif() {
        let wb = doc(&[]);
        let f = |u: &str| format!("=DATEDIF(DATE(2020,1,15),DATE(2026,12,18),\"{u}\")");
        assert_eq!(eval(&wb, &f("Y")), Value::Num(6.0));
        assert_eq!(eval(&wb, &f("M")), Value::Num(83.0));
        assert_eq!(eval(&wb, &f("D")), Value::Num(2529.0));
        assert_eq!(eval(&wb, &f("YM")), Value::Num(11.0));
        assert_eq!(eval(&wb, &f("MD")), Value::Num(3.0));
        assert_eq!(eval(&wb, &f("YD")), Value::Num(337.0));
        assert_eq!(eval(&wb, "=DATEDIF(DATE(2026,1,31),DATE(2026,3,1),\"MD\")"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=DATEDIF(DATE(2026,1,2),DATE(2026,1,1),\"D\")"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=DATEDIF(DATE(2026,1,2),DATE(2026,1,3),\"Q\")"), Value::Err(ErrKind::Num));
    }

    #[test]
    fn workdays() {
        let wb = doc(&[("H1", "2026-12-25"), ("H2", "2027-01-01")]);
        assert_eq!(eval(&wb, "=NETWORKDAYS(DATE(2026,12,1),DATE(2026,12,31))"), Value::Num(23.0));
        assert_eq!(eval(&wb, "=NETWORKDAYS(DATE(2026,12,1),DATE(2026,12,31),H1:H2)"), Value::Num(22.0));
        assert_eq!(eval(&wb, "=NETWORKDAYS(DATE(2026,12,31),DATE(2026,12,1))"), Value::Num(-23.0));
        assert_eq!(eval(&wb, "=NETWORKDAYS.INTL(DATE(2026,12,1),DATE(2026,12,31),11)"), Value::Num(27.0));
        assert_eq!(eval(&wb, "=NETWORKDAYS.INTL(DATE(2026,12,1),DATE(2026,12,31),\"0000011\")"), Value::Num(23.0));
        assert_eq!(eval(&wb, "=NETWORKDAYS.INTL(DATE(2026,12,1),DATE(2026,12,31),7)"), Value::Num(23.0));
        assert_eq!(eval(&wb, "=NETWORKDAYS.INTL(DATE(2026,12,1),DATE(2026,12,31),\"1111111\")"), Value::Err(ErrKind::Value));
        assert_eq!(eval(&wb, "=WORKDAY(DATE(2026,12,18),1)=DATE(2026,12,21)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=WORKDAY(DATE(2026,12,18),5,H1:H2)=DATE(2026,12,28)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=WORKDAY(DATE(2026,12,21),-1)=DATE(2026,12,18)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=WORKDAY.INTL(DATE(2026,12,18),1,7)=DATE(2026,12,20)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=WORKDAY.INTL(DATE(2026,12,18),2,\"0000001\")=DATE(2026,12,21)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=WORKDAY(DATE(2026,12,18),0)=DATE(2026,12,18)"), Value::Bool(true));
    }

    #[test]
    fn yearfrac() {
        let wb = doc(&[]);
        near(&wb, "=YEARFRAC(DATE(2012,1,1),DATE(2012,7,30))", 0.580555556);
        near(&wb, "=YEARFRAC(DATE(2012,1,1),DATE(2012,7,30),1)", 0.576502732);
        near(&wb, "=YEARFRAC(DATE(2012,1,1),DATE(2012,7,30),2)", 0.586111111);
        near(&wb, "=YEARFRAC(DATE(2012,1,1),DATE(2012,7,30),3)", 0.578082192);
        near(&wb, "=YEARFRAC(DATE(2012,1,1),DATE(2012,7,30),4)", 0.580555556);
        near(&wb, "=YEARFRAC(DATE(2012,7,30),DATE(2012,1,1))", 0.580555556);
        near(&wb, "=YEARFRAC(DATE(2020,1,1),DATE(2026,1,1),1)", 2192.0 / (2557.0 / 7.0));
        assert_eq!(eval(&wb, "=YEARFRAC(1,2,5)"), Value::Err(ErrKind::Num));
    }
}
