//! Sparklines in OpenDocument, in the extension elements other programs of the format read and write. (The same
//! groups also go into our own extras, which say how to put them back exactly.)

use super::ods_features::{of_range, read_range};
use crate::addr::{parse_cell, Rect};
use crate::model::{Sheet, SparkGroup, Sparkline};
use crate::util::{attr, children, xml_escape, Node};
use serde_json::{json, Value as Json};
use std::fmt::Write as _;

/// Colours kept in `extra`, with the attribute that says them.
const COLORS: [(&str, &str); 5] = [("axisColor", "color-axis"), ("firstColor", "color-first"), ("lastColor", "color-last"), ("highColor", "color-high"), ("lowColor", "color-low")];

fn place(sheet: &Sheet, data: &str) -> Option<String> {
    let (home, r) = crate::chartx::split_ref(data)?;
    Some(of_range(home.as_deref().unwrap_or(&sheet.name), r))
}

pub(crate) fn sparklines_xml(sheet: &Sheet) -> String {
    let mut x = String::new();
    for (i, g) in sheet.sparklines.iter().enumerate() {
        let text = |k: &str| g.extra.get(k).and_then(Json::as_str);
        let on = |k: &str| g.extra.get(k).and_then(Json::as_bool).unwrap_or(false);
        let kind = match g.kind.as_str() {
            "column" => "column",
            "winLoss" => "stacked",
            _ => "line",
        };
        let _ = write!(
            x,
            "<calcext:sparkline-group calcext:id=\"{{{i:08X}-0000-4000-8000-000000000000}}\" calcext:type=\"{kind}\" calcext:line-width=\"{}pt\" calcext:display-empty-cells-as=\"{}\"",
            g.extra.get("weight").and_then(Json::as_f64).unwrap_or(0.75),
            text("empty").unwrap_or("gap")
        );
        for (name, v) in [("markers", g.markers), ("high", g.high), ("low", g.low), ("first", g.first), ("last", g.last), ("negative", g.negative), ("display-x-axis", on("axis")), ("display-hidden", on("hiddenData")), ("right-to-left", on("rtl"))] {
            let _ = write!(x, " calcext:{name}=\"{v}\"");
        }
        for side in ["min", "max"] {
            let how = text(&format!("{side}Type")).unwrap_or("individual");
            let _ = write!(x, " calcext:{side}-axis-type=\"{how}\"");
            if how == "custom" {
                let _ = write!(x, " calcext:manual-{side}=\"{}\"", g.extra.get(side).and_then(Json::as_f64).unwrap_or(0.0));
            }
        }
        let _ = write!(x, " calcext:color-series=\"{}\" calcext:color-negative=\"{}\" calcext:color-markers=\"{}\"", xml_escape(&g.color), xml_escape(&g.negative_color), xml_escape(&g.marker_color));
        for (key, name) in COLORS {
            let usual = if key == "axisColor" { "#000000" } else { &g.marker_color };
            let _ = write!(x, " calcext:{name}=\"{}\"", xml_escape(text(key).unwrap_or(usual)));
        }
        x.push_str("><calcext:sparklines>");
        for it in &g.items {
            let Some(from) = place(sheet, &it.data) else { continue };
            let at = of_range(&sheet.name, Rect { r1: it.r, c1: it.c, r2: it.r, c2: it.c });
            let at = at.split_once(':').map_or(at.as_str(), |a| a.0);
            let _ = write!(x, "<calcext:sparkline calcext:cell-address=\"{}\" calcext:data-range=\"{}\"/>", xml_escape(at), xml_escape(&from));
        }
        x.push_str("</calcext:sparklines></calcext:sparkline-group>");
    }
    if x.is_empty() {
        return x;
    }
    format!("<calcext:sparkline-groups>{x}</calcext:sparkline-groups>")
}

pub(crate) fn read_sparklines(table: Node, sheet: &mut Sheet) {
    for n in children(table, "sparkline-groups").flat_map(|g| children(g, "sparkline-group")) {
        let on = |k: &str| attr(n, k) == Some("true");
        let mut g: SparkGroup = serde_json::from_value(json!({})).unwrap_or_default();
        g.kind = match attr(n, "type") {
            Some("column") => "column",
            Some("stacked") => "winLoss",
            _ => "line",
        }
        .into();
        (g.markers, g.high, g.low, g.first, g.last, g.negative) = (on("markers"), on("high"), on("low"), on("first"), on("last"), on("negative"));
        for (at, name) in [(&mut g.color, "color-series"), (&mut g.negative_color, "color-negative"), (&mut g.marker_color, "color-markers")] {
            if let Some(c) = attr(n, name) {
                *at = c.into();
            }
        }
        for (key, name) in COLORS {
            let usual = if key == "axisColor" { "#000000" } else { &g.marker_color };
            if let Some(c) = attr(n, name).filter(|c| *c != usual) {
                g.extra.insert(key.into(), json!(c));
            }
        }
        for (key, name) in [("axis", "display-x-axis"), ("hiddenData", "display-hidden"), ("rtl", "right-to-left")] {
            if on(name) {
                g.extra.insert(key.into(), json!(true));
            }
        }
        if let Some(w) = attr(n, "line-width").and_then(|w| w.trim_end_matches("pt").parse::<f64>().ok()).filter(|w| *w != 0.75) {
            g.extra.insert("weight".into(), json!(w));
        }
        if let Some(e) = attr(n, "display-empty-cells-as").filter(|e| matches!(*e, "zero" | "span")) {
            g.extra.insert("empty".into(), json!(e));
        }
        for side in ["min", "max"] {
            let Some(how) = attr(n, &format!("{side}-axis-type")).filter(|h| matches!(*h, "group" | "custom")) else { continue };
            g.extra.insert(format!("{side}Type"), json!(how));
            if let Some(v) = attr(n, &format!("manual-{side}")).and_then(|v| v.parse::<f64>().ok()) {
                g.extra.insert(side.into(), json!(v));
            }
        }
        for s in children(n, "sparklines").flat_map(|l| children(l, "sparkline")) {
            let Some((r, c)) = attr(s, "cell-address").and_then(|a| parse_cell(&a.rsplit('.').next().unwrap_or("").replace('$', ""))) else { continue };
            let Some((home, r2)) = attr(s, "data-range").and_then(read_range) else { continue };
            let data = crate::chartx::join_ref(home.as_deref().filter(|h| *h != sheet.name), &r2);
            g.items.push(Sparkline { r, c, data });
        }
        if !g.items.is_empty() {
            sheet.sparklines.push(g);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sparklines_as_other_programs_write_them() {
        let mut s = Sheet::new("One two");
        let g: SparkGroup = serde_json::from_value(json!({
            "type": "column", "color": "#112233", "negativeColor": "#d00000", "markerColor": "#445566", "negative": true, "high": true,
            "weight": 2.25, "axis": true, "rtl": true, "empty": "span", "hiddenData": true, "minType": "group", "maxType": "custom", "max": 12.5, "highColor": "#00ff00",
            "items": [{ "r": 4, "c": 1, "data": "A1:A4" }, { "r": 5, "c": 1, "data": "Other!B2:C2" }]
        }))
        .unwrap();
        s.sparklines = vec![g.clone()];
        let xml = format!("<table:table xmlns:table=\"t\" xmlns:calcext=\"c\">{}</table:table>", sparklines_xml(&s));
        let doc = roxmltree::Document::parse(&xml).unwrap();
        let mut back = Sheet::new("One two");
        read_sparklines(doc.root_element(), &mut back);
        assert_eq!(serde_json::to_value(&back.sparklines[0]).unwrap(), serde_json::to_value(&g).unwrap());
    }
}
