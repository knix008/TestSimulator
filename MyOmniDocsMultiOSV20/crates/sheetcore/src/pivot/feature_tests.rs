//! Tests of grouping, calculations, layouts, filters, folding, details and timelines.

use crate::workbook::Workbook;
use serde_json::{json, Value as Json};

/// Region, Product, Date, Qty, Sales.
fn book() -> Workbook {
    let mut wb = Workbook::new("en");
    let rows = [
        ["Region", "Product", "Date", "Qty", "Sales"],
        ["East", "Pens", "2025-01-10", "1", "10"],
        ["East", "Pens", "2025-02-20", "12", "20"],
        ["East", "Ink", "2025-05-05", "7", "30"],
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

fn run(wb: &mut Workbook, op: Json) -> Result<(), String> {
    crate::ops::apply(wb, &[op]).map(|_| ())
}

fn make(wb: &mut Workbook, mut p: Json) -> Result<(), String> {
    p["source"] = json!("Sheet1!A1:E6");
    p["c"] = json!(7);
    run(wb, json!({ "op": "pivot", "sheet": 0, "id": "p", "pivot": p }))
}

/// The table's cells, as they are shown: one text per row, `|` between the columns.
fn grid(wb: &Workbook) -> Vec<String> {
    let s = &wb.doc.sheets[0];
    let a = s.pivots[0].range.unwrap();
    (a.r1..=a.r2).map(|r| (a.c1..=a.c2).map(|c| s.get(r, c).map(|x| crate::numfmt::format(&x.value, wb.styles.num_fmt(x.style)).text).unwrap_or_default()).collect::<Vec<_>>().join("|")).collect()
}

fn shown(p: Json) -> Vec<String> {
    let mut wb = book();
    make(&mut wb, p).unwrap();
    grid(&wb)
}

#[test]
fn numbers_by_step() {
    let mut wb = book();
    make(&mut wb, json!({ "rows": ["Qty"], "values": [{ "field": "Sales" }] })).unwrap();
    run(&mut wb, json!({ "op": "pivotGroup", "sheet": 0, "id": "p", "field": "Qty", "by": "number", "start": 1, "end": 20, "step": 10 })).unwrap();
    assert_eq!(grid(&wb), ["Qty|Sum of Sales", "1-10|90", "11-20|20", ">20|40", "Grand Total|150"]);
    run(&mut wb, json!({ "op": "pivotUngroup", "sheet": 0, "id": "p", "field": "Qty" })).unwrap();
    assert_eq!(grid(&wb).len(), 7);
    assert!(wb.doc.sheets[0].pivots[0].groups.is_empty());
}

#[test]
fn dates_by_units() {
    let mut wb = book();
    make(&mut wb, json!({ "rows": ["Date"], "values": [{ "field": "Sales" }], "form": "compact", "subtotalsTop": true })).unwrap();
    run(&mut wb, json!({ "op": "pivotGroup", "sheet": 0, "id": "p", "field": "Date", "by": ["months", "years", "quarters"] })).unwrap();
    assert_eq!(wb.doc.sheets[0].pivots[0].rows, ["Years (Date)", "Quarters (Date)", "Date"]);
    assert_eq!(
        grid(&wb),
        ["Row Labels|Sum of Sales", "2025|60", "Qtr1|30", "Jan|10", "Feb|20", "Qtr2|30", "May|30", "2026|90", "Qtr1|40", "Jan|40", "Qtr4|50", "Nov|50", "Grand Total|150"]
    );
    // Grouping again replaces the units.
    run(&mut wb, json!({ "op": "pivotGroup", "sheet": 0, "id": "p", "field": "Years (Date)", "by": ["years"] })).unwrap();
    assert_eq!(grid(&wb), ["Row Labels|Sum of Sales", "2025|60", "2026|90", "Grand Total|150"]);
    run(&mut wb, json!({ "op": "pivotGroup", "sheet": 0, "id": "p", "field": "Date", "by": ["days"], "step": 100 })).unwrap();
    assert_eq!(grid(&wb)[1], "2025-01-10 - 2025-04-19|30");
    assert!(run(&mut wb, json!({ "op": "pivotGroup", "sheet": 0, "id": "p", "field": "Region", "by": ["years"] })).is_err());
}

#[test]
fn hours_are_grouped() {
    let mut wb = book();
    for (r, t) in ["2025-01-01 9:30", "2025-01-02 9:45", "2025-01-03 14:00", "2025-01-03 0:05", "2025-01-03 23:59"].iter().enumerate() {
        wb.set_input(0, r as u32 + 1, 2, t).unwrap();
    }
    make(&mut wb, json!({ "rows": ["Date"], "values": [{ "field": "Sales" }], "groups": [{ "name": "Date", "field": "Date", "by": "hours" }] })).unwrap();
    assert_eq!(grid(&wb), ["Date|Sum of Sales", "00|40", "09|30", "14|30", "23|50", "Grand Total|150"]);
}

#[test]
fn chosen_items() {
    let mut wb = book();
    wb.set_input(0, 3, 0, "North").unwrap();
    make(&mut wb, json!({ "rows": ["Region"], "values": [{ "field": "Sales" }] })).unwrap();
    run(&mut wb, json!({ "op": "pivotGroup", "sheet": 0, "id": "p", "field": "Region", "items": ["East", "North"], "name": "Here" })).unwrap();
    assert_eq!(wb.doc.sheets[0].pivots[0].rows, ["Region2", "Region"]);
    assert_eq!(grid(&wb), ["Region2|Region|Sum of Sales", "Here|East|30", "|North|30", "Here Total||60", "West|West|90", "West Total||90", "Grand Total||150"]);
    run(&mut wb, json!({ "op": "pivotUngroup", "sheet": 0, "id": "p", "field": "Region2", "items": ["Here"] })).unwrap();
    assert_eq!(wb.doc.sheets[0].pivots[0].rows, ["Region"]);
}

#[test]
fn calculated_fields_and_items() {
    assert_eq!(
        shown(json!({ "rows": ["Region"], "values": [{ "field": "Price", "numFmt": "0.00" }], "calc": [{ "name": "Price", "formula": "=Sales / 'Qty' + MAX(0, 1) - 1" }] })),
        ["Region|Sum of Price", "East|3.00", "West|3.21", "Grand Total|3.13"]
    );
    // An item counts in the totals, and in another item's formula.
    assert_eq!(
        shown(json!({ "rows": ["Region"], "cols": ["Product"], "values": [{ "field": "Sales" }],
            "calc": [{ "field": "Region", "name": "Plan", "formula": "=East*2 + Region[West]" }, { "field": "Region", "name": "Half", "formula": "=Plan/2" }] })),
        ["Product|Ink|Pens|Grand Total", "Region|||", "East|30|30|60", "West|50|40|90", "Plan|110|100|210", "Half|55|50|105", "Grand Total|245|220|465"]
    );
    let mut wb = book();
    for bad in [json!({ "name": "X", "formula": "=A1" }), json!({ "name": "X", "formula": "=Nothing+1" }), json!({ "name": "Sales", "formula": "=1" }), json!({ "name": "X", "formula": "=" })] {
        assert!(make(&mut wb, json!({ "rows": ["Region"], "values": [{ "field": "Sales" }], "calc": [bad] })).is_err());
    }
}

#[test]
fn values_on_rows_and_several_totals() {
    let vals = json!([{ "field": "Sales" }, { "field": "Qty", "func": "max", "name": "Most" }]);
    assert_eq!(
        shown(json!({ "rows": ["Region"], "cols": [], "values": vals, "valuesOnRows": true })),
        ["Region|Values|Total", "East|Sum of Sales|60", "|Most|12", "West|Sum of Sales|90", "|Most|25", "Total Sum of Sales||150", "Total Most||25"]
    );
    // The values first, then the field.
    assert_eq!(
        shown(json!({ "rows": ["Region"], "values": vals, "valuesOnRows": true, "valuesAt": 0, "colTotals": false })),
        ["Values|Region|Total", "Sum of Sales|East|60", "|West|90", "Most|East|12", "|West|25"]
    );
    assert_eq!(
        shown(json!({ "rows": ["Region", "Product"], "values": [{ "field": "Sales" }], "fields": [{ "field": "Region", "subtotals": ["max", "count"] }] })),
        ["Region|Product|Sum of Sales", "East|Ink|30", "|Pens|30", "East Max||30", "East Count||3", "West|Ink|50", "|Pens|40", "West Max||50", "West Count||2", "Grand Total||150"]
    );
    // Column totals follow the column items.
    assert_eq!(
        shown(json!({ "cols": ["Region", "Product"], "values": [{ "field": "Sales" }], "rowTotals": false })),
        ["Region|East||East Total|West||West Total", "Product|Ink|Pens||Ink|Pens|", "||||||", "Grand Total|30|30|60|50|40|90"]
    );
}

#[test]
fn values_shown_as() {
    let one = |spec: Json, cols: Json| {
        let mut v = json!({ "field": "Sales" });
        v.as_object_mut().unwrap().extend(spec.as_object().unwrap().clone());
        let g = shown(json!({ "rows": ["Region", "Product"], "cols": cols, "values": [v], "subtotals": false }));
        g[if cols.as_array().unwrap().is_empty() { 1 } else { 2 }..].iter().map(|r| r.splitn(3, '|').nth(2).unwrap().to_string()).collect::<Vec<_>>()
    };
    let none = || json!([]);
    assert_eq!(one(json!({ "showAs": "grand" }), none()), ["20.00%", "20.00%", "33.33%", "26.67%", "100.00%"]);
    assert_eq!(one(json!({ "showAs": "parentRow" }), none()), ["50.00%", "50.00%", "55.56%", "44.44%", "100.00%"]);
    assert_eq!(one(json!({ "showAs": "parent", "baseField": "Region" }), none()), ["50.00%", "50.00%", "55.56%", "44.44%", ""]);
    assert_eq!(one(json!({ "showAs": "running", "baseField": "Product" }), none()), ["30", "60", "50", "90", ""]);
    assert_eq!(one(json!({ "showAs": "pctRunning", "baseField": "Product" }), none()), ["50.00%", "100.00%", "55.56%", "100.00%", ""]);
    assert_eq!(one(json!({ "showAs": "rankDesc", "baseField": "Region" }), none()), ["2", "2", "1", "1", ""]);
    assert_eq!(one(json!({ "showAs": "rankAsc", "baseField": "Region" }), none()), ["1", "1", "2", "2", ""]);
    assert_eq!(one(json!({ "showAs": "diff", "baseField": "Region", "baseItem": "East" }), none()), ["", "", "20", "10", ""]);
    assert_eq!(one(json!({ "showAs": "pctDiff", "baseField": "Region", "baseItem": "@previous" }), none()), ["", "", "66.67%", "33.33%", ""]);
    assert_eq!(one(json!({ "showAs": "pctOf", "baseField": "Region", "baseItem": "@next" }), none()), ["60.00%", "75.00%", "100.00%", "100.00%", ""]);
    assert_eq!(one(json!({ "showAs": "pctOf", "baseField": "Region", "baseItem": "Nowhere" }), none())[0], "#N/A");
    let by = || json!(["Product"]);
    let two = |k: &str| {
        let v = json!({ "field": "Sales", "showAs": k });
        shown(json!({ "rows": ["Region"], "cols": by(), "values": [v] }))[2..].to_vec()
    };
    assert_eq!(two("row"), ["East|50.00%|50.00%|100.00%", "West|55.56%|44.44%|100.00%", "Grand Total|53.33%|46.67%|100.00%"]);
    assert_eq!(two("col"), ["East|37.50%|42.86%|40.00%", "West|62.50%|57.14%|60.00%", "Grand Total|100.00%|100.00%|100.00%"]);
    assert_eq!(two("parentCol")[0], "East|50.00%|50.00%|100.00%");
    assert_eq!(two("index")[2], "Grand Total|1|1|1");
    assert!(two("index")[0].starts_with("East|0.9375|1.07142857"));
}

#[test]
fn sort_and_filter() {
    let rows = |f: Json| {
        let g = shown(json!({ "rows": ["Product"], "values": [{ "field": "Sales" }], "fields": [f], "colTotals": false }));
        g[1..].to_vec()
    };
    assert_eq!(rows(json!({ "field": "Product", "sort": "desc" })), ["Pens|70", "Ink|80"]);
    assert_eq!(rows(json!({ "field": "Product", "sort": "asc", "sortBy": 0 })), ["Pens|70", "Ink|80"]);
    assert_eq!(rows(json!({ "field": "Product", "sort": "manual", "order": ["Pens", "Ink"] })), ["Pens|70", "Ink|80"]);
    for (op, a, b, left) in [
        ("beginsWith", "p", "", "Pens|70"),
        ("notBeginsWith", "p", "", "Ink|80"),
        ("endsWith", "K", "", "Ink|80"),
        ("notEndsWith", "k", "", "Pens|70"),
        ("contains", "en", "", "Pens|70"),
        ("notContains", "en", "", "Ink|80"),
        ("equals", "p?n*", "", "Pens|70"),
        ("notEquals", "ink", "", "Pens|70"),
        ("greater", "j", "", "Pens|70"),
        ("between", "a", "j", "Ink|80"),
        ("notBetween", "a", "j", "Pens|70"),
    ] {
        assert_eq!(rows(json!({ "field": "Product", "label": { "op": op, "a": a, "b": b } })), [left], "{op}");
    }
    for (op, a, b, left) in [("greater", "75", "", "Ink|80"), ("lessEqual", "70", "", "Pens|70"), ("between", "60", "75", "Pens|70"), ("equals", "80", "", "Ink|80")] {
        assert_eq!(rows(json!({ "field": "Product", "value": { "op": op, "a": a, "b": b } })), [left], "{op}");
    }
    assert_eq!(rows(json!({ "field": "Product", "top": { "n": 1, "kind": "items" } })), ["Ink|80"]);
    assert_eq!(rows(json!({ "field": "Product", "top": { "n": 1, "kind": "items", "bottom": true } })), ["Pens|70"]);
    assert_eq!(rows(json!({ "field": "Product", "top": { "n": 50, "kind": "percent" } })), ["Ink|80"]);
    assert_eq!(rows(json!({ "field": "Product", "top": { "n": 81, "kind": "sum" } })), ["Ink|80", "Pens|70"]);
    // The best product of each region; the totals count only what is left.
    assert_eq!(
        shown(json!({ "rows": ["Region", "Product"], "values": [{ "field": "Sales", "func": "max" }], "fields": [{ "field": "Product", "top": { "n": 1 } }] })),
        ["Region|Product|Max of Sales", "East|Ink|30", "East Total||30", "West|Ink|50", "West Total||50", "Grand Total||50"]
    );
}

#[test]
fn forms() {
    let p = |more: Json| {
        let mut p = json!({ "rows": ["Region", "Product"], "values": [{ "field": "Sales" }] });
        p.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        shown(p)
    };
    assert_eq!(p(json!({ "form": "outline" })), ["Region|Product|Sum of Sales", "East||", "|Ink|30", "|Pens|30", "East Total||60", "West||", "|Ink|50", "|Pens|40", "West Total||90", "Grand Total||150"]);
    assert_eq!(p(json!({ "form": "outline", "subtotalsTop": true, "repeatLabels": true })), ["Region|Product|Sum of Sales", "East||60", "East|Ink|30", "East|Pens|30", "West||90", "West|Ink|50", "West|Pens|40", "Grand Total||150"]);
    assert_eq!(p(json!({ "repeatLabels": true, "subtotals": false, "blankRows": true })), ["Region|Product|Sum of Sales", "East|Ink|30", "East|Pens|30", "||", "West|Ink|50", "West|Pens|40", "||", "Grand Total||150"]);
    let mut wb = book();
    make(&mut wb, json!({ "rows": ["Region", "Product"], "cols": ["Date"], "values": [{ "field": "Sales" }], "form": "compact", "subtotalsTop": true, "emptyText": "-", "style": { "name": "PivotStyleMedium2", "rowStripes": true } })).unwrap();
    let g = grid(&wb);
    assert_eq!(g[0], "Column Labels|2025-01-10|2025-02-20|2025-05-05|2026-01-15|2026-11-30|Grand Total");
    assert_eq!(g[1], "Row Labels||||||");
    assert_eq!(g[2], "East|10|20|30|-|-|60");
    assert_eq!(g[3], "Ink|-|-|30|-|-|30");
    let s = &wb.doc.sheets[0];
    let style = |r: u32, c: u32| wb.styles.get(s.get(r, c).unwrap().style).clone();
    assert_eq!(style(3, 7).indent, Some(1.0));
    assert_eq!((style(0, 7).fill.as_deref(), style(0, 7).color.as_deref()), (Some("#4472c4"), Some("#ffffff")));
    // "None" colours nothing.
    make(&mut wb, json!({ "rows": ["Region"], "values": [{ "field": "Sales" }], "style": { "name": "None" } })).unwrap();
    let s = &wb.doc.sheets[0];
    assert_eq!(wb.styles.get(s.get(0, 7).unwrap().style).fill, None);
}

#[test]
fn fold_and_list_records() {
    let mut wb = book();
    make(&mut wb, json!({ "rows": ["Region", "Product"], "values": [{ "field": "Sales" }] })).unwrap();
    assert_eq!(super::edit::folds_json(&wb, 0)["folds"].as_array().unwrap().len(), 2);
    run(&mut wb, json!({ "op": "pivotExpand", "sheet": 0, "id": "p", "field": "Region", "item": "East", "collapsed": true })).unwrap();
    assert_eq!(grid(&wb), ["Region|Product|Sum of Sales", "East||60", "West|Ink|50", "|Pens|40", "West Total||90", "Grand Total||150"]);
    let cell = |wb: &Workbook, r: u32, c: u32| super::edit::cell_json(wb, 0, &json!({ "r": r, "c": c })).unwrap();
    let east = cell(&wb, 1, 7);
    assert_eq!((&east["kind"], &east["field"], &east["item"], &east["collapsed"], &east["outer"]), (&json!("item"), &json!("Region"), &json!("East"), &json!(true), &json!(true)));
    assert_eq!(cell(&wb, 0, 8)["field"], "Product");
    assert_eq!(cell(&wb, 0, 9)["kind"], "caption");
    assert_eq!(cell(&wb, 2, 9)["path"], json!([{ "field": "Region", "item": "West" }, { "field": "Product", "item": "Ink" }]));
    assert_eq!(cell(&wb, 4, 7)["kind"], "total");
    run(&mut wb, json!({ "op": "pivotExpand", "sheet": 0, "id": "p", "field": "Region", "collapsed": true })).unwrap();
    assert_eq!(grid(&wb).len(), 4);
    run(&mut wb, json!({ "op": "pivotExpand", "sheet": 0, "id": "p", "field": "Region", "collapsed": false })).unwrap();
    assert_eq!(grid(&wb).len(), 8);
    // The two records of East and Pens, on a sheet of their own.
    assert!(run(&mut wb, json!({ "op": "pivotDetail", "sheet": 0, "id": "p", "r": 0, "c": 7 })).is_err());
    run(&mut wb, json!({ "op": "pivotDetail", "sheet": 0, "id": "p", "r": 2, "c": 9 })).unwrap();
    assert_eq!(wb.doc.sheets.len(), 2);
    let d = &wb.doc.sheets[0];
    assert_eq!(d.name, "Detail1");
    let text = |r: u32, c: u32| d.get(r, c).map(|x| crate::numfmt::format(&x.value, wb.styles.num_fmt(x.style)).text).unwrap_or_default();
    assert_eq!([text(0, 0), text(0, 4), text(1, 2), text(1, 4), text(2, 4), text(3, 4)], ["Region", "Sales", "2025-01-10", "10", "20", ""]);
}

#[test]
fn slicers_and_timelines_on_several_tables() {
    let mut wb = book();
    make(&mut wb, json!({ "rows": ["Region"], "values": [{ "field": "Sales" }] })).unwrap();
    run(&mut wb, json!({ "op": "pivot", "sheet": 0, "id": "q", "pivot": { "source": "Sheet1!A1:E6", "c": 11, "rows": ["Product"], "values": [{ "field": "Sales" }] } })).unwrap();
    let total = |wb: &Workbook, i: usize| {
        let s = &wb.doc.sheets[0];
        let a = s.pivots[i].range.unwrap();
        s.value(a.r2, a.c2).plain_text()
    };
    let t = json!({ "id": "t", "name": "Date", "field": "Date", "pivot": "p", "more": ["q"], "x": 0, "y": 0, "w": 300, "h": 120, "timeline": { "level": "months" } });
    run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "t", "slicer": t })).unwrap();
    run(&mut wb, json!({ "op": "slicerSelect", "sheet": 0, "id": "t", "days": ["2025-01-01", "2025-02-28"] })).unwrap();
    assert_eq!((total(&wb, 0), total(&wb, 1)), ("30".into(), "30".into()));
    let j = crate::tables::slicers_json(&wb.doc, &wb.styles, 0);
    assert_eq!(j[0]["span"], json!({ "min": "2025-01-10", "max": "2026-11-30", "days": ["2025-01-01", "2025-02-28"] }));
    // Letting a table go takes its filter away; connecting it again filters it.
    let mut alone = t.clone();
    alone["more"] = json!([]);
    run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "t", "slicer": alone })).unwrap();
    assert_eq!((total(&wb, 0), total(&wb, 1)), ("30".into(), "150".into()));
    run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "t", "slicer": t })).unwrap();
    assert_eq!(total(&wb, 1), "30");
    run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "t", "slicer": null })).unwrap();
    assert_eq!((total(&wb, 0), total(&wb, 1)), ("150".into(), "150".into()));
    assert!(super::page_filters(&wb.doc.sheets[0].pivots[0]).is_empty());
    // A slicer on a grouped field has the groups as its items.
    run(&mut wb, json!({ "op": "pivot", "sheet": 0, "id": "p", "pivot": { "source": "Sheet1!A1:E6", "c": 7, "rows": ["Region"], "values": [{ "field": "Sales" }], "groups": [{ "name": "Year", "field": "Date", "by": "years" }] } })).unwrap();
    run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "s", "slicer": { "id": "s", "name": "Year", "field": "Year", "pivot": "p", "x": 0, "y": 0, "w": 100, "h": 100 } })).unwrap();
    run(&mut wb, json!({ "op": "slicerSelect", "sheet": 0, "id": "s", "items": ["2026"] })).unwrap();
    assert_eq!(total(&wb, 0), "90");
    assert!(run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "x", "slicer": { "id": "x", "name": "R", "field": "Region", "pivot": "p", "x": 0, "y": 0, "w": 1, "h": 1, "timeline": { "level": "days" } } })).is_err());
}

#[test]
fn charts_follow() {
    let mut wb = book();
    let cases = [
        (json!({ "form": "compact", "subtotalsTop": true }), json!(["Ink", "Pens", "Ink", "Pens"]), json!([[30, 30, 50, 40]])),
        (json!({ "blankRows": true }), json!(["Ink", "Pens", "Ink", "Pens"]), json!([[30, 30, 50, 40]])),
        (json!({ "fields": [{ "field": "Region", "collapsed": ["East", "West"] }] }), json!(null), json!([[60, 90]])),
        (json!({ "rows": ["Region"], "valuesOnRows": true, "values": [{ "field": "Sales" }, { "field": "Qty" }] }), json!(["East - Sum of Sales", "East - Sum of Qty", "West - Sum of Sales", "West - Sum of Qty"]), json!([[60, 20, 90, 28]])),
        (json!({ "rows": [], "cols": ["Region", "Product"] }), json!(null), json!([[30], [30], [50], [40]])),
    ];
    make(&mut wb, json!({ "rows": ["Region", "Product"], "values": [{ "field": "Sales" }] })).unwrap();
    run(&mut wb, json!({ "op": "chart", "sheet": 0, "id": "c", "chart": { "id": "c", "kind": "column", "data": "H1:I2", "x": 0, "y": 0, "w": 300, "h": 200, "pivot": "p" } })).unwrap();
    for (more, cats, vals) in cases {
        let mut p = json!({ "rows": ["Region", "Product"], "values": [{ "field": "Sales" }] });
        p.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        make(&mut wb, p).unwrap();
        let sheet = crate::json::sheet_json(&wb, &wb.doc, 0);
        let c = &sheet["charts"][0];
        let got: Vec<Json> = c["series"].as_array().unwrap().iter().map(|s| s["values"].clone()).collect();
        assert_eq!(json!(got), vals, "{more} {c}");
        if !cats.is_null() {
            assert_eq!(c["categories"], cats, "{more}");
        }
    }
}

#[test]
fn field_buttons_and_page_filters_beside_slicers() {
    let mut wb = book();
    make(&mut wb, json!({ "rows": ["Product"], "cols": ["Region"], "values": [{ "field": "Sales" }], "filters": [{ "field": "Date" }], "fields": [{ "field": "Product", "label": { "op": "contains", "a": "n" } }] })).unwrap();
    let m = super::edit::folds_json(&wb, 0)["menus"].clone();
    let at: Vec<String> = m.as_array().unwrap().iter().map(|x| format!("{},{} {} {}", x["r"], x["c"].as_u64().unwrap() - 7, x["fields"][0].as_str().unwrap(), x["on"])).collect();
    assert_eq!(at, ["0,1 Date false", "3,0 Product true", "2,0 Region false"]);
    // A slicer leaves the page filter that shows everything where it is.
    run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "s", "slicer": { "id": "s", "name": "", "field": "Region", "pivot": "p", "x": 0, "y": 0, "w": 100, "h": 100 } })).unwrap();
    run(&mut wb, json!({ "op": "slicerSelect", "sheet": 0, "id": "s", "items": ["East"] })).unwrap();
    run(&mut wb, json!({ "op": "slicerSelect", "sheet": 0, "id": "s", "items": null })).unwrap();
    assert_eq!(super::page_filters(&wb.doc.sheets[0].pivots[0]).len(), 1);
}

#[test]
fn items_moved_by_hand() {
    let mut wb = book();
    make(&mut wb, json!({ "rows": ["Region", "Product"], "values": [{ "field": "Sales" }], "subtotals": false, "colTotals": false })).unwrap();
    let mv = |wb: &mut Workbook, f: &str, i: &str, by: i32| run(wb, json!({ "op": "pivotMoveItem", "sheet": 0, "id": "p", "field": f, "item": i, "by": by })).unwrap();
    mv(&mut wb, "Product", "Pens", -1);
    assert_eq!(grid(&wb)[1..], ["East|Pens|30", "|Ink|30", "West|Pens|40", "|Ink|50"]);
    mv(&mut wb, "Region", "East", 1);
    assert_eq!(grid(&wb)[1..], ["West|Pens|40", "|Ink|50", "East|Pens|30", "|Ink|30"]);
    // The last one stays.
    mv(&mut wb, "Region", "East", 1);
    assert_eq!(grid(&wb)[3], "East|Pens|30");
}

#[test]
fn dates_left_out_of_chosen_groups_stay_dates_and_columns_fit() {
    let mut wb = book();
    make(&mut wb, json!({ "rows": ["Date"], "values": [{ "field": "Sales", "name": "What was sold in the whole of the period" }] })).unwrap();
    let w = wb.doc.sheets[0].col_width(8);
    assert!(w > 200.0, "{w}");
    let first = crate::dates::serial(2025, 1, 10).unwrap().to_string();
    run(&mut wb, json!({ "op": "pivotGroup", "sheet": 0, "id": "p", "field": "Date", "items": [first], "name": "Start" })).unwrap();
    let g = grid(&wb);
    assert!(g.iter().any(|x| x.starts_with("2025-02-20|")) && g.iter().any(|x| x.starts_with("Start|2025-01-10|")), "{g:?}");
}

#[test]
fn names_of_months_in_both_languages() {
    let mut wb = book();
    make(&mut wb, json!({ "rows": ["Date"], "values": [{ "field": "Sales" }], "colTotals": false })).unwrap();
    run(&mut wb, json!({ "op": "pivotGroup", "sheet": 0, "id": "p", "field": "Date", "by": ["months"] })).unwrap();
    let all: Vec<String> = grid(&wb)[1..].iter().map(|l| l.split('|').next().unwrap().to_string()).collect();
    assert!(all.len() > 2, "{all:?}");
    let mut test = |op: &str, a: &str, b: &str| -> Vec<String> {
        let mut p = serde_json::to_value(&wb.doc.sheets[0].pivots[0]).unwrap();
        p["fields"] = json!([{ "field": "Date", "label": { "op": op, "a": a, "b": b } }]);
        run(&mut wb, json!({ "op": "pivot", "sheet": 0, "id": "p", "pivot": p })).unwrap();
        grid(&wb)[1..].iter().map(|l| l.split('|').next().unwrap().to_string()).collect()
    };
    let month = |t: &str| super::data::place("months", t).unwrap();
    let ko = format!("{}월", month(&all[1]));
    for a in [all[1].clone(), ko.clone()] {
        assert_eq!(test("equals", &a, ""), [all[1].clone()], "{a}");
        assert_eq!(test("notEquals", &a, ""), all.iter().filter(|x| **x != all[1]).cloned().collect::<Vec<_>>(), "{a}");
        // Later in the year, not later in the alphabet.
        assert_eq!(test("greater", &a, ""), all.iter().filter(|x| month(x) > month(&all[1])).cloned().collect::<Vec<_>>(), "{a}");
        assert_eq!(test("between", &a, "12월"), all.iter().filter(|x| month(x) >= month(&all[1])).cloned().collect::<Vec<_>>(), "{a}");
        assert!(!test("notContains", &a, "").contains(&all[1]));
    }
    assert_eq!(super::data::place("days", "3월 5일"), super::data::place("days", "5-Mar"));
    assert_eq!(super::data::place("quarters", "2사분기"), super::data::place("quarters", "Qtr2"));
}

#[test]
fn sorted_by_one_column() {
    let order = |at: Json| -> Vec<String> {
        let f = json!({ "field": "Product", "sort": "desc", "sortBy": 0, "sortAt": at });
        shown(json!({ "rows": ["Product"], "cols": ["Region"], "values": [{ "field": "Sales" }], "fields": [f], "colTotals": false }))[2..].to_vec()
    };
    let total = order(json!([]));
    for (at, name) in [(1, "East"), (2, "West")] {
        let rows = order(json!([{ "field": "Region", "item": name }]));
        let n: Vec<f64> = rows.iter().map(|l| l.split('|').nth(at).unwrap().parse().unwrap_or(0.0)).collect();
        assert!(n.windows(2).all(|w| w[0] >= w[1]), "{name}: {rows:?}");
    }
    assert_ne!(order(json!([{ "field": "Region", "item": "East" }])), [] as [String; 0]);
    assert_eq!(order(json!([{ "field": "Region", "item": "gone" }])), total);
}

#[test]
fn periods_follow_the_day_and_the_file() {
    let mut wb = book();
    let day = crate::dates::serial(2026, 11, 20).unwrap();
    wb.now_ms = Some((day - 25569.0) * 86_400_000.0);
    let sort = json!({ "field": "Product", "sort": "desc", "sortBy": 0, "sortAt": [{ "field": "Region", "item": "East" }] });
    make(&mut wb, json!({ "rows": ["Product"], "cols": ["Region"], "values": [{ "field": "Sales" }], "filters": [{ "field": "Date", "period": "thisMonth" }], "fields": [sort] })).unwrap();
    let days = wb.doc.sheets[0].pivots[0].filters[0].days;
    assert_eq!(days, Some([day - 19.0, day + 10.0]));
    let now = grid(&wb);
    for (what, bytes) in [("xlsx", crate::io::xlsx::write(&wb).unwrap()), ("ods", crate::io::ods::write(&wb).unwrap()), ("xls", crate::io::xls_write::write(&wb).unwrap())] {
        let l = crate::api::load(&format!("a.{what}"), &bytes, "en").unwrap();
        let (a, b) = (&l.doc.sheets[0].pivots[0], &wb.doc.sheets[0].pivots[0]);
        assert_eq!((&a.filters, &a.fields), (&b.filters, &b.fields), "{what}");
    }
    // A month later there is nothing left; a quarter of any year stays.
    wb.now_ms = Some((day + 40.0 - 25569.0) * 86_400_000.0);
    run(&mut wb, json!({ "op": "refreshPivot", "sheet": 0, "id": "p" })).unwrap();
    assert_ne!(grid(&wb), now);
    let mut p = serde_json::to_value(&wb.doc.sheets[0].pivots[0]).unwrap();
    p["filters"] = json!([{ "field": "Date", "period": "Q4" }]);
    run(&mut wb, json!({ "op": "pivot", "sheet": 0, "id": "p", "pivot": p })).unwrap();
    assert_eq!(grid(&wb), now);
}
