//! Legacy binary presentations written, then read back.
use slidecore::model::*;
use std::io::Read;

const PNG: [u8; 70] = [
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89, 0, 0, 0, 0x0D, 0x49, 0x44, 0x41, 0x54, 0x78, 0xDA, 0x63, 0xFC, 0xCF, 0xC0, 0xF0, 0x1F, 0, 0x05, 0x05, 0x02, 0, 0x5F, 0xC8, 0xF1, 0xD2, 0, 0, 0, 0, 0x49,
    0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
];

fn png_url() -> String {
    slidecore::util::data_url(&PNG, "p.png")
}

fn run(text: &str, size: f64, color: &str) -> Run {
    Run::new(text, "Arial", size, color)
}

fn para(runs: Vec<Run>) -> Para {
    Para { runs, ..Default::default() }
}

fn text_el(kind: &str, ph: Option<&str>, x: f64, y: f64, w: f64, h: f64, paras: Vec<Para>) -> El {
    let mut el = El::new(kind, x, y, w, h);
    el.placeholder = ph.map(String::from);
    el.text = Some(TextBody { paragraphs: paras, ..Default::default() });
    el
}

fn near(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1.0
}

fn sample() -> Pres {
    let mut pres = Pres { width: 720.0, height: 540.0, ..Default::default() };

    // 1: a title slide.
    let mut s1 = Slide { id: "a".into(), layout: "title".into(), ..Default::default() };
    s1.elements.push(text_el("text", Some("title"), 54.0, 160.0, 612.0, 110.0, vec![para(vec![run("Annual report", 44.0, "#1f3864")])]));
    s1.elements.push(text_el("text", Some("subtitle"), 108.0, 290.0, 504.0, 80.0, vec![para(vec![run("Second line", 24.0, "#595959")])]));
    s1.notes = "Welcome everyone\nSecond note line".into();
    pres.slides.push(s1);

    // 2: title + body with bullets, levels and run formatting; shapes, a line, a picture.
    let mut s2 = Slide { id: "b".into(), layout: "titleContent".into(), ..Default::default() };
    s2.elements.push(text_el("text", Some("title"), 36.0, 20.0, 648.0, 80.0, vec![para(vec![run("Agenda", 40.0, "#000000")])]));
    let mut p1 = para(vec![run("Bold ", 28.0, "#ff0000"), Run { italic: true, underline: true, ..run("italic", 28.0, "#0000ff") }]);
    p1.runs[0].bold = true;
    p1.bullet = Some(Bullet::char("•"));
    let mut p2 = para(vec![Run { font: "Georgia".into(), ..run("Deeper", 20.0, "#00aa00") }]);
    p2.level = 1;
    p2.bullet = Some(Bullet::char("–"));
    let mut p3 = para(vec![run("Centered\nbreak", 18.0, "#333333")]);
    p3.align = "center".into();
    s2.elements.push(text_el("text", Some("body"), 36.0, 110.0, 400.0, 300.0, vec![p1, p2, p3]));
    let mut ell = El::new("shape", 450.0, 120.0, 120.0, 80.0);
    ell.shape = Some("ellipse".into());
    ell.fill = Some(Fill::solid("#336699"));
    ell.line = Some(Line::new("#ff8800", 2.0));
    ell.rot = 30.0;
    ell.flip_h = true;
    s2.elements.push(ell);
    let mut rr = El::new("shape", 450.0, 220.0, 100.0, 60.0);
    rr.shape = Some("roundRect".into());
    rr.fill = Some(Fill::solid("#ffcc00"));
    rr.rot = 90.0;
    rr.flip_v = true;
    s2.elements.push(rr);
    let mut ln = El::new("line", 100.0, 450.0, 300.0, 0.0);
    ln.shape = Some("line".into());
    ln.line = Some(Line { dash: "dash".into(), ..Line::new("#00ff00", 3.0) });
    ln.arrow = Some(Arrow { head: "triangle".into(), tail: "none".into() });
    s2.elements.push(ln);
    let mut img = El::new("image", 600.0, 400.0, 64.0, 64.0);
    img.src = Some(png_url());
    img.crop = Some(Crop { l: 0.1, t: 0.0, r: 0.25, b: 0.0 });
    s2.elements.push(img);
    pres.slides.push(s2);

    // 3: own background, a group, the master hidden, a hidden slide with timing.
    let mut s3 = Slide { id: "c".into(), layout: "blank".into(), background: Some(Fill::solid("#112233")), hide_master: true, hidden: true, ..Default::default() };
    s3.transition = Some(Transition { kind: "push".into(), dir: "u".into(), duration: 0.5, advance_on_click: true, advance_after: Some(3.0), ..Default::default() });
    let mut a = El::new("shape", 100.0, 100.0, 80.0, 40.0);
    a.fill = Some(Fill::solid("#aa0000"));
    let mut b = El::new("shape", 200.0, 160.0, 60.0, 60.0);
    b.shape = Some("triangle".into());
    b.fill = Some(Fill::solid("#00aa00"));
    let mut g = El::new("group", 100.0, 100.0, 160.0, 120.0);
    g.children = vec![a, b];
    s3.elements.push(g);
    let mut tb = text_el("text", None, 300.0, 300.0, 200.0, 40.0, vec![para(vec![run("Loose text", 14.0, "#ffffff")])]);
    tb.text.as_mut().unwrap().v_align = "middle".into();
    s3.elements.push(tb);
    pres.slides.push(s3);

    // A master decoration.
    let mut deco = El::new("shape", 0.0, 520.0, 720.0, 20.0);
    deco.fill = Some(Fill::solid("#4472c4"));
    pres.master = Some(Master { elements: vec![deco], ..Default::default() });
    pres
}

fn streams(bytes: &[u8]) -> Vec<String> {
    let cfb = cfb::CompoundFile::open(std::io::Cursor::new(bytes)).unwrap();
    cfb.read_root_storage().map(|e| e.name().to_string()).collect()
}

#[test]
fn compound_file_and_streams() {
    let bytes = slidecore::export(&sample(), "ppt").unwrap();
    assert!(bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]));
    let names = streams(&bytes);
    for want in ["PowerPoint Document", "Current User", "Pictures"] {
        assert!(names.iter().any(|n| n == want), "{want} missing from {names:?}");
    }
    // The current user atom points at the user edit.
    let mut cfb = cfb::CompoundFile::open(std::io::Cursor::new(&bytes[..])).unwrap();
    let mut cu = Vec::new();
    cfb.open_stream("/Current User").unwrap().read_to_end(&mut cu).unwrap();
    assert_eq!(u32::from_le_bytes(cu[12..16].try_into().unwrap()), 0xE391_C05F);
    let edit = u32::from_le_bytes(cu[16..20].try_into().unwrap()) as usize;
    let mut doc = Vec::new();
    cfb.open_stream("/PowerPoint Document").unwrap().read_to_end(&mut doc).unwrap();
    assert_eq!(u16::from_le_bytes([doc[edit + 2], doc[edit + 3]]), 0x0FF5);
    let mut pics = Vec::new();
    cfb.open_stream("/Pictures").unwrap().read_to_end(&mut pics).unwrap();
    assert!(pics.windows(4).any(|w| w == [0x89, b'P', b'N', b'G']));
}

#[test]
fn slides_read_back() {
    let pres = sample();
    let bytes = slidecore::export(&pres, "ppt").unwrap();
    let p = slidecore::import_native("x.ppt", &bytes).unwrap();
    assert_eq!((p.width, p.height), (720.0, 540.0));
    assert_eq!(p.slides.len(), 3);

    // Slide 1: title layout, title and subtitle, notes.
    let s = &p.slides[0];
    assert_eq!(s.layout, "title");
    let title = s.elements.iter().find(|e| e.placeholder.as_deref() == Some("title")).unwrap();
    assert_eq!(title.plain_text(), "Annual report");
    assert!(near(title.x, 54.0) && near(title.y, 160.0) && near(title.w, 612.0) && near(title.h, 110.0));
    let r = &title.text.as_ref().unwrap().paragraphs[0].runs[0];
    assert_eq!((r.size, r.color.as_str(), r.font.as_str()), (44.0, "#1f3864", "Arial"));
    let sub = s.elements.iter().find(|e| e.placeholder.as_deref() == Some("subtitle")).unwrap();
    assert_eq!(sub.plain_text(), "Second line");
    assert_eq!(s.notes, "Welcome everyone\nSecond note line");
    assert!(s.background.is_none());

    // Slide 2: body formatting.
    let s = &p.slides[1];
    assert_eq!(s.layout, "titleContent");
    assert_eq!(s.notes, "");
    let body = s.elements.iter().find(|e| e.placeholder.as_deref() == Some("body")).unwrap();
    let paras = &body.text.as_ref().unwrap().paragraphs;
    assert_eq!(paras.len(), 3);
    assert_eq!(paras[0].plain(), "Bold italic");
    assert!(paras[0].bullet.is_some());
    assert_eq!(paras[0].runs.len(), 2);
    assert!(paras[0].runs[0].bold && !paras[0].runs[0].italic);
    assert_eq!(paras[0].runs[0].color, "#ff0000");
    assert!(paras[0].runs[1].italic && paras[0].runs[1].underline && !paras[0].runs[1].bold);
    assert_eq!(paras[0].runs[1].color, "#0000ff");
    assert_eq!(paras[1].level, 1);
    assert_eq!(paras[1].runs[0].font, "Georgia");
    assert_eq!(paras[1].runs[0].size, 20.0);
    assert_eq!(paras[2].align, "center");
    assert!(paras[2].bullet.is_none());
    assert_eq!(paras[2].plain(), "Centered\nbreak");

    let ell = s.elements.iter().find(|e| e.shape.as_deref() == Some("ellipse")).unwrap();
    assert!(near(ell.x, 450.0) && near(ell.y, 120.0) && near(ell.w, 120.0) && near(ell.h, 80.0));
    assert_eq!(ell.rot, 30.0);
    assert!(ell.flip_h);
    assert_eq!(ell.fill, Some(Fill::solid("#336699")));
    assert_eq!(ell.line.as_ref().unwrap().color, "#ff8800");
    assert_eq!(ell.line.as_ref().unwrap().width, 2.0);
    // Turned by 90°: the box comes back unturned.
    let rr = s.elements.iter().find(|e| e.shape.as_deref() == Some("roundRect")).unwrap();
    assert!(near(rr.x, 450.0) && near(rr.y, 220.0) && near(rr.w, 100.0) && near(rr.h, 60.0), "{rr:?}");
    assert_eq!(rr.rot, 90.0);
    assert!(rr.flip_v);

    let ln = s.elements.iter().find(|e| e.kind == "line").unwrap();
    let l = ln.line.as_ref().unwrap();
    assert_eq!((l.color.as_str(), l.width, l.dash.as_str()), ("#00ff00", 3.0, "dash"));
    assert_eq!(ln.arrow.as_ref().unwrap().head, "triangle");
    assert_eq!(ln.arrow.as_ref().unwrap().tail, "none");
    assert!(near(ln.x, 100.0) && near(ln.y, 450.0) && near(ln.w, 300.0) && near(ln.h, 0.0));

    let img = s.elements.iter().find(|e| e.kind == "image").unwrap();
    assert_eq!(img.src.as_deref(), Some(png_url().as_str()));
    let c = img.crop.as_ref().unwrap();
    assert!((c.l - 0.1).abs() < 0.001 && (c.r - 0.25).abs() < 0.001 && c.t == 0.0);
    assert!(near(img.x, 600.0) && near(img.w, 64.0));

    // Slide 3: own background, group with two children, master hidden, transition.
    let s = &p.slides[2];
    assert_eq!(s.background, Some(Fill::solid("#112233")));
    assert!(s.hide_master && s.hidden);
    let t = s.transition.as_ref().unwrap();
    assert_eq!((t.kind.as_str(), t.dir.as_str(), t.advance_after), ("push", "u", Some(3.0)));
    let g = s.elements.iter().find(|e| e.kind == "group").unwrap();
    assert_eq!(g.children.len(), 2);
    let a = &g.children[0];
    assert!(near(a.x, 100.0) && near(a.y, 100.0) && near(a.w, 80.0) && near(a.h, 40.0), "{a:?}");
    assert_eq!(a.fill, Some(Fill::solid("#aa0000")));
    let b = &g.children[1];
    assert_eq!(b.shape.as_deref(), Some("triangle"));
    assert!(near(b.x, 200.0) && near(b.y, 160.0) && near(b.w, 60.0) && near(b.h, 60.0), "{b:?}");
    let tb = s.elements.iter().find(|e| e.plain_text() == "Loose text").unwrap();
    assert_eq!(tb.kind, "text");
    assert_eq!(tb.text.as_ref().unwrap().v_align, "middle");
    assert_eq!(tb.text.as_ref().unwrap().paragraphs[0].runs[0].color, "#ffffff");

    // The master: its decoration, the theme's colours and background.
    let m = p.master.as_ref().unwrap();
    assert_eq!(m.elements.len(), 1);
    assert_eq!(m.elements[0].fill, Some(Fill::solid("#4472c4")));
    assert_eq!(p.theme.colors.accent1, pres.theme.colors.accent1);
    assert_eq!(p.theme.background.main_color(), pres.theme.background.main_color());

    // And it goes on to other formats.
    let back = slidecore::import("y.pptx", &slidecore::export(&p, "pptx").unwrap()).unwrap();
    assert_eq!(back.slides.len(), 3);
}

#[test]
fn widescreen_and_rewrite_are_stable() {
    let mut pres = sample();
    pres.width = 960.0;
    pres.height = 540.0;
    let once = slidecore::import_native("x.ppt", &slidecore::export(&pres, "ppt").unwrap()).unwrap();
    assert_eq!((once.width, once.height), (960.0, 540.0));
    let twice = slidecore::import_native("x.ppt", &slidecore::export(&once, "ppt").unwrap()).unwrap();
    assert_eq!(twice.slides.len(), once.slides.len());
    for (a, b) in once.slides.iter().zip(&twice.slides) {
        assert_eq!(a.elements.len(), b.elements.len());
        assert_eq!(a.notes, b.notes);
        let ta: Vec<String> = a.elements.iter().map(|e| e.plain_text()).collect();
        let tb: Vec<String> = b.elements.iter().map(|e| e.plain_text()).collect();
        assert_eq!(ta, tb);
    }
}

/// A drawing of QuickDraw stays the file it is, in both formats, and is shown.
#[test]
fn quickdraw_pictures_round_trip() {
    let words = |v: &[u16]| v.iter().flat_map(|n| n.to_be_bytes()).collect::<Vec<u8>>();
    let pict = [vec![0; 512], words(&[0, 0, 0, 40, 60]), vec![0x11, 1, 0x31], words(&[5, 5, 20, 30]), vec![0xFF]].concat();
    let url = slidecore::util::picture_url(&pict, "a.pct");
    assert!(url.starts_with("data:image/svg+xml;base64,"), "{url}");
    let mut el = El::new("image", 100.0, 100.0, 120.0, 80.0);
    el.src = Some(url);
    let pres = Pres { slides: vec![Slide { id: "s".into(), layout: "blank".into(), elements: vec![el], ..Default::default() }], ..Default::default() };
    for ext in ["ppt", "pptx"] {
        let p = slidecore::import(&format!("p.{ext}"), &slidecore::export(&pres, ext).unwrap()).unwrap();
        let e = p.slides[0].elements.iter().find(|e| e.kind == "image").expect(ext);
        let (kind, file) = slidecore::util::picture_file(e.src.as_deref().unwrap()).unwrap();
        assert_eq!(kind, "image/x-pict", "{ext}");
        assert!(pict.ends_with(&file) && file.len() >= pict.len() - 512, "{ext}");
    }
}

#[test]
fn other_objects_are_written() {
    let mut pres = Pres::default();
    let mut slide = Slide { id: "t".into(), layout: "blank".into(), ..Default::default() };

    let mut table = El::new("table", 50.0, 50.0, 400.0, 100.0);
    let cell = |s: &str| Cell { text: TextBody { paragraphs: vec![para(vec![run(s, 14.0, "#000000")])], ..Default::default() }, ..Default::default() };
    table.table = Some(Table { rows: vec![vec![cell("H1"), cell("H2")], vec![cell("a"), cell("b")]], col_widths: vec![200.0, 200.0], row_heights: vec![50.0, 50.0], ..Default::default() });
    slide.elements.push(table);

    let mut chart = El::new("chart", 500.0, 50.0, 300.0, 200.0);
    chart.chart = Some(Chart { title: "Sales".into(), categories: vec!["Q1".into()], series: vec![Series { name: "A".into(), values: vec![1.0], ..Default::default() }], ..Default::default() });
    slide.elements.push(chart);

    let mut diagram = El::new("diagram", 50.0, 200.0, 300.0, 100.0);
    diagram.diagram = Some(Diagram { nodes: vec![DiagramNode { text: "One".into(), level: 0, pic: None }, DiagramNode { text: "Two".into(), level: 0, pic: None }], ..Default::default() });
    let mut n1 = text_el("shape", None, 50.0, 200.0, 140.0, 100.0, vec![para(vec![run("One", 18.0, "#ffffff")])]);
    n1.fill = Some(Fill::solid("#4472c4"));
    let mut n2 = text_el("shape", None, 210.0, 200.0, 140.0, 100.0, vec![para(vec![run("Two", 18.0, "#ffffff")])]);
    n2.fill = Some(Fill::solid("#4472c4"));
    diagram.children = vec![n1, n2];
    slide.elements.push(diagram);

    let mut empty_diagram = El::new("diagram", 50.0, 320.0, 300.0, 100.0);
    empty_diagram.diagram = Some(Diagram { nodes: vec![DiagramNode { text: "Lone".into(), level: 0, pic: None }], ..Default::default() });
    slide.elements.push(empty_diagram);

    let mut math = El::new("math", 400.0, 300.0, 200.0, 50.0);
    math.math = Some(MathObj { latex: "E = mc^2".into(), size: 24.0, ..Default::default() });
    slide.elements.push(math);

    let mut video = El::new("media", 620.0, 300.0, 160.0, 90.0);
    video.src = Some("data:video/mp4;base64,AAAA".into());
    video.media = Some(MediaInfo { kind: "video".into(), mime: "video/mp4".into(), poster: Some(png_url()), ..Default::default() });
    slide.elements.push(video);
    let mut audio = El::new("media", 620.0, 400.0, 60.0, 60.0);
    audio.media = Some(MediaInfo { kind: "audio".into(), mime: "audio/mpeg".into(), ..Default::default() });
    slide.elements.push(audio);

    let mut zoom = El::new("zoom", 800.0, 50.0, 120.0, 70.0);
    zoom.zoom = Some("t".into());
    slide.elements.push(zoom);

    let mut svg = El::new("image", 800.0, 150.0, 50.0, 50.0);
    svg.src = Some("data:image/svg+xml;base64,PHN2Zy8+".into());
    slide.elements.push(svg);
    pres.slides.push(slide);

    let bytes = slidecore::export(&pres, "ppt").unwrap();
    let p = slidecore::import_native("o.ppt", &bytes).unwrap();
    let s = &p.slides[0];
    let texts: Vec<String> = s.elements.iter().flat_map(|e| std::iter::once(e.plain_text()).chain(e.children.iter().map(|c| c.plain_text()))).collect();
    for want in ["Sales", "One", "Two", "Lone", "E = mc^2", "▶ Audio", "Slide 1"] {
        assert!(texts.iter().any(|t| t == want), "{want} missing from {texts:?}");
    }
    // The table comes back as one, with the look its style gave it.
    let t = s.elements.iter().find_map(|e| e.table.as_ref()).unwrap();
    assert_eq!((t.rows.len(), &t.col_widths, &t.row_heights), (2, &vec![200.0, 200.0], &vec![50.0, 50.0]));
    assert_eq!(t.rows[0][0].fill, Some(Fill::solid(&pres.theme.colors.accent1)));
    assert_eq!(t.rows[0][0].text.paragraphs[0].runs[0].color, "#ffffff");
    assert_eq!((t.rows[0][1].plain(), t.rows[1][1].plain()), ("H2".to_string(), "b".to_string()));
    // The video's poster is a picture; the SVG became an empty frame.
    assert_eq!(s.elements.iter().filter(|e| e.kind == "image").count(), 1);
    assert!(s.elements.iter().any(|e| near(e.x, 800.0) && near(e.y, 150.0) && e.fill == Some(Fill::None)));
}

#[test]
fn empty_and_odd_presentations_write() {
    // No slides: still a well-formed file (the reader then says there are no slides).
    let bytes = slidecore::export(&Pres::default(), "ppt").unwrap();
    assert!(bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]));
    assert!(slidecore::import_native("e.ppt", &bytes).is_err());
    // Built-in templates write and read back with the same slide count and texts.
    for id in ["businessPlan", "pitchDeck"] {
        let pres = slidecore::templates::build(id, "en").unwrap();
        let p = slidecore::import_native("t.ppt", &slidecore::export(&pres, "ppt").unwrap()).unwrap();
        assert_eq!(p.slides.len(), pres.slides.len());
        let title = |s: &Slide| s.elements.iter().find(|e| e.placeholder.as_deref() == Some("title")).map(|e| e.plain_text());
        for (a, b) in pres.slides.iter().zip(&p.slides) {
            assert_eq!(title(a), title(b));
        }
    }
}

