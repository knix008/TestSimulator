//! Round trips of the later file parts: the full animation catalogue, .ppt timelines, modern comments,
//! zoom parts, 3D models and embedded fonts.

use slidecore::model::*;
use slidecore::{effects, export, import_native, layouts};

fn deck() -> Pres {
    let mut pres = layouts::new_pres("en", None, "16:9");
    pres.slides[0].elements.clear();
    pres
}

fn text_box(id: &str, text: &str) -> El {
    let mut el = El::new("text", 100.0, 100.0, 300.0, 80.0);
    el.id = id.into();
    el.text = Some(TextBody { paragraphs: vec![Para { runs: vec![Run { text: text.into(), size: 24.0, ..Default::default() }], ..Default::default() }], ..Default::default() });
    el
}

#[test]
fn catalogue_has_the_standard_motion_paths() {
    let c = effects::catalogue();
    for id in [
        "football", "curvyLeft", "curvyRight", "turnDownRight", "turnUpRight", "bean", "curvedSquare", "curvedX", "curvyStar", "invertedSquare", "invertedTriangle", "neutron", "pointyStar",
        "swoosh", "figure8", "verticalFigure8", "figure8Four", "wave2", "buzzsaw", "plus",
    ] {
        assert!(c.paths.iter().any(|p| p.id == id), "{id}");
    }
    assert!(c.paths.len() >= 64, "{}", c.paths.len());
    let mut numbers: Vec<u32> = c.paths.iter().map(|p| p.n).filter(|n| *n > 0).collect();
    let n = numbers.len();
    numbers.sort();
    numbers.dedup();
    assert_eq!(n, numbers.len(), "two paths share a preset number");
    assert!(c.entrance.iter().any(|e| e.id == "colorTypewriter"));
    assert!(c.emphasis.iter().any(|e| e.id == "changeFont"));
}

#[test]
fn new_effects_round_trip_through_pptx_and_odp() {
    for format in ["pptx", "odp"] {
        let mut pres = deck();
        let mut a = text_box("a", "Typed");
        a.anim.push(Anim { kind: "entrance".into(), effect: "colorTypewriter".into(), by: "letter".into(), color: "#00b050".into(), ..Default::default() });
        a.anim.push(Anim { kind: "emphasis".into(), effect: "changeFont".into(), option: "Georgia".into(), order: 1, ..Default::default() });
        let mut b = text_box("b", "Path");
        b.anim.push(Anim { kind: "path".into(), effect: "path".into(), option: "neutron".into(), path: effects::catalogue().paths.iter().find(|p| p.id == "neutron").unwrap().path.clone(), order: 2, ..Default::default() });
        pres.slides[0].elements = vec![a, b];
        let bytes = export(&pres, format).unwrap();
        let back = import_native(&format!("x.{format}"), &bytes).unwrap();
        let els = &back.slides[0].elements;
        let a = els.iter().find(|e| e.plain_text() == "Typed").unwrap();
        assert_eq!(a.anim[0].effect, "colorTypewriter", "{format}");
        assert_eq!(a.anim[0].by, "letter", "{format}");
        assert_eq!(a.anim[1].effect, "changeFont", "{format}");
        assert_eq!(a.anim[1].option, "Georgia", "{format}");
        let b = els.iter().find(|e| e.plain_text() == "Path").unwrap();
        assert_eq!(b.anim[0].kind, "path", "{format}");
        if format == "pptx" {
            assert_eq!(b.anim[0].option, "neutron");
        }
    }
}

fn read_part(bytes: &[u8], name: &str) -> Option<String> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes.to_vec())).ok()?;
    let mut s = String::new();
    std::io::Read::read_to_string(&mut z.by_name(name).ok()?, &mut s).ok()?;
    Some(s)
}

fn part_names(bytes: &[u8]) -> Vec<String> {
    let z = zip::ZipArchive::new(std::io::Cursor::new(bytes.to_vec())).unwrap();
    z.file_names().map(String::from).collect()
}

#[test]
fn threaded_comments_round_trip_with_replies_and_state() {
    let mut pres = deck();
    pres.slides[0].comments = vec![Comment {
        id: "c1".into(),
        author: "Kim Mina".into(),
        initials: "KM".into(),
        text: "Check this\nnumber".into(),
        date: "2026-12-18T10:00:00".into(),
        x: 120.0,
        y: 64.0,
        resolved: true,
        replies: vec![Comment { id: "c1r1".into(), author: "Lee".into(), text: "Done".into(), date: "2026-12-18T11:00:00".into(), ..Default::default() }],
    }];
    let bytes = export(&pres, "pptx").unwrap();
    let names = part_names(&bytes);
    let modern = names.iter().find(|n| n.starts_with("ppt/comments/modernComment_")).expect("a threaded comment part");
    assert!(names.iter().any(|n| n == "ppt/authors.xml"));
    assert!(names.iter().any(|n| n == "ppt/comments/comment1.xml"), "the older list is written too");
    let ct = read_part(&bytes, "[Content_Types].xml").unwrap();
    assert!(ct.contains("application/vnd.ms-powerpoint.comments+xml") && ct.contains("application/vnd.ms-powerpoint.authors+xml"));
    let slide = read_part(&bytes, "ppt/slides/slide1.xml").unwrap();
    assert!(slide.contains("commentRelId"));
    assert!(read_part(&bytes, modern).unwrap().contains("p188:replyLst"));
    let back = import_native("x.pptx", &bytes).unwrap();
    let c = &back.slides[0].comments;
    assert_eq!(c.len(), 1);
    assert_eq!((c[0].author.as_str(), c[0].text.as_str(), c[0].resolved), ("Kim Mina", "Check this\nnumber", true));
    assert_eq!((c[0].x, c[0].y), (120.0, 64.0));
    assert_eq!(c[0].replies.len(), 1);
    assert_eq!(c[0].replies[0].author, "Lee");
}

#[test]
fn zooms_are_real_zoom_frames() {
    let mut pres = deck();
    for i in 0..4 {
        layouts::add_slide(&mut pres, i + 1, "titleOnly", "en");
    }
    pres.assign_ids();
    pres.sections = vec![Section { name: "A".into(), start: 1 }, Section { name: "B".into(), start: 3 }];
    let ids: Vec<String> = pres.slides.iter().map(|s| s.id.clone()).collect();
    let red = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
    let mut slide_zoom = El::new("zoom", 40.0, 40.0, 160.0, 90.0);
    slide_zoom.id = "z1".into();
    slide_zoom.zoom = Some(ids[2].clone());
    slide_zoom.zoom_back = true;
    let mut section_zoom = El::new("zoom", 240.0, 40.0, 160.0, 90.0);
    section_zoom.id = "z2".into();
    section_zoom.zoom = Some(ids[3].clone());
    section_zoom.zoom_end = Some(ids[4].clone());
    pres.slides[0].elements = vec![slide_zoom, section_zoom];
    let mut a = El::new("zoom", 40.0, 300.0, 160.0, 90.0);
    a.id = "s1".into();
    a.zoom = Some(ids[1].clone());
    a.zoom_summary = true;
    let mut b = El::new("zoom", 240.0, 300.0, 160.0, 90.0);
    b.id = "s2".into();
    b.zoom = Some(ids[3].clone());
    b.zoom_summary = true;
    pres.slides[1].elements = vec![a, b];
    let pictures = [("z1".to_string(), red.to_string())].into_iter().collect();
    let bytes = slidecore::export_with(&pres, "pptx", &pictures).unwrap();
    let s1 = read_part(&bytes, "ppt/slides/slide1.xml").unwrap();
    assert!(s1.contains("pslz:sldZm") && s1.contains("psez:sectionZm") && s1.contains("mc:Fallback"), "{s1}");
    assert!(s1.contains(r#"returnToParent="1""#));
    let s2 = read_part(&bytes, "ppt/slides/slide2.xml").unwrap();
    assert!(s2.contains("psuz:summaryZm") && s2.matches("summaryZmObj ").count() == 2, "{s2}");
    let back = import_native("x.pptx", &bytes).unwrap();
    let bids: Vec<String> = back.slides.iter().map(|s| s.id.clone()).collect();
    let z = &back.slides[0].elements;
    assert_eq!(z.len(), 2);
    assert_eq!((z[0].kind.as_str(), z[0].zoom.as_deref(), z[0].zoom_back), ("zoom", Some(bids[2].as_str()), true));
    assert_eq!((z[1].zoom.as_deref(), z[1].zoom_end.as_deref()), (Some(bids[3].as_str()), Some(bids[4].as_str())));
    let s = &back.slides[1].elements;
    assert_eq!(s.len(), 2);
    assert!(s.iter().all(|e| e.zoom_summary && e.kind == "zoom"));
    assert_eq!((s[1].x, s[1].y, s[1].w), (240.0, 300.0, 160.0));
    assert_eq!(s[0].zoom.as_deref(), Some(bids[1].as_str()));
}

fn two_paragraphs(id: &str) -> El {
    let mut el = text_box(id, "First");
    let body = el.text.as_mut().unwrap();
    let mut p = body.paragraphs[0].clone();
    p.runs[0].text = "Second line".into();
    body.paragraphs.push(p);
    el
}

#[test]
fn ppt_keeps_the_whole_timeline() {
    let mut pres = deck();
    let mut a = two_paragraphs("a");
    a.anim.push(Anim { kind: "entrance".into(), effect: "fly".into(), dir: "l".into(), trigger: "click".into(), duration: 0.75, by_paragraph: true, by_level: 1, ..Default::default() });
    a.anim.push(Anim { kind: "emphasis".into(), effect: "spin".into(), trigger: "after".into(), delay: 0.5, duration: 2.0, repeat: 3.0, order: 1, ..Default::default() });
    a.anim.push(Anim { kind: "exit".into(), effect: "fade".into(), trigger: "with".into(), order: 2, accel: 0.3, ..Default::default() });
    let mut b = text_box("b", "Moves");
    let neutron = effects::catalogue().paths.iter().find(|p| p.id == "neutron").unwrap().path.clone();
    b.anim.push(Anim { kind: "path".into(), effect: "path".into(), option: "neutron".into(), path: neutron, trigger: "click".into(), order: 3, ..Default::default() });
    let mut c = text_box("c", "Button");
    c.x = 500.0;
    let mut d = text_box("d", "Shown");
    d.y = 300.0;
    d.anim.push(Anim { kind: "entrance".into(), effect: "zoom".into(), trigger: "click".into(), on_click: "c".into(), order: 4, ..Default::default() });
    let mut e = text_box("e", "Letters");
    e.y = 400.0;
    e.anim.push(Anim { kind: "entrance".into(), effect: "appear".into(), trigger: "click".into(), by: "letter".into(), part_delay: 0.1, order: 5, ..Default::default() });
    pres.slides[0].elements = vec![a, b, c, d, e];
    let bytes = export(&pres, "ppt").unwrap();
    let back = import_native("x.ppt", &bytes).unwrap();
    let els = &back.slides[0].elements;
    let get = |t: &str| els.iter().find(|e| e.plain_text().starts_with(t)).unwrap();
    let a = get("First");
    let kinds: Vec<(&str, &str)> = a.anim.iter().map(|x| (x.kind.as_str(), x.effect.as_str())).collect();
    assert_eq!(kinds, [("entrance", "fly"), ("emphasis", "spin"), ("exit", "fade")], "{:?}", a.anim);
    assert_eq!(a.anim[0].dir, "l");
    assert!(a.anim[0].by_paragraph, "{:?}", a.anim[0]);
    assert_eq!(a.anim[0].duration, 0.75);
    assert_eq!((a.anim[1].trigger.as_str(), a.anim[1].delay, a.anim[1].duration, a.anim[1].repeat), ("after", 0.5, 2.0, 3.0));
    assert_eq!(a.anim[2].trigger, "with");
    assert!((a.anim[2].accel - 0.3).abs() < 1e-6);
    let b = get("Moves");
    assert_eq!((b.anim[0].kind.as_str(), b.anim[0].option.as_str()), ("path", "neutron"));
    let c = get("Button");
    let d = get("Shown");
    assert_eq!(d.anim[0].effect, "zoom");
    assert!(!c.id.is_empty() && d.anim[0].on_click == c.id, "{} / {}", c.id, d.anim[0].on_click);
    let e = get("Letters");
    assert_eq!((e.anim[0].effect.as_str(), e.anim[0].by.as_str()), ("appear", "letter"));
    // A timeline as another program writes it: read the same way.
    let xml = r#"<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="5" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="6" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="1026"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set><p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="7" dur="500"/><p:tgtEl><p:spTgt spid="1026"/></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>"#;
    let blob = slidecore::ppt_time::write(xml, &|_| Vec::new()).unwrap();
    let again = slidecore::ppt_time::read(&blob, &|_| Vec::new()).unwrap();
    assert!(again.contains(r#"presetID="10""#) && again.contains(r#"filter="fade""#) && again.contains(r#"spid="1026""#));
}
