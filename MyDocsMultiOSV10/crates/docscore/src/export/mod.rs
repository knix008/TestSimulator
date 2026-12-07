//! Exporters: each writes the document model in one file format.

pub mod docx;
pub mod epub;
pub mod html;
pub mod markdown;
pub mod odt;
pub mod rtf;
pub mod text;

use crate::model::*;

/// The headings of the body (level, text, anchor id) for tables of contents.
pub fn headings(doc: &Document, levels: u8) -> Vec<(u8, String, String)> {
    let mut out = Vec::new();
    for (index, p) in doc.paragraphs().into_iter().enumerate() {
        if let Some(level) = p.heading_level().filter(|l| *l <= levels) {
            let text = p.plain().trim().to_string();
            if !text.is_empty() {
                out.push((level, text, heading_id(p, index)));
            }
        }
    }
    out
}

/// The anchor of a heading: its bookmark, or one made from its place in the document.
pub fn heading_id(p: &Paragraph, index: usize) -> String {
    if p.bookmark.is_empty() {
        format!("h-{index}")
    } else {
        p.bookmark.clone()
    }
}

/// Counts list items so each item knows its number (per level; a non-list paragraph ends the list).
#[derive(Default)]
pub struct ListCounter {
    counts: Vec<u32>,
    formats: Vec<(bool, String)>,
}

impl ListCounter {
    pub fn next(&mut self, list: Option<&ListInfo>) -> u32 {
        let Some(list) = list else {
            self.counts.clear();
            self.formats.clear();
            return 0;
        };
        let level = usize::from(list.level);
        if self.counts.len() <= level {
            self.counts.resize(level + 1, 0);
            self.formats.resize(level + 1, (false, String::new()));
        }
        self.counts.truncate(level + 1);
        self.formats.truncate(level + 1);
        let kind = (list.ordered, list.format.clone());
        if self.formats[level] != kind || self.counts[level] == 0 {
            self.formats[level] = kind;
            self.counts[level] = list.start.max(1) - 1;
        }
        self.counts[level] += 1;
        self.counts[level]
    }
}

/// Text of a field outside a paginated view.
pub fn field_text(doc: &Document, field: &str) -> String {
    match field {
        "title" => doc.meta.title.clone(),
        "author" => doc.meta.author.clone(),
        "date" => doc.meta.modified.split('T').next().unwrap_or("").to_string(),
        "page" => "1".into(),
        "pages" => "1".into(),
        _ => String::new(),
    }
}
