//! Binary workbooks: what a book holds goes round, and another reader reads the same cells.

use super::*;
use crate::Workbook;
use serde_json::{json, Value as Json};
use std::io::Cursor;

fn ops(list: Json) -> Workbook {
    let mut wb = Workbook::new("en");
    for op in list.as_array().unwrap() {
        if let Err(e) = crate::ops::apply(&mut wb, std::slice::from_ref(op)) {
            panic!("{op}: {e}");
        }
    }
    wb.recalc_all();
    wb
}

/// Where two values differ.
fn diff(path: &str, a: &Json, b: &Json, out: &mut Vec<String>) {
    match (a, b) {
        (Json::Object(x), Json::Object(y)) => {
            for k in x.keys().chain(y.keys().filter(|k| !x.contains_key(*k))) {
                diff(&format!("{path}.{k}"), x.get(k).unwrap_or(&Json::Null), y.get(k).unwrap_or(&Json::Null), out);
            }
        }
        (Json::Array(x), Json::Array(y)) if x.len() == y.len() => {
            for (i, (p, q)) in x.iter().zip(y).enumerate() {
                diff(&format!("{path}[{i}]"), p, q, out);
            }
        }
        (Json::Number(x), Json::Number(y)) if (x.as_f64().unwrap() - y.as_f64().unwrap()).abs() < 1e-9 * x.as_f64().unwrap().abs().max(1.0) => {}
        _ if a == b => {}
        // (The newer ends of data bars have no place in the records: they go along beside them.)
        _ if path.contains(".bar.") || path.ends_with("].points") => {}
        _ => out.push(format!("{path}: {} -> {}", crop(a), crop(b))),
    }
}
fn crop(j: &Json) -> String {
    j.to_string().chars().take(300).collect()
}

/// The records alone must hold what the .xlsx file holds; gives what differs.
fn records_against_xml(wb: &Workbook) -> Vec<String> {
    let x = crate::io::xlsx::write(wb).unwrap();
    let b = from_xlsx(&x).unwrap();
    let json = |x: &[u8]| {
        let mut wb = crate::io::xlsx::read(x).unwrap().into_workbook("en");
        wb.recalc_all();
        crate::json::book(&wb)
    };
    let mut out = Vec::new();
    if let Ok(dir) = std::env::var("XLSB_OUT") {
        std::fs::write(format!("{dir}/out.xlsb"), &b).unwrap();
        std::fs::write(format!("{dir}/out.xlsx"), &x).unwrap();
        std::fs::write(format!("{dir}/back.xlsx"), to_package(&b).unwrap()).unwrap();
    }
    diff("", &json(&x), &json(&to_package(&b).unwrap()), &mut out);
    witness(&b, &mut out);
    out
}

/// What another reader finds in the file that this one does not.
fn witness(bytes: &[u8], out: &mut Vec<String>) {
    use crate::value::Value;
    use calamine::{Data, Reader};
    let mut other = match calamine::Xlsb::new(Cursor::new(bytes.to_vec())) {
        Ok(o) => o,
        Err(e) => return out.push(format!("not readable: {e}")),
    };
    let l = read(bytes).unwrap();
    for sheet in &l.doc.sheets {
        let range = match other.worksheet_range(&sheet.name) {
            Ok(r) => r,
            Err(e) => {
                out.push(format!("{}: {e}", sheet.name));
                continue;
            }
        };
        let start = range.start().unwrap_or((0, 0));
        for (r, c, v) in range.used_cells() {
            let (r, c) = (r as u32 + start.0, c as u32 + start.1);
            let ours = sheet.cells.get(&(r, c)).map(|x| x.value.clone()).unwrap_or(Value::Empty);
            let same = match (v, &ours) {
                (Data::Int(a), Value::Num(b)) => *a as f64 == *b,
                (Data::Float(a), Value::Num(b)) => (a - b).abs() < 1e-9 * a.abs().max(1.0),
                (Data::DateTime(a), Value::Num(b)) => (a.as_f64() - b).abs() < 1e-6 || (a.as_f64() + 1462.0 - b).abs() < 1e-6,
                (Data::String(a), Value::Str(b)) => a.replace('\r', "") == b.replace('\r', ""),
                (Data::String(a), Value::Empty) => a.is_empty(),
                (Data::Bool(a), Value::Bool(b)) => a == b,
                (Data::Error(_), Value::Err(_)) => true,
                _ => false,
            };
            if !same {
                out.push(format!("{} {}: they {v:?}, we {ours:?}", sheet.name, crate::addr::cell_name(r, c)));
            }
        }
        let Ok(range) = other.worksheet_formula(&sheet.name) else { continue };
        let start = range.start().unwrap_or((0, 0));
        for (r, c, v) in range.used_cells().filter(|x| !x.2.is_empty()) {
            let (r, c) = (r as u32 + start.0, c as u32 + start.1);
            let ours = sheet.cells.get(&(r, c)).map(|x| x.input.trim_start_matches('=').to_string()).unwrap_or_default();
            let tidy = |s: &str| {
                let mut s = s.replace([' ', '@', '\''], "").replace("_xlfn.", "").replace("_xlpm.", "").replace("_xlws.", "").to_uppercase();
                // (They write a function without a number as "User(name,…".)
                while let Some(p) = s.find("USER(") {
                    let Some(e) = s[p..].find([',', ')']).map(|e| e + p) else { break };
                    let tail = if s[e..].starts_with(',') { &s[e + 1..] } else { &s[e..] };
                    s = format!("{}{}({tail}", &s[..p], &s[p + 5..e]);
                }
                s.replace("SINGLE(", "").replace(')', "").replace('(', "")
            };
            // They do not know lists of values, tables, spans of sheets, the owners of names and doubled quotes,
            // and repeat the formula of a list in each of its cells.
            if ours.is_empty() || ours.contains(['{', '[', '#', ':', '"']) && (ours.contains(['{', '[', '#']) || ours.contains("\"\"") || ours.contains("A:A") || ours.contains(":Data 2'")) || ours.ends_with("!Local") {
                continue;
            }
            if tidy(v) != tidy(&ours) {
                out.push(format!("{} {}: formula {v} but {ours}", sheet.name, crate::addr::cell_name(r, c)));
            }
        }
    }
}

#[test]
fn templates_go_round() {
    let mut bad = Vec::new();
    for t in crate::templates::list("en").as_array().unwrap() {
        let id = t["id"].as_str().unwrap();
        let wb = crate::templates::build(id, "ko").unwrap();
        bad.extend(records_against_xml(&wb).into_iter().take(12).map(|d| format!("{id}{d}")));
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn samples() {
    // Files of other programs, where they are at hand (they do not belong to the project).
    let Ok(dir) = std::env::var("XLSB_SAMPLES") else { return };
    for f in std::fs::read_dir(dir).unwrap().flatten() {
        let path = f.path();
        if path.extension().and_then(|e| e.to_str()) != Some("xlsb") {
            continue;
        }
        let bytes = std::fs::read(&path).unwrap();
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        match read(&bytes) {
            Ok(l) => {
                let n: usize = l.doc.sheets.iter().map(|s| s.cells.len()).sum();
                let f: usize = l.doc.sheets.iter().map(|s| s.cells.values().filter(|c| c.formula.is_some()).count()).sum();
                println!("{name}: {} sheets, {n} cells, {f} formulas, {} names", l.doc.sheets.len(), l.doc.names.len());
                let mut out = Vec::new();
                witness(&bytes, &mut out);
                let wb = l.into_workbook("en");
                out.extend(records_against_xml(&wb).into_iter().map(|d| format!("again {d}")));
                for d in out.iter().take(12) {
                    println!("    {d}");
                }
            }
            Err(e) => println!("{name}: {e}"),
        }
    }
}

/// A book with one of everything the records hold.
fn full() -> Workbook {
    let style = json!({ "bold": true, "color": "#c00000", "fill": "#ffe699", "border": { "bottom": { "style": "thin", "color": "#00b050" } } });
    let rule = |r: Json| {
        let mut r = r;
        r["range"] = json!("A2:A9");
        if r.get("colors").is_none() && r["type"] != "iconSet" {
            r["style"] = style.clone();
        }
        json!({ "op": "conditional", "sheet": 0, "index": null, "rule": r })
    };
    let check = |r: Json| json!({ "op": "validation", "sheet": 0, "index": null, "rule": r });
    let col = |c: u32, x: Json| json!({ "op": "filterColumn", "sheet": 1, "col": c, "criteria": x });
    let list = vec![
        json!({ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [
            ["n", "t", "d", "f"], ["1", "a", "2026-01-05", "=SUM(A2:A9)"], ["2.5", "가나 <다>&", "2026-02-06 12:30", "=IF(A2>1,\"x\"\"y\",B2&\"z\")"], ["-3", "a", "2025-12-31", "=VLOOKUP(2.5,A2:B9,2,FALSE)"],
            ["1234567890123", "TRUE", "'007", "=1/0"], ["0.1", "", "", "=SUMIFS(A2:A9,B2:B9,\"a\")+COUNTIF(A:A,\">0\")"], ["1e-20", "", "", "=$A2+A$3*-2%^2"], ["7", "", "", "=INDEX(A2:B9,MATCH(7,A2:A9,0),1)"], ["8", "", "", "=A2:A9 A8:B8"]] }),
        json!({ "op": "addSheet", "at": 1, "name": "Data 2" }),
        json!({ "op": "setMany", "sheet": 1, "r": 0, "c": 0, "rows": [["x", "y", "z", "w", "v", "u", "s"], ["1", "a", "2026-01-05", "5", "5", "1", "1"], ["2", "b", "2026-03-05", "6", "6", "2", "1"], ["3", "c", "2027-01-05", "7", "7", "3", "1"]] }),
        json!({ "op": "addSheet", "at": 2, "name": "Formulas" }),
        json!({ "op": "setMany", "sheet": 2, "r": 0, "c": 0, "rows": [["k", "q", "sum"], ["a", "2", "=[@q]*2"], ["b", "3", "=[@q]*2"], ["c", "4", "=[@q]*2"]] }),
        json!({ "op": "tableCreate", "sheet": 2, "range": "A1:C4", "name": "Tab", "headers": true }),
        json!({ "op": "tableUpdate", "sheet": 2, "table": "Tab", "patch": { "totals": true } }),
        json!({ "op": "tableTotal", "sheet": 2, "table": "Tab", "col": "q", "total": "average" }),
        json!({ "op": "name", "name": "Rate", "ref": "=Sheet1!$A$3" }),
        json!({ "op": "name", "name": "Local", "ref": "='Data 2'!$A$2:$A$4", "scope": 1, "comment": "one sheet" }),
        json!({ "op": "name", "name": "Calc", "ref": "=SUM('Data 2'!$A$2:$A$4)*Rate" }),
        json!({ "op": "name", "name": "Half", "ref": "=LAMBDA(x,x/2)" }),
        json!({ "op": "setMany", "sheet": 2, "r": 0, "c": 5, "rows": [
            ["=Rate*2"], ["='Data 2'!Local"], ["=SUM('Data 2'!A2:A4)"], [""], [""], ["=SUM(Sheet1:'Data 2'!A2)"], ["=LET(a,2,b,a*3,a+b)"], ["=XLOOKUP(2,'Data 2'!A2:A4,'Data 2'!B2:B4,\"-\")"], ["=Half(9)"], ["=SUM(Tab[q])+SUM(Tab[[#All],[q]:[sum]])"],
            ["=SUM({1,2;3,-4})"], ["=IFERROR(#REF!,\"e\")"], ["=SORT('Data 2'!A2:A4,1,-1)"], [""], [""], ["=SUM(F13#)"], ["=@'Data 2'!A2:A4"], ["=TEXTJOIN(\",\",TRUE,{\"a\",\"b\"})"], ["=SUMPRODUCT(('Data 2'!A2:A4>1)*'Data 2'!D2:D4)"], ["=MYFUNC(1,2)"],
            ["=SUM((A2,B3:B4))"], ["=ROUND(PI(),)&TODAY()*0"], ["=NOTHERE+1"], ["=HEX2DEC(\"FF\")+NETWORKDAYS(1,20)+EDATE(1,1)"], ["=REDUCE(0,B2:B4,LAMBDA(a,v,a+v))"], ["=OFFSET(A1,1,1)"], ["=CHOOSE(2,A1,B2)"]] }),
        json!({ "op": "dataTable", "sheet": 2, "range": "J1:K3", "colInput": "I1" }),
        json!({ "op": "filter", "sheet": 1, "range": "A1:G4" }),
        col(0, json!({ "values": ["1", "2", ""], "dates": [] })),
        col(1, json!({ "op": "beginsWith", "value": "a", "op2": "notBlank", "or": true })),
        col(2, json!({ "values": [], "dates": [{ "y": 2026, "m": 1 }, { "y": 2027 }] })),
        col(3, json!({ "top": 2, "percent": false, "bottom": true })),
        col(4, json!({ "average": "above" })),
        col(5, json!({ "op": ">=", "value": 1, "op2": "<", "value2": 3 })),
        col(6, json!({ "fill": "#ffe699" })),
        rule(json!({ "type": "cellValue", "op": "between", "values": ["1", "=$A$3"] })),
        rule(json!({ "type": "formula", "values": ["=A2>B$3"], "stopIfTrue": true })),
        rule(json!({ "type": "textContains", "values": ["a\"b"] })),
        rule(json!({ "type": "textContains", "op": "notContains", "values": ["q"] })),
        rule(json!({ "type": "textContains", "op": "beginsWith", "values": ["q"] })),
        rule(json!({ "type": "textContains", "op": "endsWith", "values": ["q"] })),
        rule(json!({ "type": "duplicate" })),
        rule(json!({ "type": "colorScale", "colors": ["#f8696b", "#ffeb84", "#63be7b"] })),
        rule(json!({ "type": "colorScale", "colors": ["#f8696b", "#63be7b"] })),
        rule(json!({ "type": "iconSet", "iconSet": "5Arrows", "icons": 5 })),
        check(json!({ "range": "B2:B9", "type": "list", "list": ["Yes", "No"], "allowBlank": true })),
        check(json!({ "range": "C2:C9", "type": "whole", "op": "between", "values": ["1", "=$A$3"], "error": "1 to", "errorTitle": "no", "prompt": "in", "promptTitle": "p", "style": "warning" })),
        check(json!({ "range": "E2:E9", "type": "custom", "values": ["=E2>A2"] })),
        json!({ "op": "style", "sheet": 0, "ranges": ["A1:D1"], "patch": { "bold": true, "italic": true, "underline": true, "strike": true, "size": 14, "font": "Georgia", "color": "#ff0000", "fill": "#00ff00", "hAlign": "center", "vAlign": "top", "wrap": true, "rotate": 45, "numFmt": "#,##0.00 \"원\"", "locked": false, "border": { "top": { "style": "double", "color": "#0000ff" }, "left": { "style": "dashDot" } } } }),
        json!({ "op": "rich", "sheet": 0, "r": 1, "c": 1, "runs": [{ "at": 0, "len": 1, "bold": true, "color": "#ff0000" }] }),
        json!({ "op": "link", "sheet": 0, "r": 3, "c": 1, "url": "https://example.test/a?b=1&c=2" }),
        json!({ "op": "link", "sheet": 0, "r": 4, "c": 1, "url": "#'Data 2'!A1" }),
        json!({ "op": "merge", "sheet": 0, "range": "F10:G12" }),
        json!({ "op": "freeze", "sheet": 0, "rows": 1, "cols": 2 }),
        json!({ "op": "group", "sheet": 0, "axis": "rows", "from": 2, "to": 4 }),
        json!({ "op": "group", "sheet": 0, "axis": "cols", "from": 2, "to": 3 }),
        json!({ "op": "scenario", "sheet": 0, "scenario": { "name": "Up", "comment": "c", "cells": [{ "r": 1, "c": 0 }], "values": ["10"] } }),
        json!({ "op": "pageSetup", "sheet": 0, "setup": { "landscape": true, "margins": { "left": 0.5 }, "scale": 80 } }),
        json!({ "op": "calc", "calc": { "iterate": true, "maxIter": 200, "maxChange": 0.000001 } }),
        json!({ "op": "openRange", "sheet": 0, "range": { "name": "Input", "ranges": [{ "r1": 1, "c1": 0, "r2": 3, "c2": 1 }] } }),
        json!({ "op": "protectSheet", "sheet": 0, "password": "pw", "allow": { "formatCells": true } }),
        json!({ "op": "protectBook", "password": "q" }),
    ];
    ops(Json::Array(list))
}

#[test]
fn everything_goes_round_in_records() {
    let d = records_against_xml(&full());
    assert!(d.is_empty(), "{}", d.join("\n"));
}

#[test]
fn what_has_no_record_goes_along() {
    let wb = crate::io::keeps_tests::rich();
    let b = write(&wb).unwrap();
    let mut zip = crate::util::ZipIn::open(&b).unwrap();
    assert!(zip.names().iter().any(|n| n.starts_with("myomnidocs/more-")));
    let back = read(&b).unwrap();
    assert_eq!(back.doc.sheets.iter().map(|s| s.pivots.len()).sum::<usize>(), wb.doc.sheets.iter().map(|s| s.pivots.len()).sum::<usize>());
    // Another program changed a sheet: what lay beside it no longer counts.
    let mut out = crate::util::ZipOut::new();
    for n in zip.names() {
        let mut d = zip.bytes(&n).unwrap();
        if n == "xl/sharedStrings.bin" {
            let at = d.windows(2).position(|w| w == b"E\0").unwrap();
            d[at] = b'F';
        }
        out.add(&n, &d, false).unwrap();
    }
    let back = read(&out.finish().unwrap()).unwrap();
    assert!(back.doc.sheets.iter().all(|s| s.pivots.is_empty()));
}

#[test]
fn empty_book() {
    let d = records_against_xml(&ops(json!([])));
    assert!(d.is_empty(), "{d:?}");
}
