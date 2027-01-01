//! Files embedded in a document: written as each format's own objects, read from other programs' files,
//! and given back unchanged.

use docscore::embedded;
use docscore::model::*;
use docscore::util::{ZipIn, ZipOut};
use std::io::{Cursor, Read};

const FORMATS: [&str; 4] = ["docx", "odt", "rtf", "doc"];

fn book() -> Vec<u8> {
    let mut zip = ZipOut::new();
    zip.add_text("[Content_Types].xml", r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>"#).unwrap();
    zip.add_text("xl/workbook.xml", "<workbook/>").unwrap();
    zip.finish().unwrap()
}

fn old_document() -> Vec<u8> {
    docscore::export(&Document { blocks: vec![Block::para("p", "inside")], ..Document::new() }, "doc").unwrap()
}

fn files() -> Vec<(&'static str, Vec<u8>, &'static str)> {
    vec![
        ("메모 1.txt", b"hello".to_vec(), "Package"),
        ("sales.xlsx", book(), "Excel.Sheet.12"),
        ("old.doc", old_document(), "Word.Document.8"),
        ("text.odt", docscore::export(&Document { blocks: vec![Block::para("p", "inside")], ..Document::new() }, "odt").unwrap(), "Package"),
    ]
}

fn document(images: Vec<Image>) -> Document {
    let mut inlines = vec![Inline::text("a ")];
    inlines.extend(images.into_iter().map(Inline::Image));
    inlines.push(Inline::text(" b"));
    Document { blocks: vec![Block::Paragraph(Paragraph { inlines, ..Paragraph::text("p", "") })], ..Document::new() }
}

fn images(doc: &Document) -> Vec<Image> {
    let mut out = Vec::new();
    let mut doc = doc.clone();
    doc.for_each_inline_mut(&mut |i| if let Inline::Image(i) = i { out.push(i.clone()) });
    out
}

fn words(doc: &Document, format: &str) -> Document {
    docscore::import(&format!("a.{format}"), &docscore::export_words(doc, format).unwrap()).unwrap()
}

#[test]
fn every_file_comes_out_of_every_format() {
    let all = files();
    let doc = document(all.iter().map(|(name, data, _)| embedded::picture(name, data).unwrap()).collect());
    for format in FORMATS {
        for (how, back) in [("words", words(&doc, format)), ("whole", docscore::import(&format!("a.{format}"), &docscore::export(&doc, format).unwrap()).unwrap())] {
            let found = images(&back);
            assert_eq!(found.len(), all.len(), "{format} {how}: {found:?}");
            for (image, (name, data, prog)) in found.iter().zip(&all) {
                let e = embedded::of(image).unwrap_or_else(|| panic!("{format} {how}: {name} is no object"));
                assert_eq!((e.name(), e.prog.as_str()), (*name, *prog), "{format} {how}");
                assert!((image.width - 36.0).abs() < 0.2 && image.alt == *name, "{format} {how}: {} {}", image.width, image.alt);
                let got = &e.file.as_ref().unwrap().1;
                if *name == "text.odt" {
                    let text = docscore::import("a.odt", got).unwrap();
                    assert_eq!(text.blocks, vec![Block::para("p", "inside")], "{format} {how}");
                } else if *name == "old.doc" {
                    assert_eq!(docscore::import("a.doc", got).unwrap().blocks, vec![Block::para("p", "inside")], "{format} {how}");
                } else {
                    assert!(got == data, "{format} {how}: {name}: {} bytes of {}", got.len(), data.len());
                }
            }
            if how == "whole" {
                assert!(found.iter().all(|i| i.fx.obj.as_ref().unwrap().as_icon), "{format}");
            }
        }
    }
}

#[test]
fn the_files_have_the_objects_of_the_format() {
    let all = files();
    let doc = document(all.iter().map(|(name, data, _)| embedded::picture(name, data).unwrap()).collect());
    // .docx: office files are parts as they are, others are storages.
    let mut zip = ZipIn::open(&docscore::export_words(&doc, "docx").unwrap()).unwrap();
    assert!(zip.bytes("word/embeddings/file2.xlsx").unwrap() == book());
    assert!(zip.has("word/embeddings/oleObject1.bin") && zip.has("word/embeddings/oleObject3.bin"), "{:?}", zip.names());
    let text = zip.text("word/document.xml").unwrap();
    assert_eq!(text.matches("<o:OLEObject ").count(), 4);
    assert!(text.contains(r#"ProgID="Excel.Sheet.12" ShapeID="_x0000_i1026" DrawAspect="Icon""#), "{text}");
    let types = zip.text("[Content_Types].xml").unwrap();
    assert!(types.contains(r#"Extension="bin""#) && types.contains("/word/embeddings/file2.xlsx"), "{types}");
    let rels = zip.text("word/_rels/document.xml.rels").unwrap();
    assert!(rels.contains(r#"relationships/package" Target="embeddings/file2.xlsx""#) && rels.contains(r#"relationships/oleObject" Target="embeddings/oleObject1.bin""#), "{rels}");
    // .odt: a storage, and an OpenDocument file as a folder of its parts.
    let mut zip = ZipIn::open(&docscore::export_words(&doc, "odt").unwrap()).unwrap();
    assert!(zip.has("Embedded 1") && zip.has("Embedded 4/content.xml"), "{:?}", zip.names());
    let text = zip.text("content.xml").unwrap();
    assert_eq!((text.matches("<draw:object-ole ").count(), text.matches("<draw:object ").count()), (3, 1));
    assert!(zip.text("META-INF/manifest.xml").unwrap().contains(r#"manifest:full-path="Embedded 4/" manifest:media-type="application/vnd.oasis.opendocument.text""#));
    // .rtf: an object with its data and its picture.
    let text = String::from_utf8(docscore::export_words(&doc, "rtf").unwrap()).unwrap();
    assert!(text.contains("{\\object\\objemb") && text.contains("{\\*\\objclass Excel.Sheet.12}") && text.contains("{\\result {\\pict"));
    // .doc: a storage in the pool of objects, with the class of its program.
    let bytes = docscore::export_words(&doc, "doc").unwrap();
    let mut file = cfb::CompoundFile::open(Cursor::new(bytes)).unwrap();
    let mut data = Vec::new();
    file.open_stream("/ObjectPool/_1700000001/Package").unwrap().read_to_end(&mut data).unwrap();
    assert!(data == book());
    assert_eq!(file.entry("/ObjectPool/_1700000001").unwrap().clsid().to_string(), "00020830-0000-0000-c000-000000000046");
    assert!(file.is_stream("/ObjectPool/_1700000001/\u{3}ObjInfo"));
}

/// An object this program knows nothing of, as another program put it in: its own kind, shown by a metafile.
#[test]
fn objects_of_other_programs_go_back_unchanged() {
    let mut c = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
    std::io::Write::write_all(&mut c.create_stream("/Drawing").unwrap(), b"lines and more lines").unwrap();
    c.create_storage("/Inner").unwrap();
    std::io::Write::write_all(&mut c.create_stream("/Inner/Part").unwrap(), &[7u8; 5000]).unwrap();
    c.flush().unwrap();
    let storage = c.into_inner().into_inner();
    let wmf = [&[1u8, 0, 9, 0, 0, 3][..], &[0x0c, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0], &[3, 0, 0, 0, 0, 0]].concat();
    let icon = embedded::icon();
    let (_, png) = docscore::util::parse_data_url(&icon).unwrap();
    for (preview, ext) in [(png, "png"), (wmf, "wmf")] {
        let mut zip = ZipOut::new();
        zip.add_text("[Content_Types].xml", r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>"#).unwrap();
        zip.add_text("_rels/.rels", r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#).unwrap();
        zip.add_text("word/_rels/document.xml.rels", &format!(r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.{ext}"/><Relationship Id="r3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject1.bin"/></Relationships>"#)).unwrap();
        zip.add_text("word/document.xml", r##"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>x</w:t></w:r><w:r><w:object><v:shape id="s1" style="width:120pt;height:60pt" o:ole=""><v:imagedata r:id="r2" o:title=""/></v:shape><o:OLEObject Type="Embed" ProgID="Plan.Sheet.3" ShapeID="s1" DrawAspect="Content" ObjectID="_1" r:id="r3"/></w:object></w:r></w:p></w:body></w:document>"##).unwrap();
        zip.add("word/embeddings/oleObject1.bin", &storage, false).unwrap();
        zip.add(&format!("word/media/image1.{ext}"), &preview, false).unwrap();
        let doc = docscore::import("a.docx", &zip.finish().unwrap()).unwrap();
        let first = images(&doc);
        assert_eq!((first.len(), first[0].width, first[0].height), (1, 120.0, 60.0), "{ext}");
        let e = embedded::of(&first[0]).unwrap();
        assert!(e.storage == storage && e.prog == "Plan.Sheet.3" && e.file.is_none() && !e.as_icon, "{ext}: {}", e.prog);
        // Through the editor's markup, then back into the file.
        let doc = docscore::from_html(&docscore::to_html(&doc));
        let bytes = docscore::export_words(&doc, "docx").unwrap();
        let mut zip = ZipIn::open(&bytes).unwrap();
        assert!(zip.bytes("word/embeddings/oleObject1.bin").unwrap() == storage, "{ext}");
        assert!(zip.text("word/document.xml").unwrap().contains(r#"ProgID="Plan.Sheet.3""#));
        if ext == "wmf" && zip.names().iter().any(|n| n.ends_with(".wmf")) {
            let name = zip.names().into_iter().find(|n| n.ends_with(".wmf")).unwrap();
            assert!(zip.bytes(&name).unwrap() == preview, "its picture too");
        }
        // And through the other formats.
        for format in FORMATS {
            let back = words(&doc, format);
            let e = embedded::of(&images(&back)[0]).unwrap_or_else(|| panic!("{format} {ext}"));
            assert_eq!((e.prog.as_str() == "Plan.Sheet.3") || format == "odt", true, "{format} {}", e.prog);
            let mut c = cfb::CompoundFile::open(Cursor::new(e.storage.clone())).unwrap();
            let mut data = Vec::new();
            c.open_stream("/Inner/Part").unwrap().read_to_end(&mut data).unwrap();
            assert_eq!(data, [7u8; 5000], "{format} {ext}");
            assert!(format == "doc" || e.storage == storage, "{format} {ext}: the same bytes");
        }
    }
}

/// Older documents have the file in a link: the formats get an object with the words after it.
#[test]
fn a_link_with_a_file_in_it_becomes_an_object() {
    let doc = docscore::from_html(r#"<p>see <a href="data:application/octet-stream;name=%EB%A9%94%EB%AA%A8.txt;base64,aGVsbG8=">📎 메모.txt</a> here</p>"#);
    for format in FORMATS {
        let back = docscore::import(&format!("a.{format}"), &docscore::export(&doc, format).unwrap()).unwrap();
        let found = images(&back);
        let e = embedded::of(&found[0]).unwrap();
        assert_eq!(e.file, Some(("메모.txt".into(), b"hello".to_vec())), "{format}");
        let Block::Paragraph(p) = &back.blocks[0] else { panic!() };
        assert_eq!(p.plain().replace("  ", " "), "see 메모.txt here", "{format}");
    }
}

#[test]
fn the_window_gets_files_in_and_out() {
    let image = docscore::api::call("embedFile", &serde_json::json!({ "name": "a b.txt", "data": "aGVsbG8=" })).unwrap();
    assert!(image["src"].as_str().unwrap().starts_with("data:image/png"));
    let file = docscore::api::call("embeddedFile", &serde_json::json!({ "image": image })).unwrap();
    assert_eq!(file, serde_json::json!({ "name": "a b.txt", "data": "aGVsbG8=" }));
    assert!(docscore::api::call("embeddedFile", &serde_json::json!({ "image": {} })).unwrap().is_null());
}
