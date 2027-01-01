use super::*;
use crate::ops::apply;
use crate::workbook::Workbook;
use serde_json::json;

fn book_with(cells: &[(&str, &str)]) -> Workbook {
    crate::eval::testutil::doc(cells)
}

fn run(wb: &mut Workbook, ops: Json) -> Result<(), String> {
    let list = ops.as_array().cloned().unwrap_or_else(|| vec![ops.clone()]);
    let before = wb.doc.clone();
    let fx = apply(wb, &list)?;
    if fx.undoable {
        wb.push_undo("test", before);
    }
    Ok(())
}

fn style_at<'a>(wb: &'a Workbook, a: &str) -> &'a Style {
    let (r, c) = crate::addr::parse_cell(a).unwrap();
    wb.styles.get(wb.doc.sheets[0].get(r, c).map_or(0, |c| c.style))
}

const A1B2: &str = "{\"r1\":0,\"c1\":0,\"r2\":1,\"c2\":1}";

fn ranges() -> Json {
    json!([serde_json::from_str::<Json>(A1B2).unwrap()])
}

#[test]
fn applies_a_builtin_style_by_parts() {
    let mut wb = book_with(&[("A1", "1"), ("B2", "x")]);
    run(&mut wb, json!({ "op": "style", "sheet": 0, "ranges": ranges(), "patch": { "numFmt": "0.0", "italic": true } })).unwrap();
    run(&mut wb, json!({ "op": "cellStyle", "sheet": 0, "ranges": ranges(), "name": "Good" })).unwrap();
    let s = style_at(&wb, "A1");
    assert_eq!(s.style_name.as_deref(), Some("Good"));
    assert_eq!(s.fill.as_deref(), Some("#c6efce"));
    assert_eq!(s.color.as_deref(), Some("#006100"));
    // Font is replaced (italic gone); the number format is kept (Good has no number part).
    assert_eq!(s.italic, None);
    assert_eq!(s.num_fmt.as_deref(), Some("0.0"));
    // Number styles only set the format.
    run(&mut wb, json!({ "op": "cellStyle", "sheet": 0, "ranges": ranges(), "name": "Percent" })).unwrap();
    let s = style_at(&wb, "B2");
    assert_eq!(s.num_fmt.as_deref(), Some("0%"));
    assert_eq!(s.fill.as_deref(), Some("#c6efce"));
    assert_eq!(s.style_name.as_deref(), Some("Percent"));
    assert!(run(&mut wb, json!({ "op": "cellStyle", "sheet": 0, "ranges": ranges(), "name": "Nope" })).is_err());
    wb.undo();
    assert_eq!(style_at(&wb, "A1").style_name.as_deref(), Some("Good"));
}

#[test]
fn modifying_a_style_updates_its_cells_and_custom_styles_work() {
    let mut wb = book_with(&[("A1", "1")]);
    run(&mut wb, json!({ "op": "cellStyle", "sheet": 0, "ranges": ranges(), "name": "Bad" })).unwrap();
    run(&mut wb, json!({ "op": "defineCellStyle", "name": "Bad", "style": { "name": "Bad", "style": { "color": "#112233", "fill": "#ffeeee" }, "parts": ["font", "fill"] } })).unwrap();
    assert_eq!(style_at(&wb, "A1").color.as_deref(), Some("#112233"));
    let list = api::call_book("sheet.cellStyles", &mut wb, &json!({})).unwrap();
    let bad = list["styles"].as_array().unwrap().iter().find(|s| s["name"] == "Bad").unwrap().clone();
    assert_eq!(bad["modified"], json!(true));
    // A custom style: create, apply, rename, delete.
    run(&mut wb, json!({ "op": "defineCellStyle", "name": "Mine", "style": { "name": "Mine", "style": { "bold": true, "numFmt": "0.000" } } })).unwrap();
    run(&mut wb, json!({ "op": "cellStyle", "sheet": 0, "ranges": ranges(), "name": "Mine" })).unwrap();
    assert_eq!(style_at(&wb, "B1").bold, Some(true));
    run(&mut wb, json!({ "op": "defineCellStyle", "name": "Ours", "rename": "Mine", "style": { "name": "Ours", "style": { "bold": true, "numFmt": "0.000" } } })).unwrap();
    assert_eq!(style_at(&wb, "B1").style_name.as_deref(), Some("Ours"));
    run(&mut wb, json!({ "op": "defineCellStyle", "name": "Ours", "style": null })).unwrap();
    assert_eq!(style_at(&wb, "B1").style_name, None);
    assert_eq!(style_at(&wb, "B1").bold, None);
    assert!(run(&mut wb, json!({ "op": "defineCellStyle", "name": "Normal", "style": null })).is_err());
}

#[test]
fn a_theme_change_recolors_theme_colours_and_fonts() {
    let mut wb = book_with(&[("A1", "1")]);
    run(&mut wb, json!({ "op": "cellStyle", "sheet": 0, "ranges": ranges(), "name": "Accent1" })).unwrap();
    run(&mut wb, json!({ "op": "style", "sheet": 0, "ranges": [{"r1":3,"c1":0,"r2":3,"c2":0}], "patch": { "color": "#ed7d31", "colorTheme": "5", "font": "Arial", "fontTheme": "minor" } })).unwrap();
    assert_eq!(style_at(&wb, "A1").fill.as_deref(), Some("#4472c4"));
    let ocean = gallery::themes().into_iter().find(|t| t.name == "Ocean").unwrap();
    run(&mut wb, json!({ "op": "theme", "theme": ocean })).unwrap();
    assert_eq!(style_at(&wb, "A1").fill.as_deref(), Some("#0f6fc6"));
    assert_eq!(style_at(&wb, "A4").color.as_deref(), Some("#009dd9"));
    assert_eq!(style_at(&wb, "A4").font.as_deref(), Some("Verdana"));
    // A plain colour replaces the reference.
    run(&mut wb, json!({ "op": "style", "sheet": 0, "ranges": [{"r1":3,"c1":0,"r2":3,"c2":0}], "patch": { "color": "#123456" } })).unwrap();
    assert_eq!(style_at(&wb, "A4").color_theme, None);
    wb.undo();
    wb.undo();
    assert_eq!(style_at(&wb, "A1").fill.as_deref(), Some("#4472c4"));
    // Tints follow too.
    assert_eq!(theme_color(&gallery::default_theme(), "4:0.8").as_deref(), Some("#dae3f3"));
    assert!(run(&mut wb, json!({ "op": "theme", "theme": { "name": "x", "colors": ["#000000"], "major": "a", "minor": "b" } })).is_err());
}

#[test]
fn workbook_data_stays_on_the_first_sheet() {
    let mut wb = book_with(&[("A1", "1")]);
    run(&mut wb, json!({ "op": "addSheet" })).unwrap();
    run(&mut wb, json!({ "op": "bookProps", "props": { "subject": "Budget", "company": "Home" } })).unwrap();
    run(&mut wb, json!({ "op": "moveSheet", "from": 0, "to": 1 })).unwrap();
    assert_eq!(book(&wb.doc).unwrap().props.get("subject").map(|s| s.as_str()), Some("Budget"));
    assert!(wb.doc.sheets[1].misc.book.is_none());
    run(&mut wb, json!({ "op": "deleteSheet", "sheet": 0 })).unwrap();
    assert_eq!(book(&wb.doc).unwrap().props.get("company").map(|s| s.as_str()), Some("Home"));
}

#[test]
fn controls_cameras_threads_and_queries_are_kept_and_shift() {
    let mut wb = book_with(&[("A1", "1"), ("D1", "a"), ("D2", "b")]);
    run(
        &mut wb,
        json!([
            { "op": "control", "sheet": 0, "id": "k1", "control": { "id": "k1", "kind": "dropdown", "x": 10, "y": 10, "w": 90, "h": 22, "link": "$B$3", "range": "$D$1:$D$2", "macro": "Run1" } },
            { "op": "camera", "sheet": 0, "id": "m1", "camera": { "id": "m1", "source": "A1:B3", "x": 200, "y": 0, "w": 100, "h": 60 } },
            { "op": "thread", "sheet": 0, "id": "t1", "thread": { "id": "t1", "r": 2, "c": 1, "author": "Kim", "time": "2026-12-18T10:00:00", "text": "Check this", "replies": [{ "id": "t1r1", "author": "Lee", "text": "Done" }] } },
            { "op": "query", "sheet": 0, "id": "q1", "query": { "id": "q1", "kind": "text", "source": "data.csv", "r": 4, "c": 0, "rows": 2, "cols": 2 } }
        ]),
    )
    .unwrap();
    run(&mut wb, json!({ "op": "insertRows", "sheet": 0, "at": 0, "count": 1 })).unwrap();
    let m = &wb.doc.sheets[0].misc;
    assert_eq!(m.controls[0].link.as_deref(), Some("$B$4"));
    assert_eq!(m.controls[0].range.as_deref(), Some("$D$2:$D$3"));
    assert_eq!(m.controls[0].macro_name.as_deref(), Some("Run1"));
    assert_eq!(m.cameras[0].source, "A2:B4");
    assert_eq!((m.threads[0].r, m.threads[0].c), (3, 1));
    assert_eq!(m.queries[0].r, 5);
    // The lossless json keeps everything.
    let back = crate::json::load(&crate::json::save(&wb), "en").unwrap();
    assert_eq!(back.doc.sheets[0].misc, wb.doc.sheets[0].misc);
    // Delete by id; unknown ids are refused.
    run(&mut wb, json!({ "op": "control", "sheet": 0, "id": "k1", "control": null })).unwrap();
    assert!(wb.doc.sheets[0].misc.controls.is_empty());
    assert!(run(&mut wb, json!({ "op": "camera", "sheet": 0, "id": "zz", "camera": null })).is_err());
}

#[test]
fn notes_become_threaded_comments() {
    let mut wb = book_with(&[("A1", "1")]);
    run(&mut wb, json!({ "op": "comment", "sheet": 0, "r": 0, "c": 0, "note": { "author": "Kim", "text": "old note" } })).unwrap();
    run(&mut wb, json!({ "op": "notesToThreads", "sheet": 0, "time": "2026-12-18T09:00:00" })).unwrap();
    let s = &wb.doc.sheets[0];
    assert!(s.get(0, 0).unwrap().note.is_none());
    assert_eq!(s.misc.threads.len(), 1);
    assert_eq!(s.misc.threads[0].text, "old note");
    assert_eq!(s.misc.threads[0].author, "Kim");
    assert!(run(&mut wb, json!({ "op": "notesToThreads", "sheet": 0 })).is_err());
}

#[test]
fn accessibility_finds_the_usual_problems() {
    let mut wb = book_with(&[("A1", "Name"), ("A2", "x"), ("A5", "y")]);
    run(
        &mut wb,
        json!([
            { "op": "merge", "sheet": 0, "range": { "r1": 0, "c1": 0, "r2": 0, "c2": 1 } },
            { "op": "style", "sheet": 0, "ranges": [{"r1":1,"c1":0,"r2":1,"c2":0}], "patch": { "color": "#cccccc", "fill": "#ffffff" } },
            { "op": "image", "sheet": 0, "id": "i1", "image": { "id": "i1", "x": 0, "y": 0, "w": 10, "h": 10, "src": "data:image/png;base64,AA==" } }
        ]),
    )
    .unwrap();
    let out = check::accessibility(&wb);
    let kinds: Vec<&str> = out["issues"].as_array().unwrap().iter().map(|i| i["kind"].as_str().unwrap()).collect();
    for k in ["sheetName", "altText", "merged", "contrast", "blankRows"] {
        assert!(kinds.contains(&k), "{k} missing in {kinds:?}");
    }
    assert!(check::contrast("#000000", "#ffffff").unwrap() > 20.0);
    run(&mut wb, json!({ "op": "image", "sheet": 0, "id": "i1", "image": { "id": "i1", "x": 0, "y": 0, "w": 10, "h": 10, "src": "data:image/png;base64,AA==", "alt": "Logo" } })).unwrap();
    let out = check::accessibility(&wb);
    assert!(!out["issues"].as_array().unwrap().iter().any(|i| i["kind"] == "altText"));
}

#[test]
fn inspector_reports_and_removes() {
    let mut wb = book_with(&[("A1", "1"), ("A2", "2"), ("A3", "='[Other.xlsx]Sheet1'!A1")]);
    run(
        &mut wb,
        json!([
            { "op": "comment", "sheet": 0, "r": 0, "c": 0, "note": { "author": "Kim", "text": "n" } },
            { "op": "hide", "sheet": 0, "rows": [1] },
            { "op": "props", "title": "T", "author": "Kim" },
            { "op": "control", "sheet": 0, "id": "k1", "control": { "id": "k1", "kind": "checkbox", "caption": "Ok" } }
        ]),
    )
    .unwrap();
    let rep = check::inspect(&wb);
    let count = |id: &str| rep["sections"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap()["count"].as_u64().unwrap();
    assert_eq!(count("comments"), 1);
    assert_eq!(count("hiddenRowsCols"), 1);
    assert_eq!(count("props"), 2);
    assert_eq!(count("controls"), 1);
    assert_eq!(count("personal"), 1);
    assert_eq!(count("externalLinks"), 1);
    run(&mut wb, json!({ "op": "inspectRemove", "what": ["comments", "hiddenRowsCols", "props", "controls", "personal", "externalLinks"] })).unwrap();
    let rep = check::inspect(&wb);
    for s in rep["sections"].as_array().unwrap() {
        assert_eq!(s["count"], json!(0), "{s}");
    }
    // The hidden row was deleted: "2" is gone and A2 now holds the former A3.
    assert!(wb.doc.sheets[0].hidden_rows.is_empty());
    assert_ne!(wb.display(0, 1, 0), "2");
}

#[test]
fn text_import_wizard_options() {
    let b64 = |s: &[u8]| crate::util::b64(s);
    let text = "skip me\nname;\"a;b\";;007;2026/12/03\nx;y;z;1;2026/01/02\n";
    let out = import::parse_text(&json!({ "data": b64(text.as_bytes()), "delimiters": ";", "qualifier": "\"", "startRow": 2, "types": ["general", "general", "skip", "text", "date:YMD"] })).unwrap();
    assert_eq!(out["rows"][0], json!(["name", "a;b", "'007", "2026-12-03"]));
    assert_eq!(out["total"], json!(2));
    // Consecutive delimiters as one.
    let out = import::parse_text(&json!({ "data": b64(b"a  b   c"), "delimiters": " ", "merge": true })).unwrap();
    assert_eq!(out["rows"][0], json!(["a", "b", "c"]));
    // Fixed width.
    let out = import::parse_text(&json!({ "data": b64(b"AAA  12\nBB   345"), "mode": "fixed", "breaks": [5] })).unwrap();
    assert_eq!(out["rows"], json!([["AAA", "12"], ["BB", "345"]]));
    // An encoding by name.
    let (euc, _, _) = encoding_rs::EUC_KR.encode("가,나");
    let out = import::parse_text(&json!({ "data": b64(&euc), "encoding": "euc-kr", "delimiters": "," })).unwrap();
    assert_eq!(out["rows"][0], json!(["가", "나"]));
    assert_eq!(out["encoding"], json!("euc-kr"));
}

#[test]
fn reads_another_workbook_and_web_tables() {
    let mut other = book_with(&[("A1", "Item"), ("B1", "Qty"), ("A2", "Pen"), ("B2", "=2*3")]);
    other.recalc_all();
    let bytes = crate::io::xlsx::write(&other).unwrap();
    let data = crate::util::b64(&bytes);
    let peek = import::peek_workbook(&json!({ "data": data, "name": "o.xlsx" })).unwrap();
    assert_eq!(peek["sheets"][0]["used"], json!("A1:B2"));
    let r = import::read_range(&json!({ "data": data, "name": "o.xlsx", "sheet": 0, "range": "A1:B2" })).unwrap();
    assert_eq!(r["rows"], json!([["Item", "Qty"], ["Pen", "6"]]));
    let t = import::html_tables(&json!({ "html": "<p>x</p><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>" })).unwrap();
    assert_eq!(t["tables"][0]["rows"], json!([["A", "B"], ["1", "2"]]));
}

fn rich_book() -> Workbook {
    let mut wb = book_with(&[("A1", "1"), ("B1", "2"), ("C1", "3")]);
    let ocean = gallery::themes().into_iter().find(|t| t.name == "Ocean").unwrap();
    run(
        &mut wb,
        json!([
            { "op": "theme", "theme": ocean },
            { "op": "cellStyle", "sheet": 0, "ranges": [{"r1":0,"c1":0,"r2":0,"c2":0}], "name": "Good" },
            { "op": "cellStyle", "sheet": 0, "ranges": [{"r1":0,"c1":1,"r2":0,"c2":1}], "name": "40% - Accent2" },
            { "op": "defineCellStyle", "name": "Mine", "style": { "name": "Mine", "style": { "bold": true, "numFmt": "0.000" }, "parts": ["font", "number"] } },
            { "op": "cellStyle", "sheet": 0, "ranges": [{"r1":0,"c1":2,"r2":0,"c2":2}], "name": "Mine" },
            { "op": "bookProps", "props": { "subject": "Plan", "keywords": "a b", "company": "Home", "manager": "Kim" } },
            { "op": "control", "sheet": 0, "id": "k1", "control": { "id": "k1", "kind": "checkbox", "caption": "Done", "x": 80, "y": 44, "w": 90, "h": 22, "link": "$E$1", "value": 1 } },
            { "op": "control", "sheet": 0, "id": "k2", "control": { "id": "k2", "kind": "dropdown", "x": 80, "y": 88, "w": 120, "h": 22, "link": "$E$2", "range": "$A$1:$C$1", "lines": 5, "value": 2 } },
            { "op": "control", "sheet": 0, "id": "k3", "control": { "id": "k3", "kind": "scroll", "x": 80, "y": 132, "w": 120, "h": 18, "link": "$E$3", "min": 0, "max": 50, "step": 2, "page": 10, "horizontal": true, "value": 6 } },
            { "op": "control", "sheet": 0, "id": "k4", "control": { "id": "k4", "kind": "button", "caption": "Go", "x": 300, "y": 44, "w": 80, "h": 26, "macro": "Run1", "alt": "Runs the report" } },
            { "op": "thread", "sheet": 0, "id": "t1", "thread": { "id": "t1", "r": 1, "c": 1, "author": "Kim", "time": "2026-12-18T10:00:00", "text": "Why?", "resolved": true, "replies": [{ "id": "r1", "author": "Lee", "time": "2026-12-18T11:00:00", "text": "Because" }] } },
            { "op": "comment", "sheet": 0, "r": 3, "c": 0, "note": { "author": "Kim", "text": "a note" } },
            { "op": "camera", "sheet": 0, "id": "m1", "camera": { "id": "m1", "source": "Sheet1!A1:C1", "x": 400, "y": 200, "w": 120, "h": 30, "alt": "Totals" } },
            { "op": "image", "sheet": 0, "id": "i1", "image": { "id": "i1", "x": 0, "y": 300, "w": 10, "h": 10, "src": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "alt": "Logo" } }
        ]),
    )
    .unwrap();
    wb
}

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

#[test]
fn xlsx_round_trip_of_styles_theme_controls_comments_and_pictures() {
    let wb = rich_book();
    let bytes = api::xlsx_with_cameras(&wb, &json!({ "cameraPictures": [{ "sheet": 0, "id": "m1", "src": PNG }] })).unwrap();
    let mut z = crate::util::ZipIn::open(&bytes).unwrap();
    let styles = z.text("xl/styles.xml").unwrap();
    assert!(styles.contains("name=\"Good\"") && styles.contains("builtinId=\"26\""), "{styles}");
    assert!(styles.contains("name=\"Mine\""));
    assert!(styles.contains("theme=\"5\" tint=\"0.6\""), "accent tint: {styles}");
    assert!(z.text("xl/theme/theme1.xml").unwrap().contains("0F6FC6"));
    assert!(z.text("xl/threadedComments/threadedComment1.xml").unwrap().contains("done=\"1\""));
    assert!(z.text("xl/persons/person.xml").unwrap().contains("displayName=\"Lee\""));
    let vml = z.text("xl/drawings/vmlDrawing1.vml").unwrap();
    assert!(vml.contains("ObjectType=\"Checkbox\"") && vml.contains("<x:FmlaMacro>[0]!Run1</x:FmlaMacro>"), "{vml}");
    assert!(z.text("docProps/core.xml").unwrap().contains("<dc:subject>Plan</dc:subject>"));
    assert!(z.text("docProps/app.xml").unwrap().contains("<Company>Home</Company>"));

    let back = crate::io::xlsx::read(&bytes).unwrap();
    let b = book(&back.doc).expect("book data");
    assert_eq!(b.theme.as_ref().map(|t| t.colors[4].as_str()), Some("#0f6fc6"));
    assert_eq!(b.theme.as_ref().map(|t| t.major.as_str()), Some("Verdana"));
    assert_eq!(b.props.get("manager").map(|s| s.as_str()), Some("Kim"));
    assert!(b.cell_styles.iter().any(|s| s.name == "Mine" && s.style.bold == Some(true) && s.parts == vec!["number".to_string(), "font".to_string()]));
    let s0 = &back.doc.sheets[0];
    let st = |c: u32| back.styles.get(s0.get(0, c).unwrap().style).clone();
    assert_eq!(st(0).style_name.as_deref(), Some("Good"));
    assert_eq!(st(1).style_name.as_deref(), Some("40% - Accent2"));
    assert_eq!(st(1).fill_theme.as_deref(), Some("5:0.6"));
    assert_eq!(st(2).style_name.as_deref(), Some("Mine"));
    // Threads come back (and their stand-in notes do not); the real note stays.
    assert_eq!(s0.misc.threads.len(), 1);
    let t = &s0.misc.threads[0];
    assert!(t.resolved && t.author == "Kim" && t.replies.len() == 1 && t.replies[0].author == "Lee");
    assert!(s0.get(1, 1).is_none_or(|c| c.note.is_none()));
    assert_eq!(s0.get(3, 0).and_then(|c| c.note.as_ref()).map(|n| n.text.as_str()), Some("a note"));
    // Controls.
    let k: Vec<&Control> = s0.misc.controls.iter().collect();
    assert_eq!(k.len(), 4);
    assert_eq!((k[0].kind.as_str(), k[0].link.as_deref(), k[0].value, k[0].caption.as_str()), ("checkbox", Some("$E$1"), Some(1.0), "Done"));
    assert_eq!((k[1].range.as_deref(), k[1].lines, k[1].value), (Some("$A$1:$C$1"), Some(5), Some(2.0)));
    assert_eq!((k[2].max, k[2].step, k[2].page, k[2].horizontal), (Some(50.0), Some(2.0), Some(10.0), Some(true)));
    assert_eq!((k[3].macro_name.as_deref(), k[3].alt.as_deref()), (Some("Run1"), Some("Runs the report")));
    assert!((k[0].x - 80.0).abs() < 1.0 && (k[0].y - 44.0).abs() < 1.0, "{:?}", k[0]);
    // The linked picture and alt text.
    assert_eq!(s0.misc.cameras.len(), 1);
    assert_eq!(s0.misc.cameras[0].source, "Sheet1!A1:C1");
    assert_eq!(s0.misc.cameras[0].alt.as_deref(), Some("Totals"));
    assert_eq!(s0.images.len(), 1);
    assert_eq!(s0.images[0].extra.get("alt"), Some(&json!("Logo")));
}

#[test]
fn a_plain_workbook_reads_back_without_misc_data() {
    let wb = book_with(&[("A1", "1")]);
    let back = crate::io::xlsx::read(&crate::io::xlsx::write(&wb).unwrap()).unwrap();
    assert!(book(&back.doc).is_none());
    assert_eq!(back.doc.sheets[0].misc, SheetMisc::default());
}

#[test]
fn ods_keeps_named_styles() {
    let wb = rich_book();
    let bytes = crate::io::ods::write(&wb).unwrap();
    let mut z = crate::util::ZipIn::open(&bytes).unwrap();
    let styles = z.text("styles.xml").unwrap();
    assert!(styles.contains("style:display-name=\"40% - Accent2\""), "{styles}");
    let back = crate::io::ods::read(&bytes).unwrap();
    let s0 = &back.doc.sheets[0];
    let st = |c: u32| back.styles.get(s0.get(0, c).unwrap().style).clone();
    assert_eq!(st(0).style_name.as_deref(), Some("Good"));
    assert_eq!(st(0).fill.as_deref(), Some("#c6efce"));
    assert_eq!(st(1).style_name.as_deref(), Some("40% - Accent2"));
    assert_eq!(st(2).style_name.as_deref(), Some("Mine"));
    let own = &book(&back.doc).unwrap().cell_styles;
    assert!(own.iter().any(|s| s.name == "Mine" && s.style.bold == Some(true)), "{own:?}");
    assert_eq!(ods::encode("Heading 1"), "Heading_20_1");
}
