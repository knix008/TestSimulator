//! Every setting of a pivot table through the files that keep it.

use crate::model::Pivot;
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};

fn book() -> Workbook {
    let mut wb = Workbook::new("en");
    let rows = [
        ["Region", "Product", "Date", "Qty", "Sales"],
        ["East", "Pens", "2025-01-10", "1", "10"],
        ["East", "Pens", "2025-02-20", "12", "20"],
        ["North", "Ink", "2025-05-05", "7", "30"],
        ["West", "Pens", "2026-01-15", "25", "40"],
        ["West", "Ink", "2026-11-30", "3", "50"],
    ];
    for (r, row) in rows.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            wb.set_input(0, r as u32, c as u32, v).unwrap();
        }
    }
    wb.recalc_all();
    wb
}

/// The settings, each on a table of its own.
pub(crate) fn settings() -> Vec<(&'static str, Json)> {
    let many = json!([{ "field": "Sales" }, { "field": "Qty", "func": "max", "name": "Most" }]);
    vec![
        ("plain", json!({})),
        ("step", json!({ "rows": ["Qty"], "groups": [{ "name": "Qty", "field": "Qty", "by": "number", "start": 0.0, "end": 30.0, "step": 10.0 }], "filters": [{ "field": "Qty", "items": ["0-9", "20-29"] }] })),
        ("dates", json!({ "rows": ["Years", "Date"], "groups": [{ "name": "Date", "field": "Date", "by": "months" }, { "name": "Years", "field": "Date", "by": "years" }], "filters": [{ "field": "Date", "items": ["Jan", "Nov"] }], "fields": [{ "field": "Years", "collapsed": ["2025"] }] })),
        ("days", json!({ "rows": ["Date"], "groups": [{ "name": "Date", "field": "Date", "by": "days", "start": 45667.0, "end": 46400.0, "step": 100.0 }] })),
        ("chosen", json!({ "rows": ["Region2", "Region"], "groups": [{ "name": "Region2", "field": "Region", "by": "items", "groups": [{ "name": "Here", "items": ["East", "North"] }] }] })),
        ("calculated field", json!({ "values": [{ "field": "Price", "numFmt": "0.00" }], "calc": [{ "name": "Price", "formula": "=Sales/Qty" }] })),
        ("calculated item", json!({ "rows": ["Region"], "calc": [{ "name": "Plan", "formula": "=East*2+West", "field": "Region" }] })),
        ("values on rows", json!({ "valuesOnRows": true, "values": many })),
        ("values first", json!({ "valuesOnRows": true, "valuesAt": 0, "values": many })),
        ("values in columns first", json!({ "rows": ["Region"], "cols": ["Product"], "valuesAt": 0, "values": many })),
        ("sort", json!({ "fields": [{ "field": "Region", "sort": "desc" }, { "field": "Product", "sort": "asc", "sortBy": 0 }] })),
        ("order", json!({ "fields": [{ "field": "Region", "sort": "manual", "order": ["West", "East", "North"] }] })),
        ("label filter", json!({ "fields": [{ "field": "Region", "label": { "op": "notBeginsWith", "a": "N" } }, { "field": "Product", "label": { "op": "between", "a": "A", "b": "M" } }] })),
        ("value filter", json!({ "values": many, "fields": [{ "field": "Region", "value": { "op": "between", "a": "5", "b": "60", "by": 1 } }, { "field": "Product", "value": { "op": "greaterEqual", "a": "20" } }] })),
        ("top", json!({ "fields": [{ "field": "Region", "top": { "n": 2.0, "kind": "items" } }, { "field": "Product", "top": { "n": 1.0, "kind": "items", "bottom": true } }] })),
        ("top share", json!({ "fields": [{ "field": "Product", "top": { "n": 50.0, "kind": "percent", "bottom": true } }] })),
        ("compact", json!({ "form": "compact", "subtotalsTop": true, "blankRows": true })),
        ("outline", json!({ "form": "outline", "subtotalsTop": true })),
        ("repeated labels", json!({ "repeatLabels": true })),
        ("totals", json!({ "fields": [{ "field": "Region", "caption": "Where", "subtotals": ["sum", "max"] }] })),
        ("no totals", json!({ "subtotals": false, "rowTotals": false, "colTotals": false })),
        ("texts", json!({ "emptyText": "-", "errorText": "?", "cols": ["Product"], "rows": ["Region"] })),
        ("style", json!({ "style": { "name": "PivotStyleMedium9", "rowHeaders": true, "colHeaders": false, "rowStripes": true, "colStripes": true } })),
        ("timeline", json!({ "filters": [{ "field": "Date", "items": null, "days": [45658.0, 45700.0] }], "slicerFields": ["Date"] })),
    ]
    .into_iter()
    .chain(["grand", "row", "col", "parentRow", "parentCol", "rankAsc", "rankDesc", "running", "pctRunning", "parent", "index"].map(|k| {
        let mut v = json!({ "field": "Sales", "showAs": k });
        if matches!(k, "rankAsc" | "rankDesc" | "running" | "pctRunning" | "parent") {
            v["baseField"] = json!("Region");
        }
        (k, json!({ "values": [v] }))
    }))
    .chain([("diff", "East"), ("pctDiff", "@previous"), ("pctOf", "@next")].map(|(k, item)| (k, json!({ "values": [{ "field": "Sales", "showAs": k, "baseField": "Region", "baseItem": item, "numFmt": "0.0%" }] }))))
    .collect()
}

pub(crate) fn made(more: &Json) -> Workbook {
    let mut wb = book();
    let mut p = json!({ "name": "T", "source": "Sheet1!A1:E6", "r": 2, "c": 7, "rows": ["Region", "Product"], "values": [{ "field": "Sales" }] });
    p.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    crate::ops::apply(&mut wb, &[json!({ "op": "pivot", "sheet": 0, "id": "", "pivot": p })]).unwrap_or_else(|e| panic!("{more}: {e}"));
    wb
}

pub(crate) fn text(p: &Pivot) -> String {
    serde_json::to_string(&Pivot { range: None, ..p.clone() }).unwrap()
}

fn survives(format: &str, through: impl Fn(&Workbook) -> crate::io::Loaded) {
    let mut bad = Vec::new();
    for (what, p) in settings() {
        let wb = made(&p);
        let want = text(&wb.doc.sheets[0].pivots[0]);
        let back = through(&wb);
        let got: Vec<String> = back.doc.sheets[0].pivots.iter().map(text).collect();
        if got != [want.clone()] {
            bad.push(format!("{what} in {format}:\n  {want}\n  {}", got.join("\n")));
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn every_setting_survives_xlsx() {
    survives("xlsx", |wb| super::xlsx::read(&super::xlsx::write(wb).unwrap()).unwrap());
}

#[test]
fn every_setting_survives_ods() {
    survives("ods", |wb| super::ods::read(&super::ods::write(wb).unwrap()).unwrap());
}

#[test]
fn every_setting_survives_xls() {
    survives("xls", |wb| super::read_xls(&super::xls_write::write(wb).unwrap()).unwrap());
}

/// Other programs see only what the definition says: that alone must give the same table.
#[test]
fn the_xlsx_definition_says_it_all() {
    let mut bad = Vec::new();
    for (what, p) in settings() {
        let wb = made(&p);
        let (got, want) = (text(&crate::io::xlsx::plain_pivot(&wb, 0, 0).unwrap()), text(&wb.doc.sheets[0].pivots[0]));
        if got != want {
            bad.push(format!("{what}:\n  {want}\n  {got}"));
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// What OpenDocument has words for, other programs see too; the rest is kept in our own.
#[test]
fn the_ods_definition_says_most() {
    let own = ["calculated field", "calculated item", "label filter", "value filter", "top share", "compact", "texts", "style", "timeline", "parentRow", "parentCol", "rankAsc", "rankDesc", "pctRunning", "parent", "diff", "pctDiff", "pctOf"];
    let mut bad = Vec::new();
    for (what, p) in settings().into_iter().filter(|s| !own.contains(&s.0)) {
        let wb = made(&p);
        let (got, want) = (text(&super::ods_pivot::plain(&wb.doc, 0, 0).unwrap()), text(&wb.doc.sheets[0].pivots[0]));
        if got != want {
            bad.push(format!("{what}:\n  {want}\n  {got}"));
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// The records of the older format, without the stream of our own.
#[test]
fn the_xls_records_say_most() {
    let own = ["label filter", "value filter", "top share", "repeated labels", "compact", "timeline", "parentRow", "parentCol", "rankAsc", "rankDesc", "pctRunning", "parent"];
    let mut bad = Vec::new();
    for (what, p) in settings().into_iter().filter(|s| !own.contains(&s.0)) {
        let wb = made(&p);
        let back = super::xls_read::read_plain(&super::xls_write::write(&wb).unwrap()).unwrap();
        let got: Vec<String> = back.doc.sheets[0].pivots.iter().map(text).collect();
        let want = text(&wb.doc.sheets[0].pivots[0]);
        if got != [want.clone()] {
            bad.push(format!("{what}:\n  {want}\n  {}", got.join("\n")));
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// Data that is not in the workbook: the records of the cache stand in for it.
#[test]
fn records_stand_in_for_data_elsewhere() {
    use crate::util::{ZipIn, ZipOut};
    let wanted = [settings()[0].clone(), settings()[2].clone(), settings()[5].clone()];
    for (what, p) in wanted {
        let wb = made(&p);
        let shown = |wb: &Workbook| cells(wb, 0, &wb.doc.sheets[0].pivots[0]);
        let check = |l: crate::io::Loaded, file: &str| {
            let mut back = l.into_workbook("en");
            assert_eq!(back.doc.sheets.len(), 2, "{what} {file}");
            assert!(back.doc.sheets[1].hidden);
            assert_eq!(back.doc.sheets[0].pivots[0].source, "PivotData!A1:E6", "{what} {file}");
            let value = |r, c| back.doc.sheets[1].get(r, c).map(|x| crate::pivot::item_text(&x.value)).unwrap_or_default();
            for r in 0..6 {
                for c in 0..5 {
                    assert_eq!(value(r, c), wb.doc.sheets[0].get(r, c).map(|x| crate::pivot::item_text(&x.value)).unwrap_or_default(), "{what} {file} {r} {c}");
                }
            }
            crate::ops::apply(&mut back, &[json!({ "op": "refreshPivot", "sheet": 0 })]).unwrap();
            assert_eq!(shown(&back), shown(&wb), "{what} {file}");
        };
        // The source becomes a database, and another file.
        for kind in ["<cacheSource type=\"external\" connectionId=\"1\"/>", "<cacheSource type=\"worksheet\"><worksheetSource ref=\"A1:E6\" sheet=\"Sheet1\" r:id=\"rId9\"/></cacheSource>"] {
            let mut zip = ZipIn::open(&super::xlsx::write(&wb).unwrap()).unwrap();
            let mut out = ZipOut::new();
            for name in zip.names() {
                let mut data = zip.bytes(&name).unwrap();
                if name.ends_with("pivotCacheDefinition1.xml") {
                    let t = String::from_utf8(data).unwrap();
                    let (a, b) = (t.find("<cacheSource").unwrap(), t.find("</cacheSource>").unwrap() + 14);
                    data = format!("{}{kind}{}", &t[..a], &t[b..]).into_bytes();
                }
                out.add(&name, &data, false).unwrap();
            }
            check(super::xlsx::read(&out.finish().unwrap()).unwrap(), "xlsx");
        }
        // .xls: the sheet of the source is called otherwise.
        let mut file = super::xls_write::write(&wb).unwrap();
        let at = file.windows(8).rposition(|w| w == b"\x02Sheet1\0" || w == b"\x02Sheet1\x0a").or_else(|| file.windows(7).rposition(|w| w == b"\x02Sheet1")).unwrap();
        file[at + 6] = b'9';
        check(super::xls_read::read_plain(&file).unwrap(), "xls");
    }
}

// TEMP
#[test]
fn temp_look() {
    let Ok(dir) = std::env::var("PIVOT_IN") else { return };
    for f in std::fs::read_dir(dir).unwrap().flatten() {
        let b = std::fs::read(f.path()).unwrap();
        let n = f.file_name().to_string_lossy().to_string();
        let l = if n.ends_with("xls") { super::read_xls(&b) } else if n.ends_with("ods") { super::ods::read(&b) } else { super::xlsx::read(&b) };
        match l {
            Err(e) => println!("## {n}: {e}"),
            Ok(l) => {
                println!("## {n}");
                let lang = "en";
                let mut wb = l.into_workbook(lang);
                for si in 0..wb.doc.sheets.len() {
                    for pi in 0..wb.doc.sheets[si].pivots.len() {
                        let p = wb.doc.sheets[si].pivots[pi].clone();
                        println!("  {}", text(&p));
                        let before: Vec<String> = cells(&wb, si, &p);
                        match crate::ops::apply(&mut wb, &[serde_json::json!({ "op": "refreshPivot", "sheet": si, "id": p.id })]) {
                            Ok(_) => {
                                let after = cells(&wb, si, &p);
                                for (a, b) in before.iter().zip(&after) {
                                    println!("    {} {a}\n      {b}", if a == b { "=" } else { "!" });
                                }
                            }
                            Err(e) => println!("    REFRESH {e}"),
                        }
                    }
                }
            }
        }
    }
}
fn cells(wb: &Workbook, si: usize, p: &Pivot) -> Vec<String> {
    let r = p.range.unwrap();
    (r.r1..=r.r2.min(r.r1 + 14)).map(|y| (r.c1..=r.c2.min(r.c1 + 8)).map(|c| wb.doc.sheets[si].get(y, c).map(|x| crate::pivot::item_text(&x.value)).unwrap_or_default()).collect::<Vec<_>>().join("|")).collect()
}
