//! Tags of a presentation, its slides and shapes: macros and add-ins keep their own values there.

use slidecore::model::{El, MediaInfo, Pres, Slide, TextBody};

fn tag(n: &str, v: &str) -> [String; 2] {
    [n.into(), v.into()]
}

fn sample() -> Pres {
    let mut p = Pres { tags: vec![tag("PROJECT", "A & B <가>")], ..Default::default() };
    let mut s = Slide { tags: vec![tag("KIND", "intro"), tag("LINES", "one\ntwo")], ..Default::default() };
    let mut shape = El::new("shape", 10.0, 10.0, 100.0, 50.0);
    shape.shape = Some("rect".into());
    shape.tags = vec![tag("ID", "7")];
    let mut group = El::new("group", 200.0, 10.0, 100.0, 50.0);
    let mut child = El::new("text", 200.0, 10.0, 100.0, 50.0);
    child.text = Some(TextBody::default());
    child.tags = vec![tag("IN", "group")];
    group.children = vec![child];
    group.tags = vec![tag("ID", "8")];
    let mut clip = El::new("media", 10.0, 200.0, 100.0, 50.0);
    clip.src = Some("data:audio/mpeg;base64,SUQzBAAAAAAAAA==".into());
    clip.media = Some(MediaInfo { kind: "audio".into(), mime: "audio/mpeg".into(), ..Default::default() });
    clip.tags = vec![tag("ID", "9")];
    s.elements = vec![shape, group, clip];
    p.slides = vec![s, Slide::default()];
    p.assign_ids();
    p
}

#[test]
fn tags_survive_every_format() {
    for format in ["pptx", "odp", "ppt"] {
        let p = sample();
        let bytes = slidecore::export(&p, format).unwrap_or_else(|e| panic!("{format}: {e}"));
        let back = slidecore::import(&format!("a.{format}"), &bytes).unwrap_or_else(|e| panic!("{format}: {e}"));
        assert_eq!(back.tags, p.tags, "{format}");
        assert_eq!(back.slides[0].tags, p.slides[0].tags, "{format}");
        assert!(back.slides[1].tags.is_empty());
        let els = &back.slides[0].elements;
        assert_eq!(els[0].tags, [tag("ID", "7")], "{format}");
        assert_eq!((&els[1].tags, &els[1].children[0].tags), (&vec![tag("ID", "8")], &vec![tag("IN", "group")]), "{format}");
        assert_eq!(els[2].tags, [tag("ID", "9")], "{format}");
    }
}
