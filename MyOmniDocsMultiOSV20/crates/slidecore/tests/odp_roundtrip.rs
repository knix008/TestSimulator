mod common;

use common::sample;
use slidecore::model::*;
use slidecore::{export, import};

#[test]
fn odp_round_trip_keeps_essentials() {
    let pres = sample();
    let bytes = export(&pres, "odp").unwrap();
    let back = slidecore::import_native("x.odp", &bytes).unwrap();
    assert_eq!(back.slides.len(), 3);
    assert_eq!((back.width, back.height), (960.0, 540.0));
    assert_eq!(back.meta.title, "Review");
    assert_eq!(back.meta.author, "Tester");
    assert_eq!(back.theme, pres.theme);
    assert_eq!(back.sections, pres.sections);
    let s0 = &back.slides[0];
    assert_eq!(s0.layout, "title");
    assert_eq!(s0.notes, "Welcome everyone.\nSecond line.");
    let title = s0.elements.iter().find(|e| e.placeholder.as_deref() == Some("title")).unwrap();
    let orig = pres.slides[0].elements.iter().find(|e| e.placeholder.as_deref() == Some("title")).unwrap();
    assert_eq!(title.plain_text(), "Quarterly Review");
    assert!((title.x - orig.x).abs() < 0.05 && (title.w - orig.w).abs() < 0.05);
    let (r, or) = (&title.text.as_ref().unwrap().paragraphs[0].runs[0], &orig.text.as_ref().unwrap().paragraphs[0].runs[0]);
    assert_eq!((r.size, &r.font, &r.font_ea, &r.color), (or.size, &or.font, &or.font_ea, &or.color));
    assert_eq!(title.text.as_ref().unwrap().paragraphs[0].align, "center");
    assert_eq!(title.text.as_ref().unwrap().v_align, "bottom");

    let s1 = &back.slides[1];
    assert_eq!(s1.layout, "titleContent");
    let body = s1.elements.iter().find(|e| e.placeholder.as_deref() == Some("body")).unwrap();
    let paras = &body.text.as_ref().unwrap().paragraphs;
    assert_eq!(paras.len(), 3);
    assert_eq!(paras[1].level, 1);
    assert_eq!(paras[0].bullet.as_ref().unwrap().char, "•");
    assert_eq!(paras[1].bullet.as_ref().unwrap().char, "–");
    assert_eq!(paras[1].margin_left, 54.0);
    let star = s1.elements.iter().find(|e| e.shape.as_deref() == Some("star5")).unwrap();
    assert!((star.rot - 15.0).abs() < 0.05, "{}", star.rot);
    assert!((star.x - 700.0).abs() < 0.05 && (star.y - 300.0).abs() < 0.05, "{} {}", star.x, star.y);
    assert!(matches!(&star.fill, Some(Fill::Solid { color, .. }) if *color == pres.theme.colors.accent2));
    let rr = s1.elements.iter().find(|e| e.shape.as_deref() == Some("roundRect")).unwrap();
    assert_eq!(rr.adj.as_ref().unwrap()["adj"], 30000.0);
    assert!(matches!(&rr.fill, Some(Fill::Gradient { stops, angle, .. }) if stops.len() == 2 && (*angle - 90.0).abs() < 0.01 && stops[0].color == "#ff0000"));
    assert_eq!(rr.plain_text(), "Gradient");
    let t = s1.transition.as_ref().unwrap();
    assert_eq!((t.kind.as_str(), t.dir.as_str(), t.advance_after), ("push", "l", Some(5.0)));

    let s2 = &back.slides[2];
    assert!(s2.hidden);
    assert_eq!(s2.background, Some(Fill::solid("#fafafa")));
    let table = s2.elements.iter().find(|e| e.kind == "table").unwrap().table.as_ref().unwrap();
    assert_eq!(table.rows.len(), 3);
    assert_eq!(table.rows[1][0].grid_span, 2);
    assert!(table.rows[1][1].h_merge);
    assert_eq!(table.rows[0][1].plain(), "B");
    assert_eq!(table.style, "medium2-accent1");
    assert!(table.rows.iter().flatten().all(|c| c.fill.is_none()), "style fills come back as the style");
    assert_eq!(table.col_widths, vec![200.0, 200.0, 200.0]);
    let chart = s2.elements.iter().find(|e| e.kind == "chart").unwrap().chart.as_ref().unwrap();
    assert_eq!(chart.kind, "column");
    assert_eq!(chart.title, "Sales");
    assert_eq!(chart.categories, vec!["Q1", "Q2", "Q3"]);
    assert_eq!(chart.series.len(), 2);
    assert_eq!(chart.series[1].name, "2026");
    assert_eq!(chart.series[1].values, vec![2.0, 3.5, 4.0]);
    let line = s2.elements.iter().find(|e| e.kind == "line").unwrap();
    assert!(line.flip_v && !line.flip_h);
    assert_eq!((line.x, line.y, line.w, line.h), (500.0, 200.0, 200.0, 100.0));
    assert_eq!(line.arrow.as_ref().unwrap().head, "triangle");
    assert_eq!(line.line.as_ref().unwrap().dash, "dash");
    assert_eq!(line.line.as_ref().unwrap().width, 3.0);
    let img = s2.elements.iter().find(|e| e.kind == "image").unwrap();
    assert!(img.src.as_ref().unwrap().starts_with("data:image/png;base64,"));
    assert_eq!(img.crop.as_ref().map(|c| (c.l, c.r)), Some((0.1, 0.1)));
    let g = s2.elements.iter().find(|e| e.kind == "group").unwrap();
    assert_eq!(g.children.len(), 2);
    assert_eq!(g.children[0].shape.as_deref(), Some("ellipse"));
    assert_eq!((g.x, g.y, g.w, g.h), (800.0, 40.0, 120.0, 100.0));
}

#[test]
fn odp_package_is_well_formed() {
    let bytes = export(&sample(), "odp").unwrap();
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    assert_eq!(z.by_index(0).unwrap().name(), "mimetype");
    assert_eq!(z.by_index(0).unwrap().compression(), zip::CompressionMethod::Stored);
    let names: Vec<String> = z.file_names().map(String::from).collect();
    let mut manifest = String::new();
    std::io::Read::read_to_string(&mut z.by_name("META-INF/manifest.xml").unwrap(), &mut manifest).unwrap();
    for n in &names {
        if n == "mimetype" || n.starts_with("META-INF") {
            continue;
        }
        assert!(manifest.contains(&format!("manifest:full-path=\"{n}\"")), "{n} not in the manifest");
        if n.ends_with(".xml") {
            let mut s = String::new();
            std::io::Read::read_to_string(&mut z.by_name(n).unwrap(), &mut s).unwrap();
            roxmltree::Document::parse(&s).unwrap_or_else(|e| panic!("{n}: {e}"));
        }
    }
}

#[test]
fn pptx_to_odp_to_pptx_keeps_text() {
    let pres = sample();
    let a = import("a.pptx", &export(&pres, "pptx").unwrap()).unwrap();
    let b = slidecore::import_native("b.odp", &export(&a, "odp").unwrap()).unwrap();
    let c = import("c.pptx", &export(&b, "pptx").unwrap()).unwrap();
    let text = |p: &Pres| slidecore::layouts::outline(p).into_iter().map(|o| (o.title, o.body)).collect::<Vec<_>>();
    assert_eq!(text(&a), text(&c));
    let _ = Fill::None;
}

#[test]
#[ignore]
fn dump_odp() {
    let bytes = export(&sample(), "odp").unwrap();
    std::fs::write(std::env::temp_dir().join("slidecore-sample.odp"), &bytes).unwrap();
    std::fs::write(std::env::temp_dir().join("slidecore-sample.pptx"), export(&sample(), "pptx").unwrap()).unwrap();
}
