//! Conditional formats BIFF8 itself lacks, in the records added to it later: colour scales, data bars and icon sets
//! as CONDFMT12 + CF12, and CFEX records that say what a formula rule was made from (text, blanks, duplicates,
//! averages, top and bottom values), so a program that knows them shows the rule instead of its formula.

use super::feat::{clip, conditional_base, ref8, rule_condition, Fx};
use super::{rec, w16, w32, w8, wf64, Externs, Palette};
use crate::addr::Rect;
use crate::model::{Rule, Sheet};

/// Icon sets in the order of their numbers in the file.
pub(crate) const ICON_SETS: [&str; 17] = [
    "3Arrows", "3ArrowsGray", "3Flags", "3TrafficLights1", "3TrafficLights2", "3Signs", "3Symbols", "3Symbols2", "4Arrows", "4ArrowsGray", "4RedToBlack",
    "4Rating", "4TrafficLights", "5Arrows", "5ArrowsGray", "5Rating", "5Quarters",
];
/// The kinds of text rules, in the order of their numbers in the file.
pub(crate) const TEXT_OPS: [&str; 4] = ["contains", "notContains", "beginsWith", "endsWith"];

/// Writes the conditional formats of a sheet: the rules, then the CFEX records that extend them.
pub(super) fn conditional(out: &mut Vec<u8>, sheet: &Sheet, fx: &Fx, ext: &mut Externs, pal: &mut Palette) {
    let mut extensions = Vec::new();
    for (i, rule) in sheet.conditional.iter().enumerate().take(0x7FFF) {
        let Some(range) = clip(&rule.range) else { continue };
        let (id, priority) = (i as u16, i as u16 + 1);
        if matches!(rule.kind.as_str(), "colorScale" | "dataBar" | "iconSet") {
            let mut d = Vec::new();
            header_u(&mut d, 0x0879, &range);
            w16(&mut d, 1);
            w16(&mut d, id << 1 | 1);
            ref8(&mut d, &range);
            areas(&mut d, rule);
            rec(out, 0x0879, &d);
            rec(out, 0x087A, &cf12(rule, priority));
        } else if let Some(cond) = rule_condition(rule) {
            if conditional_base(out, rule, &range, id, cond, fx, ext, pal) {
                extensions.push((rule, range, id, priority));
            }
        }
    }
    for (rule, range, id, priority) in extensions {
        let (template, params) = template(rule);
        let mut d = Vec::new();
        header_u(&mut d, 0x087B, &range);
        w32(&mut d, 0); // extends a CF record
        w16(&mut d, id);
        w16(&mut d, 0); // the first rule of its CONDFMT
        let cp = rule_condition(rule).map_or(0, |c| if c.0 == 1 { c.1 } else { 0 });
        w8(&mut d, cp);
        w8(&mut d, template);
        w16(&mut d, priority);
        w8(&mut d, 1 | u8::from(stops(rule)) << 1);
        w8(&mut d, 0); // no more formatting
        w8(&mut d, 16);
        d.extend_from_slice(&params);
        rec(out, 0x087B, &d);
    }
}

/// The areas of a rule, after their number.
pub(super) fn areas(d: &mut Vec<u8>, rule: &Rule) {
    let list: Vec<Rect> = rule.areas().filter_map(|r| clip(&r)).take(1000).collect();
    w16(d, list.len() as u16);
    list.iter().for_each(|r| ref8(d, r));
}

fn stops(rule: &Rule) -> bool {
    rule.extra.get("stopIfTrue").and_then(|v| v.as_bool()).unwrap_or(false)
}

/// FrtRefHeaderU: the record's number, the "has a range" flag, the range.
fn header_u(d: &mut Vec<u8>, kind: u16, range: &Rect) {
    w16(d, kind);
    w16(d, 1);
    ref8(d, range);
}

/// What the rule was made from: the template number and its 16 bytes of parameters.
fn template(rule: &Rule) -> (u8, [u8; 16]) {
    let mut p = [0u8; 16];
    let t = match rule.kind.as_str() {
        "expression" => 1,
        "top" | "bottom" => {
            p[0] = u8::from(rule.kind == "top") | u8::from(rule.percent == Some(true)) << 1;
            let rank = rule.rank.unwrap_or(10.0).clamp(1.0, 1000.0) as u16;
            p[1..3].copy_from_slice(&rank.to_le_bytes());
            5
        }
        "unique" => 7,
        "textContains" => {
            p[0] = TEXT_OPS.iter().position(|o| Some(*o) == rule.op.as_deref()).unwrap_or(0) as u8;
            8
        }
        "blank" => 9,
        "notBlank" => 10,
        "aboveAverage" => 0x19,
        "belowAverage" => 0x1A,
        "duplicate" => 0x1B,
        _ => 0,
    };
    (t, p)
}

/// CFVO: how a threshold is found (1 number, 2 lowest, 3 highest, 4 percent, 5 percentile).
fn cfvo(d: &mut Vec<u8>, kind: u8, value: f64) {
    w8(d, kind);
    w16(d, 0); // no formula
    if kind != 2 && kind != 3 {
        wf64(d, value);
    }
}

/// CFColor: an RGB colour without a tint.
fn cf_color(d: &mut Vec<u8>, hex: &str) {
    let v = u32::from_str_radix(hex.trim().trim_start_matches('#').get(..6).unwrap_or("000000"), 16).unwrap_or(0);
    w32(d, 2);
    d.extend_from_slice(&[(v >> 16) as u8, (v >> 8) as u8, v as u8, 0xFF]);
    wf64(d, 0.0);
}

/// The icon set of a rule as its number in the file and its number of icons.
fn icon_set(rule: &Rule) -> (u8, u8) {
    let named = rule.extra.get("iconSet").and_then(|v| v.as_str()).and_then(|n| ICON_SETS.iter().position(|s| *s == n));
    let set = named.unwrap_or(match rule.extra.get("icons").and_then(|v| v.as_u64()) {
        Some(4) => 12,
        Some(5) => 13,
        _ => 3,
    });
    (set as u8, ICON_SETS[set].as_bytes()[0] - b'0')
}

fn cf12(rule: &Rule, priority: u16) -> Vec<u8> {
    let mut d = Vec::new();
    w16(&mut d, 0x087A);
    d.extend_from_slice(&[0; 10]);
    let (ct, template) = match rule.kind.as_str() {
        "colorScale" => (3, 2),
        "dataBar" => (4, 3),
        _ => (6, 4),
    };
    w8(&mut d, ct);
    w8(&mut d, 0);
    w32(&mut d, 0); // no formulas
    w32(&mut d, 0); // no formatting
    w16(&mut d, 0);
    w16(&mut d, 0); // no condition for the rule to be active
    w8(&mut d, u8::from(stops(rule)) << 1);
    w16(&mut d, priority);
    w16(&mut d, template);
    w8(&mut d, 16);
    d.extend_from_slice(&[0; 16]);
    w16(&mut d, 0);
    w8(&mut d, 0);
    let points = crate::cf::points(rule);
    let point = |d: &mut Vec<u8>, i: usize| {
        let p = &points[i];
        let kind = match p.kind.as_str() {
            "min" => 2,
            "max" => 3,
            "auto" => if i == 0 { 2 } else { 3 },
            "percent" => 4,
            "percentile" => 5,
            _ => 1,
        };
        cfvo(d, kind, p.value.trim().parse().unwrap_or(0.0));
    };
    match ct {
        3 => {
            let given: Vec<&str> = rule.colors.iter().map(String::as_str).collect();
            let colors = if given.len() >= 2 { given } else { vec!["#f8696b", "#ffeb84", "#63be7b"] };
            let n = points.len();
            w8(&mut d, n as u8);
            w8(&mut d, n as u8);
            w8(&mut d, 3); // clamp, background
            for i in 0..n {
                point(&mut d, i);
                wf64(&mut d, i as f64 / (n - 1) as f64);
            }
            for (i, c) in colors.iter().take(n).enumerate() {
                wf64(&mut d, i as f64 / (n - 1) as f64);
                cf_color(&mut d, c);
            }
        }
        4 => {
            w8(&mut d, if crate::cf::flag(rule, "only") { 0 } else { 2 } | (crate::cf::word(rule, "dir") == Some("rtl")) as u8); // the value stays visible, direction
            w8(&mut d, 0);
            w8(&mut d, 100);
            cf_color(&mut d, rule.colors.first().map_or("#638ec6", |c| c));
            point(&mut d, 0);
            point(&mut d, 1);
        }
        _ => {
            let (set, n) = icon_set(rule);
            w8(&mut d, n);
            w8(&mut d, set);
            w8(&mut d, crate::cf::flag(rule, "only") as u8 | (crate::cf::flag(rule, "reverse") as u8) << 2);
            for i in 0..n as usize {
                if points.len() == n as usize {
                    point(&mut d, i);
                } else {
                    cfvo(&mut d, 4, (i * 100 / n as usize) as f64);
                }
                w8(&mut d, points.get(i).is_none_or(|p| p.gte) as u8); // whether the threshold itself passes
                w32(&mut d, 0);
            }
        }
    }
    d
}
