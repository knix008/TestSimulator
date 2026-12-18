//! The nine slide layouts, their placeholders and text styles; new presentations; outlines.

use crate::model::*;
use crate::themes;

pub const LAYOUTS: [&str; 9] = ["title", "titleContent", "section", "twoContent", "comparison", "titleOnly", "blank", "contentCaption", "pictureCaption"];

/// Slide sizes by name (points).
pub fn size_of(name: &str) -> (f64, f64) {
    match name {
        "4:3" => (720.0, 540.0),
        "16:10" => (864.0, 540.0),
        "a4" | "A4" => (780.0, 540.0),
        _ => (960.0, 540.0),
    }
}

fn ko(lang: &str) -> bool {
    lang.starts_with("ko")
}

pub fn prompt(kind: &str, lang: &str) -> &'static str {
    match (kind, ko(lang)) {
        ("title", true) => "제목을 입력하세요",
        ("title", false) => "Click to add title",
        ("subtitle", true) => "부제목을 입력하세요",
        ("subtitle", false) => "Click to add subtitle",
        ("picture", true) => "그림을 추가하세요",
        ("picture", false) => "Click to add picture",
        (_, true) => "텍스트를 입력하세요",
        (_, false) => "Click to add text",
    }
}

/// Body text sizes by outline level.
pub fn body_size(level: u32) -> f64 {
    match level {
        0 => 28.0,
        1 => 24.0,
        2 => 20.0,
        _ => 18.0,
    }
}

/// A run in a theme's text style (`major`: headings).
pub fn theme_run(theme: &Theme, text: &str, major: bool, size: f64) -> Run {
    let (font, ea) = if major { (&theme.fonts.major_latin, &theme.fonts.major) } else { (&theme.fonts.minor_latin, &theme.fonts.minor) };
    Run {
        text: text.into(),
        font: font.clone(),
        font_ea: if ea != font { ea.clone() } else { String::new() },
        size,
        color: themes::text_color(theme),
        color_scheme: Some("tx1".into()),
        ..Default::default()
    }
}

/// A bulleted body paragraph at a level.
pub fn body_para(theme: &Theme, text: &str, level: u32) -> Para {
    let size = body_size(level);
    let mut bullet = Bullet::char(if level.is_multiple_of(2) { "•" } else { "–" });
    bullet.color = None;
    Para {
        level,
        bullet: Some(bullet),
        line_spacing: 0.9,
        space_before: if level == 0 { 10.0 } else { 5.0 },
        indent: -18.0,
        margin_left: 18.0 + 36.0 * f64::from(level),
        runs: vec![theme_run(theme, text, false, size)],
        ..Default::default()
    }
}

/// A plain (no bullet) paragraph.
pub fn plain_para(theme: &Theme, text: &str, size: f64, major: bool, align: &str) -> Para {
    Para { align: align.into(), line_spacing: if major { 0.9 } else { 1.0 }, runs: vec![theme_run(theme, text, major, size)], ..Default::default() }
}

struct Ph {
    kind: &'static str,
    // Fractions of the slide.
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    size: f64,
    major: bool,
    align: &'static str,
    v_align: &'static str,
    bullets: bool,
    bold: bool,
    muted: bool,
}

const fn ph(kind: &'static str, x: f64, y: f64, w: f64, h: f64, size: f64) -> Ph {
    Ph { kind, x, y, w, h, size, major: false, align: "left", v_align: "top", bullets: true, bold: false, muted: false }
}

const TITLE: Ph = Ph { major: true, v_align: "middle", bullets: false, ..ph("title", 0.06875, 0.0532, 0.8625, 0.1933, 44.0) };
const BODY: Ph = ph("body", 0.06875, 0.2662, 0.8625, 0.6345, 28.0);

fn spec(layout: &str) -> Vec<Ph> {
    match layout {
        "title" => vec![
            Ph { kind: "title", align: "center", v_align: "bottom", major: true, bullets: false, ..ph("title", 0.125, 0.1637, 0.75, 0.348, 54.0) },
            Ph { align: "center", bullets: false, muted: true, ..ph("subtitle", 0.125, 0.525, 0.75, 0.2414, 24.0) },
        ],
        "titleContent" => vec![TITLE, BODY],
        "section" => vec![
            Ph { v_align: "bottom", ..ph("title", 0.0682, 0.2493, 0.8625, 0.416, 54.0) }.major_title(),
            Ph { bullets: false, muted: true, ..ph("body", 0.0682, 0.6692, 0.8625, 0.2188, 24.0) },
        ],
        "twoContent" => vec![TITLE, ph("body", 0.06875, 0.2662, 0.425, 0.6345, 28.0), ph("body", 0.50625, 0.2662, 0.425, 0.6345, 28.0)],
        "comparison" => vec![
            TITLE,
            Ph { v_align: "bottom", bullets: false, bold: true, ..ph("body", 0.0689, 0.2451, 0.4231, 0.1201, 24.0) },
            ph("body", 0.0689, 0.3653, 0.4231, 0.5373, 24.0),
            Ph { v_align: "bottom", bullets: false, bold: true, ..ph("body", 0.50625, 0.2451, 0.4251, 0.1201, 24.0) },
            ph("body", 0.50625, 0.3653, 0.4251, 0.5373, 24.0),
        ],
        "titleOnly" => vec![TITLE],
        "blank" => vec![],
        "contentCaption" => vec![
            Ph { v_align: "bottom", ..ph("title", 0.0689, 0.0667, 0.3225, 0.2333, 32.0) }.major_title(),
            ph("body", 0.4251, 0.144, 0.5062, 0.7107, 28.0),
            Ph { bullets: false, ..ph("body", 0.0689, 0.3, 0.3225, 0.5558, 16.0) },
        ],
        "pictureCaption" => vec![
            Ph { v_align: "bottom", ..ph("title", 0.0689, 0.0667, 0.3225, 0.2333, 32.0) }.major_title(),
            Ph { bullets: false, ..ph("picture", 0.4251, 0.144, 0.5062, 0.7107, 28.0) },
            Ph { bullets: false, ..ph("body", 0.0689, 0.3, 0.3225, 0.5558, 16.0) },
        ],
        _ => vec![TITLE, BODY],
    }
}

impl Ph {
    const fn major_title(self) -> Ph {
        Ph { major: true, bullets: false, ..self }
    }
}

/// The placeholders of a layout; `prompts`: fill them with the prompt text (else empty runs).
pub fn placeholders(layout: &str, width: f64, height: f64, theme: &Theme, lang: &str, prompts: bool) -> Vec<El> {
    let mut out = Vec::new();
    let mut body_n = 0;
    // 4:3 and other narrow slides use slightly smaller headings.
    let scale = (width / height / (16.0 / 9.0)).clamp(0.8, 1.0);
    for p in spec(layout) {
        let mut el = El::new("text", round(p.x * width), round(p.y * height), round(p.w * width), round(p.h * height));
        el.placeholder = Some(p.kind.to_string());
        el.shape = Some("rect".into());
        let name = match p.kind {
            "title" => "Title".to_string(),
            "subtitle" => "Subtitle".to_string(),
            "picture" => "Picture Placeholder".to_string(),
            _ => {
                body_n += 1;
                format!("Content Placeholder {body_n}")
            }
        };
        el.name = name;
        let text = if prompts { prompt(p.kind, lang) } else { "" };
        let size = if p.major { (p.size * scale).round() } else { p.size };
        let mut para = if p.bullets { body_para(theme, text, 0) } else { plain_para(theme, text, size, p.major, p.align) };
        if p.bullets {
            para.runs[0].size = size;
        }
        if p.bold {
            para.runs[0].bold = true;
        }
        if p.muted {
            // A softer text colour: 25 % toward the background.
            let scheme = if theme.dark { "tx1 lumMod 75000" } else { "tx1 lumMod 75000 lumOff 25000" };
            para.runs[0].color = themes::resolve(theme, scheme).map(|c| c.0).unwrap_or_else(|| themes::text_color(theme));
            para.runs[0].color_scheme = Some(scheme.into());
        }
        let mut body = TextBody { v_align: p.v_align.into(), autofit: "shrink".into(), ..Default::default() };
        body.paragraphs.push(para);
        el.text = Some(body);
        out.push(el);
    }
    out
}

fn round(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// A slide from a layout (empty placeholders).
pub fn slide_from_layout(layout: &str, width: f64, height: f64, theme: &Theme, lang: &str) -> Slide {
    let layout = if LAYOUTS.contains(&layout) { layout } else { "titleContent" };
    Slide { layout: layout.into(), elements: placeholders(layout, width, height, theme, lang, false), ..Default::default() }
}

/// Sets the text of a slide's n-th placeholder of a kind (lines become paragraphs; for bulleted
/// bodies a leading tab or two spaces per level indents).
pub fn set_placeholder(slide: &mut Slide, theme: &Theme, kind: &str, nth: usize, text: &str) {
    let Some(el) = slide.elements.iter_mut().filter(|e| e.placeholder.as_deref() == Some(kind)).nth(nth) else { return };
    let Some(body) = &mut el.text else { return };
    let template = body.paragraphs.first().cloned().unwrap_or_default();
    body.paragraphs = text
        .split('\n')
        .map(|line| {
            let trimmed = line.trim_start_matches(['\t', ' ']);
            let indent = line.len() - trimmed.len();
            let level = if template.bullet.is_some() { (line[..indent].matches('\t').count() + line[..indent].matches("  ").count()) as u32 } else { 0 };
            let mut p = if template.bullet.is_some() { body_para(theme, trimmed, level.min(4)) } else { template.clone() };
            if let Some(r) = p.runs.first_mut() {
                let base = template.runs.first().cloned().unwrap_or_default();
                if template.bullet.is_none() {
                    *r = Run { text: trimmed.into(), ..base };
                } else if level == 0 {
                    r.size = base.size;
                }
            }
            p
        })
        .collect();
}

pub fn new_pres(lang: &str, theme: Option<Theme>, size: &str) -> Pres {
    let theme = theme.unwrap_or_else(themes::default_theme);
    let (width, height) = size_of(size);
    let slide = slide_from_layout("title", width, height, &theme, lang);
    let mut pres = Pres { width, height, theme, slides: vec![slide], ..Default::default() };
    pres.assign_ids();
    pres
}

pub fn add_slide(pres: &mut Pres, at: usize, layout: &str, lang: &str) {
    let slide = slide_from_layout(layout, pres.width, pres.height, &pres.theme, lang);
    let at = at.min(pres.slides.len());
    pres.slides.insert(at, slide);
    for s in &mut pres.sections {
        if s.start > at || (s.start == at && at > 0) {
            s.start += 1;
        }
    }
    pres.assign_ids();
}

// ───────────────────────── outlines

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct OutlineEntry {
    pub slide: usize,
    pub title: String,
    pub body: Vec<String>,
}

fn reading_order(slide: &Slide) -> Vec<&El> {
    let mut all = Vec::new();
    for e in &slide.elements {
        e.walk(&mut |e| {
            if e.text.is_some() && !e.master {
                all.push(e);
            }
        });
    }
    all.sort_by(|a, b| (a.y / 20.0).floor().total_cmp(&(b.y / 20.0).floor()).then(a.x.total_cmp(&b.x)));
    all
}

/// Titles and body lines (body lines of deeper levels start with tabs).
pub fn outline(pres: &Pres) -> Vec<OutlineEntry> {
    pres.slides
        .iter()
        .enumerate()
        .map(|(i, slide)| {
            let els = reading_order(slide);
            let title_el = els.iter().find(|e| e.placeholder.as_deref() == Some("title")).copied();
            let title = title_el.map(|e| e.plain_text().replace('\n', " ").trim().to_string()).unwrap_or_default();
            let mut body = Vec::new();
            for e in els {
                if title_el.is_some_and(|t| std::ptr::eq(t, e)) || matches!(e.placeholder.as_deref(), Some("footer" | "slideNumber" | "date")) {
                    continue;
                }
                for p in &e.text.as_ref().unwrap().paragraphs {
                    let t = p.plain().replace('\n', " ");
                    if t.trim().is_empty() {
                        continue;
                    }
                    body.push(format!("{}{}", "\t".repeat(p.level as usize), t.trim()));
                }
            }
            OutlineEntry { slide: i, title, body }
        })
        .collect()
}

/// Slides from outline text: each unindented line starts a slide; indented lines (tabs, two
/// spaces each, or "- " / "* " list markers) become its bullets. A first slide alone with
/// one following unindented line becomes a title slide when the text has a title line then a
/// blank line.
pub fn from_outline(text: &str, lang: &str, theme: Option<Theme>) -> Pres {
    let theme = theme.unwrap_or_else(themes::default_theme);
    let (width, height) = size_of("16:9");
    // (title, [(indent width, text)])
    let mut raw_groups: Vec<(String, Vec<(usize, String)>)> = Vec::new();
    for raw in text.replace("\r\n", "\n").replace('\r', "\n").split('\n') {
        if raw.trim().is_empty() {
            continue;
        }
        let trimmed = raw.trim_start_matches([' ', '\t']);
        let lead = &raw[..raw.len() - trimmed.len()];
        let width = lead.chars().map(|c| if c == '\t' { 4 } else { 1 }).sum::<usize>();
        let (marker, content) = strip_marker(trimmed);
        if (width == 0 && !marker) || trimmed.starts_with('#') {
            raw_groups.push((content.trim_start_matches('#').trim().to_string(), Vec::new()));
        } else {
            // A list marker at the margin counts as one step in.
            let width = if marker { width + 1 } else { width };
            match raw_groups.last_mut() {
                Some(g) => g.1.push((width, content.to_string())),
                None => raw_groups.push((content.to_string(), Vec::new())),
            }
        }
    }
    // Each slide's distinct indents become levels 0, 1, 2 …
    let groups: Vec<(String, Vec<(u32, String)>)> = raw_groups
        .into_iter()
        .map(|(title, lines)| {
            let mut widths: Vec<usize> = lines.iter().map(|l| l.0).collect();
            widths.sort_unstable();
            widths.dedup();
            let lines = lines.into_iter().map(|(w, t)| (widths.iter().position(|x| *x == w).unwrap_or(0).min(4) as u32, t)).collect();
            (title, lines)
        })
        .collect();
    let mut pres = Pres { width, height, theme: theme.clone(), ..Default::default() };
    for (i, (title, bullets)) in groups.iter().enumerate() {
        let layout = if i == 0 && bullets.len() <= 1 {
            "title"
        } else if bullets.is_empty() {
            "section"
        } else {
            "titleContent"
        };
        let mut slide = slide_from_layout(layout, width, height, &theme, lang);
        set_placeholder(&mut slide, &theme, "title", 0, title);
        match layout {
            "title" => {
                if let Some(b) = bullets.first() {
                    set_placeholder(&mut slide, &theme, "subtitle", 0, &b.1);
                }
            }
            "titleContent" => {
                let text = bullets.iter().map(|(l, t)| format!("{}{}", "\t".repeat(*l as usize), t)).collect::<Vec<_>>().join("\n");
                set_placeholder(&mut slide, &theme, "body", 0, &text);
            }
            _ => {
                slide.elements.retain(|e| e.placeholder.as_deref() != Some("body"));
            }
        }
        pres.slides.push(slide);
    }
    if pres.slides.is_empty() {
        pres.slides.push(slide_from_layout("title", width, height, &theme, lang));
    }
    pres.meta.title = groups.first().map(|g| g.0.clone()).unwrap_or_default();
    pres.assign_ids();
    pres
}

fn strip_marker(line: &str) -> (bool, &str) {
    for m in ["- ", "* ", "• ", "+ ", "– "] {
        if let Some(rest) = line.strip_prefix(m) {
            return (true, rest.trim());
        }
    }
    (false, line.trim())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_layout_has_its_placeholders() {
        let t = themes::default_theme();
        assert_eq!(placeholders("title", 960.0, 540.0, &t, "en", true).len(), 2);
        assert_eq!(placeholders("blank", 960.0, 540.0, &t, "en", true).len(), 0);
        assert_eq!(placeholders("comparison", 960.0, 540.0, &t, "en", true).len(), 5);
        let p = placeholders("titleContent", 960.0, 540.0, &t, "ko", true);
        assert_eq!(p[0].plain_text(), "제목을 입력하세요");
        assert!(p[1].text.as_ref().unwrap().paragraphs[0].bullet.is_some());
        for l in LAYOUTS {
            for e in placeholders(l, 960.0, 540.0, &t, "en", true) {
                assert!(e.x >= 0.0 && e.x + e.w <= 960.0 && e.y + e.h <= 540.0, "{l}");
            }
        }
    }

    #[test]
    fn outline_round_trip() {
        let text = "My talk\n\tby me\n\nAgenda\n- one\n- two\n    - two point one\nThe end";
        let pres = from_outline(text, "en", None);
        assert_eq!(pres.slides.len(), 3);
        assert_eq!(pres.slides[0].layout, "title");
        assert_eq!(pres.slides[2].layout, "section");
        let o = outline(&pres);
        assert_eq!(o[0].title, "My talk");
        assert_eq!(o[0].body, vec!["by me"]);
        assert_eq!(o[1].title, "Agenda");
        assert_eq!(o[1].body, vec!["one", "two", "\ttwo point one"]);
    }

    #[test]
    fn add_slide_inserts_and_ids_stay_unique() {
        let mut p = new_pres("ko", None, "4:3");
        assert_eq!(p.width, 720.0);
        add_slide(&mut p, 1, "twoContent", "ko");
        add_slide(&mut p, 0, "blank", "ko");
        assert_eq!(p.slides.len(), 3);
        assert_eq!(p.slides[0].layout, "blank");
        let mut ids: Vec<String> = p.slides.iter().map(|s| s.id.clone()).collect();
        ids.dedup();
        assert_eq!(ids.len(), 3);
    }
}
