//! Effects on some paragraphs of a text, and builds whose paragraphs do not all come alike, stay as they are.
use slidecore::model::*;

fn text(levels: &[(&str, u32)]) -> TextBody {
    TextBody { paragraphs: levels.iter().map(|(t, level)| Para { level: *level, bullet: (*level > 0).then(|| Bullet::char("•")), runs: vec![Run::new(t, "Arial", 20.0, "#000000")], ..Default::default() }).collect(), ..Default::default() }
}

fn anim(order: u32, effect: &str, trigger: &str, paras: Option<[u32; 2]>) -> Anim {
    Anim { effect: effect.into(), trigger: trigger.into(), order, paras, ..Default::default() }
}

fn deck(anims: Vec<Anim>) -> Pres {
    let mut el = El::new("text", 60.0, 60.0, 400.0, 240.0);
    el.id = "body".into();
    el.text = Some(text(&[("First", 0), ("Below it", 1), ("", 0), ("Second", 0), ("Third", 0)]));
    el.anim = anims;
    let mut p = Pres::default();
    p.slides.push(Slide { layout: "blank".into(), elements: vec![el], ..Default::default() });
    p.assign_ids();
    p
}

fn back(p: &Pres, format: &str) -> Vec<Anim> {
    let file = slidecore::export(p, format).unwrap();
    slidecore::import_native(&format!("x.{format}"), &file).unwrap().slides[0].elements[0].anim.clone()
}

#[test]
fn mixed_paragraph_effects_stay_as_they_are() {
    let p = deck(vec![
        anim(0, "fade", "click", Some([0, 1])),
        anim(1, "wipe", "click", Some([3, 3])),
        anim(2, "fade", "after", Some([4, 4])),
        Anim { kind: "emphasis".into(), effect: "pulse".into(), ..anim(3, "", "click", Some([0, 0])) },
    ]);
    let got = back(&p, "pptx");
    let see = |a: &[Anim]| a.iter().map(|a| (a.kind.clone(), a.effect.clone(), a.trigger.clone(), a.paras, a.by_paragraph, a.order)).collect::<Vec<_>>();
    assert_eq!(see(&got), see(&p.slides[0].elements[0].anim));
    // The open format names single paragraphs: a range comes back as its paragraphs, together.
    let got = back(&p, "odp");
    let want = [("fade", "click", Some([0, 0])), ("fade", "with", Some([1, 1])), ("wipe", "click", Some([3, 3])), ("fade", "after", Some([4, 4])), ("pulse", "click", Some([0, 0]))];
    assert_eq!(got.iter().map(|a| (a.effect.as_str(), a.trigger.as_str(), a.paras)).collect::<Vec<_>>(), want);
}

#[test]
fn builds_by_paragraphs_keep_their_level() {
    for (level, trigger) in [(0, "click"), (1, "click"), (0, "with"), (0, "after"), (1, "after")] {
        let p = deck(vec![Anim { by_paragraph: true, by_level: level, ..anim(0, "fade", trigger, None) }]);
        for format in ["pptx", "odp"] {
            let got = back(&p, format);
            assert_eq!(got.len(), 1, "{format} {level} {trigger}: {got:?}");
            assert_eq!((got[0].by_paragraph, got[0].by_level, got[0].trigger.as_str(), got[0].paras), (true, level, trigger, None), "{format}");
        }
        let got = back(&p, "ppt");
        assert_eq!((got[0].by_paragraph, got[0].by_level), (true, level), "ppt");
    }
}

#[test]
fn a_range_whose_paragraphs_are_gone_is_not_written() {
    let p = deck(vec![anim(0, "fade", "click", Some([7, 9]))]);
    assert!(back(&p, "pptx").is_empty());
}
