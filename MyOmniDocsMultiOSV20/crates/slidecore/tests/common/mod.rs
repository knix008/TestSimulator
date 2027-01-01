//! A presentation with one of everything, shared by the round-trip tests.
#![allow(dead_code)]

use slidecore::model::*;
use slidecore::{layouts, themes};

pub fn sample() -> Pres {
    let theme = themes::by_id("ocean", "en").unwrap();
    let mut pres = layouts::new_pres("en", Some(theme.clone()), "16:9");
    layouts::set_placeholder(&mut pres.slides[0], &theme, "title", 0, "Quarterly Review");
    layouts::set_placeholder(&mut pres.slides[0], &theme, "subtitle", 0, "Second quarter 2026");
    pres.slides[0].notes = "Welcome everyone.\nSecond line.".into();
    layouts::add_slide(&mut pres, 1, "titleContent", "en");
    {
        let s = &mut pres.slides[1];
        layouts::set_placeholder(s, &theme, "title", 0, "Highlights");
        layouts::set_placeholder(s, &theme, "body", 0, "Revenue up 12%\n\tNew markets\nCosts flat");
        s.transition = Some(Transition { kind: "push".into(), dir: "l".into(), duration: 0.75, advance_on_click: true, advance_after: Some(5.0), ..Default::default() });
        let mut star = El::new("shape", 700.0, 300.0, 120.0, 120.0);
        star.shape = Some("star5".into());
        star.fill = Some(Fill::scheme(&theme.colors.accent2, "accent2"));
        star.line = Some(Line::new("#112233", 2.0));
        star.rot = 15.0;
        star.anim.push(Anim { effect: "fly".into(), dir: "l".into(), ..Default::default() });
        s.elements.push(star);
        let mut rr = El::new("shape", 60.0, 420.0, 200.0, 60.0);
        rr.shape = Some("roundRect".into());
        rr.adj = Some([("adj".to_string(), 30000.0)].into_iter().collect());
        rr.fill = Some(Fill::Gradient { stops: vec![Stop::new(0.0, "#ff0000"), Stop::new(1.0, "#0000ff")], angle: 90.0, radial: false });
        rr.text = Some(TextBody { paragraphs: vec![layouts::plain_para(&theme, "Gradient", 20.0, false, "center")], v_align: "middle".into(), ..Default::default() });
        rr.anim.push(Anim { kind: "emphasis".into(), effect: "spin".into(), trigger: "after".into(), order: 1, ..Default::default() });
        s.elements.push(rr);
    }
    layouts::add_slide(&mut pres, 2, "titleOnly", "en");
    {
        let s = &mut pres.slides[2];
        s.hidden = true;
        s.background = Some(Fill::solid("#fafafa"));
        let mut t = El::new("table", 60.0, 140.0, 600.0, 160.0);
        let cell = |txt: &str| Cell { text: TextBody { paragraphs: vec![layouts::plain_para(&theme, txt, 14.0, false, "left")], ..Default::default() }, ..Default::default() };
        let mut merged = cell("Merged");
        merged.grid_span = 2;
        let covered = Cell { h_merge: true, ..cell("") };
        t.table = Some(Table { rows: vec![vec![cell("A"), cell("B"), cell("C")], vec![merged, covered, cell("x")], vec![cell("1"), cell("2"), cell("3")]], col_widths: vec![200.0, 200.0, 200.0], row_heights: vec![40.0, 40.0, 40.0], ..Default::default() });
        s.elements.push(t);
        let mut c = El::new("chart", 60.0, 320.0, 400.0, 200.0);
        c.chart = Some(Chart { kind: "column".into(), title: "Sales".into(), categories: vec!["Q1".into(), "Q2".into(), "Q3".into()], series: vec![Series { name: "2025".into(), values: vec![1.0, 2.5, 3.0], ..Default::default() }, Series { name: "2026".into(), values: vec![2.0, 3.5, 4.0], ..Default::default() }], ..Default::default() });
        s.elements.push(c);
        let mut l = El::new("line", 500.0, 200.0, 200.0, 100.0);
        l.line = Some(Line { color: "#ff0000".into(), width: 3.0, dash: "dash".into(), ..Default::default() });
        l.arrow = Some(Arrow { head: "triangle".into(), tail: "none".into() });
        l.flip_v = true;
        s.elements.push(l);
        // A 1×1 red PNG.
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
        let mut img = El::new("image", 700.0, 320.0, 100.0, 100.0);
        img.src = Some(png.into());
        img.crop = Some(Crop { l: 0.1, t: 0.0, r: 0.1, b: 0.0 });
        let mut g = El::new("group", 0.0, 0.0, 0.0, 0.0);
        let mut a = El::new("shape", 800.0, 40.0, 50.0, 50.0);
        a.shape = Some("ellipse".into());
        a.fill = Some(Fill::solid("#00ff00"));
        let mut b = El::new("shape", 860.0, 100.0, 60.0, 40.0);
        b.shape = Some("rect".into());
        b.fill = Some(Fill::solid("#0000ff"));
        g.children = vec![a, b];
        s.elements.push(img);
        s.elements.push(g);
    }
    pres.sections = vec![Section { name: "Intro".into(), start: 0 }];
    pres.meta.title = "Review".into();
    pres.meta.author = "Tester".into();
    pres.assign_ids();
    pres
}


fn read_all(z: &mut zip::ZipArchive<std::io::Cursor<Vec<u8>>>, name: &str) -> String {
    let mut s = String::new();
    std::io::Read::read_to_string(&mut z.by_name(name).unwrap(), &mut s).unwrap();
    s
}

/// Every XML part parses, has a content type, and every internal relationship resolves.
pub fn check_pptx(bytes: Vec<u8>) {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let names: Vec<String> = z.file_names().map(String::from).collect();
    let ct = read_all(&mut z, "[Content_Types].xml");
    for name in &names {
        if !(name.ends_with(".xml") || name.ends_with(".rels")) {
            continue;
        }
        let s = read_all(&mut z, name);
        let doc = roxmltree::Document::parse(&s).unwrap_or_else(|e| panic!("{name}: {e}"));
        if name.ends_with(".xml") && name != "[Content_Types].xml" {
            assert!(ct.contains(&format!("PartName=\"/{name}\"")), "no content type for {name}");
        }
        if name.ends_with(".rels") {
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

/// The mimetype comes first and stored; every part is in the manifest; XML parses.
pub fn check_odp(bytes: Vec<u8>) {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    assert_eq!(z.by_index(0).unwrap().name(), "mimetype");
    let names: Vec<String> = z.file_names().map(String::from).collect();
    let manifest = read_all(&mut z, "META-INF/manifest.xml");
    for n in &names {
        if n == "mimetype" || n.starts_with("META-INF") {
            continue;
        }
        assert!(manifest.contains(&format!("manifest:full-path=\"{n}\"")), "{n} not in the manifest");
        if n.ends_with(".xml") {
            let s = read_all(&mut z, n);
            roxmltree::Document::parse(&s).unwrap_or_else(|e| panic!("{n}: {e}"));
        }
    }
}

/// What a slide shows, independent of ids and file format details.
pub fn summary(p: &Pres) -> Vec<(String, usize, usize, usize, Vec<String>)> {
    p.slides
        .iter()
        .map(|s| {
            let own: Vec<&El> = s.elements.iter().filter(|e| !e.master).collect();
            let tables = own.iter().filter(|e| e.table.is_some()).count();
            let charts = own.iter().filter(|e| e.chart.is_some()).count();
            let mut texts: Vec<String> = own.iter().map(|e| e.plain_text()).filter(|t| !t.is_empty()).collect();
            texts.sort();
            (s.layout.clone(), own.len(), tables, charts, texts)
        })
        .collect()
}
