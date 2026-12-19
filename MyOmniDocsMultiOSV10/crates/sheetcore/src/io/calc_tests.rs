//! Names of one sheet, calculation settings and references over several sheets: computed, and kept in every format.

use crate::value::{ErrKind, Value};
use crate::Workbook;
use serde_json::json;

fn num(wb: &Workbook, si: usize, r: u32, c: u32) -> f64 {
    match wb.doc.sheets[si].value(r, c) {
        Value::Num(n) => *n,
        other => panic!("{si}:{r},{c} {other:?}"),
    }
}

fn each_format(wb: &Workbook, check: impl Fn(&str, &Workbook)) {
    for (format, bytes) in [("xlsx", super::xlsx::write(wb).unwrap()), ("ods", super::ods::write(wb).unwrap()), ("xls", super::xls_write::write(wb).unwrap())] {
        let loaded = match format {
            "xlsx" => super::xlsx::read(&bytes),
            "ods" => super::ods::read(&bytes),
            _ => super::xls_read::read(&bytes),
        };
        let mut back = loaded.unwrap().into_workbook("en");
        back.recalc_all();
        check(format, &back);
    }
}

#[test]
fn names_of_one_sheet() {
    let mut wb = Workbook::new("en");
    crate::ops::apply(&mut wb, &[
        json!({ "op": "addSheet", "at": 1, "name": "Two" }),
        json!({ "op": "name", "name": "Rate", "ref": "=Sheet1!$A$1" }),
        json!({ "op": "name", "name": "Rate", "ref": "=Two!$A$1", "scope": 1 }),
        json!({ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "3" }),
        json!({ "op": "set", "sheet": 1, "r": 0, "c": 0, "input": "7" }),
        json!({ "op": "set", "sheet": 0, "r": 1, "c": 0, "input": "=Rate*10" }),
        json!({ "op": "set", "sheet": 1, "r": 1, "c": 0, "input": "=Rate*10" }),
        json!({ "op": "set", "sheet": 0, "r": 2, "c": 0, "input": "=Two!Rate" }),
    ])
    .unwrap();
    let check = |f: &str, wb: &Workbook| {
        assert_eq!((num(wb, 0, 1, 0), num(wb, 1, 1, 0), num(wb, 0, 2, 0)), (30.0, 70.0, 7.0), "{f}");
        assert_eq!(wb.doc.names.iter().filter(|n| n.name == "Rate").count(), 2, "{f}");
        assert_eq!(wb.doc.names.iter().filter(|n| n.scope.as_deref() == Some("Two")).count(), 1, "{f}");
    };
    check("here", &wb);
    each_format(&wb, check);
}

#[test]
fn circular_formulas_repeated() {
    let mut wb = Workbook::new("en");
    let set = |wb: &mut Workbook, r: u32, text: &str| crate::ops::apply(wb, &[json!({ "op": "set", "sheet": 0, "r": r, "c": 0, "input": text })]).unwrap();
    // x = 100 + 0.1 y, y = x / 2: x = 100 / 0.95.
    set(&mut wb, 0, "=100+0.1*A2");
    set(&mut wb, 1, "=A1/2");
    assert!(!matches!(wb.doc.sheets[0].value(0, 0), Value::Num(n) if (n - 100.0 / 0.95).abs() < 1e-3));
    crate::ops::apply(&mut wb, &[json!({ "op": "calc", "calc": { "iterate": true, "maxIter": 200, "maxChange": 0.000001 } })]).unwrap();
    let check = |f: &str, wb: &Workbook| {
        assert!((num(wb, 0, 0, 0) - 100.0 / 0.95).abs() < 1e-4, "{f}: {}", num(wb, 0, 0, 0));
        let c = crate::misc::calc(&wb.doc);
        assert!(c.iterate && c.max_iter == 200 && (c.max_change - 0.000001).abs() < 1e-12, "{f}: {c:?}");
    };
    check("here", &wb);
    each_format(&wb, check);
}

#[test]
fn calculation_by_hand_and_as_shown() {
    let mut wb = Workbook::new("en");
    crate::ops::apply(&mut wb, &[json!({ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["2", "=A1*10"]] }), json!({ "op": "calc", "calc": { "mode": "manual" } })]).unwrap();
    crate::ops::apply(&mut wb, &[json!({ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "5" })]).unwrap();
    assert_eq!(num(&wb, 0, 0, 1), 20.0);
    each_format(&wb, |f, b| assert_eq!(crate::misc::calc(&b.doc).mode, "manual", "{f}"));
    wb.recalc_all();
    assert_eq!(num(&wb, 0, 0, 1), 50.0);

    let mut wb = Workbook::new("en");
    crate::ops::apply(&mut wb, &[
        json!({ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["1.26"], ["=1/3"], ["=A2*3"]] }),
        json!({ "op": "style", "sheet": 0, "ranges": ["A1:A3"], "patch": { "numFmt": "0.0" } }),
        json!({ "op": "calc", "calc": { "asShown": true } }),
    ])
    .unwrap();
    // The typed number and the result are rounded as their format shows them: 0.3 × 3.
    let check = |f: &str, wb: &Workbook| {
        assert!(crate::misc::calc(&wb.doc).as_shown, "{f}");
        assert!((num(wb, 0, 0, 0) - 1.3).abs() < 1e-12 && (num(wb, 0, 2, 0) - 0.9).abs() < 1e-12, "{f}: {}", num(wb, 0, 2, 0));
    };
    check("here", &wb);
    each_format(&wb, check);
}

#[test]
fn references_over_several_sheets() {
    let mut wb = Workbook::new("en");
    let mut ops = vec![json!({ "op": "addSheet", "at": 1, "name": "Feb" }), json!({ "op": "addSheet", "at": 2, "name": "Mar x" })];
    for s in 0..3 {
        ops.push(json!({ "op": "setMany", "sheet": s, "r": 0, "c": 0, "rows": [[format!("{}", s + 1)], [format!("{}", 10 * (s + 1))]] }));
    }
    ops.push(json!({ "op": "setMany", "sheet": 0, "r": 0, "c": 2, "rows": [["=SUM('Sheet1:Mar x'!A1:A2)"], ["=AVERAGE('Sheet1:Mar x'!A1)"], ["=MAX(Sheet1:Feb!A2)"]] }));
    crate::ops::apply(&mut wb, &ops).unwrap();
    let check = |f: &str, wb: &Workbook| assert_eq!((num(wb, 0, 0, 2), num(wb, 0, 1, 2), num(wb, 0, 2, 2)), (66.0, 2.0, 20.0), "{f}");
    check("here", &wb);
    each_format(&wb, check);
    // A sheet between them counts too.
    crate::ops::apply(&mut wb, &[json!({ "op": "addSheet", "at": 1, "name": "New" }), json!({ "op": "set", "sheet": 1, "r": 0, "c": 0, "input": "100" })]).unwrap();
    assert_eq!(num(&wb, 0, 0, 2), 166.0);
}

#[test]
fn cell_says_how_its_format_looks() {
    let mut wb = Workbook::new("en");
    crate::ops::apply(&mut wb, &[
        json!({ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["1", "=CELL(\"color\",A1)", "=CELL(\"parentheses\",A1)"], ["1", "=CELL(\"color\",A2)", "=CELL(\"parentheses\",A2)"]] }),
        json!({ "op": "style", "sheet": 0, "ranges": ["A1"], "patch": { "numFmt": "(0.00);[Red](0.00)" } }),
        json!({ "op": "set", "sheet": 0, "r": 5, "c": 5, "input": "=CELL(\"bad\",A1)" }),
    ])
    .unwrap();
    wb.recalc_all();
    assert_eq!((num(&wb, 0, 0, 1), num(&wb, 0, 0, 2), num(&wb, 0, 1, 1), num(&wb, 0, 1, 2)), (1.0, 1.0, 0.0, 0.0));
    assert_eq!(*wb.doc.sheets[0].value(5, 5), Value::Err(ErrKind::Value));
}
