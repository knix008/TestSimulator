use super::*;
use crate::addr::Rect;
use crate::model::{BorderSide, Borders, Chart, DefName, Filter, Image, Note, Rule, Style, Validation};
use crate::util::ZipIn;
use crate::value::Value;
use crate::Workbook;
use serde_json::json;

fn base() -> Workbook {
    let mut wb = Workbook::new("en");
    let cells = [
        ("A1", "Name"),
        ("B1", "Q1"),
        ("C1", "Q2"),
        ("A2", "Apple"),
        ("B2", "10"),
        ("C2", "20"),
        ("A3", "Pear"),
        ("B3", "30"),
        ("C3", "5"),
        ("D2", "=B2+C2"),
        ("D3", "=B3*C3"),
        ("E1", "TRUE"),
        ("E2", "2026-12-18"),
        ("E3", "50%"),
        ("F1", "<tag> & \"quote\""),
    ];
    for (a, v) in cells {
        let (r, c) = crate::addr::parse_cell(a).unwrap();
        wb.set_input(0, r, c, v).unwrap();
    }
    wb.recalc_all();
    wb
}

fn round(wb: &Workbook) -> crate::io::Loaded {
    let bytes = write(wb).expect("write");
    read(&bytes).expect("read")
}

#[test]
fn values_and_formulas() {
    let wb = base();
    let l = round(&wb);
    let s = &l.doc.sheets[0];
    assert_eq!(s.value(0, 0), &Value::Str("Name".into()));
    assert_eq!(s.value(1, 1), &Value::Num(10.0));
    assert_eq!(s.value(1, 3), &Value::Num(30.0));
    assert_eq!(s.get(1, 3).unwrap().input, "=B2+C2");
    assert!(s.get(2, 3).unwrap().formula.is_some());
    assert_eq!(s.value(0, 4), &Value::Bool(true));
    assert_eq!(s.value(0, 5), &Value::Str("<tag> & \"quote\"".into()));
    assert_eq!(s.get(1, 4).unwrap().input, "2026-12-18");
    assert_eq!(s.get(2, 4).unwrap().input, "50%");
    assert_eq!(l.styles.num_fmt(s.get(1, 4).unwrap().style), "yyyy-mm-dd");
}

#[test]
fn styles_round_trip() {
    let mut wb = base();
    let st = Style {
        bold: Some(true),
        italic: Some(true),
        color: Some("#ff0000".into()),
        fill: Some("#ffff00".into()),
        num_fmt: Some("#,##0.00".into()),
        h_align: Some("center".into()),
        v_align: Some("middle".into()),
        wrap: Some(true),
        size: Some(14.0),
        font: Some("Serif".into()),
        rotate: Some(-45.0),
        border: Some(Borders {
            top: Some(BorderSide { style: "thin".into(), color: Some("#0000ff".into()) }),
            bottom: Some(BorderSide { style: "double".into(), color: None }),
            ..Default::default()
        }),
        locked: Some(false),
        ..Default::default()
    };
    let i = wb.styles.add(st.clone());
    wb.doc.sheet_mut(0).cell_mut(1, 1).style = i;
    let l = round(&wb);
    let got = l.styles.get(l.doc.sheets[0].get(1, 1).unwrap().style);
    assert_eq!(got.bold, Some(true));
    assert_eq!(got.italic, Some(true));
    assert_eq!(got.color.as_deref(), Some("#ff0000"));
    assert_eq!(got.fill.as_deref(), Some("#ffff00"));
    assert_eq!(got.num_fmt.as_deref(), Some("#,##0.00"));
    assert_eq!(got.h_align.as_deref(), Some("center"));
    assert_eq!(got.v_align.as_deref(), Some("middle"));
    assert_eq!(got.wrap, Some(true));
    assert_eq!(got.size, Some(14.0));
    assert_eq!(got.font.as_deref(), Some("Serif"));
    assert_eq!(got.rotate, Some(-45.0));
    assert_eq!(got.locked, Some(false));
    let b = got.border.as_ref().unwrap();
    assert_eq!(b.top.as_ref().unwrap().style, "thin");
    assert_eq!(b.top.as_ref().unwrap().color.as_deref(), Some("#0000ff"));
    assert_eq!(b.bottom.as_ref().unwrap().style, "double");
    assert!(b.left.is_none());
    // Unstyled cells stay on the default style.
    assert_eq!(l.doc.sheets[0].get(0, 0).unwrap().style, 0);
}

#[test]
fn layout_round_trip() {
    let mut wb = base();
    {
        let s = wb.doc.sheet_mut(0);
        s.merges.push(Rect::new(5, 0, 5, 3));
        s.freeze = (1, 1);
        s.col_widths.insert(0, 120.0);
        s.col_widths.insert(2, 40.0);
        s.row_heights.insert(3, 40.0);
        s.hidden_rows.insert(6);
        s.hidden_cols.insert(7);
        s.color = Some("#00ff00".into());
        s.gridlines = false;
        s.zoom = 1.5;
    }
    let l = round(&wb);
    let s = &l.doc.sheets[0];
    assert_eq!(s.merges, vec![Rect::new(5, 0, 5, 3)]);
    assert_eq!(s.freeze, (1, 1));
    assert!((s.col_width(0) - 120.0).abs() <= 1.0);
    assert!((s.col_width(2) - 40.0).abs() <= 1.0);
    assert!((s.col_width(1) - 72.0).abs() <= 1.0);
    assert!((s.row_height(3) - 40.0).abs() <= 1.0);
    assert!((s.row_height(2) - 22.0).abs() <= 1.0);
    assert!(s.hidden_rows.contains(&6));
    assert!(s.hidden_cols.contains(&7));
    assert_eq!(s.color.as_deref(), Some("#00ff00"));
    assert!(!s.gridlines);
    assert!((s.zoom - 1.5).abs() < 1e-9);
}

#[test]
fn sheets_names_props() {
    let mut wb = base();
    let mut s2 = crate::model::Sheet::new("My data");
    s2.hidden = true;
    wb.doc.sheets.push(std::sync::Arc::new(s2));
    wb.set_input(1, 0, 0, "=Sheet1!B2*2").unwrap();
    wb.doc.names.push(DefName::new("Total", "Sheet1!$B$2:$B$3"));
    wb.doc.props.title = "Report".into();
    wb.doc.props.author = "Kim".into();
    wb.doc.active = 1;
    wb.recalc_all();
    let l = round(&wb);
    assert_eq!(l.doc.sheets.len(), 2);
    assert_eq!(l.doc.sheets[1].name, "My data");
    assert!(l.doc.sheets[1].hidden);
    assert_eq!(l.doc.sheets[1].get(0, 0).unwrap().input, "=Sheet1!B2*2");
    assert_eq!(l.doc.sheets[1].value(0, 0), &Value::Num(20.0));
    assert_eq!(l.doc.names.len(), 1);
    assert_eq!(l.doc.names[0].name, "Total");
    assert_eq!(l.doc.names[0].refers, "Sheet1!$B$2:$B$3");
    assert_eq!(l.doc.props.title, "Report");
    assert_eq!(l.doc.props.author, "Kim");
    assert_eq!(l.doc.active, 1);
}

#[test]
fn conditional_formats() {
    let mut wb = base();
    let red = Style { fill: Some("#ff0000".into()), bold: Some(true), ..Default::default() };
    let rules = vec![
        Rule { range: Rect::new(1, 1, 2, 2), kind: "cellIs".into(), op: Some("greater".into()), values: vec!["10".into()], style: Some(red.clone()), ..Default::default() },
        Rule { range: Rect::new(1, 1, 2, 2), kind: "cellIs".into(), op: Some("between".into()), values: vec!["1".into(), "=$B$2".into()], style: Some(red.clone()), ..Default::default() },
        Rule { range: Rect::new(1, 0, 2, 0), kind: "expression".into(), values: vec!["=$B2>5".into()], style: Some(red.clone()), ..Default::default() },
        Rule { range: Rect::new(1, 1, 2, 1), kind: "colorScale".into(), colors: vec!["#f8696b".into(), "#ffeb84".into(), "#63be7b".into()], ..Default::default() },
        Rule { range: Rect::new(1, 2, 2, 2), kind: "dataBar".into(), colors: vec!["#638ec6".into()], ..Default::default() },
        Rule { range: Rect::new(1, 2, 2, 2), kind: "top".into(), rank: Some(3.0), percent: Some(true), style: Some(red.clone()), ..Default::default() },
        Rule { range: Rect::new(1, 2, 2, 2), kind: "belowAverage".into(), style: Some(red.clone()), ..Default::default() },
        Rule { range: Rect::new(1, 0, 2, 0), kind: "textContains".into(), values: vec!["pp".into()], style: Some(red.clone()), ..Default::default() },
        Rule { range: Rect::new(1, 0, 2, 0), kind: "duplicate".into(), style: Some(red.clone()), ..Default::default() },
        Rule { range: Rect::new(1, 0, 2, 0), kind: "notBlank".into(), style: Some(red), ..Default::default() },
    ];
    wb.doc.sheet_mut(0).conditional = rules.clone();
    let l = round(&wb);
    let got = &l.doc.sheets[0].conditional;
    assert_eq!(got.len(), rules.len());
    for (a, b) in got.iter().zip(&rules) {
        assert_eq!(a.kind, b.kind);
        assert_eq!(a.range, b.range);
    }
    assert_eq!(got[0].op.as_deref(), Some("greater"));
    assert_eq!(got[0].values, vec!["10"]);
    assert_eq!(got[0].style.as_ref().unwrap().fill.as_deref(), Some("#ff0000"));
    assert_eq!(got[0].style.as_ref().unwrap().bold, Some(true));
    assert_eq!(got[1].values, vec!["1", "=$B$2"]);
    assert_eq!(got[2].values, vec!["=$B2>5"]);
    assert_eq!(got[3].colors.len(), 3);
    assert_eq!(got[4].colors, vec!["#638ec6"]);
    assert_eq!(got[5].rank, Some(3.0));
    assert_eq!(got[5].percent, Some(true));
    assert_eq!(got[7].values, vec!["pp"]);
}

#[test]
fn validation_round_trip() {
    let mut wb = base();
    wb.doc.sheet_mut(0).validation = vec![
        Validation { range: Rect::new(1, 0, 9, 0), kind: "list".into(), list: vec!["a".into(), "b".into(), "c".into()], allow_blank: true, error: "pick".into(), prompt: "choose".into(), ..Default::default() },
        Validation { range: Rect::new(1, 1, 9, 1), kind: "whole".into(), op: Some("between".into()), values: vec!["1".into(), "100".into()], allow_blank: true, ..Default::default() },
        Validation { range: Rect::new(1, 2, 9, 2), kind: "decimal".into(), op: Some("greater".into()), values: vec!["0.5".into()], ..Default::default() },
        Validation { range: Rect::new(1, 6, 9, 6), kind: "list".into(), values: vec!["=$A$2:$A$3".into()], ..Default::default() },
    ];
    let l = round(&wb);
    let v = &l.doc.sheets[0].validation;
    assert_eq!(v.len(), 4);
    assert_eq!(v[0].list, vec!["a", "b", "c"]);
    assert_eq!(v[0].error, "pick");
    assert_eq!(v[0].prompt, "choose");
    assert!(v[0].allow_blank);
    assert_eq!(v[1].values, vec!["1", "100"]);
    assert_eq!(v[1].op.as_deref(), Some("between"));
    assert_eq!(v[2].op.as_deref(), Some("greater"));
    assert_eq!(v[2].values, vec!["0.5"]);
    assert!(!v[2].allow_blank);
    assert_eq!(v[3].values, vec!["=$A$2:$A$3"]);
    assert_eq!(v[3].range, Rect::new(1, 6, 9, 6));
}

#[test]
fn notes_and_links() {
    let mut wb = base();
    {
        let s = wb.doc.sheet_mut(0);
        s.cell_mut(0, 0).note = Some(Note { author: "Lee".into(), text: "check\nthis".into() });
        s.cell_mut(1, 0).link = Some("https://example.com/?a=1&b=2".into());
        s.cell_mut(2, 0).link = Some("#Sheet1!C3".into());
    }
    let l = round(&wb);
    let s = &l.doc.sheets[0];
    assert_eq!(s.get(0, 0).unwrap().note, Some(Note { author: "Lee".into(), text: "check\nthis".into() }));
    assert_eq!(s.get(1, 0).unwrap().link.as_deref(), Some("https://example.com/?a=1&b=2"));
    assert_eq!(s.get(2, 0).unwrap().link.as_deref(), Some("#Sheet1!C3"));
}

fn png() -> Vec<u8> {
    // 1×1 PNG.
    vec![
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F,
        0x15, 0xC4, 0x89, 0, 0, 0, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0, 1, 0, 0, 5, 0, 1, 0x0D, 0x0A, 0x2D, 0xB4, 0, 0, 0,
        0, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ]
}

#[test]
fn images_and_charts() {
    let mut wb = base();
    {
        let s = wb.doc.sheet_mut(0);
        s.images.push(Image { id: "i1".into(), x: 100.0, y: 50.0, w: 200.0, h: 120.0, src: crate::util::data_url(&png()), ..Default::default() });
        for (i, kind) in ["column", "barStacked", "lineMarkers", "area", "pie", "doughnut", "scatter", "radar"].iter().enumerate() {
            s.charts.push(Chart {
                id: format!("c{i}"),
                kind: kind.to_string(),
                title: format!("Chart {i}"),
                data: "A1:C3".into(),
                headers: true,
                x: 10.0,
                y: 300.0 + i as f64 * 10.0,
                w: 400.0,
                h: 250.0,
                legend: "bottom".into(),
                ..Default::default()
            });
        }
    }
    let l = round(&wb);
    let s = &l.doc.sheets[0];
    assert_eq!(s.images.len(), 1);
    let (_, bytes) = crate::util::parse_data_url(&s.images[0].src).unwrap();
    assert_eq!(bytes, png());
    assert!((s.images[0].x - 100.0).abs() <= 1.0 && (s.images[0].y - 50.0).abs() <= 1.0);
    assert!((s.images[0].w - 200.0).abs() <= 1.0 && (s.images[0].h - 120.0).abs() <= 1.0);
    assert_eq!(s.charts.len(), 8);
    let kinds: Vec<&str> = s.charts.iter().map(|c| c.kind.as_str()).collect();
    assert_eq!(kinds, vec!["column", "barStacked", "lineMarkers", "area", "pie", "doughnut", "scatter", "radar"]);
    for c in &s.charts {
        assert_eq!(c.data, "A1:C3", "{}", c.kind);
        assert!(c.headers);
        assert!(!c.series_in_rows);
        assert_eq!(c.legend, "bottom");
        assert!(c.title.starts_with("Chart "));
        assert!((c.w - 400.0).abs() <= 1.0 && (c.h - 250.0).abs() <= 1.0);
    }
}

#[test]
fn chart_series_in_rows() {
    let mut wb = base();
    wb.doc.sheet_mut(0).charts.push(Chart { id: "c".into(), kind: "line".into(), data: "A1:C3".into(), series_in_rows: true, headers: true, w: 300.0, h: 200.0, legend: "none".into(), ..Default::default() });
    let series = chart_series(&wb.doc.sheets, &wb.doc.sheets[0], &wb.doc.sheets[0].charts[0], &wb.styles);
    assert_eq!(series.len(), 2);
    assert_eq!(series[0].name, "Apple");
    assert_eq!(series[0].cats, vec!["Q1", "Q2"]);
    assert_eq!(series[0].vals, vec![Some(10.0), Some(20.0)]);
    let l = round(&wb);
    let c = &l.doc.sheets[0].charts[0];
    assert!(c.series_in_rows);
    assert_eq!(c.kind, "line");
    assert_eq!(c.legend, "none");
    assert_eq!(c.data, "A1:C3");
}

#[test]
fn chart_series_columns() {
    let wb = base();
    let chart = Chart { data: "A1:C3".into(), headers: true, ..Default::default() };
    let series = chart_series(&wb.doc.sheets, &wb.doc.sheets[0], &chart, &wb.styles);
    assert_eq!(series.len(), 2);
    assert_eq!(series[1].name, "Q2");
    assert_eq!(series[1].cats, vec!["Apple", "Pear"]);
    assert_eq!(series[1].vals, vec![Some(20.0), Some(5.0)]);
    let chart = Chart { data: "B2:C3".into(), headers: false, ..Default::default() };
    let series = chart_series(&wb.doc.sheets, &wb.doc.sheets[0], &chart, &wb.styles);
    assert_eq!(series.len(), 2);
    assert_eq!(series[0].name, "Series 1");
    assert_eq!(series[0].cats, vec!["1", "2"]);
}

#[test]
fn autofilter_round_trip() {
    let mut wb = base();
    let mut f = Filter { range: Rect::new(0, 0, 2, 2), columns: Default::default() };
    f.columns.insert("0".into(), json!({ "values": ["Apple"] }));
    f.columns.insert("1".into(), json!({ "op": ">", "value": 5 }));
    {
        let s = wb.doc.sheet_mut(0);
        s.filter = Some(f.clone());
        s.filtered_rows.insert(2);
    }
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    let wbx = zip.text("xl/workbook.xml").unwrap();
    assert!(wbx.contains("_xlnm._FilterDatabase"));
    let l = read(&bytes).unwrap();
    let s = &l.doc.sheets[0];
    assert_eq!(s.filter.as_ref().unwrap().range, f.range);
    assert_eq!(s.filter.as_ref().unwrap().columns["0"], json!({ "values": ["Apple"] }));
    assert_eq!(s.filter.as_ref().unwrap().columns["1"], json!({ "op": ">", "value": 5.0 }));
    // Filtered rows are not taken as manually hidden rows.
    assert!(!s.hidden_rows.contains(&2));
    assert!(l.doc.names.is_empty());
}

#[test]
fn spill_written_as_array() {
    let mut wb = Workbook::new("en");
    wb.set_input(0, 0, 0, "={1;2;3}").unwrap();
    wb.recalc_all();
    assert_eq!(wb.doc.sheets[0].value(2, 0), &Value::Num(3.0));
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    let sheet = zip.text("xl/worksheets/sheet1.xml").unwrap();
    assert!(sheet.contains("t=\"array\" ref=\"A1:A3\""), "{sheet}");
    let l = read(&bytes).unwrap();
    let s = &l.doc.sheets[0];
    assert_eq!(s.get(0, 0).unwrap().spill_size, Some((3, 1)));
    assert_eq!(s.get(2, 0).unwrap().spill_from, Some((0, 0)));
    assert_eq!(s.value(2, 0), &Value::Num(3.0));
    assert!(s.get(2, 0).unwrap().input.is_empty());
}

#[test]
fn newer_functions_get_prefixes() {
    let e = crate::formula::parse("XLOOKUP(1,A:A,B:B)+SUM(FILTER(A1:A3,A1:A3>1))+LET(x,2,x*3)").unwrap();
    let t = write::file_formula(&e);
    assert!(t.contains("_xlfn.XLOOKUP("), "{t}");
    assert!(t.contains("_xlfn._xlws.FILTER("), "{t}");
    assert!(t.contains("SUM("), "{t}");
    assert!(t.contains("_xlfn.LET(_xlpm.x,2,_xlpm.x*3)"), "{t}");
    // And the reader takes them off.
    let mut wb = Workbook::new("en");
    wb.set_input(0, 0, 0, "=IFNA(1,2)").unwrap();
    wb.recalc_all();
    let l = round(&wb);
    assert_eq!(l.doc.sheets[0].get(0, 0).unwrap().input, "=IFNA(1,2)");
}

#[test]
fn package_is_well_formed() {
    let mut wb = base();
    {
        let s = wb.doc.sheet_mut(0);
        s.cell_mut(0, 0).note = Some(Note { author: "a".into(), text: "b".into() });
        s.cell_mut(1, 0).link = Some("https://example.com".into());
        s.images.push(Image { id: "i".into(), w: 10.0, h: 10.0, src: crate::util::data_url(&png()), ..Default::default() });
        s.charts.push(Chart { id: "c".into(), kind: "pie".into(), data: "A1:B3".into(), headers: true, w: 200.0, h: 200.0, ..Default::default() });
        s.conditional.push(Rule { range: Rect::new(0, 0, 3, 3), kind: "cellIs".into(), op: Some("less".into()), values: vec!["abc".into()], style: Some(Style { bold: Some(true), ..Default::default() }), ..Default::default() });
        s.cell_mut(4, 4).value = Value::Str("bad\u{1}char".into());
        s.cell_mut(4, 4).input = "bad\u{1}char".into();
    }
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    let names = zip.names();
    let ct = zip.text("[Content_Types].xml").unwrap();
    let ct_xml = roxmltree::Document::parse(&ct).unwrap();
    let overrides: Vec<String> = ct_xml.descendants().filter(|n| n.tag_name().name() == "Override").filter_map(|n| n.attribute("PartName").map(String::from)).collect();
    let defaults: Vec<String> = ct_xml.descendants().filter(|n| n.tag_name().name() == "Default").filter_map(|n| n.attribute("Extension").map(String::from)).collect();
    for name in &names {
        if name.ends_with('/') {
            continue;
        }
        let ext = name.rsplit('.').next().unwrap().to_string();
        assert!(overrides.contains(&format!("/{name}")) || defaults.contains(&ext), "content type missing for {name}");
        if name.ends_with(".xml") || name.ends_with(".rels") || name.ends_with(".vml") {
            let text = zip.text(name).unwrap();
            roxmltree::Document::parse(&text).unwrap_or_else(|e| panic!("{name}: {e}"));
        }
    }
    for o in &overrides {
        assert!(names.contains(&o[1..].to_string()), "override without part {o}");
    }
    // Every relationship target exists.
    for name in names.iter().filter(|n| n.ends_with(".rels")) {
        let text = zip.text(name).unwrap();
        let doc = roxmltree::Document::parse(&text).unwrap();
        let base = name.replace("_rels/", "").trim_end_matches(".rels").to_string();
        let dir = base.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        for rel in doc.descendants().filter(|n| n.tag_name().name() == "Relationship") {
            if rel.attribute("TargetMode") == Some("External") {
                continue;
            }
            let target = crate::util::resolve_path(dir, rel.attribute("Target").unwrap());
            assert!(names.contains(&target), "{name} → missing {target}");
        }
    }
    for part in ["xl/comments1.xml", "xl/drawings/vmlDrawing1.vml", "xl/drawings/drawing1.xml", "xl/charts/chart1.xml", "xl/media/images1x1.png"] {
        assert!(names.contains(&part.to_string()), "{part}");
    }
}

#[test]
fn styles_part_counts() {
    let mut wb = base();
    for i in 0..5 {
        let st = Style { fill: Some(format!("#00000{i}")), num_fmt: Some(format!("0.{}", "0".repeat(i + 1))), ..Default::default() };
        let s = wb.styles.add(st);
        wb.doc.sheet_mut(0).cell_mut(10 + i as u32, 0).style = s;
    }
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    let text = zip.text("xl/styles.xml").unwrap();
    let doc = roxmltree::Document::parse(&text).unwrap();
    for list in ["numFmts", "fonts", "fills", "borders", "cellXfs", "dxfs", "cellStyleXfs"] {
        let n = doc.descendants().find(|n| n.tag_name().name() == list).unwrap();
        let count: usize = n.attribute("count").unwrap().parse().unwrap();
        assert_eq!(count, n.children().filter(|c| c.is_element()).count(), "{list}");
    }
    let xfs = doc.descendants().find(|n| n.tag_name().name() == "cellXfs").unwrap();
    assert_eq!(xfs.children().filter(|c| c.is_element()).count(), wb.styles.list.len());
    let fills = doc.descendants().find(|n| n.tag_name().name() == "fills").unwrap();
    let first: Vec<&str> = fills.descendants().filter(|n| n.tag_name().name() == "patternFill").take(2).map(|n| n.attribute("patternType").unwrap()).collect();
    assert_eq!(first, vec!["none", "gray125"]);
}

#[test]
fn worksheet_element_order() {
    let mut wb = base();
    {
        let s = wb.doc.sheet_mut(0);
        s.color = Some("#123456".into());
        s.freeze = (1, 0);
        s.col_widths.insert(1, 100.0);
        s.filter = Some(Filter { range: Rect::new(0, 0, 2, 2), columns: Default::default() });
        s.merges.push(Rect::new(6, 0, 6, 1));
        s.conditional.push(Rule { range: Rect::new(1, 1, 2, 1), kind: "dataBar".into(), ..Default::default() });
        s.validation.push(Validation { range: Rect::new(1, 1, 1, 1), kind: "whole".into(), op: Some("greater".into()), values: vec!["0".into()], ..Default::default() });
        s.cell_mut(1, 0).link = Some("https://example.com".into());
        s.cell_mut(0, 0).note = Some(Note { author: "a".into(), text: "n".into() });
        s.images.push(Image { id: "i".into(), w: 10.0, h: 10.0, src: crate::util::data_url(&png()), ..Default::default() });
    }
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    let text = zip.text("xl/worksheets/sheet1.xml").unwrap();
    let doc = roxmltree::Document::parse(&text).unwrap();
    let order: Vec<&str> = doc.root_element().children().filter(|n| n.is_element()).map(|n| n.tag_name().name()).collect();
    assert_eq!(
        order,
        vec![
            "sheetPr", "dimension", "sheetViews", "sheetFormatPr", "cols", "sheetData", "autoFilter", "mergeCells", "conditionalFormatting",
            "dataValidations", "hyperlinks", "pageMargins", "pageSetup", "drawing", "legacyDrawing", "extLst"
        ]
    );
}

#[test]
fn reads_shared_formulas_and_inline_strings() {
    // A hand-made minimal package as another program might write it.
    let mut z = crate::util::ZipOut::new();
    z.add_text("[Content_Types].xml", "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"/>").unwrap();
    z.add_text(
        "_rels/.rels",
        "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>",
    )
    .unwrap();
    z.add_text(
        "xl/workbook.xml",
        "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"S\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>",
    )
    .unwrap();
    z.add_text(
        "xl/_rels/workbook.xml.rels",
        "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>",
    )
    .unwrap();
    z.add_text(
        "xl/worksheets/sheet1.xml",
        "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>\
         <row r=\"1\"><c r=\"A1\"><v>1</v></c><c r=\"B1\"><f t=\"shared\" ref=\"B1:B3\" si=\"0\">A1*2</f><v>2</v></c><c r=\"C1\" t=\"inlineStr\"><is><t>hi</t></is></c></row>\
         <row r=\"2\"><c r=\"A2\"><v>2</v></c><c r=\"B2\"><f t=\"shared\" si=\"0\"/><v>4</v></c><c r=\"C2\" t=\"e\"><v>#DIV/0!</v></c></row>\
         <row r=\"3\"><c><v>3</v></c><c><f t=\"shared\" si=\"0\"/><v>6</v></c><c t=\"str\"><f>_xlfn.CONCAT(\"a\",\"b\")</f><v>ab</v></c></row>\
         </sheetData></worksheet>",
    )
    .unwrap();
    let bytes = z.finish().unwrap();
    let l = read(&bytes).unwrap();
    let s = &l.doc.sheets[0];
    assert_eq!(s.name, "S");
    assert_eq!(s.get(1, 1).unwrap().input, "=A2*2");
    assert_eq!(s.get(2, 1).unwrap().input, "=A3*2");
    assert_eq!(s.value(2, 1), &Value::Num(6.0));
    assert_eq!(s.value(0, 2), &Value::Str("hi".into()));
    assert_eq!(s.value(1, 2), &Value::Err(crate::value::ErrKind::Div0));
    assert_eq!(s.get(2, 2).unwrap().input, "=CONCAT(\"a\",\"b\")");
    assert_eq!(s.value(2, 0), &Value::Num(3.0));
}

#[test]
fn theme_and_tint_colors() {
    assert_eq!(tint("FF0000", 0.5), "ff8080");
    assert_eq!(tint("FFFFFF", -0.5), "808080");
    assert_eq!(indexed_color(10), Some("FF0000"));
    assert_eq!(builtin_id("0.00%"), Some(10));
    assert_eq!(builtin_id("yyyy-mm-dd"), None);
    assert_eq!(width_px(width_chars(73.0)), 73.0);
}

// ───────────────────────── outline, protection, what-if, sparklines, pivots

fn sheet0(wb: &mut Workbook) -> &mut crate::model::Sheet {
    wb.doc.sheet_mut(0)
}

#[test]
fn outline_round_trip() {
    let mut wb = base();
    {
        let s = sheet0(&mut wb);
        for r in 1..=2 {
            s.row_levels.insert(r, 1);
            s.hidden_rows.insert(r);
        }
        s.row_levels.insert(5, 2);
        s.collapsed_rows.insert(3);
        s.col_levels.insert(1, 1);
        s.col_levels.insert(2, 1);
        s.collapsed_cols.insert(3);
        s.summary_below = false;
        s.summary_right = true;
    }
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    let x = zip.text("xl/worksheets/sheet1.xml").unwrap();
    assert!(x.contains("outlineLevelRow=\"2\"") && x.contains("outlineLevelCol=\"1\""), "{x}");
    assert!(x.contains("<outlinePr summaryBelow=\"0\" summaryRight=\"1\"/>"));
    let l = read(&bytes).unwrap();
    let s = &l.doc.sheets[0];
    assert_eq!(s.row_levels.get(&1), Some(&1));
    assert_eq!(s.row_levels.get(&2), Some(&1));
    assert_eq!(s.row_levels.get(&5), Some(&2));
    assert!(s.collapsed_rows.contains(&3));
    assert!(s.hidden_rows.contains(&1) && s.hidden_rows.contains(&2));
    assert_eq!(s.col_levels.get(&1), Some(&1));
    assert_eq!(s.col_levels.get(&2), Some(&1));
    assert!(s.collapsed_cols.contains(&3));
    assert!(!s.summary_below && s.summary_right);
}

#[test]
fn protection_round_trip() {
    use crate::model::{BookProtection, Password, SheetProtection};
    let mut wb = base();
    let unlocked = wb.styles.add(Style { locked: Some(false), ..Default::default() });
    wb.doc.sheet_mut(0).cell_mut(1, 1).style = unlocked;
    let p = SheetProtection {
        password: Password { hash: Some(crate::protect::legacy_hash("secret")), ..Default::default() },
        format_cells: true,
        insert_rows: true,
        sort: true,
        objects: true,
        select_locked: false,
        ..Default::default()
    };
    sheet0(&mut wb).protection = Some(p.clone());
    let salted = Password {
        algorithm: Some("SHA-512".into()),
        hash_value: Some("aGFzaA==".into()),
        salt_value: Some("c2FsdA==".into()),
        spin_count: Some(100000),
        hash: None,
    };
    wb.doc.protection = Some(BookProtection { password: salted.clone(), structure: true, windows: false });
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    let x = zip.text("xl/workbook.xml").unwrap();
    assert!(x.find("<workbookProtection").unwrap() < x.find("<bookViews").unwrap());
    let l = read(&bytes).unwrap();
    let s = &l.doc.sheets[0];
    assert_eq!(s.protection.as_ref(), Some(&p));
    assert!(crate::protect::verify(&s.protection.as_ref().unwrap().password, "secret"));
    let b = l.doc.protection.as_ref().unwrap();
    assert!(b.structure && !b.windows);
    assert_eq!(b.password, salted);
    assert_eq!(l.styles.get(s.get(1, 1).unwrap().style).locked, Some(false));
    assert!(!s.locked(&l.styles, 1, 1));
    assert!(s.locked(&l.styles, 0, 0));
    // Defaults survive too.
    let mut wb2 = base();
    sheet0(&mut wb2).protection = Some(SheetProtection::default());
    let l2 = round(&wb2);
    assert_eq!(l2.doc.sheets[0].protection, Some(SheetProtection::default()));
    assert!(l2.doc.protection.is_none());
}

#[test]
fn scenarios_and_data_tables_round_trip() {
    use crate::model::{At, DataTable, Scenario};
    let mut wb = base();
    {
        let s = sheet0(&mut wb);
        s.scenarios = vec![
            Scenario { name: "Best".into(), comment: "high <q>".into(), cells: vec![At { r: 1, c: 1 }, At { r: 2, c: 1 }], values: vec!["50".into(), "60".into()] },
            Scenario { name: "Worst".into(), comment: String::new(), cells: vec![At { r: 1, c: 1 }], values: vec!["1".into()] },
        ];
        // One-variable (column) table at H1:I4, two-variable at K1:M3, row table at O1:R2.
        s.data_tables = vec![
            DataTable { range: Rect::new(0, 7, 3, 8), row_input: None, col_input: Some(At { r: 1, c: 1 }) },
            DataTable { range: Rect::new(0, 10, 2, 12), row_input: Some(At { r: 1, c: 1 }), col_input: Some(At { r: 1, c: 2 }) },
            DataTable { range: Rect::new(0, 14, 1, 17), row_input: Some(At { r: 2, c: 1 }), col_input: None },
        ];
        // Computed results (input stays empty).
        for (r, c, v) in [(1, 8, 1.0), (2, 8, 2.0), (3, 8, 3.0), (1, 11, 4.0), (2, 12, 5.0), (1, 15, 6.0)] {
            s.cell_mut(r, c).value = Value::Num(v);
        }
    }
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    let x = zip.text("xl/worksheets/sheet1.xml").unwrap();
    assert!(x.contains("<f t=\"dataTable\" ref=\"I2:I4\" dtr=\"0\" r1=\"B2\"/>"), "{x}");
    assert!(x.contains("<f t=\"dataTable\" ref=\"L2:M3\" dt2D=\"1\" dtr=\"1\" r1=\"B2\" r2=\"C2\"/>"));
    assert!(x.find("<scenarios>").unwrap() > x.find("</sheetData>").unwrap());
    let l = read(&bytes).unwrap();
    let s = &l.doc.sheets[0];
    assert_eq!(s.scenarios, wb.doc.sheets[0].scenarios);
    assert_eq!(s.data_tables, wb.doc.sheets[0].data_tables);
    assert_eq!(s.value(2, 8), &Value::Num(2.0));
    assert_eq!(s.get(1, 8).unwrap().input, "");
    assert!(s.get(1, 8).unwrap().formula.is_none());
    assert_eq!(s.get(2, 8).unwrap().input, "");
}

#[test]
fn sparklines_round_trip() {
    use crate::model::{SparkGroup, Sparkline};
    let mut wb = base();
    let mut g: SparkGroup = serde_json::from_value(json!({ "type": "column", "color": "#112233", "high": true, "negative": true })).unwrap();
    g.items = vec![Sparkline { r: 1, c: 6, data: "Sheet1!B2:C2".into() }, Sparkline { r: 2, c: 6, data: "B3:C3".into() }];
    let mut line: SparkGroup = serde_json::from_value(json!({ "markers": true })).unwrap();
    line.items = vec![Sparkline { r: 3, c: 6, data: "Sheet1!B2:B3".into() }];
    let mut wl: SparkGroup = serde_json::from_value(json!({ "type": "winLoss" })).unwrap();
    wl.items = vec![Sparkline { r: 4, c: 6, data: "Sheet1!B2:C3".into() }];
    let more = json!({ "weight": 2.25, "axis": true, "axisColor": "#00ff00", "rtl": true, "empty": "span", "hiddenData": true, "minType": "group", "maxType": "custom", "max": 12.5, "dateAxis": "Sheet1!A2:A3" });
    line.extra = more.as_object().unwrap().clone();
    sheet0(&mut wb).sparklines = vec![g.clone(), line.clone(), wl.clone()];
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    let x = zip.text("xl/worksheets/sheet1.xml").unwrap();
    assert!(x.contains("{05C60535-1F16-4fd2-B633-F4F36F0B64E0}") && x.contains("<xm:sqref>G2</xm:sqref>"));
    assert!(x.trim_end().ends_with("</extLst></worksheet>"));
    let l = read(&bytes).unwrap();
    let got = &l.doc.sheets[0].sparklines;
    assert_eq!(got.len(), 3);
    assert_eq!(got[0].kind, "column");
    assert_eq!(got[0].color, "#112233");
    assert!(got[0].high && got[0].negative && !got[0].markers);
    assert_eq!(got[0].items[0], g.items[0]);
    assert_eq!(got[0].items[1].data, "Sheet1!B3:C3");
    assert_eq!(got[1].kind, "line");
    assert!(got[1].markers);
    assert_eq!(serde_json::Value::Object(got[1].extra.clone()), more);
    assert_eq!(got[2].kind, "winLoss");
    assert_eq!(got[2].negative_color, wl.negative_color);
}

#[test]
fn pivot_round_trip() {
    use crate::model::{Pivot, PivotFilter, PivotValue};
    let mut wb = Workbook::new("en");
    let rows = [
        ["Region", "Product", "Year", "Sales"],
        ["East", "Apple", "2025", "10"],
        ["West", "Pear", "2025", "20"],
        ["East", "Pear", "2026", "30"],
        ["West", "Apple", "2026", "40"],
        ["North", "Apple", "2026", "5"],
    ];
    for (r, row) in rows.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            wb.set_input(0, r as u32, c as u32, v).unwrap();
        }
    }
    wb.doc.sheets.push(std::sync::Arc::new(crate::model::Sheet::new("Report")));
    let p = Pivot {
        id: "pivot1".into(),
        name: "Sales by region".into(),
        source: "Sheet1!A1:D6".into(),
        r: 0,
        c: 0,
        rows: vec!["Region".into()],
        cols: vec!["Product".into()],
        values: vec![PivotValue { field: "Sales".into(), func: "sum".into(), name: "Sum of Sales".into(), ..Default::default() }, PivotValue { field: "Sales".into(), func: "count".into(), name: "Count of Sales".into(), ..Default::default() }],
        filters: vec![PivotFilter { field: "Year".into(), items: Some(vec!["2026".into()]), ..Default::default() }, PivotFilter { field: "Region".into(), items: Some(vec!["East".into(), "West".into()]), ..Default::default() }],
        row_totals: true,
        col_totals: false,
        subtotals: false,
        range: Some(Rect::new(0, 0, 8, 6)),
        ..Default::default()
    };
    wb.doc.sheet_mut(1).pivots.push(p.clone());
    wb.doc.sheet_mut(1).cell_mut(2, 0).value = Value::Str("Region".into());
    wb.recalc_all();
    let bytes = write(&wb).unwrap();
    let mut zip = ZipIn::open(&bytes).unwrap();
    for part in [
        "xl/pivotCache/pivotCacheDefinition1.xml",
        "xl/pivotCache/pivotCacheRecords1.xml",
        "xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels",
        "xl/pivotTables/pivotTable1.xml",
        "xl/pivotTables/_rels/pivotTable1.xml.rels",
    ] {
        assert!(zip.has(part), "missing {part}");
    }
    let ct = zip.text("[Content_Types].xml").unwrap();
    assert!(ct.contains("pivotTable+xml") && ct.contains("pivotCacheDefinition+xml") && ct.contains("pivotCacheRecords+xml"));
    let w = zip.text("xl/workbook.xml").unwrap();
    assert!(w.find("<pivotCaches>").unwrap() > w.find("<calcPr").unwrap());
    let t = zip.text("xl/pivotTables/pivotTable1.xml").unwrap();
    // The year filter is a page field: the body starts two rows down.
    assert!(t.contains("<location ref=\"A3:G9\""), "{t}");
    assert!(t.contains("<field x=\"-2\"/>") && t.contains("<pageField fld=\"2\" item=\"1\" hier=\"-1\"/>"));
    let recs = zip.text("xl/pivotCache/pivotCacheRecords1.xml").unwrap();
    assert!(recs.contains("count=\"5\"") && recs.contains("<n v=\"40\"/>"));
    let l = read(&bytes).unwrap();
    let got = &l.doc.sheets[1].pivots;
    assert_eq!(got.len(), 1);
    let g = &got[0];
    assert_eq!(g.name, p.name);
    assert_eq!(g.source, "Sheet1!A1:D6");
    assert_eq!((g.r, g.c), (0, 0));
    assert_eq!(g.range, p.range);
    assert_eq!(g.rows, p.rows);
    assert_eq!(g.cols, p.cols);
    assert_eq!(g.values, p.values);
    assert_eq!(g.filters, p.filters);
    assert!(g.row_totals && !g.col_totals && !g.subtotals);
    assert_eq!(l.doc.sheets[1].value(2, 0), &Value::Str("Region".into()));
}
