//! The columns of an auto-filter in OOXML, for sheets and tables.

use crate::model::Style;
use crate::util::{attr, child, children, xml_escape, Node};
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;
use std::fmt::Write as _;

/// Parts of a date in our criteria and in the file.
const PARTS: [(&str, &str); 6] = [("y", "year"), ("m", "month"), ("d", "day"), ("h", "hour"), ("min", "minute"), ("s", "second")];

fn file_op(op: &str) -> &'static str {
    match op {
        "<>" | "!=" | "notEqual" => "notEqual",
        ">" | "greater" => "greaterThan",
        ">=" | "greaterOrEqual" => "greaterThanOrEqual",
        "<" | "less" => "lessThan",
        "<=" | "lessOrEqual" => "lessThanOrEqual",
        _ => "equal",
    }
}

fn text(v: &Json) -> String {
    match v {
        Json::String(s) => s.clone(),
        Json::Number(n) => n.as_f64().map_or_else(|| n.to_string(), crate::value::num_text),
        Json::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
        _ => String::new(),
    }
}

fn condition(op: &str, v: Option<&Json>) -> (&'static str, String) {
    let t = v.map(text).unwrap_or_default();
    match op {
        "contains" => ("equal", format!("*{t}*")),
        "notContains" => ("notEqual", format!("*{t}*")),
        "beginsWith" => ("equal", format!("{t}*")),
        "notBeginsWith" => ("notEqual", format!("{t}*")),
        "endsWith" => ("equal", format!("*{t}")),
        "notEndsWith" => ("notEqual", format!("*{t}")),
        "blank" => ("equal", " ".into()),
        "notBlank" => ("notEqual", " ".into()),
        _ => (file_op(op), t),
    }
}

const PERIODS: [&str; 16] = [
    "today", "yesterday", "tomorrow", "thisWeek", "lastWeek", "nextWeek", "thisMonth", "lastMonth", "nextMonth", "thisQuarter", "lastQuarter", "nextQuarter", "thisYear", "lastYear", "nextYear",
    "yearToDate",
];

/// The filterColumn elements; `dxf` gives a formatting its number.
pub(super) fn write(columns: &BTreeMap<String, Json>, c1: u32, c2: u32, now: f64, dxf: &mut dyn FnMut(&Style) -> usize) -> String {
    let mut x = String::new();
    for (k, crit) in columns {
        let Some(col) = k.parse::<u32>().ok().filter(|c| (c1..=c2).contains(c)) else { continue };
        let on = |k: &str| crit.get(k).and_then(Json::as_bool) == Some(true);
        let inner = if let Some(vals) = crit.get("values").and_then(Json::as_array) {
            let blank = vals.iter().any(|v| text(v).is_empty());
            let mut s = String::from(if blank { "<filters blank=\"1\">" } else { "<filters>" });
            for t in vals.iter().map(text).filter(|t| !t.is_empty()) {
                let _ = write!(s, "<filter val=\"{}\"/>", xml_escape(&t));
            }
            for g in crit.get("dates").and_then(Json::as_array).into_iter().flatten() {
                s.push_str("<dateGroupItem");
                let mut last = "year";
                for (k, name) in PARTS {
                    if let Some(n) = g.get(k).and_then(Json::as_i64) {
                        let _ = write!(s, " {name}=\"{n}\"");
                        last = name;
                    }
                }
                let _ = write!(s, " dateTimeGrouping=\"{last}\"/>");
            }
            s + "</filters>"
        } else if let Some(n) = crit.get("top").and_then(Json::as_f64) {
            format!("<top10 top=\"{}\" percent=\"{}\" val=\"{n}\"/>", !on("bottom") as u8, on("percent") as u8)
        } else if let Some(side) = crit.get("average").and_then(Json::as_str) {
            format!("<dynamicFilter type=\"{side}Average\"/>")
        } else if let Some(p) = crit.get("period").and_then(Json::as_str) {
            let days = crate::cf::period(p, now).map(|(a, b)| (a, b + 1.0));
            match days {
                _ if p.starts_with(['M', 'Q']) => format!("<dynamicFilter type=\"{}\"/>", xml_escape(p)),
                Some((a, b)) if PERIODS.contains(&p) => format!("<dynamicFilter type=\"{p}\" val=\"{a}\" maxVal=\"{b}\"/>"),
                // A period the format has no name for: its days now.
                Some((a, b)) => format!("<customFilters and=\"1\"><customFilter operator=\"greaterThanOrEqual\" val=\"{a}\"/><customFilter operator=\"lessThan\" val=\"{b}\"/></customFilters>"),
                None => continue,
            }
        } else if let Some(c) = crit.get("fill") {
            let id = dxf(&Style { fill: c.as_str().map(String::from), ..Default::default() });
            format!("<colorFilter dxfId=\"{id}\"/>")
        } else if let Some(c) = crit.get("font") {
            let id = dxf(&Style { color: c.as_str().map(String::from), ..Default::default() });
            format!("<colorFilter dxfId=\"{id}\" cellColor=\"0\"/>")
        } else if let Some(i) = crit.get("icon") {
            match (i.get(0).and_then(Json::as_str), i.get(1).and_then(Json::as_u64)) {
                (Some(set), Some(n)) => format!("<iconFilter iconSet=\"{}\" iconId=\"{n}\"/>", xml_escape(set)),
                _ => "<iconFilter iconSet=\"3Arrows\"/>".into(),
            }
        } else if let Some(op) = crit.get("op").and_then(Json::as_str) {
            let second = crit.get("op2").and_then(Json::as_str);
            let mut s = format!("<customFilters{}>", if second.is_some() && !on("or") { " and=\"1\"" } else { "" });
            for (op, v) in std::iter::once((op, crit.get("value"))).chain(second.map(|o| (o, crit.get("value2")))) {
                let (op, t) = condition(op, v);
                let _ = write!(s, "<customFilter{} val=\"{}\"/>", if op == "equal" { String::new() } else { format!(" operator=\"{op}\"") }, xml_escape(&t));
            }
            s + "</customFilters>"
        } else {
            continue;
        };
        let _ = write!(x, "<filterColumn colId=\"{}\">{inner}</filterColumn>", col - c1);
    }
    x
}

fn condition_of(n: Node) -> (String, Json) {
    let raw = attr(n, "val").unwrap_or("");
    let value = || raw.parse::<f64>().map_or_else(|_| json!(raw), |n| json!(n));
    let eq = match attr(n, "operator").unwrap_or("equal") {
        "notEqual" => false,
        "equal" => true,
        "greaterThan" => return (">".into(), value()),
        "greaterThanOrEqual" => return (">=".into(), value()),
        "lessThan" => return ("<".into(), value()),
        _ => return ("<=".into(), value()),
    };
    if raw.trim().is_empty() {
        return (if eq { "blank" } else { "notBlank" }.into(), Json::Null);
    }
    let body = raw.trim_matches('*');
    let plain = raw.len() > 1 && !body.is_empty() && !body.contains(['*', '?', '~']);
    let op = match (raw.starts_with('*') && plain, raw.ends_with('*') && plain) {
        (true, true) => ["contains", "notContains"],
        (false, true) => ["beginsWith", "notBeginsWith"],
        (true, false) => ["endsWith", "notEndsWith"],
        _ => return (if eq { "=" } else { "<>" }.into(), value()),
    };
    (op[!eq as usize].into(), json!(body))
}

/// The criteria of an autoFilter element, by column.
pub(super) fn read(node: Node, c1: u32, dxfs: &[Style]) -> BTreeMap<String, Json> {
    let mut out = BTreeMap::new();
    for fc in children(node, "filterColumn") {
        let Some(id) = attr(fc, "colId").and_then(|v| v.parse::<u32>().ok()) else { continue };
        let on = |n: Node, k: &str, usual: bool| attr(n, k).map_or(usual, |v| v == "1" || v == "true");
        let crit = if let Some(fs) = child(fc, "filters") {
            let mut vals: Vec<Json> = children(fs, "filter").filter_map(|x| attr(x, "val")).map(|v| json!(v)).collect();
            if on(fs, "blank", false) {
                vals.push(json!(""));
            }
            let dates: Vec<Json> = children(fs, "dateGroupItem")
                .map(|g| Json::Object(PARTS.iter().filter_map(|(k, name)| Some((k.to_string(), json!(attr(g, name)?.parse::<i64>().ok()?)))).collect()))
                .collect();
            if dates.is_empty() { json!({ "values": vals }) } else { json!({ "values": vals, "dates": dates }) }
        } else if let Some(t) = child(fc, "top10") {
            let mut j = json!({ "top": attr(t, "val").and_then(|v| v.parse::<f64>().ok()).unwrap_or(10.0) });
            if !on(t, "top", true) {
                j["bottom"] = json!(true);
            }
            if on(t, "percent", false) {
                j["percent"] = json!(true);
            }
            j
        } else if let Some(d) = child(fc, "dynamicFilter") {
            match attr(d, "type").unwrap_or("") {
                "aboveAverage" => json!({ "average": "above" }),
                "belowAverage" => json!({ "average": "below" }),
                "null" | "" => continue,
                p => json!({ "period": p }),
            }
        } else if let Some(c) = child(fc, "colorFilter") {
            let s = attr(c, "dxfId").and_then(|v| v.parse::<usize>().ok()).and_then(|i| dxfs.get(i)).cloned().unwrap_or_default();
            if on(c, "cellColor", true) { json!({ "fill": s.fill }) } else { json!({ "font": s.color.or(s.fill) }) }
        } else if let Some(i) = child(fc, "iconFilter") {
            match attr(i, "iconId").and_then(|v| v.parse::<u32>().ok()) {
                Some(n) => json!({ "icon": [attr(i, "iconSet").unwrap_or("3TrafficLights1"), n] }),
                None => json!({ "icon": null }),
            }
        } else if let Some(cf) = child(fc, "customFilters") {
            let list: Vec<(String, Json)> = children(cf, "customFilter").map(condition_of).collect();
            let Some((op, v)) = list.first() else { continue };
            let mut j = json!({ "op": op });
            if !v.is_null() {
                j["value"] = v.clone();
            }
            if let Some((op, v)) = list.get(1) {
                j["op2"] = json!(op);
                if !v.is_null() {
                    j["value2"] = v.clone();
                }
                if !on(cf, "and", false) {
                    j["or"] = json!(true);
                }
            }
            j
        } else {
            continue;
        };
        out.insert((c1 + id).to_string(), crit);
    }
    out
}
