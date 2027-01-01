//! Conditional formats, data validation and filter criteria in OpenDocument: validation and filters in the
//! elements of the standard, conditional formats in the extension other programs of the format read and write.
//! What these cannot say is kept beside them as `ods_extras` and `ods_tables` keep the rest.

use super::ods_features::{of_range, read_range};
use super::ods_formula::{from_openformula, to_openformula};
use super::xlsx::rules::split;
use crate::addr::Rect;
use crate::cf::{self, Point};
use crate::formula;
use crate::model::{Rule, Sheet, Style, Validation};
use crate::util::{attr, child, children, xml_escape, Node};
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;

/// The names of the styles conditional formats use begin with this.
pub(crate) const STYLE: &str = "omni_rule_";

/// A value of a rule as an expression of the format, without its `of:=`.
fn expr(v: &str) -> String {
    let text = match v.strip_prefix('=') {
        Some(f) => f.to_string(),
        None => match crate::numfmt::parse_number_text(v, 2000) {
            Some((n, _)) => crate::value::num_text(n),
            None => format!("\"{}\"", v.replace('"', "\"\"")),
        },
    };
    match formula::parse(&text) {
        Ok(e) => to_openformula(&e).trim_start_matches("of:").trim_start_matches('=').to_string(),
        Err(_) => text,
    }
}

/// And back: a number or a text as it is typed, anything else as a formula.
fn value(t: &str) -> String {
    let t = t.trim();
    if t.parse::<f64>().is_ok() {
        return t.to_string();
    }
    if let Some(s) = t.strip_prefix('"').and_then(|s| s.strip_suffix('"')).filter(|s| !s.replace("\"\"", "").contains('"')) {
        return s.replace("\"\"", "\"");
    }
    let f = from_openformula(&format!("of:={t}"));
    format!("={}", f.trim_start_matches('='))
}

/// The arguments between the outer parentheses of `name(…)`.
fn arguments<'a>(t: &'a str, name: &str) -> Option<Vec<&'a str>> {
    let body = t.trim().strip_prefix(name)?.trim_start().strip_prefix('(')?.trim_end().strip_suffix(')')?;
    let (mut out, mut depth, mut quoted, mut from) = (Vec::new(), 0, false, 0);
    for (i, c) in body.char_indices() {
        match c {
            '"' => quoted = !quoted,
            '(' | '[' | '{' if !quoted => depth += 1,
            ')' | ']' | '}' if !quoted => depth -= 1,
            ',' | ';' if !quoted && depth == 0 => {
                out.push(body[from..i].trim());
                from = i + 1;
            }
            _ => {}
        }
    }
    out.push(body[from..].trim());
    Some(out)
}

const SIGNS: [(&str, &str); 6] = [(">=", "greaterOrEqual"), ("<=", "lessOrEqual"), ("!=", "notEqual"), ("<", "less"), (">", "greater"), ("=", "equal")];

fn sign(op: &str) -> &'static str {
    let op = match op {
        "greaterThan" => "greater",
        "lessThan" => "less",
        "greaterThanOrEqual" => "greaterOrEqual",
        "lessThanOrEqual" => "lessOrEqual",
        o => o,
    };
    SIGNS.iter().find(|s| s.1 == op).map_or("=", |s| s.0)
}

// ───────────────────────── validation

/// The content-validations element of a workbook; the rules are named by sheet and place.
pub(crate) fn validations_xml(sheets: &[std::sync::Arc<Sheet>]) -> String {
    let mut x = String::new();
    for (si, s) in sheets.iter().enumerate() {
        for (i, v) in s.validation.iter().enumerate() {
            let word = |k: &str| v.extra.get(k).and_then(Json::as_str).unwrap_or("");
            let is = |k: &str| crate::validity::flag(v, k);
            let a = v.values.first().map(|t| expr(t)).unwrap_or_else(|| "0".into());
            let b = v.values.get(1).map(|t| expr(t)).unwrap_or_else(|| a.clone());
            let op = v.op.as_deref().unwrap_or("between");
            let test = |what: &str| match op {
                "between" => format!("{what}-is-between({a},{b})"),
                "notBetween" => format!("{what}-is-not-between({a},{b})"),
                _ => format!("{what}(){}{a}", sign(op)),
            };
            let typed = |kind: &str| format!("cell-content-is-{kind}() and {}", test("cell-content"));
            let condition = match v.kind.as_str() {
                "whole" => typed("whole-number"),
                "decimal" => typed("decimal-number"),
                "date" => typed("date"),
                "time" => typed("time"),
                "textLength" => test("cell-content-text-length"),
                "custom" => format!("is-true-formula({a})"),
                "list" if !v.list.is_empty() => format!("cell-content-is-in-list({})", v.list.iter().map(|t| format!("\"{}\"", t.replace('"', "\"\""))).collect::<Vec<_>>().join(";")),
                "list" => format!("cell-content-is-in-list({a})"),
                _ => String::new(),
            };
            let _ = write!(x, "<table:content-validation table:name=\"{}\"", name(si, i));
            if !condition.is_empty() {
                let _ = write!(x, " table:condition=\"of:{}\"", xml_escape(&condition));
            }
            let _ = write!(x, " table:allow-empty-cell=\"{}\" table:base-cell-address=\"{}\"", v.allow_blank, xml_escape(&of_range(&s.name, Rect::cell(v.range.r1, v.range.c1))));
            if v.kind == "list" {
                let _ = write!(x, " table:display-list=\"{}\"", if is("noDropdown") { "none" } else { "unsorted" });
            }
            x.push('>');
            for (tag, title, text, off, more) in [
                ("help-message", word("promptTitle"), &v.prompt, is("noPrompt") || v.prompt.is_empty(), String::new()),
                ("error-message", word("errorTitle"), &v.error, is("noError"), format!(" table:message-type=\"{}\"", Some(word("errorStyle")).filter(|s| !s.is_empty()).unwrap_or("stop"))),
            ] {
                let _ = write!(x, "<table:{tag}{more} table:title=\"{}\" table:display=\"{}\">", xml_escape(title), !off);
                for line in text.lines() {
                    let _ = write!(x, "<text:p>{}</text:p>", xml_escape(line));
                }
                let _ = write!(x, "</table:{tag}>");
            }
            x.push_str("</table:content-validation>");
        }
    }
    if x.is_empty() { x } else { format!("<table:content-validations>{x}</table:content-validations>") }
}

fn name(si: usize, i: usize) -> String {
    format!("val{}_{}", si + 1, i + 1)
}

/// The attribute of a cell whose rule this is.
pub(crate) fn check_attr(si: usize, rule: Option<usize>) -> String {
    rule.map(|i| format!(" table:content-validation-name=\"{}\"", name(si, i))).unwrap_or_default()
}

/// The rules of a file by name, each without its place.
pub(crate) fn read_validations(root: Node) -> HashMap<String, Validation> {
    let mut out = HashMap::new();
    for d in root.descendants().filter(|n| n.is_element() && n.tag_name().name() == "content-validation") {
        let Some(name) = attr(d, "name") else { continue };
        let mut v = Validation { kind: "any".into(), allow_blank: attr(d, "allow-empty-cell") != Some("false"), ..Default::default() };
        let cond = attr(d, "condition").unwrap_or("").trim();
        let cond = cond.strip_prefix("of:").or_else(|| cond.strip_prefix("oooc:")).unwrap_or(cond).trim();
        let (first, rest) = cond.split_once(" and ").map_or((cond, ""), |(a, b)| (a.trim(), b.trim()));
        let test = if rest.is_empty() { first } else { rest };
        let compare = |v: &mut Validation, what: &str| {
            for (word, op) in [("-is-between", "between"), ("-is-not-between", "notBetween")] {
                if let Some(a) = arguments(test, &format!("{what}{word}")) {
                    v.op = Some(op.into());
                    v.values = a.iter().take(2).map(|t| value(t)).collect();
                    return;
                }
            }
            let Some(t) = test.strip_prefix(what).map(|t| t.trim_start().trim_start_matches("()").trim_start()) else { return };
            if let Some((s, op)) = SIGNS.iter().find(|s| t.starts_with(s.0)) {
                v.op = Some(op.to_string());
                v.values = vec![value(&t[s.len()..])];
            }
        };
        let kind = match first.split('(').next().unwrap_or("").trim() {
            "cell-content-is-whole-number" => "whole",
            "cell-content-is-decimal-number" => "decimal",
            "cell-content-is-date" => "date",
            "cell-content-is-time" => "time",
            k if k.starts_with("cell-content-text-length") => "textLength",
            "is-true-formula" => "custom",
            "cell-content-is-in-list" => "list",
            _ => "any",
        };
        v.kind = kind.into();
        match kind {
            "whole" | "decimal" | "date" | "time" => compare(&mut v, "cell-content"),
            "textLength" => compare(&mut v, "cell-content-text-length"),
            "custom" => v.values = arguments(first, "is-true-formula").map(|a| vec![format!("={}", value(&a.join(";")).trim_start_matches('='))]).unwrap_or_default(),
            "list" => {
                let a = arguments(cond, "cell-content-is-in-list").unwrap_or_default();
                if a.iter().all(|t| t.starts_with('"')) {
                    v.list = a.iter().map(|t| value(t)).collect();
                } else if let Some(t) = a.first() {
                    v.values = vec![format!("={}", value(t).trim_start_matches('='))];
                }
                if attr(d, "display-list") == Some("none") {
                    v.extra.insert("noDropdown".into(), json!(true));
                }
            }
            _ => {}
        }
        let mut message = |tag: &str, title: &str, off: &str| -> String {
            let Some(m) = child(d, tag) else { return String::new() };
            if let Some(t) = attr(m, "title").filter(|t| !t.is_empty()) {
                v.extra.insert(title.into(), json!(t));
            }
            let text = children(m, "p").map(|p| p.descendants().filter(|n| n.is_text()).filter_map(|n| n.text()).collect::<String>()).collect::<Vec<_>>().join("\n");
            if attr(m, "display") == Some("false") && (tag == "error-message" || !text.is_empty()) {
                v.extra.insert(off.into(), json!(true));
            }
            if let Some(s) = attr(m, "message-type").filter(|s| matches!(*s, "warning" | "information")) {
                v.extra.insert("errorStyle".into(), json!(s));
            }
            text
        };
        let (prompt, error) = (message("help-message", "promptTitle", "noPrompt"), message("error-message", "errorTitle", "noError"));
        (v.prompt, v.error) = (prompt, error);
        out.insert(name.to_string(), v);
    }
    out
}

/// Puts the rules at the cells that name them; `cells` are runs of cells in reading order.
pub(crate) fn place_validations(sheet: &mut Sheet, rules: &HashMap<String, Validation>, cells: Vec<(String, Rect)>) {
    let mut by_name: BTreeMap<String, Vec<Rect>> = BTreeMap::new();
    for (name, r) in cells {
        let list = by_name.entry(name).or_default();
        // The same columns in the next rows make one area.
        match list.iter_mut().find(|a| (a.c1, a.c2) == (r.c1, r.c2) && a.r2 + 1 == r.r1) {
            Some(a) => a.r2 = r.r2,
            None => list.push(r),
        }
    }
    let mut all: Vec<Validation> = by_name.into_iter().filter_map(|(n, areas)| Some(split(rules.get(&n)?.clone(), &areas))).flatten().collect();
    all.sort_by_key(|v| (v.range.c1, v.range.r1));
    sheet.validation = all;
}

// ───────────────────────── conditional formats

const DATES: [(&str, &str); 13] = [
    ("today", "today"),
    ("yesterday", "yesterday"),
    ("tomorrow", "tomorrow"),
    ("last7Days", "last-7-days"),
    ("thisWeek", "this-week"),
    ("lastWeek", "last-week"),
    ("nextWeek", "next-week"),
    ("thisMonth", "this-month"),
    ("lastMonth", "last-month"),
    ("nextMonth", "next-month"),
    ("thisYear", "this-year"),
    ("lastYear", "last-year"),
    ("nextYear", "next-year"),
];

fn condition(r: &Rule) -> Option<String> {
    let v = |i: usize| r.values.get(i).map(|t| expr(t)).unwrap_or_default();
    let text = || match r.values.first() {
        Some(t) if t.starts_with('=') => expr(t),
        t => format!("\"{}\"", t.map_or("", |t| t).replace('"', "\"\"")),
    };
    let rank = r.rank.unwrap_or(10.0);
    let equal = if cf::flag(r, "equal") { "-equal" } else { "" };
    Some(match r.kind.as_str() {
        "cellIs" => match r.op.as_deref().unwrap_or("equal") {
            "between" => format!("between({},{})", v(0), v(1)),
            "notBetween" => format!("not-between({},{})", v(0), v(1)),
            op => format!("{}{}", sign(op), v(0)),
        },
        "textContains" => format!(
            "{}({})",
            match r.op.as_deref() {
                Some("notContains") => "not-contains-text",
                Some("beginsWith") => "begins-with",
                Some("endsWith") => "ends-with",
                _ => "contains-text",
            },
            text()
        ),
        "duplicate" => "duplicate".into(),
        "unique" => "unique".into(),
        "error" => "is-error".into(),
        "notError" => "is-no-error".into(),
        k @ ("top" | "bottom") => format!("{k}-{}({rank})", if r.percent == Some(true) { "percent" } else { "elements" }),
        "aboveAverage" if r.extra.get("stdDev").is_none() => format!("above{equal}-average"),
        "belowAverage" if r.extra.get("stdDev").is_none() => format!("below{equal}-average"),
        _ => format!("formula-is({})", expr(&format!("={}", cf::formula_of(r)?))),
    })
}

fn entry(p: &Point, low: bool, bar: bool, color: Option<&String>) -> String {
    let kind = match p.kind.as_str() {
        "auto" if low => "auto-minimum",
        "auto" => "auto-maximum",
        "min" => "minimum",
        "max" => "maximum",
        "num" if p.value.starts_with('=') => "formula",
        "num" => "number",
        k => k,
    };
    let v = if p.value.is_empty() { "0".into() } else { expr(&p.value) };
    let tag = if bar { "formatting-entry" } else { "color-scale-entry" };
    format!("<calcext:{tag} calcext:value=\"{}\" calcext:type=\"{kind}\"{}/>", xml_escape(&v), color.map(|c| format!(" calcext:color=\"{c}\"")).unwrap_or_default())
}

/// The conditional-formats element of a table, and the styles it names.
pub(crate) fn conditional_xml(sheet: &Sheet, si: usize) -> (String, Vec<(String, Style)>) {
    let (mut x, mut styles) = (String::new(), Vec::new());
    for (i, r) in sheet.conditional.iter().enumerate() {
        let style = format!("{STYLE}{}_{}", si + 1, i + 1);
        let base = xml_escape(&of_range(&sheet.name, Rect::cell(r.range.r1, r.range.c1)));
        let points = cf::points(r);
        let shown = if cf::flag(r, "only") { " calcext:show-value=\"false\"" } else { "" };
        let body = match r.kind.as_str() {
            "colorScale" => {
                let usual = ["#f8696b".to_string(), "#ffeb84".into(), "#63be7b".into()];
                let colors: &[String] = if r.colors.len() >= 2 { &r.colors } else { &usual };
                format!("<calcext:color-scale>{}</calcext:color-scale>", points.iter().zip(colors).map(|(p, c)| entry(p, false, false, Some(c))).collect::<String>())
            }
            "dataBar" => {
                let word = |k: &str, usual: &str| cf::word(r, k).unwrap_or(usual).to_string();
                let mut a = format!(
                    " calcext:max-length=\"100\" calcext:positive-color=\"{}\" calcext:negative-color=\"{}\" calcext:axis-color=\"{}\"{shown}",
                    r.colors.first().map_or("#638ec6", |c| c),
                    word("negColor", "#ff0000"),
                    word("axisColor", "#000000")
                );
                if cf::flag(r, "solid") {
                    a.push_str(" calcext:gradient=\"false\"");
                }
                if let Some(p) = cf::word(r, "axis").filter(|p| matches!(*p, "middle" | "none")) {
                    let _ = write!(a, " calcext:axis-position=\"{p}\"");
                }
                format!("<calcext:data-bar{a}>{}</calcext:data-bar>", points.iter().enumerate().map(|(i, p)| entry(p, i == 0, true, None)).collect::<String>())
            }
            "iconSet" => {
                format!("<calcext:icon-set calcext:icon-set-type=\"{}\"{shown}>{}</calcext:icon-set>", cf::icon_set(r), points.iter().map(|p| entry(p, false, true, None)).collect::<String>())
            }
            "date" if DATES.iter().any(|d| Some(d.0) == r.op.as_deref()) => {
                let d = DATES.iter().find(|d| Some(d.0) == r.op.as_deref()).map_or("today", |d| d.1);
                styles.push((style.clone(), r.style.clone().unwrap_or_default()));
                format!("<calcext:date-is calcext:style=\"{style}\" calcext:date=\"{d}\"/>")
            }
            _ => {
                let Some(c) = condition(r) else { continue };
                styles.push((style.clone(), r.style.clone().unwrap_or_default()));
                format!("<calcext:condition calcext:apply-style-name=\"{style}\" calcext:value=\"{}\" calcext:base-cell-address=\"{base}\"/>", xml_escape(&c))
            }
        };
        let areas: Vec<String> = r.areas().map(|a| of_range(&sheet.name, a)).collect();
        let _ = write!(x, "<calcext:conditional-format calcext:target-range-address=\"{}\">{body}</calcext:conditional-format>", xml_escape(&areas.join(" ")));
    }
    if !x.is_empty() {
        x = format!("<calcext:conditional-formats>{x}</calcext:conditional-formats>");
    }
    (x, styles)
}

/// A list of range addresses: spaces part them, but not inside quotes.
fn addresses(t: &str) -> Vec<Rect> {
    let (mut out, mut quoted, mut from) = (Vec::new(), false, 0);
    for (i, c) in t.char_indices().chain([(t.len(), ' ')]) {
        if c == '\'' {
            quoted = !quoted;
        } else if c == ' ' && !quoted {
            out.extend(read_range(t[from..i].trim()).map(|x| x.1));
            from = i + 1;
        }
    }
    out
}

fn point_of(n: Node) -> Point {
    let kind = match attr(n, "type").unwrap_or("number") {
        "minimum" => "min",
        "maximum" => "max",
        "auto-minimum" | "auto-maximum" => "auto",
        "percent" => "percent",
        "percentile" => "percentile",
        _ => "num",
    };
    Point::new(kind, &if matches!(kind, "min" | "max" | "auto") { String::new() } else { value(attr(n, "value").unwrap_or("0")) })
}

pub(crate) fn read_conditional(table: Node, sheet: &mut Sheet, styles: &HashMap<String, Style>) {
    for f in children(table, "conditional-formats").flat_map(|c| children(c, "conditional-format")) {
        let mut areas = addresses(attr(f, "target-range-address").unwrap_or(""));
        if areas.is_empty() {
            continue;
        }
        let range = areas.remove(0);
        for n in f.children().filter(|n| n.is_element()) {
            let mut r = Rule { range, also: areas.clone(), ..Default::default() };
            let points = || n.children().filter(|x| x.is_element()).map(point_of).collect::<Vec<_>>();
            let style = |k: &str| attr(n, k).and_then(|s| styles.get(s)).map(|s| Style { style_name: None, ..s.clone() });
            match n.tag_name().name() {
                "color-scale" => {
                    r.kind = "colorScale".into();
                    r.colors = n.children().filter(|x| x.is_element()).filter_map(|x| attr(x, "color")).map(String::from).collect();
                    cf::set_points(&mut r, points());
                }
                "data-bar" => {
                    r.kind = "dataBar".into();
                    r.colors = vec![attr(n, "positive-color").unwrap_or("#638ec6").into()];
                    for (k, name, usual) in [("negColor", "negative-color", "#ff0000"), ("axisColor", "axis-color", "#000000"), ("axis", "axis-position", "automatic")] {
                        if let Some(v) = attr(n, name).filter(|v| *v != usual) {
                            r.extra.insert(k.into(), json!(v));
                        }
                    }
                    if attr(n, "gradient") == Some("false") {
                        r.extra.insert("solid".into(), json!(true));
                    }
                    cf::set_points(&mut r, points());
                }
                "icon-set" => {
                    r.kind = "iconSet".into();
                    r.extra.insert("iconSet".into(), json!(attr(n, "icon-set-type").unwrap_or("3TrafficLights1")));
                    cf::set_points(&mut r, points());
                }
                "date-is" => {
                    r.kind = "date".into();
                    r.op = attr(n, "date").and_then(|d| DATES.iter().find(|x| x.1 == d)).map(|x| x.0.into());
                    r.style = style("style");
                }
                "condition" => {
                    r.style = style("apply-style-name");
                    if !rule_of(&mut r, attr(n, "value").unwrap_or("").trim()) {
                        continue;
                    }
                }
                _ => continue,
            }
            if attr(n, "show-value") == Some("false") {
                r.extra.insert("only".into(), json!(true));
            }
            sheet.conditional.push(r);
        }
    }
}

pub(super) fn rule_of(r: &mut Rule, t: &str) -> bool {
    let simple = match t {
        "duplicate" | "unique" => t,
        "is-error" => "error",
        "is-no-error" => "notError",
        "above-average" | "above-equal-average" => "aboveAverage",
        "below-average" | "below-equal-average" => "belowAverage",
        _ => "",
    };
    if !simple.is_empty() {
        r.kind = simple.into();
        if t.contains("-equal-") {
            r.extra.insert("equal".into(), json!(true));
        }
        return true;
    }
    for (name, kind, op) in [
        ("between", "cellIs", "between"),
        ("not-between", "cellIs", "notBetween"),
        ("contains-text", "textContains", ""),
        ("not-contains-text", "textContains", "notContains"),
        ("begins-with", "textContains", "beginsWith"),
        ("ends-with", "textContains", "endsWith"),
    ] {
        if let Some(a) = arguments(t, name) {
            r.kind = kind.into();
            r.op = Some(op.to_string()).filter(|o| !o.is_empty());
            r.values = a.iter().map(|x| value(x)).collect();
            return true;
        }
    }
    for (name, kind, percent) in [("top-elements", "top", false), ("bottom-elements", "bottom", false), ("top-percent", "top", true), ("bottom-percent", "bottom", true)] {
        if let Some(a) = arguments(t, name) {
            r.kind = kind.into();
            r.rank = a.first().and_then(|x| x.parse().ok());
            r.percent = percent.then_some(true);
            return true;
        }
    }
    if t.starts_with("formula-is") {
        let body = t.trim_start_matches("formula-is").trim().trim_start_matches('(').strip_suffix(')').unwrap_or("");
        r.kind = "expression".into();
        r.values = vec![format!("={}", value(body).trim_start_matches('='))];
        return true;
    }
    if let Some((s, op)) = SIGNS.iter().find(|s| t.starts_with(s.0)) {
        r.kind = "cellIs".into();
        r.op = Some(op.to_string());
        r.values = vec![value(&t[s.len()..])];
        return true;
    }
    false
}

// ───────────────────────── filters

fn text(v: &Json) -> String {
    match v {
        Json::String(s) => s.clone(),
        Json::Number(n) => n.as_f64().map_or_else(|| n.to_string(), crate::value::num_text),
        _ => String::new(),
    }
}

/// The filter element of a database range, and the criteria as they are for our own attribute.
pub(crate) fn filter_xml(columns: &BTreeMap<String, Json>, c1: u32) -> (String, String) {
    if columns.is_empty() {
        return Default::default();
    }
    let mut x = String::new();
    for (k, c) in columns {
        let Some(field) = k.parse::<u32>().ok().and_then(|c| c.checked_sub(c1)) else { continue };
        let cond = |op: &str, v: &str, set: &str| {
            let num = v.parse::<f64>().is_ok();
            format!("<table:filter-condition table:field-number=\"{field}\" table:operator=\"{}\" table:value=\"{}\"{}", xml_escape(op), xml_escape(v), if num { " table:data-type=\"number\"" } else { "" })
                + &if set.is_empty() { "/>".to_string() } else { format!(">{set}</table:filter-condition>") }
        };
        let one = |op: &str, v: Option<&Json>| {
            let t = v.map(text).unwrap_or_default();
            let name = match op {
                "<>" | "notEqual" => "!=",
                "greater" => ">",
                "less" => "<",
                "greaterOrEqual" => ">=",
                "lessOrEqual" => "<=",
                "equal" => "=",
                "contains" => "contains",
                "notContains" => "!contains",
                "beginsWith" => "begins-with",
                "notBeginsWith" => "!begins-with",
                "endsWith" => "ends-with",
                "notEndsWith" => "!ends-with",
                "blank" => "empty",
                "notBlank" => "!empty",
                o => o,
            };
            cond(name, &t, "")
        };
        if let Some(v) = c.get("values").and_then(Json::as_array) {
            let set: String = v.iter().map(|t| format!("<table:filter-set-item table:value=\"{}\"/>", xml_escape(&text(t)))).collect();
            x.push_str(&cond("=", &v.first().map(text).unwrap_or_default(), &set));
        } else if let Some(n) = c.get("top").and_then(Json::as_f64) {
            let on = |k: &str| c.get(k).and_then(Json::as_bool) == Some(true);
            x.push_str(&cond(&format!("{} {}", if on("bottom") { "bottom" } else { "top" }, if on("percent") { "percent" } else { "values" }), &n.to_string(), ""));
        } else if let Some(op) = c.get("op").and_then(Json::as_str) {
            let first = one(op, c.get("value"));
            match c.get("op2").and_then(Json::as_str) {
                Some(op2) => {
                    let second = one(op2, c.get("value2"));
                    let join = if c.get("or").and_then(Json::as_bool) == Some(true) { "or" } else { "and" };
                    let _ = write!(x, "<table:filter-{join}>{first}{second}</table:filter-{join}>");
                }
                None => x.push_str(&first),
            }
        }
    }
    let own = format!(" omni:filter=\"{}\"", xml_escape(&serde_json::to_string(columns).unwrap_or_default()));
    if x.is_empty() {
        return (String::new(), own);
    }
    (format!("<table:filter><table:filter-and>{x}</table:filter-and></table:filter>"), own)
}

/// The criteria of a database range; `None` when they cannot be said column by column.
pub(crate) fn read_filter(range: Node, c1: u32) -> BTreeMap<String, Json> {
    if let Some(own) = range.attribute((super::ods::OMNI_NS, "filter")).and_then(|t| serde_json::from_str(t).ok()) {
        return own;
    }
    let mut out: BTreeMap<String, Json> = BTreeMap::new();
    let Some(f) = child(range, "filter") else { return out };
    for n in f.descendants().filter(|n| n.is_element() && n.tag_name().name() == "filter-condition") {
        let Some(k) = attr(n, "field-number").and_then(|v| v.parse::<u32>().ok()).map(|c| (c1 + c).to_string()) else { continue };
        let op = attr(n, "operator").unwrap_or("=");
        let raw = attr(n, "value").unwrap_or("");
        let v = raw.parse::<f64>().map_or_else(|_| json!(raw), |n| json!(n));
        let items: Vec<Json> = children(n, "filter-set-item").filter_map(|i| attr(i, "value")).map(|t| json!(t)).collect();
        let crit = if !items.is_empty() {
            json!({ "values": items })
        } else if let Some((side, how)) = op.split_once(' ').filter(|x| matches!(x.0, "top" | "bottom")) {
            let mut j = json!({ "top": v });
            if side == "bottom" {
                j["bottom"] = json!(true);
            }
            if how == "percent" {
                j["percent"] = json!(true);
            }
            j
        } else {
            let name = match op {
                "!=" => "<>",
                "contains" => "contains",
                "!contains" => "notContains",
                "begins-with" => "beginsWith",
                "!begins-with" => "notBeginsWith",
                "ends-with" => "endsWith",
                "!ends-with" => "notEndsWith",
                "empty" => "blank",
                "!empty" => "notBlank",
                "match" => "=",
                o => o,
            };
            json!({ "op": name, "value": v })
        };
        let or = n.parent().is_some_and(|p| p.tag_name().name() == "filter-or");
        match out.get_mut(&k) {
            Some(first) if first.get("op").is_some() && first.get("op2").is_none() && crit.get("op").is_some() => {
                first["op2"] = crit["op"].clone();
                first["value2"] = crit["value"].clone();
                if or {
                    first["or"] = json!(true);
                }
            }
            Some(_) => {}
            None => {
                out.insert(k, crit);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{io, Workbook};

    /// A file as another program would leave it: nothing in our own namespace.
    fn foreign(wb: &Workbook) -> io::Loaded {
        let bytes = io::ods::write(wb).unwrap();
        let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
        let mut out = crate::util::ZipOut::new();
        for part in ["mimetype", "META-INF/manifest.xml", "content.xml", "styles.xml", "meta.xml", "settings.xml"] {
            let mut t = zip.text(part).unwrap();
            while let Some(a) = t.find(" omni:") {
                let b = t[a..].find('"').unwrap() + a + 1;
                let c = t[b..].find('"').unwrap() + b + 1;
                t.replace_range(a..c, "");
            }
            out.add(part, t.as_bytes(), part == "mimetype").unwrap();
        }
        io::ods::read(&out.finish().unwrap()).unwrap()
    }

    fn book(ops: Vec<Json>) -> Workbook {
        let mut wb = Workbook::new("en");
        let mut all: Vec<Json> = (0..6).map(|r| json!({"op":"setMany","sheet":0,"r":r,"c":0,"rows":[[if r == 0 { "h".to_string() } else { (r * 7).to_string() }, format!("t{r}")]]})).collect();
        all.extend(ops);
        crate::ops::apply(&mut wb, &all).unwrap();
        wb
    }

    #[test]
    fn validation_is_there_for_other_programs() {
        let r = |r1: u32, c1: u32, r2: u32, c2: u32| json!({"r1":r1,"c1":c1,"r2":r2,"c2":c2});
        let rules = vec![
            json!({"range":r(1,0,30000,0),"type":"whole","op":"between","values":["1","=$B$1+1"],"allowBlank":true,"error":"line 1\nline 2","errorStyle":"warning","errorTitle":"T"}),
            json!({"range":r(0,1,3,1),"type":"list","values":[],"list":["a \"b\"","c;d"],"noDropdown":true}),
            json!({"range":r(0,2,3,2),"type":"list","values":["=$A$1:$A$4"],"prompt":"choose","promptTitle":"P"}),
            json!({"range":r(0,3,3,3),"type":"textLength","op":"lessOrEqual","values":["8"]}),
            json!({"range":r(0,4,3,4),"type":"custom","values":["=AND(A1>1,B1<\"x\")"]}),
            json!({"range":r(0,5,3,5),"type":"date","op":"greater","values":["45000"],"noError":true}),
        ];
        let wb = book(rules.into_iter().map(|r| json!({"op":"validation","sheet":0,"index":null,"rule":r})).collect());
        let back = foreign(&wb);
        for (a, b) in wb.doc.sheets[0].validation.iter().zip(&back.doc.sheets[0].validation) {
            assert_eq!(b, a);
        }
        assert_eq!(back.doc.sheets[0].validation.len(), 6);
    }

    #[test]
    fn conditional_formats_are_there_for_other_programs() {
        let range = json!({"r1":1,"c1":0,"r2":5,"c2":0});
        let style = json!({"bold":true,"fill":"#ffc7ce"});
        let mut rules = vec![
            json!({"type":"cellIs","op":"between","values":["1","=$A$3"],"style":style,"also":[{"r1":1,"c1":3,"r2":5,"c2":3}]}),
            json!({"type":"cellIs","op":"notEqual","values":["a,b"],"style":style}),
            json!({"type":"textContains","op":"beginsWith","values":["1"],"style":style}),
            json!({"type":"date","op":"last7Days","values":[],"style":style}),
            json!({"type":"aboveAverage","values":[],"style":style,"equal":true}),
            json!({"type":"top","values":[],"rank":3.0,"percent":true,"style":style}),
            json!({"type":"expression","values":["=MOD(ROW(A2),2)=0"],"style":style}),
            json!({"type":"duplicate","values":[],"style":style}),
            json!({"type":"colorScale","values":[],"colors":["#000000","#ffffff"],"points":[{"type":"num","value":"2"},{"type":"percentile","value":"90"}]}),
            json!({"type":"dataBar","values":[],"colors":["#112233"],"solid":true,"negColor":"#00ff00","axis":"middle","only":true}),
            json!({"type":"iconSet","values":[],"iconSet":"4Arrows"}),
        ];
        for r in &mut rules {
            r["range"] = range.clone();
        }
        let wb = book(rules.into_iter().map(|r| json!({"op":"conditional","sheet":0,"index":null,"rule":r})).collect());
        let back = foreign(&wb);
        let (a, b) = (&wb.doc.sheets[0].conditional, &back.doc.sheets[0].conditional);
        for (a, b) in a.iter().zip(b) {
            assert_eq!(serde_json::to_value(b).unwrap(), serde_json::to_value(a).unwrap());
        }
        assert_eq!(a.len(), b.len());
    }

    #[test]
    fn filters_are_there_for_other_programs() {
        let ops = vec![
            json!({"op":"filter","sheet":0,"range":"A1:B6"}),
            json!({"op":"filterColumn","sheet":0,"col":0,"criteria":{"op":"<","value":10.0,"op2":">","value2":20.0,"or":true}}),
            json!({"op":"filterColumn","sheet":0,"col":1,"criteria":{"values":["t1","t3"]}}),
        ];
        let wb = book(ops);
        let back = foreign(&wb);
        assert_eq!(back.doc.sheets[0].filter, wb.doc.sheets[0].filter);
    }
}
