//! package master: slide masters, slide layouts, master text styles, notes master and handout master
//! through PPTX — the native mapping other programs see (stash removed) and this app's own files.
//! Fixture: tests/fixtures/masters_doc.json (made by scripts/make-master-fixture.mjs from the page's model).

use myspeech_core::bundle::{self, Bundle};
use myspeech_core::{export_pptx, import_pptx};
use serde_json::Value;

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/masters_doc.json")).unwrap()
}
fn export(doc: &Value) -> Vec<u8> {
    export_pptx(&bundle::encode(&Bundle { json: serde_json::to_string(doc).unwrap(), media: vec![] })).unwrap()
}
fn parts(pptx: &[u8]) -> Vec<(String, String)> {
    myspeech_core::zip::read(pptx).unwrap().entries.into_iter().filter(|(n, _)| n.ends_with(".xml") || n.ends_with(".rels")).map(|(n, d)| (n, String::from_utf8(d).unwrap())).collect()
}
fn part<'a>(ps: &'a [(String, String)], name: &str) -> &'a str {
    &ps.iter().find(|(n, _)| n == name).unwrap_or_else(|| panic!("missing {name}")).1
}
/// The package as another program re-saves it: without the MySpeechMaster stashes.
fn strip_stash(pptx: &[u8]) -> Vec<u8> {
    let z = myspeech_core::zip::read(pptx).unwrap();
    let mut w = myspeech_core::zip::ZipWriter::new();
    for (n, d) in &z.entries {
        if n.ends_with(".xml") {
            let mut s = String::from_utf8(d.clone()).unwrap();
            while let Some(i) = s.find("<p:ext uri=\"{6F7A1B52-3D9C-4E21-9A55-4D5953504545}\">") {
                let j = s[i..].find("</p:ext>").unwrap() + i + "</p:ext>".len();
                s.replace_range(i..j, "");
            }
            s = s.replace("<p:extLst></p:extLst>", "");
            w.add(n, s.as_bytes(), true).unwrap();
        } else {
            w.add(n, d, false).unwrap();
        }
    }
    w.finish().unwrap()
}
fn import(pptx: &[u8]) -> Value {
    let b = bundle::decode(&import_pptx(pptx).unwrap()).unwrap();
    serde_json::from_str(&b.json).unwrap()
}
fn well_formed(name: &str, xml: &str) {
    let mut r = quick_xml::Reader::from_str(xml);
    r.config_mut().check_end_names = true;
    loop {
        match r.read_event() {
            Ok(quick_xml::events::Event::Eof) => break,
            Ok(_) => {}
            Err(e) => panic!("{name}: {e}"),
        }
    }
}
fn ph_types(layout: &Value) -> Vec<String> {
    layout["elements"].as_array().unwrap().iter().filter_map(|e| e["phType"].as_str().map(|s| s.to_string())).collect()
}

#[test]
fn masters_and_layouts_export_as_standard_parts() {
    let pptx = export(&fixture());
    // written for a manual check in another program: target/test-out/masters.pptx
    let out = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-out");
    let _ = std::fs::create_dir_all(&out);
    let _ = std::fs::write(out.join("masters.pptx"), &pptx);
    let ps = parts(&pptx);
    for (n, x) in &ps {
        well_formed(n, x);
    }
    let pres = part(&ps, "ppt/presentation.xml");
    assert_eq!(pres.matches("<p:sldMasterId ").count(), 2, "two masters listed");
    assert_eq!(ps.iter().filter(|(n, _)| n.starts_with("ppt/slideLayouts/slideLayout") && n.ends_with(".xml") && !n.contains("_rels")).count(), 16);
    let m1 = part(&ps, "ppt/slideMasters/slideMaster1.xml");
    let m2 = part(&ps, "ppt/slideMasters/slideMaster2.xml");
    assert_eq!(m1.matches("<p:sldLayoutId ").count(), 13);
    assert_eq!(m2.matches("<p:sldLayoutId ").count(), 3);
    // text styles: title 50 pt Georgia; body level 2 21 pt; level 1 bullet ■
    let title_style = &m1[m1.find("<p:titleStyle>").unwrap()..m1.find("</p:titleStyle>").unwrap()];
    assert!(title_style.contains("sz=\"5000\"") && title_style.contains("typeface=\"Georgia\""), "{title_style}");
    let body_style = &m1[m1.find("<p:bodyStyle>").unwrap()..m1.find("</p:bodyStyle>").unwrap()];
    assert!(body_style.contains("<a:lvl2pPr") && body_style[body_style.find("<a:lvl2pPr").unwrap()..].contains("sz=\"2100\""));
    assert!(body_style.contains("char=\"■\""));
    assert!(m1.contains("<p:ph type=\"title\"/>") && m1.contains("type=\"body\"") && m1.contains("type=\"sldNum\""));
    assert!(m2.contains("name=\"Dark Master\"") && m2.contains("preserve=\"1\""));
    // the custom layout: name, type, hidden master shapes, background, placeholder types and idx
    let (_, lx) = ps.iter().find(|(n, x)| n.starts_with("ppt/slideLayouts/slideLayout") && x.contains("name=\"Photo Layout\"")).expect("Photo Layout part");
    assert!(lx.contains("type=\"cust\"") && lx.contains("showMasterSp=\"0\"") && lx.contains("<p:bg>"));
    for ph in ["type=\"pic\" idx=\"13\"", "type=\"chart\" idx=\"14\"", "type=\"tbl\" idx=\"15\"", "type=\"title\""] {
        assert!(lx.contains(ph), "Photo Layout {ph}");
    }
    assert!(lx.contains("name=\"Layout Band\""), "layout shapes are on the layout");
    // a custom prompt
    let (_, to) = ps.iter().find(|(n, x)| n.starts_with("ppt/slideLayouts/slideLayout") && x.contains("name=\"Title Only\"")).unwrap();
    assert!(to.contains("hasCustomPrompt=\"1\"") && to.contains("Product name"));
    // themes: one per master, the second with its own accent
    assert!(part(&ps, "ppt/theme/theme2.xml").contains("<a:accent1><a:srgbClr val=\"F59E0B\"/>"));
    assert!(part(&ps, "ppt/slideMasters/_rels/slideMaster2.xml.rels").contains("theme2.xml"));
    // slides point at their layouts
    let s3 = part(&ps, "ppt/slides/_rels/slide3.xml.rels");
    let n3 = s3.split("slideLayouts/slideLayout").nth(1).unwrap().split('.').next().unwrap();
    assert!(part(&ps, &format!("ppt/slideLayouts/slideLayout{n3}.xml")).contains("name=\"Photo Layout\""));
    let s4 = part(&ps, "ppt/slides/_rels/slide4.xml.rels");
    let n4: usize = s4.split("slideLayouts/slideLayout").nth(1).unwrap().split('.').next().unwrap().parse().unwrap();
    assert!(n4 > 13, "slide 4 uses a layout of the second master");
    // Header & Footer on slides: standard fields for the number and the automatic date, the footer text
    let s2 = part(&ps, "ppt/slides/slide2.xml");
    assert!(s2.contains("type=\"slidenum\"") && s2.contains("type=\"datetime1\"") && s2.contains("Confidential"));
    assert!(!part(&ps, "ppt/slides/slide1.xml").contains("Confidential"), "not on the title slide");
    // notes master text style and moved slide image; handout header
    let nm = part(&ps, "ppt/notesMasters/notesMaster1.xml");
    assert!(nm.contains("<p:notesStyle>") && nm[nm.find("<p:notesStyle>").unwrap()..].contains("sz=\"1600\""));
    assert!(nm.contains("type=\"sldImg\"") && nm.contains("type=\"hdr\""));
    let hm = part(&ps, "ppt/handoutMasters/handoutMaster1.xml");
    assert!(hm.contains("hdr=\"1\"") && hm.contains("type=\"sldNum\""));
}

#[test]
fn masters_and_layouts_come_back_from_another_programs_file() {
    let src = fixture();
    let doc = import(&strip_stash(&export(&src)));
    let ms = doc["masters"].as_array().unwrap();
    assert_eq!(ms.len(), 2);
    assert!(doc.get("master").is_none());
    let l1 = ms[0]["layouts"].as_array().unwrap();
    let l2 = ms[1]["layouts"].as_array().unwrap();
    assert_eq!((l1.len(), l2.len()), (13, 3));
    // names and types of the layouts in order
    let names: Vec<&str> = l1.iter().map(|l| l["name"].as_str().unwrap_or("")).collect();
    assert_eq!(names[0], "Title Slide");
    assert_eq!(names[12], "Photo Layout");
    let types: Vec<&str> = l1.iter().map(|l| l["type"].as_str().unwrap()).collect();
    assert_eq!(&types[..8], &["title", "obj", "twoObj", "twoTxTwoObj", "secHead", "titleOnly", "blank", "picTx"]);
    let photo = &l1[12];
    assert_eq!(photo["hideMasterShapes"], true);
    assert_eq!(photo["background"]["color"], "#fff7ed");
    let mut t = ph_types(photo);
    t.sort();
    assert_eq!(t, vec!["chart", "pic", "tbl", "title"]);
    assert!(photo["elements"].as_array().unwrap().iter().any(|e| e["name"] == "Layout Band" && e.get("placeholder").is_none()));
    let pic = photo["elements"].as_array().unwrap().iter().find(|e| e["phType"] == "pic").unwrap();
    assert_eq!(pic["phIdx"], 13);
    assert!((pic["x"].as_f64().unwrap() - 60.0).abs() < 1.0);
    // placeholders of the layouts keep no sample text, but a custom prompt stays
    let title_only = l1.iter().find(|l| l["name"] == "Title Only").unwrap();
    assert_eq!(title_only["elements"][0]["text"]["paragraphs"][0]["runs"][0]["text"], "Product name");
    let tc = l1.iter().find(|l| l["name"] == "Title and Content").unwrap();
    assert!(tc["elements"].as_array().unwrap().iter().all(|e| e["text"]["paragraphs"].as_array().map(|ps| ps.iter().all(|p| p["runs"].as_array().unwrap().iter().all(|r| r["text"] == ""))).unwrap_or(true)));
    // the master's own placeholders and text styles
    assert!(ph_types(&ms[0]).iter().any(|t| t == "title") && ph_types(&ms[0]).iter().any(|t| t == "sldNum"));
    assert_eq!(ms[0]["textStyles"]["title"]["size"], 50.0);
    assert_eq!(ms[0]["textStyles"]["title"]["font"], "Georgia");
    assert_eq!(ms[0]["textStyles"]["body"][1]["size"], 21.0);
    assert_eq!(ms[0]["textStyles"]["body"][0]["bullet"]["char"], "■");
    assert_eq!(ms[1]["textStyles"]["title"]["size"], 44.0);
    assert_eq!(ms[1]["preserve"], true);
    assert_eq!(ms[1]["theme"]["colors"]["accent1"], "#f59e0b");
    assert_eq!(ms[1]["background"]["color"], "#111827");
    // slides point at their master / layout
    let slides = doc["slides"].as_array().unwrap();
    let layout_of = |s: &Value| -> (usize, String) {
        let mi = ms.iter().position(|m| m["id"] == s["master"]).expect("master id");
        let l = ms[mi]["layouts"].as_array().unwrap().iter().find(|l| l["id"] == s["layout"]).expect("layout id");
        (mi, l["name"].as_str().unwrap().to_string())
    };
    assert_eq!(layout_of(&slides[0]), (0, "Title Slide".into()));
    assert_eq!(layout_of(&slides[2]), (0, "Photo Layout".into()));
    assert_eq!(layout_of(&slides[3]), (1, "Title and Content".into()));
    assert_eq!(layout_of(&slides[4]), (0, "Title Only".into()));
    // slide placeholders carry type / idx; the layout's band is not copied onto the slide
    let s3 = slides[2]["elements"].as_array().unwrap();
    assert!(s3.iter().any(|e| e["phType"] == "pic" && e["phIdx"] == 13));
    assert!(!s3.iter().any(|e| e["name"] == "Layout Band"));
    let s2 = slides[1]["elements"].as_array().unwrap();
    assert!(s2.iter().any(|e| e["phType"] == "sldNum" && e["field"] == "slidenum"));
    assert!(s2.iter().any(|e| e["phType"] == "dt" && e["field"] == "datetime"));
    assert!(s2.iter().any(|e| e["phType"] == "ftr" && e["text"]["paragraphs"][0]["runs"][0]["text"] == "Confidential"));
    // notes and handout masters
    assert_eq!(doc["notesMaster"]["textStyle"]["size"], 16.0);
    let nm: Vec<&str> = doc["notesMaster"]["elements"].as_array().unwrap().iter().filter_map(|e| e["placeholder"].as_str()).collect();
    for k in ["header", "date", "slideImage", "body", "footer", "number"] {
        assert!(nm.contains(&k), "notes master {k}");
    }
    let img = doc["notesMaster"]["elements"].as_array().unwrap().iter().find(|e| e["placeholder"] == "slideImage").unwrap();
    let img0 = src["notesMaster"]["elements"].as_array().unwrap().iter().find(|e| e["phType"] == "sldImg").unwrap();
    assert!((img["y"].as_f64().unwrap() - img0["y"].as_f64().unwrap()).abs() < 1.0);
    assert_eq!(doc["handoutMaster"]["elements"].as_array().unwrap().len(), 4);
}

#[test]
fn own_files_keep_masters_exactly() {
    let src = fixture();
    let doc = import(&export(&src));
    assert_eq!(doc["masters"], src["masters"]);
    assert_eq!(doc["notesMaster"], src["notesMaster"]);
    assert_eq!(doc["handoutMaster"], src["handoutMaster"]);
    let slides = doc["slides"].as_array().unwrap();
    for (a, b) in slides.iter().zip(src["slides"].as_array().unwrap()) {
        assert_eq!((&a["master"], &a["layout"]), (&b["master"], &b["layout"]));
    }
}
