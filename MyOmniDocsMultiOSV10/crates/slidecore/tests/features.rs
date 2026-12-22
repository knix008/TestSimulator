//! Diagrams, media, equations, zooms, links, comments, sections, the master's drawing and show
//! settings: laid out, written to pptx / odp and read back.
use slidecore::diagram;
use slidecore::model::*;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

fn sample() -> Pres {
    let mut pres = Pres::default();
    let theme = pres.theme.clone();
    let mut s1 = Slide { id: "a".into(), name: "Intro".into(), ..Default::default() };
    // A diagram, laid out.
    let d = diagram::sample("orgChart", "en");
    let mut dg = El::new("diagram", 100.0, 80.0, 600.0, 360.0);
    dg.children = diagram::layout(&d, dg.x, dg.y, dg.w, dg.h, &theme);
    dg.diagram = Some(d);
    s1.elements.push(dg);
    // A video with its poster, autoplaying in a loop.
    let mut v = El::new("media", 720.0, 40.0, 200.0, 120.0);
    v.src = Some("data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQ==".into());
    v.media = Some(MediaInfo { kind: "video".into(), mime: "video/mp4".into(), autoplay: true, looping: true, poster: Some(PNG.into()), ..Default::default() });
    s1.elements.push(v);
    // An equation.
    let mut m = El::new("math", 100.0, 460.0, 300.0, 60.0);
    m.math = Some(MathObj { latex: r"\frac{a}{b}+x^{2}".into(), mathml: String::new(), size: 24.0, color: String::new() });
    s1.elements.push(m);
    // A zoom to slide 2, and a button that goes to the next slide.
    let mut z = El::new("zoom", 720.0, 200.0, 160.0, 90.0);
    z.zoom = Some("b".into());
    s1.elements.push(z);
    let mut b = El::new("shape", 720.0, 320.0, 120.0, 40.0);
    b.shape = Some("actionButtonForwardNext".into());
    b.link = Some("#next".into());
    s1.elements.push(b);
    // A comment.
    s1.comments.push(Comment { id: "c1".into(), author: "Reviewer".into(), initials: "RV".into(), text: "Check the numbers".into(), date: "2026-12-18T10:20:30Z".into(), x: 40.0, y: 60.0, ..Default::default() });
    // A shape that moves along a path.
    let mut mover = El::new("shape", 20.0, 20.0, 40.0, 40.0);
    mover.shape = Some("ellipse".into());
    mover.fill = Some(Fill::solid("#ff0000"));
    mover.anim.push(Anim { kind: "path".into(), effect: "path".into(), path: "M0 0 L200 100".into(), duration: 2.0, ..Default::default() });
    s1.elements.push(mover);

    let mut s2 = Slide { id: "b".into(), hide_master: true, ..Default::default() };
    s2.transition = Some(Transition { kind: "morph".into(), duration: 1.0, advance_on_click: true, ..Default::default() });
    let mut back = El::new("text", 40.0, 40.0, 200.0, 40.0);
    back.text = Some(TextBody { paragraphs: vec![slidecore::layouts::plain_para(&theme, "Back", 18.0, false, "left")], ..Default::default() });
    back.link = Some("#slide=a".into());
    s2.elements.push(back);
    pres.slides = vec![s1, s2, Slide { id: "c".into(), ..Default::default() }];
    pres.sections = vec![Section { name: "Start".into(), start: 0 }, Section { name: "End".into(), start: 2 }];
    let mut band = El::new("shape", 0.0, 520.0, 960.0, 20.0);
    band.fill = Some(Fill::solid("#00aa00"));
    pres.master = Some(Master { elements: vec![band], ..Default::default() });
    pres.show = Some(ShowSettings { looping: true, use_timings: false, ..Default::default() });
    pres.guides = vec![Guide { dir: "h".into(), pos: 270.0 }, Guide { dir: "v".into(), pos: 480.0 }];
    pres.assign_ids();
    pres
}

fn find<'a>(s: &'a Slide, kind: &str) -> &'a El {
    s.elements.iter().find(|e| e.kind == kind).unwrap_or_else(|| panic!("no {kind}: {:?}", s.elements.iter().map(|e| &e.kind).collect::<Vec<_>>()))
}

#[test]
fn every_diagram_layout_fills_its_box() {
    let theme = Pres::default().theme;
    assert!(diagram::LAYOUTS.len() >= 20);
    for (id, _) in diagram::LAYOUTS {
        let d = diagram::sample(id, "ko");
        assert!(!d.nodes.is_empty(), "{id}: no sample");
        let (x, y, w, h) = (50.0, 40.0, 600.0, 400.0);
        let els = diagram::layout(&d, x, y, w, h, &theme);
        assert!(!els.is_empty(), "{id}: nothing laid out");
        let mut texts = 0;
        for e in &els {
            e.walk(&mut |e| {
                assert!(e.x >= x - 1.0 && e.y >= y - 1.0 && e.x + e.w <= x + w + 1.0 && e.y + e.h <= y + h + 1.0, "{id}: {} at {},{} {}×{} is outside", e.kind, e.x, e.y, e.w, e.h);
                if e.text.as_ref().is_some_and(|t| t.paragraphs.iter().any(|p| p.runs.iter().any(|r| !r.text.is_empty()))) {
                    texts += 1;
                }
            });
        }
        assert!(texts > 0, "{id}: no text");
        // Every colour set and look lays out too.
        for c in diagram::COLORS {
            for st in diagram::STYLES {
                let d2 = Diagram { colors: c.into(), style: st.into(), ..d.clone() };
                assert!(!diagram::layout(&d2, x, y, w, h, &theme).is_empty());
            }
        }
    }
    // An outline as text and back.
    let d = diagram::sample("orgChart", "en");
    assert_eq!(diagram::from_text(&diagram::to_text(&d)), d.nodes);
}

#[test]
fn pptx_keeps_the_new_objects() {
    let pres = sample();
    let bytes = slidecore::export(&pres, "pptx").unwrap();
    let p = slidecore::import("x.pptx", &bytes).unwrap();
    let s1 = &p.slides[0];
    // The diagram: its outline and look, and the drawn shapes.
    let dg = find(s1, "diagram");
    let d = dg.diagram.as_ref().unwrap();
    assert_eq!(d.layout, "orgChart");
    assert_eq!(d.nodes, pres.slides[0].elements[0].diagram.as_ref().unwrap().nodes);
    assert!(!dg.children.is_empty());
    assert!((dg.x - 100.0).abs() < 0.5 && (dg.w - 600.0).abs() < 0.5);
    assert!(dg.children.iter().all(|c| c.x >= 99.0 && c.y >= 79.0), "children are placed on the slide");
    // The clip.
    let v = find(s1, "media");
    let info = v.media.as_ref().unwrap();
    assert_eq!((info.kind.as_str(), info.autoplay, info.looping), ("video", true, true));
    assert!(v.src.as_deref().unwrap().starts_with("data:video/mp4;base64,"));
    assert!(info.poster.is_some());
    // The equation.
    let m = find(s1, "math");
    let mo = m.math.as_ref().unwrap();
    assert!(mo.latex.contains("frac") && mo.latex.contains("x^"), "{}", mo.latex);
    assert!(mo.mathml.contains("<mfrac"));
    // Zoom and links.
    assert_eq!(find(s1, "zoom").zoom.as_deref(), Some(p.slides[1].id.as_str()));
    assert!(s1.elements.iter().any(|e| e.link.as_deref() == Some("#next")));
    assert_eq!(p.slides[1].elements.iter().find_map(|e| e.link.clone()), Some(format!("#slide={}", p.slides[0].id)));
    // Comment.
    let c = &s1.comments[0];
    assert_eq!((c.author.as_str(), c.text.as_str(), c.x, c.y), ("Reviewer", "Check the numbers", 40.0, 60.0));
    // Motion path.
    let a = s1.elements.iter().flat_map(|e| e.anim.iter()).find(|a| a.kind == "path").expect("motion path");
    let nums: Vec<f64> = a.path.split(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-')).filter_map(|v| v.parse().ok()).collect();
    assert!(a.path.starts_with('M') && nums.len() == 4 && (nums[2] - 200.0).abs() < 0.5 && (nums[3] - 100.0).abs() < 0.5, "{}", a.path);
    // Morph, master, sections, show settings, guides.
    assert_eq!(p.slides[1].transition.as_ref().unwrap().kind, "morph");
    assert!(p.slides[1].hide_master && !s1.hide_master);
    assert_eq!(p.master.as_ref().unwrap().elements.len(), 1);
    assert_eq!(p.sections, pres.sections);
    assert_eq!(p.show, pres.show);
    assert_eq!(p.guides, pres.guides);
    // Written again, the same.
    let again = slidecore::import("x.pptx", &slidecore::export(&p, "pptx").unwrap()).unwrap();
    assert_eq!(again.slides[0].elements.iter().map(|e| e.kind.clone()).collect::<Vec<_>>(), s1.elements.iter().map(|e| e.kind.clone()).collect::<Vec<_>>());
}

#[test]
fn odp_keeps_the_new_objects() {
    let pres = sample();
    let bytes = slidecore::export(&pres, "odp").unwrap();
    let p = slidecore::import_native("x.odp", &bytes).unwrap();
    let s1 = &p.slides[0];
    let dg = find(s1, "diagram");
    assert_eq!(dg.diagram.as_ref().unwrap().layout, "orgChart");
    assert!(!dg.children.is_empty());
    let v = find(s1, "media");
    let info = v.media.as_ref().unwrap();
    assert!(info.autoplay && info.looping && info.poster.is_some());
    assert!(v.src.as_deref().unwrap().starts_with("data:video/mp4;base64,"));
    let mo = find(s1, "math").math.clone().unwrap();
    assert!(mo.latex.contains("frac"), "{}", mo.latex);
    assert_eq!(mo.size, 24.0);
    assert_eq!(find(s1, "zoom").zoom.as_deref(), Some(p.slides[1].id.as_str()));
    assert!(s1.elements.iter().any(|e| e.link.as_deref() == Some("#next")));
    assert_eq!(p.slides[1].elements.iter().find_map(|e| e.link.clone()), Some(format!("#slide={}", p.slides[0].id)));
    let c = &s1.comments[0];
    assert_eq!((c.author.as_str(), c.text.as_str()), ("Reviewer", "Check the numbers"));
    assert!((c.x - 40.0).abs() < 0.5);
    assert_eq!(p.slides[1].transition.as_ref().unwrap().kind, "morph");
    assert!(p.slides[1].hide_master);
    let band = &p.master.as_ref().unwrap().elements[0];
    assert_eq!(band.fill.as_ref().and_then(|f| f.main_color()), Some("#00aa00"));
    assert_eq!(p.sections, pres.sections);
    assert_eq!(p.show, pres.show);
    assert_eq!(p.guides, pres.guides);
}

#[test]
fn ppt_writes_the_new_objects_readably() {
    let pres = sample();
    let bytes = slidecore::export(&pres, "ppt").unwrap();
    let p = slidecore::import_native("x.ppt", &bytes).unwrap();
    assert_eq!(p.slides.len(), 3);
    // The diagram's shapes come back as a group with its texts.
    let mut texts = String::new();
    for e in &p.slides[0].elements {
        e.walk(&mut |e| {
            if let Some(t) = &e.text {
                for para in &t.paragraphs {
                    for r in &para.runs {
                        texts.push_str(&r.text);
                    }
                }
            }
        });
    }
    let first = &pres.slides[0].elements[0].diagram.as_ref().unwrap().nodes[0].text;
    assert!(texts.contains(first.as_str()), "{texts}");
    assert!(p.slides[1].hide_master);
}

#[test]
fn picture_diagrams_keep_their_pictures() {
    let mut pres = Pres::default();
    let theme = pres.theme.clone();
    let mut d = diagram::sample("captionedPictures", "en");
    for n in d.nodes.iter_mut().filter(|n| n.level == 0).take(2) {
        n.pic = Some(PNG.into());
    }
    let mut dg = El::new("diagram", 60.0, 60.0, 600.0, 360.0);
    dg.children = diagram::layout(&d, dg.x, dg.y, dg.w, dg.h, &theme);
    dg.diagram = Some(d.clone());
    pres.slides = vec![Slide { id: "a".into(), elements: vec![dg], ..Default::default() }];
    pres.assign_ids();
    for format in ["pptx", "odp", "ppt"] {
        let back = slidecore::import(&format!("x.{format}"), &slidecore::export(&pres, format).unwrap()).unwrap();
        let el = back.slides[0].elements.iter().find(|e| e.kind == "diagram").unwrap_or_else(|| panic!("{format}: no diagram"));
        let got = el.diagram.as_ref().unwrap();
        assert_eq!(got.layout, "captionedPictures", "{format}");
        assert_eq!(got.nodes.iter().filter(|n| n.pic.is_some()).count(), 2, "{format}: node pictures");
        assert_eq!(el.children.iter().filter(|c| c.kind == "image").count(), 2, "{format}: pictures drawn");
    }
}
