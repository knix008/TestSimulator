//! Tests of the pivot tables.

use super::*;
use crate::model::{PivotFilter, PivotValue};

fn book() -> Workbook {
    let mut wb = Workbook::new("en");
    let rows = [
        ["Region", "Product", "Year", "Sales"],
        ["East", "Pens", "2025", "10"],
        ["East", "Pens", "2026", "20"],
        ["West", "Pens", "2025", "5"],
        ["East", "Ink", "2025", "7"],
        ["West", "Ink", "2026", "3"],
    ];
    for (r, row) in rows.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            wb.set_input(0, r as u32, c as u32, v).unwrap();
        }
    }
    wb.recalc_all();
    wb
}

fn pivot() -> Pivot {
    Pivot {
        id: "p1".into(),
        source: "Sheet1!A1:D6".into(),
        r: 0,
        c: 6,
        rows: vec!["Region".into()],
        values: vec![PivotValue { field: "Sales".into(), func: "sum".into(), ..Default::default() }],
        row_totals: true,
        col_totals: true,
        subtotals: true,
        ..Default::default()
    }
}

fn text(wb: &Workbook, r: u32, c: u32) -> String {
    wb.doc.sheets[0].value(r, c).plain_text()
}

#[test]
fn spread_of_the_values() {
    let wb = book();
    // East: 10, 20, 7; West: 5, 3.
    for (func, east, west) in [("var", 46.333333, 2.0), ("varp", 30.888889, 1.0), ("stdDev", 6.806859, 1.414214), ("stdDevp", 5.557777, 1.0)] {
        let mut p = pivot();
        p.values[0].func = func.into();
        let l = layout(&wb.doc, 0, &p, false).unwrap();
        let at = |r: u32| l.cells.iter().find(|c| (c.r, c.c) == (r, 1)).map(|c| c.v.clone());
        for (r, v) in [(1, east), (2, west)] {
            assert!(matches!(at(r), Some(Value::Num(n)) if (n - v).abs() < 1e-5), "{func}: {:?}", at(r));
        }
    }
}

#[test]
fn rows_and_sum() {
    let mut wb = book();
    wb.doc.sheet_mut(0).pivots.push(pivot());
    draw(&mut wb, 0, 0).unwrap();
    assert_eq!(text(&wb, 0, 6), "Region");
    assert_eq!(text(&wb, 0, 7), "Sum of Sales");
    assert_eq!((text(&wb, 1, 6), text(&wb, 1, 7)), ("East".into(), "37".into()));
    assert_eq!((text(&wb, 2, 6), text(&wb, 2, 7)), ("West".into(), "8".into()));
    assert_eq!((text(&wb, 3, 6), text(&wb, 3, 7)), ("Grand Total".into(), "45".into()));
    assert_eq!(wb.doc.sheets[0].pivots[0].range, Some(Rect::new(0, 6, 3, 7)));
}

#[test]
fn columns_filters_functions_subtotals() {
    let mut wb = book();
    let mut p = pivot();
    p.rows = vec!["Region".into(), "Product".into()];
    p.cols = vec!["Year".into()];
    p.values = vec![PivotValue { field: "Sales".into(), func: "count".into(), ..Default::default() }, PivotValue { field: "Sales".into(), func: "max".into(), name: "Top".into(), ..Default::default() }];
    p.filters = vec![PivotFilter { field: "Product".into(), items: Some(vec!["Pens".into()]), days: None, period: None }];
    wb.doc.sheet_mut(0).pivots.push(p);
    draw(&mut wb, 0, 0).unwrap();
    // Header rows: Year items, then value captions, then row fields.
    assert_eq!(text(&wb, 0, 7), "Year");
    assert_eq!(text(&wb, 0, 8), "2025");
    assert_eq!(text(&wb, 0, 10), "2026");
    assert_eq!(text(&wb, 0, 12), "Grand Total");
    assert_eq!(text(&wb, 1, 8), "Count of Sales");
    assert_eq!(text(&wb, 1, 9), "Top");
    assert_eq!(text(&wb, 2, 6), "Region");
    assert_eq!(text(&wb, 2, 7), "Product");
    // East / Pens: 2025 count 1 max 10; 2026 count 1 max 20; total count 2 max 20.
    assert_eq!(text(&wb, 3, 6), "East");
    assert_eq!(text(&wb, 3, 7), "Pens");
    assert_eq!((text(&wb, 3, 8), text(&wb, 3, 9), text(&wb, 3, 10), text(&wb, 3, 11)), ("1".into(), "10".into(), "1".into(), "20".into()));
    assert_eq!((text(&wb, 3, 12), text(&wb, 3, 13)), ("2".into(), "20".into()));
    assert_eq!(text(&wb, 4, 6), "East Total");
    assert_eq!(text(&wb, 5, 6), "West");
    assert_eq!(text(&wb, 6, 6), "West Total");
    assert_eq!(text(&wb, 7, 6), "Grand Total");
    assert_eq!(text(&wb, 7, 12), "3");
}

#[test]
fn page_filter_rows_and_redraw() {
    let mut wb = book();
    let mut p = pivot();
    p.filters = vec![PivotFilter { field: "Year".into(), items: Some(vec!["2026".into()]), days: None, period: None }];
    wb.doc.sheet_mut(0).pivots.push(p);
    draw(&mut wb, 0, 0).unwrap();
    assert_eq!((text(&wb, 0, 6), text(&wb, 0, 7)), ("Year".into(), "2026".into()));
    assert_eq!(text(&wb, 1, 6), "");
    assert_eq!(text(&wb, 2, 6), "Region");
    assert_eq!((text(&wb, 3, 6), text(&wb, 3, 7)), ("East".into(), "20".into()));
    assert_eq!((text(&wb, 5, 6), text(&wb, 5, 7)), ("Grand Total".into(), "23".into()));
    // Redraw with fewer rows clears the old cells.
    wb.doc.sheet_mut(0).pivots[0].filters.clear();
    wb.doc.sheet_mut(0).pivots[0].rows.clear();
    draw(&mut wb, 0, 0).unwrap();
    assert_eq!(text(&wb, 1, 6), "Grand Total");
    assert_eq!(text(&wb, 1, 7), "45");
    assert_eq!(text(&wb, 3, 6), "");
    // Cells in the way are not overwritten.
    wb.set_input(0, 5, 6, "x").unwrap();
    wb.doc.sheet_mut(0).pivots[0].rows = vec!["Product".into(), "Region".into()];
    assert!(draw(&mut wb, 0, 0).is_err());
}

#[test]
fn field_list() {
    let wb = book();
    let (f, items) = fields(&wb.doc, 0, "A1:D6").unwrap();
    assert_eq!(f, vec!["Region", "Product", "Year", "Sales"]);
    assert_eq!(items[1], vec!["Ink", "Pens"]);
    assert_eq!(items[2], vec!["2025", "2026"]);
}
