//! Charts that draw the cells of other sheets, cells side by side with nothing, and values of their own: in each file
//! format, read as a file of another program is (without this program's own copy of the chart).

use crate::model::Chart;
use crate::ops;
use crate::util::{ZipIn, ZipOut};
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};

fn book() -> Workbook {
    let mut wb = Workbook::new("en");
    let rows: [[&str; 4]; 4] = [["Name", "Q1", "Q2", "Q3"], ["A", "10", "20", "5"], ["B", "30", "5", "8"], ["C", "12", "9", "7"]];
    for (r, row) in rows.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            wb.set_input(0, r as u32, c as u32, v).unwrap();
        }
    }
    ops::apply(&mut wb, &[json!({ "op": "addSheet", "name": "My view" }), json!({ "op": "addSheet", "name": "Data" })]).unwrap();
    for (r, v) in ["Other", "3", "6", "9"].iter().enumerate() {
        wb.set_input(2, r as u32, 5, v).unwrap();
    }
    wb.recalc_all();
    wb
}

fn chart(id: &str, data: &str, extra: Json) -> Chart {
    Chart { id: id.into(), kind: "column".into(), data: data.into(), headers: true, x: 20.0, y: 20.0, w: 400.0, h: 250.0, legend: "right".into(), extra: extra.as_object().cloned().unwrap_or_default(), ..Default::default() }
}

/// Names, categories and values as they are drawn.
fn drawn(wb: &Workbook, si: usize, ci: usize) -> Json {
    let s = &wb.doc.sheets[si];
    json!(crate::chartx::series_values(&wb.doc.sheets, s, &s.charts[ci], &wb.styles))
}

/// The package without this program's own copies of the charts.
fn foreign(bytes: &[u8]) -> Vec<u8> {
    let mut zip = ZipIn::open(bytes).unwrap();
    let mut out = ZipOut::new();
    for n in zip.names() {
        let b = zip.bytes(&n).unwrap();
        let b = match String::from_utf8(b) {
            Ok(mut t) if n.ends_with(".xml") => {
                for (from, to) in [("<c:extLst>", "</c:extLst>"), (" omni:chart=\"", "\"")] {
                    while let Some(a) = t.find(from) {
                        let end = a + from.len() + t[a + from.len()..].find(to).unwrap() + to.len();
                        t.replace_range(a..end, "");
                    }
                }
                t.into_bytes()
            }
            Ok(t) => t.into_bytes(),
            Err(e) => e.into_bytes(),
        };
        out.add(&n, &b, n == "mimetype").unwrap();
    }
    out.finish().unwrap()
}

fn back(wb: &Workbook, format: &str) -> Workbook {
    match format {
        "xlsx" => super::xlsx::read(&foreign(&super::xlsx::write(wb).unwrap())).unwrap(),
        "ods" => super::ods::read(&foreign(&super::ods::write(wb).unwrap())).unwrap(),
        _ => super::xls_read::read_plain(&super::xls_write::write(wb).unwrap()).unwrap(),
    }
    .into_workbook("en")
}

fn charted() -> Workbook {
    let mut wb = book();
    wb.doc.sheet_mut(1).charts = vec![
        chart("whole", "Sheet1!A1:D4", json!({})),
        chart(
            "mixed",
            "",
            json!({ "seriesRefs": [
                { "nameRef": "Sheet1!D1", "cats": "Sheet1!A2:A4", "values": "Sheet1!D2:D4" },
                { "nameRef": "Data!F1", "cats": "Sheet1!A2:A4", "values": "Data!F2:F4" }
            ] }),
        ),
        chart("own", "", json!({ "seriesRefs": [{ "name": "Own", "catsList": ["x", "y", "z"], "valuesList": [1.0, 2.5, -3.0] }] })),
    ];
    wb
}

#[test]
fn charts_draw_cells_of_other_sheets() {
    let wb = charted();
    assert_eq!(drawn(&wb, 1, 0)[0], json!(["Q1", ["A", "B", "C"], [10.0, 30.0, 12.0]]));
    assert_eq!(drawn(&wb, 1, 1), json!([["Q3", ["A", "B", "C"], [5.0, 8.0, 7.0]], ["Other", ["A", "B", "C"], [3.0, 6.0, 9.0]]]));
    assert_eq!(drawn(&wb, 1, 2), json!([["Own", ["x", "y", "z"], [1.0, 2.5, -3.0]]]));
}

#[test]
fn each_format_keeps_where_the_series_are() {
    let wb = charted();
    for format in ["xlsx", "ods", "xls"] {
        let b = back(&wb, format);
        assert_eq!(b.doc.sheets[1].charts.len(), 3, "{format}");
        for ci in 0..3 {
            assert_eq!(drawn(&b, 1, ci), drawn(&wb, 1, ci), "{format} chart {ci}");
        }
        let c = &b.doc.sheets[1].charts;
        assert_eq!((c[0].data.as_str(), c[0].extra.contains_key("seriesRefs")), ("Sheet1!A1:D4", false), "{format}");
        assert_eq!(c[1].extra["seriesRefs"][1]["values"], json!("Data!F2:F4"), "{format}");
        assert!(c.iter().all(|c| !c.extra.contains_key(crate::chartx::READ_REFS)));
    }
}

#[test]
fn charts_follow_the_other_sheet() {
    let mut wb = charted();
    ops::apply(&mut wb, &[json!({ "op": "set", "sheet": 0, "r": 1, "c": 1, "input": "11" })]).unwrap();
    ops::apply(&mut wb, &[json!({ "op": "insertRows", "sheet": 0, "at": 0, "count": 2 }), json!({ "op": "renameSheet", "sheet": 2, "name": "More data" })]).unwrap();
    let c = &wb.doc.sheets[1].charts;
    assert_eq!(c[0].data, "Sheet1!A3:D6");
    assert_eq!(c[1].extra["seriesRefs"][0]["values"], json!("Sheet1!D4:D6"));
    assert_eq!(c[1].extra["seriesRefs"][1]["values"], json!("'More data'!F2:F4"));
    assert_eq!(drawn(&wb, 1, 0)[0][2][0], json!(11.0));
}

#[test]
fn a_sheet_that_is_one_chart_is_read() {
    // The chart's sheet as another program writes it: a part of its own kind with only a drawing.
    let mut wb = charted();
    wb.doc.sheet_mut(1).charts.truncate(1);
    let bytes = foreign(&super::xlsx::write(&wb).unwrap());
    let mut zip = ZipIn::open(&bytes).unwrap();
    let mut out = ZipOut::new();
    for n in zip.names() {
        let mut t = zip.bytes(&n).unwrap();
        let mut name = n.clone();
        let text = |t: &[u8]| String::from_utf8(t.to_vec()).unwrap();
        match n.as_str() {
            "xl/worksheets/sheet2.xml" => {
                let s = text(&t);
                let a = s.find("<drawing").unwrap();
                let d = &s[a..a + s[a..].find("/>").unwrap() + 2];
                t = format!("<?xml version=\"1.0\"?><chartsheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheetPr/><sheetViews><sheetView workbookViewId=\"0\"/></sheetViews>{d}</chartsheet>").into_bytes();
                name = "xl/chartsheets/sheet1.xml".into();
            }
            "xl/worksheets/_rels/sheet2.xml.rels" => name = "xl/chartsheets/_rels/sheet1.xml.rels".into(),
            "xl/_rels/workbook.xml.rels" => t = text(&t).replace("relationships/worksheet\" Target=\"worksheets/sheet2.xml", "relationships/chartsheet\" Target=\"chartsheets/sheet1.xml").into_bytes(),
            "[Content_Types].xml" => t = text(&t).replace("/xl/worksheets/sheet2.xml", "/xl/chartsheets/sheet1.xml").into_bytes(),
            n if n.starts_with("xl/drawings/drawing") => {
                let s = text(&t);
                let (a, b) = (s.find("<xdr:from>").unwrap(), s.find("</xdr:to>").unwrap() + 9);
                t = format!("{}<xdr:pos x=\"0\" y=\"0\"/><xdr:ext cx=\"0\" cy=\"0\"/>{}", &s[..a], &s[b..]).replace("twoCellAnchor", "absoluteAnchor").into_bytes();
            }
            _ => {}
        }
        out.add(&name, &t, false).unwrap();
    }
    let b = super::xlsx::read(&out.finish().unwrap()).unwrap().into_workbook("en");
    assert_eq!(b.doc.sheets.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["Sheet1", "My view", "Data"]);
    assert_eq!(drawn(&b, 1, 0), drawn(&wb, 1, 0));
    assert!(b.doc.sheets[1].charts[0].w >= 400.0);
}

#[test]
fn chart_sheets_stay_chart_sheets() {
    let mut wb = book();
    let c = json!({ "id": "c1", "type": "surface", "title": "Wave", "data": "Sheet1!A1:D4", "headers": true, "legend": "right", "x": 0, "y": 0, "w": 900, "h": 600, "view3d": { "rotX": 35, "rotY": 50 } });
    ops::apply(&mut wb, &[
        json!({ "op": "addSheet", "at": 1, "name": "Chart1", "chartSheet": true }),
        json!({ "op": "chart", "sheet": 1, "id": "c1", "chart": c }),
        json!({ "op": "sheetColor", "sheet": 1, "color": "#ff0000" }),
        json!({ "op": "pageSetup", "sheet": 1, "setup": { "margins": { "left": 0.5 } } }),
        json!({ "op": "protectSheet", "sheet": 1, "password": "", "allow": {} }),
    ]).unwrap();
    // No cells, no second object.
    for op in [json!({ "op": "set", "sheet": 1, "r": 0, "c": 0, "input": "1" }), json!({ "op": "shapes", "sheet": 1, "shapes": [] }), json!({ "op": "chart", "sheet": 1, "id": "c2", "chart": c })] {
        assert_eq!(ops::apply(&mut wb, &[op]).err().as_deref(), Some("protected:chartSheet"));
    }
    let html = crate::pagesetup::print_html(&wb, &[1], "b", None, &[crate::pagesetup::Over { sheet: 1, w: 900.0, h: 600.0, html: "<svg id=\"it\"/>".into(), ..Default::default() }], &[]);
    assert!(html.matches("<section").count() == 1 && html.contains("sp-chart") && html.contains("id=\"it\"") && html.contains("width:297.00mm"), "{html}");
    let x = super::xlsx::write(&wb).unwrap();
    let mut zip = ZipIn::open(&x).unwrap();
    let part = zip.text("xl/chartsheets/sheet2.xml").expect("a part of its own kind");
    assert!(part.contains("<chartsheet") && part.contains("<drawing") && !part.contains("sheetData"), "{part}");
    assert!(zip.text("xl/worksheets/sheet2.xml").is_none() && zip.text("[Content_Types].xml").unwrap().contains("chartsheet+xml"));
    for (name, foreign_too, bytes) in [("xlsx", true, x), ("xls", false, super::xls_write::write(&wb).unwrap()), ("ods", false, super::ods::write(&wb).unwrap())] {
        let mut read = vec![match name {
            "xlsx" => super::xlsx::read(&bytes),
            "xls" => super::read_xls(&bytes),
            _ => super::ods::read(&bytes),
        }
        .unwrap()];
        if foreign_too {
            read.push(super::xlsx::read(&foreign(&bytes)).unwrap());
        }
        for l in read {
            let b = l.into_workbook("en");
            let s = &b.doc.sheets[1];
            assert_eq!((s.name.as_str(), s.misc.view.chart, s.charts.len(), s.cells.len()), ("Chart1", true, 1, 0), "{name}");
            assert_eq!((s.color.as_deref(), s.page.landscape, s.gridlines), (Some("#ff0000"), true, false), "{name}");
            assert!((s.page.margins.left - 0.5).abs() < 0.01 && s.protection.is_some(), "{name}: {:?} {:?}", s.page.margins, s.protection);
            let ch = &s.charts[0];
            assert_eq!((ch.kind.as_str(), ch.title.as_str(), &ch.extra["view3d"]), ("surface", "Wave", &json!({ "rotX": 35, "rotY": 50 })), "{name}");
            assert_eq!(drawn(&b, 1, 0), drawn(&wb, 1, 0), "{name}");
            assert!(!b.doc.sheets[0].misc.view.chart);
        }
    }
}
