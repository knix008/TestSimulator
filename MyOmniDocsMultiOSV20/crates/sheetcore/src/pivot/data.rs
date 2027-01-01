//! The records of a pivot table: the source range, and the fields made by grouping its columns.

use super::{item_cmp, item_text, source, Source};
use crate::dates;
use crate::model::{Doc, Pivot, PivotGroup};
use crate::value::{num_text, round15, Value};
use std::collections::HashMap;

pub const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

pub fn iso(serial: f64) -> String {
    let (y, m, d) = dates::ymd(serial);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Where the groups of numbers or dates start and end, and how wide they are.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Limits {
    pub start: f64,
    pub end: f64,
    pub step: f64,
    /// Whole numbers only: groups read 0-9, 10-19; otherwise 0-0.5, 0.5-1.
    pub whole: bool,
    pub auto_start: bool,
    pub auto_end: bool,
}

pub fn limits<'a>(g: &PivotGroup, vals: impl Iterator<Item = &'a Value>) -> Limits {
    let (mut lo, mut hi, mut whole) = (f64::INFINITY, f64::NEG_INFINITY, true);
    for v in vals {
        if let Value::Num(n) = v {
            lo = lo.min(*n);
            hi = hi.max(*n);
            whole &= n.fract() == 0.0;
        }
    }
    if lo > hi {
        (lo, hi) = (0.0, 0.0);
    }
    if g.by != "number" {
        lo = lo.floor();
        hi = hi.floor();
    }
    let start = g.start.unwrap_or(lo);
    let end = g.end.unwrap_or(hi).max(start);
    let step = g.step.filter(|s| *s > 0.0).unwrap_or_else(|| if g.by == "number" { 10f64.powf((end - start).max(1.0).log10().floor()) } else { 1.0 });
    Limits { start, end, step, whole: whole && start.fract() == 0.0 && step.fract() == 0.0, auto_start: g.start.is_none(), auto_end: g.end.is_none() }
}

impl Limits {
    /// How many number groups there are.
    pub fn count(&self) -> usize {
        let span = round15((self.end - self.start) / self.step);
        (if self.whole { span.floor() + 1.0 } else { span.ceil() }).clamp(1.0, 100_000.0) as usize
    }
    /// The label of number group `i`.
    pub fn label(&self, i: usize) -> String {
        let a = round15(self.start + i as f64 * self.step);
        if self.whole && self.step == 1.0 {
            return num_text(a);
        }
        let b = if self.whole { a + self.step - 1.0 } else { round15(a + self.step) };
        format!("{}-{}", num_text(a), num_text(b))
    }
    fn edge(&self, by: &str, v: f64) -> String {
        if by == "number" {
            num_text(v)
        } else {
            iso(v)
        }
    }
    pub fn below(&self, by: &str) -> String {
        format!("<{}", self.edge(by, self.start))
    }
    pub fn above(&self, by: &str) -> String {
        format!(">{}", self.edge(by, self.end))
    }
}

/// The group a number or date falls into, with its place among the groups.
fn group_of(by: &str, l: &Limits, n: f64) -> (String, f64) {
    let seconds = round15((n - n.floor()) * 86_400.0).round();
    let day = if by == "number" { n } else { n.floor() };
    if day < l.start {
        return (l.below(by), f64::NEG_INFINITY);
    }
    if day > l.end {
        return (l.above(by), f64::INFINITY);
    }
    let (y, m, d) = if by == "number" { (0, 1, 1) } else { dates::ymd(day) };
    match by {
        "number" => {
            let i = (round15((n - l.start) / l.step).floor() as usize).min(l.count() - 1);
            (l.label(i), i as f64)
        }
        "seconds" => (format!(":{:02}", seconds as i64 % 60), (seconds as i64 % 60) as f64),
        "minutes" => (format!(":{:02}", seconds as i64 / 60 % 60), (seconds as i64 / 60 % 60) as f64),
        "hours" => (format!("{:02}", seconds as i64 / 3600 % 24), (seconds as i64 / 3600 % 24) as f64),
        "days" if l.step > 1.0 => {
            let i = ((day - l.start) / l.step).floor();
            let a = l.start + i * l.step;
            (format!("{} - {}", iso(a), iso(a + l.step - 1.0)), i)
        }
        "days" => (format!("{d}-{}", MONTHS[(m - 1) as usize]), (m * 100 + d) as f64),
        "months" => (MONTHS[(m - 1) as usize].into(), m as f64),
        "quarters" => (format!("Qtr{}", (m + 2) / 3), ((m + 2) / 3) as f64),
        _ => (y.to_string(), y as f64),
    }
}

/// Every item a date grouping can have, in order (files list them all).
pub fn all_items(by: &str, l: &Limits) -> Vec<String> {
    let mut v = vec![l.below(by)];
    match by {
        "number" => v.extend((0..l.count()).map(|i| l.label(i))),
        "seconds" | "minutes" => v.extend((0..60).map(|i| format!(":{i:02}"))),
        "hours" => v.extend((0..24).map(|i| format!("{i:02}"))),
        "days" if l.step > 1.0 => {
            let n = ((l.end - l.start) / l.step).floor() as usize + 1;
            v.extend((0..n.min(100_000)).map(|i| {
                let a = l.start + i as f64 * l.step;
                format!("{} - {}", iso(a), iso(a + l.step - 1.0))
            }));
        }
        "days" => {
            for m in 1..=12i64 {
                v.extend((1..=dates::days_in_month(2024, m)).map(|d| format!("{d}-{}", MONTHS[(m - 1) as usize])));
            }
        }
        "months" => v.extend(MONTHS.iter().map(|m| m.to_string())),
        "quarters" => v.extend((1..=4).map(|q| format!("Qtr{q}"))),
        _ => v.extend((dates::ymd(l.start).0..=dates::ymd(l.end).0).map(|y| y.to_string())),
    }
    v.push(l.above(by));
    v
}

/// A group's label in the page's language (files and filters keep the English one).
pub fn shown(by: &str, text: &str, ko: bool) -> String {
    if !ko {
        return text.to_string();
    }
    let month = |t: &str| MONTHS.iter().position(|m| *m == t).map(|i| i + 1);
    match by {
        "months" => month(text).map(|m| format!("{m}월")),
        "quarters" => text.strip_prefix("Qtr").map(|q| format!("{q}사분기")),
        "days" => text.split_once('-').and_then(|(d, m)| Some(format!("{}월 {d}일", month(m)?))),
        _ => None,
    }
    .unwrap_or_else(|| text.to_string())
}

/// Where a month, a quarter or a day of the year stands, whatever the language of its name.
pub fn place(by: &str, text: &str) -> Option<u32> {
    let t = text.trim();
    let month = |t: &str| {
        let low = t.trim().to_lowercase();
        let named = MONTHS.iter().position(|m| low.len() >= 3 && low.starts_with(&m.to_lowercase())).map(|i| i as u32 + 1);
        named.or_else(|| low.trim_end_matches('월').trim().parse().ok()).filter(|m| (1..=12).contains(m))
    };
    match by {
        "months" => month(t),
        "quarters" => {
            let low = t.to_lowercase();
            let n = low.strip_prefix("qtr").or(low.strip_prefix('q')).or(low.strip_suffix("사분기")).or(low.strip_suffix("분기")).unwrap_or(&low);
            n.trim().parse().ok().filter(|q| (1..=4).contains(q))
        }
        "days" => {
            let (m, d) = match t.split_once('-') {
                Some((d, m)) => (month(m)?, d.trim().parse::<u32>().ok()?),
                None => {
                    let (m, d) = t.split_once('월')?;
                    (month(m)?, d.trim().trim_end_matches('일').trim().parse::<u32>().ok()?)
                }
            };
            Some(m * 100 + d)
        }
        _ => None,
    }
}

pub struct GroupCol {
    pub name: String,
    pub by: String,
    /// The source column the groups come from in the end.
    pub root: usize,
    /// The column that is grouped (source columns first, then groups).
    pub base: usize,
    pub vals: Vec<Value>,
    keys: HashMap<String, f64>,
    pub limits: Limits,
}

/// The source records with the grouped fields. Columns: the source's, then one per group.
pub struct Data {
    pub src: Source,
    pub groups: Vec<GroupCol>,
}

impl Data {
    pub fn new(doc: &Doc, home: usize, p: &Pivot) -> Result<Data, String> {
        let mut d = Data { src: source(doc, home, &p.source)?, groups: Vec::new() };
        for g in &p.groups {
            d.add(g)?;
        }
        Ok(d)
    }

    fn add(&mut self, g: &PivotGroup) -> Result<(), String> {
        let same = g.name.eq_ignore_ascii_case(&g.field);
        let base = if same || g.by != "items" { self.raw(&g.field) } else { self.find(&g.field).ok() }.ok_or_else(|| format!("invalid: no field \"{}\" in the source", g.field))?;
        let root = if base < self.width() { base } else { self.groups[base - self.width()].root };
        let mut keys = HashMap::new();
        let mut lim = Limits::default();
        let vals: Vec<Value> = if g.by == "items" {
            let of: HashMap<&str, &str> = g.groups.iter().flat_map(|x| x.items.iter().map(move |i| (i.as_str(), x.name.as_str()))).collect();
            (0..self.src.records.len())
                .map(|r| {
                    let v = self.at(r, base);
                    of.get(item_text(v).as_str()).map(|n| Value::Str(n.to_string())).unwrap_or_else(|| v.clone())
                })
                .collect()
        } else {
            lim = limits(g, self.src.records.iter().map(|r| &r[base]));
            self.src
                .records
                .iter()
                .map(|r| match &r[base] {
                    Value::Num(n) => {
                        let (t, k) = group_of(&g.by, &lim, *n);
                        keys.insert(t.clone(), k);
                        Value::Str(t)
                    }
                    other => other.clone(),
                })
                .collect()
        };
        self.groups.push(GroupCol { name: g.name.clone(), by: g.by.clone(), root, base, vals, keys, limits: lim });
        Ok(())
    }

    /// How many columns the source has.
    pub fn width(&self) -> usize {
        self.src.fields.len()
    }

    /// A source column by its header.
    pub fn raw(&self, name: &str) -> Option<usize> {
        let f = &self.src.fields;
        f.iter().position(|x| x == name).or_else(|| f.iter().position(|x| x.eq_ignore_ascii_case(name)))
    }

    /// The column a field name stands for on an axis: a group hides a source column with its name.
    pub fn find(&self, name: &str) -> Result<usize, String> {
        self.groups
            .iter()
            .rposition(|g| g.name.eq_ignore_ascii_case(name))
            .map(|i| i + self.width())
            .or_else(|| self.raw(name))
            .ok_or_else(|| format!("invalid: no field \"{name}\" in the source"))
    }

    pub fn group(&self, col: usize) -> Option<&GroupCol> {
        col.checked_sub(self.width()).and_then(|i| self.groups.get(i))
    }

    /// The source column behind a column.
    pub fn root(&self, col: usize) -> usize {
        self.group(col).map_or(col, |g| g.root)
    }

    pub fn name(&self, col: usize) -> &str {
        self.group(col).map_or_else(|| self.src.fields[col].as_str(), |g| g.name.as_str())
    }

    pub fn at(&self, rec: usize, col: usize) -> &Value {
        match self.group(col) {
            Some(g) => &g.vals[rec],
            None => &self.src.records[rec][col],
        }
    }

    pub fn cmp(&self, col: usize, a: &Value, b: &Value) -> std::cmp::Ordering {
        if let Some(g) = self.group(col).filter(|g| !g.keys.is_empty()) {
            let k = |v: &Value| g.keys.get(&item_text(v)).copied();
            return match (k(a), k(b)) {
                (Some(x), Some(y)) => x.total_cmp(&y),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                _ => item_cmp(a, b),
            };
        }
        item_cmp(a, b)
    }

    /// The items of a column in their natural order.
    pub fn items(&self, col: usize) -> Vec<Value> {
        let mut seen = std::collections::HashSet::new();
        let mut v: Vec<Value> = (0..self.src.records.len()).map(|r| self.at(r, col)).filter(|v| seen.insert(item_text(v))).cloned().collect();
        v.sort_by(|a, b| self.cmp(col, a, b));
        v
    }

    /// The fields a page offers: the source's (a group may stand in for one), then the other groups.
    pub fn columns(&self) -> Vec<usize> {
        let w = self.width();
        let mut v: Vec<usize> = (0..w).map(|c| self.find(&self.src.fields[c]).unwrap_or(c)).collect();
        v.extend((0..self.groups.len()).map(|i| i + w).filter(|i| self.raw(self.name(*i)).is_none()));
        let mut seen = std::collections::HashSet::new();
        v.retain(|c| seen.insert(*c));
        v
    }
}
