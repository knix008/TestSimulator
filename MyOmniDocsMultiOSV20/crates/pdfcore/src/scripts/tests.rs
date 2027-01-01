use super::*;
use crate::obj::nums;

fn doc() -> Model {
    let mut m = Model::default();
    let pages = m.add(Dict::new().with("Type", name("Pages")));
    let p0 = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, 600.0, 800.0])));
    let p1 = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, 600.0, 800.0])));
    m.root = m.add(Dict::new().with("Type", name("Catalog")).with("Pages", Obj::Ref(pages)));
    m.pages_root = pages;
    m.pages = vec![p0, p1];
    m.sync_pages();
    for (n, y) in [("a", 10.0), ("b", 40.0), ("total", 70.0), ("note", 100.0)] {
        forms::add_field(&mut m, &json!({ "type": "text", "name": n, "page": 0, "rect": [10.0, y, 120.0, 20.0] })).unwrap();
    }
    forms::add_field(&mut m, &json!({ "type": "push", "name": "go", "page": 0, "rect": [200.0, 10.0, 80.0, 24.0] })).unwrap();
    m
}

fn value(m: &Model, n: &str) -> Value {
    forms::value_json(m, &forms::find(m, n).unwrap(), "V")
}

fn script(m: &mut Model, field: &str, trig: &str, js: &str) {
    let f = forms::find(m, field).unwrap();
    set_aa(m, f.obj, trig, Some(js));
}

#[test]
fn printf_and_masks() {
    assert_eq!(printf("%.2f", &[json!(1234.5)]), "1234.50");
    assert_eq!(printf("%,0.2f", &[json!(1234567.891)]), "1,234,567.89");
    assert_eq!(printf("%,2.1f", &[json!(1234.5)]), "1.234,5");
    assert_eq!(printf("%05d|%s|%x", &[json!(42), json!("hi"), json!(255)]), "00042|hi|ff");
    assert_eq!(printf("%+d %%", &[json!(3)]), "+3 %");
    assert_eq!(printx("(999) 999-9999", "5551234567"), "(555) 123-4567");
    assert_eq!(printx(">AAA-999", "abc123"), "ABC-123");
}

#[test]
fn custom_calculation_format_and_validation() {
    let mut m = doc();
    script(&mut m, "total", "C", "event.value = this.getField('a').value * 2 + Number(getField('b').value);");
    let total = forms::find(&m, "total").unwrap().obj;
    crate::formprops::order(&mut m, total, true);
    script(&mut m, "total", "F", "event.value = util.printf('$%,0.2f', event.value);");
    forms::set_fields(&mut m, &json!({ "values": { "a": "1500", "b": "0.25" } })).unwrap();
    assert_eq!(value(&m, "total"), json!("3000.25"));
    let read = forms::read(&m);
    let total = read.iter().find(|f| f["name"] == "total").unwrap();
    assert_eq!(total["shown"], json!("$3,000.25"));
    assert_eq!(total["calculate"]["kind"], json!("custom"));
    assert_eq!(total["format"]["kind"], json!("custom"));

    // A check of its own refuses, with a message of the document.
    script(&mut m, "note", "V", "if (event.value.length > 3) { app.alert('Too long'); event.rc = false; }");
    let out = event(&mut m, &json!({ "kind": "commit", "field": "note", "value": "abcdef" })).unwrap();
    assert_eq!(out["rc"], json!(false));
    assert_eq!(out["alerts"][0]["message"], json!("Too long"));
    assert_eq!(value(&m, "note"), json!(""));
    let out = event(&mut m, &json!({ "kind": "commit", "field": "note", "value": "abc" })).unwrap();
    assert_eq!(out["rc"], json!(true));
    assert_eq!(value(&m, "note"), json!("abc"));
}

#[test]
fn keystrokes_and_built_in_formats() {
    let mut m = doc();
    let f = forms::find(&m, "a").unwrap();
    crate::formjs::write(&mut m, f.obj, &json!({ "format": { "kind": "number", "decimals": 2, "separators": 0 } })).unwrap();
    let out = event(&mut m, &json!({ "kind": "keystroke", "field": "a", "value": "12", "change": "x", "selStart": 2, "selEnd": 2 })).unwrap();
    assert_eq!(out["rc"], json!(false));
    let out = event(&mut m, &json!({ "kind": "keystroke", "field": "a", "value": "12", "change": "5", "selStart": 2, "selEnd": 2 })).unwrap();
    assert_eq!(out["rc"], json!(true));
    let out = event(&mut m, &json!({ "kind": "commit", "field": "a", "value": "1,234.5" })).unwrap();
    assert_eq!(out["rc"], json!(true));
    assert_eq!(value(&m, "a"), json!("1234.5"));
    // Upper case as it is typed.
    script(&mut m, "note", "K", "event.change = event.change.toUpperCase();");
    let out = event(&mut m, &json!({ "kind": "keystroke", "field": "note", "value": "", "change": "abc" })).unwrap();
    assert_eq!(out["change"], json!("ABC"));
}

#[test]
fn buttons_show_hide_and_ask() {
    let mut m = doc();
    let go = forms::find(&m, "go").unwrap();
    op(&mut m, "setFieldAction", &json!({ "name": "go", "action": { "kind": "hide", "fields": ["note"], "then": [{ "kind": "script", "script": "getField('a').value = 'clicked'; this.pageNum = 1;" }] } })).unwrap().unwrap();
    let out = event(&mut m, &json!({ "kind": "mouse", "field": "go", "widget": go.widgets[0].to_string() })).unwrap();
    assert_eq!(out["go"], json!(1));
    assert_eq!(value(&m, "a"), json!("clicked"));
    let read = forms::read(&m);
    assert_eq!(read.iter().find(|f| f["name"] == "note").unwrap()["visibility"], json!("hidden"));

    // A question: the event stops, and runs again with the answer.
    op(&mut m, "setFieldAction", &json!({ "name": "go", "action": { "kind": "script", "script": "if (app.alert('Clear?', 2, 2) == 4) getField('a').value = ''; else getField('b').value = 'kept';" } })).unwrap().unwrap();
    let out = event(&mut m, &json!({ "kind": "mouse", "field": "go" })).unwrap();
    assert_eq!(out["ask"]["buttons"], json!("yesNo"));
    assert_eq!(value(&m, "a"), json!("clicked"));
    event(&mut m, &json!({ "kind": "mouse", "field": "go", "answers": [4] })).unwrap();
    assert_eq!(value(&m, "a"), json!(""));
    event(&mut m, &json!({ "kind": "mouse", "field": "go", "answers": [3] })).unwrap();
    assert_eq!(value(&m, "b"), json!("kept"));
}

#[test]
fn document_and_page_scripts() {
    let mut m = doc();
    set_scripts(&mut m, &json!({ "document": [{ "name": "init", "script": "function twice(x) { return x * 2; } var opened = 0;" }], "open": { "kind": "script", "script": "getField('a').value = twice(21); app.alert('Welcome');" } })).unwrap();
    let s = summary(&m);
    assert_eq!(s["document"][0]["name"], json!("init"));
    assert_eq!(s["open"]["kind"], json!("script"));
    let out = event(&mut m, &json!({ "kind": "open" })).unwrap();
    assert_eq!(value(&m, "a"), json!("42"));
    assert_eq!(out["alerts"].as_array().unwrap().len(), 1);
    set_page_actions(&mut m, &json!({ "page": 1, "open": { "kind": "script", "script": "getField('b').value = util.printd('yyyy-mm-dd', new Date(2026, 11, 21));" } })).unwrap();
    event(&mut m, &json!({ "kind": "pageOpen", "page": 1 })).unwrap();
    assert_eq!(value(&m, "b"), json!("2026-12-21"));
    // The persistent global object.
    event(&mut m, &json!({ "kind": "console", "script": "global.seen = 7;" })).unwrap();
    let out = event(&mut m, &json!({ "kind": "console", "script": "global.seen + 1" })).unwrap();
    assert_eq!(out["result"], json!("8"));
    // No way out of the document.
    let out = event(&mut m, &json!({ "kind": "console", "script": "app.openDoc('/etc/passwd')" })).unwrap();
    assert!(out["errors"][0].as_str().unwrap().contains("not allowed"));
    assert!(set_scripts(&mut m, &json!({ "document": [{ "name": "bad", "script": "function (" }] })).is_err());
}
