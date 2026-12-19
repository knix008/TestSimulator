use super::*;
use crate::io;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

fn text(t: &str) -> Json {
    json!({ "paragraphs": [{ "align": "center", "runs": [{ "text": t, "size": 11.0, "font": "Arial", "color": "#ffffff", "bold": true }] }], "vAlign": "middle" })
}

/// Every kind of shape a sheet can have.
pub(crate) fn all_kinds() -> Json {
    json!([
        { "id": "s1", "type": "shape", "shape": "roundRect", "name": "Box", "alt": "a box", "x": 48.0, "y": 30.0, "w": 120.0, "h": 60.0, "rot": 0.0, "fill": { "type": "solid", "color": "#4472c4" }, "line": { "color": "#203864", "width": 1.5, "dash": "dash" }, "shadow": { "color": "#000000", "alpha": 0.4, "blur": 4.0, "dx": 3.0, "dy": 2.0 }, "text": text("Hello") },
        { "id": "s2", "type": "shape", "shape": "ellipse", "name": "Turned", "x": 240.0, "y": 30.0, "w": 100.0, "h": 40.0, "rot": 90.0, "flipH": true, "fill": { "type": "solid", "color": "#ed7d31" }, "anchor": "oneCell", "unlocked": true },
        { "id": "s3", "type": "line", "shape": "bentConnector3", "name": "Link", "x": 168.0, "y": 60.0, "w": 102.0, "h": 10.0, "line": { "color": "#333333", "width": 2.0, "tail": "triangle" }, "conn": { "start": { "id": "s1", "site": 3 }, "end": { "id": "s2", "site": 1 } } },
        { "id": "s4", "type": "text", "name": "Linked", "x": 48.0, "y": 120.0, "w": 120.0, "h": 24.0, "text": text("10"), "textLink": "=Sheet1!$A$1", "noPrint": true },
        { "id": "s5", "type": "group", "name": "Group", "x": 48.0, "y": 180.0, "w": 120.0, "h": 60.0, "anchor": "absolute", "children": [
            { "id": "s6", "type": "shape", "shape": "rect", "name": "A", "x": 48.0, "y": 180.0, "w": 40.0, "h": 60.0, "fill": { "type": "solid", "color": "#70ad47" } },
            { "id": "s7", "type": "shape", "shape": "star5", "name": "B", "x": 108.0, "y": 180.0, "w": 60.0, "h": 60.0, "fill": { "type": "solid", "color": "#ffc000" } }
        ] },
        { "id": "s8", "type": "math", "name": "Equation", "x": 240.0, "y": 120.0, "w": 100.0, "h": 40.0, "math": { "latex": "\\frac{a}{b}", "size": 14.0, "color": "#000000" } },
        { "id": "s9", "type": "wordart", "name": "Art", "x": 240.0, "y": 180.0, "w": 200.0, "h": 60.0, "art": { "text": "Sale", "font": "Arial", "bold": true, "fill": { "color": "#c00000" }, "warp": "arch" } },
        { "id": "s10", "type": "ink", "name": "Ink", "x": 48.0, "y": 260.0, "w": 60.0, "h": 30.0, "ink": { "box": [0.0, 0.0, 60.0, 30.0], "strokes": [{ "tool": "pen", "color": "#ff0000", "width": 2.0, "points": [{ "x": 0.0, "y": 0.0 }, { "x": 30.0, "y": 30.0 }, { "x": 60.0, "y": 0.0 }] }] } }
    ])
}

pub(crate) fn picture() -> Json {
    json!({ "id": "i1", "x": 500.0, "y": 40.0, "w": 80.0, "h": 60.0, "src": PNG, "alt": "dot", "crop": { "l": 0.1, "t": 0.0, "r": 0.2, "b": 0.0 }, "rot": 30.0, "bright": 0.2, "contrast": -0.1, "opacity": 0.5, "line": { "color": "#ff0000", "width": 2.0, "dash": "solid" } })
}

pub(crate) fn add_all(wb: &mut Workbook) {
    for op in [json!({ "op": "shapes", "sheet": 0, "set": all_kinds() }), json!({ "op": "image", "sheet": 0, "id": "i1", "image": picture() })] {
        crate::ops::apply(wb, std::slice::from_ref(&op)).unwrap();
    }
}

fn book() -> Workbook {
    let mut wb = Workbook::new("en");
    wb.set_input(0, 0, 0, "10").unwrap();
    add_all(&mut wb);
    wb
}

/// What must be the same after a round trip (file ids may differ).
pub(crate) fn look(s: &Sheet) -> Vec<Json> {
    stack(s)
        .iter()
        .map(|s| {
            let e = &s.el;
            let n = |v: f64| (v * 2.0).round() / 2.0;
            json!([e.kind, e.shape.as_deref().filter(|s| *s != "rect"), n(e.x), n(e.y), n(e.w), n(e.h), n(e.rot), e.flip_h, e.alt, s.anchor, s.text_link, s.no_print, s.unlocked, e.children.len(), if s.text_link.is_empty() { e.plain_text() } else { String::new() }, e.fill, e.line.as_ref().map(|l| l.color.clone()), e.conn.is_some(), e.ink.as_ref().map(|i| i.strokes.len()), e.art])
        })
        .collect()
}

#[test]
fn xlsx_keeps_every_kind() {
    let wb = book();
    let bytes = io::xlsx::write(&wb).unwrap();
    if let Ok(dir) = std::env::var("KEEPS_OUT") {
        std::fs::write(format!("{dir}/shapes.xlsx"), &bytes).unwrap();
        std::fs::write(format!("{dir}/shapes.ods"), io::ods::write(&wb).unwrap()).unwrap();
    }
    let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
    let d = zip.text("xl/drawings/drawing1.xml").unwrap();
    crate::util::parse_xml(&d).unwrap();
    for has in ["textlink=\"Sheet1!$A$1\"", "type=\"TxLink\"", "<xdr:cxnSp", "<a:stCxn", "<xdr:grpSp>", "<xdr:absoluteAnchor>", "editAs=\"oneCell\"", "fPrintsWithSheet=\"0\"", "fLocksWithSheet=\"0\"", "roundRect"] {
        assert!(d.contains(has), "{has} is missing in {d}");
    }
    assert!(!d.contains("<p:"), "no presentation names: {d}");
    let back = io::xlsx::read(&bytes).unwrap().into_workbook("en");
    let (a, b) = (look(&wb.doc.sheets[0]), look(&back.doc.sheets[0]));
    for (x, y) in a.iter().zip(&b) {
        assert_eq!(x, y);
    }
    assert_eq!(a.len(), b.len());
    // The connector still holds on to the two shapes.
    let s = &back.doc.sheets[0].shapes;
    let c = s[2].el.conn.as_ref().unwrap();
    assert_eq!((&c.start.as_ref().unwrap().id, &c.end.as_ref().unwrap().id), (&s[0].el.id, &s[1].el.id));
    // Saving again changes nothing.
    let again = io::xlsx::read(&io::xlsx::write(&back).unwrap()).unwrap();
    assert_eq!(again.doc.sheets[0].shapes, back.doc.sheets[0].shapes);
    assert_eq!(again.doc.sheets[0].images, back.doc.sheets[0].images);
}

#[test]
fn ods_keeps_every_kind_exactly() {
    let wb = book();
    let bytes = io::ods::write(&wb).unwrap();
    let back = io::ods::read(&bytes).unwrap();
    assert_eq!(back.doc.sheets[0].shapes, wb.doc.sheets[0].shapes);
    assert_eq!(back.doc.sheets[0].images, wb.doc.sheets[0].images);
    let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
    for part in ["content.xml", "styles.xml", "META-INF/manifest.xml"] {
        crate::util::parse_xml(&zip.text(part).unwrap()).unwrap();
    }
    assert!(zip.has("Pictures/image1.png"));
    // Without our own descriptions (as another program saves it): the shapes themselves.
    let text = zip.text("content.xml").unwrap();
    let mut plain = String::new();
    let mut rest = text.as_str();
    while let Some(i) = rest.find(" omni:shape=\"").into_iter().chain(rest.find(" omni:image=\"")).min() {
        plain.push_str(&rest[..i]);
        let q = i + " omni:shape=\"".len();
        rest = &rest[q + rest[q..].find('"').unwrap() + 1..];
    }
    plain.push_str(rest);
    let mut out = crate::util::ZipOut::new();
    for name in zip.names() {
        let data = if name == "content.xml" { plain.clone().into_bytes() } else { zip.bytes(&name).unwrap() };
        out.add(&name, &data, false).unwrap();
    }
    let l = io::ods::read(&out.finish().unwrap()).unwrap();
    let s = &l.doc.sheets[0];
    assert_eq!(s.images.len(), 1);
    let im = &s.images[0];
    assert!((im.x - 500.0).abs() < 1.0 && (im.y - 40.0).abs() < 1.0 && (im.w - 80.0).abs() < 1.0, "{im:?}");
    let kinds: Vec<&str> = s.shapes.iter().map(|s| s.el.kind.as_str()).collect();
    assert_eq!(kinds, ["shape", "shape", "line", "text", "group", "math", "text", "group"]);
    let b = &s.shapes[0];
    assert!((b.el.x - 48.0).abs() < 0.6 && (b.el.y - 30.0).abs() < 0.6 && (b.el.w - 120.0).abs() < 0.6, "{:?}", b.el);
    assert_eq!((b.el.plain_text().as_str(), b.anchor.as_str(), s.shapes[1].anchor.as_str(), s.shapes[4].anchor.as_str()), ("Hello", "", "oneCell", "absolute"));
    assert!(s.shapes[2].el.conn.is_some());
    assert_eq!(l.doc.sheets[0].cells.len(), 1, "text of shapes is not text of cells");
}

#[test]
fn shapes_follow_the_cells() {
    let mut wb = book();
    let op = |wb: &mut Workbook, v: Json| {
        wb.push_undo("", wb.doc.clone());
        crate::ops::apply(wb, &[v]).unwrap();
    };
    let at = |wb: &Workbook, id: &str| wb.doc.sheets[0].shapes.iter().find(|s| s.el.id == id).map(|s| (s.el.x, s.el.y, s.el.w, s.el.h));
    let (w, h) = (wb.doc.sheets[0].default_col_width * PT, wb.doc.sheets[0].default_row_height * PT);
    let was = at(&wb, "s1").unwrap();
    let fixed = at(&wb, "s5").unwrap();
    op(&mut wb, json!({ "op": "insertRows", "sheet": 0, "at": 0, "count": 2 }));
    op(&mut wb, json!({ "op": "insertCols", "sheet": 0, "at": 0, "count": 1 }));
    let now = at(&wb, "s1").unwrap();
    assert!((now.0 - was.0 - w).abs() < 0.1 && (now.1 - was.1 - 2.0 * h).abs() < 0.1 && (now.2 - was.2).abs() < 0.1, "{was:?} → {now:?}");
    assert_eq!(at(&wb, "s5").unwrap(), fixed, "an absolute one stays");
    assert_eq!(wb.doc.sheets[0].shapes[3].text_link, "=Sheet1!$B$3", "the linked cell moved");
    wb.undo();
    wb.undo();
    assert_eq!(at(&wb, "s1").unwrap(), was, "undo");
    // Rows in the middle of it make it taller; the turned one that only moves keeps its size.
    let turned = at(&wb, "s2").unwrap();
    op(&mut wb, json!({ "op": "insertRows", "sheet": 0, "at": 3, "count": 1 }));
    let now = at(&wb, "s1").unwrap();
    assert!((now.3 - was.3 - h).abs() < 0.1, "{was:?} → {now:?}");
    assert_eq!(at(&wb, "s2").unwrap().2, turned.2);
    // Deleting everything under it deletes it.
    op(&mut wb, json!({ "op": "deleteRows", "sheet": 0, "at": 0, "count": 12 }));
    assert!(at(&wb, "s1").is_none());
    assert!(at(&wb, "s5").is_some());
}

#[test]
fn shapes_of_other_programs() {
    // A drawing as another program writes it: scheme colours, style references, no ids of ours.
    let wb = Workbook::new("en");
    let mut zip = crate::util::ZipIn::open(&io::xlsx::write(&{
        let mut w = wb;
        crate::ops::apply(&mut w, &[json!({ "op": "shapes", "sheet": 0, "set": [{ "id": "s1", "type": "shape", "shape": "rect", "x": 0.0, "y": 0.0, "w": 10.0, "h": 10.0 }] })]).unwrap();
        w
    }).unwrap()).unwrap();
    let anchor = |inner: &str| format!("<xdr:twoCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>6</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>{inner}<xdr:clientData/></xdr:twoCellAnchor>");
    let shape = r#"<xdr:sp macro="" textlink="$A$1"><xdr:nvSpPr><xdr:cNvPr id="2" name="Cloud 1" descr="sky"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></a:xfrm><a:prstGeom prst="cloud"><a:avLst/></a:prstGeom></xdr:spPr><xdr:style><a:lnRef idx="2"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent2"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></xdr:style><xdr:txBody><a:bodyPr rtlCol="0" anchor="t"/><a:lstStyle/><a:p><a:fld id="{8C1BE0A7-44F5-4F0C-9D0F-3D6E2A7E2E01}" type="TxLink"><a:rPr lang="en-US"/><a:t>x</a:t></a:fld></a:p></xdr:txBody></xdr:sp>"#;
    let xml = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">{}</xdr:wsDr>"#, anchor(shape));
    let mut out = crate::util::ZipOut::new();
    for name in zip.names() {
        let data = if name == "xl/drawings/drawing1.xml" { xml.clone().into_bytes() } else { zip.bytes(&name).unwrap() };
        out.add(&name, &data, false).unwrap();
    }
    let l = io::xlsx::read(&out.finish().unwrap()).unwrap();
    let sheet = &l.doc.sheets[0];
    let s = &sheet.shapes[0];
    assert_eq!((s.el.shape.as_deref(), s.el.alt.as_str(), s.text_link.as_str(), s.el.plain_text().as_str()), (Some("cloud"), "sky", "=$A$1", "x"));
    assert!((s.el.x - sheet.col_width(0) * PT).abs() < 0.1 && (s.el.w - sheet.col_width(0) * 2.0 * PT).abs() < 0.1, "{:?}", s.el);
    assert!(s.el.fill.is_some() && s.el.line.is_some(), "the style gives fill and outline");
}

#[test]
fn locked_sheets_keep_their_shapes() {
    let mut wb = book();
    wb.doc.sheet_mut(0).protection = Some(Default::default());
    let mut set = |id: &str| crate::ops::apply(&mut wb, &[json!({ "op": "shapes", "sheet": 0, "set": [{ "id": id, "type": "shape", "shape": "rect", "x": 1.0, "y": 1.0, "w": 10.0, "h": 10.0 }] })]);
    assert!(set("s1").is_err());
    assert!(set("s2").is_ok(), "the unlocked one");
}

#[test]
fn places() {
    let mut s = Sheet::new("S");
    s.hidden_cols.insert(1);
    let g = Grid::of(&s);
    let w = s.default_col_width;
    assert_eq!(g.cols().start(2), w);
    assert_eq!(g.cols().locate(w + 5.0), (2, 5.0));
    assert_eq!(g.cols().locate(5.0), (0, 5.0));
}

#[test]
fn objects_are_printed_on_their_pages() {
    let mut wb = book();
    wb.doc.sheet_mut(0).page.title_rows = Some((0, 0));
    // Far below the cells: there is a page for it.
    crate::ops::apply(&mut wb, &[json!({ "op": "shapes", "sheet": 0, "set": [{ "id": "far", "type": "shape", "shape": "rect", "x": 40.0, "y": 1500.0, "w": 60.0, "h": 30.0 }] })]).unwrap();
    let sheet = &wb.doc.sheets[0];
    let pages = crate::pagesetup::layout(sheet).pages;
    assert!(pages.len() >= 3, "{pages:?}");
    let over = [
        crate::pagesetup::Over { sheet: 0, x: 53.0, y: 2000.0, w: 80.0, h: 40.0, html: "<b>FAR</b>".into() },
        crate::pagesetup::Over { sheet: 0, x: 0.0, y: 0.0, w: 30.0, h: 10.0, html: "<b>TITLE</b>".into() },
    ];
    let html = crate::pagesetup::print_html(&wb, &[0], "f", None, &over, &[]);
    assert_eq!(html.matches("<b>FAR</b>").count(), 1);
    assert_eq!(html.matches("<b>TITLE</b>").count(), pages.iter().filter(|p| p.c1 == 0).count(), "title rows repeat what is over them");
    let last = html.rfind("<b>FAR</b>").unwrap();
    assert!(html[..last].matches("<section").count() > 1);
    wb.doc.sheet_mut(0).page.draft = true;
    assert!(!crate::pagesetup::print_html(&wb, &[0], "f", None, &over, &[]).contains("FAR"), "a draft leaves them out");
}

/// A picture in a cell stays in its cell in every format that has them.
#[test]
fn pictures_in_cells() {
    let mut wb = Workbook::new("en");
    crate::ops::apply(&mut wb, json!([
        { "op": "cellImage", "sheet": 0, "r": 1, "c": 1, "src": PNG, "alt": "a dot & more" },
        { "op": "cellImage", "sheet": 0, "r": 3, "c": 1, "src": PNG },
        { "op": "set", "sheet": 0, "r": 4, "c": 1, "input": "text" }
    ]).as_array().unwrap()).unwrap();
    let want = |r: u32| crate::value::image_parts(&wb.doc.sheets[0].get(r, 1).unwrap().input).unwrap();
    assert_eq!(want(1).alt, "a dot & more");
    let check = |doc: &crate::model::Doc, name: &str| {
        for r in [1, 3] {
            let cell = doc.sheets[0].get(r, 1).unwrap_or_else(|| panic!("{name}: no cell"));
            let got = crate::value::image_parts(&cell.input).unwrap_or_else(|| panic!("{name}: {:?}", cell.value));
            assert_eq!(got, want(r), "{name}");
        }
        assert_eq!(doc.sheets[0].value(4, 1), &crate::value::Value::Str("text".into()), "{name}");
        assert!(doc.sheets[0].images.is_empty(), "{name}");
    };
    let bytes = io::xlsx::write(&wb).unwrap();
    let zip = crate::util::ZipIn::open(&bytes).unwrap();
    for p in ["xl/metadata.xml", "xl/richData/richValueRel.xml", "xl/richData/_rels/richValueRel.xml.rels", "xl/media/cellImage1.png"] {
        assert!(zip.has(p), "{p}");
    }
    check(&io::xlsx::read(&bytes).unwrap().doc, "xlsx");
    check(&io::ods::read(&io::ods::write(&wb).unwrap()).unwrap().doc, "ods");
    check(&crate::json::load(&crate::json::save(&wb), "en").unwrap().doc, "json");
    // The older format has no pictures in cells: other programs find it over the cell, this one in it.
    let bytes = io::xls_write::write(&wb).unwrap();
    check(&io::xls_read::read(&bytes).unwrap().doc, "xls");
    let old = io::xls_read::read_plain(&bytes).unwrap().doc;
    assert_eq!(old.sheets[0].images.len(), 2);
    assert!(old.sheets[0].get(1, 1).is_none_or(|c| c.value.is_empty()));
}

#[test]
fn objects_follow_cells_moved_in_a_part_of_the_sheet() {
    let mut wb = Workbook::new("en");
    let chart = |id: &str, x: f64, y: f64| json!({"op":"chart","sheet":0,"id":id,"chart":{"id":id,"type":"column","title":"","data":"A1:B3","legend":"right","x":x,"y":y,"w":100.0,"h":44.0}});
    crate::ops::apply(&mut wb, &[chart("in", 80.0, 66.0), chart("out", 400.0, 66.0)]).unwrap();
    let at = |wb: &Workbook, id: &str| wb.doc.sheets[0].charts.iter().find(|c| c.id == id).map(|c| (c.x, c.y, c.h));
    let (a, b) = (at(&wb, "in").unwrap(), at(&wb, "out").unwrap());
    crate::ops::apply(&mut wb, &[json!({"op":"insertCells","sheet":0,"range":"A2:D3","shift":"down"})]).unwrap();
    assert_eq!(at(&wb, "in").unwrap(), (a.0, a.1 + 44.0, a.2));
    assert_eq!(at(&wb, "out").unwrap(), b);
    // A band it is only partly in does not take it along.
    crate::ops::apply(&mut wb, &[json!({"op":"insertCells","sheet":0,"range":"A2:B3","shift":"down"})]).unwrap();
    assert_eq!(at(&wb, "in").unwrap().1, a.1 + 44.0);
    crate::ops::apply(&mut wb, &[json!({"op":"deleteCells","sheet":0,"range":"A2:D3","shift":"up"})]).unwrap();
    assert_eq!(at(&wb, "in").unwrap(), a);
    crate::ops::apply(&mut wb, &[json!({"op":"insertCells","sheet":0,"range":"A1:A20","shift":"right"})]).unwrap();
    assert_eq!(at(&wb, "in").unwrap(), (a.0 + 72.0, a.1, a.2));
}

#[test]
fn shapes_far_down_stay_with_their_cells_in_ods() {
    let mut wb = Workbook::new("en");
    let y = 22.0 * 60_000.0 * 0.75;
    crate::ops::apply(&mut wb, &[json!({"op":"shapes","sheet":0,"set":[{"id":"s1","type":"shape","shape":"rect","x":60.0,"y":y,"w":90.0,"h":40.0,"rot":0}]})]).unwrap();
    crate::ops::apply(&mut wb, &[json!({"op":"set","sheet":0,"r":70000,"c":0,"input":"end"})]).unwrap();
    let bytes = crate::io::ods::write(&wb).unwrap();
    assert!(bytes.len() < 60_000, "{}", bytes.len());
    let back = crate::io::ods::read(&bytes).unwrap().doc;
    let s = &back.sheets[0];
    assert_eq!(s.value(70_000, 0), &crate::value::Value::Str("end".into()));
    assert!((s.shapes[0].el.y - y).abs() < 1.0, "{}", s.shapes[0].el.y);
}
