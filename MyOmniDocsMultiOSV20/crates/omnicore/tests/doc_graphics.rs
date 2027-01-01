//! Charts and diagrams in word-processing documents: written as the objects themselves (with the
//! presentation core's writers, which the router installs) and read back as data.

use docscore::model::*;
use serde_json::json;

fn doc_with(kind: &str, data: serde_json::Value) -> Document {
    // The router installs the chart and diagram writers on its first call.
    omnicore::call("formats", &json!({})).unwrap();
    let mut doc = Document::new();
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    let image = Image { src: png.into(), width: 300.0, height: 180.0, alt: kind.into(), graphic: Some(Graphic { kind: kind.into(), data }), ..Default::default() };
    doc.blocks = vec![Block::Paragraph(Paragraph::styled("p", vec![Inline::Image(image)]))];
    doc
}

fn image_of(doc: &Document) -> Image {
    doc.paragraphs().iter().flat_map(|p| p.inlines.iter()).find_map(|i| if let Inline::Image(img) = i { Some(img.clone()) } else { None }).expect("an image")
}

fn names(bytes: &[u8]) -> Vec<String> {
    zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap().file_names().map(str::to_string).collect()
}

fn part(bytes: &[u8], name: &str) -> String {
    use std::io::Read;
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut text = String::new();
    archive.by_name(name).unwrap().read_to_string(&mut text).unwrap();
    text
}

#[test]
fn charts_are_chart_parts_and_chart_objects() {
    let data = json!({ "kind": "column", "title": "Sales", "categories": ["Q1", "Q2", "Q3"], "series": [{ "name": "North", "values": [1.0, 2.0, 3.0] }, { "name": "South", "values": [2.5, 1.5, 4.0] }], "legend": "bottom" });
    let doc = doc_with("chart", data);
    for format in ["docx", "odt", "odocx", "html"] {
        let bytes = docscore::export(&doc, format).unwrap();
        let back = docscore::import(&format!("x.{format}"), &bytes).unwrap();
        let image = image_of(&back);
        let g = image.graphic.as_ref().unwrap_or_else(|| panic!("{format}: no chart"));
        assert_eq!(g.kind, "chart", "{format}");
        assert_eq!(g.data["categories"], json!(["Q1", "Q2", "Q3"]), "{format}");
        assert_eq!(g.data["series"][1]["name"], "South", "{format}");
        assert_eq!(g.data["series"][1]["values"], json!([2.5, 1.5, 4.0]), "{format}");
        assert_eq!(g.data["title"], "Sales", "{format}");
        assert!(image.src.starts_with("data:image/png"), "{format}: the picture comes back too");
    }
    let bytes = docscore::export(&doc, "docx").unwrap();
    let files = names(&bytes);
    assert!(files.contains(&"word/charts/chart1.xml".to_string()) && files.contains(&"word/embeddings/chart1-data.xlsx".to_string()), "{files:?}");
    assert!(part(&bytes, "[Content_Types].xml").contains("drawingml.chart+xml"));
    assert!(part(&bytes, "word/charts/chart1.xml").contains("<c:externalData r:id=\"rId1\">"));
    let xml = part(&bytes, "word/document.xml");
    assert!(xml.contains(r#"<mc:Choice Requires="c">"#) && xml.contains("<c:chart ") && xml.contains("<mc:Fallback>"), "{xml}");
    let bytes = docscore::export(&doc, "odt").unwrap();
    assert!(part(&bytes, "META-INF/manifest.xml").contains("application/vnd.oasis.opendocument.chart"));
    assert!(part(&bytes, "Object 1/content.xml").contains("chart:chart"));
}

#[test]
fn a_chart_part_without_data_of_our_own_reads_back() {
    // The chart object alone (no MyOmniDocs attributes): read from the object.
    let data = json!({ "kind": "line", "title": "", "categories": ["A", "B"], "series": [{ "name": "S", "values": [3.0, 5.0] }], "legend": "none" });
    let doc = doc_with("chart", data);
    let bytes = docscore::export(&doc, "odt").unwrap();
    let content = part(&bytes, "content.xml");
    let stripped = regex_free_strip(&content, " omd:data=\"");
    let stripped = regex_free_strip(&stripped, " omd:graphic=\"");
    let mut zip = docscore::util::ZipOut::new();
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    for i in 0..archive.len() {
        use std::io::Read;
        let mut f = archive.by_index(i).unwrap();
        let name = f.name().to_string();
        let mut buf = Vec::new();
        f.read_to_end(&mut buf).unwrap();
        if name == "content.xml" {
            buf = stripped.clone().into_bytes();
        }
        zip.add(&name, &buf, name == "mimetype").unwrap();
    }
    let back = docscore::import("x.odt", &zip.finish().unwrap()).unwrap();
    let g = image_of(&back).graphic.expect("chart from the object");
    assert_eq!(g.data["kind"], "line");
    assert_eq!(g.data["series"][0]["values"], json!([3.0, 5.0]));
}

/// The text without each attribute that starts with `head` (up to its closing quote).
fn regex_free_strip(text: &str, head: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(head) {
        out.push_str(&rest[..at]);
        let after = &rest[at + head.len()..];
        rest = &after[after.find('"').map(|i| i + 1).unwrap_or(after.len())..];
    }
    out.push_str(rest);
    out
}

#[test]
fn diagrams_are_diagram_parts() {
    let data = json!({ "layout": "basicProcess", "colors": "accent2", "style": "flat", "nodes": [{ "text": "Plan", "level": 0 }, { "text": "Do", "level": 0 }, { "text": "Check", "level": 0 }, { "text": "Act", "level": 0 }] });
    let doc = doc_with("diagram", data);
    for format in ["docx", "odt", "odocx", "html"] {
        let bytes = docscore::export(&doc, format).unwrap();
        let back = docscore::import(&format!("x.{format}"), &bytes).unwrap();
        let g = image_of(&back).graphic.unwrap_or_else(|| panic!("{format}: no diagram"));
        assert_eq!(g.kind, "diagram", "{format}");
        let texts: Vec<&str> = g.data["nodes"].as_array().unwrap().iter().filter_map(|n| n["text"].as_str()).collect();
        assert_eq!(texts, ["Plan", "Do", "Check", "Act"], "{format}");
        assert_eq!(g.data["layout"], "basicProcess", "{format}");
    }
    let bytes = docscore::export(&doc, "docx").unwrap();
    let files = names(&bytes);
    for f in ["data1.xml", "layout1.xml", "quickStyle1.xml", "colors1.xml", "drawing1.xml"] {
        assert!(files.contains(&format!("word/diagrams/{f}")), "{f}: {files:?}");
    }
    let rels = part(&bytes, "word/_rels/document.xml.rels");
    assert!(rels.contains("relationships/diagramData") && rels.contains("relationships/diagramDrawing"), "{rels}");
    let data = part(&bytes, "word/diagrams/data1.xml");
    assert!(!data.contains('\u{1}'), "the drawing's relationship id is filled in");
}

/// A chart with every kind of option the chart engine has (the slide model's form, as the word
/// processor keeps it): kind, trendline, error bars, data labels, axis titles and options, fills.
fn full_chart(kind: &str) -> serde_json::Value {
    json!({
        "kind": kind, "title": "Costs", "categories": ["Start", "Rent", "Wages", "Sales"],
        "series": [{ "name": "Amount", "values": [100.0, -20.0, -35.0, 60.0] }, { "name": "Plan", "values": [90.0, -25.0, -30.0, 70.0] }],
        "legend": "top", "dataLabels": true, "labels": { "value": true, "position": "outside" },
        "xTitle": "Step", "yTitle": "Euro", "yMin": -50.0,
        "seriesOptions": [{ "trendline": { "type": "polynomial", "order": 2, "showR2": true }, "errorBars": { "type": "percent", "value": 5.0 } }],
        "axes": { "value": { "major": 25.0, "numFmt": "0.0" } },
        "fill": "#fdf6e3", "plotFill": "#eee8d5", "colors": ["#1f4e79", "#c55a11"]
    })
}

#[test]
fn a_chart_with_every_option_round_trips_in_every_document_format() {
    for kind in ["waterfall", "line", "columnPercent", "boxWhisker", "bubble"] {
        let data = full_chart(kind);
        let doc = doc_with("chart", data.clone());
        for format in ["docx", "odt", "odocx", "hwpx", "hwp"] {
            let bytes = docscore::export(&doc, format).unwrap_or_else(|e| panic!("{format}: {e}"));
            let back = docscore::import(&format!("x.{format}"), &bytes).unwrap_or_else(|e| panic!("{format}: {e}"));
            let image = image_of(&back);
            let g = image.graphic.as_ref().unwrap_or_else(|| panic!("{kind} {format}: no chart"));
            assert_eq!(g.kind, "chart", "{kind} {format}");
            let d = &g.data;
            let what = format!("{kind} {format}: {d}");
            // (A kind with flags may come back as its base and the flags.)
            let k = d["kind"].as_str().unwrap_or_default();
            assert!(k == kind || (kind == "columnPercent" && k == "column" && d["percent"] == json!(true)), "kind {what}");
            assert_eq!(d["categories"], data["categories"], "{what}");
            assert_eq!(d["series"][1]["values"], data["series"][1]["values"], "{what}");
            assert_eq!(d["seriesOptions"][0]["trendline"]["type"], "polynomial", "trendline {what}");
            assert_eq!(d["seriesOptions"][0]["errorBars"]["type"], "percent", "error bars {what}");
            assert_eq!(d["xTitle"], "Step", "{what}");
            assert_eq!(d["yTitle"], "Euro", "{what}");
            assert_eq!(d["axes"]["value"]["major"], json!(25.0), "{what}");
            assert_eq!(d["fill"], "#fdf6e3", "{what}");
            assert_eq!(d["plotFill"], "#eee8d5", "{what}");
            assert_eq!(d["legend"], "top", "{what}");
            assert_eq!(d["labels"]["position"], "outside", "{what}");
        }
    }
}
