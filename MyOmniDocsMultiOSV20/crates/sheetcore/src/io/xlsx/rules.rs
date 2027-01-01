//! Conditional formats and data validation in OOXML, with the newer parts in the extension list of the sheet.

use super::read::{border_of, font_into, fill_color, op_name, rule_value, sqref_rects, Colors};
use super::write::{argb, cv, rule_formula, StyleTable};
use super::features::NS_X14;
use crate::addr::Rect;
use crate::cf::{self, Point};
use crate::formula::{self, adjust::offset_relative};
use crate::model::{Rule, Sheet, Style, Validation};
use crate::util::{attr, child, children, xml_escape, Node};
use serde_json::json;
use std::collections::HashMap;
use std::fmt::Write as _;

const NS_XM: &str = "http://schemas.microsoft.com/office/excel/2006/main";
/// The extension of a rule that names its newer part, and the list of those parts.
const URI_ID: &str = "{B025F937-C7B1-47D3-B67F-A62EFF666E3E}";
const URI_RULES: &str = "{78C0D931-6437-407d-A8EE-F0AAD7539E65}";
const URI_CHECKS: &str = "{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}";
/// The icon sets only the newer part knows.
const NEW_SETS: [&str; 3] = ["3Stars", "3Triangles", "5Boxes"];
const PERIODS: [&str; 10] = ["today", "yesterday", "tomorrow", "last7Days", "thisWeek", "lastWeek", "nextWeek", "thisMonth", "lastMonth", "nextMonth"];

fn on(n: Node, k: &str, usual: bool) -> bool {
    attr(n, k).map_or(usual, |v| v == "1" || v == "true")
}

// ───────────────────────── reading

fn points_of(node: Node) -> Vec<Point> {
    children(node, "cfvo")
        .map(|c| {
            let kind = match attr(c, "type").unwrap_or("num") {
                "autoMin" | "autoMax" => "auto",
                k => k,
            };
            let raw = attr(c, "val").or_else(|| child(c, "f").and_then(|f| f.text())).unwrap_or("");
            let value = match kind {
                "min" | "max" | "auto" => String::new(),
                _ if raw.is_empty() || raw.parse::<f64>().is_ok() => raw.to_string(),
                _ => format!("={raw}"),
            };
            Point { kind: if kind == "formula" { "num" } else { kind }.into(), value, gte: on(c, "gte", true) }
        })
        .collect()
}

fn icons_into(r: &mut Rule, n: Node) {
    let set = attr(n, "iconSet").unwrap_or("3TrafficLights1");
    r.extra.insert("iconSet".into(), json!(set));
    if on(n, "reverse", false) {
        r.extra.insert("reverse".into(), json!(true));
    }
    if !on(n, "showValue", true) {
        r.extra.insert("only".into(), json!(true));
    }
    let own: Vec<(String, u32)> = children(n, "cfIcon").map(|i| (attr(i, "iconSet").unwrap_or("NoIcons").to_string(), attr(i, "iconId").and_then(|v| v.parse().ok()).unwrap_or(0))).collect();
    if !own.is_empty() {
        r.extra.insert("own".into(), json!(own));
    }
    cf::set_points(r, points_of(n));
}

/// A rule element (old or new) without its areas.
fn rule_of(rule: Node, style: Option<Style>, colors: &Colors) -> Option<Rule> {
    let formulas: Vec<String> = children(rule, "formula").chain(children(rule, "f")).map(|f| f.text().unwrap_or("").to_string()).collect();
    let mut r = Rule { style, ..Default::default() };
    let first = || formulas.first().map(|f| format!("={f}")).unwrap_or_default();
    match attr(rule, "type").unwrap_or("") {
        "cellIs" => {
            r.kind = "cellIs".into();
            r.op = Some(op_name(attr(rule, "operator").unwrap_or("equal")).into());
            r.values = formulas.iter().map(|f| rule_value(f)).collect();
        }
        "expression" => {
            r.kind = "expression".into();
            r.values = vec![first()];
        }
        "colorScale" => {
            r.kind = "colorScale".into();
            let cs = child(rule, "colorScale")?;
            r.colors = children(cs, "color").filter_map(|c| colors.of(Some(c))).collect();
            cf::set_points(&mut r, points_of(cs));
        }
        "dataBar" => {
            r.kind = "dataBar".into();
            let db = child(rule, "dataBar")?;
            r.colors = children(db, "color").chain(children(db, "fillColor")).filter_map(|c| colors.of(Some(c))).collect();
            if !on(db, "showValue", true) {
                r.extra.insert("only".into(), json!(true));
            }
            cf::set_points(&mut r, points_of(db));
        }
        "iconSet" => {
            r.kind = "iconSet".into();
            icons_into(&mut r, child(rule, "iconSet")?);
        }
        "top10" => {
            r.kind = if on(rule, "bottom", false) { "bottom" } else { "top" }.into();
            r.rank = attr(rule, "rank").and_then(|v| v.parse().ok());
            r.percent = on(rule, "percent", false).then_some(true);
        }
        "aboveAverage" => {
            r.kind = if on(rule, "aboveAverage", true) { "aboveAverage" } else { "belowAverage" }.into();
            if on(rule, "equalAverage", false) {
                r.extra.insert("equal".into(), json!(true));
            }
            if let Some(n) = attr(rule, "stdDev").and_then(|v| v.parse::<u32>().ok()).filter(|n| *n > 0) {
                r.extra.insert("stdDev".into(), json!(n));
            }
        }
        "duplicateValues" => r.kind = "duplicate".into(),
        "uniqueValues" => r.kind = "unique".into(),
        k @ ("containsText" | "notContainsText" | "beginsWith" | "endsWith") => {
            r.kind = "textContains".into();
            if k != "containsText" {
                r.op = Some(if k == "notContainsText" { "notContains" } else { k }.into());
            }
            r.values = vec![match attr(rule, "text") {
                Some(t) => t.to_string(),
                None => cf::searched(&first()).unwrap_or_default(),
            }];
        }
        "timePeriod" => {
            r.kind = "date".into();
            r.op = Some(attr(rule, "timePeriod").unwrap_or("today").into());
        }
        "containsBlanks" => r.kind = "blank".into(),
        "notContainsBlanks" => r.kind = "notBlank".into(),
        "containsErrors" => r.kind = "error".into(),
        "notContainsErrors" => r.kind = "notError".into(),
        _ => return None,
    }
    if on(rule, "stopIfTrue", false) {
        r.extra.insert("stopIfTrue".into(), json!(true));
    }
    Some(r)
}

fn placed(mut r: Rule, sqref: &str) -> Option<Rule> {
    let mut areas = sqref_rects(sqref);
    if areas.is_empty() {
        return None;
    }
    r.range = areas.remove(0);
    r.also = areas;
    Some(r)
}

/// The look inside a newer rule.
fn dxf_of(d: Node, colors: &Colors) -> Style {
    let mut s = Style::default();
    if let Some(f) = child(d, "font") {
        font_into(&mut s, f, None, colors);
    }
    s.fill = child(d, "fill").and_then(|f| fill_color(f, colors, true));
    s.num_fmt = child(d, "numFmt").and_then(|n| attr(n, "formatCode")).map(String::from);
    s.border = child(d, "border").and_then(|b| border_of(b, colors));
    s
}

/// The extension elements of a sheet with this uri.
fn ext<'a, 'b>(ws: Node<'a, 'b>, uri: &'a str) -> impl Iterator<Item = Node<'a, 'b>> {
    child(ws, "extLst").into_iter().flat_map(|l| children(l, "ext")).filter(move |e| attr(*e, "uri").is_some_and(|u| u.eq_ignore_ascii_case(uri)))
}

pub(super) fn read_conditional(ws: Node, dxfs: &[Style], colors: &Colors, sheet: &mut Sheet) {
    let mut list: Vec<(i64, Rule)> = Vec::new();
    let mut named: HashMap<String, usize> = HashMap::new();
    let priority = |n: Node| attr(n, "priority").and_then(|p| p.parse::<i64>().ok());
    for node in children(ws, "conditionalFormatting") {
        for rule in children(node, "cfRule") {
            let style = attr(rule, "dxfId").and_then(|d| d.parse::<usize>().ok()).and_then(|d| dxfs.get(d).cloned());
            let Some(r) = rule_of(rule, style, colors).and_then(|r| placed(r, attr(node, "sqref").unwrap_or(""))) else { continue };
            let id = child(rule, "extLst").and_then(|l| l.descendants().find(|n| n.tag_name().name() == "id")).and_then(|n| n.text());
            if let Some(id) = id {
                named.insert(id.trim().to_uppercase(), list.len());
            }
            list.push((priority(rule).unwrap_or(0), r));
        }
    }
    let last = list.iter().map(|x| x.0).max().unwrap_or(0);
    for node in ext(ws, URI_RULES).flat_map(|e| children(e, "conditionalFormattings")).flat_map(|c| children(c, "conditionalFormatting")) {
        for rule in children(node, "cfRule") {
            let id = attr(rule, "id").unwrap_or("").to_uppercase();
            if let (Some(i), Some(db)) = (named.get(&id), child(rule, "dataBar")) {
                bar_into(&mut list[*i].1, db, colors);
                continue;
            }
            let style = child(rule, "dxf").map(|d| dxf_of(d, colors));
            if let Some(r) = rule_of(rule, style, colors).and_then(|r| placed(r, child(node, "sqref").and_then(|s| s.text()).unwrap_or(""))) {
                list.push((priority(rule).unwrap_or(last + 1), r));
            }
        }
    }
    list.sort_by_key(|(p, _)| *p);
    sheet.conditional = list.into_iter().map(|(_, r)| r).collect();
}

/// The newer description of a data bar.
fn bar_into(r: &mut Rule, db: Node, colors: &Colors) {
    r.extra.remove("points");
    cf::set_points(r, points_of(db));
    let color = |k: &str| child(db, k).and_then(|c| colors.of(Some(c)));
    let mut set = |k: &str, v: serde_json::Value| {
        r.extra.insert(k.into(), v);
    };
    if !on(db, "gradient", true) {
        set("solid", json!(true));
    }
    let main = r.colors.first().cloned().unwrap_or_default();
    let border = on(db, "border", false).then(|| color("borderColor").unwrap_or_else(|| main.clone()));
    if let Some(b) = &border {
        set("border", json!(b));
    }
    let negative = if on(db, "negativeBarColorSameAsPositive", false) { Some(main) } else { color("negativeFillColor") };
    if let Some(c) = negative.filter(|c| c != "#ff0000") {
        set("negColor", json!(c));
    }
    if let Some(c) = color("negativeBorderColor").filter(|c| !on(db, "negativeBarBorderColorSameAsPositive", true) && border.as_ref() != Some(c)) {
        set("negBorder", json!(c));
    }
    if let Some(c) = color("axisColor").filter(|c| c != "#000000") {
        set("axisColor", json!(c));
    }
    if let Some(a) = attr(db, "axisPosition").filter(|a| matches!(*a, "middle" | "none")) {
        set("axis", json!(a));
    }
    if attr(db, "direction") == Some("rightToLeft") {
        set("dir", json!("rtl"));
    }
}

fn validation_of(node: Node) -> Vec<Validation> {
    let text = |k: &str| attr(node, k).unwrap_or("").to_string();
    let mut v = Validation { kind: text("type"), allow_blank: on(node, "allowBlank", false), prompt: text("prompt"), error: text("error"), ..Default::default() };
    if v.kind.is_empty() || v.kind == "none" {
        if v.prompt.is_empty() {
            return Vec::new();
        }
        v.kind = "any".into();
    }
    for k in ["promptTitle", "errorTitle", "errorStyle"] {
        if let Some(t) = attr(node, k).filter(|t| !t.is_empty() && *t != "stop") {
            v.extra.insert(k.into(), json!(t));
        }
    }
    for (k, is) in [("noDropdown", on(node, "showDropDown", false)), ("noError", !on(node, "showErrorMessage", false)), ("noPrompt", !v.prompt.is_empty() && !on(node, "showInputMessage", false))] {
        if is {
            v.extra.insert(k.into(), json!(true));
        }
    }
    let part = |k: &str| child(node, k).and_then(|f| child(f, "f").unwrap_or(f).text()).map(String::from);
    let f1 = part("formula1").unwrap_or_default();
    match v.kind.as_str() {
        "any" => {}
        "list" if f1.len() >= 2 && f1.starts_with('"') && f1.ends_with('"') => v.list = f1[1..f1.len() - 1].replace("\"\"", "\"").split(',').map(|s| s.trim().to_string()).collect(),
        "list" | "custom" => v.values = vec![format!("={f1}")],
        _ => {
            v.op = Some(op_name(attr(node, "operator").unwrap_or("between")).into());
            v.values.push(rule_value(&f1));
            v.values.extend(part("formula2").map(|f| rule_value(&f)));
        }
    }
    let sqref = child(node, "sqref").and_then(|s| s.text()).or_else(|| attr(node, "sqref")).unwrap_or("");
    split(v, &sqref_rects(sqref))
}

/// One rule for each area; formulas are written for the first cell of the first one.
pub(crate) fn split(v: Validation, areas: &[Rect]) -> Vec<Validation> {
    let Some(home) = areas.first() else { return Vec::new() };
    areas
        .iter()
        .map(|a| {
            let mut x = Validation { range: *a, ..v.clone() };
            for t in &mut x.values {
                if let Some(Ok(mut e)) = t.strip_prefix('=').map(formula::parse).filter(|_| a != home) {
                    if offset_relative(&mut e, a.r1 as i64 - home.r1 as i64, a.c1 as i64 - home.c1 as i64) {
                        *t = format!("={}", formula::print(&e));
                    }
                }
            }
            x
        })
        .collect()
}

pub(super) fn read_validation(ws: Node, sheet: &mut Sheet) {
    let own = child(ws, "dataValidations").into_iter().flat_map(|d| children(d, "dataValidation"));
    let newer = ext(ws, URI_CHECKS).flat_map(|e| children(e, "dataValidations")).flat_map(|d| children(d, "dataValidation"));
    for d in own.chain(newer) {
        sheet.validation.extend(validation_of(d));
    }
}

// ───────────────────────── writing

fn sqref(r: &Rule) -> String {
    r.areas().map(|a| a.a1()).collect::<Vec<_>>().join(" ")
}

fn cfvo(p: &Point, low: bool) -> String {
    let kind = match p.kind.as_str() {
        "auto" => if low { "min" } else { "max" },
        "num" if p.value.starts_with('=') => "formula",
        k => k,
    };
    let mut x = format!("<cfvo type=\"{kind}\"");
    if !matches!(kind, "min" | "max") {
        let v = p.value.trim_start_matches('=');
        let _ = write!(x, " val=\"{}\"", xml_escape(if v.is_empty() { "0" } else { v }));
    }
    if !p.gte {
        x.push_str(" gte=\"0\"");
    }
    x + "/>"
}

fn new_cfvo(p: &Point, low: bool) -> String {
    let kind = match p.kind.as_str() {
        "auto" => if low { "autoMin" } else { "autoMax" },
        "num" if p.value.starts_with('=') => "formula",
        k => k,
    };
    let gte = if p.gte { "" } else { " gte=\"0\"" };
    if matches!(kind, "min" | "max" | "autoMin" | "autoMax") {
        return format!("<x14:cfvo type=\"{kind}\"{gte}/>");
    }
    let v = p.value.trim_start_matches('=');
    format!("<x14:cfvo type=\"{kind}\"{gte}><xm:f>{}</xm:f></x14:cfvo>", xml_escape(if v.is_empty() { "0" } else { v }))
}

/// A rule as its old element, and the part of it that goes to the extension list.
fn rule_xml(rule: &Rule, priority: usize, id: &str, styles: &mut StyleTable) -> (String, String) {
    let mut head = rule.style.as_ref().map(|s| format!(" dxfId=\"{}\"", styles.add_dxf(s))).unwrap_or_default();
    let _ = write!(head, " priority=\"{priority}\"");
    if cf::flag(rule, "stopIfTrue") {
        head.push_str(" stopIfTrue=\"1\"");
    }
    let color = |c: &str| format!("<color rgb=\"{}\"/>", argb(c));
    let points = cf::points(rule);
    let list: String = points.iter().enumerate().map(|(i, p)| cfvo(p, i == 0)).collect();
    let only = if cf::flag(rule, "only") { " showValue=\"0\"" } else { "" };
    let formula = || cf::formula_of(rule).map(|f| format!("<formula>{}</formula>", xml_escape(&f))).unwrap_or_default();
    let wrap = |body: String| format!("<x14:conditionalFormatting xmlns:xm=\"{NS_XM}\">{body}<xm:sqref>{}</xm:sqref></x14:conditionalFormatting>", sqref(rule));
    let kind = rule.kind.as_str();
    let mut newer = String::new();
    let x = match kind {
        "cellIs" => {
            let op = cv(rule.op.as_deref().unwrap_or("equal"));
            let n = if op.contains("etween") { 2 } else { 1 };
            let f: String = rule.values.iter().take(n).map(|v| format!("<formula>{}</formula>", xml_escape(&rule_formula(v)))).collect();
            format!("<cfRule type=\"cellIs\"{head} operator=\"{op}\">{f}</cfRule>")
        }
        "colorScale" => {
            let usual = ["#f8696b".to_string(), "#ffeb84".into(), "#63be7b".into()];
            let colors: &[String] = if rule.colors.len() >= 2 { &rule.colors } else { &usual };
            let cols: String = colors.iter().take(3).map(|c| color(c)).collect();
            format!("<cfRule type=\"colorScale\" priority=\"{priority}\"><colorScale>{list}{cols}</colorScale></cfRule>")
        }
        "dataBar" => {
            let main = rule.colors.first().map_or("#638ec6", |c| c);
            let word = |k: &str| cf::word(rule, k);
            let mut b = String::from("<x14:dataBar minLength=\"0\" maxLength=\"100\"");
            if word("border").is_some() {
                b.push_str(" border=\"1\"");
            }
            if cf::flag(rule, "solid") {
                b.push_str(" gradient=\"0\"");
            }
            if word("dir") == Some("rtl") {
                b.push_str(" direction=\"rightToLeft\"");
            }
            if word("negBorder").is_some() {
                b.push_str(" negativeBarBorderColorSameAsPositive=\"0\"");
            }
            if let Some(a) = word("axis").filter(|a| matches!(*a, "middle" | "none")) {
                let _ = write!(b, " axisPosition=\"{a}\"");
            }
            b.push('>');
            for (i, p) in points.iter().enumerate() {
                b.push_str(&new_cfvo(p, i == 0));
            }
            for (k, name) in [("border", "borderColor"), ("negColor", "negativeFillColor"), ("negBorder", "negativeBorderColor"), ("axisColor", "axisColor")] {
                let usual = match k {
                    "negColor" => Some("#ff0000"),
                    "axisColor" if word("axis") != Some("none") => Some("#000000"),
                    _ => None,
                };
                if let Some(c) = word(k).or(usual) {
                    let _ = write!(b, "<x14:{name} rgb=\"{}\"/>", argb(c));
                }
            }
            newer = wrap(format!("<x14:cfRule type=\"dataBar\" id=\"{id}\">{b}</x14:dataBar></x14:cfRule>"));
            format!(
                "<cfRule type=\"dataBar\" priority=\"{priority}\"><dataBar{only}>{list}{}</dataBar><extLst><ext uri=\"{URI_ID}\" xmlns:x14=\"{NS_X14}\"><x14:id>{id}</x14:id></ext></extLst></cfRule>",
                color(main)
            )
        }
        "iconSet" => {
            let set = cf::icon_set(rule);
            let own: Vec<(String, u32)> = rule.extra.get("own").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
            let reverse = if cf::flag(rule, "reverse") { " reverse=\"1\"" } else { "" };
            if NEW_SETS.contains(&set) || !own.is_empty() {
                let custom = if own.is_empty() { "" } else { " custom=\"1\"" };
                let mut b = format!("<x14:cfRule type=\"iconSet\" priority=\"{priority}\" id=\"{id}\"><x14:iconSet iconSet=\"{set}\"{only}{reverse}{custom}>");
                b.extend(points.iter().map(|p| new_cfvo(p, false)));
                for (s, i) in &own {
                    let _ = write!(b, "<x14:cfIcon iconSet=\"{}\" iconId=\"{i}\"/>", xml_escape(s));
                }
                newer = wrap(b + "</x14:iconSet></x14:cfRule>");
                String::new()
            } else {
                format!("<cfRule type=\"iconSet\" priority=\"{priority}\"><iconSet iconSet=\"{set}\"{only}{reverse}>{list}</iconSet></cfRule>")
            }
        }
        "top" | "bottom" => format!(
            "<cfRule type=\"top10\"{head} rank=\"{}\"{}{}/>",
            rule.rank.unwrap_or(10.0) as i64,
            if rule.percent == Some(true) { " percent=\"1\"" } else { "" },
            if kind == "bottom" { " bottom=\"1\"" } else { "" }
        ),
        "aboveAverage" | "belowAverage" => {
            let dev = rule.extra.get("stdDev").and_then(|v| v.as_u64()).map(|n| format!(" stdDev=\"{n}\"")).unwrap_or_default();
            format!("<cfRule type=\"aboveAverage\"{head}{}{}{dev}/>", if kind == "belowAverage" { " aboveAverage=\"0\"" } else { "" }, if cf::flag(rule, "equal") { " equalAverage=\"1\"" } else { "" })
        }
        "duplicate" => format!("<cfRule type=\"duplicateValues\"{head}/>"),
        "unique" => format!("<cfRule type=\"uniqueValues\"{head}/>"),
        "textContains" => {
            let (ty, op) = match rule.op.as_deref() {
                Some("notContains") => ("notContainsText", "notContains"),
                Some("beginsWith") => ("beginsWith", "beginsWith"),
                Some("endsWith") => ("endsWith", "endsWith"),
                _ => ("containsText", "containsText"),
            };
            let text = rule.values.first().filter(|t| !t.starts_with('=')).map(|t| format!(" text=\"{}\"", xml_escape(t))).unwrap_or_default();
            format!("<cfRule type=\"{ty}\"{head} operator=\"{op}\"{text}>{}</cfRule>", formula())
        }
        "date" if rule.op.as_deref().is_some_and(|o| PERIODS.contains(&o)) => format!("<cfRule type=\"timePeriod\"{head} timePeriod=\"{}\">{}</cfRule>", rule.op.as_deref().unwrap_or(""), formula()),
        "blank" => format!("<cfRule type=\"containsBlanks\"{head}>{}</cfRule>", formula()),
        "notBlank" => format!("<cfRule type=\"notContainsBlanks\"{head}>{}</cfRule>", formula()),
        "error" => format!("<cfRule type=\"containsErrors\"{head}>{}</cfRule>", formula()),
        "notError" => format!("<cfRule type=\"notContainsErrors\"{head}>{}</cfRule>", formula()),
        "expression" | "date" if !formula().is_empty() => format!("<cfRule type=\"expression\"{head}>{}</cfRule>", formula()),
        _ => String::new(),
    };
    (x, newer)
}

/// The conditionalFormatting elements of a sheet, and their part of the extension list.
pub(super) fn conditional_xml(sheet: &Sheet, si: usize, styles: &mut StyleTable) -> (String, String) {
    let (mut x, mut newer) = (String::new(), String::new());
    for (i, rule) in sheet.conditional.iter().enumerate() {
        let id = format!("{{{:08X}-0000-4000-8000-{:012X}}}", 0x5A00_0000u32 + si as u32, i + 1);
        let (old, new) = rule_xml(rule, i + 1, &id, styles);
        if !old.is_empty() {
            let _ = write!(x, "<conditionalFormatting sqref=\"{}\">{old}</conditionalFormatting>", sqref(rule));
        }
        newer.push_str(&new);
    }
    if !newer.is_empty() {
        newer = format!("<ext uri=\"{URI_RULES}\" xmlns:x14=\"{NS_X14}\"><x14:conditionalFormattings>{newer}</x14:conditionalFormattings></ext>");
    }
    (x, newer)
}

pub(super) fn validation_xml(v: &Validation) -> String {
    let kind = match v.kind.as_str() {
        "list" | "whole" | "decimal" | "date" | "time" | "textLength" | "custom" => v.kind.as_str(),
        _ if v.prompt.is_empty() => return String::new(),
        _ => "none",
    };
    let is = |k: &str| crate::validity::flag(v, k);
    let mut x = String::from("<dataValidation");
    if kind != "none" {
        let _ = write!(x, " type=\"{kind}\"");
    }
    let word = |k: &str| v.extra.get(k).and_then(|x| x.as_str()).unwrap_or("");
    if matches!(word("errorStyle"), "warning" | "information") {
        let _ = write!(x, " errorStyle=\"{}\"", word("errorStyle"));
    }
    if v.allow_blank {
        x.push_str(" allowBlank=\"1\"");
    }
    let op = v.op.as_deref().map(cv).unwrap_or("between");
    if !matches!(kind, "list" | "custom" | "none") && op != "between" {
        let _ = write!(x, " operator=\"{op}\"");
    }
    if is("noDropdown") {
        x.push_str(" showDropDown=\"1\"");
    }
    if !is("noPrompt") {
        x.push_str(" showInputMessage=\"1\"");
    }
    if !is("noError") {
        x.push_str(" showErrorMessage=\"1\"");
    }
    for (k, t) in [("errorTitle", word("errorTitle")), ("error", &v.error), ("promptTitle", word("promptTitle")), ("prompt", &v.prompt)] {
        if !t.is_empty() {
            let _ = write!(x, " {k}=\"{}\"", xml_escape(t));
        }
    }
    let _ = write!(x, " sqref=\"{}\">", v.range.a1());
    let bare = || v.values.first().map(|s| s.strip_prefix('=').unwrap_or(s).to_string()).unwrap_or_default();
    let mut f = |k: &str, t: &str| {
        let _ = write!(x, "<{k}>{}</{k}>", xml_escape(t));
    };
    match kind {
        "none" => {}
        "list" if !v.list.is_empty() => f("formula1", &format!("\"{}\"", v.list.join(",").replace('"', "\"\""))),
        "list" | "custom" => f("formula1", &bare()),
        _ => {
            if let Some(a) = v.values.first() {
                f("formula1", &rule_formula(a));
            }
            if let Some(b) = v.values.get(1).filter(|_| op.contains("etween")) {
                f("formula2", &rule_formula(b));
            }
        }
    }
    x + "</dataValidation>"
}

#[cfg(test)]
mod tests {
    use crate::{io, Workbook};
    use serde_json::{json, Value as Json};

    fn book(kind: &str, rules: Vec<Json>) -> Workbook {
        let mut wb = Workbook::new("en");
        let mut ops: Vec<Json> = (0..6).map(|r| json!({"op":"set","sheet":0,"r":r,"c":0,"input":(r * 7).to_string()})).collect();
        ops.extend(rules.into_iter().map(|r| json!({"op":kind,"sheet":0,"index":null,"rule":r})));
        crate::ops::apply(&mut wb, &ops).unwrap();
        wb
    }

    fn rules() -> Vec<Json> {
        let range = json!({"r1":0,"c1":0,"r2":5,"c2":0});
        let style = json!({"bold":true,"fill":"#ffc7ce"});
        let mut list = vec![
            json!({"type":"cellIs","op":"between","values":["1","=$A$3"],"style":style,"stopIfTrue":true}),
            json!({"type":"textContains","op":"beginsWith","values":["1"],"style":style}),
            json!({"type":"textContains","op":"notContains","values":["=$A$2"],"style":style}),
            json!({"type":"date","op":"last7Days","values":[],"style":style}),
            json!({"type":"error","values":[],"style":style}),
            json!({"type":"aboveAverage","values":[],"style":style,"equal":true}),
            json!({"type":"belowAverage","values":[],"style":style,"stdDev":2}),
            json!({"type":"colorScale","values":[],"colors":["#000000","#ffffff"],"points":[{"type":"num","value":"2"},{"type":"percentile","value":"90"}]}),
            json!({"type":"dataBar","values":[],"colors":["#112233"],"solid":true,"border":"#445566","negColor":"#00ff00","axis":"middle","dir":"rtl","only":true,"points":[{"type":"num","value":"-5"},{"type":"max"}]}),
            json!({"type":"iconSet","values":[],"iconSet":"4Arrows","reverse":true,"only":true,"points":[{"type":"percent","value":"0"},{"type":"num","value":"=$A$2","gte":false},{"type":"num","value":"20"},{"type":"percentile","value":"80"}]}),
            json!({"type":"iconSet","values":[],"iconSet":"3Stars"}),
            json!({"type":"iconSet","values":[],"iconSet":"3Arrows","own":[["3Flags",0],["NoIcons",0],["5Boxes",4]]}),
        ];
        for r in &mut list {
            r["range"] = range.clone();
        }
        list[0]["also"] = json!([{"r1":0,"c1":2,"r2":5,"c2":3}]);
        list
    }

    #[test]
    fn rules_come_back_from_every_file() {
        let wb = book("conditional", rules());
        let want = &wb.doc.sheets[0].conditional;
        for back in [io::xlsx::read(&io::xlsx::write(&wb).unwrap()), io::read_xls(&io::xls_write::write(&wb).unwrap()), io::ods::read(&io::ods::write(&wb).unwrap())] {
            for (a, b) in want.iter().zip(&back.unwrap().doc.sheets[0].conditional) {
                assert_eq!(a, b);
            }
        }
    }

    #[test]
    fn checks_come_back_from_every_file() {
        let range = json!({"r1":0,"c1":0,"r2":5,"c2":0});
        let wb = book("validation", vec![
            json!({"range":range,"type":"whole","op":"greater","values":["=$B$1"],"allowBlank":true,"prompt":"p","promptTitle":"pt","error":"e","errorTitle":"et","errorStyle":"warning"}),
            json!({"range":range,"type":"list","values":[],"list":["a","b"],"noDropdown":true,"noError":true}),
            json!({"range":range,"type":"any","values":[],"prompt":"only a note"}),
        ]);
        let want = &wb.doc.sheets[0].validation;
        for back in [io::xlsx::read(&io::xlsx::write(&wb).unwrap()), io::read_xls(&io::xls_write::write(&wb).unwrap()), io::ods::read(&io::ods::write(&wb).unwrap())] {
            assert_eq!(&back.unwrap().doc.sheets[0].validation, want);
        }
    }
}
