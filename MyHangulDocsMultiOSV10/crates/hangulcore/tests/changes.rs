//! Recorded changes stay with their authors, dates and places in every format that knows them.
use hangulcore::api::App;
use serde_json::{json, Value};

#[test]
fn recorded_changes_are_kept() {
    let mut a = App::new();
    let doc = a.call("sample", &json!({ "n": 39, "name": "x" }), &[]).unwrap().0["doc"].clone();
    let told = |a: &mut App, doc: &Value| -> Vec<Value> {
        a.call("changes", &json!({ "doc": doc }), &[]).unwrap().0.as_array().unwrap().iter().map(|c| json!([c["kind"], c["author"], c["date"], c["text"]])).collect()
    };
    let before = told(&mut a, &doc);
    assert!(before.len() >= 4, "the example has {} changes", before.len());
    for f in ["hwpx", "hwp", "docx"] {
        let data = a.call("save", &json!({ "doc": doc, "format": f, "copy": true }), &[]).unwrap().1;
        let back = a.call("open", &json!({ "name": format!("x.{f}") }), &data).unwrap().0["doc"].clone();
        assert_eq!(before, told(&mut a, &back), "{f}");
        // And once more from what was read.
        let again = a.call("save", &json!({ "doc": back, "format": "hwpx", "copy": true }), &[]).unwrap().1;
        let back = a.call("open", &json!({ "name": "y.hwpx" }), &again).unwrap().0["doc"].clone();
        assert_eq!(before, told(&mut a, &back), "{f}, then hwpx");
    }
    // Where changes cannot be recorded the deleted words are left out, the new ones stay.
    let gone = before.iter().find(|c| c[0] == "delete").unwrap()[3].as_str().unwrap().to_string();
    let new = before.iter().find(|c| c[0] == "insert").unwrap()[3].as_str().unwrap().to_string();
    for f in ["md", "txt", "html"] {
        let data = a.call("save", &json!({ "doc": doc, "format": f, "copy": true }), &[]).unwrap().1;
        let text = String::from_utf8(data).unwrap();
        assert!(text.contains(&format!("아침 {new}")) && !text.contains(&format!("아침 {gone}")), "{f}");
    }
    assert_eq!(before, told(&mut a, &doc), "saving a copy leaves the document alone");
}
