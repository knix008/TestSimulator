mod common;

use common::{check_odp, check_pptx, summary};
use slidecore::model::*;
use slidecore::{export, import, templates, themes};

#[test]
fn templates_list_has_sixteen_or_more_in_both_languages() {
    for lang in ["ko", "en"] {
        let list = templates::list(lang);
        assert!(list.len() >= 16);
        for t in &list {
            assert!(!t.name.is_empty() && !t.category.is_empty());
            assert!(themes::by_id(&t.theme, lang).is_some(), "{}", t.theme);
            assert!((4..=8).contains(&t.slides));
        }
    }
    let ko = templates::list("ko");
    let en = templates::list("en");
    assert_ne!(ko[0].name, en[0].name);
}

#[test]
fn every_template_exports_and_reimports_as_pptx() {
    for lang in ["ko", "en"] {
        for t in templates::list(lang) {
            let p = templates::build(&t.id, lang).unwrap();
            let bytes = export(&p, "pptx").unwrap();
            check_pptx(bytes.clone());
            let back = import("t.pptx", &bytes).unwrap();
            assert_eq!(summary(&p), summary(&back), "{} ({lang})", t.id);
            assert_eq!(slidecore::layouts::outline(&p), slidecore::layouts::outline(&back), "{}", t.id);
            for v in ["potx", "ppsx"] {
                assert_eq!(import(&format!("t.{v}"), &export(&p, v).unwrap()).unwrap().slides.len(), p.slides.len());
            }
        }
    }
}

#[test]
fn every_template_exports_and_reimports_as_odp() {
    for lang in ["ko", "en"] {
        for t in templates::list(lang) {
            let p = templates::build(&t.id, lang).unwrap();
            let bytes = export(&p, "odp").unwrap();
            check_odp(bytes.clone());
            let back = import("t.odp", &bytes).unwrap();
            assert_eq!(summary(&p), summary(&back), "{} ({lang})", t.id);
            assert_eq!(back.theme.id, p.theme.id);
            assert_eq!(back.sections, p.sections);
        }
    }
}

#[test]
fn templates_keep_shapes_tables_and_charts_through_pptx() {
    let p = templates::build("quarterlyReport", "en").unwrap();
    let back = import("q.pptx", &export(&p, "pptx").unwrap()).unwrap();
    let charts = |p: &Pres| p.slides.iter().flat_map(|s| s.elements.iter()).filter_map(|e| e.chart.clone()).collect::<Vec<_>>();
    let (a, b) = (charts(&p), charts(&back));
    assert_eq!(a.len(), 2);
    for (x, y) in a.iter().zip(&b) {
        assert_eq!((&x.kind, &x.categories, x.series.len()), (&y.kind, &y.categories, y.series.len()));
        assert_eq!(x.series[0].values, y.series[0].values);
    }
    let table = |p: &Pres| p.slides.iter().flat_map(|s| s.elements.iter()).find_map(|e| e.table.clone()).unwrap();
    let (ta, tb) = (table(&p), table(&back));
    assert_eq!(ta.rows.len(), tb.rows.len());
    assert_eq!(ta.style, tb.style);
    assert_eq!(ta.rows[1].iter().map(|c| c.plain()).collect::<Vec<_>>(), tb.rows[1].iter().map(|c| c.plain()).collect::<Vec<_>>());
    // Scheme colours survive.
    let fills = |p: &Pres| p.slides.iter().flat_map(|s| s.elements.iter()).filter_map(|e| match &e.fill {
        Some(Fill::Solid { scheme: Some(s), .. }) => Some(s.clone()),
        _ => None,
    }).collect::<Vec<_>>();
    assert_eq!(fills(&p), fills(&back));
}

#[test]
fn applying_a_theme_recolours_and_refonts_a_template() {
    let mut p = templates::build("businessPlan", "en").unwrap();
    let dark = themes::by_id("midnight", "en").unwrap();
    themes::apply(&mut p, dark.clone());
    assert_eq!(p.theme.id, "midnight");
    let mut checked = 0;
    for s in &p.slides {
        for e in &s.elements {
            if let Some(Fill::Solid { color, scheme: Some(sc), .. }) = &e.fill {
                assert_eq!(*color, themes::resolve(&dark, sc).unwrap().0, "{sc}");
                checked += 1;
            }
            for para in e.text.iter().flat_map(|t| t.paragraphs.iter()) {
                for r in &para.runs {
                    if let Some(sc) = &r.color_scheme {
                        assert_eq!(r.color, themes::resolve(&dark, sc).unwrap().0);
                    }
                }
            }
        }
    }
    assert!(checked > 10);
    // tx1 text is light on the dark theme.
    let title = p.slides[0].elements.iter().find(|e| e.placeholder.as_deref() == Some("title")).unwrap();
    let run = &title.text.as_ref().unwrap().paragraphs[0].runs[0];
    assert_eq!(run.color, dark.colors.lt1);
    // And it survives a round trip.
    let back = import("d.pptx", &export(&p, "pptx").unwrap()).unwrap();
    assert_eq!(back.theme.colors, dark.colors);
    assert!(back.theme.dark);
}
