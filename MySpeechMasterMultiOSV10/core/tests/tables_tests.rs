//! package tables: native PPTX tables through PPTX (style GUID + options, ppt/tableStyles.xml,
//! spans / merges, per-side borders with dash and diagonals, margins, vertical text, anchor, bevels,
//! fills, table effects, baked showcase looks) and the embedded spreadsheet (XLSX) worksheet (oleObj + xlsx with
//! formulas) — this app's own files (stash) and what other programs sees (stash removed).

use myspeech_core::bundle::{self, Bundle};
use myspeech_core::{export_document, open_document};
use serde_json::{json, Value};

fn para(text: &str) -> Value {
    json!({ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.15, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": text, "size": 18 }] })
}
fn tb(text: &str, extra: Value) -> Value {
    let mut t = json!({ "paragraphs": [para(text)], "vAlign": "middle", "inset": { "l": 9.6, "t": 4.8, "r": 9.6, "b": 4.8 }, "autofit": "none", "wrap": true, "columns": 1 });
    if let (Some(o), Value::Object(e)) = (t.as_object_mut(), extra) {
        o.extend(e);
    }
    t
}
fn cell(text: &str, extra: Value) -> Value {
    let mut c = json!({ "text": tb(text, json!({})), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false });
    if let (Some(o), Value::Object(e)) = (c.as_object_mut(), extra) {
        o.extend(e);
    }
    c
}

fn table() -> Value {
    let red = json!({ "color": "#ff0000", "width": 4, "dash": "dash" });
    json!({ "id": "t1", "type": "table", "name": "T", "x": 100, "y": 100, "w": 600, "h": 160, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false,
        "cols": [200, 200, 200],
        "rows": [
            { "h": 40, "cells": [cell("A", json!({ "colSpan": 2 })), cell("", json!({ "merged": true })), cell("C", json!({}))] },
            { "h": 40, "cells": [cell("1", json!({ "rowSpan": 2 })), cell("2", json!({ "borders": { "b": red, "d1": { "color": "#0000ff", "width": 2, "dash": "solid" } }, "bevel": { "kind": "circle", "w": 4, "h": 4 } })), cell("3", json!({ "text": tb("3", json!({ "dir": "vert270", "vAlign": "bottom", "inset": { "l": 19.2, "t": 19.2, "r": 19.2, "b": 19.2 } })), "fill": { "type": "solid", "color": "#ffff00" } }))] },
            { "h": 40, "cells": [cell("", json!({ "merged": true })), cell("5", json!({ "borders": { "t": red, "l": { "color": "#000000", "width": 0, "dash": "solid" } } })), cell("6", json!({}))] },
            { "h": 40, "cells": [cell("x", json!({})), cell("y", json!({})), cell("z", json!({}))] }
        ],
        "style": { "styleId": "{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}", "header": true, "banded": true, "firstCol": false, "lastCol": true, "totalRow": true, "bandedCols": false, "headerRows": 2, "headerCols": 1, "footerRows": 1, "bandColor": null, "rules": [], "borderColor": "#bfc5cc", "borderWidth": 1, "accent": "theme:accent1" },
        "shadow": { "kind": "outer", "color": "#00000066", "blur": 8, "dx": 4, "dy": 4 },
        "_tblBake": [null, [null, { "fill": "#123456", "color": "#ffffff", "b": true }, null], null, null] })
}
fn sheet() -> Value {
    json!({ "id": "w1", "type": "worksheet", "name": "Sheet", "x": 100, "y": 400, "w": 300, "h": 90, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false,
        "cells": [["Item", "Q1", "Q2"], ["A", "10", "20"], ["Sum", "=SUM(B2:B2)", "=B3*2"]], "colW": [80, 72, 72], "rowH": [22, 22, 22],
        "fmt": { "B2": { "kind": "currency", "symbol": "$", "decimals": 2 } }, "look": { "A1": { "b": true } }, "fontSize": 11, "showGrid": true, "showHeaders": false,
        "_sheet": [[{ "v": "Item", "f": null }, { "v": "Q1", "f": null }, { "v": "Q2", "f": null }], [{ "v": "A", "f": null }, { "v": 10, "f": null }, { "v": 20, "f": null }], [{ "v": "Sum", "f": null }, { "v": 10, "f": "SUM(B2:B2)" }, { "v": 20, "f": "B3*2" }]] })
}
fn deck(els: Vec<Value>) -> Vec<u8> {
    let doc = json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "tables", "author": "", "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "t", "colors": { "bg": "#ffffff", "text": "#000000", "title": "#000000", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" }, "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] }, "sections": [],
        "slides": [{ "id": "s1", "layout": "blank", "background": null, "hidden": false, "hideMaster": false, "notes": "", "animations": [], "comments": [],
            "transition": { "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } }, "elements": els }],
        "media": {}, "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
    });
    bundle::encode(&Bundle { json: serde_json::to_string(&doc).unwrap(), media: vec![] })
}
fn strip(pptx: &[u8]) -> Vec<u8> {
    let z = myspeech_core::zip::read(pptx).unwrap();
    let mut w = myspeech_core::zip::ZipWriter::new();
    for (n, d) in &z.entries {
        if n.ends_with(".xml") {
            let mut s = String::from_utf8(d.clone()).unwrap();
            while let Some(i) = s.find("<p:ext uri=\"{6F7A1B52-3D9C-4E21-9A55-4D5953504545}\">") {
                let j = s[i..].find("</p:ext>").unwrap() + i + 8;
                s.replace_range(i..j, "");
            }
            w.add(n, s.replace("<p:extLst></p:extLst>", "").as_bytes(), true).unwrap();
        } else {
            w.add(n, d, false).unwrap();
        }
    }
    w.finish().unwrap()
}
fn doc_of(bundle_bytes: &[u8]) -> Value {
    let b = bundle::decode(bundle_bytes).unwrap();
    serde_json::from_str(&b.json).unwrap()
}
fn part(pptx: &[u8], name: &str) -> String {
    let z = myspeech_core::zip::read(pptx).unwrap();
    String::from_utf8(z.get(name).unwrap_or_else(|| panic!("no {name}")).to_vec()).unwrap()
}

#[test]
fn tables_native_xml_has_style_options_spans_borders_margins_and_bevels() {
    let pptx = export_document(&deck(vec![table()]), "pptx", None, b"").unwrap();
    let s = part(&pptx, "ppt/slides/slide1.xml");
    assert!(s.contains("<a:tblPr firstRow=\"1\" lastRow=\"1\" lastCol=\"1\" bandRow=\"1\">"), "{s}");
    assert!(s.contains("<a:tableStyleId>{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}</a:tableStyleId>"), "style GUID");
    assert!(s.contains("<a:effectLst><a:outerShdw"), "table shadow in tblPr");
    assert!(s.contains("<a:tc gridSpan=\"2\">") && s.contains("<a:tc hMerge=\"1\">") && s.contains("<a:tc rowSpan=\"2\">") && s.contains("<a:tc vMerge=\"1\">"), "spans");
    assert!(s.contains("<a:lnB w=\"38100\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:srgbClr val=\"FF0000\"/></a:solidFill><a:prstDash val=\"dash\"/>"), "dashed red bottom");
    assert!(s.contains("<a:lnTlToBr w=\"19050\""), "diagonal");
    assert!(s.contains("<a:lnL w=\"12700\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:noFill/></a:lnL>"), "no line = noFill");
    assert!(s.contains("marL=\"182880\" marR=\"182880\" marT=\"182880\" marB=\"182880\" vert=\"vert270\" anchor=\"b\""), "margins / vert / anchor");
    assert!(s.contains("<a:cell3D><a:bevel w=\"38100\" h=\"38100\" prst=\"circle\"/>"), "bevel");
    assert!(s.contains("<a:solidFill><a:srgbClr val=\"FFFF00\"/></a:solidFill></a:tcPr>"), "explicit fill");
    assert!(s.contains("<a:solidFill><a:srgbClr val=\"123456\"/></a:solidFill></a:tcPr>"), "baked showcase fill");
    let ts = part(&pptx, "ppt/tableStyles.xml");
    assert!(ts.contains("<a:tblStyle styleId=\"{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}\" styleName=\"Dark Style 2 - Accent 1/Accent 2\">"), "style definition: {}", &ts[..ts.len().min(400)]);
}

#[test]
fn tables_round_trip_natively_without_the_stash() {
    let pptx = export_document(&deck(vec![table()]), "pptx", None, b"").unwrap();
    // own file: exact through the stash (but no export-only fields)
    let d = doc_of(&open_document(&pptx, None).unwrap());
    let t = &d["slides"][0]["elements"][0];
    assert_eq!(t["id"], "t1");
    assert_eq!(t["style"]["headerRows"], 2);
    assert!(t.get("_tblBake").is_none(), "bake is export only");
    // the native view
    let d = doc_of(&open_document(&strip(&pptx), None).unwrap());
    let t = d["slides"][0]["elements"].as_array().unwrap().iter().find(|e| e["type"] == "table").unwrap();
    let st = &t["style"];
    assert_eq!(st["styleId"], "{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}");
    assert_eq!((st["header"].as_bool(), st["totalRow"].as_bool(), st["lastCol"].as_bool(), st["banded"].as_bool(), st["firstCol"].as_bool()), (Some(true), Some(true), Some(true), Some(true), Some(false)));
    let c = |r: usize, k: usize| &t["rows"][r]["cells"][k];
    assert_eq!(c(0, 0)["colSpan"], 2.0);
    assert_eq!(c(0, 1)["merged"], true);
    assert_eq!(c(1, 0)["rowSpan"], 2.0);
    assert_eq!(c(2, 0)["merged"], true);
    assert_eq!(c(1, 1)["borders"]["b"], json!({ "color": "#ff0000", "width": 4.0, "dash": "dash" }));
    assert_eq!(c(1, 1)["borders"]["d1"]["width"], 2.0);
    assert_eq!(c(2, 1)["borders"]["l"]["width"], 0.0);
    assert_eq!(c(1, 1)["bevel"]["kind"], "circle");
    assert_eq!(c(1, 2)["text"]["dir"], "vert270");
    assert_eq!(c(1, 2)["text"]["vAlign"], "bottom");
    assert_eq!(c(1, 2)["text"]["inset"]["l"], 19.2);
    assert_eq!(c(1, 2)["fill"]["color"], "#ffff00");
    assert_eq!(c(1, 1)["fill"]["color"], "#123456");
    assert!(t["shadow"].is_object(), "table effects");
    assert_eq!(t["cols"].as_array().unwrap().len(), 3);
}

#[test]
fn tables_style_definitions_cover_all_74_standard_styles() {
    use myspeech_core::tblstyles::{style_xml, STYLES};
    assert!(STYLES.len() >= 82, "{}", STYLES.len());
    for g in ["{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}", "{2D5ABB26-0587-4C30-8999-92F81FD0307C}", "{5940675A-B579-460E-94D1-54222C63F5DA}", "{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}", "{46F890A9-2807-4EBB-B81D-B2AA78EC7F39}", "{7A1F3C10-4B2E-4C51-9E10-4B4559000001}"] {
        let x = style_xml(g).unwrap_or_else(|| panic!("{g}"));
        assert!(x.starts_with("<a:tblStyle ") && x.ends_with("</a:tblStyle>") && x.contains("<a:wholeTbl>"), "{g}");
    }
    // the deck without tables still names the standard default
    let pptx = export_document(&deck(vec![]), "pptx", None, b"").unwrap();
    assert!(part(&pptx, "ppt/tableStyles.xml").contains("def=\"{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}\""));
}

#[test]
fn tables_worksheet_is_an_embedded_xlsx_workbook_with_formulas() {
    let pptx = export_document(&deck(vec![sheet()]), "pptx", None, b"").unwrap();
    let s = part(&pptx, "ppt/slides/slide1.xml");
    assert!(s.contains("progId=\"Excel.Sheet.12\"") && s.contains("<p:embed/>"), "{s}");
    let rels = part(&pptx, "ppt/slides/_rels/slide1.xml.rels");
    assert!(rels.contains("relationships/package\" Target=\"../embeddings/Sheet1.xlsx\""), "{rels}");
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let xlsx = z.get("ppt/embeddings/Sheet1.xlsx").unwrap().to_vec();
    let xz = myspeech_core::zip::read(&xlsx).unwrap();
    let sh = String::from_utf8(xz.get("xl/worksheets/sheet1.xml").unwrap().to_vec()).unwrap();
    assert!(sh.contains("<c r=\"B3\"><f>SUM(B2:B2)</f><v>10</v></c>") && sh.contains("<f>B3*2</f><v>20</v>"), "{sh}");
    assert!(sh.contains("<c r=\"B2\" s=\""), "number format style on B2");
    let styles = String::from_utf8(xz.get("xl/styles.xml").unwrap().to_vec()).unwrap();
    assert!(styles.contains("formatCode=\"&quot;$&quot;#,##0.00\""), "{styles}");
    let ct = part(&pptx, "[Content_Types].xml");
    assert!(ct.contains("Extension=\"xlsx\""), "xlsx content type");
    // the native view → a worksheet element with the formulas
    let d = doc_of(&open_document(&strip(&pptx), None).unwrap());
    let w = d["slides"][0]["elements"].as_array().unwrap().iter().find(|e| e["type"] == "worksheet").expect("worksheet");
    assert_eq!(w["cells"][2][1], "=SUM(B2:B2)");
    assert_eq!(w["cells"][1][1], "10");
    assert_eq!(w["cells"][0][0], "Item");
    // own file: exact
    let d = doc_of(&open_document(&pptx, None).unwrap());
    let w = &d["slides"][0]["elements"][0];
    assert_eq!(w["id"], "w1");
    assert!(w.get("_sheet").is_none() && w.get("_sheetPng").is_none());
}

/// MSM_TABLES_PPTX_OUT=<file>: writes the sample deck (stash removed) for checking in another presentation program.
#[test]
fn tables_sample_for_external_check() {
    if let Ok(path) = std::env::var("MSM_TABLES_PPTX_OUT") {
        let pptx = export_document(&deck(vec![table(), sheet()]), "pptx", None, b"").unwrap();
        std::fs::write(path, strip(&pptx)).unwrap();
    }
}

/// MSM_TABLES_PPTX_IN=<file>: the sample deck after another presentation program saved it — read natively.
#[test]
fn tables_read_externally_saved_sample() {
    if let Ok(path) = std::env::var("MSM_TABLES_PPTX_IN") {
        let d = doc_of(&open_document(&std::fs::read(path).unwrap(), None).unwrap());
        let els = d["slides"][0]["elements"].as_array().unwrap();
        let t = els.iter().find(|e| e["type"] == "table").expect("table");
        assert_eq!(t["style"]["styleId"], "{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}");
        assert_eq!(t["rows"][0]["cells"][0]["colSpan"], 2.0);
        assert_eq!(t["rows"][1]["cells"][0]["rowSpan"], 2.0);
        assert_eq!(t["rows"][1]["cells"][1]["borders"]["b"]["color"], "#ff0000");
        assert_eq!(t["rows"][1]["cells"][1]["borders"]["b"]["dash"], "dash");
        assert_eq!(t["rows"][1]["cells"][2]["text"]["dir"], "vert270");
        let w = els.iter().find(|e| e["type"] == "worksheet").expect("worksheet");
        assert_eq!(w["cells"][2][1], "=SUM(B2:B2)");
        println!("externally saved deck read back: {}", serde_json::to_string(&t["style"]).unwrap());
    }
}
