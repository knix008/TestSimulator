//! Headings keep their numbers, and those without stay without, through every format that knows headings.
use hangulcore::api::App;
use serde_json::{json, Value};

fn shown(a: &mut App, doc: &Value) -> Vec<String> {
    let d = a.call("save", &json!({ "doc": doc, "format": "txt", "copy": true }), &[]).unwrap().1;
    String::from_utf8(d).unwrap().trim_start_matches('\u{FEFF}').lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect()
}

#[test]
fn numbers_of_headings() {
    let mut a = App::new();
    let numbered = a.call("new", &json!({ "name": "a" }), &[]).unwrap().0["doc"].clone();
    for (level, text) in [(1, "하나"), (2, "작은 것"), (2, "다른 것"), (1, "둘")] {
        a.call("insert_text", &json!({ "doc": numbered, "text": text }), &[]).unwrap();
        a.call("apply_style", &json!({ "doc": numbered, "name": format!("개요 {level}") }), &[]).unwrap();
        a.call("insert_text", &json!({ "doc": numbered, "text": "\n" }), &[]).unwrap();
    }
    let plain = a.call("open", &json!({ "name": "x.md" }), "# 하나\n\n글\n\n## 작은 것\n\n글\n".as_bytes()).unwrap().0["doc"].clone();
    let mut bad = vec![];
    for doc in [&numbered, &plain] {
        let want = shown(&mut a, doc);
        println!("{want:?}");
        for f in ["docx", "odt", "hwpx", "hwp"] {
            let data = a.call("save", &json!({ "doc": doc, "format": f, "copy": true }), &[]).unwrap().1;
            let back = a.call("open", &json!({ "name": format!("x.{f}") }), &data).unwrap().0["doc"].clone();
            println!("{f}: {:?}", shown(&mut a, &back));
            if shown(&mut a, &back) != want { bad.push(f) }
        }
    }
    assert!(bad.is_empty(), "{bad:?}");
}
