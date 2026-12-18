//! Conditional formats: which rule applies to each cell now (style, colour scale, data bar, icon).

use crate::addr::Rect;
use crate::eval::{to_bool, to_num, Ctx, V};
use crate::formula::{self, adjust::offset_relative};
use crate::model::{Doc, Rule, Sheet, Styles};
use crate::numfmt;
use std::collections::HashMap;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct CfOut {
    pub style: Option<u32>,
    pub fill: Option<String>,
    pub bar: Option<f64>,
    pub bar_color: Option<String>,
    pub icon: Option<u32>,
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

/// Evaluates a rule value ("10", "abc", "=A1") for a cell; formulas are relative to the range's top-left.
#[allow(clippy::too_many_arguments)]
fn rule_value(ctx_doc: &Doc, styles: &Styles, si: usize, rule: &Rule, i: usize, r: u32, c: u32, now: f64) -> V {
    let Some(t) = rule.values.get(i) else { return V::Empty };
    match t.strip_prefix('=') {
        Some(body) => match formula::parse(body) {
            Ok(mut e) => {
                offset_relative(&mut e, r as i64 - rule.range.r1 as i64, c as i64 - rule.range.c1 as i64);
                let ctx = Ctx::new(ctx_doc, styles, si, r, c, now, 1);
                ctx.scalar(&e)
            }
            Err(_) => V::Str(t.clone()),
        },
        None => match numfmt::parse_number_text(t, 2000) {
            Some((n, _)) => V::Num(n),
            None => V::Str(t.clone()),
        },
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

/// Computes the conditional-format results of one sheet.
pub fn compute(doc: &Doc, styles: &Styles, si: usize, now: f64) -> HashMap<(u32, u32), CfOut> {
    let mut out: HashMap<(u32, u32), CfOut> = HashMap::new();
    let Some(sheet) = doc.sheets.get(si) else { return out };
    for rule in &sheet.conditional {
        let range = clip(sheet, rule.range);
        if range.area() > 2_000_000 {
            continue;
        }
        let style = rule.style.as_ref().and_then(|s| styles.find(s));
        let cells: Vec<(u32, u32, V)> =
            (range.r1..=range.r2).flat_map(|r| (range.c1..=range.c2).map(move |c| (r, c))).map(|(r, c)| (r, c, V::from_value(sheet.value(r, c)))).collect();
        let nums: Vec<f64> = cells.iter().filter_map(|(_, _, v)| if let V::Num(n) = v { Some(*n) } else { None }).collect();
        let hit = |r: u32, c: u32, out: &mut HashMap<(u32, u32), CfOut>| {
            let e = out.entry((r, c)).or_default();
            if e.style.is_none() {
                e.style = style;
            }
        };
        match rule.kind.as_str() {
            "colorScale" => {
                if nums.is_empty() {
                    continue;
                }
                let colors = if rule.colors.len() >= 2 { rule.colors.clone() } else { vec!["#f8696b".into(), "#ffeb84".into(), "#63be7b".into()] };
                let min = nums.iter().cloned().fold(f64::INFINITY, f64::min);
                let max = nums.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let mut sorted = nums.clone();
                sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
                let mid = crate::eval::stats_percentile(&sorted, 0.5);
                for (r, c, v) in &cells {
                    let V::Num(x) = v else { continue };
                    let color = if colors.len() >= 3 {
                        if *x <= mid {
                            let t = if mid > min { (x - min) / (mid - min) } else { 1.0 };
                            mix(&colors[0], &colors[1], t)
                        } else {
                            let t = if max > mid { (x - mid) / (max - mid) } else { 0.0 };
                            mix(&colors[1], &colors[2], t)
                        }
                    } else {
                        let t = if max > min { (x - min) / (max - min) } else { 1.0 };
                        mix(&colors[0], &colors[1], t)
                    };
                    out.entry((*r, *c)).or_default().fill.get_or_insert(color);
                }
            }
            "dataBar" => {
                if nums.is_empty() {
                    continue;
                }
                let min = nums.iter().cloned().fold(f64::INFINITY, f64::min).min(0.0);
                let max = nums.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let color = rule.colors.first().cloned().unwrap_or_else(|| "#638ec6".into());
                for (r, c, v) in &cells {
                    let V::Num(x) = v else { continue };
                    let t = if max > min { (x - min) / (max - min) } else { 1.0 };
                    let e = out.entry((*r, *c)).or_default();
                    if e.bar.is_none() {
                        e.bar = Some((t.clamp(0.0, 1.0) * 1000.0).round() / 1000.0);
                        e.bar_color = Some(color.clone());
                    }
                }
            }
            "iconSet" => {
                if nums.is_empty() {
                    continue;
                }
                let min = nums.iter().cloned().fold(f64::INFINITY, f64::min);
                let max = nums.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let n = rule.extra.get("icons").and_then(|v| v.as_u64()).unwrap_or(3).clamp(2, 5) as f64;
                for (r, c, v) in &cells {
                    let V::Num(x) = v else { continue };
                    let t = if max > min { (x - min) / (max - min) } else { 1.0 };
                    let idx = ((t * n).floor()).min(n - 1.0) as u32;
                    out.entry((*r, *c)).or_default().icon.get_or_insert(idx);
                }
            }
            "top" | "bottom" => {
                if nums.is_empty() {
                    continue;
                }
                let mut sorted = nums.clone();
                sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
                let rank = rule.rank.unwrap_or(10.0).max(1.0);
                let k = if rule.percent == Some(true) { ((sorted.len() as f64) * rank / 100.0).floor().max(1.0) as usize } else { rank as usize };
                let k = k.min(sorted.len());
                let top = rule.kind == "top";
                let threshold = if top { sorted[sorted.len() - k] } else { sorted[k - 1] };
                for (r, c, v) in &cells {
                    if let V::Num(x) = v {
                        if (top && *x >= threshold) || (!top && *x <= threshold) {
                            hit(*r, *c, &mut out);
                        }
                    }
                }
            }
            "aboveAverage" | "belowAverage" => {
                if nums.is_empty() {
                    continue;
                }
                let avg = nums.iter().sum::<f64>() / nums.len() as f64;
                let above = rule.kind == "aboveAverage";
                for (r, c, v) in &cells {
                    if let V::Num(x) = v {
                        if (above && *x > avg) || (!above && *x < avg) {
                            hit(*r, *c, &mut out);
                        }
                    }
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
                    if let Some(k) = key(v) {
                        let n = counts[&k];
                        if (dup && n > 1) || (!dup && n == 1) {
                            hit(*r, *c, &mut out);
                        }
                    }
                }
            }
            "textContains" => {
                let needle = rule.values.first().map(|s| s.to_lowercase()).unwrap_or_default();
                let op = rule.op.as_deref().unwrap_or("contains");
                for (r, c, _) in &cells {
                    let d = sheet.get(*r, *c).map(|x| numfmt::format(&x.value, styles.num_fmt(x.style)).text.to_lowercase()).unwrap_or_default();
                    let ok = match op {
                        "notContains" => !d.contains(&needle),
                        "beginsWith" => d.starts_with(&needle),
                        "endsWith" => d.ends_with(&needle),
                        _ => !needle.is_empty() && d.contains(&needle),
                    };
                    if ok {
                        hit(*r, *c, &mut out);
                    }
                }
            }
            "blank" | "notBlank" => {
                let want_blank = rule.kind == "blank";
                for (r, c, v) in &cells {
                    let blank = matches!(v, V::Empty) || matches!(v, V::Str(s) if s.trim().is_empty());
                    if blank == want_blank {
                        hit(*r, *c, &mut out);
                    }
                }
            }
            "expression" => {
                for (r, c, _) in &cells {
                    let v = rule_value(doc, styles, si, rule, 0, *r, *c, now);
                    if matches!(to_bool(&v), Ok(true)) {
                        hit(*r, *c, &mut out);
                    }
                }
            }
            "cellIs" | "" => {
                let op = rule.op.as_deref().unwrap_or("equal");
                for (r, c, v) in &cells {
                    if matches!(v, V::Err(_)) {
                        continue;
                    }
                    let a = rule_value(doc, styles, si, rule, 0, *r, *c, now);
                    let b = rule_value(doc, styles, si, rule, 1, *r, *c, now);
                    // Text-looking numbers compare as numbers.
                    let a = match (&a, v) {
                        (V::Str(s), V::Num(_)) => to_num(&V::Str(s.clone())).map(V::Num).unwrap_or(a),
                        _ => a,
                    };
                    if cell_is(op, v, &a, &b) {
                        hit(*r, *c, &mut out);
                    }
                }
            }
            _ => {}
        }
    }
    out.retain(|_, v| *v != CfOut::default());
    out
}
