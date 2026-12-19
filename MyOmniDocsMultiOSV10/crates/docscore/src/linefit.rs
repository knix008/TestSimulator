//! Lines measured by the letters: HWP's "so much of the letter size" (and "only the space between the
//! lines", "at least") instead of a multiple of the font's own line. The editor and the page have them as
//! --em (editor.css); Word, OpenDocument and RTF get the nearest multiple of the font's line.

use crate::model::*;
use crate::util::{self, round2};

/// The line rules measured by the letters: "em" (Paragraph::line_height times the letter size), "gap"
/// (the letters and line_pt more), "emLeast" (the letters, at least line_pt).
pub fn by_letters(rule: &str) -> bool {
    matches!(rule, "em" | "gap" | "emLeast")
}

/// Lines of 0 %: they take no room (the next line stands in the same place).
pub const NONE: f32 = 0.01;

/// The value of --em for a rule.
pub fn css(rule: &str, multiple: Option<f32>, pt: f32) -> Option<String> {
    match rule {
        "em" => multiple.map(|m| round2(m).to_string()),
        "gap" => Some(format!("calc(1em + {}pt)", round2(pt))),
        "emLeast" => Some(format!("max({}pt, 1em)", round2(pt))),
        _ => None,
    }
}

/// Reads a value of --em: the rule and its number (the multiple or the points).
pub fn read_css(value: &str) -> Option<(&'static str, f32)> {
    let v = value.trim();
    if let Ok(m) = v.parse::<f32>() {
        return (m >= NONE && m < 10.0).then_some(("em", round2(m)));
    }
    let length = |t: &str| util::parse_length(t.trim()).map(round2);
    if let Some(rest) = v.strip_prefix("calc(1em + ").and_then(|r| r.strip_suffix(')')) {
        return length(rest).map(|pt| ("gap", pt));
    }
    v.strip_prefix("max(").and_then(|r| r.split(',').next()).and_then(length).map(|pt| ("emLeast", pt))
}

/// The font and size most of a paragraph's text has ("" and 0: its style's).
fn letters(p: &Paragraph) -> (String, f32, bool) {
    let mut seen: Vec<((String, f32, bool), usize)> = Vec::new();
    for i in &p.inlines {
        let Inline::Text(r) = i else { continue };
        let hangul = util::has_hangul(&r.text);
        let font = if hangul && !r.marks.x.asian_font.is_empty() { &r.marks.x.asian_font } else { &r.marks.font };
        let key = (font.clone(), r.marks.size, hangul);
        let n = r.text.trim().chars().count();
        match seen.iter_mut().find(|s| s.0 == key) {
            Some(s) => s.1 += n,
            None => seen.push((key, n)),
        }
    }
    seen.into_iter().filter(|s| s.1 > 0).max_by_key(|s| s.1).map_or_else(|| (p.x.mark_font.clone(), p.x.mark_size, false), |s| s.0)
}

fn word_line(font: &str, hangul: bool) -> f32 {
    let line = util::word_line(font);
    if hangul && !util::east_asian_font(font) { line.max(util::hangul_fallback_line(font)) } else { line }
}

/// The document with lines as the DOCX layout measures them (None: it has none measured by the letters).
pub fn word_lines(doc: &Document) -> Option<Document> {
    let of_styles = doc.styles.iter().any(|s| by_letters(&s.line_rule));
    if !of_styles && !doc.paragraphs().iter().any(|p| by_letters(&p.x.line_rule)) {
        return None;
    }
    let mut out = doc.clone();
    let body = if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 };
    // The rule, multiple, font and size of each style.
    let looks: Vec<(String, String, Option<f32>, String, f32)> = doc
        .styles
        .iter()
        .map(|s| {
            let s = s.with_base(&doc.styles);
            (s.id.clone(), s.line_rule.clone(), s.line_height, if s.font.is_empty() { doc.look.font.clone() } else { s.font.clone() }, if s.size > 0.0 { s.size } else { body })
        })
        .collect();
    for s in out.styles.iter_mut().filter(|s| s.line_rule == "em") {
        let font = looks.iter().find(|l| l.0 == s.id).map_or("", |l| l.3.as_str());
        s.line_height = s.line_height.map(|m| round2(m.max(0.5) / word_line(font, true)));
        s.line_rule.clear();
    }
    fn walk(blocks: &mut [Block], each: &dyn Fn(&mut Paragraph)) {
        for b in blocks {
            match b {
                Block::Paragraph(p) => each(p),
                Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| walk(&mut c.blocks, each)),
                _ => {}
            }
        }
    }
    let each = |p: &mut Paragraph| {
        let style = looks.iter().find(|l| l.0 == p.style);
        let own = by_letters(&p.x.line_rule);
        // (A spacing of its own in the DOCX layout's way stays.)
        if !own && (p.line_height.is_some() || p.x.line().is_some() || style.is_none_or(|s| s.1 != "em")) {
            return;
        }
        let (rule, multiple) = if own { (p.x.line_rule.clone(), p.line_height) } else { ("em".into(), style.and_then(|s| s.2)) };
        let (usual_font, usual_size) = style.map_or((doc.look.font.as_str(), body), |s| (s.3.as_str(), s.4));
        let (font, size, hangul) = letters(p);
        let (font, size) = (if font.is_empty() { usual_font } else { &font }, if size > 0.0 { size } else { usual_size });
        let line = word_line(font, hangul);
        let pt = p.x.line_pt;
        (p.x.line_rule, p.x.line_pt) = (String::new(), 0.0);
        if rule == "emLeast" {
            let drawn = p.inlines.iter().any(|i| !matches!(i, Inline::Text(_) | Inline::Tab | Inline::Break | Inline::Field { .. } | Inline::Note { .. }));
            (p.x.line_rule, p.x.line_pt) = (if drawn { "atLeast" } else { "exact" }.into(), pt.max(size));
            p.line_height = None;
            return;
        }
        // (Others cut the letters off in lines lower than half of them.)
        let v = round2(if rule == "gap" { (size + pt) / size } else { multiple.unwrap_or(1.0).max(0.5) } / line);
        let usual = style.and_then(|s| s.2).map(|m| round2(m / word_line(usual_font, true)));
        p.line_height = Some(v).filter(|v| own || usual.is_none_or(|u| (u - v).abs() > 0.015));
    };
    crate::ownstyles::for_each_story(&mut out, &mut |blocks| walk(blocks, &each));
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_by_letters_become_words() {
        let mut doc = Document::new();
        doc.look.font = "Malgun Gothic".into();
        doc.look.font_size = 10.0;
        doc.styles = vec![StyleSpec { id: "p".into(), line_height: Some(1.6), line_rule: "em".into(), ..Default::default() }];
        let mut other = Paragraph::text("p", "Latin");
        if let Inline::Text(r) = &mut other.inlines[0] {
            (r.marks.font, r.marks.size) = ("Arial".into(), 12.0);
        }
        let mut least = Paragraph::text("p", "least");
        (least.x.line_rule, least.x.line_pt) = ("emLeast".into(), 14.0);
        let mut gap = Paragraph::text("p", "한글");
        (gap.x.line_rule, gap.x.line_pt) = ("gap".into(), 5.0);
        doc.blocks = vec![Block::para("p", "한글"), Block::Paragraph(other), Block::Paragraph(least), Block::Paragraph(gap)];
        let out = word_lines(&doc).unwrap();
        let wl = util::word_line("Malgun Gothic");
        assert_eq!((out.styles[0].line_height, out.styles[0].line_rule.as_str()), (Some(round2(1.6 / wl)), ""));
        let p = out.paragraphs();
        assert_eq!(p[0].line_height, None);
        assert_eq!(p[1].line_height, Some(round2(1.6 / util::word_line("Arial"))));
        assert_eq!((p[2].x.line(), p[2].line_height), (Some((true, 14.0)), None));
        assert_eq!(p[3].line_height, Some(round2(1.5 / wl)));
        for (rule, multiple, pt) in [("em", Some(1.6), 0.0), ("gap", None, 5.5), ("emLeast", None, 14.0)] {
            assert_eq!(read_css(&css(rule, multiple, pt).unwrap()), Some((rule, multiple.unwrap_or(pt))));
        }
    }
}
