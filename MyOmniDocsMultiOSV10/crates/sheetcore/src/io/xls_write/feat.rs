//! Records of the .xls writer beyond cells and styles: defined names, the auto-filter, conditional formats,
//! data validation, hyperlinks, the sheet's tab colour and the actions a protected sheet still allows.

use super::{encode_with, long_string, rec, utf16, w16, w32, w8, wf64, Externs, Palette, XLS_COLS, XLS_ROWS};
use crate::addr::Rect;
use crate::formula::Expr;
use crate::model::{Doc, Rule, Sheet, Validation};
use serde_json::Value as Json;

/// The formula context of one sheet: sheet names, defined names and the EXTERNSHEET list.
pub(super) struct Fx<'a> {
    pub names: &'a [String],
    pub defined: &'a [String],
}

pub(super) fn clip(r: &Rect) -> Option<Rect> {
    (r.r1 < XLS_ROWS && r.c1 < XLS_COLS).then(|| Rect::new(r.r1, r.c1, r.r2.min(XLS_ROWS - 1), r.c2.min(XLS_COLS - 1)))
}

/// Ref8U: first row, last row, first column, last column (16 bits each).
pub(super) fn ref8(d: &mut Vec<u8>, r: &Rect) {
    w16(d, r.r1 as u16);
    w16(d, r.r2 as u16);
    w16(d, r.c1 as u16);
    w16(d, r.c2 as u16);
}

/// The expression of a rule or validation value: a formula (`=…`), a number, or text (as a string constant).
fn value_expr(v: &str) -> Option<Expr> {
    let v = v.trim();
    if let Some(f) = v.strip_prefix('=') {
        return crate::formula::parse(f).ok();
    }
    if v.is_empty() {
        return None;
    }
    if let Ok(n) = v.parse::<f64>() {
        return Some(Expr::Num(n));
    }
    match v.to_ascii_uppercase().as_str() {
        "TRUE" => Some(Expr::Bool(true)),
        "FALSE" => Some(Expr::Bool(false)),
        _ => Some(Expr::Str(v.to_string())),
    }
}

pub(super) fn tokens(fx: &Fx, ext: &mut Externs, v: &str, top_ref: bool) -> Option<Vec<u8>> {
    let e = value_expr(v)?;
    encode_with(&e, fx.names, fx.defined, ext, None, top_ref)
}

// ───────────────────────── defined names

/// NAME records: the workbook's names (in `defined` order), then one hidden `_FilterDatabase` per filtered sheet.
pub(super) fn names(doc: &Doc, fx: &Fx, ext: &mut Externs) -> Vec<u8> {
    let mut out = Vec::new();
    for n in &doc.names {
        let Some(expr) = n.expr.as_deref() else { continue };
        let units = utf16(&n.name);
        if units.is_empty() || units.len() > 255 {
            continue;
        }
        let rgce = encode_with(expr, fx.names, fx.defined, ext, Some(doc.active.min(doc.sheets.len().saturating_sub(1)) as u16), true).unwrap_or_else(|| {
            // A name the format cannot hold still gets its record (the tName indices must stay in order): #REF!.
            vec![0x1C, 0x17]
        });
        name_record(&mut out, 0, &units, 0, &rgce);
    }
    for (si, s) in doc.sheets.iter().enumerate() {
        let Some(f) = s.filter.as_ref().and_then(|f| clip(&f.range)) else { continue };
        let ixti = ext.get(si as u16);
        let mut rgce = Vec::new();
        w8(&mut rgce, 0x3B);
        w16(&mut rgce, ixti);
        w16(&mut rgce, f.r1 as u16);
        w16(&mut rgce, f.r2 as u16);
        w16(&mut rgce, f.c1 as u16);
        w16(&mut rgce, f.c2 as u16);
        name_record(&mut out, 0x0021, &[0x0D], si as u16 + 1, &rgce);
    }
    for (si, s) in doc.sheets.iter().enumerate() {
        let names = crate::pagefiles::xls_print_names(s, 0);
        if names.is_empty() {
            continue;
        }
        let ixti = ext.get(si as u16);
        for (code, rgce) in crate::pagefiles::xls_print_names(s, ixti) {
            name_record(&mut out, 0x0020, &[code], si as u16 + 1, &rgce);
        }
    }
    out
}

fn name_record(out: &mut Vec<u8>, grbit: u16, name: &[u16], itab: u16, rgce: &[u8]) {
    let mut d = Vec::new();
    w16(&mut d, grbit);
    w8(&mut d, 0); // keyboard shortcut
    w8(&mut d, name.len() as u8);
    w16(&mut d, rgce.len() as u16);
    w16(&mut d, 0);
    w16(&mut d, itab);
    w32(&mut d, 0); // menu, description, help and status text lengths
    let (b, f) = super::chars(name);
    w8(&mut d, f);
    d.extend_from_slice(&b);
    d.extend_from_slice(rgce);
    rec(out, 0x0018, &d);
}

// ───────────────────────── auto-filter

/// One condition of an auto-filter column: (sign, value).
enum Cond {
    Num(u8, f64),
    Text(u8, String),
    Blanks,
    NonBlanks,
}

fn sign(op: &str) -> u8 {
    match op {
        "<" | "less" => 1,
        "<=" | "lessOrEqual" => 3,
        ">" | "greater" => 4,
        "<>" | "!=" | "notEqual" => 5,
        ">=" | "greaterOrEqual" => 6,
        _ => 2,
    }
}

fn cond(op: &str, v: Option<&Json>) -> Option<Cond> {
    let text = |v: Option<&Json>| match v {
        Some(Json::String(s)) => s.clone(),
        Some(Json::Number(n)) => n.to_string(),
        Some(Json::Bool(b)) => if *b { "TRUE" } else { "FALSE" }.into(),
        _ => String::new(),
    };
    Some(match op {
        "blank" => Cond::Blanks,
        "notBlank" => Cond::NonBlanks,
        "contains" => Cond::Text(2, format!("*{}*", text(v))),
        "notContains" => Cond::Text(5, format!("*{}*", text(v))),
        "beginsWith" => Cond::Text(2, format!("{}*", text(v))),
        "endsWith" => Cond::Text(2, format!("*{}", text(v))),
        _ => match v {
            Some(Json::Number(n)) => Cond::Num(sign(op), n.as_f64()?),
            Some(Json::String(s)) => match s.trim().parse::<f64>() {
                Ok(n) => Cond::Num(sign(op), n),
                Err(_) => Cond::Text(sign(op), s.clone()),
            },
            Some(_) => Cond::Text(sign(op), text(v)),
            None => return None,
        },
    })
}

/// The criteria of one filter column as at most two conditions and whether they are joined by OR.
fn conds(crit: &Json) -> Option<(Vec<Cond>, bool)> {
    if let Some(vals) = crit.get("values").and_then(Json::as_array) {
        if vals.is_empty() || vals.len() > 2 {
            return None;
        }
        let list = vals
            .iter()
            .map(|v| match v {
                Json::Null => Cond::Blanks,
                Json::String(s) if s.is_empty() => Cond::Blanks,
                Json::Number(n) => Cond::Num(2, n.as_f64().unwrap_or(0.0)),
                Json::String(s) => match s.trim().parse::<f64>() {
                    Ok(n) => Cond::Num(2, n),
                    Err(_) => Cond::Text(2, s.clone()),
                },
                other => Cond::Text(2, other.to_string()),
            })
            .collect();
        return Some((list, true));
    }
    let op = crit.get("op").and_then(Json::as_str)?;
    let mut list = vec![cond(op, crit.get("value"))?];
    if let Some(op2) = crit.get("op2").and_then(Json::as_str) {
        if let Some(c) = cond(op2, crit.get("value2")) {
            list.push(c);
        }
    }
    Some((list, crit.get("or").and_then(Json::as_bool).unwrap_or(false)))
}

/// FILTERMODE, AUTOFILTERINFO and one AUTOFILTER per column with criteria (they go before DIMENSIONS).
pub(super) fn auto_filter(out: &mut Vec<u8>, sheet: &Sheet) {
    let Some(f) = &sheet.filter else { return };
    let Some(range) = clip(&f.range) else { return };
    let mut columns = Vec::new();
    for (k, crit) in &f.columns {
        let Ok(col) = k.parse::<u32>() else { continue };
        if col < range.c1 || col > range.c2 {
            continue;
        }
        if let Some((list, or)) = conds(crit) {
            columns.push((col - range.c1, list, or));
        }
    }
    if !columns.is_empty() {
        rec(out, 0x009B, &[]); // FILTERMODE
    }
    let mut d = Vec::new();
    w16(&mut d, (range.c2 - range.c1 + 1) as u16);
    rec(out, 0x009D, &d); // AUTOFILTERINFO
    for (entry, list, or) in columns {
        let mut d = Vec::new();
        w16(&mut d, entry as u16);
        let mut grbit: u16 = or as u16;
        let mut strings = Vec::new();
        let mut dopers = Vec::new();
        for (i, c) in list.iter().take(2).enumerate() {
            let mut p = Vec::new();
            match c {
                Cond::Num(s, n) => {
                    w8(&mut p, 4);
                    w8(&mut p, *s);
                    wf64(&mut p, *n);
                    if *s == 2 {
                        grbit |= 1 << (2 + i); // a simple "equals" condition
                    }
                }
                Cond::Text(s, t) => {
                    let units: Vec<u16> = utf16(t).into_iter().take(255).collect();
                    w8(&mut p, 6);
                    w8(&mut p, *s);
                    w32(&mut p, 0);
                    w8(&mut p, units.len() as u8);
                    w8(&mut p, 0);
                    w16(&mut p, 0);
                    if *s == 2 && !t.contains('*') && !t.contains('?') {
                        grbit |= 1 << (2 + i);
                    }
                    let (b, f) = super::chars(&units);
                    strings.push(f);
                    strings.extend_from_slice(&b);
                }
                Cond::Blanks => {
                    w8(&mut p, 0x0C);
                    w8(&mut p, 2);
                    p.extend_from_slice(&[0; 8]);
                }
                Cond::NonBlanks => {
                    w8(&mut p, 0x0E);
                    w8(&mut p, 5);
                    p.extend_from_slice(&[0; 8]);
                }
            }
            dopers.push(p);
        }
        while dopers.len() < 2 {
            dopers.push(vec![0; 10]);
        }
        w16(&mut d, grbit);
        for p in dopers {
            d.extend_from_slice(&p);
        }
        d.extend_from_slice(&strings);
        rec(out, 0x009E, &d);
    }
}

// ───────────────────────── conditional formats

/// The rule as a CF condition type, operator and its two formulas.
pub(super) fn rule_condition(rule: &Rule, range: &Rect) -> Option<(u8, u8, String, String)> {
    let first = crate::addr::cell_name(range.r1, range.c1);
    let abs = |r: &Rect| {
        let a = format!("${}${}", crate::addr::col_name(r.c1), r.r1 + 1);
        let b = format!("${}${}", crate::addr::col_name(r.c2), r.r2 + 1);
        format!("{a}:{b}")
    };
    let v0 = rule.values.first().cloned().unwrap_or_default();
    let v1 = rule.values.get(1).cloned().unwrap_or_default();
    let quoted = |t: &str| format!("\"{}\"", t.replace('"', "\"\""));
    let text_of = |v: &str| v.strip_prefix('=').map(str::to_string).unwrap_or_else(|| quoted(v));
    let expr = |f: String| Some((2u8, 0u8, format!("={f}"), String::new()));
    match rule.kind.as_str() {
        "cellIs" => {
            let op = match rule.op.as_deref().unwrap_or("equal") {
                "between" => 1,
                "notBetween" => 2,
                "equal" => 3,
                "notEqual" => 4,
                "greater" | "greaterThan" => 5,
                "less" | "lessThan" => 6,
                "greaterOrEqual" | "greaterThanOrEqual" => 7,
                "lessOrEqual" | "lessThanOrEqual" => 8,
                _ => 3,
            };
            Some((1, op, v0, if op <= 2 { v1 } else { String::new() }))
        }
        "expression" => {
            let f = v0.trim().trim_start_matches('=').to_string();
            (!f.is_empty()).then_some((2, 0, format!("={f}"), String::new()))
        }
        "textContains" => {
            let t = text_of(&v0);
            expr(match rule.op.as_deref() {
                Some("notContains") => format!("ISERROR(SEARCH({t},{first}))"),
                Some("beginsWith") => format!("LEFT({first},LEN({t}))={t}"),
                Some("endsWith") => format!("RIGHT({first},LEN({t}))={t}"),
                _ => format!("ISNUMBER(SEARCH({t},{first}))"),
            })
        }
        "blank" => expr(format!("LEN(TRIM({first}))=0")),
        "notBlank" => expr(format!("LEN(TRIM({first}))>0")),
        "duplicate" => expr(format!("COUNTIF({},{first})>1", abs(range))),
        "unique" => expr(format!("COUNTIF({},{first})=1", abs(range))),
        "aboveAverage" => expr(format!("{first}>AVERAGE({})", abs(range))),
        "belowAverage" => expr(format!("{first}<AVERAGE({})", abs(range))),
        "top" | "bottom" => {
            let rank = rule.rank.unwrap_or(10.0).max(1.0);
            let n = if rule.percent == Some(true) {
                format!("MAX(1,ROUNDDOWN(COUNT({})*{}/100,0))", abs(range), rank)
            } else {
                format!("{rank}")
            };
            if rule.kind == "top" {
                expr(format!("{first}>=LARGE({},{n})", abs(range)))
            } else {
                expr(format!("{first}<=SMALL({},{n})", abs(range)))
            }
        }
        _ => None,
    }
}

/// The DXFN part of a CF record: font colour and styles, and a solid fill.
fn dxfn(rule: &Rule, pal: &mut Palette) -> Vec<u8> {
    let st = rule.style.clone().unwrap_or_default();
    let mut flags: u32 = 0x003F_FFFF; // every "not modified" bit set
    let has_font = st.color.is_some() || st.bold.is_some() || st.italic.is_some() || st.underline.is_some() || st.strike.is_some();
    let fill = st.fill.as_deref().filter(|f| !f.is_empty() && *f != "none").and_then(|f| pal.index(f));
    if has_font {
        flags |= 0x0400_0000;
    }
    if fill.is_some() {
        flags |= 0x2000_0000;
        flags &= !(0x0001_0000 | 0x0002_0000 | 0x0004_0000);
    }
    let mut d = Vec::new();
    w32(&mut d, flags);
    w16(&mut d, 0x8002);
    if has_font {
        let mut f = vec![0u8; 118];
        let put32 = |f: &mut Vec<u8>, at: usize, v: u32| f[at..at + 4].copy_from_slice(&v.to_le_bytes());
        put32(&mut f, 64, 0xFFFF_FFFF); // height: unchanged
        let mut opts: u32 = 0;
        let mut unmod: u32 = 0x02 | 0x08 | 0x10 | 0x80;
        if let Some(i) = st.italic {
            if i {
                opts |= 0x02;
            }
            unmod &= !0x02;
        }
        if let Some(s) = st.strike {
            if s {
                opts |= 0x80;
            }
            unmod &= !0x80;
        }
        put32(&mut f, 68, opts);
        let weight: u16 = if st.bold == Some(true) { 700 } else { 400 };
        f[72..74].copy_from_slice(&weight.to_le_bytes());
        f[76] = (st.underline == Some(true)) as u8;
        let color = st.color.as_deref().and_then(|c| pal.index(c)).map(u32::from).unwrap_or(0xFFFF_FFFF);
        put32(&mut f, 80, color);
        put32(&mut f, 88, unmod);
        put32(&mut f, 92, 1); // escapement: unchanged
        put32(&mut f, 96, if st.underline.is_some() { 0 } else { 1 });
        put32(&mut f, 100, if st.bold.is_some() { 0 } else { 1 });
        put32(&mut f, 104, 1);
        put32(&mut f, 112, 0x7FFF_FFFF);
        f[116..118].copy_from_slice(&1u16.to_le_bytes());
        d.extend_from_slice(&f);
    }
    if let Some(i) = fill {
        w16(&mut d, 1 << 10); // solid
        w16(&mut d, (i & 0x7F) | ((i & 0x7F) << 7));
    }
    d
}

/// One CONDFMT + CF pair for a rule; false when its formulas cannot be expressed in the format.
#[allow(clippy::too_many_arguments)]
pub(super) fn conditional_base(out: &mut Vec<u8>, rule: &Rule, range: &Rect, id: u16, cond: (u8, u8, String, String), fx: &Fx, ext: &mut Externs, pal: &mut Palette) -> bool {
    let (ct, op, f1, f2) = cond;
    let Some(t1) = tokens(fx, ext, &f1, false) else { return false };
    let t2 = if f2.trim().is_empty() { Vec::new() } else { tokens(fx, ext, &f2, false).unwrap_or_default() };
    let mut d = Vec::new();
    w16(&mut d, 1);
    w16(&mut d, (id << 1) | 1);
    ref8(&mut d, range);
    w16(&mut d, 1);
    ref8(&mut d, range);
    rec(out, 0x01B0, &d);
    let mut c = Vec::new();
    w8(&mut c, ct);
    w8(&mut c, op);
    w16(&mut c, t1.len() as u16);
    w16(&mut c, t2.len() as u16);
    c.extend_from_slice(&dxfn(rule, pal));
    c.extend_from_slice(&t1);
    c.extend_from_slice(&t2);
    rec(out, 0x01B1, &c);
    true
}

// ───────────────────────── hyperlinks

const STD_LINK: [u8; 16] = [0xD0, 0xC9, 0xEA, 0x79, 0xF9, 0xBA, 0xCE, 0x11, 0x8C, 0x82, 0x00, 0xAA, 0x00, 0x4B, 0xA9, 0x0B];
const URL_MONIKER: [u8; 16] = [0xE0, 0xC9, 0xEA, 0x79, 0xF9, 0xBA, 0xCE, 0x11, 0x8C, 0x82, 0x00, 0xAA, 0x00, 0x4B, 0xA9, 0x0B];

/// A hyperlink as cells and shapes keep it: a URL, or a place in the workbook (`#Sheet2!A1`).
pub(super) fn hyperlink(url: &str) -> Vec<u8> {
    let mut d = STD_LINK.to_vec();
    w32(&mut d, 2);
    let z = |s: &str| {
        let mut u = utf16(s);
        u.push(0);
        u
    };
    if let Some(place) = url.strip_prefix('#') {
        w32(&mut d, 0x08); // a location only
        let u = z(place);
        w32(&mut d, u.len() as u32);
        u.iter().for_each(|&x| w16(&mut d, x));
    } else {
        w32(&mut d, 0x03); // a moniker, absolute
        d.extend_from_slice(&URL_MONIKER);
        let u = z(url);
        w32(&mut d, (u.len() * 2) as u32);
        u.iter().for_each(|&x| w16(&mut d, x));
    }
    d
}

/// HLINK records for the cells with a link.
pub(super) fn links(out: &mut Vec<u8>, sheet: &Sheet) {
    for (&(r, c), cell) in &sheet.cells {
        let Some(url) = cell.link.as_deref().filter(|u| !u.is_empty()) else { continue };
        if r >= XLS_ROWS || c >= XLS_COLS {
            continue;
        }
        let mut d = Vec::new();
        ref8(&mut d, &Rect::new(r, c, r, c));
        d.extend_from_slice(&hyperlink(url));
        rec(out, 0x01B8, &d);
    }
}

// ───────────────────────── data validation

fn dv_string(d: &mut Vec<u8>, s: &str) {
    // An empty string is written as one NUL character, as the format asks.
    let s: String = s.chars().take(255).collect();
    long_string(d, if s.is_empty() { "\0" } else { &s });
}

fn dv_formula(d: &mut Vec<u8>, t: &[u8]) {
    w16(d, t.len() as u16);
    w16(d, 0);
    d.extend_from_slice(t);
}

/// DVAL and one DV per validation rule.
pub(super) fn validation(out: &mut Vec<u8>, sheet: &Sheet, fx: &Fx, ext: &mut Externs) {
    let mut dvs = Vec::new();
    for v in &sheet.validation {
        let Some(range) = clip(&v.range) else { continue };
        if let Some(d) = dv_record(v, &range, fx, ext) {
            dvs.push(d);
        }
    }
    if dvs.is_empty() {
        return;
    }
    let mut d = Vec::new();
    w16(&mut d, 0);
    w32(&mut d, 0);
    w32(&mut d, 0);
    w32(&mut d, 0xFFFF_FFFF);
    w32(&mut d, dvs.len() as u32);
    rec(out, 0x01B2, &d);
    for dv in dvs {
        rec(out, 0x01BE, &dv);
    }
}

fn dv_record(v: &Validation, range: &Rect, fx: &Fx, ext: &mut Externs) -> Option<Vec<u8>> {
    let kind: u32 = match v.kind.as_str() {
        "whole" => 1,
        "decimal" => 2,
        "list" => 3,
        "date" => 4,
        "time" => 5,
        "textLength" => 6,
        "custom" => 7,
        _ => 0,
    };
    let op: u32 = match v.op.as_deref().unwrap_or("between") {
        "notBetween" => 1,
        "equal" => 2,
        "notEqual" => 3,
        "greater" => 4,
        "less" => 5,
        "greaterOrEqual" => 6,
        "lessOrEqual" => 7,
        _ => 0,
    };
    let mut t1 = Vec::new();
    let mut t2 = Vec::new();
    let mut explicit = false;
    if kind == 3 {
        if !v.list.is_empty() {
            let joined = v.list.join("\0");
            if joined.encode_utf16().count() > 255 {
                return None;
            }
            explicit = true;
            w8(&mut t1, 0x17);
            super::short_string(&mut t1, &joined);
        } else {
            t1 = tokens(fx, ext, v.values.first().map(String::as_str).unwrap_or(""), true)?;
        }
    } else if kind == 7 {
        let f = v.values.first().map(|s| s.trim().trim_start_matches('=').to_string()).unwrap_or_default();
        t1 = tokens(fx, ext, &format!("={f}"), false)?;
    } else if kind != 0 {
        t1 = tokens(fx, ext, v.values.first().map(String::as_str).unwrap_or(""), false).unwrap_or_default();
        if op <= 1 {
            t2 = tokens(fx, ext, v.values.get(1).map(String::as_str).unwrap_or(""), false).unwrap_or_default();
        }
    }
    let mut flags = kind | (explicit as u32) << 7 | (v.allow_blank as u32) << 8 | op << 20;
    if !v.prompt.is_empty() {
        flags |= 1 << 18;
    }
    flags |= 1 << 19; // show the error
    let mut d = Vec::new();
    w32(&mut d, flags);
    dv_string(&mut d, "");
    dv_string(&mut d, "");
    dv_string(&mut d, &v.prompt);
    dv_string(&mut d, &v.error);
    dv_formula(&mut d, &t1);
    dv_formula(&mut d, &t2);
    w16(&mut d, 1);
    ref8(&mut d, range);
    Some(d)
}

// ───────────────────────── tab colour and allowed actions

/// SHEETEXT with the tab colour (a palette index).
pub(super) fn tab_color(out: &mut Vec<u8>, color: Option<u16>) {
    let Some(i) = color else { return };
    let mut d = Vec::new();
    w16(&mut d, 0x0862);
    w16(&mut d, 0);
    d.extend_from_slice(&[0; 8]);
    w32(&mut d, 20);
    w32(&mut d, (i & 0x7F) as u32);
    rec(out, 0x0862, &d);
}

/// FEATHEADR with the enhanced protection flags: which actions a protected sheet still allows.
pub(super) fn allowed_actions(out: &mut Vec<u8>, sheet: &Sheet) {
    let Some(p) = &sheet.protection else { return };
    let bits = [
        (p.objects, 0x0001),
        (p.scenarios, 0x0002),
        (p.format_cells, 0x0004),
        (p.format_columns, 0x0008),
        (p.format_rows, 0x0010),
        (p.insert_columns, 0x0020),
        (p.insert_rows, 0x0040),
        (p.insert_hyperlinks, 0x0080),
        (p.delete_columns, 0x0100),
        (p.delete_rows, 0x0200),
        (p.select_locked, 0x0400),
        (p.sort, 0x0800),
        (p.auto_filter, 0x1000),
        (p.pivot_tables, 0x2000),
        (p.select_unlocked, 0x4000),
    ];
    let flags: u32 = bits.iter().filter(|(on, _)| *on).map(|(_, b)| *b).sum();
    let mut d = Vec::new();
    w16(&mut d, 0x0867);
    w16(&mut d, 0);
    d.extend_from_slice(&[0; 8]);
    w16(&mut d, 2); // protection
    w8(&mut d, 1);
    w32(&mut d, 0xFFFF_FFFF);
    w32(&mut d, flags);
    rec(out, 0x0867, &d);
}
