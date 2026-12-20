//! Nothing is lost: a sheet that uses every feature is saved, read back and compared, per format.

use crate::util::{ZipIn, ZipOut};
use crate::Workbook;
use serde_json::{json, Value as Json};

fn wb_from(rows: &[&[&str]]) -> Workbook {
    let mut wb = Workbook::new("en");
    for (r, row) in rows.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            wb.set_input(0, r as u32, c as u32, v).unwrap();
        }
    }
    wb
}

/// Pivot tables with every setting, and a timeline and a slicer on two of them.
const PIVOTS: &str = r##"[
        { "op": "addSheet", "at": 2 },
        { "op": "pivot", "sheet": 2, "id": "", "pivot": { "name": "All", "source": "Sheet1!A1:D5", "r": 2, "c": 0, "rows": ["Region2", "Region"], "cols": ["Product"], "form": "outline", "subtotalsTop": true, "blankRows": true, "emptyText": "-", "errorText": "?", "valuesOnRows": true,
            "values": [{ "field": "Sales", "func": "average", "name": "Mean", "numFmt": "0.0" }, { "field": "Sales", "showAs": "pctDiff", "baseField": "Region", "baseItem": "@previous" }, { "field": "Half" }],
            "filters": [{ "field": "Region", "items": ["East", "West"] }],
            "groups": [{ "name": "Region2", "field": "Region", "by": "items", "groups": [{ "name": "Both", "items": ["East", "West"] }] }, { "name": "Year", "field": "Year", "by": "number", "start": 2020.0, "end": 2030.0, "step": 5.0 }],
            "calc": [{ "name": "Half", "formula": "=Sales/2" }, { "name": "Mix", "formula": "=Apple+Pear", "field": "Product" }],
            "style": { "name": "PivotStyleMedium4", "rowHeaders": true, "colHeaders": true, "rowStripes": true, "colStripes": false },
            "fields": [{ "field": "Region", "caption": "Where", "sort": "desc", "sortBy": 0, "top": { "n": 2.0, "kind": "items", "by": 0 } }, { "field": "Product", "label": { "op": "notContains", "a": "zz" } }, { "field": "Region2", "subtotals": ["max", "min"] }] } },
        { "op": "pivot", "sheet": 2, "id": "", "pivot": { "name": "Days", "source": "Sheet1!F1:G4", "r": 2, "c": 9, "rows": ["When"], "values": [{ "field": "N" }], "filters": [] } },
        { "op": "pivot", "sheet": 2, "id": "", "pivot": { "name": "Days too", "source": "Sheet1!F1:G4", "r": 2, "c": 14, "cols": ["When"], "values": [{ "field": "N", "func": "count" }], "filters": [], "form": "compact" } },
        { "op": "slicer", "sheet": 2, "id": "s3", "slicer": { "id": "s3", "name": "N", "caption": "N", "pivot": "pivot3", "more": ["pivot4"], "field": "N", "x": 700, "y": 200, "w": 150, "h": 130, "columns": 1, "style": "SlicerStyleLight1" } },
        { "op": "slicerSelect", "sheet": 2, "id": "s3", "items": ["1", "2"] },
        { "op": "slicer", "sheet": 2, "id": "t1", "slicer": { "id": "t1", "name": "Time", "caption": "When?", "pivot": "pivot3", "more": ["pivot4"], "field": "When", "timeline": { "level": "months" }, "x": 700, "y": 20, "w": 320, "h": 130, "columns": 1, "style": "TimeSlicerStyleLight2" } },
        { "op": "slicerSelect", "sheet": 2, "id": "t1", "days": ["2026-01-01", "2026-06-30"] }
    ]"##;

/// A workbook with a formatted table, a pivot table, slicers on both, queries and the other extras.
pub(crate) fn rich() -> Workbook {
    let mut wb = wb_from(&[
        &["Region", "Product", "Year", "Sales"],
        &["East", "Apple", "2025", "10"],
        &["West", "Pear", "2025", "20"],
        &["East", "Pear", "2026", "30"],
        &["West", "Apple", "2026", "40"],
    ]);
    for (i, (d, n)) in [("When", "N"), ("2026-01-05", "1"), ("2026-03-09", "2"), ("2026-08-01", "3")].iter().enumerate() {
        wb.set_input(0, i as u32, 5, d).unwrap();
        wb.set_input(0, i as u32, 6, n).unwrap();
    }
    let ops = json!([
        { "op": "tableCreate", "sheet": 0, "range": { "r1": 0, "c1": 0, "r2": 4, "c2": 3 }, "name": "Sales1", "headers": true },
        { "op": "addSheet", "at": 1 },
        { "op": "pivot", "sheet": 1, "id": "", "pivot": { "name": "Report", "source": "Sheet1!A1:D5", "r": 0, "c": 0, "rows": ["Region"], "cols": [], "values": [{ "field": "Sales", "func": "sum", "name": "Sum of Sales" }], "filters": [] } },
        { "op": "slicer", "sheet": 0, "id": "s1", "slicer": { "id": "s1", "name": "Region", "caption": "Where", "table": "Sales1", "field": "Region", "x": 400, "y": 40, "w": 160, "h": 200, "columns": 2, "style": "SlicerStyleDark2" } },
        { "op": "slicer", "sheet": 1, "id": "s2", "slicer": { "id": "s2", "name": "Year", "caption": "Year", "pivot": "pivot1", "field": "Year", "x": 300, "y": 20, "w": 150, "h": 180, "columns": 1, "style": "SlicerStyleLight3" } },
        { "op": "slicerSelect", "sheet": 1, "id": "s2", "items": ["2026"] },
        { "op": "slicerSelect", "sheet": 0, "id": "s1", "items": ["East"] },
        { "op": "query", "sheet": 1, "id": "q1", "query": { "id": "q1", "name": "data.csv", "kind": "text", "source": "data.csv", "options": { "path": "C:\\in\\data.csv", "encoding": "euc-kr", "mode": "delimited", "delimiters": ";|", "qualifier": "'", "merge": true, "startRow": 3, "types": ["text", "date:YMD", "skip"] }, "r": 20, "c": 1, "rows": 3, "cols": 2 } },
        { "op": "query", "sheet": 1, "id": "q2", "query": { "id": "q2", "name": "page", "kind": "web", "source": "https://example.com/a?b=1&c=2", "options": { "index": 1 }, "r": 30, "c": 0, "rows": 2, "cols": 2 } },
        { "op": "query", "sheet": 0, "id": "q1", "query": { "id": "q1", "name": "book", "kind": "workbook", "source": "b.xlsx", "options": { "sheet": "Data", "range": "A1:B9", "path": "C:\\in\\b.xlsx" }, "r": 30, "c": 0, "rows": 9, "cols": 2 } },
        { "op": "thread", "sheet": 0, "id": "t1", "thread": { "id": "t1", "r": 2, "c": 1, "author": "Kim", "time": "2026-12-19T10:00:00", "text": "why?", "replies": [{ "id": "t2", "author": "Lee", "time": "2026-12-19T11:00:00", "text": "because" }] } },
        { "op": "control", "sheet": 0, "id": "k1", "control": { "id": "k1", "kind": "checkbox", "x": 10, "y": 200, "w": 90, "h": 22, "caption": "On", "link": "Sheet1!$F$1", "value": 1 } }
    ]);
    let pivots: Json = serde_json::from_str(PIVOTS).unwrap();
    for op in ops.as_array().unwrap().iter().chain(pivots.as_array().unwrap()) {
        if let Err(e) = crate::ops::apply(&mut wb, std::slice::from_ref(op)) {
            panic!("{op}: {e}");
        }
    }
    wb.recalc_all();
    wb
}

fn part(wb: &Workbook, si: usize, keys: &[&str]) -> Json {
    let j = crate::json::sheet_json(wb, &wb.doc, si);
    Json::Object(keys.iter().map(|k| (k.to_string(), j.get(*k).cloned().unwrap_or(Json::Null))).collect())
}

fn texts(wb: &Workbook, si: usize) -> Vec<(u32, u32, String)> {
    wb.doc.sheets[si].cells.iter().map(|(&(r, c), _)| (r, c, wb.display(si, r, c))).filter(|x| !x.2.is_empty()).collect()
}

fn same(wb: &Workbook, back: &Workbook, drop_ids: bool) {
    for si in 0..wb.doc.sheets.len() {
        for k in ["slicers", "queries", "threads", "pivots", "tables"] {
            let (mut a, mut b) = (part(wb, si, &[k]), part(back, si, &[k]));
            if drop_ids && matches!(k, "slicers" | "threads") {
                for v in [&mut a, &mut b] {
                    for o in v[k].as_array_mut().unwrap() {
                        o.as_object_mut().unwrap().remove("id");
                        for r in o.get_mut("replies").and_then(Json::as_array_mut).into_iter().flatten() {
                            r.as_object_mut().unwrap().remove("id");
                        }
                    }
                }
            }
            assert_eq!(a, b, "sheet {si} {k}");
        }
        assert_eq!(texts(wb, si), texts(back, si), "cells of sheet {si}");
    }
}

#[test]
fn xlsx_keeps_slicers_and_queries() {
    let wb = rich();
    let bytes = super::xlsx::write(&wb).unwrap();
    if let Ok(dir) = std::env::var("KEEPS_OUT") {
        std::fs::write(format!("{dir}/rich.xlsx"), &bytes).unwrap();
        std::fs::write(format!("{dir}/rich.ods"), super::ods::write(&wb).unwrap()).unwrap();
    }
    let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
    for p in ["xl/slicers/slicer1.xml", "xl/slicers/slicer2.xml", "xl/slicerCaches/slicerCache1.xml", "xl/slicerCaches/slicerCache2.xml", "xl/connections.xml", "xl/queryTables/queryTable3.xml"] {
        let text = zip.text(p).unwrap_or_else(|| panic!("missing {p}"));
        crate::util::parse_xml(&text).unwrap();
    }
    assert!(zip.text("xl/slicerCaches/slicerCache2.xml").unwrap().contains("<pivotTable tabId=\"2\" name=\"Report\"/>"));
    let l = super::xlsx::read(&bytes).unwrap();
    assert!(l.doc.names.is_empty(), "the slicers' placeholder names are not the user's");
    let back = l.into_workbook("en");
    same(&wb, &back, true);
    // Saving again changes nothing.
    let again = super::xlsx::read(&super::xlsx::write(&back).unwrap()).unwrap();
    same(&back, &again.into_workbook("en"), true);
}

#[test]
fn xlsx_reads_connections_of_other_programs() {
    let wb = rich();
    let bytes = super::xlsx::write(&wb).unwrap();
    // The same file without our own extension: only what the format itself says.
    let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
    let mut out = crate::util::ZipOut::new();
    for name in zip.names() {
        let data = zip.bytes(&name).unwrap();
        if name == "xl/connections.xml" {
            let mut t = String::from_utf8(data).unwrap();
            while let Some(a) = t.find("<extLst>") {
                let b = t.find("</extLst>").unwrap() + "</extLst>".len();
                t.replace_range(a..b, "");
            }
            out.add_text(&name, &t).unwrap();
        } else {
            out.add(&name, &data, false).unwrap();
        }
    }
    let l = super::xlsx::read(&out.finish().unwrap()).unwrap();
    let q = &l.doc.sheets[1].misc.queries;
    assert_eq!((q[0].kind.as_str(), q[0].source.as_str(), q[0].r, q[0].c, q[0].rows, q[0].cols), ("text", "data.csv", 20, 1, 3, 2));
    for (k, v) in [("encoding", json!("euc-kr")), ("delimiters", json!(";|")), ("qualifier", json!("'")), ("merge", json!(true)), ("startRow", json!(3)), ("types", json!(["text", "date:YMD", "skip"])), ("path", json!("C:\\in\\data.csv"))] {
        assert_eq!(q[0].options[k], v, "{k}");
    }
    assert_eq!((q[1].kind.as_str(), q[1].source.as_str()), ("web", "https://example.com/a?b=1&c=2"));
    assert_eq!(q[1].options["index"], json!(1));
    let b = &l.doc.sheets[0].misc.queries[0];
    assert_eq!((b.kind.as_str(), b.source.as_str()), ("workbook", "b.xlsx"));
    assert_eq!((&b.options["sheet"], &b.options["range"]), (&json!("Data"), &json!("A1:B9")));
}

/// Queries written as formulas: our own over several files, and those of another program.
#[test]
fn xlsx_queries_as_formulas() {
    let files = json!({ "id": "q1", "name": "a.xlsx, b.csv", "kind": "files", "source": "a.xlsx, b.csv", "options": { "all": true, "headers": true, "source": true, "files": [{ "name": "a.xlsx", "path": "C:\\in\\a.xlsx" }, { "name": "b.csv", "path": "C:\\in\\b.csv" }] }, "r": 0, "c": 0, "rows": 2, "cols": 2 });
    let mut wb = wb_from(&[&["Source", "A"], &["a.xlsx", "1"]]);
    crate::ops::apply(&mut wb, &[json!({ "op": "query", "sheet": 0, "id": "q1", "query": files })]).unwrap();
    let bare = |data: &[u8], more: &dyn Fn(&str, String) -> String| {
        let mut zip = ZipIn::open(data).unwrap();
        let mut out = ZipOut::new();
        for name in zip.names() {
            let data = zip.bytes(&name).unwrap();
            match name.ends_with(".xml") {
                true => out.add_text(&name, &more(&name, String::from_utf8(data).unwrap())).unwrap(),
                false => out.add(&name, &data, false).unwrap(),
            }
        }
        out.finish().unwrap()
    };
    let no_ext = |mut t: String| {
        while let Some(a) = t.find("<extLst>") {
            let b = t.find("</extLst>").unwrap() + 9;
            t.replace_range(a..b, "");
        }
        t
    };
    let data = super::xlsx::write(&wb).unwrap();
    let l = super::xlsx::read(&bare(&data, &|n, t| if n == "xl/connections.xml" { no_ext(t) } else { t })).unwrap();
    let q = &l.doc.sheets[0].misc.queries[0];
    assert_eq!((q.kind.as_str(), &q.options, q.rows, q.cols), ("files", &files["options"], 2, 2));
    assert!(l.doc.sheets[0].misc.book.as_ref().is_none_or(|b| b.mashup.is_none()));

    // Another program's: two that are read again, one that is not; one has no cells.
    let section = "section Section1;\r\nshared #\"My sales\" = let Source = Csv.Document(File.Contents(\"C:\\in\\s.csv\"),[Delimiter=\";\", Encoding=65001]), H = Table.PromoteHeaders(Source) in H;\r\nshared Other = let Source = Sql.Database(\"a\", \"b\") in Source;\r\nshared Third = 1;\r\n";
    crate::misc::book_mut(&mut wb.doc).mashup = Some(crate::misc::Mashup { section: section.into(), ..Default::default() });
    let at = |id: &str, r: u32, name: &str| json!({ "op": "query", "sheet": 0, "id": id, "query": { "id": id, "name": name, "kind": "mashup", "source": name, "options": { "mashup": name }, "r": r, "c": 4, "rows": 2, "cols": 1 } });
    crate::ops::apply(&mut wb, &[at("q2", 0, "My sales"), at("q3", 5, "Other")]).unwrap();
    let mut data = super::xlsx::write(&wb).unwrap();
    for round in 0..2 {
        let l = super::xlsx::read(&bare(&data, &|n, t| if n == "xl/connections.xml" { no_ext(t) } else { t })).unwrap();
        let s = &l.doc.sheets[0].misc;
        let kinds: Vec<(&str, &str)> = s.queries.iter().map(|q| (q.kind.as_str(), q.name.as_str())).collect();
        assert_eq!(kinds, [("files", "a.xlsx, b.csv"), ("text", "My sales"), ("mashup", "Other")], "{round}");
        assert_eq!(s.queries[1].options["path"], json!("C:\\in\\s.csv"));
        let kept = &s.book.as_ref().unwrap().mashup.as_ref().unwrap();
        assert_eq!(kept.section.trim(), section.trim());
        data = super::xlsx::write(&l.into_workbook("en")).unwrap();
    }
}

#[test]
fn ods_keeps_everything() {
    let mut wb = rich();
    let s = wb.doc.sheet_mut(0);
    s.gridlines = false;
    s.zoom = 1.25;
    s.show_formulas = true;
    s.sparklines = vec![serde_json::from_value(json!({ "type": "column", "items": [{ "r": 6, "c": 0, "data": "Sheet1!D2:D5" }] })).unwrap()];
    let bytes = super::ods::write(&wb).unwrap();
    let l = super::ods::read(&bytes).unwrap();
    let back = l.into_workbook("en");
    same(&wb, &back, false);
    for k in ["controls", "sparklines", "gridlines", "zoom", "showFormulas"] {
        assert_eq!(part(&wb, 0, &[k]), part(&back, 0, &[k]), "{k}");
    }
    assert!(back.doc.sheets[0].cells.values().all(|c| c.note.is_none()), "the stand-in notes are gone");
}

#[test]
fn a_slicer_only_filter_adds_no_filter_row() {
    let wb = rich();
    let p = &wb.doc.sheets[1].pivots[0];
    assert!(crate::pivot::page_filters(p).is_empty());
    assert_eq!(p.range.map(|r| r.r1), Some(0));
    assert_eq!(p.filters.len(), 1);
}

#[test]
fn every_sheet_setting_survives_both_formats() {
    let mut wb = rich();
    {
        let s = wb.doc.sheet_mut(0);
        s.gridlines = false;
        s.zoom = 1.25;
        s.show_formulas = true;
        s.ignored_errors = vec![serde_json::from_value(json!({ "r": 1, "c": 1, "kind": "numberText" })).unwrap()];
        s.freeze = (1, 2);
        s.color = Some("#ff0000".into());
        s.hidden_cols.insert(9);
        s.hidden_rows.insert(12);
        (s.page.fit, s.page.fit_width, s.page.fit_height) = (true, 1, 2);
        s.row_levels.insert(7, 1);
    }
    crate::shapes::tests::add_all(&mut wb);
    (wb.doc.sheet_mut(1).page.fit, wb.doc.sheet_mut(1).page.fit_width, wb.doc.sheet_mut(1).page.fit_height) = (true, 1, 2);
    for format in ["xlsx", "ods"] {
        let l = if format == "xlsx" { super::xlsx::read(&super::xlsx::write(&wb).unwrap()) } else { super::ods::read(&super::ods::write(&wb).unwrap()) }.unwrap();
        let back = l.into_workbook("en");
        let mut lost = Vec::new();
        for si in 0..2 {
            let (a, b) = (crate::json::sheet_json(&wb, &wb.doc, si), crate::json::sheet_json(&back, &back.doc, si));
            for (k, v) in a.as_object().unwrap() {
                if !matches!(k.as_str(), "cells" | "rows" | "cols" | "slicers" | "threads" | "controls" | "shapes" | "images") && b.get(k) != Some(v) {
                    lost.push(format!("{format} {si} {k}: {v} → {}", b.get(k).unwrap_or(&Json::Null)));
                }
            }
        }
        assert!(lost.is_empty(), "{}", lost.join("\n"));
        let (a, b) = (crate::shapes::tests::look(&wb.doc.sheets[0]), crate::shapes::tests::look(&back.doc.sheets[0]));
        assert_eq!(a.len(), 9);
        assert_eq!(a, b, "{format} shapes");
    }
}
