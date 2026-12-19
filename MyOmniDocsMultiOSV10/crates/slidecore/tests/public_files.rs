//! What reading and writing public presentation files showed: damaged files, odd levels, diagrams with
//! pictures, links in tables, tiny outlines.
use serde_json::{json, Value};
use slidecore::{export, import, Pres};

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

fn deck(elements: Value) -> Pres {
    serde_json::from_value(json!({ "width": 960, "height": 540, "slides": [
        { "id": "s1", "layout": "blank", "elements": elements },
        { "id": "s2", "layout": "blank", "elements": [] }
    ] }))
    .unwrap()
}

fn again(p: &Pres, format: &str) -> Pres {
    import(&format!("a.{format}"), &export(p, format).unwrap()).unwrap()
}

#[test]
fn a_level_that_does_not_exist() {
    let p = deck(json!([{ "id": "a", "type": "text", "x": 10, "y": 10, "w": 300, "h": 100,
        "text": { "paragraphs": [{ "level": 4096, "bullet": { "type": "char", "char": "•" }, "runs": [{ "text": "deep" }] }] } }]));
    for format in ["pptx", "odp", "fodp", "ppt"] {
        assert_eq!(again(&p, format).slides[0].elements[0].plain_text(), "deep", "{format}");
    }
}

#[test]
fn a_damaged_legacy_file_is_refused_or_read_but_never_stops_the_program() {
    let whole = export(&deck(json!([{ "id": "a", "type": "text", "x": 10, "y": 10, "w": 300, "h": 100, "text": { "paragraphs": [{ "runs": [{ "text": "text" }] }] } }])), "ppt").unwrap();
    for i in (512..whole.len()).step_by(37) {
        let mut d = whole.clone();
        d[i] = 0xFF;
        let _ = slidecore::import_native("a.ppt", &d);
    }
}

#[test]
fn diagrams_keep_pictures_edges_and_links() {
    let text = json!({ "paragraphs": [{ "runs": [{ "text": "go", "link": "https://example.com/" }] }] });
    let p = deck(json!([{ "id": "d", "type": "diagram", "x": 100, "y": 100, "w": 400, "h": 200,
        "diagram": { "layout": "basicBlockList", "colors": "accent1", "style": "flat", "nodes": [{ "text": "go", "level": 0 }] },
        "children": [
            { "id": "d-1", "type": "shape", "shape": "rect", "x": 100, "y": 100, "w": 200, "h": 100, "fill": { "type": "image", "src": PNG }, "text": text },
            { "id": "d-2", "type": "shape", "shape": "rect", "x": 300, "y": 100, "w": 100, "h": 100, "fill": { "type": "solid", "color": "#ff0000" }, "effects": { "bevel": { "kind": "circle", "w": 5, "h": 2 } } }
        ] }]));
    let q = again(&p, "pptx");
    let kids = serde_json::to_value(&q.slides[0].elements[0].children).unwrap();
    assert!(kids[0]["fill"]["src"].as_str().is_some_and(|s| s.starts_with("data:image/png")), "{kids}");
    assert_eq!(kids[0]["text"]["paragraphs"][0]["runs"][0]["link"], "https://example.com/");
    assert_eq!(kids[1]["effects"]["bevel"]["w"], 5.0);
}

#[test]
fn links_between_slides_in_a_table_titles_anywhere_and_lines_in_descriptions() {
    let p = deck(json!([
        { "id": "t", "type": "table", "x": 10, "y": 10, "w": 200, "h": 30, "table": { "rows": [[{ "text": { "paragraphs": [{ "runs": [{ "text": "next", "link": "#slide=s2" }] }] } }]], "colWidths": [200], "rowHeights": [30] } },
        { "id": "h", "type": "text", "placeholder": "title", "x": 10, "y": 100, "w": 200, "h": 30, "alt": "one\ntwo", "text": { "paragraphs": [{ "runs": [{ "text": "Heading" }] }] } }
    ]));
    let q = again(&p, "pptx");
    let v = serde_json::to_value(&q.slides[0].elements).unwrap();
    assert_eq!(v[0]["table"]["rows"][0][0]["text"]["paragraphs"][0]["runs"][0]["link"], format!("#slide={}", q.slides[1].id));
    assert_eq!((&v[1]["placeholder"], &v[1]["alt"]), (&json!("title"), &json!("one\ntwo")));
}

#[test]
fn a_small_outline_keeps_its_detail() {
    // As a file has it inside a group whose own units are far smaller than points.
    let p = deck(json!([{ "id": "g", "type": "shape", "shape": "rect", "x": 10, "y": 10, "w": 0.5, "h": 0.5, "fill": { "type": "solid", "color": "#ff0000" },
        "custom": { "w": 1000, "h": 1000, "path": "M0 0 L333 127 L1000 1000 Z" } }]));
    let q = again(&p, "pptx");
    let c = q.slides[0].elements[0].custom.clone().unwrap();
    let n: Vec<f64> = c.path.split(|c: char| !(c.is_ascii_digit() || c == '.')).filter_map(|v| v.parse().ok()).collect();
    assert!((n[2] / c.w - 0.333).abs() < 0.002 && (n[3] / c.h - 0.127).abs() < 0.002, "{} {} {}", c.w, c.h, c.path);
}
