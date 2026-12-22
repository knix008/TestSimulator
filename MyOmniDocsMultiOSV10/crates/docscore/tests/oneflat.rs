//! The one-file and other added forms: flat ODF (.fodt), flat OPC and 2003 XML (.xml), HWPML (.hml),
//! HWP templates (.hwt), web archives (.mht), text in other encodings and the document's theme.

use docscore::model::*;
use docscore::{detect, export, import, Kind};

fn sample() -> Document {
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
    let html = format!(
        r#"<h1>Chapter One</h1>
<p>Plain <b>bold</b> <i>italic</i> <span style="color:#c00000">red</span> 한글 텍스트</p>
<ul><li>apple</li><li>banana</li></ul>
<table data-borders="grid"><tr><td>Name</td><td>Value</td></tr><tr><td>a</td><td>1</td></tr></table>
<p><img src="{png}" alt="dot" style="width:20pt;height:20pt"></p>
<p>Last line.</p>"#
    );
    let mut doc = docscore::from_html(&html);
    doc.meta.title = "One File".into();
    doc
}

fn has_picture(doc: &Document) -> bool {
    serde_json::to_string(doc).unwrap().contains("data:image/png")
}

fn check(format: &str, name: &str, kind: Kind) {
    let doc = sample();
    let bytes = export(&doc, format).unwrap();
    assert_eq!(detect(name, &bytes), kind, "{format}");
    // Sniffed from the contents, whatever the name says.
    assert_eq!(detect("file.bin", &bytes), kind, "{format} by contents");
    let back = import(name, &bytes).unwrap();
    let text = back.plain_text();
    for want in ["Chapter One", "bold", "한글 텍스트", "apple", "Value", "Last line."] {
        assert!(text.contains(want), "{format}: {want} in {text}");
    }
    assert!(back.paragraphs().iter().any(|p| p.style == "h1"), "{format}: heading");
    assert!(back.blocks.iter().any(|b| matches!(b, Block::Table(_))), "{format}: table");
    assert!(has_picture(&back), "{format}: picture");
    let json = serde_json::to_string(&back).unwrap();
    assert!(json.contains("\"bold\":true") && json.contains("#c00000"), "{format}: marks");
}

#[test]
fn flat_odf_goes_there_and_back() {
    check("fodt", "a.fodt", Kind::Odt);
    let bytes = export(&sample(), "fodt").unwrap();
    let text = String::from_utf8(bytes).unwrap();
    assert!(text.contains("office:document") && text.contains("office:binary-data"));
}

#[test]
fn flat_opc_goes_there_and_back() {
    check("flatxml", "a.xml", Kind::Docx);
    let text = String::from_utf8(export(&sample(), "flatxml").unwrap()).unwrap();
    assert!(text.contains("pkg:package") && text.contains("pkg:binaryData"));
}

#[test]
fn xml_2003_goes_there_and_back() {
    check("wordxml", "a.xml", Kind::Docx);
    let text = String::from_utf8(export(&sample(), "wordxml").unwrap()).unwrap();
    assert!(text.contains("w:wordDocument") && text.contains("w:binData"));
}

#[test]
fn hwpml_goes_there_and_back() {
    check("hml", "a.hml", Kind::Hwp);
}

#[test]
fn hwp_template_is_an_hwp_file() {
    let bytes = export(&sample(), "hwt").unwrap();
    assert_eq!(detect("a.hwt", &bytes), Kind::Hwp);
    let back = import("a.hwt", &bytes).unwrap();
    assert!(back.plain_text().contains("Chapter One"));
}

#[test]
fn web_archive_goes_there_and_back() {
    check("mht", "a.mht", Kind::Html);
    let text = String::from_utf8(export(&sample(), "mht").unwrap()).unwrap();
    assert!(text.contains("multipart/related") && !text.contains("data:image/png"));
}

#[test]
fn text_in_another_encoding() {
    let doc = sample();
    let reply = docscore::api::call("exportText", &serde_json::json!({ "doc": doc, "encoding": "euc-kr", "bom": false, "eol": "lf" })).unwrap();
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(reply["data"].as_str().unwrap()).unwrap();
    let (text, _, bad) = encoding_rs::EUC_KR.decode(&bytes);
    assert!(!bad && text.contains("한글 텍스트") && !text.contains('\r'));
    let reply = docscore::api::call("exportText", &serde_json::json!({ "doc": doc, "encoding": "utf-16le", "bom": true })).unwrap();
    let bytes = base64::engine::general_purpose::STANDARD.decode(reply["data"].as_str().unwrap()).unwrap();
    assert_eq!(&bytes[..2], &[0xFF, 0xFE]);
}

#[test]
fn the_theme_is_kept_in_a_package() {
    let mut doc = sample();
    let mut theme = docscore::theme::DocTheme::standard();
    theme.name = "Sea".into();
    theme.colors.insert("accent1".into(), "#117799".into());
    theme.fonts.minor = "함초롬바탕".into();
    theme.effects = "glow".into();
    doc.look.x.theme = Some(theme.clone());
    let back = import("a.docx", &export(&doc, "docx").unwrap()).unwrap();
    assert_eq!(back.look.x.theme.as_ref(), Some(&theme));
    // And through a theme file.
    let file = docscore::api::call("themeFile", &serde_json::json!({ "theme": theme })).unwrap();
    let read = docscore::api::call("themeRead", &serde_json::json!({ "data": file })).unwrap();
    assert_eq!(read["colors"]["accent1"], "#117799");
}
