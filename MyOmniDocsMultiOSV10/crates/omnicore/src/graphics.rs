//! The word processor's charts and diagrams, written and read by the presentation core (and a
//! chart's data as a workbook by the spreadsheet core): installed into docscore as its hooks.

use docscore::graphics::Hooks;
use serde_json::Value;
use slidecore::model::{Chart, Diagram, El};

/// Installs the hooks (once).
pub fn install() {
    docscore::graphics::install(Hooks { chart_xml, read_chart_xml, chart_object, read_chart_object, chart_workbook, diagram_parts, read_diagram });
}

/// The chart as the presentation core has it: kinds like "columnStacked" become a kind and a flag.
fn chart_of(data: &Value) -> Option<Chart> {
    let mut data = data.clone();
    // (Older charts say only whether there is a legend.)
    if let Some(on) = data.get("legend").and_then(Value::as_bool) {
        data["legend"] = Value::String(if on { "bottom" } else { "none" }.into());
    }
    let mut chart: Chart = serde_json::from_value(data).ok()?;
    if let Some(base) = chart.kind.strip_suffix("Stacked") {
        chart.kind = base.to_string();
        chart.stacked = true;
    }
    if chart.kind == "lineMarkers" {
        chart.kind = "line".into();
        chart.more.insert("markers".into(), true.into());
    }
    if chart.series.is_empty() {
        return None;
    }
    Some(chart)
}

fn to_value(chart: Chart) -> Option<Value> {
    let mut v = serde_json::to_value(chart).ok()?;
    // Back to the word processor's kinds.
    if v.get("kind").and_then(Value::as_str) == Some("line") && v.get("markers").and_then(Value::as_bool) == Some(true) {
        v["kind"] = Value::String("lineMarkers".into());
    }
    if v.get("stacked").and_then(Value::as_bool) == Some(true) && !v.get("percent").and_then(Value::as_bool).unwrap_or(false) {
        if let Some(kind) = v.get("kind").and_then(Value::as_str).map(str::to_string) {
            if matches!(kind.as_str(), "column" | "bar" | "area") {
                v["kind"] = Value::String(format!("{kind}Stacked"));
            }
        }
    }
    Some(v)
}

fn chart_xml(data: &Value) -> Option<String> {
    let chart = chart_of(data)?;
    Some(slidecore::pptx::parts::write_chart(&chart, &slidecore::themes::default_theme()))
}

fn read_chart_xml(xml: &str) -> Option<Value> {
    let color = |n: roxmltree::Node| n.descendants().find(|d| d.tag_name().name() == "srgbClr").and_then(|c| c.attribute("val")).map(|v| format!("#{}", v.to_ascii_lowercase()));
    to_value(slidecore::pptx::parts::read_chart(xml, &color)?)
}

fn chart_object(data: &Value, w: f64, h: f64) -> Option<String> {
    let chart = chart_of(data)?;
    Some(slidecore::odp::chart_object(&chart, &slidecore::themes::default_theme(), w, h))
}

fn read_chart_object(xml: &str) -> Option<Value> {
    to_value(slidecore::odp::read_chart(xml)?)
}

/// The chart's data as a sheet: categories down the first column, one column per series.
fn chart_workbook(data: &Value) -> Option<Vec<u8>> {
    let chart = chart_of(data)?;
    let mut wb = sheetcore::workbook::Workbook::new("en");
    for (i, s) in chart.series.iter().enumerate() {
        wb.set_input(0, 0, i as u32 + 1, &s.name).ok()?;
    }
    let rows = chart.categories.len().max(chart.series.iter().map(|s| s.values.len()).max().unwrap_or(0));
    for r in 0..rows {
        let name = chart.categories.get(r).cloned().unwrap_or_default();
        // A category that reads as a number or a formula stays text.
        let name = if name.parse::<f64>().is_ok() || name.starts_with('=') { format!("'{name}") } else { name };
        wb.set_input(0, r as u32 + 1, 0, &name).ok()?;
        for (i, s) in chart.series.iter().enumerate() {
            if let Some(v) = s.values.get(r) {
                wb.set_input(0, r as u32 + 1, i as u32 + 1, &v.to_string()).ok()?;
            }
        }
    }
    sheetcore::io::xlsx::write(&wb).ok()
}

fn diagram_parts(data: &Value, w: f64, h: f64, rel_drawing: &str, salt: u32) -> Option<[String; 5]> {
    let diagram: Diagram = serde_json::from_value(data.clone()).ok()?;
    if diagram.nodes.is_empty() {
        return None;
    }
    let theme = slidecore::themes::default_theme();
    let children = slidecore::diagram::layout(&diagram, 0.0, 0.0, w, h, &theme);
    let el = El { kind: "diagram".into(), w, h, diagram: Some(diagram), children, ..Default::default() };
    let p = slidecore::pptx::parts::write_diagram(&el, &theme, rel_drawing, salt, None);
    Some([p.data, p.layout, p.style, p.colors, p.drawing])
}

fn read_diagram(xml: &str) -> Option<Value> {
    let d = slidecore::pptx::parts::read_diagram(xml)?;
    if d.nodes.is_empty() {
        return None;
    }
    serde_json::to_value(d).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn charts_and_diagrams_go_through_the_presentation_core() {
        let data = json!({ "kind": "columnStacked", "title": "Sales", "categories": ["Q1", "Q2"], "series": [{ "name": "North", "values": [1.0, 2.0] }, { "name": "South", "values": [3.0, 4.5] }], "legend": true });
        let xml = chart_xml(&data).expect("chart part");
        assert!(xml.contains("c:chartSpace") && xml.contains("stacked"), "{xml}");
        let back = read_chart_xml(&xml).expect("chart back");
        assert_eq!(back["kind"], "columnStacked");
        assert_eq!(back["categories"], json!(["Q1", "Q2"]));
        assert_eq!(back["series"][1]["values"], json!([3.0, 4.5]));
        let object = chart_object(&data, 300.0, 200.0).expect("chart object");
        let back = read_chart_object(&object).expect("chart object back");
        assert_eq!(back["series"][0]["name"], "North");
        let book = chart_workbook(&data).expect("workbook");
        assert_eq!(&book[..2], b"PK");

        let diagram = json!({ "layout": "basicProcess", "colors": "accent2", "style": "flat", "nodes": [{ "text": "Plan", "level": 0 }, { "text": "Do", "level": 0 }, { "text": "Check", "level": 0 }] });
        let parts = diagram_parts(&diagram, 400.0, 200.0, "rId9", 16).expect("diagram parts");
        assert!(parts[0].contains("dgm:dataModel") && parts[0].contains("rId9"));
        assert!(parts[4].contains("dsp:drawing"));
        let back = read_diagram(&parts[0]).expect("diagram back");
        assert_eq!(back["nodes"].as_array().map(Vec::len), Some(3));
        assert_eq!(back["layout"], "basicProcess");
    }
}
