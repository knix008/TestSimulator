//! package charts: every chart kind through PPTX — classic `c:` charts and Office 2016 chartex
//! parts (`cx:` in an mc:AlternateContent) with their embedded workbooks — both this app's own
//! files (fidelity stash) and the native mapping PowerPoint sees (stash removed).

use myspeech_core::bundle::{self, Bundle};
use myspeech_core::{export_document, open_document};
use serde_json::{json, Value};

fn chart_el(id: &str, i: usize, chart: Value) -> Value {
    json!({ "id": id, "type": "chart", "name": id, "x": 20 + (i % 5) * 250, "y": 20 + (i / 5) * 170, "w": 240, "h": 160, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false, "chart": chart })
}
fn s3(kind: &str, extra: Value) -> Value {
    let mut c = json!({ "kind": kind, "title": kind, "legend": "bottom", "categories": ["A", "B", "C", "D"],
        "series": [{ "name": "S1", "values": [4, 2, 3, 5] }, { "name": "S2", "values": [2, 4, 1, 3] }, { "name": "S3", "values": [3, 3, 2, 4] }] });
    if let (Some(o), Value::Object(e)) = (c.as_object_mut(), extra) {
        o.extend(e);
    }
    c
}
pub fn all_charts() -> Vec<Value> {
    vec![
        s3("column", json!({ "grouping": "clustered" })),
        s3("column", json!({ "grouping": "percent", "threeD": true })),
        s3("bar", json!({ "grouping": "stacked" })),
        s3("line", json!({ "grouping": "standard", "markers": true })),
        s3("area", json!({ "grouping": "stacked" })),
        s3("pie", json!({ "threeD": true })),
        s3("doughnut", json!({ "holeSize": 40 })),
        json!({ "kind": "ofPie", "title": "ofPie", "categories": ["a", "b", "c", "d", "e"], "series": [{ "name": "s", "values": [40, 30, 15, 10, 5] }], "ofPie": { "type": "bar", "splitType": "pos", "splitPos": 2 } }),
        json!({ "kind": "scatter", "title": "scatter", "scatterStyle": "smoothMarker", "categories": ["1", "2", "3"], "series": [{ "name": "s", "values": [1, 4, 9], "trendlines": [{ "type": "poly", "order": 2, "showEq": true }] }] }),
        json!({ "kind": "bubble", "title": "bubble", "categories": [1, 2, 3], "series": [{ "name": "b", "values": [3, 1, 2], "sizes": [5, 9, 2] }] }),
        s3("radar", json!({ "radarStyle": "filled" })),
        json!({ "kind": "stock", "title": "stock", "stockStyle": "vohlc", "categories": ["d1", "d2"], "series": [{ "name": "V", "values": [100, 120] }, { "name": "O", "values": [10, 12] }, { "name": "H", "values": [15, 16] }, { "name": "L", "values": [8, 9] }, { "name": "C", "values": [12, 11] }] }),
        s3("surface", json!({ "surfaceStyle": "wireframe" })),
        json!({ "kind": "combo", "title": "combo", "categories": ["a", "b"], "series": [{ "name": "c", "values": [1, 2], "type": "column" }, { "name": "l", "values": [10, 30], "type": "lineMarkers", "secondary": true }] }),
        json!({ "kind": "histogram", "title": "histogram", "legend": "none", "categories": ["1", "2", "3", "4", "5"], "series": [{ "name": "v", "values": [1, 4, 4, 7, 9] }], "hist": { "mode": "count", "count": 3 } }),
        json!({ "kind": "pareto", "title": "pareto", "categories": ["x", "y", "x"], "series": [{ "name": "n", "values": [5, 3, 2] }], "hist": { "mode": "category" } }),
        json!({ "kind": "boxWhisker", "title": "box", "categories": ["g", "g", "h", "h"], "series": [{ "name": "a", "values": [1, 2, 3, 4] }, { "name": "b", "values": [2, 3, 4, 5] }] }),
        json!({ "kind": "waterfall", "title": "waterfall", "categories": ["s", "+", "-", "e"], "series": [{ "name": "w", "values": [10, 5, -3, 12] }], "waterfall": { "totals": [0, 3] } }),
        json!({ "kind": "funnel", "title": "funnel", "legend": "none", "categories": ["a", "b", "c"], "series": [{ "name": "f", "values": [30, 20, 10] }] }),
        json!({ "kind": "treemap", "title": "treemap", "catLevels": [["P", "P", "Q"]], "categories": ["a", "b", "c"], "series": [{ "name": "t", "values": [3, 2, 1] }] }),
        json!({ "kind": "sunburst", "title": "sunburst", "catLevels": [["P", "P", "Q"]], "categories": ["a", "b", "c"], "series": [{ "name": "t", "values": [3, 2, 1] }] }),
        json!({ "kind": "map", "title": "map", "categories": ["Korea", "Japan", "Germany"], "series": [{ "name": "m", "values": [3, 2, 1] }] }),
    ]
}

fn deck() -> Vec<u8> {
    let els: Vec<Value> = all_charts().into_iter().enumerate().map(|(i, c)| chart_el(&format!("c{i}"), i, c)).collect();
    let doc = json!({
        "format": "myspeech", "version": 1, "id": "d1", "title": "charts", "author": "", "size": { "w": 1280, "h": 720, "preset": "16:9" },
        "theme": { "id": "t", "name": "t", "colors": { "bg": "#ffffff", "text": "#000000", "title": "#000000", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1", "folLink": "#954f72" }, "fonts": { "heading": "Arial", "body": "Arial" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": null, "elements": [] }, "sections": [], "customShows": [],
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
fn charts_of(bytes: &[u8]) -> Vec<Value> {
    let b = bundle::decode(&open_document(bytes, None).unwrap()).unwrap();
    let d: Value = serde_json::from_str(&b.json).unwrap();
    d["slides"][0]["elements"].as_array().unwrap().iter().filter(|e| e["type"] == "chart").cloned().collect()
}

#[test]
fn charts_every_kind_exports_natively_with_a_workbook() {
    let pptx = export_document(&deck(), "pptx", None, b"").unwrap();
    let z = myspeech_core::zip::read(&pptx).unwrap();
    let names: Vec<&String> = z.entries.iter().map(|e| &e.0).collect();
    let n_classic = names.iter().filter(|n| n.starts_with("ppt/charts/chart") && !n.contains("chartEx") && n.ends_with(".xml")).count();
    let n_ex = names.iter().filter(|n| n.starts_with("ppt/charts/chartEx") && n.ends_with(".xml")).count();
    assert_eq!((n_classic, n_ex), (14, 8), "{names:?}");
    assert_eq!(names.iter().filter(|n| n.starts_with("ppt/embeddings/") && n.ends_with(".xlsx")).count(), 22, "workbooks");
    let ct = String::from_utf8(z.get("[Content_Types].xml").unwrap().to_vec()).unwrap();
    assert!(ct.contains("application/vnd.ms-office.chartex+xml"), "chartex content type");
    let s1 = String::from_utf8(z.get("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
    assert!(s1.contains("Requires=\"cx1\"") && s1.contains("Requires=\"cx2\"") && s1.contains("Requires=\"cx4\""), "chartex requirements");
    let rels = String::from_utf8(z.get("ppt/slides/_rels/slide1.xml.rels").unwrap().to_vec()).unwrap();
    assert!(rels.contains("http://schemas.microsoft.com/office/2014/relationships/chartEx"), "chartEx relationship");
    for (n, d) in &z.entries {
        if n.starts_with("ppt/charts/") && n.ends_with(".xml") {
            myspeech_core::xml::parse(d).unwrap_or_else(|e| panic!("{n}: {e}"));
        }
    }
}

#[test]
fn charts_every_kind_round_trips_natively_and_through_the_stash() {
    let pptx = export_document(&deck(), "pptx", None, b"").unwrap();
    let want = all_charts();
    // own file: exactly back
    let own = charts_of(&pptx);
    assert_eq!(own.len(), want.len());
    for (c, w) in own.iter().zip(&want) {
        assert_eq!(c["chart"]["kind"], w["kind"], "stash kind");
    }
    // PowerPoint's view: native parts only
    let native = charts_of(&strip(&pptx));
    assert_eq!(native.len(), want.len(), "every chart imported natively");
    for (c, w) in native.iter().zip(&want) {
        let (k, wk) = (&c["chart"]["kind"], &w["kind"]);
        assert_eq!(k, wk, "native kind of {}", w["title"]);
        assert_eq!(c["chart"]["title"], w["title"], "title of {wk}");
        let vals: Vec<Option<f64>> = c["chart"]["series"][0]["values"].as_array().unwrap().iter().map(|v| v.as_f64()).collect();
        let wvals: Vec<Option<f64>> = w["series"][0]["values"].as_array().unwrap().iter().map(|v| v.as_f64()).collect();
        assert_eq!(vals, wvals, "values of {wk}");
        assert_eq!(c["chart"]["series"].as_array().unwrap().len(), w["series"].as_array().unwrap().len(), "series of {wk}");
    }
    let by = |k: &str| native.iter().find(|c| c["chart"]["kind"] == k).unwrap()["chart"].clone();
    assert_eq!(by("stock")["stockStyle"], json!("vohlc"));
    assert_eq!(by("bubble")["series"][0]["sizes"], json!([5.0, 9.0, 2.0]));
    assert_eq!(by("ofPie")["ofPie"]["type"], json!("bar"));
    assert_eq!(by("surface")["surfaceStyle"], json!("wireframe"));
    assert_eq!(by("combo")["series"][1]["secondary"], json!(true));
    assert_eq!(by("waterfall")["waterfall"]["totals"], json!([0, 3]));
    assert_eq!(by("treemap")["catLevels"], json!([["P", "P", "Q"]]));
    assert_eq!(by("histogram")["hist"]["count"], json!(3.0));
    assert_eq!(by("scatter")["series"][0]["trendlines"][0]["type"], json!("poly"));
    assert_eq!(by("pie")["threeD"], json!(true));
}

fn drop_files(pkg: &[u8], suffix: &str) -> Vec<u8> {
    let z = myspeech_core::zip::read(pkg).unwrap();
    let mut w = myspeech_core::zip::ZipWriter::new();
    for (n, d) in &z.entries {
        if n.ends_with(suffix) {
            continue;
        }
        w.add(n, d, n != "mimetype").unwrap();
    }
    w.finish().unwrap()
}

#[test]
fn charts_every_kind_round_trips_through_odp() {
    let odp = export_document(&deck(), "odp", None, b"").unwrap();
    let want = all_charts();
    // this app's file: the exact chart from Object N/myspeech-chart.json
    let own = charts_of(&odp);
    assert_eq!(own.len(), want.len());
    for (c, w) in own.iter().zip(&want) {
        assert_eq!(c["chart"]["kind"], w["kind"], "odp stash kind");
        assert_eq!(c["chart"]["series"][0]["values"], w["series"][0]["values"], "odp stash values of {}", w["kind"]);
    }
    // another ODF reader's view: chart classes and properties only
    let native = charts_of(&drop_files(&odp, "myspeech-chart.json"));
    assert_eq!(native.len(), want.len());
    let kinds: Vec<&str> = native.iter().map(|c| c["chart"]["kind"].as_str().unwrap_or("")).collect();
    let expect = ["column", "column", "bar", "line", "area", "pie", "doughnut", "pie", "scatter", "bubble", "radar", "stock", "surface", "combo", "column", "column", "column", "column", "bar", "column", "pie", "column"];
    assert_eq!(kinds, expect.to_vec(), "ODF classes");
    let by = |i: usize| native[i]["chart"].clone();
    assert_eq!((by(1)["grouping"].as_str(), by(1)["threeD"].as_bool()), (Some("percent"), Some(true)), "100% 3-D column");
    assert_eq!(by(2)["stacked"], json!(true), "stacked bar");
    assert_eq!(by(5)["threeD"], json!(true), "3-D pie");
    assert_eq!(by(9)["series"][0]["sizes"], json!([5.0, 9.0, 2.0]), "bubble sizes");
    assert_eq!(by(9)["series"][0]["values"], json!([3.0, 1.0, 2.0]), "bubble y");
    assert_eq!(by(10)["radarStyle"], json!("filled"));
    assert_eq!(by(11)["stockStyle"], json!("vohlc"));
    assert_eq!(by(13)["series"][1]["secondary"], json!(true), "combo secondary axis");
    assert_eq!(by(13)["series"][1]["type"], json!("lineMarkers"), "combo line series");
}
