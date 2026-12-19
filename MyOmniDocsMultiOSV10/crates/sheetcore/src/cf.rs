//! Conditional formats: which rule applies to each cell now (style, colour scale, data bar, icon).

use crate::addr::Rect;
use crate::eval::{to_bool, to_num, Ctx, V};
use crate::dates;
use crate::formula::{self, adjust::offset_relative};
use crate::model::{Doc, Rule, Sheet, Styles};
use crate::numfmt;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// A data bar: where it begins and ends in the cell, 0 (left) to 1 (right).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bar {
    pub from: f64,
    pub to: f64,
    pub color: String,
    /// Plain colour instead of one that fades out.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub solid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border: Option<String>,
    /// Where the line between negative and positive numbers stands.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub axis: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub axis_color: Option<String>,
    /// Grows to the left (it fades the other way).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub left: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct CfOut {
    /// The styles of the rules that apply; an earlier one wins.
    pub styles: Vec<u32>,
    pub fill: Option<String>,
    pub bar: Option<Bar>,
    /// The icon set and the place in it.
    pub icon: Option<(String, u32)>,
    /// Only the bar or the icon shows, not the value.
    pub hide: bool,
}

/// Icon sets by name; the first character is the number of icons.
pub const ICON_SETS: [&str; 20] = [
    "3Arrows", "3ArrowsGray", "3Flags", "3TrafficLights1", "3TrafficLights2", "3Signs", "3Symbols", "3Symbols2", "4Arrows", "4ArrowsGray", "4RedToBlack", "4Rating", "4TrafficLights", "5Arrows",
    "5ArrowsGray", "5Rating", "5Quarters", "3Stars", "3Triangles", "5Boxes",
];

/// A threshold of a colour scale, data bar or icon set.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Point {
    /// min | max | num | percent | percentile | formula | auto
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub value: String,
    /// Icon sets: the value itself belongs to this icon (default), or only larger ones do.
    #[serde(default = "on", skip_serializing_if = "Clone::clone")]
    pub gte: bool,
}

fn on() -> bool {
    true
}

impl Point {
    pub fn new(kind: &str, value: &str) -> Point {
        Point { kind: kind.into(), value: value.into(), gte: true }
    }
}

/// The set an icon rule shows.
pub fn icon_set(rule: &Rule) -> &str {
    match rule.extra.get("iconSet").and_then(|v| v.as_str()).filter(|s| ICON_SETS.contains(s)) {
        Some(s) => s,
        None => match rule.extra.get("icons").and_then(|v| v.as_u64()) {
            Some(4) => "4TrafficLights",
            Some(5) => "5Arrows",
            _ => "3TrafficLights1",
        },
    }
}

/// What the thresholds of a kind are when a rule says nothing.
pub fn usual_points(rule: &Rule) -> Vec<Point> {
    match rule.kind.as_str() {
        "colorScale" if rule.colors.len() == 2 => vec![Point::new("min", ""), Point::new("max", "")],
        "colorScale" => vec![Point::new("min", ""), Point::new("percentile", "50"), Point::new("max", "")],
        "dataBar" => vec![Point::new("auto", ""), Point::new("auto", "")],
        "iconSet" => {
            let n = (icon_set(rule).as_bytes()[0] - b'0') as u32;
            (0..n).map(|i| Point::new("percent", &((i * 100 + n / 2) / n).to_string())).collect()
        }
        _ => Vec::new(),
    }
}

pub fn points(rule: &Rule) -> Vec<Point> {
    let usual = usual_points(rule);
    match rule.extra.get("points").map(|p| serde_json::from_value::<Vec<Point>>(p.clone())) {
        Some(Ok(p)) if p.len() == usual.len() => p,
        _ => usual,
    }
}

/// Keeps thresholds a file gives, unless they are the usual ones.
pub fn set_points(rule: &mut Rule, list: Vec<Point>) {
    if list.len() == usual_points(rule).len() && list != usual_points(rule) {
        rule.extra.insert("points".into(), serde_json::json!(list));
    }
}

pub fn flag(rule: &Rule, key: &str) -> bool {
    rule.extra.get(key).and_then(|v| v.as_bool()) == Some(true)
}

pub fn word<'a>(rule: &'a Rule, key: &str) -> Option<&'a str> {
    rule.extra.get(key).and_then(|v| v.as_str())
}

fn rgb(hex: &str) -> (f64, f64, f64) {
    let h = hex.trim_start_matches('#');
    let p = |i: usize| u8::from_str_radix(h.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0) as f64;
    (p(0), p(2), p(4))
}

fn mix(a: &str, b: &str, t: f64) -> String {
    let (x, y) = (rgb(a), rgb(b));
    let t = t.clamp(0.0, 1.0);
    let c = |p: f64, q: f64| (p + (q - p) * t).round() as u8;
    format!("#{:02x}{:02x}{:02x}", c(x.0, y.0), c(x.1, y.1), c(x.2, y.2))
}

fn clip(sheet: &Sheet, r: Rect) -> Rect {
    let (rows, cols) = sheet.extent();
    Rect { r1: r.r1, c1: r.c1, r2: r.r2.min(rows.max(r.r1 + 1) - 1).max(r.r1), c2: r.c2.min(cols.max(r.c1 + 1) - 1).max(r.c1) }
}

/// A rule value ("10", "abc", "=A1"), read once for all cells of the rule.
enum Arg {
    None,
    Fixed(V),
    Formula(Box<formula::Expr>),
}

struct Cx<'a> {
    doc: &'a Doc,
    styles: &'a Styles,
    si: usize,
    now: f64,
    /// Formulas are written for this cell.
    home: (u32, u32),
}

impl Cx<'_> {
    fn arg(&self, text: Option<&String>) -> Arg {
        let Some(t) = text else { return Arg::None };
        match t.strip_prefix('=') {
            Some(body) => formula::parse(body).map_or_else(|_| Arg::Fixed(V::Str(t.clone())), |e| Arg::Formula(Box::new(e))),
            None => Arg::Fixed(numfmt::parse_number_text(t, 2000).map_or_else(|| V::Str(t.clone()), |(n, _)| V::Num(n))),
        }
    }

    /// Its value for a cell; formulas are relative to the first cell of the rule.
    fn value(&self, a: &Arg, r: u32, c: u32) -> V {
        match a {
            Arg::None => V::Empty,
            Arg::Fixed(v) => v.clone(),
            Arg::Formula(e) => {
                let mut e = (**e).clone();
                offset_relative(&mut e, r as i64 - self.home.0 as i64, c as i64 - self.home.1 as i64);
                Ctx::new(self.doc, self.styles, self.si, r, c, self.now, 1).scalar(&e)
            }
        }
    }

    /// Where a threshold lies; None when it cannot be found.
    fn point(&self, p: &Point, sorted: &[f64]) -> Option<f64> {
        let (min, max) = (*sorted.first()?, *sorted.last()?);
        let given = || match self.value(&self.arg(Some(&p.value)), self.home.0, self.home.1) {
            V::Empty => Some(0.0),
            v => to_num(&v).ok(),
        };
        match p.kind.as_str() {
            "min" => Some(min),
            "max" => Some(max),
            "percent" => Some(min + (max - min) * given()?.clamp(0.0, 100.0) / 100.0),
            "percentile" => Some(crate::eval::stats_percentile(sorted, given()?.clamp(0.0, 100.0) / 100.0)),
            _ => given(),
        }
    }
}

/// The first and last day of a period a date rule or filter names ("thisMonth", "lastWeek", …).
pub fn period(name: &str, now: f64) -> Option<(f64, f64)> {
    let today = now.floor();
    let (y, m, _) = dates::ymd(today);
    // Weeks begin on Sunday.
    let sunday = today - (today - 1.0).rem_euclid(7.0);
    let month = |k: i64| -> Option<(f64, f64)> { Some((dates::serial(y, m + k, 1)?, dates::serial(y, m + k + 1, 1)? - 1.0)) };
    let quarter = |k: i64| -> Option<(f64, f64)> {
        let q = (m - 1) / 3 * 3 + 1;
        Some((dates::serial(y, q + 3 * k, 1)?, dates::serial(y, q + 3 * (k + 1), 1)? - 1.0))
    };
    let year = |k: i64| -> Option<(f64, f64)> { Some((dates::serial(y + k, 1, 1)?, dates::serial(y + k, 12, 31)?)) };
    match name {
        "today" => Some((today, today)),
        "yesterday" => Some((today - 1.0, today - 1.0)),
        "tomorrow" => Some((today + 1.0, today + 1.0)),
        "last7Days" => Some((today - 6.0, today)),
        "thisWeek" => Some((sunday, sunday + 6.0)),
        "lastWeek" => Some((sunday - 7.0, sunday - 1.0)),
        "nextWeek" => Some((sunday + 7.0, sunday + 13.0)),
        "thisMonth" => month(0),
        "lastMonth" => month(-1),
        "nextMonth" => month(1),
        "thisQuarter" => quarter(0),
        "lastQuarter" => quarter(-1),
        "nextQuarter" => quarter(1),
        "thisYear" => year(0),
        "lastYear" => year(-1),
        "nextYear" => year(1),
        "yearToDate" => Some((dates::serial(y, 1, 1)?, today)),
        _ => None,
    }
}

fn cell_is(op: &str, v: &V, a: &V, b: &V) -> bool {
    use std::cmp::Ordering::*;
    if v.is_empty() && !matches!(op, "equal" | "notEqual") {
        return false;
    }
    let ord = |x: &V| crate::eval::compare(v, x);
    match op {
        "between" => {
            let (lo, hi) = if crate::eval::compare(a, b) == Greater { (b, a) } else { (a, b) };
            ord(lo) != Less && ord(hi) != Greater
        }
        "notBetween" => {
            let (lo, hi) = if crate::eval::compare(a, b) == Greater { (b, a) } else { (a, b) };
            ord(lo) == Less || ord(hi) == Greater
        }
        "equal" => crate::eval::equal(v, a) || (v.is_empty() && matches!(a, V::Num(n) if *n == 0.0)),
        "notEqual" => !crate::eval::equal(v, a),
        "greater" | "greaterThan" => ord(a) == Greater,
        "less" | "lessThan" => ord(a) == Less,
        "greaterOrEqual" | "greaterThanOrEqual" => ord(a) != Less,
        "lessOrEqual" | "lessThanOrEqual" => ord(a) != Greater,
        _ => false,
    }
}

/// What a text rule's formula looks for: SEARCH(text, …), or … = text.
pub fn searched(formula: &str) -> Option<String> {
    use crate::formula::{BinOp, Expr};
    fn look(e: &Expr) -> Option<&Expr> {
        match e {
            Expr::Func(n, a) if n == "SEARCH" => a.first(),
            Expr::Func(_, a) => a.iter().find_map(look),
            Expr::Paren(x) => look(x),
            Expr::Bin(BinOp::Eq, l, r) => match &**l {
                Expr::Func(n, _) if n == "LEFT" || n == "RIGHT" => Some(r),
                _ => look(l).or_else(|| look(r)),
            },
            _ => None,
        }
    }
    let e = formula::parse(formula.trim_start_matches('=')).ok()?;
    let t = formula::print(look(&e)?);
    Some(match t.strip_prefix('"').and_then(|t| t.strip_suffix('"')) {
        Some(t) => t.replace("\"\"", "\""),
        None if t.parse::<f64>().is_ok() => t,
        None => format!("={t}"),
    })
}

/// A formula that says the same as a rule, for the first cell of its range.
pub fn formula_of(rule: &Rule) -> Option<String> {
    let first = crate::addr::cell_name(rule.range.r1, rule.range.c1);
    let abs = |r: &Rect| format!("${}${}:${}${}", crate::addr::col_name(r.c1), r.r1 + 1, crate::addr::col_name(r.c2), r.r2 + 1);
    let areas: Vec<String> = rule.areas().map(|r| abs(&r)).collect();
    let area = if areas.len() > 1 { format!("({})", areas.join(",")) } else { areas[0].clone() };
    let v0 = rule.values.first().cloned().unwrap_or_default();
    let t = v0.strip_prefix('=').map(str::to_string).unwrap_or_else(|| format!("\"{}\"", v0.replace('"', "\"\"")));
    let count = || areas.iter().map(|a| format!("COUNTIF({a},{first})")).collect::<Vec<_>>().join("+");
    let avg = |sign: &str| {
        let eq = if flag(rule, "equal") { "=" } else { "" };
        let k = rule.extra.get("stdDev").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let dev = if k > 0.0 { format!("{}{k}*STDEV({area})", if sign == ">" { "+" } else { "-" }) } else { String::new() };
        format!("{first}{sign}{eq}AVERAGE({area}){dev}")
    };
    let nth = || {
        let rank = rule.rank.unwrap_or(10.0).max(1.0);
        if rule.percent == Some(true) { format!("MAX(1,ROUNDDOWN(COUNT({area})*{rank}/100,0))") } else { format!("{rank}") }
    };
    Some(match rule.kind.as_str() {
        "expression" => v0.trim().strip_prefix('=').unwrap_or(v0.trim()).to_string(),
        "textContains" => match rule.op.as_deref() {
            Some("notContains") => format!("ISERROR(SEARCH({t},{first}))"),
            Some("beginsWith") => format!("LEFT({first},LEN({t}))={t}"),
            Some("endsWith") => format!("RIGHT({first},LEN({t}))={t}"),
            _ => format!("NOT(ISERROR(SEARCH({t},{first})))"),
        },
        "blank" => format!("LEN(TRIM({first}))=0"),
        "notBlank" => format!("LEN(TRIM({first}))>0"),
        "error" => format!("ISERROR({first})"),
        "notError" => format!("NOT(ISERROR({first}))"),
        "duplicate" => format!("{}>1", count()),
        "unique" => format!("{}=1", count()),
        "aboveAverage" => avg(">"),
        "belowAverage" => avg("<"),
        "top" => format!("{first}>=LARGE({area},{})", nth()),
        "bottom" => format!("{first}<=SMALL({area},{})", nth()),
        "date" => {
            let day = format!("ROUNDDOWN({first},0)");
            let same = |f: &str, by: &str| format!("{f}({first})={f}({by})");
            let month = |by: &str| format!("AND({},{})", same("MONTH", by), same("YEAR", by));
            match rule.op.as_deref().unwrap_or("today") {
                "today" => format!("{day}=TODAY()"),
                "yesterday" => format!("{day}=TODAY()-1"),
                "tomorrow" => format!("{day}=TODAY()+1"),
                "last7Days" => format!("AND(TODAY()-{day}<=6,{day}<=TODAY())"),
                "thisWeek" => format!("AND(TODAY()-{day}<=WEEKDAY(TODAY())-1,{day}-TODAY()<=7-WEEKDAY(TODAY()))"),
                "lastWeek" => format!("AND(TODAY()-{day}>=WEEKDAY(TODAY()),TODAY()-{day}<WEEKDAY(TODAY())+7)"),
                "nextWeek" => format!("AND({day}-TODAY()>7-WEEKDAY(TODAY()),{day}-TODAY()<15-WEEKDAY(TODAY()))"),
                "thisMonth" => month("TODAY()"),
                "lastMonth" => month("EDATE(TODAY(),-1)"),
                "nextMonth" => month("EDATE(TODAY(),1)"),
                "thisYear" => format!("YEAR({first})=YEAR(TODAY())"),
                "lastYear" => format!("YEAR({first})=YEAR(TODAY())-1"),
                "nextYear" => format!("YEAR({first})=YEAR(TODAY())+1"),
                _ => return None,
            }
        }
        _ => return None,
    })
    .filter(|f| !f.is_empty())
}

/// How a bar lies between 0 and 1 for a value.
fn bar_of(rule: &Rule, x: f64, lo: f64, hi: f64) -> Bar {
    let span = hi - lo;
    let place = |v: f64| if span > 0.0 { ((v - lo) / span).clamp(0.0, 1.0) } else { 1.0 };
    let color = rule.colors.first().cloned().unwrap_or_else(|| "#638ec6".into());
    let axis = match word(rule, "axis") {
        Some("none") => None,
        _ if lo >= 0.0 => None,
        Some("middle") => Some(0.5),
        _ => Some(place(0.0)),
    };
    let negative = x < 0.0 && axis.is_some();
    let (mut from, mut to) = match axis {
        None => (0.0, place(x)),
        // Both sides of a line in the middle are equally long.
        Some(a) if word(rule, "axis") == Some("middle") => {
            let far = lo.abs().max(hi.abs());
            let w = if far > 0.0 { (x.abs() / far).min(1.0) * 0.5 } else { 0.0 };
            if negative { (a - w, a) } else { (a, a + w) }
        }
        Some(a) => if negative { (place(x), a) } else { (a, place(x).max(a)) },
    };
    let mut axis = axis;
    let mut left = negative;
    if word(rule, "dir") == Some("rtl") {
        (from, to) = (1.0 - to, 1.0 - from);
        axis = axis.map(|a| 1.0 - a);
        left = !left;
    }
    let r3 = |v: f64| (v * 1000.0).round() / 1000.0;
    let own = |key: &str| word(rule, key).map(String::from);
    let border = own("border");
    Bar {
        from: r3(from),
        to: r3(to),
        color: if negative { own("negColor").unwrap_or_else(|| "#ff0000".into()) } else { color },
        solid: flag(rule, "solid"),
        border: if negative { border.map(|b| own("negBorder").unwrap_or(b)) } else { border },
        axis: axis.map(r3),
        axis_color: axis.and_then(|_| own("axisColor")),
        left,
    }
}

/// Computes the conditional-format results of one sheet.
pub fn compute(doc: &Doc, styles: &Styles, si: usize, now: f64) -> HashMap<(u32, u32), CfOut> {
    let mut out: HashMap<(u32, u32), CfOut> = HashMap::new();
    let Some(sheet) = doc.sheets.get(si) else { return out };
    // Cells a rule that says so keeps from the rules after it.
    let mut closed: HashSet<(u32, u32)> = HashSet::new();
    for rule in &sheet.conditional {
        let areas: Vec<Rect> = rule.areas().map(|r| clip(sheet, r)).collect();
        if areas.iter().map(|r| r.area() as u64).sum::<u64>() > 2_000_000 {
            continue;
        }
        let cx = Cx { doc, styles, si, now, home: (rule.range.r1, rule.range.c1) };
        let style = rule.style.as_ref().and_then(|s| styles.find(s));
        let cells: Vec<(u32, u32, V)> = areas
            .iter()
            .flat_map(|a| (a.r1..=a.r2).flat_map(move |r| (a.c1..=a.c2).map(move |c| (r, c))))
            .map(|(r, c)| (r, c, V::from_value(sheet.value(r, c))))
            .collect();
        let mut sorted: Vec<f64> = cells.iter().filter_map(|(_, _, v)| if let V::Num(n) = v { Some(*n) } else { None }).collect();
        sorted.sort_by(f64::total_cmp);
        let nums = || cells.iter().filter_map(|(r, c, v)| if let V::Num(n) = v { Some((*r, *c, *n)) } else { None });
        let mut hits: Vec<(u32, u32)> = Vec::new();
        let mut when = |on: bool, r: u32, c: u32| {
            if on {
                hits.push((r, c));
            }
        };
        match rule.kind.as_str() {
            "colorScale" | "dataBar" | "iconSet" if sorted.is_empty() => continue,
            "colorScale" => {
                let colors = if rule.colors.len() >= 2 { rule.colors.clone() } else { vec!["#f8696b".into(), "#ffeb84".into(), "#63be7b".into()] };
                let Some(at) = points(rule).iter().map(|p| cx.point(p, &sorted)).collect::<Option<Vec<f64>>>() else { continue };
                for (r, c, x) in nums().filter(|(r, c, _)| !closed.contains(&(*r, *c))) {
                    let k = (1..at.len() - 1).find(|k| x <= at[*k]).unwrap_or(at.len() - 1);
                    let (a, b) = (at[k - 1], at[k]);
                    let t = if b > a { (x - a) / (b - a) } else if x >= b { 1.0 } else { 0.0 };
                    let e = out.entry((r, c)).or_default();
                    let taken = e.styles.iter().any(|s| styles.get(*s).fill.is_some());
                    if e.fill.is_none() && !taken {
                        e.fill = Some(mix(&colors[k - 1], &colors[k], t));
                    }
                }
            }
            "dataBar" => {
                let p = points(rule);
                let end = |p: &Point, low: bool| match p.kind.as_str() {
                    "auto" if low => Some(sorted[0].min(0.0)),
                    "auto" => Some(sorted[sorted.len() - 1].max(0.0)),
                    _ => cx.point(p, &sorted),
                };
                let (Some(lo), Some(hi)) = (end(&p[0], true), end(&p[1], false)) else { continue };
                for (r, c, x) in nums().filter(|(r, c, _)| !closed.contains(&(*r, *c))) {
                    let e = out.entry((r, c)).or_default();
                    if e.bar.is_none() {
                        e.bar = Some(bar_of(rule, x, lo, hi));
                        e.hide |= flag(rule, "only");
                    }
                }
            }
            "iconSet" => {
                let p = points(rule);
                let Some(at) = p.iter().map(|p| cx.point(p, &sorted)).collect::<Option<Vec<f64>>>() else { continue };
                let set = icon_set(rule);
                let own: Vec<(String, u32)> = rule.extra.get("own").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
                for (r, c, x) in nums().filter(|(r, c, _)| !closed.contains(&(*r, *c))) {
                    let k = (1..at.len()).rev().find(|k| if p[*k].gte { x >= at[*k] } else { x > at[*k] }).unwrap_or(0);
                    let k = if flag(rule, "reverse") { at.len() - 1 - k } else { k };
                    let e = out.entry((r, c)).or_default();
                    if e.icon.is_none() {
                        e.icon = Some(own.get(k).cloned().unwrap_or_else(|| (set.to_string(), k as u32)));
                        e.hide |= flag(rule, "only");
                    }
                }
            }
            "top" | "bottom" => {
                if sorted.is_empty() {
                    continue;
                }
                let rank = rule.rank.unwrap_or(10.0).max(1.0);
                let k = if rule.percent == Some(true) { ((sorted.len() as f64) * rank / 100.0).floor().max(1.0) as usize } else { rank as usize };
                let k = k.min(sorted.len());
                let top = rule.kind == "top";
                let threshold = if top { sorted[sorted.len() - k] } else { sorted[k - 1] };
                for (r, c, x) in nums() {
                    when(if top { x >= threshold } else { x <= threshold }, r, c);
                }
            }
            "aboveAverage" | "belowAverage" => {
                if sorted.is_empty() {
                    continue;
                }
                let n = sorted.len() as f64;
                let avg = sorted.iter().sum::<f64>() / n;
                let above = rule.kind == "aboveAverage";
                let k = rule.extra.get("stdDev").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let dev = if k > 0.0 && n > 1.0 { (sorted.iter().map(|x| (x - avg).powi(2)).sum::<f64>() / (n - 1.0)).sqrt() * k } else { 0.0 };
                let line = if above { avg + dev } else { avg - dev };
                let same = flag(rule, "equal");
                for (r, c, x) in nums() {
                    when(if above { x > line } else { x < line } || same && x == line, r, c);
                }
            }
            "duplicate" | "unique" => {
                let key = |v: &V| -> Option<String> {
                    match v {
                        V::Empty => None,
                        V::Str(s) => Some(format!("s{}", s.to_lowercase())),
                        other => Some(format!("{:?}", other)),
                    }
                };
                let mut counts: HashMap<String, usize> = HashMap::new();
                for (_, _, v) in &cells {
                    if let Some(k) = key(v) {
                        *counts.entry(k).or_default() += 1;
                    }
                }
                let dup = rule.kind == "duplicate";
                for (r, c, v) in &cells {
                    when(key(v).is_some_and(|k| (counts[&k] > 1) == dup), *r, *c);
                }
            }
            "textContains" => {
                let arg = match rule.values.first() {
                    Some(t) if t.starts_with('=') => cx.arg(Some(t)),
                    t => Arg::Fixed(V::Str(t.cloned().unwrap_or_default())),
                };
                let op = rule.op.as_deref().unwrap_or("contains");
                for (r, c, _) in &cells {
                    let needle = crate::eval::to_str(&cx.value(&arg, *r, *c)).unwrap_or_default().to_lowercase();
                    let d = sheet.get(*r, *c).map(|x| numfmt::format(&x.value, styles.num_fmt(x.style)).text.to_lowercase()).unwrap_or_default();
                    let on = match op {
                        "notContains" => !d.contains(&needle),
                        "beginsWith" => !needle.is_empty() && d.starts_with(&needle),
                        "endsWith" => !needle.is_empty() && d.ends_with(&needle),
                        _ => !needle.is_empty() && d.contains(&needle),
                    };
                    when(on, *r, *c);
                }
            }
            "date" => {
                let Some((from, to)) = period(rule.op.as_deref().unwrap_or("today"), now) else { continue };
                for (r, c, x) in nums() {
                    when(x.floor() >= from && x.floor() <= to, r, c);
                }
            }
            "blank" | "notBlank" => {
                for (r, c, v) in &cells {
                    let blank = matches!(v, V::Empty) || matches!(v, V::Str(s) if s.trim().is_empty());
                    when(blank == (rule.kind == "blank"), *r, *c);
                }
            }
            "error" | "notError" => {
                for (r, c, v) in &cells {
                    when(matches!(v, V::Err(_)) == (rule.kind == "error"), *r, *c);
                }
            }
            "expression" => {
                let a = cx.arg(rule.values.first());
                for (r, c, _) in &cells {
                    when(matches!(to_bool(&cx.value(&a, *r, *c)), Ok(true)), *r, *c);
                }
            }
            "cellIs" | "" => {
                let op = rule.op.as_deref().unwrap_or("equal");
                let (a, b) = (cx.arg(rule.values.first()), cx.arg(rule.values.get(1)));
                for (r, c, v) in &cells {
                    if matches!(v, V::Err(_)) {
                        continue;
                    }
                    when(cell_is(op, v, &cx.value(&a, *r, *c), &cx.value(&b, *r, *c)), *r, *c);
                }
            }
            _ => {}
        }
        for k in hits {
            if closed.contains(&k) {
                continue;
            }
            let e = out.entry(k).or_default();
            if let Some(s) = style.filter(|s| !e.styles.contains(s)) {
                e.styles.push(s);
            }
            if flag(rule, "stopIfTrue") {
                closed.insert(k);
            }
        }
    }
    out.retain(|_, v| *v != CfOut::default());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Workbook;
    use serde_json::{json, Value as Json};

    fn book(vals: &[&str], rules: &[Json]) -> Workbook {
        let mut wb = Workbook::new("en");
        let mut ops: Vec<Json> = vals.iter().enumerate().map(|(r, v)| json!({"op":"set","sheet":0,"r":r,"c":0,"input":v})).collect();
        ops.extend(rules.iter().map(|r| json!({"op":"conditional","sheet":0,"index":null,"rule":r})));
        crate::ops::apply(&mut wb, &ops).unwrap();
        wb
    }

    fn out(wb: &Workbook) -> HashMap<(u32, u32), CfOut> {
        compute(&wb.doc, &wb.styles, 0, 46086.0) // 2026-03-05, a Thursday
    }

    fn rows(wb: &Workbook) -> Vec<u32> {
        let mut v: Vec<u32> = out(wb).keys().map(|k| k.0).collect();
        v.sort_unstable();
        v
    }

    fn rule(kind: &str, more: Json) -> Json {
        let mut r = json!({"range":{"r1":0,"c1":0,"r2":9,"c2":0},"type":kind,"style":{"bold":true}});
        for (k, v) in more.as_object().unwrap() {
            r[k] = v.clone();
        }
        r
    }

    #[test]
    fn rules_combine_until_one_stops() {
        let more = |stop: bool| [rule("cellIs", json!({"op":"greater","values":["1"],"style":{"bold":true},"stopIfTrue":stop})), rule("cellIs", json!({"op":"greater","values":["2"],"style":{"fill":"#ff0000"}}))];
        let n = |stop| out(&book(&["1", "2", "3"], &more(stop)))[&(2, 0)].styles.len();
        assert_eq!((n(false), n(true)), (2, 1));
    }

    #[test]
    fn periods() {
        let d = |y, m, d| dates::serial(y, m, d).unwrap();
        let now = d(2026, 3, 5) + 0.6;
        assert_eq!(now.floor(), 46086.0);
        assert_eq!(period("thisWeek", now), Some((d(2026, 3, 1), d(2026, 3, 7))));
        assert_eq!(period("thisWeek", d(2026, 3, 1)), Some((d(2026, 3, 1), d(2026, 3, 7))));
        assert_eq!(period("lastMonth", now), Some((d(2026, 2, 1), d(2026, 2, 28))));
        assert_eq!(period("nextQuarter", now), Some((d(2026, 4, 1), d(2026, 6, 30))));
        assert_eq!(period("last7Days", now), Some((d(2026, 2, 27), d(2026, 3, 5))));
        let wb = book(&["2026-03-05", "2026-02-10", "2025-03-05", "text"], &[rule("date", json!({"op":"lastMonth"}))]);
        assert_eq!(rows(&wb), [1]);
    }

    #[test]
    fn averages_and_deviations() {
        // Mean 3, sample deviation 1.5811.
        let v = ["1", "2", "3", "4", "5"];
        assert_eq!(rows(&book(&v, &[rule("aboveAverage", json!({}))])), [3, 4]);
        assert_eq!(rows(&book(&v, &[rule("aboveAverage", json!({"equal":true}))])), [2, 3, 4]);
        assert_eq!(rows(&book(&v, &[rule("belowAverage", json!({"stdDev":1}))])), [0]);
    }

    #[test]
    fn texts_errors_and_blanks() {
        let v = ["apple", "Grape", "=1/0", "pear"];
        assert_eq!(rows(&book(&v, &[rule("textContains", json!({"values":["ap"]}))])), [0, 1]);
        assert_eq!(rows(&book(&v, &[rule("textContains", json!({"op":"beginsWith","values":["ap"]}))])), [0]);
        assert_eq!(rows(&book(&v, &[rule("textContains", json!({"op":"endsWith","values":["e"]}))])), [0, 1]);
        assert_eq!(rows(&book(&v, &[rule("error", json!({}))])), [2]);
        assert_eq!(rows(&book(&v, &[rule("textContains", json!({"values":["=RIGHT($A$4,2)"]}))])), [3]);
    }

    #[test]
    fn scales_bars_and_icons_follow_their_thresholds() {
        let v = ["0", "25", "50", "100"];
        let wb = book(&v, &[rule("colorScale", json!({"colors":["#000000","#ffffff"],"points":[{"type":"num","value":"25"},{"type":"num","value":"=A3"}]}))]);
        let o = out(&wb);
        assert_eq!((o[&(0, 0)].fill.as_deref(), o[&(1, 0)].fill.as_deref(), o[&(2, 0)].fill.as_deref()), (Some("#000000"), Some("#000000"), Some("#ffffff")));
        let wb = book(&v, &[rule("iconSet", json!({"iconSet":"3Arrows","points":[{"type":"percent","value":"0"},{"type":"num","value":"25","gte":false},{"type":"num","value":"100"}]}))]);
        let o = out(&wb);
        assert_eq!((0..4).map(|r| o[&(r, 0)].icon.clone().unwrap().1).collect::<Vec<_>>(), [0, 0, 1, 2]);
        let wb = book(&v, &[rule("iconSet", json!({"iconSet":"5Arrows","reverse":true,"only":true}))]);
        let o = out(&wb);
        assert_eq!((0..4).map(|r| o[&(r, 0)].icon.clone().unwrap().1).collect::<Vec<_>>(), [4, 3, 2, 0]);
        assert!(o[&(0, 0)].hide);
        let o = out(&book(&["-5", "0", "15"], &[rule("dataBar", json!({}))]));
        let b = |r| o[&(r, 0)].bar.clone().unwrap();
        assert_eq!((b(0).from, b(0).to, b(0).axis, b(0).left), (0.0, 0.25, Some(0.25), true));
        assert_eq!((b(2).from, b(2).to, b(2).color.as_str(), b(0).color.as_str()), (0.25, 1.0, "#638ec6", "#ff0000"));
        assert_eq!((b(1).from, b(1).to), (0.25, 0.25));
    }

    #[test]
    fn several_areas_are_one_rule() {
        let wb = book(&["1", "9", "", "", "20"], &[json!({"range":{"r1":0,"c1":0,"r2":1,"c2":0},"also":[{"r1":4,"c1":0,"r2":4,"c2":0}],"type":"top","rank":1,"style":{"bold":true}})]);
        assert_eq!(rows(&wb), [4]);
    }
}
