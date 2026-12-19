//! Everything the model can say, written to each format and read back: layouts, masters, effects
//! with their options, transitions, shows, notes and handout looks, text and table details, files.
use slidecore::model::*;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
const WAV: &str = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

fn text(theme: &Theme, lines: &[&str]) -> TextBody {
    TextBody { paragraphs: lines.iter().map(|l| slidecore::layouts::plain_para(theme, l, 20.0, false, "left")).collect(), ..Default::default() }
}

fn shape(theme: &Theme, id: &str, lines: &[&str]) -> El {
    let mut e = El::new("shape", 100.0, 100.0, 300.0, 150.0);
    e.id = id.into();
    e.name = id.into();
    e.shape = Some("rect".into());
    e.fill = Some(Fill::solid("#336699"));
    e.text = Some(text(theme, lines));
    e
}

fn deck() -> Pres {
    let mut p = Pres::default();
    let theme = p.theme.clone();
    let snd = Sound { name: "Chime".into(), src: WAV.into(), ..Default::default() };
    // A layout of one's own on a second master with another theme.
    p.layouts = slidecore::deck::built_in(p.width, p.height, &theme, "en");
    let mut other = theme.clone();
    other.name = "Second".into();
    other.id = "second".into();
    other.background = Fill::solid("#fff2cc");
    let mut stripe = El::new("shape", 0.0, 0.0, 960.0, 12.0);
    stripe.fill = Some(Fill::solid("#cc0000"));
    stripe.shape = Some("rect".into());
    p.masters = vec![Master { id: "m1".into(), name: "Second".into(), theme: Some(other), elements: vec![stripe.clone()] }];
    let mut own = p.layouts[1].clone();
    own.id = "l10".into();
    own.name = "My layout".into();
    own.master = "m1".into();
    stripe.y = 528.0;
    own.elements.push(stripe);
    p.layouts.push(own);

    let mut s1 = Slide { id: "a".into(), name: "One".into(), ..Default::default() };
    let mut e = shape(&theme, "e1", &["First", "Second", "Third"]);
    let t = e.text.as_mut().unwrap();
    (t.columns, t.column_gap) = (2, 18.0);
    let para = &mut t.paragraphs[0];
    para.line_exact = 30.0;
    para.tabs = vec![TabStop { pos: 72.0, align: "left".into() }, TabStop { pos: 200.0, align: "right".into() }];
    let r = &mut para.runs[0];
    (r.underline, r.underline_kind, r.underline_color, r.small_caps) = (true, "wavy".into(), "#ff0000".into(), true);
    let r = &mut t.paragraphs[1].runs[0];
    (r.strike, r.double_strike) = (true, true);
    t.paragraphs[2].bullet = Some(Bullet { kind: "picture".into(), src: PNG.into(), ..Default::default() });
    (t.paragraphs[2].margin_left, t.paragraphs[2].indent) = (20.0, -20.0);
    e.anim = vec![
        Anim { effect: "fly".into(), dir: "l".into(), by_paragraph: true, duration: 0.8, order: 0, accel: 0.2, decel: 0.3, sound: Some(snd.clone()), ..Default::default() },
        Anim { kind: "emphasis".into(), effect: "spin".into(), trigger: "after".into(), amount: 180.0, repeat: 3.0, reverse: true, duration: 1.0, order: 1, ..Default::default() },
        Anim { kind: "emphasis".into(), effect: "fontColor".into(), trigger: "with".into(), color: "#00aa00".into(), duration: 1.0, order: 2, ..Default::default() },
        Anim { kind: "exit".into(), effect: "wipe".into(), dir: "u".into(), duration: 0.5, order: 3, ..Default::default() },
    ];
    let mut b = shape(&theme, "e2", &["Word by word"]);
    b.x = 500.0;
    b.fill = Some(Fill::Pattern { pattern: "wdUpDiag".into(), color: "#ff0000".into(), back: "#ffffff".into() });
    b.anim = vec![
        Anim { effect: "wheel".into(), option: "4".into(), by: "word".into(), part_delay: 20.0, after: "dim".into(), after_color: "#808080".into(), duration: 1.0, order: 4, ..Default::default() },
        Anim { kind: "path".into(), effect: "path".into(), option: "circle".into(), path: "M0 0 C0 -80 160 -80 160 0".into(), duration: 2.0, on_click: "e1".into(), order: 5, ..Default::default() },
    ];
    b.hover = Some("#next".into());
    b.link = Some("#show=Short".into());
    b.link_tip = "A short show".into();
    let mut hidden = shape(&theme, "e3", &["Not seen"]);
    hidden.invisible = true;
    hidden.y = 300.0;
    s1.elements = vec![e, b, hidden];
    s1.transition = Some(Transition { kind: "clock".into(), option: "counter".into(), duration: 1.3, advance_on_click: true, sound: Some(snd), ..Default::default() });
    s1.comments = vec![Comment { id: "c1".into(), author: "A".into(), text: "Why?".into(), date: "2026-12-18T10:20:30Z".into(), resolved: true, replies: vec![Comment { id: "c2".into(), author: "B".into(), text: "Because.".into(), date: "2026-12-18T11:20:30Z".into(), ..Default::default() }], ..Default::default() }];

    let mut s2 = Slide { id: "b".into(), layout: "l10".into(), name: "Two".into(), ..Default::default() };
    let mut chart = El::new("chart", 100.0, 100.0, 400.0, 250.0);
    chart.id = "e4".into();
    chart.chart = Some(Chart { title: "Sales".into(), categories: vec!["Q1".into(), "Q2".into()], series: vec![Series { name: "A".into(), values: vec![1.0, 2.0], ..Default::default() }], x_title: "Quarter".into(), y_title: "Money".into(), no_grid: true, y_min: Some(0.0), y_max: Some(10.0), ..Default::default() });
    chart.anim = vec![Anim { effect: "wipe".into(), dir: "d".into(), build: "category".into(), duration: 0.5, ..Default::default() }];
    let mut file = El::new("object", 600.0, 100.0, 120.0, 90.0);
    file.id = "e5".into();
    file.src = Some("data:text/plain;base64,aGVsbG8=".into());
    file.file = "note.txt".into();
    file.media = Some(MediaInfo { kind: "object".into(), poster: Some(PNG.into()), ..Default::default() });
    let mut art = El::new("wordart", 100.0, 380.0, 400.0, 120.0);
    art.id = "e6".into();
    art.art = Some(serde_json::json!({ "text": "Bent", "font": "Arial", "size": 48.0, "bold": true, "italic": false, "align": "center", "fill": { "type": "solid", "color": "#c00000" }, "warp": "wave1", "bend": 1.0 }));
    s2.elements = vec![chart, file, art];
    s2.transition = Some(Transition { kind: "honeycomb".into(), duration: 4.4, advance_on_click: true, ..Default::default() });
    s2.notes = "Say this".into();
    p.slides = vec![s1, s2, Slide { id: "c".into(), ..Default::default() }];
    p.sections = vec![Section { name: "Start".into(), start: 0 }, Section { name: "End".into(), start: 2 }];
    p.custom_shows = vec![CustomShow { name: "Short".into(), slides: vec!["c".into(), "a".into()] }];
    p.show = Some(ShowSettings { looping: true, kind: "kiosk".into(), custom: "Short".into(), no_narration: true, pen_color: "#ff0000".into(), ..Default::default() });
    p.handout_master = Some(PageMaster { header: "Top".into(), footer: "Bottom".into(), per: 3, ..Default::default() });
    p.notes_master = Some(PageMaster { header: "Notes".into(), number: false, ..Default::default() });
    p.meta = Meta { title: "Deck".into(), comments: "About it".into(), category: "Test".into(), status: "Draft".into(), company: "Us".into(), manager: "Them".into(), custom: vec![Property { name: "Client".into(), value: "Someone".into(), ..Default::default() }], ..Default::default() };
    p.finished = true;
    p.assign_ids();
    p
}

/// The differences, each with the path to it.
fn differences(a: &serde_json::Value, b: &serde_json::Value, path: &str, out: &mut Vec<String>) {
    use serde_json::Value::{Array, Null, Object};
    match (a, b) {
        (Object(x), Object(y)) => {
            for k in x.keys().chain(y.keys().filter(|k| !x.contains_key(*k))) {
                differences(x.get(k).unwrap_or(&Null), y.get(k).unwrap_or(&Null), &format!("{path}.{k}"), out);
            }
        }
        (Array(x), Array(y)) if x.len() == y.len() => x.iter().zip(y).enumerate().for_each(|(i, (a, b))| differences(a, b, &format!("{path}[{i}]"), out)),
        _ if a == b => {}
        _ => {
            let short = |v: &serde_json::Value| v.to_string().chars().take(90).collect::<String>();
            out.push(format!("{path}: {} -> {}", short(a), short(b)));
        }
    }
}

fn changed(a: &Pres, b: &Pres) -> Vec<String> {
    let mut out = Vec::new();
    differences(&serde_json::to_value(a).unwrap(), &serde_json::to_value(b).unwrap(), "", &mut out);
    out
}

#[test]
fn kept_formats_bring_everything_back() {
    let p = deck();
    for format in ["odp", "otp", "fodp", "ppt", "pps", "pot"] {
        let bytes = slidecore::export(&p, format).unwrap();
        let back = slidecore::import(&format!("d.{format}"), &bytes).unwrap();
        assert_eq!(changed(&p, &back), Vec::<String>::new(), "{format}");
    }
}

#[test]
fn legacy_presentations_say_shows_effects_and_links_themselves() {
    let mut p = deck();
    let g = Fill::Gradient { stops: vec![Stop { color: "#112233".into(), pos: 0.0, ..Default::default() }, Stop { color: "#ddeeff".into(), pos: 1.0, ..Default::default() }], angle: 45.0, radial: false };
    p.slides[0].background = Some(g.clone());
    p.slides[0].elements[0].link = Some("https://example.org/a".into());
    p.slides[0].elements[0].text.as_mut().unwrap().paragraphs[1].runs[0].link = Some("#slide=c".into());
    p.slides[0].transition.as_mut().unwrap().kind = "wedge".into();
    let bytes = slidecore::export(&p, "ppt").unwrap();
    let back = slidecore::import_native("d.ppt", &bytes).unwrap();
    let s = &back.slides[0];
    assert_eq!(s.background, Some(g));
    assert_eq!(s.transition.as_ref().unwrap().kind, "wedge");
    let (a, b) = (&s.elements[0], &s.elements[1]);
    assert_eq!((a.anim[0].effect.as_str(), a.anim[0].dir.as_str(), a.anim[0].by_paragraph), ("fly", "l", true));
    assert_eq!((b.anim[0].effect.as_str(), b.anim[0].option.as_str(), b.anim[0].by.as_str(), b.anim[0].after_color.as_str()), ("wheel", "4", "word", "#808080"));
    assert_eq!(a.link.as_deref(), Some("https://example.org/a"));
    assert_eq!(b.hover.as_deref(), Some("#next"));
    let to = a.text.as_ref().unwrap().paragraphs[1].runs[0].link.clone().unwrap();
    assert_eq!(to, format!("#slide={}", back.slides[2].id));
    assert_eq!(back.custom_shows[0].slides, [back.slides[2].id.clone(), back.slides[0].id.clone()]);
    let show = back.show.unwrap();
    assert!(show.looping && show.kind == "kiosk" && show.custom == "Short" && show.no_narration);
    // The second slide follows a layout on another master: its drawing is on the slide.
    assert!(back.slides[1].elements.iter().any(|e| e.fill == Some(Fill::solid("#cc0000"))));
}

#[test]
fn a_slide_changed_by_another_program_is_read_from_the_format() {
    let p = deck();
    let bytes = slidecore::export(&p, "fodp").unwrap();
    let text = String::from_utf8(bytes).unwrap().replacen(">Second<", ">Edited elsewhere<", 1);
    let back = slidecore::import("d.fodp", text.as_bytes()).unwrap();
    assert!(back.slides[0].elements.iter().any(|e| e.plain_text().contains("Edited elsewhere")));
    // The others are whole, and so is what the format cannot say.
    assert_eq!(back.slides[1].transition, p.slides[1].transition);
    assert_eq!(back.slides[1].layout, "l10");
    assert_eq!(back.layouts.len(), p.layouts.len());
    assert_eq!(back.custom_shows[0].slides.len(), 2);
}

#[test]
fn odp_itself_says_the_effects() {
    let p = deck();
    let n = slidecore::import_native("d.odp", &slidecore::export(&p, "odp").unwrap()).unwrap();
    let s = &n.slides[0];
    let el = |name: &str| s.elements.iter().find(|e| e.name == name).unwrap();
    let a = &el("e1").anim;
    assert_eq!(a.iter().map(|a| (a.kind.as_str(), a.effect.as_str())).collect::<Vec<_>>(), [("entrance", "fly"), ("emphasis", "spin"), ("emphasis", "fontColor"), ("exit", "wipe")]);
    assert!(a[0].by_paragraph && a[0].dir == "l" && a[0].accel == 0.2 && a[0].duration == 0.8);
    assert!(a[1].trigger == "after" && a[1].amount == 180.0 && a[1].repeat == 3.0 && a[1].reverse);
    assert_eq!(a[2].color, "#00aa00");
    let b = &el("e2").anim;
    assert!(b[0].option == "4" && b[0].by == "word" && b[0].after == "dim" && (b[0].part_delay - 20.0).abs() < 0.1);
    assert_eq!(b[1].on_click, el("e1").id);
    assert!(b[1].path.starts_with("M 0 0") || b[1].path.starts_with("M0 0"), "{}", b[1].path);
    let t = s.transition.as_ref().unwrap();
    assert_eq!((t.kind.as_str(), t.option.as_str(), t.duration), ("clock", "counter", 1.3));
    assert_eq!(t.sound.as_ref().unwrap().name, "Chime");
    assert!(el("e3").invisible);
    let body = el("e1").text.as_ref().unwrap();
    assert_eq!(body.columns, 2);
    let first = &body.paragraphs[0];
    assert_eq!((first.line_exact, first.tabs.len(), first.tabs[1].align.as_str()), (30.0, 2, "right"));
    assert_eq!((first.runs[0].underline_kind.as_str(), first.runs[0].small_caps), ("wavy", true));
    assert!(body.paragraphs[1].runs[0].double_strike);
    assert_eq!(body.paragraphs[2].bullet.as_ref().unwrap().kind, "picture");
    assert_eq!(n.custom_shows[0].slides, [n.slides[2].id.clone(), n.slides[0].id.clone()]);
    assert_eq!(n.slides[0].comments[0].replies.len(), 1);
    assert!(n.slides[0].comments[0].resolved);
    let find = |k: &str| n.slides[1].elements.iter().find(|e| e.kind == k).unwrap();
    let c = find("chart").chart.as_ref().unwrap();
    assert_eq!((c.x_title.as_str(), c.y_title.as_str(), c.no_grid, c.y_max), ("Quarter", "Money", true, Some(10.0)));
    assert_eq!(find("object").file, "note.txt");
    assert_eq!(find("wordart").art.as_ref().unwrap()["warp"], "wave1");
    assert_eq!((n.meta.category.as_str(), n.meta.comments.as_str(), n.meta.custom.len()), ("Test", "About it", 1));
}

#[test]
fn pptx_brings_everything_back() {
    let p = deck();
    let back = slidecore::import("d.pptx", &slidecore::export(&p, "pptx").unwrap()).unwrap();
    // Ids, names given to objects that had none, rounding and what the format always writes.
    let fine = |d: &String| {
        [".id: ", ".name: null", ".onClick", ".path: ", ".customShows", ".initials: null", ".date: ", ".bullet.font: null -> \"Arial\"", ".lineSpacing: ", ".master: null", ".masters[0].elements", "octet-stream", ".color: null", ".layouts[9].elements[5].text: null"].iter().any(|v| d.contains(v))
    };
    assert_eq!(changed(&p, &back).into_iter().filter(|d| !fine(d)).collect::<Vec<_>>(), Vec::<String>::new());
    let s = &back.slides;
    assert_eq!(back.custom_shows[0].slides, [s[2].id.clone(), s[0].id.clone()]);
    assert_eq!(s[0].elements[1].anim[1].on_click, s[0].elements[0].id);
}
