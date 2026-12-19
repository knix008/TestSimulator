//! The layouts and masters of a presentation: the nine built-in layouts, or the presentation's own
//! (`Pres::layouts`, `Pres::masters`) once a file brought some or the master view changed them.

use crate::layouts::{self, LAYOUTS};
use crate::model::*;

/// The built-in layouts' names (the English ones are what presentation files call them).
pub const NAMES: [(&str, &str, &str); 9] = [
    ("title", "Title Slide", "제목 슬라이드"),
    ("titleContent", "Title and Content", "제목 및 내용"),
    ("section", "Section Header", "구역 머리글"),
    ("twoContent", "Two Content", "콘텐츠 2개"),
    ("comparison", "Comparison", "비교"),
    ("titleOnly", "Title Only", "제목만"),
    ("blank", "Blank", "빈 화면"),
    ("contentCaption", "Content with Caption", "캡션 있는 콘텐츠"),
    ("pictureCaption", "Picture with Caption", "캡션 있는 그림"),
];

pub fn name_of(base: &str, lang: &str) -> &'static str {
    NAMES.iter().find(|n| n.0 == base).map_or("Layout", |n| if lang.starts_with("ko") { n.2 } else { n.1 })
}

/// The date, footer and number placeholders at their usual places.
pub fn footers(width: f64, height: f64, theme: &Theme) -> Vec<El> {
    [("date", "Date Placeholder", 0.06875, 0.225, "left"), ("footer", "Footer Placeholder", 0.33125, 0.3375, "center"), ("slideNumber", "Slide Number Placeholder", 0.70625, 0.225, "right")]
        .into_iter()
        .map(|(kind, name, x, w, align)| {
            let r = crate::util::round2;
            let mut el = El::new("text", r(x * width), r(0.9268 * height), r(w * width), r(0.0532 * height));
            el.placeholder = Some(kind.into());
            el.name = name.into();
            el.shape = Some("rect".into());
            let mut p = layouts::plain_para(theme, if kind == "slideNumber" { "‹#›" } else { "" }, 12.0, false, align);
            let scheme = "tx1 tint 75000";
            p.runs[0].color = crate::themes::resolve(theme, scheme).map_or_else(|| crate::themes::text_color(theme), |c| c.0);
            p.runs[0].color_scheme = Some(scheme.into());
            if kind == "slideNumber" {
                p.runs[0].field = Some("slidenum".into());
            }
            el.text = Some(TextBody { v_align: "middle".into(), paragraphs: vec![p], ..Default::default() });
            el
        })
        .collect()
}

/// The nine built-in layouts for a size and a theme, as definitions that can be changed.
pub fn built_in(width: f64, height: f64, theme: &Theme, lang: &str) -> Vec<LayoutDef> {
    LAYOUTS
        .iter()
        .map(|l| {
            let mut elements = layouts::placeholders(l, width, height, theme, lang, true);
            elements.extend(footers(width, height, theme));
            LayoutDef { id: l.to_string(), name: name_of(l, lang).into(), base: l.to_string(), elements, ..Default::default() }
        })
        .collect()
}

/// The first master's own placeholders: where the master view starts.
pub fn built_in_master(width: f64, height: f64, theme: &Theme, lang: &str) -> Vec<El> {
    let mut out = layouts::placeholders("titleContent", width, height, theme, lang, true);
    let ko = lang.starts_with("ko");
    let levels = if ko { ["텍스트 스타일 편집", "둘째 수준", "셋째 수준", "넷째 수준", "다섯째 수준"] } else { ["Click to edit the text styles", "Second level", "Third level", "Fourth level", "Fifth level"] };
    if let Some(t) = out.get_mut(1).and_then(|e| e.text.as_mut()) {
        t.paragraphs = levels.iter().enumerate().map(|(i, v)| layouts::body_para(theme, v, i as u32)).collect();
    }
    if let Some(r) = out.first_mut().and_then(|e| e.text.as_mut()).and_then(|t| t.paragraphs.first_mut()).and_then(|p| p.runs.first_mut()) {
        r.text = if ko { "제목 스타일 편집" } else { "Click to edit the title style" }.into();
    }
    out.extend(footers(width, height, theme));
    out
}

pub fn layouts_of(pres: &Pres, lang: &str) -> Vec<LayoutDef> {
    if pres.layouts.is_empty() {
        built_in(pres.width, pres.height, &pres.theme, lang)
    } else {
        pres.layouts.clone()
    }
}

pub fn find<'a>(pres: &'a Pres, id: &str) -> Option<&'a LayoutDef> {
    pres.layouts.iter().find(|l| l.id == id)
}

/// The built-in layout a layout is like.
pub fn base_of<'a>(pres: &'a Pres, id: &'a str) -> &'a str {
    let base = find(pres, id).map_or(id, |l| l.base.as_str());
    if LAYOUTS.contains(&base) {
        base
    } else {
        "titleContent"
    }
}

/// A further master by id.
pub fn master<'a>(pres: &'a Pres, id: &str) -> Option<&'a Master> {
    pres.masters.iter().find(|m| !id.is_empty() && m.id == id)
}

/// The theme a layout's slides have.
pub fn theme_of<'a>(pres: &'a Pres, layout: Option<&LayoutDef>) -> &'a Theme {
    layout.and_then(|l| master(pres, &l.master)).and_then(|m| m.theme.as_ref()).unwrap_or(&pres.theme)
}

fn is_footer(e: &El) -> bool {
    matches!(e.placeholder.as_deref(), Some("date" | "footer" | "slideNumber"))
}

/// A new slide from one of the presentation's layouts (empty placeholders).
pub fn slide_of(pres: &Pres, id: &str, lang: &str) -> Slide {
    let Some(def) = find(pres, id) else {
        return layouts::slide_from_layout(id, pres.width, pres.height, &pres.theme, lang);
    };
    let elements = def
        .elements
        .iter()
        .filter(|e| e.placeholder.is_some() && !is_footer(e))
        .map(|e| {
            let mut e = e.clone();
            e.id.clear();
            if let Some(t) = &mut e.text {
                t.paragraphs.truncate(1);
                for p in &mut t.paragraphs {
                    p.runs.truncate(1);
                    for r in &mut p.runs {
                        r.text.clear();
                    }
                }
            }
            e
        })
        .collect();
    Slide { layout: def.id.clone(), elements, ..Default::default() }
}

/// The drawing of a master or layout as a slide shows it: no placeholders, not selectable.
pub fn drawing(els: &[El]) -> impl Iterator<Item = El> + '_ {
    els.iter().filter(|e| e.placeholder.is_none()).map(|e| {
        let mut e = e.clone();
        e.walk_mut(&mut |e| {
            e.master = true;
            e.locked = true;
            e.anim.clear();
            e.id.clear();
        });
        e
    })
}

/// The same presentation for formats with one master and the built-in layouts only: what the
/// presentation's own layouts and further masters draw goes onto the slides.
pub fn flatten(pres: &Pres) -> Pres {
    let mut out = pres.clone();
    if let Some(m) = &mut out.master {
        m.elements.retain(|e| e.placeholder.is_none());
        if m.elements.is_empty() {
            out.master = None;
        }
    }
    for slide in &mut out.slides {
        let Some(def) = find(pres, &slide.layout) else { continue };
        let other = master(pres, &def.master);
        let mut under: Vec<El> = Vec::new();
        if !slide.hide_master {
            if !def.hide_master {
                under.extend(other.iter().flat_map(|m| drawing(&m.elements)));
            }
            under.extend(drawing(&def.elements));
        }
        slide.hide_master |= def.hide_master || other.is_some();
        under.append(&mut slide.elements);
        slide.elements = under;
        if slide.background.is_none() {
            slide.background = def.background.clone().or_else(|| other.and_then(|m| m.theme.as_ref()).map(|t| t.background.clone()));
        }
        slide.layout = if LAYOUTS.contains(&def.base.as_str()) { def.base.clone() } else { "titleContent".into() };
    }
    out.layouts.clear();
    out.masters.clear();
    out.assign_ids();
    out
}

/// Whether layouts read from a file are just the built-in ones.
pub fn is_built_in(defs: &[LayoutDef], width: f64, height: f64, theme: &Theme) -> bool {
    let near = |a: f64, b: f64| (a - b).abs() < 0.6;
    let own = built_in(width, height, theme, "en");
    defs.len() == own.len()
        && defs.iter().zip(&own).all(|(d, o)| {
            d.name == o.name
                && d.base == o.base
                && d.master.is_empty()
                && d.background.is_none()
                && !d.hide_master
                && d.elements.len() == o.elements.len()
                && d.elements.iter().zip(&o.elements).all(|(a, b)| {
                    let size = |e: &El| e.text.as_ref().and_then(|t| t.paragraphs.first()).and_then(|p| p.runs.first()).map(|r| (r.size, r.bold));
                    a.placeholder == b.placeholder && near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h) && size(a) == size(b)
                })
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flattened_layouts_draw_on_their_slides() {
        let mut p = layouts::new_pres("en", None, "16:9");
        p.layouts = built_in(p.width, p.height, &p.theme, "en");
        let mut own = p.layouts[1].clone();
        own.id = "own".into();
        own.name = "Mine".into();
        own.background = Some(Fill::solid("#112233"));
        own.elements.push(El::new("shape", 0.0, 0.0, 960.0, 20.0));
        p.layouts.push(own);
        let s = slide_of(&p, "own", "en");
        assert_eq!(s.elements.len(), 2);
        assert!(s.elements.iter().all(|e| e.plain_text().is_empty()));
        p.slides.push(s);
        let f = flatten(&p);
        let last = f.slides.last().unwrap();
        assert_eq!(last.layout, "titleContent");
        assert_eq!(last.elements.len(), 3);
        assert!(last.elements[0].master);
        assert_eq!(last.background.as_ref().unwrap().main_color(), Some("#112233"));
        assert!(is_built_in(&built_in(960.0, 540.0, &p.theme, "en"), 960.0, 540.0, &p.theme));
        assert!(!is_built_in(&p.layouts, 960.0, 540.0, &p.theme));
    }
}
