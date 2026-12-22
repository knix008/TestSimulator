//! Charts beyond the basic kinds in .pptx and .odp: combos with a second axis, trendlines, error bars, labels,
//! axis options and the kinds of the newer chart part.

#[allow(dead_code)]
mod common;

use serde_json::{json, Value};
use slidecore::model::{Chart, El, Pres, Series};
use slidecore::pptx::parts;

fn chart(kind: &str, more: Value) -> Chart {
    let ser = |n: &str, v: &[f64]| Series { name: n.into(), values: v.to_vec(), ..Default::default() };
    Chart {
        kind: kind.into(),
        title: "Sales".into(),
        categories: ["A", "B", "C", "D"].map(String::from).to_vec(),
        series: vec![ser("Open", &[10.0, 12.0, 17.0, 15.25]), ser("High", &[15.0, 18.0, 20.0, 16.0]), ser("Low", &[8.0, 11.0, 14.0, 9.0]), ser("Close", &[12.0, 17.0, 15.0, 10.123456])],
        more: more.as_object().cloned().unwrap_or_default(),
        ..Default::default()
    }
}

fn all() -> Vec<Chart> {
    let mut v: Vec<Chart> = ["column", "columnStacked", "columnPercent", "bar", "barStacked", "barPercent", "line", "lineMarkers", "lineStacked", "linePercent", "area", "areaStacked", "areaPercent", "pie", "pieExploded", "doughnut", "scatter", "bubble", "radar", "radarFilled", "stockOHLC", "heatmap", "funnel", "sunburst", "surface", "surfaceWire", "contour", "contourWire"]
        .iter()
        .map(|k| chart(k, json!({})))
        .collect();
    let mut hlc = chart("stockHLC", json!({}));
    hlc.series.remove(0);
    v.push(hlc);
    let mut tree = chart("treemap", json!({}));
    tree.categories = ["Fruit > Apple", "Fruit > Pear", "Nuts > Almond", "Nuts > Hazel"].map(String::from).to_vec();
    v.push(tree);
    v.push(chart("histogram", json!({ "binning": { "mode": "count", "count": 4, "overflow": 18 } })));
    v.push(chart("pareto", json!({})));
    v.push(chart("boxWhisker", json!({ "box": { "quartiles": "exclusive", "mean": true, "outliers": false } })));
    v.push(chart("waterfall", json!({ "totals": [3] })));
    // True 3-D, pie of pie and bar of pie, stock with volume (the first series), filled maps.
    v.push(chart("column3D", json!({ "view3d": { "rotX": 25.0, "rotY": 40.0, "perspective": 40.0 }, "shape": "cylinder" })));
    v.push(chart("bar3D", json!({ "view3d": { "rightAngle": true } })));
    v.push(chart("line3D", json!({})));
    v.push(chart("area3D", json!({ "view3d": { "depth": 200.0 } })));
    v.push(chart("pie3D", json!({ "view3d": { "rotX": 45.0 } })));
    v.push(chart("pieOfPie", json!({ "ofPie": { "split": "val", "value": 12.0, "second": 60.0 } })));
    v.push(chart("barOfPie", json!({})));
    v.push(chart("stockVHLC", json!({})));
    v.push(chart("filledMap", json!({ "map": { "area": "world" } })));
    let mut c = chart(
        "combo",
        json!({
            "seriesOptions": [
                { "type": "column", "trendline": { "type": "polynomial", "order": 3, "showEquation": true, "showR2": true } },
                { "type": "line", "secondary": true, "smooth": true, "marker": true, "errorBars": { "type": "percent", "value": 10 } },
                { "type": "area", "errorBars": { "type": "fixed", "value": 2, "direction": "plus" } },
                { "type": "line", "secondary": true }
            ],
            "labels": { "value": true, "category": true, "position": "center", "numFmt": "0.0" },
            "axes": { "value": { "major": 5, "numFmt": "0.0" }, "category": { "reverse": true }, "secondary": { "max": 40, "title": "Right" } },
            "fill": "#fafafa",
            "plotFill": "#eeeeee"
        }),
    );
    (c.y_min, c.y_max) = (Some(0.0), Some(30.0));
    v.push(c);
    v
}

fn deck(charts: &[Chart]) -> Pres {
    let mut p = common::sample();
    for s in &mut p.slides {
        s.elements.retain(|e| e.kind != "chart");
    }
    for (i, c) in charts.iter().enumerate() {
        p.slides[0].elements.push(El { id: format!("ch{i}"), kind: "chart".into(), x: 20.0, y: 20.0, w: 300.0, h: 200.0, chart: Some(c.clone()), ..Default::default() });
    }
    p
}

fn charts_of(p: &Pres) -> Vec<Chart> {
    p.slides[0].elements.iter().filter_map(|e| e.chart.clone()).collect()
}

fn color(n: roxmltree::Node) -> Option<String> {
    n.attribute("val").map(|v| format!("#{}", v.to_lowercase()))
}

#[test]
fn every_kind_comes_back_from_pptx() {
    let want: Vec<Chart> = all();
    let bytes = slidecore::export(&deck(&want), "pptx").unwrap();
    let mut zip = slidecore::util::ZipIn::open(&bytes).unwrap();
    let names: Vec<String> = zip.names();
    assert_eq!(names.iter().filter(|n| n.starts_with("ppt/charts/chartEx")).count(), 7);
    for n in names.iter().filter(|n| n.starts_with("ppt/charts/") && n.ends_with(".xml")) {
        let xml = zip.text(n).unwrap();
        roxmltree::Document::parse(&xml).unwrap_or_else(|e| panic!("{n}: {e}"));
        assert!(xml.contains("externalData r:id=\"rId1\""), "{n}");
    }
    // Each has a workbook that opens.
    let book = zip.bytes("ppt/embeddings/chartData1.xlsx").unwrap();
    let sheet = slidecore::util::ZipIn::open(&book).unwrap().text("xl/worksheets/sheet1.xml").unwrap();
    assert!(sheet.contains("<v>15.25</v>") && sheet.contains(">High<"));
    let got = charts_of(&slidecore::import("a.pptx", &bytes).unwrap());
    assert_eq!(got.len(), want.len());
    for (g, w) in got.iter().zip(&want) {
        assert_eq!(parts::plain_chart(g), parts::plain_chart(w), "{}", w.kind);
    }
}

/// What the part says without our copy, as another program would see it.
#[test]
fn the_classic_part_says_the_options_itself() {
    let theme = slidecore::themes::default_theme();
    for w in all() {
        let w = parts::plain_chart(&w);
        if ["histogram", "pareto", "boxWhisker", "waterfall", "funnel", "treemap", "sunburst", "filledMap"].contains(&w.kind.as_str()) {
            continue;
        }
        let mut xml = parts::write_chart(&w, &theme);
        if let Some(a) = xml.find("<c:extLst><c:ext uri=\"urn") {
            xml.replace_range(a..xml.rfind("</c:chartSpace>").unwrap(), "");
        }
        let g = parts::read_chart(&xml, &color).unwrap();
        assert_eq!((&g.kind, g.stacked, g.percent), (&w.kind, w.stacked, w.percent));
        if w.kind != "bubble" {
            assert_eq!(g.series.iter().map(|s| s.values.clone()).collect::<Vec<_>>(), w.series.iter().map(|s| s.values.clone()).collect::<Vec<_>>(), "{}", w.kind);
        }
        for k in ["view3d", "shape", "ofPie"] {
            assert_eq!(g.more.get(k), w.more.get(k), "{} {k}", w.kind);
        }
        if w.kind == "combo" {
            for k in ["seriesOptions", "labels", "axes", "fill", "plotFill"] {
                assert_eq!(g.more.get(k), w.more.get(k), "{k}");
            }
            assert_eq!((g.y_min, g.y_max), (w.y_min, w.y_max));
        }
    }
}

#[test]
fn another_programs_change_wins() {
    let theme = slidecore::themes::default_theme();
    let w = chart("column", json!({ "binning": { "mode": "count", "count": 3 } }));
    let xml = parts::write_chart(&w, &theme);
    assert!(xml.contains("urn:myomnidocs:slide"));
    assert_eq!(parts::read_chart(&xml, &color).unwrap().more, w.more);
    let g = parts::read_chart(&xml.replacen("<c:v>12</c:v>", "<c:v>99</c:v>", 1), &color).unwrap();
    assert_eq!(g.series[0].values[1], 99.0);
    assert!(!g.more.contains_key("binning"));
}

#[test]
fn chart_objects_say_the_options_too() {
    let theme = slidecore::themes::default_theme();
    for w in all() {
        let w = parts::plain_chart(&w);
        let xml = slidecore::odp::chart_object(&w, &theme, 300.0, 200.0);
        let g = slidecore::odp::read_chart(&xml).unwrap_or_else(|| panic!("{}", w.kind));
        if ["column", "bar", "line", "area", "pie", "doughnut", "scatter", "radar", "radarFilled", "combo"].contains(&w.kind.as_str()) {
            assert_eq!((&g.kind, g.stacked, g.percent), (&w.kind, w.stacked, w.percent));
            assert_eq!(g.more.get("markers"), w.more.get("markers"), "{}", w.kind);
        }
        if w.kind == "combo" {
            let a = &g.more["seriesOptions"];
            assert_eq!(a[0]["trendline"], json!({ "type": "polynomial", "order": 3.0, "showEquation": true, "showR2": true }));
            assert_eq!(a[1], json!({ "type": "line", "secondary": true, "smooth": true, "marker": true, "errorBars": { "type": "percent", "value": 10.0 } }));
            assert_eq!(a[2]["errorBars"]["direction"], "plus");
            assert_eq!(g.more["axes"], json!({ "value": { "major": 5.0 }, "category": { "reverse": true }, "secondary": { "max": 40.0, "title": "Right" } }));
        }
    }
    let want = all();
    for f in ["odp", "fodp", "ppt"] {
        let got = charts_of(&slidecore::import(&format!("a.{f}"), &slidecore::export(&deck(&want), f).unwrap()).unwrap());
        assert_eq!(got.len(), want.len(), "{f}");
        for (g, w) in got.iter().zip(&want) {
            assert_eq!(parts::plain_chart(g), parts::plain_chart(w), "{f} {}", w.kind);
        }
    }
}
