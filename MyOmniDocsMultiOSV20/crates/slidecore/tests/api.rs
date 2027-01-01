use serde_json::{json, Value};
use slidecore::api::call;

#[test]
fn shapes_cover_the_common_presets() {
    let shapes = call("slide.shapes", &json!({})).unwrap();
    let list = shapes.as_array().unwrap();
    assert!(list.len() >= 60, "{}", list.len());
    let ids: Vec<&str> = list.iter().map(|s| s["id"].as_str().unwrap()).collect();
    for need in [
        "rect", "roundRect", "ellipse", "triangle", "rtTriangle", "diamond", "pentagon", "hexagon", "octagon", "parallelogram", "trapezoid", "star5", "star4", "star6", "star8", "rightArrow", "leftArrow", "upArrow", "downArrow", "leftRightArrow", "chevron", "homePlate", "heart",
        "cloud", "lightningBolt", "sun", "moon", "smileyFace", "donut", "can", "cube", "plus", "wedgeRectCallout", "wedgeRoundRectCallout", "wedgeEllipseCallout", "cloudCallout", "flowChartProcess", "flowChartDecision", "flowChartTerminator", "flowChartDocument", "flowChartInputOutput", "flowChartConnector",
        "arc", "blockArc", "bentArrow", "uturnArrow", "curvedRightArrow", "notchedRightArrow", "ribbon2", "wave", "frame", "plaque", "foldedCorner", "bevel", "snip1Rect", "round2SameRect", "teardrop", "pie", "chord", "mathPlus", "mathMinus", "mathMultiply", "mathEqual",
    ] {
        assert!(ids.contains(&need), "missing {need}");
    }
    for s in list {
        let path = s["path"].as_str().unwrap();
        assert!(path.starts_with('M') || path.is_empty(), "{}: {path}", s["id"]);
        assert!(!path.contains("NaN") && !path.contains("inf"), "{}", s["id"]);
        assert_eq!(s["textRect"].as_array().unwrap().len(), 4);
    }
}

#[test]
fn shape_path_follows_size_and_adjustments() {
    let a = call("slide.shapePath", &json!({ "shape": "roundRect", "w": 200, "h": 100 })).unwrap();
    let b = call("slide.shapePath", &json!({ "shape": "roundRect", "w": 200, "h": 100, "adj": { "adj": 50000 } })).unwrap();
    assert_ne!(a["path"], b["path"]);
    // The text rectangle of a full-round rectangle is inset more.
    assert!(b["textRect"][0].as_f64().unwrap() > a["textRect"][0].as_f64().unwrap());
    let r = call("slide.shapePath", &json!({ "shape": "rect", "w": 10, "h": 20 })).unwrap();
    assert_eq!(r["path"], "M0 0 L10 0 L10 20 L0 20 Z");
    // Unknown shapes fall back to a rectangle.
    assert_eq!(call("slide.shapePath", &json!({ "shape": "nope", "w": 10, "h": 20 })).unwrap()["path"], r["path"]);
}

#[test]
fn new_layouts_add_and_outline() {
    let pres = call("slide.new", &json!({ "lang": "en", "theme": "ocean", "size": "4:3" })).unwrap();
    assert_eq!(pres["width"], 720.0);
    assert_eq!(pres["theme"]["id"], "ocean");
    assert_eq!(pres["slides"].as_array().unwrap().len(), 1);
    let pres = call("slide.addSlide", &json!({ "pres": pres, "layout": "twoContent", "lang": "en" })).unwrap();
    assert_eq!(pres["slides"][1]["layout"], "twoContent");
    let layouts = call("slide.layouts", &json!({ "lang": "ko" })).unwrap();
    assert_eq!(layouts.as_object().unwrap().len(), 9);
    assert_eq!(layouts["blank"].as_array().unwrap().len(), 0);
    assert_eq!(layouts["title"][0]["text"]["paragraphs"][0]["runs"][0]["text"], "제목을 입력하세요");
    let pres = call("slide.fromOutline", &json!({ "text": "Plan\nGoals\n- grow\n- hire", "lang": "en" })).unwrap();
    let outline = call("slide.outline", &json!({ "pres": pres })).unwrap();
    assert_eq!(outline[1]["title"], "Goals");
    assert_eq!(outline[1]["body"], json!(["grow", "hire"]));
}

#[test]
fn themes_templates_and_files_through_the_api() {
    let themes = call("slide.themes", &json!({ "lang": "ko" })).unwrap();
    let themes = themes.as_array().unwrap();
    assert!(themes.len() >= 16);
    assert!(themes.iter().filter(|t| t["dark"] == true).count() >= 4);
    assert!(themes.iter().all(|t| t["fonts"]["major"] == "Malgun Gothic"));
    let list = call("slide.templates", &json!({ "lang": "en" })).unwrap();
    let id = list[0]["id"].as_str().unwrap();
    let pres = call("slide.template", &json!({ "id": id, "lang": "en" })).unwrap();
    assert!(call("slide.template", &json!({ "id": "nope" })).is_err());
    let themed = call("slide.applyTheme", &json!({ "pres": pres, "theme": "ember" })).unwrap();
    assert_eq!(themed["theme"]["id"], "ember");
    for format in ["pptx", "potx", "ppsx", "odp", "json"] {
        let data = call("slide.export", &json!({ "pres": themed, "format": format })).unwrap();
        let back: Value = call("slide.import", &json!({ "name": format!("x.{format}"), "data": data })).unwrap();
        assert_eq!(back["slides"].as_array().unwrap().len(), pres["slides"].as_array().unwrap().len(), "{format}");
        assert_eq!(back["theme"]["id"], "ember", "{format}");
    }
    assert!(call("slide.import", &json!({ "name": "x.pptx", "data": "AAAA" })).is_err());
    assert!(call("slide.nope", &json!({})).is_err());
}
