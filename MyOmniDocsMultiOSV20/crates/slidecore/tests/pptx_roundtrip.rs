mod common;

use common::sample;
use slidecore::model::*;
use slidecore::{export, import};

#[test]
fn pptx_round_trip_keeps_essentials() {
    let pres = sample();
    let bytes = export(&pres, "pptx").unwrap();
    let back = import("x.pptx", &bytes).unwrap();
    assert_eq!(back.slides.len(), 3);
    assert_eq!(back.width, 960.0);
    assert_eq!(back.meta.title, "Review");
    assert_eq!(back.meta.author, "Tester");
    assert_eq!(back.theme.colors, pres.theme.colors);
    assert_eq!(back.theme.fonts, pres.theme.fonts);
    // Slide 1.
    let s0 = &back.slides[0];
    assert_eq!(s0.layout, "title");
    assert_eq!(s0.notes, "Welcome everyone.\nSecond line.");
    let title = s0.elements.iter().find(|e| e.placeholder.as_deref() == Some("title")).unwrap();
    assert_eq!(title.plain_text(), "Quarterly Review");
    let orig_title = pres.slides[0].elements.iter().find(|e| e.placeholder.as_deref() == Some("title")).unwrap();
    assert_eq!((title.x, title.y, title.w, title.h), (orig_title.x, orig_title.y, orig_title.w, orig_title.h));
    let r = &title.text.as_ref().unwrap().paragraphs[0].runs[0];
    let or = &orig_title.text.as_ref().unwrap().paragraphs[0].runs[0];
    assert_eq!((r.size, &r.font, &r.color, &r.color_scheme), (or.size, &or.font, &or.color, &or.color_scheme));
    // Slide 2: bullets with levels, shapes, adj, gradient, transition, animations.
    let s1 = &back.slides[1];
    assert_eq!(s1.layout, "titleContent");
    let body = s1.elements.iter().find(|e| e.placeholder.as_deref() == Some("body")).unwrap();
    let paras = &body.text.as_ref().unwrap().paragraphs;
    assert_eq!(paras.len(), 3);
    assert_eq!(paras[1].level, 1);
    assert!(paras[0].bullet.is_some());
    let star = s1.elements.iter().find(|e| e.shape.as_deref() == Some("star5")).unwrap();
    assert_eq!(star.rot, 15.0);
    assert_eq!(star.fill, Some(Fill::scheme(&pres.theme.colors.accent2, "accent2")));
    assert_eq!(star.line.as_ref().unwrap().width, 2.0);
    assert_eq!(star.anim.len(), 1);
    assert_eq!(star.anim[0].effect, "fly");
    assert_eq!(star.anim[0].dir, "l");
    let rr = s1.elements.iter().find(|e| e.shape.as_deref() == Some("roundRect")).unwrap();
    assert_eq!(rr.adj.as_ref().unwrap()["adj"], 30000.0);
    assert!(matches!(&rr.fill, Some(Fill::Gradient { stops, angle, .. }) if stops.len() == 2 && *angle == 90.0));
    assert_eq!(rr.anim[0].kind, "emphasis");
    assert_eq!(rr.anim[0].effect, "spin");
    assert_eq!(rr.anim[0].trigger, "after");
    assert!(rr.anim[0].order > star.anim[0].order);
    let t = s1.transition.as_ref().unwrap();
    assert_eq!((t.kind.as_str(), t.dir.as_str(), t.advance_after), ("push", "l", Some(5.0)));
    // Slide 3.
    let s2 = &back.slides[2];
    assert!(s2.hidden);
    assert_eq!(s2.background, Some(Fill::solid("#fafafa")));
    let table = s2.elements.iter().find(|e| e.kind == "table").unwrap().table.as_ref().unwrap();
    assert_eq!(table.rows.len(), 3);
    assert_eq!(table.rows[1][0].grid_span, 2);
    assert!(table.rows[1][1].h_merge);
    assert_eq!(table.rows[0][1].plain(), "B");
    assert_eq!(table.col_widths, vec![200.0, 200.0, 200.0]);
    assert_eq!(table.style, "medium2-accent1");
    let chart = s2.elements.iter().find(|e| e.kind == "chart").unwrap().chart.as_ref().unwrap();
    assert_eq!(chart.title, "Sales");
    assert_eq!(chart.categories, vec!["Q1", "Q2", "Q3"]);
    assert_eq!(chart.series[1].values, vec![2.0, 3.5, 4.0]);
    let line = s2.elements.iter().find(|e| e.kind == "line").unwrap();
    assert!(line.flip_v);
    assert_eq!(line.arrow.as_ref().unwrap().head, "triangle");
    assert_eq!(line.line.as_ref().unwrap().dash, "dash");
    let img = s2.elements.iter().find(|e| e.kind == "image").unwrap();
    assert!(img.src.as_ref().unwrap().starts_with("data:image/png;base64,"));
    assert_eq!(img.crop.as_ref().unwrap().l, 0.1);
    let g = s2.elements.iter().find(|e| e.kind == "group").unwrap();
    assert_eq!(g.children.len(), 2);
    assert_eq!((g.children[1].x, g.children[1].y, g.children[1].w), (860.0, 100.0, 60.0));
    assert_eq!((g.x, g.y, g.w, g.h), (800.0, 40.0, 120.0, 100.0));
    // Ids are unique.
    let mut ids = Vec::new();
    for s in &back.slides {
        for e in &s.elements {
            e.walk(&mut |e| ids.push(e.id.clone()));
        }
    }
    let n = ids.len();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), n);
}

#[test]
fn variants_differ_only_in_content_type() {
    let pres = sample();
    for (fmt, ct) in [("potx", "template.main+xml"), ("ppsx", "slideshow.main+xml"), ("pptx", "presentation.main+xml")] {
        let bytes = export(&pres, fmt).unwrap();
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes.clone())).unwrap();
        let mut s = String::new();
        std::io::Read::read_to_string(&mut z.by_name("[Content_Types].xml").unwrap(), &mut s).unwrap();
        assert!(s.contains(ct), "{fmt}");
        assert_eq!(import(&format!("a.{fmt}"), &bytes).unwrap().slides.len(), 3);
    }
}

#[test]
fn every_part_is_well_formed_and_referenced() {
    let bytes = export(&sample(), "pptx").unwrap();
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let names: Vec<String> = z.file_names().map(String::from).collect();
    let mut ct = String::new();
    std::io::Read::read_to_string(&mut z.by_name("[Content_Types].xml").unwrap(), &mut ct).unwrap();
    for name in &names {
        let mut text = Vec::new();
        std::io::Read::read_to_end(&mut z.by_name(name).unwrap(), &mut text).unwrap();
        if name.ends_with(".xml") || name.ends_with(".rels") {
            let s = String::from_utf8(text).unwrap();
            roxmltree::Document::parse(&s).unwrap_or_else(|e| panic!("{name}: {e}"));
            if name.ends_with(".xml") && name != "[Content_Types].xml" {
                assert!(ct.contains(&format!("PartName=\"/{name}\"")), "no content type for {name}");
            }
            // Every internal relationship target exists.
            if name.ends_with(".rels") {
                let doc = roxmltree::Document::parse(&s).unwrap();
                let base = name.trim_end_matches(".rels").replace("_rels/", "");
                let dir = base.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
                for r in doc.descendants().filter(|n| n.has_tag_name("Relationship")) {
                    if r.attribute("TargetMode") == Some("External") {
                        continue;
                    }
                    let target = slidecore::util::resolve_path(dir, r.attribute("Target").unwrap());
                    assert!(names.contains(&target), "{name} → {target}");
                }
            }
        }
    }
}
