//! Files put on sheets as objects, in every format that has them.

use super::{ods, xls_read, xls_write, xlsb, xlsx, Loaded};
use crate::model::Doc;
use crate::shapes::Shape;
use crate::Workbook;
use slidecore::model::{El, MediaInfo};

const DOT: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";


fn object(id: &str, x: f64, y: f64, file: &str, data: &[u8], poster: Option<&str>) -> Shape {
    let mut el = El::new("object", x, y, 90.0, 60.0);
    (el.id, el.name, el.file) = (id.into(), file.into(), file.into());
    el.src = Some(format!("data:application/octet-stream;base64,{}", slidecore::util::b64_encode(data)));
    el.media = Some(MediaInfo { kind: "object".into(), poster: poster.map(String::from), ..Default::default() });
    Shape { el, ..Default::default() }
}

/// A workbook with files of each kind, a note, a shape between them and one in a group.
fn book() -> Workbook {
    let mut inner = Workbook::new("en");
    inner.doc.sheet_mut(0).cell_mut(0, 0).input = "in".into();
    let inner_xlsx = xlsx::write(&inner).unwrap();
    let inner_xls = xls_write::write(&inner).unwrap();
    let mut wb = Workbook::new("en");
    let s = wb.doc.sheet_mut(0);
    s.cell_mut(1, 1).note = Some(crate::model::Note { author: "a".into(), text: "note".into() });
    let mut group = Shape { el: El::new("group", 300.0, 300.0, 200.0, 100.0), ..Default::default() };
    (group.el.id, group.el.name) = ("g".into(), "Group 1".into());
    let mut box_ = El::new("shape", 300.0, 300.0, 50.0, 50.0);
    (box_.id, box_.name, box_.shape) = ("b".into(), "Box".into(), Some("rect".into()));
    group.el.children = vec![box_.clone(), object("in", 400.0, 320.0, "inside.txt", b"inside", None).el];
    let mut plain = Shape { el: box_, ..Default::default() };
    (plain.el.id, plain.el.name, plain.el.x) = ("p".into(), "Plain".into(), 10.0);
    let mut first = object("a", 30.0, 30.0, "보고서 1.txt", "안녕".as_bytes(), Some(DOT));
    first.el.alt = "A report & more".into();
    first.el.link = Some("#macro=Show".into());
    let mut second = object("x", 130.0, 30.0, "sales.xlsx", &inner_xlsx, None);
    second.anchor = "oneCell".into();
    let mut third = object("y", 230.0, 30.0, "old.xls", &inner_xls, None);
    (third.anchor, third.no_print, third.unlocked) = ("absolute".into(), true, true);
    s.shapes = vec![first, plain, second, third, group];
    wb
}

fn files(d: &Doc) -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    for s in &d.sheets[0].shapes {
        s.el.walk(&mut |e| {
            if e.kind == "object" {
                out.push((e.file.clone(), crate::util::parse_data_url(e.src.as_deref().unwrap_or("")).map(|x| x.1).unwrap_or_default()));
            }
        });
    }
    out.sort();
    out
}

/// Files as they are in the model; an old workbook gets the class of its kind in its storage.
fn same(got: &Doc, want: &Doc, what: &str) {
    let (got, want) = (files(got), files(want));
    assert_eq!(got.iter().map(|f| &f.0).collect::<Vec<_>>(), want.iter().map(|f| &f.0).collect::<Vec<_>>(), "{what}");
    for (g, w) in got.iter().zip(&want) {
        if w.0.ends_with(".xls") {
            let inner = xls_read::read(&g.1).unwrap();
            assert_eq!(inner.doc.sheets[0].get(0, 0).unwrap().input, "in", "{what}");
        } else {
            assert!(g.1 == w.1, "{what}: {} is another file", w.0);
        }
    }
}

fn by<'a>(d: &'a Loaded, file: &str) -> &'a Shape {
    d.doc.sheets[0].shapes.iter().find(|s| s.el.file == file).unwrap_or_else(|| panic!("{file} is missing"))
}

#[test]
fn objects_in_xlsx() {
    let wb = book();
    let bytes = xlsx::write(&wb).unwrap();
    let back = xlsx::read(&bytes).unwrap();
    same(&back.doc, &wb.doc, "xlsx");
    let order: Vec<&str> = back.doc.sheets[0].shapes.iter().map(|s| s.el.name.as_str()).collect();
    assert_eq!(order, ["보고서 1.txt", "Plain", "sales.xlsx", "old.xls", "Group 1", "inside.txt"], "the order is kept, an object of a group stands after it");
    for (file, want) in [("보고서 1.txt", &wb.doc.sheets[0].shapes[0]), ("sales.xlsx", &wb.doc.sheets[0].shapes[2]), ("old.xls", &wb.doc.sheets[0].shapes[3])] {
        let got = by(&back, file);
        for (a, b) in [(got.el.x, want.el.x), (got.el.y, want.el.y), (got.el.w, want.el.w), (got.el.h, want.el.h)] {
            assert!((a - b).abs() < 0.1, "{file}: {a} for {b}");
        }
        assert_eq!((&got.anchor, got.no_print, got.unlocked, &got.el.alt, &got.el.link), (&want.anchor, want.no_print, want.unlocked, &want.el.alt, &want.el.link), "{file}");
        assert_eq!(got.el.media, want.el.media, "{file}: its picture");
    }
    assert_eq!(back.doc.sheets[0].get(1, 1).unwrap().note.as_ref().unwrap().text, "note");
    // Again, with nothing more or less.
    let again = xlsx::read(&xlsx::write(&Workbook::from_doc(back.doc.clone(), back.styles.clone(), "en")).unwrap()).unwrap();
    assert_eq!(again.doc.sheets[0].shapes, back.doc.sheets[0].shapes);
    // The parts are named, typed and tied together.
    let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
    let names = zip.names();
    assert_eq!(names.iter().filter(|n| n.starts_with("xl/embeddings/")).count(), 4);
    let sheet = zip.text("xl/worksheets/sheet1.xml").unwrap();
    let (legacy, list) = (sheet.find("<legacyDrawing ").unwrap(), sheet.find("<oleObjects>").unwrap());
    assert!(legacy < list && !sheet.contains("<tableParts"), "the objects come after the old drawing");
    for p in ["progId=\"Package\"", "progId=\"Excel.Sheet.12\"", "progId=\"Excel.Sheet.8\"", "macro=\"[0]!Show\""] {
        assert!(sheet.contains(p), "{p}");
    }
    let vml = zip.text("xl/drawings/vmlDrawing1.vml").unwrap();
    let drawing = zip.text("xl/drawings/drawing1.xml").unwrap();
    crate::util::parse_xml(&vml).unwrap();
    crate::util::parse_xml(&drawing).unwrap();
    let mut ids: Vec<&str> = sheet.split("shapeId=\"").skip(1).filter_map(|t| t.split('"').next()).collect();
    ids.dedup();
    for id in &ids {
        assert!(vml.contains(&format!("id=\"_x0000_s{id}\"")) && drawing.contains(&format!("spid=\"_x0000_s{id}\"")), "shape {id}");
    }
}

#[test]
fn objects_by_their_old_shapes() {
    // A file without the newer elements: the place and the picture are the old shape's.
    let wb = book();
    let mut zip = crate::util::ZipIn::open(&xlsx::write(&wb).unwrap()).unwrap();
    let mut out = crate::util::ZipOut::new();
    let names: Vec<String> = zip.names().iter().map(|n| n.to_string()).collect();
    for n in names {
        let mut b = zip.bytes(&n).unwrap();
        if n == "xl/worksheets/sheet1.xml" {
            let t = String::from_utf8(b).unwrap();
            let mut s = String::new();
            for (i, p) in t.split("<mc:AlternateContent").enumerate() {
                match p.split_once("<mc:Fallback>").filter(|_| i > 0) {
                    Some((_, f)) => s.push_str(&f.replace("</mc:Fallback></mc:AlternateContent>", "")),
                    None => s.push_str(p),
                }
            }
            b = s.into_bytes();
        } else if n == "xl/drawings/drawing1.xml" {
            b = format!("<xdr:wsDr xmlns:xdr=\"{}\"/>", super::xlsx::NS_XDR).into_bytes();
        }
        out.add(&n, &b, false).unwrap();
    }
    let back = xlsx::read(&out.finish().unwrap()).unwrap();
    let shapes = &back.doc.sheets[0].shapes;
    assert_eq!(shapes.iter().map(|s| s.el.file.as_str()).collect::<Vec<_>>(), ["보고서 1.txt", "sales.xlsx", "old.xls", "inside.txt"]);
    assert_eq!(shapes[0].el.media, wb.doc.sheets[0].shapes[0].el.media);
    assert!((shapes[1].el.x - 130.0).abs() < 1.0 && (shapes[1].el.w - 90.0).abs() < 1.0, "{:?}", shapes[1].el);
}

#[test]
fn objects_in_xls() {
    let wb = book();
    let bytes = xls_write::write(&wb).unwrap();
    // With our own stream everything is as it was; without it what the format says.
    let full = xls_read::read(&bytes).unwrap();
    assert_eq!(full.doc.sheets[0].shapes, wb.doc.sheets[0].shapes);
    let plain = xls_read::read_plain(&bytes).unwrap();
    let mut names: Vec<String> = files(&plain.doc).into_iter().map(|f| f.0).collect();
    names.sort();
    assert_eq!(names, ["inside.txt", "old.xls", "sales.xlsx", "보고서 1.txt"]);
    let first = by(&plain, "보고서 1.txt");
    assert!((first.el.x - 30.0).abs() < 1.0 && (first.el.h - 60.0).abs() < 1.0, "{:?}", first.el);
    assert_eq!(first.el.media, wb.doc.sheets[0].shapes[0].el.media);
    assert_eq!(by(&plain, "sales.xlsx").el.media.as_ref().unwrap().poster, None, "a label made for the file is no picture");
    // The workbook's own stream is found before that of the workbook in it.
    let c = cfb::CompoundFile::open(std::io::Cursor::new(&bytes[..])).unwrap();
    assert!(c.is_storage("/MBD00000001") && c.is_stream("/MBD00000001/\u{1}Ole10Native") && c.is_stream("/MBD00000003/Workbook") && c.is_stream("/MBD00000002/Package"));
    assert_eq!(c.entry("/MBD00000003").unwrap().clsid().to_string(), "00020820-0000-0000-c000-000000000046");
    // The files are there once, not again in our own stream.
    let own = super::xls_lite::cfb_stream(&bytes, &[super::xls_extras::STREAM]).unwrap_or_default();
    assert!(own.len() < 6000, "{} bytes of our own", own.len());
}

#[test]
fn objects_in_the_other_formats() {
    let wb = book();
    let b = ods::write(&wb).unwrap();
    let back = ods::read(&b).unwrap();
    assert_eq!(files(&back.doc), files(&wb.doc), "ods");
    assert_eq!(back.doc.sheets[0].shapes[0].el.alt, "A report & more");
    let mut zip = crate::util::ZipIn::open(&b).unwrap();
    assert_eq!(zip.names().iter().filter(|n| n.starts_with("Package ")).count(), 4);
    let m = zip.text("META-INF/manifest.xml").unwrap();
    assert!(m.contains("\"Package 1\"") && m.contains("oleobject"));
    let flat = super::ods_flat::write(&wb).unwrap();
    assert_eq!(files(&super::ods_flat::read(&flat).unwrap().doc), files(&wb.doc), "fods");
    let b = xlsb::write(&wb).unwrap();
    same(&xlsb::read(&b).unwrap().doc, &wb.doc, "xlsb");
}

#[test]
fn an_object_of_an_unknown_kind_stays_what_it_is() {
    use std::io::{Cursor, Write};
    let mut c = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
    c.create_stream("/Equation Native").unwrap().write_all(b"formula").unwrap();
    c.create_storage("/Inner").unwrap();
    c.create_stream("/Inner/More").unwrap().write_all(b"more").unwrap();
    c.flush().unwrap();
    let storage = c.into_inner().into_inner();
    let mut wb = Workbook::new("en");
    wb.doc.sheet_mut(0).shapes = vec![object("e", 10.0, 10.0, "Equation.3.ole", &storage, Some(DOT))];
    let back = xlsx::read(&xlsx::write(&wb).unwrap()).unwrap();
    assert_eq!(files(&back.doc), files(&wb.doc));
    let back = xls_read::read_plain(&xls_write::write(&wb).unwrap()).unwrap();
    assert_eq!(files(&back.doc)[0].0, "Equation.3.ole");
    let mut c = cfb::CompoundFile::open(Cursor::new(files(&back.doc)[0].1.clone())).unwrap();
    let mut s = String::new();
    std::io::Read::read_to_string(&mut c.open_stream("/Inner/More").unwrap(), &mut s).unwrap();
    assert_eq!(s, "more");
}
