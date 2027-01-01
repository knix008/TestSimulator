//! Macros that work with several documents: what they ask of the page, and what they make of its answers.

use serde_json::{json, Value as Json};
use std::cell::Cell;
use vbahost::api::call;

fn ask(method: &str, args: Json) -> Json {
    call(method, &args).unwrap_or_else(|e| panic!("{method}: {e}"))
}

struct App {
    id: String,
    book: Json,
    state: Json,
}
impl App {
    fn new(host: &'static str, code: &str, state: Json) -> App {
        thread_local!(static N: Cell<u32> = const { Cell::new(0) });
        let n = N.with(|n| n.replace(n.get() + 1));
        let id = format!("{host}{n}{:?}", std::thread::current().id());
        let (dir, documents) = match host {
            "sheet" => ("xl", json!(["ThisWorkbook", "Sheet1"])),
            "word" => ("word", json!(["ThisDocument"])),
            _ => ("ppt", json!([])),
        };
        let made = ask("vba.create", json!({ "host": dir, "documents": documents }));
        let mut list: Vec<Json> = ask("vba.read", json!({ "data": made["data"] }))["modules"].as_array().unwrap().iter().map(|m| json!({ "name": m["name"], "was": m["name"], "kind": m["kind"], "code": m["code"] })).collect();
        list.push(json!({ "name": "Module1", "kind": "module", "code": code }));
        let data = ask("vba.write", json!({ "data": made["data"], "modules": list }))["data"].clone();
        let book = if host == "sheet" { sheetcore::api::call("sheet.new", &json!({})).unwrap()["id"].clone() } else { Json::Null };
        let loaded = ask("vba.load", json!({ "id": id, "host": host, "book": book, "data": data, "lang": "en", "functions": true, "clock": 46375.5 }));
        assert_eq!(loaded["errors"], json!([]));
        App { id, book, state }
    }
    /// Runs Main; `page` answers each question. → (the last reply, the output, the questions, the wishes)
    fn run(&self, mut page: impl FnMut(&Json) -> Json) -> (Json, String, Vec<Json>, Vec<Json>) {
        let mut r = ask("vba.start", json!({ "id": self.id, "macro": "Main", "state": self.state, "budget": 1_000_000 }));
        let (mut out, mut asked, mut wishes) = (String::new(), Vec::new(), Vec::new());
        let mut model = Json::Null;
        loop {
            if r["model"].is_object() {
                model = r["model"].take();
            }
            out += r["output"].as_str().unwrap_or("");
            wishes.extend(r["wishes"].as_array().cloned().unwrap_or_default());
            match r["status"].as_str().unwrap() {
                "ask" => {
                    asked.push(r["ask"].clone());
                    let answer = page(&r["ask"]);
                    r = ask("vba.answer", json!({ "id": self.id, "answer": answer, "budget": 1_000_000 }));
                }
                "more" => r = ask("vba.resume", json!({ "id": self.id, "budget": 1_000_000 })),
                _ => {
                    r["model"] = model;
                    return (r, out, asked, wishes);
                }
            }
        }
    }
}
fn kinds(asked: &[Json]) -> Vec<&str> {
    asked.iter().map(|q| q["kind"].as_str().unwrap()).collect()
}
fn shown(book: &Json, sheet: usize, a: &str) -> String {
    let (r, c) = sheetcore::addr::parse_cell(a).unwrap();
    sheetcore::api::with_workbook(book.as_u64().unwrap() as u32, |wb| wb.display(sheet, r, c)).unwrap()
}
fn new_book() -> Json {
    sheetcore::api::call("sheet.new", &json!({})).unwrap()["id"].clone()
}

#[test]
fn workbooks() {
    let code = r#"
Sub Main()
    Dim wb As Workbook, src As Workbook, ws As Worksheet, v
    Debug.Print Workbooks.Count; ThisWorkbook.Name; ActiveWorkbook Is ThisWorkbook
    Set src = Workbooks.Open("C:\data\in.xlsx", ReadOnly:=True)
    Debug.Print Workbooks.Count; ActiveWorkbook.Name; src.FullName; ActiveWorkbook Is ThisWorkbook
    src.Sheets(1).Range("A1").Value = "from far"
    Range("A2").Value = 5
    src.Sheets(1).Range("A1:A2").Copy ThisWorkbook.Sheets(1).Range("B2")
    v = src.Sheets(1).Range("A1:A2").Value
    ThisWorkbook.Sheets(1).Range("D1:D2").Value = v
    src.Sheets(1).Range("A1").Copy
    ThisWorkbook.Activate
    Range("F1").Select
    ActiveSheet.Paste
    src.Sheets(1).Copy After:=ThisWorkbook.Sheets(ThisWorkbook.Sheets.Count)
    Debug.Print ThisWorkbook.Sheets.Count; ActiveWorkbook.Name
    src.Close SaveChanges:=False
    Debug.Print Workbooks.Count
    Set wb = Workbooks.Add
    wb.Sheets(1).Range("A1").Value = "new"
    wb.SaveAs "C:\data\out.xlsx"
    Debug.Print wb.Name; wb.Path
    Workbooks("out.xlsx").Close True
    On Error Resume Next
    Set src = Workbooks("nothing.xlsx")
    Debug.Print Err.Number
    v = wb.Sheets.Count
    Debug.Print Err.Number <> 0
End Sub"#;
    let app = App::new("sheet", code, json!({ "key": "1", "name": "Home.xlsm", "path": "C:\\data", "docs": [], "selection": { "sheet": 0, "ranges": [], "r": 0, "c": 0 } }));
    let (far, made) = (new_book(), new_book());
    let (r, out, asked, _) = app.run(|q| match q["kind"].as_str().unwrap() {
        "openDoc" => json!({ "key": "2", "name": "in.xlsx", "path": "C:\\data", "book": far }),
        "newDoc" => json!({ "key": "3", "name": "Book2", "path": "", "book": made }),
        "closeDoc" if q["doc"] == "2" => {
            assert_eq!(shown(&far, 0, "A2"), "5");
            json!(true)
        }
        "saveBook" => {
            assert_eq!(shown(&made, 0, "A1"), "new");
            json!({ "renamed": { "key": "3", "name": "out.xlsx", "path": "C:\\data" } })
        }
        _ => json!(true),
    });
    assert_eq!(r["status"], "done", "{r}");
    assert_eq!(kinds(&asked), ["openDoc", "closeDoc", "newDoc", "saveBook", "closeDoc"]);
    assert_eq!(asked[0]["readOnly"], true);
    assert_eq!((&asked[1]["doc"], &asked[1]["save"]), (&json!("2"), &json!(false)));
    assert_eq!((&asked[3]["doc"], &asked[3]["name"]), (&json!("3"), &json!("C:\\data\\out.xlsx")));
    assert_eq!(out, " 1 Home.xlsmTrue\n 2 in.xlsxC:\\data\\in.xlsxFalse\n 2 Home.xlsm\n 1 \nout.xlsxC:\\data\n 9 \nTrue\n");
    let home = |a: &str| shown(&app.book, 0, a);
    assert_eq!([home("B2"), home("B3"), home("D1"), home("D2"), home("F1")], ["from far", "5", "from far", "5", "from far"]);
    assert_eq!(shown(&app.book, 1, "A1"), "from far");
}

#[test]
fn an_open_workbook_is_asked_for() {
    let code = "Sub Main()\nDebug.Print Workbooks(\"Other\").Name\nWorkbooks(\"Other\").Sheets(1).Range(\"A1\").Value = 3\nApplication.OnTime Now + TimeSerial(0, 0, 5), \"Later\"\nApplication.OnKey \"^+{F1}\", \"Later\"\nDebug.Print Application.UserName\nEnd Sub\nSub Later()\nEnd Sub";
    let app = App::new("sheet", code, json!({ "key": "1", "name": "Home.xlsm", "path": "", "user": "Kim", "docs": [{ "key": "7", "name": "Other.xlsx", "path": "D:\\x" }] }));
    let other = new_book();
    let (r, out, asked, wishes) = app.run(|_| json!({ "key": "7", "name": "Other.xlsx", "path": "D:\\x", "book": other }));
    assert_eq!((r["status"].as_str(), kinds(&asked)), (Some("done"), vec!["attach"]), "{r}");
    assert_eq!(out, "Other.xlsx\nKim\n");
    assert_eq!(shown(&other, 0, "A1"), "3");
    assert_eq!(wishes[0]["macro"], "Later");
    assert!((wishes[0]["at"].as_f64().unwrap() - 46375.5 - 5.0 / 86400.0).abs() < 1e-6, "{wishes:?}");
    assert_eq!(wishes[1], json!({ "kind": "onkey", "key": "^+{F1}", "macro": "Later" }));
    // The user says no.
    let (r, ..) = app.run(|_| Json::Null);
    assert_eq!(r["error"]["number"], 70, "{r}");
}

#[test]
fn documents() {
    let code = r#"
Sub Main()
    Dim d As Document, i
    Set d = Documents.Open(FileName:="C:\a\letter.docx")
    Debug.Print Documents.Count; ActiveDocument.Name; Len(d.Content.Text) > 3
    d.Paragraphs(1).Range.InsertBefore "Dear "
    ThisDocument.Content.InsertAfter d.Paragraphs(1).Range.Text
    d.Content.Copy
    ThisDocument.Activate
    Selection.EndKey 6
    Selection.Paste
    d.Close SaveChanges:=wdDoNotSaveChanges
    For i = 1 To Documents.Count
        Debug.Print Documents(i).Name
    Next
End Sub"#;
    let model = |t: &str| docscore::api::call("import", &json!({ "name": "a.txt", "data": base64::Engine::encode(&base64::engine::general_purpose::STANDARD, t) })).unwrap();
    let app = App::new("word", code, json!({ "key": "1", "name": "Home.docm", "path": "", "docs": [], "model": model("home") }));
    let mut last = Json::Null;
    let (r, out, asked, _) = app.run(|q| match q["kind"].as_str().unwrap() {
        "openDoc" => json!({ "key": "2", "name": "letter.docx", "path": "C:\\a", "state": { "name": "letter.docx", "path": "C:\\a", "model": model("Sir or Madam") } }),
        _ => {
            last = q.clone();
            json!(true)
        }
    });
    assert_eq!(r["status"], "done", "{r}");
    assert_eq!(kinds(&asked), ["openDoc", "closeDoc"]);
    assert_eq!((&last["save"], &last["doc"]), (&json!(false), &json!("2")));
    assert_eq!(out, " 2 letter.docxTrue\nHome.docm\n");
    let t = r["model"].to_string();
    assert_eq!(t.matches("Dear Sir or Madam").count(), 2, "{t}");
}

#[test]
fn presentations() {
    let code = r#"
Sub Main()
    Dim p As Presentation
    Set p = Presentations.Add
    p.Slides.AddSlide(1, p.SlideMaster.CustomLayouts(1)).Shapes(1).TextFrame.TextRange.Text = "made"
    p.SaveAs "C:\a\made.pptx"
    Debug.Print Presentations.Count; ActivePresentation.Name
    p.Close
    Debug.Print Presentations.Count
End Sub"#;
    let pres = || slidecore::api::call("slide.new", &json!({})).unwrap();
    let app = App::new("slide", code, json!({ "key": "1", "name": "Home.pptm", "path": "", "docs": [], "pres": pres() }));
    let (r, out, asked, _) = app.run(|q| match q["kind"].as_str().unwrap() {
        "newDoc" => json!({ "key": "2", "name": "Presentation2", "path": "", "state": { "name": "Presentation2", "path": "", "pres": pres() } }),
        "saveBook" => json!({ "renamed": { "key": "2", "name": "made.pptx", "path": "C:\\a" } }),
        _ => json!(true),
    });
    assert_eq!(r["status"], "done", "{r}");
    assert_eq!(kinds(&asked), ["newDoc", "saveBook", "closeDoc"]);
    assert_eq!(out, " 2 made.pptx\n 1 \n");
}

#[test]
fn the_application_tells_of_new_documents() {
    let made = ask("vba.create", json!({ "host": "xl", "documents": ["ThisWorkbook", "Sheet1"] }));
    let code = "Private WithEvents App As Application\nSub Start()\nSet App = Application\nEnd Sub\nPrivate Sub App_WorkbookOpen(ByVal Wb As Workbook)\nDebug.Print \"opened \"; Wb.Name\nEnd Sub";
    let data = ask("vba.write", json!({ "data": made["data"], "modules": [{ "name": "ThisWorkbook", "was": "ThisWorkbook", "kind": "document", "code": code }, { "name": "Sheet1", "was": "Sheet1", "kind": "document", "code": "" }] }))["data"].clone();
    let loaded = ask("vba.load", json!({ "id": "ev", "host": "sheet", "book": new_book(), "data": data, "lang": "en" }));
    assert!(loaded["handlers"].as_array().unwrap().contains(&json!("workbookopen")), "{loaded}");
    let state = json!({ "key": "1", "name": "Home.xlsm", "path": "", "docs": [{ "key": "2", "name": "In.xlsx", "path": "" }] });
    ask("vba.start", json!({ "id": "ev", "macro": "ThisWorkbook.Start", "state": state, "budget": 100000 }));
    let r = ask("vba.start", json!({ "id": "ev", "event": { "name": "workbookopen", "doc": "2" }, "state": state, "budget": 100000 }));
    assert_eq!((r["status"].as_str(), r["output"].as_str()), (Some("done"), Some("opened In.xlsx\n")), "{r}");
}

#[test]
fn the_macro_project_is_seen_and_changed() {
    let code = r#"
Sub Main()
    Dim p As VBProject, c As VBIDE.VBComponent, m As CodeModule, x
    Set p = ThisWorkbook.VBProject
    Debug.Print p.Name; p.VBComponents.Count
    For Each c In p.VBComponents
        Debug.Print c.Name; c.Type; c.CodeModule.CountOfLines
    Next
    Set m = p.VBComponents("Module1").CodeModule
    Debug.Print m.Lines(1, 1); "|"; m.CountOfDeclarationLines; m.ProcStartLine("Two", 0); m.ProcBodyLine("two", 0); m.ProcCountLines("Two", 0); m.ProcOfLine(6, 0); m.Find("y = 2", 1, 1, -1, -1)
    m.ReplaceLine 3, "    x = 10"
    m.InsertLines 4, "    x = 11"
    m.DeleteLines 1
    m.AddFromString "Dim late"
    Set c = p.VBComponents.Add(1)
    c.Name = "Made"
    c.CodeModule.AddFromString "Sub Hello()" & vbCrLf & "End Sub"
    p.VBComponents.Import "C:\w\Tool.cls"
    p.VBComponents("Old").Export "C:\w\Old.bas"
    p.VBComponents.Remove p.VBComponents("Old")
    Debug.Print Application.VBE.ActiveVBProject.VBComponents.Count
    On Error Resume Next
    p.VBComponents.Remove p.VBComponents("ThisWorkbook")
    Debug.Print Err.Number;
    c.Name = "two words"
    Debug.Print Err.Number
End Sub"#;
    let a = App::new("sheet", code, json!({ "key": "1", "name": "A.xlsm", "path": "C:\\w" }));
    let source = "Option Explicit\r\nSub One()\r\n    x = 1\r\nEnd Sub\r\n' The second\r\nSub Two()\r\n    y = 2\r\nEnd Sub\r\n";
    let modules = json!({ "name": "VBAProject", "modules": [{ "name": "ThisWorkbook", "kind": "document", "code": "" }, { "name": "Module1", "kind": "module", "code": source }, { "name": "Old", "kind": "module", "code": "Sub A()\r\nEnd Sub" }] });
    let (r, out, asked, wishes) = a.run(|q| match q["kind"].as_str().unwrap() {
        "modules" => modules.clone(),
        "open" => json!({ "text": "VERSION 1.0 CLASS\r\nBEGIN\r\n  MultiUse = -1  'True\r\nEND\r\nAttribute VB_Name = \"Tool\"\r\nPublic n\r\n" }),
        _ => json!(true),
    });
    assert_eq!(r["status"], "done", "{r}");
    assert_eq!(out, "VBAProject 3 \nThisWorkbook 100  0 \nModule1 1  8 \nOld 1  2 \nOption Explicit| 1  5  6  4 TwoTrue\n 4 \n 5  5 \n");
    assert_eq!(kinds(&asked), ["modules", "open", "save"]);
    assert_eq!(asked[2]["text"], "Attribute VB_Name = \"Old\"\r\nSub A()\r\nEnd Sub\r\n");
    // The page gets the modules as they are in the end, with the names they had.
    let last = wishes.iter().rfind(|w| w["kind"] == "modules").unwrap()["modules"].clone();
    let names: Vec<(&str, &str, &str)> = last.as_array().unwrap().iter().map(|m| (m["name"].as_str().unwrap(), m["was"].as_str().unwrap(), m["kind"].as_str().unwrap())).collect();
    assert_eq!(names, [("ThisWorkbook", "ThisWorkbook", "document"), ("Module1", "Module1", "module"), ("Made", "", "module"), ("Tool", "", "class")]);
    assert_eq!(last[1]["code"], "Dim late\r\nSub One()\r\n    x = 10\r\n    x = 11\r\nEnd Sub\r\n' The second\r\nSub Two()\r\n    y = 2\r\nEnd Sub\r\n");
    // Without the user's setting the project stays shut.
    let (r, _, _, wishes) = a.run(|_| json!({ "error": "not open to macros", "number": 1004 }));
    assert!(r["status"] == "failed" && r["error"]["number"] == 1004 && wishes.is_empty(), "{r}");
}

#[test]
fn closing_quitting_keys_and_a_file_by_its_path() {
    let a = App::new("sheet", "Sub Main()\nDim b\nSet b = GetObject(\"C:\\w\\in.xlsx\")\nDebug.Print b.Name; GetObject(, \"Excel.Application\").Workbooks.Count\nApplication.SendKeys \"^c\"\nThisWorkbook.SendMail Array(\"a@example.org\", \"b@example.org\"), \"Report\"\nb.Close False\nApplication.Quit\nEnd Sub", json!({ "key": "1", "name": "A.xlsm", "path": "C:\\w" }));
    let (_, out, asked, _) = a.run(|q| match q["kind"].as_str().unwrap() {
        "openDoc" => json!({ "key": "2", "name": "in.xlsx", "path": "C:\\w", "book": new_book(), "state": {} }),
        _ => json!(true),
    });
    assert_eq!((out.as_str(), kinds(&asked)), ("in.xlsx 2 \n", vec!["openDoc", "act", "mail", "closeDoc", "quit"]));
    assert_eq!((&asked[1]["text"], &asked[3]["save"]), (&json!("^c"), &json!(false)));
    assert_eq!(asked[2]["messages"], json!([{ "to": ["a@example.org", "b@example.org"], "subject": "Report", "document": true }]));
}
