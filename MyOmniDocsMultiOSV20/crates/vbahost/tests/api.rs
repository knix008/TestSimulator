//! The page's calls: a project read, changed and run through them.

use serde_json::{json, Value as Json};
use vbahost::api::call;

fn ask(method: &str, args: Json) -> Json {
    call(method, &args).unwrap_or_else(|e| panic!("{method}: {e}"))
}
fn project(host: &str, documents: &[&str], modules: Json) -> Json {
    let made = ask("vba.create", json!({ "host": host, "documents": documents }));
    let mut list: Vec<Json> = ask("vba.read", json!({ "data": made["data"] }))["modules"].as_array().unwrap().iter().map(|m| json!({ "name": m["name"], "was": m["name"], "kind": m["kind"], "code": m["code"] })).collect();
    for m in modules.as_array().unwrap() {
        match list.iter_mut().find(|x| x["name"] == m["name"]) {
            Some(x) => x["code"] = m["code"].clone(),
            None => list.push(m.clone()),
        }
    }
    ask("vba.write", json!({ "data": made["data"], "modules": list }))["data"].clone()
}

#[test]
fn a_workbook() {
    let book = sheetcore::api::call("sheet.new", &json!({})).unwrap()["id"].clone();
    let data = project("xl", &["ThisWorkbook", "Sheet1"], json!([
        { "name": "Module1", "kind": "module", "code": "Dim n As Long\nSub Fill()\n  n = n + 1\n  Range(\"A1\").Value = n\n  Range(\"A2\").Formula = \"=Twice(A1)\"\n  Debug.Print \"filled\"\nEnd Sub\nFunction Twice(x)\n  Twice = x * 2\nEnd Function\nSub Forever()\n  Do\n    Range(\"B1\").Value = Range(\"B1\").Value + 1\n  Loop\nEnd Sub\nSub Wrong()\n  Range(\"C1\").Value = 1\n  x = 1 / 0\nEnd Sub\nSub Greet()\n  Range(\"D1\").Value = InputBox(\"Name?\")\nEnd Sub" },
        { "name": "ThisWorkbook", "kind": "document", "code": "Private Sub Workbook_Open()\n  Sheets(1).Range(\"E1\").Value = \"open\"\nEnd Sub\nPrivate Sub Workbook_BeforeClose(Cancel As Boolean)\n  Cancel = True\nEnd Sub" },
        { "name": "Sheet1", "kind": "document", "code": "Private Sub Worksheet_Change(ByVal Target As Range)\n  If Target.Address = \"$G$1\" Then Range(\"G2\").Value = UCase(Target.Value)\nEnd Sub" }
    ]));
    let loaded = ask("vba.load", json!({ "id": "a", "host": "sheet", "book": book, "data": data, "lang": "en", "functions": true }));
    assert_eq!(loaded["errors"], json!([]));
    assert_eq!(loaded["functions"], json!(["TWICE"]));
    assert_eq!(loaded["macros"].as_array().unwrap().len(), 4, "{loaded}");
    let cell = |a: &str| {
        let (r, c) = sheetcore::addr::parse_cell(a).unwrap();
        sheetcore::api::with_workbook(book.as_u64().unwrap() as u32, |wb| wb.display(0, r, c)).unwrap()
    };
    let state = json!({ "name": "Book1.xlsm", "selection": { "sheet": 0, "ranges": [], "r": 0, "c": 0 } });
    let start = |m: &str| ask("vba.start", json!({ "id": "a", "macro": m, "state": state, "budget": 100000 }));
    for n in ["1", "2"] {
        let r = start("Fill");
        assert_eq!((r["status"].as_str(), r["output"].as_str()), (Some("done"), Some("filled\n")), "{r}");
        assert!(r["delta"].is_object());
        assert_eq!(cell("A1"), n);
    }
    assert_eq!(cell("A2"), "4");
    // One undo step a run.
    sheetcore::api::call("sheet.undo", &json!({ "id": book })).unwrap();
    assert_eq!(cell("A1"), "1");
    // An endless loop is cut into slices and can be stopped; the page sees the cells then.
    let mut r = start("Forever");
    for _ in 0..3 {
        assert_eq!(r["status"], "more");
        r = ask("vba.resume", json!({ "id": "a", "budget": 20000 }));
    }
    let r = ask("vba.stop", json!({ "id": "a" }));
    assert!(r["delta"].is_object(), "{r}");
    assert!(cell("B1").parse::<u32>().unwrap() > 100);
    let r = start("Wrong");
    assert_eq!((&r["status"], &r["error"]["number"], &r["error"]["line"], &r["error"]["module"]), (&json!("failed"), &json!(11), &json!(18), &json!("Module1")), "{r}");
    assert_eq!(cell("C1"), "1");
    let r = start("Greet");
    assert_eq!((&r["status"], &r["ask"]["kind"]), (&json!("ask"), &json!("inputbox")), "{r}");
    assert_eq!(ask("vba.answer", json!({ "id": "a", "answer": "Lee" }))["status"], "done");
    assert_eq!(cell("D1"), "Lee");
    // Events.
    let event = |e: Json| ask("vba.start", json!({ "id": "a", "event": e, "state": state }));
    assert_eq!(event(json!({ "name": "open" }))["status"], "done");
    assert_eq!(cell("E1"), "open");
    assert_eq!(event(json!({ "name": "beforeclose" }))["cancel"], true);
    assert_eq!(event(json!({ "name": "newsheet", "sheet": 0 }))["status"], "idle");
    sheetcore::api::call("sheet.apply", &json!({ "id": book, "label": "input", "ops": [{ "op": "set", "sheet": 0, "r": 0, "c": 6, "input": "abc" }] })).unwrap();
    let r = event(json!({ "name": "change", "sheet": 0, "ranges": [{ "r1": 0, "c1": 6, "r2": 0, "c2": 6 }] }));
    assert_eq!((r["status"].as_str(), cell("G2")), (Some("done"), "ABC".to_string()), "{r}");
    // Step by step.
    let r = ask("vba.start", json!({ "id": "a", "macro": "Fill", "state": state, "step": true }));
    assert_eq!((&r["status"], &r["line"]), (&json!("paused"), &json!(3)), "{r}");
    let r = ask("vba.resume", json!({ "id": "a", "step": true }));
    assert_eq!(r["line"], 4);
    assert!(r["locals"].to_string().contains("[\"n\",\"Long\",\"3\"]"), "{r}");
    assert_eq!(ask("vba.resume", json!({ "id": "a", "step": false }))["status"], "done");
    // A new sheet gets a module of its own.
    sheetcore::api::call("sheet.apply", &json!({ "id": book, "label": "sheet", "ops": [{ "op": "addSheet", "name": "More" }] })).unwrap();
    let s = ask("vba.sync", json!({ "data": data, "book": book }));
    assert_eq!(s["changed"], true);
    let names: Vec<Json> = ask("vba.read", json!({ "data": s["data"] }))["modules"].as_array().unwrap().iter().map(|m| m["name"].clone()).collect();
    assert_eq!(names, ["ThisWorkbook", "Sheet1", "Module1", "Sheet2"].map(Json::from), "{names:?}");
    assert_eq!(ask("vba.sync", json!({ "data": s["data"], "book": book }))["changed"], false);
    ask("vba.close", json!({ "id": "a" }));
    assert!(call("vba.start", &json!({ "id": "a", "macro": "Fill" })).is_err());
}

#[test]
fn a_document_and_a_presentation() {
    let data = project("word", &["ThisDocument"], json!([
        { "name": "Module1", "kind": "module", "code": "Sub Hi()\n  ActiveDocument.Range.InsertAfter \"!\"\nEnd Sub" },
        { "name": "ThisDocument", "kind": "document", "code": "Private Sub Document_Open()\n  Selection.TypeText \"Opened. \"\nEnd Sub" }
    ]));
    let l = ask("vba.load", json!({ "id": "w", "host": "word", "data": data, "lang": "ko" }));
    assert_eq!(l["macros"], json!([{ "module": "Module1", "name": "Hi", "line": 1 }]));
    let model = serde_json::to_value(docscore::model::Document { blocks: vec![docscore::model::Block::para("p", "Hello")], ..Default::default() }).unwrap();
    let r = ask("vba.start", json!({ "id": "w", "macro": "Hi", "state": { "model": model, "name": "a.docm" } }));
    assert!(r["model"].to_string().contains("Hello!"), "{r}");
    assert_eq!(r["changed"], true);
    // The caret goes there and back as a bookmark.
    let mut at = docscore::model::Document { blocks: vec![docscore::model::Block::para("p", "Hello")], ..Default::default() };
    if let docscore::model::Block::Paragraph(p) = &mut at.blocks[0] {
        p.inlines.extend(["bm:", "bme:"].map(|f| docscore::model::Inline::Field { field: format!("{f}_macro_selection") }));
    }
    let r = ask("vba.start", json!({ "id": "w", "event": { "name": "open" }, "state": { "model": at } }));
    let t = r["model"].to_string();
    let place = |s: &str| t.find(s).unwrap_or_else(|| panic!("{s}: {t}"));
    assert!(place("Hello") < place("Opened. ") && place("Opened. ") < place("bm:_macro_selection"), "{r}");
    let data = project("ppt", &[], json!([{ "name": "Module1", "kind": "module", "code": "Sub AddOne()\n  With ActivePresentation.Slides.Add(1, ppLayoutText)\n    .Shapes(1).TextFrame.TextRange.Text = \"Made\"\n  End With\nEnd Sub\nSub Bad(\nEnd Sub" }]));
    let l = ask("vba.load", json!({ "id": "s", "host": "slide", "data": data, "lang": "ko" }));
    assert_eq!((l["errors"][0]["line"].as_u64(), l["errors"][0]["module"].as_str()), (Some(6), Some("Module1")), "{l}");
    let data = project("ppt", &[], json!([{ "name": "Module1", "kind": "module", "code": "Sub AddOne()\n  With ActivePresentation.Slides.Add(1, ppLayoutText)\n    .Shapes(1).TextFrame.TextRange.Text = \"Made\"\n  End With\nEnd Sub" }]));
    ask("vba.load", json!({ "id": "s", "host": "slide", "data": data, "lang": "ko" }));
    let pres = slidecore::api::call("slide.new", &json!({})).unwrap();
    let r = ask("vba.start", json!({ "id": "s", "macro": "AddOne", "state": { "pres": pres } }));
    assert!(r["pres"].to_string().contains("Made"), "{r}");
}
