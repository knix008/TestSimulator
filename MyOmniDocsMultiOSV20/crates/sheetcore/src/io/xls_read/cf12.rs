//! Reads the conditional formats of the newer records: CF12 (colour scales, data bars, icon sets and rules the old
//! record has no room for) and CFEX, which says what a formula rule was made from.

use super::{cf_rule, ref8_at, Fctx, Palette};
use crate::addr::Rect;
use crate::cf::{set_points, Point};
use crate::io::xls_lite::{u16_at, u32_at};
use crate::io::xls_write::{ICON_SETS, TEXT_OPS};
use crate::model::Rule;
use serde_json::json;

/// The rules of a sheet while its records are read.
#[derive(Default)]
pub(super) struct Rules {
    list: Vec<Entry>,
    /// The formats a CONDFMT12 or CFEX record announced: how many CF12 records follow, and their ranges.
    waiting: Option<(u16, Vec<Rect>)>,
}

struct Entry {
    rule: Rule,
    /// The number of the group of rules (CONDFMT) and the place in it; None for a rule of a CF12 record.
    of: Option<(u16, u16)>,
    priority: Option<u16>,
}

impl Rules {
    /// A CONDFMT record and its CF records.
    pub fn classic(&mut self, d: &[u8], rules: &[&[u8]], fx: &Fctx, pal: &Palette) {
        let id = u16_at(d, 2) >> 1;
        for (i, r) in rules.iter().enumerate() {
            let areas = sqref(d, 12);
            if let Some(rule) = areas.first().and_then(|a| cf_rule(r, a, fx, pal)) {
                self.list.push(Entry { rule: Rule { also: areas[1..].to_vec(), ..rule }, of: Some((id, i as u16)), priority: None });
            }
        }
    }

    /// CONDFMT12: the ranges of the CF12 records that follow.
    pub fn head12(&mut self, d: &[u8]) {
        self.waiting = Some((u16_at(d, 12), sqref(d, 24)));
    }

    pub fn cf12(&mut self, d: &[u8], fx: &Fctx, pal: &Palette) {
        let Some((left, ranges)) = self.waiting.take() else { return };
        if let Some((rule, priority)) = ranges.first().and_then(|a| cf12(d, a, fx, pal)) {
            self.list.push(Entry { rule: Rule { also: ranges[1..].to_vec(), ..rule }, of: None, priority: Some(priority) });
        }
        if left > 1 {
            self.waiting = Some((left - 1, ranges));
        }
    }

    /// CFEX: more about a rule already read, or a further CF12 rule for the ranges of one.
    pub fn extend(&mut self, d: &[u8]) {
        let id = u16_at(d, 16);
        if u32_at(d, 12) != 0 {
            let mut ranges: Vec<Rect> = Vec::new();
            for e in self.list.iter().filter(|e| e.of.is_some_and(|o| o.0 == id)) {
                for a in e.rule.areas() {
                    if !ranges.contains(&a) {
                        ranges.push(a);
                    }
                }
            }
            self.waiting = Some((1, ranges));
            return;
        }
        let (icf, template, priority, flags) = (u16_at(d, 18), d.get(21).copied().unwrap_or(0), u16_at(d, 22), d.get(24).copied().unwrap_or(0));
        let mut p = 26;
        if d.get(25).copied().unwrap_or(0) != 0 {
            let n = u32_at(d, p) as usize;
            p += 4 + if n == 0 { 2 } else { n };
        }
        let params = d.get(p + 1..).unwrap_or(&[]);
        for e in self.list.iter_mut().filter(|e| e.of == Some((id, icf))) {
            e.priority = Some(priority);
            if flags & 2 != 0 {
                e.rule.extra.insert("stopIfTrue".into(), json!(true));
            }
            retell(&mut e.rule, template, params);
        }
    }

    /// The rules in the order they count.
    pub fn finish(mut self) -> Vec<Rule> {
        if self.list.iter().all(|e| e.priority.is_some()) {
            self.list.sort_by_key(|e| e.priority);
        }
        self.list.into_iter().map(|e| e.rule).collect()
    }
}

fn sqref(d: &[u8], at: usize) -> Vec<Rect> {
    (0..u16_at(d, at) as usize).map(|k| at + 2 + k * 8).take_while(|p| p + 8 <= d.len()).map(|p| ref8_at(d, p)).collect()
}

/// Turns a formula rule back into the rule it was made from.
fn retell(rule: &mut Rule, template: u8, p: &[u8]) {
    if rule.kind != "expression" {
        return;
    }
    let kind = match template {
        5 => return filter(rule, p),
        7 => "unique",
        8 => {
            let n = u16_at(p, 0) as usize;
            let Some(text) = crate::cf::searched(rule.values.first().map_or("", |v| v)) else { return };
            rule.kind = "textContains".into();
            rule.op = TEXT_OPS.get(n).filter(|_| n > 0).map(|o| o.to_string());
            rule.values = vec![text];
            return;
        }
        9 => "blank",
        10 => "notBlank",
        0x19 | 0x1D => "aboveAverage",
        0x1A | 0x1E => "belowAverage",
        0x1B => "duplicate",
        _ => return,
    };
    rule.kind = kind.into();
    rule.values.clear();
}

fn filter(rule: &mut Rule, p: &[u8]) {
    let flags = p.first().copied().unwrap_or(1);
    rule.kind = if flags & 1 != 0 { "top" } else { "bottom" }.into();
    rule.percent = (flags & 2 != 0).then_some(true);
    rule.rank = Some(u16_at(p, 1) as f64);
    rule.values.clear();
}

/// A CFColor, when it is a plain colour.
fn color(d: &[u8], pal: &Palette) -> String {
    match u32_at(d, 0) {
        1 => pal.hex(u16_at(d, 4)).unwrap_or_else(|| "#000000".into()),
        _ => format!("#{:02x}{:02x}{:02x}", d.get(4).copied().unwrap_or(0), d.get(5).copied().unwrap_or(0), d.get(6).copied().unwrap_or(0)),
    }
}

/// The threshold of a CFVO at `p`; one with a formula reads as the number 0.
fn point(d: &[u8], p: usize, auto: bool) -> Point {
    let kind = match d.get(p).copied().unwrap_or(0) {
        2 | 3 if auto => "auto",
        2 => "min",
        3 => "max",
        4 => "percent",
        5 => "percentile",
        _ => "num",
    };
    let n = if matches!(kind, "auto" | "min" | "max") || u16_at(d, p + 1) != 0 { String::new() } else { crate::value::num_text(crate::io::xls_lite::f64_at(d, p + 3)) };
    Point::new(kind, &n)
}

/// The length of a CFVO at `p`.
fn cfvo(d: &[u8], p: usize) -> usize {
    let (kind, cce) = (d.get(p).copied().unwrap_or(0), u16_at(d, p + 1) as usize);
    3 + cce + if cce == 0 && kind != 2 && kind != 3 { 8 } else { 0 }
}

fn cf12(d: &[u8], range: &Rect, fx: &Fctx, pal: &Palette) -> Option<(Rule, u16)> {
    let (ct, cce1, cce2) = (*d.get(12)?, u16_at(d, 14) as usize, u16_at(d, 16) as usize);
    let dxf = u32_at(d, 18) as usize;
    let look = d.get(22..22usize.checked_add(dxf)?)?;
    let mut p = 22 + if dxf == 0 { 2 } else { dxf };
    let formulas = d.get(p..p + cce1 + cce2)?;
    p += cce1 + cce2;
    p += 2 + u16_at(d, p) as usize;
    let (stop, priority) = (d.get(p).copied()? & 2 != 0, u16_at(d, p + 1));
    let template = u16_at(d, p + 3) as u8;
    let n = d.get(p + 5).copied()? as usize;
    let params = d.get(p + 6..p + 6 + n)?;
    p += 6 + n;
    let mut rule = Rule { range: *range, ..Default::default() };
    // The rules of the old record, written in the new one: the same parts in the old order.
    let old = |ct: u8, cce: &[u8], formulas: &[u8]| {
        let mut r = vec![ct, d[13]];
        r.extend_from_slice(cce);
        if dxf == 0 {
            r.extend_from_slice(&[0; 6]);
        }
        r.extend_from_slice(look);
        r.extend_from_slice(formulas);
        r
    };
    match ct {
        1 | 2 => {
            rule = cf_rule(&old(ct, &d[14..18], formulas), range, fx, pal)?;
            if ct == 2 {
                retell(&mut rule, template, params);
            }
        }
        3 => {
            rule.kind = "colorScale".into();
            let (points, colors) = (d.get(p + 3).copied()? as usize, d.get(p + 4).copied()? as usize);
            p += 6;
            let mut at = Vec::new();
            for _ in 0..points {
                at.push(point(d, p, false));
                p += cfvo(d, p) + 8;
            }
            for _ in 0..colors.min(3) {
                rule.colors.push(color(d.get(p + 8..)?, pal));
                p += 24;
            }
            set_points(&mut rule, at);
        }
        4 => {
            rule.kind = "dataBar".into();
            rule.colors.push(color(d.get(p + 6..)?, pal));
            let flags = d.get(p + 3).copied()?;
            if flags & 2 == 0 {
                rule.extra.insert("only".into(), json!(true));
            }
            if flags & 1 != 0 {
                rule.extra.insert("dir".into(), json!("rtl"));
            }
            let a = p + 22;
            let b = a + cfvo(d, a);
            set_points(&mut rule, vec![point(d, a, true), point(d, b, true)]);
        }
        5 => {
            // TRUE in place of the formula this kind has none of.
            rule = cf_rule(&old(2, &[2, 0, 0, 0], &[0x1D, 1]), range, fx, pal)?;
            filter(&mut rule, d.get(p + 3..)?);
        }
        6 => {
            rule.kind = "iconSet".into();
            let (n, set, flags) = (d.get(p + 3).copied()?, d.get(p + 4).copied()? as usize, d.get(p + 5).copied()?);
            let name = ICON_SETS.get(set)?;
            // The plain traffic lights are what a rule without a name shows.
            if *name != "3TrafficLights1" {
                rule.extra.insert("iconSet".into(), json!(name));
            }
            if n != 3 {
                rule.extra.insert("icons".into(), json!(n));
            }
            if flags & 4 != 0 {
                rule.extra.insert("reverse".into(), json!(true));
            }
            if flags & 1 != 0 {
                rule.extra.insert("only".into(), json!(true));
            }
            p += 6;
            let mut at = Vec::new();
            for _ in 0..n {
                let mut x = point(d, p, false);
                p += cfvo(d, p);
                x.gte = d.get(p) != Some(&0);
                p += 5;
                at.push(x);
            }
            set_points(&mut rule, at);
        }
        _ => return None,
    }
    if stop {
        rule.extra.insert("stopIfTrue".into(), json!(true));
    }
    Some((rule, priority))
}
