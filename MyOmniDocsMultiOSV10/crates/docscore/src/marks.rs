//! Bookmarks that hold part of a paragraph, or several: an empty field where one begins (`bm:name`) and
//! one where it ends (`bme:name`). One that holds a paragraph's whole text is the paragraph's own
//! (`Paragraph::bookmark`).

use crate::model::{Inline, Paragraph};

/// The name in a field that begins or ends a bookmark.
pub fn begins(field: &str) -> Option<&str> {
    field.strip_prefix("bm:").filter(|n| !n.is_empty())
}
pub fn ends(field: &str) -> Option<&str> {
    field.strip_prefix("bme:").filter(|n| !n.is_empty())
}
pub fn is_mark(field: &str) -> bool {
    field.starts_with("bm:") || field.starts_with("bme:")
}

/// After reading a paragraph: a bookmark round all of its text becomes the paragraph's.
pub fn settle(p: &mut Paragraph) {
    if !p.bookmark.is_empty() {
        return;
    }
    let field = |i: &Inline| if let Inline::Field { field } = i { Some(field.clone()) } else { None };
    let head = p.inlines.iter().take_while(|i| field(i).is_some_and(|f| is_mark(&f))).count();
    let tail = p.inlines.iter().rev().take_while(|i| field(i).is_some_and(|f| is_mark(&f))).count();
    let len = p.inlines.len();
    let found = p.inlines[..head].iter().filter_map(field).find_map(|f| {
        let name = begins(&f)?.to_string();
        let end = format!("bme:{name}");
        p.inlines[len - tail..].iter().any(|i| field(i).as_deref() == Some(end.as_str())).then_some(name)
    });
    if let Some(name) = found {
        p.inlines.retain(|i| field(i).is_none_or(|f| begins(&f) != Some(name.as_str()) && ends(&f) != Some(name.as_str())));
        p.bookmark = name;
    }
}

#[cfg(test)]
mod tests {
    use crate::model::{Block, Document};

    fn marks(d: &Document) -> Vec<(String, String)> {
        d.paragraphs().iter().map(|p| (p.bookmark.clone(), p.inlines.iter().map(|i| match i {
            crate::model::Inline::Text(r) => r.text.clone(),
            crate::model::Inline::Field { field } => format!("<{field}>"),
            _ => "?".into(),
        }).collect())).collect()
    }

    #[test]
    fn part_of_a_paragraph_survives_the_files() {
        let mut d = Document::default();
        let f = |n: &str| crate::model::Inline::Field { field: n.into() };
        let t = |s: &str| crate::model::Inline::Text(crate::model::TextRun { text: s.into(), ..Default::default() });
        let mut a = crate::model::Paragraph { inlines: vec![t("Dear "), f("bm:who"), t("Ann"), f("bme:who"), t(", "), f("bm:spot"), f("bme:spot"), f("bm:long"), t("x")], ..Default::default() };
        a.style = "p".into();
        let mut b = crate::model::Paragraph { inlines: vec![t("y"), f("bme:long"), t("z")], ..Default::default() };
        b.style = "p".into();
        let c = crate::model::Paragraph { style: "p".into(), bookmark: "whole".into(), inlines: vec![t("All of it")], ..Default::default() };
        d.blocks = vec![Block::Paragraph(a), Block::Paragraph(b), Block::Paragraph(c)];
        let want = marks(&d);
        for format in ["docx", "odt", "html"] {
            let bytes = crate::export(&d, format).unwrap();
            let name = format!("a.{format}");
            let back = crate::import(&name, &bytes).unwrap();
            assert_eq!(marks(&back), want, "{format}");
        }
    }
}
