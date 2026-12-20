//! .xls files as a whole: charts, pivot tables and conditional formats written and read by the records alone, the
//! structure of the record stream, and the parts kept beside it.

use super::xls_lite::{cfb_stream, records, u16_at, u32_at};
use super::{xls_read, xls_write, Loaded};
use crate::model::{Chart, Rule};
use crate::value::Value;
use crate::Workbook;
use serde_json::{json, Value as Json};

fn fill(wb: &mut Workbook, si: usize, rows: &[&[&str]]) {
    for (r, row) in rows.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            wb.set_input(si, r as u32, c as u32, v).unwrap();
        }
    }
}

fn run(wb: &mut Workbook, ops: Json) {
    for op in ops.as_array().unwrap() {
        if let Err(e) = crate::ops::apply(wb, std::slice::from_ref(op)) {
            panic!("{op}: {e}");
        }
    }
    wb.recalc_all();
}

/// What the workbook stream alone says.
fn plain(wb: &Workbook) -> Loaded {
    let bytes = xls_write::write(wb).unwrap();
    check_structure(&bytes);
    xls_read::read_plain(&bytes).unwrap()
}

fn whole(wb: &Workbook) -> Workbook {
    let bytes = xls_write::write(wb).unwrap();
    check_structure(&bytes);
    let mut back = xls_read::read(&bytes).unwrap().into_workbook("en");
    back.recalc_all();
    back
}

// ───────────────────────── the record stream

/// Walks the workbook stream and checks what every reader relies on.
pub(crate) fn check_structure(bytes: &[u8]) {
    let stream = cfb_stream(bytes, &["Workbook"]).unwrap();
    // The records fill the stream exactly, none longer than the limit.
    let mut at = 0;
    while at < stream.len() {
        let len = u16_at(&stream, at + 2) as usize;
        assert!(len <= 8224, "a record of {len} bytes at {at}");
        at += 4 + len;
    }
    assert_eq!(at, stream.len());
    let recs = records(&stream);
    // BOF and EOF close each other; Begin and End too, within their chart.
    let mut open: Vec<(u16, i32)> = Vec::new();
    let mut top = Vec::new();
    for (k, &(pos, t, d)) in recs.iter().enumerate() {
        match t {
            0x0809 => {
                if open.is_empty() {
                    top.push(pos);
                } else {
                    assert_eq!(u16_at(d, 2), 0x0020, "only charts stand in a sheet");
                    assert_eq!(recs[k - 1].1, 0x005D, "a chart follows its OBJ record");
                }
                open.push((u16_at(d, 2), 0));
            }
            0x000A => {
                let (_, depth) = open.pop().expect("an EOF without a BOF");
                assert_eq!(depth, 0, "Begin without End");
            }
            0x1033 => open.last_mut().unwrap().1 += 1,
            0x1034 => {
                open.last_mut().unwrap().1 -= 1;
                assert!(open.last().unwrap().1 >= 0, "End without Begin");
            }
            0x003C => assert!(k > 0 && recs[k - 1].1 != 0x000A),
            _ => assert!(!open.is_empty(), "record {t:04X} outside a substream"),
        }
    }
    assert!(open.is_empty());
    // Each sheet's entry points at its BOF.
    let bounds: Vec<usize> = recs.iter().filter(|r| r.1 == 0x0085).map(|r| u32_at(r.2, 0) as usize).collect();
    assert_eq!(bounds, top[1..]);
    // The parts of a sheet stand in their order.
    let rank = |t: u16| -> Option<u8> {
        Some(match t {
            0x0200 => 1,
            0x0208 | 0x0203 | 0x00FD | 0x0006 | 0x0201 | 0x0205 => 2,
            0x00EC | 0x005D | 0x01B6 => 3,
            0x001C => 4,
            0x00B0..=0x00B6 | 0x00C5 | 0x00F1 | 0x0100 | 0x0802 | 0x0810 => 5,
            0x023E => 6,
            0x00A0 | 0x0041 => 7,
            0x00E5 => 8,
            0x01B0 | 0x01B1 | 0x0879 | 0x087A => 9,
            0x087B => 10,
            0x01B8 => 11,
            0x01B2 | 0x01BE => 12,
            _ => return None,
        })
    };
    let mut depth = 0;
    let mut last = 0;
    for &(_, t, _) in &recs {
        match t {
            0x0809 => depth += 1,
            0x000A => depth -= 1,
            _ => {}
        }
        if depth == 1 {
            match (t, rank(t)) {
                (0x0809, _) => last = 0,
                (_, Some(r)) => {
                    assert!(r >= last, "record {t:04X} after a part of rank {last}");
                    last = r;
                }
                _ => {}
            }
        }
    }
    // The readers for other uses take the file too.
    super::xls_lite::read(bytes).unwrap();
    #[cfg(not(target_arch = "wasm32"))]
    super::xls::read(bytes).unwrap();
}

// ───────────────────────── charts

fn chart_book() -> Workbook {
    let mut wb = Workbook::new("en");
    fill(
        &mut wb,
        0,
        &[
            &["Month", "Open", "High", "Low", "Close"],
            &["Jan", "10", "14", "8", "12"],
            &["Feb", "12", "16", "9", "11"],
            &["3월", "11", "18", "10", "17"],
            &["Apr", "17", "19.5", "12", "13"],
            &["May", "13", "15", "7", "9"],
        ],
    );
    wb.recalc_all();
    wb
}

fn chart(kind: &str, data: &str, extra: Json) -> Chart {
    Chart {
        id: "c1".into(),
        kind: kind.into(),
        title: format!("제목 {kind}"),
        data: data.into(),
        headers: true,
        x: 420.0,
        y: 30.0,
        w: 400.0,
        h: 250.0,
        legend: "bottom".into(),
        extra: extra.as_object().cloned().unwrap_or_default(),
        ..Default::default()
    }
}

fn chart_back(c: Chart) -> Chart {
    let mut wb = chart_book();
    wb.doc.sheet_mut(0).charts = vec![c];
    let l = plain(&wb);
    assert!(l.doc.sheets[0].images.is_empty(), "no picture stands in for the chart");
    assert_eq!(l.doc.sheets[0].charts.len(), 1);
    crate::chartx::settled(&wb, l.doc.sheets[0].charts[0].clone())
}

#[test]
fn every_classic_chart_kind_is_a_chart() {
    for kind in [
        "column", "columnStacked", "columnPercent", "bar", "barStacked", "barPercent", "line", "lineMarkers", "lineStacked", "linePercent", "area", "areaStacked", "areaPercent",
        "pie", "pieExploded", "doughnut", "scatter", "radar", "radarFilled", "stockOHLC", "stockHLC", "heatmap", "bubble", "surface", "surfaceWire", "contour", "contourWire",
    ] {
        let data = if kind == "stockHLC" { "A1:D6" } else { "A1:E6" };
        let want = chart(kind, data, json!({}));
        let got = chart_back(want.clone());
        assert_eq!(got.kind, kind);
        assert_eq!((&got.title, &got.data, got.headers, got.series_in_rows), (&want.title, &want.data, true, false), "{kind}");
        assert_eq!((got.legend.as_str(), &got.colors, &got.extra), ("bottom", &None, &want.extra), "{kind}");
        for (a, b) in [(got.x, want.x), (got.y, want.y), (got.w, want.w), (got.h, want.h)] {
            assert!((a - b).abs() <= 2.0, "{kind}: {a} {b}");
        }
    }
}

#[test]
fn chart_options_come_back_from_the_records() {
    let extra = json!({
        "seriesOptions": [
            { "type": "column", "trendline": { "type": "polynomial", "order": 3, "showEquation": true, "showR2": true, "forward": 1.5 } },
            { "type": "line", "secondary": true, "smooth": true, "errorBars": { "type": "percent", "value": 10.0 } },
            { "type": "area", "errorBars": { "type": "custom", "plus": "B2:B6", "minus": "1, 2, 3, 4, 5" } },
            { "type": "line", "secondary": true, "marker": true, "errorBars": { "type": "fixed", "value": 2.5, "direction": "minus" } }
        ],
        "dataLabels": { "value": true, "category": true, "position": "center", "numFmt": "0.0" },
        "axes": {
            "value": { "min": 0.0, "max": 30.0, "major": 5.0, "title": "Value", "numFmt": "0.0" },
            "category": { "title": "분류", "reverse": true, "gridlines": true },
            "secondary": { "max": 100.0, "title": "Right", "log": true }
        },
        "fill": "#fafafa",
        "plotFill": "#eeeeee"
    });
    let mut c = chart("combo", "A1:E6", extra.clone());
    c.colors = Some(vec!["#112233".into(), "#ff0000".into(), "#a5a5a5".into(), "#00ff00".into()]);
    c.legend = "left".into();
    let got = chart_back(c.clone());
    assert_eq!(got.kind, "combo");
    assert_eq!(Json::Object(got.extra), extra);
    assert_eq!((got.colors, got.legend), (c.colors, c.legend));

    // Label parts on their own, the kinds of trendlines, legends, pies with their own colours.
    for l in [json!({ "percent": true }), json!({ "category": true, "percent": true }), json!({ "series": true, "value": true, "position": "outside" }), json!({ "value": true, "position": "inside" })] {
        assert_eq!(chart_back(chart("pie", "A1:B6", json!({ "dataLabels": l }))).extra["dataLabels"], l);
    }
    for t in [json!({ "type": "linear", "name": "Trend" }), json!({ "type": "exponential" }), json!({ "type": "logarithmic", "backward": 0.5 }), json!({ "type": "power" }), json!({ "type": "movingAverage", "period": 3 })] {
        let o = json!([{ "trendline": t }, {}, {}, {}]);
        assert_eq!(chart_back(chart("scatter", "A1:E6", json!({ "seriesOptions": o }))).extra["seriesOptions"], o);
    }
    for e in [json!({ "type": "stdDev", "value": 1.0 }), json!({ "type": "stdErr", "direction": "plus" })] {
        let o = json!([{}, { "errorBars": e }, {}, {}]);
        assert_eq!(chart_back(chart("column", "A1:E6", json!({ "seriesOptions": o }))).extra["seriesOptions"], o);
    }
    for side in ["none", "top", "right", "left", "bottom"] {
        let mut c = chart("doughnut", "A1:B6", json!({}));
        c.legend = side.into();
        c.title.clear();
        c.colors = Some(["#010203", "#ed7d31", "#a5a5a5", "#ffc000", "#0a0b0c"].map(String::from).to_vec());
        let got = chart_back(c.clone());
        assert_eq!((got.legend.as_str(), got.title.as_str(), got.colors), (side, "", c.colors));
    }
    // Series in rows, no headers.
    let mut c = chart("line", "B2:E4", json!({}));
    (c.headers, c.series_in_rows) = (false, true);
    let got = chart_back(c);
    assert_eq!((got.data.as_str(), got.headers, got.series_in_rows), ("B2:E4", false, true));
}

#[test]
fn newer_chart_kinds_are_pictures_and_come_back() {
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let mut wb = chart_book();
    wb.doc.sheet_mut(0).charts = vec![chart("column", "A1:E6", json!({})), chart("waterfall", "A1:B6", json!({ "totals": [4] }))];
    wb.doc.sheet_mut(0).charts[1].id = "c2".into();
    let bytes = xls_write::write_with(&wb, &[(0, "c1".into(), png.into()), (0, "c2".into(), png.into())]).unwrap();
    check_structure(&bytes);
    let l = xls_read::read_plain(&bytes).unwrap();
    assert_eq!((l.doc.sheets[0].charts.len(), l.doc.sheets[0].images.len()), (1, 1), "only the newer kind is a picture");
    let l = xls_read::read(&bytes).unwrap();
    assert!(l.doc.sheets[0].images.is_empty());
    assert_eq!(l.doc.sheets[0].charts, wb.doc.sheets[0].charts);
    // Without a picture from the page: the nearest kind the format has.
    let l = plain(&wb);
    assert_eq!(l.doc.sheets[0].charts[1].kind, "column");
}

#[test]
fn a_chart_between_pictures_and_notes_keeps_its_place() {
    let mut wb = chart_book();
    let s = wb.doc.sheet_mut(0);
    s.charts = vec![chart("pie", "A1:B6", json!({})), chart("line", "A1:C6", json!({}))];
    s.charts[1].y = 400.0;
    s.cell_mut(2, 2).note = Some(crate::model::Note { author: "Kim".into(), text: "note".into() });
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    s.images.push(serde_json::from_value(json!({ "id": "i1", "x": 10, "y": 300, "w": 50, "h": 40, "src": png })).unwrap());
    s.merges.push(crate::addr::Rect::new(20, 0, 21, 3));
    let l = plain(&wb);
    let s = &l.doc.sheets[0];
    assert_eq!((s.images.len(), s.charts.len()), (1, 2));
    assert_eq!((s.charts[0].kind.as_str(), s.charts[1].kind.as_str()), ("pie", "line"));
    assert!((s.charts[1].y - 400.0).abs() <= 2.0);
    assert_eq!(s.cells[&(2, 2)].note.as_ref().unwrap().text, "note");
    assert_eq!(s.merges.len(), 1);
    // The small reader goes past the charts to what follows them.
    let bytes = xls_write::write(&wb).unwrap();
    assert_eq!(super::xls_lite::read(&bytes).unwrap().doc.sheets[0].merges.len(), 1);
}

// ───────────────────────── pivot tables

fn sales() -> Workbook {
    let mut wb = Workbook::new("en");
    fill(
        &mut wb,
        0,
        &[
            &["Region", "Product", "Year", "Sales", "Date", "Paid"],
            &["East", "Apple", "2025", "10", "2025-01-05", "TRUE"],
            &["West", "배", "2025", "20.5", "2025-02-10", "FALSE"],
            &["East", "배", "2026", "30", "2025-01-05", "TRUE"],
            &["West", "Apple", "2026", "40", "2026-03-15", ""],
            &["North", "Apple", "2026", "70000", "2026-03-16", "TRUE"],
        ],
    );
    run(&mut wb, json!([{ "op": "addSheet", "at": 1 }]));
    wb
}

fn pivot_back(p: Json) {
    let mut wb = sales();
    run(&mut wb, json!([{ "op": "pivot", "sheet": 1, "id": "", "pivot": p }]));
    let want = &wb.doc.sheets[1].pivots[0];
    let l = plain(&wb);
    assert_eq!(l.doc.sheets[1].pivots.len(), 1, "{p}");
    let got = &l.doc.sheets[1].pivots[0];
    let source = |p: &crate::model::Pivot, d: &crate::model::Doc| crate::pivot::resolve(d, 1, &p.source);
    assert_eq!(source(got, &l.doc), source(want, &wb.doc));
    assert_eq!((got.r, got.c, got.range), (want.r, want.c, want.range), "{p}");
    assert_eq!((&got.rows, &got.cols, &got.filters), (&want.rows, &want.cols, &want.filters));
    assert_eq!((got.row_totals, got.col_totals, &got.name), (want.row_totals, want.col_totals, &want.name));
    if !want.rows.is_empty() {
        assert_eq!(got.subtotals, want.subtotals);
    }
    for (a, b) in got.values.iter().zip(&want.values) {
        assert_eq!((&a.field, &a.func), (&b.field, &b.func));
    }
    // Drawn again from what was read, the table is the same.
    let mut back = l.into_workbook("en");
    let before: Vec<String> = (0..30).flat_map(|r| (0..12).map(move |c| (r, c))).map(|(r, c)| wb.display(1, r, c)).collect();
    let id = back.doc.sheets[1].pivots[0].id.clone();
    run(&mut back, json!([{ "op": "refreshPivot", "sheet": 1, "id": id }]));
    let after: Vec<String> = (0..30).flat_map(|r| (0..12).map(move |c| (r, c))).map(|(r, c)| back.display(1, r, c)).collect();
    assert_eq!(before, after, "{p}");
}

#[test]
fn pivot_tables_come_back_from_the_records() {
    let v = |f: &str, func: &str, name: &str| json!({ "field": f, "func": func, "name": name });
    let source = "Sheet1!A1:F6";
    for p in [
        json!({ "name": "Report", "source": source, "r": 0, "c": 0, "rows": ["Region"], "cols": [], "values": [v("Sales", "sum", "Sum of Sales")], "filters": [] }),
        json!({ "name": "보고서", "source": source, "r": 2, "c": 1, "rows": ["Region", "Product"], "cols": ["Year"], "values": [v("Sales", "sum", "Total")], "filters": [] }),
        json!({ "name": "P3", "source": source, "r": 0, "c": 0, "rows": ["Region", "Product"], "cols": ["Year"], "values": [v("Sales", "sum", "합계"), v("Sales", "count", "Count")], "filters": [], "subtotals": false, "rowTotals": false }),
        json!({ "name": "P4", "source": source, "r": 0, "c": 0, "rows": ["Product"], "cols": [], "values": [v("Sales", "average", "Avg"), v("Sales", "max", "Max"), v("Sales", "min", "Min")], "filters": [{ "field": "Region", "items": ["East"] }, { "field": "Year", "items": null }] }),
        json!({ "name": "P5", "source": source, "r": 1, "c": 0, "rows": ["Region"], "cols": ["Product"], "values": [v("Sales", "sum", "S")], "filters": [{ "field": "Paid", "items": ["FALSE", "TRUE"] }, { "field": "Region", "items": ["East", "West"] }], "colTotals": false }),
        json!({ "name": "P6", "source": source, "r": 0, "c": 0, "rows": ["Date", "Paid"], "cols": [], "values": [v("Sales", "product", "Prod")], "filters": [] }),
        json!({ "name": "P7", "source": source, "r": 0, "c": 0, "rows": [], "cols": ["Region"], "values": [v("Sales", "sum", "S")], "filters": [] }),
        json!({ "name": "P8", "source": source, "r": 0, "c": 0, "rows": ["Region"], "cols": ["Year", "Product"], "values": [v("Sales", "sum", "S"), v("Product", "count", "N")], "filters": [] }),
    ] {
        pivot_back(p);
    }
}

/// A table over cells that are not there, or with a broken name, stays the cells it shows.
#[test]
fn pivot_tables_that_cannot_be_worked_out_stay_cells() {
    let mut wb = sales();
    run(&mut wb, json!([{ "op": "pivot", "sheet": 0, "id": "p1", "pivot": { "id": "p1", "source": "Sheet1!A1:D5", "r": 0, "c": 6, "rows": ["Region"], "values": [{ "field": "Sales", "func": "sum" }] } }]));
    let mut bytes = xls_write::write(&wb).unwrap();
    let pivots = |bytes: &[u8]| xls_read::read_plain(bytes).unwrap().doc.sheets[0].pivots.len();
    assert_eq!(pivots(&bytes), 1);
    // The column is called differently in the cache than on the sheet.
    let name = b"\x06\x00\x00Region";
    let stream = cfb_stream(&bytes, &["0001"]).unwrap();
    let at = stream.windows(name.len()).position(|w| w == name).unwrap();
    let record = &stream[at - 18..at + name.len()];
    let i = bytes.windows(record.len()).position(|w| w == record).expect("the record");
    bytes[i + 18 + 3] = b'L';
    assert_eq!(pivots(&bytes), 0);
}

#[test]
fn a_pivot_cache_holds_every_record() {
    let mut wb = Workbook::new("en");
    fill(&mut wb, 0, &[&["Key", "Amount"]]);
    for i in 0..700u32 {
        wb.set_input(0, i + 1, 0, &format!("item {i:04}")).unwrap();
        wb.set_input(0, i + 1, 1, &format!("{}", i as f64 * 0.25)).unwrap();
    }
    run(&mut wb, json!([{ "op": "addSheet", "at": 1 }, { "op": "pivot", "sheet": 1, "id": "", "pivot": { "name": "Big", "source": "Sheet1!A1:B701", "r": 0, "c": 0, "rows": ["Key"], "cols": [], "values": [{ "field": "Amount", "func": "sum", "name": "S" }], "filters": [] } }]));
    let bytes = xls_write::write(&wb).unwrap();
    check_structure(&bytes);
    let cache = cfb_stream(&bytes, &["0001"]).unwrap();
    let recs = records(&cache);
    assert_eq!((recs[0].1, recs.last().unwrap().1), (0x00C6, 0x000A));
    assert_eq!(u32_at(recs[0].2, 0), 700);
    let rows: Vec<&[u8]> = recs.iter().filter(|r| r.1 == 0x00C8).map(|r| r.2).collect();
    assert_eq!(rows.len(), 700);
    assert_eq!(u16_at(rows[699], 0), 699, "16-bit item numbers");
    // The line list goes on in CONTINUE records.
    let stream = cfb_stream(&bytes, &["Workbook"]).unwrap();
    let l = xls_read::read_plain(&bytes).unwrap();
    assert_eq!(l.doc.sheets[1].pivots[0].rows, ["Key"]);
    assert!(records(&stream).iter().filter(|r| r.1 == 0x00B2).count() >= 700);
}

// ───────────────────────── conditional formats

fn rules_book() -> (Workbook, Vec<Rule>) {
    let mut wb = chart_book();
    let range = json!({ "r1": 1, "c1": 1, "r2": 5, "c2": 4 });
    let style = json!({ "color": "#ff0000", "fill": "#ffff00", "bold": true });
    let rules: Vec<Rule> = [
        json!({ "type": "colorScale", "colors": ["#f8696b", "#63be7b"] }),
        json!({ "type": "textContains", "values": ["a"], "style": style }),
        json!({ "type": "colorScale", "colors": ["#f8696b", "#ffeb84", "#63be7b"] }),
        json!({ "type": "dataBar", "colors": ["#638ec6"], "stopIfTrue": true }),
        json!({ "type": "textContains", "op": "notContains", "values": ["a\"b"], "style": style }),
        json!({ "type": "textContains", "op": "beginsWith", "values": ["J"], "style": style, "stopIfTrue": true }),
        json!({ "type": "textContains", "op": "endsWith", "values": ["n"], "style": style }),
        json!({ "type": "iconSet" }),
        json!({ "type": "iconSet", "iconSet": "5Arrows", "icons": 5 }),
        json!({ "type": "blank", "style": style }),
        json!({ "type": "notBlank", "style": style }),
        json!({ "type": "duplicate", "style": style }),
        json!({ "type": "unique", "style": style }),
        json!({ "type": "top", "rank": 3.0, "style": style }),
        json!({ "type": "bottom", "rank": 20.0, "percent": true, "style": style }),
        json!({ "type": "aboveAverage", "style": style }),
        json!({ "type": "belowAverage", "style": style }),
        json!({ "type": "expression", "values": ["=B2>10"], "style": style }),
        json!({ "type": "cellIs", "op": "between", "values": ["1", "5"], "style": style }),
    ]
    .into_iter()
    .map(|mut r| {
        r["range"] = range.clone();
        serde_json::from_value(r).unwrap()
    })
    .collect();
    wb.doc.sheet_mut(0).conditional = rules.clone();
    (wb, rules)
}

#[test]
fn every_rule_comes_back_from_the_records() {
    let (wb, rules) = rules_book();
    let l = plain(&wb);
    let got = &l.doc.sheets[0].conditional;
    assert_eq!(got.len(), rules.len());
    for (g, w) in got.iter().zip(&rules) {
        let mut g = g.clone();
        // The old record says of every look whether it is on.
        if let Some(s) = &mut g.style {
            for v in [&mut s.italic, &mut s.strike, &mut s.underline] {
                *v = v.filter(|x| *x);
            }
        }
        assert_eq!(&g, w);
    }
}

// ───────────────────────── the parts kept beside the workbook stream

/// Every difference between two workbooks that the page could show.
fn lost(a: &Workbook, b: &Workbook) -> Vec<String> {
    let (a, b): (Json, Json) = (serde_json::from_slice(&crate::json::save(a)).unwrap(), serde_json::from_slice(&crate::json::save(b)).unwrap());
    let mut out = Vec::new();
    for k in ["names", "active", "props", "protection"] {
        if a.get(k) != b.get(k) {
            out.push(format!("{k}: {:?} → {:?}", a.get(k), b.get(k)));
        }
    }
    let look = |book: &Json, c: &Json| book["styles"][c["s"].as_u64().unwrap_or(0) as usize].clone();
    for (si, (x, y)) in a["sheets"].as_array().unwrap().iter().zip(b["sheets"].as_array().unwrap()).enumerate() {
        for (k, v) in x.as_object().unwrap() {
            if k != "cells" && y.get(k) != Some(v) {
                out.push(format!("sheet {si} {k}: {v} → {}", y.get(k).unwrap_or(&Json::Null)));
            }
        }
        let (cx, cy) = (x["cells"].as_array().unwrap(), y["cells"].as_array().unwrap());
        let key = |c: &Json| (c["r"].as_u64(), c["c"].as_u64());
        let there: std::collections::HashMap<_, &Json> = cy.iter().map(|d| (key(d), d)).collect();
        for c in cx {
            let Some(d) = there.get(&key(c)) else {
                out.push(format!("sheet {si}: no cell {c}"));
                continue;
            };
            let (mut c2, mut d2) = (c.clone(), (*d).clone());
            c2["s"] = look(&a, c);
            d2["s"] = look(&b, d);
            // Which rule applies now is worked out on opening; the rules themselves are compared with the sheet.
            for x in [&mut c2, &mut d2] {
                x.as_object_mut().unwrap().remove("cf");
            }
            if c2 != d2 {
                out.push(format!("sheet {si}: {c2} → {d2}"));
            }
        }
        if cx.len() != cy.len() {
            out.push(format!("sheet {si}: {} cells → {}", cx.len(), cy.len()));
        }
    }
    out
}

/// A workbook that uses what the format has no records for.
fn rich() -> Workbook {
    let mut wb = super::keeps_tests::rich();
    fill_more(&mut wb);
    wb
}

fn fill_more(wb: &mut Workbook) {
    for (r, c, t) in [
        (10u32, 6u32, "=SEQUENCE(3)"),
        (10, 8, "=LET(x,2,x*3)"),
        (11, 8, "=XLOOKUP(\"East\",A2:A5,D2:D5)"),
        (12, 8, "=TEXTJOIN(\"-\",TRUE,A2:A5)"),
        (70_000, 3, "far below"),
        (3, 300, "far right"),
        (71_000, 300, "=1+1"),
    ] {
        wb.set_input(0, r, c, t).unwrap();
    }
    // More colours than the palette has.
    for i in 0..90u32 {
        let s = wb.styles.add(crate::model::Style { fill: Some(format!("#{:02x}40{:02x}", 255 - i * 2, i * 2 + 1)), ..Default::default() });
        wb.set_input(0, 40 + i, 9, &i.to_string()).unwrap();
        wb.doc.sheet_mut(0).cell_mut(40 + i, 9).style = s;
    }
    let s = wb.doc.sheet_mut(0);
    s.sparklines = vec![serde_json::from_value(json!({ "type": "column", "items": [{ "r": 6, "c": 0, "data": "Sheet1!D2:D5" }] })).unwrap()];
    s.ignored_errors = vec![serde_json::from_value(json!({ "r": 1, "c": 1, "kind": "numberText" })).unwrap()];
    s.show_formulas = true;
    s.scenarios = vec![serde_json::from_value(json!({ "name": "Best", "cells": [{ "r": 1, "c": 3 }], "values": ["99"] })).unwrap()];
    s.charts = vec![chart("sunburst", "A1:D5", json!({})), chart("column", "A1:D5", json!({ "dataLabels": true, "seriesOptions": [{ "color": "#010101" }] }))];
    s.charts[0].id = "c7".into();
    crate::shapes::tests::add_all(wb);
    let s = wb.doc.sheet_mut(0);
    s.conditional = vec![serde_json::from_value(json!({ "range": { "r1": 1, "c1": 3, "r2": 4, "c2": 3 }, "type": "dataBar", "colors": ["#638ec6"], "unknown": 5 })).unwrap()];
    wb.doc.props = crate::model::Props { title: "제목".into(), author: "Kim".into() };
    wb.recalc_all();
}

#[test]
fn nothing_is_lost() {
    let wb = rich();
    let back = whole(&wb);
    let l = lost(&wb, &back);
    assert!(l.is_empty(), "{}", l.join("\n"));
    assert!(lost(&wb, &plain(&wb).into_workbook("en")).len() > 50, "the records alone cannot say it all");
    // Saved again, still nothing.
    let again = whole(&back);
    let l = lost(&wb, &again);
    assert!(l.is_empty(), "{}", l.join("\n"));
}

#[test]
fn a_workbook_the_format_can_say_gets_no_stream_of_ours() {
    let mut wb = Workbook::new("en");
    fill(&mut wb, 0, &[&["Name", "Qty"], &["East", "5"], &["서쪽", "=B2*2"], &["", "TRUE"]]);
    let s = wb.styles.add(serde_json::from_value(json!({ "bold": true, "fill": "#ffcc00", "numFmt": "0.00" })).unwrap());
    wb.doc.sheet_mut(0).cell_mut(1, 1).style = s;
    wb.recalc_all();
    let bytes = xls_write::write(&wb).unwrap();
    assert!(cfb_stream(&bytes, &[super::xls_extras::STREAM]).is_err(), "nothing to keep beside the records");
    assert!(cfb_stream(&xls_write::write(&rich()).unwrap(), &[super::xls_extras::STREAM]).is_ok());
}

#[test]
fn a_file_changed_elsewhere_is_read_as_it_is() {
    let wb = rich();
    let bytes = xls_write::write(&wb).unwrap();
    let stream = cfb_stream(&bytes, &["Workbook"]).unwrap();
    let own = cfb_stream(&bytes, &[super::xls_extras::STREAM]).unwrap();
    let cache = cfb_stream(&bytes, &["0001"]).unwrap();
    let others: Vec<(String, Vec<u8>)> = (2..9).filter_map(|i| cfb_stream(&bytes, &[&format!("{i:04X}")]).ok().map(|s| (format!("{i:04X}"), s))).collect();
    let file = |workbook: &[u8], cache: &[u8], own: &[u8]| {
        let mut streams = vec![
            super::xls_cfb::Stream::root("Workbook", workbook),
            super::xls_cfb::Stream { storage: Some("_SX_DB_CUR"), name: "0001".into(), data: cache },
            super::xls_cfb::Stream::root(super::xls_extras::STREAM, own),
        ];
        streams.extend(others.iter().map(|(n, d)| super::xls_cfb::Stream { storage: Some("_SX_DB_CUR"), name: n.clone(), data: d }));
        super::xls_cfb::write(&streams)
    };
    let read = |b: &[u8]| xls_read::read(b).unwrap().doc.sheets[0].clone();
    // The same streams in a new file (another program copied it): everything is there.
    assert_eq!(read(&file(&stream, &cache, &own)).sparklines.len(), 1);
    // A program that edits writes another workbook stream but may keep the streams it does not know.
    let mut edited = stream.clone();
    let recs = records(&stream);
    let at = recs.iter().find(|r| r.1 == 0x027E || r.1 == 0x0203).expect("a number").0;
    let last = at + 4 + u16_at(&stream, at + 2) as usize - 1;
    edited[last] ^= 0x10;
    let s = read(&file(&edited, &cache, &own));
    assert!(s.sparklines.is_empty() && s.tables.is_empty(), "stale parts stay out");
    let mut other = cache.clone();
    let n = other.len();
    other[n - 8] ^= 1;
    assert!(read(&file(&stream, &other, &own)).sparklines.is_empty());
    // Damaged parts do no harm.
    let mut broken = own.clone();
    let n = broken.len();
    broken[n / 2] ^= 0xFF;
    assert_eq!(read(&file(&stream, &cache, &broken)).value(1, 3), &Value::Num(10.0));
    assert!(read(&file(&stream, &cache, &own[..20])).sparklines.is_empty());
}

#[test]
fn writes_samples_for_other_readers() {
    // With XLS_OUT set, the files an independent reader is tried on.
    let Ok(dir) = std::env::var("XLS_OUT") else { return };
    let mut wb = chart_book();
    let mut list = Vec::new();
    for (i, kind) in ["column", "barPercent", "lineMarkers", "areaStacked", "pie", "doughnut", "scatter", "radar", "bubble", "stockOHLC", "heatmap", "combo"].iter().enumerate() {
        let mut c = chart(kind, "A1:E6", json!({ "dataLabels": { "value": true, "series": true } }));
        c.id = format!("c{i}");
        (c.x, c.y) = (420.0 + (i % 3) as f64 * 420.0, 20.0 + (i / 3) as f64 * 270.0);
        list.push(c);
    }
    wb.doc.sheet_mut(0).charts = list;
    std::fs::write(format!("{dir}/charts.xls"), xls_write::write(&wb).unwrap()).unwrap();
    std::fs::write(format!("{dir}/rules.xls"), xls_write::write(&rules_book().0).unwrap()).unwrap();
    std::fs::write(format!("{dir}/rich.xls"), xls_write::write(&rich()).unwrap()).unwrap();
    let mut wb = sales();
    run(
        &mut wb,
        json!([{ "op": "pivot", "sheet": 1, "id": "", "pivot": { "name": "보고서", "source": "Sheet1!A1:F6", "r": 0, "c": 0, "rows": ["Region", "Product"], "cols": ["Year"], "values": [{ "field": "Sales", "func": "sum", "name": "합계" }, { "field": "Sales", "func": "count", "name": "Count" }], "filters": [{ "field": "Paid", "items": ["TRUE"] }] } }]),
    );
    std::fs::write(format!("{dir}/pivot.xls"), xls_write::write(&wb).unwrap()).unwrap();
}

#[test]
fn reads_files_of_other_programs() {
    // With XLS_IN set: every .xls file of that folder is read (no panic), saved and read again.
    let Ok(dir) = std::env::var("XLS_IN") else { return };
    let mut files: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("xls"))).collect();
    files.sort();
    for f in files {
        let name = f.file_name().unwrap().to_string_lossy().to_string();
        let bytes = std::fs::read(&f).unwrap();
        let start = std::time::Instant::now();
        let l = match xls_read::read(&bytes) {
            Ok(l) => l,
            Err(e) => {
                println!("{name}: {e}");
                continue;
            }
        };
        for (si, s) in l.doc.sheets.iter().enumerate() {
            for c in &s.charts {
                println!("{name}: sheet {si} chart {}", serde_json::to_string(c).unwrap());
            }
            for p in &s.pivots {
                println!("{name}: sheet {si} pivot {}", serde_json::to_string(p).unwrap());
            }
            for o in &s.shapes {
                println!("{name}: sheet {si} shape {}", serde_json::to_string(o).unwrap());
            }
            for o in &s.images {
                println!("{name}: sheet {si} image {} {} {} {} {} {:?}", o.id, o.x, o.y, o.w, o.h, o.extra);
            }
            for o in &s.misc.controls {
                println!("{name}: sheet {si} control {}", serde_json::to_string(o).unwrap());
            }
            for o in &s.misc.cameras {
                println!("{name}: sheet {si} camera {}", serde_json::to_string(o).unwrap());
            }
            for r in &s.conditional {
                println!("{name}: sheet {si} rule {}", serde_json::to_string(r).unwrap());
            }
        }
        let wb = l.into_workbook("en");
        let again = xls_write::write(&wb).unwrap();
        check_structure(&again);
        // The records alone have as many objects as before (linked pictures need the page's picture of them).
        for (si, (a, b)) in wb.doc.sheets.iter().zip(&xls_read::read_plain(&again).unwrap().doc.sheets).enumerate() {
            let n = |s: &crate::model::Sheet| (s.shapes.len(), s.images.len(), s.misc.controls.len());
            if n(a) != n(b) {
                println!("{name}: OBJECTS of sheet {si}: {:?} → {:?}", n(a), n(b));
            }
        }
        let back = xls_read::read(&again).unwrap().into_workbook("en");
        let l = lost(&wb, &back);
        if !l.is_empty() {
            println!("{name}: LOST {}", l[..l.len().min(4)].join(" / "));
        }
        println!("{name}: TIME {} ms, {} cells", start.elapsed().as_millis(), wb.doc.sheets.iter().map(|s| s.cells.len()).sum::<usize>());
    }
}

/// A drawing of QuickDraw: a box, with the empty bytes of a file before it.
fn pict() -> Vec<u8> {
    let words = |v: &[u16]| v.iter().flat_map(|n| n.to_be_bytes()).collect::<Vec<u8>>();
    [vec![0; 512], words(&[0, 0, 0, 40, 60]), vec![0x11, 1, 0x31], words(&[5, 5, 20, 30]), vec![0xFF]].concat()
}

/// The macros of controls, shapes, pictures and charts are in the records, and recorded drawings stay what they are.
#[test]
fn objects_run_their_macros() {
    let mut wb = Workbook::new("en");
    fill(&mut wb, 0, &[&["K", "V"], &["a", "1"], &["b", "2"]]);
    let picture = slidecore::util::picture_url(&pict(), "a.pct");
    assert!(picture.starts_with("data:image/svg+xml"), "{picture}");
    run(
        &mut wb,
        json!([
            { "op": "name", "name": "Rate", "ref": "Sheet1!$B$2" },
            { "op": "control", "sheet": 0, "id": "k1", "control": { "id": "k1", "kind": "button", "caption": "Go", "x": 10, "y": 100, "w": 80, "h": 24, "macro": "Module1.Run" } },
            { "op": "control", "sheet": 0, "id": "k2", "control": { "id": "k2", "kind": "dropdown", "x": 10, "y": 140, "w": 80, "h": 24, "link": "$B$3", "range": "$A$2:$A$3", "macro": "Pick" } },
            { "op": "control", "sheet": 0, "id": "k3", "control": { "id": "k3", "kind": "option", "caption": "One", "x": 10, "y": 170, "w": 80, "h": 24, "link": "$B$3", "macro": "Module1.Run" } },
            { "op": "filter", "sheet": 0, "range": "A1:B3" },
        ]),
    );
    let sheet = wb.doc.sheet_mut(0);
    sheet.images.push(serde_json::from_value(json!({ "id": "i1", "x": 200, "y": 10, "w": 60, "h": 40, "src": picture, "link": "#macro=Draw" })).unwrap());
    let mut shape = crate::shapes::Shape { el: slidecore::model::El::new("shape", 200.0, 60.0, 60.0, 30.0), ..Default::default() };
    (shape.el.shape, shape.el.link) = (Some("rect".into()), Some("#macro=Pick".into()));
    sheet.shapes.push(shape);
    sheet.charts.push(serde_json::from_value(json!({ "id": "c1", "type": "column", "data": "A1:B3", "x": 10, "y": 220, "w": 300, "h": 200, "macro": "Chart1_Click" })).unwrap());
    let back = plain(&wb);
    let s = &back.doc.sheets[0];
    let macros: Vec<_> = s.misc.controls.iter().map(|c| c.macro_name.as_deref().unwrap_or("")).collect();
    assert_eq!(macros, ["Module1.Run", "Pick", "Module1.Run"]);
    assert_eq!((s.misc.controls[1].link.as_deref(), s.misc.controls[1].range.as_deref()), (Some("$B$3"), Some("$A$2:$A$3")));
    assert_eq!(s.shapes[0].el.link.as_deref(), Some("#macro=Pick"));
    assert_eq!(s.images[0].extra["link"], "#macro=Draw");
    assert_eq!(s.charts[0].extra["macro"], "Chart1_Click");
    // The macros are no names of the workbook.
    assert_eq!(back.doc.names.iter().map(|n| n.name.as_str()).collect::<Vec<_>>(), ["Rate"]);
    // The drawing itself, not a picture of it (without the bytes a file begins with).
    let (kind, file) = slidecore::util::picture_file(&s.images[0].src).unwrap();
    assert_eq!((kind.as_str(), &file[..]), ("image/x-pict", &pict()[512..]));
}
